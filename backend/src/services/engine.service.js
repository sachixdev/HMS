// CppEngineService - owns the single persistent C++ scheduling engine process.
//
// - Spawns the compiled engine with child_process.spawn (shell disabled).
// - Sends one JSON request per line (NDJSON) with a unique request id and keeps a
//   pending-request map keyed by id.
// - Buffers partial stdout chunks and splits complete lines on '\n'.
// - Every request has a timeout. A timeout rejects the request and marks the
//   engine unhealthy (the process is killed and recovery starts).
// - stderr output is captured for diagnostics (never sent to API clients).
// - On an unexpected exit all pending requests are rejected with
//   ENGINE_UNAVAILABLE and a controlled restart is attempted with bounded
//   retries. After the process is healthy again the reconciler rebuilds every
//   department heap from MySQL before scheduling commands are accepted.
// - Requests are serialised through one FIFO queue so a response is fully
//   processed before the next command is written.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { logger } from '../utils/logger.js';
import * as realtime from './realtime.service.js';

const MAX_STDERR_LINES = 50;
const MAX_STDOUT_BUFFER = 2 * 1024 * 1024;

function externalState(state) {
  if (state === 'ready') return 'ready';
  if (state === 'starting' || state === 'recovering') return 'recovering';
  return 'unavailable';
}

export class CppEngineService {
  constructor(options = {}) {
    this.enginePath = options.enginePath ?? env.engine.path;
    this.requestTimeoutMs = options.requestTimeoutMs ?? env.engine.requestTimeoutMs;
    this.maxRestarts = options.maxRestarts ?? env.engine.maxRestarts;
    this.restartDelayMs = options.restartDelayMs ?? env.engine.restartDelayMs;
    this.maxRestartWindowMs = options.maxRestartWindowMs ?? env.engine.maxRestartWindowMs;
    this.healthTimeoutMs = options.healthTimeoutMs ?? 3000;
    this.publishStatus = options.publishStatus !== false;

    this.child = null;
    this.state = 'stopped';
    this.seq = 0;
    this.pending = new Map(); // id -> { resolve, reject, timer, command, sentAt }
    this.stdoutBuffer = '';
    this.stderrBuffer = '';
    this.stderrLines = [];
    this.restartTimestamps = [];
    this.chain = Promise.resolve();
    this.readyPromise = null;
    this.reconciler = null;
    this.restartTimer = null;
    this.intentionalStop = false;
    this.healthInfo = null;
    this.lastExit = null;
    this.startedAt = null;
    this.lastStateReason = null;
  }

  // ------------------------------------------------------------------ status
  getStatus() {
    return {
      state: this.state,
      ready: this.isReady(),
      pid: this.child?.pid ?? null,
      pendingRequests: this.pending.size,
      restarts: this.restartTimestamps.length,
      maxRestarts: this.maxRestarts,
      lastExit: this.lastExit,
      lastStateReason: this.lastStateReason,
      startedAt: this.startedAt,
      stderrTail: this.stderrLines.slice(-5),
    };
  }

  isReady() {
    return this.state === 'ready' && this.child !== null;
  }

  /** Register the function that rebuilds every heap from MySQL after (re)start. */
  setReconciler(fn) {
    this.reconciler = fn;
  }

  _setState(state, reason = null) {
    if (this.state === state) return;
    this.state = state;
    if (reason) this.lastStateReason = reason;
    logger.info('Scheduling engine state changed', { state, reason: reason ?? undefined });
    if (this.publishStatus) realtime.publishEngineStatus(externalState(state), { engineState: state });
  }

  _unavailableError(message = 'The scheduling engine is unavailable. Please retry shortly.') {
    return ApiError.engineUnavailable(message);
  }

  // ------------------------------------------------------------- start/stop
  /** Start the engine (if not already running) and reconcile heaps from MySQL. */
  start() {
    if (this.state === 'ready' && this.child) return Promise.resolve(true);
    if (this.readyPromise && (this.state === 'starting' || this.state === 'recovering')) return this.readyPromise;
    this.intentionalStop = false;
    this.restartTimestamps = [];
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    this._setState('starting');
    this.readyPromise = this._spawnAndInit().finally(() => {
      this.readyPromise = null;
    });
    return this.readyPromise;
  }

  /** Manual controlled restart: resets the restart budget and reconciles again. */
  async restart() {
    logger.warn('Manual scheduling engine restart requested');
    const old = this.child;
    // Mark the old process exit as intentional so it does not trigger crash recovery.
    this.intentionalStop = true;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    this.restartTimestamps = [];
    if (old) {
      await this._stopChild(old);
    }
    return this.start();
  }

  /** Mark the engine unavailable because heap state is not trustworthy. Kills the process; recovery reconciles from MySQL. */
  markUnavailable(reason) {
    this.lastStateReason = reason;
    logger.error('Scheduling engine marked unavailable; scheduling is blocked until reconciliation completes', { reason });
    if (this.state === 'ready' && this.child) {
      this._killChild('unhealthy');
    } else if (!this.child && this.state !== 'recovering' && this.state !== 'shutting_down' && this.state !== 'stopped') {
      this._scheduleRestart();
    }
  }

  /** Test/diagnostic hook: kill the engine process as if it crashed. */
  simulateCrash() {
    if (!this.child) return false;
    this._killChild('simulated crash');
    return true;
  }

  async shutdown() {
    this.intentionalStop = true;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    const child = this.child;
    if (!child) {
      this._setState('stopped');
      return;
    }
    const previousState = this.state;
    this.state = 'shutting_down';
    try {
      await this._enqueue(() => this._send('shutdown', {}, { timeoutMs: 1500 }));
    } catch {
      // The engine may already be gone; fall through to the exit wait.
    }
    await this._stopChild(child);
    this._setState('stopped');
    if (previousState === 'ready') logger.info('Scheduling engine shut down gracefully');
  }

  async _stopChild(child) {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    await new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        try {
          child.kill();
        } catch {
          /* ignore */
        }
        // Resolve only after the process has really exited (or after a short fallback).
        setTimeout(done, 500);
      }, 2000);
      child.once('exit', done);
    });
  }

  // ------------------------------------------------------------- spawn logic
  async _spawnAndInit() {
    try {
      await this._spawn();
      const health = await this._enqueue(() => this._send('health', {}, { timeoutMs: this.healthTimeoutMs, allowWhileStarting: true }));
      if (!health || health.status !== 'ok' || health.heapValid !== true) {
        throw new Error('Engine health check did not report a valid heap state.');
      }
      this.healthInfo = health;
      if (this.reconciler) {
        await this.reconciler();
      }
      this.startedAt = new Date().toISOString();
      this.restartTimestamps = [];
      this._setState('ready', 'health check and heap reconciliation completed');
      logger.info('C++ scheduling engine ready', {
        pid: this.child?.pid ?? null,
        engine: health.engine,
        version: health.version,
        protocolVersion: health.protocolVersion,
        totalEntries: health.totalEntries,
      });
      return true;
    } catch (err) {
      this.lastStateReason = err?.message ?? 'startup failed';
      logger.error('Scheduling engine start/reconcile failed', { message: err?.message, code: err?.code });
      const child = this.child;
      if (child) {
        this._detachChild(child);
        try {
          child.kill();
        } catch {
          /* ignore */
        }
      }
      if (!this.intentionalStop && this.state !== 'shutting_down') {
        this._scheduleRestart();
        throw this._unavailableError('The scheduling engine is temporarily unavailable. Please retry shortly.');
      }
      this._setState('stopped');
      throw this._unavailableError('The scheduling engine is not available.');
    }
  }

  _spawn() {
    return new Promise((resolve, reject) => {
      if (!fs.existsSync(this.enginePath)) {
        reject(new Error(`Engine binary not found at ${this.enginePath}. Run "npm run engine:build" first.`));
        return;
      }
      this.stdoutBuffer = '';
      this.stderrBuffer = '';
      let child;
      try {
        child = spawn(this.enginePath, [], {
          stdio: ['pipe', 'pipe', 'pipe'],
          shell: false,
          windowsHide: true,
        });
      } catch (err) {
        reject(err);
        return;
      }
      this.child = child;
      let spawned = false;

      child.stdin.on('error', (err) => {
        logger.warn('Engine stdin error', { code: err.code });
      });
      child.stdout.on('data', (chunk) => this._handleStdout(chunk));
      child.stderr.on('data', (chunk) => this._handleStderr(chunk));

      child.once('spawn', () => {
        spawned = true;
        resolve();
      });
      child.once('error', (err) => {
        if (!spawned) {
          if (this.child === child) this.child = null;
          reject(err);
        } else {
          logger.error('Engine process error', { message: err.message });
        }
      });
      child.once('exit', (code, signal) => this._handleExit(child, code, signal));
    });
  }

  _detachChild(child) {
    if (this.child === child) this.child = null;
  }

  _killChild(reason) {
    const child = this.child;
    if (!child) return;
    logger.warn('Killing scheduling engine process', { reason, pid: child.pid });
    try {
      child.kill();
    } catch {
      /* ignore */
    }
  }

  _handleExit(child, code, signal) {
    if (this.child !== child) return; // stale event from a replaced process
    this.child = null;
    this.stdoutBuffer = '';
    this.stderrBuffer = '';
    const intentional = this.intentionalStop || this.state === 'shutting_down';
    this.lastExit = { code, signal: signal ?? null, at: new Date().toISOString(), intentional };
    logger.warn('C++ scheduling engine process exited', { code, signal: signal ?? null, intentional });

    // Every pending request is rejected: the engine can no longer answer it.
    this._rejectAllPending(
      intentional
        ? new ApiError(503, 'ENGINE_UNAVAILABLE', 'The scheduling engine is shutting down.')
        : this._unavailableError('The scheduling engine stopped unexpectedly. Please retry shortly.')
    );

    if (intentional) {
      this._setState('stopped');
      return;
    }
    this._scheduleRestart();
  }

  _scheduleRestart() {
    if (this.intentionalStop || this.state === 'shutting_down' || this.state === 'stopped') return;
    if (this.restartTimer) return;

    const now = Date.now();
    this.restartTimestamps = this.restartTimestamps.filter((t) => now - t < this.maxRestartWindowMs);
    if (this.restartTimestamps.length >= this.maxRestarts) {
      this.lastStateReason = 'restart limit reached';
      this._setState('unavailable', 'restart limit reached; scheduling blocked until manual recovery');
      logger.error('Scheduling engine restart limit reached; scheduling is unavailable', {
        maxRestarts: this.maxRestarts,
        windowMs: this.maxRestartWindowMs,
      });
      return;
    }
    this.restartTimestamps.push(now);
    const attempt = this.restartTimestamps.length;
    this.lastStateReason = `restarting (attempt ${attempt} of ${this.maxRestarts})`;
    this._setState('recovering', this.lastStateReason);
    logger.warn('Restarting C++ scheduling engine', { attempt, delayMs: this.restartDelayMs });

    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (this.intentionalStop || this.state === 'shutting_down' || this.state === 'stopped') return;
      if (this.child) return;
      this._spawnAndInit().catch(() => {
        // _spawnAndInit already scheduled the next attempt.
      });
    }, this.restartDelayMs);
  }

  /** Wait until the engine is ready (used by startup scripts and tests). */
  async waitUntilReady(timeoutMs = 8000) {
    if (this.isReady()) return true;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (this.isReady()) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return this.isReady();
  }

  // -------------------------------------------------------- request handling
  /**
   * Send one command to the engine.
   * Normal callers are rejected with ENGINE_UNAVAILABLE unless the engine is
   * ready (healthy and reconciled). Internal callers (the reconciler) may run
   * during startup/recovery.
   */
  request(command, payload = {}, { internal = false, timeoutMs } = {}) {
    const gated = !internal && command !== 'health' && command !== 'shutdown';
    if (gated && !this.isReady()) {
      return Promise.reject(
        this._unavailableError('Queue scheduling is temporarily unavailable until the engine is ready and reconciled.')
      );
    }
    return this._enqueue(() => {
      if (gated && !this.isReady()) {
        return Promise.reject(
          this._unavailableError('Queue scheduling is temporarily unavailable until the engine is ready and reconciled.')
        );
      }
      return this._send(command, payload, { timeoutMs });
    });
  }

  _enqueue(task) {
    const run = this.chain.then(task, task);
    this.chain = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  _send(command, payload, { timeoutMs = this.requestTimeoutMs, allowWhileStarting = false } = {}) {
    return new Promise((resolve, reject) => {
      const child = this.child;
      if (!child || !child.stdin || child.stdin.destroyed || !child.stdin.writable || child.exitCode !== null) {
        if (!allowWhileStarting) logger.warn('Engine request rejected: process not running', { command });
        reject(this._unavailableError('The scheduling engine is not running. Please retry shortly.'));
        return;
      }
      const id = `mq-${++this.seq}-${Date.now().toString(36)}`;
      const line = `${JSON.stringify({ id, command, payload: payload ?? {} })}\n`;
      const timer = setTimeout(() => this._handleTimeout(id), timeoutMs);
      this.pending.set(id, { resolve, reject, timer, command });
      try {
        child.stdin.write(line, (err) => {
          if (err) this._rejectPending(id, this._unavailableError('Could not send the request to the scheduling engine.'));
        });
      } catch {
        this._rejectPending(id, this._unavailableError('Could not send the request to the scheduling engine.'));
      }
    });
  }

  _handleStdout(chunk) {
    this.stdoutBuffer += chunk.toString('utf8');
    if (this.stdoutBuffer.length > MAX_STDOUT_BUFFER) {
      logger.error('Engine stdout buffer overflow; restarting engine');
      this._killChild('stdout buffer overflow');
      return;
    }
    let newlineIndex;
    while ((newlineIndex = this.stdoutBuffer.indexOf('\n')) !== -1) {
      const rawLine = this.stdoutBuffer.slice(0, newlineIndex).replace(/\r$/, '');
      this.stdoutBuffer = this.stdoutBuffer.slice(newlineIndex + 1);
      if (!rawLine.trim()) continue;
      let message;
      try {
        message = JSON.parse(rawLine);
      } catch {
        logger.warn('Engine wrote a non-JSON stdout line (dropped)', { preview: rawLine.slice(0, 120) });
        continue;
      }
      this._handleMessage(message);
    }
  }

  _handleMessage(message) {
    const id = message?.id;
    if (id === null || id === undefined || !this.pending.has(id)) {
      logger.warn('Engine response with unknown request id dropped', { id: typeof id === 'string' ? id.slice(0, 40) : null });
      return;
    }
    const entry = this.pending.get(id);
    clearTimeout(entry.timer);
    this.pending.delete(id);
    if (message.success === true) {
      entry.resolve(message.result);
      return;
    }
    const engineCode = message.error?.code || 'ENGINE_ERROR';
    const engineMessage = message.error?.message || 'The scheduling engine rejected the request.';
    const err = new ApiError(503, engineCode, engineMessage, { engineCode });
    err.fromEngine = true;
    entry.reject(err);
  }

  _handleStderr(chunk) {
    this.stderrBuffer += chunk.toString('utf8');
    let newlineIndex;
    while ((newlineIndex = this.stderrBuffer.indexOf('\n')) !== -1) {
      const line = this.stderrBuffer.slice(0, newlineIndex).replace(/\r$/, '').trim();
      this.stderrBuffer = this.stderrBuffer.slice(newlineIndex + 1);
      if (!line) continue;
      this.stderrLines.push(line.slice(0, 300));
      if (this.stderrLines.length > MAX_STDERR_LINES) this.stderrLines.shift();
      logger.info('engine', { message: line.slice(0, 300) });
    }
  }

  _handleTimeout(id) {
    const entry = this.pending.get(id);
    if (!entry) return;
    this.pending.delete(id);
    logger.warn('Scheduling engine request timed out', { command: entry.command, timeoutMs: this.requestTimeoutMs });
    entry.reject(new ApiError(503, 'ENGINE_TIMEOUT', 'The scheduling engine did not respond in time.'));
    if (!this.intentionalStop && this.state !== 'shutting_down') {
      // A timed-out engine has an unknown state: stop it and reconcile from MySQL.
      this.lastStateReason = 'request timeout';
      this._killChild('request timeout');
    }
  }

  _rejectPending(id, err) {
    const entry = this.pending.get(id);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pending.delete(id);
    entry.reject(err);
  }

  _rejectAllPending(err) {
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      this.pending.delete(id);
      entry.reject(err);
    }
  }
}

/** Single persistent engine instance for the whole backend process. */
export const engineService = new CppEngineService();

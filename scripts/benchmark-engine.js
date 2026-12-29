// Engine benchmark: drives the real compiled C++ engine over NDJSON and records
// wall-clock timings for the main heap operations at several department sizes.
//
// Run with:  npm run engine:bench
// Results are written to docs/benchmark-results.json. Numbers come from the
// machine that ran the script; they are not theoretical estimates.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const exeName = process.platform === 'win32' ? 'mediqueue_engine.exe' : 'mediqueue_engine';
const ENGINE = process.env.ENGINE_PATH
  ? path.resolve(ROOT, process.env.ENGINE_PATH)
  : path.join(ROOT, 'cpp-engine', 'build', exeName);
const OUT_FILE = path.join(ROOT, 'docs', 'benchmark-results.json');
const SIZES = [100, 1000, 10000];
const DEPARTMENT_ID = 1;

if (!fs.existsSync(ENGINE)) {
  console.error(`Engine binary not found at ${ENGINE}. Run "npm run engine:build" first.`);
  process.exit(1);
}

class EngineClient {
  constructor(child) {
    this.child = child;
    this.seq = 0;
    this.pending = new Map();
    this.buffer = '';
    this.stderr = '';
    child.stdout.on('data', (chunk) => this._onData(chunk));
    child.stderr.on('data', (chunk) => { this.stderr += chunk.toString('utf8'); });
    child.on('exit', (code) => {
      for (const entry of this.pending.values()) {
        entry.reject(new Error(`Engine exited with code ${code} before answering ${entry.id}`));
      }
      this.pending.clear();
    });
  }

  _onData(chunk) {
    this.buffer += chunk.toString('utf8');
    let idx;
    while ((idx = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, idx).trim();
      this.buffer = this.buffer.slice(idx + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      const entry = this.pending.get(msg.id);
      if (!entry) continue;
      this.pending.delete(msg.id);
      if (msg.success) entry.resolve(msg.result);
      else entry.reject(Object.assign(new Error(msg.error?.message || 'engine error'), { code: msg.error?.code }));
    }
  }

  request(command, payload = {}) {
    const id = `b-${++this.seq}`;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, id });
      this.child.stdin.write(`${JSON.stringify({ id, command, payload })}\n`);
    });
  }
}

const ms = (startNs) => Number(process.hrtime.bigint() - startNs) / 1e6;
const round = (value) => Math.round(value * 1000) / 1000;

function makeEntry(i) {
  // Deterministic pseudo-random priority spread over 1..5.
  const priorityLevel = ((i * 7919) % 5) + 1;
  return {
    departmentId: DEPARTMENT_ID,
    queueEntryId: `BENCH-${String(i).padStart(6, '0')}`,
    patientId: i + 1,
    visitId: i + 1,
    tokenNumber: i + 1,
    priorityLevel,
    arrivalSequence: i + 1,
  };
}

async function timed(fn) {
  const start = process.hrtime.bigint();
  const result = await fn();
  return { ms: round(ms(start)), result };
}

async function validateHeap(client, label) {
  const snapshot = await client.request('heap_snapshot', { departmentId: DEPARTMENT_ID });
  if (!snapshot.valid) throw new Error(`Heap invariant failed after ${label}`);
  const ordered = await client.request('list_ordered', { departmentId: DEPARTMENT_ID });
  const list = ordered.ordered;
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1];
    const b = list[i];
    const before =
      a.priorityLevel > b.priorityLevel ||
      (a.priorityLevel === b.priorityLevel && a.arrivalSequence < b.arrivalSequence) ||
      (a.priorityLevel === b.priorityLevel && a.arrivalSequence === b.arrivalSequence && a.queueEntryId < b.queueEntryId);
    if (!before) throw new Error(`Ordered queue not sorted at position ${i} after ${label}`);
  }
  return list.length;
}

async function runSize(client, n) {
  const entries = Array.from({ length: n }, (_, i) => makeEntry(i + 1));

  await client.request('reset', { departmentId: DEPARTMENT_ID });

  const inserts = await timed(async () => {
    for (let i = 0; i < n; i++) {
      await client.request('insert', entries[i]);
      if ((i + 1) % 500 === 0) await client.request('health');
    }
  });
  // Small health round-trip overhead is included in the loop above to prevent
  // an unbounded stdin pipe buffer; subtract nothing, report the measured time.
  await validateHeap(client, `inserts (n=${n})`);

  const updates = await timed(async () => {
    for (let i = 0; i < n; i++) {
      const entry = entries[i];
      const next = (entry.priorityLevel % 5) + 1;
      await client.request('update_priority', {
        departmentId: DEPARTMENT_ID,
        queueEntryId: entry.queueEntryId,
        priorityLevel: next,
      });
    }
  });
  await validateHeap(client, `priority updates (n=${n})`);

  const ordered = await timed(() => client.request('list_ordered', { departmentId: DEPARTMENT_ID }));

  const removes = await timed(async () => {
    const half = Math.floor(n / 2);
    for (let i = 0; i < half; i++) {
      // Remove every second entry to exercise middle and leaf removal.
      await client.request('remove', {
        departmentId: DEPARTMENT_ID,
        queueEntryId: entries[i * 2].queueEntryId,
      });
    }
  });
  const afterRemove = await validateHeap(client, `removes (n=${n})`);

  const rebuild = await timed(() => client.request('rebuild', { departmentId: DEPARTMENT_ID, entries }));
  await validateHeap(client, `rebuild (n=${n})`);

  const extracts = await timed(async () => {
    for (let i = 0; i < n; i++) {
      await client.request('extract', { departmentId: DEPARTMENT_ID });
    }
  });

  const stats = await client.request('stats');
  if (!stats.heapValid) throw new Error(`Heap invariant failed after extracts (n=${n})`);

  return {
    n,
    insert: { totalMs: inserts.ms, perOpMs: round(inserts.ms / n) },
    updatePriority: { totalMs: updates.ms, perOpMs: round(updates.ms / n) },
    listOrdered: { totalMs: ordered.ms, perOpMs: round(ordered.ms / n), size: ordered.result.size },
    remove: { count: Math.floor(n / 2), totalMs: removes.ms, perOpMs: round(removes.ms / Math.floor(n / 2)), remaining: afterRemove },
    rebuild: { totalMs: rebuild.ms, perOpMs: round(rebuild.ms / n), heapSize: rebuild.result.heapSize },
    extract: { totalMs: extracts.ms, perOpMs: round(extracts.ms / n) },
  };
}

async function main() {
  const child = spawn(ENGINE, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const client = new EngineClient(child);
  const results = { engine: path.relative(ROOT, ENGINE).replaceAll('\\', '/'), sizes: [] };

  try {
    const health = await client.request('health');
    results.engineVersion = health.version;
    results.protocolVersion = health.protocolVersion;
    for (const n of SIZES) {
      results.sizes.push(await runSize(client, n));
    }
    await client.request('shutdown');
  } finally {
    if (child.exitCode === null) child.kill();
  }

  results.recordedAt = new Date().toISOString();
  results.platform = `${process.platform} ${process.arch}`;
  results.node = process.version;
  results.note = 'Wall-clock round-trip time over NDJSON stdio on this machine, one request at a time. Includes pipe and JSON overhead. Not a theoretical complexity bound.';

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, `${JSON.stringify(results, null, 2)}\n`);

  console.log(`Engine: ${results.engine} v${results.engineVersion} (protocol v${results.protocolVersion})`);
  console.log('n      | insert ms/op | update ms/op | list_ordered ms | remove ms/op | rebuild ms/op | extract ms/op');
  for (const s of results.sizes) {
    console.log(
      `${String(s.n).padEnd(6)} | ${String(s.insert.perOpMs).padEnd(12)} | ${String(s.updatePriority.perOpMs).padEnd(12)} | ` +
      `${String(s.listOrdered.totalMs).padEnd(15)} | ${String(s.remove.perOpMs).padEnd(12)} | ${String(s.rebuild.perOpMs).padEnd(12)} | ${s.extract.perOpMs}`
    );
  }
  console.log(`Saved ${path.relative(ROOT, OUT_FILE)}`);
}

main().catch((err) => {
  console.error('Benchmark failed:', err.message);
  process.exit(1);
});

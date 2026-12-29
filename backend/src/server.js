// HTTP server entry point: starts Express + Socket.IO, starts the persistent C++
// scheduling engine and reconciles heaps from MySQL, then serves requests.
// On SIGINT/SIGTERM it stops accepting connections and shuts down the engine,
// Socket.IO and MySQL pool gracefully.
import http from 'node:http';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { checkDatabaseHealth, closePool } from './config/database.js';
import { API_PHASE } from './services/health.service.js';
import { logger } from './utils/logger.js';
import { engineService } from './services/engine.service.js';
import { shutdownDemoEngine } from './services/demo-heap.service.js';
import * as queueService from './services/queue.service.js';
import { initRealtime, closeRealtime } from './realtime/socket.js';

const app = createApp();
const server = http.createServer(app);
initRealtime(server);
engineService.setReconciler(queueService.reconcileAll);

server.listen(env.port, env.host, async () => {
  logger.info('MediQueue API started', {
    url: `http://${env.host}:${env.port}`,
    environment: env.nodeEnv,
    phase: API_PHASE,
  });

  try {
    const health = await checkDatabaseHealth();
    if (health.ok) {
      logger.info('MySQL connection OK', {
        database: health.info.db,
        version: health.info.version,
        latencyMs: health.info.latencyMs,
      });
    } else {
      logger.warn('MySQL is not reachable yet. The server stays up; /api/health/db will report the error.', {
        message: health.error,
      });
    }
  } catch (err) {
    logger.warn('Database startup check failed', { message: err.message });
  }

  // Start the persistent C++ engine and rebuild every heap from MySQL before
  // scheduling endpoints accept work. Failure here is not fatal: the engine service
  // retries automatically and scheduling returns 503 until reconciliation completes.
  try {
    await engineService.start();
  } catch (err) {
    logger.warn('Scheduling engine is not ready yet; it will retry automatically', { message: err.message });
  }
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    logger.error(`Port ${env.port} is already in use. Change PORT in .env or stop the other process.`);
  } else {
    logger.error('HTTP server error', { code: err.code, message: err.message });
  }
  process.exit(1);
});

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`${signal} received. Shutting down gracefully...`);

  const forceExit = setTimeout(() => {
    logger.warn('Graceful shutdown timed out. Forcing exit.');
    process.exit(1);
  }, 12000);
  forceExit.unref();

  const closed = new Promise((resolve) => server.close(resolve));
  server.closeIdleConnections?.();

  try {
    await Promise.allSettled([engineService.shutdown(), shutdownDemoEngine(), closeRealtime()]);
    await closed;
    await closePool();
    logger.info('Shutdown complete.');
    process.exit(0);
  } catch (err) {
    logger.error('Shutdown error', { message: err.message });
    process.exit(1);
  }
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

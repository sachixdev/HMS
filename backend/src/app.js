// Express application factory.
// Wires security middleware, bearer authentication, the API router, static
// frontend/vendor assets and error handlers. Kept separate from server.js so tests
// can import the app without listening.
import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { env, PROJECT_ROOT } from './config/env.js';
import { apiRateLimiter } from './middleware/rateLimit.js';
import apiRouter from './routes/index.js';
import { notFound } from './middleware/notFound.js';
import { errorHandler } from './middleware/errorHandler.js';
import { logger } from './utils/logger.js';

const FRONTEND_DIR = path.join(PROJECT_ROOT, 'frontend');
const NODE_MODULES = path.join(PROJECT_ROOT, 'node_modules');

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.disable('etag');
  if (env.trustProxy !== false) {
    app.set('trust proxy', env.trustProxy);
  }

  // Hospital and staff responses must not be cached by clients or intermediaries.
  app.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    next();
  });

  // Security headers. CSP allows only same-origin scripts/styles and WebSocket
  // connections to this server. HSTS is enabled only in production.
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'same-site' },
      crossOriginEmbedderPolicy: false,
      hsts: env.isProduction,
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          imgSrc: ["'self'", 'data:'],
          fontSrc: ["'self'"],
          connectSrc: ["'self'", 'ws:', 'wss:'],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: ["'none'"],
          ...(env.isProduction ? {} : { upgradeInsecureRequests: null }),
        },
      },
    })
  );

  // Restricted CORS: only active when CORS_ORIGINS lists explicit origins.
  if (env.corsOrigins.length > 0) {
    app.use(
      cors({
        origin: env.corsOrigins,
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization'],
      })
    );
  }

  // Vendor assets (Bootstrap 5, Bootstrap Icons, Chart.js) served locally so the
  // application works without a CDN. Socket.IO client is served at /socket.io/socket.io.js.
  const vendorFiles = {
    '/vendor/bootstrap/css/bootstrap.min.css': 'bootstrap/dist/css/bootstrap.min.css',
    '/vendor/bootstrap/js/bootstrap.bundle.min.js': 'bootstrap/dist/js/bootstrap.bundle.min.js',
    '/vendor/chart.umd.js': 'chart.js/dist/chart.umd.js',
    '/vendor/bootstrap-icons.css': 'bootstrap-icons/font/bootstrap-icons.css',
  };
  for (const [routePath, file] of Object.entries(vendorFiles)) {
    app.get(routePath, (req, res, next) => {
      // Keep static assets out of browser and intermediary caches.
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.sendFile(path.join(NODE_MODULES, file), { cacheControl: false, etag: false, lastModified: false }, (err) => (err ? next(err) : undefined));
    });
  }
  app.use(
    '/vendor/fonts',
    express.static(path.join(NODE_MODULES, 'bootstrap-icons', 'font', 'fonts'), {
      dotfiles: 'deny',
      cacheControl: false,
      etag: false,
      lastModified: false,
      setHeaders(res) {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
      },
    })
  );

  // Frontend (multi-page static application). Not mounted when the folder is absent.
  // Frontend files share the same no-store policy as API responses.
  app.use(
    express.static(FRONTEND_DIR, {
      index: 'index.html',
      extensions: ['html'],
      dotfiles: 'deny',
      cacheControl: false,
      etag: false,
      lastModified: false,
      setHeaders(res) {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
      },
    })
  );

  // API requests never hit the static handler first for JSON routes; body limits are 100 kB.
  app.use(express.json({ limit: '100kb' }));
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));

  // Small request log for API calls (no bodies, no cookies, no credentials).
  app.use((req, res, next) => {
    if (!req.originalUrl.startsWith('/api')) return next();
    const startedAt = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
      logger.http(`${req.method} ${req.originalUrl}`, {
        status: res.statusCode,
        durationMs: Number(durationMs.toFixed(1)),
        userId: req.user?.id ?? null,
      });
    });
    next();
  });

  app.use('/api', apiRateLimiter);

  app.use('/api', apiRouter);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}

// Rate limiting middleware (in-memory store per backend process).
// - login: per client IP + e-mail address
// - public: unauthenticated token display and health endpoints
// - api: general protection for all /api routes
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

const reject = (message) => (req, res, next) => next(new ApiError(429, 'RATE_LIMITED', message));

export const loginRateLimiter = rateLimit({
  windowMs: env.rateLimit.loginWindowMs,
  limit: env.rateLimit.loginMax,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  validate: false,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip)}:${String(req.body?.email ?? '').trim().toLowerCase().slice(0, 120)}`,
  handler: reject('Too many login attempts. Please wait and try again.'),
});

export const publicRateLimiter = rateLimit({
  windowMs: env.rateLimit.publicWindowMs,
  limit: env.rateLimit.publicMax,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  validate: false,
  keyGenerator: (req) => `public:${ipKeyGenerator(req.ip)}`,
  handler: reject('Too many requests. Please slow down.'),
});

export const apiRateLimiter = rateLimit({
  windowMs: env.rateLimit.apiWindowMs,
  limit: env.rateLimit.apiMax,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  validate: false,
  keyGenerator: (req) => `api:${ipKeyGenerator(req.ip)}`,
  handler: reject('Too many requests. Please slow down.'),
});

export const registerRateLimiter = rateLimit({
  windowMs: env.rateLimit.loginWindowMs,
  limit: env.rateLimit.loginMax,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  validate: false,
  keyGenerator: (req) => `register:${ipKeyGenerator(req.ip)}`,
  handler: reject('Too many registration attempts. Please wait and try again.'),
});

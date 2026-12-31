// Service: secure MySQL-backed HTTP sessions with HttpOnly cookies & CSRF tokens.
// Raw session IDs are never stored in MySQL; only SHA-256 digests are persisted.
import crypto from 'node:crypto';
import { env } from '../config/env.js';
import * as sessionRepo from '../repositories/session.repo.js';

const SID_PATTERN = /^[a-f0-9]{64}$/i;

function digest(sid) {
  return crypto.createHash('sha256').update(sid, 'utf8').digest('hex');
}

export function isValidSid(sid) {
  return typeof sid === 'string' && SID_PATTERN.test(sid);
}

/** Minimal RFC 6265 Cookie header parser (zero dependencies). */
export function parseCookies(cookieHeader) {
  const map = Object.create(null);
  if (!cookieHeader || typeof cookieHeader !== 'string') return map;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      map[key] = decodeURIComponent(val);
    } catch {
      map[key] = val;
    }
  }
  return map;
}

export function getSessionIdFromHeader(cookieHeader) {
  const cookies = parseCookies(cookieHeader);
  const raw = cookies[env.session.cookieName];
  return isValidSid(raw) ? raw : null;
}

export function getSessionIdFromRequest(req) {
  return getSessionIdFromHeader(req.headers?.cookie);
}

function serializeCookie(value, maxAgeSeconds) {
  const parts = [
    `${env.session.cookieName}=${value}`,
    'Path=/',
    'HttpOnly',
    `SameSite=${env.session.sameSite}`,
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  if (env.session.secure) parts.push('Secure');
  return parts.join('; ');
}

export function setSessionCookie(res, sid) {
  res.setHeader('Set-Cookie', serializeCookie(sid, env.session.ttlMs / 1000));
}

export function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', serializeCookie('', 0));
}

export function timingSafeTokenEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function createSession(userId = null, data = null) {
  const sid = crypto.randomBytes(32).toString('hex');
  const csrfToken = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + env.session.ttlMs);
  await sessionRepo.deleteExpired().catch(() => {});
  await sessionRepo.create({
    sessionHash: digest(sid),
    userId,
    csrfToken,
    data,
    expiresAt,
  });
  return { sid, csrfToken, expiresAt };
}

/** Rotate session ID on login/register to prevent session fixation attacks. */
export async function rotateSession(oldSid, userId, data = null) {
  if (isValidSid(oldSid)) {
    await sessionRepo.destroy(digest(oldSid)).catch(() => {});
  }
  return createSession(userId, data);
}

export async function resolveSession(sid) {
  if (!isValidSid(sid)) return null;
  const hash = digest(sid);
  const row = await sessionRepo.findActive(hash);
  if (!row) return null;

  // Slide expiration when less than half the lifetime remains (reduces write load).
  const now = Date.now();
  await sessionRepo.touch(
    hash,
    new Date(now + env.session.ttlMs),
    new Date(now + Math.floor(env.session.ttlMs / 2))
  ).catch(() => {});

  let user = null;
  if (row.user_id != null) {
    if (!row.is_active || !['ADMIN', 'PATIENT'].includes(row.role)) {
      await sessionRepo.destroy(hash).catch(() => {});
      return null;
    }
    let prefs = row.notification_prefs;
    if (typeof prefs === 'string') {
      try {
        prefs = JSON.parse(prefs);
      } catch {
        prefs = null;
      }
    }
    user = {
      id: Number(row.user_id),
      role: row.role,
      roleId: Number(row.role_id),
      fullName: row.full_name,
      email: row.email,
      phone: row.phone ?? null,
      isActive: true,
      patientId: row.patient_id != null ? Number(row.patient_id) : null,
      patientCode: row.patient_code ?? null,
      lastLoginAt: row.last_login_at ?? null,
      notificationPrefs: prefs ?? {
        appointmentUpdates: true,
        tokenAlerts: true,
        announcements: true,
      },
    };
  }

  return {
    sid,
    sessionHash: hash,
    csrfToken: row.csrf_token,
    user,
  };
}

export async function ensureCsrfSession(req, res) {
  const existingSid = getSessionIdFromRequest(req);
  if (existingSid) {
    const resolved = await resolveSession(existingSid);
    if (resolved) return resolved;
  }
  const created = await createSession(null);
  setSessionCookie(res, created.sid);
  return {
    sid: created.sid,
    sessionHash: digest(created.sid),
    csrfToken: created.csrfToken,
    user: null,
  };
}

export async function destroySession(sid) {
  if (!isValidSid(sid)) return;
  await sessionRepo.destroy(digest(sid));
}

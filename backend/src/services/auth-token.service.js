// Service: issues and validates revocable opaque bearer tokens.
import crypto from 'node:crypto';
import { env } from '../config/env.js';
import * as authTokenRepo from '../repositories/auth-token.repo.js';
import * as userRepo from '../repositories/user.repo.js';

const TOKEN_PATTERN = /^[a-f0-9]{64}$/i;

function digest(token) {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

function isToken(value) {
  return typeof value === 'string' && TOKEN_PATTERN.test(value);
}

export async function issue(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + env.authToken.ttlMs);
  await authTokenRepo.deleteExpired();
  await authTokenRepo.create(digest(token), userId, expiresAt);
  return token;
}

export async function resolve(token) {
  if (!isToken(token)) return null;
  const tokenHash = digest(token);
  const userId = await authTokenRepo.findUserId(tokenHash);
  if (!userId) return null;

  const user = await userRepo.findAuthUserById(userId);
  if (!user || !user.is_active) {
    await revoke(token);
    return null;
  }
  const now = Date.now();
  await authTokenRepo.touch(
    tokenHash,
    new Date(now + env.authToken.ttlMs),
    new Date(now + Math.floor(env.authToken.ttlMs / 2))
  );
  return user;
}

export async function revoke(token) {
  if (!isToken(token)) return;
  await authTokenRepo.revoke(digest(token));
}

// Repository: opaque authentication tokens (SQL only, parameterised).
import { query } from '../config/database.js';

export async function create(tokenHash, userId, expiresAt) {
  await query(
    'INSERT INTO auth_tokens (token_hash, user_id, expires_at) VALUES (?, ?, ?)',
    [tokenHash, userId, expiresAt]
  );
}

export async function findUserId(tokenHash) {
  const rows = await query(
    'SELECT user_id FROM auth_tokens WHERE token_hash = ? AND expires_at > NOW() LIMIT 1',
    [tokenHash]
  );
  return rows[0]?.user_id ?? null;
}

export async function touch(tokenHash, expiresAt, refreshBefore = null) {
  if (refreshBefore) {
    await query(
      'UPDATE auth_tokens SET expires_at = ? WHERE token_hash = ? AND expires_at <= ?',
      [expiresAt, tokenHash, refreshBefore]
    );
    return;
  }
  await query('UPDATE auth_tokens SET expires_at = ? WHERE token_hash = ?', [expiresAt, tokenHash]);
}

export async function revoke(tokenHash) {
  await query('DELETE FROM auth_tokens WHERE token_hash = ?', [tokenHash]);
}

export async function revokeAllForUser(conn, userId) {
  if (conn) {
    await conn.execute('DELETE FROM auth_tokens WHERE user_id = ?', [userId]);
    return;
  }
  await query('DELETE FROM auth_tokens WHERE user_id = ?', [userId]);
}

export async function deleteExpired() {
  await query('DELETE FROM auth_tokens WHERE expires_at <= NOW()');
}

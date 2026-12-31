// Repository: MySQL-backed server-side sessions (SQL only, parameterised).
import { query } from '../config/database.js';

export async function create({ sessionHash, userId = null, csrfToken, data = null, expiresAt }) {
  await query(
    `INSERT INTO sessions (session_hash, user_id, csrf_token, data, expires_at)
     VALUES (?, ?, ?, ?, ?)`,
    [sessionHash, userId, csrfToken, data ? JSON.stringify(data) : null, expiresAt]
  );
}

export async function findActive(sessionHash) {
  const rows = await query(
    `SELECT s.session_hash, s.user_id, s.csrf_token, s.data, s.expires_at,
            u.role_id, r.name AS role, u.full_name, u.email, u.phone,
            u.notification_prefs, u.is_active, u.last_login_at,
            p.id AS patient_id, p.patient_code
       FROM sessions s
       LEFT JOIN users u ON u.id = s.user_id
       LEFT JOIN roles r ON r.id = u.role_id
       LEFT JOIN patients p ON p.user_id = u.id
      WHERE s.session_hash = ? AND s.expires_at > NOW()
      LIMIT 1`,
    [sessionHash]
  );
  return rows[0] ?? null;
}

export async function touch(sessionHash, expiresAt, refreshBefore = null) {
  if (refreshBefore) {
    await query(
      'UPDATE sessions SET expires_at = ? WHERE session_hash = ? AND expires_at <= ?',
      [expiresAt, sessionHash, refreshBefore]
    );
    return;
  }
  await query('UPDATE sessions SET expires_at = ? WHERE session_hash = ?', [expiresAt, sessionHash]);
}

export async function destroy(sessionHash) {
  await query('DELETE FROM sessions WHERE session_hash = ?', [sessionHash]);
}

export async function destroyAllForUser(conn, userId) {
  if (conn) {
    await conn.execute('DELETE FROM sessions WHERE user_id = ?', [userId]);
    return;
  }
  await query('DELETE FROM sessions WHERE user_id = ?', [userId]);
}

export async function deleteExpired() {
  await query('DELETE FROM sessions WHERE expires_at <= NOW()');
}

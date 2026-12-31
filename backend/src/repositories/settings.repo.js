// Repository: hospital settings stored in app_settings (SQL only).
import { query } from '../config/database.js';

export const PUBLIC_KEYS = Object.freeze([
  'hospital_name',
  'hospital_tagline',
  'hospital_phone',
  'hospital_emergency_phone',
  'hospital_email',
  'hospital_address',
  'hospital_hours',
  'prototype_notice',
  'token_display_refresh_seconds',
]);

export async function listAll() {
  return query('SELECT setting_key, setting_value, description, updated_at FROM app_settings ORDER BY setting_key ASC');
}

export async function listPublic() {
  const placeholders = PUBLIC_KEYS.map(() => '?').join(',');
  return query(
    `SELECT setting_key, setting_value FROM app_settings WHERE setting_key IN (${placeholders})`,
    PUBLIC_KEYS
  );
}

export async function upsert(conn, key, value, description = null, updatedBy = null) {
  const sql = `INSERT INTO app_settings (setting_key, setting_value, description, updated_by)
               VALUES (?, ?, ?, ?)
               ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_by = VALUES(updated_by)`;
  const params = [key, String(value), description, updatedBy];
  if (conn) {
    await conn.execute(sql, params);
    return;
  }
  await query(sql, params);
}

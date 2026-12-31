// Service: hospital settings (public subset & ADMIN full management).
import { withTransaction } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import * as settingsRepo from '../repositories/settings.repo.js';
import * as auditService from './audit.service.js';

const EDITABLE_KEYS = new Set([
  'hospital_name',
  'hospital_tagline',
  'hospital_phone',
  'hospital_emergency_phone',
  'hospital_email',
  'hospital_address',
  'hospital_hours',
  'prototype_notice',
  'token_display_refresh_seconds',
  'default_slot_minutes',
]);

export async function getPublicSettings() {
  const rows = await settingsRepo.listPublic();
  const map = {};
  for (const r of rows) map[r.setting_key] = r.setting_value;
  return {
    hospitalName: map.hospital_name || 'MediQueue Hospital',
    hospitalTagline: map.hospital_tagline || 'Priority-based outpatient queueing powered by C++17',
    hospitalPhone: map.hospital_phone || '+1 (800) 555-0190',
    emergencyPhone: map.hospital_emergency_phone || '+1 (800) 555-0199',
    hospitalEmail: map.hospital_email || 'contact@mediqueue.example',
    hospitalAddress: map.hospital_address || '42 Wellness Avenue, Medical District',
    hospitalHours: map.hospital_hours || 'Mon - Sat: 8:00 AM - 8:00 PM (Emergency 24/7)',
    prototypeNotice: map.prototype_notice || 'Academic prototype using fictional data only. Not for real clinical use.',
    displayRefreshSeconds: Number(map.token_display_refresh_seconds) || 10,
  };
}

export async function listAllSettings() {
  const rows = await settingsRepo.listAll();
  return rows.map((r) => ({
    key: r.setting_key,
    value: r.setting_value,
    description: r.description ?? null,
    updatedAt: r.updated_at,
  }));
}

export async function updateSettings(updates, actor, meta = {}) {
  const entries = Object.entries(updates || {}).filter(([k]) => EDITABLE_KEYS.has(k));
  if (entries.length === 0) throw ApiError.badRequest('No valid settings were supplied.');

  await withTransaction(async (conn) => {
    for (const [key, value] of entries) {
      await settingsRepo.upsert(conn, key, String(value).trim().slice(0, 255), null, actor.id);
    }
    await auditService.record(conn, {
      userId: actor.id,
      action: 'SETTINGS_UPDATED',
      entityType: 'SETTING',
      entityId: 'app_settings',
      description: `Updated hospital settings (${entries.map(([k]) => k).join(', ')})`,
      metadata: { keys: entries.map(([k]) => k) },
      ipAddress: meta.ip,
    });
  });

  return listAllSettings();
}

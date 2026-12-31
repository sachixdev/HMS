-- ============================================================================
-- Migration 007: Two-role architecture (ADMIN & PATIENT), MySQL-backed
-- sessions with CSRF, doctors detached from login accounts, patient-to-user
-- link, medical record release controls, clinical authorization fields,
-- appointment PENDING approval status, and user notification preferences.
-- Safe & idempotent on MySQL 8.0+ / 9.x (guards every ALTER via info_schema).
-- ============================================================================

-- 1. Ensure ADMIN and PATIENT roles exist (do not delete legacy rows referenced by FKs).
INSERT IGNORE INTO roles (name, description) VALUES
  ('ADMIN', 'Hospital administrator with full operational management access'),
  ('PATIENT', 'Patient self-service portal (own appointments, tokens, queue tracking and released records)');

-- 2. MySQL-backed server-side sessions table (hashed session IDs + CSRF token).
CREATE TABLE IF NOT EXISTS sessions (
  session_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  user_id      BIGINT UNSIGNED NULL,
  csrf_token   CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  data         JSON NULL,
  created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at   DATETIME NOT NULL,
  PRIMARY KEY (session_hash),
  KEY idx_sessions_user (user_id, expires_at),
  KEY idx_sessions_expires (expires_at),
  CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users (id)
    ON DELETE CASCADE ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Server-side HTTP sessions with CSRF tokens';

-- 3. Doctors become independent database entities (no login accounts required).
SET @c = (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'doctors' AND column_name = 'full_name');
SET @sql = IF(@c = 0, 'ALTER TABLE doctors ADD COLUMN full_name VARCHAR(100) NULL AFTER user_id', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @c = (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'doctors' AND column_name = 'email');
SET @sql = IF(@c = 0, 'ALTER TABLE doctors ADD COLUMN email VARCHAR(120) NULL AFTER full_name', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @c = (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'doctors' AND column_name = 'phone');
SET @sql = IF(@c = 0, 'ALTER TABLE doctors ADD COLUMN phone VARCHAR(20) NULL AFTER email', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @c = (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'doctors' AND column_name = 'is_active');
SET @sql = IF(@c = 0, 'ALTER TABLE doctors ADD COLUMN is_active TINYINT(1) NOT NULL DEFAULT 1 AFTER is_available', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- Copy existing doctor names/contacts from users before detaching user_id.
UPDATE doctors d
  JOIN users u ON u.id = d.user_id
   SET d.full_name = COALESCE(d.full_name, u.full_name),
       d.email = COALESCE(d.email, u.email),
       d.phone = COALESCE(d.phone, u.phone),
       d.is_active = IF(u.is_active = 1, d.is_active, 0)
 WHERE d.user_id IS NOT NULL;

UPDATE doctors SET full_name = CONCAT('Doctor #', id) WHERE full_name IS NULL OR full_name = '';

ALTER TABLE doctors MODIFY COLUMN full_name VARCHAR(100) NOT NULL;
ALTER TABLE doctors MODIFY COLUMN user_id BIGINT UNSIGNED NULL;

-- Detach doctors from login accounts cleanly.
UPDATE doctors SET user_id = NULL WHERE user_id IS NOT NULL;

-- 4. Link patient user accounts to patients table.
SET @c = (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'patients' AND column_name = 'user_id');
SET @sql = IF(@c = 0, 'ALTER TABLE patients ADD COLUMN user_id BIGINT UNSIGNED NULL AFTER id', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @c = (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'patients' AND index_name = 'uq_patients_user');
SET @sql = IF(@c = 0, 'ALTER TABLE patients ADD UNIQUE KEY uq_patients_user (user_id)', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @c = (SELECT COUNT(*) FROM information_schema.table_constraints WHERE table_schema = DATABASE() AND table_name = 'patients' AND constraint_name = 'fk_patients_user');
SET @sql = IF(@c = 0, 'ALTER TABLE patients ADD CONSTRAINT fk_patients_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL ON UPDATE RESTRICT', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- 5. Medical records release & clinical lock columns.
SET @c = (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'medical_records' AND column_name = 'is_released');
SET @sql = IF(@c = 0, 'ALTER TABLE medical_records ADD COLUMN is_released TINYINT(1) NOT NULL DEFAULT 0 AFTER height_cm', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @c = (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'medical_records' AND column_name = 'released_at');
SET @sql = IF(@c = 0, 'ALTER TABLE medical_records ADD COLUMN released_at DATETIME NULL AFTER is_released', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @c = (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'medical_records' AND column_name = 'released_by');
SET @sql = IF(@c = 0, 'ALTER TABLE medical_records ADD COLUMN released_by BIGINT UNSIGNED NULL AFTER released_at', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @c = (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'medical_records' AND column_name = 'clinical_authorizer');
SET @sql = IF(@c = 0, 'ALTER TABLE medical_records ADD COLUMN clinical_authorizer VARCHAR(120) NULL AFTER released_by', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @c = (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'medical_records' AND column_name = 'is_clinical_locked');
SET @sql = IF(@c = 0, 'ALTER TABLE medical_records ADD COLUMN is_clinical_locked TINYINT(1) NOT NULL DEFAULT 0 AFTER clinical_authorizer', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- 6. Notification preferences on users (persisted in MySQL, never localStorage).
SET @c = (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'users' AND column_name = 'notification_prefs');
SET @sql = IF(@c = 0, 'ALTER TABLE users ADD COLUMN notification_prefs JSON NULL AFTER phone', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- 7. Priority change clinical authorization & academic demo flags.
SET @c = (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'priority_change_history' AND column_name = 'clinical_authorizer');
SET @sql = IF(@c = 0, 'ALTER TABLE priority_change_history ADD COLUMN clinical_authorizer VARCHAR(120) NULL AFTER reason', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @c = (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'priority_change_history' AND column_name = 'is_demo_scenario');
SET @sql = IF(@c = 0, 'ALTER TABLE priority_change_history ADD COLUMN is_demo_scenario TINYINT(1) NOT NULL DEFAULT 0 AFTER clinical_authorizer', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- 8. Support PENDING appointments awaiting admin approval (and guard unique active slot key).
ALTER TABLE appointments
  MODIFY COLUMN status ENUM('PENDING','BOOKED','CHECKED_IN','COMPLETED','CANCELLED','NO_SHOW') NOT NULL DEFAULT 'BOOKED';

SET @gen = (SELECT GENERATION_EXPRESSION FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'appointments' AND column_name = 'active_slot_key');
SET @needs_slot_rebuild = IF(@gen IS NOT NULL AND LOCATE('PENDING', @gen) = 0, 1, 0);
SET @sql = IF(@needs_slot_rebuild = 1, 'ALTER TABLE appointments DROP INDEX uq_appointments_active_slot', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;
SET @sql = IF(@needs_slot_rebuild = 1, 'ALTER TABLE appointments DROP COLUMN active_slot_key', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;
SET @sql = IF(@needs_slot_rebuild = 1, 'ALTER TABLE appointments ADD COLUMN active_slot_key VARCHAR(64) GENERATED ALWAYS AS (CASE WHEN status IN (''PENDING'',''BOOKED'',''CHECKED_IN'') THEN CONCAT(doctor_id, ''|'', appointment_date, ''|'', appointment_time) ELSE NULL END) STORED', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;
SET @sql = IF(@needs_slot_rebuild = 1, 'ALTER TABLE appointments ADD UNIQUE KEY uq_appointments_active_slot (active_slot_key)', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @c = (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'appointments' AND column_name = 'approved_by');
SET @sql = IF(@c = 0, 'ALTER TABLE appointments ADD COLUMN approved_by BIGINT UNSIGNED NULL AFTER booked_by', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @c = (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'appointments' AND column_name = 'approved_at');
SET @sql = IF(@c = 0, 'ALTER TABLE appointments ADD COLUMN approved_at DATETIME NULL AFTER approved_by', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- 9. Deactivate legacy non-ADMIN/PATIENT login accounts & revoke old bearer tokens.
UPDATE users u
  JOIN roles r ON r.id = u.role_id
   SET u.is_active = 0
 WHERE r.name NOT IN ('ADMIN', 'PATIENT');

DELETE FROM auth_tokens;

-- 10. Seed default hospital contact / display settings safely.
INSERT IGNORE INTO app_settings (setting_key, setting_value, description) VALUES
  ('hospital_phone', '+1 (800) 555-0190', 'Main hospital reception contact number'),
  ('hospital_emergency_phone', '+1 (800) 555-0199', '24/7 emergency & triage desk phone number'),
  ('hospital_email', 'contact@mediqueue.example', 'General hospital support email'),
  ('hospital_address', '42 Wellness Avenue, Medical District', 'Hospital campus street address'),
  ('hospital_hours', 'Mon - Sat: 8:00 AM - 8:00 PM (Emergency 24/7)', 'Outpatient visiting hours');

-- ============================================================================
-- MediQueue - Hospital Management System Using Priority Queue in C++
-- database/schema.sql  |  MySQL 8.0+  |  InnoDB  |  utf8mb4
-- ----------------------------------------------------------------------------
-- ACADEMIC PROTOTYPE. All data is fictional. Priority levels are an academic
-- demonstration and are NOT a validated clinical triage protocol.
-- ----------------------------------------------------------------------------
-- This file is the canonical, complete schema (fresh install).
-- Incremental migrations live in database/migrations/ and create the same
-- objects with "IF NOT EXISTS", so both paths converge on one design.
-- ============================================================================

CREATE DATABASE IF NOT EXISTS mediqueue_db
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_0900_ai_ci;

USE mediqueue_db;

SET NAMES utf8mb4;

-- ----------------------------------------------------------------------------
-- Drop existing objects (child tables first) so this script can re-run cleanly
-- ----------------------------------------------------------------------------
DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS auth_tokens;
DROP TABLE IF EXISTS audit_logs;
DROP TABLE IF EXISTS notifications;
DROP TABLE IF EXISTS medical_records;
DROP TABLE IF EXISTS priority_change_history;
DROP TABLE IF EXISTS queue_entries;
DROP TABLE IF EXISTS visits;
DROP TABLE IF EXISTS appointments;
DROP TABLE IF EXISTS doctor_schedules;
DROP TABLE IF EXISTS doctors;
DROP TABLE IF EXISTS patients;
DROP TABLE IF EXISTS app_settings;
DROP TABLE IF EXISTS sequence_counters;
DROP TABLE IF EXISTS users;
DROP TABLE IF EXISTS departments;
DROP TABLE IF EXISTS priority_levels;
DROP TABLE IF EXISTS roles;

-- ============================================================================
-- 1. roles - application roles for role-based access control
-- ============================================================================
CREATE TABLE roles (
  id          TINYINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name        VARCHAR(20)      NOT NULL COMMENT 'ADMIN, PATIENT',
  description VARCHAR(255)     NOT NULL,
  created_at  DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_roles_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Application roles (RBAC)';

-- ============================================================================
-- 2. priority_levels - fictional five-level academic priority scale
-- ============================================================================
CREATE TABLE priority_levels (
  level               TINYINT UNSIGNED NOT NULL COMMENT '5 = highest, 1 = lowest',
  name                VARCHAR(20)      NOT NULL,
  color               VARCHAR(16)      NOT NULL COMMENT 'UI colour token (hex)',
  description         VARCHAR(255)     NOT NULL,
  target_wait_minutes SMALLINT UNSIGNED NULL COMMENT 'Demo target only, not clinical guidance',
  PRIMARY KEY (level),
  UNIQUE KEY uq_priority_levels_name (name),
  CONSTRAINT chk_priority_levels_range CHECK (level BETWEEN 1 AND 5)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Academic priority scale: 5 Critical .. 1 Routine (fictional)';

-- ============================================================================
-- 3. departments - hospital departments, each owns one logical priority queue
-- ============================================================================
CREATE TABLE departments (
  id          SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT,
  code        VARCHAR(8)        NOT NULL COMMENT 'Short code used in token IDs, e.g. CARD',
  name        VARCHAR(80)       NOT NULL,
  description VARCHAR(255)      NULL,
  location    VARCHAR(120)      NULL,
  is_active   TINYINT(1)        NOT NULL DEFAULT 1,
  created_at  DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_departments_code (code),
  UNIQUE KEY uq_departments_name (name),
  CONSTRAINT chk_departments_code_format CHECK (code REGEXP '^[A-Z]{2,8}$')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Hospital departments (one Max Heap queue per department)';

-- ============================================================================
-- 4. users - staff accounts (administrators, receptionists, doctors, nurses)
-- ============================================================================
CREATE TABLE users (
  id            BIGINT UNSIGNED  NOT NULL AUTO_INCREMENT,
  role_id       TINYINT UNSIGNED NOT NULL,
  full_name     VARCHAR(100)     NOT NULL,
  email         VARCHAR(120)     NOT NULL,
  password_hash VARCHAR(100)     NOT NULL COMMENT 'bcrypt hash - plaintext passwords are never stored',
  phone         VARCHAR(20)      NULL,
  notification_prefs JSON        NULL,
  is_active     TINYINT(1)       NOT NULL DEFAULT 1,
  last_login_at DATETIME         NULL,
  created_at    DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_email (email),
  KEY idx_users_role (role_id),
  KEY idx_users_active (is_active),
  CONSTRAINT fk_users_role FOREIGN KEY (role_id) REFERENCES roles (id)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT chk_users_email CHECK (email LIKE '%_@_%')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Staff user accounts';

-- ============================================================================
-- 5. patients - patient master record (unique patient code)
-- ============================================================================
CREATE TABLE patients (
  id                       BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id                  BIGINT UNSIGNED NULL COMMENT 'Optional linked PATIENT login account',
  patient_code             VARCHAR(16)     NOT NULL COMMENT 'Public unique patient ID, e.g. PT-000001',
  full_name                VARCHAR(120)    NOT NULL,
  date_of_birth            DATE            NOT NULL,
  gender                   ENUM('MALE','FEMALE','OTHER') NOT NULL,
  phone                    VARCHAR(20)     NOT NULL,
  email                    VARCHAR(120)    NULL,
  address                  VARCHAR(255)    NULL,
  blood_group              ENUM('A+','A-','B+','B-','AB+','AB-','O+','O-','UNKNOWN') NOT NULL DEFAULT 'UNKNOWN',
  emergency_contact_name   VARCHAR(100)    NULL,
  emergency_contact_phone  VARCHAR(20)     NULL,
  created_by               BIGINT UNSIGNED NULL,
  created_at               DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at               DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_patients_code (patient_code),
  UNIQUE KEY uq_patients_user (user_id),
  KEY idx_patients_name (full_name),
  KEY idx_patients_phone (phone),
  CONSTRAINT fk_patients_user FOREIGN KEY (user_id) REFERENCES users (id)
    ON DELETE SET NULL ON UPDATE RESTRICT,
  CONSTRAINT fk_patients_created_by FOREIGN KEY (created_by) REFERENCES users (id)
    ON DELETE SET NULL ON UPDATE RESTRICT,
  CONSTRAINT chk_patients_dob CHECK (date_of_birth >= '1900-01-01' AND date_of_birth < '2100-01-01')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Patient master records (fictional demo data)';

-- ============================================================================
-- 6. doctors - independent hospital entities (no login accounts)
-- ============================================================================
CREATE TABLE doctors (
  id              INT UNSIGNED     NOT NULL AUTO_INCREMENT,
  user_id         BIGINT UNSIGNED  NULL COMMENT 'Unused legacy column (doctors have no login accounts)',
  full_name       VARCHAR(100)     NOT NULL,
  email           VARCHAR(120)     NULL,
  phone           VARCHAR(20)      NULL,
  department_id   SMALLINT UNSIGNED NOT NULL,
  specialization  VARCHAR(120)     NOT NULL,
  license_number  VARCHAR(40)      NOT NULL,
  room_number     VARCHAR(16)      NULL,
  is_available    TINYINT(1)       NOT NULL DEFAULT 1 COMMENT 'Manual availability toggle for appointments',
  is_active       TINYINT(1)       NOT NULL DEFAULT 1 COMMENT 'Soft-delete flag managed by ADMIN',
  created_at      DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_doctors_user (user_id),
  UNIQUE KEY uq_doctors_license (license_number),
  KEY idx_doctors_department (department_id, is_available),
  CONSTRAINT fk_doctors_user FOREIGN KEY (user_id) REFERENCES users (id)
    ON DELETE SET NULL ON UPDATE RESTRICT,
  CONSTRAINT fk_doctors_department FOREIGN KEY (department_id) REFERENCES departments (id)
    ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Doctor profiles (1:1 with users, N:1 with departments)';

-- ============================================================================
-- 7. doctor_schedules - recurring weekly availability windows per doctor
-- ============================================================================
CREATE TABLE doctor_schedules (
  id          INT UNSIGNED      NOT NULL AUTO_INCREMENT,
  doctor_id   INT UNSIGNED      NOT NULL,
  day_of_week TINYINT UNSIGNED  NOT NULL COMMENT 'ISO day: 1 = Monday .. 7 = Sunday',
  start_time  TIME              NOT NULL,
  end_time    TIME              NOT NULL,
  slot_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 15,
  is_active   TINYINT(1)        NOT NULL DEFAULT 1,
  created_at  DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_schedules_doctor_day_start (doctor_id, day_of_week, start_time),
  KEY idx_schedules_doctor_day (doctor_id, day_of_week, is_active),
  CONSTRAINT fk_schedules_doctor FOREIGN KEY (doctor_id) REFERENCES doctors (id)
    ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT chk_schedules_day CHECK (day_of_week BETWEEN 1 AND 7),
  CONSTRAINT chk_schedules_time CHECK (end_time > start_time),
  CONSTRAINT chk_schedules_slot CHECK (slot_minutes BETWEEN 5 AND 240)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Recurring weekly doctor availability windows';

-- ============================================================================
-- 8. app_settings - editable administrative settings (key/value)
-- ============================================================================
CREATE TABLE app_settings (
  setting_key   VARCHAR(60)     NOT NULL,
  setting_value VARCHAR(255)    NOT NULL,
  description   VARCHAR(255)    NULL,
  updated_by    BIGINT UNSIGNED NULL,
  updated_at    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (setting_key),
  CONSTRAINT fk_settings_user FOREIGN KEY (updated_by) REFERENCES users (id)
    ON DELETE SET NULL ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Administrative key/value settings';

-- ============================================================================
-- 9. sequence_counters - persistent, transaction-safe counters
--    Used to allocate arrival_sequence (FIFO tie-breaker) across restarts.
-- ============================================================================
CREATE TABLE sequence_counters (
  name          VARCHAR(40)     NOT NULL,
  current_value BIGINT UNSIGNED NOT NULL DEFAULT 0,
  updated_at    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (name),
  CONSTRAINT chk_sequence_non_negative CHECK (current_value >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Persistent sequence counters (e.g. ARRIVAL_SEQUENCE)';

-- ============================================================================
-- 10. appointments - booked doctor slots
-- ============================================================================
CREATE TABLE appointments (
  id                  BIGINT UNSIGNED  NOT NULL AUTO_INCREMENT,
  appointment_code    VARCHAR(20)      NOT NULL COMMENT 'Public appointment ID, e.g. APT-000123',
  patient_id          BIGINT UNSIGNED  NOT NULL,
  doctor_id           INT UNSIGNED     NOT NULL,
  appointment_date    DATE             NOT NULL,
  appointment_time    TIME             NOT NULL,
  duration_minutes    SMALLINT UNSIGNED NOT NULL DEFAULT 15,
  reason              VARCHAR(255)     NULL,
  status              ENUM('PENDING','BOOKED','CHECKED_IN','COMPLETED','CANCELLED','NO_SHOW') NOT NULL DEFAULT 'BOOKED',
  booked_by           BIGINT UNSIGNED  NULL,
  approved_by         BIGINT UNSIGNED  NULL,
  approved_at         DATETIME         NULL,
  checked_in_at       DATETIME         NULL,
  cancelled_by        BIGINT UNSIGNED  NULL,
  cancelled_at        DATETIME         NULL,
  cancellation_reason VARCHAR(255)     NULL,
  created_at          DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  -- Generated key: non-NULL only for live appointments. The UNIQUE index on it
  -- prevents two active bookings for the same doctor, date and start time.
  active_slot_key     VARCHAR(64) GENERATED ALWAYS AS (
                        CASE WHEN status IN ('PENDING','BOOKED','CHECKED_IN')
                             THEN CONCAT(doctor_id, '|', appointment_date, '|', appointment_time)
                             ELSE NULL END
                      ) STORED,
  PRIMARY KEY (id),
  UNIQUE KEY uq_appointments_code (appointment_code),
  UNIQUE KEY uq_appointments_active_slot (active_slot_key),
  KEY idx_appointments_doctor_date (doctor_id, appointment_date, status),
  KEY idx_appointments_patient_date (patient_id, appointment_date),
  KEY idx_appointments_status (status, appointment_date),
  CONSTRAINT fk_appointments_patient FOREIGN KEY (patient_id) REFERENCES patients (id)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_appointments_doctor FOREIGN KEY (doctor_id) REFERENCES doctors (id)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_appointments_booked_by FOREIGN KEY (booked_by) REFERENCES users (id)
    ON DELETE SET NULL ON UPDATE RESTRICT,
  CONSTRAINT fk_appointments_cancelled_by FOREIGN KEY (cancelled_by) REFERENCES users (id)
    ON DELETE SET NULL ON UPDATE RESTRICT,
  CONSTRAINT chk_appointments_duration CHECK (duration_minutes BETWEEN 5 AND 120),
  CONSTRAINT chk_appointments_cancel CHECK (
    (status <> 'CANCELLED') OR (cancelled_at IS NOT NULL)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Appointments (duplicate active slots prevented by uq_appointments_active_slot)';

-- ============================================================================
-- 11. visits - one hospital visit per patient encounter (walk-in or from an
--     appointment). A visit can contain queue entries in several departments.
-- ============================================================================
CREATE TABLE visits (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  visit_code     VARCHAR(24)     NOT NULL COMMENT 'Public visit ID, e.g. VIS-20261228-001',
  patient_id     BIGINT UNSIGNED NOT NULL,
  appointment_id BIGINT UNSIGNED NULL COMMENT 'At most one visit per appointment (1:0..1)',
  visit_date     DATE            NOT NULL,
  chief_complaint VARCHAR(500)   NULL,
  status         ENUM('OPEN','CLOSED') NOT NULL DEFAULT 'OPEN',
  created_by     BIGINT UNSIGNED NULL,
  created_at     DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  closed_at      DATETIME        NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_visits_code (visit_code),
  UNIQUE KEY uq_visits_appointment (appointment_id),
  KEY idx_visits_patient_date (patient_id, visit_date),
  KEY idx_visits_status (status, visit_date),
  CONSTRAINT fk_visits_patient FOREIGN KEY (patient_id) REFERENCES patients (id)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_visits_appointment FOREIGN KEY (appointment_id) REFERENCES appointments (id)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_visits_created_by FOREIGN KEY (created_by) REFERENCES users (id)
    ON DELETE SET NULL ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Patient visits; each visit may hold queue entries in multiple departments';

-- ============================================================================
-- 12. queue_entries - the operational queue (scheduling engine mirrors the
--     WAITING rows of each department in a C++ Max Heap)
-- ============================================================================
CREATE TABLE queue_entries (
  id                      BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT COMMENT 'Unique queue entry ID',
  token_id                VARCHAR(24)       NOT NULL COMMENT 'Unique public token ID, e.g. CARD-20261228-001',
  token_number            INT UNSIGNED      NOT NULL COMMENT 'Daily token number within the department',
  token_date              DATE              NOT NULL COMMENT 'Department-local day the token belongs to',
  visit_id                BIGINT UNSIGNED   NOT NULL,
  department_id           SMALLINT UNSIGNED NOT NULL,
  priority_level          TINYINT UNSIGNED  NOT NULL DEFAULT 1 COMMENT 'Clinician-assigned level 1..5 (FIFO on ties)',
  arrival_sequence        BIGINT UNSIGNED   NOT NULL COMMENT 'Persistent monotonic check-in order; FIFO tie-breaker',
  status                  ENUM('WAITING','CALLED','IN_CONSULTATION','COMPLETED','CANCELLED','TRANSFERRED')
                          NOT NULL DEFAULT 'WAITING',
  check_in_time           DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP,
  called_time             DATETIME          NULL,
  consultation_start_time DATETIME          NULL,
  completion_time         DATETIME          NULL,
  assigned_doctor_id      INT UNSIGNED      NULL,
  priority_reason         VARCHAR(255)      NULL COMMENT 'Reason recorded for the current priority',
  priority_set_by         BIGINT UNSIGNED   NULL COMMENT 'Authorised user who set the current priority',
  transferred_to_entry_id BIGINT UNSIGNED   NULL COMMENT 'New entry created when the patient is transferred',
  created_by              BIGINT UNSIGNED   NULL,
  updated_at              DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  -- Generated key: non-NULL only while the entry is active. The UNIQUE index on
  -- it prevents a second active entry for the same visit and department.
  active_scope_key        VARCHAR(64) GENERATED ALWAYS AS (
                            CASE WHEN status IN ('WAITING','CALLED','IN_CONSULTATION')
                                 THEN CONCAT(visit_id, ':', department_id)
                                 ELSE NULL END
                          ) STORED,
  PRIMARY KEY (id),
  UNIQUE KEY uq_queue_token_id (token_id),
  UNIQUE KEY uq_queue_arrival_sequence (arrival_sequence),
  UNIQUE KEY uq_queue_dept_date_token (department_id, token_date, token_number),
  UNIQUE KEY uq_queue_active_scope (active_scope_key),
  KEY idx_queue_dept_status_priority (department_id, status, priority_level, arrival_sequence),
  KEY idx_queue_visit (visit_id),
  KEY idx_queue_doctor (assigned_doctor_id),
  KEY idx_queue_status_checkin (status, check_in_time),
  KEY idx_queue_entry_token_date (token_date),
  CONSTRAINT fk_queue_visit FOREIGN KEY (visit_id) REFERENCES visits (id)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_queue_department FOREIGN KEY (department_id) REFERENCES departments (id)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_queue_priority FOREIGN KEY (priority_level) REFERENCES priority_levels (level)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_queue_doctor FOREIGN KEY (assigned_doctor_id) REFERENCES doctors (id)
    ON DELETE SET NULL ON UPDATE RESTRICT,
  CONSTRAINT fk_queue_priority_set_by FOREIGN KEY (priority_set_by) REFERENCES users (id)
    ON DELETE SET NULL ON UPDATE RESTRICT,
  CONSTRAINT fk_queue_transferred_to FOREIGN KEY (transferred_to_entry_id) REFERENCES queue_entries (id)
    ON DELETE SET NULL ON UPDATE RESTRICT,
  CONSTRAINT fk_queue_created_by FOREIGN KEY (created_by) REFERENCES users (id)
    ON DELETE SET NULL ON UPDATE RESTRICT,
  CONSTRAINT chk_queue_token_number CHECK (token_number >= 1),
  CONSTRAINT chk_queue_arrival_sequence CHECK (arrival_sequence >= 1),
  CONSTRAINT chk_queue_time_order CHECK (
    completion_time IS NULL OR completion_time >= check_in_time
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Departmental queue entries. Status changes are enforced by the service layer.';

-- ============================================================================
-- 13. priority_change_history - complete audit trail of priority decisions
-- ============================================================================
CREATE TABLE priority_change_history (
  id                BIGINT UNSIGNED  NOT NULL AUTO_INCREMENT,
  queue_entry_id    BIGINT UNSIGNED  NOT NULL,
  previous_priority TINYINT UNSIGNED NULL COMMENT 'NULL for the initial assignment',
  new_priority      TINYINT UNSIGNED NOT NULL,
  change_type       ENUM('INITIAL_ASSIGNMENT','ESCALATION','DE-ESCALATION','TRANSFER') NOT NULL,
  reason            VARCHAR(255)     NOT NULL,
  clinical_authorizer VARCHAR(120)   NULL,
  is_demo_scenario  TINYINT(1)       NOT NULL DEFAULT 0,
  changed_by        BIGINT UNSIGNED  NOT NULL,
  changed_at        DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_pch_entry (queue_entry_id, changed_at),
  KEY idx_pch_changed_by (changed_by, changed_at),
  KEY idx_pch_new_priority (new_priority),
  CONSTRAINT fk_pch_entry FOREIGN KEY (queue_entry_id) REFERENCES queue_entries (id)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_pch_previous_priority FOREIGN KEY (previous_priority) REFERENCES priority_levels (level)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_pch_new_priority FOREIGN KEY (new_priority) REFERENCES priority_levels (level)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_pch_changed_by FOREIGN KEY (changed_by) REFERENCES users (id)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT chk_pch_reason CHECK (CHAR_LENGTH(TRIM(reason)) >= 5),
  CONSTRAINT chk_pch_change CHECK (previous_priority IS NULL OR previous_priority <> new_priority)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Immutable audit trail for every priority assignment or change';

-- ============================================================================
-- 14. medical_records - clinical notes attached to a visit (restricted access)
-- ============================================================================
CREATE TABLE medical_records (
  id            BIGINT UNSIGNED  NOT NULL AUTO_INCREMENT,
  visit_id      BIGINT UNSIGNED  NOT NULL,
  doctor_id     INT UNSIGNED     NULL,
  record_type   ENUM('CONSULTATION_NOTE','DIAGNOSIS','PRESCRIPTION','LAB_RESULT','VITALS') NOT NULL,
  title         VARCHAR(150)     NOT NULL,
  content       TEXT             NOT NULL,
  blood_pressure VARCHAR(20)     NULL,
  temperature_c DECIMAL(4,1)     NULL,
  pulse_bpm     SMALLINT UNSIGNED NULL,
  weight_kg     DECIMAL(5,2)     NULL,
  height_cm     DECIMAL(5,2)     NULL,
  is_released   TINYINT(1)       NOT NULL DEFAULT 0,
  released_at   DATETIME         NULL,
  released_by   BIGINT UNSIGNED  NULL,
  clinical_authorizer VARCHAR(120) NULL,
  is_clinical_locked TINYINT(1)  NOT NULL DEFAULT 0,
  created_by    BIGINT UNSIGNED  NOT NULL,
  created_at    DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_records_visit (visit_id, created_at),
  KEY idx_records_doctor (doctor_id, created_at),
  KEY idx_records_type (record_type),
  CONSTRAINT fk_records_visit FOREIGN KEY (visit_id) REFERENCES visits (id)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_records_doctor FOREIGN KEY (doctor_id) REFERENCES doctors (id)
    ON DELETE SET NULL ON UPDATE RESTRICT,
  CONSTRAINT fk_records_created_by FOREIGN KEY (created_by) REFERENCES users (id)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT chk_records_vitals CHECK (
    (temperature_c IS NULL OR temperature_c BETWEEN 25.0 AND 45.0) AND
    (pulse_bpm IS NULL OR pulse_bpm BETWEEN 20 AND 260) AND
    (weight_kg IS NULL OR weight_kg BETWEEN 0.5 AND 400.0) AND
    (height_cm IS NULL OR height_cm BETWEEN 20.0 AND 260.0)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Clinical records (fictional). Access restricted to authorised clinical staff.';

-- ============================================================================
-- 15. notifications - in-app notifications for users or whole roles
-- ============================================================================
CREATE TABLE notifications (
  id         BIGINT UNSIGNED  NOT NULL AUTO_INCREMENT,
  user_id    BIGINT UNSIGNED  NULL COMMENT 'Target user (NULL = broadcast to a role)',
  role_id    TINYINT UNSIGNED NULL COMMENT 'Target role for broadcasts',
  title      VARCHAR(120)     NOT NULL,
  message    VARCHAR(500)     NOT NULL,
  type       ENUM('INFO','SUCCESS','WARNING','CRITICAL') NOT NULL DEFAULT 'INFO',
  link       VARCHAR(255)     NULL,
  is_read    TINYINT(1)       NOT NULL DEFAULT 0,
  read_at    DATETIME         NULL,
  created_at DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_notifications_user (user_id, is_read, created_at),
  KEY idx_notifications_role (role_id, is_read, created_at),
  CONSTRAINT fk_notifications_user FOREIGN KEY (user_id) REFERENCES users (id)
    ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT fk_notifications_role FOREIGN KEY (role_id) REFERENCES roles (id)
    ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT chk_notifications_target CHECK (user_id IS NOT NULL OR role_id IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='In-app notifications';

-- ============================================================================
-- 16. audit_logs - append-only security and activity audit trail
-- ============================================================================
CREATE TABLE audit_logs (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     BIGINT UNSIGNED NULL COMMENT 'NULL for anonymous or system actions',
  action      VARCHAR(60)     NOT NULL COMMENT 'e.g. LOGIN, PATIENT_REGISTERED, PRIORITY_ESCALATED',
  entity_type VARCHAR(40)     NOT NULL COMMENT 'e.g. PATIENT, QUEUE_ENTRY, APPOINTMENT',
  entity_id   VARCHAR(64)     NULL,
  description VARCHAR(255)    NULL,
  metadata    JSON            NULL,
  ip_address  VARCHAR(45)     NULL,
  created_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_audit_entity (entity_type, entity_id),
  KEY idx_audit_user (user_id, created_at),
  KEY idx_audit_created (created_at),
  KEY idx_audit_action (action, created_at),
  CONSTRAINT fk_audit_user FOREIGN KEY (user_id) REFERENCES users (id)
    ON DELETE SET NULL ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Security and activity audit log';

-- ============================================================================
-- 17. auth_tokens - hashed, revocable bearer-token records
-- Migration 005 replaces the cookie-backed sessions created by migration 004.
-- ============================================================================
CREATE TABLE sessions (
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

CREATE TABLE auth_tokens (
  token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  user_id    BIGINT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  PRIMARY KEY (token_hash),
  KEY idx_auth_tokens_user (user_id, expires_at),
  KEY idx_auth_tokens_expires (expires_at),
  CONSTRAINT fk_auth_tokens_user FOREIGN KEY (user_id) REFERENCES users (id)
    ON DELETE CASCADE ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Hashed revocable bearer authentication tokens';

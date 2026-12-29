-- ============================================================================
-- Migration 001: core tables
-- roles, priority_levels, departments, users, patients, doctors,
-- doctor_schedules, app_settings, sequence_counters
-- Target database is selected by the migration runner (DB_NAME).
-- Idempotent: uses CREATE TABLE IF NOT EXISTS.
-- ============================================================================

CREATE TABLE IF NOT EXISTS roles (
  id          TINYINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name        VARCHAR(20)      NOT NULL COMMENT 'ADMIN, RECEPTIONIST, DOCTOR, NURSE',
  description VARCHAR(255)     NOT NULL,
  created_at  DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_roles_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Application roles (RBAC)';

CREATE TABLE IF NOT EXISTS priority_levels (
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

CREATE TABLE IF NOT EXISTS departments (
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

CREATE TABLE IF NOT EXISTS users (
  id            BIGINT UNSIGNED  NOT NULL AUTO_INCREMENT,
  role_id       TINYINT UNSIGNED NOT NULL,
  full_name     VARCHAR(100)     NOT NULL,
  email         VARCHAR(120)     NOT NULL,
  password_hash VARCHAR(100)     NOT NULL COMMENT 'bcrypt hash - plaintext passwords are never stored',
  phone         VARCHAR(20)      NULL,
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

CREATE TABLE IF NOT EXISTS patients (
  id                       BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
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
  KEY idx_patients_name (full_name),
  KEY idx_patients_phone (phone),
  CONSTRAINT fk_patients_created_by FOREIGN KEY (created_by) REFERENCES users (id)
    ON DELETE SET NULL ON UPDATE RESTRICT,
  CONSTRAINT chk_patients_dob CHECK (date_of_birth >= '1900-01-01' AND date_of_birth < '2100-01-01')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Patient master records (fictional demo data)';

CREATE TABLE IF NOT EXISTS doctors (
  id              INT UNSIGNED      NOT NULL AUTO_INCREMENT,
  user_id         BIGINT UNSIGNED   NOT NULL,
  department_id   SMALLINT UNSIGNED NOT NULL,
  specialization  VARCHAR(120)      NOT NULL,
  license_number  VARCHAR(40)       NOT NULL,
  room_number     VARCHAR(16)       NULL,
  is_available    TINYINT(1)        NOT NULL DEFAULT 1 COMMENT 'Manual availability toggle for appointments',
  created_at      DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_doctors_user (user_id),
  UNIQUE KEY uq_doctors_license (license_number),
  KEY idx_doctors_department (department_id, is_available),
  CONSTRAINT fk_doctors_user FOREIGN KEY (user_id) REFERENCES users (id)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_doctors_department FOREIGN KEY (department_id) REFERENCES departments (id)
    ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Doctor profiles (1:1 with users, N:1 with departments)';

CREATE TABLE IF NOT EXISTS doctor_schedules (
  id           INT UNSIGNED      NOT NULL AUTO_INCREMENT,
  doctor_id    INT UNSIGNED      NOT NULL,
  day_of_week  TINYINT UNSIGNED  NOT NULL COMMENT 'ISO day: 1 = Monday .. 7 = Sunday',
  start_time   TIME              NOT NULL,
  end_time     TIME              NOT NULL,
  slot_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 15,
  is_active    TINYINT(1)        NOT NULL DEFAULT 1,
  created_at   DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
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

CREATE TABLE IF NOT EXISTS app_settings (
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

CREATE TABLE IF NOT EXISTS sequence_counters (
  name          VARCHAR(40)     NOT NULL,
  current_value BIGINT UNSIGNED NOT NULL DEFAULT 0,
  updated_at    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (name),
  CONSTRAINT chk_sequence_non_negative CHECK (current_value >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Persistent sequence counters (e.g. ARRIVAL_SEQUENCE)';

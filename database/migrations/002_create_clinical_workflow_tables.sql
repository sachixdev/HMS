-- ============================================================================
-- Migration 002: clinical workflow tables
-- appointments, visits, queue_entries, priority_change_history, medical_records
-- Idempotent: uses CREATE TABLE IF NOT EXISTS.
-- ============================================================================

CREATE TABLE IF NOT EXISTS appointments (
  id                  BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
  appointment_code    VARCHAR(20)       NOT NULL COMMENT 'Public appointment ID, e.g. APT-000123',
  patient_id          BIGINT UNSIGNED   NOT NULL,
  doctor_id           INT UNSIGNED      NOT NULL,
  appointment_date    DATE              NOT NULL,
  appointment_time    TIME              NOT NULL,
  duration_minutes    SMALLINT UNSIGNED NOT NULL DEFAULT 15,
  reason              VARCHAR(255)      NULL,
  status              ENUM('BOOKED','CHECKED_IN','COMPLETED','CANCELLED','NO_SHOW') NOT NULL DEFAULT 'BOOKED',
  booked_by           BIGINT UNSIGNED   NULL,
  checked_in_at       DATETIME          NULL,
  cancelled_by        BIGINT UNSIGNED   NULL,
  cancelled_at        DATETIME          NULL,
  cancellation_reason VARCHAR(255)      NULL,
  created_at          DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  active_slot_key     VARCHAR(64) GENERATED ALWAYS AS (
                        CASE WHEN status IN ('BOOKED','CHECKED_IN')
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

CREATE TABLE IF NOT EXISTS visits (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  visit_code      VARCHAR(24)     NOT NULL COMMENT 'Public visit ID, e.g. VIS-20261228-001',
  patient_id      BIGINT UNSIGNED NOT NULL,
  appointment_id  BIGINT UNSIGNED NULL COMMENT 'At most one visit per appointment (1:0..1)',
  visit_date      DATE            NOT NULL,
  chief_complaint VARCHAR(500)    NULL,
  status          ENUM('OPEN','CLOSED') NOT NULL DEFAULT 'OPEN',
  created_by      BIGINT UNSIGNED NULL,
  created_at      DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  closed_at       DATETIME        NULL,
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

CREATE TABLE IF NOT EXISTS queue_entries (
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

CREATE TABLE IF NOT EXISTS priority_change_history (
  id                BIGINT UNSIGNED  NOT NULL AUTO_INCREMENT,
  queue_entry_id    BIGINT UNSIGNED  NOT NULL,
  previous_priority TINYINT UNSIGNED NULL COMMENT 'NULL for the initial assignment',
  new_priority      TINYINT UNSIGNED NOT NULL,
  change_type       ENUM('INITIAL_ASSIGNMENT','ESCALATION','DE-ESCALATION','TRANSFER') NOT NULL,
  reason            VARCHAR(255)     NOT NULL,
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

CREATE TABLE IF NOT EXISTS medical_records (
  id             BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
  visit_id       BIGINT UNSIGNED   NOT NULL,
  doctor_id      INT UNSIGNED      NULL,
  record_type    ENUM('CONSULTATION_NOTE','DIAGNOSIS','PRESCRIPTION','LAB_RESULT','VITALS') NOT NULL,
  title          VARCHAR(150)      NOT NULL,
  content        TEXT              NOT NULL,
  blood_pressure VARCHAR(20)       NULL,
  temperature_c  DECIMAL(4,1)      NULL,
  pulse_bpm      SMALLINT UNSIGNED NULL,
  weight_kg      DECIMAL(5,2)      NULL,
  height_cm      DECIMAL(5,2)      NULL,
  created_by     BIGINT UNSIGNED   NOT NULL,
  created_at     DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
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

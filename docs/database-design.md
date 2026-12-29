# MediQueue - Database Design

> Academic prototype with fictional demonstration data. Not a clinical system.

- **DBMS:** MySQL 8.0 (InnoDB, `utf8mb4`, `utf8mb4_0900_ai_ci`)
- **Database:** `mediqueue_db`
- **Normal form:** Third Normal Form (3NF)
- **Source of DDL:** `database/schema.sql` (fresh install) and
  `database/migrations/001..005_*.sql` (incremental)
- **Tables:** 17 application tables = 16 domain tables + `auth_tokens`
  (hashed bearer credentials, migration 005) + `schema_migrations` (tooling)

Conventions:
- Surrogate `AUTO_INCREMENT` primary keys; business keys (`patient_code`,
  `token_id`, `appointment_code`, `visit_code`, department `code`, role
  `name`) are `UNIQUE`.
- Timestamps are `DATETIME` (local time) with `DEFAULT CURRENT_TIMESTAMP` and
  `ON UPDATE CURRENT_TIMESTAMP` for `updated_at`.
- Money does not exist in this prototype; decimals (`DECIMAL(4,1)`,
  `DECIMAL(5,2)`) are used only for vitals.
- Status values are `ENUM`s. Allowed **transitions** are enforced in the
  service layer (see section 5).
- No column stores comma-separated lists (1NF). Every non-key column depends
  on the whole primary key and nothing else (2NF/3NF), except two clearly
  documented snapshot columns on `queue_entries` (section 8).

---

## 1. ER diagram

```mermaid
erDiagram
    ROLES ||--o{ USERS : "assigned to"
    ROLES ||--o{ NOTIFICATIONS : "broadcast target"
    USERS ||--o{ NOTIFICATIONS : "receives"
    USERS ||--o| DOCTORS : "has clinical profile"
    USERS ||--o{ AUDIT_LOGS : "performs"
    USERS ||--o{ PATIENTS : "registered by"
    USERS ||--o{ APPOINTMENTS : "books / cancels"
    USERS ||--o{ VISITS : "creates"
    USERS ||--o{ QUEUE_ENTRIES : "checks in / sets priority"
    USERS ||--o{ PRIORITY_CHANGE_HISTORY : "changes priority"
    USERS ||--o{ MEDICAL_RECORDS : "authors"
    USERS ||--o{ APP_SETTINGS : "updates"

    DEPARTMENTS ||--o{ DOCTORS : "employs"
    DEPARTMENTS ||--o{ QUEUE_ENTRIES : "queues"

    DOCTORS ||--o{ DOCTOR_SCHEDULES : "available in"
    DOCTORS ||--o{ APPOINTMENTS : "serves"
    DOCTORS ||--o{ QUEUE_ENTRIES : "assigned clinician"
    DOCTORS ||--o{ MEDICAL_RECORDS : "writes"

    PATIENTS ||--o{ APPOINTMENTS : "books"
    PATIENTS ||--o{ VISITS : "makes"

    APPOINTMENTS ||--o| VISITS : "checked in as"
    VISITS ||--o{ QUEUE_ENTRIES : "contains"
    VISITS ||--o{ MEDICAL_RECORDS : "has"

    PRIORITY_LEVELS ||--o{ QUEUE_ENTRIES : "current priority"
    PRIORITY_LEVELS ||--o{ PRIORITY_CHANGE_HISTORY : "previous / new priority"

    QUEUE_ENTRIES ||--o{ PRIORITY_CHANGE_HISTORY : "audited by"
    QUEUE_ENTRIES ||--o| QUEUE_ENTRIES : "transferred to"

    ROLES {
        TINYINT id PK
        VARCHAR name UK "ADMIN, RECEPTIONIST, DOCTOR, NURSE"
        VARCHAR description
        DATETIME created_at
    }
    USERS {
        BIGINT id PK
        TINYINT role_id FK
        VARCHAR full_name
        VARCHAR email UK
        VARCHAR password_hash "bcrypt only"
        VARCHAR phone
        BOOLEAN is_active
        DATETIME last_login_at
        DATETIME created_at
        DATETIME updated_at
    }
    PRIORITY_LEVELS {
        TINYINT level PK "5..1"
        VARCHAR name UK "Critical..Routine"
        VARCHAR color
        VARCHAR description
        SMALLINT target_wait_minutes
    }
    DEPARTMENTS {
        SMALLINT id PK
        VARCHAR code UK "e.g. CARD"
        VARCHAR name UK
        VARCHAR description
        VARCHAR location
        BOOLEAN is_active
    }
    PATIENTS {
        BIGINT id PK
        VARCHAR patient_code UK "PT-000001"
        VARCHAR full_name
        DATE date_of_birth
        ENUM gender
        VARCHAR phone
        VARCHAR email
        VARCHAR address
        ENUM blood_group
        VARCHAR emergency_contact_name
        VARCHAR emergency_contact_phone
        BIGINT created_by FK
    }
    DOCTORS {
        INT id PK
        BIGINT user_id FK,UK
        SMALLINT department_id FK
        VARCHAR specialization
        VARCHAR license_number UK
        VARCHAR room_number
        BOOLEAN is_available
    }
    DOCTOR_SCHEDULES {
        INT id PK
        INT doctor_id FK
        TINYINT day_of_week "1=Mon..7=Sun"
        TIME start_time
        TIME end_time
        SMALLINT slot_minutes
        BOOLEAN is_active
    }
    APP_SETTINGS {
        VARCHAR setting_key PK
        VARCHAR setting_value
        VARCHAR description
        BIGINT updated_by FK
    }
    SEQUENCE_COUNTERS {
        VARCHAR name PK "ARRIVAL_SEQUENCE"
        BIGINT current_value
    }
    APPOINTMENTS {
        BIGINT id PK
        VARCHAR appointment_code UK
        BIGINT patient_id FK
        INT doctor_id FK
        DATE appointment_date
        TIME appointment_time
        SMALLINT duration_minutes
        VARCHAR reason
        ENUM status "BOOKED,CHECKED_IN,COMPLETED,CANCELLED,NO_SHOW"
        BIGINT booked_by FK
        DATETIME checked_in_at
        BIGINT cancelled_by FK
        DATETIME cancelled_at
        VARCHAR cancellation_reason
        VARCHAR active_slot_key UK "generated, NULL when inactive"
    }
    VISITS {
        BIGINT id PK
        VARCHAR visit_code UK
        BIGINT patient_id FK
        BIGINT appointment_id FK,UK "0..1 per appointment"
        DATE visit_date
        VARCHAR chief_complaint
        ENUM status "OPEN,CLOSED"
        DATETIME closed_at
    }
    QUEUE_ENTRIES {
        BIGINT id PK
        VARCHAR token_id UK "CARD-20261228-001"
        INT token_number "daily per department"
        DATE token_date
        BIGINT visit_id FK
        SMALLINT department_id FK
        TINYINT priority_level FK "1..5"
        BIGINT arrival_sequence UK "FIFO tie-breaker"
        ENUM status "WAITING,CALLED,IN_CONSULTATION,COMPLETED,CANCELLED,TRANSFERRED"
        DATETIME check_in_time
        DATETIME called_time
        DATETIME consultation_start_time
        DATETIME completion_time
        INT assigned_doctor_id FK
        VARCHAR priority_reason
        BIGINT priority_set_by FK
        BIGINT transferred_to_entry_id FK
        VARCHAR active_scope_key UK "generated, NULL when inactive"
    }
    PRIORITY_CHANGE_HISTORY {
        BIGINT id PK
        BIGINT queue_entry_id FK
        TINYINT previous_priority FK "NULL for initial"
        TINYINT new_priority FK
        ENUM change_type "INITIAL_ASSIGNMENT,ESCALATION,DE-ESCALATION,TRANSFER"
        VARCHAR reason "min 5 chars"
        BIGINT changed_by FK
        DATETIME changed_at
    }
    MEDICAL_RECORDS {
        BIGINT id PK
        BIGINT visit_id FK
        INT doctor_id FK
        ENUM record_type
        VARCHAR title
        TEXT content
        VARCHAR blood_pressure
        DECIMAL temperature_c
        SMALLINT pulse_bpm
        DECIMAL weight_kg
        DECIMAL height_cm
        BIGINT created_by FK
    }
    NOTIFICATIONS {
        BIGINT id PK
        BIGINT user_id FK "nullable"
        TINYINT role_id FK "nullable"
        VARCHAR title
        VARCHAR message
        ENUM type "INFO,SUCCESS,WARNING,CRITICAL"
        VARCHAR link
        BOOLEAN is_read
        DATETIME read_at
    }
    AUDIT_LOGS {
        BIGINT id PK
        BIGINT user_id FK "nullable"
        VARCHAR action
        VARCHAR entity_type
        VARCHAR entity_id
        VARCHAR description
        JSON metadata
        VARCHAR ip_address
        DATETIME created_at
    }
```

---

## 2. Relationships explained

### One-to-one (1:1, at most one)
| Relationship | Implementation |
|---|---|
| `users` - `doctors` | `doctors.user_id` is `NOT NULL UNIQUE`. A doctor account has exactly one doctor profile; a profile belongs to one user. |
| `appointments` - `visits` | `visits.appointment_id` is `NULL UNIQUE`. An appointment can be checked in as at most one visit; a walk-in visit has `appointment_id = NULL`. |

### One-to-many (1:N)
| Parent -> Child | FK | Notes |
|---|---|---|
| roles -> users | `users.role_id` | one role, many users |
| roles -> notifications | `notifications.role_id` | role-wide broadcasts (nullable) |
| users -> notifications | `notifications.user_id` | personal notifications (nullable) |
| departments -> doctors | `doctors.department_id` | each department has many doctors |
| doctors -> doctor_schedules | `doctor_schedules.doctor_id` | weekly availability windows (`ON DELETE CASCADE`) |
| doctors -> appointments | `appointments.doctor_id` | each doctor has many appointments |
| doctors -> queue_entries | `queue_entries.assigned_doctor_id` | assigned clinician (`ON DELETE SET NULL`) |
| doctors -> medical_records | `medical_records.doctor_id` | authoring doctor |
| patients -> appointments | `appointments.patient_id` | each patient books many appointments |
| patients -> visits | `visits.patient_id` | each patient has many visits |
| visits -> queue_entries | `queue_entries.visit_id` | one visit can contain many departmental queue entries |
| visits -> medical_records | `medical_records.visit_id` | many clinical records per visit |
| departments -> queue_entries | `queue_entries.department_id` | each department owns one logical queue |
| priority_levels -> queue_entries | `queue_entries.priority_level` | current clinician-assigned level |
| queue_entries -> priority_change_history | `priority_change_history.queue_entry_id` | full audit trail per entry |
| users -> (many clinical tables) | `created_by`, `changed_by`, `booked_by`, `cancelled_by`, `updated_by` | accountability |
| users -> audit_logs | `audit_logs.user_id` | nullable for system/anonymous events |

### Many-to-many (M:N) through associative tables
| M:N relationship | Associative table | Extra attributes stored on the link |
|---|---|---|
| patients <-> doctors (care encounters) | `appointments` | date, time, duration, reason, status, cancellation data |
| visits <-> departments (departments visited per encounter) | `queue_entries` | token, priority, arrival sequence, status, timestamps, clinician |
| users(doctors/nurses) <-> queue entries (who changed priority) | `priority_change_history` | previous/new level, change type, reason, timestamp |
| patients <-> departments (inferred) | via `visits` + `queue_entries` | nothing extra |

`queue_entries` is a true associative entity: it resolves the M:N relationship
between `visits` and `departments` and carries its own attributes.

### Guard relation
- `queue_entries.transferred_to_entry_id` is a self-referencing FK to the new
  entry created when a patient is transferred to another department.

---

## 3. Data dictionary

Notation: `PK` primary key, `FK` foreign key, `UK` unique, `NN` not null.
Every table has `created_at DATETIME NN DEFAULT CURRENT_TIMESTAMP` unless
stated otherwise.

### 3.1 `roles`
| Column | Type | Constraints | Description |
|---|---|---|---|
| id | TINYINT UNSIGNED | PK, AI | role id |
| name | VARCHAR(20) | NN, UK | `ADMIN`, `RECEPTIONIST`, `DOCTOR`, `NURSE` |
| description | VARCHAR(255) | NN | purpose of the role |
| created_at | DATETIME | NN, default now | |

### 3.2 `priority_levels`
| Column | Type | Constraints | Description |
|---|---|---|---|
| level | TINYINT UNSIGNED | PK, CHECK 1..5 | 5 = highest, 1 = lowest |
| name | VARCHAR(20) | NN, UK | `Critical`, `High`, `Moderate`, `Low`, `Routine` |
| color | VARCHAR(16) | NN | hex colour used by the UI |
| description | VARCHAR(255) | NN | text includes "academic demo level" |
| target_wait_minutes | SMALLINT UNSIGNED | NULL | demo-only target, not clinical guidance |

Seed rows: 5 Critical `#dc3545`, 4 High `#fd7e14`, 3 Moderate `#ffc107`,
2 Low `#0d6efd`, 1 Routine `#6c757d`.

### 3.3 `departments`
| Column | Type | Constraints | Description |
|---|---|---|---|
| id | SMALLINT UNSIGNED | PK, AI | |
| code | VARCHAR(8) | NN, UK, CHECK `^[A-Z]{2,8}$` | short code used in token IDs (`CARD`) |
| name | VARCHAR(80) | NN, UK | |
| description | VARCHAR(255) | NULL | |
| location | VARCHAR(120) | NULL | building / floor |
| is_active | TINYINT(1) | NN, default 1 | inactive departments cannot receive new tokens |
| created_at, updated_at | DATETIME | NN | |

### 3.4 `users`
| Column | Type | Constraints | Description |
|---|---|---|---|
| id | BIGINT UNSIGNED | PK, AI | |
| role_id | TINYINT UNSIGNED | NN, FK -> roles.id | |
| full_name | VARCHAR(100) | NN | |
| email | VARCHAR(120) | NN, UK, CHECK contains `@` | login name |
| password_hash | VARCHAR(100) | NN | bcrypt hash (`$2b$...`), never plaintext |
| phone | VARCHAR(20) | NULL | |
| is_active | TINYINT(1) | NN, default 1 | disabled users cannot log in |
| last_login_at | DATETIME | NULL | |
| created_at, updated_at | DATETIME | NN | |

### 3.5 `patients`
| Column | Type | Constraints | Description |
|---|---|---|---|
| id | BIGINT UNSIGNED | PK, AI | |
| patient_code | VARCHAR(16) | NN, UK | public unique patient ID (`PT-000001`) |
| full_name | VARCHAR(120) | NN | |
| date_of_birth | DATE | NN, CHECK 1900-01-01 .. 2099-12-31 | service also rejects future dates |
| gender | ENUM | NN | `MALE`, `FEMALE`, `OTHER` |
| phone | VARCHAR(20) | NN | |
| email | VARCHAR(120) | NULL | |
| address | VARCHAR(255) | NULL | |
| blood_group | ENUM | NN, default `UNKNOWN` | `A+`..`O-`, `UNKNOWN` |
| emergency_contact_name | VARCHAR(100) | NULL | |
| emergency_contact_phone | VARCHAR(20) | NULL | |
| created_by | BIGINT UNSIGNED | NULL, FK -> users.id | |
| created_at, updated_at | DATETIME | NN | |

### 3.6 `doctors`
| Column | Type | Constraints | Description |
|---|---|---|---|
| id | INT UNSIGNED | PK, AI | |
| user_id | BIGINT UNSIGNED | NN, UK, FK -> users.id | 1:1 link to the login account |
| department_id | SMALLINT UNSIGNED | NN, FK -> departments.id | |
| specialization | VARCHAR(120) | NN | |
| license_number | VARCHAR(40) | NN, UK | fictional in demo data |
| room_number | VARCHAR(16) | NULL | consultation room |
| is_available | TINYINT(1) | NN, default 1 | manual availability toggle for appointments |
| created_at, updated_at | DATETIME | NN | |

### 3.7 `doctor_schedules`
| Column | Type | Constraints | Description |
|---|---|---|---|
| id | INT UNSIGNED | PK, AI | |
| doctor_id | INT UNSIGNED | NN, FK -> doctors.id ON DELETE CASCADE | |
| day_of_week | TINYINT UNSIGNED | NN, CHECK 1..7 | ISO day, 1 = Monday |
| start_time | TIME | NN | window start |
| end_time | TIME | NN, CHECK > start_time | window end |
| slot_minutes | SMALLINT UNSIGNED | NN, default 15, CHECK 5..240 | slot length |
| is_active | TINYINT(1) | NN, default 1 | |
| created_at, updated_at | DATETIME | NN | |

`UNIQUE (doctor_id, day_of_week, start_time)` prevents duplicate windows.

### 3.8 `app_settings`
| Column | Type | Constraints | Description |
|---|---|---|---|
| setting_key | VARCHAR(60) | PK | e.g. `hospital_name` |
| setting_value | VARCHAR(255) | NN | |
| description | VARCHAR(255) | NULL | |
| updated_by | BIGINT UNSIGNED | NULL, FK -> users.id | |
| updated_at | DATETIME | NN, default now, on update now | |

Seed keys: `hospital_name`, `hospital_tagline`, `prototype_notice`,
`token_display_refresh_seconds`, `default_slot_minutes`, `demo_mode`.

### 3.9 `sequence_counters`
| Column | Type | Constraints | Description |
|---|---|---|---|
| name | VARCHAR(40) | PK | `ARRIVAL_SEQUENCE` |
| current_value | BIGINT UNSIGNED | NN, default 0, CHECK >= 0 | last allocated value |
| updated_at | DATETIME | NN, on update now | |

### 3.10 `appointments`
| Column | Type | Constraints | Description |
|---|---|---|---|
| id | BIGINT UNSIGNED | PK, AI | |
| appointment_code | VARCHAR(20) | NN, UK | public ID (`APT-000001`) |
| patient_id | BIGINT UNSIGNED | NN, FK -> patients.id | |
| doctor_id | INT UNSIGNED | NN, FK -> doctors.id | department is derived via doctor (3NF) |
| appointment_date | DATE | NN | |
| appointment_time | TIME | NN | start time |
| duration_minutes | SMALLINT UNSIGNED | NN, default 15, CHECK 5..120 | |
| reason | VARCHAR(255) | NULL | |
| status | ENUM | NN, default `BOOKED` | `BOOKED`, `CHECKED_IN`, `COMPLETED`, `CANCELLED`, `NO_SHOW` |
| booked_by | BIGINT UNSIGNED | NULL, FK -> users.id | |
| checked_in_at | DATETIME | NULL | |
| cancelled_by | BIGINT UNSIGNED | NULL, FK -> users.id | |
| cancelled_at | DATETIME | NULL | CHECK: required when status = `CANCELLED` |
| cancellation_reason | VARCHAR(255) | NULL | |
| created_at, updated_at | DATETIME | NN | |
| active_slot_key | VARCHAR(64) generated STORED | UK | `doctor_id|date|time` while `BOOKED`/`CHECKED_IN`, else NULL |

### 3.11 `visits`
| Column | Type | Constraints | Description |
|---|---|---|---|
| id | BIGINT UNSIGNED | PK, AI | |
| visit_code | VARCHAR(24) | NN, UK | `VIS-20261228-001` |
| patient_id | BIGINT UNSIGNED | NN, FK -> patients.id | |
| appointment_id | BIGINT UNSIGNED | NULL, UK, FK -> appointments.id | at most one visit per appointment |
| visit_date | DATE | NN | |
| chief_complaint | VARCHAR(500) | NULL | free text recorded at reception |
| status | ENUM | NN, default `OPEN` | `OPEN`, `CLOSED` |
| created_by | BIGINT UNSIGNED | NULL, FK -> users.id | |
| created_at, updated_at | DATETIME | NN | |
| closed_at | DATETIME | NULL | |

### 3.12 `queue_entries`
| Column | Type | Constraints | Description |
|---|---|---|---|
| id | BIGINT UNSIGNED | PK, AI | unique queue entry ID |
| token_id | VARCHAR(24) | NN, UK | public token ID, `CARD-20261228-001` |
| token_number | INT UNSIGNED | NN, CHECK >= 1 | daily sequence within the department |
| token_date | DATE | NN | department day the token belongs to |
| visit_id | BIGINT UNSIGNED | NN, FK -> visits.id | |
| department_id | SMALLINT UNSIGNED | NN, FK -> departments.id | |
| priority_level | TINYINT UNSIGNED | NN, default 1, FK -> priority_levels.level | clinician-assigned level |
| arrival_sequence | BIGINT UNSIGNED | NN, UK, CHECK >= 1 | persistent monotonic check-in order; FIFO tie-breaker |
| status | ENUM | NN, default `WAITING` | `WAITING`, `CALLED`, `IN_CONSULTATION`, `COMPLETED`, `CANCELLED`, `TRANSFERRED` |
| check_in_time | DATETIME | NN, default now | |
| called_time | DATETIME | NULL | |
| consultation_start_time | DATETIME | NULL | |
| completion_time | DATETIME | NULL | CHECK: `>= check_in_time` when set |
| assigned_doctor_id | INT UNSIGNED | NULL, FK -> doctors.id | assigned clinician |
| priority_reason | VARCHAR(255) | NULL | reason for the current priority (snapshot) |
| priority_set_by | BIGINT UNSIGNED | NULL, FK -> users.id | who set the current priority (snapshot) |
| transferred_to_entry_id | BIGINT UNSIGNED | NULL, FK -> queue_entries.id | target entry after transfer |
| created_by | BIGINT UNSIGNED | NULL, FK -> users.id | receptionist who checked in |
| updated_at | DATETIME | NN | |
| active_scope_key | VARCHAR(64) generated STORED | UK | `visit_id:department_id` while active, else NULL |

Unique keys: `token_id`, `arrival_sequence`,
`(department_id, token_date, token_number)`, `active_scope_key`.
Indexes: `(department_id, status, priority_level, arrival_sequence)`
(heap rebuild and next-patient queries), `visit_id`, `assigned_doctor_id`,
`(status, check_in_time)`, `token_date`.

### 3.13 `priority_change_history`
| Column | Type | Constraints | Description |
|---|---|---|---|
| id | BIGINT UNSIGNED | PK, AI | |
| queue_entry_id | BIGINT UNSIGNED | NN, FK -> queue_entries.id | |
| previous_priority | TINYINT UNSIGNED | NULL, FK -> priority_levels.level | NULL for the initial assignment |
| new_priority | TINYINT UNSIGNED | NN, FK -> priority_levels.level | |
| change_type | ENUM | NN | `INITIAL_ASSIGNMENT`, `ESCALATION`, `DE-ESCALATION`, `TRANSFER` |
| reason | VARCHAR(255) | NN, CHECK trimmed length >= 5 | mandatory reason |
| changed_by | BIGINT UNSIGNED | NN, FK -> users.id | authorised user |
| changed_at | DATETIME | NN, default now | |

CHECK: `previous_priority IS NULL OR previous_priority <> new_priority`.

### 3.14 `medical_records`
| Column | Type | Constraints | Description |
|---|---|---|---|
| id | BIGINT UNSIGNED | PK, AI | |
| visit_id | BIGINT UNSIGNED | NN, FK -> visits.id | |
| doctor_id | INT UNSIGNED | NULL, FK -> doctors.id | authoring doctor |
| record_type | ENUM | NN | `CONSULTATION_NOTE`, `DIAGNOSIS`, `PRESCRIPTION`, `LAB_RESULT`, `VITALS` |
| title | VARCHAR(150) | NN | |
| content | TEXT | NN | fictional clinical text |
| blood_pressure | VARCHAR(20) | NULL | e.g. `120/80 mmHg` |
| temperature_c | DECIMAL(4,1) | NULL | CHECK 25.0..45.0 |
| pulse_bpm | SMALLINT UNSIGNED | NULL | CHECK 20..260 |
| weight_kg | DECIMAL(5,2) | NULL | CHECK 0.5..400 |
| height_cm | DECIMAL(5,2) | NULL | CHECK 20..260 |
| created_by | BIGINT UNSIGNED | NN, FK -> users.id | |
| created_at, updated_at | DATETIME | NN | |

### 3.15 `notifications`
| Column | Type | Constraints | Description |
|---|---|---|---|
| id | BIGINT UNSIGNED | PK, AI | |
| user_id | BIGINT UNSIGNED | NULL, FK -> users.id ON DELETE CASCADE | personal target |
| role_id | TINYINT UNSIGNED | NULL, FK -> roles.id ON DELETE CASCADE | role broadcast target |
| title | VARCHAR(120) | NN | |
| message | VARCHAR(500) | NN | |
| type | ENUM | NN, default `INFO` | `INFO`, `SUCCESS`, `WARNING`, `CRITICAL` |
| link | VARCHAR(255) | NULL | in-app deep link |
| is_read | TINYINT(1) | NN, default 0 | |
| read_at | DATETIME | NULL | |
| created_at | DATETIME | NN | |

CHECK: `user_id IS NOT NULL OR role_id IS NOT NULL` (a notification always has
a target).

### 3.16 `audit_logs`
| Column | Type | Constraints | Description |
|---|---|---|---|
| id | BIGINT UNSIGNED | PK, AI | |
| user_id | BIGINT UNSIGNED | NULL, FK -> users.id ON DELETE SET NULL | NULL = system/anonymous |
| action | VARCHAR(60) | NN | e.g. `PRIORITY_ESCALATED`, `LOGIN`, `PATIENT_REGISTERED` |
| entity_type | VARCHAR(40) | NN | e.g. `QUEUE_ENTRY`, `PATIENT` |
| entity_id | VARCHAR(64) | NULL | business or numeric id |
| description | VARCHAR(255) | NULL | human-readable summary |
| metadata | JSON | NULL | structured before/after values |
| ip_address | VARCHAR(45) | NULL | IPv4 or IPv6 |
| created_at | DATETIME | NN | |

### 3.17 `auth_tokens`
| Column | Type | Constraints | Description |
|---|---|---|---|
| token_hash | CHAR(64) | PK, ASCII binary collation | SHA-256 digest; raw bearer tokens are never stored |
| user_id | BIGINT UNSIGNED | NN, FK -> users.id ON DELETE CASCADE | Token owner |
| created_at | DATETIME | NN | Token issue time |
| expires_at | DATETIME | NN, indexed | Sliding idle expiry |

Migration 005 removes the legacy `sessions` table and creates `auth_tokens`.
Existing cookie-backed sessions are invalidated during this migration.

### 3.18 `schema_migrations` (tooling)
`id INT AI PK`, `name VARCHAR(255) UK`, `checksum CHAR(64)`, `applied_at DATETIME`.
Written by `database/scripts/migrate.js`. Not part of the application domain.

---

## 4. Duplicate prevention mechanisms

MySQL has no partial (filtered) unique indexes, so the schema uses **generated
columns that are NULL for inactive rows** plus a `UNIQUE` index. MySQL allows
multiple NULLs in a unique index, so only active rows collide.

| Rule | Mechanism | Result |
|---|---|---|
| One active queue entry per (visit, department) | `active_scope_key = visit_id:department_id` for `WAITING`, `CALLED`, `IN_CONSULTATION`; else NULL. `UNIQUE uq_queue_active_scope` | second active entry raises `ER_DUP_ENTRY`; a new entry is allowed after the old one is `COMPLETED`, `CANCELLED` or `TRANSFERRED` |
| One active appointment per (doctor, date, start time) | `active_slot_key = doctor_id|date|time` for `BOOKED`, `CHECKED_IN`; else NULL. `UNIQUE uq_appointments_active_slot` | cancelled previous bookings stay as history; the slot can be rebooked |
| Unique token number per department per day | `UNIQUE uq_queue_dept_date_token (department_id, token_date, token_number)` | no two tokens share a number in the same department-day scope |
| Unique public token | `UNIQUE uq_queue_token_id` | `token_id` is globally unique |
| Unique patient | `UNIQUE uq_patients_code`, `UNIQUE uq_users_email`, `UNIQUE uq_doctors_license` | |
| One visit per appointment | `UNIQUE uq_visits_appointment` | |
| Unique arrival order | `UNIQUE uq_queue_arrival_sequence` | FIFO tie-breaker never duplicates |
| Overlapping appointments with different start times (e.g. 09:00 for 30 min and 09:15) | **Service layer**: inside a transaction, lock the doctor row, reject if any active appointment (`BOOKED`/`CHECKED_IN`) of that doctor has `time < newEnd AND time + duration > newStart`; validate the slot against `doctor_schedules` | 409 `APPOINTMENT_OVERLAP` |

---

## 5. Queue status state machine

Implemented in `queue.service` (Phase 4). The database stores the status and
timestamps; the service rejects every transition not listed here with
`409 INVALID_STATUS_TRANSITION`.

```mermaid
stateDiagram-v2
    [*] --> WAITING : check-in (token generated)
    WAITING --> CALLED : call next patient
    WAITING --> CANCELLED : cancel before call
    WAITING --> TRANSFERRED : transfer to another department
    CALLED --> IN_CONSULTATION : consultation started
    CALLED --> WAITING : patient did not respond (re-queue, keeps sequence)
    CALLED --> TRANSFERRED : transfer
    CALLED --> CANCELLED : cancel after call (left without being seen)
    IN_CONSULTATION --> COMPLETED : consultation completed
    IN_CONSULTATION --> TRANSFERRED : transfer during consultation
    COMPLETED --> [*]
    CANCELLED --> [*]
    TRANSFERRED --> [*]
```

| Transition | Sets | Notes |
|---|---|---|
| (new) -> WAITING | `check_in_time`, token, arrival sequence, priority (default Routine) | initial `priority_change_history` row |
| WAITING -> CALLED | `called_time`, `assigned_doctor_id` (optional) | engine `dequeue` (heap holds waiting entries only) |
| CALLED -> IN_CONSULTATION | `consultation_start_time` | |
| CALLED -> WAITING | clears `called_time`, keeps original `arrival_sequence` | re-inserted into heap |
| any active -> COMPLETED | `completion_time`, `assigned_doctor_id` | only from `IN_CONSULTATION` in normal flow |
| WAITING/CALLED/IN_CONSULTATION -> CANCELLED | `completion_time` optional | remove from heap if it was waiting |
| any active -> TRANSFERRED | `transferred_to_entry_id`; new WAITING entry in target department | new token in target department; priority copied; history row `TRANSFER` |

Appointment state machine (service layer): `BOOKED -> CHECKED_IN -> COMPLETED`,
`BOOKED -> CANCELLED`, `BOOKED -> NO_SHOW`, `CHECKED_IN -> COMPLETED`;
`CHECKED_IN` is reached by check-in, which creates the linked visit.
Rescheduling is allowed only from `BOOKED` and writes an audit entry.

---

## 6. Transaction-safe token and arrival sequence generation

Both values must be unique and ordered even with concurrent receptionists.
The algorithm (inside one transaction):

```sql
BEGIN;
-- 1. Serialise token allocation for this department.
SELECT id FROM departments WHERE id = ? FOR UPDATE;

-- 2. Next daily token number in the (department_id, token_date) scope.
SELECT COALESCE(MAX(token_number), 0) + 1 AS next_token
  FROM queue_entries
 WHERE department_id = ? AND token_date = CURDATE();

-- 3. Next global arrival sequence (persistent counter; row lock by UPDATE).
UPDATE sequence_counters
   SET current_value = current_value + 1
 WHERE name = 'ARRIVAL_SEQUENCE';
SELECT current_value FROM sequence_counters WHERE name = 'ARRIVAL_SEQUENCE';

-- 4. Insert the entry. token_id = CONCAT(dept.code, '-', DATE_FORMAT(token_date,'%Y%m%d'), '-', LPAD(token_number,3,'0')).
INSERT INTO queue_entries (...) VALUES (...);
INSERT INTO priority_change_history (...) VALUES (...);
INSERT INTO audit_logs (...) VALUES (...);
COMMIT;
```

Why it is safe:
- The `departments` row lock is held until `COMMIT`, so two transactions for
  the same department compute token numbers one after the other.
- The `sequence_counters` update locks the single counter row, so arrival
  sequences are globally monotonic across departments.
- Unique indexes (`uq_queue_dept_date_token`, `uq_queue_arrival_sequence`,
  `uq_queue_token_id`) are the final guard.
- The counter is persisted, so arrival order continues after a MySQL restart.
  The C++ heap stores `arrivalSequence` in memory but is always rebuilt from
  these rows, so FIFO order is preserved across application and engine
  restarts.
- `tests/db/phase1.db.test.js` proves this with two real MySQL sessions: the
  second waits on the row lock and receives `token + 1` and `arrival + 1`.

`visit_code` (`VIS-YYYYMMDD-NNN`), `appointment_code` (`APT-NNNNNN`) and
`patient_code` (`PT-NNNNNN`) follow the same idea with their day/global
counters inside the same transaction.

---

## 7. Indexing strategy

| Index | Table | Purpose |
|---|---|---|
| `PRIMARY` | all tables | InnoDB clustered index; row lookups by id |
| `uq_queue_active_scope` | queue_entries | duplicate active-entry prevention + fast active lookup |
| `uq_queue_dept_date_token` | queue_entries | duplicate token prevention + `MAX(token_number)` per department/day |
| `idx_queue_dept_status_priority (department_id, status, priority_level, arrival_sequence)` | queue_entries | covers heap rebuild (`WHERE department_id=? AND status='WAITING' ORDER BY priority_level DESC, arrival_sequence ASC`) and next-patient queries |
| `idx_queue_status_checkin (status, check_in_time)` | queue_entries | daily queue history and analytics on active entries |
| `idx_queue_visit`, `idx_queue_doctor`, `idx_queue_entry_token_date` | queue_entries | visit history, doctor workload, daily reports |
| `uq_appointments_active_slot` | appointments | duplicate active booking prevention |
| `idx_appointments_doctor_date (doctor_id, appointment_date, status)` | appointments | schedule/overlap checks and daily doctor lists |
| `idx_appointments_patient_date` | appointments | appointment history per patient |
| `idx_appointments_status (status, appointment_date)` | appointments | daily appointment statistics |
| `idx_schedules_doctor_day (doctor_id, day_of_week, is_active)` | doctor_schedules | available-slot generation |
| `idx_visits_patient_date`, `idx_visits_status` | visits | patient visit history, open-visit lists |
| `idx_pch_entry (queue_entry_id, changed_at)` | priority_change_history | audit trail per token in time order |
| `idx_pch_changed_by`, `idx_pch_new_priority` | priority_change_history | accountability and priority distribution reports |
| `idx_records_visit (visit_id, created_at)` | medical_records | records of a visit |
| `idx_notifications_user (user_id, is_read, created_at)` | notifications | unread badge and inbox list |
| `idx_audit_entity`, `idx_audit_user`, `idx_audit_created` | audit_logs | audit search by record, user or time |
| `idx_patients_name`, `idx_patients_phone` | patients | patient search |

Composite indexes put equality columns first and the range/order column
(`arrival_sequence`, `created_at`) last, so the common queries use one index
scan without filesort.

---

## 8. Normalisation notes (3NF)

- **1NF:** every column is atomic; no repeating groups. Weekly schedules are
  rows in `doctor_schedules`, not a CSV column. Queue status timestamps are
  separate nullable columns.
- **2NF:** all tables use a single-column surrogate key, so partial
  dependencies cannot exist. `UNIQUE` business keys are candidate keys.
- **3NF:** no non-key column determines another non-key column:
  - appointments store `doctor_id` only; the department is read through
    `doctors.department_id` (no transitive `department_id` in appointments).
  - medical records store `visit_id` only; the patient is reached through
    `visits.patient_id` (no duplicated patient column).
  - priority names/colours live only in `priority_levels`.
  - role names live only in `roles`; users store `role_id`.
- **Documented snapshot columns:** `queue_entries.priority_reason` and
  `queue_entries.priority_set_by` duplicate the latest row of
  `priority_change_history` on purpose. They are single-valued attributes of
  the queue entry (its *current* priority decision) kept for fast reads and
  list views; `priority_change_history` remains the complete immutable
  history. `medical_records.blood_pressure`, `temperature_c`, etc. are
  multi-valued in theory (many readings over time); each reading is stored as
  its own `VITALS` record, so each column stays atomic per row.
- **Generated columns** (`active_scope_key`, `active_slot_key`) are stored
  derived values used only for unique enforcement. They are produced by MySQL
  from existing columns and are excluded from inserts.

---

## 9. Data consistency and recovery strategy

1. **MySQL is authoritative.** Every queue mutation commits to MySQL first.
2. **Transactions.** Multi-row changes (check-in, call next, priority change,
   transfer, booking) use `withTransaction()` with `READ COMMITTED` isolation
   where needed.
3. **Row-level locks.** `SELECT ... FOR UPDATE` on the department row (token
   allocation) and on the queue entry (status/priority transitions) prevents
   two sessions from applying conflicting transitions.
4. **Serialised engine access.** Node holds a per-department async mutex
   around DB transaction + engine command, so the heap and the database cannot
   interleave for the same department.
5. **Engine failure.** If an engine call fails after a DB commit, the service
   rebuilds the affected department heap from the committed `WAITING` rows
   (`build`, O(n)). The database state is never rolled back for an in-memory
   failure; the response is 200 after successful reconciliation, or 503 if the
   engine stays unavailable (the DB remains correct and the next recovery
   fixes the heap).
6. **Engine crash.** The engine client rejects pending requests, restarts the
   process (bounded retries) and rebuilds all heaps from MySQL, comparing
   engine `stats` with DB counts.
7. **Backend restart.** On startup the backend rebuilds all active queues from
   MySQL. `arrival_sequence` makes the rebuilt heap order identical.
8. **Idempotent tooling.** `schema.sql` drops children before parents so
   `db:init` can run repeatedly; migrations use `IF NOT EXISTS` and are
   tracked with checksums; the seed script replaces demo tables inside one
   transaction.
9. **No double serving.** Only `WAITING` entries exist in the heaps. `call-next`
   moves the entry to `CALLED` in a locked transaction and then removes it from
   the heap, so a second concurrent call can only see the next waiting token.

---

## 10. Seed data (fictional)

`database/scripts/seed.js` builds deterministic, date-relative demo data:

| Table | Rows | Notes |
|---|---|---|
| roles | 4 | ADMIN, RECEPTIONIST, DOCTOR, NURSE |
| priority_levels | 5 | Critical 5 .. Routine 1 |
| departments | 6 | Cardiology, General Medicine, Orthopedics, Pediatrics, Neurology, Emergency |
| users | 17 | 1 admin, 2 receptionists, 2 nurses, 12 doctors; password stored as bcrypt hash only |
| doctors | 12 | 2 per department, fictional licence numbers and rooms |
| doctor_schedules | 64 | Mon-Fri 09:00-13:00 (Emergency: daily 08:00-20:00) |
| patients | 30 | fictional names, `@example.test` emails, `+91-90000-…` numbers |
| appointments | 48 | completed, checked-in, booked (today + next 3 weekdays), cancelled, no-show |
| visits | 57 | closed historical visits and today's open visits |
| queue_entries | 57 | 35 historical completed + 22 active today (18 waiting, 2 called, 2 in consultation) |
| priority_change_history | 67 | initial assignment per entry + escalations/de-escalations with reasons |
| medical_records | 105 | vitals, consultation notes and fictional prescriptions per completed visit |
| notifications | 6 | role broadcasts and personal notifications |
| audit_logs | 9 | example security/activity entries |
| app_settings | 6 | hospital name, notice, display refresh, slot length, demo mode |
| sequence_counters | 1 | `ARRIVAL_SEQUENCE = 57` |

The Emergency-escalation demonstration is seeded in Cardiology: a **Routine**
token arrives at 09:20 (last `arrival_sequence` of the group) and is escalated
to **Critical (5)**. In the Max Heap it will be served before all lower-priority
waiting tokens, while equal priorities keep FIFO order by `arrival_sequence`.

`database/seed.sql` is an export of the seeded rows (bcrypt hashes only),
produced by `npm run db:export-seed`. It is a convenience snapshot; the primary
way to seed is `npm run db:seed`, which also accepts `SEED_DEMO_PASSWORD`.

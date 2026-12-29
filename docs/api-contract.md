# MediQueue - REST API Contract

> Academic prototype. Fictional data only. Not a clinical system.

Base URL (local): `http://127.0.0.1:3000`
API prefix: `/api`
Content type: `application/json; charset=utf-8`

All phases are implemented. Sections 2 and 3 describe the live REST API
(health, auth, patients, departments, doctors, appointments, visits, queue,
DSA/demo heap, records, analytics/reports, public display). Section 4 describes
Socket.IO and section 5 the C++ engine protocol (version 2: `health`, `insert`,
`peek`, `extract`, `update_priority`, `remove`, `contains`, `list_ordered`,
`heap_snapshot`, `rebuild`, `reset`, `stats`, `shutdown`; see
[cpp-engine.md](cpp-engine.md)).

Path note: queue endpoints are mounted directly under `/api/queue`:
`GET /api/queue/:departmentId`, `GET /api/queue/:departmentId/next`,
`POST /api/queue/:departmentId/call-next`, `POST /api/queue/check-in`, and
`/api/queue/entries/:id/...` for entry actions. The older
`/api/queue/departments/:departmentId` spelling is not used by the server.

---

## 1. Conventions

### 1.1 Response envelope

Success:
```json
{ "success": true, "data": { }, "message": "optional", "meta": { "page": 1, "limit": 20, "total": 57 } }
```

Error:
```json
{ "success": false, "error": { "code": "VALIDATION_ERROR", "message": "Human readable message", "details": [] } }
```

`details` and `debug` (development only, 5xx) are optional. SQL text, stack
traces, password hashes and clinical content never appear in errors.

### 1.2 HTTP status codes

| Code | When |
|---|---|
| 200 | OK |
| 201 | Created (patient, appointment, token, record, user) |
| 204 | No content (logout, delete-like actions) |
| 400 | Validation error, malformed JSON, invalid value |
| 401 | Not logged in / session expired |
| 403 | Logged in but role or record access is not allowed |
| 404 | Resource not found |
| 409 | Conflict: duplicate, invalid state transition, overlap, queue empty race |
| 413 | Body too large |
| 429 | Rate limit exceeded |
| 500 | Unexpected server error (logged, generic message) |
| 503 | Database or C++ engine unavailable |

### 1.3 Error codes

| Code | HTTP | Meaning |
|---|---|---|
| `ROUTE_NOT_FOUND` | 404 | no such route |
| `VALIDATION_ERROR` | 400 | request validation failed |
| `INVALID_JSON` | 400 | body is not valid JSON |
| `PAYLOAD_TOO_LARGE` | 413 | body over 100 kB |
| `INVALID_REQUEST` / `INVALID_PARAMETER` | 400 | bad parameter type/value |
| `UNAUTHORIZED` | 401 | login required |
| `FORBIDDEN` | 403 | role or ownership rule denied the action |
| `NOT_FOUND` | 404 | resource missing |
| `DUPLICATE_RECORD` | 409 | unique constraint violated |
| `CONFLICT` | 409 | generic business conflict |
| `INVALID_REFERENCE` | 409 | foreign key target missing |
| `RECORD_IN_USE` | 409 | record is referenced by other data |
| `CONSTRAINT_VIOLATION` | 400 | CHECK constraint violated |
| `INVALID_STATUS_TRANSITION` | 409 | e.g. completing a WAITING entry |
| `APPOINTMENT_OVERLAP` | 409 | overlapping active appointment for the doctor |
| `DUPLICATE_ACTIVE_QUEUE_ENTRY` | 409 | visit already active in that department |
| `QUEUE_EMPTY` | 409 | call-next when no patient is waiting |
| `TOKEN_NOT_FOUND` | 404 | token is not in the department heap |
| `RATE_LIMITED` | 429 | too many requests |
| `DATABASE_UNAVAILABLE` | 503 | MySQL unreachable |
| `ENGINE_UNAVAILABLE` / `ENGINE_TIMEOUT` | 503 | C++ engine down or timed out |
| `INTERNAL_ERROR` | 500 | unexpected failure |

### 1.4 Authentication (Bearer tokens)

- Login verifies the bcrypt password against `users.password_hash` and returns
  a random opaque `accessToken`; inactive accounts are rejected.
- Protected REST requests send `Authorization: Bearer <accessToken>`. The
  server stores only the token's SHA-256 digest in `auth_tokens`, applies the
  configured `AUTH_TOKEN_TTL_MS` idle lifetime (default 8 hours), and revokes
  the presented token on logout.
- The frontend keeps the token in tab-scoped `sessionStorage`; requests use
  `credentials: "omit"`. The app does not issue or consume cookies.
- No CSRF endpoint/header is used: authentication credentials are sent only
  in the explicit Authorization header, not ambient browser credentials.
- Login is rate-limited per IP + email; public display endpoints are
  rate-limited per IP.
- Staff Socket.IO connections send the token as
  `auth.accessToken`; anonymous sockets may join only the public display room.
- All Express responses use `Cache-Control: no-store`.

### 1.5 Roles

`ADMIN`, `RECEPTIONIST`, `DOCTOR`, `NURSE`. "Clinical staff" means `DOCTOR`
or `NURSE`. Only clinical staff may set or change a priority, and a reason
(minimum 5 non-space characters) is always required. `ADMIN` cannot change
priorities and cannot read clinical note content.

### 1.6 Priority scale (academic demonstration)

| Level | Name | Colour |
|---|---|---|
| 5 | Critical | `#dc3545` |
| 4 | High | `#fd7e14` |
| 3 | Moderate | `#ffc107` |
| 2 | Low | `#0d6efd` |
| 1 | Routine | `#6c757d` |

Higher level is served first; equal levels are served in `arrival_sequence`
order (FIFO). The scale is fictional and is not derived from symptoms, age,
gender or disability.

### 1.7 Pagination, sorting and search

List endpoints accept `page` (default 1), `limit` (default 20, max 100) and
return `meta: { page, limit, total, totalPages }`. Search uses `?search=` with
parameterised `LIKE` patterns. `sort` accepts a whitelist per endpoint.

---

## 2. Implemented endpoints (Phase 1)

### 2.1 `GET /` - API description
Public. Returns service name, phase, API base and notice.

```json
{
  "success": true,
  "data": {
    "name": "MediQueue",
    "description": "Hospital Management System Using Priority Queue in C++ (academic prototype, fictional data only)",
    "phase": "Phase 1 - foundation",
    "apiBase": "/api",
    "endpoints": ["/api/health", "/api/health/db"],
    "notice": "Academic prototype. Not for clinical use."
  }
}
```

### 2.2 `GET /api/health` - liveness
Public. Does not touch MySQL.

**200**
```json
{
  "success": true,
  "data": {
    "status": "ok",
    "service": "mediqueue-api",
    "version": "1.0.0",
    "phase": "Phase 1 - foundation (architecture, database, seed, health checks)",
    "environment": "development",
    "uptimeSeconds": 12.4,
    "timestamp": "2026-12-28T15:06:19.073Z"
  }
}
```

### 2.3 `GET /api/health/db` - database health
Public. Opens a real connection (`SELECT 1`), lists base tables, checks the 16
expected tables, lists applied migrations and returns a small seed summary.

**200 - up / degraded**
```json
{
  "success": true,
  "data": {
    "status": "up",
    "database": "mediqueue_db",
    "serverVersion": "8.0.46",
    "serverTime": "2026-12-28T15:06:19.000Z",
    "latencyMs": 1.55,
    "tableCount": 17,
    "expectedTableCount": 16,
    "missingTables": [],
    "migrationsApplied": ["001_create_core_tables.sql", "002_create_clinical_workflow_tables.sql", "003_create_support_tables.sql"],
    "seed": { "users": 17, "departments": 6, "doctors": 12, "patients": 30, "appointments": 48, "visits": 57, "queueEntries": 57, "activeQueueEntries": 22 },
    "pool": { "connectionLimit": 10, "totalConnections": 1, "idleConnections": 1, "activeConnections": 0 }
  }
}
```
`status` is `up` when all expected tables exist, `degraded` when tables are
missing, and the endpoint returns **503** with `status: "down"` when MySQL
cannot be reached.

### 2.4 Common error examples
```json
{ "success": false, "error": { "code": "ROUTE_NOT_FOUND", "message": "No route matches GET /api/nope." } }
```
```json
{ "success": false, "error": { "code": "INVALID_JSON", "message": "The request body is not valid JSON." } }
```

---

## 3. Planned endpoints (Phases 3-6)

Columns: **Method & path** - access - purpose. All request bodies are JSON.
All responses use the envelope from section 1.1.

### 3.1 Authentication (`/api/auth`)

| Method & path | Access | Purpose |
|---|---|---|
| `POST /api/auth/login` | public, rate-limited | body `{ email, password }`; 200 `{ user: { id, fullName, email, role }, accessToken }`; 401 `INVALID_CREDENTIALS`; updates `last_login_at`, writes audit `LOGIN` |
| `POST /api/auth/logout` | bearer token (optional) | revokes the presented token, audit `LOGOUT`; 204 |
| `GET /api/auth/me` | bearer token | current user profile; 401 when token is missing, invalid, or expired |

Login example response:
```json
{ "success": true, "data": { "user": { "id": 2, "fullName": "Anita Sharma", "email": "reception1@mediqueue.test", "role": "RECEPTIONIST" }, "accessToken": "<opaque bearer token>" } }
```

### 3.2 Patients (`/api/patients`)

| Method & path | Access | Purpose |
|---|---|---|
| `GET /api/patients?search=&page=&limit=` | ADMIN, RECEPTIONIST, DOCTOR, NURSE | paginated list; search on code, name, phone |
| `POST /api/patients` | ADMIN, RECEPTIONIST | register patient; server generates `patient_code` inside a transaction; 201 |
| `GET /api/patients/:id` | ADMIN, RECEPTIONIST, DOCTOR, NURSE | demographics + active visits summary |
| `PATCH /api/patients/:id` | ADMIN, RECEPTIONIST | update demographics |
| `GET /api/patients/:id/visits?page=&limit=` | all staff | visit history with department tokens and status |

Create body:
```json
{
  "fullName": "Aarav Sharma",
  "dateOfBirth": "1987-04-12",
  "gender": "MALE",
  "phone": "+91-90000-10001",
  "email": "aarav.sharma@example.test",
  "address": "House 10, Rose Garden Layout, Bengaluru 560010 (fictional)",
  "bloodGroup": "O+",
  "emergencyContactName": "Diya Nair",
  "emergencyContactPhone": "+91-90000-10008"
}
```
201 `data`: `{ id, patientCode, fullName, dateOfBirth, gender, phone, email, address, bloodGroup, emergencyContactName, emergencyContactPhone, createdAt }`.
Do not send clinical details in `email`/`address`; the UI displays a
"fictional data" notice.

### 3.3 Departments (`/api/departments`)

| Method & path | Access | Purpose |
|---|---|---|
| `GET /api/departments` | all staff + public display via `/api/public` | list with active/idle flags, waiting count, called token, doctor count |
| `POST /api/departments` | ADMIN | create `{ code, name, description, location }`; 201 |
| `PATCH /api/departments/:id` | ADMIN | rename, relocate, activate/deactivate |

### 3.4 Doctors and schedules (`/api/doctors`)

| Method & path | Access | Purpose |
|---|---|---|
| `GET /api/doctors?departmentId=&available=` | all staff | list doctors with department, specialization, room, availability |
| `POST /api/doctors` | ADMIN | create user (DOCTOR role) + doctor profile in one transaction |
| `PATCH /api/doctors/:id` | ADMIN, own DOCTOR (`isAvailable` only) | update specialization, room, availability, department |
| `GET /api/doctors/:id/schedules` | all staff | weekly windows |
| `PUT /api/doctors/:id/schedules` | ADMIN | replace weekly windows; validates `end > start`, slot 5..240 min |
| `GET /api/doctors/:id/slots?date=YYYY-MM-DD` | RECEPTIONIST, ADMIN, DOCTOR | available, bookable time slots for that date (schedule − active appointments − past times) |

### 3.5 Appointments (`/api/appointments`)

| Method & path | Access | Purpose |
|---|---|---|
| `GET /api/appointments?date=&doctorId=&patientId=&status=&page=&limit=` | all staff | filtered list |
| `POST /api/appointments` | ADMIN, RECEPTIONIST | book `{ patientId, doctorId, date, time, durationMinutes?, reason? }`; validates schedule + overlap inside a locked transaction; 201; audit `APPOINTMENT_BOOKED` |
| `GET /api/appointments/:id` | all staff | details |
| `PATCH /api/appointments/:id/reschedule` | ADMIN, RECEPTIONIST | `{ date, time, durationMinutes?, reason }`; only `BOOKED`; overlap check; audit `APPOINTMENT_RESCHEDULED` |
| `POST /api/appointments/:id/cancel` | ADMIN, RECEPTIONIST, DOCTOR | `{ reason }`; only `BOOKED`/`CHECKED_IN`; sets `cancelled_by`, `cancelled_at`, `cancellation_reason`; audit |
| `POST /api/appointments/:id/check-in` | RECEPTIONIST, ADMIN | `BOOKED -> CHECKED_IN`; creates linked visit; optional `{ departmentId }` returns token; audit |
| `POST /api/appointments/:id/no-show` | RECEPTIONIST, ADMIN, DOCTOR | `BOOKED -> NO_SHOW` after appointment time; audit |

Conflict responses: `409 APPOINTMENT_OVERLAP`, `409 INVALID_STATUS_TRANSITION`,
`409 DUPLICATE_RECORD` (DB guard).

### 3.6 Visits (`/api/visits`)

| Method & path | Access | Purpose |
|---|---|---|
| `GET /api/visits?status=&date=&patientId=&page=` | all staff | list |
| `POST /api/visits` | ADMIN, RECEPTIONIST | walk-in visit `{ patientId, chiefComplaint }`; generates `visit_code`; 201 |
| `GET /api/visits/:id` | all staff | visit with linked appointment, queue entries (all departments) and record summaries |
| `POST /api/visits/:id/close` | DOCTOR, NURSE, ADMIN | close when no active queue entries remain |

### 3.7 Queue (`/api/queue`)

| Method & path | Access | Purpose |
|---|---|---|
| `POST /api/queue/check-in` | RECEPTIONIST, ADMIN, DOCTOR, NURSE | body `{ visitId?, appointmentId?, patientId?, departmentId, chiefComplaint? }`; creates visit if needed; allocates token + arrival sequence + default Routine priority; inserts into heap; 201 |
| `GET /api/queue/:departmentId` | all staff | live queue: `department`, `called`, `inConsultation`, `waiting` (in real C++ `list_ordered` service order with 1-based `position` and `heapIndex`), `heap: { size, valid, array }`, `lastCalled`, `priorityLevels`, `waitingCount` |
| `GET /api/queue/:departmentId/next` | all staff | non-destructive `peek` of the next patient (`{ departmentId, next: entry | null }`, entry has `tokenId`) |
| `POST /api/queue/:departmentId/call-next` | DOCTOR, NURSE | WAITING -> CALLED; 200 `{ entry, heapSize, trace }`; 409 `QUEUE_EMPTY` |
| `PATCH /api/queue/entries/:id/priority` | **DOCTOR, NURSE only** | body `{ priorityLevel, reason }`; reason >= 5 chars; records history (ESCALATION / DE-ESCALATION), audit; updates heap if WAITING; 200 `{ entry, previousPriority }` |
| `PATCH /api/queue/entries/:id/start-consultation` | DOCTOR, NURSE | CALLED -> IN_CONSULTATION |
| `POST /api/queue/entries/:id/requeue` | DOCTOR, NURSE | CALLED -> WAITING (patient did not respond); re-inserted into heap with original arrival sequence |
| `PATCH /api/queue/entries/:id/complete` | DOCTOR, NURSE | CALLED/IN_CONSULTATION -> COMPLETED (records `completion_time`; optional `{ notes }` creates a medical record) |
| `POST /api/queue/entries/:id/transfer` | DOCTOR, NURSE, RECEPTIONIST | body `{ toDepartmentId, reason }`; old -> TRANSFERRED, new WAITING entry in target department with new token, same priority, new arrival sequence; heap updated in both departments |
| `POST /api/queue/entries/:id/cancel` | RECEPTIONIST, DOCTOR, NURSE | body `{ reason }`; active -> CANCELLED; removed from heap if WAITING |
| `GET /api/queue/entries/:id/history` | all staff | priority change history (join `users`, `priority_levels`) |
| `GET /api/queue/history?departmentId=&status=&priorityLevel=&dateFrom=&dateTo=&page=&limit=` | all staff | historical queue entries with token, patient code/name, department, doctor, durations |
| `GET /api/queue/entry/:tokenId` | DOCTOR, NURSE | look up an entry by public token ID |

Check-in response example (201):
```json
{
  "success": true,
  "data": {
    "entry": {
      "id": 58, "tokenId": "CARD-20261228-007", "tokenNumber": 7, "tokenDate": "2026-12-28",
      "visitId": 58, "visitCode": "VIS-20261228-015", "departmentId": 1, "departmentCode": "CARD",
      "priorityLevel": 1, "priorityName": "Routine", "arrivalSequence": 58,
      "status": "WAITING", "checkInTime": "2026-12-28 09:25:00"
    },
    "patient": { "id": 12, "patientCode": "PT-000012", "fullName": "Dhruv Menon" }
  }
}
```

Queue view example (200):
```json
{
  "success": true,
  "data": {
    "department": { "id": 1, "code": "CARD", "name": "Cardiology" },
    "inConsultation": [ { "tokenId": "CARD-20261228-001", "priorityLevel": 5 } ],
    "called": [],
    "waiting": [
      { "tokenId": "CARD-20261228-006", "tokenNumber": 6, "priorityLevel": 5, "priorityName": "Critical", "arrivalSequence": 52 },
      { "tokenId": "CARD-20261228-002", "tokenNumber": 2, "priorityLevel": 4, "priorityName": "High", "arrivalSequence": 47 }
    ],
    "heap": { "size": 5, "array": [ "CARD-20261228-006", "CARD-20261228-002", "CARD-20261228-003", "CARD-20261228-004", "CARD-20261228-005" ] }
  }
}
```
`waiting` is returned in the order the C++ heap would serve patients
(destructive pop order of a copy). `heap.array` is the internal level-order
array for the DSA visualiser.

Priority update request:
```json
{ "priorityLevel": 5, "reason": "Suspected acute coronary syndrome (fictional demo)" }
```
Error when a receptionist or admin tries: `403 FORBIDDEN` with message
"Only authorised clinical staff can change priority.".
Error when reason is missing/too short: `400 VALIDATION_ERROR`.

### 3.8 DSA visualiser and demo heap (`/api/dsa`)

Access: ADMIN, DOCTOR, NURSE. Read endpoints use the live C++ engine; the
demo-heap endpoints run in a separate C++ engine process (`demoEngine`) and
never touch live hospital heaps.

| Method & path | Purpose |
|---|---|
| `GET /api/dsa/status` | sanitised engine state (`state`, `ready`, `restarts`, ...) |
| `GET /api/dsa/stats` | MySQL `WAITING` counts vs engine stats per department, `inSync`, `heapValid`, `totalEntries` (503 while the engine is recovering) |
| `GET /api/dsa/traces?limit=` / `GET /api/dsa/traces/:traceId` | recorded engine operation traces |
| `GET /api/dsa/departments/:departmentId/heap` | heap array view |
| `GET /api/dsa/departments/:departmentId/tree` | real `heap_snapshot`: `size`, `valid`, `array`, `nodes`, `indexMap` |
| `GET /api/dsa/departments/:departmentId/ordered` | non-destructive engine `list_ordered` |
| `GET /api/dsa/demo-heap` | demo heap view (deterministic 7-entry sample, `departmentId: 1`, `maxEntries: 60`, `complexities`, `engine: { state, ready }`) |
| `POST /api/dsa/demo-heap/entries` | body `{ priorityLevel }`; inserts into the demo engine; 200 `{ operation: "insert", entry, position, heapSize, movedUp, trace, view }` |
| `POST /api/dsa/demo-heap/extract` | extracts the max from the demo engine; 200 `{ operation: "extract", entry, heapSize, trace, view }` |
| `PATCH /api/dsa/demo-heap/entries/:queueEntryId/priority` | body `{ priorityLevel }`; 200 `{ operation: "update_priority", previousPriority, position, movedUp, trace, view }` |
| `DELETE /api/dsa/demo-heap/entries/:queueEntryId` | removes an entry; 200 `{ operation: "remove", entry, heapSize, trace, view }` |
| `POST /api/dsa/demo-heap/reset` | rebuilds the deterministic sample; 200 `{ operation: "rebuild", view, trace }` |

Errors: invalid priority -> 400 `VALIDATION_ERROR`; unknown demo entry -> 404
`NOT_FOUND`. Every demo response includes the real `trace` from the C++ engine.

### 3.9 Medical records (`/api/records`)

| Method & path | Access | Purpose |
|---|---|---|
| `GET /api/records?visitId=&patientId=&page=&limit=` | **DOCTOR, NURSE only** | list records (metadata + content) |
| `POST /api/records` | DOCTOR, NURSE | `{ visitId, recordType, title, content, bloodPressure?, temperatureC?, pulseBpm?, weightKg?, heightCm? }`; 201; audit `RECORD_CREATED` |
| `GET /api/records/:id` | DOCTOR, NURSE | single record |
| `PATCH /api/records/:id` | DOCTOR, NURSE (author or same department) | edit content |

Receptionists and administrators receive `403 FORBIDDEN` with
"Medical records are restricted to authorised clinical staff.".
Every record read is written to `audit_logs` (`RECORD_VIEWED`, metadata
contains only ids, no clinical text).

### 3.10 Analytics and reports (`/api/analytics`, `/api/reports`)

| Method & path | Access | Purpose |
|---|---|---|
| `GET /api/analytics/overview` | ADMIN, DOCTOR, RECEPTIONIST | total patients, waiting now, completed today, available doctors, average wait minutes today |
| `GET /api/analytics/priority-distribution?dateFrom=&dateTo=` | ADMIN, DOCTOR | entries per priority level |
| `GET /api/analytics/department-workload` | ADMIN, DOCTOR | waiting / in consultation / completed today per department, average wait |
| `GET /api/analytics/daily-trends?days=14` | ADMIN, DOCTOR | visits and completed consultations per day |
| `GET /api/analytics/appointments?dateFrom=&dateTo=` | ADMIN, RECEPTIONIST | counts by status and by department |
| `GET /api/analytics/doctor-workload` | ADMIN, DOCTOR | completed consultations per doctor |
| `GET /api/reports/:type.csv?dateFrom=&dateTo=` | ADMIN, DOCTOR (queue history: also RECEPTIONIST) | CSV export; `type` in `patients`, `appointments`, `queue-history`, `analytics-summary` |

All values come from SQL aggregates over the database. CSV responses use
`Content-Type: text/csv; charset=utf-8` and
`Content-Disposition: attachment; filename="mediqueue-<type>-YYYYMMDD.csv"`.
Cells starting with `=`, `+`, `-`, `@` are prefixed with `'` to prevent CSV
formula injection.

Example overview:
```json
{
  "success": true,
  "data": {
    "totalPatients": 30,
    "waitingNow": 18,
    "completedToday": 0,
    "inConsultationNow": 2,
    "availableDoctors": 12,
    "avgWaitMinutesToday": null,
    "avgConsultMinutesToday": null,
    "activeQueueEntries": 22,
    "generatedAt": "2026-12-28T09:30:00.000Z"
  }
}
```

### 3.11 Notifications (`/api/notifications`)

| Method & path | Access | Purpose |
|---|---|---|
| `GET /api/notifications?unread=1&page=&limit=` | session | notifications for the user or the user's role, newest first, with `unreadCount` |
| `PATCH /api/notifications/:id/read` | session | mark one as read (own or role target) |
| `POST /api/notifications/read-all` | session | mark all visible notifications as read |
| `DELETE /api/notifications/:id` | session | delete own notification |

### 3.12 Settings, users and audit (`/api/settings`, `/api/users`, `/api/audit-logs`)

| Method & path | Access | Purpose |
|---|---|---|
| `GET /api/settings` | session | list settings (public ones also used by login page) |
| `PUT /api/settings` | ADMIN | update whitelisted keys `{ settings: [{ key, value }] }`; audit `SETTINGS_UPDATED` |
| `GET /api/users?role=&search=&page=` | ADMIN | staff accounts (never returns `password_hash`) |
| `POST /api/users` | ADMIN | create staff account with bcrypt-hashed temporary password; audit `USER_CREATED` |
| `PATCH /api/users/:id` | ADMIN | update name, phone, role, `isActive` (cannot deactivate self) |
| `POST /api/users/:id/reset-password` | ADMIN | set new temporary password hash; audit `USER_PASSWORD_RESET` |
| `GET /api/audit-logs?action=&entityType=&userId=&dateFrom=&dateTo=&page=` | ADMIN | audit log viewer |

### 3.13 Public live token display (`/api/public`)

No login. Rate-limited. **Never returns patient names, patient codes, phone
numbers, emails, visit ids, medical data or staff names.**

| Method & path | Purpose |
|---|---|
| `GET /api/public/display` | all active departments: `{ generatedAt, departments: [{ departmentId, code, name, nowServing: [{ tokenNumber, tokenLabel, room, status }], waiting: [{ tokenNumber, tokenLabel, priorityLevel, priorityName, priorityColor }], waitingCount }] }` |
| `GET /api/public/departments/:code` | one department in the same shape (`404 NOT_FOUND` for unknown codes) |

Example:
```json
{
  "success": true,
  "data": {
    "generatedAt": "2026-12-28T09:30:00.000Z",
    "departments": [
      {
        "code": "CARD", "name": "Cardiology",
        "nowServing": [{ "tokenNumber": 1, "tokenLabel": "CARD-001", "room": "A-201" }],
        "waiting": [
          { "tokenNumber": 6, "tokenLabel": "CARD-006", "priorityLevel": 5, "priorityName": "Critical", "priorityColor": "#dc3545" },
          { "tokenNumber": 2, "tokenLabel": "CARD-002", "priorityLevel": 4, "priorityName": "High", "priorityColor": "#fd7e14" }
        ],
        "waitingCount": 5
      }
    ]
  }
}
```

---

## 4. Socket.IO real-time contract (Phase 4)

Connection: same origin; staff sockets authenticate with
`auth.accessToken`; unauthenticated sockets may join only the public display
room. Connections do not use cookies.

| Room | Joined by |
|---|---|
| `public:display` | anonymous sockets only (sanitised public payloads) |
| `staff` | any authenticated staff socket |
| `admin:dashboard` | authenticated ADMIN socket |
| `department:<departmentId>` | every authenticated staff socket (auto-joined for all departments; new departments via `join:department` event) |

Events published by the server **after** DB commit and engine sync:

| Event | Payload | Rooms |
|---|---|---|
| `queue:updated` | public: `{ departmentId, code, name, waitingCount, waiting: [{ tokenNumber, tokenLabel, priorityLevel, priorityName, priorityColor }] }`; staff: includes `waiting` with patient display data and `heapSize` | department, public (sanitised) |
| `queue:called` | public: `{ departmentId, tokenNumber, tokenLabel, room, status }`; staff: also `tokenId` and `entry` | department, public |
| `queue:priority-changed` | `{ departmentId, tokenId, tokenNumber, previousPriority, priorityLevel, changeType, changedByRole, changedByName, reason }` | department |
| `queue:entry-completed` | staff: `{ departmentId, tokenId, entry, ... }`; public: `{ departmentId, status }` (sanitised) | department, public |
| `queue:transferred` | `{ fromDepartmentId, toDepartmentId, tokenId, newTokenId, ... }` | both departments |
| `appointment:updated` | `{ appointmentId, status, date, time }` | department, staff, admin |
| `engine:status` | `{ state: "ready" \| "recovering" \| "unavailable", at, engineState? }` | staff, admin |

---

## 5. C++ engine NDJSON protocol (reference)

Protocol version 2, implemented in `cpp-engine/` (Phase 2). Full reference:
[cpp-engine.md](cpp-engine.md). Lifecycle, serialisation, timeout and recovery
rules for the Node.js client are in
[architecture.md](architecture.md#3-cpp-engine-process-lifecycle-and-protocol).

Request: `{"id": <string|int>, "command": <string>, "payload": { ... }}`

Success: `{"id": ..., "success": true, "result": { ... }}`

Error: `{"id": ..., "success": false, "error": {"code": ..., "message": ...}}`

| Command | Payload | `result` |
|---|---|---|
| `health` | - | `{ status, engine, version, protocolVersion: 2, cppStandard, uptimeMs, departments, totalEntries, heapValid, commands }` |
| `insert` | `{ departmentId, queueEntryId, patientId, visitId, tokenNumber, priorityLevel, arrivalSequence }` or `{ departmentId, entry: {...} }` | `{ departmentId, entry, position, heapSize, movedUp, trace }` |
| `peek` | `{ departmentId }` | `{ departmentId, entry, heapSize }` / `QUEUE_EMPTY` |
| `extract` | `{ departmentId }` | `{ departmentId, entry, heapSize, trace }` / `QUEUE_EMPTY` |
| `update_priority` | `{ departmentId, queueEntryId, priorityLevel }` | `{ departmentId, entry, previousPriority, movedUp, previousPosition, position, heapSize, trace }` |
| `remove` | `{ departmentId, queueEntryId }` | `{ departmentId, removed, heapSize, trace }` / `ENTRY_NOT_FOUND` |
| `contains` | `{ departmentId, queueEntryId }` | `{ departmentId, queueEntryId, contains, position }` |
| `list_ordered` | `{ departmentId }` | `{ departmentId, size, ordered }` (non-destructive) |
| `heap_snapshot` | `{ departmentId }` | `{ departmentId, size, valid, array, nodes, indexMap }` |
| `rebuild` | `{ departmentId, entries: [...] }` | `{ departmentId, heapSize, trace }` |
| `reset` | `{ departmentId }` or `{ all: true }` | `{ cleared, departments }` |
| `stats` | - | `{ totalEntries, departmentCount, heapValid, departments: [{ departmentId, size, valid, top }] }` |
| `shutdown` | - | `{ shuttingDown: true }`, process exits with code 0 |

Error codes: `INVALID_JSON`, `INVALID_REQUEST`, `UNKNOWN_COMMAND`,
`VALIDATION_ERROR`, `INVALID_PRIORITY`, `INVALID_DEPARTMENT`,
`DEPARTMENT_MISMATCH`, `DUPLICATE_ENTRY`, `ENTRY_NOT_FOUND`, `QUEUE_EMPTY`,
`INTERNAL_ERROR`.

---

## 6. API testing with Postman

No Postman collection is bundled in this build; use the automated API tests
(`npm run test:api`) or any HTTP client.
1. Set a base URL variable: `baseUrl = http://127.0.0.1:3000`.
3. Call `POST /api/auth/login`, then send the returned token as
   `Authorization: Bearer <accessToken>` on protected requests.
4. Suggested manual checks for Phase 1:
   - `GET {{baseUrl}}/api/health` -> 200, `data.status = ok`
   - `GET {{baseUrl}}/api/health/db` -> 200, `data.status = up`, `tableCount >= 17`
   - `GET {{baseUrl}}/api/unknown` -> 404 `ROUTE_NOT_FOUND`

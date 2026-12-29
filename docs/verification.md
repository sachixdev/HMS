# MediQueue - Verification Report (Phases 1 and 2)

> Historical test record. The cookie-backed session implementation described
> in earlier results was later replaced by bearer-token authentication; see
> `docs/api-contract.md` for the current contract.

Phase 1 sections below were recorded on a temporary MySQL instance (port 3307).
In Phase 2 the project was also run against the machine's main MySQL 80
service on port 3306 with credentials in the git-ignored `.env` (see the
Phase 2 section at the end); `npm run db:reset`, `db:verify` (18/18) and
`test:api` (6/6) passed there.

## Environment used for verification

| Item | Value |
|---|---|
| OS | Windows 11, Git Bash (MSYS2) shell |
| Node.js | v26.15.1, npm 11.21.3 |
| MySQL | 8.0.46 Community Server |
| C++ compiler | g++ 16.2.0 (MSYS2 MinGW-w64, `C:\msys64\ucrt64\bin`) |
| CMake | **not installed** on the verification machine; engine built with the documented `g++` fallback of `scripts/build-engine.js` |
| Database used | `mediqueue_db` on a temporary project-local MySQL instance (port 3307, separate data directory), because the password of the machine's main MySQL 80 service was not available |

The verification database was started with:

```bash
mysqld --no-defaults --initialize-insecure --datadir=<temp>/data --console
mysqld --no-defaults --datadir=<temp>/data --port=3307 --bind-address=127.0.0.1 --mysqlx=0 --skip-log-bin --console
```

The project code does not depend on that instance; the standard setup uses
`DB_HOST=127.0.0.1`, `DB_PORT=3306`, `DB_USER=root`, `DB_PASSWORD=...` from
`.env`.

---

## Commands run and observed results

### 1. Engine build (CMake fallback via `scripts/build-engine.js`)

```
$ npm run engine:build
...
36/36 checks passed
All protocol tests passed.
[engine:build] OK -> cpp-engine\build\mediqueue_engine.exe
```

- `cpp-engine/build/mediqueue_engine.exe` and `mediqueue_engine_tests.exe` exist.
- 36/36 protocol checks pass (JSON parse/dump/errors, dispatcher ping/version/unknown/malformed/shutdown).

### 2. Database initialisation, migrations and seed

```
$ npm run db:init
[db:init] Schema applied. 17 tables created in "mediqueue_db":
app_settings, appointments, audit_logs, departments, doctor_schedules, doctors,
medical_records, notifications, patients, priority_change_history,
priority_levels, queue_entries, roles, schema_migrations, sequence_counters,
users, visits

$ npm run db:migrate
[db:migrate] apply  001_create_core_tables.sql
[db:migrate] apply  002_create_clinical_workflow_tables.sql
[db:migrate] apply  003_create_support_tables.sql
[db:migrate] Done. 3 migration(s) applied, 3 total.
```

Re-running `db:init` and `db:migrate` after the tables exist also succeeds
(drop order fixed, migrations are idempotent and tracked with checksums).

Seed summary (observed):

| Table | Rows |
|---|---|
| roles | 4 |
| users | 17 |
| doctors | 12 |
| departments | 6 |
| patients | 30 |
| doctor_schedules | 64 |
| appointments | 48 |
| visits | 57 |
| queue_entries | 57 (18 WAITING, 2 CALLED, 2 IN_CONSULTATION, 35 COMPLETED) |
| priority_change_history | 67 |
| medical_records | 105 |
| notifications | 6 |
| audit_logs | 9 |

### 3. Seed export and reload

```
$ npm run db:export-seed
[db:export-seed] Wrote 494 rows from 16 tables to database\seed.sql

$ mysql -h 127.0.0.1 -P 3307 -u root mediqueue_db < database/seed.sql
load_exit=0
queue_entries=57
waiting=18
completed=35
pch=67
```

The exported `seed.sql` contains bcrypt hashes only (`$2b$10$...`) and no
plaintext password.

### 4. Database verification tests (`npm run db:verify`)

```
ℹ tests 18
ℹ pass 18
ℹ fail 0
```

Test names (all passed):

1. schema: all 16 Phase 1 tables exist with InnoDB and utf8mb4
2. schema: queue_entries has every required column and the expected status enum
3. seed: reference data and demo volumes match the specification
4. seed: every stored password is a bcrypt hash that verifies the demo password
5. queue seed: tokens, arrival sequences, statuses and audit fields are consistent
6. queue seed: FIFO order holds for equal priorities on the same day
7. constraints: foreign keys reject unknown references
8. constraints: CHECK constraints reject invalid values
9. constraints: UNIQUE keys reject duplicate patient code and duplicate email
10. queue: a duplicate active entry for the same visit and department is blocked, and allowed after completion
11. queue: duplicate token number within a department and day is rejected
12. queue: a visit may hold active entries in two different departments
13. transactions: a failed duplicate insert rolls back the whole transaction
14. appointments: an active duplicate slot is blocked; a cancelled slot can be booked again
15. appointments: CHECK constraint requires cancelled_at for CANCELLED rows
16. visits: one appointment can be linked to at most one visit
17. FIFO: arrival_sequence keeps increasing across a database reconnect and survives restarts
18. concurrency: a department row lock serialises token and arrival allocation across sessions

Proof details worth quoting in the viva:

- Duplicate active queue entry: MySQL error `ER_DUP_ENTRY` on
  `uq_queue_active_scope`; the same insert succeeds after the old entry is
  `COMPLETED`; a new active entry blocks the next one.
- Duplicate appointment slot: `ER_DUP_ENTRY` on `uq_appointments_active_slot`;
  after cancelling, the slot can be rebooked; the second rebooking fails.
- FIFO across reconnect: session 1 commits arrival `N`; a brand-new session 2
  reads the persisted counter and receives `N + 1`; token number also rises by 1.
- Concurrency: session 2 blocks on `SELECT ... FOR UPDATE` while session 1 is
  uncommitted (checked after 250 ms) and then receives `token + 1` and
  `arrival + 1`.

### 5. C++ engine subprocess test (`npm run engine:test`)

```
✔ persistent C++ engine answers NDJSON requests over one stdio session
ℹ tests 1, pass 1, fail 0
```

One engine process handled five requests (`ping`, `version`, unknown command,
malformed JSON, `shutdown`) and produced five valid NDJSON lines on stdout,
with diagnostics only on stderr, exit code 0.

### 6. Backend API tests (`npm run test:api`)

```
✔ GET / returns the API description
✔ GET /api/health returns liveness without touching the database
✔ GET /api/health/db reports a healthy, seeded database
✔ Unknown API route returns a JSON 404 envelope
✔ Malformed JSON body returns INVALID_JSON
✔ Security headers are present and x-powered-by is hidden
ℹ tests 6, pass 6, fail 0
```

### 7. Live HTTP smoke test (`node backend/src/server.js` on port 3100)

```
GET /api/health      -> HTTP 200, data.status = "ok"
GET /api/health/db   -> HTTP 200, data.status = "up", database "mediqueue_db",
                        serverVersion "8.0.46", tableCount 17, missingTables [],
                        migrationsApplied [001, 002, 003], latencyMs 1.55
Server log: "MediQueue API started", "MySQL connection OK", request log lines.
```

---

## Defects found and fixed during verification

| Defect | Fix |
|---|---|
| `CHECK (date_of_birth <= CURRENT_DATE)` rejected by MySQL (non-deterministic function) | replaced with fixed bounds `>= '1900-01-01' AND < '2100-01-01'`; service layer validates future dates |
| `schema.sql` drop order dropped `users` before `app_settings`, so re-running `db:init` failed | `app_settings` and `sequence_counters` are now dropped before `users` |
| `export-seed.js` skipped columns with `DEFAULT_GENERATED` (e.g. `check_in_time`) | filter now skips only `VIRTUAL/STORED GENERATED` columns |
| Missing `checkDatabaseHealth()` helper referenced by `server.js` | helper added to `backend/src/config/database.js` |

---

## Not verified in Phase 1 (environment or phase limits)

| Item | Reason / next step |
|---|---|
| CMake build path (`cmake -S cpp-engine -B cpp-engine/build`) | CMake is not installed on this machine. The CMake files follow standard practice and the g++ fallback compiles the same sources; run `npm run engine:build` on a machine with CMake to confirm the CMake path. |
| `db:init` against the machine's main MySQL 8 service on port 3306 | Root password for that service was not available. The same scripts ran successfully against a MySQL 8.0.46 instance on port 3307. |
| Max Heap operations, priority updates, transfers, call-next, engine client, REST endpoints for patients/appointments/queue, auth/CSRF/RBAC, Socket.IO, frontend | Planned for Phases 2-6 (see `docs/architecture.md` roadmap). |
| Persistence after a full MySQL service restart | Not explicitly tested; the arrival sequence is stored in `queue_entries.arrival_sequence` and `sequence_counters`, so it is durable by design. |
| `scripts/setup.ps1` / `setup.sh` | Written in Phase 1; not executed end-to-end on this machine because no `.env` with working 3306 credentials exists. The individual commands they call were all executed manually. |

---

## Phase 2 verification (C++17 scheduling engine)

### Environment

| Item | Value |
|---|---|
| OS / shell | Windows 11, Git Bash |
| Compiler | g++ 16.2.0 (`C:\msys64\ucrt64\bin`), flags `-std=c++17 -O2 -Wall -Wextra -Wpedantic` |
| JSON library | nlohmann/json v3.11.3, vendored single header (`cpp-engine/third_party/nlohmann/json.hpp`, 919,975 bytes, MIT) |
| Build path used | `scripts/build-engine.js` g++ fallback (CMake is not installed on this machine) |
| Database | Main MySQL 80 service, `127.0.0.1:3306`, `mediqueue_db`; `npm run db:reset` created 16 tables, applied migrations 001-003 and seeded 57 queue entries (18 WAITING today) |

### 1. Build and C++ tests (`npm run engine:build`)

```
[engine:build] OK -> cpp-engine\build\mediqueue_engine.exe
46 test case(s) passed, 0 failed. 55717 checks executed, 0 failed.
ALL C++ ENGINE TESTS PASSED
```

- Compiled with **zero warnings** (`-Wall -Wextra -Wpedantic`).
- Artifacts: `cpp-engine/build/mediqueue_engine.exe`,
  `cpp-engine/build/mediqueue_engine_tests.exe`.
- Test cases executed: 46 = 21 in `test_max_heap.cpp` (including the
  4,000-entry dataset case), 8 in `test_department_manager.cpp`, 10 in
  `test_protocol.cpp`, 3 in `test_randomized.cpp`, 4 in `test_scenarios.cpp`.
  Names and coverage are listed in `docs/cpp-engine.md` section 8.

### 2. Node.js subprocess test (`npm run engine:test`)

```
✔ persistent engine handles a full NDJSON session and recovers from errors (64 ms)
ℹ tests 1, pass 1, fail 0
```

One engine process received 23 lines (health, five inserts, list_ordered,
priority escalation, heap_snapshot, extract, isolation checks, invalid
priority, empty queue, unknown command, malformed JSON, rebuild, reset, stats,
remove, shutdown) and returned 23 single-line JSON responses in request order,
exit code 0.

### 3. Live sample session (stdin/stdout, stderr discarded)

Observed on `mediqueue_engine.exe`; responses truncated here for width:

```
-> {"id":"i-1","command":"insert","payload":{"departmentId":1,"queueEntryId":"CARD-20261228-006","patientId":6,"visitId":16,"tokenNumber":6,"priorityLevel":5,"arrivalSequence":52}}
<- {"id":"i-1","result":{"departmentId":1,"entry":{..."priorityLevel":5,"priorityName":"Critical","queueEntryId":"CARD-20261228-006"...},"heapSize":1,"movedUp":false,"position":0,"trace":{...}},"success":true}
-> {"id":"snap-1","command":"heap_snapshot","payload":{"departmentId":1}}
<- {"id":"snap-1","result":{"array":["CARD-20261228-006","CARD-20261228-002","CARD-20261228-004"],"departmentId":1,"indexMap":{"CARD-20261228-002":1,"CARD-20261228-004":2,"CARD-20261228-006":0},"nodes":[...],...},"success":true}
-> {"id":"esc-1","command":"update_priority","payload":{"departmentId":1,"queueEntryId":"CARD-20261228-004","priorityLevel":5}}
<- {"id":"esc-1","result":{...,"movedUp":true,"position":0,"previousPosition":2,"previousPriority":1,"trace":{"steps":[{"action":"update_priority"...}]}},"success":true}
-> {"id":"bad-1","command":"update_priority","payload":{"departmentId":1,"queueEntryId":"CARD-20261228-002","priorityLevel":9}}
<- {"error":{"code":"INVALID_PRIORITY","message":"priorityLevel must be an integer between 1 and 5."},"id":"bad-1","success":false}
-> not json at all
<- {"error":{"code":"INVALID_JSON","message":"Malformed JSON. Send exactly one JSON object per line."},"id":null,"success":false}
-> {"id":"bye","command":"shutdown"}
<- {"id":"bye","result":{"shuttingDown":true},"success":true}
```

### 4. Database and API tests re-run on main MySQL (port 3306)

```
$ npm run db:reset    -> 16 tables, 3 migrations, 57 queue entries, 18 WAITING today
exit 0
$ npm run db:verify   -> tests 18, pass 18, fail 0
$ npm run test:api    -> tests 6, pass 6, fail 0
```

### Defects found and fixed while making Phase 2 pass

| Defect | Fix |
|---|---|
| `test_helpers.h` included only the model header, so `MaxHeap` / `DepartmentQueueManager` types were unknown in several test files | added the three engine headers to `test_helpers.h` |
| One scenario test assumed `E` and `D` sat at indices 2/4/3 that did not match the real swap trace after two escalations | corrected the expected indices to the actual, verified array (`[A, C, B, E, D]`, then `E` at 3, `D` at 4) and confirmed `list_ordered` gives `A, C, D, E, B` |
| One escalation test expected `routine-b` at index 1; with FIFO it stays at index 2 below the earlier Critical patient | corrected the expected index to 2 |
| Protocol test `p8` built a flat payload whose department matched its entry, so no `DEPARTMENT_MISMATCH` occurred | the request now targets department 1 with a nested entry carrying `departmentId: 2` |
| One department test compared `previousPosition` with a tautological fallback | replaced with the exact expected index (1) |

### Not verified in Phase 2

| Item | Reason / next step |
|---|---|
| CMake configure/build/test path (`cmake -S cpp-engine -B cpp-engine/build`) | CMake is not installed on this machine; the g++ fallback compiled the same sources and all 46 C++ cases pass. Run the CMake commands from `docs/cpp-engine.md` on a machine with CMake to confirm that path. |
| Linux build | Not available on this machine; instructions are in `docs/cpp-engine.md` section 7.2. |
| Node.js engine client, queue REST endpoints, Socket.IO, frontend | Planned for Phases 3-5; the engine binary and its NDJSON contract are ready for the client. |
| `scripts/setup.ps1` / `setup.sh` end-to-end with the new `.env` | Not re-run in Phase 2; the individual scripts were run manually. |

---

## Phase 3-5 verification (backend, frontend, hardening)

### Environment

| Item | Value |
|---|---|
| OS / shell | Windows 11, Git Bash |
| Node.js / npm | v26.15.1 / npm 11 |
| MySQL | 8.0.46 on 127.0.0.1:3306; databases `mediqueue_db` (seeded demo) and `mediqueue_test` (created by the API test runner) |
| Compiler | g++ 16.2 (MinGW-w64); CMake not installed; Docker not installed |
| Always-on tools not available | browser automation, Docker, CMake |

### 1. Automated test results (observed)

| Command | Result |
|---|---|
| `npm run engine:build` | 46 C++ test cases passed, 0 failed, 55,717 checks |
| `npm run engine:test` | 1 Node test passed, 0 failed |
| `npm run db:verify` | 18 tests passed, 0 failed |
| `npm run test:api` | health 7 passed + API 62 passed = 69 passed, 0 failed |
| `npm run engine:bench` | completed; output saved in `docs/benchmark-results.json` |

API test files (62 tests): `01-auth` (9), `02-rbac` (6), `03-patients`, `04-departments-doctors`,
`05-appointments`, `06-queue` (9), `07-engine-recovery` (4), `08-dsa-analytics-reports`,
`09-public-realtime` (4), `10-concurrency` (5). The runner prepares the isolated
`mediqueue_test` database, checks the engine binary, runs `health.test.js` first
(seed-count assertions), then the API files sequentially.

The API suite includes real Socket.IO tests (HTTP server + socket.io-client as
anonymous and authenticated staff), engine crash simulation and automatic
recovery, controlled engine restart, isolated demo-heap verification, and
concurrency races (parallel check-ins, duplicate check-in, parallel call-next,
concurrent priority changes, same-slot appointment booking).

### 2. Engine benchmark (real binary, wall clock over NDJSON)

| n | insert ms/op | update ms/op | list_ordered total ms | remove ms/op | rebuild ms/op | extract ms/op |
|---|---|---|---|---|---|---|
| 100 | 0.140 | 0.112 | 1.007 | 0.073 | 0.026 | 0.094 |
| 1,000 | 0.068 | 0.074 | 14.943 | 0.065 | 0.006 | 0.144 |
| 10,000 | 0.072 | 0.078 | 218.232 | 0.091 | 0.007 | 0.208 |

First size includes warm-up; includes pipe/JSON overhead. Raw data:
`docs/benchmark-results.json`.

### 3. Live server smoke check

See the final check of this phase: `npm start` on `127.0.0.1:3000`, then HTTP
requests to the login page, public display page, `/api/health`, `/api/health/db`
and `/api/health/engine`. Frontend pages were checked through HTTP responses and
static inspection only; no real browser was available.

### 4. Defects found and fixed in Phase 5 audit

| Defect | Fix |
|---|---|
| `doctor.service.getSlots` called `activeWindowsForDay(doctorId, dow)` missing the leading connection argument (500 `conn.execute is not a function`) | call `activeWindowsForDay(null, doctorId, dow)` |
| `doctorRepo.appointmentsOnDate` was called with wrong arguments | call `appointmentsOnDate(null, doctorId, date)` |
| Slot date validation accepted invalid calendar dates (`2026-13-40`) and other custom date validators used the non-throwing pattern | all date custom rules use throwing `dateCustom`/`dobCustom` helpers |
| Duplicate walk-in check-in for the same patient created a new visit and returned 201 | reject with 409 `DUPLICATE_ACTIVE_QUEUE_ENTRY` before creating a visit, under the patient row lock |
| `record.service.updateRecord` selected non-existent `v.visit_id` (500) | select `v.id AS visit_id` |
| Manual engine restart resolved before the old child process really exited, so a request right after restart could get 503 | mark old exit intentional, wait for real exit before start, clear crash timer |
| `sessions` table missing from `schema.sql` | added table + drop order; migration 004 |
| `.env.example` contained a stray `[TEMPLATE]` line and missed engine restart, bcrypt and rate-limit variables | cleaned and completed |
| Junk files in project root (`Academic`, `itself:`, `staff`, `validated`) | deleted |
| Demo engine child kept test processes alive | `stopAll()` shuts the demo engine; test runner runs health tests first |

### 5. Not verified in Phase 5 (limits)

| Item | Reason |
|---|---|
| Docker build / `docker compose up` | Docker is not installed on this machine. `Dockerfile`, `docker-compose.yml` and `.dockerignore` are provided but were not executed. |
| CMake build path | CMake is not installed; the g++ fallback built the same sources and all 46 C++ tests pass. |
| Browser UI interaction (clicks, layout, real-time UI updates) | No browser automation available; frontend checked by static inspection and HTTP/API tests. |
| Linux/macOS local run | Not available on this machine. |
| E-mail/SMS delivery | Not part of this prototype. |

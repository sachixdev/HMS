# MediQueue - Project Report

**Project:** MediQueue - Hospital Management System Using Priority Queue in C++
**Type:** Academic Data Structures and Algorithms project (college prototype)
**Notice:** All data is fictional. The priority scale (Critical 5 ... Routine 1)
is an academic demonstration, not a validated clinical triage protocol. This
software must not be used for real patient care.

---

## 1. Abstract

MediQueue demonstrates how a custom binary Max Heap written in C++17 can schedule
hospital patients by priority inside a complete full-stack application. A
Node.js/Express backend manages users, patients, appointments, visits, queue
entries, medical records, analytics and audit logs in MySQL. Every queue ordering
decision is made by the C++ engine through a persistent newline-delimited JSON
(NDJSON) protocol. The frontend is a multi-page Bootstrap 5 application served
locally, including a DSA visualiser that draws the real heap, a separate
Priority Queue Lab driven by a second C++ engine process, and a public token
display that updates in real time with Socket.IO. The system was verified with
46 C++ test cases, 18 database tests, 69 backend API/integration tests
(including crash recovery, Socket.IO and concurrency tests), a real engine
benchmark and live HTTP checks.

## 2. Introduction

In a normal FIFO hospital queue a critical patient who arrives last waits behind
everyone who arrived earlier. A priority queue removes that limitation: the
highest-priority waiting patient is served next, and patients with the same
priority are served in arrival order (FIFO). MediQueue models a small hospital
with six departments, each with its own queue (one independent Max Heap), and
shows the heap operations live through operation traces and snapshots.

## 3. Objectives

1. Implement an indexed binary Max Heap in C++17 without the STL heap functions.
2. Support insert, peek, extract-max, priority increase/decrease, arbitrary
   removal, rebuild (Floyd O(n)), ordered display and invariant validation.
3. Keep one independent heap per department.
4. Expose the engine to a Node.js backend over a persistent, documented NDJSON
   protocol with snapshots and bounded operation traces.
5. Build a secure role-based REST API (authentication, bearer tokens, RBAC,
   validation, audit logs) with MySQL as the source of truth.
6. Build a responsive frontend with a DSA visualiser, analytics and a sanitised
   public token display.
7. Verify correctness, recovery, concurrency and performance with real tests and
   report the actual observed results.

## 4. Scope and features

- **Roles:** ADMIN, RECEPTIONIST, DOCTOR, NURSE. Only DOCTOR/NURSE change
  priorities or perform clinical actions, always with a recorded reason.
- **Patients and visits:** registration, demographics, visit history.
- **Departments and doctors:** department management, doctor profiles, weekly
  schedules, availability, bookable slot generation.
- **Appointments:** booking, reschedule, cancel, no-show (only after the
  appointment time), check-in that creates a visit and a queue token.
- **Queue workflow:** check-in with token ID/number and arrival sequence,
  priority escalation/de-escalation, call next, start consultation, complete
  (optional consultation note creates a medical record), requeue, transfer
  between departments, cancel, history.
- **DSA visualiser:** live heap tree, heap array, snapshots, traces, statistics,
  in-sync check; isolated Priority Queue Lab using a separate C++ engine.
- **Records:** clinical-only medical records with audit logging on every read.
- **Analytics and reports:** SQL aggregates shown with Chart.js; CSV exports
  with formula-injection protection.
- **Public display:** unauthenticated sanitised token view via REST and Socket.IO.
- **Security:** bcrypt, revocable bearer tokens, strict CSP, rate limits, audit logs.
- **Recovery:** engine crash detection, bounded restarts, heap rebuild from MySQL.

Out of scope: real clinical validation, billing, SMS/e-mail delivery, horizontal
scaling of the engine, and browser E2E automation.

## 5. Technology stack

| Layer | Technologies |
|---|---|
| Frontend | HTML5, CSS3, Bootstrap 5, Bootstrap Icons, Chart.js, vanilla ES6+ modules, socket.io-client (all served locally) |
| Backend | Node.js >= 20 (tested v26.15.1), Express 5, mysql2/promise, helmet, cors, express-rate-limit, express-validator, bcryptjs, socket.io |
| Engine | C++17, custom indexed Max Heap, nlohmann/json v3.11.3 (vendored), CMake / g++ fallback |
| Database | MySQL 8.0.46, InnoDB, utf8mb4, 17 application tables in 3NF |
| Testing | Node built-in test runner, supertest, socket.io-client, C++ custom test harness (46 cases), custom engine benchmark |
| Deployment helpers | Dockerfile + docker-compose.yml (provided; not executed on the development machine because Docker is absent) |

## 6. System architecture

Layered client-server architecture:

```
Browser (HTML/CSS/JS, Bootstrap, Chart.js, Socket.IO client)
   |  REST /api/* + Socket.IO (WSS/WS)
Express API (routes -> middleware -> controllers -> services -> repositories)
   |  MySQL pool (transactions, row locks)        | stdin/stdout NDJSON
MySQL 8 (source of persistent truth)        C++17 engine (per-department Max Heaps)
```

- **Routes** map verbs/paths to middleware and controllers.
- **Middleware** handles helmet CSP, CORS, JSON limit, logging, rate limits,
  bearer authentication, role checks and validation.
- **Controllers** adapt HTTP to services and never contain SQL.
- **Services** own business rules, transactions, engine calls, audit entries and
  Socket.IO publishing after commit.
- **Repositories** contain all SQL with prepared parameters.
- **C++ engine** owns only the in-memory scheduling index and never accesses
  MySQL or HTTP.

Two engine instances exist per backend process: the live `engineService` (with
reconciler, restarts and status publishing) and `demoEngine` for the DSA
Priority Queue Lab (separate process, real commands, no reconciler, never
published, never touches live heaps).

Full diagrams and lifecycle details: [architecture.md](architecture.md).

## 7. Database design

17 application tables in third normal form: `roles`, `users`, `patients`,
`departments`, `doctors`, `doctor_schedules`, `appointments`, `visits`,
`queue_entries`, `priority_levels`, `priority_change_history`, `medical_records`,
`notifications`, `audit_logs`, `app_settings`, `sequence_counters`, `auth_tokens`.
Tooling table: `schema_migrations`.

Key integrity rules enforced by MySQL:

- one active queue entry per visit and department (generated active-scope key
  with unique index); walk-in duplicate patient check-in is additionally
  enforced in the service under patient row lock;
- unique token number per department per day, unique token ID, unique arrival
  sequence;
- one visit per appointment;
- one active appointment per doctor/date/start time;
- CHECK constraints for priorities, vitals, schedule times and cancellation;
- mandatory reason (>= 5 characters) and authorised user for every priority
  change;
- `auth_tokens` stores SHA-256 token digests with user ownership and expiry
  (migration 005); raw bearer tokens are returned only at login.

`sequence_counters` provides persistent, locked counters for arrival sequence and
patient/appointment/visit codes. Details: [database-design.md](database-design.md).

## 8. Heap design (core DSA contribution)

### 8.1 Model

`PatientQueueEntry` stores only scheduling keys: `queueEntryId` (token ID),
`patientId`, `visitId`, `tokenNumber`, `departmentId`, `priorityLevel` (1..5,
private with validated setter) and `arrivalSequence`. No patient name or clinical
data enters the engine.

### 8.2 Comparator

```
a before b  <=>  a.priorityLevel > b.priorityLevel
             or (equal priority and a.arrivalSequence < b.arrivalSequence)
             or (equal priority and equal arrival and a.queueEntryId < b.queueEntryId)
```

Because IDs are unique this is a strict total order, so results are
deterministic.

### 8.3 Data structure

- `std::vector<PatientQueueEntry>` - level-order array, root at index 0.
- `std::unordered_map<std::string, std::size_t>` - ID to index map.
- `swapNodes(a, b)` is the only place that moves entries and always updates the
  map for both moved entries.
- `validate()` checks the heap property and index-map consistency.

### 8.4 Operations and complexity

| Operation | Time | Method |
|---|---|---|
| insert | O(log n) | append at end, heapifyUp |
| peek | O(1) | root |
| extractMax | O(log n) | move last to root, heapifyDown |
| updatePriority | O(log n) | map lookup, then heapifyUp (increase) or heapifyDown (decrease) |
| removeById | O(log n) | map lookup, replace with last, choose one sift direction |
| contains / indexOf | O(1) expected | hash map |
| buildHeap (rebuild) | O(n) | Floyd bottom-up heapify |
| getOrderedQueue | O(n log n) | copy heap, extract n times from copy |
| validate | O(n) | test/diagnostic |
| space | O(n) | array + map |

### 8.5 Department isolation

`DepartmentQueueManager` holds `std::map<int, MaxHeap>`; every command targets a
`departmentId`, new positive IDs get an empty heap on demand, rebuild replaces a
department heap, reset clears one or all heaps, stats returns per-department
sizes/tops/validity.

### 8.6 Protocol and traces

NDJSON request `{id, command, payload}` and response `{id, success, result}` or
`{id, success:false, error:{code,message}}`. Commands: `health`, `insert`,
`peek`, `extract`, `update_priority`, `remove`, `contains`, `list_ordered`,
`heap_snapshot`, `rebuild`, `reset`, `stats`, `shutdown`. Mutation commands
return a bounded trace (max 256 steps). `heap_snapshot` returns the real array,
nodes with parent/child indices and IDs, the index map and `valid`.

Full algorithm and protocol reference: [cpp-engine.md](cpp-engine.md).

## 9. Backend and consistency design

### 9.1 Engine client

`CppEngineService` spawns the engine once, correlates requests by ID, serialises
all requests through one queue, enforces per-request timeouts, captures stderr,
and exposes state (`starting`, `ready`, `recovering`, `unavailable`, `stopped`).
On unexpected exit it rejects pending requests with `503 ENGINE_UNAVAILABLE`,
schedules bounded restarts, and after a successful `health` check runs the
reconciler (`reconcileAll`) which rebuilds every department heap from MySQL
`WAITING` rows ordered by `arrival_sequence`. Only when reconciliation completes
does the state become `ready`; scheduling requests are rejected before that.
Manual `restart()` marks the old process exit as intentional so it does not
count as a crash, waits for the process to really exit, and then starts cleanly.

### 9.2 Queue mutation consistency

1. Acquire per-department async lock(s) in Node.js.
2. `withTransaction`: lock department/patient/queue rows `FOR UPDATE`,
   validate state, insert/update rows, history, audit log; commit.
3. Send the matching engine command (`insert`, `update_priority`, `extract`,
   `remove`, `rebuild`).
4. On engine failure, reconcile that department from MySQL; if that fails,
   return 503 with the saved data ids.
5. Publish Socket.IO events after commit and engine sync; release locks.

### 9.3 Security

- bcrypt password hashing; opaque bearer tokens stored only as SHA-256 digests
  and revocable at logout.
- Protected API and staff Socket.IO requests use explicit bearer credentials;
  the application does not issue or consume cookies.
- `requireAuth`, `requireRole`, `requireClinical`; admins and receptionists cannot
  change priorities or read medical records.
- Priority reason validation (>= 5 non-space characters); history and audit log.
- Helmet CSP `'self'` only (no inline script/style, no CDN), HSTS in production,
  no `x-powered-by`, restricted CORS, 100 kB body limit, rate limits, CSV
  formula guard, generic error messages.
- Socket.IO staff handshakes use `auth.accessToken`; anonymous sockets join only
  `public:display`; public payloads are sanitised separately.
- Public display API never returns patient names, codes, phones, visit IDs,
  appointments, complaints or staff data.

## 10. Frontend

Multi-page static app served by Express: login (`index.html`), dashboard, live
queue, emergency board, patients, appointments, doctors, records, DSA lab,
analytics, settings, public display. Shared shell/sidebar/theme in `js/ui.js`,
credentialless bearer-token API client in `js/api.js`, CSS in `css/app.css`. All third-party assets are
served from local `node_modules` or Socket.IO's local client; the theme is
initialised by an external script to satisfy the strict CSP. No inline event
handlers or inline styles are used.

## 11. Testing and verification

All results below were observed on the development machine (Windows 11, Git
Bash, Node v26.15.1, MySQL 8.0.46, g++ 16.2; CMake and Docker not installed).

| Check | Command | Observed result |
|---|---|---|
| C++ engine build + tests | `npm run engine:build` (g++ fallback) | 46 test cases passed, 0 failed, 55,717 checks |
| Engine NDJSON subprocess test | `npm run engine:test` | 1 passed, 0 failed |
| Database tests | `npm run db:verify` | 18 passed, 0 failed |
| API integration tests | `npm run test:api` | 7 health + 62 API tests = 69 passed, 0 failed |
| Engine benchmark | `npm run engine:bench` | see below |
| Live HTTP/static checks | `npm start` + HTTP requests | see [verification.md](verification.md) |

### 11.1 API test coverage (62 tests in 01-10)

- `01-auth`: bearer-token issue/revocation, absence of cookies, generic login
  errors, validation, all roles login, logout, login rate limit.
- `02-rbac`: anonymous rejection on every module, receptionist/doctor/nurse/admin
  allowed and forbidden actions, public display sanitisation.
- `03-patients`: registration, validation (including future date of birth),
  search/pagination, updates, visit history.
- `04-departments-doctors`: department CRUD and deactivation guard, doctor
  registration/schedules/slots/availability, invalid slot dates.
- `05-appointments`: real slots, double-booking conflict, unavailable doctor,
  reschedule reason, cancel frees slot, check-in creates visit + token once,
  no-show refused before time.
- `06-queue`: FIFO order, escalation/de-escalation via real heap, consultation
  lifecycle and note, requeue, transfer, cancel, empty queue, history, critical
  arrival during consultation.
- `07-engine-recovery`: start/reconcile in sync, simulated crash blocks
  scheduling with 503 and no DB changes, automatic recovery rebuilds heaps,
  controlled restart keeps entries and valid heaps.
- `08-dsa-analytics-reports`: deterministic demo heap, demo lab operations in
  isolated engine do not touch live heaps, live snapshot/ordered/traces, analytics
  range validation, CSV reports and role limits, medical records create/list/
  read/update and access denial.
- `09-public-realtime`: public display payload shape and no private keys,
  local Socket.IO client asset, anonymous socket gets sanitised public events, an
  authenticated staff socket receives staff payloads.
- `10-concurrency`: six parallel check-ins with unique tokens/arrival sequences,
  duplicate simultaneous check-in for one patient, parallel call-next never
  duplicates a patient, concurrent priority changes, double-booking race.

The runner (`backend/tests/run-api-tests.js`) prepares a separate
`mediqueue_test` database (init/migrate/seed), verifies the engine binary, runs
the health tests first, then API files sequentially with `--test-concurrency=1`.

### 11.2 Benchmark (real engine, `docs/benchmark-results.json`)

| n | insert ms/op | update ms/op | list_ordered ms total | remove ms/op | rebuild ms/op | extract ms/op |
|---|---|---|---|---|---|---|
| 100 | 0.140 | 0.112 | 1.007 | 0.073 | 0.026 | 0.094 |
| 1,000 | 0.068 | 0.074 | 14.943 | 0.065 | 0.006 | 0.144 |
| 10,000 | 0.072 | 0.078 | 218.232 | 0.091 | 0.007 | 0.208 |

Measured as wall-clock round-trip time over NDJSON stdio, one request at a
time, including pipe and JSON overhead. Single operations stay nearly flat
(O(log n)); rebuild per item falls (O(n)); `list_ordered` grows faster (O(n log
n)). The n=100 run includes engine warm-up. These numbers describe one laptop,
not a complexity proof.

### 11.3 Defects found and fixed in the final audit

| Defect | Fix |
|---|---|
| Booking/appointment slots crashed with `conn.execute is not a function` because `activeWindowsForDay` was called without its connection-first argument | call with `(null, doctorId, dayOfWeek)` |
| Updating a medical record failed with `Unknown column 'v.visit_id'` | select `v.id AS visit_id` |
| express-validator custom date rules for slots returned a truthy string, so `2026-13-40` was accepted (and earlier the same pattern existed for other custom date rules) | all use throwing `dateCustom`/`dobCustom` helpers |
| Duplicate walk-in check-in for the same patient created a new visit and returned 201 | check active entry for patient + department under patient row lock before creating a visit (409 `DUPLICATE_ACTIVE_QUEUE_ENTRY`) |
| Doctor service called `appointmentsOnDate` with wrong argument count | pass `(null, doctorId, date)` |
| Manual engine restart could return `ready` before the old process exited, causing a spurious 503 after restart | mark old exit intentional, wait for real exit, clear crash timer, then start |
| `sessions` table was missing from `schema.sql` | added schema support and migration 004; superseded by migration 005, which drops legacy sessions and creates `auth_tokens` |
| `.env.example` had a stray template marker | removed; added engine restart, bcrypt and rate-limit variables |
| Root folder contained junk files (`Academic`, `itself:`, `staff`, `validated`) | removed |
| Demo-engine child process kept test processes alive | `stopAll()` shuts the demo engine; runner runs health tests before mutating tests |

Detected earlier phases' fixes are recorded in [verification.md](verification.md).

## 12. Limitations

- Academic prototype; priorities and all data are fictional and not clinically
  validated.
- Docker image/compose files are provided but not executed on the development
  machine (Docker not installed).
- CMake build path not executed (CMake not installed; g++ fallback verified).
- No real browser session/E2E automation; frontend was checked by static review
  and HTTP/API integration tests.
- Single backend process owns one in-memory engine; heaps rebuild from MySQL on
  restart, so there is no horizontal scaling of live heaps.
- No notification delivery (e-mail/SMS), no billing, no multi-hospital tenancy.

## 13. Future improvements

1. Horizontal scaling with one engine per node and cross-node reconciliation or
   sticky department ownership.
2. Browser E2E tests (Playwright) and visual regression for the UI.
3. CMake/CI build matrix (Windows MSVC/MinGW, Linux) and automated Docker build
   in CI.
4. Real-time notification channel for patients (SMS/WhatsApp) and staff push.
5. Append-only event log for queue changes for stronger audit/replay.
6. Configurable, validated priority protocol if ever used beyond teaching.

## 14. Conclusion

MediQueue meets its academic aim: it implements a custom C++ Max Heap with
correct tie-breaking, O(log n) updates and O(n) rebuilds, integrates it into a
real full-stack hospital workflow through a persistent protocol, keeps MySQL as
the durable source of truth with crash recovery and reconciliation, and proves
the behaviour with 46 C++ tests, 18 database tests and 69 API integration tests
plus concurrency, recovery, Socket.IO and benchmark evidence. All data is
fictional and the system is not for clinical use.

## 15. References

1. Cormen, Leiserson, Rivest, Stein - *Introduction to Algorithms* (heaps,
   Floyd's build-heap, priority queues).
2. MySQL 8.0 Reference Manual (InnoDB, locking reads, constraints).
3. Express 5, mysql2, Socket.IO, express-validator, helmet documentation.
4. nlohmann/json v3.11.3 (vendored, MIT licence).
5. Project documents: `architecture.md`, `database-design.md`, `api-contract.md`,
   `cpp-engine.md`, `verification.md`, `viva-questions.md`, `demo-script.md`.

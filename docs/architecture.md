# MediQueue - System Architecture

> **Academic prototype.** MediQueue is a college Data Structures and Algorithms
> project that demonstrates a priority queue in a hospital queueing scenario.
> All data is fictional. Priority levels are an academic demonstration and are
> **not** a validated clinical triage protocol. Do not use this software for
> real patient care.

This document describes the complete architecture of MediQueue. All phases are
implemented: database and seed, standalone C++17 scheduling engine (indexed Max
Heap per department, NDJSON commands, snapshots and traces), Node.js engine
client with crash recovery and reconciliation, authentication/bearer-token/RBAC
backend, queue and clinical workflow API, Socket.IO real-time layer, and the
multi-page Bootstrap 5 frontend (including the DSA visualiser and an isolated
demo-heap engine process for the Priority Queue Lab).

---

## 1. Architectural style

MediQueue uses a **modular, layered client-server architecture**:

- A **presentation layer** (HTML5, CSS3, Bootstrap 5, vanilla ES6+ JavaScript,
  Chart.js) runs in the browser and talks to the server only through the REST
  API and Socket.IO.
- A **Node.js / Express.js backend** owns orchestration: authentication,
  authorization, validation, business rules, persistence and real-time
  events.
- A **persistent C++17 engine** (`mediqueue_engine`) owns the priority queue:
  the indexed Max Heap per department. The backend starts it once with
  `child_process.spawn()` and talks to it over stdin/stdout with
  newline-delimited JSON (NDJSON).
- **MySQL 8** is the single source of persistent truth. The C++ heap is an
  in-memory operational scheduling index that is rebuilt from MySQL whenever
  the engine or the backend restarts.

```
+--------------------------------------------------------------------------+
| PRESENTATION (browser)                                                    |
| Login | Dashboard | Patients | Appointments | Live Queue | DSA Visualiser |
| Medical Records | Analytics (Chart.js) | Public Token Display             |
+----------------------+------------------------------+--------------------+
                       | REST (JSON over HTTPS/HTTP)  | Socket.IO (WSS/WS)
                       v                              v
+--------------------------------------------------------------------------+
| REST API LAYER (Express 5)                                                |
|  routes/  -> path + HTTP verb + middleware chain only                     |
|  middleware/  helmet, cors, rate-limit, bearer auth, rbac,               |
|               validators, errorHandler, notFound                          |
+-----------------------------------^--------------------------------------+
                                    |
+-----------------------------------+--------------------------------------+
| CONTROLLERS  (HTTP <-> service translation, no SQL, no business rules)   |
+-----------------------------------^--------------------------------------+
                                    |
+-----------------------------------+--------------------------------------+
| SERVICES  (business logic, state machines, transactions, engine calls,    |
|            audit, notifications, real-time publishing)                    |
|   auth | patient | doctor | department | appointment | visit | queue |    |
|   medicalRecord | analytics | notification | audit | engine client        |
+-------------+------------------------------------+------------------------+
              |                                    |
              v                                    v
+-------------------------------+   +----------------------------------------+
| REPOSITORIES (SQL only,       |   | ENGINE CLIENT (engine.service)         |
| prepared statements, row      |   | - one persistent child process         |
| locks, transactions)          |   | - NDJSON request/response with ids     |
|                               |   | - serialized queue (mutex)             |
|                               |   | - per-request timeout, crash recovery  |
|                               |   | - rebuild/reconcile from MySQL         |
+---------------+---------------+   +------------------+---------------------+
                |                                      | stdin/stdout NDJSON
                v                                      v
+-------------------------------+   +----------------------------------------+
| MySQL 8 (mediqueue_db)        |   | C++17 ENGINE (mediqueue_engine)        |
| InnoDB, utf8mb4, 3NF, 16      |   |  ProtocolHandler -> DepartmentQueue-   |
| tables + schema_migrations    |   |  Manager -> indexed MaxHeap per dept   |
| source of persistent truth    |   |  (Phase 2, implemented)                |
+-------------------------------+   +----------------------------------------+
```

### Dependency rule

Each layer may only call the layer directly below it:

| Layer | Folder | May call | Must never do |
|---|---|---|---|
| Routes | `backend/src/routes` | controllers, middleware | SQL, business logic |
| Middleware | `backend/src/middleware` | utils, validators | SQL, business logic |
| Controllers | `backend/src/controllers` | services | SQL, direct engine calls, business rules |
| Services | `backend/src/services` | repositories, engine client, utils, Socket.IO publisher | SQL strings, HTTP `req`/`res` objects |
| Repositories | `backend/src/repositories` | `config/database.js` | HTTP, business rules |
| Database config | `backend/src/config/database.js` | MySQL pool | business logic |
| Engine client | `backend/src/services/engine.service.js` | C++ subprocess | SQL |
| C++ engine | `cpp-engine/` | stdio only | MySQL access, HTTP access |
| Presentation | `frontend/` | REST API, Socket.IO | direct database or engine access |

This keeps responsibilities clear for the viva: a request travels
`route -> middleware -> controller -> service -> repository -> MySQL` and,
when scheduling is needed, `service -> engine client -> stdin/stdout -> C++ heap`.

---

## 2. Layer responsibilities

### 2.1 Presentation layer (`frontend/`, implemented)
- Multi-page responsive UI (`index.html` login, dashboard, queue, emergency,
  patients, appointments, doctors, records, dsa, analytics, settings,
  display.html public board) with shared shell/sidebar/theme (`js/ui.js`).
- Holds no business rules. Every value it shows comes from the REST API.
- Served by Express as static files together with local vendor assets under
  `/vendor/...` (Bootstrap, Bootstrap Icons, Chart.js) and the Socket.IO client.
- Strict CSP (self only): no inline scripts, no inline styles, no CDN.
- Never receives private patient details on the public token display.

### 2.2 REST API layer (`backend/src/routes`, `backend/src/app.js`)
- Maps HTTP verbs and paths to controllers.
- Global middleware order in `app.js`:
  1. `helmet` security headers (CSP, HSTS, no `x-powered-by`)
  2. restricted `cors` (only when `CORS_ORIGINS` is set; else same-origin only)
  3. `express.json` / `express.urlencoded` with a 100 kB limit
  4. API request logging (method, path, status, duration; no bodies)
  5. routers under `/api`
  6. `notFound` (404 JSON envelope)
  7. `errorHandler` (central error mapping)
- Bearer-token auth, rate limiting, RBAC and input validation middleware are
  mounted on the `/api` router.

### 2.3 Controllers (`backend/src/controllers`)
- Translate HTTP to service calls and service results to the JSON envelope.
- Call `next(err)` for the central error handler. They do not format errors
  themselves.

### 2.4 Middleware (`backend/src/middleware`)
| File | Status | Responsibility |
|---|---|---|
| `errorHandler.js` | Phase 1 | Maps `ApiError` and MySQL error codes to safe JSON errors; logs 5xx with context; never leaks SQL or stacks to clients |
| `notFound.js` | Phase 1 | 404 JSON envelope for unmatched routes |
| `auth.js` | Phase 3 | `requireAuth`, `requireRole(...roles)`, `requireClinicalStaff` |
| `validate.js` | Phase 3 | Runs `express-validator` chains and returns 400 with field details |
| `rateLimit.js` | Phase 3 | Rate limits for login and public endpoints |

Bearer-token issue/validation lives in `services/auth-token.service.js`, with
hashed-token persistence in `repositories/auth-token.repo.js`.

### 2.5 Services (`backend/src/services`)
- Own business rules: valid state transitions, duplicate prevention, priority
  policy (only `DOCTOR`/`NURSE` may set a priority; reason mandatory),
  transaction boundaries, engine synchronisation, audit entries, notifications
  and Socket.IO events.
- Publish real-time events only **after** the database commit and engine
  synchronisation succeed.

### 2.6 Repositories (`backend/src/repositories`)
- The only place with SQL. All statements use prepared parameters
  (`pool.execute` / `connection.execute`).
- Use `SELECT ... FOR UPDATE` row locks where the service needs serialisation.
- Repository functions accept an optional `connection` so services can group
  them inside `withTransaction()`.

### 2.7 C++ scheduling engine (`cpp-engine/`) - implemented in Phase 2
- `PatientQueueEntry` - queue entry model (queue entry ID, patient ID, visit
  ID, token number, department ID, priority level, arrival sequence) and the
  single comparator. No sensitive patient details are stored in the engine.
- `MaxHeap` - custom indexed binary Max Heap (`std::vector` storage, no
  `std::priority_queue`, `std::make_heap`, `std::push_heap`, `std::pop_heap`)
  with `std::unordered_map<std::string, std::size_t>` from queue entry ID to
  heap index, kept in sync by `swapNodes()`.
- Ordering: higher `priorityLevel` first; equal priority -> lower
  `arrivalSequence` first (FIFO); final tie-break -> lexicographically smaller
  `queueEntryId`. Priorities: 5 Critical, 4 High, 3 Moderate, 2 Low,
  1 Routine. The engine never assigns urgency itself.
- Operations: `insert`, `extractMax`, `peek`, `updatePriority` (increase and
  decrease), `removeById` (root, middle or leaf), `heapifyUp`, `heapifyDown`,
  `swapNodes`, `buildHeap` (Floyd, O(n)), `contains`, `isEmpty`, `size`,
  `clear`, `getHeapArray`, non-destructive `getOrderedQueue` (on a copy).
- `DepartmentQueueManager` - one independent `MaxHeap` per department ID
  (`std::map<int, MaxHeap>`): the six seeded departments plus any new positive
  department ID; rebuild, reset and stats.
- `ProtocolHandler` - NDJSON command loop using nlohmann/json v3.11.3
  (vendored header). Every request has `id`, `command`, `payload`; every
  response has `id`, `success`, and `result` or `error{code,message}`.
- `main.cpp` - persistent stdin/stdout loop; diagnostics only on stderr;
  binary stdio mode on Windows so lines end with `\n`; flush after each line.
- Full reference (algorithms, complexity, protocol, examples):
  [cpp-engine.md](cpp-engine.md).

### 2.8 MySQL database layer (`database/`, `backend/src/config/database.js`)
- 17 application tables (16 domain tables + `auth_tokens`) +
  `schema_migrations`, InnoDB, utf8mb4.
- Pool from `mysql2/promise` with keep-alive, connection limit, connect
  timeout, prepared-statement helper `query()`, `withTransaction()` and
  graceful `closePool()`.
- See [database-design.md](database-design.md) for the full data model.

---

## 3. C++ engine process: lifecycle and protocol

### 3.1 Why a persistent process
Starting a new C++ program for every patient request would add process-start
latency and would lose the in-memory heap on every call. The backend therefore
spawns the engine **once** at startup, keeps it alive, and reuses it for every
queue operation. When it crashes, the backend restarts it and rebuilds all
department heaps from MySQL.

### 3.2 NDJSON protocol (newline-delimited JSON)

Every request is one JSON object on one line of stdin (protocol version 2):

```json
{"id": "7f3a-12", "command": "peek", "payload": {"departmentId": 1}}
```

Every response is one JSON object on one line of stdout with the same `id`:

```json
{"id":"7f3a-12","result":{"departmentId":1,"entry":{"arrivalSequence":52,"departmentId":1,"patientId":6,"priorityLevel":5,"priorityName":"Critical","queueEntryId":"CARD-20261228-006","tokenNumber":6,"visitId":16},"heapSize":6},"success":true}
```

Error response:

```json
{"error":{"code":"QUEUE_EMPTY","message":"Department 77 has no waiting entries."},"id":"7f3a-12","success":false}
```

Rules:
- `id` is generated by the engine client (monotonic counter or UUID) and is
  echoed unchanged. It must be a non-empty string or an integer.
- `command` is required; `payload` is an optional object (default `{}`).
- Unknown or malformed input never kills the engine; it returns a structured
  error (`UNKNOWN_COMMAND`, `INVALID_REQUEST`, `INVALID_JSON`, ...).
- Blank lines are ignored (no response).
- stdout carries protocol lines only, flushed after every response. Logs go to
  stderr.
- The engine processes commands strictly in arrival order (single-threaded
  loop), which makes heap state deterministic.

#### Commands (implemented in Phase 2)

| Command | Payload | `result` on success |
|---|---|---|
| `health` | none | `{status, engine, version, protocolVersion:2, cppStandard:"C++17", uptimeMs, departments:[{departmentId,size}], totalEntries, heapValid, commands:[...]}` |
| `insert` | `{departmentId, ...entry}` or `{departmentId, entry:{...}}` | `{departmentId, entry, position, heapSize, movedUp, trace}` |
| `peek` | `{departmentId}` | `{departmentId, entry, heapSize}` or `QUEUE_EMPTY` |
| `extract` | `{departmentId}` | `{departmentId, entry, heapSize, trace}` or `QUEUE_EMPTY` |
| `update_priority` | `{departmentId, queueEntryId, priorityLevel}` | `{departmentId, entry, previousPriority, movedUp, previousPosition, position, heapSize, trace}` |
| `remove` | `{departmentId, queueEntryId}` | `{departmentId, removed, heapSize, trace}` or `ENTRY_NOT_FOUND` |
| `contains` | `{departmentId, queueEntryId}` | `{departmentId, queueEntryId, contains, position}` |
| `list_ordered` | `{departmentId}` | `{departmentId, size, ordered:[entry...]}` (non-destructive, O(n log n)) |
| `heap_snapshot` | `{departmentId}` | `{departmentId, size, valid, array:[id...], nodes:[{index, queueEntryId, patientId, visitId, tokenNumber, priorityLevel, priorityName, arrivalSequence, parentIndex, leftChildIndex, rightChildIndex, parentId, leftChildId, rightChildId}], indexMap}` |
| `rebuild` | `{departmentId, entries:[entry...]}` | `{departmentId, heapSize, trace}` (O(n) Floyd buildHeap) |
| `reset` | `{departmentId}` or `{all:true}` | `{cleared, departments:[{departmentId,size}]}` |
| `stats` | none | `{totalEntries, departmentCount, heapValid, departments:[{departmentId, size, valid, top}]}` |
| `shutdown` | none | `{shuttingDown:true}`, then the process exits with code 0 |

Entry object: `queueEntryId`, `patientId`, `visitId`, `tokenNumber`,
`priorityLevel` (1..5), `arrivalSequence`, optional `departmentId` (inherited
from the payload when omitted; must match when present). Error codes:
`INVALID_JSON`, `INVALID_REQUEST`, `UNKNOWN_COMMAND`, `VALIDATION_ERROR`,
`INVALID_PRIORITY`, `INVALID_DEPARTMENT`, `DEPARTMENT_MISMATCH`,
`DUPLICATE_ENTRY`, `ENTRY_NOT_FOUND`, `QUEUE_EMPTY`, `INTERNAL_ERROR`.
Mutation commands return a bounded `trace` (max 256 steps, `truncated` flag)
with `compare`, `swap`, `heapify_up`, `heapify_down`, `insert`, `extract`,
`move_last`, `update_priority`, `build_start`, `build_done` steps for the DSA
visualisation page. Full details: [cpp-engine.md](cpp-engine.md).

### 3.3 Node.js engine client (`backend/src/services/engine.service.js`, implemented)

Responsibilities:
1. **Spawn once** with `child_process.spawn(enginePath)`; pipe stdin/stdout.
2. **Line framing**: buffer stdout chunks, split on `\n`, strip `\r`, parse
   JSON. Non-JSON or orphan lines are logged and dropped.
3. **Correlation**: a `Map<id, {resolve, reject, timer}>`; each response
   resolves the matching pending promise.
4. **Timeout**: each request has `ENGINE_REQUEST_TIMEOUT_MS` (default 10 s).
   On timeout the request rejects with `ENGINE_TIMEOUT` and the client treats
   the engine as unhealthy.
5. **Serialisation**: all commands go through one promise queue (mutex) so a
   request/response pair is never interleaved with another. Combined with a
   per-department mutex in the queue service, conflicting queue mutations are
   executed one at a time.
6. **Crash recovery**: on unexpected exit, all pending requests are rejected
   with `ENGINE_UNAVAILABLE`, a restart is attempted with bounded retries
   (`ENGINE_MAX_RESTARTS`, short backoff), and after a successful `health`
   check the service calls `reconcileAllQueues()`.
7. **Reconciliation**: `reconcileAllQueues()` reads every active
   (`WAITING`) queue entry from MySQL grouped by department and sends one
   `rebuild` command per department, then verifies the engine's `stats` against
   the database counts. Running this on backend startup or after an engine
   restart restores the exact scheduling state, including FIFO order, because
   `arrival_sequence` is persisted in MySQL.
8. **Demo engine**: the Priority Queue Lab uses a second, separate
   `CppEngineService` instance (`demoEngine` in `demo-heap.service.js`) with
   `publishStatus: false` and no reconciler. It executes real engine commands
   on its own process and never affects live department heaps.

### 3.4 Consistency model for queue commands (Phase 2)

MySQL is authoritative. A typical mutation:

1. Acquire the per-department mutex in Node.js.
2. Open a MySQL transaction (`withTransaction`, `READ COMMITTED`).
3. Lock the needed rows: `departments` row (token allocation) and/or the
   `queue_entries` row (`SELECT ... FOR UPDATE`).
4. Validate the state transition and insert/update rows + priority history +
   audit log; `COMMIT`.
5. Apply the matching engine command (`insert`, `extract`, `remove`,
   `update_priority` or `rebuild`).
6. If step 5 fails, run `reconcileDepartment(deptId)` (`rebuild` from the DB's
   `WAITING` rows) before returning. If reconciliation also fails, return 503;
   the DB truth is never lost.
7. Publish Socket.IO events and release the mutex.

Because only one holder at a time can be inside steps 2-6 for a department, two
concurrent "call next" requests can never both receive the same patient; the
second one sees the next heap top (or `QUEUE_EMPTY`).

---

## 4. Data flow diagram

```
 Browser                Express API                 MySQL 8                 C++ Engine
    |                       |                         |                        |
    |-- POST /api/queue/call-next -->|                 |                        |
    |                       |-- requireAuth + RBAC -->|                        |
    |                       |-- validate body         |                        |
    |                       |-- lock dept mutex       |                        |
    |                       |-- BEGIN + lock rows --->|                        |
    |                       |   peek next token ------------------------------>|
    |                       |<--------------------- {tokenId, priority, seq} --|
    |                       |-- UPDATE status=CALLED, called_time, doctor ---->|
    |                       |-- INSERT audit_logs ---------------------------->|
    |                       |-- COMMIT --------------->|                        |
    |                       |   extract(dept) -------------------------------->|
    |                       |<----------------------- {entry, heapSize} -------|
    |                       |   (on engine error -> reconcile via rebuild)     |
    |                       |-- emit queue:updated (Socket.IO room)            |
    |<-- 200 {token, patient, room, ...} --|           |                        |
```

Startup / recovery flow:

```
backend start -> spawn engine -> health (retry with backoff) -> SELECT WAITING
queue entries grouped by department -> engine rebuild per department ->
compare engine stats with DB counts -> ready
```

---

## 5. Sequence diagrams (Mermaid)

### 5.1 Patient check-in and token generation (planned, Phase 4)

```mermaid
sequenceDiagram
    actor R as Receptionist
    participant UI as Browser UI
    participant API as Express API
    participant SVC as QueueService
    participant DB as MySQL
    participant ENG as C++ Engine
    R->>UI: Select patient / appointment, click Check-in
    UI->>API: POST /api/queue/check-in {visitId, departmentId}
    API->>API: requireAuth, requireRole(RECEPTIONIST, DOCTOR, NURSE), validate
    API->>SVC: checkIn()
    SVC->>DB: BEGIN
    SVC->>DB: SELECT department FOR UPDATE
    SVC->>DB: SELECT MAX(token_number)+1 (dept, today)
    SVC->>DB: UPDATE sequence_counters (arrival_sequence + 1)
    SVC->>DB: INSERT queue_entries (WAITING, priority 1 default)
    SVC->>DB: INSERT priority_change_history (initial assignment)
    SVC->>DB: INSERT audit_logs, notifications
    SVC->>DB: COMMIT
    SVC->>ENG: insert {departmentId, queueEntryId, priorityLevel, arrivalSequence, ...}
    ENG-->>SVC: {heapSize, entry, position, trace}
    SVC->>UI: emit queue:updated (department room)
    API-->>UI: 201 {tokenId, tokenNumber, status:"WAITING", ...}
    UI-->>R: Show digital token
```

### 5.2 Call-next-patient with transactional safety (planned, Phase 4)

```mermaid
sequenceDiagram
    actor D as Doctor
    participant UI as Browser UI
    participant SVC as QueueService
    participant ENG as C++ Engine
    participant DB as MySQL
    D->>UI: Click "Call next patient"
    UI->>SVC: POST /api/queue/departments/:id/call-next
    SVC->>SVC: acquire department mutex
    SVC->>ENG: peek {departmentId}
    ENG-->>SVC: top waiting entry (priority 5, lowest arrival sequence on ties)
    SVC->>DB: BEGIN; SELECT queue_entries WHERE id=? FOR UPDATE
    SVC->>DB: verify status=WAITING; UPDATE status=CALLED, called_time=NOW(), assigned_doctor_id=?
    SVC->>DB: INSERT audit_logs, notifications; COMMIT
    SVC->>ENG: extract {departmentId}
    alt engine returns the same token
        ENG-->>SVC: {entry: token, heapSize}
    else engine error or mismatch
        SVC->>DB: SELECT WAITING entries for department
        SVC->>ENG: rebuild {departmentId, entries}
        ENG-->>SVC: {heapSize, trace}
    end
    SVC->>UI: emit queue:called, queue:updated
    SVC-->>UI: 200 {entry}
    SVC->>SVC: release department mutex
```

### 5.3 Priority escalation by clinical staff (planned, Phase 4)

```mermaid
sequenceDiagram
    actor N as Doctor / Nurse
    participant API as Express API
    participant QS as QueueService
    participant DB as MySQL
    participant ENG as C++ Engine
    N->>API: PATCH /api/queue/entries/:id/priority {priorityLevel, reason}
    API->>API: requireAuth, requireRole(DOCTOR, NURSE), validate reason >= 5 chars
    API->>QS: updatePriority()
    QS->>DB: BEGIN; SELECT queue entry FOR UPDATE
    QS->>DB: validate active status; UPDATE priority_level, priority_reason, priority_set_by
    QS->>DB: INSERT priority_change_history (ESCALATION / DE-ESCALATION, reason, changed_by)
    QS->>DB: INSERT audit_logs, notifications (Critical -> doctors in department)
    QS->>DB: COMMIT
    QS->>ENG: update_priority {departmentId, queueEntryId, priorityLevel}
    ENG-->>QS: {entry, previousPriority, movedUp:true, position, trace}
    QS->>API: emit queue:updated, queue:priority-changed
    API-->>N: 200 {entry, previousPriority}
```

### 5.4 Engine crash, automatic recovery and heap reconciliation (engine commands ready; Node.js client planned for Phase 3/4)

```mermaid
sequenceDiagram
    participant LC as EngineClient
    participant ENG as C++ Engine
    participant DB as MySQL
    participant S as Socket.IO
    Note over ENG: unexpected crash / timeout
    ENG--xLC: process exit (non-zero or signal)
    LC->>LC: reject pending requests (ENGINE_UNAVAILABLE)
    LC->>ENG: spawn new process (bounded retries, backoff)
    LC->>ENG: health
    ENG-->>LC: {status:"ok", heapValid:true}
    LC->>S: emit engine:status {state:"recovering"}
    LC->>DB: SELECT queue_entries WHERE status='WAITING' ORDER BY department_id, arrival_sequence
    DB-->>LC: active entries
    loop each department
        LC->>ENG: rebuild {departmentId, entries}
        ENG-->>LC: {heapSize, trace}
    end
    LC->>ENG: stats
    ENG-->>LC: heap sizes
    LC->>LC: compare with DB counts (mismatch -> log + rebuild again)
    LC->>S: emit engine:status {state:"ready"}
```

---

## 6. Use case diagram

```mermaid
flowchart LR
    subgraph Actors
        A((Administrator))
        R((Receptionist))
        D((Doctor))
        N((Nurse / clinical staff))
        P((Public display viewer))
    end
    subgraph MediQueue["MediQueue system"]
        UC1[Login / logout]
        UC2[Manage staff users and settings]
        UC3[View audit logs]
        UC4[Register patient and view profile]
        UC5[Book / reschedule / cancel appointment]
        UC6[Check-in and generate digital token]
        UC7[View departmental priority queue]
        UC8[Assign or escalate priority with reason]
        UC9[Call next patient]
        UC10[Start / complete consultation]
        UC11[Transfer patient between departments]
        UC12[Add and view medical records]
        UC13[View analytics and export CSV reports]
        UC14[View public live token display]
        UC15[View visit history]
        UC16[View DSA heap visualisation]
    end
    A --> UC1
    A --> UC2
    A --> UC3
    A --> UC13
    R --> UC1
    R --> UC4
    R --> UC5
    R --> UC6
    R --> UC7
    R --> UC15
    D --> UC1
    D --> UC7
    D --> UC8
    D --> UC9
    D --> UC10
    D --> UC11
    D --> UC12
    D --> UC16
    N --> UC1
    N --> UC7
    N --> UC8
    N --> UC11
    N --> UC12
    P --> UC14
    UC8 -.->|"only DOCTOR / NURSE; reason required"| D
    UC10 -.->|"consultation"| D
```

Role summary:

| Role | Main capabilities |
|---|---|
| `ADMIN` | Staff accounts, departments, settings, audit logs, analytics, reports. Cannot set clinical priorities and cannot read clinical note content. |
| `RECEPTIONIST` | Patient registration, appointments, check-in and token generation, queue view, visit history. Cannot set priorities or read clinical records. |
| `DOCTOR` | Queue view, priority assign/escalate/de-escalate with reason, call next patient, start/complete consultation, transfer, medical records for own department, DSA visualiser. |
| `NURSE` | Same clinical queue actions as doctors (priority with reason, transfer, call next) and record access, under the same audit rules. |
| Public | Read-only live token display: token number, department, priority label, status. No names, IDs, phone numbers or clinical details. |

---

## 7. Runtime topology and configuration

| Process | Started by | Port / channel | Notes |
|---|---|---|---|
| MySQL 8 | Windows service `MySQL80` (or MSYS2 service) | `127.0.0.1:3306` | Database `mediqueue_db` |
| Express API | `npm start` (`backend/src/server.js`) | `127.0.0.1:3000` (`HOST`, `PORT`) | `/api/*`, static frontend, vendor assets, Socket.IO |
| C++ engine (live) | spawned by the API process | stdin/stdout pipes | `ENGINE_PATH`, one persistent instance per backend process, reconciled from MySQL |
| C++ engine (demo lab) | spawned lazily by `demo-heap.service.js` | stdin/stdout pipes | separate persistent instance, real commands only, never touches live heaps |
| Browser | user | - | static frontend + local Socket.IO client |

Environment variables live in the project-root `.env` (see `.env.example`).
No credential is hardcoded in source code.

Security controls (complete set, implemented progressively):

| Control | Phase |
|---|---|
| Helmet, restricted CORS, JSON size limit, central error handler | Phase 1 (done) |
| Prepared statements, CHECK/UNIQUE/FK constraints, no secrets in code | Phase 1 (done) |
| bcrypt password hashing (seed + login) | Phase 1 (seed done) / Phase 3 (login) |
| Revocable opaque bearer tokens, SHA-256 digest stored in MySQL, idle expiry | Phase 3 |
| Credentialless HTTP requests; staff Socket.IO auth uses the bearer token | Phase 3 |
| Express `Cache-Control: no-store`; static ETag/Last-Modified validators disabled | Phase 5 |
| Role-based access control + record-level restrictions | Phase 3 |
| Login and public-endpoint rate limiting | Phase 3 |
| Input validation (`express-validator`), output escaping, CSV formula-injection guard | Phase 3/6 |

---

## 8. Repository structure (target)

```
HMS/
├── .env.example              # environment template (copy to .env)
├── .gitignore
├── package.json              # root scripts (db:*, engine:*, test:*, start)
├── README.md
├── backend/
│   ├── package.json
│   ├── src/
│   │   ├── app.js            # Express app factory
│   │   ├── server.js         # HTTP server + graceful shutdown
│   │   ├── config/           # env.js, database.js
│   │   ├── controllers/      # HTTP adapters
│   │   ├── middleware/       # auth, validate, rateLimit, errorHandler, notFound
│   │   ├── repositories/     # SQL only
│   │   ├── routes/           # route definitions
│   │   ├── services/         # business logic + engine client
│   │   ├── validators/       # express-validator chains
│   │   └── utils/            # ApiError, response, logger, csv, ...
│   └── tests/                # API tests (node:test + supertest)
├── cpp-engine/
│   ├── CMakeLists.txt
│   ├── include/mediqueue/    # headers (core/, models/, heap/, queue/, protocol/)
│   ├── src/                  # main.cpp + implementations
│   ├── third_party/nlohmann/json.hpp  # vendored nlohmann/json v3.11.3 (MIT)
│   └── tests/                # C++ unit, randomized, scenario and protocol tests (CTest)
│       (test_framework.h, test_main.cpp, test_max_heap.cpp, test_department_manager.cpp,
│        test_protocol.cpp, test_randomized.cpp, test_scenarios.cpp)
├── database/
│   ├── schema.sql            # canonical fresh-install schema
│   ├── seed.sql              # exported demo data (bcrypt hashes only)
│   ├── migrations/           # 001..003 SQL migrations (tracked in schema_migrations)
│   └── scripts/              # init.js, migrate.js, seed.js, export-seed.js, lib.js
├── docs/
│   ├── architecture.md       # this file
│   ├── database-design.md    # ER diagram, data dictionary, indexing, consistency
│   ├── api-contract.md       # REST API contract + engine protocol
│   ├── cpp-engine.md         # scheduling engine: algorithms, complexity, protocol, build
│   └── verification.md       # Phase 1 and Phase 2 test evidence and limitations
├── frontend/                 # presentation layer (Phase 3/4)
├── scripts/                  # build-engine.js, setup.ps1, setup.sh
└── tests/
    ├── db/                   # schema, constraint, seed, FIFO and concurrency tests
    └── engine/               # C++ subprocess protocol test
```

---

## 9. Development roadmap

| Phase | Scope | Status |
|---|---|---|
| 1 | Requirements, architecture, folder structure, MySQL schema, migrations, seed, connection pool, health checks, engine protocol loop, docs, DB tests | **Complete** |
| 2 | Standalone C++17 engine: indexed Max Heap, `DepartmentQueueManager` (per-department heaps), `ProtocolHandler` (health, insert, peek, extract, update_priority, remove, contains, list_ordered, heap_snapshot, rebuild, reset, stats, shutdown), heap snapshots + bounded traces, C++ unit/randomized/scenario tests, Node subprocess test, `docs/cpp-engine.md` | **Complete (C++ engine)**; Node.js engine client (persistent process, IDs, timeouts, auto-restart, reconcile) moves to Phase 3/4 |
| 3 | Authentication, bearer tokens, RBAC, users, patients, departments, doctors, schedules, appointments (booking/cancel/reschedule/check-in), validation, audit logs | **Complete** |
| 4 | Queue services and REST endpoints (check-in, tokens, call next, start/complete, priority, requeue, transfer, cancel, history), live Socket.IO rooms, public token display, DSA endpoints, demo heap lab | **Complete** |
| 5 | Frontend: login, role dashboards, queue board, DSA visualiser (tree, array, traces), patients, appointments, records, analytics (Chart.js), CSV export, settings; hardening (CSP, rate limits, CSV guard); integration tests (auth, RBAC, concurrency, engine crash recovery, Socket.IO); Docker files; benchmark; full documentation | **Complete (academic prototype; Docker and CMake paths not executed on the development machine, no browser E2E automation)** |

### Reset / Demo scenario (final system)

1. Seed data places a **Routine** patient at `09:20` in Cardiology after several
   lower-priority patients.
2. A nurse escalates that token to **Critical (5)** with a reason. The heap
   moves it to the top (O(log n)); history records the change.
3. Calling next returns the Critical patient first.
4. Two **Routine (1)** patients keep FIFO order: the earlier
   `arrival_sequence` is served first, also after an engine or backend restart
   because heaps are rebuilt from MySQL.

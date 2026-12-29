# MediQueue - Hospital Management System Using Priority Queue in C++

> **ACADEMIC PROTOTYPE - FICTIONAL DATA ONLY.**
> MediQueue is a college Data Structures and Algorithms project. It shows how a
> custom Max Heap written in C++ can schedule hospital patients by priority.
> The five priority levels (Critical 5 ... Routine 1) are an **academic
> demonstration**, not a validated clinical triage protocol. Priority is never
> derived from symptoms, age, gender or disability; authorised clinical staff
> set it with a recorded reason. This software is **not** production-ready
> clinical software and must not be used for real patient care without
> independent clinical validation, security assessment, privacy compliance and
> operational testing.

## Status: all phases complete (academic prototype)

| Phase | Scope | Status |
|---|---|---|
| 1 | Architecture, schema, migrations, seed, connection pool, health API, engine protocol loop | Done |
| 2 | Standalone C++17 engine: custom indexed Max Heap, department manager, NDJSON protocol, snapshots + traces, 46 C++ test cases | Done |
| 3 | Auth (bcrypt, revocable MySQL-backed bearer tokens, RBAC), users, patients, departments, doctors, schedules, appointments, audit logs, Node engine client with crash recovery | Done |
| 4 | Queue services + REST API (check-in, call next, start/complete, priority, requeue, transfer, cancel, history), Socket.IO, public token display, DSA endpoints, demo heap lab | Done |
| 5 | Frontend (Bootstrap 5, Chart.js, local vendor assets), hardening, automated tests, Docker files, benchmark, documentation | Done |

## Technology stack

| Area | Technology |
|---|---|
| Frontend | HTML5, CSS3, Bootstrap 5, vanilla JavaScript (ES6+), Chart.js, socket.io-client (all served locally, no CDN) |
| Backend | Node.js (>= 20), Express 5, mysql2/promise, helmet, cors, express-rate-limit, express-validator, bcryptjs, socket.io |
| Scheduling engine | C++17, custom indexed Max Heap (`std::vector` + `std::unordered_map`; no `std::priority_queue` / `make_heap` / `push_heap` / `pop_heap`), nlohmann/json v3.11.3 (vendored single header, MIT), persistent subprocess over NDJSON stdio |
| Database | MySQL 8.0, InnoDB, utf8mb4, 17 application tables in 3NF (16 earlier tables + `auth_tokens`) |
| Tooling | npm scripts, CMake or g++ fallback, Node built-in test runner + supertest, Socket.IO client tests, Docker (files provided, not run here) |

## Repository structure

```
HMS/
├── .env.example                 # copy to .env and fill in real values
├── .gitignore / .dockerignore
├── Dockerfile / docker-compose.yml
├── package.json                 # root scripts: db:*, engine:*, test:*, start, engine:bench
├── README.md
├── backend/
│   ├── package.json
│   ├── src/
│   │   ├── app.js               # Express app factory (helmet CSP, no-store responses, static frontend, vendor assets)
│   │   ├── server.js            # HTTP server + Socket.IO + startup engine + graceful shutdown
│   │   ├── config/              # env.js, database.js (pool, withTransaction)
│   │   ├── controllers/         # HTTP adapters
│   │   ├── middleware/          # auth, validate, rateLimit, errorHandler, notFound
│   │   ├── realtime/socket.js   # Socket.IO rooms + bearer-token handshake auth
│   │   ├── repositories/        # SQL only, including hashed auth tokens
│   │   ├── routes/              # route definitions
│   │   ├── services/            # business logic, auth-token.service.js, C++ engine client
│   │   ├── validators/          # express-validator chains
│   │   └── utils/               # ApiError, response, logger, mappers, csv, pagination
│   └── tests/
│       ├── run-api-tests.js     # prepares mediqueue_test DB, runs health then API files sequentially
│       ├── health.test.js
│       └── api/                 # 01-auth ... 10-concurrency + helpers.js
├── cpp-engine/
│   ├── CMakeLists.txt
│   ├── include/mediqueue/       # core, models, heap, queue, protocol
│   ├── src/                     # main.cpp + models/, heap/, queue/, protocol/
│   ├── third_party/nlohmann/json.hpp
│   └── tests/                   # 46 C++ test cases (CTest)
├── database/
│   ├── schema.sql               # canonical complete schema (17 tables, re-runnable)
│   ├── seed.sql                 # exported demo rows (bcrypt hashes only)
│   ├── migrations/              # 001..004 SQL migrations
│   └── scripts/                 # init.js, migrate.js, seed.js, export-seed.js, lib.js
├── docs/
│   ├── architecture.md          # layers, diagrams, engine lifecycle, data flow, roadmap
│   ├── database-design.md       # ER diagram, data dictionary, indexing, consistency
│   ├── api-contract.md          # REST + Socket.IO + engine protocol reference
│   ├── cpp-engine.md            # heap algorithms, comparator, complexity, NDJSON protocol
│   ├── verification.md          # test evidence for Phases 1-5, defects fixed, limits
│   ├── project-report.md        # full academic project report
│   ├── viva-questions.md        # 35 viva questions with answers
│   ├── demo-script.md           # step-by-step demonstration script
│   └── benchmark-results.json   # real engine benchmark output (npm run engine:bench)
├── frontend/
│   ├── README.md
│   ├── index.html               # login
│   ├── dashboard.html, queue.html, emergency.html, patients.html, appointments.html,
│   │   doctors.html, records.html, dsa.html, analytics.html, settings.html, display.html
│   ├── css/app.css
│   └── js/  (api.js, ui.js, theme-init.js, login.js, dashboard.js, queue.js, emergency.js,
│             patients.js, appointments.js, doctors.js, records.js, dsa.js, analytics.js,
│             settings.js, display.js)
├── scripts/  (build-engine.js, benchmark-engine.js, setup.ps1, setup.sh)
└── tests/
    ├── db/                      # 18 database tests
    └── engine/                  # persistent NDJSON subprocess test
```

## Prerequisites (Windows 10/11, verified machine)

1. **Node.js 20 or newer** (verified with v26.15.1, npm 11).
2. **MySQL Server 8.0** running as a Windows service (verified with 8.0.46).
3. **A C++17 compiler**: MSYS2 MinGW-w64 (verified with g++ 16.2) or MinGW-w64;
   optionally CMake 3.16+.
4. **Docker Desktop** is optional (see Docker section; not tested here).

## Setup (PowerShell, from the project folder)

```powershell
Copy-Item .env.example .env
notepad .env                 # set DB_PASSWORD
npm install                  # root + backend workspace packages
npm run engine:build         # builds mediqueue_engine.exe + runs 46 C++ test cases
npm run db:reset             # creates DB, migrations 001-005, fictional demo seed
npm start                    # http://127.0.0.1:3000
```

## Remove the demo data before a real deployment

The seeded database contains fictional staff, patients and queue entries. To
keep the schema but clear that demo set:

```bash
npm run db:clear-demo
```

This removes the demo workflow rows created by `db:seed` (today's queue,
visits, appointments and recent historical rows), the seed-only notifications
and audit marker, and the demo `demo_mode` setting, while keeping the schema,
migrations and any data created after the seed. To wipe and reseed from
scratch, use `npm run db:reset`.

Open <http://127.0.0.1:3000> for the login page and
<http://127.0.0.1:3000/display.html> for the public token display.
Health checks: `/api/health`, `/api/health/db`, `/api/health/engine`.

One-command helper: `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\setup.ps1`
(or `bash scripts/setup.sh` in Git Bash).

## Demo accounts and sample data

The seeded database contains **fictional** staff accounts, patients and queue
entries. They exist so the application can be demonstrated and tested. They are
not the system's real users.

By default, the login page no longer lists the demo accounts. If you need the
demo e-mail addresses for a classroom run, start the seed with
`SHOW_SEED_DEMO_ACCOUNTS=1`; the e-mail addresses are always stored in the
`users` table and can be inspected through the **Settings &amp; audit** page or
MySQL Workbench.

The demo password is controlled by `SEED_DEMO_PASSWORD` in `.env`; only bcrypt
hashes are stored.

## npm scripts

| Command | What it does |
|---|---|
| `npm run db:init` | run `database/schema.sql` (drops and recreates the 17 tables) |
| `npm run db:migrate` | apply `database/migrations/*.sql`, track in `schema_migrations` |
| `npm run db:seed` | clear and insert fictional demo data (bcrypt hashes) |
| `npm run db:reset` | init + migrate + seed |
| `npm run db:export-seed` | export current demo rows to `database/seed.sql` |
| `npm run db:verify` | 18 database tests (`tests/db`) |
| `npm run engine:build` | build C++ engine + tests and run the 46 C++ test cases |
| `npm run engine:test` | Node test: drives one persistent engine process over NDJSON |
| `npm run engine:bench` | benchmark the real engine at 100 / 1000 / 10000 entries, writes `docs/benchmark-results.json` |
| `npm run test:api` | prepares `mediqueue_test` DB, starts real engine + Socket.IO, runs 7 health + 62 API tests |
| `npm test` | database + engine Node tests |
| `npm start` | start the API + frontend server (spawns the C++ engine) |
| `npm run dev` | start with `node --watch` |

## Test results on this machine (Phase 5 run)

| Check | Result |
|---|---|
| `npm run engine:build` (46 C++ test cases, CMake absent → g++ fallback) | 46 passed, 0 failed (55,717 checks) |
| `npm run engine:test` (Node persistent NDJSON session) | 1 passed, 0 failed |
| `npm run db:verify` | 18 passed, 0 failed |
| `npm run test:api` (health 7 + API 01–10 = 62) | 69 passed, 0 failed |
| `npm run engine:bench` | see table below |

Benchmark (`npm run engine:bench`, real `mediqueue_engine.exe`, NDJSON round trip, one request at a time):

| n | insert ms/op | update_priority ms/op | list_ordered total ms | remove ms/op | rebuild ms/op | extract ms/op |
|---|---|---|---|---|---|---|
| 100 | 0.140 | 0.112 | 1.007 | 0.073 | 0.026 | 0.094 |
| 1,000 | 0.068 | 0.074 | 14.943 | 0.065 | 0.006 | 0.144 |
| 10,000 | 0.072 | 0.078 | 218.232 | 0.091 | 0.007 | 0.208 |

These are wall-clock times on the development laptop including stdio/JSON
overhead (the n=100 run includes engine warm-up). They show the expected
pattern: single operations stay nearly flat (O(log n)), rebuild is O(n), and
`list_ordered` grows faster because it copies and extracts the whole heap
(O(n log n)). They are not a theoretical complexity proof.

## Docker (files provided, NOT run on this machine)

Docker is not installed on the verification machine, so the image and compose
stack were **not** executed. The files are:

- `Dockerfile`: stage 1 builds the Linux C++ engine with `g++`; stage 2 installs
  runtime npm dependencies, copies backend/frontend/database, runs
  init + migrate + seed and then the server.
- `docker-compose.yml`: MySQL 8.0 with a persistent volume and healthcheck,
  plus the app container on `127.0.0.1:3000`.
- `.dockerignore`.

Commands to try on a machine with Docker:

```bash
docker compose up --build
# open http://127.0.0.1:3000
```

## Frontend pages

`index.html` (login), `dashboard.html`, `queue.html` (live department queue,
call next, priority changes with reason, transfer, cancel, history),
`emergency.html`, `patients.html`, `appointments.html`, `doctors.html`,
`records.html` (clinical staff only), `dsa.html` (live heap tree/array/traces
plus the isolated Priority Queue Lab driven by a second real C++ engine
process), `analytics.html` (Chart.js + CSV export), `settings.html` (admin),
`display.html` (public token display with Socket.IO updates).

CSP is strict `'self'` only: no inline scripts, no inline styles, no CDN.
Bootstrap, Bootstrap Icons and Chart.js are served from local `node_modules`
under `/vendor/...`; Socket.IO client is served at `/socket.io/socket.io.js`.
Frontend verification was limited to static file checks, HTTP responses and API
tests (no browser automation is available on this machine).

## Security and consistency summary

- bcrypt password hashes; opaque bearer tokens returned at login, stored only
  as SHA-256 hashes in MySQL, expired after inactivity, and revoked at logout.
- Protected HTTP and staff Socket.IO requests use `Authorization: Bearer`;
  browser credentials are tab-scoped and requests never send cookies.
- Express responses use `Cache-Control: no-store`, static validators are disabled,
  and theme/sidebar preferences are not persisted in browser storage.
- Role-based access: `ADMIN`, `RECEPTIONIST`, `DOCTOR`, `NURSE`. Priority changes
  and clinical actions require `DOCTOR`/`NURSE` plus a reason of at least 5
  characters; ADMIN is blocked (`403`). Medical records are clinical-only.
- Security headers (helmet CSP, no `x-powered-by`), restricted CORS (off by
  default), 100 kB body limit, login/public/API rate limits, CSV formula
  injection guard, output escaping in the UI.
- Per-department async locks + MySQL row locks (`SELECT ... FOR UPDATE`) +
  serialised engine client keep DB and heap consistent under concurrent
  requests. If the C++ engine crashes, scheduling endpoints return `503
  ENGINE_UNAVAILABLE`; the engine restarts with bounded retries and all heaps
  are rebuilt from MySQL `WAITING` rows (`arrival_sequence` is persisted).
- Public display API and public Socket.IO room never expose patient names,
  codes, phones, visit IDs or staff data.

## Known limitations

- **Not clinically validated**; priority scale is fictional.
- **Docker not executed** here (no Docker installed). CMake path not executed
  (CMake absent; g++ fallback used).
- **No browser UI automation**: frontend pages were checked through static
  analysis and HTTP/API integration tests, not a real browser session.
- Linux/macOS local run not executed (Dockerfile/Linux engine instructions are
  included but were not run).
- Single backend instance with one in-memory C++ engine process per backend;
  heaps rebuild from MySQL on restart. No horizontal scaling.
- No e-mail/SMS notifications, no payment/billing, no appointments waitlist.
- Expired bearer tokens are removed on login; inactive users cannot use tokens.

## Documentation

- [docs/project-report.md](docs/project-report.md) - full academic report
- [docs/architecture.md](docs/architecture.md) - architecture, diagrams, engine lifecycle, data flow
- [docs/database-design.md](docs/database-design.md) - ER diagram, data dictionary, consistency
- [docs/api-contract.md](docs/api-contract.md) - REST endpoints, Socket.IO events, engine protocol
- [docs/cpp-engine.md](docs/cpp-engine.md) - C++ scheduling engine algorithms and protocol
- [docs/verification.md](docs/verification.md) - Phase 1-5 test results, defects fixed, untested items
- [docs/viva-questions.md](docs/viva-questions.md) - 35 viva questions and answers
- [docs/demo-script.md](docs/demo-script.md) - demonstration script
- [docs/benchmark-results.json](docs/benchmark-results.json) - raw benchmark output

## Academic notice

This repository is a teaching artefact. All persons, contact details,
diagnoses, prescriptions and events in the seed data are fictional. Do not
deploy it for real patient care.

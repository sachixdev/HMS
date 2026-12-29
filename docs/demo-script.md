# MediQueue - Demonstration Script

> Academic prototype with fictional data only. Priority levels are an academic
> demonstration, not a clinical triage protocol.

Total time: about 12 minutes. Start from a clean, seeded database.

## 0. Preparation (before the audience arrives)

```powershell
npm run db:reset          # 17 tables, migrations 001-004, fictional demo data
npm run engine:build      # builds engine + runs 46 C++ tests
npm start                 # http://127.0.0.1:3000
```

Open these tabs:
1. `http://127.0.0.1:3000/display.html` - public token display (no login).
2. `http://127.0.0.1:3000/index.html` - login page.

Show `/api/health` and `/api/health/engine` return `status: ok` / `ready`.

## 1. Login and roles (1.5 min)

1. Log in as receptionist `reception1@mediqueue.test` / `MediQueue@123`.
   Point out the role-aware sidebar (no Medical Records, no DSA lab for reception).
2. Show that the public display tab already shows Cardiology tokens **without
   patient names** (sanitised public payload).

## 2. Patient, appointment and check-in (2 min)

1. As receptionist: **Patients** -> register a fictional patient (letters only
   in the name, valid date of birth, phone).
2. **Appointments** -> pick a doctor and a free slot from the real schedule,
   book it. Try booking the same slot again: `409 APPOINTMENT_OVERLAP`.
3. **Queue** -> check in a walk-in patient at a department. Token number and
   token ID appear (`CARD-YYYYMMDD-00N`), and the public display updates live
   through Socket.IO.
4. Try a duplicate check-in for the same patient in the same department:
   `409 DUPLICATE_ACTIVE_QUEUE_ENTRY` and no extra visit is created.

## 3. Priority queue behaviour (2.5 min)

1. Log in as nurse `nurse1@mediqueue.test` in a second window (or switch user).
2. In **Queue**, select a waiting Routine (1) token, change priority to
   Critical (5) with a reason like "Fictional chest pain requiring immediate
   review".
3. Show the response/feedback: previous priority 1 -> 5, `movedUp: true`, new
   heap position 0, real swap trace steps.
4. Open **DSA Lab** (`dsa.html`): the live heap tree and array show the Critical
   token at the root. `list_ordered` shows priority 5 first, then equal
   priorities in arrival order (FIFO).
5. Try changing priority as **admin** -> `403 FORBIDDEN` ("Only authorised
   clinical staff can change priority.").

## 4. Consultation workflow and FIFO (2 min)

1. Back as doctor `arjun.mehta@mediqueue.test`: **Call next** -> the Critical
   patient is called first.
2. **Start consultation** -> **Complete** with a consultation note. The note is
   stored as a medical record; priority changes on a completed entry are
   rejected (`409 INVALID_STATUS_TRANSITION`).
3. Show two Routine patients: they are served strictly by `arrivalSequence`
   (the earlier check-in first), including after an engine restart.
4. **Requeue** demonstrates that a called patient returns to the heap with the
   original arrival sequence; **Transfer** moves a waiting patient to another
   department with the same priority and a new token.

## 5. DSA Priority Queue Lab (1.5 min)

1. Open `dsa.html` -> Priority Queue Lab. It uses a **separate** C++ engine
   process (`demoEngine`), so live hospital queues are never touched.
2. Insert a priority-4 entry: it sifts up with real swap steps.
3. Insert priority 1, extract the maximum, change a low entry to 5, remove an
   entry, reset to the deterministic 7-entry sample.
4. Explain the complexities shown on the page: insert/extract/update/remove
   O(log n), peek O(1), rebuild O(n), ordered list O(n log n).

## 6. Persistence and recovery (1.5 min)

1. In the API (or via a quick `PATCH`/request), show `/api/dsa/stats` reports
   `inSync: true`, `heapValid: true`.
2. Explain (and optionally run the test `07-engine-recovery.test.js`): killing
   the engine makes scheduling return `503 ENGINE_UNAVAILABLE`; the backend
   restarts the engine with bounded retries and rebuilds every department heap
   from MySQL `WAITING` rows; the queue order is restored because
   `arrival_sequence` is persisted.

## 7. Analytics, reports and records (1 min)

1. As admin or doctor open **Analytics**: Chart.js charts from SQL aggregates;
   export CSV reports.
2. Show that **Medical Records** returns `403` for receptionist and admin.
3. Show **Settings** (admin, audit logs) and logout. Confirm `/api/auth/me`
   returns `401` after logout and the revoked bearer token no longer works.

## 8. Automated verification (1 min)

```powershell
npm run db:verify     # 18 database tests
npm run engine:test   # persistent engine over NDJSON
npm run test:api      # 7 health + 62 API tests (uses mediqueue_test DB)
npm run engine:bench  # real timings written to docs/benchmark-results.json
```

Report the actual output from the run on the demo machine; do not quote stale
numbers.

## Closing statement

"MediQueue is an academic prototype. MySQL is the source of truth, the custom
C++ Max Heap is the live scheduling index, and the priority scale is fictional
and not clinically validated."

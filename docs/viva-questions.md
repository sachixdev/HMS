# MediQueue - Viva Questions and Answers

> Academic prototype with fictional data only. Priority levels are an academic
> demonstration, not a validated clinical triage protocol.

## A. Data structures and algorithms

**1. Why a priority queue for a hospital queue?**
A normal queue serves patients strictly by arrival (FIFO), so a critical patient
who arrives last would wait behind everyone. A priority queue serves the
highest-priority waiting patient first, while still using FIFO among patients
with equal priority.

**2. What data structure did you implement, and why not use `std::priority_queue`?**
I implemented a custom indexed binary Max Heap in C++17: an array (`std::vector`)
plus a hash map (`std::unordered_map`) from entry ID to array index. The project
requires the heap operations to be written and demonstrated by the student, and
`std::priority_queue` does not support changing an entry's priority or removing
an arbitrary entry efficiently. The engine never calls `std::priority_queue`,
`std::make_heap`, `std::push_heap` or `std::pop_heap`.

**3. What is the heap property here?**
For every node i > 0, the parent at (i-1)/2 must be served before node i. In this
project "served before" means higher `priorityLevel`, or equal priority with
smaller `arrivalSequence`, or (final tie-break) smaller `queueEntryId`.

**4. Why is the comparator a strict total order, and why does that matter?**
`queueEntryId` is unique, so no two entries compare equal. Results never depend
on insertion order, the heap shape is deterministic for a given set of entries,
and every operation is reproducible - important for testing and the viva demo.

**5. Explain `heapifyUp` and its complexity.**
After inserting at the end of the array (or raising a priority), compare the node
with its parent; swap while it outranks the parent and continue from the parent.
At most one swap per level, so O(log n).

**6. Explain `heapifyDown` and why it is used after lowering a priority or extracting the max.**
Compare the node with its two children, swap with the better child if that child
outranks the node, and continue down. Also O(log n).

**7. How does `updatePriority` work in O(log n)?**
Look up the index in the hash map (O(1) expected). If priority increased, only
ancestors can be violated, so run `heapifyUp`. If it decreased, only descendants
can be violated, so run `heapifyDown`. Exactly one sift, never both.

**8. Why is `removeById` O(log n), and how do you decide which sift to run?**
Map lookup gives the index. Replace it with the last element, pop the last slot,
update the index map, then either `heapifyUp` (if the replacement outranks its
parent) or `heapifyDown` (otherwise) - only one direction can be violated.

**9. Why is rebuilding the heap O(n) and not O(n log n)?**
Floyd's bottom-up method: place all entries in the array, then call
`heapifyDown` for i = n/2-1 down to 0. Leaves are already valid heaps, and the
total work over all nodes is bounded by about 2n comparisons, so O(n). The
engine uses this for startup/recovery reconciliation (`rebuild` command).

**10. What is the cost of showing the queue in service order without changing it?**
`list_ordered` copies the heap (O(n)) and extracts the max from the copy n times
(O(n log n)); the real heap is unchanged.

**11. Why does the engine need an ID-to-index map?**
Without it, `remove`, `update_priority` and `contains` would need a linear scan
O(n). The map gives expected O(1) lookup; every swap updates both moved entries
in the map through `swapNodes()`.

**12. How do you keep separate departments independent?**
`DepartmentQueueManager` stores `std::map<int, MaxHeap>` - one heap per
department ID. Every command includes `departmentId`; operations only touch that
heap, so one department's queue cannot affect another's.

**13. How does tie-breaking preserve fairness (FIFO) for equal priority?**
Each entry has a persistent `arrivalSequence` allocated from a MySQL counter at
check-in. The comparator uses higher priority first, then smaller arrival
sequence. Because arrival sequence is stored in MySQL, the order survives
restarts.

**14. What are the average and worst-case complexities of your operations?**
Insert, extract, update, remove: O(log n) worst case (hash map operations are
expected O(1)). Peek/size/contains: O(1) expected. Rebuild: O(n). Ordered list:
O(n log n). Space: O(n).

## B. C++ engine design

**15. Why run the engine as a separate persistent C++ process instead of spawning it per request?**
Spawning a process per request adds latency and would lose the in-memory heap on
every call. A single persistent child process keeps the heap alive and is driven
over stdin/stdout with one JSON object per line (NDJSON).

**16. How does the backend talk to the engine?**
`CppEngineService` spawns the binary with `child_process.spawn` (no shell), writes
`{id, command, payload}` lines to stdin, buffers stdout chunks, splits on newline
and matches each response to a pending promise by `id`. Requests are serialised
through one FIFO queue and every request has a timeout.

**17. What happens if the engine crashes?**
All pending requests are rejected with `503 ENGINE_UNAVAILABLE`. The client
restarts the engine with bounded retries (`ENGINE_MAX_RESTARTS`,
`ENGINE_RESTART_DELAY_MS`, `ENGINE_RESTART_WINDOW_MS`). After the restart, the
`health` command must pass and the reconciler rebuilds every department heap from
MySQL `WAITING` rows using `rebuild`. Scheduling commands are blocked (503) until
the engine is ready again.

**18. Why is MySQL the source of truth instead of the C++ heap?**
The heap is in memory and can be lost on a crash. MySQL stores every queue entry,
its status, priority and arrival sequence in durable transactions. The heap is an
operational scheduling index rebuilt from MySQL after any restart.

**19. What happens if the database commit succeeds but the engine command fails?**
The service tries to reconcile that department from MySQL (`rebuild`). If the
engine is unavailable, the request returns 503 with a clear message, and the
saved data is not lost; a later reconciliation restores the heap.

**20. What is `heap_snapshot` used for?**
The DSA visualiser draws the real heap: level-order array, nodes with
parent/left/right indices and IDs, and the index map, plus a `valid` flag from
`MaxHeap::validate()`. Nothing is simulated.

**21. What is the operation trace?**
Mutation commands return bounded steps (`insert`, `heapify_up`, `heapify_down`,
`compare`, `swap`, `move_last`, `update_priority`, `build_start`, `build_done`)
with details and indices, capped at 256 steps with a `truncated` flag. The UI
animates real swaps from the engine.

**22. How are the demo lab and the live queues kept apart?**
The Priority Queue Lab uses a second, separate `CppEngineService` instance
(`demoEngine`, no reconciler, no status publishing) and only real engine
commands on its own process. Live hospital heaps are never touched by lab
actions (verified by an API test comparing `/api/dsa/stats` before and after).

## C. Backend, API and database

**23. Describe the backend layering.**
Route (verb + path + middleware) -> controller (HTTP adaptation) -> service
(business rules, transactions, engine calls, audit, events) -> repository (SQL
only, parameterised) -> MySQL. The C++ engine is called only from services.
This keeps SQL out of controllers and HTTP out of services.

**24. Why MySQL and what normal form did you use?**
MySQL 8 InnoDB with utf8mb4. The schema is in 3NF: roles, users, doctors,
departments, schedules, appointments, visits, queue entries, priority levels,
priority change history, medical records, notifications, audit logs, settings,
sequence counters and bearer-token records. Data is separated by entity with foreign keys
and constraints instead of duplicated columns.

**25. How do you prevent a patient from being checked in twice?**
The check-in transaction locks the department row and the patient row, then
looks for an active entry (`WAITING`, `CALLED`, `IN_CONSULTATION`) for that
patient and department. If found it returns `409 DUPLICATE_ACTIVE_QUEUE_ENTRY`
before creating a visit. MySQL unique constraints (generated active-scope key,
unique token number per department/day, unique active slot per doctor) are the
last line of defence.

**26. How do you prevent double-booking an appointment slot?**
Booking runs inside a transaction that locks the doctor row (`SELECT ... FOR
UPDATE`), validates the doctor's schedule window and checks for overlapping
active appointments, then inserts. Concurrent bookings for the same slot are
serialised by the lock plus a unique constraint; one succeeds, one gets `409
APPOINTMENT_OVERLAP`. A test launches both requests at the same time.

**27. How do you prevent two clinicians from calling the same patient twice?**
Queue mutations for a department are serialised by an in-process per-department
lock and database row locks; the next patient comes from the C++ heap `extract`.
The concurrency test runs parallel `call-next` requests and verifies each
patient is called exactly once.

**28. Explain the queue state machine.**
`WAITING -> CALLED -> IN_CONSULTATION -> COMPLETED`. `CALLED -> WAITING` is
requeue; `WAITING`/`CALLED` may be transferred or cancelled; `WAITING` and
`CALLED` can get priority changes (with reason), `COMPLETED`/`CANCELLED`/
`TRANSFERRED` cannot. An entry that is not in the heap (CALLED, IN_CONSULTATION,
COMPLETED) is no longer scheduled by the heap. Invalid transitions return `409
INVALID_STATUS_TRANSITION`.

**29. What is the difference between the engine position and the display position?**
The engine returns 0-based heap index positions (`position`, `previousPosition`,
`movedUp`) used for traces and the heap tree. The queue view numbers waiting
patients from 1 in service order. Tests check both.

**30. Why store `arrival_sequence` in `sequence_counters`?**
So the FIFO tie-breaker is gap-free, unique and persistent across database
reconnects and restarts. The counter row is locked (`FOR UPDATE`) during
allocation, and the test suite checks that concurrent check-ins get unique
arrival sequences and gap-free token numbers.

**31. What does the DSA stats endpoint verify?**
It compares MySQL `WAITING` counts per department with the engine's `stats` and
reports `inSync` and `heapValid`. Tests assert `inSync: true` after seeding,
check-ins, transfers, crash recovery and restart.

## D. Security and real-time

**32. How does authentication work without cookies?**
Passwords are bcrypt hashes. Login returns a random opaque bearer token, while
MySQL stores only its SHA-256 digest in `auth_tokens`. Protected HTTP requests
send `Authorization: Bearer <token>`; the token expires after inactivity and
logout revokes it. Since credentials are not ambient cookies, the API does not
use a CSRF token. The browser keeps the token in tab-scoped `sessionStorage`.

**33. How does role-based access control work, especially for priorities?**
`requireAuth` loads the session user; `requireRole(...)` checks roles;
`requireClinical()` allows only `DOCTOR` and `NURSE`. Priority changes and
clinical actions use `requireClinical`; admins get `403 FORBIDDEN`. Every
priority change requires a reason of at least 5 non-space characters, and
records history and an audit log entry.

**34. How do you stop the public display from leaking patient data?**
The public service builds separate sanitised payloads containing only token
number, token label, priority name/level/colour, wait count, room and status.
Socket.IO has a separate `public:display` room for unauthenticated sockets;
anonymous sockets never join staff or department rooms. API tests recursively
collect all keys in public payloads and fail if any patient or private key
appears.

**35. What security defences does the app use beyond login?**
Helmet security headers with a strict self-only CSP (no inline scripts/styles, no
CDN), restricted CORS (off unless configured), 100 kB body limit, rate limits
for login/public/API, parameterised SQL everywhere, validated inputs, generic
error messages that never leak SQL or stacks, CSV formula-injection guard,
output escaping in the frontend, audit logging, and the UI never stores
credentials in client storage.

**36. How does real-time updating work?**
Socket.IO is attached to the same HTTP server. The handshake resolves
`auth.accessToken`; staff sockets join `staff`, `admin:dashboard` (admin) and every
`department:<id>` room; anonymous sockets join only `public:display`. Services
publish `queue:updated`, `queue:called`, `queue:entry-completed`,
`queue:priority-changed`, `queue:transferred`, `appointment:updated` and
`engine:status` after the database commit and engine sync, with separate
sanitised public payloads.

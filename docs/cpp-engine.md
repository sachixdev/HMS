# MediQueue C++17 Scheduling Engine

> Academic prototype. All priority levels are fictional and are **not** a
> validated clinical triage protocol. The engine never decides urgency by
> itself: it only orders entries by the priority level that authorised clinical
> staff assigned.

The engine is a standalone, persistent C++17 executable. It owns the
departmental priority queues (one custom indexed Max Heap per department) and
is driven by the Node.js backend through newline-delimited JSON (NDJSON) on
stdin/stdout. MySQL remains the authoritative store; the engine is an
in-memory scheduling index that is rebuilt from MySQL after a restart.

## 1. Files

| Path | Purpose |
|---|---|
| `cpp-engine/CMakeLists.txt` | builds `mediqueue_core`, `mediqueue_engine`, tests (CTest) |
| `cpp-engine/third_party/nlohmann/json.hpp` | nlohmann/json v3.11.3 single header (MIT), vendored, wired as an INTERFACE target `mediqueue_json` |
| `include/mediqueue/core/EngineError.h` | `EngineError(code, message)` + error-code constants |
| `include/mediqueue/models/PatientQueueEntry.h` + `src/models/PatientQueueEntry.cpp` | queue entry model and comparator |
| `include/mediqueue/heap/MaxHeap.h` + `src/heap/MaxHeap.cpp` | custom indexed binary Max Heap, operation trace, JSON snapshot data |
| `include/mediqueue/queue/DepartmentQueueManager.h` + `src/queue/DepartmentQueueManager.cpp` | independent heaps per department, rebuild/reset/stats |
| `include/mediqueue/protocol/ProtocolHandler.h` + `src/protocol/ProtocolHandler.cpp` | NDJSON command loop, validation, responses, structured errors |
| `src/main.cpp` | persistent stdio loop (binary mode on Windows, flush after every line) |
| `tests/test_framework.h`, `tests/test_main.cpp` | tiny dependency-free test harness and runner |
| `tests/test_max_heap.cpp` | heap unit tests, large dataset test |
| `tests/test_department_manager.cpp` | department isolation, rebuild, reset, stats |
| `tests/test_protocol.cpp` | every command, snapshot structure, error handling |
| `tests/test_randomized.cpp` | randomized comparison with a linear-scan reference |
| `tests/test_scenarios.cpp` | required A-E demonstration and escalation scenarios |
| `tests/CMakeLists.txt` | test target `mediqueue_engine_tests` registered with CTest |
| `scripts/build-engine.js` | `npm run engine:build`: CMake if available, otherwise direct g++ fallback |
| `tests/engine/engine.test.js` | Node.js integration test over one persistent stdio session |

No STL heap facility is used anywhere: `std::priority_queue`,
`std::make_heap`, `std::push_heap`, `std::pop_heap` and `std::sort_heap` are
not called by the engine. Only `std::vector`, `std::unordered_map`,
`std::map`, `std::swap` and plain algorithms on tests are used.

## 2. Object-oriented design

### 2.1 `PatientQueueEntry` (model)
Immutable identity fields + one controlled mutable field (`priorityLevel`).

| Field | Type | Meaning |
|---|---|---|
| `queueEntryId_` | `std::string` | unique queue entry ID (the token ID, e.g. `CARD-20261228-006`); final deterministic tie-breaker |
| `patientId_` | `long long` | database patient ID |
| `visitId_` | `long long` | database visit ID |
| `tokenNumber_` | `long long` | daily token number (display only) |
| `departmentId_` | `int` | owning department |
| `priorityLevel_` | `int` | clinician-assigned fictional level 1..5 |
| `arrivalSequence_` | `long long` | persistent check-in order, FIFO tie-breaker |

The engine deliberately stores **no name, phone, address, diagnosis or any
other sensitive patient detail**. JSON output contains only these fields plus
the derived `priorityName`.

Encapsulation: private fields, `const` getters, `setPriorityLevel()` validates
1..5 and throws `INVALID_PRIORITY`, `validate()` checks all fields,
`hasHigherPriority(a, b)` is the single comparator definition used by the heap
and the reference tests.

### 2.2 `MaxHeap`
- `std::vector<PatientQueueEntry> heap_` - the heap stored as a level-order array.
- `std::unordered_map<std::string, std::size_t> index_` - ID -> current heap index, expected O(1) lookup.
- Private data, public operations. `swapNodes()` is the only place that changes positions and it always updates `index_` for both moved entries.
- `validate()` checks the heap invariant and index-map consistency (tools/tests).

### 2.3 `DepartmentQueueManager`
- `std::map<int, MaxHeap> queues_` - one independent heap per department ID (map keeps stats output deterministic).
- Any positive integer department ID is valid. The six Phase 1 departments work like departments created later; `insert` registers a new empty heap on demand.
- `rebuild(departmentId, entries)` replaces a department's heap in O(n) (used at startup and after an engine restart).
- `reset(departmentId)` / `resetAll()` clear heaps; the department stays registered with size 0.
- Unknown department IDs (below 1) raise `INVALID_DEPARTMENT`; a valid department with no entries raises `QUEUE_EMPTY` on `peek`/`extract`.

### 2.4 `ProtocolHandler`
- Parses each input line with nlohmann/json (non-throwing parse), validates the envelope, dispatches to command handlers, converts `EngineError` and any other exception into a structured error response.
- Never throws out of `handleLine()`; the process stays alive after every recoverable error.
- Holds a `DepartmentQueueManager`, a start time (for `uptimeMs`) and the trace limit (default 256 steps per operation).

### 2.5 `EngineError`, `OperationTrace`, `TraceStep`
- `EngineError` carries a stable code (`INVALID_PRIORITY`, `QUEUE_EMPTY`, ...) and a safe message.
- `OperationTrace` collects at most N `TraceStep` records (`action`, `detail`, `indexA`, `indexB`, `idA`, `idB`) so responses stay bounded. When the limit is reached, further steps are dropped and `truncated` becomes `true` - the operation itself is never affected.

## 3. Priority rules (comparator)

```
a is served before b  <=>  a.priorityLevel > b.priorityLevel
                       or (equal priority and a.arrivalSequence < b.arrivalSequence)
                       or (equal priority and equal arrival and a.queueEntryId < b.queueEntryId)
```

| Level | Name | Colour (UI) |
|---|---|---|
| 5 | Critical | `#dc3545` |
| 4 | High | `#fd7e14` |
| 3 | Moderate | `#ffc107` |
| 2 | Low | `#0d6efd` |
| 1 | Routine | `#6c757d` |

- Higher priority is served first.
- Equal priority: smaller persistent arrival sequence is served first (FIFO).
- Still equal (same priority and same arrival sequence - only possible with
  inconsistent data): lexicographically smaller `queueEntryId` first. Because
  IDs are unique, this is a **strict total order**: comparator results never
  depend on insertion order, the heap structure is unique for a given set of
  entries (up to identical keys), and every operation is deterministic.
- The engine never derives or changes priority on its own. Priority comes from
  a clinician-assigned value through `insert`, `update_priority` or `rebuild`.

## 4. Heap algorithms

Array representation (0-based):

```
parent(i)      = (i - 1) / 2          (i > 0)
leftChild(i)   = 2i + 1
rightChild(i)  = 2i + 2
last internal node = n/2 - 1          leaves = n/2 .. n-1
```

Heap property: for every `i > 0`, `heap[parent(i)]` is served before `heap[i]`
(never lower priority; on ties never a larger arrival sequence).

### 4.1 `swapNodes(a, b)`
`std::swap(heap_[a], heap_[b])`, then `index_[heap_[a].id] = a` and
`index_[heap_[b].id] = b`. **Every** swap goes through this function, so the
ID -> index map is correct after every operation. Optional trace step `swap`.

### 4.2 `heapifyUp(index)`
While `index > 0`: compare the entry with its parent. If the entry should be
served before its parent, swap and continue from the parent; otherwise stop.
At most `floor(log2 n)` levels -> **O(log n)**. Trace: `compare`, `swap`.

### 4.3 `heapifyDown(index)`
Compare the current node with its left and right child; pick the best of the
three using the comparator. If the best is a child, swap and continue from
that child; otherwise stop. At most `floor(log2 n)` levels -> **O(log n)**.
Trace: `compare`, `swap`.

### 4.4 `insert(entry)`
1. Validate fields (`VALIDATION_ERROR`, `INVALID_PRIORITY`, `INVALID_DEPARTMENT`).
2. Reject duplicate ID (`DUPLICATE_ENTRY`) using the index map - expected O(1).
3. Append at the end, register `index_[id] = n-1`.
4. `heapifyUp(n-1)`.

**O(log n)** time, O(1) amortised extra space. Trace: `insert`, `heapify_up`, comparisons, swaps.

### 4.5 `extractMax()` / `peek()`
- `peek()` returns a const reference to `heap_[0]` - **O(1)**; throws `QUEUE_EMPTY` when empty.
- `extractMax()`: copy the root, erase its ID from the map, move the last
  element into index 0 (remove the duplicate at the end), update the map, then
  `heapifyDown(0)`. **O(log n)**. Trace: `remove`, `move_last`, comparisons, swaps.

### 4.6 `updatePriority(id, newPriority)`
1. Validate the new level 1..5 (`INVALID_PRIORITY`).
2. Look up the index in the map - expected O(1) (`ENTRY_NOT_FOUND` if absent).
3. If the value is unchanged, return `false` (no movement, trace step only).
4. Set the new priority.
5. **Increase**: only `heapifyUp(pos)` is needed - the entry can only outrank
   its ancestors. **Decrease**: only `heapifyDown(pos)` is needed - the entry
   can only fall below its descendants. (For a decrease, all descendants were
   already not better than the old key, so the larger of the two children is
   the correct replacement; for an increase the parent path is the only
   possible violation.)

**O(log n)** time. Returns `true` for an increase, `false` for a decrease or
unchanged value.

### 4.7 `removeById(id)` (arbitrary removal)
1. Find the index in the map - expected O(1) (`ENTRY_NOT_FOUND` if absent).
2. Remember the element to remove, erase its ID from the map.
3. If it is not the last slot, move the last element into the hole and update
   its index in the map.
4. Pop the last slot.
5. Restore the heap **in the correct direction**: if the moved element is
   better than its parent (when it has one), `heapifyUp(pos)`; otherwise
   `heapifyDown(pos)`. Only one of the two can be violated by a single
   replacement.

**O(log n)** time. This covers root deletion, middle-element removal and leaf
removal (a leaf needs no heapify). Trace: `remove`, `move_last`, comparisons, swaps.

### 4.8 `buildHeap(entries)` (Floyd's method)
1. Validate every entry and reject duplicate IDs **before** changing the heap,
   so a failed rebuild leaves the old heap untouched.
2. Replace `heap_` and rebuild the ID -> index map in O(n).
3. For `i = n/2 - 1` down to `0`: `heapifyDown(i)`.

Leaves (`n/2 .. n-1`) are already valid heaps. Going bottom-up guarantees that
when node `i` is processed, both child subtrees are heaps, so one `heapifyDown`
suffices. Summing the work over all nodes gives

```
T(n) = sum over levels of (#nodes at level) * O(remaining height) = O(n)
```

(more precisely at most `2n` comparisons). **O(n)** time, O(n) space. Trace:
`build_start`, `heapify_down` steps, `build_done`. Rebuild input is capped at
100,000 entries per request.

### 4.9 `getOrderedQueue()` (non-destructive display)
Copies the heap (vector + map, O(n) time/space), then calls `extractMax()` on
the copy `n` times and collects the entries. The original heap is unchanged.
Cost: O(n) copy + O(n log n) extraction = **O(n log n)**. To return entries
sorted without touching the real queue the engine uses exactly this method.

### 4.10 `contains(id)` / `indexOf(id)` / `size()` / `isEmpty()` / `clear()`
- `contains`, `indexOf`: `unordered_map` lookup, **O(1) expected**.
- `size`, `isEmpty`: **O(1)**.
- `clear`: clears vector and map, **O(n)** (destructors); `getHeapArray()` returns the internal array by const reference.

### 4.11 Complexity summary

| Operation | Time | Space | Why |
|---|---|---|---|
| `insert` | O(log n) | O(1) amortised | append + at most one swap per level on the path to the root |
| `extractMax` | O(log n) | O(1) | move last to root + one `heapifyDown` along one root-to-leaf path |
| `peek` | O(1) | O(1) | root is `heap_[0]` |
| `updatePriority` | O(log n) | O(1) | map lookup + exactly one `heapifyUp` or `heapifyDown` |
| `removeById` | O(log n) | O(1) | map lookup + replace with last + one `heapifyUp` or `heapifyDown` |
| `contains` / `indexOf` | O(1) expected | O(1) | `std::unordered_map` hash lookup |
| `buildHeap` | O(n) | O(n) | Floyd bottom-up heapify; each element moves O(1) amortised |
| `clear` | O(n) | O(1) | destroys `n` entries |
| `getOrderedQueue` | O(n log n) | O(n) | copy of heap + `n` extractions on the copy (non-destructive) |
| `validate` (tests/tools) | O(n) | O(1) | checks every node and map entry |
| Heap storage | - | O(n) | vector of `n` entries + hash map of `n` IDs |

`n` = number of waiting entries in one department heap.

## 5. Department management

- Each department ID maps to its own `MaxHeap`. Operations always take a
  `departmentId`; entries also carry `departmentId`, and an insert/rebuild with
  a mismatching entry department raises `DEPARTMENT_MISMATCH`.
- Removing or updating an ID only searches the target department's map, so an
  entry in department 1 cannot affect department 2 even if IDs collide
  (they cannot, because token IDs are globally unique).
- `rebuild` = load persisted `WAITING` rows into a department (O(n));
  `reset` = clear one department; `reset(all: true)` = clear everything.
- The Node.js backend calls `rebuild` for every department at startup and after
  an engine restart, using `SELECT ... WHERE status='WAITING' ORDER BY
  department_id, arrival_sequence` from MySQL.

## 6. NDJSON protocol

Transport: one JSON object per line. Engine reads stdin, writes one line per
request to stdout and flushes. Diagnostics use stderr only. On Windows the
process switches stdin/stdout to binary mode so lines end with `\n`.

### 6.1 Envelope

Request:
```json
{ "id": "unique-request-id", "command": "insert", "payload": { } }
```
- `id`: required, non-empty string or integer. Generated unique by the client.
  Echoed unchanged in the response.
- `command`: required non-empty string.
- `payload`: optional object (default `{}`).

Success:
```json
{ "id": "unique-request-id", "success": true, "result": { } }
```

Error:
```json
{ "id": "unique-request-id", "success": false, "error": { "code": "INVALID_PRIORITY", "message": "priorityLevel must be an integer between 1 and 5." } }
```
For malformed JSON the response has `"id": null`. Blank lines produce no
response (keep-alive friendly).

### 6.2 Commands

Entry object fields (all required inside payload or inside `payload.entry`):
`queueEntryId` (string, <= 64 chars), `patientId` (>= 1), `visitId` (>= 1),
`tokenNumber` (>= 1), `priorityLevel` (1..5), `arrivalSequence` (>= 1),
`departmentId` (optional inside `entry`; when present it must equal
`payload.departmentId`).

| Command | Payload | Result |
|---|---|---|
| `health` | none | `status`, `engine`, `version`, `protocolVersion` (2), `cppStandard` ("C++17"), `uptimeMs`, `departments:[{departmentId,size}]`, `totalEntries`, `heapValid`, `commands:[...]` |
| `insert` | `departmentId`, entry fields (flat or in `entry`) | `departmentId`, `entry`, `position`, `heapSize`, `movedUp`, `trace` |
| `peek` | `departmentId` | `departmentId`, `entry`, `heapSize` |
| `extract` | `departmentId` | `departmentId`, `entry`, `heapSize`, `trace` |
| `update_priority` | `departmentId`, `queueEntryId`, `priorityLevel` | `departmentId`, `entry`, `previousPriority`, `movedUp`, `previousPosition`, `position`, `heapSize`, `trace` |
| `remove` | `departmentId`, `queueEntryId` | `departmentId`, `removed`, `heapSize`, `trace` |
| `contains` | `departmentId`, `queueEntryId` | `departmentId`, `queueEntryId`, `contains`, `position` (index or `null`) |
| `list_ordered` | `departmentId` | `departmentId`, `size`, `ordered:[entry...]` (O(n log n), non-destructive) |
| `heap_snapshot` | `departmentId` | see 6.3 |
| `rebuild` | `departmentId`, `entries:[entry...]` | `departmentId`, `heapSize`, `trace` (O(n) buildHeap) |
| `reset` | `departmentId` or `{"all": true}` | `departmentId` \| `all`, `cleared`, `departments:[{departmentId,size}]` |
| `stats` | none | `totalEntries`, `departmentCount`, `heapValid`, `departments:[{departmentId,size,valid,top}]` |
| `shutdown` | none | `{shuttingDown: true}`; the process then exits with code 0 |

### 6.3 DSA visualisation data

`heap_snapshot` returns the real heap (never simulated):

```json
{
  "id": "snap-1",
  "success": true,
  "result": {
    "departmentId": 1,
    "size": 3,
    "valid": true,
    "array": ["CARD-20261228-006", "CARD-20261228-002", "CARD-20261228-004"],
    "nodes": [
      {
        "index": 0, "queueEntryId": "CARD-20261228-006", "patientId": 6, "visitId": 16,
        "tokenNumber": 6, "priorityLevel": 5, "priorityName": "Critical", "arrivalSequence": 52,
        "parentIndex": null, "leftChildIndex": 1, "rightChildIndex": 2,
        "parentId": null, "leftChildId": "CARD-20261228-002", "rightChildId": "CARD-20261228-004"
      }
    ],
    "indexMap": { "CARD-20261228-006": 0, "CARD-20261228-002": 1, "CARD-20261228-004": 2 }
  }
}
```

- `array` is the level-order heap storage (index 0 = root).
- `nodes` gives parent/left/right indices and IDs for drawing the binary tree.
- `indexMap` is the ID -> index map used for O(1) lookups.
- `valid` is the result of `MaxHeap::validate()` (heap invariant + index map).

Mutation commands (`insert`, `extract`, `update_priority`, `remove`, `rebuild`)
return a bounded trace for animations:

```json
"trace": {
  "steps": [
    { "action": "update_priority", "detail": "Priority of A changed from 1 to 5 (increase -> heapifyUp)", "indexA": 3, "indexB": -1, "idA": "A", "idB": "" },
    { "action": "heapify_up", "detail": "Restoring heap upward from index 3", "indexA": 3, "indexB": -1, "idA": "A", "idB": "" },
    { "action": "compare", "detail": "Compare child A(p=5,seq=1) at index 3 with parent E(p=4,seq=5) at index 1 -> child has higher priority", "indexA": 3, "indexB": 1, "idA": "A", "idB": "E" },
    { "action": "swap", "detail": "Swap index 3 (E(p=4,seq=5)) with index 1 (A(p=5,seq=1)) and update the index map", "indexA": 3, "indexB": 1, "idA": "E", "idB": "A" },
    { "action": "compare", "detail": "Compare child A(p=5,seq=1) at index 1 with parent C(p=5,seq=3) at index 0 -> child has higher priority", "indexA": 1, "indexB": 0, "idA": "A", "idB": "C" },
    { "action": "swap", "detail": "Swap index 1 (C(p=5,seq=3)) with index 0 (A(p=5,seq=1)) and update the index map", "indexA": 1, "indexB": 0, "idA": "C", "idB": "A" }
  ],
  "truncated": false
}
```

This trace was captured from a live engine session: entries inserted in the
order A(1), B(3), C(5), D(3), E(4) put A at index 3 (array
`["C","E","B","A","D"]`); `update_priority` A 1 -> 5 returned
`previousPosition: 3`, `position: 0`, `movedUp: true`, and `list_ordered`
returned `A(5), C(5), E(4), B(3), D(3)`. The tie between A and C is resolved by
`arrivalSequence` (A arrived first).
Trace actions: `insert`, `heapify_up`, `heapify_down`, `compare`, `swap`,
`remove`, `move_last`, `update_priority`, `build_start`, `build_done`.
Each operation keeps at most 256 steps; `truncated: true` means more steps were
dropped.

### 6.4 Error codes

| Code | When |
|---|---|
| `INVALID_JSON` | line is not valid JSON (`id: null`) |
| `INVALID_REQUEST` | request is not an object, `id`/`command` missing or wrong type, payload not an object |
| `UNKNOWN_COMMAND` | command name is not supported |
| `VALIDATION_ERROR` | missing field, wrong JSON type, number out of allowed range, entries not an array |
| `INVALID_PRIORITY` | priority is not an integer 1..5 |
| `INVALID_DEPARTMENT` | departmentId < 1 (or not an integer) |
| `DEPARTMENT_MISMATCH` | entry belongs to a different department than the target |
| `DUPLICATE_ENTRY` | queueEntryId already exists in the heap or appears twice in rebuild input |
| `ENTRY_NOT_FOUND` | update/remove for an ID that is not in that department |
| `QUEUE_EMPTY` | peek/extract on a department with no waiting entries |
| `INTERNAL_ERROR` | unexpected exception (engine still keeps running) |

### 6.5 Example session

```text
-> {"id":"h-1","command":"health"}
<- {"id":"h-1","success":true,"result":{"status":"ok","engine":"mediqueue-engine","version":"1.0.0","protocolVersion":2,"cppStandard":"C++17",...,"totalEntries":0,"heapValid":true,...}}

-> {"id":"i-1","command":"insert","payload":{"departmentId":1,"queueEntryId":"CARD-20261228-006","patientId":6,"visitId":16,"tokenNumber":6,"priorityLevel":5,"arrivalSequence":52}}
<- {"id":"i-1","success":true,"result":{"departmentId":1,"entry":{"queueEntryId":"CARD-20261228-006",...,"priorityLevel":5,"priorityName":"Critical","arrivalSequence":52},"position":0,"heapSize":1,"movedUp":false,"trace":{...}}}

-> {"id":"esc-1","command":"update_priority","payload":{"departmentId":1,"queueEntryId":"CARD-20261228-004","priorityLevel":5}}
<- {"id":"esc-1","success":true,"result":{"previousPriority":1,"movedUp":true,"previousPosition":2,"position":0,"heapSize":3,"entry":{...,"queueEntryId":"CARD-20261228-004","priorityLevel":5},"trace":{...}}}

-> {"id":"bad-1","command":"update_priority","payload":{"departmentId":1,"queueEntryId":"CARD-20261228-002","priorityLevel":9}}
<- {"error":{"code":"INVALID_PRIORITY","message":"priorityLevel must be an integer between 1 and 5."},"id":"bad-1","success":false}

-> not json at all
<- {"error":{"code":"INVALID_JSON","message":"Malformed JSON. Send exactly one JSON object per line."},"id":null,"success":false}

-> {"id":"bye","command":"shutdown"}
<- {"id":"bye","result":{"shuttingDown":true},"success":true}
```

The process answers every request in order, keeps stdout free of any other
text and stays alive after every error above.

## 7. Build instructions

### 7.1 Windows (MSYS2 MinGW-w64 + CMake, or the g++ fallback)

Prerequisites: MSYS2 (or MinGW-w64 with g++ >= 9) and optionally CMake >= 3.16.
In MSYS2 UCRT64 shell:

```bash
pacman -S --needed mingw-w64-ucrt-x86_64-gcc mingw-w64-ucrt-x86_64-cmake
export PATH="/c/msys64/ucrt64/bin:$PATH"
```

From the project root (PowerShell or Git Bash with `g++`/`cmake` on PATH):

```powershell
# CMake path
cmake -S cpp-engine -B cpp-engine/build -DCMAKE_BUILD_TYPE=Release
cmake --build cpp-engine/build --config Release
ctest --test-dir cpp-engine/build -C Release --output-on-failure

# or the helper script (uses CMake when present, otherwise g++)
npm run engine:build
```

Outputs (placed directly in `cpp-engine/build/` for every generator):
`mediqueue_engine.exe` and `mediqueue_engine_tests.exe`.

Direct g++ equivalent (no CMake):

```powershell
g++ -std=c++17 -O2 -Wall -Wextra -Wpedantic -I cpp-engine/include -isystem cpp-engine/third_party `
  cpp-engine/src/models/PatientQueueEntry.cpp cpp-engine/src/heap/MaxHeap.cpp `
  cpp-engine/src/queue/DepartmentQueueManager.cpp cpp-engine/src/protocol/ProtocolHandler.cpp `
  cpp-engine/src/main.cpp -o cpp-engine/build/mediqueue_engine.exe
```

Visual Studio (MSVC) also works with CMake: open the `cpp-engine` folder in
Visual Studio 2022 ("Open Folder") or run the CMake commands above; the
executable is written to `cpp-engine/build/`.

### 7.2 Linux

```bash
sudo apt-get install -y build-essential cmake    # Debian / Ubuntu
cmake -S cpp-engine -B cpp-engine/build -DCMAKE_BUILD_TYPE=Release
cmake --build cpp-engine/build -j
ctest --test-dir cpp-engine/build --output-on-failure
# executables: cpp-engine/build/mediqueue_engine and mediqueue_engine_tests
```

or simply `npm run engine:build` (falls back to `g++` when CMake is absent).
Set `ENGINE_PATH=cpp-engine/build/mediqueue_engine` in `.env` on Linux/macOS.

### 7.3 Run tests directly

```powershell
.\cpp-engine\build\mediqueue_engine_tests.exe      # C++ unit + randomized tests
npm run engine:test                                # Node.js subprocess test
```

## 8. Test coverage (46 test cases, 55,717 checks)

- **Unit (`test_max_heap.cpp`, 21 cases):** comparator and priority names; insert, peek,
  contains, indexOf; FIFO tie-breaking; highest-priority extraction; ID
  tie-break; priority increase; priority decrease; same-value update and error
  codes; duplicate and invalid entry rejection; empty-heap operations; middle
  element removal; root and leaf deletion by ID; `buildHeap` from unsorted
  input; failing rebuild leaves the old heap intact; non-destructive ordered
  queue; `clear`; bounded traces; 4,000-entry dataset with full extraction.
- **Departments (`test_department_manager.cpp`, 8 cases):** isolation between
  departments; six departments plus dynamic IDs 7 and 42; invalid department
  rejection; empty department behaviour; department mismatch; rebuild from
  persisted entries; rebuild failure safety; reset one / reset all; priority
  result fields; stats with tops and validity.
- **Protocol (`test_protocol.cpp`, 10 cases):** health, blank lines, string/numeric IDs,
  insert, peek, contains, single-node and multi-node snapshots (parent-child
  links, index map, heap property from JSON), ordered list, extract, priority
  escalation/de-escalation/same value, remove, rebuild, reset, stats, nested
  `entry` object, department isolation, shutdown, and 20+ error cases followed
  by a health check proving the engine still works.
- **Randomized (`test_randomized.cpp`, 3 cases):** 4 seeds x 2,500 mixed operations
  compared against a linear-scan reference (insert, extract, update, remove,
  peek); ordered queue compared every 40 steps; heap invariant and index map
  validated after **every** operation. 60 random `buildHeap` rounds compared
  with `std::sort`. 1,500 random department operations across six departments
  compared with six reference queues.
- **Scenarios (`test_scenarios.cpp`, 4 cases):**
  - A(1), B(3), C(5), D(3), E(4) -> service order **C, E, B, D, A**
    (B before D by FIFO).
  - Escalation: A 1 -> 5 moves from its leaf position to index 0; order becomes
    **A, C, E, B, D**; D 3 -> 4 moves ahead of E; A 5 -> 1 falls to the end.
  - Escalating a later arrival to Critical does not jump over an earlier
    Critical arrival (FIFO preserved).
  - Seeded Cardiology replay: `CARD-20261228-006` (Critical, arrived last)
    first, then 002, 003, 005, 004.
- **Node.js (`tests/engine/engine.test.js`):** one persistent process, 23
  requests including malformed JSON and invalid commands; verifies exact
  response order, ID echo, clean single-line stdout, snapshots, isolation,
  rebuild/reset/stats and exit code 0.

## 9. Limits and notes

- The engine is single-threaded and processes requests in arrival order; the
  Node.js client serialises commands and correlates them by request ID.
- Heap state is in memory only. MySQL is authoritative: the backend rebuilds
  heaps at startup and after engine restarts with `rebuild`.
- Traces are bounded to 256 steps per operation; rebuild accepts at most
  100,000 entries.
- Integer fields accept JavaScript-safe integers (up to 2^53 - 1).
- `queueEntryId` is the first 64 characters limit; the Phase 1 token format
  (`CARD-20261228-006`) is 17 characters.

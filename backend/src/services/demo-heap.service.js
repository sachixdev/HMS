// Service: isolated DSA "Priority Queue Lab" demo heap.
//
// The lab must show a real C++ Max Heap without touching the live hospital
// queues. It therefore owns its OWN C++ engine child process (a second
// CppEngineService instance, no reconciler, no realtime broadcasts) and uses
// department id 1 only inside that private process. Live scheduling uses the
// singleton engineService and is never affected by lab operations.
import { CppEngineService } from './engine.service.js';
import { ApiError } from '../utils/ApiError.js';

const DEMO_DEPARTMENT_ID = 1;
const MAX_DEMO_ENTRIES = 60;
const LEVEL_NAMES = { 1: 'Routine', 2: 'Low', 3: 'Moderate', 4: 'High', 5: 'Critical' };

export const demoEngine = new CppEngineService({ publishStatus: false });

let seq = 0;
let tokenSeq = 0;
let arrivalSeq = 0;

/** In-memory description of each demo entry (the engine holds the real heap). */
const entries = new Map();

/** Cumulative lab operation counters (real work done by the C++ engine). */
const opCounts = {
  inserts: 0,
  extracts: 0,
  priorityUpdates: 0,
  removes: 0,
  rebuilds: 0,
  comparisons: 0,
  swaps: 0,
  traceSteps: 0,
};

function countTrace(trace) {
  if (!trace || !Array.isArray(trace.steps)) return;
  opCounts.traceSteps += trace.steps.length;
  for (const step of trace.steps) {
    if (step.action === 'compare') opCounts.comparisons += 1;
    if (step.action === 'swap') opCounts.swaps += 1;
  }
}

function viewEntry(e) {
  return {
    queueEntryId: e.queueEntryId,
    tokenNumber: e.tokenNumber,
    priorityLevel: e.priorityLevel,
    priorityName: LEVEL_NAMES[e.priorityLevel] ?? `Level ${e.priorityLevel}`,
    arrivalSequence: e.arrivalSequence,
  };
}

function makeEntry(priorityLevel, tokenNumber = null) {
  if (entries.size >= MAX_DEMO_ENTRIES) {
    throw new ApiError(409, 'CONFLICT', `The demo heap is limited to ${MAX_DEMO_ENTRIES} entries. Extract or reset it first.`);
  }
  const level = Number(priorityLevel);
  if (!Number.isInteger(level) || level < 1 || level > 5) {
    throw ApiError.badRequest('priorityLevel must be an integer between 1 (Routine) and 5 (Critical).');
  }
  seq += 1;
  arrivalSeq += 1;
  tokenSeq += 1;
  const token = tokenNumber === null ? tokenSeq : Number(tokenNumber);
  return {
    departmentId: DEMO_DEPARTMENT_ID,
    queueEntryId: `LAB-${String(seq).padStart(3, '0')}`,
    patientId: 900000 + seq,
    visitId: 800000 + seq,
    tokenNumber: token,
    priorityLevel: level,
    arrivalSequence: arrivalSeq,
  };
}

async function ensureReady() {
  if (!demoEngine.isReady()) {
    try {
      await demoEngine.start();
    } catch (err) {
      throw new ApiError(503, 'ENGINE_UNAVAILABLE', 'The isolated demo engine is not available yet. Please retry shortly.', {
        engineState: demoEngine.getStatus().state,
      });
    }
  }
  if (entries.size === 0) {
    const stats = await demoEngine.request('stats', {});
    if (Number(stats.totalEntries) === 0) await seedSample();
  }
}

/** Deterministic sample data so the lab opens with a valid, non-trivial heap. */
async function seedSample() {
  const sample = [1, 3, 5, 3, 4, 2, 3];
  const list = [];
  for (const level of sample) {
    const entry = makeEntry(level);
    entries.set(entry.queueEntryId, entry);
    list.push(entry);
  }
  const res = await demoEngine.request('rebuild', { departmentId: DEMO_DEPARTMENT_ID, entries: list });
  opCounts.rebuilds += 1;
  countTrace(res.trace);
  return res.trace;
}

function resetCounters() {
  seq = 0;
  tokenSeq = 0;
  arrivalSeq = 0;
}

async function snapshot() {
  const snap = await demoEngine.request('heap_snapshot', { departmentId: DEMO_DEPARTMENT_ID });
  const nodes = (snap.nodes ?? []).map((n) => ({
    ...n,
    priorityName: LEVEL_NAMES[Number(n.priorityLevel)] ?? `Level ${n.priorityLevel}`,
  }));
  const array = snap.array ?? [];
  return {
    departmentId: DEMO_DEPARTMENT_ID,
    size: snap.size,
    valid: snap.valid,
    array,
    indexMap: snap.indexMap ?? {},
    nodes,
    entries: [...entries.values()].map(viewEntry),
    maxEntries: MAX_DEMO_ENTRIES,
    operationCounts: { ...opCounts },
    complexities: {
      insert: 'O(log n)',
      extractMax: 'O(log n)',
      peek: 'O(1)',
      updatePriority: 'O(log n)',
      removeEntry: 'O(log n)',
      buildHeap: 'O(n)',
      listOrdered: 'O(n log n)',
      space: 'O(n)',
      tieBreak: 'Equal priority: smaller arrival sequence wins (arrived earlier).',
    },
    engine: { state: demoEngine.getStatus().state, ready: demoEngine.isReady() },
    generatedAt: new Date().toISOString(),
  };
}

export async function getView() {
  await ensureReady();
  return snapshot();
}

export async function insertEntry(input = {}) {
  await ensureReady();
  const entry = makeEntry(input.priorityLevel ?? 3);
  const res = await demoEngine.request('insert', entry);
  entries.set(entry.queueEntryId, entry);
  opCounts.inserts += 1;
  countTrace(res.trace);
  return {
    entry: viewEntry(entry),
    position: res.position,
    heapSize: res.heapSize,
    movedUp: res.movedUp,
    trace: res.trace,
    operation: 'insert',
    view: await snapshot(),
  };
}

export async function extractMax() {
  await ensureReady();
  let res;
  try {
    res = await demoEngine.request('extract', { departmentId: DEMO_DEPARTMENT_ID });
  } catch (err) {
    if (err.fromEngine && err.code === 'QUEUE_EMPTY') throw new ApiError(409, 'QUEUE_EMPTY', 'The demo heap is empty.');
    throw err;
  }
  const removed = entries.get(res.entry.queueEntryId) ?? res.entry;
  entries.delete(res.entry.queueEntryId);
  opCounts.extracts += 1;
  countTrace(res.trace);
  return {
    entry: viewEntry(removed),
    heapSize: res.heapSize,
    trace: res.trace,
    operation: 'extract',
    view: await snapshot(),
  };
}

export async function updatePriority(queueEntryId, input = {}) {
  await ensureReady();
  const current = entries.get(String(queueEntryId));
  if (!current) throw new ApiError(404, 'NOT_FOUND', 'Demo entry was not found.');
  const level = Number(input.priorityLevel);
  if (!Number.isInteger(level) || level < 1 || level > 5) {
    throw ApiError.badRequest('priorityLevel must be an integer between 1 (Routine) and 5 (Critical).');
  }
  const res = await demoEngine.request('update_priority', {
    departmentId: DEMO_DEPARTMENT_ID,
    queueEntryId: current.queueEntryId,
    priorityLevel: level,
  });
  current.priorityLevel = level;
  entries.set(current.queueEntryId, current);
  opCounts.priorityUpdates += 1;
  countTrace(res.trace);
  return {
    entry: viewEntry(current),
    previousPriority: res.previousPriority,
    priorityLevel: level,
    previousPosition: res.previousPosition,
    position: res.position,
    movedUp: res.movedUp,
    heapSize: res.heapSize,
    trace: res.trace,
    operation: 'update_priority',
    view: await snapshot(),
  };
}

export async function removeEntry(queueEntryId) {
  await ensureReady();
  const current = entries.get(String(queueEntryId));
  if (!current) throw new ApiError(404, 'NOT_FOUND', 'Demo entry was not found.');
  let res;
  try {
    res = await demoEngine.request('remove', { departmentId: DEMO_DEPARTMENT_ID, queueEntryId: current.queueEntryId });
  } catch (err) {
    if (err.fromEngine && err.code === 'ENTRY_NOT_FOUND') {
      entries.delete(current.queueEntryId);
      throw new ApiError(404, 'NOT_FOUND', 'Demo entry was not found in the heap.');
    }
    throw err;
  }
  entries.delete(current.queueEntryId);
  opCounts.removes += 1;
  countTrace(res.trace);
  return {
    entry: viewEntry(current),
    heapSize: res.heapSize,
    trace: res.trace,
    operation: 'remove',
    view: await snapshot(),
  };
}

/** Rebuild the demo heap with fresh sample entries (heapify O(n)). */
export async function resetDemo() {
  await ensureReady();
  opCounts.inserts = 0;
  opCounts.extracts = 0;
  opCounts.priorityUpdates = 0;
  opCounts.removes = 0;
  opCounts.rebuilds = 0;
  opCounts.comparisons = 0;
  opCounts.swaps = 0;
  opCounts.traceSteps = 0;
  for (const key of [...entries.keys()]) entries.delete(key);
  resetCounters();
  const trace = await seedSample();
  return { trace, operation: 'rebuild', view: await snapshot() };
}

export async function shutdownDemoEngine() {
  try {
    await demoEngine.shutdown();
  } catch {
    /* ignore */
  }
}

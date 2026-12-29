// Service: DSA visualisation data. Every heap array, tree link, trace and count
// below comes from the real C++ engine. Traces are captured from actual engine
// responses (insert, extract, update_priority, remove, rebuild); nothing is
// simulated or fabricated.
import { engineService } from './engine.service.js';
import * as queueRepo from '../repositories/queue.repo.js';
import * as departmentRepo from '../repositories/department.repo.js';
import { ApiError } from '../utils/ApiError.js';

const MAX_TRACES = 200;
let traceSeq = 0;
let traces = [];

/** Store one real engine trace (called by the queue service after an engine operation). */
export function recordTrace({ command, departmentId, trace, summary, actorId = null }) {
  if (!trace || !Array.isArray(trace.steps)) return null;
  traceSeq += 1;
  const item = {
    traceId: `trace-${traceSeq}`,
    command,
    departmentId: Number(departmentId),
    actorId: actorId != null ? Number(actorId) : null,
    capturedAt: new Date().toISOString(),
    stepCount: trace.steps.length,
    truncated: Boolean(trace.truncated),
    summary: summary ?? {},
    steps: trace.steps,
  };
  traces.push(item);
  if (traces.length > MAX_TRACES) traces = traces.slice(-MAX_TRACES);
  return item;
}

/** Newest traces first. */
export function listTraces({ departmentId, limit = 50 } = {}) {
  const cap = Math.min(MAX_TRACES, Math.max(1, Number(limit) || 50));
  let items = traces;
  if (departmentId) items = items.filter((t) => t.departmentId === Number(departmentId));
  return [...items].reverse().slice(0, cap);
}

export function getTrace(traceId) {
  return traces.find((t) => t.traceId === traceId) ?? null;
}

async function requireDepartment(departmentId) {
  const department = await departmentRepo.findById(departmentId);
  if (!department) throw new ApiError(404, 'NOT_FOUND', 'Department was not found.');
  return department;
}

/** Raw heap snapshot from the C++ engine (`heap_snapshot` command). */
export async function getHeap(departmentId) {
  await requireDepartment(departmentId);
  const snapshot = await engineService.request('heap_snapshot', { departmentId });
  return {
    departmentId,
    size: snapshot.size,
    valid: snapshot.valid,
    array: snapshot.array,
    nodes: snapshot.nodes,
    indexMap: snapshot.indexMap,
    capturedAt: new Date().toISOString(),
  };
}

function buildTree(nodes, index) {
  if (index === null || index === undefined) return null;
  const node = nodes[index];
  if (!node) return null;
  return {
    index: node.index,
    queueEntryId: node.queueEntryId,
    tokenNumber: node.tokenNumber,
    priorityLevel: node.priorityLevel,
    priorityName: node.priorityName,
    arrivalSequence: node.arrivalSequence,
    parentIndex: node.parentIndex,
    leftChildIndex: node.leftChildIndex,
    rightChildIndex: node.rightChildIndex,
    left: buildTree(nodes, node.leftChildIndex),
    right: buildTree(nodes, node.rightChildIndex),
  };
}

/** Real heap as a binary tree plus the level-order array representation. */
export async function getTree(departmentId) {
  const heap = await getHeap(departmentId);
  return {
    departmentId,
    size: heap.size,
    valid: heap.valid,
    array: heap.array,
    indexMap: heap.indexMap,
    root: heap.size > 0 ? buildTree(heap.nodes, 0) : null,
    nodes: heap.nodes,
    capturedAt: heap.capturedAt,
  };
}

/** Non-destructive service order from the engine (`list_ordered`, O(n log n) on a copy). */
export async function getOrdered(departmentId) {
  await requireDepartment(departmentId);
  return engineService.request('list_ordered', { departmentId });
}

/** Engine `stats` cross-checked against MySQL waiting counts. */
export async function getStats() {
  const stats = await engineService.request('stats', {});
  const dbCounts = await queueRepo.countWaitingByDepartment();
  const dbMap = new Map(dbCounts.map((c) => [Number(c.departmentId), Number(c.waiting)]));
  const merged = new Map();
  for (const d of stats.departments ?? []) {
    merged.set(Number(d.departmentId), {
      departmentId: Number(d.departmentId),
      engineSize: Number(d.size),
      dbWaiting: dbMap.get(Number(d.departmentId)) ?? 0,
      valid: Boolean(d.valid),
      top: d.top ?? null,
    });
  }
  for (const [departmentId, waiting] of dbMap.entries()) {
    if (merged.has(departmentId)) continue;
    merged.set(departmentId, { departmentId, engineSize: 0, dbWaiting: waiting, valid: true, top: null });
  }
  const departments = [...merged.values()]
    .map((d) => ({ ...d, inSync: d.engineSize === d.dbWaiting }))
    .sort((a, b) => a.departmentId - b.departmentId);
  return {
    totalEntries: Number(stats.totalEntries),
    departmentCount: Number(stats.departmentCount),
    heapValid: Boolean(stats.heapValid),
    inSync: departments.every((d) => d.inSync) && Boolean(stats.heapValid),
    departments,
    engine: sanitizeEngineStatus(engineService.getStatus()),
    capturedAt: new Date().toISOString(),
  };
}

/** Engine status without internal file paths or raw stderr text. */
export function sanitizeEngineStatus(status) {
  return {
    state: status.state,
    ready: status.ready,
    pid: status.pid,
    pendingRequests: status.pendingRequests,
    restarts: status.restarts,
    maxRestarts: status.maxRestarts,
    lastExit: status.lastExit,
    lastStateReason: status.lastStateReason,
    startedAt: status.startedAt,
  };
}

export async function getEngineStatus() {
  return { ...sanitizeEngineStatus(engineService.getStatus()), traceCount: traces.length };
}

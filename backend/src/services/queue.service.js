// Service: operational queue orchestration.
//
// MySQL is the authoritative persistent state. The C++ Max Heap (via the single
// persistent engine process) decides who is served next. This module:
//   - serialises conflicting queue mutations with per-department locks (in Node.js)
//     and MySQL row locks (SELECT ... FOR UPDATE),
//   - commits the database change first, then applies the matching engine command,
//   - rebuilds the affected department heap from MySQL when the engine step fails,
//   - marks the scheduling engine unavailable when reconciliation also fails, so
//     inconsistent heap data is never used silently,
//   - publishes Socket.IO events only after DB commit + heap synchronisation.
//
// Single scheduling owner: the per-department locks are in-process mutexes. This
// architecture assumes ONE backend process owns scheduling. Running several backend
// instances would require a distributed lock (e.g. MySQL GET_LOCK / advisory lock)
// around the same procedures before horizontal scaling.
import { withTransaction } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { logger } from '../utils/logger.js';
import { mapQueueEntry, mapDepartment, mapHistory, diffMinutes } from '../utils/mappers.js';
import { engineService } from './engine.service.js';
import * as realtime from './realtime.service.js';
import * as dsaService from './dsa.service.js';
import * as auditService from './audit.service.js';
import * as queueRepo from '../repositories/queue.repo.js';
import * as departmentRepo from '../repositories/department.repo.js';
import * as visitRepo from '../repositories/visit.repo.js';
import * as appointmentRepo from '../repositories/appointment.repo.js';
import * as patientRepo from '../repositories/patient.repo.js';
import * as sequenceRepo from '../repositories/sequence.repo.js';
import * as doctorRepo from '../repositories/doctor.repo.js';
import * as recordRepo from '../repositories/record.repo.js';
import * as notificationRepo from '../repositories/notification.repo.js';
import { allocateVisitCode } from './visit.service.js';

// ------------------------------------------------------------------ helpers
const pad3 = (n) => String(n).padStart(3, '0');
const compactDate = (date) => date.replaceAll('-', '');
const label = (code, tokenNumber) => `${code}-${pad3(tokenNumber)}`;

export function assertEngineReady() {
  if (!engineService.isReady()) {
    throw new ApiError(
      503,
      'ENGINE_UNAVAILABLE',
      'Queue scheduling is temporarily unavailable until the C++ engine is ready and reconciled with MySQL. Please retry shortly.',
      { engineState: engineService.getStatus().state }
    );
  }
}

// --------------------------------------------------- per-department mutexes
const departmentLocks = new Map();

function acquireDepartmentLock(departmentId, work) {
  const previous = departmentLocks.get(departmentId) ?? Promise.resolve();
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => gate);
  departmentLocks.set(departmentId, tail);
  return previous.then(work).finally(() => {
    release();
    if (departmentLocks.get(departmentId) === tail) departmentLocks.delete(departmentId);
  });
}

/** Run work while holding locks for all listed departments (always acquired in ascending id order). */
function withDepartmentLocks(departmentIds, work) {
  const ids = [...new Set(departmentIds.map(Number))].sort((a, b) => a - b);
  const run = (index) => (index >= ids.length ? work() : acquireDepartmentLock(ids[index], () => run(index + 1)));
  return run(0);
}

// ------------------------------------------------------- heap reconciliation
function rebuildEntries(rows, departmentId) {
  return rows.map((row) => ({
    departmentId,
    queueEntryId: row.token_id,
    patientId: Number(row.patient_id),
    visitId: Number(row.visit_id),
    tokenNumber: Number(row.token_number),
    priorityLevel: Number(row.priority_level),
    arrivalSequence: Number(row.arrival_sequence),
  }));
}

async function rebuildDepartmentInternal(departmentId, rows, source) {
  const entries = rebuildEntries(rows, departmentId);
  const res = await engineService.request('rebuild', { departmentId, entries }, { internal: true });
  dsaService.recordTrace({
    command: 'rebuild',
    departmentId,
    trace: res.trace,
    summary: { heapSize: res.heapSize, entryCount: entries.length, source },
  });
  return res.heapSize;
}

/**
 * Rebuild ONE department heap from MySQL WAITING rows and verify the engine size.
 * Uses internal engine requests so it can run during startup/recovery.
 */
export async function reconcileDepartment(departmentId) {
  const rows = await queueRepo.listWaitingForRebuild(departmentId);
  const heapSize = await rebuildDepartmentInternal(departmentId, rows, 'reconcile');
  const stats = await engineService.request('stats', {}, { internal: true });
  const deptStats = (stats.departments ?? []).find((d) => Number(d.departmentId) === Number(departmentId));
  const engineSize = deptStats ? Number(deptStats.size) : 0;
  if (engineSize !== rows.length || Number(heapSize) !== rows.length || !stats.heapValid) {
    throw new Error(`Reconciliation mismatch for department ${departmentId}: engine=${engineSize} db=${rows.length}`);
  }
  return { heapSize };
}

/**
 * Full reconciliation: rebuild every department heap from MySQL WAITING entries,
 * clear engine departments that no longer have waiting rows, then compare engine
 * stats with database counts. Registered as the engine startup/recovery reconciler.
 */
export async function reconcileAll() {
  const rows = await queueRepo.listAllWaitingForRebuild();
  const byDept = new Map();
  for (const row of rows) {
    const deptId = Number(row.department_id);
    if (!byDept.has(deptId)) byDept.set(deptId, []);
    byDept.get(deptId).push(row);
  }
  const before = await engineService.request('stats', {}, { internal: true });
  const engineDepts = new Map((before.departments ?? []).map((d) => [Number(d.departmentId), Number(d.size)]));

  let rebuilt = 0;
  for (const [deptId, deptRows] of byDept.entries()) {
    await rebuildDepartmentInternal(deptId, deptRows, 'reconcile_all');
    rebuilt += 1;
  }
  for (const [deptId, size] of engineDepts.entries()) {
    if (size > 0 && !byDept.has(deptId)) {
      await rebuildDepartmentInternal(deptId, [], 'reconcile_all_clear');
      rebuilt += 1;
    }
  }

  // Verify engine sizes against MySQL waiting counts.
  const after = await engineService.request('stats', {}, { internal: true });
  const afterMap = new Map((after.departments ?? []).map((d) => [Number(d.departmentId), Number(d.size)]));
  const allDepts = new Set([...byDept.keys(), ...afterMap.keys(), ...engineDepts.keys()]);
  const mismatches = [];
  for (const deptId of allDepts) {
    const dbCount = byDept.get(deptId)?.length ?? 0;
    const engineCount = afterMap.get(deptId) ?? 0;
    if (dbCount !== engineCount) mismatches.push({ departmentId: deptId, dbWaiting: dbCount, engineSize: engineCount });
  }
  if (mismatches.length > 0 || !after.heapValid) {
    throw new Error(`Heap reconciliation verification failed: ${JSON.stringify(mismatches)} heapValid=${after.heapValid}`);
  }
  logger.info('Heap reconciliation complete', { departmentsRebuilt: rebuilt, waitingEntries: rows.length, totalEntries: Number(after.totalEntries) });
  return { departmentsRebuilt: rebuilt, waitingEntries: rows.length, totalEntries: Number(after.totalEntries), heapValid: Boolean(after.heapValid) };
}

async function reconcileAfterFailure(departmentIds, cause, context = {}) {
  logger.error('Scheduling engine step failed; reconciling heaps from MySQL', {
    code: cause?.code,
    message: cause?.message,
    context,
  });
  try {
    for (const deptId of departmentIds) await reconcileDepartment(deptId);
    logger.info('Heap reconciliation succeeded after engine failure', { departmentIds, context });
    return true;
  } catch (err) {
    logger.error('Heap reconciliation failed; blocking scheduling until recovery completes', {
      message: err?.message,
      code: err?.code,
      context,
    });
    engineService.markUnavailable(`reconciliation failed: ${err?.message ?? 'unknown error'}`);
    return false;
  }
}

function savedButUnavailable(message, details) {
  return new ApiError(503, 'ENGINE_UNAVAILABLE', message, { saved: true, ...details });
}

// ------------------------------------------------------------ event helpers
async function buildStaffQueuePayload(departmentId) {
  const view = await getQueueView(departmentId);
  return {
    departmentId,
    waiting: view.waiting,
    called: view.called,
    inConsultation: view.inConsultation,
    lastCalled: view.lastCalled,
    heapSize: view.heap.size,
    updatedAt: view.generatedAt,
  };
}

async function buildPublicDepartment(dept, levelsMap = null) {
  const levels = levelsMap ?? new Map((await queueRepo.priorityLevels()).map((l) => [Number(l.level), l]));
  const ordered = await engineService.request('list_ordered', { departmentId: Number(dept.id) });
  const active = await queueRepo.listByDepartmentAndStatus(Number(dept.id), ['CALLED', 'IN_CONSULTATION'], 'called_time_desc');
  const nowServing = active.map((r) => ({
    tokenNumber: Number(r.token_number),
    tokenLabel: label(dept.code, r.token_number),
    room: r.assigned_doctor_room ?? null,
    status: r.status,
  }));
  const waiting = ordered.ordered.map((e) => {
    const level = levels.get(Number(e.priorityLevel));
    return {
      tokenNumber: Number(e.tokenNumber),
      tokenLabel: label(dept.code, e.tokenNumber),
      priorityLevel: Number(e.priorityLevel),
      priorityName: e.priorityName,
      priorityColor: level?.color ?? null,
    };
  });
  return {
    departmentId: Number(dept.id),
    code: dept.code,
    name: dept.name,
    nowServing,
    waiting,
    waitingCount: waiting.length,
  };
}

async function publishDepartmentUpdate(departmentId) {
  try {
    if (!engineService.isReady()) return;
    const staffPayload = await buildStaffQueuePayload(departmentId);
    let publicPayload = null;
    try {
      const dept = await departmentRepo.findById(departmentId);
      if (dept && dept.is_active) publicPayload = await buildPublicDepartment(dept);
    } catch (err) {
      logger.warn('Could not build public queue payload', { departmentId, message: err.message });
    }
    realtime.publishQueueUpdate(departmentId, staffPayload, publicPayload);
  } catch (err) {
    logger.warn('Could not publish queue update', { departmentId, message: err.message });
  }
}

// ------------------------------------------------------------------- views
/** Non-destructive peek of the next patient to be served (C++ engine `peek`). */
async function peekTop(departmentId) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await engineService.request('peek', { departmentId });
      return res.entry;
    } catch (err) {
      if (err.fromEngine && err.code === 'QUEUE_EMPTY') {
        const dbWaiting = await queueRepo.countWaiting(departmentId);
        if (dbWaiting > 0 && attempt === 0) {
          // The heap is stale (MySQL has waiting rows but the engine is empty): rebuild and retry.
          const ok = await reconcileAfterFailure([departmentId], err, { departmentId, reason: 'heap was empty while MySQL had waiting entries' });
          if (!ok) throw new ApiError(503, 'ENGINE_UNAVAILABLE', 'Queue scheduling is unavailable until heap reconciliation completes.');
          continue;
        }
        return null;
      }
      throw err;
    }
  }
  return null;
}

/** Live departmental queue view. `waiting` is in real C++ service order (list_ordered). */
export async function getQueueView(departmentId) {
  assertEngineReady();
  const dept = await departmentRepo.findById(departmentId);
  if (!dept) throw new ApiError(404, 'NOT_FOUND', 'Department was not found.');
  const ordered = await engineService.request('list_ordered', { departmentId });
  const snapshot = await engineService.request('heap_snapshot', { departmentId });
  const tokenIds = ordered.ordered.map((e) => e.queueEntryId);
  const rows = await queueRepo.listByTokenIds(tokenIds);
  const byToken = new Map(rows.map((r) => [r.token_id, r]));

  const waiting = ordered.ordered.map((e, index) => {
    const row = byToken.get(e.queueEntryId);
    const heapIndex = snapshot.indexMap?.[e.queueEntryId] ?? null;
    if (row) return { ...mapQueueEntry(row), position: index + 1, heapIndex };
    return {
      id: null,
      tokenId: e.queueEntryId,
      tokenNumber: Number(e.tokenNumber),
      visitId: Number(e.visitId),
      departmentId,
      patientId: Number(e.patientId),
      patientCode: null,
      patientName: null,
      priorityLevel: Number(e.priorityLevel),
      priorityName: e.priorityName,
      priorityColor: null,
      arrivalSequence: Number(e.arrivalSequence),
      status: 'WAITING',
      waitMinutes: null,
      position: index + 1,
      heapIndex,
    };
  });

  const calledRows = await queueRepo.listByDepartmentAndStatus(departmentId, ['CALLED'], 'called_time_desc');
  const inConsultRows = await queueRepo.listByDepartmentAndStatus(departmentId, ['IN_CONSULTATION'], 'consultation_start_asc');
  const last = await queueRepo.lastCalled(departmentId);
  const levels = await queueRepo.priorityLevels();

  return {
    department: mapDepartment(dept),
    waiting,
    called: calledRows.map(mapQueueEntry),
    inConsultation: inConsultRows.map(mapQueueEntry),
    lastCalled: last ? mapQueueEntry(last) : null,
    heap: { size: snapshot.size, valid: snapshot.valid, array: snapshot.array },
    priorityLevels: levels.map((l) => ({ level: Number(l.level), name: l.name, color: l.color })),
    waitingCount: waiting.length,
    generatedAt: new Date().toISOString(),
  };
}

/** Non-destructive next patient (from the engine). Never mutates state. */
export async function getNext(departmentId) {
  assertEngineReady();
  const dept = await departmentRepo.findById(departmentId);
  if (!dept) throw new ApiError(404, 'NOT_FOUND', 'Department was not found.');
  const top = await peekTop(departmentId);
  if (!top) return { departmentId, next: null };
  const row = await queueRepo.findByTokenId(top.queueEntryId);
  if (row) return { departmentId, next: mapQueueEntry(row) };
  return {
    departmentId,
    next: {
      id: null,
      tokenId: top.queueEntryId,
      patientId: Number(top.patientId),
      visitId: Number(top.visitId),
      tokenNumber: Number(top.tokenNumber),
      departmentId,
      priorityLevel: Number(top.priorityLevel),
      priorityName: top.priorityName,
      arrivalSequence: Number(top.arrivalSequence),
      status: 'WAITING',
      patientName: null,
      patientCode: null,
    },
  };
}

// ---------------------------------------------------------------- check-in
/**
 * Check a patient into a department queue.
 * Input: { visitId? , appointmentId?, patientId?, departmentId, chiefComplaint? }.
 * Creates the visit when patientId is given (walk-in). The queue entry always
 * starts at Routine (1); clinical staff assign or change priorities separately.
 */
export async function checkIn(input, actor, meta = {}) {
  const departmentId = Number(input.departmentId);
  return withDepartmentLocks([departmentId], async () => {
    assertEngineReady();

    const created = await withTransaction(async (conn) => {
      const dept = await departmentRepo.findByIdForUpdate(conn, departmentId);
      if (!dept) throw new ApiError(404, 'NOT_FOUND', 'Department was not found.');
      if (!dept.is_active) throw new ApiError(409, 'DEPARTMENT_INACTIVE', 'Department is inactive and cannot accept patients.');

      const { date, now } = await sequenceRepo.currentDate(conn);
      let patientId;
      let visitId;
      let appointmentId = null;

      if (input.appointmentId) {
        const appt = await appointmentRepo.lockById(conn, input.appointmentId);
        if (!appt) throw new ApiError(404, 'NOT_FOUND', 'Appointment was not found.');
        if (appt.status !== 'BOOKED') throw ApiError.invalidTransition(`Only BOOKED appointments can be checked in (current status: ${appt.status}).`);
        const existingVisit = await visitRepo.findByAppointmentId(conn, appt.id);
        if (existingVisit) throw new ApiError(409, 'DUPLICATE_ACTIVE_QUEUE_ENTRY', 'This appointment already has a linked visit.', { visitId: Number(existingVisit.id) });
        appointmentId = Number(appt.id);
        patientId = Number(appt.patient_id);
        await appointmentRepo.update(conn, appointmentId, { status: 'CHECKED_IN', checkedInAt: now });
        const visitCode = await allocateVisitCode(conn, date);
        visitId = await visitRepo.create(conn, {
          visitCode,
          patientId,
          appointmentId,
          visitDate: date,
          chiefComplaint: appt.reason ?? null,
          createdBy: actor.id,
        });
      } else if (input.visitId) {
        const visit = await visitRepo.lockById(conn, input.visitId);
        if (!visit) throw new ApiError(404, 'NOT_FOUND', 'Visit was not found.');
        if (visit.status !== 'OPEN') throw ApiError.invalidTransition(`Visit ${visit.visit_code} is closed and cannot be checked in.`);
        visitId = Number(visit.id);
        patientId = Number(visit.patient_id);
      } else if (input.patientId) {
        const patient = await patientRepo.lockById(conn, input.patientId);
        if (!patient) throw new ApiError(404, 'NOT_FOUND', 'Patient was not found.');
        patientId = Number(patient.id);
        // Reject a duplicate walk-in before creating a new visit for the same patient.
        const existingActive = await queueRepo.findActiveByPatientAndDepartment(conn, patientId, departmentId);
        if (existingActive) {
          throw new ApiError(409, 'DUPLICATE_ACTIVE_QUEUE_ENTRY', 'This patient already has an active queue entry in this department.', {
            queueEntryId: Number(existingActive.id),
            tokenId: existingActive.token_id,
            status: existingActive.status,
          });
        }
        const visitCode = await allocateVisitCode(conn, date);
        visitId = await visitRepo.create(conn, {
          visitCode,
          patientId,
          appointmentId: null,
          visitDate: date,
          chiefComplaint: input.chiefComplaint ? input.chiefComplaint.trim() : null,
          createdBy: actor.id,
        });
      } else {
        throw ApiError.badRequest('Provide visitId, appointmentId or patientId for check-in.');
      }

      const active = await queueRepo.findActiveByVisitAndDepartment(conn, visitId, departmentId);
      if (active) {
        throw new ApiError(409, 'DUPLICATE_ACTIVE_QUEUE_ENTRY', 'This visit already has an active queue entry in this department.', {
          queueEntryId: Number(active.id),
          tokenId: active.token_id,
          status: active.status,
        });
      }

      const tokenNumber = await queueRepo.nextTokenNumber(conn, departmentId, date);
      const arrivalSequence = await sequenceRepo.nextArrival(conn);
      const tokenId = `${dept.code}-${compactDate(date)}-${pad3(tokenNumber)}`;
      const priorityLevel = 1;
      const reason = 'Default routine priority at check-in (fictional demo)';
      const entryId = await queueRepo.insertEntry(conn, {
        tokenId,
        tokenNumber,
        tokenDate: date,
        visitId,
        departmentId,
        priorityLevel,
        arrivalSequence,
        status: 'WAITING',
        checkInTime: now,
        priorityReason: reason,
        prioritySetBy: actor.id,
        createdBy: actor.id,
      });
      await queueRepo.insertHistory(conn, {
        queueEntryId: entryId,
        previousPriority: null,
        newPriority: priorityLevel,
        changeType: 'INITIAL_ASSIGNMENT',
        reason,
        changedBy: actor.id,
      });
      await auditService.record(conn, {
        userId: actor.id,
        action: 'QUEUE_CHECKED_IN',
        entityType: 'QUEUE_ENTRY',
        entityId: tokenId,
        description: `Checked in patient and generated token ${tokenId}`,
        metadata: { entryId, departmentId, visitId, appointmentId, priorityLevel, arrivalSequence },
        ipAddress: meta.ip,
      });

      return { entryId, tokenId, tokenNumber, tokenDate: date, visitId, appointmentId, patientId, priorityLevel, arrivalSequence, checkInTime: now, dept };
    });

    // Apply the mutation to the C++ heap AFTER the database commit.
    const engineEntry = {
      departmentId,
      queueEntryId: created.tokenId,
      patientId: Number(created.patientId),
      visitId: Number(created.visitId),
      tokenNumber: Number(created.tokenNumber),
      priorityLevel: created.priorityLevel,
      arrivalSequence: Number(created.arrivalSequence),
    };
    let reconciled = false;
    try {
      const res = await engineService.request('insert', engineEntry);
      dsaService.recordTrace({
        command: 'insert',
        departmentId,
        trace: res.trace,
        summary: { queueEntryId: created.tokenId, position: res.position, heapSize: res.heapSize, movedUp: res.movedUp, source: 'check_in' },
        actorId: actor.id,
      });
    } catch (err) {
      reconciled = await reconcileAfterFailure([departmentId], err, { departmentId, tokenId: created.tokenId, command: 'insert' });
      if (!reconciled) {
        throw savedButUnavailable(
          'Check-in was saved, but queue scheduling is unavailable until heap reconciliation completes.',
          { departmentId, tokenId: created.tokenId, entryId: Number(created.entryId), visitId: Number(created.visitId) }
        );
      }
    }

    await publishDepartmentUpdate(departmentId);
    const entryRow = await queueRepo.findByTokenId(created.tokenId);
    const entry = mapQueueEntry(entryRow);
    const patient = await patientRepo.findById(created.patientId);
    return {
      entry,
      patient: patient ? { id: Number(patient.id), patientCode: patient.patient_code, fullName: patient.full_name } : null,
      reconciled,
    };
  });
}

// --------------------------------------------------------------- call-next
/**
 * Call the next patient (WAITING -> CALLED). The next patient comes from the C++
 * engine (`peek`); the matching row is locked and updated in MySQL, then the entry
 * is extracted from the heap. Calling does NOT complete the consultation.
 */
export async function callNext(departmentId, actor, input = {}, meta = {}) {
  return withDepartmentLocks([departmentId], async () => {
    assertEngineReady();
    const dept = await departmentRepo.findById(departmentId);
    if (!dept) throw new ApiError(404, 'NOT_FOUND', 'Department was not found.');
    if (!dept.is_active) throw new ApiError(409, 'DEPARTMENT_INACTIVE', 'Department is inactive; patients cannot be called.');

    let doctorId = null;
    if (input.doctorId !== undefined && input.doctorId !== null) {
      const doctor = await doctorRepo.findById(input.doctorId);
      if (!doctor) throw new ApiError(404, 'NOT_FOUND', 'Doctor was not found.');
      if (Number(doctor.department_id) !== departmentId) throw ApiError.badRequest('The selected doctor does not belong to this department.');
      doctorId = Number(doctor.id);
    } else if (actor.role === 'DOCTOR' && actor.doctorId) {
      doctorId = actor.doctorId;
    }

    let called = null;
    for (let attempt = 0; attempt < 2 && !called; attempt += 1) {
      const top = await peekTop(departmentId);
      if (!top) break;

      let stale = false;
      called = await withTransaction(async (conn) => {
        const row = await queueRepo.lockByTokenId(conn, top.queueEntryId);
        if (!row || Number(row.department_id) !== departmentId || row.status !== 'WAITING') {
          stale = true;
          return null;
        }
        const { now } = await sequenceRepo.currentDate(conn);
        const assignedDoctorId = doctorId ?? (row.assigned_doctor_id != null ? Number(row.assigned_doctor_id) : null);
        const updated = await queueRepo.updateEntry(conn, row.id, {
          status: 'CALLED',
          calledTime: now,
          assignedDoctorId,
        });
        if (updated !== 1) {
          stale = true;
          return null;
        }
        await auditService.record(conn, {
          userId: actor.id,
          action: 'PATIENT_CALLED',
          entityType: 'QUEUE_ENTRY',
          entityId: row.token_id,
          description: `Called token ${row.token_id} (priority ${row.priority_level})`,
          metadata: { entryId: Number(row.id), departmentId, doctorId: assignedDoctorId },
          ipAddress: meta.ip,
        });
        return { ...row, status: 'CALLED', called_time: now, assigned_doctor_id: assignedDoctorId };
      });

      if (stale || !called) {
        called = null;
        const ok = await reconcileAfterFailure([departmentId], new Error('Engine top entry is stale compared to MySQL'), { departmentId, topToken: top.queueEntryId });
        if (!ok) throw new ApiError(503, 'ENGINE_UNAVAILABLE', 'Queue scheduling is unavailable until heap reconciliation completes.');
      }
    }

    if (!called) throw new ApiError(409, 'QUEUE_EMPTY', 'No patients are waiting in this department.');

    let engineInfo = null;
    try {
      const res = await engineService.request('extract', { departmentId });
      if (res.entry.queueEntryId !== called.token_id) {
        throw new Error(`Engine extracted ${res.entry.queueEntryId} but MySQL called ${called.token_id}.`);
      }
      engineInfo = { heapSize: res.heapSize, trace: res.trace };
      dsaService.recordTrace({
        command: 'extract',
        departmentId,
        trace: res.trace,
        summary: { queueEntryId: res.entry.queueEntryId, tokenNumber: Number(res.entry.tokenNumber), heapSize: res.heapSize, source: 'call_next' },
        actorId: actor.id,
      });
    } catch (err) {
      const ok = await reconcileAfterFailure([departmentId], err, { departmentId, tokenId: called.token_id, command: 'extract' });
      if (!ok) {
        throw savedButUnavailable(
          'The call was saved, but queue scheduling is unavailable until heap reconciliation completes.',
          { departmentId, entryId: Number(called.id), tokenId: called.token_id }
        );
      }
    }

    const entry = mapQueueEntry(await queueRepo.findByTokenId(called.token_id));
    const publicInfo = {
      departmentId,
      tokenNumber: entry.tokenNumber,
      tokenLabel: label(entry.departmentCode, entry.tokenNumber),
      room: entry.assignedDoctorRoom ?? null,
      status: 'CALLED',
    };
    realtime.publishQueueCalled(departmentId, { ...publicInfo, tokenId: entry.tokenId, entry }, publicInfo, entry.patientId);
    await publishDepartmentUpdate(departmentId);
    try {
      const patient = await patientRepo.findById(entry.patientId);
      if (patient?.user_id) {
        const nid = await notificationRepo.create(null, {
          userId: Number(patient.user_id),
          title: `Token ${publicInfo.tokenLabel} called`,
          message: `Please proceed${entry.assignedDoctorRoom ? ` to Room ${entry.assignedDoctorRoom}` : ''} for your consultation.`,
          type: 'SUCCESS',
          link: '/patient/token.html',
        });
        realtime.publishNotification({ userId: Number(patient.user_id), notification: { id: nid, title: `Token ${publicInfo.tokenLabel} called`, type: 'SUCCESS' } });
      }
    } catch {
      /* notification error must not fail call-next */
    }

    return { entry, heapSize: engineInfo?.heapSize ?? null, trace: engineInfo?.trace ?? null };
  });
}

// ----------------------------------------------------------- update priority
/**
 * Change priority (ADMIN with documented clinical authorization OR explicit
 * academic demo scenario). Updates the C++ Max Heap for WAITING entries.
 */
export async function updatePriority(entryId, input, actor, meta = {}) {
  if (actor.role !== 'ADMIN') {
    throw new ApiError(403, 'FORBIDDEN', 'Only administrators recording authorised clinical assessments may change priority.');
  }
  const isDemoScenario = Boolean(input.isDemoScenario);
  const clinicalAuthorizer = input.clinicalAuthorizer ? String(input.clinicalAuthorizer).trim().replace(/\s+/g, ' ') : '';
  if (!isDemoScenario && clinicalAuthorizer.length < 3) {
    throw ApiError.badRequest('Enter the authorizing clinical professional name/ID, or mark this as a fictional demo scenario.');
  }
  const reason = input.reason.trim().replace(/\s+/g, ' ');
  if (reason.length < 5) throw ApiError.badRequest('A reason of at least 5 characters is required.');
  const newPriority = Number(input.priorityLevel);

  const pre = await queueRepo.findById(entryId);
  if (!pre) throw new ApiError(404, 'NOT_FOUND', 'Queue entry was not found.');
  const departmentId = Number(pre.department_id);

  return withDepartmentLocks([departmentId], async () => {
    const changed = await withTransaction(async (conn) => {
      const row = await queueRepo.lockById(conn, entryId);
      if (!row) throw new ApiError(404, 'NOT_FOUND', 'Queue entry was not found.');
      if (!['WAITING', 'CALLED'].includes(row.status)) {
        throw ApiError.invalidTransition(`Priority cannot be changed while the entry is ${row.status}.`);
      }
      if (row.status === 'WAITING') assertEngineReady();
      const previousPriority = Number(row.priority_level);
      if (previousPriority === newPriority) {
        throw new ApiError(409, 'CONFLICT', `The entry already has priority ${newPriority}.`);
      }
      const changeType = newPriority > previousPriority ? 'ESCALATION' : 'DE-ESCALATION';
      const { now } = await sequenceRepo.currentDate(conn);
      await queueRepo.updateEntry(conn, row.id, {
        priorityLevel: newPriority,
        priorityReason: reason,
        prioritySetBy: actor.id,
      });
      await queueRepo.insertHistory(conn, {
        queueEntryId: row.id,
        previousPriority,
        newPriority,
        changeType,
        reason,
        clinicalAuthorizer: isDemoScenario ? 'Fictional Academic Demo' : clinicalAuthorizer,
        isDemoScenario,
        changedBy: actor.id,
      });
      await auditService.record(conn, {
        userId: actor.id,
        action: changeType === 'ESCALATION' ? 'PRIORITY_ESCALATED' : 'PRIORITY_DE_ESCALATED',
        entityType: 'QUEUE_ENTRY',
        entityId: row.token_id,
        description: `${isDemoScenario ? '[DEMO] ' : ''}Priority ${previousPriority} -> ${newPriority}: ${reason}`,
        metadata: { entryId: Number(row.id), departmentId, from: previousPriority, to: newPriority, changeType, reason, clinicalAuthorizer: isDemoScenario ? 'DEMO' : clinicalAuthorizer, isDemoScenario },
        ipAddress: meta.ip,
      });
      return { row, previousPriority, newPriority, changeType, now };
    });

    let engineResult = null;
    let reconciled = false;
    if (changed.row.status === 'WAITING') {
      try {
        const res = await engineService.request('update_priority', {
          departmentId,
          queueEntryId: changed.row.token_id,
          priorityLevel: changed.newPriority,
        });
        engineResult = res;
        dsaService.recordTrace({
          command: 'update_priority',
          departmentId,
          trace: res.trace,
          summary: {
            queueEntryId: changed.row.token_id,
            previousPriority: res.previousPriority,
            priorityLevel: Number(res.entry.priorityLevel),
            previousPosition: res.previousPosition,
            position: res.position,
            movedUp: res.movedUp,
            heapSize: res.heapSize,
            changeType: changed.changeType,
            reason,
          },
          actorId: actor.id,
        });
      } catch (err) {
        reconciled = await reconcileAfterFailure([departmentId], err, { departmentId, tokenId: changed.row.token_id, command: 'update_priority' });
        if (!reconciled) {
          throw savedButUnavailable(
            'The priority change was saved, but queue scheduling is unavailable until heap reconciliation completes.',
            { departmentId, entryId: Number(changed.row.id), tokenId: changed.row.token_id }
          );
        }
      }
    }

    const entry = mapQueueEntry(await queueRepo.findById(changed.row.id));
    realtime.publishPriorityChanged(
      departmentId,
      {
        departmentId,
        tokenId: entry.tokenId,
        tokenNumber: entry.tokenNumber,
        previousPriority: changed.previousPriority,
        priorityLevel: changed.newPriority,
        changeType: changed.changeType,
        changedByRole: actor.role,
        changedByName: actor.fullName,
        clinicalAuthorizer: isDemoScenario ? 'Fictional Academic Demo' : clinicalAuthorizer,
        isDemoScenario,
        reason,
      },
      entry.patientId
    );
    await publishDepartmentUpdate(departmentId);

    return {
      entry,
      previousPriority: changed.previousPriority,
      priorityLevel: changed.newPriority,
      changeType: changed.changeType,
      reason,
      reconciled,
      engine: engineResult
        ? {
            previousPosition: engineResult.previousPosition,
            position: engineResult.position,
            movedUp: engineResult.movedUp,
            heapSize: engineResult.heapSize,
            trace: engineResult.trace,
          }
        : null,
    };
  });
}

// ------------------------------------------------------ consultation lifecycle
/** CALLED -> IN_CONSULTATION. */
export async function startConsultation(entryId, actor, meta = {}) {
  const pre = await queueRepo.findById(entryId);
  if (!pre) throw new ApiError(404, 'NOT_FOUND', 'Queue entry was not found.');
  const departmentId = Number(pre.department_id);

  return withDepartmentLocks([departmentId], async () => {
    await withTransaction(async (conn) => {
      const row = await queueRepo.lockById(conn, entryId);
      if (!row) throw new ApiError(404, 'NOT_FOUND', 'Queue entry was not found.');
      if (row.status !== 'CALLED') {
        throw ApiError.invalidTransition(`Only a CALLED entry can start a consultation (current status: ${row.status}).`);
      }
      const { now } = await sequenceRepo.currentDate(conn);
      const assignedDoctorId = row.assigned_doctor_id != null
        ? Number(row.assigned_doctor_id)
        : actor.role === 'DOCTOR' && actor.doctorId
          ? actor.doctorId
          : null;
      await queueRepo.updateEntry(conn, row.id, {
        status: 'IN_CONSULTATION',
        consultationStartTime: now,
        assignedDoctorId,
      });
      await auditService.record(conn, {
        userId: actor.id,
        action: 'CONSULTATION_STARTED',
        entityType: 'QUEUE_ENTRY',
        entityId: row.token_id,
        description: `Consultation started for token ${row.token_id}`,
        metadata: { entryId: Number(row.id), departmentId, doctorId: assignedDoctorId },
        ipAddress: meta.ip,
      });
    });

    await publishDepartmentUpdate(departmentId);
    return { entry: mapQueueEntry(await queueRepo.findById(entryId)) };
  });
}

/** CALLED or IN_CONSULTATION -> COMPLETED. Optional notes create a medical record. */
export async function completeConsultation(entryId, input, actor, meta = {}) {
  const pre = await queueRepo.findById(entryId);
  if (!pre) throw new ApiError(404, 'NOT_FOUND', 'Queue entry was not found.');
  const departmentId = Number(pre.department_id);
  const notes = input.notes && String(input.notes).trim().length > 0 ? String(input.notes).trim() : null;

  return withDepartmentLocks([departmentId], async () => {
    const completed = await withTransaction(async (conn) => {
      const row = await queueRepo.lockById(conn, entryId);
      if (!row) throw new ApiError(404, 'NOT_FOUND', 'Queue entry was not found.');
      if (!['CALLED', 'IN_CONSULTATION'].includes(row.status)) {
        throw ApiError.invalidTransition(`Only a CALLED or IN_CONSULTATION entry can be completed (current status: ${row.status}).`);
      }
      const { now } = await sequenceRepo.currentDate(conn);
      await queueRepo.updateEntry(conn, row.id, { status: 'COMPLETED', completionTime: now });

      let recordId = null;
      if (notes) {
        const doctorId = actor.role === 'DOCTOR' ? actor.doctorId : row.assigned_doctor_id != null ? Number(row.assigned_doctor_id) : null;
        recordId = await recordRepo.create(conn, {
          visitId: Number(row.visit_id),
          doctorId,
          recordType: 'CONSULTATION_NOTE',
          title: 'Consultation note',
          content: notes,
          createdBy: actor.id,
        });
      }
      await auditService.record(conn, {
        userId: actor.id,
        action: 'CONSULTATION_COMPLETED',
        entityType: 'QUEUE_ENTRY',
        entityId: row.token_id,
        description: `Consultation completed for token ${row.token_id}`,
        metadata: { entryId: Number(row.id), departmentId, recordId },
        ipAddress: meta.ip,
      });
      return { tokenId: row.token_id, tokenNumber: Number(row.token_number) };
    });

    const entry = mapQueueEntry(await queueRepo.findById(entryId));
    const publicInfo = {
      departmentId,
      tokenNumber: entry.tokenNumber,
      tokenLabel: label(entry.departmentCode, entry.tokenNumber),
      status: 'COMPLETED',
    };
    realtime.publishEntryCompleted(departmentId, { ...publicInfo, tokenId: entry.tokenId, entry }, publicInfo, entry.patientId);
    await publishDepartmentUpdate(departmentId);
    return { entry };
  });
}

/** CALLED -> WAITING (patient did not respond). Re-inserted into the heap with the original arrival sequence. */
export async function requeueEntry(entryId, actor, meta = {}) {
  const pre = await queueRepo.findById(entryId);
  if (!pre) throw new ApiError(404, 'NOT_FOUND', 'Queue entry was not found.');
  const departmentId = Number(pre.department_id);

  return withDepartmentLocks([departmentId], async () => {
    assertEngineReady();
    const row = await withTransaction(async (conn) => {
      const current = await queueRepo.lockById(conn, entryId);
      if (!current) throw new ApiError(404, 'NOT_FOUND', 'Queue entry was not found.');
      if (current.status !== 'CALLED') {
        throw ApiError.invalidTransition(`Only a CALLED entry can be returned to the queue (current status: ${current.status}).`);
      }
      await queueRepo.updateEntry(conn, current.id, { status: 'WAITING', calledTime: null, assignedDoctorId: null });
      await auditService.record(conn, {
        userId: actor.id,
        action: 'QUEUE_REQUEUED',
        entityType: 'QUEUE_ENTRY',
        entityId: current.token_id,
        description: `Token ${current.token_id} returned to the waiting queue`,
        metadata: { entryId: Number(current.id), departmentId },
        ipAddress: meta.ip,
      });
      return current;
    });

    let reconciled = false;
    try {
      const res = await engineService.request('insert', {
        departmentId,
        queueEntryId: row.token_id,
        patientId: Number(pre.patient_id),
        visitId: Number(row.visit_id),
        tokenNumber: Number(row.token_number),
        priorityLevel: Number(row.priority_level),
        arrivalSequence: Number(row.arrival_sequence),
      });
      dsaService.recordTrace({
        command: 'insert',
        departmentId,
        trace: res.trace,
        summary: { queueEntryId: row.token_id, position: res.position, heapSize: res.heapSize, movedUp: res.movedUp, source: 'requeue' },
        actorId: actor.id,
      });
    } catch (err) {
      reconciled = await reconcileAfterFailure([departmentId], err, { departmentId, tokenId: row.token_id, command: 'insert' });
      if (!reconciled) {
        throw savedButUnavailable('The entry was returned to the queue, but scheduling is unavailable until heap reconciliation completes.', {
          departmentId,
          entryId: Number(row.id),
          tokenId: row.token_id,
        });
      }
    }
    await publishDepartmentUpdate(departmentId);
    return { entry: mapQueueEntry(await queueRepo.findById(entryId)), reconciled };
  });
}

// ------------------------------------------------------------------ transfer
/** Transfer a WAITING/CALLED entry to another active department (same priority, new token and arrival sequence). */
export async function transferEntry(entryId, input, actor, meta = {}) {
  const pre = await queueRepo.findById(entryId);
  if (!pre) throw new ApiError(404, 'NOT_FOUND', 'Queue entry was not found.');
  const fromDepartmentId = Number(pre.department_id);
  const toDepartmentId = Number(input.toDepartmentId);
  if (fromDepartmentId === toDepartmentId) throw ApiError.badRequest('The target department must differ from the current department.');
  const reason = input.reason.trim().replace(/\s+/g, ' ');

  return withDepartmentLocks([fromDepartmentId, toDepartmentId], async () => {
    assertEngineReady();

    const moved = await withTransaction(async (conn) => {
      const row = await queueRepo.lockById(conn, entryId);
      if (!row) throw new ApiError(404, 'NOT_FOUND', 'Queue entry was not found.');
      if (!['WAITING', 'CALLED'].includes(row.status)) {
        throw ApiError.invalidTransition(`Only WAITING or CALLED entries can be transferred (current status: ${row.status}).`);
      }
      const target = await departmentRepo.findByIdForUpdate(conn, toDepartmentId);
      if (!target) throw new ApiError(404, 'NOT_FOUND', 'Target department was not found.');
      if (!target.is_active) throw new ApiError(409, 'DEPARTMENT_INACTIVE', 'Target department is inactive.');

      const duplicate = await queueRepo.findActiveByVisitAndDepartment(conn, row.visit_id, toDepartmentId);
      if (duplicate) {
        throw new ApiError(409, 'DUPLICATE_ACTIVE_QUEUE_ENTRY', 'This visit already has an active queue entry in the target department.', {
          queueEntryId: Number(duplicate.id),
          tokenId: duplicate.token_id,
        });
      }

      const { date, now } = await sequenceRepo.currentDate(conn);
      const tokenNumber = await queueRepo.nextTokenNumber(conn, toDepartmentId, date);
      const arrivalSequence = await sequenceRepo.nextArrival(conn);
      const newTokenId = `${target.code}-${compactDate(date)}-${pad3(tokenNumber)}`;
      const newEntryId = await queueRepo.insertEntry(conn, {
        tokenId: newTokenId,
        tokenNumber,
        tokenDate: date,
        visitId: row.visit_id,
        departmentId: toDepartmentId,
        priorityLevel: Number(row.priority_level),
        arrivalSequence,
        status: 'WAITING',
        checkInTime: now,
        priorityReason: reason,
        prioritySetBy: actor.id,
        createdBy: actor.id,
      });
      await queueRepo.insertHistory(conn, {
        queueEntryId: newEntryId,
        previousPriority: null,
        newPriority: Number(row.priority_level),
        changeType: 'INITIAL_ASSIGNMENT',
        reason,
        changedBy: actor.id,
      });
      await queueRepo.updateEntry(conn, row.id, { status: 'TRANSFERRED', transferredToEntryId: newEntryId });
      await auditService.record(conn, {
        userId: actor.id,
        action: 'QUEUE_TRANSFERRED',
        entityType: 'QUEUE_ENTRY',
        entityId: row.token_id,
        description: `Transferred token ${row.token_id} to ${newTokenId}`,
        metadata: {
          fromDepartmentId,
          toDepartmentId,
          fromEntryId: Number(row.id),
          toEntryId: newEntryId,
          fromTokenId: row.token_id,
          toTokenId: newTokenId,
          reason,
        },
        ipAddress: meta.ip,
      });
      return { oldRow: row, newEntryId, newTokenId, tokenNumber, tokenDate: date, arrivalSequence, priorityLevel: Number(row.priority_level), visitId: Number(row.visit_id) };
    });

    // Heap synchronisation: remove old (if it was in the heap), insert new. Reconcile both on any failure.
    let reconciled = false;
    try {
      if (moved.oldRow.status === 'WAITING') {
        try {
          const rm = await engineService.request('remove', { departmentId: fromDepartmentId, queueEntryId: moved.oldRow.token_id });
          dsaService.recordTrace({
            command: 'remove',
            departmentId: fromDepartmentId,
            trace: rm.trace,
            summary: { queueEntryId: moved.oldRow.token_id, heapSize: rm.heapSize, source: 'transfer_out' },
            actorId: actor.id,
          });
        } catch (err) {
          if (!(err.fromEngine && err.code === 'ENTRY_NOT_FOUND')) throw err;
          // Already missing from the source heap: rebuilding the source fixes any drift.
          await reconcileDepartment(fromDepartmentId);
        }
      }
      const ins = await engineService.request('insert', {
        departmentId: toDepartmentId,
        queueEntryId: moved.newTokenId,
        patientId: Number(pre.patient_id),
        visitId: moved.visitId,
        tokenNumber: moved.tokenNumber,
        priorityLevel: moved.priorityLevel,
        arrivalSequence: moved.arrivalSequence,
      });
      dsaService.recordTrace({
        command: 'insert',
        departmentId: toDepartmentId,
        trace: ins.trace,
        summary: { queueEntryId: moved.newTokenId, position: ins.position, heapSize: ins.heapSize, movedUp: ins.movedUp, source: 'transfer_in' },
        actorId: actor.id,
      });
    } catch (err) {
      reconciled = await reconcileAfterFailure([fromDepartmentId, toDepartmentId], err, {
        fromDepartmentId,
        toDepartmentId,
        fromTokenId: moved.oldRow.token_id,
        toTokenId: moved.newTokenId,
        command: 'transfer',
      });
      if (!reconciled) {
        throw savedButUnavailable('The transfer was saved, but queue scheduling is unavailable until heap reconciliation completes.', {
          fromDepartmentId,
          toDepartmentId,
          fromEntryId: Number(moved.oldRow.id),
          toEntryId: Number(moved.newEntryId),
          toTokenId: moved.newTokenId,
        });
      }
    }

    const oldEntry = mapQueueEntry(await queueRepo.findById(entryId));
    const newEntry = mapQueueEntry(await queueRepo.findByTokenId(moved.newTokenId));
    realtime.publishTransferred(
      fromDepartmentId,
      toDepartmentId,
      {
        fromDepartmentId,
        toDepartmentId,
        fromTokenId: oldEntry.tokenId,
        newTokenId: newEntry.tokenId,
        fromEntry: oldEntry,
        entry: newEntry,
        reason,
      },
      null,
      null,
      oldEntry.patientId
    );
    await publishDepartmentUpdate(fromDepartmentId);
    await publishDepartmentUpdate(toDepartmentId);

    return { from: { entry: oldEntry }, entry: newEntry, reconciled };
  });
}

// -------------------------------------------------------------------- cancel
/** Cancel a WAITING or CALLED entry (removed from the heap if it was WAITING). */
export async function cancelEntry(entryId, input, actor, meta = {}) {
  const pre = await queueRepo.findById(entryId);
  if (!pre) throw new ApiError(404, 'NOT_FOUND', 'Queue entry was not found.');
  const departmentId = Number(pre.department_id);
  const reason = input.reason.trim().replace(/\s+/g, ' ');

  return withDepartmentLocks([departmentId], async () => {
    const cancelled = await withTransaction(async (conn) => {
      const row = await queueRepo.lockById(conn, entryId);
      if (!row) throw new ApiError(404, 'NOT_FOUND', 'Queue entry was not found.');
      if (!['WAITING', 'CALLED'].includes(row.status)) {
        throw ApiError.invalidTransition(`Only WAITING or CALLED entries can be cancelled (current status: ${row.status}).`);
      }
      if (row.status === 'WAITING') assertEngineReady();
      await queueRepo.updateEntry(conn, row.id, { status: 'CANCELLED' });
      await auditService.record(conn, {
        userId: actor.id,
        action: 'QUEUE_CANCELLED',
        entityType: 'QUEUE_ENTRY',
        entityId: row.token_id,
        description: `Cancelled token ${row.token_id}: ${reason}`,
        metadata: { entryId: Number(row.id), departmentId, previousStatus: row.status, reason },
        ipAddress: meta.ip,
      });
      return row;
    });

    let reconciled = false;
    if (cancelled.status === 'WAITING') {
      try {
        const rm = await engineService.request('remove', { departmentId, queueEntryId: cancelled.token_id });
        dsaService.recordTrace({
          command: 'remove',
          departmentId,
          trace: rm.trace,
          summary: { queueEntryId: cancelled.token_id, heapSize: rm.heapSize, source: 'cancel' },
          actorId: actor.id,
        });
      } catch (err) {
        if (err.fromEngine && err.code === 'ENTRY_NOT_FOUND') {
          try {
            await reconcileDepartment(departmentId);
          } catch (recErr) {
            engineService.markUnavailable(`reconciliation failed: ${recErr?.message ?? 'unknown error'}`);
            throw savedButUnavailable('The cancellation was saved, but queue scheduling is unavailable until heap reconciliation completes.', {
              departmentId,
              entryId: Number(cancelled.id),
              tokenId: cancelled.token_id,
            });
          }
        } else {
          reconciled = await reconcileAfterFailure([departmentId], err, { departmentId, tokenId: cancelled.token_id, command: 'remove' });
          if (!reconciled) {
            throw savedButUnavailable('The cancellation was saved, but queue scheduling is unavailable until heap reconciliation completes.', {
              departmentId,
              entryId: Number(cancelled.id),
              tokenId: cancelled.token_id,
            });
          }
        }
      }
    }

    await publishDepartmentUpdate(departmentId);
    return { entry: mapQueueEntry(await queueRepo.findById(entryId)), reconciled };
  });
}

// ------------------------------------------------------------------- history
export async function getEntryHistory(entryId) {
  const entry = await queueRepo.findById(entryId);
  if (!entry) throw new ApiError(404, 'NOT_FOUND', 'Queue entry was not found.');
  const rows = await queueRepo.priorityHistory(entryId);
  return {
    entry: {
      id: Number(entry.id),
      tokenId: entry.token_id,
      tokenNumber: Number(entry.token_number),
      departmentId: Number(entry.department_id),
      departmentCode: entry.department_code,
      patientCode: entry.patient_code,
      patientName: entry.patient_name,
      priorityLevel: Number(entry.priority_level),
      priorityName: entry.priority_name,
      status: entry.status,
      checkInTime: entry.check_in_time,
      calledTime: entry.called_time ?? null,
      waitMinutes: diffMinutes(entry.check_in_time, entry.called_time ?? null),
    },
    history: rows.map(mapHistory),
  };
}

export async function getEntryByToken(tokenId) {
  const row = await queueRepo.findByTokenId(tokenId);
  if (!row) throw new ApiError(404, 'NOT_FOUND', 'Queue entry was not found.');
  return mapQueueEntry(row);
}

// ------------------------------------------------------------- public display
/** Sanitised live token data for ALL active departments (no patient or staff details). */
export async function getPublicDisplay() {
  assertEngineReady();
  const departments = await departmentRepo.listActive();
  const levels = new Map((await queueRepo.priorityLevels()).map((l) => [Number(l.level), l]));
  const result = [];
  for (const dept of departments) result.push(await buildPublicDepartment(dept, levels));
  return { generatedAt: new Date().toISOString(), departments: result };
}

/** Sanitised live token data for one active department code (e.g. CARD). */
export async function getPublicDepartment(code) {
  assertEngineReady();
  const dept = await departmentRepo.findByCode(String(code).trim().toUpperCase());
  if (!dept || !dept.is_active) throw new ApiError(404, 'NOT_FOUND', 'Department was not found.');
  const levels = new Map((await queueRepo.priorityLevels()).map((l) => [Number(l.level), l]));
  return { generatedAt: new Date().toISOString(), department: await buildPublicDepartment(dept, levels) };
}

export async function listConsultations(query = {}) {
  const page = Math.max(1, Number.parseInt(query.page ?? '1', 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(query.limit ?? '25', 10) || 25));
  const { rows, total } = await queueRepo.listConsultations({
    status: query.status || undefined,
    departmentId: query.departmentId ? Number(query.departmentId) : undefined,
    date: query.date || undefined,
    page,
    limit,
  });
  return {
    items: rows.map(mapQueueEntry),
    meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
}

export async function listEmergencyActive() {
  const rows = await queueRepo.listEmergencyActive();
  return rows.map(mapQueueEntry);
}

/** Patient-safe live queue snapshot driven strictly by the real C++ Max Heap engine. */
export async function getPatientQueueStatus(patientId) {
  const activeRows = await queueRepo.findActiveByPatient(patientId);
  if (activeRows.length === 0) {
    return { activeToken: null, tracking: null, generatedAt: new Date().toISOString() };
  }
  const entry = mapQueueEntry(activeRows[0]);
  const dept = await departmentRepo.findById(entry.departmentId);
  const activeServing = await queueRepo.listByDepartmentAndStatus(entry.departmentId, ['CALLED', 'IN_CONSULTATION'], 'called_time_desc');
  const nowServing = activeServing.map((r) => ({
    tokenLabel: label(entry.departmentCode, r.token_number),
    room: r.assigned_doctor_room ?? null,
    status: r.status,
  }));

  let position = null;
  let patientsAhead = null;
  let engineReady = engineService.isReady();
  let totalWaiting = null;

  if (entry.status === 'WAITING' && engineReady) {
    try {
      const ordered = await engineService.request('list_ordered', { departmentId: entry.departmentId });
      const list = ordered.ordered ?? [];
      totalWaiting = list.length;
      const idx = list.findIndex((e) => e.queueEntryId === entry.tokenId);
      if (idx >= 0) {
        position = idx + 1;
        patientsAhead = idx;
      }
    } catch {
      engineReady = false;
    }
  }

  // Transparent estimate: 12 minutes per patient ahead (explicitly labelled as estimate).
  const avgMinutesPerPatient = 12;
  const estimatedWaitMinutes = entry.status === 'WAITING' && patientsAhead !== null
    ? patientsAhead * avgMinutesPerPatient
    : entry.status === 'CALLED' || entry.status === 'IN_CONSULTATION'
      ? 0
      : null;

  return {
    activeToken: {
      tokenId: entry.tokenId,
      tokenLabel: label(entry.departmentCode, entry.tokenNumber),
      tokenNumber: entry.tokenNumber,
      departmentId: entry.departmentId,
      departmentCode: entry.departmentCode,
      departmentName: entry.departmentName,
      doctorName: entry.assignedDoctorName,
      room: entry.assignedDoctorRoom,
      status: entry.status,
      checkInTime: entry.checkInTime,
      calledTime: entry.calledTime,
      priorityLevel: entry.priorityLevel,
      priorityName: entry.priorityName,
    },
    tracking: {
      engineReady,
      position,
      patientsAhead,
      totalWaiting,
      nowServing,
      estimatedWaitMinutes,
      estimateNotice: 'Estimated waiting times are approximate and may change based on clinical urgency.',
      departmentLocation: dept?.location ?? null,
    },
    generatedAt: new Date().toISOString(),
  };
}

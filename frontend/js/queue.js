// Queue management page: real departmental queue backed by the C++ engine.
import { api } from './api.js';
import {
  $,
  initShell,
  escapeHtml,
  fmtTime,
  statusPill,
  prioBadge,
  showToast,
  errorMessage,
  openModal,
  hideModal,
  setBusy,
  fillSelect,
  onSocket,
  isClinical,
  confirmDialog,
} from './ui.js';

let session = null;
let user = null;
let departments = [];
let currentDeptId = null;
let currentView = null;
let currentEntry = null;
let refreshAbort = null;
let refreshTimer = null;

session = await initShell({ active: 'queue', title: 'Queue management', crumbs: ['Queue management'] });
if (session) {
  user = session.user;
  const clinical = isClinical(user);
  if (!clinical) $('#btn-call-next').classList.add('d-none');
  if (user.role === 'NURSE') $('#nurse-doctor-wrap').classList.remove('d-none');
  if (!['ADMIN', 'RECEPTIONIST', 'DOCTOR', 'NURSE'].includes(user.role)) $('#btn-checkin').classList.add('d-none');

  await loadDepartments();
  await loadDoctorsForDept();
  bindEvents();
  setupRealtime();
}

async function loadDepartments() {
  try {
    const data = await api.get('/api/departments');
    departments = data?.departments || [];
  } catch (err) {
    showAlert(errorMessage(err));
    departments = [];
  }
  const options = departments.map((d) => ({
    value: d.id,
    label: `${d.name} (${d.code}) — ${d.waitingCount} waiting${d.isActive ? '' : ' — inactive'}`,
  }));
  fillSelect($('#queue-department'), options, { placeholder: 'Select a department…' });
  const params = new URLSearchParams(window.location.search);
  const wanted = Number(params.get('dept'));
  if (wanted && departments.some((d) => d.id === wanted)) currentDeptId = wanted;
  if (!currentDeptId && departments.length > 0) {
    const active = departments.find((d) => d.isActive) || departments[0];
    currentDeptId = active.id;
  }
  if (currentDeptId) {
    $('#queue-department').value = String(currentDeptId);
    await refreshAll();
  }
}

function showAlert(message) {
  const box = $('#queue-alert');
  if (!message) {
    box.classList.add('d-none');
    return;
  }
  box.textContent = message;
  box.classList.remove('d-none');
}

function entriesToOptions(entries) {
  return entries.map((e) => ({
    value: e.id,
    label: `${e.tokenId} — ${e.patientName || 'Patient'} (${e.priorityName})`,
  }));
}

async function refreshAll() {
  if (!currentDeptId) return;
  if (refreshAbort) refreshAbort.abort();
  refreshAbort = new AbortController();
  const signal = refreshAbort.signal;
  showAlert('');
  try {
    const view = await api.get(`/api/queue/${currentDeptId}`, { signal });
    currentView = view;
    renderView(view);
    const next = await api.get(`/api/queue/${currentDeptId}/next`, { signal }).catch((err) => {
      if (err?.name === 'AbortError') throw err;
      return { next: null };
    });
    renderNext(next?.next || null);
  } catch (err) {
    if (err?.name === 'AbortError') return;
    showAlert(errorMessage(err));
  }
}

function renderView(view) {
  const dept = view.department;
  const waiting = view.waiting || [];
  const called = view.called || [];
  const inConsult = view.inConsultation || [];

  $('#waiting-count').textContent = String(waiting.length);
  $('#called-count').textContent = String(called.length);
  $('#consult-count').textContent = String(inConsult.length);

  $('#queue-meta').innerHTML = `
    <span class="small text-body-secondary"><i class="bi bi-geo-alt me-1" aria-hidden="true"></i>${escapeHtml(dept.location || 'Location not set')}</span>
    <span class="small text-body-secondary"><i class="bi bi-clock me-1" aria-hidden="true"></i>Updated ${escapeHtml(new Date().toLocaleTimeString())}</span>
    <span class="small text-body-secondary"><i class="bi bi-diagram-3 me-1" aria-hidden="true"></i>Heap size ${view.heap?.size ?? 0} • ${view.heap?.valid ? 'valid' : 'INVALID'}</span>`;

  // legend
  const levels = [...(view.priorityLevels || [])].sort((a, b) => b.level - a.level);
  $('#priority-legend').innerHTML = levels
    .map(
      (l) => `<div class="d-flex align-items-center justify-content-between gap-2">
        ${prioBadge(l.level, l.name)}
        <span class="small text-body-secondary">Level ${l.level}</span>
      </div>`
    )
    .join('');

  // heap box
  $('#heap-box').innerHTML = `
    <dl class="row mb-0 small">
      <dt class="col-6">Heap size</dt><dd class="col-6 text-end fw-semibold">${view.heap?.size ?? 0}</dd>
      <dt class="col-6">Heap valid</dt><dd class="col-6 text-end">${view.heap?.valid ? '<span class="text-success">Yes</span>' : '<span class="text-danger">No</span>'}</dd>
      <dt class="col-6">Waiting / called</dt><dd class="col-6 text-end">${waiting.length} / ${called.length}</dd>
      <dt class="col-6">In consultation</dt><dd class="col-6 text-end">${inConsult.length}</dd>
    </dl>
    <p class="mq-form-hint mb-0 mt-2">The engine stores the waiting queue in a binary Max Heap. Priority 5 is served first; equal priority keeps arrival order.</p>`;

  // waiting list
  const waitingBox = $('#waiting-list');
  if (waiting.length === 0) {
    waitingBox.innerHTML = '<div class="mq-empty"><i class="bi bi-people" aria-hidden="true"></i>No patients are waiting. Check in a patient to add a token.</div>';
  } else {
    waitingBox.innerHTML = waiting
      .map((e, i) => {
        const clinical = isClinical(user);
        const canTransferOrCancel = ['RECEPTIONIST', 'DOCTOR', 'NURSE'].includes(user.role);
        const actions = [];
        if (clinical) actions.push(`<button type="button" class="btn btn-sm btn-outline-warning" data-action="priority" data-id="${e.id}" aria-label="Change priority for ${escapeHtml(e.tokenId)}"><i class="bi bi-arrow-up-circle me-1" aria-hidden="true"></i>Priority</button>`);
        if (canTransferOrCancel) actions.push(`<button type="button" class="btn btn-sm btn-outline-secondary" data-action="transfer" data-id="${e.id}" aria-label="Transfer ${escapeHtml(e.tokenId)}"><i class="bi bi-arrow-left-right" aria-hidden="true"></i></button>`);
        if (canTransferOrCancel) actions.push(`<button type="button" class="btn btn-sm btn-outline-danger" data-action="cancel" data-id="${e.id}" aria-label="Cancel ${escapeHtml(e.tokenId)}"><i class="bi bi-x-circle" aria-hidden="true"></i></button>`);
        actions.push(`<button type="button" class="btn btn-sm btn-outline-primary" data-action="history" data-id="${e.id}" aria-label="History for ${escapeHtml(e.tokenId)}"><i class="bi bi-clock-history" aria-hidden="true"></i></button>`);
        return `<div class="mq-queue-row ${i === 0 ? 'mq-top' : ''}">
          <span class="mq-queue-pos" aria-label="Position ${i + 1}">${i + 1}</span>
          <div class="flex-grow-1 min-w-0">
            <div class="d-flex align-items-center gap-2 flex-wrap">
              <span class="mq-token">${escapeHtml(e.tokenId)}</span>
              ${prioBadge(e.priorityLevel, e.priorityName)}
              ${e.patientCode ? `<span class="small text-body-secondary">${escapeHtml(e.patientCode)}</span>` : ''}
              <span class="small text-body-secondary">Heap index ${e.heapIndex ?? '—'}</span>
            </div>
            <div class="small mt-1"><strong>${escapeHtml(e.patientName || 'Patient record not linked')}</strong>${e.chiefComplaint ? ` • ${escapeHtml(e.chiefComplaint)}` : ''}</div>
            ${e.priorityReason ? `<div class="small text-body-secondary mt-1"><i class="bi bi-chat-left-text me-1" aria-hidden="true"></i>${escapeHtml(e.priorityReason)}</div>` : ''}
          </div>
          <div class="d-flex flex-wrap gap-1 justify-content-end">${actions.join('')}</div>
        </div>`;
      })
      .join('');
  }

  // called list
  const calledBox = $('#called-list');
  const clinical = isClinical(user);
  const canTransferOrCancel = ['RECEPTIONIST', 'DOCTOR', 'NURSE'].includes(user.role);
  if (called.length === 0) {
    calledBox.innerHTML = '<div class="mq-empty">Nobody is called right now.</div>';
  } else {
    calledBox.innerHTML = called
      .map((e) => {
        const actions = [];
        if (clinical) {
          actions.push(`<button type="button" class="btn btn-sm btn-primary" data-action="start" data-id="${e.id}"><i class="bi bi-play-circle me-1" aria-hidden="true"></i>Start consultation</button>`);
          actions.push(`<button type="button" class="btn btn-sm btn-outline-success" data-action="complete" data-id="${e.id}"><i class="bi bi-check2-circle me-1" aria-hidden="true"></i>Complete</button>`);
          actions.push(`<button type="button" class="btn btn-sm btn-outline-secondary" data-action="requeue" data-id="${e.id}" aria-label="Return ${escapeHtml(e.tokenId)} to the waiting queue"><i class="bi bi-arrow-counterclockwise me-1" aria-hidden="true"></i>Requeue</button>`);
          actions.push(`<button type="button" class="btn btn-sm btn-outline-warning" data-action="priority" data-id="${e.id}" aria-label="Change priority for ${escapeHtml(e.tokenId)}"><i class="bi bi-arrow-up-circle" aria-hidden="true"></i></button>`);
        }
        if (canTransferOrCancel) actions.push(`<button type="button" class="btn btn-sm btn-outline-danger" data-action="cancel" data-id="${e.id}" aria-label="Cancel ${escapeHtml(e.tokenId)}"><i class="bi bi-x-circle" aria-hidden="true"></i></button>`);
        actions.push(`<button type="button" class="btn btn-sm btn-outline-primary" data-action="history" data-id="${e.id}" aria-label="History for ${escapeHtml(e.tokenId)}"><i class="bi bi-clock-history" aria-hidden="true"></i></button>`);
        return `<div class="mq-queue-row">
          <div class="flex-grow-1 min-w-0">
            <div class="d-flex align-items-center gap-2 flex-wrap">
              <span class="mq-token">${escapeHtml(e.tokenId)}</span>
              ${prioBadge(e.priorityLevel, e.priorityName)}
              <span class="small text-body-secondary">Called ${fmtTime(e.calledTime)}</span>
            </div>
            <div class="small mt-1"><strong>${escapeHtml(e.patientName || 'Patient')}</strong>${e.assignedDoctorName ? ` • ${escapeHtml(e.assignedDoctorName)}` : ''}${e.assignedDoctorRoom ? ` • Room ${escapeHtml(e.assignedDoctorRoom)}` : ''}</div>
          </div>
          <div class="d-flex flex-wrap gap-1 justify-content-end">${actions.join('')}</div>
        </div>`;
      })
      .join('');
  }

  // in consultation
  const consultBox = $('#consult-list');
  if (inConsult.length === 0) {
    consultBox.innerHTML = '<div class="mq-empty">No consultation in progress.</div>';
  } else {
    consultBox.innerHTML = inConsult
      .map((e) => {
        const actions = [];
        if (clinical) actions.push(`<button type="button" class="btn btn-sm btn-success" data-action="complete" data-id="${e.id}"><i class="bi bi-check2-circle me-1" aria-hidden="true"></i>Complete</button>`);
        actions.push(`<button type="button" class="btn btn-sm btn-outline-primary" data-action="history" data-id="${e.id}" aria-label="History for ${escapeHtml(e.tokenId)}"><i class="bi bi-clock-history" aria-hidden="true"></i></button>`);
        return `<div class="mq-queue-row">
          <div class="flex-grow-1 min-w-0">
            <div class="d-flex align-items-center gap-2 flex-wrap">
              <span class="mq-token">${escapeHtml(e.tokenId)}</span>
              ${prioBadge(e.priorityLevel, e.priorityName)}
              <span class="small text-body-secondary">Started ${fmtTime(e.consultationStartTime)}</span>
            </div>
            <div class="small mt-1"><strong>${escapeHtml(e.patientName || 'Patient')}</strong>${e.assignedDoctorName ? ` • ${escapeHtml(e.assignedDoctorName)}` : ''}${e.assignedDoctorRoom ? ` • Room ${escapeHtml(e.assignedDoctorRoom)}` : ''}</div>
          </div>
          <div class="d-flex flex-wrap gap-1 justify-content-end">${actions.join('')}</div>
        </div>`;
      })
      .join('');
  }

  // last called
  if (view.lastCalled) {
    const l = view.lastCalled;
    $('#last-called-box').innerHTML = `
      <div class="d-flex align-items-center gap-2 flex-wrap">
        <span class="mq-token">${escapeHtml(l.tokenId)}</span>
        ${prioBadge(l.priorityLevel, l.priorityName)}
        ${statusPill(l.status)}
      </div>
      <div class="small mt-2"><strong>${escapeHtml(l.patientName || 'Patient')}</strong></div>
      <div class="small text-body-secondary">Called ${fmtTime(l.calledTime)}${l.assignedDoctorName ? ` • ${escapeHtml(l.assignedDoctorName)}` : ''}${l.assignedDoctorRoom ? ` • Room ${escapeHtml(l.assignedDoctorRoom)}` : ''}</div>`;
  } else {
    $('#last-called-box').innerHTML = '<div class="mq-empty">No calls yet.</div>';
  }
}

function renderNext(entry) {
  const box = $('#next-patient-box');
  if (!entry) {
    box.innerHTML = '<div class="mq-empty">The waiting queue is empty. There is no next patient.</div>';
    return;
  }
  box.innerHTML = `
    <div class="d-flex align-items-center gap-3 flex-wrap">
      <span class="mq-queue-pos">1</span>
      <div class="flex-grow-1">
        <div class="d-flex align-items-center gap-2 flex-wrap">
          <span class="mq-token fs-6">${escapeHtml(entry.tokenId)}</span>
          ${prioBadge(entry.priorityLevel, entry.priorityName)}
        </div>
        <div class="small mt-1"><strong>${escapeHtml(entry.patientName || 'Patient')}</strong>${entry.patientCode ? ` • ${escapeHtml(entry.patientCode)}` : ''}${entry.chiefComplaint ? ` • ${escapeHtml(entry.chiefComplaint)}` : ''}</div>
      </div>
    </div>
    <p class="mq-form-hint mb-0 mt-2">This is a read-only look at the heap top (engine command <span class="mq-kbd">peek</span>). Calling the next patient changes the queue.</p>`;
}

function configureCallNextButton() {
  const btn = $('#btn-call-next');
  if (!isClinical(user)) {
    btn.classList.add('d-none');
    return;
  }
  const hasWaiting = (currentView?.waiting?.length || 0) > 0;
  btn.disabled = !hasWaiting;
}

async function refreshAndConfigure() {
  await refreshAll();
  configureCallNextButton();
}

async function loadDoctorsForDept() {
  if (user.role !== 'NURSE' || !currentDeptId) return;
  try {
    const data = await api.get('/api/doctors', { query: { departmentId: currentDeptId, limit: 100 } });
    const doctors = data?.doctors || [];
    fillSelect(
      $('#queue-doctor'),
      doctors.filter((d) => d.isAvailable).map((d) => ({ value: d.id, label: `${d.fullName} (${d.roomNumber || 'no room'})` })),
      { placeholder: 'No specific doctor' }
    );
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------- actions
async function callNext() {
  const btn = $('#btn-call-next');
  setBusy(btn, true, 'Calling…');
  try {
    const body = {};
    if (user.role === 'NURSE' && $('#queue-doctor').value) body.doctorId = Number($('#queue-doctor').value);
    const data = await api.post(`/api/queue/${currentDeptId}/call-next`, body);
    showToast(`${data.entry.tokenId} called${data.entry.patientName ? ` — ${data.entry.patientName}` : ''}.`, 'success');
    await refreshAndConfigure();
  } catch (err) {
    if (err.code === 'QUEUE_EMPTY') showToast('No patients are waiting in this department.', 'info');
    else showToast(errorMessage(err), 'danger');
    await refreshAndConfigure().catch(() => {});
  } finally {
    setBusy(btn, false);
    configureCallNextButton();
  }
}

async function openPriorityModal(entryId) {
  const entry = [...(currentView?.waiting || []), ...(currentView?.called || [])].find((e) => e.id === entryId);
  if (!entry) return;
  currentEntry = entry;
  $('#priority-alert').classList.add('d-none');
  $('#priority-result').classList.add('d-none');
  $('#priority-level').value = String(Math.min(5, entry.priorityLevel + 1));
  $('#priority-reason').value = '';
  $('#priority-entry-line').innerHTML = `<strong>${escapeHtml(entry.tokenId)}</strong> — ${escapeHtml(entry.patientName || 'Patient')} • Current priority: ${prioBadge(entry.priorityLevel, entry.priorityName)}`;
  openModal('priority-modal');
  setTimeout(() => $('#priority-level').focus(), 250);
}

async function submitPriority(event) {
  event.preventDefault();
  const alertBox = $('#priority-alert');
  alertBox.classList.add('d-none');
  if (!currentEntry) return;
  const priorityLevel = Number($('#priority-level').value);
  const reason = $('#priority-reason').value.trim();
  if (reason.length < 5) {
    alertBox.textContent = 'Enter a clinical reason of at least 5 characters.';
    alertBox.classList.remove('d-none');
    return;
  }
  const btn = $('#priority-submit');
  setBusy(btn, true, 'Saving…');
  try {
    const data = await api.patch(`/api/queue/entries/${currentEntry.id}/priority`, { priorityLevel, reason });
    const eng = data.engine;
    const detail = eng
      ? `Heap position ${eng.previousPosition + 1} → ${eng.position + 1} (${eng.movedUp ? 'moved up' : 'no upward move'}), heap size ${eng.heapSize}.`
      : data.entry.status !== 'WAITING'
        ? 'Priority saved. Entry is not waiting, so the heap did not change.'
        : 'Priority saved.';
    $('#priority-result').textContent = `Priority changed from ${data.previousPriority} to ${data.entry.priorityName} (${data.changeType}). ${detail}`;
    $('#priority-result').classList.remove('d-none');
    showToast(`${currentEntry.tokenId}: priority ${data.previousPriority} → ${data.priorityLevel}. ${detail}`);
    await refreshAndConfigure();
    setTimeout(() => hideModal('priority-modal'), 1200);
  } catch (err) {
    alertBox.textContent = errorMessage(err);
    alertBox.classList.remove('d-none');
  } finally {
    setBusy(btn, false);
  }
}

function entryById(entryId) {
  return [...(currentView?.waiting || []), ...(currentView?.called || []), ...(currentView?.inConsultation || [])].find((e) => e.id === entryId) || null;
}

async function startConsultation(entryId) {
  const entry = entryById(entryId);
  if (!entry) return;
  const ok = await confirmDialog({
    title: 'Start consultation?',
    message: `Start the consultation for ${entry.tokenId} (${entry.patientName || 'patient'})?`,
    confirmLabel: 'Start consultation',
    variant: 'primary',
  });
  if (!ok) return;
  try {
    await api.post(`/api/queue/entries/${entryId}/start-consultation`);
    showToast(`Consultation started for ${entry.tokenId}.`);
    await refreshAndConfigure();
  } catch (err) {
    showToast(errorMessage(err), 'danger');
  }
}

function openCompleteModal(entryId) {
  const entry = entryById(entryId);
  if (!entry) return;
  currentEntry = entry;
  $('#complete-alert').classList.add('d-none');
  $('#complete-notes').value = '';
  $('#complete-entry-line').innerHTML = `<strong>${escapeHtml(entry.tokenId)}</strong> — ${escapeHtml(entry.patientName || 'Patient')}`;
  openModal('complete-modal');
  setTimeout(() => $('#complete-notes').focus(), 250);
}

async function submitComplete(event) {
  event.preventDefault();
  const alertBox = $('#complete-alert');
  alertBox.classList.add('d-none');
  if (!currentEntry) return;
  const notes = $('#complete-notes').value.trim();
  const btn = $('#complete-submit');
  setBusy(btn, true, 'Saving…');
  try {
    await api.post(`/api/queue/entries/${currentEntry.id}/complete`, notes ? { notes } : {});
    hideModal('complete-modal');
    showToast(`${currentEntry.tokenId} marked completed${notes ? ' with a consultation note' : ''}.`);
    await refreshAndConfigure();
  } catch (err) {
    alertBox.textContent = errorMessage(err);
    alertBox.classList.remove('d-none');
  } finally {
    setBusy(btn, false);
  }
}

async function requeueEntry(entryId) {
  const entry = entryById(entryId);
  if (!entry) return;
  const ok = await confirmDialog({
    title: 'Return to waiting queue?',
    message: `${entry.tokenId} (${entry.patientName || 'patient'}) did not respond. Return the token to the waiting queue with its original arrival sequence?`,
    confirmLabel: 'Requeue',
    variant: 'warning',
  });
  if (!ok) return;
  try {
    await api.post(`/api/queue/entries/${entryId}/requeue`);
    showToast(`${entry.tokenId} returned to the waiting queue.`);
    await refreshAndConfigure();
  } catch (err) {
    showToast(errorMessage(err), 'danger');
  }
}

function openTransferModal(entryId) {
  const entry = entryById(entryId);
  if (!entry) return;
  currentEntry = entry;
  $('#transfer-alert').classList.add('d-none');
  $('#transfer-reason').value = '';
  $('#transfer-entry-line').innerHTML = `<strong>${escapeHtml(entry.tokenId)}</strong> — ${escapeHtml(entry.patientName || 'Patient')} • Currently in ${escapeHtml(entry.departmentName)}`;
  const targets = departments.filter((d) => d.isActive && d.id !== entry.departmentId);
  fillSelect(
    $('#transfer-department'),
    targets.map((d) => ({ value: d.id, label: `${d.name} (${d.code}) — ${d.waitingCount} waiting` })),
    { placeholder: 'Select target department…' }
  );
  openModal('transfer-modal');
}

async function submitTransfer(event) {
  event.preventDefault();
  const alertBox = $('#transfer-alert');
  alertBox.classList.add('d-none');
  if (!currentEntry) return;
  const toDepartmentId = Number($('#transfer-department').value);
  const reason = $('#transfer-reason').value.trim();
  if (!toDepartmentId) {
    alertBox.textContent = 'Select a target department.';
    alertBox.classList.remove('d-none');
    return;
  }
  if (reason.length < 5) {
    alertBox.textContent = 'Enter a reason of at least 5 characters.';
    alertBox.classList.remove('d-none');
    return;
  }
  const btn = $('#transfer-submit');
  setBusy(btn, true, 'Transferring…');
  try {
    const data = await api.post(`/api/queue/entries/${currentEntry.id}/transfer`, { toDepartmentId, reason });
    hideModal('transfer-modal');
    showToast(`Transferred ${data.from.entry.tokenId} → ${data.entry.tokenId} (${data.entry.departmentName}).`);
    await refreshAndConfigure();
  } catch (err) {
    alertBox.textContent = errorMessage(err);
    alertBox.classList.remove('d-none');
  } finally {
    setBusy(btn, false);
  }
}

function openCancelModal(entryId) {
  const entry = entryById(entryId);
  if (!entry) return;
  currentEntry = entry;
  $('#cancel-alert').classList.add('d-none');
  $('#cancel-reason').value = '';
  $('#cancel-entry-line').innerHTML = `<strong>${escapeHtml(entry.tokenId)}</strong> — ${escapeHtml(entry.patientName || 'Patient')} • Status: ${escapeHtml(entry.status)}`;
  openModal('cancel-modal');
}

async function submitCancel(event) {
  event.preventDefault();
  const alertBox = $('#cancel-alert');
  alertBox.classList.add('d-none');
  if (!currentEntry) return;
  const reason = $('#cancel-reason').value.trim();
  if (reason.length < 3) {
    alertBox.textContent = 'Enter a reason of at least 3 characters.';
    alertBox.classList.remove('d-none');
    return;
  }
  const btn = $('#cancel-submit');
  setBusy(btn, true, 'Cancelling…');
  try {
    await api.post(`/api/queue/entries/${currentEntry.id}/cancel`, { reason });
    hideModal('cancel-modal');
    showToast(`${currentEntry.tokenId} cancelled.`);
    await refreshAndConfigure();
  } catch (err) {
    alertBox.textContent = errorMessage(err);
    alertBox.classList.remove('d-none');
  } finally {
    setBusy(btn, false);
  }
}

async function openHistory(entryId) {
  $('#history-body').innerHTML = '<div class="mq-empty">Loading history…</div>';
  openModal('history-modal');
  try {
    const data = await api.get(`/api/queue/entries/${entryId}/history`);
    const e = data.entry;
    const history = data.history || [];
    $('#history-title').textContent = `History • ${e.tokenId}`;
    $('#history-body').innerHTML = `
      <dl class="row mb-3 small">
        <dt class="col-sm-4">Patient</dt><dd class="col-sm-8">${escapeHtml(e.patientName || '—')} ${e.patientCode ? `(${escapeHtml(e.patientCode)})` : ''}</dd>
        <dt class="col-sm-4">Department</dt><dd class="col-sm-8">${escapeHtml(e.departmentCode)}</dd>
        <dt class="col-sm-4">Current priority</dt><dd class="col-sm-8">${prioBadge(e.priorityLevel, e.priorityName)}</dd>
        <dt class="col-sm-4">Status</dt><dd class="col-sm-8">${statusPill(e.status)}</dd>
        <dt class="col-sm-4">Check-in</dt><dd class="col-sm-8">${escapeHtml(e.checkInTime || '—')}</dd>
        <dt class="col-sm-4">Called</dt><dd class="col-sm-8">${escapeHtml(e.calledTime || '—')}${e.waitMinutes !== null && e.waitMinutes !== undefined ? ` (waited ${e.waitMinutes} min)` : ''}</dd>
      </dl>
      <h3 class="h6 mb-2">Priority history</h3>
      ${
        history.length === 0
          ? '<div class="mq-empty">No history rows.</div>'
          : `<div class="table-responsive"><table class="table table-sm mq-table mb-0">
              <thead><tr><th scope="col">When</th><th scope="col">Change</th><th scope="col">From → To</th><th scope="col">Reason</th><th scope="col">By</th></tr></thead>
              <tbody>${history
                .map(
                  (h) => `<tr>
                    <td class="text-nowrap">${escapeHtml(h.changedAt || '—')}</td>
                    <td>${escapeHtml(h.changeType.replaceAll('_', ' '))}</td>
                    <td class="text-nowrap">${h.previousPriority !== null ? `${escapeHtml(h.previousPriorityName || h.previousPriority)} → ` : ''}${escapeHtml(h.newPriorityName || h.newPriority)}</td>
                    <td>${escapeHtml(h.reason || '—')}</td>
                    <td>${escapeHtml(h.changedByName || '—')}</td>
                  </tr>`
                )
                .join('')}</tbody></table></div>`
      }`;
  } catch (err) {
    $('#history-body').innerHTML = `<div class="alert alert-danger mb-0">${escapeHtml(errorMessage(err))}</div>`;
  }
}

// -------------------------------------------------------------- check-in
async function openCheckinModal() {
  $('#checkin-form').reset();
  $('#checkin-alert').classList.add('d-none');
  $('#checkin-patient').innerHTML = '<option value="">Search first…</option>';
  const dept = departments.find((d) => d.id === currentDeptId);
  fillSelect($('#checkin-department'), [{ value: currentDeptId, label: `${dept?.name || ''} (${dept?.code || ''})` }], { value: currentDeptId });
  openModal('checkin-modal');
  setTimeout(() => $('#checkin-search').focus(), 250);
  await searchPatientsForCheckin('');
}

async function searchPatientsForCheckin(term) {
  const select = $('#checkin-patient');
  try {
    const data = await api.get('/api/patients', { query: { search: term || undefined, limit: 30 } });
    const patients = data?.data?.patients || [];
    fillSelect(
      select,
      patients.map((p) => ({ value: p.id, label: `${p.patientCode} — ${p.fullName} (${p.phone})` })),
      { placeholder: patients.length ? 'Select patient…' : 'No matching patients' }
    );
  } catch (err) {
    select.innerHTML = `<option value="">${escapeHtml(errorMessage(err))}</option>`;
  }
}

async function submitCheckin(event) {
  event.preventDefault();
  const alertBox = $('#checkin-alert');
  alertBox.classList.add('d-none');
  const patientId = Number($('#checkin-patient').value);
  const departmentId = Number($('#checkin-department').value);
  const chiefComplaint = $('#checkin-complaint').value.trim();
  if (!patientId) {
    alertBox.textContent = 'Select a patient. Search by name, code or phone first.';
    alertBox.classList.remove('d-none');
    return;
  }
  if (!departmentId) {
    alertBox.textContent = 'Select a department.';
    alertBox.classList.remove('d-none');
    return;
  }
  const btn = $('#checkin-submit');
  setBusy(btn, true, 'Creating token…');
  try {
    const body = { patientId, departmentId };
    if (chiefComplaint) body.chiefComplaint = chiefComplaint;
    const data = await api.post('/api/queue/check-in', body);
    hideModal('checkin-modal');
    showToast(`Token ${data.entry.tokenId} created for ${data.patient?.fullName || 'patient'} in ${data.entry.departmentName}.`);
    await refreshAndConfigure();
  } catch (err) {
    alertBox.textContent = errorMessage(err);
    alertBox.classList.remove('d-none');
  } finally {
    setBusy(btn, false);
  }
}

// --------------------------------------------------------------- events
function bindEvents() {
  $('#queue-department').addEventListener('change', async () => {
    currentDeptId = Number($('#queue-department').value) || null;
    configureCallNextButton();
    await refreshAndConfigure();
    await loadDoctorsForDept();
  });
  $('#btn-refresh').addEventListener('click', () => refreshAndConfigure());
  $('#btn-call-next').addEventListener('click', callNext);
  $('#btn-checkin').addEventListener('click', openCheckinModal);
  $('#checkin-search-btn').addEventListener('click', () => searchPatientsForCheckin($('#checkin-search').value.trim()));
  $('#checkin-search').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      searchPatientsForCheckin($('#checkin-search').value.trim());
    }
  });
  $('#checkin-form').addEventListener('submit', submitCheckin);
  $('#priority-form').addEventListener('submit', submitPriority);
  $('#complete-form').addEventListener('submit', submitComplete);
  $('#transfer-form').addEventListener('submit', submitTransfer);
  $('#cancel-form').addEventListener('submit', submitCancel);

  const handleAction = (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const id = Number(btn.dataset.id);
    const action = btn.dataset.action;
    if (action === 'priority') openPriorityModal(id);
    else if (action === 'transfer') openTransferModal(id);
    else if (action === 'cancel') openCancelModal(id);
    else if (action === 'history') openHistory(id);
    else if (action === 'start') startConsultation(id);
    else if (action === 'complete') openCompleteModal(id);
    else if (action === 'requeue') requeueEntry(id);
  };
  $('#waiting-list').addEventListener('click', handleAction);
  $('#called-list').addEventListener('click', handleAction);
  $('#consult-list').addEventListener('click', handleAction);
}

function setupRealtime() {
  const schedule = () => {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => refreshAndConfigure().catch(() => {}), 500);
  };
  onSocket('queue:updated', (payload) => {
    if (payload?.departmentId && Number(payload.departmentId) !== Number(currentDeptId)) return;
    schedule();
  });
  onSocket('queue:called', (payload) => {
    if (payload?.departmentId && Number(payload.departmentId) !== Number(currentDeptId)) return;
    if (payload?.tokenId) showToast(`${payload.tokenId} called.`, 'info');
    schedule();
  });
  onSocket('queue:priority-changed', (payload) => {
    if (payload?.departmentId && Number(payload.departmentId) !== Number(currentDeptId)) return;
    schedule();
  });
  onSocket('queue:transferred', (payload) => {
    if (payload?.fromDepartmentId === currentDeptId || payload?.toDepartmentId === currentDeptId) schedule();
  });
  onSocket('queue:entry-completed', schedule);
  onSocket('socket:reconnected', schedule);
}

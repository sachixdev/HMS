// Emergency queue page: real Emergency (EMER) department queue with an
// escalation demonstration that runs through the real C++ Max Heap engine.
import { api } from './api.js';
import {
  $,
  initShell,
  escapeHtml,
  fmtTime,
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

const DEMO_REASON = 'Emergency escalation: suspected acute emergency';

let user = null;
let emerDept = null;
let currentView = null;
let currentEntry = null;
let refreshAbort = null;
let refreshTimer = null;

const shell = await initShell({ active: 'emergency', title: 'Emergency queue', crumbs: ['Emergency queue'] });
if (shell) {
  user = shell.user;
  if (!isClinical(user)) {
    $('#btn-em-escalate').classList.add('d-none');
    $('#btn-em-call-next').classList.add('d-none');
  }
  bindEvents();
  await initEmergency();
  setupRealtime();
}

async function initEmergency() {
  try {
    const data = await api.get('/api/departments');
    const departments = data?.departments || [];
    emerDept = departments.find((d) => d.code === 'EMER') || null;
    if (!emerDept) {
      showAlert('The Emergency department (code EMER) was not found.');
      return;
    }
    if (!emerDept.isActive) {
      showAlert('The Emergency department is inactive. Activate it in Settings before use.');
    }
    await refresh();
  } catch (err) {
    showAlert(errorMessage(err));
  }
}

function showAlert(message) {
  const box = $('#em-alert');
  if (!message) {
    box.classList.add('d-none');
    return;
  }
  box.textContent = message;
  box.classList.remove('d-none');
}

function entryById(entryId) {
  return [...(currentView?.waiting || []), ...(currentView?.called || []), ...(currentView?.inConsultation || [])].find((e) => e.id === entryId) || null;
}

async function refresh() {
  if (!emerDept) return;
  if (refreshAbort) refreshAbort.abort();
  refreshAbort = new AbortController();
  const signal = refreshAbort.signal;
  showAlert('');
  try {
    const view = await api.get(`/api/queue/${emerDept.id}`, { signal });
    currentView = view;
    renderView(view);
  } catch (err) {
    if (err?.name === 'AbortError') return;
    showAlert(errorMessage(err));
  }
}

function renderView(view) {
  const waiting = view.waiting || [];
  const called = view.called || [];
  const inConsult = view.inConsultation || [];
  const clinical = isClinical(user);

  $('#em-waiting-count').textContent = String(waiting.length);
  $('#em-called-count').textContent = String(called.length);
  $('#em-consult-count').textContent = String(inConsult.length);

  $('#em-meta').innerHTML = `
    <span class="small text-body-secondary"><i class="bi bi-geo-alt me-1" aria-hidden="true"></i>${escapeHtml(view.department?.location || 'Emergency department')}</span>
    <span class="small text-body-secondary"><i class="bi bi-clock me-1" aria-hidden="true"></i>Updated ${escapeHtml(new Date().toLocaleTimeString())}</span>
    <span class="small text-body-secondary"><i class="bi bi-diagram-3 me-1" aria-hidden="true"></i>Heap size ${view.heap?.size ?? 0} • ${view.heap?.valid ? 'valid' : 'INVALID'}</span>
    <span class="small text-body-secondary"><i class="bi bi-activity me-1" aria-hidden="true"></i>${called.length + inConsult.length} active</span>`;

  const callBtn = $('#btn-em-call-next');
  if (clinical) callBtn.disabled = waiting.length === 0;
  const escBtn = $('#btn-em-escalate');
  if (clinical) escBtn.disabled = waiting.length === 0;

  // Waiting list (real service order)
  const waitingBox = $('#em-waiting-list');
  if (waiting.length === 0) {
    waitingBox.innerHTML = '<div class="mq-empty"><i class="bi bi-people" aria-hidden="true"></i>No patients are waiting in Emergency. Check in a patient to add a token.</div>';
  } else {
    waitingBox.innerHTML = waiting
      .map((e, i) => {
        const actions = [];
        if (clinical) {
          actions.push(`<button type="button" class="btn btn-sm btn-outline-warning" data-action="escalate" data-id="${e.id}" aria-label="Escalate ${escapeHtml(e.tokenId)}"><i class="bi bi-lightning-charge me-1" aria-hidden="true"></i>Escalate</button>`);
        }
        return `<div class="mq-queue-row ${i === 0 ? 'mq-top' : ''}">
          <span class="mq-queue-pos" aria-label="Position ${i + 1}">${i + 1}</span>
          <div class="flex-grow-1 min-w-0">
            <div class="d-flex align-items-center gap-2 flex-wrap">
              <span class="mq-token">${escapeHtml(e.tokenId)}</span>
              ${prioBadge(e.priorityLevel, e.priorityName)}
              <span class="small text-body-secondary">Heap index ${e.heapIndex ?? '—'}</span>
            </div>
            <div class="small mt-1"><strong>${escapeHtml(e.patientName || 'Patient record not linked')}</strong>${e.patientCode ? ` • ${escapeHtml(e.patientCode)}` : ''}${e.chiefComplaint ? ` • ${escapeHtml(e.chiefComplaint)}` : ''}</div>
            ${e.priorityReason ? `<div class="small text-body-secondary mt-1"><i class="bi bi-chat-left-text me-1" aria-hidden="true"></i>${escapeHtml(e.priorityReason)}</div>` : ''}
          </div>
          <div class="d-flex flex-wrap gap-1 justify-content-end">${actions.join('')}</div>
        </div>`;
      })
      .join('');
  }

  // Called list
  const calledBox = $('#em-called-list');
  if (called.length === 0) {
    calledBox.innerHTML = '<div class="mq-empty">Nobody is called right now.</div>';
  } else {
    calledBox.innerHTML = called
      .map((e) => {
        const actions = clinical
          ? `<button type="button" class="btn btn-sm btn-primary" data-action="start" data-id="${e.id}"><i class="bi bi-play-circle me-1" aria-hidden="true"></i>Start consultation</button>
             <button type="button" class="btn btn-sm btn-outline-success" data-action="complete" data-id="${e.id}"><i class="bi bi-check2-circle me-1" aria-hidden="true"></i>Complete</button>
             <button type="button" class="btn btn-sm btn-outline-secondary" data-action="requeue" data-id="${e.id}"><i class="bi bi-arrow-counterclockwise me-1" aria-hidden="true"></i>Requeue</button>`
          : '';
        return `<div class="mq-queue-row">
          <div class="flex-grow-1 min-w-0">
            <div class="d-flex align-items-center gap-2 flex-wrap">
              <span class="mq-token">${escapeHtml(e.tokenId)}</span>
              ${prioBadge(e.priorityLevel, e.priorityName)}
              <span class="small text-body-secondary">Called ${fmtTime(e.calledTime)}</span>
            </div>
            <div class="small mt-1"><strong>${escapeHtml(e.patientName || 'Patient')}</strong>${e.assignedDoctorName ? ` • ${escapeHtml(e.assignedDoctorName)}` : ''}${e.assignedDoctorRoom ? ` • Room ${escapeHtml(e.assignedDoctorRoom)}` : ''}</div>
          </div>
          <div class="d-flex flex-wrap gap-1 justify-content-end">${actions}</div>
        </div>`;
      })
      .join('');
  }

  // In consultation
  const consultBox = $('#em-consult-list');
  if (inConsult.length === 0) {
    consultBox.innerHTML = '<div class="mq-empty">No consultation in progress.</div>';
  } else {
    consultBox.innerHTML = inConsult
      .map((e) => {
        const actions = clinical
          ? `<button type="button" class="btn btn-sm btn-success" data-action="complete" data-id="${e.id}"><i class="bi bi-check2-circle me-1" aria-hidden="true"></i>Complete</button>`
          : '';
        return `<div class="mq-queue-row">
          <div class="flex-grow-1 min-w-0">
            <div class="d-flex align-items-center gap-2 flex-wrap">
              <span class="mq-token">${escapeHtml(e.tokenId)}</span>
              ${prioBadge(e.priorityLevel, e.priorityName)}
              <span class="small text-body-secondary">Started ${fmtTime(e.consultationStartTime)}</span>
            </div>
            <div class="small mt-1"><strong>${escapeHtml(e.patientName || 'Patient')}</strong>${e.assignedDoctorName ? ` • ${escapeHtml(e.assignedDoctorName)}` : ''}${e.assignedDoctorRoom ? ` • Room ${escapeHtml(e.assignedDoctorRoom)}` : ''}</div>
          </div>
          <div class="d-flex flex-wrap gap-1 justify-content-end">${actions}</div>
        </div>`;
      })
      .join('');
  }
}

// -------------------------------------------------------------- escalation
function openEscalateModal(entryId = null) {
  const waiting = currentView?.waiting || [];
  if (waiting.length === 0) {
    showToast('No emergency patients are waiting.', 'info');
    return;
  }
  $('#em-escalate-alert').classList.add('d-none');
  fillSelect(
    $('#em-escalate-entry'),
    waiting.map((e, i) => ({ value: e.id, label: `#${i + 1} — ${e.tokenId} — ${e.patientName || 'Patient'} (${e.priorityName})` }))
  );
  // Default to the lowest-priority visible entry so the heap move is clear.
  const chosen = entryId && waiting.some((e) => e.id === entryId) ? entryId : waiting[waiting.length - 1].id;
  $('#em-escalate-entry').value = String(chosen);
  $('#em-escalate-reason').value = DEMO_REASON;
  openModal('em-escalate-modal');
  setTimeout(() => $('#em-escalate-reason').focus(), 250);
}

async function submitEscalate(event) {
  event.preventDefault();
  const alertBox = $('#em-escalate-alert');
  alertBox.classList.add('d-none');
  const queueEntryId = Number($('#em-escalate-entry').value);
  const reason = $('#em-escalate-reason').value.trim();
  if (!queueEntryId) {
    alertBox.textContent = 'Select a waiting patient.';
    alertBox.classList.remove('d-none');
    return;
  }
  if (reason.length < 5) {
    alertBox.textContent = 'Enter a reason of at least 5 characters.';
    alertBox.classList.remove('d-none');
    return;
  }
  const btn = $('#em-escalate-submit');
  setBusy(btn, true, 'Escalating…');
  try {
    const data = await api.patch(`/api/queue/entries/${queueEntryId}/priority`, { priorityLevel: 5, reason });
    hideModal('em-escalate-modal');
    renderEscalationResult(data);
    showToast(
      data.engine
        ? `${data.entry.tokenId} escalated to Critical. Heap position ${data.engine.previousPosition + 1} → ${data.engine.position + 1}.`
        : `${data.entry.tokenId} priority changed.`
    );
    await refresh();
  } catch (err) {
    alertBox.textContent = errorMessage(err);
    alertBox.classList.remove('d-none');
  } finally {
    setBusy(btn, false);
  }
}

function renderEscalationResult(data) {
  const box = $('#em-result-box');
  const e = data.entry;
  const eng = data.engine;
  const steps = eng?.trace?.steps || [];
  const stepHtml = steps.length
    ? `<div class="mt-2">
        <div class="small fw-semibold mb-1">Engine trace (${steps.length} step${steps.length === 1 ? '' : 's'})</div>
        <div class="mq-vh-scroll d-flex flex-column gap-1">
          ${steps
            .map(
              (s, i) => `<div class="mq-trace-step">
                <div class="small fw-semibold">${i + 1}. ${escapeHtml(s.action)}</div>
                <div class="small text-body-secondary">${escapeHtml(s.detail || '')}</div>
              </div>`
            )
            .join('')}
        </div>
      </div>`
    : '';
  const engineHtml = eng
    ? `<dl class="row mb-0 small mt-2">
        <dt class="col-7">Previous priority</dt><dd class="col-5 text-end">${escapeHtml(String(data.previousPriority))}</dd>
        <dt class="col-7">New priority</dt><dd class="col-5 text-end">${prioBadge(5, 'Critical')}</dd>
        <dt class="col-7">Heap position (before → after)</dt><dd class="col-5 text-end fw-semibold">${eng.previousPosition + 1} → ${eng.position + 1}</dd>
        <dt class="col-7">Moved up the heap</dt><dd class="col-5 text-end">${eng.movedUp ? '<span class="text-success">Yes</span>' : 'No'}</dd>
        <dt class="col-7">Heap size</dt><dd class="col-5 text-end">${eng.heapSize}</dd>
      </dl>`
    : '<p class="small text-body-secondary mt-2 mb-0">The entry was not waiting, so the heap did not change.</p>';

  box.innerHTML = `
    <div class="d-flex align-items-center gap-2 flex-wrap">
      <span class="mq-token">${escapeHtml(e.tokenId)}</span>
      ${prioBadge(e.priorityLevel, e.priorityName)}
      <span class="small text-body-secondary">${escapeHtml(data.changeType || '')}</span>
    </div>
    <div class="small mt-2"><strong>${escapeHtml(e.patientName || 'Patient')}</strong>${e.patientCode ? ` • ${escapeHtml(e.patientCode)}` : ''}</div>
    ${engineHtml}
    ${stepHtml}
    <p class="mq-form-hint mb-0 mt-2">Positions are 1-based service positions from the real C++ Max Heap. Open the <a href="/dsa.html">Priority Queue Lab</a> to see the heap tree.</p>`;
}

// ------------------------------------------------------------ queue actions
async function callNext() {
  const btn = $('#btn-em-call-next');
  setBusy(btn, true, 'Calling…');
  try {
    const data = await api.post(`/api/queue/${emerDept.id}/call-next`, {});
    showToast(`${data.entry.tokenId} called${data.entry.patientName ? ` — ${data.entry.patientName}` : ''}.`);
    await refresh();
  } catch (err) {
    if (err.code === 'QUEUE_EMPTY') showToast('No patients are waiting in Emergency.', 'info');
    else showToast(errorMessage(err), 'danger');
    await refresh().catch(() => {});
  } finally {
    setBusy(btn, false);
    if (isClinical(user)) btn.disabled = (currentView?.waiting?.length || 0) === 0;
  }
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
    await refresh();
  } catch (err) {
    showToast(errorMessage(err), 'danger');
  }
}

function openCompleteModal(entryId) {
  const entry = entryById(entryId);
  if (!entry) return;
  currentEntry = entry;
  $('#em-complete-alert').classList.add('d-none');
  $('#em-complete-notes').value = '';
  $('#em-complete-entry-line').innerHTML = `<strong>${escapeHtml(entry.tokenId)}</strong> — ${escapeHtml(entry.patientName || 'Patient')}`;
  openModal('em-complete-modal');
  setTimeout(() => $('#em-complete-notes').focus(), 250);
}

async function submitComplete(event) {
  event.preventDefault();
  const alertBox = $('#em-complete-alert');
  alertBox.classList.add('d-none');
  if (!currentEntry) return;
  const notes = $('#em-complete-notes').value.trim();
  const btn = $('#em-complete-submit');
  setBusy(btn, true, 'Saving…');
  try {
    await api.post(`/api/queue/entries/${currentEntry.id}/complete`, notes ? { notes } : {});
    hideModal('em-complete-modal');
    showToast(`${currentEntry.tokenId} marked completed${notes ? ' with a consultation note' : ''}.`);
    await refresh();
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
    await refresh();
  } catch (err) {
    showToast(errorMessage(err), 'danger');
  }
}

// ---------------------------------------------------------------- check-in
async function openCheckinModal() {
  if (!emerDept) return;
  $('#em-checkin-form').reset();
  $('#em-checkin-alert').classList.add('d-none');
  $('#em-checkin-patient').innerHTML = '<option value="">Search first…</option>';
  openModal('em-checkin-modal');
  setTimeout(() => $('#em-checkin-search').focus(), 250);
  await searchPatients('');
}

async function searchPatients(term) {
  const select = $('#em-checkin-patient');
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
  const alertBox = $('#em-checkin-alert');
  alertBox.classList.add('d-none');
  const patientId = Number($('#em-checkin-patient').value);
  const chiefComplaint = $('#em-checkin-complaint').value.trim();
  if (!patientId) {
    alertBox.textContent = 'Select a patient. Search by name, code or phone first.';
    alertBox.classList.remove('d-none');
    return;
  }
  const btn = $('#em-checkin-submit');
  setBusy(btn, true, 'Creating token…');
  try {
    const body = { patientId, departmentId: emerDept.id };
    if (chiefComplaint) body.chiefComplaint = chiefComplaint;
    const data = await api.post('/api/queue/check-in', body);
    hideModal('em-checkin-modal');
    showToast(`Token ${data.entry.tokenId} created for ${data.patient?.fullName || 'patient'} in Emergency.`);
    await refresh();
  } catch (err) {
    alertBox.textContent = errorMessage(err);
    alertBox.classList.remove('d-none');
  } finally {
    setBusy(btn, false);
  }
}

// ----------------------------------------------------------------- events
function bindEvents() {
  $('#btn-em-refresh').addEventListener('click', refresh);
  $('#btn-em-call-next').addEventListener('click', callNext);
  $('#btn-em-escalate').addEventListener('click', () => openEscalateModal(null));
  $('#btn-em-checkin').addEventListener('click', openCheckinModal);
  $('#em-escalate-form').addEventListener('submit', submitEscalate);
  $('#em-complete-form').addEventListener('submit', submitComplete);
  $('#em-checkin-form').addEventListener('submit', submitCheckin);
  $('#em-checkin-search-btn').addEventListener('click', () => searchPatients($('#em-checkin-search').value.trim()));
  $('#em-checkin-search').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      searchPatients($('#em-checkin-search').value.trim());
    }
  });

  const lists = [$('#em-waiting-list'), $('#em-called-list'), $('#em-consult-list')];
  for (const list of lists) {
    list.addEventListener('click', (event) => {
      const btn = event.target.closest('button[data-action]');
      if (!btn) return;
      const entryId = Number(btn.dataset.id);
      const action = btn.dataset.action;
      if (action === 'escalate') openEscalateModal(entryId);
      else if (action === 'start') startConsultation(entryId);
      else if (action === 'complete') openCompleteModal(entryId);
      else if (action === 'requeue') requeueEntry(entryId);
    });
  }
}

function setupRealtime() {
  const debounced = () => {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => refresh(), 800);
  };
  for (const evt of ['queue:updated', 'queue:called', 'queue:priority-changed', 'queue:entry-completed', 'queue:transferred']) {
    onSocket(evt, (payload) => {
      if (!emerDept || !payload) return debounced();
      if (payload.departmentId === undefined || Number(payload.departmentId) === emerDept.id) debounced();
    });
  }
  onSocket('socket:reconnected', debounced);
}

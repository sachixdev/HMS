// Appointments page: list, booking, reschedule, cancel, check-in and no-show.
import { api } from './api.js';
import {
  $,
  initShell,
  escapeHtml,
  fmtDate,
  fmtTime,
  statusPill,
  showToast,
  errorMessage,
  openModal,
  hideModal,
  setBusy,
  fillSelect,
  onSocket,
  confirmDialog,
  todayYmd,
} from './ui.js';

const PAGE_SIZE = 10;
const BOOK_ROLES = ['ADMIN', 'RECEPTIONIST'];
const CANCEL_ROLES = ['ADMIN', 'RECEPTIONIST', 'DOCTOR'];

let user = null;
let departments = [];
let doctors = [];
let page = 1;
let totalPages = 1;
let lastRows = [];
let currentAppt = null;
let loadAbort = null;
let refreshTimer = null;

const shell = await initShell({ active: 'appointments', title: 'Appointments', crumbs: ['Appointments'] });
if (shell) {
  user = shell.user;
  if (BOOK_ROLES.includes(user.role)) $('#btn-book-appt').classList.remove('d-none');
  bindEvents();
  await init();
  setupRealtime();
}

function showAlert(message) {
  const box = $('#appt-alert');
  if (!message) {
    box.classList.add('d-none');
    return;
  }
  box.textContent = message;
  box.classList.remove('d-none');
}

async function init() {
  try {
    const [deptRes, docRes] = await Promise.all([api.get('/api/departments'), api.get('/api/doctors', { query: { limit: 100 } })]);
    departments = deptRes?.departments || [];
    doctors = docRes?.data?.doctors || [];
  } catch {
    departments = [];
    doctors = [];
  }
  fillSelect(
    $('#book-department'),
    departments.filter((d) => d.isActive).map((d) => ({ value: d.id, label: `${d.name} (${d.code})` })),
    { placeholder: 'Select department…' }
  );
  await loadAppointments();
}

function buildQuery() {
  const query = { page, limit: PAGE_SIZE };
  const search = $('#appt-search').value.trim();
  const date = $('#appt-date').value;
  const status = $('#appt-status').value;
  const useDate = $('#appt-today-toggle').checked;
  if (search) query.search = search;
  if (useDate && date) query.date = date;
  if (status) query.status = status;
  return query;
}

async function loadAppointments() {
  if (loadAbort) loadAbort.abort();
  loadAbort = new AbortController();
  const signal = loadAbort.signal;
  showAlert('');
  const tbody = $('#appt-rows');
  try {
    const res = await api.get('/api/appointments', { query: buildQuery(), signal });
    const appts = res?.data?.appointments || [];
    const meta = res?.meta || {};
    lastRows = appts;
    totalPages = Math.max(1, meta.totalPages ?? 1);
    const total = meta.total ?? appts.length;
    renderRows(appts);
    $('#appt-count').textContent = `${total} appointment${total === 1 ? '' : 's'}`;
    $('#appt-page-info').textContent = total === 0 ? 'No appointments found' : `Page ${page} of ${totalPages}`;
    $('#appt-prev').disabled = page <= 1;
    $('#appt-next').disabled = page >= totalPages;
  } catch (err) {
    if (err?.name === 'AbortError') return;
    tbody.innerHTML = `<tr><td colspan="6" class="mq-empty">${escapeHtml(errorMessage(err))}</td></tr>`;
    $('#appt-count').textContent = '';
    $('#appt-page-info').textContent = '';
  }
}

function renderRows(appts) {
  const tbody = $('#appt-rows');
  if (appts.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="mq-empty"><i class="bi bi-calendar2-week" aria-hidden="true"></i>No appointments match these filters.</td></tr>';
    return;
  }
  const canBook = BOOK_ROLES.includes(user.role);
  const canCancel = CANCEL_ROLES.includes(user.role);
  tbody.innerHTML = appts
    .map((a) => {
      const actions = [];
      if (a.status === 'BOOKED') {
        if (canBook) {
          actions.push(`<button type="button" class="btn btn-sm btn-primary" data-action="checkin" data-id="${a.id}" aria-label="Check in ${escapeHtml(a.appointmentCode)}"><i class="bi bi-box-arrow-in-right me-1" aria-hidden="true"></i>Check in</button>`);
          actions.push(`<button type="button" class="btn btn-sm btn-outline-primary" data-action="reschedule" data-id="${a.id}" aria-label="Reschedule ${escapeHtml(a.appointmentCode)}"><i class="bi bi-calendar-event me-1" aria-hidden="true"></i>Reschedule</button>`);
        }
        if (canCancel) {
          actions.push(`<button type="button" class="btn btn-sm btn-outline-danger" data-action="cancel" data-id="${a.id}" aria-label="Cancel ${escapeHtml(a.appointmentCode)}"><i class="bi bi-x-circle me-1" aria-hidden="true"></i>Cancel</button>`);
          actions.push(`<button type="button" class="btn btn-sm btn-outline-secondary" data-action="noshow" data-id="${a.id}" aria-label="Mark ${escapeHtml(a.appointmentCode)} as no-show"><i class="bi bi-person-dash me-1" aria-hidden="true"></i>No-show</button>`);
        }
      }
      return `<tr>
        <td><span class="mq-token">${escapeHtml(a.appointmentCode)}</span></td>
        <td><div class="fw-semibold">${escapeHtml(a.patientName)}</div><div class="small text-body-secondary">${escapeHtml(a.patientCode)}</div></td>
        <td><div>${escapeHtml(a.doctorName)}</div><div class="small text-body-secondary">${escapeHtml(a.departmentName)}${a.doctorRoom ? ` • Room ${escapeHtml(a.doctorRoom)}` : ''}</div></td>
        <td><div class="text-nowrap">${fmtDate(a.date)}</div><div class="small text-body-secondary">${fmtTime(a.time)} • ${a.durationMinutes} min</div></td>
        <td>${statusPill(a.status)}${a.status === 'CANCELLED' && a.cancellationReason ? `<div class="small text-body-secondary">${escapeHtml(a.cancellationReason)}</div>` : ''}</td>
        <td class="text-end"><div class="d-flex flex-wrap gap-1 justify-content-end">${actions.join('') || '<span class="small text-body-secondary">—</span>'}</div></td>
      </tr>`;
    })
    .join('');
}

// ------------------------------------------------------------ booking flow
async function searchPatients(term, selectId) {
  const select = $(selectId);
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

function openBookModal() {
  $('#book-form').reset();
  $('#book-alert').classList.add('d-none');
  $('#book-patient').innerHTML = '<option value="">Search first…</option>';
  $('#book-doctor').disabled = true;
  $('#book-doctor').innerHTML = '<option value="">Select department first…</option>';
  $('#book-slot').disabled = true;
  $('#book-slot').innerHTML = '<option value="">Select doctor and date first…</option>';
  $('#book-date').min = todayYmd();
  openModal('book-modal');
  setTimeout(() => $('#book-search').focus(), 250);
  searchPatients('', '#book-patient');
}

function doctorsForDepartment(deptId) {
  return doctors.filter((d) => Number(d.departmentId) === Number(deptId) && d.userActive && d.departmentActive);
}

async function loadSlots(doctorId, date, slotSelect, hintEl) {
  if (!doctorId || !date) {
    slotSelect.disabled = true;
    slotSelect.innerHTML = '<option value="">Select doctor and date first…</option>';
    return;
  }
  slotSelect.disabled = true;
  slotSelect.innerHTML = '<option value="">Loading slots…</option>';
  try {
    const data = await api.get(`/api/doctors/${doctorId}/slots`, { query: { date } });
    const slots = data?.slots || [];
    if (slots.length === 0) {
      slotSelect.innerHTML = '<option value="">No free slots on this date</option>';
      if (hintEl) hintEl.textContent = 'This doctor has no schedule windows or no free time on that date. Try another date or doctor.';
      return;
    }
    fillSelect(
      slotSelect,
      slots.map((s) => ({ value: s.time, label: `${s.time} – ${s.endTime} (${s.slotMinutes} min)` })),
      { placeholder: `Select a slot (${slots.length} free)…` }
    );
    slotSelect.disabled = false;
    if (hintEl) hintEl.textContent = `${slots.length} free slot${slots.length === 1 ? '' : 's'} on ${date}.`;
  } catch (err) {
    slotSelect.innerHTML = `<option value="">${escapeHtml(errorMessage(err))}</option>`;
    if (hintEl) hintEl.textContent = errorMessage(err);
  }
}

async function submitBook(event) {
  event.preventDefault();
  const alertBox = $('#book-alert');
  alertBox.classList.add('d-none');
  const patientId = Number($('#book-patient').value);
  const doctorId = Number($('#book-doctor').value);
  const date = $('#book-date').value;
  const time = $('#book-slot').value;
  const reason = $('#book-reason').value.trim();
  if (!patientId || !doctorId || !date || !time) {
    alertBox.textContent = 'Select a patient, doctor, date and free slot.';
    alertBox.classList.remove('d-none');
    return;
  }
  const body = { patientId, doctorId, date, time };
  if (reason) body.reason = reason;
  const btn = $('#book-submit');
  setBusy(btn, true, 'Booking…');
  try {
    const res = await api.post('/api/appointments', body);
    const appt = res?.appointment;
    hideModal('book-modal');
    showToast(`Appointment ${appt?.appointmentCode || ''} booked for ${appt?.patientName || 'patient'} on ${fmtDate(date)} at ${fmtTime(time)}.`);
    page = 1;
    await loadAppointments();
  } catch (err) {
    alertBox.textContent = errorMessage(err);
    alertBox.classList.remove('d-none');
  } finally {
    setBusy(btn, false);
  }
}

// ------------------------------------------------------- reschedule / cancel
function openRescheduleModal(appt) {
  currentAppt = appt;
  $('#reschedule-form').reset();
  $('#reschedule-alert').classList.add('d-none');
  $('#reschedule-line').innerHTML = `<strong>${escapeHtml(appt.appointmentCode)}</strong> — ${escapeHtml(appt.patientName)} with ${escapeHtml(appt.doctorName)}<br><span class="text-body-secondary">Current: ${fmtDate(appt.date)} at ${fmtTime(appt.time)}</span>`;
  const input = $('#reschedule-date');
  input.min = todayYmd();
  input.value = '';
  $('#reschedule-slot').disabled = true;
  $('#reschedule-slot').innerHTML = '<option value="">Select a date first…</option>';
  openModal('reschedule-modal');
  setTimeout(() => input.focus(), 250);
}

async function submitReschedule(event) {
  event.preventDefault();
  const alertBox = $('#reschedule-alert');
  alertBox.classList.add('d-none');
  if (!currentAppt) return;
  const date = $('#reschedule-date').value;
  const time = $('#reschedule-slot').value;
  const reason = $('#reschedule-reason').value.trim();
  if (!date || !time) {
    alertBox.textContent = 'Select a new date and a free time slot.';
    alertBox.classList.remove('d-none');
    return;
  }
  if (reason.length < 3) {
    alertBox.textContent = 'Enter a reason of at least 3 characters.';
    alertBox.classList.remove('d-none');
    return;
  }
  const btn = $('#reschedule-submit');
  setBusy(btn, true, 'Saving…');
  try {
    await api.patch(`/api/appointments/${currentAppt.id}/reschedule`, { date, time, reason });
    hideModal('reschedule-modal');
    showToast(`${currentAppt.appointmentCode} rescheduled to ${fmtDate(date)} at ${fmtTime(time)}.`);
    await loadAppointments();
  } catch (err) {
    alertBox.textContent = errorMessage(err);
    alertBox.classList.remove('d-none');
  } finally {
    setBusy(btn, false);
  }
}

function openCancelModal(appt) {
  currentAppt = appt;
  $('#cancel-appt-alert').classList.add('d-none');
  $('#cancel-appt-reason').value = '';
  $('#cancel-appt-line').innerHTML = `<strong>${escapeHtml(appt.appointmentCode)}</strong> — ${escapeHtml(appt.patientName)} with ${escapeHtml(appt.doctorName)} on ${fmtDate(appt.date)} at ${fmtTime(appt.time)}`;
  openModal('cancel-appt-modal');
  setTimeout(() => $('#cancel-appt-reason').focus(), 250);
}

async function submitCancel(event) {
  event.preventDefault();
  const alertBox = $('#cancel-appt-alert');
  alertBox.classList.add('d-none');
  if (!currentAppt) return;
  const reason = $('#cancel-appt-reason').value.trim();
  if (reason.length < 3) {
    alertBox.textContent = 'Enter a reason of at least 3 characters.';
    alertBox.classList.remove('d-none');
    return;
  }
  const btn = $('#cancel-appt-submit');
  setBusy(btn, true, 'Cancelling…');
  try {
    await api.post(`/api/appointments/${currentAppt.id}/cancel`, { reason });
    hideModal('cancel-appt-modal');
    showToast(`${currentAppt.appointmentCode} cancelled. The slot is free again.`);
    await loadAppointments();
  } catch (err) {
    alertBox.textContent = errorMessage(err);
    alertBox.classList.remove('d-none');
  } finally {
    setBusy(btn, false);
  }
}

async function checkIn(appt) {
  const ok = await confirmDialog({
    title: 'Check in appointment?',
    message: `Check in ${appt.appointmentCode} for ${appt.patientName}? A visit and a Routine-priority queue token for ${appt.departmentName} are created.`,
    confirmLabel: 'Check in & generate token',
    variant: 'primary',
  });
  if (!ok) return;
  try {
    const res = await api.post(`/api/appointments/${appt.id}/check-in`, {});
    const token = res?.queue?.entry?.tokenId || 'token';
    showToast(`${appt.appointmentCode} checked in. Token ${token} created in ${res?.queue?.entry?.departmentName || appt.departmentName}.`);
    await loadAppointments();
  } catch (err) {
    showToast(errorMessage(err), 'danger');
    await loadAppointments().catch(() => {});
  }
}

async function markNoShow(appt) {
  const ok = await confirmDialog({
    title: 'Mark as no-show?',
    message: `Mark ${appt.appointmentCode} (${appt.patientName}) as no-show? This is only allowed after the appointment time has passed.`,
    confirmLabel: 'Mark no-show',
    variant: 'warning',
  });
  if (!ok) return;
  try {
    await api.post(`/api/appointments/${appt.id}/no-show`, {});
    showToast(`${appt.appointmentCode} marked as no-show.`);
    await loadAppointments();
  } catch (err) {
    showToast(errorMessage(err), 'danger');
  }
}

// ------------------------------------------------------------------ events
function bindEvents() {
  $('#appt-filter-form').addEventListener('submit', (e) => {
    e.preventDefault();
    page = 1;
    loadAppointments();
  });
  $('#appt-filter-reset').addEventListener('click', () => {
    $('#appt-search').value = '';
    $('#appt-date').value = '';
    $('#appt-status').value = '';
    $('#appt-today-toggle').checked = true;
    page = 1;
    loadAppointments();
  });
  $('#appt-prev').addEventListener('click', () => {
    if (page > 1) {
      page -= 1;
      loadAppointments();
    }
  });
  $('#appt-next').addEventListener('click', () => {
    if (page < totalPages) {
      page += 1;
      loadAppointments();
    }
  });
  $('#appt-rows').addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-action]');
    if (!btn) return;
    const appt = lastRows.find((a) => a.id === Number(btn.dataset.id));
    if (!appt) return;
    const action = btn.dataset.action;
    if (action === 'checkin') checkIn(appt);
    else if (action === 'reschedule') openRescheduleModal(appt);
    else if (action === 'cancel') openCancelModal(appt);
    else if (action === 'noshow') markNoShow(appt);
  });

  // Book modal wiring
  $('#btn-book-appt').addEventListener('click', openBookModal);
  $('#book-form').addEventListener('submit', submitBook);
  $('#book-search-btn').addEventListener('click', () => searchPatients($('#book-search').value.trim(), '#book-patient'));
  $('#book-search').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      searchPatients($('#book-search').value.trim(), '#book-patient');
    }
  });
  $('#book-department').addEventListener('change', () => {
    const deptId = $('#book-department').value;
    const list = doctorsForDepartment(deptId);
    const sel = $('#book-doctor');
    if (!deptId) {
      sel.disabled = true;
      sel.innerHTML = '<option value="">Select department first…</option>';
    } else if (list.length === 0) {
      sel.disabled = true;
      sel.innerHTML = '<option value="">No active doctors in this department</option>';
    } else {
      fillSelect(
        sel,
        list.map((d) => ({ value: d.id, label: `${d.fullName} — ${d.specialization}${d.isAvailable ? '' : ' (unavailable)'}` })),
        { placeholder: 'Select doctor…' }
      );
      sel.disabled = false;
    }
    loadSlots('', '', $('#book-slot'), $('#book-slot-hint'));
    $('#book-slot').innerHTML = '<option value="">Select doctor and date first…</option>';
  });
  const refreshBookSlots = () => loadSlots($('#book-doctor').value, $('#book-date').value, $('#book-slot'), $('#book-slot-hint'));
  $('#book-doctor').addEventListener('change', refreshBookSlots);
  $('#book-date').addEventListener('change', refreshBookSlots);

  // Reschedule modal wiring
  $('#reschedule-form').addEventListener('submit', submitReschedule);
  $('#reschedule-date').addEventListener('change', () => {
    if (!currentAppt) return;
    loadSlots(currentAppt.doctorId, $('#reschedule-date').value, $('#reschedule-slot'), null);
  });
  $('#cancel-appt-form').addEventListener('submit', submitCancel);
}

function setupRealtime() {
  const debounced = () => {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => loadAppointments(), 900);
  };
  onSocket('appointment:updated', debounced);
  onSocket('queue:called', debounced);
  onSocket('socket:reconnected', debounced);
}

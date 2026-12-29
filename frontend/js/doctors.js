// Doctors page: directory, availability and weekly schedules.
import { api } from './api.js';
import {
  $,
  initShell,
  escapeHtml,
  showToast,
  errorMessage,
  openModal,
  hideModal,
  setBusy,
  fillSelect,
  ROLE_LABELS,
} from './ui.js';

const DAYS = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const PAGE_SIZE = 10;

let user = null;
let departments = [];
let page = 1;
let totalPages = 1;
let total = 0;
let lastRows = [];
let loadAbort = null;

const shell = await initShell({ active: 'doctors', title: 'Doctors', crumbs: ['Doctors'] });
if (shell) {
  user = shell.user;
  if (user.role === 'ADMIN') $('#btn-add-doctor').classList.remove('d-none');
  bindEvents();
  await init();
}

function showAlert(message) {
  const box = $('#doctors-alert');
  if (!message) {
    box.classList.add('d-none');
    return;
  }
  box.textContent = message;
  box.classList.remove('d-none');
}

async function init() {
  try {
    const data = await api.get('/api/departments');
    departments = data?.departments || [];
  } catch {
    departments = [];
  }
  const options = departments.map((d) => ({ value: d.id, label: `${d.name} (${d.code})` }));
  fillSelect($('#doctor-department'), options, { placeholder: 'All departments' });
  fillSelect($('#doc-department'), departments.filter((d) => d.isActive).map((d) => ({ value: d.id, label: `${d.name} (${d.code})` })), {
    placeholder: 'Select department…',
  });
  await loadDoctors();
}

function buildQuery() {
  const query = { page, limit: PAGE_SIZE };
  const search = $('#doctor-search').value.trim();
  const departmentId = $('#doctor-department').value;
  const available = $('#doctor-available').value;
  if (search) query.search = search;
  if (departmentId) query.departmentId = departmentId;
  if (available) query.available = available;
  return query;
}

async function loadDoctors() {
  if (loadAbort) loadAbort.abort();
  loadAbort = new AbortController();
  const signal = loadAbort.signal;
  showAlert('');
  currentMeta(signal);
}

async function currentMeta(signal) {
  const tbody = $('#doctor-rows');
  tbody.innerHTML = '<tr><td colspan="6" class="mq-empty">Loading doctors…</td></tr>';
  try {
    const res = await api.get('/api/doctors', { query: buildQuery(), signal });
    // res is { data, meta, message } because the endpoint returns meta.
    const doctors = res.data?.doctors || [];
    const meta = res.meta || { page, limit: PAGE_SIZE, total: 0, totalPages: 0 };
    lastRows = doctors;
    total = meta.total ?? doctors.length;
    totalPages = Math.max(1, meta.totalPages ?? 1);
    renderRows(doctors);
    $('#doctor-count').textContent = `${total} doctor${total === 1 ? '' : 's'}`;
    $('#doctor-page-info').textContent = total === 0 ? 'No doctors found' : `Page ${page} of ${totalPages}`;
    $('#doctor-prev').disabled = page <= 1;
    $('#doctor-next').disabled = page >= totalPages;
  } catch (err) {
    if (err?.name === 'AbortError') return;
    tbody.innerHTML = `<tr><td colspan="6" class="mq-empty">${escapeHtml(errorMessage(err))}</td></tr>`;
    $('#doctor-count').textContent = '';
    $('#doctor-page-info').textContent = '';
  }
}

function availabilityBadge(d) {
  const active = d.isAvailable && d.userActive && d.departmentActive;
  if (active) return '<span class="badge text-bg-success">Available</span>';
  const reasons = [];
  if (!d.isAvailable) reasons.push('marked unavailable');
  if (!d.userActive) reasons.push('account inactive');
  if (!d.departmentActive) reasons.push('department inactive');
  return `<span class="badge text-bg-secondary">Unavailable</span><div class="small text-body-secondary">${escapeHtml(reasons.join(', '))}</div>`;
}

function canToggle(d) {
  if (user.role === 'ADMIN') return true;
  return user.role === 'DOCTOR' && user.doctorId !== null && Number(user.doctorId) === Number(d.id);
}

function renderRows(doctors) {
  const tbody = $('#doctor-rows');
  if (doctors.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="mq-empty"><i class="bi bi-person-badge" aria-hidden="true"></i>No doctors match these filters.</td></tr>';
    return;
  }
  tbody.innerHTML = doctors
    .map((d) => {
      const actions = [
        `<button type="button" class="btn btn-sm btn-outline-primary" data-action="schedule" data-id="${d.id}" aria-label="Weekly schedule for ${escapeHtml(d.fullName)}"><i class="bi bi-calendar2-week me-1" aria-hidden="true"></i>Schedule</button>`,
      ];
      if (canToggle(d)) {
        actions.push(
          `<button type="button" class="btn btn-sm btn-outline-${d.isAvailable ? 'secondary' : 'success'}" data-action="toggle" data-id="${d.id}" aria-label="${d.isAvailable ? 'Mark unavailable' : 'Mark available'}: ${escapeHtml(d.fullName)}"><i class="bi ${d.isAvailable ? 'bi-pause-circle' : 'bi-play-circle'} me-1" aria-hidden="true"></i>${d.isAvailable ? 'Mark unavailable' : 'Mark available'}</button>`
        );
      }
      return `<tr>
        <td>
          <div class="fw-semibold">${escapeHtml(d.fullName)}</div>
          <div class="small text-body-secondary">${escapeHtml(d.email)}</div>
        </td>
        <td><div>${escapeHtml(d.departmentName)}</div><div class="small text-body-secondary"><span class="mq-token">${escapeHtml(d.departmentCode)}</span></div></td>
        <td><div>${escapeHtml(d.specialization)}</div><div class="small text-body-secondary">${escapeHtml(d.licenseNumber)}</div></td>
        <td>${escapeHtml(d.roomNumber || '—')}</td>
        <td>${availabilityBadge(d)}</td>
        <td class="text-end"><div class="d-flex flex-wrap gap-1 justify-content-end">${actions.join('')}</div></td>
      </tr>`;
    })
    .join('');
}

async function toggleAvailability(doctorId) {
  const d = lastRows.find((x) => x.id === doctorId);
  if (!d) return;
  try {
    const res = await api.patch(`/api/doctors/${doctorId}`, { isAvailable: !d.isAvailable });
    const updated = res?.doctor || res;
    showToast(`${d.fullName} is now ${updated?.isAvailable ? 'available' : 'unavailable'}.`);
    await loadDoctors();
  } catch (err) {
    showToast(errorMessage(err), 'danger');
  }
}

async function openSchedule(doctorId) {
  const d = lastRows.find((x) => x.id === doctorId);
  $('#schedule-title').textContent = `Weekly schedule • ${d?.fullName || 'Doctor'}`;
  $('#schedule-body').innerHTML = '<div class="mq-empty">Loading schedule…</div>';
  openModal('schedule-modal');
  try {
    const data = await api.get(`/api/doctors/${doctorId}/schedules`);
    const schedules = (data?.schedules || []).filter((s) => s.isActive);
    if (schedules.length === 0) {
      $('#schedule-body').innerHTML = '<div class="mq-empty"><i class="bi bi-calendar-x" aria-hidden="true"></i>No active weekly schedule is set for this doctor. Appointments cannot be booked until an administrator adds one.</div>';
      return;
    }
    const sorted = [...schedules].sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime));
    $('#schedule-body').innerHTML = `
      <div class="table-responsive"><table class="table table-sm mq-table mb-0">
        <thead><tr><th scope="col">Day</th><th scope="col">Start</th><th scope="col">End</th><th scope="col">Slot length</th></tr></thead>
        <tbody>${sorted
          .map(
            (s) => `<tr>
              <td>${escapeHtml(DAYS[s.dayOfWeek] || `Day ${s.dayOfWeek}`)}</td>
              <td>${escapeHtml(s.startTime)}</td>
              <td>${escapeHtml(s.endTime)}</td>
              <td>${s.slotMinutes} min</td>
            </tr>`
          )
          .join('')}</tbody>
      </table></div>
      <p class="mq-form-hint mb-0 mt-2">Times are 24-hour local hospital time. Only ${escapeHtml(d?.departmentName || 'the doctor\'s department')} appointment slots are generated from these windows.</p>`;
  } catch (err) {
    $('#schedule-body').innerHTML = `<div class="alert alert-danger mb-0" role="alert">${escapeHtml(errorMessage(err))}</div>`;
  }
}

async function submitAddDoctor(event) {
  event.preventDefault();
  const alertBox = $('#add-doctor-alert');
  alertBox.classList.add('d-none');
  const body = {
    fullName: $('#doc-fullname').value.trim(),
    email: $('#doc-email').value.trim(),
    password: $('#doc-password').value,
    departmentId: Number($('#doc-department').value),
    specialization: $('#doc-specialization').value.trim(),
    licenseNumber: $('#doc-license').value.trim(),
    isAvailable: $('#doc-isavailable').checked,
  };
  const phone = $('#doc-phone').value.trim();
  const roomNumber = $('#doc-room').value.trim();
  if (phone) body.phone = phone;
  if (roomNumber) body.roomNumber = roomNumber;
  if (!body.fullName || !body.email || !body.password || !body.departmentId || !body.specialization || !body.licenseNumber) {
    alertBox.textContent = 'Complete all required fields.';
    alertBox.classList.remove('d-none');
    return;
  }
  const btn = $('#add-doctor-submit');
  setBusy(btn, true, 'Creating…');
  try {
    const res = await api.post('/api/doctors', body);
    const doctor = res?.doctor;
    hideModal('add-doctor-modal');
    $('#add-doctor-form').reset();
    showToast(`Doctor ${doctor?.fullName || body.fullName} created. Share the initial password securely.`);
    page = 1;
    await loadDoctors();
  } catch (err) {
    alertBox.textContent = errorMessage(err);
    alertBox.classList.remove('d-none');
  } finally {
    setBusy(btn, false);
  }
}

function bindEvents() {
  $('#doctor-filter-form').addEventListener('submit', (e) => {
    e.preventDefault();
    page = 1;
    loadDoctors();
  });
  $('#doctor-filter-reset').addEventListener('click', () => {
    $('#doctor-search').value = '';
    $('#doctor-department').value = '';
    $('#doctor-available').value = '';
    page = 1;
    loadDoctors();
  });
  $('#doctor-prev').addEventListener('click', () => {
    if (page > 1) {
      page -= 1;
      loadDoctors();
    }
  });
  $('#doctor-next').addEventListener('click', () => {
    if (page < totalPages) {
      page += 1;
      loadDoctors();
    }
  });
  $('#doctor-rows').addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-action]');
    if (!btn) return;
    const id = Number(btn.dataset.id);
    if (btn.dataset.action === 'schedule') openSchedule(id);
    else if (btn.dataset.action === 'toggle') toggleAvailability(id);
  });
  $('#btn-add-doctor').addEventListener('click', () => {
    $('#add-doctor-alert').classList.add('d-none');
    openModal('add-doctor-modal');
    setTimeout(() => $('#doc-fullname').focus(), 250);
  });
  $('#add-doctor-form').addEventListener('submit', submitAddDoctor);
}

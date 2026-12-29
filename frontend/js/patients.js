// Patients page: search, registration (separate from visit/priority), profile, visit history.
import { api } from './api.js';
import {
  $,
  initShell,
  escapeHtml,
  fmtDate,
  fmtDateTime,
  statusPill,
  prioBadge,
  showToast,
  errorMessage,
  openModal,
  hideModal,
  setBusy,
  fillSelect,
  todayYmd,
} from './ui.js';

let session = null;
let page = 1;
let limit = 15;
let totalPages = 1;
let total = 0;
let currentPatient = null;
let departments = [];

const canRegister = () => ['ADMIN', 'RECEPTIONIST'].includes(session?.user?.role);

session = await initShell({ active: 'patients', title: 'Patients', crumbs: ['Patients'] });
if (session) {
  if (canRegister()) $('#btn-register-patient').classList.remove('d-none');
  loadDepartments();
  loadPatients();
  bindEvents();
}

async function loadDepartments() {
  try {
    const data = await api.get('/api/departments');
    departments = (data?.departments || []).filter((d) => d.isActive);
  } catch {
    departments = [];
  }
}

async function loadPatients() {
  const tbody = $('#patient-rows');
  tbody.innerHTML = '<tr><td colspan="7" class="mq-empty">Loading patients…</td></tr>';
  const query = {
    page,
    limit,
    search: $('#patient-search').value.trim(),
    gender: $('#patient-gender').value,
    bloodGroup: $('#patient-blood').value,
  };
  try {
    const res = await api.get('/api/patients', { query });
    const patients = res?.data?.patients || [];
    total = res?.meta?.total ?? patients.length;
    totalPages = res?.meta?.totalPages ?? 1;
    $('#patient-count').textContent = `${total} patient${total === 1 ? '' : 's'}`;
    $('#patient-page-info').textContent = `Page ${page} of ${totalPages}`;
    $('#patient-prev').disabled = page <= 1;
    $('#patient-next').disabled = page >= totalPages;
    if (patients.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="mq-empty"><i class="bi bi-people" aria-hidden="true"></i>No patients match your filters.</td></tr>';
      return;
    }
    tbody.innerHTML = patients
      .map(
        (p) => `<tr>
          <td><span class="mq-token">${escapeHtml(p.patientCode)}</span></td>
          <td><div class="fw-semibold">${escapeHtml(p.fullName)}</div><div class="small text-body-secondary">${escapeHtml(p.email || '')}</div></td>
          <td>${escapeHtml(p.gender)}</td>
          <td>${fmtDate(p.dateOfBirth)}</td>
          <td>${escapeHtml(p.phone)}</td>
          <td>${escapeHtml(p.bloodGroup)}</td>
          <td class="text-end text-nowrap">
            <button type="button" class="btn btn-sm btn-outline-primary" data-action="view" data-id="${p.id}" aria-label="View ${escapeHtml(p.fullName)}"><i class="bi bi-eye me-1" aria-hidden="true"></i>View</button>
            ${canRegister() ? `<button type="button" class="btn btn-sm btn-outline-secondary" data-action="visit" data-id="${p.id}" aria-label="New visit and check-in for ${escapeHtml(p.fullName)}"><i class="bi bi-clipboard2-plus" aria-hidden="true"></i></button>` : ''}
          </td>
        </tr>`
      )
      .join('');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="7" class="mq-empty">${escapeHtml(errorMessage(err))}</td></tr>`;
  }
}

function bindEvents() {
  $('#patient-filter-form').addEventListener('submit', (e) => {
    e.preventDefault();
    page = 1;
    loadPatients();
  });
  $('#patient-filter-reset').addEventListener('click', () => {
    $('#patient-search').value = '';
    $('#patient-gender').value = '';
    $('#patient-blood').value = '';
    page = 1;
    loadPatients();
  });
  $('#patient-prev').addEventListener('click', () => {
    if (page > 1) {
      page -= 1;
      loadPatients();
    }
  });
  $('#patient-next').addEventListener('click', () => {
    if (page < totalPages) {
      page += 1;
      loadPatients();
    }
  });
  $('#patient-rows').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const id = Number(btn.dataset.id);
    if (btn.dataset.action === 'view') openPatient(id);
    if (btn.dataset.action === 'visit') openVisitModal(id);
  });
  $('#btn-register-patient').addEventListener('click', openRegisterModal);
  $('#register-form').addEventListener('submit', submitRegister);
  $('#visit-form').addEventListener('submit', submitVisit);
  $('#btn-patient-new-visit-footer').addEventListener('click', () => {
    if (currentPatient) {
      hideModal('patient-modal');
      openVisitModal(currentPatient.id);
    }
  });
}

function openRegisterModal() {
  $('#register-form').reset();
  $('#register-alert').classList.add('d-none');
  $('#reg-dob').max = todayYmd();
  openModal('register-modal');
  setTimeout(() => $('#reg-fullname').focus(), 250);
}

async function submitRegister(event) {
  event.preventDefault();
  const alertBox = $('#register-alert');
  alertBox.classList.add('d-none');
  const body = {
    fullName: $('#reg-fullname').value.trim(),
    dateOfBirth: $('#reg-dob').value,
    gender: $('#reg-gender').value,
    phone: $('#reg-phone').value.trim(),
    bloodGroup: $('#reg-blood').value || 'UNKNOWN',
  };
  const email = $('#reg-email').value.trim();
  const address = $('#reg-address').value.trim();
  const emName = $('#reg-em-name').value.trim();
  const emPhone = $('#reg-em-phone').value.trim();
  if (email) body.email = email;
  if (address) body.address = address;
  if (emName) body.emergencyContactName = emName;
  if (emPhone) body.emergencyContactPhone = emPhone;

  if (!body.fullName || !body.dateOfBirth || !body.gender || !body.phone) {
    alertBox.textContent = 'Full name, date of birth, gender and phone are required.';
    alertBox.classList.remove('d-none');
    return;
  }

  const btn = $('#register-submit');
  setBusy(btn, true, 'Registering…');
  try {
    const data = await api.post('/api/patients', body);
    hideModal('register-modal');
    showToast(`Patient ${data.patient.patientCode} (${data.patient.fullName}) registered.`);
    page = 1;
    await loadPatients();
  } catch (err) {
    alertBox.textContent = `${errorMessage(err)}${err.details?.existingPatientCode ? ` Existing record: ${err.details.existingPatientCode}.` : ''}`;
    alertBox.classList.remove('d-none');
  } finally {
    setBusy(btn, false);
  }
}

async function openPatient(id) {
  const modalBtn = $('#btn-patient-new-visit-footer');
  modalBtn.classList.add('d-none');
  $('#patient-modal-title').textContent = 'Patient details';
  $('#patient-modal-body').innerHTML = '<div class="mq-empty">Loading patient…</div>';
  openModal('patient-modal');
  try {
    const [patientRes, visitsRes, apptsRes] = await Promise.all([
      api.get(`/api/patients/${id}`),
      api.get(`/api/patients/${id}/visits`, { query: { limit: 10 } }),
      api.get(`/api/patients/${id}/appointments`, { query: { limit: 10 } }),
    ]);
    const p = patientRes.patient;
    currentPatient = p;
    $('#patient-modal-title').textContent = `${p.fullName} • ${p.patientCode}`;
    if (canRegister()) modalBtn.classList.remove('d-none');

    const visits = visitsRes?.data?.visits || [];
    const appts = apptsRes?.data?.appointments || [];

    const visitHtml =
      visits.length === 0
        ? '<div class="mq-empty">No visits yet.</div>'
        : visits
            .map(
              (v) => `<div class="border rounded p-2 mb-2">
                <div class="d-flex justify-content-between flex-wrap gap-2">
                  <div><span class="mq-token">${escapeHtml(v.visitCode)}</span> <span class="small text-body-secondary">${fmtDate(v.visitDate)}</span></div>
                  ${statusPill(v.status)}
                </div>
                ${v.chiefComplaint ? `<div class="small mt-1">${escapeHtml(v.chiefComplaint)}</div>` : ''}
                ${
                  (v.queueEntries || []).length
                    ? `<div class="mt-2 d-flex flex-column gap-1">${v.queueEntries
                        .map(
                          (q) => `<div class="small d-flex align-items-center gap-2 flex-wrap">
                            <span class="mq-token">${escapeHtml(q.tokenId)}</span>
                            <span>${escapeHtml(q.departmentCode)}</span>
                            ${prioBadge(q.priorityLevel, q.priorityName)}
                            ${statusPill(q.status)}
                          </div>`
                        )
                        .join('')}</div>`
                    : '<div class="small text-body-secondary mt-1">No queue entry for this visit.</div>'
                }
              </div>`
            )
            .join('');

    const apptHtml =
      appts.length === 0
        ? '<div class="mq-empty">No appointments yet.</div>'
        : `<div class="table-responsive"><table class="table table-sm mq-table mb-0">
            <thead><tr><th scope="col">Code</th><th scope="col">Date</th><th scope="col">Doctor</th><th scope="col">Status</th></tr></thead>
            <tbody>${appts
              .map(
                (a) => `<tr><td><span class="mq-token">${escapeHtml(a.appointmentCode)}</span></td><td>${fmtDate(a.date)} ${escapeHtml(a.time || '')}</td><td>${escapeHtml(a.doctorName)}</td><td>${statusPill(a.status)}</td></tr>`
              )
              .join('')}</tbody></table></div>`;

    $('#patient-modal-body').innerHTML = `
      <dl class="row mb-3">
        <dt class="col-sm-4">Patient code</dt><dd class="col-sm-8"><span class="mq-token">${escapeHtml(p.patientCode)}</span></dd>
        <dt class="col-sm-4">Full name</dt><dd class="col-sm-8">${escapeHtml(p.fullName)}</dd>
        <dt class="col-sm-4">Date of birth / gender</dt><dd class="col-sm-8">${fmtDate(p.dateOfBirth)} • ${escapeHtml(p.gender)}</dd>
        <dt class="col-sm-4">Phone</dt><dd class="col-sm-8">${escapeHtml(p.phone)}</dd>
        <dt class="col-sm-4">E-mail</dt><dd class="col-sm-8">${escapeHtml(p.email || '—')}</dd>
        <dt class="col-sm-4">Blood group</dt><dd class="col-sm-8">${escapeHtml(p.bloodGroup)}</dd>
        <dt class="col-sm-4">Address</dt><dd class="col-sm-8">${escapeHtml(p.address || '—')}</dd>
        <dt class="col-sm-4">Emergency contact</dt><dd class="col-sm-8">${escapeHtml(p.emergencyContactName || '—')} ${escapeHtml(p.emergencyContactPhone || '')}</dd>
        <dt class="col-sm-4">Registered</dt><dd class="col-sm-8">${fmtDateTime(p.createdAt)}</dd>
        ${p.activeVisits?.length ? `<dt class="col-sm-4">Open visits</dt><dd class="col-sm-8">${p.activeVisits.map((v) => `<span class="mq-token">${escapeHtml(v.visitCode)}</span>`).join(', ')}</dd>` : ''}
      </dl>
      <h3 class="h6 mb-2">Visit history</h3>
      ${visitHtml}
      <h3 class="h6 mb-2 mt-3">Appointments</h3>
      ${apptHtml}`;
  } catch (err) {
    $('#patient-modal-body').innerHTML = `<div class="alert alert-danger mb-0">${escapeHtml(errorMessage(err))}</div>`;
  }
}

async function openVisitModal(patientId) {
  $('#visit-form').reset();
  $('#visit-alert').classList.add('d-none');
  try {
    const res = await api.get(`/api/patients/${patientId}`);
    currentPatient = res.patient;
  } catch (err) {
    showToast(errorMessage(err), 'danger');
    return;
  }
  if (departments.length === 0) await loadDepartments();
  fillSelect(
    $('#visit-department'),
    departments.map((d) => ({ value: d.id, label: `${d.name} (${d.code}) — ${d.waitingCount} waiting` })),
    { placeholder: 'Select a department…' }
  );
  $('#visit-patient-line').innerHTML = `Patient: <strong>${escapeHtml(currentPatient.fullName)}</strong> <span class="mq-token">${escapeHtml(currentPatient.patientCode)}</span>`;
  openModal('visit-modal');
}

async function submitVisit(event) {
  event.preventDefault();
  const alertBox = $('#visit-alert');
  alertBox.classList.add('d-none');
  const departmentId = Number($('#visit-department').value);
  const chiefComplaint = $('#visit-complaint').value.trim();
  if (!departmentId) {
    alertBox.textContent = 'Select a department.';
    alertBox.classList.remove('d-none');
    return;
  }
  if (!currentPatient) return;
  const btn = $('#visit-submit');
  setBusy(btn, true, 'Creating token…');
  try {
    const visitData = await api.post('/api/visits', {
      patientId: currentPatient.id,
      ...(chiefComplaint ? { chiefComplaint } : {}),
    });
    const checkin = await api.post('/api/queue/check-in', {
      visitId: visitData.visit.id,
      departmentId,
    });
    hideModal('visit-modal');
    showToast(`Token ${checkin.entry.tokenId} created for ${currentPatient.fullName} (${checkin.entry.departmentName}).`);
    loadPatients();
  } catch (err) {
    alertBox.textContent = errorMessage(err);
    alertBox.classList.remove('d-none');
  } finally {
    setBusy(btn, false);
  }
}

// Medical records page (DOCTOR / NURSE only): list, view, create and edit records.
import { api } from './api.js';
import {
  $,
  initShell,
  escapeHtml,
  fmtDateTime,
  titleCase,
  showToast,
  errorMessage,
  openModal,
  hideModal,
  setBusy,
  confirmDialog,
} from './ui.js';

const PAGE_SIZE = 10;
const TYPE_LABELS = {
  CONSULTATION_NOTE: 'Consultation note',
  DIAGNOSIS: 'Diagnosis',
  PRESCRIPTION: 'Prescription',
  LAB_RESULT: 'Lab result',
  VITALS: 'Vitals',
};

let user = null;
let page = 1;
let totalPages = 1;
let lastRows = [];
let currentRecord = null;
let editingId = null;
let loadAbort = null;

const shell = await initShell({ active: 'records', title: 'Medical records', crumbs: ['Medical records'], roles: ['DOCTOR', 'NURSE'] });
if (shell) {
  user = shell.user;
  bindEvents();
  await loadRecords();
}

function showAlert(message) {
  const box = $('#records-alert');
  if (!message) {
    box.classList.add('d-none');
    return;
  }
  box.textContent = message;
  box.classList.remove('d-none');
}

function buildQuery() {
  const query = { page, limit: PAGE_SIZE };
  const visitId = $('#records-visit').value.trim();
  const patientId = $('#records-patient').value.trim();
  const recordType = $('#records-type').value;
  if (visitId) query.visitId = visitId;
  if (patientId) query.patientId = patientId;
  if (recordType) query.recordType = recordType;
  return query;
}

async function loadRecords() {
  if (loadAbort) loadAbort.abort();
  loadAbort = new AbortController();
  const signal = loadAbort.signal;
  showAlert('');
  currentMeta(signal);
}

async function currentMeta(signal) {
  const tbody = $('#records-rows');
  try {
    const res = await api.get('/api/records', { query: buildQuery(), signal });
    const records = res?.data?.records || [];
    const meta = res?.meta || {};
    lastRows = records;
    totalPages = Math.max(1, meta.totalPages ?? 1);
    const total = meta.total ?? records.length;
    renderRows(records);
    $('#records-count').textContent = `${total} record${total === 1 ? '' : 's'}`;
    $('#records-page-info').textContent = total === 0 ? 'No records found' : `Page ${page} of ${totalPages}`;
    $('#records-prev').disabled = page <= 1;
    $('#records-next').disabled = page >= totalPages;
  } catch (err) {
    if (err?.name === 'AbortError') return;
    tbody.innerHTML = `<tr><td colspan="7" class="mq-empty">${escapeHtml(errorMessage(err))}</td></tr>`;
    $('#records-count').textContent = '';
    $('#records-page-info').textContent = '';
  }
}

function renderRows(records) {
  const tbody = $('#records-rows');
  if (records.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" class="mq-empty"><i class="bi bi-folder2-open" aria-hidden="true"></i>No medical records match these filters. Create a record for one of your visits, or ask a nurse to check in the visit.</td></tr>';
    return;
  }
  tbody.innerHTML = records
    .map(
      (r) => `<tr>
        <td><div class="fw-semibold">${escapeHtml(r.title)}</div><div class="small text-body-secondary text-truncate mq-record-snippet">${escapeHtml(r.content)}</div></td>
        <td><div>${escapeHtml(r.patientName)}</div><div class="small text-body-secondary">${escapeHtml(r.patientCode)}</div></td>
        <td><span class="mq-token">${escapeHtml(r.visitCode || `#${r.visitId}`)}</span><div class="small text-body-secondary">visit ID ${r.visitId}</div></td>
        <td><span class="badge text-bg-light border">${escapeHtml(TYPE_LABELS[r.recordType] || r.recordType)}</span></td>
        <td><div>${escapeHtml(r.createdByName || '—')}</div>${r.doctorName ? `<div class="small text-body-secondary">${escapeHtml(r.doctorName)}</div>` : ''}</td>
        <td class="small text-nowrap">${fmtDateTime(r.createdAt)}</td>
        <td class="text-end"><button type="button" class="btn btn-sm btn-outline-primary" data-action="view" data-id="${r.id}" aria-label="View record ${escapeHtml(r.title)}"><i class="bi bi-eye me-1" aria-hidden="true"></i>View</button></td>
      </tr>`
    )
    .join('');
}

function vitalsHtml(r) {
  const items = [
    ['Blood pressure', r.bloodPressure],
    ['Temperature', r.temperatureC !== null && r.temperatureC !== undefined ? `${r.temperatureC} °C` : null],
    ['Pulse', r.pulseBpm !== null && r.pulseBpm !== undefined ? `${r.pulseBpm} bpm` : null],
    ['Weight', r.weightKg !== null && r.weightKg !== undefined ? `${r.weightKg} kg` : null],
    ['Height', r.heightCm !== null && r.heightCm !== undefined ? `${r.heightCm} cm` : null],
  ].filter(([, v]) => v !== null && v !== undefined && v !== '');
  if (items.length === 0) return '';
  return `<h3 class="h6 mt-4 mb-2">Vitals</h3>
    <div class="d-flex flex-wrap gap-2">${items
      .map(([k, v]) => `<span class="badge text-bg-light border">${escapeHtml(k)}: ${escapeHtml(v)}</span>`)
      .join('')}</div>`;
}

async function openRecord(id) {
  currentRecord = null;
  $('#record-view-title').textContent = 'Medical record';
  $('#record-view-body').innerHTML = '<div class="mq-empty">Loading record…</div>';
  $('#btn-edit-record').classList.add('d-none');
  openModal('record-view-modal');
  try {
    const data = await api.get(`/api/records/${id}`);
    const r = data?.record || data;
    currentRecord = r;
    $('#record-view-title').textContent = `${r.title} • ${TYPE_LABELS[r.recordType] || r.recordType}`;
    $('#record-view-body').innerHTML = `
      <dl class="row small mb-3">
        <dt class="col-sm-3">Patient</dt><dd class="col-sm-9"><strong>${escapeHtml(r.patientName)}</strong> (${escapeHtml(r.patientCode)})</dd>
        <dt class="col-sm-3">Visit</dt><dd class="col-sm-9"><span class="mq-token">${escapeHtml(r.visitCode || `#${r.visitId}`)}</span> (visit ID ${r.visitId})</dd>
        <dt class="col-sm-3">Type</dt><dd class="col-sm-9">${escapeHtml(TYPE_LABELS[r.recordType] || r.recordType)}</dd>
        <dt class="col-sm-3">Author</dt><dd class="col-sm-9">${escapeHtml(r.createdByName || '—')}${r.doctorName ? ` • ${escapeHtml(r.doctorName)}` : ''}</dd>
        <dt class="col-sm-3">Created</dt><dd class="col-sm-9">${fmtDateTime(r.createdAt)}</dd>
        <dt class="col-sm-3">Updated</dt><dd class="col-sm-9">${fmtDateTime(r.updatedAt)}</dd>
      </dl>
      <h3 class="h6 mb-2">Content</h3>
      <div class="border rounded p-3 mq-record-content">${escapeHtml(r.content).replaceAll('\n', '<br>')}</div>
      ${vitalsHtml(r)}
      <p class="mq-form-hint mt-3 mb-0">This read was written to the audit log.</p>`;
    $('#btn-edit-record').classList.remove('d-none');
  } catch (err) {
    $('#record-view-body').innerHTML = `<div class="alert alert-danger mb-0" role="alert">${escapeHtml(errorMessage(err))}</div>`;
  }
}

function openCreateForm() {
  editingId = null;
  currentRecord = null;
  $('#record-form').reset();
  $('#record-form-alert').classList.add('d-none');
  $('#record-form-title').textContent = 'New medical record';
  $('#record-visit-wrap').classList.remove('d-none');
  const visitId = $('#records-visit').value.trim();
  if (visitId) $('#record-visit').value = visitId;
  openModal('record-form-modal');
  setTimeout(() => ($('#record-visit').value ? $('#record-type').focus() : $('#record-visit').focus()), 250);
}

function openEditForm() {
  if (!currentRecord) return;
  editingId = currentRecord.id;
  $('#record-form').reset();
  $('#record-form-alert').classList.add('d-none');
  $('#record-form-title').textContent = `Edit record • ${currentRecord.title}`;
  $('#record-visit-wrap').classList.add('d-none');
  $('#record-type').value = currentRecord.recordType;
  $('#record-title').value = currentRecord.title;
  $('#record-content').value = currentRecord.content;
  $('#record-bp').value = currentRecord.bloodPressure || '';
  setNum('#record-temp', currentRecord.temperatureC);
  setNum('#record-pulse', currentRecord.pulseBpm);
  setNum('#record-weight', currentRecord.weightKg);
  setNum('#record-height', currentRecord.heightCm);
  hideModal('record-view-modal');
  openModal('record-form-modal');
  setTimeout(() => $('#record-title').focus(), 250);
}

function setNum(sel, value) {
  $(sel).value = value === null || value === undefined ? '' : String(value);
}

function numOrUndef(sel, int = false) {
  const raw = $(sel).value.trim();
  if (raw === '') return undefined;
  const n = Number(raw);
  if (Number.isNaN(n)) return undefined;
  return int ? Math.round(n) : n;
}

async function submitRecord(event) {
  event.preventDefault();
  const alertBox = $('#record-form-alert');
  alertBox.classList.add('d-none');
  const payload = {
    recordType: $('#record-type').value,
    title: $('#record-title').value.trim(),
    content: $('#record-content').value.trim(),
  };
  const bp = $('#record-bp').value.trim();
  const temp = numOrUndef('#record-temp');
  const pulse = numOrUndef('#record-pulse', true);
  const weight = numOrUndef('#record-weight');
  const height = numOrUndef('#record-height');

  if (!payload.recordType || payload.title.length < 2 || payload.content.length < 2) {
    alertBox.textContent = 'Select a record type and enter a title and content (at least 2 characters each).';
    alertBox.classList.remove('d-none');
    return;
  }

  if (editingId === null) {
    const visitId = Number($('#record-visit').value);
    if (!Number.isInteger(visitId) || visitId < 1) {
      alertBox.textContent = 'Enter the numeric visit ID. You can find it in the visit details or in the visit row of a record.';
      alertBox.classList.remove('d-none');
      return;
    }
    payload.visitId = visitId;
    if (bp) payload.bloodPressure = bp;
    if (temp !== undefined) payload.temperatureC = temp;
    if (pulse !== undefined) payload.pulseBpm = pulse;
    if (weight !== undefined) payload.weightKg = weight;
    if (height !== undefined) payload.heightCm = height;
  } else {
    // For edits always send the vitals fields so cleared values are removed.
    payload.bloodPressure = bp;
    payload.temperatureC = temp === undefined ? null : temp;
    payload.pulseBpm = pulse === undefined ? null : pulse;
    payload.weightKg = weight === undefined ? null : weight;
    payload.heightCm = height === undefined ? null : height;
  }

  const btn = $('#record-submit');
  setBusy(btn, true, 'Saving…');
  try {
    if (editingId === null) {
      const res = await api.post('/api/records', payload);
      const rec = res?.record || res;
      hideModal('record-form-modal');
      showToast(`Record "${rec?.title || payload.title}" created for visit ${rec?.visitCode || payload.visitId}.`);
      page = 1;
    } else {
      const res = await api.patch(`/api/records/${editingId}`, payload);
      const rec = res?.record || res;
      hideModal('record-form-modal');
      showToast(`Record "${rec?.title || payload.title}" updated.`);
    }
    await loadRecords();
  } catch (err) {
    if (err.code === 'VALIDATION_ERROR' && err.message) {
      alertBox.textContent = errorMessage(err);
    } else {
      alertBox.textContent = errorMessage(err);
    }
    alertBox.classList.remove('d-none');
  } finally {
    setBusy(btn, false);
  }
}

function bindEvents() {
  $('#records-filter-form').addEventListener('submit', (e) => {
    e.preventDefault();
    page = 1;
    loadRecords();
  });
  $('#records-filter-reset').addEventListener('click', () => {
    $('#records-visit').value = '';
    $('#records-patient').value = '';
    $('#records-type').value = '';
    page = 1;
    loadRecords();
  });
  $('#records-prev').addEventListener('click', () => {
    if (page > 1) {
      page -= 1;
      loadRecords();
    }
  });
  $('#records-next').addEventListener('click', () => {
    if (page < totalPages) {
      page += 1;
      loadRecords();
    }
  });
  $('#records-rows').addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-action="view"]');
    if (btn) openRecord(Number(btn.dataset.id));
  });
  $('#btn-new-record').addEventListener('click', openCreateForm);
  $('#btn-edit-record').addEventListener('click', openEditForm);
  $('#record-form').addEventListener('submit', submitRecord);
}

// Settings & audit (ADMIN only): staff accounts, departments, audit log.
import { api } from './api.js';
import {
  $,
  initShell,
  escapeHtml,
  fmtDateTime,
  fmtDate,
  showToast,
  errorMessage,
  openModal,
  hideModal,
  setBusy,
  confirmDialog,
  roleBadge,
  titleCase,
} from './ui.js';

const PAGE_SIZE = 10;

let user = null;
let usersPage = 1;
let usersTotalPages = 1;
let usersRows = [];
let resetTarget = null;
let auditPage = 1;
let auditTotalPages = 1;
let departments = [];

const shell = await initShell({ active: 'settings', title: 'Settings & audit', crumbs: ['Settings & audit'], roles: ['ADMIN'] });
if (shell) {
  user = shell.user;
  bindEvents();
  await Promise.all([loadUsers(), loadDepartments(), loadAudit()]);
}

function showAlert(message) {
  const box = $('#settings-alert');
  if (!message) {
    box.classList.add('d-none');
    return;
  }
  box.textContent = message;
  box.classList.remove('d-none');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ================================================================== USERS
async function loadUsers() {
  const query = { page: usersPage, limit: PAGE_SIZE };
  const search = $('#users-search').value.trim();
  const role = $('#users-role').value;
  const isActive = $('#users-active').value;
  if (search) query.search = search;
  if (role) query.role = role;
  if (isActive) query.isActive = isActive;
  const tbody = $('#users-rows');
  try {
    const res = await api.get('/api/users', { query });
    const users = res?.data?.users || [];
    const meta = res?.meta || {};
    usersRows = users;
    usersTotalPages = Math.max(1, meta.totalPages ?? 1);
    const total = meta.total ?? users.length;
    renderUsers(users);
    $('#users-count').textContent = `${total} account${total === 1 ? '' : 's'}`;
    $('#users-page-info').textContent = total === 0 ? 'No accounts found' : `Page ${usersPage} of ${usersTotalPages}`;
    $('#users-prev').disabled = usersPage <= 1;
    $('#users-next').disabled = usersPage >= usersTotalPages;
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="6" class="mq-empty">${escapeHtml(errorMessage(err))}</td></tr>`;
  }
}

function renderUsers(users) {
  const tbody = $('#users-rows');
  if (users.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="mq-empty"><i class="bi bi-people" aria-hidden="true"></i>No staff accounts match these filters.</td></tr>';
    return;
  }
  tbody.innerHTML = users
    .map((u) => {
      const self = u.id === user.id;
      const toggleLabel = u.isActive ? 'Deactivate' : 'Activate';
      return `<tr>
        <td><div class="fw-semibold">${escapeHtml(u.fullName)}${self ? ' <span class="badge text-bg-light border">You</span>' : ''}</div><div class="small text-body-secondary">${escapeHtml(u.email)}</div></td>
        <td>${roleBadge(u.role)}</td>
        <td>${escapeHtml(u.phone || '—')}</td>
        <td class="small text-nowrap">${u.lastLoginAt ? fmtDateTime(u.lastLoginAt) : 'Never'}</td>
        <td>${u.isActive ? '<span class="badge text-bg-success">Active</span>' : '<span class="badge text-bg-secondary">Inactive</span>'}</td>
        <td class="text-end text-nowrap">
          <button type="button" class="btn btn-sm btn-outline-${u.isActive ? 'danger' : 'success'}" data-action="toggle" data-id="${u.id}" ${self ? 'disabled title="You cannot deactivate your own account"' : ''} aria-label="${toggleLabel} ${escapeHtml(u.fullName)}"><i class="bi ${u.isActive ? 'bi-person-dash' : 'bi-person-check'} me-1" aria-hidden="true"></i>${toggleLabel}</button>
          <button type="button" class="btn btn-sm btn-outline-warning" data-action="reset" data-id="${u.id}" aria-label="Reset password for ${escapeHtml(u.fullName)}"><i class="bi bi-key me-1" aria-hidden="true"></i>Reset password</button>
        </td>
      </tr>`;
    })
    .join('');
}

async function toggleUser(userId) {
  const u = usersRows.find((x) => x.id === userId);
  if (!u) return;
  const next = !u.isActive;
  const ok = await confirmDialog({
    title: next ? 'Activate staff account?' : 'Deactivate staff account?',
    message: next
      ? `${u.fullName} (${u.email}) will be able to sign in again.`
      : `${u.fullName} (${u.email}) will be signed out and cannot sign in until reactivated. Existing sessions are ended on the next request.`,
    confirmLabel: next ? 'Activate' : 'Deactivate',
    variant: next ? 'success' : 'danger',
  });
  if (!ok) return;
  try {
    await api.patch(`/api/users/${userId}`, { isActive: next });
    showToast(`${u.fullName} is now ${next ? 'active' : 'inactive'}.`);
    await loadUsers();
  } catch (err) {
    showToast(errorMessage(err), 'danger');
  }
}

function openUserModal() {
  $('#user-form').reset();
  $('#user-form-alert').classList.add('d-none');
  openModal('user-modal');
  setTimeout(() => $('#user-fullname').focus(), 250);
}

async function submitUser(event) {
  event.preventDefault();
  const alertBox = $('#user-form-alert');
  alertBox.classList.add('d-none');
  const body = {
    fullName: $('#user-fullname').value.trim(),
    email: $('#user-email').value.trim(),
    role: $('#user-role').value,
    password: $('#user-password').value,
  };
  const phone = $('#user-phone').value.trim();
  if (phone) body.phone = phone;
  if (!body.fullName || !body.email || !body.role || !body.password) {
    alertBox.textContent = 'Complete all required fields.';
    alertBox.classList.remove('d-none');
    return;
  }
  const btn = $('#user-submit');
  setBusy(btn, true, 'Creating…');
  try {
    const res = await api.post('/api/users', body);
    hideModal('user-modal');
    showToast(`Staff account created for ${res?.user?.fullName || body.fullName} (${res?.user?.role || body.role}).`);
    usersPage = 1;
    await loadUsers();
  } catch (err) {
    alertBox.textContent = errorMessage(err);
    alertBox.classList.remove('d-none');
  } finally {
    setBusy(btn, false);
  }
}

function openResetModal(userId) {
  const u = usersRows.find((x) => x.id === userId);
  if (!u) return;
  resetTarget = u;
  $('#reset-form').reset();
  $('#reset-alert').classList.add('d-none');
  $('#reset-line').innerHTML = `<strong>${escapeHtml(u.fullName)}</strong> — ${escapeHtml(u.email)} (${escapeHtml(titleCase(u.role))})`;
  openModal('reset-modal');
  setTimeout(() => $('#reset-password').focus(), 250);
}

async function submitReset(event) {
  event.preventDefault();
  const alertBox = $('#reset-alert');
  alertBox.classList.add('d-none');
  if (!resetTarget) return;
  const password = $('#reset-password').value;
  if (password.length < 8) {
    alertBox.textContent = 'The new password must be at least 8 characters long.';
    alertBox.classList.remove('d-none');
    return;
  }
  const btn = $('#reset-submit');
  setBusy(btn, true, 'Saving…');
  try {
    await api.post(`/api/users/${resetTarget.id}/reset-password`, { password });
    hideModal('reset-modal');
    showToast(`Password reset for ${resetTarget.fullName}. Share the new password securely.`);
  } catch (err) {
    alertBox.textContent = errorMessage(err);
    alertBox.classList.remove('d-none');
  } finally {
    setBusy(btn, false);
  }
}

// ============================================================ DEPARTMENTS
async function loadDepartments() {
  const tbody = $('#depts-rows');
  try {
    const data = await api.get('/api/departments');
    departments = data?.departments || [];
    if (departments.length === 0) {
      tbody.innerHTML = '<tr><td colspan="8" class="mq-empty"><i class="bi bi-hospital" aria-hidden="true"></i>No departments yet. Click <strong>Add department</strong> to create your first department queue.</td></tr>';
      return;
    }
    tbody.innerHTML = departments
      .map(
        (d) => `<tr>
          <td><div class="fw-semibold">${escapeHtml(d.name)}</div><div class="small text-body-secondary"><span class="mq-token">${escapeHtml(d.code)}</span></div></td>
          <td>${escapeHtml(d.location || '—')}</td>
          <td class="text-end fw-semibold">${d.waitingCount}</td>
          <td class="text-end">${d.calledCount}</td>
          <td class="text-end">${d.inConsultationCount}</td>
          <td class="text-end">${d.doctorCount} (${d.availableDoctorCount})</td>
          <td>${d.isActive ? '<span class="badge text-bg-success">Active</span>' : '<span class="badge text-bg-secondary">Inactive</span>'}</td>
          <td class="text-end text-nowrap">
            <a class="btn btn-sm btn-outline-primary" href="/queue.html?dept=${d.id}" aria-label="Open ${escapeHtml(d.name)} queue"><i class="bi bi-list-ol" aria-hidden="true"></i></a>
            <button type="button" class="btn btn-sm btn-outline-${d.isActive ? 'danger' : 'success'}" data-action="toggle-dept" data-id="${d.id}" aria-label="${d.isActive ? 'Deactivate' : 'Activate'} ${escapeHtml(d.name)}"><i class="bi ${d.isActive ? 'bi-pause-circle' : 'bi-play-circle'} me-1" aria-hidden="true"></i>${d.isActive ? 'Deactivate' : 'Activate'}</button>
          </td>
        </tr>`
      )
      .join('');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="8" class="mq-empty">${escapeHtml(errorMessage(err))}</td></tr>`;
  }
}

function openDeptModal() {
  $('#dept-form').reset();
  $('#dept-form-alert').classList.add('d-none');
  openModal('dept-modal');
  setTimeout(() => $('#dept-code').focus(), 250);
}

async function submitDept(event) {
  event.preventDefault();
  const alertBox = $('#dept-form-alert');
  alertBox.classList.add('d-none');
  const code = $('#dept-code').value.trim().toUpperCase();
  const name = $('#dept-name').value.trim();
  const location = $('#dept-location').value.trim();
  const description = $('#dept-description').value.trim();
  if (!/^[A-Z]{2,8}$/.test(code)) {
    alertBox.textContent = 'Code must be 2 to 8 letters only (e.g. CARD).';
    alertBox.classList.remove('d-none');
    return;
  }
  if (name.length < 2) {
    alertBox.textContent = 'Enter a department name (at least 2 characters).';
    alertBox.classList.remove('d-none');
    return;
  }
  const body = { code, name };
  if (location) body.location = location;
  if (description) body.description = description;
  const btn = $('#dept-submit');
  setBusy(btn, true, 'Creating…');
  try {
    const res = await api.post('/api/departments', body);
    hideModal('dept-modal');
    showToast(`Department ${res?.department?.name || name} (${code}) created.`);
    await loadDepartments();
  } catch (err) {
    alertBox.textContent = errorMessage(err);
    alertBox.classList.remove('d-none');
  } finally {
    setBusy(btn, false);
  }
}

async function toggleDepartment(deptId) {
  const d = departments.find((x) => x.id === deptId);
  if (!d) return;
  const next = !d.isActive;
  const ok = await confirmDialog({
    title: next ? 'Activate department?' : 'Deactivate department?',
    message: next
      ? `${d.name} (${d.code}) will accept new check-ins, transfers and appointments again.`
      : `${d.name} (${d.code}) stops accepting new patients. This is allowed only when it has no active queue entries and no upcoming appointments.`,
    confirmLabel: next ? 'Activate' : 'Deactivate',
    variant: next ? 'success' : 'danger',
  });
  if (!ok) return;
  showAlert('');
  try {
    await api.patch(`/api/departments/${deptId}`, { isActive: next });
    showToast(`${d.name} is now ${next ? 'active' : 'inactive'}.`);
    await loadDepartments();
  } catch (err) {
    if (err.code === 'RECORD_IN_USE') {
      showAlert(errorMessage(err));
      showToast(errorMessage(err), 'warning');
    } else {
      showToast(errorMessage(err), 'danger');
    }
  }
}

// ================================================================== AUDIT
async function loadAudit() {
  const query = { page: auditPage, limit: PAGE_SIZE };
  const action = $('#audit-action').value.trim();
  const entityType = $('#audit-entity').value.trim();
  const from = $('#audit-from').value;
  const to = $('#audit-to').value;
  if (action) query.action = action;
  if (entityType) query.entityType = entityType;
  if (from) query.dateFrom = from;
  if (to) query.dateTo = to;
  const tbody = $('#audit-rows');
  try {
    const res = await api.get('/api/audit-logs', { query });
    const logs = res?.data?.logs || [];
    const meta = res?.meta || {};
    auditTotalPages = Math.max(1, meta.totalPages ?? 1);
    const total = meta.total ?? logs.length;
    if (logs.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="mq-empty"><i class="bi bi-shield-check" aria-hidden="true"></i>No audit rows match these filters.</td></tr>';
    } else {
      tbody.innerHTML = logs
        .map(
          (l) => `<tr>
            <td class="small text-nowrap">${fmtDateTime(l.createdAt)}</td>
            <td class="small">${escapeHtml(l.userName || 'System')}${l.userId !== null ? `<div class="text-body-secondary">ID ${l.userId}</div>` : ''}</td>
            <td><span class="mq-kbd">${escapeHtml(l.action)}</span></td>
            <td class="small">${escapeHtml(l.entityType)}${l.entityId ? `<div class="text-body-secondary">${escapeHtml(l.entityId)}</div>` : ''}</td>
            <td class="small">${escapeHtml(l.description || '—')}</td>
            <td class="small text-nowrap">${escapeHtml(l.ipAddress || '—')}</td>
          </tr>`
        )
        .join('');
    }
    $('#audit-count').textContent = `${total} audit row${total === 1 ? '' : 's'}`;
    $('#audit-page-info').textContent = total === 0 ? 'No audit rows' : `Page ${auditPage} of ${auditTotalPages}`;
    $('#audit-prev').disabled = auditPage <= 1;
    $('#audit-next').disabled = auditPage >= auditTotalPages;
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="6" class="mq-empty">${escapeHtml(errorMessage(err))}</td></tr>`;
  }
}

// =================================================================== events
function bindEvents() {
  // Users
  $('#users-filter-form').addEventListener('submit', (e) => {
    e.preventDefault();
    usersPage = 1;
    loadUsers();
  });
  $('#users-filter-reset').addEventListener('click', () => {
    $('#users-search').value = '';
    $('#users-role').value = '';
    $('#users-active').value = '';
    usersPage = 1;
    loadUsers();
  });
  $('#users-prev').addEventListener('click', () => {
    if (usersPage > 1) {
      usersPage -= 1;
      loadUsers();
    }
  });
  $('#users-next').addEventListener('click', () => {
    if (usersPage < usersTotalPages) {
      usersPage += 1;
      loadUsers();
    }
  });
  $('#users-rows').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn || btn.disabled) return;
    const id = Number(btn.dataset.id);
    if (btn.dataset.action === 'toggle') toggleUser(id);
    else if (btn.dataset.action === 'reset') openResetModal(id);
  });
  $('#btn-new-user').addEventListener('click', openUserModal);
  $('#user-form').addEventListener('submit', submitUser);
  $('#reset-form').addEventListener('submit', submitReset);

  // Departments
  $('#btn-new-dept').addEventListener('click', openDeptModal);
  $('#dept-form').addEventListener('submit', submitDept);
  $('#depts-refresh').addEventListener('click', loadDepartments);
  $('#depts-rows').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action="toggle-dept"]');
    if (btn) toggleDepartment(Number(btn.dataset.id));
  });
  $('#tab-btn-departments').addEventListener('shown.bs.tab', loadDepartments);

  // Audit
  $('#audit-filter-form').addEventListener('submit', (e) => {
    e.preventDefault();
    auditPage = 1;
    loadAudit();
  });
  $('#audit-filter-reset').addEventListener('click', () => {
    $('#audit-action').value = '';
    $('#audit-entity').value = '';
    $('#audit-from').value = '';
    $('#audit-to').value = '';
    auditPage = 1;
    loadAudit();
  });
  $('#audit-prev').addEventListener('click', () => {
    if (auditPage > 1) {
      auditPage -= 1;
      loadAudit();
    }
  });
  $('#audit-next').addEventListener('click', () => {
    if (auditPage < auditTotalPages) {
      auditPage += 1;
      loadAudit();
    }
  });
  $('#tab-btn-audit').addEventListener('shown.bs.tab', loadAudit);
}

// Registration page logic — supports all 4 hospital roles with dynamic Doctor fields.
import { api, ApiError } from './api.js';
import { $, $$, ROLE_HOME, setBusy, escapeHtml } from './ui.js';

const form = $('#register-form');
const alertBox = $('#register-alert');
const successBox = $('#register-success');
const submitBtn = $('#register-submit');
const doctorFields = $('#doctor-fields');
const deptSelect = $('#reg-department');
const specInput = $('#reg-specialization');
const licenseInput = $('#reg-license');
const roomInput = $('#reg-room');
const roleBadge = $('#register-role-badge');
const loginLink = $('#register-login-link');
const toggleBtn = $('#toggle-reg-password');
const passwordInput = $('#reg-password');

const ROLE_META = {
  PATIENT: { label: 'Patient Registration', icon: 'bi-person-heart' },
  DOCTOR: { label: 'Doctor Registration', icon: 'bi-heart-pulse' },
  NURSE: { label: 'Nurse Registration', icon: 'bi-bandaid' },
  RECEPTIONIST: { label: 'Receptionist Registration', icon: 'bi-person-vcard' },
  ADMIN: { label: 'Administrator Registration', icon: 'bi-shield-lock' },
};

let departmentsLoaded = false;

function showError(message) {
  successBox.classList.add('d-none');
  alertBox.textContent = message;
  alertBox.classList.remove('d-none');
  alertBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function getSelectedRole() {
  const checked = form.querySelector('input[name="role"]:checked');
  return checked ? checked.value : 'PATIENT';
}

async function loadDepartments() {
  if (departmentsLoaded) return;
  try {
    const data = await api.get('/api/public/departments', { skipAuthRedirect: true });
    const list = data?.departments || [];
    if (list.length === 0) {
      deptSelect.innerHTML = '<option value="">No active departments available — ask Admin to create one</option>';
      return;
    }
    deptSelect.innerHTML =
      '<option value="">Select department…</option>' +
      list.map((d) => `<option value="${Number(d.id)}">${escapeHtml(d.name)} (${escapeHtml(d.code)})</option>`).join('');
    departmentsLoaded = true;
  } catch {
    deptSelect.innerHTML = '<option value="">Could not load departments — please retry</option>';
  }
}

function syncRoleUI(role) {
  for (const card of $$('[data-role-card]')) {
    const isMatch = card.dataset.roleCard === role;
    card.classList.toggle('is-selected', isMatch);
    const input = card.querySelector('input');
    if (input) input.checked = isMatch;
  }
  const meta = ROLE_META[role];
  if (roleBadge && meta) {
    roleBadge.innerHTML = `<i class="bi ${meta.icon}" aria-hidden="true"></i><span>${meta.label}</span>`;
    roleBadge.classList.remove('d-none');
  }
  if (loginLink) loginLink.href = `/login.html?role=${role}`;

  const isDoctor = role === 'DOCTOR';
  doctorFields.classList.toggle('d-none', !isDoctor);
  deptSelect.required = isDoctor;
  specInput.required = isDoctor;
  licenseInput.required = isDoctor;
  if (isDoctor) loadDepartments();
}

for (const radio of form.querySelectorAll('input[name="role"]')) {
  radio.addEventListener('change', () => syncRoleUI(radio.value));
}

toggleBtn.addEventListener('click', () => {
  const showing = passwordInput.type === 'text';
  passwordInput.type = showing ? 'password' : 'text';
  toggleBtn.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
  toggleBtn.setAttribute('aria-pressed', String(!showing));
  toggleBtn.querySelector('i').className = `bi ${showing ? 'bi-eye' : 'bi-eye-slash'}`;
});

// Pre-select role from URL query (?role=DOCTOR etc.)
const initialRole = new URLSearchParams(window.location.search).get('role')?.toUpperCase();
syncRoleUI(initialRole && ROLE_META[initialRole] ? initialRole : 'PATIENT');

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  alertBox.classList.add('d-none');

  const role = getSelectedRole();
  const fullName = $('#reg-name').value.trim();
  const email = $('#reg-email').value.trim();
  const phone = $('#reg-phone').value.trim();
  const password = passwordInput.value;
  const confirmPassword = $('#reg-confirm').value;

  if (fullName.length < 2) return showError('Enter your full name (at least 2 characters).');
  if (!email || !email.includes('@')) return showError('Enter a valid e-mail address.');
  if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    return showError('Password must be 8–72 characters and include at least one letter and one digit.');
  }
  if (password !== confirmPassword) return showError('Passwords do not match.');

  const payload = { role, fullName, email, password, confirmPassword };
  if (phone) payload.phone = phone;

  if (role === 'DOCTOR') {
    const departmentId = Number(deptSelect.value);
    const specialization = specInput.value.trim();
    const licenseNumber = licenseInput.value.trim();
    const roomNumber = roomInput.value.trim();
    if (!Number.isInteger(departmentId) || departmentId < 1) {
      return showError('Please select a department for your Doctor profile.');
    }
    if (specialization.length < 2) return showError('Enter your specialization.');
    if (licenseNumber.length < 2) return showError('Enter your medical license number.');
    payload.departmentId = departmentId;
    payload.specialization = specialization;
    payload.licenseNumber = licenseNumber;
    if (roomNumber) payload.roomNumber = roomNumber;
  }

  setBusy(submitBtn, true, 'Creating account…');
  try {
    const user = await api.register(payload);
    alertBox.classList.add('d-none');
    successBox.textContent = `Account created for ${user.fullName}. Redirecting to your workspace…`;
    successBox.classList.remove('d-none');
    const target = ROLE_HOME[user.role] || '/dashboard.html';
    setTimeout(() => window.location.replace(target), 650);
  } catch (err) {
    setBusy(submitBtn, false);
    if (err instanceof ApiError && err.status === 429) {
      showError('Too many registration attempts. Please wait a few minutes and try again.');
    } else if (err instanceof ApiError && Array.isArray(err.details) && err.details.length > 0) {
      showError(err.details[0].message || err.message);
    } else {
      showError(err?.message || 'Registration failed. Please check your details and try again.');
    }
  }
});

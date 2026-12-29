// Login page logic.
import { api, ApiError } from './api.js';
import { $, ROLE_HOME, setBusy } from './ui.js';

const form = $('#login-form');
const emailInput = $('#login-email');
const passwordInput = $('#login-password');
const alertBox = $('#login-alert');
const submitBtn = $('#login-submit');
const toggleBtn = $('#toggle-password');
const roleBadge = $('#login-role-badge');
const registerLink = $('#login-register-link');

const ROLE_META = {
  PATIENT: { label: 'Patient Portal', icon: 'bi-person-heart' },
  DOCTOR: { label: 'Doctor Portal', icon: 'bi-heart-pulse' },
  NURSE: { label: 'Nurse Portal', icon: 'bi-bandaid' },
  RECEPTIONIST: { label: 'Receptionist Portal', icon: 'bi-person-vcard' },
  ADMIN: { label: 'Administrator Portal', icon: 'bi-shield-lock' },
};

const requestedRole = new URLSearchParams(window.location.search).get('role')?.toUpperCase();
if (requestedRole && ROLE_META[requestedRole]) {
  if (roleBadge) {
    roleBadge.innerHTML = `<i class="bi ${ROLE_META[requestedRole].icon}" aria-hidden="true"></i><span>${ROLE_META[requestedRole].label}</span>`;
    roleBadge.classList.remove('d-none');
  }
  if (registerLink) registerLink.href = `/register.html?role=${requestedRole}`;
}

function showError(message) {
  alertBox.textContent = message;
  alertBox.classList.remove('d-none');
}

function safeNext() {
  const params = new URLSearchParams(window.location.search);
  const next = params.get('next');
  // Only allow same-origin absolute paths (never protocol-relative or external URLs).
  if (next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/login.html') && !next.startsWith('/register.html') && !next.startsWith('/index.html') && next !== '/') return next;
  return null;
}

toggleBtn.addEventListener('click', () => {
  const showing = passwordInput.type === 'text';
  passwordInput.type = showing ? 'password' : 'text';
  toggleBtn.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
  toggleBtn.setAttribute('aria-pressed', String(!showing));
  toggleBtn.querySelector('i').className = `bi ${showing ? 'bi-eye' : 'bi-eye-slash'}`;
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  alertBox.classList.add('d-none');
  const email = emailInput.value.trim();
  const password = passwordInput.value;
  if (!email || !password) {
    showError('Enter your e-mail address and password.');
    (email ? passwordInput : emailInput).focus();
    return;
  }
  setBusy(submitBtn, true, 'Signing in…');
  try {
    const user = await api.login(email, password);
    const target = safeNext() || ROLE_HOME[user.role] || '/dashboard.html';
    window.location.replace(target);
  } catch (err) {
    setBusy(submitBtn, false);
    if (err instanceof ApiError && err.status === 429) {
      showError('Too many sign-in attempts. Please wait a few minutes and try again.');
    } else {
      showError(err?.message || 'Sign-in failed. Please try again.');
    }
    passwordInput.value = '';
    passwordInput.focus();
  }
});

// If a valid session already exists, go straight to the role home page.
(async () => {
  try {
    const user = await api.me();
    if (user) {
      const fallback = ROLE_HOME[user.role] || '/display.html';
      const target = user.role === 'PATIENT' ? fallback : safeNext() || fallback;
      window.location.replace(target);
    }
  } catch {
    /* not signed in */
  }
})();

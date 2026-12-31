// Public registration creates PATIENT accounts exclusively (no role selection).
import { api, ApiError } from './api.js';

const form = document.getElementById('register-form');
const alertBox = document.getElementById('register-alert');
const submitBtn = document.getElementById('register-submit');
const themeBtn = document.getElementById('auth-theme-toggle');

function syncTheme() {
  const dark = document.documentElement.getAttribute('data-bs-theme') === 'dark';
  if (themeBtn) themeBtn.querySelector('i').className = dark ? 'bi bi-sun' : 'bi bi-moon-stars';
}
syncTheme();
themeBtn?.addEventListener('click', () => {
  const next = document.documentElement.getAttribute('data-bs-theme') === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-bs-theme', next);
  try { window.sessionStorage.setItem('mq-theme', next); } catch { /* ignore */ }
  syncTheme();
});

function showError(msg) {
  alertBox.textContent = msg;
  alertBox.classList.remove('d-none');
  alertBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  alertBox.classList.add('d-none');

  const payload = {
    fullName: document.getElementById('reg-name').value.trim(),
    email: document.getElementById('reg-email').value.trim(),
    phone: document.getElementById('reg-phone').value.trim(),
    dateOfBirth: document.getElementById('reg-dob').value,
    gender: document.getElementById('reg-gender').value,
    bloodGroup: document.getElementById('reg-blood').value || 'UNKNOWN',
    address: document.getElementById('reg-address').value.trim() || undefined,
    emergencyContactName: document.getElementById('reg-em-name').value.trim() || undefined,
    emergencyContactPhone: document.getElementById('reg-em-phone').value.trim() || undefined,
    password: document.getElementById('reg-password').value,
    confirmPassword: document.getElementById('reg-confirm').value,
  };

  if (payload.fullName.length < 2) return showError('Enter your full name.');
  if (!payload.email.includes('@')) return showError('Enter a valid email address.');
  if (!payload.phone) return showError('Enter your phone number.');
  if (!payload.dateOfBirth) return showError('Select your date of birth.');
  if (!payload.gender) return showError('Select your gender.');
  if (payload.password.length < 8 || !/[A-Za-z]/.test(payload.password) || !/[0-9]/.test(payload.password)) {
    return showError('Password must be 8–72 characters with at least one letter and one digit.');
  }
  if (payload.password !== payload.confirmPassword) return showError('Passwords do not match.');

  submitBtn.disabled = true;
  submitBtn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Creating account…';
  try {
    await api.register(payload);
    window.location.replace('/patient/dashboard.html');
  } catch (err) {
    submitBtn.disabled = false;
    submitBtn.innerHTML = '<i class="bi bi-person-plus me-1"></i>Register Patient Account';
    const msg = err instanceof ApiError && Array.isArray(err.details) && err.details[0]?.message
      ? err.details[0].message
      : err?.message || 'Registration failed.';
    showError(msg);
  }
});

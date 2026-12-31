// Centralized login — backend determines ADMIN vs PATIENT automatically from MySQL.
import { api, ApiError } from './api.js';

const form = document.getElementById('login-form');
const emailInput = document.getElementById('login-email');
const passwordInput = document.getElementById('login-password');
const alertBox = document.getElementById('login-alert');
const submitBtn = document.getElementById('login-submit');
const toggleBtn = document.getElementById('toggle-password');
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

toggleBtn.addEventListener('click', () => {
  const show = passwordInput.type === 'password';
  passwordInput.type = show ? 'text' : 'password';
  toggleBtn.querySelector('i').className = show ? 'bi bi-eye-slash' : 'bi bi-eye';
});

function showError(msg) {
  alertBox.textContent = msg;
  alertBox.classList.remove('d-none');
}

function safeNext(role) {
  const next = new URLSearchParams(window.location.search).get('next');
  if (!next || !next.startsWith('/') || next.startsWith('//')) return null;
  if (role === 'ADMIN' && next.startsWith('/admin/')) return next;
  if (role === 'PATIENT' && next.startsWith('/patient/')) return next;
  return null;
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  alertBox.classList.add('d-none');
  const email = emailInput.value.trim();
  const password = passwordInput.value;
  if (!email || !password) return showError('Enter your email and password.');

  submitBtn.disabled = true;
  submitBtn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Signing in…';
  try {
    const res = await api.login(email, password);
    const target = safeNext(res.user.role) || res.redirectTo || (res.user.role === 'ADMIN' ? '/admin/dashboard.html' : '/patient/dashboard.html');
    window.location.replace(target);
  } catch (err) {
    submitBtn.disabled = false;
    submitBtn.innerHTML = '<i class="bi bi-box-arrow-in-right me-1"></i>Login';
    showError(err instanceof ApiError ? err.message : 'Login failed. Please try again.');
    passwordInput.value = '';
    passwordInput.focus();
  }
});

// Redirect immediately if already signed in
(async () => {
  try {
    const res = await api.me();
    if (res?.user) {
      window.location.replace(res.redirectTo || (res.user.role === 'ADMIN' ? '/admin/dashboard.html' : '/patient/dashboard.html'));
    }
  } catch { /* not authenticated */ }
})();

// Shared Portal Shell for Administrator (16 pages) & Patient (12 pages).
// Provides collapsible sidebar, topbar, breadcrumbs, notification center,
// live Socket.IO session connection, theme switcher, toasts & confirm dialogs.
import { api } from './api.js';

export const ADMIN_NAV = [
  {
    section: 'Overview',
    items: [{ id: 'dashboard', href: '/admin/dashboard.html', icon: 'bi-speedometer2', label: 'Dashboard' }],
  },
  {
    section: 'Hospital Directory',
    items: [
      { id: 'patients', href: '/admin/patients.html', icon: 'bi-people', label: 'Patient Management' },
      { id: 'doctors', href: '/admin/doctors.html', icon: 'bi-person-badge', label: 'Doctor Management' },
      { id: 'departments', href: '/admin/departments.html', icon: 'bi-building', label: 'Departments' },
    ],
  },
  {
    section: 'Operations',
    items: [
      { id: 'appointments', href: '/admin/appointments.html', icon: 'bi-calendar2-week', label: 'Appointments' },
      { id: 'check-in', href: '/admin/check-in.html', icon: 'bi-qr-code-scan', label: 'Check-in & Tokens' },
      { id: 'queue', href: '/admin/queue.html', icon: 'bi-list-ol', label: 'Priority Queues' },
      { id: 'emergency', href: '/admin/emergency.html', icon: 'bi-exclamation-triangle', label: 'Emergency Queue' },
      { id: 'consultations', href: '/admin/consultations.html', icon: 'bi-clipboard2-pulse', label: 'Consultations' },
      { id: 'records', href: '/admin/records.html', icon: 'bi-folder2-open', label: 'Medical Records' },
      { id: 'display', href: '/admin/display.html', icon: 'bi-tv', label: 'Live Token Display' },
    ],
  },
  {
    section: 'Engine & Insights',
    items: [
      { id: 'dsa', href: '/admin/dsa.html', icon: 'bi-diagram-3', label: 'DSA Visualizer' },
      { id: 'analytics', href: '/admin/analytics.html', icon: 'bi-bar-chart-line', label: 'Analytics & Reports' },
    ],
  },
  {
    section: 'System',
    items: [
      { id: 'notifications', href: '/admin/notifications.html', icon: 'bi-bell', label: 'Notifications' },
      { id: 'audit-logs', href: '/admin/audit-logs.html', icon: 'bi-shield-check', label: 'Audit Logs' },
      { id: 'settings', href: '/admin/settings.html', icon: 'bi-gear', label: 'Profile & Settings' },
    ],
  },
];

export const PATIENT_NAV = [
  {
    section: 'My Care',
    items: [
      { id: 'dashboard', href: '/patient/dashboard.html', icon: 'bi-speedometer2', label: 'Dashboard' },
      { id: 'book-appointment', href: '/patient/book-appointment.html', icon: 'bi-calendar-plus', label: 'Book Appointment' },
      { id: 'appointments', href: '/patient/appointments.html', icon: 'bi-calendar2-check', label: 'My Appointments' },
      { id: 'token', href: '/patient/token.html', icon: 'bi-ticket-perforated', label: 'My Token' },
      { id: 'live-queue', href: '/patient/live-queue.html', icon: 'bi-broadcast', label: 'Live Queue Tracking' },
    ],
  },
  {
    section: 'Hospital Info',
    items: [
      { id: 'doctors', href: '/patient/doctors.html', icon: 'bi-person-badge', label: 'Find Doctors' },
      { id: 'departments', href: '/patient/departments.html', icon: 'bi-building', label: 'Departments' },
    ],
  },
  {
    section: 'My Records',
    items: [
      { id: 'visits', href: '/patient/visits.html', icon: 'bi-clock-history', label: 'Visit History' },
      { id: 'records', href: '/patient/records.html', icon: 'bi-file-medical', label: 'Medical Records' },
      { id: 'notifications', href: '/patient/notifications.html', icon: 'bi-bell', label: 'Notifications' },
    ],
  },
  {
    section: 'Account',
    items: [
      { id: 'profile', href: '/patient/profile.html', icon: 'bi-person-circle', label: 'My Profile' },
      { id: 'settings', href: '/patient/settings.html', icon: 'bi-gear', label: 'Settings' },
    ],
  },
];

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const esc = (v) =>
  v === null || v === undefined
    ? ''
    : String(v)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#039;');

export const DAYS = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const PRIORITY_COLORS = { 5: '#dc2626', 4: '#ea580c', 3: '#d97706', 2: '#0d7a71', 1: '#64748b' };

export function fmtDate(v) {
  if (!v) return '—';
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v));
  if (!m) return esc(v);
  const d = new Date(`${m[1]}T00:00:00`);
  return Number.isNaN(d.getTime()) ? esc(m[1]) : d.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
}

export function fmtDateTime(v) {
  if (!v) return '—';
  const d = new Date(String(v).replace(' ', 'T'));
  return Number.isNaN(d.getTime()) ? esc(v) : d.toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function todayYmd(offset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function prioBadge(level, name) {
  const l = Number(level) || 1;
  const label = name || ['', 'Routine', 'Low', 'Moderate', 'High', 'Critical'][l] || `P${l}`;
  return `<span class="mq-prio mq-prio-${l}">${esc(label)} (P${l})</span>`;
}

export function statusBadge(status) {
  if (!status) return '—';
  const label = String(status).toLowerCase().replaceAll('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  return `<span class="mq-status mq-status-${esc(status)}">${esc(label)}</span>`;
}

export function toast(message, type = 'success') {
  let wrap = document.getElementById('mq-toast-wrap');
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.id = 'mq-toast-wrap';
    wrap.className = 'mq-toast-wrap';
    document.body.appendChild(wrap);
  }
  const el = document.createElement('div');
  const cls = type === 'danger' ? 'alert-danger' : type === 'warning' ? 'alert-warning' : type === 'info' ? 'alert-info' : 'alert-success';
  el.className = `alert ${cls} shadow mb-0 py-2 px-3 small`;
  el.setAttribute('role', 'status');
  el.textContent = message;
  wrap.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

export function confirmDialog({ title = 'Confirm action', message = 'Are you sure?', confirmLabel = 'Confirm', danger = false } = {}) {
  return new Promise((resolve) => {
    const id = `mq-cfm-${Date.now()}`;
    const wrapper = document.createElement('div');
    wrapper.innerHTML = `<div class="modal fade" id="${id}" tabindex="-1">
      <div class="modal-dialog modal-dialog-centered">
        <div class="modal-content">
          <div class="modal-header"><h5 class="modal-title h6 fw-bold mb-0">${esc(title)}</h5><button type="button" class="btn-close" data-bs-dismiss="modal"></button></div>
          <div class="modal-body small">${esc(message)}</div>
          <div class="modal-footer">
            <button type="button" class="btn btn-sm btn-outline-secondary" data-bs-dismiss="modal">Cancel</button>
            <button type="button" class="btn btn-sm ${danger ? 'btn-danger' : 'btn-primary'}" data-role="ok">${esc(confirmLabel)}</button>
          </div>
        </div>
      </div>
    </div>`;
    const modalEl = wrapper.firstElementChild;
    document.body.appendChild(modalEl);
    const modal = new window.bootstrap.Modal(modalEl);
    let confirmed = false;
    modalEl.querySelector('[data-role="ok"]').addEventListener('click', () => { confirmed = true; modal.hide(); });
    modalEl.addEventListener('hidden.bs.modal', () => { modalEl.remove(); resolve(confirmed); });
    modal.show();
  });
}

export function setLoading(el, message = 'Loading…') {
  el.innerHTML = `<div class="mq-empty"><span class="spinner-border spinner-border-sm me-2 text-primary" aria-hidden="true"></span>${esc(message)}</div>`;
}

export function showError(el, err) {
  el.innerHTML = `<div class="alert alert-danger mb-0"><i class="bi bi-exclamation-circle me-2"></i>${esc(err?.message || 'Could not load data.')}</div>`;
}

export function renderPagination(meta, onPage) {
  if (!meta || meta.totalPages <= 1) return '';
  const { page, totalPages, total } = meta;
  return `<div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mt-3 small">
    <span class="text-body-secondary">Page ${page} of ${totalPages} (${total} total)</span>
    <div class="btn-group btn-group-sm">
      <button type="button" class="btn btn-outline-secondary" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>Prev</button>
      <button type="button" class="btn btn-outline-secondary" data-page="${page + 1}" ${page >= totalPages ? 'disabled' : ''}>Next</button>
    </div>
  </div>`;
}

const listeners = new Map();
export function onSocket(event, handler) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(handler);
  return () => listeners.get(event)?.delete(handler);
}
function emitSocketLocal(event, payload) {
  const set = listeners.get(event);
  if (!set) return;
  for (const fn of set) {
    try { fn(payload); } catch { /* ignore */ }
  }
}

let socket = null;
function initSocket() {
  if (socket || typeof window.io !== 'function') return;
  socket = window.io({ withCredentials: true, reconnection: true });
  for (const evt of [
    'queue:updated', 'queue:called', 'queue:priority-changed', 'queue:entry-completed',
    'queue:transferred', 'appointment:updated', 'engine:status',
    'patient:token-called', 'patient:queue-updated', 'patient:token-completed',
    'patient:appointment-updated', 'notification:new', 'notification:broadcast',
  ]) {
    socket.on(evt, (payload) => emitSocketLocal(evt, payload));
  }
}

export function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export async function mountPortal({ role, activePage, title, crumbs = [] }) {
  let me;
  try {
    me = await api.me();
  } catch {
    window.location.replace(`/login.html?next=${encodeURIComponent(window.location.pathname)}`);
    return null;
  }
  if (!me?.user) {
    window.location.replace('/login.html');
    return null;
  }
  if (me.user.role !== role) {
    window.location.replace(me.redirectTo || (me.user.role === 'ADMIN' ? '/admin/dashboard.html' : '/patient/dashboard.html'));
    return null;
  }

  const user = me.user;
  const navGroups = role === 'ADMIN' ? ADMIN_NAV : PATIENT_NAV;
  const homeUrl = role === 'ADMIN' ? '/admin/dashboard.html' : '/patient/dashboard.html';
  const roleLabel = role === 'ADMIN' ? 'Administrator Portal' : 'Patient Portal';

  const navHtml = navGroups.map((g) => `
    <div class="mq-nav-section">${esc(g.section)}</div>
    ${g.items.map((item) => `
      <a href="${item.href}" class="mq-nav-link${item.id === activePage ? ' active' : ''}" ${item.id === activePage ? 'aria-current="page"' : ''}>
        <i class="bi ${item.icon}" aria-hidden="true"></i><span>${esc(item.label)}</span>
      </a>`).join('')}`).join('');

  const crumbHtml = [{ label: role === 'ADMIN' ? 'Admin' : 'Patient', href: homeUrl }, ...crumbs.map((c) => (typeof c === 'string' ? { label: c } : c))]
    .map((c, i, arr) => i === arr.length - 1 ? `<li class="breadcrumb-item active">${esc(c.label)}</li>` : `<li class="breadcrumb-item"><a href="${c.href}">${esc(c.label)}</a></li>`)
    .join('');

  document.body.innerHTML = `
    <a class="skip-link" href="#mq-main">Skip to main content</a>
    <div class="mq-backdrop" id="mq-backdrop"></div>
    <aside class="mq-sidebar${role === 'PATIENT' ? ' mq-sidebar-patient' : ''}" aria-label="Portal navigation">
      <a href="${homeUrl}" class="mq-brand">
        <img src="/assets/favicon.svg" alt="MediQueue" class="mq-brand-logo">
        <span>MediQueue<small>${esc(roleLabel)}</small></span>
      </a>
      <nav class="mq-nav">${navHtml}</nav>
      <div class="mq-sidebar-foot">
        <strong class="text-white d-block">Academic Prototype</strong>
        Fictional data only. C++17 Max Heap Engine.
      </div>
    </aside>
    <div class="mq-main-wrap">
      <header class="mq-topbar">
        <button type="button" class="mq-icon-btn" id="mq-nav-toggle" aria-label="Toggle sidebar"><i class="bi bi-list"></i></button>
        <div class="flex-grow-1 min-w-0">
          <h1 class="mq-page-title text-truncate">${esc(title)}</h1>
          <nav class="mq-breadcrumb d-none d-sm-block" aria-label="Breadcrumb"><ol class="breadcrumb">${crumbHtml}</ol></nav>
        </div>
        ${role === 'ADMIN' ? '<span class="mq-engine-pill d-none d-md-inline-flex" id="mq-engine-pill">Engine</span>' : ''}
        <div class="dropdown">
          <button type="button" class="mq-icon-btn" data-bs-toggle="dropdown" aria-label="Notifications" id="mq-notif-btn">
            <i class="bi bi-bell"></i>
            <span class="mq-notif-badge d-none" id="mq-notif-count">0</span>
          </button>
          <div class="dropdown-menu dropdown-menu-end p-0 mq-notif-panel">
            <div class="d-flex justify-content-between align-items-center px-3 py-2 border-bottom">
              <strong class="small">Notifications</strong>
              <a href="/${role === 'ADMIN' ? 'admin' : 'patient'}/notifications.html" class="small text-decoration-none">View all</a>
            </div>
            <div id="mq-notif-drop-list"><div class="p-3 small text-body-secondary text-center">Loading…</div></div>
          </div>
        </div>
        <button type="button" class="mq-icon-btn" id="mq-theme-toggle" aria-label="Toggle light/dark mode" title="Toggle theme"><i class="bi bi-moon-stars"></i></button>
        <div class="dropdown">
          <button type="button" class="btn btn-sm btn-outline-secondary dropdown-toggle d-flex align-items-center gap-2" data-bs-toggle="dropdown">
            <i class="bi bi-person-circle"></i><span class="d-none d-md-inline">${esc(user.fullName)}</span>
          </button>
          <ul class="dropdown-menu dropdown-menu-end">
            <li class="px-3 py-2 small">
              <strong class="d-block">${esc(user.fullName)}</strong>
              <span class="text-body-secondary">${esc(user.email)}</span>
            </li>
            <li><hr class="dropdown-divider"></li>
            <li><a class="dropdown-item" href="/${role === 'ADMIN' ? 'admin/settings.html' : 'patient/profile.html'}"><i class="bi bi-person me-2"></i>Profile</a></li>
            <li><a class="dropdown-item" href="/${role === 'ADMIN' ? 'admin/settings.html' : 'patient/settings.html'}"><i class="bi bi-gear me-2"></i>Settings</a></li>
            <li><a class="dropdown-item" href="/index.html"><i class="bi bi-house me-2"></i>Public Homepage</a></li>
            <li><hr class="dropdown-divider"></li>
            <li><button type="button" class="dropdown-item text-danger" id="mq-logout-btn"><i class="bi bi-box-arrow-right me-2"></i>Logout</button></li>
          </ul>
        </div>
      </header>
      <main id="mq-main" class="mq-main"></main>
      <footer class="mq-disclaimer">
        <span><i class="bi bi-info-circle me-1"></i><strong>Academic Prototype:</strong> MediQueue uses fictional patient data only. Not for real clinical decisions.</span>
        <span>Made with ♥ by Sachi and Pawan</span>
      </footer>
    </div>`;

  // Wire sidebar toggle
  const toggleBtn = $('#mq-nav-toggle');
  const backdrop = $('#mq-backdrop');
  toggleBtn.addEventListener('click', () => {
    if (window.innerWidth < 992) document.body.classList.toggle('mq-mobile-nav-open');
    else document.body.classList.toggle('mq-sidebar-collapsed');
  });
  backdrop.addEventListener('click', () => document.body.classList.remove('mq-mobile-nav-open'));

  // Wire theme toggle
  const themeBtn = $('#mq-theme-toggle');
  const syncThemeIcon = () => {
    const dark = document.documentElement.getAttribute('data-bs-theme') === 'dark';
    themeBtn.querySelector('i').className = dark ? 'bi bi-sun' : 'bi bi-moon-stars';
  };
  syncThemeIcon();
  themeBtn.addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-bs-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-bs-theme', next);
    try { window.sessionStorage.setItem('mq-theme', next); } catch { /* ignore */ }
    syncThemeIcon();
    window.dispatchEvent(new CustomEvent('mq:theme-changed', { detail: next }));
  });

  // Wire logout
  $('#mq-logout-btn').addEventListener('click', async () => {
    await api.logout();
    window.location.replace('/login.html');
  });

  // Engine pill (Admin)
  if (role === 'ADMIN') {
    const updateEngine = (state) => {
      const pill = $('#mq-engine-pill');
      if (!pill) return;
      const cls = state === 'ready' ? 'is-ready' : state === 'recovering' || state === 'starting' ? 'is-recovering' : 'is-unavailable';
      pill.className = `mq-engine-pill d-none d-md-inline-flex ${cls}`;
      pill.textContent = state === 'ready' ? 'C++ Engine Ready' : state === 'recovering' || state === 'starting' ? 'Engine Recovering' : 'Engine Offline';
    };
    fetch('/api/health/engine', { cache: 'no-store' })
      .then((r) => r.json())
      .then((b) => updateEngine(b?.data?.state || 'unavailable'))
      .catch(() => updateEngine('unavailable'));
    onSocket('engine:status', (p) => updateEngine(p?.state));
  }

  // Load notifications badge + dropdown
  async function refreshNotifs() {
    try {
      const res = await api.get('/api/notifications?limit=6');
      const items = res?.data?.notifications || [];
      const unread = res?.data?.unreadCount ?? res?.meta?.unreadCount ?? 0;
      const badge = $('#mq-notif-count');
      if (badge) {
        badge.textContent = unread > 9 ? '9+' : String(unread);
        badge.classList.toggle('d-none', unread === 0);
      }
      const listEl = $('#mq-notif-drop-list');
      if (listEl) {
        listEl.innerHTML = items.length === 0
          ? '<div class="p-3 small text-body-secondary text-center">No notifications yet.</div>'
          : items.map((n) => `<div class="mq-notif-item${n.isRead ? '' : ' unread'}">
              <strong class="d-block">${esc(n.title)}</strong>
              <span class="text-body-secondary">${esc(n.message)}</span>
            </div>`).join('');
      }
    } catch { /* ignore */ }
  }
  refreshNotifs();
  initSocket();
  onSocket('notification:new', (n) => { toast(n?.title || 'New notification', 'info'); refreshNotifs(); });
  onSocket('notification:broadcast', (n) => { toast(n?.title || 'Announcement', 'info'); refreshNotifs(); });
  onSocket('patient:token-called', (p) => { toast(`Your token ${p?.tokenLabel || ''} has been called!`, 'success'); refreshNotifs(); });

  return { user, main: $('#mq-main'), refreshNotifs };
}

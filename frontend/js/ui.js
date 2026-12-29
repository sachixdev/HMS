// Shared UI layer: page shell (sidebar, topbar, profile menu, notifications,
// theme toggle), helpers, toasts, dialog and Socket.IO connection.
import { api, getAccessToken } from './api.js';

export const ALL_STAFF = ['ADMIN', 'RECEPTIONIST', 'DOCTOR', 'NURSE'];
const CLINICAL = ['DOCTOR', 'NURSE'];

const NAV = [
  {
    section: 'Overview',
    items: [{ id: 'dashboard', href: '/dashboard.html', icon: 'bi-speedometer2', label: 'Dashboard', roles: ALL_STAFF }],
  },
  {
    section: 'Front desk',
    items: [
      { id: 'patients', href: '/patients.html', icon: 'bi-people', label: 'Patients', roles: ALL_STAFF },
      { id: 'appointments', href: '/appointments.html', icon: 'bi-calendar2-week', label: 'Appointments', roles: ALL_STAFF },
      { id: 'queue', href: '/queue.html', icon: 'bi-list-ol', label: 'Queue management', roles: ALL_STAFF },
      { id: 'emergency', href: '/emergency.html', icon: 'bi-exclamation-triangle', label: 'Emergency queue', roles: ALL_STAFF },
    ],
  },
  {
    section: 'Clinical',
    items: [
      { id: 'doctors', href: '/doctors.html', icon: 'bi-person-badge', label: 'Doctors', roles: ALL_STAFF },
      { id: 'records', href: '/records.html', icon: 'bi-folder2-open', label: 'Medical records', roles: CLINICAL },
    ],
  },
  {
    section: 'Tools',
    items: [
      { id: 'dsa', href: '/dsa.html', icon: 'bi-diagram-3', label: 'Priority Queue Lab', roles: ['ADMIN', 'DOCTOR', 'NURSE'] },
      { id: 'analytics', href: '/analytics.html', icon: 'bi-bar-chart-line', label: 'Analytics & reports', roles: ['ADMIN', 'DOCTOR', 'RECEPTIONIST'] },
      { id: 'settings', href: '/settings.html', icon: 'bi-gear', label: 'Settings & audit', roles: ['ADMIN'] },
    ],
  },
  {
    section: 'Public',
    items: [{ id: 'display', href: '/display.html', icon: 'bi-tv', label: 'Live token display', roles: ALL_STAFF, external: true }],
  },
];

export const ROLE_LABELS = { ADMIN: 'Administrator', RECEPTIONIST: 'Receptionist', DOCTOR: 'Doctor', NURSE: 'Nurse', PATIENT: 'Patient' };
export const ROLE_HOME = { ADMIN: '/dashboard.html', RECEPTIONIST: '/dashboard.html', DOCTOR: '/queue.html', NURSE: '/queue.html', PATIENT: '/display.html' };

// ------------------------------------------------------------------ helpers
export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

export function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

export function titleCase(value) {
  if (!value) return '';
  return String(value)
    .toLowerCase()
    .split(/[_\s]+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export function fmtDate(value) {
  if (!value) return '—';
  const s = String(value);
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  if (!m) return escapeHtml(s);
  const d = new Date(`${m[1]}T00:00:00`);
  if (Number.isNaN(d.getTime())) return escapeHtml(m[1]);
  return d.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
}

export function fmtTime(value) {
  if (!value) return '—';
  const s = String(value);
  const m = /(\d{2}):(\d{2})(?::\d{2})?/.exec(s.includes('T') ? s.slice(s.indexOf('T')) : s.slice(10));
  if (!m) return escapeHtml(s);
  let h = Number(m[1]);
  const min = m[2];
  const suffix = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${min} ${suffix}`;
}

export function fmtDateTime(value) {
  if (!value) return '—';
  const s = String(value);
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(s)) return `${fmtDate(s)} ${fmtTime(s)}`;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return escapeHtml(s);
  return `${d.toLocaleDateString(undefined, { day: '2-digit', month: 'short' })} ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
}

export function todayYmd(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function initialLetters(name) {
  return String(name || '?')
    .replace(/^Dr\.?\s+/i, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');
}

export function prioBadge(level, name) {
  const lvl = Number(level) || 1;
  const label = name || ['', 'Routine', 'Low', 'Moderate', 'High', 'Critical'][lvl] || `Level ${lvl}`;
  return `<span class="mq-prio mq-prio-${lvl}">${escapeHtml(label)}</span>`;
}

export function statusPill(status) {
  return `<span class="mq-status-pill mq-status-${escapeHtml(status)}">${escapeHtml(titleCase(status))}</span>`;
}

export function errorMessage(err) {
  if (!err) return 'Something went wrong.';
  if (err.name === 'AbortError') return '';
  return err.message || 'Something went wrong.';
}

/** Show an accessible toast (also announced through the aria-live region). */
export function showToast(message, variant = 'success') {
  let wrap = $('#mq-toasts');
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.id = 'mq-toasts';
    wrap.className = 'mq-toast-wrap';
    wrap.setAttribute('aria-live', 'polite');
    document.body.appendChild(wrap);
  }
  const icons = { success: 'bi-check-circle-fill', danger: 'bi-exclamation-octagon-fill', warning: 'bi-exclamation-triangle-fill', info: 'bi-info-circle-fill' };
  const el = document.createElement('div');
  el.className = `alert alert-${variant === 'danger' ? 'danger' : variant === 'warning' ? 'warning' : variant === 'info' ? 'info' : 'success'} shadow-sm mb-0 d-flex align-items-start gap-2`;
  el.setAttribute('role', variant === 'danger' ? 'alert' : 'status');
  el.innerHTML = `<i class="bi ${icons[variant] || icons.info}" aria-hidden="true"></i><div class="flex-grow-1 small">${escapeHtml(message)}</div>
    <button type="button" class="btn-close btn-sm" aria-label="Dismiss"></button>`;
  el.querySelector('button').addEventListener('click', () => el.remove());
  wrap.appendChild(el);
  setTimeout(() => el.remove(), variant === 'danger' ? 8000 : 4500);
}

/** Disable a button while an async action runs and restore its label after. */
export function setBusy(btn, busy, busyLabel) {
  if (!btn) return;
  if (busy) {
    if (!btn.dataset.originalHtml) btn.dataset.originalHtml = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner-border spinner-border-sm me-1" aria-hidden="true"></span>${escapeHtml(busyLabel || 'Working…')}`;
  } else {
    btn.disabled = false;
    if (btn.dataset.originalHtml) btn.innerHTML = btn.dataset.originalHtml;
  }
}

/** Show a Bootstrap modal by element id. */
export function openModal(id) {
  const el = document.getElementById(id);
  if (!el) return null;
  const modal = window.bootstrap.Modal.getOrCreateInstance(el);
  modal.show();
  return modal;
}
export function hideModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  window.bootstrap.Modal.getOrCreateInstance(el).hide();
}

/** Simple confirm dialog (accessible Bootstrap modal). Resolves true/false. */
export function confirmDialog({ title = 'Please confirm', message = '', confirmLabel = 'Confirm', variant = 'primary' } = {}) {
  return new Promise((resolve) => {
    let modalEl = document.getElementById('mq-confirm-modal');
    if (!modalEl) {
      modalEl = document.createElement('div');
      modalEl.className = 'modal fade';
      modalEl.id = 'mq-confirm-modal';
      modalEl.tabIndex = -1;
      modalEl.setAttribute('aria-hidden', 'true');
      modalEl.innerHTML = `
        <div class="modal-dialog modal-dialog-centered">
          <div class="modal-content">
            <div class="modal-header">
              <h2 class="modal-title fs-5" id="mq-confirm-title"></h2>
              <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
            </div>
            <div class="modal-body" id="mq-confirm-body"></div>
            <div class="modal-footer">
              <button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal" id="mq-confirm-cancel">Cancel</button>
              <button type="button" class="btn" id="mq-confirm-ok"></button>
            </div>
          </div>
        </div>`;
      document.body.appendChild(modalEl);
    }
    $('#mq-confirm-title', modalEl).textContent = title;
    $('#mq-confirm-body', modalEl).textContent = message;
    const okBtn = $('#mq-confirm-ok', modalEl);
    okBtn.className = `btn btn-${variant}`;
    okBtn.textContent = confirmLabel;
    const modal = window.bootstrap.Modal.getOrCreateInstance(modalEl);
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      okBtn.removeEventListener('click', onOk);
      modalEl.removeEventListener('hidden.bs.modal', onHidden);
      modal.hide();
      resolve(value);
    };
    const onOk = () => finish(true);
    const onHidden = () => finish(false);
    okBtn.addEventListener('click', onOk);
    modalEl.addEventListener('hidden.bs.modal', onHidden);
    modal.show();
  });
}

// ------------------------------------------------------------ theme + socket
export function applyTheme(theme) {
  const next = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-bs-theme', next);
  window.dispatchEvent(new CustomEvent('mq:theme-changed', { detail: { theme: next } }));
}

export function currentTheme() {
  return document.documentElement.getAttribute('data-bs-theme') === 'dark' ? 'dark' : 'light';
}

export function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export const PRIORITY_COLORS = { 5: '#dc2626', 4: '#ea580c', 3: '#d97706', 2: '#0f7a4d', 1: '#64748b' };

let socket = null;
const socketHandlers = new Map();

/** Register a staff Socket.IO event handler before or after initShell. */
export function onSocket(event, handler) {
  if (!socketHandlers.has(event)) socketHandlers.set(event, new Set());
  socketHandlers.get(event).add(handler);
  return () => socketHandlers.get(event)?.delete(handler);
}

export function getSocket() {
  return socket;
}

function emitLocal(event, payload) {
  for (const handler of socketHandlers.get(event) || []) {
    try {
      handler(payload);
    } catch (err) {
      console.error('Socket handler failed', event, err);
    }
  }
}

function updateConnBanner(connected, text) {
  const el = document.getElementById('mq-conn');
  if (!el) return;
  el.classList.toggle('show', !connected);
  el.innerHTML = `<i class="bi bi-wifi-off" aria-hidden="true"></i><span>${escapeHtml(text || 'Real-time connection lost. Reconnecting…')}</span>`;
}

function setupSocket() {
  if (socket || typeof window.io !== 'function') return;
  socket = window.io({ auth: { accessToken: getAccessToken() }, withCredentials: false });
  socket.on('connect', () => updateConnBanner(true));
  socket.on('disconnect', () => updateConnBanner(false));
  socket.on('connect_error', () => updateConnBanner(false));
  const events = ['queue:updated', 'queue:called', 'queue:priority-changed', 'queue:entry-completed', 'queue:transferred', 'appointment:updated', 'engine:status'];
  for (const event of events) {
    socket.on(event, (payload) => emitLocal(event, payload));
  }
  socket.on('queue:called', (payload) => {
    if (payload?.tokenId) pushNotification(`Token ${payload.tokenId} called.`, 'bi-megaphone');
  });
  socket.on('queue:priority-changed', (payload) => {
    if (payload?.tokenId) pushNotification(`Token ${payload.tokenId} priority changed to ${payload.priorityLevel} (${payload.changeType === 'ESCALATION' ? 'escalated' : 'lowered'}).`, 'bi-arrow-up-circle');
  });
  socket.on('queue:transferred', (payload) => {
    if (payload?.newTokenId) pushNotification(`Token ${payload.fromTokenId} transferred as ${payload.newTokenId}.`, 'bi-arrow-left-right');
  });
  socket.on('engine:status', (payload) => {
    updateEnginePill(payload.state, payload.engineState);
    if (payload.state === 'unavailable') pushNotification('Scheduling engine is unavailable. Queue actions are blocked until recovery.', 'bi-cpu');
    else if (payload.state === 'ready') pushNotification('Scheduling engine is ready and reconciled.', 'bi-cpu');
  });
  socket.on('reconnect', () => emitLocal('socket:reconnected', null));
}

const notifications = [];
function pushNotification(text, icon = 'bi-bell') {
  notifications.unshift({ text, icon, at: new Date() });
  if (notifications.length > 20) notifications.pop();
  renderNotifications();
}
function renderNotifications() {
  const dot = document.getElementById('mq-notif-dot');
  const list = document.getElementById('mq-notif-list');
  if (dot) dot.hidden = notifications.length === 0;
  if (!list) return;
  if (notifications.length === 0) {
    list.innerHTML = '<div class="mq-notif-item text-center text-body-secondary">No live notifications in this session yet.</div>';
    return;
  }
  list.innerHTML = notifications
    .slice(0, 10)
    .map((n) => `<div class="mq-notif-item d-flex gap-2"><i class="bi ${n.icon} text-primary mt-1" aria-hidden="true"></i><div><div>${escapeHtml(n.text)}</div><div class="mq-notif-time">${escapeHtml(n.at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' }))}</div></div></div>`)
    .join('');
}

let enginePillState = null;
function updateEnginePill(state, rawState) {
  enginePillState = state;
  const el = document.getElementById('mq-engine-pill');
  if (!el) return;
  const labelMap = { ready: 'Engine ready', recovering: 'Engine recovering', unavailable: 'Engine unavailable' };
  const stateKey = ['ready', 'recovering', 'unavailable'].includes(state) ? state : 'unavailable';
  el.className = `mq-engine-pill is-${stateKey}`;
  el.title = `Scheduling engine: ${rawState || stateKey}`;
  el.innerHTML = `<span>${labelMap[stateKey]}</span>`;
}

// ---------------------------------------------------------------------- shell
function buildNav(active, role) {
  return NAV.map((group) => {
    const items = group.items.filter((item) => item.roles.includes(role));
    if (items.length === 0) return '';
    const links = items
      .map((item) => {
        const cls = `mq-nav-link${item.id === active ? ' active' : ''}`;
        const extra = item.external ? ' target="_blank" rel="noopener"' : '';
        const current = item.id === active ? ' aria-current="page"' : '';
        const externalIcon = item.external ? ' <i class="bi bi-box-arrow-up-right ms-auto" aria-hidden="true"></i>' : '';
        return `<a class="${cls}" href="${item.href}"${extra}${current} title="${escapeHtml(item.label)}"><i class="bi ${item.icon}" aria-hidden="true"></i><span>${escapeHtml(item.label)}</span>${externalIcon}</a>`;
      })
      .join('');
    return `<div class="mq-nav-section">${escapeHtml(group.section)}</div>${links}`;
  }).join('');
}

/**
 * Initialise the authenticated staff shell.
 * Redirects to the login page when there is no session. Shows an access card
 * when the role is not allowed for the page.
 * @returns {Promise<{user: object} | null>} null when access was denied
 */
export async function initShell({ active = '', title = '', crumbs = [], roles = null } = {}) {
  let user = null;
  try {
    user = await api.me();
  } catch {
    user = null;
  }
  if (!user) {
    window.location.replace('/login.html');
    return null;
  }

  const sidebarEl = document.getElementById('mq-sidebar');
  const topbarEl = document.getElementById('mq-topbar');
  const mainEl = document.getElementById('mq-main');
  if (!sidebarEl || !topbarEl || !mainEl) return { user };

  const allowed = !roles || roles.includes(user.role);
  sidebarEl.className = 'mq-sidebar';
  sidebarEl.setAttribute('aria-label', 'Main navigation');
  sidebarEl.innerHTML = `
    <a class="mq-brand" href="/dashboard.html" aria-label="MediQueue home">
      <span class="mq-brand-mark"><i class="bi bi-heart-pulse-fill" aria-hidden="true"></i></span>
      <span class="mq-brand-text">MediQueue<small>Hospital priority queue</small></span>
    </a>
    <nav class="mq-nav" aria-label="Sections">${buildNav(active, user.role)}</nav>
    <div class="mq-sidebar-foot">MediQueue HMS<br>C++ Priority Engine</div>`;

  const displayName = user.fullName || user.email;
  const crumbItems = [{ label: 'Home', href: '/dashboard.html' }, ...crumbs.map((c) => (typeof c === 'string' ? { label: c } : c))];
  topbarEl.className = 'mq-topbar';
  topbarEl.innerHTML = `
    <button type="button" class="mq-icon-btn" id="mq-sidebar-toggle" aria-label="Toggle navigation menu" aria-expanded="false" aria-controls="mq-sidebar">
      <i class="bi bi-list" aria-hidden="true"></i>
    </button>
    <div class="flex-grow-1 min-w-0">
      <div class="mq-breadcrumb d-none d-md-block">
        <nav aria-label="Breadcrumb"><ol class="breadcrumb">
          ${crumbItems
            .map((c, i) => {
              const last = i === crumbItems.length - 1;
              if (last) return `<li class="breadcrumb-item active" aria-current="page">${escapeHtml(c.label)}</li>`;
              return `<li class="breadcrumb-item">${c.href ? `<a href="${c.href}">${escapeHtml(c.label)}</a>` : escapeHtml(c.label)}</li>`;
            })
            .join('')}
        </ol></nav>
      </div>
      <h1 class="mq-page-title text-truncate">${escapeHtml(title)}</h1>
    </div>
    <span class="mq-engine-pill" id="mq-engine-pill" role="status" aria-live="polite"><span>Checking engine…</span></span>
    <button type="button" class="mq-icon-btn" id="mq-theme-toggle" aria-label="Switch colour theme" title="Switch light / dark theme">
      <i class="bi ${currentTheme() === 'dark' ? 'bi-sun' : 'bi-moon-stars'}" aria-hidden="true"></i>
    </button>
    <div class="dropdown">
      <button type="button" class="mq-icon-btn" data-bs-toggle="dropdown" aria-expanded="false" aria-label="Live notifications">
        <i class="bi bi-bell" aria-hidden="true"></i><span class="mq-badge-dot" id="mq-notif-dot" hidden></span>
      </button>
      <div class="dropdown-menu dropdown-menu-end p-0">
        <div class="px-3 py-2 border-bottom fw-semibold small">Live notifications</div>
        <div id="mq-notif-list" class="mq-notif-list"><div class="mq-notif-item text-center text-body-secondary">No live notifications in this session yet.</div></div>
      </div>
    </div>
    <div class="dropdown">
      <button type="button" class="btn btn-link text-decoration-none d-flex align-items-center gap-2 p-0 ms-1" data-bs-toggle="dropdown" aria-expanded="false" aria-label="Profile menu">
        <span class="mq-avatar" aria-hidden="true">${escapeHtml(initialLetters(displayName))}</span>
        <span class="d-none d-lg-flex flex-column text-start lh-sm">
          <span class="fw-semibold small text-body">${escapeHtml(displayName)}</span>
          <span class="text-body-secondary mq-role-sub">${escapeHtml(ROLE_LABELS[user.role] || user.role)}</span>
        </span>
        <i class="bi bi-chevron-down small text-body-secondary" aria-hidden="true"></i>
      </button>
      <ul class="dropdown-menu dropdown-menu-end">
        <li class="px-3 py-2">
          <div class="fw-semibold">${escapeHtml(displayName)}</div>
          <div class="small text-body-secondary text-break">${escapeHtml(user.email)}</div>
          <span class="badge text-bg-secondary mt-1">${escapeHtml(ROLE_LABELS[user.role] || user.role)}</span>
        </li>
        <li><hr class="dropdown-divider"></li>
        ${user.role === 'DOCTOR' || user.role === 'NURSE' ? '<li><a class="dropdown-item" href="/queue.html"><i class="bi bi-list-ol me-2" aria-hidden="true"></i>My queue</a></li>' : ''}
        ${user.role === 'ADMIN' ? '<li><a class="dropdown-item" href="/settings.html"><i class="bi bi-gear me-2" aria-hidden="true"></i>Settings &amp; audit</a></li>' : ''}
        <li><button type="button" class="dropdown-item text-danger" id="mq-logout"><i class="bi bi-box-arrow-right me-2" aria-hidden="true"></i>Sign out</button></li>
      </ul>
    </div>`;

  // sidebar backdrop (mobile)
  if (!document.getElementById('mq-sidebar-backdrop')) {
    const backdrop = document.createElement('div');
    backdrop.id = 'mq-sidebar-backdrop';
    backdrop.className = 'mq-sidebar-backdrop';
    backdrop.addEventListener('click', () => document.body.classList.remove('mq-sidebar-open'));
    document.body.appendChild(backdrop);
  }

  const toggle = $('#mq-sidebar-toggle');
  toggle.addEventListener('click', () => {
    if (window.matchMedia('(max-width: 991.98px)').matches) {
      const open = document.body.classList.toggle('mq-sidebar-open');
      toggle.setAttribute('aria-expanded', String(open));
    } else {
      const collapsed = document.body.classList.toggle('mq-sidebar-collapsed');
      toggle.setAttribute('aria-expanded', String(!collapsed));
    }
  });

  $('#mq-theme-toggle').addEventListener('click', () => {
    const next = currentTheme() === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    const icon = $('#mq-theme-toggle i');
    if (icon) icon.className = `bi ${next === 'dark' ? 'bi-sun' : 'bi-moon-stars'}`;
  });

  $('#mq-logout').addEventListener('click', async () => {
    try {
      await api.logout();
    } catch {
      /* ignore */
    }
    window.location.replace('/login.html');
  });

  // disclaimer footer
  if (!document.getElementById('mq-disclaimer')) {
    const foot = document.createElement('footer');
    foot.id = 'mq-disclaimer';
    foot.className = 'mq-disclaimer';
    foot.innerHTML =
      '<i class="bi bi-cpu me-1" aria-hidden="true"></i><strong>MediQueue HMS.</strong> Scheduling order is managed in real time by the C++ Max Heap engine.';
    mainEl.parentElement.appendChild(foot);
  }

  // connection banner
  if (!document.getElementById('mq-conn')) {
    const conn = document.createElement('div');
    conn.id = 'mq-conn';
    conn.className = 'mq-conn';
    conn.setAttribute('role', 'status');
    conn.setAttribute('aria-live', 'assertive');
    document.body.appendChild(conn);
  }

  // engine status (REST first, Socket.IO updates after)
  try {
    const res = await fetch('/api/health/engine', { headers: { Accept: 'application/json' }, credentials: 'omit', cache: 'no-store' });
    const body = await res.json().catch(() => null);
    const d = body?.data || body?.error?.details || {};
    const state = d.state === 'ready' ? 'ready' : d.state === 'starting' || d.state === 'recovering' ? 'recovering' : 'unavailable';
    updateEnginePill(state, d.state);
  } catch {
    updateEnginePill('unavailable', 'unknown');
  }
  setupSocket();
  renderNotifications();

  if (!allowed) {
    mainEl.innerHTML = `
      <div class="mq-card mx-auto mq-narrow">
        <div class="mq-card-body text-center py-5">
          <i class="bi bi-shield-lock display-5 text-danger" aria-hidden="true"></i>
          <h2 class="h4 mt-3">Access restricted</h2>
          <p class="text-body-secondary">Your role (${escapeHtml(ROLE_LABELS[user.role] || user.role)}) cannot open this page.</p>
          <a class="btn btn-primary" href="${ROLE_HOME[user.role] || '/dashboard.html'}">Go to my home page</a>
        </div>
      </div>`;
    return null;
  }
  return { user };
}

export function roleBadge(role) {
  const colors = {
    ADMIN: 'mq-role-pill mq-role-admin',
    RECEPTIONIST: 'mq-role-pill mq-role-reception',
    DOCTOR: 'mq-role-pill mq-role-doctor',
    NURSE: 'mq-role-pill mq-role-nurse',
    PATIENT: 'mq-role-pill mq-role-patient',
  };
  return `<span class="${colors[role] || 'mq-role-pill mq-role-reception'}">${escapeHtml(ROLE_LABELS[role] || role)}</span>`;
}

export function isClinical(user) {
  return user && ['DOCTOR', 'NURSE'].includes(user.role);
}

/** Fill a <select> with options: [{value, label}] preserving the selected value when possible. */
export function fillSelect(select, options, { placeholder = null, value = null } = {}) {
  if (!select) return;
  const previous = value !== null ? value : select.value;
  select.innerHTML = '';
  if (placeholder !== null) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = placeholder;
    select.appendChild(opt);
  }
  for (const o of options) {
    const opt = document.createElement('option');
    opt.value = String(o.value);
    opt.textContent = o.label;
    select.appendChild(opt);
  }
  if (previous !== null && [...select.options].some((o) => o.value === String(previous))) select.value = String(previous);
}

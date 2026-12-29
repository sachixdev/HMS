// Public live token display (no login). Receives only sanitised public data:
// token numbers, priority levels and room labels. No patient or staff details.
// Socket.IO pushes updates through the public room; a polling fallback runs
// whenever the live connection is lost.
import { api, getAccessToken } from './api.js';

const POLL_MS = 8000;
const RESYNC_MS = 30000;

const PRIO_NAMES = { 1: 'Routine', 2: 'Low', 3: 'Moderate', 4: 'High', 5: 'Critical' };

let departments = new Map();
let socket = null;
let connected = false;
let pollTimer = null;
let resyncTimer = null;
let loading = false;

function esc(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function setConn(online, text) {
  connected = online;
  const el = document.getElementById('display-conn');
  if (!el) return;
  el.classList.toggle('offline', !online);
  el.innerHTML = `<i class="bi ${online ? 'bi-broadcast' : 'bi-wifi-off'}" aria-hidden="true"></i><span>${esc(text || (online ? 'Live connection active' : 'Live connection lost — retrying'))}</span>`;
}

function setNotice(message) {
  const el = document.getElementById('display-notice');
  if (!message) {
    el.classList.add('d-none');
    return;
  }
  el.textContent = message;
  el.classList.remove('d-none');
}

function setAlert(message) {
  const el = document.getElementById('display-alert');
  if (!message) {
    el.classList.add('d-none');
    return;
  }
  el.textContent = message;
  el.classList.remove('d-none');
}

function tickClock() {
  const now = new Date();
  const clock = document.getElementById('display-clock');
  const date = document.getElementById('display-date');
  if (clock) clock.textContent = now.toLocaleTimeString();
  if (date) date.textContent = now.toLocaleDateString(undefined, { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
}

function prioBadge(level, name) {
  const lvl = Number(level) || 1;
  const label = name || PRIO_NAMES[lvl] || `Level ${lvl}`;
  return `<span class="mq-display-prio mq-display-prio-${lvl}">${esc(label)} (P${lvl})</span>`;
}

function render() {
  const grid = document.getElementById('display-grid');
  const list = [...departments.values()].sort((a, b) => String(a.name).localeCompare(String(b.name)));
  if (list.length === 0) {
    grid.innerHTML = '<div class="col-12"><div class="mq-empty">No active departments are available for display.</div></div>';
    return;
  }
  grid.innerHTML = list
    .map((d) => {
      const serving = d.nowServing || [];
      const waiting = d.waiting || [];
      const servingHtml =
        serving.length === 0
          ? '<div class="small text-body-secondary">No token is being served right now.</div>'
          : serving
              .map(
                (s) => `<div class="d-flex align-items-center justify-content-between gap-2 mb-2">
                  <span class="mq-display-token">${esc(s.tokenLabel)}</span>
                  <div class="text-end">
                    <div class="small fw-semibold">${s.room ? `Room ${esc(s.room)}` : 'Room not set'}</div>
                    <div class="small text-body-secondary">${esc(s.status === 'IN_CONSULTATION' ? 'In consultation' : 'Called')}</div>
                  </div>
                </div>`
              )
              .join('');
      const waitingHtml =
        waiting.length === 0
          ? '<div class="small text-body-secondary">No patients waiting.</div>'
          : waiting
              .slice(0, 12)
              .map(
                (w, i) => `<div class="d-flex align-items-center gap-2 mb-1">
                  <span class="small text-body-secondary">${i + 1}.</span>
                  <span class="mq-display-waiting-token">${esc(w.tokenLabel)}</span>
                  ${prioBadge(w.priorityLevel, w.priorityName)}
                </div>`
              )
              .join('') + (waiting.length > 12 ? `<div class="small text-body-secondary mt-2">+ ${waiting.length - 12} more waiting</div>` : '');
      return `<div class="col-12 col-lg-6 col-xxl-4">
        <section class="mq-display-card p-3" aria-label="${esc(d.name)} token queue">
          <div class="d-flex align-items-center justify-content-between gap-2 mb-3">
            <h2 class="h4 mb-0 fw-bold">${esc(d.name)}</h2>
            <span class="mq-role-pill mq-role-nurse">${esc(d.code)}</span>
          </div>
          <h3 class="h6 text-uppercase text-body-secondary small mb-2">Now serving</h3>
          ${servingHtml}
          <hr class="my-3">
          <h3 class="h6 text-uppercase text-body-secondary small mb-2">Waiting <span class="mq-role-pill mq-role-reception ms-1">${waiting.length}</span></h3>
          ${waitingHtml}
        </section>
      </div>`;
    })
    .join('');
}

function upsertDepartment(payload) {
  if (!payload || payload.departmentId === undefined) return;
  departments.set(Number(payload.departmentId), payload);
  render();
  const updated = document.getElementById('display-updated');
  if (updated) updated.textContent = `Last update: ${new Date().toLocaleTimeString()}`;
}

async function fetchDisplay() {
  if (loading) return;
  loading = true;
  try {
    const res = await fetch('/api/public/display', { headers: { Accept: 'application/json' }, credentials: 'omit', cache: 'no-store' });
    const body = await res.json().catch(() => null);
    if (!res.ok || body?.success !== true) {
      const code = body?.error?.code;
      if (code === 'ENGINE_UNAVAILABLE') {
        setNotice('The scheduling engine is unavailable. The token display will update automatically when it recovers.');
      } else {
        setAlert(body?.error?.message || `The token display could not be loaded (HTTP ${res.status}).`);
      }
      return;
    }
    setAlert('');
    if (body.data?.departments) {
      const next = new Map();
      for (const d of body.data.departments) next.set(Number(d.departmentId), d);
      departments = next;
      render();
    }
    setNotice('');
    const updated = document.getElementById('display-updated');
    if (updated) updated.textContent = `Last update: ${new Date().toLocaleTimeString()}`;
  } catch {
    // Network error: keep the last known tokens on screen.
    if (!connected) setConn(false, 'Live connection lost — showing last known tokens');
  } finally {
    loading = false;
  }
}

function startPolling() {
  if (pollTimer) return;
  pollTimer = setInterval(() => {
    if (!connected) fetchDisplay();
  }, POLL_MS);
}
function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function setupSocket() {
  if (typeof window.io !== 'function') {
    setConn(false, 'Live connection unavailable — polling every 8 seconds');
    startPolling();
    return;
  }
  socket = window.io({ auth: { publicDisplay: true }, withCredentials: false, reconnection: true });
  socket.on('connect', () => {
    setConn(true, 'Live connection active');
    stopPolling();
    fetchDisplay();
  });
  socket.on('disconnect', () => {
    setConn(false, 'Live connection lost — showing last known tokens. Retrying…');
    startPolling();
  });
  socket.on('connect_error', () => {
    setConn(false, 'Live connection lost — showing last known tokens. Retrying…');
    startPolling();
  });
  for (const evt of ['queue:updated', 'queue:called', 'queue:entry-completed']) {
    socket.on(evt, (payload) => {
      if (payload && payload.code) upsertDepartment(payload);
    });
  }
}

// Optional signed-in user bar (patients stay on this live queue page)
(async () => {
  if (!getAccessToken()) return;
  try {
    const user = await api.me();
    if (!user) return;
    const pill = document.getElementById('display-user-pill');
    const loginLink = document.getElementById('display-login-link');
    const logoutBtn = document.getElementById('display-logout-btn');
    const dashLink = document.getElementById('display-dashboard-link');
    if (pill) {
      pill.textContent = `${user.fullName} · ${user.role === 'PATIENT' ? 'Patient' : user.role}`;
      pill.classList.remove('d-none');
    }
    if (loginLink) loginLink.classList.add('d-none');
    if (dashLink && user.role !== 'PATIENT') dashLink.classList.remove('d-none');
    if (logoutBtn) {
      logoutBtn.classList.remove('d-none');
      logoutBtn.addEventListener('click', async () => {
        try {
          await api.logout();
        } catch {
          /* ignore */
        }
        window.location.replace('/login.html');
      });
    }
  } catch {
    /* keep public display open */
  }
})();

// Start
tickClock();
setInterval(tickClock, 1000);
setConn(false, 'Connecting…');
fetchDisplay();
setupSocket();
startPolling();
resyncTimer = setInterval(() => {
  if (connected) fetchDisplay();
}, RESYNC_MS);
window.addEventListener('beforeunload', () => {
  stopPolling();
  clearInterval(resyncTimer);
  if (socket) socket.close();
});

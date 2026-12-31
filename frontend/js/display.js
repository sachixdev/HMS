// Public waiting-room token display — sanitised tokens, departments & rooms ONLY.
const esc = (v) => String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
let departments = new Map();
let connected = false;

function tickClock() {
  const now = new Date();
  document.getElementById('display-clock').textContent = now.toLocaleTimeString();
  document.getElementById('display-date').textContent = now.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

function setConn(ok, text) {
  connected = ok;
  const el = document.getElementById('display-conn');
  el.textContent = text;
  el.className = `badge ${ok ? 'text-bg-success' : 'text-bg-warning'}`;
}

function render() {
  const grid = document.getElementById('display-grid');
  const list = [...departments.values()].sort((a, b) => String(a.name).localeCompare(String(b.name)));
  if (list.length === 0) {
    grid.innerHTML = '<div class="col-12 text-center py-5 text-white-50">No active departments are showing tokens right now.</div>';
    return;
  }
  grid.innerHTML = list.map((d) => {
    const serving = (d.nowServing || []).map((s) => `
      <div class="d-flex align-items-center justify-content-between mb-2">
        <span class="mq-display-token">${esc(s.tokenLabel)}</span>
        <div class="text-end">
          <div class="small text-white">${s.room ? `Room ${esc(s.room)}` : 'Room pending'}</div>
          <div class="small text-white-50">${esc(s.status === 'IN_CONSULTATION' ? 'In consultation' : 'Called')}</div>
        </div>
      </div>`).join('') || '<div class="small text-white-50">No token being served right now.</div>';

    const waiting = (d.waiting || []).slice(0, 12).map((w, i) => `
      <div class="d-flex align-items-center gap-2 mb-1 small">
        <span class="text-white-50">${i + 1}.</span>
        <span class="mq-display-wait">${esc(w.tokenLabel)}</span>
        <span class="badge text-bg-secondary">${esc(w.priorityName)}</span>
      </div>`).join('') || '<div class="small text-white-50">No patients waiting.</div>';

    return `<div class="col-md-6 col-xl-4">
      <section class="mq-display-card">
        <div class="d-flex justify-content-between align-items-center mb-3">
          <h2 class="h5 fw-bold text-white mb-0">${esc(d.name)}</h2>
          <span class="badge text-bg-light">${esc(d.code)}</span>
        </div>
        <div class="text-uppercase small text-white-50 mb-2">Now Serving</div>
        ${serving}
        <hr class="border-light border-opacity-10 my-3">
        <div class="text-uppercase small text-white-50 mb-2">Waiting (${d.waitingCount ?? (d.waiting || []).length})</div>
        ${waiting}
      </section>
    </div>`;
  }).join('');
  document.getElementById('display-updated').textContent = `Last updated: ${new Date().toLocaleTimeString()}`;
}

async function fetchDisplay() {
  try {
    const res = await fetch('/api/public/display', { cache: 'no-store' });
    const body = await res.json().catch(() => null);
    const alert = document.getElementById('display-alert');
    if (!res.ok || !body?.success) {
      alert.textContent = body?.error?.message || 'Queue display temporarily unavailable.';
      alert.classList.remove('d-none');
      return;
    }
    alert.classList.add('d-none');
    const next = new Map();
    for (const d of body.data.departments || []) next.set(Number(d.departmentId), d);
    departments = next;
    render();
  } catch {
    /* keep last rendered tokens */
  }
}

tickClock();
setInterval(tickClock, 1000);
fetchDisplay();
setInterval(() => { if (!connected) fetchDisplay(); }, 8000);

if (typeof window.io === 'function') {
  const socket = window.io({ auth: { publicDisplay: true }, withCredentials: false });
  socket.on('connect', () => { setConn(true, 'Live'); fetchDisplay(); });
  socket.on('disconnect', () => setConn(false, 'Polling'));
  for (const evt of ['queue:updated', 'queue:called', 'queue:entry-completed']) {
    socket.on(evt, (p) => { if (p?.code) { departments.set(Number(p.departmentId), p); render(); } });
  }
} else {
  setConn(false, 'Polling');
}

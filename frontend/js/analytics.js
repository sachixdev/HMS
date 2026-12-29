// Analytics & reports page: date-range analytics, charts, doctor workload and CSV export.
import { api, downloadCsv } from './api.js';
import {
  $,
  initShell,
  escapeHtml,
  fmtDate,
  showToast,
  errorMessage,
  cssVar,
  PRIORITY_COLORS,
  setBusy,
  todayYmd,
} from './ui.js';

const ROLES = ['ADMIN', 'DOCTOR', 'RECEPTIONIST'];
const REPORT_ROLES = {
  'queue-history.csv': ['ADMIN', 'DOCTOR', 'RECEPTIONIST'],
  'analytics-summary.csv': ['ADMIN', 'DOCTOR'],
  'appointments.csv': ['ADMIN', 'RECEPTIONIST'],
  'patients.csv': ['ADMIN', 'RECEPTIONIST'],
};

let user = null;
let lastData = null;
let charts = {};

const shell = await initShell({ active: 'analytics', title: 'Analytics & reports', crumbs: ['Analytics & reports'], roles: ROLES });
if (shell) {
  user = shell.user;
  initControls();
  bindEvents();
  await loadAll();
}

function showAlert(message) {
  const box = $('#analytics-alert');
  if (!message) {
    box.classList.add('d-none');
    return;
  }
  box.textContent = message;
  box.classList.remove('d-none');
}

function initControls() {
  const today = todayYmd();
  $('#analytics-from').value = today;
  $('#analytics-to').value = today;
  $('#analytics-from').max = today;
  $('#analytics-to').max = today;

  for (const btn of document.querySelectorAll('#analytics-export-buttons button[data-report]')) {
    const type = btn.dataset.report;
    const allowed = (REPORT_ROLES[type] || []).includes(user.role);
    btn.classList.toggle('d-none', !allowed);
  }
}

function rangeQuery() {
  const q = {};
  const from = $('#analytics-from').value;
  const to = $('#analytics-to').value;
  if (from) q.dateFrom = from;
  if (to) q.dateTo = to;
  return q;
}

async function loadAll() {
  showAlert('');
  const from = $('#analytics-from').value;
  const to = $('#analytics-to').value;
  if (from && to && from > to) {
    showAlert('The "From" date must be on or before the "To" date.');
    return;
  }
  try {
    const range = rangeQuery();
    const days = $('#analytics-days').value;
    const [overview, workload, priority, trends, doctorWorkload] = await Promise.all([
      api.get('/api/analytics/overview'),
      api.get('/api/analytics/department-workload', { query: range }),
      api.get('/api/analytics/priority-distribution', { query: range }),
      api.get('/api/analytics/appointment-trends', { query: { days } }),
      api.get('/api/analytics/doctor-workload'),
    ]);
    lastData = { overview, workload, priority, trends, doctorWorkload };
    renderStats(overview);
    renderWorkload(workload);
    renderPriority(priority);
    renderTrends(trends);
    renderDoctorWorkload(doctorWorkload);
    renderDefinitions(overview, workload);
  } catch (err) {
    showAlert(errorMessage(err));
  }
}

function statCard(icon, tone, value, label, sub = '') {
  return `<div class="col-6 col-md-4 col-xxl-3">
    <div class="mq-card mq-stat">
      <span class="mq-stat-icon ${tone}" aria-hidden="true"><i class="bi ${icon}"></i></span>
      <div>
        <div class="mq-stat-value">${escapeHtml(value)}</div>
        <div class="mq-stat-label">${escapeHtml(label)}</div>
        ${sub ? `<div class="small text-body-secondary">${escapeHtml(sub)}</div>` : ''}
      </div>
    </div>
  </div>`;
}

function renderStats(o) {
  const wait = o.avgWaitMinutesToday === null || o.avgWaitMinutesToday === undefined ? '—' : `${o.avgWaitMinutesToday} min`;
  const consult = o.avgConsultMinutesToday === null || o.avgConsultMinutesToday === undefined ? '—' : `${o.avgConsultMinutesToday} min`;
  $('#analytics-stats').innerHTML = [
    statCard('bi-people', 'navy', o.totalPatients ?? '—', 'Total patients'),
    statCard('bi-hourglass-split', '', o.waitingNow ?? '—', 'Waiting now'),
    statCard('bi-megaphone', '', o.calledNow ?? '—', 'Called now'),
    statCard('bi-clipboard2-pulse', '', o.inConsultationNow ?? '—', 'In consultation'),
    statCard('bi-check2-circle', '', o.completedToday ?? '—', 'Completed today'),
    statCard('bi-calendar2-check', 'navy', o.appointmentsToday ?? '—', 'Appointments today'),
    statCard('bi-stopwatch', '', wait, 'Average wait today', `Consultation: ${consult}`),
    statCard('bi-person-badge', '', o.availableDoctors ?? '—', 'Available doctors', `${o.activeDepartments ?? '—'} active departments`),
  ].join('');
}

function chartTheme() {
  Chart.defaults.color = cssVar('--mq-muted') || '#5b6b7d';
  Chart.defaults.borderColor = cssVar('--mq-border') || '#dfe5ec';
}

function destroyCharts() {
  for (const key of Object.keys(charts)) {
    charts[key].destroy();
    delete charts[key];
  }
}

function renderDefinitions(overview, workload) {
  const def = overview?.waitingTimeDefinition || workload?.waitingTimeDefinition;
  if (def) $('#analytics-definition').textContent = def;
  const wlNote = $('#workload-note');
  if (wlNote) wlNote.textContent = def || '';
}

function renderWorkload(workload) {
  const depts = workload?.departments || [];
  $('#analytics-workload-range').textContent = `${fmtDate(workload?.dateFrom)} – ${fmtDate(workload?.dateTo)}`;
  if (!window.Chart) return;
  chartTheme();
  if (charts.workload) charts.workload.destroy();
  charts.workload = new Chart($('#chart-workload'), {
    type: 'bar',
    data: {
      labels: depts.map((d) => d.code),
      datasets: [
        { label: 'Waiting', data: depts.map((d) => d.waiting), backgroundColor: '#0f766e' },
        { label: 'Called', data: depts.map((d) => d.called), backgroundColor: '#fd7e14' },
        { label: 'In consultation', data: depts.map((d) => d.inConsultation), backgroundColor: '#0f2744' },
        { label: 'Completed today', data: depts.map((d) => d.completedToday), backgroundColor: '#14b8a6' },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: { x: { stacked: true, grid: { display: false } }, y: { stacked: true, beginAtZero: true, ticks: { precision: 0 } } },
      plugins: {
        legend: { position: 'bottom' },
        tooltip: {
          callbacks: {
            title: (items) => depts[items[0].dataIndex]?.name || '',
            afterBody: (items) => {
              const d = depts[items[0].dataIndex];
              if (!d) return '';
              return `Total entries: ${d.totalToday}${d.avgWaitMinutes !== null && d.avgWaitMinutes !== undefined ? ` • Avg wait: ${d.avgWaitMinutes} min` : ''}`;
            },
          },
        },
      },
    },
  });
}

function renderPriority(priority) {
  const levels = [...(priority?.levels || [])].sort((a, b) => b.level - a.level);
  $('#priority-note').textContent = `${fmtDate(priority?.dateFrom)} – ${fmtDate(priority?.dateTo)} · total entries: ${priority?.totalEntries ?? 0}.`;
  if (!window.Chart) return;
  chartTheme();
  if (charts.priority) charts.priority.destroy();
  charts.priority = new Chart($('#chart-priority'), {
    type: 'doughnut',
    data: {
      labels: levels.map((l) => `${l.name} (P${l.level})`),
      datasets: [
        {
          data: levels.map((l) => l.entries),
          backgroundColor: levels.map((l) => PRIORITY_COLORS[l.level] || l.color || '#6c757d'),
          borderWidth: 1,
        },
      ],
    },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } },
  });
}

function renderTrends(trends) {
  const series = trends?.series || [];
  $('#analytics-trends-range').textContent = `${fmtDate(trends?.dateFrom)} – ${fmtDate(trends?.dateTo)}`;
  if (!window.Chart) return;
  chartTheme();
  if (charts.trends) charts.trends.destroy();
  charts.trends = new Chart($('#chart-trends'), {
    type: 'line',
    data: {
      labels: series.map((s) => s.date.slice(5)),
      datasets: [
        { label: 'Booked', data: series.map((s) => s.booked), borderColor: '#0f2744', backgroundColor: 'rgba(15,39,68,0.08)', tension: 0.3, fill: true },
        { label: 'Checked in', data: series.map((s) => s.checkedIn), borderColor: '#0f766e', tension: 0.3 },
        { label: 'Completed', data: series.map((s) => s.completed), borderColor: '#14b8a6', tension: 0.3 },
        { label: 'Cancelled', data: series.map((s) => s.cancelled), borderColor: '#dc3545', tension: 0.3 },
        { label: 'No-show', data: series.map((s) => s.noShow), borderColor: '#9aa5b1', tension: 0.3 },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      scales: { y: { beginAtZero: true, ticks: { precision: 0 } }, x: { grid: { display: false } } },
      plugins: { legend: { position: 'bottom' } },
    },
  });
}

function renderDoctorWorkload(data) {
  const rows = data?.doctors || [];
  $('#analytics-doctors-date').textContent = data?.date ? fmtDate(data.date) : '';
  const tbody = $('#analytics-doctor-rows');
  if (rows.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="mq-empty">No doctors found.</td></tr>';
    return;
  }
  tbody.innerHTML = rows
    .map(
      (d) => `<tr>
        <td class="fw-semibold">${escapeHtml(d.doctorName)}</td>
        <td>${escapeHtml(d.departmentName)} <span class="small text-body-secondary">(${escapeHtml(d.departmentCode)})</span></td>
        <td class="text-end">${d.completedToday}</td>
        <td class="text-end">${d.activeNow}</td>
        <td class="text-end">${d.appointmentsToday}</td>
        <td>${d.isAvailable ? '<span class="badge text-bg-success">Available</span>' : '<span class="badge text-bg-secondary">Unavailable</span>'}</td>
      </tr>`
    )
    .join('');
}

async function exportReport(btn) {
  const type = btn.dataset.report;
  const query = {};
  if (type !== 'patients.csv') Object.assign(query, rangeQuery());
  setBusy(btn, true, 'Preparing CSV…');
  try {
    const res = await downloadCsv(type, query);
    showToast(`Downloaded ${res.filename} (${res.bytes} bytes).`);
  } catch (err) {
    showToast(errorMessage(err), 'danger');
  } finally {
    setBusy(btn, false);
  }
}

function bindEvents() {
  $('#analytics-filter-form').addEventListener('submit', (e) => {
    e.preventDefault();
    loadAll();
  });
  $('#analytics-reset').addEventListener('click', () => {
    const today = todayYmd();
    $('#analytics-from').value = today;
    $('#analytics-to').value = today;
    loadAll();
  });
  $('#analytics-export-buttons').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-report]');
    if (btn && !btn.disabled) exportReport(btn);
  });
  window.addEventListener('mq:theme-changed', () => {
    if (!lastData) return;
    renderWorkload(lastData.workload);
    renderPriority(lastData.priority);
    renderTrends(lastData.trends);
  });
}

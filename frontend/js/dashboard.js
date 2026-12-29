// Dashboard: role-based overview from the real analytics + department APIs.
import { api } from './api.js';
import {
  $,
  initShell,
  escapeHtml,
  fmtDateTime,
  showToast,
  errorMessage,
  cssVar,
  PRIORITY_COLORS,
  onSocket,
  ROLE_LABELS,
  setBusy,
} from './ui.js';

const ANALYTICS_ROLES = ['ADMIN', 'DOCTOR', 'RECEPTIONIST'];
const charts = {};
let lastData = null;
let refreshTimer = null;

const shell = await initShell({ active: 'dashboard', title: 'Dashboard', crumbs: ['Dashboard'] });
if (shell) {
  const { user } = shell;
  const canAnalytics = ANALYTICS_ROLES.includes(user.role);
  if (!canAnalytics) {
    $('#dash-nurse-note').classList.remove('d-none');
    $('#dash-charts-row').classList.add('d-none');
    $('#chart-trends-title').closest('.col-xl-8').classList.add('d-none');
    $$gridFix();
  }
  await loadAll();
  setupRealtime();
}

function $$gridFix() {
  const deptCol = $('#live-depts-title').closest('.col-xl-4');
  if (deptCol) deptCol.className = 'col-12';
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

function renderStats(data, role) {
  const o = data.overview || {};
  const cards = [];
  cards.push(statCard('bi-people', 'navy', o.totalPatients ?? '—', 'Total patients'));
  cards.push(statCard('bi-hourglass-split', '', data.waitingTotal ?? o.waitingNow ?? '—', 'Waiting now'));
  cards.push(statCard('bi-megaphone', '', o.calledNow ?? '—', 'Called'));
  cards.push(statCard('bi-clipboard2-pulse', '', o.inConsultationNow ?? '—', 'In consultation'));
  cards.push(statCard('bi-check2-circle', '', o.completedToday ?? '—', 'Completed today'));
  cards.push(statCard('bi-calendar2-check', 'navy', o.appointmentsToday ?? '—', 'Appointments today'));
  cards.push(
    statCard('bi-person-badge', '', o.availableDoctors ?? '—', 'Available doctors', `${o.activeDepartments ?? '—'} active departments`)
  );
  if (ANALYTICS_ROLES.includes(role)) {
    const wait = o.avgWaitMinutesToday === null || o.avgWaitMinutesToday === undefined ? '—' : `${o.avgWaitMinutesToday} min`;
    cards.push(statCard('bi-stopwatch', '', wait, 'Average wait today', 'Check-in to called'));
  }
  $('#dash-stats').innerHTML = cards.join('');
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

function renderCharts(data) {
  if (!window.Chart) return;
  destroyCharts();
  chartTheme();

  // Department workload: stacked bar
  const depts = data.workload?.departments || [];
  const wlCanvas = $('#chart-workload');
  if (wlCanvas) {
    charts.workload = new Chart(wlCanvas, {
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
        plugins: { legend: { position: 'bottom' }, tooltip: { callbacks: { title: (items) => depts[items[0].dataIndex]?.name || '' } } },
      },
    });
  }
  const wlNote = $('#workload-note');
  if (wlNote) {
    wlNote.textContent = data.workload?.waitingTimeDefinition || 'Waiting time = called time minus check-in time.';
  }

  // Priority distribution: doughnut
  const levels = [...(data.priority?.levels || [])].sort((a, b) => b.level - a.level);
  const prCanvas = $('#chart-priority');
  if (prCanvas) {
    charts.priority = new Chart(prCanvas, {
      type: 'doughnut',
      data: {
        labels: levels.map((l) => `${l.name} (${l.level})`),
        datasets: [{ data: levels.map((l) => l.entries), backgroundColor: levels.map((l) => PRIORITY_COLORS[l.level] || l.color || '#6c757d'), borderWidth: 1 }],
      },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } },
    });
  }
  const prNote = $('#priority-note');
  if (prNote) prNote.textContent = `Today's queue entries by priority. Total: ${data.priority?.totalEntries ?? 0}.`;

  // Appointment trends: line
  const series = data.trends?.series || [];
  const trCanvas = $('#chart-trends');
  if (trCanvas) {
    charts.trends = new Chart(trCanvas, {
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
}

async function loadDepartments() {
  try {
    const data = await api.get('/api/departments');
    const depts = data?.departments || [];
    const tbody = $('#dash-dept-rows');
    if (depts.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="mq-empty">No departments found.</td></tr>';
      return;
    }
    tbody.innerHTML = depts
      .map(
        (d) => `<tr>
          <td><div class="fw-semibold">${escapeHtml(d.name)}</div><div class="small text-body-secondary"><span class="mq-token">${escapeHtml(d.code)}</span>${d.isActive ? '' : ' • inactive'}</div></td>
          <td class="text-end fw-semibold">${d.waitingCount}</td>
          <td class="text-end">${d.calledCount}</td>
          <td class="text-end">${d.inConsultationCount}</td>
          <td class="text-end"><a class="btn btn-sm btn-outline-primary" href="/queue.html?dept=${d.id}" aria-label="Open ${escapeHtml(d.name)} queue">Open</a></td>
        </tr>`
      )
      .join('');
  } catch (err) {
    $('#dash-dept-rows').innerHTML = `<tr><td colspan="5" class="mq-empty">${escapeHtml(errorMessage(err))}</td></tr>`;
  }
}

async function loadAll() {
  const user = shell.user;
  const canAnalytics = ANALYTICS_ROLES.includes(user.role);
  const alertBox = $('#dash-alert');
  alertBox.classList.add('d-none');

  const tasks = [loadDepartments()];
  if (canAnalytics) {
    tasks.push(
      (async () => {
        try {
          const [overview, workload, priority, trends] = await Promise.all([
            api.get('/api/analytics/overview'),
            api.get('/api/analytics/department-workload'),
            api.get('/api/analytics/priority-distribution'),
            api.get('/api/analytics/appointment-trends', { query: { days: 14 } }),
          ]);
          lastData = { overview, workload, priority, trends };
          const waitingTotal = (workload?.departments || []).reduce((sum, d) => sum + d.waiting, 0);
          lastData.waitingTotal = waitingTotal;
          renderStats(lastData, user.role);
          renderCharts(lastData);
        } catch (err) {
          alertBox.textContent = `Could not load analytics: ${errorMessage(err)}`;
          alertBox.classList.remove('d-none');
        }
      })()
    );
  } else {
    const res = await api.get('/api/departments').catch(() => null);
    const depts = res?.departments || [];
    const sum = (key) => depts.reduce((s, d) => s + (d[key] || 0), 0);
    lastData = {
      overview: {
        totalPatients: '—',
        waitingNow: sum('waitingCount'),
        calledNow: sum('calledCount'),
        inConsultationNow: sum('inConsultationCount'),
        availableDoctors: sum('availableDoctorCount'),
        activeDepartments: depts.filter((d) => d.isActive).length,
      },
    };
    renderStats(lastData, user.role);
  }
}

function setupRealtime() {
  const debouncedReload = () => {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => loadAll(), 900);
  };
  for (const evt of ['queue:updated', 'queue:called', 'queue:entry-completed', 'queue:transferred', 'appointment:updated', 'queue:priority-changed']) {
    onSocket(evt, debouncedReload);
  }
  onSocket('socket:reconnected', debouncedReload);
  window.addEventListener('mq:theme-changed', () => {
    if (lastData && ANALYTICS_ROLES.includes(shell.user.role)) renderCharts(lastData);
  });
}

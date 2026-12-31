// Complete Patient Portal (12 dedicated pages — strictly ownership-scoped via /api/patient/*).
import { api } from './api.js';
import {
  mountPortal, $, $$, esc, DAYS, fmtDate, fmtDateTime, todayYmd,
  prioBadge, statusBadge, toast, confirmDialog, setLoading, showError,
  renderPagination, onSocket,
} from './portal-shell.js';

const PAGE_TITLES = {
  dashboard: ['Patient Dashboard', ['Dashboard']],
  'book-appointment': ['Book Appointment', ['Book Appointment']],
  appointments: ['My Appointments', ['My Appointments']],
  token: ['My Token', ['My Token']],
  'live-queue': ['Live Queue Tracking', ['Live Queue Tracking']],
  doctors: ['Find Doctors', ['Find Doctors']],
  departments: ['Hospital Departments', ['Departments']],
  visits: ['Visit History', ['Visit History']],
  records: ['My Medical Records', ['Medical Records']],
  notifications: ['Notifications', ['Notifications']],
  profile: ['My Profile', ['My Profile']],
  settings: ['Account Settings', ['Settings']],
};

const page = document.body.dataset.page || 'dashboard';
const [title, crumbs] = PAGE_TITLES[page] || ['Patient Portal', []];

function nextWeekdayYmd() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const PAGES = {
  // 1. Dashboard
  async dashboard(main, user) {
    const load = async () => {
      const d = await api.get('/api/patient/dashboard');
      const token = d.activeToken;
      const tr = d.tracking;
      main.innerHTML = `
        <div class="row g-3 mb-4">
          <div class="col-md-6 col-xl-3"><div class="mq-stat-card"><div><div class="mq-stat-label">Upcoming Appointments</div><div class="mq-stat-value">${d.upcomingCount}</div><div class="mq-stat-sub">Pending &amp; booked</div></div><span class="mq-stat-icon"><i class="bi bi-calendar2-check"></i></span></div></div>
          <div class="col-md-6 col-xl-3"><div class="mq-stat-card"><div><div class="mq-stat-label">Active Token</div><div class="mq-stat-value fs-3 mq-token">${token ? esc(token.tokenLabel) : 'None'}</div><div class="mq-stat-sub">${token ? esc(token.departmentName) : 'Not checked in'}</div></div><span class="mq-stat-icon is-navy"><i class="bi bi-ticket-perforated"></i></span></div></div>
          <div class="col-md-6 col-xl-3"><div class="mq-stat-card"><div><div class="mq-stat-label">Queue Position</div><div class="mq-stat-value">${tr?.position ?? '—'}</div><div class="mq-stat-sub">${tr?.patientsAhead != null ? `${tr.patientsAhead} ahead` : 'No active wait'}</div></div><span class="mq-stat-icon"><i class="bi bi-broadcast"></i></span></div></div>
          <div class="col-md-6 col-xl-3"><div class="mq-stat-card"><div><div class="mq-stat-label">Est. Wait Time</div><div class="mq-stat-value">${tr?.estimatedWaitMinutes != null ? `${tr.estimatedWaitMinutes}m` : '—'}</div><div class="mq-stat-sub">Estimate only · ${d.unreadNotifications} unread alert${d.unreadNotifications === 1 ? '' : 's'}</div></div><span class="mq-stat-icon is-warning"><i class="bi bi-clock"></i></span></div></div>
        </div>
        <div class="row g-3">
          <div class="col-lg-7">
            <div class="mq-card mb-3">
              <div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-calendar2-week"></i>Upcoming Appointments</h2><a href="/patient/book-appointment.html" class="btn btn-primary btn-sm">Book New</a></div>
              <div class="table-responsive"><table class="table mq-table mb-0">
                <thead><tr><th>Code</th><th>Doctor</th><th>Date / Time</th><th>Status</th></tr></thead>
                <tbody>${(d.upcomingAppointments || []).map((a) => `<tr><td class="mq-token">${esc(a.appointmentCode)}</td><td>${esc(a.doctorName)}<div class="small text-body-secondary">${esc(a.departmentName)}</div></td><td>${fmtDate(a.date)} · ${esc(a.time)}</td><td>${statusBadge(a.status)}</td></tr>`).join('') || '<tr><td colspan="4" class="mq-empty">No upcoming appointments. <a href="/patient/book-appointment.html">Book one now</a>.</td></tr>'}</tbody>
              </table></div>
            </div>
            <div class="mq-card">
              <div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-clock-history"></i>Recent Visits</h2><a href="/patient/visits.html" class="small">View all</a></div>
              <div class="table-responsive"><table class="table mq-table mb-0">
                <thead><tr><th>Visit</th><th>Date</th><th>Chief Complaint</th><th>Status</th></tr></thead>
                <tbody>${(d.recentVisits || []).map((v) => `<tr><td class="mq-token">${esc(v.visitCode)}</td><td>${fmtDate(v.visitDate)}</td><td>${esc(v.chiefComplaint || '—')}</td><td>${statusBadge(v.status)}</td></tr>`).join('') || '<tr><td colspan="4" class="mq-empty">No visits recorded yet.</td></tr>'}</tbody>
              </table></div>
            </div>
          </div>
          <div class="col-lg-5">
            <div class="mq-card mb-3">
              <div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-bell"></i>Recent Notifications</h2><a href="/patient/notifications.html" class="small">All alerts</a></div>
              <div class="mq-card-body p-0">
                ${(d.recentNotifications || []).map((n) => `<div class="mq-notif-item${n.isRead ? '' : ' unread'}"><strong class="d-block">${esc(n.title)}</strong><div class="text-body-secondary">${esc(n.message)}</div><small class="text-body-secondary">${fmtDateTime(n.createdAt)}</small></div>`).join('') || '<div class="mq-empty">You are all caught up.</div>'}
              </div>
            </div>
            <div class="mq-card mq-card-body">
              <div class="small text-body-secondary mb-1">Patient Code</div>
              <div class="h5 fw-bold mq-token mb-2">${esc(user.patientCode || '—')}</div>
              <p class="small text-body-secondary mb-3">${esc(tr?.estimateNotice || 'Estimated waiting times are approximate and may change based on clinical urgency.')}</p>
              <div class="d-flex flex-wrap gap-2">
                <a href="/patient/live-queue.html" class="btn btn-outline-primary btn-sm">Track Live Queue</a>
                <a href="/patient/records.html" class="btn btn-outline-secondary btn-sm">Released Records</a>
              </div>
            </div>
          </div>
        </div>`;
    };
    await load();
    onSocket('patient:token-called', load);
    onSocket('patient:queue-updated', load);
    onSocket('patient:appointment-updated', load);
  },

  // 2. Book Appointment
  async 'book-appointment'(main) {
    const [deptRes, docRes] = await Promise.all([api.get('/api/patient/departments'), api.get('/api/patient/doctors')]);
    const depts = deptRes.departments || [];
    const doctors = (docRes.doctors || []).filter((d) => d.isAvailable);
    const presetDoc = new URLSearchParams(window.location.search).get('doctorId') || '';

    main.innerHTML = `<div class="mq-card" ><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-calendar-plus"></i>Request an Appointment</h2></div>
      <div class="mq-card-body">
        <div id="book-alert" class="alert alert-danger d-none"></div>
        <form id="book-form" class="row g-3">
          <div class="col-md-6">
            <label class="form-label" for="book-dept">Department</label>
            <select id="book-dept" class="form-select"><option value="">All departments</option>${depts.map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join('')}</select>
          </div>
          <div class="col-md-6">
            <label class="form-label" for="book-doc">Doctor <span class="text-danger">*</span></label>
            <select id="book-doc" class="form-select" required></select>
          </div>
          <div class="col-md-4">
            <label class="form-label" for="book-date">Date <span class="text-danger">*</span></label>
            <input type="date" id="book-date" class="form-control" min="${todayYmd()}" value="${nextWeekdayYmd()}" required>
          </div>
          <div class="col-md-8">
            <label class="form-label">Available Time Slots <span class="text-danger">*</span></label>
            <div id="book-slots" class="mq-slot-grid small text-body-secondary">Select a doctor and date to load real-time available slots.</div>
            <input type="hidden" id="book-time" required>
          </div>
          <div class="col-12">
            <label class="form-label" for="book-reason">Reason for visit</label>
            <textarea id="book-reason" class="form-control" rows="2" maxlength="255" placeholder="Brief reason (fictional demo)"></textarea>
          </div>
          <div class="col-12 d-flex gap-2">
            <button type="submit" class="btn btn-primary" id="book-submit">Submit Appointment Request</button>
            <a href="/patient/appointments.html" class="btn btn-outline-secondary">Cancel</a>
          </div>
        </form>
      </div></div>`;

    const deptSel = $('#book-dept');
    const docSel = $('#book-doc');
    const dateInput = $('#book-date');
    const slotsWrap = $('#book-slots');
    const timeInput = $('#book-time');

    const fillDoctors = () => {
      const filtered = deptSel.value ? doctors.filter((d) => String(d.departmentId) === deptSel.value) : doctors;
      docSel.innerHTML = '<option value="">Select doctor…</option>' + filtered.map((d) => `<option value="${d.id}">${esc(d.fullName)} — ${esc(d.specialization)} (${esc(d.departmentName)})</option>`).join('');
      if (presetDoc && filtered.some((d) => String(d.id) === presetDoc)) docSel.value = presetDoc;
    };
    fillDoctors();

    const loadSlots = async () => {
      timeInput.value = '';
      if (!docSel.value || !dateInput.value) {
        slotsWrap.textContent = 'Select a doctor and date to load available slots.';
        return;
      }
      slotsWrap.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Checking doctor schedule…';
      try {
        const res = await api.get(`/api/patient/doctors/${docSel.value}/slots`, { query: { date: dateInput.value } });
        const slots = res.slots || [];
        if (slots.length === 0) {
          slotsWrap.innerHTML = '<span class="text-warning">No open slots on this date. Try another day.</span>';
          return;
        }
        slotsWrap.innerHTML = slots.map((s) => `<button type="button" class="mq-slot-btn" data-time="${esc(s.time)}">${esc(s.time)}</button>`).join('');
        $$('.mq-slot-btn', slotsWrap).forEach((b) => b.addEventListener('click', () => {
          $$('.mq-slot-btn', slotsWrap).forEach((x) => x.classList.remove('active'));
          b.classList.add('active');
          timeInput.value = b.dataset.time;
        }));
      } catch (err) {
        slotsWrap.innerHTML = `<span class="text-danger">${esc(err.message)}</span>`;
      }
    };
    deptSel.addEventListener('change', () => { fillDoctors(); loadSlots(); });
    docSel.addEventListener('change', loadSlots);
    dateInput.addEventListener('change', loadSlots);
    if (docSel.value) loadSlots();

    $('#book-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const alertEl = $('#book-alert');
      alertEl.classList.add('d-none');
      if (!docSel.value || !dateInput.value || !timeInput.value) {
        alertEl.textContent = 'Please select a doctor, date, and available time slot.';
        alertEl.classList.remove('d-none');
        return;
      }
      try {
        await api.post('/api/patient/appointments', {
          doctorId: Number(docSel.value),
          date: dateInput.value,
          time: timeInput.value,
          reason: $('#book-reason').value.trim() || undefined,
        });
        toast('Appointment request submitted! Awaiting hospital approval.');
        window.location.href = '/patient/appointments.html';
      } catch (err) {
        alertEl.textContent = err.message;
        alertEl.classList.remove('d-none');
      }
    });
  },

  // 3. My Appointments
  async appointments(main) {
    let statusFilter = '';
    let page = 1;
    const render = async () => {
      const res = await api.get('/api/patient/appointments', { query: { status: statusFilter, page, limit: 15 } });
      const items = res.data?.appointments || res.appointments || [];
      const meta = res.meta;
      main.innerHTML = `<div class="mq-card">
        <div class="mq-card-head">
          <div class="d-flex flex-wrap gap-2 align-items-center">
            <select id="ap-status" class="form-select form-select-sm"><option value="">All statuses</option><option value="PENDING">Pending Approval</option><option value="BOOKED">Booked</option><option value="CHECKED_IN">Checked In</option><option value="COMPLETED">Completed</option><option value="CANCELLED">Cancelled</option></select>
          </div>
          <a href="/patient/book-appointment.html" class="btn btn-primary btn-sm"><i class="bi bi-plus-lg me-1"></i>Book Appointment</a>
        </div>
        <div class="table-responsive"><table class="table table-hover mq-table mb-0">
          <thead><tr><th>Code</th><th>Doctor / Dept</th><th>Date &amp; Time</th><th>Reason</th><th>Status</th><th class="text-end">Actions</th></tr></thead>
          <tbody>${items.map((a) => `<tr>
            <td class="mq-token">${esc(a.appointmentCode)}</td>
            <td><strong>${esc(a.doctorName)}</strong><div class="small text-body-secondary">${esc(a.departmentName)}</div></td>
            <td>${fmtDate(a.date)} · ${esc(a.time)}</td>
            <td class="small">${esc(a.reason || '—')}</td>
            <td>${statusBadge(a.status)}</td>
            <td class="text-end">
              ${['PENDING', 'BOOKED'].includes(a.status) ? `<button class="btn btn-sm btn-outline-danger" data-cancel="${a.id}">Cancel</button>` : '—'}
            </td>
          </tr>`).join('') || '<tr><td colspan="6" class="mq-empty">No appointments found.</td></tr>'}</tbody>
        </table></div>
        <div class="mq-card-body pt-0">${renderPagination(meta)}</div>
      </div>`;
      $('#ap-status').value = statusFilter;
      $('#ap-status').addEventListener('change', (e) => { statusFilter = e.target.value; page = 1; render(); });
      $$('[data-page]', main).forEach((b) => b.addEventListener('click', () => { page = Number(b.dataset.page); render(); }));
      $$('[data-cancel]', main).forEach((b) => b.addEventListener('click', async () => {
        if (!(await confirmDialog({ title: 'Cancel appointment', message: 'Cancel this appointment?', confirmLabel: 'Cancel Appointment', danger: true }))) return;
        try {
          await api.post(`/api/patient/appointments/${b.dataset.cancel}/cancel`, { reason: 'Cancelled by patient via portal' });
          toast('Appointment cancelled.');
          render();
        } catch (err) { toast(err.message, 'danger'); }
      }));
    };
    await render();
    onSocket('patient:appointment-updated', render);
  },

  // 4. My Token
  async token(main) {
    const load = async () => {
      const d = await api.get('/api/patient/token');
      const t = d.activeToken;
      if (!t) {
        main.innerHTML = `<div class="mq-card mq-card-body text-center py-5">
          <i class="bi bi-ticket-perforated display-4 text-body-secondary"></i>
          <h2 class="h5 fw-bold mt-3">No active queue token</h2>
          <p class="text-body-secondary small mb-3">Once hospital staff check you in for a visit, your digital token appears here.</p>
          <a href="/patient/book-appointment.html" class="btn btn-primary btn-sm">Book an Appointment</a>
        </div>`;
        return;
      }
      main.innerHTML = `<div class="row justify-content-center"><div class="col-lg-7">
        <div class="mq-card mq-dept-card-bar text-center p-4 p-md-5">
          <div class="small text-uppercase text-body-secondary fw-semibold mb-1">${esc(t.departmentName)}</div>
          <div class="mq-big-token mb-2">${esc(t.tokenLabel)}</div>
          <div class="mb-4">${statusBadge(t.status)}</div>
          <div class="row g-3 text-start border-top pt-3 small">
            <div class="col-6"><span class="text-body-secondary d-block">Token ID</span><strong>${esc(t.tokenId)}</strong></div>
            <div class="col-6"><span class="text-body-secondary d-block">Consultation Room</span><strong>${esc(t.room || 'Assigned when called')}</strong></div>
            <div class="col-6"><span class="text-body-secondary d-block">Assigned Doctor</span><strong>${esc(t.doctorName || 'Assigned shortly')}</strong></div>
            <div class="col-6"><span class="text-body-secondary d-block">Checked In</span><strong>${fmtDateTime(t.checkInTime)}</strong></div>
          </div>
          <div class="mt-4"><a href="/patient/live-queue.html" class="btn btn-primary">Track Live Queue Position</a></div>
        </div>
      </div></div>`;
    };
    await load();
    onSocket('patient:token-called', load);
    onSocket('patient:queue-updated', load);
    onSocket('patient:token-completed', load);
  },

  // 5. Live Queue Tracking (real C++ Max Heap position + Socket.IO)
  async 'live-queue'(main) {
    const load = async () => {
      const d = await api.get('/api/patient/live-queue');
      const t = d.activeToken;
      const tr = d.tracking;
      if (!t) {
        main.innerHTML = `<div class="mq-card mq-card-body text-center py-5">
          <i class="bi bi-broadcast display-4 text-body-secondary"></i>
          <h2 class="h5 fw-bold mt-3">You are not currently in a waiting queue</h2>
          <p class="text-body-secondary small mb-3">You can still view the sanitised public waiting-room board.</p>
          <a href="/display.html" class="btn btn-outline-primary btn-sm">Open Public Token Display</a>
        </div>`;
        return;
      }
      main.innerHTML = `<div class="alert alert-info small"><i class="bi bi-info-circle me-2"></i>${esc(tr?.estimateNotice || 'Estimated waiting times are approximate and may change based on clinical urgency.')}</div>
        <div class="row g-3 mb-3">
          <div class="col-md-3"><div class="mq-stat-card"><div><div class="mq-stat-label">Your Token</div><div class="mq-stat-value fs-3 mq-token">${esc(t.tokenLabel)}</div><div class="mq-stat-sub">${esc(t.departmentName)}</div></div></div></div>
          <div class="col-md-3"><div class="mq-stat-card"><div><div class="mq-stat-label">Queue Position</div><div class="mq-stat-value">${tr?.position ?? '—'}</div><div class="mq-stat-sub">From C++ Max Heap</div></div></div></div>
          <div class="col-md-3"><div class="mq-stat-card"><div><div class="mq-stat-label">Patients Ahead</div><div class="mq-stat-value">${tr?.patientsAhead ?? '—'}</div><div class="mq-stat-sub">${tr?.totalWaiting ?? 0} total waiting</div></div></div></div>
          <div class="col-md-3"><div class="mq-stat-card"><div><div class="mq-stat-label">Est. Wait (Approx.)</div><div class="mq-stat-value">${tr?.estimatedWaitMinutes != null ? `${tr.estimatedWaitMinutes}m` : '—'}</div><div class="mq-stat-sub">Subject to change</div></div></div></div>
        </div>
        <div class="mq-card"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-megaphone"></i>Currently Being Served in ${esc(t.departmentName)}</h2><button class="btn btn-sm btn-outline-secondary" id="lq-refresh">Refresh</button></div>
          <div class="mq-card-body">
            ${(tr?.nowServing || []).map((s) => `<div class="d-flex justify-content-between align-items-center border-bottom py-2"><span class="fs-5 mq-token">${esc(s.tokenLabel)}</span><span>${esc(s.room ? `Room ${s.room}` : 'Room pending')} · ${statusBadge(s.status)}</span></div>`).join('') || '<div class="mq-empty">No token is currently being called.</div>'}
          </div>
        </div>`;
      $('#lq-refresh').addEventListener('click', load);
    };
    await load();
    onSocket('patient:token-called', load);
    onSocket('patient:queue-updated', load);
    onSocket('patient:token-completed', load);
    onSocket('queue:updated', load);
  },

  // 6. Find Doctors
  async doctors(main) {
    const [deptRes, docRes] = await Promise.all([api.get('/api/patient/departments'), api.get('/api/patient/doctors')]);
    const depts = deptRes.departments || [];
    const doctors = docRes.doctors || [];
    main.innerHTML = `<div class="mq-card mb-3 mq-card-body"><div class="row g-2">
      <div class="col-md-6"><input id="fd-search" class="form-control form-control-sm" placeholder="Search doctor or specialization…"></div>
      <div class="col-md-4"><select id="fd-dept" class="form-select form-select-sm"><option value="">All departments</option>${depts.map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join('')}</select></div>
    </div></div><div class="row g-3" id="fd-grid"></div>`;
    const render = () => {
      const q = $('#fd-search').value.trim().toLowerCase();
      const dep = $('#fd-dept').value;
      const list = doctors.filter((d) => (!dep || String(d.departmentId) === dep) && (!q || `${d.fullName} ${d.specialization} ${d.departmentName}`.toLowerCase().includes(q)));
      $('#fd-grid').innerHTML = list.map((d) => `<div class="col-md-6 col-xl-4"><div class="mq-card mq-card-body h-100">
        <div class="d-flex justify-content-between align-items-start mb-2"><div><h3 class="h6 fw-bold mb-0">${esc(d.fullName)}</h3><small class="text-body-secondary">${esc(d.specialization)}</small></div><span class="badge ${d.isAvailable ? 'text-bg-success' : 'text-bg-secondary'}">${d.isAvailable ? 'Available' : 'Unavailable'}</span></div>
        <div class="small text-body-secondary mb-2"><i class="bi bi-building me-1"></i>${esc(d.departmentName)} ${d.roomNumber ? `· Room ${esc(d.roomNumber)}` : ''}</div>
        <div class="small text-body-secondary mb-3">${(d.schedules || []).map((s) => `${DAYS[s.dayOfWeek]} ${s.startTime}–${s.endTime}`).join(' · ') || 'Schedule pending'}</div>
        ${d.isAvailable ? `<a href="/patient/book-appointment.html?doctorId=${d.id}" class="btn btn-primary btn-sm">Book Appointment</a>` : ''}
      </div></div>`).join('') || '<div class="col-12"><div class="mq-empty">No matching doctors found.</div></div>';
    };
    render();
    $('#fd-search').addEventListener('input', render);
    $('#fd-dept').addEventListener('change', render);
  },

  // 7. Hospital Departments
  async departments(main) {
    const res = await api.get('/api/patient/departments');
    const depts = res.departments || [];
    main.innerHTML = `<div class="row g-3">${depts.map((d) => `<div class="col-md-6 col-xl-4"><div class="mq-card mq-card-body h-100 mq-dept-card-bar">
      <div class="d-flex justify-content-between align-items-center mb-2"><h2 class="h5 fw-bold mb-0">${esc(d.name)}</h2><span class="badge text-bg-light border">${esc(d.code)}</span></div>
      <p class="small text-body-secondary mb-3">${esc(d.description || 'Outpatient priority care department.')}</p>
      <div class="small text-body-secondary mb-1"><i class="bi bi-geo-alt me-1"></i>${esc(d.location || 'Main Campus')}</div>
      <div class="d-flex justify-content-between small mt-2 pt-2 border-top"><span>${d.availableDoctorCount} doctors available</span><span>${d.waitingCount} waiting</span></div>
    </div></div>`).join('') || '<div class="col-12"><div class="mq-empty">No active departments found.</div></div>'}</div>`;
  },

  // 8. Visit History
  async visits(main) {
    const res = await api.get('/api/patient/visits?limit=25');
    const visits = res.visits || [];
    main.innerHTML = `<div class="mq-card"><div class="table-responsive"><table class="table table-hover mq-table mb-0">
      <thead><tr><th>Visit Code</th><th>Date</th><th>Complaint</th><th>Tokens</th><th>Status</th></tr></thead>
      <tbody>${visits.map((v) => `<tr>
        <td class="mq-token">${esc(v.visitCode)}</td><td>${fmtDate(v.visitDate)}</td><td>${esc(v.chiefComplaint || '—')}</td>
        <td class="small">${(v.queueEntries || []).map((q) => `<div><span class="mq-token">${esc(q.tokenId)}</span> · ${esc(q.departmentName)} (${statusBadge(q.status)})</div>`).join('') || '—'}</td>
        <td>${statusBadge(v.status)}</td>
      </tr>`).join('') || '<tr><td colspan="5" class="mq-empty">No hospital visits recorded yet.</td></tr>'}</tbody>
    </table></div></div>`;
  },

  // 9. My Released Medical Records (is_released = 1 strictly enforced by backend)
  async records(main) {
    const res = await api.get('/api/patient/records?limit=30');
    const records = res.data?.records || res.records || [];
    main.innerHTML = `<div class="alert alert-info small"><i class="bi bi-shield-lock me-2"></i>Only your own medical records released by the hospital are shown here.</div>
      <div class="row g-3">${records.map((r) => `<div class="col-md-6"><div class="mq-card mq-card-body h-100">
        <div class="d-flex justify-content-between align-items-start gap-2 mb-2">
          <div><h3 class="h6 fw-bold mb-0">${esc(r.title)}</h3><small class="text-body-secondary">${esc(r.recordType.replaceAll('_', ' '))} · ${esc(r.visitCode)}</small></div>
          <small class="text-body-secondary">${fmtDate(r.createdAt)}</small>
        </div>
        <p class="small mb-2">${esc(r.content)}</p>
        <div class="small text-body-secondary">${r.doctorName ? `Doctor: ${esc(r.doctorName)}` : ''}${r.bloodPressure ? ` · BP: ${esc(r.bloodPressure)}` : ''}${r.temperatureC != null ? ` · Temp: ${r.temperatureC}°C` : ''}${r.pulseBpm != null ? ` · Pulse: ${r.pulseBpm} bpm` : ''}</div>
      </div></div>`).join('') || '<div class="col-12"><div class="mq-empty">No medical records have been released to your portal yet.</div></div>'}</div>`;
  },

  // 10. Notifications
  async notifications(main, user, refreshNotifs) {
    const load = async () => {
      const res = await api.get('/api/notifications?limit=50');
      const items = res.data?.notifications || [];
      main.innerHTML = `<div class="mq-card">
        <div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-bell"></i>Your Notifications</h2><button class="btn btn-sm btn-outline-primary" id="n-read-all">Mark all as read</button></div>
        <div>${items.map((n) => `<div class="mq-notif-item d-flex justify-content-between align-items-start gap-3${n.isRead ? '' : ' unread'}">
          <div><strong class="d-block">${esc(n.title)}</strong><div>${esc(n.message)}</div><small class="text-body-secondary">${fmtDateTime(n.createdAt)}</small></div>
          ${!n.isRead ? `<button class="btn btn-sm btn-outline-secondary" data-read="${n.id}">Mark read</button>` : '<span class="small text-body-secondary">Read</span>'}
        </div>`).join('') || '<div class="mq-empty">No notifications yet.</div>'}</div>
      </div>`;
      $('#n-read-all').addEventListener('click', async () => {
        try { await api.post('/api/notifications/read-all'); toast('All marked as read.'); refreshNotifs(); load(); } catch (err) { toast(err.message, 'danger'); }
      });
      $$('[data-read]', main).forEach((b) => b.addEventListener('click', async () => {
        try { await api.patch(`/api/notifications/${b.dataset.read}/read`); refreshNotifs(); load(); } catch (err) { toast(err.message, 'danger'); }
      }));
    };
    await load();
  },

  // 11. My Profile
  async profile(main) {
    const { profile } = await api.get('/api/patient/profile');
    main.innerHTML = `<div class="mq-card"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-person-circle"></i>Patient Profile (${esc(profile.patientCode)})</h2></div>
      <div class="mq-card-body">
        <form id="prof-form" class="row g-3">
          <div class="col-md-6"><label class="form-label">Full name</label><input id="pf-name" class="form-control" value="${esc(profile.fullName)}" required></div>
          <div class="col-md-6"><label class="form-label">Email (login)</label><input class="form-control" value="${esc(profile.email || '')}" disabled></div>
          <div class="col-md-4"><label class="form-label">Phone</label><input id="pf-phone" class="form-control" value="${esc(profile.phone || '')}" required></div>
          <div class="col-md-4"><label class="form-label">Date of Birth</label><input class="form-control" value="${esc(profile.dateOfBirth)}" disabled></div>
          <div class="col-md-4"><label class="form-label">Blood Group</label><input class="form-control" value="${esc(profile.bloodGroup)}" disabled></div>
          <div class="col-12"><label class="form-label">Address</label><input id="pf-addr" class="form-control" value="${esc(profile.address || '')}"></div>
          <div class="col-md-6"><label class="form-label">Emergency Contact Name</label><input id="pf-em-n" class="form-control" value="${esc(profile.emergencyContactName || '')}"></div>
          <div class="col-md-6"><label class="form-label">Emergency Contact Phone</label><input id="pf-em-p" class="form-control" value="${esc(profile.emergencyContactPhone || '')}"></div>
          <div class="col-12"><button type="submit" class="btn btn-primary">Save Profile</button></div>
        </form>
      </div></div>`;
    $('#prof-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api.patch('/api/patient/profile', {
          fullName: $('#pf-name').value.trim(),
          phone: $('#pf-phone').value.trim(),
          address: $('#pf-addr').value.trim() || null,
          emergencyContactName: $('#pf-em-n').value.trim() || null,
          emergencyContactPhone: $('#pf-em-p').value.trim() || null,
        });
        toast('Profile updated successfully.');
      } catch (err) { toast(err.message, 'danger'); }
    });
  },

  // 12. Settings
  async settings(main, user) {
    const prefs = user.notificationPrefs || {};
    main.innerHTML = `<div class="row g-3">
      <div class="col-lg-6"><div class="mq-card"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-key"></i>Change Password</h2></div>
        <div class="mq-card-body"><form id="pw-form" class="d-grid gap-3">
          <div><label class="form-label">Current password</label><input type="password" id="pw-cur" class="form-control" required></div>
          <div><label class="form-label">New password</label><input type="password" id="pw-new" class="form-control" minlength="8" required></div>
          <div><label class="form-label">Confirm new password</label><input type="password" id="pw-cfm" class="form-control" minlength="8" required></div>
          <button type="submit" class="btn btn-primary">Update Password</button>
        </form></div></div></div>
      <div class="col-lg-6"><div class="mq-card mb-3"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-bell"></i>Notification Preferences</h2></div>
        <div class="mq-card-body"><form id="pref-form" class="d-grid gap-2">
          <label class="form-check"><input type="checkbox" class="form-check-input" id="pr-appt" ${prefs.appointmentUpdates !== false ? 'checked' : ''}><span class="form-check-label">Appointment confirmations &amp; updates</span></label>
          <label class="form-check"><input type="checkbox" class="form-check-input" id="pr-tok" ${prefs.tokenAlerts !== false ? 'checked' : ''}><span class="form-check-label">Token called &amp; queue alerts</span></label>
          <label class="form-check"><input type="checkbox" class="form-check-input" id="pr-ann" ${prefs.announcements !== false ? 'checked' : ''}><span class="form-check-label">Hospital announcements</span></label>
          <button type="submit" class="btn btn-outline-primary btn-sm mt-2">Save Preferences</button>
        </form></div></div>
        <div class="mq-card mq-card-body d-flex justify-content-between align-items-center">
          <div><strong class="d-block">Sign out</strong><small class="text-body-secondary">End your session securely on this device.</small></div>
          <button type="button" class="btn btn-outline-danger btn-sm" id="st-logout">Logout</button>
        </div></div>
    </div>`;
    $('#pw-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api.post('/api/auth/change-password', { currentPassword: $('#pw-cur').value, newPassword: $('#pw-new').value, confirmPassword: $('#pw-cfm').value });
        toast('Password updated.');
        e.target.reset();
      } catch (err) { toast(err.message, 'danger'); }
    });
    $('#pref-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api.patch('/api/auth/preferences', { appointmentUpdates: $('#pr-appt').checked, tokenAlerts: $('#pr-tok').checked, announcements: $('#pr-ann').checked });
        toast('Preferences saved to database.');
      } catch (err) { toast(err.message, 'danger'); }
    });
    $('#st-logout').addEventListener('click', async () => { await api.logout(); window.location.replace('/login.html'); });
  },
};

const ctx = await mountPortal({ role: 'PATIENT', activePage: page, title, crumbs });
if (ctx) {
  const { user, main, refreshNotifs } = ctx;
  const run = PAGES[page];
  if (run) {
    setLoading(main);
    try { await run(main, user, refreshNotifs); } catch (err) { showError(main, err); }
  }
}

// Administrator Portal — Pages 1–8: Dashboard, Patients, Doctors, Departments,
// Appointments, Check-in & Tokens, Priority Queues, Emergency Queue.
import { api } from './api.js';
import {
  $, $$, esc, DAYS, PRIORITY_COLORS, fmtDate, fmtDateTime, todayYmd,
  prioBadge, statusBadge, toast, confirmDialog, renderPagination, cssVar, onSocket,
} from './portal-shell.js';

export const ADMIN_CORE_PAGES = {
  // 1. Dashboard
  async dashboard(main) {
    const [ov, wl, pr, tr] = await Promise.all([
      api.get('/api/analytics/overview'),
      api.get('/api/analytics/department-workload'),
      api.get('/api/analytics/priority-distribution'),
      api.get('/api/analytics/appointment-trends?days=14'),
    ]);

    main.innerHTML = `
      <div class="row g-3 mb-4">
        <div class="col-6 col-xl-3"><div class="mq-stat-card"><div><div class="mq-stat-label">Total Patients</div><div class="mq-stat-value">${ov.totalPatients}</div><div class="mq-stat-sub">${ov.activeVisits} open visits</div></div><span class="mq-stat-icon is-navy"><i class="bi bi-people"></i></span></div></div>
        <div class="col-6 col-xl-3"><div class="mq-stat-card"><div><div class="mq-stat-label">Available Doctors</div><div class="mq-stat-value">${ov.availableDoctors}</div><div class="mq-stat-sub">${ov.activeDepartments} active depts</div></div><span class="mq-stat-icon"><i class="bi bi-person-badge"></i></span></div></div>
        <div class="col-6 col-xl-3"><div class="mq-stat-card"><div><div class="mq-stat-label">Active Appointments</div><div class="mq-stat-value">${ov.activeAppointments ?? ov.appointmentsToday}</div><div class="mq-stat-sub">${ov.pendingAppointments ?? 0} pending approval</div></div><span class="mq-stat-icon is-navy"><i class="bi bi-calendar2-week"></i></span></div></div>
        <div class="col-6 col-xl-3"><div class="mq-stat-card"><div><div class="mq-stat-label">Waiting Patients</div><div class="mq-stat-value">${ov.waitingNow}</div><div class="mq-stat-sub">${ov.calledNow} called · ${ov.inConsultationNow} in consult</div></div><span class="mq-stat-icon is-warning"><i class="bi bi-list-ol"></i></span></div></div>
        <div class="col-6 col-xl-3"><div class="mq-stat-card"><div><div class="mq-stat-label">Completed Today</div><div class="mq-stat-value">${ov.completedToday}</div><div class="mq-stat-sub">Consultations finished</div></div><span class="mq-stat-icon"><i class="bi bi-check2-circle"></i></span></div></div>
        <div class="col-6 col-xl-3"><div class="mq-stat-card"><div><div class="mq-stat-label">Avg Wait Time</div><div class="mq-stat-value">${ov.avgWaitMinutesToday != null ? `${ov.avgWaitMinutesToday}m` : '—'}</div><div class="mq-stat-sub">Check-in → called</div></div><span class="mq-stat-icon is-navy"><i class="bi bi-stopwatch"></i></span></div></div>
        <div class="col-6 col-xl-3"><div class="mq-stat-card"><div><div class="mq-stat-label">Emergency Queue</div><div class="mq-stat-value">${ov.emergencyActive ?? 0}</div><div class="mq-stat-sub">${ov.criticalWaiting ?? 0} critical waiting</div></div><span class="mq-stat-icon is-danger"><i class="bi bi-exclamation-triangle"></i></span></div></div>
        <div class="col-6 col-xl-3"><div class="mq-stat-card"><div><div class="mq-stat-label">Avg Consult Time</div><div class="mq-stat-value">${ov.avgConsultMinutesToday != null ? `${ov.avgConsultMinutesToday}m` : '—'}</div><div class="mq-stat-sub">Start → complete</div></div><span class="mq-stat-icon"><i class="bi bi-clipboard2-pulse"></i></span></div></div>
      </div>

      <div class="row g-3 mb-3">
        <div class="col-xl-8"><div class="mq-card"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-bar-chart"></i>Department Workload</h2><a href="/admin/analytics.html" class="small">Full analytics</a></div><div class="mq-card-body"><div class="mq-chart-box"><canvas id="c-wl"></canvas></div></div></div></div>
        <div class="col-xl-4"><div class="mq-card"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-pie-chart"></i>Priority Mix</h2></div><div class="mq-card-body"><div class="mq-chart-box"><canvas id="c-pr"></canvas></div></div></div></div>
      </div>

      <div class="row g-3">
        <div class="col-xl-7"><div class="mq-card"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-graph-up"></i>14-Day Appointment Trends</h2></div><div class="mq-card-body"><div class="mq-chart-box"><canvas id="c-tr"></canvas></div></div></div></div>
        <div class="col-xl-5"><div class="mq-card"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-activity"></i>Recent Hospital Activity</h2><a href="/admin/audit-logs.html" class="small">Audit logs</a></div>
          <div class="mq-card-body p-0">${(ov.recentActivity || []).slice(0, 8).map((a) => `<div class="mq-notif-item"><strong class="d-block">${esc(a.action.replaceAll('_', ' '))}</strong><div class="text-body-secondary">${esc(a.description || a.entityType)}</div><small class="text-body-secondary">${esc(a.userName)} · ${fmtDateTime(a.createdAt)}</small></div>`).join('') || '<div class="mq-empty">No recent activity logged.</div>'}</div>
        </div></div>
      </div>`;

    if (window.Chart) {
      window.Chart.defaults.color = cssVar('--mq-muted') || '#64748b';
      window.Chart.defaults.borderColor = cssVar('--mq-border') || '#e2e8f0';
      const depts = wl.departments || [];
      new window.Chart($('#c-wl'), {
        type: 'bar',
        data: {
          labels: depts.map((d) => d.code),
          datasets: [
            { label: 'Waiting', data: depts.map((d) => d.waiting), backgroundColor: '#0d7a71' },
            { label: 'Called', data: depts.map((d) => d.called), backgroundColor: '#ea580c' },
            { label: 'In consult', data: depts.map((d) => d.inConsultation), backgroundColor: '#0b1f3a' },
            { label: 'Completed', data: depts.map((d) => d.completedToday), backgroundColor: '#14b8a6' },
          ],
        },
        options: { responsive: true, maintainAspectRatio: false, scales: { x: { stacked: true }, y: { stacked: true, beginAtZero: true } }, plugins: { legend: { position: 'bottom' } } },
      });
      const levels = pr.levels || [];
      new window.Chart($('#c-pr'), {
        type: 'doughnut',
        data: { labels: levels.map((l) => `${l.name} (P${l.level})`), datasets: [{ data: levels.map((l) => l.entries), backgroundColor: levels.map((l) => PRIORITY_COLORS[l.level] || '#64748b') }] },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } },
      });
      const series = tr.series || [];
      new window.Chart($('#c-tr'), {
        type: 'line',
        data: {
          labels: series.map((s) => s.date.slice(5)),
          datasets: [
            { label: 'Booked', data: series.map((s) => s.booked), borderColor: '#0b1f3a', tension: 0.3 },
            { label: 'Checked in', data: series.map((s) => s.checkedIn), borderColor: '#0d7a71', tension: 0.3 },
            { label: 'Completed', data: series.map((s) => s.completed), borderColor: '#14b8a6', tension: 0.3 },
            { label: 'Cancelled', data: series.map((s) => s.cancelled), borderColor: '#dc2626', tension: 0.3 },
          ],
        },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } },
      });
    }
  },

  // 2. Patient Management
  async patients(main) {
    let search = '';
    let gender = '';
    let page = 1;
    const render = async () => {
      const res = await api.get('/api/patients', { query: { search, gender, page, limit: 15 } });
      const items = res.data?.patients || [];
      main.innerHTML = `<div class="mq-card mb-3"><div class="mq-card-head">
        <div class="d-flex flex-wrap gap-2">
          <input id="pt-q" class="form-control form-control-sm" placeholder="Search name, code, phone…" value="${esc(search)}">
          <select id="pt-g" class="form-select form-select-sm"><option value="">All genders</option><option value="MALE">Male</option><option value="FEMALE">Female</option><option value="OTHER">Other</option></select>
          <button class="btn btn-sm btn-outline-primary" id="pt-find">Search</button>
        </div>
        <button class="btn btn-sm btn-primary" id="pt-add"><i class="bi bi-person-plus me-1"></i>Register Patient</button>
      </div>
      <div class="table-responsive"><table class="table table-hover mq-table mb-0">
        <thead><tr><th>Code</th><th>Name</th><th>DOB / Gender</th><th>Phone</th><th>Blood</th><th class="text-end">Actions</th></tr></thead>
        <tbody>${items.map((p) => `<tr>
          <td class="mq-token">${esc(p.patientCode)}</td><td><strong>${esc(p.fullName)}</strong><div class="small text-body-secondary">${esc(p.email || '')}</div></td>
          <td>${fmtDate(p.dateOfBirth)} · ${esc(p.gender)}</td><td>${esc(p.phone)}</td><td>${esc(p.bloodGroup)}</td>
          <td class="text-end"><button class="btn btn-sm btn-outline-secondary me-1" data-hist="${p.id}">History</button><button class="btn btn-sm btn-outline-primary" data-edit="${p.id}">Edit</button></td>
        </tr>`).join('') || '<tr><td colspan="6" class="mq-empty">No patients found.</td></tr>'}</tbody>
      </table></div><div class="mq-card-body pt-0">${renderPagination(res.meta)}</div></div>
      <div id="pt-modal-host"></div>`;
      $('#pt-g').value = gender;
      $('#pt-find').addEventListener('click', () => { search = $('#pt-q').value.trim(); gender = $('#pt-g').value; page = 1; render(); });
      $$('[data-page]', main).forEach((b) => b.addEventListener('click', () => { page = Number(b.dataset.page); render(); }));
      $('#pt-add').addEventListener('click', () => openPatientForm(null));
      $$('[data-edit]', main).forEach((b) => b.addEventListener('click', () => openPatientForm(items.find((x) => String(x.id) === b.dataset.edit))));
      $$('[data-hist]', main).forEach((b) => b.addEventListener('click', () => openHistory(b.dataset.hist)));
    };

    const openPatientForm = (p) => {
      $('#pt-modal-host').innerHTML = `<div class="modal fade" id="ptm" tabindex="-1"><div class="modal-dialog"><div class="modal-content"><form id="ptf">
        <div class="modal-header"><h5 class="modal-title h6 fw-bold">${p ? `Edit ${esc(p.patientCode)}` : 'Register Patient'}</h5><button type="button" class="btn-close" data-bs-dismiss="modal"></button></div>
        <div class="modal-body row g-2">
          <div class="col-12"><label class="form-label">Full name</label><input id="pf-name" class="form-control" value="${esc(p?.fullName || '')}" required></div>
          <div class="col-6"><label class="form-label">DOB</label><input type="date" id="pf-dob" class="form-control" value="${esc(p?.dateOfBirth || '')}" required></div>
          <div class="col-6"><label class="form-label">Gender</label><select id="pf-gen" class="form-select"><option value="MALE">Male</option><option value="FEMALE">Female</option><option value="OTHER">Other</option></select></div>
          <div class="col-6"><label class="form-label">Phone</label><input id="pf-ph" class="form-control" value="${esc(p?.phone || '')}" required></div>
          <div class="col-6"><label class="form-label">Email</label><input type="email" id="pf-em" class="form-control" value="${esc(p?.email || '')}"></div>
          <div class="col-6"><label class="form-label">Blood Group</label><select id="pf-bg" class="form-select">${['UNKNOWN','A+','A-','B+','B-','AB+','AB-','O+','O-'].map((x) => `<option value="${x}">${x}</option>`).join('')}</select></div>
          <div class="col-6"><label class="form-label">Emergency Contact</label><input id="pf-ec" class="form-control" value="${esc(p?.emergencyContactName || '')}"></div>
          <div class="col-12"><label class="form-label">Address</label><input id="pf-ad" class="form-control" value="${esc(p?.address || '')}"></div>
        </div>
        <div class="modal-footer"><button type="button" class="btn btn-sm btn-outline-secondary" data-bs-dismiss="modal">Cancel</button><button type="submit" class="btn btn-sm btn-primary">Save</button></div>
      </form></div></div></div>`;
      if (p) { $('#pf-gen').value = p.gender; $('#pf-bg').value = p.bloodGroup; }
      const m = new window.bootstrap.Modal($('#ptm'));
      $('#ptf').addEventListener('submit', async (e) => {
        e.preventDefault();
        const body = { fullName: $('#pf-name').value.trim(), dateOfBirth: $('#pf-dob').value, gender: $('#pf-gen').value, phone: $('#pf-ph').value.trim(), email: $('#pf-em').value.trim() || undefined, bloodGroup: $('#pf-bg').value, address: $('#pf-ad').value.trim() || undefined, emergencyContactName: $('#pf-ec').value.trim() || undefined };
        try {
          if (p) await api.patch(`/api/patients/${p.id}`, body);
          else await api.post('/api/patients', body);
          toast(p ? 'Patient updated.' : 'Patient registered.');
          m.hide();
          render();
        } catch (err) { toast(err.message, 'danger'); }
      });
      m.show();
    };

    const openHistory = async (id) => {
      const h = await api.get(`/api/patients/${id}/visits`);
      $('#pt-modal-host').innerHTML = `<div class="modal fade" id="phm" tabindex="-1"><div class="modal-dialog modal-lg"><div class="modal-content">
        <div class="modal-header"><h5 class="modal-title h6 fw-bold">Visit History — ${esc(h.patient.fullName)}</h5><button type="button" class="btn-close" data-bs-dismiss="modal"></button></div>
        <div class="modal-body">${(h.visits || []).map((v) => `<div class="border rounded p-2 mb-2 small"><strong>${esc(v.visitCode)}</strong> (${fmtDate(v.visitDate)}) · ${statusBadge(v.status)}<div>${esc(v.chiefComplaint || 'No complaint noted')}</div>${(v.queueEntries || []).map((q) => `<div class="mt-1"><span class="mq-token">${esc(q.tokenId)}</span> · ${esc(q.departmentName)} · ${prioBadge(q.priorityLevel, q.priorityName)} ${statusBadge(q.status)}</div>`).join('')}</div>`).join('') || '<div class="mq-empty">No visits recorded.</div>'}</div>
      </div></div></div>`;
      new window.bootstrap.Modal($('#phm')).show();
    };

    await render();
  },

  // 3. Doctor Management (database entities only — NO login accounts)
  async doctors(main) {
    const depts = (await api.get('/api/departments')).departments || [];
    const render = async () => {
      const res = await api.get('/api/doctors?limit=100');
      const items = res.data?.doctors || [];
      main.innerHTML = `<div class="alert alert-info small"><i class="bi bi-info-circle me-2"></i>Doctors are managed as hospital database entities without login accounts.</div>
        <div class="mq-card"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-person-badge"></i>Doctors (${items.length})</h2><button class="btn btn-sm btn-primary" id="doc-add"><i class="bi bi-plus-lg me-1"></i>Add Doctor</button></div>
        <div class="table-responsive"><table class="table table-hover mq-table mb-0">
          <thead><tr><th>Name / License</th><th>Department</th><th>Specialization</th><th>Room</th><th>Status</th><th class="text-end">Actions</th></tr></thead>
          <tbody>${items.map((d) => `<tr>
            <td><strong>${esc(d.fullName)}</strong><div class="small text-body-secondary">${esc(d.licenseNumber)}</div></td>
            <td>${esc(d.departmentName)}</td><td>${esc(d.specialization)}</td><td>${esc(d.roomNumber || '—')}</td>
            <td>${d.isActive ? `<span class="badge ${d.isAvailable ? 'text-bg-success' : 'text-bg-warning'}">${d.isAvailable ? 'Available' : 'Unavailable'}</span>` : '<span class="badge text-bg-secondary">Inactive</span>'}</td>
            <td class="text-end"><button class="btn btn-sm btn-outline-secondary me-1" data-sched="${d.id}">Schedule</button><button class="btn btn-sm btn-outline-primary me-1" data-edit="${d.id}">Edit</button><button class="btn btn-sm btn-outline-${d.isActive ? 'danger' : 'success'}" data-tog="${d.id}" data-act="${d.isActive ? '0' : '1'}">${d.isActive ? 'Deactivate' : 'Activate'}</button></td>
          </tr>`).join('') || '<tr><td colspan="6" class="mq-empty">No doctors found.</td></tr>'}</tbody>
        </table></div></div><div id="doc-modal-host"></div>`;
      $('#doc-add').addEventListener('click', () => openDocForm(null));
      $$('[data-edit]', main).forEach((b) => b.addEventListener('click', () => openDocForm(items.find((x) => String(x.id) === b.dataset.edit))));
      $$('[data-sched]', main).forEach((b) => b.addEventListener('click', () => openSchedule(items.find((x) => String(x.id) === b.dataset.sched))));
      $$('[data-tog]', main).forEach((b) => b.addEventListener('click', async () => {
        await api.patch(`/api/doctors/${b.dataset.tog}`, { isActive: b.dataset.act === '1' });
        toast('Doctor status updated.');
        render();
      }));
    };

    const openDocForm = (d) => {
      $('#doc-modal-host').innerHTML = `<div class="modal fade" id="dm" tabindex="-1"><div class="modal-dialog"><div class="modal-content"><form id="df">
        <div class="modal-header"><h5 class="modal-title h6 fw-bold">${d ? 'Edit Doctor' : 'Add Doctor'}</h5><button type="button" class="btn-close" data-bs-dismiss="modal"></button></div>
        <div class="modal-body row g-2">
          <div class="col-12"><label class="form-label">Full name</label><input id="df-n" class="form-control" value="${esc(d?.fullName || '')}" required></div>
          <div class="col-6"><label class="form-label">Department</label><select id="df-d" class="form-select">${depts.filter((x) => x.isActive).map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select></div>
          <div class="col-6"><label class="form-label">Specialization</label><input id="df-s" class="form-control" value="${esc(d?.specialization || '')}" required></div>
          <div class="col-6"><label class="form-label">License number</label><input id="df-l" class="form-control" value="${esc(d?.licenseNumber || '')}" required></div>
          <div class="col-6"><label class="form-label">Room</label><input id="df-r" class="form-control" value="${esc(d?.roomNumber || '')}"></div>
          <div class="col-6"><label class="form-label">Contact email</label><input type="email" id="df-e" class="form-control" value="${esc(d?.email || '')}"></div>
          <div class="col-6"><label class="form-label">Phone</label><input id="df-p" class="form-control" value="${esc(d?.phone || '')}"></div>
          <div class="col-12"><label class="form-check"><input type="checkbox" class="form-check-input" id="df-a" ${d?.isAvailable === false ? '' : 'checked'}><span class="form-check-label">Available for appointments</span></label></div>
        </div>
        <div class="modal-footer"><button type="button" class="btn btn-sm btn-outline-secondary" data-bs-dismiss="modal">Cancel</button><button type="submit" class="btn btn-sm btn-primary">Save</button></div>
      </form></div></div></div>`;
      if (d) $('#df-d').value = d.departmentId;
      const m = new window.bootstrap.Modal($('#dm'));
      $('#df').addEventListener('submit', async (e) => {
        e.preventDefault();
        const body = { fullName: $('#df-n').value.trim(), departmentId: Number($('#df-d').value), specialization: $('#df-s').value.trim(), licenseNumber: $('#df-l').value.trim(), roomNumber: $('#df-r').value.trim() || undefined, email: $('#df-e').value.trim() || undefined, phone: $('#df-p').value.trim() || undefined, isAvailable: $('#df-a').checked };
        try {
          if (d) await api.patch(`/api/doctors/${d.id}`, body);
          else await api.post('/api/doctors', body);
          toast('Doctor saved.');
          m.hide();
          render();
        } catch (err) { toast(err.message, 'danger'); }
      });
      m.show();
    };

    const openSchedule = async (d) => {
      const { schedules } = await api.get(`/api/doctors/${d.id}/schedules`);
      $('#doc-modal-host').innerHTML = `<div class="modal fade" id="sm" tabindex="-1"><div class="modal-dialog"><div class="modal-content">
        <div class="modal-header"><h5 class="modal-title h6 fw-bold">Weekly Schedule — ${esc(d.fullName)}</h5><button type="button" class="btn-close" data-bs-dismiss="modal"></button></div>
        <div class="modal-body small">
          <div class="mb-3">${schedules.map((s) => `<div class="d-flex justify-content-between border-bottom py-1"><span>${DAYS[s.dayOfWeek]}</span><span>${s.startTime}–${s.endTime} (${s.slotMinutes} min)</span></div>`).join('') || '<div class="text-body-secondary">No schedules configured yet.</div>'}</div>
          <form id="sf" class="row g-2">
            <div class="col-4"><label class="form-label">Day</label><select id="sf-day" class="form-select form-select-sm">${[1,2,3,4,5,6,7].map((i) => `<option value="${i}">${DAYS[i]}</option>`).join('')}</select></div>
            <div class="col-3"><label class="form-label">Start</label><input type="time" id="sf-st" class="form-control form-control-sm" value="09:00"></div>
            <div class="col-3"><label class="form-label">End</label><input type="time" id="sf-en" class="form-control form-control-sm" value="17:00"></div>
            <div class="col-2"><label class="form-label">Min</label><input type="number" id="sf-sl" class="form-control form-control-sm" value="15" min="5" max="120"></div>
            <div class="col-12"><button class="btn btn-sm btn-primary w-100">Add / Save Window (Mon–Fri default helper keeps existing)</button></div>
          </form>
        </div>
      </div></div></div>`;
      const m = new window.bootstrap.Modal($('#sm'));
      $('#sf').addEventListener('submit', async (e) => {
        e.preventDefault();
        const next = [...schedules.map((s) => ({ dayOfWeek: s.dayOfWeek, startTime: s.startTime, endTime: s.endTime, slotMinutes: s.slotMinutes, isActive: s.isActive })), { dayOfWeek: Number($('#sf-day').value), startTime: $('#sf-st').value, endTime: $('#sf-en').value, slotMinutes: Number($('#sf-sl').value), isActive: true }];
        try { await api.put(`/api/doctors/${d.id}/schedules`, { schedules: next }); toast('Schedule updated.'); m.hide(); } catch (err) { toast(err.message, 'danger'); }
      });
      m.show();
    };
    await render();
  },

  // 4. Departments
  async departments(main) {
    const render = async () => {
      const { departments } = await api.get('/api/departments');
      main.innerHTML = `<div class="mq-card"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-building"></i>Departments (${departments.length})</h2><button class="btn btn-sm btn-primary" id="dp-add"><i class="bi bi-plus-lg me-1"></i>Add Department</button></div>
        <div class="table-responsive"><table class="table table-hover mq-table mb-0">
          <thead><tr><th>Code</th><th>Name</th><th>Location</th><th>Doctors</th><th>Waiting</th><th>Status</th><th class="text-end">Actions</th></tr></thead>
          <tbody>${departments.map((d) => `<tr>
            <td class="mq-token">${esc(d.code)}</td><td><strong>${esc(d.name)}</strong><div class="small text-body-secondary">${esc(d.description || '')}</div></td>
            <td>${esc(d.location || '—')}</td><td>${d.availableDoctorCount} / ${d.doctorCount}</td><td>${d.waitingCount}</td>
            <td>${d.isActive ? '<span class="badge text-bg-success">Active</span>' : '<span class="badge text-bg-secondary">Inactive</span>'}</td>
            <td class="text-end"><button class="btn btn-sm btn-outline-${d.isActive ? 'danger' : 'success'}" data-tog="${d.id}" data-act="${d.isActive ? '0' : '1'}">${d.isActive ? 'Deactivate' : 'Activate'}</button></td>
          </tr>`).join('')}</tbody>
        </table></div></div><div id="dp-modal-host"></div>`;
      $('#dp-add').addEventListener('click', () => {
        $('#dp-modal-host').innerHTML = `<div class="modal fade" id="dpm" tabindex="-1"><div class="modal-dialog"><div class="modal-content"><form id="dpf">
          <div class="modal-header"><h5 class="modal-title h6 fw-bold">Create Department</h5><button type="button" class="btn-close" data-bs-dismiss="modal"></button></div>
          <div class="modal-body row g-2">
            <div class="col-4"><label class="form-label">Code</label><input id="dp-c" class="form-control" maxlength="8" placeholder="NEUR" required></div>
            <div class="col-8"><label class="form-label">Name</label><input id="dp-n" class="form-control" required></div>
            <div class="col-12"><label class="form-label">Location</label><input id="dp-l" class="form-control"></div>
            <div class="col-12"><label class="form-label">Description</label><textarea id="dp-d" class="form-control" rows="2"></textarea></div>
          </div>
          <div class="modal-footer"><button type="submit" class="btn btn-sm btn-primary">Create</button></div>
        </form></div></div></div>`;
        const m = new window.bootstrap.Modal($('#dpm'));
        $('#dpf').addEventListener('submit', async (e) => {
          e.preventDefault();
          try { await api.post('/api/departments', { code: $('#dp-c').value.trim().toUpperCase(), name: $('#dp-n').value.trim(), location: $('#dp-l').value.trim() || undefined, description: $('#dp-d').value.trim() || undefined }); toast('Department created.'); m.hide(); render(); } catch (err) { toast(err.message, 'danger'); }
        });
        m.show();
      });
      $$('[data-tog]', main).forEach((b) => b.addEventListener('click', async () => {
        try { await api.patch(`/api/departments/${b.dataset.tog}`, { isActive: b.dataset.act === '1' }); toast('Department updated.'); render(); } catch (err) { toast(err.message, 'danger'); }
      }));
    };
    await render();
  },

  // 5. Appointments Management (including PENDING approval!)
  async appointments(main) {
    let status = '';
    const render = async () => {
      const res = await api.get('/api/appointments', { query: { status, limit: 50 } });
      const items = res.data?.appointments || [];
      main.innerHTML = `<div class="mq-card"><div class="mq-card-head">
        <select id="ap-f" class="form-select form-select-sm w-auto"><option value="">All statuses</option><option value="PENDING">Pending Approval</option><option value="BOOKED">Booked</option><option value="CHECKED_IN">Checked In</option><option value="COMPLETED">Completed</option><option value="CANCELLED">Cancelled</option><option value="NO_SHOW">No-Show</option></select>
        <button class="btn btn-sm btn-outline-secondary" id="ap-ref">Refresh</button>
      </div><div class="table-responsive"><table class="table table-hover mq-table mb-0">
        <thead><tr><th>Code</th><th>Patient</th><th>Doctor / Dept</th><th>Date &amp; Time</th><th>Status</th><th class="text-end">Actions</th></tr></thead>
        <tbody>${items.map((a) => `<tr>
          <td class="mq-token">${esc(a.appointmentCode)}</td>
          <td>${esc(a.patientName)}<div class="small text-body-secondary">${esc(a.patientCode)}</div></td>
          <td>${esc(a.doctorName)}<div class="small text-body-secondary">${esc(a.departmentName)}</div></td>
          <td>${fmtDate(a.date)} · ${esc(a.time)}</td><td>${statusBadge(a.status)}</td>
          <td class="text-end text-nowrap">
            ${a.status === 'PENDING' ? `<button class="btn btn-sm btn-success me-1" data-approve="${a.id}">Approve</button>` : ''}
            ${a.status === 'BOOKED' ? `<button class="btn btn-sm btn-primary me-1" data-checkin="${a.id}">Check In</button>` : ''}
            ${['PENDING', 'BOOKED'].includes(a.status) ? `<button class="btn btn-sm btn-outline-danger" data-cancel="${a.id}">Cancel</button>` : ''}
          </td>
        </tr>`).join('') || '<tr><td colspan="6" class="mq-empty">No appointments found.</td></tr>'}</tbody>
      </table></div></div>`;
      $('#ap-f').value = status;
      $('#ap-f').addEventListener('change', (e) => { status = e.target.value; render(); });
      $('#ap-ref').addEventListener('click', render);
      $$('[data-approve]', main).forEach((b) => b.addEventListener('click', async () => { await api.post(`/api/appointments/${b.dataset.approve}/approve`); toast('Appointment approved.'); render(); }));
      $$('[data-checkin]', main).forEach((b) => b.addEventListener('click', async () => {
        try { const r = await api.post(`/api/appointments/${b.dataset.checkin}/check-in`, {}); toast(`Checked in! Token ${r.queue?.entry?.tokenId || ''}`); render(); } catch (err) { toast(err.message, 'danger'); }
      }));
      $$('[data-cancel]', main).forEach((b) => b.addEventListener('click', async () => {
        if (!(await confirmDialog({ title: 'Cancel appointment', message: 'Cancel this appointment?', confirmLabel: 'Cancel', danger: true }))) return;
        await api.post(`/api/appointments/${b.dataset.cancel}/cancel`, { reason: 'Cancelled by administrator' }); toast('Cancelled.'); render();
      }));
    };
    await render();
  },

  // 6. Patient Check-in & Token Generation
  async 'check-in'(main) {
    const [ptRes, dpRes] = await Promise.all([api.get('/api/patients?limit=100'), api.get('/api/departments')]);
    const patients = ptRes.data?.patients || [];
    const depts = (dpRes.departments || []).filter((d) => d.isActive);
    main.innerHTML = `<div class="row g-3"><div class="col-lg-6"><div class="mq-card"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-qr-code-scan"></i>Walk-in Check-in &amp; Token Generation</h2></div>
      <div class="mq-card-body"><form id="ci-form" class="d-grid gap-3">
        <div><label class="form-label">Patient <span class="text-danger">*</span></label><select id="ci-pt" class="form-select" required><option value="">Select patient…</option>${patients.map((p) => `<option value="${p.id}">${esc(p.patientCode)} — ${esc(p.fullName)} (${esc(p.phone)})</option>`).join('')}</select></div>
        <div><label class="form-label">Department <span class="text-danger">*</span></label><select id="ci-dp" class="form-select" required><option value="">Select department…</option>${depts.map((d) => `<option value="${d.id}">${esc(d.name)} (${esc(d.code)}) — ${d.waitingCount} waiting</option>`).join('')}</select></div>
        <div><label class="form-label">Chief Complaint</label><textarea id="ci-cc" class="form-control" rows="2" placeholder="Optional visit reason (starts at Routine P1)"></textarea></div>
        <button type="submit" class="btn btn-primary">Generate Token &amp; Enqueue (C++ Heap)</button>
      </form></div></div></div>
      <div class="col-lg-6"><div id="ci-result" class="mq-card mq-card-body text-center py-5 text-body-secondary">Issued tokens appear here with persistent arrival sequence numbers.</div></div></div>`;
    $('#ci-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await api.post('/api/queue/check-in', { patientId: Number($('#ci-pt').value), departmentId: Number($('#ci-dp').value), chiefComplaint: $('#ci-cc').value.trim() || undefined });
        const en = res.entry;
        $('#ci-result').innerHTML = `<div class="text-success small fw-bold text-uppercase">Token Generated</div><div class="mq-big-token my-2">${esc(en.tokenId)}</div><div class="mb-2">${prioBadge(en.priorityLevel, en.priorityName)} ${statusBadge(en.status)}</div><div class="small text-body-secondary">Arrival Sequence: <strong>#${en.arrivalSequence}</strong> · ${esc(en.departmentName)}</div><a href="/admin/queue.html?dept=${en.departmentId}" class="btn btn-outline-primary btn-sm mt-3">Open Department Queue</a>`;
        toast(`Token ${en.tokenId} added to C++ Max Heap.`);
      } catch (err) { toast(err.message, 'danger'); }
    });
  },

  // 7. Priority Queue Management (Real C++ Max Heap!)
  async queue(main) {
    const depts = ((await api.get('/api/departments')).departments || []).filter((d) => d.isActive);
    const docs = ((await api.get('/api/doctors?limit=100')).data?.doctors || []).filter((d) => d.isActive);
    let deptId = Number(new URLSearchParams(window.location.search).get('dept')) || depts[0]?.id;
    const render = async () => {
      if (!deptId) { main.innerHTML = '<div class="mq-empty">Create an active department first.</div>'; return; }
      const v = await api.get(`/api/queue/${deptId}`);
      const deptDocs = docs.filter((d) => d.departmentId === deptId);
      main.innerHTML = `<div class="mq-card mb-3 mq-card-body d-flex flex-wrap align-items-center justify-content-between gap-2">
        <div class="d-flex flex-wrap gap-2 align-items-center">
          <select id="q-dept" class="form-select form-select-sm w-auto">${depts.map((d) => `<option value="${d.id}" ${d.id === deptId ? 'selected' : ''}>${esc(d.name)} (${esc(d.code)})</option>`).join('')}</select>
          <span class="badge text-bg-light border">Heap size: ${v.heap.size} · Valid: ${v.heap.valid ? 'Yes' : 'No'}</span>
        </div>
        <div class="d-flex gap-2">
          <select id="q-doc" class="form-select form-select-sm w-auto"><option value="">Assign doctor (optional)</option>${deptDocs.map((d) => `<option value="${d.id}">${esc(d.fullName)}</option>`).join('')}</select>
          <button class="btn btn-sm btn-primary" id="q-call"><i class="bi bi-megaphone me-1"></i>Call Next (C++ ExtractMax)</button>
        </div>
      </div>
      <div class="row g-3">
        <div class="col-lg-8"><div class="mq-card"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-list-ol"></i>Waiting Queue — Real C++ Service Order (${v.waiting.length})</h2></div>
          <div class="table-responsive"><table class="table table-hover mq-table mb-0">
            <thead><tr><th>#</th><th>Token</th><th>Patient</th><th>Priority</th><th>Seq</th><th class="text-end">Actions</th></tr></thead>
            <tbody>${v.waiting.map((w) => `<tr>
              <td class="fw-bold">${w.position}</td><td class="mq-token">${esc(w.tokenId)}</td>
              <td>${esc(w.patientName)}<div class="small text-body-secondary">${esc(w.patientCode)}</div></td>
              <td>${prioBadge(w.priorityLevel, w.priorityName)}</td><td class="mq-tabular">#${w.arrivalSequence}</td>
              <td class="text-end text-nowrap">
                <button class="btn btn-sm btn-outline-warning me-1" data-prio="${w.id}">Priority</button>
                <button class="btn btn-sm btn-outline-secondary me-1" data-xfer="${w.id}">Transfer</button>
                <button class="btn btn-sm btn-outline-danger" data-canc="${w.id}">Cancel</button>
              </td>
            </tr>`).join('') || '<tr><td colspan="6" class="mq-empty">No patients waiting in this department heap.</td></tr>'}</tbody>
          </table></div></div></div>
        <div class="col-lg-4"><div class="mq-card"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-person-check"></i>Called &amp; In Consultation</h2></div>
          <div class="mq-card-body">${[...v.called, ...v.inConsultation].map((c) => `<div class="border rounded p-2 mb-2 small">
            <div class="d-flex justify-content-between"><strong class="mq-token">${esc(c.tokenId)}</strong>${statusBadge(c.status)}</div>
            <div>${esc(c.patientName)} · ${prioBadge(c.priorityLevel, c.priorityName)}</div>
            <div class="d-flex gap-1 mt-2">
              ${c.status === 'CALLED' ? `<button class="btn btn-sm btn-outline-primary" data-start="${c.id}">Start</button><button class="btn btn-sm btn-outline-secondary" data-req="${c.id}">Requeue</button>` : ''}
              <button class="btn btn-sm btn-success" data-comp="${c.id}">Complete</button>
            </div>
          </div>`).join('') || '<div class="mq-empty">No active calls.</div>'}</div></div></div>
      </div><div id="q-modal-host"></div>`;
      $('#q-dept').addEventListener('change', (e) => { deptId = Number(e.target.value); render(); });
      $('#q-call').addEventListener('click', async () => {
        try { const r = await api.post(`/api/queue/${deptId}/call-next`, { doctorId: $('#q-doc').value ? Number($('#q-doc').value) : null }); toast(`Called ${r.entry.tokenId}`); render(); } catch (err) { toast(err.message, 'danger'); }
      });
      $$('[data-start]', main).forEach((b) => b.addEventListener('click', async () => { await api.post(`/api/queue/entries/${b.dataset.start}/start-consultation`); toast('Consultation started.'); render(); }));
      $$('[data-req]', main).forEach((b) => b.addEventListener('click', async () => { await api.post(`/api/queue/entries/${b.dataset.req}/requeue`); toast('Returned to C++ waiting queue.'); render(); }));
      $$('[data-comp]', main).forEach((b) => b.addEventListener('click', async () => { await api.post(`/api/queue/entries/${b.dataset.comp}/complete`, {}); toast('Consultation completed.'); render(); }));
      $$('[data-canc]', main).forEach((b) => b.addEventListener('click', async () => {
        if (!(await confirmDialog({ title: 'Cancel token', message: 'Remove this patient from the waiting heap?', confirmLabel: 'Cancel Token', danger: true }))) return;
        await api.post(`/api/queue/entries/${b.dataset.canc}/cancel`, { reason: 'Cancelled by administrator' }); toast('Entry cancelled.'); render();
      }));
      $$('[data-prio]', main).forEach((b) => b.addEventListener('click', () => {
        $('#q-modal-host').innerHTML = `<div class="modal fade" id="pm" tabindex="-1"><div class="modal-dialog"><div class="modal-content"><form id="pf">
          <div class="modal-header"><h5 class="modal-title h6 fw-bold">Update Priority (Requires Clinical Authorization or Demo Label)</h5><button type="button" class="btn-close" data-bs-dismiss="modal"></button></div>
          <div class="modal-body d-grid gap-2">
            <select id="pm-lv" class="form-select">${[5,4,3,2,1].map((l) => `<option value="${l}">P${l} — ${['','Routine','Low','Moderate','High','Critical'][l]}</option>`).join('')}</select>
            <input id="pm-auth" class="form-control" placeholder="Authorizing clinician name / ID">
            <label class="form-check small"><input type="checkbox" class="form-check-input" id="pm-demo"><span class="form-check-label">Explicitly labelled fictional academic demo scenario</span></label>
            <textarea id="pm-rs" class="form-control" rows="2" placeholder="Documented reason (min 5 chars)" required></textarea>
          </div>
          <div class="modal-footer"><button type="submit" class="btn btn-sm btn-warning">Update Priority</button></div>
        </form></div></div></div>`;
        const m = new window.bootstrap.Modal($('#pm'));
        $('#pf').addEventListener('submit', async (e) => {
          e.preventDefault();
          try { await api.patch(`/api/queue/entries/${b.dataset.prio}/priority`, { priorityLevel: Number($('#pm-lv').value), clinicalAuthorizer: $('#pm-auth').value.trim() || undefined, isDemoScenario: $('#pm-demo').checked, reason: $('#pm-rs').value.trim() }); toast('Priority updated in C++ heap.'); m.hide(); render(); } catch (err) { toast(err.message, 'danger'); }
        });
        m.show();
      }));
      $$('[data-xfer]', main).forEach((b) => b.addEventListener('click', () => {
        const others = depts.filter((d) => d.id !== deptId);
        $('#q-modal-host').innerHTML = `<div class="modal fade" id="xm" tabindex="-1"><div class="modal-dialog"><div class="modal-content"><form id="xf">
          <div class="modal-header"><h5 class="modal-title h6 fw-bold">Transfer Department</h5><button type="button" class="btn-close" data-bs-dismiss="modal"></button></div>
          <div class="modal-body d-grid gap-2">
            <select id="xm-dp" class="form-select">${others.map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join('')}</select>
            <textarea id="xm-rs" class="form-control" rows="2" placeholder="Transfer reason (min 5 chars)" required></textarea>
          </div>
          <div class="modal-footer"><button type="submit" class="btn btn-sm btn-primary">Transfer</button></div>
        </form></div></div></div>`;
        const m = new window.bootstrap.Modal($('#xm'));
        $('#xf').addEventListener('submit', async (e) => {
          e.preventDefault();
          try { await api.post(`/api/queue/entries/${b.dataset.xfer}/transfer`, { toDepartmentId: Number($('#xm-dp').value), reason: $('#xm-rs').value.trim() }); toast('Patient transferred.'); m.hide(); render(); } catch (err) { toast(err.message, 'danger'); }
        });
        m.show();
      }));
    };
    await render();
    onSocket('queue:updated', (p) => { if (p?.departmentId === deptId) render(); });
  },

  // 8. Emergency Queue
  async emergency(main) {
    const { entries } = await api.get('/api/queue/emergency');
    main.innerHTML = `<div class="alert alert-warning small"><i class="bi bi-exclamation-triangle me-2"></i><strong>Academic Demonstration Notice:</strong> Administrators do not independently assign clinical urgency. Priority escalations require documented clinical authorization or must be labelled as fictional demo scenarios.</div>
      <div class="mq-card mq-emergency-card-bar"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-exclamation-triangle text-danger"></i>Critical &amp; High Priority Active Entries (${entries.length})</h2><a href="/admin/queue.html" class="btn btn-sm btn-primary">Open Priority Queues</a></div>
      <div class="table-responsive"><table class="table table-hover mq-table mb-0">
        <thead><tr><th>Token</th><th>Department</th><th>Patient</th><th>Priority</th><th>Status</th><th>Reason</th></tr></thead>
        <tbody>${entries.map((e) => `<tr><td class="mq-token">${esc(e.tokenId)}</td><td>${esc(e.departmentName)}</td><td>${esc(e.patientName)}</td><td>${prioBadge(e.priorityLevel, e.priorityName)}</td><td>${statusBadge(e.status)}</td><td class="small">${esc(e.priorityReason || '—')}</td></tr>`).join('') || '<tr><td colspan="6" class="mq-empty">No critical or high-priority entries are active right now.</td></tr>'}</tbody>
      </table></div></div>`;
  },
};

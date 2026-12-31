// Public homepage — loads live hospital info, departments, and available doctors from MySQL APIs.
const esc = (v) => String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#039;');
const DAYS = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

document.getElementById('footer-year').textContent = String(new Date().getFullYear());

// Theme toggle (light/dark, sessionStorage only)
const themeBtn = document.getElementById('home-theme-toggle');
function syncThemeIcon() {
  const dark = document.documentElement.getAttribute('data-bs-theme') === 'dark';
  if (themeBtn) themeBtn.querySelector('i').className = dark ? 'bi bi-sun' : 'bi bi-moon-stars';
}
syncThemeIcon();
if (themeBtn) {
  themeBtn.addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-bs-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-bs-theme', next);
    try { window.sessionStorage.setItem('mq-theme', next); } catch { /* ignore */ }
    syncThemeIcon();
  });
}

let allDoctors = [];

function renderDoctors(filterDeptId = '') {
  const container = document.getElementById('home-doctors');
  if (!container) return;
  const list = filterDeptId
    ? allDoctors.filter((d) => String(d.departmentId) === String(filterDeptId))
    : allDoctors;
  if (list.length === 0) {
    container.innerHTML = '<div class="col-12"><div class="mq-empty">No doctors are listed for this filter yet.</div></div>';
    return;
  }
  container.innerHTML = list.slice(0, 12).map((d) => {
    const sched = (d.schedules || []).slice(0, 2).map((s) => `${DAYS[s.dayOfWeek]} ${s.startTime}–${s.endTime}`).join(' · ');
    return `<div class="col-md-6 col-lg-4">
      <article class="mq-card mq-card-body h-100">
        <div class="d-flex justify-content-between align-items-start gap-2 mb-2">
          <div>
            <h3 class="h6 fw-bold mb-0">${esc(d.fullName)}</h3>
            <div class="small text-body-secondary">${esc(d.specialization)}</div>
          </div>
          <span class="badge ${d.isAvailable ? 'text-bg-success' : 'text-bg-secondary'}">${d.isAvailable ? 'Available' : 'Unavailable'}</span>
        </div>
        <div class="small text-body-secondary mb-2">
          <i class="bi bi-hospital me-1" aria-hidden="true"></i>${esc(d.departmentName)}
          ${d.roomNumber ? ` · Room ${esc(d.roomNumber)}` : ''}
        </div>
        ${sched ? `<div class="small text-body-secondary mb-3"><i class="bi bi-clock me-1" aria-hidden="true"></i>${esc(sched)}</div>` : ''}
        <a href="/register.html" class="btn btn-outline-primary btn-sm">Request Appointment</a>
      </article>
    </div>`;
  }).join('');
}

async function loadPublicData() {
  try {
    const [infoRes, deptRes, docRes, engRes] = await Promise.allSettled([
      fetch('/api/public/info', { cache: 'no-store' }).then((r) => r.json()),
      fetch('/api/public/departments', { cache: 'no-store' }).then((r) => r.json()),
      fetch('/api/public/doctors', { cache: 'no-store' }).then((r) => r.json()),
      fetch('/api/health/engine', { cache: 'no-store' }).then((r) => r.json()),
    ]);

    if (infoRes.status === 'fulfilled' && infoRes.value?.success) {
      const info = infoRes.value.data;
      const set = (id, val) => { const el = document.getElementById(id); if (el && val) el.textContent = val; };
      set('nav-hospital-name', info.hospitalName);
      set('footer-hospital-name', info.hospitalName);
      set('hero-tagline', info.hospitalTagline);
      set('emergency-phone-inline', info.emergencyPhone);
      set('contact-emergency', info.emergencyPhone);
      set('contact-phone', info.hospitalPhone);
      set('contact-email', info.hospitalEmail);
      set('contact-address', info.hospitalAddress);
      set('contact-hours', info.hospitalHours);
    }

    if (engRes.status === 'fulfilled' && engRes.value?.data?.state === 'ready') {
      const el = document.getElementById('hero-engine-label');
      if (el) el.textContent = 'Live C++17 Priority Queue Engine • Online';
    }

    if (deptRes.status === 'fulfilled' && deptRes.value?.success) {
      const depts = deptRes.value.data.departments || [];
      document.getElementById('stat-departments').textContent = String(depts.length);
      const wrap = document.getElementById('home-departments');
      const filter = document.getElementById('home-dept-filter');
      if (filter) {
        filter.innerHTML = '<option value="">All departments</option>' + depts.map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join('');
        filter.addEventListener('change', () => renderDoctors(filter.value));
      }
      if (depts.length === 0) {
        wrap.innerHTML = '<div class="col-12"><div class="mq-empty">No active departments are published yet.</div></div>';
      } else {
        wrap.innerHTML = depts.map((d) => `<div class="col-md-6 col-lg-4">
          <div class="mq-card mq-card-body h-100 mq-dept-card-bar">
            <div class="d-flex justify-content-between align-items-center mb-2">
              <h3 class="h6 fw-bold mb-0">${esc(d.name)}</h3>
              <span class="badge text-bg-light border">${esc(d.code)}</span>
            </div>
            <p class="small text-body-secondary mb-3">${esc(d.description || 'Specialized outpatient department with live priority queue tracking.')}</p>
            <div class="d-flex justify-content-between small text-body-secondary">
              <span><i class="bi bi-person-badge me-1" aria-hidden="true"></i>${d.availableDoctorCount} available doctor${d.availableDoctorCount === 1 ? '' : 's'}</span>
              <span><i class="bi bi-people me-1" aria-hidden="true"></i>${d.waitingCount} waiting</span>
            </div>
          </div>
        </div>`).join('');
      }
    } else {
      document.getElementById('home-departments').innerHTML = '<div class="col-12"><div class="mq-empty">Department list is temporarily unavailable.</div></div>';
    }

    if (docRes.status === 'fulfilled' && docRes.value?.success) {
      allDoctors = docRes.value.data.doctors || [];
      const availCount = allDoctors.filter((d) => d.isAvailable).length;
      document.getElementById('stat-doctors').textContent = String(availCount);
      renderDoctors();
    } else {
      document.getElementById('home-doctors').innerHTML = '<div class="col-12"><div class="mq-empty">Doctor directory is temporarily unavailable.</div></div>';
    }
  } catch {
    /* keep static fallback visible */
  }
}

loadPublicData();

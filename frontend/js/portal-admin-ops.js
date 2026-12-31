// Administrator Portal — Pages 9–16: Consultations, Medical Records,
// Live Token Display, DSA Visualizer (real C++ Max Heap + isolated demo lab),
// Analytics & Reports (Chart.js + CSV exports), Notifications, Audit Logs,
// Profile & Settings (including ADMIN/PATIENT account management).
import { api, downloadCsv } from './api.js';
import {
  $, $$, esc, PRIORITY_COLORS, fmtDate, fmtDateTime, todayYmd,
  prioBadge, statusBadge, toast, confirmDialog, renderPagination, cssVar, onSocket,
} from './portal-shell.js';

const RECORD_TYPES = ['CONSULTATION_NOTE', 'DIAGNOSIS', 'PRESCRIPTION', 'LAB_RESULT', 'VITALS'];

function renderHeapSvg(root, nodes = []) {
  if (!root || !nodes.length) {
    return '<div class="mq-empty py-5"><i class="bi bi-diagram-3 display-6 d-block mb-2 text-body-secondary"></i>The C++ Max Heap is currently empty (size = 0).</div>';
  }
  const count = nodes.length;
  const maxDepth = Math.floor(Math.log2(count));
  const width = Math.max(680, Math.pow(2, maxDepth) * 112);
  const height = Math.max(250, (maxDepth + 1) * 92 + 46);
  const pos = new Map();

  const layout = (idx, depth, xMin, xMax) => {
    if (idx === null || idx === undefined || idx >= count) return;
    const x = (xMin + xMax) / 2;
    const y = 44 + depth * 88;
    pos.set(idx, { x, y, node: nodes[idx] });
    const left = 2 * idx + 1;
    const right = 2 * idx + 2;
    if (left < count) layout(left, depth + 1, xMin, x);
    if (right < count) layout(right, depth + 1, x, xMax);
  };
  layout(0, 0, 20, width - 20);

  const edges = [];
  const circles = [];
  for (const [idx, p] of pos.entries()) {
    const left = 2 * idx + 1;
    const right = 2 * idx + 2;
    if (pos.has(left)) {
      const c = pos.get(left);
      edges.push(`<line x1="${p.x}" y1="${p.y}" x2="${c.x}" y2="${c.y}" stroke="#94a3b8" stroke-width="2" />`);
    }
    if (pos.has(right)) {
      const c = pos.get(right);
      edges.push(`<line x1="${p.x}" y1="${p.y}" x2="${c.x}" y2="${c.y}" stroke="#94a3b8" stroke-width="2" />`);
    }
    const n = p.node;
    const fill = PRIORITY_COLORS[Number(n.priorityLevel)] || '#0d7a71';
    const tokLabel = n.queueEntryId || `T-${n.tokenNumber}`;
    circles.push(`<g>
      <circle cx="${p.x}" cy="${p.y}" r="28" fill="#0b1f3a" stroke="${fill}" stroke-width="4" />
      <text x="${p.x}" y="${p.y - 4}" text-anchor="middle" fill="#ffffff" class="mq-svg-node-text">P${esc(n.priorityLevel)} · #${esc(n.arrivalSequence)}</text>
      <text x="${p.x}" y="${p.y + 11}" text-anchor="middle" fill="#cbd5e1" class="mq-svg-sub-text">${esc(String(tokLabel).slice(-8))}</text>
      <text x="${p.x}" y="${p.y + 42}" text-anchor="middle" fill="#64748b" class="mq-svg-sub-text">[${idx}] T${esc(n.tokenNumber)}</text>
    </g>`);
  }
  return `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="C++ Max Heap binary tree">${edges.join('')}${circles.join('')}</svg>`;
}

function renderTraceSteps(trace) {
  if (!trace || !Array.isArray(trace.steps) || trace.steps.length === 0) {
    return '<div class="small text-body-secondary">No heapify/swap steps recorded for this operation.</div>';
  }
  return `<div class="mq-trace-list">${trace.steps.map((s, i) => {
    const cls = s.action === 'swap' ? 'is-swap' : s.action === 'compare' ? 'is-compare' : '';
    const detail = s.description || `${s.action}${s.i != null ? ` idx ${s.i}` : ''}${s.j != null ? ` ↔ ${s.j}` : ''}${s.left != null ? ` (${s.left}, ${s.right})` : ''}`;
    return `<div class="mq-trace-item ${cls}"><strong class="text-uppercase me-1">${i + 1}. ${esc(s.action)}</strong><span>${esc(detail)}</span></div>`;
  }).join('')}${trace.truncated ? '<div class="small text-warning mt-1">Trace truncated for display.</div>' : ''}</div>`;
}

export const ADMIN_OPS_PAGES = {
  // 9. Consultation Management
  async consultations(main) {
    const deptRes = await api.get('/api/departments');
    const depts = deptRes.departments || [];
    let status = '';
    let departmentId = '';
    let date = '';
    let page = 1;

    const render = async () => {
      const res = await api.get('/api/queue/consultations', { query: { status, departmentId, date, page, limit: 20 } });
      const items = res.data?.consultations || [];
      main.innerHTML = `<div class="mq-card">
        <div class="mq-card-head">
          <div class="d-flex flex-wrap gap-2">
            <select id="cs-st" class="form-select form-select-sm w-auto">
              <option value="">All active/completed</option>
              <option value="CALLED">Called</option>
              <option value="IN_CONSULTATION">In Consultation</option>
              <option value="COMPLETED">Completed</option>
            </select>
            <select id="cs-dp" class="form-select form-select-sm w-auto">
              <option value="">All departments</option>
              ${depts.map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join('')}
            </select>
            <input type="date" id="cs-dt" class="form-control form-control-sm w-auto" value="${esc(date)}">
            <button type="button" class="btn btn-sm btn-outline-primary" id="cs-go">Filter</button>
          </div>
          <a href="/admin/queue.html" class="btn btn-sm btn-outline-secondary">Open Queues</a>
        </div>
        <div class="table-responsive"><table class="table table-hover mq-table mb-0">
          <thead><tr><th>Token</th><th>Patient</th><th>Department</th><th>Doctor / Room</th><th>Called</th><th>Started</th><th>Completed</th><th>Wait</th><th>Status</th><th class="text-end">Actions</th></tr></thead>
          <tbody>${items.map((c) => `<tr>
            <td class="mq-token">${esc(c.tokenId)}</td>
            <td><strong>${esc(c.patientName)}</strong><div class="small text-body-secondary">${esc(c.patientCode)}</div></td>
            <td>${esc(c.departmentName)}</td>
            <td>${esc(c.assignedDoctorName || 'Unassigned')}<div class="small text-body-secondary">${esc(c.assignedDoctorRoom || '')}</div></td>
            <td class="small">${fmtDateTime(c.calledTime)}</td>
            <td class="small">${fmtDateTime(c.consultationStartTime)}</td>
            <td class="small">${fmtDateTime(c.completionTime)}</td>
            <td class="mq-tabular">${c.waitMinutes != null ? `${c.waitMinutes}m` : '—'}</td>
            <td>${statusBadge(c.status)}</td>
            <td class="text-end text-nowrap">
              ${c.status === 'CALLED' ? `<button class="btn btn-sm btn-outline-primary me-1" data-start="${c.id}">Start</button>` : ''}
              ${['CALLED', 'IN_CONSULTATION'].includes(c.status) ? `<button class="btn btn-sm btn-success" data-comp="${c.id}">Complete</button>` : '—'}
            </td>
          </tr>`).join('') || '<tr><td colspan="10" class="mq-empty">No consultations match the current filter.</td></tr>'}</tbody>
        </table></div>
        <div class="mq-card-body pt-0">${renderPagination(res.meta)}</div>
      </div>`;

      $('#cs-st').value = status;
      $('#cs-dp').value = departmentId;
      $('#cs-go').addEventListener('click', () => {
        status = $('#cs-st').value;
        departmentId = $('#cs-dp').value;
        date = $('#cs-dt').value;
        page = 1;
        render();
      });
      $$('[data-page]', main).forEach((b) => b.addEventListener('click', () => { page = Number(b.dataset.page); render(); }));
      $$('[data-start]', main).forEach((b) => b.addEventListener('click', async () => {
        try { await api.post(`/api/queue/entries/${b.dataset.start}/start-consultation`); toast('Consultation started.'); render(); } catch (err) { toast(err.message, 'danger'); }
      }));
      $$('[data-comp]', main).forEach((b) => b.addEventListener('click', async () => {
        try { await api.post(`/api/queue/entries/${b.dataset.comp}/complete`, {}); toast('Consultation completed.'); render(); } catch (err) { toast(err.message, 'danger'); }
      }));
    };
    await render();
    onSocket('queue:called', render);
    onSocket('queue:entry-completed', render);
  },

  // 10. Medical Records Management (release/unrelease + clinical assessment lock)
  async records(main) {
    const [docRes, visitRes] = await Promise.all([
      api.get('/api/doctors', { query: { limit: 100 } }),
      api.get('/api/visits', { query: { limit: 50 } }),
    ]);
    const doctors = docRes.data?.doctors || [];
    const visits = visitRes.data?.visits || [];
    let recordType = '';
    let page = 1;

    const render = async () => {
      const res = await api.get('/api/records', { query: { recordType, page, limit: 20 } });
      const items = res.data?.records || [];
      main.innerHTML = `<div class="alert alert-info small"><i class="bi bi-shield-lock me-2"></i><strong>Clinical Integrity Control:</strong> Administrators manage record release to patient portals and authorized documentation. Records flagged as <em>clinically locked</em> cannot have clinical fields modified.</div>
        <div class="mq-card">
          <div class="mq-card-head">
            <div class="d-flex flex-wrap gap-2">
              <select id="rc-type" class="form-select form-select-sm w-auto">
                <option value="">All record types</option>
                ${RECORD_TYPES.map((t) => `<option value="${t}">${esc(t.replaceAll('_', ' '))}</option>`).join('')}
              </select>
              <button type="button" class="btn btn-sm btn-outline-primary" id="rc-go">Filter</button>
            </div>
            <button type="button" class="btn btn-sm btn-primary" id="rc-add"><i class="bi bi-plus-lg me-1"></i>Add Record</button>
          </div>
          <div class="table-responsive"><table class="table table-hover mq-table mb-0">
            <thead><tr><th>Visit</th><th>Patient</th><th>Type</th><th>Title</th><th>Doctor</th><th>Clinical Lock</th><th>Portal Status</th><th class="text-end">Actions</th></tr></thead>
            <tbody>${items.map((r) => `<tr>
              <td class="mq-token">${esc(r.visitCode || `#${r.visitId}`)}</td>
              <td><strong>${esc(r.patientName)}</strong><div class="small text-body-secondary">${esc(r.patientCode)}</div></td>
              <td class="small">${esc(r.recordType.replaceAll('_', ' '))}</td>
              <td><strong>${esc(r.title)}</strong><div class="small text-body-secondary">${fmtDate(r.createdAt)}</div></td>
              <td class="small">${esc(r.doctorName || '—')}</td>
              <td>${r.isClinicalLocked ? '<span class="badge text-bg-warning">Locked</span>' : '<span class="badge text-bg-light border">Editable</span>'}</td>
              <td>${r.isReleased ? '<span class="badge text-bg-success">Released</span>' : '<span class="badge text-bg-secondary">Internal</span>'}</td>
              <td class="text-end text-nowrap">
                <button class="btn btn-sm ${r.isReleased ? 'btn-outline-secondary' : 'btn-outline-success'} me-1" data-rel="${r.id}" data-next="${r.isReleased ? '0' : '1'}">${r.isReleased ? 'Unrelease' : 'Release'}</button>
                <button class="btn btn-sm btn-outline-primary" data-edit="${r.id}">View / Edit</button>
              </td>
            </tr>`).join('') || '<tr><td colspan="8" class="mq-empty">No medical records found.</td></tr>'}</tbody>
          </table></div>
          <div class="mq-card-body pt-0">${renderPagination(res.meta)}</div>
        </div>
        <div id="rc-modal-host"></div>`;

      $('#rc-type').value = recordType;
      $('#rc-go').addEventListener('click', () => { recordType = $('#rc-type').value; page = 1; render(); });
      $$('[data-page]', main).forEach((b) => b.addEventListener('click', () => { page = Number(b.dataset.page); render(); }));
      $('#rc-add').addEventListener('click', () => openModal(null));
      $$('[data-edit]', main).forEach((b) => b.addEventListener('click', () => openModal(items.find((x) => String(x.id) === b.dataset.edit))));
      $$('[data-rel]', main).forEach((b) => b.addEventListener('click', async () => {
        const nextReleased = b.dataset.next === '1';
        try {
          await api.patch(`/api/records/${b.dataset.rel}`, { isReleased: nextReleased });
          toast(nextReleased ? 'Record released to patient portal.' : 'Record removed from patient portal.');
          render();
        } catch (err) { toast(err.message, 'danger'); }
      }));
    };

    const openModal = (rec) => {
      const locked = Boolean(rec?.isClinicalLocked);
      $('#rc-modal-host').innerHTML = `<div class="modal fade" id="rcm" tabindex="-1"><div class="modal-dialog modal-lg"><div class="modal-content"><form id="rcf">
        <div class="modal-header"><h5 class="modal-title h6 fw-bold">${rec ? `Record #${rec.id} — ${esc(rec.patientName)}` : 'Create Authorized Record'}</h5><button type="button" class="btn-close" data-bs-dismiss="modal"></button></div>
        <div class="modal-body row g-2">
          ${locked ? '<div class="col-12"><div class="alert alert-warning small mb-1"><i class="bi bi-lock me-1"></i>Clinical assessment is locked. Only patient portal release status can be updated.</div></div>' : ''}
          ${!rec ? `<div class="col-md-6"><label class="form-label">Visit *</label><select id="rf-visit" class="form-select" required>${visits.map((v) => `<option value="${v.id}">${esc(v.visitCode)} — ${esc(v.patientName)} (${fmtDate(v.visitDate)})</option>`).join('')}</select></div>` : `<div class="col-md-6"><label class="form-label">Visit</label><input class="form-control" value="${esc(rec.visitCode || `#${rec.visitId}`)}" disabled></div>`}
          <div class="col-md-6"><label class="form-label">Doctor (optional)</label><select id="rf-doc" class="form-select" ${locked ? 'disabled' : ''}><option value="">None specified</option>${doctors.map((d) => `<option value="${d.id}" ${rec?.doctorId === d.id ? 'selected' : ''}>${esc(d.fullName)}</option>`).join('')}</select></div>
          <div class="col-md-4"><label class="form-label">Record Type</label><select id="rf-type" class="form-select" ${rec || locked ? 'disabled' : ''}>${RECORD_TYPES.map((t) => `<option value="${t}" ${rec?.recordType === t ? 'selected' : ''}>${esc(t.replaceAll('_', ' '))}</option>`).join('')}</select></div>
          <div class="col-md-8"><label class="form-label">Title *</label><input id="rf-title" class="form-control" value="${esc(rec?.title || '')}" ${locked ? 'disabled' : ''} required></div>
          <div class="col-12"><label class="form-label">Content (fictional demo) *</label><textarea id="rf-content" class="form-control" rows="3" ${locked ? 'disabled' : ''} required>${esc(rec?.content || '')}</textarea></div>
          <div class="col-md-3"><label class="form-label">BP</label><input id="rf-bp" class="form-control" placeholder="120/80" value="${esc(rec?.bloodPressure || '')}" ${locked ? 'disabled' : ''}></div>
          <div class="col-md-3"><label class="form-label">Temp (°C)</label><input id="rf-temp" type="number" step="0.1" class="form-control" value="${rec?.temperatureC ?? ''}" ${locked ? 'disabled' : ''}></div>
          <div class="col-md-3"><label class="form-label">Pulse (bpm)</label><input id="rf-pulse" type="number" class="form-control" value="${rec?.pulseBpm ?? ''}" ${locked ? 'disabled' : ''}></div>
          <div class="col-md-3"><label class="form-label">Weight (kg)</label><input id="rf-weight" type="number" step="0.1" class="form-control" value="${rec?.weightKg ?? ''}" ${locked ? 'disabled' : ''}></div>
          <div class="col-md-6"><label class="form-label">Clinical Authorizer</label><input id="rf-auth" class="form-control" placeholder="Clinician name / license" value="${esc(rec?.clinicalAuthorizer || '')}" ${locked ? 'disabled' : ''}></div>
          <div class="col-md-6 d-flex flex-column justify-content-end gap-1">
            <label class="form-check small"><input type="checkbox" class="form-check-input" id="rf-lock" ${rec?.isClinicalLocked ? 'checked' : ''} ${locked ? 'disabled' : ''}><span class="form-check-label">Lock clinical assessment (prevent edits)</span></label>
            <label class="form-check small"><input type="checkbox" class="form-check-input" id="rf-rel" ${rec?.isReleased ? 'checked' : ''}><span class="form-check-label">Release to patient portal</span></label>
          </div>
        </div>
        <div class="modal-footer"><button type="button" class="btn btn-sm btn-outline-secondary" data-bs-dismiss="modal">Close</button><button type="submit" class="btn btn-sm btn-primary">${rec ? 'Save Changes' : 'Create Record'}</button></div>
      </form></div></div></div>`;
      const m = new window.bootstrap.Modal($('#rcm'));
      $('#rcf').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          if (rec) {
            const payload = locked
              ? { isReleased: $('#rf-rel').checked }
              : {
                  title: $('#rf-title').value.trim(),
                  content: $('#rf-content').value.trim(),
                  bloodPressure: $('#rf-bp').value.trim() || null,
                  temperatureC: $('#rf-temp').value ? Number($('#rf-temp').value) : null,
                  pulseBpm: $('#rf-pulse').value ? Number($('#rf-pulse').value) : null,
                  weightKg: $('#rf-weight').value ? Number($('#rf-weight').value) : null,
                  clinicalAuthorizer: $('#rf-auth').value.trim() || null,
                  isClinicalLocked: $('#rf-lock').checked,
                  isReleased: $('#rf-rel').checked,
                };
            await api.patch(`/api/records/${rec.id}`, payload);
            toast('Medical record updated.');
          } else {
            await api.post('/api/records', {
              visitId: Number($('#rf-visit').value),
              doctorId: $('#rf-doc').value ? Number($('#rf-doc').value) : null,
              recordType: $('#rf-type').value,
              title: $('#rf-title').value.trim(),
              content: $('#rf-content').value.trim(),
              bloodPressure: $('#rf-bp').value.trim() || null,
              temperatureC: $('#rf-temp').value ? Number($('#rf-temp').value) : null,
              pulseBpm: $('#rf-pulse').value ? Number($('#rf-pulse').value) : null,
              weightKg: $('#rf-weight').value ? Number($('#rf-weight').value) : null,
              clinicalAuthorizer: $('#rf-auth').value.trim() || null,
              isClinicalLocked: $('#rf-lock').checked,
              isReleased: $('#rf-rel').checked,
            });
            toast('Medical record created.');
          }
          m.hide();
          render();
        } catch (err) { toast(err.message, 'danger'); }
      });
      m.show();
    };
    await render();
  },

  // 11. Live Token Display Management
  async display(main) {
    const load = async () => {
      const [disp, settingsRes] = await Promise.all([api.get('/api/public/display'), api.get('/api/settings')]);
      const refreshRow = (settingsRes.settings || []).find((s) => s.key === 'token_display_refresh_seconds');
      const refreshSec = refreshRow?.value || '10';
      const fullUrl = `${window.location.origin}/display.html`;
      main.innerHTML = `<div class="mq-card mb-3 mq-card-body d-flex flex-wrap justify-content-between align-items-center gap-3">
        <div>
          <h2 class="h6 fw-bold mb-1">Public Waiting-Room Display (Privacy-Safe)</h2>
          <p class="small text-body-secondary mb-0">Shows only token numbers, department codes, and room assignments. Zero patient names or medical info are exposed.</p>
        </div>
        <div class="d-flex flex-wrap gap-2">
          <button type="button" class="btn btn-sm btn-outline-secondary" id="dp-copy"><i class="bi bi-clipboard me-1"></i>Copy Board URL</button>
          <a href="/display.html" target="_blank" rel="noopener" class="btn btn-sm btn-primary"><i class="bi bi-box-arrow-up-right me-1"></i>Open Fullscreen Board</a>
        </div>
      </div>
      <div class="mq-card mb-3 mq-card-body">
        <form id="dp-cfg" class="d-flex flex-wrap align-items-end gap-2">
          <div><label class="form-label" for="dp-sec">Fallback polling interval (seconds)</label><input id="dp-sec" type="number" min="3" max="120" class="form-control form-control-sm" value="${esc(refreshSec)}"></div>
          <button type="submit" class="btn btn-sm btn-outline-primary">Save Setting</button>
        </form>
      </div>
      <div class="row g-3">${(disp.departments || []).map((d) => `<div class="col-md-6 col-xl-4">
        <div class="mq-card mq-card-body h-100 mq-dept-card-bar">
          <div class="d-flex justify-content-between align-items-center mb-2">
            <h3 class="h6 fw-bold mb-0">${esc(d.name)}</h3>
            <span class="badge text-bg-light border">${esc(d.code)}</span>
          </div>
          <div class="small text-body-secondary mb-1">Now serving</div>
          <div class="fs-4 mq-token mb-2">${(d.nowServing || []).map((s) => `${esc(s.tokenLabel)}${s.room ? ` (${esc(s.room)})` : ''}`).join(', ') || '—'}</div>
          <div class="small text-body-secondary">Waiting: <strong>${d.waitingCount}</strong> · Next: ${esc(d.waiting?.[0]?.tokenLabel || '—')}</div>
        </div>
      </div>`).join('') || '<div class="col-12"><div class="mq-empty">No active departments on display.</div></div>'}</div>`;

      $('#dp-copy').addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(fullUrl); toast('Public display URL copied.'); } catch { toast(fullUrl, 'info'); }
      });
      $('#dp-cfg').addEventListener('submit', async (e) => {
        e.preventDefault();
        try { await api.put('/api/settings', { token_display_refresh_seconds: $('#dp-sec').value }); toast('Display refresh interval updated.'); } catch (err) { toast(err.message, 'danger'); }
      });
    };
    await load();
    onSocket('queue:updated', load);
    onSocket('queue:called', load);
  },

  // 12. DSA Visualizer (real C++ Max Heap + isolated Demo Lab)
  async dsa(main) {
    const deptRes = await api.get('/api/departments');
    const depts = (deptRes.departments || []).filter((d) => d.isActive);
    let mode = 'live';
    let deptId = depts[0]?.id || null;
    let lastTrace = null;

    const render = async () => {
      const [statusData, statsData] = await Promise.all([api.get('/api/dsa/status'), api.get('/api/dsa/stats')]);
      let viewHtml = '';

      if (mode === 'live') {
        if (!deptId) {
          viewHtml = '<div class="mq-empty">Create an active department first to inspect its live C++ heap.</div>';
        } else {
          const [treeData, traceRes] = await Promise.all([
            api.get(`/api/dsa/departments/${deptId}/tree`),
            api.get('/api/dsa/traces', { query: { departmentId: deptId, limit: 10 } }),
          ]);
          const traces = traceRes.traces || [];
          const activeTrace = lastTrace || traces[0] || null;
          viewHtml = `
            <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
              <div class="d-flex flex-wrap gap-2 align-items-center">
                <select id="dsa-dept" class="form-select form-select-sm w-auto">${depts.map((d) => `<option value="${d.id}" ${d.id === deptId ? 'selected' : ''}>${esc(d.name)} (${esc(d.code)})</option>`).join('')}</select>
                <span class="badge ${treeData.valid ? 'text-bg-success' : 'text-bg-danger'}">${treeData.valid ? 'Max-Heap Property Valid' : 'Invalid Heap'}</span>
                <span class="badge ${statsData.inSync ? 'text-bg-success' : 'text-bg-warning'}">${statsData.inSync ? 'Engine & MySQL In Sync' : 'Sync Drift Detected'}</span>
                <span class="badge text-bg-light border">Size: ${treeData.size}</span>
              </div>
              <button type="button" class="btn btn-sm btn-outline-primary" id="dsa-refresh"><i class="bi bi-arrow-clockwise me-1"></i>Refresh Snapshot</button>
            </div>
            <div class="mq-card mb-3"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-diagram-3"></i>Binary Tree Representation (Real C++ std::vector Heap)</h2></div><div class="mq-card-body"><div class="mq-heap-tree p-2">${renderHeapSvg(treeData.root, treeData.nodes)}</div></div></div>
            <div class="mq-card mb-3"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-layout-three-columns"></i>Underlying Array (Level-Order, 0-Indexed)</h2></div><div class="mq-card-body">
              <div class="mq-array-strip">${(treeData.array || []).map((n, i) => `<div class="mq-array-cell mq-heap-p${n.priorityLevel}"><div class="idx">idx ${i} · p=${i > 0 ? Math.floor((i - 1) / 2) : 'root'}</div><div class="tok">${esc(n.queueEntryId)}</div><div>P${n.priorityLevel} · #${n.arrivalSequence}</div></div>`).join('') || '<div class="small text-body-secondary">Array is empty [].</div>'}</div>
            </div></div>
            <div class="row g-3 mb-3">
              <div class="col-lg-6"><div class="mq-card h-100"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-hash"></i>unordered_map Index Map</h2></div><div class="mq-card-body p-0">
                <div class="table-responsive"><table class="table table-sm mq-table mb-0"><thead><tr><th>Queue Entry ID</th><th>Heap Index</th></tr></thead>
                <tbody>${Object.entries(treeData.indexMap || {}).map(([k, v]) => `<tr><td class="mq-token">${esc(k)}</td><td class="mq-tabular">${esc(v)}</td></tr>`).join('') || '<tr><td colspan="2" class="mq-empty">Map is empty.</td></tr>'}</tbody></table></div>
              </div></div></div>
              <div class="col-lg-6"><div class="mq-card h-100"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-activity"></i>Recent C++ Engine Trace</h2></div><div class="mq-card-body">
                ${activeTrace ? `<div class="small text-body-secondary mb-2">Command: <strong>${esc(activeTrace.command)}</strong> · Steps: ${activeTrace.stepCount ?? activeTrace.steps?.length ?? 0}</div>` : ''}
                ${renderTraceSteps(activeTrace)}
              </div></div></div>
            </div>`;
        }
      } else {
        const demo = await api.get('/api/dsa/demo-heap');
        const c = demo.operationCounts || {};
        viewHtml = `
          <div class="alert alert-warning small"><i class="bi bi-flask me-2"></i><strong>Isolated Demonstration Mode:</strong> Runs on a separate private C++17 engine process with fictional data only. Live hospital queues are never touched.</div>
          <div class="mq-card mb-3 mq-card-body d-flex flex-wrap justify-content-between align-items-center gap-2">
            <div class="d-flex flex-wrap align-items-center gap-2">
              <select id="dm-prio" class="form-select form-select-sm w-auto">${[5,4,3,2,1].map((l) => `<option value="${l}">P${l} — ${['','Routine','Low','Moderate','High','Critical'][l]}</option>`).join('')}</select>
              <button type="button" class="btn btn-sm btn-primary" id="dm-ins"><i class="bi bi-plus-circle me-1"></i>Insert</button>
              <button type="button" class="btn btn-sm btn-warning" id="dm-ext"><i class="bi bi-box-arrow-up me-1"></i>ExtractMax</button>
              <button type="button" class="btn btn-sm btn-outline-secondary" id="dm-rst"><i class="bi bi-arrow-counterclockwise me-1"></i>Reset Sample (Heapify)</button>
            </div>
            <div class="small text-body-secondary">Inserts: <strong>${c.inserts || 0}</strong> · Extracts: <strong>${c.extracts || 0}</strong> · Compares: <strong>${c.comparisons || 0}</strong> · Swaps: <strong>${c.swaps || 0}</strong></div>
          </div>
          <div class="mq-card mb-3"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-diagram-3"></i>Demo Binary Max Heap (size=${demo.size}, valid=${demo.valid ? 'yes' : 'no'})</h2></div><div class="mq-card-body"><div class="mq-heap-tree p-2">${renderHeapSvg(demo.nodes?.[0], demo.nodes)}</div></div></div>
          <div class="row g-3 mb-3">
            <div class="col-lg-7"><div class="mq-card"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-table"></i>Demo Heap Entries</h2></div><div class="table-responsive"><table class="table table-sm mq-table mb-0">
              <thead><tr><th>ID</th><th>Token</th><th>Priority</th><th>FIFO Seq</th><th class="text-end">Actions</th></tr></thead>
              <tbody>${(demo.entries || []).map((e) => `<tr>
                <td class="mq-token">${esc(e.queueEntryId)}</td><td>T${esc(e.tokenNumber)}</td><td>${prioBadge(e.priorityLevel, e.priorityName)}</td><td class="mq-tabular">#${e.arrivalSequence}</td>
                <td class="text-end text-nowrap">
                  <button class="btn btn-sm btn-outline-warning me-1" data-up="${esc(e.queueEntryId)}" data-cur="${e.priorityLevel}">Boost</button>
                  <button class="btn btn-sm btn-outline-danger" data-rm="${esc(e.queueEntryId)}">Remove</button>
                </td>
              </tr>`).join('') || '<tr><td colspan="5" class="mq-empty">Demo heap empty. Click Insert or Reset.</td></tr>'}</tbody>
            </table></div></div></div>
            <div class="col-lg-5"><div class="mq-card h-100"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-terminal"></i>Last Operation Trace</h2></div><div class="mq-card-body">${renderTraceSteps(lastTrace)}</div></div></div>
          </div>`;
      }

      main.innerHTML = `<div class="mq-card mb-3 mq-card-body d-flex flex-wrap justify-content-between align-items-center gap-2">
        <div class="btn-group btn-group-sm" role="group">
          <button type="button" class="btn ${mode === 'live' ? 'btn-primary' : 'btn-outline-primary'}" id="dsa-mode-live">Live Department Heaps</button>
          <button type="button" class="btn ${mode === 'demo' ? 'btn-primary' : 'btn-outline-primary'}" id="dsa-mode-demo">Isolated Demo Lab</button>
        </div>
        <div class="small text-body-secondary">C++ Engine: <strong>${esc(statusData.state)}</strong> · Total waiting entries: <strong>${statsData.totalEntries}</strong> · Tie-break: lower FIFO arrival sequence wins</div>
      </div>
      ${viewHtml}
      <div class="mq-card"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-speedometer2"></i>Time &amp; Space Complexity</h2></div><div class="table-responsive"><table class="table table-sm mq-table mb-0">
        <thead><tr><th>Operation</th><th>Time Complexity</th><th>Notes</th></tr></thead>
        <tbody>
          <tr><td>Insert (push + heapify-up)</td><td class="mq-token">O(log n)</td><td>Updates unordered_map index on every swap</td></tr>
          <tr><td>Extract Max (pop + heapify-down)</td><td class="mq-token">O(log n)</td><td>Tie-breaks equal priority via arrival_sequence FIFO</td></tr>
          <tr><td>Peek Next</td><td class="mq-token">O(1)</td><td>Reads root index 0 directly</td></tr>
          <tr><td>Update Priority / Arbitrary Remove</td><td class="mq-token">O(log n)</td><td>Direct lookup via unordered_map (no linear scan)</td></tr>
          <tr><td>Heap Reconstruction (build-heap)</td><td class="mq-token">O(n)</td><td>Bottom-up heapify after backend restart from MySQL</td></tr>
          <tr><td>Ordered Snapshot (list_ordered)</td><td class="mq-token">O(n log n)</td><td>Non-destructive copy sort for live tracking display</td></tr>
        </tbody>
      </table></div></div>`;

      $('#dsa-mode-live').addEventListener('click', () => { mode = 'live'; lastTrace = null; render(); });
      $('#dsa-mode-demo').addEventListener('click', () => { mode = 'demo'; lastTrace = null; render(); });
      if ($('#dsa-dept')) $('#dsa-dept').addEventListener('change', (e) => { deptId = Number(e.target.value); lastTrace = null; render(); });
      if ($('#dsa-refresh')) $('#dsa-refresh').addEventListener('click', render);
      if ($('#dm-ins')) $('#dm-ins').addEventListener('click', async () => {
        try { const r = await api.post('/api/dsa/demo-heap/entries', { priorityLevel: Number($('#dm-prio').value) }); lastTrace = r.trace; toast(`Inserted ${r.entry.queueEntryId}`); render(); } catch (err) { toast(err.message, 'danger'); }
      });
      if ($('#dm-ext')) $('#dm-ext').addEventListener('click', async () => {
        try { const r = await api.post('/api/dsa/demo-heap/extract'); lastTrace = r.trace; toast(`Extracted ${r.entry.queueEntryId} (P${r.entry.priorityLevel})`); render(); } catch (err) { toast(err.message, 'danger'); }
      });
      if ($('#dm-rst')) $('#dm-rst').addEventListener('click', async () => {
        try { const r = await api.post('/api/dsa/demo-heap/reset'); lastTrace = r.trace; toast('Demo heap rebuilt with O(n) heapify.'); render(); } catch (err) { toast(err.message, 'danger'); }
      });
      $$('[data-up]', main).forEach((b) => b.addEventListener('click', async () => {
        const next = Math.min(5, Number(b.dataset.cur) + 1);
        try { const r = await api.patch(`/api/dsa/demo-heap/entries/${encodeURIComponent(b.dataset.up)}/priority`, { priorityLevel: next }); lastTrace = r.trace; toast(`Boosted to P${next}`); render(); } catch (err) { toast(err.message, 'danger'); }
      }));
      $$('[data-rm]', main).forEach((b) => b.addEventListener('click', async () => {
        try { const r = await api.delete(`/api/dsa/demo-heap/entries/${encodeURIComponent(b.dataset.rm)}`); lastTrace = r.trace; toast('Removed from demo heap.'); render(); } catch (err) { toast(err.message, 'danger'); }
      }));
    };
    await render();
  },

  // 13. Analytics & Reports (Chart.js + CSV exports)
  async analytics(main) {
    let dateFrom = todayYmd(-13);
    let dateTo = todayYmd();
    let days = 14;
    let charts = [];

    const destroyCharts = () => {
      for (const ch of charts) { try { ch.destroy(); } catch { /* ignore */ } }
      charts = [];
    };

    const render = async () => {
      destroyCharts();
      const [wl, pr, tr, docWl] = await Promise.all([
        api.get('/api/analytics/department-workload', { query: { dateFrom, dateTo } }),
        api.get('/api/analytics/priority-distribution', { query: { dateFrom, dateTo } }),
        api.get('/api/analytics/appointment-trends', { query: { days } }),
        api.get('/api/analytics/doctor-workload'),
      ]);

      main.innerHTML = `<div class="mq-card mb-3 mq-card-body d-flex flex-wrap justify-content-between align-items-end gap-3">
        <div class="d-flex flex-wrap gap-2 align-items-end">
          <div><label class="form-label">From</label><input type="date" id="an-from" class="form-control form-control-sm" value="${esc(dateFrom)}"></div>
          <div><label class="form-label">To</label><input type="date" id="an-to" class="form-control form-control-sm" value="${esc(dateTo)}"></div>
          <div><label class="form-label">Trend Days</label><select id="an-days" class="form-select form-select-sm"><option value="7">7 days</option><option value="14">14 days</option><option value="30">30 days</option></select></div>
          <button type="button" class="btn btn-sm btn-primary" id="an-apply">Apply</button>
        </div>
        <div class="d-flex flex-wrap gap-2">
          <button type="button" class="btn btn-sm btn-outline-secondary" data-csv="patients"><i class="bi bi-download me-1"></i>Patients CSV</button>
          <button type="button" class="btn btn-sm btn-outline-secondary" data-csv="appointments"><i class="bi bi-download me-1"></i>Appointments CSV</button>
          <button type="button" class="btn btn-sm btn-outline-secondary" data-csv="queue-history"><i class="bi bi-download me-1"></i>Queue CSV</button>
          <button type="button" class="btn btn-sm btn-outline-secondary" data-csv="analytics-summary"><i class="bi bi-download me-1"></i>Summary CSV</button>
        </div>
      </div>
      <div class="row g-3 mb-3">
        <div class="col-xl-7"><div class="mq-card"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-bar-chart"></i>Department Workload</h2></div><div class="mq-card-body"><div class="mq-chart-box"><canvas id="an-c-wl"></canvas></div></div></div></div>
        <div class="col-xl-5"><div class="mq-card"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-pie-chart"></i>Priority Distribution (${pr.totalEntries || 0})</h2></div><div class="mq-card-body"><div class="mq-chart-box"><canvas id="an-c-pr"></canvas></div></div></div></div>
      </div>
      <div class="row g-3">
        <div class="col-xl-7"><div class="mq-card"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-graph-up"></i>Appointment Trends (${days} days)</h2></div><div class="mq-card-body"><div class="mq-chart-box"><canvas id="an-c-tr"></canvas></div></div></div></div>
        <div class="col-xl-5"><div class="mq-card"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-person-badge"></i>Doctor Workload (Today)</h2></div><div class="mq-card-body"><div class="mq-chart-box"><canvas id="an-c-doc"></canvas></div></div></div></div>
      </div>`;

      $('#an-days').value = String(days);
      $('#an-apply').addEventListener('click', () => {
        dateFrom = $('#an-from').value;
        dateTo = $('#an-to').value;
        days = Number($('#an-days').value);
        render();
      });
      $$('[data-csv]', main).forEach((b) => b.addEventListener('click', async () => {
        try { const r = await downloadCsv(b.dataset.csv, { dateFrom, dateTo }); toast(`Downloaded ${r.filename}`); } catch (err) { toast(err.message, 'danger'); }
      }));

      if (window.Chart) {
        window.Chart.defaults.color = cssVar('--mq-muted') || '#64748b';
        window.Chart.defaults.borderColor = cssVar('--mq-border') || '#e2e8f0';
        const depts = wl.departments || [];
        charts.push(new window.Chart($('#an-c-wl'), {
          type: 'bar',
          data: {
            labels: depts.map((d) => d.code),
            datasets: [
              { label: 'Waiting', data: depts.map((d) => d.waiting), backgroundColor: '#0d7a71' },
              { label: 'Called', data: depts.map((d) => d.called), backgroundColor: '#ea580c' },
              { label: 'In Consult', data: depts.map((d) => d.inConsultation), backgroundColor: '#0b1f3a' },
              { label: 'Completed', data: depts.map((d) => d.completedToday), backgroundColor: '#14b8a6' },
            ],
          },
          options: { responsive: true, maintainAspectRatio: false, scales: { x: { stacked: true }, y: { stacked: true, beginAtZero: true } }, plugins: { legend: { position: 'bottom' } } },
        }));

        const levels = pr.levels || [];
        charts.push(new window.Chart($('#an-c-pr'), {
          type: 'doughnut',
          data: { labels: levels.map((l) => `${l.name} (P${l.level})`), datasets: [{ data: levels.map((l) => l.entries), backgroundColor: levels.map((l) => PRIORITY_COLORS[l.level] || '#64748b') }] },
          options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } },
        }));

        const series = tr.series || [];
        charts.push(new window.Chart($('#an-c-tr'), {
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
        }));

        const docs = (docWl.doctors || []).slice(0, 10);
        charts.push(new window.Chart($('#an-c-doc'), {
          type: 'bar',
          data: {
            labels: docs.map((d) => d.doctorName || `#${d.doctorId}`),
            datasets: [
              { label: 'Completed', data: docs.map((d) => d.completedToday || 0), backgroundColor: '#14b8a6' },
              { label: 'Active Now', data: docs.map((d) => d.activeNow || 0), backgroundColor: '#ea580c' },
              { label: 'Appts Today', data: docs.map((d) => d.appointmentsToday || 0), backgroundColor: '#0b1f3a' },
            ],
          },
          options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, scales: { x: { stacked: true, beginAtZero: true }, y: { stacked: true } }, plugins: { legend: { position: 'bottom' } } },
        }));
      }
    };
    await render();
    window.addEventListener('mq:theme-changed', render);
  },

  // 14. Notifications & Announcements
  async notifications(main, user, refreshNotifs) {
    const load = async () => {
      const [mineRes, allRes] = await Promise.all([
        api.get('/api/notifications?limit=30'),
        api.get('/api/notifications/all?limit=50'),
      ]);
      const mine = mineRes.data?.notifications || [];
      const all = allRes.data?.notifications || [];
      main.innerHTML = `<div class="row g-3">
        <div class="col-lg-5"><div class="mq-card"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-megaphone"></i>Send Announcement</h2></div>
          <div class="mq-card-body"><form id="nf-form" class="d-grid gap-2">
            <div><label class="form-label">Title *</label><input id="nf-title" class="form-control" maxlength="120" required></div>
            <div><label class="form-label">Message *</label><textarea id="nf-msg" class="form-control" rows="3" maxlength="500" required></textarea></div>
            <div class="row g-2">
              <div class="col-6"><label class="form-label">Type</label><select id="nf-type" class="form-select"><option value="INFO">Info</option><option value="SUCCESS">Success</option><option value="WARNING">Warning</option><option value="CRITICAL">Critical</option></select></div>
              <div class="col-6"><label class="form-label">Audience</label><select id="nf-role" class="form-select"><option value="">All Users</option><option value="PATIENT">Patients Only</option><option value="ADMIN">Admins Only</option></select></div>
            </div>
            <button type="submit" class="btn btn-primary btn-sm mt-2">Broadcast Notification</button>
          </form></div>
        </div></div>
        <div class="col-lg-7">
          <div class="mq-card mb-3"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-inbox"></i>My Inbox</h2><button type="button" class="btn btn-sm btn-outline-primary" id="nf-read-all">Mark all read</button></div>
            <div>${mine.map((n) => `<div class="mq-notif-item d-flex justify-content-between gap-2${n.isRead ? '' : ' unread'}"><div><strong class="d-block">${esc(n.title)}</strong><div>${esc(n.message)}</div><small class="text-body-secondary">${fmtDateTime(n.createdAt)}</small></div>${!n.isRead ? `<button class="btn btn-sm btn-outline-secondary align-self-start" data-read="${n.id}">Read</button>` : ''}</div>`).join('') || '<div class="mq-empty">No inbox notifications.</div>'}</div>
          </div>
          <div class="mq-card"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-bell"></i>Recent Broadcasts (${all.length})</h2></div>
            <div class="table-responsive"><table class="table table-sm mq-table mb-0"><thead><tr><th>Title</th><th>Type</th><th>Sent</th><th class="text-end">Action</th></tr></thead>
            <tbody>${all.map((n) => `<tr><td><strong>${esc(n.title)}</strong><div class="small text-body-secondary">${esc(n.message)}</div></td><td class="small">${esc(n.type)}</td><td class="small">${fmtDateTime(n.createdAt)}</td><td class="text-end"><button class="btn btn-sm btn-outline-danger" data-del="${n.id}">Delete</button></td></tr>`).join('') || '<tr><td colspan="4" class="mq-empty">No notifications logged.</td></tr>'}</tbody></table></div>
          </div>
        </div>
      </div>`;

      $('#nf-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await api.post('/api/notifications', {
            title: $('#nf-title').value.trim(),
            message: $('#nf-msg').value.trim(),
            type: $('#nf-type').value,
            targetRole: $('#nf-role').value || undefined,
          });
          toast('Notification broadcasted.');
          refreshNotifs();
          load();
        } catch (err) { toast(err.message, 'danger'); }
      });
      $('#nf-read-all').addEventListener('click', async () => { await api.post('/api/notifications/read-all'); toast('Marked all as read.'); refreshNotifs(); load(); });
      $$('[data-read]', main).forEach((b) => b.addEventListener('click', async () => { await api.patch(`/api/notifications/${b.dataset.read}/read`); refreshNotifs(); load(); }));
      $$('[data-del]', main).forEach((b) => b.addEventListener('click', async () => {
        if (!(await confirmDialog({ title: 'Delete notification', message: 'Remove this notification permanently?', confirmLabel: 'Delete', danger: true }))) return;
        await api.delete(`/api/notifications/${b.dataset.del}`);
        toast('Notification deleted.');
        refreshNotifs();
        load();
      }));
    };
    await load();
  },

  // 15. Audit Logs
  async 'audit-logs'(main) {
    let action = '';
    let entityType = '';
    let dateFrom = '';
    let dateTo = '';
    let page = 1;

    const render = async () => {
      const res = await api.get('/api/audit-logs', { query: { action, entityType, dateFrom, dateTo, page, limit: 25 } });
      const items = res.data?.logs || [];
      main.innerHTML = `<div class="mq-card">
        <div class="mq-card-head"><div class="d-flex flex-wrap gap-2">
          <input id="al-act" class="form-control form-control-sm w-auto" placeholder="Action (e.g. LOGIN)" value="${esc(action)}">
          <input id="al-ent" class="form-control form-control-sm w-auto" placeholder="Entity (e.g. QUEUE_ENTRY)" value="${esc(entityType)}">
          <input type="date" id="al-from" class="form-control form-control-sm w-auto" value="${esc(dateFrom)}">
          <input type="date" id="al-to" class="form-control form-control-sm w-auto" value="${esc(dateTo)}">
          <button type="button" class="btn btn-sm btn-outline-primary" id="al-go">Filter</button>
        </div></div>
        <div class="table-responsive"><table class="table table-hover mq-table mb-0">
          <thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Entity</th><th>Description</th><th>IP</th></tr></thead>
          <tbody>${items.map((l) => `<tr>
            <td class="small text-nowrap">${fmtDateTime(l.createdAt)}</td>
            <td class="small">${esc(l.userName || 'System')}</td>
            <td><span class="badge text-bg-light border">${esc(l.action)}</span></td>
            <td class="small">${esc(l.entityType)}${l.entityId ? ` #${esc(l.entityId)}` : ''}</td>
            <td class="small">${esc(l.description || '—')}</td>
            <td class="small mq-tabular">${esc(l.ipAddress || '—')}</td>
          </tr>`).join('') || '<tr><td colspan="6" class="mq-empty">No audit events match your filter.</td></tr>'}</tbody>
        </table></div>
        <div class="mq-card-body pt-0">${renderPagination(res.meta)}</div>
      </div>`;
      $('#al-go').addEventListener('click', () => {
        action = $('#al-act').value.trim();
        entityType = $('#al-ent').value.trim();
        dateFrom = $('#al-from').value;
        dateTo = $('#al-to').value;
        page = 1;
        render();
      });
      $$('[data-page]', main).forEach((b) => b.addEventListener('click', () => { page = Number(b.dataset.page); render(); }));
    };
    await render();
  },

  // 16. Profile, Hospital Settings & Account Management
  async settings(main, user) {
    const [settingsRes, usersRes] = await Promise.all([
      api.get('/api/settings'),
      api.get('/api/users', { query: { limit: 50 } }),
    ]);
    const settingsMap = {};
    for (const s of settingsRes.settings || []) settingsMap[s.key] = s.value;
    const users = usersRes.data?.users || [];

    const render = async () => {
      main.innerHTML = `<div class="row g-3 mb-3">
        <div class="col-lg-6"><div class="mq-card h-100"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-person-circle"></i>Administrator Profile</h2></div>
          <div class="mq-card-body"><form id="st-prof" class="d-grid gap-2">
            <div><label class="form-label">Full name</label><input id="sp-name" class="form-control" value="${esc(user.fullName)}" required></div>
            <div><label class="form-label">Email</label><input class="form-control" value="${esc(user.email)}" disabled></div>
            <div><label class="form-label">Phone</label><input id="sp-phone" class="form-control" value="${esc(user.phone || '')}"></div>
            <button type="submit" class="btn btn-primary btn-sm mt-1">Update Profile</button>
          </form></div>
        </div></div>
        <div class="col-lg-6"><div class="mq-card h-100"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-key"></i>Change Password</h2></div>
          <div class="mq-card-body"><form id="st-pw" class="d-grid gap-2">
            <div><label class="form-label">Current password</label><input type="password" id="pw-cur" class="form-control" required></div>
            <div><label class="form-label">New password</label><input type="password" id="pw-new" class="form-control" minlength="8" required></div>
            <div><label class="form-label">Confirm new password</label><input type="password" id="pw-cfm" class="form-control" minlength="8" required></div>
            <button type="submit" class="btn btn-outline-primary btn-sm mt-1">Change Password</button>
          </form></div>
        </div></div>
      </div>

      <div class="mq-card mb-3"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-building-gear"></i>Hospital Information &amp; Public Settings</h2></div>
        <div class="mq-card-body"><form id="st-hosp" class="row g-2">
          <div class="col-md-6"><label class="form-label">Hospital Name</label><input id="hs-name" class="form-control" value="${esc(settingsMap.hospital_name || '')}"></div>
          <div class="col-md-6"><label class="form-label">Tagline</label><input id="hs-tag" class="form-control" value="${esc(settingsMap.hospital_tagline || '')}"></div>
          <div class="col-md-4"><label class="form-label">Reception Phone</label><input id="hs-ph" class="form-control" value="${esc(settingsMap.hospital_phone || '')}"></div>
          <div class="col-md-4"><label class="form-label">Emergency Phone</label><input id="hs-em" class="form-control" value="${esc(settingsMap.hospital_emergency_phone || '')}"></div>
          <div class="col-md-4"><label class="form-label">Contact Email</label><input id="hs-mail" class="form-control" value="${esc(settingsMap.hospital_email || '')}"></div>
          <div class="col-md-6"><label class="form-label">Address</label><input id="hs-addr" class="form-control" value="${esc(settingsMap.hospital_address || '')}"></div>
          <div class="col-md-6"><label class="form-label">Hours</label><input id="hs-hrs" class="form-control" value="${esc(settingsMap.hospital_hours || '')}"></div>
          <div class="col-md-4"><label class="form-label">Display Poll (s)</label><input id="hs-ref" type="number" class="form-control" value="${esc(settingsMap.token_display_refresh_seconds || '10')}"></div>
          <div class="col-md-4"><label class="form-label">Default Slot (min)</label><input id="hs-slot" type="number" class="form-control" value="${esc(settingsMap.default_slot_minutes || '15')}"></div>
          <div class="col-md-12"><label class="form-label">Prototype Notice</label><input id="hs-note" class="form-control" value="${esc(settingsMap.prototype_notice || '')}"></div>
          <div class="col-12 mt-2"><button type="submit" class="btn btn-primary btn-sm">Save Hospital Settings</button></div>
        </form></div>
      </div>

      <div class="mq-card"><div class="mq-card-head"><h2 class="mq-card-title"><i class="bi bi-people-fill"></i>User Accounts (ADMIN &amp; PATIENT)</h2><button type="button" class="btn btn-sm btn-primary" id="u-add"><i class="bi bi-person-plus me-1"></i>New Admin Account</button></div>
        <div class="table-responsive"><table class="table table-hover mq-table mb-0">
          <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Last Login</th><th class="text-end">Actions</th></tr></thead>
          <tbody>${users.map((u) => `<tr>
            <td><strong>${esc(u.fullName)}</strong></td><td class="small">${esc(u.email)}</td>
            <td><span class="badge ${u.role === 'ADMIN' ? 'text-bg-primary' : 'text-bg-secondary'}">${esc(u.role)}</span></td>
            <td>${u.isActive ? '<span class="badge text-bg-success">Active</span>' : '<span class="badge text-bg-secondary">Inactive</span>'}</td>
            <td class="small">${fmtDateTime(u.lastLoginAt)}</td>
            <td class="text-end">${u.id !== user.id ? `<button class="btn btn-sm btn-outline-secondary" data-tog="${u.id}" data-act="${u.isActive ? '0' : '1'}">${u.isActive ? 'Deactivate' : 'Activate'}</button>` : '<span class="small text-body-secondary">You</span>'}</td>
          </tr>`).join('') || '<tr><td colspan="6" class="mq-empty">No user accounts found.</td></tr>'}</tbody>
        </table></div>
      </div>
      <div id="st-modal-host"></div>`;

      $('#st-prof').addEventListener('submit', async (e) => {
        e.preventDefault();
        try { await api.patch('/api/auth/profile', { fullName: $('#sp-name').value.trim(), phone: $('#sp-phone').value.trim() || null }); toast('Profile updated.'); } catch (err) { toast(err.message, 'danger'); }
      });
      $('#st-pw').addEventListener('submit', async (e) => {
        e.preventDefault();
        try { await api.post('/api/auth/change-password', { currentPassword: $('#pw-cur').value, newPassword: $('#pw-new').value, confirmPassword: $('#pw-cfm').value }); toast('Password changed.'); e.target.reset(); } catch (err) { toast(err.message, 'danger'); }
      });
      $('#st-hosp').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await api.put('/api/settings', {
            hospital_name: $('#hs-name').value.trim(),
            hospital_tagline: $('#hs-tag').value.trim(),
            hospital_phone: $('#hs-ph').value.trim(),
            hospital_emergency_phone: $('#hs-em').value.trim(),
            hospital_email: $('#hs-mail').value.trim(),
            hospital_address: $('#hs-addr').value.trim(),
            hospital_hours: $('#hs-hrs').value.trim(),
            token_display_refresh_seconds: $('#hs-ref').value.trim(),
            default_slot_minutes: $('#hs-slot').value.trim(),
            prototype_notice: $('#hs-note').value.trim(),
          });
          toast('Hospital settings saved.');
        } catch (err) { toast(err.message, 'danger'); }
      });
      $$('[data-tog]', main).forEach((b) => b.addEventListener('click', async () => {
        const nextActive = b.dataset.act === '1';
        try {
          await api.patch(`/api/users/${b.dataset.tog}`, { isActive: nextActive });
          toast(nextActive ? 'Account activated.' : 'Account deactivated.');
          window.location.reload();
        } catch (err) { toast(err.message, 'danger'); }
      }));
      $('#u-add').addEventListener('click', () => {
        $('#st-modal-host').innerHTML = `<div class="modal fade" id="um" tabindex="-1"><div class="modal-dialog"><div class="modal-content"><form id="uf">
          <div class="modal-header"><h5 class="modal-title h6 fw-bold">Create Administrator Account</h5><button type="button" class="btn-close" data-bs-dismiss="modal"></button></div>
          <div class="modal-body d-grid gap-2">
            <input id="uf-name" class="form-control" placeholder="Full name *" required>
            <input id="uf-email" type="email" class="form-control" placeholder="Email *" required>
            <input id="uf-phone" class="form-control" placeholder="Phone (optional)">
            <input id="uf-pw" type="password" class="form-control" minlength="8" placeholder="Temporary password (min 8, letters + digit) *" required>
          </div>
          <div class="modal-footer"><button type="submit" class="btn btn-sm btn-primary">Create Admin</button></div>
        </form></div></div></div>`;
        const m = new window.bootstrap.Modal($('#um'));
        $('#uf').addEventListener('submit', async (e) => {
          e.preventDefault();
          try {
            await api.post('/api/users', { fullName: $('#uf-name').value.trim(), email: $('#uf-email').value.trim(), role: 'ADMIN', phone: $('#uf-phone').value.trim() || undefined, password: $('#uf-pw').value });
            toast('Admin account created.');
            m.hide();
            window.location.reload();
          } catch (err) { toast(err.message, 'danger'); }
        });
        m.show();
      });
    };
    await render();
  },
};

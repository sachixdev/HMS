// Priority Queue Lab: real C++ Max Heap visualiser.
// - Lab tab: isolated demo heap (own C++ engine process, no effect on live queues)
// - Live tab: real department heaps from the live scheduling engine + reconciliation
import { api } from './api.js';
import {
  $,
  initShell,
  escapeHtml,
  fmtTime,
  prioBadge,
  showToast,
  errorMessage,
  openModal,
  hideModal,
  setBusy,
  fillSelect,
  confirmDialog,
  onSocket,
} from './ui.js';

const LAB_ROLES = ['ADMIN', 'DOCTOR', 'NURSE'];
const LEVEL_NAMES = { 1: 'Routine', 2: 'Low', 3: 'Moderate', 4: 'High', 5: 'Critical' };
const SVG_W = 900;
const LEVEL_H = 92;

let user = null;
let labView = null;
let labTrace = { steps: [], index: -1, timer: null, action: '' };
let priorityEntryId = null;

let departments = [];
let liveDeptId = null;
let liveTimer = null;
let liveLoaded = false;

const shell = await initShell({ active: 'dsa', title: 'Priority Queue Lab', crumbs: ['Priority Queue Lab'], roles: LAB_ROLES });
if (shell) {
  user = shell.user;
  bindEvents();
  await initLab();
  await initLiveTab();
  onSocket('queue:called', scheduleLiveRefresh);
  onSocket('queue:priority-changed', scheduleLiveRefresh);
  onSocket('queue:entry-completed', scheduleLiveRefresh);
  onSocket('queue:updated', scheduleLiveRefresh);
  onSocket('queue:transferred', scheduleLiveRefresh);
  onSocket('socket:reconnected', () => {
    if (liveLoaded) refreshLive();
  });
}

function showAlert(message) {
  const box = $('#dsa-alert');
  if (!message) {
    box.classList.add('d-none');
    return;
  }
  box.textContent = message;
  box.classList.remove('d-none');
}

// ===================================================================== LAB
async function initLab() {
  try {
    const view = await api.get('/api/dsa/demo-heap');
    labView = view;
    renderLab(view);
  } catch (err) {
    $('#lab-tree').innerHTML = `<div class="mq-empty">${escapeHtml(errorMessage(err))}</div>`;
    $('#lab-stats').innerHTML = `<div class="alert alert-danger mb-0 small" role="alert">${escapeHtml(errorMessage(err))}</div>`;
  }
}

function stopTracePlay() {
  if (labTrace.timer) {
    clearInterval(labTrace.timer);
    labTrace.timer = null;
  }
  const btn = $('#lab-trace-play');
  if (btn) btn.innerHTML = '<i class="bi bi-play-fill me-1" aria-hidden="true"></i>Play';
}

function renderLab(view) {
  labView = view;
  renderTree($('#lab-tree'), view.nodes, view.array, view.indexMap, {});
  renderArray($('#lab-array'), view, {});
  renderLabStats(view);
  renderComplexities(view);
  renderLabEntries(view);
  renderTraceList();
}

function nodeById(nodes, queueEntryId) {
  return (nodes || []).find((n) => n.queueEntryId === queueEntryId) || null;
}

/** Render an SVG binary tree from the real heap nodes. */
function renderTree(container, nodes, array, indexMap, highlight) {
  if (!nodes || nodes.length === 0) {
    container.innerHTML = '<div class="mq-empty"><i class="bi bi-tree" aria-hidden="true"></i>The heap is empty. Insert an entry to start.</div>';
    return;
  }
  const depth = (i) => Math.floor(Math.log2(i + 1));
  const maxDepth = depth(nodes.length - 1);
  const height = (maxDepth + 1) * LEVEL_H + 24;
  const positions = new Map();
  let maxLevelCount = 1;
  for (const n of nodes) {
    const d = depth(n.index);
    const firstIdx = 2 ** d - 1;
    const count = 2 ** d;
    maxLevelCount = Math.max(maxLevelCount, count);
    const posInLevel = n.index - firstIdx;
    const x = ((posInLevel + 1) / (count + 1)) * SVG_W;
    const y = d * LEVEL_H + 46;
    positions.set(n.index, { x, y });
  }

  // Edges (parent -> child)
  const edges = [];
  for (const n of nodes) {
    if (n.parentIndex === null || n.parentIndex === undefined) continue;
    const p = positions.get(n.parentIndex);
    const c = positions.get(n.index);
    if (p && c) {
      const cls = highlight.edgeIndexes && highlight.edgeIndexes.has(n.index) ? 'mq-heap-edge is-active' : 'mq-heap-edge';
      edges.push(`<line class="${cls}" x1="${p.x.toFixed(1)}" y1="${p.y.toFixed(1)}" x2="${c.x.toFixed(1)}" y2="${c.y.toFixed(1)}" />`);
    }
  }

  // Nodes
  const circles = nodes
    .map((n) => {
      const pos = positions.get(n.index);
      const lvl = Number(n.priorityLevel) || 1;
      const classes = ['mq-heap-node', `mq-heap-p${lvl}`];
      if (highlight.swap && highlight.swap.has(n.index)) classes.push('mq-heap-node-swap');
      else if (highlight.active && highlight.active.has(n.index)) classes.push('mq-heap-node-active');
      const title = `${n.queueEntryId} • ${LEVEL_NAMES[lvl] || n.priorityName} (P${lvl}) • arrival ${n.arrivalSequence} • index ${n.index}`;
      return `<g class="${classes.join(' ')}">
        <title>${escapeHtml(title)}</title>
        <circle class="mq-heap-node-circle" cx="${pos.x.toFixed(1)}" cy="${pos.y.toFixed(1)}" r="27"></circle>
        <text class="mq-heap-label" x="${pos.x.toFixed(1)}" y="${(pos.y - 1).toFixed(1)}">#${escapeHtml(n.tokenNumber)}</text>
        <text class="mq-heap-sub" x="${pos.x.toFixed(1)}" y="${(pos.y + 12).toFixed(1)}">P${lvl}</text>
      </g>`;
    })
    .join('');

  const widthAttr = nodes.length > 20 ? ' mq-heap-svg-wide' : '';
  container.innerHTML = `<svg class="mq-heap-svg${widthAttr}" viewBox="0 0 ${SVG_W} ${height}" role="img" aria-label="Binary Max Heap with ${nodes.length} nodes. Root token #${escapeHtml(nodes[0]?.tokenNumber)} with priority ${nodes[0]?.priorityLevel}.">
    ${edges.join('')}
    ${circles}
  </svg>
  <p class="mq-form-hint mb-0 mt-2">Each node shows the token number and priority level P1–P5. Hover a node for details. Root = highest priority.</p>`;
}

/** Render the level-order array representation. */
function renderArray(container, view, highlight) {
  const nodes = view.nodes || [];
  if (!nodes || nodes.length === 0) {
    container.innerHTML = '<div class="mq-empty">Array is empty.</div>';
    return;
  }
  container.innerHTML = nodes
    .map((n) => {
      const lvl = Number(n.priorityLevel) || 1;
      const classes = ['mq-array-cell', `mq-heap-p${lvl}`];
      if (highlight.swap && highlight.swap.has(n.index)) classes.push('is-swap');
      else if (highlight.active && highlight.active.has(n.index)) classes.push('is-active');
      return `<div class="${classes.join(' ')}">
        <div class="mq-array-index">index ${n.index}</div>
        <div class="mq-array-token">#${escapeHtml(n.tokenNumber)}</div>
        <div class="mq-array-prio">P${lvl}</div>
      </div>`;
    })
    .join('');
}

function renderLabStats(view) {
  const c = view.operationCounts || {};
  const comp = view.complexities || {};
  const ready = view.engine?.ready;
  const rows = [
    ['Heap size', `${view.size} / ${view.maxEntries ?? 60}`],
    ['Heap valid', view.valid ? '<span class="text-success fw-semibold">Yes</span>' : '<span class="text-danger fw-semibold">No</span>'],
    ['Demo engine', ready ? '<span class="text-success">Ready</span>' : '<span class="text-danger">Starting or unavailable</span>'],
    ['Insertions', c.inserts ?? 0],
    ['Extractions', c.extracts ?? 0],
    ['Priority updates', c.priorityUpdates ?? 0],
    ['Removals', c.removes ?? 0],
    ['Rebuilds (heapify)', c.rebuilds ?? 0],
    ['Comparisons', c.comparisons ?? 0],
    ['Swaps', c.swaps ?? 0],
    ['Trace steps', c.traceSteps ?? 0],
  ];
  $('#lab-stats').innerHTML = `
    <dl class="row mb-0 small">
      ${rows.map(([k, v]) => `<dt class="col-6">${escapeHtml(k)}</dt><dd class="col-6 text-end mb-1">${typeof v === 'string' && v.startsWith('<') ? v : escapeHtml(String(v))}</dd>`).join('')}
    </dl>
    <p class="mq-form-hint mb-0 mt-2">Counts are cumulative since the demo engine started. Complexity of insert / extract / update / remove: ${escapeHtml(comp.insert || 'O(log n)')}.</p>`;
}

function renderComplexities(view) {
  const c = view.complexities || {};
  const rows = [
    ['Insert (bubble up)', c.insert],
    ['Extract max (sift down)', c.extractMax],
    ['Peek (top)', c.peek],
    ['Update priority', c.updatePriority],
    ['Remove arbitrary entry', c.removeEntry],
    ['Build heap (heapify)', c.buildHeap],
    ['List service order (copy)', c.listOrdered],
    ['Space', c.space],
  ];
  $('#lab-complexities').innerHTML = `
    <div class="table-responsive"><table class="table table-sm mq-table mb-2">
      <thead><tr><th scope="col">Operation</th><th scope="col" class="text-end">Time</th></tr></thead>
      <tbody>${rows
        .filter(([, v]) => v)
        .map(([k, v]) => `<tr><td>${escapeHtml(k)}</td><td class="text-end"><span class="mq-kbd">${escapeHtml(v)}</span></td></tr>`)
        .join('')}</tbody>
    </table></div>
    <p class="mq-form-hint mb-0">${escapeHtml(c.tieBreak || 'Equal priority: smaller arrival sequence wins.')}</p>`;
}

function renderLabEntries(view) {
  const entries = [...(view.entries || [])].sort((a, b) => a.arrivalSequence - b.arrivalSequence);
  $('#lab-entries-count').textContent = `${entries.length} of ${view.maxEntries ?? 60} entries`;
  const tbody = $('#lab-entries-rows');
  if (entries.length === 0) {
    tbody.innerHTML = '<tr><td colspan="4" class="mq-empty">The demo heap has no entries.</td></tr>';
    return;
  }
  tbody.innerHTML = entries
    .map((e) => {
      const heapIndex = view.indexMap?.[e.queueEntryId] ?? null;
      return `<tr>
        <td><span class="mq-token">${escapeHtml(e.queueEntryId)}</span><div class="small text-body-secondary">token #${escapeHtml(e.tokenNumber)}${heapIndex !== null ? ` • heap index ${heapIndex}` : ''}</div></td>
        <td>${prioBadge(e.priorityLevel, e.priorityName || LEVEL_NAMES[e.priorityLevel])}</td>
        <td>${escapeHtml(e.arrivalSequence)}</td>
        <td class="text-end text-nowrap">
          <button type="button" class="btn btn-sm btn-outline-warning" data-action="priority" data-id="${escapeHtml(e.queueEntryId)}" aria-label="Change priority of ${escapeHtml(e.queueEntryId)}"><i class="bi bi-arrow-up-circle" aria-hidden="true"></i></button>
          <button type="button" class="btn btn-sm btn-outline-danger" data-action="remove" data-id="${escapeHtml(e.queueEntryId)}" aria-label="Remove ${escapeHtml(e.queueEntryId)} from heap"><i class="bi bi-trash" aria-hidden="true"></i></button>
        </td>
      </tr>`;
    })
    .join('');
}

// ------------------------------------------------------------- trace player
function setLabTrace(trace, actionLabel) {
  stopTracePlay();
  const steps = trace?.steps || [];
  labTrace = { steps, index: steps.length > 0 ? 0 : -1, timer: null, action: actionLabel || '', truncated: Boolean(trace?.truncated) };
  renderTraceList();
  applyTraceHighlight();
  // Auto-play the new trace so the user sees the real heap movement.
  if (steps.length > 1) startTracePlay();
}

function stepHighlight(step) {
  const active = new Set();
  const swap = new Set();
  if (!step) return { active, swap };
  const target = step.action === 'swap' || step.action === 'swap_children' ? swap : active;
  if (Number.isInteger(step.indexA) && step.indexA >= 0) target.add(step.indexA);
  if (Number.isInteger(step.indexB) && step.indexB >= 0) target.add(step.indexB);
  return { active, swap };
}

function applyTraceHighlight() {
  const step = labTrace.steps[labTrace.index] || null;
  const hl = stepHighlight(step);
  if (labView) {
    renderTree($('#lab-tree'), labView.nodes, labView.array, labView.indexMap, hl);
    renderArray($('#lab-array'), labView, hl);
  }
  const progress = $('#lab-trace-progress');
  if (labTrace.steps.length === 0) {
    progress.textContent = 'No operation yet';
  } else {
    progress.textContent = `Step ${labTrace.index + 1} of ${labTrace.steps.length}${labTrace.action ? ` • ${labTrace.action}` : ''}`;
  }
  renderTraceList();
  const prevBtn = $('#lab-trace-prev');
  const nextBtn = $('#lab-trace-next');
  if (prevBtn) prevBtn.disabled = labTrace.index <= 0;
  if (nextBtn) nextBtn.disabled = labTrace.index >= labTrace.steps.length - 1;
}

function renderTraceList() {
  const box = $('#lab-trace-list');
  if (!box) return;
  if (labTrace.steps.length === 0) {
    box.innerHTML = '<div class="mq-empty">No trace steps yet. Insert, extract, update or remove an entry to see the real C++ trace.</div>';
    return;
  }
  box.innerHTML = labTrace.steps
    .map((s, i) => `<div class="mq-trace-step ${i === labTrace.index ? 'is-current' : ''}">
      <div class="small fw-semibold">${i + 1}. ${escapeHtml(String(s.action || '').replaceAll('_', ' '))}</div>
      <div class="small text-body-secondary">${escapeHtml(s.detail || '')}</div>
    </div>`)
    .join('');
  const current = box.querySelector('.is-current');
  if (current && typeof current.scrollIntoView === 'function') {
    current.scrollIntoView({ block: 'nearest' });
  }
}

function startTracePlay() {
  stopTracePlay();
  if (labTrace.steps.length < 2) return;
  if (labTrace.index >= labTrace.steps.length - 1) labTrace.index = 0;
  const btn = $('#lab-trace-play');
  if (btn) btn.innerHTML = '<i class="bi bi-pause-fill me-1" aria-hidden="true"></i>Pause';
  applyTraceHighlight();
  labTrace.timer = setInterval(() => {
    if (labTrace.index >= labTrace.steps.length - 1) {
      stopTracePlay();
      return;
    }
    labTrace.index += 1;
    applyTraceHighlight();
    if (labTrace.index >= labTrace.steps.length - 1) stopTracePlay();
  }, 900);
}

// ------------------------------------------------------------- lab actions
async function labAction(btn, busyLabel, fn, describe) {
  showAlert('');
  setBusy(btn, true, busyLabel);
  try {
    const res = await fn();
    if (res?.view) renderLab(res.view);
    const trace = res?.trace || null;
    const summary = describe(res);
    $('#lab-trace-summary').textContent = summary;
    setLabTrace(trace, res?.operation || '');
    if (res?.view) applyTraceHighlight();
    showToast(summary);
  } catch (err) {
    showAlert(errorMessage(err));
  } finally {
    setBusy(btn, false);
  }
}

function doInsert() {
  const priorityLevel = Number($('#lab-priority').value);
  labAction(
    $('#lab-insert'),
    'Inserting…',
    () => api.post('/api/dsa/demo-heap/entries', { priorityLevel }),
    (res) =>
      `Inserted ${res.entry.queueEntryId} at priority ${res.entry.priorityLevel} (${res.entry.priorityName}). Final heap position ${res.position + 1}, heap size ${res.heapSize}. Moved up: ${res.movedUp ? 'yes' : 'no'}.`
  );
}

function doExtract() {
  labAction(
    $('#lab-extract'),
    'Extracting…',
    () => api.post('/api/dsa/demo-heap/extract', {}),
    (res) =>
      `Extracted maximum ${res.entry.queueEntryId} (priority ${res.entry.priorityLevel}, ${res.entry.priorityName}, token #${res.entry.tokenNumber}). Heap size is now ${res.heapSize}.`
  );
}

function doReset() {
  confirmDialog({
    title: 'Reset the demo heap?',
    message: 'The demo heap is rebuilt from sample priorities [1, 3, 5, 3, 4, 2, 3] with the real heapify (build heap) command. Trace, comparison and swap counters are cleared. Live queues are not touched.',
    confirmLabel: 'Reset demo heap',
    variant: 'warning',
  }).then((ok) => {
    if (!ok) return;
    labAction(
      $('#lab-reset'),
      'Rebuilding…',
      () => api.post('/api/dsa/demo-heap/reset', {}),
      (res) => `Demo heap rebuilt with ${res.view.size} sample entries. Heap valid: ${res.view.valid ? 'yes' : 'no'}.`
    );
  });
}

function openPrioModal(queueEntryId) {
  const entry = (labView?.entries || []).find((e) => e.queueEntryId === queueEntryId);
  if (!entry) return;
  priorityEntryId = queueEntryId;
  $('#lab-prio-alert').classList.add('d-none');
  $('#lab-prio-line').innerHTML = `<strong>${escapeHtml(entry.queueEntryId)}</strong> — token #${escapeHtml(entry.tokenNumber)} • current priority ${prioBadge(entry.priorityLevel, entry.priorityName)}`;
  $('#lab-prio-level').value = String(Math.min(5, entry.priorityLevel + 1));
  openModal('lab-prio-modal');
  setTimeout(() => $('#lab-prio-level').focus(), 250);
}

async function submitPrio(event) {
  event.preventDefault();
  const alertBox = $('#lab-prio-alert');
  alertBox.classList.add('d-none');
  if (!priorityEntryId) return;
  const priorityLevel = Number($('#lab-prio-level').value);
  const btn = $('#lab-prio-submit');
  setBusy(btn, true, 'Updating…');
  try {
    const res = await api.patch(`/api/dsa/demo-heap/entries/${encodeURIComponent(priorityEntryId)}/priority`, { priorityLevel });
    hideModal('lab-prio-modal');
    if (res?.view) renderLab(res.view);
    const summary = `Priority of ${res.entry.queueEntryId} changed from ${res.previousPriority} to ${res.priorityLevel}. Heap position ${res.previousPosition + 1} → ${res.position + 1}. Moved up: ${res.movedUp ? 'yes' : 'no'}. Heap size ${res.heapSize}.`;
    $('#lab-trace-summary').textContent = summary;
    setLabTrace(res.trace, 'update_priority');
    if (res?.view) applyTraceHighlight();
    showToast(summary);
  } catch (err) {
    alertBox.textContent = errorMessage(err);
    alertBox.classList.remove('d-none');
  } finally {
    setBusy(btn, false);
  }
}

async function removeEntry(queueEntryId) {
  const ok = await confirmDialog({
    title: 'Remove demo entry?',
    message: `Remove ${queueEntryId} from the isolated demo heap? The real C++ remove command deletes the entry at any index and restores the heap. Live queues are not affected.`,
    confirmLabel: 'Remove entry',
    variant: 'danger',
  });
  if (!ok) return;
  showAlert('');
  try {
    const res = await api.delete(`/api/dsa/demo-heap/entries/${encodeURIComponent(queueEntryId)}`);
    if (res?.view) renderLab(res.view);
    const summary = `Removed ${res.entry.queueEntryId} from the demo heap. Heap size is now ${res.heapSize}.`;
    $('#lab-trace-summary').textContent = summary;
    setLabTrace(res.trace, 'remove');
    if (res?.view) applyTraceHighlight();
    showToast(summary);
  } catch (err) {
    showAlert(errorMessage(err));
  }
}

// ================================================================ LIVE TAB
async function initLiveTab() {
  try {
    const data = await api.get('/api/departments');
    departments = data?.departments || [];
  } catch {
    departments = [];
  }
  fillSelect(
    $('#live-department'),
    departments.map((d) => ({ value: d.id, label: `${d.name} (${d.code}) — ${d.waitingCount} waiting` })),
    { placeholder: 'Select a department…' }
  );
  if (departments.length > 0) {
    liveDeptId = departments.find((d) => d.isActive)?.id || departments[0].id;
    $('#live-department').value = String(liveDeptId);
  }
}

function scheduleLiveRefresh() {
  if (!liveLoaded) return;
  clearTimeout(liveTimer);
  liveTimer = setTimeout(() => refreshLive(true), 900);
}

async function refreshLive(silent = false) {
  if (!liveDeptId) return;
  if (!silent) showAlert('');
  try {
    const [tree, ordered, stats, traces] = await Promise.all([
      api.get(`/api/dsa/departments/${liveDeptId}/tree`),
      api.get(`/api/dsa/departments/${liveDeptId}/ordered`),
      api.get('/api/dsa/stats'),
      api.get('/api/dsa/traces', { query: { departmentId: liveDeptId, limit: 20 } }),
    ]);
    liveLoaded = true;
    renderLiveTree(tree);
    renderLiveOrdered(ordered);
    renderLiveStats(stats, tree);
    renderLiveTraces(traces?.traces || []);
  } catch (err) {
    if (err?.name === 'AbortError') return;
    showAlert(errorMessage(err));
    if (!silent) {
      $('#live-tree').innerHTML = `<div class="mq-empty">${escapeHtml(errorMessage(err))}</div>`;
    }
  }
}

function renderLiveTree(tree) {
  $('#live-valid-badge').innerHTML = tree?.size
    ? tree.valid
      ? '<span class="badge text-bg-success">Heap valid</span>'
      : '<span class="badge text-bg-danger">Heap INVALID</span>'
    : '<span class="badge text-bg-secondary">Empty heap</span>';
  renderTree($('#live-tree'), tree.nodes, tree.array, tree.indexMap, {});
  renderArray($('#live-array'), tree, {});
}

function renderLiveOrdered(ordered) {
  const rows = ordered?.ordered || [];
  const tbody = $('#live-ordered-rows');
  if (rows.length === 0) {
    tbody.innerHTML = '<tr><td colspan="4" class="mq-empty">No waiting patients in this department.</td></tr>';
    return;
  }
  tbody.innerHTML = rows
    .map(
      (e, i) => `<tr>
        <td><span class="mq-queue-pos">${i + 1}</span></td>
        <td><span class="mq-token">${escapeHtml(e.queueEntryId)}</span></td>
        <td>${prioBadge(e.priorityLevel, e.priorityName || LEVEL_NAMES[e.priorityLevel])}</td>
        <td>${escapeHtml(e.arrivalSequence)}</td>
      </tr>`
    )
    .join('');
}

function renderLiveStats(stats, tree) {
  $('#live-sync-badge').innerHTML = stats?.inSync
    ? '<span class="badge text-bg-success">In sync</span>'
    : '<span class="badge text-bg-danger">Out of sync</span>';
  const deptName = (id) => departments.find((d) => Number(d.id) === Number(id));
  const tbody = $('#live-stats-rows');
  const rows = stats?.departments || [];
  if (rows.length === 0) {
    tbody.innerHTML = '<tr><td colspan="4" class="mq-empty">No department stats.</td></tr>';
  } else {
    tbody.innerHTML = rows
      .map((d) => {
        const info = deptName(d.departmentId);
        const sync = d.inSync && d.valid;
        return `<tr class="${Number(d.departmentId) === Number(liveDeptId) ? 'table-active' : ''}">
          <td><span class="mq-token">${escapeHtml(info?.code || `#${d.departmentId}`)}</span></td>
          <td class="text-end">${d.engineSize}</td>
          <td class="text-end">${d.dbWaiting}</td>
          <td>${sync ? '<span class="text-success">Yes</span>' : '<span class="text-danger fw-semibold">No</span>'}</td>
        </tr>`;
      })
      .join('');
  }
  const eng = stats?.engine || {};
  $('#live-meta').innerHTML = `Engine: ${escapeHtml(eng.state || 'unknown')} • heap size ${tree?.size ?? 0} • ${tree?.valid ? 'valid' : 'invalid'} • updated ${escapeHtml(new Date().toLocaleTimeString())}`;
}

function renderLiveTraces(traces) {
  const box = $('#live-traces-list');
  if (traces.length === 0) {
    box.innerHTML = '<div class="mq-empty">No operations recorded for this department yet. Call a patient or change a priority in the queue to record a real trace.</div>';
    return;
  }
  box.innerHTML = traces
    .map(
      (t) => `<button type="button" class="btn btn-link text-decoration-none text-start p-2 border rounded mb-2 d-block w-100 mq-trace-step ${t.truncated ? 'is-current' : ''}" data-trace="${escapeHtml(t.traceId)}">
        <span class="d-flex justify-content-between gap-2">
          <span class="fw-semibold small">${escapeHtml(String(t.command || '').replaceAll('_', ' '))}</span>
          <span class="small text-body-secondary text-nowrap">${fmtTime(t.capturedAt)}</span>
        </span>
        <span class="small text-body-secondary d-block">${t.stepCount} step${t.stepCount === 1 ? '' : 's'}${t.summary?.heapSize !== undefined ? ` • heap size ${escapeHtml(t.summary.heapSize)}` : ''}${t.summary?.entryCount !== undefined ? ` • ${escapeHtml(t.summary.entryCount)} entries` : ''}</span>
      </button>`
    )
    .join('');
}

async function openLiveTrace(traceId) {
  $('#live-trace-body').innerHTML = '<div class="mq-empty">Loading trace…</div>';
  openModal('live-trace-modal');
  try {
    const data = await api.get(`/api/dsa/traces/${encodeURIComponent(traceId)}`);
    const t = data.trace;
    const steps = t.steps || [];
    $('#live-trace-title').textContent = `Engine trace • ${String(t.command || '').replaceAll('_', ' ')}`;
    $('#live-trace-body').innerHTML = `
      <dl class="row small mb-3">
        <dt class="col-sm-4">Trace ID</dt><dd class="col-sm-8"><span class="mq-token">${escapeHtml(t.traceId)}</span></dd>
        <dt class="col-sm-4">Department</dt><dd class="col-sm-8">${escapeHtml(departments.find((d) => Number(d.id) === Number(t.departmentId))?.name || `#${t.departmentId}`)}</dd>
        <dt class="col-sm-4">Captured</dt><dd class="col-sm-8">${escapeHtml(String(t.capturedAt || '').replace('T', ' ').slice(0, 19))} UTC</dd>
        <dt class="col-sm-4">Steps</dt><dd class="col-sm-8">${t.stepCount}${t.truncated ? ' (trace truncated by the engine limit)' : ''}</dd>
      </dl>
      <div class="d-flex flex-column gap-1">
        ${steps
          .map(
            (s, i) => `<div class="mq-trace-step">
              <div class="small fw-semibold">${i + 1}. ${escapeHtml(String(s.action || '').replaceAll('_', ' '))}</div>
              <div class="small text-body-secondary">${escapeHtml(s.detail || '')}</div>
            </div>`
          )
          .join('')}
      </div>`;
  } catch (err) {
    $('#live-trace-body').innerHTML = `<div class="alert alert-danger mb-0" role="alert">${escapeHtml(errorMessage(err))}</div>`;
  }
}

// =================================================================== events
function bindEvents() {
  $('#lab-insert').addEventListener('click', doInsert);
  $('#lab-extract').addEventListener('click', doExtract);
  $('#lab-reset').addEventListener('click', doReset);
  $('#lab-prio-form').addEventListener('submit', submitPrio);
  $('#lab-trace-prev').addEventListener('click', () => {
    stopTracePlay();
    if (labTrace.index > 0) {
      labTrace.index -= 1;
      applyTraceHighlight();
    }
  });
  $('#lab-trace-next').addEventListener('click', () => {
    stopTracePlay();
    if (labTrace.index < labTrace.steps.length - 1) {
      labTrace.index += 1;
      applyTraceHighlight();
    }
  });
  $('#lab-trace-play').addEventListener('click', () => {
    if (labTrace.timer) {
      stopTracePlay();
    } else {
      startTracePlay();
    }
  });
  $('#lab-entries-rows').addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-action]');
    if (!btn) return;
    const id = btn.dataset.id;
    if (btn.dataset.action === 'priority') openPrioModal(id);
    else if (btn.dataset.action === 'remove') removeEntry(id);
  });

  $('#live-department').addEventListener('change', () => {
    liveDeptId = Number($('#live-department').value) || null;
    refreshLive();
  });
  $('#live-refresh').addEventListener('click', () => refreshLive());
  $('#live-traces-refresh').addEventListener('click', () => refreshLive(true));
  $('#live-traces-list').addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-trace]');
    if (btn) openLiveTrace(btn.dataset.trace);
  });
  $('#tab-btn-live').addEventListener('shown.bs.tab', () => {
    if (liveDeptId) refreshLive();
  });
  // Pause animation when the user leaves the page.
  window.addEventListener('beforeunload', stopTracePlay);
}

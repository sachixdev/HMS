// Integration test: the persistent C++ engine as a child process.
// Sends one NDJSON session (commands + malformed input) over stdin and checks
// every response line on stdout, including recovery after errors.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const exeName = process.platform === 'win32' ? 'mediqueue_engine.exe' : 'mediqueue_engine';
const ENGINE = process.env.ENGINE_PATH
  ? path.resolve(ROOT, process.env.ENGINE_PATH)
  : path.join(ROOT, 'cpp-engine', 'build', exeName);

const entry = (departmentId, queueEntryId, priorityLevel, arrivalSequence, tokenNumber, patientId = 7, visitId = 9) => ({
  departmentId, queueEntryId, priorityLevel, arrivalSequence, tokenNumber, patientId, visitId,
});
const req = (id, command, payload = {}) => JSON.stringify({ id, command, payload });

function runSession(lines) {
  return new Promise((resolve, reject) => {
    const child = spawn(ENGINE, [], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
    child.stdin.on('error', () => { /* engine closes stdin after shutdown */ });
    for (const line of lines) child.stdin.write(`${line}\n`);

    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('Engine did not exit within 15 seconds after shutdown.'));
    }, 15000);
    child.on('error', (err) => { clearTimeout(timer); reject(err); });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code, stdout, stderr });
    });
  });
}

test('persistent engine handles a full NDJSON session and recovers from errors', async (t) => {
  if (!fs.existsSync(ENGINE)) {
    t.skip(`Engine binary not found at ${ENGINE}. Run "npm run engine:build" first.`);
    return;
  }

  const A = entry(1, 'A', 1, 1, 1, 11, 21);
  const B = entry(1, 'B', 3, 2, 2, 12, 22);
  const C = entry(1, 'C', 5, 3, 3, 13, 23);
  const D = entry(1, 'D', 3, 4, 4, 14, 24);
  const E = entry(1, 'E', 4, 5, 5, 15, 25);

  const lines = [
    req('h-1', 'health'),                                             // 0
    req('i-1', 'insert', A),                                          // 1
    req('i-2', 'insert', B),                                          // 2
    req('i-3', 'insert', C),                                          // 3
    req('i-4', 'insert', D),                                          // 4
    req('i-5', 'insert', E),                                          // 5
    req('ord-1', 'list_ordered', { departmentId: 1 }),                // 6
    req('esc-1', 'update_priority', { departmentId: 1, queueEntryId: 'A', priorityLevel: 5 }), // 7
    req('snap-1', 'heap_snapshot', { departmentId: 1 }),              // 8
    req('ext-1', 'extract', { departmentId: 1 }),                     // 9
    req('has-1', 'contains', { departmentId: 2, queueEntryId: 'A' }), // 10
    req('i-6', 'insert', entry(2, 'X', 2, 10, 1, 31, 41)),            // 11
    req('peek-2', 'peek', { departmentId: 2 }),                       // 12
    req('esc-bad', 'update_priority', { departmentId: 1, queueEntryId: 'A', priorityLevel: 9 }), // 13
    req('peek-empty', 'peek', { departmentId: 9 }),                   // 14
    req('u-1', 'make_coffee'),                                        // 15
    '{this is not valid json',                                        // 16
    req('h-2', 'health'),                                             // 17
    req('rb-1', 'rebuild', { departmentId: 3, entries: [entry(3, 'R1', 2, 5, 1), entry(3, 'R2', 5, 6, 2), entry(3, 'R3', 1, 7, 3)] }), // 18
    req('rs-1', 'reset', { departmentId: 3 }),                        // 19
    req('st-1', 'stats'),                                             // 20
    req('rm-1', 'remove', { departmentId: 2, queueEntryId: 'X' }),    // 21
    req('bye', 'shutdown'),                                           // 22
  ];

  const { exitCode, stdout, stderr } = await runSession(lines);

  assert.equal(exitCode, 0, `Engine exited with ${exitCode}. stderr: ${stderr}`);
  assert.ok(stderr.includes('mediqueue-engine'), 'banner must go to stderr');

  // stdout is clean NDJSON: exactly one JSON object per line, nothing else.
  const rawLines = stdout.split('\n').filter((line) => line.trim() !== '');
  assert.equal(rawLines.length, lines.length, `expected ${lines.length} response lines, got ${rawLines.length}`);
  assert.ok(!stdout.includes('\r'), 'stdout must use "\\n" line endings only');
  const r = rawLines.map((line) => JSON.parse(line));

  // Every response carries the matching id and a boolean success flag.
  const expectedIds = ['h-1', 'i-1', 'i-2', 'i-3', 'i-4', 'i-5', 'ord-1', 'esc-1', 'snap-1', 'ext-1', 'has-1',
    'i-6', 'peek-2', 'esc-bad', 'peek-empty', 'u-1', null, 'h-2', 'rb-1', 'rs-1', 'st-1', 'rm-1', 'bye'];
  for (let i = 0; i < r.length; i++) {
    assert.deepEqual(r[i].id, expectedIds[i], `response ${i} id`);
    assert.equal(typeof r[i].success, 'boolean', `response ${i} success flag`);
    if (r[i].success) assert.ok(r[i].result !== undefined && r[i].error === undefined);
    else assert.ok(r[i].error && r[i].result === undefined);
  }
  // Responses are processed strictly in request order.
  for (let i = 0; i < r.length; i++) assert.equal(r[i].id, expectedIds[i]);

  // 0 health
  assert.equal(r[0].result.status, 'ok');
  assert.equal(r[0].result.protocolVersion, 2);
  assert.equal(r[0].result.cppStandard, 'C++17');
  assert.equal(r[0].result.totalEntries, 0);
  assert.equal(r[0].result.heapValid, true);

  // 1-5 inserts into department 1
  for (let i = 1; i <= 5; i++) {
    assert.equal(r[i].success, true);
    assert.equal(r[i].result.departmentId, 1);
    assert.ok(Array.isArray(r[i].result.trace.steps));
  }
  assert.equal(r[5].result.heapSize, 5);

  // 6 ordered queue: C, E, B, D, A
  assert.deepEqual(r[6].result.ordered.map((e) => e.queueEntryId), ['C', 'E', 'B', 'D', 'A']);

  // 7 escalate A to 5 -> root
  assert.equal(r[7].result.previousPriority, 1);
  assert.equal(r[7].result.movedUp, true);
  assert.equal(r[7].result.position, 0);
  assert.ok(r[7].result.trace.steps.some((s) => s.action === 'swap'));
  assert.ok(r[7].result.trace.steps.some((s) => s.action === 'heapify_up'));

  // 8 heap snapshot: real array, parent-child links, index map
  const snap = r[8].result;
  assert.equal(snap.size, 5);
  assert.equal(snap.valid, true);
  assert.deepEqual(snap.array, ['A', 'C', 'B', 'E', 'D']);
  assert.equal(snap.nodes[0].queueEntryId, 'A');
  assert.equal(snap.nodes[0].parentIndex, null);
  assert.equal(snap.nodes[0].leftChildId, 'C');
  assert.equal(snap.nodes[0].tokenNumber, 1);
  assert.equal(snap.nodes[0].arrivalSequence, 1);
  assert.equal(snap.nodes[1].parentId, 'A');
  assert.equal(snap.nodes[1].parentIndex, 0);
  for (let i = 0; i < snap.nodes.length; i++) assert.equal(snap.indexMap[snap.nodes[i].queueEntryId], i);

  // 9 extract returns A (after escalation), heap shrinks
  assert.equal(r[9].result.entry.queueEntryId, 'A');
  assert.equal(r[9].result.heapSize, 4);

  // 10-12 department isolation
  assert.equal(r[10].result.contains, false);
  assert.equal(r[11].result.heapSize, 1);
  assert.equal(r[12].result.entry.queueEntryId, 'X');
  assert.equal(r[12].result.heapSize, 1);

  // 13-16 structured errors
  assert.equal(r[13].error.code, 'INVALID_PRIORITY');
  assert.equal(r[14].error.code, 'QUEUE_EMPTY');
  assert.equal(r[15].error.code, 'UNKNOWN_COMMAND');
  assert.equal(r[16].error.code, 'INVALID_JSON');

  // 17 engine is still alive after all errors
  assert.equal(r[17].success, true);
  assert.equal(r[17].result.totalEntries, 5); // 4 in department 1 + 1 in department 2

  // 18-19 rebuild + reset
  assert.equal(r[18].result.heapSize, 3);
  assert.ok(r[18].result.trace.steps.some((s) => s.action === 'build_start'));
  assert.equal(r[19].result.cleared, 3);

  // 20 stats
  assert.equal(r[20].result.totalEntries, 5);
  assert.equal(r[20].result.departmentCount, 3);
  assert.equal(r[20].result.heapValid, true);
  const dept1 = r[20].result.departments.find((d) => d.departmentId === 1);
  assert.equal(dept1.size, 4);
  assert.equal(dept1.top.queueEntryId, 'C');
  const dept3 = r[20].result.departments.find((d) => d.departmentId === 3);
  assert.equal(dept3.size, 0);
  assert.equal(dept3.top, null);

  // 21 remove + 22 shutdown
  assert.equal(r[21].result.removed.queueEntryId, 'X');
  assert.equal(r[21].result.heapSize, 0);
  assert.equal(r[22].success, true);
  assert.equal(r[22].result.shuttingDown, true);
});

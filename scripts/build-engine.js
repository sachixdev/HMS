#!/usr/bin/env node
// ----------------------------------------------------------------------------
// MediQueue - build and test the C++17 scheduling engine
// Prefers CMake (the documented build system). When CMake is not installed,
// falls back to calling g++ directly with the same sources and flags.
// Output: cpp-engine/build/mediqueue_engine(.exe) and mediqueue_engine_tests(.exe)
// Usage: npm run engine:build
// ----------------------------------------------------------------------------
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENGINE_DIR = path.join(ROOT, 'cpp-engine');
const BUILD_DIR = path.join(ENGINE_DIR, 'build');
const EXE = process.platform === 'win32' ? '.exe' : '';

const CORE_SOURCES = [
  'src/models/PatientQueueEntry.cpp',
  'src/heap/MaxHeap.cpp',
  'src/queue/DepartmentQueueManager.cpp',
  'src/protocol/ProtocolHandler.cpp',
].map((p) => path.join(ENGINE_DIR, p));

const TEST_SOURCES = [
  'test_main.cpp',
  'test_max_heap.cpp',
  'test_department_manager.cpp',
  'test_protocol.cpp',
  'test_randomized.cpp',
  'test_scenarios.cpp',
].map((p) => path.join(ENGINE_DIR, 'tests', p));

function run(command, args, options = {}) {
  return spawnSync(command, args, { stdio: 'inherit', cwd: ROOT, ...options });
}

function hasCommand(command, args = ['--version']) {
  const result = spawnSync(command, args, { stdio: 'ignore' });
  return result.status === 0;
}

function buildWithCmake() {
  console.log('[engine:build] Building with CMake...');
  let result = run('cmake', ['-S', ENGINE_DIR, '-B', BUILD_DIR, '-DCMAKE_BUILD_TYPE=Release']);
  if (result.status !== 0) return false;
  result = run('cmake', ['--build', BUILD_DIR, '--config', 'Release']);
  if (result.status !== 0) return false;
  const ctest = spawnSync('ctest', ['--test-dir', BUILD_DIR, '-C', 'Release', '--output-on-failure'], {
    stdio: 'inherit',
    cwd: ROOT,
  });
  return ctest.status === 0;
}

function buildWithGpp() {
  console.log('[engine:build] CMake not found. Falling back to direct g++ build...');
  fs.mkdirSync(BUILD_DIR, { recursive: true });
  const flags = [
    '-std=c++17', '-O2', '-Wall', '-Wextra', '-Wpedantic',
    `-I${path.join(ENGINE_DIR, 'include')}`,
    '-isystem', path.join(ENGINE_DIR, 'third_party'),
  ];

  let result = run('g++', [
    ...flags,
    ...CORE_SOURCES,
    path.join(ENGINE_DIR, 'src', 'main.cpp'),
    '-o', path.join(BUILD_DIR, `mediqueue_engine${EXE}`),
  ]);
  if (result.status !== 0) return false;

  result = run('g++', [
    ...flags,
    `-I${path.join(ENGINE_DIR, 'tests')}`,
    ...CORE_SOURCES,
    ...TEST_SOURCES,
    '-o', path.join(BUILD_DIR, `mediqueue_engine_tests${EXE}`),
  ]);
  if (result.status !== 0) return false;

  result = run(path.join(BUILD_DIR, `mediqueue_engine_tests${EXE}`));
  return result.status === 0;
}

let ok = false;
if (hasCommand('cmake')) {
  ok = buildWithCmake();
  if (!ok && hasCommand('g++')) {
    console.warn('[engine:build] CMake build failed. Trying direct g++ fallback...');
    ok = buildWithGpp();
  }
} else if (hasCommand('g++')) {
  ok = buildWithGpp();
} else {
  console.error('[engine:build] ERROR: Neither cmake nor g++ was found on PATH.');
  console.error('  Install CMake and a C++17 compiler (for example MSYS2 MinGW-w64) and try again.');
}

if (!ok) {
  console.error('[engine:build] Build FAILED.');
  process.exit(1);
}
console.log(`[engine:build] OK -> ${path.relative(ROOT, path.join(BUILD_DIR, `mediqueue_engine${EXE}`))}`);

// Administrator Portal entry point — mounts shared shell & dispatches to all 16 pages.
import { mountPortal, setLoading, showError } from './portal-shell.js';
import { ADMIN_CORE_PAGES } from './portal-admin-core.js';
import { ADMIN_OPS_PAGES } from './portal-admin-ops.js';

const PAGE_TITLES = {
  dashboard: ['Administrator Dashboard', ['Dashboard']],
  patients: ['Patient Management', ['Patient Management']],
  doctors: ['Doctor Management', ['Doctor Management']],
  departments: ['Department Management', ['Departments']],
  appointments: ['Appointment Management', ['Appointments']],
  'check-in': ['Check-in & Token Generation', ['Check-in & Tokens']],
  queue: ['Priority Queue Management', ['Priority Queues']],
  emergency: ['Emergency Queue', ['Emergency Queue']],
  consultations: ['Consultation Management', ['Consultations']],
  records: ['Medical Records Management', ['Medical Records']],
  display: ['Live Token Display', ['Live Token Display']],
  dsa: ['DSA Visualizer (C++ Max Heap)', ['DSA Visualizer']],
  analytics: ['Analytics & Reports', ['Analytics & Reports']],
  notifications: ['Notifications & Announcements', ['Notifications']],
  'audit-logs': ['Audit Logs', ['Audit Logs']],
  settings: ['Profile & System Settings', ['Profile & Settings']],
};

const ALL_PAGES = { ...ADMIN_CORE_PAGES, ...ADMIN_OPS_PAGES };
const page = document.body.dataset.page || 'dashboard';
const [title, crumbs] = PAGE_TITLES[page] || ['Administrator Portal', []];

const ctx = await mountPortal({ role: 'ADMIN', activePage: page, title, crumbs });
if (ctx) {
  const { user, main, refreshNotifs } = ctx;
  const run = ALL_PAGES[page];
  if (run) {
    setLoading(main);
    try { await run(main, user, refreshNotifs); } catch (err) { showError(main, err); }
  }
}

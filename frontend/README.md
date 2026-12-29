# MediQueue frontend

Multi-page static app served by the backend at `/` (Express static handler).
No build step. No CDN. CSP is self-only, so every page avoids inline scripts,
inline styles (`style="..."`) and inline event handlers.

## Files

- `index.html` + `js/login.js` — login page, role-based redirect.
- `dashboard.html` + `js/dashboard.js` — stat cards, workload/priority/trend charts, live department snapshot.
- `patients.html` + `js/patients.js` — search, pagination, patient details, registration, separate visit + check-in.
- `queue.html` + `js/queue.js` — department queue, next-patient peek, call next, priority change, start/complete/requeue/transfer/cancel, history.
- `emergency.html` + `js/emergency.js` — Emergency (EMER) queue and escalation demonstration through the real C++ engine.
- `doctors.html` + `js/doctors.js` — doctor directory, add doctor (ADMIN), availability toggle, weekly schedule.
- `appointments.html` + `js/appointments.js` — filters, booking with real free slots, reschedule, cancel, check-in, no-show.
- `dsa.html` + `js/dsa.js` — Priority Queue Lab: isolated demo heap (SVG tree, array, animated real trace, counters, complexities) and live hospital heaps with reconciliation view and trace history.
- `records.html` + `js/records.js` — medical records (DOCTOR/NURSE): list, view, create, edit.
- `analytics.html` + `js/analytics.js` — date-range analytics, charts, doctor workload, authorised CSV exports.
- `settings.html` + `js/settings.js` — ADMIN: staff accounts, password reset, department activation, audit log.
- `display.html` + `js/display.js` — public live token display (no login): sanitised tokens only, Socket.IO updates, connection-loss indicator, polling fallback.
- `css/app.css` — shared design system (navy/teal palette, light/dark, sidebar, topbar, cards, tables, badges, heap/display styles).
- `js/api.js` — central API client: tab-scoped bearer token, credentialless requests, no-store responses, error envelope, 401 redirect, abort support, CSV download.
- `js/ui.js` — shared shell (sidebar, topbar, breadcrumbs, engine pill, notifications, profile menu, disclaimer), helpers, toasts, dialogs, Socket.IO.
- `js/theme-init.js` — applies the system light/dark preference before first paint; theme and sidebar choices are not persisted.

## Roles

- ADMIN: all pages, settings, add doctors/staff, analytics, DSA lab.
- RECEPTIONIST: dashboard, patients, appointments, queue, emergency, doctors, analytics (no records, no DSA lab, no settings).
- DOCTOR: queue, emergency, doctors (own availability), records, DSA lab, analytics.
- NURSE: queue, emergency, doctors, records, DSA lab; dashboard shows a live department snapshot.

## Notes

- The DSA lab uses an isolated demo C++ engine process (`/api/dsa/demo-heap*`); it never changes live queues.
- The display page receives only sanitised public payloads (`/api/public/display`) and never shows patient names.
- All data is fictional. This is an academic prototype, not for clinical use.

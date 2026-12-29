import { createAppConnection, describeTarget } from './lib.js';

const conn = await createAppConnection();
const q = (sql, p = []) => conn.execute(sql, p);

const rows = await q(`SELECT
  (SELECT COUNT(*) FROM queue_entries) AS queue_entries,
  (SELECT COUNT(*) FROM queue_entries WHERE status = 'WAITING') AS waiting,
  (SELECT COUNT(*) FROM visits) AS visits,
  (SELECT COUNT(*) FROM appointments) AS appointments,
  (SELECT COUNT(*) FROM medical_records) AS medical_records,
  (SELECT COUNT(*) FROM priority_change_history) AS priority_changes
`);

console.log(describeTarget());
console.log(rows[0]);

await conn.end();

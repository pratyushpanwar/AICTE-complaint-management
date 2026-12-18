const test = require('node:test');
const assert = require('node:assert/strict');
const pool = require('../config/db');
const { updateComplaintStatus } = require('../controllers/complaintController');

test('status change rolls back when action history insert fails', async () => {
  const statements = [];
  const originalConnect = pool.connect;
  pool.connect = async () => ({
    query: async (sql) => {
      const normalized = sql.trim().replace(/\s+/g, ' ');
      statements.push(normalized);
      if (normalized === 'SELECT c.id, c.case_id, c.status, c.assigned_bureau, c.assigned_officer, c.next_action, i.region FROM complaints c JOIN institutions i ON i.id = c.institution_id WHERE c.id = $1 FOR UPDATE OF c') {
        return { rows: [{ id: 9, case_id: 'CASE-TEST', status: 'pending', assigned_bureau: 'RB', assigned_officer: null, next_action: null, region: 'North' }] };
      }
      if (normalized.startsWith('UPDATE complaints')) return { rows: [{ id: 9, case_id: 'CASE-TEST', status: 'under_process' }] };
      if (normalized.startsWith('INSERT INTO action_history')) throw new Error('simulated history insert failure');
      return { rows: [], rowCount: 0 };
    },
    release() {},
  });

  const req = { params: { id: '9' }, body: { status: 'under_process' }, user: { id: 1, role: 'admin' } };
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  let forwardedError;
  try {
    await updateComplaintStatus(req, res, (error) => { forwardedError = error; });
  } finally {
    pool.connect = originalConnect;
  }

  assert.match(forwardedError?.message || '', /simulated history insert failure/);
  assert.ok(statements.includes('ROLLBACK'));
  assert.ok(!statements.includes('COMMIT'));
});

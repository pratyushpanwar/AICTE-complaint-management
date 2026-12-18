const test = require('node:test');
const assert = require('node:assert/strict');
const pool = require('../config/db');
const { getDashboardSummary, buildSummaryQuery } = require('../controllers/dashboardController');
const { authenticate } = require('../middleware/auth');
const dashboardRouter = require('../routes/dashboard');

const roles = [
  { user: { role: 'admin' }, where: null, values: [] },
  { user: { role: 'senior_management' }, where: null, values: [] },
  { user: { role: 'rb_officer' }, where: "WHERE c.assigned_bureau = 'RB'", values: [] },
  { user: { role: 'pgrc_officer' }, where: "WHERE c.assigned_bureau = 'PGRC'", values: [] },
  { user: { role: 'bureau_officer', bureau_cell: 'AB' }, where: 'WHERE c.assigned_bureau = $1', values: ['AB'] },
  { user: { role: 'regional_officer', region: 'North' }, where: 'WHERE i.region = $1', values: ['North'] },
];

test('builds every role scope into the scoped SQL population', () => {
  for (const role of roles) {
    const query = buildSummaryQuery(role.user);
    assert.match(query.text, /WITH scoped_complaints AS/);
    assert.match(query.text, /FROM complaints c\s+JOIN institutions i ON i.id = c.institution_id/);
    assert.deepEqual(query.values, role.values);
    if (role.where) assert.ok(query.text.includes(role.where), `${role.user.role} visibility scope missing`);
    else assert.doesNotMatch(query.text, /WHERE c\.assigned_bureau|WHERE i\.region/);
  }
});

test('calculates active, disposed, due-soon and overdue aggregates in SQL from one scoped population', () => {
  const { text } = buildSummaryQuery({ role: 'admin' });
  assert.equal((text.match(/FROM scoped_complaints/g) || []).length, 2);
  assert.match(text, /COUNT\(\*\)::integer AS total_complaints/);
  assert.match(text, /COUNT\(\*\) FILTER \(WHERE status <> 'disposed'\)::integer AS active_complaints/);
  assert.match(text, /COUNT\(\*\) FILTER \(WHERE status = 'disposed'\)::integer AS disposed_complaints/);
  assert.match(text, /expected_disposal_date >= CURRENT_DATE\s+AND expected_disposal_date <= CURRENT_DATE \+ 7/);
  assert.match(text, /expected_disposal_date < CURRENT_DATE/);
  assert.match(text, /status <> 'disposed'[\s\S]*expected_disposal_date/);
  assert.match(text, /LEFT JOIN scoped_complaints sc ON sc\.status = categories\.value/);
  assert.match(text, /LEFT JOIN scoped_complaints sc ON sc\.priority = categories\.value/);
  assert.match(text, /COALESCE\([\s\S]*'\[\]'::jsonb\)/);
});

test('returns numeric aggregate values and all requested breakdowns', async () => {
  const originalQuery = pool.query;
  const dbSummary = {
    total_complaints: 12,
    active_complaints: 9,
    disposed_complaints: 3,
    due_within_7_days: 2,
    overdue_complaints: 1,
    status_breakdown: [
      { status: 'pending', count: 2 }, { status: 'under_process', count: 3 },
      { status: 'transferred', count: 1 }, { status: 'escalated', count: 3 }, { status: 'disposed', count: 3 },
    ],
    bureau_breakdown: [{ bureau: 'RB', count: 7 }, { bureau: 'PGRC', count: 5 }],
    priority_breakdown: [
      { priority: 'low', count: 1 }, { priority: 'normal', count: 6 },
      { priority: 'high', count: 4 }, { priority: 'urgent', count: 1 },
    ],
  };
  let calledWith;
  pool.query = async (sql, values) => { calledWith = { sql, values }; return { rows: [dbSummary] }; };
  const res = { json(body) { this.body = body; return this; } };
  let forwardedError;
  try {
    await getDashboardSummary({ user: { role: 'bureau_officer', bureau_cell: 'RB' } }, res, (error) => { forwardedError = error; });
  } finally { pool.query = originalQuery; }
  assert.equal(forwardedError, undefined);
  assert.deepEqual(calledWith.values, ['RB']);
  assert.deepEqual(res.body.summary, dbSummary);
  for (const key of ['total_complaints', 'active_complaints', 'disposed_complaints', 'due_within_7_days', 'overdue_complaints']) {
    assert.equal(typeof res.body.summary[key], 'number');
  }
});

test('SQL returns zero-count status and priority categories for an empty population', async () => {
  const query = buildSummaryQuery({ role: 'admin' });
  assert.match(query.text, /status_categories\(value, sort_order\) AS \(VALUES/);
  assert.match(query.text, /priority_categories\(value, sort_order\) AS \(VALUES/);
  assert.match(query.text, /COUNT\(sc\.status\)::integer AS count/);
  assert.match(query.text, /COUNT\(sc\.priority\)::integer AS count/);
  assert.match(query.text, /COALESCE\([\s\S]*'\[\]'::jsonb\)/);
});

test('dashboard summary route requires authentication', (t) => {
  assert.equal(dashboardRouter.stack[0].handle, authenticate);
  let statusCode;
  let body;
  authenticate({ get: () => undefined }, {
    status(code) { statusCode = code; return this; },
    json(value) { body = value; return this; },
  }, () => assert.fail('Unauthenticated request must not continue.'));
  assert.equal(statusCode, 401);
  assert.match(body.message, /Authentication required/);
});

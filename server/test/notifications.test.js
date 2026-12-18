const test = require('node:test');
const assert = require('node:assert/strict');
const pool = require('../config/db');
const notificationController = require('../controllers/notificationController');
const { updateComplaintStatus } = require('../controllers/complaintController');
const {
  createEventNotification,
  registrationNotificationEvents,
  complaintActionNotificationEvents,
} = require('../services/notificationService');

test('registration and status events target only the assigned officer', () => {
  assert.deepEqual(registrationNotificationEvents({ eventId: 1, userId: 12, complaintId: 9, caseId: 'CASE-A' }).map((event) => [event.userId, event.type]), [[12, 'assignment']]);
  assert.deepEqual(registrationNotificationEvents({ eventId: 1, userId: null, complaintId: 9, caseId: 'CASE-A' }), []);
  const status = complaintActionNotificationEvents({ eventId: 2, complaintId: 9, caseId: 'CASE-A', oldOfficerId: 12, newOfficerId: 12, status: 'under_process' });
  assert.deepEqual(status.map((event) => [event.userId, event.type]), [[12, 'status_change']]);
  const escalation = complaintActionNotificationEvents({ eventId: 3, complaintId: 9, caseId: 'CASE-A', oldOfficerId: 12, newOfficerId: 12, status: 'escalated' });
  assert.deepEqual(escalation.map((event) => [event.userId, event.type]), [[12, 'escalation']]);
});

test('transfer events notify prior and incoming assignees, with assignment to the incoming officer', () => {
  const events = complaintActionNotificationEvents({ eventId: 4, complaintId: 9, caseId: 'CASE-A', oldOfficerId: 12, newOfficerId: 13, status: 'transferred', bureau: 'PGRC' });
  assert.deepEqual(events.map((event) => [event.userId, event.type]), [[12, 'transfer'], [13, 'transfer'], [13, 'assignment']]);
  assert.deepEqual(complaintActionNotificationEvents({ eventId: 5, complaintId: 9, caseId: 'CASE-A', oldOfficerId: null, newOfficerId: null, status: 'transferred', bureau: 'PGRC' }), []);
});

test('separate persisted history events allow legitimate repeats; same dedupe key inserts once', async () => {
  const keys = new Set();
  const client = { async query(sql, params) {
    assert.match(sql, /ON CONFLICT \(dedupe_key\) DO NOTHING/);
    const key = params[4];
    if (keys.has(key)) return { rowCount: 0, rows: [] };
    keys.add(key);
    return { rowCount: 1, rows: [{ id: keys.size }] };
  } };
  const event = { userId: 12, complaintId: 9, type: 'status_change', message: 'Status changed' };
  assert.equal(await createEventNotification(client, { ...event, eventId: 21 }), true);
  assert.equal(await createEventNotification(client, { ...event, eventId: 21 }), false);
  assert.equal(await createEventNotification(client, { ...event, eventId: 22 }), true);
});

function mockResponse() {
  return { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}

test('list, count and read operations scope queries to the logged-in user and paginate', async () => {
  const originalQuery = pool.query;
  const calls = [];
  pool.query = async (sql, params) => {
    calls.push({ sql: sql.replace(/\s+/g, ' '), params });
    if (sql.includes('COUNT(*)::integer AS total')) return { rows: [{ total: 31 }] };
    if (sql.includes('unread_count')) return { rows: [{ unread_count: 3 }] };
    if (sql.includes('UPDATE notifications')) return { rowCount: 1, rows: [{ id: Number(params[0]), user_id: 7, is_read: true }] };
    return { rows: [{ id: 3, user_id: 7 }], rowCount: 1 };
  };
  try {
    let res = mockResponse();
    await notificationController.listNotifications({ user: { id: 7 }, query: { page: '2', limit: '10' } }, res, assert.fail);
    assert.equal(res.body.pagination.has_more, true);
    assert.deepEqual(calls[0].params, [7, 10, 10]);
    assert.match(calls[0].sql, /WHERE user_id = \$1/);
    res = mockResponse();
    await notificationController.getUnreadCount({ user: { id: 7 } }, res, assert.fail);
    assert.equal(res.body.unread_count, 3);
    res = mockResponse();
    await notificationController.markNotificationRead({ user: { id: 7 }, params: { id: '3' } }, res, assert.fail);
    assert.deepEqual(calls.at(-1).params, [3, 7]);
    assert.match(calls.at(-1).sql, /id = \$1 AND user_id = \$2/);
    res = mockResponse();
    await notificationController.markAllNotificationsRead({ user: { id: 7 } }, res, assert.fail);
    assert.deepEqual(calls.at(-1).params, [7]);
    assert.match(calls.at(-1).sql, /WHERE user_id = \$1/);
  } finally { pool.query = originalQuery; }
});

test('a notification insertion error rolls back the complaint status and history transaction', async () => {
  const statements = [];
  const originalConnect = pool.connect;
  pool.connect = async () => ({
    async query(sql) {
      const normalized = sql.trim().replace(/\s+/g, ' ');
      statements.push(normalized);
      if (normalized.startsWith('SELECT c.id, c.case_id')) return { rows: [{ id: 9, case_id: 'CASE-A', status: 'pending', assigned_bureau: 'RB', assigned_officer: 12, next_action: null, region: 'North' }], rowCount: 1 };
      if (normalized.startsWith('UPDATE complaints')) return { rows: [{ id: 9, case_id: 'CASE-A', status: 'under_process', assigned_bureau: 'RB', assigned_officer: 12 }], rowCount: 1 };
      if (normalized.startsWith('INSERT INTO action_history')) return { rows: [{ id: 90 }], rowCount: 1 };
      if (normalized.startsWith('INSERT INTO notifications')) throw new Error('simulated notification insert failure');
      return { rows: [], rowCount: 0 };
    },
    release() {},
  });
  let forwarded;
  try {
    await updateComplaintStatus({ params: { id: '9' }, body: { status: 'under_process' }, user: { id: 1, role: 'admin' } }, mockResponse(), (error) => { forwarded = error; });
  } finally { pool.connect = originalConnect; }
  assert.match(forwarded?.message || '', /simulated notification insert failure/);
  assert.ok(statements.includes('ROLLBACK'));
  assert.ok(!statements.includes('COMMIT'));
});

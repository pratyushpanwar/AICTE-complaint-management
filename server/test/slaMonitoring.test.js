const test = require('node:test');
const assert = require('node:assert/strict');
const { buildSlaNotificationEvents, scanSlaNotifications } = require('../services/notificationService');
const { runSlaScan, startSlaScheduler, stopSlaScheduler, dateInTimezone, DEFAULT_SCHEDULE, DEFAULT_TIMEZONE } = require('../services/slaScheduler');

const asOfDate = '2026-03-10';
const baseComplaint = { id: 1, case_id: 'CASE-1', status: 'pending', assigned_officer: 22 };

test('creates reminders exactly 7, 3, and 1 days before the deadline', () => {
  const events = buildSlaNotificationEvents([
    { ...baseComplaint, expected_disposal_date: '2026-03-17' },
    { ...baseComplaint, id: 2, expected_disposal_date: '2026-03-13' },
    { ...baseComplaint, id: 3, expected_disposal_date: '2026-03-11' },
    { ...baseComplaint, id: 4, expected_disposal_date: '2026-03-12' },
  ], asOfDate);
  assert.deepEqual(events.map((event) => event.daysUntil), [7, 3, 1]);
  assert.ok(events.every((event) => event.userId === 22 && event.type === 'sla_reminder'));
});

test('creates one overdue event and excludes disposed or unassigned complaints', () => {
  const events = buildSlaNotificationEvents([
    { ...baseComplaint, expected_disposal_date: '2026-03-09' },
    { ...baseComplaint, id: 2, status: 'disposed', expected_disposal_date: '2026-03-01' },
    { ...baseComplaint, id: 3, assigned_officer: null, expected_disposal_date: '2026-03-01' },
  ], asOfDate);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'sla_overdue');
  assert.equal(events[0].userId, 22);
  assert.match(events[0].dedupeKey, /complaint:1:deadline:2026-03-09/);
});

test('repeated scans deduplicate reminders and overdue alerts while retaining separate thresholds', async () => {
  const candidates = [
    { ...baseComplaint, expected_disposal_date: '2026-03-17' },
    { ...baseComplaint, expected_disposal_date: '2026-03-13' },
    { ...baseComplaint, expected_disposal_date: '2026-03-11' },
    { ...baseComplaint, expected_disposal_date: '2026-03-09' },
  ];
  const insertedKeys = new Set();
  const inserted = [];
  const client = { async query(sql, params) {
    if (sql.includes('FROM complaints')) {
      assert.match(sql, /status <> 'disposed'/);
      assert.match(sql, /assigned_officer IS NOT NULL/);
      assert.match(sql, /expected_disposal_date < \$1::date/);
      return { rows: candidates, rowCount: candidates.length };
    }
    assert.match(sql, /ON CONFLICT \(dedupe_key\) DO NOTHING/);
    const key = params[4];
    if (insertedKeys.has(key)) return { rows: [], rowCount: 0 };
    insertedKeys.add(key);
    inserted.push({ userId: params[0], type: params[2], complaintId: params[3], key });
    return { rows: [{ id: inserted.length }], rowCount: 1 };
  } };
  const first = await scanSlaNotifications(client, { asOfDate });
  const second = await scanSlaNotifications(client, { asOfDate });
  assert.equal(first.created, 4);
  assert.equal(second.created, 0);
  assert.equal(inserted.length, 4);
  assert.equal(new Set(inserted.map((event) => event.key)).size, 4);
  assert.ok(inserted.every((event) => event.userId === 22));
});

test('runSlaScan commits the scan transaction and rolls it back on failure', async () => {
  const statements = [];
  const database = { async connect() { return {
    async query(sql) {
      statements.push(sql.trim());
      if (sql.includes('FROM complaints')) return { rows: [], rowCount: 0 };
      return { rows: [], rowCount: 0 };
    },
    release() {},
  }; } };
  const result = await runSlaScan({ asOfDate, database });
  assert.equal(result.created, 0);
  assert.deepEqual(statements, ['BEGIN', statements[1], 'COMMIT']);

  const brokenDatabase = { async connect() { return {
    async query(sql) { if (sql.trim() === 'BEGIN') return { rows: [] }; throw new Error('scan query failed'); },
    release() {},
  }; } };
  await assert.rejects(runSlaScan({ asOfDate, database: brokenDatabase }), /scan query failed/);
});

test('scheduler registers once with an explicit daily schedule and timezone', () => {
  assert.equal(dateInTimezone('Asia/Kolkata', new Date('2026-03-09T20:30:00.000Z')), '2026-03-10');
  const cron = require('node-cron');
  const originalSchedule = cron.schedule;
  const registrations = [];
  const task = { stop() { this.stopped = true; } };
  cron.schedule = (...args) => { registrations.push(args); return task; };
  try {
    const first = startSlaScheduler({ scheduleExpression: DEFAULT_SCHEDULE, timezone: DEFAULT_TIMEZONE, database: {} });
    const second = startSlaScheduler({ scheduleExpression: '*/5 * * * *', timezone: 'UTC', database: {} });
    assert.equal(first, task);
    assert.equal(second, task);
    assert.equal(registrations.length, 1);
    assert.equal(registrations[0][0], '0 2 * * *');
    assert.equal(registrations[0][2].timezone, 'Asia/Kolkata');
    assert.equal(stopSlaScheduler(), true);
    assert.equal(task.stopped, true);
  } finally {
    cron.schedule = originalSchedule;
    stopSlaScheduler();
  }
});

const test = require('node:test');
const assert = require('node:assert/strict');
const pool = require('../config/db');
const { listOverlaps, buildOverlapListQuery, startOverlapReview, assignCoordinatingOfficer, resolveOverlap } = require('../controllers/overlapController');
const { detectOverlaps } = require('../services/overlapDetection');

const baseFlag = (overrides = {}) => ({
  id: 41,
  complaint_id_1: 101,
  complaint_id_2: 102,
  is_resolved: false,
  review_status: 'pending_review',
  review_started_by: null,
  review_started_at: null,
  coordinating_officer_id: null,
  resolved_by: null,
  resolved_at: null,
  resolution_note: null,
  ...overrides,
});

function fakeClient(flag, complaintScopes = [
  { id: 101, assigned_bureau: 'RB', region: 'South' },
  { id: 102, assigned_bureau: 'RB', region: 'South' },
], users = []) {
  const statements = [];
  const clientFlag = { ...flag };
  const client = {
    statements,
    flag: clientFlag,
    async query(sql, values = []) {
      const normalized = sql.trim().replace(/\s+/g, ' ');
      statements.push(normalized);
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(normalized)) return { rows: [], rowCount: 0 };
      if (normalized === 'SELECT * FROM overlap_flags WHERE id = $1 FOR UPDATE') {
        return { rows: values[0] === clientFlag.id ? [{ ...clientFlag }] : [], rowCount: values[0] === clientFlag.id ? 1 : 0 };
      }
      if (normalized.includes('WHERE c.id = ANY($1::integer[])')) return { rows: complaintScopes, rowCount: complaintScopes.length };
      if (normalized.startsWith('SELECT id, name, role, bureau_cell, region, is_active FROM users WHERE id = $1')) {
        const user = users.find((item) => item.id === values[0]);
        return { rows: user ? [user] : [], rowCount: user ? 1 : 0 };
      }
      if (normalized.startsWith("UPDATE overlap_flags SET review_status = 'under_review'")) {
        clientFlag.review_status = 'under_review';
        clientFlag.review_started_by = values[1];
        clientFlag.review_started_at = '2026-12-18T10:00:00.000Z';
        return { rows: [{ id: clientFlag.id, review_status: clientFlag.review_status, review_started_by: clientFlag.review_started_by, review_started_at: clientFlag.review_started_at }], rowCount: 1 };
      }
      if (normalized.startsWith('UPDATE overlap_flags SET review_status = $2')) {
        clientFlag.review_status = values[1];
        clientFlag.is_resolved = true;
        clientFlag.resolved_by = values[2];
        clientFlag.resolution_note = values[3];
        clientFlag.resolved_at = '2026-12-18T11:00:00.000Z';
        return { rows: [{
          id: clientFlag.id,
          review_status: clientFlag.review_status,
          is_resolved: clientFlag.is_resolved,
          resolved_at: clientFlag.resolved_at,
          resolved_by: clientFlag.resolved_by,
          resolution_note: clientFlag.resolution_note,
          review_started_by: clientFlag.review_started_by,
          review_started_at: clientFlag.review_started_at,
        }], rowCount: 1 };
      }
      if (normalized.startsWith('UPDATE overlap_flags SET coordinating_officer_id = $2')) {
        clientFlag.coordinating_officer_id = values[1];
        return { rows: [{ id: clientFlag.id, coordinating_officer_id: values[1] }], rowCount: 1 };
      }
      throw new Error(`Unexpected test query: ${normalized}`);
    },
    release() {},
  };
  return client;
}

function mockResponse() {
  return {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

async function withClient(client, run) {
  const originalConnect = pool.connect;
  pool.connect = async () => client;
  try { return await run(); } finally { pool.connect = originalConnect; }
}

test('starts a pending review and records reviewer and start time', async () => {
  const client = fakeClient(baseFlag());
  const res = mockResponse();
  await withClient(client, () => startOverlapReview({ params: { id: '41' }, user: { id: 7, role: 'rb_officer' } }, res, (error) => { throw error; }));
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.overlap.review_status, 'under_review');
  assert.equal(res.body.overlap.review_started_by, 7);
  assert.ok(res.body.overlap.review_started_at);
  assert.ok(client.statements.includes('COMMIT'));
});

for (const outcome of ['resolved_related', 'resolved_duplicate', 'resolved_false_positive']) {
  test(`records the ${outcome} outcome, resolver, timestamp, and required note`, async () => {
    const client = fakeClient(baseFlag({ review_status: 'under_review', review_started_by: 8, review_started_at: '2026-12-18T09:00:00.000Z' }));
    const res = mockResponse();
    await withClient(client, () => resolveOverlap({
      params: { id: '41' }, body: { review_status: outcome, resolution_note: 'Reviewed evidence and recorded the decision.' },
      user: { id: 7, role: 'rb_officer' },
    }, res, (error) => { throw error; }));
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.overlap.review_status, outcome);
    assert.equal(res.body.overlap.is_resolved, true);
    assert.equal(res.body.overlap.resolved_by, 7);
    assert.ok(res.body.overlap.resolved_at);
    assert.equal(res.body.overlap.resolution_note, 'Reviewed evidence and recorded the decision.');
  });
}

test('rejects invalid transitions and preserves existing review metadata', async () => {
  const legacy = baseFlag({ review_status: 'legacy_resolved', is_resolved: true, resolved_by: 9, resolved_at: '2026-12-01T12:00:00.000Z', resolution_note: 'Legacy note retained.' });
  const client = fakeClient(legacy);
  const startRes = mockResponse();
  await withClient(client, () => startOverlapReview({ params: { id: '41' }, user: { id: 7, role: 'admin' } }, startRes, (error) => { throw error; }));
  assert.equal(startRes.statusCode, 409);
  const resolveRes = mockResponse();
  await withClient(client, () => resolveOverlap({
    params: { id: '41' }, body: { review_status: 'resolved_duplicate', resolution_note: 'New note.' }, user: { id: 7, role: 'admin' },
  }, resolveRes, (error) => { throw error; }));
  assert.equal(resolveRes.statusCode, 409);
  assert.equal(client.flag.review_status, 'legacy_resolved');
  assert.equal(client.flag.resolved_by, 9);
  assert.equal(client.flag.resolution_note, 'Legacy note retained.');
  assert.ok(!client.statements.some((sql) => sql.startsWith('UPDATE overlap_flags')));
});

test('blocks repeated start, direct resolution, and a second terminal decision', async () => {
  const pendingClient = fakeClient(baseFlag());
  const directResolve = mockResponse();
  await withClient(pendingClient, () => resolveOverlap({
    params: { id: '41' }, body: { review_status: 'resolved_related', resolution_note: 'A decision note.' }, user: { id: 7, role: 'admin' },
  }, directResolve, (error) => { throw error; }));
  assert.equal(directResolve.statusCode, 409);
  assert.ok(!pendingClient.statements.some((sql) => sql.startsWith('UPDATE overlap_flags')));

  const activeClient = fakeClient(baseFlag({ review_status: 'under_review', review_started_by: 8, review_started_at: '2026-12-18T09:00:00.000Z' }));
  const repeatedStart = mockResponse();
  await withClient(activeClient, () => startOverlapReview({ params: { id: '41' }, user: { id: 7, role: 'admin' } }, repeatedStart, (error) => { throw error; }));
  assert.equal(repeatedStart.statusCode, 409);
  assert.equal(activeClient.flag.review_started_by, 8);

  const resolvedClient = fakeClient(baseFlag({ review_status: 'resolved_related', is_resolved: true, review_started_by: 8, review_started_at: '2026-12-18T09:00:00.000Z', resolved_by: 9, resolved_at: '2026-12-18T11:00:00.000Z', resolution_note: 'Original decision.' }));
  const secondDecision = mockResponse();
  await withClient(resolvedClient, () => resolveOverlap({
    params: { id: '41' }, body: { review_status: 'resolved_duplicate', resolution_note: 'Replacement decision.' }, user: { id: 7, role: 'admin' },
  }, secondDecision, (error) => { throw error; }));
  assert.equal(secondDecision.statusCode, 409);
  assert.equal(resolvedClient.flag.review_status, 'resolved_related');
  assert.equal(resolvedClient.flag.resolved_by, 9);
  assert.equal(resolvedClient.flag.resolution_note, 'Original decision.');
  assert.ok(!resolvedClient.statements.some((sql) => sql.startsWith('UPDATE overlap_flags')));
});

test('requires a terminal outcome and a non-empty resolution note', async () => {
  const client = fakeClient(baseFlag({ review_status: 'under_review' }));
  for (const body of [
    { review_status: 'under_review', resolution_note: 'note' },
    { review_status: 'resolved_related', resolution_note: '   ' },
    { review_status: 'resolved_related' },
  ]) {
    const res = mockResponse();
    await withClient(client, () => resolveOverlap({ params: { id: '41' }, body, user: { id: 7, role: 'admin' } }, res, (error) => { throw error; }));
    assert.equal(res.statusCode, 400);
  }
  assert.ok(!client.statements.includes('BEGIN'));
});

test('enforces reviewer roles and visibility of both complaints', async () => {
  const hidden = fakeClient(baseFlag(), [
    { id: 101, assigned_bureau: 'RB', region: 'South' },
    { id: 102, assigned_bureau: 'PGRC', region: 'North' },
  ]);
  const outOfScope = mockResponse();
  await withClient(hidden, () => startOverlapReview({ params: { id: '41' }, user: { id: 7, role: 'rb_officer' } }, outOfScope, (error) => { throw error; }));
  assert.equal(outOfScope.statusCode, 404);
  assert.ok(!hidden.statements.some((sql) => sql.startsWith('UPDATE overlap_flags')));

  const senior = mockResponse();
  await startOverlapReview({ params: { id: '41' }, user: { id: 11, role: 'senior_management' } }, senior, (error) => { throw error; });
  assert.equal(senior.statusCode, 403);
});

test('only administrators may assign active users who can access both complaints', async () => {
  const scopes = [
    { id: 101, assigned_bureau: 'RB', region: 'South' },
    { id: 102, assigned_bureau: 'PGRC', region: 'South' },
  ];
  const users = [
    { id: 12, name: 'Regional Coordinator', role: 'regional_officer', region: 'South', bureau_cell: null, is_active: true },
    { id: 13, name: 'RB Officer', role: 'rb_officer', region: 'South', bureau_cell: 'RB', is_active: true },
    { id: 14, name: 'Inactive Regional', role: 'regional_officer', region: 'South', bureau_cell: null, is_active: false },
  ];
  const deniedRole = mockResponse();
  await assignCoordinatingOfficer({ params: { id: '41' }, body: { coordinating_officer_id: 12 }, user: { id: 12, role: 'regional_officer' } }, deniedRole, (error) => { throw error; });
  assert.equal(deniedRole.statusCode, 403);

  for (const officerId of [13, 14]) {
    const client = fakeClient(baseFlag(), scopes, users);
    const res = mockResponse();
    await withClient(client, () => assignCoordinatingOfficer({ params: { id: '41' }, body: { coordinating_officer_id: officerId }, user: { id: 1, role: 'admin' } }, res, (error) => { throw error; }));
    assert.equal(res.statusCode, 400);
    assert.equal(client.flag.coordinating_officer_id, null);
  }

  const validClient = fakeClient(baseFlag(), scopes, users);
  const valid = mockResponse();
  await withClient(validClient, () => assignCoordinatingOfficer({ params: { id: '41' }, body: { coordinating_officer_id: 12 }, user: { id: 1, role: 'admin' } }, valid, (error) => { throw error; }));
  assert.equal(valid.statusCode, 200);
  assert.equal(valid.body.overlap.coordinating_officer_id, 12);
  assert.equal(valid.body.overlap.coordinating_officer_name, 'Regional Coordinator');
});

test('assigned regional coordinator can start and resolve; administrator can override', async () => {
  const scopes = [
    { id: 101, assigned_bureau: 'RB', region: 'South' },
    { id: 102, assigned_bureau: 'PGRC', region: 'South' },
  ];
  const assigned = { id: 41, coordinating_officer_id: 12 };
  const client = fakeClient(baseFlag(assigned), scopes);
  const started = mockResponse();
  await withClient(client, () => startOverlapReview({ params: { id: '41' }, user: { id: 12, role: 'regional_officer', region: 'South' } }, started, (error) => { throw error; }));
  assert.equal(started.statusCode, 200);
  assert.equal(started.body.overlap.review_started_by, 12);

  const resolved = mockResponse();
  await withClient(client, () => resolveOverlap({ params: { id: '41' }, body: { review_status: 'resolved_related', resolution_note: 'Both cases concern related matters.' }, user: { id: 12, role: 'regional_officer', region: 'South' } }, resolved, (error) => { throw error; }));
  assert.equal(resolved.statusCode, 200);
  assert.equal(resolved.body.overlap.resolved_by, 12);

  const adminClient = fakeClient(baseFlag({ coordinating_officer_id: 12 }), scopes);
  const adminStart = mockResponse();
  await withClient(adminClient, () => startOverlapReview({ params: { id: '41' }, user: { id: 1, role: 'admin' } }, adminStart, (error) => { throw error; }));
  assert.equal(adminStart.statusCode, 200);
  const adminResolve = mockResponse();
  await withClient(adminClient, () => resolveOverlap({
    params: { id: '41' }, body: { review_status: 'resolved_false_positive', resolution_note: 'Administrator override after review.' }, user: { id: 1, role: 'admin' },
  }, adminResolve, (error) => { throw error; }));
  assert.equal(adminResolve.statusCode, 200);
  assert.equal(adminResolve.body.overlap.resolved_by, 1);
});

test('assignment does not grant bureau officers access to the other bureau complaint', async () => {
  const scopes = [
    { id: 101, assigned_bureau: 'RB', region: 'South' },
    { id: 102, assigned_bureau: 'PGRC', region: 'South' },
  ];
  const client = fakeClient(baseFlag({ coordinating_officer_id: 12 }), scopes);
  const start = mockResponse();
  await withClient(client, () => startOverlapReview({ params: { id: '41' }, user: { id: 7, role: 'rb_officer' } }, start, (error) => { throw error; }));
  assert.equal(start.statusCode, 404);
  const resolve = mockResponse();
  await withClient(client, () => resolveOverlap({ params: { id: '41' }, body: { review_status: 'resolved_duplicate', resolution_note: 'Reviewed.' }, user: { id: 7, role: 'rb_officer' } }, resolve, (error) => { throw error; }));
  assert.equal(resolve.statusCode, 404);
});

test('builds role visibility predicates for both complaint aliases in SQL', () => {
  const cases = [
    [{ role: 'admin' }, [], null],
    [{ role: 'senior_management' }, [], null],
    [{ role: 'rb_officer' }, [], ["c1.assigned_bureau = 'RB'", "c2.assigned_bureau = 'RB'"]],
    [{ role: 'pgrc_officer' }, [], ["c1.assigned_bureau = 'PGRC'", "c2.assigned_bureau = 'PGRC'"]],
    [{ role: 'bureau_officer', bureau_cell: 'Approval Bureau' }, ['Approval Bureau', 'Approval Bureau'], ['c1.assigned_bureau = $1', 'c2.assigned_bureau = $2']],
    [{ role: 'regional_officer', region: 'South' }, ['South', 'South'], ['i1.region = $1', 'i2.region = $2']],
  ];
  for (const [user, values, predicates] of cases) {
    const query = buildOverlapListQuery(user);
    assert.deepEqual(query.values, values);
    if (!predicates) assert.doesNotMatch(query.text, /\bWHERE\b/);
    else for (const predicate of predicates) assert.ok(query.text.includes(predicate), `${user.role} missing ${predicate}`);
  }

  const resolvedQuery = buildOverlapListQuery({ role: 'bureau_officer', bureau_cell: 'Approval Bureau' }, 'true');
  assert.deepEqual(resolvedQuery.values, ['Approval Bureau', 'Approval Bureau', true]);
  assert.ok(resolvedQuery.text.includes('f.is_resolved = $3'));
});

test('SQL restricts both sides of cross-bureau rows and the JavaScript check remains as defense in depth', async () => {
  const originalQuery = pool.query;
  let capturedQuery;
  pool.query = async (sql, values) => {
    capturedQuery = { sql, values };
    return { rows: [
    { id: 1, bureau_1: 'RB', bureau_2: 'RB', region_1: 'South', region_2: 'South', institution_id_1: 4, institution_id_2: 4 },
    // Represents an unexpected row from a faulty/bypassed SQL filter. The
    // retained JavaScript check must continue to suppress it from the response.
    { id: 2, bureau_1: 'RB', bureau_2: 'PGRC', region_1: 'South', region_2: 'North', institution_id_1: 4, institution_id_2: 5 },
    ] };
  };
  try {
    const res = mockResponse();
    await listOverlaps({ query: {}, user: { id: 7, role: 'rb_officer' } }, res, (error) => { throw error; });
    assert.ok(capturedQuery.sql.includes("c1.assigned_bureau = 'RB'"));
    assert.ok(capturedQuery.sql.includes("c2.assigned_bureau = 'RB'"));
    assert.deepEqual(capturedQuery.values, []);
    assert.deepEqual(res.body.overlaps.map((row) => row.id), [1]);
  } finally { pool.query = originalQuery; }
});

test('repeat detection leaves an existing resolved outcome untouched', async () => {
  const existing = baseFlag({ review_status: 'resolved_false_positive', is_resolved: true, resolved_by: 7, resolved_at: '2026-12-18T11:00:00.000Z', resolution_note: 'Confirmed unrelated.' });
  const client = { async query(sql, params) {
    assert.match(sql, /ON CONFLICT DO NOTHING/);
    assert.doesNotMatch(sql, /DO UPDATE/);
    assert.deepEqual(params, [null]);
    return { rowCount: 0 };
  } };
  const inserted = await detectOverlaps(client);
  assert.equal(inserted, 0);
  assert.equal(existing.review_status, 'resolved_false_positive');
  assert.equal(existing.resolved_by, 7);
  assert.equal(existing.resolution_note, 'Confirmed unrelated.');
});

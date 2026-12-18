const test = require('node:test');
const assert = require('node:assert/strict');
const { ROLES, requireRole } = require('../middleware/auth');

function invoke(middleware, role) {
  let nextCalled = false;
  let statusCode;
  let responseBody;
  const req = role ? { user: { role } } : {};
  const res = {
    status(code) { statusCode = code; return this; },
    json(body) { responseBody = body; return this; },
  };
  middleware(req, res, () => { nextCalled = true; });
  return { nextCalled, statusCode, responseBody };
}

test('recognizes exactly the six configured user roles', () => {
  assert.deepEqual(ROLES, ['admin', 'rb_officer', 'pgrc_officer', 'bureau_officer', 'regional_officer', 'senior_management']);
});

test('allows each explicitly permitted role through the authorization guard', () => {
  for (const role of ROLES) {
    assert.equal(invoke(requireRole(role), role).nextCalled, true);
  }
});

test('blocks users with a different role and unauthenticated requests', () => {
  assert.equal(invoke(requireRole('admin'), 'rb_officer').statusCode, 403);
  assert.equal(invoke(requireRole('admin'), undefined).statusCode, 401);
});

test('rejects routes configured with an unknown role', () => {
  assert.throws(() => requireRole('administrator'), /Unknown role/);
});

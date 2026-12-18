const pool = require('../config/db');
const { detectOverlaps } = require('../services/overlapDetection');
const { addVisibilityScope, canAccessComplaint } = require('./complaintController');

const REVIEW_ROLES = ['admin', 'rb_officer', 'pgrc_officer', 'bureau_officer', 'regional_officer'];
const RESOLUTION_STATES = ['resolved_related', 'resolved_duplicate', 'resolved_false_positive'];

function validId(value) {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id <= 2147483647 ? id : null;
}

function buildOverlapListQuery(user, resolvedParam) {
  const clauses = [];
  const params = [];
  const firstComplaintScope = [];
  const secondComplaintScope = [];

  addVisibilityScope(firstComplaintScope, params, user);
  addVisibilityScope(secondComplaintScope, params, user);
  clauses.push(...firstComplaintScope.map((clause) => clause.replaceAll('c.', 'c1.').replaceAll('i.', 'i1.')));
  clauses.push(...secondComplaintScope.map((clause) => clause.replaceAll('c.', 'c2.').replaceAll('i.', 'i2.')));
  if (resolvedParam !== undefined) {
    params.push(resolvedParam === 'true');
    clauses.push(`f.is_resolved = $${params.length}`);
  }

  return {
    text: `SELECT f.id, f.complaint_id_1, f.complaint_id_2, f.institution_id,
            f.match_type, f.detected_at, f.is_resolved, f.resolved_at,
            f.resolved_by, resolver.name AS resolved_by_name, f.resolution_note,
            f.review_status, f.review_started_by, reviewer.name AS review_started_by_name,
            f.review_started_at, f.coordinating_officer_id,
            coordinator.name AS coordinating_officer_name,
            c1.case_id AS case_id_1, c1.status AS status_1, c1.assigned_bureau AS bureau_1,
            c1.institution_id AS institution_id_1, i1.name AS institution_name_1,
            c2.case_id AS case_id_2, c2.status AS status_2, c2.assigned_bureau AS bureau_2,
            c2.institution_id AS institution_id_2, i2.name AS institution_name_2,
            i1.region AS region_1, i2.region AS region_2
     FROM overlap_flags f
     JOIN complaints c1 ON c1.id = f.complaint_id_1
     JOIN institutions i1 ON i1.id = c1.institution_id
     JOIN complaints c2 ON c2.id = f.complaint_id_2
     JOIN institutions i2 ON i2.id = c2.institution_id
     LEFT JOIN users resolver ON resolver.id = f.resolved_by
     LEFT JOIN users reviewer ON reviewer.id = f.review_started_by
     LEFT JOIN users coordinator ON coordinator.id = f.coordinating_officer_id
     ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''}
     ORDER BY CASE f.review_status
       WHEN 'pending_review' THEN 0 WHEN 'under_review' THEN 1
       WHEN 'resolved_related' THEN 2 WHEN 'resolved_duplicate' THEN 2
       WHEN 'resolved_false_positive' THEN 2 ELSE 3 END,
       f.detected_at DESC, f.id DESC`,
    values: params,
  };
}

async function listOverlaps(req, res, next) {
  const resolvedParam = req.query.resolved;
  if (resolvedParam !== undefined && !['true', 'false'].includes(resolvedParam)) {
    return res.status(400).json({ message: 'Resolved filter must be true or false.' });
  }
  try {
    const query = buildOverlapListQuery(req.user, resolvedParam);
    const result = await pool.query(query.text, query.values);
    const overlaps = result.rows
      .filter((row) => canAccessComplaint(req.user, { assigned_bureau: row.bureau_1, region: row.region_1 })
        && canAccessComplaint(req.user, { assigned_bureau: row.bureau_2, region: row.region_2 }))
      .map((row) => ({
        ...row,
        match_reason: row.institution_id_1 === row.institution_id_2
          ? (row.bureau_1 === row.bureau_2 ? 'same_institution_same_bureau' : 'same_institution_different_bureaus')
          : 'similar_institution_name',
      }));
    return res.json({ overlaps });
  } catch (error) {
    return next(error);
  }
}

async function loadAccessibleOverlap(client, id, user) {
  const flagResult = await client.query('SELECT * FROM overlap_flags WHERE id = $1 FOR UPDATE', [id]);
  const flag = flagResult.rows[0];
  if (!flag) return { error: 'not_found' };
  const complaintResult = await client.query(
    `SELECT c.id, c.assigned_bureau, i.region
     FROM complaints c JOIN institutions i ON i.id = c.institution_id
     WHERE c.id = ANY($1::integer[])`,
    [[flag.complaint_id_1, flag.complaint_id_2]],
  );
  if (complaintResult.rowCount !== 2 || complaintResult.rows.some((complaint) => !canAccessComplaint(user, complaint))) {
    return { error: 'not_found' };
  }
  return { flag, complaints: complaintResult.rows };
}

function hasInterBureauScope(access) {
  return access.complaints[0].assigned_bureau !== access.complaints[1].assigned_bureau;
}

function mayActOnAssignedReview(access, user) {
  return !hasInterBureauScope(access)
    || !access.flag.coordinating_officer_id
    || user.role === 'admin'
    || Number(access.flag.coordinating_officer_id) === Number(user.id);
}

async function startOverlapReview(req, res, next) {
  if (!REVIEW_ROLES.includes(req.user.role)) {
    return res.status(403).json({ message: 'You do not have permission to review overlaps.' });
  }
  const id = validId(req.params.id);
  if (!id) return res.status(400).json({ message: 'Overlap ID must be a positive integer.' });

  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const access = await loadAccessibleOverlap(client, id, req.user);
    if (access.error) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Overlap not found.' });
    }
    if (access.flag.review_status !== 'pending_review') {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: `Review cannot start from ${access.flag.review_status}.`, review_status: access.flag.review_status });
    }
    if (!mayActOnAssignedReview(access, req.user)) {
      await client.query('ROLLBACK');
      return res.status(403).json({ message: 'Only the assigned coordinating officer or an administrator may start this inter-bureau review.' });
    }
    const updated = await client.query(
      `UPDATE overlap_flags
       SET review_status = 'under_review', review_started_by = $2, review_started_at = NOW()
       WHERE id = $1
       RETURNING id, review_status, review_started_by, review_started_at`,
      [id, req.user.id],
    );
    await client.query('COMMIT');
    return res.json({ overlap: updated.rows[0] });
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    return next(error);
  } finally {
    if (client) client.release();
  }
}

async function assignCoordinatingOfficer(req, res, next) {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ message: 'Only administrators can assign coordinating officers.' });
  }
  const id = validId(req.params.id);
  if (!id) return res.status(400).json({ message: 'Overlap ID must be a positive integer.' });
  if (!Object.prototype.hasOwnProperty.call(req.body || {}, 'coordinating_officer_id')) {
    return res.status(400).json({ message: 'Provide a coordinating officer ID or null to clear the assignment.' });
  }
  const officerId = req.body.coordinating_officer_id === null || req.body.coordinating_officer_id === ''
    ? null
    : validId(String(req.body.coordinating_officer_id));
  if (req.body.coordinating_officer_id !== null && req.body.coordinating_officer_id !== '' && !officerId) {
    return res.status(400).json({ message: 'Coordinating officer ID must be a positive integer or null.' });
  }

  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const access = await loadAccessibleOverlap(client, id, req.user);
    if (access.error) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Overlap not found.' });
    }
    if (!hasInterBureauScope(access)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ message: 'Coordinating officers can only be assigned to inter-bureau overlaps.' });
    }
    if (!['pending_review', 'under_review'].includes(access.flag.review_status)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: `A coordinator cannot be assigned when review status is ${access.flag.review_status}.` });
    }

    let officer = null;
    if (officerId) {
      const officerResult = await client.query(
        'SELECT id, name, role, bureau_cell, region, is_active FROM users WHERE id = $1',
        [officerId],
      );
      officer = officerResult.rows[0];
      if (!officer || !officer.is_active || !REVIEW_ROLES.includes(officer.role)
        || access.complaints.some((complaint) => !canAccessComplaint(officer, complaint))) {
        await client.query('ROLLBACK');
        return res.status(400).json({ message: 'Select an active review-authorized user who can access both complaints.' });
      }
    }

    const updated = await client.query(
      `UPDATE overlap_flags SET coordinating_officer_id = $2
       WHERE id = $1
       RETURNING id, coordinating_officer_id`,
      [id, officerId],
    );
    await client.query('COMMIT');
    return res.json({ overlap: { ...updated.rows[0], coordinating_officer_name: officer?.name || null } });
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    return next(error);
  } finally {
    if (client) client.release();
  }
}

async function detectAllOverlaps(req, res, next) {
  if (req.user.role !== 'admin') return res.status(403).json({ message: 'Only administrators can run a full overlap scan.' });
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const detected = await detectOverlaps(client);
    await client.query('COMMIT');
    return res.json({ detected });
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    return next(error);
  } finally {
    if (client) client.release();
  }
}

async function resolveOverlap(req, res, next) {
  if (!REVIEW_ROLES.includes(req.user.role)) {
    return res.status(403).json({ message: 'You do not have permission to review overlaps.' });
  }
  const id = validId(req.params.id);
  if (!id) return res.status(400).json({ message: 'Overlap ID must be a positive integer.' });
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  const reviewStatus = body.review_status;
  if (!RESOLUTION_STATES.includes(reviewStatus)) {
    return res.status(400).json({ message: 'Choose resolved_related, resolved_duplicate, or resolved_false_positive.' });
  }
  if (typeof body.resolution_note !== 'string' || !body.resolution_note.trim()) {
    return res.status(400).json({ message: 'A non-empty resolution note is required.' });
  }
  const resolutionNote = body.resolution_note.trim();
  if (resolutionNote.length > 2000) {
    return res.status(400).json({ message: 'Resolution note must be 2000 characters or fewer.' });
  }

  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const access = await loadAccessibleOverlap(client, id, req.user);
    if (access.error) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Overlap not found.' });
    }
    if (access.flag.review_status !== 'under_review') {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: `Overlap must be under_review before resolution; current status is ${access.flag.review_status}.`, review_status: access.flag.review_status });
    }
    if (!mayActOnAssignedReview(access, req.user)) {
      await client.query('ROLLBACK');
      return res.status(403).json({ message: 'Only the assigned coordinating officer or an administrator may resolve this inter-bureau review.' });
    }
    const updated = await client.query(
      `UPDATE overlap_flags
       SET review_status = $2, is_resolved = TRUE, resolved_at = NOW(),
           resolved_by = $3, resolution_note = $4
       WHERE id = $1
       RETURNING id, review_status, is_resolved, resolved_at, resolved_by, resolution_note,
         review_started_by, review_started_at`,
      [id, reviewStatus, req.user.id, resolutionNote],
    );
    await client.query('COMMIT');
    return res.json({ overlap: updated.rows[0] });
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    return next(error);
  } finally {
    if (client) client.release();
  }
}

module.exports = { listOverlaps, buildOverlapListQuery, detectAllOverlaps, startOverlapReview, assignCoordinatingOfficer, resolveOverlap };

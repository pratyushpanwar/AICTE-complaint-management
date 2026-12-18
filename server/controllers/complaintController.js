const { randomUUID } = require('crypto');
const pool = require('../config/db');
const { detectOverlaps } = require('../services/overlapDetection');
const {
  createNotificationsForEvents,
  registrationNotificationEvents,
  complaintActionNotificationEvents,
} = require('../services/notificationService');

const STATUSES = ['pending', 'under_process', 'transferred', 'escalated', 'disposed'];
const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
const READ_WRITE_ROLES = ['admin', 'rb_officer', 'pgrc_officer', 'bureau_officer', 'regional_officer'];
const TRANSITIONS = {
  pending: ['under_process', 'transferred', 'escalated', 'disposed'],
  under_process: ['pending', 'transferred', 'escalated', 'disposed'],
  transferred: ['under_process', 'escalated', 'disposed'],
  escalated: ['under_process', 'transferred', 'disposed'],
  disposed: [],
};

const listColumns = `c.id, c.case_id, c.institution_id, i.name AS institution_name, i.aicte_id,
  c.date_of_receipt, c.category, c.description, c.complainant_name, c.complainant_contact,
  c.assigned_bureau, c.assigned_officer, u.name AS assigned_officer_name,
  c.status, c.priority, c.expected_disposal_date, c.last_action, c.next_action,
  c.last_action_date, c.submitted_at, c.updated_at`;

function addVisibilityScope(clauses, params, user) {
  if (user.role === 'rb_officer') clauses.push("c.assigned_bureau = 'RB'");
  else if (user.role === 'pgrc_officer') clauses.push("c.assigned_bureau = 'PGRC'");
  else if (user.role === 'bureau_officer') {
    params.push(user.bureau_cell || '');
    clauses.push(`c.assigned_bureau = $${params.length}`);
  } else if (user.role === 'regional_officer') {
    params.push(user.region || '');
    clauses.push(`i.region = $${params.length}`);
  }
}

function canAccessComplaint(user, complaint) {
  if (user.role === 'admin' || user.role === 'senior_management') return true;
  if (user.role === 'rb_officer') return complaint.assigned_bureau === 'RB';
  if (user.role === 'pgrc_officer') return complaint.assigned_bureau === 'PGRC';
  if (user.role === 'bureau_officer') return complaint.assigned_bureau === user.bureau_cell;
  if (user.role === 'regional_officer') return complaint.region === user.region;
  return false;
}

function parsePositiveId(value) {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed <= 2147483647 ? parsed : null;
}

function isValidDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function addDays(dateString, days) {
  const date = new Date(`${dateString}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function textValue(value, field, maxLength, errors, { required = false } = {}) {
  if (value === undefined || value === null) {
    if (required) errors[field] = 'This field is required.';
    return null;
  }
  if (typeof value !== 'string') {
    errors[field] = 'Must be text.';
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed && required) errors[field] = 'This field is required.';
  else if (trimmed.length > maxLength) errors[field] = `Must be ${maxLength} characters or fewer.`;
  return trimmed || null;
}

function invalidRequest(res, errors, message = 'Please correct the highlighted fields.') {
  return res.status(400).json({ message, errors });
}

async function getComplaintOptions(req, res, next) {
  const clauses = [];
  const params = [];
  addVisibilityScope(clauses, params, req.user);
  const scopeWhere = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  try {
    const [institutionsResult, officersResult, bureausResult, categoriesResult] = await Promise.all([
      pool.query('SELECT id, aicte_id, name, region, state FROM institutions ORDER BY name'),
      (async () => {
        const officerClauses = ['is_active = TRUE', "role <> 'senior_management'"];
        const officerParams = [];
        if (req.user.role === 'rb_officer') officerClauses.push("bureau_cell = 'RB'");
        else if (req.user.role === 'pgrc_officer') officerClauses.push("bureau_cell = 'PGRC'");
        else if (req.user.role === 'bureau_officer') {
          officerParams.push(req.user.bureau_cell || '');
          officerClauses.push(`bureau_cell = $${officerParams.length}`);
        } else if (req.user.role === 'regional_officer') {
          officerParams.push(req.user.region || '');
          officerClauses.push(`region = $${officerParams.length}`);
        }
        return pool.query(
          `SELECT id, name, role, bureau_cell, region FROM users WHERE ${officerClauses.join(' AND ')} ORDER BY name`,
          officerParams,
        );
      })(),
      pool.query(`SELECT DISTINCT c.assigned_bureau FROM complaints c JOIN institutions i ON i.id = c.institution_id ${scopeWhere} ${clauses.length ? 'AND' : 'WHERE'} c.assigned_bureau IS NOT NULL ORDER BY c.assigned_bureau`, params),
      pool.query(`SELECT DISTINCT c.category FROM complaints c JOIN institutions i ON i.id = c.institution_id ${scopeWhere} ${clauses.length ? 'AND' : 'WHERE'} c.category IS NOT NULL ORDER BY c.category`, params),
    ]);
    const bureaus = [...new Set([
      ...bureausResult.rows.map((row) => row.assigned_bureau),
      ...officersResult.rows.map((row) => row.bureau_cell).filter(Boolean),
    ])].sort((a, b) => a.localeCompare(b));
    return res.json({
      institutions: institutionsResult.rows,
      officers: officersResult.rows,
      bureaus,
      categories: categoriesResult.rows.map((row) => row.category),
    });
  } catch (error) {
    return next(error);
  }
}

async function createComplaint(req, res, next) {
  if (!READ_WRITE_ROLES.includes(req.user.role)) {
    return res.status(403).json({ message: 'You do not have permission to register complaints.' });
  }

  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  const errors = {};
  const institutionId = parsePositiveId(String(body.institution_id ?? ''));
  if (!institutionId) errors.institution_id = 'Select a valid institution.';

  const dateOfReceipt = typeof body.date_of_receipt === 'string' ? body.date_of_receipt.trim() : '';
  if (!isValidDate(dateOfReceipt)) errors.date_of_receipt = 'Enter a valid date.';
  else if (dateOfReceipt > new Date().toISOString().slice(0, 10)) errors.date_of_receipt = 'Date of receipt cannot be in the future.';

  const category = textValue(body.category, 'category', 100, errors, { required: true });
  const description = textValue(body.description, 'description', 10000, errors, { required: true });
  const complainantName = textValue(body.complainant_name, 'complainant_name', 255, errors);
  const complainantContact = textValue(body.complainant_contact, 'complainant_contact', 255, errors);
  const assignedBureau = textValue(body.assigned_bureau, 'assigned_bureau', 100, errors, { required: true });

  let assignedOfficer = null;
  if (body.assigned_officer !== undefined && body.assigned_officer !== null && body.assigned_officer !== '') {
    assignedOfficer = parsePositiveId(String(body.assigned_officer));
    if (!assignedOfficer) errors.assigned_officer = 'Select a valid officer.';
  }

  const priority = body.priority === undefined || body.priority === '' ? 'normal' : body.priority;
  if (typeof priority !== 'string' || !PRIORITIES.includes(priority)) errors.priority = 'Select a valid priority.';

  let disposalDate = null;
  if (body.expected_disposal_date !== undefined && body.expected_disposal_date !== null && body.expected_disposal_date !== '') {
    disposalDate = typeof body.expected_disposal_date === 'string' ? body.expected_disposal_date.trim() : '';
    if (!isValidDate(disposalDate)) errors.expected_disposal_date = 'Enter a valid disposal date.';
    else if (isValidDate(dateOfReceipt) && disposalDate < dateOfReceipt) errors.expected_disposal_date = 'Disposal date cannot be before the receipt date.';
  } else if (isValidDate(dateOfReceipt)) {
    const configuredSla = Number.parseInt(process.env.SLA_DAYS || '30', 10);
    disposalDate = addDays(dateOfReceipt, Number.isInteger(configuredSla) && configuredSla > 0 ? configuredSla : 30);
  }

  if (Object.keys(errors).length) return invalidRequest(res, errors);

  let client;
  let transactionStarted = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    transactionStarted = true;

    const institutionResult = await client.query('SELECT id, region FROM institutions WHERE id = $1', [institutionId]);
    if (!institutionResult.rowCount) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return invalidRequest(res, { institution_id: 'The selected institution does not exist.' }, 'Selected institution was not found.');
    }

    if (assignedOfficer) {
      const officerResult = await client.query(
        'SELECT id, role, bureau_cell, is_active FROM users WHERE id = $1',
        [assignedOfficer],
      );
      const officer = officerResult.rows[0];
      if (!officer || !officer.is_active || officer.role === 'senior_management') {
        await client.query('ROLLBACK');
        transactionStarted = false;
        return invalidRequest(res, { assigned_officer: 'The selected officer is unavailable.' }, 'Selected officer was not found.');
      }
      if (officer.bureau_cell && officer.bureau_cell !== assignedBureau) {
        await client.query('ROLLBACK');
        transactionStarted = false;
        return invalidRequest(res, { assigned_officer: 'Officer must belong to the selected bureau.' });
      }
    }

    if (req.user.role === 'regional_officer' && institutionResult.rows[0].region !== req.user.region) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return res.status(403).json({ message: 'You may only register complaints for institutions in your region.' });
    }
    if (req.user.role === 'rb_officer' && assignedBureau !== 'RB') {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return res.status(403).json({ message: 'You may only register complaints for the RB bureau.' });
    }
    if (req.user.role === 'pgrc_officer' && assignedBureau !== 'PGRC') {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return res.status(403).json({ message: 'You may only register complaints for the PGRC bureau.' });
    }
    if (req.user.role === 'bureau_officer' && req.user.bureau_cell !== assignedBureau) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return res.status(403).json({ message: 'You may only register complaints for your assigned bureau.' });
    }

    const bureauResult = await client.query(
      `SELECT EXISTS (
         SELECT 1 FROM complaints WHERE assigned_bureau = $1
         UNION ALL
         SELECT 1 FROM users WHERE bureau_cell = $1
       ) AS recognized`,
      [assignedBureau],
    );
    if (!bureauResult.rows[0].recognized) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return invalidRequest(res, { assigned_bureau: 'Select a recognized bureau.' });
    }

    const caseId = `CASE-${randomUUID().toUpperCase()}`;
    const inserted = await client.query(
      `INSERT INTO complaints
        (case_id, institution_id, date_of_receipt, category, description, complainant_name,
         complainant_contact, assigned_bureau, assigned_officer, priority, expected_disposal_date)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING id, case_id, institution_id, date_of_receipt, category, description, complainant_name,
         complainant_contact, assigned_bureau, assigned_officer, status, priority, expected_disposal_date,
         submitted_at, updated_at`,
      [caseId, institutionId, dateOfReceipt, category, description, complainantName, complainantContact,
        assignedBureau, assignedOfficer, priority, disposalDate],
    );
    const complaint = inserted.rows[0];

    const initialHistory = await client.query(
      `INSERT INTO action_history (complaint_id, action_type, action_description, performed_by, bureau, new_status)
       VALUES ($1, 'created', 'Complaint registered', $2, $3, 'pending')
       RETURNING id`,
      [complaint.id, req.user.id, assignedBureau],
    );
    await createNotificationsForEvents(client, registrationNotificationEvents({
      eventId: initialHistory.rows[0].id,
      userId: assignedOfficer,
      complaintId: complaint.id,
      caseId: complaint.case_id,
    }));

    await detectOverlaps(client, complaint.id);

    await client.query('COMMIT');
    transactionStarted = false;
    return res.status(201).json({ complaint });
  } catch (error) {
    if (transactionStarted) await client.query('ROLLBACK').catch(() => {});
    if (error.code === '23503') {
      return invalidRequest(res, { institution_id: 'The selected institution or officer no longer exists.' });
    }
    return next(error);
  } finally {
    if (client) client.release();
  }
}

function validateListFilters(query) {
  const errors = {};
  const filters = {};
  for (const key of ['case_id', 'institution', 'bureau', 'category']) {
    if (query[key] !== undefined) {
      if (typeof query[key] !== 'string') errors[key] = 'Must be text.';
      else if (query[key].trim().length > (key === 'case_id' ? 100 : 255)) errors[key] = 'Search value is too long.';
      else filters[key] = query[key].trim();
    }
  }
  if (query.institution_id !== undefined) {
    filters.institution_id = parsePositiveId(String(query.institution_id));
    if (!filters.institution_id) errors.institution_id = 'Must be a valid institution ID.';
  }
  if (query.status !== undefined) {
    if (typeof query.status !== 'string' || !STATUSES.includes(query.status)) errors.status = 'Select a valid status.';
    else filters.status = query.status;
  }
  for (const key of ['date_from', 'date_to']) {
    if (query[key] !== undefined) {
      if (!isValidDate(query[key])) errors[key] = 'Enter a valid date in YYYY-MM-DD format.';
      else filters[key] = query[key];
    }
  }
  if (filters.date_from && filters.date_to && filters.date_from > filters.date_to) {
    errors.date_to = 'End date must be on or after start date.';
  }
  return { errors, filters };
}

async function getComplaints(req, res, next) {
  const { errors, filters } = validateListFilters(req.query);
  if (Object.keys(errors).length) return invalidRequest(res, errors, 'Invalid complaint filters.');

  const clauses = [];
  const params = [];
  addVisibilityScope(clauses, params, req.user);
  function addClause(sql, value) {
    params.push(value);
    clauses.push(sql.replace('?', `$${params.length}`));
  }
  if (filters.case_id) addClause('c.case_id ILIKE ?', `%${filters.case_id}%`);
  if (filters.institution) {
    params.push(`%${filters.institution}%`);
    clauses.push(`(i.name ILIKE $${params.length} OR i.aicte_id ILIKE $${params.length})`);
  }
  if (filters.institution_id) addClause('c.institution_id = ?', filters.institution_id);
  if (filters.bureau) addClause('c.assigned_bureau = ?', filters.bureau);
  if (filters.status) addClause('c.status = ?', filters.status);
  if (filters.category) addClause('c.category = ?', filters.category);
  if (filters.date_from) addClause('c.date_of_receipt >= ?::date', filters.date_from);
  if (filters.date_to) addClause('c.date_of_receipt <= ?::date', filters.date_to);

  try {
    const result = await pool.query(
      `SELECT ${listColumns} FROM complaints c
       JOIN institutions i ON i.id = c.institution_id
       LEFT JOIN users u ON u.id = c.assigned_officer
       ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''}
       ORDER BY c.submitted_at DESC, c.id DESC`,
      params,
    );
    return res.json({ complaints: result.rows });
  } catch (error) {
    return next(error);
  }
}

async function getComplaintById(req, res, next) {
  const id = parsePositiveId(req.params.id);
  if (!id) return res.status(400).json({ message: 'Complaint ID must be a positive integer.' });
  try {
    const result = await pool.query(
      `SELECT ${listColumns}, i.address, i.region AS institution_region, i.state AS institution_state,
              i.type AS institution_type
       FROM complaints c
       JOIN institutions i ON i.id = c.institution_id
       LEFT JOIN users u ON u.id = c.assigned_officer
       WHERE c.id = $1`,
      [id],
    );
    const complaint = result.rows[0];
    if (!complaint || !canAccessComplaint(req.user, { ...complaint, region: complaint.institution_region })) {
      return res.status(404).json({ message: 'Complaint not found.' });
    }
    return res.json({ complaint });
  } catch (error) {
    return next(error);
  }
}

async function getComplaintHistory(req, res, next) {
  const id = parsePositiveId(req.params.id);
  if (!id) return res.status(400).json({ message: 'Complaint ID must be a positive integer.' });
  try {
    const access = await pool.query(
      `SELECT c.assigned_bureau, i.region
       FROM complaints c JOIN institutions i ON i.id = c.institution_id
       WHERE c.id = $1`,
      [id],
    );
    if (!access.rowCount || !canAccessComplaint(req.user, access.rows[0])) {
      return res.status(404).json({ message: 'Complaint not found.' });
    }

    const result = await pool.query(
      `SELECT ah.id, ah.complaint_id, ah.action_type, ah.action_description,
              ah.performed_by, u.name AS performed_by_name, u.role AS performer_role,
              ah.bureau, ah.remarks, ah.document_url, ah.document_name,
              ah.new_status, ah.performed_at
       FROM action_history ah
       LEFT JOIN users u ON u.id = ah.performed_by
       WHERE ah.complaint_id = $1
       ORDER BY ah.performed_at ASC, ah.id ASC`,
      [id],
    );
    return res.json({ history: result.rows });
  } catch (error) {
    return next(error);
  }
}

async function updateComplaintStatus(req, res, next) {
  if (!READ_WRITE_ROLES.includes(req.user.role)) {
    return res.status(403).json({ message: 'You do not have permission to update complaints.' });
  }
  const id = parsePositiveId(req.params.id);
  if (!id) return res.status(400).json({ message: 'Complaint ID must be a positive integer.' });

  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  const status = typeof body.status === 'string' ? body.status : '';
  if (!STATUSES.includes(status)) return invalidRequest(res, { status: 'Select a valid complaint status.' });
  const errors = {};
  const remarks = textValue(body.remarks, 'remarks', 5000, errors);
  const nextAction = textValue(body.next_action, 'next_action', 1000, errors);
  const isTransfer = status === 'transferred';
  const transferBureau = isTransfer
    ? textValue(body.transferred_to_bureau, 'transferred_to_bureau', 100, errors, { required: true })
    : null;
  let transferOfficer = null;
  if (isTransfer && body.transferred_to_officer !== undefined && body.transferred_to_officer !== null && body.transferred_to_officer !== '') {
    transferOfficer = parsePositiveId(String(body.transferred_to_officer));
    if (!transferOfficer) errors.transferred_to_officer = 'Select a valid officer.';
  }
  if (Object.keys(errors).length) return invalidRequest(res, errors);

  let client;
  let transactionStarted = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    transactionStarted = true;
    const currentResult = await client.query(
      `SELECT c.id, c.case_id, c.status, c.assigned_bureau, c.assigned_officer, c.next_action, i.region
       FROM complaints c JOIN institutions i ON i.id = c.institution_id
       WHERE c.id = $1 FOR UPDATE OF c`,
      [id],
    );
    const current = currentResult.rows[0];
    if (!current || !canAccessComplaint(req.user, current)) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return res.status(404).json({ message: 'Complaint not found.' });
    }
    if (!TRANSITIONS[current.status]?.includes(status)) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return res.status(409).json({
        message: current.status === 'disposed'
          ? 'Disposed complaints cannot be reopened.'
          : `Status cannot change from ${current.status} to ${status}.`,
      });
    }

    if (isTransfer) {
      if (transferBureau === current.assigned_bureau) {
        await client.query('ROLLBACK');
        transactionStarted = false;
        return invalidRequest(res, { transferred_to_bureau: 'Choose a different bureau for a transfer.' });
      }
      const bureauResult = await client.query(
        `SELECT EXISTS (
           SELECT 1 FROM complaints WHERE assigned_bureau = $1
           UNION ALL
           SELECT 1 FROM users WHERE bureau_cell = $1
         ) AS recognized`,
        [transferBureau],
      );
      if (!bureauResult.rows[0].recognized) {
        await client.query('ROLLBACK');
        transactionStarted = false;
        return invalidRequest(res, { transferred_to_bureau: 'Select a recognized bureau.' });
      }
      if (transferOfficer) {
        const officerResult = await client.query(
          'SELECT id, role, bureau_cell, is_active FROM users WHERE id = $1',
          [transferOfficer],
        );
        const officer = officerResult.rows[0];
        if (!officer || !officer.is_active || officer.role === 'senior_management' || (officer.bureau_cell && officer.bureau_cell !== transferBureau)) {
          await client.query('ROLLBACK');
          transactionStarted = false;
          return invalidRequest(res, { transferred_to_officer: 'Select an active officer from the destination bureau.' });
        }
      }
    }

    const actionDescription = isTransfer
      ? `Complaint transferred from ${current.assigned_bureau} to ${transferBureau}.`
      : status === 'escalated'
        ? `Complaint escalated from ${current.status.replaceAll('_', ' ')}.`
        : `Status changed from ${current.status.replaceAll('_', ' ')} to ${status.replaceAll('_', ' ')}.`;
    const actionType = isTransfer ? 'transfer' : status === 'escalated' ? 'escalation' : 'status_change';
    const historyBureau = isTransfer ? transferBureau : current.assigned_bureau;
    const keepNextAction = !Object.prototype.hasOwnProperty.call(body, 'next_action');

    const result = await client.query(
      `UPDATE complaints
       SET status = $1, last_action = $2,
           next_action = CASE WHEN $3 THEN next_action ELSE $4 END,
           assigned_bureau = CASE WHEN $5 THEN $6 ELSE assigned_bureau END,
           assigned_officer = CASE WHEN $5 THEN $7 ELSE assigned_officer END,
           last_action_date = NOW(), updated_at = NOW()
       WHERE id = $8
       RETURNING id, case_id, status, assigned_bureau, assigned_officer,
         last_action, next_action, last_action_date, updated_at`,
      [status, remarks || actionDescription, keepNextAction, nextAction, isTransfer, transferBureau, transferOfficer, id],
    );
    const history = await client.query(
      `INSERT INTO action_history
        (complaint_id, action_type, action_description, performed_by, bureau, remarks, new_status)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [id, actionType, actionDescription, req.user.id, historyBureau, remarks, status],
    );
    const actionHistoryId = history.rows[0].id;
    const updatedComplaint = result.rows[0];
    await createNotificationsForEvents(client, complaintActionNotificationEvents({
      eventId: actionHistoryId,
      complaintId: id,
      caseId: current.case_id,
      oldOfficerId: current.assigned_officer,
      newOfficerId: updatedComplaint.assigned_officer,
      status,
      bureau: transferBureau,
    }));
    await client.query('COMMIT');
    transactionStarted = false;
    return res.json({ complaint: result.rows[0] });
  } catch (error) {
    if (transactionStarted) await client.query('ROLLBACK').catch(() => {});
    return next(error);
  } finally {
    if (client) client.release();
  }
}

async function addComplaintRemark(req, res, next) {
  if (!READ_WRITE_ROLES.includes(req.user.role)) {
    return res.status(403).json({ message: 'You do not have permission to add complaint remarks.' });
  }
  const id = parsePositiveId(req.params.id);
  if (!id) return res.status(400).json({ message: 'Complaint ID must be a positive integer.' });
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  const errors = {};
  const remarks = textValue(body.remarks, 'remarks', 5000, errors, { required: true });
  const nextAction = textValue(body.next_action, 'next_action', 1000, errors);
  if (Object.keys(errors).length) return invalidRequest(res, errors);

  let client;
  let transactionStarted = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    transactionStarted = true;
    const currentResult = await client.query(
      `SELECT c.id, c.status, c.assigned_bureau, c.next_action, i.region
       FROM complaints c JOIN institutions i ON i.id = c.institution_id
       WHERE c.id = $1 FOR UPDATE OF c`,
      [id],
    );
    const current = currentResult.rows[0];
    if (!current || !canAccessComplaint(req.user, current)) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return res.status(404).json({ message: 'Complaint not found.' });
    }

    const keepNextAction = !Object.prototype.hasOwnProperty.call(body, 'next_action');
    await client.query(
      `UPDATE complaints
       SET last_action = $1,
           next_action = CASE WHEN $2 THEN next_action ELSE $3 END,
           last_action_date = NOW(), updated_at = NOW()
       WHERE id = $4`,
      [remarks, keepNextAction, nextAction, id],
    );
    const history = await client.query(
      `INSERT INTO action_history
        (complaint_id, action_type, action_description, performed_by, bureau, remarks, new_status)
       VALUES ($1, 'remark', $2, $3, $4, $5, $6)
       RETURNING id, complaint_id, action_type, action_description, performed_by,
         bureau, remarks, new_status, performed_at`,
      [id, remarks, req.user.id, current.assigned_bureau, remarks, current.status],
    );
    await client.query('COMMIT');
    transactionStarted = false;
    return res.status(201).json({ history: history.rows[0] });
  } catch (error) {
    if (transactionStarted) await client.query('ROLLBACK').catch(() => {});
    return next(error);
  } finally {
    if (client) client.release();
  }
}

module.exports = {
  STATUSES,
  addVisibilityScope,
  getComplaintOptions,
  createComplaint,
  getComplaints,
  getComplaintById,
  getComplaintHistory,
  updateComplaintStatus,
  addComplaintRemark,
  canAccessComplaint,
};

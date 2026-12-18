const pool = require('../config/db');

const institutionColumns = 'id, aicte_id, name, address, region, state, type, created_at';

function optionalText(value, field, maxLength, errors) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') {
    errors[field] = 'Must be text.';
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) errors[field] = `Must be ${maxLength} characters or fewer.`;
  return trimmed || null;
}

async function getInstitutions(req, res, next) {
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  try {
    const result = await pool.query(
      `SELECT ${institutionColumns} FROM institutions
       WHERE $1 = '' OR name ILIKE $2 OR aicte_id ILIKE $2
       ORDER BY name, id`,
      [search, `%${search}%`],
    );
    return res.json({ institutions: result.rows });
  } catch (error) {
    return next(error);
  }
}

async function getInstitutionById(req, res, next) {
  if (!/^[1-9]\d*$/.test(req.params.id) || Number(req.params.id) > 2147483647) {
    return res.status(400).json({ message: 'Institution ID must be a positive integer.' });
  }
  try {
    const result = await pool.query(
      `SELECT ${institutionColumns} FROM institutions WHERE id = $1`,
      [Number(req.params.id)],
    );
    if (!result.rowCount) return res.status(404).json({ message: 'Institution not found.' });
    return res.json({ institution: result.rows[0] });
  } catch (error) {
    return next(error);
  }
}

async function createInstitution(req, res, next) {
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  const errors = {};
  const aicteId = typeof body.aicte_id === 'string' ? body.aicte_id.trim() : '';
  const name = typeof body.name === 'string' ? body.name.trim() : '';

  if (!aicteId) errors.aicte_id = 'AICTE ID is required.';
  else if (aicteId.length > 100) errors.aicte_id = 'Must be 100 characters or fewer.';
  if (!name) errors.name = 'Institution name is required.';
  else if (name.length > 255) errors.name = 'Must be 255 characters or fewer.';

  const address = optionalText(body.address, 'address', 5000, errors);
  const region = optionalText(body.region, 'region', 100, errors);
  const state = optionalText(body.state, 'state', 100, errors);
  const type = optionalText(body.type, 'type', 100, errors);
  if (Object.keys(errors).length) {
    return res.status(400).json({ message: 'Please correct the highlighted fields.', errors });
  }

  try {
    const result = await pool.query(
      `INSERT INTO institutions (aicte_id, name, address, region, state, type)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING ${institutionColumns}`,
      [aicteId, name, address, region, state, type],
    );
    return res.status(201).json({ institution: result.rows[0] });
  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({ message: 'An institution with this AICTE ID already exists.', errors: { aicte_id: 'This AICTE ID is already registered.' } });
    }
    return next(error);
  }
}

module.exports = { getInstitutions, getInstitutionById, createInstitution };

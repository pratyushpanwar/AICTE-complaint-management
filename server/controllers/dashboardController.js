const pool = require('../config/db');
const { STATUSES, addVisibilityScope } = require('./complaintController');

const PRIORITIES = ['low', 'normal', 'high', 'urgent'];

function valuesCte(name, values) {
  const rows = values.map((value, index) => `('${value}', ${index + 1})`).join(', ');
  return `${name}(value, sort_order) AS (VALUES ${rows})`;
}

function buildSummaryQuery(user) {
  const clauses = [];
  const params = [];
  addVisibilityScope(clauses, params, user);
  const whereClause = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const statusCte = valuesCte('status_categories', STATUSES);
  const priorityCte = valuesCte('priority_categories', PRIORITIES);

  return {
    text: `WITH scoped_complaints AS (
      SELECT c.status, c.assigned_bureau, c.priority, c.expected_disposal_date
      FROM complaints c
      JOIN institutions i ON i.id = c.institution_id
      ${whereClause}
    ),
    ${statusCte},
    ${priorityCte},
    status_counts AS (
      SELECT categories.value AS status, categories.sort_order, COUNT(sc.status)::integer AS count
      FROM status_categories categories
      LEFT JOIN scoped_complaints sc ON sc.status = categories.value
      GROUP BY categories.value, categories.sort_order
    ),
    priority_counts AS (
      SELECT categories.value AS priority, categories.sort_order, COUNT(sc.priority)::integer AS count
      FROM priority_categories categories
      LEFT JOIN scoped_complaints sc ON sc.priority = categories.value
      GROUP BY categories.value, categories.sort_order
    ),
    bureau_counts AS (
      SELECT assigned_bureau AS bureau, COUNT(*)::integer AS count
      FROM scoped_complaints
      GROUP BY assigned_bureau
    )
    SELECT
      COUNT(*)::integer AS total_complaints,
      COUNT(*) FILTER (WHERE status <> 'disposed')::integer AS active_complaints,
      COUNT(*) FILTER (WHERE status = 'disposed')::integer AS disposed_complaints,
      COUNT(*) FILTER (
        WHERE status <> 'disposed'
          AND expected_disposal_date >= CURRENT_DATE
          AND expected_disposal_date <= CURRENT_DATE + 7
      )::integer AS due_within_7_days,
      COUNT(*) FILTER (
        WHERE status <> 'disposed'
          AND expected_disposal_date < CURRENT_DATE
      )::integer AS overdue_complaints,
      COALESCE((
        SELECT jsonb_agg(jsonb_build_object('status', status, 'count', count) ORDER BY sort_order)
        FROM status_counts
      ), '[]'::jsonb) AS status_breakdown,
      COALESCE((
        SELECT jsonb_agg(jsonb_build_object('bureau', bureau, 'count', count) ORDER BY bureau)
        FROM bureau_counts
      ), '[]'::jsonb) AS bureau_breakdown,
      COALESCE((
        SELECT jsonb_agg(jsonb_build_object('priority', priority, 'count', count) ORDER BY sort_order)
        FROM priority_counts
      ), '[]'::jsonb) AS priority_breakdown
    FROM scoped_complaints`,
    values: params,
  };
}

async function getDashboardSummary(req, res, next) {
  try {
    const query = buildSummaryQuery(req.user);
    const result = await pool.query(query.text, query.values);
    return res.json({ summary: result.rows[0] });
  } catch (error) {
    return next(error);
  }
}

module.exports = { getDashboardSummary, buildSummaryQuery, PRIORITIES };

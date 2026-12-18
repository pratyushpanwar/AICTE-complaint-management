const pool = require('../config/db');

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

function parsePositiveInteger(value) {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : null;
}

function parsePagination(query) {
  const page = query.page === undefined ? 1 : parsePositiveInteger(query.page);
  const limit = query.limit === undefined ? DEFAULT_LIMIT : parsePositiveInteger(query.limit);
  if (!page || !limit || limit > MAX_LIMIT) return null;
  return { page, limit, offset: (page - 1) * limit };
}

async function listNotifications(req, res, next) {
  const pagination = parsePagination(req.query);
  if (!pagination) return res.status(400).json({ message: 'Page must be positive; limit must be between 1 and 100.' });
  try {
    const [items, total] = await Promise.all([
      pool.query(
        `SELECT id, user_id, message, type, complaint_id, is_read, created_at
         FROM notifications
         WHERE user_id = $1
         ORDER BY created_at DESC, id DESC
         LIMIT $2 OFFSET $3`,
        [req.user.id, pagination.limit, pagination.offset],
      ),
      pool.query('SELECT COUNT(*)::integer AS total FROM notifications WHERE user_id = $1', [req.user.id]),
    ]);
    const count = total.rows[0].total;
    return res.json({
      notifications: items.rows,
      pagination: {
        page: pagination.page,
        limit: pagination.limit,
        total: count,
        has_more: pagination.offset + items.rows.length < count,
      },
    });
  } catch (error) {
    return next(error);
  }
}

async function getUnreadCount(req, res, next) {
  try {
    const result = await pool.query(
      'SELECT COUNT(*)::integer AS unread_count FROM notifications WHERE user_id = $1 AND is_read = FALSE',
      [req.user.id],
    );
    return res.json({ unread_count: result.rows[0].unread_count });
  } catch (error) {
    return next(error);
  }
}

async function markNotificationRead(req, res, next) {
  const id = parsePositiveInteger(req.params.id);
  if (!id || id > 2147483647) return res.status(400).json({ message: 'Notification ID must be a positive integer.' });
  try {
    const result = await pool.query(
      `UPDATE notifications SET is_read = TRUE
       WHERE id = $1 AND user_id = $2
       RETURNING id, user_id, is_read`,
      [id, req.user.id],
    );
    if (!result.rowCount) return res.status(404).json({ message: 'Notification not found.' });
    return res.json({ notification: result.rows[0] });
  } catch (error) {
    return next(error);
  }
}

async function markAllNotificationsRead(req, res, next) {
  try {
    const result = await pool.query(
      `UPDATE notifications SET is_read = TRUE
       WHERE user_id = $1 AND is_read = FALSE`,
      [req.user.id],
    );
    return res.json({ updated: result.rowCount });
  } catch (error) {
    return next(error);
  }
}

module.exports = { listNotifications, getUnreadCount, markNotificationRead, markAllNotificationsRead };

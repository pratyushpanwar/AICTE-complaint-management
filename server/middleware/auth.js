const jwt = require('jsonwebtoken');
const pool = require('../config/db');

const ROLES = Object.freeze([
  'admin',
  'rb_officer',
  'pgrc_officer',
  'bureau_officer',
  'regional_officer',
  'senior_management',
]);

async function authenticate(req, res, next) {
  const authorization = req.get('authorization');
  if (!authorization || !authorization.startsWith('Bearer ')) {
    return res.status(401).json({ message: 'Authentication required. Provide a bearer token.' });
  }

  const token = authorization.slice('Bearer '.length).trim();
  if (!token) {
    return res.status(401).json({ message: 'Authentication required. Provide a bearer token.' });
  }

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET, {
      algorithms: ['HS256'],
      issuer: 'aicte-complaints-api',
      audience: 'aicte-complaints-client',
    });
    if (!payload.sub || !/^\d+$/.test(String(payload.sub))) {
      return res.status(401).json({ message: 'Invalid or expired token.' });
    }

    const result = await pool.query(
      'SELECT id, name, email, role, bureau_cell, region, is_active, created_at FROM users WHERE id = $1',
      [payload.sub],
    );
    const user = result.rows[0];
    if (!user || !user.is_active) {
      return res.status(401).json({ message: 'This account is unavailable. Please sign in again.' });
    }
    if (!ROLES.includes(user.role)) {
      return res.status(403).json({ message: 'This account has an invalid role.' });
    }

    req.user = user;
    return next();
  } catch (error) {
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError' || error.name === 'NotBeforeError') {
      return res.status(401).json({ message: 'Invalid or expired token.' });
    }
    return next(error);
  }
}

function requireRole(...allowedRoles) {
  const invalidRole = allowedRoles.find((role) => !ROLES.includes(role));
  if (invalidRole) throw new Error(`Unknown role configured for route: ${invalidRole}`);

  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ message: 'Authentication required.' });
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ message: 'You do not have permission to access this resource.' });
    }
    return next();
  };
}

module.exports = { ROLES, authenticate, requireRole };

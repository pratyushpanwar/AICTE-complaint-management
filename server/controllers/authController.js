const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const pool = require('../config/db');
const { ROLES } = require('../middleware/auth');

function publicUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    bureau_cell: user.bureau_cell,
    region: user.region,
    created_at: user.created_at,
  };
}

async function login(req, res, next) {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!email || !password) {
    return res.status(400).json({ message: 'Email and password are required.' });
  }

  try {
    const result = await pool.query(
      'SELECT id, name, email, password, role, bureau_cell, region, is_active, created_at FROM users WHERE LOWER(email) = $1',
      [email],
    );
    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(password, user.password))) {
      return res.status(401).json({ message: 'Invalid email or password.' });
    }
    if (!user.is_active) {
      return res.status(403).json({ message: 'This account is inactive. Contact an administrator.' });
    }
    if (!ROLES.includes(user.role)) {
      return res.status(403).json({ message: 'This account is not assigned a valid role.' });
    }

    const token = jwt.sign({}, process.env.JWT_SECRET, {
      algorithm: 'HS256',
      subject: String(user.id),
      issuer: 'aicte-complaints-api',
      audience: 'aicte-complaints-client',
      expiresIn: process.env.JWT_EXPIRES_IN || '8h',
    });
    return res.json({ token, user: publicUser(user) });
  } catch (error) {
    return next(error);
  }
}

function me(req, res) {
  return res.json({ user: publicUser(req.user) });
}

module.exports = { login, me };

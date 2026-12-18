const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.PGHOST || process.env.DB_HOST || '/tmp',
  port: Number(process.env.PGPORT || process.env.DB_PORT || 5432),
  database: process.env.PGDATABASE || process.env.DB_NAME || 'aicte_complaints',
  user: process.env.PGUSER || process.env.DB_USER || process.env.USER,
  password: process.env.PGPASSWORD || process.env.DB_PASSWORD || undefined,
});

module.exports = pool;

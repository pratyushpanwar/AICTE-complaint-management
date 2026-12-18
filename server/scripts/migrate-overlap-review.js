const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const pool = require('../config/db');

async function main() {
  try {
    const migrationPath = path.join(__dirname, '..', 'migrations', '0071_structured_overlap_review.sql');
    await pool.query(fs.readFileSync(migrationPath, 'utf8'));
    console.log('Structured overlap review migration applied successfully.');
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});

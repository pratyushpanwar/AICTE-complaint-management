require('dotenv').config();

const bcrypt = require('bcryptjs');
const pool = require('../config/db');

const demoEmails = [
  'admin@aicte.in',
  'rb.officer@aicte.in',
  'pgrc.officer@aicte.in',
  'bureau.officer@aicte.in',
  'senior@aicte.in',
];

async function setDemoPasswords() {
  if (process.env.NODE_ENV !== 'development') {
    throw new Error('Refusing to set demo passwords unless NODE_ENV=development.');
  }
  const password = process.env.DEMO_SEED_PASSWORD;
  if (!password || password.length < 12) {
    throw new Error('Set a development-only DEMO_SEED_PASSWORD of at least 12 characters.');
  }

  const hash = await bcrypt.hash(password, 12);
  try {
    const result = await pool.query(
      'UPDATE users SET password = $1 WHERE email = ANY($2::text[]) RETURNING email',
      [hash, demoEmails],
    );
    console.log(`Updated development password for ${result.rowCount} demo user(s).`);
    if (result.rowCount !== demoEmails.length) {
      console.warn(`Expected ${demoEmails.length} seeded demo accounts; found ${result.rowCount}. Run the database seed first.`);
    }
  } finally {
    await pool.end();
  }
}

setDemoPasswords().catch(async (error) => {
  console.error(`Could not set demo passwords: ${error.message}`);
  await pool.end();
  process.exitCode = 1;
});

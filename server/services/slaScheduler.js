const cron = require('node-cron');
const pool = require('../config/db');
const { scanSlaNotifications } = require('./notificationService');

const DEFAULT_SCHEDULE = '0 2 * * *';
const DEFAULT_TIMEZONE = 'Asia/Kolkata';
let scheduledTask = null;
let scanInProgress = false;

function dateInTimezone(timezone, instant = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

async function runSlaScan({ asOfDate = new Date().toISOString().slice(0, 10), database = pool } = {}) {
  const client = await database.connect();
  let transactionStarted = false;
  try {
    await client.query('BEGIN');
    transactionStarted = true;
    const result = await scanSlaNotifications(client, { asOfDate });
    await client.query('COMMIT');
    transactionStarted = false;
    return result;
  } catch (error) {
    if (transactionStarted) await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

function startSlaScheduler({
  scheduleExpression = process.env.SLA_CRON_SCHEDULE || DEFAULT_SCHEDULE,
  timezone = process.env.SLA_TIMEZONE || DEFAULT_TIMEZONE,
  database = pool,
  logger = console,
} = {}) {
  if (scheduledTask) return scheduledTask;
  if (!cron.validate(scheduleExpression)) throw new Error('SLA_CRON_SCHEDULE must be a valid cron expression.');
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
  } catch {
    throw new Error('SLA_TIMEZONE must be a valid IANA timezone.');
  }
  scheduledTask = cron.schedule(scheduleExpression, async () => {
    if (scanInProgress) return;
    scanInProgress = true;
    try {
      const result = await runSlaScan({ database, asOfDate: dateInTimezone(timezone) });
      logger.info(`SLA scan complete: ${result.created} notifications created from ${result.candidates} candidates.`);
    } catch (error) {
      logger.error('SLA scan failed:', error);
    } finally {
      scanInProgress = false;
    }
  }, { timezone, name: 'aicte-complaint-sla-monitor' });
  return scheduledTask;
}

function stopSlaScheduler() {
  if (!scheduledTask) return false;
  scheduledTask.stop();
  scheduledTask = null;
  return true;
}

module.exports = { startSlaScheduler, stopSlaScheduler, runSlaScan, dateInTimezone, DEFAULT_SCHEDULE, DEFAULT_TIMEZONE };

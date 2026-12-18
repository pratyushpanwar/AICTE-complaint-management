async function createEventNotification(client, { eventId, userId, complaintId, type, message }) {
  if (userId === null || userId === undefined) return false;
  if (!Number.isSafeInteger(Number(eventId)) || Number(eventId) <= 0) {
    throw new TypeError('A persisted action-history event ID is required for notification deduplication.');
  }
  const dedupeKey = `history:${eventId}:user:${userId}:type:${type}`;
  const result = await client.query(
    `INSERT INTO notifications (user_id, message, type, complaint_id, dedupe_key)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (dedupe_key) DO NOTHING
     RETURNING id`,
    [userId, message, type, complaintId, dedupeKey],
  );
  return result.rowCount === 1;
}

const SLA_REMINDER_DAYS = [7, 3, 1];

function asIsoDate(value) {
  if (typeof value === 'string') return value.slice(0, 10);
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return '';
}

function buildSlaNotificationEvents(rows, asOfDate) {
  const referenceDate = new Date(`${asIsoDate(asOfDate)}T00:00:00.000Z`);
  if (Number.isNaN(referenceDate.getTime())) throw new TypeError('A valid scan date is required.');
  const events = [];
  for (const row of rows) {
    if (!row.assigned_officer || row.status === 'disposed' || !row.expected_disposal_date) continue;
    const deadline = asIsoDate(row.expected_disposal_date);
    const deadlineDate = new Date(`${deadline}T00:00:00.000Z`);
    const daysUntil = Math.round((deadlineDate.getTime() - referenceDate.getTime()) / 86400000);
    if (daysUntil < 0) {
      events.push({
        userId: row.assigned_officer,
        complaintId: row.id,
        type: 'sla_overdue',
        deadline,
        dedupeKey: `sla:overdue:complaint:${row.id}:deadline:${deadline}`,
        message: `Complaint ${row.case_id} is overdue. Its expected disposal date was ${deadline}.`,
      });
    } else if (SLA_REMINDER_DAYS.includes(daysUntil)) {
      events.push({
        userId: row.assigned_officer,
        complaintId: row.id,
        type: 'sla_reminder',
        deadline,
        daysUntil,
        dedupeKey: `sla:reminder:complaint:${row.id}:deadline:${deadline}:days:${daysUntil}:user:${row.assigned_officer}`,
        message: `Complaint ${row.case_id} is due in ${daysUntil} ${daysUntil === 1 ? 'day' : 'days'} (${deadline}).`,
      });
    }
  }
  return events;
}

async function scanSlaNotifications(client, { asOfDate = new Date().toISOString().slice(0, 10) } = {}) {
  const candidates = await client.query(
    `SELECT id, case_id, status, assigned_officer, expected_disposal_date
     FROM complaints
     WHERE assigned_officer IS NOT NULL
       AND expected_disposal_date IS NOT NULL
       AND status <> 'disposed'
       AND (expected_disposal_date < $1::date
         OR expected_disposal_date IN ($1::date + 1, $1::date + 3, $1::date + 7))
     ORDER BY expected_disposal_date, id`,
    [asOfDate],
  );
  const events = buildSlaNotificationEvents(candidates.rows, asOfDate);
  let created = 0;
  for (const event of events) {
    const result = await client.query(
      `INSERT INTO notifications (user_id, message, type, complaint_id, dedupe_key)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (dedupe_key) DO NOTHING
       RETURNING id`,
      [event.userId, event.message, event.type, event.complaintId, event.dedupeKey],
    );
    if (result.rowCount === 1) created += 1;
  }
  return { candidates: candidates.rowCount, notifications: events.length, created };
}

function registrationNotificationEvents({ eventId, userId, complaintId, caseId }) {
  return userId ? [{
    eventId,
    userId,
    complaintId,
    type: 'assignment',
    message: `New complaint ${caseId} was assigned to you.`,
  }] : [];
}

function complaintActionNotificationEvents({ eventId, complaintId, caseId, oldOfficerId, newOfficerId, status, bureau }) {
  if (status === 'transferred') {
    const recipients = [...new Set([oldOfficerId, newOfficerId].filter(Boolean))];
    const events = recipients.map((userId) => ({
      eventId,
      userId,
      complaintId,
      type: 'transfer',
      message: userId === newOfficerId
        ? `Complaint ${caseId} was transferred to ${bureau}${newOfficerId === oldOfficerId ? ' and remains assigned to you' : ', with you as the assigned officer'}.`
        : `Complaint ${caseId} was transferred from your assignment to ${bureau}.`,
    }));
    if (newOfficerId && newOfficerId !== oldOfficerId) {
      events.push({
        eventId,
        userId: newOfficerId,
        complaintId,
        type: 'assignment',
        message: `Complaint ${caseId} was assigned to you following a transfer to ${bureau}.`,
      });
    }
    return events;
  }
  if (!newOfficerId) return [];
  const escalated = status === 'escalated';
  return [{
    eventId,
    userId: newOfficerId,
    complaintId,
    type: escalated ? 'escalation' : 'status_change',
    message: escalated
      ? `Complaint ${caseId} was escalated for review.`
      : `Complaint ${caseId} status changed to ${status.replaceAll('_', ' ')}.`,
  }];
}

async function createNotificationsForEvents(client, events) {
  const created = [];
  for (const event of events) {
    if (await createEventNotification(client, event)) created.push(event);
  }
  return created;
}

module.exports = {
  createEventNotification,
  buildSlaNotificationEvents,
  scanSlaNotifications,
  SLA_REMINDER_DAYS,
  createNotificationsForEvents,
  registrationNotificationEvents,
  complaintActionNotificationEvents,
};

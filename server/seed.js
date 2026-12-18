require('dotenv').config();

const bcrypt = require('bcryptjs');
const { randomBytes } = require('crypto');
const pool = require('./config/db');

const demoUsers = [
  { name: 'System Administrator', email: 'admin@aicte.in', role: 'admin', bureau: null, region: null },
  { name: 'Rajesh Kumar', email: 'rb.officer@aicte.in', role: 'rb_officer', bureau: 'RB', region: 'South' },
  { name: 'Priya Sharma', email: 'pgrc.officer@aicte.in', role: 'pgrc_officer', bureau: 'PGRC', region: 'North' },
  { name: 'Anand Verma', email: 'bureau.officer@aicte.in', role: 'bureau_officer', bureau: 'Approval Bureau', region: 'West' },
  { name: 'Sunita Rao', email: 'senior@aicte.in', role: 'senior_management', bureau: null, region: null },
];

const demoInstitutions = [
  ['1-123456789', "St. Joseph's College of Engineering", 'OMR, Chennai', 'South', 'Tamil Nadu', 'Engineering'],
  ['1-987654321', 'Narsee Monjee Institute of Management Studies', 'Vile Parle, Mumbai', 'West', 'Maharashtra', 'Management'],
  ['1-456789123', 'Veermata Jijabai Technological Institute', 'Matunga, Mumbai', 'West', 'Maharashtra', 'Engineering'],
  ['1-321654987', 'RV College of Engineering', 'Mysuru Road, Bengaluru', 'South', 'Karnataka', 'Engineering'],
  ['1-654321789', 'Indian Institute of Engineering Science and Technology', 'Shibpur, Howrah', 'East', 'West Bengal', 'Engineering'],
];

const demoComplaints = [
  { institution: '1-123456789', category: 'Fee Refund', bureau: 'PGRC', description: 'Students report delays in fee refunds after withdrawal from the programme.', complainant: 'Student Association', status: 'pending', priority: 'high' },
  { institution: '1-123456789', category: 'Faculty Issues', bureau: 'RB', description: 'Concerns about vacant teaching posts in the Computer Science department.', complainant: 'Parent Council', status: 'under_process', priority: 'normal' },
  { institution: '1-987654321', category: 'Infrastructure', bureau: 'Approval Bureau', description: 'Hostel capacity and safety facilities may not match the approved intake.', complainant: 'Student Council', status: 'under_process', priority: 'normal' },
  { institution: '1-987654321', category: 'Admissions', bureau: 'RB', description: 'Complaint alleging admissions beyond the sanctioned programme intake.', complainant: 'Regional Office', status: 'escalated', priority: 'urgent' },
  { institution: '1-456789123', category: 'Fee Refund', bureau: 'PGRC', description: 'Alumni allege collection of fees above the published fee structure.', complainant: 'Former Student', status: 'transferred', priority: 'high' },
  { institution: '1-456789123', category: 'Examination', bureau: 'RB', description: 'Request to review examination grievance handling and published results.', complainant: 'Student Representative', status: 'under_process', priority: 'normal' },
  { institution: '1-321654987', category: 'Placement', bureau: 'Approval Bureau', description: 'Request to verify placement figures included in recent institutional reporting.', complainant: 'Alumni Group', status: 'disposed', priority: 'normal' },
  { institution: '1-321654987', category: 'Infrastructure', bureau: 'PGRC', description: 'Laboratory equipment availability reported below the approved programme needs.', complainant: 'Faculty Member', status: 'pending', priority: 'high' },
  { institution: '1-654321789', category: 'Infrastructure', bureau: 'Approval Bureau', description: 'Inspection follow-up requested for workshop and laboratory facilities.', complainant: 'Inspection Team', status: 'pending', priority: 'normal' },
  { institution: '1-123456789', category: 'Faculty Issues', bureau: 'PGRC', description: 'Faculty members report delayed salary payments for the previous quarter.', complainant: 'Faculty Representative', status: 'under_process', priority: 'urgent' },
];

async function seed() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    for (const user of demoUsers) {
      // New demo accounts receive unique, unlogged random passwords. No credential is committed or printed.
      const passwordHash = await bcrypt.hash(randomBytes(32).toString('hex'), 10);
      await client.query(
        `INSERT INTO users (name, email, password, role, bureau_cell, region)
         VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (email) DO NOTHING`,
        [user.name, user.email, passwordHash, user.role, user.bureau, user.region],
      );
    }

    for (const institution of demoInstitutions) {
      await client.query(
        `INSERT INTO institutions (aicte_id, name, address, region, state, type)
         VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (aicte_id) DO NOTHING`,
        institution,
      );
    }

    const usersResult = await client.query('SELECT id, email, bureau_cell FROM users WHERE email = ANY($1::text[])', [demoUsers.map((user) => user.email)]);
    const usersByEmail = new Map(usersResult.rows.map((user) => [user.email, user]));
    const admin = usersByEmail.get('admin@aicte.in');

    const institutionsResult = await client.query('SELECT id, aicte_id FROM institutions WHERE aicte_id = ANY($1::text[])', [demoInstitutions.map((institution) => institution[0])]);
    const institutionsByAicteId = new Map(institutionsResult.rows.map((institution) => [institution.aicte_id, institution]));

    for (let index = 0; index < demoComplaints.length; index += 1) {
      const item = demoComplaints[index];
      const caseId = `DEMO-SIH26264-${String(index + 1).padStart(3, '0')}`;
      const institution = institutionsByAicteId.get(item.institution);
      const officer = usersResult.rows.find((user) => user.bureau_cell === item.bureau) || admin;
      const inserted = await client.query(
        `INSERT INTO complaints
          (case_id, institution_id, date_of_receipt, category, description, complainant_name,
           assigned_bureau, assigned_officer, status, priority, expected_disposal_date,
           last_action, next_action, last_action_date)
         VALUES ($1, $2, CURRENT_DATE - ($3::integer), $4, $5, $6, $7, $8, $9, $10,
           CURRENT_DATE + 20, 'Initial review completed', 'Review supporting documents', NOW() - INTERVAL '2 days')
         ON CONFLICT (case_id) DO NOTHING RETURNING id`,
        [caseId, institution.id, 30 + index * 3, item.category, item.description, item.complainant, item.bureau, officer.id, item.status, item.priority],
      );
      const complaintResult = inserted.rowCount
        ? inserted
        : await client.query('SELECT id FROM complaints WHERE case_id = $1', [caseId]);
      const complaintId = complaintResult.rows[0].id;

      await client.query(
        `INSERT INTO action_history (complaint_id, action_type, action_description, performed_by, bureau, new_status)
         SELECT $1, 'created', 'Demo complaint registered', $2, $3, 'pending'
         WHERE NOT EXISTS (SELECT 1 FROM action_history WHERE complaint_id = $1 AND action_type = 'created')`,
        [complaintId, admin.id, item.bureau],
      );
      if (item.status !== 'pending') {
        await client.query(
          `INSERT INTO action_history (complaint_id, action_type, action_description, performed_by, bureau, new_status)
           SELECT $1, 'status_change', $2, $3, $4, $5::varchar
           WHERE NOT EXISTS (SELECT 1 FROM action_history WHERE complaint_id = $1 AND action_type = 'status_change' AND new_status = $5::varchar)`,
          [complaintId, `Status updated to ${item.status}`, officer.id, item.bureau, item.status],
        );
      }
      await client.query(
        `INSERT INTO notifications (user_id, message, type, complaint_id)
         SELECT $1, $2, 'assignment', $3
         WHERE NOT EXISTS (SELECT 1 FROM notifications WHERE user_id = $1 AND type = 'assignment' AND complaint_id = $3)`,
        [officer.id, `Demo case assigned: ${caseId}`, complaintId],
      );
    }

    const overlapPairs = [
      ['DEMO-SIH26264-001', 'DEMO-SIH26264-002'],
      ['DEMO-SIH26264-005', 'DEMO-SIH26264-006'],
    ];
    for (const [firstCase, secondCase] of overlapPairs) {
      const pair = await client.query(
        `SELECT c1.id AS first_id, c2.id AS second_id, c1.institution_id
         FROM complaints c1 JOIN complaints c2 ON c1.institution_id = c2.institution_id
         WHERE c1.case_id = $1 AND c2.case_id = $2`,
        [firstCase, secondCase],
      );
      if (pair.rowCount) {
        await client.query(
          `INSERT INTO overlap_flags (complaint_id_1, complaint_id_2, institution_id)
           VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
          [pair.rows[0].first_id, pair.rows[0].second_id, pair.rows[0].institution_id],
        );
      }
    }

    await client.query(
      `INSERT INTO notifications (user_id, message, type, complaint_id)
       SELECT $1, 'Demo overlap alert: multiple bureaus are reviewing cases for the same institution.', 'overlap', c.id
       FROM complaints c
       WHERE c.case_id = 'DEMO-SIH26264-001'
         AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.user_id = $1 AND n.type = 'overlap' AND n.complaint_id = c.id)`,
      [admin.id],
    );

    await client.query('COMMIT');
    console.log('Seed complete: 5 demo users, 5 institutions, 10 complaints. Passwords were generated randomly and were not displayed.');
  } catch (error) {
    await client.query('ROLLBACK');
    console.error(`Seed failed: ${error.message}`);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

seed();

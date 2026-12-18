const DETECT_OVERLAPS_SQL = `
  WITH active_complaints AS (
    SELECT c.id, c.institution_id, c.assigned_bureau, c.status, i.name AS institution_name
    FROM complaints c
    JOIN institutions i ON i.id = c.institution_id
    WHERE c.status <> 'disposed'
  ), candidates AS (
    SELECT a.id AS complaint_id_1, b.id AS complaint_id_2,
           CASE WHEN a.institution_id = b.institution_id THEN a.institution_id ELSE NULL END AS institution_id,
           CASE WHEN a.institution_id = b.institution_id THEN 'exact' ELSE 'possible_duplicate' END AS match_type
    FROM active_complaints a
    JOIN active_complaints b ON a.id < b.id
    WHERE ($1::integer IS NULL OR a.id = $1 OR b.id = $1)
      AND (
        a.institution_id = b.institution_id
        OR (a.institution_id <> b.institution_id AND similarity(a.institution_name, b.institution_name) > 0.5)
      )
  )
  INSERT INTO overlap_flags (complaint_id_1, complaint_id_2, institution_id, match_type)
  SELECT complaint_id_1, complaint_id_2, institution_id, match_type
  FROM candidates
  ON CONFLICT DO NOTHING
`;

async function detectOverlaps(client, complaintId = null) {
  const result = await client.query(DETECT_OVERLAPS_SQL, [complaintId]);
  return result.rowCount;
}

module.exports = { detectOverlaps };

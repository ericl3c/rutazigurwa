const crypto = require('crypto');
const pool = require('../db');
const { AppError } = require('../errors');

async function existingResults(client, participantId, roundNumber) {
  const r = await client.query(
    `SELECT d.draw_number, d.drawn_at, a.full_name AS assigned_name
     FROM draws d
     JOIN family_members a ON a.id=d.assigned_member_id
     WHERE d.participant_id=$1 AND d.round_number=$2
     ORDER BY d.draw_number`,
    [participantId, roundNumber]);
  return r.rows;
}
async function existingResult(client, participantId, roundNumber) {
  return (await existingResults(client, participantId, roundNumber))[0] || null;
}
async function attempt(participantId, db) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const s = (await client.query('SELECT status, matching_mode, round_number FROM lottery_settings WHERE id=1 FOR SHARE')).rows[0];
    // FOR NO KEY UPDATE does not clash with the foreign-key checks of other draws (avoids deadlocks). Serialises repeated/simultaneous requests from the same person
    const p = (await client.query('SELECT id, gender, is_active FROM family_members WHERE id=$1 FOR NO KEY UPDATE', [participantId])).rows[0];
    if (!p || !p.is_active) throw new AppError(403, 'NOT_ELIGIBLE', 'You are not eligible to participate.');
    const priorResults = await existingResults(client, p.id, s.round_number);
    if (priorResults.length >= 2 || (p.gender === 'male' && priorResults.length >= 1)) {
      const prior = priorResults[priorResults.length - 1];
      await client.query('COMMIT');
      return { alreadyDrawn: true, assignedName: prior.assigned_name, drawnAt: prior.drawn_at, drawNumber: prior.draw_number };
    }

    let drawNumber = 1;
    if (priorResults.length === 1) {
      const permission = (await client.query(
        `SELECT gender, used_at FROM extra_vote_permissions
         WHERE member_id=$1 AND round_number=$2 FOR UPDATE`,
        [p.id, s.round_number]
      )).rows[0];
      if (!permission) {
        const prior = priorResults[0];
        await client.query('COMMIT');
        return { alreadyDrawn: true, assignedName: prior.assigned_name, drawnAt: prior.drawn_at, drawNumber: prior.draw_number };
      }
      if (permission.gender !== p.gender) {
        throw new AppError(403, 'EXTRA_VOTE_GENDER_MISMATCH', 'Your extra vote permission is no longer valid for your gender group.');
      }
      if (permission.used_at) {
        throw new AppError(409, 'EXTRA_VOTE_USED', 'Your extra vote has already been used.');
      }
      drawNumber = 2;
    }

    if (s.status === 'not_started') throw new AppError(409, 'NOT_STARTED', 'The lottery has not started yet.');
    if (s.status === 'paused') throw new AppError(409, 'PAUSED', 'The lottery is paused. Please try again later.');
    if (s.status === 'closed') throw new AppError(409, 'CLOSED', 'The lottery is closed. Participation has ended.');

    // A target may be drawn once by default, or at most twice when Admin
    // explicitly selected that member for repeat matching in this round.
    const cands = (await client.query(
      `SELECT m.id, m.full_name FROM family_members m
        WHERE m.is_active AND m.gender <> $1 AND m.id <> $2
          AND (
            SELECT count(*) FROM draws d
            WHERE d.assigned_member_id = m.id AND d.round_number = $3
          ) < CASE WHEN EXISTS (
            SELECT 1 FROM repeat_match_permissions rp
            WHERE rp.member_id = m.id AND rp.round_number = $3
          ) THEN 2 ELSE 1 END
        ORDER BY m.id`, [p.gender, p.id, s.round_number])).rows;
    if (cands.length === 0) throw new AppError(409, 'NO_CANDIDATES', 'No eligible people are left to draw.');

    const pick = cands[crypto.randomInt(cands.length)];   // cryptographically secure
    const ins = await client.query(
      'INSERT INTO draws (participant_id, assigned_member_id, matching_mode, round_number, draw_number) VALUES ($1,$2,$3,$4,$5) RETURNING drawn_at',
      [p.id, pick.id, s.matching_mode, s.round_number, drawNumber]);
    if (drawNumber === 2) {
      await client.query(
        `INSERT INTO audit_logs (action, entity_type, entity_id, details)
         VALUES ('extra_vote_used','extra_vote_permission',$1,$2::jsonb)`,
        [String(p.id), JSON.stringify({ gender: p.gender, round_number: s.round_number })]
      );
    }
    await client.query('COMMIT');
    return { alreadyDrawn: false, assignedName: pick.full_name, drawnAt: ins.rows[0].drawn_at, drawNumber };
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    throw e;
  } finally { client.release(); }
}

// Retries when another participant grabbed the same person at the same instant (unique violation)
async function performDraw(participantId, db = pool) {
  for (let i = 0; i < 6; i++) {
    try { return await attempt(participantId, db); }
    catch (e) { if ((e.code === '23505' || e.code === '40P01') && i < 5) continue; throw e; }
  }
}
module.exports = { performDraw, existingResult, existingResults };

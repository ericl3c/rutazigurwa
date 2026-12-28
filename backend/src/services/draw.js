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
    if (priorResults.length >= 1) {
      const prior = priorResults[0];
      await client.query('COMMIT');
      return { alreadyDrawn: true, assignedName: prior.assigned_name, drawnAt: prior.drawn_at, drawNumber: prior.draw_number };
    }

    const drawNumber = 1;

    if (s.status === 'not_started') throw new AppError(409, 'NOT_STARTED', 'The lottery has not started yet.');
    if (s.status === 'paused') throw new AppError(409, 'PAUSED', 'The lottery is paused. Please try again later.');
    if (s.status === 'closed') throw new AppError(409, 'CLOSED', 'The lottery is closed. Participation has ended.');

    // A participant may only draw someone of the opposite gender.
    // Everyone in the smaller group is first selected once. If the other
    // group has more participants, the randomly preselected repeat targets
    // may be selected one additional time.
    const cands = (await client.query(
      `SELECT m.id, m.full_name,
              count(d.id)::int AS assigned_count,
              (rp.member_id IS NOT NULL) AS repeat_allowed
       FROM family_members m
       LEFT JOIN draws d
         ON d.assigned_member_id=m.id AND d.round_number=$3
       LEFT JOIN repeat_match_permissions rp
         ON rp.member_id=m.id AND rp.round_number=$3
       WHERE m.is_active AND m.id <> $1 AND m.gender <> $2
       GROUP BY m.id, rp.member_id
       ORDER BY m.id`,
      [p.id, p.gender, s.round_number]
    )).rows;
    const firstTimeTargets = cands.filter((candidate) => Number(candidate.assigned_count) === 0);
    const repeatTargets = cands.filter((candidate) =>
      candidate.repeat_allowed && Number(candidate.assigned_count) < 2
    );
    const eligibleTargets = firstTimeTargets.length ? firstTimeTargets : repeatTargets;
    if (eligibleTargets.length === 0) {
      throw new AppError(409, 'NO_CANDIDATES', 'No eligible opposite-gender targets are left to draw.');
    }

    // Preserve the final-pair safeguard when the other remaining participant
    // is an eligible target; otherwise choose randomly from eligible targets.
    const remainingParticipants = (await client.query(
      `SELECT m.id FROM family_members m
       WHERE m.is_active AND NOT EXISTS (
         SELECT 1 FROM draws d
         WHERE d.participant_id=m.id AND d.round_number=$1
       ) ORDER BY m.id`,
      [s.round_number]
    )).rows;
    let pick;
    if (remainingParticipants.length === 2) {
      const lastParticipantId = remainingParticipants.find((m) => m.id !== p.id)?.id;
      pick = eligibleTargets.find((candidate) => candidate.id === lastParticipantId);
    }
    if (!pick) pick = eligibleTargets[crypto.randomInt(eligibleTargets.length)]; // cryptographically secure
    const ins = await client.query(
      'INSERT INTO draws (participant_id, assigned_member_id, matching_mode, round_number, draw_number) VALUES ($1,$2,$3,$4,$5) RETURNING drawn_at',
      [p.id, pick.id, s.matching_mode, s.round_number, drawNumber]);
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

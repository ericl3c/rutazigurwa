const router = require('express').Router();
const rateLimit = require('express-rate-limit');
const pool = require('../db');
const { AppError, wrap } = require('../errors');
const { requireMember } = require('../middleware/auth');
const { issueToken } = require('../services/authToken');
const { performDraw, existingResults } = require('../services/draw');

const loginLimiter = rateLimit({ skip: () => process.env.NODE_ENV === 'test' && !process.env.TEST_RATE_LIMIT, windowMs: 15 * 60 * 1000, limit: 15, standardHeaders: true, legacyHeaders: false,
  handler: (req, res, next) => next(new AppError(429, 'RATE_LIMITED', 'Too many attempts. Please wait a few minutes.')) });
const drawLimiter = rateLimit({ skip: () => process.env.NODE_ENV === 'test' && !process.env.TEST_RATE_LIMIT, windowMs: 60 * 1000, limit: 10, handler: (req, res, next) => next(new AppError(429, 'RATE_LIMITED', 'Too many requests.')) });
const CODE_RE = /^RUT-\d{3,6}$/;
const getLotteryState = async () => (await pool.query('SELECT status, round_number FROM lottery_settings WHERE id=1')).rows[0];
const registerLimiter = rateLimit({ skip: () => process.env.NODE_ENV === 'test' && !process.env.TEST_RATE_LIMIT, windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false,
  handler: (req, res, next) => next(new AppError(429, 'RATE_LIMITED', 'Too many registration attempts. Please wait and try again.')) });
const insertPhoneConflict = (e) => {
  if (e.code === '23505' && e.constraint === 'idx_family_members_phone_digits_unique')
    throw new AppError(409, 'PHONE_IN_USE', 'This phone number is already registered.');
  throw e;
};

router.post('/member/register', registerLimiter, wrap(async (req, res) => {
  const body = req.body || {};
  const fullName = String(body.full_name || '').trim();
  const gender = body.gender;
  const phone = body.phone_number == null ? '' : String(body.phone_number).trim();
  if (!fullName || fullName.length > 100) throw new AppError(400, 'VALIDATION', 'Full name is required (max 100 characters).');
  if (!['male', 'female'].includes(gender)) throw new AppError(400, 'VALIDATION', 'Gender must be male or female.');
  if (phone && !/^\+?[0-9 ()-]{6,30}$/.test(phone)) throw new AppError(400, 'VALIDATION', 'Phone number looks invalid.');
  let result;
  try {
    result = await pool.query(
      'INSERT INTO family_members (full_name, gender, phone_number) VALUES ($1,$2,$3) RETURNING id, member_code, full_name',
      [fullName, gender, phone || null]);
  } catch (e) { insertPhoneConflict(e); }
  res.status(201).json(result.rows[0]);
}));

router.post('/member/login', loginLimiter, wrap(async (req, res) => {
  const code = String((req.body || {}).member_code || '').trim().toUpperCase();
  const generic = new AppError(401, 'INVALID_ID', 'We could not find an active member with that ID. Please check it and try again.');
  if (!CODE_RE.test(code)) throw generic;
  const r = await pool.query('SELECT id, is_active FROM family_members WHERE member_code=$1', [code]);
  if (!r.rows[0] || !r.rows[0].is_active) throw generic;       // same message for unknown and inactive
  res.json({ ok: true, access_token: issueToken('member', r.rows[0].id) });
}));

router.post('/member/logout', requireMember, (req, res) => res.json({ ok: true }));

router.get('/member/me', requireMember, wrap(async (req, res) => {
  const state = await getLotteryState();
  const results = await existingResults(pool, req.member.id, state.round_number);
  const contribution = (await pool.query(`
    SELECT s.name AS season_name, sc.required_amount, sc.credit_applied,
      COALESCE(SUM(p.amount) FILTER (WHERE p.status='confirmed'),0)::numeric(14,2) AS amount_paid,
      CASE WHEN sc.credit_applied+COALESCE(SUM(p.amount) FILTER (WHERE p.status='confirmed'),0) >= sc.required_amount THEN 'paid'
           WHEN sc.credit_applied+COALESCE(SUM(p.amount) FILTER (WHERE p.status='confirmed'),0) > 0 THEN 'partially_paid'
           ELSE 'unpaid' END AS payment_status
    FROM seasons s
    JOIN season_contributions sc ON sc.season_id=s.id AND sc.member_id=$1
    LEFT JOIN payments p ON p.contribution_id=sc.id
    WHERE s.status='active'
    GROUP BY s.id, sc.id
    ORDER BY s.id DESC
    LIMIT 1
  `, [req.member.id])).rows[0] || null;
  res.json({ name: req.member.full_name, member_code: req.member.member_code,
    gender: req.member.gender, phone_number: req.member.phone_number,
    lottery_status: state.status, lottery_round: state.round_number,
    contribution,
    has_drawn: results.length > 0, vote_count: results.length,
    can_draw: results.length === 0,
    has_extra_vote: false, extra_vote_available: false, extra_vote_used: false });
}));

router.get('/member/my-result', requireMember, wrap(async (req, res) => {
  const state = await getLotteryState();
  const results = await existingResults(pool, req.member.id, state.round_number);
  if (!results.length) throw new AppError(404, 'NO_RESULT', 'You have not drawn yet in this round.');
  res.json({ assigned_name: results[0].assigned_name, drawn_at: results[0].drawn_at, results });
}));

router.get('/lottery/status', wrap(async (req, res) => res.json(await getLotteryState())));

router.post('/lottery/draw', drawLimiter, requireMember, wrap(async (req, res) => {
  const r = await performDraw(req.member.id);
  res.status(r.alreadyDrawn ? 200 : 201).json({ already_drawn: r.alreadyDrawn, assigned_name: r.assignedName, drawn_at: r.drawnAt, draw_number: r.drawNumber });
}));
module.exports = router;

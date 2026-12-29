const router = require('express').Router();
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const pool = require('../db');
const { AppError, wrap } = require('../errors');
const { verifyToken, issueDeveloperToken, DEVELOPER_ROLES } = require('../services/authToken');

const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12);
const loginLimiter = rateLimit({
  skip: () => process.env.NODE_ENV === 'test' && !process.env.TEST_RATE_LIMIT,
  windowMs: 15 * 60 * 1000,
  limit: 10,
  handler: (req, res, next) => next(new AppError(429, 'RATE_LIMITED', 'Too many login attempts. Try again later.')),
});

router.post('/developer/login', loginLimiter, wrap(async (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = req.body?.password;
  const bad = new AppError(401, 'INVALID_CREDENTIALS', 'Incorrect email or password.');
  if (!email || email.length > 254 || typeof password !== 'string' || password.length > 200) throw bad;
  const result = await pool.query(
    'SELECT id,email,password_hash,is_active FROM developers WHERE email_normalized=$1', [email]
  );
  const developer = result.rows[0];
  const valid = await bcrypt.compare(password, developer ? developer.password_hash : DUMMY_HASH);
  if (!developer || !developer.is_active || !valid) throw bad;
  await pool.query(
    `INSERT INTO developer_audit_logs(developer_id,developer_email,action,request_method,request_path)
     VALUES($1,$2,'login','POST','/api/developer/login')`, [developer.id, developer.email]
  );
  res.json({ ok: true, developer: { email: developer.email }, access_token: issueDeveloperToken(developer.id, developer.email) });
}));

router.post('/developer/select-role', wrap(async (req, res) => {
  const parts = String(req.get('Authorization') || '').trim().split(/\s+/);
  const claims = parts.length === 2 && parts[0].toLowerCase() === 'bearer'
    ? verifyToken(parts[1], 'developer') : null;
  if (!claims) throw new AppError(401, 'INVALID_TOKEN', 'Developer session is invalid or expired.');
  const role = req.body?.role;
  if (!DEVELOPER_ROLES.includes(role)) throw new AppError(403, 'FORBIDDEN', 'That role is not available.');
  const result = await pool.query('SELECT email,is_active FROM developers WHERE id=$1', [claims.id]);
  const developer = result.rows[0];
  if (!developer || !developer.is_active || developer.email !== claims.email) {
    throw new AppError(401, 'UNAUTHORIZED', 'Developer account is inactive.');
  }
  await pool.query(
    `INSERT INTO developer_audit_logs(developer_id,developer_email,effective_role,action,request_method,request_path)
     VALUES($1,$2,$3,'role_selected','POST','/api/developer/select-role')`,
    [claims.id, developer.email, role]
  );
  res.json({ ok: true, role, access_token: issueDeveloperToken(claims.id, developer.email, role) });
}));

module.exports = router;

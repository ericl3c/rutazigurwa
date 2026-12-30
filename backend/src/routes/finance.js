const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { randomBytes } = require('crypto');
const pool = require('../db');
const { AppError, wrap } = require('../errors');
const { requireAdmin } = require('../middleware/auth');
const { issueToken, verifyToken } = require('../services/authToken');

const PAYMENT_METHODS = ['momo', 'bank', 'cash', 'other'];
const transactionReference = (kind) => `RZ-${kind}-${Date.now().toString(36).toUpperCase()}-${randomBytes(5).toString('hex').toUpperCase()}`;
const ROLES = ['financialist', 'expense_approver', 'auditor'];
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12);
const money = (value, field = 'amount', allowZero = false) => {
  const n = Number(value);
  if (!Number.isFinite(n) || (allowZero ? n < 0 : n <= 0) || n > 999999999999) {
    throw new AppError(400, 'VALIDATION', `${field} must be a valid ${allowZero ? 'non-negative' : 'positive'} amount.`);
  }
  return n.toFixed(2);
};
const method = (value) => {
  if (!PAYMENT_METHODS.includes(value)) throw new AppError(400, 'VALIDATION', 'Choose a valid payment method.');
  return value;
};
const audit = async (client, actor, action, entityType, entityId, details = {}) => {
  await client.query(
    `INSERT INTO financial_audit_logs
     (actor_user_id, actor_role, action, entity_type, entity_id, details)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb)`,
    [actor.id || null, actor.developerId ? `developer_${actor.role}` : actor.role, action, entityType, entityId == null ? null : String(entityId), JSON.stringify(actor.developerId ? { ...details, developer_id: actor.developerId, developer_email: actor.developerEmail } : details)]
  );
};
const authenticateFinance = (req, res, next) => {
  const parts = String(req.get('Authorization') || '').trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer') {
    return next(new AppError(401, 'UNAUTHORIZED', 'Financial staff login required.'));
  }
  const claims = ROLES.map((role) => {
    const verified = verifyToken(parts[1], role);
    return verified ? { ...verified, role } : null;
  }).find(Boolean);
  const developerClaims = claims ? null : verifyToken(parts[1], 'developer');
  if (!claims && (!developerClaims || !ROLES.includes(developerClaims.selectedRole))) {
    return next(new AppError(401, 'INVALID_TOKEN', 'Session is invalid or expired.'));
  }
  if (developerClaims) {
    pool.query('SELECT email,is_active FROM developers WHERE id=$1', [developerClaims.id])
      .then(({ rows }) => {
        const developer = rows[0];
        if (!developer || !developer.is_active || developer.email !== developerClaims.email) {
          return next(new AppError(401, 'UNAUTHORIZED', 'Developer account is inactive.'));
        }
        req.financeUser = {
          id: null, username: developer.email, role: developerClaims.selectedRole,
          developerId: developerClaims.id, developerEmail: developer.email,
        };
        next();
      }).catch(next);
    return;
  }
  pool.query('SELECT id, username, role, is_active FROM financial_users WHERE id=$1', [claims.id])
    .then(({ rows }) => {
      const user = rows[0];
      if (!user || !user.is_active || user.role !== claims.role) {
        return next(new AppError(401, 'UNAUTHORIZED', 'Financial staff account is inactive.'));
      }
      req.financeUser = { id: user.id, username: user.username, role: user.role };
      next();
    }).catch(next);
};
const allow = (...roles) => (req, res, next) => {
  if (!roles.includes(req.financeUser.role)) return next(new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action.'));
  next();
};
const financeActor = (req) => req.financeUser;
const withClient = async (work) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};


// Apply stored member credits to a season's contribution obligations.
// This is an internal allocation only: it does not create a financial-ledger entry.
const lockExpenseCapacity = async (client, seasonId, excludeExpenseId = null) => {
  const season = (await client.query('SELECT id,opening_balance,status FROM seasons WHERE id=$1 FOR UPDATE', [seasonId])).rows[0];
  if (!season) throw new AppError(404, 'SEASON_NOT_FOUND', 'Season not found.');
  const totals = (await client.query(
    `SELECT (s.opening_balance + COALESCE(SUM(l.amount) FILTER (WHERE l.direction='credit' AND l.transaction_type <> 'opening_balance'),0)
      - COALESCE(SUM(l.amount) FILTER (WHERE l.direction='debit'),0))::numeric(14,2) AS available_balance,
      COALESCE((SELECT SUM(e.expense_amount) FROM expenses e WHERE e.season_id=s.id
        AND e.status IN ('pending_approval','approved') AND ($2::int IS NULL OR e.id<>$2)),0)::numeric(14,2) AS reserved_amount
     FROM seasons s LEFT JOIN financial_ledger l ON l.season_id=s.id WHERE s.id=$1 GROUP BY s.id`,
    [seasonId, excludeExpenseId]
  )).rows[0];
  const available = Number(totals.available_balance || 0);
  const reserved = Number(totals.reserved_amount || 0);
  return { available, reserved, free: available - reserved, status: season.status };
};

const applyMemberCredits = async (client, seasonId) => {
  const rows = (await client.query(
    `SELECT sc.id AS contribution_id, sc.member_id, sc.required_amount
     FROM season_contributions sc
     JOIN member_contribution_credit_balances b ON b.member_id=sc.member_id AND b.available_amount > 0
     WHERE sc.season_id=$1 AND sc.credit_applied < sc.required_amount
     ORDER BY sc.member_id
     FOR UPDATE OF sc`,
    [seasonId]
  )).rows;
  let appliedTotal = 0;
  for (const row of rows) {
    const balance = (await client.query(
      'SELECT available_amount FROM member_contribution_credit_balances WHERE member_id=$1 FOR UPDATE',
      [row.member_id]
    )).rows[0];
    const available = Number(balance?.available_amount || 0);
    const alreadyApplied = Number((await client.query('SELECT credit_applied FROM season_contributions WHERE id=$1', [row.contribution_id])).rows[0].credit_applied || 0);
    const amount = Math.min(available, Number(row.required_amount) - alreadyApplied);
    if (amount <= 0) continue;
    await client.query(
      'UPDATE member_contribution_credit_balances SET available_amount=available_amount-$1,updated_at=now() WHERE member_id=$2',
      [amount, row.member_id]
    );
    await client.query('UPDATE season_contributions SET credit_applied=credit_applied+$1 WHERE id=$2', [amount, row.contribution_id]);
    await client.query(
      `INSERT INTO member_contribution_credit_history(member_id,source_season_id,target_season_id,entry_type,amount,description)
       VALUES($1,NULL,$2,'applied',$3,'Member contribution credit applied to a new season')`,
      [row.member_id, seasonId, amount]
    );
    appliedTotal += amount;
  }
  return appliedTotal.toFixed(2);
};

// Admin-only season list used by the season-closing screen.
router.get('/admin/finance/seasons', requireAdmin, wrap(async (req, res) => {
  const r = await pool.query('SELECT id,name,start_date,end_date,status,opening_balance FROM seasons ORDER BY start_date DESC');
  res.json({ data: r.rows });
}));

router.get('/admin/finance/reports/:seasonId', requireAdmin, wrap(async (req, res) => {
  const seasonId = Number(req.params.seasonId);
  if (!Number.isSafeInteger(seasonId) || seasonId < 1) throw new AppError(400, 'VALIDATION', 'Choose a valid season.');
  const season = (await pool.query('SELECT id,name,start_date,end_date,status,opening_balance FROM seasons WHERE id=$1', [seasonId])).rows[0];
  if (!season) throw new AppError(404, 'SEASON_NOT_FOUND', 'Season not found.');
  const [summaryResult, contributionsResult, donationsResult, expensesResult, ledgerResult] = await Promise.all([
    pool.query(`SELECT s.id AS season_id,s.name AS season_name,s.status,s.opening_balance,
      (s.opening_balance + COALESCE(SUM(l.amount) FILTER (WHERE l.direction='credit' AND l.transaction_type <> 'opening_balance'),0)
       - COALESCE(SUM(l.amount) FILTER (WHERE l.direction='debit'),0))::numeric(14,2) AS available_balance,
      COALESCE(SUM(l.amount) FILTER (WHERE l.direction='credit' AND l.transaction_type='contribution'),0)::numeric(14,2) AS contributions,
      COALESCE(SUM(l.amount) FILTER (WHERE l.direction='credit' AND l.transaction_type='donation'),0)::numeric(14,2) AS donations,
      COALESCE(SUM(l.amount) FILTER (WHERE l.direction='debit' AND l.transaction_type='expense'),0)::numeric(14,2) AS expenses,
      COALESCE(SUM(l.amount) FILTER (WHERE l.direction='debit' AND l.transaction_type='transaction_charge'),0)::numeric(14,2) AS transaction_charges,
      (SELECT COUNT(*)::int FROM expenses e WHERE e.season_id=s.id AND e.status='pending_approval') AS pending_expenses,
      (SELECT COUNT(*)::int FROM season_contributions sc WHERE sc.season_id=s.id AND
        COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.contribution_id=sc.id AND p.status='confirmed'),0)+sc.credit_applied<sc.required_amount) AS members_with_balance
      FROM seasons s LEFT JOIN financial_ledger l ON l.season_id=s.id WHERE s.id=$1 GROUP BY s.id`, [seasonId]),
    pool.query(`SELECT sc.id AS contribution_id,sc.required_amount,sc.credit_applied,m.id AS member_id,m.member_code,m.full_name,m.phone_number,
      COALESCE(SUM(p.amount) FILTER (WHERE p.status='confirmed'),0)::numeric(14,2) AS amount_paid,
      GREATEST(sc.required_amount-sc.credit_applied-COALESCE(SUM(p.amount) FILTER (WHERE p.status='confirmed'),0),0)::numeric(14,2) AS remaining,
      CASE WHEN sc.credit_applied+COALESCE(SUM(p.amount) FILTER (WHERE p.status='confirmed'),0)>=sc.required_amount THEN 'paid'
           WHEN sc.credit_applied+COALESCE(SUM(p.amount) FILTER (WHERE p.status='confirmed'),0)>0 THEN 'partially_paid' ELSE 'unpaid' END AS payment_status
      FROM season_contributions sc JOIN family_members m ON m.id=sc.member_id LEFT JOIN payments p ON p.contribution_id=sc.id
      WHERE sc.season_id=$1 GROUP BY sc.id,m.id ORDER BY m.full_name`, [seasonId]),
    pool.query(`SELECT d.*,dn.full_name AS donor_name,dn.donor_type FROM donations d JOIN donors dn ON dn.id=d.donor_id
      WHERE d.season_id=$1 ORDER BY d.created_at DESC`, [seasonId]),
    pool.query(`SELECT e.*,c.name AS category_name,fu.username AS recorded_by_name,COALESCE(fa.username,aa.username) AS approved_by_name
      FROM expenses e LEFT JOIN expense_categories c ON c.id=e.category_id LEFT JOIN financial_users fu ON fu.id=e.recorded_by
      LEFT JOIN financial_users fa ON fa.id=e.approved_by LEFT JOIN admins aa ON aa.id=e.approved_by_admin_id
      WHERE e.season_id=$1 ORDER BY e.created_at DESC`, [seasonId]),
    pool.query('SELECT * FROM financial_ledger WHERE season_id=$1 ORDER BY created_at DESC,id DESC', [seasonId]),
  ]);
  res.json({ season, summary: summaryResult.rows[0], contributions: contributionsResult.rows, donations: donationsResult.rows, expenses: expensesResult.rows, ledger: ledgerResult.rows });
}));

// Financial audit history is restricted to administrators.
router.get('/admin/financial-audit-logs', requireAdmin, wrap(async (req, res) => {
  const r = await pool.query(`SELECT l.*, u.username AS actor_username
    FROM financial_audit_logs l LEFT JOIN financial_users u ON u.id=l.actor_user_id
    ORDER BY l.created_at DESC LIMIT 1000`);
  res.json({ data: r.rows });
}));

// Admin can review, approve, or reject submitted expenses.
router.get('/admin/finance/expenses', requireAdmin, wrap(async (req, res) => {
  const seasonId = req.query.season_id ? Number(req.query.season_id) : null;
  const r = await pool.query(`
    SELECT e.*, c.name AS category_name, fu.username AS recorded_by_name,
      COALESCE(fa.username, aa.username) AS approved_by_name,
      CASE WHEN e.approved_by_admin_id IS NOT NULL THEN 'admin' ELSE 'expense_approver' END AS approver_role
    FROM expenses e
    LEFT JOIN expense_categories c ON c.id=e.category_id
    LEFT JOIN financial_users fu ON fu.id=e.recorded_by
    LEFT JOIN financial_users fa ON fa.id=e.approved_by
    LEFT JOIN admins aa ON aa.id=e.approved_by_admin_id
    WHERE ($1::int IS NULL OR e.season_id=$1)
    ORDER BY e.created_at DESC LIMIT 500
  `, [seasonId]);
  res.json({ data: r.rows });
}));
router.patch('/admin/finance/expenses/:id/approve', requireAdmin, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const result = await withClient(async (client) => {
    const expense = (await client.query('SELECT * FROM expenses WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!expense) throw new AppError(404, 'NOT_FOUND', 'Expense not found.');
    const capacity = await lockExpenseCapacity(client, expense.season_id);
    if (capacity.status !== 'active') throw new AppError(409, 'SEASON_NOT_ACTIVE', 'Expenses in a closed season cannot be approved.');
    if (capacity.available < capacity.reserved) throw new AppError(409, 'INSUFFICIENT_BALANCE', 'The balance no longer covers all pending and approved expenses.');
    if (expense.status !== 'pending_approval') throw new AppError(409, 'INVALID_STATUS', 'Only pending expenses can be approved.');
    const admin = (await client.query('SELECT username FROM admins WHERE id=$1', [req.adminId])).rows[0];
    const updated = (await client.query(
      "UPDATE expenses SET status='approved',approved_by=NULL,approved_by_admin_id=$1,approved_at=now(),rejection_reason=NULL WHERE id=$2 RETURNING *",
      [req.adminId, id]
    )).rows[0];
    await client.query(
      `INSERT INTO financial_audit_logs(actor_role,action,entity_type,entity_id,details)
       VALUES('admin','expense_approved','expense',$1,$2::jsonb)`,
      [String(id), JSON.stringify({ admin_id: req.adminId, approver_name: admin?.username || 'Admin', expense_amount: expense.expense_amount })]
    );
    await client.query(
      `INSERT INTO audit_logs(admin_id,action,entity_type,entity_id,details)
       VALUES($1,'expense_approved','expense',$2,$3::jsonb)`,
      [req.adminId, String(id), JSON.stringify({ approver_name: admin?.username || 'Admin', expense_amount: expense.expense_amount })]
    );
    return { ...updated, approved_by_name: admin?.username || 'Admin', approver_role: 'admin' };
  });
  res.json(result);
}));
router.patch('/admin/finance/expenses/:id/reject', requireAdmin, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const reason = String(req.body?.reason || '').trim();
  if (!reason || reason.length > 1000) throw new AppError(400, 'VALIDATION', 'A rejection reason is required.');
  const result = await withClient(async (client) => {
    const expense = (await client.query('SELECT * FROM expenses WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!expense) throw new AppError(404, 'NOT_FOUND', 'Expense not found.');
    if (expense.status !== 'pending_approval') throw new AppError(409, 'INVALID_STATUS', 'Only pending expenses can be rejected.');
    const admin = (await client.query('SELECT username FROM admins WHERE id=$1', [req.adminId])).rows[0];
    const updated = (await client.query(
      "UPDATE expenses SET status='rejected',rejection_reason=$1 WHERE id=$2 RETURNING *",
      [reason, id]
    )).rows[0];
    await client.query(
      `INSERT INTO financial_audit_logs(actor_role,action,entity_type,entity_id,details)
       VALUES('admin','expense_rejected','expense',$1,$2::jsonb)`,
      [String(id), JSON.stringify({ admin_id: req.adminId, approver_name: admin?.username || 'Admin', reason })]
    );
    await client.query(
      `INSERT INTO audit_logs(admin_id,action,entity_type,entity_id,details)
       VALUES($1,'expense_rejected','expense',$2,$3::jsonb)`,
      [req.adminId, String(id), JSON.stringify({ approver_name: admin?.username || 'Admin', reason })]
    );
    return updated;
  });
  res.json({ ...result, rejected_by_name: (await pool.query('SELECT username FROM admins WHERE id=$1', [req.adminId])).rows[0]?.username || 'Admin' });
}));

// Admin creates and manages financial staff accounts.
router.post('/admin/financial-users', requireAdmin, wrap(async (req, res) => {
  const { username, password, role } = req.body || {};
  const name = String(username || '').trim();
  if (!name || name.length > 60 || typeof password !== 'string' || password.length < 10 || password.length > 200 || !ROLES.includes(role)) {
    throw new AppError(400, 'VALIDATION', 'Provide a username, a password of at least 10 characters, and a valid financial role.');
  }
  const hash = await bcrypt.hash(password, 12);
  try {
    const r = await pool.query(
      'INSERT INTO financial_users(username,password_hash,role,created_by_admin) VALUES($1,$2,$3,$4) RETURNING id,username,role,is_active,created_at',
      [name, hash, role, req.adminId]
    );
    await pool.query(
      `INSERT INTO audit_logs(admin_id,action,entity_type,entity_id,details)
       VALUES($1,'financial_user_created','financial_user',$2,$3::jsonb)`,
      [req.adminId, String(r.rows[0].id), JSON.stringify({ username: name, role })]
    );
    await pool.query(
      `INSERT INTO financial_audit_logs(actor_role,action,entity_type,entity_id,details)
       VALUES('admin','financial_user_created','financial_user',$1,$2::jsonb)`,
      [String(r.rows[0].id), JSON.stringify({ username: name, role, admin_id: req.adminId })]
    );
    res.status(201).json(r.rows[0]);
  } catch (e) {
    if (e.code === '23505') throw new AppError(409, 'USERNAME_TAKEN', 'That financial staff username already exists.');
    throw e;
  }
}));
router.get('/admin/financial-users', requireAdmin, wrap(async (req, res) => {
  const r = await pool.query('SELECT id,username,role,is_active,created_at FROM financial_users ORDER BY created_at DESC');
  res.json({ data: r.rows });
}));
router.patch('/admin/financial-users/:id/status', requireAdmin, wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1 || typeof req.body?.is_active !== 'boolean') throw new AppError(400, 'VALIDATION', 'A valid user ID and is_active value are required.');
  const r = await pool.query('UPDATE financial_users SET is_active=$1 WHERE id=$2 RETURNING id,username,role,is_active', [req.body.is_active, id]);
  if (!r.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Financial staff user not found.');
  await pool.query(`INSERT INTO audit_logs(admin_id,action,entity_type,entity_id,details) VALUES($1,'financial_user_status_changed','financial_user',$2,$3::jsonb)`,
    [req.adminId, String(id), JSON.stringify({ is_active: req.body.is_active })]);
  await pool.query(
    `INSERT INTO financial_audit_logs(actor_role,action,entity_type,entity_id,details)
     VALUES('admin','financial_user_status_changed','financial_user',$1,$2::jsonb)`,
    [String(id), JSON.stringify({ is_active: req.body.is_active, admin_id: req.adminId })]
  );
  res.json(r.rows[0]);
}));

// Financial staff login is separate from the existing member/admin login.
router.post('/finance/login', wrap(async (req, res) => {
  const { username, password } = req.body || {};
  const name = typeof username === 'string' ? username.trim() : '';
  if (!name || typeof password !== 'string' || name.length > 60 || password.length > 200) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Incorrect username or password.');
  }
  const result = await pool.query('SELECT id, username, password_hash, role, is_active FROM financial_users WHERE username=$1', [name]);
  const user = result.rows[0];
  const valid = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
  if (!user || !user.is_active || !valid) throw new AppError(401, 'INVALID_CREDENTIALS', 'Incorrect username or password.');
  await pool.query(
    'INSERT INTO financial_audit_logs(actor_user_id,actor_role,action,entity_type,entity_id) VALUES($1,$2,$3,$4,$5)',
    [user.id, user.role, 'staff_login', 'financial_user', String(user.id)]
  );
  res.json({ ok: true, user: { id: user.id, username: user.username, role: user.role }, access_token: issueToken(user.role, user.id) });
}));

// Closing is an Admin-controlled operation; the next season is created in the same transaction.
router.post('/admin/finance/seasons/:id/close', requireAdmin, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const { next_name, next_start_date, next_end_date, next_contribution_amount } = req.body || {};
  const name = String(next_name || '').trim();
  if (!name || !/^\d{4}-\d{2}-\d{2}$/.test(next_start_date || '') || !/^\d{4}-\d{2}-\d{2}$/.test(next_end_date || '')) {
    throw new AppError(400, 'VALIDATION', 'Provide the next season name and dates.');
  }
  const contribution = money(next_contribution_amount, 'Next season contribution', true);
  const result = await withClient(async (client) => {
    const current = (await client.query('SELECT * FROM seasons WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!current || !['active','closing'].includes(current.status)) throw new AppError(409, 'INVALID_SEASON', 'Only an active season can be closed.');
    const pending = (await client.query("SELECT COUNT(*)::int AS count FROM expenses WHERE season_id=$1 AND status IN ('pending_approval','approved')", [id])).rows[0].count;
    if (pending > 0) throw new AppError(409, 'PENDING_EXPENSES', 'Resolve all pending or approved-but-unpaid expenses before closing the season.');
    const balanceRow = (await client.query(`
      SELECT ($2::numeric + COALESCE(SUM(amount) FILTER (WHERE direction='credit' AND transaction_type <> 'opening_balance'),0)
       - COALESCE(SUM(amount) FILTER (WHERE direction='debit'),0))::numeric(14,2) AS balance
      FROM financial_ledger WHERE season_id=$1
    `, [id,current.opening_balance])).rows[0];
    const balance = money(balanceRow.balance, 'Closing balance', true);
    await client.query("UPDATE seasons SET status='closing' WHERE id=$1", [id]);
    const next = (await client.query(
      "INSERT INTO seasons(name,start_date,end_date,contribution_amount,opening_balance,status) VALUES($1,$2,$3,$4,$5,'active') RETURNING *",
      [name,next_start_date,next_end_date,contribution,balance]
    )).rows[0];
    await client.query(
      'INSERT INTO season_contributions(season_id,member_id,required_amount) SELECT $1,id,$2 FROM family_members WHERE is_active=true',
      [next.id, contribution]
    );
    await applyMemberCredits(client, next.id);
    await client.query(
      'INSERT INTO season_transfers(from_season_id,to_season_id,amount,transferred_by_admin) VALUES($1,$2,$3,$4)',
      [id,next.id,balance,req.adminId]
    );
    if (Number(balance) > 0) {
      await client.query(
        `INSERT INTO financial_ledger(season_id,transaction_type,direction,amount,source_type,source_id,description)
         VALUES($1,'opening_balance','credit',$4,'season_transfer',$2,$3)`,
        [next.id,id,'Opening balance carried forward from season ' + current.name,balance]
      );
    }
    await client.query("UPDATE seasons SET status='closed',closed_at=now() WHERE id=$1", [id]);
    await client.query(
      `INSERT INTO audit_logs(admin_id,action,entity_type,entity_id,details)
       VALUES($1,'season_closed_and_carried_forward','season',$2,$3::jsonb)`,
      [req.adminId,String(id),JSON.stringify({ next_season_id: next.id, carry_forward_amount: balance })]
    );
    await client.query(
      `INSERT INTO financial_audit_logs(actor_role,action,entity_type,entity_id,details)
       VALUES('admin','season_closed_and_carried_forward','season',$1,$2::jsonb)`,
      [String(id), JSON.stringify({ next_season_id: next.id, carry_forward_amount: balance, admin_id: req.adminId })]
    );
    return { closed_season_id: id, next_season: next, carried_forward_amount: balance };
  });
  res.status(201).json(result);
}));


router.use('/finance', authenticateFinance);
router.get('/finance/me', (req, res) => res.json(req.financeUser));

// Accountants can register family members from the finance workspace.
router.post('/finance/members', allow('financialist'), wrap(async (req, res) => {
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
      'INSERT INTO family_members (full_name, gender, phone_number) VALUES ($1,$2,$3) RETURNING id,member_code,full_name,gender,phone_number,is_active,created_at',
      [fullName, gender, phone || null]
    );
  } catch (error) {
    if (error.code === '23505' && error.constraint === 'idx_family_members_phone_digits_unique') {
      throw new AppError(409, 'PHONE_IN_USE', 'This phone number is already registered.');
    }
    throw error;
  }
  await pool.query(
    `INSERT INTO financial_audit_logs(actor_user_id,actor_role,action,entity_type,entity_id,details)
     VALUES($1,$2,'member_created','family_member',$3,$4::jsonb)`,
    [req.financeUser.id || null, req.financeUser.developerId ? `developer_${req.financeUser.role}` : req.financeUser.role,
      String(result.rows[0].id), JSON.stringify({ member_code: result.rows[0].member_code, full_name: fullName })]
  );
  res.status(201).json(result.rows[0]);
}));

// Financial staff can update their own password; roles and account status remain Admin-controlled.
router.patch('/finance/account/password', wrap(async (req, res) => {
  const currentPassword = req.body?.current_password;
  const newPassword = req.body?.new_password;
  if (typeof currentPassword !== 'string' || typeof newPassword !== 'string' ||
      newPassword.length < 10 || newPassword.length > 200) {
    throw new AppError(400, 'VALIDATION', 'Enter your current password and a new password of at least 10 characters.');
  }
  const result = await pool.query('SELECT password_hash FROM financial_users WHERE id=$1', [req.financeUser.id]);
  const user = result.rows[0];
  if (!user || !(await bcrypt.compare(currentPassword, user.password_hash))) {
    throw new AppError(400, 'CURRENT_PASSWORD_INVALID', 'Your current password is incorrect.');
  }
  const hash = await bcrypt.hash(newPassword, 12);
  await pool.query('UPDATE financial_users SET password_hash=$1 WHERE id=$2', [hash, req.financeUser.id]);
  await pool.query(
    `INSERT INTO financial_audit_logs(actor_user_id,actor_role,action,entity_type,entity_id,details)
     VALUES($1,$2,'own_password_changed','financial_user',$3,'{}'::jsonb)`,
    [req.financeUser.id, req.financeUser.role, String(req.financeUser.id)]
  );
  res.json({ ok: true, message: 'Password updated successfully. Please log in again.' });
}));



// Seasons and contributions.
router.get('/finance/seasons', wrap(async (req, res) => {
  const r = await pool.query(`
    SELECT s.*,
      COALESCE(SUM(l.amount) FILTER (WHERE l.direction='credit'),0)::numeric(14,2) AS total_credits,
      COALESCE(SUM(l.amount) FILTER (WHERE l.direction='debit'),0)::numeric(14,2) AS total_debits,
      (s.opening_balance
        + COALESCE(SUM(l.amount) FILTER (WHERE l.direction='credit' AND l.transaction_type <> 'opening_balance'),0)
        - COALESCE(SUM(l.amount) FILTER (WHERE l.direction='debit'),0))::numeric(14,2) AS available_balance
    FROM seasons s LEFT JOIN financial_ledger l ON l.season_id=s.id
    GROUP BY s.id ORDER BY s.start_date DESC
  `);
  res.json({ data: r.rows });
}));
router.post('/finance/seasons', allow('financialist'), wrap(async (req, res) => {
  const { name, start_date, end_date, contribution_amount } = req.body || {};
  const seasonName = String(name || '').trim();
  if (!seasonName || seasonName.length > 100 || !/^\d{4}-\d{2}-\d{2}$/.test(start_date || '') || !/^\d{4}-\d{2}-\d{2}$/.test(end_date || '')) {
    throw new AppError(400, 'VALIDATION', 'Season name, start date and end date are required.');
  }
  const contribution = money(contribution_amount, 'Contribution amount', true);
  const created = await withClient(async (client) => {
    const r = await client.query(
      'INSERT INTO seasons(name,start_date,end_date,contribution_amount,status) VALUES($1,$2,$3,$4,\'draft\') RETURNING *',
      [seasonName, start_date, end_date, contribution]
    );
    const season = r.rows[0];
    await client.query(
      'INSERT INTO season_contributions(season_id,member_id,required_amount) SELECT $1,id,$2 FROM family_members WHERE is_active=true ON CONFLICT DO NOTHING',
      [season.id, contribution]
    );
    await audit(client, financeActor(req), 'season_created', 'season', season.id, { name: seasonName, contribution_amount: contribution });
    return season;
  });
  res.status(201).json(created);
}));
router.delete('/finance/seasons/:id', allow('financialist'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) throw new AppError(400, 'VALIDATION', 'Choose a valid season.');
  await withClient(async (client) => {
    const season = (await client.query('SELECT id,name,status FROM seasons WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!season) throw new AppError(404, 'NOT_FOUND', 'Season not found.');
    if (season.status !== 'draft') throw new AppError(409, 'SEASON_NOT_DRAFT', 'Only draft seasons can be deleted. Active or closed seasons are kept for financial history.');
    const activity = (await client.query(
      `SELECT
        EXISTS(SELECT 1 FROM payments p JOIN season_contributions sc ON sc.id=p.contribution_id WHERE sc.season_id=$1) OR
        EXISTS(SELECT 1 FROM donations d WHERE d.season_id=$1) OR
        EXISTS(SELECT 1 FROM expenses e WHERE e.season_id=$1) OR
        EXISTS(SELECT 1 FROM financial_ledger l WHERE l.season_id=$1) OR
        EXISTS(SELECT 1 FROM season_transfers st WHERE st.from_season_id=$1 OR st.to_season_id=$1) AS has_activity`,
      [id]
    )).rows[0];
    if (activity.has_activity) throw new AppError(409, 'SEASON_HAS_ACTIVITY', 'This season has financial records and cannot be deleted.');
    await client.query('DELETE FROM season_contributions WHERE season_id=$1', [id]);
    await client.query('DELETE FROM seasons WHERE id=$1', [id]);
    await audit(client, financeActor(req), 'season_deleted', 'season', id, { name: season.name });
  });
  res.json({ ok: true });
}));
router.patch('/finance/seasons/:id/activate', allow('financialist'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const updated = await withClient(async (client) => {
    const active = (await client.query("SELECT id FROM seasons WHERE status='active' AND id<>$1", [id])).rows[0];
    if (active) throw new AppError(409, 'ACTIVE_SEASON_EXISTS', 'Close the current active season before activating another season.');
    const r = await client.query("UPDATE seasons SET status='active' WHERE id=$1 AND status='draft' RETURNING *", [id]);
    if (!r.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Draft season not found.');
    await applyMemberCredits(client, id);
    await audit(client, financeActor(req), 'season_activated', 'season', id);
    return r.rows[0];
  });
  res.json(updated);
}));
router.get('/finance/contributions', allow('financialist', 'auditor'), wrap(async (req, res) => {
  const seasonId = Number(req.query.season_id);
  if (!Number.isSafeInteger(seasonId) || seasonId < 1) throw new AppError(400, 'VALIDATION', 'Choose a season.');
  const q = String(req.query.q || '').trim().slice(0, 100);
  const r = await pool.query(`
    SELECT sc.id AS contribution_id, sc.required_amount, sc.credit_applied, m.id AS member_id, m.member_code,
      m.full_name, m.phone_number,
      COALESCE(SUM(p.amount) FILTER (WHERE p.status='confirmed'),0)::numeric(14,2) AS amount_paid,
      GREATEST(sc.required_amount-sc.credit_applied-COALESCE(SUM(p.amount) FILTER (WHERE p.status='confirmed'),0),0)::numeric(14,2) AS remaining,
      COALESCE(b.available_amount,0)::numeric(14,2) AS credit_available,
      CASE WHEN sc.credit_applied+COALESCE(SUM(p.amount) FILTER (WHERE p.status='confirmed'),0) >= sc.required_amount THEN 'paid'
           WHEN sc.credit_applied+COALESCE(SUM(p.amount) FILTER (WHERE p.status='confirmed'),0) > 0 THEN 'partially_paid' ELSE 'unpaid' END AS payment_status
    FROM season_contributions sc
    JOIN family_members m ON m.id=sc.member_id
    LEFT JOIN payments p ON p.contribution_id=sc.id
    LEFT JOIN member_contribution_credit_balances b ON b.member_id=m.id
    WHERE sc.season_id=$1 AND ($2='' OR m.full_name ILIKE '%'||$2||'%' OR m.phone_number ILIKE '%'||$2||'%' OR m.member_code ILIKE '%'||$2||'%')
    GROUP BY sc.id,m.id,b.available_amount ORDER BY m.full_name
  `, [seasonId, q]);
  res.json({ data: r.rows });
}));
router.post('/finance/seasons/:id/sync-members', allow('financialist'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const r = await pool.query(
    `INSERT INTO season_contributions(season_id,member_id,required_amount)
     SELECT s.id,m.id,s.contribution_amount
     FROM seasons s CROSS JOIN family_members m
     WHERE s.id=$1 AND s.status='active' AND m.is_active=true
     ON CONFLICT (season_id,member_id) DO NOTHING`,
    [id]
  );
  const appliedCredit = await withClient((client) => applyMemberCredits(client, id));
  res.json({ ok: true, members_added: r.rowCount, credit_applied: appliedCredit });
}));

router.post('/finance/payments', allow('financialist'), wrap(async (req, res) => {
  const { contribution_id, amount, payment_method, transaction_reference, comment } = req.body || {};
  const contributionId = Number(contribution_id);
  if (!Number.isSafeInteger(contributionId) || contributionId < 1) throw new AppError(400, 'VALIDATION', 'Choose a member contribution.');
  const value = money(amount);
  const paymentMethod = method(payment_method);
  const result = await withClient(async (client) => {
    const c = (await client.query('SELECT sc.*,s.status AS season_status FROM season_contributions sc JOIN seasons s ON s.id=sc.season_id WHERE sc.id=$1 FOR UPDATE', [contributionId])).rows[0];
    if (!c) throw new AppError(404, 'NOT_FOUND', 'Contribution record not found.');
    if (c.season_status !== 'active') throw new AppError(409, 'SEASON_NOT_ACTIVE', 'Payments can only be recorded for an active season.');
    const paid = Number((await client.query("SELECT COALESCE(SUM(amount),0) AS total FROM payments WHERE contribution_id=$1 AND status='confirmed'", [contributionId])).rows[0].total);
    const remainingBeforePayment = Math.max(0, Number(c.required_amount) - Number(c.credit_applied || 0) - paid);
    const overpayment = Math.max(0, Number(value) - remainingBeforePayment);
    const p = (await client.query(
      `INSERT INTO payments(contribution_id,amount,payment_method,transaction_reference,comment,recorded_by)
       VALUES($1,$2,$3,$4,$5,$6) RETURNING *`,
      [contributionId, value, paymentMethod, String(transaction_reference || '').trim() || transactionReference('PAY'), comment || null, req.financeUser.id]
    )).rows[0];
    if (overpayment > 0) {
      await client.query(
        `INSERT INTO member_contribution_credit_balances(member_id,available_amount)
         VALUES($1,$2)
         ON CONFLICT(member_id) DO UPDATE SET available_amount=member_contribution_credit_balances.available_amount+EXCLUDED.available_amount,updated_at=now()`,
        [c.member_id, overpayment.toFixed(2)]
      );
      await client.query(
        `INSERT INTO member_contribution_credit_history(member_id,source_season_id,source_payment_id,entry_type,amount,description)
         VALUES($1,$2,$3,'earned',$4,'Contribution payment exceeded the season amount; excess saved for a future season')`,
        [c.member_id, c.season_id, p.id, overpayment.toFixed(2)]
      );
    }
    await client.query(
      `INSERT INTO financial_ledger(season_id,transaction_type,direction,amount,source_type,source_id,description,recorded_by)
       VALUES($1,'contribution','credit',$2,'payment',$3,$4,$5)`,
      [c.season_id, value, p.id, 'Member contribution; no incoming transaction fee deducted.', req.financeUser.id]
    );
    await audit(client, financeActor(req), 'contribution_payment_recorded', 'payment', p.id, { amount: value, payment_method: paymentMethod, transaction_charge: 0, overpayment_credit: overpayment.toFixed(2) });
    return { ...p, overpayment_credit: overpayment.toFixed(2), member_credit_balance: (await client.query('SELECT available_amount FROM member_contribution_credit_balances WHERE member_id=$1', [c.member_id])).rows[0]?.available_amount || '0.00' };
  });
  res.status(201).json({ ...result, transaction_charge: '0.00', credited_amount: value });
}));

// Donations: member and external donors; full amount is credited without incoming fees.
router.get('/finance/donations', allow('financialist', 'auditor'), wrap(async (req, res) => {
  const r = await pool.query(`
    SELECT d.*, dn.full_name AS donor_name, dn.phone_number AS donor_phone, dn.donor_type
    FROM donations d JOIN donors dn ON dn.id=d.donor_id
    WHERE ($1::int IS NULL OR d.season_id=$1)
    ORDER BY d.created_at DESC LIMIT 300
  `, [req.query.season_id ? Number(req.query.season_id) : null]);
  res.json({ data: r.rows });
}));
router.post('/finance/donations', allow('financialist'), wrap(async (req, res) => {
  const { donor_type, member_id, full_name, phone_number, season_id, amount, payment_method, transaction_reference, comment } = req.body || {};
  if (!['member','external'].includes(donor_type)) throw new AppError(400, 'VALIDATION', 'Choose member or external donor.');
  const seasonId = Number(season_id);
  if (!Number.isSafeInteger(seasonId) || seasonId < 1) throw new AppError(400, 'VALIDATION', 'Choose a season.');
  const value = money(amount);
  const paymentMethod = method(payment_method);
  const created = await withClient(async (client) => {
    const season = (await client.query("SELECT id,status FROM seasons WHERE id=$1 FOR SHARE", [seasonId])).rows[0];
    if (!season || season.status !== 'active') throw new AppError(409, 'SEASON_NOT_ACTIVE', 'Donations can only be recorded for an active season.');
    let donorName = String(full_name || '').trim();
    let memberId = null;
    if (donor_type === 'member') {
      memberId = Number(member_id);
      const member = (await client.query('SELECT id,full_name,phone_number FROM family_members WHERE id=$1 AND is_active=true', [memberId])).rows[0];
      if (!member) throw new AppError(404, 'MEMBER_NOT_FOUND', 'Registered member not found.');
      donorName = member.full_name;
    }
    if (!donorName || donorName.length > 120) throw new AppError(400, 'VALIDATION', 'Donor name is required.');
    const donor = (await client.query(
      'INSERT INTO donors(member_id,donor_type,full_name,phone_number) VALUES($1,$2,$3,$4) RETURNING *',
      [memberId, donor_type, donorName, phone_number || null]
    )).rows[0];
    const donation = (await client.query(
      `INSERT INTO donations(donor_id,season_id,amount,payment_method,transaction_reference,comment,recorded_by)
       VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [donor.id, seasonId, value, paymentMethod, String(transaction_reference || '').trim() || transactionReference('DON'), comment || null, req.financeUser.id]
    )).rows[0];
    await client.query(
      `INSERT INTO financial_ledger(season_id,transaction_type,direction,amount,source_type,source_id,description,recorded_by)
       VALUES($1,'donation','credit',$2,'donation',$3,$4,$5)`,
      [seasonId, value, donation.id, 'Donation; full amount credited without incoming transaction fee deduction.', req.financeUser.id]
    );
    await audit(client, financeActor(req), 'donation_recorded', 'donation', donation.id, { donor_type, amount: value, payment_method: paymentMethod });
    return { ...donation, donor };
  });
  res.status(201).json({ ...created, transaction_charge: '0.00', credited_amount: value });
}));

// Expenses are submitted first, approved by a separate person, then paid by Financialist.
router.get('/finance/expenses', wrap(async (req, res) => {
  const seasonId = req.query.season_id ? Number(req.query.season_id) : null;
  const r = await pool.query(`
    SELECT e.*, c.name AS category_name, u.username AS recorded_by_name, COALESCE(a.username, aa.username) AS approved_by_name,
      CASE WHEN e.approved_by_admin_id IS NOT NULL THEN 'admin' ELSE 'expense_approver' END AS approver_role
    FROM expenses e LEFT JOIN expense_categories c ON c.id=e.category_id
    LEFT JOIN financial_users u ON u.id=e.recorded_by LEFT JOIN financial_users a ON a.id=e.approved_by
    LEFT JOIN admins aa ON aa.id=e.approved_by_admin_id
    WHERE ($1::int IS NULL OR e.season_id=$1)
    ORDER BY e.created_at DESC LIMIT 300
  `, [seasonId]);
  res.json({ data: r.rows });
}));
router.post('/finance/expenses', allow('financialist'), wrap(async (req, res) => {
  const { season_id, category_id, title, purpose, expense_amount, transaction_charge = 0, payment_method, comment, receipt_url } = req.body || {};
  const seasonId = Number(season_id);
  const categoryId = category_id ? Number(category_id) : null;
  const name = String(title || '').trim();
  const reason = String(purpose || '').trim();
  if (!Number.isSafeInteger(seasonId) || seasonId < 1 || !name || name.length > 150 || !reason) throw new AppError(400, 'VALIDATION', 'Season, expense title and purpose are required.');
  const amount = money(expense_amount, 'Expense amount');
  const estimatedCharge = money(transaction_charge, 'Estimated transaction charge', true);
  const paymentMethod = method(payment_method);
  if (paymentMethod === 'cash' && Number(estimatedCharge) > 0) throw new AppError(400, 'INVALID_CHARGE', 'Cash expenses cannot have a mobile or bank transaction charge.');
  const created = await withClient(async (client) => {
    const capacity = await lockExpenseCapacity(client, seasonId);
    if (capacity.status !== 'active') throw new AppError(409, 'SEASON_NOT_ACTIVE', 'Expenses can only be submitted for an active season.');
    if (capacity.free < Number(amount)) throw new AppError(409, 'INSUFFICIENT_BALANCE', 'Insufficient balance. Free to reserve: RWF ' + capacity.free.toFixed(2) + '; requested: RWF ' + Number(amount).toFixed(2) + '.');
    const inserted = (await client.query(
      `INSERT INTO expenses(season_id,category_id,title,purpose,expense_amount,transaction_charge,payment_method,comment,receipt_url,recorded_by,recorded_by_developer_id)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [seasonId, categoryId, name, reason, amount, estimatedCharge, paymentMethod, comment || null, receipt_url || null, req.financeUser.id, req.financeUser.developerId || null]
    )).rows[0];
    await audit(client, financeActor(req), 'expense_submitted', 'expense', inserted.id, { amount, payment_method: paymentMethod });
    return inserted;
  });
  res.status(201).json(created);
}));
router.patch('/finance/expenses/:id', allow('financialist'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const { title, purpose, expense_amount, transaction_charge, payment_method, category_id, comment, receipt_url } = req.body || {};
  const result = await withClient(async (client) => {
    const old = (await client.query('SELECT * FROM expenses WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!old) throw new AppError(404, 'NOT_FOUND', 'Expense not found.');
    const capacity = await lockExpenseCapacity(client, old.season_id, id);
    if (capacity.status !== 'active') throw new AppError(409, 'SEASON_NOT_ACTIVE', 'Expenses in a closed season cannot be changed.');
    if (!['pending_approval','rejected','approved'].includes(old.status)) throw new AppError(409, 'EXPENSE_LOCKED', 'A paid expense cannot be edited. Record a correction through an audited adjustment.');
    const nextAmount = expense_amount == null ? old.expense_amount : money(expense_amount, 'Expense amount');
    if (capacity.free < Number(nextAmount)) throw new AppError(409, 'INSUFFICIENT_BALANCE', 'Insufficient balance. Free to reserve: RWF ' + capacity.free.toFixed(2) + '; requested: RWF ' + Number(nextAmount).toFixed(2) + '.');
    const nextCharge = transaction_charge == null ? old.transaction_charge : money(transaction_charge, 'Estimated transaction charge', true);
    const nextMethod = payment_method == null ? old.payment_method : method(payment_method);
    if (nextMethod === 'cash' && Number(nextCharge || 0) > 0) throw new AppError(400, 'INVALID_CHARGE', 'Cash expenses cannot have a mobile or bank transaction charge.');
    const nextTitle = title == null ? old.title : String(title).trim();
    const nextPurpose = purpose == null ? old.purpose : String(purpose).trim();
    const r = await client.query(
      `UPDATE expenses SET title=$1,purpose=$2,expense_amount=$3,transaction_charge=$4,payment_method=$5,category_id=$6,comment=$7,receipt_url=$8,
       status='pending_approval',approved_by=NULL,approved_by_developer_id=NULL,approved_at=NULL,rejection_reason=NULL
       WHERE id=$9 RETURNING *`,
      [nextTitle,nextPurpose,nextAmount,nextCharge,nextMethod,category_id === undefined ? old.category_id : (category_id || null),comment === undefined ? old.comment : comment,receipt_url === undefined ? old.receipt_url : receipt_url,id]
    );
    await audit(client, financeActor(req), 'expense_changed_resubmitted', 'expense', id, { previous_amount: old.expense_amount, new_amount: nextAmount, previous_status: old.status });
    return r.rows[0];
  });
  res.json(result);
}));
router.patch('/finance/expenses/:id/approve', allow('expense_approver'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const result = await withClient(async (client) => {
    const expense = (await client.query('SELECT * FROM expenses WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!expense) throw new AppError(404, 'NOT_FOUND', 'Expense not found.');
    const capacity = await lockExpenseCapacity(client, expense.season_id);
    if (capacity.status !== 'active') throw new AppError(409, 'SEASON_NOT_ACTIVE', 'Expenses in a closed season cannot be approved.');
    if (capacity.available < capacity.reserved) throw new AppError(409, 'INSUFFICIENT_BALANCE', 'The balance no longer covers all pending and approved expenses.');
    if (expense.status !== 'pending_approval') throw new AppError(409, 'INVALID_STATUS', 'Only pending expenses can be approved.');
    if ((req.financeUser.id && expense.recorded_by === req.financeUser.id) ||
        (req.financeUser.developerId && expense.recorded_by_developer_id === req.financeUser.developerId)) {
      throw new AppError(403, 'SELF_APPROVAL', 'You cannot approve an expense you recorded.');
    }
    const r = await client.query("UPDATE expenses SET status='approved',approved_by=$1,approved_by_developer_id=$2,approved_at=now(),rejection_reason=NULL WHERE id=$3 RETURNING *", [req.financeUser.id, req.financeUser.developerId || null,id]);
    await audit(client, financeActor(req), 'expense_approved', 'expense', id, { expense_amount: expense.expense_amount });
    return r.rows[0];
  });
  res.json(result);
}));
router.patch('/finance/expenses/:id/reject', allow('expense_approver'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const reason = String(req.body?.reason || '').trim();
  if (!reason || reason.length > 1000) throw new AppError(400, 'VALIDATION', 'A rejection reason is required.');
  const result = await withClient(async (client) => {
    const expense = (await client.query('SELECT * FROM expenses WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!expense) throw new AppError(404, 'NOT_FOUND', 'Expense not found.');
    if (expense.status !== 'pending_approval') throw new AppError(409, 'INVALID_STATUS', 'Only pending expenses can be rejected.');
    const r = await client.query("UPDATE expenses SET status='rejected',rejection_reason=$1 WHERE id=$2 RETURNING *", [reason,id]);
    await audit(client, financeActor(req), 'expense_rejected', 'expense', id, { reason });
    return r.rows[0];
  });
  res.json(result);
}));
router.post('/finance/expenses/:id/pay', allow('financialist'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const charge = money(req.body?.transaction_charge ?? 0, 'Transaction charge', true);
  const reference = String(req.body?.transaction_reference || '').trim() || transactionReference('EXP');
  const result = await withClient(async (client) => {
    const expense = (await client.query('SELECT * FROM expenses WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!expense) throw new AppError(404, 'NOT_FOUND', 'Expense not found.');
    const capacity = await lockExpenseCapacity(client, expense.season_id);
    if (capacity.status !== 'active') throw new AppError(409, 'SEASON_NOT_ACTIVE', 'Expenses in a closed season cannot be paid.');
    if (expense.status !== 'approved') throw new AppError(409, 'INVALID_STATUS', 'Only approved expenses can be paid.');
    if (expense.payment_method === 'cash' && Number(charge) > 0) throw new AppError(400, 'INVALID_CHARGE', 'Cash expenses cannot have a mobile or bank transaction charge.');
    if (capacity.available < capacity.reserved + Number(charge)) throw new AppError(409, 'INSUFFICIENT_BALANCE', 'Insufficient balance for all reserved expenses plus this transaction charge.');
    const r = (await client.query(
      "UPDATE expenses SET transaction_charge=$1,transaction_reference=$2,status='paid',paid_at=now() WHERE id=$3 RETURNING *",
      [charge, reference, id]
    )).rows[0];
    await client.query(
      `INSERT INTO financial_ledger(season_id,transaction_type,direction,amount,source_type,source_id,description,recorded_by)
       VALUES($1,'expense','debit',$2,'expense',$3,$4,$5)`,
      [expense.season_id, expense.expense_amount, id, expense.title, req.financeUser.id]
    );
    if (Number(charge) > 0) {
      await client.query(
        `INSERT INTO financial_ledger(season_id,transaction_type,direction,amount,source_type,source_id,description,recorded_by)
         VALUES($1,'transaction_charge','debit',$2,'expense_charge',$3,$4,$5)`,
        [expense.season_id, charge, id, 'Payment transaction charge for expense #' + id, req.financeUser.id]
      );
    }
    await audit(client, financeActor(req), 'expense_paid', 'expense', id, { expense_amount: expense.expense_amount, transaction_charge: charge, total_amount_deducted: r.total_amount_deducted, payment_method: expense.payment_method });
    return r;
  });
  res.json(result);
}));

// Financial reports are read-only for auditors.
router.get('/finance/dashboard', wrap(async (req, res) => {
  const seasonId = req.query.season_id ? Number(req.query.season_id) : null;
  const r = await pool.query(`
    SELECT s.id AS season_id,s.name AS season_name,s.status,s.opening_balance,
      (s.opening_balance + COALESCE(SUM(l.amount) FILTER (WHERE l.direction='credit' AND l.transaction_type <> 'opening_balance'),0)
       - COALESCE(SUM(l.amount) FILTER (WHERE l.direction='debit'),0))::numeric(14,2) AS available_balance,
      COALESCE(SUM(l.amount) FILTER (WHERE l.direction='credit' AND l.transaction_type='contribution'),0)::numeric(14,2) AS contributions,
      COALESCE(SUM(l.amount) FILTER (WHERE l.direction='credit' AND l.transaction_type='donation'),0)::numeric(14,2) AS donations,
      COALESCE(SUM(l.amount) FILTER (WHERE l.direction='debit' AND l.transaction_type='expense'),0)::numeric(14,2) AS expenses,
      COALESCE(SUM(l.amount) FILTER (WHERE l.direction='debit' AND l.transaction_type='transaction_charge'),0)::numeric(14,2) AS transaction_charges,
      (SELECT COUNT(*)::int FROM expenses e WHERE e.season_id=s.id AND e.status='pending_approval') AS pending_expenses,
      (SELECT COUNT(*)::int FROM season_contributions sc WHERE sc.season_id=s.id AND
        COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.contribution_id=sc.id AND p.status='confirmed'),0)<sc.required_amount) AS members_with_balance
    FROM seasons s LEFT JOIN financial_ledger l ON l.season_id=s.id
    WHERE ($1::int IS NULL OR s.id=$1)
    GROUP BY s.id ORDER BY s.start_date DESC LIMIT 1
  `, [seasonId]);
  res.json(r.rows[0] || null);
}));
router.get('/finance/ledger', wrap(async (req, res) => {
  const seasonId = Number(req.query.season_id);
  if (!Number.isSafeInteger(seasonId) || seasonId < 1) throw new AppError(400, 'VALIDATION', 'Choose a season.');
  const r = await pool.query(
    'SELECT * FROM financial_ledger WHERE season_id=$1 ORDER BY created_at DESC,id DESC LIMIT 500',
    [seasonId]
  );
  res.json({ data: r.rows });
}));
// Finance staff cannot view the organization-wide audit history; Admin uses /admin/financial-audit-logs.

router.get('/finance/expense-categories', wrap(async (req, res) => {
  const r = await pool.query('SELECT id,name FROM expense_categories WHERE is_active=true ORDER BY name');
  res.json({ data: r.rows });
}));


module.exports = router;

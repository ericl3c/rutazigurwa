process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://postgres:testpw@localhost:5432/lottery_test';
process.env.SESSION_SECRET = 'test-secret';
process.env.FRONTEND_URL = 'http://localhost:3000';

const request = require('supertest');
const bcrypt = require('bcryptjs');
const app = require('../src/app');
const pool = require('../src/db');
const H = { 'X-Requested-With': 'family-lottery' };

async function resetFinancialDatabase() {
  await pool.query(`
    TRUNCATE financial_audit_logs, financial_ledger, season_transfers,
      expenses, donations, donors, payments, season_contributions, seasons,
      financial_users, draws, audit_logs, family_members, admins,
      lottery_settings, sessions RESTART IDENTITY CASCADE
  `);
  await pool.query('ALTER SEQUENCE member_code_seq RESTART 1');
  await pool.query('INSERT INTO lottery_settings(id) VALUES(1)');
  await pool.query("INSERT INTO family_members(full_name,gender,phone_number) VALUES('Test Member','male','0788000000')");
  await pool.query('INSERT INTO admins(username,password_hash) VALUES($1,$2)', ['boss', await bcrypt.hash('correct-horse-battery', 4)]);
}
async function admin() {
  const r = await request(app).post('/api/admin/login').set(H).send({ username: 'boss', password: 'correct-horse-battery' });
  expect(r.status).toBe(200);
  return r.body.access_token;
}
async function createStaff(adminToken, username, role) {
  const r = await request(app).post('/api/admin/financial-users').set(H).set('Authorization', `Bearer ${adminToken}`)
    .send({ username, password: 'longpassword123', role });
  expect(r.status).toBe(201);
  return r.body;
}
async function financeLogin(username) {
  const r = await request(app).post('/api/finance/login').set(H).send({ username, password: 'longpassword123' });
  expect(r.status).toBe(200);
  expect(r.body.user.username).toBe(username);
  return r.body.access_token;
}
function finance(token) {
  const call = (method, path) => request(app)[method]('/api' + path).set(H).set('Authorization', `Bearer ${token}`);
  return { get: (path) => call('get', path), post: (path, body) => call('post', path).send(body), patch: (path, body) => call('patch', path).send(body) };
}

describe('financial management', () => {
  beforeEach(resetFinancialDatabase);
  afterAll(async () => { await pool.end(); });

  test('credits incoming MoMo in full, deducts outgoing charge, and carries closing balance forward', async () => {
    const adminToken = await admin();
    await createStaff(adminToken, 'cashier', 'financialist');
    await createStaff(adminToken, 'approver', 'expense_approver');
    const cashier = finance(await financeLogin('cashier'));
    const approver = finance(await financeLogin('approver'));

    const season = await cashier.post('/finance/seasons', { name: 'Test Season 2026', start_date: '2026-01-01', end_date: '2026-12-31', contribution_amount: 10000 });
    expect(season.status).toBe(201);
    const seasonId = season.body.id;
    expect((await cashier.patch(`/finance/seasons/${seasonId}/activate`, {})).status).toBe(200);

    const contributions = await cashier.get(`/finance/contributions?season_id=${seasonId}`);
    expect(contributions.status).toBe(200);
    expect(contributions.body.data).toHaveLength(1);
    const payment = await cashier.post('/finance/payments', { contribution_id: contributions.body.data[0].contribution_id, amount: 10000, payment_method: 'momo', transaction_reference: 'MOMO-IN-001' });
    expect(payment.status).toBe(201);
    expect(Number(payment.body.credited_amount)).toBe(10000);
    expect(Number(payment.body.transaction_charge)).toBe(0);

    const donation = await cashier.post('/finance/donations', { donor_type: 'external', full_name: 'Community Supporter', phone_number: '0788111111', season_id: seasonId, amount: 5000, payment_method: 'momo', transaction_reference: 'MOMO-DON-001' });
    expect(donation.status).toBe(201);
    expect(Number(donation.body.credited_amount)).toBe(5000);
    expect(Number(donation.body.transaction_charge)).toBe(0);

    const expense = await cashier.post('/finance/expenses', { season_id: seasonId, title: 'Venue', purpose: 'Pay for the family meeting venue', expense_amount: 10000, payment_method: 'momo', comment: 'Venue payment' });
    expect(expense.status).toBe(201);
    expect(expense.body.status).toBe('pending_approval');

    const approved = await approver.patch(`/finance/expenses/${expense.body.id}/approve`, {});
    expect(approved.status).toBe(200);
    expect(approved.body.status).toBe('approved');

    const paid = await cashier.post(`/finance/expenses/${expense.body.id}/pay`, { transaction_charge: 250, transaction_reference: 'MOMO-OUT-001' });
    expect(paid.status).toBe(200);
    expect(Number(paid.body.total_amount_deducted)).toBe(10250);

    const dashboard = await cashier.get(`/finance/dashboard?season_id=${seasonId}`);
    expect(dashboard.status).toBe(200);
    expect(Number(dashboard.body.contributions)).toBe(10000);
    expect(Number(dashboard.body.donations)).toBe(5000);
    expect(Number(dashboard.body.expenses)).toBe(10000);
    expect(Number(dashboard.body.transaction_charges)).toBe(250);
    expect(Number(dashboard.body.available_balance)).toBe(4750);

    const closed = await request(app).post(`/api/admin/finance/seasons/${seasonId}/close`).set(H).set('Authorization', `Bearer ${adminToken}`)
      .send({ next_name: 'Test Season 2027', next_start_date: '2027-01-01', next_end_date: '2027-12-31', next_contribution_amount: 12000 });
    expect(closed.status).toBe(201);
    expect(Number(closed.body.carried_forward_amount)).toBe(4750);
    expect(Number(closed.body.next_season.opening_balance)).toBe(4750);

    const oldSeason = await pool.query('SELECT status FROM seasons WHERE id=$1', [seasonId]);
    expect(oldSeason.rows[0].status).toBe('closed');
    const nextLedger = await pool.query('SELECT amount,direction,transaction_type FROM financial_ledger WHERE season_id=$1', [closed.body.next_season.id]);
    expect(nextLedger.rows).toHaveLength(1);
    expect(Number(nextLedger.rows[0].amount)).toBe(4750);
    expect(nextLedger.rows[0].direction).toBe('credit');
    expect(nextLedger.rows[0].transaction_type).toBe('opening_balance');
  });

  test('credits an overpayment to the current balance and applies the excess next season without double counting', async () => {
    const adminToken = await admin();
    await createStaff(adminToken, 'cashier', 'financialist');
    const cashier = finance(await financeLogin('cashier'));

    const season = await cashier.post('/finance/seasons', {
      name: 'Overpayment Season 2026', start_date: '2026-01-01', end_date: '2026-12-31', contribution_amount: 10000
    });
    expect(season.status).toBe(201);
    await cashier.patch(`/finance/seasons/${season.body.id}/activate`, {});
    const contributions = await cashier.get(`/finance/contributions?season_id=${season.body.id}`);
    const payment = await cashier.post('/finance/payments', {
      contribution_id: contributions.body.data[0].contribution_id,
      amount: 15000, payment_method: 'momo', transaction_reference: 'MOMO-OVER-001'
    });
    expect(payment.status).toBe(201);
    expect(Number(payment.body.credited_amount)).toBe(15000);
    expect(Number(payment.body.overpayment_credit)).toBe(5000);

    const currentDashboard = await cashier.get(`/finance/dashboard?season_id=${season.body.id}`);
    expect(Number(currentDashboard.body.contributions)).toBe(15000);
    expect(Number(currentDashboard.body.available_balance)).toBe(15000);

    const closed = await request(app).post(`/api/admin/finance/seasons/${season.body.id}/close`).set(H)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        next_name: 'Overpayment Season 2027', next_start_date: '2027-01-01',
        next_end_date: '2027-12-31', next_contribution_amount: 12000
      });
    expect(closed.status).toBe(201);
    const nextId = closed.body.next_season.id;
    const nextContributions = await cashier.get(`/finance/contributions?season_id=${nextId}`);
    expect(Number(nextContributions.body.data[0].credit_applied)).toBe(5000);
    expect(Number(nextContributions.body.data[0].remaining)).toBe(7000);
    expect(Number(nextContributions.body.data[0].credit_available)).toBe(0);

    const nextDashboard = await cashier.get(`/finance/dashboard?season_id=${nextId}`);
    expect(Number(nextDashboard.body.available_balance)).toBe(15000);
    const nextLedger = await pool.query('SELECT transaction_type,amount FROM financial_ledger WHERE season_id=$1', [nextId]);
    expect(nextLedger.rows).toHaveLength(1);
    expect(nextLedger.rows[0].transaction_type).toBe('opening_balance');
  });

  test('separates Financialist, Expense Approver and Auditor permissions', async () => {
    const adminToken = await admin();
    await createStaff(adminToken, 'cashier', 'financialist');
    await createStaff(adminToken, 'approver', 'expense_approver');
    await createStaff(adminToken, 'auditor', 'auditor');
    const cashier = finance(await financeLogin('cashier'));
    const approver = finance(await financeLogin('approver'));
    const auditor = finance(await financeLogin('auditor'));

    const season = await cashier.post('/finance/seasons', { name: 'Permissions Season', start_date: '2026-01-01', end_date: '2026-12-31', contribution_amount: 1000 });
    expect(season.status).toBe(201);
    await cashier.patch(`/finance/seasons/${season.body.id}/activate`, {});
    const funding = await cashier.post('/finance/donations', {
      donor_type: 'external', full_name: 'Permissions Test Supporter',
      phone_number: '0788111222', season_id: season.body.id,
      amount: 500, payment_method: 'cash'
    });
    expect(funding.status).toBe(201);
    const expense = await cashier.post('/finance/expenses', { season_id: season.body.id, title: 'Transport', purpose: 'Transport for the meeting', expense_amount: 100, payment_method: 'cash' });
    expect(expense.status).toBe(201);

    expect((await auditor.post('/finance/expenses', { season_id: season.body.id, title: 'Forbidden', purpose: 'Auditor is read-only', expense_amount: 10, payment_method: 'cash' })).status).toBe(403);
    expect((await approver.patch(`/finance/expenses/${expense.body.id}`, { title: 'Approver cannot edit' })).status).toBe(403);
    expect((await auditor.patch(`/finance/expenses/${expense.body.id}/approve`, {})).status).toBe(403);
    expect((await auditor.get('/finance/audit-logs')).status).toBe(200);
  });

  test('prevents a Financialist from approving their own expense', async () => {
    const adminToken = await admin();
    await createStaff(adminToken, 'same-person', 'financialist');
    const cashier = finance(await financeLogin('same-person'));
    const season = await cashier.post('/finance/seasons', { name: 'Self Approval Season', start_date: '2026-01-01', end_date: '2026-12-31', contribution_amount: 100 });
    await cashier.patch(`/finance/seasons/${season.body.id}/activate`, {});
    const funding = await cashier.post('/finance/donations', {
      donor_type: 'external', full_name: 'Self Approval Test Supporter',
      phone_number: '0788222333', season_id: season.body.id,
      amount: 100, payment_method: 'cash'
    });
    expect(funding.status).toBe(201);
    const expense = await cashier.post('/finance/expenses', { season_id: season.body.id, title: 'Self approval', purpose: 'Should not approve own expense', expense_amount: 50, payment_method: 'cash' });
    const response = await cashier.patch(`/finance/expenses/${expense.body.id}/approve`, {});
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('FORBIDDEN');
  });
});

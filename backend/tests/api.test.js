process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://postgres:testpw@localhost:5432/lottery_test';
process.env.SESSION_SECRET = 'test-secret'; process.env.FRONTEND_URL = 'http://localhost:3000';
const request = require('supertest');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const app = require('../src/app');
const pool = require('../src/db');
const { performDraw } = require('../src/services/draw');
const H = { 'X-Requested-With': 'family-lottery' };

function bearerAgent(token) {
  const withToken = (method, path) => request(app)[method](path)
    .set('Authorization', `Bearer ${token}`);

  return {
    get: (path) => withToken('get', path),
    post: (path) => withToken('post', path),
    patch: (path) => withToken('patch', path),
    delete: (path) => withToken('delete', path),
  };
}

async function reset(males = 3, females = 3) {
  await pool.query('TRUNCATE draws, audit_logs, family_members, admins, lottery_settings, sessions RESTART IDENTITY CASCADE');
  await pool.query('ALTER SEQUENCE member_code_seq RESTART 1');
  await pool.query('INSERT INTO lottery_settings (id) VALUES (1)');
  for (let i = 0; i < Math.max(males, females); i++) {
    if (i < males) await pool.query(`INSERT INTO family_members (full_name, gender) VALUES ($1,'male')`, ['Man ' + i]);
    if (i < females) await pool.query(`INSERT INTO family_members (full_name, gender) VALUES ($1,'female')`, ['Woman ' + i]);
  }
  await pool.query('INSERT INTO admins (username, password_hash) VALUES ($1,$2)', ['boss', await bcrypt.hash('correct-horse-battery', 4)]);
}
const setStatus = (s) => pool.query('UPDATE lottery_settings SET status=$1 WHERE id=1', [s]);
async function memberAgent(code) {
  const r = await request(app).post('/api/member/login').set(H).send({ member_code: code });
  return { a: bearerAgent(r.body.access_token), r };
}
async function adminAgent() {
  const r = await request(app).post('/api/admin/login').set(H).send({ username: 'boss', password: 'correct-horse-battery' });
  return bearerAgent(r.body.access_token);
}
const genderOf = async (name) => (await pool.query('SELECT gender FROM family_members WHERE full_name=$1', [name])).rows[0].gender;

beforeEach(() => reset());
afterAll(() => pool.end());

describe('member login', () => {
  test('valid ID logs in and /me shows name', async () => {
    const { a, r } = await memberAgent('FAM-001'); expect(r.status).toBe(200);
    expect(r.body.access_token).toEqual(expect.any(String));
    const me = await a.get('/api/member/me'); expect(me.body.name).toBe('Man 0'); expect(me.body.has_drawn).toBe(false);
  });
  test('member routes require a valid member bearer token', async () => {
    const { r } = await memberAgent('FAM-001');
    expect((await request(app).get('/api/member/me').set('Authorization', `Bearer ${r.body.access_token}x`)).status).toBe(401);
    expect((await request(app).get('/api/member/me').set('Authorization', `Bearer ${r.body.access_token}`)).status).toBe(200);
  });
  test('invalid ID rejected with generic message', async () => {
    const { r } = await memberAgent('FAM-999'); expect(r.status).toBe(401);
    const bad = await memberAgent('hello'); expect(bad.r.body.error.message).toBe(r.body.error.message);
  });
  test('inactive member gets same generic rejection', async () => {
    await pool.query('UPDATE family_members SET is_active=false WHERE id=1');
    const { r } = await memberAgent('FAM-001'); expect(r.status).toBe(401); expect(r.body.error.code).toBe('INVALID_ID');
  });
  test('request without the custom header is refused', async () => {
    const r = await request(app).post('/api/member/login').send({ member_code: 'FAM-001' }); expect(r.status).toBe(403);
  });
});

describe('drawing', () => {
  test('male draws a female and female draws a male', async () => {
    await setStatus('open');
    const m = await memberAgent('FAM-001'); const d1 = await m.a.post('/api/lottery/draw').set(H);
    expect(d1.status).toBe(201); expect(await genderOf(d1.body.assigned_name)).toBe('female');
    const f = await memberAgent('FAM-002'); const d2 = await f.a.post('/api/lottery/draw').set(H);
    expect(await genderOf(d2.body.assigned_name)).toBe('male');
  });
  test('never draws self and refresh/repeat returns the same result', async () => {
    await setStatus('open'); const { a } = await memberAgent('FAM-001');
    const first = await a.post('/api/lottery/draw').set(H); const again = await a.post('/api/lottery/draw').set(H);
    expect(again.body.already_drawn).toBe(true); expect(again.body.assigned_name).toBe(first.body.assigned_name);
    expect(first.body.assigned_name).not.toBe('Man 0');
    expect((await a.get('/api/member/my-result')).body.assigned_name).toBe(first.body.assigned_name);
    expect((await pool.query('SELECT count(*)::int c FROM draws')).rows[0].c).toBe(1);
  });
  test('simultaneous requests from one member create one draw', async () => {
    await setStatus('open'); const { a } = await memberAgent('FAM-001');
    const rs = await Promise.all(Array.from({ length: 8 }, () => a.post('/api/lottery/draw').set(H)));
    expect(new Set(rs.map((r) => r.body.assigned_name)).size).toBe(1);
    expect((await pool.query('SELECT count(*)::int c FROM draws')).rows[0].c).toBe(1);
  });
  test('everyone drawing at once gives a perfect one-to-one matching', async () => {
    await setStatus('open'); const ids = [1, 2, 3, 4, 5, 6];
    await Promise.all(ids.map((id) => performDraw(id)));
    const r = await pool.query('SELECT count(*)::int n, count(DISTINCT assigned_member_id)::int u FROM draws');
    expect(r.rows[0]).toEqual({ n: 6, u: 6 });
  });
  test('20 men can each draw once with seven automatically selected repeat targets among 13 women', async () => {
    await reset(20, 13);
    const admin = await adminAgent();
    const started = await admin.patch('/api/admin/settings').set(H).send({ action: 'start' });
    expect(started.status).toBe(200);
    expect((await pool.query(`
      SELECT count(*)::int AS count, min(m.gender) AS gender
      FROM repeat_match_permissions p
      JOIN family_members m ON m.id=p.member_id
      WHERE p.round_number=1
    `)).rows[0]).toEqual({ count: 7, gender: 'female' });
    const maleIds = (await pool.query(
      "SELECT id FROM family_members WHERE gender='male' ORDER BY id"
    )).rows.map((row) => row.id);
    for (const id of maleIds) await performDraw(id);
    const totals = await pool.query(`
      SELECT count(*)::int AS draws,
             count(DISTINCT participant_id)::int AS men_drawn,
             count(DISTINCT assigned_member_id)::int AS women_selected,
             max(target_count)::int AS max_per_woman
      FROM (
        SELECT d.participant_id, d.assigned_member_id,
               count(*) OVER (PARTITION BY d.assigned_member_id) AS target_count
        FROM draws d
        JOIN family_members p ON p.id=d.participant_id
        WHERE d.round_number=1 AND p.gender='male'
      ) x
    `);
    expect(totals.rows[0]).toEqual({ draws: 20, men_drawn: 20, women_selected: 13, max_per_woman: 2 });
    expect((await pool.query(`
      SELECT count(*)::int AS invalid
      FROM (SELECT participant_id FROM draws WHERE round_number=1 GROUP BY participant_id HAVING count(*) > 1) x
    `)).rows[0].invalid).toBe(0);
  });
  test('automatic repeat targets are selected once first and may then be drawn a second time', async () => {
    await reset(4, 2);
    const admin = await adminAgent();
    const started = await admin.patch('/api/admin/settings').set(H).send({ action: 'start' });
    expect(started.status).toBe(200);
    const randomSpy = jest.spyOn(crypto, 'randomInt').mockReturnValue(0);
    try {
      for (const id of [1, 3, 5, 6]) await performDraw(id);
      const counts = (await pool.query(`
        SELECT m.full_name, count(d.id)::int AS assigned_count
        FROM family_members m
        LEFT JOIN draws d ON d.assigned_member_id=m.id AND d.round_number=1
        WHERE m.gender='female'
        GROUP BY m.id
        ORDER BY m.id
      `)).rows;
      expect(counts).toEqual([
        { full_name: 'Woman 0', assigned_count: 2 },
        { full_name: 'Woman 1', assigned_count: 2 }
      ]);
      expect((await pool.query(
        'SELECT count(*)::int c FROM draws WHERE round_number=1'
      )).rows[0].c).toBe(4);
    } finally {
      randomSpy.mockRestore();
    }
  });
  test('a male participant cannot draw a second time even with an extra-vote grant', async () => {
    await setStatus('open');
    await performDraw(1);
    await pool.query(
      "INSERT INTO extra_vote_permissions (member_id, round_number, gender) VALUES (1, 1, 'male')"
    );
    const result = await performDraw(1);
    expect(result.alreadyDrawn).toBe(true);
    expect((await pool.query(
      'SELECT count(*)::int c FROM draws WHERE participant_id=1 AND round_number=1'
    )).rows[0].c).toBe(1);
  });
  test('no eligible candidates: error and no record', async () => {
    await reset(2, 1); await setStatus('open');
    expect((await performDraw(1)).assignedName).toBe('Woman 0');
    await expect(performDraw(3)).rejects.toMatchObject({ code: 'NO_CANDIDATES' });
    expect((await pool.query('SELECT count(*)::int c FROM draws')).rows[0].c).toBe(1);
  });
  test('closed, paused and not-started lotteries refuse new draws', async () => {
    for (const [s, code] of [['not_started', 'NOT_STARTED'], ['paused', 'PAUSED'], ['closed', 'CLOSED']]) {
      await setStatus(s); await expect(performDraw(1)).rejects.toMatchObject({ code });
    }
    expect((await pool.query('SELECT count(*)::int c FROM draws')).rows[0].c).toBe(0);
  });
  test('database rolls back when a draw insert fails', async () => {
    await setStatus('open');
    await pool.query(`CREATE OR REPLACE FUNCTION boom() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'boom'; END $$ LANGUAGE plpgsql`);
    await pool.query('CREATE TRIGGER zz_boom BEFORE INSERT ON draws FOR EACH ROW EXECUTE FUNCTION boom()');
    try { await expect(performDraw(1)).rejects.toThrow('boom'); } finally { await pool.query('DROP TRIGGER zz_boom ON draws'); }
    expect((await pool.query('SELECT count(*)::int c FROM draws')).rows[0].c).toBe(0);
    expect((await performDraw(1)).alreadyDrawn).toBe(false);
  });
  test('ordinary members cannot see results of others and admin routes', async () => {
    const anon = await request(app).get('/api/member/my-result'); expect(anon.status).toBe(401);
    const { a } = await memberAgent('FAM-001');
    expect((await a.get('/api/admin/draws')).status).toBe(401);
    expect((await a.get('/api/member/my-result')).status).toBe(404);
  });
});

describe('administrator', () => {
  test('admin routes need authentication', async () => {
    for (const p of ['/api/admin/dashboard', '/api/admin/members', '/api/admin/draws', '/api/admin/settings', '/api/admin/export', '/api/admin/extra-vote/members'])
      expect((await request(app).get(p)).status).toBe(401);
    expect((await request(app).post('/api/admin/members').set(H).send({ full_name: 'X', gender: 'male' })).status).toBe(401);
    expect((await request(app).post('/api/admin/extra-vote/grants').set(H).send({ gender: 'male', member_ids: [1] })).status).toBe(401);
    expect((await request(app).delete('/api/admin/members/1').set(H)).status).toBe(401);
  });
  test('wrong password rejected', async () => {
    const r = await request(app).post('/api/admin/login').set(H).send({ username: 'boss', password: 'nope' }); expect(r.status).toBe(401);
  });
  test('admin login returns a bearer token for protected routes', async () => {
    const r = await request(app).post('/api/admin/login').set(H).send({ username: 'boss', password: 'correct-horse-battery' });
    expect(r.status).toBe(200);
    expect(r.body.access_token).toEqual(expect.any(String));
    expect((await request(app).get('/api/admin/dashboard').set('Authorization', `Bearer ${r.body.access_token}`)).status).toBe(200);
  });
  test('creates members with unique server-generated IDs', async () => {
    const a = await adminAgent();
    const r1 = await a.post('/api/admin/members').set(H).send({ full_name: 'New One', gender: 'female', phone_number: '+250 788 000 000' });
    const r2 = await a.post('/api/admin/members').set(H).send({ full_name: 'New Two', gender: 'male', member_code: 'FAM-001' });
    expect(r1.status).toBe(201); expect(r1.body.member_code).toBe('FAM-007'); expect(r2.body.member_code).toBe('FAM-008');
    await expect(pool.query(`INSERT INTO family_members (member_code, full_name, gender) VALUES ('FAM-001','Dup','male')`)).rejects.toThrow(/unique/);
    expect((await a.post('/api/admin/members').set(H).send({ full_name: '', gender: 'x' })).status).toBe(400);
  });
  test('unequal groups automatically receive random repeat targets when the lottery starts', async () => {
    await reset(3, 2); const a = await adminAgent();
    const started = await a.patch('/api/admin/settings').set(H).send({ action: 'start' });
    expect(started.status).toBe(200);
    expect(started.body.status).toBe('open');
    const targets = (await pool.query(`
      SELECT m.gender, count(*)::int AS count
      FROM repeat_match_permissions p
      JOIN family_members m ON m.id=p.member_id
      WHERE p.round_number=1
      GROUP BY m.gender
    `)).rows;
    expect(targets).toEqual([{ gender: 'female', count: 1 }]);
    expect((await a.get('/api/admin/settings')).body.counts_match).toBe(false);
  });
  test('lottery lifecycle, dashboard, results, CSV and audit log', async () => {
    const a = await adminAgent();
    await a.patch('/api/admin/settings').set(H).send({ action: 'start' });
    await a.patch('/api/admin/settings').set(H).send({ action: 'pause' });
    expect((await a.patch('/api/admin/settings').set(H).send({ action: 'resume' })).body.status).toBe('open');
    const m = await memberAgent('FAM-001'); await m.a.post('/api/lottery/draw').set(H);
    const dash = await a.get('/api/admin/dashboard'); expect(dash.body).toMatchObject({ drawn: 1, not_drawn: 5, active_male: 3, active_female: 3, male_votes: 1, female_votes: 0, behind_gender: 'female' });
    expect((await a.get('/api/admin/draws')).body.total).toBe(1);
    const csv = await a.get('/api/admin/export?type=results'); expect(csv.headers['content-type']).toMatch(/csv/); expect(csv.text).toContain('participant_code');
    await a.patch('/api/admin/settings').set(H).send({ action: 'close' });
    expect((await a.patch('/api/admin/settings').set(H).send({ action: 'resume' })).status).toBe(409);
    const log = await a.get('/api/admin/audit-logs'); expect(log.body.data.map((x) => x.action)).toContain('lottery_close');
  });
  test('administrator can grant an additional vote to a selected female but never to a male', async () => {
    await setStatus('open');
    await performDraw(1);
    await performDraw(2);
    const admin = await adminAgent();

    const maleGrant = await admin.post('/api/admin/extra-vote/grants').set(H).send({ gender: 'male', member_ids: [1] });
    expect(maleGrant.status).toBe(403);
    expect(maleGrant.body.error.code).toBe('MALE_EXTRA_VOTE_DISABLED');

    const member = (await memberAgent('FAM-002')).a;
    expect((await member.get('/api/member/me')).body.can_draw).toBe(false);
    const grant = await admin.post('/api/admin/extra-vote/grants').set(H).send({ gender: 'female', member_ids: [2] });
    expect(grant.status).toBe(201);
    expect(grant.body).toMatchObject({ granted: 1, gender: 'female', round_number: 1 });
    expect((await member.get('/api/member/me')).body).toMatchObject({ vote_count: 1, can_draw: true, extra_vote_available: true });

    const first = await member.post('/api/lottery/draw').set(H);
    expect(first.status).toBe(201);
    expect(first.body.draw_number).toBe(2);
    const result = await member.get('/api/member/my-result');
    expect(result.body.results).toHaveLength(2);
    expect(result.body.results.map((r) => r.draw_number)).toEqual([1, 2]);

    const repeated = await member.post('/api/lottery/draw').set(H);
    expect(repeated.status).toBe(200);
    expect(repeated.body).toMatchObject({ already_drawn: true, draw_number: 2, assigned_name: first.body.assigned_name });
    expect((await pool.query('SELECT count(*)::int c FROM draws WHERE participant_id=2 AND round_number=1')).rows[0].c).toBe(2);
    expect((await member.get('/api/member/me')).body).toMatchObject({ vote_count: 2, can_draw: false, extra_vote_available: false, extra_vote_used: true });

    const maleMember = (await memberAgent('FAM-001')).a;
    const unchanged = await maleMember.post('/api/lottery/draw').set(H);
    expect(unchanged.status).toBe(200);
    expect((await pool.query('SELECT count(*)::int c FROM draws WHERE participant_id=1 AND round_number=1')).rows[0].c).toBe(1);

    const auditRows = (await pool.query(
      `SELECT action, details FROM audit_logs
       WHERE action IN ('extra_vote_granted', 'extra_vote_used')
       ORDER BY id`
    )).rows;
    expect(auditRows).toEqual([
      { action: 'extra_vote_granted', details: { gender: 'female', round_number: 1 } },
      { action: 'extra_vote_used', details: { gender: 'female', round_number: 1 } }
    ]);
  });
  test('a member cannot receive a second extra-vote permission in the same round', async () => {
    await setStatus('open');
    await performDraw(1);
    const admin = await adminAgent();
    const body = { gender: 'male', member_ids: [1] };
    expect((await admin.post('/api/admin/extra-vote/grants').set(H).send(body)).status).toBe(201);
    expect((await admin.post('/api/admin/extra-vote/grants').set(H).send(body)).status).toBe(409);
    expect((await pool.query('SELECT count(*)::int c FROM extra_vote_permissions WHERE member_id=1 AND round_number=1')).rows[0].c).toBe(1);
    expect((await pool.query("SELECT count(*)::int c FROM audit_logs WHERE action='extra_vote_granted'")).rows[0].c).toBe(1);
  });
  test('deactivated member loses access immediately', async () => {
    const a = await adminAgent(); const m = await memberAgent('FAM-001');
    await a.patch('/api/admin/members/1/status').set(H).send({ is_active: false });
    expect((await m.a.get('/api/member/me')).status).toBe(401);
  });
  test('deletes a member and all draws that reference them, and audits the deletion', async () => {
    await pool.query(
      `INSERT INTO draws (participant_id, assigned_member_id, matching_mode, round_number)
       VALUES (1, 2, 'one_to_one', 1), (4, 1, 'one_to_one', 1)`
    );
    const a = await adminAgent();

    const response = await a.delete('/api/admin/members/1');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
    expect((await pool.query('SELECT id FROM family_members WHERE id=1')).rows).toHaveLength(0);
    expect((await pool.query('SELECT id FROM draws WHERE participant_id=1 OR assigned_member_id=1')).rows).toHaveLength(0);
    expect((await pool.query('SELECT count(*)::int c FROM draws')).rows[0].c).toBe(0);
    expect((await pool.query(
      `SELECT action, entity_type, entity_id FROM audit_logs
       WHERE action='member_deleted'`
    )).rows).toEqual([{ action: 'member_deleted', entity_type: 'family_member', entity_id: '1' }]);
  });
  test('deleting a missing member returns not found', async () => {
    const a = await adminAgent();
    const response = await a.delete('/api/admin/members/999');

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });
});

describe('rate limiting', () => {
  test('repeated bad member logins are throttled', async () => {
    process.env.TEST_RATE_LIMIT = '1';
    try {
      let last;
      for (let i = 0; i < 17; i++) last = await request(app).post('/api/member/login').set(H).send({ member_code: 'FAM-999' });
      expect(last.status).toBe(429);
    } finally { delete process.env.TEST_RATE_LIMIT; }
  });
});

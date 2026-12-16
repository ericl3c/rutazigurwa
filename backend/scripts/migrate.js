require('dotenv').config();
const fs = require('fs'), path = require('path');
const pool = require('../src/db');
(async () => {
  await pool.query('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ DEFAULT now())');
  const dir = path.join(__dirname, '../migrations');
  const files = fs.readdirSync(dir).filter((x) => /^\d+_.*\.sql$/.test(x) && !x.endsWith('.down.sql')).sort();

  // schema.sql is also used to initialize production databases directly. If
  // the ledger is empty, recognize migrations whose schema objects already
  // exist so the runner can continue with pending migrations.
  const history = await pool.query('SELECT count(*)::int AS count FROM schema_migrations');
  if (history.rows[0].count === 0) {
    const baseline = await pool.query(`
      SELECT
        to_regclass('public.admins') IS NOT NULL AS has_init,
        to_regclass('public.member_code_seq') IS NOT NULL AS has_member_code_seq,
        to_regclass('public.uq_draws_participant_round') IS NOT NULL AS has_round_index,
        to_regclass('public.idx_family_members_phone_digits_unique') IS NOT NULL AS has_phone_index,
        to_regclass('public.extra_vote_permissions') IS NOT NULL AS has_extra_votes,
        to_regclass('public.repeat_match_permissions') IS NOT NULL AS has_repeat_matches,
        EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='draws' AND column_name='draw_number') AS has_draw_number,
        EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='draws' AND column_name='round_number') AS has_draw_round,
        EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='audit_logs' AND column_name='details') AS has_audit_details
    `);
    const b = baseline.rows[0];
    if (b.has_init) {
      const priorMigrations = [];
      if (b.has_init) priorMigrations.push('001_init.sql');
      if (b.has_member_code_seq) priorMigrations.push('002_member_code_prefix.sql');
      if (b.has_round_index && b.has_draw_round) priorMigrations.push('003_lottery_rounds.sql');
      if (b.has_phone_index) priorMigrations.push('003_unique_member_phone.sql');
      if (b.has_extra_votes && b.has_draw_number && b.has_audit_details) priorMigrations.push('004_extra_vote_permissions.sql');
      if (b.has_repeat_matches) priorMigrations.push('005_repeat_match_permissions.sql');
      await pool.query('INSERT INTO schema_migrations (name) SELECT unnest($1::text[]) ON CONFLICT (name) DO NOTHING', [priorMigrations]);
      console.log('recognized existing schema objects; recorded matching migration history');
    }
  }

  for (const f of files) {
    if ((await pool.query('SELECT 1 FROM schema_migrations WHERE name=$1', [f])).rowCount) continue;
    await pool.query(fs.readFileSync(path.join(dir, f), 'utf8'));
    await pool.query('INSERT INTO schema_migrations (name) VALUES ($1)', [f]);
    console.log('applied', f);
  }
  await pool.end();
})().catch((e) => { console.error(e.message); process.exit(1); });

// One-time account provisioning. Set DEVELOPER_INITIAL_EMAIL and
// DEVELOPER_INITIAL_PASSWORD in the backend environment, then run this script.
require('dotenv').config();
const bcrypt = require('bcryptjs');
const pool = require('../src/db');

(async () => {
  const email = String(process.env.DEVELOPER_INITIAL_EMAIL || '').trim();
  const normalized = email.toLowerCase();
  const password = process.env.DEVELOPER_INITIAL_PASSWORD;
  if (!email || email.length > 254 || !/^\S+@\S+\.\S+$/.test(email) ||
      typeof password !== 'string' || password.length < 12 || password.length > 200) {
    throw new Error('Set DEVELOPER_INITIAL_EMAIL and DEVELOPER_INITIAL_PASSWORD (at least 12 characters).');
  }
  const existing = await pool.query('SELECT 1 FROM developers WHERE email_normalized=$1', [normalized]);
  if (existing.rowCount) throw new Error('A Developer account already exists for that email. Nothing changed.');
  await pool.query(
    'INSERT INTO developers(email,email_normalized,password_hash) VALUES($1,$2,$3)',
    [email, normalized, await bcrypt.hash(password, 12)]
  );
  console.log(`Developer account ${email} created. Remove DEVELOPER_INITIAL_PASSWORD from the environment now.`);
})().catch((error) => { console.error(error.message); process.exitCode = 1; })
  .finally(() => pool.end());

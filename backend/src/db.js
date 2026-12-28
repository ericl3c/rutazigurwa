require('dotenv').config();
const { Pool } = require('pg');
const sslOptions = process.env.DATABASE_SSL === 'true'
  ? { ssl: { rejectUnauthorized: true } }
  : process.env.DATABASE_SSL === 'false' ? { ssl: false } : {};
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ...sslOptions,
  max: 10,
  connectionTimeoutMillis: 10000,
  idleTimeoutMillis: 30000,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10000,
});

pool.on('error', (error) => {
  console.error('Unexpected idle PostgreSQL client error:', error.code || error.message);
});

module.exports = pool;

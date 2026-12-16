const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set. On Render it comes from the database in render.yaml.');
  process.exit(1);
}
// Render's internal connection string needs no TLS; its external one (and most hosted Postgres) does.
const needsSsl = /sslmode=require/.test(url) || /\.render\.com|amazonaws\.com|supabase\.co|neon\.tech|neon\.com/.test(url);
// Idle connections close after 10 seconds so a scale-to-zero database (Neon free plan) can sleep.
const pool = new Pool({ connectionString: url, ssl: needsSsl ? { rejectUnauthorized: false } : false, max: 5, idleTimeoutMillis: 10000 });
// A database that is waking up or restarting can drop idle connections; don't crash on it.
pool.on('error', (e) => console.warn('Postgres connection dropped:', e.message));

const q = (text, params) => pool.query(text, params);

async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

async function migrate() {
  const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  await pool.query(sql);
}

const DEFAULT_CONFIG = {
  reward: 100,                 // AED per booked job, to the ambassador (payment work order)
  directReward: 100,           // AED per booked job a team member referred directly (added to salary)
  bonus: 250,                  // AED to the team member for each booked move from their ambassadors (added to salary)
  per: 1,                      // always 1: one bonus per booked move
  dupeDays: 90,
  sla: 'within 2 working hours',
  autoPayout: true,            // create payouts on the 1st of each month (Dubai time)
  strictIban: false,           // false while testing: any IBAN is accepted
  rules: { dupe: true, self: true, consent: true },
  notify: { tenant: true }
};
async function getConfig(client) {
  const r = await (client || pool).query("SELECT value FROM settings WHERE key = 'config'");
  const v = r.rows[0] ? r.rows[0].value : {};
  return { ...DEFAULT_CONFIG, ...v, per: 1, rules: { ...DEFAULT_CONFIG.rules, ...(v.rules || {}) }, notify: { ...DEFAULT_CONFIG.notify, ...(v.notify || {}) } };
}
async function setConfig(value) {
  await pool.query("INSERT INTO settings (key, value, updated_at) VALUES ('config', $1, now()) ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = now()", [value]);
}
async function logEvent(kind, detail, client) {
  await (client || pool).query('INSERT INTO events (kind, detail) VALUES ($1, $2)', [kind, detail || {}]).catch(() => {});
}

module.exports = { pool, q, tx, migrate, getConfig, setConfig, logEvent, DEFAULT_CONFIG };

const path = require('path');
const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('./db');
const rio = require('./respondio');
const { TEMPLATES } = require('./templates');
const U = require('./util');

const PORT = Number(process.env.PORT) || 3000;
const PROD = process.env.NODE_ENV === 'production';
const APP_URL = (process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const WEBHOOK_TOKEN = process.env.WEBHOOK_TOKEN || '';
const DUMMY_HASH = bcrypt.hashSync('not-a-real-pin', 10);

if (PROD && (!process.env.SESSION_SECRET || !process.env.ENCRYPTION_KEY)) {
  console.error('SESSION_SECRET and ENCRYPTION_KEY must be set in production.');
  process.exit(1);
}

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  if (PROD) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  next();
});
app.use(express.json({ limit: '100kb' }));

/* ---------------- helpers ---------------- */
const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
class AppError extends Error { constructor(status, code, message) { super(message || code); this.status = status; this.code = code; } }
const bad = (code, message) => new AppError(400, code, message);
const ms = (d) => (d ? new Date(d).getTime() : null);
const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);

const COOKIE = { member: 'mae_m', amb: 'mae_a', ops: 'mae_o' };
const TTL = { member: 30 * 864e5, amb: 30 * 864e5, ops: 12 * 36e5 };
function setSession(res, kind, id) {
  const token = U.sign({ k: kind, id, iat: Date.now(), exp: Date.now() + TTL[kind] });
  res.setHeader('Set-Cookie', `${COOKIE[kind]}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(TTL[kind] / 1000)}${PROD ? '; Secure' : ''}`);
}
function clearSession(res, kind) {
  res.setHeader('Set-Cookie', `${COOKIE[kind]}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${PROD ? '; Secure' : ''}`);
}
const TABLE = { member: 'members', amb: 'ambassadors', ops: 'ops_users' };
const auth = (kind) => h(async (req, res, next) => {
  const p = U.verify(U.parseCookies(req.headers.cookie)[COOKIE[kind]]);
  if (!p || p.k !== kind) throw new AppError(401, 'auth');
  const r = await db.q(`SELECT * FROM ${TABLE[kind]} WHERE id = $1`, [p.id]);
  const row = r.rows[0];
  const changed = row && ms(kind === 'ops' ? row.pw_changed_at : row.pin_changed_at);
  if (!row || !row.active || (changed && p.iat < changed - 1000)) { clearSession(res, kind); throw new AppError(401, 'auth'); }
  req.user = row;
  next();
});
const adminOnly = (req, res, next) => (req.user.role === 'admin' ? next() : next(new AppError(403, 'forbidden', 'Only admins can do this.')));

// Simple CSRF guard: browsers cannot add this header cross-site without CORS, which we never allow.
app.use('/api', (req, res, next) => {
  if (req.method !== 'GET' && req.get('X-Requested-With') !== 'movers') return next(new AppError(403, 'csrf'));
  next();
});

async function checkLogin(kind, where, value, secret) {
  const table = TABLE[kind];
  const hashCol = kind === 'ops' ? 'password_hash' : 'pin_hash';
  const r = await db.q(`SELECT * FROM ${table} WHERE ${where} = $1`, [value]);
  const row = r.rows[0];
  if (!row) { await bcrypt.compare(String(secret), DUMMY_HASH); throw bad('badLogin'); }
  if (row.locked_until && ms(row.locked_until) > Date.now()) throw new AppError(429, 'locked', 'Too many wrong attempts. Try again in 15 minutes.');
  const ok = await bcrypt.compare(String(secret), row[hashCol]);
  if (!ok) {
    await db.q(`UPDATE ${table} SET failed_logins = failed_logins + 1, locked_until = CASE WHEN failed_logins + 1 >= 5 THEN now() + interval '15 minutes' ELSE NULL END WHERE id = $1`, [row.id]);
    throw bad('badLogin');
  }
  if (!row.active) throw new AppError(403, 'paused');
  await db.q(`UPDATE ${table} SET failed_logins = 0, locked_until = NULL WHERE id = $1`, [row.id]);
  return row;
}

const fillTemplate = (key, params) => TEMPLATES[key].languages.en.body.replace(/\{\{(\d+)\}\}/g, (_, n) => params[Number(n) - 1] ?? '');
const histEntry = (s, by, note) => ({ s, at: Date.now(), by, ...(note ? { note } : {}) });
const LANG_IDS = ['en', 'ar', 'hi', 'ur', 'bn', 'ml', 'tl', 'ne'];

/* ---------------- months in Dubai time (UTC+4, no daylight saving) ---------------- */
const DUBAI = 4 * 36e5;
const periodOf = (t) => { const d = new Date(t + DUBAI); return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0'); };
const monthStart = (t, add = 0) => { const d = new Date(t + DUBAI); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + add, 1) - DUBAI; };

/* ---------------- WhatsApp: the tenant's first message (fire and forget) ---------------- */
function later(label, fn) {
  setImmediate(() => fn().catch((e) => { console.warn(label, 'failed:', e.message); db.logEvent('wa_error', { label, error: e.message.slice(0, 300) }); }));
}
async function sendTenantReferral(refId) {
  const cfg = await db.getConfig();
  const r = (await db.q('SELECT * FROM referrals WHERE id = $1', [refId])).rows[0];
  if (!r) return;
  if (!rio.configured() || !cfg.notify.tenant) {
    await db.q('UPDATE referrals SET wa_status = $2 WHERE id = $1', [refId, rio.configured() ? 'off' : 'manual']);
    return;
  }
  try {
    await rio.upsertContact(r.tenant_phone, r.tenant_name);
    const out = await rio.sendTemplate(r.tenant_phone, 'tenant_referral', 'en', [U.firstName(r.tenant_name), r.referrer_name || 'Your building team']);
    await db.q("UPDATE referrals SET wa_status = 'sent', wa_error = NULL, wa_message_id = $2 WHERE id = $1", [refId, out && out.messageId ? String(out.messageId) : null]);
    rio.addTags(r.tenant_phone, ['movers-referral']);
  } catch (e) {
    await db.q("UPDATE referrals SET wa_status = 'failed', wa_error = $2, wa_attempts = wa_attempts + 1 WHERE id = $1", [refId, e.message.slice(0, 500)]);
    throw e;
  }
}

/* ---------------- tenant replies (web page or WhatsApp) ---------------- */
const REPLY_NOTE = { call: 'Tenant asked for a call', quote: 'Tenant asked for a quote', stop: 'Tenant is not interested' };
async function applyReply(ref, reply, source) {
  const cfg = await db.getConfig();
  const full = { ...reply, at: Date.now(), source };
  await db.tx(async (c) => {
    const r = (await c.query('SELECT * FROM referrals WHERE id = $1 FOR UPDATE', [ref.id])).rows[0];
    const history = [histEntry('reply', 'tenant', REPLY_NOTE[reply.type]), ...r.history];
    let status = r.status;
    if (reply.type === 'stop') {
      await c.query('INSERT INTO optouts (phone, source) VALUES ($1, $2) ON CONFLICT (phone) DO NOTHING', [r.tenant_phone, source]);
      if (r.status === 'new') { status = 'declined'; history.unshift(histEntry('declined', 'system', 'Tenant opted out')); }
    }
    await c.query('UPDATE referrals SET reply = $2, history = $3, status = $4, updated_at = now() WHERE id = $1', [r.id, full, JSON.stringify(history), status]);
    await db.logEvent('reply', { ref: r.id, tenant: r.tenant_name, type: reply.type, source }, c);
  });
  // Inside WhatsApp's 24-hour window we can answer in free text.
  if (source === 'whatsapp' && rio.configured()) {
    const first = U.firstName(ref.tenant_name);
    const text = reply.type === 'call' ? `Thanks ${first}. A movers.ae coordinator will call you ${cfg.sla}.`
      : reply.type === 'quote' ? `Thanks ${first}. Share your moving date, areas and home size here and we will send your price ${cfg.sla}:\n${APP_URL}/t/${ref.token}`
        : 'Understood. We will not contact you again about this move.';
    later('tenant_followup', () => rio.sendText(ref.tenant_phone, text));
  }
}
function classifyReply(text) {
  const t = String(text || '').toLowerCase();
  if (/not interested|^stop\b|unsubscribe|no thanks/.test(t)) return 'stop';
  if (/quote|price/.test(t)) return 'quote';
  if (/call me|^call\b|^yes\b/.test(t)) return 'call';
  return null;
}

/* ---------------- shared: checks and creating a referral ---------------- */
async function tenantProblem(phone, selfPhones, cfg) {
  if (!phone) return 'badPhone';
  if ((await db.q('SELECT 1 FROM optouts WHERE phone = $1', [phone])).rowCount) return 'optout';
  if (cfg.rules.self && selfPhones.includes(phone)) return 'self';
  if (cfg.rules.dupe && (await db.q(`SELECT 1 FROM referrals WHERE tenant_phone = $1 AND created_at > now() - ($2 || ' days')::interval`, [phone, String(cfg.dupeDays)])).rowCount) return 'dupe';
  return null;
}
async function createReferral({ source, ambassadorId, memberId, referrerName, memberName, tenantName, phone, consent, cfg }) {
  if (cfg.rules.consent && consent !== true) throw bad('consent', 'Confirm that the tenant agreed to be contacted.');
  const token = U.randomToken(12);
  const by = source === 'team' ? 'team member' : 'ambassador';
  const r = (await db.q(`INSERT INTO referrals (token, source, ambassador_id, member_id, referrer_name, member_name, tenant_name, tenant_phone, consent_at, wa_status, history)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'queued',$10) RETURNING id`,
  [token, source, ambassadorId, memberId, referrerName, memberName, tenantName, phone, cfg.rules.consent ? new Date() : null, JSON.stringify([histEntry('new', by)])])).rows[0];
  await db.logEvent('referral', { ref: r.id, tenant: tenantName, by: referrerName, source });
  later('tenant_referral', () => sendTenantReferral(r.id));
  const auto = rio.configured() && cfg.notify.tenant;
  return { ok: true, id: r.id, autoSend: auto, tenantPhone: phone,
    manualText: auto ? null : fillTemplate('tenant_referral', [U.firstName(tenantName), referrerName]) + `\n\n${APP_URL}/t/${token}` };
}
async function createAmbassador({ memberId, memberName, name, phone, role, lang, pin, by }) {
  try {
    const id = (await db.q('INSERT INTO ambassadors (member_id, name, phone, role, lang, pin_hash) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
      [memberId, name, phone, role, lang, await bcrypt.hash(pin, 10)])).rows[0].id;
    await db.logEvent('amb_joined', { name, member: memberName, by });
    return id;
  } catch (e) { if (e.code === '23505') throw bad('taken', 'This number is already registered as an ambassador.'); throw e; }
}

/* ---------------- booking: booked creates the payment, declined creates nothing ---------------- */
async function unbook(c, r, cfg) {
  if (r.job_counted && r.source === 'ambassador' && r.member_id) {
    const m = (await c.query('SELECT jobs_counted FROM members WHERE id = $1 FOR UPDATE', [r.member_id])).rows[0];
    if (m) {
      await c.query('UPDATE members SET jobs_counted = greatest(jobs_counted - 1, 0) WHERE id = $1', [r.member_id]);
      if (m.jobs_counted > 0 && m.jobs_counted % Math.max(1, cfg.per) === 0) {
        await c.query('DELETE FROM member_bonuses WHERE id = (SELECT id FROM member_bonuses WHERE member_id = $1 AND payout_id IS NULL ORDER BY earned_at DESC LIMIT 1)', [r.member_id]);
      }
    }
  }
  await c.query('UPDATE referrals SET reward_amount = NULL, booked_at = NULL, job_counted = false WHERE id = $1', [r.id]);
}
async function setOutcome(id, status, by) {
  const cfg = await db.getConfig();
  return db.tx(async (c) => {
    const r = (await c.query('SELECT * FROM referrals WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!r) throw new AppError(404, 'notFound');
    if (r.payout_id || r.status === 'paid') throw bad('locked', 'The reward for this referral is already on a payout, so it can no longer change.');
    if (r.status === status) return false;
    if (r.status === 'booked') await unbook(c, r, cfg);
    if (status === 'booked') {
      const payee = r.source === 'team' ? r.member_id : r.ambassador_id;
      const reward = payee ? (r.source === 'team' ? cfg.directReward : cfg.reward) : null;
      let counted = false;
      if (r.source === 'ambassador' && r.member_id) {
        const n = (await c.query('UPDATE members SET jobs_counted = jobs_counted + 1 WHERE id = $1 RETURNING jobs_counted', [r.member_id])).rows[0].jobs_counted;
        if (n % Math.max(1, cfg.per) === 0) await c.query('INSERT INTO member_bonuses (member_id, amount) VALUES ($1, $2)', [r.member_id, cfg.bonus]);
        counted = true;
      }
      await c.query('UPDATE referrals SET reward_amount = $2, booked_at = now(), job_counted = $3 WHERE id = $1', [id, reward, counted]);
    }
    const history = [histEntry(status, by), ...r.history];
    await c.query('UPDATE referrals SET status = $2, history = $3, updated_at = now() WHERE id = $1', [id, status, JSON.stringify(history)]);
    await db.logEvent('status', { ref: id, tenant: r.tenant_name, status, by }, c);
    return true;
  });
}

/* ---------------- monthly payouts ---------------- */
// Ambassadors: one payment work order each. Team members: one salary bonus line each
// (network bonuses + rewards for their own direct referrals).
async function createPayoutRun({ cutoff, period, auto, by }) {
  return db.tx(async (c) => {
    let runId;
    if (auto) {
      const r = await c.query('INSERT INTO payout_runs (period, cutoff, auto, created_by) VALUES ($1, $2, true, $3) ON CONFLICT (period) WHERE auto DO NOTHING RETURNING id', [period, new Date(cutoff), by]);
      if (!r.rowCount) return null; // this month's automatic run already happened
      runId = r.rows[0].id;
    } else {
      runId = (await c.query('INSERT INTO payout_runs (period, cutoff, auto, created_by) VALUES ($1, $2, false, $3) RETURNING id', [period, new Date(cutoff), by])).rows[0].id;
    }
    const cut = new Date(cutoff);
    let total = 0, workOrders = 0, salaryLines = 0;

    const ambRefs = (await c.query(`SELECT r.*, a.name AS a_name FROM referrals r JOIN ambassadors a ON a.id = r.ambassador_id
      WHERE r.source = 'ambassador' AND r.status = 'booked' AND r.payout_id IS NULL AND r.reward_amount IS NOT NULL AND r.booked_at < $1 FOR UPDATE OF r`, [cut])).rows;
    const byAmb = new Map();
    for (const r of ambRefs) { if (!byAmb.has(r.ambassador_id)) byAmb.set(r.ambassador_id, []); byAmb.get(r.ambassador_id).push(r); }
    for (const [aid, list] of byAmb) {
      const amount = list.reduce((n, r) => n + r.reward_amount, 0);
      const p = (await c.query(`INSERT INTO payouts (kind, payee_id, payee_name, amount, count, period, run_id, status, detail)
        VALUES ('amb', $1, $2, $3, $4, $5, $6, 'open', $7) RETURNING id`, [aid, list[0].a_name, amount, list.length, period, runId, { jobs: list.length }])).rows[0];
      await c.query('UPDATE payouts SET wo_number = $2 WHERE id = $1', [p.id, `WO-${period.replace('-', '')}-${String(p.id).padStart(4, '0')}`]);
      await c.query('UPDATE referrals SET payout_id = $2 WHERE id = ANY($1)', [list.map((r) => r.id), p.id]);
      total += amount; workOrders++;
    }

    const bonuses = (await c.query('SELECT b.*, m.name AS m_name FROM member_bonuses b JOIN members m ON m.id = b.member_id WHERE b.payout_id IS NULL AND b.earned_at < $1 FOR UPDATE OF b', [cut])).rows;
    const direct = (await c.query(`SELECT r.*, m.name AS m_name FROM referrals r JOIN members m ON m.id = r.member_id
      WHERE r.source = 'team' AND r.status = 'booked' AND r.payout_id IS NULL AND r.reward_amount IS NOT NULL AND r.booked_at < $1 FOR UPDATE OF r`, [cut])).rows;
    const byMem = new Map();
    const slot = (id, name) => { if (!byMem.has(id)) byMem.set(id, { name, bonuses: [], direct: [] }); return byMem.get(id); };
    bonuses.forEach((b) => slot(b.member_id, b.m_name).bonuses.push(b));
    direct.forEach((r) => slot(r.member_id, r.m_name).direct.push(r));
    for (const [mid, x] of byMem) {
      const bonusAmt = x.bonuses.reduce((n, b) => n + b.amount, 0);
      const directAmt = x.direct.reduce((n, r) => n + r.reward_amount, 0);
      const p = (await c.query(`INSERT INTO payouts (kind, payee_id, payee_name, amount, count, period, run_id, status, detail)
        VALUES ('member', $1, $2, $3, $4, $5, $6, 'open', $7) RETURNING id`,
      [mid, x.name, bonusAmt + directAmt, x.bonuses.length + x.direct.length, period, runId, { bonuses: x.bonuses.length, bonusAmt, direct: x.direct.length, directAmt }])).rows[0];
      if (x.bonuses.length) await c.query('UPDATE member_bonuses SET payout_id = $2 WHERE id = ANY($1)', [x.bonuses.map((b) => b.id), p.id]);
      if (x.direct.length) await c.query('UPDATE referrals SET payout_id = $2 WHERE id = ANY($1)', [x.direct.map((r) => r.id), p.id]);
      total += bonusAmt + directAmt; salaryLines++;
    }
    await db.logEvent('payout_run', { period, total, workOrders, salaryLines, auto, by }, c);
    return { runId, period, total, workOrders, salaryLines };
  });
}
// Sends that still failed because respond.io was busy (449/404/429/5xx) are tried again every 5 minutes, up to 3 times.
async function retryFailedSends() {
  if (!rio.configured()) return;
  const rows = (await db.q(`SELECT id FROM referrals WHERE wa_status = 'failed' AND wa_attempts < 4 AND created_at > now() - interval '1 day'
    AND (wa_error LIKE 'respond.io 449%' OR wa_error LIKE 'respond.io 404%' OR wa_error LIKE 'respond.io 429%' OR wa_error LIKE 'respond.io 5%' OR wa_error NOT LIKE 'respond.io%')`)).rows;
  for (const r of rows) { try { await sendTenantReferral(r.id); } catch (e) { console.warn('WhatsApp retry failed for referral', r.id, e.message); } }
}
let lastAutoCheck = '';
async function autoPayoutCheck() {
  const now = Date.now();
  const period = periodOf(monthStart(now) - 1); // last month
  if (lastAutoCheck === period) return;
  const cfg = await db.getConfig();
  if (!cfg.autoPayout) return;
  const out = await createPayoutRun({ cutoff: monthStart(now), period, auto: true, by: 'Automatic' });
  lastAutoCheck = period;
  if (out) console.log(`Automatic payout run for ${period}: ${out.workOrders} work orders, ${out.salaryLines} salary lines, AED ${out.total}`);
}
async function markPayout(id, by) {
  return db.tx(async (c) => {
    const p = (await c.query("SELECT * FROM payouts WHERE id = $1 AND status = 'open' FOR UPDATE", [id])).rows[0];
    if (!p) throw bad('notOpen', 'This payout is already closed.');
    if (p.kind === 'amb') {
      const a = (await c.query('SELECT name, iban_enc FROM ambassadors WHERE id = $1', [p.payee_id])).rows[0];
      if (a && !a.iban_enc) throw bad('noBank', `${a.name} has no bank details yet. Ask them to add them in the ambassador app.`);
    }
    const status = p.kind === 'amb' ? 'paid' : 'added';
    await c.query('UPDATE payouts SET status = $2, paid_at = now(), paid_by = $3 WHERE id = $1', [id, status, by]);
    const refs = (await c.query('SELECT id, history FROM referrals WHERE payout_id = $1 FOR UPDATE', [id])).rows;
    for (const r of refs) {
      await c.query("UPDATE referrals SET status = 'paid', history = $2, updated_at = now() WHERE id = $1", [r.id, JSON.stringify([histEntry('paid', by, p.kind === 'amb' ? p.wo_number : 'Added to salary'), ...r.history])]);
    }
    await db.logEvent(p.kind === 'amb' ? 'wo_paid' : 'salary_added', { name: p.payee_name, amount: p.amount, wo: p.wo_number, period: p.period, by }, c);
    return { amount: p.amount };
  });
}

/* ================= public ================= */
// /api/ping never touches the database, so an uptime pinger keeps the web service awake.
app.get('/api/ping', (req, res) => res.json({ ok: true }));
app.get('/api/health', h(async (req, res) => { await db.q('SELECT 1'); res.json({ ok: true }); }));

app.get('/api/invite/:code', h(async (req, res) => {
  const m = (await db.q('SELECT name, active FROM members WHERE code = $1', [str(req.params.code, 40).toLowerCase()])).rows[0];
  res.json(m && m.active ? { valid: true, memberName: m.name } : { valid: false });
}));

app.get('/api/t/:token', h(async (req, res) => {
  const r = (await db.q('SELECT r.tenant_name, r.reply, r.source, r.referrer_name, a.role AS amb_role FROM referrals r LEFT JOIN ambassadors a ON a.id = r.ambassador_id WHERE r.token = $1', [str(req.params.token, 60)])).rows[0];
  if (!r) throw new AppError(404, 'notFound');
  const cfg = await db.getConfig();
  res.json({ firstName: U.firstName(r.tenant_name), referrerName: r.referrer_name || 'Someone', source: r.source, ambRole: r.amb_role, reply: r.reply, sla: cfg.sla });
}));
app.post('/api/t/:token/reply', h(async (req, res) => {
  const ref = (await db.q('SELECT * FROM referrals WHERE token = $1', [str(req.params.token, 60)])).rows[0];
  if (!ref) throw new AppError(404, 'notFound');
  const type = req.body.type;
  if (!['call', 'quote', 'stop'].includes(type)) throw bad('badType');
  const reply = { type };
  if (type === 'quote') {
    Object.assign(reply, { date: str(req.body.date, 10), from: str(req.body.from, 80), to: str(req.body.to, 80), size: str(req.body.size, 40) });
    if (!reply.from || !reply.to) throw bad('missing', 'Add the areas you are moving from and to.');
    if (reply.date && !/^\d{4}-\d{2}-\d{2}$/.test(reply.date)) throw bad('badDate');
  }
  await applyReply(ref, reply, 'web');
  res.json({ ok: true });
}));

/* respond.io webhook: Workspace Settings > Integrations > Webhooks, event "New Incoming Message". */
app.post('/webhooks/respondio/:token', (req, res) => {
  if (!WEBHOOK_TOKEN || !U.safeEqual(req.params.token, WEBHOOK_TOKEN)) return res.status(404).end();
  res.json({ ok: true });
  setImmediate(async () => {
    try {
      const ev = req.body || {};
      if (ev.event_type && ev.event_type !== 'message.received') return;
      const msg = ev.message || {};
      if (msg.traffic && msg.traffic !== 'incoming') return;
      const inner = msg.message || {};
      const text = inner.text || inner.title || inner.payload || '';
      const phone = U.normPhone(ev.contact && ev.contact.phone);
      if (!phone || !text) return;
      const ref = (await db.q("SELECT * FROM referrals WHERE tenant_phone = $1 AND status IN ('new','booked') AND created_at > now() - interval '30 days' ORDER BY created_at DESC LIMIT 1", [phone])).rows[0];
      if (!ref) return;
      const type = classifyReply(text);
      if (type) {
        if (ref.reply && ref.reply.type === type && Date.now() - ref.reply.at < 60000) return; // duplicate delivery
        await applyReply(ref, { type }, 'whatsapp');
      } else {
        await db.q('UPDATE referrals SET history = $2::jsonb || history, updated_at = now() WHERE id = $1', [ref.id, JSON.stringify([histEntry('msg', 'tenant', 'Tenant wrote: ' + String(text).slice(0, 300))])]);
      }
    } catch (e) { console.warn('webhook failed:', e.message); }
  });
});

/* ================= team members ================= */
app.post('/api/member/register', h(async (req, res) => {
  const name = str(req.body.name, 80); const phone = U.normPhone(req.body.phone); const pin = String(req.body.pin || '');
  const team = req.body.team === 'storage' ? 'storage' : 'moving';
  if (name.length < 2) throw bad('name', 'Enter your full name.');
  if (!phone) throw bad('badPhone', 'Enter a valid mobile number and pick its country code.');
  if (!/^\d{4}$/.test(pin)) throw bad('pin', 'Your PIN needs 4 digits.');
  const base = U.firstName(name).toLowerCase().replace(/[^a-z]/g, '').slice(0, 6) || 'team';
  const hash = await bcrypt.hash(pin, 10);
  for (let i = 0; i < 8; i++) {
    const code = base + U.randomPin(); // unique per team member (enforced by the database)
    try {
      const r = await db.q('INSERT INTO members (name, phone, team, code, pin_hash) VALUES ($1,$2,$3,$4,$5) RETURNING id', [name, phone, team, code, hash]);
      await db.logEvent('member_joined', { name });
      setSession(res, 'member', r.rows[0].id);
      return res.json({ ok: true });
    } catch (e) {
      if (e.code === '23505' && /phone/.test(e.constraint || '')) throw bad('taken', 'This number is already registered. Log in instead.');
      if (e.code !== '23505') throw e;
    }
  }
  throw new AppError(500, 'code');
}));
app.post('/api/member/login', h(async (req, res) => {
  const phone = U.normPhone(req.body.phone);
  if (!phone) throw bad('badLogin');
  const row = await checkLogin('member', 'phone', phone, req.body.pin);
  setSession(res, 'member', row.id);
  res.json({ ok: true });
}));
app.post('/api/member/logout', (req, res) => { clearSession(res, 'member'); res.json({ ok: true }); });
app.get('/api/member/me', auth('member'), h(async (req, res) => {
  const m = req.user; const cfg = await db.getConfig();
  const [ambs, direct, netRefs, bon, pays] = await Promise.all([
    db.q(`SELECT a.id, a.name, a.role, a.lang, a.active, a.created_at,
        count(r.id)::int AS refs, count(r.id) FILTER (WHERE r.status IN ('booked','paid'))::int AS jobs
      FROM ambassadors a LEFT JOIN referrals r ON r.ambassador_id = a.id WHERE a.member_id = $1 GROUP BY a.id ORDER BY a.created_at DESC`, [m.id]),
    db.q("SELECT id, tenant_name, status, created_at, reward_amount, payout_id FROM referrals WHERE source = 'team' AND member_id = $1 ORDER BY created_at DESC LIMIT 100", [m.id]),
    db.q("SELECT count(*)::int AS n FROM referrals WHERE source = 'ambassador' AND member_id = $1", [m.id]),
    db.q('SELECT coalesce(sum(amount),0)::int AS n FROM member_bonuses WHERE member_id = $1 AND payout_id IS NULL', [m.id]),
    db.q("SELECT amount, count, period, status, detail, created_at, paid_at FROM payouts WHERE kind = 'member' AND payee_id = $1 ORDER BY created_at DESC", [m.id])
  ]);
  const directPending = direct.rows.filter((r) => r.status === 'booked' && !r.payout_id).reduce((n, r) => n + (r.reward_amount || 0), 0);
  const openLines = pays.rows.filter((p) => p.status === 'open').reduce((n, p) => n + p.amount, 0);
  res.json({
    member: { name: m.name, phone: m.phone, team: m.team, code: m.code, createdAt: ms(m.created_at) },
    config: { bonus: cfg.bonus, per: cfg.per, directReward: cfg.directReward, consent: cfg.rules.consent, previewTemplate: TEMPLATES.tenant_referral.languages.en.body, nextPayout: monthStart(Date.now(), 1) },
    stats: { refs: netRefs.rows[0].n, jobs: m.jobs_counted, progress: m.jobs_counted % Math.max(1, cfg.per),
      nextSalary: bon.rows[0].n + directPending + openLines, added: pays.rows.filter((p) => p.status !== 'open').reduce((n, p) => n + p.amount, 0) },
    ambassadors: ambs.rows.map((a) => ({ name: a.name, role: a.role, lang: a.lang, active: a.active, createdAt: ms(a.created_at), refs: a.refs, jobs: a.jobs })),
    referrals: direct.rows.map((r) => ({ id: r.id, tenantName: r.tenant_name, status: r.status, createdAt: ms(r.created_at), reward: r.reward_amount })),
    payouts: pays.rows.map((p) => ({ amount: p.amount, period: p.period, status: p.status, detail: p.detail, at: ms(p.paid_at || p.created_at) }))
  });
}));
// A team member signs up an ambassador directly (no QR scan needed).
app.post('/api/member/ambassadors', auth('member'), h(async (req, res) => {
  const m = req.user;
  const name = str(req.body.name, 80); const phone = U.normPhone(req.body.phone);
  const role = Math.max(0, Math.min(5, Number(req.body.role) || 0));
  const lang = LANG_IDS.includes(req.body.lang) ? req.body.lang : 'en';
  if (name.length < 2) throw bad('name', 'Enter the ambassador’s full name.');
  if (!phone) throw bad('badPhone', 'Enter a valid mobile number and pick its country code.');
  if (phone === m.phone) throw bad('self', 'You cannot add your own number as an ambassador.');
  const pin = U.randomPin();
  await createAmbassador({ memberId: m.id, memberName: m.name, name, phone, role, lang, pin, by: m.name });
  res.json({ ok: true, pin, phone, lang, loginUrl: `${APP_URL}/amb` });
}));
// A team member refers a client directly.
app.post('/api/member/referrals', auth('member'), h(async (req, res) => {
  const m = req.user; const cfg = await db.getConfig();
  const tenantName = str(req.body.tenantName, 80); const phone = U.normPhone(req.body.tenantPhone);
  if (tenantName.length < 2) throw bad('name', 'Enter the client’s name.');
  const problem = await tenantProblem(phone, [m.phone], cfg);
  if (problem) throw bad(problem, { badPhone: 'Enter a valid mobile number.', optout: 'This client asked not to be contacted.', self: 'You cannot refer your own number.', dupe: 'This client was already referred recently.' }[problem]);
  res.json(await createReferral({ source: 'team', ambassadorId: null, memberId: m.id, referrerName: m.name, memberName: m.name, tenantName, phone, consent: req.body.consent, cfg }));
}));

/* ================= ambassadors ================= */
app.post('/api/amb/register', h(async (req, res) => {
  const m = (await db.q('SELECT * FROM members WHERE code = $1 AND active', [str(req.body.code, 40).toLowerCase()])).rows[0];
  if (!m) throw bad('badInvite');
  const name = str(req.body.name, 80); const phone = U.normPhone(req.body.phone); const pin = String(req.body.pin || '');
  const role = Math.max(0, Math.min(5, Number(req.body.role) || 0));
  const lang = LANG_IDS.includes(req.body.lang) ? req.body.lang : 'en';
  if (name.length < 2) throw bad('name');
  if (!phone) throw bad('badPhone', 'Enter a valid mobile number and pick its country code.');
  if (!/^\d{4}$/.test(pin)) throw bad('pin');
  const id = await createAmbassador({ memberId: m.id, memberName: m.name, name, phone, role, lang, pin, by: null });
  setSession(res, 'amb', id);
  res.json({ ok: true });
}));
app.post('/api/amb/login', h(async (req, res) => {
  const phone = U.normPhone(req.body.phone);
  if (!phone) throw bad('badLogin');
  const row = await checkLogin('amb', 'phone', phone, req.body.pin);
  setSession(res, 'amb', row.id);
  res.json({ ok: true, lang: row.lang });
}));
app.post('/api/amb/logout', (req, res) => { clearSession(res, 'amb'); res.json({ ok: true }); });
app.get('/api/amb/me', auth('amb'), h(async (req, res) => {
  const a = req.user; const cfg = await db.getConfig();
  const m = (await db.q('SELECT name, code FROM members WHERE id = $1', [a.member_id])).rows[0] || {};
  const refs = (await db.q('SELECT id, tenant_name, status, created_at, reward_amount FROM referrals WHERE ambassador_id = $1 ORDER BY created_at DESC LIMIT 200', [a.id])).rows;
  const paid = (await db.q("SELECT coalesce(sum(amount),0)::int AS n FROM payouts WHERE kind = 'amb' AND payee_id = $1 AND status = 'paid'", [a.id])).rows[0].n;
  const waiting = refs.filter((r) => r.status === 'booked').reduce((n, r) => n + (r.reward_amount || 0), 0);
  res.json({
    amb: { name: a.name, phone: a.phone, role: a.role, lang: a.lang, bankOnFile: !!a.iban_enc, bankName: a.bank_name, ibanLast4: a.iban_last4, bankHolder: a.bank_holder, memberName: m.name, memberCode: m.code },
    config: { reward: cfg.reward, consent: cfg.rules.consent, strictIban: cfg.strictIban, previewTemplate: TEMPLATES.tenant_referral.languages.en.body, autoSend: rio.configured() && cfg.notify.tenant },
    stats: { paid, waiting, earned: paid + waiting },
    referrals: refs.map((r) => ({ id: r.id, tenantName: r.tenant_name, status: r.status, createdAt: ms(r.created_at) }))
  });
}));
app.post('/api/amb/lang', auth('amb'), h(async (req, res) => {
  const lang = LANG_IDS.includes(req.body.lang) ? req.body.lang : 'en';
  await db.q('UPDATE ambassadors SET lang = $2 WHERE id = $1', [req.user.id, lang]);
  res.json({ ok: true });
}));
async function ambSelfPhones(a) {
  const mp = (await db.q('SELECT phone FROM members WHERE id = $1', [a.member_id])).rows[0];
  return [a.phone, mp && mp.phone].filter(Boolean);
}
app.post('/api/amb/check-tenant', auth('amb'), h(async (req, res) => {
  const cfg = await db.getConfig();
  const problem = await tenantProblem(U.normPhone(req.body.phone), await ambSelfPhones(req.user), cfg);
  res.json({ ok: !problem, reason: problem });
}));
app.post('/api/amb/referrals', auth('amb'), h(async (req, res) => {
  const a = req.user; const cfg = await db.getConfig();
  const tenantName = str(req.body.tenantName, 80); const phone = U.normPhone(req.body.tenantPhone);
  if (tenantName.length < 2) throw bad('name');
  const problem = await tenantProblem(phone, await ambSelfPhones(a), cfg);
  if (problem) throw bad(problem);
  const m = (await db.q('SELECT name, active FROM members WHERE id = $1', [a.member_id])).rows[0];
  if (!m || !m.active) throw bad('paused');
  res.json(await createReferral({ source: 'ambassador', ambassadorId: a.id, memberId: a.member_id, referrerName: a.name, memberName: m.name, tenantName, phone, consent: req.body.consent, cfg }));
}));
app.post('/api/amb/bank', auth('amb'), h(async (req, res) => {
  const cfg = await db.getConfig();
  const holder = str(req.body.holder, 80); const bankName = str(req.body.bankName, 60);
  const iban = String(req.body.iban || '').replace(/\s/g, '').toUpperCase();
  if (holder.length < 2) throw bad('holder', 'Enter the account holder name.');
  if (cfg.strictIban ? !U.ibanValid(iban) : !U.ibanLoose(iban)) throw bad('iban', 'This IBAN is not valid. Check the numbers.');
  await db.q('UPDATE ambassadors SET bank_holder = $2, bank_name = $3, iban_enc = $4, iban_last4 = $5, bank_updated_at = now() WHERE id = $1', [req.user.id, holder, bankName, U.encrypt(iban), iban.slice(-4)]);
  await db.logEvent('bank', { amb: req.user.name });
  res.json({ ok: true });
}));

/* ================= ops ================= */
app.post('/api/ops/login', h(async (req, res) => {
  const row = await checkLogin('ops', 'lower(email)', str(req.body.email, 120).toLowerCase(), req.body.password);
  setSession(res, 'ops', row.id);
  res.json({ ok: true });
}));
app.post('/api/ops/logout', (req, res) => { clearSession(res, 'ops'); res.json({ ok: true }); });

app.get('/api/ops/state', auth('ops'), h(async (req, res) => {
  await autoPayoutCheck().catch((e) => console.warn('auto payout failed:', e.message));
  const cfg = await db.getConfig();
  const [refs, members, ambs, payouts, staff, events, bonuses, runs] = await Promise.all([
    db.q('SELECT * FROM referrals ORDER BY created_at DESC LIMIT 2000'),
    db.q('SELECT * FROM members ORDER BY created_at DESC'),
    db.q('SELECT * FROM ambassadors ORDER BY created_at DESC'),
    db.q('SELECT * FROM payouts ORDER BY created_at DESC, id DESC LIMIT 1000'),
    db.q('SELECT id, name, email, role, active, created_at FROM ops_users ORDER BY created_at'),
    db.q('SELECT kind, detail, created_at FROM events ORDER BY created_at DESC LIMIT 40'),
    db.q('SELECT member_id, count(*)::int AS n, coalesce(sum(amount),0)::int AS amt FROM member_bonuses WHERE payout_id IS NULL GROUP BY member_id'),
    db.q('SELECT * FROM payout_runs ORDER BY created_at DESC LIMIT 24')
  ]);
  const R = refs.rows; const bonusBy = Object.fromEntries(bonuses.rows.map((b) => [b.member_id, b]));
  const pending = (r) => r.status === 'booked' && !r.payout_id && r.reward_amount != null;
  res.json({
    me: { id: req.user.id, name: req.user.name, email: req.user.email, role: req.user.role },
    config: cfg, appUrl: APP_URL, nextPayout: monthStart(Date.now(), 1),
    respondio: { configured: rio.configured(), webhook: Boolean(WEBHOOK_TOKEN) },
    templates: Object.fromEntries(Object.entries(TEMPLATES).map(([k, t]) => [k, t.name])),
    tenantTemplate: TEMPLATES.tenant_referral.languages.en.body,
    referrals: R.map((r) => ({ id: r.id, token: r.token, source: r.source, tenantName: r.tenant_name, tenantPhone: r.tenant_phone, status: r.status, jobNo: r.job_no,
      rewardAmount: r.reward_amount, bookedAt: ms(r.booked_at), reply: r.reply, waStatus: r.wa_status, waError: r.wa_error, notes: r.notes, history: r.history, payoutId: r.payout_id,
      ambassadorId: r.ambassador_id, memberId: r.member_id, referrerName: r.referrer_name, memberName: r.member_name, createdAt: ms(r.created_at), updatedAt: ms(r.updated_at) })),
    members: members.rows.map((m) => {
      const b = bonusBy[m.id] || { n: 0, amt: 0 };
      const direct = R.filter((r) => r.source === 'team' && r.member_id === m.id);
      return { id: m.id, name: m.name, phone: m.phone, team: m.team, code: m.code, active: m.active, createdAt: ms(m.created_at), jobs: m.jobs_counted,
        ambassadors: ambs.rows.filter((a) => a.member_id === m.id).length, refs: R.filter((r) => r.source === 'ambassador' && r.member_id === m.id).length,
        directRefs: direct.length, directBooked: direct.filter((r) => ['booked', 'paid'].includes(r.status)).length,
        accruing: b.amt + direct.filter(pending).reduce((n, r) => n + r.reward_amount, 0) };
    }),
    ambassadors: ambs.rows.map((a) => {
      const mine = R.filter((r) => r.ambassador_id === a.id);
      return { id: a.id, name: a.name, phone: a.phone, role: a.role, lang: a.lang, memberId: a.member_id, active: a.active, createdAt: ms(a.created_at),
        bankOnFile: !!a.iban_enc, bankName: a.bank_name, ibanLast4: a.iban_last4, bankHolder: a.bank_holder,
        refs: mine.length, jobs: mine.filter((r) => ['booked', 'paid'].includes(r.status)).length,
        accruing: mine.filter(pending).reduce((n, r) => n + r.reward_amount, 0) };
    }),
    payouts: payouts.rows.map((p) => ({ id: p.id, kind: p.kind, payeeId: p.payee_id, payeeName: p.payee_name, amount: p.amount, count: p.count, period: p.period,
      woNumber: p.wo_number, status: p.status, detail: p.detail, paidAt: ms(p.paid_at), paidBy: p.paid_by, createdAt: ms(p.created_at) })),
    runs: runs.rows.map((r) => ({ id: r.id, period: r.period, auto: r.auto, by: r.created_by, at: ms(r.created_at) })),
    staff: req.user.role === 'admin' ? staff.rows.map((s) => ({ id: s.id, name: s.name, email: s.email, role: s.role, active: s.active })) : [],
    events: events.rows.map((e) => ({ kind: e.kind, detail: e.detail, at: ms(e.created_at) }))
  });
}));

app.post('/api/ops/referrals/:id/status', auth('ops'), h(async (req, res) => {
  const status = req.body.status;
  if (!['new', 'booked', 'declined'].includes(status)) throw bad('badStatus', 'Choose Booked or Declined.');
  res.json({ ok: true, changed: await setOutcome(Number(req.params.id), status, req.user.name) });
}));
app.post('/api/ops/referrals/:id', auth('ops'), h(async (req, res) => {
  if (req.body.jobNo === undefined) throw bad('nothing');
  await db.q('UPDATE referrals SET job_no = $2, updated_at = now() WHERE id = $1', [Number(req.params.id), str(req.body.jobNo, 40)]);
  res.json({ ok: true });
}));
app.post('/api/ops/referrals/:id/note', auth('ops'), h(async (req, res) => {
  const text = str(req.body.text, 1000);
  if (!text) throw bad('empty');
  await db.q('UPDATE referrals SET notes = $2::jsonb || notes, updated_at = now() WHERE id = $1', [Number(req.params.id), JSON.stringify([{ text, at: Date.now(), by: req.user.name }])]);
  res.json({ ok: true });
}));
app.post('/api/ops/referrals/:id/resend', auth('ops'), h(async (req, res) => {
  if (!rio.configured()) throw bad('notConfigured', 'respond.io is not connected. Add RESPONDIO_API_KEY and RESPONDIO_CHANNEL_ID.');
  await db.q("UPDATE referrals SET wa_status = 'queued', wa_error = NULL WHERE id = $1", [Number(req.params.id)]);
  try { await sendTenantReferral(Number(req.params.id)); } catch (e) { throw bad('waFailed', 'respond.io rejected the message: ' + e.message.slice(0, 200)); }
  res.json({ ok: true });
}));

/* testing: delete records */
app.post('/api/ops/referrals/:id/delete', auth('ops'), h(async (req, res) => {
  const cfg = await db.getConfig();
  const name = await db.tx(async (c) => {
    const r = (await c.query('SELECT * FROM referrals WHERE id = $1 FOR UPDATE', [Number(req.params.id)])).rows[0];
    if (!r) throw new AppError(404, 'notFound');
    if (r.payout_id) throw bad('onPayout', 'This referral is already on a payout. Use Clear records in Settings to remove test payouts.');
    if (r.status === 'booked') await unbook(c, r, cfg); // takes back the reward and the network bonus count
    await c.query('DELETE FROM referrals WHERE id = $1', [r.id]);
    return r.tenant_name;
  });
  await db.logEvent('ref_deleted', { tenant: name, by: req.user.name });
  res.json({ ok: true });
}));
app.post('/api/ops/clear', auth('ops'), adminOnly, h(async (req, res) => {
  if (req.body.confirm !== 'DELETE') throw bad('confirm', 'Type DELETE to confirm.');
  const people = req.body.people === true;
  await db.tx(async (c) => {
    await c.query('DELETE FROM referrals');
    await c.query('DELETE FROM member_bonuses');
    await c.query('DELETE FROM payouts');
    await c.query('DELETE FROM payout_runs');
    await c.query('DELETE FROM optouts');
    await c.query('DELETE FROM events');
    await c.query('UPDATE members SET jobs_counted = 0');
    if (people) { await c.query('DELETE FROM ambassadors'); await c.query('DELETE FROM members'); }
  });
  lastAutoCheck = periodOf(monthStart(Date.now()) - 1); // don't recreate last month's empty run straight away
  await db.logEvent('cleared', { people, by: req.user.name });
  res.json({ ok: true });
}));

/* payouts */
app.post('/api/ops/payouts/run', auth('ops'), h(async (req, res) => {
  const now = Date.now();
  const out = await createPayoutRun({ cutoff: now, period: periodOf(now), auto: false, by: req.user.name });
  if (!out.workOrders && !out.salaryLines) {
    await db.q('DELETE FROM payout_runs WHERE id = $1', [out.runId]);
    throw bad('nothing', 'Nothing to pay yet. Payouts are created from booked referrals.');
  }
  res.json({ ok: true, ...out });
}));
app.get('/api/ops/payouts/:id', auth('ops'), h(async (req, res) => {
  const p = (await db.q('SELECT * FROM payouts WHERE id = $1', [Number(req.params.id)])).rows[0];
  if (!p) throw new AppError(404, 'notFound');
  const refs = (await db.q('SELECT tenant_name, booked_at, reward_amount, job_no, referrer_name FROM referrals WHERE payout_id = $1 ORDER BY booked_at', [p.id])).rows;
  const bon = (await db.q('SELECT amount, earned_at FROM member_bonuses WHERE payout_id = $1 ORDER BY earned_at', [p.id])).rows;
  let bank = null;
  if (p.kind === 'amb') { const a = (await db.q('SELECT bank_holder, bank_name, iban_enc FROM ambassadors WHERE id = $1', [p.payee_id])).rows[0]; if (a && a.iban_enc) bank = { holder: a.bank_holder, bank: a.bank_name, iban: U.decrypt(a.iban_enc) }; }
  res.json({ lines: [...refs.map((r) => ({ type: p.kind === 'amb' ? 'Referral reward' : 'Direct referral', name: r.tenant_name, jobNo: r.job_no, at: ms(r.booked_at), amount: r.reward_amount })),
    ...bon.map((b) => ({ type: 'Network bonus', name: '', at: ms(b.earned_at), amount: b.amount }))], bank });
}));
app.post('/api/ops/payouts/:id/close', auth('ops'), h(async (req, res) => res.json({ ok: true, ...(await markPayout(Number(req.params.id), req.user.name)) })));
app.post('/api/ops/payouts/close-all', auth('ops'), h(async (req, res) => {
  const kind = req.body.kind === 'member' ? 'member' : 'amb';
  const ids = (await db.q("SELECT id FROM payouts WHERE kind = $1 AND status = 'open' ORDER BY id", [kind])).rows.map((r) => r.id);
  let done = 0, total = 0; const skipped = [];
  for (const id of ids) { try { const o = await markPayout(id, req.user.name); done++; total += o.amount; } catch (e) { skipped.push(e.message); } }
  res.json({ ok: true, done, total, skipped });
}));
const csvOut = (res, name, rows) => {
  const csv = rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${name}-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send('﻿' + csv);
};
app.get('/api/ops/payouts/export/work-orders.csv', auth('ops'), h(async (req, res) => {
  const all = req.query.all === '1';
  const ps = (await db.q(`SELECT p.*, a.phone, a.bank_holder, a.bank_name, a.iban_enc FROM payouts p LEFT JOIN ambassadors a ON a.id = p.payee_id
    WHERE p.kind = 'amb' ${all ? '' : "AND p.status = 'open'"} ORDER BY p.period, p.id`)).rows;
  const rows = [['Work order', 'Month', 'Ambassador', 'Phone', 'Account holder', 'Bank', 'IBAN', 'Booked jobs', 'Amount (AED)', 'Status']];
  for (const p of ps) rows.push([p.wo_number || '', p.period, p.payee_name, p.phone ? '+' + p.phone : '', p.bank_holder || '', p.bank_name || '', p.iban_enc ? U.decrypt(p.iban_enc) : 'MISSING', p.count, p.amount, p.status]);
  await db.logEvent('export', { by: req.user.name, what: 'work orders', rows: rows.length - 1 });
  csvOut(res, 'movers-work-orders', rows);
}));
app.get('/api/ops/payouts/export/salary.csv', auth('ops'), h(async (req, res) => {
  const all = req.query.all === '1';
  const ps = (await db.q(`SELECT p.*, m.phone, m.team FROM payouts p LEFT JOIN members m ON m.id = p.payee_id
    WHERE p.kind = 'member' ${all ? '' : "AND p.status = 'open'"} ORDER BY p.period, p.id`)).rows;
  const rows = [['Month', 'Team member', 'Phone', 'Team', 'Network bonuses', 'Bonus amount (AED)', 'Direct referrals booked', 'Direct referral amount (AED)', 'Add to salary (AED)', 'Status']];
  for (const p of ps) { const d = p.detail || {}; rows.push([p.period, p.payee_name, p.phone ? '+' + p.phone : '', p.team || '', d.bonuses || 0, d.bonusAmt || 0, d.direct || 0, d.directAmt || 0, p.amount, p.status === 'added' ? 'Added to salary' : 'To add']); }
  await db.logEvent('export', { by: req.user.name, what: 'salary bonuses', rows: rows.length - 1 });
  csvOut(res, 'movers-salary-bonuses', rows);
}));

/* people */
app.post('/api/ops/people/:kind/:id/reset-pin', auth('ops'), h(async (req, res) => {
  const table = { member: 'members', amb: 'ambassadors' }[req.params.kind];
  if (!table) throw bad('kind');
  const pin = U.randomPin();
  const r = await db.q(`UPDATE ${table} SET pin_hash = $2, pin_changed_at = now(), failed_logins = 0, locked_until = NULL WHERE id = $1 RETURNING name, phone`, [Number(req.params.id), await bcrypt.hash(pin, 10)]);
  if (!r.rowCount) throw new AppError(404, 'notFound');
  await db.logEvent('pin_reset', { name: r.rows[0].name, by: req.user.name });
  res.json({ ok: true, pin, phone: r.rows[0].phone });
}));
app.post('/api/ops/people/:kind/:id/active', auth('ops'), h(async (req, res) => {
  const table = { member: 'members', amb: 'ambassadors' }[req.params.kind];
  if (!table) throw bad('kind');
  await db.q(`UPDATE ${table} SET active = $2 WHERE id = $1`, [Number(req.params.id), req.body.active === true]);
  res.json({ ok: true });
}));
// Delete: past referrals and paid payouts stay (with the person's name kept); open payouts for them are cancelled.
async function deleteAmbassadorTx(c, id) {
  const a = (await c.query('SELECT * FROM ambassadors WHERE id = $1 FOR UPDATE', [id])).rows[0];
  if (!a) return null;
  await c.query("DELETE FROM payouts WHERE kind = 'amb' AND payee_id = $1 AND status = 'open'", [id]);
  await c.query('DELETE FROM ambassadors WHERE id = $1', [id]);
  return a;
}
app.post('/api/ops/people/amb/:id/delete', auth('ops'), h(async (req, res) => {
  const a = await db.tx(async (c) => deleteAmbassadorTx(c, Number(req.params.id)));
  if (!a) throw new AppError(404, 'notFound');
  await db.logEvent('deleted', { kind: 'ambassador', name: a.name, by: req.user.name });
  res.json({ ok: true });
}));
app.post('/api/ops/people/member/:id/delete', auth('ops'), h(async (req, res) => {
  const id = Number(req.params.id); const moveTo = req.body.moveTo ? Number(req.body.moveTo) : null;
  if (moveTo === id) throw bad('same', 'Pick another team member.');
  const out = await db.tx(async (c) => {
    const m = (await c.query('SELECT * FROM members WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!m) throw new AppError(404, 'notFound');
    const ambIds = (await c.query('SELECT id FROM ambassadors WHERE member_id = $1', [id])).rows.map((r) => r.id);
    if (moveTo) {
      const t = (await c.query('SELECT name FROM members WHERE id = $1', [moveTo])).rows[0];
      if (!t) throw bad('moveTo', 'That team member no longer exists.');
      await c.query('UPDATE ambassadors SET member_id = $2 WHERE member_id = $1', [id, moveTo]);
      await c.query("UPDATE referrals SET member_id = $2, member_name = $3 WHERE ambassador_id = ANY($1) AND status = 'new'", [ambIds, moveTo, t.name]);
    } else {
      for (const aid of ambIds) await deleteAmbassadorTx(c, aid);
    }
    await c.query("DELETE FROM payouts WHERE kind = 'member' AND payee_id = $1 AND status = 'open'", [id]);
    await c.query('DELETE FROM members WHERE id = $1', [id]);
    return { name: m.name, ambassadors: ambIds.length };
  });
  await db.logEvent('deleted', { kind: 'team member', name: out.name, by: req.user.name });
  res.json({ ok: true, ...out });
}));

/* settings and staff */
app.post('/api/ops/config', auth('ops'), adminOnly, h(async (req, res) => {
  const b = req.body || {}; const int = (v, min, max, d) => { const n = parseInt(v, 10); return Number.isNaN(n) ? d : Math.max(min, Math.min(max, n)); };
  const cur = await db.getConfig();
  const next = {
    reward: int(b.reward, 0, 100000, cur.reward), directReward: int(b.directReward, 0, 100000, cur.directReward),
    bonus: int(b.bonus, 0, 100000, cur.bonus), per: int(b.per, 1, 100, cur.per),
    dupeDays: int(b.dupeDays, 1, 3650, cur.dupeDays), sla: str(b.sla, 80) || cur.sla,
    autoPayout: b.autoPayout !== false, strictIban: b.strictIban === true,
    rules: Object.fromEntries(['dupe', 'self', 'consent'].map((k) => [k, !!(b.rules || {})[k]])),
    notify: { tenant: !!(b.notify || {}).tenant }
  };
  await db.setConfig(next);
  await db.logEvent('config', { by: req.user.name });
  res.json({ ok: true, config: next });
}));
app.post('/api/ops/staff', auth('ops'), adminOnly, h(async (req, res) => {
  const email = str(req.body.email, 120).toLowerCase(); const name = str(req.body.name, 80); const password = String(req.body.password || '');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('email', 'Enter a valid email.');
  if (name.length < 2) throw bad('name', 'Enter a name.');
  if (password.length < 10) throw bad('password', 'Use at least 10 characters for the password.');
  try { await db.q('INSERT INTO ops_users (email, name, password_hash, role) VALUES ($1,$2,$3,$4)', [email, name, await bcrypt.hash(password, 10), req.body.role === 'admin' ? 'admin' : 'staff']); }
  catch (e) { if (e.code === '23505') throw bad('taken', 'That email already has an account.'); throw e; }
  res.json({ ok: true });
}));
app.post('/api/ops/staff/:id/active', auth('ops'), adminOnly, h(async (req, res) => {
  if (Number(req.params.id) === req.user.id) throw bad('self', 'You cannot deactivate yourself.');
  await db.q('UPDATE ops_users SET active = $2 WHERE id = $1', [Number(req.params.id), req.body.active === true]);
  res.json({ ok: true });
}));
app.post('/api/ops/password', auth('ops'), h(async (req, res) => {
  const next = String(req.body.next || '');
  if (!(await bcrypt.compare(String(req.body.current || ''), req.user.password_hash))) throw bad('badLogin', 'Your current password is wrong.');
  if (next.length < 10) throw bad('password', 'Use at least 10 characters.');
  await db.q('UPDATE ops_users SET password_hash = $2, pw_changed_at = now() WHERE id = $1', [req.user.id, await bcrypt.hash(next, 10)]);
  setSession(res, 'ops', req.user.id);
  res.json({ ok: true });
}));

/* ================= pages ================= */
const pub = path.join(__dirname, '..', 'public');
const vendor = (file) => (req, res) => res.sendFile(file, { maxAge: 0, headers: { 'Cache-Control': 'no-cache' } });
app.get('/vendor/qrcode.js', vendor(require.resolve('qrcode-generator/qrcode.js')));
app.get('/vendor/phone.js', vendor(path.join(path.dirname(require.resolve('libphonenumber-js/package.json')), 'bundle', 'libphonenumber-mobile.js')));
// Browsers check for a newer version on every load (cheap thanks to ETags), so a new deploy shows up straight away.
app.use(express.static(pub, { index: false, maxAge: 0, setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache') }));
app.get(['/', '/team', '/amb', '/ops', '/ops/*', '/j/:code', '/t/:token'], (req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.sendFile(path.join(pub, 'index.html')); });
app.use('/api', (req, res) => res.status(404).json({ error: 'notFound' }));

app.use((err, req, res, next) => {
  if (err instanceof AppError) return res.status(err.status).json({ error: err.code, message: err.message !== err.code ? err.message : undefined });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'badJson' });
  console.error(err);
  res.status(500).json({ error: 'server', message: 'Something went wrong. Try again.' });
});

(async () => {
  await db.migrate();
  const n = (await db.q('SELECT count(*)::int AS n FROM ops_users')).rows[0].n;
  if (!n) {
    const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase(); const pw = process.env.ADMIN_PASSWORD || '';
    if (email && pw.length >= 10) {
      await db.q("INSERT INTO ops_users (email, name, password_hash, role) VALUES ($1, $2, $3, 'admin')", [email, process.env.ADMIN_NAME || 'Admin', await bcrypt.hash(pw, 10)]);
      console.log('Created first ops admin:', email);
    } else {
      console.warn('No ops users yet. Set ADMIN_EMAIL and ADMIN_PASSWORD (10+ characters) and restart to create the first admin.');
    }
  }
  // Payouts are created on the 1st of each month (Dubai time). Checked at start-up and every 30 minutes.
  const tick = () => autoPayoutCheck().catch((e) => console.warn('auto payout failed:', e.message));
  tick(); setInterval(tick, 30 * 60 * 1000);
  setInterval(() => retryFailedSends().catch((e) => console.warn('WhatsApp retry failed:', e.message)), 5 * 60 * 1000);
  app.listen(PORT, () => console.log(`movers.ae referrals listening on ${PORT} (${APP_URL}); respond.io ${rio.configured() ? 'connected' : 'not configured'}`));
})().catch((e) => { console.error('Startup failed:', e); process.exit(1); });

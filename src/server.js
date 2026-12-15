const path = require('path');
const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('./db');
const rio = require('./respondio');
const { TEMPLATES } = require('./templates');
const STATUS_LABELS = require('./status-labels.json');
const U = require('./util');

const PORT = Number(process.env.PORT) || 3000;
const PROD = process.env.NODE_ENV === 'production';
const APP_URL = (process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const WEBHOOK_TOKEN = process.env.WEBHOOK_TOKEN || '';
const AMB_LANGS = (process.env.AMB_TEMPLATE_LANGS || 'en').split(',').map((s) => s.trim());
const STATUSES = ['new', 'called', 'booked', 'done', 'paid', 'lost'];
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
const templateLang = (lang) => (lang && AMB_LANGS.includes(lang) ? lang : 'en');
const statusLabel = (lang, s) => ((STATUS_LABELS[templateLang(lang)] || STATUS_LABELS.en)[s === 'new' ? 'sent' : s]) || s;
const histEntry = (s, by, note) => ({ s, at: Date.now(), by, ...(note ? { note } : {}) });

/* ---------------- WhatsApp notifications (fire and forget) ---------------- */
function later(label, fn) {
  setImmediate(() => fn().catch((e) => { console.warn(label, 'failed:', e.message); db.logEvent('wa_error', { label, error: e.message.slice(0, 300) }); }));
}
async function sendTenantReferral(refId) {
  const cfg = await db.getConfig();
  const r = (await db.q('SELECT r.*, a.name AS amb_name FROM referrals r JOIN ambassadors a ON a.id = r.ambassador_id WHERE r.id = $1', [refId])).rows[0];
  if (!r) return;
  if (!rio.configured() || !cfg.notify.tenant) {
    await db.q("UPDATE referrals SET wa_status = $2 WHERE id = $1", [refId, rio.configured() ? 'off' : 'manual']);
    return;
  }
  try {
    await rio.upsertContact(r.tenant_phone, r.tenant_name);
    const out = await rio.sendTemplate(r.tenant_phone, 'tenant_referral', 'en', [U.firstName(r.tenant_name), r.amb_name]);
    await db.q("UPDATE referrals SET wa_status = 'sent', wa_error = NULL, wa_message_id = $2 WHERE id = $1", [refId, out && out.messageId ? String(out.messageId) : null]);
    rio.addTags(r.tenant_phone, ['movers-referral']);
  } catch (e) {
    await db.q("UPDATE referrals SET wa_status = 'failed', wa_error = $2 WHERE id = $1", [refId, e.message.slice(0, 500)]);
    throw e;
  }
}
function notifyAmbassador(refId, status) {
  if (!['called', 'booked', 'done'].includes(status)) return;
  later('ambassador_update', async () => {
    const cfg = await db.getConfig();
    if (!rio.configured() || !cfg.notify.ambassador) return;
    const r = (await db.q('SELECT r.tenant_name, a.name, a.phone, a.lang FROM referrals r JOIN ambassadors a ON a.id = r.ambassador_id WHERE r.id = $1', [refId])).rows[0];
    if (!r) return;
    await rio.upsertContact(r.phone, r.name);
    await rio.sendTemplate(r.phone, 'ambassador_update', templateLang(r.lang), [U.firstName(r.name), U.firstName(r.tenant_name), statusLabel(r.lang, status)]);
  });
}
function notifyRewardPaid(ambId, amount, count) {
  later('reward_paid', async () => {
    const cfg = await db.getConfig();
    if (!rio.configured() || !cfg.notify.ambassador) return;
    const a = (await db.q('SELECT * FROM ambassadors WHERE id = $1', [ambId])).rows[0];
    await rio.upsertContact(a.phone, a.name);
    await rio.sendTemplate(a.phone, 'reward_paid', templateLang(a.lang), [U.firstName(a.name), String(amount), a.iban_last4 || '----', String(count)]);
  });
}
function notifyNetworkJoined(memberId, ambName) {
  later('network_joined', async () => {
    const cfg = await db.getConfig();
    if (!rio.configured() || !cfg.notify.member) return;
    const m = (await db.q('SELECT m.*, (SELECT count(*) FROM ambassadors WHERE member_id = m.id)::int AS n FROM members m WHERE id = $1', [memberId])).rows[0];
    await rio.upsertContact(m.phone, m.name);
    await rio.sendTemplate(m.phone, 'network_joined', 'en', [U.firstName(m.name), ambName, String(m.n)]);
  });
}
function notifyBonusPaid(memberId, amount) {
  later('bonus_paid', async () => {
    const cfg = await db.getConfig();
    if (!rio.configured() || !cfg.notify.member) return;
    const m = (await db.q('SELECT * FROM members WHERE id = $1', [memberId])).rows[0];
    await rio.upsertContact(m.phone, m.name);
    await rio.sendTemplate(m.phone, 'bonus_paid', 'en', [U.firstName(m.name), String(amount), String(m.jobs_counted)]);
  });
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
      if (['new', 'called'].includes(r.status)) { status = 'lost'; history.unshift(histEntry('lost', 'system', 'Closed: tenant opted out')); }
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

/* ================= public ================= */
// /api/ping never touches the database, so an uptime pinger keeps the web service awake
// without keeping a scale-to-zero database (like Neon's free plan) awake too.
app.get('/api/ping', (req, res) => res.json({ ok: true }));
app.get('/api/health', h(async (req, res) => { await db.q('SELECT 1'); res.json({ ok: true }); }));

app.get('/api/invite/:code', h(async (req, res) => {
  const m = (await db.q('SELECT name, active FROM members WHERE code = $1', [str(req.params.code, 40).toLowerCase()])).rows[0];
  res.json(m && m.active ? { valid: true, memberName: m.name } : { valid: false });
}));

app.get('/api/t/:token', h(async (req, res) => {
  const r = (await db.q('SELECT r.tenant_name, r.reply, a.name AS amb_name, a.role AS amb_role FROM referrals r JOIN ambassadors a ON a.id = r.ambassador_id WHERE r.token = $1', [str(req.params.token, 60)])).rows[0];
  if (!r) throw new AppError(404, 'notFound');
  const cfg = await db.getConfig();
  res.json({ firstName: U.firstName(r.tenant_name), ambName: r.amb_name, ambRole: r.amb_role, reply: r.reply, sla: cfg.sla });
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

/* respond.io webhook: Settings > Integrations > Webhooks, event "New Incoming Message". */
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
      const ref = (await db.q("SELECT * FROM referrals WHERE tenant_phone = $1 AND status IN ('new','called','booked') AND created_at > now() - interval '30 days' ORDER BY created_at DESC LIMIT 1", [phone])).rows[0];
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
  if (!phone) throw bad('badPhone', 'Enter a UAE mobile number, for example 50 123 4567.');
  if (!/^\d{4}$/.test(pin)) throw bad('pin', 'Your PIN needs 4 digits.');
  const base = U.firstName(name).toLowerCase().replace(/[^a-z]/g, '').slice(0, 6) || 'team';
  const hash = await bcrypt.hash(pin, 10);
  for (let i = 0; i < 8; i++) {
    const code = base + U.randomPin();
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
  const ambs = (await db.q(`SELECT a.id, a.name, a.role, a.lang, a.active, a.created_at,
      count(r.id)::int AS refs, count(r.id) FILTER (WHERE r.status IN ('done','paid'))::int AS jobs
    FROM ambassadors a LEFT JOIN referrals r ON r.ambassador_id = a.id WHERE a.member_id = $1 GROUP BY a.id ORDER BY a.created_at DESC`, [m.id])).rows;
  const refs = (await db.q('SELECT count(*)::int AS n FROM referrals WHERE member_id = $1', [m.id])).rows[0].n;
  const b = (await db.q('SELECT count(*)::int AS earned, coalesce(sum(amount) FILTER (WHERE payout_id IS NULL),0)::int AS due FROM member_bonuses WHERE member_id = $1', [m.id])).rows[0];
  const pays = (await db.q("SELECT amount, count, created_at FROM payouts WHERE kind = 'member' AND payee_id = $1 ORDER BY created_at DESC", [m.id])).rows;
  res.json({
    member: { name: m.name, phone: m.phone, team: m.team, code: m.code, createdAt: ms(m.created_at) },
    config: { bonus: cfg.bonus, per: cfg.per },
    stats: { refs, jobs: m.jobs_counted, progress: m.jobs_counted % Math.max(1, cfg.per), bonusesEarned: b.earned, dueAmt: b.due, paidAmt: pays.reduce((n, p) => n + p.amount, 0) },
    ambassadors: ambs.map((a) => ({ name: a.name, role: a.role, lang: a.lang, active: a.active, createdAt: ms(a.created_at), refs: a.refs, jobs: a.jobs })),
    payouts: pays.map((p) => ({ amount: p.amount, count: p.count, paidAt: ms(p.created_at) }))
  });
}));

/* ================= ambassadors ================= */
app.post('/api/amb/register', h(async (req, res) => {
  const m = (await db.q('SELECT * FROM members WHERE code = $1 AND active', [str(req.body.code, 40).toLowerCase()])).rows[0];
  if (!m) throw bad('badInvite');
  const name = str(req.body.name, 80); const phone = U.normPhone(req.body.phone); const pin = String(req.body.pin || '');
  const role = Math.max(0, Math.min(5, Number(req.body.role) || 0));
  const lang = ['en', 'ar', 'hi', 'ur', 'bn', 'ml', 'tl', 'ne'].includes(req.body.lang) ? req.body.lang : 'en';
  if (name.length < 2) throw bad('name');
  if (!phone) throw bad('badPhone');
  if (!/^\d{4}$/.test(pin)) throw bad('pin');
  let id;
  try {
    id = (await db.q('INSERT INTO ambassadors (member_id, name, phone, role, lang, pin_hash) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [m.id, name, phone, role, lang, await bcrypt.hash(pin, 10)])).rows[0].id;
  } catch (e) { if (e.code === '23505') throw bad('taken'); throw e; }
  await db.logEvent('amb_joined', { name, member: m.name });
  notifyNetworkJoined(m.id, name);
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
  const m = (await db.q('SELECT name, code FROM members WHERE id = $1', [a.member_id])).rows[0];
  const refs = (await db.q('SELECT id, tenant_name, status, created_at, reward_amount, payout_id FROM referrals WHERE ambassador_id = $1 ORDER BY created_at DESC LIMIT 200', [a.id])).rows;
  const paid = (await db.q("SELECT coalesce(sum(amount),0)::int AS n FROM payouts WHERE kind = 'amb' AND payee_id = $1", [a.id])).rows[0].n;
  const waiting = refs.filter((r) => r.status === 'done' && !r.payout_id).reduce((n, r) => n + (r.reward_amount ?? cfg.reward), 0);
  res.json({
    amb: { name: a.name, phone: a.phone, role: a.role, lang: a.lang, bankOnFile: !!a.iban_enc, bankName: a.bank_name, ibanLast4: a.iban_last4, bankHolder: a.bank_holder, memberName: m.name, memberCode: m.code },
    config: { reward: cfg.reward, consent: cfg.rules.consent, previewTemplate: TEMPLATES.tenant_referral.languages.en.body, autoSend: rio.configured() && cfg.notify.tenant },
    stats: { paid, waiting, earned: paid + waiting },
    referrals: refs.map((r) => ({ id: r.id, tenantName: r.tenant_name, status: r.status, createdAt: ms(r.created_at) }))
  });
}));
app.post('/api/amb/lang', auth('amb'), h(async (req, res) => {
  const lang = ['en', 'ar', 'hi', 'ur', 'bn', 'ml', 'tl', 'ne'].includes(req.body.lang) ? req.body.lang : 'en';
  await db.q('UPDATE ambassadors SET lang = $2 WHERE id = $1', [req.user.id, lang]);
  res.json({ ok: true });
}));

async function tenantProblem(a, phone, cfg) {
  if (!phone) return 'badPhone';
  if ((await db.q('SELECT 1 FROM optouts WHERE phone = $1', [phone])).rowCount) return 'optout';
  if (cfg.rules.self) {
    const mp = (await db.q('SELECT phone FROM members WHERE id = $1', [a.member_id])).rows[0];
    if (phone === a.phone || (mp && phone === mp.phone)) return 'self';
  }
  if (cfg.rules.dupe && (await db.q(`SELECT 1 FROM referrals WHERE tenant_phone = $1 AND created_at > now() - ($2 || ' days')::interval`, [phone, String(cfg.dupeDays)])).rowCount) return 'dupe';
  return null;
}
app.post('/api/amb/check-tenant', auth('amb'), h(async (req, res) => {
  const cfg = await db.getConfig();
  const problem = await tenantProblem(req.user, U.normPhone(req.body.phone), cfg);
  res.json({ ok: !problem, reason: problem });
}));
app.post('/api/amb/referrals', auth('amb'), h(async (req, res) => {
  const a = req.user; const cfg = await db.getConfig();
  const tenantName = str(req.body.tenantName, 80); const phone = U.normPhone(req.body.tenantPhone);
  if (tenantName.length < 2) throw bad('name');
  const problem = await tenantProblem(a, phone, cfg);
  if (problem) throw bad(problem);
  if (cfg.rules.consent && req.body.consent !== true) throw bad('consent');
  const m = (await db.q('SELECT active FROM members WHERE id = $1', [a.member_id])).rows[0];
  if (!m || !m.active) throw bad('paused');
  const token = U.randomToken(12);
  const r = (await db.q(`INSERT INTO referrals (token, ambassador_id, member_id, tenant_name, tenant_phone, consent_at, wa_status, history)
    VALUES ($1,$2,$3,$4,$5,$6,'queued',$7) RETURNING id`, [token, a.id, a.member_id, tenantName, phone, cfg.rules.consent ? new Date() : null, JSON.stringify([histEntry('new', 'ambassador')])])).rows[0];
  await db.logEvent('referral', { ref: r.id, tenant: tenantName, amb: a.name });
  later('tenant_referral', () => sendTenantReferral(r.id));
  const auto = rio.configured() && cfg.notify.tenant;
  res.json({ ok: true, id: r.id, autoSend: auto, manualText: auto ? null : fillTemplate('tenant_referral', [U.firstName(tenantName), a.name]) + `\n\n${APP_URL}/t/${token}`, tenantPhone: phone });
}));
app.post('/api/amb/bank', auth('amb'), h(async (req, res) => {
  const holder = str(req.body.holder, 80); const bankName = str(req.body.bankName, 60);
  const iban = String(req.body.iban || '').replace(/\s/g, '').toUpperCase();
  if (holder.length < 2) throw bad('holder');
  if (!U.ibanValid(iban)) throw bad('iban', 'This IBAN is not valid. Check the numbers.');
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

const payableSql = (trigger, a = '') => `${a}status = 'done' AND ${a}payout_id IS NULL ${trigger === 'paid' ? `AND ${a}client_paid` : ''}`;
const kycOk = (a, cfg) => !cfg.rules.kyc || (a.bank_holder && a.bank_holder.trim().toLowerCase() === a.name.trim().toLowerCase());

app.get('/api/ops/state', auth('ops'), h(async (req, res) => {
  const cfg = await db.getConfig();
  const [refs, members, ambs, payouts, staff, events, bonuses] = await Promise.all([
    db.q('SELECT * FROM referrals ORDER BY created_at DESC LIMIT 2000'),
    db.q('SELECT * FROM members ORDER BY created_at DESC'),
    db.q('SELECT * FROM ambassadors ORDER BY created_at DESC'),
    db.q('SELECT * FROM payouts ORDER BY created_at DESC LIMIT 500'),
    db.q('SELECT id, name, email, role, active, created_at FROM ops_users ORDER BY created_at'),
    db.q('SELECT kind, detail, created_at FROM events ORDER BY created_at DESC LIMIT 40'),
    db.q('SELECT member_id, count(*)::int AS earned, count(*) FILTER (WHERE payout_id IS NULL)::int AS due_n, coalesce(sum(amount) FILTER (WHERE payout_id IS NULL),0)::int AS due FROM member_bonuses GROUP BY member_id')
  ]);
  const R = refs.rows; const bonusBy = Object.fromEntries(bonuses.rows.map((b) => [b.member_id, b]));
  const isPayable = (r) => r.status === 'done' && !r.payout_id && (cfg.trigger === 'done' || r.client_paid);
  const ambOut = ambs.rows.map((a) => {
    const mine = R.filter((r) => r.ambassador_id === a.id); const pay = mine.filter(isPayable);
    return { id: a.id, name: a.name, phone: a.phone, role: a.role, lang: a.lang, memberId: a.member_id, active: a.active, createdAt: ms(a.created_at),
      bankOnFile: !!a.iban_enc, bankName: a.bank_name, ibanLast4: a.iban_last4, kycOk: kycOk(a, cfg),
      refs: mine.length, jobs: mine.filter((r) => ['done', 'paid'].includes(r.status)).length,
      payableCount: pay.length, payableAmount: pay.reduce((n, r) => n + (r.reward_amount ?? cfg.reward), 0) };
  });
  res.json({
    me: { id: req.user.id, name: req.user.name, email: req.user.email, role: req.user.role },
    config: cfg, appUrl: APP_URL,
    respondio: { configured: rio.configured(), webhook: Boolean(WEBHOOK_TOKEN) },
    templates: Object.fromEntries(Object.entries(TEMPLATES).map(([k, t]) => [k, t.name])),
    tenantTemplate: TEMPLATES.tenant_referral.languages.en.body,
    referrals: R.map((r) => ({ id: r.id, token: r.token, tenantName: r.tenant_name, tenantPhone: r.tenant_phone, status: r.status, jobNo: r.job_no, clientPaid: r.client_paid,
      rewardAmount: r.reward_amount, reply: r.reply, waStatus: r.wa_status, waError: r.wa_error, notes: r.notes, history: r.history, payoutId: r.payout_id,
      ambassadorId: r.ambassador_id, memberId: r.member_id, createdAt: ms(r.created_at), updatedAt: ms(r.updated_at) })),
    members: members.rows.map((m) => { const b = bonusBy[m.id] || { earned: 0, due: 0, due_n: 0 };
      return { id: m.id, name: m.name, phone: m.phone, team: m.team, code: m.code, active: m.active, createdAt: ms(m.created_at), jobs: m.jobs_counted,
        ambassadors: ambs.rows.filter((a) => a.member_id === m.id).length, refs: R.filter((r) => r.member_id === m.id).length, bonusesEarned: b.earned, bonusesDue: b.due_n, dueAmount: b.due }; }),
    ambassadors: ambOut,
    payouts: payouts.rows.map((p) => ({ id: p.id, kind: p.kind, payeeId: p.payee_id, amount: p.amount, count: p.count, paidBy: p.paid_by, paidAt: ms(p.created_at) })),
    staff: req.user.role === 'admin' ? staff.rows.map((s) => ({ id: s.id, name: s.name, email: s.email, role: s.role, active: s.active })) : [],
    events: events.rows.map((e) => ({ kind: e.kind, detail: e.detail, at: ms(e.created_at) }))
  });
}));

app.post('/api/ops/referrals/:id/status', auth('ops'), h(async (req, res) => {
  const status = req.body.status; const id = Number(req.params.id);
  if (!STATUSES.includes(status) || status === 'paid') throw bad('badStatus', 'Reward paid is set by the payout run.');
  const cfg = await db.getConfig();
  let changed = false;
  await db.tx(async (c) => {
    const r = (await c.query('SELECT * FROM referrals WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!r) throw new AppError(404, 'notFound');
    if (r.payout_id) throw bad('locked', 'This referral has been paid and can no longer change.');
    if (r.status === status) return;
    changed = true;
    const history = [histEntry(status, req.user.name), ...r.history];
    if (status === 'done' && !r.job_counted) {
      // Lock in today's reward and count the job toward the team member's bonus exactly once.
      await c.query('UPDATE referrals SET reward_amount = coalesce(reward_amount, $2), done_at = now(), job_counted = true WHERE id = $1', [id, cfg.reward]);
      const n = (await c.query('UPDATE members SET jobs_counted = jobs_counted + 1 WHERE id = $1 RETURNING jobs_counted', [r.member_id])).rows[0].jobs_counted;
      if (n % Math.max(1, cfg.per) === 0) await c.query('INSERT INTO member_bonuses (member_id, amount) VALUES ($1, $2)', [r.member_id, cfg.bonus]);
    }
    await c.query('UPDATE referrals SET status = $2, history = $3, updated_at = now() WHERE id = $1', [id, status, JSON.stringify(history)]);
    await db.logEvent('status', { ref: id, tenant: r.tenant_name, status, by: req.user.name }, c);
  });
  if (changed) notifyAmbassador(id, status);
  res.json({ ok: true });
}));
app.post('/api/ops/referrals/:id', auth('ops'), h(async (req, res) => {
  const id = Number(req.params.id); const sets = []; const vals = [id];
  if (req.body.jobNo !== undefined) { vals.push(str(req.body.jobNo, 40)); sets.push(`job_no = $${vals.length}`); }
  if (req.body.clientPaid !== undefined) { vals.push(req.body.clientPaid === true); sets.push(`client_paid = $${vals.length}`); }
  if (!sets.length) throw bad('nothing');
  const r = await db.q(`UPDATE referrals SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 AND payout_id IS NULL`, vals);
  if (!r.rowCount) throw bad('locked', 'This referral has been paid and can no longer change.');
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

async function payAmbassador(ambId, by) {
  const cfg = await db.getConfig();
  const out = await db.tx(async (c) => {
    const a = (await c.query('SELECT * FROM ambassadors WHERE id = $1 FOR UPDATE', [ambId])).rows[0];
    if (!a) throw new AppError(404, 'notFound');
    if (!a.iban_enc) throw bad('noBank', `${a.name} has no bank details yet.`);
    if (!kycOk(a, cfg)) throw bad('kyc', `The bank account name does not match ${a.name}.`);
    const refs = (await c.query(`SELECT * FROM referrals WHERE ambassador_id = $1 AND ${payableSql(cfg.trigger)} FOR UPDATE`, [ambId])).rows;
    if (!refs.length) return null;
    const amount = refs.reduce((n, r) => n + (r.reward_amount ?? cfg.reward), 0);
    const p = (await c.query("INSERT INTO payouts (kind, payee_id, amount, count, paid_by) VALUES ('amb', $1, $2, $3, $4) RETURNING id", [ambId, amount, refs.length, by])).rows[0];
    for (const r of refs) {
      await c.query("UPDATE referrals SET status = 'paid', payout_id = $2, history = $3, updated_at = now() WHERE id = $1", [r.id, p.id, JSON.stringify([histEntry('paid', by), ...r.history])]);
    }
    await db.logEvent('payout', { name: a.name, amount, kind: 'amb', by }, c);
    return { amount, count: refs.length };
  });
  if (out) notifyRewardPaid(ambId, out.amount, out.count);
  return out;
}
async function payMember(memberId, by) {
  const out = await db.tx(async (c) => {
    const m = (await c.query('SELECT * FROM members WHERE id = $1 FOR UPDATE', [memberId])).rows[0];
    if (!m) throw new AppError(404, 'notFound');
    const bs = (await c.query('SELECT * FROM member_bonuses WHERE member_id = $1 AND payout_id IS NULL FOR UPDATE', [memberId])).rows;
    if (!bs.length) return null;
    const amount = bs.reduce((n, b) => n + b.amount, 0);
    const p = (await c.query("INSERT INTO payouts (kind, payee_id, amount, count, paid_by) VALUES ('member', $1, $2, $3, $4) RETURNING id", [memberId, amount, bs.length, by])).rows[0];
    await c.query('UPDATE member_bonuses SET payout_id = $2 WHERE id = ANY($1)', [bs.map((b) => b.id), p.id]);
    await db.logEvent('payout', { name: m.name, amount, kind: 'member', by }, c);
    return { amount, count: bs.length };
  });
  if (out) notifyBonusPaid(memberId, out.amount);
  return out;
}
app.post('/api/ops/payouts/amb/:id', auth('ops'), h(async (req, res) => res.json({ ok: true, result: await payAmbassador(Number(req.params.id), req.user.name) })));
app.post('/api/ops/payouts/member/:id', auth('ops'), h(async (req, res) => res.json({ ok: true, result: await payMember(Number(req.params.id), req.user.name) })));
app.post('/api/ops/payouts/run', auth('ops'), h(async (req, res) => {
  const cfg = await db.getConfig();
  const ambIds = (await db.q(`SELECT DISTINCT ambassador_id AS id FROM referrals WHERE ${payableSql(cfg.trigger)}`)).rows.map((r) => r.id);
  const memIds = (await db.q('SELECT DISTINCT member_id AS id FROM member_bonuses WHERE payout_id IS NULL')).rows.map((r) => r.id);
  let total = 0, transfers = 0; const skipped = [];
  for (const id of ambIds) { try { const o = await payAmbassador(id, req.user.name); if (o) { total += o.amount; transfers++; } } catch (e) { skipped.push(e.message); } }
  for (const id of memIds) { const o = await payMember(id, req.user.name); if (o) { total += o.amount; transfers++; } }
  res.json({ ok: true, total, transfers, skipped });
}));
app.get('/api/ops/payouts/export.csv', auth('ops'), h(async (req, res) => {
  const cfg = await db.getConfig();
  const rows = [['Type', 'Name', 'Phone', 'Account holder', 'Bank', 'IBAN', 'Amount (AED)', 'Reference']];
  const ambs = (await db.q(`SELECT a.*, coalesce(sum(coalesce(r.reward_amount, $1)),0)::int AS amount, count(r.id)::int AS n
    FROM ambassadors a JOIN referrals r ON r.ambassador_id = a.id AND ${payableSql(cfg.trigger, 'r.')}
    GROUP BY a.id`, [cfg.reward])).rows;
  for (const a of ambs) {
    if (!a.iban_enc || !kycOk(a, cfg)) continue;
    rows.push(['Ambassador', a.name, '+' + a.phone, a.bank_holder, a.bank_name, U.decrypt(a.iban_enc) || '', a.amount, `movers.ae reward, ${a.n} job(s)`]);
  }
  const mems = (await db.q('SELECT m.name, m.phone, sum(b.amount)::int AS amount, count(*)::int AS n FROM member_bonuses b JOIN members m ON m.id = b.member_id WHERE b.payout_id IS NULL GROUP BY m.id')).rows;
  for (const m of mems) rows.push(['Team member', m.name, '+' + m.phone, '', '', 'Pay with salary', m.amount, `movers.ae bonus, ${m.n} bonus(es)`]);
  const csv = rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
  await db.logEvent('export', { by: req.user.name, rows: rows.length - 1 });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="movers-payouts-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send('\ufeff' + csv);
}));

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
app.post('/api/ops/config', auth('ops'), adminOnly, h(async (req, res) => {
  const b = req.body || {}; const int = (v, min, max, d) => { const n = parseInt(v, 10); return Number.isNaN(n) ? d : Math.max(min, Math.min(max, n)); };
  const cur = await db.getConfig();
  const next = {
    reward: int(b.reward, 0, 100000, cur.reward), bonus: int(b.bonus, 0, 100000, cur.bonus), per: int(b.per, 1, 100, cur.per),
    trigger: b.trigger === 'paid' ? 'paid' : 'done', schedule: ['monthly', 'biweekly', 'weekly'].includes(b.schedule) ? b.schedule : 'monthly',
    dupeDays: int(b.dupeDays, 1, 3650, cur.dupeDays), sla: str(b.sla, 80) || cur.sla,
    rules: Object.fromEntries(['dupe', 'self', 'consent', 'kyc'].map((k) => [k, !!(b.rules || {})[k]])),
    notify: Object.fromEntries(['tenant', 'ambassador', 'member'].map((k) => [k, !!(b.notify || {})[k]]))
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
app.get('/vendor/qrcode.js', (req, res) => res.sendFile(require.resolve('qrcode-generator/qrcode.js')));
app.use(express.static(pub, { index: false, maxAge: PROD ? '1h' : 0 }));
app.get(['/', '/team', '/amb', '/ops', '/ops/*', '/j/:code', '/t/:token'], (req, res) => res.sendFile(path.join(pub, 'index.html')));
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
  app.listen(PORT, () => console.log(`movers.ae referrals listening on ${PORT} (${APP_URL}); respond.io ${rio.configured() ? 'connected' : 'not configured'}`));
})().catch((e) => { console.error('Startup failed:', e); process.exit(1); });

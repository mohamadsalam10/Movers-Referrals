const crypto = require('crypto');

const SESSION_SECRET = process.env.SESSION_SECRET || 'dev-only-session-secret-change-me';
const ENC_KEY = crypto.createHash('sha256').update(process.env.ENCRYPTION_KEY || 'dev-only-encryption-key-change-me').digest();

const { parsePhoneNumberFromString } = require('libphonenumber-js/mobile');

/**
 * Any country's mobile number -> international digits without "+" (e.g. "971501234567", "447911123456"),
 * or null if it is not a valid mobile number. Numbers without a country code are read as `country` (UAE by default).
 */
function normPhone(v, country = 'AE') {
  let s = String(v ?? '').trim().replace(/[^\d+]/g, '');
  if (!s) return null;
  if (s.startsWith('00')) s = '+' + s.slice(2);
  const parse = (x, c) => { try { const p = parsePhoneNumberFromString(x, c); return p && p.isValid() ? p : null; } catch (_) { return null; } };
  let p = s.startsWith('+') ? parse(s) : parse(s, country);
  if (!p && !s.startsWith('+') && s.length >= 10) p = parse('+' + s); // digits that already include a country code
  return p ? p.number.slice(1) : null;
}
const e164 = (p) => '+' + p;
const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || '';

/** UAE IBAN: AE + 2 check digits + 19 digits, validated with the ISO 13616 mod-97 check. */
function ibanValid(raw) {
  const s = String(raw || '').replace(/\s/g, '').toUpperCase();
  if (!/^AE\d{21}$/.test(s)) return false;
  const r = s.slice(4) + s.slice(0, 4);
  const num = r.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let m = 0;
  for (const ch of num) m = (m * 10 + Number(ch)) % 97;
  return m === 1;
}

function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', ENC_KEY, iv);
  const data = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return [iv.toString('base64'), c.getAuthTag().toString('base64'), data.toString('base64')].join(':');
}
function decrypt(blob) {
  if (!blob) return null;
  try {
    const [iv, tag, data] = blob.split(':').map((x) => Buffer.from(x, 'base64'));
    const d = crypto.createDecipheriv('aes-256-gcm', ENC_KEY, iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(data), d.final()]).toString('utf8');
  } catch (_) { return null; }
}

const b64url = (buf) => Buffer.from(buf).toString('base64url');
function sign(payload) {
  const body = b64url(JSON.stringify(payload));
  const mac = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return body + '.' + mac;
}
function verify(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [body, mac] = token.split('.');
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  const a = Buffer.from(mac); const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!p.exp || p.exp < Date.now()) return null;
    return p;
  } catch (_) { return null; }
}
function safeEqual(a, b) {
  const x = Buffer.from(String(a || '')); const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function parseCookies(header) {
  const out = {};
  String(header || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}
const randomToken = (bytes = 16) => crypto.randomBytes(bytes).toString('base64url');
const randomPin = () => String(crypto.randomInt(1000, 10000));

/** Testing mode: any IBAN-looking value (letters and digits, 5 to 34 characters). */
function ibanLoose(raw) { return /^[A-Z0-9]{5,34}$/.test(String(raw || '').replace(/\s/g, '').toUpperCase()); }

module.exports = { ibanLoose, normPhone, e164, firstName, ibanValid, encrypt, decrypt, sign, verify, safeEqual, parseCookies, randomToken, randomPin };

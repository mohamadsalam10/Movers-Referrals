/**
 * respond.io Developer API v2 client (https://developers.respond.io).
 * Needs RESPONDIO_API_KEY (Settings > Integrations > Developer API) and RESPONDIO_CHANNEL_ID
 * (the id of your WhatsApp channel). Without them the app still works and ops sends messages by hand.
 */
const { TEMPLATES, WA_LANG } = require('./templates');

const BASE = (process.env.RESPONDIO_BASE_URL || 'https://api.respond.io/v2').replace(/\/$/, '');
const KEY = process.env.RESPONDIO_API_KEY || '';
const CHANNEL_ID = process.env.RESPONDIO_CHANNEL_ID ? Number(process.env.RESPONDIO_CHANNEL_ID) : null;

const configured = () => Boolean(KEY && CHANNEL_ID);

class RespondError extends Error {
  constructor(status, body) {
    super(`respond.io ${status}: ${typeof body === 'string' ? body : JSON.stringify(body)}`.slice(0, 500));
    this.status = status;
    this.body = body;
  }
}

// respond.io answers 449 ("queued, retry") while a contact it has just created is still being set up,
// and can briefly answer 404 for a brand-new contact. Both clear within seconds, so we wait and retry.
const WAITS = { 429: [2, 5, 10], 449: [2, 4, 8, 15, 30], 404: [2, 4, 8, 15] };
async function call(method, path, body, opts = {}, attempt = 0) {
  const res = await fetch(BASE + path, {
    method,
    headers: { Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000)
  });
  const text = await res.text();
  let data; try { data = text ? JSON.parse(text) : {}; } catch (_) { data = text; }
  const waits = res.status >= 500 ? [1, 3] : (res.status === 404 && !opts.retry404) ? null : WAITS[res.status];
  if (waits && attempt < waits.length) {
    const hinted = Number(res.headers.get('retry-after'));
    await new Promise((r) => setTimeout(r, Math.min(30, hinted > 0 ? hinted : waits[attempt]) * 1000));
    return call(method, path, body, opts, attempt + 1);
  }
  if (!res.ok) throw new RespondError(res.status, data);
  return data;
}

const ident = (phone) => 'phone:+' + phone;

/** Create the contact if it does not exist yet, or update its name. */
async function upsertContact(phone, fullName) {
  const parts = String(fullName || '').trim().split(/\s+/);
  const body = { firstName: parts[0] || 'Tenant', phone: '+' + phone };
  if (parts.length > 1) body.lastName = parts.slice(1).join(' ');
  return call('POST', `/contact/create_or_update/${ident(phone)}`, body);
}

async function addTags(phone, tags) {
  try { await call('POST', `/contact/${ident(phone)}/tag`, tags, { retry404: true }); } catch (e) { console.warn('respond.io tag failed:', e.message); }
}

/**
 * Send an approved WhatsApp template.
 * key: a key of TEMPLATES; lang: app language (en, ar, hi...); params: values for {{1}}, {{2}}...
 */
async function sendTemplate(phone, key, lang, params) {
  const t = TEMPLATES[key];
  if (!t) throw new Error('Unknown template ' + key);
  const useLang = 'en';
  const def = t.languages[useLang];
  const bodyComponent = { type: 'body', parameters: params.map((p) => ({ type: 'text', text: String(p) })) };
  // respond.io shows template messages in its inbox only when the body text is included.
  if (def && def.body) bodyComponent.text = def.body;
  const payload = {
    channelId: CHANNEL_ID,
    message: {
      type: 'whatsapp_template',
      template: { name: t.name, languageCode: WA_LANG[useLang] || 'en', components: [bodyComponent] }
    }
  };
  return call('POST', `/contact/${ident(phone)}/message`, payload, { retry404: true });
}

/** Free-form text. Only delivered inside WhatsApp's 24-hour window after the contact last wrote to you. */
async function sendText(phone, text) {
  return call('POST', `/contact/${ident(phone)}/message`, { channelId: CHANNEL_ID, message: { type: 'text', text } });
}

module.exports = { configured, upsertContact, addTags, sendTemplate, sendText, RespondError, CHANNEL_ID };

/* movers.ae referral network: team app, ambassador app, tenant page and ops console. */
'use strict';

/* ================= constants & helpers ================= */
const STATUS = { new: 'Open', booked: 'Booked', declined: 'Declined', paid: 'Reward paid' };
const STATUS_ORDER = ['new', 'booked', 'declined', 'paid'];
const TEAM_STATUS = { new: 'Message sent', booked: 'Booked', declined: 'Declined', paid: 'Paid' };
const ROLES_EN = ['Watchman', 'Security guard', 'Building manager', 'Cleaner', 'Driver', 'Other'];
const BANKS = ['Emirates NBD', 'ADCB', 'First Abu Dhabi Bank', 'Mashreq', 'Dubai Islamic Bank', 'RAKBANK', 'Emirates Islamic', 'Commercial Bank of Dubai', 'Other bank'];
const SIZES = ['Studio', '1 bedroom', '2 bedrooms', '3 bedrooms', '4+ bedrooms', 'Villa', 'Office'];
const DAY = 864e5;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const aed = (n) => 'AED\u00A0' + Math.round(Number(n) || 0).toLocaleString('en-US');
const digits = (v) => String(v ?? '').replace(/\D/g, '');
const fill = (s, m) => String(s).replace(/\{(\w)\}/g, (_, k) => (m[k] ?? ''));
const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || '';
const initials = (n) => String(n || '?').trim().split(/\s+/).map((w) => w[0] || '').join('').slice(0, 2).toUpperCase();
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
/* ---------- phone numbers: any country (libphonenumber-js, mobile metadata) ---------- */
const PL = () => window.libphonenumber || null;
/** National or international input + ISO country -> "+447911123456", or null if not a valid mobile number. */
function toE164(v, iso = 'AE') {
  let s = String(v ?? '').trim().replace(/[^\d+]/g, '');
  if (s.startsWith('00')) s = '+' + s.slice(2);
  if (!s) return null;
  const L = PL();
  if (!L) { // library failed to load: fall back to UAE-only rules
    let d = digits(s); if (d.startsWith('971')) d = d.slice(3); if (d.startsWith('0')) d = d.slice(1);
    return /^5\d{8}$/.test(d) ? '+971' + d : null;
  }
  try { const p = L.parsePhoneNumberFromString(s, s.startsWith('+') ? undefined : iso); return p && p.isValid() ? p.number : null; } catch (_) { return null; }
}
/** True when the number is wrong: too long, or invalid once the person has left the field. */
function phoneProblem(v, iso = 'AE', touched = false) {
  if (digits(v).length < 4 || toE164(v, iso)) return false;
  const L = PL();
  try { if (L && L.validatePhoneNumberLength(String(v).trim(), String(v).trim().startsWith('+') ? undefined : iso) === 'TOO_LONG') return true; } catch (_) {}
  return !!touched;
}
const parseStored = (p) => { const L = PL(); if (!L || !p) return null; try { return L.parsePhoneNumberFromString('+' + String(p).replace(/^\+/, '')) || null; } catch (_) { return null; } };
const PIN_COUNTRIES = ['AE', 'SA', 'OM', 'QA', 'BH', 'KW', 'IN', 'PK', 'BD', 'NP', 'LK', 'PH', 'EG', 'JO', 'LB', 'GB'];
const regionName = (() => { try { const dn = new Intl.DisplayNames(['en'], { type: 'region' }); return (c) => dn.of(c) || c; } catch (_) { return (c) => c; } })();
const flag = (c) => String.fromCodePoint(...[...c].map((ch) => 127397 + ch.charCodeAt(0)));
const dialCode = (c) => { const L = PL(); try { return L ? L.getCountryCallingCode(c) : (c === 'AE' ? '971' : ''); } catch (_) { return ''; } };
let COUNTRY_OPTS = null;
function countryOptions() {
  if (COUNTRY_OPTS) return COUNTRY_OPTS;
  const L = PL();
  const all = (L ? L.getCountries() : ['AE']).map((c) => ({ c, name: regionName(c), code: dialCode(c) })).filter((x) => x.code);
  const byCode = Object.fromEntries(all.map((x) => [x.c, x]));
  const pinned = PIN_COUNTRIES.map((c) => byCode[c]).filter(Boolean);
  const rest = all.filter((x) => !PIN_COUNTRIES.includes(x.c)).sort((a, b) => a.name.localeCompare(b.name));
  COUNTRY_OPTS = { pinned, rest };
  return COUNTRY_OPTS;
}
function ibanValid(raw) {
  const s = String(raw || '').replace(/\s/g, '').toUpperCase();
  if (!/^AE\d{21}$/.test(s)) return false;
  const num = (s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let m = 0; for (const ch of num) m = (m * 10 + Number(ch)) % 97;
  return m === 1;
}
const fmtPhone = (p) => { const x = parseStored(p); return x ? x.formatInternational() : (p ? '+' + String(p).replace(/^\+/, '') : ''); };
const maskPhone = (p) => { const x = parseStored(p); if (!x) return p ? '+' + String(p).replace(/^\+/, '').slice(0, 3) + ' ••• ' + String(p).slice(-4) : ''; const n = x.nationalNumber; return '+' + x.countryCallingCode + ' ' + n.slice(0, 2) + ' ••• ' + n.slice(-4); };
function relDate(ts) {
  if (!ts) return '';
  const d = new Date(ts), now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (ts >= start) return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  if (ts >= start - DAY) return 'Yesterday';
  return d.getDate() + ' ' + d.toLocaleString('en-GB', { month: 'short' }) + (d.getFullYear() !== now.getFullYear() ? ' ' + d.getFullYear() : '');
}
const fullDate = (ts) => (ts ? new Date(ts).toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const dateLong = (ts) => (ts ? new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : '');
const monthName = (p) => (p ? new Date(p + '-15T12:00:00Z').toLocaleString('en-GB', { month: 'long', year: 'numeric' }) : '');
const fmtDay = (iso) => { if (!iso) return 'Not set'; const d = new Date(iso + 'T12:00:00'); return isNaN(d) ? iso : d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' }); };
const ls = {
  get(k) { try { return JSON.parse(localStorage.getItem('mae.' + k)); } catch (_) { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem('mae.' + k) : localStorage.setItem('mae.' + k, JSON.stringify(v)); } catch (_) {} }
};

const ICONS = {
  qr: '<rect width="5" height="5" x="3" y="3" rx="1"/><rect width="5" height="5" x="16" y="3" rx="1"/><rect width="5" height="5" x="3" y="16" rx="1"/><path d="M21 16h-3a2 2 0 0 0-2 2v3"/><path d="M21 21v.01"/><path d="M12 7v3a2 2 0 0 1-2 2H7"/><path d="M3 12h.01"/><path d="M12 3h.01"/><path d="M12 16v.01"/><path d="M16 12h1"/><path d="M21 12v.01"/><path d="M12 21v-1"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5C10 3 12 8 12 8s2-5 4.5-5a2.5 2.5 0 0 1 0 5"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M20 21a8 8 0 0 0-16 0"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  chat: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  bank: '<path d="M3 22h18"/><path d="M6 18v-7"/><path d="M10 18v-7"/><path d="M14 18v-7"/><path d="M18 18v-7"/><path d="m12 2 9 5H3z"/>',
  userPlus: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6"/><path d="M22 11h-6"/>',
  send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  ok: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>',
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M8 13h8"/><path d="M8 17h5"/>',
  truck: '<path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.62l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>',
  building: '<rect width="16" height="20" x="4" y="2" rx="2"/><path d="M9 22v-4h6v4"/><path d="M8 6h.01"/><path d="M16 6h.01"/><path d="M12 6h.01"/><path d="M12 10h.01"/><path d="M12 14h.01"/><path d="M16 10h.01"/><path d="M16 14h.01"/><path d="M8 10h.01"/><path d="M8 14h.01"/>',
  chart: '<path d="M3 3v18h18"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
  ban: '<circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/>',
  external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  chev: '<path d="m6 9 6 6 6-6"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>'
};
const ic = (n, s = 20, w = 2) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n]}</svg>`;
const GLYPH = '<svg class="glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5 22 21.5H2Z" fill="currentColor" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/></svg>';
const logo = (cls = '') => `<span class="logo ${cls}" aria-label="movers.ae">${GLYPH}<span>movers<span class="dot">.</span>ae</span></span>`;
const spin = '<span class="spin" aria-hidden="true"></span>';
const statusBadge = (s, label) => `<span class="badge st-${s}">${esc(label || STATUS[s])}</span>`;

/* ================= API ================= */
async function api(path, body, method) {
  const opts = { method: method || (body === undefined ? 'GET' : 'POST'), credentials: 'same-origin', headers: { 'X-Requested-With': 'movers' } };
  if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  let res;
  try { res = await fetch('/api' + path, opts); } catch (_) { throw { code: 'network', message: 'No connection. Check your internet and try again.' }; }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw { status: res.status, code: data.error || 'server', message: data.message };
  return data;
}

/* ================= state ================= */
// undefined = not loaded yet, null = not signed in
const S = { member: undefined, amb: undefined, ops: undefined, invite: {}, tenant: {}, loadErr: null };
const ui = {
  path: location.pathname, focusNext: null, toast: null, modal: null,
  team: { screen: 'login', tab: 'share', lang: 'hi', name: '', phone: '', cc: 'AE', pin: '', team: 'moving', copied: false, busy: false, err: '',
    rName: '', rPhone: '', rcc: 'AE', rConsent: false, rLast: null, rErr: '', addAmb: false, added: null, aName: '', aPhone: '', acc: 'AE', aRole: 0, aLang: 'hi', aErr: '' },
  amb: { screen: 'home', after: 'home', lang: ls.get('amb.lang'), name: '', role: 0, phone: '', cc: 'AE', pin: '', tName: '', tPhone: '', tcc: 'AE', tProblem: null, consent: false, holder: '', bankName: BANKS[0], iban: '', busy: false, err: '', last: null, saved: false, seenLang: false, showInvite: false },
  tenant: { step: 'choose', date: '', from: '', to: '', size: SIZES[1], busy: false },
  ops: { payFilter: 'open', email: '', password: '', q: '', filter: 'all', open: null, job: '', note: '', netQ: '', draft: null, busy: false, err: '', staff: { name: '', email: '', password: '', role: 'staff' }, pw: { current: '', next: '' } }
};

async function loadMember(silent) { try { S.member = await api('/member/me'); } catch (e) { if (e.status === 401) S.member = null; else if (!silent) S.loadErr = e.message || 'Could not load.'; } render(); }
async function loadAmb(silent) { try { S.amb = await api('/amb/me'); if (!ui.amb.lang) ui.amb.lang = S.amb.amb.lang; } catch (e) { if (e.status === 401) S.amb = null; else if (!silent) S.loadErr = e.message || 'Could not load.'; } render(); }
async function loadOps(silent) { try { S.ops = await api('/ops/state'); } catch (e) { if (e.status === 401) S.ops = null; else if (!silent) S.loadErr = e.message || 'Could not load.'; } render(); }
async function loadInvite(code) { try { S.invite[code] = await api('/invite/' + encodeURIComponent(code)); } catch (_) { S.invite[code] = { valid: false }; } render(); }
async function loadTenant(token) { try { S.tenant[token] = await api('/t/' + encodeURIComponent(token)); } catch (e) { S.tenant[token] = { missing: true }; } render(); }

/* ================= router ================= */
function parts() { return ui.path.split('/').filter(Boolean); }
function route() {
  ui.path = location.pathname;
  ui.ops.open = null; ui.modal = null; ui.ops.draft = null; S.loadErr = null;
  const [a, b] = parts();
  if (a === 'team') loadMember();
  else if (a === 'amb') { ui.amb.screen = 'home'; loadAmb(); }
  else if (a === 'j') { loadAmb(); loadInvite(b); }
  else if (a === 't') { ui.tenant.step = 'choose'; loadTenant(b); }
  else if (a === 'ops') loadOps();
  window.scrollTo(0, 0);
  render();
}
function navigate(href) { if (href !== location.pathname + location.search) history.pushState(null, '', href); route(); }
window.addEventListener('popstate', route);
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="/"]');
  if (!a || a.target || e.metaKey || e.ctrlKey || e.shiftKey || a.hasAttribute('download') || a.getAttribute('href').startsWith('/api/')) return;
  e.preventDefault(); navigate(a.getAttribute('href'));
});
setInterval(() => {
  if (document.visibilityState !== 'visible' || ui.modal) return;
  const [a] = parts();
  if (a === 'ops' && S.ops) loadOps(true);
  else if (a === 'amb' && S.amb && ui.amb.screen === 'home') loadAmb(true);
  else if (a === 'team' && S.member) loadMember(true);
}, 30000);

/* ================= render runtime ================= */
const root = document.getElementById('app');
let acts = [];
const on = (fn) => { acts.push(fn); return acts.length - 1; };
let queued = false;
function render() { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; paint(); }); }
function paint() {
  const a = document.activeElement;
  let sel = null, s = null, e = null;
  if (a && root.contains(a)) {
    if (a.id) sel = '#' + CSS.escape(a.id);
    else if (a.dataset && a.dataset.k) sel = '[data-k="' + CSS.escape(a.dataset.k) + '"]';
    try { s = a.selectionStart; e = a.selectionEnd; } catch (_) {}
  }
  acts = [];
  root.innerHTML = view();
  if (sel) { const n = root.querySelector(sel); if (n) { n.focus({ preventScroll: true }); if (s != null) { try { n.setSelectionRange(s, e); } catch (_) {} } } }
  if (ui.focusNext) { const n = root.querySelector(ui.focusNext); ui.focusNext = null; if (n) n.focus({ preventScroll: true }); }
}
const fire = (attr) => (ev) => {
  const t = ev.target.closest('[' + attr + ']');
  if (!t || !root.contains(t) || t.disabled) return;
  const f = acts[+t.getAttribute(attr)];
  if (f) { if (attr === 'data-click' && t.tagName !== 'A') ev.preventDefault(); f(ev, t); }
};
root.addEventListener('click', fire('data-click'));
root.addEventListener('input', fire('data-input'));
root.addEventListener('change', fire('data-change'));
root.addEventListener('submit', (ev) => { ev.preventDefault(); const t = ev.target.closest('[data-submit]'); if (t) { const f = acts[+t.getAttribute('data-submit')]; if (f) f(ev, t); } });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && (ui.ops.open || ui.modal)) { ui.ops.open = null; ui.modal = null; render(); } });

let toastTimer = null;
function toast(msg, err) { ui.toast = { msg, err }; clearTimeout(toastTimer); toastTimer = setTimeout(() => { ui.toast = null; render(); }, 4500); render(); }
function overlays() {
  let h = '';
  if (ui.toast) h += `<div class="toast ${ui.toast.err ? 'err' : ''}" role="status">${ic(ui.toast.err ? 'alert' : 'ok')}${esc(ui.toast.msg)}</div>`;
  if (ui.modal) {
    const m = ui.modal;
    h += `<div class="scrim" data-click="${on(() => { ui.modal = null; render(); })}"></div>
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="m-title"><h2 id="m-title">${esc(m.title)}</h2>${m.body}
      <div class="row" style="justify-content:flex-end;flex-wrap:wrap">${(m.actions || [{ label: 'Done', primary: true }]).map((x) => `<button type="button" class="btn sm ${x.primary ? 'primary' : 'ghost'}" data-click="${on(async () => { ui.modal = null; render(); if (x.run) await x.run(); })}">${esc(x.label)}</button>`).join('')}</div></div>`;
  }
  return h;
}
/** Phone field with a country code picker. Reads and writes s[key] (the number) and s[ccKey] (ISO country). */
function phoneInput(id, s, key, ccKey, ph) {
  const iso = s[ccKey] || 'AE';
  const { pinned, rest } = countryOptions();
  const opt = (x) => `<option value="${x.c}" ${x.c === iso ? 'selected' : ''}>${esc(x.name)} (+${x.code})</option>`;
  const change = on((e) => { s[ccKey] = e.target.value; s.err = ''; render(); });
  const input = on((e) => { s[key] = e.target.value.replace(/[^0-9 +]/g, ''); s.err = ''; render(); });
  const left = on(() => { s[key + 'Touched'] = true; });
  return `<div class="prefix" dir="ltr"><label class="cc" title="${esc(regionName(iso))}"><span aria-hidden="true">${flag(iso)} +${esc(dialCode(iso))}</span>${ic('chev', 14)}
      <select id="${id}-cc" aria-label="Country code" data-change="${change}">${pinned.map(opt).join('')}<option disabled>──────────</option>${rest.map(opt).join('')}</select></label>
    <input id="${id}" class="inp" type="tel" inputmode="tel" autocomplete="tel-national" placeholder="${esc(ph || (iso === 'AE' ? '50 123 4567' : 'Mobile number'))}" value="${esc(s[key])}" data-input="${input}" data-change="${left}"></div>`;
}
const pinInput = (id, value, onInput, auto = 'current-password') => `<input id="${id}" class="inp pin" dir="ltr" type="password" inputmode="numeric" maxlength="4" placeholder="••••" autocomplete="${auto}" value="${esc(value)}" data-input="${on(onInput)}">`;
function qrSvg(text) {
  if (typeof window.qrcode !== 'function') return '<div class="qr" style="color:#0a0a0a;font-size:var(--xs);text-align:center;padding:16px">QR code unavailable. Share the link instead.</div>';
  const q = qrcode(0, 'M'); q.addData(text); q.make();
  const n = q.getModuleCount(); let r = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) r += `<rect x="${x}" y="${y}" width="1.02" height="1.02"/>`;
  return `<div class="qr"><svg viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" role="img" aria-label="QR code for the invite link"><g fill="#0a0a0a">${r}</g></svg></div>`;
}
/** Download the QR code as a PNG with the invite code under it, for printing or sharing. */
function downloadQr(text, code) {
  if (typeof window.qrcode !== 'function') { toast('QR code unavailable. Copy the link instead.', true); return; }
  const q = qrcode(0, 'M'); q.addData(text); q.make();
  const n = q.getModuleCount(), cell = 16, pad = cell * 4, size = n * cell + pad * 2;
  const cv = document.createElement('canvas'); cv.width = size; cv.height = size + 72;
  const x = cv.getContext('2d');
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, cv.width, cv.height);
  x.fillStyle = '#0a0a0a';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) x.fillRect(pad + c * cell, pad + r * cell, cell, cell);
  x.font = '700 36px Poppins, system-ui, sans-serif'; x.textAlign = 'center';
  x.fillText(String(code).toUpperCase(), size / 2, size + 30);
  x.font = '500 20px Poppins, system-ui, sans-serif'; x.fillStyle = '#fe5000'; x.fillText('movers.ae', size / 2, size + 60);
  cv.toBlob((b) => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `movers-invite-${code}.png`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }, 'image/png');
}
function loadingScreen() {
  return `<div class="mob"><header class="m-head">${logo()}</header><main class="m-body" aria-busy="true"><span class="sr">Loading</span>
    <div class="skel" style="height:40px;width:60%"></div><div class="skel"></div><div class="skel"></div><div class="skel" style="height:120px"></div>
    ${S.loadErr ? `<div class="alert err" role="alert">${ic('alert')}${esc(S.loadErr)}</div>` : ''}</main></div>`;
}

/* ================= top-level view ================= */
function view() {
  const [a, b] = parts();
  let body;
  if (a === 'ops') body = viewOps(b || 'overview');
  else if (a === 'team') body = viewTeam();
  else if (a === 'amb') body = viewAmb(null);
  else if (a === 'j') body = viewAmb(b);
  else if (a === 't') body = viewTenant(b);
  else body = viewHome();
  return body + overlays();
}

/* ================= landing ================= */
function viewHome() {
  const card = (href, icon, title, text, cta) => `<a class="app-card" href="${href}"><span class="ic">${ic(icon, 24)}</span><h2>${title}</h2><p>${text}</p><span class="go">${cta}</span></a>`;
  return `<header class="hero"><div class="wrap">${logo('lg rev')}
    <h1>Referral network</h1>
    <p>Moving and storage crews sign up building staff as ambassadors. Ambassadors and crews refer clients who are about to move. When the move is booked, they get paid.</p></div></header>
    <main class="wrap"><div class="apps">
      ${card('/team', 'truck', 'Team app', 'For moving and storage crews. Share your QR code, add ambassadors, refer clients and track your salary bonus.', 'Open team app')}
      ${card('/amb', 'building', 'Ambassador app', 'For watchmen and building staff, in 8 languages. Refer tenants and get paid for every booked move.', 'Open ambassador app')}
      ${card('/ops', 'chart', 'Ops console', 'For movers.ae operations. Work the referral pipeline, run payouts and manage the rules.', 'Open ops console')}
    </div>
    <section class="how" aria-label="How it works">
      <div><span class="n">1</span><h3>Crew signs up building staff</h3><p>A crew member shows their QR code to a watchman, who joins in their own language.</p></div>
      <div><span class="n">2</span><h3>Ambassador refers a tenant</h3><p>The watchman, or the crew member directly, enters a moving tenant’s number. movers.ae sends one WhatsApp message.</p></div>
      <div><span class="n">3</span><h3>Booked or declined</h3><p>The tenant replies on WhatsApp. Ops marks the referral Booked or Declined. Booked creates the payment.</p></div>
      <div><span class="n">4</span><h3>Paid on the 1st</h3><p>Each month, ambassadors get a payment work order and crews get a bonus added to their salary.</p></div>
    </section></main>`;
}

/* ================= team app ================= */
const TEAM_ERR = { badLogin: 'Wrong number or PIN.', paused: 'Your account is paused. Contact movers.ae operations.', taken: 'This number is already registered. Log in instead.', badPhone: 'Enter a valid mobile number and pick its country code.' };
const teamErr = (e) => TEAM_ERR[e.code] || e.message || 'Something went wrong. Try again.';
function viewTeam() {
  const s = ui.team;
  if (S.member === undefined) return loadingScreen();
  const head = `<header class="m-head">${logo()}<span class="m-tag">Team</span></header>`;
  const setF = (k, fn) => (e) => { s[k] = fn ? fn(e.target.value) : e.target.value; s.err = ''; render(); };
  const errBox = s.err ? `<div class="alert err" role="alert">${ic('alert')}${esc(s.err)}</div>` : '';

  if (!S.member) {
    if (s.screen === 'register') {
      const ok = s.name.trim().length > 1 && toE164(s.phone, s.cc) && /^\d{4}$/.test(s.pin);
      const submit = on(async () => {
        if (!ok || s.busy) return;
        s.busy = true; render();
        try { await api('/member/register', { name: s.name, phone: toE164(s.phone, s.cc), team: s.team, pin: s.pin }); s.pin = ''; s.tab = 'share'; await loadMember(); toast('Account created. Your invite code is ready.'); }
        catch (e) { s.err = teamErr(e); }
        s.busy = false; render();
      });
      return `<div class="mob">${head}<form class="m-body" data-submit="${submit}" novalidate>
        <button type="button" class="back" data-click="${on(() => { s.screen = 'login'; s.err = ''; render(); })}">${ic('back', 22)}Back</button>
        <h1>Register</h1><p class="sub">Takes one minute. You get your own QR code to sign up building staff.</p>
        <div class="field"><label for="tr-n">Your name</label><input id="tr-n" class="inp" autocomplete="name" placeholder="e.g. Ravi Kumar" value="${esc(s.name)}" data-input="${on(setF('name'))}"></div>
        <div class="field"><label for="tr-p">WhatsApp number</label>${phoneInput('tr-p', s, 'phone', 'cc')}${phoneProblem(s.phone, s.cc, s.phoneTouched) ? '<span class="err-text">Enter a valid mobile number for this country.</span>' : ''}</div>
        <div class="field"><span class="lbl">Your team</span><div class="chips">
          ${['moving', 'storage'].map((t) => `<button type="button" class="chip" data-k="tm-${t}" aria-pressed="${s.team === t}" data-click="${on(() => { s.team = t; render(); })}">${t === 'moving' ? 'Moving team' : 'Storage team'}</button>`).join('')}</div></div>
        <div class="field"><label for="tr-pin">Create a 4-digit PIN</label>${pinInput('tr-pin', s.pin, setF('pin', (v) => digits(v).slice(0, 4)), 'new-password')}<span class="help">You log in with your number and this PIN.</span></div>
        ${errBox}<button type="submit" class="btn primary xl" ${ok && !s.busy ? '' : 'disabled'}>${s.busy ? spin : ''}Create my account</button>
      </form></div>`;
    }
    const submit = on(async () => {
      if (s.busy) return;
      s.busy = true; render();
      try { await api('/member/login', { phone: toE164(s.phone, s.cc) || s.phone, pin: s.pin }); s.pin = ''; s.tab = 'share'; await loadMember(); }
      catch (e) { s.err = teamErr(e); }
      s.busy = false; render();
    });
    return `<div class="mob">${head}<form class="m-body" data-submit="${submit}" novalidate>
      <h1>Team login</h1><p class="sub">For moving and storage crews. Log in with your WhatsApp number and PIN.</p>
      <div class="field"><label for="tl-p">WhatsApp number</label>${phoneInput('tl-p', s, 'phone', 'cc')}</div>
      <div class="field"><label for="tl-pin">4-digit PIN</label>${pinInput('tl-pin', s.pin, setF('pin', (v) => digits(v).slice(0, 4)))}</div>
      ${errBox}<button type="submit" class="btn primary xl" ${s.busy ? 'disabled' : ''}>${s.busy ? spin : ''}Log in</button>
      <button type="button" class="btn secondary xl" data-click="${on(() => { s.screen = 'register'; s.err = ''; render(); })}">Register as a new team member</button>
      <p class="muted small" style="text-align:center">Forgot your PIN? Ask movers.ae operations to reset it.</p>
    </form></div>`;
  }

  const { member: me, stats: st, config: c } = S.member;
  const errOf = (e) => e.message || teamErr(e);
  let body = '';
  if (s.tab === 'share') {
    const lang = TEAM_LANGS.find((l) => l.id === s.lang) || TEAM_LANGS[0];
    const link = `${location.origin}/j/${me.code}?l=${lang.id}`;
    body = `<div><span class="muted small" style="font-weight:500">Hi ${esc(firstName(me.name))}</span><h1>Sign up an ambassador</h1></div>
      <div class="field"><div class="step"><span>1</span>Pick the language they speak</div>
        <div class="chips">${TEAM_LANGS.map((l) => `<button type="button" class="chip" lang="${l.id}" data-k="tl-${l.id}" aria-pressed="${l.id === s.lang}" data-click="${on(() => { s.lang = l.id; s.copied = false; render(); })}">${esc(l.native)}<small>${esc(l.en)}</small></button>`).join('')}</div></div>
      <div class="field"><div class="step"><span>2</span>Let them scan your code, or send the link</div>
        <div class="qr-box">${qrSvg(link)}<div><div class="code">${esc(me.code.toUpperCase())}</div><div class="muted xs">Your personal code. Opens in ${esc(lang.en)}</div></div></div>
        <p class="help" style="text-align:center">This QR code is only yours. Everyone who joins with it is added to your network.</p>
        <a class="btn primary xl" href="${esc('https://wa.me/?text=' + encodeURIComponent(lang.invite + ' ' + link))}" target="_blank" rel="noopener">${ic('chat', 22)}Send link on WhatsApp</a>
        <button type="button" class="btn secondary xl" data-k="copy" data-click="${on(async () => { try { await navigator.clipboard.writeText(link); s.copied = true; } catch (_) { ui.modal = { title: 'Copy this link', body: `<textarea class="inp" rows="3" readonly>${esc(link)}</textarea>` }; } render(); })}">${ic(s.copied ? 'check' : 'copy')}${s.copied ? 'Link copied' : 'Copy link'}</button>
        <button type="button" class="btn ghost xl" data-k="dl-qr" data-click="${on(() => downloadQr(link, me.code))}">${ic('download')}Download QR code to print</button></div>`;
  } else if (s.tab === 'refer') {
    if (s.rLast) {
      const r = s.rLast;
      const wa = r.manualText ? 'https://wa.me/' + r.tenantPhone + '?text=' + encodeURIComponent(r.manualText) : null;
      body = `<div style="display:flex;flex-direction:column;align-items:center;gap:20px;text-align:center;padding-top:16px">
        <span class="done-ic">${ic('check', 52, 2.5)}</span><h1>Referral sent</h1>
        <p style="font-size:var(--lg);line-height:1.5">${wa ? `Send ${esc(firstName(r.name))} the WhatsApp message now.` : `We sent ${esc(firstName(r.name))} a WhatsApp message.`} You get ${aed(c.directReward)} added to your salary when the move is booked.</p>
        <div style="width:100%;display:flex;flex-direction:column;gap:10px;margin-top:8px">
          ${wa ? `<a class="btn primary xl" href="${esc(wa)}" target="_blank" rel="noopener">${ic('chat', 22)}Send on WhatsApp</a>` : ''}
          <button type="button" class="btn ${wa ? 'secondary' : 'primary'} xl" data-click="${on(() => { s.rLast = null; s.rName = ''; s.rPhone = ''; s.rConsent = false; render(); })}">Refer another client</button></div></div>`;
    } else {
      const tp = toE164(s.rPhone, s.rcc);
      const ok = s.rName.trim().length > 1 && tp && (!c.consent || s.rConsent) && !s.busy;
      const send = on(async () => {
        if (!ok) return;
        s.busy = true; s.rErr = ''; render();
        try { const r = await api('/member/referrals', { tenantName: s.rName.trim(), tenantPhone: tp, consent: s.rConsent }); s.rLast = { ...r, name: s.rName.trim() }; window.scrollTo(0, 0); loadMember(true); }
        catch (e) { s.rErr = errOf(e); }
        s.busy = false; render();
      });
      const preview = c.previewTemplate.replace('{{1}}', firstName(s.rName) || 'Sara').replace('{{2}}', me.name);
      body = `<h1>Refer a client</h1><p class="sub">Know someone who is moving? You get <b>${aed(c.directReward)}</b> added to your salary when the move is booked.</p>
        <div class="field"><label for="rc-n">Client name</label><input id="rc-n" class="inp" autocomplete="off" value="${esc(s.rName)}" data-input="${on((e) => { s.rName = e.target.value; s.rErr = ''; render(); })}"></div>
        <div class="field"><label for="rc-p">Client WhatsApp number</label>${phoneInput('rc-p', s, 'rPhone', 'rcc', s.rcc === 'AE' ? '55 987 6543' : '')}${phoneProblem(s.rPhone, s.rcc, s.rPhoneTouched) ? '<span class="err-text">Enter a valid mobile number for this country.</span>' : ''}</div>
        <div class="wa-preview"><span class="to">The client gets this WhatsApp message</span><div class="bub"><span class="from">movers.ae</span>${esc(preview)}</div></div>
        ${c.consent ? `<label class="consent"><input id="rc-c" type="checkbox" ${s.rConsent ? 'checked' : ''} data-change="${on((e) => { s.rConsent = e.target.checked; render(); })}"><span>The client agreed that movers.ae can contact them on WhatsApp.</span></label>` : ''}
        ${s.rErr ? `<div class="alert err" role="alert">${ic('alert')}${esc(s.rErr)}</div>` : ''}
        <button type="button" class="btn primary xl" ${ok ? '' : 'disabled'} data-click="${send}">${s.busy ? spin : ic('send', 22)}Send WhatsApp message</button>
        <div class="list"><h2>My referrals</h2>${S.member.referrals.map((r) => `<div class="ref"><div class="who"><b>${esc(r.tenantName)}</b><span>${esc(relDate(r.createdAt))}${r.reward ? ', ' + aed(r.reward) : ''}</span></div>${statusBadge(r.status === 'declined' ? 'declined' : r.status, TEAM_STATUS[r.status])}</div>`).join('') || '<p class="muted small">No referrals yet.</p>'}</div>`;
    }
  } else if (s.tab === 'network') {
    if (s.added) {
      const a = s.added;
      const msg = `Hi ${firstName(a.name)}, you are now a movers.ae ambassador. Log in at ${a.loginUrl} with your WhatsApp number and PIN ${a.pin}. Refer tenants who are moving and get paid for every booked move.`;
      body = `<div style="display:flex;flex-direction:column;align-items:center;gap:16px;text-align:center;padding-top:8px">
        <span class="done-ic">${ic('check', 52, 2.5)}</span><h1>${esc(firstName(a.name))} is in your network</h1>
        <p>Send them their login details. The PIN is shown only once.</p>
        <div class="card" style="width:100%"><div class="muted small">Login PIN</div><div class="code" style="font-size:var(--x3);letter-spacing:0.3em">${esc(a.pin)}</div></div>
        <div style="width:100%;display:flex;flex-direction:column;gap:10px">
          <a class="btn primary xl" href="${esc('https://wa.me/' + a.phone + '?text=' + encodeURIComponent(msg))}" target="_blank" rel="noopener">${ic('chat', 22)}Send login details on WhatsApp</a>
          <button type="button" class="btn secondary xl" data-click="${on(() => { s.added = null; s.addAmb = true; s.aName = ''; s.aPhone = ''; render(); })}">Add another ambassador</button>
          <button type="button" class="linkbtn" data-click="${on(() => { s.added = null; s.addAmb = false; render(); })}">Done</button></div></div>`;
    } else if (s.addAmb) {
      const ap = toE164(s.aPhone, s.acc);
      const ok = s.aName.trim().length > 1 && ap && !s.busy;
      const add = on(async () => {
        if (!ok) return;
        s.busy = true; s.aErr = ''; render();
        try { const r = await api('/member/ambassadors', { name: s.aName.trim(), phone: ap, role: s.aRole, lang: s.aLang }); s.added = { ...r, name: s.aName.trim() }; window.scrollTo(0, 0); loadMember(true); }
        catch (e) { s.aErr = errOf(e); }
        s.busy = false; render();
      });
      body = `<button type="button" class="back" data-click="${on(() => { s.addAmb = false; s.aErr = ''; render(); })}">${ic('back', 22)}Back</button>
        <h1>Add an ambassador</h1><p class="sub">For building staff who can’t scan your QR code. They get a PIN to log in.</p>
        <div class="field"><label for="aa-n">Their name</label><input id="aa-n" class="inp" autocomplete="off" value="${esc(s.aName)}" data-input="${on((e) => { s.aName = e.target.value; s.aErr = ''; render(); })}"></div>
        <div class="field"><label for="aa-p">Their WhatsApp number</label>${phoneInput('aa-p', s, 'aPhone', 'acc')}${phoneProblem(s.aPhone, s.acc, s.aPhoneTouched) ? '<span class="err-text">Enter a valid mobile number for this country.</span>' : ''}</div>
        <div class="field"><span class="lbl">Their job</span><div class="chips">${ROLES_EN.map((r, i) => `<button type="button" class="chip" data-k="ar-${i}" aria-pressed="${s.aRole === i}" data-click="${on(() => { s.aRole = i; render(); })}">${esc(r)}</button>`).join('')}</div></div>
        <div class="field"><label for="aa-l">Language</label><select id="aa-l" class="inp" data-change="${on((e) => { s.aLang = e.target.value; })}">${TEAM_LANGS.map((l) => `<option value="${l.id}" ${l.id === s.aLang ? 'selected' : ''}>${esc(l.en)} (${esc(l.native)})</option>`).join('')}</select></div>
        ${s.aErr ? `<div class="alert err" role="alert">${ic('alert')}${esc(s.aErr)}</div>` : ''}
        <button type="button" class="btn primary xl" ${ok ? '' : 'disabled'} data-click="${add}">${s.busy ? spin : ic('userPlus', 22)}Add ambassador</button>`;
    } else {
      const list = S.member.ambassadors;
      body = `<h1>My network</h1>
        <div class="stats" style="grid-template-columns:repeat(3,minmax(0,1fr))">
          <div class="stat"><span class="num">${list.length}</span><span>Ambassadors</span></div>
          <div class="stat"><span class="num">${st.refs}</span><span>Their referrals</span></div>
          <div class="stat"><span class="num">${st.jobs}</span><span>Booked moves</span></div></div>
        <button type="button" class="btn primary xl" data-k="add-amb" data-click="${on(() => { s.addAmb = true; s.aErr = ''; s.aLang = s.lang; render(); })}">${ic('userPlus', 22)}Add an ambassador</button>
        <div class="list">${list.map((a) => `<div class="person"><span class="ava">${esc(initials(a.name))}</span><div class="who"><b>${esc(a.name)}</b><span>${esc(ROLES_EN[a.role] || '')}, joined ${esc(relDate(a.createdAt))}${a.active ? '' : ', paused'}</span></div><div class="end"><b>${a.jobs} booked</b>${a.refs} referred</div></div>`).join('')
          || '<div class="empty"><b>No ambassadors yet</b>Add one here, or show your QR code on the Invite tab.</div>'}</div>`;
    }
  } else if (s.tab === 'rewards') {
    const per = Math.max(1, c.per);
    body = `<h1>My rewards</h1>
      <div class="inverted"><span class="small" style="font-weight:500">Next salary bonus</span><span class="num" style="font-size:var(--x3)">${aed(st.nextSalary)}</span>
        <span style="font-weight:600">Added to your salary on ${esc(dateLong(c.nextPayout))}</span></div>
      <div class="card stack"><b>Direct referrals</b><p class="small">${aed(c.directReward)} for every booked move you refer yourself, on the Refer tab.</p></div>
      <div class="card stack"><b>Network bonus</b><p class="small">${aed(c.bonus)} for every ${per} booked moves referred by your ambassadors.</p>
        <div class="segs dark" role="img" aria-label="${st.progress} of ${per} booked moves">${Array.from({ length: per }, (_, i) => `<i class="${i < st.progress ? 'on' : ''}"></i>`).join('')}</div>
        <span class="small" style="font-weight:600">${st.progress} of ${per} booked moves. ${per - st.progress} to go.</span></div>
      <div class="stats" style="grid-template-columns:repeat(2,minmax(0,1fr))">
        <div class="stat"><span class="num">${aed(st.added)}</span><span>Added to salary so far</span></div>
        <div class="stat"><span class="num">${st.jobs}</span><span>Booked moves in your network</span></div></div>
      <div class="list"><h2>Salary bonuses</h2>${S.member.payouts.map((p) => `<div class="ref"><div class="who"><b>${aed(p.amount)}</b><span>${esc(monthName(p.period))}${p.detail && p.detail.direct ? `, ${plural(p.detail.direct, 'direct referral', 'direct referrals')}` : ''}${p.detail && p.detail.bonuses ? `, ${plural(p.detail.bonuses, 'network bonus', 'network bonuses')}` : ''}</span></div>${p.status === 'open' ? statusBadge('booked', 'To be added') : statusBadge('done', 'Added to salary')}</div>`).join('') || '<p class="muted small">Nothing yet. Bonuses are added to your salary on the 1st of each month.</p>'}</div>`;
  } else {
    body = `<h1>Profile</h1>
      <div class="card stack"><div class="row"><span class="ava o">${esc(initials(me.name))}</span><div class="who"><b>${esc(me.name)}</b><span>${me.team === 'storage' ? 'Storage team' : 'Moving team'}</span></div></div>
        <dl class="kv"><dt>WhatsApp</dt><dd dir="ltr">${esc(fmtPhone(me.phone))}</dd><dt>Invite code</dt><dd>${esc(me.code.toUpperCase())}</dd><dt>Joined</dt><dd>${esc(fullDate(me.createdAt))}</dd></dl></div>
      <button type="button" class="btn secondary xl" data-click="${on(async () => { await api('/member/logout', {}).catch(() => {}); S.member = null; s.screen = 'login'; render(); })}">Log out</button>`;
  }
  const tabs = [['share', 'Invite', 'qr'], ['refer', 'Refer', 'send'], ['network', 'Network', 'users'], ['rewards', 'Rewards', 'gift'], ['profile', 'Profile', 'user']];
  return `<div class="mob">${head}<main class="m-body">${body}</main>
    <nav class="tabbar" aria-label="Team app">${tabs.map(([id, label, icon]) => `<button type="button" data-k="tt-${id}" ${s.tab === id ? 'aria-current="page"' : ''} data-click="${on(() => { s.tab = id; window.scrollTo(0, 0); render(); })}">${ic(icon, 22)}<span>${label}</span></button>`).join('')}</nav></div>`;
}

/* ================= ambassador app ================= */
const AMB_ERR = { badLogin: 'badLogin', taken: 'taken', paused: 'paused', badPhone: 'badPhone', badInvite: 'badInvite', self: 'selfRef', dupe: 'dupe', optout: 'dupe', consent: 'consent', locked: 'badLogin' };
function viewAmb(inviteCode) {
  const s = ui.amb;
  const query = new URLSearchParams(location.search);
  const linkLang = inviteCode ? query.get('l') : null;
  if (S.amb === undefined || (inviteCode && S.invite[inviteCode] === undefined)) return loadingScreen();
  const me = S.amb ? S.amb.amb : null;
  const langId = s.lang || (me && me.lang) || linkLang || 'en';
  const L = LANGS.find((l) => l.id === langId) || LANGS[0];
  const t = tr(langId);
  const setF = (k, fn) => (e) => { s[k] = fn ? fn(e.target.value) : e.target.value; s.err = ''; render(); };
  const goS = (screen, extra) => on(() => { Object.assign(s, { screen, err: '', saved: false }, extra || {}); window.scrollTo(0, 0); render(); });
  const back = (label, target) => `<button type="button" class="back" data-click="${goS(target)}"><span class="flip" style="display:inline-flex">${ic('back', 22)}</span><span>${esc(label)}</span></button>`;
  const setLang = (id) => { s.lang = id; ls.set('amb.lang', id); };
  const head = `<header class="m-head" dir="ltr">${logo()}<button type="button" class="langbtn" aria-label="${esc(t.lang)}" data-click="${on(() => { s.after = s.screen === 'lang' ? s.after : s.screen; s.screen = 'lang'; render(); })}">${ic('globe', 18)}<span lang="${L.id}">${esc(L.native)}</span></button></header>`;
  const wrap = (inner) => `<div class="mob" dir="${L.rtl ? 'rtl' : 'ltr'}" lang="${L.id}">${head}<main class="m-body">${inner}</main></div>`;
  const errText = (code) => t[AMB_ERR[code]] || t[code] || code;
  const err = s.err ? `<div class="alert err" role="alert">${ic('alert')}${esc(errText(s.err))}</div>` : '';
  const fail = (e) => { s.err = AMB_ERR[e.code] ? e.code : (e.message || 'Error'); };

  if (s.screen === 'lang') {
    return wrap(`<h1>${esc(t.chooseLang)}</h1>
      <div class="list">${LANGS.map((l) => `<button type="button" class="langrow" lang="${l.id}" data-k="al-${l.id}" aria-pressed="${l.id === langId}" data-click="${on(() => { setLang(l.id); render(); })}"><span>${esc(l.native)}</span>${l.id === langId ? ic('check', 24, 2.5) : ''}</button>`).join('')}</div>
      <button type="button" class="btn primary xl" data-click="${on(async () => { s.screen = s.after || 'home'; render(); if (me && me.lang !== langId) { try { await api('/amb/lang', { lang: langId }); me.lang = langId; } catch (_) {} } })}">${esc(t.cont)}</button>`);
  }

  if (inviteCode && me) { setTimeout(() => navigate('/amb'), 0); return loadingScreen(); }

  if (!me) {
    if (inviteCode) {
      const inv = S.invite[inviteCode];
      if (!inv.valid) return wrap(`<h1>${esc(t.joinT)}</h1><div class="alert err">${ic('alert')}${esc(t.badInvite)}</div><a class="linkbtn" href="/amb">${esc(t.have)}</a>`);
      if (!s.seenLang) { s.seenLang = true; s.after = 'home'; s.screen = 'lang'; if (!s.lang && linkLang) setLang(linkLang); return viewAmb(inviteCode); }
      const ok = s.name.trim().length > 1 && !!toE164(s.phone, s.cc) && /^\d{4}$/.test(s.pin);
      const submit = on(async () => {
        if (!ok || s.busy) return;
        s.busy = true; render();
        try { await api('/amb/register', { code: inviteCode, name: s.name, role: s.role, phone: toE164(s.phone, s.cc), pin: s.pin, lang: langId }); s.pin = ''; s.holder = s.name; s.screen = 'home'; await loadAmb(); navigate('/amb'); }
        catch (e) { fail(e); }
        s.busy = false; render();
      });
      return wrap(`<div class="invited"><span class="ava o">${esc(initials(inv.memberName))}</span><span>${esc(fill(t.invited, { r: inv.memberName }))}</span></div>
        <h1>${esc(t.joinT)}</h1><p class="sub">${esc(t.joinS)}</p>
        <form class="stack" style="gap:20px" data-submit="${submit}" novalidate>
        <div class="field"><label for="aj-n">${esc(t.name)}</label><input id="aj-n" class="inp" autocomplete="name" value="${esc(s.name)}" data-input="${on(setF('name'))}"></div>
        <div class="field"><span class="lbl">${esc(t.job)}</span><div class="chips">${t.roles.map((r, i) => `<button type="button" class="chip" data-k="role-${i}" aria-pressed="${s.role === i}" data-click="${on(() => { s.role = i; render(); })}">${esc(r)}</button>`).join('')}</div></div>
        <div class="field"><label for="aj-w">${esc(t.wa)}</label>${phoneInput('aj-w', s, 'phone', 'cc')}${phoneProblem(s.phone, s.cc, s.phoneTouched) ? `<span class="err-text">${esc(t.badPhone)}</span>` : ''}</div>
        <div class="field"><label for="aj-pin">${esc(t.pin)}</label>${pinInput('aj-pin', s.pin, setF('pin', (v) => digits(v).slice(0, 4)), 'new-password')}<span class="help">${esc(t.pinH)}</span></div>
        ${err}<button type="submit" class="btn primary xl" ${ok && !s.busy ? '' : 'disabled'}>${s.busy ? spin : ''}${esc(t.join)}</button></form>
        <a class="linkbtn" style="align-self:center" href="/amb">${esc(t.have)}</a>`);
    }
    const submit = on(async () => {
      if (s.busy) return;
      s.busy = true; render();
      try { const r = await api('/amb/login', { phone: toE164(s.phone, s.cc) || s.phone, pin: s.pin }); s.pin = ''; s.screen = 'home'; if (!s.lang) setLang(r.lang); await loadAmb(); }
      catch (e) { fail(e); }
      s.busy = false; render();
    });
    return wrap(`<h1>${esc(t.loginT)}</h1><form class="stack" style="gap:20px" data-submit="${submit}" novalidate>
      <div class="field"><label for="al-w">${esc(t.wa)}</label>${phoneInput('al-w', s, 'phone', 'cc')}</div>
      <div class="field"><label for="al-pin">PIN</label>${pinInput('al-pin', s.pin, setF('pin', (v) => digits(v).slice(0, 4)))}</div>
      ${err}<button type="submit" class="btn primary xl" ${s.busy ? 'disabled' : ''}>${s.busy ? spin : ''}${esc(t.login)}</button></form>
      <button type="button" class="linkbtn" data-click="${on(() => { s.showInvite = !s.showInvite; render(); })}">${esc(t.newHere)}</button>
      ${s.showInvite ? `<div class="alert info">${ic('qr')}${esc(NEED_INVITE[langId] || NEED_INVITE.en)}</div>` : ''}`);
  }

  const { stats: st, config: c, referrals } = S.amb;
  const label = (x) => (x === 'new' ? t.st.sent : x === 'declined' ? (LOST[langId] || LOST.en) : t.st[x]);

  if (s.screen === 'refer') {
    const tp = toE164(s.tPhone, s.tcc);
    const ok = s.tName.trim().length > 1 && tp && !s.busy;
    const next = on(async () => {
      if (!ok) return;
      s.busy = true; render();
      try { const r = await api('/amb/check-tenant', { phone: tp }); if (r.ok) { s.consent = false; s.screen = 'preview'; window.scrollTo(0, 0); } else s.err = r.reason; }
      catch (e) { fail(e); }
      s.busy = false; render();
    });
    return wrap(`${back(t.back, 'home')}<h1>${esc(t.refer)}</h1>
      <div class="field"><label for="ar-n">${esc(t.tName)}</label><input id="ar-n" class="inp" value="${esc(s.tName)}" data-input="${on(setF('tName'))}"></div>
      <div class="field"><label for="ar-p">${esc(t.tPhone)}</label>${phoneInput('ar-p', s, 'tPhone', 'tcc', s.tcc === 'AE' ? '55 987 6543' : '')}
        ${phoneProblem(s.tPhone, s.tcc, s.tPhoneTouched) ? `<span class="err-text">${esc(t.badPhone)}</span>` : ''}</div>
      ${err}<button type="button" class="btn primary xl" ${ok ? '' : 'disabled'} data-click="${next}">${s.busy ? spin : ''}${esc(t.next)}</button>`);
  }
  if (s.screen === 'preview') {
    const tp = toE164(s.tPhone, s.tcc);
    const text = c.previewTemplate.replace('{{1}}', firstName(s.tName)).replace('{{2}}', me.name);
    const can = (!c.consent || s.consent) && !s.busy;
    const send = on(async () => {
      if (!can) return;
      s.busy = true; render();
      try { s.last = await api('/amb/referrals', { tenantName: s.tName, tenantPhone: tp, consent: s.consent }); s.screen = 'sent'; window.scrollTo(0, 0); loadAmb(true); }
      catch (e) { fail(e); }
      s.busy = false; render();
    });
    return wrap(`${back(t.change, 'refer')}<h1 style="font-size:var(--xl)">${esc(t.check)}</h1>
      <div class="wa-preview" dir="ltr"><span class="to">To: ${esc(s.tName.trim())}, ${esc(fmtPhone(tp.slice(1)))}</span><div class="bub" lang="en"><span class="from">movers.ae</span>${esc(text)}</div>
        <div class="stack" style="gap:4px">${['Call me', 'Send me a quote', 'Not interested'].map((b) => `<span class="bub" style="text-align:center;color:#027eb5;font-weight:500;padding:8px">${b}</span>`).join('')}</div></div>
      ${c.consent ? `<label class="consent"><input id="ap-c" type="checkbox" ${s.consent ? 'checked' : ''} data-change="${on((e) => { s.consent = e.target.checked; render(); })}"><span>${esc(t.consent)}</span></label>` : ''}
      ${err}<button type="button" class="btn primary xl" ${can ? '' : 'disabled'} data-click="${send}">${s.busy ? spin : ic('send', 22)}${esc(t.send)}</button>`);
  }
  if (s.screen === 'sent') {
    const r = s.last || {};
    const wa = r.manualText ? 'https://wa.me/' + r.tenantPhone + '?text=' + encodeURIComponent(r.manualText) : null;
    return wrap(`<div style="display:flex;flex-direction:column;align-items:center;gap:20px;text-align:center;padding-top:16px">
      <span class="done-ic">${ic('check', 52, 2.5)}</span><h1>${esc(t.sentT)}</h1>
      <p style="font-size:var(--lg);line-height:1.5">${esc(fill(t.sentS, { t: s.tName.trim(), a: c.reward }))}</p>
      <div style="width:100%;display:flex;flex-direction:column;gap:10px;margin-top:8px">
        ${wa ? `<a class="btn primary xl" href="${esc(wa)}" target="_blank" rel="noopener">${ic('chat', 22)}${esc(t.waSend)}</a>` : ''}
        <button type="button" class="btn ${wa ? 'secondary' : 'primary'} xl" data-click="${goS('refer', { tName: '', tPhone: '', consent: false })}">${esc(t.another)}</button>
        <button type="button" class="linkbtn" data-click="${goS('home')}">${esc(t.home)}</button></div></div>`);
  }
  if (s.screen === 'bank') {
    const full = String(s.iban || '').replace(/\s/g, '').toUpperCase();
    const valid = c.strictIban ? ibanValid(full) : /^[A-Z0-9]{5,34}$/.test(full);
    const holder = s.holder || me.bankHolder || me.name;
    const ok = valid && holder.trim().length > 1 && !s.busy;
    const save = on(async () => {
      if (!ok) return; s.busy = true; render();
      try { await api('/amb/bank', { holder, bankName: s.bankName, iban: full }); s.iban = ''; s.screen = 'home'; s.saved = true; await loadAmb(true); }
      catch (e) { s.err = e.message || 'Error'; }
      s.busy = false; render();
    });
    return wrap(`${back(t.back, 'home')}<h1>${esc(t.bankT)}</h1>
      <div class="field"><label for="ab-h">${esc(t.holder)}</label><input id="ab-h" class="inp" value="${esc(holder)}" data-input="${on(setF('holder'))}"></div>
      <div class="field"><label for="ab-b">${esc(t.bank)}</label><select id="ab-b" class="inp" data-change="${on(setF('bankName'))}">${BANKS.map((b) => `<option ${b === s.bankName ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select></div>
      <div class="field"><label for="ab-i">${esc(t.iban)}</label><input id="ab-i" class="inp" dir="ltr" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="AE07 0331 2345 6789 0123 456" value="${esc(s.iban)}" data-input="${on(setF('iban', (v) => v.toUpperCase().replace(/[^A-Z0-9 ]/g, '')))}">
        ${full.length >= 5 && !valid ? `<span class="err-text" dir="ltr" style="text-align:start">${c.strictIban ? 'AE + 21 digits, checked against the IBAN check digits ✕' : 'Letters and numbers only ✕'}</span>` : ''}</div>
      <p class="row small" style="font-weight:500">${ic('lock')}${esc(t.bankSafe)}</p>
      ${err}<button type="button" class="btn primary xl" ${ok ? '' : 'disabled'} data-click="${save}">${s.busy ? spin : ''}${esc(t.save)}</button>`);
  }
  const inviteLink = `${location.origin}/j/${me.memberCode}?l=${langId}`;
  return wrap(`${s.saved ? `<div class="alert ok" role="status">${ic('ok')}${esc(t.saved)}</div>` : ''}
    <h1>${esc(fill(t.hello, { n: firstName(me.name) }))}</h1>
    <button type="button" class="refer-card" data-click="${goS('refer', { tName: '', tPhone: '', consent: false })}"><span class="ic">${ic('plus', 30, 2.5)}</span><span><b>${esc(t.refer)}</b><span>${esc(t.referS)}</span></span></button>
    <div class="card stack">
      <div><div class="small muted" style="font-weight:500">${esc(t.earned)}</div><div class="num" dir="ltr" style="font-size:var(--x3);text-align:start">${aed(st.earned)}</div></div>
      <div class="cells"><div class="cell st-booked"><span>${esc(t.waiting)}</span><b dir="ltr" style="text-align:start">${aed(st.waiting)}</b></div>
        <div class="cell" style="background:var(--tint)"><span>${esc(t.paid)}</span><b dir="ltr" style="text-align:start">${aed(st.paid)}</b></div></div>
      <span class="small" style="font-weight:500">${esc(fill(t.earnPer, { a: c.reward }))}</span></div>
    ${me.bankOnFile
      ? `<button type="button" class="rowbtn" data-click="${goS('bank')}">${ic('bank', 24)}<span class="who"><b>${esc(me.bankName || '')}</b><span dir="ltr" style="text-align:start">•••• ${esc(me.ibanLast4 || '')}</span></span><span class="go">${esc(t.change)}</span></button>`
      : `<div class="warnbox"><p>${ic('bank', 26)}${esc(t.bankW)}</p><button type="button" class="btn secondary" data-click="${goS('bank')}">${esc(t.bankB)}</button></div>`}
    <div class="list"><h2>${esc(t.mine)}</h2>${referrals.map((r) => `<div class="ref"><div class="who"><b>${esc(r.tenantName)}</b><span>${esc(relDate(r.createdAt))}</span></div>${statusBadge(r.status, label(r.status))}</div>`).join('') || `<p class="muted small">${esc(t.noRefs)}</p>`}</div>
    <a class="rowbtn" href="${esc('https://wa.me/?text=' + encodeURIComponent(t.invite_msg + ' ' + inviteLink))}" target="_blank" rel="noopener">${ic('userPlus', 24)}<span class="who"><b>${esc(t.invite)}</b><span>${esc(t.inviteS)}</span></span></a>
    <button type="button" class="linkbtn" style="align-self:center" data-click="${on(async () => { await api('/amb/logout', {}).catch(() => {}); S.amb = null; s.screen = 'home'; render(); })}">${esc(t.logout)}</button>`);
}

/* ================= tenant page ================= */
function viewTenant(token) {
  const s = ui.tenant;
  const d = S.tenant[token];
  if (d === undefined) return loadingScreen();
  const shell = (inner) => `<div class="mob"><header class="m-head">${logo()}</header><main class="m-body">${inner}</main><footer class="m-foot">movers.ae, Dubai. We only use your number for this move.</footer></div>`;
  if (d.missing) return shell('<h1>Link not found</h1><p class="muted">This link is not valid or has been removed.</p>');
  const reply = async (rep) => {
    s.busy = true; render();
    try { await api('/t/' + encodeURIComponent(token) + '/reply', rep); s.step = 'choose'; await loadTenant(token); }
    catch (e) { toast(e.message || 'Could not send. Try again.', true); }
    s.busy = false; render();
  };
  // Tenant tapped "Send me a quote" on WhatsApp and followed our link: go straight to the form.
  if (d.reply && d.reply.type === 'quote' && !d.reply.from && s.step === 'choose') s.step = 'quote';
  if (d.reply && s.step !== 'quote' && s.step !== 'again') {
    const msg = { call: `A movers.ae coordinator will call you ${esc(d.sla)}.`, quote: `We are preparing your quote and will send it ${esc(d.sla)}.`, stop: 'We will not contact you again about this move.' }[d.reply.type];
    return shell(`<span class="done-ic" style="width:72px;height:72px">${ic('check', 40, 2.5)}</span><h1>Thanks, ${esc(d.firstName)}</h1><p style="font-size:var(--lg);line-height:1.5">${msg}</p>
      ${d.reply.type === 'quote' ? `<dl class="kv card"><dt>Moving date</dt><dd>${esc(fmtDay(d.reply.date))}</dd><dt>From</dt><dd>${esc(d.reply.from)}</dd><dt>To</dt><dd>${esc(d.reply.to)}</dd><dt>Home size</dt><dd>${esc(d.reply.size)}</dd></dl>` : ''}
      <button type="button" class="linkbtn" style="align-self:flex-start" data-click="${on(() => { s.step = 'again'; render(); })}">Change my answer</button>`);
  }
  if (s.step === 'quote') {
    const ok = s.from.trim() && s.to.trim() && !s.busy;
    return shell(`<button type="button" class="back" data-click="${on(() => { s.step = d.reply ? 'again' : 'choose'; render(); })}">${ic('back', 22)}Back</button>
      <h1>Get a quote</h1><p class="sub">Four details and we send you a price.</p>
      <div class="field"><label for="tq-d">Moving date</label><input id="tq-d" class="inp" type="date" value="${esc(s.date)}" data-input="${on((e) => { s.date = e.target.value; })}"></div>
      <div class="field"><label for="tq-f">Moving from (area)</label><input id="tq-f" class="inp" placeholder="e.g. JLT" value="${esc(s.from)}" data-input="${on((e) => { s.from = e.target.value; render(); })}"></div>
      <div class="field"><label for="tq-t">Moving to (area)</label><input id="tq-t" class="inp" placeholder="e.g. Dubai Hills" value="${esc(s.to)}" data-input="${on((e) => { s.to = e.target.value; render(); })}"></div>
      <div class="field"><label for="tq-s">Home size</label><select id="tq-s" class="inp" data-change="${on((e) => { s.size = e.target.value; })}">${SIZES.map((x) => `<option ${x === s.size ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
      <button type="button" class="btn primary xl" ${ok ? '' : 'disabled'} data-click="${on(() => ok && reply({ type: 'quote', date: s.date, from: s.from.trim(), to: s.to.trim(), size: s.size }))}">${s.busy ? spin : ''}Send my details</button>`);
  }
  return shell(`<h1>Hi ${esc(d.firstName)}</h1>
    <p style="font-size:var(--lg);line-height:1.5">${d.source === 'team' ? `${esc(d.referrerName)} from the movers.ae team` : `${esc(d.referrerName)}, ${esc((ROLES_EN[d.ambRole] || 'staff').toLowerCase())} in your building,`} told us you are moving. How would you like movers.ae to help?</p>
    <div class="list">
      <button type="button" class="opt" ${s.busy ? 'disabled' : ''} data-click="${on(() => reply({ type: 'call' }))}">${ic('phone', 24)}<span>Call me<small>A coordinator calls you ${esc(d.sla)}</small></span></button>
      <button type="button" class="opt" data-click="${on(() => { s.step = 'quote'; render(); })}">${ic('file', 24)}<span>Send me a quote<small>Share your date, areas and home size</small></span></button>
      <button type="button" class="opt" ${s.busy ? 'disabled' : ''} data-click="${on(() => reply({ type: 'stop' }))}">${ic('ban', 24)}<span>Not interested<small>We will not contact you again</small></span></button>
    </div>
    <p class="muted small">Packing, moving and storage across Dubai.</p>`);
}

/* ================= ops console ================= */
const run = (fn, msg) => on(async () => { try { await fn(); if (msg) toast(msg); await loadOps(true); } catch (e) { toast(e.message || 'Could not save. Try again.', true); } });
const tenantReplyBadge = (r) => !r.reply ? '<span class="muted xs">No reply</span>' : r.reply.type === 'call' ? '<span class="badge st-called">Call me</span>' : r.reply.type === 'quote' ? '<span class="badge st-booked">Quote request</span>' : '<span class="badge st-lost">Not interested</span>';
const waBadge = (r) => ({ sent: '<span class="badge st-done">WhatsApp sent</span>', failed: '<span class="badge st-lost">WhatsApp failed</span>', queued: '<span class="badge st-new">Sending</span>', manual: '<span class="badge st-booked">Send by hand</span>', off: '<span class="badge st-new">Auto-send off</span>' }[r.waStatus] || '');

const sourceBadge = (r) => (r.source === 'team' ? '<span class="badge src-team">Mover direct</span>' : '<span class="badge src-amb">Ambassador</span>');
const referrerSub = (D, r) => (r.source === 'team' ? 'Team member' : r.ambassadorId ? (ROLES_EN[ambById(D, r.ambassadorId).role] || 'Ambassador') : 'Deleted ambassador');

function viewOps(tab) {
  const o = ui.ops;
  if (S.ops === undefined) return `<div class="ops-shell"><aside class="side"><div class="brand">${logo()}</div></aside><main class="ops"><div class="skel" style="height:48px;width:40%"></div><div class="kpis">${'<div class="skel" style="height:120px"></div>'.repeat(4)}</div>${S.loadErr ? `<div class="alert err">${esc(S.loadErr)}</div>` : ''}</main></div>`;
  if (S.ops === null) {
    const submit = on(async () => {
      o.busy = true; o.err = ''; render();
      try { await api('/ops/login', { email: o.email, password: o.password }); o.password = ''; await loadOps(); }
      catch (e) { o.err = e.code === 'badLogin' ? 'Wrong email or password.' : e.message || 'Could not log in.'; }
      o.busy = false; render();
    });
    return `<div class="mob"><header class="m-head">${logo()}<span class="m-tag">Ops</span></header><form class="m-body" data-submit="${submit}" novalidate>
      <h1>Ops console</h1><p class="sub">For movers.ae operations staff.</p>
      <div class="field"><label for="ol-e">Email</label><input id="ol-e" class="inp" type="email" autocomplete="username" value="${esc(o.email)}" data-input="${on((e) => { o.email = e.target.value; })}"></div>
      <div class="field"><label for="ol-p">Password</label><input id="ol-p" class="inp" type="password" autocomplete="current-password" value="${esc(o.password)}" data-input="${on((e) => { o.password = e.target.value; })}"></div>
      ${o.err ? `<div class="alert err" role="alert">${ic('alert')}${esc(o.err)}</div>` : ''}
      <button type="submit" class="btn primary xl" ${o.busy ? 'disabled' : ''}>${o.busy ? spin : ''}Log in</button></form></div>`;
  }
  const D = S.ops;
  const attention = D.referrals.filter((r) => (r.status === 'new' && (r.reply ? r.reply.type !== 'stop' : Date.now() - r.createdAt > DAY)) || r.waStatus === 'failed');
  const payN = D.payouts.filter((p) => p.status === 'open').length;
  const nav = [['overview', 'Overview', 0], ['referrals', 'Referrals', attention.length], ['payouts', 'Payouts', payN], ['network', 'Network', 0], ['settings', 'Settings', 0]];
  let main;
  if (tab === 'referrals') main = opsReferrals(D);
  else if (tab === 'payouts') main = opsPayouts(D);
  else if (tab === 'network') main = opsNetwork(D);
  else if (tab === 'settings') main = opsSettings(D);
  else main = opsOverview(D, attention);
  return `${!D.respondio.configured ? `<div class="banner">${ic('alert')}respond.io is not connected, so tenants are not messaged automatically. Add RESPONDIO_API_KEY and RESPONDIO_CHANNEL_ID in Render.</div>` : ''}
    <div class="ops-shell"><aside class="side"><div class="brand">${logo()}<span>Referral network operations</span></div>
      <nav aria-label="Ops console">${nav.map(([id, label, n]) => `<a href="/ops${id === 'overview' ? '' : '/' + id}" ${tab === id ? 'aria-current="page"' : ''}>${label}${n ? `<span class="badge" aria-label="${n} to review">${n}</span>` : ''}</a>`).join('')}</nav>
      <div class="foot"><span>${esc(D.me.name)}, ${esc(D.me.role)}</span><button type="button" class="linkbtn" style="padding:0;min-height:0;text-align:start;color:var(--muted);font-weight:500" data-click="${on(async () => { await api('/ops/logout', {}).catch(() => {}); S.ops = null; render(); })}">Log out</button></div></aside>
    <main class="ops">${main}</main></div>${o.open ? opsDrawer(D, o.open) : ''}`;
}
const ambById = (D, id) => D.ambassadors.find((a) => a.id === id) || {};
const memById = (D, id) => D.members.find((m) => m.id === id) || {};
const openRef = (D, id) => on(() => { ui.ops.open = id; const r = D.referrals.find((x) => x.id === id); ui.ops.job = (r && r.jobNo) || ''; ui.ops.note = ''; ui.focusNext = '#dr-close'; render(); });

function eventText(e) {
  const d = e.detail || {};
  switch (e.kind) {
    case 'member_joined': return `<b>${esc(d.name)}</b> registered in the team app`;
    case 'amb_joined': return d.by ? `<b>${esc(d.by)}</b> added <b>${esc(d.name)}</b> as an ambassador` : `<b>${esc(d.name)}</b> joined as an ambassador with ${esc(d.member)}’s QR code`;
    case 'referral': return `<b>${esc(d.by || d.amb)}</b> referred ${esc(d.tenant)}${d.source === 'team' ? ' (mover direct)' : ''}`;
    case 'reply': return `<b>${esc(d.tenant)}</b>: ${{ call: 'asked for a call', quote: 'asked for a quote', stop: 'is not interested' }[d.type] || 'replied'}${d.source === 'whatsapp' ? ' on WhatsApp' : ''}`;
    case 'status': return `${esc(d.tenant)} marked <b>${esc(STATUS[d.status] || d.status)}</b> by ${esc(d.by)}`;
    case 'payout_run': return `${d.auto ? 'Automatic payout' : esc(d.by) + ' created payouts'} for ${esc(monthName(d.period))}: <b>${aed(d.total)}</b>, ${plural(d.workOrders, 'work order', 'work orders')}, ${plural(d.salaryLines, 'salary bonus', 'salary bonuses')}`;
    case 'wo_paid': return `${esc(d.by)} paid ${esc(d.wo || 'a work order')} to <b>${esc(d.name)}</b> ${aed(d.amount)}`;
    case 'salary_added': return `${esc(d.by)} added ${aed(d.amount)} to <b>${esc(d.name)}</b>’s salary`;
    case 'payout': return `${esc(d.by)} paid <b>${esc(d.name)}</b> ${aed(d.amount)}`;
    case 'ref_deleted': return `${esc(d.by)} deleted the referral for ${esc(d.tenant)}`;
    case 'cleared': return `${esc(d.by)} cleared all ${d.people ? 'records and people' : 'referrals and payouts'}`;
    case 'deleted': return `${esc(d.by)} deleted ${esc(d.kind)} <b>${esc(d.name)}</b>`;
    case 'bank': return `<b>${esc(d.amb)}</b> added bank details`;
    case 'pin_reset': return `${esc(d.by)} reset the PIN for ${esc(d.name)}`;
    case 'config': return `${esc(d.by)} changed the settings`;
    case 'export': return `${esc(d.by)} exported ${esc(d.what || 'the bank file')}`;
    case 'wa_error': return `WhatsApp message failed (${esc(d.label)})`;
    default: return esc(e.kind);
  }
}

function opsOverview(D, attention) {
  const refs = D.referrals;
  if (!refs.length && !D.members.length) {
    return `<div><h1>Overview</h1><p class="intro">Nothing here yet.</p></div>
      <div class="panel"><div class="empty"><b>Start the network</b>Share the team app link with your moving and storage crews: ${esc(location.origin)}/team. Once they register, add ambassadors and refer clients, referrals arrive here.</div></div>`;
  }
  const month = refs.filter((r) => r.createdAt > Date.now() - 30 * DAY);
  const won = refs.filter((r) => ['booked', 'paid'].includes(r.status)).length;
  const closed = won + refs.filter((r) => r.status === 'declined').length;
  const counts = STATUS_ORDER.map((s) => [s, refs.filter((r) => r.status === s).length]);
  const max = Math.max(1, ...counts.map((x) => x[1]));
  const accruing = D.ambassadors.reduce((n, a) => n + a.accruing, 0) + D.members.reduce((n, m) => n + m.accruing, 0);
  const openAmt = D.payouts.filter((p) => p.status === 'open').reduce((n, p) => n + p.amount, 0);
  const leaders = [...D.ambassadors].filter((a) => a.refs).sort((x, y) => y.jobs - x.jobs || y.refs - x.refs).slice(0, 5);
  return `<div><h1>Overview</h1><p class="intro">How the referral network is performing and what needs a response.</p></div>
    <div class="kpis">
      <div class="kpi"><span class="lbl">Referrals, last 30 days</span><span class="num">${month.length}</span><span class="sub">${month.filter((r) => r.source !== 'team').length} from ambassadors, ${month.filter((r) => r.source === 'team').length} direct from movers</span></div>
      <div class="kpi"><span class="lbl">Booked</span><span class="num">${closed ? Math.round((won / closed) * 100) : 0}%</span><span class="sub">${won} booked out of ${closed} decided referrals</span></div>
      <div class="kpi"><span class="lbl">Network</span><span class="num">${D.ambassadors.length}</span><span class="sub">Ambassadors with ${plural(D.members.length, 'team member', 'team members')}</span></div>
      <div class="kpi key"><span class="lbl">Next payout, ${esc(dateLong(D.nextPayout))}</span><span class="num">${aed(accruing)}</span><span class="sub">${openAmt ? aed(openAmt) + ' from earlier runs still open' : 'Nothing open from earlier runs'}</span></div></div>
    <div class="cols"><div class="stack" style="gap:16px">
      <div class="panel"><h2>Needs a response (${attention.length})</h2>${attention.length ? `<div class="list">${attention.slice(0, 8).map((r) => `<button type="button" class="rowbtn" data-click="${openRef(D, r.id)}"><span class="who"><b>${esc(r.tenantName)}</b><span>${r.waStatus === 'failed' ? 'WhatsApp message failed' : r.reply ? 'Replied ' + esc(relDate(r.reply.at)) : 'Waiting since ' + esc(relDate(r.createdAt))}, from ${esc(r.referrerName || '')}${r.source === 'team' ? ' (mover)' : ''}</span></span>${r.waStatus === 'failed' ? waBadge(r) : tenantReplyBadge(r)}</button>`).join('')}</div>` : '<p class="muted small">All caught up. New referrals, tenant replies and failed messages appear here.</p>'}</div>
      <div class="panel"><h2>Pipeline</h2><div class="funnel">${counts.map(([s, n]) => `<div class="bar ${s === 'booked' || s === 'paid' ? 'hi' : ''}"><span>${STATUS[s]}</span><span class="track"><span class="fill" style="display:block;width:${(n / max) * 100}%"></span></span><b>${n}</b></div>`).join('')}</div></div></div>
    <div class="stack" style="gap:16px">
      <div class="panel"><h2>Top ambassadors</h2>${leaders.length ? `<div class="list">${leaders.map((a, i) => `<div class="row"><span class="ava ${i === 0 ? 'o' : ''}">${esc(initials(a.name))}</span><div class="who"><b>${esc(a.name)}</b><span>${esc(ROLES_EN[a.role] || '')}</span></div><div class="end"><b>${a.jobs} booked</b>${a.refs} referred</div></div>`).join('')}</div>` : '<p class="muted small">No referrals yet.</p>'}</div>
      <div class="panel"><h2>Activity</h2><div class="feed">${D.events.slice(0, 14).map((e) => `<div><time>${esc(relDate(e.at))}</time><span>${eventText(e)}</span></div>`).join('') || '<p class="muted small">No activity yet.</p>'}</div></div></div></div>`;
}

function opsReferrals(D) {
  const o = ui.ops; const q = o.q.trim().toLowerCase(); const refs = D.referrals;
  const match = (r) => o.filter === 'all' || (o.filter === 'reply' ? !!r.reply : o.filter === 'wafail' ? r.waStatus === 'failed' : o.filter === 'team' ? r.source === 'team' : o.filter === 'amb' ? r.source !== 'team' : r.status === o.filter);
  const list = refs.filter((r) => match(r) && (!q || [r.tenantName, r.tenantPhone, r.jobNo, r.referrerName, r.memberName].join(' ').toLowerCase().includes(q)));
  const filters = [['all', 'All', refs.length], ...STATUS_ORDER.map((s) => [s, STATUS[s], refs.filter((r) => r.status === s).length]),
    ['amb', 'From ambassadors', refs.filter((r) => r.source !== 'team').length], ['team', 'Mover direct', refs.filter((r) => r.source === 'team').length],
    ['reply', 'Tenant replied', refs.filter((r) => r.reply).length], ['wafail', 'WhatsApp failed', refs.filter((r) => r.waStatus === 'failed').length]];
  return `<div><h1>Referrals</h1><p class="intro">Every client referred by an ambassador or directly by a mover. Open one to contact the client and mark it Booked or Declined. Booked creates the payment.</p></div>
    <div class="toolbar"><input id="or-q" class="inp sm search" type="search" placeholder="Search client, phone, job no. or referrer" aria-label="Search referrals" value="${esc(o.q)}" data-input="${on((e) => { o.q = e.target.value; render(); })}"></div>
    <div class="filters" role="group" aria-label="Filter">${filters.filter((f) => f[0] !== 'wafail' || f[2]).map(([id, label, n]) => `<button type="button" data-k="of-${id}" aria-pressed="${o.filter === id}" data-click="${on(() => { o.filter = id; render(); })}">${label} (${n})</button>`).join('')}</div>
    <div class="tbl-wrap"><table><thead><tr><th>Received</th><th>Client</th><th>Source</th><th>Referred by</th><th>Team member</th><th>WhatsApp</th><th>Client reply</th><th>Status</th><th>Job no.</th></tr></thead><tbody>
    ${list.map((r) => `<tr class="click"><td class="muted">${esc(relDate(r.createdAt))}</td>
      <td><button type="button" class="cellbtn" data-click="${openRef(D, r.id)}">${esc(r.tenantName)}</button><small dir="ltr">${esc(maskPhone(r.tenantPhone))}</small></td>
      <td>${sourceBadge(r)}</td>
      <td>${esc(r.referrerName || '')}<small>${esc(referrerSub(D, r))}</small></td><td>${esc(r.memberName || '')}</td>
      <td>${waBadge(r)}</td><td>${tenantReplyBadge(r)}</td><td>${statusBadge(r.status)}</td><td>${esc(r.jobNo || '')}</td></tr>`).join('')}
    </tbody></table>${list.length ? '' : `<div class="empty"><b>${refs.length ? 'No matches' : 'No referrals yet'}</b>${refs.length ? 'Try another search or filter.' : 'Referrals appear here when ambassadors or movers send them.'}</div>`}</div>`;
}

function opsDrawer(D, id) {
  const r = D.referrals.find((x) => x.id === id);
  if (!r) return '';
  const o = ui.ops; const c = D.config;
  const a = ambById(D, r.ambassadorId);
  const close = on(() => { o.open = null; render(); });
  const po = r.payoutId ? D.payouts.find((p) => p.id === r.payoutId) : null;
  const locked = !!r.payoutId || r.status === 'paid';
  const hasPayee = r.source === 'team' ? !!r.memberId : !!r.ambassadorId;
  const payeeTxt = !hasPayee ? 'no reward, because the person who referred this client was deleted'
    : r.source === 'team' ? `${aed(c.directReward)} added to ${esc(r.memberName || 'the team member')}’s salary` : `${aed(c.reward)} to ${esc(r.referrerName || 'the ambassador')} on a payment work order`;
  const manualText = D.tenantTemplate.replace('{{1}}', firstName(r.tenantName)).replace('{{2}}', r.referrerName || 'Your building team') + `\n\n${D.appUrl}/t/${r.token}`;
  const histLabel = (h) => h.s === 'reply' || h.s === 'msg' ? h.note : h.s === 'new' ? (h.by === 'ops' || (h.by && !['ambassador', 'team member'].includes(h.by)) ? 'Moved back to open' : 'Referred by ' + (r.referrerName || 'someone')) : (STATUS[h.s] || h.s) + (h.note ? ' (' + h.note + ')' : '');
  let outcome;
  if (r.status === 'paid') outcome = `<p class="small">${statusBadge('paid')} ${aed(r.rewardAmount)} paid${po ? `, ${po.kind === 'amb' ? esc(po.woNumber) : 'salary for ' + esc(monthName(po.period))}` : ''}. This referral is closed.</p>`;
  else if (locked) outcome = `<p class="small">${statusBadge('booked')} Booked. The reward of ${aed(r.rewardAmount)} is on ${po ? (po.kind === 'amb' ? `work order <b>${esc(po.woNumber)}</b>` : `the salary bonus for <b>${esc(monthName(po.period))}</b>`) : 'a payout'}, so it can no longer change.</p>`;
  else outcome = `<div class="outcome">
      <button type="button" class="btn ${r.status === 'booked' ? 'primary' : 'secondary'} sm" data-k="oc-booked" aria-pressed="${r.status === 'booked'}" ${r.status === 'booked' ? 'disabled' : ''} data-click="${run(() => api('/ops/referrals/' + r.id + '/status', { status: 'booked' }), 'Booked. The payment is created.')}">${ic('check', 18)}Booked</button>
      <button type="button" class="btn ${r.status === 'declined' ? 'danger' : 'ghost'} sm" data-k="oc-declined" aria-pressed="${r.status === 'declined'}" ${r.status === 'declined' ? 'disabled' : ''} data-click="${run(() => api('/ops/referrals/' + r.id + '/status', { status: 'declined' }), 'Declined. No payment.')}">${ic('ban', 18)}Declined</button></div>
    <p class="help">${r.status === 'booked' ? (r.rewardAmount ? `Payment created: ${aed(r.rewardAmount)}${r.source === 'team' ? ', added to salary' : ', on a work order'} on ${esc(dateLong(D.nextPayout))}.` : 'Booked, with no reward because the referrer was deleted.') : r.status === 'declined' ? 'Declined. Nothing is paid.' : `Booked creates the payment: ${payeeTxt}. Declined creates nothing.`}</p>
    ${r.status !== 'new' ? `<button type="button" class="linkbtn" style="align-self:flex-start;min-height:0;padding:0" data-click="${run(() => api('/ops/referrals/' + r.id + '/status', { status: 'new' }), 'Moved back to open.')}">Undo: move back to open</button>` : ''}`;
  return `<div class="scrim" data-click="${close}"></div>
  <aside class="drawer" role="dialog" aria-modal="true" aria-labelledby="dr-t">
    <header><div class="who"><b id="dr-t" style="font-size:var(--lg)">${esc(r.tenantName)}</b><span>Received ${esc(fullDate(r.createdAt))}</span></div><button type="button" id="dr-close" class="iconbtn" aria-label="Close" data-click="${close}">${ic('x', 22)}</button></header>
    <div class="body">
      <section><h3>Outcome</h3>${outcome}</section>
      <section><h3>Contact</h3><div class="row" style="flex-wrap:wrap">
        <a class="btn secondary sm" href="tel:+${esc(r.tenantPhone)}">${ic('phone', 18)}${esc(fmtPhone(r.tenantPhone))}</a>
        <a class="btn ghost sm" href="/t/${esc(r.token)}" target="_blank" rel="noopener">${ic('external', 18)}Client page</a></div>
        <div class="row" style="flex-wrap:wrap">${waBadge(r)}
          ${r.waStatus === 'failed' && D.respondio.configured ? `<button type="button" class="btn secondary xs" data-click="${run(() => api('/ops/referrals/' + r.id + '/resend', {}), 'WhatsApp message sent.')}">${ic('refresh', 16)}Send again</button>` : ''}
          ${['manual', 'failed', 'off'].includes(r.waStatus) ? `<a class="btn primary xs" href="${esc('https://wa.me/' + r.tenantPhone + '?text=' + encodeURIComponent(manualText))}" target="_blank" rel="noopener">${ic('chat', 16)}Send from your WhatsApp</a>` : ''}</div>
        ${r.waError ? `<p class="xs muted" style="overflow-wrap:anywhere">${esc(r.waError)}</p>` : ''}</section>
      <section><h3>Client reply</h3>${r.reply ? `<div class="row">${tenantReplyBadge(r)}<span class="small muted">${esc(fullDate(r.reply.at))}${r.reply.source === 'whatsapp' ? ', on WhatsApp' : ''}</span></div>${r.reply.type === 'quote' && r.reply.from ? `<dl class="kv"><dt>Moving date</dt><dd>${esc(fmtDay(r.reply.date))}</dd><dt>From</dt><dd>${esc(r.reply.from)}</dd><dt>To</dt><dd>${esc(r.reply.to)}</dd><dt>Home size</dt><dd>${esc(r.reply.size)}</dd></dl>` : ''}` : '<p class="small muted">The client has not answered yet.</p>'}</section>
      <section><h3>Referred by</h3><dl class="kv"><dt>Source</dt><dd>${sourceBadge(r)}</dd><dt>${r.source === 'team' ? 'Mover' : 'Ambassador'}</dt><dd>${esc(r.referrerName || '')}${r.source !== 'team' && !r.ambassadorId ? ' (deleted)' : ''}</dd>
        ${a.phone ? `<dt>Phone</dt><dd dir="ltr" style="text-align:start">${esc(fmtPhone(a.phone))}</dd>` : ''}<dt>Team member</dt><dd>${esc(r.memberName || '')}${!r.memberId && r.memberName ? ' (deleted)' : ''}</dd></dl></section>
      <section><h3>Job number</h3><div class="row"><input id="dr-job" class="inp sm" placeholder="JOB-" aria-label="Job number" value="${esc(o.job)}" data-input="${on((e) => { o.job = e.target.value; render(); })}"><button type="button" class="btn secondary sm" ${o.job.trim() === (r.jobNo || '') ? 'disabled' : ''} data-click="${run(() => api('/ops/referrals/' + r.id, { jobNo: o.job.trim() }), 'Job number saved.')}">Save</button></div></section>
      <section><h3>Notes</h3><textarea id="dr-note" class="inp" rows="2" placeholder="Add a note for the team" data-input="${on((e) => { o.note = e.target.value; render(); })}">${esc(o.note)}</textarea>
        <button type="button" class="btn secondary sm" style="align-self:flex-start" ${o.note.trim() ? '' : 'disabled'} data-click="${run(async () => { await api('/ops/referrals/' + r.id + '/note', { text: o.note.trim() }); o.note = ''; }, 'Note added.')}">Add note</button>
        ${(r.notes || []).map((n) => `<div class="card small" style="padding:12px">${esc(n.text)}<div class="xs muted">${esc(n.by || '')}, ${esc(fullDate(n.at))}</div></div>`).join('')}</section>
      <section><h3>History</h3><div class="timeline">${(r.history || []).map((h) => `<div>${esc(histLabel(h))}<small>${esc(fullDate(h.at))}${h.by && !['tenant', 'ambassador', 'team member', 'system'].includes(h.by) ? ', ' + esc(h.by) : ''}</small></div>`).join('')}</div></section>
      <section><h3>Delete</h3>${r.payoutId ? '<p class="small muted">This referral is on a payout, so it can’t be deleted on its own. To remove test payouts, use Clear records in Settings.</p>' : `
        <button type="button" class="btn danger sm" style="align-self:flex-start" data-k="del-ref" data-click="${on(() => { ui.modal = { title: `Delete ${r.tenantName}?`, body: `<p>The referral is removed for good.${r.status === 'booked' ? ' Its payment is cancelled.' : ''} The client can then be referred again.</p>`, actions: [{ label: 'Cancel' }, { label: 'Delete referral', primary: true, run: async () => { try { await api('/ops/referrals/' + r.id + '/delete', {}); ui.ops.open = null; toast('Referral deleted.'); await loadOps(true); } catch (e) { toast(e.message || 'Could not delete.', true); } } }] }; render(); })}">${ic('trash', 18)}Delete referral</button>`}</section>
    </div></aside>`;
}

async function viewPayout(p) {
  try {
    const d = await api('/ops/payouts/' + p.id);
    const title = p.kind === 'amb' ? `Work order ${p.woNumber}` : `Salary bonus, ${monthName(p.period)}`;
    ui.modal = { title, body: `<p class="small">${esc(p.payeeName || '')}, ${esc(monthName(p.period))}. ${p.status === 'open' ? 'Open.' : (p.kind === 'amb' ? 'Paid' : 'Added to salary') + ' ' + esc(dateLong(p.paidAt)) + (p.paidBy ? ' by ' + esc(p.paidBy) : '') + '.'}</p>
      ${p.kind === 'amb' ? (d.bank ? `<dl class="kv"><dt>Account holder</dt><dd>${esc(d.bank.holder)}</dd><dt>Bank</dt><dd>${esc(d.bank.bank)}</dd><dt>IBAN</dt><dd dir="ltr" style="text-align:start">${esc(d.bank.iban)}</dd></dl>` : `<div class="alert warn">${ic('bank')}No bank details yet.</div>`) : ''}
      <div class="tbl-wrap"><table><thead><tr><th>For</th><th>Booked</th><th>Amount</th></tr></thead><tbody>${d.lines.map((l) => `<tr><td><b>${esc(l.type)}</b>${l.name ? `<small>${esc(l.name)}${l.jobNo ? ', ' + esc(l.jobNo) : ''}</small>` : ''}</td><td class="muted">${esc(dateLong(l.at))}</td><td><b>${aed(l.amount)}</b></td></tr>`).join('')}
      <tr><td colspan="2"><b>Total</b></td><td><b>${aed(p.amount)}</b></td></tr></tbody></table></div>` };
    render();
  } catch (e) { toast(e.message || 'Could not open.', true); }
}
function opsPayouts(D) {
  const c = D.config; const o = ui.ops;
  const accAmb = D.ambassadors.filter((a) => a.accruing); const accMem = D.members.filter((m) => m.accruing);
  const accTotal = accAmb.reduce((n, a) => n + a.accruing, 0) + accMem.reduce((n, m) => n + m.accruing, 0);
  const wo = D.payouts.filter((p) => p.kind === 'amb'); const sal = D.payouts.filter((p) => p.kind === 'member');
  const openWo = wo.filter((p) => p.status === 'open'); const openSal = sal.filter((p) => p.status === 'open');
  const showAll = o.payFilter === 'all';
  const woList = showAll ? wo : openWo; const salList = showAll ? sal : openSal;
  const sum = (l) => l.reduce((n, p) => n + p.amount, 0);
  const createNow = on(() => {
    ui.modal = { title: 'Create payouts now?', body: `<p>This creates work orders and salary bonuses for everything booked so far (${aed(accTotal)}), without waiting for ${esc(dateLong(D.nextPayout))}. Use it for testing or an early run.</p>`,
      actions: [{ label: 'Cancel' }, { label: 'Create payouts', primary: true, run: async () => { try { const r = await api('/ops/payouts/run', {}); toast(`Created ${plural(r.workOrders, 'work order', 'work orders')} and ${plural(r.salaryLines, 'salary bonus', 'salary bonuses')}, ${aed(r.total)}.`); await loadOps(true); } catch (e) { toast(e.message || 'Could not create payouts.', true); } } }] };
    render();
  });
  const closeAll = (kind) => on(() => {
    const list = kind === 'amb' ? openWo : openSal;
    ui.modal = { title: kind === 'amb' ? 'Mark all open work orders as paid?' : 'Mark all salary bonuses as added?',
      body: `<p>${plural(list.length, kind === 'amb' ? 'work order' : 'salary bonus', kind === 'amb' ? 'work orders' : 'salary bonuses')}, ${aed(sum(list))} in total. ${kind === 'amb' ? 'Do this after the payments have gone out. Ambassadors without bank details are skipped.' : 'Do this once payroll has added them.'}</p>`,
      actions: [{ label: 'Cancel' }, { label: kind === 'amb' ? 'Mark paid' : 'Mark added', primary: true, run: async () => { try { const r = await api('/ops/payouts/close-all', { kind }); toast(`${plural(r.done, 'payout', 'payouts')} closed, ${aed(r.total)}.` + (r.skipped.length ? ` ${r.skipped.length} skipped: missing bank details.` : '')); await loadOps(true); } catch (e) { toast(e.message || 'Could not save.', true); } } }] };
    render();
  });
  const pStatus = (p) => p.status === 'open' ? statusBadge('booked', 'Open') : statusBadge('done', (p.kind === 'amb' ? 'Paid ' : 'Added ') + relDate(p.paidAt));
  return `<div class="top"><div><h1>Payouts</h1><p class="intro">Created on the 1st of each month (Dubai time) for moves booked the month before. Ambassadors get a payment work order. Team members get a bonus added to their salary. ${c.autoPayout ? `Next run: <b>${esc(dateLong(D.nextPayout))}</b>.` : '<b>Automatic payouts are off</b> in Settings.'}</p></div>
      <div class="acts"><button type="button" class="btn secondary sm" ${accTotal ? '' : 'disabled'} data-click="${createNow}">Create payouts now</button></div></div>
    <div class="kpis">
      <div class="kpi key"><span class="lbl">Building up for ${esc(dateLong(D.nextPayout))}</span><span class="num">${aed(accTotal)}</span><span class="sub">${plural(accAmb.length, 'ambassador', 'ambassadors')}, ${plural(accMem.length, 'team member', 'team members')}</span></div>
      <div class="kpi"><span class="lbl">Open work orders</span><span class="num">${aed(sum(openWo))}</span><span class="sub">${plural(openWo.length, 'ambassador to pay', 'ambassadors to pay')}</span></div>
      <div class="kpi"><span class="lbl">Salary bonuses to add</span><span class="num">${aed(sum(openSal))}</span><span class="sub">${plural(openSal.length, 'team member', 'team members')}</span></div></div>
    <div class="segbar" role="group" aria-label="Show"><button type="button" data-k="pf-open" aria-pressed="${!showAll}" data-click="${on(() => { o.payFilter = 'open'; render(); })}">Open</button><button type="button" data-k="pf-all" aria-pressed="${showAll}" data-click="${on(() => { o.payFilter = 'all'; render(); })}">All, with history</button></div>

    <div class="top"><h2>Ambassador payment work orders</h2><div class="acts">
      <a class="btn ghost sm" href="/api/ops/payouts/export/work-orders.csv${showAll ? '?all=1' : ''}" download>${ic('file', 18)}Export CSV</a>
      <button type="button" class="btn secondary sm" ${openWo.length ? '' : 'disabled'} data-click="${closeAll('amb')}">Mark all paid</button></div></div>
    <div class="tbl-wrap"><table><thead><tr><th>Work order</th><th>Month</th><th>Ambassador</th><th>Booked jobs</th><th>Amount</th><th>Bank</th><th>Status</th><th></th></tr></thead><tbody>
      ${woList.map((p) => { const a = ambById(D, p.payeeId); const bank = !a.id ? '<span class="muted xs">Deleted</span>' : a.bankOnFile ? `<span class="badge st-done">IBAN •••• ${esc(a.ibanLast4 || '')}</span>` : '<span class="badge st-booked">Missing</span>';
        return `<tr><td><button type="button" class="cellbtn" data-click="${on(() => viewPayout(p))}">${esc(p.woNumber || '')}</button></td><td>${esc(monthName(p.period))}</td><td><b>${esc(p.payeeName || '')}</b></td><td>${p.count}</td><td><b>${aed(p.amount)}</b></td><td>${bank}</td><td>${pStatus(p)}</td>
        <td>${p.status === 'open' ? `<button type="button" class="btn secondary xs" data-k="wo-${p.id}" ${a.bankOnFile ? '' : 'disabled title="Waiting for bank details"'} data-click="${run(() => api('/ops/payouts/' + p.id + '/close', {}), 'Work order ' + p.woNumber + ' marked paid.')}">Mark paid</button>` : ''}</td></tr>`; }).join('')}
    </tbody></table>${woList.length ? '' : `<div class="empty">${showAll ? 'No work orders yet.' : 'No open work orders.'} They are created on the 1st for referrals marked Booked.</div>`}</div>

    <div class="top"><h2>Team member salary bonuses</h2><div class="acts">
      <a class="btn ghost sm" href="/api/ops/payouts/export/salary.csv${showAll ? '?all=1' : ''}" download>${ic('file', 18)}Export for payroll</a>
      <button type="button" class="btn secondary sm" ${openSal.length ? '' : 'disabled'} data-click="${closeAll('member')}">Mark all added</button></div></div>
    <div class="tbl-wrap"><table><thead><tr><th>Month</th><th>Team member</th><th>Network bonuses</th><th>Direct referrals</th><th>Add to salary</th><th>Status</th><th></th></tr></thead><tbody>
      ${salList.map((p) => { const d = p.detail || {}; return `<tr><td><button type="button" class="cellbtn" data-click="${on(() => viewPayout(p))}">${esc(monthName(p.period))}</button></td><td><b>${esc(p.payeeName || '')}</b></td><td>${d.bonuses || 0}<small>${aed(d.bonusAmt || 0)}</small></td><td>${d.direct || 0}<small>${aed(d.directAmt || 0)}</small></td><td><b>${aed(p.amount)}</b></td><td>${pStatus(p)}</td>
        <td>${p.status === 'open' ? `<button type="button" class="btn secondary xs" data-k="sal-${p.id}" data-click="${run(() => api('/ops/payouts/' + p.id + '/close', {}), 'Marked as added to ' + p.payeeName + '’s salary.')}">Mark added</button>` : ''}</td></tr>`; }).join('')}
    </tbody></table>${salList.length ? '' : `<div class="empty">${showAll ? 'No salary bonuses yet.' : 'Nothing to add to salaries.'}</div>`}</div>

    <h2>Building up for the next payout</h2>
    <div class="tbl-wrap"><table><thead><tr><th>Name</th><th>Gets</th><th>Amount so far</th></tr></thead><tbody>
      ${[...accAmb.map((a) => `<tr><td><b>${esc(a.name)}</b><small>Ambassador</small></td><td>Payment work order</td><td><b>${aed(a.accruing)}</b>${a.bankOnFile ? '' : '<small>No bank details yet</small>'}</td></tr>`),
        ...accMem.map((m) => `<tr><td><b>${esc(m.name)}</b><small>Team member</small></td><td>Salary bonus</td><td><b>${aed(m.accruing)}</b></td></tr>`)].join('')}
    </tbody></table>${accAmb.length + accMem.length ? '' : '<div class="empty">Nothing yet. Mark referrals as Booked to create payments.</div>'}</div>`;
}

function opsNetwork(D) {
  const o = ui.ops; const q = o.netQ.trim().toLowerCase();
  const match = (x) => !q || [x.name, x.phone, x.code].join(' ').toLowerCase().includes(q);
  const members = D.members.filter(match); const ambs = D.ambassadors.filter(match);
  const del = (kind, x) => on(() => {
    if (kind === 'amb') {
      const open = D.payouts.filter((p) => p.kind === 'amb' && p.payeeId === x.id && p.status === 'open');
      ui.modal = { title: `Delete ${x.name}?`, body: `<p>${esc(firstName(x.name))} can no longer log in. Their past referrals stay in the records under their name.</p>
        ${x.accruing || open.length ? `<div class="alert warn">${ic('alert')}Unpaid rewards are cancelled: ${aed(x.accruing + open.reduce((n, p) => n + p.amount, 0))}.</div>` : ''}`,
      actions: [{ label: 'Cancel' }, { label: 'Delete ambassador', primary: true, run: async () => { try { await api(`/ops/people/amb/${x.id}/delete`, {}); toast(x.name + ' was deleted.'); await loadOps(true); } catch (e) { toast(e.message || 'Could not delete.', true); } } }] };
    } else {
      const others = D.members.filter((m) => m.id !== x.id);
      ui.modal = { title: `Delete ${x.name}?`, body: `<p>${esc(firstName(x.name))} can no longer log in. Their past referrals stay in the records under their name. Salary bonuses not yet added are cancelled.</p>
        ${x.ambassadors ? `<div class="field"><label for="del-move">Their ${plural(x.ambassadors, 'ambassador', 'ambassadors')}</label><select id="del-move" class="inp sm">${others.map((m) => `<option value="${m.id}">Move to ${esc(m.name)}</option>`).join('')}<option value="">Delete them too</option></select></div>` : ''}`,
      actions: [{ label: 'Cancel' }, { label: 'Delete team member', primary: true, run: async () => {
        const sel = document.getElementById('del-move'); const moveTo = sel && sel.value ? Number(sel.value) : null;
        try { await api(`/ops/people/member/${x.id}/delete`, { moveTo }); toast(x.name + ' was deleted.'); await loadOps(true); } catch (e) { toast(e.message || 'Could not delete.', true); } } }] };
    }
    render();
  });
  const actions = (kind, x) => `<div class="row" style="gap:6px;flex-wrap:nowrap">
    <button type="button" class="btn ghost xs" style="padding:0 8px" data-k="rp-${kind}-${x.id}" data-click="${on(() => { ui.modal = { title: `Reset ${x.name}’s PIN?`, body: '<p>Their old PIN stops working straight away and they are logged out on every phone.</p>', actions: [{ label: 'Cancel' }, { label: 'Reset PIN', primary: true, run: async () => { try { const r = await api(`/ops/people/${kind}/${x.id}/reset-pin`, {}); ui.modal = { title: 'New PIN for ' + x.name, body: `<p>Send this PIN to ${esc(firstName(x.name))}. It is shown only once.</p><div class="code" style="font-size:var(--x3);letter-spacing:0.3em">${esc(r.pin)}</div><a class="btn primary sm" href="${esc('https://wa.me/' + r.phone + '?text=' + encodeURIComponent('Your new movers.ae PIN is ' + r.pin))}" target="_blank" rel="noopener">${ic('chat', 18)}Send on WhatsApp</a>` }; render(); } catch (e) { toast(e.message || 'Could not reset.', true); } } }] }; render(); })}">Reset PIN</button>
    <button type="button" class="btn ${x.active ? 'ghost' : 'secondary'} xs" style="padding:0 8px" data-k="ac-${kind}-${x.id}" data-click="${run(() => api(`/ops/people/${kind}/${x.id}/active`, { active: !x.active }), x.name + (x.active ? ' is paused.' : ' can log in again.'))}">${x.active ? 'Pause' : 'Activate'}</button>
    <button type="button" class="btn danger xs" style="padding:0 8px" data-k="del-${kind}-${x.id}" title="Delete" aria-label="Delete ${esc(x.name)}" data-click="${del(kind, x)}">${ic('trash', 16)}</button></div>`;
  const state = (x) => (x.active ? '<span class="badge st-done">Active</span>' : '<span class="badge st-lost">Paused</span>');
  return `<div><h1>Network</h1><p class="intro">Team members and their ambassadors. Reset a PIN, pause or delete an account here.</p></div>
    <div class="toolbar"><input id="on-q" class="inp sm search" type="search" placeholder="Search name, phone or invite code" aria-label="Search people" value="${esc(o.netQ)}" data-input="${on((e) => { o.netQ = e.target.value; render(); })}"></div>
    <h2>Team members (${members.length})</h2><div class="tbl-wrap"><table><thead><tr><th>Name</th><th>Team</th><th>Code</th><th>Ambassadors</th><th>Their referrals</th><th>Direct</th><th>Booked</th><th>Status</th><th></th></tr></thead><tbody>
      ${members.map((m) => `<tr><td><b>${esc(m.name)}</b><small dir="ltr">${esc(fmtPhone(m.phone))}</small></td><td>${m.team === 'storage' ? 'Storage' : 'Moving'}</td><td>${esc(m.code.toUpperCase())}</td><td>${m.ambassadors}</td><td>${m.refs}</td><td>${m.directRefs}</td><td>${m.jobs + m.directBooked}</td><td>${state(m)}</td><td>${actions('member', m)}</td></tr>`).join('')}
    </tbody></table>${members.length ? '' : '<div class="empty">No team members found.</div>'}</div>
    <h2>Ambassadors (${ambs.length})</h2><div class="tbl-wrap"><table><thead><tr><th>Name</th><th>Position</th><th>Language</th><th>Team member</th><th>Referrals</th><th>Booked</th><th>Bank</th><th>Status</th><th></th></tr></thead><tbody>
      ${ambs.map((a) => `<tr><td><b>${esc(a.name)}</b><small dir="ltr">${esc(fmtPhone(a.phone))}</small></td><td>${esc(ROLES_EN[a.role] || '')}</td><td>${esc((TEAM_LANGS.find((l) => l.id === a.lang) || {}).en || '')}</td><td>${esc(memById(D, a.memberId).name || '')}</td><td>${a.refs}</td><td>${a.jobs}</td><td>${a.bankOnFile ? '<span class="badge st-done">On file</span>' : '<span class="badge st-booked">Missing</span>'}</td><td>${state(a)}</td><td>${actions('amb', a)}</td></tr>`).join('')}
    </tbody></table>${ambs.length ? '' : '<div class="empty">No ambassadors found.</div>'}</div>`;
}

function opsSettings(D) {
  const o = ui.ops; const admin = D.me.role === 'admin';
  if (!o.draft) o.draft = JSON.parse(JSON.stringify(D.config));
  const d = o.draft;
  const dirty = JSON.stringify(d) !== JSON.stringify(D.config);
  const dis = admin ? '' : 'disabled';
  const num = (id, label, key, min, step) => `<div class="field"><label for="${id}">${label}</label><input id="${id}" class="inp" type="number" min="${min}" step="${step}" value="${esc(d[key])}" ${dis} data-input="${on((e) => { const v = parseInt(e.target.value, 10); d[key] = Number.isNaN(v) ? min : Math.max(min, v); render(); })}"></div>`;
  const sw1 = (key, label, sub) => `<div class="tg"><span class="t"><b id="tg1-${key}">${label}</b><span>${sub}</span></span><button type="button" class="switch" role="switch" data-k="sw1-${key}" aria-labelledby="tg1-${key}" aria-checked="${!!d[key]}" ${dis} data-click="${on(() => { d[key] = !d[key]; render(); })}"></button></div>`;
  const sw = (group, id, label, sub) => `<div class="tg"><span class="t"><b id="tg-${group}-${id}">${label}</b><span>${sub}</span></span><button type="button" class="switch" role="switch" data-k="sw-${group}-${id}" aria-labelledby="tg-${group}-${id}" aria-checked="${!!d[group][id]}" ${dis} data-click="${on(() => { d[group][id] = !d[group][id]; render(); })}"></button></div>`;
  const save = on(async () => { o.busy = true; render(); try { await api('/ops/config', d); o.draft = null; toast('Settings saved. They apply from now on.'); await loadOps(true); } catch (e) { toast(e.message || 'Could not save.', true); } o.busy = false; render(); });
  const st = o.staff; const pw = o.pw;
  return `<div class="top"><div><h1>Settings</h1><p class="intro">Reward amounts, payouts, checks against misuse and WhatsApp messages. ${admin ? 'Saved changes apply straight away.' : 'Only admins can change these.'}</p></div>
      ${admin ? `<div class="acts">${dirty ? `<button type="button" class="btn ghost sm" data-click="${on(() => { o.draft = null; render(); })}">Discard changes</button>` : ''}<button type="button" class="btn primary sm" ${dirty && !o.busy ? '' : 'disabled'} data-click="${save}">${o.busy ? spin : ''}${dirty ? 'Save changes' : 'Saved'}</button></div>` : ''}</div>
    <div class="panel"><h2>Rewards</h2><div class="settings">
      ${num('ru-r', 'Ambassador reward per booked move (AED)', 'reward', 0, 10)}
      ${num('ru-dr', 'Team member reward per direct referral booked (AED)', 'directReward', 0, 10)}
      ${num('ru-b', 'Team member network bonus (AED)', 'bonus', 0, 10)}
      ${num('ru-p', 'Booked moves from their ambassadors per network bonus', 'per', 1, 1)}
      ${num('ru-d', 'Days a client number stays with whoever referred it first', 'dupeDays', 1, 1)}</div>
      <p class="help">The payment is created when a referral is marked Booked. Changing an amount applies to bookings from now on.</p></div>
    <div class="panel"><h2>Payouts</h2><div>
      ${sw1('autoPayout', 'Create payouts automatically on the 1st of each month', 'Dubai time, for moves booked the month before. Ambassadors get payment work orders. Team members get a bonus added to their salary.')}</div></div>
    <div class="panel"><h2>Checks</h2><div>
      ${sw('rules', 'dupe', 'Block duplicate tenant numbers', `The first ambassador to refer a number keeps it for ${d.dupeDays} days.`)}
      ${sw('rules', 'self', 'Block self-referrals', 'Nobody can refer their own number, and ambassadors cannot refer their team member’s.')}
      ${sw('rules', 'consent', 'Require the tenant consent tick', 'The ambassador confirms the tenant agreed to be contacted. WhatsApp requires this for marketing messages.')}
      ${sw1('strictIban', 'Check that IBANs are real', 'UAE IBANs only, checked against their check digits. Off while testing: any IBAN is accepted.')}</div></div>
    <div class="panel"><h2>WhatsApp through respond.io</h2>
      <div class="row" style="flex-wrap:wrap">${D.respondio.configured ? '<span class="badge st-done">API connected</span>' : '<span class="badge st-lost">API not connected</span>'}${D.respondio.webhook ? '<span class="badge st-done">Webhook token set</span>' : '<span class="badge st-booked">No webhook token</span>'}</div>
      <div>${sw('notify', 'tenant', 'Message the tenant when they are referred', `Template <span class="code-chip">${esc(D.templates.tenant_referral)}</span> with Call me, Send me a quote and Not interested buttons. This is the only WhatsApp template the app sends.`)}</div>
      <div class="field"><label for="ru-sla">Callback promise to tenants</label><input id="ru-sla" class="inp" value="${esc(d.sla)}" ${dis} data-input="${on((e) => { d.sla = e.target.value; render(); })}"><span class="help">Used on the tenant page and in WhatsApp follow-ups, for example “within 2 working hours”.</span></div>
      <p class="help">Webhook URL for respond.io: <span class="code-chip">${esc(D.appUrl)}/webhooks/respondio/&lt;WEBHOOK_TOKEN&gt;</span>. The token is in Render under Environment.</p></div>
    ${admin ? `<div class="panel"><h2>Testing: clear records</h2>
      <p class="small">Deletes all referrals, payment work orders, salary bonuses, opt-outs and activity. Use it to start again after testing. It can’t be undone.</p>
      <label class="consent"><input id="clr-people" type="checkbox"><span>Also delete all team members and ambassadors</span></label>
      <button type="button" class="btn danger sm" style="align-self:flex-start" data-k="clear-all" data-click="${on(() => {
        const people = !!(document.getElementById('clr-people') || {}).checked;
        ui.modal = { title: people ? 'Clear all records and people?' : 'Clear all referrals and payouts?',
          body: `<p>This deletes ${plural(D.referrals.length, 'referral', 'referrals')} and ${plural(D.payouts.length, 'payout', 'payouts')}${people ? `, plus ${plural(D.members.length, 'team member', 'team members')} and ${plural(D.ambassadors.length, 'ambassador', 'ambassadors')}` : ''}. Ops staff accounts and settings stay.</p><div class="field"><label for="clr-confirm">Type DELETE to confirm</label><input id="clr-confirm" class="inp sm" autocomplete="off"></div>`,
          actions: [{ label: 'Cancel' }, { label: 'Clear records', primary: true, run: async () => {
            const v = ((document.getElementById('clr-confirm') || {}).value || '').trim();
            try { await api('/ops/clear', { confirm: v, people }); toast('Records cleared.'); await loadOps(true); } catch (e) { toast(e.message || 'Could not clear.', true); } } }] };
        render(); })}">${ic('trash', 18)}Clear records</button></div>` : ''}
    ${admin ? `<div class="panel"><h2>Ops staff</h2>
      <div class="tbl-wrap"><table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th></th></tr></thead><tbody>${D.staff.map((u) => `<tr><td><b>${esc(u.name)}</b></td><td>${esc(u.email)}</td><td>${esc(u.role)}${u.active ? '' : ', inactive'}</td><td>${u.id === D.me.id ? '<span class="muted xs">You</span>' : `<button type="button" class="btn ghost xs" data-click="${run(() => api('/ops/staff/' + u.id + '/active', { active: !u.active }), u.active ? u.name + ' can no longer log in.' : u.name + ' can log in again.')}">${u.active ? 'Deactivate' : 'Activate'}</button>`}</td></tr>`).join('')}</tbody></table></div>
      <div class="settings">
        <div class="field"><label for="sf-n">Name</label><input id="sf-n" class="inp" value="${esc(st.name)}" data-input="${on((e) => { st.name = e.target.value; render(); })}"></div>
        <div class="field"><label for="sf-e">Email</label><input id="sf-e" class="inp" type="email" value="${esc(st.email)}" data-input="${on((e) => { st.email = e.target.value; render(); })}"></div>
        <div class="field"><label for="sf-p">Temporary password</label><input id="sf-p" class="inp" type="text" autocomplete="off" value="${esc(st.password)}" data-input="${on((e) => { st.password = e.target.value; render(); })}"><span class="help">At least 10 characters. Ask them to change it after their first login.</span></div>
        <div class="field"><label for="sf-r">Role</label><select id="sf-r" class="inp" data-change="${on((e) => { st.role = e.target.value; })}"><option value="staff" ${st.role === 'staff' ? 'selected' : ''}>Staff: work referrals and payouts</option><option value="admin" ${st.role === 'admin' ? 'selected' : ''}>Admin: also change settings and staff</option></select></div></div>
      <button type="button" class="btn secondary sm" style="align-self:flex-start" ${st.name.trim() && st.email.trim() && st.password.length >= 10 ? '' : 'disabled'} data-click="${run(async () => { await api('/ops/staff', st); o.staff = { name: '', email: '', password: '', role: 'staff' }; }, 'Staff account created.')}">Add staff account</button></div>` : ''}
    <div class="panel"><h2>Your password</h2><div class="settings">
      <div class="field"><label for="pw-c">Current password</label><input id="pw-c" class="inp" type="password" autocomplete="current-password" value="${esc(pw.current)}" data-input="${on((e) => { pw.current = e.target.value; render(); })}"></div>
      <div class="field"><label for="pw-n">New password</label><input id="pw-n" class="inp" type="password" autocomplete="new-password" value="${esc(pw.next)}" data-input="${on((e) => { pw.next = e.target.value; render(); })}"><span class="help">At least 10 characters.</span></div></div>
      <button type="button" class="btn secondary sm" style="align-self:flex-start" ${pw.current && pw.next.length >= 10 ? '' : 'disabled'} data-click="${run(async () => { await api('/ops/password', pw); o.pw = { current: '', next: '' }; }, 'Password changed.')}">Change password</button></div>`;
}

route();

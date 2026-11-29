/**
 * worker.js — Cloudflare Worker untuk Kooala.inc Virtual Office (frontend tetap di GitHub Pages).
 *
 * Satu Worker, paket GRATIS, melayani:
 *  1. Proxy Gemini  : POST /gemini/<model>:generateContent  (API key Gemini hanya ada di secret Worker)
 *  2. Data nasabah  : GET/PUT /api/clients                  (D1)
 *  3. Reminder Mili : GET /api/reminders, POST /api/reminders/ack, POST /api/cron/run (D1)
 *  4. Web Push      : POST/DELETE /api/push/subscribe, POST /api/push/test  + Cron harian (notifikasi saat aplikasi tertutup)
 *  5. Google Sheets : POST /api/sheets/read                 (service account read-only; Sheet TIDAK perlu dipublikasikan)
 *  6. Bhola         : _office.agent = "bhola" → Google Search dipaksa site:prudentialsyariah.co.id + penyaring sumber resmi
 *
 * Semua endpoint (kecuali GET / dan OPTIONS) wajib header X-Office-Pin yang cocok dengan secret OFFICE_PIN.
 *
 * Secret / variabel (lihat PANDUAN-CLOUDFLARE.md):
 *   GEMINI_API_KEY (secret)      OFFICE_PIN (secret)
 *   ALLOWED_ORIGIN (var)         contoh: https://username.github.io  (boleh beberapa, dipisah koma)
 *   DB (binding D1)
 *   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY (secret) + VAPID_SUBJECT (var, mis. mailto:anda@email.com)   → push
 *   GOOGLE_SERVICE_ACCOUNT (secret, isi file JSON service account)                                    → Google Sheets
 *   Opsional: RATE_PER_MIN (default 30), DAILY_LIMIT (default 800), REMIND_DAYS (default 2)
 */

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const OFFICIAL_DOMAIN = 'prudentialsyariah.co.id';
const OFFICIAL_RE = /(^|\.)prudentialsyariah\.co\.id$/i;
const TZ = 'Asia/Jakarta';
const MAX_BODY = 1.5 * 1024 * 1024;     // gambar referensi (base64) ikut masuk
const MAX_OUT_TOKENS = 8192;
const DEFAULT_OUT_TOKENS = 1024;      // bila klien tak mengirim batas output → hemat token
const LIM = { contents: 8, part: 12000, total: 60000, system: 20000 };   // pertahanan kedua terhadap 413/pembengkakan konteks

/* ---------- util umum ---------- */
function cors(request, env) {
  const allow = String(env.ALLOWED_ORIGIN || '*').trim();
  const list = allow.split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
  const origin = request.headers.get('Origin') || '';
  const value = allow === '*' ? '*' : list.includes(origin) ? origin : list[0] || '*';
  return {
    'Access-Control-Allow-Origin': value,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Office-Pin',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin'
  };
}
function reply(request, env, body, status) {
  return new Response(JSON.stringify(body), { status: status || 200, headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, cors(request, env)) });
}
const err = (request, env, msg, status) => reply(request, env, { error: msg }, status || 400);

async function sha256(s) { return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(s)))); }
async function pinMatches(given, expected) {            // perbandingan waktu-konstan
  if (!given || !expected) return false;
  const [a, b] = await Promise.all([sha256(given), sha256(expected)]);
  let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}
const b64u = (buf) => { let s = ''; new Uint8Array(buf).forEach((c) => { s += String.fromCharCode(c); }); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const b64uToBytes = (s) => { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; const r = atob(s), u = new Uint8Array(r.length); for (let i = 0; i < r.length; i++) u[i] = r.charCodeAt(i); return u; };
const b64uStr = (s) => b64u(new TextEncoder().encode(s));

/* ---------- tanggal Asia/Jakarta ---------- */
function todayISO(d) {
  const p = {}; new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d || new Date()).forEach((x) => { p[x.type] = x.value; });
  return p.year + '-' + p.month + '-' + p.day;
}
const dayNum = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? Math.round(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000) : null; };
const isoFromDay = (n) => new Date(n * 86400000).toISOString().slice(0, 10);
const rkey = (nama, polis, due) => [nama, polis, due].map((s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ')).join('|');

/* ---------- pembatasan request (D1 bila ada, jika tidak memori isolate) ---------- */
const mem = new Map();
async function bump(env, key, windowSec) {
  const now = Math.floor(Date.now() / 1000);
  if (env.DB) {
    try {
      const r = await env.DB.prepare('INSERT INTO rate(k,n,exp) VALUES(?1,1,?2) ON CONFLICT(k) DO UPDATE SET n = CASE WHEN exp < ?3 THEN 1 ELSE n+1 END, exp = CASE WHEN exp < ?3 THEN ?2 ELSE exp END RETURNING n')
        .bind(key, now + windowSec, now).first();
      return r ? r.n : 1;
    } catch (e) { /* tabel belum dibuat → pakai memori */ }
  }
  const m = mem.get(key);
  if (!m || m.exp < now) { mem.set(key, { n: 1, exp: now + windowSec }); return 1; }
  m.n++; return m.n;
}
async function peek(env, key) {
  const now = Math.floor(Date.now() / 1000);
  if (env.DB) { try { const r = await env.DB.prepare('SELECT n FROM rate WHERE k=?1 AND exp>=?2').bind(key, now).first(); return r ? r.n : 0; } catch (e) { /* noop */ } }
  const m = mem.get(key); return m && m.exp >= now ? m.n : 0;
}

/* ---------- Gemini ---------- */
const ALLOWED_TOOLS = ['googleSearch', 'urlContext'];
function hostOf(u) { try { return new URL(u).hostname; } catch (e) { return ''; } }

function trimGemini(body) {                                          // klien sudah memangkas; ini jaring pengaman bila ada klien lama/bug
  const clip = (s, n) => (typeof s === 'string' && s.length > n ? s.slice(0, n - 1) + '…' : s);
  if (Array.isArray(body.contents) && body.contents.length > LIM.contents) body.contents = body.contents.slice(-LIM.contents);
  while (body.contents.length > 1 && body.contents[0].role !== 'user') body.contents.shift();
  body.contents.forEach((c) => (c.parts || []).forEach((p) => { if (typeof p.text === 'string') p.text = clip(p.text, LIM.part); }));
  const sp = body.systemInstruction && body.systemInstruction.parts && body.systemInstruction.parts[0];
  if (sp && typeof sp.text === 'string') sp.text = clip(sp.text, LIM.system);
}
function textSize(body) {
  let n = 0; [].concat(body.contents || []).forEach((c) => (c.parts || []).forEach((p) => { if (typeof p.text === 'string') n += p.text.length; }));
  const sp = body.systemInstruction && body.systemInstruction.parts && body.systemInstruction.parts[0]; if (sp && sp.text) n += sp.text.length;
  return n;
}
function prepareGemini(body) {
  const meta = body._office || {}; delete body._office;
  if (Array.isArray(body.tools)) body.tools = body.tools.filter((t) => t && ALLOWED_TOOLS.some((k) => k in t));
  body.generationConfig = Object.assign({}, body.generationConfig);
  body.generationConfig.maxOutputTokens = Math.min(Number(body.generationConfig.maxOutputTokens) || DEFAULT_OUT_TOKENS, MAX_OUT_TOKENS);
  if (meta.agent === 'bhola') {
    // Google Search grounding tidak bisa dibatasi ke satu domain lewat API → paksa lewat instruksi site: + saring sumber setelahnya
    const lastUser = [].concat(body.contents || []).reverse().find((c) => c.role === 'user');
    const lastText = lastUser ? (lastUser.parts || []).map((p) => p.text || '').join(' ') : '';
    body.tools = [{ googleSearch: {} }];
    if (new RegExp('https?://[^\\s]*' + OFFICIAL_DOMAIN.replace(/\./g, '\\.'), 'i').test(lastText)) body.tools.push({ urlContext: {} });
    const rule = 'ATURAN PENCARIAN RESMI (WAJIB): setiap pencarian web harus memakai operator "site:' + OFFICIAL_DOMAIN + '" (contoh: site:' + OFFICIAL_DOMAIN + ' manfaat produk kesehatan). ' +
      'Fakta produk (manfaat, premi/kontribusi, syarat, pengecualian, masa tunggu, batas manfaat) hanya boleh bersumber dari domain ' + OFFICIAL_DOMAIN + ' atau pustaka internal Bos. ' +
      'Jangan memakai blog, agen, forum, atau media lain sebagai dasar fakta produk. Jika tidak ada hasil dari domain resmi, katakan terus terang bahwa informasinya tidak ditemukan.';
    const sys = (body.systemInstruction && body.systemInstruction.parts && body.systemInstruction.parts[0] && body.systemInstruction.parts[0].text) || '';
    body.systemInstruction = { parts: [{ text: (sys ? sys + '\n\n' : '') + rule }] };
  }
  return meta;
}
function officialReport(j) {
  const c = j && j.candidates && j.candidates[0], official = [], other = [], seen = {};
  ((c && c.groundingMetadata && c.groundingMetadata.groundingChunks) || []).forEach((ch) => {
    const w = ch && ch.web; if (!w) return;
    const dom = String(w.title || '').trim() || hostOf(w.uri);       // untuk Google Search, "title" berisi nama domain sumber
    const k = dom + '|' + w.uri; if (seen[k]) return; seen[k] = 1;
    (OFFICIAL_RE.test(dom) || OFFICIAL_RE.test(hostOf(w.uri)) ? official : other).push({ title: dom, uri: w.uri });
  });
  ((c && c.urlContextMetadata && c.urlContextMetadata.urlMetadata) || []).forEach((u) => {
    if (u && u.retrievedUrl && OFFICIAL_RE.test(hostOf(u.retrievedUrl)) && !official.some((o) => o.uri === u.retrievedUrl)) official.push({ title: hostOf(u.retrievedUrl), uri: u.retrievedUrl });
  });
  return { official, other, verdict: official.length ? (other.length ? 'mixed' : 'official') : 'none', domain: OFFICIAL_DOMAIN };
}
async function handleGemini(request, env, model) {
  if (!env.GEMINI_API_KEY) return err(request, env, 'Server belum dikonfigurasi: GEMINI_API_KEY belum diisi di Cloudflare.', 500);
  if (!/^gemini-[a-z0-9.\-]+$/i.test(model)) return err(request, env, 'Nama model tidak valid (harus diawali "gemini-").', 400);
  let body; try { body = await request.json(); } catch (e) { return err(request, env, 'Body harus JSON yang valid.', 400); }
  if (!body || !Array.isArray(body.contents) || !body.contents.length) return err(request, env, 'contents wajib berupa array yang tidak kosong.', 400);
  trimGemini(body);
  if (textSize(body) > LIM.total) return err(request, env, 'Permintaan terlalu besar (413). Persingkat pesan/lampiran lalu kirim ulang — tidak dicoba ulang otomatis.', 413);
  const meta = prepareGemini(body);
  const res = await fetch(GEMINI_BASE + '/' + model + ':generateContent', { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY }, body: JSON.stringify(body) });
  const text = await res.text();
  let j = null; try { j = JSON.parse(text); } catch (e) { /* biarkan */ }
  if (!j) return err(request, env, 'Balasan Gemini bukan JSON yang valid (' + res.status + ').', 502);
  if (res.ok && meta.agent === 'bhola') j._office = officialReport(j);
  return reply(request, env, j, res.status);
}

/* ---------- D1: klien & reminder ---------- */
async function loadClients(env) {
  if (!env.DB) throw new Error('D1 (binding DB) belum dipasang.');
  const r = await env.DB.prepare('SELECT nama, polis, jatuh_tempo, jenis_reminder, catatan FROM clients ORDER BY jatuh_tempo').all();
  return r.results || [];
}
async function activeReminders(env, today) {
  const days = Number(env.REMIND_DAYS || 2), t = dayNum(today);
  const clients = await loadClients(env);
  const acks = {}; ((await env.DB.prepare('SELECT rkey FROM acks').all()).results || []).forEach((a) => { acks[a.rkey] = 1; });
  const items = [];
  clients.forEach((c) => {
    const due = dayNum(c.jatuh_tempo); if (due == null) return;
    const key = rkey(c.nama, c.polis, c.jatuh_tempo);
    if (acks[key]) return;
    if (t >= due - days && t <= due + 30) items.push({ key, nama: c.nama, polis: c.polis, jatuh_tempo: c.jatuh_tempo, jenis_reminder: c.jenis_reminder, catatan: c.catatan, days: due - t, remind_on: isoFromDay(due - days) });
  });
  items.sort((a, b) => a.days - b.days);
  return items;
}
async function putClients(env, list) {
  const rows = (Array.isArray(list) ? list : []).slice(0, 2000).map((c) => [String(c.nama || '').slice(0, 120), String(c.polis || '').slice(0, 60), /^\d{4}-\d{2}-\d{2}$/.test(c.jatuh_tempo || '') ? c.jatuh_tempo : '', String(c.jenis_reminder || '').slice(0, 80), String(c.catatan || '').slice(0, 400)]).filter((r) => r[0] || r[1]);
  await env.DB.prepare('DELETE FROM clients').run();
  for (let i = 0; i < rows.length; i += 50) {
    await env.DB.batch(rows.slice(i, i + 50).map((r) => env.DB.prepare('INSERT INTO clients(nama,polis,jatuh_tempo,jenis_reminder,catatan) VALUES(?1,?2,?3,?4,?5)').bind(...r)));
  }
  return rows.length;
}

/* ---------- Web Push (VAPID, tanpa payload) ---------- */
let vapidKeyCache = null;
async function vapidJwt(env, audience) {
  if (!vapidKeyCache) {
    const pub = b64uToBytes(env.VAPID_PUBLIC_KEY);
    vapidKeyCache = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)), d: env.VAPID_PRIVATE_KEY, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  }
  const head = b64uStr(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64uStr(JSON.stringify({ aud: audience, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: env.VAPID_SUBJECT || 'mailto:admin@example.com' }));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, vapidKeyCache, new TextEncoder().encode(head + '.' + claims));
  return head + '.' + claims + '.' + b64u(sig);
}
async function sendPushAll(env) {
  if (!env.DB || !env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return { sent: 0, failed: 0, skipped: 'VAPID/D1 belum dikonfigurasi' };
  const subs = (await env.DB.prepare('SELECT endpoint FROM push_subs').all()).results || [];
  let sent = 0, failed = 0;
  for (const s of subs) {
    try {
      const jwt = await vapidJwt(env, new URL(s.endpoint).origin);
      const r = await fetch(s.endpoint, { method: 'POST', headers: { Authorization: 'vapid t=' + jwt + ', k=' + env.VAPID_PUBLIC_KEY, TTL: '86400', Urgency: 'high', 'Content-Length': '0' } });
      if (r.status === 404 || r.status === 410) { await env.DB.prepare('DELETE FROM push_subs WHERE endpoint=?1').bind(s.endpoint).run(); failed++; }
      else if (r.ok) sent++; else failed++;
    } catch (e) { failed++; }
  }
  return { sent, failed };
}

async function runDaily(env) {
  if (!env.DB) return { skipped: 'D1 belum dipasang' };
  const items = await activeReminders(env, todayISO());
  const push = items.length ? await sendPushAll(env) : { sent: 0, failed: 0 };
  return { today: todayISO(), active: items.length, push };
}

/* ---------- Google Sheets via service account (read-only) ---------- */
let gTok = null;
async function googleToken(env) {
  if (gTok && gTok.exp > Date.now() + 60000) return gTok.value;
  if (!env.GOOGLE_SERVICE_ACCOUNT) throw new Error('GOOGLE_SERVICE_ACCOUNT belum diisi di Cloudflare.');
  const sa = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT);
  const pem = String(sa.private_key || '').replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '');
  const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(pem), (c) => c.charCodeAt(0)), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const now = Math.floor(Date.now() / 1000);
  const head = b64uStr(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64uStr(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/spreadsheets.readonly', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(head + '.' + claims));
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') + '&assertion=' + head + '.' + claims + '.' + b64u(sig) });
  const j = await r.json();
  if (!j.access_token) throw new Error('Gagal mendapat token Google: ' + (j.error_description || j.error || r.status));
  gTok = { value: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return gTok.value;
}
async function readSheet(env, id, range) {
  const t = await googleToken(env);
  const r = await fetch('https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(id) + '/values/' + encodeURIComponent(range || 'A1:E2000') + '?valueRenderOption=FORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING', { headers: { Authorization: 'Bearer ' + t } });
  const j = await r.json();
  if (!r.ok) throw new Error((j.error && j.error.message) || 'Sheets error ' + r.status);
  return j.values || [];
}

/* ---------- router ---------- */
async function route(request, env) {
  const url = new URL(request.url), path = url.pathname.replace(/\/+$/, '') || '/', method = request.method;
  if (method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(request, env) });
  if (path === '/' && method === 'GET') return reply(request, env, { ok: true, service: 'kooala-office-worker' });

  // --- PIN + pembatasan ---
  if (!env.OFFICE_PIN) return err(request, env, 'Server belum dikonfigurasi: OFFICE_PIN belum diisi di Cloudflare.', 500);
  const ip = request.headers.get('CF-Connecting-IP') || 'x';
  if ((await peek(env, 'bad:' + ip)) >= 8) return err(request, env, 'Terlalu banyak PIN salah. Coba lagi 15 menit lagi.', 429);
  if (!(await pinMatches(request.headers.get('X-Office-Pin') || '', env.OFFICE_PIN))) { await bump(env, 'bad:' + ip, 900); return err(request, env, 'PIN kantor salah atau belum diisi.', 401); }
  if ((await bump(env, 'min:' + ip + ':' + Math.floor(Date.now() / 60000), 120)) > Number(env.RATE_PER_MIN || 30)) return err(request, env, 'Terlalu banyak permintaan. Tunggu sebentar.', 429);
  if (Number(request.headers.get('Content-Length') || 0) > MAX_BODY) return err(request, env, 'Payload terlalu besar.', 413);

  if (path === '/api/ping') return reply(request, env, { ok: true, pin: 'valid', d1: !!env.DB, push: !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY), sheets: !!env.GOOGLE_SERVICE_ACCOUNT, vapidPublicKey: env.VAPID_PUBLIC_KEY || '', today: todayISO() });

  const g = /^\/gemini\/([^/:]+):generateContent$/.exec(path);
  if (g && method === 'POST') {
    if ((await bump(env, 'day:' + todayISO(), 90000)) > Number(env.DAILY_LIMIT || 800)) return err(request, env, 'Batas panggilan AI harian tercapai. Coba lagi besok.', 429);
    return handleGemini(request, env, decodeURIComponent(g[1]));
  }

  try {
    if (path === '/api/clients') {
      if (method === 'GET') return reply(request, env, { clients: await loadClients(env) });
      if (method === 'PUT') { const b = await request.json(); return reply(request, env, { ok: true, saved: await putClients(env, b.clients) }); }
    }
    if (path === '/api/reminders' && method === 'GET') { const today = todayISO(); return reply(request, env, { today, items: await activeReminders(env, today) }); }
    if (path === '/api/reminders/ack' && method === 'POST') {
      const b = await request.json(); let keys = Array.isArray(b.keys) ? b.keys : [];
      if (b.all) keys = (await activeReminders(env, todayISO())).map((x) => x.key);
      const now = Date.now();
      for (const k of keys.slice(0, 500)) await env.DB.prepare('INSERT OR IGNORE INTO acks(rkey, acked_at) VALUES(?1,?2)').bind(String(k).slice(0, 400), now).run();
      return reply(request, env, { ok: true, acked: keys.length });
    }
    if (path === '/api/cron/run' && method === 'POST') return reply(request, env, await runDaily(env));       // uji reminder manual
    if (path === '/api/push/subscribe') {
      if (method === 'POST') { const b = await request.json(); const ep = b && b.subscription && b.subscription.endpoint; if (!/^https:\/\//.test(ep || '')) return err(request, env, 'Subscription tidak valid.', 400); await env.DB.prepare('INSERT OR REPLACE INTO push_subs(endpoint, created) VALUES(?1,?2)').bind(ep, Date.now()).run(); return reply(request, env, { ok: true }); }
      if (method === 'DELETE') { const b = await request.json().catch(() => ({})); if (b.endpoint) await env.DB.prepare('DELETE FROM push_subs WHERE endpoint=?1').bind(b.endpoint).run(); return reply(request, env, { ok: true }); }
    }
    if (path === '/api/push/test' && method === 'POST') return reply(request, env, await sendPushAll(env));
    if (path === '/api/sheets/read' && method === 'POST') {
      const b = await request.json(); const id = String(b.spreadsheetId || '').trim();
      if (!/^[A-Za-z0-9_-]{20,}$/.test(id)) return err(request, env, 'spreadsheetId tidak valid (ambil dari URL Google Sheets).', 400);
      return reply(request, env, { values: await readSheet(env, id, String(b.range || 'A1:E2000').slice(0, 100)) });
    }
  } catch (e) { return err(request, env, (e && e.message) || 'Kesalahan server.', 500); }
  return err(request, env, 'Endpoint tidak ditemukan.', 404);
}

export default {
  async fetch(request, env) {
    try { return await route(request, env); }
    catch (e) { return err(request, env, 'Kesalahan server: ' + ((e && e.message) || 'tidak diketahui'), 500); }
  },
  async scheduled(event, env, ctx) { ctx.waitUntil(runDaily(env)); }
};

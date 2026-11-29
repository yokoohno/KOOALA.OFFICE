/* ai.js — penyedia AI (Claude bawaan / Anthropic / OpenAI-compatible / simulasi), prompt per karyawan, parser hasil */
(function () {
  'use strict';
  const KO = (window.KO = window.KO || {});

  class AIError extends Error {
    constructor(code, message) { super(message); this.code = code; }
  }

  /* ---------- konfigurasi efektif ---------- */
  function effective() {
    const s = KO.store.settings;
    const p = KO.PRESETS.find((x) => x.id === s.provider) || KO.PRESETS[0];
    if (p.proxy) {      // Gemini lewat Cloudflare Worker: key tidak ada di browser; yang dikirim hanya PIN Kantor
      const base = (KO.proxy ? KO.proxy.base() : '');
      const gem = (v, d) => { v = String(v || '').trim(); return /^gemini-[a-z0-9.\-]+$/i.test(v) ? v : d; };   // lewat Worker hanya model gemini-*; nama model provider lain (mis. qwen/Groq) diabaikan → default preset
      return { type: p.type, preset: p, proxy: true, url: base ? base + '/gemini' : '', model: gem(s.model, p.model), taskModel: gem(s.taskModel, p.taskModel), key: '' };
    }
    return { type: p.type, preset: p, url: (s.url || p.url || '').trim(), model: (s.model || p.model || '').trim(), key: (s.key || '').trim() };
  }
  function isApi(type) { return type === 'anthropic' || type === 'openai' || type === 'gemini'; }
  function builtinAvailable() { return !!(window.claude && typeof window.claude.use === 'function'); }

  /* alasan kenapa API belum siap (null bila siap / mode non-API) */
  function notReadyReason() {
    const cfg = effective(), s = KO.store.settings;
    if (cfg.type === 'simulation') return null;
    if (cfg.type === 'builtin') return builtinAvailable() ? null : 'Claude bawaan hanya tersedia di dalam claude.ai.';
    if (!s.allowPaid) return 'Panggilan API berbayar belum diizinkan (aturan: jangan pakai kredit berbayar tanpa izin). Centang izin di ⚙ API.';
    if (cfg.proxy) {
      if (!cfg.url) return 'URL Worker belum diisi (⚙ API → URL Worker, atau PROXY_URL di js/config.js).';
      if (!KO.proxy.pin()) return 'PIN Kantor belum diisi. Tap tombol 🔑 PIN di atas.';
      return cfg.model ? null : 'Nama model belum diisi.';
    }
    if (!cfg.url) return 'Endpoint URL belum diisi.';
    if (!cfg.model) return 'Nama model belum diisi.';
    if (!cfg.key) return 'API key belum diisi.';
    return null;
  }

  /* ---------- GERBANG PANGGILAN: satu panggilan API pada satu waktu, jeda antar-panggilan, cooldown setelah 429, tanpa auto-retry ---------- */
  const GATE = { chain: Promise.resolve(), waiting: 0, active: false, last: 0, cooldownUntil: 0, gapMs: 2500 };
  const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
  function setCooldown(sec) { GATE.cooldownUntil = Math.max(GATE.cooldownUntil, Date.now() + sec * 1000); }
  function cooldownLeft() { return Math.max(0, Math.ceil((GATE.cooldownUntil - Date.now()) / 1000)); }
  function cooldownError() { return new AIError('rate', 'Batas permintaan/kuota API sedang penuh (429). Aplikasi TIDAK mengulang otomatis — tunggu ±' + cooldownLeft() + ' detik, lalu kirim ulang.'); }
  function isBusy() { return GATE.active || GATE.waiting > 0; }
  function gated(fn) {
    if (cooldownLeft() > 0) return Promise.reject(cooldownError());
    GATE.waiting++;
    const run = GATE.chain.then(async () => {
      try {
        if (cooldownLeft() > 0) throw cooldownError();                       // kena 429 saat antre → jangan tembak lagi
        const wait = GATE.last + GATE.gapMs - Date.now(); if (wait > 0) await sleepMs(wait);
        GATE.active = true;
        return await fn();
      } finally { GATE.active = false; GATE.waiting--; GATE.last = Date.now(); if (KO.bus) KO.bus.emit('status'); }
    });
    GATE.chain = run.catch(() => {});
    return run;
  }

  /* ---------- pemangkasan konteks (cegah 413) ---------- */
  const CAP = { keep: 6, msg: 1200, groupLine: 450, taskText: 4000, attach: 6000, chatTotal: 16000, taskTotal: 40000, dedupMs: 2500 };
  function clip(s, n) { s = String(s == null ? '' : s); return s.length <= n ? s : s.slice(0, n - 1).trimEnd() + '…'; }
  function trimContents(msgs, keep, per) { return (msgs || []).slice(-(keep || CAP.keep)).map((m) => ({ role: m.role, content: clip(m.content, per || CAP.msg) })); }
  /* penjaga terakhir sebelum kirim: total karakter (system + pesan) tidak boleh melewati batas */
  function guardSize(req) {
    const cap = req.kind === 'task' ? CAP.taskTotal : CAP.chatTotal;
    let sys = req.system || '', msgs = (req.messages || []).slice();
    const size = () => sys.length + msgs.reduce((n, m) => n + String(m.content).length, 0);
    while (size() > cap && msgs.length > 1) msgs.shift();
    if (size() > cap && msgs.length) { const m = msgs[msgs.length - 1], over = size() - cap; msgs[msgs.length - 1] = { role: m.role, content: clip(m.content, Math.max(800, String(m.content).length - over)) }; }
    if (size() > cap) sys = clip(sys, Math.max(2000, cap - msgs.reduce((n, m) => n + String(m.content).length, 0)));
    return Object.assign({}, req, { system: sys, messages: normalize(msgs) });
  }

  /* ---------- util pesan ---------- */
  function normalize(msgs) {
    const out = [];
    msgs.forEach((m) => {
      if (!m.content || !String(m.content).trim()) return;
      const last = out[out.length - 1];
      if (last && last.role === m.role) last.content += '\n' + m.content; else out.push({ role: m.role, content: String(m.content) });
    });
    while (out.length && out[0].role !== 'user') out.shift();
    if (!out.length) out.push({ role: 'user', content: '(mulai percakapan)' });
    return out;
  }
  function flatten(system, messages) {
    const lines = messages.map((m) => (m.role === 'user' ? 'USER' : 'ASSISTANT') + ': ' + m.content).join('\n\n');
    return system + '\n\n=== PERCAKAPAN ===\n' + lines + '\n\nBalas sekarang (hanya isi balasan, tanpa awalan peran).';
  }
  /* tanggal & waktu nyata (Asia/Jakarta): acuan "hari ini" dan "minggu ini" untuk riset tren */
  const TZ = 'Asia/Jakarta';
  const DAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  function jakartaNow(d) {
    d = d || new Date();
    const p = {}; new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
      .formatToParts(d).forEach((x) => { p[x.type] = x.value; });
    const y = +p.year, mo = +p.month, da = +p.day;
    const cal = new Date(Date.UTC(y, mo - 1, da)), dow = cal.getUTCDay();            // 0 = Minggu
    const mon = new Date(cal); mon.setUTCDate(cal.getUTCDate() - ((dow + 6) % 7));      // Senin minggu ini
    const sun = new Date(mon); sun.setUTCDate(mon.getUTCDate() + 6);
    const th = new Date(cal); th.setUTCDate(cal.getUTCDate() + 3 - ((dow + 6) % 7));    // ISO week: Kamis minggu ini
    const wk1 = new Date(Date.UTC(th.getUTCFullYear(), 0, 4));
    const isoWeek = 1 + Math.round(((th - wk1) / 86400000 - 3 + ((wk1.getUTCDay() + 6) % 7)) / 7);
    const iso = (x) => x.toISOString().slice(0, 10);
    const long = (x) => x.getUTCDate() + ' ' + MONTHS[x.getUTCMonth()] + ' ' + x.getUTCFullYear();
    return {
      currentDate: iso(cal), dayName: DAYS[dow], dateLong: DAYS[dow] + ', ' + long(cal),
      currentTime: p.hour + ':' + p.minute, currentDateTime: iso(cal) + 'T' + p.hour + ':' + p.minute + ':' + p.second + '+07:00',
      currentWeek: 'Minggu ke-' + isoWeek + ' ' + th.getUTCFullYear() + ' (' + long(mon) + ' – ' + long(sun) + ')',
      weekStart: iso(mon), weekEnd: iso(sun), isoWeek, timezone: TZ
    };
  }
  const RESEARCH_INSTRUCTION = 'Kamu Trend Researcher & Ideator Kooala. Untuk permintaan ide/tren: WAJIB pakai tool pencarian web/berita/tren yang tersedia untuk memverifikasi apa yang viral HARI INI (currentDate) atau MINGGU INI (weekStart–weekEnd) di portal berita Indonesia (nasional, ekonomi, gaya hidup, kesehatan, biaya medis, harga, finansial anak muda/keluarga, kebijakan baru) dan media sosial (Threads, X/Twitter, TikTok, Instagram Reels, Google Trends Indonesia). Sebut sumber + tanggal tiap tren. DILARANG mengarang berita/angka/isu viral. Jika pencarian gagal atau terbatas, katakan terus terang dan pakai sudut evergreen. Jembatani ke literasi keuangan/proteksi/ketenangan pikiran tanpa fear-mongering dan tanpa hard-selling. Format output: Ringkasan Tren (hari ini/minggu ini) -> 3 Angle -> Split Brief (BRIEF VIDEO + BRIEF KOMIK 4-5 PANEL).';
  function timeContext() {
    const m = KO.clock.nowMinutes();
    const st = KO.clock.status(m);
    const j = jakartaNow();
    return 'KONTEKS WAKTU: hari ini ' + j.dateLong + ', ' + j.currentTime + ' WIB (' + TZ + '); ' + j.currentWeek + '. Status kantor: ' + KO.clock.fmt(m) + ' (' + st.label + '). Jam operasional kantor 05:00–22:00, istirahat 12:00–12:30.';
  }

  /* ---------- system prompt ---------- */
  /* ringkasan task tim dari data aplikasi (untuk Mili mengecek progres tanpa mengarang) */
  function teamStatus() {
    const tasks = KO.store.state.tasks;
    const rows = KO.TEAM.filter((e) => e.id !== 'mili').map((e) => {
      const t = tasks.filter((x) => x.emp === e.id), c = (st) => t.filter((x) => x.status === st).length;
      return '- ' + e.name + ': antre ' + c('queued') + ', dikerjakan ' + c('working') + ', selesai ' + c('done') + ', gagal ' + c('failed');
    });
    return 'STATUS TASK TIM (data aplikasi saat ini; deadline belum dicatat di aplikasi):\n' + (tasks.length ? rows.join('\n') : 'Belum ada task sama sekali.');
  }
  const rosterShort = () => KO.TEAM.map((e) => e.name + ' (' + e.role + ')').join('; ');
  /* o.lite = chat/group (prompt inti saja); o.query = teks yang dipakai memilih potongan Data Tim yang relevan */
  function systemFor(emp, o) {
    o = o || {};
    const web = emp.id === 'bhola' ? (webForBhola() ? 'AKSES WEB AKTIF: kamu bisa mencari di domain resmi prudentialsyariah.co.id (hasil disaring ke sumber resmi). Selalu tampilkan sumber; bila tidak ada sumber resmi, katakan terus terang.' : 'AKSES WEB TIDAK AKTIF saat ini (butuh preset "Gemini via Cloudflare Worker"): jawab hanya dari pustaka internal "Data Tim", dan katakan bila informasi tidak ada.') : null;
    const bh = emp.id === 'bhola';                                         // Bhola: prompt ringkas (tanpa blok visual/maskot/roster panjang), baik chat maupun task
    const ctx = KO.data ? KO.data.contextFor(emp.id, { query: o.query || '', budget: o.lite ? 4000 : 10000, rows: o.lite ? 30 : 80 }) : null;
    return [bh ? KO.PROMPT_BHOLA : o.lite ? KO.PROMPT_LITE : KO.DOCS.base,
      bh ? null : (o.lite ? 'TIM: ' + rosterShort() : KO.rosterText()), bh ? null : KO.DOCS.roles[emp.id], bh ? null : KO.DOCS.persona[emp.id], web, ctx,
      emp.id === 'mili' ? teamStatus() : null, emp.id === 'mili' && KO.reminders ? KO.reminders.contextFor('mili') : null, timeContext()].filter(Boolean).join('\n\n');
  }
  function chatSystem(emp, group, query) {
    const extra = group
      ? 'Ini GROUP CHAT tim (' + KO.TEAM.map((e) => e.name).join(', ') + ', dan Bos). Kamu membalas HANYA sebagai ' + emp.name + '. Jangan mengulang jawaban rekan lain; tambahkan sudut pandang perananmu.'
      : 'Ini chat pribadi antara Bos dan ' + emp.name + '.';
    return systemFor(emp, { lite: true, query }) + '\n\n' + extra +
      '\nBalas singkat (1–4 kalimat), teks biasa tanpa markdown berat, ikuti bahasa Bos (Indonesia kasual atau Inggris). Jangan awali dengan namamu sendiri. Jika Bos butuh hasil panjang (ide/naskah/produksi/QC), sarankan memakai tab Task.';
  }

  /* ---------- builder request ---------- */
  function chatRequest(emp, history) {
    const msgs = trimContents(history.filter((m) => m.from === 'boss' || m.from === emp.id)
      .map((m) => ({ role: m.from === 'boss' ? 'user' : 'assistant', content: m.text })), CAP.keep, CAP.msg);       // maks 6 pesan terakhir, ≤1200 karakter per pesan
    const last = [...history].reverse().find((m) => m.from === 'boss');
    return { emp: emp.id, kind: 'chat', system: chatSystem(emp, false, last ? last.text : ''), messages: normalize(msgs), maxTokens: 900, sim: () => simChat(emp, last ? last.text : '') };
  }
  function groupRequest(emp, history) {
    const recent = history.filter((m) => m.from !== 'sys').slice(-CAP.keep);
    const lines = recent.map((m) => (m.from === 'boss' ? 'Bos' : (KO.byId(m.from) || { name: m.from }).name) + ': ' + clip(m.text, CAP.groupLine)).join('\n');
    const content = 'Obrolan grup terakhir:\n' + lines + '\n\nGiliranmu: balas pesan Bos terakhir sebagai ' + emp.name + ' (' + emp.role + ').';
    const last = [...recent].reverse().find((m) => m.from === 'boss');
    return { emp: emp.id, kind: 'group', system: chatSystem(emp, true, last ? last.text : ''), messages: [{ role: 'user', content }], maxTokens: 900, sim: () => simChat(emp, last ? last.text : '') };
  }
  function taskRequest(emp, task, attach) {
    const kindHelp = KO.DOCS.kinds[task.kind] || '';
    const att = attach ? '\n\nMATERI LAMPIRAN (hasil sebelumnya dari ' + (KO.byId(attach.emp) || {}).name + ' — ' + attach.title + '):\n"""\n' + clip(attach.body, CAP.attach) + '\n"""' : '';
    const trendHint = task.kind === 'idea' ? '\nCari/verifikasi tren HARI INI / MINGGU INI (lihat KONTEKS WAKTU) bila Bos meminta ide viral/tren; ikuti aturan anti-halusinasi.' : '';
    const fmt = task.kind === 'comic' ? 'Format produksi: Komik 4–5 panel (karakter mili / @kooala.inc).'
      : task.kind === 'video' ? 'Format produksi: Konten Video.' : '';
    const content = 'TASK DARI BOS:\n"""\n' + clip(task.text, CAP.taskText) + '\n"""' + att + '\n\n' + fmt + '\n' + kindHelp + trendHint +
      '\n\nKerjakan sekarang. Tulis hasilnya langsung (bukan percakapan), dalam Bahasa Indonesia kasual sesuai STYLE.md kecuali task meminta lain. Baris pertama harus "JUDUL: ...". Ingat: jangan mengarang fakta/angka/sumber.';
    return { emp: emp.id, kind: 'task', system: systemFor(emp, { query: task.text + ' ' + (attach ? attach.title : '') }), messages: [{ role: 'user', content }], maxTokens: 3500, sim: () => simDeliverable(emp, task, attach) };
  }

  /* ---------- panggilan nyata ---------- */
  function withTimeout(ms, outer) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms);
    if (outer) outer.addEventListener('abort', () => ctl.abort());
    return { signal: ctl.signal, done: () => clearTimeout(t) };
  }
  function httpError(status, body, retrySec) {
    let detail = '';
    try { const j = JSON.parse(body); detail = (j.error && (j.error.message || j.error)) || j.message || ''; } catch (e) { detail = (body || '').slice(0, 120); }
    if (typeof detail !== 'string') detail = JSON.stringify(detail).slice(0, 120);
    if (status === 401 || status === 403) return new AIError('auth', 'API key ditolak (' + status + '). Periksa key, endpoint, dan izin akun. ' + detail);
    if (status === 404) return new AIError('notfound', 'Endpoint atau model tidak ditemukan (404). Periksa URL dan nama model. ' + detail);
    if (status === 429) { const w = retrySec > 0 && retrySec <= 600 ? Math.ceil(retrySec) : 60; setCooldown(w); return new AIError('rate', 'Batas permintaan/kuota penyedia tercapai (429). Aplikasi TIDAK mengulang otomatis — tunggu ±' + w + ' detik lalu kirim ulang. ' + detail); }
    if (status === 413) return new AIError('toolarge', 'Permintaan terlalu besar (413). Tidak dicoba ulang otomatis. Persingkat pesan/lampiran atau mulai topik baru. ' + detail);
    if (status >= 500) return new AIError('server', 'Server penyedia sedang bermasalah (' + status + '). Coba lagi sebentar lagi.');
    return new AIError('http', 'Permintaan ditolak (' + status + '). ' + detail);
  }
  function humanize(err) {
    if (err instanceof AIError) return err.message;
    if (err && err.name === 'AbortError') return 'Waktu habis (timeout) — penyedia tidak merespons.';
    if (err && err.code === 'not_granted') return 'Izin Claude bawaan ditolak.';
    if (err && err.code === 'rate_limited') return 'Claude bawaan sedang dibatasi (rate limit). Coba lagi nanti.';
    if (err instanceof TypeError) return 'Tidak bisa terhubung ke endpoint. Periksa internet, URL, atau izin CORS dari penyedia (beberapa penyedia memblokir panggilan langsung dari browser).';
    return (err && err.message) || 'Terjadi kesalahan tidak dikenal.';
  }

  async function callBuiltin(req, signal) {
    if (!builtinAvailable()) throw new AIError('unavailable', 'Claude bawaan hanya tersedia di dalam claude.ai.');
    const sample = await window.claude.use('sample');
    if (!sample) throw new AIError('unavailable', 'Claude bawaan tidak aktif di tampilan ini.');
    const r = await sample(flatten(req.system, req.messages), { cache: false, modelTier: 'default', signal });
    return r.text + (r.truncated ? '\n\n[⚠ Jawaban terpotong]' : '');
  }
  async function callAnthropic(cfg, req, signal) {
    const res = await fetch(cfg.url, {
      method: 'POST', signal,
      headers: {
        'content-type': 'application/json', 'x-api-key': cfg.key, 'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true'
      },
      body: JSON.stringify({ model: cfg.model, max_tokens: req.maxTokens || 1500, system: req.system, messages: req.messages })
    });
    const raw = await res.text();
    if (!res.ok) throw httpError(res.status, raw);
    let j; try { j = JSON.parse(raw); } catch (e) { throw new AIError('parse', 'Balasan API bukan JSON yang valid.'); }
    const text = (j.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
    if (!text) throw new AIError('empty', 'API membalas kosong.');
    return text;
  }
  /* ---------- Google AI Studio (Gemini): chat, task + Google Search (Lennon), gambar komik (Paul) ---------- */
  function geminiBase(cfg) { return (cfg.url || 'https://generativelanguage.googleapis.com/v1beta/models').replace(/\/+$/, '').replace(/:generateContent.*$/, ''); }
  function geminiUrl(cfg, model) {
    const u = geminiBase(cfg) + '/' + encodeURIComponent(model) + ':generateContent';
    return cfg.proxy ? u : u + '?key=' + encodeURIComponent(cfg.key);
  }
  function geminiHeaders(cfg) { return cfg.proxy ? { 'content-type': 'application/json', 'X-Office-Pin': KO.proxy.pin() } : { 'content-type': 'application/json' }; }
  function geminiFail(cfg, res, raw) {
    if (cfg.proxy && res.status === 401) { if (KO.ui && KO.ui.toast) KO.ui.toast('🔑 ' + KO.proxy.pinMessage); return new AIError('pin', KO.proxy.pinMessage); }
    const ra = res.status === 429 ? Number(res.headers && res.headers.get && res.headers.get('retry-after')) : 0;   // hormati Retry-After bila ada
    return httpError(res.status, raw, ra);
  }
  function geminiText(j) {
    const c = j && j.candidates && j.candidates[0];
    const parts = (c && c.content && c.content.parts) || [];
    const text = parts.map((p) => p.text || '').join('').trim();
    if (text) return { text, cand: c };
    const block = (j && j.promptFeedback && j.promptFeedback.blockReason) || (c && c.finishReason);
    throw new AIError('empty', 'Gemini membalas kosong' + (block ? ' (' + block + ')' : '') + '.');
  }
  /* daftar "Sumber Referensi Google Search" dari groundingMetadata.groundingChunks (judul + URL asli dari Google) */
  function groundingSources(cand) {
    const chunks = (cand && cand.groundingMetadata && cand.groundingMetadata.groundingChunks) || [];
    const seen = {}, out = [];
    chunks.forEach((ch) => {
      const w = ch && ch.web; if (!w || !w.uri || seen[w.uri]) return;
      seen[w.uri] = 1; out.push({ title: (w.title || w.uri).trim(), uri: w.uri });
    });
    return out;
  }
  /* akses web (Google Search): Lennon = riset tren/viral/berita/sosmed untuk ide; Paul = referensi desain/visual yang sedang hype.
     Task selalu memakai pencarian; chat hanya bila pesan terakhir meminta riset/referensi (hemat kuota & waktu). */
  const SEARCH_CHAT = {
    lennon: /viral|tren|trend|berita|hype|lagi (ramai|naik|rame|hot)|trending|sosmed|socmed|media sosial|tiktok|threads|twitter|\bx\b|instagram|reels|google trends|riset|cari(in|kan)?\b|search|terbaru|hari ini|minggu ini/i,
    paul: /referensi|reference|desain|design|hype|contoh|inspirasi|trend|tren|gaya|style|visual|pinterest|behance|dribbble|cari(in|kan)?\b|riset|search|terbaru/i
  };
  /* Bhola: pencarian web hanya lewat Worker (disaring ke prudentialsyariah.co.id). Task selalu; chat bila menyangkut produk/info resmi. */
  const BHOLA_CHAT = /prudential|syariah|pru\w*|manfaat|syarat|ketentuan|pengecualian|masa tunggu|premi|kontribusi|ujrah|tabarru|plan\b|produk|rider|santunan|rawat inap|brosur|resmi|terbaru|cari(in|kan)?\b|search|web|situs|website|link/i;
  function webForBhola() { return !!effective().proxy; }
  function wantsBholaSearch(req) {
    if (req.emp !== 'bhola' || !webForBhola()) return false;
    if (req.kind === 'task') return true;
    if (req.kind !== 'chat' && req.kind !== 'group') return false;
    const last = [].concat(req.messages || []).reverse().find((m) => m.role === 'user');
    return !!(last && BHOLA_CHAT.test(String(last.content)));
  }
  function bholaSources(o) {
    const li = (a) => a.map((x, i) => (i + 1) + '. ' + x.title + ' — ' + x.uri).join('\n');
    if (!o || !o.official || !o.official.length) return '\n\nSumber resmi prudentialsyariah.co.id:\n⚠ Tidak ada sumber resmi yang dikutip untuk jawaban ini — anggap BELUM terverifikasi. Cek langsung di prudentialsyariah.co.id atau tambahkan brosur ke 📂 Data Tim.';
    return '\n\nSumber resmi prudentialsyariah.co.id:\n' + li(o.official) + (o.other && o.other.length ? '\n⚠ Google juga mengutip sumber non-resmi (' + o.other.map((x) => x.title).join(', ') + '); jangan dipakai sebagai dasar manfaat/premi/ketentuan.' : '');
  }
  function wantsSearch(req) {
    if (req.emp !== 'lennon' && req.emp !== 'paul') return false;
    if (req.kind === 'task') return true;
    if (req.kind !== 'chat' && req.kind !== 'group') return false;
    const last = [].concat(req.messages || []).reverse().find((m) => m.role === 'user');
    return !!(last && SEARCH_CHAT[req.emp].test(String(last.content)));
  }
  async function callGemini(cfg, req, signal) {
    const contents = (req.messages || []).map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: String(m.content) }] }));
    const research = wantsSearch(req), bsearch = wantsBholaSearch(req);
    const model = (cfg.proxy && req.kind === 'task' && cfg.taskModel) ? cfg.taskModel : cfg.model;
    const payload = {
      contents,
      generationConfig: { maxOutputTokens: req.kind === 'task' ? Math.max(req.maxTokens || 3500, 4096) : Math.max(req.maxTokens || 900, 64) }   // chat standar ±900 token; task panjang tetap lega
    };
    if (req.system) payload.systemInstruction = { parts: [{ text: req.system }] };
    if (research) payload.tools = [{ googleSearch: {} }];                 // Lennon: tren/berita/sosmed · Paul: referensi desain — lewat Google Search
    if (bsearch) payload._office = { agent: 'bhola' };                     // Worker: Google Search dipaksa site:prudentialsyariah.co.id + saring sumber resmi
    const res = await fetch(geminiUrl(cfg, model), { method: 'POST', signal, headers: geminiHeaders(cfg), body: JSON.stringify(payload) });
    const raw = await res.text();
    if (!res.ok) throw geminiFail(cfg, res, raw);
    let j; try { j = JSON.parse(raw); } catch (e) { throw new AIError('parse', 'Balasan Gemini bukan JSON yang valid.'); }
    const r = geminiText(j);
    if (bsearch) return r.text + bholaSources(j._office);
    if (!research) return r.text;
    const src = groundingSources(r.cand);
    if (!src.length) return r.text + '\n\nSumber Referensi Google Search:\n(Google Search tidak mengembalikan sumber untuk jawaban ini — anggap tren di atas BELUM terverifikasi.)';
    return r.text + '\n\nSumber Referensi Google Search:\n' + src.map((x, i) => (i + 1) + '. ' + x.title + ' — ' + x.uri).join('\n');
  }

  /* gambar panel komik: gemini-2.5-flash-image (+ 1 gambar referensi Mili bila ada). Mengembalikan data URL. */
  const IMAGE_MODEL = 'gemini-2.5-flash-image';
  function dataUrlParts(u) { const m = /^data:([^;,]+);base64,(.+)$/s.exec(u || ''); return m ? { mime: m[1], data: m[2] } : null; }
  async function generatePanelImage(promptText, refDataUrl, signal) {
    const cfg = effective();
    if (cfg.type !== 'gemini') throw new AIError('config', 'Pembuat gambar memakai Google AI Studio: pilih preset Gemini di ⚙ API.');
    const why = notReadyReason(); if (why) throw new AIError('config', why);
    const ref = dataUrlParts(refDataUrl);
    const instr = 'Buat SATU panel komik ilustrasi gaya kartun flat pastel ceria khas @kooala.inc, rasio 4:5 portrait, warna lembut, garis bersih, komposisi rapi.' +
      (ref ? ' Gambar terlampir adalah REFERENSI karakter Mili: pertahankan wajah, kacamata cat-eye hitam, dan rambut cokelat bergelombang agar KONSISTEN dengan referensi (ikuti Varian A/B pada deskripsi bila disebut).'
           : ' Karakter utama: Mili, wanita berkacamata cat-eye hitam dengan rambut cokelat bergelombang (ikuti Varian A/B pada deskripsi bila disebut).') +
      ' Tulis teks balon dialog dalam bahasa Indonesia yang rapi, jelas terbaca, dan TANPA typo — salin teks dialog persis seperti tertulis pada deskripsi panel; jangan menambah teks lain.' +
      '\n\nDESKRIPSI PANEL:\n' + String(promptText || '').slice(0, 3000);
    const parts = [{ text: instr }];
    if (ref) parts.push({ inlineData: { mimeType: ref.mime, data: ref.data } });
    return gated(async () => {
    const to = withTimeout(120000, signal);
    try {
      const res = await fetch(geminiUrl(cfg, IMAGE_MODEL), {
        method: 'POST', signal: to.signal, headers: geminiHeaders(cfg),
        body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: { responseModalities: ['IMAGE'] } })
      });
      const raw = await res.text();
      if (!res.ok) throw geminiFail(cfg, res, raw);
      let j; try { j = JSON.parse(raw); } catch (e) { throw new AIError('parse', 'Balasan Gemini bukan JSON yang valid.'); }
      const c = j.candidates && j.candidates[0];
      const img = ((c && c.content && c.content.parts) || []).map((p) => p.inlineData || p.inline_data).find((d) => d && d.data);
      if (!img) throw new AIError('empty', 'Gemini tidak mengembalikan gambar' + ((c && c.finishReason) || (j.promptFeedback && j.promptFeedback.blockReason) ? ' (' + ((c && c.finishReason) || j.promptFeedback.blockReason) + ')' : '') + '. Coba ↻ Ulang atau ubah deskripsi panel.');
      return 'data:' + (img.mimeType || img.mime_type || 'image/png') + ';base64,' + img.data;
    } finally { to.done(); }
    });
  }
  /* pecah teks Paul menjadi potongan "Panel 1" … "Panel 5" */
  function splitPanels(text) {
    const t = String(text || ''), re = /^[ \t>#*_\-]*panel\s*(\d{1,2})\b/gim, hits = []; let m;
    while ((m = re.exec(t))) { if (!hits.some((h) => h.n === +m[1]) && +m[1] >= 1 && +m[1] <= 5) hits.push({ n: +m[1], i: m.index }); }
    hits.sort((a, b) => a.i - b.i);
    return hits.map((h, k) => {
      let seg = t.slice(h.i, k + 1 < hits.length ? hits[k + 1].i : t.length);
      const stop = seg.search(/\n[ \t#*]*(CHECKLIST|CATATAN|PRODUKSI|RINGKASAN|PALET|ASET|Sumber Referensi)\b/); if (stop > 0) seg = seg.slice(0, stop);
      return { panel: h.n, text: seg.trim().slice(0, 2500) };
    });
  }

  async function callOpenAI(cfg, req, signal) {
    const res = await fetch(cfg.url, {
      method: 'POST', signal,
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + cfg.key },
      body: JSON.stringify({ model: cfg.model, max_tokens: req.maxTokens || 1500, messages: [{ role: 'system', content: req.system }].concat(req.messages) })
    });
    const raw = await res.text();
    if (!res.ok) throw httpError(res.status, raw);
    let j; try { j = JSON.parse(raw); } catch (e) { throw new AIError('parse', 'Balasan API bukan JSON yang valid.'); }
    const text = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
    if (!text) throw new AIError('empty', 'API membalas kosong.');
    return text;
  }


  /* ---------- n8n AI Agent (Lennon) ---------- */
  function n8nSettings() {
    const s = KO.store.settings;
    return { on: s.n8nLennon !== false, url: (s.n8nUrl || (KO.N8N && KO.N8N.url) || '').trim(), key: (s.n8nKey || '').trim() };
  }
  function useN8n(empId) {
    /* (dulu: preset Gemini via Worker memblokir n8n sepenuhnya. Sekarang Lennon tetap boleh ke n8n bila ada di KO.N8N.agents; agen lain tetap hanya lewat Worker.) */
    return !!(KO.N8N && KO.N8N.agents.indexOf(empId) >= 0 && n8nSettings().on && n8nSettings().url);
  }
  function n8nSession(kind) {
    const s = KO.store.settings;
    if (!s.n8nSid) { s.n8nSid = KO.uid(); try { KO.store.saveSettings(); } catch (e) { /* noop */ } }
    return 'kooala-' + s.n8nSid + '-' + (kind === 'task' || kind === 'test' ? kind + '-' + Date.now().toString(36) : kind);   // task: sesi baru agar memori n8n tidak tercampur
  }
  /* ambil teks balasan dari bentuk respons n8n/OpenAI-Responses/chat/teks biasa */
  function pickText(v, d) {
    d = d || 0; if (v == null || d > 6) return '';
    if (typeof v === 'string') return v;
    if (Array.isArray(v)) return v.map((x) => pickText(x, d + 1)).filter(Boolean).join('\n');
    if (typeof v === 'object') {
      if (v.choices && v.choices[0]) return pickText(v.choices[0].message || v.choices[0], d + 1);
      for (const k of ['output_text', 'text', 'output', 'response', 'message', 'answer', 'reply', 'result', 'content', 'data', 'json']) {
        if (k in v) { const t = pickText(v[k], d + 1); if (t) return t; }
      }
    }
    return '';
  }
  function n8nExtract(raw) {
    raw = String(raw || '').trim();
    if (!raw) return '';
    if (/^<(!doctype|html)/i.test(raw)) throw new AIError('html', 'n8n membalas halaman HTML, bukan data. Periksa URL webhook (harus URL Production dari node Webhook/Chat).');
    let whole = null; try { whole = JSON.parse(raw); } catch (e) { /* mungkin NDJSON/SSE/teks biasa */ }
    if (whole !== null) {
      if (whole && typeof whole === 'object' && whole.error && !pickText(whole)) throw new AIError('n8n', 'n8n melaporkan error: ' + pickText(whole.error.message || whole.error).slice(0, 200));
      return pickText(whole).trim();
    }
    const lines = raw.split(/\r?\n/).map((l) => l.replace(/^data:\s*/, '').trim()).filter((l) => l && l !== '[DONE]' && !/^(event|id|retry):/.test(l));
    let out = '', parsedAny = false;
    for (const l of lines) {
      let j; try { j = JSON.parse(l); } catch (e) { continue; }
      parsedAny = true;
      if (j && j.type === 'error') throw new AIError('n8n', 'n8n melaporkan error: ' + pickText(j.content || j.message || j).slice(0, 200));
      if (j && (j.type === 'begin' || j.type === 'end')) continue;
      out += typeof j.delta === 'string' ? j.delta : pickText(j);
    }
    return (parsedAny ? out : raw).trim();
  }
  function n8nHttpError(status, body) {
    let detail = '';
    try { const j = JSON.parse(body); detail = pickText(j.message || j.error || j.hint || j) || ''; } catch (e) { detail = String(body || '').replace(/<[^>]+>/g, ' ').trim(); }
    detail = String(detail).slice(0, 160);
    if (status === 404) return new AIError('n8n404', 'Webhook n8n tidak ditemukan (404). Pastikan workflow sudah Active/Published dan URL-nya URL Production (bukan Test). ' + detail);
    if (status === 401 || status === 403) return new AIError('n8nauth', 'n8n menolak akses (' + status + '). Webhook mungkin memakai autentikasi — isi token di ⚙ API → n8n. ' + detail);
    if (status === 400) return new AIError('n8n400', 'n8n menolak format permintaan (400). Periksa node Webhook/AI Agent di n8n. ' + detail);
    if (status === 429) return new AIError('rate', 'n8n/penyedia model membatasi permintaan (429). Coba lagi nanti.');
    if (status >= 500) return new AIError('server', 'Workflow n8n error (' + status + '). Buka tab Executions di n8n untuk melihat node yang gagal. ' + detail);
    return new AIError('http', 'n8n membalas ' + status + '. ' + detail);
  }
  async function callN8n(req, outerSignal) {
    const cfg = n8nSettings();
    if (!/^https:\/\//i.test(cfg.url)) throw new AIError('config', 'URL n8n harus diawali https://');
    const msgs = req.messages || [], last = msgs[msgs.length - 1], input = last ? String(last.content) : '';
    const body = {
      input, chatInput: input, message: input,                          // nama field umum di webhook n8n / Responses API
      instructions: req.system || '',                                    // aturan peran + TRAINING.md (agent n8n boleh mengabaikan)
      history: msgs.slice(0, -1).map((m) => ({ role: m.role, content: m.content })),
      sessionId: n8nSession(req.kind || 'chat'), stream: false,
      metadata: { source: 'kooala-virtual-office', agent: req.emp || 'lennon', kind: req.kind || 'chat' }
    };
    /* konteks waktu real-time (Asia/Jakarta) + instruksi riset tren: agar AI Agent n8n tahu "hari ini" & "minggu ini" */
    const now = jakartaNow();
    Object.assign(body, {
      currentDate: now.currentDate, currentDateTime: now.currentDateTime, currentDayName: now.dayName, currentWeek: now.currentWeek,
      weekStart: now.weekStart, weekEnd: now.weekEnd, timezone: now.timezone, researchInstruction: RESEARCH_INSTRUCTION
    });
    body.metadata.now = now; body.metadata.researchInstruction = RESEARCH_INSTRUCTION;
    body.context = { now, researchInstruction: RESEARCH_INSTRUCTION, roster: KO.TEAM.map((e) => ({ id: e.id, name: e.name, role: e.role })) };
    body.instructions = (body.instructions ? body.instructions + '\n\n' : '') + 'KONTEKS WAKTU REAL-TIME: ' + now.dateLong + ' ' + now.currentTime + ' WIB, ' + now.currentWeek + '.\n' + RESEARCH_INSTRUCTION;
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/plain, */*' };
    if (cfg.key) headers.authorization = /^bearer\s/i.test(cfg.key) ? cfg.key : 'Bearer ' + cfg.key;
    const to = withTimeout((KO.N8N && KO.N8N.timeoutMs) || 150000, outerSignal);
    try {
      const res = await fetch(cfg.url, { method: 'POST', headers, body: JSON.stringify(body), signal: to.signal });
      const raw = await res.text();
      if (!res.ok) throw n8nHttpError(res.status, raw);
      const text = n8nExtract(raw);
      if (!text) throw new AIError('empty', 'n8n membalas kosong. Pastikan AI Agent menghasilkan output dan node terakhir mengembalikannya (Respond to Webhook / output Agent).');
      return text;
    } catch (err) {
      if (err instanceof AIError) throw err;
      if (err && err.name === 'AbortError') throw new AIError('timeout', 'n8n tidak merespons dalam ' + Math.round(((KO.N8N && KO.N8N.timeoutMs) || 150000) / 1000) + ' detik (timeout). Cek tab Executions di n8n.');
      if (err instanceof TypeError) throw new AIError('network', 'Tidak bisa menjangkau n8n. Penyebab umum: (1) CORS — di node Webhook/Chat n8n isi Options → Allowed Origins dengan domain aplikasi ini (atau *); (2) tampilan pratinjau claude.ai memblokir semua domain luar, jadi uji dari paket ZIP yang di-host sendiri; (3) internet putus.');
      throw err;
    } finally { to.done(); }
  }
  async function testN8n() {
    const cfg = n8nSettings();
    if (!cfg.url) return { ok: false, message: 'URL n8n belum diisi.' };
    try {
      const text = await callN8n({ emp: 'lennon', kind: 'test', system: '', messages: [{ role: 'user', content: 'Balas satu kata saja: OK' }] });
      return { ok: true, message: 'n8n terhubung ✔ Balasan: ' + text.trim().slice(0, 80) };
    } catch (err) { return { ok: false, message: humanize(err) }; }
  }

  async function real(req, outerSignal) {
    const cfg = effective();
    const why = notReadyReason();
    if (why) throw new AIError('config', why);
    req = guardSize(req);
    return gated(async () => {                                                      // satu panggilan pada satu waktu (chat & task antre, tidak menembak bersamaan)
      const to = withTimeout(cfg.type === 'builtin' ? 120000 : 90000, outerSignal);
      try {
        if (cfg.type === 'builtin') return await callBuiltin(req, to.signal);
        if (cfg.type === 'anthropic') return await callAnthropic(cfg, req, to.signal);
        if (cfg.type === 'gemini') return await callGemini(cfg, req, to.signal);
        return await callOpenAI(cfg, req, to.signal);
      } finally { to.done(); }
    });
  }

  /* hasil: { text, simulated, error? } — bila API gagal & fallback aktif, simulasi diberi tanda jelas */
  async function complete(req, signal) {
    let n8nErr = null;
    if (useN8n(req.emp)) {                         // Lennon → n8n AI Agent dulu (agen lain tidak terpengaruh)
      try { return { text: await callN8n(req, signal), simulated: false, via: 'n8n' }; }
      catch (err) { n8nErr = 'n8n: ' + humanize(err); }   // gagal → lanjut ke API standar seperti agen lain
    } else if (req.emp === 'lennon' && n8nSettings().on && n8nSettings().url && !(KO.N8N && KO.N8N.agents.indexOf('lennon') >= 0)) {
      n8nErr = "n8n: DILEWATI — KO.N8N.agents di js/config.js belum berisi 'lennon' (atau config.js lama masih di-cache)";   // diagnosa: n8n sudah diatur tapi tidak dipakai
    }
    const cfg = effective();
    const sys = n8nErr ? Object.assign({}, req, { system: (req.system || '') + '\n\nCATATAN SISTEM: tool pencarian n8n sedang tidak tersambung pada panggilan ini, jadi KAMU TIDAK BISA memverifikasi tren real-time. Terapkan aturan anti-halusinasi: nyatakan jujur bahwa ini bukan tren real-time dan pakai sudut evergreen; jangan mengarang berita/angka.' }) : req;
    if (cfg.type === 'simulation') return { text: req.sim(), simulated: true, error: n8nErr || undefined };
    try {
      const text = await real(sys, signal);
      return { text, simulated: false, via: n8nErr ? 'api-fallback' : undefined, notice: n8nErr ? n8nErr + ' → Lennon memakai API standar (tanpa pencarian web).' : undefined };
    } catch (err) {                                                                  // tidak ada fallback diam-diam ke provider/model lain; paling jauh simulasi yang diberi label jelas
      const msg = (n8nErr ? n8nErr + ' | ' : '') + humanize(err);
      const stop = !!(err && (err.code === 'rate' || err.code === 'toolarge'));      // 429/413: hentikan antrean, jangan mencoba lagi
      if (KO.store.settings.simFallback) return { text: req.sim(), simulated: true, error: msg, stop };
      throw new AIError(stop ? err.code : 'failed', msg);
    }
  }

  async function test() {
    const cfg = effective();
    if (cfg.type === 'simulation') return { ok: true, message: 'Mode Simulasi aktif — tidak ada panggilan API.' };
    try {
      const text = await real({ system: 'Kamu asisten tes koneksi.', messages: [{ role: 'user', content: 'Balas satu kata saja: OK' }], maxTokens: 20 });
      return { ok: true, message: 'Terhubung ✔ Balasan: ' + text.trim().slice(0, 60) };
    } catch (err) { return { ok: false, message: humanize(err) }; }
  }

  /* ---------- parser hasil ---------- */
  function parseDeliverable(kind, text) {
    let body = String(text || '').trim();
    let title = null;
    const m = body.match(/^\s*\**JUDUL\**\s*:\s*(.+)$/im);
    if (m) { title = m[1].replace(/\*+/g, '').trim(); body = body.replace(m[0], '').trim(); }
    if (!title) title = (body.split('\n').find((l) => l.trim()) || 'Tanpa judul').replace(/[#*]/g, '').trim().slice(0, 80);
    const out = { title, body };
    if (kind === 'qc') {
      const s = body.match(/STATUS QC\**\s*:\s*\**\s*(LOLOS DENGAN REVISI RINGAN|PERLU PERBAIKAN|LOLOS)/i);
      if (s) out.status = s[1].toUpperCase();
    }
    return out;
  }

  /* ---------- simulasi (selalu diberi label) ---------- */
  const SIM_TAG = '⚠ SIMULASI — bukan hasil AI sungguhan. Sambungkan API di ⚙ API untuk hasil nyata.';
  function pick(a) { return a[Math.floor(Math.random() * a.length)]; }
  function simChat(emp, text) {
    const t = (text || '').trim().slice(0, 60);
    const lines = {
      mili: ['Noted, Kak. Fokus minggu ini: satu topik, satu pesan jelas. Kita bagi tugasnya ke tim ya.', 'Santai tapi gas, ya. Kopi di pantry jangan sampai dingin sebelum task jalan!'],
      lennon: ['Menarik, Bos! Dari sisi ide, coba kita cari momen relatable-nya dulu.', 'Aku bayangin twist-nya begini: premis santai, lalu belok di akhir. Mau kuturunkan jadi 3 angle?'],
      ringo: ['Siap Bos! Kalau idenya sudah dipilih, aku tulis jadi panel dengan balon pendek.', 'Noted. Hook-nya harus kena di kalimat pertama ya.'],
      paul: ['Oke Bos! Aku susun jadi 5 panel dengan mili Varian B untuk hook dan Varian A untuk CTA.', 'Aku butuh naskahnya dulu, lalu kubuat breakdown visualnya.'],
      george: ['Kirim drafnya, Bos. Aku cek 5 kriteria: hook, anti-jargon, tone, akurasi, mobile.', 'Catatan awal: jangan ada klaim pasti untung, dan beri disclaimer bila perlu.'],
      bhola: ['Tenang, Bos. Kita rapikan dulu data dan asumsinya, baru hitungannya kususun bertahap.', 'Boleh. Aku siapkan tabel perbandingan proteksi dengan sumber dan asumsi yang jelas.'],
      adit: ['Siap Bos! Aku atur jadwal follow-up dan reminder-nya, nada pesannya hangat, tidak menggurui.', 'Noted! Tanggal jatuh tempo dan review tahunan kucatat dulu, nanti kususun draf pesannya.']
    };
    return '[Simulasi] ' + pick(lines[emp.id]) + (t ? ' (soal: "' + t + (text.length > 60 ? '…' : '') + '")' : '');
  }
  function simDeliverable(emp, task, attach) {
    const topic = (task.text || '').split('\n')[0].slice(0, 90);
    const A = attach ? '\n(Mengacu ke lampiran: ' + attach.title + ')' : '';
    const head = SIM_TAG + '\nJUDUL: [Simulasi] ' + (KO.KINDS[task.kind] || {}).label + ' — ' + topic + '\n\n';
    const tpl = {
      brief: 'BRIEFING / ARAH OWNER\n(fokus utama & alasan untuk: ' + topic + ')\n\nPEMBAGIAN / CEK TUGAS TIM\n- Lennon: …\n- Ringo: …\n- Paul: …\n- George: …\n\nCATATAN BOS (MILI)\nSantai tapi gas ya, tim.',
      idea: 'RINGKASAN MASALAH AUDIENS\n(isi dengan masalah audiens untuk: ' + topic + ')\n\nOPSI 1 — Storytelling / Komik\nHook: …\nAnalogi: …\n\nOPSI 2 — Myth-Busting\nHook: …\nAnalogi: …\n\nOPSI 3 — Practical\nHook: …\nAnalogi: …\n\nREKOMENDASI ANGLE TERBAIK: Opsi 1 (template).',
      script: 'HOOK UTAMA\n…\n\nNASKAH (5 panel)\nPanel 1: …\nPanel 2: …\nPanel 3: …\nPanel 4: …\nPanel 5: …\n\nDRAFT CAPTION\n… (5 hashtag)\n\nPILIHAN CTA HALUS\nA. … Konsultasi gratis, hubungi kami.\nB. …',
      comic: 'RINGKASAN PRODUKSI\nKomik 5 panel, karakter mili.\n\nPanel 1 (Varian B): …\nPanel 2 (Varian B): …\nPanel 3: …\nPanel 4: …\nPanel 5 (Varian A): …\n\nCHECKLIST ASET\n- Cocokkan ke feed @kooala.inc.',
      video: 'RINGKASAN PRODUKSI\nReels 9:16, 30–60 detik.\n\nShot 1 | 0–3 dtk | Visual … | VO … | Teks layar … | Audio …\nShot 2 | …\nShot 3 | …\n\nCHECKLIST ASET\n- …',
      plan: 'RINGKASAN DATA & ASUMSI\n(topik: ' + topic + ')\n\nTABEL PERBANDINGAN\nOpsi | Manfaat | Batasan | Sumber\n… | … | … | [isi dengan sumber nyata]\n\nSIMULASI HITUNGAN\nAsumsi: … (placeholder, jangan dipakai sebelum diisi data nyata)\nHasil: …\n\nCATATAN UNTUK TIM\n- Dasar hitungan untuk Ringo/Paul: …',
      client: 'JADWAL FOLLOW-UP & REMINDER\n(topik: ' + topic + ')\n\nTanggal | Jenis | Catatan\n[tgl] | Follow-up klien | …\n[tgl] | Jatuh tempo premi | …\n[tgl] | Review polis tahunan | …\n\nDRAF PESAN REMINDER (belum dikirim)\n"Halo [Nama], sekadar mengingatkan dengan hangat bahwa … "',
      qc: 'STATUS QC: PERLU PERBAIKAN (template simulasi, belum ada audit nyata)\n\nSKOR 5 KRITERIA\n1. Hook: ?/5\n2. Anti-jargon: ?/5\n3. Tone & empati: ?/5\n4. Akurasi: ?/5\n5. Mobile: ?/5\n\nVERSI FINAL: (butuh API untuk menulis ulang).'
    };
    return head + tpl[task.kind] + A;
  }

  KO.ai = {
    AIError, effective, isApi, isBusy, cooldownLeft, trimContents, guardSize, builtinAvailable, notReadyReason, humanize,
    chatRequest, groupRequest, taskRequest, complete, wantsSearch, wantsBholaSearch, bholaSources, jakartaNow, generatePanelImage, splitPanels, test, testN8n, useN8n, parseDeliverable, SIM_TAG,
    get isReal() { return effective().type !== 'simulation'; }
  };
})();

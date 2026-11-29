/* data.js — "📂 Data Tim": pustaka produk Bhola (teks) + data nasabah Adit (tabel), disimpan di localStorage perangkat ini.
   Pembaca file: TXT/MD/CSV (bawaan), XLS/XLSX (SheetJS dimuat saat dibutuhkan), PDF (pdf.js dimuat saat dibutuhkan). Semua dibaca DI BROWSER. */
(function () {
  'use strict';
  const KO = (window.KO = window.KO || {});
  const K = 'kooala.office.data.v2';
  const LIM = { bholaStore: 150000, bholaPrompt: 30000, rows: 2000, promptRows: 80 };
  const TZ = 'Asia/Jakarta';
  const FIELDS = ['nama', 'polis', 'jatuh_tempo', 'jenis_reminder', 'catatan'];

  /* pecah teks pustaka jadi potongan ≤ ~900 karakter, beri skor kecocokan kata dengan pertanyaan, ambil yang terbaik sampai batas budget (urutan asli dipertahankan) */
  const STOP = /^(yang|dan|atau|dengan|untuk|dari|pada|dalam|ini|itu|apa|apakah|bagaimana|gimana|berapa|kapan|saya|aku|kamu|bos|kak|tolong|bisa|ada|tidak|nggak|adalah|akan|jadi|buat|sama|juga|kalau|karena|lebih|bhola)$/;
  function pickChunks(text, query, budget) {
    const chunks = [];
    String(text).split(/\n{2,}/).forEach((p) => {
      p = p.trim(); if (!p) return;
      while (p.length > 900) { let cut = p.lastIndexOf('\n', 900); if (cut < 300) cut = p.lastIndexOf('. ', 900); if (cut < 300) cut = 900; chunks.push(p.slice(0, cut + 1).trim()); p = p.slice(cut + 1).trim(); }
      if (p) chunks.push(p);
    });
    const words = Array.from(new Set(String(query).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !STOP.test(w))));
    if (!words.length) return { text: '', n: 0, total: chunks.length };
    const scored = chunks.map((c, i) => { const lc = c.toLowerCase(); return { i, c, s: words.reduce((n, w) => n + (lc.indexOf(w) >= 0 ? 1 : 0), 0) }; }).filter((x) => x.s > 0).sort((a, b) => b.s - a.s || a.i - b.i);
    const keep = []; let used = 0;
    for (const x of scored) { if (used + x.c.length > budget) { if (keep.length) continue; keep.push({ i: x.i, c: x.c.slice(0, budget) }); used = budget; break; } keep.push(x); used += x.c.length + 2; }
    keep.sort((a, b) => a.i - b.i);
    return { text: keep.map((x) => x.c).join('\n\n'), n: keep.length, total: chunks.length };
  }
  const read = () => { try { const o = JSON.parse(localStorage.getItem(K) || '{}'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; } };
  let data = read();
  const persist = () => { try { localStorage.setItem(K, JSON.stringify(data)); return true; } catch (e) { return false; } };

  /* ---------- tanggal (Asia/Jakarta) ---------- */
  function todayISO(d) {
    const p = {}; new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d || new Date()).forEach((x) => { p[x.type] = x.value; });
    return p.year + '-' + p.month + '-' + p.day;
  }
  const dayNum = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? Math.round(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000) : null; };
  const isoFromDay = (n) => new Date(n * 86400000).toISOString().slice(0, 10);
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, mei: 5, may: 5, jun: 6, jul: 7, agu: 8, agt: 8, aug: 8, sep: 9, okt: 10, oct: 10, nov: 11, des: 12, dec: 12 };
  const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  const longDate = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? (+m[3]) + ' ' + BULAN[+m[2] - 1] + ' ' + m[1] : iso || ''; };
  /* terima 2026-12-15, 15/12/2026, 15-12-2026, 15 Des 2026, 15 December 2026, serial Excel (mis. 46371) → 'YYYY-MM-DD' atau null */
  function parseDate(v) {
    if (v instanceof Date && !isNaN(v)) { const t = new Date(v.getTime() + 12 * 3600e3); return t.getUTCFullYear() + '-' + String(t.getUTCMonth() + 1).padStart(2, '0') + '-' + String(t.getUTCDate()).padStart(2, '0'); }
    let s = String(v == null ? '' : v).trim(); if (!s) return null;
    if (/^\d{5}(\.\d+)?$/.test(s) && +s > 30000 && +s < 80000) return isoFromDay(Math.floor(+s) - 25569);    // serial Excel
    let y, m, d, a;
    if ((a = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s))) { y = +a[1]; m = +a[2]; d = +a[3]; }
    else if ((a = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/.exec(s))) { d = +a[1]; m = +a[2]; y = +a[3]; if (y < 100) y += 2000; }
    else if ((a = /^(\d{1,2})\s+([A-Za-z]{3,})\.?,?\s+(\d{4})/.exec(s))) { d = +a[1]; m = MON[a[2].slice(0, 3).toLowerCase()]; y = +a[3]; }
    else return null;
    if (!m || m > 12 || d < 1 || d > 31) return null;
    const dt = new Date(Date.UTC(y, m - 1, d)); if (dt.getUTCMonth() !== m - 1) return null;
    return y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  }
  /* kunci unik reminder — HARUS sama dengan rkey() di worker.js */
  const rkey = (nama, polis, due) => [nama, polis, due].map((s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ')).join('|');

  /* ---------- CSV ---------- */
  function parseCsv(text) {
    text = String(text || '').replace(/^﻿/, '');
    const first = text.split(/\r?\n/, 1)[0] || '';
    const cnt = (c) => first.split(c).length - 1;
    const delim = [',', ';', '\t'].sort((a, b) => cnt(b) - cnt(a))[0];
    const rows = []; let row = [], cur = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"') q = true;
      else if (c === delim) { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some((x) => x.trim() !== '')) rows.push(row); row = []; }
      else cur += c;
    }
    row.push(cur); if (row.some((x) => x.trim() !== '')) rows.push(row);
    return rows;
  }
  const csvCell = (v) => { v = String(v == null ? '' : v); return /[",\n\r;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const toCsv = (rows) => [FIELDS.join(',')].concat(rows.map((r) => FIELDS.map((f) => csvCell(r[f])).join(','))).join('\n');

  const HEAD = { nama: ['nama', 'name', 'nasabah', 'klien', 'client', 'nama_nasabah'], polis: ['polis', 'no_polis', 'nopolis', 'nomor_polis', 'policy', 'no_polis_'], jatuh_tempo: ['jatuh_tempo', 'jatuhtempo', 'tempo', 'due', 'due_date', 'tanggal', 'tgl_jatuh_tempo'], jenis_reminder: ['jenis_reminder', 'jenis', 'reminder', 'tipe', 'type'], catatan: ['catatan', 'note', 'notes', 'keterangan'] };
  const norm = (s) => String(s == null ? '' : s).trim().toLowerCase().replace(/[\s\-]+/g, '_');
  /* matriks (array of array, baris pertama biasanya header) → { rows:[{nama,polis,jatuh_tempo(ISO atau teks asli),jenis_reminder,catatan}], bad, noHeader } */
  function rowsFromMatrix(mx) {
    mx = (mx || []).filter((r) => r && r.some((x) => String(x == null ? '' : x).trim() !== ''));
    if (!mx.length) return { rows: [], bad: 0, noHeader: false };
    const hd = mx[0].map(norm), idx = {}; let found = 0;
    FIELDS.forEach((k) => { const i = hd.findIndex((h) => HEAD[k].includes(h)); idx[k] = i; if (i >= 0) found++; });
    const noHeader = found < 3;
    if (noHeader) FIELDS.forEach((k, i) => { idx[k] = i; });
    let bad = 0;
    const rows = mx.slice(noHeader ? 0 : 1).map((r) => {
      const g = (k) => (idx[k] >= 0 && r[idx[k]] != null ? r[idx[k]] : '');
      const raw = g('jatuh_tempo'), iso = parseDate(raw);
      if (String(raw).trim() && !iso) bad++;
      return { nama: String(g('nama')).trim(), polis: String(g('polis')).trim(), jatuh_tempo: iso || String(raw).trim(), jenis_reminder: String(g('jenis_reminder')).trim(), catatan: String(g('catatan')).trim() };
    }).filter((r) => r.nama || r.polis).slice(0, LIM.rows);
    return { rows, bad, noHeader };
  }
  const rowsFromCsv = (text) => rowsFromMatrix(parseCsv(text));

  const daysLeft = (r) => { const n = dayNum(r && r.jatuh_tempo); return n == null ? null : n - dayNum(todayISO()); };
  const validRow = (r) => dayNum(r.jatuh_tempo) != null;

  /* ---------- pembaca file ---------- */
  function loadScript(src) {
    return new Promise((res, rej) => {
      if ([].some.call(document.scripts, (s) => s.src === src)) return res();
      const s = document.createElement('script'); s.src = src; s.onload = () => res(); s.onerror = () => rej(new Error('Gagal memuat pustaka dari CDN (butuh internet): ' + src.split('/').pop())); document.head.appendChild(s);
    });
  }
  const XLSX_URL = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
  const PDFJS_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
  const PDFJS_WORKER = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  const ext = (f) => ((f && f.name) || '').toLowerCase().split('.').pop();
  const readText = (f) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result || '')); r.onerror = () => rej(new Error('Gagal membaca file.')); r.readAsText(f); });
  const readBuf = (f) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(new Error('Gagal membaca file.')); r.readAsArrayBuffer(f); });

  async function sheetMatrix(file) {
    await loadScript(XLSX_URL);
    const wb = window.XLSX.read(await readBuf(file), { type: 'array', cellDates: true });
    const ws = wb.Sheets[wb.SheetNames[0]];
    return window.XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
  }
  /* file → baris nasabah (csv/txt/xls/xlsx) */
  async function importClientsFile(file) {
    const e = ext(file);
    if (e === 'xlsx' || e === 'xls') return rowsFromMatrix(await sheetMatrix(file));
    if (e === 'csv' || e === 'txt' || e === 'tsv' || !e) return rowsFromCsv(await readText(file));
    throw new Error('Format .' + e + ' belum didukung untuk data nasabah. Pakai CSV, TXT, XLS, atau XLSX.');
  }
  /* file → teks pustaka produk (txt/md/csv/xls/xlsx/pdf) */
  async function importLibraryFile(file) {
    const e = ext(file);
    if (['txt', 'md', 'csv', 'tsv', 'json', 'html', 'htm'].includes(e) || !e) return await readText(file);
    if (e === 'xlsx' || e === 'xls') {
      await loadScript(XLSX_URL);
      const wb = window.XLSX.read(await readBuf(file), { type: 'array', cellDates: true });
      return wb.SheetNames.map((n) => '## Sheet: ' + n + '\n' + window.XLSX.utils.sheet_to_csv(wb.Sheets[n])).join('\n\n');
    }
    if (e === 'pdf') {
      await loadScript(PDFJS_URL);
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
      const pdf = await window.pdfjsLib.getDocument({ data: new Uint8Array(await readBuf(file)) }).promise;
      let out = '';
      for (let i = 1; i <= pdf.numPages && out.length < LIM.bholaStore; i++) {
        const tc = await (await pdf.getPage(i)).getTextContent();
        out += '\n[Halaman ' + i + ']\n' + tc.items.map((it) => it.str).join(' ');
      }
      if (out.replace(/\s|\[Halaman \d+\]/g, '').length < 20) throw new Error('PDF ini berisi gambar hasil scan (tanpa teks). Ketik/salin teksnya, atau gunakan PDF yang bisa diseleksi teksnya.');
      return out.trim();
    }
    throw new Error('Format .' + e + ' belum didukung. Pakai TXT, MD, CSV, XLS, XLSX, atau PDF.');
  }

  /* ---------- penyimpanan ---------- */
  const D = {
    LIM, FIELDS, todayISO, dayNum, isoFromDay, longDate, parseDate, parseCsv, toCsv, rowsFromMatrix, rowsFromCsv, rkey, daysLeft, validRow,
    importClientsFile, importLibraryFile,
    bhola() { return (data.bhola && data.bhola.text) || ''; },
    bholaMeta() { return data.bhola || null; },
    setBhola(text, name) {
      text = String(text || '').slice(0, LIM.bholaStore);
      if (!text.trim()) delete data.bhola; else data.bhola = { text, name: name || '', t: Date.now() };
      const ok = persist(); KO.bus && KO.bus.emit('data', 'bhola'); return ok;
    },
    clients() { return Array.isArray(data.clients) ? data.clients : []; },
    clientsMeta() { return { name: data.clientsName || '', t: data.clientsT || 0, syncedT: data.syncedT || 0 }; },
    setClients(rows, name) {
      data.clients = (rows || []).slice(0, LIM.rows).map((r) => { const o = {}; FIELDS.forEach((f) => { o[f] = String(r[f] == null ? '' : r[f]).trim(); }); if (parseDate(o.jatuh_tempo)) o.jatuh_tempo = parseDate(o.jatuh_tempo); return o; });
      if (name != null) data.clientsName = name; data.clientsT = Date.now();
      if (!data.clients.length) { delete data.clients; delete data.clientsName; }
      const ok = persist(); KO.bus && KO.bus.emit('data', 'clients'); return ok;
    },
    markSynced() { data.syncedT = Date.now(); persist(); },
    /* teks yang disisipkan ke system prompt per agen ('' bila tidak ada data) */
    /* opts: { query: teks pertanyaan/task (untuk memilih potongan pustaka yang relevan), budget: batas karakter blok pustaka, rows: batas baris klien } */
    contextFor(id, opts) {
      opts = opts || {};
      if (id === 'bhola') {
        const t = D.bhola().trim(); if (!t) return '';
        const budget = Math.min(opts.budget || LIM.bholaPrompt, LIM.bholaPrompt);
        const sel = pickChunks(t, opts.query || '', budget);
        const head = 'PUSTAKA PRODUK INTERNAL (dari "Data Tim"; rujukan utama bersama situs resmi prudentialsyariah.co.id — bila ada selisih, sebutkan & tandai perlu verifikasi; jangan mengarang di luar data ini; sebut "menurut pustaka internal" saat memakainya)';
        if (!sel.text) return head + ': ada ' + t.length + ' karakter, tetapi tidak ada bagian yang cocok dengan pertanyaan ini. Jangan mengarang; bila perlu, minta Bos menyebut nama produk/istilahnya.';
        return head + ' — ' + sel.n + ' dari ' + sel.total + ' bagian yang relevan:\n<<<\n' + sel.text + '\n>>>';
      }
      if (id === 'adit') {
        const rows = D.clients(), today = todayISO();
        if (!rows.length) return 'DATA KLIEN: belum ada data nasabah di "Data Tim" (hari ini ' + longDate(today) + ' WIB). Bila diminta jadwal/reminder klien, katakan datanya belum diunggah; jangan mengarang nama, nomor polis, atau tanggal.';
        const sorted = rows.map((r) => ({ r, d: daysLeft(r) })).sort((a, b) => (a.d == null) - (b.d == null) || a.d - b.d);
        const shown = sorted.slice(0, Math.min(opts.rows || LIM.promptRows, LIM.promptRows));
        const line = ({ r, d }) => '- ' + [r.nama, r.polis ? 'polis ' + r.polis : '', d != null ? 'jatuh tempo ' + r.jatuh_tempo + ' (' + (d < 0 ? 'LEWAT ' + (-d) + ' hari' : d === 0 ? 'HARI INI' : d + ' hari lagi') + ')' : (r.jatuh_tempo ? 'tanggal tak terbaca: "' + r.jatuh_tempo + '"' : 'tanpa tanggal'), r.jenis_reminder, r.catatan ? 'catatan: ' + r.catatan : ''].filter(Boolean).join(' | ');
        return 'DATA KLIEN (dari "Data Tim"; hari ini ' + longDate(today) + ' = ' + today + ' WIB, zona Asia/Jakarta; ' + rows.length + ' baris, terurut dari jatuh tempo terdekat/lewat' + (rows.length > shown.length ? ', ' + shown.length + ' pertama ditampilkan' : '') + '). Gunakan HANYA data ini untuk memfilter jatuh tempo, menyusun daftar nasabah yang perlu dihubungi, dan menulis draf pesan reminder. Jangan mengarang klien/tanggal. Semua pesan hanya DRAF yang belum dikirim:\n' + shown.map(line).join('\n');
      }
      return '';
    }
  };
  KO.data = D;
})();

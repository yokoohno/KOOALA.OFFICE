/* reminders.js — Mili mengingatkan Bos H-2 sebelum jatuh tempo nasabah (data dari Adit / "Data Tim").
   - Saat aplikasi TERBUKA: pesan di chat Mili + label bubble di atas kepala Mili berubah jadi "⚠️ Ada yg jatuh tempo" sampai dikonfirmasi.
   - Saat aplikasi TERTUTUP: hanya lewat Web Push dari Cloudflare Cron (butuh Worker + D1 + izin notifikasi; di iPhone butuh Add to Home Screen).
   Sumber data: lokal (localStorage) atau server (D1) bila sudah disinkronkan. Status konfirmasi disimpan lokal + server. */
(function () {
  'use strict';
  const KO = (window.KO = window.KO || {});
  const K = 'kooala.office.reminders.v1';
  const REMIND_DAYS = 2, OVERDUE_DAYS = 30;
  const ALERT_TEXT = '⚠️ Ada yg jatuh tempo';

  let st = (() => { try { const o = JSON.parse(localStorage.getItem(K) || '{}'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; } })();
  if (!st.acks) st.acks = {};
  if (!st.ann) st.ann = { day: '', keys: [] };
  const save = () => { try { localStorage.setItem(K, JSON.stringify(st)); } catch (e) { /* noop */ } };

  let cur = [], source = 'lokal', lastErr = '', timer = null, lastDay = '';

  /* logika yang sama dengan activeReminders() di worker.js */
  function compute(rows, today, acks) {
    const t = KO.data.dayNum(today), out = [];
    (rows || []).forEach((r) => {
      const due = KO.data.dayNum(r.jatuh_tempo); if (due == null) return;
      const key = KO.data.rkey(r.nama, r.polis, r.jatuh_tempo);
      if (acks && acks[key]) return;
      if (t >= due - REMIND_DAYS && t <= due + OVERDUE_DAYS) out.push({ key, nama: r.nama, polis: r.polis, jatuh_tempo: r.jatuh_tempo, jenis_reminder: r.jenis_reminder, catatan: r.catatan, days: due - t, remind_on: KO.data.isoFromDay(due - REMIND_DAYS) });
    });
    return out.sort((a, b) => a.days - b.days);
  }
  const when = (d) => (d < 0 ? 'LEWAT ' + (-d) + ' hari' : d === 0 ? 'HARI INI' : d === 1 ? 'besok' : d + ' hari lagi');
  const itemLine = (x, i) => (i + 1) + '. ' + (x.nama || '(tanpa nama)') + (x.polis ? ' — polis ' + x.polis : '') + ' — jatuh tempo ' + KO.data.longDate(x.jatuh_tempo) + ' (' + when(x.days) + ')' + (x.jenis_reminder ? ' · ' + x.jenis_reminder : '') + (x.catatan ? ' · ' + x.catatan : '');

  const serverOn = () => KO.store.settings.remindSource === 'server' && KO.proxy && KO.proxy.ready();

  async function refresh() {
    const today = KO.data.todayISO(); lastDay = today; lastErr = '';
    let items = null;
    if (serverOn()) {
      try { items = (await KO.proxy.call('/api/reminders')).items || []; source = 'server'; }
      catch (e) { lastErr = e.message; }
    }
    if (!items) { items = compute(KO.data.clients(), today, st.acks); source = 'lokal'; }
    cur = items;
    if (KO.scene && KO.scene.setAlert) KO.scene.setAlert('mili', cur.length ? ALERT_TEXT : null);
    announce(today);
    KO.bus.emit('reminders', cur);
    return cur;
  }
  /* kirim daftar ke chat Mili: sekali per hari, dan lagi bila ada nasabah baru yang masuk jendela H-2 */
  function announce(today) {
    if (!cur.length) return;
    if (st.ann.day !== today) st.ann = { day: today, keys: [] };
    const fresh = cur.filter((x) => st.ann.keys.indexOf(x.key) < 0); if (!fresh.length) return;
    st.ann.keys = st.ann.keys.concat(fresh.map((x) => x.key)); save();
    const text = ALERT_TEXT + ' — ' + cur.length + ' nasabah perlu diingat (pengingat H-' + REMIND_DAYS + '):\n' + cur.map(itemLine).join('\n') +
      '\n\nBalas "OK" atau "Terima kasih info nya" kalau sudah kamu catat/tindak lanjuti, nanti tanda ⚠️ di atas kepalaku kuhilangkan.';
    KO.store.addMsg('mili', 'mili', text, { kind: 'reminder' });
  }

  /* ---------- konfirmasi ---------- */
  const ACK_RE = /\b(ok|oke|okay|okey|oks|siap|sip|noted|terima ?kasih|makasih|thanks?|thank you|sudah (saya |aku )?(dicatat|dibaca|dikabari|dihubungi|ditindak ?lanjuti|tindak ?lanjuti(i)?)|udah (dicatat|dibaca|ditindak ?lanjuti))\b/i;
  const NEG_RE = /\b(belum|tidak|jangan|bukan|batal|tapi|nanti|gak|ga|nggak|enggak)\b|\?/i;
  function isAck(text) {
    const t = String(text || '').toLowerCase().replace(/[^\p{L}\p{N}\s?]/gu, ' ').replace(/\s+/g, ' ').trim();
    return !!t && t.split(' ').length <= 9 && ACK_RE.test(t) && !NEG_RE.test(t);
  }
  async function ackAll() {
    const keys = cur.map((x) => x.key); if (!keys.length) return 0;
    const ts = Date.now(); keys.forEach((k) => { st.acks[k] = ts; }); save();
    if (serverOn()) { try { await KO.proxy.call('/api/reminders/ack', { method: 'POST', body: { keys } }); } catch (e) { lastErr = e.message; } }
    const n = keys.length; cur = []; st.ann.keys = [];
    if (KO.scene && KO.scene.setAlert) KO.scene.setAlert('mili', null);
    KO.bus.emit('reminders', cur);
    return n;
  }
  /* dipanggil dari chat pribadi Mili: true bila pesan = konfirmasi (balasan Mili sudah dikirim, tak perlu memanggil AI) */
  function tryAck(text) {
    if (!cur.length || !isAck(text)) return false;
    const n = cur.length;
    ackAll().then(() => KO.store.addMsg('mili', 'mili', 'Siap Bos, tercatat ✔ ' + n + ' reminder kutandai sudah dibaca/ditindaklanjuti, dan tanda ⚠️ di atas kepalaku sudah kuhilangkan.', { kind: 'reminder' }));
    return true;
  }
  function contextFor(id) {
    if (id !== 'mili') return '';
    if (!cur.length) return 'REMINDER JATUH TEMPO: tidak ada reminder aktif yang belum dikonfirmasi saat ini.';
    return 'REMINDER JATUH TEMPO AKTIF yang BELUM dikonfirmasi Bos (Mili mengingatkan H-' + REMIND_DAYS + '; bubble Mili menampilkan "' + ALERT_TEXT + '"). Jika Bos bertanya, sebutkan daftar ini apa adanya; jangan mengarang. Bos mengonfirmasi dengan membalas "OK"/"Terima kasih info nya":\n' + cur.map(itemLine).join('\n');
  }

  /* ---------- server: sinkronisasi data nasabah ke D1 (agar Cron bisa mengingatkan saat aplikasi tertutup) ---------- */
  async function syncToServer() {
    const rows = KO.data.clients();
    const r = await KO.proxy.call('/api/clients', { method: 'PUT', body: { clients: rows } });
    KO.store.settings.remindSource = 'server'; KO.store.saveSettings(); KO.data.markSynced();
    await refresh(); return r.saved;
  }
  async function pullFromServer() {
    const r = await KO.proxy.call('/api/clients');
    KO.data.setClients(r.clients || [], 'server'); await refresh(); return (r.clients || []).length;
  }
  async function importSheet(id, range) {
    const r = await KO.proxy.call('/api/sheets/read', { method: 'POST', body: { spreadsheetId: id, range } });
    return KO.data.rowsFromMatrix(r.values || []);
  }

  /* ---------- Web Push ---------- */
  const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = () => window.matchMedia && window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  function pushSupport() {
    if (!/^https:$/.test(location.protocol)) return { ok: false, reason: 'Push butuh HTTPS (GitHub Pages sudah HTTPS).' };
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      return { ok: false, reason: isIOS() && !standalone() ? 'Di iPhone/iPad, notifikasi hanya jalan bila aplikasi dipasang: Safari → Bagikan → "Tambah ke Layar Utama", lalu buka dari ikon itu (iOS 16.4+).' : 'Browser ini tidak mendukung Web Push.' };
    }
    if (isIOS() && !standalone()) return { ok: false, reason: 'Buka aplikasi dari ikon Layar Utama (Add to Home Screen) dulu — iOS hanya mengizinkan push untuk web app yang terpasang.' };
    return { ok: true, reason: '' };
  }
  const u8 = (b64) => { const s = (b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'); const r = atob(s), a = new Uint8Array(r.length); for (let i = 0; i < r.length; i++) a[i] = r.charCodeAt(i); return a; };
  async function pushState() {
    const sup = pushSupport(); if (!sup.ok) return { on: false, support: sup };
    try { const reg = await navigator.serviceWorker.ready; const sub = await reg.pushManager.getSubscription(); return { on: !!sub && Notification.permission === 'granted', permission: Notification.permission, support: sup }; }
    catch (e) { return { on: false, support: sup }; }
  }
  async function enablePush() {            // HARUS dipanggil dari tap pengguna (syarat iOS)
    const sup = pushSupport(); if (!sup.ok) throw new Error(sup.reason);
    const info = await KO.proxy.ping();
    if (!info.push) throw new Error('Worker belum punya VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY atau D1 — lihat panduan.');
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error('Izin notifikasi ditolak. Aktifkan lewat pengaturan browser/iOS untuk aplikasi ini.');
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: u8(info.vapidPublicKey) });
    await KO.proxy.call('/api/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON() } });
    return true;
  }
  async function disablePush() {
    const reg = await navigator.serviceWorker.ready; const sub = await reg.pushManager.getSubscription();
    if (sub) { try { await KO.proxy.call('/api/push/subscribe', { method: 'DELETE', body: { endpoint: sub.endpoint } }); } catch (e) { /* noop */ } await sub.unsubscribe(); }
    return true;
  }

  function start() {
    setTimeout(() => refresh().catch(() => {}), 1200);
    if (timer) clearInterval(timer);
    timer = setInterval(() => { refresh().catch(() => {}); }, 5 * 60 * 1000);          // juga menangkap pergantian hari (WIB)
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh().catch(() => {}); });
    KO.bus.on('data', () => { refresh().catch(() => {}); });
  }

  KO.reminders = {
    ALERT_TEXT, REMIND_DAYS, compute, isAck, refresh, ackAll, tryAck, contextFor, start,
    syncToServer, pullFromServer, importSheet, pushSupport, pushState, enablePush, disablePush,
    items: () => cur.slice(), source: () => source, lastError: () => lastErr, serverOn
  };
})();

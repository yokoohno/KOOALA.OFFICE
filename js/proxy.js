/* proxy.js — klien untuk Cloudflare Worker: PIN Kantor (localStorage) + panggilan /api/* */
(function () {
  'use strict';
  const KO = (window.KO = window.KO || {});
  const P = (KO.proxy = {});

  P.base = () => String((KO.store && KO.store.settings.proxyUrl) || KO.PROXY_URL || '').trim().replace(/\/+$/, '');
  P.pin = () => String((KO.store && KO.store.settings.pin) || '').trim();
  P.setPin = (v) => { KO.store.settings.pin = String(v || '').trim(); KO.store.saveSettings(); };
  P.ready = () => !!(P.base() && P.pin());
  P.headers = (extra) => Object.assign({ 'X-Office-Pin': P.pin() }, extra || {});

  class ProxyError extends Error { constructor(status, message) { super(message); this.status = status; } }
  P.ProxyError = ProxyError;
  P.pinMessage = 'PIN kantor salah atau belum diisi. Buka tombol 🔑 PIN lalu masukkan PIN yang benar.';

  /* panggil endpoint Worker. Mengembalikan JSON; melempar ProxyError (status 401 → pesan PIN ramah). */
  P.call = async function (path, opts) {
    opts = opts || {};
    if (!P.base()) throw new ProxyError(0, 'URL Worker belum diisi (⚙ API → URL Worker, atau PROXY_URL di js/config.js).');
    let res;
    try {
      res = await fetch(P.base() + path, { method: opts.method || 'GET', signal: opts.signal, headers: P.headers(opts.body ? { 'content-type': 'application/json' } : {}), body: opts.body ? JSON.stringify(opts.body) : undefined });
    } catch (e) { throw new ProxyError(0, 'Tidak bisa menghubungi Worker (jaringan / CORS / URL salah). Periksa URL Worker dan ALLOWED_ORIGIN.'); }
    let j = null; try { j = await res.json(); } catch (e) { /* noop */ }
    if (res.status === 401) { if (KO.ui && KO.ui.toast) KO.ui.toast('🔑 ' + P.pinMessage); throw new ProxyError(401, P.pinMessage); }
    if (!res.ok) throw new ProxyError(res.status, (j && (j.error && (j.error.message || j.error))) || 'Worker membalas ' + res.status + '.');
    return j || {};
  };
  P.ping = () => P.call('/api/ping');
})();

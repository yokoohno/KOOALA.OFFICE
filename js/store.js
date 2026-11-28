/* store.js — state + localStorage (dengan fallback memori) + event bus sederhana */
(function () {
  'use strict';
  const KO = (window.KO = window.KO || {});
  const K_STATE = 'kooala.office.v2';
  const K_SET = 'kooala.office.settings.v1';
  const memory = {};

  function lsGet(k) { try { return window.localStorage.getItem(k); } catch (e) { return memory[k] || null; } }
  function lsSet(k, v) { try { window.localStorage.setItem(k, v); } catch (e) { memory[k] = v; } }
  function parse(s, fallback) { try { return s ? JSON.parse(s) : fallback; } catch (e) { return fallback; } }

  /* ---- event bus ---- */
  const subs = {};
  KO.bus = {
    on(ev, fn) { (subs[ev] = subs[ev] || []).push(fn); },
    emit(ev, data) { (subs[ev] || []).slice().forEach((fn) => { try { fn(data); } catch (e) { console.error(e); } }); }
  };

  KO.uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  const CHANNELS = ['mili', 'lennon', 'ringo', 'paul', 'george', 'bhola', 'adit', 'group'];

  function defaults() {
    const chats = {};
    CHANNELS.forEach((c) => (chats[c] = []));
    return { v: 2, chats, tasks: [], works: [], seeded: false, ui: { bannerDismissed: false } };
  }

  function defaultSettings() {
    const hasBuiltin = !!(window.claude && typeof window.claude.use === 'function');
    return {
      provider: hasBuiltin ? 'builtin' : 'simulation',
      url: '', model: '', key: '',
      simFallback: true,   // jatuh ke simulasi (diberi label jelas) bila API gagal
      allowPaid: false,    // izin eksplisit untuk API berbayar (CLAUDE.md: jangan pakai kredit berbayar tanpa izin)
      clockSim: 'auto',
      n8nLennon: true,     // Lennon (Ideator) → n8n AI Agent
      n8nUrl: (KO.N8N && KO.N8N.url) || '',
      n8nKey: '',          // opsional: token Bearer bila webhook n8n memakai autentikasi
      n8nSid: ''           // id sesi per perangkat (dibuat otomatis)
    };
  }

  const state = Object.assign(defaults(), parse(lsGet(K_STATE), {}));
  CHANNELS.forEach((c) => { if (!Array.isArray(state.chats[c])) state.chats[c] = []; });
  if (!Array.isArray(state.tasks)) state.tasks = [];
  if (!Array.isArray(state.works)) state.works = [];
  if (!state.ui) state.ui = { bannerDismissed: false };

  const settings = Object.assign(defaultSettings(), parse(lsGet(K_SET), {}));

  // Task yang tertinggal "working" dari sesi sebelumnya sudah pasti terputus
  state.tasks.forEach((t) => {
    if (t.status === 'working' || t.status === 'queued') { t.status = 'failed'; t.error = 'Terputus saat aplikasi ditutup. Kirim ulang task bila perlu.'; }
  });

  let timer = null;
  function save() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      // batasi ukuran riwayat chat agar localStorage tidak penuh
      CHANNELS.forEach((c) => { if (state.chats[c].length > 200) state.chats[c] = state.chats[c].slice(-200); });
      let json = JSON.stringify(state);
      // gambar komik (data URL) besar: bila mendekati kuota localStorage, buang gambar dari hasil paling lama (tombol ↻ Ulang bisa membuatnya lagi)
      for (let i = state.works.length - 1; i >= 0 && json.length > 4200000; i--) {
        const w = state.works[i];
        if (w.images && w.images.some((m) => m.url)) {
          w.images = w.images.map((m) => (m.url ? { panel: m.panel, prompt: m.prompt, error: 'Gambar dibuang otomatis karena penyimpanan penuh. Tekan ↻ Ulang.' } : m));
          json = JSON.stringify(state);
        }
      }
      lsSet(K_STATE, json);
    }, 150);
  }
  function saveSettings() { lsSet(K_SET, JSON.stringify(settings)); KO.bus.emit('settings'); }

  KO.store = {
    state, settings, save, saveSettings, CHANNELS,

    addMsg(ch, from, text, extra) {
      const m = Object.assign({ id: KO.uid(), from, text, t: Date.now() }, extra || {});
      state.chats[ch].push(m); save(); KO.bus.emit('chat', { ch, msg: m });
      return m;
    },
    addTask(t) {
      const task = Object.assign({ id: KO.uid(), status: 'queued', t: Date.now() }, t);
      state.tasks.unshift(task); save(); KO.bus.emit('tasks', task); return task;
    },
    patchTask(id, patch) {
      const t = state.tasks.find((x) => x.id === id); if (!t) return null;
      Object.assign(t, patch); save(); KO.bus.emit('tasks', t); return t;
    },
    addWork(w) {
      const work = Object.assign({ id: KO.uid(), t: Date.now() }, w);
      state.works.unshift(work); save(); KO.bus.emit('works', work); return work;
    },
    patchWork(id, patch) {
      const w = state.works.find((x) => x.id === id); if (!w) return null;
      Object.assign(w, patch); save(); KO.bus.emit('works', w); return w;
    },
    removeWork(id) {
      state.works = state.works.filter((w) => w.id !== id); save(); KO.bus.emit('works', null);
    },
    clearChat(ch) { state.chats[ch] = []; save(); KO.bus.emit('chat', { ch }); }
  };
})();

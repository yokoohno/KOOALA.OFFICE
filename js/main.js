/* main.js — boot aplikasi: seed data, HUD, adegan 3D, loop jam kerja, service worker */
(function () {
  'use strict';
  const KO = (window.KO = window.KO || {});
  const $ = (s) => document.querySelector(s);
  let lastMode = null, lastLight = -99;

  function tick() {
    const min = KO.clock.nowMinutes();
    const st = KO.clock.status(min);
    KO.mode = st.mode;
    KO.ui.renderClock(min, st, KO.clock.sim);
    if (st.mode !== lastMode) { lastMode = st.mode; KO.ui.renderRoster(); }
    if (KO.scene.ready()) {
      if (Math.abs(min - lastLight) > 0.4 || min < lastLight) { lastLight = min; KO.scene.setTime(min); }
      KO.TEAM.forEach((e) => KO.scene.setState(e.id, { mode: st.mode, busy: !!KO.run.working[e.id], replying: KO.isReplying(e.id) }));
    }
  }

  function boot() {
    KO.seedIfNeeded();
    KO.clock.setSim('auto');
    KO.mode = KO.clock.status(KO.clock.nowMinutes()).mode;
    KO.ui.bindHud();

    let sceneErr = null;
    try { KO.scene.init($('#scene'), { onPick: (id) => (id ? KO.ui.openEmp(id) : KO.ui.onEmptyTap()) }); }
    catch (err) { sceneErr = err; console.error(err); }
    if (sceneErr) {
      const n = $('#noGL'); n.hidden = false;
      n.textContent = '⚠ Adegan 3D tidak bisa dimuat: ' + sceneErr.message + ' Panel chat, task, dan hasil kerja tetap bisa dipakai.';
    }

    KO.ui.renderRoster();
    if (KO.reminders) KO.reminders.start();
    KO.ui.initBanner();
    tick();
    setInterval(tick, 1000);
    KO.bus.on('status', tick);
    KO.bus.on('clockmode', () => { lastLight = -99; tick(); });

    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
      try { navigator.serviceWorker.register('sw.js').catch(() => { /* preview/sandbox: tidak didukung */ }); } catch (e) { /* noop */ }
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();

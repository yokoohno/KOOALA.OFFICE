/* clock.js — jam kerja berdasarkan jam perangkat, dengan mode simulasi */
(function () {
  'use strict';
  const KO = (window.KO = window.KO || {});
  const S = KO.SCHEDULE;
  let sim = { mode: 'auto', baseMin: 0, startedAt: 0 };

  function pad(n) { return String(n).padStart(2, '0'); }
  function fmt(min) { const h = Math.floor(min / 60) % 24, m = Math.floor(min % 60); return pad(h) + ':' + pad(m); }

  /* menit-sejak-tengah-malam (float) yang dipakai aplikasi */
  function nowMinutes() {
    if (sim.mode !== 'auto') {
      const m = sim.baseMin + (Date.now() - sim.startedAt) / 60000;
      return ((m % 1440) + 1440) % 1440;
    }
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
  }

  function modeAt(min) {
    if (min >= S.breakStart && min < S.breakEnd) return 'break';
    if (min >= S.open && min < S.close) return 'work';
    return 'closed';
  }

  function status(min) {
    const mode = modeAt(min);
    const label = {
      work: 'Kantor Buka · jam kerja',
      break: 'Istirahat (12:00–12:30)',
      closed: 'Kantor Tutup (Buka 05:00)'
    }[mode];
    return { mode, label };
  }

  function timeString(min) {
    const h = Math.floor(min / 60), m = Math.floor(min % 60), s = Math.floor((min * 60) % 60);
    return pad(h) + ':' + pad(m) + ':' + pad(s);
  }

  KO.clock = {
    nowMinutes, modeAt, status, timeString, fmt,
    get sim() { return sim.mode; },
    setSim(mode) {
      if (mode === 'auto') { sim = { mode: 'auto', baseMin: 0, startedAt: 0 }; }
      else { sim = { mode, baseMin: KO.SIM_TIMES[mode], startedAt: Date.now() }; }
    }
  };
})();

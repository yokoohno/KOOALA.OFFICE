/* billiards.js — fisika meja biliar 2D murni (tanpa Three.js): bola memantul, bertabrakan, masuk lubang.
   Koordinat lokal meja: x sepanjang meja (−HX..HX), z melebar (−HZ..HZ). */
(function () {
  'use strict';
  const KO = (window.KO = window.KO || {});
  const HX = 2.9, HZ = 1.5, R = 0.14;
  const POCKETS = [
    { x: -HX, z: -HZ, r: 0.36 }, { x: HX, z: -HZ, r: 0.36 }, { x: -HX, z: HZ, r: 0.36 }, { x: HX, z: HZ, r: 0.36 },
    { x: 0, z: -HZ, r: 0.3 }, { x: 0, z: HZ, r: 0.3 }
  ];
  /* 8-ball: id 0 = bola putih, 1–7 = solid, 8 = bola hitam, 9–15 = stripe (warna sama dengan 1–7) */
  const BASE = ['#ffd166', '#3a86ff', '#ef476f', '#9b5de5', '#ff9f43', '#2fbf71', '#a4343a'];
  const COLORS = ['#ffffff'].concat(BASE, ['#14141a'], BASE);
  const kindOf = (id) => (id === 0 ? 'cue' : id === 8 ? 'eight' : id < 8 ? 'solid' : 'stripe');

  /* ---- aturan 8-ball (murni, tanpa fisika) ----
     st = { groups:[g0,g1], open }   sh = { idx, brk, first (id bola pertama yang kena bola putih / null), pocketed:[id…], scratch, onEight }
     → { foul, reason, next, assign:[g0,g1]|null, winner, loser, rerack, ballInHand, cont } */
  function resolve(st, sh) {
    const me = sh.idx, opp = 1 - me, mine = st.open ? null : st.groups[me];
    const res = { foul: false, reason: '', next: opp, assign: null, winner: null, loser: null, rerack: false, ballInHand: false, cont: false };
    if (sh.pocketed.indexOf(8) >= 0) {
      if (sh.brk) { res.rerack = true; res.next = me; res.reason = '8-ball masuk saat break — rak ulang'; return res; }
      const bad = !sh.onEight ? '8-ball masuk sebelum semua bolanya habis' : sh.scratch ? 'bola putih ikut masuk saat menembak 8-ball' : sh.first !== 8 ? 'bola pertama yang kena bukan 8-ball' : '';
      if (bad) { res.winner = opp; res.loser = me; res.reason = bad; } else { res.winner = me; res.loser = opp; res.reason = '8-ball masuk dengan benar'; }
      return res;
    }
    let why = '';
    if (sh.scratch) why = 'bola putih masuk lubang';
    else if (sh.first == null) why = 'tidak mengenai bola apa pun';
    else if (sh.onEight) { if (sh.first !== 8) why = 'harus mengenai 8-ball dulu'; }
    else if (st.open) { if (sh.first === 8) why = 'mengenai 8-ball lebih dulu'; }
    else if (kindOf(sh.first) !== mine) why = sh.first === 8 ? 'mengenai 8-ball lebih dulu' : 'mengenai bola lawan lebih dulu';
    if (why) { res.foul = true; res.reason = why; res.ballInHand = true; return res; }
    const legal = sh.pocketed.filter((id) => id !== 0 && id !== 8);
    let grp = mine;
    if (st.open && !sh.brk && legal.length) {
      grp = kindOf(legal[0]); const other = grp === 'solid' ? 'stripe' : 'solid';
      res.assign = me === 0 ? [grp, other] : [other, grp];
    }
    res.cont = legal.length > 0 && (st.open || legal.some((id) => kindOf(id) === grp));
    res.next = res.cont ? me : opp;
    return res;
  }

  function create(opts) {
    opts = opts || {};
    const DEC = 1.3, REST_B = 0.95, REST_W = 0.8;
    const balls = COLORS.map((c, i) => ({ id: i, color: c, kind: kindOf(i), x: 0, z: 0, vx: 0, vz: 0, state: 'on', sink: 0, px: 0, pz: 0 }));
    let respawnAt = null, rerackAt = null, clock = 0, pocketedShot = 0, fresh = true, shotOn = false, first = null;

    function rack() {
      balls[0].x = -1.6; balls[0].z = 0;
      const sh = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = a[i]; a[i] = a[j]; a[j] = t; } return a; };
      const sol = sh([1, 2, 3, 4, 5, 6, 7]), str = sh([9, 10, 11, 12, 13, 14, 15]);
      const cs = sol.pop(), ct = str.pop(), pool = sh(sol.concat(str)), flip = Math.random() < 0.5;   // 8 di tengah baris 3; dua sudut belakang: satu solid + satu stripe
      const slot = new Array(15); slot[4] = 8; slot[10] = flip ? cs : ct; slot[14] = flip ? ct : cs;
      for (let i = 0; i < 15; i++) if (slot[i] == null) slot[i] = pool.pop();
      let k = 0;
      for (let r = 0; r < 5; r++) for (let c = 0; c <= r; c++) { const b = balls[slot[k++]]; b.x = 1.0 + r * 0.2526; b.z = (c - r / 2) * 0.29; }   // segitiga rapat, ujung depan di x = 1.0
      balls.forEach((b) => { b.vx = b.vz = 0; b.state = 'on'; b.sink = 0; });
      respawnAt = rerackAt = null; fresh = true; shotOn = false; first = null;
    }
    rack();

    function moving(b) { return b.state === 'on' && (b.vx * b.vx + b.vz * b.vz) > 0.0004; }
    function settled() { return respawnAt === null && rerackAt === null && balls.every((b) => b.state === 'gone' || (b.state === 'on' && !moving(b))); }

    function sub(dt) {
      for (const b of balls) {
        if (b.state === 'sinking') { b.sink += dt / 0.5; b.x += (b.px - b.x) * Math.min(1, dt * 10); b.z += (b.pz - b.z) * Math.min(1, dt * 10); if (b.sink >= 1) b.state = 'gone'; continue; }
        if (b.state !== 'on') continue;
        b.x += b.vx * dt; b.z += b.vz * dt;
        const sp = Math.hypot(b.vx, b.vz);
        if (sp > 0) { const ns = Math.max(0, sp - DEC * dt); b.vx *= ns / sp; b.vz *= ns / sp; if (ns < 0.02) { b.vx = b.vz = 0; } }
        // lubang
        for (const p of POCKETS) {
          if (Math.hypot(b.x - p.x, b.z - p.z) < p.r) {
            b.state = 'sinking'; b.sink = 0; b.px = p.x; b.pz = p.z; b.vx = b.vz = 0; pocketedShot++;
            if (opts.onPocket) opts.onPocket(b);
            break;
          }
        }
        if (b.state !== 'on') continue;
        // bantalan
        if (b.x < -HX + R) { b.x = -HX + R; b.vx = Math.abs(b.vx) * REST_W; }
        if (b.x > HX - R) { b.x = HX - R; b.vx = -Math.abs(b.vx) * REST_W; }
        if (b.z < -HZ + R) { b.z = -HZ + R; b.vz = Math.abs(b.vz) * REST_W; }
        if (b.z > HZ - R) { b.z = HZ - R; b.vz = -Math.abs(b.vz) * REST_W; }
      }
      // tabrakan antar bola
      for (let i = 0; i < balls.length; i++) {
        const a = balls[i]; if (a.state !== 'on') continue;
        for (let j = i + 1; j < balls.length; j++) {
          const b = balls[j]; if (b.state !== 'on') continue;
          const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz);
          if (d >= 2 * R || d === 0) continue;
          if (shotOn && first === null && (i === 0 || j === 0)) first = i === 0 ? j : i;                   // bola pertama yang disentuh bola putih
          const nx = dx / d, nz = dz / d, ov = (2 * R - d) / 2;
          a.x -= nx * ov; a.z -= nz * ov; b.x += nx * ov; b.z += nz * ov;
          const rv = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
          if (rv < 0) { const imp = -(1 + REST_B) * rv / 2; a.vx -= imp * nx; a.vz -= imp * nz; b.vx += imp * nx; b.vz += imp * nz; }
        }
      }
    }

    function step(dt) {
      clock += dt;
      const n = 4; for (let i = 0; i < n; i++) sub(dt / n);
      if (balls[0].state === 'gone' && respawnAt === null) respawnAt = clock + 1.0;
      if (respawnAt !== null && clock >= respawnAt) {
        let x = -1.6; const c = balls[0];
        while (balls.some((b) => b !== c && b.state === 'on' && Math.hypot(b.x - x, b.z) < 2 * R + 0.02) && x > -HX + 0.3) x -= 0.3;
        c.x = x; c.z = 0; c.vx = c.vz = 0; c.state = 'on'; c.sink = 0; respawnAt = null;
      }
    }
    function shoot(dx, dz, speed) {
      const c = balls[0]; if (c.state !== 'on') return false;
      const d = Math.hypot(dx, dz) || 1; c.vx = dx / d * speed; c.vz = dz / d * speed; pocketedShot = 0; fresh = false; shotOn = true; first = null; return true;
    }
    /* tangan di tangan (ball in hand): taruh bola putih di titik bebas */
    function placeCue(x, z) { const c = balls[0]; c.x = x; c.z = z; c.vx = c.vz = 0; c.state = 'on'; c.sink = 0; respawnAt = null; }
    function freeSpot(x0, x1) {
      for (let k = 0; k < 40; k++) {
        const x = x0 + Math.random() * (x1 - x0), z = (Math.random() * 2 - 1) * (HZ - 0.5);
        if (!balls.some((b) => b.id && b.state === 'on' && Math.hypot(b.x - x, b.z - z) < 2 * R + 0.12)) return { x, z };
      }
      return { x: -2.3, z: 0 };
    }
    return { balls, step, shoot, settled, rack, placeCue, freeSpot, isFresh: () => fresh, firstContact: () => first, cue: () => balls[0], pocketedLastShot: () => pocketedShot, HX, HZ, R, POCKETS };
  }
  KO.Billiards = { create, resolve, kindOf, HX, HZ, R, POCKETS };
})();

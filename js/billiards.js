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
  const COLORS = ['#ffffff', '#ffd166', '#4cc9f0', '#ff6b9d', '#b388ff', '#ff9f43', '#7bed9f'];

  function create(opts) {
    opts = opts || {};
    const DEC = 1.3, REST_B = 0.95, REST_W = 0.8;
    const balls = COLORS.map((c, i) => ({ id: i, color: c, x: 0, z: 0, vx: 0, vz: 0, state: 'on', sink: 0, px: 0, pz: 0 }));
    let respawnAt = null, rerackAt = null, clock = 0, pocketedShot = 0;

    function rack() {
      balls[0].x = -1.6; balls[0].z = 0;
      const rows = [[0], [-0.5, 0.5], [-1, 0, 1]];
      let k = 1;
      rows.forEach((row, ri) => row.forEach((o) => { const b = balls[k++]; b.x = 1.0 + ri * 0.25; b.z = o * 0.29; }));
      balls.forEach((b) => { b.vx = b.vz = 0; b.state = 'on'; b.sink = 0; });
      respawnAt = rerackAt = null;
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
      const colored = balls.slice(1);
      if (balls[0].state === 'gone' && respawnAt === null) respawnAt = clock + 1.0;
      if (respawnAt !== null && clock >= respawnAt) {
        let x = -1.6; const c = balls[0];
        while (balls.some((b) => b !== c && b.state === 'on' && Math.hypot(b.x - x, b.z) < 2 * R + 0.02) && x > -HX + 0.3) x -= 0.3;
        c.x = x; c.z = 0; c.vx = c.vz = 0; c.state = 'on'; c.sink = 0; respawnAt = null;
      }
      if (colored.every((b) => b.state === 'gone') && rerackAt === null) rerackAt = clock + 1.6;
      if (rerackAt !== null && clock >= rerackAt) rack();
    }
    function shoot(dx, dz, speed) {
      const c = balls[0]; if (c.state !== 'on') return false;
      const d = Math.hypot(dx, dz) || 1; c.vx = dx / d * speed; c.vz = dz / d * speed; pocketedShot = 0; return true;
    }
    return { balls, step, shoot, settled, rack, cue: () => balls[0], pocketedLastShot: () => pocketedShot, HX, HZ, R, POCKETS };
  }
  KO.Billiards = { create, HX, HZ, R, POCKETS };
})();

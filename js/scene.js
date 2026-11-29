/* scene.js — kantor 3D bergaya Roblox (Three.js r128): ruangan, properti, karakter blok, monitor, kamera, cahaya sesuai jam, perilaku karyawan.
   Bergantung pada: nav.js (jalur jalan) dan billiards.js (fisika biliar). */
(function () {
  'use strict';
  const KO = (window.KO = window.KO || {});
  const S = (KO.scene = {});
  const T = window.THREE;

  /* ====== konstanta tata letak (mengikuti denah: x ke kanan, z ke depan/penonton, dinding jendela di z0) ====== */
  const ROOM = { x0: -20, x1: 20, z0: -12, z1: 13, h: 11 };   // 40 × 25
  const CZ = (ROOM.z0 + ROOM.z1) / 2;            // pusat ruangan di sumbu z
  const RW = ROOM.x1 - ROOM.x0, RD = ROOM.z1 - ROOM.z0;
  const DESK_Y = 1.9, DESK_LEN = 7.0, DESK_D = 2.4;
  const CHAR_SCALE = 0.6, PELVIS_Y = 1.2, SIDE = 1.5;
  const S0 = -1.2;                               // posisi kursi/monitor di meja (lokal x)
  /* Blok meja tim 3×2: 2 baris meja panjang (ukuran total tetap 14 × 2.4) yang saling berhadapan, tiap baris dibagi 3 slot PC.
     Baris belakang (utara, z kecil): Lennon · Ringo · Bhola. Baris depan (selatan): Paul · George · Adit. Meja Mili (Founder) terpisah. */
  const AD = { cx: -3.8, zc: -4.0 };             // meja Founder (Mili): terpisah, dekat kopi / rak buku / lounge
  const ROW_X0 = 1.2, ROW_LEN = 14.0, ROW_CX = ROW_X0 + ROW_LEN / 2, SLOT_W = ROW_LEN / 3;
  const SLOTX = [0, 1, 2].map((i) => ROW_X0 + SLOT_W * (i + 0.5));   // pusat tiap slot (x dunia)
  const ROW_ZB = 3.6, ROW_ZF = ROW_ZB + DESK_D;                      // baris belakang & depan menempel rapat (tanpa celah)
  const LAYOUT = {
    mili:   { cx: AD.cx, zc: AD.zc, back: true, around: 0.9, sx: AD.cx - S0 },   // Founder; keluar kursi lewat ujung kanan meja (x 0.9) lalu ke lorong
    lennon: { sx: SLOTX[0], zc: ROW_ZB, back: true,  slot: 0 },  // Ideator
    ringo:  { sx: SLOTX[1], zc: ROW_ZB, back: true,  slot: 1 },  // Scriptwriter
    bhola:  { sx: SLOTX[2], zc: ROW_ZB, back: true,  slot: 2 },  // Librarian & Financial Planner
    paul:   { sx: SLOTX[0], zc: ROW_ZF, back: false, slot: 0 },  // Producer (2 monitor)
    george: { sx: SLOTX[1], zc: ROW_ZF, back: false, slot: 1 },  // QC
    adit:   { sx: SLOTX[2], zc: ROW_ZF, back: false, slot: 2 }   // Client & Reminder
  };
  const ZB = -0.2, ZF = 10.2;                    // lorong di belakang baris belakang & di depan baris depan
  const TBL = { x: -11, z: 7.5 };                // pusat meja biliar (kiri-depan)
  const MEET = { x: 15.8, z: -6.0 };             // meja bundar area diskusi (kanan-belakang)
  const PANTRY = { x: 8.2, z: ROOM.z0 + 1.0 };   // meja & mesin kopi (menempel dinding belakang)
  const WATER = { x: PANTRY.x - 3.7, z: ROOM.z0 + 0.95 };      // dispenser galon (di kiri mesin kopi)
  const BOARD_Z = ROOM.z0 + 1.6;                 // berdiri di depan papan tugas ruang meeting (dinding belakang x 15.8)
  const SOFA = { x: -18.3, z: -4.2 };            // sofa menempel dinding kiri, menghadap +x
  const GLASS_X1 = 11.4, GLASS_X2 = -8.4;        // sekat kaca: meeting|kopi dan Art Director|lounge
  const CLOTH_Y = 1.55;
  const CHAIR_COLOR = '#5a6272';                 // abu-abu slate sedang-gelap untuk semua kursi

  function seatOf(id) { const L = LAYOUT[id]; return L.back ? { x: L.sx, z: L.zc - 2.2, rot: 0 } : { x: L.sx, z: L.zc + 2.2, rot: Math.PI }; }
  function sideOf(id) { const s = seatOf(id), L = LAYOUT[id]; return { x: L.around !== undefined ? L.around : s.x + (L.back ? -SIDE : SIDE), z: s.z }; }
  function exitOf(id) { const s = seatOf(id), L = LAYOUT[id]; return { x: L.around !== undefined ? L.around : s.x + (L.back ? -SIDE : SIDE), z: L.back ? ZB : ZF }; }

  /* ====== state ====== */
  let renderer, scene, camera, ray, canvasEl;
  let sunLight, hemi, glassMats = [], glow = null;
  const lamps = [];       // {light, k}
  const walls = {};       // nama -> group (dinding + semua yang menempel padanya)
  const chars = {};       // id -> char
  const monitors = [];    // semua monitor
  const pickables = [];
  const steams = [];
  const mats = {};
  const view = { yaw: 0.62, pitch: 0.6, dist: 52, tx: 0, ty: 2, tz: 0 };
  const goal = Object.assign({}, view);
  let followId = null, selectedId = null, onPick = null, panelShift = { x: 0, y: 0 };
  let portrait = false, running = false, lastT = 0, simHour = 10, manual = false, anyOpen = true;
  let sim = null, ballMeshes = [], cueG = null, ring = null, board = null;
  const game = { turn: 0, shooter: null, score: [0, 0], pocketed: [], scratch: false, groups: [null, null], open: true, inHand: false, over: null, msg: '', needRack: false };   // 8-ball 2 pemain: giliran, penembak aktif, jumlah menang, grup (solid/stripe), meja terbuka, ball-in-hand, pemenang

  /* ====== util ====== */
  function M(color) { return mats[color] || (mats[color] = new T.MeshLambertMaterial({ color })); }
  function box(parent, w, h, d, x, y, z, color, o) {
    o = o || {};
    const m = new T.Mesh(new T.BoxGeometry(w, h, d), o.mat || M(color));
    m.position.set(x, y, z);
    m.castShadow = o.cast !== false; m.receiveShadow = o.recv !== false;
    if (o.rx) m.rotation.x = o.rx; if (o.ry) m.rotation.y = o.ry;
    (parent || scene).add(m);
    return m;
  }
  function basic(color, op) { return new T.MeshBasicMaterial({ color, transparent: op !== undefined, opacity: op === undefined ? 1 : op }); }
  function canvasTex(w, h, draw) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new T.CanvasTexture(c);
    t.anisotropy = 4;
    return { tex: t, canvas: c };
  }
  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function rand(a, b) { return a + Math.random() * (b - a); }
  function nearestAngle(cur, target) { return target + Math.PI * 2 * Math.round((cur - target) / (Math.PI * 2)); }
  function ease(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }

  /* ====== ruangan ====== */
  function floorTexture() {
    return canvasTex(512, 512, (x, w, h) => {
      const tones = ['#b07a45', '#a5703c', '#b98550', '#9a6836', '#ad7843', '#a06c3a'];
      const rows = 8, rh = h / rows;
      let seed = 7; const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
      for (let r = 0; r < rows; r++) {
        let px = -((r * 83) % 160);
        while (px < w) {
          const len = 150 + rnd() * 110;
          x.fillStyle = tones[Math.floor(rnd() * tones.length)]; x.fillRect(px, r * rh, len, rh);
          x.fillStyle = 'rgba(60,35,15,.18)'; x.fillRect(px, r * rh, 2, rh);
          x.strokeStyle = 'rgba(70,40,15,.10)'; x.lineWidth = 1;
          for (let g = 0; g < 3; g++) { const gy = r * rh + 6 + rnd() * (rh - 12); x.beginPath(); x.moveTo(px + 4, gy); x.lineTo(px + len - 4, gy + (rnd() - .5) * 4); x.stroke(); }
          px += len;
        }
        x.fillStyle = 'rgba(50,28,10,.28)'; x.fillRect(0, r * rh, w, 2);
      }
    }).tex;
  }

  /* dinding = group dengan sumbu lokal: x sepanjang dinding, y ke atas, +z ke dalam ruangan.
     Semua yang menempel (jendela, logo, papan, rak) jadi anak group → ikut hilang saat dinding disembunyikan. */
  function wallGroup(name, x, z, ry, w, color) {
    const g = new T.Group(); g.position.set(x, 0, z); g.rotation.y = ry; scene.add(g);
    const m = new T.Mesh(new T.PlaneGeometry(w, ROOM.h), new T.MeshLambertMaterial({ color }));
    m.position.y = ROOM.h / 2; m.receiveShadow = true; g.add(m);
    box(g, w, 0.5, 0.3, 0, 0.25, 0.15, '#5b4330', { cast: false });          // list dinding
    g.userData.n = new T.Vector3(Math.sin(ry), 0, Math.cos(ry));
    walls[name] = g;
    return g;
  }
  function windowAt(g, lx, y, w, h) {
    const wg = new T.Group(); wg.position.set(lx, y, 0); g.add(wg);
    const glassMat = new T.MeshBasicMaterial({ color: 0x8fb0c6 });
    glassMats.push(glassMat);
    const glass = new T.Mesh(new T.PlaneGeometry(w, h), glassMat); glass.position.z = 0.05; wg.add(glass);
    const f = '#e9dcc6', t = 0.28;
    box(wg, w + t * 2, t, 0.3, 0, h / 2 + t / 2, 0.12, f, { cast: false });
    box(wg, w + t * 2, t, 0.3, 0, -h / 2 - t / 2, 0.12, f, { cast: false });
    box(wg, t, h, 0.3, -w / 2 - t / 2, 0, 0.12, f, { cast: false });
    box(wg, t, h, 0.3, w / 2 + t / 2, 0, 0.12, f, { cast: false });
    box(wg, 0.16, h, 0.2, 0, 0, 0.12, f, { cast: false });
    box(wg, w, 0.16, 0.2, 0, 0, 0.12, f, { cast: false });
    box(wg, w + 0.8, 0.2, 0.6, 0, -h / 2 - t - 0.1, 0.3, '#d9c9ae', { cast: false });
  }

  /* logo resmi kooala.inc: PNG transparan (embed di logo.js) digambar di atas panel abu-abu gelap + efek neon */
  function drawLogoCanvas(ctx, w, h, img) {
    const g = ctx.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#32343b'); g.addColorStop(1, '#25272d');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(255,255,255,.025)'; for (let y = 0; y < h; y += 6) ctx.fillRect(0, y, w, 1);
    if (img) {
      const iw = w * 0.9, ih = iw / (img.width / img.height), ix = (w - iw) / 2, iy = (h - ih) / 2;
      ctx.save(); ctx.shadowColor = 'rgba(255,214,10,.85)'; ctx.shadowBlur = 26; ctx.drawImage(img, ix, iy, iw, ih); ctx.restore();   // glow neon
      ctx.drawImage(img, ix, iy, iw, ih);                                                                                           // garis tajam
    } else {
      ctx.fillStyle = '#ffee3a'; ctx.font = '800 190px Fredoka, "Arial Rounded MT Bold", system-ui'; ctx.textAlign = 'center';
      ctx.shadowColor = 'rgba(255,214,10,.8)'; ctx.shadowBlur = 24; ctx.fillText('kooala inc.', w / 2, h * 0.55);
      ctx.shadowBlur = 0; ctx.fillStyle = '#fff'; ctx.font = '70px "Segoe Script","Bradley Hand",cursive'; ctx.fillText('plan now chill later', w / 2, h * 0.8);
    }
  }
  const LOGO_SCALE = 0.7;                       // papan logo = 70% dari ukuran awal (lebar 9.8 × tinggi 3.3)
  function buildLogo(g, lx, y) {
    const k = LOGO_SCALE, bw = 9.8 * k, bh = 3.3 * k, TW = 1568, TH = Math.round(TW * bh / bw);
    const lg = canvasTex(TW, TH, (x, w, h) => drawLogoCanvas(x, w, h, null));
    lg.tex.anisotropy = 8;
    if (KO.LOGO_DATA) {
      const img = new Image();
      img.onload = () => { drawLogoCanvas(lg.canvas.getContext('2d'), TW, TH, img); lg.tex.needsUpdate = true; };
      img.src = KO.LOGO_DATA;
    }
    // cahaya LED kuning hangat di belakang bingkai
    const halo = canvasTex(256, 128, (x) => {
      const r = x.createRadialGradient(128, 64, 8, 128, 64, 126); r.addColorStop(0, 'rgba(255,200,60,.85)'); r.addColorStop(.55, 'rgba(255,190,50,.35)'); r.addColorStop(1, 'rgba(255,190,50,0)');
      x.fillStyle = r; x.fillRect(0, 0, 256, 128);
    }).tex;
    glow = new T.Mesh(new T.PlaneGeometry(bw + 4.6 * k, bh + 3.2 * k), new T.MeshBasicMaterial({ map: halo, transparent: true, opacity: 0.5, blending: T.AdditiveBlending, depthWrite: false }));
    glow.position.set(lx, y, 0.03); g.add(glow);
    const led = new T.MeshBasicMaterial({ color: 0xffcf5a });
    const o = (0.34 + 0.12) * k, sd = 0.1 * k;
    box(g, bw + o * 2 + sd * 2, sd, sd, lx, y + bh / 2 + o, 0.06, null, { mat: led, cast: false });
    box(g, bw + o * 2 + sd * 2, sd, sd, lx, y - bh / 2 - o, 0.06, null, { mat: led, cast: false });
    box(g, sd, bh + o * 2, sd, lx - bw / 2 - o, y, 0.06, null, { mat: led, cast: false });
    box(g, sd, bh + o * 2, sd, lx + bw / 2 + o, y, 0.06, null, { mat: led, cast: false });
    // papan + bingkai kayu tipis hangat
    box(g, bw, bh, 0.16, lx, y, 0.12, '#2a2c31', { cast: false });
    const plane = new T.Mesh(new T.PlaneGeometry(bw, bh), new T.MeshBasicMaterial({ map: lg.tex, color: 0xe6e6e6 }));
    plane.position.set(lx, y, 0.21); g.add(plane);
    const ft = 0.3 * k, fd = 0.3 * k, fc = '#b07a45';
    box(g, bw + ft * 2, ft, fd, lx, y + bh / 2 + ft / 2, 0.15, fc, { cast: false });
    box(g, bw + ft * 2, ft, fd, lx, y - bh / 2 - ft / 2, 0.15, fc, { cast: false });
    box(g, ft, bh, fd, lx - bw / 2 - ft / 2, y, 0.15, fc, { cast: false });
    box(g, ft, bh, fd, lx + bw / 2 + ft / 2, y, 0.15, fc, { cast: false });
  }

  /* whiteboard Kanban kecil + sticky notes warna-warni */
  function buildKanban(g, lx, y) {
    const bw = 6.2, bh = 3.8, TW = 1024, TH = Math.round(TW * bh / bw);
    const tex = canvasTex(TW, TH, (x, w, h) => {
      x.fillStyle = '#f7f7f2'; x.fillRect(0, 0, w, h);
      const cols = [['TO DO', '#ef476f'], ['DOING', '#ffb703'], ['DONE', '#06d6a0']], cw = w / 3;
      cols.forEach((c, i) => {
        if (i) { x.fillStyle = '#d5d7dd'; x.fillRect(i * cw - 2, 14, 4, h - 28); }
        x.fillStyle = c[1]; x.font = '700 40px Fredoka, "Arial Rounded MT Bold", system-ui'; x.textAlign = 'center'; x.fillText(c[0], i * cw + cw / 2, 64);
        x.fillRect(i * cw + 40, 78, cw - 80, 6);
      });
      const cs = ['#ffd166', '#ff9ec4', '#7fdcff', '#9be37a', '#c9a8ff', '#ffb27a'], cnt = [4, 3, 3];
      let seed = 11; const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
      cnt.forEach((n, ci) => {
        for (let k = 0; k < n; k++) {
          const nx = ci * cw + 34 + (k % 2) * 150, ny = 110 + Math.floor(k / 2) * 150 + (k % 2) * 14, s = 128;
          x.save(); x.translate(nx + s / 2, ny + s / 2); x.rotate((rnd() - 0.5) * 0.08);
          x.shadowColor = 'rgba(0,0,0,.22)'; x.shadowBlur = 8; x.shadowOffsetY = 4;
          x.fillStyle = cs[(ci * 2 + k) % cs.length]; x.fillRect(-s / 2, -s / 2, s, s); x.shadowColor = 'transparent';
          x.fillStyle = 'rgba(0,0,0,.35)'; x.fillRect(-s / 2 + 16, -s / 2 + 30, s - 40, 7); x.fillRect(-s / 2 + 16, -s / 2 + 52, s - 64, 7); x.fillRect(-s / 2 + 16, -s / 2 + 74, s - 52, 7);
          x.restore();
        }
      });
    }).tex;
    const fc = '#cfd3dc';
    box(g, bw + 0.3, bh + 0.3, 0.18, lx, y, 0.09, fc, { cast: false });
    const p = new T.Mesh(new T.PlaneGeometry(bw, bh), new T.MeshBasicMaterial({ map: tex, color: 0xdddddd })); p.position.set(lx, y, 0.19); g.add(p);
    box(g, bw * 0.7, 0.14, 0.4, lx, y - bh / 2 - 0.2, 0.3, '#b9bec9', { cast: false });          // baki spidol
    [['#ef476f', -1.2], ['#3a86ff', -0.5], ['#222', 0.2]].forEach((m) => box(g, 0.5, 0.1, 0.1, lx + m[1], y - bh / 2 - 0.08, 0.42, m[0], { cast: false }));
  }

  /* rak tongkat biliar di dinding kanan */
  function buildCueRack(g, lx) {
    box(g, 2.3, 5.2, 0.14, lx, 3.3, 0.08, '#8b5a2b');
    [1.5, 4.7].forEach((yy) => box(g, 2.1, 0.3, 0.55, lx, yy, 0.3, '#6a4220'));
    [-0.75, -0.25, 0.25, 0.75].forEach((o, i) => {
      box(g, 0.13, 4.7, 0.13, lx + o, 3.1, 0.35, i % 2 ? '#e8c99b' : '#d9b27c');
      box(g, 0.17, 1.3, 0.17, lx + o, 1.0, 0.35, '#3a2615');
    });
  }

  /* sekat kaca tipis: bingkai kayu ramping + kaca bening transparan. (x0,z0)→(x1,z1) */
  function glassWall(x0, z0, x1, z1, h) {
    const dx = x1 - x0, dz = z1 - z0, L = Math.hypot(dx, dz);
    const g = new T.Group(); g.position.set((x0 + x1) / 2, 0, (z0 + z1) / 2); g.rotation.y = Math.atan2(-dz, dx); scene.add(g);
    const pane = new T.Mesh(new T.PlaneGeometry(L - 0.2, h - 0.5), new T.MeshBasicMaterial({ color: 0xbfe3f2, transparent: true, opacity: 0.2, side: T.DoubleSide, depthWrite: false }));
    pane.position.y = 0.3 + (h - 0.5) / 2; pane.renderOrder = 3; g.add(pane);
    const fr = '#c9b48f';
    box(g, L, 0.3, 0.2, 0, 0.15, 0, '#5b4330', { cast: false });                       // rel bawah (sama dengan list dinding)
    box(g, L, 0.16, 0.16, 0, h, 0, fr, { cast: false });                              // rel atas
    const n = Math.max(1, Math.round(L / 3.2));
    for (let i = 0; i <= n; i++) box(g, 0.16, h, 0.16, -L / 2 + 0.08 + i * (L - 0.16) / n, h / 2, 0, fr, { cast: false });   // tiang
    return g;
  }
  /* dinding rendah (sekat setengah tinggi) */
  function lowWall(x0, x1, z, h) {
    const L = Math.abs(x1 - x0), cx = (x0 + x1) / 2;
    box(null, L, h, 0.3, cx, h / 2, z, '#e9dcc6'); box(null, L + 0.2, 0.15, 0.5, cx, h + 0.07, z, '#5b4330', { cast: false });
  }

  function buildRoom() {
    const ft = floorTexture(); ft.wrapS = ft.wrapT = T.RepeatWrapping; ft.repeat.set(RW / 4, RD / 4);
    const floor = new T.Mesh(new T.PlaneGeometry(RW, RD), new T.MeshLambertMaterial({ map: ft }));
    floor.rotation.x = -Math.PI / 2; floor.position.set(0, 0, CZ); floor.receiveShadow = true; scene.add(floor);

    const back = wallGroup('back', 0, ROOM.z0, 0, RW, '#8a7d72');
    const left = wallGroup('left', ROOM.x0, CZ, Math.PI / 2, RD, '#7c746e');
    const right = wallGroup('right', ROOM.x1, CZ, -Math.PI / 2, RD, '#85786d');
    wallGroup('front', (GLASS_X2 + ROOM.x1) / 2, ROOM.z1, Math.PI, ROOM.x1 - GLASS_X2, '#8a7d72');   // dinding depan mulai x −8.4; sisi kiri = Gaming Room (dinding rendah + pintu)

    // jendela (hanya di tempat yang bebas dari rak/mesin kopi di depannya)
    const WMID = (GLASS_X1 + GLASS_X2) / 2;                                // dua jendela dipusatkan di antara kedua sekat kaca (jarak bersih kiri = kanan ≈ 4.3)
    [WMID - 3.0, WMID + 3.0].forEach((x) => windowAt(back, x, 5.6, 4.6, 3.8));
    windowAt(left, -(-4.2 - CZ), 5.0, 4.6, 3.8);                          // lounge (di atas sandaran sofa)
    windowAt(right, MEET.z - CZ, 5.0, 4.6, 3.8);                          // area diskusi
    buildLogo(right, ((-1.0 + (ROOM.z1 - 1.5)) / 2) - CZ, 7.78 - 3.3 * LOGO_SCALE / 2);   // dinding kanan: di tengah antara dua tanaman (z −1 dan 11.5), sisi atas sejajar bingkai jendela
    buildKanban(back, 15.8, 4.9);                                         // papan tugas = "whiteboard" area diskusi
    buildCueRack(left, -(TBL.z - CZ));                                    // rak tongkat biliar di dinding kiri, sejajar meja biliar

    // sekat kaca + dinding rendah lounge. Celah (± 4 unit) antara ujung kaca dan dinding rendah = jalan masuk lounge
    glassWall(GLASS_X1, ROOM.z0, GLASS_X1, -3.5, 5.0);                    // ruang diskusi | area kopi
    glassWall(GLASS_X2, ROOM.z0, GLASS_X2, -2.5, 5.0);                    // meja Art Director | rak buku/lampu/lounge
    lowWall(ROOM.x0, -12, -0.5, 2.4);                                      // batas depan lounge
    buildGamingRoom();
  }

  /* ====== GAMING ROOM (ekstensi di luar dinding depan, sejajar meja biliar; ukuran = lounge 11.6 × 11.5) ====== */
  const GM = { x0: ROOM.x0, x1: GLASS_X2, z0: ROOM.z1, z1: ROOM.z1 + 11.5 };
  const GM_DOOR = { x0: -18.4, x1: -14.0 };                 // bukaan di dinding (dekat sudut, jauh dari meja biliar)
  const GM_TV = { x: -15.4, z: GM.z1 - 0.75 };              // meja TV menempel dinding luar, TV menghadap ke dalam (−z)
  const GM_SOFA = { x: -15.4, z: 18.2 };                    // sofa 2-seater, menghadap TV (+z)
  const GM_SEAT_X = [GM_SOFA.x + 0.95, GM_SOFA.x - 0.95], GM_SEAT_Z = GM_SOFA.z + 0.45, GM_FRONT_Z = GM_SOFA.z + 2.2;
  const gm = { level: 0, next: 0, mat: null, tex: null, ctx: null, bg: null, light: null, glow: null, pads: [], led: null, W: 512, H: 288 };

  /* wallpaper layar: loading screen bergaya sunset neon pink-ungu-oranye (desain orisinal "NEON COAST VI", bukan logo/aset game berhak cipta) */
  function tvBackdrop(w, h) {
    const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
    const hz = h * 0.62; let seed = 11; const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
    let g = x.createLinearGradient(0, 0, 0, hz);
    [[0, '#1c0847'], [0.35, '#6a23b8'], [0.62, '#ff3d9a'], [0.85, '#ff8a3d'], [1, '#ffd166']].forEach((s) => g.addColorStop(s[0], s[1])); x.fillStyle = g; x.fillRect(0, 0, w, hz + 1);
    x.fillStyle = 'rgba(255,255,255,.75)'; for (let i = 0; i < 46; i++) x.fillRect(rnd() * w, rnd() * hz * 0.5, 1.6, 1.6);
    const sx = w * 0.5, sy = hz - h * 0.02, sr = h * 0.27;
    g = x.createLinearGradient(0, sy - sr, 0, sy + sr); g.addColorStop(0, '#ffe27a'); g.addColorStop(0.55, '#ff9a3d'); g.addColorStop(1, '#ff3d7a');
    x.fillStyle = g; x.beginPath(); x.arc(sx, sy, sr, Math.PI, 0); x.fill();                      // matahari terbenam (setengah di atas cakrawala)
    x.fillStyle = '#ff5a96'; for (let k = 0; k < 4; k++) x.fillRect(sx - sr, sy - sr * (0.05 + k * 0.18), sr * 2, 2 + k * 1.6);
    x.fillStyle = '#2a0f55'; let px = 0;                                                          // siluet gedung
    while (px < w) { const bw = 12 + rnd() * 22, bh = h * (0.05 + rnd() * 0.16); x.fillRect(px, hz - bh, bw, bh); px += bw + 1 + rnd() * 3; }
    x.fillStyle = 'rgba(255,160,210,.8)'; for (let i = 0; i < 60; i++) x.fillRect(rnd() * w, hz - rnd() * h * 0.18, 1.5, 2);
    g = x.createLinearGradient(0, hz, 0, h); g.addColorStop(0, '#3a0d63'); g.addColorStop(1, '#10032a'); x.fillStyle = g; x.fillRect(0, hz, w, h - hz);
    x.strokeStyle = 'rgba(255,79,160,.55)'; x.lineWidth = 1.2;                                    // grid jalan neon
    for (let i = 1; i <= 7; i++) { const y = hz + (h - hz) * Math.pow(i / 7, 2); x.beginPath(); x.moveTo(0, y); x.lineTo(w, y); x.stroke(); }
    for (let k = -9; k <= 9; k++) { x.beginPath(); x.moveTo(w / 2 + k * 10, hz); x.lineTo(w / 2 + k * w * 0.11, h); x.stroke(); }
    x.strokeStyle = '#12042b'; x.lineCap = 'round';                                               // pohon palem
    [[w * 0.09, -1], [w * 0.92, 1]].forEach((p) => {
      const bx = p[0], dir = p[1], tx = bx + dir * -16, ty = h * 0.3;
      x.lineWidth = 7; x.beginPath(); x.moveTo(bx, h); x.quadraticCurveTo(bx + dir * 14, h * 0.6, tx, ty); x.stroke();
      x.lineWidth = 4.5; for (let f = 0; f < 7; f++) { const a = -Math.PI * (0.05 + f * 0.15) - (dir > 0 ? 0 : 0); const L = 40 + (f % 3) * 7; x.beginPath(); x.moveTo(tx, ty); x.quadraticCurveTo(tx + Math.cos(a) * L * 0.6, ty + Math.sin(a) * L * 0.6 - 6, tx + Math.cos(a) * L, ty + Math.sin(a) * L * 0.55 + 16); x.stroke(); }
    });
    x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineJoin = 'round';
    x.font = 'italic 900 ' + Math.round(h * 0.15) + 'px "Arial Black", Impact, system-ui, sans-serif';
    g = x.createLinearGradient(0, h * 0.09, 0, h * 0.25); g.addColorStop(0, '#ffd166'); g.addColorStop(1, '#ff3d9a');
    x.shadowColor = 'rgba(255,61,154,.9)'; x.shadowBlur = 16; x.lineWidth = 3; x.strokeStyle = '#2a0f55'; x.strokeText('NEON COAST', w / 2, h * 0.17); x.fillStyle = g; x.fillText('NEON COAST', w / 2, h * 0.17);
    x.font = 'italic 900 ' + Math.round(h * 0.3) + 'px "Arial Black", Impact, system-ui, sans-serif';
    g = x.createLinearGradient(0, h * 0.25, 0, h * 0.55); g.addColorStop(0, '#ff8a3d'); g.addColorStop(1, '#ff2f8f');
    x.lineWidth = 4; x.strokeStyle = '#fff3'; x.strokeText('VI', w / 2, h * 0.43); x.fillStyle = g; x.fillText('VI', w / 2, h * 0.43);
    x.shadowBlur = 0; x.fillStyle = 'rgba(0,0,0,.10)'; for (let y = 0; y < h; y += 3) x.fillRect(0, y, w, 1);   // scanline
    g = x.createRadialGradient(w / 2, h / 2, h * 0.35, w / 2, h / 2, w * 0.62); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.45)'); x.fillStyle = g; x.fillRect(0, 0, w, h);
    return c;
  }
  function drawTV(t) {
    const x = gm.ctx, w = gm.W, h = gm.H; x.drawImage(gm.bg, 0, 0);
    const p = (t * 0.08) % 1, bx = w * 0.2, bw = w * 0.6, by = h * 0.89, bh = h * 0.04;
    x.fillStyle = 'rgba(0,0,0,.5)'; rr(x, bx, by, bw, bh, bh / 2); x.fill();
    const g = x.createLinearGradient(bx, 0, bx + bw, 0); g.addColorStop(0, '#ff3d9a'); g.addColorStop(1, '#ffd166');
    x.fillStyle = g; rr(x, bx + 2, by + 2, Math.max(bh - 4, (bw - 4) * p), bh - 4, (bh - 4) / 2); x.fill();
    x.strokeStyle = 'rgba(255,255,255,.7)'; x.lineWidth = 1.2; rr(x, bx, by, bw, bh, bh / 2); x.stroke();
    x.fillStyle = '#fff'; x.font = '700 ' + Math.round(h * 0.04) + 'px system-ui, sans-serif'; x.textAlign = 'left'; x.textBaseline = 'alphabetic';
    x.fillText('LOADING' + '...'.slice(0, 1 + Math.floor(t * 2.5) % 3), bx, by - 5); x.textAlign = 'right'; x.fillText(Math.floor(p * 100) + '%', bx + bw, by - 5);
    gm.tex.needsUpdate = true;
  }
  function makePad(scale) {                                    // controller DualSense: bodi putih, grip + plat tengah hitam, lightbar biru
    const g = new T.Group(), s = scale || 1;
    box(g, 0.95 * s, 0.14 * s, 0.5 * s, 0, 0.0, 0, '#16161c', { cast: false });
    box(g, 0.9 * s, 0.12 * s, 0.46 * s, 0, 0.1 * s, 0, '#f4f4f8', { cast: false });
    [-1, 1].forEach((sd) => { box(g, 0.26 * s, 0.22 * s, 0.5 * s, sd * 0.42 * s, -0.02 * s, 0.3 * s, '#f4f4f8', { cast: false, ry: -sd * 0.22 }); box(g, 0.2 * s, 0.1 * s, 0.4 * s, sd * 0.44 * s, -0.1 * s, 0.34 * s, '#16161c', { cast: false, ry: -sd * 0.22 }); });
    box(g, 0.34 * s, 0.03 * s, 0.22 * s, 0, 0.17 * s, -0.04 * s, '#26262e', { cast: false });
    [-1, 1].forEach((sd) => box(g, 0.035 * s, 0.03 * s, 0.22 * s, sd * 0.2 * s, 0.17 * s, -0.04 * s, '#33aaff', { cast: false, mat: basic('#33aaff') }));
    [-1, 1].forEach((sd) => box(g, 0.16 * s, 0.06 * s, 0.16 * s, sd * 0.2 * s, 0.14 * s, 0.14 * s, '#16161c', { cast: false }));
    return g;
  }
  function buildGamingRoom() {
    const cx = (GM.x0 + GM.x1) / 2, cz = (GM.z0 + GM.z1) / 2, W = GM.x1 - GM.x0, D = GM.z1 - GM.z0;
    const floor = new T.Mesh(new T.PlaneGeometry(W, D), new T.MeshLambertMaterial({ color: '#3b3055' }));
    floor.rotation.x = -Math.PI / 2; floor.position.set(cx, 0.01, cz); floor.receiveShadow = true; scene.add(floor);
    for (let i = 0; i < 6; i++) box(null, W, 0.02, 0.06, cx, 0.025, GM.z0 + 1.0 + i * 2.1, '#2e2548', { cast: false });   // garis papan lantai
    wallGroup('gm_left', GM.x0, cz, Math.PI / 2, D, '#6f6290');
    const back = wallGroup('gm_back', cx, GM.z1, Math.PI, W, '#5f5284');
    wallGroup('gm_right', GM.x1, cz, -Math.PI / 2, D, '#6f6290');
    // dinding pembatas rendah dengan bukaan pintu (setengah tinggi: tetap bisa dilihat dari kamera "dollhouse")
    lowWall(GM.x0, GM_DOOR.x0, ROOM.z1, 3.2); lowWall(GM_DOOR.x1, GM.x1, ROOM.z1, 3.2);
    box(null, GM_DOOR.x1 - GM_DOOR.x0, 0.04, 1.0, (GM_DOOR.x0 + GM_DOOR.x1) / 2, 0.04, ROOM.z1, '#7a6a55', { cast: false });   // ambang pintu
    [GM_DOOR.x0, GM_DOOR.x1].forEach((px) => { box(null, 0.4, 3.6, 0.5, px, 1.8, ROOM.z1, '#e9dcc6'); });                  // tiang bingkai pintu
    // karpet neon di depan sofa
    box(null, 7.4, 0.05, 5.4, GM_TV.x, 0.04, 20.9, '#241a40', { cast: false }); box(null, 6.8, 0.06, 4.8, GM_TV.x, 0.06, 20.9, '#33265c', { cast: false });
    [[6.8, 0.1, 0, -2.4], [6.8, 0.1, 0, 2.4]].forEach((r) => box(null, r[0], 0.07, r[1], GM_TV.x + r[2], 0.08, 20.9 + r[3], '#ff4fa0', { cast: false, mat: basic('#ff4fa0') }));
    // meja TV
    box(null, 8.0, 1.35, 1.3, GM_TV.x + 1.2, 0.78, GM_TV.z, '#2b2738'); box(null, 8.2, 0.16, 1.45, GM_TV.x + 1.2, 1.55, GM_TV.z, '#3d3652');
    [-3.6, 3.6].forEach((o) => box(null, 0.25, 0.25, 1.1, GM_TV.x + 1.2 + o, 0.12, GM_TV.z, '#1b1826'));
    box(null, 7.6, 0.07, 0.04, GM_TV.x + 1.2, 1.1, GM_TV.z - 0.67, '#8a5cff', { cast: false, mat: basic('#8a5cff') });         // strip LED di meja
    // TV 60 inci (layar menghadap −z, ke dalam ruangan)
    const tv = new T.Group(); tv.position.set(GM_TV.x, 1.63, GM_TV.z); scene.add(tv);
    box(tv, 1.7, 0.1, 0.9, 0, 0.05, 0, '#15131d'); box(tv, 0.34, 0.5, 0.3, 0, 0.35, 0, '#15131d');
    box(tv, 5.5, 3.1, 0.2, 0, 2.25, 0, '#101018');
    gm.W = 512; gm.H = 288; gm.bg = tvBackdrop(gm.W, gm.H);
    const cv = document.createElement('canvas'); cv.width = gm.W; cv.height = gm.H; gm.ctx = cv.getContext('2d'); gm.ctx.drawImage(gm.bg, 0, 0);
    gm.tex = new T.CanvasTexture(cv);
    gm.mat = new T.MeshBasicMaterial({ map: gm.tex, color: 0x000000 });
    const scr = new T.Mesh(new T.PlaneGeometry(5.22, 2.94), gm.mat); scr.position.set(0, 2.25, -0.105); scr.rotation.y = Math.PI; tv.add(scr);
    const gl = new T.Mesh(new T.PlaneGeometry(5.22, 2.94), new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.05, depthWrite: false }));   // pantulan kaca (layar mati terlihat glossy)
    gl.position.set(0, 2.25, -0.11); gl.rotation.y = Math.PI; tv.add(gl);
    gm.glow = new T.Mesh(new T.PlaneGeometry(7.4, 4.6), new T.MeshBasicMaterial({ color: 0xff4fa0, transparent: true, opacity: 0, depthWrite: false }));      // cahaya di dinding belakang TV
    gm.glow.position.set(GM_TV.x, 3.9, GM.z1 - 0.06); gm.glow.rotation.y = Math.PI; scene.add(gm.glow);
    gm.light = new T.PointLight(0xff5fa8, 0, 16); gm.light.position.set(GM_TV.x, 3.4, GM_TV.z - 3.0); scene.add(gm.light);
    // PlayStation 5 (berdiri vertikal, di sebelah TV) + lampu indikator biru
    const ps = new T.Group(); ps.position.set(GM_TV.x + 4.5, 1.63, GM.z1 - 0.45); scene.add(ps);
    box(ps, 0.85, 0.08, 1.05, 0, 0.04, 0, '#f4f4f8'); box(ps, 0.3, 1.5, 0.85, 0, 0.83, 0, '#14141a');
    [-1, 1].forEach((sd) => box(ps, 0.12, 1.5, 1.0, sd * 0.22, 0.83, 0, '#f4f4f8'));
    gm.ledMat = new T.MeshBasicMaterial({ color: 0x1b4f7a }); gm.led = box(ps, 0.07, 1.25, 0.03, 0, 0.83, -0.5, '#33aaff', { cast: false, mat: gm.ledMat });
    // 2 controller di atas meja (kembali ke sini saat tidak dipakai)
    [[3.4, 0.35], [4.6, -0.3]].forEach((p) => { const pad = makePad(1); pad.position.set(GM_TV.x + p[0], 1.71, 23.3); pad.rotation.y = p[1]; scene.add(pad); gm.pads.push(pad); });
    // sofa 2-seater menghadap TV
    const sofa = new T.Group(); sofa.position.set(GM_SOFA.x, 0, GM_SOFA.z); sofa.rotation.y = -Math.PI / 2; scene.add(sofa);
    box(sofa, 2.2, 0.8, 3.8, 0, 0.4, 0, '#6a4cc4'); box(sofa, 0.7, 1.9, 3.8, -0.75, 1.55, 0, '#58399f');
    box(sofa, 2.2, 1.5, 0.6, 0, 1.0, -1.9, '#58399f'); box(sofa, 2.2, 1.5, 0.6, 0, 1.0, 1.9, '#58399f');
    box(sofa, 1.5, 0.28, 1.7, 0.3, 0.94, -0.95, '#8a6be0'); box(sofa, 1.5, 0.28, 1.7, 0.3, 0.94, 0.95, '#8a6be0');
    box(sofa, 0.5, 0.9, 0.9, -0.2, 1.7, -1.1, '#ff4fa0'); box(sofa, 0.5, 0.9, 0.9, -0.2, 1.7, 1.1, '#ffd166');
    // papan neon "GAMING ROOM" di dinding luar (menempel pada grup dinding supaya ikut menghilang bersamanya)
    const sg = canvasTex(512, 128, (x, w, h) => {
      x.fillStyle = '#17112b'; rr(x, 6, 6, w - 12, h - 12, 18); x.fill(); x.lineWidth = 5; x.strokeStyle = '#ff4fa0'; x.shadowColor = '#ff4fa0'; x.shadowBlur = 16; rr(x, 12, 12, w - 24, h - 24, 14); x.stroke();
      x.shadowColor = '#8a5cff'; x.fillStyle = '#e8dcff'; x.font = '800 60px "Arial Black", Impact, system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('GAMING ROOM', w / 2, h / 2 + 3);
    });
    const sign = new T.Mesh(new T.PlaneGeometry(6.4, 1.6), new T.MeshBasicMaterial({ map: sg.tex, transparent: true })); sign.position.set(-(GM_TV.x - cx), 8.3, 0.1); back.add(sign);
    // pot tanaman kecil di sudut + lampu lantai neon
    box(null, 1.1, 1.0, 1.1, GM.x1 - 1.0, 0.5, GM.z1 - 1.0, '#c97b4a'); box(null, 1.5, 1.4, 1.5, GM.x1 - 1.0, 1.7, GM.z1 - 1.0, '#4fcf80'); box(null, 0.9, 0.9, 0.9, GM.x1 - 0.9, 2.7, GM.z1 - 1.1, '#6fe09a');
    box(null, 0.14, 4.6, 0.14, GM.x0 + 0.9, 2.3, GM.z1 - 0.9, '#2b2738'); box(null, 0.24, 3.8, 0.24, GM.x0 + 0.9, 2.5, GM.z1 - 0.9, '#8a5cff', { cast: false, mat: basic('#8a5cff') });
  }
  /* TV menyala bila ada ≥1 agent duduk bermain; controller meja kembali saat kursinya kosong */
  function updateGaming(t, dt) {
    if (!gm.mat) return;
    const seated = [false, false];
    KO.TEAM.forEach((e) => { const c = chars[e.id]; if (c.loc.kind === 'slot' && c.loc.type === 'gaming' && !c.path.length && !c.dest) seated[c.loc.idx] = true; });
    const playing = seated.filter(Boolean).length;
    gm.level += ((playing ? 1 : 0) - gm.level) * Math.min(1, dt * 5);
    if (gm.level < 0.01) gm.level = 0;
    gm.mat.color.setScalar(gm.level);
    if (gm.level > 0 && t >= gm.next) { drawTV(t); gm.next = t + 0.1; }
    gm.light.intensity = gm.level * 0.9; gm.glow.material.opacity = gm.level * 0.32;
    gm.ledMat.color.set(gm.level > 0.5 ? 0x46b8ff : 0x1b4f7a);
    gm.pads.forEach((p, i) => { p.visible = !seated[i]; });
  }

  /* ====== uap (kopi) ====== */
  let steamTex = null;
  function steamTexture() {
    if (!steamTex) steamTex = canvasTex(64, 64, (x) => {
      const g = x.createRadialGradient(32, 32, 2, 32, 32, 30); g.addColorStop(0, 'rgba(255,255,255,.9)'); g.addColorStop(.5, 'rgba(255,255,255,.35)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = g; x.fillRect(0, 0, 64, 64);
    }).tex;
    return steamTex;
  }
  function makeSteam(parent, x, y, z, size, rise, n, onFn) {
    const puffs = [];
    for (let i = 0; i < n; i++) {
      const sp = new T.Sprite(new T.SpriteMaterial({ map: steamTexture(), transparent: true, depthWrite: false, opacity: 0 }));
      sp.position.set(x, y, z); sp.renderOrder = 5; parent.add(sp); puffs.push({ sp, k: i / n });
    }
    steams.push({ puffs, x, y, z, size, rise, on: onFn, level: 0 });
  }
  function updateSteam(t, dt) {
    steams.forEach((s) => {
      s.level += ((s.on() ? 1 : 0) - s.level) * Math.min(1, dt * 3);
      s.puffs.forEach((p, i) => {
        const ph = (t * 0.35 + p.k) % 1;
        p.sp.position.set(s.x + Math.sin(t * 1.3 + i * 2) * s.size * 0.35 * ph, s.y + ph * s.rise, s.z + Math.cos(t * 1.1 + i) * s.size * 0.2 * ph);
        const sc = s.size * (0.5 + ph * 1.4); p.sp.scale.set(sc, sc, 1);
        p.sp.material.opacity = Math.sin(ph * Math.PI) * 0.42 * s.level;
      });
    });
  }

  /* ====== properti ====== */
  function buildProps() {
    /* --- lounge (kiri-belakang): sofa di dinding kiri · karpet · meja kopi · rak buku + lampu di dinding belakang --- */
    box(null, 6.4, 0.05, 6.0, -13.6, 0.03, SOFA.z, '#6e2733', { cast: false });          // karpet marun lembut
    box(null, 5.7, 0.06, 5.3, -13.6, 0.05, SOFA.z, '#7f323f', { cast: false });
    box(null, 5.7, 0.07, 0.12, -13.6, 0.06, SOFA.z - 2.6, '#b08a5a', { cast: false }); box(null, 5.7, 0.07, 0.12, -13.6, 0.06, SOFA.z + 2.6, '#b08a5a', { cast: false });

    const sofa = new T.Group(); sofa.position.set(SOFA.x, 0, SOFA.z); scene.add(sofa);        // menghadap +x
    box(sofa, 2.2, 0.8, 5.4, 0, 0.4, 0, '#8ec1ff');
    box(sofa, 0.7, 1.9, 5.4, -0.75, 1.55, 0, '#7fb0f2');
    box(sofa, 2.2, 1.5, 0.6, 0, 1.0, -2.7, '#7fb0f2'); box(sofa, 2.2, 1.5, 0.6, 0, 1.0, 2.7, '#7fb0f2');
    box(sofa, 1.5, 0.28, 2.3, 0.3, 0.94, -1.35, '#a8d0ff'); box(sofa, 1.5, 0.28, 2.3, 0.3, 0.94, 1.35, '#a8d0ff');
    box(sofa, 0.5, 0.9, 0.9, -0.2, 1.7, -1.8, '#ffd166'); box(sofa, 0.5, 0.9, 0.9, -0.2, 1.7, 1.9, '#ff9ec4');

    const CTX = SOFA.x + 4.3, CTZ = SOFA.z;                                                  // meja kopi
    box(null, 2.2, 0.18, 2.0, CTX, 1.0, CTZ, '#e8c99b');
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach((p) => box(null, 0.18, 1.0, 0.18, CTX + p[0] * 0.9, 0.5, CTZ + p[1] * 0.8, '#b98d5a'));
    box(null, 0.5, 0.35, 0.5, CTX - 0.3, 1.27, CTZ - 0.2, '#ffffff'); box(null, 0.4, 0.05, 0.4, CTX - 0.3, 1.47, CTZ - 0.2, '#6b4423');

    const VX = ROOM.x0 + 1.0, VZ = -9.0;                                                     // meja samping + vas bunga (sudut kiri-belakang)
    box(null, 1.6, 0.16, 1.6, VX, 1.7, VZ, '#e8c99b');
    box(null, 1.4, 1.6, 1.4, VX, 0.8, VZ, '#d4b283');
    box(null, 0.7, 0.9, 0.7, VX, 2.2, VZ, '#7fdca0'); box(null, 0.12, 1.2, 0.12, VX, 3.2, VZ, '#3fa86a');
    [['#ff6b9d', -0.3, 0.1], ['#ffd166', 0.3, -0.1], ['#b388ff', 0, 0.3], ['#ff9f43', 0.15, -0.3]].forEach((f, i) => {
      box(null, 0.12, 0.8, 0.12, VX + f[1] * 0.5, 3.0 + i * 0.05, VZ + f[2] * 0.5, '#3fa86a');
      box(null, 0.5, 0.5, 0.5, VX + f[1], 3.6 + i * 0.12, VZ + f[2], f[0]);
    });

    const LX = -11.0, LZ = -10.8;                                                            // lampu lantai (di antara rak buku dan sekat kaca)
    floorLamp(LX, LZ, 0.9);                                                                  // sama persis dengan lampu berdiri di dinding kanan

    function bookshelf(parent, w) {
      const g = new T.Group(); parent.add(g);
      box(g, w, 5.6, 0.2, 0, 2.8, -0.55, '#c99a63');
      box(g, 0.25, 5.6, 1.3, -w / 2 + 0.12, 2.8, 0, '#b98450'); box(g, 0.25, 5.6, 1.3, w / 2 - 0.12, 2.8, 0, '#b98450');
      const cols = ['#ff6b9d', '#4cc9f0', '#ffd166', '#06d6a0', '#b388ff', '#ff9f43', '#7bed9f', '#70a1ff'];
      for (let r = 0; r < 4; r++) {
        box(g, w, 0.18, 1.3, 0, 0.1 + r * 1.55, 0, '#b98450');
        let x = -w / 2 + 0.5; let k = 0;
        while (x < w / 2 - 0.5) {
          const bw = 0.22 + ((k * 7 + r * 3) % 4) * 0.08, bh = 0.9 + ((k * 5 + r) % 3) * 0.2;
          box(g, bw, bh, 0.8, x + bw / 2, 0.2 + r * 1.55 + bh / 2, -0.05, cols[(k + r * 2) % cols.length], { cast: false });
          x += bw + 0.03; k++;
        }
      }
      box(g, w, 0.2, 1.3, 0, 5.6, 0, '#b98450');
    }
    const bs = new T.Group(); bs.position.set(-15.0, 0, ROOM.z0 + 0.7); scene.add(bs); bookshelf(bs, 4.0);   // rak buku di dinding belakang (lounge)

    /* --- meja kecil di sisi Art Director (sketsa + cangkir) --- */
    box(null, 1.6, 0.16, 1.4, -6.5, 1.5, -10.6, '#e8c99b'); box(null, 1.4, 1.42, 1.2, -6.5, 0.71, -10.6, '#d4b283');
    box(null, 0.9, 0.12, 0.7, -6.85, 1.64, -10.6, '#ff9ec4');
    box(null, 0.4, 0.4, 0.4, -6.0, 1.78, -10.5, '#ffffff'); box(null, 0.3, 0.05, 0.3, -6.0, 1.98, -10.5, '#6b4423');

    /* --- pantry + mesin kopi (dinding belakang, tengah-kanan) --- */
    const PZ = PANTRY.z, PX = PANTRY.x;
    box(null, 5.4, DESK_Y - 0.1, 1.8, PX, (DESK_Y - 0.1) / 2, PZ, '#f2f2f6');            // meja pantry: permukaan setinggi meja kerja (DESK_Y)
    box(null, 5.6, 0.2, 2.0, PX, DESK_Y - 0.1, PZ, '#8d7a64');
    const cm = new T.Group(); cm.position.set(PX, DESK_Y, PZ); scene.add(cm);
    box(cm, 1.8, 2.2, 1.2, 0, 1.1, 0, '#d9534f'); box(cm, 1.9, 0.3, 1.3, 0, 2.3, 0, '#2f3340');
    box(cm, 1.2, 0.9, 0.1, 0, 1.35, 0.62, '#2f3340', { cast: false });
    box(cm, 0.15, 0.15, 0.15, -0.3, 1.5, 0.7, null, { mat: basic(0x7bed9f), cast: false });
    box(cm, 0.15, 0.15, 0.15, 0.1, 1.5, 0.7, null, { mat: basic(0xffd166), cast: false });
    box(cm, 0.7, 0.5, 0.7, 0, 0.55, 0.45, '#ffffff'); box(cm, 0.55, 0.06, 0.55, 0, 0.8, 0.45, '#6b4423');
    makeSteam(cm, 0, 1.15, 0.45, 0.55, 1.3, 5, () => anyOpen);
    box(null, 0.5, 0.5, 0.5, PX - 2.1, DESK_Y + 0.25, PZ, '#ffffff'); box(null, 0.4, 0.05, 0.4, PX - 2.1, DESK_Y + 0.52, PZ, '#6b4423');
    makeSteam(scene, PX - 2.1, DESK_Y + 0.8, PZ, 0.45, 1.1, 4, () => anyOpen);
    box(null, 0.5, 0.5, 0.5, PX + 2.1, DESK_Y + 0.25, PZ, '#ffd166');
    addLamp(PX, 6.5, PZ + 3.5, 0xfff0d0, 20, 1.0);

    /* --- dispenser galon air (di kiri mesin kopi, menempel dinding belakang) --- */
    (function () {
      const g = new T.Group(); g.position.set(WATER.x, 0, WATER.z); scene.add(g);                       // menghadap +z
      box(g, 1.5, 2.2, 1.4, 0, 1.1, 0, '#f4f6fa');                                                      // badan putih
      box(g, 1.52, 0.12, 1.42, 0, 2.2, 0, '#d8dde8');                                                   // tutup badan
      box(g, 1.1, 0.8, 0.06, 0, 1.55, 0.72, '#dfe4ee', { cast: false });                                // panel depan
      box(g, 0.26, 0.28, 0.34, -0.3, 1.62, 0.9, '#e63946', { cast: false });                             // keran merah (air panas)
      box(g, 0.26, 0.28, 0.34, 0.3, 1.62, 0.9, '#3a86ff', { cast: false });                              // keran biru (air dingin)
      box(g, 0.9, 0.1, 0.5, 0, 0.95, 0.85, '#8b93a7', { cast: false });                                  // baki tetesan
      box(g, 0.34, 0.34, 0.34, 0.4, 1.12, 0.85, '#ffffff', { cast: false });                             // gelas
      box(g, 1.3, 0.14, 1.2, 0, 2.31, 0, '#c9d0de');                                                    // dudukan galon
      const glass = new T.MeshLambertMaterial({ color: 0x4cc9f0, transparent: true, opacity: 0.5 }); glass.depthWrite = false;
      const bottle = box(g, 1.1, 1.15, 1.1, 0, 2.95, 0, null, { mat: glass, cast: false }); bottle.renderOrder = 2;
      box(g, 0.9, 0.8, 0.9, 0, 2.8, 0, '#8fdcf7', { cast: false });                                      // isi air
      box(g, 0.5, 0.2, 0.5, 0, 3.62, 0, '#2b7fd1', { cast: false });                                     // leher + tutup galon
    })();

    /* --- area diskusi (kanan-belakang): meja bundar + 4 kursi, papan tugas di dinding belakang --- */
    meetingSet();

    /* --- meja biliar (tinggi disesuaikan dengan proporsi karakter) --- */
    const bt = new T.Group(); bt.position.set(TBL.x, 0, TBL.z); scene.add(bt);
    box(bt, 6.6, 0.5, 3.8, 0, 1.2, 0, '#7a4a28');
    box(bt, 5.8, 0.1, 3.0, 0, CLOTH_Y - 0.05, 0, '#2fae6e');
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach((p) => box(bt, 0.5, 1.2, 0.5, p[0] * 2.9, 0.6, p[1] * 1.5, '#5e3a1f'));
    box(bt, 6.6, 0.2, 0.4, 0, CLOTH_Y + 0.05, -1.7, '#7a4a28'); box(bt, 6.6, 0.2, 0.4, 0, CLOTH_Y + 0.05, 1.7, '#7a4a28');
    box(bt, 0.4, 0.2, 3.0, -3.1, CLOTH_Y + 0.05, 0, '#7a4a28'); box(bt, 0.4, 0.2, 3.0, 3.1, CLOTH_Y + 0.05, 0, '#7a4a28');
    box(bt, 5.8, 0.1, 0.1, 0, CLOTH_Y + 0.12, -1.55, '#1f8f5a', { cast: false }); box(bt, 5.8, 0.1, 0.1, 0, CLOTH_Y + 0.12, 1.55, '#1f8f5a', { cast: false });
    KO.Billiards.POCKETS.forEach((p) => {
      const c = new T.Mesh(new T.CylinderGeometry(p.r * 0.9, p.r * 0.9, 0.05, 16), basic(0x10131c)); c.position.set(p.x * 1.0, CLOTH_Y + 0.17, p.z); bt.add(c);
    });
    sim = KO.Billiards.create({ onPocket: (b) => { if (b.id === 0) game.scratch = true; else game.pocketed.push(b.id); } });
    (function () {                                                                                      // papan skor melayang di atas meja (tampil saat 2 pemain bermain)
      const cv = document.createElement('canvas'); cv.width = 640; cv.height = 170;
      const tex = new T.CanvasTexture(cv);
      const sp = new T.Sprite(new T.SpriteMaterial({ map: tex, transparent: true }));
      sp.scale.set(5.6, 1.49, 1); sp.position.set(TBL.x, 4.6, TBL.z); sp.renderOrder = 12; sp.visible = false; scene.add(sp);
      board = { sp, cv, tex, key: '' };
    })();
    const bg = new T.SphereGeometry(KO.Billiards.R, 14, 10);
    const stripeTex = (col) => {                                                                        // bola stripe: pita warna di tengah, putih di kutub (pita menghadap ke atas lewat rotasi mesh)
      const cv = document.createElement('canvas'); cv.width = 128; cv.height = 64; const x = cv.getContext('2d');
      x.fillStyle = '#f6f6f2'; x.fillRect(0, 0, 128, 64); x.fillStyle = col; x.fillRect(0, 18, 128, 28);
      return new T.CanvasTexture(cv);
    };
    sim.balls.forEach((b) => {
      const mat = b.kind === 'stripe' ? new T.MeshLambertMaterial({ map: stripeTex(b.color) }) : new T.MeshLambertMaterial({ color: b.color });
      const m = new T.Mesh(bg, mat); m.castShadow = false; if (b.kind === 'stripe') m.rotation.x = Math.PI / 2; scene.add(m); ballMeshes.push(m);
    });
    // tongkat biliar yang dipakai pemain (dunia): ujung = titik asal, memanjang ke arah −z lokal
    cueG = new T.Group(); cueG.visible = false; scene.add(cueG);
    box(cueG, 0.08, 0.08, 0.14, 0, 0, -0.07, '#6fb7ff', { cast: false });
    box(cueG, 0.1, 0.1, 3.3, 0, 0, -1.79, '#e8c99b', { cast: false });
    box(cueG, 0.16, 0.16, 1.4, 0, 0, -4.1, '#3a2615', { cast: false });
    ring = KO.nav.makeRing(TBL.x - 3.3 - 1.6, TBL.z - 1.9 - 1.5, TBL.x + 3.3 + 1.6, TBL.z + 1.9 + 1.6);
    addLamp(TBL.x + 1, 8, TBL.z - 1, 0xfff0d0, 26, 0.9);

    // lampu di atas area meja kerja
    addLamp(8, 8, 4.8, 0xffeccc, 32, 0.9);

    function floorLamp(x, z, dx) {                                                           // lampu berdiri voxel, cahaya hangat (senada lampu kiri)
      box(null, 0.8, 0.12, 0.8, x, 0.06, z, '#444a5e');
      box(null, 0.14, 5, 0.14, x, 2.6, z, '#444a5e');
      box(null, 1.1, 0.9, 1.1, x, 5.3, z, null, { mat: basic(0xfff1c9), cast: false });
      addLamp(x + dx, 5.2, z + 0.2, 0xffe2a8, 22, 1.25);
    }
    function plant(x, z, s) {
      box(null, 1.2 * s, 1.1 * s, 1.2 * s, x, 0.55 * s, z, '#c97b4a');
      box(null, 0.2 * s, 1.6 * s, 0.2 * s, x, 1.9 * s, z, '#3fa86a');
      box(null, 1.5 * s, 1.0 * s, 1.5 * s, x, 3.0 * s, z, '#4fcf80');
      box(null, 1.0 * s, 0.9 * s, 1.0 * s, x + 0.2 * s, 3.9 * s, z - 0.1 * s, '#6fe09a');
    }
    plant(ROOM.x0 + 1.0, ROOM.z0 + 1.0, 1); plant(ROOM.x1 - 1.2, ROOM.z1 - 1.5, 1); floorLamp(ROOM.x1 - 1.2, -1.0, -0.9);   // lampu berdiri menggantikan pohon di dinding kanan (z −1, antara jendela & papan logo)
  }
  /* meja diskusi bundar (kayu terang) + 4 kursi abu-abu menghadap meja */
  function meetingSet() {
    const g = new T.Group(); g.position.set(MEET.x, 0, MEET.z); scene.add(g);
    const top = new T.Mesh(new T.CylinderGeometry(1.9, 1.9, 0.16, 28), M('#ecd3a8')); top.position.y = DESK_Y - 0.08; top.castShadow = top.receiveShadow = true; g.add(top);
    const rim = new T.Mesh(new T.CylinderGeometry(1.95, 1.95, 0.08, 28), M('#d9b98a')); rim.position.y = DESK_Y - 0.2; rim.castShadow = true; g.add(rim);
    box(g, 0.5, DESK_Y - 0.3, 0.5, 0, (DESK_Y - 0.3) / 2, 0, '#d9b98a');
    box(g, 2.2, 0.12, 0.4, 0, 0.06, 0, '#d9b98a'); box(g, 0.4, 0.12, 2.2, 0, 0.06, 0, '#d9b98a');
    box(g, 0.9, 0.06, 0.65, -0.4, DESK_Y + 0.03, 0.2, '#f4f4f8'); box(g, 0.4, 0.4, 0.4, 0.8, DESK_Y + 0.2, -0.5, '#ffffff'); box(g, 0.3, 0.05, 0.3, 0.8, DESK_Y + 0.42, -0.5, '#6b4423');
    [45, 135, 225, 315].forEach((deg) => {
      const a = deg * Math.PI / 180, cx = Math.sin(a) * 2.8, cz = Math.cos(a) * 2.8;
      chair(MEET.x + cx, MEET.z + cz, CHAIR_COLOR, Math.atan2(cx, cz));          // menghadap pusat meja
    });
  }
  function addLamp(x, y, z, color, dist, k) {
    const l = new T.PointLight(color, 0, dist, 1.6); l.position.set(x, y, z); scene.add(l); lamps.push({ light: l, k });
  }

  const KW = ['const', 'function', 'return', 'async', 'await', 'import', 'export', 'class', 'if', 'else', 'for', 'let', 'new'];
  const ID = ['user', 'plan', 'claim', 'panel', 'draft', 'script', 'mili', 'story', 'hook', 'data', 'render', 'state', 'idea', 'cover', 'budget'];
  const PU = ['(', ')', '{', '}', '=>', '=', '.', ';', ',', '[', ']', ':'];
  const CL = ['#ff79c6', '#8be9fd', '#50fa7b', '#f1fa8c', '#ffb86c', '#bd93f9', '#ff6b6b', '#4cc9f0', '#ffd166', '#06d6a0'];
  function rnd(a) { return a[Math.floor(Math.random() * a.length)]; }
  function genLine() {
    const toks = [], n = 2 + Math.floor(Math.random() * 5);
    for (let i = 0; i < n; i++) {
      const r = Math.random(); let t, c;
      if (r < 0.2) { t = rnd(KW); c = rnd(CL); } else if (r < 0.5) { t = rnd(ID); c = rnd(CL); }
      else if (r < 0.62) { t = '"' + rnd(ID) + '"'; c = '#f1fa8c'; } else if (r < 0.72) { t = String(Math.floor(Math.random() * 900)); c = '#ffb86c'; }
      else if (r < 0.8) { t = '// ' + rnd(ID); c = '#6272a4'; } else { t = rnd(PU); c = '#e9ecf5'; }
      toks.push({ t, c });
    }
    return { indent: Math.floor(Math.random() * 4), toks };
  }

  function makeMonitor(parent, w, h, owner, rotY, x, z) {
    const g = new T.Group(); g.position.set(x, DESK_Y, z); g.rotation.y = rotY; parent.add(g);
    box(g, 0.2, 0.55, 0.2, 0, 0.28, -0.1, '#2b2f3c'); box(g, 0.9, 0.08, 0.6, 0, 0.04, -0.1, '#2b2f3c');
    const cy = 0.55 + h / 2;
    const frame = box(g, w + 0.18, h + 0.18, 0.14, 0, cy, 0, '#1b1e29');
    const cvs = document.createElement('canvas'); cvs.width = 320; cvs.height = Math.round(320 * h / w);
    const tex = new T.CanvasTexture(cvs);
    const sm = new T.MeshBasicMaterial({ map: tex });
    const screen = new T.Mesh(new T.PlaneGeometry(w, h), sm); screen.position.set(0, cy, 0.075); g.add(screen);
    const m = { owner, canvas: cvs, ctx: cvs.getContext('2d'), tex, mat: sm, lines: [], last: 0, state: '', scroll: 0 };
    for (let i = 0; i < 14; i++) m.lines.push(genLine());
    if (owner) { frame.userData.emp = owner; screen.userData.emp = owner; pickables.push(frame, screen); }
    monitors.push(m);
    drawMonitor(m, 'off');
    return m;
  }
  function drawMonitor(m, state, t) {
    const c = m.ctx, w = m.canvas.width, h = m.canvas.height;
    if (state === 'off') {                       // layar mati: hitam polos penuh, tanpa teks/titik apa pun
      c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
    } else {
      c.fillStyle = '#12141f'; c.fillRect(0, 0, w, h);
      c.fillStyle = '#1d2033'; c.fillRect(0, 0, w, 18);
      ['#ff5f56', '#ffbd2e', '#27c93f'].forEach((col, i) => { c.fillStyle = col; c.beginPath(); c.arc(12 + i * 14, 9, 4, 0, 7); c.fill(); });
      c.font = '12px "Courier New", monospace';
      const rowH = 15, off = (m.scroll || 0) * rowH;
      for (let i = 0; i < m.lines.length; i++) {
        const y = 32 + i * rowH - off; if (y < 20 || y > h) continue;
        const L = m.lines[i]; let x = 28 + L.indent * 14;
        c.fillStyle = '#3b4258'; c.fillText(String(100 + i), 4, y);
        for (const tk of L.toks) { c.fillStyle = tk.c; c.fillText(tk.t, x, y); x += tk.t.length * 7.2 + 7; }
      }
      if (Math.floor((t || 0) * 2) % 2 === 0) { c.fillStyle = '#e9ecf5'; c.fillRect(30, h - 22, 7, 13); }
    }
    m.tex.needsUpdate = true;
  }

  /* satu set PC di meja: monitor, keyboard, mouse, mug. dir = arah x lokal terhadap x dunia (baris belakang diputar π → −1).
     near = slot di sebelah sekat kaca (mug dipindah ke sisi kaca, aksesoris di sisi luar). Tanpa papan nama agar 3 PC muat lega. */
  function pcSet(g, e, lc, dir, near) {
    const owner = e.id || null, dual = (e.monitors || 1) >= 2;
    if (dual) {                                                  // Paul: 2 monitor miring sedikit ke dalam
      makeMonitor(g, 1.9, 1.15, owner, 0.32, lc - 1.05, 0.1);
      makeMonitor(g, 1.9, 1.15, owner, -0.32, lc + 1.05, 0.1);
    } else makeMonitor(g, 2.2, 1.3, owner, 0, lc, 0.1);
    box(g, 1.7, 0.07, 0.55, lc, DESK_Y + 0.035, 0.92, '#f4f4f8');             // keyboard
    box(g, 0.3, 0.06, 0.45, lc + dir * 1.3, DESK_Y + 0.03, 0.9, '#f4f4f8');   // mouse
    const mug = new T.Group(); mug.position.set(lc + dir * (near ? -1.9 : 1.9), DESK_Y, 0.9); g.add(mug);
    box(mug, 0.46, 0.5, 0.46, 0, 0.25, 0, '#ffffff'); box(mug, 0.36, 0.05, 0.36, 0, 0.5, 0, '#6b4423'); box(mug, 0.12, 0.26, 0.12, 0.3, 0.25, 0, '#ffffff');
    if (owner) makeSteam(mug, 0, 0.62, 0, 0.4, 1.0, 4, () => { const c = chars[owner]; return !!c && (c.mode === 'work' || c.busy) && c.loc.kind === 'desk'; });
    if (e.look === 'bhola') {                                    // 3 buku/binder finansial mini di sudut samping monitor
      const bk = new T.Group(); bk.position.set(lc + dir * 1.78, DESK_Y, -0.35); g.add(bk);
      box(bk, 0.86, 0.16, 0.62, 0, 0.08, 0, '#2ec4b6');
      box(bk, 0.8, 0.15, 0.58, 0, 0.235, 0.0, '#d62828').rotation.y = 0.18;
      box(bk, 0.74, 0.14, 0.56, 0, 0.38, 0, '#f1e3c4').rotation.y = -0.1;
      box(bk, 0.5, 0.02, 0.05, 0.02, 0.45, 0, '#2ec4b6', { cast: false });                   // pita pembatas
    }
    if (e.look === 'adit') {                                     // kalender meja segitiga mini (aksen terakota) + catatan jadwal
      const cal = new T.Group(); cal.position.set(lc + dir * 1.72, DESK_Y, -0.3); g.add(cal);
      const face = new T.Group(); face.position.set(0, 0.33, 0.05); face.rotation.x = -0.32; cal.add(face);
      box(face, 0.9, 0.62, 0.05, 0, 0, 0, '#fffaf0', { cast: false });
      box(face, 0.92, 0.14, 0.07, 0, 0.24, 0.01, '#e07a5f', { cast: false });                // header terakota
      const tex = canvasTex(256, 176, (c, w, h) => {
        c.fillStyle = '#fffaf0'; c.fillRect(0, 0, w, h); c.fillStyle = '#e07a5f'; c.fillRect(0, 0, w, 36);
        c.fillStyle = '#fff'; c.font = '700 24px Fredoka, system-ui'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('JADWAL', w / 2, 19);
        c.strokeStyle = '#d8c9b4'; c.lineWidth = 2; for (let i = 0; i < 5; i++) { c.beginPath(); c.moveTo(14, 56 + i * 24); c.lineTo(w - 14, 56 + i * 24); c.stroke(); }
        c.fillStyle = '#c85a32'; c.beginPath(); c.arc(30, 68, 8, 0, 7); c.fill();           // tanda tanggal
        c.fillStyle = '#6b5a4a'; c.font = '600 16px Fredoka, system-ui'; c.textAlign = 'left'; c.fillText('Follow-up klien', 46, 68); c.fillText('Review polis', 46, 92); c.fillText('Reminder premi', 46, 116);
      }).tex;
      const pl = new T.Mesh(new T.PlaneGeometry(0.84, 0.58), new T.MeshBasicMaterial({ map: tex })); pl.position.set(0, -0.03, 0.04); face.add(pl);
      const leg = new T.Group(); leg.position.set(0, 0.3, -0.2); leg.rotation.x = 0.55; cal.add(leg);                    // penyangga belakang (bentuk segitiga)
      box(leg, 0.86, 0.56, 0.04, 0, 0, 0, '#c85a32', { cast: false });
      box(cal, 0.2, 0.2, 0.02, 0.6, 0.12, 0.22, '#f2c230', { cast: false });                                             // sticky note kecil
    }
  }
  /* meja Mili (Founder): satu meja, satu PC */
  function buildDesk(cx, zc, back, e) {
    const g = new T.Group(); g.position.set(cx, 0, zc); g.rotation.y = back ? Math.PI : 0; scene.add(g);
    const L = DESK_LEN;
    box(g, L, 0.14, DESK_D, 0, DESK_Y - 0.07, 0, '#ecd3a8');
    box(g, L, 0.16, 0.12, 0, DESK_Y - 0.09, DESK_D / 2 + 0.02, e.color);
    [-3.3, -1.2, 1.2, 3.3].forEach((x) => box(g, 0.16, DESK_Y - 0.14, DESK_D - 0.3, x, (DESK_Y - 0.14) / 2, 0, '#d9b98a'));
    box(g, L - 0.4, 1.0, 0.1, 0, DESK_Y - 0.9, -DESK_D / 2 + 0.25, '#d9b98a');
    pcSet(g, e, S0, 1, false);
    return g;
  }
  /* satu baris meja panjang (3 slot). back=true → diputar π (karyawan duduk di sisi −z menghadap +z) */
  function buildDeskRow(back, ids) {
    const zc = back ? ROW_ZB : ROW_ZF, dir = back ? -1 : 1;
    const g = new T.Group(); g.position.set(ROW_CX, 0, zc); g.rotation.y = back ? Math.PI : 0; scene.add(g);
    box(g, ROW_LEN, 0.14, DESK_D, 0, DESK_Y - 0.07, 0, '#ecd3a8');
    [-ROW_LEN / 2 + 0.1, -SLOT_W / 2, SLOT_W / 2, ROW_LEN / 2 - 0.1].forEach((x) => box(g, 0.16, DESK_Y - 0.14, DESK_D - 0.3, x, (DESK_Y - 0.14) / 2, 0, '#d9b98a'));
    box(g, ROW_LEN - 0.4, 1.0, 0.1, 0, DESK_Y - 0.9, -DESK_D / 2 + 0.25, '#d9b98a');
    ids.forEach((id, i) => {
      const e = KO.byId(id), lc = dir * (SLOTX[i] - ROW_CX);
      box(g, SLOT_W, 0.16, 0.12, lc, DESK_Y - 0.09, DESK_D / 2 + 0.02, e.color);       // strip aksen warna per karyawan
      pcSet(g, e, lc, dir, i === 2);
    });
    return g;
  }
  /* sekat meja kaca bening berbingkai aluminium hitam: memisahkan zona Tim Kreatif (kiri) dari Bhola & Adit (kanan); wajah tetap terlihat */
  function buildDeskGlass() {
    const x = ROW_X0 + 2 * SLOT_W, z0 = ROW_ZB - DESK_D / 2 - 0.1, z1 = ROW_ZF + DESK_D / 2 + 0.1, len = z1 - z0, H = 1.15;
    const g = new T.Group(); g.position.set(x, 0, (z0 + z1) / 2); scene.add(g);
    const glass = new T.MeshStandardMaterial({ color: 0xcfe8f1, transparent: true, opacity: 0.28, roughness: 0.1, metalness: 0, depthWrite: false });
    const pane = new T.Mesh(new T.BoxGeometry(0.05, H - 0.12, len - 0.14), glass); pane.position.set(0, DESK_Y + 0.06 + (H - 0.12) / 2, 0); pane.renderOrder = 3; g.add(pane);
    const AL = '#16181f', fr = (w, h, d, px, py, pz) => box(g, w, h, d, px, py, pz, AL, { cast: false });
    fr(0.09, 0.06, len, 0, DESK_Y + H - 0.03, 0);                                                    // rel atas
    fr(0.09, 0.06, len, 0, DESK_Y + 0.03, 0);                                                        // rel bawah
    [-1, 1].forEach((sd) => { fr(0.09, H, 0.07, 0, DESK_Y + H / 2, sd * (len / 2 - 0.035)); });         // tiang ujung
    [-1.7, 1.7].forEach((dz) => {                                                                    // klip penjepit meja: pelat atas, baut, rahang bawah
      fr(0.16, 0.05, 0.34, 0, DESK_Y + 0.085, dz); fr(0.05, 0.28, 0.12, 0, DESK_Y - 0.14, dz); fr(0.16, 0.05, 0.34, 0, DESK_Y - 0.3, dz);
    });
    return g;
  }
  function buildDesks() {
    buildDesk(AD.cx, AD.zc, true, KO.byId('mili'));
    buildDeskRow(true, ['lennon', 'ringo', 'bhola']);
    buildDeskRow(false, ['paul', 'george', 'adit']);
    buildDeskGlass();
    KO.TEAM.forEach((e) => { const s = seatOf(e.id), L = LAYOUT[e.id]; chair(s.x, s.z, CHAIR_COLOR, L.back ? Math.PI : 0); });
  }
  /* kursi: sandaran di sisi +z lokal (menghadap −z); yaw memutar ke arah hadap */
  function chair(x, z, color, yaw) {
    const g = new T.Group(); g.position.set(x, 0, z); g.rotation.y = yaw || 0; scene.add(g);
    box(g, 1.6, 0.14, 1.6, 0, 0.84, 0, color);
    box(g, 1.6, 1.5, 0.16, 0, 1.6, 0.78, color);
    box(g, 0.18, 0.6, 0.18, 0, 0.45, 0, '#2f3340');
    box(g, 1.3, 0.1, 0.18, 0, 0.1, 0, '#2f3340'); box(g, 0.18, 0.1, 1.3, 0, 0.1, 0, '#2f3340');
    return g;
  }

  /* ====== karakter blok ala Roblox ====== */

  function faceCanvas(e, mood) {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const x = c.getContext('2d');
    x.fillStyle = e.skin; x.fillRect(0, 0, 128, 128);
    x.fillStyle = 'rgba(255,120,120,.28)'; x.beginPath(); x.arc(26, 78, 11, 0, 7); x.arc(102, 78, 11, 0, 7); x.fill();
    const eyeY = 56;
    x.fillStyle = '#1b1b24';
    if (mood === 'focus') { x.fillRect(32, eyeY - 4, 20, 9); x.fillRect(76, eyeY - 4, 20, 9); }
    else if (mood === 'grin') { x.lineWidth = 7; x.strokeStyle = '#1b1b24'; x.beginPath(); x.arc(42, eyeY + 6, 12, Math.PI * 1.1, Math.PI * 1.9); x.stroke(); x.beginPath(); x.arc(86, eyeY + 6, 12, Math.PI * 1.1, Math.PI * 1.9); x.stroke(); }
    else { x.beginPath(); x.ellipse(42, eyeY, 8, 12, 0, 0, 7); x.ellipse(86, eyeY, 8, 12, 0, 0, 7); x.fill(); x.fillStyle = '#fff'; x.fillRect(44, eyeY - 8, 4, 5); x.fillRect(88, eyeY - 8, 4, 5); }
    // alis
    x.strokeStyle = e.hair; x.lineWidth = 6; x.lineCap = 'round';
    const lift = e.look === 'paul' ? -6 : 0;
    x.beginPath(); if (mood === 'focus') { x.moveTo(28, 38); x.lineTo(56, 42); x.moveTo(100, 38); x.lineTo(72, 42); } else { x.moveTo(28, 38 + lift); x.quadraticCurveTo(42, 30 + lift, 56, 38 + lift); x.moveTo(72, 38 + lift); x.quadraticCurveTo(86, 30 + lift, 100, 38 + lift); } x.stroke();
    // mulut
    x.strokeStyle = '#1b1b24'; x.lineWidth = 6; x.beginPath();
    if (mood === 'focus') { x.moveTo(50, 100); x.lineTo(78, 100); }
    else if (mood === 'grin') { x.fillStyle = '#7a2a3a'; x.beginPath(); x.moveTo(42, 90); x.quadraticCurveTo(64, 122, 86, 90); x.closePath(); x.fill(); x.fillStyle = '#fff'; x.fillRect(50, 90, 28, 6); }
    else { x.arc(64, 84, 22, 0.25 * Math.PI, 0.75 * Math.PI); }
    x.stroke();
    // kacamata bulat (Lennon)
    if (e.look === 'lennon') { x.strokeStyle = '#2a2f3d'; x.lineWidth = 4; x.beginPath(); x.arc(42, eyeY, 19, 0, 7); x.stroke(); x.beginPath(); x.arc(86, eyeY, 19, 0, 7); x.stroke(); x.beginPath(); x.moveTo(61, eyeY); x.lineTo(67, eyeY); x.stroke(); }
    // kacamata cat-eye hitam tebal (Mili) + poni menyamping
    if (e.look === 'mili') {
      x.strokeStyle = '#14141a'; x.lineWidth = 8; x.lineJoin = 'round';
      [1, -1].forEach((sg) => {
        const X = (v) => (sg === 1 ? v : 128 - v);
        x.beginPath(); x.moveTo(X(18), eyeY - 20); x.lineTo(X(60), eyeY - 6); x.quadraticCurveTo(X(62), eyeY + 22, X(38), eyeY + 22); x.quadraticCurveTo(X(14), eyeY + 20, X(18), eyeY - 20); x.closePath(); x.stroke();
      });
      x.beginPath(); x.moveTo(60, eyeY - 2); x.lineTo(68, eyeY - 2); x.stroke();
    }
    // kacamata cat-eye frame putih (Bhola) — diberi garis tepi abu agar terbaca di kulit
    if (e.look === 'bhola') {
      x.lineJoin = 'round';
      [['#c9ced8', 12], ['#ffffff', 7]].forEach(([col, lw]) => {
        x.strokeStyle = col; x.lineWidth = lw;
        [1, -1].forEach((sg) => {
          const X = (v) => (sg === 1 ? v : 128 - v);
          x.beginPath(); x.moveTo(X(18), eyeY - 20); x.lineTo(X(60), eyeY - 6); x.quadraticCurveTo(X(62), eyeY + 22, X(38), eyeY + 22); x.quadraticCurveTo(X(14), eyeY + 20, X(18), eyeY - 20); x.closePath(); x.stroke();
        });
        x.beginPath(); x.moveTo(60, eyeY - 2); x.lineTo(68, eyeY - 2); x.stroke();
      });
    }
    // kacamata geek kotak frame hitam tebal (Adit)
    if (e.look === 'adit') {
      x.strokeStyle = '#14141a'; x.lineWidth = 9; x.lineJoin = 'round';
      x.strokeRect(20, eyeY - 18, 41, 36); x.strokeRect(67, eyeY - 18, 41, 36);
      x.beginPath(); x.moveTo(61, eyeY - 8); x.lineTo(67, eyeY - 8); x.stroke();
      x.beginPath(); x.moveTo(20, eyeY - 10); x.lineTo(6, eyeY - 12); x.moveTo(108, eyeY - 10); x.lineTo(122, eyeY - 12); x.stroke();
    }
    // kumis tipis (George)
    if (e.look === 'george') { x.fillStyle = e.hair; x.fillRect(46, 92, 36, 5); }
    return c;
  }



  /* detail pakaian di depan torso (z+ = depan). Mili tetap memakai desain blazer di bawah. */
  function outfit(body, e) {
    const F = 0.53, tilt = (w, h, d, x, y, z, col, rz) => { const m = box(body, w, h, d, x, y, z, col, { cast: false }); m.rotation.z = rz; return m; };
    if (e.look === 'lennon') {                                   // jaket kulit motor hitam ala Ramones: kaus putih, lapel segitiga lebar, resleting miring perak
      box(body, 0.72, 1.55, 0.05, 0, 1.22, F - 0.02, e.tee, { cast: false });
      tilt(0.3, 1.0, 0.07, -0.5, 1.5, F, '#0b0c0f', 0.42); tilt(0.3, 1.0, 0.07, 0.5, 1.5, F, '#0b0c0f', -0.42);     // lapel kiri/kanan (segitiga)
      tilt(0.5, 0.18, 0.07, -0.55, 1.92, F, '#0b0c0f', 0.5); tilt(0.5, 0.18, 0.07, 0.55, 1.92, F, '#0b0c0f', -0.5);   // ujung lapel melebar ke bahu
      box(body, 0.7, 0.2, 1.06, -0.62, 2.03, 0, '#0b0c0f', { cast: false }); box(body, 0.7, 0.2, 1.06, 0.62, 2.03, 0, '#0b0c0f', { cast: false });   // kerah lebar
      tilt(0.08, 1.45, 0.06, 0.42, 0.78, F + 0.02, '#cfd4de', -0.2);                                                     // resleting miring perak
      box(body, 0.16, 0.16, 0.07, 0.3, 1.45, F + 0.02, '#e3e6ee', { cast: false });                                       // kepala resleting
      [[-0.62, 1.78], [0.62, 1.78], [-0.78, 1.55], [0.78, 1.55]].forEach((q) => box(body, 0.1, 0.1, 0.07, q[0], q[1], F + 0.03, '#d7dbe4', { cast: false }));   // paku perak
      box(body, 0.42, 0.12, 0.07, -0.55, 0.58, F, '#cfd4de', { cast: false });                                            // aksen saku miring
    } else if (e.look === 'ringo') {                             // cardigan merah terbuka + kaus putih + kancing
      box(body, 0.8, 1.7, 0.05, 0, 1.1, F - 0.02, e.tee, { cast: false });
      box(body, 0.2, 1.8, 0.06, -0.5, 1.05, F, '#a82f38', { cast: false }); box(body, 0.2, 1.8, 0.06, 0.5, 1.05, F, '#a82f38', { cast: false });   // lis depan cardigan
      box(body, 0.5, 0.18, 1.04, -0.55, 2.0, 0, '#a82f38', { cast: false }); box(body, 0.5, 0.18, 1.04, 0.55, 2.0, 0, '#a82f38', { cast: false });   // kerah rajut
      [0.35, 0.85, 1.35].forEach((y) => box(body, 0.13, 0.13, 0.08, -0.5, y, F + 0.04, '#f3e2c0', { cast: false }));                                  // kancing
    } else if (e.look === 'bhola') {                             // blazer toska terbuka (lapel) + dalaman dress merah di dada
      const dk = '#1f9d92';
      box(body, 0.84, 1.7, 0.05, 0, 1.1, F - 0.02, e.dress, { cast: false });
      box(body, 0.14, 1.8, 0.06, -0.47, 1.05, F, dk, { cast: false }); box(body, 0.14, 1.8, 0.06, 0.47, 1.05, F, dk, { cast: false });
      tilt(0.3, 1.0, 0.07, -0.46, 1.5, F + 0.01, dk, 0.4); tilt(0.3, 1.0, 0.07, 0.46, 1.5, F + 0.01, dk, -0.4);       // lapel segitiga
      box(body, 0.55, 0.18, 1.04, -0.55, 2.0, 0, dk, { cast: false }); box(body, 0.55, 0.18, 1.04, 0.55, 2.0, 0, dk, { cast: false });   // kerah
      box(body, 0.09, 0.09, 0.07, -0.48, 0.45, F + 0.04, '#e8fffb', { cast: false });                                                  // kancing blazer
    } else if (e.look === 'george' || e.look === 'paul' || e.look === 'adit') {       // jaket denim terbuka: kerah, saku dada, kaus putih
      const dk = e.look === 'george' ? '#2d5683' : '#15171d', st = e.look === 'george' ? '#e9c46a' : e.look === 'adit' ? '#e07a5f' : '#8b93a7';
      box(body, 0.8, 1.7, 0.05, 0, 1.1, F - 0.02, e.tee, { cast: false });
      box(body, 0.14, 1.8, 0.06, -0.47, 1.05, F, dk, { cast: false }); box(body, 0.14, 1.8, 0.06, 0.47, 1.05, F, dk, { cast: false });               // lis/jahitan depan
      box(body, 0.5, 0.2, 1.05, -0.58, 2.03, 0, dk, { cast: false }); box(body, 0.5, 0.2, 1.05, 0.58, 2.03, 0, dk, { cast: false });                  // kerah
      tilt(0.28, 0.7, 0.07, -0.42, 1.68, F, dk, 0.4); tilt(0.28, 0.7, 0.07, 0.42, 1.68, F, dk, -0.4);                                                 // ujung kerah
      [-1, 1].forEach((sd) => {
        box(body, 0.46, 0.4, 0.06, sd * 0.72, 1.4, F, dk, { cast: false });                                                                           // saku dada
        box(body, 0.46, 0.1, 0.08, sd * 0.72, 1.6, F + 0.01, st, { cast: false });                                                                    // flap saku (jahitan)
        box(body, 0.09, 0.09, 0.08, sd * 0.72, 1.5, F + 0.04, '#d7dbe4', { cast: false });                                                            // kancing saku
      });
      box(body, 2.04, 0.14, 1.04, 0, 0.07, 0, dk, { cast: false });                                                                                   // pinggang jaket
    }
  }
  function makeChar(e) {
    const root = new T.Group(); scene.add(root);
    const body = new T.Group(); root.add(body);
    const skinM = M(e.skin);
    box(body, 2, 2, 1, 0, 1, 0, e.shirt);
    outfit(body, e);
    if (e.look === 'mili') {                                   // blazer kuning lemon + blus putih di dalam, rok A-line hitam polkadot
      box(body, 0.9, 1.5, 0.06, 0, 1.15, 0.52, '#ffffff', { cast: false }); box(body, 0.14, 1.6, 0.08, -0.5, 1.1, 0.53, '#f2c230', { cast: false }); box(body, 0.14, 1.6, 0.08, 0.5, 1.1, 0.53, '#f2c230', { cast: false });
      const dots = canvasTex(64, 64, (c, w, h) => { c.fillStyle = e.skirt; c.fillRect(0, 0, w, h); c.fillStyle = '#ffffff'; for (let yy = 0; yy < 2; yy++) for (let xx = 0; xx < 2; xx++) { c.beginPath(); c.arc(16 + xx * 32 + (yy % 2) * 8, 16 + yy * 32, 5, 0, 7); c.fill(); } }).tex;
      const sk = new T.Mesh(new T.BoxGeometry(2.15, 1.1, 1.25), new T.MeshLambertMaterial({ map: dots })); sk.position.set(0, -0.12, 0); sk.castShadow = true; root.add(sk);
    }
    if (e.look === 'bhola') {                                  // rok dress merah (menyambung dalaman dress merah di dada)
      const sk = new T.Mesh(new T.BoxGeometry(2.15, 1.1, 1.25), new T.MeshLambertMaterial({ color: new T.Color(e.dress) })); sk.position.set(0, -0.12, 0); sk.castShadow = true; root.add(sk);
      box(root, 2.19, 0.1, 1.29, 0, -0.62, 0, '#a81e1e', { cast: false });
    }
    const back = canvasTex(128, 64, (x, w, h) => { x.clearRect(0, 0, w, h); x.fillStyle = '#ffffff'; x.font = '600 26px Fredoka, system-ui'; x.textAlign = 'center'; x.fillText(e.name.toUpperCase(), w / 2, 40); }).tex;
    const bp = new T.Mesh(new T.PlaneGeometry(1.8, 0.9), new T.MeshBasicMaterial({ map: back, transparent: true }));
    bp.position.set(0, 1.2, -0.52); bp.rotation.y = Math.PI; body.add(bp);
    const head = new T.Group(); head.position.set(0, 2.0, 0); body.add(head);
    const faces = {}; ['smile', 'focus', 'grin'].forEach((m) => { const c = faceCanvas(e, m); faces[m] = new T.CanvasTexture(c); });
    const faceMat = new T.MeshLambertMaterial({ map: faces.smile });
    const hm = new T.Mesh(new T.BoxGeometry(1.3, 1.3, 1.3), [skinM, skinM, skinM, skinM, faceMat, skinM]);
    hm.position.y = 0.65; hm.castShadow = true; head.add(hm);
    const hair = e.hair;
    const hb = (w, h, d, x, y, z) => box(head, w, h, d, x, y, z, hair);
    hb(1.42, 0.36, 1.42, 0, 1.38, 0);
    if (e.look === 'lennon') { hb(1.42, 0.3, 0.2, 0, 1.12, 0.66); hb(0.2, 0.9, 1.3, -0.7, 0.85, -0.05); hb(0.2, 0.9, 1.3, 0.7, 0.85, -0.05); hb(1.42, 1.0, 0.22, 0, 0.8, -0.68); }
    if (e.look === 'mili') {                                   // rambut cokelat panjang bergelombang + poni menyamping ke kanan
      hb(0.26, 1.9, 1.3, -0.73, 0.35, -0.05); hb(0.26, 1.9, 1.3, 0.73, 0.35, -0.05); hb(1.42, 1.9, 0.26, 0, 0.35, -0.7);
      hb(0.36, 0.34, 1.3, -0.8, -0.65, -0.05); hb(0.36, 0.34, 1.3, 0.8, -0.75, -0.05);
      hb(1.0, 0.3, 0.2, 0.2, 1.12, 0.66); hb(0.34, 0.6, 0.2, 0.55, 0.9, 0.66);
    }
    if (e.look === 'bhola') {                                  // rambut cokelat tua panjang bergelombang (seperti Mili) + poni lurus di dahi
      hb(0.26, 1.9, 1.3, -0.73, 0.35, -0.05); hb(0.26, 1.9, 1.3, 0.73, 0.35, -0.05); hb(1.42, 1.9, 0.26, 0, 0.35, -0.7);
      hb(0.36, 0.34, 1.3, -0.8, -0.65, -0.05); hb(0.36, 0.34, 1.3, 0.8, -0.7, -0.05); hb(0.34, 0.3, 1.2, 0.82, -0.28, -0.05); hb(0.34, 0.3, 1.2, -0.82, -0.2, -0.05);
      hb(1.42, 0.34, 0.2, 0, 1.1, 0.66);
    }
    if (e.look === 'adit') {                                   // topi New Era 59FIFTY merah: mahkota kotak tinggi + visor datar + stiker emas/putih
      hb(0.2, 0.5, 1.3, -0.7, 0.95, -0.05); hb(0.2, 0.5, 1.3, 0.7, 0.95, -0.05); hb(1.42, 0.5, 0.22, 0, 0.95, -0.68);
      const red = '#d92b2b';
      box(head, 1.5, 0.72, 1.5, 0, 1.56, 0, red);
      box(head, 1.52, 0.14, 1.52, 0, 1.2, 0, '#b81f1f');                                   // pita bawah
      box(head, 0.36, 0.3, 0.05, 0, 1.52, 0.77, '#f7f8fa', { cast: false });                // bordir logo depan
      box(head, 1.4, 0.06, 0.9, 0, 1.2, 1.2, red);                                          // visor datar
      box(head, 1.4, 0.03, 0.9, 0, 1.17, 1.2, '#8f1818', { cast: false });                  // sisi bawah visor
      box(head, 0.34, 0.02, 0.22, 0.3, 1.245, 1.5, '#f2c230', { cast: false });             // stiker emas
      box(head, 0.2, 0.02, 0.14, -0.3, 1.245, 1.45, '#ffffff', { cast: false });            // stiker putih
    }
    if (e.look === 'ringo') { hb(1.42, 0.26, 0.2, 0, 1.15, 0.66); hb(0.22, 0.8, 1.3, -0.7, 0.75, 0); hb(0.22, 0.8, 1.3, 0.7, 0.75, 0); hb(1.42, 0.8, 0.22, 0, 0.8, -0.68); box(head, 0.28, 0.34, 0.34, 0, 0.5, 0.72, e.skin); }
    if (e.look === 'paul') { hb(1.42, 0.42, 0.2, 0, 1.08, 0.66); hb(0.2, 0.6, 1.2, -0.7, 0.95, 0); hb(0.2, 0.6, 1.2, 0.7, 0.95, 0); hb(1.42, 0.7, 0.22, 0, 0.95, -0.68); }
    if (e.look === 'george') { hb(1.42, 0.3, 0.2, 0, 1.12, 0.66); hb(0.24, 1.6, 1.3, -0.72, 0.6, -0.05); hb(0.24, 1.6, 1.3, 0.72, 0.6, -0.05); hb(1.42, 1.7, 0.26, 0, 0.55, -0.7); }
    function arm(side) {
      const p = new T.Group(); p.position.set(side * 1.45, 1.85, 0); body.add(p);
      box(p, 0.9, 1.5, 0.9, 0, -0.75, 0, e.shirt); box(p, 0.9, 0.55, 0.9, 0, -1.72, 0, e.skin);
      return p;
    }
    const armL = arm(-1), armR = arm(1);
    if (e.look === 'ringo') { box(armR, 0.2, 0.2, 0.96, 0, -1.7, 0, '#ffd166', { cast: false }); box(armL, 0.2, 0.2, 0.96, 0, -1.7, 0, '#cfd6e6', { cast: false }); }
    const mug = new T.Group(); mug.position.set(0, -2.0, 0.55); mug.visible = false; armR.add(mug);
    box(mug, 0.5, 0.6, 0.5, 0, 0, 0, '#ffffff'); box(mug, 0.4, 0.06, 0.4, 0, 0.3, 0, '#6b4423'); box(mug, 0.14, 0.3, 0.14, 0.34, 0, 0, '#ffffff');
    const phone = box(armL, 0.5, 0.08, 0.9, 0, -2.0, 0.5, '#1d2433', { cast: false }); phone.visible = false;
    const pad = makePad(1); pad.position.set(0, 1.4, 2.05); pad.rotation.x = -0.3; pad.visible = false; body.add(pad);   // controller PS5 di depan dada (dipegang kedua tangan)
    function leg(side) {
      const p = new T.Group(); p.position.set(side * 0.5, 0, 0); root.add(p);
      box(p, 0.95, 1.7, 0.95, 0, -0.85, 0, e.pants);
      if (e.sock) box(p, 1.0, 0.5, 1.0, 0, -1.45, 0, e.sock);
      box(p, 0.98, 0.5, 1.1, 0, -1.85, 0.08, e.shoe || '#2a2f3d');
      return p;
    }
    const legL = leg(-1), legR = leg(1);
    const hit = new T.Mesh(new T.BoxGeometry(3.6, 5.4, 3.6), new T.MeshBasicMaterial({ visible: false }));
    hit.position.set(0, 1.2, 0.3); hit.userData.emp = e.id; root.add(hit); pickables.push(hit);
    root.scale.setScalar(CHAR_SCALE);

    // label nama + titik status + ikon aktivitas (selalu tampil di atas kepala)
    const tagCv = document.createElement('canvas'); tagCv.width = 560; tagCv.height = 120;
    const tagTex = new T.CanvasTexture(tagCv); tagTex.anisotropy = 4;
    const tag = new T.Sprite(new T.SpriteMaterial({ map: tagTex, depthTest: false, transparent: true }));
    tag.scale.set(6.2, 1.33, 1); tag.position.set(0, 4.75, 0); tag.renderOrder = 20; tag.userData.emp = e.id; root.add(tag); pickables.push(tag);

    const selRing = new T.Mesh(new T.RingGeometry(1.6, 2.1, 32), new T.MeshBasicMaterial({ color: new T.Color(e.color), transparent: true, opacity: 0.9, side: T.DoubleSide }));
    selRing.rotation.x = -Math.PI / 2; selRing.visible = false; scene.add(selRing);

    const seat = seatOf(e.id), side = sideOf(e.id), ex = exitOf(e.id);
    const c = {
      id: e.id, emp: e, root, body, head, armL, armR, legL, legR, faceMat, faces, mug, phone, pad, tagCv, tagTex, tag, ring: selRing,
      seat, side, exit: ex, loc: { kind: 'desk', node: 'E_' + e.id }, dest: null, path: [], res: null,
      x: seat.x, z: seat.z, rot: seat.rot, rotT: seat.rot, mode: 'work', busy: false, replying: false,
      cur: { legL: -Math.PI / 2, legR: -Math.PI / 2, armLx: -1.25, armRx: -1.25, lean: 0 },
      tgt: { legL: -Math.PI / 2, legR: -Math.PI / 2, armLx: -1.25, armRx: -1.25, lean: 0 },
      tagKey: '', phase: Math.random() * 6, mood: 'smile', greet: 0, ghost: 0, stuck: 0,
      pickAt: 0, until: 0, roam: null, nextRoamAt: 0, trail: null, visit: null, talkTo: null, bil: null, lookNext: 0, lookT: 0, lookY: 0, cheerUntil: 0
    };
    makeSteam(mug, 0, 0.5, 0, 0.5, 1.0, 3, () => c.mug.visible);
    root.position.set(c.x, PELVIS_Y, c.z); root.rotation.y = c.rot;
    chars[e.id] = c;
    drawTag(c);
    return c;
  }

  /* ikon aktivitas (vektor kecil) */
  function drawIcon(x, kind, cx, cy, r, fg) {
    const u = r / 10;
    x.save(); x.translate(cx, cy); x.strokeStyle = fg; x.fillStyle = fg; x.lineWidth = Math.max(2, r * 0.17); x.lineCap = 'round'; x.lineJoin = 'round';
    const line = (a, b, c2, d) => { x.beginPath(); x.moveTo(a * u, b * u); x.lineTo(c2 * u, d * u); x.stroke(); };
    switch (kind) {
      case 'bulb': // brainstorming
        x.beginPath(); x.arc(0, -2 * u, 4.6 * u, 0, 7); x.stroke(); line(-2.4, 4.2, 2.4, 4.2); line(-1.8, 6.6, 1.8, 6.6);
        line(-8, -2, -6.5, -2); line(8, -2, 6.5, -2); line(0, -9.5, 0, -8); line(-6, -8, -5, -6.8); line(6, -8, 5, -6.8); break;
      case 'keys': // menulis
        rr(x, -8 * u, -4.5 * u, 16 * u, 9.5 * u, 2 * u); x.stroke();
        for (let i = 0; i < 4; i++) { x.fillRect((-6 + i * 3.4) * u, -2.4 * u, 1.9 * u, 1.9 * u); x.fillRect((-6 + i * 3.4) * u, 0.4 * u, 1.9 * u, 1.9 * u); }
        x.fillRect(-4 * u, 3.2 * u, 8 * u, 1.4 * u); break;
      case 'clap': // produksi video
        rr(x, -7.5 * u, -2 * u, 15 * u, 9.5 * u, 1.5 * u); x.stroke();
        x.beginPath(); x.moveTo(-7.5 * u, -2 * u); x.lineTo(-6 * u, -7 * u); x.lineTo(7.5 * u, -4.5 * u); x.lineTo(7.5 * u, -2 * u); x.closePath(); x.stroke();
        line(-3, -6.3, -1.5, -2); line(1, -5.7, 2.5, -2); break;
      case 'lens': // QC
        x.beginPath(); x.arc(-1.5 * u, -1.5 * u, 5.6 * u, 0, 7); x.stroke(); line(2.6, 2.6, 8, 8); break;
      case 'book':   // perencana / pustakawan
        x.beginPath(); x.moveTo(-8.5 * u, -5 * u); x.lineTo(0, -3 * u); x.lineTo(0, 6.5 * u); x.lineTo(-8.5 * u, 4.5 * u); x.closePath(); x.stroke();
        x.beginPath(); x.moveTo(8.5 * u, -5 * u); x.lineTo(0, -3 * u); x.lineTo(0, 6.5 * u); x.lineTo(8.5 * u, 4.5 * u); x.closePath(); x.stroke(); break;
      case 'bell':   // pengingat klien
        x.beginPath(); x.arc(0, -1 * u, 5.4 * u, Math.PI, 0); x.lineTo(6.2 * u, 4.2 * u); x.lineTo(-6.2 * u, 4.2 * u); x.closePath(); x.stroke();
        line(-2, 7, 2, 7); line(0, -8, 0, -6.4); break;
      case 'pad':    // controller game
        rr(x, -9 * u, -4.5 * u, 18 * u, 10 * u, 4.5 * u); x.stroke(); line(-5.5, 0.5, -2.5, 0.5); line(-4, -1, -4, 2);
        x.beginPath(); x.arc(3.2 * u, -0.5 * u, 0.9 * u, 0, 7); x.fill(); x.beginPath(); x.arc(5.4 * u, 1.8 * u, 0.9 * u, 0, 7); x.fill(); break;
      case 'cup':
        rr(x, -5.5 * u, -1.5 * u, 9.5 * u, 8.5 * u, 1.5 * u); x.stroke(); x.beginPath(); x.arc(5.2 * u, 2.4 * u, 2.6 * u, -1.3, 1.3); x.stroke();
        line(-2.5, -3.5, -2.5, -6); line(0.5, -3.5, 0.5, -6.5); break;
      case 'ball':
        x.beginPath(); x.arc(0, 0, 7.5 * u, 0, 7); x.stroke(); x.beginPath(); x.arc(0, 0, 3 * u, 0, 7); x.fill(); break;
      case 'chat':
        rr(x, -8 * u, -6.5 * u, 16 * u, 11 * u, 3 * u); x.stroke(); line(-3, 4.5, -4.5, 8); line(-4.5, 8, 0, 4.5);
        [-3.5, 0, 3.5].forEach((dx) => { x.beginPath(); x.arc(dx * u, -1 * u, 0.9 * u, 0, 7); x.fill(); }); break;
      default: // zzz
        x.font = '800 ' + Math.round(r * 1.5) + 'px system-ui'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('Zz', 0, 1 * u);
    }
    x.restore();
  }
  const ROLE_ICON = { lennon: 'bulb', ringo: 'keys', paul: 'clap', george: 'lens', bhola: 'book', adit: 'bell' };
  function slotIcon(type) { return type === 'gaming' ? 'pad' : type === 'coffee' || type === 'water' ? 'cup' : type === 'billiard' ? 'ball' : type === 'meeting' || type === 'board' ? 'chat' : 'zzz'; }
  function iconOf(c) {
    const working = c.mode === 'work' || c.busy;
    if (c.dest) {
      if (c.dest.kind === 'slot') return slotIcon(c.dest.type);
      if (c.dest.kind === 'visit') return 'chat';
      return working ? ROLE_ICON[c.id] : 'zzz';
    }
    if (c.loc.kind === 'slot') return slotIcon(c.loc.type);
    if (c.loc.kind === 'visit') return 'chat';
    if (c.talkTo) return 'chat';
    return working ? ROLE_ICON[c.id] : 'zzz';
  }
  /* label: [ikon] Nama ● — hijau = bekerja/online, merah = istirahat/tidak bekerja */
  function isOnline(c) { return c.busy || c.mode === 'work'; }
  function drawTag(c) {
    const e = c.emp, online = isOnline(c), icon = iconOf(c), sel = selectedId === c.id;
    const alert = c.alert || '';                                   // mis. Mili: "⚠️ Ada yg jatuh tempo" menggantikan nama sampai dikonfirmasi
    const key = (online ? 'on' : 'off') + icon + sel + '|' + alert;
    if (key === c.tagKey) return; c.tagKey = key;
    const label = alert || e.name;
    const x = c.tagCv.getContext('2d'), w = c.tagCv.width, h = c.tagCv.height;
    x.clearRect(0, 0, w, h);
    let fs = 48; x.font = '600 ' + fs + 'px Fredoka, "Comic Sans MS", system-ui';
    while (fs > 26 && x.measureText(label).width + 170 > w - 16) { fs -= 2; x.font = '600 ' + fs + 'px Fredoka, "Comic Sans MS", system-ui'; }   // teks panjang → kecilkan agar muat
    const tw = x.measureText(label).width, ph = 88, pw = 100 + tw + 70, px = (w - pw) / 2, py = (h - ph) / 2;
    x.shadowColor = 'rgba(0,0,0,.28)'; x.shadowBlur = 10; x.shadowOffsetY = 3;
    x.fillStyle = alert ? 'rgba(255,243,205,.99)' : 'rgba(255,255,255,.97)'; rr(x, px, py, pw, ph, ph / 2); x.fill(); x.shadowColor = 'transparent';
    x.lineWidth = sel ? 7 : 4; x.strokeStyle = alert ? '#e8590c' : e.color; rr(x, px, py, pw, ph, ph / 2); x.stroke();
    x.fillStyle = e.color; x.beginPath(); x.arc(px + 46, h / 2, 34, 0, 7); x.fill();
    drawIcon(x, icon, px + 46, h / 2, 24, '#1d2433');
    x.textAlign = 'left'; x.textBaseline = 'middle'; x.fillStyle = alert ? '#9c2b00' : '#1d2433'; x.fillText(label, px + 94, h / 2 + 3);
    x.fillStyle = online ? '#22c55e' : '#ef4444'; x.beginPath(); x.arc(px + 94 + tw + 30, h / 2, 15, 0, 7); x.fill();
    x.lineWidth = 3; x.strokeStyle = 'rgba(255,255,255,.95)'; x.stroke();
    c.tagTex.needsUpdate = true;
  }


  /* ====== pose, jalur, dan perilaku karyawan ====== */
  const POSE = {
    desk:     { legL: -Math.PI / 2, legR: -Math.PI / 2, armLx: -1.25, armRx: -1.25, lean: 0 },
    stand:    { legL: 0, legR: 0, armLx: 0, armRx: 0, lean: 0 },
    sofa:     { legL: -Math.PI / 2, legR: -Math.PI / 2, armLx: -1.15, armRx: -0.5, lean: 0 },
    coffee:   { legL: 0, legR: 0, armLx: 0, armRx: -1.0, lean: 0 },
    gaming:   { legL: -Math.PI / 2, legR: -Math.PI / 2, armLx: -1.2, armRx: -1.2, lean: 0.1 },   // duduk, kedua tangan memegang controller
    billiard: { legL: 0, legR: 0, armLx: -1.83, armRx: -1.83, lean: 0.55 }   // tangan setinggi bibir meja (tongkat di atas kain, bukan di bawah meja)
  };
  function setPose(c, name) { Object.assign(c.tgt, POSE[name]); }
  function props(c, name) { c.mug.visible = name === 'coffee'; c.phone.visible = name === 'sofa'; c.pad.visible = name === 'gaming'; }
  function setMood(c, m) { if (c.mood !== m) { c.mood = m; c.faceMat.map = c.faces[m]; } }
  function yawTo(c, x, z) { let d = Math.atan2(x - c.x, z - c.z) - c.rot; d = Math.atan2(Math.sin(d), Math.cos(d)); return clamp(d, -1.2, 1.2); }

  const DWELL = { min: 200, max: 420 };           // detik: lama satu aktivitas istirahat sebelum pindah
  S.setDwell = function (min, max) { DWELL.min = min; DWELL.max = max; };

  /* titik tujuan istirahat: node jalur + titik akhir. kapasitas: kopi 2, sofa 2, biliar 1 */
  const SLOT = {
    coffee: [{ node: 'C_hub', pts: [[PANTRY.x - 0.8, PANTRY.z + 1.9]], pose: 'coffee', rot: Math.PI }, { node: 'C_hub', pts: [[PANTRY.x + 0.8, PANTRY.z + 1.9]], pose: 'coffee', rot: Math.PI }],
    gaming: [0, 1].map((i) => ({ node: 'G_pre', pts: [[GM_SEAT_X[i], GM_FRONT_Z], [GM_SEAT_X[i], GM_SEAT_Z]], pose: 'gaming', rot: 0 })),   // sofa 2-seater, menghadap TV (+z)
    sofa: [{ node: 'S_pre', pts: [[SOFA.x + 2.2, SOFA.z + 1.35], [SOFA.x + 0.45, SOFA.z + 1.35]], pose: 'sofa', rot: Math.PI / 2 }, { node: 'S_pre', pts: [[SOFA.x + 2.2, SOFA.z - 1.35], [SOFA.x + 0.45, SOFA.z - 1.35]], pose: 'sofa', rot: Math.PI / 2 }],
    billiard: [{ node: 'B_E', pts: () => ring.path(KO.nav.pos('B_E'), { x: TBL.x - 4.9, z: TBL.z }), pose: 'stand', rot: Math.PI / 2 },    // pemain 1: tanda X di ujung barat meja (atas), menghadap cue ball & susunan bola target — break shot dari sini
               { node: 'B_E', pts: [[TBL.x + 4.9, TBL.z - 0.9]], pose: 'stand', rot: -Math.PI / 2 }],                                      // pemain 2: ujung timur (sisi susunan bola)
    water: [{ node: 'C_hub', pts: [[WATER.x, WATER.z + 2.4]], pose: 'coffee', rot: Math.PI }],                       // jalan-jalan: ambil air di dispenser
    board: [{ node: 'M_hub', pts: [[12.1, -3.0], [12.1, BOARD_Z], [14.4, BOARD_Z]], pose: 'stand', rot: Math.PI },   // jalan-jalan: lihat papan task (ruang meeting)
            { node: 'M_hub', pts: [[12.1, -3.0], [12.1, BOARD_Z], [17.2, BOARD_Z]], pose: 'stand', rot: Math.PI }]
  };
  /* ruang meeting: 4 kursi mengelilingi meja bundar + 1 titik berdiri di sisi depan meja (untuk agen ke-5). Urutan = prioritas pengisian.
     Kursi belakang dicapai lewat jalur samping (x 12.1 / 19.3) agar tidak menembus kursi/meja/sekat kaca. */
  (function () {
    const d = 2.8 * Math.SQRT1_2, mx = MEET.x, mz = MEET.z, face = (dx, dz) => Math.atan2(-dx, -dz);
    SLOT.meeting = [
      { node: 'M_hub', pts: [[mx - d, mz + d]], pose: 'desk', rot: face(-d, d) },                                       // kursi kiri-depan
      { node: 'M_hub', pts: [[mx + d, mz + d]], pose: 'desk', rot: face(d, d) },                                        // kursi kanan-depan
      { node: 'M_hub', pts: [[12.1, -3.0], [12.1, mz - d], [mx - d, mz - d]], pose: 'desk', rot: face(-d, -d) },   // kursi kiri-belakang
      { node: 'M_hub', pts: [[19.3, -3.2], [19.3, mz - d], [mx + d, mz - d]], pose: 'desk', rot: face(d, -d) },          // kursi kanan-belakang
      { node: 'M_hub', pts: [[mx, mz + 3.1]], pose: 'stand', rot: Math.PI },                                           // berdiri di sisi depan meja
      { node: 'M_hub', pts: [[mx - 2.4, mz + 3.4]], pose: 'stand', rot: Math.PI },                                     // berdiri (agen ke-6), kiri
      { node: 'M_hub', pts: [[mx + 2.4, mz + 3.4]], pose: 'stand', rot: Math.PI }                                      // berdiri (agen ke-7), kanan
    ];
  })();
  const occ = { coffee: [null, null], sofa: [null, null], gaming: [null, null], billiard: [null, null], water: [null], board: [null, null], meeting: [null, null, null, null, null, null, null] };

  function buildNav() {
    const N = KO.nav;
    N.addNode('A_W', -3.5, ZB); N.addNode('A_M', 8.0, ZB); N.addNode('F_W', -3.5, ZF); N.addNode('F_M', 8.0, ZF);
    N.addNode('R_N', 17.2, ZB); N.addNode('M_hub', 14.2, ZB); N.addNode('R_S', 17.2, ZF);
    N.addNode('C_hub', PANTRY.x, -6.0);
    N.addNode('S_hub', -10.2, -1.3); N.addNode('S_pre', SOFA.x + 2.2, -1.6);
    N.addNode('G_door', -16.2, 11.7); N.addNode('G_in', -16.2, 14.7); N.addNode('G_side', -12.0, 15.3); N.addNode('G_pre', -12.0, GM_FRONT_Z);   // Gaming Room: pintu → masuk → sisi kanan sofa → depan sofa
    N.addNode('B_E', TBL.x + 4.9, TBL.z);                                              // sisi timur jalur keliling meja biliar
    KO.TEAM.forEach((e) => { const x = exitOf(e.id); N.addNode('E_' + e.id, x.x, x.z); });
    N.chain(['A_W', 'E_mili', 'E_lennon', 'E_ringo', 'A_M', 'E_bhola', 'M_hub', 'R_N', 'R_S', 'E_adit', 'E_george', 'F_M', 'E_paul', 'F_W']);   // lorong mengelilingi blok meja 3×2 (urut x di lorong belakang lalu lorong depan)
    N.link('A_W', 'F_W');                                                              // lorong barat (antara Art Director dan biliar)
    N.link('A_M', 'C_hub');                                                            // pantry
    N.link('A_W', 'S_hub'); N.link('S_hub', 'S_pre');                                  // lounge (lewat celah sekat kaca)
    N.link('F_W', 'B_E');                                                              // biliar
    N.link('F_W', 'G_door'); N.chain(['G_door', 'G_in', 'G_side', 'G_pre']);           // Gaming Room
  }

  function destDesk(c) { return { kind: 'desk', node: 'E_' + c.id, fwd: [{ x: c.side.x, z: c.side.z }, { x: c.seat.x, z: c.seat.z }], pose: 'desk', rot: c.seat.rot }; }
  function destSlot(type, idx) {
    const s = SLOT[type][idx], raw = typeof s.pts === 'function' ? s.pts() : s.pts.map((p) => ({ x: p[0], z: p[1] }));
    return { kind: 'slot', type, idx, node: s.node, fwd: raw, pose: s.pose, rot: s.rot };
  }
  function destVisit(p) {
    return { kind: 'visit', node: 'E_' + p.id, partner: p.id, fwd: [{ x: p.side.x, z: p.side.z }], pose: 'stand', rot: Math.atan2(p.seat.x - p.side.x, p.seat.z - p.side.z) };
  }
  function leavePts(c) {
    const L = c.loc, N = KO.nav;
    if (L.kind === 'desk') return [{ x: c.side.x, z: c.side.z }, { x: c.exit.x, z: c.exit.z }];
    if (L.kind === 'visit') { const n = N.pos(L.node); return [{ x: n.x, z: n.z }]; }
    if (L.kind === 'slot') {
      if (L.type === 'billiard') { const b = N.pos('B_E'); return ring.path({ x: c.x, z: c.z }, { x: b.x, z: b.z }); }
      const pts = SLOT[L.type][L.idx].pts.map((p) => ({ x: p[0], z: p[1] })), out = pts.slice(0, -1).reverse(), n = N.pos(L.node);
      out.push({ x: n.x, z: n.z }); return out;
    }
    return [];
  }
  function release(c) { if (c.res) { occ[c.res.type][c.res.idx] = null; c.res = null; } }
  function goTo(c, dest) {
    if (c.loc.kind === 'desk' && dest.kind === 'desk') return;
    const pts = leavePts(c).concat(KO.nav.route(c.loc.node, dest.node)).concat(dest.fwd);
    if (c.loc.kind === 'slot' && c.loc.type === 'billiard') { if (game.shooter === c.id) { game.shooter = null; if (cueG) cueG.visible = false; } c.bil = null; }
    c.trail = pts.slice(); c.path = pts; c.dest = dest; c.loc = { kind: 'walk', node: null };
    setPose(c, 'stand'); props(c, null);
  }
  function arrive(c, t) {
    const d = c.dest; c.dest = null;
    c.loc = { kind: d.kind, node: d.node, type: d.type, idx: d.idx, partner: d.partner };
    c.rotT = d.rot; setPose(c, d.pose); props(c, d.kind === 'slot' ? d.pose : null);
    if (d.kind === 'desk') { c.x = c.seat.x; c.z = c.seat.z; }
    else if (d.kind === 'slot' && d.type === 'billiard') {
      c.bil = { phase: 'plan', t: t + rand(0.5, 1.2), t0: 0, shot: null };
      game.score = [0, 0]; game.groups = [null, null]; game.open = true; game.inHand = false; game.over = null; game.msg = '';   // pertandingan baru
      game.needRack = !sim.isFresh();                                                                  // meja dirak ulang begitu bola berhenti
      game.turn = occ.billiard[1 - d.idx] ? 1 - d.idx : d.idx;
    }
    else if (d.kind === 'visit' && c.visit) { c.visit.until = t + rand(6, 10); const p = chars[c.visit.partner]; if (p) p.talkTo = c.id; }
  }
  function endVisit(c) { const p = c.visit && chars[c.visit.partner]; if (p && p.talkTo === c.id) p.talkTo = null; c.visit = null; }
  function billiardIdle(c) { return !c.bil || c.bil.phase === 'plan' || c.bil.phase === 'wait'; }

  /* pilih aktivitas istirahat secara acak, lalu bertahan DWELL detik sebelum pindah */
  function startActivity(c, t, exclude) {
    const free = ['coffee', 'sofa', 'gaming', 'billiard'].filter((ty) => ty !== exclude && occ[ty].some((o) => o === null));
    if (!free.length) { if (exclude) c.until = t + rand(30, 60); else c.pickAt = t + rand(10, 20); return; }
    const w = free.map((ty) => (ty === 'billiard' ? (occ.billiard.some((o) => o) ? 2.5 : 1.2) : ty === 'gaming' ? (occ.gaming.some((o) => o) ? 2.2 : 1.1) : 1)), sum = w.reduce((a, b) => a + b, 0);
    let r = Math.random() * sum, k = 0; while (k < free.length - 1 && r > w[k]) { r -= w[k]; k++; }
    const ty = free[k], idx = occ[ty].findIndex((o) => o === null);
    release(c); occ[ty][idx] = c.id; c.res = { type: ty, idx }; c.until = t + rand(DWELL.min, DWELL.max);
    goTo(c, destSlot(ty, idx));
  }

  function decide(c, t) {
    const k = c.loc.kind;
    const inMeet = !!(c.res && c.res.type === 'meeting');
    if (c.meet && c.mode === 'closed') c.meet = false;       // kantor tutup → meeting bubar
    if (c.meet) {                                            // perintah "meeting" dari chat: jalan ke ruang meeting & bertahan
      if (inMeet) return;
      if (k === 'slot' && c.loc.type === 'billiard' && !billiardIdle(c)) return;
      if (c.visit) endVisit(c);
      const idx = occ.meeting.findIndex((o) => o === null);
      if (idx < 0) return;                                   // semua 7 titik terisi
      release(c); occ.meeting[idx] = c.id; c.res = { type: 'meeting', idx }; c.until = Infinity; c.pickAt = 0;
      goTo(c, destSlot('meeting', idx)); return;
    }
    if (inMeet) { release(c); goTo(c, destDesk(c)); return; }   // meeting selesai → kembali ke meja
    if (c.roam) {                                            // jalan-jalan santai (maks 60 dtk): tiba → diam sebentar → pulang ke kursi
      const R = c.roam;
      if (k === 'desk') { c.roam = null; c.nextRoamAt = t + rand(ROAM.gapMin, ROAM.gapMax); }
      else if (k === 'walk') return;
      else {
        if (R.phase === 'out') {
          if (!R.leaveAt) R.leaveAt = Math.min(t + R.stay, R.start + ROAM.maxTotal - R.T1 - 3);
          if (t < R.leaveAt) return;
          R.phase = 'back';
        }
        if (c.visit) endVisit(c);
        release(c); goTo(c, destDesk(c)); return;
      }
    }
    if (c.visit) {                                           // berdiskusi dengan rekan (jam kerja)
      if (k === 'visit' && (t > c.visit.until || c.mode !== 'work' || c.busy)) { endVisit(c); goTo(c, destDesk(c)); }
      return;
    }
    if (c.busy || c.mode !== 'break') {                      // jam kerja / tutup / sedang mengerjakan task → ke kursi
      if (k !== 'desk') { release(c); goTo(c, destDesk(c)); }
      c.pickAt = 0; return;
    }
    if (k === 'desk') {                                      // mulai istirahat: tiap orang berangkat di waktu berbeda
      if (!c.pickAt) c.pickAt = t + rand(0.6, 7); else if (t >= c.pickAt) { c.pickAt = 0; startActivity(c, t, null); }
      return;
    }
    if (k === 'visit') { goTo(c, destDesk(c)); return; }
    if (k === 'slot' && t >= c.until && billiardIdle(c)) startActivity(c, t, c.loc.type);
  }

  /* ====== ambient roaming: jalan-jalan santai acak (kopi, dispenser, sofa, papan task, meja rekan) ====== */
  const ROAM = { gapMin: 300, gapMax: 600, maxTotal: 60, maxParallel: 2 };   // detik: jeda antar-aktivitas per orang, durasi total maksimum, orang berjalan bersamaan
  S.setRoam = function (o) { Object.assign(ROAM, o || {}); };
  const ROAM_STAY = { coffee: [10, 22], water: [6, 12], sofa: [14, 26], gaming: [16, 30], board: [8, 16], visit: [7, 14] };
  function legLen(c, dest) {
    const pts = leavePts(c).concat(KO.nav.route(c.loc.node, dest.node)).concat(dest.fwd);
    let x = c.x, z = c.z, L = 0; pts.forEach((p) => { L += Math.hypot(p.x - x, p.z - z); x = p.x; z = p.z; });
    return L;
  }
  function planRoam(c, t) {
    const kinds = ['coffee', 'water', 'sofa', 'gaming', 'board', 'visit'].sort(() => Math.random() - 0.5);
    for (const kd of kinds) {
      let dest = null, partner = null, idx = -1;
      if (kd === 'visit') {
        const cand = KO.TEAM.map((e) => chars[e.id]).filter((p) => p !== c && !KO.TEAM.some((e) => chars[e.id].visit && chars[e.id].visit.partner === p.id) && p.loc.kind === 'desk' && !p.path.length && !p.talkTo && !p.busy && !p.replying && !p.meet && !p.roam && !p.visit && p.mode !== 'closed');
        if (!cand.length) continue;
        partner = cand[Math.floor(Math.random() * cand.length)]; dest = destVisit(partner);
      } else {
        idx = occ[kd].findIndex((o) => o === null); if (idx < 0) continue;
        dest = destSlot(kd, idx);
      }
      const T1 = legLen(c, dest) / 3.4, rg = ROAM_STAY[kd], stay = Math.min(rand(rg[0], rg[1]), ROAM.maxTotal - 2 * T1 - 4);
      if (stay < 5) continue;                                  // tujuan terlalu jauh untuk muat dalam 60 detik
      if (kd === 'visit') c.visit = { partner: partner.id, until: Infinity };
      else { occ[kd][idx] = c.id; c.res = { type: kd, idx }; }
      c.roam = { kind: kd, phase: 'out', start: t, stay, T1, leaveAt: 0 };
      c.pickAt = 0; c.nextRoamAt = Infinity;
      goTo(c, dest);
      return true;
    }
    c.nextRoamAt = t + rand(30, 90);
    return false;
  }
  /* batalkan jalan-jalan SEKARANG (task baru / membalas chat / kantor tutup): putar balik lewat jalur yang sama bila masih di jalan */
  function recallToDesk(c) {
    c.roam = null; endVisit(c);
    if (c.loc.kind === 'walk') {
      if (c.dest && c.dest.kind === 'desk') return;
      if (c.trail && c.dest) {
        const k = Math.max(0, c.trail.length - c.path.length), back = c.trail.slice(0, k).reverse();
        back.push({ x: c.seat.x, z: c.seat.z });
        release(c); c.path = back; c.dest = { kind: 'desk', node: 'E_' + c.id, fwd: [], pose: 'desk', rot: c.seat.rot }; setPose(c, 'stand'); props(c, null);
      }
      return;
    }
    release(c); goTo(c, destDesk(c));
  }
  function roamTick(c, t) {
    const R = c.roam; if (!R) return;
    if (c.meet) { c.roam = null; c.nextRoamAt = t + rand(ROAM.gapMin, ROAM.gapMax); return; }   // dipanggil meeting: jalur meeting (decide) yang mengurus
    if (c.busy || c.replying || c.mode === 'closed' || t > R.start + ROAM.maxTotal + 15) { recallToDesk(c); c.nextRoamAt = t + rand(ROAM.gapMin, ROAM.gapMax); }
  }
  let nextRoamCheck = 5;
  function scheduleRoams(t) {
    if (t < nextRoamCheck) return;
    nextRoamCheck = t + 2;
    const list = KO.TEAM.map((e) => chars[e.id]);
    list.forEach((c) => { if (!c.nextRoamAt) c.nextRoamAt = t + rand(90, 420); });
    if (list.filter((c) => c.roam).length >= ROAM.maxParallel) return;
    const ok = list.filter((c) => c.nextRoamAt <= t && !c.roam && !c.meet && !c.busy && !c.replying && (c.mode === 'work' || c.mode === 'break') && c.loc.kind === 'desk' && !c.path.length && !c.talkTo && !c.visit);
    if (!ok.length) return;
    planRoam(ok[Math.floor(Math.random() * ok.length)], t);
  }

  /* ---- biliar: bidik → tarik → sodok → bola bergerak/memantul/masuk lubang ---- */
  const K_STAND = 3.87, CUE_Y = 1.78;
  const K_BREAK = 3.0;     // jarak berdiri saat break: pemain tetap di sekitar tanda X (ujung barat meja), bukan mundur jauh
  function standPos(sh, g) { const d = sh.d, P = sh.P, K = sh.brk ? K_BREAK : K_STAND; return { x: TBL.x + P.x - d.x * (g + K) - 0.87 * d.z, z: TBL.z + P.z - d.z * (g + K) + 0.87 * d.x }; }
  /* kondisi awal rak: cue ball di titik awal & ketiga baris bola target utuh di tempatnya → tembakan pertama = BREAK */
  function atBreak() { const cb = sim.cue(); return sim.isFresh() && Math.abs(cb.x + 1.6) < 0.03 && Math.abs(cb.z) < 0.03; }
  /* bola yang boleh dibidik pemain idx saat ini (aturan 8-ball) */
  function legalBalls(idx) {
    const on = sim.balls.filter((b) => b.id && b.state === 'on');
    if (game.open) return on.filter((b) => b.id !== 8);
    const mine = on.filter((b) => b.kind === game.groups[idx]);
    return mine.length ? mine : on.filter((b) => b.id === 8);
  }
  /* ghost-ball: cari tembakan (bola target → lubang) yang lurus, tidak terhalang, dan masih dalam sudut berdiri pemain (±z) */
  function bestPocketShot(C, targets, maxA) {
    const r1 = pocketShotSide(C, targets, maxA, C.z >= 0 ? -1 : 1), r2 = pocketShotSide(C, targets, maxA, C.z >= 0 ? 1 : -1);   // sisi dekat diutamakan; sisi seberang boleh bila lebih baik
    if (r2) r2.score -= 0.25; return r1 && (!r2 || r1.score >= r2.score) ? r1 : r2;
  }
  function pocketShotSide(C, targets, maxA, sgn) {
    const R = KO.Billiards.R, out = [];
    const blocked = (ax, az, bx, bz, skip) => {
      const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1;
      return sim.balls.some((o) => {
        if (o.state !== 'on' || o.id === 0 || skip.indexOf(o.id) >= 0) return false;
        const u = clamp(((o.x - ax) * dx + (o.z - az) * dz) / L2, 0, 1);
        return Math.hypot(o.x - (ax + u * dx), o.z - (az + u * dz)) < 2 * R * 0.97;
      });
    };
    targets.forEach((T) => KO.Billiards.POCKETS.forEach((p) => {
      let tx = p.x - T.x, tz = p.z - T.z; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
      const G = { x: T.x - tx * 2 * R, z: T.z - tz * 2 * R };
      let cx = G.x - C.x, cz = G.z - C.z; const cl = Math.hypot(cx, cz); if (cl < 0.2) return; cx /= cl; cz /= cl;
      const cut = cx * tx + cz * tz; if (cut < 0.35) return;                                    // sudut potong terlalu tajam
      const vz = cz * sgn, a = Math.atan2(cx, vz); if (vz <= 0 || Math.abs(a) > maxA) return;   // di luar jangkauan berdiri pemain
      if (Math.abs(G.x) > sim.HX - 0.1 || Math.abs(G.z) > sim.HZ - 0.1) return;
      if (!standOK(C, { x: cx, z: cz })) return;                                                   // posisi berdiri harus di luar meja
      if (blocked(C.x, C.z, G.x, G.z, [T.id]) || blocked(T.x, T.z, p.x, p.z, [T.id])) return;
      out.push({ a, sgn, T, cut, dist: cl + tl, score: cut - 0.12 * (cl + tl) + Math.random() * 0.15 });
    }));
    return out.sort((u, v) => v.score - u.score)[0] || null;
  }
  const standOK = (P, d) => [0, 0.45, 1.4].every((g) => { const s = standPos({ d, P }, g), rx = s.x - TBL.x, rz = s.z - TBL.z; return !(Math.abs(rx) < 3.7 && Math.abs(rz) < 2.2) && s.z < ROOM.z1 - 0.8 && s.z > ROOM.z0 + 0.8; });   // di semua fase sodok (g=0 paling dekat)   // berdiri di luar meja
  function directShot(P, targets, maxA) {                                                        // tembakan langsung ke bola legal (tanpa target lubang), jalur bersih & posisi berdiri di luar meja
    const R = KO.Billiards.R, cs = [];
    [P.z >= 0 ? -1 : 1, P.z >= 0 ? 1 : -1].forEach((sg, si) => targets.forEach((t) => {
      const vz = (t.z - P.z) * sg, a = Math.atan2(t.x - P.x, vz); if (vz <= 0.25 || Math.abs(a) > maxA) return;
      const d = { x: Math.sin(a), z: sg * Math.cos(a) }; if (!standOK(P, d)) return;
      const dx = t.x - P.x, dz = t.z - P.z, L2 = dx * dx + dz * dz;
      const blk = sim.balls.some((o) => { if (o.state !== 'on' || !o.id || o.id === t.id) return false; const u = clamp(((o.x - P.x) * dx + (o.z - P.z) * dz) / L2, 0, 1); return Math.hypot(o.x - (P.x + u * dx), o.z - (P.z + u * dz)) < 2 * R * 0.97; });
      if (!blk) cs.push({ a, sg, pen: si, rnd: Math.random() });
    }));
    return cs.sort((u, v) => u.pen - v.pen || u.rnd - v.rnd)[0] || null;
  }
  function planShot(idx) {
    if (atBreak()) { const a = rand(-0.03, 0.03); return { P: { x: sim.cue().x, z: sim.cue().z }, d: { x: Math.cos(a), z: Math.sin(a) }, speed: rand(7.5, 9), brk: true, idx }; }   // break: dari tanda X lurus ke arah susunan bola
    const targets = legalBalls(idx), onEight = targets.length && targets.every((t) => t.id === 8);
    if (game.inHand) {                                                                           // ball-in-hand: coba beberapa titik, ambil yang punya tembakan masuk terbaik
      let best = null;
      let safe = null;
      for (let k = 0; k < 40; k++) {
        const p = sim.freeSpot(-2.6, 2.4), r = bestPocketShot(p, targets, 0.5);
        if (r && (!best || r.score > best.r.score)) best = { p, r };
        if (!safe && !r && directShot(p, targets, 0.5)) safe = p;
      }
      const p = best ? best.p : safe || sim.freeSpot(-2.6, 0.4); sim.placeCue(p.x, p.z); game.inHand = false;
    }
    const cb = sim.cue(), P = { x: cb.x, z: cb.z };
    let sgn = P.z >= 0 ? -1 : 1, r = bestPocketShot(P, targets, 0.5), a, speed;
    let tag = 'P';
    if (r) {
      sgn = r.sgn;
      a = r.a + (Math.random() < 0.18 ? rand(-0.07, 0.07) : rand(-0.012, 0.012));              // sesekali meleset tipis
      speed = clamp(3.6 + r.dist * 0.95, 4.2, 8.2);
    } else {                                                                                     // tak ada tembakan lurus: dorong bola legal terdekat (safety)
      const c = directShot(P, targets, 1.3);
      if (c) { a = c.a; sgn = c.sg; tag = 'S'; }
      else {                                                                                       // acak, tapi posisi berdiri harus valid (di luar meja & di dalam ruangan)
        tag = 'R'; a = 0;
        for (let k = 0; k < 40; k++) { const a1 = rand(-0.6, 0.6), sg1 = k % 2 ? 1 : -1; if (standOK(P, { x: Math.sin(a1), z: sg1 * Math.cos(a1) })) { a = a1; sgn = sg1; break; } }
      }
      speed = rand(3.4, 5.5);
    }
    return { P, d: { x: Math.sin(a), z: sgn * Math.cos(a) }, speed, idx, onEight, tag };
  }
  const SHORT = { solid: 'SOLID', stripe: 'STRIPE' };
  function remaining(kind) { return sim.balls.filter((b) => b.kind === kind && b.state !== 'gone').length; }
  function resolveShot(c, idx, other, t) {                                                       // aturan 8-ball setelah semua bola berhenti
    const sh = c.bil.shot, mine = game.open ? null : game.groups[idx];
    const res = KO.Billiards.resolve({ groups: game.groups, open: game.open }, { idx, brk: !!sh.brk, first: sim.firstContact(), pocketed: game.pocketed.slice(), scratch: game.scratch, onEight: !!sh.onEight });
    const nm = c.emp.name;
    game.inHand = false; game.msg = '';
    if (res.assign) { game.groups = res.assign; game.open = false; game.msg = nm + ' = ' + SHORT[res.assign[idx]]; }
    if (res.rerack) { sim.rack(); game.needRack = false; game.turn = idx; game.msg = res.reason; c.cheerUntil = 0; return { cont: true, wait: 2.2 }; }
    if (res.winner !== null) {
      const wid = res.winner === idx ? c.id : occ.billiard[res.winner], wc = wid && chars[wid], wn = wc ? wc.emp.name : (res.winner === idx ? nm : 'Lawan');
      game.score[res.winner]++; game.over = { t: t + 4.6, w: res.winner }; game.msg = wn + ' MENANG — ' + res.reason;
      if (wc) wc.cheerUntil = t + 4.4;
      return { cont: false, wait: 0 };
    }
    if (res.foul) { game.msg = 'FOUL: ' + res.reason; game.inHand = true; }
    else if (!res.assign && res.cont) game.msg = '';
    if (other) game.turn = res.next === idx ? idx : 1 - idx;
    else if (res.foul) game.inHand = true;
    const cont = !res.foul && res.cont;
    if (cont) c.cheerUntil = t + 1.4;
    return { cont, wait: res.foul ? 1.2 : (cont ? 1.6 : 0) };
  }
  function applyStroke(c, b, g, dt) {
    const sh = b.shot, p = standPos(sh, g), phi = Math.atan2(sh.d.x, sh.d.z);
    c.x = p.x; c.z = p.z; c.rot += (nearestAngle(c.rot, phi) - c.rot) * Math.min(1, dt * 12); c.rotT = phi;
    cueG.visible = true; cueG.rotation.y = phi;
    cueG.position.set(TBL.x + sh.P.x - sh.d.x * (KO.Billiards.R + g), CUE_Y, TBL.z + sh.P.z - sh.d.z * (KO.Billiards.R + g));
  }
  function homeOf(idx) { return idx === 0 ? { x: TBL.x - 4.9, z: TBL.z, rot: Math.PI / 2 } : { x: TBL.x + 4.9, z: TBL.z - 0.9, rot: -Math.PI / 2 }; }
  /* biliar 2 pemain: bergiliran. Pemain yang menunggu berdiri di ujung mejanya; kena giliran lagi bila bola masuk, ganti giliran bila meleset/foul.
     game.shooter = kunci: hanya satu orang yang membidik/menembak pada satu waktu. Bila lawan pergi, yang tersisa bermain sendiri. */
  function billiardUpdate(c, dt, t) {
    const b = c.bil; if (!b) return;
    const idx = c.res && c.res.type === 'billiard' ? c.res.idx : 0, other = occ.billiard[1 - idx];
    switch (b.phase) {
      case 'plan': {
        if (c.path.length) return;
        if (game.over && t < game.over.t) { const h = homeOf(idx); if (Math.hypot(c.x - h.x, c.z - h.z) > 0.35) c.path = ring.path({ x: c.x, z: c.z }, h); else c.rotT = h.rot; return; }   // game selesai: kembali ke ujung meja, rayakan
        if (game.over || (game.needRack && !game.shooter && sim.settled())) {                // rak baru: pemain 1 break lebih dulu, grup direset
          if (!game.shooter && sim.settled()) { sim.rack(); game.over = null; game.needRack = false; game.groups = [null, null]; game.open = true; game.inHand = false; game.msg = ''; game.turn = 0; }
          else return;
        }
        if (other && occ.billiard[0] && atBreak() && !game.shooter) game.turn = 0;      // rak baru: pemain 1 (yang berdiri di tanda X) yang break lebih dulu
        const myTurn = !other || game.turn === idx;
        if (!myTurn || (game.shooter && game.shooter !== c.id)) {            // belum giliranku: kembali ke ujung meja & menonton
          const h = homeOf(idx);
          if (Math.hypot(c.x - h.x, c.z - h.z) > 0.35) c.path = ring.path({ x: c.x, z: c.z }, h); else c.rotT = h.rot;
          return;
        }
        if (t < b.t || !sim.settled() || sim.cue().state !== 'on') return;
        game.shooter = c.id;
        b.shot = planShot(idx); c.rotT = Math.atan2(b.shot.d.x, b.shot.d.z);
        c.path = ring.path({ x: c.x, z: c.z }, standPos(b.shot, 0.45)); b.phase = 'walk'; return;
      }
      case 'walk': if (!c.path.length) { b.phase = 'aim'; b.t0 = t; b.dur = rand(1.3, 2.3); } return;
      case 'aim': applyStroke(c, b, 0.45 + Math.sin((t - b.t0) * 3) * 0.03, dt); if (t - b.t0 > b.dur) { b.phase = 'pull'; b.t0 = t; } return;
      case 'pull': applyStroke(c, b, lerp(0.45, 1.15, ease((t - b.t0) / 0.55)), dt); if (t - b.t0 > 0.7) { b.phase = 'stroke'; b.t0 = t; } return;
      case 'stroke': {
        const k = clamp((t - b.t0) / 0.12, 0, 1); applyStroke(c, b, lerp(1.15, 0, k * k), dt);
        if (k >= 1) { game.pocketed = []; game.scratch = false; game.msg = ''; sim.shoot(b.shot.d.x, b.shot.d.z, b.shot.speed); b.phase = 'follow'; b.t0 = t; }
        return;
      }
      case 'follow': applyStroke(c, b, lerp(0, 0.3, ease((t - b.t0) / 0.7)), dt); if (t - b.t0 > 0.9) { b.phase = 'wait'; b.t0 = t; cueG.visible = false; } return;
      case 'wait':
        if (sim.settled() || t - b.t0 > 14) {
          const r = resolveShot(c, idx, other, t);                                           // aturan 8-ball: masuk legal → lanjut; meleset/foul → lawan (ball-in-hand bila foul)
          game.shooter = null;
          b.phase = 'plan'; b.t = t + rand(0.8, 1.8) + r.wait;
        }
    }
  }
  function updateScoreboard() {
    if (!board) return;
    const a = occ.billiard[0] && chars[occ.billiard[0]], d = occ.billiard[1] && chars[occ.billiard[1]], on = !!(a && d);
    board.sp.visible = on; if (!on) return;
    const rem = ['solid', 'stripe'].map(remaining), key = a.id + d.id + game.score.join(',') + game.turn + game.groups.join('') + rem.join('') + game.msg + game.inHand;
    if (key === board.key) return; board.key = key;
    const x = board.cv.getContext('2d'), w = board.cv.width, h = board.cv.height;
    x.clearRect(0, 0, w, h);
    x.shadowColor = 'rgba(0,0,0,.28)'; x.shadowBlur = 10; x.shadowOffsetY = 3;
    x.fillStyle = 'rgba(255,255,255,.97)'; rr(x, 14, 14, w - 28, h - 34, 40); x.fill(); x.shadowColor = 'transparent';
    x.font = '600 38px Fredoka, "Comic Sans MS", system-ui'; x.textBaseline = 'middle';
    [[a, 0], [d, 1]].forEach(([c, i]) => {
      x.fillStyle = c.emp.color; x.beginPath(); x.arc(i ? w - 50 : 50, 52, game.turn === i ? 20 : 14, 0, 7); x.fill();
      x.fillStyle = '#1d2433'; x.textAlign = i ? 'right' : 'left'; x.fillText(c.emp.name, i ? w - 82 : 82, 54);
      const g = game.groups[i];                                                                  // grup + sisa bola
      x.font = '600 28px Fredoka, system-ui'; x.fillStyle = '#4a5468';
      x.fillText(g ? SHORT[g] + ' · sisa ' + remaining(g) : 'OPEN', i ? w - 50 + 20 : 50 - 20 + 0, 98);
      x.font = '600 38px Fredoka, "Comic Sans MS", system-ui';
    });
    x.font = '700 54px Fredoka, system-ui'; x.textAlign = 'center'; x.fillStyle = '#1d2433'; x.fillText(game.score[0] + ' : ' + game.score[1], w / 2, 54);
    if (game.msg || game.inHand) {
      x.font = '600 27px Fredoka, system-ui'; x.fillStyle = /FOUL/.test(game.msg) ? '#d62839' : /MENANG/.test(game.msg) ? '#1f8f5a' : '#1d2433';
      x.textAlign = 'center'; x.fillText(game.msg, w / 2, 132, w - 70);
    }
    board.tex.needsUpdate = true;
  }
  function syncBalls() {
    sim.balls.forEach((b, i) => {
      const m = ballMeshes[i]; m.visible = b.state !== 'gone';
      m.position.set(TBL.x + b.x, CLOTH_Y + KO.Billiards.R - (b.state === 'sinking' ? b.sink * 0.3 : 0), TBL.z + b.z);
      m.scale.setScalar(b.state === 'sinking' ? 1 - b.sink * 0.5 : 1);
    });
  }

  /* ====== antar-karakter tidak saling tembus: yang berjalan menyingkir dari yang lain (jalur kanan saat berpapasan) ====== */
  const AVOID_R = 1.4;                              // jarak minimum antar-pusat badan (badan 1.2 lebar + sedikit ruang)
  const KEEP = [[0.9, 15.5, 2.3, 7.3], [-7.4, -0.2, -5.3, -2.7], [5.3, 11.1, -12, -10], [3.7, 5.3, -12, -10.3], [-14.5, -7.5, 5.4, 9.6]];   // meja kerja (cluster), meja Founder, pantry, dispenser, meja biliar
  function pushOutOfFurniture(c) {
    for (const r of KEEP) {
      if (c.x > r[0] && c.x < r[1] && c.z > r[2] && c.z < r[3]) {
        const d = [c.x - r[0], r[1] - c.x, c.z - r[2], r[3] - c.z], m = Math.min(d[0], d[1], d[2], d[3]);
        if (m === d[0]) c.x = r[0] - 0.02; else if (m === d[1]) c.x = r[1] + 0.02; else if (m === d[2]) c.z = r[2] - 0.02; else c.z = r[3] + 0.02;
      }
    }
  }
  /* batas jalan: kantor utama + Gaming Room (hanya lewat bukaan pintu) */
  function clampWorld(x, z) {
    const inGX = x > GM.x0 + 0.9 && x < GM.x1 - 0.9, door = x > GM_DOOR.x0 + 0.3 && x < GM_DOOR.x1 - 0.3;
    if (inGX && (z > ROOM.z1 + 0.6 || (z > ROOM.z1 - 0.9 && door))) return { x: clamp(x, GM.x0 + 0.9, GM.x1 - 0.9), z: clamp(z, ROOM.z0 + 0.9, GM.z1 - 0.9) };
    return { x: clamp(x, ROOM.x0 + 0.9, ROOM.x1 - 0.9), z: clamp(z, ROOM.z0 + 0.9, ROOM.z1 - 0.9) };
  }
  function avoidOthers(c, dt, step, hx, hz, x0, z0) {
    if (c.ghost > 0) { c.ghost -= dt; return; }     // jaring pengaman: bila buntu, sebentar boleh lewat agar tidak macet permanen
    let px = 0, pz = 0, hit = false;
    for (const e of KO.TEAM) {
      const o = chars[e.id]; if (o === c) continue;
      const ox = c.x - o.x, oz = c.z - o.z, d = Math.hypot(ox, oz); if (d >= AVOID_R) continue;
      hit = true;
      const ov = AVOID_R - d, ux = d > 1e-4 ? ox / d : -hx, uz = d > 1e-4 ? oz / d : -hz, share = o.path.length ? 0.5 : 1;   // lawan diam: aku yang menyingkir penuh
      px += ux * ov * share; pz += uz * ov * share;
      if (-(ux * hx + uz * hz) > 0.3) { px += hz * ov * 1.2 * share; pz += -hx * ov * 1.2 * share; }                          // lawan di depan: geser ke sisi kanan arah jalan
    }
    if (hit) {
      const k = Math.min(1, dt * 20); let nx = c.x + px * k, nz = c.z + pz * k;
      const q = clampWorld(nx, nz); c.x = q.x; c.z = q.z;
      pushOutOfFurniture(c);
      if (c.z < -3.4 && Math.abs(c.x - GLASS_X1) < 0.5) c.x = c.x >= GLASS_X1 ? GLASS_X1 + 0.5 : GLASS_X1 - 0.5;           // jangan terdorong menembus sekat kaca
      if (c.z < -2.4 && Math.abs(c.x - GLASS_X2) < 0.5) c.x = c.x >= GLASS_X2 ? GLASS_X2 + 0.5 : GLASS_X2 - 0.5;
      const prog = (c.x - x0) * hx + (c.z - z0) * hz;
      c.stuck = prog < 0.25 * step ? (c.stuck || 0) + dt : Math.max(0, (c.stuck || 0) - dt);
      if (c.stuck > 2.5) { c.ghost = 1.6; c.stuck = 0; }
    } else c.stuck = Math.max(0, (c.stuck || 0) - dt);
  }

  function updateChar(c, dt, t) {
    /* Furnitur dihindari lewat jalur nav.js + slot kapasitas; antar-karakter dihindari lewat avoidOthers() (tidak saling tembus). */
    if (c.roam) roamTick(c, t);
    if (!c.path.length) decide(c, t);
    if (c.loc.kind === 'slot' && c.loc.type === 'billiard') billiardUpdate(c, dt, t);

    // gerak sepanjang jalur
    let moving = false;
    if (c.path.length) {
      const p = c.path[0], dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz), step = 3.4 * dt;
      moving = true;
      const x0 = c.x, z0 = c.z;
      if (d <= step) { c.x = p.x; c.z = p.z; c.path.shift(); } else { c.x += dx / d * step; c.z += dz / d * step; }
      if (d > 0.01) avoidOthers(c, dt, step, dx / d, dz / d, x0, z0);
      if (d > 0.01) { const ang = nearestAngle(c.rot, Math.atan2(dx, dz)); c.rot += (ang - c.rot) * Math.min(1, dt * 10); }
      if (!c.path.length && c.dest) { moving = false; arrive(c, t); }
    }
    const inStroke = c.bil && (c.bil.phase === 'aim' || c.bil.phase === 'pull' || c.bil.phase === 'stroke' || c.bil.phase === 'follow');
    if (!moving && !inStroke) c.rot += (nearestAngle(c.rot, c.rotT) - c.rot) * Math.min(1, dt * 8);
    if (c.loc.kind === 'slot' && c.loc.type === 'billiard' && !moving) setPose(c, inStroke ? 'billiard' : 'stand');

    const k = Math.min(1, dt * 9);
    for (const key of ['legL', 'legR', 'armLx', 'armRx', 'lean']) c.cur[key] += (c.tgt[key] - c.cur[key]) * k;

    let legLx = c.cur.legL, legRx = c.cur.legR, aL = c.cur.armLx, aR = c.cur.armRx, headY = 0, headX = 0, bob = 0, lean = c.cur.lean;
    const ph = t + c.phase, kind = c.loc.kind;
    let sleeping = false, cheering = t < c.cheerUntil, padHold = false;
    if (moving) {
      const sw = Math.sin(t * 9 + c.phase);
      legLx = sw * 0.8; legRx = -sw * 0.8; aL = -sw * 0.7; aR = sw * 0.7; bob = Math.abs(sw) * 0.08;
    } else if (kind === 'desk') {
      if (c.mode === 'closed' && !c.busy) { sleeping = true; aL = -0.9; aR = -0.9; headX = 0.55 + Math.sin(ph * 1.2) * 0.03; bob = Math.sin(ph * 1.2) * 0.015; }
      else {
        if (t > c.lookNext) { const o = [-0.5, -0.25, 0, 0, 0.25, 0.5]; c.lookT = o[Math.floor(Math.random() * o.length)]; c.lookNext = t + rand(1.5, 4.5); }   // sesekali menoleh antar-monitor
        c.lookY += (c.lookT - c.lookY) * Math.min(1, dt * 3);
        const talk = c.talkTo && chars[c.talkTo];
        if (talk) { headY = yawTo(c, talk.x, talk.z); headX = 0.05 + Math.sin(ph * 2) * 0.05; aL = -1.0; aR = -1.0; }   // berhenti mengetik, menoleh ke rekan
        else {
          const sp = c.busy ? 24 : c.replying ? 18 : 13;
          const burst = c.busy ? 1 : (0.55 + 0.45 * Math.sin(ph * 0.7) > 0.4 ? 1 : 0.25);
          aL += Math.sin(ph * sp) * 0.07 * burst; aR += Math.sin(ph * sp + 2.1) * 0.07 * burst;
          headY = c.lookY; headX = c.busy ? 0.12 : 0.04 * Math.sin(ph * 1.7);
          bob = Math.sin(ph * sp * 0.5) * 0.012 * burst;
        }
      }
    } else if (kind === 'visit') {
      aR = -0.4 + Math.sin(ph * 3.1) * 0.3; aL = -0.15 + Math.sin(ph * 2.3 + 1) * 0.15; headX = 0.1 + Math.sin(ph * 2) * 0.08; headY = Math.sin(ph * 0.8) * 0.12;
    } else if (kind === 'slot') {
      const ty = c.loc.type;
      if (ty === 'board') { headX = 0.05; headY = Math.sin(ph * 0.5) * 0.25; aR = -0.35 + Math.sin(ph * 0.9) * 0.1; }
      else if (ty === 'coffee' || ty === 'water') { const cyc = ph % 5, sip = cyc > 3 && cyc < 4.4; aR = sip ? -2.0 : -1.05; headX = sip ? -0.15 : 0; headY = Math.sin(ph * 0.5) * 0.3; }
      else if (ty === 'sofa') { headX = 0.25; headY = Math.sin(ph * 0.6) * 0.15; bob = Math.max(0, Math.sin(ph * 1.3)) * 0.02; aR = -0.9 + Math.sin(ph * 6) * 0.03; }
      else if (ty === 'gaming') { padHold = true; headX = 0.08 + Math.sin(ph * 0.7) * 0.03; headY = Math.sin(ph * 0.4) * 0.06; lean = c.cur.lean + Math.max(0, Math.sin(ph * 0.8)) * 0.07; bob = Math.max(0, Math.sin(ph * 1.7)) * 0.015; aL += Math.sin(ph * 11) * 0.03; aR += Math.sin(ph * 9 + 1) * 0.03; }
      else if (ty === 'billiard') {
        if (inStroke) headX = 0.25; else { const cb = sim.cue(); headY = yawTo(c, TBL.x + cb.x, TBL.z + cb.z); headX = 0.1; }
      }
    }
    /* disapa: karakter yang diklik berhenti mengetik, menoleh ke kamera, tersenyum, dan melambaikan tangan (Paul kidal → tangan kiri) */
    c.greet += ((selectedId === c.id && !moving && !inStroke ? 1 : 0) - c.greet) * Math.min(1, dt * 7);
    if (c.greet < 0.002) c.greet = 0;
    let armLz = 0, armRz = 0;
    if (padHold) { armLz = 0.45; armRz = -0.45; }                                  // tangan merapat ke controller
    if (c.greet > 0) {
      const g = c.greet, left = c.id === 'paul', wave = Math.sin(t * 7) * 0.25 * g;
      headY = lerp(headY, yawTo(c, camera.position.x, camera.position.z), g); headX = lerp(headX, 0.05, g); bob = lerp(bob, 0, g); lean = lerp(lean, 0, g);
      // Karakter menghadap +z, jadi lengan di sisi +x (armR) = tangan KIRI karakter, dan armL (−x) = tangan KANAN karakter.
      if (left) { aR = lerp(aR, -2.5, g); armRz = wave; aL = lerp(aL, c.cur.armLx, g); }          // Paul kidal: melambai dengan tangan kiri (armR)
      else { aL = lerp(aL, -2.5, g); armLz = -wave; aR = lerp(aR, c.cur.armRx, g); }                // lainnya: tangan kanan (armL)
    }
    if (cheering && c.greet < 0.5) { aL = -2.7 + Math.sin(ph * 12) * 0.2; aR = -2.7 - Math.sin(ph * 12) * 0.2; bob = Math.abs(Math.sin(ph * 9)) * 0.25; lean = 0; }
    c.root.position.set(c.x, PELVIS_Y, c.z); c.root.rotation.y = c.rot;
    c.body.position.y = bob; c.body.rotation.x = lean;
    c.legL.rotation.x = legLx; c.legR.rotation.x = legRx; c.armL.rotation.x = aL; c.armR.rotation.x = aR; c.armL.rotation.z = armLz; c.armR.rotation.z = armRz;
    c.head.rotation.y = headY; c.head.rotation.x = headX;

    // ekspresi + label
    const aiming = inStroke, social = kind === 'slot' && (c.loc.type === 'coffee' || c.loc.type === 'sofa' || c.loc.type === 'water' || c.loc.type === 'gaming');
    setMood(c, c.greet > 0.5 ? 'grin' : (sleeping || c.busy || c.replying || aiming ? 'focus' : (cheering || social ? 'grin' : 'smile')));
    drawTag(c);
    c.tag.visible = true;

    c.ring.visible = selectedId === c.id;
    if (c.ring.visible) { c.ring.position.set(c.x, 0.06, c.z); const s = 1 + Math.sin(t * 4) * 0.06; c.ring.scale.set(s, s, s); }
  }

  /* ====== monitor ====== */
  function updateMonitors(t) {
    monitors.forEach((m) => {
      const c = m.owner ? chars[m.owner] : null;
      let state = 'off';                                   // jam istirahat / tutup / kursi kosong → hitam polos
      if (c && (c.busy || c.mode === 'work')) state = (c.loc.kind === 'desk' && !c.path.length) ? 'live' : 'dim';
      const fast = c && c.busy;
      if (state !== m.state) {
        m.state = state; m.mat.color.setScalar(state === 'dim' ? 0.45 : 1);
        drawMonitor(m, state === 'off' ? 'off' : 'live', t); m.last = state === 'dim' ? Infinity : 0;
      }
      if (state === 'live') {
        const interval = fast ? 0.05 : 0.11;
        if (t - m.last > interval) {
          m.last = t; m.scroll = (m.scroll || 0) + (fast ? 0.35 : 0.2);
          while (m.scroll >= 1) { m.scroll -= 1; m.lines.shift(); m.lines.push(genLine()); }
          m.mat.color.setScalar(fast ? 1.15 : 1);
          drawMonitor(m, 'live', t);
        }
      }
    });
  }


  /* ====== cahaya sesuai jam ====== */
  const KEYS = [
    // jam, langit, hemi langit, hemi tanah, hemi int, matahari, int matahari
    [0,    '#0b1030', '#3a4a8a', '#1a2038', 0.36, '#8fa8ff', 0.12],
    [5,    '#252a4e', '#4e587f', '#2a2c48', 0.42, '#d9967a', 0.22],
    [6.5,  '#b98062', '#d9b79c', '#7d6a58', 0.7,  '#e6a06a', 0.6],
    [9,    '#7b9db3', '#e8e2d8', '#8f7e68', 0.78, '#f2e2c4', 0.78],
    [12,   '#86a8bd', '#ece6dc', '#948268', 0.82, '#f6ecd8', 0.82],
    [16,   '#7799b0', '#eadfcc', '#8c7a60', 0.78, '#f0d8b0', 0.78],
    [18,   '#b57a56', '#d9ad88', '#765f4c', 0.7,  '#e58f50', 0.62],
    [19.5, '#34304f', '#5b5784', '#2a2c48', 0.42, '#8f7fb8', 0.2],
    [21,   '#0b1030', '#3a4a8a', '#1a2038', 0.36, '#8fa8ff', 0.12],
    [24,   '#0b1030', '#3a4a8a', '#1a2038', 0.36, '#8fa8ff', 0.12]
  ];
  let tmpA = null, tmpB = null;
  function lerpColor(out, a, b, t) {
    tmpA = tmpA || new T.Color(); tmpB = tmpB || new T.Color();
    tmpA.set(a); tmpB.set(b); out.copy(tmpA).lerp(tmpB, t);
  }

  S.setTime = function (minutes) {
    if (!scene) return;
    const h = minutes / 60; simHour = h;
    let i = 0; while (i < KEYS.length - 2 && h >= KEYS[i + 1][0]) i++;
    const a = KEYS[i], b = KEYS[i + 1], f = Math.max(0, Math.min(1, (h - a[0]) / (b[0] - a[0])));
    const sky = new T.Color(); lerpColor(sky, a[1], b[1], f);
    scene.background.copy(sky); scene.fog.color.copy(sky);
    glassMats.forEach((g) => g.color.copy(sky).multiplyScalar(1.05));
    const hs = new T.Color(), hg = new T.Color(), sc = new T.Color();
    lerpColor(hs, a[2], b[2], f); lerpColor(hg, a[3], b[3], f); lerpColor(sc, a[5], b[5], f);
    hemi.color.copy(hs); hemi.groundColor.copy(hg); hemi.intensity = lerp(a[4], b[4], f);
    sunLight.color.copy(sc); sunLight.intensity = lerp(a[6], b[6], f);
    const ang = Math.max(0, Math.min(1, (h - 5.5) / 13.5)) * Math.PI;
    sunLight.position.set(Math.cos(ang) * 22 * -1 + 6, Math.max(7, Math.sin(ang) * 28), 14);
    const night = clamp(h < 5.5 || h > 19.5 ? 1 : (h < 7 ? (7 - h) / 1.5 : (h > 18 ? (h - 18) / 1.5 : 0)), 0, 1);
    lamps.forEach((l) => { l.light.intensity = night * l.k; });             // lampu ruangan menyala saat gelap
    if (glow) glow.material.opacity = 0.32 + night * 0.5;                    // backlight logo lebih terasa saat malam
  };

  /* dinding yang membelakangi kamera disembunyikan bersama semua yang menempel (jendela, logo, papan, rak) */
  const _v = typeof T !== 'undefined' ? new T.Vector3() : null;
  function updateWalls() {
    for (const k in walls) { const g = walls[k]; _v.copy(camera.position).sub(g.position); g.visible = g.userData.n.dot(_v) > 0; }
  }

  /* ====== kamera ====== */
  function applyCamera() {
    const k = 0.12;
    view.yaw += (goal.yaw - view.yaw) * k; view.pitch += (goal.pitch - view.pitch) * k; view.dist += (goal.dist - view.dist) * k;
    if (followId && chars[followId]) { const c = chars[followId]; goal.tx = c.x; goal.tz = c.z; goal.ty = 2.0; }
    view.tx += (goal.tx - view.tx) * k; view.ty += (goal.ty - view.ty) * k; view.tz += (goal.tz - view.tz) * k;
    const cp = Math.cos(view.pitch);
    camera.position.set(view.tx + view.dist * Math.sin(view.yaw) * cp, view.ty + view.dist * Math.sin(view.pitch), view.tz + view.dist * Math.cos(view.yaw) * cp);
    camera.lookAt(view.tx, view.ty, view.tz);
  }
  function defaultGoal() { return { yaw: 0.62, pitch: 0.6, dist: portrait ? 66 : 52, tx: 0, ty: 2, tz: CZ }; }

  S.overview = function () { followId = null; S.select(null); manual = false; Object.assign(goal, defaultGoal(), { yaw: nearestAngle(view.yaw, 0.62) }); };
  S.focus = function (id) {
    const c = chars[id]; if (!c) return S.overview();
    followId = id; S.select(id);
    goal.dist = portrait ? 17 : 14; goal.pitch = 0.5;
    goal.yaw = nearestAngle(view.yaw, c.rotT + 0.6);
  };
  S.setPanelShift = function (x, y) { panelShift = { x, y }; resize(); };

  function resize() {
    if (!renderer) return;
    const w = window.innerWidth, h = window.innerHeight;
    portrait = w / h < 1;
    renderer.setSize(w, h, false); canvasEl.style.width = w + 'px'; canvasEl.style.height = h + 'px';
    camera.aspect = w / h; camera.fov = portrait ? 58 : 42;
    if (panelShift.x || panelShift.y) camera.setViewOffset(w, h, panelShift.x * w, panelShift.y * h, w, h); else camera.clearViewOffset();
    camera.updateProjectionMatrix();
    if (!followId && !manual) Object.assign(goal, defaultGoal(), { yaw: goal.yaw });
  }


  /* ====== input ====== */
  function bindInput() {
    const ptrs = new Map(); let down = null, lastMid = null, lastDist = 0;
    canvasEl.addEventListener('pointerdown', (e) => {
      canvasEl.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (ptrs.size === 1) down = { x: e.clientX, y: e.clientY, t: performance.now(), moved: 0, btn: e.button, shift: e.shiftKey };
      else { down = null; const [a, b] = [...ptrs.values()]; lastMid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; lastDist = Math.hypot(a.x - b.x, a.y - b.y); }
    });
    canvasEl.addEventListener('pointermove', (e) => {
      const p = ptrs.get(e.pointerId); if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
      if (ptrs.size === 1 && down) {
        down.moved += Math.abs(dx) + Math.abs(dy);
        if (down.btn === 2 || down.shift) pan(dx, dy);
        else { manual = true; goal.yaw -= dx * 0.006; goal.pitch = Math.max(0.12, Math.min(1.35, goal.pitch + dy * 0.005)); }
      } else if (ptrs.size === 2) {
        const [a, b] = [...ptrs.values()]; const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, d = Math.hypot(a.x - b.x, a.y - b.y);
        manual = true;
        if (lastDist) goal.dist = Math.max(6, Math.min(80, goal.dist * (lastDist / d)));
        if (lastMid && !followId) pan(mid.x - lastMid.x, mid.y - lastMid.y);
        lastMid = mid; lastDist = d;
      }
    });
    const up = (e) => {
      ptrs.delete(e.pointerId);
      if (down && ptrs.size === 0 && down.moved < 8 && performance.now() - down.t < 500) pick(e.clientX, e.clientY);
      if (ptrs.size < 2) { lastMid = null; lastDist = 0; }
      if (ptrs.size === 0) down = null;
    };
    canvasEl.addEventListener('pointerup', up); canvasEl.addEventListener('pointercancel', up);
    canvasEl.addEventListener('wheel', (e) => { e.preventDefault(); goal.dist = Math.max(6, Math.min(80, goal.dist * (1 + Math.sign(e.deltaY) * 0.1))); }, { passive: false });
    canvasEl.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  function pan(dx, dy) {
    if (followId) { followId = null; KO.bus.emit('camfree'); }
    manual = true;
    const k = goal.dist * 0.0018, cy = Math.cos(view.yaw), sy = Math.sin(view.yaw);
    goal.tx = Math.max(-22, Math.min(22, goal.tx - cy * dx * k - sy * dy * k));
    goal.tz = Math.max(-13, Math.min(14, goal.tz + sy * dx * k - cy * dy * k));
  }
  const ndc = { x: 0, y: 0 };
  function pick(cx, cy) {
    const r = canvasEl.getBoundingClientRect();
    ndc.x = ((cx - r.left) / r.width) * 2 - 1; ndc.y = -((cy - r.top) / r.height) * 2 + 1;
    ray.setFromCamera(ndc, camera);
    const hits = ray.intersectObjects(pickables, false);
    for (const h of hits) { const id = h.object.userData.emp; if (id && chars[id]) { if (onPick) onPick(id); return; } }
    if (onPick) onPick(null);                 // area kosong: label & sorotan hilang
  }


  /* ====== loop ====== */
  function frame(ts) {
    if (!running) return;
    const t = ts / 1000, dt = Math.min(0.05, t - lastT || 0.016); lastT = t;
    scheduleRoams(t);
    KO.TEAM.forEach((e) => updateChar(chars[e.id], dt, t));
    sim.step(dt); syncBalls(); updateScoreboard();
    updateMonitors(t); updateSteam(t, dt); updateGaming(t, dt);
    applyCamera(); updateWalls();
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }

  /* ====== API publik ====== */
  S.init = function (canvas, opts) {
    canvasEl = canvas; onPick = opts && opts.onPick;
    if (!T) throw new Error('Three.js tidak termuat (perlu internet untuk pemuatan pertama).');
    try {
      renderer = new T.WebGLRenderer({ canvas, antialias: true });
    } catch (err) { throw new Error('WebGL tidak tersedia di perangkat/browser ini.'); }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFSoftShadowMap;
    scene = new T.Scene(); scene.background = new T.Color(0x7b9db3); scene.fog = new T.Fog(0x7b9db3, 80, 160);
    camera = new T.PerspectiveCamera(42, 1, 0.1, 300); ray = new T.Raycaster();
    hemi = new T.HemisphereLight(0xece6dc, 0x948268, 0.8); scene.add(hemi);
    sunLight = new T.DirectionalLight(0xf6ecd8, 0.8); sunLight.position.set(-10, 24, 14); sunLight.castShadow = true;
    const sh = sunLight.shadow; sh.mapSize.set(window.innerWidth < 800 ? 1024 : 2048, window.innerWidth < 800 ? 1024 : 2048);
    sh.camera.left = -34; sh.camera.right = 34; sh.camera.top = 30; sh.camera.bottom = -30; sh.camera.near = 1; sh.camera.far = 80; sh.bias = -0.0006;
    scene.add(sunLight);
    buildRoom(); buildProps(); buildDesks(); buildNav();
    KO.TEAM.forEach(makeChar);
    bindInput();
    resize(); Object.assign(view, defaultGoal()); Object.assign(goal, view);
    window.addEventListener('resize', resize); window.addEventListener('orientationchange', () => setTimeout(resize, 200));
    S.setTime(10 * 60);
    running = true; requestAnimationFrame(frame);
  };

  /* status per karyawan dari luar: {mode, busy, replying} */
  S.setState = function (id, st) {
    const c = chars[id]; if (!c) return;
    c.mode = st.mode; c.busy = !!st.busy; c.replying = !!st.replying;
    if (st.mode === 'closed') c.meet = false;
    anyOpen = KO.TEAM.some((e) => chars[e.id] && chars[e.id].mode !== 'closed');
  };
  /* kirim agen ke ruang meeting (on=true) atau kembali ke meja (on=false). ids: array id atau 'all'. Mengembalikan id yang diproses. */
  S.meeting = function (ids, on) {
    const list = (ids === 'all' ? KO.TEAM.map((e) => e.id) : ids || []).filter((id) => chars[id]);
    list.forEach((id) => { chars[id].meet = on !== false; });
    return list;
  };
  /* ganti teks label nama di atas kepala (null = kembali ke nama). Dipakai Mili: "⚠️ Ada yg jatuh tempo" */
  S.setAlert = function (id, text) { const c = chars[id]; if (c) c.alert = text || ''; };
  S.select = function (id) { selectedId = id; };
  S.deselect = function () { followId = null; S.select(null); };
  S.faceDataURL = function (id, mood) { const e = KO.byId(id); return faceCanvas(e, mood || 'smile').toDataURL(); };
  S.ready = () => !!renderer;
  S.debug = () => ({ chars, sim, occ, TBL, game, ROAM, WATER, BOARD_Z, gm, GM, GM_DOOR });
})();

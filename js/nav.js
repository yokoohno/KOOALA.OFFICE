/* nav.js — graf jalur jalan kantor (koridor, lounge, pantry) + rute terpendek (Dijkstra) + jalur keliling meja biliar */
(function () {
  'use strict';
  const KO = (window.KO = window.KO || {});
  const N = (KO.nav = {});
  const nodes = {}, adj = {};

  N.addNode = function (id, x, z) { nodes[id] = { x, z }; adj[id] = adj[id] || []; };
  N.link = function (a, b) { adj[a].push(b); adj[b].push(a); };
  N.chain = function (ids) { for (let i = 0; i < ids.length - 1; i++) N.link(ids[i], ids[i + 1]); };
  N.pos = (id) => nodes[id];

  /* rute dari node a ke b: daftar titik (tanpa titik a, termasuk titik b) */
  N.route = function (a, b) {
    if (a === b) return [];
    const dist = {}, prev = {}, todo = new Set(Object.keys(nodes));
    Object.keys(nodes).forEach((k) => { dist[k] = Infinity; }); dist[a] = 0;
    while (todo.size) {
      let u = null; todo.forEach((k) => { if (u === null || dist[k] < dist[u]) u = k; });
      if (dist[u] === Infinity || u === b) break;
      todo.delete(u);
      adj[u].forEach((v) => {
        const d = dist[u] + Math.hypot(nodes[u].x - nodes[v].x, nodes[u].z - nodes[v].z);
        if (d < dist[v]) { dist[v] = d; prev[v] = u; }
      });
    }
    const out = []; let cur = b;
    while (cur && cur !== a) { out.unshift({ x: nodes[cur].x, z: nodes[cur].z }); cur = prev[cur]; }
    return cur === a ? out : [];
  };

  /* ---- jalur keliling persegi (meja biliar) ---- */
  N.makeRing = function (x0, z0, x1, z1) {
    const corners = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
    const lens = [x1 - x0, z1 - z0, x1 - x0, z1 - z0], P = lens.reduce((a, b) => a + b, 0);
    const starts = [0, lens[0], lens[0] + lens[1], lens[0] + lens[1] + lens[2]];
    function param(p) { // proyeksi titik ke sisi terdekat
      let best = null;
      for (let i = 0; i < 4; i++) {
        const a = corners[i], b = corners[(i + 1) % 4], dx = b[0] - a[0], dz = b[1] - a[1], L = lens[i];
        const t = Math.max(0, Math.min(1, ((p.x - a[0]) * dx + (p.z - a[1]) * dz) / (L * L)));
        const qx = a[0] + dx * t, qz = a[1] + dz * t, d = Math.hypot(p.x - qx, p.z - qz);
        if (!best || d < best.d) best = { d, s: starts[i] + t * L, x: qx, z: qz };
      }
      return best;
    }
    function walk(from, to) { // titik-titik sudut di antara dua parameter, arah terpendek
      let ds = ((to.s - from.s) % P + P) % P, dir = 1;
      if (ds > P / 2) { dir = -1; ds = P - ds; }
      const pts = [];
      for (let i = 0; i < 4; i++) {
        let off = ((starts[i] - from.s) % P + P) % P; if (dir < 0) off = (P - off) % P;
        if (off > 1e-6 && off < ds - 1e-6) pts.push({ off, x: corners[i][0], z: corners[i][1] });
      }
      pts.sort((a, b) => a.off - b.off);
      return pts.map((p) => ({ x: p.x, z: p.z }));
    }
    /* dari titik a ke titik b (b di luar/di atas jalur): ke jalur, keliling, lalu ke b */
    function path(a, b) {
      const pa = param(a), pb = param(b);
      const out = [{ x: pa.x, z: pa.z }].concat(walk(pa, pb));
      out.push({ x: pb.x, z: pb.z }, { x: b.x, z: b.z });
      return out;
    }
    return { path, param };
  };
})();

/* ui.js — HUD, roster, panel karyawan (Chat / Task / Hasil), group chat @mention, pengaturan API, toast, banner */
(function () {
  'use strict';
  const KO = (window.KO = window.KO || {});
  const U = (KO.ui = {});
  const $ = (s, r) => (r || document).querySelector(s);

  function h(tag, props) {
    const el = document.createElement(tag);
    if (props) for (const k in props) {
      const v = props[k];
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style') el.style.cssText = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else if (k === 'text') el.textContent = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (let i = 2; i < arguments.length; i++) {
      const kids = [].concat(arguments[i]);
      kids.forEach((c) => { if (c == null || c === false) return; el.append(c.nodeType ? c : document.createTextNode(String(c))); });
    }
    return el;
  }

  /* ====== state UI ====== */
  const ui = { type: null, id: null, tab: 'chat', kind: 'all', showAll: false, expanded: {}, confirmDel: null, prefill: null };
  const unread = { mili: 0, lennon: 0, ringo: 0, paul: 0, george: 0, bhola: 0, adit: 0, group: 0 };
  const faceCache = {};
  let refs = {};

  function face(id) {
    if (faceCache[id]) return faceCache[id];
    try { faceCache[id] = KO.scene.faceDataURL(id, 'smile'); } catch (e) { faceCache[id] = ''; }
    return faceCache[id];
  }
  function avatar(emp, size) {
    const s = size || 36;
    const img = face(emp.id);
    if (img) return h('img', { class: 'avatar', src: img, width: s, height: s, alt: emp.name, style: 'width:' + s + 'px;height:' + s + 'px;background:' + emp.color });
    return h('span', { class: 'avatar', style: 'width:' + s + 'px;height:' + s + 'px;background:' + emp.color, text: emp.name[0] });
  }
  function timeAgo(t) {
    const d = new Date(t); return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' }) + ' ' + d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  }
  function isSide() { return window.innerWidth >= 900 && window.innerWidth > window.innerHeight; }

  function statusOf(id) {
    if (KO.run.working[id]) return { key: 'busy', text: 'Sedang Mengerjakan…' };
    if (KO.isReplying(id)) return { key: 'reply', text: 'Mengetik balasan…' };
    if (KO.mode === 'break') return { key: 'break', text: 'Istirahat' };
    if (KO.mode === 'closed') return { key: 'closed', text: 'Pulang' };
    return { key: 'work', text: 'Bekerja' };
  }

  /* ====== toast ====== */
  let toastTimer = null;
  U.toast = function (text) {
    const t = $('#toast'); t.textContent = text; t.hidden = false; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.classList.remove('show'); setTimeout(() => (t.hidden = true), 250); }, 3800);
  };

  /* ====== HUD: jam + roster ====== */
  U.renderClock = function (min, status, simMode) {
    $('#clockTime').textContent = KO.clock.timeString(min);
    $('#clockStatus').textContent = status.label + (simMode !== 'auto' ? ' · simulasi' : '');
    $('#clockDot').className = 'dot d-' + status.mode;
  };

  /* bar atas: hanya "Semua" (reset kamera & tutup panel), plus tombol Grup dan API di baris jam */
  U.renderRoster = function () {
    const box = $('#roster'); box.replaceChildren();
    box.append(h('button', { class: 'chip emp all' + (ui.type ? '' : ' on'), onclick: () => U.closePanel() },
      h('span', { class: 'all-ico', text: '🏢' }), h('span', { class: 'chip-name', text: 'Semua' })));
    const gb = $('#groupBadge'); gb.hidden = !unread.group; gb.textContent = unread.group;
  };

  /* ketuk area kosong di adegan 3D: label & panel karyawan tertutup */
  U.onEmptyTap = function () {
    if (ui.type === 'emp') U.closePanel();
    else { try { KO.scene.deselect(); } catch (e) { /* noop */ } }
  };

  /* ====== panel ====== */
  function shiftScene(open) {
    try { if (!open) KO.scene.setPanelShift(0, 0); else if (isSide()) KO.scene.setPanelShift(0.13, 0); else KO.scene.setPanelShift(0, 0.17); } catch (e) { /* scene belum siap */ }
  }
  U.closePanel = function () {
    ui.type = null; ui.id = null; $('#panel').classList.remove('open'); $('#panel').setAttribute('aria-hidden', 'true');
    shiftScene(false); try { KO.scene.overview(); } catch (e) { /* noop */ }
    U.renderRoster();
  };
  U.openEmp = function (id, tab, pre) {
    ui.type = 'emp'; ui.id = id; ui.tab = tab || ui.tab || 'chat'; if (ui.tab === 'group') ui.tab = 'chat';
    ui.prefill = pre || null; unread[id] = 0;
    try { KO.scene.focus(id); } catch (e) { /* noop */ }
    buildPanel(); shiftScene(true); U.renderRoster();
  };
  U.openGroup = function () {
    ui.type = 'group'; ui.id = 'group'; ui.tab = 'chat'; unread.group = 0; ui.prefill = null;
    try { KO.scene.overview(); } catch (e) { /* noop */ }
    buildPanel(); shiftScene(true); U.renderRoster();
  };

  function buildPanel() {
    const p = $('#panel'); p.replaceChildren(); p.classList.add('open'); p.setAttribute('aria-hidden', 'false');
    const group = ui.type === 'group';
    const emp = group ? null : KO.byId(ui.id);
    const head = h('div', { class: 'p-head', style: '--c:' + (emp ? emp.color : '#bfe3ff') },
      group ? h('div', { class: 'avatars' }, KO.TEAM.map((e) => avatar(e, 30))) : avatar(emp, 48),
      h('div', { class: 'p-title' },
        h('b', { text: group ? 'Group Chat Tim' : emp.name }),
        h('small', { id: 'pStatus', text: group ? 'Tag temanmu dengan @nama atau @all' : emp.role })),
      h('button', { class: 'x', 'aria-label': 'Tutup', onclick: U.closePanel, text: '✕' }));
    const tabs = h('div', { class: 'p-tabs', hidden: group });
    [['chat', '💬 Chat'], ['task', '📝 Task'], ['works', '📂 Hasil']].forEach(([k, label]) => {
      tabs.append(h('button', { class: 'tab' + (ui.tab === k ? ' on' : ''), 'data-tab': k, onclick: () => { ui.tab = k; ui.prefill = null; buildPanel(); } }, label));
    });
    const body = h('div', { class: 'p-body' });
    const foot = h('div', { class: 'p-foot' });
    p.append(head, tabs, body, foot);
    refs = { head, tabs, body, foot, group, emp };
    buildFoot(); renderBody(true);
    updatePanelStatus();
  }

  function updatePanelStatus() {
    const el = $('#pStatus'); if (!el || refs.group) return;
    const st = statusOf(ui.id); el.textContent = refs.emp.role + ' · ' + st.text;
  }

  /* ---- footer (composer) ---- */
  function autoGrow(ta) { ta.style.height = 'auto'; ta.style.height = Math.min(120, ta.scrollHeight) + 'px'; }

  function buildFoot() {
    const f = refs.foot; f.replaceChildren();
    if (refs.group || ui.tab === 'chat') {
      const ch = refs.group ? 'group' : ui.id;
      const ta = h('textarea', { rows: '1', placeholder: refs.group ? 'Pesan… tag @nama atau @all' : 'Pesan untuk ' + refs.emp.name + '…', enterkeyhint: 'send', 'aria-label': 'Pesan' });
      const send = h('button', { class: 'send', 'aria-label': 'Kirim', text: '➤' });
      const doSend = () => {
        const v = ta.value.trim(); if (!v) return; ta.value = ''; autoGrow(ta); sugg.hidden = true;
        if (refs.group) KO.actions.sendGroup(v); else KO.actions.sendPrivate(ui.id, v);
      };
      send.addEventListener('click', doSend);
      ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && window.matchMedia('(pointer:fine)').matches) { e.preventDefault(); doSend(); } });
      const sugg = h('div', { class: 'sugg', hidden: true });
      if (refs.group) {
        const quick = h('div', { class: 'quick' }, KO.TEAM.concat([{ id: 'all', name: 'all', color: '#dfe4f5' }]).map((e) =>
          h('button', { class: 'qtag', style: '--c:' + e.color, onclick: () => insertTag(ta, e.id, sugg) , text: '@' + e.id })));
        f.append(quick);
        ta.addEventListener('input', () => { autoGrow(ta); updateSuggest(ta, sugg); });
        ta.addEventListener('click', () => updateSuggest(ta, sugg));
      } else ta.addEventListener('input', () => autoGrow(ta));
      f.append(sugg, h('div', { class: 'composer' }, ta, send));
      return;
    }
    if (ui.tab === 'task') {
      const emp = refs.emp;
      const ta = h('textarea', { rows: '3', placeholder: 'Tulis task untuk ' + emp.name + ' (' + emp.role + ')…', 'aria-label': 'Task' });
      const kindSel = h('select', { 'aria-label': 'Jenis hasil' }, emp.kinds.map((k) => h('option', { value: k, text: KO.KINDS[k].icon + ' ' + KO.KINDS[k].label })));
      kindSel.hidden = emp.kinds.length < 2;
      const attSel = h('select', { 'aria-label': 'Lampiran' }, h('option', { value: '', text: '📎 Tanpa lampiran' }),
        KO.store.state.works.slice(0, 25).map((w) => h('option', { value: w.id, text: '📎 ' + (KO.byId(w.emp) || {}).name + ': ' + w.title.slice(0, 40) })));
      if (ui.prefill) { ta.value = ui.prefill.text || ''; if (ui.prefill.attachId) attSel.value = ui.prefill.attachId; if (ui.prefill.kind && emp.kinds.includes(ui.prefill.kind)) kindSel.value = ui.prefill.kind; }
      const go = h('button', { class: 'primary', text: 'Beri Task' });
      go.addEventListener('click', () => {
        const v = ta.value.trim(); if (!v) { U.toast('Tulis dulu task-nya.'); return; }
        KO.actions.addTask(emp.id, { text: v, kind: kindSel.value || emp.kinds[0], attachId: attSel.value });
        ta.value = ''; ui.prefill = null; U.toast(emp.name + ' menerima task. Lihat statusnya di atas.');
      });
      f.append(ta, h('div', { class: 'row' }, kindSel, attSel), go);
      return;
    }
    // tab hasil: pintasan
    f.append(h('button', { class: 'primary ghost', onclick: () => { ui.tab = 'task'; buildPanel(); }, text: '📝 Beri Task ke ' + refs.emp.name }));
  }

  function insertTag(ta, id, sugg) {
    const pos = ta.selectionStart == null ? ta.value.length : ta.selectionStart;
    const before = ta.value.slice(0, pos), after = ta.value.slice(pos);
    const m = before.match(/@(\w*)$/);
    const start = m ? pos - m[0].length : pos;
    const needsSpace = start > 0 && !/\s$/.test(ta.value.slice(0, start));
    const ins = (needsSpace ? ' ' : '') + '@' + id + ' ';
    ta.value = ta.value.slice(0, start) + ins + after;
    const np = start + ins.length; ta.focus(); try { ta.setSelectionRange(np, np); } catch (e) { /* noop */ }
    sugg.hidden = true; autoGrow(ta);
  }
  function updateSuggest(ta, sugg) {
    const pos = ta.selectionStart == null ? ta.value.length : ta.selectionStart;
    const m = ta.value.slice(0, pos).match(/@(\w*)$/);
    if (!m) { sugg.hidden = true; return; }
    const q = m[1].toLowerCase();
    const opts = KO.TEAM.map((e) => ({ id: e.id, label: e.name + ' · ' + e.short, color: e.color })).concat([{ id: 'all', label: 'Semua tim', color: '#dfe4f5' }])
      .filter((o) => o.id.startsWith(q));
    if (!opts.length) { sugg.hidden = true; return; }
    sugg.replaceChildren(...opts.map((o) => h('button', { class: 'sg', style: '--c:' + o.color, onmousedown: (e) => e.preventDefault(), onclick: () => insertTag(ta, o.id, sugg) }, h('b', { text: '@' + o.id }), h('small', { text: o.label }))));
    sugg.hidden = false;
  }

  /* ---- body ---- */
  function renderBody(scrollEnd) {
    if (!ui.type) return;
    const b = refs.body; if (!b) return;
    const keepScroll = b.scrollTop, wasEnd = b.scrollHeight - b.scrollTop - b.clientHeight < 80;
    b.replaceChildren();
    if (refs.group || ui.tab === 'chat') renderChat(b, refs.group ? 'group' : ui.id);
    else if (ui.tab === 'task') renderTasks(b);
    else renderWorks(b);
    if (refs.group || ui.tab === 'chat') { if (scrollEnd || wasEnd) b.scrollTop = b.scrollHeight; else b.scrollTop = keepScroll; }
    else b.scrollTop = scrollEnd ? 0 : keepScroll;
    refs.tabs.querySelectorAll('.tab').forEach((t) => {
      if (t.dataset.tab === 'task') { const n = KO.store.state.tasks.filter((x) => x.emp === ui.id && (x.status === 'working' || x.status === 'queued')).length; t.textContent = '📝 Task' + (n ? ' (' + n + ')' : ''); }
    });
  }

  function withMentions(text) {
    const parts = String(text).split(/(@(?:mili|lennon|ringo|paul|george|bhola|adit|yokoono|all)\b)/gi);
    return parts.map((p) => (/^@(mili|lennon|ringo|paul|george|bhola|adit|yokoono|all)$/i.test(p) ? h('span', { class: 'mention', text: p }) : p));
  }

  function renderChat(b, ch) {
    const list = KO.store.state.chats[ch];
    list.forEach((m) => {
      if (m.from === 'boss') b.append(h('div', { class: 'msg boss' }, h('div', { class: 'bub' }, withMentions(m.text))));
      else if (m.from === 'sys') b.append(h('div', { class: 'msg sys' }, h('div', { class: 'bub' }, m.text)));
      else {
        const e = KO.byId(m.from); if (!e) return;
        const col = h('div', { class: 'col' }, h('small', { class: 'who' }, e.name, m.simulated ? h('em', { text: ' · simulasi' }) : null), h('div', { class: 'bub' }, m.text));
        if (m.action) {                                   // konfirmasi aksi nyata → tombol buka Task
          col.append(h('div', { class: 'acts qa' }, h('button', { class: 'mini', onclick: () => U.openEmp(m.action.emp, 'task'), text: '📝 Buka di Task ' + (KO.byId(m.action.emp) || {}).name })));
        } else if (String(m.text).length >= 60 && m.from !== 'sys') {     // jawaban panjang → aksi cepat
          const nx = { mili: 'lennon', lennon: 'ringo', ringo: 'paul', paul: 'george', bhola: 'ringo', adit: null }[m.from];
          const run = (to, handoff) => {
            const res = KO.actions.sendMessageToTask(ch, m.id, to, handoff);
            if (res.ok) U.toast((handoff ? 'Terkirim ke Task ' : 'Masuk ke Task ') + res.target.name + ' ✔ — ' + res.title); else U.toast('⚠ ' + res.error);
          };
          col.append(h('div', { class: 'acts qa' },
            h('button', { class: 'mini', onclick: () => run(m.from, false), text: '📝 Masukin Task' }),
            nx ? h('button', { class: 'mini', onclick: () => run(nx, true), text: '→ Kirim ke ' + KO.byId(nx).name }) : null));
        }
        b.append(h('div', { class: 'msg emp', style: '--c:' + e.color }, avatar(e, 30), col));
      }
    });
    Object.keys(KO.run.typing).filter((k) => k.startsWith(ch + '|')).forEach((k) => {
      const e = KO.byId(k.split('|')[1]);
      b.append(h('div', { class: 'msg emp typing', style: '--c:' + e.color }, avatar(e, 30), h('div', { class: 'col' }, h('small', { class: 'who', text: e.name + ' sedang mengetik…' }), h('div', { class: 'bub dots' }, h('i'), h('i'), h('i')))));
    });
  }

  const STATUS_LABEL = { queued: 'Antre', working: 'Mengerjakan…', done: 'Selesai', failed: 'Gagal' };
  function renderTasks(b) {
    const tasks = KO.store.state.tasks.filter((t) => t.emp === ui.id);
    if (!tasks.length) { b.append(h('div', { class: 'empty' }, h('div', { class: 'big', text: '📝' }), 'Belum ada task untuk ' + refs.emp.name + '.', h('br'), 'Tulis di bawah — hasilnya masuk ke tab Hasil.')); return; }
    tasks.forEach((t) => {
      const card = h('div', { class: 'task ' + t.status },
        h('div', { class: 'task-top' }, h('span', { class: 'pill-s ' + t.status, text: (t.status === 'working' ? '⚙ ' : '') + STATUS_LABEL[t.status] }),
          h('small', { text: KO.KINDS[t.kind].icon + ' ' + KO.KINDS[t.kind].label + ' · ' + timeAgo(t.t) })),
        t.handoff && t.from ? h('div', { class: 'task-from', text: '↪ Handoff dari ' + ((KO.byId(t.from) || {}).name || t.from) + (t.title ? ' · ' + t.title : '') }) : (t.via === 'chat' && t.title ? h('div', { class: 'task-from', text: '💬 Dari chat · ' + t.title }) : null),
        h('div', { class: 'task-text', text: t.via === 'chat' && t.text.length > 320 ? t.text.slice(0, 320) + '…' : t.text }));
      if (t.status === 'failed') card.append(h('div', { class: 'err', text: '⚠ ' + (t.error || 'Gagal.') }), h('button', { class: 'mini', onclick: () => KO.actions.retryTask(t.id), text: '↻ Coba lagi' }));
      if (t.status === 'done') {
        if (t.error) card.append(h('div', { class: 'err', text: '⚠ API gagal, ditampilkan simulasi: ' + t.error }));
        card.append(h('button', { class: 'mini', onclick: () => { ui.tab = 'works'; ui.kind = t.kind; ui.expanded[t.workId] = true; buildPanel(); }, text: '📂 Buka hasil' }));
      }
      b.append(card);
    });
  }

  const NEXT = { mili: 'lennon', lennon: 'ringo', ringo: 'paul', paul: 'george', george: null };
  const NEXT_TEXT = {
    lennon: 'Kerjakan arahan Owner di lampiran: cari tren hari ini/minggu ini yang relevan lalu susun 3 angle + split brief video & komik.',
    ringo: 'Ambil angle terbaik dari lampiran lalu tulis naskah lengkap: hook utama, isi per panel (komik 5 panel), draft caption (5 hashtag), dan 2 pilihan CTA halus.',
    paul: 'Ubah naskah di lampiran menjadi paket produksi siap eksekusi (komik 4–5 panel dengan mili, atau video bila dipilih).',
    george: 'Audit hasil di lampiran dengan 5 kriteria QC dan checklist yang tersedia, lalu tulis versi final yang siap dipakai.',
    bhola: 'Siapkan data dasar & simulasi hitungan yang rapi dari lampiran (asumsi jelas, tanpa angka karangan).',
    adit: 'Susun jadwal follow-up/reminder dan draf pesan reminder hangat dari lampiran (draf saja, belum dikirim).'
  };

  function renderWorks(b) {
    const works = KO.store.state.works.filter((w) => (ui.showAll || w.emp === ui.id) && (ui.kind === 'all' || w.kind === ui.kind));
    const countOf = (k) => KO.store.state.works.filter((w) => (ui.showAll || w.emp === ui.id) && (k === 'all' || w.kind === k)).length;
    const chips = h('div', { class: 'chips' });
    [['all', 'Semua']].concat(Object.keys(KO.KINDS).map((k) => [k, KO.KINDS[k].icon + ' ' + KO.KINDS[k].label])).forEach(([k, label]) => {
      chips.append(h('button', { class: 'kchip' + (ui.kind === k ? ' on' : ''), onclick: () => { ui.kind = k; renderBody(); }, text: label + ' ' + countOf(k) }));
    });
    chips.append(h('button', { class: 'kchip toggle' + (ui.showAll ? ' on' : ''), onclick: () => { ui.showAll = !ui.showAll; renderBody(); }, text: ui.showAll ? '👥 Semua tim' : '👤 ' + refs.emp.name }));
    b.append(chips);
    if (!works.length) { b.append(h('div', { class: 'empty' }, h('div', { class: 'big', text: '📂' }), 'Belum ada hasil di kategori ini.', h('br'), 'Beri task, hasilnya muncul di sini.')); return; }
    works.forEach((w) => b.append(workCard(w)));
  }

  function panelGallery(w) {
    return h('div', { class: 'panels' }, w.images.map((m, idx) => {
      const btnRe = h('button', { class: 'mini', type: 'button', text: '↻ Ulang' });
      btnRe.addEventListener('click', async (ev) => {
        ev.stopPropagation(); btnRe.disabled = true; btnRe.textContent = '⏳ Membuat…';
        const r = await KO.actions.regeneratePanel(w.id, idx);
        if (!r.ok) { U.toast('⚠ ' + r.error); btnRe.disabled = false; btnRe.textContent = '↻ Ulang'; }
      });
      const body = m.url
        ? h('img', { src: m.url, alt: 'Panel ' + m.panel, loading: 'lazy' })
        : h('div', { class: 'panel-err', text: '⚠ ' + (m.error || 'Gambar belum tersedia.') });
      const acts = h('div', { class: 'acts' });
      if (m.url) {
        const ext = (/^data:image\/(\w+)/.exec(m.url) || [])[1] || 'png';
        acts.append(h('a', { class: 'mini', href: m.url, download: 'kooala-komik-panel-' + m.panel + '.' + ext, text: '⬇ Download' }));
      }
      acts.append(btnRe);
      return h('div', { class: 'panel-card' }, h('small', { text: 'Panel ' + m.panel }), body, acts);
    }));
  }

  function workCard(w) {
    const e = KO.byId(w.emp), k = KO.KINDS[w.kind] || { icon: '📄', label: w.kind };
    const open = !!ui.expanded[w.id];
    const swatches = (w.kind === 'comic' || w.kind === 'video') ? (w.body.match(/#[0-9a-fA-F]{6}\b/g) || []).slice(0, 8) : [];
    const card = h('div', { class: 'work' + (open ? ' open' : ''), style: '--c:' + (e ? e.color : '#ddd') },
      h('div', { class: 'work-top', onclick: () => { ui.expanded[w.id] = !ui.expanded[w.id]; renderBody(); } },
        h('span', { class: 'kind', text: k.icon + ' ' + k.label }),
        w.seed ? h('span', { class: 'tagx seed', text: 'Contoh awal' }) : null,
        w.simulated ? h('span', { class: 'tagx sim', text: 'Simulasi' }) : null,
        w.status ? h('span', { class: 'tagx qc ' + (w.status === 'PERLU PERBAIKAN' ? 'bad' : 'ok'), text: w.status }) : null),
      h('div', { class: 'work-title', onclick: () => { ui.expanded[w.id] = !ui.expanded[w.id]; renderBody(); }, text: w.title }),
      h('small', { class: 'work-meta', text: (e ? e.name : '') + ' · ' + timeAgo(w.t) }),
      swatches.length ? h('div', { class: 'sw' }, swatches.map((c) => h('i', { style: 'background:' + c, title: c }))) : null,
      (w.images && w.images.length) ? panelGallery(w) : null,
      h('pre', { class: 'work-body', text: w.body }));
    const acts = h('div', { class: 'acts' },
      h('button', { class: 'mini', onclick: () => { ui.expanded[w.id] = !ui.expanded[w.id]; renderBody(); }, text: open ? '▲ Tutup' : '▼ Buka' }),
      h('button', { class: 'mini', onclick: () => copyText(w.title + '\n\n' + w.body), text: '⧉ Salin' }));
    const nx = NEXT[w.emp];
    if (nx) {
      acts.append(h('button', { class: 'mini', onclick: () => {
        const res = KO.actions.handoffWork(w, nx);
        if (res.ok) { U.toast('Terkirim ke Task ' + KO.byId(nx).name + ' ✔ — ' + w.title); U.openEmp(nx, 'task'); } else U.toast('⚠ ' + res.error);
      }, text: '→ Kirim ke ' + KO.byId(nx).name }));
      acts.append(h('button', { class: 'mini', onclick: () => U.openEmp(nx, 'task', { text: NEXT_TEXT[nx], attachId: w.id, kind: nx === 'paul' ? 'comic' : undefined }), text: '✎ Edit dulu' }));
    }
    acts.append(h('button', { class: 'mini danger', onclick: () => {
      if (ui.confirmDel === w.id) { ui.confirmDel = null; KO.store.removeWork(w.id); } else { ui.confirmDel = w.id; renderBody(); setTimeout(() => { if (ui.confirmDel === w.id) { ui.confirmDel = null; renderBody(); } }, 3000); }
    }, text: ui.confirmDel === w.id ? 'Yakin hapus?' : '🗑' }));
    card.append(acts);
    return card;
  }

  function copyText(text) {
    const fallback = () => {
      try { const ta = h('textarea', { style: 'position:fixed;opacity:0;top:0' }); ta.value = text; document.body.append(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove(); return ok; } catch (e) { return false; }
    };
    const done = (ok) => U.toast(ok ? 'Tersalin ✔' : 'Gagal menyalin — tekan lama teks untuk menyalin manual.');
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(() => done(true), () => done(fallback()));
    else done(fallback());
  }

  /* ====== pengaturan API ====== */
  U.openSettings = function () {
    const root = $('#modalRoot'); root.replaceChildren();
    const s = KO.store.settings;
    const sel = h('select', { id: 'setProv' }, KO.PRESETS.filter((p) => p.id !== 'builtin' || KO.ai.builtinAvailable()).map((p) => h('option', { value: p.id, text: p.label })));
    sel.value = KO.PRESETS.some((p) => p.id === s.provider) ? s.provider : 'simulation';
    const url = h('input', { type: 'url', id: 'setUrl', placeholder: 'https://…/v1/chat/completions', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
    const model = h('input', { type: 'text', id: 'setModel', placeholder: 'nama model', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
    const key = h('input', { type: 'password', id: 'setKey', placeholder: 'API key', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
    const eye = h('button', { class: 'mini', type: 'button', text: '👁', 'aria-label': 'Tampilkan/sembunyikan key', onclick: () => { key.type = key.type === 'password' ? 'text' : 'password'; } });
    const paid = h('input', { type: 'checkbox', id: 'setPaid' }); paid.checked = !!s.allowPaid;
    const fb = h('input', { type: 'checkbox', id: 'setFb' }); fb.checked = s.simFallback !== false;
    const status = h('div', { class: 'set-status', id: 'setStatus' });
    // --- n8n AI Agent khusus Lennon ---
    const n8nOn = h('input', { type: 'checkbox', id: 'setN8nOn' }); n8nOn.checked = s.n8nLennon !== false;
    const n8nUrl = h('input', { type: 'url', id: 'setN8nUrl', placeholder: 'https://…n8n.cloud/agent-webhook/…/responses', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' }); n8nUrl.value = s.n8nUrl || KO.N8N.url;
    const n8nKey = h('input', { type: 'password', id: 'setN8nKey', placeholder: 'Token Bearer (opsional)', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' }); n8nKey.value = s.n8nKey || '';
    const n8nStatus = h('div', { class: 'set-status', id: 'setN8nStatus' });
    const fillFromPreset = (keep) => {
      const p = KO.PRESETS.find((x) => x.id === sel.value);
      const api = p.type === 'anthropic' || p.type === 'openai' || p.type === 'gemini';
      if (!keep) { url.value = p.url || ''; model.value = p.model || ''; }
      url.disabled = model.disabled = key.disabled = !api;
      paidRow.style.display = api ? '' : 'none';
      refBox.style.display = p.type === 'gemini' ? '' : 'none';
    };
    // --- foto referensi karakter Mili (dikompres max 512px, JPEG) ---
    let refData = s.miliRefImg || null;
    const refPrev = h('img', { class: 'ref-prev', alt: 'Referensi Mili', style: 'display:' + (refData ? 'block' : 'none') }); if (refData) refPrev.src = refData;
    const refFile = h('input', { type: 'file', accept: 'image/*' });
    const refClear = h('button', { class: 'mini', type: 'button', text: 'Hapus foto', onclick: () => { refData = null; refPrev.style.display = 'none'; refFile.value = ''; } });
    refFile.addEventListener('change', () => {
      const f = refFile.files && refFile.files[0]; if (!f) return;
      const rd = new FileReader();
      rd.onerror = () => { status.className = 'set-status bad'; status.textContent = '⚠ Gagal membaca file gambar.'; };
      rd.onload = () => {
        const im = new Image();
        im.onerror = () => { status.className = 'set-status bad'; status.textContent = '⚠ File bukan gambar yang valid.'; };
        im.onload = () => {
          const sc = Math.min(1, 512 / im.width), cv = document.createElement('canvas');
          cv.width = Math.round(im.width * sc); cv.height = Math.round(im.height * sc);
          const cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(im, 0, 0, cv.width, cv.height);
          refData = cv.toDataURL('image/jpeg', 0.85); refPrev.src = refData; refPrev.style.display = 'block';
          status.className = 'set-status ok'; status.textContent = 'Foto referensi siap (' + cv.width + '×' + cv.height + '). Tekan Simpan.';
        };
        im.src = rd.result;
      };
      rd.readAsDataURL(f);
    });
    const refBox = h('div', { class: 'ref-box' }, h('b', { text: '🖼 Foto Referensi Karakter Mili' }), refFile, refPrev, refClear,
      h('p', { class: 'hint', text: 'Dikirim ke Gemini saat Paul membuat gambar panel komik agar wajah, kacamata cat-eye, dan rambut Mili konsisten. Dikompres otomatis ke lebar maks 512px dan disimpan lokal.' }));
    const paidRow = h('label', { class: 'check warn' }, paid, h('span', { text: 'Saya mengizinkan panggilan API berbayar. Aturan CLAUDE.md: jangan pakai kredit berbayar tanpa izin — tanpa centang ini panggilan API tidak akan dijalankan.' }));
    url.value = s.url || (KO.PRESETS.find((x) => x.id === sel.value) || {}).url || ''; model.value = s.model || (KO.PRESETS.find((x) => x.id === sel.value) || {}).model || ''; key.value = s.key || '';
    sel.addEventListener('change', () => fillFromPreset(false));
    const collect = () => ({ provider: sel.value, url: url.value.trim(), model: model.value.trim(), key: key.value.trim(), allowPaid: paid.checked, simFallback: fb.checked, n8nLennon: n8nOn.checked, n8nUrl: n8nUrl.value.trim(), n8nKey: n8nKey.value.trim(), miliRefImg: refData });
    const apply = (v) => { Object.assign(KO.store.settings, v); KO.store.saveSettings(); };
    const test = h('button', { class: 'primary ghost', type: 'button', text: 'Test Connection', onclick: async () => {
      const prev = Object.assign({}, KO.store.settings); apply(collect()); status.className = 'set-status'; status.textContent = 'Menguji koneksi…';
      const r = await KO.ai.test(); status.className = 'set-status ' + (r.ok ? 'ok' : 'bad'); status.textContent = (r.ok ? '' : '⚠ ') + r.message;
      if (!r.ok) apply(prev);
    } });
    const testN8n = h('button', { class: 'primary ghost', type: 'button', text: 'Test n8n', onclick: async () => {
      const prev = Object.assign({}, KO.store.settings); apply(collect()); n8nStatus.className = 'set-status'; n8nStatus.textContent = 'Menguji n8n (bisa sampai 2 menit)…';
      const r = await KO.ai.testN8n(); n8nStatus.className = 'set-status ' + (r.ok ? 'ok' : 'bad'); n8nStatus.textContent = (r.ok ? '' : '⚠ ') + r.message;
      if (!r.ok) apply(prev);
    } });
    const save = h('button', { class: 'primary', type: 'button', text: 'Simpan', onclick: () => {
      const v = collect(); const p = KO.PRESETS.find((x) => x.id === v.provider);
      if (v.n8nLennon && !/^https:\/\//i.test(v.n8nUrl)) { status.className = 'set-status bad'; status.textContent = '⚠ URL n8n harus diawali https:// (atau matikan integrasi n8n).'; return; }
      if ((p.type === 'anthropic' || p.type === 'openai' || p.type === 'gemini') && !v.allowPaid) { status.className = 'set-status bad'; status.textContent = '⚠ Centang izin API berbayar dulu, atau pilih Mode Simulasi.'; return; }
      apply(v); U.toast('Pengaturan API disimpan di perangkat ini.'); root.replaceChildren();
    } });
    const close = h('button', { class: 'primary ghost', type: 'button', text: 'Tutup', onclick: () => root.replaceChildren() });
    const note = KO.ai.builtinAvailable()
      ? h('p', { class: 'hint', text: 'Kamu membuka lewat claude.ai: panggilan langsung ke API lain biasanya diblokir di sini. Pakai "Claude bawaan", atau host paket file di HTTPS sendiri untuk memakai API key.' })
      : h('p', { class: 'hint', text: 'Panggilan langsung dari browser bergantung pada izin CORS penyedia. Bila gagal, aplikasi menampilkan alasannya dan (jika diaktifkan) balasan simulasi yang diberi label.' });
    const dlg = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'API Settings' },
      h('div', { class: 'modal-card' },
        h('div', { class: 'modal-head' }, h('b', { text: '⚙ API Settings' }), h('button', { class: 'x', onclick: () => root.replaceChildren(), text: '✕', 'aria-label': 'Tutup' })),
        h('div', { class: 'n8n-box' },
          h('b', { text: '🤖 Lennon (Ideator) → n8n AI Agent' }),
          h('label', { class: 'check' }, n8nOn, h('span', { text: 'Kirim chat & task Lennon ke n8n. Agen lain tidak berubah.' })),
          h('label', { class: 'f' }, h('span', { text: 'Webhook URL' }), n8nUrl),
          h('label', { class: 'f' }, h('span', { text: 'Token (opsional)' }), n8nKey),
          h('div', { class: 'row' }, testN8n), n8nStatus,
          h('p', { class: 'hint', text: 'Bila n8n gagal (CORS, timeout, workflow belum aktif), Lennon menjawab SIMULASI berlabel beserta alasannya. Agar browser boleh memanggil n8n, isi Allowed Origins di node Webhook.' })),
        h('label', { class: 'f' }, h('span', { text: 'Provider / preset (semua agen)' }), sel),
        h('label', { class: 'f' }, h('span', { text: 'Endpoint URL' }), url),
        h('label', { class: 'f' }, h('span', { text: 'Model' }), model),
        h('label', { class: 'f' }, h('span', { text: 'API key' }), h('div', { class: 'keyrow' }, key, eye)),
        refBox,
        paidRow,
        h('label', { class: 'check' }, fb, h('span', { text: 'Mode Simulasi (Fallback): bila API belum siap atau gagal, tampilkan balasan simulasi yang diberi label jelas.' })),
        h('p', { class: 'hint', text: '🔒 API key disimpan lokal di perangkat ini (localStorage), bukan dikirim ke server mana pun selain penyedia yang kamu pilih. Jangan isi di perangkat bersama.' }),
        note, status,
        h('div', { class: 'row' }, test, save, close)));
    root.append(dlg); fillFromPreset(true);
  };

  /* ====== menu simulasi jam ====== */
  U.toggleSimMenu = function () {
    const m = $('#simMenu');
    if (!m.hidden) { m.hidden = true; return; }
    m.replaceChildren(
      h('div', { class: 'sim-title', text: 'Simulasi jam kantor' }),
      ...[['auto', '🕒 Otomatis (jam perangkat)'], ['work', '🟢 Simulasi Jam Kerja'], ['break', '☕ Simulasi Istirahat'], ['closed', '🌙 Simulasi Kantor Tutup']].map(([k, label]) =>
        h('button', { class: 'sim-opt' + (KO.clock.sim === k ? ' on' : ''), onclick: () => { KO.clock.setSim(k); KO.store.settings.clockSim = k; m.hidden = true; KO.bus.emit('clockmode'); }, text: label })),
      h('small', { text: 'Jam kerja 05:00–22:00 · istirahat 12:00–12:30' }));
    m.hidden = false;
  };

  /* ====== banner install ====== */
  U.initBanner = function () {
    const b = $('#banner'); if (KO.store.state.ui.bannerDismissed) return;
    const standalone = window.navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
    if (standalone) return;
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    let text;
    if (KO.ai.builtinAvailable()) text = 'Pratinjau di claude.ai. Untuk dipasang seperti aplikasi: host paket file di HTTPS lalu di Safari pilih Share → Add to Home Screen (lihat README).';
    else if (ios) text = 'Pasang sebagai aplikasi: di Safari ketuk Share ⎋ lalu pilih "Add to Home Screen".';
    else return;
    b.replaceChildren(h('span', { text }), h('button', { class: 'mini', text: 'Mengerti', onclick: () => { b.hidden = true; KO.store.state.ui.bannerDismissed = true; KO.store.save(); } }));
    b.hidden = false;
  };

  /* ====== sinkron dengan event ====== */
  KO.bus.on('chat', ({ ch, msg }) => {
    if (msg && msg.from !== 'boss' && msg.from !== 'sys') {
      const viewing = ui.type && ((ch === 'group' && ui.type === 'group') || (ch !== 'group' && ui.type === 'emp' && ui.id === ch && ui.tab === 'chat'));
      if (!viewing) {
        unread[ch] = (unread[ch] || 0) + 1; U.renderRoster();
        const who = KO.byId(msg.from); if (who) U.toast(who.name + (ch === 'group' ? ' (grup)' : '') + ': ' + String(msg.text).slice(0, 60));
      }
    }
    if (ui.type && (ch === 'group' ? ui.type === 'group' : ui.id === ch && ui.tab === 'chat')) renderBody(msg && msg.from === 'boss');
  });
  KO.bus.on('tasks', () => { if (ui.type === 'emp' && (ui.tab === 'task')) renderBody(); else if (ui.type === 'emp') renderBody(); });
  KO.bus.on('works', () => { if (ui.type === 'emp') renderBody(); });
  KO.bus.on('status', () => {
    U.renderRoster(); updatePanelStatus();
    if (ui.type && (refs.group || ui.tab === 'chat')) renderBody();
  });
  KO.bus.on('taskdone', ({ task, work, error }) => {
    const e = KO.byId(task.emp);
    U.toast(e.name + ' selesai: ' + work.title.slice(0, 50) + (work.simulated ? ' (simulasi)' : ''));
    if (error) KO.store.addMsg(task.emp, 'sys', '⚠ Task "' + task.text.slice(0, 40) + '…": API gagal — ' + error + ' Menampilkan hasil SIMULASI.');

  });
  KO.bus.on('taskfail', ({ task, error }) => U.toast(KO.byId(task.emp).name + ' gagal mengerjakan task: ' + error));
  KO.bus.on('camfree', () => { /* kamera dilepas oleh pengguna: tutup sorotan karyawan */ U.renderRoster(); });

  U.bindHud = function () {
    $('#btnApi').addEventListener('click', U.openSettings);
    $('#btnGroup').addEventListener('click', () => (ui.type === 'group' ? U.closePanel() : U.openGroup()));
    $('#clockChip').addEventListener('click', U.toggleSimMenu);
    window.addEventListener('resize', () => { if (ui.type) shiftScene(true); });
  };
  U.ui = ui;
  U.statusOf = statusOf;
})();

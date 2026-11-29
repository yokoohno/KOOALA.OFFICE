/* actions.js — alur chat pribadi, group chat (@mention), dan antrean task per karyawan */
(function () {
  'use strict';
  const KO = (window.KO = window.KO || {});
  const store = () => KO.store;

  /* status runtime (tidak disimpan): siapa yang sedang membalas chat / mengerjakan task */
  KO.run = { typing: {}, working: {} };
  const chains = {}; // serialisasi balasan per kanal

  /* kunci typing = "kanal|idKaryawan" supaya indikator "mengetik" muncul di kanal yang benar */
  function setTyping(ch, id, v) { const k = ch + '|' + id; if (v) KO.run.typing[k] = true; else delete KO.run.typing[k]; KO.bus.emit('status'); }
  KO.isReplying = (id) => Object.keys(KO.run.typing).some((k) => k.endsWith('|' + id));
  /* cegah kirim ganda (double tap / double submit): teks sama di channel yang sama dalam 2,5 detik diabaikan */
  const lastSend = {};
  function isDup(ch, text) { const n = Date.now(), l = lastSend[ch]; lastSend[ch] = { t: n, text }; return !!(l && l.text === text && n - l.t < 2500); }
  function enqueue(ch, fn) {
    chains[ch] = (chains[ch] || Promise.resolve()).then(fn, fn);
    return chains[ch];
  }

  function mentions(text) {
    const found = [];
    const re = /@(mili|lennon|ringo|paul|george|bhola|adit|all)\b/gi;
    let m;
    while ((m = re.exec(text))) {
      const k = m[1].toLowerCase();
      if (k === 'all') KO.TEAM.forEach((e) => found.push(e.id)); else found.push(k);
    }
    return found.filter((id, i) => found.indexOf(id) === i);
  }

  /* ---- perintah "meeting": kata kunci → agen berjalan ke ruang meeting (scene 3D) + konfirmasi singkat di chat ---- */
  const MEET_END = /(selesai|usai|bubar)\s+meeting|meeting\s+(selesai|usai|bubar)|\bbubar\b|kembali\s+kerja|balik\s+kerja/i;
  const MEET_START = /\bmeeting\b/i;
  function meetingIntent(text) { return MEET_END.test(text) ? 'end' : MEET_START.test(text) ? 'start' : null; }
  /* target di group chat: @all / tanpa mention → semua agen; @nama → hanya yang di-tag (nama yang belum ada di scene, mis. @yokoono, dilaporkan) */
  function groupTargets(text) {
    const names = ((text || '').match(/@(\w+)/g) || []).map((x) => x.slice(1).toLowerCase());
    if (!names.length || names.includes('all')) return { ids: KO.TEAM.map((e) => e.id), missing: [] };
    const uniq = names.filter((n, i) => names.indexOf(n) === i);
    return { ids: uniq.filter((n) => KO.byId(n)), missing: uniq.filter((n) => !KO.byId(n)) };
  }
  const MEET_LINES = {
    start: {
      mili: ['Oke, aku gabung ke ruang meeting. Yuk kita bahas.', 'Siap, ayo kumpul di ruang meeting — bawa kopi ya.'],
      lennon: ['Siap Bos, aku langsung jalan ke ruang meeting! 💡', 'Oke Bos, bawa ide-ide ke ruang meeting sekarang!'],
      ringo: ['Siap Bos! Naskah kubawa, jalan ke ruang meeting ya.', 'Oke Bos, meeting ya — aku ke sana sekarang!'],
      paul: ['Siap Bos, aku meluncur ke ruang meeting!', 'Oke Bos, jadwal sudah kubereskan, jalan ke ruang meeting.'],
      george: ['Siap Bos, aku ke ruang meeting sekarang.', 'Oke Bos, catatan QC kubawa, jalan ke ruang meeting!'],
      bhola: ['Siap Bos, data polis kubawa, aku ke ruang meeting.', 'Oke Bos, simulasi hitungannya kubawa — jalan ke ruang meeting!'],
      adit: ['Siap Bos, jadwal follow-up kubawa, meluncur ke ruang meeting!', 'Oke Bos, aku ke ruang meeting sekarang.']
    },
    end: {
      mili: ['Oke, meeting selesai. Balik ke meja, jangan lupa task-nya digas ya.', 'Bubar jalan, tim. Kita lanjut kerja!'],
      lennon: ['Oke Bos, meeting bubar — aku balik ke meja!', 'Siap, kembali ke meja dulu ya Bos.'],
      ringo: ['Siap Bos, balik ke meja dan lanjut nulis!', 'Oke, meeting selesai — kembali kerja!'],
      paul: ['Oke Bos, kembali ke meja, lanjut produksi!', 'Siap, bubar meeting — aku balik ke meja.'],
      george: ['Siap Bos, balik ke meja dan lanjut QC.', 'Oke, meeting selesai — kembali kerja!'],
      bhola: ['Siap Bos, balik ke meja dan lanjut merapikan data.', 'Oke, meeting selesai — lanjut hitung!'],
      adit: ['Siap Bos, balik ke meja, jadwal reminder lanjut kususun.', 'Oke, meeting selesai — kembali kerja!']
    }
  };
  const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
  function runMeeting(ch, intent, ids) {
    const on = intent === 'start';
    const moved = KO.scene && KO.scene.meeting ? KO.scene.meeting(ids, on) : ids;
    return enqueue(ch, async () => {
      for (const id of moved) {
        const emp = KO.byId(id); if (!emp) continue;
        setTyping(ch, id, true);
        await sleep(450 + Math.random() * 500);
        const lines = (MEET_LINES[intent][id] || MEET_LINES[intent].lennon);
        store().addMsg(ch, id, lines[Math.floor(Math.random() * lines.length)], { kind: 'action' });
        setTyping(ch, id, false);
      }
    });
  }


  /* ---- perintah chat yang benar-benar dieksekusi aplikasi: "masukin task" & "kirim ke [agen]" ---- */
  const NAMES = 'mili|lennon|ringo|paul|george|bhola|adit|planner|librarian|reminder|qc|ideator|scriptwriter|producer|founder|owner';
  const HANDOFF_RE = new RegExp('\\b(?:kirim|lempar|oper|teruskan|serahkan|handoff|forward)\\w*\\b[^\\n]{0,40}?\\b(?:ke|kepada|buat|untuk)\\s+@?(' + NAMES + ')\\b', 'i');
  const TASK_RE = /\b(?:masukin|masukkan|simpan|jadikan|tambah(?:kan|in)?|catat)\b[^\n]{0,25}?\btask\b|\bbuat(?:kan|in)?\s+(?:sebuah\s+|satu\s+)?task\b/i;
  const TASK_TARGET_RE = new RegExp('\\b(?:ke|untuk|buat|kepada)\\s+(?:tab\\s+task\\s+|task\\s+)?@?(' + NAMES + ')\\b', 'i');
  const NEXT_AGENT = { mili: 'lennon', lennon: 'ringo', ringo: 'paul', paul: 'george', george: null };
  const NEXT_TEXT = {
    ringo: 'Ambil angle terbaik dari materi di bawah lalu tulis naskah lengkap: hook utama, isi per panel (komik 5 panel), draft caption (5 hashtag), dan 2 pilihan CTA halus.',
    paul: 'Ubah naskah di bawah menjadi paket produksi siap eksekusi (komik 4–5 panel dengan mili, atau video bila dipilih).',
    george: 'Audit materi di bawah dengan 5 kriteria QC dan checklist yang tersedia, lalu tulis versi final yang siap dipakai.',
    bhola: 'Siapkan data dasar & simulasi hitungan yang rapi untuk topik di bawah (asumsi jelas, tanpa angka karangan), supaya bisa dipakai Ringo dan Paul.',
    adit: 'Susun jadwal follow-up/reminder dan draf pesan reminder yang hangat untuk topik di bawah (draf saja, belum dikirim).',
    mili: 'Pertimbangkan arahan Owner di bawah dan kerjakan sesuai peranmu.',
    lennon: 'Kembangkan materi di bawah menjadi ide/angle baru yang lebih tajam.'
  };
  const nameToId = (n) => { n = (n || '').toLowerCase(); return KO.byId(n) ? n : (KO.ALIASES && KO.ALIASES[n]) || null; };
  function commandIntent(text) {
    const t = text || '';
    if (HANDOFF_RE.test(t)) return { type: 'handoff', to: nameToId(t.match(HANDOFF_RE)[1]) };
    if (TASK_RE.test(t)) { const m = t.match(TASK_TARGET_RE); return { type: 'task', to: m ? nameToId(m[1]) : null }; }
    return null;
  }
  function titleOf(text) {
    const m = String(text).match(/^\s*\**JUDUL\**\s*:\s*(.+)$/im);
    const line = m ? m[1] : (String(text).split('\n').find((l) => l.trim() && !/^[-=_#*\s]+$/.test(l)) || 'Tanpa judul');
    return line.replace(/[#*"“”]/g, '').trim().slice(0, 70);
  }
  /* isi yang dimaksud: (1) teks setelah ":" / baris baru di pesan Bos, (2) balasan agen terakhir di kanal ini (bukan konfirmasi aksi), (3) hasil terakhir di tab Hasil */
  function resolveSource(ch, chatEmp, text) {
    const inline = (text.split(/[:\n]/).slice(1).join('\n') || '').trim();
    if (inline.length >= 25) return { text: inline, title: titleOf(inline), from: chatEmp || null, how: 'pesan Bos' };
    const list = store().state.chats[ch] || [];
    const msg = [...list].reverse().find((m) => KO.byId(m.from) && m.kind !== 'action' && String(m.text).length >= 30 && (!chatEmp || m.from === chatEmp));
    if (msg) return { text: msg.text, title: titleOf(msg.text), from: msg.from, how: 'balasan chat' };
    const works = store().state.works;
    const w = works.find((x) => !chatEmp || x.emp === chatEmp);
    if (w) return { text: w.title + '\n\n' + w.body, title: w.title, from: w.emp, workId: w.id, how: 'hasil terakhir' };
    return null;
  }
  function pickKind(target, text) {
    if (target.id === 'paul') return /\b(video|reels?|tiktok|shot|vo\b)/i.test(text) ? 'video' : 'comic';
    return target.kinds[0];
  }
  /* buat task di tab Task agen tujuan + VERIFIKASI benar-benar tersimpan. Mengembalikan {ok, task, title, kind, error} */
  function createTask(targetId, src, o) {
    o = o || {};
    const target = KO.byId(targetId);
    if (!target) return { ok: false, error: 'Agen tujuan tidak dikenal.' };
    const from = src.from && KO.byId(src.from);
    const kind = pickKind(target, src.text + ' ' + (o.extra || ''));
    const head = o.handoff && from ? 'HANDOFF dari ' + from.name + ' (' + from.role + ') — ' + src.title + '\n' + (NEXT_TEXT[targetId] || '') + '\n\n' : '';
    const body = head + (o.extra ? 'Instruksi Bos: ' + o.extra + '\n\n' : '') + src.text;
    const task = KO.actions.addTask(targetId, {
      text: body.slice(0, 6000), kind, attachId: src.workId || null,
      title: src.title, from: src.from || null, handoff: !!o.handoff, via: 'chat'
    });
    const saved = task && store().state.tasks.find((t) => t.id === task.id);
    if (!saved) return { ok: false, error: 'Task tidak tersimpan di daftar.' };
    return { ok: true, task: saved, title: src.title, kind, target, from };
  }
  function confirmText(res, handoff) {
    const k = KO.KINDS[res.kind] ? KO.KINDS[res.kind].label : res.kind;
    return (handoff
      ? 'Sudah kukirim ke Task ' + res.target.name + ' ✔ — “' + res.title + '”' + (res.from ? ' (handoff dari ' + res.from.name + ')' : '')
      : 'Sudah masuk ke Task ' + res.target.name + ' ✔ — “' + res.title + '” (' + k + ')') + '. Antre dikerjakan di tab Task.';
  }
  /* jalankan perintah di kanal ch. Mengembalikan Promise bila ditangani, null bila bukan perintah. */
  function runCommand(ch, chatEmp, text, intent) {
    return enqueue(ch, async () => {
      const src = resolveSource(ch, chatEmp, text);
      const speakerId = (src && src.from) || chatEmp || (intent.to) || 'lennon';
      const speaker = KO.byId(speakerId) || KO.TEAM[0];
      if (!src) { store().addMsg(ch, speaker.id, 'Belum ada naskah/teks yang bisa kupindahkan, Bos. Tulis isinya setelah perintah (mis. "masukin task: ...") atau minta aku membuatnya dulu.', { kind: 'action' }); return; }
      let to = intent.to;
      if (intent.type === 'task' && !to) to = chatEmp || (src.from) ;
      if (!to) { store().addMsg(ch, 'sys', 'Mau dimasukkan ke Task siapa? Tulis mis. "masukin task ke Paul".'); return; }
      const res = createTask(to, src, { handoff: intent.type === 'handoff' });
      if (!res.ok) { store().addMsg(ch, 'sys', '⚠ Gagal memindahkan ke Task: ' + res.error); return; }
      store().addMsg(ch, speaker.id, confirmText(res, intent.type === 'handoff'), { kind: 'action', action: { emp: to, taskId: res.task.id } });
      KO.bus.emit('status');
    });
  }

  /* dipakai tombol UI: pindahkan pesan chat / hasil ke Task agen */
  function sendMessageToTask(ch, msgId, to, handoff) {
    const m = (store().state.chats[ch] || []).find((x) => x.id === msgId);
    if (!m) return { ok: false, error: 'Pesan tidak ditemukan.' };
    const res = createTask(to, { text: m.text, title: titleOf(m.text), from: m.from }, { handoff });
    if (res.ok) store().addMsg(ch, m.from, confirmText(res, handoff), { kind: 'action', action: { emp: to, taskId: res.task.id } });
    return res;
  }
  function handoffWork(work, to) {
    const res = createTask(to, { text: work.title + '\n\n' + work.body, title: work.title, from: work.emp, workId: work.id }, { handoff: true });
    return res;
  }

  async function reply(ch, emp, buildReq) {
    setTyping(ch, emp.id, true);
    try {
      const res = await KO.ai.complete(buildReq());
      if (res.error) store().addMsg(ch, 'sys', '⚠ ' + emp.name + ': API gagal — ' + res.error + ' Menampilkan balasan SIMULASI.');
      if (res.notice) store().addMsg(ch, 'sys', 'ℹ ' + res.notice);
      store().addMsg(ch, emp.id, res.text, res.simulated ? { simulated: true } : {});
    } catch (err) {
      store().addMsg(ch, 'sys', '⚠ ' + emp.name + ' gagal membalas: ' + KO.ai.humanize(err));
    } finally { setTyping(ch, emp.id, false); }
  }

  KO.actions = {
    mentions, meetingIntent, groupTargets, commandIntent, sendMessageToTask, handoffWork,

    sendPrivate(empId, text) {
      text = (text || '').trim(); if (!text) return;
      if (isDup(empId, text)) return;
      const emp = KO.byId(empId);
      store().addMsg(empId, 'boss', text);
      if (empId === 'mili' && KO.reminders && KO.reminders.tryAck(text)) return;   // "OK" / "Terima kasih info nya" → reminder ditandai dibaca (tanpa memanggil AI)
      const cmd = commandIntent(text);
      if (cmd) return runCommand(empId, empId, text, cmd);        // aksi nyata: masukin task / kirim ke agen
      const intent = meetingIntent(text);
      if (intent) return runMeeting(empId, intent, [empId]);      // chat individu: hanya karakter ini
      return enqueue(empId, () => reply(empId, emp, () => KO.ai.chatRequest(emp, store().state.chats[empId])));
    },

    sendGroup(text) {
      text = (text || '').trim(); if (!text) return;
      if (isDup('group', text)) return;
      store().addMsg('group', 'boss', text);
      const cmd = commandIntent(text);
      if (cmd) {
        if (!cmd.to) { const ids = mentions(text); if (ids.length === 1) cmd.to = ids[0]; }
        return runCommand('group', null, text, cmd);
      }
      const intent = meetingIntent(text);
      if (intent) {                                              // group chat: @all / tanpa mention = semua; @nama = yang di-tag saja
        const tg = groupTargets(text);
        if (tg.missing.length) store().addMsg('group', 'sys', tg.missing.map((n) => '@' + n).join(', ') + ' belum ada di kantor, jadi dilewati.');
        return tg.ids.length ? runMeeting('group', intent, tg.ids) : Promise.resolve();
      }
      const ids = mentions(text);
      if (!ids.length) {
        store().addMsg('group', 'sys', 'Belum ada yang di-tag. Ketik @lennon, @ringo, @paul, @george, @bhola, @adit, atau @all supaya ada yang membalas.');
        return Promise.resolve();
      }
      return enqueue('group', async () => {
        for (const id of ids) {
          const emp = KO.byId(id);
          await reply('group', emp, () => KO.ai.groupRequest(emp, store().state.chats.group));
        }
      });
    },

    addTask(empId, opts) {
      let { text, kind, attachId } = opts; text = (text || '').trim(); if (!text) return null;
      const extra = {}; ['title', 'from', 'handoff', 'via'].forEach((k) => { if (opts[k] !== undefined) extra[k] = opts[k]; });     // metadata handoff/chat
      const task = store().addTask(Object.assign({ emp: empId, text, kind, attachId: attachId || null }, extra));
      KO.actions.runQueue(empId);
      return task;
    },

    retryTask(id) {
      const t = store().patchTask(id, { status: 'queued', error: null });
      if (t) KO.actions.runQueue(t.emp);
    },

    /* pecah teks Paul per panel lalu panggil generatePanelImage satu per satu. Gagal = tampil alasan, tidak mengarang gambar. */
    async generatePanels(text, task) {
      const panels = KO.ai.splitPanels(text);
      if (!panels.length) return [{ panel: 0, prompt: '', error: 'Panel tidak terdeteksi di balasan Paul, jadi gambar tidak dibuat. Pastikan balasan memakai format "Panel 1 … Panel 5".' }];
      const ref = KO.store.settings.miliRefImg || null, out = [];
      for (const p of panels) {
        try { out.push({ panel: p.panel, prompt: p.text, url: await KO.ai.generatePanelImage(p.text, ref) }); }
        catch (err) { out.push({ panel: p.panel, prompt: p.text, error: KO.ai.humanize(err) }); }
        if (task) KO.bus.emit('status');
      }
      return out;
    },
    /* ulang satu panel */
    async regeneratePanel(workId, panelIndex) {
      const w = store().state.works.find((x) => x.id === workId);
      const m = w && w.images && w.images[panelIndex];
      if (!m) return { ok: false, error: 'Panel tidak ditemukan.' };
      try {
        const url = await KO.ai.generatePanelImage(m.prompt, KO.store.settings.miliRefImg || null);
        const images = w.images.map((x, i) => (i === panelIndex ? { panel: x.panel, prompt: x.prompt, url } : x));
        store().patchWork(workId, { images });
        KO.bus.emit('works');
        return { ok: true };
      } catch (err) {
        const msg = KO.ai.humanize(err);
        const images = w.images.map((x, i) => (i === panelIndex ? Object.assign({}, x, { error: msg }) : x));
        store().patchWork(workId, { images });
        KO.bus.emit('works');
        return { ok: false, error: msg };
      }
    },
    async runQueue(empId) {
      if (KO.run.working[empId]) return;
      for (;;) {
        const queued = store().state.tasks.filter((t) => t.emp === empId && t.status === 'queued');
        const task = queued[queued.length - 1]; // yang paling lama dulu
        if (!task) break;
        const emp = KO.byId(empId);
        KO.run.working[empId] = task.id;
        let halt = false;                                                        // 429/413 → berhenti, task lain tetap antre (tidak ditembakkan beruntun)
        store().patchTask(task.id, { status: 'working', startedAt: Date.now() });
        KO.bus.emit('status');
        try {
          const attach = task.attachId ? store().state.works.find((w) => w.id === task.attachId) : null;
          const res = await KO.ai.complete(KO.ai.taskRequest(emp, task, attach));
          if (res.stop) halt = true;
          const parsed = KO.ai.parseDeliverable(task.kind, res.text);
          if (res.error) parsed.body = '⚠ Alasan fallback simulasi: ' + res.error + '\n\n' + parsed.body;
          else if (res.notice) parsed.body = 'ℹ ' + res.notice + '\n\n' + parsed.body;
          // Paul + komik + Gemini asli: buat gambar tiap panel (berurutan, agar tidak kena rate limit)
          let images = null;
          if (empId === 'paul' && task.kind === 'comic' && !res.simulated && KO.ai.effective().type === 'gemini') {
            images = await KO.actions.generatePanels(res.text, task);
          }
          const work = store().addWork({
            emp: empId, kind: task.kind, title: parsed.title, body: parsed.body, taskId: task.id,
            simulated: !!res.simulated, status: parsed.status || null, images: images && images.length ? images : undefined
          });
          store().patchTask(task.id, { status: 'done', workId: work.id, simulated: !!res.simulated, error: res.error || null });
          KO.bus.emit('taskdone', { task, work, error: res.error });
        } catch (err) {
          if (err && (err.code === 'rate' || err.code === 'toolarge')) halt = true;
          const em = KO.ai.humanize(err) + (halt ? ' (Task lain yang antre ditahan; tekan ↻ Coba lagi setelah beberapa saat.)' : '');
          store().patchTask(task.id, { status: 'failed', error: em });
          KO.bus.emit('taskfail', { task, error: em });
        } finally {
          delete KO.run.working[empId];
          KO.bus.emit('status');
        }
        if (halt) break;
      }
    }
  };
})();

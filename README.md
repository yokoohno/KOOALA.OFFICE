# Kooala.inc — Virtual Agent Office

Kantor virtual 3D bergaya Roblox untuk 4 agen AI: **Lennon** (Ideator), **Ringo** (Scriptwriter), **Paul** (Producer), **George** (QC).

## Isi paket
- `index.html`, `css/style.css`, `js/*.js` — aplikasi (tanpa build step)
- `manifest.json`, `sw.js`, `icons/` — PWA (bisa di-install)
- Three.js dimuat dari CDN (cdnjs) saat pertama dibuka; setelah itu di-cache service worker.

## Cara pasang di iPad / iPhone
1. Upload seluruh folder ini ke hosting statis **HTTPS** (mis. Netlify Drop, Cloudflare Pages, GitHub Pages). Service worker & install butuh HTTPS.
2. Buka alamatnya di **Safari**.
3. Ketuk **Share ⎋ → Add to Home Screen**. Aplikasi terbuka layar penuh seperti app.

## Cara pakai
- Ketuk karakter → panel **Chat / Task / Hasil**. Label nama + titik status (hijau = bekerja, merah = istirahat/tutup) + ikon aktivitas selalu tampil di atas kepala.
- **Task**: pilih jenis hasil, (opsional) lampirkan hasil sebelumnya, tekan *Beri Task*. Hasil masuk ke tab **Hasil**. Tombol *Teruskan* memindahkan hasil ke rekan berikutnya (Lennon → Ringo → Paul → George).
- **Grup** (💬): tag dengan `@lennon`, `@ringo`, `@paul`, `@george`, atau `@all`. Yang di-tag membalas berurutan.
- **Jam**: pojok kiri atas. Jam kerja 05:00–22:00, istirahat 12:00–12:30 (jam perangkat). Ketuk jam untuk *Simulasi Jam Kerja / Istirahat / Kantor Tutup*.
- Semua data (chat, task, hasil, pengaturan) disimpan di `localStorage` perangkat itu saja, tidak tersinkron antar perangkat.

## API Settings (⚙)
- Preset: Anthropic, OpenAI, OpenRouter, Groq, atau Custom (endpoint kompatibel *chat completions*). Isi URL, model, API key lalu **Test Connection**.
- Wajib mencentang izin API berbayar (aturan CLAUDE.md: jangan pakai kredit berbayar tanpa izin). Default aplikasi = Mode Simulasi.
- API key disimpan lokal di perangkat. Jangan dipakai di perangkat bersama.
- Panggilan dilakukan langsung dari browser, jadi penyedia harus mengizinkan CORS. Bila gagal, aplikasi menampilkan alasan dan (jika fallback aktif) balasan **SIMULASI** yang diberi label.
- Nama model pada preset hanyalah nilai awal; ganti sesuai akun kamu.

## Isi kantor
- Logo resmi kooala.inc di dinding belakang (`icons/logo-kooala.png` = PNG transparan, `logo-kooala-original.jpg` = file asli; versi embed ada di `js/logo.js`).
- Tata letak mengikuti denah (ruangan 40×25, `js/scene.js` bagian "konstanta tata letak"): 4 meja karyawan 2×2 berhadapan (QC/Producer di baris belakang, Scriptwriter/Ideator di baris depan), meja Art Director terpisah, area diskusi (meja bundar + 4 kursi) kanan-belakang, pantry kopi di dinding belakang, biliar kiri-depan, lounge (sofa, karpet, rak buku, lampu) kiri-belakang. Dua sekat kaca (meeting|kopi dan Art Director|lounge) + dinding rendah lounge. Semua kursi abu-abu slate `CHAIR_COLOR`.
- Perintah chat "meeting": kirim pesan berisi kata `meeting` (group chat: `@all` / tanpa mention = semua agen, `@nama` = hanya yang di-tag; chat individu = karakter itu saja) → agen berjalan ke ruang meeting (4 kursi meja bundar + 1 titik berdiri) dan membalas singkat. `selesai meeting` / `bubar` / `kembali kerja` mengembalikan mereka ke meja. Logika di `js/actions.js` (deteksi + konfirmasi) dan `KO.scene.meeting(ids|'all', on)` di `js/scene.js`.
- Lennon = Trend Researcher & Ideator (SOP: `ideator-agent.md`). Request ke webhook n8n kini membawa `currentDate`, `currentDateTime`, `currentWeek`, `weekStart`, `weekEnd`, `timezone: "Asia/Jakarta"`, dan `researchInstruction` (di `js/ai.js`, fungsi `jakartaNow` + `callN8n`). Bila n8n gagal, Lennon otomatis memakai API standar yang terpasang (dengan catatan "bukan tren real-time").
- Roster tim (`KO.rosterText()` di `js/config.js`) diinjeksikan ke system prompt semua agen. Perintah chat yang benar-benar dieksekusi: "masukin task / simpan ke task / jadikan task / buat task" dan "kirim/lempar ke [agen]" (`js/actions.js`); konfirmasi hanya muncul setelah task terverifikasi tersimpan. Tombol cepat ada di bubble chat dan kartu Hasil.
- Mili (Owner / Founder, SOP: `owner-agent.md`) duduk di meja Founder (kiri-belakang, antara sekat kaca dan pantry), punya chat/task (jenis **Briefing**)/hasil sendiri, ikut `@all meeting` dan `@mili`. Karakter voxel: kacamata cat-eye, blazer kuning, rok polkadot (`makeChar`/`faceCanvas` di `js/scene.js`).
- Jam istirahat: tiap karyawan memilih acak ngopi / biliar / sofa dan bertahan beberapa menit (atur lewat `KO.scene.setDwell(min, maks)` dalam detik, bawaan 200–420).
- Jam kerja: sesekali satu karakter berjalan ke meja rekan untuk berdiskusi singkat lalu kembali.
- Biliar memakai fisika sederhana (`js/billiards.js`), jalur jalan di `js/nav.js`.

## Lennon → n8n AI Agent
- Chat privat, group chat, dan Task Lennon dikirim ke `https://kooala.app.n8n.cloud/agent-webhook/QH8z9n5UqjIHf0Cm/responses` (ubah/matikan di ⚙ API → n8n). Agen lain tetap memakai provider biasa.
- Payload JSON (POST): `input`, `chatInput`, `message` (isi pesan), `instructions` (aturan peran + TRAINING.md), `history`, `sessionId`, `stream:false`, `metadata`. Balasan dibaca fleksibel: `output_text`, `output[].content[].text`, `output`, `text`, `message`, bentuk chat-completions, NDJSON/SSE, atau teks biasa.
- Bila gagal (CORS, timeout 150 dtk, workflow belum aktif, 401/404/5xx, balasan kosong) Lennon menjawab **SIMULASI** berlabel + alasan jelas (bila Fallback aktif).
- Agar browser boleh memanggil n8n: node Webhook → Options → **Allowed Origins (CORS)** isi domain tempat app di-host (atau `*`). Pratinjau di claude.ai memblokir domain luar, jadi uji dari paket ZIP yang di-host sendiri.

## Catatan
- Agen tidak punya akses web: ide/naskah tidak boleh berisi statistik tanpa sumber; hal yang perlu diverifikasi ditandai.
- Tidak ada fitur posting ke media sosial. Tidak ada yang dipublikasikan tanpa izin kamu.
- Data awal (tab Hasil) adalah contoh alur 4 tahap: *Dana darurat vs asuransi kesehatan saat masuk RS*.

## Satu API Key Google AI Studio (Gemini) untuk semua agen
- ⚙ API → preset **Google AI Studio (Gemini + Gambar + Search)** → isi API key → centang izin berbayar → Simpan. `KO.N8N.agents` kini `[]` (n8n tidak dipakai; isi `['lennon']` untuk mengaktifkannya lagi).
- **Lennon** (task): memakai Google Search; daftar "Sumber Referensi Google Search" (judul + URL) ditambahkan di akhir hasil.
- **Paul** (komik): setelah teks 4–5 panel selesai, tiap panel dibuat gambarnya (`gemini-2.5-flash-image`, 4:5, memakai foto referensi Mili bila diunggah di ⚙ API, dikompres 512px). Di Hasil: galeri panel + **⬇ Download** + **↻ Ulang** per panel.
- Gambar membutuhkan kredit Gemini (diizinkan lewat centang izin berbayar). Resolusi download = resolusi asli keluaran Gemini (±1024px), tidak di-upscale palsu.
- Bila penyimpanan lokal penuh, gambar hasil lama dibuang otomatis (tekan ↻ Ulang untuk membuat ulang).
- Pratinjau claude.ai memblokir panggilan keluar; fitur ini hanya jalan di salinan yang di-host sendiri/terpasang.

## Pembaruan scene (v9)
- **Dispenser galon** (badan putih, keran merah & biru, galon biru transparan) di kiri mesin kopi; **lampu berdiri** hangat menggantikan pohon di dinding kanan (z −1).
- **4 meja kerja rapat** jadi satu cluster (baris depan `zc` = baris belakang + 2.4, tanpa celah).
- **Jalan-jalan santai** (`scheduleRoams`/`planRoam`/`recallToDesk`): saat work & break, tiap orang (Mili + 4 agen) sesekali ke kopi, dispenser, sofa, papan task meeting, atau meja rekan. Maks 60 dtk per jalan-jalan, jeda acak 5–10 menit per orang, maks 2 orang bersamaan. Task baru / membalas chat / kantor tutup membatalkan seketika (putar balik); `meeting` membatalkan dan menuju ruang meeting. Atur lewat `KO.scene.setRoam({gapMin,gapMax,maxTotal,maxParallel})`.
- **Biliar 2 pemain**: bergiliran (bola masuk = tembak lagi, meleset/foul = giliran lawan), papan skor melayang di atas meja saat dua orang bermain; pemain yang menunggu berdiri di ujung meja.

## Pembaruan karakter (v10)
- Pakaian: Lennon jaket kulit hitam (lapel, resleting miring perak), Ringo cardigan merah + kancing, George jaket denim biru, Paul jaket denim hitam (kerah + saku dada + kaus putih). Mili tidak berubah. Warna di `js/config.js` (`shirt`, `tee`, `pants`, `shoe`), detail di `outfit()` pada `js/scene.js`.
- Klik karakter → berhenti mengetik, menoleh ke kamera, tersenyum, melambai (Paul kidal: tangan kiri). Batal pilih → kembali normal.

## Antar-karakter tidak saling tembus (v12)
`avoidOthers()` di `js/scene.js`: saat berjalan, karakter menjaga jarak ≥1,4 dari karakter lain (menyingkir dari yang diam, saling geser ke sisi kanan saat berpapasan), tidak terdorong menembus meja/sekat kaca, dan ada pengaman anti-macet (bila buntu >2,5 dtk boleh lewat sebentar). Dua orang tidak lagi mengunjungi meja rekan yang sama bersamaan.

## Akses web agen (v16)
Lewat preset Gemini (Google Search): **Lennon** meriset tren/viral/berita/sosmed untuk brainstorming ide; **Paul** mencari referensi desain/visual yang sedang hype (bagian "Referensi Desain" di hasilnya). Task selalu memakai pencarian; chat hanya bila pesan meminta riset/referensi (mis. "lagi viral apa", "cari referensi desain"). Sumber ditulis di akhir jawaban. Batasan: Google Search hanya menjangkau halaman publik yang terindeks (portal berita, postingan publik, halaman Behance/Pinterest, dll); aplikasi tidak login ke akun medsos atau membuka feed pribadi. Agen lain tidak punya akses web.

## Tim baru: Bhola & Adit (v17)
- **Bhola** (Librarian & Financial Planner) dan **Adit** (Client & Reminder Specialist) bergabung. Jenis hasil baru: `plan` (📊) dan `client` (🔔).
- Meja tim kini blok 3×2: belakang Lennon · Ringo · Bhola, depan Paul · George · Adit, dipisah sekat kaca bening dari zona Bhola & Adit. Papan nama meja dihapus.
- Ruang meeting memuat 7 titik (4 kursi + 3 berdiri).

## Gemini aman + Data Tim + Reminder Mili (v18)
Lihat **PANDUAN-CLOUDFLARE.md** (pemasangan Worker, D1, Cron, Push, Google Sheets, pengujian). File baru: `worker.js`, `wrangler.toml`, `schema.sql`, `scripts/gen-vapid.mjs`, `js/proxy.js`, `js/data.js`, `js/reminders.js`.

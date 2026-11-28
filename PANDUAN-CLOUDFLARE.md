# Panduan Pemasangan — Kooala.inc Virtual Office (Gemini + Cloudflare)

Arsitektur: **GitHub Pages** (tampilan) → **1 Cloudflare Worker** (proxy Gemini + PIN + D1 + Cron + Push + Google Sheets). Semua di paket **gratis**.
Browser tidak pernah memegang API key Gemini; yang dikirim hanya **PIN Kantor**.

| Kebutuhan | Layanan | Biaya |
|---|---|---|
| Proxy Gemini, PIN, batas request | Workers | Gratis (kuota harian besar) |
| Data nasabah, status reminder, langganan push | D1 | Gratis |
| Reminder harian otomatis | Cron Trigger | Gratis |
| Dokumen (PDF/Excel) | *Tidak perlu R2* — dibaca di browser | – |
| Gemini | Google AI Studio | Tier gratis ada, tapi lihat catatan di bawah |

## 1. API key Gemini
1. https://aistudio.google.com/apikey → buat key.
2. Model bawaan: chat `gemini-2.5-flash-lite` (paling hemat), Task `gemini-2.5-flash`. Bisa diganti di ⚙ API.
3. **Catatan privasi/biaya:** tier gratis Gemini dapat dipakai Google untuk memperbaiki produk. Untuk data nasabah asli, aktifkan billing (bayar sesuai pemakaian, biasanya sangat kecil) atau samarkan nama/polis. Pembuatan gambar komik (`gemini-2.5-flash-image`) dan Google Search grounding memiliki batas gratis terbatas; selebihnya berbayar — cek halaman harga Gemini API.

## 2. Pasang Worker (via Wrangler)
```bash
npm i -g wrangler
wrangler login
wrangler d1 create kooala-office-db          # salin database_id ke wrangler.toml
wrangler d1 execute kooala-office-db --remote --file=schema.sql
```
Edit `wrangler.toml`: `ALLOWED_ORIGIN` = alamat GitHub Pages Anda (mis. `https://namaanda.github.io`), `VAPID_SUBJECT`, `database_id`.

Secret:
```bash
wrangler secret put GEMINI_API_KEY      # key dari langkah 1
wrangler secret put OFFICE_PIN          # PIN kantor pilihan Anda (min. 6 karakter, bukan 123456)
node scripts/gen-vapid.mjs              # cetak sepasang kunci push
wrangler secret put VAPID_PUBLIC_KEY
wrangler secret put VAPID_PRIVATE_KEY
wrangler deploy
```
Hasilnya URL seperti `https://kooala-office.NAMA.workers.dev`. Cek: buka URL itu di browser → `{"ok":true,...}`.

(Tanpa terminal: Dashboard Cloudflare → Workers → Create → tempel `worker.js` → Settings → Variables and Secrets → isi semua di atas → Bindings → D1 `DB` → Triggers → Cron `0 0 * * *`. Tabel D1 dibuat lewat tab *Console* dengan isi `schema.sql`.)

## 3. Hubungkan aplikasi
1. Upload isi paket ini ke repo GitHub Pages (commit semua file, termasuk `js/proxy.js`, `js/data.js`, `js/reminders.js`).
2. Buka aplikasi → **⚙ API** → preset **"Gemini via Cloudflare Worker"** → isi **URL Worker** → centang izin API berbayar → Simpan. (Atau isi `KO.PROXY_URL` di `js/config.js`.)
3. Tap **🔑 PIN** → ketik PIN → **Tes PIN**. Hasil menampilkan status D1 / Push / Sheets.
4. Salah PIN 8× → terkunci 15 menit. Batas default: 30 permintaan/menit/IP dan 800 panggilan AI/hari (ubah via variabel `RATE_PER_MIN`, `DAILY_LIMIT`).

## 4. Bhola — pustaka & pencarian resmi
- **📂 Data Tim → 📚 Bhola**: unggah/tempel brosur, tabel kontribusi, manfaat, S&K, pengecualian, masa tunggu, batas manfaat (TXT, MD, CSV, XLS/XLSX, PDF yang bisa diseleksi teksnya). Disimpan di perangkat; 30.000 karakter pertama dikirim ke Bhola.
- **Pencarian web**: Google Search grounding **tidak bisa dikunci ke satu domain** lewat API. Solusinya: Worker memaksa kueri `site:prudentialsyariah.co.id`, melarang sumber lain sebagai dasar fakta, lalu **menyaring sumber yang dikutip Google**. Jawaban selalu diakhiri daftar *"Sumber resmi prudentialsyariah.co.id"*; bila tidak ada sumber resmi, tampil peringatan **BELUM terverifikasi**; bila ada sumber non-resmi, disebutkan agar diabaikan. Ini mengurangi, **bukan menjamin nol**, kebocoran sumber lain — selalu cek tautan sumber untuk angka penting.
- Pencarian aktif untuk Task Bhola dan chat yang menyangkut produk/info resmi; hanya lewat preset Worker.

## 5. Adit & Mili — nasabah dan reminder
1. **📂 Data Tim → 👤 Adit**: unggah CSV/TXT/XLS/XLSX, tempel CSV, atau impor Google Sheets. Format: `nama, polis, jatuh_tempo, jenis_reminder, catatan`. Tanggal disarankan `YYYY-MM-DD`; `15/12/2026`, `15 Des 2026`, serial Excel juga terbaca (a/b/c dianggap **hari/bulan/tahun**). Tabel bisa diedit, difilter (lewat/≤2/≤7/≤30 hari/tanggal bermasalah), diunduh CSV. Tap **Simpan**.
2. **Google Sheets tanpa publikasi** (service account, read-only):
   - Google Cloud Console → proyek baru → aktifkan *Google Sheets API* → IAM → Service Accounts → buat → Keys → JSON.
   - `wrangler secret put GOOGLE_SERVICE_ACCOUNT` lalu tempel **seluruh isi JSON**.
   - Di Google Sheets: **Share → tambahkan email service account (`...iam.gserviceaccount.com`) sebagai Viewer**. Sheet tetap privat.
   - Di aplikasi: tempel link Sheet → **Impor Sheet** (rentang bisa `Nasabah!A1:E500`).
   - Drive/cloud lain: unduh file (CSV/XLSX) lalu unggah; koneksi Drive langsung tidak dibuat agar tetap sederhana dan aman.
3. **Mili H-2**: jatuh tempo 15 Des 2026 → pengingat mulai 13 Des 2026 (zona Asia/Jakarta). Daftar **semua** nasabah yang masuk jendela H-2 (dan yang sudah lewat ≤30 hari, selama belum dikonfirmasi) dikirim ke chat Mili, dan bubble di atas kepala Mili berubah menjadi **"⚠️ Ada yg jatuh tempo"** sampai Anda membalas di chat Mili: "OK", "Terima kasih info nya", "ok, terima kasih", "sudah dicatat", "sudah saya tindak lanjuti", dst. Setelah itu reminder ditandai dibaca (tersimpan lokal + server).
4. **Agar jalan walau aplikasi ditutup**: **📂 Data Tim → 🔔 Reminder** → **☁ Sinkron data ke server**, lalu **Aktifkan notifikasi**. Cron Cloudflare jalan tiap **07:00 WIB**, menghitung H-2 dari D1, dan mengirim **Web Push** (tiap hari selama masih ada reminder belum dikonfirmasi).

### Batasan yang jujur
- **Bubble 3D dan pesan chat hanya muncul saat aplikasi terbuka.** Saat tertutup hanya **notifikasi push** sistem (berisi teks umum, tanpa nama nasabah). Daftar lengkap muncul di chat Mili begitu aplikasi dibuka.
- **iPhone/iPad:** push hanya bekerja bila aplikasi dipasang ke **Layar Utama** (Safari → Bagikan → Tambah ke Layar Utama), dibuka dari ikonnya, iOS ≥ 16.4, dan izin notifikasi diberikan lewat tombol di aplikasi. Di tab Safari biasa, push tidak tersedia.
- Notifikasi bisa tertunda/dibatasi oleh mode hemat daya atau Fokus. Tidak ada jaminan pengiriman 100% (kebijakan Apple/Google).
- Jika data hanya disimpan lokal (belum disinkron), pengingat hanya muncul saat aplikasi dibuka.

## 6. Menguji reminder (5 menit)
1. Data Tim → Adit: tambah baris dengan `jatuh_tempo` = **lusa** (2 hari dari hari ini) → Simpan. Dalam beberapa detik chat Mili berisi daftar & bubble menjadi ⚠️.
2. Balas di chat Mili: `OK` → bubble kembali ke "Mili".
3. Tab Reminder → **Sinkron data ke server** → **Aktifkan notifikasi** → **Kirim tes** (notifikasi harus muncul). Tutup aplikasi lalu **▶ Cek harian sekarang** dari perangkat lain/sebelum menutup; atau tunggu Cron 07:00 WIB.
4. Lewat terminal: `curl -H "X-Office-Pin: PIN" -X POST https://WORKER/api/cron/run`.

## 7. Keamanan
- PIN dibandingkan dengan perbandingan waktu-konstan; salah berulang → terkunci sementara.
- Set `ALLOWED_ORIGIN` ke alamat GitHub Pages Anda agar situs lain tidak bisa memakai Worker dari browser.
- Gunakan PIN panjang. PIN tersimpan di localStorage perangkat; jangan isi di perangkat bersama.
- `worker.js`/`wrangler.toml` di repo publik tidak berisi rahasia (database_id bukan rahasia). Jangan commit `.dev.vars`.

## 8. Yang tidak berubah
Tampilan 3D, karakter, chat/grup, Task & Hasil, mode simulasi, ⚙ API (preset lama & direct Gemini tetap ada), n8n, gambar komik, service worker/PWA, penyimpanan chat — semua dipertahankan.

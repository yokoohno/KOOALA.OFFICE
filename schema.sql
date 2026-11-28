-- Skema D1 untuk Kooala.inc Virtual Office
CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nama TEXT NOT NULL DEFAULT '',
  polis TEXT NOT NULL DEFAULT '',
  jatuh_tempo TEXT NOT NULL DEFAULT '',      -- YYYY-MM-DD (Asia/Jakarta)
  jenis_reminder TEXT NOT NULL DEFAULT '',
  catatan TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS acks (             -- reminder yang sudah dikonfirmasi Bos ("OK", "Terima kasih info nya", dst.)
  rkey TEXT PRIMARY KEY,
  acked_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS push_subs (        -- perangkat yang berlangganan notifikasi push
  endpoint TEXT PRIMARY KEY,
  created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS rate (             -- pembatasan request & percobaan PIN salah
  k TEXT PRIMARY KEY,
  n INTEGER NOT NULL,
  exp INTEGER NOT NULL
);

---
name: linkedin-job-finder
description: >-
  Mencari lowongan kerja di LinkedIn dari browser, menyaring yang paling cocok,
  menyiapkan bahan lamaran (CV tailor, cover letter, follow-up), lalu mengirim
  lamaran dengan persetujuan user. Dipakai saat pengguna minta cari lowongan,
  cek lowongan baru, apply ke perusahaan tertentu, atau ringkas progres lamaran.
---

# LinkedIn Job Finder

Alur end-to-end: **cari -> saring -> siapkan -> kirim -> lacak**. Sumber utama
LinkedIn (dibuka lewat browser, bukan raw HTTP), cadangan company careers page,
Indeed, dan Glassdoor.

## 1. Prasyarat (SETUP)

1. Tentukan `user_key`: id chat Telegram bila ada di konteks; kalau tidak, email
   pengguna (lowercase, tanpa spasi).
2. `ROOT` = folder kerja pengguna:
   - `/workspace/users/<user_key>/Get a Job` bila folder itu ada,
   - else `/workspace/Get a Job`.
3. Kalau `ROOT/Data/profile.json` belum ada, jalankan:
   `python <skill>/scripts/init_workspace.py "$ROOT" --user-key "$user_key"`
4. Kalau `ROOT/Master/resume.md` belum berisi CV, **tanya CV master lebih dulu**
   (satu pertanyaan per giliran: nama, email, telepon, kota, role target, industri,
   pengalaman, pendidikan, skill, portofolio). Jangan lanjut ke SCAN sebelum CV ada.
5. Isi `Data/profile.json`: target role/industri/lokasi, remote_ok, hybrid_ok,
   min_salary, `apply_mode` (confirm|auto, default confirm), `daily_cap` (default 5).
6. Siapkan browser session berprofil persisten sebelum SCAN: tulis sumber
   `browser_session.py` ke workspace lalu jalankan sekali dengan
   `--steps "open:https://www.linkedin.com/feed/;wait:3000;cookies;shot"`.
  Profil ini yang menyimpan login user - jangan pernah menghapus foldernya.

## 2. SCAN (cari lowongan)

Gunakan `references/linkedin-search.md` untuk query, URL, dan ekstraksi kartu.

Kalau user minta **live browser remote** (dia yang memegang kendali lewat URL
publik), pakai `references/live-browser.md`: Chrome headless + CDP screencast +
tunnel Cloudflare, lalu PUBLIKASIKAN URL lengkap (dengan token) ke chat user dan
simpan ke `/workspace/output/live-browser/url.txt`.

1. Bangun 5-10 query dari `profile.targets` (role x lokasi x industri, plus
   variasi remote dan bahasa Inggris/Indonesia).
2. Buka tiap query lewat **browser session berprofil persisten** (lihat
   `references/browser-session.md`): `browser_session.py --profile
   /workspace/output/browser_profile --steps "open:<url>;wait:2500;shot"`.
   Viewport 1280x900, delay human-like, jeda antar halaman. WAJIB pakai helper
   itu - browser tanpa profil persisten membuang login tiap giliran. Baca kartu
   lowongan (company, role, location, url, posted).
3. Skor tiap lowongan dengan `scripts/score_job.py` (lihat `references/scoring.md`),
   lalu simpan dengan `scripts/upsert_job.py` (dedupe otomatis).
4. berhenti setelah 2 halaman kosong atau 50 lowongan.
5. Kalau LinkedIn/Indeed/Glassdoor kena challenge, 403, atau 429: JANGAN
   memaksa atau mengulang-ulang. LANJUT ke sumber API yang tidak diblokir:
   `python3 <skill>/scripts/fetch_jobs_api.py --keywords <kw> --location remote`
   (lihat `references/job-apis.md`), lalu gabungkan ke `Data/jobs.csv` dengan
   `scripts/upsert_job.py`. Kalau user mau solving challenge, dia bisa klik
   checkbox-nya lewat live browser.
6. Kirim ke user: ringkasan 5 teratas (company, role, lokasi, skor, tombol Apply)
   plus file `Data/jobs.csv` sebagai lampiran, dan sumber mana yang dipakai.

## 3. SHORTLIST

1. Tunggu user memilih lowongan (tombol Apply per lowongan atau perintah).
2. Simpan pilihan dengan `scripts/set_status.py --status shortlisted`.
3. Kalau user bilang "cari yang lain", lanjut SCAN dengan query berbeda.

## 4. PREPARE (bahan lamaran)

Lihat `references/materials.md`.

1. Baca `Master/resume.md` sebagai sumber kebenaran.
2. Buat `Applications/<Company>/`:
   - `resume_tailored.md` (urutan & penekanan disesuaikan role; data yang kurang
     ditandai `[PERLU ISI]`, tidak dikarang),
   - `cover_letter.md` (<400 kata),
   - `followup_email.md` (<100 kata).
3. Tandai status lowongan jadi `prepared` (`scripts/set_status.py`).
4. Kirim ringkasan singkat ke user: perusahaan, role, why-match, dan file mana
   yang terlampir.

## 5. APPLY (kirim lamaran)

Lihat `references/apply-flow.md` untuk langkah, mapping field, dan konfirmasi.

1. Buka URL lowongan lewat `browser_session.py` (profil persisten, lihat
   `references/browser-session.md`), pastikan halaman masih cocok dengan data
   lowongan.
2. Klik tombol Apply/Easy Apply, isi formulir **hanya** dari CV master,
   unggah `resume_tailored.md` bila ada kolom berkas.
3. Sebelum submit:
   - `apply_mode=confirm` (default): kirim screenshot + ringkasan, lalu **tunggu**
     persetujuan user (tombol Setujui/Batal). Submit hanya setelah disetujui.
   - `apply_mode=auto`: submit langsung, patuh `daily_cap`, delay antar aksi.
4. Catat hasil di `Data/applications.csv` dan `submission_receipt.md`
   (waktu, URL, channel, screenshot, status), lalu `set_status.py --status applied`.
5. HENTI dan lapor ke user bila kena captcha/challenge, kode 999/403/429, login
   kedaluwarsa, atau lowongan sudah ditutup. Jangan ulangi berkali-kali.

## 6. TRACK (lacak)

- Status lowongan: found -> shortlisted -> prepared -> applied -> interview |
  rejected | skipped.
- Semua perubahan status lewat `scripts/set_status.py`.
- `scripts/daily_summary.py` menulis `Summaries/daily_<tanggal>.md`.

## 7. SUMMARY (ringkasan)

Jalankan `scripts/daily_summary.py`, kirim ringkasannya (maks ~15 baris) ke user,
lalu lampirkan file ringkasannya.

## Aturan browser (WAJIB)

- LinkedIn **tidak boleh** diakses dengan raw fetch/curl (balas kode 999).
- Pakai sesi login milik user sendiri (storage state), delay human-like,
  jeda 20 detik antar halaman. Jangan pakai proxy/rotasi IP.
- Jangan bypass captcha atau-verifikasi. Kalau kena, berhenti dan lapor.
- Satu lowongan satu URL; jangan apply dua kali ke lowongan yang sama.

## Protokol frame (live view user)

Supaya user bisa melihat dan mengambil alih browser:
1. Sebelum browsing, tulis `Data/frame_status.json` (JSON: goal, url, step, caption).
2. Setelah tiap langkah penting, tulis ulang `frame_status.json` dengan step
   terbaru dan simpan screenshot viewport ke `Data/frame_latest.png`.
3. File di `Data/` ikut terbaca bot sebagai live frame untuk user.

## Kontrak output ke user (WAJIB)

- Bahasa Indonesia, ringkas, mobile-first. Tanpa tabel markdown lebar.
- Bentuk: `Ringkasan` (1-3 baris) -> `Detail` (bullet maks 6) -> `Aksi` (tombol).
- Maksimal 1200 karakter di chat. Detail panjang, tabel, atau daftar panjang
  dikirim sebagai FILE (CSV/MD), bukan dump teks.
- Tulis file ke `/workspace/output/` supaya bot bisa meneruskannya ke Telegram.

## Guardrail

- Jangan mengarang lowongan, gaji, kontak, atau link lamaran.
- Jangan isi field yang datanya tidak ada; tandai `[PERLU ISI]` dan sebut di ringkasan.
- Jangan kirim lamaran tanpa persetujuan saat mode confirm.
- Jangan apply lebih dari `daily_cap` per hari pada mode auto.
- Jangan bocorkan cookie, token, atau data pengguna lain ke percakapan.

## Peta file

```text
Get a Job/
├── Master/resume.md, Master/portfolio.md
├── Data/profile.json, Data/jobs.csv, Data/applications.csv
├── Data/frame_status.json, Data/frame_latest.png
├── Applications/<Company>/{resume_tailored.md,cover_letter.md,followup_email.md,submission_receipt.md}
└── Summaries/daily_YYYY-MM-DD.md
```

Skrip: `scripts/init_workspace.py`, `scripts/upsert_job.py`, `scripts/set_status.py`,
`scripts/daily_summary.py`, `scripts/score_job.py`.
Referensi: `references/linkedin-search.md`, `references/scoring.md`,
`references/apply-flow.md`, `references/materials.md`, `references/data-schemas.md`.

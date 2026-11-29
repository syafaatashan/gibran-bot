# Alur Apply Lowongan LinkedIn

Dokumen ini untuk agen cloud yang menjalankan browser Playwright. Modul di container
hanya menyusun rencana; eksekusi browser tetap di sandbox agen.

## 0. Cek sebelum mulai

- Lowongan ada di Data/jobs.csv dengan company + role + url yang sama.
- Mode apply diambil dari Data/profile.json: apply_mode = confirm atau auto.
- Daily cap diambil dari Data/profile.json: daily_cap.
- Lamaran hari ini dihitung dari Data/applications.csv (submitted_at berisi tanggal hari ini).
- Master/resume.md harus sudah terisi. Kalau masih bertanda "belum diisi", berhenti
  dan minta user mengisinya lebih dulu. Jangan apply dengan CV kosong.

## 1. Buka lowongan

1. Navigasi ke url lowongan dari Data/jobs.csv.
2. Tunggu halaman selesai dimuat, delay 3-8 detik sebelum aksi berikutnya.
3. Periksa tiga hal:
   - Lowongan masih dibuka (bukan "This job is no longer available").
   - Sesi login masih valid (bukan halaman login).
   - Tombol apply ada dan bisa diklik.

## 2. Cocokkan dengan baris tracker

Cocokkan company + role lowongan dengan baris di Data/jobs.csv (case-insensitive,
spasi dirapikan). Kalau tidak cocok, jangan apply: catat di notes dan lanjutkan
lowongan berikutnya.

## 3. Tombol apply

| Jenis lowongan | Jalur |
|---|---|
| Easy Apply | Tombol di halaman LinkedIn, form singkat 1-3 halaman |
| Apply on site | Pindah ke situs perusahaan, isi form atau kirim email ke alamat karier |
| Hanya surel | Kirim email ke alamat karier dari halaman lowongan, lampirkan CV |

Untuk Apply on site dan jalur surel, tetap buat submission_receipt.md agar status
terlacak di Data/applications.csv.

## 4. Mapping field form ke sumber data

| Field di form | Sumber data |
|---|---|
| Full name | Data/profile.json: full_name |
| Email | Data/profile.json: email |
| Phone | Data/profile.json: phone |
| City / Location | Data/profile.json: location |
| LinkedIn | Master/portfolio.md |
| Website / Portfolio | Data/profile.json: portfolio[] |
| Resume / CV upload | Master/resume.md dan file CV asli bila ada di workspace |
| Years of experience | Master/resume.md bagian pengalaman |
| Skills | Master/resume.md bagian skills |
| Education | Master/resume.md bagian pendidikan |
| Cover letter / Additional | Applications/<Company>/cover_letter.md |
| Salary expectation | Data/profile.json: targets.min_salary dan targets.currency |
| Current company | Master/resume.md, hanya bila tercantum |
| Notice period / Start date | Master/resume.md, tandai [PERLU ISI] bila tidak ada |

## 5. Aturan mengisi field

- Isi form hanya dari data CV dan profil. Tidak boleh mengarang angka, nama
  perusahaan lama, gelar, atau pengalaman.
- Field yang datanya tidak ada: biarkan kosong, catat nama field-nya di notes
  lowongan, dan tandai [PERLU ISI] di materi yang relevan.
- Unggahan berkas: pakai file CV asli yang ada. Kalau hanya ada resume.md, jangan
  membuat berkas palsu; tandai [PERLU ISI - lampirkan file CV].
- Jangan pernah melewati captcha atau menyelesaikan verifikasi identitas.

## 6. Review

1. Screenshot halaman (frame_latest.png).
2. Cek ulang field wajib: nama, email, telepon, lokasi, berkas CV, dan pertanyaan
   wajib lain yang punya jawabannya.
3. Mode confirm: kirim ringkasan ke user, lalu tunggu persetujuan.
4. Mode auto: lanjut ke submit bila kuota harian masih aman.

## 7. Protokol konfirmasi

Mode confirm (default):

- Isi form sampai halaman review, lalu berhenti. Jangan klik tombol submit.
- Kirim ke user: nama perusahaan, role, url, match_score, daftar field yang diisi,
  field yang dikosongkan, dan file CV yang dilampirkan.
- Tunggu jawaban user. Tanpa persetujuan eksplisit, tidak ada submit.

Mode auto:

- Submit langsung selama lamaran hari ini masih di bawah daily_cap.
- Tetap kirim ringkasan singkat per lowongan yang sudah dikirim.
- Hentikan seluruh sesi saat muncul captcha, challenge, 429, 403, atau 999.

## 8. Aturan jeda

- 3-8 detik antar aksi di dalam form (klik, ketik, pilih).
- 20 detik antar lowongan.
- Jeda panjang 40-60 detik setiap 2-3 lowongan.
- Screenshot diambil setiap langkah penting supaya ada bukti saat lowongan gagal.

## 9. Bukti: submission_receipt.md

Setiap lowongan yang dikirim menghasilkan berkas ini di
Applications/<Company>/submission_receipt.md:

~~~markdown
# Bukti Lamaran - PT Contoh

- Posisi: Data Analyst
- Lowongan: https://www.linkedin.com/jobs/view/111
- Channel: linkedin
- Mode: confirm
- Waktu submit: 2026-01-31T09:12:00+00:00
- Status: applied
- Screenshot: frame_latest.png
- Field dikosongkan: years of experience
- Catatan: Easy Apply, 2 halaman form
~~~

Isi minimal: waktu submit, url lowongan, channel, status, nama file screenshot,
dan catatan field yang tidak bisa diisi. Jangan tempelkan kredensial apa pun di
berkas ini.

## 10. Update tracker

Setelah submit berhasil:

~~~text
python scripts/set_status.py <root> --company "PT Contoh" --role "Data Analyst" \
  --status applied --channel linkedin --notes "Easy Apply, receipt tersimpan"
~~~

Kalau satu perusahaan punya beberapa posting dengan posisi yang sama, tambahkan
--url agar hanya posting yang benar-benar dilamar yang berubah status:

~~~text
python scripts/set_status.py <root> --company "PT Contoh" --role "Data Analyst" \
  --url "https://www.linkedin.com/jobs/view/111" --status applied --channel linkedin
~~~

Status lain yang dipakai:
- prepared: materi lamaran sudah dibuat, belum dikirim.
- interview: perusahaan memberi jadwal interview.
- rejected: perusahaan menolak lewat status di platform atau email.
- skipped: lowongan dilewati karena alasan yang tercatat di notes.

## 11. Kasus gagal

| Kasus | Tanda | Tindakan |
|---|---|---|
| Form berubah | Field tidak ditemukan atau tombol hilang | Screenshot, catat di notes, tandai skipped, jangan ulangi |
| Sesi login habis | Halaman login muncul | Berhenti, lapor ke user, jangan login sendiri |
| Limit apply | Pesan batas lamaran LinkedIn | Hentikan sisa sesi, catat, lapor ke user |
| Lowongan ditutup | "no longer available" | Tandai rejected atau skipped, jangan apply ulang |
| Captcha atau challenge | Kotak verifikasi muncul | Berhenti, screenshot, lapor ke user |
| Error server | Halaman 500 atau blank | Retry satu kali setelah jeda panjang, lalu berhenti |

## 12. Stop conditions

Sesi dihentikan dan user diberi tahu saat muncul salah satu tanda berikut:
captcha, challenge, kode 999, 429, 403, permintaan verifikasi identitas, atau
pesan login yang berulang. Setelah berhenti, simpan lowongan yang sudah terkumpul
dan lanjutkan setelah user membuka sesi login lagi.

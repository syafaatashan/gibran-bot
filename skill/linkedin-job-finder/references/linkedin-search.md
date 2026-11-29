# Pencarian Lowongan di LinkedIn

Cara memindai lowongan LinkedIn memakai browser Playwright yang tersedia di sandbox
agen MiniMax. Modul di container tidak memanggil LinkedIn langsung: agen cloud
menjalankan browser, lalu hasilnya ditulis ke Data/jobs.csv lewat upsert_job.py.

## 1. Prasyarat

- Browser Playwright/Chromium hidup di sandbox agen, bukan di container bot.
- Sesi login user dipakai lewat storageState. Jangan meminta password user ke chat.
- Satu sesi pemindaian memakai satu konteks browser, lalu ditutup setelah selesai.
- Semua keputusan berhenti (stop) diambil agen, bukan oleh skrip di container.

## 2. Pola URL

Pola dasar pencarian lowongan:

~~~text
https://www.linkedin.com/jobs/search/?keywords=<query>&location=<lokasi>
~~~

Parameter yang dipakai:

| Parameter | Isi | Catatan |
|---|---|---|
| keywords | query URL-encoded | spasi jadi + atau %20 |
| location | kota/negara URL-encoded | "Jakarta", "Indonesia", "Remote" |
| f_TPR | r604800 | lowongan 7 hari terakhir (604800 detik = 7 hari) |
| f_E | 1 | hanya lowongan remote |
| f_JT | C / P / K / J | full-time / part-time / contract / internship |
| start | 25 | halaman kedua dan seterusnya (offset 25 per halaman) |

Contoh URL target:

~~~text
https://www.linkedin.com/jobs/search/?keywords=data+analyst&location=jakarta&f_TPR=r604800&f_JT=C
https://www.linkedin.com/jobs/search/?keywords=data+analyst&location=indonesia&f_TPR=r604800&f_E=1
https://www.linkedin.com/jobs/search/?keywords=business+analyst&location=jakarta&f_TPR=r604800&start=25
~~~

Filter seniority (f_Seniority) sering mengembalikan hasil kosong, jadi lebih baik
memakai query variatif dan memeriksa chip filter yang benar-benar tampil di halaman.
Kalau memakai filter, verifikasi chip aktif lewat DOM, bukan lewat asumsi.

## 3. Query cheat sheet

Ganti-ganti query per sesi, jangan hanya satu query:

| Query | Tujuan |
|---|---|
| "<role> <kota>" | lowongan inti di lokasi target |
| "<role> remote Indonesia" | variasi remote lintas kota |
| "<role> <industri>" | variasi industri, mis. "data analyst fintech" |
| "<role> lowongan" | variasi bahasa Indonesia |
| "<role> site:company careers" | fallback ke halaman karier perusahaan |
| "<role> <kota> fresh graduate" | variasi seniority awal karier |

Fallback "site:company careers" dipakai kalau LinkedIn tidak menampilkan lowongan
tersebut: ambil langsung dari halaman karier resmi perusahaan (mis. careers.perusahaan.com).
Sumber tetap dicatat "linkedin" atau nama situs perusahaan pada kolom source.

## 4. Ekstraksi

Selector yang dipakai (LinkedIn sering mengganti markup, jadi gagalkan gracefully):

| Data | Selector |
|---|---|
| Judul role | .base-search-card__title |
| Perusahaan | .base-search-card__subtitle atau .base-search-card__subtitle-link |
| Lokasi | .base-search-card__location |
| Tautan lowongan | a.base-card__full-link atau a.base-search-card__link |
| Waktu posting | time atau .job-search-card__listdate |
| Flag remote | chip "Remote" pada .base-search-card__metadata atau .job-search-card__metadata |

Contoh ekstraksi di dalam browser agen:

~~~javascript
const cards = await page.$$eval('.base-card, .job-search-card', (nodes) =>
  nodes.map((node) => {
    const read = (sel) => {
      const el = node.querySelector(sel);
      return el ? el.innerText.trim() : '';
    };
    const link = node.querySelector('a.base-card__full-link, a.base-search-card__link');
    const url = link ? link.href.split('?')[0] : '';
    const meta = read('.base-search-card__metadata') || read('.job-search-card__metadata');
    return {
      role: read('.base-search-card__title'),
      company: read('.base-search-card__subtitle'),
      location: read('.base-search-card__location'),
      url: url,
      posted_at: read('time') || read('.job-search-card__listdate'),
      metadata: meta,
      is_remote: meta.toLowerCase().includes('remote'),
    };
  }),
);
~~~

Field wajib untuk setiap lowongan: company, role, location, url, posted_at (kalau ada),
serta flag remote dari metadata. Yang tidak terbaca diisi kosong, bukan ditebak.

## 5. Strategi anti-bot yang SAH

- Pakai sesi login user (storageState), bukan profil anonim yang baru.
- Viewport 1280 x 900, locale id-ID, timezone lokal user.
- Delay human-like 3-8 detik antar aksi (klik, ketik, scroll).
- Jeda 20 detik antar halaman, jeda panjang tiap 2-3 halaman.
- Retry dengan backoff, maksimum 2 kali, jeda memanjang tiap retry.
- JANGAN memakai fetch/curl mentah ke domain LinkedIn: jawabannya 999.
- JANGAN memakai proxy, rotasi IP, atau menyamar user-agent.
- JANGAN mengerjakan atau memasang captcha.

## 6. Pagination

- Halaman berikutnya memakai &start=25, lalu 50, 75, dan seterusnya.
- Berhenti bila dua halaman berturut-turut kosong, atau sudah 50 lowongan terkumpul.
- Berhenti juga bila waktu sesi sudah melewati batas (misal 15 menit aktif).

## 7. Saat kena blokir

Tanda-tandanya: kode 999, 403, 429, halaman challenge, permintaan verifikasi, atau
munculnya formulir login di tengah sesi.

Tindakan:
1. Berhenti. Jangan mengulangi halaman yang sama.
2. Simpan screenshot (frame_latest.png) dan catat URL halaman saat itu.
3. Laporkan ke user: jam berapa, URL, tanda yang muncul, dan berapa lowongan yang
   sudah terkumpul.
4. Simpan lowongan yang sudah terkumpul; sesi berikutnya boleh dilanjutkan dari
   titik yang sama setelah user membuka sesi login lagi.

## 8. Output

- Simpan tiap lowongan lewat upsert_job.py. Dedupe company+role+url ditangani skrip.
- Isi match_score dengan hasil score_job.py, atau kosongkan bila profil belum siap.
- Kirim ringkasan 5 lowongan teratas ke Telegram (nama perusahaan, role, lokasi, skor, URL).
- Jalankan daily_summary.py untuk rekap harian.
- Tulis ringkasan ke Summaries/daily_<tanggal>.md.

## 9. Checklist sebelum selesai

- [ ] Semua lowongan hasil simpan punya company, role, location, url.
- [ ] Tidak ada baris ganda untuk company+role+url yang sama.
- [ ] Lowongan di luar 7 hari terakhir dibuang atau ditandai di notes.
- [ ] Tidak ada captcha yang diselesaikan paksa.
- [ ] Sesi browser ditutup setelah pemindaian selesai.

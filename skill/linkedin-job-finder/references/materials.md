# Materi Lamaran

Semua materi dibuat dari Master/resume.md dan Data/profile.json. Prinsip tunggal:
tidak mengarang. Data yang kurang ditandai [PERLU ISI], bukan diisi karangan.

## 1. resume_tailored.md

Letak: Applications/<Company>/resume_tailored.md (nama folder pakai spasi diganti
underscore, mis. PT_Contoh).

Struktur:

~~~markdown
# Nama Lengkap

Headline satu baris | Kota | email | telepon | tautan

## Ringkasan
Dua sampai tiga baris yang menyebut fokus pengalaman dan tahun relevan.

## Pengalaman
### Jabatan - Perusahaan (YYYY-MM s.d. YYYY-MM atau Sekarang)
- Satu bullet per tanggung jawab, pakai kata kerja aktif dan angka nyata.
- Sertakan hanya pengalaman yang relevan dengan lowongan.

## Pendidikan
### Jenjang - Institusi (YYYY-MM)
- Degree, bidang studi, catatan akademik kalau relevan.

## Skills
- Dua kelompok skill yang relevan dengan lowongan, diambil dari resume master.

## Tautan
- Portfolio / GitHub / website
~~~

Aturan isi:
- Ambil isi dari Master/resume.md; jangan menambah pengalaman, sertifikat, atau proyek
  yang tidak ada di sana.
- Pindahkan bagian yang relevan ke atas, boleh membuang yang tidak relevan, tapi
  jangan menambah fakta baru.
- Penomoran tanggal memakai YYYY-MM.
- Maksimal sekitar dua halaman; bagian yang dipangkas boleh dicatat di footer sebagai
  "Ringkasan tersedia atas permintaan".
- Data yang tidak ada ditulis [PERLU ISI], misalnya [PERLU ISI - nama lengkap].
- Jangan sertakan foto, tanda tangan digital, atau data pribadi yang tidak relevan
  (misalnya nomor KTP, tanggal lahir, status pernikahan).

## 2. cover_letter.md

Letak: Applications/<Company>/cover_letter.md. Panjang maksimal 400 kata.

Struktur: satu blok alamat, salam, lalu empat paragraf.

1. Hook: alasan melamar perusahaan ini, spesifik pada produk, layanan, atau
   lowongan yang bisa dibaca dari halaman lowongan.
2. Cocok: kaitkan kebutuhan tim dengan pengalaman yang benar-benar ada di CV.
3. Bukti: satu contoh hasil konkret (angka dari CV, misalnya penghematan waktu atau
   jumlah laporan yang dirapikan).
4. Ajakan: ajakan untuk langkah berikutnya, singkat dan tanpa tekanan.

Aturan:
- Dilarang klaim yang tidak ada di resume, misalnya "tim saya" atau "memimpin
  tim besar" kalau tidak pernah ada.
- Satu halaman, tanpa bullet kalau memang tidak perlu.
- Tulis dalam Bahasa Indonesia yang natural, bukan terjemahan kaku.
- Tandai [PERLU ISI] bila ada bagian yang menunggu data user.

Contoh kerangka:

~~~markdown
Yth. Tim Rekrutmen PT Contoh

Dengan hormat,

Saya melamar posisi Data Analyst di PT Contoh karena... [PERLU ISI - alasan
spesifik]

Pengalaman saya di... [cocok dengan kebutuhan tim]

Saat menangani laporan..., hasilnya...

Saya lampirkan resume saya dan siap berdiskusi lebih lanjut.

Hormat saya,
[Nama Lengkap]
[PERLU ISI - kontak]
~~~

## 3. followup_email.md

Letak: Applications/<Company>/followup_email.md. Panjang maksimal 100 kata.
Kirim 5-7 hari setelah lamaran bila belum ada balasan.

Struktur:

~~~markdown
Subjek: Follow-up lamaran Data Analyst - [Nama Lengkap]

Halo Tim Rekrutmen PT Contoh,

Saya menulis untuk menanyakan perkembangan lamaran saya atas posisi Data
Analyst yang saya kirimkan pada [tanggal].

Saya masih tertarik dan siap melakukan langkah berikutnya bila diperlukan.

Terima kasih,
[Nama Lengkap]
[email] | [telepon]
~~~

Aturan:
- Subjek menyebut posisi dan nama pelamar.
- Isi maksimal tiga kalimat, tanpa mengulang isi resume.
- Jangan mengirim bila lamaran memang belum terkirim.
- Jangan menjanjikan waktu yang tidak bisa dijanjikan.

## 4. Aturan bahasa Indonesia

- Pakai kata kerja aktif: "menganalisis", "menyusun", "memperbaiki", bukan
  "dapat melakukan analisis".
- Kalimat pendek, maksimal sekitar 25 kata per kalimat.
- Angka dan satuan format Indonesia: Rp5 juta, 3 tahun, 20 persen, 12 Mei 2026.
- Selalu pakai "Anda" saat bicara ke user maupun perekrut; jangan berganti ke "kamu".
- Jangan pakai emoji di materi formal.
- Hindari kalimat kosong: "Saya passionate dengan data dan selalu kerja keras"
  tidak pernah dipakai.
- Hindari frasa yang berbau mesin: "game-changer", "revolutionary", "leverage
  synergies", "proven track record", "passionate about", "cutting-edge".
- Istilah teknis boleh dipakai apa adanya (Python, SQL, Power BI) karena itu memang
  nama alat, bukan berlebihan.
- Satu istilah, satu bentuk: pilih "resume" atau "CV", jangan campur.
- Jangan mengulang kata yang sama dalam dua paragraf berturut-turut.

## 5. Checklist sebelum materi dikirim

- [ ] Semua isi berasal dari Master/resume.md atau Data/profile.json.
- [ ] Tidak ada skill, angka, atau pengalaman yang dikarang.
- [ ] Semua data kurang ditandai [PERLU ISI].
- [ ] cover_letter.md di bawah 400 kata, followup_email.md di bawah 100 kata.
- [ ] Nama perusahaan dan posisi sesuai dengan baris Data/jobs.csv.
- [ ] Bahasa Indonesia natural, tanpa frasa berbau mesin.

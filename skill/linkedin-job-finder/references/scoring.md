# Rubrik Penilaian Lowongan (match_score 1-5)

Skor dihitung oleh scripts/score_job.py dari Data/profile.json. Nilai ini dipakai
untuk urutan di ringkasan harian, bukan vonis akhir: user tetap yang memutuskan.

## 1. Arti skor

| Skor | Arti | Gambar tipikal |
|---|---|---|
| 5 | Semua cocok | role, lokasi, seniority, gaji, dan industri sesuai target |
| 4 | Cocok kuat | role dan lokasi cocok, satu kriteria netral atau sedikit meleset |
| 3 | Sebagian | role cocok sebagian, lokasi jauh tapi remote_ok masih terbuka |
| 2 | Lemah | hanya satu sinyal yang cocok, sisanya tidak mendukung |
| 1 | Tidak cocok | role beda total atau lokasi mustahil |

Skor 1 dipakai juga saat hard_fail = true.

## 2. Hard filter (hard_fail)

Dua kondisi yang langsung membuat lowongan tidak layak, apa pun nilai lain:

1. Role sama sekali tidak cocok: tidak ada kesamaan kata dengan targets.roles,
   dan keyword lowongan tidak ada yang cocok dengan skill profil.
2. Lokasi tidak cocok: lokasi di luar targets.locations, tipe bukan remote,
   dan remote_ok = false.

Lokasi yang gagal saat remote_ok = true bukan hard_fail, hanya menurunkan skor,
karena user masih mungkin bernegosiasi atau bekerja remote penuh.

## 3. Bobot sinyal

Implementasi score_job.py memakai basis 3.0 lalu menjumlahkan bobot berikut.

| Sinyal | Nilai | Keterangan |
|---|---|---|
| role | +1.0 | role sama persis atau salah satu berisi yang lain ("senior data analyst") |
| role | +0.6 | ada satu kata kunci yang sama dengan target role |
| role | +0.4 | keyword lowongan cocok dengan skill di Master/resume.md |
| lokasi | +1.0 | lokasi masuk daftar target, atau tipe remote/hybrid diterima |
| lokasi | -0.5 | lokasi di luar daftar target tetapi remote_ok = true |
| seniority | +0.5 | sama dengan targets.seniority |
| seniority | +0.25 | mendekati target, mis. "mid" vs "middle" |
| seniority | -0.5 | berbeda dari target |
| gaji | +0.5 | di atas targets.min_salary |
| gaji | -0.5 | di bawah targets.min_salary |
| industri | +0.5 | sesuai targets.industries |
| seniority, gaji, industri | 0 | datanya belum ada, jadi tidak dihukum |

Ambang konversi dari skor mentah ke angka 1-5:

| Skor mentah | Hasil |
|---|---|
| >= 5.5 | 5 |
| >= 4.2 | 4 |
| >= 2.8 | 3 |
| >= 1.4 | 2 |
| di bawahnya | 1 |

Hard_fail selalu menghasilkan skor 1.

## 4. Cara menulis alasan

Alasan ditulis singkat, satu kalimat per sinyal, Bahasa Indonesia, dan menyebut
fakta yang dibaca dari lowongan atau profil.

Baik:
- "role 'Data Analyst' cocok dengan target 'Data Analyst'"
- "lokasi 'Jakarta' ada di daftar target"
- "gaji di bawah minimum target"

Buruk:
- "Lowongan ini sangat cocok sekali untuk Anda, luar biasa!" (tidak ada fakta)
- "Anda pasti akan diterima, ini kesempatan emas" (tidak ada fakta di dalamnya)
- Menyertakan email, nomor telepon, atau data pribadi lain dari profil.

Aturan tambahan:
- Maksimal lima alasan, urutan mengikuti sinyal: role, lokasi, seniority, gaji, industri.
- Kalau hard_fail, alasan pertama menyebut penyebabnya secara eksplisit.
- Alasan dipakai apa adanya di pesan Telegram; tidak perlu ditulis ulang.

## 5. Tie-break

Lowongan dengan skor sama diurutkan dengan:
1. date_found terbaru lebih dulu.
2. id lebih besar lebih dulu (J-0010 lebih dulu dari J-0009).
3. Setelah itu tidak ada aturan lain; urutannya stabil dan bisa diulang.

## 6. Lowongan yang tidak disimpan

Jangan simpan lowongan yang:
- Scam: meminta uang muka, transfer biaya, memakai email domain acak, memakai
  judul "Executive" tanpa deskripsi, menawarkan gaji implausibel untuk level-nya.
- Duplikat: company + role + url sama persis dengan yang sudah ada.
- Lokasi remote tidak sesuai: menawarkan remote tetapi lokasi jauh dari target,
  atau meminta relokasi tanpa catatan jelas.
- Di luar masa berlaku: lebih tua dari 30 hari dan tanpa lowongan serupa yang baru.

Lowongan yang bermasalah tetap boleh dicatat di Data/jobs.csv dengan status
skipped dan notes yang menjelaskan alasannya, supaya tidak dicari ulang.

## 7. Contoh keluaran

~~~json
{
  "score": 4,
  "reasons": [
    "role 'Data Analyst' cocok dengan target 'Data Analyst'",
    "lokasi 'Jakarta' ada di daftar target",
    "seniority 'mid' cocok dengan target",
    "gaji di bawah minimum target",
    "industri tidak terverifikasi"
  ],
  "hard_fail": false
}
~~~

Pesan ke user cukup satu kalimat per lowongan, contoh:
"PT Contoh - Data Analyst, Jakarta, skor 4. Alasan: role dan lokasi cocok, gaji
di bawah minimum target."

# Laporan QA independen — Bot Gibran.ai (mode cloud-agent)

- **Tanggal uji:** 2026-11-28 (22:56 – 23:2x WITA / 14:56 – 15:2x UTC)
- **Target live:** `https://http--gibran-bot--t2lhy99dxnfp.code.run` (Northflank, service `gibran-bot`)
- **Repo:** `E:/Minimax Code/Minimax-Cloud/bot-workspaces/deploy/gibran-bot-src` (Node v24.16.0, ESM, zero dependency)
- **Pemeriksa:** QA independen (agent `gibran-rd-qa`). Tidak mengubah kode produk.
- **Ruang lingkup:** 10 kriteria matriks E2E. Bot diuji pada chat Telegram nyata `6473032931`.

> **Kebijakan redaksi.** Tidak ada token/secret yang dicetak di laporan ini. `OPS_TOKEN` dibaca dari file lokal saat runtime dan tidak pernah ditampilkan. Token live view disensor (`token=5a17…2c32`). Snapshot a11y Telegram sempat memuat tautan ber-token; seluruh `token=...` pada `docs/evidence/tg-snapshot-*.txt` dan `nf_logs.txt` **sudah disensor** menjadi `token=<redacted>` (verifikasi akhir: 0 kemunculan token di `docs/qa-report.md` dan 0 di file bukti).

---

## 1. Ringkasan skor

| # | Kriteria | Status | Bukti singkat |
|---|----------|--------|----------------|
| 1 | Regresi lokal (integration + rotation-context) | **PASS** | `integration.mjs` 7 pass / 0 fail; `rotation-context.mjs` 13 pass / 0 fail |
| 2 | Uji unit worker (7 suite) | **PASS** | 271 pemeriksaan lolos, 0 gagal, 1 SKIP |
| 3 | Live: `/health`, `/ready`, `/ops/pool`, `/ops/users` | **PASS** |-chain 1365, dead 1 stabil, user 6473032931 mode confirm |
| 4 | Telegram `/help` → 6 tombol inline | **PASS** | 6 tombol pada pesan 22:59 + `tg-01-help-inline-buttons.png` |
| 5 | Tombol "Browser live" → live view ter-render | **PASS** | judul + badge + 4 tombol + area frame, `tg-03-liveview-render.png` |
| 6 | Mode → Auto submit → kembali confirm | **PASS** | `/ops/users` mode auto (23:06) → confirm (23:07) |
| 7 | `/status` → jawaban ringkas | **PASS** | 539 karakter, 2 baris ringkasan + lampiran |
| 8 | Rotasi akun + kontinuitas konteks | **PASS** | `konteks dipindah Account 1983 -> Account 2034 (9 pesan, brief 6406 char)` |
| 9 | Error scan log 400 baris | **PARTIAL** | Jendela `/ops/logs` hanya 33 baris (reset tiap restart); scan penuh via log container 250 baris |
| 10 | File bridge: Drive + file masuk chat | **PASS** | 14 node di Drive; CSV & .txt masuk sebagai lampiran |

**Skor: 9 PASS, 1 PARTIAL, 0 FAIL, 0 BLOCKED.**

---

## 2. Bukti per kriteria

### K1 — Regresi lokal (PASS)

```
> node test/integration.mjs
[2026-11-28T14:57:42.849Z] pool dimuat: 365 akun
chain: 365 akun
PASS  IT1 pool termuat - 365 akun (slice aman index >= 1000)
PASS  IT2 akun aktif siap - Account 2989 agent 468270576050380
PASS  IT3 sesi dibuat - 468270228295928
PASS  IT4 turn menjawab - Sudah tersimpan. ✅ Kode uji baru: RAHASIA99069XYZ
[2026-11-28T14:57:57.174Z] rotasi akun -> Account 2990 (kredit 400)
PASS  IT5 rotasi ke akun lain - Account 2989 -> Account 2990
PASS  IT6 sesi baru dibuat - 468270896476393
PASS  IT7 konteks penanda terbawa - reply 977 char, export 4 pesan
=== RINGKASAN: 7 pass, 0 fail ===
```

```
> node test/rotation-context.mjs
=== JALUR A: session ownership denied (1406010061) ===
PASS  RC1 turn pertama dijawab - RAHASIA69333XYZ
PASS  RC2 error ownership terdeteksi - session_ownership_denied | postMessage HTTP 403 ... 1406010061
PASS  RC3 histori diekspor dari akun owner - 13 pesan, marker ada di histori: true
[2026-11-28T15:00:04.503Z] rotasi akun -> Account 2991 (kredit 400)
PASS  RC4 sesi baru dibuat di akun lain - Account 2990 -> Account 2991 / sesi 468270896476401
PASS  RC5 brief terisi dari histori - 13 pesan -> 2171 char
PASS  RC6 balasan sesi baru membawa marker - RAHASIA69333XYZ
=== JALUR B: fault kredit -> check-in -> rotasi -> migrasi (via server) ===
PASS  RC7 server hidup dalam mode cloud-agent - chain 365 akun
PASS  RC8 turn normal selesai di akun awal - Account 2986 | direct
PASS  RC9 hook /ops/lease menyalakan fault kredit - fault=credit
PASS  RC10 giliran selesai (rotasi atau check-in memulihkan kredit)
PASS  RC11 jalur sesuai harapan - kredit pulih via check-in, tanpa rotasi
PASS  RC12 konteks terbawa (marker di balasan) - KONTEKS6249XYZ
PASS  RC13 fault sudah dibersihkan
=== RINGKASAN: 13 pass, 0 fail ===
```

**Catatan kepatuhan pool.** Kedua suite memakai `accounts-slice.json` (365 akun, indeks ≥ 1000) dan data dir `.../relay-1900/data/int-slice` — bukan `/data` produksi. Akun yang di-refresh: Account 2986/2989/2990/2991 (semua di slice). Tidak ada refresh pada akun yang dipakai container.

### K2 — Uji unit worker (PASS)

```
> node test/format.mjs        -> format: 92 pemeriksaan lolos   (exit=0)
> node test/keyboard.mjs      -> keyboard: 20 pemeriksaan lolos (exit=0)
> node test/cloud-files.mjs   -> 23 pass, 0 fail (1 SKIP: CF23 listDrive live) (exit=0)
> node test/cloud-browser.mjs -> 35 pass, 0 fail (exit=0)
> node test/live-view.mjs     -> 19 pass, 0 fail (exit=0)
> node test/users.mjs         -> 27 pass, 0 fail (exit=0)
> node test/linkedin-plan.mjs -> 55 pass, 0 fail (exit=0)
```
Total **271 pemeriksaan lolos, 0 gagal, 1 SKIP**. `SKIP CF23` memang opsional (diaktifkan dengan `CLOUDFILES_LIVE=1`); jalur live digantikan uji K10 di bawah.

### K3 — Endpoint live (PASS)

```
> node test/e2e/ops-probe.mjs
HTTP codes: /health=200 /ready=200 /ops/state=200 /ops/pool=200 /ops/users=200 /ops/webhook=200 /ops/logs?limit=400=200
health: {"ok":true,"service":"gibran-bot","mode":"cloud-agent","mcode":"mcode","accounts":1365,
         "currentAccount":"Account 2034","sessions":1,"contextChars":20347,"uptimeSec":606}
ready:  {"ok":true,"mode":"cloud-agent","cloud":true,"telegram":true,"mcode":true,"agentCount":5,"bot":"@gibran_id_bot"}
state:  mode=cloud-agent chain=1365 current=Account 2034 sessions=1 lastError={"message":"","at":0}
  lease[6473032931] label=Account 2034 owner=Account 2034 session=468276714242271 path=resumed replyLen=665
pool:   {"ok":true,"total":1365,"dead":1,"expired":0,"valid":1364,"noToken":0,"currentIndex":51,
         "currentLabel":"Account 2034","leaseCount":0}
users:  {"ok":true,"users":[{"chatId":"6473032931","mode":"confirm","applyDailyCap":5,"appliedToday":0,"accountLabel":""}]}
webhook: url=https://.../tg/webhook pending=0 last_error=None
```
- `/ops/users` **tidak** membocorkan `viewToken` (field tidak ada di respons) — sesuai desain keamanan.
- `dead` = 1 stabil pada 4 sampel (15:00, 15:05, 15:13, 15:17 UTC) → **tidak naik**; `expired` = 0.

### K4 — `/help` menghasilkan 6 tombol inline (PASS)

Kirim `/help` lewat Telegram Web (22:59 lokal), bot membalas:
> "Saya **Gibran.ai**, asisten cari kerja. Yang bisa kamu pakai: Cari lowongan / Apply / CV / Status / Browser live / Mode … Perintah: /help /resume /scan /apply /dream /summary /status /browser /mode /stop"

Tombol inline yang ter-render (6, sesuai harapan):
`Cari lowongan` · `CV saya` · `Apply` · `Status` · `Browser live` · `Mode`

Bukti: `docs/evidence/tg-01-help-inline-buttons.png`, `docs/evidence/tg-snapshot-help.txt` (uid 6_48–6_53 dan 15_47–15_52).

### K5 — Tombol "Browser live" → live view ter-render (PASS)

Klik tombol `Browser live` (uid 15_51) pada 23:03 → bot membalas "Live view browser: <URL>" + tombol `Ambil alih`, `Kembali ke bot`, `Back`, `Reload`. URL dibuka di tab browser; hasil inspeksi DOM:

```
title:      "Gibran.ai - Live View Browser"
badge:      "Agen bekerja"
buttons:    ["Ambil alih","Kembali ke bot","Back","Reload","Kirim instruksi"]
frame img:  /browser/frame.jpg?token=<disensor>&t=
status:     "Klik langsung pada gambar untuk meneruskan klik ke browser cloud. Status terakhir: siap"
```
Bukti: `docs/evidence/tg-02-browser-live-click.png`, `docs/evidence/tg-03-liveview-render.png`.

**Catatan jujur:** `GET /browser/frame.jpg` mengembalikan **HTTP 202** (38 byte JSON) — artinya **belum ada frame aktif** saat pengujian (agen tidak sedang menjalankan browser). Jadi halaman & seluruh kontrol ter-render, tetapi area frame menampilkan placeholder, bukan piksel live. Lihat temuan S7.

### K6 — Mode apply: konfirmasi ↔ auto (PASS)

```
23:05  /mode  -> "Mode sekarang: konfirmasi." + tombol [Konfirmasi] [Auto submit]
23:06  klik "Auto submit" (uid 21_14)
       /ops/users -> {"chatId":"6473032931","mode":"auto","applyDailyCap":5,...}
       bot: "Mode auto submit aktif. Saya boleh mengirim lamaran sendiri, batas 5 per hari..."
23:07  klik "Konfirmasi" (uid 22_5)
       /ops/users -> {"chatId":"6473032931","mode":"confirm","applyDailyCap":5,...}
       bot: "Mode konfirmasi aktif. Saya siapkan lamaran dan menampilkan ringkasan plus screenshot..."
```
State akhir **sudah dikembalikan ke `confirm`** (terverifikasi ulang di snapshot 15:17 UTC). Bukti: `docs/evidence/tg-04-mode-auto.png`.

### K7 — `/status` menjawab ringkas (PASS)

```
23:10  /status -> 539 karakter:
"Status board-nya:
 * Lowongan aktif — 82 (73 perusahaan)
 81 new + 1 reviewing. Remote 18, onsite Makassar 4, sisanya butuh relokasi…
 * Sudah dilamar — 0
 Belum ada satu pun applied. Bukan belum_sempat: CV master lu belum masuk…
 … ada detail lain, tanya saya untuk sisanya."
```
Tidak ada *wall of text*; baris panjang dipangkas dengan penanda "`_… ada detail lain, tanya saya untuk sisanya._`". Tombol `Status` (uid 25_66) diproses log `update diterima, message=false callback=true` (15:13:59) dan membalas pada 23:14.

### K8 — Rotasi akun + kontinuitas konteks (PASS)

Bukti historis dari log runtime container (Northflank service logs, jendela 09:57–15:11 UTC):
```
[2026-11-28T10:35:14] turn gagal (credit_exhausted) -> check-in / rotasi / migrasi konteks
[2026-11-28T10:35:17] rotasi akun -> Account 2034 (kredit 8788)
[2026-11-28T10:35:27] konteks dipindah Account 1983 -> Account 2034 (9 pesan, brief 6406 char)
[2026-11-28T10:35:27] migrasiViaHistory: Account 1983 -> Account 2034 | ekspor 9 pesan | brief 6406 char | sesi baru 468207057891500
[2026-11-28T10:14:07] konteks dipindah Account 1983 -> Account 1983 (7 pesan, brief 6406 char)
[2026-11-28T08:56:35] rotasi akun -> Account 1983 (kredit 10500)
[2026-11-28T08:57:51] rotasi akun -> Account 2023 (kredit 8592)
```
→ Cocok persis dengan penanda historis yang diharapkan (**Account 1983 → Account 2034, ekspor 9 pesan, brief 6406 char**).

Bukti **live** pada sesi uji (bukan historis):
```
[2026-11-28T15:12:35.952Z] migrasiViaHistory: Account 2034 -> Account 2034 | ekspor 37 pesan | brief 6406 char | sesi baru 468274599129267
[2026-11-28T15:08:52.311Z] sesi tidak idle -> sesi baru 468276018557270 di Account 2034 (50 pesan, brief 6406 char)
lease[6473032931] label=Account 2034 owner=Account 2034 session=468276714242271 path=resumed
```
→ `lastPath` berubah `direct` → `resumed`, brief 6406 char tetap konsisten, dan balasan ke user masih membawa konteks lama ("Lowongan aktif — 82 (73 perusahaan)", "AMAGI", file CSV).

### K9 — Error scan (PARTIAL — jendela terbatas)

**Hambatan:** `/ops/logs` adalah ring buffer **di memori** (`src/log.mjs`, `BUFFER_MAX = 400`) dan **di-reset tiap container restart**. Saat diskret, isinya hanya **33 baris**, bukan 400. Karena container restart ~10–12× dalam jendela uji, jendela `/ops/logs` praktis hanya beberapa puluh baris.

Karena itu scan dilakukan pada **log runtime container via Northflank API** (jendela 250 baris, 09:57–15:11 UTC, `docs/evidence/nf_logs.txt`):

| Pola | `/ops/logs` (33 baris) | Log container (250 baris) |
|------|------------------------|---------------------------|
| `ERROR` | 0 | 5 |
| `exception` | 0 | 0 |
| `unhandled` | 0 | 0 |
| `gagal` | 3 | 18 |
| `fetch failed` | 0 | 2 |

Rincian 18 baris "gagal" (kelompok, tanpa token):
```
10x  [render] gagal tulis mcp.json: BOT_BROWSER_MCP=0        <- by-design (browser MCP dimatikan)
 3x  turn gagal (credit_exhausted) -> check-in / rotasi / migrasi konteks   <- jalur pemulihan
 3x  turn gagal (session_not_idle) -> check-in / rotasi / migrasi konteks   <- jalur pemulihan
 1x  cek check-in gagal: MM GET /minimax-cloud/api/v1/signin/status HTTP 401 {"error":"invalid access token"}
 1x  gagal cek webhook: setWebhook gagal: {... "bad webhook: Failed to resolve host ..."}
```
5 baris `ERROR`:
```
ERROR cloud chat 6473032931: fetch failed                       (2x, container restart di tengah turn)
ERROR cloud chat 6473032931: postMessage HTTP 409 ... session_not_idle
handleUpdate error: fetch failed
gagal cek webhook: setWebhook gagal: ... Failed to resolve host
cek check-in gagal: ... HTTP 401 invalid access token
```
Tidak ada `exception` maupun `unhandled` sama sekali. Semua baris tersebut recovering (rotasi / check-in / migrasi) kecuali dua evento `fetch failed` yang menggagalkan giliran — salah satunya terlihat oleh user di chat sebagai "⚠️ Gagal memproses: fetch failed" (21:16, sebelum jendela uji).

### K10 — File bridge: Drive → Telegram (PASS)

**(a) Isi Drive.** `src/cloud-files.mjs#listDrive` dipanggil dengan access token dari `accounts-full.json` (akun `Account 2034`) — **GET saja, tanpa refresh** (terverifikasi: `sisaDetik=10809`, tidak ada POST OAuth). 14 node:
```
Job_Listings.csv                   | text/csv           | 10354 B
linkedin_jobs_react_makassar.png   | image/png          | 47182 B
linkedin_profile_hadi.png          | image/png          | 57119 B
linkedin_home.png                  | image/png          | 148301 B
linkedin_jobs_react_clean.png      | image/png          | 226739 B
linkedin_job_detail.png            | image/png          | 182786 B
linkedin_05_frontend_makassar.png  | image/png          | 53589 B
linkedin_06_company_amagi.png       | image/png          | 486823 B
linkedin_04_react_makassar.png     | image/png          | 132208 B
linkedin_jobs_react_indonesia.json | application/octet-stream | 19423 B
linkedin_03_search_react_remote.png| image/png          | 164100 B
linkedin_jobs_search_react_indonesia.png | image/png    | 844692 B
linkedin_01_search_react_indonesia_viewport.png | image/png | 167677 B
linkedin_02_search_react_makassar.png | image/png      | 57753 B
```
Sampel 20 akun slice: 19 drive kosong, 1 berisi `kode_tersimpan.md` (file hasil uji lokal saya sendiri). → Hard refresh pada akun produksi **tidak** terjadi.

**(b) File masuk chat Telegram.** Setelah pesan "kirim file CSV lowongan ke sini ya" (23:11), bot membalas 23:12 "Beres, file-nya udah gue kirim … `Job_Listings.csv` — 82 lowongan, 73 perusahaan". Inspeksi DOM menemukan elemen lampiran sungguhan (`class="file-title"`, di luar `.message-text`):
```
Job_Listings.csv | Dream_Companies.csv | Job_Listings (1).csv | search_config.csv | Job_Listings (2).csv
jawaban-lengkap.txt   (dokumen, 1.5 KB -> 2.3 KB)
```
plus **19 gambar** ter-render di chat (`linkedin_*.png`, dsb.). → Kriteria "minta file → dokumen masuk" dan "minta gambar → foto masuk" **terverifikasi**.

---

## 3. Temuan per severity

| Sev | Temuan | Dampak | Bukti |
|-----|--------|--------|-------|
| **S1** | **Container restart sering (~10–12× dalam 5 jam)** — semua *graceful* (`Process terminated with exit code 0`, 11/11), tanpa OOM, tanpa exit non-zero → pola **rollout/deploy**, bukan crash | Buffer log `/ops/logs` ke-reset tiap restart (diagnostik nyaris tak berguna); 2 giliran hilang (`fetch failed`); satu `Gagal memproses: fetch failed` terlihat user | `docs/evidence/nf_logs.txt`; 12 `Starting container entrypoint` / 13 `SIGTERM` |
| **S2** | **Callback tombol inline bisa hilang** — `turn gagal (session_not_idle)` saat tombol ditekan; dipulihkan migrasi konteks, tapi **user tidak menerima balasan** | Tombol Mode/Status kadang "sunyi" | log 15:11:45 & 15:13:59; pesan "Gagal memproses" pernah tampil di chat |
| **S3** | **Jendela 503** — seluruh endpoint ops `"no healthy upstream"` (23:04–23:05 lokal) | Saat container turun, klik tombol inline hilang tanpa umpan balik ke user | probe: `/health=503 /ready=503 /ops/*=503` |
| **S4** | `/ops/logs` hanya ring buffer memori 400 baris, hilang saat restart | Error scan hanya mencakup sebagian kecil histori; sulit investigasi insiden | `src/log.mjs:1-14`; `/ops/logs` hanya 33 baris saat dicek |
| **S5** | `[render] gagal tulis mcp.json: BOT_BROWSER_MCP=0` muncul **10×** | Harmless (fitur dimatikan sesuai desain) tapi mencemari log dengan kata "gagal" | `docs/evidence/nf_logs.txt` |
| **S6** | `setWebhook gagal: Failed to resolve host` (14:48:32) saat boot | Webhook sempat tidak terdaftar saat DNS gagal;lalu `webhook siap: callback_query aktif` setelahnya | log container |
| **S7** | `/browser/frame.jpg` → **HTTP 202** (belum ada frame aktif) | Live view tampil penuh tapi area frame kosong; perlu alur "mulai sesi browser" agar ada piksel | `docs/evidence/tg-03-liveview-render.png` |
| **S8** | 1 akun `dead` / 1365, `expired` 0, `valid` 1364, stabil di 4 sampel | Tidak ada tren kematian akun | `/ops/pool` × 4 |

---

## 4. Belum terverifikasi (beserta alasannya)

| Item | Alasan |
|------|--------|
| Submit lamaran sungguhan ke perusahaan (jalur apply end-to-end) | Memerlukan CV master + Persetujuan eksplisit;menyentuh ATS asli. Yang diuji: **perubahan mode** (auto/confirm) dan tombol, bukan submit nyata |
| Klik pada live view → agen bereaksi | Saat pengujian tidak ada sesi browser aktif (`frame.jpg` = 202), jadi tidak ada agen yang bisa bereaksi. Relay `/browser/input` dan UI click-forward **ada** (`cb`-tests PASS), tapi belum dibuktikan terhadap agen hidup |
| Deteksi "file baru" (`pickNewNodes` dengan `sinceMs`) secara live | File di Drive ber-`updatedAt` 13:26/13:30 UTC (sebelum jendela uji). CSV yang masuk chat berasal dari Space agen, bukan node Drive baru |
| Isolasi multi-user nyata (2 akun Telegram) | Hanya diuji unit-level (`test/users.mjs` 27 pass). Menambah akun Telegram kedua butuh login/device kedua |
| Pola "blockir kode unik" / email masuk / recruiter reply | Di luar matriks; butuh skenario eksternal nyata |
| Audit keamanan endpoint `/ops/*` (authz, rate limit, brute force) | Di luar lingkup QA fungsional yang diminta |
| Rotation < 400 baris penuh | Buffer `/ops/logs` tidak persisten (lihat S4). Scan replacement via log container dibatasi 250 baris/halaman API |

---

## 5. Lampiran bukti (di `docs/evidence/`)

| File | Isi |
|------|-----|
| `tg-01-help-inline-buttons.png` | Chat Telegram: balasan `/help` + 6 tombol inline |
| `tg-02-browser-live-click.png` | Balasan tombol "Browser live" (URL + 4 tombol kontrol) |
| `tg-03-liveview-render.png` | Halaman live view ter-render (judul, badge, tombol, area frame) |
| `tg-04-mode-auto.png` | Mode auto submit aktif |
| `tg-05-file-delivery.png` | Lampiran file (CSV/gambar) masuk chat |
| `tg-snapshot-help.txt`, `tg-snapshot-final.txt` | Snapshot a11y Telegram (bukti uid tombol) |
| `qa-ops_state.json`, `qa-ops_pool.json`, `qa-ops_users.json`, `qa-ops_webhook.json`, `qa-health.json`, `qa-ready.json` | Dump endpoint live (2026-11-28 ~15:17 UTC) |
| `qa-logs_lines.txt`, `qa-ops_logs_limit_400.json` | Isi `/ops/logs` (33 baris) |
| `nf_logs.txt` | 250 baris log runtime container dari Northflank (jendela 09:57–15:11 UTC) |

Skrip bantu QA (milik QA, di `test/e2e/`): `ops-probe.mjs`, `nf-logs.mjs`, `drive-list.mjs`.

---

## 6. Catatan metodologi

- **Tidak ada kode produk yang diubah.** `git status` akhir: hanya file baru milik QA (`docs/evidence/qa-*.json`, `docs/evidence/tg-snapshot-*.txt`, `docs/qa-report.md`, `test/e2e/*.mjs`). Berkas `docs/evidence/*.json` yang sudah ada di commit sebelumnya dikembalikan ke versi commit (`git checkout --`) agar batas kepemilikan file tetap jelas; salinan baru disimpan dengan prefiks `qa-`.
- **Aturan pool dipatuhi.** Uji lokal memakai `accounts-slice.json` (indeks ≥ 1000) dan data dir terpisah. Pemeriksaan Drive memakai access token yang sudah ada (GET) — **tanpa refresh** akun produksi. Akun yang di-refresh hanya Account 2986/2989/2990/2991 dari slice.
- **Tidak ada secret yang dicetak.** `OPS_TOKEN` dibaca dari file lokal saat runtime; token live view disensor di laporan; log `nf_logs.txt` diverifikasi bebas string token.
- **Cleanup:** file sementara MCP di `C:\Users\M SYAFA'AT ASHAN\qa-tg-*` dipindahkan ke trash (recoverable) setelah disalin ke `docs/evidence/`.

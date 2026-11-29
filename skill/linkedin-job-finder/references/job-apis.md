# Sumber lowongan via API (tidak diblokir IP datacenter)

Situs lowongan besar (LinkedIn, Indeed, Glassdoor) memblokir IP datacenter dengan
403/429 atau challenge Cloudflare. API publik di bawah tidak punya proteksi itu,
jadi jadi sumber cadangan utama saat browser diblokir.

## Cara pakai (satu perintah)

```bash
python3 <skill>/scripts/fetch_jobs_api.py \
  --keywords data,analyst,engineer \
  --location remote,indonesia \
  --out "$ROOT/Data/jobs_api.csv" \
  --limit 40
```

Output: CSV dengan skema yang sama seperti `Data/jobs.csv` (date_found, company,
role, type, location, url, contact_*, salary_range, match_score, notes, status)
plus 10 baris ringkasan di stdout. Skrip pakai stdlib saja - tidak perlu pip install.

## Endpoint yang dipakai

| Sumber | Endpoint | Status teruji |
|---|---|---|
| Remotive | `https://remotive.com/api/remote-jobs?search=<keyword>` | 200 -(lowongan remote, lokasi `Worldwide`) |
| Arbeitnow | `https://www.arbeitnow.com/api/job-board-api` | 200 - 300 lowongan, field `company_name` |
| Jobicy | `https://jobicy.com/api/v2/remote-jobs?count=50&tag=<keyword>` | 200 - field `jobTitle`, `companyName`, `jobGeo` |
| Greenhouse ATS | `https://boards-api.greenhouse.io/v1/boards/<slug>/jobs?content=true` | 200 - untuk perusahaan yang pakai Greenhouse |
| Lever ATS | `https://api.lever.co/v0/postings/<slug>?mode=json` | 200 - untuk perusahaan yang pakai Lever |

Catatan: slug Greenhouse/Lever diambil dari halaman careers perusahaan (mis.
`tokopedia` untuk `boards-api.greenhouse.io/v1/boards/tokopedia/jobs`).

## Alur pakai di SCAN

1. Coba browser (LinkedIn) seperti biasa.
2. Kalau kena challenge/403/429: JANGAN ulangi. Jalankan `fetch_jobs_api.py`.
3. Gabungkan hasilnya ke `Data/jobs.csv` lewat `scripts/upsert_job.py` (dedupe).
4. Skor pakai `scripts/score_job.py` seperti biasa.
5. Kirim ringkasan + CSV, dan sebutkan sumber mana yang dipakai.

## Batasan yang jujur

- Kebanyakan lowongan API ini **remote luar negeri** (Eropa/Worldwide), bukan
  lowongan Indonesia. Pour这次 gunakan sebagai bukti pipeline jalan, bukan
  sebagai sumber utama.
- Untuk lowongan Indonesia specifically and browsing real: butuh IP residential
  atau browser asli user (Chrome extension), bukan headless di IP datacenter.

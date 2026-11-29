# Skema data - skill linkedin-job-finder

Sumber kebenaran struktur file per pengguna. Semua skrip dan semua jawaban ke
user harus mengikuti skema ini.

## Data/profile.json

```json
{
  "user_key": "6473032931",
  "full_name": "",
  "email": "",
  "phone": "",
  "location": "",
  "headline": "",
  "cv_path": "Master/resume.md",
  "portfolio": [],
  "targets": {
    "roles": [],
    "industries": [],
    "seniority": "",
    "locations": [],
    "remote_ok": true,
    "hybrid_ok": true,
    "min_salary": 0,
    "currency": "IDR"
  },
  "apply_mode": "confirm",
  "daily_cap": 5,
  "sources": ["linkedin", "company_site", "indeed", "glassdoor"],
  "created_at": "",
  "updated_at": ""
}
```

## Data/jobs.csv

Header (urutan tetap):
```text
id,company,role,location,type,source,url,posted_at,salary,contact,match_score,status,applied_at,channel,notes,date_found
```

- `id`: `J-0001`, `J-0002`, ... berurutan.
- `type`: `onsite` | `hybrid` | `remote`.
- `source`: `linkedin` | `company_site` | `indeed` | `glassdoor`.
- `match_score`: 1-5 (lihat `scoring.md`).
- `status`: `found` | `shortlisted` | `prepared` | `applied` | `interview` |
  `rejected` | `skipped`.
- `channel`: `linkedin` | `email` | `site` (dipakai kalau lamaran tidak via
  LinkedIn).
- `date_found`: ISO date `YYYY-MM-DD`.

## Data/applications.csv

```text
company,role,url,status,prepared_at,submitted_at,channel,result,notes
```

- `prepared_at` / `submitted_at`: ISO timestamp UTC.
- `result`: ringkasan singkat hasil (mis. `submitted`, `rejected by employer`,
  `closed`).

## Applications/<Company>/

- `resume_tailored.md` - CV yang disusun ulang untuk role itu (data kurang =
  `[PERLU ISI]`).
- `cover_letter.md` - maksimal 400 kata.
- `followup_email.md` - maksimal 100 kata.
- `submission_receipt.md` - bukti kirim: waktu (WIB), URL lowongan, channel,
  path screenshot, status, catatan.

## Data/frame_status.json (live view)

```json
{ "goal": "", "url": "", "step": "", "caption": "" }
```

Bersama `Data/frame_latest.png` (screenshot viewport). Bot mem-poll file ini
untuk|United view browser user.

## Summaries/

- `daily_YYYY-MM-DD.md` - ringkasan harian: jumlah lowongan per status, 5 lowongan
  terbaik, lamaran terkirim, langkah berikutnya.
- `weekly_YYYY-MM-DD.md` - rekap mingguan.

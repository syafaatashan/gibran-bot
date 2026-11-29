#!/usr/bin/env python3
"""Ubah status satu lowongan dan sinkronkan Data/applications.csv.

Alur:
- Cari baris di Data/jobs.csv dengan company + role sama (case-insensitive).
- Kalau satu company+role punya beberapa posting, pakai --url agar hanya baris
  lowongan yang dimaksud yang berubah status.
- Ubah status (hanya status yang sah) dan catat channel, notes, applied_at.
- Sinkronkan Data/applications.csv: tambah atau perbaris baris dengan
  company, role, url, status, prepared_at, submitted_at, channel, result, notes.
- Saat status=applied, submitted_at diisi (default waktu sekarang ISO UTC).

Hanya pustaka standar Python (3.9+), jalan di Windows maupun Linux.
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import sys
from datetime import datetime, timezone

JOBS_HEADER = [
    "id", "company", "role", "location", "type", "source", "url", "posted_at",
    "salary", "contact", "match_score", "status", "applied_at", "channel",
    "notes", "date_found",
]

APPLICATIONS_HEADER = [
    "company", "role", "url", "status", "prepared_at", "submitted_at",
    "channel", "result", "notes",
]

STATUS_VALUES = (
    "found", "shortlisted", "prepared", "applied", "interview", "rejected", "skipped",
)

CHANNELS = ("linkedin", "email", "site")

# Isian kolom result sesuai Data/applications.csv (dipakai saat masih kosong).
RESULT_BY_STATUS = {
    "prepared": "prepared",
    "applied": "submitted",
    "interview": "interview",
    "rejected": "rejected",
    "skipped": "skipped",
}


def norm(value):
    """Normalisasi teks untuk perbandingan: huruf kecil, spasi dirapikan."""
    return " ".join(str(value or "").strip().lower().split())


def iso_now():
    """Timestamp ISO-8601 UTC tanpa mikrodetik."""
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def read_rows(path, header):
    """Baca CSV menjadi list dict; berkas tidak ada -> list kosong."""
    if not os.path.exists(path):
        return []
    rows = []
    with open(path, "r", newline="", encoding="utf-8-sig") as handle:
        reader = csv.DictReader(handle)
        for raw in reader:
            rows.append({field: (raw.get(field) or "") for field in header})
    return rows


def write_rows(path, header, rows):
    """Tulis CSV dengan header dan line ending LF."""
    parent = os.path.dirname(path)
    if parent:
        os.makedirs(parent, exist_ok=True)
    with open(path, "w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=header, lineterminator="\n")
        writer.writeheader()
        for row in rows:
            writer.writerow({field: row.get(field, "") for field in header})


def sync_application(app_rows, job_row, status, channel, notes, now, applied_at):
    """Tambah atau perbaris baris korespondensi di Data/applications.csv."""
    company = job_row.get("company", "")
    role = job_row.get("role", "")
    url = job_row.get("url", "")
    target = None
    for row in app_rows:
        if (
            norm(row.get("company")) == norm(company)
            and norm(row.get("role")) == norm(role)
            and norm(row.get("url")) == norm(url)
        ):
            target = row
            break

    if target is None:
        target = {field: "" for field in APPLICATIONS_HEADER}
        target["company"] = company
        target["role"] = role
        target["url"] = url
        target["prepared_at"] = now
        app_rows.append(target)
    elif not str(target.get("prepared_at") or "").strip():
        target["prepared_at"] = now

    target["status"] = status
    if not str(target.get("result") or "").strip():
        result_word = RESULT_BY_STATUS.get(status, "")
        if result_word:
            target["result"] = result_word
    if channel:
        target["channel"] = channel
    elif not str(target.get("channel") or "").strip():
        target["channel"] = job_row.get("channel") or "linkedin"
    if notes:
        target["notes"] = notes
    elif not str(target.get("notes") or "").strip():
        target["notes"] = job_row.get("notes") or ""
    if status == "applied":
        target["submitted_at"] = applied_at or now
    elif applied_at:
        target["submitted_at"] = applied_at
    return target


def build_parser():
    parser = argparse.ArgumentParser(
        prog="set_status.py",
        description="Ubah status lowongan di Data/jobs.csv dan sinkronkan Data/applications.csv.",
        epilog=(
            "Contoh:\n"
            '  python set_status.py /home/user/linkedin-jobs --company "PT Contoh" '
            '--role "Data Analyst" --status applied --channel linkedin'
        ),
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("root", help="Folder root milik user")
    parser.add_argument("--company", required=True, help="Nama perusahaan")
    parser.add_argument("--role", required=True, help="Judul posisi")
    parser.add_argument(
        "--url",
        default=None,
        help="URL lowongan (opsional). Pakai bila satu company+role punya beberapa posting",
    )
    parser.add_argument(
        "--status",
        required=True,
        choices=list(STATUS_VALUES),
        help="Status baru lowongan",
    )
    parser.add_argument(
        "--channel",
        choices=list(CHANNELS),
        default=None,
        help="Saluran lamaran: linkedin, email, atau site",
    )
    parser.add_argument("--notes", default="", help="Catatan tambahan untuk baris ini")
    parser.add_argument(
        "--applied-at",
        dest="applied_at",
        default=None,
        help="Waktu lamaran (ISO-8601). Default: sekarang UTC saat status=applied",
    )
    return parser


def main(argv=None):
    parser = build_parser()
    args = parser.parse_args(argv)

    root = os.path.abspath(os.path.expanduser(args.root))
    data_dir = os.path.join(root, "Data")
    jobs_path = os.path.join(data_dir, "jobs.csv")
    applications_path = os.path.join(data_dir, "applications.csv")

    if not os.path.exists(jobs_path):
        print(
            "Data/jobs.csv belum ada di " + data_dir + ". Jalankan init_workspace.py dulu.",
            file=sys.stderr,
        )
        return 1

    job_rows = read_rows(jobs_path, JOBS_HEADER)
    app_rows = read_rows(applications_path, APPLICATIONS_HEADER)

    matches = [
        row
        for row in job_rows
        if norm(row.get("company")) == norm(args.company)
        and norm(row.get("role")) == norm(args.role)
    ]
    if args.url:
        matches = [row for row in matches if norm(row.get("url")) == norm(args.url)]
    if not matches:
        print(
            "Lowongan tidak ditemukan: " + args.company + " - " + args.role,
            file=sys.stderr,
        )
        return 1

    now = iso_now()
    applied_at = args.applied_at or now
    synced = 0
    for row in matches:
        row["status"] = args.status
        if args.channel:
            row["channel"] = args.channel
        if args.notes:
            row["notes"] = args.notes
        if args.status == "applied":
            row["applied_at"] = applied_at
        elif args.applied_at:
            row["applied_at"] = args.applied_at
        sync_application(app_rows, row, args.status, args.channel, args.notes, now, applied_at)
        synced += 1

    write_rows(jobs_path, JOBS_HEADER, job_rows)
    write_rows(applications_path, APPLICATIONS_HEADER, app_rows)

    result = {
        "updated": len(matches),
        "applications_synced": synced,
        "company": matches[0].get("company", ""),
        "role": matches[0].get("role", ""),
        "status": args.status,
        "channel": args.channel or matches[0].get("channel", ""),
        "applied_at": matches[0].get("applied_at", ""),
        "ids": [row.get("id", "") for row in matches],
        "urls": [row.get("url", "") for row in matches],
    }
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())

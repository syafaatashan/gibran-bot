#!/usr/bin/env python3
"""Simpan atau perbarui satu lowongan ke Data/jobs.csv.

Aturan dedupe:
- company dan role dibandingkan case-insensitive dengan spasi dirapikan.
- company + role + url sama -> baris diperbarui (satu baris), date_found tidak berubah.
- company + role sama tapi url berbeda -> baris baru dibuat.
- Field kosong pada input tidak menimpa nilai lama di baris tersebut.
- id dibuat berurutan: J-0001, J-0002, dan seterusnya.

Hanya pustaka standar Python (3.9+), jalan di Windows maupun Linux.
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import re
import sys
from datetime import datetime, timezone

JOBS_HEADER = [
    "id", "company", "role", "location", "type", "source", "url", "posted_at",
    "salary", "contact", "match_score", "status", "applied_at", "channel",
    "notes", "date_found",
]

# Field yang boleh diisi ulang dari input (id dan date_found ditangani terpisah).
UPDATABLE_FIELDS = (
    "company", "role", "location", "type", "source", "url", "posted_at",
    "salary", "contact", "match_score", "applied_at", "channel", "notes",
)

STATUS_VALUES = (
    "found", "shortlisted", "prepared", "applied", "interview", "rejected", "skipped",
)


def norm(value):
    """Normalisasi teks untuk perbandingan: huruf kecil, spasi dirapikan."""
    return " ".join(str(value or "").strip().lower().split())


def today_iso():
    """Tanggal hari ini (YYYY-MM-DD) waktu UTC."""
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def clean_value(value):
    """Ubah nilai input menjadi teks CSV; angka bulat tanpa titik desimal."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        return str(int(value)) if float(value).is_integer() else str(value)
    return str(value).strip()


def read_rows(path):
    """Baca Data/jobs.csv menjadi list dict; berkas kosong -> list kosong."""
    if not os.path.exists(path):
        return []
    rows = []
    with open(path, "r", newline="", encoding="utf-8-sig") as handle:
        reader = csv.DictReader(handle)
        for raw in reader:
            row = {field: (raw.get(field) or "") for field in JOBS_HEADER}
            rows.append(row)
    return rows


def write_rows(path, rows):
    """Tulis Data/jobs.csv dengan header dan line ending LF."""
    parent = os.path.dirname(path)
    if parent:
        os.makedirs(parent, exist_ok=True)
    with open(path, "w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=JOBS_HEADER, lineterminator="\n")
        writer.writeheader()
        for row in rows:
            writer.writerow({field: row.get(field, "") for field in JOBS_HEADER})


def next_id(rows):
    """Buat id berurutan J-0001, J-0002, ... berdasarkan id terbesar yang ada."""
    biggest = 0
    for row in rows:
        match = re.match(r"^J-(\d+)$", str(row.get("id") or "").strip(), re.IGNORECASE)
        if match:
            biggest = max(biggest, int(match.group(1)))
    return "J-%04d" % (biggest + 1)


def find_match(rows, company, role, url):
    """Cari baris lama: company+role+url sama, atau company+role sama bila url kosong."""
    target_company = norm(company)
    target_role = norm(role)
    target_url = norm(url)
    for row in rows:
        if norm(row.get("company")) != target_company:
            continue
        if norm(row.get("role")) != target_role:
            continue
        if not target_url:
            return row
        if norm(row.get("url")) == target_url:
            return row
    return None


def build_new_row(rows, payload):
    """Susun baris baru dengan id berurutan dan status default found."""
    row = {field: "" for field in JOBS_HEADER}
    row["id"] = next_id(rows)
    for field in UPDATABLE_FIELDS:
        row[field] = clean_value(payload.get(field))
    status = clean_value(payload.get("status"))
    row["status"] = status if status in STATUS_VALUES else "found"
    row["date_found"] = clean_value(payload.get("date_found")) or today_iso()
    if not row["source"]:
        row["source"] = "linkedin"
    return row


def apply_update(row, payload):
    """Perbarui baris lama: field kosong tidak menimpa, date_found tidak diubah."""
    for field in UPDATABLE_FIELDS:
        value = clean_value(payload.get(field))
        if value == "":
            continue
        row[field] = value
    status = clean_value(payload.get("status"))
    if not str(row.get("status") or "").strip():
        row["status"] = status if status in STATUS_VALUES else "found"
    return row


def build_parser():
    parser = argparse.ArgumentParser(
        prog="upsert_job.py",
        description="Tambah atau perbarui satu lowongan di Data/jobs.csv.",
        epilog=(
            "Contoh:\n"
            '  python upsert_job.py /home/user/linkedin-jobs --json \'{"company":"PT Contoh",'
            '"role":"Data Analyst","url":"https://www.linkedin.com/jobs/view/123",'
            '"location":"Jakarta","type":"hybrid","source":"linkedin","match_score":4}\''
        ),
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("root", help="Folder root milik user")
    parser.add_argument(
        "--json",
        required=True,
        dest="payload",
        help='Data lowongan sebagai objek JSON, mis. \'{"company":"...","role":"..."}\'',
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Tampilkan hasil hitungan tanpa menulis berkas",
    )
    return parser


def main(argv=None):
    parser = build_parser()
    args = parser.parse_args(argv)

    root = os.path.abspath(os.path.expanduser(args.root))
    jobs_path = os.path.join(root, "Data", "jobs.csv")

    try:
        payload = json.loads(args.payload)
    except ValueError as exc:
        print("JSON tidak valid: " + str(exc), file=sys.stderr)
        return 2
    if not isinstance(payload, dict):
        print("--json harus berisi objek JSON.", file=sys.stderr)
        return 2

    company = clean_value(payload.get("company"))
    role = clean_value(payload.get("role"))
    if not company or not role:
        print("company dan role wajib diisi.", file=sys.stderr)
        return 2

    rows = read_rows(jobs_path)
    existing = find_match(rows, company, role, clean_value(payload.get("url")))

    if existing is None:
        row = build_new_row(rows, payload)
        rows.append(row)
        action = "added"
    else:
        row = apply_update(existing, payload)
        action = "updated"

    if not args.dry_run:
        write_rows(jobs_path, rows)

    result = {
        "action": action,
        "id": row.get("id", ""),
        "company": row.get("company", ""),
        "role": row.get("role", ""),
    }
    if args.dry_run:
        result["dry_run"] = True
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())

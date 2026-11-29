#!/usr/bin/env python3
"""Buat ringkasan harian lowongan dari Data/jobs.csv dan Data/applications.csv.

Hasil:
- Hitungan status: ditemukan (found), shortlisted, prepared, applied, interview,
  rejected, skipped.
- Lima lowongan dengan match_score tertinggi (tie-break: tanggal lalu id).
- Berkas Summaries/daily_<tanggal>.md (Bahasa Indonesia, maksimal sekitar 40 baris).
- Teks ringkasan yang sama juga dicetak ke stdout, siap dikirim ke Telegram.

Hanya pustaka standar Python (3.9+), jalan di Windows maupun Linux.
"""

from __future__ import annotations

import argparse
import csv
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

STATUS_ORDER = (
    "found", "shortlisted", "prepared", "applied", "interview", "rejected", "skipped",
)

MAX_LINES = 40


def today_iso():
    """Tanggal hari ini (YYYY-MM-DD) waktu UTC."""
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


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


def to_int(value):
    """Ubah teks menjadi angka; nilai tidak valid -> 0."""
    try:
        return int(float(str(value).strip()))
    except (TypeError, ValueError):
        return 0


def date_key(value):
    """Kunci urut tanggal YYYY-MM-DD (teks tidak valid -> string kosong)."""
    text = str(value or "").strip()[:10]
    return text if len(text) == 10 else ""


def id_key(value):
    """Kunci urut id numerik, mis. J-0007 -> 7."""
    digits = "".join(ch for ch in str(value or "") if ch.isdigit())
    return int(digits) if digits else 0


def build_parser():
    parser = argparse.ArgumentParser(
        prog="daily_summary.py",
        description="Ringkasan harian lowongan: hitungan status, 5 lowongan teratas, dan berkas ringkasan.",
        epilog=(
            "Contoh:\n"
            "  python daily_summary.py /home/user/linkedin-jobs\n"
            "  python daily_summary.py /home/user/linkedin-jobs --date 2026-01-31 --top 5"
        ),
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("root", help="Folder root milik user")
    parser.add_argument(
        "--date",
        dest="target_date",
        default=None,
        help="Tanggal ringkasan YYYY-MM-DD (default: hari ini UTC)",
    )
    parser.add_argument(
        "--top",
        type=int,
        default=5,
        help="Jumlah lowongan teratas yang ditampilkan (default 5, maksimal 10)",
    )
    return parser


def main(argv=None):
    parser = build_parser()
    args = parser.parse_args(argv)

    target_date = args.target_date or today_iso()
    top_n = max(1, min(10, args.top))

    root = os.path.abspath(os.path.expanduser(args.root))
    data_dir = os.path.join(root, "Data")
    job_rows = read_rows(os.path.join(data_dir, "jobs.csv"), JOBS_HEADER)
    app_rows = read_rows(os.path.join(data_dir, "applications.csv"), APPLICATIONS_HEADER)

    counts = {status: 0 for status in STATUS_ORDER}
    for row in job_rows:
        status = str(row.get("status") or "").strip()
        if status in counts:
            counts[status] += 1
        else:
            counts["found"] += 1

    total_tracked = len(job_rows)
    submitted_total = sum(
        1 for row in app_rows if str(row.get("submitted_at") or "").strip()
    )
    submitted_today = sum(
        1 for row in app_rows if date_key(row.get("submitted_at")) == target_date
    )
    found_today = sum(1 for row in job_rows if date_key(row.get("date_found")) == target_date)

    ranked = sorted(
        job_rows,
        key=lambda row: (
            -to_int(row.get("match_score")),
            _date_ordinal(row.get("date_found")),
            -id_key(row.get("id")),
        ),
    )
    top_rows = ranked[:top_n]

    lines = []
    lines.append("# Ringkasan Harian Lowongan - " + target_date)
    lines.append("")
    lines.append("Total lowongan dilacak: " + str(total_tracked))
    lines.append(
        "- ditemukan: " + str(counts["found"])
        + " | shortlisted: " + str(counts["shortlisted"])
        + " | prepared: " + str(counts["prepared"])
    )
    lines.append(
        "- applied: " + str(counts["applied"])
        + " | interview: " + str(counts["interview"])
        + " | rejected: " + str(counts["rejected"])
        + " | skipped: " + str(counts["skipped"])
    )
    lines.append("")
    lines.append(
        "Lamaran dikirim hari ini: "
        + str(submitted_today)
        + " | total terkirim: "
        + str(submitted_total)
    )
    lines.append("Lowongan baru hari ini: " + str(found_today))
    lines.append("")
    lines.append("## " + str(top_n) + " Lowongan Teratas")
    if not top_rows:
        lines.append("- belum ada lowongan yang dilacak")
    for index, row in enumerate(top_rows, start=1):
        score = to_int(row.get("match_score"))
        company = row.get("company", "") or "-"
        role = row.get("role", "") or "-"
        location = row.get("location", "") or "-"
        status = row.get("status", "") or "-"
        url = row.get("url", "") or "-"
        lines.append(
            str(index)
            + ". [Skor "
            + str(score)
            + "] "
            + role
            + " - "
            + company
            + " (" + location + ") - status: "
            + status
            + " - " + url
        )
    lines.append("")
    lines.append("Sumber: Data/jobs.csv dan Data/applications.csv")

    text = "\n".join(lines)
    if len(lines) > MAX_LINES:
        text = "\n".join(lines[:MAX_LINES])

    summaries_dir = os.path.join(root, "Summaries")
    os.makedirs(summaries_dir, exist_ok=True)
    summary_path = os.path.join(summaries_dir, "daily_" + target_date + ".md")
    with open(summary_path, "w", encoding="utf-8", newline="\n") as handle:
        handle.write(text + "\n")

    print(text)
    print("")
    print("Tersimpan: " + summary_path)
    return 0


def _date_ordinal(value):
    """Nilai urut tanggal; teks tidak valid -> 0."""
    text = date_key(value)
    if not text:
        return 0
    try:
        return int(text.replace("-", ""))
    except ValueError:
        return 0


if __name__ == "__main__":
    sys.exit(main())

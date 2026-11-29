#!/usr/bin/env python3
"""Inisialisasi folder kerja Gibran.ai LinkedIn Job Finder.

Struktur yang dibuat per pengguna (root = folder milik user):

    Master/resume.md, Master/portfolio.md
    Data/profile.json, Data/jobs.csv, Data/applications.csv
    Applications/<Company>/
    Summaries/daily_YYYY-MM-DD.md

Aturan main:
- Folder dan berkas yang sudah ada tidak dihapus dan tidak ditimpa.
- profile.json yang sudah ada hanya dilengkapi field yang masih kosong.
- Hanya pustaka standar Python (3.9+), jalan di Windows maupun Linux.
- Semua berkas tulis memakai line ending LF.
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

FOLDERS = ("Master", "Data", "Applications", "Summaries")

STATUS_VALUES = (
    "found", "shortlisted", "prepared", "applied", "interview", "rejected", "skipped",
)

RESUME_PLACEHOLDER = """# Resume Master

[belum diisi] Tempelkan resume lengkap user di file ini.
Ini sumber tunggal untuk semua materi lamaran. Jangan mengarang pengalaman.

## Identitas
- Nama: [belum diisi]
- Email: [belum diisi]
- Telepon: [belum diisi]
- Lokasi: [belum diisi]
- Headline: [belum diisi]

## Ringkasan Profesional
[belum diisi]

## Pengalaman
[belum diisi]

## Pendidikan
[belum diisi]

## Skills
[belum diisi]
"""

FRAME_STATUS_PLACEHOLDER = {
    "goal": "",
    "url": "",
    "step": "",
    "caption": "",
}

PORTFOLIO_PLACEHOLDER = """# Portfolio dan Tautan

[belum diisi] Satu tautan per baris.

- Website: [belum diisi]
- LinkedIn: [belum diisi]
- GitHub: [belum diisi]
"""


def iso_now():
    """Timestamp ISO-8601 UTC tanpa mikrodetik."""
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def today_iso():
    """Tanggal hari ini (YYYY-MM-DD) waktu UTC."""
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def default_profile(user_key, apply_mode, daily_cap):
    """Profil default; hanya bagian yang kosong yang dipakai saat merge."""
    now = iso_now()
    return {
        "user_key": user_key,
        "full_name": "",
        "email": "",
        "phone": "",
        "location": "",
        "headline": "",
        "cv_path": "",
        "portfolio": [],
        "targets": {
            "roles": [],
            "industries": [],
            "seniority": "",
            "locations": [],
            "remote_ok": False,
            "hybrid_ok": False,
            "min_salary": None,
            "currency": "",
        },
        "apply_mode": apply_mode or "confirm",
        "daily_cap": daily_cap if daily_cap is not None else 5,
        "sources": ["linkedin"],
        "created_at": now,
        "updated_at": now,
    }


def merge_profile(existing, defaults):
    """Lengkapi field kosong saja; nilai lama tidak pernah ditimpa."""
    merged = dict(existing)
    for key, value in defaults.items():
        if key in ("targets", "created_at", "updated_at"):
            continue
        if merged.get(key) in ("", None, []):
            merged[key] = value
    old_targets = merged.get("targets") or {}
    new_targets = defaults.get("targets") or {}
    targets = {}
    for key in list(old_targets.keys()) + list(new_targets.keys()):
        value = old_targets.get(key)
        if value in ("", None, []):
            value = new_targets.get(key, value)
        targets[key] = value
    merged["targets"] = targets
    merged["created_at"] = existing.get("created_at") or defaults["created_at"]
    merged["updated_at"] = iso_now()
    return merged


def ensure_csv(path, header):
    """Buat CSV berisi header kalau berkasnya belum ada."""
    if os.path.exists(path):
        return False
    parent = os.path.dirname(path)
    if parent:
        os.makedirs(parent, exist_ok=True)
    with open(path, "w", newline="", encoding="utf-8") as handle:
        writer = csv.writer(handle, lineterminator="\n")
        writer.writerow(header)
    return True


def write_text(path, text):
    """Tulis teks dengan line ending LF."""
    parent = os.path.dirname(path)
    if parent:
        os.makedirs(parent, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as handle:
        handle.write(text)


def build_parser():
    parser = argparse.ArgumentParser(
        prog="init_workspace.py",
        description="Buat folder kerja Gibran.ai LinkedIn Job Finder untuk satu user.",
        epilog=(
            "Contoh:\n"
            "  python init_workspace.py /home/user/linkedin-jobs --user-key muh "
            "--name 'Nama User' --email user@example.test --apply-mode confirm --daily-cap 5"
        ),
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("root", help="Folder root milik user, mis. /home/user/linkedin-jobs")
    parser.add_argument(
        "--user-key",
        default=None,
        help="Kunci user untuk Data/profile.json (default: nama folder root)",
    )
    parser.add_argument("--name", default="", help="Nama lengkap user (profile.full_name)")
    parser.add_argument("--email", default="", help="Email user (profile.email)")
    parser.add_argument(
        "--apply-mode",
        choices=["confirm", "auto"],
        default=None,
        help="Mode apply default: confirm (tunggu persetujuan) atau auto",
    )
    parser.add_argument(
        "--daily-cap",
        type=int,
        default=None,
        help="Batas jumlah lamaran per hari (default 5)",
    )
    return parser


def main(argv=None):
    parser = build_parser()
    args = parser.parse_args(argv)

    root = os.path.abspath(os.path.expanduser(args.root))
    os.makedirs(root, exist_ok=True)

    for folder in FOLDERS:
        os.makedirs(os.path.join(root, folder), exist_ok=True)

    data_dir = os.path.join(root, "Data")
    os.makedirs(data_dir, exist_ok=True)

    user_key = args.user_key or os.path.basename(root.rstrip("/\\")) or "user"
    defaults = default_profile(user_key, args.apply_mode, args.daily_cap)
    if args.name:
        defaults["full_name"] = args.name
    if args.email:
        defaults["email"] = args.email

    profile_path = os.path.join(data_dir, "profile.json")
    if os.path.exists(profile_path):
        try:
            with open(profile_path, "r", encoding="utf-8-sig") as handle:
                existing = json.load(handle)
        except (ValueError, OSError):
            existing = {}
        if not isinstance(existing, dict):
            existing = {}
        profile = merge_profile(existing, defaults)
        profile_action = "dilengkapi"
    else:
        profile = defaults
        profile_action = "dibuat"

    with open(profile_path, "w", encoding="utf-8", newline="\n") as handle:
        json.dump(profile, handle, ensure_ascii=False, indent=2)
        handle.write("\n")

    jobs_path = os.path.join(data_dir, "jobs.csv")
    applications_path = os.path.join(data_dir, "applications.csv")
    jobs_created = ensure_csv(jobs_path, JOBS_HEADER)
    applications_created = ensure_csv(applications_path, APPLICATIONS_HEADER)

    master_dir = os.path.join(root, "Master")
    os.makedirs(master_dir, exist_ok=True)
    resume_path = os.path.join(master_dir, "resume.md")
    resume_created = False
    if not os.path.exists(resume_path):
        write_text(resume_path, RESUME_PLACEHOLDER)
        resume_created = True

    portfolio_path = os.path.join(master_dir, "portfolio.md")
    portfolio_created = False
    if not os.path.exists(portfolio_path):
        write_text(portfolio_path, PORTFOLIO_PLACEHOLDER)
        portfolio_created = True

    frame_path = os.path.join(data_dir, "frame_status.json")
    frame_created = False
    if not os.path.exists(frame_path):
        with open(frame_path, "w", encoding="utf-8", newline="\n") as handle:
            json.dump(FRAME_STATUS_PLACEHOLDER, handle, ensure_ascii=False, indent=2)
            handle.write("\n")
        frame_created = True

    print("Workspace LinkedIn Job Finder siap:")
    print("  root         : " + root)
    for folder in FOLDERS:
        print("  folder       : " + os.path.join(root, folder))
    print("  profile      : " + profile_path + " (" + profile_action + ")")
    print("  jobs.csv     : " + jobs_path + (" (dibuat)" if jobs_created else " (sudah ada)"))
    print(
        "  applications : "
        + applications_path
        + (" (dibuat)" if applications_created else " (sudah ada)")
    )
    print("  resume       : " + resume_path + (" (dibuat)" if resume_created else " (sudah ada)"))
    print(
        "  portfolio    : "
        + portfolio_path
        + (" (dibuat)" if portfolio_created else " (sudah ada)")
    )
    print(
        "  frame_status : "
        + frame_path
        + (" (dibuat)" if frame_created else " (sudah ada)")
    )
    print(
        "  apply_mode   : "
        + str(profile.get("apply_mode"))
        + " | daily_cap: "
        + str(profile.get("daily_cap"))
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""Uji init_workspace.py: struktur folder, header CSV, dan isi profile.json."""

import json
import os
import shutil
import subprocess
import sys
import tempfile

SCRIPT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "init_workspace.py")
JOBS_HEADER = [
    "id", "company", "role", "location", "type", "source", "url", "posted_at",
    "salary", "contact", "match_score", "status", "applied_at", "channel",
    "notes", "date_found",
]
APPLICATIONS_HEADER = [
    "company", "role", "url", "status", "prepared_at", "submitted_at",
    "channel", "result", "notes",
]
FAILURES = []
TOTAL = 0


def check(condition, message):
    """Catat hasil satu pemeriksaan."""
    global TOTAL
    TOTAL += 1
    if condition:
        print("  OK    " + message)
    else:
        print("  GAGAL " + message)
        FAILURES.append(message)


def run(args):
    """Jalankan skrip sebagai proses terpisah."""
    return subprocess.run(
        [sys.executable, SCRIPT] + args,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )


def read_header(path):
    """Baca baris pertama CSV sebagai list kolom."""
    with open(path, "r", encoding="utf-8-sig", newline="") as handle:
        return handle.readline().rstrip("\r\n").split(",")


def main():
    root = tempfile.mkdtemp(prefix="linkedin-init-")
    try:
        print("Uji init_workspace.py di " + root)

        result = run([
            root, "--user-key", "budi", "--name", "Budi Pratama",
            "--email", "budi@example.test", "--apply-mode", "auto", "--daily-cap", "7",
        ])
        check(result.returncode == 0, "exit code 0 saat inisialisasi (stderr: " + result.stderr.strip() + ")")

        for folder in ("Master", "Data", "Applications", "Summaries"):
            check(os.path.isdir(os.path.join(root, folder)), "folder " + folder + " dibuat")

        profile_path = os.path.join(root, "Data", "profile.json")
        check(os.path.exists(profile_path), "Data/profile.json dibuat")
        with open(profile_path, "r", encoding="utf-8") as handle:
            profile = json.load(handle)
        check(profile.get("user_key") == "budi", "profile.user_key terisi")
        check(profile.get("full_name") == "Budi Pratama", "profile.full_name terisi")
        check(profile.get("email") == "budi@example.test", "profile.email terisi")
        check(profile.get("apply_mode") == "auto", "profile.apply_mode = auto")
        check(profile.get("daily_cap") == 7, "profile.daily_cap = 7")
        check(isinstance(profile.get("targets"), dict), "profile.targets berupa objek")
        check(isinstance(profile.get("portfolio"), list), "profile.portfolio berupa list")
        check(bool(profile.get("created_at")), "profile.created_at terisi")
        check(bool(profile.get("updated_at")), "profile.updated_at terisi")

        jobs_path = os.path.join(root, "Data", "jobs.csv")
        applications_path = os.path.join(root, "Data", "applications.csv")
        check(read_header(jobs_path) == JOBS_HEADER, "header Data/jobs.csv sesuai kontrak")
        check(
            read_header(applications_path) == APPLICATIONS_HEADER,
            "header Data/applications.csv sesuai kontrak",
        )

        resume_path = os.path.join(root, "Master", "resume.md")
        check(os.path.exists(resume_path), "Master/resume.md dibuat")
        with open(resume_path, "r", encoding="utf-8") as handle:
            resume_text = handle.read()
        check("belum diisi" in resume_text, "Master/resume.md ditandai belum diisi")

        frame_path = os.path.join(root, "Data", "frame_status.json")
        check(os.path.exists(frame_path), "Data/frame_status.json dibuat")
        with open(frame_path, "r", encoding="utf-8") as handle:
            frame = json.load(handle)
        check(
            set(frame.keys()) == {"goal", "url", "step", "caption"},
            "frame_status.json memuat goal, url, step, caption",
        )

        for path in (jobs_path, applications_path, profile_path):
            with open(path, "rb") as handle:
                data = handle.read()
            check(b"\r\n" not in data, "line ending LF pada " + os.path.basename(path))

        again = run([root, "--name", "Nama Baru", "--apply-mode", "confirm"])
        check(again.returncode == 0, "exit code 0 saat inisialisasi ulang")
        with open(profile_path, "r", encoding="utf-8") as handle:
            profile2 = json.load(handle)
        check(profile2.get("full_name") == "Budi Pratama", "profil lama tidak ditimpa saat init ulang")
        check(profile2.get("apply_mode") == "auto", "apply_mode lama tidak ditimpa saat init ulang")

        helped = run(["--help"])
        check(helped.returncode == 0, "exit code 0 untuk --help")
        check("usage" in helped.stdout.lower(), "--help memuat cara pakai")
    finally:
        shutil.rmtree(root, ignore_errors=True)

    print("")
    print("Ringkasan: " + str(TOTAL - len(FAILURES)) + "/" + str(TOTAL) + " pemeriksaan lulus")
    if FAILURES:
        print("Status: GAGAL")
        return 1
    print("Status: LULUS")
    return 0


if __name__ == "__main__":
    sys.exit(main())

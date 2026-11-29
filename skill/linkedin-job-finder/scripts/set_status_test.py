#!/usr/bin/env python3
"""Uji set_status.py: transisi status, sinkronisasi applications.csv, dan kasus tidak ditemukan."""

import csv
import json
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
SET_STATUS = os.path.join(HERE, "set_status.py")
UPSERT = os.path.join(HERE, "upsert_job.py")
INIT = os.path.join(HERE, "init_workspace.py")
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


def run(script, args):
    """Jalankan skrip sebagai proses terpisah."""
    return subprocess.run(
        [sys.executable, script] + args,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )


def read_rows(path):
    """Baca CSV menjadi list dict."""
    with open(path, "r", encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))


def main():
    root = tempfile.mkdtemp(prefix="linkedin-status-")
    try:
        print("Uji set_status.py di " + root)
        run(INIT, [root, "--user-key", "budi"])
        run(UPSERT, [root, "--json", json.dumps({
            "company": "PT Contoh",
            "role": "Data Analyst",
            "url": "https://www.linkedin.com/jobs/view/111",
            "match_score": 4,
        })])

        applied = run(SET_STATUS, [
            root, "--company", "pt contoh", "--role", "DATA analyst",
            "--status", "applied", "--channel", "linkedin", "--notes", "kirim via easy apply",
        ])
        check(applied.returncode == 0, "exit code 0 saat set status applied")
        payload = json.loads(applied.stdout.strip().splitlines()[-1])
        check(payload.get("updated") == 1, "payload updated = 1")
        check(payload.get("status") == "applied", "payload status = applied")

        jobs = read_rows(os.path.join(root, "Data", "jobs.csv"))
        check(jobs[0].get("status") == "applied", "status di jobs.csv = applied")
        check(bool(jobs[0].get("applied_at")), "applied_at terisi otomatis")
        check(jobs[0].get("channel") == "linkedin", "channel tersimpan")
        check(jobs[0].get("notes") == "kirim via easy apply", "notes tersimpan")

        apps = read_rows(os.path.join(root, "Data", "applications.csv"))
        check(len(apps) == 1, "satu baris applications.csv dibuat")
        check(apps[0].get("status") == "applied", "status applications.csv = applied")
        check(bool(apps[0].get("submitted_at")), "submitted_at terisi saat applied")
        check(apps[0].get("result") == "submitted", "result terisi saat applied")
        check(bool(apps[0].get("prepared_at")), "prepared_at terisi")
        check(apps[0].get("company") == "PT Contoh", "company tersalin apa adanya")
        check(apps[0].get("url") == "https://www.linkedin.com/jobs/view/111", "url tersalin")

        interview = run(SET_STATUS, [
            root, "--company", "PT Contoh", "--role", "Data Analyst",
            "--status", "interview",
        ])
        check(interview.returncode == 0, "exit code 0 saat set status interview")
        apps = read_rows(os.path.join(root, "Data", "applications.csv"))
        check(len(apps) == 1, "baris applications.csv tidak duplikat")
        check(apps[0].get("status") == "interview", "status applications.csv = interview")
        check(bool(apps[0].get("submitted_at")), "submitted_at tetap tersimpan")

        rejected = run(SET_STATUS, [
            root, "--company", "PT Contoh", "--role", "Data Analyst",
            "--status", "rejected", "--channel", "email",
        ])
        check(rejected.returncode == 0, "exit code 0 saat set status rejected")
        apps = read_rows(os.path.join(root, "Data", "applications.csv"))
        check(apps[0].get("channel") == "email", "channel dapat diperbarui")

        run(UPSERT, [root, "--json", json.dumps({
            "company": "PT Contoh",
            "role": "Data Analyst",
            "url": "https://www.linkedin.com/jobs/view/222",
        })])
        picked = run(SET_STATUS, [
            root, "--company", "PT Contoh", "--role", "Data Analyst",
            "--status", "prepared",
            "--url", "https://www.linkedin.com/jobs/view/222",
        ])
        check(picked.returncode == 0, "exit code 0 saat set status dengan --url")
        payload_picked = json.loads(picked.stdout.strip().splitlines()[-1])
        check(payload_picked.get("updated") == 1, "--url hanya mengubah satu baris")
        jobs = read_rows(os.path.join(root, "Data", "jobs.csv"))
        by_url = {row.get("url"): row.get("status") for row in jobs}
        check(
            by_url.get("https://www.linkedin.com/jobs/view/222") == "prepared",
            "posting yang dipilih berubah status",
        )
        check(
            by_url.get("https://www.linkedin.com/jobs/view/111") == "rejected",
            "posting lain tidak ikut berubah status",
        )

        unknown = run(SET_STATUS, [
            root, "--company", "PT Tidak Ada", "--role", "Data Analyst", "--status", "applied",
        ])
        check(unknown.returncode == 1, "exit code 1 bila lowongan tidak ditemukan")
        check("tidak ditemukan" in unknown.stderr.lower(), "pesan jelas bila lowongan tidak ditemukan")

        invalid = run(SET_STATUS, [
            root, "--company", "PT Contoh", "--role", "Data Analyst", "--status", "ngawur",
        ])
        check(invalid.returncode != 0, "exit code bukan 0 untuk status tidak sah")

        helped = run(SET_STATUS, ["--help"])
        check(helped.returncode == 0, "exit code 0 untuk --help")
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

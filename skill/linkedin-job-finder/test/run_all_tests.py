#!/usr/bin/env python3
"""Jalankan seluruh uji skrip skill linkedin-job-finder dan tampilkan ringkasannya."""

import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPTS_DIR = os.path.join(os.path.dirname(HERE), "scripts")

TEST_FILES = [
    "init_workspace_test.py",
    "upsert_job_test.py",
    "set_status_test.py",
    "daily_summary_test.py",
    "score_job_test.py",
]


def main():
    results = []
    failed = 0
    for name in TEST_FILES:
        path = os.path.join(SCRIPTS_DIR, name)
        if not os.path.exists(path):
            print("HILANG  " + name)
            failed += 1
            results.append((name, "hilang"))
            continue
        proc = subprocess.run(
            [sys.executable, path],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        status = "LULUS" if proc.returncode == 0 else "GAGAL"
        if proc.returncode != 0:
            failed += 1
            print(proc.stdout)
            print(proc.stderr)
        print("[" + status + "] " + name)
        results.append((name, status))

    print("")
    print("Ringkasan: " + str(len(TEST_FILES) - failed) + "/" + str(len(TEST_FILES)) + " berkas uji lulus")
    if failed:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())

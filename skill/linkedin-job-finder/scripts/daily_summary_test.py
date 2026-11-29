#!/usr/bin/env python3
"""Uji daily_summary.py: hitungan status, 5 lowongan teratas, dan berkas ringkasan."""

import json
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
DAILY = os.path.join(HERE, "daily_summary.py")
UPSERT = os.path.join(HERE, "upsert_job.py")
INIT = os.path.join(HERE, "init_workspace.py")
SET_STATUS = os.path.join(HERE, "set_status.py")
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


def main():
    root = tempfile.mkdtemp(prefix="linkedin-daily-")
    try:
        print("Uji daily_summary.py di " + root)
        run(INIT, [root, "--user-key", "budi"])
        run(UPSERT, [root, "--json", json.dumps({
            "company": "PT Rendah", "role": "Staf Admin",
            "url": "https://www.linkedin.com/jobs/view/1", "match_score": 2,
        })])
        run(UPSERT, [root, "--json", json.dumps({
            "company": "PT Tinggi", "role": "Data Analyst",
            "url": "https://www.linkedin.com/jobs/view/2", "match_score": 5,
        })])
        run(UPSERT, [root, "--json", json.dumps({
            "company": "PT Tengah", "role": "Business Analyst",
            "url": "https://www.linkedin.com/jobs/view/3", "match_score": 4,
        })])
        run(SET_STATUS, [root, "--company", "PT Tinggi", "--role", "Data Analyst", "--status", "applied"])
        run(SET_STATUS, [root, "--company", "PT Tengah", "--role", "Business Analyst", "--status", "shortlisted"])

        target_date = "2026-01-31"
        result = run(DAILY, [root, "--date", target_date])
        check(result.returncode == 0, "exit code 0 saat membuat ringkasan")
        stdout = result.stdout
        check("Ringkasan Harian Lowongan" in stdout, "judul ringkasan muncul di stdout")
        check("Total lowongan dilacak: 3" in stdout, "total lowongan benar di stdout")
        check("shortlisted: 1" in stdout, "hitung shortlisted benar")
        check("applied: 1" in stdout, "hitung applied benar")

        summary_path = os.path.join(root, "Summaries", "daily_" + target_date + ".md")
        check(os.path.exists(summary_path), "berkas Summaries/daily_<date>.md dibuat")
        with open(summary_path, "r", encoding="utf-8") as handle:
            content = handle.read()
        lines = content.rstrip("\n").split("\n")
        check(len(lines) <= 40, "ringkasan maksimal 40 baris (aktual " + str(len(lines)) + ")")
        check(len(lines) <= 20, "ringkasan ringkas untuk chat (aktual " + str(len(lines)) + " baris)")
        check("PT Tinggi" in content, "lowongan dengan skor tertinggi masuk daftar")
        check(target_date in content, "tanggal ringkasan tercetak")

        top_section = content.split("Lowongan Teratas")[-1]
        numbered = [line for line in top_section.split("\n") if line.strip()[:1].isdigit()]
        check(
            len(numbered) <= 5,
            "maksimal 5 lowongan teratas ditampilkan (aktual " + str(len(numbered)) + ")",
        )
        check("Data Analyst" in top_section, "lowongan skor 5 ada di bagian teratas")
        check(
            top_section.index("Data Analyst") < top_section.index("Business Analyst"),
            "urutan skor menurun",
        )
        check(
            top_section.index("Business Analyst") < top_section.index("PT Rendah"),
            "lowongan beresolusi terendah berada di urutan paling akhir",
        )

        with open(summary_path, "rb") as handle:
            check(b"\r\n" not in handle.read(), "line ending LF pada berkas ringkasan")

        default_run = run(DAILY, [root])
        check(default_run.returncode == 0, "exit code 0 tanpa --date")
        helped = run(DAILY, ["--help"])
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

#!/usr/bin/env python3
"""Uji upsert_job.py: dedupe, pembaruan, id berurutan, dan dry-run."""

import csv
import json
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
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


def rows(root):
    """Baca Data/jobs.csv sebagai list dict."""
    path = os.path.join(root, "Data", "jobs.csv")
    with open(path, "r", encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))


def main():
    root = tempfile.mkdtemp(prefix="linkedin-upsert-")
    try:
        print("Uji upsert_job.py di " + root)
        init = run(INIT, [root, "--user-key", "budi"])
        check(init.returncode == 0, "workspace awal disiapkan")

        payload = {
            "company": "PT Contoh",
            "role": "Data Analyst",
            "url": "https://www.linkedin.com/jobs/view/111",
            "location": "Jakarta",
            "type": "hybrid",
            "source": "linkedin",
            "salary": "7000000",
            "match_score": 4,
            "notes": "shortlist",
        }
        first = run(UPSERT, [root, "--json", json.dumps(payload)])
        check(first.returncode == 0, "exit code 0 saat menambah lowongan")
        result = json.loads(first.stdout.strip().splitlines()[-1])
        check(result.get("action") == "added", "action = added")
        check(result.get("id") == "J-0001", "id pertama = J-0001")

        data = rows(root)
        check(len(data) == 1, "satu baris tersimpan")
        check(data[0].get("status") == "found", "status default found")
        check(data[0].get("match_score") == "4", "match_score tersimpan")
        check(data[0].get("date_found") != "", "date_found terisi otomatis")
        first_date = data[0].get("date_found")

        update_payload = dict(payload)
        update_payload["salary"] = "8000000"
        update_payload["notes"] = ""
        update_payload["location"] = "Bandung"
        second = run(UPSERT, [root, "--json", json.dumps(update_payload)])
        result2 = json.loads(second.stdout.strip().splitlines()[-1])
        check(result2.get("action") == "updated", "action = updated untuk company+role+url sama")
        check(result2.get("id") == "J-0001", "id tidak berubah saat pembaruan")
        data = rows(root)
        check(len(data) == 1, "tetap satu baris setelah pembaruan")
        check(data[0].get("salary") == "8000000", "salary diperbarui")
        check(data[0].get("notes") == "shortlist", "field kosong tidak menimpa nilai lama")
        check(data[0].get("location") == "Bandung", "lokasi diperbarui")
        check(data[0].get("date_found") == first_date, "date_found tidak berubah saat pembaruan")

        other_url = dict(payload)
        other_url["url"] = "https://www.linkedin.com/jobs/view/222"
        third = run(UPSERT, [root, "--json", json.dumps(other_url)])
        result3 = json.loads(third.stdout.strip().splitlines()[-1])
        check(result3.get("action") == "added", "company+role sama dengan URL beda -> baris baru")
        check(result3.get("id") == "J-0002", "id kedua = J-0002")
        check(len(rows(root)) == 2, "dua baris tersimpan")

        messy = dict(payload)
        messy["company"] = "  pt contoh "
        messy["role"] = "data   analyst"
        fourth = run(UPSERT, [root, "--json", json.dumps(messy)])
        result4 = json.loads(fourth.stdout.strip().splitlines()[-1])
        check(result4.get("action") == "updated", "dedupe case-insensitive dan spasi dirapikan")
        check(len(rows(root)) == 2, "tidak ada baris tambahan dari duplikat")

        dry_payload = dict(payload)
        dry_payload["company"] = "PT Dryrun"
        dry = run(UPSERT, [root, "--json", json.dumps(dry_payload), "--dry-run"])
        check(dry.returncode == 0, "exit code 0 untuk --dry-run")
        check(len(rows(root)) == 2, "--dry-run tidak menulis berkas")

        missing = run(UPSERT, [root, "--json", json.dumps({"company": "PT X"})])
        check(missing.returncode != 0, "exit code bukan 0 bila company/role kosong")

        helped = run(UPSERT, ["--help"])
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

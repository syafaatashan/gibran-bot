#!/usr/bin/env python3
"""Uji score_job.py: skor 1-5, hard_fail, dan ringkasan alasan."""

import json
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
SCORE = os.path.join(HERE, "score_job.py")
FAILURES = []
TOTAL = 0

PROFILE = {
    "user_key": "budi",
    "full_name": "Budi Pratama",
    "email": "budi@example.test",
    "targets": {
        "roles": ["data analyst", "business analyst"],
        "industries": ["fintech"],
        "seniority": "mid",
        "locations": ["jakarta"],
        "remote_ok": False,
        "hybrid_ok": True,
        "min_salary": 5000000,
        "currency": "IDR",
    },
}

RESUME = """# Resume Master

Skills: SQL, Python, Excel, Analisis Data.
"""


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


def score(root, payload, explain=False):
    """Jalankan score_job.py dan kembalikan hasil JSON."""
    args = [root, "--json", json.dumps(payload)]
    if explain:
        args.append("--explain")
    result = run(SCORE, args)
    if result.returncode != 0:
        return None, result
    return json.loads(result.stdout.strip().splitlines()[-1]), result


def write_profile(root, profile):
    """Tulis Data/profile.json untuk fixture."""
    data_dir = os.path.join(root, "Data")
    os.makedirs(data_dir, exist_ok=True)
    with open(os.path.join(data_dir, "profile.json"), "w", encoding="utf-8", newline="\n") as handle:
        json.dump(profile, handle, ensure_ascii=False, indent=2)
        handle.write("\n")


def main():
    root = tempfile.mkdtemp(prefix="linkedin-score-")
    try:
        print("Uji score_job.py di " + root)
        write_profile(root, PROFILE)
        master_dir = os.path.join(root, "Master")
        os.makedirs(master_dir, exist_ok=True)
        with open(os.path.join(master_dir, "resume.md"), "w", encoding="utf-8", newline="\n") as handle:
            handle.write(RESUME)

        perfect = {
            "role": "Data Analyst",
            "location": "Jakarta",
            "type": "hybrid",
            "seniority": "mid",
            "salary": 7000000,
            "keywords": ["sql"],
        }
        result, _ = score(root, perfect)
        check(result is not None, "keluaran JSON terbaca")
        check(result.get("score") == 5, "kecocokan penuh bernilai 5 (aktual " + str(result.get("score")) + ")")
        check(result.get("hard_fail") is False, "kecocokan penuh bukan hard_fail")
        check(isinstance(result.get("reasons"), list) and len(result["reasons"]) >= 3, "alasan singkat tersedia")
        check(
            all(isinstance(reason, str) and reason for reason in result.get("reasons", [])),
            "semua alasan berupa teks",
        )

        mismatch = dict(perfect)
        mismatch["role"] = "Sales Manager"
        mismatch["keywords"] = ["penjualan"]
        result2, _ = score(root, mismatch)
        check(result2.get("hard_fail") is True, "role tidak cocok menjadi hard_fail")
        check(result2.get("score") == 1, "role tidak cocok bernilai 1")

        wrong_place = dict(perfect)
        wrong_place["location"] = "Surabaya"
        wrong_place["type"] = "onsite"
        result3, _ = score(root, wrong_place)
        check(result3.get("hard_fail") is True, "lokasi tidak cocok dengan remote_ok=false menjadi hard_fail")
        check(result3.get("score") == 1, "lokasi tidak cocok bernilai 1")

        remote_profile = json.loads(json.dumps(PROFILE))
        remote_profile["targets"]["remote_ok"] = True
        write_profile(root, remote_profile)
        result4, _ = score(root, wrong_place)
        check(result4.get("hard_fail") is False, "remote_ok=true mencegah hard_fail lokasi")
        write_profile(root, PROFILE)

        low_salary = dict(perfect)
        low_salary["salary"] = 3000000
        result5, _ = score(root, low_salary)
        check(
            result5.get("score") < result.get("score"),
            "gaji di bawah minimum menurunkan skor",
        )

        unknown_type = dict(perfect)
        unknown_type["type"] = ""
        unknown_type["location"] = ""
        result6, _ = score(root, unknown_type)
        check(result6 is not None and 1 <= result6.get("score", 0) <= 5, "skor tetap pada rentang 1-5")

        explained, _ = score(root, perfect, explain=True)
        check("explain" in explained, "--explain menambah rincian")
        check("raw" in explained.get("explain", {}), "--explain memuat skor mentah")
        check("signals" in explained.get("explain", {}), "--explain memuat rincian sinyal")

        broken = os.path.join(root, "kosong")
        os.makedirs(os.path.join(broken, "Data"), exist_ok=True)
        result7, proc = score(broken, perfect)
        check(result7 is None and proc.returncode != 0, "exit code bukan 0 bila profil tidak ada")

        helped = run(SCORE, ["--help"])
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

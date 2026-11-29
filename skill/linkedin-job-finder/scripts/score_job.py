#!/usr/bin/env python3
"""Nilai kecocokan satu lowongan (1-5) berdasarkan Data/profile.json.

Skor Tentatif:
  5 = semua cocok, 4 = cocok kuat, 3 = sebagian, 2 = lemah, 1 = tidak cocok.

Sinyal yang dipakai:
  role      : role cocok dengan targets.roles, atau keyword lowongan cocok dengan skill profil
  location  : lokasi masuk targets.locations, tipe remote/hybrid sesuai remote_ok/hybrid_ok
  seniority : seniority lowongan dibanding targets.seniority
  salary    : gaji lowongan dibanding targets.min_salary
  industry  : industri lowongan dibanding targets.industries

hard_fail = true bila role sama sekali tidak cocok, atau lokasi tidak cocok
lalu remote_ok = false.

Hanya pustaka standar Python (3.9+), jalan di Windows maupun Linux.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys

STOPWORDS = {
    "and", "or", "the", "of", "at", "in", "for", "with", "to", "a", "an",
    "dan", "atau", "yang", "di", "ke", "dari", "untuk", "pada",
}

SIGNAL_WEIGHTS = {
    "role": 1.0,
    "location": 1.0,
    "seniority": 0.5,
    "salary": 0.5,
    "industry": 0.5,
}


def norm(value):
    """Normalisasi teks: huruf kecil, spasi dirapikan."""
    return " ".join(str(value or "").strip().lower().split())


def tokens(value):
    """Token bermakna dari teks; stopword umum dibuang."""
    raw = re.findall(r"[a-z0-9+#]+", norm(value))
    return {token for token in raw if len(token) > 1 and token not in STOPWORDS}


def parse_salary(value):
    """Ubah teks gaji menjadi angka; None kalau tidak terbaca."""
    if value is None or value == "" or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value)
    text = str(value)
    match = re.search(r"[0-9][0-9.,]*", text)
    if not match:
        return None
    digits = re.sub(r"[^0-9]", "", match.group(0))
    if not digits:
        return None
    amount = float(digits)
    lowered = text.lower()
    if "juta" in lowered and amount < 1000:
        amount *= 1000000
    elif "ribu" in lowered and amount < 1000:
        amount *= 1000
    return amount


def score_role(job_role, job_keywords, targets, profile_tokens):
    """Nilai kecocokan role terhadap target (1.0 / 0.6 / 0.4 / 0.0)."""
    role = norm(job_role)
    role_tokens = tokens(job_role)
    keyword_tokens = tokens(" ".join(job_keywords))
    best = 0.0
    reason = "role '" + str(job_role or "-") + "' tidak punya kesamaan dengan daftar target"

    for target in targets.get("roles") or []:
        target_norm = norm(target)
        if not target_norm:
            continue
        if (
            len(role) >= 4
            and len(target_norm) >= 4
            and (role == target_norm or role in target_norm or target_norm in role)
        ):
            return 1.0, "role '" + str(job_role) + "' cocok dengan target '" + str(target) + "'"
        shared = role_tokens & tokens(target)
        if shared and best < 0.6:
            best = 0.6
            reason = (
                "role '" + str(job_role) + "' berbagi kata kunci '" + ", ".join(sorted(shared))
                + "' dengan target '" + str(target) + "'"
            )

    if keyword_tokens and profile_tokens:
        shared = keyword_tokens & profile_tokens
        if shared and best < 0.4:
            best = 0.4
            reason = (
                "keyword lowongan ('" + ", ".join(sorted(shared)) + "') cocok dengan skill profil"
            )
    return best, reason


def score_location(job_location, job_type, targets):
    """Nilai kecocokan lokasi; hasil: (cocok, bobot, alasan)."""
    remote_ok = bool(targets.get("remote_ok"))
    hybrid_ok = bool(targets.get("hybrid_ok"))
    location = norm(job_location)
    locations = [norm(item) for item in (targets.get("locations") or []) if norm(item)]
    matched = False
    for target_location in locations:
        if location and (
            location == target_location
            or location in target_location
            or target_location in location
        ):
            matched = True
            break

    kind = norm(job_type)
    if kind == "remote":
        if remote_ok:
            return True, 1.0, "tipe remote diterima (remote_ok=true)"
        return False, 0.0, "tipe remote tidak diterima (remote_ok=false)"
    if kind == "hybrid":
        if hybrid_ok:
            return True, 1.0, "tipe hybrid diterima (hybrid_ok=true)"
        if matched:
            return True, 0.5, "tipe hybrid di lokasi target"
        return False, -0.5, "tipe hybrid tidak diterima"
    if matched:
        return True, 1.0, "lokasi '" + str(job_location) + "' ada di daftar target"
    if remote_ok:
        return False, -0.5, (
            "lokasi '" + str(job_location) + "' di luar daftar target, "
            "remote_ok=true jadi masih mungkin"
        )
    return False, 0.0, (
        "lokasi '" + str(job_location) + "' di luar daftar target dan remote_ok=false"
    )


def score_seniority(job_seniority, targets):
    """Nilai kecocokan seniority terhadap target."""
    target = norm(targets.get("seniority"))
    value = norm(job_seniority)
    if not target:
        return 0.0, "seniority target belum diatur"
    if not value:
        return 0.0, "seniority lowongan tidak dicantumkan"
    if value == target:
        return 0.5, "seniority '" + str(job_seniority) + "' cocok dengan target"
    if value in target or target in value:
        return 0.25, "seniority '" + str(job_seniority) + "' mendekati target"
    return -0.5, "seniority '" + str(job_seniority) + "' berbeda dari target"


def score_salary(job_salary, targets):
    """Nilai kecocokan gaji terhadap minimum target."""
    minimum = targets.get("min_salary")
    if minimum in (None, "", 0):
        return 0.0, "target gaji minimum belum diatur"
    amount = parse_salary(job_salary)
    if amount is None:
        return 0.0, "gaji tidak dicantumkan di lowongan"
    try:
        floor = float(minimum)
    except (TypeError, ValueError):
        return 0.0, "target gaji minimum belum bisa dibaca"
    if amount >= floor:
        return 0.5, "gaji di atas minimum target"
    return -0.5, "gaji di bawah minimum target"


def score_industry(job_text, targets):
    """Nilai kecocokan industri terhadap target."""
    industries = [norm(item) for item in (targets.get("industries") or []) if norm(item)]
    if not industries:
        return 0.0, "industri target belum diatur"
    text = norm(job_text)
    text_tokens = tokens(job_text)
    for industry in industries:
        if industry in text or (tokens(industry) & text_tokens):
            return 0.5, "industri '" + industry + "' sesuai target"
    return 0.0, "industri tidak terverifikasi"


def to_score(raw):
    """Ubah skor mentah (3.0 + jumlah bobot) menjadi angka 1-5."""
    if raw >= 5.5:
        return 5
    if raw >= 4.2:
        return 4
    if raw >= 2.8:
        return 3
    if raw >= 1.4:
        return 2
    return 1


def build_parser():
    parser = argparse.ArgumentParser(
        prog="score_job.py",
        description="Nilai kecocokan lowongan (1-5) dari Data/profile.json.",
        epilog=(
            "Contoh:\n"
            '  python score_job.py /home/user/linkedin-jobs --json \'{"role":"Data Analyst",'
            '"location":"Jakarta","type":"hybrid","seniority":"mid","salary":7000000,'
            '"keywords":["sql","python"]}\''
        ),
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("root", help="Folder root milik user")
    parser.add_argument(
        "--json",
        required=True,
        dest="payload",
        help='Data lowongan JSON: role, location, type, seniority, salary, keywords',
    )
    parser.add_argument(
        "--explain",
        action="store_true",
        help="Tambahkan rincian perhitungan dan target profil pada hasil",
    )
    return parser


def main(argv=None):
    parser = build_parser()
    args = parser.parse_args(argv)

    root = os.path.abspath(os.path.expanduser(args.root))
    profile_path = os.path.join(root, "Data", "profile.json")
    if not os.path.exists(profile_path):
        print(
            "Profil tidak ditemukan: " + profile_path + ". Jalankan init_workspace.py dulu.",
            file=sys.stderr,
        )
        return 2
    try:
        with open(profile_path, "r", encoding="utf-8-sig") as handle:
            profile = json.load(handle)
    except (ValueError, OSError) as exc:
        print("Profil tidak bisa dibaca: " + str(exc), file=sys.stderr)
        return 2
    if not isinstance(profile, dict):
        print("Format Data/profile.json tidak valid.", file=sys.stderr)
        return 2

    try:
        payload = json.loads(args.payload)
    except ValueError as exc:
        print("JSON tidak valid: " + str(exc), file=sys.stderr)
        return 2
    if not isinstance(payload, dict):
        print("--json harus berisi objek JSON.", file=sys.stderr)
        return 2

    targets = profile.get("targets") or {}

    job_role = str(payload.get("role") or "")
    job_keywords = payload.get("keywords") or []
    if isinstance(job_keywords, str):
        job_keywords = [job_keywords]
    job_keywords = [str(item) for item in job_keywords]
    job_text = " ".join([job_role] + job_keywords + [str(payload.get("industry") or "")])

    profile_tokens = set()
    resume_path = os.path.join(root, "Master", "resume.md")
    if os.path.exists(resume_path):
        try:
            with open(resume_path, "r", encoding="utf-8-sig", errors="replace") as handle:
                profile_tokens |= tokens(handle.read()[:6000])
        except OSError:
            pass
    profile_tokens |= tokens(profile.get("headline"))

    role_value, role_reason = score_role(job_role, job_keywords, targets, profile_tokens)
    location_ok, location_value, location_reason = score_location(
        payload.get("location"), payload.get("type"), targets
    )
    seniority_value, seniority_reason = score_seniority(payload.get("seniority"), targets)
    salary_value, salary_reason = score_salary(payload.get("salary"), targets)
    industry_value, industry_reason = score_industry(job_text, targets)

    hard_fail = False
    if role_value <= 0.0:
        hard_fail = True
    if not location_ok and not bool(targets.get("remote_ok")):
        hard_fail = True

    raw = 3.0 + role_value + location_value + seniority_value + salary_value + industry_value
    score = 1 if hard_fail else to_score(raw)

    result = {
        "score": score,
        "reasons": [role_reason, location_reason, seniority_reason, salary_reason, industry_reason],
        "hard_fail": hard_fail,
    }

    if args.explain:
        result["explain"] = {
            "raw": round(raw, 2),
            "signals": {
                "role": role_value,
                "location": location_value,
                "seniority": seniority_value,
                "salary": salary_value,
                "industry": industry_value,
            },
            "weights": SIGNAL_WEIGHTS,
            "thresholds": {"5": 5.5, "4": 4.2, "3": 2.8, "2": 1.4},
            "profile": {
                "roles": list(targets.get("roles") or []),
                "locations": list(targets.get("locations") or []),
                "industries": list(targets.get("industries") or []),
                "seniority": targets.get("seniority", ""),
                "remote_ok": bool(targets.get("remote_ok")),
                "hybrid_ok": bool(targets.get("hybrid_ok")),
                "min_salary": targets.get("min_salary"),
            },
        }

    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""fetch_jobs_api.py - ambil lowongan dari API publik (tidak diblokir IP datacenter).

Sumber: Remotive, Arbeitnow, Jobicy, Greenhouse ATS, Lever ATS.
Keluar: CSV sesuai skema Data/jobs.csv + ringkasan ke stdout.

Pakai:
  python3 fetch_jobs_api.py --keywords data,analyst --location indonesia,remote \\
      --out "$ROOT/Data/jobs_api.csv" --limit 40
  python3 fetch_jobs_api.py --keywords data --greenhouse tokopedia,gojek --lever ""

Semua pakai stdlib saja (tanpa pip install).
"""
import argparse
import csv
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

UA = 'GibranBot/1.0 (+bot lowongan; kontak via user)'
COLUMNS = ['date_found', 'company', 'role', 'type', 'location', 'url',
           'contact_name', 'contact_email', 'contact_linkedin', 'salary_range',
           'match_score', 'notes', 'status']


def fetch(url, timeout=25):
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            body = res.read().decode('utf-8', 'replace')
        return json.loads(body)
    except urllib.error.HTTPError as e:
        return None
    except Exception:
        return None


def today():
    return datetime.now(timezone.utc).strftime('%Y-%m-%d')


def row(company, role, url, location='', jtype='remote', salary='', notes='',
        contact_name='', contact_email='', contact_linkedin=''):
    return {
        'date_found': today(),
        'company': (company or '').strip()[:80],
        'role': (role or '').strip()[:120],
        'type': jtype or 'remote',
        'location': (location or '').strip()[:80],
        'url': (url or '').strip()[:400],
        'contact_name': (contact_name or '').strip()[:60],
        'contact_email': (contact_email or '').strip()[:80],
        'contact_linkedin': (contact_linkedin or '').strip()[:120],
        'salary_range': (salary or '').strip()[:60],
        'match_score': '',
        'notes': (notes or '').strip()[:200],
        'status': 'found',
    }


def remotive(kw):
    out = []
    for k in kw:
        u = 'https://remotive.com/api/remote-jobs?search=' + urllib.parse.quote(k)
        j = fetch(u)
        items = []
        if isinstance(j, list):
            items = j
        elif isinstance(j, dict):
            items = j.get('jobs') or []
        for x in items:
            out.append(row(x.get('company_name'), x.get('title'), x.get('url'),
                          x.get('candidate_required_location') or 'Remote',
                          'remote', str(x.get('salary') or ''),
                          'remotive; tags=' + ','.join(x.get('tags') or []),
                          x.get('company_name') or ''))
    return out


def arbeitnow(kw):
    out = []
    j = fetch('https://www.arbeitnow.com/api/job-board-api')
    for x in (j or {}).get('data', []) if isinstance(j, dict) else []:
        blob = ' '.join([str(x.get('title') or ''), str(x.get('company') or ''),
                         str(x.get('description') or '')[:400]]).lower()
        if kw and not any(k in blob for k in kw):
            continue
        out.append(row(x.get('company_name') or x.get('company'), x.get('title'),
                      x.get('url'),
                      (x.get('location') or ('Remote' if x.get('remote') else 'Onsite')),
                      'remote' if x.get('remote') else 'onsite', '', 'arbeitnow'))
    return out


def jobicy(kw):
    out = []
    for k in (kw or ['']):
        u = 'https://jobicy.com/api/v2/remote-jobs?count=50'
        if k:
            u += '&tag=' + urllib.parse.quote(k)
        j = fetch(u)
        items = (j or {}).get('jobs', []) if isinstance(j, dict) else (j or [])
        for x in items:
            company = (x.get('companyName') or x.get('company') or '')
            if isinstance(company, dict):
                company = company.get('name') or ''
            out.append(row(company, x.get('jobTitle') or x.get('title'),
                          x.get('url'), x.get('jobGeo') or 'Remote', 'remote',
                          str(x.get('annualSalaryMin') or ''), 'jobicy'))
    return out


def greenhouse(slugs, kw):
    out = []
    for slug in slugs:
        j = fetch('https://boards-api.greenhouse.io/v1/boards/' +
                  urllib.parse.quote(slug) + '/jobs?content=true')
        for x in (j or {}).get('jobs', []) if isinstance(j, dict) else []:
            loc = ''
            try:
                loc = (x.get('location') or {}).get('name', '')
            except Exception:
                loc = ''
            title = x.get('title') or ''
            blob = (title + ' ' + slug).lower()
            if kw and not any(k in blob for k in kw):
                continue
            out.append(row(slug.replace('-', ' ').title(), title, x.get('absolute_url'),
                          loc, 'onsite', '', 'greenhouse:' + slug))
    return out


def lever(slugs, kw):
    out = []
    for slug in slugs:
        j = fetch('https://api.lever.co/v0/postings/' + urllib.parse.quote(slug) + '?mode=json')
        items = j if isinstance(j, list) else []
        for x in items:
            title = x.get('text') or ''
            blob = (title + ' ' + slug).lower()
            if kw and not any(k in blob for k in kw):
                continue
            cats = x.get('categories') or {}
            out.append(row(cats.get('team') or slug, title, x.get('hostedUrl') or x.get('applyUrl'),
                          (x.get('categories') or {}).get('location') or '',
                          'onsite', '', 'lever:' + slug))
    return out


def main(argv):
    ap = argparse.ArgumentParser()
    ap.add_argument('--keywords', default='')
    ap.add_argument('--location', default='')
    ap.add_argument('--greenhouse', default='')
    ap.add_argument('--lever', default='')
    ap.add_argument('--out', default='')
    ap.add_argument('--limit', type=int, default=40)
    a = ap.parse_args(argv)

    kw = [k.strip().lower() for k in a.keywords.split(',') if k.strip()]
    loc = [l.strip().lower() for l in a.location.split(',') if l.strip()]
    gh = [s.strip() for s in a.greenhouse.split(',') if s.strip()]
    lv = [s.strip() for s in a.lever.split(',') if s.strip()]

    rows = []
    errors = []
    for name, fn in (('remotive', lambda: remotive(kw)),
                     ('arbeitnow', lambda: arbeitnow(kw)),
                     ('jobicy', lambda: jobicy(kw)),
                     ('greenhouse', lambda: greenhouse(gh, kw)),
                     ('lever', lambda: lever(lv, kw))):
        try:
            got = fn()
            rows.extend(got)
            print('sumber ' + name + ': ' + str(len(got)) + ' lowongan', file=sys.stderr)
        except Exception as e:
            errors.append(name + '=' + str(e)[:60])

    if loc:
        rows = [r for r in rows
                if any(l in (r['location'] or '').lower() for l in loc)
                or 'remote' in (r['location'] or '').lower()
                or 'worldwide' in (r['location'] or '').lower()]

    seen = set()
    uniq = []
    for r in rows:
        k = (r['company'].lower(), r['role'].lower(), r['url'][:120])
        if k in seen:
            continue
        seen.add(k)
        uniq.append(r)
    uniq = uniq[: max(1, a.limit)]

    if a.out:
        os.makedirs(os.path.dirname(os.path.abspath(a.out)) or '.', exist_ok=True)
        with open(a.out, 'w', newline='', encoding='utf-8') as f:
            w = csv.DictWriter(f, fieldnames=COLUMNS)
            w.writeheader()
            for r in uniq:
                w.writerow(r)
    print(json.dumps({'total': len(uniq), 'out': a.out, 'errors': errors},
                     ensure_ascii=False))
    for r in uniq[:10]:
        print('- ' + r['company'] + ' | ' + r['role'] + ' | ' + r['location'] + ' | ' + r['url'][:90])
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))

# Browser session dengan profil persisten

Browser biasa (mode `--isolated`) selalu mulai dari profil kosong, jadi **login
LinkedIn hilang di setiap giliran**. WAJIB pakai helper di bawah: profil Chrome
disimpan di folder yang sama antar giliran, sehingga user cukup login **satu kali**.

## Aturan

1. Semua browsing LinkedIn (SCAN dan APPLY) lewat `browser_session.py`.
2. Profil default: `/workspace/output/browser_profile`. Kalau user punya key,
   pakai `--profile /workspace/output/browser_profile_<user_key>` supaya antar user tidak bercampur.
3. Kalau `browser_session.py` gagal (mis. Playwright tidak ada), laporkan ke
   user; jangan diam-diam ganti ke browser tanpa profil karena login akan hilang.
4. Setelah user berhasil login, jalankan langkah `marker:login_ok` lalu
   `markercheck:login_ok` di giliran berikutnya untuk memastikan profil bertahan.

## Cara pakai

Script tidak ada di filesystem agent (mode cloud-agent hanya membawa teks .md),
jadi **tulis dulu** sumbernya ke workspace, lalu jalankan:

```bash
cat > /workspace/browser_session.py <<'PY'
#!/usr/bin/env python3
"""browser_session.py - sesi browser dengan profil PERSISTEN.

Tujuan: login LinkedIn (dan cookie lain) HARUS bertahan antar giliran.
Browser tanpa --user-data-dir (atau mode --isolated) selalu mulai dari profil
bersih, jadi user harus login ulang tiap giliran. Script ini memakai
launch_persistent_context sehingga profil tersimpan di folder yang sama.

Perintah (DSL langkah, dipisah titik koma):
  open:<url>          buka URL
  wait:<ms>           tunggu (default 2500)
  shot                ambil screenshot -> frame_latest.png
  click:<x>,<y>       klik koordinat viewport
  type:<teks>         ketik teks di elemen yang fokus
  keys:<nama>         tekan tombol: Back, Forward, Reload, Enter, Escape
  scroll:up|down      gulir +-700 px
  marker:<nama>       tulis penanda ke localStorage (uji persistensi)
  markercheck:<nama>  baca penanda dari localStorage
  cookies             jumlah cookie yang tersimpan di profil

Semua langkah menulis frame_latest.png + frame_status.json supaya bot bisa
menampilkan frame live ke user.
"""
import json
import os
import subprocess
import sys
import time

DEFAULT_PROFILE = "/workspace/output/browser_profile"
DEFAULT_OUT = "/workspace/output"
FRAME_NAME = "frame_latest.png"
STATUS_NAME = "frame_status.json"

CHROMIUM_CANDIDATES = [
    "/usr/local/bin/chromium-headless",
    "/usr/local/bin/chromium",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
    "/opt/google/chrome/chrome",
]


def die(msg, code=1):
    sys.stderr.write("ERROR: " + str(msg) + "\n")
    sys.exit(code)


def find_chromium():
    for p in CHROMIUM_CANDIDATES:
        if os.path.exists(p):
            return p
    return None


def write_status(out_dir, step, caption, url="", goal="browse"):
    st = {
        "goal": goal,
        "url": url,
        "step": step,
        "caption": caption,
        "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    path = os.path.join(out_dir, STATUS_NAME)
    try:
        with open(path, "w", encoding="utf-8") as f:
            json.dump(st, f, ensure_ascii=False, indent=2)
    except Exception:
        pass
    return st


def save_frame(page, out_dir, step, caption):
    path = os.path.join(out_dir, FRAME_NAME)
    try:
        page.screenshot(path=path)
    except Exception as e:
        write_status(out_dir, step, "gagal screenshot: " + str(e)[:120], page.url)
        return None
    write_status(out_dir, step, caption, page.url)
    return path


def parse_steps(raw):
    out = []
    for chunk in str(raw or "").split(";"):
        chunk = chunk.strip()
        if not chunk:
            continue
        if ":" in chunk:
            name, _, arg = chunk.partition(":")
            out.append((name.strip().lower(), arg))
        else:
            out.append((chunk.lower(), ""))
    return out


def run_cli_fallback(steps_raw, profile, out_dir, reason):
    """Mode cadangan: Chromium CLI (open + shot) tanpa Playwright."""
    exe = find_chromium()
    if not exe:
        die("Playwright tidak tersedia (" + reason + ") dan Chromium tidak ditemukan", 2)
    report = {"steps": [], "profile": profile, "mode": "cli-fallback",
              "chromium": exe, "catatan": "Playwright tidak tersedia: " + reason}
    for name, arg in parse_steps(steps_raw):
        if name not in ("open", "shot", "wait"):
            report["steps"].append({"step": name, "ok": False,
                                      "note": "butuh Playwright (tidak ada di runtime)"})
            continue
        if name == "wait":
            time.sleep(min(float(arg or 2500) / 1000.0, 10))
            continue
        url = arg if name == "open" else "about:blank"
        frame = os.path.join(out_dir, FRAME_NAME)
        cmd = [exe, "--headless", "--disable-gpu", "--no-sandbox",
               "--disable-dev-shm-usage", "--hide-scrollbars",
               "--user-data-dir=" + profile, "--window-size=1280,900",
               "--virtual-time-budget=9000", "--screenshot=" + frame]
        if name == "open":
            cmd.append(url)
        try:
            subprocess.run(cmd, timeout=120, stdout=subprocess.DEVNULL,
                           stderr=subprocess.DEVNULL)
            ok = os.path.exists(frame)
            report["steps"].append({"step": name, "ok": ok,
                                      "note": (url[:60] if name == "open" else "frame")})
            if ok:
                write_status(out_dir, name, "frame CLI fallback", url)
        except Exception as e:
            report["steps"].append({"step": name, "ok": False, "note": str(e)[:160]})
    try:
        files = []
        for root, dirs, names in os.walk(profile):
            for n in names:
                files.append(n)
            if len(files) > 400:
                break
        report["profile_files"] = len(files)
    except Exception:
        report["profile_files"] = -1
    print(json.dumps(report, ensure_ascii=False))
    return 0

def main(argv):
    profile = DEFAULT_PROFILE
    out_dir = DEFAULT_OUT
    steps_raw = ""
    for i, a in enumerate(argv):
        if a == "--profile" and i + 1 < len(argv):
            profile = argv[i + 1]
        elif a == "--out" and i + 1 < len(argv):
            out_dir = argv[i + 1]
        elif a == "--steps" and i + 1 < len(argv):
            steps_raw = argv[i + 1]
    if not steps_raw:
        die("wajib: --steps <dsl>")

    os.makedirs(profile, exist_ok=True)
    os.makedirs(out_dir, exist_ok=True)

    try:
        from playwright.sync_api import sync_playwright
    except Exception as e:
        # Fallback: Chromium CLI bisa buka + screenshot (profil tetap persisten),
        # tapi klik/ketik butuh Playwright.
        return run_cli_fallback(steps_raw, profile, out_dir, str(e)[:160])

    steps = parse_steps(steps_raw)
    exe = find_chromium()
    report = {"steps": [], "profile": profile, "chromium": exe or "bundled"}

    with sync_playwright() as p:
        kwargs = {
            "user_data_dir": profile,
            "headless": True,
            "viewport": {"width": 1280, "height": 900},
            "args": ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
        }
        if exe:
            kwargs["executable_path"] = exe
        ctx = p.chromium.launch_persistent_context(**kwargs)
        page = ctx.pages[0] if ctx.pages else ctx.new_page()
        page.set_default_timeout(45000)

        for name, arg in steps:
            note = ""
            try:
                if name == "open":
                    page.goto(arg, wait_until="domcontentloaded")
                    note = "buka " + arg[:60]
                elif name == "wait":
                    page.wait_for_timeout(int(arg or 2500))
                    note = "tunggu"
                elif name == "shot":
                    save_frame(page, out_dir, "shot", "halaman " + page.url[:80])
                    note = "frame diambil"
                elif name == "click":
                    xs = arg.split(",")
                    x = float(xs[0])
                    y = float(xs[1]) if len(xs) > 1 else 0
                    page.mouse.click(x, y)
                    page.wait_for_timeout(600)
                    note = "klik %d,%d" % (int(x), int(y))
                elif name == "type":
                    page.keyboard.type(arg, delay=25)
                    note = "ketik " + str(len(arg)) + " karakter"
                elif name == "keys":
                    key = {"back": "Backspace", "forward": "ArrowRight", "reload": "Control+R",
                           "enter": "Enter", "escape": "Escape"}.get(arg.lower(), arg)
                    page.keyboard.press(key)
                    page.wait_for_timeout(600)
                    note = "tekan " + key
                elif name == "scroll":
                    delta = -700 if arg.lower() == "up" else 700
                    page.mouse.wheel(0, delta)
                    page.wait_for_timeout(500)
                    note = "gulir " + arg
                elif name == "marker":
                    page.evaluate("v => localStorage.setItem('gibran_marker', v)", arg)
                    note = "marker " + arg
                elif name == "markercheck":
                    val = page.evaluate("() => localStorage.getItem('gibran_marker')")
                    note = "marker=" + str(val)
                    report["marker"] = val
                elif name == "cookies":
                    cookies = ctx.cookies()
                    report["cookies"] = len(cookies)
                    note = str(len(cookies)) + " cookie"
                else:
                    note = "langkah tak dikenal: " + name
            except Exception as e:
                note = "GAGAL " + name + ": " + str(e)[:160]
                report["steps"].append({"step": name, "ok": False, "note": note})
                save_frame(page, out_dir, name, note)
                continue
            report["steps"].append({"step": name, "ok": True, "note": note})
            if name not in ("wait",):
                save_frame(page, out_dir, name, note)

        try:
            ctx.close()
        except Exception:
            pass

    # Bukti profil bertahan: isi folder profil tidak kosong.
    try:
        files = []
        for root, dirs, names in os.walk(profile):
            for n in names:
                files.append(n)
            if len(files) > 400:
                break
        report["profile_files"] = len(files)
    except Exception:
        report["profile_files"] = -1

    print(json.dumps(report, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

PY
python3 /workspace/browser_session.py --profile /workspace/output/browser_profile --steps "open:https://www.linkedin.com/jobs/search/?keywords=data;wait:3000;shot"
```

## DSL langkah (pisah dengan titik koma)

| Langkah | Arti |
|---|---|
| `open:<url>` | buka URL |
| `wait:<ms>` | tunggu (default 2500) |
| `shot` | screenshot -> frame_latest.png |
| `click:<x>,<y>` | klik koordinat viewport 1280x900 |
| `type:<teks>` | ketik di elemen fokus |
| `keys:<Back|Forward|Reload|Enter|Escape>` | tekan tombol |
| `scroll:up|down` | gulir +-700px |
| `marker:<nama>` | tulis penanda localStorage (uji persistensi) |
| `markercheck:<nama>` | baca penanda localStorage |
| `cookies` | jumlah cookie di profil |

Setiap langkah menulis `frame_latest.png` + `frame_status.json` di folder
output, jadi user melihat halaman secara live di chat.

## Contoh: cek apakah login masih ada

```bash
python3 /workspace/browser_session.py --steps "open:https://www.linkedin.com/feed/;wait:3000;markercheck:login_ok;cookies;shot"
```

## Contoh: login manual sekali oleh user

```bash
python3 /workspace/browser_session.py --steps "open:https://www.linkedin.com/login;wait:3000;shot"
```

Lalu user memberi instruksi ketik + klik lewat keyboard take-over di chat; setelah
selesai, jalankan `marker:login_ok` agar giliran berikutnya bisa memverifikasi.

## Sumber script (salin utuh ke workspace)

```python```python
#!/usr/bin/env python3
"""browser_session.py - sesi browser dengan profil PERSISTEN.

Tujuan: login LinkedIn (dan cookie lain) HARUS bertahan antar giliran.
Browser tanpa --user-data-dir (atau mode --isolated) selalu mulai dari profil
bersih, jadi user harus login ulang tiap giliran. Script ini memakai
launch_persistent_context sehingga profil tersimpan di folder yang sama.

Perintah (DSL langkah, dipisah titik koma):
  open:<url>          buka URL
  wait:<ms>           tunggu (default 2500)
  shot                ambil screenshot -> frame_latest.png
  click:<x>,<y>       klik koordinat viewport
  type:<teks>         ketik teks di elemen yang fokus
  keys:<nama>         tekan tombol: Back, Forward, Reload, Enter, Escape
  scroll:up|down      gulir +-700 px
  marker:<nama>       tulis penanda ke localStorage (uji persistensi)
  markercheck:<nama>  baca penanda dari localStorage
  cookies             jumlah cookie yang tersimpan di profil

Semua langkah menulis frame_latest.png + frame_status.json supaya bot bisa
menampilkan frame live ke user.
"""
import json
import os
import subprocess
import sys
import time

DEFAULT_PROFILE = "/workspace/output/browser_profile"
DEFAULT_OUT = "/workspace/output"
FRAME_NAME = "frame_latest.png"
STATUS_NAME = "frame_status.json"

CHROMIUM_CANDIDATES = [
    "/usr/local/bin/chromium-headless",
    "/usr/local/bin/chromium",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
    "/opt/google/chrome/chrome",
]


def die(msg, code=1):
    sys.stderr.write("ERROR: " + str(msg) + "\n")
    sys.exit(code)


def find_chromium():
    for p in CHROMIUM_CANDIDATES:
        if os.path.exists(p):
            return p
    return None


def write_status(out_dir, step, caption, url="", goal="browse"):
    st = {
        "goal": goal,
        "url": url,
        "step": step,
        "caption": caption,
        "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    path = os.path.join(out_dir, STATUS_NAME)
    try:
        with open(path, "w", encoding="utf-8") as f:
            json.dump(st, f, ensure_ascii=False, indent=2)
    except Exception:
        pass
    return st


def save_frame(page, out_dir, step, caption):
    path = os.path.join(out_dir, FRAME_NAME)
    try:
        page.screenshot(path=path)
    except Exception as e:
        write_status(out_dir, step, "gagal screenshot: " + str(e)[:120], page.url)
        return None
    write_status(out_dir, step, caption, page.url)
    return path


def parse_steps(raw):
    out = []
    for chunk in str(raw or "").split(";"):
        chunk = chunk.strip()
        if not chunk:
            continue
        if ":" in chunk:
            name, _, arg = chunk.partition(":")
            out.append((name.strip().lower(), arg))
        else:
            out.append((chunk.lower(), ""))
    return out


def run_cli_fallback(steps_raw, profile, out_dir, reason):
    """Mode cadangan: Chromium CLI (open + shot) tanpa Playwright."""
    exe = find_chromium()
    if not exe:
        die("Playwright tidak tersedia (" + reason + ") dan Chromium tidak ditemukan", 2)
    report = {"steps": [], "profile": profile, "mode": "cli-fallback",
              "chromium": exe, "catatan": "Playwright tidak tersedia: " + reason}
    for name, arg in parse_steps(steps_raw):
        if name not in ("open", "shot", "wait"):
            report["steps"].append({"step": name, "ok": False,
                                      "note": "butuh Playwright (tidak ada di runtime)"})
            continue
        if name == "wait":
            time.sleep(min(float(arg or 2500) / 1000.0, 10))
            continue
        url = arg if name == "open" else "about:blank"
        frame = os.path.join(out_dir, FRAME_NAME)
        cmd = [exe, "--headless", "--disable-gpu", "--no-sandbox",
               "--disable-dev-shm-usage", "--hide-scrollbars",
               "--user-data-dir=" + profile, "--window-size=1280,900",
               "--virtual-time-budget=9000", "--screenshot=" + frame]
        if name == "open":
            cmd.append(url)
        try:
            subprocess.run(cmd, timeout=120, stdout=subprocess.DEVNULL,
                           stderr=subprocess.DEVNULL)
            ok = os.path.exists(frame)
            report["steps"].append({"step": name, "ok": ok,
                                      "note": (url[:60] if name == "open" else "frame")})
            if ok:
                write_status(out_dir, name, "frame CLI fallback", url)
        except Exception as e:
            report["steps"].append({"step": name, "ok": False, "note": str(e)[:160]})
    try:
        files = []
        for root, dirs, names in os.walk(profile):
            for n in names:
                files.append(n)
            if len(files) > 400:
                break
        report["profile_files"] = len(files)
    except Exception:
        report["profile_files"] = -1
    print(json.dumps(report, ensure_ascii=False))
    return 0

def main(argv):
    profile = DEFAULT_PROFILE
    out_dir = DEFAULT_OUT
    steps_raw = ""
    for i, a in enumerate(argv):
        if a == "--profile" and i + 1 < len(argv):
            profile = argv[i + 1]
        elif a == "--out" and i + 1 < len(argv):
            out_dir = argv[i + 1]
        elif a == "--steps" and i + 1 < len(argv):
            steps_raw = argv[i + 1]
    if not steps_raw:
        die("wajib: --steps <dsl>")

    os.makedirs(profile, exist_ok=True)
    os.makedirs(out_dir, exist_ok=True)

    try:
        from playwright.sync_api import sync_playwright
    except Exception as e:
        # Fallback: Chromium CLI bisa buka + screenshot (profil tetap persisten),
        # tapi klik/ketik butuh Playwright.
        return run_cli_fallback(steps_raw, profile, out_dir, str(e)[:160])

    steps = parse_steps(steps_raw)
    exe = find_chromium()
    report = {"steps": [], "profile": profile, "chromium": exe or "bundled"}

    with sync_playwright() as p:
        kwargs = {
            "user_data_dir": profile,
            "headless": True,
            "viewport": {"width": 1280, "height": 900},
            "args": ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
        }
        if exe:
            kwargs["executable_path"] = exe
        ctx = p.chromium.launch_persistent_context(**kwargs)
        page = ctx.pages[0] if ctx.pages else ctx.new_page()
        page.set_default_timeout(45000)

        for name, arg in steps:
            note = ""
            try:
                if name == "open":
                    page.goto(arg, wait_until="domcontentloaded")
                    note = "buka " + arg[:60]
                elif name == "wait":
                    page.wait_for_timeout(int(arg or 2500))
                    note = "tunggu"
                elif name == "shot":
                    save_frame(page, out_dir, "shot", "halaman " + page.url[:80])
                    note = "frame diambil"
                elif name == "click":
                    xs = arg.split(",")
                    x = float(xs[0])
                    y = float(xs[1]) if len(xs) > 1 else 0
                    page.mouse.click(x, y)
                    page.wait_for_timeout(600)
                    note = "klik %d,%d" % (int(x), int(y))
                elif name == "type":
                    page.keyboard.type(arg, delay=25)
                    note = "ketik " + str(len(arg)) + " karakter"
                elif name == "keys":
                    key = {"back": "Backspace", "forward": "ArrowRight", "reload": "Control+R",
                           "enter": "Enter", "escape": "Escape"}.get(arg.lower(), arg)
                    page.keyboard.press(key)
                    page.wait_for_timeout(600)
                    note = "tekan " + key
                elif name == "scroll":
                    delta = -700 if arg.lower() == "up" else 700
                    page.mouse.wheel(0, delta)
                    page.wait_for_timeout(500)
                    note = "gulir " + arg
                elif name == "marker":
                    page.evaluate("v => localStorage.setItem('gibran_marker', v)", arg)
                    note = "marker " + arg
                elif name == "markercheck":
                    val = page.evaluate("() => localStorage.getItem('gibran_marker')")
                    note = "marker=" + str(val)
                    report["marker"] = val
                elif name == "cookies":
                    cookies = ctx.cookies()
                    report["cookies"] = len(cookies)
                    note = str(len(cookies)) + " cookie"
                else:
                    note = "langkah tak dikenal: " + name
            except Exception as e:
                note = "GAGAL " + name + ": " + str(e)[:160]
                report["steps"].append({"step": name, "ok": False, "note": note})
                save_frame(page, out_dir, name, note)
                continue
            report["steps"].append({"step": name, "ok": True, "note": note})
            if name not in ("wait",):
                save_frame(page, out_dir, name, note)

        try:
            ctx.close()
        except Exception:
            pass

    # Bukti profil bertahan: isi folder profil tidak kosong.
    try:
        files = []
        for root, dirs, names in os.walk(profile):
            for n in names:
                files.append(n)
            if len(files) > 400:
                break
        report["profile_files"] = len(files)
    except Exception:
        report["profile_files"] = -1

    print(json.dumps(report, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

``````python
#!/usr/bin/env python3
"""browser_session.py - sesi browser dengan profil PERSISTEN.

Tujuan: login LinkedIn (dan cookie lain) HARUS bertahan antar giliran.
Browser tanpa --user-data-dir (atau mode --isolated) selalu mulai dari profil
bersih, jadi user harus login ulang tiap giliran. Script ini memakai
launch_persistent_context sehingga profil tersimpan di folder yang sama.

Perintah (DSL langkah, dipisah titik koma):
  open:<url>          buka URL
  wait:<ms>           tunggu (default 2500)
  shot                ambil screenshot -> frame_latest.png
  click:<x>,<y>       klik koordinat viewport
  type:<teks>         ketik teks di elemen yang fokus
  keys:<nama>         tekan tombol: Back, Forward, Reload, Enter, Escape
  scroll:up|down      gulir +-700 px
  marker:<nama>       tulis penanda ke localStorage (uji persistensi)
  markercheck:<nama>  baca penanda dari localStorage
  cookies             jumlah cookie yang tersimpan di profil

Semua langkah menulis frame_latest.png + frame_status.json supaya bot bisa
menampilkan frame live ke user.
"""
import json
import os
import sys
import time

DEFAULT_PROFILE = "/workspace/output/browser_profile"
DEFAULT_OUT = "/workspace/output"
FRAME_NAME = "frame_latest.png"
STATUS_NAME = "frame_status.json"

CHROMIUM_CANDIDATES = [
    "/usr/local/bin/chromium-headless",
    "/usr/local/bin/chromium",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
    "/opt/google/chrome/chrome",
]


def die(msg, code=1):
    sys.stderr.write("ERROR: " + str(msg) + "\n")
    sys.exit(code)


def find_chromium():
    for p in CHROMIUM_CANDIDATES:
        if os.path.exists(p):
            return p
    return None


def write_status(out_dir, step, caption, url="", goal="browse"):
    st = {
        "goal": goal,
        "url": url,
        "step": step,
        "caption": caption,
        "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    path = os.path.join(out_dir, STATUS_NAME)
    try:
        with open(path, "w", encoding="utf-8") as f:
            json.dump(st, f, ensure_ascii=False, indent=2)
    except Exception:
        pass
    return st


def save_frame(page, out_dir, step, caption):
    path = os.path.join(out_dir, FRAME_NAME)
    try:
        page.screenshot(path=path)
    except Exception as e:
        write_status(out_dir, step, "gagal screenshot: " + str(e)[:120], page.url)
        return None
    write_status(out_dir, step, caption, page.url)
    return path


def parse_steps(raw):
    out = []
    for chunk in str(raw or "").split(";"):
        chunk = chunk.strip()
        if not chunk:
            continue
        if ":" in chunk:
            name, _, arg = chunk.partition(":")
            out.append((name.strip().lower(), arg))
        else:
            out.append((chunk.lower(), ""))
    return out


def main(argv):
    profile = DEFAULT_PROFILE
    out_dir = DEFAULT_OUT
    steps_raw = ""
    for i, a in enumerate(argv):
        if a == "--profile" and i + 1 < len(argv):
            profile = argv[i + 1]
        elif a == "--out" and i + 1 < len(argv):
            out_dir = argv[i + 1]
        elif a == "--steps" and i + 1 < len(argv):
            steps_raw = argv[i + 1]
    if not steps_raw:
        die("wajib: --steps <dsl>")

    os.makedirs(profile, exist_ok=True)
    os.makedirs(out_dir, exist_ok=True)

    try:
        from playwright.sync_api import sync_playwright
    except Exception as e:
        die("Playwright tidak tersedia di runtime: " + str(e)[:160])

    steps = parse_steps(steps_raw)
    exe = find_chromium()
    report = {"steps": [], "profile": profile, "chromium": exe or "bundled"}

    with sync_playwright() as p:
        kwargs = {
            "user_data_dir": profile,
            "headless": True,
            "viewport": {"width": 1280, "height": 900},
            "args": ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
        }
        if exe:
            kwargs["executable_path"] = exe
        ctx = p.chromium.launch_persistent_context(**kwargs)
        page = ctx.pages[0] if ctx.pages else ctx.new_page()
        page.set_default_timeout(45000)

        for name, arg in steps:
            note = ""
            try:
                if name == "open":
                    page.goto(arg, wait_until="domcontentloaded")
                    note = "buka " + arg[:60]
                elif name == "wait":
                    page.wait_for_timeout(int(arg or 2500))
                    note = "tunggu"
                elif name == "shot":
                    save_frame(page, out_dir, "shot", "halaman " + page.url[:80])
                    note = "frame diambil"
                elif name == "click":
                    xs = arg.split(",")
                    x = float(xs[0])
                    y = float(xs[1]) if len(xs) > 1 else 0
                    page.mouse.click(x, y)
                    page.wait_for_timeout(600)
                    note = "klik %d,%d" % (int(x), int(y))
                elif name == "type":
                    page.keyboard.type(arg, delay=25)
                    note = "ketik " + str(len(arg)) + " karakter"
                elif name == "keys":
                    key = {"back": "Backspace", "forward": "ArrowRight", "reload": "Control+R",
                           "enter": "Enter", "escape": "Escape"}.get(arg.lower(), arg)
                    page.keyboard.press(key)
                    page.wait_for_timeout(600)
                    note = "tekan " + key
                elif name == "scroll":
                    delta = -700 if arg.lower() == "up" else 700
                    page.mouse.wheel(0, delta)
                    page.wait_for_timeout(500)
                    note = "gulir " + arg
                elif name == "marker":
                    page.evaluate("v => localStorage.setItem('gibran_marker', v)", arg)
                    note = "marker " + arg
                elif name == "markercheck":
                    val = page.evaluate("() => localStorage.getItem('gibran_marker')")
                    note = "marker=" + str(val)
                    report["marker"] = val
                elif name == "cookies":
                    cookies = ctx.cookies()
                    report["cookies"] = len(cookies)
                    note = str(len(cookies)) + " cookie"
                else:
                    note = "langkah tak dikenal: " + name
            except Exception as e:
                note = "GAGAL " + name + ": " + str(e)[:160]
                report["steps"].append({"step": name, "ok": False, "note": note})
                save_frame(page, out_dir, name, note)
                continue
            report["steps"].append({"step": name, "ok": True, "note": note})
            if name not in ("wait",):
                save_frame(page, out_dir, name, note)

        try:
            ctx.close()
        except Exception:
            pass

    # Bukti profil bertahan: isi folder profil tidak kosong.
    try:
        files = []
        for root, dirs, names in os.walk(profile):
            for n in names:
                files.append(n)
            if len(files) > 400:
                break
        report["profile_files"] = len(files)
    except Exception:
        report["profile_files"] = -1

    print(json.dumps(report, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

```

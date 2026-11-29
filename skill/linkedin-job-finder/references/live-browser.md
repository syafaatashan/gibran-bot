# Live browser remote (dikontrol user lewat URL publik)

Bot harus bisa menunjukkan browser **sungguhan** dan membiarkan user memegangnya:
layar dikirim keluar lewat Chrome DevTools Protocol (`Page.startScreencast`, JPEG),
input mouse/keyboard user dikirim balik (`Input.dispatchMouseEvent` / `dispatchKeyEvent`),
dan semuanya dijembatani tunnel publik supaya user cukup membuka satu URL.

## Bagian 1 - server (Node, tanpa dependensi)

Skrip `live_browser.cjs` (salin dari bagian 3 ke `/workspace/live_browser.cjs`):

- menyambung ke Chrome lewat CDP (`--remote-debugging-port=9222`),
- menjalankan `Page.startScreencast` (JPEG 1152x720, frame hanya saat halaman berubah),
- menerima input dari panel lewat WebSocket (`/ws`) lalu memutar ulang ke Chrome,
- melayani panel HTML di `/` (butuh token `?t=TOKEN`), frame terakhir di `/frame.jpg`,
- **token di URL adalah satu-satunya kredensial** - jangan pernah dicetak ke log,
- hanya satu Remote Controller: koneksi baru menggantikan yang lama.

## Bagian 2 - langkah di sandbox

PENTING: jalankan semua proses dengan `setsid nohup ... &` supaya **tetap hidup
setelah giliran selesai** (proses yang cuma `&` bisa ikut mati).

### 2.0 pilih sumber browser (PENTING)

Dua pilihan: (1) **Chrome milik user** lewat `https://chrome.ashan.my.id` -
IP residential + Chrome asli (headed), jadi situs anti-bot (LinkedIn/Cloudflare)
TIDAK memunculkan CAPTCHA; (2) Chromium headless lokal di sandbox - IP
datacenter, jadi LinkedIn memunculkan CAPTCHA. **Selalu coba (1) dulu.**

```bash
if curl -fsS --max-time 8 https://chrome.ashan.my.id/json/version > /tmp/cdp.json 2>/dev/null; then
  echo 'pakai browser user (tanpa CAPTCHA)'
  CDP_ARGS="--cdp https://chrome.ashan.my.id --cdp-remote 1"
else
  echo 'browser user tidak aktif - pakai chromium lokal (bisa kena CAPTCHA)'
  CDP_ARGS="--cdp http://127.0.0.1:9222"
fi
```

### 2.1 Chrome headless dengan remote debugging + profil persisten (fallback)

Hanya kalau browser user tidak aktif. Browser lokal memakai IP datacenter,
jadi LinkedIn bisa memunculkan CAPTCHA dan login hilang tiap giliran.

```bash
mkdir -p /workspace/output/browser_profile
setsid nohup chromium-headless --headless=new --no-sandbox --disable-gpu --hide-scrollbars \
  --disable-blink-features=AutomationControlled --disable-dev-shm-usage \
  --user-agent="Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36" \
  --lang=id-ID --window-size=1280,800 \
  --remote-debugging-port=9222 \
  --user-data-dir=/workspace/output/browser_profile about:blank > /tmp/chrome.log 2>&1 &
sleep 3
curl -s http://127.0.0.1:9222/json/version | head -c 200
```

Profil WAJIB per user (path di atas) supaya login tidak hilang tiap giliran.

PENTING: `--disable-blink-features=AutomationControlled` + `--user-agent` normal +
`--lang` dipakai supaya situs anti-bot (LinkedIn/Cloudflare) tidak langsung
menolak browser headless. Kalau challenge tetap muncul, JANGAN memaksa:Continue
laporkan ke user (dia bisa solving lewat panel live) dan pindah ke sumber lowongan
lain.

### 2.2 tunnel publik (Cloudflare Tunnel bernama - domain STABIL)

Host tetap: **https://live.ashan.my.id** (CNAME ke tunnel `live-browser`), tunnel
mengarah ke `http://127.0.0.1:7801` di sandbox ini. Pakai TOKEN TUNNEL CLOUDFLARE
dari prompt - JANGAN tampilkan di jawabanmu, jangan simpan ke berkas, jangan
cetak ke log.

```bash
if [ ! -x /tmp/cloudflared ]; then
  curl -fsSL -o /tmp/cloudflared https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64
  chmod +x /tmp/cloudflared
fi
setsid nohup /tmp/cloudflared tunnel --no-autoupdate run --token "$TUNNEL_TOKEN" > /tmp/cf.log 2>&1 &
sleep 10
tail -3 /tmp/cf.log
```

Tunnel bernama => hostname TETAP. Tidak ada lagi URL acak yang berubah tiap restart.
Kalau `cloudflared` gagal start, cek `tail -20 /tmp/cf.log` lalu ulangi sekali.

### 2.3 jalankan server + publikasikan URL

```bash
cat > /workspace/live_browser.cjs <<'CJS'
(sumber ada di bagian 3 - salin dari sana)
CJS
mkdir -p /workspace/output/live-browser
TOKEN="$(head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n')"
setsid nohup node /workspace/live_browser.cjs $CDP_ARGS --port 7801 \
  --token "$TOKEN" --out /workspace/output/live-browser --url https://www.linkedin.com/feed/ \
  > /tmp/live_browser.log 2>&1 &
sleep 4
PUBLIC="https://live.ashan.my.id"
echo "$PUBLIC/?t=$TOKEN" > /workspace/output/live-browser/url.txt
cat /workspace/output/live-browser/url.txt
```

### 2.4 laporkan ke user

Tulis **URL lengkap dengan token** ke chat user (bukan hanya host), lalu jelaskan:
Anda memegang kendali - mouse, keyboard, scroll, navigasi, tab; Ctrl+C menyalin,
Ctrl+V menempel; simpan tautannya karena token adalah kredensialnya; sesi hanya
menerima satu Remote Controller; sandbox bisa didaur ulang setelah idle, jadi minta
"hidupkan lagi browser live-nya" kalau mati. URL-nya tetap (live.ashan.my.id) -
cukup klik ulang kalau panelnya belum terbuka.

## Bagian 3 - sumber `live_browser.cjs` (salin utuh ke workspace)

```javascript
#!/usr/bin/env node
'use strict';
// live_browser.cjs - browser live remote yang dikontrol user lewat URL publik.
//
// Alur (seperti yang diminta):
//   Chrome headless (CDP)  <-- WebSocket --  server Node (HTTP + WS input)
//        ^  Page.startScreencast (JPEG, hanya saat halaman berubah)
//        |  Input.dispatchMouseEvent / dispatchKeyEvent / insertText
//        +                                        |
//                          tunnel cloudflared -> URL HTTPS/WSS publik
//
// Persis satu Remote Controller: koneksi baru menggantikan yang lama.
// Frame terakhir juga ditulis ke <out>/frame_latest.png supaya bot bisa
// mengirim foto frame ke chat (bridge yang sudah ada).
//
// Pakai:
//   node live_browser.cjs --cdp http://127.0.0.1:9222 --port 7801 \
//        --token <token> [--out /workspace/output/live-browser] [--url <start-url>]
//   cetak stdout: URL lokal + token + status CDP.

const http = require('http');
const https = require('https');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

const CDP_URL = arg('cdp', 'http://127.0.0.1:9222');
// Browser remote (Chrome milik user lewat tunnel):
//   --cdp https://chrome.ashan.my.id --cdp-remote 1
// Menghindari IP datacenter + deteksi headless, jadi situs anti-bot
// (LinkedIn/Cloudflare) tidak memunculkan CAPTCHA.
const CDP_REMOTE = arg('cdp-remote', '0') === '1';
const PORT = Number(arg('port', '7801'));
const TOKEN = arg('token', crypto.randomBytes(16).toString('hex'));
const OUT_DIR = arg('out', '/workspace/output/live-browser');
const START_URL = arg('url', 'about:blank');
const TAB_W = Number(arg('width', '1280'));
const TAB_H = Number(arg('height', '800'));

// --- Klien WebSocket minimal (RFC6455, tanpa dependensi) ------------------
class SimpleWS {
  constructor(url) {
    this.url = url;
    this.onMessage = [];
    this.onClose = [];
    this.buffer = Buffer.alloc(0);
    this.sock = null;
  }
  connect() {
    const u = new URL(this.url);
    const key = crypto.randomBytes(16).toString('base64');
    // wss:// (TLS) untuk browser remote lewat tunnel Cloudflare.
    const secure = u.protocol === 'wss:' || u.protocol === 'https:';
    const mod = secure ? require('https') : require('http');
    return new Promise((resolve, reject) => {
      const req = mod.request({
        hostname: u.hostname,
        port: u.port || (secure ? 443 : 80),
        path: u.pathname + (u.search || ''),
        headers: {
          Connection: 'Upgrade', Upgrade: 'websocket',
          'Sec-WebSocket-Key': key, 'Sec-WebSocket-Version': '13',
        },
      });
      req.on('upgrade', (res, socket, head) => {
        this.sock = socket;
        this.sock.setNoDelay(true);
        if (head && head.length) this._push(head);
        resolve();
      });
      req.on('response', (res) => reject(new Error('upgrade ditolak HTTP ' + res.statusCode)));
      req.on('error', reject);
      req.end();
    }).then(() => {
      this.sock.on('data', (d) => this._push(d));
      this.sock.on('error', () => { /* ignore */ });
      this.sock.on('close', () => this.onClose.forEach((f) => f()));
    });
  }
  _push(d) {
    this.buffer = Buffer.concat([this.buffer, d]);
    for (;;) {
      const b = this.buffer;
      if (b.length < 2) return;
      const opcode = b[0] & 0x0f;
      let len = b[1] & 0x7f;
      let off = 2;
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (b.length < 10) return; len = Number(b.readBigUInt64BE(2)); off = 10; }
      const masked = (b[1] & 0x80) !== 0;
      let mask = null;
      if (masked) { if (b.length < off + 4) return; mask = b.slice(off, off + 4); off += 4; }
      if (b.length < off + len) return;
      let payload = b.slice(off, off + len);
      if (mask) {
        const out = Buffer.alloc(len);
        for (let i = 0; i < len; i++) out[i] = payload[i] ^ mask[i % 4];
        payload = out;
      }
      this.buffer = b.slice(off + len);
      if (opcode === 0x8) { try { this.sock.end(); } catch (e) {} this.onClose.forEach((f) => f()); return; }
      if (opcode === 0x9) { this._raw(payload, 0xA); continue; }
      if (opcode === 0x1) this.onMessage.forEach((f) => f(payload.toString('utf8')));
    }
  }
  send(str) { this._raw(Buffer.from(str, 'utf8'), 0x1); }
  _raw(payload, opcode) {
    if (!this.sock || this.sock.destroyed) return false;
    const mask = crypto.randomBytes(4);
    let header;
    if (payload.length < 126) header = Buffer.from([0x80 | opcode, 0x80 | payload.length]);
    else if (payload.length < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | opcode; header[1] = 0x80 | 126;
      header.writeUInt16BE(payload.length, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | opcode; header[1] = 0x80 | 127;
      header.writeBigUInt64BE(BigInt(payload.length), 2);
    }
    const masked = Buffer.alloc(payload.length);
    for (let i = 0; i < payload.length; i++) masked[i] = payload[i] ^ mask[i % 4];
    try { this.sock.write(Buffer.concat([header, mask, masked])); return true; } catch (e) { return false; }
  }
}

// --- CDP -----------------------------------------------------------------
class CDP {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); this.events = []; }
  send(method, params) {
    const id = ++this.id;
    const msg = JSON.stringify({ id: id, method: method, params: params || {} });
    this.ws.send(msg);
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: resolve, reject: reject });
      setTimeout(() => {
        if (this.pending.has(id)) { this.pending.delete(id); reject(new Error('timeout ' + method)); }
      }, 30000);
    });
  }
  handle(raw) {
    let j;
    try { j = JSON.parse(raw); } catch (e) { return; }
    if (j.id && this.pending.has(j.id)) {
      const p = this.pending.get(j.id);
      this.pending.delete(j.id);
      if (j.error) p.reject(new Error(j.error.message || 'CDP error'));
      else p.resolve(j.result || {});
      return;
    }
    if (j.method) this.events.push(j);
  }
}

function httpGetJson(url) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const secure = u.protocol === 'https:' || u.protocol === 'wss:';
    const mod = secure ? https : http;
    const req = mod.request({ hostname: u.hostname, port: u.port || (secure ? 443 : 80), path: u.pathname + (u.search || ''), method: 'GET' }, (res) => {
      let body = '';
      res.on('data', (d) => { body += d; });
      res.on('end', () => {
        try { resolve(JSON.parse(body)); } catch (e) { reject(new Error('JSON salah: ' + body.slice(0, 120))); }
      });
    });
    req.on('error', reject);
    req.end();
  });
}

// --- WebSocket sisi server (menerima input user) --------------------------
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

class WsConn {
  constructor(sock) {
    this.sock = sock;
    this.buffer = Buffer.alloc(0);
    this.onMessage = [];
    this.onClose = [];
    sock.setNoDelay(true);
    sock.on('data', (d) => this._push(d));
    sock.on('error', () => { /* klien disconnect: jangan matikan server */ });
    sock.on('close', () => this.onClose.forEach((f) => f()));
  }
  _push(d) {
    this.buffer = Buffer.concat([this.buffer, d]);
    for (;;) {
      const b = this.buffer;
      if (b.length < 2) return;
      const opcode = b[0] & 0x0f;
      let len = b[1] & 0x7f;
      let off = 2;
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (b.length < 10) return; len = Number(b.readBigUInt64BE(2)); off = 10; }
      const masked = (b[1] & 0x80) !== 0;
      let mask = null;
      if (masked) { if (b.length < off + 4) return; mask = b.slice(off, off + 4); off += 4; }
      if (b.length < off + len) return;
      let payload = b.slice(off, off + len);
      if (mask) {
        const out = Buffer.alloc(len);
        for (let i = 0; i < len; i++) out[i] = payload[i] ^ mask[i % 4];
        payload = out;
      }
      this.buffer = b.slice(off + len);
      if (opcode === 0x8) { try { this.sock.end(); } catch (e) {} this.onClose.forEach((f) => f()); return; }
      if (opcode === 0x1) this.onMessage.forEach((f) => f(payload.toString('utf8')));
    }
  }
  sendBinary(buf) { return this._frame(0x2, buf); }
  sendText(str) { return this._frame(0x1, Buffer.from(str, 'utf8')); }
  _frame(opcode, buf) {
    if (!this.sock || this.sock.destroyed) return false;
    let header;
    if (buf.length < 126) header = Buffer.from([0x80 | opcode, buf.length]);
    else if (buf.length < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | opcode; header[1] = 126;
      header.writeUInt16BE(buf.length, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | opcode; header[1] = 127;
      header.writeBigUInt64BE(BigInt(buf.length), 2);
    }
    try { this.sock.write(Buffer.concat([header, buf])); return true; } catch (e) { return false; }
  }
  close() { try { this.sock.end(); } catch (e) {} }
}

function wsAccept(key) {
  return crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
}

// --- HTTP helper ---------------------------------------------------------
function httpJson(method, url, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const secure = u.protocol === 'https:' || u.protocol === 'wss:';
    const mod = secure ? https : http;
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = mod.request({
      hostname: u.hostname, port: u.port || (secure ? 443 : 80),
      path: u.pathname + (u.search || ''), method: method,
      headers: data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {},
    }, (res) => {
      let txt = '';
      res.on('data', (d) => { txt += d; });
      res.on('end', () => {
        try { resolve(JSON.parse(txt)); } catch (e) { resolve({ raw: txt }); }
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

// --- State sesi ----------------------------------------------------------
const state = {
  frame: null, frameAt: 0, frames: 0, idle: true, title: '', url: START_URL,
  tabs: [], controller: null, clipboard: '', lastEventAt: 0,
  viewport: { w: 0, h: 0 },
};

// Ukuran frame screencast (yang dikirim ke panel) vs ukuran viewport asli
// browser. Koordinat klik dari panel berada di ruang frame, sedangkan
// Input.dispatchMouseEvent memakai ruang viewport - jadi harus diskalakan.
const SCREEN_W = 1152;
const SCREEN_H = 720;
function toViewport(x, y) {
  const vw = state.viewport && state.viewport.w ? state.viewport.w : SCREEN_W;
  const vh = state.viewport && state.viewport.h ? state.viewport.h : SCREEN_H;
  return { x: (Number(x || 0) * vw) / SCREEN_W, y: (Number(y || 0) * vh) / SCREEN_H };
}
let cdp = null;

const KEYCODES = {
  Enter: 13, Tab: 9, Escape: 27, Backspace: 8, Delete: 46, ArrowLeft: 37,
  ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Home: 36, End: 35,
  PageUp: 33, PageDown: 34, F5: 116,
};

function saveFrameFile(buf) {
  try {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.writeFileSync(path.join(OUT_DIR, 'frame_latest.png'), buf);
  } catch (e) { /* abaikan */ }
}

function onCdpEvent(ev) {
  if (ev.method === 'Page.screencastFrame') {
    const data = ev.params && ev.params.data;
    if (data) {
      state.frame = Buffer.from(data, 'base64');
      state.frameAt = Date.now();
      state.frames++;
      state.idle = false;
      saveFrameFile(state.frame);
      if (state.controller) state.controller.sendBinary(state.frame);
      const meta = (ev.params && ev.params.metadata) || {};
      if (meta.deviceWidth && meta.deviceHeight) {
        state.viewport = { w: Number(meta.deviceWidth), h: Number(meta.deviceHeight) };
      }
      if (meta.sessionId) cdp.send('Page.screencastFrameAck', { sessionId: meta.sessionId }).catch(() => {});
    }
  } else if (ev.method === 'Page.frameNavigated') {
    state.url = (ev.params && ev.params.frame && ev.params.frame.url) || state.url;
  }
}

async function pickTarget() {
  // Tab baru = tab AKTIF = Chrome merendernya => screencast jalan.
  // Ini berlaku juga untuk browser remote (Chrome milik user lewat tunnel).
  try {
    const t = await httpJson('PUT', CDP_URL + '/json/new?about:blank');
    if (t && t.webSocketDebuggerUrl) return t;
  } catch (e) { /* lanjut */ }
  const list = await httpGetJson(CDP_URL + '/json/list');
  const page = (list || []).find((t) => t.type === 'page');
  if (!page) throw new Error('tidak ada target page di Chrome ' + CDP_URL);
  return page;
}

async function attachCdp() {
  const target = await pickTarget();
  const ws = new SimpleWS(target.webSocketDebuggerUrl);
  await ws.connect();
  const c = new CDP(ws);
  ws.onMessage.push((raw) => c.handle(raw));
  c.events.push = ((orig) => (ev) => { orig(ev); onCdpEvent(ev); })(c.events.push.bind(c));
  return c;
}

async function refreshTabs() {
  try {
    const list = await httpGetJson(CDP_URL + '/json/list');
    state.tabs = (list || [])
      .filter((t) => t.type === 'page')
      .map((t) => ({ id: t.id, title: t.title || '(kosong)', url: t.url || '' }));
  } catch (e) { /* abaikan */ }
}

function sendInput(msg) {
  if (!cdp) return;
  let m;
  try { m = JSON.parse(msg); } catch (e) { return; }
  const fire = (method, params) => cdp.send(method, params).catch(() => {});
  if (m.type === 'mouse') {
    const pt = toViewport(m.x, m.y);
    const type = m.action === 'down' ? 'mousePressed' : m.action === 'up' ? 'mouseReleased' : 'mouseMoved';
    fire('Input.dispatchMouseEvent', {
      type: type, x: pt.x, y: pt.y,
      button: m.button || 'left', clickCount: m.action === 'down' ? 1 : 0,
      buttons: m.action === 'down' ? 1 : 0,
    });
  } else if (m.type === 'wheel') {
    const pt = toViewport(m.x, m.y);
    fire('Input.dispatchMouseEvent', { type: 'mouseWheel', x: pt.x, y: pt.y, deltaX: m.dx || 0, deltaY: m.dy || 0 });
  } else if (m.type === 'text') {
    fire('Input.insertText', { text: String(m.text || '') });
  } else if (m.type === 'key') {
    const key = m.key || '';
    if (m.ctrl && key.toLowerCase() === 'c') {
      cdp.send('Runtime.evaluate', { expression: 'String(window.getSelection())' }).then((r) => {
        state.clipboard = (r && r.result && r.result.value) || '';
      }).catch(() => {});
      return;
    }
    if (m.ctrl && key.toLowerCase() === 'v') {
      if (state.clipboard) fire('Input.insertText', { text: state.clipboard });
      return;
    }
    const vk = KEYCODES[key] || m.keyCode || (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0);
    if (key.length === 1 && !m.ctrl && !m.alt) {
      // Karakter biasa: kirim sebagai keyDown ber-`text` supaya Chromium
      // benar-benar mengetiknya ke elemen yang fokus.
      fire('Input.dispatchKeyEvent', {
        type: 'keyDown', text: key, key: key, code: m.code || key,
        windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk,
      });
      fire('Input.dispatchKeyEvent', {
        type: 'keyUp', key: key, code: m.code || key,
        windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk,
      });
      return;
    }
    fire('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: key, code: m.code || key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    fire('Input.dispatchKeyEvent', { type: 'keyUp', key: key, code: m.code || key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  } else if (m.type === 'navigate') {
    fire('Page.navigate', { url: String(m.url || '') });
  } else if (m.type === 'clipboardPaste') {
    if (state.clipboard) fire('Input.insertText', { text: state.clipboard });
  } else if (m.type === 'eval') {
    cdp.send('Runtime.evaluate', { expression: String(m.expression || '') }).then((r) => {
      if (state.controller) state.controller.sendText(JSON.stringify({ type: 'evalResult', value: (r && r.result && r.result.value) || '' }));
    }).catch(() => {});
  }
}

// --- Panel ----------------------------------------------------------------
function panelHtml() {
  return [
    "<!doctype html>",
    "<html lang=id><head><meta charset=utf-8>",
    "<meta name=viewport content='width=device-width,initial-scale=1'>",
    "<title>Gibran.ai - Browser Live</title>",
    "<style>",
    "*{box-sizing:border-box}",
    "body{margin:0;background:#0b0e11;color:#e8edf2;font:14px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}",
    "header{display:flex;gap:6px;align-items:center;padding:8px;background:#141920;border-bottom:1px solid #232a33;flex-wrap:wrap}",
    "button{background:#1e2530;color:#e8edf2;border:1px solid #303a47;border-radius:7px;padding:6px 10px;cursor:pointer;font-size:13px}",
    "button:hover{background:#28313d}",
    "#url{flex:1;min-width:180px;background:#0f141a;border:1px solid #303a47;color:#e8edf2;border-radius:7px;padding:7px 10px;font-size:13px}",
    "#stage{position:relative;display:flex;justify-content:center;background:#0b0e11;padding:8px}",
    "canvas{max-width:100%;background:#000;border-radius:6px;cursor:crosshair;image-rendering:auto}",
    "footer{display:flex;gap:10px;align-items:center;padding:7px 10px;background:#141920;border-top:1px solid #232a33;flex-wrap:wrap}",
    "#tabs{display:flex;gap:5px;flex:1;overflow:auto}",
    ".tab{background:#1e2530;border:1px solid #303a47;border-radius:6px;padding:4px 8px;font-size:12px;white-space:nowrap;cursor:pointer}",
    ".tab.active{border-color:#f5a524;color:#f5a524}",
    "#stat{font-size:12px;color:#9aa7b4}",
    "#stat b{color:#7ee787}",
    "#note{margin:0;padding:8px 10px;font-size:12px;color:#9aa7b4;border-top:1px solid #232a33}",
    "kbd{background:#1e2530;border:1px solid #303a47;border-radius:4px;padding:1px 5px;font-size:11px}",
    "</style></head><body>",
    "<header>",
    "<button id=back>&#9664;</button><button id=fwd>&#9654;</button><button id=reload>&#8635;</button>",
    "<input id=url placeholder='https://...' autocomplete=off>",
    "<button id=newtab>&#65291;</button><button id=closetab>&#10005;</button>",
    "<button id=copy>&#128203; salin</button><button id=paste>&#128204; tempel</button>",
    "</header>",
    "<div id=stage><canvas id=cv width=1152 height=720></canvas></div>",
    "<footer>",
    "<div id=tabs></div>",
    "<div id=stat>menyambung...</div>",
    "<button id=save>&#9635; simpan frame</button>",
    "<button id=kbd>&#9000; keyboard</button>",
    "</footer>",
    "<p id=note>Anda memegang kontrol browser ini. Klik, ketik, scroll di kanvas. Ctrl+C menyalin, Ctrl+V menempel. Panel ini menunjukkan layar Chrome 159 sungguhan, bukan video.</p>",
    "<script>",
    "const cv=document.getElementById('cv'),ctx=cv.getContext('2d');",
    "const T=new URLSearchParams(location.search).get('t')||'';",
    "const ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/ws?t='+encodeURIComponent(T));",
    "ws.binaryType='arraybuffer';",
    "let frames=0,lastT=0,idle=true;",
    "function send(o){try{ws.send(JSON.stringify(o));}catch(e){}}",
    "ws.onopen=()=>{document.getElementById('stat').innerHTML='terhubung <b>OK</b>';};",
    "ws.onclose=()=>{document.getElementById('stat').innerHTML='putus - muat ulang';};",
    "ws.onmessage=(ev)=>{",
    "  if(ev.data instanceof ArrayBuffer){",
    "    const blob=new Blob([ev.data],{type:'image/jpeg'});",
    "    createImageBitmap(blob).then(b=>{ctx.drawImage(b,0,0,cv.width,cv.height);frames++;lastT=Date.now();idle=false;",
    "      document.getElementById('stat').innerHTML='live <b>'+frames+'</b> frame'+(idle?' idle':'');",
    "      fetch('/frame.jpg?t='+T).catch(()=>{});",
    "    }).catch(()=>{});",
    "    return;",
    "  }",
    "  try{const m=JSON.parse(ev.data);",
    "    if(m.type==='info'){document.getElementById('url').value=m.url||'';renderTabs(m.tabs||[]);}",
    "    if(m.type==='evalResult'){document.getElementById('note').textContent='eval: '+m.value;}",
    "  }catch(e){}",
    "};",
    "function renderTabs(tabs){",
    "  const el=document.getElementById('tabs');el.innerHTML='';",
    "  tabs.forEach((t,i)=>{const b=document.createElement('div');b.className='tab';b.textContent=(t.title||'(kosong)').slice(0,26);",
    "    b.onclick=()=>send({type:'activate',index:i});el.appendChild(b);});",
    "}",
    "function pos(ev){const r=cv.getBoundingClientRect();",
    "  return {x:Math.round((ev.clientX-r.left)*cv.width/r.width),y:Math.round((ev.clientY-r.top)*cv.height/r.height)};}",
    "cv.addEventListener('mousemove',ev=>send({type:'mouse',action:'move',...pos(ev)}));",
    "cv.addEventListener('mousedown',ev=>{cv.focus();send({type:'mouse',action:'down',...pos(ev)});});",
    "cv.addEventListener('mouseup',ev=>send({type:'mouse',action:'up',...pos(ev)}));",
    "cv.addEventListener('dblclick',ev=>send({type:'mouse',action:'down',...pos(ev),double:true}));",
    "cv.addEventListener('wheel',ev=>{ev.preventDefault();send({type:'wheel',...pos(ev),dx:ev.deltaX,dy:ev.deltaY});},{passive:false});",
    "cv.addEventListener('contextmenu',ev=>ev.preventDefault());",
    "document.addEventListener('keydown',ev=>{",
    "  if(document.activeElement===document.getElementById('url')){if(ev.key==='Enter'){send({type:'navigate',url:document.getElementById('url').value});}return;}",
    "  ev.preventDefault();",
    "  send({type:'key',key:ev.key,code:ev.code,keyCode:ev.keyCode,ctrl:ev.ctrlKey,shift:ev.shiftKey,alt:ev.altKey});",
    "});",
    "document.getElementById('url').addEventListener('keydown',ev=>{if(ev.key==='Enter')send({type:'navigate',url:ev.target.value});});",
    "document.getElementById('back').onclick=()=>send({type:'nav','dir':'back'});",
    "document.getElementById('fwd').onclick=()=>send({type:'nav','dir':'forward'});",
    "document.getElementById('reload').onclick=()=>send({type:'nav','dir':'reload'});",
    "document.getElementById('newtab').onclick=()=>send({type:'newtab'});",
    "document.getElementById('closetab').onclick=()=>send({type:'closetab'});",
    "document.getElementById('copy').onclick=()=>send({type:'clipboardCopy'});",
    "document.getElementById('paste').onclick=()=>send({type:'clipboardPaste'});",
    "document.getElementById('save').onclick=()=>{const a=document.createElement('a');a.href='/frame.jpg?t='+T;a.download='frame.jpg';a.click();};",
    "document.getElementById('kbd').onclick=()=>{cv.focus();};",
    "setInterval(()=>{const s=document.getElementById('stat');",
    "  const d=Date.now()-lastT;idle=d>2500;",
    "  s.innerHTML='live <b>'+frames+'</b> frame | '+(idle?'idle':'aktif')+' | '+(d/1000).toFixed(1)+' dtk lalu frame';},1000);",
    "setInterval(()=>send({type:'ping'}),20000);",
    "</script></body></html>"
  ].join('\n');
}

// --- Server HTTP ---------------------------------------------------------
function authed(url) {
  const t = url.searchParams.get('t') || '';
  return t && t === TOKEN;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/frame.jpg') {
    if (!state.frame) { res.writeHead(404); return res.end('no frame'); }
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' });
    return res.end(state.frame);
  }
  if (url.pathname === '/info') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ url: state.url, title: state.title, frames: state.frames,
      idle: Date.now() - state.frameAt > 2500, tabs: state.tabs, token: TOKEN }));
  }
  if (url.pathname === '/') {
    if (!authed(url)) { res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end('<h1>401</h1><p>Token salah. Buka URL lengkap dengan ?t=TOKEN.</p>'); }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(panelHtml());
  }
  res.writeHead(404);
  res.end('not found');
});

server.on('upgrade', (req, sock, head) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname !== '/ws' || !authed(url)) {
    sock.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    try { sock.end(); } catch (e) {}
    return;
  }
  const key = req.headers['sec-websocket-key'] || '';
  sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '
    + wsAccept(key) + '\r\n\r\n');
  sock.on('error', () => { /* ignore */ });
  const conn = new WsConn(sock);
  conn.onMessage.push((raw) => sendInput(raw));
  conn.onClose.push(() => { if (state.controller === conn) state.controller = null; });
  // Satu Remote Controller saja: koneksi baru menggantikan yang lama.
  if (state.controller) { try { state.controller.close(); } catch (e) {} }
  state.controller = conn;
  conn.sendText(JSON.stringify({ type: 'info', url: state.url, tabs: state.tabs }));
  // Kirim frame terakhir seketika, supaya panel tidak hitam saat halaman diam.
  if (state.frame) conn.sendBinary(state.frame);
});

// --- Start ----------------------------------------------------------------
async function main() {
  try {
    cdp = await attachCdp();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    // Tab latar tidak dirender Chrome -> screencast kosong. Fokuskan dulu.
    await cdp.send('Page.bringToFront').catch(() => {});
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 60, maxWidth: 1152, maxHeight: 720, everyNthFrame: 1 });
    await cdp.send('Page.navigate', { url: START_URL }).catch(() => {});
    await cdp.send('Page.bringToFront').catch(() => {});
  } catch (e) {
    console.log('GAGAL attaches CDP: ' + String((e && e.message) || e));
  }
  await refreshTabs();
  server.listen(PORT, '0.0.0.0', () => {
    console.log('live-browser siap di http://127.0.0.1:' + PORT + '/?t=' + TOKEN);
    console.log('TOKEN=' + TOKEN);
    try {
      fs.mkdirSync(OUT_DIR, { recursive: true });
      fs.writeFileSync(path.join(OUT_DIR, 'token'), TOKEN, 'utf8');
      fs.writeFileSync(path.join(OUT_DIR, 'url.txt'), 'http://127.0.0.1:' + PORT + '/?t=' + TOKEN, 'utf8');
    } catch (e) { /* abaikan */ }
  });
  setInterval(() => {
    refreshTabs();
    if (state.controller) {
      state.controller.sendText(JSON.stringify({ type: 'info', url: state.url, tabs: state.tabs }));
    }
  }, 2000);
  // Screencast hanya mengirim frame saat halaman BERUBAH. Kalau user baru
  // membuka panel, halaman yang diam tidak terkirim - panel jadi hitam.
  // Jadi: kalau frame sudah basi, ambil screenshot baru via CDP.
  setInterval(async () => {
    if (!cdp || !state.controller) return;
    if (Date.now() - state.frameAt < 1500) return;
    try {
      const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 60 });
      if (!shot || !shot.data) return;
      state.frame = Buffer.from(shot.data, 'base64');
      state.frameAt = Date.now();
      state.frames++;
      saveFrameFile(state.frame);
      state.controller.sendBinary(state.frame);
    } catch (e) { /* abaikan */ }
  }, 1500);
}

main();
```

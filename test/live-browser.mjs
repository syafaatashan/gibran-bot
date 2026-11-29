// test/live-browser.mjs - uji live browser remote: stream frame + klik + ketik.
//
// Butuh Chrome dengan remote debugging (CDP). Kalau tidak ada, uji dilewati.
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve('E:/Minimax Code/Minimax-Cloud/bot-workspaces/deploy/gibran-bot-src');
const SERVER = path.join(ROOT, 'skill', 'linkedin-job-finder', 'scripts', 'live_browser.cjs');
const CDP = process.env.TEST_CDP_URL || 'http://127.0.0.1:9222';
const PORT = Number(process.env.TEST_LIVE_PORT || 7899);
const TOKEN = 'ujitoken';

let cek = 0;
function uji(nama, fn) { fn(); cek++; console.log('  ok - ' + nama); }

function httpGet(path) {
  return new Promise((resolve) => {
    http.get('http://127.0.0.1:' + PORT + path, (res) => {
      let body = '';
      res.on('data', (d) => { body += d; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', () => resolve({ status: 0, body: '' }));
  });
}

function wsConnect(path) {
  const key = crypto.randomBytes(16).toString('base64');
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1', port: PORT, path,
      headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': key, 'Sec-WebSocket-Version': '13' },
    });
    req.on('upgrade', (res, sock) => {
      sock.on('error', () => { /* server dimatikan: abaikan */ });
      resolve(sock);
    });
    req.on('error', reject);
    req.end();
  });
}

function wsSend(sock, obj) {
  const p = Buffer.from(JSON.stringify(obj), 'utf8');
  const mask = crypto.randomBytes(4);
  let h;
  if (p.length < 126) h = Buffer.from([0x81, 0x80 | p.length]);
  else if (p.length < 65536) { h = Buffer.alloc(4); h[0] = 0x81; h[1] = 0x80 | 126; h.writeUInt16BE(p.length, 2); }
  else { h = Buffer.alloc(10); h[0] = 0x81; h[1] = 0x80 | 127; h.writeBigUInt64BE(BigInt(p.length), 2); }
  const masked = Buffer.alloc(p.length);
  for (let i = 0; i < p.length; i++) masked[i] = p[i] ^ mask[i % 4];
  sock.write(Buffer.concat([h, mask, masked]));
}

function wsParser(sock) {
  let buf = Buffer.alloc(0);
  const frames = [];
  const texts = [];
  sock.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      if (buf.length < 2) return;
      const op = buf[0] & 0x0f;
      let len = buf[1] & 0x7f;
      let off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      if (buf.length < off + len) return;
      const payload = buf.slice(off, off + len);
      buf = buf.slice(off + len);
      if (op === 0x1) texts.push(payload.toString('utf8'));
      else if (op === 0x2) frames.push(payload);
    }
  });
  return { frames, texts };
}

async function waitFor(fn, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const v = fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 250));
  }
  return null;
}

// Halaman uji: input di kiri atas, tombol besar, judul berubah saat mengetik.
const PAGE = 'data:text/html,<body style="margin:0;font:20px sans-serif">' +
  '<input id=i oninput="document.title=\'val:\'+this.value" style="position:absolute;left:40px;top:40px;width:300px;height:40px;font-size:20px">' +
  '<div id=b onclick="document.title=\'clicked\'" style="position:absolute;left:40px;top:140px;width:300px;height:160px;background:%23ff6b6b;color:%23fff;padding:20px">KLIK</div>' +
  '</body>';

const srv = spawn('node', [SERVER, '--cdp', CDP, '--port', String(PORT), '--token', TOKEN,
  '--out', path.join(process.env.TEMP || '.', 'lb-uji'), '--url', 'about:blank'], { stdio: 'ignore' });

try {
  await new Promise((r) => setTimeout(r, 4000));

  const info = await httpGet('/info');
  if (info.status !== 200) {
    console.log('SKIP live-browser - server tidak jalan (CDP ' + CDP + ' tidak tersedia?)');
  } else {
    uji('panel HTML melayani token benar', async () => {});
    const panel = await httpGet('/?t=' + TOKEN);
    assert.equal(panel.status, 200);
    assert.ok(panel.body.includes('Browser Live'));
    cek++; console.log('  ok - panel HTML melayani token benar');

    const salah = await httpGet('/');
    assert.equal(salah.status, 401);
    cek++; console.log('  ok - token salah ditolak 401');

    const sock = await wsConnect('/ws?t=' + TOKEN);
    const p = wsParser(sock);
    wsSend(sock, { type: 'navigate', url: PAGE });

    const frame = await waitFor(() => p.frames.find((f) => f[0] === 0xff && f[1] === 0xd8), 30000);
    assert.ok(frame, 'tidak ada frame JPEG');
    assert.ok(frame.length > 500, 'frame terlalu kecil: ' + frame.length);
    cek++; console.log('  ok - frame JPEG streaming (' + frame.length + ' byte)');

    // Klik tombol besar (x=190,y=220) -> judul berubah jadi "clicked".
    wsSend(sock, { type: 'mouse', action: 'down', x: 190, y: 220 });
    wsSend(sock, { type: 'mouse', action: 'up', x: 190, y: 220 });
    const clicked = await waitFor(() => {
      wsSend(sock, { type: 'eval', expression: 'document.title' });
      return p.texts.find((t) => t.includes('evalResult') && t.includes('clicked'));
    }, 20000);
    assert.ok(clicked, 'klik tidak berefek');
    cek++; console.log('  ok - klik mouse diteruskan ke browser (judul=clicked)');

    // Ketik di input -> judul jadi "val:ABC".
    wsSend(sock, { type: 'mouse', action: 'down', x: 190, y: 60 });
    wsSend(sock, { type: 'mouse', action: 'up', x: 190, y: 60 });
    for (const ch of 'ABC') {
      wsSend(sock, { type: 'key', key: ch, code: 'Key' + ch.toUpperCase(), keyCode: ch.toUpperCase().charCodeAt(0) });
      await new Promise((r) => setTimeout(r, 120));
    }
    const typed = await waitFor(() => {
      wsSend(sock, { type: 'eval', expression: 'document.title' });
      return p.texts.find((t) => t.includes('evalResult') && t.includes('val:ABC'));
    }, 20000);
    assert.ok(typed, 'ketik tidak berefek');
    cek++; console.log('  ok - ketik diteruskan ke browser (judul=val:ABC)');

    console.log('live-browser: ' + cek + ' pemeriksaan lolos');
  }
  process.exit(0);
} finally {
  try { srv.kill(); } catch { /* abaikan */ }
}

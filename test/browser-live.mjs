// test/browser-live.mjs - uji live browser in-Telegram (zona, keyboard, aksi).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LiveChat, liveKeyboard, zoneToXY, buildCaption, encodeVideo, LB, VIEW } from '../src/browser-live.mjs';

// PNG 1x1 valid untuk uji encoder (disimpan ber ekstensi .jpg, ffmpeg mendeteksi format).
const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

let cek = 0;
async function uji(nama, fn) {
  await fn();
  cek++;
  console.log('  ok - ' + nama);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gibran-live-'));
const framePath = path.join(tmp, 'frame.jpg');
fs.writeFileSync(framePath, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]));

try {
  await uji('sembilan zona ada di keyboard', () => {
    const rows = liveKeyboard(false);
    const zones = rows.slice(0, 3).flat().map((b) => b.callback_data);
    assert.equal(zones.length, 9);
    for (let i = 0; i < 9; i++) assert.ok(zones.includes(LB.ZONE + i), 'zona ' + i + ' hilang');
  });

  await uji('keyboard berganti tombol ambil alih / kembali ke bot', () => {
    const manual = liveKeyboard(true).flat().map((b) => b.callback_data);
    const biasa = liveKeyboard(false).flat().map((b) => b.callback_data);
    assert.ok(manual.includes(LB.RESUME));
    assert.ok(biasa.includes(LB.TAKE));
    assert.ok(!biasa.includes(LB.RESUME));
  });

  await uji('zona -> koordinat berada di thirds yang benar', () => {
    const tl = zoneToXY(0);
    const mid = zoneToXY(4);
    const br = zoneToXY(8);
    assert.ok(tl.x < VIEW.width / 3 && tl.y < VIEW.height / 3, 'zona kiri-atas salah');
    assert.ok(mid.x > VIEW.width / 3 && mid.x < (2 * VIEW.width) / 3, 'tengah x salah');
    assert.ok(br.x > (2 * VIEW.width) / 3 && br.y > (2 * VIEW.height) / 3, 'kanan-bawah salah');
  });

  await uji('caption memuat langkah dan url', () => {
    const cap = buildCaption({ step: 'buka lowongan', url: 'https://linkedin.com/jobs', caption: 'lihat daftar' });
    assert.ok(cap.includes('buka lowongan'));
    assert.ok(cap.includes('linkedin.com'));
  });

  await uji('frame baru terkirim ke chat sebagai foto + keyboard', async () => {
    const sent = [];
    const chat = new LiveChat({
      sendPhoto: async (id, buf, caption, extra) => { sent.push({ id, buf, caption, extra }); return ['msg-1']; },
      sendMessage: async () => {},
      deleteMessage: async () => true,
      throttleMs: 0,
    });
    const r = await chat.onFrame('123', { path: framePath }, { step: 'satu' });
    assert.equal(r.ok, true);
    assert.equal(sent.length, 1);
    assert.ok(sent[0].extra && sent[0].extra.reply_markup, 'keyboard tidak ikut');
    assert.equal(sent[0].extra.reply_markboard || sent[0].extra.reply_markup.inline_keyboard.length, 7);
  });

  await uji('frame lama dihapus agar chat tidak menumpuk', async () => {
    const deleted = [];
    let n = 0;
    const chat = new LiveChat({
      sendPhoto: async () => ['msg-' + (++n)],
      sendMessage: async () => {},
      deleteMessage: async (id, mid) => { deleted.push(mid); return true; },
      throttleMs: 0,
    });
    await chat.onFrame('9', { path: framePath }, {});
    await chat.onFrame('9', { path: framePath }, {});
    assert.equal(deleted.length, 1, 'frame lama tidak dihapus');
  });

  await uji('tombol zona jadi aksi klik dengan koordinat', async () => {
    const chat = new LiveChat({ sendPhoto: async () => [], sendMessage: async () => {}, deleteMessage: async () => true });
    const act = await chat.onAction('7', LB.ZONE + '5');
    assert.equal(act.kind, 'instruction');
    assert.equal(act.action.type, 'click');
    assert.ok(act.action.x > (2 * VIEW.width) / 3, 'zona kanan-tengah x salah');
  });

  await uji('tombol ketik membuat pesan berikutnya jadi teks browser', async () => {
    const chat = new LiveChat({ sendPhoto: async () => [], sendMessage: async () => {}, deleteMessage: async () => true });
    const ask = await chat.onAction('8', LB.TYPE);
    assert.equal(ask.kind, 'ask-type');
    assert.equal(chat.takeTypedText('8'), true, 'teks tidak tertangkap');
    assert.equal(chat.takeTypedText('8'), null, 'ketik kedua tidak ikut tertangkap');
  });

  await uji('scroll/back/reload jadi aksi yang benar', async () => {
    const chat = new LiveChat({ sendPhoto: async () => [], sendMessage: async () => {}, deleteMessage: async () => true });
    assert.equal((await chat.onAction('1', LB.UP)).action.type, 'scroll');
    assert.equal((await chat.onAction('1', LB.UP)).action.direction, 'up');
    assert.equal((await chat.onAction('1', LB.DOWN)).action.direction, 'down');
    assert.equal((await chat.onAction('1', LB.BACK)).action.type, 'back');
    assert.equal((await chat.onAction('1', LB.RELOAD)).action.type, 'reload');
  });


  await uji('rekaman sesi menyimpan frame berurutan', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gibran-rec-'));
    const chat = new LiveChat({
      sendPhoto: async () => [],
      sendMessage: async () => {},
      deleteMessage: async () => true,
      dataDir: dir,
    });
    const png = Buffer.from(PNG_1PX, 'base64');
    await chat.recordFrame('55', png);
    await chat.recordFrame('55', png);
    const files = chat.recordingFiles('55');
    assert.equal(files.length, 2, 'dua frame harus tersimpan');
    assert.ok(/^frame_0001[.](jpg|png)$/.test(files[0]), 'nama frame pertama salah: ' + files[0]);
    assert.ok(/^frame_0002[.](jpg|png)$/.test(files[1]), 'nama frame kedua salah: ' + files[1]);
    await chat.clearRecording('55');
    assert.equal(chat.recordingFiles('55').length, 0, 'rekaman tidak terhapus');
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* abaikan */ }
  });

  await uji('encodeVideo menyusun mp4 dari frame (ffmpeg)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gibran-vid-'));
    const png = Buffer.from(PNG_1PX, 'base64');
    const names = [];
    for (let i = 1; i <= 4; i++) {
      const nm = 'frame_' + String(i).padStart(4, '0') + '.png';
      names.push(nm);
      fs.writeFileSync(path.join(dir, nm), png);
    }
    const out = path.join(dir, 'rekaman.mp4');
    const ok = await encodeVideo(dir, names, out, { timeoutMs: 60000 });
    assert.ok(ok, 'ffmpeg gagal menyusun video');
    assert.ok(fs.existsSync(out), 'file mp4 tidak ada');
    assert.ok(fs.statSync(out).size > 500, 'mp4 terlalu kecil');
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* abaikan */ }
  });
  console.log('browser-live: ' + cek + ' pemeriksaan lolos');
} finally {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* abaikan */ }
}

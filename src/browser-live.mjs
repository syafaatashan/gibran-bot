// src/browser-live.mjs - live browser DI DALAM chat Telegram (tanpa link luar).
//
// Alur: FrameRelay mem-poll Drive -> frame baru -> LiveChat mengirim FOTO ke
// chat + keyboard kontrol. User menekan tombol (klik zona, scroll, ketik,
// back, reload) -> pesan diteruskan ke sesi cloud, agen menjalankan aksi di
// browser Playwright-nya, frame berikutnya dikirim lagi ke chat.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { log } from './log.mjs';
import { CFG } from './config.mjs';

const MAX_RECORD = 60;

function safeName(chatId) {
  return String(chatId || 'x').replace(/[^a-zA-Z0-9_-]/g, '_');
}

export const VIEW = { width: 1280, height: 900 };

// Data tombol kontrol live browser (prefix gb:).
export const LB = {
  UP: 'gb:up',
  DOWN: 'gb:down',
  BACK: 'gb:back',
  RELOAD: 'gb:reload',
  TYPE: 'gb:type',
  STOP: 'gb:stop',
  RECORD: 'gb:record',
  START: 'gb:start',
  RESUME: 'gb:resume',
  TAKE: 'gb:take',
  ZONE: 'gb:z',
};

const btn = (text, callback_data) => ({ text, callback_data });

// 9 zona klik (3x3) untukeleasebrowser dari chat.
export function liveKeyboard(manual) {
  return [
    [btn('🚀 Mulai browser', LB.START), manual ? btn('Kembali ke bot', LB.RESUME) : btn('Ambil alih', LB.TAKE)],
    [btn('↖️', LB.ZONE + '0'), btn('⬆️', LB.ZONE + '1'), btn('↗️', LB.ZONE + '2')],
    [btn('⬅️', LB.ZONE + '3'), btn('⏺', LB.ZONE + '4'), btn('➡️', LB.ZONE + '5')],
    [btn('↙️', LB.ZONE + '6'), btn('⬇️', LB.ZONE + '7'), btn('↘️', LB.ZONE + '8')],
    [btn('🔼 scroll', LB.UP), btn('🔽 scroll', LB.DOWN)],
    [btn('⌨️ Ketik', LB.TYPE), btn('🔙 Back', LB.BACK), btn('🔄 Reload', LB.RELOAD)],
    [btn('🎬 Rekaman', LB.RECORD)],
  ];
}

// Koordinat pusat zona (1..9) pada viewport browser.
export function zoneToXY(zone) {
  const i = Math.max(0, Math.min(8, Number(zone) || 0));
  const col = i % 3;
  const row = Math.floor(i / 3);
  return {
    x: Math.round((col + 0.5) * VIEW.width / 3),
    y: Math.round((row + 0.5) * VIEW.height / 3),
  };
}

export function buildCaption(meta) {
  const m = meta || {};
  const parts = [];
  if (m.step) parts.push('Langkah: ' + m.step);
  if (m.url) parts.push(m.url);
  if (m.caption) parts.push(m.caption);
  if (!parts.length) parts.push('Browser live');
  return parts.join('\n').slice(0, 1000);
}

// Susun video rekaman dari frame sesi (ffmpeg). Resolve false kalau ffmpeg
// tidak tersedia atau gagal.
export function encodeVideo(dir, files, out, opts = {}) {
  const spawnFn = opts.spawn || spawn;
  const timeoutMs = Number(opts.timeoutMs || 150000);
  const list = (files || []).map((f) => path.join(dir, f));
  if (!list.length) { resolve(false); return; }
  // Concat demuxer: bisa campur PNG dan JPEG (ekstensi ikut format asli).
  const listFile = path.join(dir, 'frames.txt');
  try {
    fs.writeFileSync(listFile, list.map((f) => "file '" + f.replace(/'/g, "'\\''") + "'").join('\n'), 'utf8');
  } catch (e) {
    resolve(false);
    return;
  }
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok) => { if (!done) { done = true; resolve(ok); } };
    let child;
    try {
      child = spawnFn('ffmpeg', [
        '-y', '-f', 'concat', '-safe', '0', '-i', listFile,
        '-vf', 'scale=640:-2', '-r', String(opts.fps || 3),
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out,
      ], { stdio: ['ignore', 'ignore', 'pipe'] });
    } catch (e) {
      finish(false);
      return;
    }
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* abaikan */ }
      finish(false);
    }, timeoutMs);
    child.on('error', () => { clearTimeout(timer); finish(false); });
    child.on('close', (code) => {
      clearTimeout(timer);
      let ok = false;
      try { ok = code === 0 && fs.existsSync(out) && fs.statSync(out).size > 500; } catch { ok = false; }
      finish(ok);
    });
  });
}

export class LiveChat {
  constructor(opts = {}) {
    this.sendPhoto = opts.sendPhoto;
    this.sendMessage = opts.sendMessage;
    this.deleteMessage = opts.deleteMessage;
    this.log = opts.log || log;
    this.state = new Map();
    this.throttleMs = opts.throttleMs != null ? Number(opts.throttleMs) : 4000;
    this.dataDir = opts.dataDir || CFG.dataDir;
    this.spawn = opts.spawn || spawn;
    this.maxFrames = opts.maxFrames || 1;
  }

  st(chatId) {
    const key = String(chatId);
    if (!this.state.has(key)) {
      this.state.set(key, { photoIds: [], pendingType: false, manual: false, lastSentAt: 0, recorded: 0 });
    }
    return this.state.get(key);
  }

  // Folder rekaman sesi untuk satu chat.
  recordingDir(chatId) {
    return path.join(this.dataDir, 'sessions', safeName(chatId));
  }

  // Simpan frame ke rekaman sesi (dipakai untuk video replay).
  async recordFrame(chatId, buffer) {
    const key = String(chatId);
    const s = this.st(key);
    const dir = this.recordingDir(key);
    try {
      await fs.promises.mkdir(dir, { recursive: true });
      // Nomor frame dihitung dari file yang ADA di disk, bukan dari counter
      // memori - kalau dari memori, setiap restart container menimpa frame_0001
      // sehingga rekaman tidak pernah menumpuk.
      const ada = this.recordingFiles(key);
      const next = ada.length
        ? Math.max(...ada.map((f) => parseInt(f.slice(6, 10), 10) || 0)) + 1
        : 1;
      s.recorded = next;
      // Ekstensi ikut format asli: PNG tidak boleh disimpan sebagai .jpg
      // (ffmpeg akan salah decode).
      const isPng = buffer.length > 3 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e;
      const isJpg = buffer.length > 2 && buffer[0] === 0xff && buffer[1] === 0xd8;
      const ext = isPng ? '.png' : (isJpg ? '.jpg' : '.bin');
      const name = 'frame_' + String(next).padStart(4, '0') + ext;
      await fs.promises.writeFile(path.join(dir, name), buffer);
      // Buang frame paling lama supaya folder tidak tumbuh tanpa batas.
      const files = this.recordingFiles(chatId);
      while (files.length > MAX_RECORD) {
        const old = files.shift();
        try { await fs.promises.unlink(path.join(dir, old)); } catch { /* abaikan */ }
      }
      return name;
    } catch (e) {
      this.log('gagal rekam frame: ' + String((e && e.message) || e).slice(0, 100));
      return null;
    }
  }

  // Daftar file frame rekaman (urutan waktu).
  recordingFiles(chatId) {
    const dir = this.recordingDir(chatId);
    try {
      return fs.readdirSync(dir).filter((f) => /^frame_\d+[.](jpg|png)$/.test(f)).sort();
    } catch {
      return [];
    }
  }

  async clearRecording(chatId) {
    const dir = this.recordingDir(chatId);
    for (const f of this.recordingFiles(chatId)) {
      try { await fs.promises.unlink(path.join(dir, f)); } catch { /* abaikan */ }
    }
    this.st(chatId).recorded = 0;
  }

  // Frame baru dari relay -> kirim foto + keyboard ke chat.
  async onFrame(chatId, frame, meta) {
    const key = String(chatId);
    if (!frame || !frame.path) return { ok: false };
    const s = this.st(key);
    const now = Date.now();
    if (now - s.lastSentAt < this.throttleMs) return { ok: false, reason: 'throttle' };
    s.lastSentAt = now;
    let buf = null;
    try { buf = fs.readFileSync(frame.path); } catch (e) {
      return { ok: false, error: String((e && e.message) || e).slice(0, 80) };
    }
    let ids = null;
    try {
      ids = await this.sendPhoto(key, buf, buildCaption(meta), {
        reply_markup: { inline_keyboard: liveKeyboard(s.manual) },
      });
    } catch (e) {
      this.log('gagal kirim frame ke chat ' + key + ': ' + String((e && e.message) || e).slice(0, 100));
      return { ok: false };
    }
    const id = ids && ids[0];
    if (id) s.photoIds.push(id);
    // Buang frame lama supaya chat tidak menumpuk.
    while (s.photoIds.length > this.maxFrames) {
      const old = s.photoIds.shift();
      if (old && this.deleteMessage) { try { await this.deleteMessage(key, old); } catch { /* abaikan */ } }
    }
    return { ok: true, messageId: id };
  }

  // Tombol kontrol ditekan -> pesan instruksi untuk sesi cloud.
  async onAction(chatId, data) {
    const key = String(chatId);
    const s = this.st(key);
    const d = String(data || '');
    if (d === LB.TYPE) {
      s.pendingType = true;
      return { kind: 'ask-type', message: 'Ketik pesan berikutnya - isinya akan diketik ke browser. Ketik /stop untuk batal.' };
    }
    if (d === LB.TAKE) {
      s.manual = true;
      return { kind: 'manual', message: 'Kamu memegang kontrol. Tekan tombol di bawah untuk klik/scroll, atau Ketik untuk mengetik teks.' };
    }
    if (d === LB.RESUME) {
      s.manual = false;
      return { kind: 'resume', message: 'Oke, bot lanjut lagi.' };
    }
    if (d === LB.STOP) {
      return { kind: 'stop', message: 'Live browser dihentikan.' };
    }
    if (d === LB.UP) return { kind: 'instruction', action: { type: 'scroll', direction: 'up' } };
    if (d === LB.DOWN) return { kind: 'instruction', action: { type: 'scroll', direction: 'down' } };
    if (d === LB.BACK) return { kind: 'instruction', action: { type: 'back' } };
    if (d === LB.RELOAD) return { kind: 'instruction', action: { type: 'reload' } };
    if (d.startsWith(LB.ZONE)) {
      const z = zoneToXY(d.slice(LB.ZONE.length));
      return {
        kind: 'instruction',
        action: { type: 'click', x: z.x, y: z.y },
        label: 'klik x=' + z.x + ' y=' + z.y,
      };
    }
    return { kind: 'unknown' };
  }

  // Pesan user berikutnya = teks yang harus diketik di browser.
  takeTypedText(chatId) {
    const s = this.st(chatId);
    if (!s.pendingType) return null;
    s.pendingType = false;
    return true;
  }

  isManual(chatId) {
    return !!this.st(chatId).manual;
  }
}

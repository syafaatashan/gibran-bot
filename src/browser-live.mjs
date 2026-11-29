// src/browser-live.mjs - live browser DI DALAM chat Telegram (tanpa link luar).
//
// Alur: FrameRelay mem-poll Drive -> frame baru -> LiveChat mengirim FOTO ke
// chat + keyboard kontrol. User menekan tombol (klik zona, scroll, ketik,
// back, reload) -> pesan diteruskan ke sesi cloud, agen menjalankan aksi di
// browser Playwright-nya, frame berikutnya dikirim lagi ke chat.
import fs from 'node:fs';
import { log } from './log.mjs';

export const VIEW = { width: 1280, height: 900 };

// Data tombol kontrol live browser (prefix gb:).
export const LB = {
  UP: 'gb:up',
  DOWN: 'gb:down',
  BACK: 'gb:back',
  RELOAD: 'gb:reload',
  TYPE: 'gb:type',
  STOP: 'gb:stop',
  RESUME: 'gb:resume',
  TAKE: 'gb:take',
  ZONE: 'gb:z',
};

const btn = (text, callback_data) => ({ text, callback_data });

// 9 zona klik (3x3) untukeleasebrowser dari chat.
export function liveKeyboard(manual) {
  return [
    [btn('↖️', LB.ZONE + '0'), btn('⬆️', LB.ZONE + '1'), btn('↗️', LB.ZONE + '2')],
    [btn('⬅️', LB.ZONE + '3'), btn('⏺', LB.ZONE + '4'), btn('➡️', LB.ZONE + '5')],
    [btn('↙️', LB.ZONE + '6'), btn('⬇️', LB.ZONE + '7'), btn('↘️', LB.ZONE + '8')],
    [btn('🔼 scroll', LB.UP), btn('🔽 scroll', LB.DOWN)],
    [btn('⌨️ Ketik', LB.TYPE), btn('🔙 Back', LB.BACK), btn('🔄 Reload', LB.RELOAD)],
    [manual ? btn('Kembali ke bot', LB.RESUME) : btn('Ambil alih', LB.TAKE)],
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

export class LiveChat {
  constructor(opts = {}) {
    this.sendPhoto = opts.sendPhoto;
    this.sendMessage = opts.sendMessage;
    this.deleteMessage = opts.deleteMessage;
    this.log = opts.log || log;
    this.state = new Map();
    this.throttleMs = opts.throttleMs != null ? Number(opts.throttleMs) : 4000;
    this.maxFrames = opts.maxFrames || 1;
  }

  st(chatId) {
    const key = String(chatId);
    if (!this.state.has(key)) {
      this.state.set(key, { photoIds: [], pendingType: false, manual: false, lastSentAt: 0 });
    }
    return this.state.get(key);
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

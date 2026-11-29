// src/sessions.mjs - daftar & ringkasan sesi per pengguna (padanan /api/session/list).
//
// Isolasi: satu pengguna Telegram = satu chatId. Sesi diambil dari store
// (src/store.mjs) yang memisahkan state per chat, jadi sesi milik pengguna
// lain tidak mungkin ikut terbaca.
//
// CATATAN: modul ini TIDAK memanggil API cloud apa pun - integrasi ke
// agent.minimax.io dikerjakan lead (src/server.mjs).
//
// CATATAN 2: penanda baru (resetRequested) disimpan di dalam profil user
// (prefs.resetRequested) karena src/user-store.mjs hanya mempertahankan field
// yang ada di whitelist-nya. Top-level tetap ditulis sebagai cadangan supaya
// tetap kompatibel bila whitelist profil nanti diperluas.
import fs from 'node:fs';
import path from 'node:path';
import { CFG } from './config.mjs';
import { getSession, state, setSession } from './store.mjs';
import { getProfile, patchProfile } from './users.mjs';

// Batas aman isi ringkasan.
const SUMMARY_MAX = 400;

function chatKey(chatId) {
  const k = String(chatId === undefined || chatId === null ? '' : chatId).trim();
  if (!k) throw new Error('chatId wajib');
  return k;
}

// Store boleh di-inject (uji offline memakai store tiruan).
function pickStore(opts) {
  const s = opts && opts.store;
  if (s && typeof s.getSession === 'function') return s;
  return { getSession, state, setSession };
}

// Kumpulkan rekaman sesi milik SATU chat saja.
function collectRecords(store, chatId) {
  const key = String(chatId);
  const out = [];
  const push = (r) => {
    if (!r || typeof r !== 'object') return;
    if (out.indexOf(r) >= 0) return;
    out.push(r);
  };
  const s = typeof store.getSession === 'function' ? store.getSession(key) : null;
  if (Array.isArray(s)) {
    s.forEach(push);
  } else if (s && typeof s === 'object') {
    push(s);
    if (Array.isArray(s.sessions)) s.sessions.forEach(push);
    if (Array.isArray(s.history)) s.history.forEach(push);
  }
  return out;
}

// Folder lokal riwayat percakapan untuk sebuah session id.
function sessionDirFor(sessionId) {
  if (!sessionId) return '';
  const root = path.join(CFG.dataDir, 'v2', 'sessions');
  const want = 'session_' + Buffer.from(String(sessionId), 'utf8')
    .toString('base64url').replace(/=+$/, '');
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let items = [];
    try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const it of items) {
      if (!it.isDirectory()) continue;
      const p = path.join(dir, it.name);
      if (it.name.endsWith(want)) return p;
      stack.push(p);
    }
  }
  return '';
}

// Hitung giliran (pesan user) dari riwayat lokal sesi.
function countTurns(sessionId) {
  const dir = sessionDirFor(sessionId);
  if (!dir) return 0;
  let raw = '';
  try { raw = fs.readFileSync(path.join(dir, 'messages.jsonl'), 'utf8'); } catch { return 0; }
  let n = 0;
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    const msg = (o && o.message) ? o.message : o;
    if (msg && msg.role === 'user') n++;
  }
  return n;
}

// Daftar sesi milik satu pengguna.
// Bentuk: [{ id, accountLabel, updatedAt, turns }] - tanpa token/secret.
export function listSessions(chatId, opts = {}) {
  const key = chatKey(chatId);
  const store = pickStore(opts);
  const out = [];
  for (const rec of collectRecords(store, key)) {
    const id = String(rec.sessionId || rec.id || '');
    const turns = Number.isFinite(Number(rec.turns))
      ? Math.max(0, Math.floor(Number(rec.turns)))
      : countTurns(id);
    out.push({
      id,
      accountLabel: String(rec.label || rec.accountLabel || ''),
      updatedAt: Number(rec.updatedAt || 0),
      turns,
    });
  }
  return out;
}

// Tandai sesi milik pengguna ini perlu dibuat ulang di giliran berikutnya.
export function resetSession(chatId, opts = {}) {
  const key = chatKey(chatId);
  const store = pickStore(opts);
  const records = collectRecords(store, key);
  patchProfile(key, {
    resetRequested: true,
    prefs: { resetRequested: true },
  });
  return {
    ok: true,
    reason: records.length
      ? 'sesi aktif ditandai untuk dibuat ulang'
      : 'tidak ada sesi aktif; penanda reset tetap dipasang',
  };
}

// Penanda reset masih terpasang?
export function isResetRequested(chatId) {
  const key = chatKey(chatId);
  const p = getProfile(key);
  if (p.resetRequested === true) return true;
  return !!(p.prefs && p.prefs.resetRequested === true);
}

// Bersihkan penanda reset (dipanggil lead setelah sesi baru dibuat).
export function clearResetRequest(chatId) {
  const key = chatKey(chatId);
  patchProfile(key, { resetRequested: false, prefs: { resetRequested: false } });
  return { ok: true };
}

// Ringkasan sesi dalam Bahasa Indonesia: sejak kapan, akun berapa, giliran berapa.
export function sessionSummary(chatId, opts = {}) {
  const key = chatKey(chatId);
  const list = listSessions(key, opts);
  if (!list.length) {
    return 'Belum ada sesi aktif untuk pengguna ini.';
  }
  const s = list[0];
  const label = s.accountLabel || 'akun tanpa label';
  const sejak = s.updatedAt ? formatWaktu(s.updatedAt) : 'tidak diketahui';
  const giliran = s.turns;
  let text = 'Sesi aktif memakai akun ' + label
    + '. Aktif sejak ' + sejak
    + '. Giliran percakapan: ' + giliran + '.';
  if (list.length > 1) text += ' Total sesi tersimpan: ' + list.length + '.';
  return text.length > SUMMARY_MAX ? text.slice(0, SUMMARY_MAX) + '...' : text;
}

// Format waktu lokal (timezone konfigurasi).
function formatWaktu(ms) {
  const t = Number(ms);
  if (!Number.isFinite(t) || t <= 0) return 'tidak diketahui';
  try {
    return new Intl.DateTimeFormat('id-ID', {
      timeZone: CFG.timezone,
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(t));
  } catch {
    return new Date(t).toISOString();
  }
}

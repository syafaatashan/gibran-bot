// src/memory.mjs - memori per pengguna (padanan IDENTITY.md per VM).
//
// Setiap pengguna Telegram punya satu file IDENTITAS.md di foldernya sendiri:
//   <CFG.dataDir>/users/<chatId>/IDENTITAS.md
//
// Isolasi: file pengguna berbeda tidak pernah berbagi folder, jadi isi satu user
// tidak bisa bocor ke user lain. Penulisan atomik (tmp + rename) supaya file
// tidak korup saat container restart.
//
// CATATAN: tidak ada token/secret yang disimpan maupun dicetak di sini.
import fs from 'node:fs';
import path from 'node:path';
import { CFG } from './config.mjs';

// Batas panjang isi memori (karakter).
export const MEMORY_MAX = 4000;

// Nama file memori per pengguna.
export const MEMORY_FILE = 'IDENTITAS.md';

function chatKey(chatId) {
  const k = String(chatId === undefined || chatId === null ? '' : chatId).trim();
  if (!k) throw new Error('chatId wajib');
  return k;
}

// Folder data satu pengguna.
export function memoryDir(chatId) {
  return path.join(CFG.dataDir, 'users', chatKey(chatId));
}

// Lokasi file memori satu pengguna.
export function memoryPath(chatId) {
  return path.join(memoryDir(chatId), MEMORY_FILE);
}

// Buat folder pengguna bila belum ada.
function ensureDir(chatId) {
  const dir = memoryDir(chatId);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// Baca isi memori; file belum ada -> string kosong.
export function readMemory(chatId) {
  ensureDir(chatId);
  try {
    return fs.readFileSync(memoryPath(chatId), 'utf8');
  } catch {
    return '';
  }
}

// Tulis isi memori (timpa), atomik, dibatasi MEMORY_MAX karakter.
export function writeMemory(chatId, text) {
  const key = chatKey(chatId);
  ensureDir(key);
  const source = String(text === undefined || text === null ? '' : text);
  const clipped = source.length > MEMORY_MAX ? source.slice(0, MEMORY_MAX) : source;
  const file = memoryPath(key);
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, clipped, 'utf8');
  fs.renameSync(tmp, file);
  return {
    ok: true,
    bytes: Buffer.byteLength(clipped, 'utf8'),
    truncated: clipped.length < source.length,
  };
}

// Tambah satu baris (dengan timestamp) tanpa menimpa isi lama.
// Kalau melewati batas, isi tertua dibuang supaya memori tetap fresh.
export function appendMemory(chatId, line) {
  const key = chatKey(chatId);
  ensureDir(key);
  const stamp = new Date().toISOString();
  const entry = '- [' + stamp + '] ' + String(line === undefined || line === null ? '' : line).trim();
  const current = readMemory(key);
  let next = (current && current.trim()) ? current.replace(/\s+$/, '') + '\n' + entry + '\n' : entry + '\n';
  let trimmed = false;
  if (next.length > MEMORY_MAX) {
    next = next.slice(next.length - MEMORY_MAX);
    const nl = next.indexOf('\n');
    if (nl >= 0 && nl < 200) next = next.slice(nl + 1);
    trimmed = true;
  }
  const file = memoryPath(key);
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, next, 'utf8');
  fs.renameSync(tmp, file);
  return {
    ok: true,
    bytes: Buffer.byteLength(next, 'utf8'),
    trimmed,
    entry,
  };
}

// Blok konteks untuk agen: isi IDENTITAS.md + aturan isolasi per pengguna.
export function memoryBlock(chatId) {
  const key = chatKey(chatId);
  const body = readMemory(key).trim();
  const head = '# IDENTITAS PENGGUNA (chat ' + key + ')\n\n'
    + (body || '(Belum ada identitas tersimpan untuk pengguna ini.)');
  const rule = '\n\n---\nATURAN: seluruh isi di atas milik pengguna Telegram ' + key
    + ' saja. Gunakan HANYA fakta milik pengguna ini. Jangan sebut, menyimpulkan,'
    + ' atau memakai data pengguna lain.';
  return head + rule;
}

// Hapus isi memori (file tetap ada supaya struktur folder tidak berubah).
export function clearMemory(chatId) {
  const key = chatKey(chatId);
  ensureDir(key);
  const file = memoryPath(key);
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, '', 'utf8');
  fs.renameSync(tmp, file);
  return { ok: true, bytes: 0 };
}

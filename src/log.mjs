import fs from 'node:fs';
import path from 'node:path';
import { CFG } from './config.mjs';

const BUFFER_MAX = 400;
const buffer = [];
const LOG_FILE = path.join(CFG.dataDir, 'logs', 'bot.log');

export function recentLogs(limit) {
  const n = Math.max(1, Number(limit || BUFFER_MAX));
  return buffer.slice(-n);
}

// Log juga ditulis ke file supaya buffer tidak hilang saat container restart
// (buffer in-memory saja jadi kosong setelah restart, membuat pemindaian error
// tidak bisa menutup 400 baris penuh).
let stream = null;
function getStream() {
  if (stream !== null) return stream;
  try {
    fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
    stream = fs.createWriteStream(LOG_FILE, { flags: 'a' });
    stream.on('error', () => { stream = null; });
  } catch {
    stream = false;
  }
  return stream;
}

// Muat baris terakhir dari file log ke buffer (maks BUFFER_MAX baris).
function loadFromFile() {
  try {
    const stat = fs.statSync(LOG_FILE);
    const size = Math.min(stat.size, 512 * 1024);
    const fd = fs.openSync(LOG_FILE, 'r');
    const buf = Buffer.alloc(size);
    fs.readSync(fd, buf, 0, size, stat.size - size);
    fs.closeSync(fd);
    const lines = buf.toString('utf8').split('\n').filter(Boolean);
    for (const l of lines.slice(-BUFFER_MAX)) buffer.push(l);
  } catch {
    // belum ada file log
  }
}
loadFromFile();

export function log(...args) {
  const line = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
  const stamped = '[' + new Date().toISOString() + '] ' + line;
  buffer.push(stamped);
  if (buffer.length > BUFFER_MAX) buffer.splice(0, buffer.length - BUFFER_MAX);
  const s = getStream();
  if (s) s.write(stamped + '\n');
  console.log(stamped);
}

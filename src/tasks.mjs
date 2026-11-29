// src/tasks.mjs - task terjadwal per pengguna (padanan /api/tasks/{job_id} di Muse.ai).
//
// Batas tanggung jawab modul ini:
// - TIDAK menjalankan browser dan TIDAK memanggil API cloud/MiniMax.
// - Modul ini hanya menyusun jadwal, menyimpan state per user, lalu memanggil
//   runner yang disuntikkan lead (fungsi async runner(userKey, task)).
// - State per user disimpan lewat profil user (src/users.mjs), bukan file baru.
//
// Konvensi jadwal:
// - Jam memakai zona waktu lokal CFG.timezone (default Asia/Makassar).
// - weekday memakai konvensi JavaScript: 0=Minggu ... 6=Sabtu, -1=setiap hari.
// - nextRunAt selalu menunjuk kemomen SETELAH acuan, jadi satu slot tidak
//   bisa terpicu dua kali untuk waktu yang sama.
import { randomUUID } from 'node:crypto';
import { CFG } from './config.mjs';
import { getProfile, patchProfile, listProfiles } from './users.mjs';

// Jenis task yang sah.
export const TASK_TYPES = Object.freeze(['scan', 'summary']);

// Nama hari (konvensi JS: 0=Minggu).
export const WEEKDAY_NAMES = Object.freeze([
  'Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu',
]);

// Nama field state di dalam profil user.
export const FIELD_TASKS = 'tasks';

// --- zona waktu --------------------------------------------------------

function makeFormatter(tz) {
  const opts = {
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  };
  if (tz) opts.timeZone = tz;
  return new Intl.DateTimeFormat('en-US', opts);
}

let FMT = null;
try {
  FMT = makeFormatter(CFG.timezone);
} catch {
  // Zona waktu tidak valid -> pakai waktu lokal mesin (bukan error fatal).
  FMT = makeFormatter(null);
}

// Komponen tanggal/jam lokal pada sebuah momen.
function zonedParts(date) {
  const out = {};
  for (const p of FMT.formatToParts(date)) {
    if (p.type !== 'literal') out[p.type] = p.value;
  }
  let hour = Number(out.hour);
  if (hour === 24) hour = 0; // sebagian runtime menulis "24" untuk tengah malam
  return {
    year: Number(out.year), month: Number(out.month), day: Number(out.day),
    hour: hour, minute: Number(out.minute), second: Number(out.second),
  };
}

// Selisih zona waktu (ms) pada momen tertentu.
function tzOffsetMs(date) {
  const p = zonedParts(date);
  const asUTC = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUTC - (date.getTime() - date.getMilliseconds());
}

// Ubah jam dinding lokal (y/mo/d hh:mm) menjadi momen absolut.
function fromZoned(y, mo, d, hh, mi) {
  const base = Date.UTC(y, mo - 1, d, hh, mi, 0);
  let ts = base;
  for (let i = 0; i < 2; i++) ts = base - tzOffsetMs(new Date(ts));
  return new Date(ts);
}

// Geser tanggal lokal sejumlah n hari.
function shiftDays(y, mo, d, n) {
  const dt = new Date(Date.UTC(y, mo - 1, d) + n * 86400000);
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
}

// Hari dalam seminggu (0=Minggu) untuk sebuah tanggal lokal.
function weekdayOf(y, mo, d) {
  return new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
}

// --- validasi ----------------------------------------------------------

function assertInt(value, min, max, name) {
  const n = Number(value);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < min || n > max) {
    throw new Error(
      name + ' tidak valid: "' + String(value) + '" (harus bilangan bulat '
      + min + '..' + max + ')',
    );
  }
  return n;
}

function assertType(value) {
  const t = String(value === undefined || value === null ? '' : value).trim().toLowerCase();
  if (!TASK_TYPES.includes(t)) {
    throw new Error('type tidak valid: "' + String(value) + '" (harus scan atau summary)');
  }
  return t;
}

// Normalisasi spesifikasi jadwal (dipakai addTask, updateTask, nextRunAt).
export function normalizeSpec(spec) {
  const s = spec && typeof spec === 'object' ? spec : {};
  const type = assertType(s.type === undefined ? 'scan' : s.type);
  const hour = assertInt(s.hour === undefined ? 9 : s.hour, 0, 23, 'hour');
  const minute = assertInt(s.minute === undefined ? 0 : s.minute, 0, 59, 'minute');
  const weekday = assertInt(s.weekday === undefined ? -1 : s.weekday, -1, 6, 'weekday');
  return { type: type, hour: hour, minute: minute, weekday: weekday };
}

// --- hitung jadwal (helper murni, bisa diuji tanpa penyimpanan) ---------

// Hitung waktu jalan berikutnya sebuah task. Kembalikan objek Date.
export function nextRunAt(task, from = new Date()) {
  const t = normalizeSpec(task);
  const ref = from instanceof Date ? from : new Date(from);
  if (!Number.isFinite(ref.getTime())) throw new Error('waktu acuan tidak valid');
  const p = zonedParts(ref);
  let y = p.year; let m = p.month; let d = p.day;
  let cand;
  if (t.weekday === -1) {
    // Setiap hari: hari ini kalau belum lewat, kalau tidak besok.
    cand = fromZoned(y, m, d, t.hour, t.minute);
    if (cand.getTime() <= ref.getTime()) {
      const nx = shiftDays(y, m, d, 1);
      y = nx.y; m = nx.m; d = nx.d;
      cand = fromZoned(y, m, d, t.hour, t.minute);
    }
  } else {
    // Mingguan: majukan ke hari yang diminta, lalu satu minggu lagi bila sudah lewat.
    const diff = (t.weekday - weekdayOf(y, m, d) + 7) % 7;
    const nx = shiftDays(y, m, d, diff);
    y = nx.y; m = nx.m; d = nx.d;
    cand = fromZoned(y, m, d, t.hour, t.minute);
    if (cand.getTime() <= ref.getTime()) {
      const nx2 = shiftDays(y, m, d, 7);
      y = nx2.y; m = nx2.m; d = nx2.d;
      cand = fromZoned(y, m, d, t.hour, t.minute);
    }
  }
  return cand;
}

// --- penyimpanan state per user ---------------------------------------

function clone(v) {
  return v === undefined ? v : JSON.parse(JSON.stringify(v));
}

// Baca daftar milik satu user dari profil.
//
// CATATAN: normalisasi profil di src/user-store.mjs (file milik lead) hanya
// mempertahankan field yang dikenal, sehingga field baru bisa hilang saat
// profil disimpan. Supaya tetap aman, daftar ditulis di dua slot (top-level
// dan prefs) dan yang dibaca adalah slot yang benar-benar tersimpan.
export function readProfileList(chatId, field) {
  const prof = getProfile(chatId);
  if (Array.isArray(prof[field])) return clone(prof[field]);
  const inPrefs = prof.prefs && prof.prefs[field];
  if (Array.isArray(inPrefs)) return clone(inPrefs);
  return [];
}

// Tulis daftar milik satu user ke profil (lihat catatan di readProfileList).
export function writeProfileList(chatId, field, list) {
  const value = Array.isArray(list) ? clone(list) : [];
  const prefs = {};
  prefs[field] = value;
  const patch = {};
  patch[field] = value;
  patch.prefs = prefs;
  patchProfile(chatId, patch);
  return value;
}

function chatKey(chatId) {
  const key = String(chatId === undefined || chatId === null ? '' : chatId).trim();
  if (!key) throw new Error('chatId wajib');
  return key;
}

// --- API task per user -------------------------------------------------

// Daftar seluruh task milik satu user (user lain tidak terlihat).
export function listTasks(chatId) {
  return readProfileList(chatKey(chatId), FIELD_TASKS);
}

// Tambah task baru milik satu user.
export function addTask(chatId, spec = {}) {
  const key = chatKey(chatId);
  const s = spec && typeof spec === 'object' ? spec : {};
  const t = normalizeSpec(s);
  const ref = s.now ? new Date(s.now) : new Date();
  if (!Number.isFinite(ref.getTime())) throw new Error('waktu acuan tidak valid');
  const label = String(s.label === undefined || s.label === null ? '' : s.label).trim()
    || (t.type === 'scan' ? 'Scan lowongan harian' : 'Ringkasan harian');
  const task = {
    id: 't_' + randomUUID().replace(/-/g, '').slice(0, 12),
    type: t.type,
    label: label,
    hour: t.hour,
    minute: t.minute,
    weekday: t.weekday,
    enabled: s.enabled === undefined ? true : !!s.enabled,
    lastRunAt: '',
    nextRunAt: nextRunAt(t, ref).toISOString(),
    createdAt: ref.toISOString(),
  };
  const tasks = readProfileList(key, FIELD_TASKS);
  tasks.push(task);
  writeProfileList(key, FIELD_TASKS, tasks);
  return task;
}

// Hapus task milik satu user. Balikan true kalau tasknya ada.
export function removeTask(chatId, id) {
  const key = chatKey(chatId);
  const tasks = readProfileList(key, FIELD_TASKS);
  const rest = tasks.filter((t) => String(t.id) !== String(id));
  if (rest.length === tasks.length) return false;
  writeProfileList(key, FIELD_TASKS, rest);
  return true;
}

// Aktifkan/nonaktifkan task. Tanpa argumen enabled, status dibalik.
export function toggleTask(chatId, id, enabled) {
  const key = chatKey(chatId);
  const tasks = readProfileList(key, FIELD_TASKS);
  const idx = tasks.findIndex((t) => String(t.id) === String(id));
  if (idx < 0) throw new Error('task tidak ditemukan: ' + String(id));
  const cur = tasks[idx];
  const want = enabled === undefined ? !cur.enabled : !!enabled;
  const next = Object.assign({}, cur, { enabled: want });
  if (want) next.nextRunAt = nextRunAt(next, new Date()).toISOString();
  tasks[idx] = next;
  writeProfileList(key, FIELD_TASKS, tasks);
  return next;
}

// Ubah sebagian field task (jam, menit, hari, label, status aktif).
export function updateTask(chatId, id, patch = {}) {
  const key = chatKey(chatId);
  const tasks = readProfileList(key, FIELD_TASKS);
  const idx = tasks.findIndex((t) => String(t.id) === String(id));
  if (idx < 0) throw new Error('task tidak ditemukan: ' + String(id));
  const p = patch && typeof patch === 'object' ? patch : {};
  const cur = tasks[idx];
  const next = Object.assign({}, cur);
  let scheduleChanged = false;
  if (p.type !== undefined) { next.type = assertType(p.type); scheduleChanged = true; }
  if (p.hour !== undefined) { next.hour = assertInt(p.hour, 0, 23, 'hour'); scheduleChanged = true; }
  if (p.minute !== undefined) { next.minute = assertInt(p.minute, 0, 59, 'minute'); scheduleChanged = true; }
  if (p.weekday !== undefined) { next.weekday = assertInt(p.weekday, -1, 6, 'weekday'); scheduleChanged = true; }
  if (p.label !== undefined) {
    const label = String(p.label === null ? '' : p.label).trim();
    if (label) next.label = label;
  }
  if (p.enabled !== undefined) next.enabled = !!p.enabled;
  if (scheduleChanged) next.nextRunAt = nextRunAt(next, new Date()).toISOString();
  tasks[idx] = next;
  writeProfileList(key, FIELD_TASKS, tasks);
  return next;
}

// Catat bahwa task sudah jalan: lastRunAt diisi, jadwal berikutnya digeser.
export function markRan(chatId, id, when = new Date()) {
  const key = chatKey(chatId);
  const tasks = readProfileList(key, FIELD_TASKS);
  const idx = tasks.findIndex((t) => String(t.id) === String(id));
  if (idx < 0) throw new Error('task tidak ditemukan: ' + String(id));
  const at = when instanceof Date ? when : new Date(when);
  if (!Number.isFinite(at.getTime())) throw new Error('waktu tidak valid');
  const cur = tasks[idx];
  const next = Object.assign({}, cur, {
    lastRunAt: at.toISOString(),
    nextRunAt: nextRunAt(cur, at).toISOString(),
  });
  tasks[idx] = next;
  writeProfileList(key, FIELD_TASKS, tasks);
  return next;
}

// --- scheduler ---------------------------------------------------------

// Ringkaskan daftar user menjadi [{ key, profile }].
function normalizeUsers(users) {
  const out = [];
  if (users === undefined || users === null) {
    for (const p of listProfiles()) out.push({ key: String(p.chatId), profile: p });
    return out;
  }
  if (Array.isArray(users)) {
    for (const u of users) {
      if (typeof u === 'string' || typeof u === 'number') {
        out.push({ key: String(u), profile: null });
      } else if (u && typeof u === 'object') {
        const key = String(u.chatId === undefined ? (u.userKey === undefined ? '' : u.userKey) : u.chatId).trim();
        if (key) out.push({ key: key, profile: u });
      }
    }
    return out;
  }
  if (typeof users === 'object') {
    for (const key of Object.keys(users)) {
      const v = users[key];
      const profile = v && typeof v === 'object' ? v : null;
      out.push({ key: String(key), profile: profile });
    }
  }
  return out;
}

// Task milik satu user: pakai data di memori kalau ada, else dari profil.
function tasksOf(entry) {
  const prof = entry.profile;
  if (prof) {
    if (Array.isArray(prof[FIELD_TASKS])) return prof[FIELD_TASKS];
    if (prof.prefs && Array.isArray(prof.prefs[FIELD_TASKS])) return prof.prefs[FIELD_TASKS];
  }
  return readProfileList(entry.key, FIELD_TASKS);
}

// Task yang sudah jatuh tempo: nextRunAt <= now.
export function dueTasks(now = new Date(), users) {
  const ref = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(ref.getTime())) throw new Error('waktu tidak valid');
  const out = [];
  for (const entry of normalizeUsers(users)) {
    for (const t of tasksOf(entry)) {
      if (!t || t.enabled === false) continue;
      if (!t.nextRunAt) continue;
      const ts = Date.parse(t.nextRunAt);
      if (!Number.isFinite(ts) || ts > ref.getTime()) continue;
      out.push({ userKey: entry.key, task: Object.assign({}, t) });
    }
  }
  return out;
}

// Jalankan task yang jatuh tempo.
//
// runner(userKey, task) disuntikkan lead; modul ini TIDAK memanggil API
// cloud sendiri. Task yang gagal tetap digeser jadwalnya supaya tidak
// dicoba berulang-ulang pada tiap tick.
export async function runDueTasks(now = new Date(), opts = {}) {
  const ref = now instanceof Date ? now : new Date(now);
  const o = opts && typeof opts === 'object' ? opts : {};
  const due = dueTasks(ref, o.users);
  const ran = [];
  const failed = [];
  for (const item of due) {
    const rec = {
      userKey: item.userKey,
      id: item.task.id,
      type: item.task.type,
      label: item.task.label,
      nextRunAt: '',
    };
    if (typeof o.runner !== 'function') {
      // Tanpa runner tidak ada yang dikerjakan dan jadwal dibiarkan apa adanya.
      rec.error = 'runner tidak tersedia';
      failed.push(rec);
      continue;
    }
    let err = null;
    let result = null;
    try {
      result = await o.runner(item.userKey, item.task);
    } catch (e) {
      err = e;
    }
    try {
      const marked = markRan(item.userKey, item.task.id, ref);
      rec.nextRunAt = marked.nextRunAt;
    } catch (e) {
      if (!err) err = e;
    }
    if (err) {
      rec.error = String((err && err.message) || err);
      failed.push(rec);
    } else {
      rec.result = result === undefined ? null : result;
      ran.push(rec);
    }
  }
  return { ran: ran, failed: failed };
}

// Deskripsi singkat jadwal dalam Bahasa Indonesia.
export function describeTask(task) {
  if (!task) return '';
  const when = task.weekday === -1 ? 'setiap hari' : WEEKDAY_NAMES[task.weekday];
  const hh = String(task.hour).padStart(2, '0');
  const mm = String(task.minute).padStart(2, '0');
  return (task.label || task.type) + ' - ' + when + ' ' + hh + ':' + mm
    + (task.enabled === false ? ' (nonaktif)' : '');
}

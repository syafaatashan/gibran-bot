// src/feed.mjs - Feed lowongan per pengguna (padanan fitur Feed di Muse.ai).
//
// Sumber data : <dataDir>/users/<chatId>/Job_Listings.csv (BACA SAJA).
// Bentuk kartu: { id, company, role, location, type, url, salary, score, status, foundAt }
//
// ISOLASI: chatId adalah satu-satunya penentu data. Tidak ada cache global
// antar pengguna dan file milik chatId lain tidak pernah dibaca.
//
// PENYIMPANAN: src/user-store.mjs hanya menyimpan field profil yang ada di
// whitelist-nya, jadi field baru (feedOrder, savedItems, ideas) ditulis dua
// kali: di field profil sesuai nama yang diminta DAN di prefs.* (field bebas
// yang dijamin=user-store.mjs bertahan). Begitu user-store.mjs menambah field
// itu ke whitelist, versi top-level langsung berlaku tanpa mengubah kode ini.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { CFG } from './config.mjs';
import { getProfile, patchProfile } from './users.mjs';

// Nama file CSV lowongan di folder data user.
export const FEED_FILE = 'Job_Listings.csv';
// Batas kartu default kalau pemanggil tidak menyebut limit.
export const DEFAULT_LIMIT = 20;
// Status lowongan yang dikenal bot (kolom status di CSV ditulis agen).
export const STATUS_LIST = Object.freeze([
  'found', 'applied', 'interviewing', 'reviewing', 'rejected', 'offer', 'skipped',
]);

// Alias status: CSV agen memakai 'new'/'interview', bot memakai 'found'/'interviewing'.
const STATUS_ALIAS = Object.freeze({
  new: 'found', found: 'found', baru: 'found', ditemukan: 'found',
  applied: 'applied', apply: 'applied', terkirim: 'applied', submitted: 'applied',
  interviewing: 'interviewing', interview: 'interviewing', final: 'interviewing',
  reviewing: 'reviewing', review: 'reviewing',
  rejected: 'rejected', reject: 'rejected', ditolak: 'rejected',
  offer: 'offer',
  skipped: 'skipped', skip: 'skipped', dilewati: 'skipped',
  saved: 'saved', bookmark: 'saved',
});

// ---------- util kecil (dipakai juga oleh saved.mjs & ideas.mjs) ----------

export function clean(value) {
  return String(value === undefined || value === null ? '' : value).trim();
}

// Kunci user: hanya karakter aman, jadi tidak mungkin keluar dari folder user.
const USER_KEY_RE = /^[A-Za-z0-9_@-]{1,64}$/;
export function userKey(chatId) {
  const key = clean(chatId);
  if (!USER_KEY_RE.test(key)) throw new Error('chatId tidak valid');
  return key;
}

// Hash pendek & stabil: dipakai sebagai id kartu/bookmark/ide.
export function shortHash(input) {
  const src = String(input === undefined || input === null ? '' : input);
  return crypto.createHash('sha1').update(src, 'utf8').digest('hex').slice(0, 12);
}

// Normalisasi status ke kamus bot.
export function normStatus(status) {
  const s = clean(status).toLowerCase();
  return STATUS_ALIAS[s] || s;
}

// ---------- state profil per user ----------

// Baca field profil milik satu user. Fallback ke prefs.* bila field top-level
// belum dikenal user-store.mjs.
export function readProfileField(chatId, key) {
  const prof = getProfile(userKey(chatId));
  const top = prof ? prof[key] : undefined;
  if (Array.isArray(top)) return top;
  const pref = prof && prof.prefs ? prof.prefs[key] : undefined;
  return Array.isArray(pref) ? pref : [];
}

// Tulis field profil milik satu user (tidak menyentuh profil user lain).
export function writeProfileField(chatId, key, value) {
  const k = userKey(chatId);
  const patch = {};
  patch[key] = value;
  patch.prefs = {};
  patch.prefs[key] = value;
  return patchProfile(k, patch);
}

// ---------- CSV ----------

// Nama kolom yang dikenali (varian ejaan agen).
const COL = {
  company: ['company', 'perusahaan', 'company_name', 'nama_perusahaan'],
  role: ['role', 'posisi', 'job_title', 'position', 'title', 'job_role'],
  location: ['location', 'lokasi', 'city', 'kota'],
  type: ['type', 'jenis', 'work_type', 'employment_type', 'tipe'],
  url: ['url', 'link', 'job_url', 'job_link', 'posting_url'],
  salary: ['salary', 'salary_range', 'gaji', 'pay', 'compensation'],
  score: ['match_score', 'score', 'match', 'skor', 'kecocokan'],
  status: ['status', 'state', 'keadaan'],
  foundAt: ['date_found', 'found_at', 'date', 'discovered_at', 'tanggal', 'posted_date'],
};

// Nama kolom dinormalisasi: huruf kecil, spasi jadi '_'.
function normKey(header) {
  return clean(header).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

// Parser CSV header-aware: mendukung kutip, koma di dalam field, dan CRLF.
// Baris yang kosong semua dibuang. Kolom dinormalisasi (lowercase + '_').
export function parseCsvCsv(text) {
  const src = String(text === undefined || text === null ? '' : text);
  if (!src.trim()) return [];
  const records = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; } else { quoted = false; }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') { quoted = true; continue; }
    if (ch === ',') { row.push(field); field = ''; continue; }
    if (ch === '\n') { row.push(field); records.push(row); row = []; field = ''; continue; }
    if (ch === '\r') continue;
    field += ch;
  }
  if (field !== '' || row.length) { row.push(field); records.push(row); }
  const kept = records.filter((r) => r.some((c) => clean(c) !== ''));
  if (!kept.length) return [];
  const header = kept[0].map(normKey);
  const out = [];
  for (let i = 1; i < kept.length; i++) {
    const rec = kept[i];
    const obj = {};
    header.forEach((h, idx) => {
      if (!h) return;
      obj[h] = clean(rec[idx]);
    });
    out.push(obj);
  }
  return out;
}

// Ambil nilai pertama yang cocok dari sekumpulan nama kolom.
function pick(row, names) {
  for (const n of names) {
    const v = row[n];
    if (v !== undefined && v !== '' && clean(v) !== '') return clean(v);
  }
  return '';
}

// Satu baris CSV -> satu kartu. Baris rusak (tanpa company/role/url) dilewati.
function buildCard(row) {
  const company = pick(row, COL.company);
  const role = pick(row, COL.role);
  const url = pick(row, COL.url);
  if (!company && !role && !url) return null;
  const scoreNum = Number(pick(row, COL.score));
  const status = normStatus(pick(row, COL.status)) || 'found';
  const id = 'j_' + shortHash(url + '|' + company.toLowerCase() + '|' + role.toLowerCase());
  return {
    id,
    company,
    role,
    location: pick(row, COL.location),
    type: pick(row, COL.type),
    url,
    salary: pick(row, COL.salary),
    score: Number.isFinite(scoreNum) ? scoreNum : 0,
    status,
    foundAt: pick(row, COL.foundAt),
  };
}

// Isi field kosong dari kartu kembar (baris CSV ganda).
function fillEmpty(target, extra) {
  for (const k of Object.keys(target)) {
    if (k === 'score') { if (!target.score && extra.score) target.score = extra.score; continue; }
    if (k === 'status') {
      if (target.status === 'found' && extra.status && extra.status !== 'found') target.status = extra.status;
      continue;
    }
    if (!target[k] && extra[k]) target[k] = extra[k];
  }
}

// CSV (teks) -> daftar kartu. Baris rusak dilewati, duplikat digabung.
export function cardsFromCsv(text) {
  const rows = parseCsvCsv(text);
  const out = [];
  const index = new Map();
  for (const row of rows) {
    const card = buildCard(row);
    if (!card) continue;
    const prev = index.get(card.id);
    if (prev) { fillEmpty(prev, card); continue; }
    index.set(card.id, card);
    out.push(card);
  }
  return out;
}

// ---------- file per user ----------

// Nama file aman (tanpa path traversal).
function safeFileName(name) {
  const n = clean(name) || FEED_FILE;
  if (!/^[A-Za-z0-9_.-]{1,64}$/.test(n)) return FEED_FILE;
  if (n === '.' || n === '..') return FEED_FILE;
  return n;
}

// Path absolut CSV milik satu user (BACA SAJA).
export function feedFilePath(chatId, name) {
  return path.join(CFG.dataDir, 'users', userKey(chatId), safeFileName(name));
}

// Label sumber (portabel, tanpa path server).
function feedSource(chatId, name) {
  return 'users/' + userKey(chatId) + '/' + safeFileName(name);
}

function statSafe(file) {
  try { return fs.statSync(file); } catch { return null; }
}

// ---------- feed ----------

function limitOf(value) {
  if (value === undefined || value === null) return DEFAULT_LIMIT;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return DEFAULT_LIMIT;
  return Math.floor(n);
}

// Urutan bawaan: skor turun, lalu tanggal ditemukan, lalu nama perusahaan.
function sortDefault(cards) {
  return cards.slice().sort((a, b) => (Number(b.score) - Number(a.score))
    || String(b.foundAt).localeCompare(String(a.foundAt))
    || String(a.company || '').localeCompare(String(b.company || '')));
}

// Terapkan urutan favorit user (feedOrder). Kartu tak ada di daftar tetap di
// belakang, urutannya mengikuti urutan bawaan.
function applyOrder(cards, order) {
  const list = Array.isArray(order) ? order.map((v) => String(v)) : [];
  if (!list.length) return cards;
  const rank = new Map();
  list.forEach((id, i) => { if (!rank.has(id)) rank.set(id, i); });
  const tagged = cards.map((c, i) => ({
    c, i, r: rank.has(c.id) ? rank.get(c.id) : Number.MAX_SAFE_INTEGER,
  }));
  tagged.sort((a, b) => (a.r - b.r) || (a.i - b.i));
  return tagged.map((t) => t.c);
}

// Filter kartu: q (company/role/location), status, minScore.
export function filterCards(cards, opts = {}) {
  const list = Array.isArray(cards) ? cards : [];
  const q = clean(opts.q).toLowerCase();
  const status = opts.status ? normStatus(opts.status) : '';
  const minScore = Number(opts.minScore);
  const hasMin = Number.isFinite(minScore) && minScore > 0;
  return list.filter((c) => {
    if (status && normStatus(c.status) !== status) return false;
    if (hasMin && !(Number(c.score) >= minScore)) return false;
    if (q) {
      const hay = [c.company, c.role, c.location]
        .map((v) => String(v || '').toLowerCase()).join(' ');
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  });
}

// Feed user: kartu lowongan dari CSV milik user itu saja.
export function getFeed(chatId, opts = {}) {
  const key = userKey(chatId);
  const file = feedFilePath(key, opts.file);
  const source = feedSource(key, opts.file);
  let text = null;
  try { text = fs.readFileSync(file, 'utf8'); } catch { text = null; }
  if (text === null) {
    return { cards: [], total: 0, updatedAt: 0, source, reason: 'belum ada data' };
  }
  const stat = statSafe(file);
  let cards = sortDefault(cardsFromCsv(text));
  cards = applyOrder(cards, readProfileField(key, 'feedOrder'));
  const filtered = filterCards(cards, opts);
  const total = filtered.length;
  const limit = limitOf(opts.limit);
  const out = limit > 0 ? filtered.slice(0, limit) : filtered;
  const reason = out.length ? '' : (total ? 'tidak ada lowongan yang cocok' : 'belum ada data');
  return { cards: out, total, updatedAt: stat ? stat.mtimeMs : 0, source, reason };
}

// Cari di feed user: pencocokan company/role/location, case-insensitive.
export function searchFeed(chatId, q, opts = {}) {
  const merged = {};
  merged.q = q;
  merged.limit = 0;
  merged.status = opts.status;
  merged.minScore = opts.minScore;
  return getFeed(chatId, merged).cards;
}

// Simpan urutan favorit user (feedOrder).
export function reorderFeed(chatId, ids) {
  const key = userKey(chatId);
  const list = Array.isArray(ids) ? ids : [];
  const order = [];
  for (const v of list) {
    const id = clean(v);
    if (id && order.indexOf(id) < 0) order.push(id);
  }
  writeProfileField(key, 'feedOrder', order);
  return { ok: true, order, count: order.length };
}

// Ringkasan feed: jumlah lowongan per status.
export function feedStatus(chatId) {
  const key = userKey(chatId);
  const file = feedFilePath(key);
  const source = feedSource(key);
  let text = null;
  try { text = fs.readFileSync(file, 'utf8'); } catch { text = null; }
  const cards = text === null ? [] : cardsFromCsv(text);
  const byStatus = {};
  for (const s of STATUS_LIST) byStatus[s] = 0;
  for (const c of cards) {
    const s = normStatus(c.status) || 'found';
    byStatus[s] = (byStatus[s] || 0) + 1;
  }
  const stat = statSafe(file);
  return {
    total: cards.length,
    byStatus,
    lastUpdated: stat ? stat.mtimeMs : 0,
    source,
    reason: text === null ? 'belum ada data' : '',
  };
}

// ---------- regenerate (scan baru) ----------

// Prompt standar scan lowongan (agen cloud menulis CSV ke /workspace/output).
export const SCAN_PROMPT = 'Cari lowongan baru di LinkedIn yang sesuai preferensi saya. '
  + 'Ikuti protokol frame browser: tulis frame_latest.png dan frame_status.json setiap langkah penting, '
  + 'simpan hasil ke /workspace/output/Job_Listings.csv dengan kolom date_found, company, role, type, '
  + 'location, url, contact_name, contact_email, contact_linkedin, salary_range, match_score, notes, status '
  + '(status: new/applied/interviewing/rejected/offer), lalu ringkas temuan dalam pesan pendek.';

// Minta scan baru lewat runner yang disuntikkan lead (tidak memanggil API cloud sendiri).
export async function regenerateFeed(chatId, opts = {}) {
  const key = userKey(chatId);
  const runner = opts.runner;
  const focus = clean(opts.q);
  const prompt = focus ? SCAN_PROMPT + ' Fokuskan pencarian pada: ' + focus + '.' : SCAN_PROMPT;
  if (typeof runner !== 'function') {
    return { ok: false, prompt, reason: 'runner tidak tersedia' };
  }
  try {
    await runner(key, prompt);
    patchProfile(key, { lastAction: 'feed.regenerate' });
    return { ok: true, prompt };
  } catch (e) {
    const msg = clean((e && e.message) || e).slice(0, 200);
    return { ok: false, prompt, reason: msg || 'gagal menjalankan scan' };
  }
}

export default {
  getFeed, searchFeed, reorderFeed, feedStatus, regenerateFeed,
  cardsFromCsv, parseCsvCsv, filterCards, feedFilePath,
  FEED_FILE, DEFAULT_LIMIT, STATUS_LIST, SCAN_PROMPT,
};

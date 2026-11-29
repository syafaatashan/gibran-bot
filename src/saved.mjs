// src/saved.mjs - Bookmark lowongan per pengguna (padanan /api/saved/* di Muse.ai).
//
// Data disimpan di profil user (field savedItems). Setiap fungsi hanya menyentuh
// profil milik chatId yang diberikan - tidak ada state global antar user.
import { userKey, readProfileField, writeProfileField, shortHash, clean, normStatus } from './feed.mjs';

// Nama field di profil user.
export const SAVED_FIELD = 'savedItems';
// Status bawaan bookmark.
export const SAVED_STATUS = 'saved';

// Normalisasi URL supaya perbandingan duplikat tidak/simple case-sensitive.
function urlKey(url) {
  const s = clean(url).toLowerCase();
  return s.replace(/\/+$/, '');
}

// Dua bookmark dianggap sama kalau URL-nya sama.
export function sameUrl(a, b) {
  const ka = urlKey(a);
  const kb = urlKey(b);
  if (!ka || !kb) return false;
  return ka === kb;
}

// Susun item bookmark dari input user (id stabil, savedAt terisi).
function normalizeItem(item, existing) {
  const src = item && typeof item === 'object' ? item : {};
  const url = clean(src.url);
  const company = clean(src.company);
  const role = clean(src.role);
  const note = clean(src.note);
  if (!url && !company && !role) return null;
  let id = clean(src.id);
  if (!id) {
    const base = 's_' + shortHash(url || (company + '|' + role));
    id = base;
    let n = 2;
    while (existing.some((x) => x && String(x.id) === id)) { id = base + '_' + n; n++; }
  }
  return {
    id,
    company,
    role,
    url,
    note,
    status: normStatus(src.status) || SAVED_STATUS,
    savedAt: clean(src.savedAt) || new Date().toISOString(),
  };
}

// Simpan bookmark. URL yang sudah ada ditolak.
export function saveItem(chatId, item) {
  const key = userKey(chatId);
  const items = readProfileField(key, SAVED_FIELD);
  const it = normalizeItem(item, items);
  if (!it) return { ok: false, reason: 'item tidak valid' };
  if (items.some((x) => x && sameUrl(x.url, it.url))) {
    return { ok: false, reason: 'sudah disimpan' };
  }
  items.push(it);
  writeProfileField(key, SAVED_FIELD, items);
  return { ok: true, item: it, count: items.length };
}

// Daftar bookmark user, boleh disaring (q: teks, status: label status).
export function listSaved(chatId, opts = {}) {
  const key = userKey(chatId);
  const items = readProfileField(key, SAVED_FIELD);
  const q = clean(opts.q).toLowerCase();
  const status = opts.status ? normStatus(opts.status) : '';
  let out = items.filter((it) => {
    if (!it) return false;
    if (status && normStatus(it.status) !== status) return false;
    if (q) {
      const hay = [it.company, it.role, it.url, it.note]
        .map((v) => String(v || '').toLowerCase()).join(' ');
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  });
  const limit = Number(opts.limit);
  if (Number.isFinite(limit) && limit > 0) out = out.slice(0, limit);
  return out;
}

// Hapus bookmark by id (fallback: by URL).
export function removeSaved(chatId, id) {
  const key = userKey(chatId);
  const items = readProfileField(key, SAVED_FIELD);
  const target = clean(id);
  let idx = -1;
  if (target) {
    idx = items.findIndex((x) => x && String(x.id) === target);
    if (idx < 0) idx = items.findIndex((x) => x && sameUrl(x.url, target));
  }
  if (idx < 0) return { ok: false, removed: null, count: items.length };
  const removed = items[idx];
  items.splice(idx, 1);
  writeProfileField(key, SAVED_FIELD, items);
  return { ok: true, removed, count: items.length };
}

// Apakah URL ini sudah disimpan user ini?
export function isSaved(chatId, url) {
  const key = userKey(chatId);
  const items = readProfileField(key, SAVED_FIELD);
  const u = clean(url);
  if (!u) return false;
  return items.some((x) => x && sameUrl(x.url, u));
}

export default { saveItem, listSaved, removeSaved, isSaved, SAVED_FIELD, SAVED_STATUS };

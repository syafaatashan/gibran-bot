// src/ideas.mjs - Kartu ide per pengguna (padanan /api/ideas/* di Muse.ai).
//
// Data disimpan di profil user (field ideas). Setiap fungsi hanya menyentuh
// profil milik chatId yang diberikan - tidak ada state global antar user.
import { userKey, readProfileField, writeProfileField, shortHash, clean } from './feed.mjs';

// Nama field di profil user.
export const IDEAS_FIELD = 'ideas';

// Normalisasi tag: lowercase, tanpa spasi tepi, tanpa duplikat.
export function normalizeTags(tags) {
  const arr = Array.isArray(tags)
    ? tags
    : (typeof tags === 'string' ? tags.split(',') : []);
  const out = [];
  for (const t of arr) {
    const v = clean(t).toLowerCase();
    if (v && out.indexOf(v) < 0) out.push(v);
  }
  return out;
}

// Susun kartu ide dari input user.
function normalizeIdea(idea, existing) {
  const src = idea && typeof idea === 'object' ? idea : {};
  const title = clean(src.title);
  if (!title) return null;
  const company = clean(src.company);
  const url = clean(src.url);
  const note = clean(src.note);
  const tags = normalizeTags(src.tags);
  let id = clean(src.id);
  if (!id) {
    const base = 'i_' + shortHash(title + '|' + company + '|' + url);
    id = base;
    let n = 2;
    while (existing.some((x) => x && String(x.id) === id)) { id = base + '_' + n; n++; }
  }
  return {
    id,
    title,
    company,
    url,
    note,
    tags,
    createdAt: clean(src.createdAt) || new Date().toISOString(),
  };
}

// Tambah kartu ide.
export function addIdea(chatId, idea) {
  const key = userKey(chatId);
  const items = readProfileField(key, IDEAS_FIELD);
  const it = normalizeIdea(idea, items);
  if (!it) return { ok: false, reason: 'judul ide wajib' };
  items.push(it);
  writeProfileField(key, IDEAS_FIELD, items);
  return { ok: true, idea: it, count: items.length };
}

// Daftar ide user, boleh disaring (q: teks, tag: label tag).
export function listIdeas(chatId, opts = {}) {
  const key = userKey(chatId);
  const items = readProfileField(key, IDEAS_FIELD);
  const q = clean(opts.q).toLowerCase();
  const tag = clean(opts.tag).toLowerCase();
  let out = items.filter((it) => {
    if (!it) return false;
    if (tag && !(it.tags || []).includes(tag)) return false;
    if (q) {
      const hay = [it.title, it.company, it.url, it.note].concat(it.tags || [])
        .map((v) => String(v || '').toLowerCase()).join(' ');
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  });
  const limit = Number(opts.limit);
  if (Number.isFinite(limit) && limit > 0) out = out.slice(0, limit);
  return out;
}

// Ubah sebagian isi kartu ide.
export function updateIdea(chatId, id, patch) {
  const key = userKey(chatId);
  const items = readProfileField(key, IDEAS_FIELD);
  const target = clean(id);
  const idx = items.findIndex((x) => x && String(x.id) === target);
  if (idx < 0) return { ok: false, reason: 'ide tidak ditemukan' };
  const src = patch && typeof patch === 'object' ? patch : {};
  const cur = items[idx];
  const next = {
    id: cur.id,
    title: clean(src.title) || cur.title,
    company: src.company === undefined ? cur.company : clean(src.company),
    url: src.url === undefined ? cur.url : clean(src.url),
    note: src.note === undefined ? cur.note : clean(src.note),
    tags: src.tags === undefined ? (cur.tags || []) : normalizeTags(src.tags),
    createdAt: cur.createdAt,
  };
  items[idx] = next;
  writeProfileField(key, IDEAS_FIELD, items);
  return { ok: true, idea: next, count: items.length };
}

// Hapus kartu ide.
export function removeIdea(chatId, id) {
  const key = userKey(chatId);
  const items = readProfileField(key, IDEAS_FIELD);
  const target = clean(id);
  const idx = items.findIndex((x) => x && String(x.id) === target);
  if (idx < 0) return { ok: false, removed: null, count: items.length };
  const removed = items[idx];
  items.splice(idx, 1);
  writeProfileField(key, IDEAS_FIELD, items);
  return { ok: true, removed, count: items.length };
}

// Kosongkan daftar ide (padanan /api/ideas/reset).
export function resetIdeas(chatId) {
  const key = userKey(chatId);
  const items = readProfileField(key, IDEAS_FIELD);
  const removed = items.length;
  writeProfileField(key, IDEAS_FIELD, []);
  return { ok: true, count: 0, removed };
}

export default { addIdea, listIdeas, updateIdea, removeIdea, resetIdeas, normalizeTags, IDEAS_FIELD };

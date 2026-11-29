// src/nodes.mjs - pairing perangkat pengguna (padanan /api/nodes/*).
//
// Node = perangkat milik satu pengguna yang boleh mengambil alih browser.
// Node disimpan di dalam profil pengguna (prefs.nodes) sehingga tidak pernah
// bocor ke pengguna lain: daftar node di /api/nodes/list hanya milik chat itu.
//
// CATATAN: token node hanya boleh dikembalikan ke pemiliknya. Fungsi
// nodeByToken dipakai untuk pencocokan pairing native - hasilnya hanya
// menunjuk pemilik, bukan membocorkan token milik user lain.
import crypto from 'node:crypto';
import { getProfile, patchProfile, listProfiles } from './users.mjs';

// Lamanya node dianggap offline tanpa heartbeat (ms).
export const OFFLINE_AFTER_MS = 2 * 60 * 1000;

function chatKey(chatId) {
  const k = String(chatId === undefined || chatId === null ? '' : chatId).trim();
  if (!k) throw new Error('chatId wajib');
  return k;
}

// Daftar node milik satu pengguna (dari profil).
// Sumber utama: field top-level 'nodes' (sudah jadi bagian whitelist profil).
// Cadangan: prefs.nodes - dipakai kalau profil lama belum punya field top-level.
function nodesOf(chatId) {
  const p = getProfile(chatId);
  const top = Array.isArray(p.nodes) ? p.nodes : null;
  const raw = (top && top.length) ? top
    : (p.prefs && Array.isArray(p.prefs.nodes) ? p.prefs.nodes : []);
  return raw.filter((n) => n && typeof n === 'object' && n.id);
}

// Simpan daftar node milik satu pengguna ke profilnya.
// Dua salinan ditulis BERSAMAAN (top-level + prefs) supaya tetap utuh walau
// field top-level someday tidak lagi diteruskan profil. Keduanya selalu
// berisi data yang sama, jadi tidak mungkin berbeda.
function saveNodes(chatId, list) {
  const key = chatKey(chatId);
  patchProfile(key, { nodes: list, prefs: { nodes: list } });
  return list;
}

// Status efektif: node yang lama tidak heartbeat dianggap offline.
function effectiveStatus(node, now) {
  const last = Number(node && node.lastSeenAt) || 0;
  if (!last) return 'offline';
  return (now - last) > OFFLINE_AFTER_MS ? 'offline' : 'paired';
}

// Bentuk node untuk daftar & laporan (tanpa token mentah).
function publicNode(node, now) {
  const token = String(node.token || '');
  return {
    id: String(node.id),
    name: String(node.name || ''),
    pairedAt: Number(node.pairedAt || 0),
    lastSeenAt: Number(node.lastSeenAt || 0),
    status: effectiveStatus(node, now),
    tokenPreview: token ? token.slice(-6) : '',
  };
}

// Daftarkan perangkat baru milik pengguna ini.
// Token acak 24 byte (48 hex char) dibuat di sini, tidak pernah dicetak log.
export function registerNode(chatId, opts = {}) {
  const key = chatKey(chatId);
  const name = String((opts && opts.name) || '').trim() || 'Perangkat';
  const token = crypto.randomBytes(24).toString('hex');
  const id = 'node_' + crypto.randomBytes(8).toString('hex');
  const now = Date.now();
  const list = nodesOf(key).slice();
  list.push({
    id,
    name,
    token,
    pairedAt: now,
    lastSeenAt: now,
    status: 'paired',
  });
  saveNodes(key, list);
  return { id, name, token };
}

// Daftar node milik pengguna ini (tanpa token mentah, kecuali diminta).
export function listNodes(chatId, opts = {}) {
  const key = chatKey(chatId);
  const now = Date.now();
  const includeToken = !!(opts && opts.includeToken);
  return nodesOf(key).map((n) => {
    const pub = publicNode(n, now);
    if (includeToken) pub.token = String(n.token || '');
    return pub;
  });
}

// Ubah nama node milik pengguna ini.
export function renameNode(chatId, id, name) {
  const key = chatKey(chatId);
  const target = String(id || '');
  const newName = String(name || '').trim();
  if (!target) return { ok: false, reason: 'id node wajib' };
  if (!newName) return { ok: false, reason: 'nama node wajib' };
  const list = nodesOf(key).slice();
  const idx = list.findIndex((n) => String(n.id) === target);
  if (idx < 0) return { ok: false, reason: 'node tidak ditemukan' };
  list[idx] = Object.assign({}, list[idx], { name: newName });
  saveNodes(key, list);
  return { ok: true, id: target, name: newName };
}

// Heartbeat: perangkat masih hidup.
export function heartbeatNode(chatId, id) {
  const key = chatKey(chatId);
  const target = String(id || '');
  if (!target) return { ok: false, reason: 'id node wajib' };
  const list = nodesOf(key).slice();
  const idx = list.findIndex((n) => String(n.id) === target);
  if (idx < 0) return { ok: false, reason: 'node tidak ditemukan' };
  const now = Date.now();
  list[idx] = Object.assign({}, list[idx], { lastSeenAt: now, status: 'paired' });
  saveNodes(key, list);
  return { ok: true, id: target, lastSeenAt: now, status: 'paired' };
}

// Lepas perangkat (unpair).
export function unpairNode(chatId, id) {
  const key = chatKey(chatId);
  const target = String(id || '');
  if (!target) return { ok: false, reason: 'id node wajib' };
  const list = nodesOf(key).slice();
  const idx = list.findIndex((n) => String(n.id) === target);
  if (idx < 0) return { ok: false, reason: 'node tidak ditemukan' };
  const removed = list[idx];
  list.splice(idx, 1);
  saveNodes(key, list);
  return { ok: true, id: target, name: String(removed.name || '') };
}

// Cari node milik user mana pun berdasarkan token (index pairing native).
// Hasilnya hanya menunjuk pemilik node - token milik user lain TIDAK
// dikembalikan ke user yang berbeda.
export function nodeByToken(token) {
  const t = String(token || '').trim();
  if (!t) return null;
  for (const p of listProfiles()) {
    const owner = String(p.chatId || '');
    if (!owner) continue;
    const hit = nodesOf(owner).find((n) => String(n.token || '') === t);
    if (hit) {
      return {
        chatId: owner,
        id: String(hit.id),
        name: String(hit.name || ''),
        pairedAt: Number(hit.pairedAt || 0),
        lastSeenAt: Number(hit.lastSeenAt || 0),
      };
    }
  }
  return null;
}

// Token lengkap node - HANYA untuk pemiliknya (dipakai saat pairing ulang).
export function nodeToken(chatId, id) {
  const key = chatKey(chatId);
  const target = String(id || '');
  const hit = nodesOf(key).find((n) => String(n.id) === target);
  if (!hit) return { ok: false, reason: 'node tidak ditemukan' };
  return { ok: true, id: target, token: String(hit.token || '') };
}

// Ringkasan untuk laporan ops (tanpa token).
export function nodesForOps() {
  const now = Date.now();
  const out = [];
  for (const p of listProfiles()) {
    const owner = String(p.chatId || '');
    if (!owner) continue;
    out.push({
      chatId: owner,
      nodes: nodesOf(owner).map((n) => publicNode(n, now)),
    });
  }
  return out;
}

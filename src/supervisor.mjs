// src/supervisor.mjs - supervisor kredensial, rotasi akun & migrasi konteks.
//
// Semua account management dipegang AccountPool (terbukti 19/19 uji terima).
// Refresh token OAuth = single-use -> hasil refresh langsung ditulis balik ke
// file chain (tmp+rename, atomik). Token invalid_grant ditandai dead.
import fs from 'node:fs';
import path from 'node:path';
import { CFG } from './config.mjs';
import { state, saveStore, getSession, setSession } from './store.mjs';
import { log } from './log.mjs';
import { AccountPool } from './lib/account-pool.mjs';
import { MiniMaxCloud, ERR } from './lib/minimax-client.mjs';
import { SessionMigrator } from './lib/session-migrator.mjs';
import { getProfile, assignStickyAccount, releaseAccount, isAccountUsableBy } from './users.mjs';
import { saveProfile } from './user-store.mjs';

const CHAIN_FILE = path.join(CFG.dataDir, 'accounts.json');
const SEED_FILE = CFG.accountsSeedFile;

export const cloud = new MiniMaxCloud({
  base: CFG.mm.base,
  salt: CFG.mm.salt,
  timezone: CFG.timezone,
  log: (m) => log(String(m)),
});

// Seed chain: env ACCOUNTS_JSON dulu, lalu file seed di volume.
function seedChainFile() {
  if (fs.existsSync(CHAIN_FILE)) return;
  let raw = CFG.accountsJson || '';
  if (!raw) {
    try { raw = fs.readFileSync(SEED_FILE, 'utf8'); } catch { raw = ''; }
  }
  if (!raw) return;
  try {
    fs.writeFileSync(CHAIN_FILE, raw);
    log('chain akun di-seed (' + Math.round(raw.length / 1024) + ' KB)');
  } catch (e) {
    log('gagal seed chain: ' + String(e.message || e).slice(0, 120));
  }
}

export const pool = new AccountPool({
  accountsFile: CHAIN_FILE,
  stateFile: CHAIN_FILE,
  cloud,
  timezone: CFG.timezone,
  log: (m) => log(String(m)),
});
seedChainFile();
try {
  pool.load();
  // Restart container harus melanjutkan rotasi dari posisi tersimpan, bukan
  // kembali ke akun pertama (kalau tidak, akun yang sama terus dipakai).
  const savedIdx = Number(state.accounts.currentIndex);
  if (Number.isFinite(savedIdx) && savedIdx >= 0 && savedIdx < pool.size()) {
    pool.currentIndex = savedIdx;
    log('rotasi dilanjutkan dari index ' + savedIdx + ' (' + state.accounts.currentLabel + ')');
  }
} catch (e) {
  log('chain akun belum ada: ' + String(e.message || e).slice(0, 120));
}

export const migrator = new SessionMigrator({ cloud, pool, log: (m) => log(String(m)) });

// Fault injection untuk menguji jalur rotasi (hanya dinyalakan lewat /ops/lease).
// 'credit' -> post ke sesi gagal seolah-olah kredit habis (meniru error 50110).
const FAULTS = new Map();
export function armFault(chatId, kind) { FAULTS.set(String(chatId), String(kind || 'credit')); }
export function faultFor(chatId) { return FAULTS.get(String(chatId)) || ''; }
export function clearFault(chatId) { FAULTS.delete(String(chatId)); }

export function chainLabels() {
  return pool.labels();
}

export function currentAccount() {
  const idx = pool.currentIndex >= 0 ? pool.currentIndex : 0;
  return pool.accounts[idx] || null;
}

export async function tokenForLabel(label) {
  return pool.tokenFor(label);
}

export async function agentIdForLabel(label) {
  return pool.agentIdFor(label);
}

// Akun yang dipakai lease user ini: tandai kepemilikan bila belum ada.
export function adoptAccount(label, chatId) {
  const l = String(label || '');
  const key = String(chatId || '');
  const acc = pool.accounts.find((a) => a && String(a.label || a.email || '') === l);
  if (!acc) return { ok: false, reason: 'akun tidak ada di pool' };
  const owner = String(acc.owner || '');
  if (!owner) {
    acc.owner = key;
    pool.persist();
    // Profil user ikut menunjuk akun ini, jadi accountLabel dan owner sinkron.
    try { saveProfile(key, { accountLabel: l }); } catch { /* abaikan */ }
    return { ok: true, adopted: true };
  }
  if (owner === key) {
    // Akun memang milik user ini: sinkronkan juga profilnya.
    try { saveProfile(key, { accountLabel: l }); } catch { /* abaikan */ }
    return { ok: true, adopted: true, owner };
  }
  return { ok: false, adopted: false, owner, reason: 'akun dipakai user lain' };
}

export async function ensureAccount(chatId) {
  // Isolasi per user: kalau ada chatId, pakai/berikan akun KHUSUS user itu.
  // Akun global (current) tidak boleh dipakai bersama antar user.
  if (chatId) {
    const key = String(chatId);
    const prof = getProfile(key);
    if (prof && prof.accountLabel) {
      const owned = pool.accounts.find((a) => a && String(a.label || a.email || '') === String(prof.accountLabel));
      if (owned && !owned.dead) {
        try {
          const token = await pool.tokenFor(owned.label || owned.email);
          const agentId = await pool.agentIdFor(owned.label || owned.email);
          state.accounts.currentIndex = pool.accounts.indexOf(owned);
          state.accounts.currentLabel = owned.label || owned.email;
          saveStore();
          return { label: owned.label || owned.email, agentId, accessToken: token, account: owned };
        } catch (e) {
          owned.dead = true;
          owned.deadReason = 'invalid_grant';
          owned.owner = '';
          pool.persist();
          try { releaseAccount(key, prof.accountLabel); } catch { /* abaikan */ }
        }
      } else if (owned) {
        try { releaseAccount(key, prof.accountLabel); } catch { /* abaikan */ }
      }
    }
    // Cari akun khusus user ini. Kalau refresh token akun yang dapat sudah
    // habis (sekali-pakai), tandai mati lalu coba akun berikutnya.
    for (let attempt = 0; attempt < 6; attempt++) {
      let sticky = null;
      try {
        sticky = await assignStickyAccount(key, { pool });
      } catch (e) {
        log('gagal assign akun sticky: ' + String((e && e.message) || e).slice(0, 120));
        break;
      }
      try {
        const token = await pool.tokenFor(sticky.label);
        const owned = pool.accounts.find((x) => x && String(x.label || x.email || '') === String(sticky.label));
        if (owned) owned.owner = key;
        pool.persist();
        state.accounts.currentIndex = pool.accounts.indexOf(owned);
        state.accounts.currentLabel = sticky.label;
        saveStore();
        return { label: sticky.label, agentId: sticky.agentId, accessToken: token, account: owned };
      } catch (e) {
        const owned = pool.accounts.find((x) => x && String(x.label || x.email || '') === String(sticky.label));
        if (owned) {
          owned.dead = true;
          owned.deadReason = 'invalid_grant';
          owned.owner = '';
        }
        pool.persist();
        try { releaseAccount(key, sticky.label); } catch { /* abaikan */ }
        log('akun ' + sticky.label + ' refresh gagal -> tandai mati, coba akun lain');
      }
    }
  }
  // Self-healing: token bisa ditolak虽然 belum kedaluwarsa (mis. sudah dipakai
  // runtime lain). Coba paksa refresh; kalau invalid_grant -> tandai dead & rotasi.
  for (let attempt = 0; attempt < 25; attempt++) {
    const acc = currentAccount();
    if (!acc) throw new Error('chain akun kosong');
    const label = acc.label || acc.email;
    if (acc.dead) {
      try { await rotateRobust(); } catch (e) { break; }
      continue;
    }
    let token = null;
    let agentId = null;
    try {
      token = await pool.tokenFor(label);
      agentId = await pool.agentIdFor(label);
    } catch (e) {
      log('akun ' + label + ' token ditolak -> paksa refresh');
      try {
        const r = await pool.refresh(label);
        token = r.accessToken;
        agentId = await pool.agentIdFor(label);
      } catch (e2) {
        acc.dead = true;
        acc.deadReason = 'invalid_grant';
        pool.persist();
        log('akun ' + label + ' mati -> rotasi');
        try { await rotateRobust(); } catch (e3) { break; }
        continue;
      }
    }
    if (pool.currentIndex < 0) pool.currentIndex = pool.accounts.indexOf(acc);
    state.accounts.currentIndex = pool.currentIndex >= 0 ? pool.currentIndex : 0;
    state.accounts.currentLabel = label;
    saveStore();
    return { label, agentId, accessToken: token, account: acc };
  }
  throw new Error('tidak ada akun yang bisa dipakai');
}

export async function rotateRobust(targetIndex, opts = {}) {
  const n = pool.size();
  if (!n) throw new Error('chain akun kosong');
  // Isolasi per user: akun milik user lain TIDAK boleh dipakai.
  const ownerChatId = opts && opts.ownerChatId ? String(opts.ownerChatId) : '';
  const start = (typeof targetIndex === 'number' && targetIndex >= 0)
    ? targetIndex % n
    : (pool.currentIndex + 1 + n) % n;
  let scanned = 0;
  let gagalRefresh = 0;
  // Kandidat diurutkan: access token yang masih valid dulu (tanpa refresh,
  // jadi refresh token single-use tidak terbuang). Baru akun yang perlu refresh.
  const soon = Date.now() + 5 * 60 * 1000;
  const order = [];
  for (let i = 0; i < n; i++) {
    const idx = (start + i) % n;
    const acc = pool.accounts[idx];
    if (!acc || acc.dead) continue;
    if (!isAccountUsableBy(acc, ownerChatId)) continue;
    const fresh = acc.accessToken && Number(acc.expiresAtMs || 0) > soon;
    order.push({ idx: idx, acc: acc, fresh: fresh });
  }
  order.sort((a, b) => (b.fresh ? 1 : 0) - (a.fresh ? 1 : 0));
  for (const cand of order) {
    const idx = cand.idx;
    const acc = cand.acc;
    const label = acc.label || acc.email;
    scanned++;
    if (scanned % 25 === 0) log('memindai kredit akun: ' + scanned + ' (' + label + ')');
    // Batas pindai: jangan sampai giliran bot menggantung lama.
    if (scanned > 200) {
      log('pindai rotasi dihentikan setelah ' + scanned + ' akun');
      break;
    }
    try {
      const c = await pool.credit(label);
      if (c.remaining > 0) {
        pool.currentIndex = idx;
        state.accounts.currentIndex = idx;
        state.accounts.currentLabel = label;
        state.accounts.rotatedAt = Date.now();
        // Akun ini jadi milik user yang sedang dilayani.
        if (ownerChatId) acc.owner = ownerChatId;
        pool.persist();
        saveStore();
        log('rotasi akun -> ' + label + ' (kredit ' + Math.round(c.remaining) + ')');
        return { label, agentId: await pool.agentIdFor(label) };
      }
    } catch (e) {
      if (e && (e.kind === ERR.AUTH || /invalid_grant/.test(String(e.message || e)))) {
        acc.dead = true;
        acc.deadReason = 'invalid_grant';
        pool.persist();
        // REM DARURAT: refresh token single-use yang sudah habis = akun mati
        // permanen. Kalau pindai terus, satu giliran bisa membunuh ratusan akun.
        gagalRefresh++;
        if (gagalRefresh >= 3) {
          log('pindai rotasi dihentikan: ' + gagalRefresh + ' refresh invalid_grant berturut (pool hampir habis)');
          break;
        }
      }
    }
  }
  throw new Error('tidak ada akun dengan kredit');
}

export async function handleCreditExhausted(chatId) {
  // Kalau ada chatId, pakai akun user itu (bukan akun global).
  let acc = currentAccount();
  if (chatId) {
    try {
      const p = getProfile(String(chatId));
      if (p && p.accountLabel) {
        const own = pool.accounts.find((a) => a && String(a.label || a.email || '') === String(p.accountLabel));
        if (own) acc = own;
      }
    } catch { /* abaikan */ }
  }
  if (acc) {
    try {
      const claim = await pool.claimCheckin(acc.label || acc.email);
      log('check-in harian: ' + claim.action + (claim.points ? ' (+' + claim.points + ')' : ''));
      if (claim.action === 'claimed') return { action: 'claimed', points: claim.points };
    } catch (e) {
      log('cek check-in gagal: ' + String(e.message || e).slice(0, 140));
    }
  }
  try {
    const r = await rotateRobust(undefined, { ownerChatId: chatId || '' });
    return { action: 'rotated', label: r.label };
  } catch (e) {
    return { action: 'rotate-failed', error: String(e.message || e).slice(0, 200) };
  }
}

export async function creditSummary() {
  const acc = currentAccount();
  if (!acc) return { remaining: 0, granted: 0, entries: 0 };
  return pool.credit(acc.label || acc.email);
}

export async function signinStatus() {
  const acc = currentAccount();
  if (!acc) return { claimedToday: false, today: null };
  return cloud.signinStatus(await pool.tokenFor(acc.label || acc.email));
}

export async function claimCheckin() {
  const acc = currentAccount();
  if (!acc) throw new Error('tidak ada akun aktif');
  return pool.claimCheckin(acc.label || acc.email);
}

export async function rotate(targetIndex) {
  return rotateRobust(targetIndex);
}

export function leaseForChat(chatId) {
  return getSession(chatId);
}

export function setChatLease(chatId, info) {
  const prev = getSession(chatId) || {};
  const next = Object.assign({}, info);
  // Sesi baru = pemilik baru. Owner lama tidak berlaku lagi, jadi jangan
  // dibawa (bisa membuat ekspor histori memakai token akun yang salah).
  if (next.sessionId && prev.sessionId && next.sessionId !== prev.sessionId && !('owner' in next)) {
    next.owner = '';
  }
  setSession(chatId, next);
}

export function clearChatLease(chatId) {
  setSession(chatId, { label: '', sessionId: '' });
}

// Migrasi konteks: export histori (token akun PEMILIK) -> sesi baru di akun
// tujuan -> inject brief + pesan lanjutan. Bukti: penanda dari akun A masuk ke
// sesi akun B, dan A lalu ditolak di sesi baru.
export async function migrateChatContext(chatId, oldLabel, newLabel, userText, contextBundle) {
  const lease = getSession(chatId) || {};
  // Ekspor histori WAJIB pakai token akun PEMILIK sesi. Kalau label lease
  // menyimpang dari owner (mis. lease dipaksa pindah akun), owner yang benar.
  const owner = lease.owner || oldLabel;
  // Migrator mencoba ekspor lewat owner lalu akun cadangan; kalau tidak ada
  // yang bisa (akun owner mati), dia tetap lanjut tanpa brief (contextLost).
  const r = await migrator.migrateViaHistory({
    sessionId: lease.sessionId,
    oldLabel: owner,
    fallbackLabel: owner !== oldLabel ? oldLabel : '',
    newLabel,
    userText,
    contextBundle,
  });
  setChatLease(chatId, {
    label: newLabel, sessionId: r.newSessionId, agentId: '', owner: newLabel,
    migrated: true, contextLost: !!r.contextLost,
  });
  return r;
}

export function importChainFromEnv() {
  if (!CFG.accountsJson) return 0;
  try {
    const j = JSON.parse(CFG.accountsJson);
    const list = Array.isArray(j) ? j : j.accounts || [];
    fs.writeFileSync(CHAIN_FILE, JSON.stringify({ accounts: list }, null, 2));
    pool.load();
    state.accounts.currentIndex = -1;
    saveStore();
    return list.length;
  } catch (e) {
    log('gagal import chain dari env: ' + String(e.message || e).slice(0, 140));
    return 0;
  }
}

export function mergeChainFromBody(list) {
  if (!Array.isArray(list) || !list.length) return 0;
  const chain = pool.accounts.slice();
  const byLabel = new Map();
  for (const a of chain) byLabel.set(a.label || a.email, a);
  for (const a of list) {
    if (!a || !(a.refreshToken || a.accessToken)) continue;
    const key = a.label || a.email;
    if (!key) continue;
    byLabel.set(key, Object.assign({}, byLabel.get(key) || {}, a));
  }
  const merged = Array.from(byLabel.values());
  fs.writeFileSync(CHAIN_FILE, JSON.stringify({ accounts: merged }, null, 2));
  pool.load();
  state.accounts.currentIndex = -1;
  saveStore();
  return merged.length;
}

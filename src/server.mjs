import http from 'node:http';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import crypto from 'node:crypto';
import { CFG } from './config.mjs';
import { state, saveStore, getSession, setSession } from './store.mjs';
import { log, recentLogs } from './log.mjs';
import {
  pool, ensureAccount, handleCreditExhausted, chainLabels, currentAccount,
  rotate, rotateRobust, creditSummary, signinStatus, claimCheckin, importChainFromEnv, mergeChainFromBody,
  leaseForChat, setChatLease, clearChatLease, migrateChatContext, tokenForLabel, agentIdForLabel,
  armFault, clearFault, faultFor, adoptAccount,
} from './supervisor.mjs';
import { runExec } from './mcode.mjs';
import {
  sendMessage, editMessageText, sendChatAction, getMe, setWebhook, getWebhookInfo,
  sendPhoto, sendDocument, answerCallbackQuery, setMyCommands, deleteMessage,
  sendVideo, sendMediaGroup,
  getFile as telegramGetFile, downloadFile as telegramDownloadFile,
} from './telegram.mjs';
import { api as cloudApi, createSession as cloudCreateSession, postMessage as cloudPost, listMessages as cloudListMessages, ERR, cloud as cloudClient } from './minimax.mjs';
import { buildContextBundle } from './context.mjs';
import { buildContextBrief } from './session-context.mjs';
import { formatAnswer, chunkText } from './format.mjs';
import {
  MAIN_MENU, APPLY_CONFIRM, MODE_MENU, BROWSER_MENU, toInlineKeyboard,
  CB_SCAN, CB_FEED, CB_CV, CB_APPLY, CB_STATUS, CB_BROWSER, CB_MODE_CONFIRM, CB_MODE_AUTO,
  CB_APPLY_YES, CB_APPLY_NO, CB_REMOTE, CB_TAKEOVER, CB_RESUME, CB_BACK, CB_RELOAD, CB_BROWSER_START,
} from './keyboard.mjs';
import { listDrive, pickNewNodes, sendableFiles, imageBytes, downloadFile, seenKey } from './cloud-files.mjs';
import { FrameRelay } from './cloud-browser.mjs';
import { FrameCache } from './frame-cache.mjs';
import { renderLiveView, renderRemoteHelp } from './live-view.mjs';
import {
  getProfile, setMode, patchProfile, assignStickyAccount,
  canApply, markApplied, userContextBlock, exportForOps,
} from './users.mjs';
import { listProfiles, loadProfile } from './user-store.mjs';
import { buildSearchPlan } from './linkedin/search.mjs';
import { buildApplyPlan, buildApplyMessage, shouldStop } from './linkedin/apply.mjs';
import * as orch from './orchestrator.mjs';
import { getFeed, searchFeed, feedStatus, reorderFeed, regenerateFeed, SCAN_PROMPT } from './feed.mjs';
import { listSaved, saveItem } from './saved.mjs';
import { listIdeas } from './ideas.mjs';
import { listTasks, addTask, removeTask, toggleTask, runDueTasks, describeTask } from './tasks.mjs';
import { listOutbox } from './mailer.mjs';
import { listSessions, sessionSummary, resetSession, clearResetRequest } from './sessions.mjs';
import { readMemory, appendMemory, clearMemory, memoryBlock } from './memory.mjs';
import { registerNode, listNodes, renameNode, unpairNode } from './nodes.mjs';
import { voiceInstruction } from './voice.mjs';
import { uploadAttachment, attachmentBody } from './cloud-upload.mjs';
import { LiveChat, liveKeyboard, encodeVideo } from './browser-live.mjs';

const CONTEXT = buildContextBundle();
const busy = new Map();
const lastError = { message: '', at: 0 };

// --- Permukaan baru: tombol, berkas, live view browser ----------------------
const frameCache = new FrameCache({ dir: path.join(CFG.dataDir, 'frames') });
const frameRelay = new FrameRelay({ cloud: cloudClient, cache: frameCache });

// Live browser DI DALAM chat Telegram: frame dikirim sebagai foto + tombol kontrol.
const liveChat = new LiveChat({
  sendPhoto: (chatId, buf, caption, extra) => sendPhoto(chatId, buf, caption, extra),
  sendMessage: (chatId, text) => sendMessage(chatId, text),
  deleteMessage: (chatId, messageId) => deleteMessage(chatId, messageId),
});

// Frame baru dari drive -> langsung masuk chat sebagai foto.
frameRelay.onFrame = async (chatId, frame, meta) => {
  try {
    const r = await liveChat.onFrame(chatId, frame, meta);
    if (r && r.ok) {
      log('frame live dikirim ke chat ' + chatId);
      // Simpan frame untuk rekaman sesi (diputar ulang sebagai video).
      try {
        const buf = fs.readFileSync(frame.path);
        await liveChat.recordFrame(chatId, buf);
      } catch (e) { /* abaikan */ }
    }
  } catch (e) {
    log('gagal kirim frame live: ' + String((e && e.message) || e).slice(0, 120));
  }
};

// Token live view per user: tautannya hanya dikirim ke chat user itu.
function viewTokenFor(chatId) {
  const p = getProfile(chatId);
  if (p && p.viewToken) return p.viewToken;
  const t = crypto.randomBytes(16).toString('hex');
  try { patchProfile(chatId, { viewToken: t }); } catch { /* abaikan */ }
  return t;
}

function chatByToken(token) {
  if (!token) return null;
  let list = [];
  try { list = listProfiles() || []; } catch { list = []; }
  for (const p of list) {
    const chatId = String((p && p.chatId) || '');
    if (!chatId) continue;
    try {
      // listProfiles hanya mengembalikan ringkasan, jadi profilnya dibaca penuh.
      const full = loadProfile(chatId);
      if (full && full.viewToken && full.viewToken === token) return chatId;
    } catch { /* abaikan */ }
  }
  return null;
}

// Terbitkan rekaman browsing: video kalau ffmpeg ada, album foto kalau tidak.
async function publishRecording(chatId) {
  const key = String(chatId);
  const files = liveChat.recordingFiles(key);
  if (files.length < 2) return { ok: false, reason: 'frame belum cukup' };
  const dir = liveChat.recordingDir(key);
  const out = path.join(dir, 'rekaman.mp4');
  const encoded = await encodeVideo(dir, files, out);
  if (encoded) {
    try {
      await sendVideo(key, fs.readFileSync(out), 'rekaman-browsing.mp4',
        'Rekaman browsing - ' + files.length + ' frame. Putar untuk melihat alur browsing.');
      await liveChat.clearRecording(key);
      return { ok: true, kind: 'video', frames: files.length };
    } catch (e) {
      log('gagal kirim rekaman video: ' + String((e && e.message) || e).slice(0, 120));
    }
  }
  try {
    const last = files.slice(-10);
    const items = [];
    for (const f of last) {
      items.push({
        buffer: fs.readFileSync(path.join(dir, f)),
        filename: f,
        caption: items.length === 0 ? 'Rekaman browsing (' + files.length + ' frame, 10 terakhir)' : undefined,
      });
    }
    await sendMediaGroup(key, items);
    return { ok: true, kind: 'album', frames: last.length };
  } catch (e) {
    log('gagal kirim album rekaman: ' + String((e && e.message) || e).slice(0, 120));
    return { ok: false };
  }
}

// Nyalakan live browser DI DALAM chat: relay frame + tombol kontrol.
async function startLiveBrowser(chatId, text) {
  const key = String(chatId);
  try {
    const lease = leaseForChat(key);
    const label = (lease && lease.label) || (currentAccount() || {}).label;
    if (label) await frameRelay.start(key, await tokenForLabel(label));
  } catch (e) {
    log('relay live gagal dinyalakan: ' + String((e && e.message) || e).slice(0, 120));
  }
  await sendMessage(chatId, text || 'Browser live aktif di chat ini.', {
    reply_markup: { inline_keyboard: liveKeyboard(false) },
  });
}

// Giliran panjang (>5 menit) bisa stream-nya diputus gateway. Solusinya:
// kirim pesan, lalu POLLING hasil dari riwayat sesi - bukan bergantung pada SSE.
async function waitTurnResult(sid, token, opts = {}) {
  const deadline = Date.now() + Number(opts.timeoutMs || 9 * 60 * 1000);
  const since = Number(opts.since || 0);
  const needle = String(opts.needle || '').trim().slice(0, 60);
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 8000));
    try {
      const raw = await cloudListMessages(sid, { limit: 8 }, token);
      const msgs = (raw && raw.messages) || raw || [];
      const list = Array.isArray(msgs) ? msgs : [];
      const lastUser = list.filter((m) => m && m.role === 'user').pop();
      const lastBot = list.filter((m) => m && m.role === 'assistant' && String(m.msg_content || '').trim()).pop();
      if (lastBot && Number(lastBot.timestamp || 0) > since) {
        return { text: String(lastBot.msg_content || '').trim(), delivered: true };
      }
      // Pesan kita belum masuk -> boleh kirim ulang.
      if (needle && lastUser && !String(lastUser.msg_content || '').includes(needle)) {
        return { delivered: false, timeout: false, text: '' };
      }
    } catch (e) {
      // Jaringan berantakan sementara; lanjut polling.
    }
  }
  return { delivered: false, timeout: true, text: '' };
}

// Error jaringan (egress putus) - harus diperlakukan lembut: giliran
// jangan hilang begitu saja.
function isNetworkError(e) {
  const s = String((e && (e.message || e.cause && e.cause.message)) || e || '');
  return /fetch failed|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up|network request failed|terminated/i.test(s);
}

function liveUrlFor(chatId) {
  const base = CFG.publicUrl ? CFG.publicUrl : '';
  return base + '/browser/view?token=' + encodeURIComponent(viewTokenFor(chatId));
}

// Kirim berkas baru dari drive ke user (foto/dokumen).
async function deliverFiles(chatId, token, seen) {
  let nodes = [];
  try {
    nodes = await listDrive({ token, keepOld: true });
  } catch (e) {
    log('gagal baca drive: ' + String((e && e.message) || e).slice(0, 120));
    return 0;
  }
  const fresh = pickNewNodes(nodes, seen || []);
  const files = sendableFiles(fresh);
  let sent = 0;
  for (const node of files) {
    if (sent >= orch.TURN.maxFiles) break;
    try {
      if (/^image\//.test(node.mime)) {
        const buf = await imageBytes(node, token);
        await sendPhoto(chatId, buf, node.name);
      } else {
        const buf = await downloadFile(node.cdnUrl, token);
        await sendDocument(chatId, buf, node.name, '');
      }
      sent += 1;
    } catch (e) {
      log('gagal kirim berkas ' + node.name + ': ' + String((e && e.message) || e).slice(0, 120));
    }
  }
  if (sent) {
    const next = (seen || []).slice();
    for (const node of fresh) next.push(seenKey(node));
    try { patchProfile(chatId, { seenDriveNodes: next.slice(-80) }); } catch { /* abaikan */ }
  }
  return sent;
}

// Instruksi live view user -> diteruskan ke sesi cloud yang sama.
async function relayInstruction(chatId, action) {
  const lease = leaseForChat(chatId);
  if (!lease || !lease.sessionId) return { ok: false, error: 'belum ada sesi browser' };
  const built = frameRelay.sendInstruction(chatId, action);
  if (!built || !built.ok) return { ok: false, error: 'aksi tidak dikenal' };
  try {
    const token = await tokenForLabel(lease.label);
    const agentId = await agentIdForLabel(lease.label);
    const out = await cloudPost(lease.sessionId, built.message, { token, sender: { agent_name: agentId } });
    return { ok: true, reply: (out && out.text) || '' };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e).slice(0, 160) };
  }
}

function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

// Tandai akun mati permanen (refresh token single-use sudah habis).
function markDeadAccount(label) {
  try {
    const acc = pool.accounts.find((a) => a && String(a.label || a.email || '') === String(label));
    if (!acc) return;
    acc.dead = true;
    acc.deadReason = 'invalid_grant';
    acc.owner = '';
    pool.persist();
  } catch (e) { /* abaikan */ }
}

function opsOk(req) {
  return !CFG.opsToken || req.headers['x-ops-token'] === CFG.opsToken;
}

function workspaceFor(chatId) {
  return path.join(CFG.workspaceDir, 'users', String(chatId));
}

async function keepTyping(chatId) {
  const timer = setInterval(() => {
    sendChatAction(chatId, 'typing').catch(() => {});
  }, 5000);
  timer.unref && timer.unref();
  return () => clearInterval(timer);
}

async function handleRuntimeLocal(msg) {
  const chatId = msg.chat && msg.chat.id;
  const text = String((msg && msg.text) || '').trim();
  if (!chatId || !text) return;
  const key = String(chatId);
  if (busy.get(key)) {
    await sendMessage(chatId, '⏳ Masih memproses pesan sebelumnya, sebentar ya.');
    return;
  }
  busy.set(key, true);
  const stopTyping = await keepTyping(chatId);
  let placeholderId = null;
  let progress = '';
  let lastEdit = 0;
  const onEvent = (ev) => {
    if (!ev || ev.type !== 'item.updated') return;
    if (!ev.item || ev.item.type !== 'agent_message') return;
    if (typeof ev.item.contentDelta !== 'string') return;
    progress += ev.item.contentDelta;
    const now = Date.now();
    if (now - lastEdit < 1500) return;
    lastEdit = now;
    if (placeholderId) editMessageText(chatId, placeholderId, progress).catch(() => {});
  };
  try {
    await ensureAccount();
    const cwd = workspaceFor(chatId);
    const prev = getSession(key);
    const sent = await sendMessage(chatId, '⏳ Sedang bekerja...');
    placeholderId = sent[0] || null;
    log('turn mulai untuk chat ' + key + ' (placeholder=' + placeholderId + ')');
    let result = null;
    let sessionId = prev ? prev.sessionId : null;
    let prompt = text;
    for (let attempt = 1; attempt <= CFG.maxAttempts; attempt++) {
      result = await runExec({
        cwd,
        sessionId: sessionId,
        prompt: prompt,
        onEvent,
      });
      if (!result.creditError && !result.authError) break;
      if (result.creditError) {
        log('turn gagal karena kredit (percobaan ' + attempt + ')');
        const act = await handleCreditExhausted(key);
        log('supervisor: ' + act.action + (act.label ? ' -> ' + act.label : ''));
        if (act.action === 'rotated' || act.action === 'rotate-failed') {
          const brief = buildContextBrief(sessionId);
          if (brief) { sessionId = null; prompt = brief + text; log('akun ganti -> sesi baru, konteks dipindah (' + brief.length + ' karakter)'); }
        }
        progress = '';
        continue;
      }
      if (result.authError) {
        log('token ditolak -> rotasi ke akun lain');
        let rotated = false;
        try {
          const r = await rotateRobust();
          log('rotasi setelah auth error -> ' + r.label);
          rotated = true;
        } catch (e) {
          log('rotasi gagal: ' + String((e && e.message) || e).slice(0, 140));
          await ensureAccount();
        }
        if (rotated) {
          // Sesi MCode terikat akun pembuatnya -> setelah rotasi harus pakai sesi baru.
          const brief = buildContextBrief(sessionId);
          if (brief) { sessionId = null; prompt = brief + text; log('akun ganti -> sesi baru, konteks dipindah (' + brief.length + ' karakter)'); }
        }
        progress = '';
        continue;
      }
    }
    if (!result) throw new Error('tidak ada hasil turn');
    if (result.sessionId) setSession(key, { sessionId: result.sessionId, cwd });
    if (!result.text) {
      lastError.message = 'turn tanpa teks: ' + String(result.stderr || result.status || '').slice(0, 300);
      lastError.at = Date.now();
      await sendMessage(chatId, '⚠️ Saya belum berhasil menyelesaikan itu. Coba ulangi sebentar lagi ya.');
      return;
    }
    const done = placeholderId ? await editMessageText(chatId, placeholderId, result.text) : false;
    if (!done) await sendMessage(chatId, result.text);
    log('chat ' + key + ' selesai (' + Math.round(result.durationMs / 1000) + ' dtk, ' + result.text.length + ' karakter)');
  } catch (e) {
    lastError.message = String((e && e.message) || e).slice(0, 400);
    lastError.at = Date.now();
    log('ERROR chat ' + key + ': ' + lastError.message);
    try {
      await sendMessage(chatId, '⚠️ Gagal memproses: ' + lastError.message.slice(0, 200));
    } catch { /* abaikan */ }
  } finally {
    stopTyping();
    busy.delete(key);
  }
}

// Kirim satu giliran ke agen cloud, kembalikan balasan + konteks.
async function cloudTurn(chatId, text) {
  const key = String(chatId);
  // 1) lease: chat -> {label akun, sessionId}. Sesi milik akun pembuatnya.
  const lease = leaseForChat(key);
  let label = lease && lease.label;
  let sid = lease && lease.sessionId;
  let first = false;
  let token = null;
  // Kalau lease memakai akun milik user lain -> jangan dipakai, pindah ke akun sendiri.
  if (label && sid) {
    try {
      const own = adoptAccount(label, key);
      if (own && own.adopted === false) {
        log('sesi memakai akun user lain (' + (own.owner || '?') + ') -> pindah ke akun sendiri');
        label = '';
        sid = '';
      }
    } catch (e) {
      log('gagal cek kepemilikan akun: ' + String((e && e.message) || e).slice(0, 120));
    }
  }
  if (!label || !sid) {
    // Akun per user: ensureAccount(chatId) memakai/berikan akun sticky milik
    // user itu saja, jadi memori, drive, dan sesi tiap user tidak bercampur.
    let acc = null;
    try {
      const own = await ensureAccount(key);
      acc = { label: own.label, agentId: own.agentId, accessToken: own.accessToken };
    } catch (e) {
      log('gagal ambil akun user: ' + String((e && e.message) || e).slice(0, 120));
    }
    if (!acc) {
      // Akun global dipakai user lain - TIDAK boleh dipinjam. Ambil akun
      // khusus user ini; kalau tidak ada, gagalkan (jangan campur data).
      try {
        const fresh = await assignStickyAccount(key, { pool });
        acc = {
          label: fresh.label,
          agentId: fresh.agentId,
          accessToken: await tokenForLabel(fresh.label),
        };
      } catch (e2) {
        log('tidak ada akun khusus untuk user ' + key + ': '
          + String((e2 && e2.message) || e2).slice(0, 140));
        throw new Error('belum ada akun khusus untuk pengguna ini, coba lagi sebentar');
      }
    }
    label = acc.label;
    token = acc.accessToken;
    sid = await cloudCreateSession(acc.agentId, 'gibran-bot-' + key, acc.accessToken);
    first = true;
    setChatLease(key, { label, sessionId: sid, agentId: acc.agentId, owner: label, mode: 'cloud' });
  }
  let content = first
    ? CONTEXT + '\n\n' + userContextBlock(key) + '\n\n' + memoryBlock(key) + '\n\n---\n\n# PESAN PENGGUNA PERTAMA (Telegram)\n\n' + text
    : text;
  let reply = '';
  let path = 'direct';
  try {
    // Fault injection (hanya aktif lewat /ops/lease) untuk menguji rotasi kredit.
    const injected = faultFor(key);
    if (injected) {
      const fe = new Error('fault injection: ' + injected);
      fe.kind = injected === 'credit' ? ERR.CREDIT : ERR.OWNERSHIP;
      throw fe;
    }
    // Akun lease bisa saja sudah mati (refresh token habis). Dalam hal itu
    // giliran PINDAH ke akun milik user ini, bukan gagal dan bukan pinjam
    // akun user lain.
    let tok = token;
    try {
      tok = token || await tokenForLabel(label);
    } catch (e) {
      const msg = String((e && e.message) || e);
      if (!/invalid_grant|401|Unauthorized|token expired/i.test(msg)) throw e;
      log('akun ' + label + ' tidak bisa dipakai -> ganti akun milik user ' + key);
      markDeadAccount(label);
      try { clearChatLease(key); } catch { /* abaikan */ }
      const accBaru = await ensureAccount(key);
      // Akun tanpa agent cloud tidak bisa bikin sesi (404). Tandai mati
      // dan minta akun berikutnya milik user yang sama.
      if (!accBaru.agentId) {
        markDeadAccount(accBaru.label);
        throw new Error('akun ' + accBaru.label + ' tidak punya agent cloud');
      }
      label = accBaru.label;
      tok = accBaru.accessToken;
      sid = await cloudCreateSession(accBaru.agentId, 'gibran-bot-' + key, accBaru.accessToken);
      first = true;
      content = CONTEXT + '\n\n' + userContextBlock(key) + '\n\n' + memoryBlock(key)
        + '\n\n---\n\n# PESAN PENGGUNA PERTAMA (Telegram)\n\n' + text;
      setChatLease(key, { label, sessionId: sid, agentId: accBaru.agentId, owner: label, mode: 'cloud' });
    }
    const out = await cloudPost(sid, content, { token: tok, sender: { agent_name: await agentIdForLabel(label) } });
    reply = (out && out.text) || '';
  } catch (e) {
    const kind = e && e.kind;
    if (!kind && isNetworkError(e)) {
      // Koneksi ke cloud putus: coba sekali lagi, lalu menyerah dengan
      // pesan ramah (jangan hilang begitu saja).
      log('koneksi cloud terputus: ' + String((e && e.message) || e).slice(0, 120));
      const tok2 = token || await tokenForLabel(label);
      const needle = String(content || '').slice(-60);
      // Kalau pesannya sudah sampai di cloud, tunggu balasannya (poll).
      const got = await waitTurnResult(sid, tok2, { needle, since: Date.now() - 2000, timeoutMs: 9 * 60 * 1000 });
      if (got && got.delivered && got.text) {
        reply = got.text;
        path = 'polled';
      } else if (got && got.delivered) {
        reply = 'Server cloud sudah menerima, tapi balasannya belum keluar. Cek lagi sebentar ya.';
        path = 'timeout';
      } else if (got && !got.timeout) {
        // Pesan belum sampai -> kirim ulang sekali.
        const out2 = await cloudPost(sid, content, { token: tok2, sender: { agent_name: await agentIdForLabel(label) } });
        reply = (out2 && out2.text) || '';
        path = 'retry';
      } else {
        reply = 'Server cloud masih bekerja. Cek lagi sebentar ya.';
        path = 'timeout';
      }
      return { reply, path, label, sid, token: tok2 };
    }
    // Sesi lama bisa ditolak API dengan pesan misleading ("content or
    // attachments is required") walau isinya ada. Kode 1406010011 = invalid_params.
    const invalidParams = kind === ERR.HTTP
      && /1406010011|content or attachments is required/i.test(String((e && e.message) || ''));
    if (kind !== ERR.OWNERSHIP && kind !== ERR.CREDIT && kind !== ERR.AUTH
      && kind !== ERR.SESSION_BUSY && !invalidParams) throw e;
    log('turn gagal (' + (invalidParams ? 'invalid_params' : kind) + ') -> check-in / rotasi / migrasi konteks');
    let rotatedLabel = '';
    let migrated = false;
    // Sesi macet (turn lama masih jalan / sesi dari deploy sebelumnya) atau
    // sesi ditolak API: buat sesi BARU di akun yang sama dan pindahkan
    // konteks. Akun tidak perlu diganti, jadi tidak ada rotasi kredit.
    if (kind === ERR.SESSION_BUSY || invalidParams) {
      try {
        const r = await migrateChatContext(key, label, label, content, CONTEXT);
        reply = (r && r.reply) || '';
        path = 'resumed';
        // Rotasi akun hanya dihindari kalau pemulihan sesi memang berhasil.
        // Kalau tidak, akun/sesi lama memang bermasalah -> putar akun.
        migrated = !!reply;
        log('sesi tidak bisa dipakai -> sesi baru ' + r.newSessionId + ' di ' + label
          + ' (' + r.exportedCount + ' pesan, brief ' + r.briefChars + ' char)');
        try { await cloudApi('/minimax-cloud/api/v1/session/' + encodeURIComponent(sid) + '/archive', { method: 'POST', token: await tokenForLabel(label) }); } catch { /* abaikan */ }
      } catch (e2) {
        log('pemulihan sesi gagal: ' + String((e2 && e2.message) || e2).slice(0, 160));
        // Ekspor histori butuh token akun pemilik lama; kalau akun itu sudah
        // mati, sesi BARU langsung dibuat di akun aktif (konteks di-load ulang).
        // Tanpa ini lease tetap menunjuk sesi rusak dan tiap giliran gagal.
        try {
          const tok = await tokenForLabel(label);
          const agentId = await agentIdForLabel(label);
          const sidBaru = await cloudCreateSession(agentId, 'gibran-bot-' + key, tok);
          const isiBaru = CONTEXT + '\n\n' + userContextBlock(key) + '\n\n' + memoryBlock(key)
            + '\n\n---\n\n' + text;
          const outBaru = await cloudPost(sidBaru, isiBaru, { token: tok, sender: { agent_name: agentId } });
          reply = (outBaru && outBaru.text) || '';
          path = 'restarted';
          migrated = !!reply;
          setChatLease(key, { label, sessionId: sidBaru, agentId, owner: label, mode: 'cloud' });
          log('sesi dibuat ulang tanpa histori: ' + sidBaru + ' di ' + label);
        } catch (e3) {
          log('gagal membuat sesi baru: ' + String((e3 && e3.message) || e3).slice(0, 160));
        }
      }
    }
    // a) kredit habis -> klaim check-in harian lalu ulangi di akun yang sama
    if (kind === ERR.CREDIT) {
      const act = await handleCreditExhausted();
      log('supervisor: ' + act.action + (act.label ? ' -> ' + act.label : ''));
      if (act.action === 'rotated') rotatedLabel = act.label;
      if (act.action === 'claimed') {
        try {
          const tok = token || await tokenForLabel(label);
          const out = await cloudPost(sid, content, { token: tok, sender: { agent_name: await agentIdForLabel(label) } });
          reply = (out && out.text) || '';
        } catch { /* tetap lanjut ke rotasi */ }
      }
    }
    // b) masih gagal -> rotasi akun + pindahkan konteks (export -> sesi baru -> inject)
    // Kalau sesi baru sudah dipakai (migrated), jangan rotasi akun lagi -
    // memutar akun hanya untuk pesan yang sudah sampai ke sesi lain.
    if (!reply && !migrated) {
      // Kalau rotasi sudah dilakukan di atas (kredit habis), pakai akun itu
      // sebagai target migrasi - jangan rotasi lagi, satu akun jadi terbuang.
      const next = rotatedLabel
        ? { label: rotatedLabel }
        : await rotateRobust(undefined, { ownerChatId: key });
      const r = await migrateChatContext(key, label, next.label, content, CONTEXT);
      reply = (r && r.reply) || '';
      path = 'migrated';
      log('konteks dipindah ' + label + ' -> ' + next.label + ' (' + r.exportedCount + ' pesan, brief ' + r.briefChars + ' char)');
    }
  }
  return { reply, path, label, sid, token: token || await tokenForLabel(label) };
}

// Format jawaban, kirim ke Telegram, lalu berkas dan frame browser.
async function deliverTurn(chatId, text) {
  const key = String(chatId);
  // Relay frame harus hidup SEBELUM giliran, supaya user melihat browser
  // cloud bergerak saat agen bekerja (bukan baru setelah giliran selesai).
  if (orch.needsBrowser(text)) {
    try {
      const lease = leaseForChat(key);
      const label = (lease && lease.label) || (currentAccount() || {}).label;
      if (label) await frameRelay.start(key, await tokenForLabel(label));
    } catch (e) {
      log('gagal nyalakan relay frame: ' + String((e && e.message) || e).slice(0, 120));
    }
  }
  const r = await cloudTurn(chatId, text);
  const formatted = formatAnswer(redactSecrets(r.reply));
  const body = (formatted.text || '').trim() || 'Maaf, jawaban kosong. Coba ulangi ya.';
  setChatLease(key, {
    lastReply: body.slice(0, 900),
    lastReplyAt: Date.now(),
    lastPath: r.path,
    lastAction: 'text',
  });
  const chunks = chunkText(body, CFG.telegram.maxChars);
  const list = Array.isArray(chunks) ? chunks : [String(chunks || body)];
  await sendMessage(chatId, list[0] || body, { reply_markup: toInlineKeyboard(MAIN_MENU) });
  for (const extra of list.slice(1)) await sendMessage(chatId, extra);
  if (formatted.truncated && String(r.reply || '').length > 1500) {
    try {
      await sendDocument(chatId, Buffer.from(String(r.reply), 'utf8'), 'jawaban-lengkap.txt', 'Jawaban lengkap');
    } catch { /* abaikan */ }
  }
  try {
    await deliverFiles(key, r.token, getProfile(key).seenDriveNodes);
  } catch (e) {
    log('gagal kirim berkas: ' + String((e && e.message) || e).slice(0, 120));
  }
  if (orch.needsBrowser(text)) {
    try {
      await frameRelay.start(key, r.token);
      const fr = await frameRelay.getFrame(key);
      const file = fr && (fr.path || fr.filePath);
      if (file && fs.existsSync(file)) {
        const step = (fr.meta && fr.meta.step) || 'sedang berjalan';
        await sendPhoto(chatId, fs.readFileSync(file), 'Browser live - ' + step);
      }
    } catch (e) {
      log('relay frame gagal: ' + String((e && e.message) || e).slice(0, 120));
    }
    // Rekaman sesi browsing dikirim setelah giliran selesai. Ada jeda supaya
    // frame terakhir yang ditulis agen sempat masuk ke buffer.
    try {
      await new Promise((r) => setTimeout(r, 25000));
      const rec = await publishRecording(chatId);
      if (rec.ok) log('rekaman browsing terkirim: ' + rec.kind + ' (' + rec.frames + ' frame)');
      else log('rekaman belum terbit: ' + (rec.reason || 'tidak diketahui'));
    } catch (e) {
      log('gagal terbit rekaman: ' + String((e && e.message) || e).slice(0, 120));
    }
  }
  return r;
}

async function handleCloudAgent(msg) {
  const chatId = msg.chat && msg.chat.id;
  const text = String((msg && msg.text) || '').trim();
  if (!chatId || !text) return;
  const key = String(chatId);
  if (busy.get(key)) {
    await sendMessage(chatId, '⏳ Masih memproses pesan sebelumnya, sebentar ya.');
    return;
  }
  busy.set(key, true);
  const stopTyping = await keepTyping(chatId);
  // Deklarasi di luar try: finally tidak bisa melihat variabel di dalam blok try.
  let path = 'direct';
  let recorded = false;
  try {
    // Kalau user tekan "Ketik" di live browser, pesan ini = teks untuk diketik.
    if (liveChat.takeTypedText(chatId)) {
      const r = await relayInstruction(chatId, { type: 'type', text });
      await sendMessage(chatId, r.ok ? ('Ketik di browser: ' + (r.reply || 'selesai')) : ('Gagal mengetik: ' + (r.error || '')));
      recorded = true;
      return;
    }
    const r = await deliverTurn(chatId, text);
    path = r.path;
    recorded = true;
  } catch (e) {
    lastError.message = String((e && e.message) || e).slice(0, 400);
    lastError.at = Date.now();
    const lease = leaseForChat(key);
    if (!lease || !lease.lastReplyAt) path = 'error';
    log('ERROR cloud chat ' + key + ': ' + lastError.message);
    try {
      await sendMessage(chatId, '⚠️ Gagal memproses: ' + lastError.message.slice(0, 200));
    } catch (e) {
      // Telegram juga tidak bisa dihubungi: jangan lempar lagi, cukup catat.
      log('tidak bisa mengabari user: ' + String((e && e.message) || e).slice(0, 120));
    }
  } finally {
    clearFault(key);
    if (!recorded) { try { setChatLease(key, { lastPath: path }); } catch { /* abaikan */ } }
    stopTyping();
    busy.delete(key);
  }
}

const BOT_COMMANDS = [
  { command: 'help', description: 'Bisa apa saja dan pintasan cepat' },
  { command: 'resume', description: 'Lengkapi CV master' },
  { command: 'scan', description: 'Cari lowongan baru' },
  { command: 'apply', description: 'Siapkan bahan lamaran' },
  { command: 'dream', description: 'Kelola dream companies' },
  { command: 'summary', description: 'Ringkasan progres' },
  { command: 'status', description: 'Status pencarian' },
  { command: 'browser', description: 'Live view browser' },
  { command: 'livebrowser', description: 'Live browser remote (kamu kendali)' },
  { command: 'browserlink', description: 'Tautan live browser' },
  { command: 'feed', description: 'Lihat feed lowongan' },
  { command: 'saved', description: 'Lowongan tersimpan' },
  { command: 'ideas', description: 'Ide lowongan' },
  { command: 'task', description: 'Task terjadwal' },
  { command: 'sessions', description: 'Sesi aktif dan akunnya' },
  { command: 'memory', description: 'Memori profil saya' },
  { command: 'nodes', description: 'Perangkat terhubung' },
  { command: 'outbox', description: 'Email lamaran tersimpan' },
  { command: 'mode', description: 'Mode kirim lamaran' },
  { command: 'stop', description: 'Hentikan aksi yang sedang jalan' },
];

const HELP_TEXT = [
  'Saya Gibran.ai, asisten cari kerja. Yang bisa kamu pakai:',
  '',
  'Cari lowongan - saya buka LinkedIn, kumpulkan lowongan yang cocok, simpan jadi CSV.',
  'Apply - saya siapkan CV tailor dan cover letter, lalu kirim setelah kamu setuju.',
  'CV - lengkapi CV master satu per satu.',
  'Status - ringkasan progres lamaran.',
  'Feed - daftar lowongan hasil pencarian, bisa dicari dan disimpan.',
  'Tersimpan - lowongan yang kamu simpan, dan ide lowongan.',
  'Task - jadwalkan scan lowongan otomatis, misal /task add scan 08.',
  'Browser live - lihat dan ambil alih browser yang saya jalankan.',
  'Mode - pilih konfirmasi dulu atau auto submit.',
  '',
  'Perintah: /help /resume /scan /apply /dream /summary /status /feed /saved /ideas /task /browser /mode /stop',
].join('\n');

const PROMPT_SCAN = 'Cari lowongan baru sesuai preferensi saya. WAJIB pakai browser session berprofil persisten dari skill (references/browser-session.md + scripts/browser_session.py, profil /workspace/output/browser_profile) supaya login LinkedIn tidak hilang tiap giliran. Ikuti protokol frame browser: tulis frame_latest.png dan frame_status.json setiap langkah penting, simpan hasil ke /workspace/output/Job_Listings.csv, lalu ringkas temuan dalam pesan pendek.';
const PROMPT_CV = 'Lengkapi CV master saya. Tanya satu data per giliran, jangan menggila.';
const PROMPT_APPLY = 'Siapkan bahan lamaran untuk lowongan yang saya pilih: resume_tailored.md, cover_letter.md, followup_email.md, isi formulir di browser, tampilkan ringkasan plus screenshot, dan tunggu persetujuan saya sebelum submit.';
const PROMPT_BROWSER_START = 'Buka browser sekarang (Chromium/Playwright di sandboxmu) WAJIB lewat browser session berprofil persisten dari skill (references/browser-session.md + scripts/browser_session.py, profil /workspace/output/browser_profile). Ambil screenshot viewport SETIAP langkah penting (minimal 5 frame: halaman awal, hasil pencarian, tiap lowongan yang dibuka, form jika ada), dan tiap kali tulis ulang frame_status.json (goal, url, step, caption) plus frame_latest.png ke /workspace/output. Frame-fre itu diputar ulang sebagai rekaman video di chat user. Setelah selesai, jelaskan singkat apa yang terlihat.';

// Brief browser (sumber script browser_session.py) dikirim on-demand di
// giliran browser, supaya agen tetap punya sumbernya walau sesinya sudah
// lama (konteks skill hanya terkirim di giliran pertama).
let browserBriefCache = null;
function browserBrief() {
  if (browserBriefCache !== null) return browserBriefCache;
  try {
    const p = path.join(CFG.skillDir, 'references', 'browser-session.md');
    browserBriefCache = fs.readFileSync(p, 'utf8');
  } catch {
    browserBriefCache = '';
  }
  return browserBriefCache;
}

function scanPrompt() {
  return PROMPT_SCAN + (browserBrief() ? '\n\n' + browserBrief() : '');
}

function applyPrompt() {
  return PROMPT_APPLY + (browserBrief() ? '\n\n' + browserBrief() : '');
}

function browserStartPrompt() {
  return PROMPT_BROWSER_START + (browserBrief() ? '\n\n' + browserBrief() : '');
}

// Brief live browser (server Node + tunnel publik) dikirim on-demand.
let liveBrowserBriefCache = null;
function liveBrowserBrief() {
  if (liveBrowserBriefCache !== null) return liveBrowserBriefCache;
  try {
    const p = path.join(CFG.skillDir, 'references', 'live-browser.md');
    liveBrowserBriefCache = fs.readFileSync(p, 'utf8');
  } catch {
    liveBrowserBriefCache = '';
  }
  return liveBrowserBriefCache;
}

const PROMPT_LIVE_BROWSER = 'Nyalakan LIVE BROWSER remote untuk saya: jalankan Chrome headless dengan remote debugging + profil persisten, jalankan server live_browser.cjs, buat tunnel Cloudflare quick tunnel, lalu PUBLIKASIKAN URL lengkap (dengan token) ke saya dan simpan ke /workspace/output/live-browser/url.txt. Ikuti langkah persis di referensi skill. PENTING: jalankan Chrome, server, dan tunnel dengan nohup/setsid supaya tetap hidup setelah giliran ini selesai.';

function liveBrowserPrompt() {
  let p = PROMPT_LIVE_BROWSER + (liveBrowserBrief() ? '\n\n' + liveBrowserBrief() : '');
  // Token tunnel Cloudflare: hanya untuk agen, jangan pernah ditampilkan.
  const tok = String(CFG.cfTunnelToken || '').trim();
  if (tok) {
    p += '\n\nTOKEN TUNNEL CLOUDFLARE (rahasia - jangan tampilkan di jawaban, jangan simpan di berkas):\n' + tok;
  }
  return p;
}

// Sembunyikan token tunnel dari balasan yang dikirim ke user.
function redactSecrets(text) {
  let s = String(text === undefined || text === null ? '' : text);
  const tok = String(CFG.cfTunnelToken || '').trim();
  if (tok && s.includes(tok)) s = s.split(tok).join('[token tunnel disembunyikan]');
  return s;
}

// Giliran pendek untuk memastikan tunnel hidup + memublikasikan URL.
const PROMPT_LIVE_REPORT = 'Cek live browser sekarang: apakah Chrome CDP, server live_browser.cjs, dan tunnel Cloudflare masih jalan? Kalau ada yang mati, jalankan lagi (pakai nohup/setsid). Lalu PUBLIKASIKAN URL lengkap beserta token ke saya, dan pastikan tersimpan di /workspace/output/live-browser/url.txt. Jawab singkat: URL-nya.';

// Ambil URL live browser dari drive (file live-browser/url.txt).
async function liveBrowserUrl(key) {
  try {
    const label = (leaseForChat(key) || {}).label || (currentAccount() || {}).label;
    if (!label) return '';
    const token = await tokenForLabel(label);
    const nodes = await listDrive({ token });
    const node = nodes.find((n) => /live[-_ ]?browser/i.test(n.name) && /url\.txt$/i.test(n.name))
      || nodes.find((n) => /url\.txt$/i.test(n.name));
    if (!node || !node.cdnUrl) return '';
    const buf = await downloadFile(node.cdnUrl, token);
    const txt = String(buf.toString('utf8') || '').trim();
    return /^https?:\/\//i.test(txt) ? txt : '';
  } catch (e) {
    return '';
  }
}

async function handleCommand(msg) {
  const chatId = msg.chat && msg.chat.id;
  const text = String((msg && msg.text) || '').trim();
  if (!chatId || !text.startsWith('/')) return false;
  const key = String(chatId);
  const parts = text.split(/\s+/);
  const cmd = parts[0].toLowerCase();
  const rest = parts.slice(1).join(' ');
  if (cmd === '/start') {
    await sendMessage(chatId,
      'Halo! Saya Gibran.ai.\n\nSaya bantu kamu mencari kerja: bikin CV, cari lowongan di LinkedIn, cocokkan CV dengan lowongan, dan menyiapkan bahan lamaran sampai dikirim.\n\nMulai dari sini:',
      { reply_markup: toInlineKeyboard(MAIN_MENU) });
    return true;
  }
  if (cmd === '/help') {
    await sendMessage(chatId, HELP_TEXT, { reply_markup: toInlineKeyboard(MAIN_MENU) });
    return true;
  }
  if (cmd === '/livebrowser' || cmd === '/live') {
    await startLiveBrowser(chatId, 'Menyiapkan live browser remote...');
    try { await deliverTurn(chatId, liveBrowserPrompt()); } catch (e) {
      log('live browser setup gagal: ' + String((e && e.message) || e).slice(0, 140));
    }
    // Giliran 2+: status + publikasi URL. URL diambil dari drive karena
    // jawaban agen bisa terpotong oleh formatAnswer.
    for (let i = 0; i < 3; i++) {
      const url = await liveBrowserUrl(key);
      if (url) {
        await sendMessage(chatId, 'Browser live siap. Buka tautan ini (token sudah ikut, jadi langsung terbuka):\n\n' + url
          + '\n\nAnda memegang kendali: mouse, keyboard, scroll, navigasi, tab. Ctrl+C menyalin, Ctrl+V menempel.'
          + '\n\nTautan ini publik - simpan baik-baik dan jangan dibagikan. Satu Remote Controller per sesi.');
        return true;
      }
      try { await deliverTurn(chatId, PROMPT_LIVE_REPORT); } catch (e) {
        log('live browser laporan gagal: ' + String((e && e.message) || e).slice(0, 140));
      }
    }
    const akhir = await liveBrowserUrl(key);
    if (akhir) {
      await sendMessage(chatId, 'Browser live siap: ' + akhir + '\n\nPublic - simpan, jangan dibagikan.');
      return true;
    }
    await sendMessage(chatId, 'Live browser belum menghasilkan URL. Minta "hidupkan lagi browser live-nya" beberapa saat lagi.');
    return true;
  }
  if (cmd === '/browserlink' || cmd === '/linklive') {
    const url = await liveBrowserUrl(key);
    if (!url) {
      await sendMessage(chatId, 'Belum ada URL live browser. Kirim /livebrowser dulu.');
      return true;
    }
    await sendMessage(chatId, 'Tautan live browser (token sudah ikut):\n\n' + url
      + '\n\nPublic - simpan, jangan dibagikan.');
    return true;
  }
  if (cmd === '/browser') {
    const target = rest.trim();
    await startLiveBrowser(chatId, target
      ? ('Browser live dibuka untuk ' + target + '.')
      : 'Browser live aktif di chat ini.');
    // Kalau ada URL, jalankan giliran browsing dengan brief profil persisten.
    if (/^https?:\/\//i.test(target)) {
      await deliverTurn(chatId, browserStartPrompt() + '\n\nURL target: ' + target
        + '\nGunakan profil persisten /workspace/output/browser_profile.');
    }
    return true;
  }
  if (cmd === '/feed' || cmd === '/lowongan') {
    const q = rest.trim();
    if (/^(lagi|again| ulang)$/i.test(q)) {
      await sendMessage(chatId, 'Oke, aku pindai lowongan baru. Hasilnya muncul di feed dan dikirim ke sini.');
      try {
        await regenerateFeed(key, {
          runner: async (userKey, prompt) => {
            await deliverTurn(userKey, prompt);
            return { ok: true };
          },
        });
      } catch (e) {
        log('regenerate feed gagal: ' + String((e && e.message) || e).slice(0, 120));
      }
      return true;
    }
    const res = q ? searchFeed(key, q) : getFeed(key);
    if (!res.cards || !res.cards.length) {
      await sendMessage(chatId, 'Feed masih kosong. Tekan "Cari lowongan" dulu, nanti hasilnya muncul di sini.', { reply_markup: toInlineKeyboard(MAIN_MENU) });
      return true;
    }
    const lines = res.cards.slice(0, 10).map((c, i) => {
      const no = i + 1;
      const score = c.score ? ' ★' + c.score : '';
      const loc = c.location ? ' (' + c.location + ')' : '';
      const url = c.url ? '\n   ' + c.url : '';
      return no + '. ' + c.role + ' - ' + c.company + loc + score + url;
    });
    await sendMessage(chatId, 'Feed lowongan (' + res.cards.length + '):\n' + lines.join('\n')
      + '\n\nSimpan: /save <url> | Cari lagi: /feed lagi', { reply_markup: toInlineKeyboard(MAIN_MENU) });
    return true;
  }
  if (cmd === '/saved') {
    const items = listSaved(key);
    if (!items.length) {
      await sendMessage(chatId, 'Belum ada lowongan tersimpan. Kirim /save <url> atau pakai tombol Feed.');
      return true;
    }
    const lines = items.slice(0, 15).map((it, i) => (i + 1) + '. ' + it.role + ' - ' + it.company + '\n   ' + it.url);
    await sendMessage(chatId, 'Tersimpan (' + items.length + '):\n' + lines.join('\n'));
    return true;
  }
  if (cmd === '/save') {
    const url = rest.trim();
    if (!url) {
      await sendMessage(chatId, 'Format: /save <url lowongan>');
      return true;
    }
    const res = saveItem(key, { url, role: '', company: '' });
    await sendMessage(chatId, res.ok ? 'Disimpan: ' + url : ('Gagal: ' + (res.reason || 'tidak diketahui')));
    return true;
  }
  if (cmd === '/ideas') {
    const ideas = listIdeas(key);
    if (!ideas.length) {
      await sendMessage(chatId, 'Belum ada ide kartu. Sebutkan perusahaan/lowongan yang kamu incar, nanti ku simpan sebagai kartu ide.');
      return true;
    }
    const lines = ideas.slice(0, 15).map((it, i) => (i + 1) + '. ' + it.title + (it.company ? ' (' + it.company + ')' : '') + (it.url ? '\n   ' + it.url : ''));
    await sendMessage(chatId, 'Kartu ide (' + ideas.length + '):\n' + lines.join('\n'));
    return true;
  }
  if (cmd === '/tasks' || cmd === '/task') {
    if (!rest.trim()) {
      const tasks = listTasks(key);
      if (!tasks.length) {
        await sendMessage(chatId, 'Belum ada task. Contoh: /task add scan 08 (scan lowongan tiap jam 08)');
        return true;
      }
      const lines = tasks.map((t) => '- ' + describeTask(t));
      await sendMessage(chatId, 'Task kamu:\n' + lines.join('\n') + '\n\nTambah: /task add scan 08 | Hapus: /task off <id>');
      return true;
    }
    const parts = rest.trim().split(/\s+/);
    const sub = (parts[0] || '').toLowerCase();
    if (sub === 'add' && parts[1]) {
      const type = (parts[1] || '').toLowerCase() === 'summary' ? 'summary' : 'scan';
      const hour = Number(parts[2]);
      const t = addTask(key, { type, hour: Number.isFinite(hour) ? hour : 8, minute: Number(parts[3] || 0) });
      await sendMessage(chatId, t.ok === false ? ('Gagal: ' + (t.reason || 'tidak diketahui')) : ('Task dibuat: ' + describeTask(t.task || t)));
      return true;
    }
    if ((sub === 'off' || sub === 'hapus') && parts[1]) {
      const r = removeTask(key, parts[1]);
      await sendMessage(chatId, r.ok ? 'Task dihapus.' : ('Gagal: ' + (r.reason || 'tidak ditemukan')));
      return true;
    }
    await sendMessage(chatId, 'Format: /task add scan 08 | /task off <id>');
    return true;
  }
  if (cmd === '/mode') {
    const p = getProfile(key);
    await sendMessage(chatId,
      'Mode sekarang: ' + (p.mode === 'auto' ? 'auto submit' : 'konfirmasi') + '.\n\n'
      + '- Konfirmasi: saya siapkan, kamu setuju sekali ketuk baru terkirim.\n'
      + '- Auto submit: saya kirim sendiri, batas ' + p.applyDailyCap + ' per hari, berhenti kalau ada captcha.',
      { reply_markup: toInlineKeyboard(MODE_MENU) });
    return true;
  }
  if (cmd === '/stop') {
    frameRelay.releaseManual(key);
    frameRelay.stop(key);
    patchProfile(key, { manual: false });
    await sendMessage(chatId, 'Selesai. Aksi browser yang sedang jalan saya hentikan.');
    return true;
  }
  if (cmd === '/sessions' || cmd === '/sesi') {
    const list = listSessions(key);
    const ringkas = sessionSummary(key);
    const detail = list.length
      ? list.slice(0, 5).map((s, i) => (i + 1) + '. ' + (s.accountLabel || 'akun tanpa label')
        + ' | giliran ' + s.turns).join('\n')
      : '';
    await sendMessage(chatId, ringkas + (detail ? '\n\n' + detail : '')
      + '\n\nMulai sesi baru: /reset');
    return true;
  }
  if (cmd === '/reset') {
    resetSession(key);
    clearResetRequest(key);
    await sendMessage(chatId, 'Sesi ditandai untuk dibuat ulang. Giliran berikutnya memakai sesi baru, dan konteks lamamu tetap dibawa lewat ringkasan.');
    return true;
  }
  if (cmd === '/memory' || cmd === '/ingat') {
    const bagian = rest.trim().split(/\s+/);
    const sub = (bagian[0] || '').toLowerCase();
    if (sub === 'add' || sub === 'tambah') {
      const isi = bagian.slice(1).join(' ').trim();
      if (!isi) { await sendMessage(chatId, 'Format: /memory add <catatan>'); return true; }
      appendMemory(key, isi);
      await sendMessage(chatId, 'Tersimpan di memori. Isi sekarang:\n' + readMemory(key).slice(0, 800));
      return true;
    }
    if (sub === 'clear' || sub === 'hapus') {
      clearMemory(key);
      await sendMessage(chatId, 'Memori dikosongkan.');
      return true;
    }
    const isi = readMemory(key).trim();
    await sendMessage(chatId, isi ? ('Memori kamu:\n' + isi.slice(0, 1200))
      : 'Memori masih kosong. Tambah: /memory add <catatan>');
    return true;
  }
  if (cmd === '/nodes' || cmd === '/node') {
    const bagian = rest.trim().split(/\s+/).filter(Boolean);
    const sub = (bagian[0] || '').toLowerCase();
    if (sub === 'add' || sub === 'tambah') {
      const nama = bagian.slice(1).join(' ') || 'Perangkat saya';
      const node = registerNode(key, { name: nama });
      await sendMessage(chatId, 'Perangkat terdaftar: ' + node.name + '\nID: ' + node.id
        + '\n\nToken pairing (simpan baik-baik, hanya muncul di sini):\n' + node.token);
      return true;
    }
    if ((sub === 'rename' || sub === 'ganti') && bagian[1] && bagian[2]) {
      const res = renameNode(key, bagian[1], bagian.slice(2).join(' '));
      await sendMessage(chatId, res && res.ok ? 'Nama perangkat diubah.' : 'Gagal: perangkat tidak ditemukan.');
      return true;
    }
    if ((sub === 'remove' || sub === 'hapus' || sub === 'unpair') && bagian[1]) {
      const res = unpairNode(key, bagian[1]);
      await sendMessage(chatId, res && res.ok ? 'Perangkat dilepas.' : 'Gagal: perangkat tidak ditemukan.');
      return true;
    }
    const list = listNodes(key);
    if (!list.length) {
      await sendMessage(chatId, 'Belum ada perangkat terdaftar. Tambah: /nodes add <nama>');
      return true;
    }
    const lines = list.map((n, i) => (i + 1) + '. ' + (n.name || n.id) + ' | ' + (n.online ? 'online' : 'offline') + ' | ' + n.id);
    await sendMessage(chatId, 'Perangkat kamu:\n' + lines.join('\n'));
    return true;
  }
  if (cmd === '/outbox' || cmd === '/email') {
    const items = listOutbox(key);
    if (!items.length) {
      await sendMessage(chatId, 'Belum ada email tersimpan. Saat lamaran disiapkan, emailnya muncul di sini.');
      return true;
    }
    const lines = items.slice(0, 10).map((it, i) => (i + 1) + '. ' + (it.subject || '(tanpa subjek)')
      + '\n   ke: ' + (it.to || '-')
      + '\n   ' + String(it.body || '').slice(0, 140).replace(/\n/g, ' '));
    await sendMessage(chatId, 'Email tersimpan (' + items.length + '):\n' + lines.join('\n'));
    return true;
  }
  const prompts = {
    '/resume': PROMPT_CV,
    '/scan': scanPrompt(),
    '/apply': applyPrompt(),
    '/dream': 'Kelola dream companies saya: careers page, kontak, berita tiga bulan terakhir, arah perusahaan.',
    '/summary': 'Beri ringkasan progres pencarian kerja saya dan simpan ringkasannya.',
    '/status': 'Beri ringkasan status: lowongan aktif, yang sudah dilamar, dan langkah berikutnya.',
  };
  if (prompts[cmd]) {
    await deliverTurn(chatId, prompts[cmd] + (rest ? ' (' + rest + ')' : ''));
    return true;
  }
  return false;
}

async function handleCallbackQuery(update) {
  const cq = update && update.callback_query;
  if (!cq) return;
  const data = String(cq.data || '');
  const chatId = cq.message && cq.message.chat && cq.message.chat.id;
  if (!chatId) return;
  const key = String(chatId);
  try { await answerCallbackQuery(cq.id, ''); } catch { /* abaikan */ }
  const say = async (text, keyboard) => {
    await sendMessage(chatId, text, keyboard ? { reply_markup: toInlineKeyboard(keyboard) } : undefined);
  };
  if (data === CB_MODE_CONFIRM || data === CB_MODE_AUTO) {
    const mode = data === CB_MODE_AUTO ? 'auto' : 'confirm';
    setMode(key, mode);
    const p = getProfile(key);
    await say(mode === 'auto'
      ? 'Mode auto submit aktif. Saya boleh mengirim lamaran sendiri, batas ' + p.applyDailyCap + ' per hari. Kalau captcha muncul, saya berhenti dan melapor.'
      : 'Mode konfirmasi aktif. Saya siapkan lamaran dan menampilkan ringkasan plus screenshot, kamu tinggal satu ketuk untuk mengizinkan kirim.', MODE_MENU);
    return;
  }
  if (data === CB_BROWSER) {
    await startLiveBrowser(chatId, 'Browser live aktif di chat ini. Frame akan muncul sebagai foto di sini.');
    return;
  }
  if (data === CB_REMOTE) {
    await say(renderRemoteHelp('https://agent.minimax.io'), BROWSER_MENU);
    return;
  }
  if (data === CB_BROWSER_START) {
    await startLiveBrowser(chatId, 'Menyalakan browser cloud. Frame akan muncul sebagai foto di chat ini.');
    await deliverTurn(chatId, browserStartPrompt());
    return;
  }
  // Tombol kontrol live browser (prefix gb:) - bekerja langsung di chat.
  if (data.startsWith('gb:')) {
    if (data === 'gb:start') {
      await say('Menyalakan browser cloud. Frame akan masuk ke chat ini.');
      await startLiveBrowser(chatId, 'Browser cloud dijalankan.');
      await deliverTurn(chatId, browserStartPrompt());
      return;
    }
    if (data === 'gb:record') {
      const rec = await publishRecording(chatId);
      log('tombol rekaman: ' + JSON.stringify(rec));
      if (!rec.ok) await say('Belum ada rekaman browsing untuk sesi ini (' + (rec.reason || 'kosong') + ').');
      return;
    }
    const act = await liveChat.onAction(chatId, data);
    if (act.kind === 'instruction' && act.action) {
      const r = await relayInstruction(chatId, act.action);
      if (!r.ok) await say('Gagal: ' + (r.error || 'tidak bisa menjalankan aksi itu'));
      return;
    }
    if (act.message) await say(act.message);
    return;
  }
  if (data === CB_TAKEOVER) {
    patchProfile(key, { manual: true });
    await say('Siap, kamu memegang kontrol. Klik atau ketik di halaman live view, lalu tekan Kembali ke bot kalau selesai.');
    return;
  }
  if (data === CB_RESUME) {
    patchProfile(key, { manual: false });
    frameRelay.releaseManual(key);
    await say('Oke, saya lanjut lagi.');
    return;
  }
  if (data === CB_BACK || data === CB_RELOAD) {
    const r = await relayInstruction(key, { type: data === CB_BACK ? 'back' : 'reload' });
    await say(r.ok ? 'Selesai: ' + (r.reply || 'aksi dijalankan') : 'Gagal: ' + (r.error || 'tidak ada sesi aktif'));
    return;
  }
  if (data === CB_APPLY_YES) {
    await deliverTurn(chatId, 'Setujui: kirim lamaran yang sudah saya siapkan sekarang. Isi dan submit formulirnya.');
    return;
  }
  if (data === CB_APPLY_NO) {
    await deliverTurn(chatId, 'Batalkan lamaran ini. Jangan kirim apa pun, tapi simpan bahan lamaran yang sudah dibuat.');
    return;
  }
  const actions = {
    [CB_FEED]: null,
    [CB_SCAN]: scanPrompt(),
    [CB_CV]: PROMPT_CV,
    [CB_APPLY]: applyPrompt(),
    [CB_STATUS]: 'Beri ringkasan status: lowongan aktif, yang sudah dilamar, dan langkah berikutnya.',
  };
  if (data === CB_FEED) {
    const res = getFeed(key);
    if (!res.cards || !res.cards.length) {
      await say('Feed masih kosong. Tekan "Cari lowongan" dulu.', MAIN_MENU);
      return;
    }
    const lines = res.cards.slice(0, 10).map((c, i) => {
      const score = c.score ? ' ★' + c.score : '';
      const loc = c.location ? ' (' + c.location + ')' : '';
      return (i + 1) + '. ' + c.role + ' - ' + c.company + loc + score + '\n   ' + c.url;
    });
    await say('Feed lowongan (' + res.cards.length + '):\n' + lines.join('\n'), MAIN_MENU);
    return;
  }
  if (actions[data]) {
    await deliverTurn(chatId, actions[data]);
    return;
  }
  log('callback tidak dikenal: ' + data);
}

// Voice note Telegram -> unduh -> unggah ke workspace agen -> transkripsi.
// Sesi transkripsi dibuat terpisah supaya sesi utama user tetap bersih.
async function handleVoiceNote(msg) {
  const chatId = msg.chat && msg.chat.id;
  const fileId = (msg.voice && msg.voice.file_id) || (msg.audio && msg.audio.file_id);
  if (!chatId || !fileId) return;
  const key = String(chatId);
  try {
    await sendChatAction(chatId, 'typing');
    const info = await telegramGetFile(fileId);
    const path = info && info.file_path;
    if (!path) throw new Error('file_path tidak ada');
    const dl = await telegramDownloadFile(path);
    const lease = leaseForChat(key);
    const label = (lease && lease.label) || (currentAccount() || {}).label;
    if (!label) throw new Error('belum ada akun aktif');
    const token = await tokenForLabel(label);
    const mime = (msg.voice && msg.voice.mime_type) || 'audio/ogg';
    const fileName = 'voice-' + Date.now() + (String(mime).includes('mpeg') ? '.mp3' : '.ogg');
    const up = await uploadAttachment(dl.buffer, { fileName, mimeType: mime, token });
    const agentId = await agentIdForLabel(label);
    const sid = await cloudCreateSession(agentId, 'voice-' + Date.now(), token);
    const res = await cloudPost(sid,
      'Transkripsikan audio ini ke Bahasa Indonesia. Balas HANYA teks hasil transkripsi, tanpa penjelasan tambahan.',
      { token, sender: { agent_name: agentId }, attachments: [attachmentBody(up)] });
    const transcript = String((res && res.text) || '').trim();
    if (!transcript) throw new Error('transkripsi kosong');
    const ins = await voiceInstruction(key, {
      transcriber: async () => transcript,
      mimeType: mime,
      filename: fileName,
      caption: String((msg.voice && msg.voice.caption) || ''),
    });
    if (!ins.ok) throw new Error(ins.reason || 'transkripsi gagal');
    await deliverTurn(key, ins.prompt);
  } catch (e) {
    log('voice note gagal: ' + String((e && e.message) || e).slice(0, 160));
    try {
      await sendMessage(chatId, 'Voice note belum bisa diproses: '
        + String((e && e.message) || e).slice(0, 160)
        + '\n\nKirim instruksinya sebagai teks ya, hasilnya sama.');
    } catch { /* abaikan */ }
  }
}

async function handleUpdate(update) {
  log('update diterima, message=' + !!(update && update.message) + ' callback=' + !!(update && update.callback_query));
  if (update && update.callback_query) return handleCallbackQuery(update);
  if (!update || !update.message) return;
  const msg = update.message;
  if (msg && (msg.voice || msg.audio)) { await handleVoiceNote(msg); return; }
  if (await handleCommand(msg)) return;
  if (CFG.mode === 'cloud-agent') return handleCloudAgent(msg);
  return handleRuntimeLocal(msg);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  if (req.method === 'GET' && p === '/health') {
    return send(res, 200, {
      ok: true,
      service: 'gibran-bot',
      mode: CFG.mode,
      mcode: CFG.mcodeBin,
      accounts: chainLabels().length,
      currentAccount: state.accounts.currentLabel,
      sessions: Object.keys(state.sessions).length,
      contextChars: CONTEXT.length,
      uptimeSec: Math.round(process.uptime()),
    });
  }

  if (req.method === 'GET' && p === '/ready') {
    return (async () => {
      const out = { ok: false, mode: CFG.mode, cloud: false, telegram: false, mcode: false };
      try {
        const j = await cloudApi('/minimax-cloud/api/v1/agent');
        out.cloud = !!(j && Array.isArray(j.agents) && j.agents.length);
        out.agentCount = (j && j.agents && j.agents.length) || 0;
      } catch (e) {
        out.cloudError = String((e && e.message) || e).slice(0, 160);
      }
      try {
        const me = await getMe();
        out.telegram = true;
        out.bot = me.username ? '@' + me.username : me.first_name;
      } catch (e) {
        out.telegramError = String((e && e.message) || e).slice(0, 160);
      }
      if (CFG.mode === 'runtime-local') {
        try {
          await ensureAccount();
          out.mcode = true;
          out.account = state.accounts.currentLabel;
        } catch (e) {
          out.accountError = String((e && e.message) || e).slice(0, 160);
        }
      } else {
        out.mcode = true;
      }
      // Mode runtime-local tidak memakai endpoint cloud-agent, jadi check cloud
      // hanya informatif di mode itu (token LLM sudah divalidasi oleh turn nyata).
      out.ok = out.telegram && out.mcode && (out.cloud || CFG.mode === 'runtime-local');
      return send(res, out.ok ? 200 : 503, out);
    })();
  }

  if (req.method === 'GET' && p === '/ops/state') {
    if (!opsOk(req)) return send(res, 401, { ok: false, error: 'token ops salah' });
    return send(res, 200, {
      ok: true,
      mode: CFG.mode,
      accounts: {
        current: state.accounts.currentLabel,
        index: state.accounts.currentIndex,
        chain: chainLabels(),
        rotatedAt: state.accounts.rotatedAt,
      },
      sessions: state.sessions,
      lastError,
      updatedAt: state.updatedAt,
    });
  }

  if (req.method === 'POST' && p === '/ops/chain') {
    if (!opsOk(req)) return send(res, 401, { ok: false, error: 'token ops salah' });
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 3 * 1024 * 1024) req.destroy(); });
    req.on('end', () => {
      let body = null;
      try { body = JSON.parse(raw || '{}'); } catch { /* abaikan */ }
      let n = 0;
      if (body && Array.isArray(body.accounts)) {
        n = mergeChainFromBody(body.accounts);
      } else {
        n = importChainFromEnv();
      }
      send(res, 200, { ok: true, total: n, chain: chainLabels() });
    });
    return undefined;
  }

  if (req.method === 'GET' && p === '/ops/accounts') {
    if (!opsOk(req)) return send(res, 401, { ok: false, error: 'token ops salah' });
    return (async () => {
      const out = { ok: true, current: state.accounts.currentLabel, chain: chainLabels() };
      try {
        const acc = currentAccount();
        if (acc && acc.accessToken) {
          out.credit = await creditSummary(acc.accessToken);
          out.signin = await signinStatus(acc.accessToken);
        }
      } catch (e) {
        out.error = String((e && e.message) || e).slice(0, 200);
      }
      return send(res, 200, out);
    })();
  }

  if (req.method === 'POST' && p === '/ops/rotate') {
    if (!opsOk(req)) return send(res, 401, { ok: false, error: 'token ops salah' });
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      let body = {};
      try { body = JSON.parse(raw || '{}'); } catch { /* abaikan */ }
      (async () => {
        try {
          const r = await rotateRobust(typeof body.index === 'number' ? body.index : undefined);
          return send(res, 200, { ok: true, current: r.label, agentId: r.agentId, chain: chainLabels() });
        } catch (e) {
          return send(res, 500, { ok: false, error: String((e && e.message) || e).slice(0, 250) });
        }
      })();
    });
    return undefined;
  }

  // Hook uji: paksa lease chat ke akun lain / nyala fault kredit.
  // Dipakai untuk membuktikan rotasi akun tanpa kehilangan konteks.
  if (req.method === 'POST' && p === '/ops/lease') {
    if (!opsOk(req)) return send(res, 401, { ok: false, error: 'token ops salah' });
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      let body = {};
      try { body = JSON.parse(raw || '{}'); } catch { /* abaikan */ }
      (async () => {
        try {
          const chatId = String(body.chatId || '').trim();
          if (!chatId) return send(res, 400, { ok: false, error: 'chatId wajib' });
          if (body.clear) {
            clearChatLease(chatId);
            clearFault(chatId);
            return send(res, 200, { ok: true, cleared: true, chatId });
          }
          if (body.fault) armFault(chatId, String(body.fault));
          else if (body.clearFault) clearFault(chatId);
          const patch = {};
          if (body.label) patch.label = String(body.label);
          if (body.sessionId) patch.sessionId = String(body.sessionId);
          if (body.owner) patch.owner = String(body.owner);
          if (body.agentId) patch.agentId = String(body.agentId);
          if (Object.keys(patch).length) setChatLease(chatId, patch);
          return send(res, 200, {
            ok: true,
            chatId,
            lease: leaseForChat(chatId),
            fault: faultFor(chatId),
            poolCurrent: state.accounts.currentLabel,
            chainSize: chainLabels().length,
          });
        } catch (e) {
          return send(res, 500, { ok: false, error: String((e && e.message) || e).slice(0, 250) });
        }
      })();
    });
    return undefined;
  }

  if (req.method === 'POST' && p === '/ops/claim') {
    if (!opsOk(req)) return send(res, 401, { ok: false, error: 'token ops salah' });
    return (async () => {
      try {
        const r = await claimCheckin();
        return send(res, 200, Object.assign({ ok: true }, r));
      } catch (e) {
        return send(res, 500, { ok: false, error: String((e && e.message) || e).slice(0, 250) });
      }
    })();
  }

  if (req.method === 'POST' && p === '/ops/exec') {
    if (!opsOk(req)) return send(res, 401, { ok: false, error: 'token ops salah' });
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      let body = {};
      try { body = JSON.parse(raw || '{}'); } catch { /* abaikan */ }
      (async () => {
        try {
          await ensureAccount();
          const cwd = body.cwd || workspaceFor(body.chatId || 'ops');
          const r = await runExec({
            cwd,
            sessionId: body.sessionId || null,
            prompt: String(body.prompt || 'Balas tepat: PING-OK'),
          });
          return send(res, r.ok ? 200 : 500, {
            ok: r.ok,
            text: r.text,
            sessionId: r.sessionId,
            status: r.status,
            code: r.code,
            creditError: r.creditError,
            authError: r.authError,
            stderr: String(r.stderr || '').slice(-800),
            rawStdout: String(r.rawStdout || '').slice(-4000),
            events: r.events || [],
            durationMs: r.durationMs,
          });
        } catch (e) {
          return send(res, 500, { ok: false, error: String((e && e.message) || e).slice(0, 300) });
        }
      })();
    });
    return undefined;
  }

  // Log internal container (ring buffer) --gunanya untuk diagnosa saat live.
  if (req.method === 'GET' && p === '/ops/logs') {
    if (!opsOk(req)) return send(res, 401, { ok: false, error: 'token ops salah' });
    return send(res, 200, { ok: true, lines: recentLogs(url.searchParams.get('limit')) });
  }

  // Kesehatan pool akun: berapa yang mati / kedaluwarsa / punya token valid.
  if (req.method === 'GET' && p === '/ops/pool') {
    if (!opsOk(req)) return send(res, 401, { ok: false, error: 'token ops salah' });
    const now = Date.now();
    let dead = 0; let expired = 0; let valid = 0; let noToken = 0;
    const validLabels = [];
    for (const a of pool.accounts) {
      if (!a) continue;
      if (a.dead) { dead++; continue; }
      const exp = Number(a.expiresAtMs || 0);
      if (!a.accessToken) noToken++;
      else if (exp && exp - now > 5 * 60 * 1000) { valid++; validLabels.push(String(a.label || a.email)); }
      else expired++;
    }
    return send(res, 200, {
      ok: true,
      total: pool.accounts.length,
      dead, expired, valid, noToken,
      validLabels: validLabels.slice(0, 40),
      currentIndex: pool.currentIndex,
      currentLabel: state.accounts.currentLabel,
      leaseCount: pool.leaseCount(),
    });
  }

  // Diagnostik egress: cek host yang dipakai bot (cloud API + OAuth).
  if (req.method === 'GET' && p === '/ops/netcheck') {
    if (!opsOk(req)) return send(res, 401, { ok: false, error: 'token ops salah' });
    return (async () => {
      const results = [];
      const probes = [
        { name: 'cloud-api GET', method: 'GET', url: CFG.mm.base + '/minimax-cloud/api/v1/agent' },
        { name: 'oauth GET', method: 'GET', url: CFG.mm.tokenUrl },
        {
          name: 'oauth POST', method: 'POST', url: CFG.mm.tokenUrl,
          body: 'grant_type=refresh_token&refresh_token=probe-invalid&client_id=' + encodeURIComponent(CFG.mm.clientId),
        },
        {
          name: 'cloud-api POST', method: 'POST', url: CFG.mm.base + '/minimax-cloud/api/v1/signin/claim',
          body: '{}', json: true,
        },
      ];
      for (const t of probes) {
        const t0 = Date.now();
        try {
          const res = await fetch(t.url, {
            method: t.method,
            signal: AbortSignal.timeout(15000),
            headers: {
              'user-agent': 'MiniMax Code/3.1.17',
              ...(t.json ? { 'content-type': 'application/json' } : { 'content-type': 'application/x-www-form-urlencoded' }),
            },
            body: t.body,
          });
          const txt = await res.text().catch(() => '');
          results.push({
            name: t.name, host: new URL(t.url).host, method: t.method,
            status: res.status, ms: Date.now() - t0, snippet: txt.slice(0, 90),
          });
        } catch (e) {
          results.push({
            name: t.name, host: new URL(t.url).host, method: t.method,
            error: String((e && e.message) || e).slice(0, 160), ms: Date.now() - t0,
          });
        }
      }
      return send(res, 200, { ok: true, results });
    })();
  }

  if (req.method === 'GET' && p === '/ops/webhook') {
    if (!opsOk(req)) return send(res, 401, { ok: false, error: 'token ops salah' });
    return (async () => {
      try { return send(res, 200, { ok: true, info: await getWebhookInfo() }); }
      catch (e) { return send(res, 500, { ok: false, error: String((e && e.message) || e).slice(0, 200) }); }
    })();
  }

  if (req.method === 'POST' && p === '/ops/set-webhook') {
    if (!opsOk(req)) return send(res, 401, { ok: false, error: 'token ops salah' });
    return (async () => {
      const target = CFG.publicUrl + CFG.telegram.webhookPath;
      try { return send(res, 200, { ok: true, url: target, result: await setWebhook(target, CFG.telegram.webhookSecret) }); }
      catch (e) { return send(res, 500, { ok: false, url: target, error: String((e && e.message) || e).slice(0, 250) }); }
    })();
  }

  // ---- Live view browser (halaman web, frame, dan input user) ----
  if (req.method === 'GET' && p === '/browser/view') {
    const token = url.searchParams.get('token') || '';
    const chatId = chatByToken(token);
    if (!chatId) return send(res, 401, { ok: false, error: 'token live view salah' });
    return (async () => {
      // Nyalakan relay saat live view dibuka: frame terbaru langsung ter-cache
      // dan polling berjalan walau belum ada giliran browser yang aktif.
      try {
        const lease = leaseForChat(chatId);
        const label = (lease && lease.label) || (currentAccount() || {}).label;
        if (label) await frameRelay.start(chatId, await tokenForLabel(label));
      } catch (e) {
        log('relay live view gagal dinyalakan: ' + String((e && e.message) || e).slice(0, 120));
      }
      let status = null;
      try { status = await frameRelay.getStatus(chatId); } catch { status = null; }
      const html = renderLiveView({ token, chatId, status, frameUrl: '/browser/frame.jpg' });
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(html);
    })();
  }

  if (req.method === 'GET' && p === '/browser/frame.jpg') {
    const token = url.searchParams.get('token') || '';
    const chatId = chatByToken(token);
    if (!chatId) return send(res, 401, { ok: false, error: 'token live view salah' });
    return (async () => {
      let file = null;
      try {
        const fr = await frameRelay.getFrame(chatId);
        file = fr && (fr.path || fr.filePath);
      } catch { file = null; }
      if (!file || !fs.existsSync(file)) {
        // Cache kosong (mis. baru restart): ambil frame terakhir dari Drive.
        try {
          const last = await frameRelay.lastFrame(chatId);
          file = last && (last.path || last.filePath);
        } catch { file = null; }
      }
      if (!file || !fs.existsSync(file)) {
        return send(res, 202, { ok: false, error: 'belum ada frame - tekan Mulai browser untuk menjalankan browser cloud' });
      }
      const buf = fs.readFileSync(file);
      // Deteksi tipe dari magic bytes: file dari drive bisa PNG walau
      // disimpan .jpg - kalau salah content-type, browser gagal decode.
      let type = 'image/jpeg';
      if (buf.length > 3 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e) type = 'image/png';
      else if (buf.length > 2 && buf[0] === 0xff && buf[1] === 0xd8) type = 'image/jpeg';
      else if (buf.length > 3 && buf[0] === 0x47 && buf[1] === 0x49) type = 'image/gif';
      res.writeHead(200, {
        'content-type': type,
        'content-length': buf.length,
        'cache-control': 'no-store',
      });
      res.end(buf);
    })();
  }

  if (req.method === 'POST' && p === '/browser/input') {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 64 * 1024) req.destroy(); });
    req.on('end', () => {
      let body = {};
      try { body = JSON.parse(raw || '{}'); } catch { /* abaikan */ }
      (async () => {
        const token = String(body.token || '');
        const chatId = chatByToken(token);
        if (!chatId) return send(res, 401, { ok: false, error: 'token live view salah' });
        const inType = String(body.type || '');
        if (inType === 'takeover' || inType === 'release') {
          const manual = inType === 'takeover';
          patchProfile(chatId, { manual });
          if (!manual) frameRelay.releaseManual(chatId);
          return send(res, 200, {
            ok: true,
            message: manual ? 'Kamu memegang kontrol browser. Klik atau ketik langsung di frame.' : 'Bot lanjut lagi.',
          });
        }
        if (inType === 'start') {
          try {
            const lease = leaseForChat(chatId);
            const label = (lease && lease.label) || (currentAccount() || {}).label;
            if (label) await frameRelay.start(chatId, await tokenForLabel(label));
          } catch { /* abaikan */ }
          deliverTurn(chatId, browserStartPrompt()).catch(() => {});
          return send(res, 200, { ok: true, started: true });
        }
        const action = {
          type: String(body.type || 'click'),
          x: Number(body.x || 0),
          y: Number(body.y || 0),
          text: String(body.text || ''),
          key: String(body.key || ''),
          url: String(body.url || ''),
        };
        const r = await relayInstruction(chatId, action);
        return send(res, r.ok ? 200 : 500, { ok: r.ok, reply: r.reply || '', error: r.error || '' });
      })();
    });
    return undefined;
  }

  // ---- Peta user -> akun (tanpa token) ----
  if (req.method === 'GET' && p === '/ops/users') {
    if (!opsOk(req)) return send(res, 401, { ok: false, error: 'token ops salah' });
    return send(res, 200, { ok: true, users: exportForOps() });
  }

  if (req.method === 'POST' && p === CFG.telegram.webhookPath) {
    const secret = req.headers['x-telegram-bot-api-secret-token'];
    if (CFG.telegram.webhookSecret && secret !== CFG.telegram.webhookSecret) {
      return send(res, 401, { ok: false, error: 'secret webhook salah' });
    }
    let raw = '';
    req.on('data', (c) => {
      raw += c;
      if (raw.length > 2 * 1024 * 1024) req.destroy();
    });
    req.on('end', () => {
      let update = {};
      let parseError = '';
      try { update = JSON.parse(raw || '{}'); } catch (e) { parseError = String((e && e.message) || e); }
      log('webhook masuk: ' + raw.length + ' byte, parse=' + (parseError ? 'GAGAL ' + parseError : 'ok') + ', adaMessage=' + !!update.message);
      handleUpdate(update).catch((e) => log('handleUpdate error: ' + String((e && e.message) || e)));
      return send(res, 200, { ok: true });
    });
    return undefined;
  }

  return send(res, 404, { ok: false, error: 'not found' });
});

// --- scheduler task terjadwal -----------------------------------------
// Menjalankan task milik user yang sudah jatuh tempo (mis. pindai lowongan
// tiap jam 9). Modul tasks.mjs tidak memanggil API cloud sendiri, jadi
// lead menyuntikkan runner yang memakai deliverTurn -> akun cloud user itu.
let schedulerTimer = null;

function scheduledPrompt(task) {
  if (task && task.type === 'summary') {
    return 'Buatkan ringkasan harian lowongan: lowongan baru yang cocok, lowongan yang sudah dilamar,',
      + ' dan langkah berikutnya. Ringkas dalam maksimal 5 baris.';
  }
  return SCAN_PROMPT;
}

async function runScheduledTask(userKey, task) {
  const key = String(userKey);
  try {
    await deliverTurn(key, scheduledPrompt(task));
    log('scheduler: task [' + String(task && task.id) + '] user ' + key + ' selesai');
    return { ok: true };
  } catch (e) {
    log('scheduler: task [' + String(task && task.id) + '] user ' + key
      + ' gagal: ' + String((e && e.message) || e).slice(0, 160));
    // User harus tahu task-nya gagal, bukan diam saja.
    try {
      await sendMessage(key, 'Task terjadwal gagal dijalankan: '
        + String((e && e.message) || e).slice(0, 200));
    } catch { /* abaikan */ }
    throw e;
  }
}

async function schedulerTick() {
  try {
    const res = await runDueTasks(new Date(), { runner: runScheduledTask });
    if (res.ran.length || res.failed.length) {
      log('scheduler: ' + res.ran.length + ' task jalan, ' + res.failed.length + ' gagal');
      for (const f of res.failed) {
        log('scheduler gagal [' + String(f.id) + ']: ' + String(f.error).slice(0, 160));
      }
    }
  } catch (e) {
    log('scheduler error: ' + String((e && e.message) || e).slice(0, 160));
  }
}

// Bridge berkas berkala: kirim file baru dari drive ke user walau giliran
// cloud-nya timeout atau gagal. Tanpa ini, hasil kerja agen (CSV, ringkasan)
// tertahan di drive saja karena reply-nya tidak pernah sampai.
let fileBridgeTimer = null;
async function fileBridgeTick() {
  let profiles = [];
  try { profiles = listProfiles(); } catch (e) { return; }
  for (const p of profiles) {
    const key = String((p && p.chatId) || '');
    if (!key) continue;
    const lease = leaseForChat(key);
    const label = (lease && lease.label) || '';
    if (!label) continue;
    try {
      const token = await tokenForLabel(label);
      const n = await deliverFiles(key, token, getProfile(key).seenDriveNodes);
      if (n) log('bridge berkas: ' + n + ' file dikirim ke ' + key);
    } catch (e) { /* abaikan */ }
  }
}

function startScheduler() {
  if (schedulerTimer) return;
  schedulerTimer = setInterval(() => { schedulerTick(); }, 60000);
  if (schedulerTimer && typeof schedulerTimer.unref === 'function') schedulerTimer.unref();
  log('scheduler aktif: cek task jatuh tempo tiap 60 detik');
  if (!fileBridgeTimer) {
    fileBridgeTimer = setInterval(() => { fileBridgeTick(); }, 30000);
    if (fileBridgeTimer && typeof fileBridgeTimer.unref === 'function') fileBridgeTimer.unref();
    log('bridge berkas aktif: cek drive tiap 30 detik');
  }
  // Cek pertama menyusul boot supaya task yang jatuh tempo saat container
  // mati tetap tertangani.
  setTimeout(() => { schedulerTick(); }, 8000);
}

server.listen(CFG.port, '0.0.0.0', async () => {
  log('gibran-bot listening di :' + CFG.port + ' mode=' + CFG.mode);
  log('konteks dimuat: ' + CONTEXT.length + ' karakter | chain akun: ' + chainLabels().length);
  startScheduler();
  try {
    await setMyCommands(BOT_COMMANDS);
    log('perintah bot didaftarkan: ' + BOT_COMMANDS.length);
  } catch (e) {
    log('gagal daftar perintah: ' + String((e && e.message) || e).slice(0, 120));
  }
  // Webhook harus mengizinkan callback_query, kalau tidak tombol tidak pernah
  // sampai ke bot. Daftar ulang kalau allowed_updates masih kurang.
  try {
    const info = await getWebhookInfo();
    const allowed = (info && info.allowed_updates) || [];
    const expected = CFG.publicUrl ? CFG.publicUrl + CFG.telegram.webhookPath : '';
    const urlOk = !!expected && String((info && info.url) || '') === expected;
    if (!allowed.includes('callback_query') || !urlOk) {
      if (!expected) {
        log('PUBLIC_BASE_URL kosong -> webhook tidak didaftarkan ulang');
      } else {
        await setWebhook(expected, CFG.telegram.webhookSecret);
        log('webhook didaftarkan ulang (callback_query=' + allowed.includes('callback_query')
          + ', url_ok=' + urlOk + ') -> ' + expected);
      }
    } else {
      log('webhook siap: callback_query aktif dan URL cocok');
    }
  } catch (e) {
    log('gagal cek webhook: ' + String((e && e.message) || e).slice(0, 140));
  }
  if (CFG.mode === 'runtime-local') {
    try {
      const acc = await ensureAccount();
      log('akun aktif: ' + acc.label + ' (agent ' + acc.agentId + ')');
    } catch (e) {
      log('PERINGATAN: akun belum siap: ' + String((e && e.message) || e).slice(0, 200));
    }
  }
});

process.on('SIGTERM', () => { log('SIGTERM, keluar'); server.close(() => process.exit(0)); });
process.on('uncaughtException', (e) => log('uncaught: ' + String((e && e.stack) || e)));
process.on('unhandledRejection', (e) => log('unhandled: ' + String((e && e.stack) || e)));

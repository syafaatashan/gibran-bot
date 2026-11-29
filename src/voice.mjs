// src/voice.mjs - voice note Telegram -> instruksi agen (padanan /api/voice/dictation).
//
// Alur: Telegram kirim voice note -> bot perlu transkripsi -> agen menerima
// pesan Bahasa Indonesia yang menggabungkan hasil transkripsi dengan target
// dan lowongan milik pengguna tersebut.
//
// Isolasi: konteks yang dibangun HANYA dari profil pengguna yang sedang
// dilayani. Tidak ada data pengguna lain yang ikut terbaca.
//
// CATATAN: modul ini tidak memanggil API cloud - pemanggil (lead) yang
// menyalakan transkripsi lewat opsi 'transcriber'.
import { getProfile } from './users.mjs';

function chatKey(chatId) {
  const k = String(chatId === undefined || chatId === null ? '' : chatId).trim();
  if (!k) throw new Error('chatId wajib');
  return k;
}

// Ambil teks pertama yang terisi dari beberapa kemungkinan key.
function firstText(source, keys) {
  for (const k of keys) {
    const v = source ? source[k] : undefined;
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (Array.isArray(v) && v.length) {
      const joined = v.filter((x) => typeof x === 'string' && x.trim()).join(', ');
      if (joined.trim()) return joined.trim();
    }
  }
  return '';
}

// Target posisi yang dikejar pengguna.
export function targetOf(profile) {
  const prefs = (profile && profile.prefs) || {};
  const cv = (profile && profile.cv) || {};
  return firstText(prefs, ['target', 'posisi', 'targetRole', 'role', 'targetJobs'])
    || firstText(cv, ['target', 'posisi', 'targetRole']);
}

// Lowongan yang dikejar pengguna (lowongan, perusahaan, kata kunci).
export function openingsOf(profile) {
  const prefs = (profile && profile.prefs) || {};
  const cv = (profile && profile.cv) || {};
  return firstText(prefs, ['lowongan', 'lowonganTarget', 'jobs', 'jobTarget', 'keywords', 'perusahaan'])
    || firstText(cv, ['lowongan', 'lowonganTarget', 'jobs', 'keywords']);
}

// Susun pesan Bahasa Indonesia untuk agen dari sebuah voice note.
export function buildVoicePrompt(transcript, profile) {
  const teks = String(transcript === undefined || transcript === null ? '' : transcript).trim();
  const target = targetOf(profile);
  const lowongan = openingsOf(profile);
  const bagian = [];
  bagian.push('Pengguna mengirim voice note. Transkripsinya:');
  bagian.push('"' + (teks || '(tidak ada teks)') + '"');
  if (target) bagian.push('Target yang dikejar: ' + target + '.');
  if (lowongan) bagian.push('Lowongan yang dikejar: ' + lowongan + '.');
  bagian.push('Tafsirkan permintaan ini sebagai instruksi untuk mengerjakan lowongan di atas.');
  bagian.push('Jawab dalam Bahasa Indonesia, ringkas, dan sertakan alasan singkat jika perlu.');
  bagian.push('Gunakan HANYA data milik pengguna ini.');
  return bagian.join('\n');
}

// Terjemahkan voice note jadi instruksi untuk agen.
// - transcriber: fungsi async (input) -> teks hasil transkripsi.
// - bila transcriber tidak ada -> { ok:false, reason:'transkripsi belum tersedia' }
export async function voiceInstruction(chatId, opts = {}) {
  const key = chatKey(chatId);
  const o = opts || {};
  const transcriber = o.transcriber;
  if (typeof transcriber !== 'function') {
    return { ok: false, reason: 'transkripsi belum tersedia', chatId: key };
  }
  const input = o.audioBuffer !== undefined && o.audioBuffer !== null
    ? o.audioBuffer
    : (o.audioPath || o.audio || '');
  let text = '';
  try {
    text = await transcriber(input, {
      chatId: key,
      mimeType: o.mimeType || '',
      caption: o.caption || '',
      filename: o.filename || '',
    });
  } catch (e) {
    return {
      ok: false,
      reason: 'transkripsi gagal: ' + String((e && e.message) || e).slice(0, 160),
      chatId: key,
    };
  }
  const hasil = String(text === undefined || text === null ? '' : text).trim();
  if (!hasil) {
    return { ok: false, reason: 'transkripsi kosong', chatId: key };
  }
  const profile = getProfile(key);
  return {
    ok: true,
    chatId: key,
    text: hasil,
    prompt: buildVoicePrompt(hasil, profile),
    target: targetOf(profile),
    openings: openingsOf(profile),
  };
}

// Parse caption Telegram untuk voice note (helper murni, tanpa efek samping).
// Menghasilkan durasi (detik) dan format berkas.
export function parseVoiceCaption(caption) {
  const raw = String(caption === undefined || caption === null ? '' : caption);
  const out = {
    raw,
    durationSec: 0,
    duration: '',
    format: '',
    isVoiceNote: false,
    isVideoNote: false,
  };
  if (!raw.trim()) return out;

  // Durasi gaya mm:ss atau ss.
  const m = raw.match(/(\d{1,2}):([0-5]\d)/);
  if (m) {
    out.durationSec = Number(m[1]) * 60 + Number(m[2]);
    out.duration = m[1] + ':' + m[2];
  } else {
    const s = raw.match(/(\d{1,3})\s*(?:detik|dtk|sec|s)\b/i);
    if (s) {
      out.durationSec = Number(s[1]);
      out.duration = s[1] + ' detik';
    }
  }

  // Format berkas dari ekstensi yang disebut di caption.
  const ext = raw.match(/\.(ogg|opus|mp3|m4a|mp4|webm|wav)\b/i);
  if (ext) out.format = ext[1].toLowerCase();

  // Dua jenis voice note Telegram: voice note (suara) dan video note (bulat).
  if (/video\s*note|video_note|bulat|round\s*video/i.test(raw)) {
    out.isVideoNote = true;
    out.isVoiceNote = true;
    if (!out.format) out.format = 'video';
  } else if (/voice\s*note|voice_note|voice\s*message|suara/i.test(raw)) {
    out.isVoiceNote = true;
    if (!out.format) out.format = 'ogg';
  }
  return out;
}

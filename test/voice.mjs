// test/voice.mjs - uji voice note -> instruksi agen (OFFLINE).
//
// Yang diuji:
// - voiceInstruction dengan transcriber tiruan -> teks hasil transkripsi
// - tanpa transcriber -> { ok:false, reason:'transkripsi belum tersedia' }
// - buildVoicePrompt menggabungkan target & lowongan
// - parseVoiceCaption (helper murni)
//
// Tidak ada panggilan jaringan; transkripsi memakai fungsi tiruan.
// CATATAN: tidak ada token/secret yang dicetak.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

// Arahkan data ke folder temp SEBELUM modul diimpor.
const TMP = path.join(os.tmpdir(), 'gibran-voice-test-' + Date.now() + '-' + Math.floor(Math.random() * 100000));
process.env.MINIMAX_DATA_DIR = TMP;
process.env.BOT_DATA_DIR = TMP;
process.env.PROFILE_DIR = path.join(TMP, 'users');
fs.mkdirSync(TMP, { recursive: true });

const imp = (p) => import(pathToFileURL(p).href);
const V = await imp(ROOT + '/src/voice.mjs');
const U = await imp(ROOT + '/src/users.mjs');

const A = '111';
const B = '222';

let pass = 0; let fail = 0;
function check(name, ok, detail) {
  if (ok) pass++; else fail++;
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? ' - ' + detail : ''));
}

// Transkriber tiruan: mengembalikan teks tetap apa pun inputnya.
const fakeTranscriber = async () => 'cari lowongan data analyst di jakarta';

console.log('=== UJI VOICE NOTE ===');
console.log('folder uji: ' + TMP);

// V1 - dengan transcriber
{
  const r = await V.voiceInstruction(A, { transcriber: fakeTranscriber, audioPath: '/tmp/voice.ogg' });
  check('V1 voiceInstruction berhasil',
    r && r.ok === true && typeof r.text === 'string' && r.text.length > 0,
    r ? r.text : 'tidak ada hasil');
  check('V1b teks hasil transkripsi diteruskan',
    r.text === 'cari lowongan data analyst di jakarta', r.text);
  check('V1c prompt Bahasa Indonesia tersedia',
    typeof r.prompt === 'string' && r.prompt.length > 0 && r.prompt.includes('cari lowongan data analyst di jakarta'),
    'panjang=' + (r.prompt || '').length);
}

// V2 - tanpa transcriber
{
  const r = await V.voiceInstruction(A, {});
  check('V2 tanpa transcriber -> ok:false',
    r && r.ok === false, JSON.stringify(r));
  check('V2b reason benar',
    r.reason === 'transkripsi belum tersedia', r.reason);
}

// V2c - transcriber yang melempar -> ok:false
{
  const r = await V.voiceInstruction(A, { transcriber: async () => { throw new Error('mesin mati'); } });
  check('V2c transcriber gagal -> ok:false',
    r && r.ok === false && /gagal/.test(r.reason), r.reason);
}

// V3 - buildVoicePrompt menggabungkan target & lowongan
{
  U.patchProfile(A, { prefs: { target: 'Data Analyst', lowongan: 'Backend Engineer di Surabaya' } });
  const prof = U.getProfile(A);
  const p = V.buildVoicePrompt('cari lowongan data analyst di jakarta', prof);
  check('V3 prompt memuat target',
    p.includes('Data Analyst'), 'ada target');
  check('V3b prompt memuat lowongan',
    p.includes('Backend Engineer di Surabaya'), 'ada lowongan');
  check('V3c prompt memuat transkripsi',
    p.includes('cari lowongan data analyst di jakarta'), 'ada transkripsi');
  check('V3d prompt Bahasa Indonesia',
    /Pengguna mengirim voice note/.test(p) && /Jawab dalam Bahasa Indonesia/.test(p),
    'ok');
  check('V3e prompt tidak bocor data user lain',
    !V.buildVoicePrompt('x', prof).includes(B), 'tidak bocor');
}

// V4 - parseVoiceCaption (helper murni)
{
  const c = V.parseVoiceCaption('Voice message 1:05 .ogg');
  check('V4 caption diurai',
    c.durationSec === 65 && c.duration === '1:05' && c.format === 'ogg' && c.isVoiceNote === true,
    JSON.stringify(c));
  const v = V.parseVoiceCaption('video note 12 detik');
  check('V4b video note dikenali',
    v.isVideoNote === true && v.durationSec === 12, JSON.stringify(v));
  const k = V.parseVoiceCaption('');
  check('V4c caption kosong aman',
    k.durationSec === 0 && k.format === '', JSON.stringify(k));
}

// V5 - isolasi: profil user lain tidak dipakai
{
  // Penanda user B dibuat unik supaya tidak tertukar dengan lowongan user A.
  U.patchProfile(B, { prefs: { target: 'Rahasia-User-B-7717' } });
  const r = await V.voiceInstruction(A, { transcriber: fakeTranscriber });
  check('V5 prompt hanya pakai data user sendiri',
    r.prompt.includes('Data Analyst') && !r.prompt.includes('Rahasia-User-B-7717'),
    'hanya data user A');
}

// V6 - folder uji dibersihkan
{
  fs.rmSync(TMP, { recursive: true, force: true });
  check('V6 folder uji dibersihkan', !fs.existsSync(TMP), TMP);
}

console.log('');
console.log('=== RINGKASAN: ' + pass + ' pass, ' + fail + ' fail ===');
process.exit(fail ? 1 : 0);

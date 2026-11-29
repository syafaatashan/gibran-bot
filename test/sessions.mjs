// test/sessions.mjs - uji daftar & reset sesi per pengguna (OFFLINE).
//
// Yang diuji:
// - listSessions hanya memuat sesi milik user itu
// - resetSession menandai flag (dan flag-nya bertahan di disk)
// - sessionSummary memuat label akun
//
// Store memakai modul asli src/store.mjs dengan folder data sementara,
// sehingga volume produksi (/data) tidak disentuh.
// CATATAN: tidak ada token/secret yang dicetak.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

// Arahkan data ke folder temp SEBELUM modul diimpor (config dibaca saat import).
const TMP = path.join(os.tmpdir(), 'gibran-sessions-test-' + Date.now() + '-' + Math.floor(Math.random() * 100000));
process.env.MINIMAX_DATA_DIR = TMP;
process.env.BOT_DATA_DIR = TMP;
process.env.PROFILE_DIR = path.join(TMP, 'users');
fs.mkdirSync(TMP, { recursive: true });

const imp = (p) => import(pathToFileURL(p).href);
const S = await imp(ROOT + '/src/sessions.mjs');
const Store = await imp(ROOT + '/src/store.mjs');
const U = await imp(ROOT + '/src/users.mjs');

const A = '111';
const B = '222';

let pass = 0; let fail = 0;
function check(name, ok, detail) {
  if (ok) pass++; else fail++;
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? ' - ' + detail : ''));
}

console.log('=== UJI SESI PER PENGGUNA ===');
console.log('folder uji: ' + TMP);

// Seed dua sesi, satu milik tiap user.
Store.setSession(A, { sessionId: 'sess-a-111', label: 'Akun Uji 1000', agentId: 'agent-a', owner: 'Akun Uji 1000' });
Store.setSession(B, { sessionId: 'sess-b-222', label: 'Akun Uji 1001', agentId: 'agent-b', owner: 'Akun Uji 1001' });

// S1 - listSessions hanya sesi user itu
{
  const la = S.listSessions(A);
  const lb = S.listSessions(B);
  check('S1 listSessions hanya sesi user itu',
    la.length === 1 && lb.length === 1
    && la[0].id === 'sess-a-111' && lb[0].id === 'sess-b-222'
    && !JSON.stringify(la).includes('sess-b-222')
    && !JSON.stringify(lb).includes('sess-a-111'),
    'A=' + la.map((x) => x.id).join(',') + ' | B=' + lb.map((x) => x.id).join(','));
  check('S1b bentuk entri sesuai kontrak',
    la.length > 0 && ['id', 'accountLabel', 'updatedAt', 'turns'].every((k) => k in la[0]),
    Object.keys(la[0] || {}).join(','));
  check('S1c label akun per user benar',
    la[0].accountLabel === 'Akun Uji 1000' && lb[0].accountLabel === 'Akun Uji 1001',
    la[0].accountLabel + ' / ' + lb[0].accountLabel);
}

// S1d - user tanpa sesi tidak error
{
  const l = S.listSessions('999');
  check('S1d user tanpa sesi -> daftar kosong', Array.isArray(l) && l.length === 0, 'panjang ' + l.length);
}

// S1e - store tiruan bisa di-inject
{
  const fake = {
    getSession(chatId) {
      return chatId === A
        ? { sessionId: 'fake-1', label: 'Akun Fake', updatedAt: 1700000000000, turns: 4 }
        : null;
    },
  };
  const l = S.listSessions(A, { store: fake });
  check('S1e store tiruan dipakai',
    l.length === 1 && l[0].id === 'fake-1' && l[0].turns === 4 && l[0].accountLabel === 'Akun Fake',
    l[0] ? (l[0].id + '/' + l[0].turns + '/' + l[0].accountLabel) : 'kosong');
}

// S2 - resetSession menandai flag
{
  const r = S.resetSession(A);
  check('S2 resetSession mengembalikan ok+reason',
    r && r.ok === true && typeof r.reason === 'string' && r.reason.length > 0,
    r ? r.reason : 'tidak ada hasil');
  check('S2b flag reset terpasang di profil',
    S.isResetRequested(A) === true, 'isResetRequested=' + S.isResetRequested(A));
  check('S2c flag tidak bocor ke user lain',
    S.isResetRequested(B) === false, 'isResetRequested(B)=' + S.isResetRequested(B));
  const raw = JSON.parse(fs.readFileSync(path.join(TMP, 'users', A, 'profile.json'), 'utf8'));
  check('S2d flag bertahan di disk',
    raw.prefs && raw.prefs.resetRequested === true, 'prefs=' + JSON.stringify(raw.prefs));
  S.clearResetRequest(A);
  check('S2e flag bisa dibersihkan', S.isResetRequested(A) === false, 'ok');
}

// S3 - sessionSummary memuat label akun
{
  const s = S.sessionSummary(A);
  check('S3 ringkasan memuat label akun',
    typeof s === 'string' && s.includes('Akun Uji 1000'), s);
  check('S3b ringkasan menyebut giliran',
    /giliran/i.test(s), s);
  const kosong = S.sessionSummary('999');
  check('S3c ringkasan tanpa sesi ditangani',
    typeof kosong === 'string' && kosong.length > 0, kosong);
}

// S4 - ringkasan tanpa bocor data user lain
{
  const s = S.sessionSummary(A);
  check('S4 ringkasan tidak bocor sesi user lain',
    !s.includes('sess-b-222') && !s.includes('Akun Uji 1001'), s);
}

// S5 - folder uji dibersihkan
{
  fs.rmSync(TMP, { recursive: true, force: true });
  check('S5 folder uji dibersihkan', !fs.existsSync(TMP), TMP);
}

console.log('');
console.log('=== RINGKASAN: ' + pass + ' pass, ' + fail + ' fail ===');
process.exit(fail ? 1 : 0);

// test/saved.mjs - uji bookmark lowongan per pengguna.
//
// Yang diuji: simpan, duplikat URL ditolak, hapus, filter q/status, isSaved,
// dan isolasi antar user (user A tidak melihat bookmark user B).
// Offline penuh: folder temp, tanpa jaringan.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = path.join(os.tmpdir(), 'gibran-saved-test-' + Date.now() + '-' + Math.floor(Math.random() * 100000));
process.env.PROFILE_DIR = path.join(TMP, 'users');
process.env.MINIMAX_DATA_DIR = TMP;
process.env.BOT_DATA_DIR = TMP;
fs.mkdirSync(path.join(TMP, 'users'), { recursive: true });

const S = await import(pathToFileURL(path.join(ROOT, 'src', 'saved.mjs')).href);

const A = '111';
const B = '222';

let pass = 0; let fail = 0;
function check(name, ok, detail) {
  if (ok) pass++; else fail++;
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? ' - ' + detail : ''));
}

console.log('=== UJI SAVED ITEMS PER PENGGUNA ===');
console.log('folder uji: ' + TMP);

// S1 - simpan bookmark
{
  const res = S.saveItem(A, {
    company: 'Tokopedia', role: 'Frontend Engineer',
    url: 'https://jobs.test/tokopedia-1', note: ' Cocok dengan profilku',
  });
  check('S1 simpan bookmark', res.ok === true && !!res.item, JSON.stringify(res.reason || ''));
  check('S1b isi bookmark lengkap', res.item.company === 'Tokopedia' && res.item.role === 'Frontend Engineer'
    && res.item.url === 'https://jobs.test/tokopedia-1' && res.item.note === 'Cocok dengan profilku'
    && !!res.item.id && !!res.item.savedAt,
    JSON.stringify(res.item));
  check('S1c daftar berisi 1', S.listSaved(A).length === 1, 'jumlah=' + S.listSaved(A).length);
}

// S2 - duplikat URL ditolak
{
  const dup = S.saveItem(A, { company: 'Tokopedia PT', role: 'FE', url: 'https://jobs.test/tokopedia-1' });
  check('S2 duplikat URL ditolak', dup.ok === false && dup.reason === 'sudah disimpan', dup.reason);
  const dup2 = S.saveItem(A, { company: 'X', role: 'Y', url: 'HTTPS://JOBS.TEST/TOKOPEDIA-1/' });
  check('S2b duplikat dengan huruf besar/slash akhir ditolak', dup2.ok === false && dup2.reason === 'sudah disimpan', dup2.reason);
  check('S2c jumlah tidak bertambah', S.listSaved(A).length === 1, 'jumlah=' + S.listSaved(A).length);
}

// S3 - isSaved
{
  check('S3 isSaved benar untuk url tersimpan', S.isSaved(A, 'https://jobs.test/tokopedia-1') === true, 'cek');
  check('S3b isSaved false untuk url lain', S.isSaved(A, 'https://jobs.test/lain') === false, 'cek');
  check('S3c isSaved milik user lain', S.isSaved(B, 'https://jobs.test/tokopedia-1') === false, 'cek');
}

// S4 - simpan beberapa item + filter
{
  S.saveItem(A, { company: 'Gojek', role: 'Backend Engineer', url: 'https://jobs.test/gojek-2', status: 'applied' });
  S.saveItem(A, { company: 'Bukalapak', role: 'Data Analyst', url: 'https://jobs.test/bukalapak-3', note: 'SQL' });
  check('S4 tiga item tersimpan', S.listSaved(A).length === 3, 'jumlah=' + S.listSaved(A).length);
  check('S4b filter q (company)', S.listSaved(A, { q: 'gojek' }).length === 1, 'hasil=' + S.listSaved(A, { q: 'gojek' }).length);
  check('S4c filter q (note)', S.listSaved(A, { q: 'sql' }).length === 1, 'hasil=' + S.listSaved(A, { q: 'sql' }).length);
  check('S4d filter status', S.listSaved(A, { status: 'applied' }).length === 1, 'hasil=' + S.listSaved(A, { status: 'applied' }).length);
  check('S4e filter status default (saved)', S.listSaved(A, { status: 'saved' }).length === 2,
    'hasil=' + S.listSaved(A, { status: 'saved' }).length);
}

// S5 - hapus
{
  const target = S.listSaved(A)[0];
  const res = S.removeSaved(A, target.id);
  check('S5 hapus bookmark', res.ok === true && !!res.removed && res.removed.id === target.id,
    JSON.stringify(res.removed || null));
  check('S5b jumlah berkurang', S.listSaved(A).length === 2, 'jumlah=' + S.listSaved(A).length);
  const again = S.removeSaved(A, target.id);
  check('S5c hapus id yang tidak ada', again.ok === false && again.removed === null, 'ok=' + again.ok);
}

// S6 - ISOLASI antar user
{
  check('S6 user lain tidak melihat bookmark user ini', S.listSaved(B).length === 0, 'jumlah=' + S.listSaved(B).length);
  S.saveItem(B, { company: 'Milik B', role: 'Rahasia', url: 'https://jobs.test/milik-b' });
  check('S6b simpan user B terpisah', S.listSaved(B).length === 1 && S.listSaved(A).length === 2,
    'A=' + S.listSaved(A).length + ' B=' + S.listSaved(B).length);
  check('S6c user A tidak melihat item user B',
    !S.listSaved(A).some((x) => x.company === 'Milik B'), 'aman');
  S.removeSaved(A, S.listSaved(A)[0].id);
  check('S6d hapus user A tidak mengubah user B', S.listSaved(B).length === 1, 'jumlah=' + S.listSaved(B).length);
}

// S7 - input tidak valid
{
  const bad = S.saveItem(A, {});
  check('S7 item kosong ditolak', bad.ok === false && !!bad.reason, bad.reason);
}

// S8 - state benar-benar ada di file profil
{
  const raw = JSON.parse(fs.readFileSync(path.join(TMP, 'users', A, 'profile.json'), 'utf8'));
  const items = (raw.prefs && raw.prefs.savedItems) || raw.savedItems || [];
  check('S8 bookmark tersimpan di profil user', Array.isArray(items) && items.length === 1, 'jumlah=' + items.length);
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log('');
console.log('=== RINGKASAN SAVED: ' + pass + ' pass, ' + fail + ' fail ===');
process.exit(fail ? 1 : 0);

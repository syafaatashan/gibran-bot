// test/ideas.mjs - uji kartu ide per pengguna.
//
// Yang diuji: tambah, ubah, hapus, reset, filter q/tag, dan isolasi antar user.
// Offline penuh: folder temp, tanpa jaringan.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = path.join(os.tmpdir(), 'gibran-ideas-test-' + Date.now() + '-' + Math.floor(Math.random() * 100000));
process.env.PROFILE_DIR = path.join(TMP, 'users');
process.env.MINIMAX_DATA_DIR = TMP;
process.env.BOT_DATA_DIR = TMP;
fs.mkdirSync(path.join(TMP, 'users'), { recursive: true });

const I = await import(pathToFileURL(path.join(ROOT, 'src', 'ideas.mjs')).href);

const A = '111';
const B = '222';

let pass = 0; let fail = 0;
function check(name, ok, detail) {
  if (ok) pass++; else fail++;
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? ' - ' + detail : ''));
}

console.log('=== UJI IDE CARDS PER PENGGUNA ===');
console.log('folder uji: ' + TMP);

// I1 - tambah ide
{
  const res = I.addIdea(A, {
    title: 'Backend Engineer di Gojek', company: 'Gojek',
    url: 'https://careers.test/gojek', note: 'Min 5 tahun Node.js', tags: ['Remote', 'nodejs', 'remote'],
  });
  check('I1 tambah ide', res.ok === true && !!res.idea, JSON.stringify(res.reason || ''));
  check('I1b isi ide lengkap', res.idea.title === 'Backend Engineer di Gojek' && res.idea.company === 'Gojek'
    && res.idea.url === 'https://careers.test/gojek' && res.idea.note === 'Min 5 tahun Node.js'
    && !!res.idea.id && !!res.idea.createdAt,
    JSON.stringify(res.idea));
  check('I1c tag dinormalisasi (lowercase, tanpa duplikat)',
    JSON.stringify(res.idea.tags) === JSON.stringify(['remote', 'nodejs']),
    JSON.stringify(res.idea.tags));
}

// I2 - judul wajib
{
  const bad = I.addIdea(A, { company: 'Tanpa Judul' });
  check('I2 ide tanpa judul ditolak', bad.ok === false && bad.reason === 'judul ide wajib', bad.reason);
  const bad2 = I.addIdea(A, {});
  check('I2b input kosong ditolak', bad2.ok === false, bad2.reason);
}

// I3 - tambah beberapa ide + filter
{
  I.addIdea(A, {
    title: 'Data Analyst di Bukalapak', company: 'Bukalapak',
    url: 'https://careers.test/bukalapak', tags: ['onsite', 'sql'],
  });
  I.addIdea(A, {
    title: 'Mobile Engineer di Traveloka', company: 'Traveloka',
    url: 'https://careers.test/traveloka', tags: ['flutter'],
  });
  check('I3 tiga ide tersimpan', I.listIdeas(A).length === 3, 'jumlah=' + I.listIdeas(A).length);
  check('I3b filter tag', I.listIdeas(A, { tag: 'flutter' }).length === 1,
    'hasil=' + I.listIdeas(A, { tag: 'flutter' }).length);
  check('I3c filter q (judul)', I.listIdeas(A, { q: 'data analyst' }).length === 1,
    'hasil=' + I.listIdeas(A, { q: 'data analyst' }).length);
  check('I3d filter q (perusahaan)', I.listIdeas(A, { q: 'traveloka' }).length === 1,
    'hasil=' + I.listIdeas(A, { q: 'traveloka' }).length);
  check('I3e filter tag yang tidak ada', I.listIdeas(A, { tag: 'tidak-ada' }).length === 0,
    'hasil=' + I.listIdeas(A, { tag: 'tidak-ada' }).length);
}

// I4 - ubah ide
{
  const target = I.listIdeas(A)[0];
  const res = I.updateIdea(A, target.id, { title: 'Judul Baru', tags: ['priority'], note: 'catatan baru' });
  check('I4 ubah ide', res.ok === true && res.idea.title === 'Judul Baru'
    && JSON.stringify(res.idea.tags) === JSON.stringify(['priority'])
    && res.idea.note === 'catatan baru',
    JSON.stringify(res.idea));
  check('I4b id tidak berubah saat update', res.idea.id === target.id, res.idea.id);
  check('I4c field lain tetap', res.idea.company === target.company, res.idea.company);
  const bad = I.updateIdea(A, 'tidak-ada', { title: 'x' });
  check('I4d update id tak dikenal', bad.ok === false && bad.reason === 'ide tidak ditemukan', bad.reason);
}

// I5 - hapus ide
{
  const target = I.listIdeas(A)[0];
  const res = I.removeIdea(A, target.id);
  check('I5 hapus ide', res.ok === true && !!res.removed && res.removed.id === target.id,
    JSON.stringify(res.removed || null));
  check('I5b jumlah berkurang', I.listIdeas(A).length === 2, 'jumlah=' + I.listIdeas(A).length);
  const bad = I.removeIdea(A, target.id);
  check('I5c hapus id tak dikenal', bad.ok === false && bad.removed === null, 'ok=' + bad.ok);
}

// I6 - ISOLASI antar user
{
  check('I6 user lain tidak melihat ide user ini', I.listIdeas(B).length === 0, 'jumlah=' + I.listIdeas(B).length);
  I.addIdea(B, { title: 'Ide Milik B', company: 'Rahasia', tags: ['rahasia'] });
  check('I6b simpan user B terpisah', I.listIdeas(B).length === 1 && I.listIdeas(A).length === 2,
    'A=' + I.listIdeas(A).length + ' B=' + I.listIdeas(B).length);
  check('I6c user A tidak melihat ide user B', !I.listIdeas(A).some((x) => x.title === 'Ide Milik B'), 'aman');
}

// I7 - reset ide
{
  const res = I.resetIdeas(A);
  check('I7 reset mengosongkan daftar', res.ok === true && res.count === 0 && res.removed === 2,
    'removed=' + res.removed);
  check('I7b daftar user A kosong', I.listIdeas(A).length === 0, 'jumlah=' + I.listIdeas(A).length);
  check('I7c reset tidak menyentuh user lain', I.listIdeas(B).length === 1, 'jumlah=' + I.listIdeas(B).length);
}

// I8 - state benar-benar ada di file profil
{
  const raw = JSON.parse(fs.readFileSync(path.join(TMP, 'users', '111', 'profile.json'), 'utf8'));
  const ideas = (raw.prefs && raw.prefs.ideas) || raw.ideas || [];
  check('I8 ide tersimpan di profil user', Array.isArray(ideas) && ideas.length === 0, 'jumlah=' + ideas.length);
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log('');
console.log('=== RINGKASAN IDEAS: ' + pass + ' pass, ' + fail + ' fail ===');
process.exit(fail ? 1 : 0);

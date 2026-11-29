// test/memory.mjs - uji memori per pengguna (IDENTITAS.md per VM) (OFFLINE).
//
// Yang diuji:
// - tulis / baca / tambah / bersihkan
// - batas 4000 karakter
// - memoryBlock memuat identitas + aturan isolasi
// - dua user tidak saling membaca
//
// Semua folder data uji dibuat di folder temp; volume produksi tidak disentuh.
// CATATAN: tidak ada token/secret yang dicetak.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

// Arahkan data ke folder temp SEBELUM modul diimpor (config dibaca saat import).
const TMP = path.join(os.tmpdir(), 'gibran-memory-test-' + Date.now() + '-' + Math.floor(Math.random() * 100000));
process.env.MINIMAX_DATA_DIR = TMP;
process.env.BOT_DATA_DIR = TMP;
process.env.PROFILE_DIR = path.join(TMP, 'users');
fs.mkdirSync(TMP, { recursive: true });

const imp = (p) => import(pathToFileURL(p).href);
const M = await imp(ROOT + '/src/memory.mjs');

const A = '111';
const B = '222';

let pass = 0; let fail = 0;
function check(name, ok, detail) {
  if (ok) pass++; else fail++;
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? ' - ' + detail : ''));
}

console.log('=== UJI MEMORI PER PENGGUNA ===');
console.log('folder uji: ' + TMP);

// M1 - path per user
{
  const p = M.memoryPath(A);
  check('M1 path memori per user',
    p.endsWith(path.join('users', A, 'IDENTITAS.md')) && p !== M.memoryPath(B),
    p);
}

// M2 - tulis lalu baca
{
  const r = M.writeMemory(A, 'Nama: Siti Aminah\nEmail: siti@contoh.test\nTarget: Data Analyst');
  check('M2 tulis memori ok', r && r.ok === true && r.bytes > 0, 'bytes=' + (r && r.bytes));
  const isi = M.readMemory(A);
  check('M2b baca isi sesuai',
    isi.includes('Siti Aminah') && isi.includes('siti@contoh.test'), isi.split('\n')[0]);
}

// M3 - append menambah baris tanpa menimpa
{
  const sebelum = M.readMemory(A);
  const r = M.appendMemory(A, 'Lowongan: Backend Engineer');
  const sesudah = M.readMemory(A);
  check('M3 append menambah baris',
    sesudah.includes('Backend Engineer') && sesudah.length > sebelum.length,
    'tambahan=' + (r && r.bytes) + ' byte');
  check('M3b append tidak menimpa isi lama',
    sesudah.includes('Siti Aminah') && sesudah.includes('Target: Data Analyst'),
    'isi lama masih ada');
  check('M3c baris append bertimestamp',
    /-\s*\[\d{4}-\d{2}-\d{2}T/.test(sesudah), sesudah.split('\n').pop());
}

// M4 - batas 4000 karakter
{
  const panjang = 'x'.repeat(6000);
  const r = M.writeMemory(A, panjang);
  const isi = M.readMemory(A);
  check('M4 isi dipotong ke 4000 karakter',
    isi.length === 4000 && r.truncated === true, 'panjang=' + isi.length);
  check('M4b append juga menaati batas',
    (() => {
      for (let i = 0; i < 60; i++) M.appendMemory(A, 'baris panjang ' + 'y'.repeat(120));
      return M.readMemory(A).length <= 4000;
    })(),
    'panjang=' + M.readMemory(A).length);
}

// M5 - memoryBlock memuat identitas + aturan isolasi
{
  M.writeMemory(A, 'Nama: Siti Aminah\nTarget: Data Analyst');
  const blk = M.memoryBlock(A);
  check('M5 block memuat isi identitas',
    blk.includes('Siti Aminah') && blk.includes('Data Analyst'), 'panjang=' + blk.length);
  check('M5b block memuat aturan isolasi',
    blk.includes(A) && /HANYA fakta milik pengguna ini/.test(blk) && /data pengguna lain/.test(blk),
    'ok');
}

// M6 - dua user tidak saling membaca
{
  M.writeMemory(B, 'Nama: Budi Santoso\nTarget: Backend Engineer');
  const a = M.readMemory(A);
  const b = M.readMemory(B);
  check('M6 dua user punya isi terpisah',
    a.includes('Siti Aminah') && !a.includes('Budi Santoso')
    && b.includes('Budi Santoso') && !b.includes('Siti Aminah'),
    'terpisah');
  check('M6b file terpisah di disk',
    fs.existsSync(M.memoryPath(A)) && fs.existsSync(M.memoryPath(B))
    && M.memoryPath(A) !== M.memoryPath(B),
    'dua file berbeda');
  check('M6c block user lain tidak bocor',
    !M.memoryBlock(A).includes('Budi Santoso')
    && !M.memoryBlock(B).includes('Siti Aminah'),
    'tidak bocor');
}

// M7 - bersihkan
{
  const r = M.clearMemory(A);
  check('M7 clearMemory mengosongkan isi',
    r && r.ok === true && M.readMemory(A).trim() === '', 'kosong=' + (M.readMemory(A).trim() === ''));
  check('M7b isi user lain tetap ada',
    M.readMemory(B).includes('Budi Santoso'), 'B tetap ada');
}

// M8 - folder uji dibersihkan
{
  fs.rmSync(TMP, { recursive: true, force: true });
  check('M8 folder uji dibersihkan', !fs.existsSync(TMP), TMP);
}

console.log('');
console.log('=== RINGKASAN: ' + pass + ' pass, ' + fail + ' fail ===');
process.exit(fail ? 1 : 0);

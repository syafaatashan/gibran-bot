// test/tasks.mjs - uji offline modul task terjadwal (tanpa jaringan, tanpa cloud).
//
// Semua waktu di bawah fiktif dan deterministik. Folder data uji dibuat di
// folder temp; folder produksi (/data) tidak disentuh.
// CATATAN: tidak ada token/secret yang dicetak.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

// Arahkan data ke folder temp SEBELUM modul diimpor (config dibaca saat import).
const TMP = path.join(os.tmpdir(), 'gibran-tasks-test-' + Date.now() + '-' + Math.floor(Math.random() * 100000));
process.env.PROFILE_DIR = TMP;
process.env.MINIMAX_DATA_DIR = TMP;
process.env.BOT_DATA_DIR = TMP;
process.env.MINIMAX_TIMEZONE = 'Asia/Makassar';
fs.mkdirSync(TMP, { recursive: true });

const imp = (p) => import(pathToFileURL(p).href);
const T = await imp(ROOT + '/src/tasks.mjs');

const A = '901';
const B = '902';

let pass = 0; let fail = 0;
function check(name, ok, detail) {
  if (ok) pass++; else fail++;
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? ' - ' + detail : ''));
}
function throws(fn) {
  try { fn(); return false; } catch { return true; }
}

console.log('=== UJI TASK TERJADWAL ===');
console.log('folder uji: ' + TMP);
console.log('zona waktu: Asia/Makassar (UTC+8)');

// Acuan waktu fiktif: 2026-11-29 = Minggu.
check('T0 hari acuan adalah Minggu', new Date(Date.UTC(2026, 10, 29)).getUTCDay() === 0,
  'getUTCDay=' + new Date(Date.UTC(2026, 10, 29)).getUTCDay());

// --- T1 addTask valid --------------------------------------------------
const t1 = T.addTask(A, {
  type: 'scan', label: 'Scan pagi', hour: 9, minute: 0, weekday: -1,
  now: '2026-11-29T00:00:00Z',
});
check('T1 addTask menghasilkan task lengkap', !!t1.id && t1.type === 'scan'
  && t1.hour === 9 && t1.minute === 0 && t1.weekday === -1 && t1.enabled === true
  && t1.label === 'Scan pagi' && !!t1.createdAt && !!t1.nextRunAt, JSON.stringify(t1));
check('T1b nextRunAt dihitung di zona waktu lokal', t1.nextRunAt === '2026-11-29T01:00:00.000Z',
  t1.nextRunAt + ' (09:00 lokal = 01:00Z)');

// --- T2 validasi -------------------------------------------------------
check('T2 hour 24 ditolak', throws(() => T.addTask(A, { type: 'scan', hour: 24, minute: 0 })));
check('T2b hour -1 ditolak', throws(() => T.addTask(A, { type: 'scan', hour: -1, minute: 0 })));
check('T2c minute 60 ditolak', throws(() => T.addTask(A, { type: 'scan', hour: 9, minute: 60 })));
check('T2d weekday 7 ditolak', throws(() => T.addTask(A, { type: 'scan', hour: 9, minute: 0, weekday: 7 })));
check('T2e weekday -2 ditolak', throws(() => T.addTask(A, { type: 'scan', hour: 9, minute: 0, weekday: -2 })));
check('T2f type tak sah ditolak', throws(() => T.addTask(A, { type: 'gila', hour: 9, minute: 0 })));
check('T2g hour bukan bulat ditolak', throws(() => T.addTask(A, { type: 'scan', hour: 9.5, minute: 0 })));
check('T2h task gagal tidak tersimpan', T.listTasks(A).length === 1, T.listTasks(A).length + ' task');

// --- T3 nextRunAt harian ----------------------------------------------
const daily = { type: 'scan', hour: 9, minute: 0, weekday: -1 };
check('T3 harian: hari ini kalau belum lewat',
  T.nextRunAt(daily, new Date('2026-11-29T00:00:00Z')).toISOString() === '2026-11-29T01:00:00.000Z',
  T.nextRunAt(daily, new Date('2026-11-29T00:00:00Z')).toISOString());
check('T3b harian: besok kalau jamnya sudah lewat',
  T.nextRunAt(daily, new Date('2026-11-29T02:00:00Z')).toISOString() === '2026-11-30T01:00:00.000Z',
  T.nextRunAt(daily, new Date('2026-11-29T02:00:00Z')).toISOString());

// --- T4 nextRunAt mingguan --------------------------------------------
const weeklyWed = { type: 'summary', hour: 8, minute: 30, weekday: 3 };
check('T4 mingguan: lompat ke hari yang diminta',
  T.nextRunAt(weeklyWed, new Date('2026-11-29T00:00:00Z')).toISOString() === '2026-12-02T00:30:00.000Z',
  T.nextRunAt(weeklyWed, new Date('2026-11-29T00:00:00Z')).toISOString());
const weeklySun = { type: 'summary', hour: 9, minute: 0, weekday: 0 };
check('T4b mingguan: hari sama sebelum jam',
  T.nextRunAt(weeklySun, new Date('2026-11-29T00:00:00Z')).toISOString() === '2026-11-29T01:00:00.000Z',
  T.nextRunAt(weeklySun, new Date('2026-11-29T00:00:00Z')).toISOString());
check('T4c mingguan: hari sama setelah jam -> seminggu',
  T.nextRunAt(weeklySun, new Date('2026-11-29T02:00:00Z')).toISOString() === '2026-12-06T01:00:00.000Z',
  T.nextRunAt(weeklySun, new Date('2026-11-29T02:00:00Z')).toISOString());

// --- T5 dueTasks --------------------------------------------------------
const due = T.dueTasks(new Date('2026-11-29T01:00:00Z'), [A]);
check('T5 dueTasks mengembalikan task jatuh tempo', due.length === 1
  && due[0].userKey === A && due[0].task.id === t1.id,
  JSON.stringify(due.map((d) => d.userKey + ':' + d.task.id)));
check('T5b belum jatuh tempo tidak dikembalikan',
  T.dueTasks(new Date('2026-11-29T00:59:00Z'), [A]).length === 0);
check('T5c dueTasks menerima daftar objek profil',
  T.dueTasks(new Date('2026-11-29T01:00:00Z'), [{ chatId: A }]).length === 1);
const mapUsers = {};
mapUsers[A] = { chatId: A };
check('T5d dueTasks menerima map chatId -> profil',
  T.dueTasks(new Date('2026-11-29T01:00:00Z'), mapUsers).length === 1);

// --- T6 runDueTasks -----------------------------------------------------
const calls = [];
const res = await T.runDueTasks(new Date('2026-11-29T01:00:00Z'), {
  users: [A],
  runner: async (userKey, task) => {
    calls.push({ userKey: userKey, id: task.id });
    return 'selesai';
  },
});
check('T6 runner dipanggil dengan userKey dan task', calls.length === 1
  && calls[0].userKey === A && calls[0].id === t1.id, JSON.stringify(calls));
check('T6b ringkasan ran terisi', res.ran.length === 1 && res.failed.length === 0
  && res.ran[0].userKey === A, JSON.stringify(res.ran));
const marked = T.listTasks(A).find((t) => t.id === t1.id);
check('T6c markRan mengisi lastRunAt', marked.lastRunAt === '2026-11-29T01:00:00.000Z', marked.lastRunAt);
check('T6d jadwal berikutnya digeser ke besok', marked.nextRunAt === '2026-11-30T01:00:00.000Z', marked.nextRunAt);

// --- T7 markRan manual --------------------------------------------------
const t2 = T.addTask(A, { type: 'summary', hour: 7, minute: 0, weekday: -1, now: '2026-11-29T00:00:00Z' });
const m2 = T.markRan(A, t2.id, new Date('2026-11-29T01:00:00Z'));
// 07:00 lokal pada 2026-11-30 = 2026-11-29T23:00Z (UTC+8).
check('T7 markRan menggeser jadwal berikutnya', m2.nextRunAt === '2026-11-29T23:00:00.000Z', m2.nextRunAt);
check('T7b markRan mengisi lastRunAt', m2.lastRunAt === '2026-11-29T01:00:00.000Z', m2.lastRunAt);

// --- T8 isolasi antar user ---------------------------------------------
const ta = T.addTask(A, { type: 'scan', hour: 6, minute: 0, weekday: -1, now: '2026-11-29T00:00:00Z' });
const tb = T.addTask(B, { type: 'scan', hour: 11, minute: 0, weekday: -1, now: '2026-11-29T00:00:00Z' });
const la = T.listTasks(A);
const lb = T.listTasks(B);
check('T8 user A punya 3 task', la.length === 3, la.length + ' task');
check('T8b user B punya 1 task', lb.length === 1, lb.length + ' task');
check('T8c task user lain tidak terlihat',
  !la.some((t) => t.id === tb.id) && !lb.some((t) => t.id === ta.id));
check('T8d file profil terpisah',
  fs.existsSync(path.join(TMP, A, 'profile.json')) && fs.existsSync(path.join(TMP, B, 'profile.json')));

// --- T9 toggleTask -------------------------------------------------------
const off = T.toggleTask(A, ta.id, false);
check('T9 toggleTask menonaktifkan', off.enabled === false);
check('T9b task nonaktif tidak jatuh tempo',
  !T.dueTasks(new Date('2026-12-01T00:00:00Z'), [A]).some((d) => d.task.id === ta.id));
const on = T.toggleTask(A, ta.id);
check('T9c toggleTask tanpa argumen membalik status', on.enabled === true);
check('T9d toggleTask id tak ada error', throws(() => T.toggleTask(A, 't_tidak_ada', true)));

// --- T10 removeTask ------------------------------------------------------
check('T10 removeTask menghapus task', T.removeTask(A, ta.id) === true);
check('T10b removeTask id tak ada mengembalikan false', T.removeTask(A, 't_tidak_ada') === false);
check('T10c jumlah task user A berkurang', T.listTasks(A).length === 2, T.listTasks(A).length + ' task');

// --- T11 updateTask ------------------------------------------------------
const upd = T.updateTask(A, t1.id, { hour: 10, minute: 15, weekday: 2 });
check('T11 updateTask mengganti jadwal', upd.hour === 10 && upd.minute === 15 && upd.weekday === 2,
  JSON.stringify({ h: upd.hour, m: upd.minute, w: upd.weekday }));
check('T11b nextRunAt dihitung ulang', !!upd.nextRunAt && upd.nextRunAt !== t1.nextRunAt, upd.nextRunAt);
check('T11c updateTask id tak ada error', throws(() => T.updateTask(A, 't_x', { hour: 1 })));
check('T11d updateTask hour tak sah error', throws(() => T.updateTask(A, t1.id, { hour: 24 })));

// --- T12 runner tidak tersedia ------------------------------------------
const tNoRunner = T.addTask(A, { type: 'scan', hour: 9, minute: 0, weekday: -1, now: '2026-11-29T00:00:00Z' });
const resNoRunner = await T.runDueTasks(new Date('2026-11-29T01:00:00Z'), { users: [A] });
check('T12 tanpa runner dicatat di failed', resNoRunner.failed.length === 1
  && resNoRunner.ran.length === 0
  && resNoRunner.failed[0].id === tNoRunner.id
  && /runner tidak tersedia/.test(resNoRunner.failed[0].error), JSON.stringify(resNoRunner.failed));
check('T12b tanpa runner jadwal dibiarkan apa adanya',
  T.listTasks(A).find((t) => t.id === tNoRunner.id).nextRunAt === '2026-11-29T01:00:00.000Z',
  T.listTasks(A).find((t) => t.id === tNoRunner.id).nextRunAt);

// --- T13 runner melempar error ------------------------------------------
const tFail = T.addTask(A, { type: 'scan', hour: 9, minute: 0, weekday: -1, now: '2026-11-29T00:00:00Z' });
const resFail = await T.runDueTasks(new Date('2026-11-29T01:00:00Z'), {
  users: [A],
  runner: async () => { throw new Error('kegagalan tiruan'); },
});
check('T13 kegagalan runner masuk daftar failed',
  resFail.failed.some((f) => f.id === tFail.id && /kegagalan tiruan/.test(f.error)),
  JSON.stringify(resFail.failed));

// --- T14 daftar task ---------------------------------------------
check('T14 describeTask Bahasa Indonesia',
  /setiap hari/.test(T.describeTask(t1)) && /09:00/.test(T.describeTask(t1)),
  T.describeTask(t1));

// --- T15 bersihkan folder uji --------------------------------------------
fs.rmSync(TMP, { recursive: true, force: true });
check('T15 folder uji dibersihkan', !fs.existsSync(TMP), TMP);

console.log('');
console.log('=== RINGKASAN: ' + pass + ' pass, ' + fail + ' fail ===');
process.exit(fail ? 1 : 0);

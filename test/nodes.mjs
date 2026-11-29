// test/nodes.mjs - uji pairing perangkat per pengguna (OFFLINE).
//
// Yang diuji:
// - register / list / rename / heartbeat / unpair
// - token unik antar node
// - nodeByToken menemukan node
// - dua user tidak saling melihat node
//
// Data profil disimpan di folder temp; volume produksi tidak disentuh.
// CATATAN: token TIDAK pernah dicetak - hanya panjang & keunikannya yang dicek.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

// Arahkan data ke folder temp SEBELUM modul diimpor.
const TMP = path.join(os.tmpdir(), 'gibran-nodes-test-' + Date.now() + '-' + Math.floor(Math.random() * 100000));
process.env.MINIMAX_DATA_DIR = TMP;
process.env.BOT_DATA_DIR = TMP;
process.env.PROFILE_DIR = path.join(TMP, 'users');
fs.mkdirSync(TMP, { recursive: true });

const imp = (p) => import(pathToFileURL(p).href);
const N = await imp(ROOT + '/src/nodes.mjs');

const A = '111';
const B = '222';

let pass = 0; let fail = 0;
function check(name, ok, detail) {
  if (ok) pass++; else fail++;
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? ' - ' + detail : ''));
}

console.log('=== UJI PAIRING PERANGKAT ===');
console.log('folder uji: ' + TMP);

// N1 - register
let nodeA = null;
{
  const r = N.registerNode(A, { name: 'Laptop 测试' });
  nodeA = r;
  check('N1 register mengembalikan id/name/token',
    r && typeof r.id === 'string' && r.id.length > 0
    && r.name === 'Laptop 测试' && typeof r.token === 'string' && r.token.length > 0,
    'id=' + (r && r.id) + ' nama=' + (r && r.name));
  check('N1b token acak 24 byte (48 hex)',
    /^[0-9a-f]{48}$/.test(r.token), 'panjang=' + r.token.length);
  check('N1c nama default bila kosong',
    N.registerNode(A, {}).name === 'Perangkat', 'ok');
}

// N2 - list
{
  const l = N.listNodes(A);
  check('N2 daftar node milik user',
    l.length === 2 && l.every((n) => n.id && n.name), 'jumlah=' + l.length);
  check('N2b node punya status & waktu',
    l[0].status === 'paired' && l[0].pairedAt > 0 && l[0].lastSeenAt > 0,
    'status=' + l[0].status);
  check('N2c token mentah tidak bocor di daftar',
    l.every((n) => n.token === undefined), 'tanpa token');
}

// N3 - token unik
{
  const l = N.listNodes(A, { includeToken: true });
  const tokens = l.map((n) => n.token);
  check('N3 token unik antar node',
    new Set(tokens).size === tokens.length && tokens.length >= 2, 'unik=' + new Set(tokens).size);
}

// N4 - rename
{
  const r = N.renameNode(A, nodeA.id, 'Laptop Kantor');
  check('N4 rename berhasil',
    r && r.ok === true && r.name === 'Laptop Kantor', JSON.stringify(r));
  check('N4b nama tersimpan',
    N.listNodes(A).some((n) => n.id === nodeA.id && n.name === 'Laptop Kantor'), 'ok');
  check('N4c rename node milik user lain ditolak',
    N.renameNode(B, nodeA.id, 'Dibajak').ok === false, 'ditolak');
  check('N4d rename tanpa nama ditolak',
    N.renameNode(A, nodeA.id, '   ').ok === false, 'ditolak');
}

// N5 - heartbeat
{
  const sebelum = N.listNodes(A).find((n) => n.id === nodeA.id);
  const r = N.heartbeatNode(A, nodeA.id);
  const sesudah = N.listNodes(A).find((n) => n.id === nodeA.id);
  check('N5 heartbeat memperbarui lastSeenAt',
    r && r.ok === true && sesudah.lastSeenAt >= sebelum.lastSeenAt && sesudah.status === 'paired',
    'ok');
  check('N5b heartbeat node asing ditolak',
    N.heartbeatNode(A, 'node_tidak_ada').ok === false, 'ditolak');
}

// N6 - nodeByToken
{
  const l = N.listNodes(A, { includeToken: true });
  const found = N.nodeByToken(l[0].token);
  check('N6 nodeByToken menemukan node',
    found && found.chatId === A && found.id === l[0].id, found ? ('chat=' + found.chatId) : 'tidak ditemukan');
  check('N6b nodeByToken tidak membocorkan token',
    found && found.token === undefined, 'tanpa token');
  check('N6c token asing tidak ditemukan',
    N.nodeByToken('deadbeef'.repeat(6)) === null, 'null');
}

// N7 - isolasi antar user
{
  const nodeB = N.registerNode(B, { name: 'Ponsel Budi' });
  const la = N.listNodes(A);
  const lb = N.listNodes(B);
  check('N7 dua user punya daftar terpisah',
    la.length === 2 && lb.length === 1 && !JSON.stringify(la).includes(nodeB.id),
    'A=' + la.length + ' B=' + lb.length);
  check('N7b node user lain tidak bisa di-unpair',
    N.unpairNode(B, nodeA.id).ok === false, 'ditolak');
  check('N7c node user lain tidak bisa di-heartbeat',
    N.heartbeatNode(B, nodeA.id).ok === false, 'ditolak');
  check('N7d nodeByToken menunjuk pemilik yang benar',
    N.nodeByToken(nodeB.token).chatId === B, 'chat=' + N.nodeByToken(nodeB.token).chatId);
  check('N7e token user lain tidak diberikan ke user lain',
    (() => {
      const lb2 = N.listNodes(B, { includeToken: true });
      const tokenA = N.listNodes(A, { includeToken: true })[0].token;
      return !lb2.some((n) => n.token === tokenA);
    })(),
    'tidak tertukar');
}

// N8 - unpair
{
  const l = N.listNodes(A);
  const r = N.unpairNode(A, nodeA.id);
  check('N8 unpair menghapus node',
    r && r.ok === true && N.listNodes(A).length === l.length - 1, 'sisa=' + N.listNodes(A).length);
  check('N8b unpair node asing ditolak',
    N.unpairNode(A, 'node_hilang').ok === false, 'ditolak');
}

// N9 - status offline untuk node yang lama tanpa heartbeat
{
  const n = N.registerNode(A, { name: 'Laptop Mati' });
  const raw = JSON.parse(fs.readFileSync(path.join(TMP, 'users', A, 'profile.json'), 'utf8'));
  // Modul menyimpan dua salinan yang selalu sama: top-level + prefs.
  // Keduanya disetel ke waktu lama supaya perangkat terlihat mati.
  for (const list of [raw.nodes || [], (raw.prefs && raw.prefs.nodes) || []]) {
    for (const it of list) {
      if (it.id === n.id) it.lastSeenAt = Date.now() - (10 * 60 * 1000);
    }
  }
  fs.writeFileSync(path.join(TMP, 'users', A, 'profile.json'), JSON.stringify(raw, null, 2), 'utf8');
  const found = N.listNodes(A).find((x) => x.id === n.id);
  check('N9 node lama tanpa heartbeat -> offline',
    found && found.status === 'offline', 'status=' + (found && found.status));
}

// N10 - ringkasan ops tanpa token
{
  const ops = N.nodesForOps();
  check('N10 nodesForOps tanpa token',
    Array.isArray(ops) && ops.length >= 2
    && !JSON.stringify(ops).toLowerCase().includes('"token"'), 'jumlah=' + ops.length);
}

// N11 - folder uji dibersihkan
{
  fs.rmSync(TMP, { recursive: true, force: true });
  check('N11 folder uji dibersihkan', !fs.existsSync(TMP), TMP);
}

console.log('');
console.log('=== RINGKASAN: ' + pass + ' pass, ' + fail + ' fail ===');
process.exit(fail ? 1 : 0);

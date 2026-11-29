// test/isolation.mjs - uji isolasi per user: akun, rotasi, dan kepemilikan.
//
// CATATAN: PROFILE_DIR harus diset SEBELUM modul user-store diimpor, karena
// folder profil dihitung saat modul dimuat. Kalau tidak, uji menulis ke
// folder data produksi.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gibran-iso-'));
process.env.PROFILE_DIR = tmp;

const { isAccountUsableBy, assignStickyAccount, setPool, releaseAccount } = await import('../src/users.mjs');
const { loadProfile } = await import('../src/user-store.mjs');

let cek = 0;
async function uji(nama, fn) {
  await fn();
  cek++;
  console.log('  ok - ' + nama);
}

try {
  await uji('akun tanpa owner boleh dipakai siapa saja', () => {
    assert.equal(isAccountUsableBy({ label: 'A1' }, '111'), true);
    assert.equal(isAccountUsableBy({ label: 'A1' }, ''), true);
  });

  await uji('akun milik user lain DITOLAK', () => {
    assert.equal(isAccountUsableBy({ label: 'A2', owner: '222' }, '111'), false);
    assert.equal(isAccountUsableBy({ label: 'A2', owner: '222' }, ''), false);
  });

  await uji('akun milik sendiri BOLEH dipakai', () => {
    assert.equal(isAccountUsableBy({ label: 'A3', owner: '111' }, '111'), true);
  });

  await uji('akun mati tidak pernah dipakai', () => {
    assert.equal(isAccountUsableBy({ label: 'A4', dead: true }, '111'), false);
    assert.equal(isAccountUsableBy({ label: 'A4', dead: true, owner: '111' }, '111'), false);
  });

  await uji('rotasi milik user lain dilewati walau kreditnya cukup', () => {
    const pool = [
      { label: 'X1', owner: '222' },
      { label: 'X2', owner: '111' },
      { label: 'X3' },
    ];
    const owner = '111';
    const usable = pool.filter((a) => isAccountUsableBy(a, owner)).map((a) => a.label);
    assert.ok(!usable.includes('X1'), 'akun user lain ikut terpilih');
    assert.ok(usable.includes('X2'), 'akun sendiri harus terpilih');
    assert.ok(usable.includes('X3'), 'akun bebas harus terpilih');
  });

  await uji('tanpa owner (mode umum) hanya akun bebas yang boleh', () => {
    const pool = [{ label: 'Y1', owner: '999' }, { label: 'Y2' }];
    const usable = pool.filter((a) => isAccountUsableBy(a, '')).map((a) => a.label);
    assert.deepEqual(usable, ['Y2']);
  });

  await uji('akun milik user dipakai ulang, bukan dialokasikan ulang', async () => {
    const pool = {
      agentIdFor: async () => 'agent-uji',
      accounts: [
        { label: 'Z1', owner: '111' },
        { label: 'Z2' },
      ],
    };
    setPool(pool);
    const got = await assignStickyAccount('111', { pool, reserveFrom: 1000 });
    assert.equal(got.label, 'Z1', 'harus memakai kembali akun milik sendiri');
    const prof = loadProfile('111');
    assert.equal(prof.accountLabel, 'Z1', 'profil harus mencatat akun yang dipakai');
    assert.equal(pool.accounts[1].owner, undefined, 'akun bebas tidak boleh di-tag milik user ini');
  });

  await uji('akun milik user lain tidak pernah diambil saat cari akun baru', async () => {
    const pool = {
      agentIdFor: async () => 'agent-uji',
      accounts: [
        { label: 'W1', owner: '222' },
        { label: 'W2' },
      ],
    };
    setPool(pool);
    const got = await assignStickyAccount('111', { pool, reserveFrom: 1000 });
    assert.equal(got.label, 'W2', 'harus lewat akun milik user lain');
    assert.equal(pool.accounts[0].owner, '222', 'kepemilikan akun user lain tidak boleh berubah');
  });

  await uji('akun yang gagal dipakai dilepas, user dapat akun lain', async () => {
    const pool = {
      agentIdFor: async () => 'agent-uji',
      accounts: [
        { label: 'V1', owner: '111' },
        { label: 'V2' },
      ],
    };
    setPool(pool);
    // Akun V1 dipakai lalu mati (mis. refresh token habis): tandai mati
    // lalu lepas kepemilikannya, seperti yang dilakukan supervisor.
    pool.accounts[0].dead = true;
    releaseAccount('111', 'V1');
    const got = await assignStickyAccount('111', { pool, reserveFrom: 1000 });
    assert.equal(got.label, 'V2', 'harus dapat akun lain, bukan akun yang dibuang');
    assert.equal(pool.accounts[0].owner, '', 'kepemilikan akun yang dibuang harus dilepas');
  });

  console.log('isolation: ' + cek + ' pemeriksaan lolos');
} finally {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* abaikan */ }
}

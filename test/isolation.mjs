// test/isolation.mjs - uji isolasi per user: akun, rotasi, dan][] belong.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isAccountUsableBy } from '../src/users.mjs';

let cek = 0;
function uji(nama, fn) { fn(); cek++; console.log('  ok - ' + nama); }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gibran-iso-'));
process.env.PROFILE_DIR = tmp;

try {
  uji('akun tanpa owner boleh dipakai siapa saja', () => {
    assert.equal(isAccountUsableBy({ label: 'A1' }, '111'), true);
    assert.equal(isAccountUsableBy({ label: 'A1' }, ''), true);
  });

  uji('akun milik user lain DITOLAK', () => {
    assert.equal(isAccountUsableBy({ label: 'A2', owner: '222' }, '111'), false);
    assert.equal(isAccountUsableBy({ label: 'A2', owner: '222' }, ''), false);
  });

  uji('akun milik sendiri BOLEH dipakai', () => {
    assert.equal(isAccountUsableBy({ label: 'A3', owner: '111' }, '111'), true);
  });

  uji('akun mati tidak pernah dipakai', () => {
    assert.equal(isAccountUsableBy({ label: 'A4', dead: true }, '111'), false);
    assert.equal(isAccountUsableBy({ label: 'A4', dead: true, owner: '111' }, '111'), false);
  });

  uji('rotasi milik user lain dilewati walau kreditnya cukup', () => {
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

  uji('tanpa owner (mode umum) hanya akun bebas yang boleh', () => {
    const pool = [{ label: 'Y1', owner: '999' }, { label: 'Y2' }];
    const usable = pool.filter((a) => isAccountUsableBy(a, '')).map((a) => a.label);
    assert.deepEqual(usable, ['Y2']);
  });

  console.log('isolation: ' + cek + ' pemeriksaan lolos');
} finally {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* abaikan */ }
}

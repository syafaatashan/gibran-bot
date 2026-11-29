// test/skill-browser.mjs - uji helper browser berprofil persisten.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve('E:/Minimax Code/Minimax-Cloud/bot-workspaces/deploy/gibran-bot-src');
const SKILL = path.join(ROOT, 'skill', 'linkedin-job-finder');
const PY = path.join(SKILL, 'scripts', 'browser_session.py');
const MD = path.join(SKILL, 'references', 'browser-session.md');

let cek = 0;
function uji(nama, fn) { fn(); cek++; console.log('  ok - ' + nama); }

try {
  const py = fs.readFileSync(PY, 'utf8').replace(/\r\n/g, '\n');
  const md = fs.readFileSync(MD, 'utf8').replace(/\r\n/g, '\n');

  uji('sumber python valid (ast.parse)', () => {
    const r = spawnSync('python', ['-c', 'import ast,sys;ast.parse(open(sys.argv[1],encoding="utf-8").read());print("OK")', PY], { encoding: 'utf8' });
    assert.equal(r.status, 0, 'python gagal parse: ' + String(r.stderr || '').slice(0, 200));
  });

  uji('dokumen md memuat sumber script utuh', () => {
    assert.ok(md.includes(py.trim()), 'sumber .py harus ada utuh di md (agent hanya menerima teks .md)');
  });

  uji('md memuat blok bash cara menulis script ke workspace', () => {
    assert.ok(md.includes('cat > /workspace/browser_session.py'), 'perintah tulis script wajib ada');
    assert.ok(md.includes('python3 /workspace/browser_session.py'), 'perintah jalankan wajib ada');
  });

  uji('semua langkah DSL didokumentasikan', () => {
    const mdPlain = md.replace(/`/g, '');
    for (const step of ['open', 'wait', 'shot', 'click', 'type', 'keys', 'scroll', 'marker', 'markercheck', 'cookies']) {
      const adaMd = mdPlain.includes(step + ':') || mdPlain.includes('| ' + step + ' |');
      assert.ok(adaMd, 'langkah belum didokumentasikan: ' + step);
      assert.ok(py.includes('"' + step + '"') || py.includes("'" + step + "'"), 'langkah belum ada di script: ' + step);
    }
  });

  uji('profil persisten dan frame protocol benar', () => {
    assert.ok(py.includes('launch_persistent_context'), 'harus pakai profil persisten');
    assert.ok(py.includes('user_data_dir'), 'harus lewat user_data_dir');
    assert.ok(py.includes('frame_latest.png'), 'harus menulis frame_latest.png');
    assert.ok(py.includes('frame_status.json'), 'harus menulis frame_status.json');
    assert.ok(!/isolated\s*[:=]\s*True/i.test(py), 'helper tidak boleh memakai mode isolated');
  });

  uji('skill mewajibkan helper di SCAN dan APPLY', () => {
    const skill = fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8');
    assert.ok(skill.includes('references/browser-session.md'), 'SKILL.md harus menunjuk referensi browser');
    assert.ok((skill.match(/browser_session\.py/g) || []).length >= 2, 'SCAN dan APPLY harus pakai helper');
  });

  console.log('skill-browser: ' + cek + ' pemeriksaan lolos');
} finally {
  // tidak ada file sementara dibuat
}

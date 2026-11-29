// test/mailer.mjs - uji offline modul email lamaran (tanpa jaringan, tanpa cloud).
//
// Semua data di bawah fixture palsu, tidak memuat data pribadi nyata.
// Folder data uji dibuat di folder temp; folder produksi (/data) tidak disentuh.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

const TMP = path.join(os.tmpdir(), 'gibran-mailer-test-' + Date.now() + '-' + Math.floor(Math.random() * 100000));
process.env.PROFILE_DIR = TMP;
process.env.MINIMAX_DATA_DIR = TMP;
process.env.BOT_DATA_DIR = TMP;
process.env.MINIMAX_TIMEZONE = 'Asia/Makassar';
fs.mkdirSync(TMP, { recursive: true });

const imp = (p) => import(pathToFileURL(p).href);
const M = await imp(ROOT + '/src/mailer.mjs');

const A = '801';
const B = '802';

let pass = 0; let fail = 0;
function check(name, ok, detail) {
  if (ok) pass++; else fail++;
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? ' - ' + detail : ''));
}
function throws(fn) {
  try { fn(); return false; } catch { return true; }
}

// --- fixture CV markdown (palsu) ---------------------------------------
const CV_TEXT = [
  '# Tester Fixture',
  '',
  'Email: tester.fixture@contoh.test',
  'Telepon: 081234567890',
  '',
  '## Ringkasan',
  'Analis data dengan pengalaman di bidang pelaporan dan pemodelan statistik.',
  '',
  '## Keahlian',
  '- SQL',
  '- Python',
  '',
  '## Pengalaman',
  '- Analis Data, PT Contoh Teknologi (2020-2024)',
  '',
  '## Pendidikan',
  '- S1 Ekonomi, Universitas Contoh (2016-2020)',
].join('\n');

const CV_TANPA_EMAIL = '# Tester Fixture\n\nHanya ringkasan, tanpa kontak sama sekali.';

const FIX_CV = {
  name: 'Tester Fixture',
  email: 'tester.fixture@contoh.test',
  phone: '081234567890',
  summary: 'Analis data dengan pengalaman di bidang pelaporan dan pemodelan statistik.',
  skills: ['SQL', 'Python', 'Excel'],
  experience: [{
    title: 'Analis Data',
    company: 'PT Contoh Teknologi',
    period: '2020-2024',
    bullets: ['Membangun laporan penjualan', 'Membersihkan data mentah'],
  }],
  education: [{ degree: 'S1 Ekonomi', school: 'Universitas Contoh', period: '2016-2020' }],
};

const FIX_LISTING = {
  company: 'PT Contoh Teknologi',
  role: 'Data Analyst',
  location: 'Jakarta, Indonesia',
  url: 'https://www.linkedin.com/jobs/view/4100000001',
  contact: 'hr@contoh.test',
};

console.log('=== UJI EMAIL LAMARAN ===');
console.log('folder uji: ' + TMP);

// --- M1 buildEmailFromCv ------------------------------------------------
const parsed = M.buildEmailFromCv(CV_TEXT, FIX_LISTING);
check('M1 buildEmailFromCv ambil nama/email/telepon',
  !!parsed && parsed.name === 'Tester Fixture'
  && parsed.email === 'tester.fixture@contoh.test' && parsed.phone === '081234567890',
  JSON.stringify(parsed));
check('M2 buildEmailFromCv null tanpa email', M.buildEmailFromCv(CV_TANPA_EMAIL, FIX_LISTING) === null);
check('M2b buildEmailFromCv null untuk teks kosong', M.buildEmailFromCv('', FIX_LISTING) === null);

// --- M3 buildApplicationEmail -------------------------------------------
const mail = M.buildApplicationEmail({ cv: FIX_CV, listing: FIX_LISTING, channel: 'email', tone: 'formal' });
check('M3 email lamaran punya to/subject/body',
  !!mail && !!mail.to && !!mail.subject && !!mail.body && !mail.error, JSON.stringify({ to: mail.to, subject: mail.subject }));
check('M3b alamat penerima dari lowongan', mail.to === 'hr@contoh.test', mail.to);
check('M3c subject menyebut posisi dan perusahaan',
  /Data Analyst/.test(mail.subject) && /PT Contoh Teknologi/.test(mail.subject), mail.subject);
check('M3d body Bahasa Indonesia dan berisi data CV',
  /Dengan hormat/.test(mail.body) && /Tester Fixture/.test(mail.body)
  && /Data Analyst/.test(mail.body) && /Jakarta/.test(mail.body), mail.body.split('\n')[0]);
check('M3e jumlah kata body di bawah 400', M.countWords(mail.body) < 400, M.countWords(mail.body) + ' kata');
check('M3f body tidak mengarang nilai kosong',
  !/undefined/.test(mail.body) && !/null/.test(mail.body) && !/\[object/.test(mail.body));

// --- M4 kontak CV tidak lengkap ------------------------------------------
const noEmail = M.buildApplicationEmail({ cv: { name: 'Tester Fixture', email: '' }, listing: FIX_LISTING });
check('M4 email kosong -> error data kontak', noEmail.error === 'data kontak tidak lengkap', JSON.stringify(noEmail));
const noName = M.buildApplicationEmail({ cv: { name: '', email: 'a@b.test' }, listing: FIX_LISTING });
check('M4b nama kosong -> error data kontak', noName.error === 'data kontak tidak lengkap', JSON.stringify(noName));
const noRecipient = M.buildApplicationEmail({ cv: FIX_CV, listing: { company: 'PT Contoh', role: 'Data Analyst' } });
check('M4c tanpa alamat penerima -> error penerima', noRecipient.error === 'alamat penerima tidak tersedia', JSON.stringify(noRecipient));

// --- M5 CV panjang tetap di bawah batas -----------------------------------
const longCv = Object.assign({}, FIX_CV, {
  summary: Array.from({ length: 60 }, (_, i) => 'Kalimat ringkasan panjang nomor ' + (i + 1) + '.').join(' '),
  skills: Array.from({ length: 20 }, (_, i) => 'Skill ' + (i + 1)),
});
const longMail = M.buildApplicationEmail({ cv: longCv, listing: FIX_LISTING });
check('M5 CV panjang body tetap di bawah 400 kata',
  M.countWords(longMail.body) < 400, M.countWords(longMail.body) + ' kata');

// --- M6 buildFollowupEmail -----------------------------------------------
const fu = M.buildFollowupEmail({ cv: FIX_CV, listing: FIX_LISTING, daysAgo: 7 });
check('M6 followup punya to/subject/body',
  !!fu.to && !!fu.subject && !!fu.body && !fu.error, JSON.stringify({ to: fu.to, subject: fu.subject }));
check('M6b followup di bawah 100 kata', M.countWords(fu.body) < 100, M.countWords(fu.body) + ' kata');
check('M6c followup menyebut posisi dan lama menunggu',
  /Data Analyst/.test(fu.body) && /7 hari lalu/.test(fu.body), fu.body.split('\n')[2]);
check('M6d followup tanpa kontak -> error',
  M.buildFollowupEmail({ cv: { name: 'X', email: '' }, listing: FIX_LISTING }).error === 'data kontak tidak lengkap');

// --- M7 queue / list / remove outbox -------------------------------------
const item = M.queueEmail(A, mail);
check('M7 queueEmail menyimpan entri lengkap',
  !!item.id && item.to === 'hr@contoh.test' && item.subject === mail.subject
  && item.body === mail.body && item.status === 'queued' && !!item.createdAt,
  JSON.stringify({ id: item.id, status: item.status }));
check('M7b listOutbox milik user', M.listOutbox(A).length === 1, M.listOutbox(A).length + ' entri');
check('M7c outbox user lain kosong', M.listOutbox(B).length === 0);
check('M7d queueEmail menolak payload error', throws(() => M.queueEmail(A, { error: 'data kontak tidak lengkap' })));
check('M7e queueEmail menolak email kosong', throws(() => M.queueEmail(A, { to: '', subject: 'x', body: 'y' })));

// --- M8 removeOutbox ------------------------------------------------------
check('M8 removeOutbox menghapus', M.removeOutbox(A, item.id) === true);
check('M8b removeOutbox id tak ada false', M.removeOutbox(A, 'e_tidak_ada') === false);
check('M8c outbox jadi kosong', M.listOutbox(A).length === 0);

// --- M9 sendOutbox tanpa transport ---------------------------------------
M.queueEmail(A, mail);
const noTransport = await M.sendOutbox(A);
check('M9 tanpa transport tidak mengirim', noTransport.sent === 0 && noTransport.queued === 1,
  JSON.stringify(noTransport));
check('M9b entri tetap berstatus queued', M.listOutbox(A)[0].status === 'queued', M.listOutbox(A)[0].status);

// --- M10 sendOutbox dengan transport tiruan ------------------------------
const terkirim = [];
const withTransport = await M.sendOutbox(A, async (m) => {
  terkirim.push(m);
  return true;
});
check('M10 transport dipanggil untuk tiap entri', terkirim.length === 1
  && terkirim[0].to === 'hr@contoh.test' && !!terkirim[0].subject, JSON.stringify(terkirim.map((m) => m.to)));
check('M10b hasil sendOutbox', withTransport.sent === 1 && withTransport.queued === 0
  && withTransport.failed.length === 0, JSON.stringify(withTransport));
check('M10c status entri menjadi sent', M.listOutbox(A)[0].status === 'sent', M.listOutbox(A)[0].status);

// --- M11 isolasi dua user ------------------------------------------------
const mailB = M.buildApplicationEmail({ cv: FIX_CV, listing: FIX_LISTING });
M.queueEmail(B, mailB);
check('M11 outbox user A dan B terpisah',
  M.listOutbox(A).length === 1 && M.listOutbox(B).length === 1
  && M.listOutbox(A)[0].id !== M.listOutbox(B)[0].id,
  'A=' + M.listOutbox(A).length + ' B=' + M.listOutbox(B).length);
check('M11b hapus entri user A tidak menyentuh user B',
  M.removeOutbox(A, M.listOutbox(A)[0].id) === true && M.listOutbox(B).length === 1,
  'B=' + M.listOutbox(B).length + ' entri');

// --- M12 nada dan kanal ---------------------------------------------------
const santai = M.buildApplicationEmail({ cv: FIX_CV, listing: FIX_LISTING, tone: 'santai', channel: 'linkedin' });
check('M12 nada santai memakai sapaan lain',
  /Halo,/.test(santai.body) && /Salam/.test(santai.body) && /LinkedIn/.test(santai.body),
  santai.body.split('\n')[0] + ' / ' + santai.body.split('\n')[2]);
check('M12b CV markdown juga bisa jadi sumber kontak',
  M.buildApplicationEmail({ cv: CV_TEXT, listing: FIX_LISTING }).to === 'hr@contoh.test');

// --- M13 bersihkan folder uji --------------------------------------------
fs.rmSync(TMP, { recursive: true, force: true });
check('M13 folder uji dibersihkan', !fs.existsSync(TMP), TMP);

console.log('');
console.log('=== RINGKASAN: ' + pass + ' pass, ' + fail + ' fail ===');
process.exit(fail ? 1 : 0);

// test/feed.mjs - uji feed lowongan per pengguna.
//
// Yang diuji: parser CSV, kartu dari CSV, filter (q/status/minScore),
// feedStatus per status, getFeed hanya membaca file milik chatId itu,
// reorderFeed menyimpan urutan, searchFeed, regenerateFeed lewat runner.
//
// Offline penuh: semua file dibuat di folder temp. Folder produksi tidak disentuh.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = path.join(os.tmpdir(), 'gibran-feed-test-' + Date.now() + '-' + Math.floor(Math.random() * 100000));
process.env.PROFILE_DIR = path.join(TMP, 'users');
process.env.MINIMAX_DATA_DIR = TMP;
process.env.BOT_DATA_DIR = TMP;
fs.mkdirSync(path.join(TMP, 'users'), { recursive: true });

const F = await import(pathToFileURL(path.join(ROOT, 'src', 'feed.mjs')).href);

const A = '111';
const B = '222';
const C = '333';

let pass = 0; let fail = 0;
function check(name, ok, detail) {
  if (ok) pass++; else fail++;
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? ' - ' + detail : ''));
}

const HEADER = 'date_found,company,role,type,location,url,contact_name,contact_email,'
  + 'contact_linkedin,salary_range,match_score,notes,status';
const CSV_A = [
  HEADER,
  '2026-11-20,"Tokopedia, PT",Frontend Engineer,remote,Jakarta,https://jobs.test/tokopedia-1,,,,"Rp 25-35 juta",5,Remote friendly,new',
  '2026-11-21,Gojek,Backend Engineer,hybrid,Jakarta,https://jobs.test/gojek-2,,,,"Rp 30-40 juta",4,Node.js,new',
  '2026-11-22,Bukalapak,Data Analyst,onsite,Bandung,https://jobs.test/bukalapak-3,,,,,3,SQL,applied',
  '2026-11-24,,,,,,,,,,,,,',
  '2026-11-23,Traveloka,Mobile Engineer,remote,Surabaya,https://jobs.test/traveloka-4,,,,Rp 28 juta,2,Flutter,interviewing',
  '',
].join('\n');
const CSV_B = [
  HEADER,
  '2026-11-25,PerusahaanRahasia,Data Engineer,remote,Remote,https://jobs.test/rahasia-9,,,,Rp 40 juta,5,Rahasia,new',
  '',
].join('\n');

function writeCsv(chatId, text) {
  const dir = path.join(TMP, 'users', chatId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'Job_Listings.csv'), text, 'utf8');
}
writeCsv(A, CSV_A);
writeCsv(B, CSV_B);

console.log('=== UJI FEED PER PENGGUNA ===');
console.log('folder uji: ' + TMP);

// F1 - parser CSV header-aware
{
  const rows = F.parseCsvCsv(CSV_A);
  check('F1 parseCsvCsv membaca baris data', rows.length === 5, 'baris=' + rows.length);
  check('F1b nama kolom dinormalisasi', Object.prototype.hasOwnProperty.call(rows[0], 'date_found')
    && Object.prototype.hasOwnProperty.call(rows[0], 'match_score'), Object.keys(rows[0]).slice(0, 4).join(','));
  check('F1c kutip + koma di dalam field', rows[0].company === 'Tokopedia, PT', rows[0].company);
  check('F1d baris kosong dibuang', F.parseCsvCsv('\n\n').length === 0, 'kosong');
}

// F2 - kartu dari CSV, baris rusak dilewati
{
  const cards = F.cardsFromCsv(CSV_A);
  check('F2 cardsFromCsv menghasilkan kartu', cards.length === 4, 'kartu=' + cards.length);
  const tok = cards.find((c) => c.company === 'Tokopedia, PT');
  check('F2b field kartu lengkap', !!tok && tok.role === 'Frontend Engineer' && tok.location === 'Jakarta'
    && tok.type === 'remote' && tok.salary === 'Rp 25-35 juta' && tok.score === 5
    && tok.status === 'found' && tok.foundAt === '2026-11-20' && tok.url === 'https://jobs.test/tokopedia-1',
    JSON.stringify(tok));
  check('F2c baris rusak dilewati', !cards.some((c) => !c.company && !c.role && !c.url), 'kartu=' + cards.length);
  check('F2d id kartu stabil', F.cardsFromCsv(CSV_A)[0].id === cards[0].id, cards[0].id);
}

// F3 - getFeed membaca file milik user sendiri
{
  const feed = F.getFeed(A);
  check('F3 getFeed membaca CSV user', feed.cards.length === 4, 'kartu=' + feed.cards.length);
  check('F3b sumber menunjuk folder user', feed.source === 'users/' + A + '/Job_Listings.csv', feed.source);
  check('F3c updatedAt terisi', feed.updatedAt > 0, String(feed.updatedAt));
  check('F3d urutan bawaan: skor turun',
    feed.cards[0].company === 'Tokopedia, PT' && feed.cards[3].company === 'Traveloka',
    feed.cards.map((c) => c.company).join(' | '));
}

// F4 - ISOLASI: user A tidak boleh melihat lowongan user B
{
  const feedA = F.getFeed(A);
  const feedB = F.getFeed(B);
  check('F4 lowongan user lain tidak bocor ke user A',
    !feedA.cards.some((c) => c.company === 'PerusahaanRahasia'),
    feedA.cards.map((c) => c.company).join(','));
  check('F4b user B hanya melihat lowongannya sendiri',
    feedB.cards.length === 1 && feedB.cards[0].company === 'PerusahaanRahasia',
    feedB.cards.map((c) => c.company).join(','));
  check('F4c user tanpa file dapat feed kosong + reason',
    (() => { const f = F.getFeed(C); return f.cards.length === 0 && f.reason === 'belum ada data'; })(),
    F.getFeed(C).reason);
}

// F5 - filter q / status / minScore
{
  const q = F.getFeed(A, { q: 'gojek' });
  check('F5 filter q (company)', q.cards.length === 1 && q.cards[0].company === 'Gojek', 'hasil=' + q.cards.length);
  const loc = F.getFeed(A, { q: 'bandung' });
  check('F5b filter q (location, case-insensitive)', loc.cards.length === 1 && loc.cards[0].company === 'Bukalapak', 'hasil=' + loc.cards.length);
  const st = F.getFeed(A, { status: 'applied' });
  check('F5c filter status', st.cards.length === 1 && st.cards[0].company === 'Bukalapak', 'hasil=' + st.cards.length);
  const ms = F.getFeed(A, { minScore: 4 });
  check('F5d filter minScore', ms.cards.length === 2, 'hasil=' + ms.cards.length);
  check('F5e limit', F.getFeed(A, { limit: 2 }).cards.length === 2, 'hasil=' + F.getFeed(A, { limit: 2 }).cards.length);
}

// F6 - searchFeed
{
  const s = F.searchFeed(A, 'TOKOPEDIA');
  check('F6 searchFeed case-insensitive', s.length === 1 && s[0].company === 'Tokopedia, PT', 'hasil=' + s.length);
  const s2 = F.searchFeed(A, 'tidak-ada-sama-sekali');
  check('F6b searchFeed tanpa hasil', s2.length === 0, 'hasil=' + s2.length);
}

// F7 - feedStatus per status
{
  const st = F.feedStatus(A);
  check('F7 feedStatus total benar', st.total === 4, 'total=' + st.total);
  check('F7b byStatus found', st.byStatus.found === 2, 'found=' + st.byStatus.found);
  check('F7c byStatus applied', st.byStatus.applied === 1, 'applied=' + st.byStatus.applied);
  check('F7d byStatus interviewing', st.byStatus.interviewing === 1, 'interviewing=' + st.byStatus.interviewing);
  check('F7e lastUpdated terisi', st.lastUpdated > 0, String(st.lastUpdated));
  check('F7f status user lain terpisah', F.feedStatus(B).total === 1, 'totalB=' + F.feedStatus(B).total);
}

// F8 - reorderFeed menyimpan urutan favorit
{
  const cards = F.getFeed(A).cards;
  const traveloka = cards.find((c) => c.company === 'Traveloka');
  const gojek = cards.find((c) => c.company === 'Gojek');
  const res = F.reorderFeed(A, [traveloka.id, gojek.id]);
  check('F8 reorderFeed ok', res.ok === true && res.count === 2, 'count=' + res.count);
  const after = F.getFeed(A);
  check('F8b urutan favorit dipakai', after.cards[0].company === 'Traveloka' && after.cards[1].company === 'Gojek',
    after.cards.map((c) => c.company).join(' | '));
  check('F8c urutan tidak bocor ke user lain', F.getFeed(B).cards[0].company === 'PerusahaanRahasia',
    F.getFeed(B).cards.map((c) => c.company).join(','));
}

// F9 - regenerateFeed memakai runner yang disuntikkan
{
  let seenChat = ''; let seenPrompt = '';
  const runner = async (chatId, prompt) => { seenChat = String(chatId); seenPrompt = String(prompt); return 'ok'; };
  const res = await F.regenerateFeed(A, { runner });
  check('F9 regenerateFeed memanggil runner', res.ok === true && seenChat === A && seenPrompt.length > 20,
    'chat=' + seenChat);
  check('F9b prompt menyebut Job_Listings.csv', seenPrompt.indexOf('Job_Listings.csv') > 0, 'panjang=' + seenPrompt.length);
  const noRunner = await F.regenerateFeed(A, {});
  check('F9c tanpa runner -> ok false', noRunner.ok === false, noRunner.reason);
  const bad = await F.regenerateFeed(A, { runner: async () => { throw new Error('boom'); } });
  check('F9d runner error tertangkap', bad.ok === false && bad.reason === 'boom', bad.reason);
}

// F10 - chatId berbahaya ditolak (anti path traversal)
{
  let threw = 0;
  try { F.getFeed('../../etc'); } catch { threw++; }
  try { F.getFeed(''); } catch { threw++; }
  check('F10 chatId tidak valid ditolak', threw === 2, 'ditolak=' + threw);
}

// F11 - state profil benar-benar tersimpan (bukan di memori)
{
  const raw = JSON.parse(fs.readFileSync(path.join(TMP, 'users', A, 'profile.json'), 'utf8'));
  const order = (raw.prefs && raw.prefs.feedOrder) || raw.feedOrder || [];
  check('F11 feedOrder tersimpan di profil user', Array.isArray(order) && order.length === 2, 'jumlah=' + order.length);
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log('');
console.log('=== RINGKASAN FEED: ' + pass + ' pass, ' + fail + ' fail ===');
process.exit(fail ? 1 : 0);

// src/mailer.mjs - email lamaran (padanan /api/email/* di Muse.ai).
//
// Batas tanggung jawab modul ini:
// - TIDAK mengirim email sendiri dan TIDAK memanggil API cloud.
// - Modul ini menyusun draft email dari data CV + lowongan, lalu menimbunya di
//   outbox profil user. Pengiriman memakai transport yang disuntikkan lead.
// - Tidak ada data yang dikarang: kalau kontak CV atau alamat penerima tidak
//   ada, fungsi mengembalikan error, bukan tebakan.
//
// Semua isi email memakai Bahasa Indonesia.
import { randomUUID } from 'node:crypto';
import { readProfileList, writeProfileList } from './tasks.mjs';

// Nama field state di dalam profil user.
export const FIELD_OUTBOX = 'outbox';

// Batas panjang body (dalam kata).
export const MAX_BODY_WORDS = 400;
export const MAX_FOLLOWUP_WORDS = 100;

// Nada surat.
const TONES = {
  formal: { opening: 'Dengan hormat,', closing: 'Hormat saya,' },
  netral: { opening: 'Selamat pagi,', closing: 'Terima kasih,' },
  santai: { opening: 'Halo,', closing: 'Salam,' },
};

// Kanal pengiriman yang bisa dicatat di body.
const CHANNELS = {
  email: 'surelamaran email',
  linkedin: 'LinkedIn',
  whatsapp: 'WhatsApp',
  telegram: 'Telegram',
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function firstStr(...vals) {
  for (const v of vals) {
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return '';
}

// Hitung jumlah kata.
export function countWords(text) {
  const s = String(text === undefined || text === null ? '' : text).trim();
  if (!s) return 0;
  return s.split(/\s+/).filter((w) => w.length > 0).length;
}

// Potong teks supaya tidak melewati batas kata.
function fitWords(text, max) {
  const words = String(text === undefined || text === null ? '' : text).trim().split(/\s+/).filter(Boolean);
  if (words.length <= max) return words.join(' ');
  let cut = words.slice(0, Math.max(0, max)).join(' ');
  const dot = cut.lastIndexOf('.');
  if (dot > Math.floor(max * 0.6)) cut = cut.slice(0, dot + 1);
  return cut;
}

// --- baca kontak dari CV ------------------------------------------------

// Ambil nama/email/telepon dari CV markdown dengan regex sederhana.
// Balikan null kalau tidak ada email (kontak tidak bisa dipastikan).
export function buildEmailFromCv(cvText, listing) {
  const text = typeof cvText === 'string' ? cvText : '';
  if (!text.trim()) return null;
  const emailMatch = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  if (!emailMatch) return null;
  const email = emailMatch[0].toLowerCase();
  const name = findName(text);
  const phone = findPhone(text, email);
  // Parameter listing dipakai sebagai konteks saja; kontak TIDAK diambil dari
  // lowongan supaya tidak ada data yang dikarang.
  void listing;
  return { name: name, email: email, phone: phone };
}

// Nama kandidat: judul markdown, lalu label "Nama:", lalu baris pertama.
function findName(text) {
  const heading = text.match(/^\s*#{1,3}\s*(.+)$/m);
  if (heading) {
    const h = cleanLine(heading[1]);
    if (h) return h;
  }
  const labelled = text.match(/(?:^|\n)\s*(?:nama|name)\s*[:\-–]\s*([^\n|]+)/i);
  if (labelled) {
    const v = cleanLine(labelled[1]);
    if (v) return v;
  }
  const lines = text.split('\n');
  for (const line of lines) {
    const t = cleanLine(line);
    if (!t) continue;
    if (/^[-*#>]/.test(t)) continue;
    if (t.indexOf('@') >= 0) continue;
    if (/^https?:/i.test(t)) continue;
    if (/^(?:email|e-mail|telp|telepon|hp|wa|whatsapp|phone)\b/i.test(t)) continue;
    if (t.split(/\s+/).length > 6) continue;
    return t;
  }
  return '';
}

// Nomor telepon: pakai label kalau ada, else digit yang panjangnya masuk akal.
function findPhone(text, email) {
  const labelled = text.match(
    /(?:hp|telp|telepon|phone|whatsapp|wa)\s*[:\-–]?\s*(\+?\d[\d\s().-]{5,}\d)/i,
  );
  if (labelled) return cleanLine(labelled[1]);
  const tanpaEmail = text.split(email).join(' ');
  const found = tanpaEmail.match(/(?:\+?\d[\d\s().-]{7,}\d)/);
  if (!found) return '';
  const digits = found[0].replace(/\D/g, '');
  if (digits.length < 9) return '';
  return cleanLine(found[0]);
}

// Bersihkan satu baris dari markdown sisa.
function cleanLine(line) {
  return String(line === undefined || line === null ? '' : line)
    .replace(/[*_\x60#>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// --- data CV dan lowongan ----------------------------------------------

// Kontak kandidat dari CV (objek atau markdown).
function contactOf(cv) {
  if (typeof cv === 'string') {
    const parsed = buildEmailFromCv(cv);
    return parsed || { name: '', email: '', phone: '' };
  }
  const o = cv && typeof cv === 'object' ? cv : {};
  return {
    name: firstStr(o.name, o.nama, o.fullName, o.full_name),
    email: firstStr(o.email, o.emailAddress, o.email_address, o.mail),
    phone: firstStr(o.phone, o.telepon, o.tel, o.hp, o.whatsapp, o.wa),
  };
}

// Alamat penerima: hanya diambil dari lowongan, tidak pernah dikarang.
function recipientOf(listing) {
  const l = listing && typeof listing === 'object' ? listing : {};
  const direct = firstStr(
    l.contactEmail, l.contact_email, l.email, l.recruiterEmail,
    l.recruiter_email, l.hrEmail, l.to,
  );
  if (direct && EMAIL_RE.test(direct)) return direct;
  const contact = firstStr(l.contact, l.contactName, l.hiringContact, l.pic);
  if (contact && EMAIL_RE.test(contact)) return contact;
  return '';
}

// Ambil data lowongan yang dipakai di body.
function listingInfo(listing) {
  const l = listing && typeof listing === 'object' ? listing : {};
  return {
    company: firstStr(l.company, l.perusahaan, l.employer, l.organization, l.namaPerusahaan),
    role: firstStr(l.role, l.title, l.position, l.jobTitle, l.posisi),
    location: firstStr(l.location, l.city, l.kota, l.lokasi),
    url: firstStr(l.url, l.link, l.jobUrl, l.lowonganUrl),
    contact: firstStr(l.contact, l.contactName, l.hiringContact, l.pic),
  };
}

// Skill bisa berupa array atau string berkoma.
function skillsOf(cv) {
  const o = cv && typeof cv === 'object' ? cv : {};
  const raw = o.skills || o.keahlian || o.competencies || o.skillsList;
  let list = [];
  if (Array.isArray(raw)) list = raw;
  else if (typeof raw === 'string') list = raw.split(/[,;\n]/);
  return list
    .map((s) => (typeof s === 'string' ? s.trim() : cleanLine(s && s.name)))
    .filter((s) => !!s)
    .slice(0, 8);
}

// Satu baris pengalaman.
function expLine(e) {
  if (typeof e === 'string') return cleanLine(e);
  if (!e || typeof e !== 'object') return '';
  const title = firstStr(e.title, e.role, e.position, e.jabatan, e.posisi);
  const org = firstStr(e.company, e.organization, e.org, e.perusahaan, e.employer, e.instansi);
  const period = firstStr(e.period, e.periods, e.year, e.years, e.date, e.dates, e.tahun);
  let line = title && org ? (title + ' di ' + org) : (title || org);
  if (period) line += ' (' + period + ')';
  const bullets = Array.isArray(e.bullets) ? e.bullets
    : (Array.isArray(e.highlights) ? e.highlights : []);
  const tail = [];
  for (const b of bullets.slice(0, 3)) {
    const t = typeof b === 'string' ? b.trim() : firstStr(b && b.text, b && b.title);
    if (t) tail.push(t);
  }
  if (!tail.length) {
    const desc = firstStr(e.description, e.desc, e.detail, e.note);
    if (desc) tail.push(desc);
  }
  if (tail.length) line += ': ' + tail.join('; ');
  return cleanLine(line);
}

// Satu baris pendidikan.
function eduLine(e) {
  if (typeof e === 'string') return cleanLine(e);
  if (!e || typeof e !== 'object') return '';
  const degree = firstStr(e.degree, e.level, e.tingkat, e.title);
  const school = firstStr(e.school, e.university, e.institution, e.sekolah, e.kampus);
  const period = firstStr(e.period, e.year, e.years, e.tahun);
  let line = degree && school ? (degree + ', ' + school) : (degree || school);
  if (period) line += ' (' + period + ')';
  return cleanLine(line);
}

// Rakit body dari blok-blok, blok yang tidak muat dilewati.
function assemble(blocks, max) {
  const out = [];
  let used = 0;
  for (const b of blocks) {
    const text = String(b.text || '').trim();
    if (!text) continue;
    const w = countWords(text);
    if (used + w <= max) {
      out.push(text);
      used += w;
      continue;
    }
    if (b.required) {
      const room = Math.max(0, max - used);
      out.push(fitWords(text, room));
      used = max;
    }
  }
  return out.join('\n\n');
}

// --- email lamaran -------------------------------------------------------

// Susun email lamaran dari CV + lowongan.
// Balikan { to, subject, body } atau { error } bila data tidak lengkap.
export function buildApplicationEmail(opts = {}) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const contact = contactOf(o.cv);
  if (!contact.email || !contact.name) return { error: 'data kontak tidak lengkap' };
  const info = listingInfo(o.listing);
  const to = recipientOf(o.listing);
  if (!to) return { error: 'alamat penerima tidak tersedia' };

  const tone = TONES[o.tone] ? o.tone : 'formal';
  const channel = CHANNELS[o.channel] ? o.channel : 'email';
  const t = TONES[tone];
  const cv = o.cv && typeof o.cv === 'object' ? o.cv : {};

  const roleText = info.role ? ('posisi ' + info.role) : 'posisi yang sedang dibuka';
  const where = info.company ? (' di ' + info.company) : '';
  const whereLoc = info.location ? (' (' + info.location + ')') : '';
  const subject = 'Lamaran: ' + (info.role || 'Lowongan') + (info.company ? (' - ' + info.company) : '');

  const blocks = [];
  blocks.push({
    required: true,
    text: info.company ? ('Yth. Tim Rekrutasi ' + info.company + ',') : 'Yth. Tim Rekrutasi,',
  });
  blocks.push({
    required: true,
    text: t.opening + ' saya ' + contact.name + ' bermaksud mengajukan lamaran untuk '
      + roleText + where + whereLoc + '. Lamaran ini saya kirim melalui '
      + CHANNELS[channel] + '.',
  });

  const summary = firstStr(cv.summary, cv.about, cv.ringkasan, cv.profil, cv.description);
  if (summary) {
    blocks.push({ required: false, text: 'Ringkasan profil: ' + fitWords(summary, 120) });
  }

  const skills = skillsOf(cv);
  if (skills.length) {
    blocks.push({
      required: false,
      text: 'Kemampuan yang relevan:\n' + skills.map((s) => '- ' + s).join('\n'),
    });
  }

  const exp = Array.isArray(cv.experience) ? cv.experience
    : (Array.isArray(cv.pengalaman) ? cv.pengalaman : []);
  const expLines = exp.map(expLine).filter(Boolean).slice(0, 5);
  if (expLines.length) {
    blocks.push({
      required: false,
      text: 'Pengalaman relevan:\n' + expLines.map((s) => '- ' + s).join('\n'),
    });
  }

  const edu = Array.isArray(cv.education) ? cv.education
    : (Array.isArray(cv.pendidikan) ? cv.pendidikan : []);
  const eduLines = edu.map(eduLine).filter(Boolean).slice(0, 3);
  if (eduLines.length) {
    blocks.push({
      required: false,
      text: 'Pendidikan:\n' + eduLines.map((s) => '- ' + s).join('\n'),
    });
  }

  if (info.url) {
    blocks.push({ required: false, text: 'Detail lowongan: ' + info.url });
  }

  blocks.push({
    required: false,
    text: 'Kontak: ' + contact.email + (contact.phone ? (' / ' + contact.phone) : ''),
  });
  blocks.push({
    required: true,
    text: t.closing + '\n' + contact.name,
  });

  const body = assemble(blocks, MAX_BODY_WORDS);
  return { to: to, subject: subject, body: body };
}

// --- email tindak lanjut --------------------------------------------------

// Susun email tindak lanjut (follow-up) lamaran.
export function buildFollowupEmail(opts = {}) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const contact = contactOf(o.cv);
  if (!contact.email || !contact.name) return { error: 'data kontak tidak lengkap' };
  const info = listingInfo(o.listing);
  const to = recipientOf(o.listing);
  if (!to) return { error: 'alamat penerima tidak tersedia' };

  const days = Number(o.daysAgo);
  const hasDays = Number.isFinite(days) && days >= 0;
  const roleText = info.role ? ('posisi ' + info.role) : 'lowongan yang pernah saya lamar';
  const subject = 'Tindak lanjut lamaran'
    + (info.role ? (': ' + info.role) : '')
    + (info.company ? (' - ' + info.company) : '');

  const blocks = [];
  blocks.push({
    required: true,
    text: info.company ? ('Yth. Tim Rekrutasi ' + info.company + ',') : 'Yth. Tim Rekrutasi,',
  });
  blocks.push({
    required: true,
    text: 'Dengan hormat, saya ' + contact.name + ' ingin menanyakan perkembangan lamaran saya untuk '
      + roleText + (info.company ? (' di ' + info.company) : '')
      + (hasDays ? (' yang saya kirimkan ' + Math.floor(days) + ' hari lalu') : '') + '.',
  });
  blocks.push({
    required: false,
    text: 'Kontak: ' + contact.email + (contact.phone ? (' / ' + contact.phone) : ''),
  });
  blocks.push({
    required: true,
    text: 'Terima kasih atas waktu dan perhatian Anda.\nHormat saya,\n' + contact.name,
  });

  const body = assemble(blocks, MAX_FOLLOWUP_WORDS);
  return { to: to, subject: subject, body: body };
}

// --- outbox per user ------------------------------------------------------

function chatKey(chatId) {
  const key = String(chatId === undefined || chatId === null ? '' : chatId).trim();
  if (!key) throw new Error('chatId wajib');
  return key;
}

// Simpan email ke outbox profil user.
export function queueEmail(chatId, email) {
  const key = chatKey(chatId);
  if (!email || typeof email !== 'object') throw new Error('email tidak valid');
  if (email.error) throw new Error('email tidak bisa dibuat: ' + String(email.error));
  const to = String(email.to === undefined || email.to === null ? '' : email.to).trim();
  const subject = String(email.subject === undefined || email.subject === null ? '' : email.subject).trim();
  const body = String(email.body === undefined || email.body === null ? '' : email.body).trim();
  if (!to || !subject || !body) throw new Error('email tidak lengkap (to/subject/body wajib)');
  const item = {
    id: 'e_' + randomUUID().replace(/-/g, '').slice(0, 12),
    to: to,
    subject: subject,
    body: body,
    createdAt: new Date().toISOString(),
    status: 'queued',
  };
  const outbox = readProfileList(key, FIELD_OUTBOX);
  outbox.push(item);
  writeProfileList(key, FIELD_OUTBOX, outbox);
  return item;
}

// Daftar outbox milik satu user.
export function listOutbox(chatId) {
  return readProfileList(chatKey(chatId), FIELD_OUTBOX);
}

// Hapus satu entri outbox milik user. Balikan true kalau ada.
export function removeOutbox(chatId, id) {
  const key = chatKey(chatId);
  const outbox = readProfileList(key, FIELD_OUTBOX);
  const rest = outbox.filter((m) => String(m.id) !== String(id));
  if (rest.length === outbox.length) return false;
  writeProfileList(key, FIELD_OUTBOX, rest);
  return true;
}

// Kirim email yang antre. Transport disuntikkan lead (fungsi async).
// Tanpa transport: tidak ada yang terkirim, semua tetap berstatus queued.
export async function sendOutbox(chatId, transport) {
  const key = chatKey(chatId);
  const outbox = readProfileList(key, FIELD_OUTBOX);
  if (!outbox.length) return { sent: 0, queued: 0, failed: [] };
  if (typeof transport !== 'function') {
    const kept = outbox.map((m) => (
      m.status === 'queued' ? m : Object.assign({}, m, { status: 'queued' })
    ));
    writeProfileList(key, FIELD_OUTBOX, kept);
    return { sent: 0, queued: kept.length, failed: [] };
  }
  let sent = 0;
  const failed = [];
  const kept = [];
  for (const m of outbox) {
    if (m.status === 'sent') {
      kept.push(m);
      continue;
    }
    try {
      await transport(m);
      sent++;
      kept.push(Object.assign({}, m, { status: 'sent', sentAt: new Date().toISOString() }));
    } catch (err) {
      failed.push({
        id: m.id,
        to: m.to,
        error: String((err && err.message) || err),
      });
      kept.push(Object.assign({}, m, { status: 'queued' }));
    }
  }
  writeProfileList(key, FIELD_OUTBOX, kept);
  const queued = kept.filter((m) => m.status === 'queued').length;
  return { sent: sent, queued: queued, failed: failed };
}

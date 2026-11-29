// src/cloud-upload.mjs - unggah lampiran (mis. voice note) ke workspace cloud MiniMax.
//
// Kontrak (docs/rd-contracts.md bagian 1):
//   1) POST /uploads/prepare?require_auth=true
//      body: { purpose, file_name, mime_type, size_bytes }
//      -> { object_key, upload_instruction: { method, url, form_fields } }
//   2) POST multipart ke upload_instruction.url dengan form_fields + field
//      `file` (blob + filename). Expected HTTP 204.
//   3) Lampiran dikirim ke sesi lewat body `attachments` pada
//      POST /session/{id}/message.
//
// CATATAN: token/secret TIDAK PERNAH dicetak. Pesan error hanya menyebut nama berkas.
import { cloud } from './minimax.mjs';

const PREPARE_PATH = '/minimax-cloud/api/v1/uploads/prepare?require_auth=true';

// Purpose enum dari kontrak cloud.
export const UPLOAD_PURPOSE = Object.freeze({
  messageAttachment: 1,
  botAttachment: 2,
});

// Unggah satu berkas dan kembalikan object_key-nya.
export async function uploadAttachment(buffer, opts = {}) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
  if (!buf.length) throw new Error('berkas kosong');
  const fileName = String((opts && opts.fileName) || 'voice.ogg');
  const mimeType = String((opts && opts.mimeType) || 'application/octet-stream');
  const token = (opts && opts.token) || '';
  const purpose = Number.isFinite(Number(opts && opts.purpose))
    ? Number(opts.purpose)
    : UPLOAD_PURPOSE.messageAttachment;

  const raw = await cloud.req({
    method: 'POST',
    path: PREPARE_PATH,
    body: { purpose, file_name: fileName, mime_type: mimeType, size_bytes: buf.length },
    token,
  });
  const data = (raw && raw.object_key) ? raw : (raw && raw.data) || {};
  const objectKey = String(data.object_key || '');
  const instr = data.upload_instruction || {};
  if (!objectKey) throw new Error('prepare upload tidak mengembalikan object_key');
  if (String(instr.method || '').toUpperCase() !== 'POST') {
    throw new Error('metode upload tidak dikenal');
  }
  const url = String(instr.url || '');
  if (!url.startsWith('https://')) throw new Error('url upload tidak valid');

  const fd = new FormData();
  for (const [k, v] of Object.entries(instr.form_fields || {})) {
    if (v === undefined || v === null) continue;
    fd.append(k, String(v));
  }
  fd.append('file', new Blob([buf], { type: mimeType }), fileName);
  const res = await fetch(url, { method: 'POST', body: fd });
  if (res.status !== 204 && !res.ok) {
    throw new Error('unggah berkas gagal: HTTP ' + res.status);
  }
  return { objectKey, fileName, mimeType, size: buf.length };
}

// Bentuk lampiran untuk body /session/{id}/message.
export function attachmentBody(up) {
  if (!up || !up.objectKey) return null;
  return {
    upload_id: up.objectKey,
    file_path: up.fileName,
    file_name: up.fileName,
    mime_type: up.mimeType,
  };
}

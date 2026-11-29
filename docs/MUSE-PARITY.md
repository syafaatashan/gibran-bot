# Matriks Paritas Fitur: Muse.ai -> Gibran.ai (server MiniMax)

Sumber: bundle live muse.ai (164 endpoint /api/ terpetakan, sesi login aktif, 29 Nov 2026).
Semua padanan ditulis untuk arsitektur MiniMax: otak+ browser di cloud agent,
relay di container Northflank, permukaan di Telegram.

## Peta fitur

| Fitur Muse.ai (bukti) | Padanan Gibran.ai | Status |
|---|---|---|
| Chat, thread, delete-turn, themes (/api/chat/*) | Chat Telegram + sesi cloud per chat + /reset | ada |
| Side chats (/api/chat/sxs) | Percakapan turunan per user (skill/folder) | sebagian |
| Feed: infinite, prompt, regenerate, reorder, search, status (/api/feed/*) | Feed lowongan: kartu lowongan + /feed, /feed again, /feed search, urutan | baru |
| Idea cards (/api/idea-cards, /api/ideas/*) | Kartu ide: lowongan shorten + dream companies + /ideas | baru |
| Task background (/api/tasks/{job_id}) | Task terjadwal per user: scan harian, ringkasan mingguan | baru |
| Artifacts: pin, save, slides (/api/artifacts/*) | Berkas hasil kerja + pin/save | sebagian |
| Browser: lease, present, takeover, viewer, clipboard (/api/browser*, /api/browser-task/*) | Live frame di chat + keyboard take-over + rekaman video + instruksi klik/ketik | ada |
| Browser cookies (/api/browser/cookies/clear) | Storage state LinkedIn per user (dari live view) | baru |
| Computer context/previews (/api/computer/*) | frame_status.json + context browser per user | ada |
| Filesystem (/api/fs/subscribe) | Folder per user di volume + drive per akun | ada |
| Spaces, share, icons (/api/spaces/*) | Folder kerja Get a Job per user + skill | sebagian |
| Nodes: register, list, rename, heartbeat, unpair (/api/nodes/*) | Pairing perangkat user untuk take-over penuh | baru |
| Session list (/api/session/list) | /sessions per user: lihat & reset sesi | baru |
| Saved items (/api/saved/*) | Bookmark lowongan (/save, /saved) | baru |
| Memory (IDENTITY.md per VM) | Memori agen per akun + IDENTITAS.md per user | sebagian |
| Skills & plugins (/skill-hub, /plugins/*) | Skill /linkedin-job-finder + 20 skill hub + plugin install | ada |
| Email: mailbox, threads, owners (/api/email/*) | Kirim lamaran + follow-up per user | baru |
| Voice: dictation, speak, calls (/api/voice/*) | Voice note Telegram -> transcribe -> instruksi | baru |
| Approvals + network policy (SERVICE_SENTINEL) | Mode konfirmasi/auto + cap harian + stop conditions | ada |
| Voice calls, shopping, travel, podcasts, ads, messenger | di luar cakupan bot lowongan | - |

## Isolasi per user (WAJIB)

Setiap user Telegram punya:
1. Akun OAuth cloud sendiri (tag owner=chatId di chain pool; rotasi melompati
   akun milik user lain - lihat src/users.mjs isAccountUsableBy).
2. Sesi cloud sendiri (lease per chat di store).
3. Memory + drive cloud sendiri (per akun).
4. Folder data sendiri (/data/users/<chatId>).
5. Profil sendiri: mode apply, cap harian, token live view, rekaman.
6. IDENTITAS.md sendiri di workspace user (dipakai skill).

Aturan: JANGAN PERNAH memakai currentAccount() global untuk melayani user.
Pakai ensureAccount(chatId).

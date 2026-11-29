// Sends a one-off private note to named players' phones. Run from GitHub: Actions → "Send a note".
// Only players who turned notifications on will get it on their phone; the in-game note
// (notes.json) reaches everyone else the next time they open Tally.
import admin from 'firebase-admin';
import { readFileSync } from 'node:fs';
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
const db = admin.firestore(), fcm = admin.messaging();
let HOME = 'https://tally.thepuzzleshed.com/';
try { const d = readFileSync(new URL('../CNAME', import.meta.url), 'utf8').trim(); if (d) HOME = `https://${d}/`; } catch (e) {}
const names = (process.env.NICKNAMES || '').split(',').map(s => s.trim()).filter(Boolean);
const title = process.env.TITLE || 'A note from Tally', body = process.env.BODY || '';
for (const n of names) {
  const slug = n.toLowerCase().replace(/[^a-z0-9]/g, '');
  const nd = await db.collection('names').doc(slug).get();
  if (!nd.exists) { console.log(`::warning::No player called "${n}".`); continue; }
  const p = (await db.collection('push').doc(nd.data().uid).get()).data() || {};
  const tokens = (p.tokens || []).filter(Boolean);
  if (!tokens.length) { console.log(`${n}: notifications are off, they'll see the note in the game.`); continue; }
  const res = await fcm.sendEachForMulticast({ tokens, data: { title, body, tag: 'note', url: HOME },
    webpush: { headers: { Urgency: 'high', TTL: String(48 * 3600) }, fcmOptions: { link: HOME } } });
  console.log(`${n}: sent to ${res.successCount} of ${tokens.length} phone(s).`);
}

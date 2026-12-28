// Takes points off players (All time and league tables; not the weekly or Today tables),
// and can take them out of this week's Division 1. Run from GitHub: Actions → "Apply a penalty".
import admin from 'firebase-admin';
import { roundAt } from './game.mjs';
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
const db = admin.firestore(), FV = admin.firestore.FieldValue;
const names = (process.env.NICKNAMES || '').split(',').map(s => s.trim()).filter(Boolean);
const pts = Math.abs(parseInt(process.env.POINTS || '0', 10) || 0);
const demote = (process.env.DEMOTE || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const reason = process.env.REASON || '';
const R = roundAt(Date.now()), wk = Math.floor((Math.floor((R - 1) / 2) + 4) / 7);
const uidOf = async n => { const d = await db.collection('names').doc(n.toLowerCase().replace(/[^a-z0-9]/g, '')).get(); return d.exists ? d.data().uid : null; };
for (const n of names) {
  const uid = await uidOf(n); if (!uid) { console.log(`::warning::No player called "${n}".`); continue; }
  if (pts) {
    await db.collection('bonus').doc(`pen${Date.now()}_${uid}`).set({ kind: 'penalty', uid, name: n, pts: -pts, round: 0, day: -1, reason, ts: FV.serverTimestamp() });
    console.log(`${n}: ${pts} points taken off.`);
  }
}
if (demote.length) {
  const ref = db.collection('weekly').doc(`w${wk}`), doc = await ref.get();
  if (doc.exists) {
    const ids = new Set(); for (const n of demote) { const u = await uidOf(n); if (u) ids.add(u); }
    const div1 = doc.data().div1.filter(p => !ids.has(p.uid));
    if (div1.length < doc.data().div1.length || ids.size) { await ref.update({ div1, barred: FV.arrayUnion(...ids) }); console.log(`Taken out of this week's Division 1: ${demote.join(', ')}.`); }
    else console.log(`${demote.join(', ')} not in this week's Division 1.`);
  }
}
// Report: what each named player's All time is made of.
if (process.env.REPORT) {
  for (const n of process.env.REPORT.split(',').map(s => s.trim())) {
    const uid = await uidOf(n); if (!uid) continue;
    const p = (await db.collection('players').doc(uid).get()).data() || {};
    const b = (await db.collection('bonus').where('uid', '==', uid).get()).docs.map(d => d.data());
    console.log(`REPORT ${n}: total ${p.total}, bonus docs ${b.length}, bonus sum ${b.reduce((t, x) => t + (x.pts || 0), 0)}, penalties ${b.filter(x => x.kind === 'penalty').map(x => x.pts).join(',') || 'none'}`);
  }
}
if (process.env.REPORT) {
  for (const n of process.env.REPORT.split(',').map(s => s.trim())) {
    const uid = await uidOf(n); if (!uid) continue;
    const as = (await db.collection('attempts').where('uid', '==', uid).get()).docs.map(d => ({ id: d.id, ...d.data() }));
    for (const a of as) {
      const o = a.status !== 'done' ? 'playing' : a.won ? ((a.late ? a.pay === true : a.pay !== false) ? 'win' : 'void') : (a.late ? 'lateloss' : 'loss');
      const ch = (await db.collection('challenges').doc(a.ch || a.id.split('_')[0]).get()).data() || {};
      console.log(`ATT ${n} vs ${ch.setterName || a.setterName || '?'}: ${o}, ${(a.g || []).length} goes, stake ${a.stake}, id ${a.id}`);
    }
  }
}
// Void challenge results (attempt ids): no points either way, the setter gets their stake back.
for (const id of (process.env.VOID || '').split(',').map(s => s.trim()).filter(Boolean)) {
  const ref = db.collection('attempts').doc(id), d = await ref.get();
  if (!d.exists) { console.log(`::warning::No challenge result ${id}.`); continue; }
  await ref.update({ pay: false, voided: 'moderator' });
  console.log(`Voided: ${d.data().name || d.data().uid} vs ${d.data().setterName || d.data().setter}, stake ${d.data().stake}.`);
}
// Average fix: take every 2-goes-or-fewer crack out of these players' averages.
for (const n of (process.env.AVGFIX || '').split(',').map(s => s.trim()).filter(Boolean)) {
  const uid = await uidOf(n); if (!uid) continue;
  const sc = (await db.collection('scores').where('uid', '==', uid).get()).docs.filter(d => d.data().won && d.data().guesses <= 2);
  let pts = 0; for (const d of sc) { pts += d.data().points || 0; await d.ref.update({ void: true }); }
  await db.collection('bonus').doc(`avgfix_${uid}`).set({ kind: 'avgfix', uid, name: n, pts: 0, round: 0, day: -1, played: -sc.length, total: -pts, ts: FV.serverTimestamp() });
  console.log(`AVGFIX ${n}: ${sc.length} cracks in 2 or fewer taken out of the average (${pts} pts).`);
}
// Who has taken on these players' challenges.
for (const n of (process.env.SETTER || '').split(',').map(s => s.trim()).filter(Boolean)) {
  const uid = await uidOf(n); if (!uid) continue;
  const as = (await db.collection('attempts').where('setter', '==', uid).get()).docs.map(d => ({ id: d.id, ...d.data() }));
  for (const a of as) {
    const o = a.status !== 'done' ? 'playing' : a.won ? ((a.late ? a.pay === true : a.pay !== false) ? 'win' : 'void') : (a.late ? 'lateloss' : 'loss');
    const who = (await db.collection('players').doc(a.uid).get()).data() || {};
    const ts = a.ts && a.ts.toDate ? a.ts.toDate().toISOString().slice(0, 16) : '';
    console.log(`SET ${n}: ${who.name || a.uid} ${o}, ${(a.g || []).length} goes, stake ${a.stake}, ${ts}, ch ${a.id.split('_')[0]}`);
  }
}
// List chat comments by these nicknames (where they were posted).
for (const n of (process.env.CHATS || '').split(',').map(s => s.trim()).filter(Boolean)) {
  const uid = await uidOf(n); if (!uid) { console.log(`CHAT ${n}: no such player`); continue; }
  const cs = (await db.collection('comments').where('uid', '==', uid).get()).docs.map(d => ({ id: d.id, ...d.data() }));
  for (const c of cs) console.log(`CHAT ${n}: ${c.round === 1 ? 'new-version chat' : 'code No. ' + (c.round - 100000)} · ${c.ts && c.ts.toDate ? c.ts.toDate().toISOString().slice(0, 16) : ''} · ${String(c.text).slice(0, 160)}`);
  const ls = (await db.collection('lchat').where('uid', '==', uid).get()).docs.map(d => d.data());
  for (const c of ls) console.log(`LCHAT ${n}: league chat · ${c.ts && c.ts.toDate ? c.ts.toDate().toISOString().slice(0, 16) : ''} · ${String(c.text).slice(0, 160)}`);
  if (!cs.length && !ls.length) console.log(`CHAT ${n}: no comments found`);
}
// Copy a player's comments from a code's chat into the new-version chat: MOVECHAT="jack:133".
for (const spec of (process.env.MOVECHAT || '').split(',').map(s => s.trim()).filter(Boolean)) {
  const [n, code] = spec.split(':'); const uid = await uidOf(n); if (!uid) { console.log(`MOVE ${n}: no such player`); continue; }
  const cs = (await db.collection('comments').where('uid', '==', uid).get()).docs.filter(d => d.data().round === 100000 + Number(code));
  for (const d of cs) {
    const x = d.data(), id = 'fb_' + d.id, ref = db.collection('comments').doc(id);
    if ((await ref.get()).exists) { console.log(`MOVE ${n}: already copied`); continue; }
    await ref.set({ uid: x.uid, name: x.name, round: 1, text: x.text, ts: x.ts, from: Number(code) });
    console.log(`MOVE ${n}: copied a comment from code No. ${code} into the new-version chat.`);
  }
  if (!cs.length) console.log(`MOVE ${n}: nothing found on code No. ${code}`);
}

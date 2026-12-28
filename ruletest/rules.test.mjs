import fs from 'fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { collection, query, where, getDocs, doc, setDoc, updateDoc, deleteDoc, getDoc, writeBatch, runTransaction, serverTimestamp, increment, arrayUnion, arrayRemove } from 'firebase/firestore';

const env = await initializeTestEnvironment({ projectId: 'demo-tally', firestore: { rules: fs.readFileSync('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 } });
const DAY = Math.floor((Date.now() - 1792713600000) / 864e5) + 1;
const exp = () => Date.now() + 7 * 864e5;
const out = []; let fails = 0;
async function t(name, fn, ok) {
  try { ok ? await assertSucceeds(fn()) : await assertFails(fn()); out.push(`PASS ${name}`); }
  catch (e) { fails++; out.push(`FAIL ${name} :: ${String(e && e.message || e).replace(/\s+/g, ' ').slice(0, 600)}`); }
}
await env.withSecurityRulesDisabled(async ctx => {
  const d = ctx.firestore();
  for (const [u, n] of [['A', 'Ann'], ['B', 'Bob'], ['C', 'Cat'], ['D', 'Dan'], ['E', 'Eve']])
    await setDoc(doc(d, 'players', u), { name: n, total: 50, played: 5, wins: 5, last: 0 });
  const ch = (id, drop = []) => { const o = { setter: 'A', setterName: 'Ann', c: 't112345', cs: 1, target: 4, stake: 5, created: new Date(), expires: exp(), open: true, paused: false, round: 1, clue: true, tries: 0, cracks: 0 }; drop.forEach(k => delete o[k]); return setDoc(doc(d, 'challenges', id), o); };
  await ch('ch1'); await ch('ch2', ['paused', 'round', 'clue']); await ch('ch3');
});
const db = u => env.authenticatedContext(u).firestore();
const accept = (u, name, cid, round = 1, stake = 5, target = 4) => () => {
  const d = db(u), b = writeBatch(d);
  b.set(doc(d, 'attempts', `${cid}_${u}`), { ch: cid, uid: u, name, setter: 'A', sname: 'Ann', stake, target, round, day: DAY, g: [], status: 'playing', won: false, ts: serverTimestamp() });
  b.update(doc(d, 'challenges', cid), { tries: increment(1) });
  let n = 0;
  return env.withSecurityRulesDisabled(async c => { const s = await getDoc(doc(c.firestore(), 'limits', `${u}_${DAY}`)); n = s.exists() ? s.data().n : 0; })
    .then(() => { b.set(doc(d, 'limits', `${u}_${DAY}`), { uid: u, day: DAY, n: n + 1 }); return b.commit(); });
};
const finish = (u, cid, { won, late, pay, pause }) => () => {
  const d = db(u);
  return runTransaction(d, async tx => {
    await tx.get(doc(d, 'challenges', cid));
    const data = { g: won ? ['11111', '22222'] : ['1', '2', '3', '4'], status: 'done', won, secs: 30, ts: serverTimestamp() };
    if (late !== undefined) data.late = late; if (pay !== undefined) data.pay = pay;
    tx.update(doc(d, 'attempts', `${cid}_${u}`), data);
    if (won) tx.update(doc(d, 'challenges', cid), pause ? { cracks: increment(1), open: false, paused: true } : { cracks: increment(1) });
  });
};

// ---- challenge: create
await t('new-style challenge create', () => setDoc(doc(db('A'), 'challenges', 'n1'), { setter: 'A', setterName: 'Ann', c: 't112345', cs: 1, target: 4, stake: 5, created: serverTimestamp(), expires: exp(), open: true, paused: false, round: 1, clue: true, tries: 0, cracks: 0 }), true);
await t('old-style challenge create still works', () => setDoc(doc(db('A'), 'challenges', 'n2'), { setter: 'A', setterName: 'Ann', c: 't112345', cs: 1, target: 4, stake: 5, created: serverTimestamp(), expires: exp(), open: true, tries: 0, cracks: 0 }), true);
await t('cannot create already-paused challenge', () => setDoc(doc(db('A'), 'challenges', 'n3'), { setter: 'A', setterName: 'Ann', c: 't112345', cs: 1, target: 4, stake: 5, created: serverTimestamp(), expires: exp(), open: true, paused: true, round: 1, clue: true, tries: 0, cracks: 0 }), false);
// ---- challenge: accept, crack, late
await t('B accepts ch1', accept('B', 'Bob', 'ch1'), true);
await t('C accepts ch1', accept('C', 'Cat', 'ch1'), true);
await t('E accepts ch1', accept('E', 'Eve', 'ch1'), true);
await t('B cannot claim late while it is open', finish('B', 'ch1', { won: true, late: true, pay: true, pause: false }), false);
await t('B cracks first and pauses it', finish('B', 'ch1', { won: true, late: false, pay: true, pause: true }), true);
await t('C cannot claim not-late once paused', finish('C', 'ch1', { won: true, late: false, pay: true, pause: false }), false);
await t('C cannot pause it again', finish('C', 'ch1', { won: true, late: false, pay: true, pause: true }), false);
await t('C cracks it late (setter can pay)', finish('C', 'ch1', { won: true, late: true, pay: true, pause: false }), true);
await t('E fails late', finish('E', 'ch1', { won: false, late: true }), true);
await t('D cannot accept a paused challenge', accept('D', 'Dan', 'ch1'), false);
// ---- re-open / close
await t('B cannot re-open someone else\'s challenge', () => updateDoc(doc(db('B'), 'challenges', 'ch1'), { open: true, paused: false, round: 2, stake: 3, target: 5, clue: false, expires: exp() }), false);
await t('A cannot re-open with stake 20', () => updateDoc(doc(db('A'), 'challenges', 'ch1'), { open: true, paused: false, round: 2, stake: 20, target: 5, clue: false, expires: exp() }), false);
await t('A re-opens ch1 (round 2, 3 pts, 5 guesses, no clue)', () => updateDoc(doc(db('A'), 'challenges', 'ch1'), { open: true, paused: false, round: 2, stake: 3, target: 5, clue: false, expires: exp() }), true);
await t('A cannot re-open an already open challenge', () => updateDoc(doc(db('A'), 'challenges', 'ch1'), { open: true, paused: false, round: 3, stake: 3, target: 5, clue: false, expires: exp() }), false);
await t('B cannot play it again after re-open', accept('B', 'Bob', 'ch1', 2, 3, 5), false);
await t('D cannot join with old round number', accept('D', 'Dan', 'ch1', 1, 3, 5), false);
await t('D accepts round 2', accept('D', 'Dan', 'ch1', 2, 3, 5), true);
await t('D cracks round 2 first and pauses it', finish('D', 'ch1', { won: true, late: false, pay: true, pause: true }), true);
await t('cannot fail with guesses left', finish('C', 'ch3', { won: false, late: false }), false);
await t('the void case: cracks first but setter cannot pay (pay false) still pauses', async () => { await accept('D', 'Dan', 'ch3')(); return finish('D', 'ch3', { won: true, late: false, pay: false, pause: true })(); }, true);
await t('A closes paused ch1', () => updateDoc(doc(db('A'), 'challenges', 'ch1'), { open: false, paused: false }), true);
await t('B cannot close someone else\'s', () => updateDoc(doc(db('B'), 'challenges', 'ch3'), { open: false, paused: false }), false);
// ---- old-style challenge flow still works (for the minutes before the new game goes live)
await t('old-style accept (no round)', () => { const d = db('B'), b = writeBatch(d);
  b.set(doc(d, 'attempts', 'ch2_B'), { ch: 'ch2', uid: 'B', name: 'Bob', setter: 'A', sname: 'Ann', stake: 5, target: 4, day: DAY, g: [], status: 'playing', won: false, ts: serverTimestamp() });
  b.update(doc(d, 'challenges', 'ch2'), { tries: increment(1) }); b.set(doc(d, 'limits', `B_${DAY}`), { uid: 'B', day: DAY, n: 2 }); return b.commit(); }, true); // B accepted ch1 once
await t('old-style crack (no late/pay, cracks only)', finish('B', 'ch2', { won: true, pause: false }), true);
await t('old-style close (open only)', () => updateDoc(doc(db('A'), 'challenges', 'n2'), { open: false }), true);
await t('A closes paused (void) ch3', () => updateDoc(doc(db('A'), 'challenges', 'ch3'), { open: false, paused: false }), true);
// ---- leagues
const mkLeague = (withMember) => () => { const d = db('A'), b = writeBatch(d);
  b.set(doc(d, 'leagues', withMember ? 'L1' : 'L0'), { name: 'Depot Lot', owner: 'A', ownerName: 'Ann', members: ['A'], created: serverTimestamp() });
  if (withMember) b.set(doc(d, 'members', 'L1_A'), { league: 'L1', uid: 'A', name: 'Ann', joined: serverTimestamp() });
  return b.commit(); };
await t('league needs its member record', mkLeague(false), false);
await t('A creates league', mkLeague(true), true);
const invite = (from, fromName, to, toName, lid = 'L1') => () => setDoc(doc(db(from), 'invites', `${lid}_${to}`), { league: lid, leagueName: 'Depot Lot', uid: to, name: toName, from: fromName, ts: serverTimestamp() });
await t('A invites B', invite('A', 'Ann', 'B', 'Bob'), true);
await t('B cannot invite to A\'s league', invite('B', 'Bob', 'C', 'Cat'), false);
await t('A cannot invite a member', invite('A', 'Ann', 'A', 'Ann'), false);
const join = (u, n, lid = 'L1') => () => { const d = db(u), b = writeBatch(d);
  b.update(doc(d, 'leagues', lid), { members: arrayUnion(u) });
  b.set(doc(d, 'members', `${lid}_${u}`), { league: lid, uid: u, name: n, joined: serverTimestamp() });
  b.delete(doc(d, 'invites', `${lid}_${u}`)); return b.commit(); };
await t('C cannot join without an invite', join('C', 'Cat'), false);
await t('B joins with invite', join('B', 'Bob'), true);
await t('A invites C', invite('A', 'Ann', 'C', 'Cat'), true);
await t('C declines (deletes invite)', () => deleteDoc(doc(db('C'), 'invites', 'L1_C')), true);
await t('A invites C again', invite('A', 'Ann', 'C', 'Cat'), true);
await t('C joins', join('C', 'Cat'), true);
await t('B can read league', () => getDoc(doc(db('B'), 'leagues', 'L1')), true);
await t('signed-out cannot read league', () => getDoc(doc(env.unauthenticatedContext().firestore(), 'leagues', 'L1')), false);
await t('D (not member) cannot remove B', () => { const d = db('D'), b = writeBatch(d); b.update(doc(d, 'leagues', 'L1'), { members: arrayRemove('B') }); return b.commit(); }, false);
await t('B cannot remove C', () => { const d = db('B'), b = writeBatch(d); b.update(doc(d, 'leagues', 'L1'), { members: arrayRemove('C') }); b.delete(doc(d, 'members', 'L1_C')); return b.commit(); }, false);
await t('B cannot remove the owner', () => { const d = db('B'), b = writeBatch(d); b.update(doc(d, 'leagues', 'L1'), { members: arrayRemove('A') }); return b.commit(); }, false);
await t('A removes C', () => { const d = db('A'), b = writeBatch(d); b.update(doc(d, 'leagues', 'L1'), { members: arrayRemove('C') }); b.delete(doc(d, 'members', 'L1_C')); return b.commit(); }, true);
await t('B leaves', () => { const d = db('B'), b = writeBatch(d); b.update(doc(d, 'leagues', 'L1'), { members: arrayRemove('B') }); b.delete(doc(d, 'members', 'L1_B')); return b.commit(); }, true);
await t('owner cannot leave own league', () => { const d = db('A'), b = writeBatch(d); b.update(doc(d, 'leagues', 'L1'), { members: arrayRemove('A') }); b.delete(doc(d, 'members', 'L1_A')); return b.commit(); }, false);
await t('A cannot rename league', () => updateDoc(doc(db('A'), 'leagues', 'L1'), { name: 'X' }), false);
await t('A invites D (for delete test)', invite('A', 'Ann', 'D', 'Dan'), true);
await t('B cannot delete league', () => deleteDoc(doc(db('B'), 'leagues', 'L1')), false);
await t('A deletes league with its records', () => { const d = db('A'), b = writeBatch(d); b.delete(doc(d, 'members', 'L1_A')); b.delete(doc(d, 'invites', 'L1_D')); b.delete(doc(d, 'leagues', 'L1')); return b.commit(); }, true);

// ---- chat
await env.withSecurityRulesDisabled(async ctx => {
  const d = ctx.firestore();
  await setDoc(doc(d, 'players', 'M'), { name: 'Mathew', total: 0, played: 0, wins: 0, last: 0 });
  await setDoc(doc(d, 'names', 'mathew'), { uid: 'M' });
  await setDoc(doc(d, 'scores', '100017_A'), { uid: 'A', name: 'Ann', day: 100017 });
  await setDoc(doc(d, 'scores', '100017_B'), { uid: 'B', name: 'Bob', day: 100017 });
  await setDoc(doc(d, 'comments', 'cB'), { uid: 'B', name: 'Bob', round: 100017, text: 'hi', ts: new Date() });
});
const cm = (u, extra = {}) => () => setDoc(doc(db(u), 'comments', 'c' + u + Math.random()), { uid: u, name: { A: 'Ann', B: 'Bob', C: 'Cat' }[u], round: 100017, text: 'nice one', ts: serverTimestamp(), ...extra });
await t('A (finished) can comment', cm('A'), true);
await t('C (not finished) cannot comment', cm('C'), false);
await t('A cannot post as Bob', () => setDoc(doc(db('A'), 'comments', 'x1'), { uid: 'A', name: 'Bob', round: 100017, text: 'x', ts: serverTimestamp() }), false);
await t('A cannot post 281 chars', cm('A', { text: 'x'.repeat(281) }), false);
await t('A cannot post empty', cm('A', { text: '' }), false);
await t('signed-out can read comments', () => getDoc(doc(env.unauthenticatedContext().firestore(), 'comments', 'cB')), true);
await t('A cannot delete Bob comment', () => deleteDoc(doc(db('A'), 'comments', 'cB')), false);
await t('A reports Bob comment', () => setDoc(doc(db('A'), 'reports', 'cB_A'), { cid: 'cB', round: 100017, uid: 'B', name: 'Bob', text: 'hi', by: 'A', ts: serverTimestamp() }), true);
await t('A cannot report as someone else', () => setDoc(doc(db('A'), 'reports', 'cB_C'), { cid: 'cB', round: 100017, uid: 'B', name: 'Bob', text: 'hi', by: 'C', ts: serverTimestamp() }), false);
await t('A cannot read reports', () => getDoc(doc(db('A'), 'reports', 'cB_A')), false);
await t('Mathew can read reports', () => getDoc(doc(db('M'), 'reports', 'cB_A')), true);
await t('A cannot ban Bob', () => setDoc(doc(db('A'), 'bans', 'B'), { name: 'Bob', ts: serverTimestamp() }), false);
await t('Mathew bans Bob', () => setDoc(doc(db('M'), 'bans', 'B'), { name: 'Bob', ts: serverTimestamp() }), true);
await t('Bob can no longer comment', cm('B'), false);
await t('Bob can see he is banned', () => getDoc(doc(db('B'), 'bans', 'B')), true);
await t('Mathew deletes Bob comment', () => deleteDoc(doc(db('M'), 'comments', 'cB')), true);
await t('Mathew clears report', () => deleteDoc(doc(db('M'), 'reports', 'cB_A')), true);
await t('A deletes own comment', async () => { const id = 'own1'; await env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), 'comments', id), { uid: 'A', name: 'Ann', round: 100017, text: 'x', ts: new Date() })); return deleteDoc(doc(db('A'), 'comments', id)); }, true);
// ---- push settings with the new-home marker
await t('push doc with home marker', () => setDoc(doc(db('A'), 'push', 'A'), { codes: true, mine: true, daily: true, name: 'Ann', tokens: ['t1'], home: 'puzzleshed', updated: serverTimestamp() }), true);

// ---- league chat
await env.withSecurityRulesDisabled(async ctx => {
  const d = ctx.firestore();
  await setDoc(doc(d, 'leagues', 'LC'), { name: 'Chat L', owner: 'A', members: ['A', 'B'], created: new Date() });
  await setDoc(doc(d, 'leagues', 'LX'), { name: 'Other', owner: 'C', members: ['C'], created: new Date() });
  await setDoc(doc(d, 'lchat', 'm1'), { league: 'LC', uid: 'B', name: 'Bob', round: 100017, text: 'hi', ts: new Date() });
  await setDoc(doc(d, 'lchat', 'm2'), { league: 'LX', uid: 'C', name: 'Cat', round: 100017, text: 'secret', ts: new Date() });
});
const lmsg = (u, lid, extra = {}) => () => setDoc(doc(db(u), 'lchat', 'n' + u + Math.random()), { league: lid, uid: u, name: { A: 'Ann', B: 'Bob', C: 'Cat' }[u], round: 100017, text: 'go on then', ts: serverTimestamp(), ...extra });
await t('member A posts in league chat', lmsg('A', 'LC'), true);
await t('non-member C cannot post in LC', lmsg('C', 'LC'), false);
await t('A cannot post as Bob', lmsg('A', 'LC', { name: 'Bob' }), false);
await t('A cannot post 281 chars', lmsg('A', 'LC', { text: 'x'.repeat(281) }), false);
await t('member B lists LC chat', () => getDocs(query(collection(db('B'), 'lchat'), where('league', '==', 'LC'))), true);
await t('non-member C cannot list LC chat', () => getDocs(query(collection(db('C'), 'lchat'), where('league', '==', 'LC'))), false);
await t('signed-out cannot list LC chat', () => getDocs(query(collection(env.unauthenticatedContext().firestore(), 'lchat'), where('league', '==', 'LC'))), false);
await t('A cannot read other league message', () => getDoc(doc(db('A'), 'lchat', 'm2')), false);
await t('B cannot delete owner-less message of A? (A posts, B deletes) blocked', async () => { await env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), 'lchat', 'a1'), { league: 'LC', uid: 'A', name: 'Ann', round: 1, text: 'x', ts: new Date() })); return deleteDoc(doc(db('B'), 'lchat', 'a1')); }, false);
await t('owner A deletes B message', () => deleteDoc(doc(db('A'), 'lchat', 'm1')), true);
await t('B deletes own message', async () => { await env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), 'lchat', 'b1'), { league: 'LC', uid: 'B', name: 'Bob', round: 1, text: 'x', ts: new Date() })); return deleteDoc(doc(db('B'), 'lchat', 'b1')); }, true);
await t('moderator deletes in any league', () => deleteDoc(doc(db('M'), 'lchat', 'm2')), true);

await t('A reports a league chat message', () => setDoc(doc(db('A'), 'reports', 'lm9_A'), { cid: 'lm9', league: 'LC', round: 100017, uid: 'B', name: 'Bob', text: 'hi', by: 'A', ts: serverTimestamp() }), true);
await t('report with unknown field still blocked', () => setDoc(doc(db('A'), 'reports', 'lm8_A'), { cid: 'lm8', league: 'LC', round: 1, uid: 'B', name: 'Bob', text: 'hi', by: 'A', ts: serverTimestamp(), extra: 1 }), false);

// ---- bonus + weekly divisions: read-only
await env.withSecurityRulesDisabled(async ctx => { const d = ctx.firestore();
  await setDoc(doc(d, 'bonus', 'c100067_A'), { kind: 'code', round: 100067, uid: 'A', name: 'Ann', pts: 5 });
  await setDoc(doc(d, 'weekly', 'w5'), { week: 5, div1: [] }); });
await t('anyone reads bonus', () => getDoc(doc(env.unauthenticatedContext().firestore(), 'bonus', 'c100067_A')), true);
await t('anyone reads weekly', () => getDoc(doc(env.unauthenticatedContext().firestore(), 'weekly', 'w5')), true);
await t('player cannot award self bonus', () => setDoc(doc(db('A'), 'bonus', 'c100068_A'), { kind: 'code', round: 100068, uid: 'A', name: 'Ann', pts: 5 }), false);
await t('player cannot change bonus', () => updateDoc(doc(db('A'), 'bonus', 'c100067_A'), { pts: 50 }), false);
await t('player cannot edit divisions', () => setDoc(doc(db('A'), 'weekly', 'w5'), { week: 5, div1: [{ uid: 'A' }] }), false);

// ---- poll votes
const vote = (u, choice, extra = {}) => () => setDoc(doc(db(u), 'votes', u), { choice, name: 'Ann', poll: 'word-trial-1', ts: serverTimestamp(), ...extra });
await t('A votes', vote('A', 'word'), true);
await t('A changes vote', vote('A', 'own'), true);
await t('anyone reads votes', () => getDocs(collection(env.unauthenticatedContext().firestore(), 'votes')), true);
await t('B cannot vote as A', () => setDoc(doc(db('B'), 'votes', 'A'), { choice: 'word', name: 'Bob', poll: 'word-trial-1', ts: serverTimestamp() }), false);
await t('bad choice blocked', vote('B', 'maybe'), false);
await t('extra field blocked', vote('B', 'word', { n: 5 }), false);
await t('signed-out cannot vote', () => setDoc(doc(env.unauthenticatedContext().firestore(), 'votes', 'X'), { choice: 'word', name: 'X', poll: 'word-trial-1', ts: serverTimestamp() }), false);
await t('cannot delete vote', () => deleteDoc(doc(db('A'), 'votes', 'A')), false);

// ---- trial feedback chat (round 1): open to any signed-in player
await t('A posts in feedback chat without a score', () => setDoc(doc(db('A'), 'comments', 'fb1'), { uid: 'A', name: 'Ann', round: 1, text: 'like it', ts: serverTimestamp() }), true);
await t('A cannot post in a code chat without a score', () => setDoc(doc(db('A'), 'comments', 'fb2'), { uid: 'A', name: 'Ann', round: 100500, text: 'x', ts: serverTimestamp() }), false);
await t('signed-out cannot post feedback', () => setDoc(doc(env.unauthenticatedContext().firestore(), 'comments', 'fb3'), { uid: 'A', name: 'Ann', round: 1, text: 'x', ts: serverTimestamp() }), false);

// ---- per-code votes
await env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), 'scores', '100133_A'), { uid: 'A', name: 'Ann', day: 100133, points: 4 }));
const cv = (u, round, choice, id) => () => setDoc(doc(db(u), 'votes', id || `${u}_${round}`), { choice, name: 'Ann', poll: 'word-trial-1', round, ts: serverTimestamp() });
await t('A votes undecided for a code she played', cv('A', 100133, 'undecided'), true);
await t('A changes that code vote', cv('A', 100133, 'word'), true);
await t('A cannot vote for a code she has not played', cv('A', 100134, 'word'), false);
await t('B cannot vote with A played code', cv('B', 100133, 'word'), false);
await t('B cannot write A code vote', cv('B', 100133, 'word', 'A_100133'), false);
await t('id must match round', cv('A', 100133, 'word', 'A_100999'), false);
await t('single vote can now be undecided', () => setDoc(doc(db('A'), 'votes', 'A'), { choice: 'undecided', name: 'Ann', poll: 'word-trial-1', ts: serverTimestamp() }), true);

// ---- moderator 'noted' tick on comments
await env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), 'comments', 'nt1'), { uid: 'A', name: 'Ann', round: 1, text: 'idea', ts: new Date() }));
await t('mod marks a comment noted', () => updateDoc(doc(db('M'), 'comments', 'nt1'), { noted: true }), true);
await t('mod can undo noted', () => updateDoc(doc(db('M'), 'comments', 'nt1'), { noted: false }), true);
await t('player cannot mark noted', () => updateDoc(doc(db('A'), 'comments', 'nt1'), { noted: true }), false);
await t('mod cannot change the text', () => updateDoc(doc(db('M'), 'comments', 'nt1'), { text: 'changed' }), false);
await t('noted must be true/false', () => updateDoc(doc(db('M'), 'comments', 'nt1'), { noted: 'yes' }), false);

await env.cleanup();
const txt = `${fails ? 'FAILED' : 'ALL PASSED'} (${out.length - fails}/${out.length})\n` + out.join('\n') + '\n';
fs.writeFileSync('results.txt', txt); console.log(txt);
process.exit(0);

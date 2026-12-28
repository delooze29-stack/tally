// Compares the Firestore rules that are live in Firebase with firestore.rules in this repo.
import admin from 'firebase-admin';
import { readFileSync } from 'node:fs';
const sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
const cred = admin.credential.cert(sa);
const { access_token } = await cred.getAccessToken();
const H = { Authorization: `Bearer ${access_token}` };
const base = `https://firebaserules.googleapis.com/v1/projects/${sa.project_id}`;
const rel = await (await fetch(`${base}/releases/cloud.firestore`, { headers: H })).json();
if (!rel.rulesetName) { console.log('Could not read the live rules:', JSON.stringify(rel).slice(0, 300)); process.exit(0); }
const rs = await (await fetch(`https://firebaserules.googleapis.com/v1/${rel.rulesetName}`, { headers: H })).json();
const live = (rs.source.files[0].content || '').replace(/\r/g, '').trim();
const mine = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8').replace(/\r/g, '').trim();
console.log('Live rules published:', rel.updateTime);
if (live === mine) console.log('RESULT: MATCH - the live rules are exactly the file.');
else {
  console.log('RESULT: DIFFERENT');
  const a = live.split('\n'), b = mine.split('\n');
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) { console.log(`first difference at line ${i + 1}:\n live: ${a[i]}\n file: ${b[i]}`); break; }
  console.log('has undecided:', live.includes("'undecided'"), '| has per-code votes:', live.includes("'_' + string(request.resource.data.round)"), '| live lines', a.length, 'file lines', b.length);
}

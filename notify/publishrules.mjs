// Puts firestore.rules live in Firebase. Run only from the "Publish rules" button, after the rules tests pass.
import admin from 'firebase-admin';
import { readFileSync } from 'node:fs';
const sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
const { access_token } = await admin.credential.cert(sa).getAccessToken();
const H = { Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json' };
const base = `https://firebaserules.googleapis.com/v1/projects/${sa.project_id}`;
const content = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
const source = { files: [{ name: 'firestore.rules', content }] };
const dry = process.env.DRY_RUN === 'true';
// 1. Ask Firebase to check the rules compile.
const chk = await (await fetch(`${base}:test`, { method: 'POST', headers: H, body: JSON.stringify({ source }) })).json();
const issues = (chk.issues || []).filter(i => i.severity === 'ERROR');
if (chk.error || issues.length) { console.log('::error::Firebase rejected the rules:', JSON.stringify(chk.error || issues).slice(0, 800)); process.exit(1); }
console.log('Firebase says the rules are valid.');
if (dry) { console.log('RESULT: CHECK ONLY - nothing was published.'); process.exit(0); }
// 2. Save them as a new ruleset and point the live database at it.
const rs = await (await fetch(`${base}/rulesets`, { method: 'POST', headers: H, body: JSON.stringify({ source }) })).json();
if (!rs.name) { console.log('::error::Could not save the rules:', JSON.stringify(rs).slice(0, 800)); process.exit(1); }
const rel = await (await fetch(`${base}/releases/cloud.firestore`, { method: 'PATCH', headers: H,
  body: JSON.stringify({ release: { name: `projects/${sa.project_id}/releases/cloud.firestore`, rulesetName: rs.name } }) })).json();
if (!rel.rulesetName) { console.log('::error::Could not publish:', JSON.stringify(rel).slice(0, 800)); process.exit(1); }
console.log(`RESULT: PUBLISHED at ${rel.updateTime} (${rs.name}).`);

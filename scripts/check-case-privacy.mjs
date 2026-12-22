// Read-only inventory. Run in Google Cloud Shell with a Cloud Datastore Viewer account.
// Uses only GET requests. No credentials, document IDs or case details are printed.
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

const mode = process.argv[2];
assert.equal(process.argv.length, 3);
assert.ok(['--production-read-only','--emulator'].includes(mode));
const local = mode === '--emulator';
const host = process.env.FIRESTORE_EMULATOR_HOST;
if (local) assert.match(host ?? '', /^127\.0\.0\.1:\d+$/);
else assert.ok(!host, 'Unset the emulator host before checking production.');
const project = local ? 'demo-advdiary' : 'adv-diary-100ff';
const base = (local ? 'http://' + host : 'https://firestore.googleapis.com')
  + '/v1/projects/' + project + '/databases/(default)/documents/';
const summary = { project, workspaces: 0, cases: 0, legacyFeeCases: 0, affectedWorkspaces: 0, undated: 0 };
let token;

async function* list(path, fields, showMissing = false) {
  let cursor;
  do {
    const url = new URL(base + path);
    url.searchParams.set('pageSize', '300');
    if (showMissing) url.searchParams.set('showMissing', 'true');
    for (const field of fields) url.searchParams.append('mask.fieldPaths', field);
    if (cursor) url.searchParams.set('pageToken', cursor);
    const response = await fetch(url, {
      headers: { Authorization: 'Bearer ' + token }, redirect: 'error', signal: AbortSignal.timeout(30000)
    });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const page = await response.json();
    yield* page.documents ?? [];
    cursor = page.nextPageToken;
  } while (cursor);
}

try {
  token = local ? 'owner' : execFileSync('gcloud', ['auth','print-access-token'],
    { encoding: 'utf8', stdio: ['ignore','pipe','ignore'] }).trim();
  for await (const parent of list('users', ['createdAt'], true)) {
    const id = parent.name.split('/').at(-1);
    assert.ok(id && id !== '.' && id !== '..');
    summary.workspaces++;
    let affected = false;
    for await (const row of list('users/' + encodeURIComponent(id) + '/cases', ['fee','feesPaid','createdAt'])) {
      const fields = row.fields ?? {};
      summary.cases++;
      if (!fields.createdAt || 'nullValue' in fields.createdAt) summary.undated++;
      if ('fee' in fields || 'feesPaid' in fields) {
        affected = true;
        summary.legacyFeeCases++;
      }
    }
    if (affected) summary.affectedWorkspaces++;
  }
  console.log(JSON.stringify(summary));
  if (!summary.cases || summary.legacyFeeCases) process.exitCode = 2;
} catch (error) {
  console.error('Inventory incomplete. No clearance.', /^HTTP \d{3}$/.test(error.message) ? error.message : 'Check Google Cloud sign-in and access.');
  process.exitCode = 1;
}

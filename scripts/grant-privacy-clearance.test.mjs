import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFirestoreBaseUrl,
  verifyAndClearWorkspacePrivacy,
} from './grant-privacy-clearance.mjs';

test('grant-privacy-clearance: enforces loopback emulator and project allowlist', () => {
  assert.throws(
    () => buildFirestoreBaseUrl({ emulatorHost: '127.0.0.1:8080', projectId: 'adv-diary-100ff' }),
    /demo-\*/
  );
  assert.throws(
    () => buildFirestoreBaseUrl({ emulatorHost: '', projectId: 'unknown-proj' }),
    /Unsupported target project/
  );
  assert.equal(
    buildFirestoreBaseUrl({ emulatorHost: '', projectId: 'adv-diary-100ff' }),
    'https://firestore.googleapis.com/v1/projects/adv-diary-100ff/databases/(default)/documents/'
  );
});

test('grant-privacy-clearance: blocks clearance when legacy fee fields exist and supports dry-run/grant/revoke', async () => {
  const dirtyFetch = async () =>
    new Response(
      JSON.stringify({
        documents: [
          { fields: {} },
          { fields: { fee: { integerValue: '5000' } } },
        ],
      }),
      { status: 200 }
    );

  const blocked = await verifyAndClearWorkspacePrivacy({
    workspaceId: 'ws-dirty',
    projectId: 'demo-advdiary',
    emulatorHost: '127.0.0.1:8080',
    dryRun: false,
    fetchImpl: dirtyFetch,
  });
  assert.equal(blocked.eligible, false);
  assert.equal(blocked.workspaceCleared, false);
  assert.equal(blocked.legacyFeeCases, 1);

  const calls = [];
  const cleanFetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method });
    if (init.method === 'GET') {
      return new Response(JSON.stringify({ documents: [{ fields: {} }, { fields: {} }] }), {
        status: 200,
      });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  };

  // Dry-run performs zero PATCH writes
  const dry = await verifyAndClearWorkspacePrivacy({
    workspaceId: 'ws-clean',
    projectId: 'demo-advdiary',
    emulatorHost: '127.0.0.1:8080',
    dryRun: true,
    fetchImpl: cleanFetch,
  });
  assert.equal(dry.eligible, true);
  assert.equal(dry.workspaceCleared, false);
  assert.equal(calls.filter((c) => c.method === 'PATCH').length, 0);

  // Execute writes casePrivacyAudits/ws-clean
  const execRes = await verifyAndClearWorkspacePrivacy({
    workspaceId: 'ws-clean',
    projectId: 'demo-advdiary',
    emulatorHost: '127.0.0.1:8080',
    dryRun: false,
    fetchImpl: cleanFetch,
  });
  assert.equal(execRes.eligible, true);
  assert.equal(execRes.workspaceCleared, true);
  assert.equal(calls.filter((c) => c.method === 'PATCH').length, 1);

  // Revoke deletes casePrivacyAudits/ws-clean
  const revokeRes = await verifyAndClearWorkspacePrivacy({
    workspaceId: 'ws-clean',
    projectId: 'demo-advdiary',
    emulatorHost: '127.0.0.1:8080',
    dryRun: false,
    revoke: true,
    fetchImpl: cleanFetch,
  });
  assert.equal(revokeRes.action, 'revoke');
  assert.equal(calls.filter((c) => c.method === 'DELETE').length, 1);
});

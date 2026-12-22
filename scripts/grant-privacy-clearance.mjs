/**
 * Least-privilege, dry-run-first Workspace Privacy Clearance utility.
 *
 * Scans every case document (including soft-deleted & closed cases) in a target
 * workspace for legacy `fee` or `feesPaid` fields. Only when 0 legacy fee fields
 * exist (and --execute is explicitly passed) does it write:
 *   casePrivacyAudits/{workspaceId} = { feeFieldsRemoved: true }
 * Supports --revoke to delete/clear casePrivacyAudits/{workspaceId}.
 *
 * Never prints client names, case numbers, document contents, or tokens.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

export function buildFirestoreBaseUrl({ emulatorHost = '', projectId }) {
  if (emulatorHost) {
    if (!/^(127\.0\.0\.1|localhost):\d+$/.test(emulatorHost)) {
      throw new Error('FIRESTORE_EMULATOR_HOST must be loopback.');
    }
    if (!/^demo-[a-z0-9-]+$/.test(projectId)) {
      throw new Error('Emulator mode requires a demo-* project ID.');
    }
    return `http://${emulatorHost}/v1/projects/${projectId}/databases/(default)/documents/`;
  }
  if (!['adv-diary-100ff', 'adv-diary-staging'].includes(projectId)) {
    throw new Error(`Unsupported target project "${projectId}".`);
  }
  return `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/`;
}

export async function verifyAndClearWorkspacePrivacy({
  workspaceId,
  projectId,
  emulatorHost = '',
  dryRun = true,
  revoke = false,
  token,
  fetchImpl = globalThis.fetch,
}) {
  assert.ok(workspaceId && !workspaceId.includes('/') && !workspaceId.includes('..'), 'Invalid workspaceId.');
  const baseUrl = buildFirestoreBaseUrl({ emulatorHost, projectId });
  const authHeader = `Bearer ${token || (emulatorHost ? 'owner' : '')}`;

  if (revoke) {
    const auditUrl = `${baseUrl}casePrivacyAudits/${encodeURIComponent(workspaceId)}`;
    if (!dryRun) {
      const res = await fetchImpl(auditUrl, {
        method: 'DELETE',
        headers: { Authorization: authHeader },
      });
      if (!res.ok && res.status !== 404) {
        throw new Error(`Revoke failed with HTTP ${res.status}.`);
      }
    }
    return {
      projectId,
      action: 'revoke',
      dryRun,
      workspaceCleared: false,
      casesScanned: 0,
      legacyFeeCases: 0,
    };
  }

  let cursor = '';
  let casesScanned = 0;
  let legacyFeeCases = 0;
  do {
    const url = new URL(`${baseUrl}users/${encodeURIComponent(workspaceId)}/cases`);
    url.searchParams.set('pageSize', '300');
    url.searchParams.append('mask.fieldPaths', 'fee');
    url.searchParams.append('mask.fieldPaths', 'feesPaid');
    if (cursor) url.searchParams.set('pageToken', cursor);

    const res = await fetchImpl(url.toString(), {
      method: 'GET',
      headers: { Authorization: authHeader },
    });
    if (!res.ok) {
      throw new Error(`Case scan failed with HTTP ${res.status}.`);
    }
    const page = await res.json();
    for (const doc of page.documents ?? []) {
      casesScanned += 1;
      const fields = doc.fields ?? {};
      if ('fee' in fields || 'feesPaid' in fields) {
        legacyFeeCases += 1;
      }
    }
    cursor = page.nextPageToken || '';
  } while (cursor);

  if (legacyFeeCases > 0) {
    return {
      projectId,
      action: 'grant',
      dryRun,
      eligible: false,
      workspaceCleared: false,
      casesScanned,
      legacyFeeCases,
      reason: 'Legacy fee or feesPaid fields still exist on shared case documents.',
    };
  }

  if (!dryRun) {
    const auditUrl = `${baseUrl}casePrivacyAudits/${encodeURIComponent(workspaceId)}`;
    const writeRes = await fetchImpl(auditUrl, {
      method: 'PATCH',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fields: {
          feeFieldsRemoved: { booleanValue: true },
        },
      }),
    });
    if (!writeRes.ok) {
      throw new Error(`Clearance write failed with HTTP ${writeRes.status}.`);
    }
  }

  return {
    projectId,
    action: 'grant',
    dryRun,
    eligible: true,
    workspaceCleared: !dryRun,
    casesScanned,
    legacyFeeCases: 0,
  };
}

const isCli =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop());

if (isCli && process.argv.length >= 3) {
  const args = process.argv.slice(2);
  const workspaceId = args.find((a) => a.startsWith('--workspace='))?.split('=')[1] || '';
  const projectId = args.find((a) => a.startsWith('--project='))?.split('=')[1] || '';
  const execute = args.includes('--execute');
  const revoke = args.includes('--revoke');
  const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST || '';
  const token = emulatorHost
    ? 'owner'
    : execFileSync('gcloud', ['auth', 'print-access-token'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();

  verifyAndClearWorkspacePrivacy({
    workspaceId,
    projectId,
    emulatorHost,
    dryRun: !execute,
    revoke,
    token,
  })
    .then((summary) => {
      console.log(JSON.stringify(summary, null, 2));
      if (summary.eligible === false) process.exitCode = 2;
    })
    .catch((err) => {
      console.error('Privacy clearance aborted:', err.message);
      process.exit(1);
    });
}

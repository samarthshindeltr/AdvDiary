/**
 * Read-Only Case Schema Inventory CLI (Phase 3A.3 Gate 1)
 *
 * Usage:
 *   Staging (impersonating advdiary-schema-inventory@adv-diary-staging.iam.gserviceaccount.com via read-only REST GET):
 *     node scripts/case-schema-inventory.mjs --dry-run --project adv-diary-staging --workspace <uid> --expected-principal advdiary-schema-inventory@adv-diary-staging.iam.gserviceaccount.com --expected-source-principal <email> --out <path.ndjson>
 *   Emulator (requires FIRESTORE_EMULATOR_HOST):
 *     node scripts/case-schema-inventory.mjs --dry-run --emulator --project adv-diary-rules-test --workspace <uid> --out <path.ndjson>
 *
 * Strictly read-only: uses only Firestore REST GET on users/{wsId}/cases and users/{wsId}/hearings.
 * Requires --dry-run, allowlists only 'adv-diary-staging' for live reads,
 * verifies source ADC identity and impersonated target principal before any read.
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  buildInventoryReport,
  fetchStagingCollectionViaRest,
  parseAndValidateInventoryArgs,
  resolveAndVerifyStagingInventoryCredential,
} from './case-schema-inventory-lib.mjs';

async function fetchWorkspaceDocsViaEmulator(projectId, workspaceId, emulatorHost) {
  if (!emulatorHost) {
    throw new Error('FIRESTORE_EMULATOR_HOST is required for emulator execution.');
  }
  const [host, portStr] = emulatorHost.split(':');
  const port = Number(portStr);
  if (!host || !Number.isInteger(port) || port <= 0) {
    throw new Error(`Invalid FIRESTORE_EMULATOR_HOST "${emulatorHost}". Expected host:port.`);
  }

  const { initializeTestEnvironment } = await import('@firebase/rules-unit-testing');
  const { collection, getDocs } = await import('firebase/firestore');

  const rules = fs.readFileSync(path.resolve('firestore.rules'), 'utf8');
  const testEnv = await initializeTestEnvironment({
    projectId,
    firestore: { host, port, rules },
  });

  try {
    let cases = [];
    let hearings = [];
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      const [caseSnap, hearingSnap] = await Promise.all([
        getDocs(collection(db, 'users', workspaceId, 'cases')),
        getDocs(collection(db, 'users', workspaceId, 'hearings')),
      ]);
      cases = caseSnap.docs.map((d) => ({ id: d.id, data: d.data() }));
      hearings = hearingSnap.docs.map((d) => ({ id: d.id, data: d.data() }));
    });
    return { cases, hearings };
  } finally {
    await testEnv.cleanup();
  }
}

export async function fetchWorkspaceDocsViaStagingAdmin({
  projectId,
  workspaceId,
  expectedPrincipal,
  impersonateServiceAccount,
  expectedSourcePrincipal,
  deps = null,
}) {
  let GoogleAuth;
  let Impersonated;

  if (deps) {
    ({ GoogleAuth, Impersonated } = deps);
  } else {
    try {
      ({ GoogleAuth, Impersonated } = await import('google-auth-library'));
    } catch (err) {
      throw new Error(
        `google-auth-library is not installed in this workspace (${err?.message || err}). ` +
        'Run from an isolated Cloud Shell runner with google-auth-library or use --emulator.'
      );
    }
  }

  const fetchFn = deps?.fetchFn || globalThis.fetch;

  const { credential } = await resolveAndVerifyStagingInventoryCredential({
    projectId,
    expectedPrincipal,
    impersonateServiceAccount,
    expectedSourcePrincipal,
    GoogleAuthCtor: GoogleAuth,
    ImpersonatedCtor: Impersonated,
    fetchFn,
    ...(deps?.env ? { env: deps.env } : {}),
  });

  const [cases, hearings] = await Promise.all([
    fetchStagingCollectionViaRest({
      projectId,
      workspaceId,
      collectionName: 'cases',
      getAccessToken: () => credential.getAccessToken(),
      fetchFn,
    }),
    fetchStagingCollectionViaRest({
      projectId,
      workspaceId,
      collectionName: 'hearings',
      getAccessToken: () => credential.getAccessToken(),
      fetchFn,
    }),
  ]);

  return { cases, hearings };
}

async function main() {
  const opts = parseAndValidateInventoryArgs(process.argv.slice(2), process.env);
  const outPath = path.resolve(opts.outPath);

  const { cases, hearings } = opts.emulator
    ? await fetchWorkspaceDocsViaEmulator(opts.projectId, opts.workspaceId, opts.emulatorHost)
    : await fetchWorkspaceDocsViaStagingAdmin({
        projectId: opts.projectId,
        workspaceId: opts.workspaceId,
        expectedPrincipal: opts.expectedPrincipal,
        impersonateServiceAccount: opts.impersonateServiceAccount,
        expectedSourcePrincipal: opts.expectedSourcePrincipal,
      });

  const report = buildInventoryReport({
    projectId: opts.projectId,
    emulator: opts.emulator,
    workspaceId: opts.workspaceId,
    cases,
    hearings,
  });

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, report.ndjson, 'utf8');

  console.log(JSON.stringify(report.summary, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(`Inventory failed: ${err?.message || err}`);
    process.exit(1);
  });
}

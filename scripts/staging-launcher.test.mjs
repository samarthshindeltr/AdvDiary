import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { buildLaunchSpec, parseEnvFile, validateStagingEnv } from './run-staging.mjs';

const VALID_STAGING_ENV = {
  NEXT_PUBLIC_FIREBASE_API_KEY: 'FAKE_STAGING_KEY_DO_NOT_PRINT',
  NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: 'adv-diary-staging.firebaseapp.com',
  NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'adv-diary-staging',
  NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET: 'adv-diary-staging.firebasestorage.app',
  NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: '475082718993',
  NEXT_PUBLIC_FIREBASE_APP_ID: '1:475082718993:web:96860eff4b09659dd456b0',
  NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID: 'G-STAGING-TEST',
};

function writeEnvLines(filePath, obj) {
  const lines = Object.entries(obj).map(([k, v]) => `${k}="${v}"`);
  fs.writeFileSync(filePath, lines.join('\n'), 'utf8');
}

test('1. Valid staging configuration validates and injects NEXT_PUBLIC_STAGING_MODE', () => {
  const injected = validateStagingEnv(VALID_STAGING_ENV);
  assert.equal(injected.NEXT_PUBLIC_STAGING_MODE, 'true');
  assert.equal(injected.NEXT_PUBLIC_FIREBASE_PROJECT_ID, 'adv-diary-staging');
  assert.equal(injected.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN, 'adv-diary-staging.firebaseapp.com');
});

test('2. Missing .env.staging.local fails closed with exit code 1', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'advdiary-s2-'));
  try {
    const missingPath = path.join(dir, 'does-not-exist.env');
    const cli = spawnSync('node', ['scripts/run-staging.mjs', `--staging-env-file=${missingPath}`, '--check-only'], {
      encoding: 'utf8',
    });
    assert.equal(cli.status, 1);
    assert.match(cli.stderr, /Staging env file not found/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('3. Each required variable missing or empty is rejected', () => {
  for (const key of Object.keys(VALID_STAGING_ENV)) {
    const missingCopy = { ...VALID_STAGING_ENV };
    delete missingCopy[key];
    assert.throws(() => validateStagingEnv(missingCopy), new RegExp(key));

    const emptyCopy = { ...VALID_STAGING_ENV, [key]: '   ' };
    assert.throws(() => validateStagingEnv(emptyCopy), new RegExp(key));
  }
});

test('4. Production project ID adv-diary-100ff is rejected', () => {
  assert.throws(
    () =>
      validateStagingEnv({
        ...VALID_STAGING_ENV,
        NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'adv-diary-100ff',
      }),
    /cannot be production "adv-diary-100ff"/
  );
});

test('5. Production or mismatched Auth domain is rejected', () => {
  assert.throws(
    () =>
      validateStagingEnv({
        ...VALID_STAGING_ENV,
        NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: 'adv-diary-100ff.firebaseapp.com',
      }),
    /AUTH_DOMAIN references production/
  );
  assert.throws(
    () =>
      validateStagingEnv({
        ...VALID_STAGING_ENV,
        NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: 'other-project.firebaseapp.com',
      }),
    /does not match project/
  );
});

test('6. Malformed environment file and duplicate keys are rejected', () => {
  assert.throws(() => parseEnvFile('INVALID_LINE_WITHOUT_EQUALS'), /Malformed env entry/);
  assert.throws(() => parseEnvFile('=missing_key'), /Malformed env entry/);
  assert.throws(
    () => parseEnvFile('NEXT_PUBLIC_FIREBASE_PROJECT_ID=a\nNEXT_PUBLIC_FIREBASE_PROJECT_ID=b'),
    /Duplicate env key/
  );
});

test('7. No production fallback from .env.local or pre-set production env', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'advdiary-s7-'));
  try {
    const partialEnv = path.join(dir, '.env.staging.local');
    const partial = { ...VALID_STAGING_ENV };
    delete partial.NEXT_PUBLIC_FIREBASE_API_KEY;
    writeEnvLines(partialEnv, partial);

    // Even if process.env already has production values, missing key in .env.staging.local must fail
    const cli = spawnSync('node', ['scripts/run-staging.mjs', `--staging-env-file=${partialEnv}`, '--check-only'], {
      encoding: 'utf8',
      env: {
        ...process.env,
        NEXT_PUBLIC_FIREBASE_API_KEY: 'PROD_KEY_MUST_NOT_FALLBACK',
        NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'adv-diary-100ff',
      },
    });
    assert.equal(cli.status, 1);
    assert.match(cli.stderr, /missing required variables.*NEXT_PUBLIC_FIREBASE_API_KEY/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('8. Unsupported launcher command and unexpected flags are rejected', () => {
  const badCmd = spawnSync('node', ['scripts/run-staging.mjs', 'deploy', '--check-only'], { encoding: 'utf8' });
  assert.equal(badCmd.status, 1);
  assert.match(badCmd.stderr, /Unsupported mode "deploy"/);

  const badFlag = spawnSync('node', ['scripts/run-staging.mjs', '--unknown-flag', '--check-only'], { encoding: 'utf8' });
  assert.equal(badFlag.status, 1);
  assert.match(badFlag.stderr, /Unexpected argument/);

  const extraArg = spawnSync('node', ['scripts/run-staging.mjs', 'dev', 'extra', '--check-only'], { encoding: 'utf8' });
  assert.equal(extraArg.status, 1);
  assert.match(extraArg.stderr, /Unexpected extra arguments/);
});

test('9. --check-only prints non-secret preflight and exits 0 without launching Next.js', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'advdiary-s9-'));
  try {
    const envFile = path.join(dir, '.env.staging.local');
    writeEnvLines(envFile, VALID_STAGING_ENV);
    const cli = spawnSync('node', ['scripts/run-staging.mjs', `--staging-env-file=${envFile}`, '--check-only'], {
      encoding: 'utf8',
    });
    assert.equal(cli.status, 0);
    assert.match(cli.stdout, /=== STAGING LAUNCHER PREFLIGHT \(NON-SECRET\) ===/);
    assert.match(cli.stdout, /Staging mode\s*:\s*true/);
    assert.match(cli.stdout, /Project ID\s*:\s*adv-diary-staging/);
    assert.match(cli.stdout, /7\/7 PRESENT \(values redacted\)/);
    assert.doesNotMatch(cli.stdout, /FAKE_STAGING_KEY_DO_NOT_PRINT/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('10. Runtime guard in firebase.ts executes before initializeApp and blocks production in staging mode', () => {
  const firebaseSrc = fs.readFileSync(path.resolve('src/lib/firebase.ts'), 'utf8');
  const callIdx = firebaseSrc.search(/assertSafeStagingFirebaseConfig\(\s*firebaseConfig/);
  const initIdx = firebaseSrc.indexOf('initializeApp(firebaseConfig)');
  assert.ok(callIdx !== -1 && initIdx !== -1);
  assert.ok(callIdx < initIdx, 'assertSafeStagingFirebaseConfig must run before initializeApp');
  assert.match(firebaseSrc, /config\.projectId === PRODUCTION_PROJECT_ID/);
});

test('11. Ordinary non-staging initialization remains unaffected when NEXT_PUBLIC_STAGING_MODE is not true', () => {
  const firebaseSrc = fs.readFileSync(path.resolve('src/lib/firebase.ts'), 'utf8');
  assert.match(firebaseSrc, /if \(!isStagingMode\) return;/);
  assert.match(firebaseSrc, /process\.env\.NEXT_PUBLIC_STAGING_MODE === "true"/);
});

test('12. buildLaunchSpec uses npm.cmd with shell:true on Windows and npm with shell:false on non-Windows', () => {
  const injected = validateStagingEnv(VALID_STAGING_ENV);
  const baseEnv = { NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'adv-diary-100ff', PATH: 'mock' };

  const winSpec = buildLaunchSpec('dev', injected, 'win32', baseEnv);
  assert.equal(winSpec.command, 'npm.cmd');
  assert.deepEqual(winSpec.args, ['run', 'dev']);
  assert.equal(winSpec.options.shell, true);
  assert.equal(winSpec.options.env.NEXT_PUBLIC_STAGING_MODE, 'true');
  assert.equal(winSpec.options.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID, 'adv-diary-staging');

  const linuxSpec = buildLaunchSpec('build', injected, 'linux', baseEnv);
  assert.equal(linuxSpec.command, 'npm');
  assert.deepEqual(linuxSpec.args, ['run', 'build']);
  assert.equal(linuxSpec.options.shell, false);
  assert.equal(linuxSpec.options.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID, 'adv-diary-staging');

  assert.throws(() => buildLaunchSpec('deploy', injected, 'win32', baseEnv), /Unsupported mode/);
});

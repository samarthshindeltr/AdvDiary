#!/usr/bin/env node
/**
 * ADV-Diary — Isolated Staging Launcher
 *
 * Loads `.env.staging.local`, verifies all 7 NEXT_PUBLIC_FIREBASE_* variables are
 * present and strictly isolated from production (`adv-diary-100ff`), and injects them
 * into the spawned Next.js process so `.env.local` cannot override staging values.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const PRODUCTION_PROJECT_ID = 'adv-diary-100ff';
const ALLOWED_MODES = new Set(['dev', 'build', 'start']);

export function buildLaunchSpec(mode, injectedEnv, platform = process.platform, baseEnv = process.env) {
  if (!ALLOWED_MODES.has(mode)) {
    throw new Error(`Unsupported mode "${mode}". Use dev, build, or start.`);
  }
  const isWin = platform === 'win32';
  return {
    command: isWin ? 'npm.cmd' : 'npm',
    args: ['run', mode],
    options: {
      stdio: 'inherit',
      shell: isWin,
      env: {
        ...baseEnv,
        ...injectedEnv,
      },
    },
  };
}
const REQUIRED_FIREBASE_KEYS = [
  'NEXT_PUBLIC_FIREBASE_API_KEY',
  'NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN',
  'NEXT_PUBLIC_FIREBASE_PROJECT_ID',
  'NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET',
  'NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID',
  'NEXT_PUBLIC_FIREBASE_APP_ID',
  'NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID',
];

export function parseEnvFile(content) {
  const result = {};
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) {
      throw new Error(`Malformed env entry at line ${i + 1}: expected KEY=VALUE.`);
    }
    const key = line.slice(0, eqIdx).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      throw new Error(`Malformed env key "${key}" at line ${i + 1}.`);
    }
    if (Object.prototype.hasOwnProperty.call(result, key)) {
      throw new Error(`Duplicate env key "${key}" at line ${i + 1}.`);
    }
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1);
    }
    result[key] = val;
  }
  return result;
}

export function validateStagingEnv(parsedEnv) {
  const missing = [];
  for (const key of REQUIRED_FIREBASE_KEYS) {
    if (!parsedEnv[key] || !String(parsedEnv[key]).trim()) {
      missing.push(key);
    }
  }
  if (missing.length > 0) {
    throw new Error(
      `Staging blocked: missing required variables in .env.staging.local: ${missing.join(', ')}`
    );
  }

  const projectId = parsedEnv.NEXT_PUBLIC_FIREBASE_PROJECT_ID.trim();
  const authDomain = parsedEnv.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN.trim();
  const storageBucket = parsedEnv.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET.trim();

  if (projectId === PRODUCTION_PROJECT_ID) {
    throw new Error(
      `Staging blocked: NEXT_PUBLIC_FIREBASE_PROJECT_ID cannot be production "${PRODUCTION_PROJECT_ID}".`
    );
  }
  if (authDomain.includes(PRODUCTION_PROJECT_ID)) {
    throw new Error(
      `Staging blocked: NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN references production "${PRODUCTION_PROJECT_ID}".`
    );
  }
  if (storageBucket.includes(PRODUCTION_PROJECT_ID)) {
    throw new Error(
      `Staging blocked: NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET references production "${PRODUCTION_PROJECT_ID}".`
    );
  }
  if (
    authDomain !== `${projectId}.firebaseapp.com` &&
    authDomain !== `${projectId}.web.app`
  ) {
    throw new Error(
      `Staging blocked: NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN "${authDomain}" does not match project "${projectId}".`
    );
  }
  if (
    !storageBucket.startsWith(`${projectId}.`)
  ) {
    throw new Error(
      `Staging blocked: NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET "${storageBucket}" does not match project "${projectId}".`
    );
  }

  const injected = {
    NEXT_PUBLIC_STAGING_MODE: 'true',
  };
  for (const key of REQUIRED_FIREBASE_KEYS) {
    injected[key] = String(parsedEnv[key]).trim();
  }
  return injected;
}

function main() {
  const args = process.argv.slice(2);
  let envFile = path.resolve('.env.staging.local');
  let checkOnly = false;
  const cmdArgs = [];

  for (const arg of args) {
    if (arg.startsWith('--staging-env-file=')) {
      const rawPath = arg.slice('--staging-env-file='.length).trim();
      if (!rawPath) {
        console.error('ERROR: --staging-env-file requires a non-empty path.');
        process.exit(1);
      }
      envFile = path.resolve(rawPath);
    } else if (arg === '--check-only') {
      checkOnly = true;
    } else if (arg.startsWith('-')) {
      console.error(`ERROR: Unexpected argument "${arg}".`);
      process.exit(1);
    } else {
      cmdArgs.push(arg);
    }
  }

  if (cmdArgs.length > 1) {
    console.error(`ERROR: Unexpected extra arguments: ${cmdArgs.slice(1).join(' ')}`);
    process.exit(1);
  }

  const mode = cmdArgs[0] || 'dev';
  if (!['dev', 'build', 'start'].includes(mode)) {
    console.error(`ERROR: Unsupported mode "${mode}". Use dev, build, or start.`);
    process.exit(1);
  }

  if (!fs.existsSync(envFile)) {
    console.error(`ERROR: Staging env file not found: ${envFile}`);
    process.exit(1);
  }

  let injected;
  try {
    const parsed = parseEnvFile(fs.readFileSync(envFile, 'utf8'));
    injected = validateStagingEnv(parsed);
  } catch (err) {
    console.error(`ERROR: ${err?.message || err}`);
    process.exit(1);
  }

  console.log('=== STAGING LAUNCHER PREFLIGHT (NON-SECRET) ===');
  console.log(`Env file            : ${envFile}`);
  console.log(`Staging mode        : ${injected.NEXT_PUBLIC_STAGING_MODE}`);
  console.log(`Project ID          : ${injected.NEXT_PUBLIC_FIREBASE_PROJECT_ID}`);
  console.log(`Auth domain         : ${injected.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN}`);
  console.log(`Required keys       : ${REQUIRED_FIREBASE_KEYS.length}/${REQUIRED_FIREBASE_KEYS.length} PRESENT (values redacted)`);

  if (checkOnly) {
    return;
  }

  const spec = buildLaunchSpec(mode, injected);
  const child = spawn(spec.command, spec.args, spec.options);

  child.on('exit', (code) => {
    process.exit(code ?? 1);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main();
}

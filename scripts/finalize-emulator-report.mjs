#!/usr/bin/env node
/**
 * Always-run GitHub Actions Finalizer for Firestore Emulator Reports.
 *
 * Reads raw-emulator-results.json (if produced by scripts/emulator-rules.test.mjs),
 * builds sanitized emulator-results.json and emulator-report.md, and appends the
 * Markdown report to $GITHUB_STEP_SUMMARY. Never masks a failed Emulator step.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  buildEmulatorReport,
  renderEmulatorMarkdownReport,
  sanitizeErrorText,
} from './emulator-report-lib.mjs';

function main() {
  const reportDir = path.resolve(process.env.EMULATOR_REPORT_DIR || 'artifacts/firestore-emulator-report');
  const rawPath = path.resolve(
    process.env.EMULATOR_RAW_RESULTS_PATH || path.join(reportDir, 'raw-emulator-results.json')
  );
  const jsonOutPath = path.join(reportDir, 'emulator-results.json');
  const mdOutPath = path.join(reportDir, 'emulator-report.md');

  fs.mkdirSync(reportDir, { recursive: true });

  let rawResults = null;
  let parseError = null;
  if (fs.existsSync(rawPath)) {
    const rawText = fs.readFileSync(rawPath, 'utf8').trim();
    if (rawText.length > 0) {
      try {
        rawResults = JSON.parse(rawText);
      } catch (err) {
        parseError = sanitizeErrorText(`Malformed raw-emulator-results.json: ${err?.message || err}`);
      }
    } else {
      parseError = 'raw-emulator-results.json exists but is empty.';
    }
  }

  if (parseError) {
    rawResults = {
      tests: [],
      errors: [parseError],
    };
  }

  const report = buildEmulatorReport({
    rawResults,
    stepOutcome: process.env.EMULATOR_STEP_OUTCOME || 'unknown',
    workflowMeta: {
      name: process.env.GITHUB_WORKFLOW || 'Firestore Emulator Security & Reliability CI',
      runId: process.env.GITHUB_RUN_ID || null,
      runNumber: process.env.GITHUB_RUN_NUMBER || null,
      commit: process.env.GITHUB_SHA || null,
      branch: process.env.GITHUB_REF_NAME || null,
    },
    environmentMeta: {
      nodeVersion: process.env.NODE_VERSION_INFO || process.version,
      javaVersion: process.env.JAVA_VERSION_INFO || null,
      firebaseProjectId: process.env.FIREBASE_PROJECT_ID || 'adv-diary-rules-test',
    },
  });

  const md = renderEmulatorMarkdownReport(report);
  fs.writeFileSync(jsonOutPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  fs.writeFileSync(mdOutPath, md, 'utf8');

  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`, 'utf8');
  }

  console.log(`Generated Emulator JSON report: ${jsonOutPath}`);
  console.log(`Generated Emulator Markdown report: ${mdOutPath}`);
}

main();

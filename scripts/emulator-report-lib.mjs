/**
 * Shared Structured Test Collector, Sanitizer, and Report Renderer (JSON + Markdown)
 * for the Firestore Emulator CI harness.
 *
 * Pure Node ESM with zero external dependencies.
 */

export const REPORT_VERSION = 1;
export const ALLOWED_STATUSES = ['passed', 'failed', 'skipped', 'not_executed'];

/**
 * Redact tokens, Firebase API keys, private keys, credential file paths, and PII-like fields
 * from error messages before persisting JSON or Markdown reports.
 */
export function sanitizeErrorText(raw) {
  if (raw === null || raw === undefined) return null;
  let text = typeof raw === 'string' ? raw : raw instanceof Error ? `${raw.name}: ${raw.message}` : String(raw);
  text = text
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]')
    .replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED_API_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED_TOKEN]')
    .replace(/(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{16,}/g, '[REDACTED_GITHUB_TOKEN]')
    .replace(/(password|secret|token|client_secret|private_key)\s*[:=]\s*(['"]?)[^\s'",;]+(\2)/gi, '$1=[REDACTED]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[REDACTED_EMAIL]');
  if (text.length > 1000) {
    text = `${text.slice(0, 980)}... [truncated]`;
  }
  return text;
}

export function createStructuredCollector(registeredNames = []) {
  const recordsByName = new Map();
  for (const name of registeredNames) {
    recordsByName.set(name, {
      name,
      category: 'security',
      status: 'not_executed',
      startedAt: null,
      durationMs: 0,
      error: null,
    });
  }
  const order = [...registeredNames];
  const appMatchBatchResults = [];
  const stressBatchResults = [];
  const warnings = [];
  const errors = [];

  return {
    register(name, category = 'security') {
      if (recordsByName.has(name)) {
        throw new Error(`Duplicate test registration: "${name}".`);
      }
      order.push(name);
      recordsByName.set(name, {
        name,
        category,
        status: 'not_executed',
        startedAt: null,
        durationMs: 0,
        error: null,
      });
    },
    recordResult(entry) {
      if (!ALLOWED_STATUSES.includes(entry.status)) {
        throw new Error(`Invalid test status "${entry.status}" for "${entry.name}".`);
      }
      const existing = recordsByName.get(entry.name);
      if (existing && existing.status !== 'not_executed') {
        throw new Error(`Duplicate test result recorded for "${entry.name}" (existing status: ${existing.status}).`);
      }
      if (!existing) {
        order.push(entry.name);
      }
      recordsByName.set(entry.name, {
        name: entry.name,
        category: entry.category || 'security',
        status: entry.status,
        startedAt: entry.startedAt ?? new Date().toISOString(),
        durationMs: Number.isFinite(entry.durationMs) ? Math.max(0, Math.round(entry.durationMs)) : 0,
        error: sanitizeErrorText(entry.error),
      });
    },
    recordAppMatchBatch(obs) {
      appMatchBatchResults.push({
        batchSize: obs.batchSize,
        actor: obs.actor,
        operation: obs.operation,
        outcome: obs.outcome,
        passed: Boolean(obs.passed),
        error: sanitizeErrorText(obs.error),
      });
    },
    recordStressBatch(obs) {
      stressBatchResults.push({
        batchSize: obs.batchSize,
        actor: obs.actor,
        operation: obs.operation,
        observationType: obs.observationType || 'probe',
        outcome: obs.outcome,
        accessCallLimitHit: Boolean(obs.accessCallLimitHit),
        error: sanitizeErrorText(obs.error),
      });
    },
    addWarning(msg) {
      const cleaned = sanitizeErrorText(msg);
      if (cleaned) warnings.push(cleaned);
    },
    addError(msg) {
      const cleaned = sanitizeErrorText(msg);
      if (cleaned) errors.push(cleaned);
    },
    snapshot(meta = {}) {
      const tests = order.map((name) => recordsByName.get(name));
      return {
        startedAt: meta.startedAt ?? new Date().toISOString(),
        completedAt: meta.completedAt ?? new Date().toISOString(),
        durationMs: Number.isFinite(meta.durationMs) ? Math.max(0, Math.round(meta.durationMs)) : 0,
        exitCode: typeof meta.exitCode === 'number' ? meta.exitCode : 1,
        runnerCompleted: Boolean(meta.runnerCompleted),
        tests,
        batchResults: {
          appMatch: appMatchBatchResults,
          stress: stressBatchResults,
        },
        warnings,
        errors,
      };
    },
  };
}

export function computeSummaryCounts(tests) {
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  let notExecuted = 0;
  for (const t of tests) {
    if (t.status === 'passed') passed += 1;
    else if (t.status === 'failed') failed += 1;
    else if (t.status === 'skipped') skipped += 1;
    else if (t.status === 'not_executed') notExecuted += 1;
  }
  const registered = tests.length;
  return {
    registered,
    passed,
    failed,
    skipped,
    notExecuted,
    countsAvailable: true,
    reconciled: registered === passed + failed + skipped + notExecuted,
  };
}

export function buildEmulatorReport({ rawResults, workflowMeta = {}, environmentMeta = {}, stepOutcome = 'unknown' }) {
  const workflow = {
    name: workflowMeta.name || 'Firestore Emulator Security & Reliability CI',
    runId: workflowMeta.runId ?? null,
    runNumber: workflowMeta.runNumber ?? null,
    commit: workflowMeta.commit ?? null,
    branch: workflowMeta.branch ?? null,
  };

  const environment = {
    nodeVersion: environmentMeta.nodeVersion ?? null,
    javaVersion: environmentMeta.javaVersion ?? null,
    firebaseProjectId: environmentMeta.firebaseProjectId || 'adv-diary-rules-test',
  };

  if (!rawResults || !Array.isArray(rawResults.tests) || rawResults.tests.length === 0) {
    const reason =
      rawResults?.errors?.[0] ||
      (stepOutcome === 'skipped'
        ? 'Emulator step was skipped because an earlier workflow step failed; Emulator tests never ran.'
        : stepOutcome === 'failure'
          ? 'Emulator step failed before the test runner produced structured results (possible Emulator startup failure, rules compilation error, or module import failure).'
          : 'Structured raw test results file was missing or empty; test outcomes cannot be determined.');

    const errors = [
      ...(Array.isArray(rawResults?.errors) ? rawResults.errors.map(sanitizeErrorText) : []),
      sanitizeErrorText(reason),
    ].filter(Boolean);

    return {
      reportVersion: REPORT_VERSION,
      workflow,
      environment,
      execution: {
        status:
          stepOutcome === 'skipped'
            ? 'not_run'
            : stepOutcome === 'failure'
              ? 'startup_or_runner_failed'
              : 'incomplete',
        stepOutcome,
        exitCode: typeof rawResults?.exitCode === 'number' ? rawResults.exitCode : stepOutcome === 'success' ? 0 : 1,
        startedAt: rawResults?.startedAt ?? null,
        completedAt: rawResults?.completedAt ?? new Date().toISOString(),
        durationMs: rawResults?.durationMs ?? null,
      },
      summary: {
        registered: null,
        passed: null,
        failed: null,
        skipped: null,
        notExecuted: null,
        countsAvailable: false,
        unavailableReason: sanitizeErrorText(reason),
      },
      tests: [],
      batchResults: {
        appMatch: [],
        stress: [],
      },
      warnings: Array.isArray(rawResults?.warnings) ? rawResults.warnings.map(sanitizeErrorText) : [],
      errors: [...new Set(errors)],
    };
  }

  const sanitizedTests = rawResults.tests.map((t) => ({
    name: String(t.name),
    category: t.category || 'security',
    status: ALLOWED_STATUSES.includes(t.status) ? t.status : 'not_executed',
    startedAt: t.startedAt ?? null,
    durationMs: Number.isFinite(t.durationMs) ? Math.max(0, Math.round(t.durationMs)) : 0,
    error: sanitizeErrorText(t.error),
  }));

  const summary = computeSummaryCounts(sanitizedTests);
  const exitCode =
    typeof rawResults.exitCode === 'number'
      ? rawResults.exitCode
      : summary.failed > 0 || stepOutcome === 'failure'
        ? 1
        : 0;

  const status =
    summary.failed > 0 || exitCode !== 0 || stepOutcome === 'failure'
      ? 'failed'
      : summary.notExecuted > 0
        ? 'incomplete'
        : 'completed';

  return {
    reportVersion: REPORT_VERSION,
    workflow,
    environment,
    execution: {
      status,
      stepOutcome,
      exitCode,
      startedAt: rawResults.startedAt ?? null,
      completedAt: rawResults.completedAt ?? null,
      durationMs: rawResults.durationMs ?? null,
    },
    summary,
    tests: sanitizedTests,
    batchResults: {
      appMatch: Array.isArray(rawResults.batchResults?.appMatch) ? rawResults.batchResults.appMatch : [],
      stress: Array.isArray(rawResults.batchResults?.stress) ? rawResults.batchResults.stress : [],
    },
    warnings: Array.isArray(rawResults.warnings) ? rawResults.warnings.map(sanitizeErrorText) : [],
    errors: Array.isArray(rawResults.errors) ? rawResults.errors.map(sanitizeErrorText) : [],
  };
}

function mdEscape(val) {
  if (val === null || val === undefined) return '—';
  return String(val).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

export function renderEmulatorMarkdownReport(report) {
  const lines = [];
  const s = report.summary;
  const ex = report.execution;
  const wf = report.workflow;
  const env = report.environment;

  lines.push('# Firestore Emulator Security & Reliability CI Report');
  lines.push('');
  lines.push('## 1. Execution Overview');
  lines.push(`- **Workflow:** ${wf.name}`);
  lines.push(`- **Run ID / Number:** ${wf.runId ?? 'local'} / ${wf.runNumber ?? '—'}`);
  lines.push(`- **Commit SHA:** ${wf.commit ?? '—'}`);
  lines.push(`- **Branch:** ${wf.branch ?? '—'}`);
  lines.push(`- **Started At:** ${ex.startedAt ?? 'Unavailable'}`);
  lines.push(`- **Completed At:** ${ex.completedAt ?? 'Unavailable'}`);
  lines.push(`- **Duration:** ${ex.durationMs !== null ? `${ex.durationMs} ms` : 'Unavailable'}`);
  lines.push(`- **Node.js Version:** ${env.nodeVersion ?? 'Unavailable'}`);
  lines.push(`- **Java Version:** ${env.javaVersion ?? 'Unavailable'}`);
  lines.push(`- **Emulator Project ID:** \`${env.firebaseProjectId}\``);
  lines.push('');

  lines.push('## 2. Overall Result');
  lines.push(`- **Final Execution Status:** \`${ex.status}\` (step outcome: \`${ex.stepOutcome}\`)`);
  lines.push(`- **Exit Code:** \`${ex.exitCode ?? 'Unavailable'}\``);
  if (s.countsAvailable) {
    lines.push(`- **Registered Tests:** ${s.registered}`);
    lines.push(`- **Passed:** ${s.passed}`);
    lines.push(`- **Failed:** ${s.failed}`);
    lines.push(`- **Skipped:** ${s.skipped}`);
    lines.push(`- **Not Executed:** ${s.notExecuted}`);
  } else {
    lines.push(`- **Registered / Passed / Failed / Skipped / Not Executed:** **Unavailable** — ${s.unavailableReason}`);
  }
  lines.push('');

  lines.push('## 3. Detailed Security Test Results');
  if (report.tests.length === 0) {
    lines.push('_No individual test records were produced (runner did not execute tests)._');
  } else {
    lines.push('| Test name | Category | Result | Duration | Error |');
    lines.push('|---|---|---|---|---|');
    for (const t of report.tests) {
      lines.push(
        `| ${mdEscape(t.name)} | ${mdEscape(t.category)} | ${mdEscape(t.status)} | ${t.durationMs} ms | ${mdEscape(t.error)} |`
      );
    }
  }
  lines.push('');

  lines.push('## 4. Batch-Budget Results');
  lines.push('### APP-MATCH Batches (Production Pattern)');
  if (report.batchResults.appMatch.length === 0) {
    lines.push('_No APP-MATCH batch observations recorded._');
  } else {
    lines.push('| Batch size | Actor | Operation | Outcome | Passed | Error |');
    lines.push('|---|---|---|---|---|---|');
    for (const b of report.batchResults.appMatch) {
      lines.push(
        `| ${b.batchSize} | ${mdEscape(b.actor)} | ${mdEscape(b.operation)} | ${mdEscape(b.outcome)} | ${b.passed ? 'yes' : 'no'} | ${mdEscape(b.error)} |`
      );
    }
  }
  lines.push('');

  lines.push('### STRESS Batches & Probes (Non-Production Ceiling Observation)');
  if (report.batchResults.stress.length === 0) {
    lines.push('_No STRESS batch observations recorded._');
  } else {
    lines.push('| Batch size | Actor | Operation | Type | Outcome | Call Limit Hit | Error |');
    lines.push('|---|---|---|---|---|---|---|');
    for (const b of report.batchResults.stress) {
      lines.push(
        `| ${b.batchSize} | ${mdEscape(b.actor)} | ${mdEscape(b.operation)} | ${mdEscape(b.observationType)} | ${mdEscape(b.outcome)} | ${b.accessCallLimitHit ? 'yes' : 'no'} | ${mdEscape(b.error)} |`
      );
    }
  }
  lines.push('');

  const failedTests = report.tests.filter((t) => t.status === 'failed');
  lines.push('## 5. Failed Tests');
  if (failedTests.length === 0 && report.errors.length === 0) {
    lines.push('_None._');
  } else {
    for (const f of failedTests) {
      lines.push(`- **${f.name}:** ${f.error || 'Failed without error message'}`);
    }
    for (const e of report.errors) {
      lines.push(`- **Runner / Startup Error:** ${e}`);
    }
  }
  lines.push('');

  const skippedTests = report.tests.filter((t) => t.status === 'skipped');
  const notExecutedTests = report.tests.filter((t) => t.status === 'not_executed');
  lines.push('## 6. Skipped and Unexecuted Tests');
  lines.push(`- **Explicitly Skipped (${skippedTests.length}):** ${skippedTests.length > 0 ? skippedTests.map((t) => t.name).join(', ') : 'None'}`);
  lines.push(`- **Not Executed (${notExecutedTests.length}):** ${notExecutedTests.length > 0 ? notExecutedTests.map((t) => t.name).join(', ') : 'None'}`);
  if (!s.countsAvailable) {
    lines.push(`- **Execution Interrupted / Not Started:** ${s.unavailableReason}`);
  }
  lines.push('');

  lines.push('## 7. Warnings and Limitations');
  if (report.warnings.length === 0) {
    lines.push('- Isolated Emulator execution uses synthetic test fixtures (`adv-diary-rules-test`) and never accesses production Firebase (`adv-diary-100ff`).');
  } else {
    for (const w of report.warnings) {
      lines.push(`- ${w}`);
    }
  }
  lines.push('');

  lines.push('## 8. Final Conclusion');
  if (!s.countsAvailable) {
    lines.push('Emulator tests did **not** complete; security rules remain unverified for this run.');
  } else if (s.failed > 0 || ex.exitCode !== 0) {
    lines.push(`Emulator suite **FAILED** (${s.passed} passed, ${s.failed} failed, ${s.skipped} skipped, ${s.notExecuted} not executed).`);
  } else if (s.notExecuted > 0) {
    lines.push(`Emulator suite is **INCOMPLETE** (${s.notExecuted} registered tests were not executed).`);
  } else {
    lines.push(`All ${s.passed} executed Emulator assertions passed against \`${env.firebaseProjectId}\` (${s.skipped} skipped, ${s.notExecuted} not executed). Probe observations in Section 4 are informational only and do not imply production approval.`);
  }
  lines.push('');

  return lines.join('\n');
}

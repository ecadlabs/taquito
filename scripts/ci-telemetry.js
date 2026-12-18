#!/usr/bin/env node

const { spawnSync } = require('node:child_process');
const { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } = require('node:fs');
const path = require('node:path');

function formatSummaryMarkdown(records) {
  if (records.length === 0) {
    return '## CI Stage Telemetry\n\nNo stage timing records collected.\n';
  }

  const sorted = [...records].sort((a, b) => b.elapsed_seconds - a.elapsed_seconds);
  const totalSeconds = sorted.reduce((sum, r) => sum + r.elapsed_seconds, 0);
  const lines = [
    '## CI Stage Telemetry',
    '',
    '| Job | Stage | Status | Elapsed (s) |',
    '|---|---|---|---:|',
  ];
  for (const r of sorted) {
    lines.push(`| ${r.job} | ${r.stage} | ${r.status} | ${r.elapsed_seconds.toFixed(1)} |`);
  }
  lines.push(
    '',
    `Total recorded stage time: **${totalSeconds.toFixed(1)}s** across ${sorted.length} stage(s).`,
    ''
  );
  return `${lines.join('\n')}\n`;
}

function runStage(args) {
  const sepIndex = args.indexOf('--');
  if (sepIndex === -1 || sepIndex === args.length - 1) {
    throw new Error(
      'Usage: ci-telemetry.js run --file <path> --job <job> --stage <stage> -- <cmd...>'
    );
  }
  const flagArgs = args.slice(0, sepIndex);
  const cmdArgs = args.slice(sepIndex + 1);
  const getFlag = (name) => {
    const idx = flagArgs.indexOf(name);
    return idx !== -1 ? flagArgs[idx + 1] : undefined;
  };
  const outFile = getFlag('--file');
  const job = getFlag('--job') || process.env.GITHUB_JOB || 'ci';
  const stage = getFlag('--stage') || cmdArgs.join(' ');
  if (!outFile) throw new Error('Missing --file');

  const startedAt = new Date();
  const t0 = process.hrtime.bigint();
  const result = spawnSync(cmdArgs[0], cmdArgs.slice(1), { stdio: 'inherit' });
  const elapsedSeconds = Number(process.hrtime.bigint() - t0) / 1e9;
  const completedAt = new Date();
  if (result.error) console.error(result.error.message);
  const exitCode = result.status ?? 1;

  mkdirSync(path.dirname(outFile), { recursive: true });
  const record = {
    job,
    stage,
    status: exitCode === 0 ? 'pass' : 'fail',
    exit_code: exitCode,
    elapsed_seconds: Number(elapsedSeconds.toFixed(2)),
    started_at: startedAt.toISOString(),
    completed_at: completedAt.toISOString(),
  };
  appendFileSync(outFile, `${JSON.stringify(record)}\n`);
  process.exit(exitCode);
}

function summarize(args) {
  const dirIndex = args.indexOf('--dir');
  const dir = dirIndex !== -1 ? args[dirIndex + 1] : 'ci-telemetry';
  const records = [];
  if (existsSync(dir)) {
    for (const entry of readdirSync(dir)) {
      if (!entry.endsWith('.jsonl')) continue;
      const content = readFileSync(path.join(dir, entry), 'utf8');
      for (const line of content.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        records.push(JSON.parse(trimmed));
      }
    }
  }
  const markdown = formatSummaryMarkdown(records);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
  }
  process.stdout.write(markdown);
}

function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (command === 'run') {
    runStage(rest);
    return;
  }
  if (command === 'summary') {
    summarize(rest);
    return;
  }
  throw new Error('Usage: ci-telemetry.js <run|summary> ...');
}

if (require.main === module) {
  main();
}

module.exports = { formatSummaryMarkdown };

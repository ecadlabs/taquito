#!/usr/bin/env node
// Splits integration test files into shards by recorded run time, so every shard takes about as
// long as the others. Vitest's own --shard splits by file count, which left one Shadownet shard
// at 30 minutes and another at 15.
//
// Refresh the timings from a CI run's itest-files-* artifacts (file-durations.json), or from the
// shard job logs of a run that predates them:
//   node scripts/shard-plan.js update <file-durations.json or job log>... \
//     > integration-tests/shard-timings.json

const { readFileSync } = require('node:fs');
const path = require('node:path');

const DEFAULT_DURATION_MS = 30_000;

function median(values) {
  if (values.length === 0) return DEFAULT_DURATION_MS;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

/**
 * Assigns each file to one of `count` shards. Files are placed longest first, each on the shard
 * with the least time so far. Files without a recorded time count as the median of the recorded
 * times above 0 ms, so files whose tests are all skipped do not lower it.
 * The result depends only on the set of files and the timings, not on the input order.
 *
 * @param {string[]} files test file paths, relative to the integration-tests root
 * @param {Record<string, number>} timings duration in ms by file path
 * @param {number} count number of shards
 * @returns {string[][]} files of each shard, index 0 = shard 1
 */
function planShards(files, timings, count) {
  const fallback = median(Object.values(timings).filter((ms) => ms > 0));
  const weighted = [...new Set(files)]
    .map((file) => ({ file, ms: timings[file] ?? fallback }))
    .sort((a, b) => b.ms - a.ms || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  const shards = Array.from({ length: count }, () => ({ ms: 0, files: [] }));
  for (const { file, ms } of weighted) {
    let target = shards[0];
    for (const shard of shards) if (shard.ms < target.ms) target = shard;
    target.ms += ms;
    target.files.push(file);
  }
  return shards.map((shard) => shard.files);
}

/**
 * Builds the file-duration report that integration-tests/file-duration-reporter.ts writes.
 * `diagnostic().duration` is the module's run time including beforeAll/afterAll hooks, the
 * same number the default reporter prints after each file. It does not include import time.
 *
 * @param {ReadonlyArray<{ moduleId: string, state(): string, diagnostic(): { duration: number } }>} testModules
 */
function fileDurationReport(testModules) {
  return {
    files: testModules.map((testModule) => ({
      file: testModule.moduleId,
      state: testModule.state(),
      durationMs: Math.round(testModule.diagnostic().duration || 0),
    })),
  };
}

// A file line of Vitest's default reporter in a CI job log, for example
// "<timestamp>  ✓  integration-tests  __tests__/a.spec.ts (14 tests) 233215ms".
// A skipped file (↓) has no duration. GitHub serves job logs with the reporter's colour codes,
// which ANSI_COLOUR removes before matching.
const LOG_FILE_LINE = /\s([✓↓×❯])\s+(?:\S+\s+)?(\S+\.spec\.ts) \([^)]*\)(?: (\d+)ms)?\s*$/;
const ANSI_COLOUR = /\x1b\[[0-9;]*m/g;

/** Returns `{ file, ms }` for every file with a known duration, or `ms: 0` if it was skipped. */
function readDurations(reportPath) {
  const text = readFileSync(reportPath, 'utf8');
  let report;
  try {
    report = JSON.parse(text);
  } catch {
    const matches = text
      .split('\n')
      .map((line) => LOG_FILE_LINE.exec(line.replace(ANSI_COLOUR, '')))
      .filter(Boolean);
    if (matches.length === 0) {
      throw new Error(`${reportPath} has no Vitest file lines, so it gives no timings`);
    }
    return matches.flatMap(([, symbol, file, ms]) => {
      if (ms !== undefined) return [{ file, ms: Number(ms) }];
      return symbol === '↓' ? [{ file, ms: 0 }] : [];
    });
  }
  if (Array.isArray(report.files)) {
    return report.files
      .filter(({ durationMs, state }) => durationMs > 0 || state === 'skipped')
      .map(({ file, durationMs }) => ({ file, ms: durationMs }));
  }
  if (Array.isArray(report.testResults)) {
    throw new Error(
      `${reportPath} is a Vitest JSON report. It times each file from its first test to its ` +
        'last, so its times leave out beforeAll and afterAll hooks. Use file-durations.json or ' +
        'the job log.'
    );
  }
  throw new Error(`${reportPath} is neither a file-duration report nor a Vitest job log`);
}

/**
 * Returns a report's test file path relative to `root`. Reports from CI hold the runner's
 * absolute paths, so a path outside `root` is cut after the last `/<root name>/` in it.
 * Job logs already print paths relative to `root`.
 */
function relativeFile(name, root) {
  if (!path.isAbsolute(name)) return name.split(path.sep).join('/');
  const file = path.relative(root, name).split(path.sep).join('/');
  if (!file.startsWith('../')) return file;
  const marker = `/${path.basename(root)}/`;
  const posixName = name.split(path.sep).join('/');
  const at = posixName.lastIndexOf(marker);
  return at === -1 ? file : posixName.slice(at + marker.length);
}

/**
 * Reads per-file durations, hooks included, from file-duration reports or CI job logs (one per
 * shard) into a sorted timings map. Skipped files get 0 ms. Other files without a positive
 * duration (for example a file that failed to load) are left out and count as the median when
 * planning.
 */
function timingsFromReports(reportPaths, root) {
  const timings = {};
  for (const reportPath of reportPaths) {
    for (const { file, ms } of readDurations(reportPath)) timings[relativeFile(file, root)] = ms;
  }
  return Object.fromEntries(Object.entries(timings).sort(([a], [b]) => (a < b ? -1 : 1)));
}

module.exports = { fileDurationReport, planShards, timingsFromReports };

if (require.main === module) {
  const [command, ...reports] = process.argv.slice(2);
  if (command !== 'update' || reports.length === 0) {
    console.error('usage: node scripts/shard-plan.js update <file-durations.json or job log>...');
    process.exit(2);
  }
  const root = path.join(__dirname, '..', 'integration-tests');
  process.stdout.write(`${JSON.stringify(timingsFromReports(reports, root), null, 2)}\n`);
}

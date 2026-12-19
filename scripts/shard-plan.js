#!/usr/bin/env node
// Splits integration test files into shards by recorded run time, so every shard takes about as
// long as the others. Vitest's own --shard splits by file count, which left one Shadownet shard
// at 30 minutes and another at 15.
//
// Refresh the timings from a CI run's itest-files-* artifacts (Vitest JSON reports):
//   node scripts/shard-plan.js update <results.json>... > integration-tests/shard-timings.json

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

const SKIPPED_STATUSES = new Set(['skipped', 'pending', 'todo', 'disabled']);

/** True when a file reported tests and every one of them was skipped, so it ran in 0 ms. */
function allSkipped(result) {
  const tests = result.assertionResults ?? [];
  return tests.length > 0 && tests.every((test) => SKIPPED_STATUSES.has(test.status));
}

/**
 * Returns a report's test file path relative to `root`. Reports from CI hold the runner's
 * absolute paths, so a path outside `root` is cut after the last `/<root name>/` in it.
 */
function relativeFile(name, root) {
  const file = path.relative(root, name).split(path.sep).join('/');
  if (!file.startsWith('../')) return file;
  const marker = `/${path.basename(root)}/`;
  const posixName = name.split(path.sep).join('/');
  const at = posixName.lastIndexOf(marker);
  return at === -1 ? file : posixName.slice(at + marker.length);
}

/**
 * Reads per-file durations from Vitest JSON reports (one per shard) into a sorted timings map.
 * Files whose tests are all skipped get 0 ms. Other files without a positive duration (for
 * example a file that failed to load) are left out and count as the median when planning.
 */
function timingsFromReports(reportPaths, root) {
  const timings = {};
  for (const reportPath of reportPaths) {
    const report = JSON.parse(readFileSync(reportPath, 'utf8'));
    for (const result of report.testResults ?? []) {
      if (!result.name) continue;
      const file = relativeFile(result.name, root);
      if (result.endTime > result.startTime) {
        timings[file] = Math.round(result.endTime - result.startTime);
      } else if (allSkipped(result)) {
        timings[file] = 0;
      }
    }
  }
  return Object.fromEntries(Object.entries(timings).sort(([a], [b]) => (a < b ? -1 : 1)));
}

module.exports = { planShards, timingsFromReports };

if (require.main === module) {
  const [command, ...reports] = process.argv.slice(2);
  if (command !== 'update' || reports.length === 0) {
    console.error('usage: node scripts/shard-plan.js update <vitest json report>...');
    process.exit(2);
  }
  const root = path.join(__dirname, '..', 'integration-tests');
  process.stdout.write(`${JSON.stringify(timingsFromReports(reports, root), null, 2)}\n`);
}

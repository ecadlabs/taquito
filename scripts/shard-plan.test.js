const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fileDurationReport, planShards, timingsFromReports } = require('./shard-plan');
const timings = require('../integration-tests/shard-timings.json');

function tempFile(t, name, contents) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'shard-plan-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, name);
  writeFileSync(file, contents);
  return { dir, file };
}

test('shard-plan: reports module durations with hooks, written under another checkout path', (t) => {
  const ci = '/home/runner/work/taquito/taquito/integration-tests/__tests__';
  const testModule = (name, duration, state) => ({
    moduleId: `${ci}/${name}`,
    state: () => state,
    diagnostic: () => ({ duration }),
  });
  const report = fileDurationReport([
    testModule('ran.spec.ts', 47_812.4, 'passed'),
    testModule('skipped.spec.ts', 0, 'skipped'),
    testModule('failed-to-load.spec.ts', 0, 'failed'),
  ]);
  const { dir, file } = tempFile(t, 'file-durations.json', JSON.stringify(report));

  assert.deepEqual(timingsFromReports([file], path.join(dir, 'integration-tests')), {
    '__tests__/ran.spec.ts': 47_812,
    '__tests__/skipped.spec.ts': 0,
  });
});

test('shard-plan: reads per-file durations from a CI job log', (t) => {
  const log = [
    '2026-12-18T12:29:28.9972918Z  ✓  integration-tests  __tests__/contract/a.spec.ts (14 tests) 233215ms',
    '2026-12-18T12:29:29.0000000Z        ✓ originates a contract  12000ms',
    '2026-12-18T12:32:14.3470655Z  ↓  integration-tests  __tests__/contract/security-b.spec.ts (3 tests | 3 skipped)',
    '2026-12-18T12:33:00.0000000Z  ❯  integration-tests  __tests__/c.spec.ts (2 tests | 1 failed) 5000ms',
    '',
  ].join('\n');
  const { file } = tempFile(t, 'job.log', log);

  assert.deepEqual(timingsFromReports([file], '/unused'), {
    '__tests__/c.spec.ts': 5_000,
    '__tests__/contract/a.spec.ts': 233_215,
    '__tests__/contract/security-b.spec.ts': 0,
  });
});

test('shard-plan: refuses Vitest JSON reports, whose file times leave out hooks', (t) => {
  const report = JSON.stringify({
    testResults: [{ name: '/x/integration-tests/__tests__/a.spec.ts', startTime: 0, endTime: 1 }],
  });
  const { file } = tempFile(t, 'results.json', report);

  assert.throws(() => timingsFromReports([file], '/x/integration-tests'), /leave out hooks/);
});

test('shard-plan: untimed files count as the median of the timings above 0 ms', () => {
  const recorded = { 'a.spec.ts': 0, 'b.spec.ts': 0, 'c.spec.ts': 0, 'd.spec.ts': 60_000 };
  const plan = planShards([...Object.keys(recorded), 'new.spec.ts'], recorded, 2);

  assert.deepEqual(plan, [['d.spec.ts', 'a.spec.ts', 'b.spec.ts', 'c.spec.ts'], ['new.spec.ts']]);
});

test('shard-plan: places every file once and ignores input order', () => {
  const files = [...Object.keys(timings), '__tests__/new-file-without-timing.spec.ts'];
  const plan = planShards(files, timings, 6);
  const reversed = planShards([...files].reverse(), timings, 6);

  assert.deepEqual(plan.flat().sort(), [...files].sort());
  assert.deepEqual(reversed, plan);
});

test('shard-plan: recorded Shadownet timings split within one median file of even', () => {
  const total = (shard) => shard.reduce((sum, file) => sum + timings[file], 0);
  const recorded = Object.values(timings)
    .filter((ms) => ms > 0)
    .sort((a, b) => a - b);
  const medianFile = recorded[Math.floor(recorded.length / 2)];
  for (const count of [4, 6]) {
    const sums = planShards(Object.keys(timings), timings, count).map(total);
    const spread = Math.max(...sums) - Math.min(...sums);
    assert.ok(
      spread <= medianFile,
      `${count} shards: ${sums}, spread ${spread} ms > ${medianFile} ms`
    );
  }
});

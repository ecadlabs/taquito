const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { planShards, timingsFromReports } = require('./shard-plan');
const timings = require('../integration-tests/shard-timings.json');

test('shard-plan: records 0 ms for files whose tests were all skipped', (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'shard-plan-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'integration-tests');
  const result = (file, startTime, endTime, statuses) => ({
    name: path.join(root, '__tests__', file),
    startTime,
    endTime,
    assertionResults: statuses.map((status) => ({ status })),
  });
  const report = path.join(dir, 'results.json');
  writeFileSync(
    report,
    JSON.stringify({
      testResults: [
        result('ran.spec.ts', 1_000, 4_000, ['passed', 'skipped']),
        result('skipped.spec.ts', 5_000, 5_000, ['skipped', 'skipped']),
        result('failed-to-load.spec.ts', 6_000, 6_000, []),
      ],
    })
  );

  assert.deepEqual(timingsFromReports([report], root), {
    '__tests__/ran.spec.ts': 3_000,
    '__tests__/skipped.spec.ts': 0,
  });
});

test('shard-plan: reads CI reports written under another checkout path', (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'shard-plan-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const report = path.join(dir, 'results.json');
  const ciFile = '/home/runner/work/taquito/taquito/integration-tests/__tests__/contract/a.spec.ts';
  writeFileSync(
    report,
    JSON.stringify({
      testResults: [{ name: ciFile, startTime: 0, endTime: 2_000, assertionResults: [] }],
    })
  );

  assert.deepEqual(timingsFromReports([report], path.join(dir, 'integration-tests')), {
    '__tests__/contract/a.spec.ts': 2_000,
  });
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

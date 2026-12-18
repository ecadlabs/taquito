const test = require('node:test');
const assert = require('node:assert/strict');
const { planShards } = require('./shard-plan');
const timings = require('../integration-tests/shard-timings.json');

test('shard-plan: places every file once and ignores input order', () => {
  const files = [...Object.keys(timings), '__tests__/new-file-without-timing.spec.ts'];
  const plan = planShards(files, timings, 6);
  const reversed = planShards([...files].reverse(), timings, 6);

  assert.deepEqual(plan.flat().sort(), [...files].sort());
  assert.deepEqual(reversed, plan);
});

test('shard-plan: recorded Shadownet timings split within one file of even', () => {
  const total = (shard) => shard.reduce((sum, file) => sum + timings[file], 0);
  const longestFile = Math.max(...Object.values(timings));
  for (const count of [4, 6]) {
    const sums = planShards(Object.keys(timings), timings, count).map(total);
    assert.ok(Math.max(...sums) - Math.min(...sums) <= longestFile, `${count} shards: ${sums}`);
  }
});

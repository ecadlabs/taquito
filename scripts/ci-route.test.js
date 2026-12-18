const test = require('node:test');
const assert = require('node:assert/strict');
const { routeCi } = require('./ci-route');
const { formatSummaryMarkdown } = require('./ci-telemetry');

test('ci-route: PR touching only packages/taquito-rpc skips http-utils-test', () => {
  const res = routeCi({
    eventName: 'pull_request',
    changedFiles: ['packages/taquito-rpc/src/rpc-client.ts'],
    runExpensiveDefault: true,
  });
  assert.equal(res.run_http_utils, false);
  assert.equal(res.run_browser_smoke, true);
  assert.equal(res.run_expensive, true);
});

test('ci-route: PR touching packages/taquito-http-utils or packages/taquito-core runs http-utils-test', () => {
  for (const file of [
    'packages/taquito-http-utils/src/taquito-http-utils.ts',
    'packages/taquito-core/src/errors.ts',
  ]) {
    const res = routeCi({
      eventName: 'pull_request',
      changedFiles: [file],
      runExpensiveDefault: true,
    });
    assert.equal(res.run_http_utils, true, `expected run_http_utils for ${file}`);
    assert.equal(res.run_browser_smoke, true, `expected run_browser_smoke for ${file}`);
  }
});

test('ci-route: PR touching shared tsconfig runs browser-package-smoke', () => {
  const res = routeCi({
    eventName: 'pull_request',
    changedFiles: ['tsconfig.prod.json'],
    runExpensiveDefault: true,
  });
  assert.equal(res.run_browser_smoke, true);
  assert.equal(res.run_http_utils, true);
});

test('ci-route: PR touching only integration-tests skips browser-package-smoke and http-utils', () => {
  const res = routeCi({
    eventName: 'pull_request',
    changedFiles: ['integration-tests/__tests__/contract/transfer.spec.ts'],
    runExpensiveDefault: true,
  });
  assert.equal(res.run_http_utils, false);
  assert.equal(res.run_browser_smoke, false);
  assert.equal(res.run_expensive, true);
});

test('ci-route: workflow_dispatch targets single shard and single job', () => {
  const res = routeCi({
    eventName: 'workflow_dispatch',
    targetJob: 'integration-tests-shadownet',
    targetNode: '24',
    targetShard: '3',
  });
  assert.equal(res.run_testnet, true);
  assert.equal(res.run_sapling, false);
  assert.equal(res.run_build_lint_unit, false);
  assert.deepEqual(res.integration_shards, [3]);
});

test('ci-telemetry: formats sorted Markdown stage table', () => {
  const md = formatSummaryMarkdown([
    { job: 'build-lint-docs-unit (24)', stage: 'lint', status: 'pass', elapsed_seconds: 17.8 },
    { job: 'build-lint-docs-unit (24)', stage: 'build', status: 'pass', elapsed_seconds: 39.9 },
  ]);
  assert.match(md, /\| build-lint-docs-unit \(24\) \| build \| pass \| 39\.9 \|/);
  assert.match(md, /Total recorded stage time: \*\*57\.7s\*\*/);
});

test('telemetry fails when a command cannot be launched', () => {
  const { spawnSync } = require('node:child_process');
  const { mkdtempSync, rmSync, readFileSync } = require('node:fs');
  const { tmpdir } = require('node:os');
  const { join } = require('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'ci-stage-'));
  try {
    const file = join(dir, 'result.jsonl');
    const result = spawnSync(process.execPath, [
      require.resolve('./ci-telemetry.js'),
      'run',
      '--file',
      file,
      '--',
      join(dir, 'missing'),
    ]);
    const record = JSON.parse(readFileSync(file, 'utf8'));
    assert.deepEqual([result.status, record.status, record.exit_code], [1, 'fail', 1]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

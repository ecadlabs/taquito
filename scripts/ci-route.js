#!/usr/bin/env node

const { execFileSync } = require('node:child_process');
const { appendFileSync } = require('node:fs');
const path = require('node:path');

const ALL_NODES = ['lts/Jod', '24', '26'];
const ALL_SHARDS = [1, 2, 3, 4, 5, 6];

const HTTP_UTILS_PATTERNS = [
  /^packages\/taquito-http-utils\//,
  /^packages\/taquito-core\//,
  /^package\.json$/,
  /^package-lock\.json$/,
  /^nx\.json$/,
  /^tsconfig.*\.json$/,
  /^vitest\..*\.ts$/,
  /^\.github\/workflows\/main\.yml$/,
];

const BROWSER_SMOKE_PATTERNS = [
  /^packages\//,
  /^browser-tests\//,
  /^scripts\/(check-esm-imports|test-synthetic-hash-consumers)\./,
  /^tsconfig.*\.json$/,
  /^package\.json$/,
  /^package-lock\.json$/,
  /^nx\.json$/,
  /^\.github\/workflows\/main\.yml$/,
];

function routeCi({
  eventName,
  changedFiles = [],
  runExpensiveDefault = true,
  targetJob = 'all',
  targetNode = 'all',
  targetShard = 'all',
}) {
  if (eventName === 'workflow_dispatch') {
    const isAll = targetJob === 'all';
    const nodeMatrix =
      targetNode === 'all' ? ALL_NODES : ALL_NODES.filter((n) => n === targetNode);
    const shards =
      targetShard === 'all'
        ? ALL_SHARDS
        : ALL_SHARDS.filter((s) => String(s) === String(targetShard));

    return {
      run_expensive:
        isAll ||
        targetJob === 'tz5-local-octez' ||
        targetJob === 'integration-tests-shadownet' ||
        targetJob === 'integration-tests-sapling',
      run_tz5: isAll || targetJob === 'tz5-local-octez',
      run_testnet: isAll || targetJob === 'integration-tests-shadownet',
      run_sapling: isAll || targetJob === 'integration-tests-sapling',
      run_http_utils: isAll || targetJob === 'http-utils-test',
      run_browser_smoke: isAll || targetJob === 'browser-package-smoke',
      run_build_lint_unit: isAll || targetJob === 'build-lint-docs-unit',
      node_matrix: nodeMatrix.length > 0 ? nodeMatrix : ['24'],
      integration_shards: shards.length > 0 ? shards : ALL_SHARDS,
      reason: `workflow_dispatch(target_job=${targetJob}, node=${targetNode}, shard=${targetShard})`,
    };
  }

  if (eventName !== 'pull_request' || changedFiles.length === 0) {
    return {
      run_expensive: true,
      run_tz5: true,
      run_testnet: true,
      run_sapling: true,
      run_http_utils: true,
      run_browser_smoke: true,
      run_build_lint_unit: true,
      node_matrix: ALL_NODES,
      integration_shards: ALL_SHARDS,
      reason: eventName === 'push' ? 'push: full pipeline' : 'fallback: full pipeline',
    };
  }

  const runHttpUtils = changedFiles.some((file) =>
    HTTP_UTILS_PATTERNS.some((pattern) => pattern.test(file))
  );
  const runBrowserSmoke = changedFiles.some((file) =>
    BROWSER_SMOKE_PATTERNS.some((pattern) => pattern.test(file))
  );

  return {
    run_expensive: runExpensiveDefault,
    run_tz5: runExpensiveDefault,
    run_testnet: runExpensiveDefault,
    run_sapling: runExpensiveDefault,
    run_http_utils: runHttpUtils,
    run_browser_smoke: runBrowserSmoke,
    run_build_lint_unit: true,
    node_matrix: ALL_NODES,
    integration_shards: ALL_SHARDS,
    reason: `pr: expensive=${runExpensiveDefault} http_utils=${runHttpUtils} browser_smoke=${runBrowserSmoke}`,
  };
}

function getChangedFiles(baseSha, headSha) {
  if (!baseSha || !headSha) return [];
  try {
    return execFileSync('git', ['diff', '--name-only', `${baseSha}...${headSha}`], {
      encoding: 'utf8',
    })
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

function computeRunExpensive() {
  try {
    const out = execFileSync(
      process.execPath,
      [path.join(__dirname, 'should-run-expensive-integration.js')],
      { encoding: 'utf8', env: process.env }
    ).trim();
    return out === 'true';
  } catch {
    return true;
  }
}

function main() {
  const eventName = process.env.EVENT_NAME || '';
  const changedFiles =
    eventName === 'pull_request'
      ? getChangedFiles(process.env.BASE_SHA, process.env.HEAD_SHA)
      : [];
  const runExpensiveDefault = eventName === 'pull_request' ? computeRunExpensive() : true;

  const decision = routeCi({
    eventName,
    changedFiles,
    runExpensiveDefault,
    targetJob: process.env.TARGET_JOB || 'all',
    targetNode: process.env.TARGET_NODE || 'all',
    targetShard: process.env.TARGET_SHARD || 'all',
  });

  const lines = [
    `run_expensive=${decision.run_expensive}`,
    `run_tz5=${decision.run_tz5}`,
    `run_testnet=${decision.run_testnet}`,
    `run_sapling=${decision.run_sapling}`,
    `run_http_utils=${decision.run_http_utils}`,
    `run_browser_smoke=${decision.run_browser_smoke}`,
    `run_build_lint_unit=${decision.run_build_lint_unit}`,
    `node_matrix=${JSON.stringify(decision.node_matrix)}`,
    `integration_shards=${JSON.stringify(decision.integration_shards)}`,
    `reason=${decision.reason}`,
  ];

  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join('\n')}\n`);
  }
  console.log(lines.join('\n'));
}

if (require.main === module) {
  main();
}

module.exports = { routeCi };

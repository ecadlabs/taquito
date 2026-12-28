/* eslint-disable @typescript-eslint/no-require-imports -- Release script tests use CommonJS. */
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} = require('node:fs');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { promisify } = require('node:util');

/* eslint-enable @typescript-eslint/no-require-imports */

const workflow = readFileSync(join(__dirname, '../.github/workflows/release.yml'), 'utf8');
const step = workflow.split('- name: Sync website lockfile metadata')[1].split('- name:')[0];
assert.match(step, /^ +working-directory: website$/m);
const command = step.match(/^ +run: (.+)$/m)[1];

async function setup(t, availableAfter, name = '@taquito/beacon-wallet', release = '25.2.0') {
  const root = mkdtempSync(join(tmpdir(), 'website-lockfile-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'website');
  mkdirSync(cwd);
  symlinkSync(__dirname, join(root, 'scripts'), 'dir');
  const version = '25.2.0';
  writeFileSync(
    join(cwd, 'package.json'),
    JSON.stringify({
      name: 'website',
      private: true,
      dependencies: { [name]: '^' + version },
    })
  );

  function waits() {
    const path = join(cwd, 'waits');
    return existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n').map(Number) : [];
  }

  const server = createServer((req, res) => {
    if (decodeURIComponent(req.url) !== '/' + name) {
      res.writeHead(404).end();
      return;
    }
    const latest = waits().length >= availableAfter ? version : '25.1.0';
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.end(
      JSON.stringify({
        name,
        'dist-tags': { latest },
        versions: {
          [latest]: { name, version: latest, dist: { tarball: registry + '/package.tgz' } },
        },
      })
    );
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const registry = 'http://127.0.0.1:' + server.address().port;

  // Skip the real delay but keep a record of each wait.
  writeFileSync(join(root, 'sleep'), '#!/bin/sh\necho "$1" >> waits\n', { mode: 0o755 });
  return {
    cwd,
    waits,
    run: () =>
      promisify(execFile)('bash', ['-e', '-c', command], {
        cwd,
        timeout: 20000,
        env: {
          PATH: root + ':' + process.env.PATH,
          HOME: root,
          VERSION: release,
          npm_config_registry: registry,
          npm_config_cache: join(root, 'cache'),
          npm_config_audit: 'false',
          npm_config_fetch_retries: '0',
        },
      }),
  };
}

test('website lockfile picks up a newly published version after stale registry metadata', async (t) => {
  const { cwd, run, waits } = await setup(t, 1);
  await run();
  const lock = JSON.parse(readFileSync(join(cwd, 'package-lock.json'), 'utf8'));
  assert.equal(lock.packages['node_modules/@taquito/beacon-wallet'].version, '25.2.0');
  assert.ok(waits()[0] > 0);
});

test('website lockfile stops retrying and reports a persistent ETARGET', async (t) => {
  const { run, waits } = await setup(t, Infinity);
  await assert.rejects(run, (err) => !err.killed && /ETARGET/.test(err.stderr));
  const delays = waits();
  assert.ok(delays.length > 0 && delays.every((delay) => delay > 0));
  assert.ok(delays.reduce((sum, delay) => sum + delay, 0) <= 300);
});

test('website lockfile fails immediately for invalid package JSON', async (t) => {
  const { cwd, run, waits } = await setup(t, 0);
  writeFileSync(join(cwd, 'package.json'), '{');
  await assert.rejects(run, (err) => !err.killed && /EJSONPARSE/.test(err.stderr));
  assert.deepEqual(waits(), []);
});

test('website lockfile needs no wait when npm already has the release', async (t) => {
  const { cwd, run, waits } = await setup(t, 0);
  await run();
  assert.ok(existsSync(join(cwd, 'package-lock.json')));
  assert.deepEqual(waits(), []);
});

for (const [name, release] of [
  ['unrelated-package', '25.2.0'],
  ['@taquito/beacon-wallet', '25.3.0'],
]) {
  test(`website lockfile skips retries for missing ${name}@^25.2.0 during ${release} release`, async (t) => {
    const { run, waits } = await setup(t, Infinity, name, release);
    await assert.rejects(run, (err) => !err.killed && /ETARGET/.test(err.stderr));
    assert.deepEqual(waits(), []);
  });
}

'use strict';
// Checks that the wire benchmark's replay server serves its committed fixtures.

const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = path.join(__dirname, 'wire-bench');

// Starts replay.js on a free port and returns its URL.
async function start(t, args, onLog = () => {}) {
  const child = spawn(process.execPath, [path.join(dir, 'replay.js'), ...args, '--port', '0']);
  t.after(() => child.kill());
  child.stderr.on('data', (chunk) => onLog(String(chunk)));
  return new Promise((resolve, reject) => {
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
      const m = /(?:serve|record) on (http:\/\/\S+)/.exec(stderr);
      if (m) resolve(m[1]);
    });
    child.on('exit', (code) => reject(new Error(`replay.js exited with ${code}: ${stderr}`)));
  });
}

// Serves the committed fixtures. With blockMs 0 the head only moves on advance().
async function serve(t, blockMs = 0) {
  const url = await start(t, [
    'serve',
    '--fixture',
    path.join(dir, 'fixtures', 'shadownet-replay.json'),
    '--chain',
    path.join(dir, 'fixtures', 'shadownet-chain.json.gz'),
    '--block-ms',
    String(blockMs),
  ]);
  return {
    get: (p) => fetch(url + p).then(async (r) => ({ status: r.status, body: await r.json() })),
    reset: (chain) => fetch(`${url}/__bench/reset${chain ? '?chain=1' : ''}`, { method: 'POST' }),
    advance: () => fetch(`${url}/__bench/advance`, { method: 'POST' }).then((r) => r.json()),
  };
}

const headLevel = async (rpc) =>
  (await rpc.get('/chains/main/blocks/head/header/shell')).body.level;

test('replays recorded responses and lists requests that were not recorded', async (t) => {
  const rpc = await serve(t);
  const constants = await rpc.get('/chains/main/blocks/head/context/constants');
  assert.strictEqual(constants.status, 200);
  assert.ok(constants.body.minimal_block_delay);

  const missing = await rpc.get('/chains/main/blocks/head/context/contracts/KT1missing/script');
  assert.strictEqual(missing.status, 599);
  const misses = await rpc.get('/__bench/misses');
  assert.deepStrictEqual(misses.body, [
    ['GET /chains/main/blocks/head/context/contracts/KT1missing/script', 1],
  ]);
});

test('moves the head through the captured blocks for chain runs', async (t) => {
  const rpc = await serve(t);
  const { body: chain } = await rpc.get('/__bench/chain');
  await rpc.reset(true);

  assert.strictEqual(await headLevel(rpc), chain.headLevel);
  // The block with the operation does not exist yet.
  assert.strictEqual((await rpc.get(`/chains/main/blocks/${chain.level}/hash`)).status, 404);

  for (let level = chain.headLevel + 1; level <= chain.level; level++) {
    assert.deepStrictEqual(await rpc.advance(), { level });
  }
  const included = await rpc.get(`/chains/main/blocks/${chain.level}/operation_hashes`);
  assert.ok(included.body.flat().includes(chain.opHash));
  assert.strictEqual(await headLevel(rpc), chain.level);

  // A new chain run starts from the first head again.
  await rpc.reset(true);
  assert.strictEqual(await headLevel(rpc), chain.headLevel);

  // Without a chain run, block reads come from the static recording again.
  await rpc.reset(false);
  const constants = await rpc.get('/chains/main/blocks/head/context/constants');
  assert.strictEqual(constants.status, 200);
  assert.strictEqual((await rpc.get('/chains/main/blocks/head/header/shell')).status, 599);
});

test('moves the head on its own with --block-ms', async (t) => {
  const rpc = await serve(t, 10);
  const { body: chain } = await rpc.get('/__bench/chain');
  await rpc.reset(true);
  // Poll like a confirmation would. Only the order of levels is checked, not the timing.
  const deadline = Date.now() + 10_000;
  let level = await headLevel(rpc);
  assert.ok(level >= chain.headLevel);
  while (level < chain.level) {
    assert.ok(Date.now() < deadline, `head stuck at ${level}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
    const next = await headLevel(rpc);
    assert.ok(next >= level, `head went back from ${level} to ${next}`);
    level = next;
  }
});

test('keeps error details out of the response when recording fails', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wire-bench-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const fixture = path.join(tmp, 'fixture.json');
  fs.writeFileSync(fixture, JSON.stringify({ meta: { head: { hash: 'BL' } }, entries: {} }));
  // fetch does not connect to port 1, so every upstream request fails.
  let log = '';
  const url = await start(
    t,
    ['record', '--upstream', 'http://127.0.0.1:1', '--fixture', fixture],
    (text) => (log += text)
  );

  const res = await fetch(`${url}/version%c`);
  assert.strictEqual(res.status, 502);
  assert.deepStrictEqual(await res.json(), { error: 'recording failed, see the server log' });
  assert.match(log, /recording failed: GET \/version%c [^]*fetch failed/);
});

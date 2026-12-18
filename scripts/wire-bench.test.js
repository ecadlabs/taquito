'use strict';
// Checks that the wire benchmark's replay server serves its committed fixtures.

const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const path = require('node:path');

const dir = path.join(__dirname, 'wire-bench');
const BLOCK_MS = 150;

async function serve(t) {
  const port = 19000 + Math.floor(Math.random() * 500);
  const child = spawn(process.execPath, [
    path.join(dir, 'replay.js'),
    'serve',
    '--fixture',
    path.join(dir, 'fixtures', 'shadownet-replay.json'),
    '--chain',
    path.join(dir, 'fixtures', 'shadownet-chain.json.gz'),
    '--block-ms',
    String(BLOCK_MS),
    '--port',
    String(port),
  ]);
  t.after(() => child.kill());
  await new Promise((resolve, reject) => {
    child.stderr.on('data', (chunk) => String(chunk).includes('serve on') && resolve());
    child.on('exit', (code) => reject(new Error(`replay.js exited with ${code}`)));
  });
  const url = `http://127.0.0.1:${port}`;
  return {
    get: (p) => fetch(url + p).then(async (r) => ({ status: r.status, body: await r.json() })),
    reset: (chain) => fetch(`${url}/__bench/reset${chain ? '?chain=1' : ''}`, { method: 'POST' }),
  };
}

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

  const first = await rpc.get('/chains/main/blocks/head/header/shell');
  assert.strictEqual(first.body.level, chain.headLevel);
  // The block with the operation does not exist yet.
  assert.strictEqual((await rpc.get(`/chains/main/blocks/${chain.level}/hash`)).status, 404);

  await new Promise((resolve) =>
    setTimeout(resolve, (chain.level - chain.headLevel + 0.5) * BLOCK_MS)
  );
  const included = await rpc.get(`/chains/main/blocks/${chain.level}/operation_hashes`);
  assert.ok(included.body.flat().includes(chain.opHash));
  const head = await rpc.get('/chains/main/blocks/head/header/shell');
  assert.strictEqual(head.body.level, chain.level);

  // Without a chain run, block reads come from the static recording again.
  await rpc.reset(false);
  const constants = await rpc.get('/chains/main/blocks/head/context/constants');
  assert.strictEqual(constants.status, 200);
  assert.strictEqual((await rpc.get('/chains/main/blocks/head/header/shell')).status, 599);
});

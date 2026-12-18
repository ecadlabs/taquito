#!/usr/bin/env node
'use strict';
// Capture a window of consecutive blocks for replay.js --chain.
//
//   node scripts/wire-bench/capture-chain.js --rpc <url> --out chain.json [--blocks 12] [--at 6]
//
// Walks back from the head until block number --at of the window (0 = oldest) contains a
// manager operation, and stores the raw node responses for every block in the window: the
// full block, header, shell header, operation hashes and protocols. The chosen operation is
// what the confirmation flows wait for. Replay starts the head two blocks before it; the
// older blocks are there for ancestry checks.

const fs = require('node:fs');
const zlib = require('node:zlib');

const args = { blocks: 12, at: 6 };
for (let i = 2; i < process.argv.length; i += 2) {
  const [k, v] = [process.argv[i], process.argv[i + 1]];
  if (k === '--rpc') args.rpc = v.replace(/\/$/, '');
  else if (k === '--out') args.out = v;
  else if (k === '--blocks') args.blocks = Number(v);
  else if (k === '--at') args.at = Number(v);
  else throw new Error(`unknown argument ${k}`);
}
if (!args.rpc || !args.out) throw new Error('--rpc and --out are required');

const text = async (path) => {
  const r = await fetch(args.rpc + path);
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.text();
};

(async () => {
  const head = JSON.parse(await text('/chains/main/blocks/head/header'));
  // Leave room for the blocks after the operation.
  for (let level = head.level - (args.blocks - args.at); level > head.level - 200; level--) {
    const block = JSON.parse(await text(`/chains/main/blocks/${level}`));
    // A transaction from an implicit account, as a dApp would wait for.
    const op = block.operations[3].find(
      (o) => o.contents.length === 1 && o.contents[0].kind === 'transaction'
    );
    if (!op) continue;
    const first = level - args.at;
    const blocks = [];
    for (let l = first; l < first + args.blocks; l++) {
      const hash = JSON.parse(await text(`/chains/main/blocks/${l}/hash`));
      const base = `/chains/main/blocks/${hash}`;
      blocks.push({
        level: l,
        hash,
        block: await text(base),
        header: await text(`${base}/header`),
        shell: await text(`${base}/header/shell`),
        operationHashes: await text(`${base}/operation_hashes`),
        protocols: await text(`${base}/protocols`),
      });
    }
    const out = {
      meta: { rpc: args.rpc, captured: new Date().toISOString() },
      operation: { opHash: op.hash, branch: op.branch, level },
      start: Math.max(0, args.at - 2),
      blocks,
    };
    const json = JSON.stringify(out) + '\n';
    fs.writeFileSync(args.out, args.out.endsWith('.gz') ? zlib.gzipSync(json) : json);
    const kb = blocks.map((b) => (b.block.length / 1024).toFixed(0)).join(', ');
    console.error(`levels ${first}-${first + args.blocks - 1}, op ${op.hash} at ${level}`);
    console.error(`full block sizes (KiB): ${kb}`);
    return;
  }
  throw new Error('no manager operation found in the last 200 blocks');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});

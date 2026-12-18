#!/usr/bin/env node
'use strict';
// Wire benchmark for Taquito RPC traffic.
//
//   node scripts/wire-bench/bench.js [--root <checkout>] [--rpc <url>] [--runs 5]
//        [--flows 1-balance-delegate,2-contract-read] [--cache both|on|off] [--out file.json]
//
// --root   checkout whose built packages are measured (default: this repo). Run `npm run build` first.
// --cache  also run flows 1-4 and 6 through RpcClientCache ("both"), or only one mode.
// --label  free text stored in the output.
// --replay the RPC is replay.js serve: confirmation flows take their operation from it, the
//          chain restarts before each run and polling runs every 100 ms.
//
// Repeatable runs without network access or keys, against Shadownet responses recorded in
// fixtures/ (compare two checkouts, then print the table):
//
//   node scripts/wire-bench/replay.js serve --fixture scripts/wire-bench/fixtures/shadownet-replay.json \
//     --chain scripts/wire-bench/fixtures/shadownet-chain.json.gz --block-ms 300 --latency 50 &
//   node scripts/wire-bench/bench.js --replay --rpc http://127.0.0.1:18731 --runs 7 --out main.json
//   node scripts/wire-bench/bench.js --replay --rpc http://127.0.0.1:18731 --runs 7 \
//     --root ../other-checkout --out branch.json
//   node scripts/wire-bench/report.js main.json branch.json
//
// Flows 6 and 7 read off-chain metadata and Sapling state and are not in the fixtures. A
// request that a change adds needs recording first (replay.js record, see its header).
//
// For every run a fresh TezosToolkit is created, so no state carries over between runs. One
// warm-up request opens the connection first; connection setup is not part of the numbers.
// Requests are recorded through undici diagnostics channels (see recorder.js).
// Only read and simulation RPCs are used; nothing is signed or injected.

const path = require('node:path');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const { performance } = require('node:perf_hooks');
const { Recorder, summarise } = require('./recorder');
const { flows, defaults, pendingOperation } = require('./flows');

function parseArgs(argv) {
  const args = {
    root: path.resolve(__dirname, '..', '..'),
    rpc: 'https://rpc.shadownet.teztnets.com',
    runs: 5,
    cache: 'off',
  };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k === '--root') ((args.root = path.resolve(v)), i++);
    else if (k === '--rpc') ((args.rpc = v.replace(/\/$/, '')), i++);
    else if (k === '--runs') ((args.runs = Number(v)), i++);
    else if (k === '--flows') ((args.flows = v.split(',')), i++);
    else if (k === '--cache') ((args.cache = v), i++);
    else if (k === '--out') ((args.out = v), i++);
    else if (k === '--label') ((args.label = v), i++);
    else if (k === '--replay') args.replay = true;
    else throw new Error(`unknown argument ${k}`);
  }
  return args;
}

function loadTaquito(root) {
  const req = createRequire(path.join(root, 'package.json'));
  return {
    taquito: req('@taquito/taquito'),
    rpc: req('@taquito/rpc'),
    tzip12: req('@taquito/tzip12'),
    tzip16: req('@taquito/tzip16'),
    sapling: req('@taquito/sapling'),
  };
}

const CACHEABLE = new Set([
  '1-balance-delegate',
  '2-contract-read',
  '2a-at-storage',
  '3a-estimate-transfer',
  '3b-estimate-call',
  '3c-estimate-batch5',
  '4a-transfer-to-sign',
  '4b-call-to-sign',
  '4c-batch3-to-sign',
  '6-token-metadata',
]);

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const T = loadTaquito(args.root);
  // Replay fixtures do not cover the live-only flows (off-chain metadata, Sapling state).
  const names =
    args.flows || Object.keys(flows).filter((name) => !(args.replay && flows[name].liveOnly));
  const modes = args.cache === 'both' ? [false, true] : [args.cache === 'on'];
  const recorder = new Recorder();
  const results = [];

  // Open the connection before measuring.
  await fetch(`${args.rpc}/version`).then((r) => r.text());

  for (const name of names) {
    const flow = flows[name];
    if (!flow) throw new Error(`unknown flow ${name}`);
    for (const cache of modes) {
      if (cache && !CACHEABLE.has(name)) continue;
      for (let run = 0; run < args.runs; run++) {
        let setup;
        if (flow.pending && args.replay) {
          setup = await fetch(`${args.rpc}/__bench/chain`).then((r) => r.json());
          await fetch(`${args.rpc}/__bench/reset?chain=1`, { method: 'POST' });
        } else if (flow.pending) {
          setup = await pendingOperation(args.rpc);
        }
        recorder.start();
        const t0 = performance.now();
        let outcome;
        let error;
        try {
          const pollMs = args.replay ? 100 : undefined;
          outcome = await flow.run({ T, rpcUrl: args.rpc, fx: defaults, cache, setup, pollMs });
        } catch (e) {
          error = e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : String(e);
        }
        const wallMs = performance.now() - t0;
        // Let fire-and-forget requests (e.g. background polling) finish before stopping.
        await new Promise((r) => setTimeout(r, 50));
        const records = recorder.stop();
        const summary = summarise(records);
        if (args.replay) {
          const misses = await fetch(`${args.rpc}/__bench/misses`).then((r) => r.json());
          if (misses.length) error = `${error ? error + ' | ' : ''}not recorded: ${misses[0][0]}`;
          await fetch(`${args.rpc}/__bench/reset`, { method: 'POST' });
        }
        // Transport bytes on the sockets (HTTP/2 frames with HPACK headers, or HTTP/1.1), new connections included.
        summary.socketUp = recorder.lastSocket.written;
        summary.socketDown = recorder.lastSocket.read;
        results.push({ flow: name, cache, run, wallMs, outcome, error, summary, records });
        const tag = `${name}${cache ? ' [cache]' : ''} #${run}`;
        console.error(
          `${tag}: ${summary.requests} req, ${summary.roundTrips} rt, up ${summary.bytesUp} B, down ${summary.bytesDownWire} B, ${wallMs.toFixed(0)} ms${error ? ' ERROR ' + error : ''}`
        );
      }
    }
  }
  recorder.close();
  const out = {
    label: args.label,
    root: args.root,
    rpc: args.rpc,
    node: process.version,
    date: new Date().toISOString(),
    results,
  };
  if (args.out) fs.writeFileSync(args.out, JSON.stringify(out, null, 1));
  else process.stdout.write(JSON.stringify(out));
  // Polling subscriptions may keep timers alive.
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

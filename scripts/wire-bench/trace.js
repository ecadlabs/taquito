#!/usr/bin/env node
'use strict';
// Print every request of one run: node scripts/wire-bench/trace.js result.json <flow> [run] [--cache]
const fs = require('node:fs');
const [file, flow, runArg] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const cache = process.argv.includes('--cache');
const data = JSON.parse(fs.readFileSync(file, 'utf8'));
const run = data.results.find(
  (r) => r.flow === flow && r.cache === cache && r.run === Number(runArg || 0)
);
if (!run) throw new Error('run not found');
for (const q of run.records) {
  console.log(
    `${q.start.toFixed(0).padStart(6)}-${(q.end ?? NaN).toFixed(0).padStart(6)} ms  ${q.method.padEnd(4)} ${String(q.status).padEnd(3)} up ${String(q.reqHeaderBytes + q.reqBodyBytes).padStart(5)} down ${String(q.respHeaderBytes + q.respWireBytes).padStart(7)}  ${q.origin === new URL(data.rpc).origin ? '' : q.origin}${q.path}`
  );
}

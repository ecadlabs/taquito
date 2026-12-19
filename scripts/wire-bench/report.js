#!/usr/bin/env node
'use strict';
// Summarise bench.js output as Markdown.
//
//   node scripts/wire-bench/report.js base.json [candidate.json ...] [--endpoints]
//
// One file: per-flow table (median over runs, min-max for wall time) and, with --endpoints,
// bytes per endpoint template. Several files (baseline first): before/after per flow.

const fs = require('node:fs');

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const fmt = (n) =>
  Math.abs(n) >= 10000 ? Math.round(n).toLocaleString('en-US') : String(Math.round(n));
const pct = (a, b) => (a === 0 ? 'n/a' : `${(((b - a) / a) * 100).toFixed(1)}%`);

function byFlow(data) {
  const groups = new Map();
  for (const r of data.results) {
    const key = `${r.flow}${r.cache ? ' [cache]' : ''}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  const out = new Map();
  for (const [key, runs] of groups) {
    const ok = runs.filter((r) => !r.error);
    const use = ok.length ? ok : runs;
    const s = (f) => median(use.map((r) => f(r.summary)));
    const walls = use.map((r) => r.wallMs);
    out.set(key, {
      runs: runs.length,
      failed: runs.length - ok.length,
      requests: s((x) => x.requests),
      requestsRange: [
        Math.min(...use.map((r) => r.summary.requests)),
        Math.max(...use.map((r) => r.summary.requests)),
      ],
      roundTrips: s((x) => x.roundTrips),
      up: s((x) => x.bytesUp),
      down: s((x) => x.bytesDownWire),
      decoded: s((x) => x.bytesDownDecoded),
      total: s((x) => x.bytesTotal),
      socket: s((x) => (x.socketUp ?? 0) + (x.socketDown ?? 0)),
      fullBlocks: median(
        use.map((r) => r.records.filter((q) => /\/blocks\/[^/]+$/.test(q.template)).length)
      ),
      wall: median(walls),
      wallMin: Math.min(...walls),
      wallMax: Math.max(...walls),
      errors: runs.filter((r) => r.error).map((r) => r.error),
      outcomes: use.map((r) => r.outcome),
    });
  }
  return out;
}

function endpoints(data, flowKey) {
  const per = new Map();
  let runs = 0;
  for (const r of data.results) {
    const key = `${r.flow}${r.cache ? ' [cache]' : ''}`;
    if (flowKey && key !== flowKey) continue;
    runs++;
    for (const q of r.records) {
      const k = `${q.method} ${q.template}`;
      const e = per.get(k) || { count: 0, up: 0, down: 0 };
      e.count++;
      e.up += q.reqHeaderBytes + q.reqBodyBytes;
      e.down += q.respHeaderBytes + q.respWireBytes;
      per.set(k, e);
    }
  }
  return [...per.entries()]
    .map(([k, e]) => ({ k, count: e.count / runs, up: e.up / runs, down: e.down / runs }))
    .sort((a, b) => b.up + b.down - (a.up + a.down));
}

function single(data, showEndpoints) {
  const flows = byFlow(data);
  const lines = [
    `Label: ${data.label || '-'}; RPC ${data.rpc}; Node ${data.node}; ${data.date}`,
    '',
    '| flow | runs (failed) | requests | round trips | bytes up | bytes down | total (HTTP/1.1 equiv.) | socket bytes (h2) | wall ms median (min-max) |',
    '|---|---|---|---|---|---|---|---|---|',
  ];
  let total = 0;
  let socket = 0;
  for (const [k, f] of flows) {
    if (!k.includes('[cache]')) {
      total += f.total;
      socket += f.socket;
    }
    lines.push(
      `| ${k} | ${f.runs} (${f.failed}) | ${f.requests}${f.requestsRange[0] !== f.requestsRange[1] ? ` (${f.requestsRange.join('-')})` : ''} | ${f.roundTrips} | ${fmt(f.up)} | ${fmt(f.down)} | ${fmt(f.total)} | ${fmt(f.socket)} | ${fmt(f.wall)} (${fmt(f.wallMin)}-${fmt(f.wallMax)}) |`
    );
  }
  lines.push(`| **suite (no cache)** | | | | | | **${fmt(total)}** | **${fmt(socket)}** | |`);
  for (const [k, f] of flows) for (const e of new Set(f.errors)) lines.push(`\n${k} error: ${e}`);
  if (showEndpoints) {
    for (const k of flows.keys()) {
      lines.push(
        '',
        `#### ${k}`,
        '',
        '| endpoint | calls/run | up B/run | down B/run |',
        '|---|---|---|---|'
      );
      for (const e of endpoints(data, k))
        lines.push(`| ${e.k} | ${e.count} | ${fmt(e.up)} | ${fmt(e.down)} |`);
    }
  }
  return lines.join('\n');
}

function compare(files) {
  const [base, ...cands] = files.map((f) => byFlow(JSON.parse(fs.readFileSync(f, 'utf8'))));
  const lines = [
    '| flow | failed runs | requests | round trips | full blocks read | bytes total | change | socket bytes | wall ms median (min-max) |',
    '|---|---|---|---|---|---|---|---|---|',
  ];
  const totals = [0, ...cands.map(() => 0)];
  const sockets = [0, ...cands.map(() => 0)];
  for (const [k, b] of base) {
    const cs = cands.map((c) => c.get(k));
    if (!k.includes('[cache]')) {
      totals[0] += b.total;
      sockets[0] += b.socket;
      cs.forEach((c, i) => (totals[i + 1] += c ? c.total : b.total));
      cs.forEach((c, i) => (sockets[i + 1] += c ? c.socket : b.socket));
    }
    const col = (get) => [b, ...cs].map((x) => (x ? get(x) : '-')).join(' → ');
    lines.push(
      `| ${k} | ${col((x) => x.failed)} | ${col((x) => x.requests)} | ${col((x) => x.roundTrips)} | ${col((x) => x.fullBlocks)} | ${col((x) => fmt(x.total))} | ${cs.map((c) => (c ? pct(b.total, c.total) : '-')).join(', ')} | ${col((x) => fmt(x.socket))} | ${col((x) => `${fmt(x.wall)} (${fmt(x.wallMin)}-${fmt(x.wallMax)})`)} |`
    );
  }
  lines.push(
    `| **suite** | | | | | ${totals.map(fmt).join(' → ')} | ${totals
      .slice(1)
      .map((t) => pct(totals[0], t))
      .join(', ')} | ${sockets.map(fmt).join(' → ')} | |`
  );
  return lines.join('\n');
}

const args = process.argv.slice(2);
const showEndpoints = args.includes('--endpoints');
const files = args.filter((a) => !a.startsWith('--'));
if (files.length === 1)
  console.log(single(JSON.parse(fs.readFileSync(files[0], 'utf8')), showEndpoints));
else console.log(compare(files));

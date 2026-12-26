#!/usr/bin/env node
'use strict';
// Local RPC server for repeatable wire benchmarks.
//
//   node scripts/wire-bench/replay.js record --upstream <rpc> --fixture <file> [--port 18731]
//   node scripts/wire-bench/replay.js serve --fixture <file> [--chain <file>] [--port 18731]
//        [--latency 0] [--block-ms 400]
//
// record: forwards every request to the upstream node and stores the response. The head is
// resolved once at start and every `head` in a path is pinned to that block, so all recorded
// responses come from one snapshot. Requests already in the fixture are served from it.
//
// serve: answers from the fixture and adds --latency milliseconds before each response. A
// request missing from the fixture gets HTTP 599 and is listed by GET /__bench/misses.
// With --chain (from capture-chain.js), block reads are served from a window of real
// consecutive blocks, for runs started with POST /__bench/reset?chain=1. The head starts two
// blocks before the one with the operation and moves to the next block every --block-ms.
// With --block-ms 0 the head only moves on POST /__bench/advance, one block per call.
// GET /__bench/chain returns the operation to wait for. POST /__bench/reset without the
// query serves block reads from the fixture again.
//
// --port 0 picks a free port; the "serve on <url>" line on stderr shows the one in use.
// Responses are sent without content encoding, so byte counts are JSON sizes.

const http = require('node:http');
const fs = require('node:fs');
const crypto = require('node:crypto');
const zlib = require('node:zlib');

function parseArgs(argv) {
  const args = { mode: argv[0], port: 18731, latency: 0, blockMs: 400 };
  for (let i = 1; i < argv.length; i += 2) {
    const [k, v] = [argv[i], argv[i + 1]];
    if (k === '--upstream') args.upstream = v.replace(/\/$/, '');
    else if (k === '--fixture') args.fixture = v;
    else if (k === '--chain') args.chain = v;
    else if (k === '--port') args.port = Number(v);
    else if (k === '--latency') args.latency = Number(v);
    else if (k === '--block-ms') args.blockMs = Number(v);
    else throw new Error(`unknown argument ${k}`);
  }
  if (args.mode !== 'record' && args.mode !== 'serve') throw new Error('mode: record | serve');
  if (!args.fixture) throw new Error('--fixture is required');
  if (args.mode === 'record' && !args.upstream) throw new Error('--upstream is required');
  return args;
}

const keyOf = (method, path, body) =>
  body
    ? `${method} ${path} ${crypto.createHash('sha1').update(body).digest('hex').slice(0, 16)}`
    : `${method} ${path}`;

function loadJson(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  const raw = fs.readFileSync(file);
  return JSON.parse((file.endsWith('.gz') ? zlib.gunzipSync(raw) : raw).toString('utf8'));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function send(res, status, body, contentType = 'application/json') {
  res.writeHead(status, {
    'content-type': contentType,
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

// A window of consecutive blocks, oldest first. The head advances with time, or on
// advance() calls when blockMs is 0.
class Chain {
  constructor(data, blockMs) {
    this.data = data;
    this.blockMs = blockMs;
    this.byHash = new Map(data.blocks.map((b, i) => [b.hash, i]));
    this.byLevel = new Map(data.blocks.map((b, i) => [b.level, i]));
    this.reset();
  }

  reset() {
    this.t0 = Date.now();
    this.advanced = 0;
  }

  advance() {
    this.advanced++;
    return this.data.blocks[this.headIndex()].level;
  }

  headIndex() {
    const moved =
      this.blockMs > 0 ? Math.floor((Date.now() - this.t0) / this.blockMs) : this.advanced;
    return Math.min((this.data.start || 0) + moved, this.data.blocks.length - 1);
  }

  // Index of a block id such as head, head~2, <hash>, <hash>~1 or <level>; undefined if unknown.
  resolve(id) {
    const [base, offset] = id.split('~');
    let i;
    if (base === 'head') i = this.headIndex();
    else if (this.byHash.has(base)) i = this.byHash.get(base);
    else if (/^\d+$/.test(base)) i = this.byLevel.get(Number(base));
    if (i === undefined) return undefined;
    // Blocks named by hash or level only exist once the head has reached them.
    if (i > this.headIndex()) return undefined;
    i -= Number(offset || 0);
    return i >= 0 ? i : undefined;
  }

  answer(path) {
    const m = /^\/chains\/main\/blocks\/([^/]+)(\/.*)?$/.exec(path.split('?')[0]);
    if (!m) return undefined;
    const i = this.resolve(m[1]);
    if (i === undefined) return /^(head|B|\d)/.test(m[1]) ? { status: 404, body: '[]' } : undefined;
    const b = this.data.blocks[i];
    const rest = m[2] || '';
    if (rest === '') return { status: 200, body: b.block };
    if (rest === '/hash') return { status: 200, body: JSON.stringify(b.hash) };
    if (rest === '/header') return { status: 200, body: b.header };
    if (rest === '/header/shell') return { status: 200, body: b.shell };
    if (rest === '/operation_hashes') return { status: 200, body: b.operationHashes };
    if (rest === '/protocols') return { status: 200, body: b.protocols };
    // Anything else about the block (constants, metadata...) comes from the static fixture.
    return { rewrite: `/chains/main/blocks/head${rest}` };
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const fixture = loadJson(args.fixture, { meta: {}, entries: {} });
  const chain = args.chain ? new Chain(loadJson(args.chain), args.blockMs) : undefined;
  const misses = new Map();
  let chainActive = false;
  let pinned;

  if (args.mode === 'record') {
    if (fixture.meta.head) pinned = fixture.meta.head.hash;
    else {
      const head = await fetch(`${args.upstream}/chains/main/blocks/head/header`).then((r) =>
        r.json()
      );
      pinned = head.hash;
      fixture.meta = {
        upstream: args.upstream,
        recorded: new Date().toISOString(),
        head: { hash: head.hash, level: head.level },
      };
    }
    console.error(`recording at ${pinned}`);
  }

  const save = () => {
    const json = JSON.stringify(fixture, null, 1) + '\n';
    fs.writeFileSync(args.fixture, args.fixture.endsWith('.gz') ? zlib.gzipSync(json) : json);
  };

  const server = http.createServer(async (req, res) => {
    const body = req.method === 'GET' ? '' : await readBody(req);
    let path = req.url;

    if (path.startsWith('/__bench/reset')) {
      // Block reads come from the chain window only for runs that ask for it.
      chainActive = path.endsWith('?chain=1');
      chain?.reset();
      misses.clear();
      return send(res, 200, '{}');
    }
    if (path === '/__bench/advance') {
      if (!chain || chain.blockMs > 0) return send(res, 409, '{"error":"needs --block-ms 0"}');
      return send(res, 200, JSON.stringify({ level: chain.advance() }));
    }
    if (path === '/__bench/misses') return send(res, 200, JSON.stringify([...misses.entries()]));
    if (path === '/__bench/chain') {
      if (!chain) return send(res, 404, '{}');
      const { operation, blocks, start = 0 } = chain.data;
      return send(res, 200, JSON.stringify({ ...operation, headLevel: blocks[start].level }));
    }

    if (args.latency > 0) await new Promise((r) => setTimeout(r, args.latency));

    if (chain && chainActive) {
      const answer = chain.answer(path);
      if (answer && answer.rewrite) path = answer.rewrite;
      else if (answer) return send(res, answer.status, answer.body);
    }

    const key = keyOf(req.method, path, body);
    const hit = fixture.entries[key];
    if (hit) return send(res, hit.status, hit.body, hit.contentType);

    if (args.mode === 'serve') {
      if (!misses.has(key)) console.error(`not recorded: ${key}${body ? `\n${body}` : ''}`);
      misses.set(key, (misses.get(key) || 0) + 1);
      return send(res, 599, JSON.stringify({ error: `not recorded: ${key}` }));
    }

    const upstreamPath = path.replace(/\/blocks\/head(?=[~/?]|$)/, `/blocks/${pinned}`);
    try {
      const r = await fetch(args.upstream + upstreamPath, {
        method: req.method,
        headers: body ? { 'content-type': 'application/json' } : undefined,
        body: body || undefined,
      });
      const text = await r.text();
      const contentType = r.headers.get('content-type') || 'application/json';
      fixture.entries[key] = { status: r.status, contentType, body: text };
      save();
      send(res, r.status, text, contentType);
    } catch (e) {
      console.error('recording failed: %s', key, e);
      send(res, 502, '{"error":"recording failed, see the server log"}');
    }
  });

  server.listen(args.port, '127.0.0.1', () => {
    console.error(`${args.mode} on http://127.0.0.1:${server.address().port}`);
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

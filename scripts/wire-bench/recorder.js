'use strict';
// Records every HTTP request made through Node's built-in fetch (undici), which is what
// @taquito/http-utils uses. Data comes from undici's diagnostics channels, so the code
// under test is not wrapped or patched.
//
// Per request: method, origin, path, path template, request bytes (request line or
// pseudo-headers + headers + body, as undici serialises them before HTTP/2 HPACK),
// response header bytes, response body bytes as received (before content decoding),
// decoded body bytes, content-encoding, status, protocol, start/end time.

const dc = require('node:diagnostics_channel');
const zlib = require('node:zlib');
const { performance } = require('node:perf_hooks');

const ADDRESS = /(?:KT1|tz1|tz2|tz3|tz4|sr1)[1-9A-HJ-NP-Za-km-z]{33}/g;
const BLOCK_HASH = /\bB[1-9A-HJ-NP-Za-km-z]{50}\b/g;
const OP_HASH = /\bo[1-9A-HJ-NP-Za-km-z]{50}\b/g;
const EXPR = /\bexpr[1-9A-HJ-NP-Za-km-z]{50}\b/g;

/** Collapse ids in an RPC path so identical endpoints aggregate together. */
function pathTemplate(path) {
  const [p] = path.split('?');
  return p
    .replace(ADDRESS, '{addr}')
    .replace(BLOCK_HASH, '{block}')
    .replace(OP_HASH, '{op}')
    .replace(EXPR, '{expr}')
    .replace(/\/blocks\/(head|\{block\}|\d+)(~\d+)?(?=\/|$)/, (_m, b, off) =>
      b === 'head' && !off ? '/blocks/head' : b === 'head' ? '/blocks/head~N' : '/blocks/{block}'
    )
    .replace(/\/big_maps\/\d+/, '/big_maps/{id}')
    .replace(/\/sapling\/\d+/, '/sapling/{id}')
    .replace(/\/operations\/\d+(\/\d+)?/, (_m, idx) =>
      idx ? '/operations/{i}/{j}' : '/operations/{i}'
    );
}

function headerBytes(headers) {
  if (!headers) return 0;
  if (Array.isArray(headers)) {
    // HTTP/1.1: flat [name, value, name, value] array of Buffers
    let n = 0;
    for (let i = 0; i + 1 < headers.length; i += 2) {
      n += headers[i].length + 2 + headers[i + 1].length + 2;
    }
    return n;
  }
  let n = 0;
  for (const [k, v] of Object.entries(headers)) {
    for (const value of Array.isArray(v) ? v : [v]) n += k.length + 2 + String(value).length + 2;
  }
  return n;
}

function headerValue(headers, name) {
  if (!headers) return undefined;
  if (Array.isArray(headers)) {
    for (let i = 0; i + 1 < headers.length; i += 2) {
      if (headers[i].toString('latin1').toLowerCase() === name)
        return headers[i + 1].toString('latin1');
    }
    return undefined;
  }
  const v = headers[name];
  return Array.isArray(v) ? v.join(', ') : v;
}

function decodedLength(encoding, chunks) {
  const buf = Buffer.concat(chunks);
  const enc = (encoding || '').trim().toLowerCase();
  try {
    if (enc === '' || enc === 'identity') return buf.length;
    if (enc === 'gzip' || enc === 'x-gzip') return zlib.gunzipSync(buf).length;
    if (enc === 'deflate') return zlib.inflateSync(buf).length;
    if (enc === 'br') return zlib.brotliDecompressSync(buf).length;
    if (enc === 'zstd' && typeof zlib.zstdDecompressSync === 'function')
      return zlib.zstdDecompressSync(buf).length;
  } catch {
    return -1;
  }
  return -1;
}

function bodyBytes(body) {
  if (body == null) return 0;
  if (typeof body === 'string') return Buffer.byteLength(body);
  if (body.byteLength !== undefined) return body.byteLength;
  return 0;
}

class Recorder {
  constructor() {
    this.records = [];
    this.active = false;
    this.inflight = new Map();
    this.t0 = 0;
    this._subs = [];
    // Every socket undici opens, to read transport-level byte counters (h2 frames incl. HPACK).
    this.sockets = new Set();
    this.socketBase = { read: 0, written: 0 };
    const sub = (name, fn) => {
      dc.subscribe(name, fn);
      this._subs.push([name, fn]);
    };
    sub('undici:client:connected', ({ socket }) => {
      if (socket) this.sockets.add(socket);
    });
    sub('undici:request:create', ({ request }) => {
      if (!this.active) return;
      this.inflight.set(request, {
        method: request.method,
        origin: String(request.origin),
        path: request.path,
        template: pathTemplate(request.path),
        reqHeaderBytes: 0,
        reqBodyBytes: bodyBytes(request.body),
        respHeaderBytes: 0,
        respWireBytes: 0,
        respDecodedBytes: 0,
        contentEncoding: undefined,
        status: 0,
        protocol: undefined,
        start: performance.now() - this.t0,
        end: undefined,
        chunks: [],
      });
    });
    sub('undici:client:sendHeaders', ({ request, headers, socket }) => {
      const r = this.inflight.get(request);
      if (!r) return;
      r.reqHeaderBytes = Buffer.byteLength(headers);
      r.protocol = socket && socket.alpnProtocol ? socket.alpnProtocol : 'http/1.1';
    });
    sub('undici:request:headers', ({ request, response }) => {
      const r = this.inflight.get(request);
      if (!r) return;
      r.status = response.statusCode;
      // status line ("HTTP/1.1 200 OK\r\n") + headers + blank line
      r.respHeaderBytes = 17 + headerBytes(response.headers) + 2;
      r.contentEncoding = headerValue(response.headers, 'content-encoding');
    });
    sub('undici:request:bodyChunkReceived', ({ request, chunk }) => {
      const r = this.inflight.get(request);
      if (!r) return;
      r.respWireBytes += chunk.length;
      if (r.contentEncoding) r.chunks.push(Buffer.from(chunk));
    });
    const finish = (request, error) => {
      const r = this.inflight.get(request);
      if (!r) return;
      this.inflight.delete(request);
      r.end = performance.now() - this.t0;
      r.respDecodedBytes = r.contentEncoding
        ? decodedLength(r.contentEncoding, r.chunks)
        : r.respWireBytes;
      delete r.chunks;
      if (error) r.error = String(error && error.message ? error.message : error);
      this.records.push(r);
    };
    sub('undici:request:trailers', ({ request }) => finish(request));
    sub('undici:request:error', ({ request, error }) => finish(request, error));
  }

  socketBytes() {
    let read = 0;
    let written = 0;
    for (const s of this.sockets) {
      read += s.bytesRead || 0;
      written += s.bytesWritten || 0;
    }
    return { read, written };
  }

  start() {
    this.socketBase = this.socketBytes();
    this.records = [];
    this.inflight.clear();
    this.t0 = performance.now();
    this.active = true;
  }

  /** Stop recording; requests still in flight are returned with end = undefined. */
  stop() {
    this.active = false;
    for (const [request] of this.inflight) {
      const r = this.inflight.get(request);
      this.inflight.delete(request);
      delete r.chunks;
      r.error = r.error || 'unfinished';
      this.records.push(r);
    }
    const out = this.records.sort((a, b) => a.start - b.start);
    this.records = [];
    const now = this.socketBytes();
    this.lastSocket = {
      read: now.read - this.socketBase.read,
      written: now.written - this.socketBase.written,
    };
    return out;
  }

  close() {
    for (const [name, fn] of this._subs) dc.unsubscribe(name, fn);
    this._subs = [];
  }
}

/**
 * Dependency depth: a request depends on every request that finished before it started.
 * The longest such chain is the number of sequential round trips.
 */
function roundTrips(records) {
  const depth = [];
  let max = 0;
  for (let i = 0; i < records.length; i++) {
    let d = 1;
    for (let j = 0; j < i; j++) {
      if (records[j].end !== undefined && records[j].end <= records[i].start)
        d = Math.max(d, depth[j] + 1);
    }
    depth.push(d);
    max = Math.max(max, d);
  }
  return max;
}

function summarise(records) {
  const s = {
    requests: records.length,
    roundTrips: roundTrips(records),
    bytesUp: 0,
    bytesDownWire: 0,
    bytesDownDecoded: 0,
    bodyDownWire: 0,
    errors: 0,
  };
  for (const r of records) {
    s.bytesUp += r.reqHeaderBytes + r.reqBodyBytes;
    s.bytesDownWire += r.respHeaderBytes + r.respWireBytes;
    s.bytesDownDecoded += r.respHeaderBytes + r.respDecodedBytes;
    s.bodyDownWire += r.respWireBytes;
    if (r.error || r.status >= 400) s.errors++;
  }
  s.bytesTotal = s.bytesUp + s.bytesDownWire;
  return s;
}

module.exports = { Recorder, pathTemplate, roundTrips, summarise };

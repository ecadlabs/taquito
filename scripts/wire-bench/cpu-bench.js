#!/usr/bin/env node
'use strict';
// CPU micro-benchmarks for local work done around RPC calls: forging, Michelson encoding,
// parsing and packing, and signing.
//
//   node scripts/wire-bench/cpu-bench.js [--root <checkout>] [--rounds 7] [--ms 300] [--out file.json]
//
// Each case runs for about --ms milliseconds per round after a warm-up round; the result is
// operations per second, median and min-max over rounds.

const path = require('node:path');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const { performance } = require('node:perf_hooks');

const args = { root: path.resolve(__dirname, '..', '..'), rounds: 7, ms: 300 };
for (let i = 2; i < process.argv.length; i += 2) {
  const [k, v] = [process.argv[i], process.argv[i + 1]];
  if (k === '--root') args.root = path.resolve(v);
  else if (k === '--rounds') args.rounds = Number(v);
  else if (k === '--ms') args.ms = Number(v);
  else if (k === '--out') args.out = v;
  else if (k === '--only') args.only = v;
  else throw new Error(`unknown argument ${k}`);
}

const req = createRequire(path.join(args.root, 'package.json'));
const { LocalForger, ProtocolsHash } = req('@taquito/local-forging');
const { Schema, ParameterSchema } = req('@taquito/michelson-encoder');
const { Parser, packDataBytes, unpackData, emitMicheline } = req('@taquito/michel-codec');
const { InMemorySigner } = req('@taquito/signer');
const { b58Encode, b58DecodeAndCheckPrefix, PrefixV2, encodeExpr } = req('@taquito/utils');

const script = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'fixtures', 'fa2-script.json'), 'utf8')
);
const source = 'tz1TnEtqDV9mZyts2pfMy6Jw1BTPs4LMjL8M';
const fa2 = 'KT1K1PkGpfnQJxB8t5NhDJ9CCaUkZKyrdu6N';
const branch = 'BLCYgYGiuvkVLpUyYdj8wvxq7qz7g3mp9qARtHdv5u2dFnMizK5';

const forger = new LocalForger(ProtocolsHash.PtUSHuaiA2 ?? Object.values(ProtocolsHash).pop());
const parameterSchema = ParameterSchema.fromRPCResponse({ script });
const updateOperators = parameterSchema.EncodeObject({
  update_operators: [{ add_operator: { owner: source, operator: fa2, token_id: 0 } }],
});
const transfer = {
  kind: 'transaction',
  source,
  fee: '400',
  counter: '1000',
  gas_limit: '1500',
  storage_limit: '0',
  amount: '1',
  destination: 'tz1bwsEWCwSEXdRvnJxvegQZKeX5dj6oKEys',
};
const call = {
  ...transfer,
  amount: '0',
  destination: fa2,
  parameters: { entrypoint: 'update_operators', value: updateOperators.value ?? updateOperators },
};
const batch5 = Array.from({ length: 5 }, (_, i) => ({ ...call, counter: String(1000 + i) }));

const cases = {};
const add = (name, fn) => (cases[name] = fn);

let forgedCall;
add('local-forging: forge transfer', () => forger.forge({ branch, contents: [transfer] }));
add(
  'local-forging: forge FA2 call',
  async () => (forgedCall = await forger.forge({ branch, contents: [call] }))
);
add('local-forging: forge batch of 5 calls', () => forger.forge({ branch, contents: batch5 }));
add('local-forging: parse FA2 call', async () =>
  forger.parse(forgedCall ?? (forgedCall = await forger.forge({ branch, contents: [call] })))
);

add('michelson-encoder: Schema.fromRPCResponse (FA2)', () => Schema.fromRPCResponse({ script }));
const storageSchema = Schema.fromRPCResponse({ script });
add('michelson-encoder: Execute storage (FA2)', () => storageSchema.Execute(script.storage));
add('michelson-encoder: ParameterSchema.fromRPCResponse (FA2)', () =>
  ParameterSchema.fromRPCResponse({ script })
);
add('michelson-encoder: encode update_operators', () =>
  parameterSchema.EncodeObject({
    update_operators: [{ add_operator: { owner: source, operator: fa2, token_id: 0 } }],
  })
);
const ledgerKeyType = { prim: 'pair', args: [{ prim: 'address' }, { prim: 'nat' }] };

const michelsonText = emitMicheline(script.code);
add('michel-codec: parse script text (FA2)', () => new Parser().parseScript(michelsonText));
add('michel-codec: parse JSON (FA2)', () => new Parser().parseJSON(script.code));
const keyValue = { prim: 'Pair', args: [{ string: source }, { int: '0' }] };
add('michel-codec: pack big map key', () => packDataBytes(keyValue, ledgerKeyType));
const packed = packDataBytes(keyValue, ledgerKeyType).bytes;
add('michel-codec: unpack big map key', () =>
  unpackData(Uint8Array.from(Buffer.from(packed, 'hex')), ledgerKeyType)
);
add('utils: encodeExpr (script expr hash)', () => encodeExpr(packed));
add('utils: b58 decode+encode address', () => {
  const [bytes] = b58DecodeAndCheckPrefix(source, [PrefixV2.Ed25519PublicKeyHash]);
  return b58Encode(bytes, PrefixV2.Ed25519PublicKeyHash);
});

const signers = {};
const op = '03' + 'ab'.repeat(120);
const secret = {
  ed25519: 'edsk3QoqBuvdamxouPhin7swCvkQNgq4jP5KZPbwWNnwdZpSpJiEbq',
  secp256k1: 'spsk2rBDDeUqakQ42nBHDGQTtP3GErb6AahHPwF9bhca3Q5KA5HESE',
  p256: 'p2sk2obfVMEuPUnadAConLWk7Tf4Dt3n4svSgJwrgpamRqJXvaYcg1',
};
for (const [curve, sk] of Object.entries(secret)) {
  try {
    signers[curve] = new InMemorySigner(sk);
    add(`signer: sign ${curve}`, () => signers[curve].sign(op));
  } catch (e) {
    console.error(`skip ${curve}: ${e.message}`);
  }
}

async function measure(fn) {
  const rounds = [];
  for (let r = 0; r <= args.rounds; r++) {
    let n = 0;
    const t0 = performance.now();
    let t = t0;
    while (t - t0 < args.ms) {
      await fn();
      n++;
      if ((n & 7) === 0) t = performance.now();
    }
    t = performance.now();
    if (r > 0) rounds.push((n * 1000) / (t - t0)); // round 0 is warm-up
  }
  rounds.sort((a, b) => a - b);
  return { median: rounds[rounds.length >> 1], min: rounds[0], max: rounds[rounds.length - 1] };
}

(async () => {
  const out = {
    root: args.root,
    node: process.version,
    date: new Date().toISOString(),
    results: {},
  };
  for (const [name, fn] of Object.entries(cases)) {
    if (args.only && !name.includes(args.only)) continue;
    const r = await measure(fn);
    out.results[name] = r;
    console.error(
      `${name.padEnd(58)} ${r.median.toFixed(0).padStart(9)} op/s (${r.min.toFixed(0)}-${r.max.toFixed(0)})`
    );
  }
  if (args.out) fs.writeFileSync(args.out, JSON.stringify(out, null, 1));
})().catch((e) => {
  console.error(e);
  process.exit(1);
});

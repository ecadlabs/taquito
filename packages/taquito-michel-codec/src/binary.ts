import { BytesLiteral, Expr, IntLiteral, Prim } from './micheline';
import {
  MichelsonTypeID,
  MichelsonDataID,
  MichelsonSectionID,
  MichelsonInstructionID,
  MichelsonData,
  MichelsonType,
  MichelsonInstruction,
} from './michelson-types';
import { MichelineParseError } from './micheline-parser';
import {
  assertDataListIfAny,
  assertMichelsonData,
  assertMichelsonInstruction,
} from './michelson-validator';
import {
  checkDecodeTezosID,
  encodeTezosID,
  hexBytes,
  isPairData,
  isPairType,
  MichelsonTypeError,
  parseBytes,
  parseDate,
  parseHex,
  unpackComb,
} from './utils';

type PrimID =
  | MichelsonTypeID
  | MichelsonDataID
  | MichelsonSectionID
  | MichelsonInstructionID
  | 'Elt'
  | 'constant';

// The order is important!
// The position represent the encoding value.
const primitives: PrimID[] = [
  'parameter',
  'storage',
  'code',
  'False',
  'Elt',
  'Left',
  'None',
  'Pair',
  'Right',
  'Some',
  'True',
  'Unit',
  'PACK',
  'UNPACK',
  'BLAKE2B',
  'SHA256',
  'SHA512',
  'ABS',
  'ADD',
  'AMOUNT',
  'AND',
  'BALANCE',
  'CAR',
  'CDR',
  'CHECK_SIGNATURE',
  'COMPARE',
  'CONCAT',
  'CONS',
  'CREATE_ACCOUNT',
  'CREATE_CONTRACT',
  'IMPLICIT_ACCOUNT',
  'DIP',
  'DROP',
  'DUP',
  'EDIV',
  'EMPTY_MAP',
  'EMPTY_SET',
  'EQ',
  'EXEC',
  'FAILWITH',
  'GE',
  'GET',
  'GT',
  'HASH_KEY',
  'IF',
  'IF_CONS',
  'IF_LEFT',
  'IF_NONE',
  'INT',
  'LAMBDA',
  'LE',
  'LEFT',
  'LOOP',
  'LSL',
  'LSR',
  'LT',
  'MAP',
  'MEM',
  'MUL',
  'NEG',
  'NEQ',
  'NIL',
  'NONE',
  'NOT',
  'NOW',
  'OR',
  'PAIR',
  'PUSH',
  'RIGHT',
  'SIZE',
  'SOME',
  'SOURCE',
  'SENDER',
  'SELF',
  'STEPS_TO_QUOTA',
  'SUB',
  'SWAP',
  'TRANSFER_TOKENS',
  'SET_DELEGATE',
  'UNIT',
  'UPDATE',
  'XOR',
  'ITER',
  'LOOP_LEFT',
  'ADDRESS',
  'CONTRACT',
  'ISNAT',
  'CAST',
  'RENAME',
  'bool',
  'contract',
  'int',
  'key',
  'key_hash',
  'lambda',
  'list',
  'map',
  'big_map',
  'nat',
  'option',
  'or',
  'pair',
  'set',
  'signature',
  'string',
  'bytes',
  'mutez',
  'timestamp',
  'unit',
  'operation',
  'address',
  'SLICE',
  'DIG',
  'DUG',
  'EMPTY_BIG_MAP',
  'APPLY',
  'chain_id',
  'CHAIN_ID',
  'LEVEL',
  'SELF_ADDRESS',
  'never',
  'NEVER',
  'UNPAIR',
  'VOTING_POWER',
  'TOTAL_VOTING_POWER',
  'KECCAK',
  'SHA3',
  'PAIRING_CHECK',
  'bls12_381_g1',
  'bls12_381_g2',
  'bls12_381_fr',
  'sapling_state',
  'sapling_transaction_deprecated',
  'SAPLING_EMPTY_STATE',
  'SAPLING_VERIFY_UPDATE',
  'ticket',
  'TICKET_DEPRECATED',
  'READ_TICKET',
  'SPLIT_TICKET',
  'JOIN_TICKETS',
  'GET_AND_UPDATE',
  'chest',
  'chest_key',
  'OPEN_CHEST',
  'VIEW',
  'view',
  'constant',
  'SUB_MUTEZ',
  'tx_rollup_l2_address',
  'MIN_BLOCK_TIME',
  'sapling_transaction',
  'EMIT',
  'Lambda_rec',
  'LAMBDA_REC',
  'TICKET',
  'BYTES',
  'NAT',
  'Ticket',
  'IS_IMPLICIT_ACCOUNT',
  'INDEX_ADDRESS',
  'GET_ADDRESS_INDEX',
];

const primTags = new Map<string, number>(primitives.map((prim, index) => [prim, index]));

enum Tag {
  Int = 0,
  String = 1,
  Sequence = 2,
  Prim0 = 3,
  Prim0Annot = 4,
  Prim1 = 5,
  Prim1Annot = 6,
  Prim2 = 7,
  Prim2Annot = 8,
  Prim = 9,
  Bytes = 10,
}
const MAX_UINT32 = 0xffffffff;
// Created on first use so that importing the module works where TextEncoder is missing.
let utf8Encoder: TextEncoder | undefined;
let utf8Decoder: TextDecoder | undefined;

function encodeUtf8(value: string): Uint8Array {
  utf8Encoder ??= new TextEncoder();
  return utf8Encoder.encode(value);
}

// Spreading more arguments than this into `push` risks the engine's argument limit
// (about 130,000 on V8). Below it, a native spread is faster than a per-byte loop.
const MAX_SPREAD = 8192;

/**
 * Append-only byte list. Length-prefixed blocks are written in place: reserve the 4-byte
 * prefix, write the payload, then patch the prefix. Nothing is copied into a parent writer.
 */
class Writer {
  public readonly buffer: number[] = [];

  get length(): number {
    return this.buffer.length;
  }

  /**
   * Appends the low 8 bits of each value. Values are bytes except for a `bytes` literal that
   * `parseHex` reads leniently (`'-f'` is -15), which packs as before (`0xf1`).
   */
  writeBytes(val: ArrayLike<number>) {
    if (Array.isArray(val) && val.length <= MAX_SPREAD) {
      const start = this.buffer.length;
      this.buffer.push(...val);
      for (let i = start; i < this.buffer.length; i++) {
        this.buffer[i] &= 0xff;
      }
      return;
    }
    for (let i = 0; i < val.length; i++) {
      this.buffer.push(val[i] & 0xff);
    }
  }

  writeUint8(val: number) {
    this.buffer.push(val & 0xff);
  }

  writeUint32(val: number) {
    const at = this.buffer.length;
    this.buffer.push(0, 0, 0, 0);
    this.setUint32(at, val);
  }

  /** Reserves a 4-byte length prefix and returns its offset for {@link endLengthPrefix}. */
  beginLengthPrefix(): number {
    const at = this.buffer.length;
    this.buffer.push(0, 0, 0, 0);
    return at;
  }

  /** Writes the number of bytes written since {@link beginLengthPrefix} returned `at`. */
  endLengthPrefix(at: number) {
    this.setUint32(at, this.buffer.length - at - 4);
  }

  private setUint32(at: number, val: number) {
    if (!Number.isInteger(val) || val < 0 || val > MAX_UINT32) {
      throw new RangeError(`length does not fit in an unsigned 32-bit integer: ${val}`);
    }
    this.buffer[at] = val >>> 24;
    this.buffer[at + 1] = (val >>> 16) & 0xff;
    this.buffer[at + 2] = (val >>> 8) & 0xff;
    this.buffer[at + 3] = val & 0xff;
  }
}

const boundsErr = new Error('bounds out of range');
class Reader {
  constructor(
    private buffer: number[] | Uint8Array,
    private idx: number = 0,
    private cap: number = buffer.length
  ) {}

  /** Remaining length */
  get length(): number {
    return this.cap - this.idx;
  }

  readBytes(len: number): number[] | Uint8Array {
    if (this.cap - this.idx < len) {
      throw boundsErr;
    }
    const ret = this.buffer.slice(this.idx, this.idx + len);
    this.idx += len;
    return ret;
  }

  reader(len: number): Reader {
    if (this.cap - this.idx < len) {
      throw boundsErr;
    }
    const ret = new Reader(this.buffer, this.idx, this.idx + len);
    this.idx += len;
    return ret;
  }

  readUint8(): number {
    if (this.cap - this.idx < 1) {
      throw boundsErr;
    }
    return this.buffer[this.idx++] >>> 0;
  }

  readUint16(): number {
    if (this.cap - this.idx < 2) {
      throw boundsErr;
    }
    const x0 = this.buffer[this.idx++];
    const x1 = this.buffer[this.idx++];
    return ((x0 << 8) | x1) >>> 0;
  }

  readUint32(): number {
    if (this.cap - this.idx < 4) {
      throw boundsErr;
    }
    const x0 = this.buffer[this.idx++];
    const x1 = this.buffer[this.idx++];
    const x2 = this.buffer[this.idx++];
    const x3 = this.buffer[this.idx++];
    return ((x0 << 24) | (x1 << 16) | (x2 << 8) | x3) >>> 0;
  }

  readInt8(): number {
    if (this.cap - this.idx < 1) {
      throw boundsErr;
    }
    const x = this.buffer[this.idx++];
    return (x << 24) >> 24;
  }

  readInt16(): number {
    if (this.cap - this.idx < 2) {
      throw boundsErr;
    }
    const x0 = this.buffer[this.idx++];
    const x1 = this.buffer[this.idx++];
    return (((x0 << 8) | x1) << 16) >> 16;
  }

  readInt32(): number {
    if (this.cap - this.idx < 4) {
      throw boundsErr;
    }
    const x0 = this.buffer[this.idx++];
    const x1 = this.buffer[this.idx++];
    const x2 = this.buffer[this.idx++];
    const x3 = this.buffer[this.idx++];
    return (x0 << 24) | (x1 << 16) | (x2 << 8) | x3;
  }
}

enum ContractID {
  Implicit = 0,
  Originated = 1,
  TxRollup = 2,
  SmartRollup = 3,
  ZkRollup = 4,
}

enum PublicKeyHashID {
  ED25519 = 0,
  SECP256K1 = 1,
  P256 = 2,
  BLS12_381 = 3,
  MLDSA44 = 4,
}

type AddressType =
  | 'ED25519PublicKeyHash'
  | 'SECP256K1PublicKeyHash'
  | 'P256PublicKeyHash'
  | 'BLS12_381PublicKeyHash'
  | 'MLDSA44PublicKeyHash'
  | 'ContractHash'
  | 'RollupAddress'
  | 'SmartRollupAddress'
  | 'ZkRollupAddress';

export interface Address {
  type: AddressType;
  hash: number[] | Uint8Array;
  entryPoint?: string;
}

function readPublicKeyHash(rd: Reader): Address {
  let type: AddressType;
  const tag = rd.readUint8();
  switch (tag) {
    case PublicKeyHashID.ED25519:
      type = 'ED25519PublicKeyHash';
      break;
    case PublicKeyHashID.SECP256K1:
      type = 'SECP256K1PublicKeyHash';
      break;
    case PublicKeyHashID.P256:
      type = 'P256PublicKeyHash';
      break;
    case PublicKeyHashID.BLS12_381:
      type = 'BLS12_381PublicKeyHash';
      break;
    case PublicKeyHashID.MLDSA44:
      type = 'MLDSA44PublicKeyHash';
      break;
    default:
      throw new Error(`unknown public key hash tag: ${tag}`);
  }
  return { type, hash: rd.readBytes(20) };
}

function decodeUtf8(bytes: number[] | Uint8Array): string {
  utf8Decoder ??= new TextDecoder();
  return utf8Decoder.decode(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
}

function readAddress(rd: Reader): Address {
  let address: Address;
  const tag = rd.readUint8();
  switch (tag) {
    case ContractID.Implicit:
      address = readPublicKeyHash(rd);
      break;

    case ContractID.Originated:
    case ContractID.TxRollup:
    case ContractID.SmartRollup:
    case ContractID.ZkRollup:
      address = {
        type:
          tag === ContractID.Originated
            ? 'ContractHash'
            : tag === ContractID.TxRollup
              ? 'RollupAddress'
              : tag === ContractID.SmartRollup
                ? 'SmartRollupAddress'
                : 'ZkRollupAddress',
        hash: rd.readBytes(20),
      };
      rd.readUint8(); // padding
      break;

    default:
      throw new Error(`unknown address tag: ${tag}`);
  }

  if (rd.length !== 0) {
    if (rd.length > 31) {
      throw new Error(`entrypoint name too long: ${rd.length}`);
    }
    // entry point
    address.entryPoint = decodeUtf8(rd.readBytes(rd.length));
    if (address.entryPoint === 'default') {
      throw new Error('explicit default entrypoint is forbidden in binary address');
    }
  }
  return address;
}

function writePublicKeyHash(a: Address, w: Writer): void {
  let tag: PublicKeyHashID;
  switch (a.type) {
    case 'ED25519PublicKeyHash':
      tag = PublicKeyHashID.ED25519;
      break;
    case 'SECP256K1PublicKeyHash':
      tag = PublicKeyHashID.SECP256K1;
      break;
    case 'P256PublicKeyHash':
      tag = PublicKeyHashID.P256;
      break;
    case 'BLS12_381PublicKeyHash':
      tag = PublicKeyHashID.BLS12_381;
      break;
    case 'MLDSA44PublicKeyHash':
      tag = PublicKeyHashID.MLDSA44;
      break;
    default:
      throw new Error(`unexpected address type: ${a.type}`);
  }
  w.writeUint8(tag);
  w.writeBytes(a.hash);
}

function writeAddress(a: Address, w: Writer): void {
  if (
    a.type === 'ContractHash' ||
    a.type === 'RollupAddress' ||
    a.type === 'SmartRollupAddress' ||
    a.type === 'ZkRollupAddress'
  ) {
    const tag =
      a.type === 'ContractHash'
        ? ContractID.Originated
        : a.type === 'RollupAddress'
          ? ContractID.TxRollup
          : a.type === 'SmartRollupAddress'
            ? ContractID.SmartRollup
            : ContractID.ZkRollup;
    w.writeUint8(tag);
    w.writeBytes(a.hash);
    w.writeUint8(0);
  } else {
    w.writeUint8(ContractID.Implicit);
    writePublicKeyHash(a, w);
  }

  if (a.entryPoint !== undefined && a.entryPoint !== '' && a.entryPoint !== 'default') {
    const bytes = encodeUtf8(a.entryPoint);
    if (bytes.length > 31) {
      throw new Error(`entrypoint name too long: ${a.entryPoint}`);
    }
    w.writeBytes(bytes);
  }
}

enum PublicKeyID {
  ED25519 = 0,
  SECP256K1 = 1,
  P256 = 2,
  BLS12_381 = 3,
  MLDSA44 = 4,
}

export type PublicKeyType =
  | 'ED25519PublicKey'
  | 'SECP256K1PublicKey'
  | 'P256PublicKey'
  | 'BLS12_381PublicKey'
  | 'MLDSA44PublicKey';
export interface PublicKey {
  type: PublicKeyType;
  publicKey: number[] | Uint8Array;
}

function readPublicKey(rd: Reader): PublicKey {
  let ln: number;
  let type: PublicKeyType;
  const tag = rd.readUint8();
  switch (tag) {
    case PublicKeyID.ED25519:
      type = 'ED25519PublicKey';
      ln = 32;
      break;
    case PublicKeyID.SECP256K1:
      type = 'SECP256K1PublicKey';
      ln = 33;
      break;
    case PublicKeyID.P256:
      type = 'P256PublicKey';
      ln = 33;
      break;
    case PublicKeyID.BLS12_381:
      type = 'BLS12_381PublicKey';
      ln = 48;
      break;
    case PublicKeyID.MLDSA44:
      type = 'MLDSA44PublicKey';
      ln = 1312;
      break;
    default:
      throw new Error(`unknown public key tag: ${tag}`);
  }
  return { type, publicKey: rd.readBytes(ln) };
}

function writePublicKey(pk: PublicKey, w: Writer): void {
  let tag: PublicKeyID;
  switch (pk.type) {
    case 'ED25519PublicKey':
      tag = PublicKeyID.ED25519;
      break;
    case 'SECP256K1PublicKey':
      tag = PublicKeyID.SECP256K1;
      break;
    case 'P256PublicKey':
      tag = PublicKeyID.P256;
      break;
    case 'BLS12_381PublicKey':
      tag = PublicKeyID.BLS12_381;
      break;
    case 'MLDSA44PublicKey':
      tag = PublicKeyID.MLDSA44;
      break;
    default:
      throw new Error(`unexpected public key type: ${pk.type}`);
  }
  w.writeUint8(tag);
  w.writeBytes(pk.publicKey);
}

type WriteTransformFunc = (e: Expr) => [Expr, IterableIterator<WriteTransformFunc>];

function writeExpr(expr: Expr, wr: Writer, tf: WriteTransformFunc): void {
  const [e, args] = tf(expr);

  if (Array.isArray(e)) {
    wr.writeUint8(Tag.Sequence);
    const prefix = wr.beginLengthPrefix();
    for (const v of e) {
      const a = args.next();
      if (a.done) {
        throw new Error('REPORT ME: iterator is done');
      }
      writeExpr(v, wr, a.value);
    }
    wr.endLengthPrefix(prefix);
    return;
  }

  if ('string' in e) {
    const bytes = encodeUtf8(e.string);
    wr.writeUint8(Tag.String);
    wr.writeUint32(bytes.length);
    wr.writeBytes(bytes);
    return;
  }

  if ('int' in e) {
    wr.writeUint8(Tag.Int);
    let val = BigInt(e.int);
    const sign = val < 0;
    if (sign) {
      val = -val;
    }
    let i = 0;
    do {
      const bits = i === 0 ? BigInt(6) : BigInt(7);
      let byte = val & ((BigInt(1) << bits) - BigInt(1));
      val >>= bits;
      if (val) {
        byte |= BigInt(0x80);
      }
      if (i === 0 && sign) {
        byte |= BigInt(0x40);
      }
      wr.writeUint8(Number(byte));
      i++;
    } while (val);
    return;
  }

  if ('bytes' in e) {
    const bytes = parseHex(e.bytes);
    wr.writeUint8(Tag.Bytes);
    wr.writeUint32(bytes.length);
    wr.writeBytes(bytes);
    return;
  }

  const prim = primTags.get(e.prim);
  if (prim === undefined) {
    throw new TypeError(`Can't encode primary: ${e.prim}`);
  }

  const tag =
    (e.args?.length || 0) < 3
      ? Tag.Prim0 +
        (e.args?.length || 0) * 2 +
        (e.annots === undefined || e.annots.length === 0 ? 0 : 1)
      : Tag.Prim;

  wr.writeUint8(tag);
  wr.writeUint8(prim);

  if (e.args !== undefined) {
    if (e.args.length < 3) {
      for (const v of e.args) {
        const a = args.next();
        if (a.done) {
          throw new Error('REPORT ME: iterator is done');
        }
        writeExpr(v, wr, a.value);
      }
    } else {
      const prefix = wr.beginLengthPrefix();
      for (const v of e.args) {
        const a = args.next();
        if (a.done) {
          throw new Error('REPORT ME: iterator is done');
        }
        writeExpr(v, wr, a.value);
      }
      wr.endLengthPrefix(prefix);
    }
  }

  if (e.annots !== undefined && e.annots.length !== 0) {
    const bytes = encodeUtf8(e.annots.join(' '));
    wr.writeUint32(bytes.length);
    wr.writeBytes(bytes);
  } else if (e.args !== undefined && e.args.length >= 3) {
    wr.writeUint32(0);
  }
}

type ReadTransformFuncs = [(e: Expr) => IterableIterator<ReadTransformFuncs>, (e: Expr) => Expr];

/**
 * Deepest level below the root at which {@link readExpr} reads a node. Each level is one
 * recursive call, and Node.js 24 runs out of stack at about 1,800 levels. A pair comb of
 * 1001 fields, the largest that fits the Octez type size limit of 2001, packs as 1000 nested
 * binary Pairs and stays within this limit.
 */
const MAX_NESTING_DEPTH = 1000;

/**
 * Decodes one packed expression without type information, reading every byte once.
 * {@link transformExpr} applies the type-directed conversions to the result.
 *
 * @param depth Level of this node below the root
 * @throws {@link MichelineParseError} if a node is nested deeper than {@link MAX_NESTING_DEPTH}
 */
function readExpr(rd: Reader, depth = 0): Expr {
  if (depth > MAX_NESTING_DEPTH) {
    throw new MichelineParseError(
      null,
      `packed data is nested deeper than ${MAX_NESTING_DEPTH} levels`
    );
  }
  const tag = rd.readUint8();
  switch (tag) {
    case Tag.Int: {
      const buf: number[] = [];
      let byte: number;
      do {
        byte = rd.readInt8();
        buf.push(byte);
      } while ((byte & 0x80) !== 0);
      let val = BigInt(0);
      let sign = false;
      for (let i = buf.length - 1; i >= 0; i--) {
        const bits = i === 0 ? BigInt(6) : BigInt(7);
        const byte = BigInt(buf[i]);
        val <<= bits;
        val |= byte & ((BigInt(1) << bits) - BigInt(1));
        if (i === 0) {
          sign = !!(byte & BigInt(0x40));
        }
      }
      if (sign) {
        val = -val;
      }
      return { int: String(val) };
    }

    case Tag.String: {
      const length = rd.readUint32();
      const bytes = rd.readBytes(length);
      return { string: decodeUtf8(bytes) };
    }

    case Tag.Bytes: {
      const length = rd.readUint32();
      const bytes = rd.readBytes(length);
      const hex = hexBytes(bytes);
      return { bytes: hex };
    }

    case Tag.Sequence: {
      const length = rd.readUint32();
      const r = rd.reader(length);
      const res: Expr[] = [];
      while (r.length > 0) {
        res.push(readExpr(r, depth + 1));
      }
      return res;
    }

    default: {
      if (tag > 9) {
        throw new Error(`Unknown tag: ${tag}`);
      }
      const p = rd.readUint8();
      if (p >= primitives.length) {
        throw new Error(`Unknown primitive tag: ${p}`);
      }
      const prim = primitives[p];
      const argn = (tag - 3) >> 1;
      const res: Prim = { prim };
      if (argn < 3) {
        if (argn > 0) {
          const args: Expr[] = [];
          for (let i = 0; i < argn; i++) {
            args.push(readExpr(rd, depth + 1));
          }
          res.args = args;
        }
      } else {
        res.args = [];
        const length = rd.readUint32();
        const r = rd.reader(length);
        while (r.length > 0) {
          res.args.push(readExpr(r, depth + 1));
        }
      }

      if (((tag - 3) & 1) === 1 || argn === 3) {
        // read annotations
        const length = rd.readUint32();
        if (length !== 0) {
          const bytes = rd.readBytes(length);
          res.annots = decodeUtf8(bytes).split(' ');
        }
      }
      return res;
    }
  }
}

function nextTransform(it: IterableIterator<ReadTransformFuncs>): ReadTransformFuncs {
  const a = it.next();
  if (a.done) {
    throw new Error('REPORT ME: iterator is done');
  }
  return a.value;
}

/**
 * Applies type-directed read transforms to a decoded expression, visiting each node once.
 * `args` receives each node with its untyped children and without annotations.
 */
function transformExpr(e: Expr, [args, tr]: ReadTransformFuncs): Expr {
  if (Array.isArray(e)) {
    const it = args(e);
    return tr(e.map((child) => transformExpr(child, nextTransform(it))));
  }
  if (!('prim' in e)) {
    return tr(e);
  }
  const untyped: Prim = e.args === undefined ? { prim: e.prim } : { prim: e.prim, args: e.args };
  const it = args(untyped);
  const res: Prim = { prim: e.prim };
  if (e.args !== undefined) {
    res.args = e.args.map((child) => transformExpr(child, nextTransform(it)));
  }
  if (e.annots !== undefined) {
    res.annots = e.annots;
  }
  return tr(res);
}

const isOrData = (e: Expr): e is Prim<'Left' | 'Right'> =>
  'prim' in e &&
  (e.prim === 'Left' || e.prim === 'Right') &&
  Array.isArray(e.args) &&
  e.args.length === 1;
const isOptionData = (e: Expr): e is Prim<'Some' | 'None'> =>
  'prim' in e &&
  ((e.prim === 'Some' && Array.isArray(e.args) && e.args.length === 1) ||
    (e.prim === 'None' &&
      (e.args === undefined || (Array.isArray(e.args) && e.args.length === 0))));

function* optionTransforms<T>(
  data: Prim<'Some' | 'None'>,
  type: MichelsonType<'option'>,
  transform: (child: MichelsonType) => T
): Generator<T> {
  if (data.prim === 'Some') {
    yield transform(type.args[0]);
  }
}

const getWriteTransformFunc = (t: MichelsonType): WriteTransformFunc => {
  if (isPairType(t)) {
    return (d: Expr) => {
      if (!isPairData(d)) {
        throw new MichelsonTypeError(t, `pair expected: ${JSON.stringify(d)}`, d);
      }
      assertDataListIfAny(d);
      // combs aren't used in pack format
      const tc = unpackComb('pair', t);
      const dc = unpackComb('Pair', d);
      return [
        dc,
        (function* () {
          for (const a of tc.args) {
            yield getWriteTransformFunc(a);
          }
        })(),
      ];
    };
  }

  switch (t.prim) {
    case 'or':
      return (d: Expr) => {
        if (!isOrData(d)) {
          throw new MichelsonTypeError(t, `or expected: ${JSON.stringify(d)}`, d);
        }
        return [
          d,
          (function* () {
            yield getWriteTransformFunc(t.args[d.prim === 'Left' ? 0 : 1]);
          })(),
        ];
      };

    case 'option':
      return (d: Expr) => {
        if (!isOptionData(d)) {
          throw new MichelsonTypeError(t, `option expected: ${JSON.stringify(d)}`, d);
        }
        return [d, optionTransforms(d, t, getWriteTransformFunc)];
      };

    case 'list':
    case 'set':
      return (d: Expr) => {
        if (!Array.isArray(d)) {
          throw new MichelsonTypeError(t, `${t.prim} expected: ${JSON.stringify(d)}`, d);
        }
        return [
          d,
          (function* () {
            for (const _v of d) {
              yield getWriteTransformFunc(t.args[0]);
            }
          })(),
        ];
      };

    case 'map':
      return (d: Expr) => {
        if (!Array.isArray(d)) {
          throw new MichelsonTypeError(t, `map expected: ${JSON.stringify(d)}`, d);
        }
        return [
          d,
          (function* (): Generator<WriteTransformFunc> {
            for (const _elt of d) {
              yield (elt: Expr) => {
                if (!('prim' in elt) || elt.prim !== 'Elt') {
                  throw new MichelsonTypeError(
                    t,
                    `map element expected: ${JSON.stringify(elt)}`,
                    elt
                  );
                }
                return [
                  elt,
                  (function* () {
                    for (const a of t.args) {
                      yield getWriteTransformFunc(a);
                    }
                  })(),
                ];
              };
            }
          })(),
        ];
      };

    case 'chain_id':
      return (d: Expr) => {
        if (!('bytes' in d) && !('string' in d)) {
          throw new MichelsonTypeError(t, `chain id expected: ${JSON.stringify(d)}`, d);
        }
        let bytes: BytesLiteral;
        if ('string' in d) {
          const id = checkDecodeTezosID(d.string, 'ChainID');
          if (id === null) {
            throw new MichelsonTypeError(t, `chain id base58 expected: ${d.string}`, d);
          }
          bytes = { bytes: hexBytes(id[1]) };
        } else {
          bytes = d;
        }
        return [bytes, [][Symbol.iterator]()];
      };

    case 'signature':
      return (d: Expr) => {
        if (!('bytes' in d) && !('string' in d)) {
          throw new MichelsonTypeError(t, `signature expected: ${JSON.stringify(d)}`, d);
        }
        let bytes: BytesLiteral;
        if ('string' in d) {
          const sig = checkDecodeTezosID(
            d.string,
            'ED25519Signature',
            'SECP256K1Signature',
            'P256Signature',
            'BLS12_381Signature',
            'MLDSA44Signature',
            'GenericSignature'
          );
          if (sig === null) {
            throw new MichelsonTypeError(t, `signature base58 expected: ${d.string}`, d);
          }
          bytes = { bytes: hexBytes(sig[1]) };
        } else {
          bytes = d;
        }
        return [bytes, [][Symbol.iterator]()];
      };

    case 'key_hash':
      return (d: Expr) => {
        if (!('bytes' in d) && !('string' in d)) {
          throw new MichelsonTypeError(t, `key hash expected: ${JSON.stringify(d)}`, d);
        }
        let bytes: BytesLiteral;
        if ('string' in d) {
          const pkh = checkDecodeTezosID(
            d.string,
            'ED25519PublicKeyHash',
            'SECP256K1PublicKeyHash',
            'P256PublicKeyHash',
            'BLS12_381PublicKeyHash',
            'MLDSA44PublicKeyHash'
          );
          if (pkh === null) {
            throw new MichelsonTypeError(t, `key hash base58 expected: ${d.string}`, d);
          }
          const w = new Writer();
          writePublicKeyHash({ type: pkh[0], hash: pkh[1] }, w);
          bytes = { bytes: hexBytes(w.buffer) };
        } else {
          bytes = d;
        }
        return [bytes, [][Symbol.iterator]()];
      };

    case 'key':
      return (d: Expr) => {
        if (!('bytes' in d) && !('string' in d)) {
          throw new MichelsonTypeError(t, `public key expected: ${JSON.stringify(d)}`, d);
        }
        let bytes: BytesLiteral;
        if ('string' in d) {
          const key = checkDecodeTezosID(
            d.string,
            'ED25519PublicKey',
            'SECP256K1PublicKey',
            'P256PublicKey',
            'BLS12_381PublicKey',
            'MLDSA44PublicKey'
          );
          if (key === null) {
            throw new MichelsonTypeError(t, `public key base58 expected: ${d.string}`, d);
          }
          const w = new Writer();
          writePublicKey({ type: key[0], publicKey: key[1] }, w);
          bytes = { bytes: hexBytes(w.buffer) };
        } else {
          bytes = d;
        }
        return [bytes, [][Symbol.iterator]()];
      };

    case 'address':
    case 'contract':
      return (d: Expr) => {
        if (!('bytes' in d) && !('string' in d)) {
          throw new MichelsonTypeError(t, `address expected: ${JSON.stringify(d)}`, d);
        }
        let bytes: BytesLiteral;
        if ('string' in d) {
          const separator = d.string.indexOf('%');
          const base = separator === -1 ? d.string : d.string.slice(0, separator);
          const entryPoint = separator === -1 ? undefined : d.string.slice(separator + 1);
          const address = checkDecodeTezosID(
            base,
            'ED25519PublicKeyHash',
            'SECP256K1PublicKeyHash',
            'P256PublicKeyHash',
            'BLS12_381PublicKeyHash',
            'MLDSA44PublicKeyHash',
            'ContractHash',
            'RollupAddress',
            'SmartRollupAddress',
            'ZkRollupAddress'
          );
          if (address === null) {
            throw new MichelsonTypeError(t, `address base58 expected: ${d.string}`, d);
          }
          const w = new Writer();
          writeAddress({ type: address[0], hash: address[1], entryPoint }, w);
          bytes = { bytes: hexBytes(w.buffer) };
        } else {
          bytes = d;
        }
        return [bytes, [][Symbol.iterator]()];
      };

    case 'tx_rollup_l2_address':
      return (d: Expr) => {
        if (!('bytes' in d) && !('string' in d)) {
          throw new MichelsonTypeError(t, `tx_rollup_l2_address expected: ${JSON.stringify(d)}`, d);
        }
        let bytes: BytesLiteral;
        if ('string' in d) {
          const l2 = checkDecodeTezosID(d.string, 'BLS12_381PublicKeyHash');
          if (l2 === null) {
            throw new MichelsonTypeError(t, `tx_rollup_l2_address base58 expected: ${d.string}`, d);
          }
          bytes = { bytes: hexBytes(l2[1]) };
        } else {
          bytes = d;
        }
        return [bytes, [][Symbol.iterator]()];
      };

    case 'timestamp':
      return (d: Expr) => {
        if (!('string' in d) && !('int' in d)) {
          throw new MichelsonTypeError(t, `timestamp expected: ${JSON.stringify(d)}`, d);
        }
        let int: IntLiteral;
        if ('string' in d) {
          const p = parseDate(d);
          if (p === null) {
            throw new MichelsonTypeError(t, `can't parse date: ${d.string}`, d);
          }
          int = { int: String(Math.floor(p.getTime() / 1000)) };
        } else {
          int = d;
        }
        return [int, [][Symbol.iterator]()];
      };

    default:
      return writePassThrough;
  }
};

type PushInstruction = MichelsonInstruction & Prim<'PUSH'>;
const isPushInstruction = (e: Expr): e is PushInstruction => 'prim' in e && e.prim === 'PUSH';

const writePassThrough: WriteTransformFunc = (e: Expr) => {
  if (isPushInstruction(e)) {
    assertMichelsonInstruction(e);
    // capture inlined type definition
    return [
      e,
      (function* () {
        yield writePassThrough;
        yield getWriteTransformFunc(e.args[0]);
      })(),
    ];
  }

  return [
    e,
    (function* () {
      while (true) {
        yield writePassThrough;
      }
    })(),
  ];
};

/**
 * Serializes any value of packable type to its optimized binary representation
 * identical to the one used by PACK and UNPACK Michelson instructions.
 * Without a type definition (not recommended) the data will be encoded as a binary form of a generic Michelson expression.
 * Type definition allows some types like `timestamp` and `address` and other base58 representable types to be encoded to
 * corresponding optimized binary forms borrowed from the Tezos protocol
 *
 * ```typescript
 * const data: MichelsonData = {
 *     string: "KT1J4E79F1qL6kGBSQ3yXBdXmuq5j4FNThK2%main"
 * };
 *
 * const typ: MichelsonType = {
 *     prim: "address"
 * };
 *
 * const packed = packData(data, typ);
 *
 * // 050a0000001a0167ea84b1082efb9619d6ce04e033633906636e1d006d61696e
 * ```
 *
 * Without a type definition the base58 encoded address will be treated as a string
 * ```typescript
 * const data: MichelsonData = {
 *     string: "KT1J4E79F1qL6kGBSQ3yXBdXmuq5j4FNThK2%main"
 * };
 *
 * const packed = packData(data);
 *
 * // 0501000000294b54314a344537394631714c366b474253513379584264586d7571356a34464e54684b32256d61696e
 * ```
 * @param d Data object
 * @param t Optional type definition
 * @returns Binary representation as numeric array
 * @throws {@link MichelsonTypeError} if `t` is given and `d` has the wrong shape for it, such as `Some`, `None`, `Left` or `Right` with the wrong number of arguments
 */
export function packData(d: MichelsonData, t?: MichelsonType): number[] {
  const w = new Writer();
  w.writeUint8(5);
  writeExpr(d, w, t !== undefined ? getWriteTransformFunc(t) : writePassThrough);
  return w.buffer;
}

/**
 * Serializes any value of packable type to its optimized binary representation
 * identical to the one used by PACK and UNPACK Michelson instructions.
 * Same as {@link packData} but returns a `bytes` Michelson data literal instead of an array
 *
 * ```typescript
 * const data: MichelsonData = {
 *     string: "2019-09-26T10:59:51Z"
 * };
 *
 * const typ: MichelsonType = {
 *     prim: "timestamp"
 * };
 *
 * const packed = packDataBytes(data, typ);
 *
 * // { bytes: "0500a7e8e4d80b" }
 * ```
 * @param d Data object
 * @param t Optional type definition
 * @returns Binary representation as a bytes literal
 * @throws {@link MichelsonTypeError} if `t` is given and `d` has the wrong shape for it, such as `Some`, `None`, `Left` or `Right` with the wrong number of arguments
 */
export function packDataBytes(d: MichelsonData, t?: MichelsonType): BytesLiteral {
  return { bytes: hexBytes(packData(d, t)) };
}

const getReadTransformFuncs = (t: MichelsonType): ReadTransformFuncs => {
  if (isPairType(t)) {
    return [
      (d: Expr) => {
        if (!isPairData(d)) {
          throw new MichelsonTypeError(t, `pair expected: ${JSON.stringify(d)}`, d);
        }
        const tc = unpackComb('pair', t);
        return (function* () {
          for (const a of tc.args) {
            yield getReadTransformFuncs(a);
          }
        })();
      },
      (d: Expr) => d,
    ];
  }

  switch (t.prim) {
    case 'or':
      return [
        (d: Expr) => {
          if (!isOrData(d)) {
            throw new MichelsonTypeError(t, `or expected: ${JSON.stringify(d)}`, d);
          }
          return (function* () {
            yield getReadTransformFuncs(t.args[d.prim === 'Left' ? 0 : 1]);
          })();
        },
        (d: Expr) => d,
      ];

    case 'option':
      return [
        (d: Expr) => {
          if (!isOptionData(d)) {
            throw new MichelsonTypeError(t, `option expected: ${JSON.stringify(d)}`, d);
          }
          return optionTransforms(d, t, getReadTransformFuncs);
        },
        (d: Expr) => d,
      ];

    case 'list':
    case 'set':
      return [
        (d: Expr) => {
          if (!Array.isArray(d)) {
            throw new MichelsonTypeError(t, `${t.prim} expected: ${JSON.stringify(d)}`, d);
          }
          return (function* () {
            while (true) {
              yield getReadTransformFuncs(t.args[0]);
            }
          })();
        },
        (d: Expr) => d,
      ];

    case 'map':
      return [
        (d: Expr): IterableIterator<ReadTransformFuncs> => {
          if (!Array.isArray(d)) {
            throw new MichelsonTypeError(t, `map expected: ${JSON.stringify(d)}`, d);
          }
          return (function* (): Generator<ReadTransformFuncs> {
            while (true) {
              yield [
                (elt: Expr) => {
                  if (!('prim' in elt) || elt.prim !== 'Elt') {
                    throw new MichelsonTypeError(
                      t,
                      `map element expected: ${JSON.stringify(elt)}`,
                      elt
                    );
                  }
                  return (function* () {
                    for (const a of t.args) {
                      yield getReadTransformFuncs(a);
                    }
                  })();
                },
                (elt: Expr) => elt,
              ];
            }
          })();
        },
        (d: Expr) => d,
      ];

    case 'chain_id':
      return [
        () => [][Symbol.iterator](),
        (d: Expr) => {
          if (!('bytes' in d) && !('string' in d)) {
            throw new MichelsonTypeError(t, `chain id expected: ${JSON.stringify(d)}`, d);
          }
          if ('string' in d) {
            return d;
          }
          const bytes = parseBytes(d.bytes);
          if (bytes === null) {
            throw new MichelsonTypeError(t, `can't parse bytes: ${d.bytes}`, d);
          }
          return { string: encodeTezosID('ChainID', bytes) };
        },
      ];

    case 'signature':
      return [
        () => [][Symbol.iterator](),
        (d: Expr) => {
          if (!('bytes' in d) && !('string' in d)) {
            throw new MichelsonTypeError(t, `signature expected: ${JSON.stringify(d)}`, d);
          }
          if ('string' in d) {
            return d;
          }
          const bytes = parseBytes(d.bytes);
          if (bytes === null) {
            throw new MichelsonTypeError(t, `can't parse bytes: ${d.bytes}`, d);
          }
          const type =
            bytes.length === 2420
              ? 'MLDSA44Signature'
              : bytes.length === 96
                ? 'BLS12_381Signature'
                : 'GenericSignature';
          return { string: encodeTezosID(type, bytes) };
        },
      ];

    case 'key_hash':
      return [
        () => [][Symbol.iterator](),
        (d: Expr) => {
          if (!('bytes' in d) && !('string' in d)) {
            throw new MichelsonTypeError(t, `key hash expected: ${JSON.stringify(d)}`, d);
          }
          if ('string' in d) {
            return d;
          }
          const bytes = parseBytes(d.bytes);
          if (bytes === null) {
            throw new MichelsonTypeError(t, `can't parse bytes: ${d.bytes}`, d);
          }
          const rd = new Reader(new Uint8Array(bytes));
          const addr = readPublicKeyHash(rd);
          if (rd.length !== 0) {
            throw boundsErr;
          }
          return {
            string:
              encodeTezosID(addr.type, addr.hash) + (addr.entryPoint ? '%' + addr.entryPoint : ''),
          };
        },
      ];

    case 'key':
      return [
        () => [][Symbol.iterator](),
        (d: Expr) => {
          if (!('bytes' in d) && !('string' in d)) {
            throw new MichelsonTypeError(t, `public key expected: ${JSON.stringify(d)}`, d);
          }
          if ('string' in d) {
            return d;
          }
          const bytes = parseBytes(d.bytes);
          if (bytes === null) {
            throw new MichelsonTypeError(t, `can't parse bytes: ${d.bytes}`, d);
          }
          const rd = new Reader(new Uint8Array(bytes));
          const pk = readPublicKey(rd);
          if (rd.length !== 0) {
            throw boundsErr;
          }
          return { string: encodeTezosID(pk.type, pk.publicKey) };
        },
      ];

    case 'address':
    case 'contract':
      return [
        () => [][Symbol.iterator](),
        (d: Expr) => {
          if (!('bytes' in d) && !('string' in d)) {
            throw new MichelsonTypeError(t, `address expected: ${JSON.stringify(d)}`, d);
          }
          if ('string' in d) {
            return d;
          }
          const bytes = parseBytes(d.bytes);
          if (bytes === null) {
            throw new MichelsonTypeError(t, `can't parse bytes: ${d.bytes}`, d);
          }
          const rd = new Reader(new Uint8Array(bytes));
          const addr = readAddress(rd);
          return {
            string:
              encodeTezosID(addr.type, addr.hash) + (addr.entryPoint ? '%' + addr.entryPoint : ''),
          };
        },
      ];

    case 'tx_rollup_l2_address':
      return [
        () => [][Symbol.iterator](),
        (d: Expr) => {
          if (!('bytes' in d) && !('string' in d)) {
            throw new MichelsonTypeError(
              t,
              `tx_rollup_l2_address expected: ${JSON.stringify(d)}`,
              d
            );
          }
          if ('string' in d) {
            return d;
          }
          const bytes = parseBytes(d.bytes);
          if (bytes === null) {
            throw new MichelsonTypeError(t, `can't parse bytes: ${d.bytes}`, d);
          }
          return { string: encodeTezosID('BLS12_381PublicKeyHash', bytes) };
        },
      ];

    case 'timestamp':
      return [
        () => [][Symbol.iterator](),
        (d: Expr) => {
          if (!('int' in d) && !('string' in d)) {
            throw new MichelsonTypeError(t, `address expected: ${JSON.stringify(d)}`, d);
          }
          if ('string' in d) {
            return d;
          }
          const date = new Date(parseInt(d.int, 10) * 1000);
          return { string: date.toISOString().slice(0, 19) + 'Z' };
        },
      ];

    default:
      return readPassThrough;
  }
};

const readPassThrough: ReadTransformFuncs = [
  (e: Expr) => {
    if (isPushInstruction(e)) {
      assertMichelsonInstruction(e);
      // capture inlined type definition
      return (function* () {
        yield readPassThrough;
        yield getReadTransformFuncs(e.args[0]);
      })();
    }

    return (function* () {
      while (true) {
        yield readPassThrough;
      }
    })();
  },
  (e: Expr) => e,
];

/**
 * Deserialize a byte array into the corresponding Michelson value.
 * Without a type definition (not recommended) the binary data will be treated as a binary form of a generic Michelson expression and returned as is.
 * Type definition allows some types like `timestamp` and `address` and other types usually encoded in optimized binary forms to be transformed
 * back to their string representations like base58 and ISO timestamps.
 *
 * ```typescript
 * const src = [0x05, 0x00, 0xa7, 0xe8, 0xe4, 0xd8, 0x0b];
 *
 * const typ: MichelsonType = {
 *     prim: "timestamp"
 * };
 *
 * const data = unpackData(src, typ);
 *
 * // { string: "2019-09-26T10:59:51Z" }
 * ```
 *
 * Same binary data without a type definition
 * ```typescript
 * const src = [0x05, 0x00, 0xa7, 0xe8, 0xe4, 0xd8, 0x0b];
 *
 * const data = unpackData(src);
 *
 * // { int: "1569495591" }
 * ```
 * @param src Byte array
 * @param t Optional type definition
 * @returns Deserialized data
 * @throws {@link MichelsonTypeError} if `t` is given and the decoded value has the wrong shape for it, such as `Some`, `None`, `Left` or `Right` with the wrong number of arguments
 * @throws {@link MichelineParseError} if a value is nested more than 1000 levels below the root
 */
export function unpackData(src: number[] | Uint8Array, t?: MichelsonType): MichelsonData {
  const r = new Reader(src);
  if (r.readUint8() !== 5) {
    throw new Error('incorrect packed data magic number');
  }
  const ex = transformExpr(
    readExpr(r),
    t !== undefined ? getReadTransformFuncs(t) : readPassThrough
  );
  if (assertMichelsonData(ex)) {
    return ex;
  }
  throw new Error(); // never
}

/**
 * Deserialize a byte array into the corresponding Michelson value.
 * Same as {@link unpackData} but takes a `bytes` Michelson data literal instead of an array
 *
 * ```typescript
 * const src = { bytes: "0500a7e8e4d80b" };
 *
 * const typ: MichelsonType = {
 *     prim: "timestamp"
 * };
 *
 * const data = unpackDataBytes(src, typ);
 *
 * // { string: "2019-09-26T10:59:51Z" }
 * ```
 * @param src Bytes object
 * @param t Optional type definition
 * @returns Deserialized data
 * @throws {@link MichelsonTypeError} if `t` is given and the decoded value has the wrong shape for it, such as `Some`, `None`, `Left` or `Right` with the wrong number of arguments
 * @throws {@link MichelineParseError} if a value is nested more than 1000 levels below the root
 */
export function unpackDataBytes(src: BytesLiteral, t?: MichelsonType): MichelsonData {
  const bytes = parseBytes(src.bytes);
  if (bytes === null) {
    throw new Error(`can't parse bytes: "${src.bytes}"`);
  }
  return unpackData(bytes, t);
}

// helper functions also used by validator

export function decodeAddressBytes(b: BytesLiteral): Address {
  const bytes = parseBytes(b.bytes);
  if (bytes === null) {
    throw new Error(`can't parse bytes: "${b.bytes}"`);
  }
  const rd = new Reader(new Uint8Array(bytes));
  return readAddress(rd);
}

export function decodePublicKeyHashBytes(b: BytesLiteral): Address {
  const bytes = parseBytes(b.bytes);
  if (bytes === null) {
    throw new Error(`can't parse bytes: "${b.bytes}"`);
  }
  const rd = new Reader(new Uint8Array(bytes));
  const res = readPublicKeyHash(rd);
  if (rd.length !== 0) {
    throw boundsErr;
  }
  return res;
}

export function decodePublicKeyBytes(b: BytesLiteral): PublicKey {
  const bytes = parseBytes(b.bytes);
  if (bytes === null) {
    throw new Error(`can't parse bytes: "${b.bytes}"`);
  }
  const rd = new Reader(new Uint8Array(bytes));
  const res = readPublicKey(rd);
  if (rd.length !== 0) {
    throw boundsErr;
  }
  return res;
}

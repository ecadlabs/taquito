import { Uint8ArrayConsumer } from '../uint8array-consumer';
import { Encoder } from '../encoder';
import { opMappingReverse, opMapping } from '../constants';
import { canonicalInteger, decodeUtf8, encodeUtf8ToHex, pad, toHexString } from '../utils';
import { OperationDecodingError, UnexpectedMichelsonValueError } from '../errors';
import { InvalidHexStringError } from '@taquito/core';

export type PrimValue = { prim: string; args?: MichelsonValue[]; annots?: string[] };
export type BytesValue = { bytes: string };
export type StringValue = { string: string };
export type IntValue = { int: string };
export type MichelsonValue = PrimValue | BytesValue | StringValue | IntValue | MichelsonValue[];

export const isPrim = (value: MichelsonValue): value is PrimValue => {
  return 'prim' in value;
};

export const isBytes = (value: MichelsonValue): value is BytesValue => {
  return 'bytes' in value && typeof value.bytes === 'string';
};

export const isString = (value: MichelsonValue): value is StringValue => {
  return 'string' in value && typeof value.string === 'string';
};

export const isInt = (value: MichelsonValue): value is IntValue => {
  return 'int' in value && typeof value.int === 'string';
};

export const scriptEncoder: Encoder<{ code: MichelsonValue; storage: MichelsonValue }> = (
  script
) => {
  const code = valueEncoder(script.code);
  const storage = valueEncoder(script.storage);
  return `${pad(code.length / 2, 8)}${code}${pad(storage.length / 2, 8)}${storage}`;
};

export const scriptDecoder = (
  value: Uint8ArrayConsumer
): { code: MichelsonValue; storage: MichelsonValue } => {
  const code = extractRequiredLen(value);
  const storage = extractRequiredLen(value);

  return {
    code: valueDecoder(new Uint8ArrayConsumer(code)),
    storage: valueDecoder(new Uint8ArrayConsumer(storage)),
  };
};

export const valueEncoder: Encoder<MichelsonValue> = (value: MichelsonValue) => {
  if (Array.isArray(value)) {
    const encoded = value.map((x) => valueEncoder(x)).join('');
    const len = encoded.length / 2;
    return `02${pad(len)}${encoded}`;
  } else if (isPrim(value)) {
    return primEncoder(value);
  } else if (isBytes(value)) {
    return bytesEncoder(value);
  } else if (isString(value)) {
    return stringEncoder(value);
  } else if (isInt(value)) {
    return intEncoder(value);
  }

  throw new UnexpectedMichelsonValueError(JSON.stringify(value));
};

/**
 * Deepest level below the root at which {@link valueDecoder} reads a node. Each level is one
 * recursive call, and Node.js 24 runs out of stack at about 1,500 levels. A pair comb of 1001
 * fields, the largest that fits the Octez type size limit of 2001, nests 1000 binary Pairs and
 * stays within this limit.
 */
const MAX_NESTING_DEPTH = 1000;

/**
 * Decodes one Micheline expression.
 *
 * @param depth Level of this node below the root
 * @throws {@link OperationDecodingError} if a node is nested deeper than 1000 levels
 */
export const valueDecoder = (value: Uint8ArrayConsumer, depth = 0): MichelsonValue => {
  if (depth > MAX_NESTING_DEPTH) {
    throw new OperationDecodingError(
      `Micheline value is nested deeper than ${MAX_NESTING_DEPTH} levels`
    );
  }
  const preamble = value.consume(1);
  switch (preamble[0]) {
    case 0x0a:
      return bytesDecoder(value);
    case 0x01:
      return stringDecoder(value);
    case 0x00:
      return intDecoder(value);
    case 0x02: {
      const val = new Uint8ArrayConsumer(extractRequiredLen(value));
      const results: MichelsonValue[] = [];
      while (val.length() > 0) {
        results.push(valueDecoder(val, depth + 1));
      }
      return results;
    }
    default:
      return primDecoder(value, preamble, depth);
  }
};

export const extractRequiredLen = (value: Uint8ArrayConsumer, bytesLength = 4) => {
  const len = value.consume(bytesLength);
  const valueLen = parseInt(toHexString(len), 16);
  return value.consume(valueLen);
};

/**
 * parse bytes into multiple items of an array
 * @param value Uint8ArrayConsumer class of forged segment to parse
 * @param bytesLength default 4 bytes for length of variable bytes
 * @returns array of Uint8Array values for each array item
 */
export const stripLengthPrefixFromBytes = (
  value: Uint8ArrayConsumer,
  bytesLength = 4
): Uint8Array[] => {
  const ret: Uint8Array[] = [];
  while (value.length()) {
    ret.push(extractRequiredLen(value, bytesLength));
  }
  return ret;
};

export const bytesEncoder: Encoder<BytesValue> = (value) => {
  if (!/^([A-Fa-f0-9]{2})*$/.test(value.bytes)) {
    throw new InvalidHexStringError(value.bytes);
  }

  const len = value.bytes.length / 2;
  return `0a${pad(len)}${value.bytes}`;
};

export const bytesDecoder = (value: Uint8ArrayConsumer): BytesValue => {
  const bytes = extractRequiredLen(value);
  return {
    bytes: toHexString(bytes),
  };
};

export const stringEncoder: Encoder<StringValue> = (value) => {
  const str = encodeUtf8ToHex(value.string);
  const hexLength = str.length / 2;
  return `01${pad(hexLength)}${str}`;
};

export const stringDecoder = (value: Uint8ArrayConsumer): StringValue => {
  const str = extractRequiredLen(value);
  return {
    string: decodeUtf8(str),
  };
};

/**
 * Encodes a Michelson `int` literal: tag `00`, then the magnitude in groups of 6 bits (first
 * byte, with the sign in bit 6) and 7 bits (following bytes), least significant group first.
 * Bit 7 marks that another byte follows.
 *
 * @throws {@link UnexpectedMichelsonValueError} if `int` is not a decimal integer string
 */
export const intEncoder: Encoder<IntValue> = ({ int }) => {
  // Also accepts the spellings that 25.2.0 encoded as the same integer, such as `+5` or `1.0`.
  const canonical = canonicalInteger(int);
  if (canonical === undefined) {
    throw new UnexpectedMichelsonValueError(`int: ${JSON.stringify(int)}`);
  }
  let magnitude = BigInt(canonical);
  const negative = magnitude < 0n;
  if (negative) {
    magnitude = -magnitude;
  }
  const bytes: number[] = [];
  let byte = Number(magnitude & 0x3fn) | (negative ? 0x40 : 0);
  magnitude >>= 6n;
  while (magnitude !== 0n) {
    bytes.push(byte | 0x80);
    byte = Number(magnitude & 0x7fn);
    magnitude >>= 7n;
  }
  bytes.push(byte);
  return `00${toHexString(Uint8Array.from(bytes))}`;
};

export const intDecoder = (value: Uint8ArrayConsumer): IntValue => {
  const first = value.consume(1)[0];
  const negative = (first & 0x40) !== 0;
  let magnitude = BigInt(first & 0x3f);
  let shift = 6n;
  let c = first;
  while (c & 0x80) {
    c = value.consume(1)[0];
    magnitude |= BigInt(c & 0x7f) << shift;
    shift += 7n;
  }
  return { int: (negative ? -magnitude : magnitude).toString() };
};

export const primEncoder: Encoder<PrimValue> = (value) => {
  const hasAnnot = +Array.isArray(value.annots);
  const argsCount = Array.isArray(value.args) ? value.args.length : 0;

  // Specify the number of args max is 3 without annotation
  const preamble = pad(Math.min(2 * argsCount + hasAnnot + 0x03, 9), 2);

  // Only registered primitives have opcodes.
  const op =
    typeof value.prim === 'string' &&
    Object.prototype.hasOwnProperty.call(opMappingReverse, value.prim)
      ? opMappingReverse[value.prim]
      : undefined;
  if (op === undefined) {
    throw new UnexpectedMichelsonValueError(JSON.stringify(value));
  }

  let encodedArgs = (value.args || []).map((arg) => valueEncoder(arg)).join('');
  const encodedAnnots = Array.isArray(value.annots) ? encodeAnnots(value.annots) : '';

  if ((value.prim === 'LAMBDA' || value.prim === 'LAMBDA_REC') && argsCount) {
    encodedArgs = pad(encodedArgs.length / 2) + encodedArgs + pad(0);
  }

  if ((value.prim === 'pair' || value.prim === 'Pair') && argsCount > 2) {
    encodedArgs =
      encodedAnnots === ''
        ? pad(encodedArgs.length / 2) + encodedArgs + pad(0)
        : pad(encodedArgs.length / 2) + encodedArgs;
  }

  if (value.prim === 'view' && value.args) {
    encodedArgs = pad(encodedArgs.length / 2) + encodedArgs + pad(0);
  }

  return `${preamble}${op}${encodedArgs}${encodedAnnots}`;
};

export const primDecoder = (
  value: Uint8ArrayConsumer,
  preamble: Uint8Array,
  depth = 0
): PrimValue => {
  const hasAnnot = (preamble[0] - 0x03) % 2 === 1;
  let argsCount = Math.floor((preamble[0] - 0x03) / 2);
  const op = value.consume(1)[0].toString(16).padStart(2, '0');
  const prim = opMapping[op];
  if (prim === undefined) {
    throw new OperationDecodingError(`Unknown primitive opcode: ${op}`);
  }

  const result: PrimValue = {
    prim,
  };

  if ((prim === 'LAMBDA' || prim === 'LAMBDA_REC') && argsCount) {
    value.consume(4);
  }

  if (prim === 'view') {
    if (argsCount != 0) {
      return primViewDecoder(value, result, depth);
    } else {
      return result;
    }
  }

  let combPairArgs: MichelsonValue[] | undefined;
  let combPairAnnots: string[] | undefined;
  if ((prim === 'pair' || prim === 'Pair') && argsCount > 2) {
    combPairArgs = decodeCombPair(value, depth);
    argsCount = 0;
    combPairAnnots = decodeAnnots(value);
  }

  const args = new Array(argsCount).fill(0).map(() => valueDecoder(value, depth + 1));

  if ((prim === 'LAMBDA' || prim === 'LAMBDA_REC') && argsCount) {
    value.consume(4);
  }

  if (combPairArgs) {
    result['args'] = combPairArgs;
  } else if (args.length) {
    result['args'] = args;
  }

  if (combPairAnnots && combPairAnnots[0] !== '') {
    result['annots'] = combPairAnnots;
  } else if (hasAnnot) {
    result['annots'] = decodeAnnots(value);
  }

  return result;
};

export const primViewDecoder = (
  value: Uint8ArrayConsumer,
  result: Partial<PrimValue> & Pick<PrimValue, 'prim'>,
  depth = 0
): PrimValue => {
  value.consume(4);
  result['args'] = new Array(4).fill(0).map(() => valueDecoder(value, depth + 1));
  value.consume(4);
  return result;
};

export const decodeCombPair = (val: Uint8ArrayConsumer, depth = 0): MichelsonValue[] => {
  const array = new Uint8ArrayConsumer(extractRequiredLen(val));
  const args: MichelsonValue[] = [];
  while (array.length() > 0) {
    args.push(valueDecoder(array, depth + 1));
  }
  return args;
};

export const encodeAnnots: Encoder<string[]> = (value: string[]) => {
  const mergedAnnot = value
    .map((x) => {
      return encodeUtf8ToHex(x);
    })
    .join('20');

  const len = mergedAnnot.length / 2;
  return `${pad(len)}${mergedAnnot}`;
};

export const decodeAnnots = (val: Uint8ArrayConsumer): string[] => {
  const len = val.consume(4);
  const annotLen = parseInt(toHexString(len), 16);
  const restOfAnnot = val.consume(annotLen);

  return decodeUtf8(restOfAnnot).split(' ');
};

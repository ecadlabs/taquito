import {
  buf2hex,
  PrefixV2,
  payloadLength,
  InvalidPublicKeyError,
  ValidationResult,
  b58DecodeAndCheckPrefix,
  b58Encode,
  b58DecodePublicKeyHash,
  b58DecodePublicKey,
  b58DecodeAddress,
  signaturePrefixes,
} from '@taquito/utils';
import {
  OversizedEntryPointError,
  InvalidBallotValueError,
  DecodeBallotValueError,
  UnsupportedPvmKindError,
  DecodePvmKindError,
  InvalidSmartRollupCommitmentHashError,
  InvalidSmartRollupAddressError,
  InvalidDalCommitmentError,
  OperationDecodingError,
} from './errors';
import { entrypointMapping, entrypointMappingReverse, ENTRYPOINT_MAX_LENGTH } from './constants';
import {
  extractRequiredLen,
  valueDecoder,
  valueEncoder,
  MichelsonValue,
  stripLengthPrefixFromBytes,
} from './michelson/codec';
import { Uint8ArrayConsumer } from './uint8array-consumer';
import { canonicalInteger, decodeUtf8, encodeUtf8ToHex, pad, toHexString } from './utils';
import {
  InvalidAddressError,
  InvalidContractAddressError,
  InvalidKeyHashError,
  ParameterValidationError,
  ProhibitedActionError,
  InvalidSignatureError,
} from '@taquito/core';

// https://tezos.gitlab.io/shell/p2p_api.html specifies data types and structure for forging

export const prefixEncoder = (prefix: PrefixV2) => (str: string) => {
  const [pl] = b58DecodeAndCheckPrefix(str, [prefix]);
  return buf2hex(pl);
};

export const prefixDecoder = (pre: PrefixV2) => (str: Uint8ArrayConsumer) => {
  const val = str.consume(payloadLength[pre]);
  return b58Encode(val, pre);
};

export const tz1Decoder = prefixDecoder(PrefixV2.Ed25519PublicKeyHash);
export const branchDecoder = prefixDecoder(PrefixV2.BlockHash);
export const publicKeyHashDecoder = (val: Uint8ArrayConsumer): string => {
  const prefix = val.consume(1);

  if (prefix[0] === 0x00) {
    return prefixDecoder(PrefixV2.Ed25519PublicKeyHash)(val);
  } else if (prefix[0] === 0x01) {
    return prefixDecoder(PrefixV2.Secp256k1PublicKeyHash)(val);
  } else if (prefix[0] === 0x02) {
    return prefixDecoder(PrefixV2.P256PublicKeyHash)(val);
  } else if (prefix[0] === 0x03) {
    return prefixDecoder(PrefixV2.BLS12_381PublicKeyHash)(val);
  } else if (prefix[0] === 0x04) {
    return prefixDecoder(PrefixV2.MLDSA44PublicKeyHash)(val);
  }
  throw new OperationDecodingError(`Unknown public key hash tag: ${prefix[0]}`);
};

export const publicKeyHashesDecoder = (val: Uint8ArrayConsumer) => {
  if (!boolDecoder(val)) {
    return;
  }
  const publicKeyHashes = [];
  const whitelist = new Uint8ArrayConsumer(extractRequiredLen(val));
  while (whitelist.length() > 0) {
    publicKeyHashes.push(publicKeyHashDecoder(whitelist));
  }
  return publicKeyHashes;
};

export const branchEncoder = prefixEncoder(PrefixV2.BlockHash);
export const tz1Encoder = prefixEncoder(PrefixV2.Ed25519PublicKeyHash);

export const boolEncoder = (bool: unknown): string => (bool ? 'ff' : '00');

export const proposalEncoder = (proposal: string): string => {
  return prefixEncoder(PrefixV2.ProtocolHash)(proposal);
};

export const proposalDecoder = (proposal: Uint8ArrayConsumer): string => {
  return prefixDecoder(PrefixV2.ProtocolHash)(proposal);
};

export const proposalsDecoder = (value: Uint8ArrayConsumer): string[] => {
  const payload = new Uint8ArrayConsumer(extractRequiredLen(value));
  const proposals = [];
  while (payload.length() > 0) {
    proposals.push(proposalDecoder(payload));
  }
  return proposals;
};

export const proposalsEncoder = (proposals: string[]): string => {
  return pad(32 * proposals.length) + proposals.map((x) => proposalEncoder(x)).join('');
};

export const ballotEncoder = (ballot: string): string => {
  switch (ballot) {
    case 'yay':
      return '00';
    case 'nay':
      return '01';
    case 'pass':
      return '02';
    default:
      throw new InvalidBallotValueError(ballot);
  }
};

export const ballotDecoder = (ballot: Uint8ArrayConsumer): string => {
  const value = ballot.consume(1);
  switch (value[0]) {
    case 0x00:
      return 'yay';
    case 0x01:
      return 'nay';
    case 0x02:
      return 'pass';
    default:
      throw new DecodeBallotValueError(value[0].toString());
  }
};

export const pvmKindEncoder = (pvm: string): string => {
  switch (pvm) {
    case 'arith':
      return '00';
    case 'wasm_2_0_0':
      return '01';
    case 'riscv':
      return '02';
    default:
      throw new UnsupportedPvmKindError(pvm);
  }
};

export const pvmKindDecoder = (pvm: Uint8ArrayConsumer): string => {
  const value = pvm.consume(1);
  switch (value[0]) {
    case 0x00:
      return 'arith';
    case 0x01:
      return 'wasm_2_0_0';
    case 0x02:
      return 'riscv';
    default:
      throw new DecodePvmKindError(value[0].toString());
  }
};

export const delegateEncoder = (val: string) => {
  if (val) {
    return boolEncoder(true) + publicKeyHashEncoder(val);
  } else {
    return boolEncoder(false);
  }
};

const fixedWidthEncoder = (min: number, max: number, hexLength: number) => {
  return (value: number | string): string => {
    const canonical = canonicalInteger(value);
    const num = canonical !== undefined ? Number(canonical) : value;
    if (typeof num !== 'number' || !Number.isInteger(num) || num < min || num > max) {
      throw new TypeError(`Expected an integer between ${min} and ${max}, got ${value}`);
    }
    return pad(num >>> 0, hexLength);
  };
};

export const int32Encoder = fixedWidthEncoder(-2147483648, 2147483647, 8);
export const nonNegativeInt32Encoder = fixedWidthEncoder(0, 2147483647, 8);
export const int16Encoder = fixedWidthEncoder(0, 65535, 4);
const dalSlotIndexEncoder = fixedWidthEncoder(0, 255, 2);

export const int32Decoder = (val: Uint8ArrayConsumer) => {
  const num = val.consume(4);
  let finalNum = 0;
  for (let i = 0; i < num.length; i++) {
    finalNum = finalNum | (num[i] << ((num.length - (i + 1)) * 8));
  }

  return finalNum;
};

export const nonNegativeInt32Decoder = (val: Uint8ArrayConsumer) => {
  const num = int32Decoder(val);
  if (num < 0) {
    throw new TypeError(`Expected a nonnegative int32, got ${num}`);
  }
  return num;
};

export const int16Decoder = (val: Uint8ArrayConsumer) => {
  const num = val.consume(2);
  let finalNum = 0;
  for (let i = 0; i < num.length; i++) {
    finalNum = finalNum | (num[i] << ((num.length - (i + 1)) * 8));
  }

  return finalNum;
};

export const boolDecoder = (val: Uint8ArrayConsumer): boolean => {
  const bool = val.consume(1);
  return bool[0] === 0xff;
};

export const delegateDecoder = (val: Uint8ArrayConsumer) => {
  const hasDelegate = boolDecoder(val);
  if (hasDelegate) {
    return publicKeyHashDecoder(val);
  }
};

export const publicKeyHashEncoder = (val: string) => {
  try {
    return b58DecodePublicKeyHash(val);
  } catch (err: unknown) {
    throw new InvalidKeyHashError(
      val,
      err instanceof ParameterValidationError ? err.result : undefined
    );
  }
};

export const publicKeyHashesEncoder = (val?: string[]) => {
  if (!val) {
    return boolEncoder(false);
  }
  if (val.length === 0) {
    return boolEncoder(true) + pad(0);
  }
  const publicKeyHashes = val.reduce((prev, curr) => {
    return prev + publicKeyHashEncoder(curr);
  }, '');
  return boolEncoder(true) + pad(publicKeyHashes.length / 2) + publicKeyHashes;
};

export const publicKeyEncoder = (val: string) => {
  try {
    return b58DecodePublicKey(val);
  } catch (err: unknown) {
    throw new InvalidPublicKeyError(
      val,
      err instanceof ParameterValidationError ? err.result : undefined
    );
  }
};

export const addressEncoder = (val: string): string => {
  return b58DecodeAddress(val);
};

export const smartRollupAddressEncoder = (val: string): string => {
  try {
    return prefixEncoder(PrefixV2.SmartRollupHash)(val);
  } catch (err: unknown) {
    if (err instanceof ParameterValidationError) {
      throw new InvalidSmartRollupAddressError(val);
    } else {
      throw err;
    }
  }
};

export const smartContractAddressEncoder = (val: string): string => b58DecodeAddress(val);

export const publicKeyDecoder = (val: Uint8ArrayConsumer) => {
  const preamble = val.consume(1);
  const prefix = [
    PrefixV2.Ed25519PublicKey,
    PrefixV2.Secp256k1PublicKey,
    PrefixV2.P256PublicKey,
    PrefixV2.BLS12_381PublicKey,
    PrefixV2.MLDSA44PublicKey,
  ][preamble[0]];
  if (prefix === undefined) {
    throw new InvalidPublicKeyError(undefined, ValidationResult.NO_PREFIX_MATCHED);
  }
  if (val.length() < payloadLength[prefix]) {
    throw new InvalidPublicKeyError(undefined, ValidationResult.INVALID_LENGTH);
  }
  return prefixDecoder(prefix)(val);
};

export const smartRollupCommitmentHashEncoder = (val: string): string => {
  try {
    return prefixEncoder(PrefixV2.SmartRollupCommitmentHash)(val);
  } catch (err: unknown) {
    if (err instanceof ParameterValidationError) {
      throw new InvalidSmartRollupCommitmentHashError(val);
    } else {
      throw err;
    }
  }
};

export const addressDecoder = (val: Uint8ArrayConsumer) => {
  const preamble = val.consume(1);
  switch (preamble[0]) {
    case 0x00:
      return publicKeyHashDecoder(val);
    case 0x01: {
      const address = prefixDecoder(PrefixV2.ContractHash)(val);
      val.consume(1);
      return address;
    }
    default:
      throw new InvalidAddressError(val.toString(), ': Unable to decode.');
  }
};

export const smartRollupAddressDecoder = (val: Uint8ArrayConsumer): string => {
  return prefixDecoder(PrefixV2.SmartRollupHash)(val);
};

export const smartContractAddressDecoder = (val: Uint8ArrayConsumer) => {
  const preamble = val.consume(1);
  if (preamble[0] === 0x01) {
    const scAddress = prefixDecoder(PrefixV2.ContractHash)(val);
    val.consume(1);
    return scAddress;
  }
  throw new InvalidContractAddressError(val.toString(), ValidationResult.NO_PREFIX_MATCHED);
};

export const smartRollupCommitmentHashDecoder = (val: Uint8ArrayConsumer) => {
  return prefixDecoder(PrefixV2.SmartRollupCommitmentHash)(val);
};

/**
 * Reads a natural number written as decimal digits, as the Octez RPC schema requires, or in one
 * of the spellings that 25.2.0 also encoded as that number, such as `'+1'`, `' 1'` or `'1.0'`.
 * Returns `undefined` for anything else, including `''`, `'-1'` and `'1.5'`, which the previous
 * BigNumber parser turned into `00`, `0-1` or non-hex output.
 */
const parseNatural = (n: unknown): bigint | undefined => {
  const canonical = canonicalInteger(n);
  return canonical !== undefined && !canonical.startsWith('-') ? BigInt(canonical) : undefined;
};

/** Encodes a natural number as Zarith: 7 bits per byte, least significant group first. */
export const zarithEncoder = (n: string): string => {
  let value = parseNatural(n);
  if (value === undefined) {
    throw new TypeError(`Invalid zarith number ${n}`);
  }
  const bytes: number[] = [];
  do {
    const low = Number(value & 0x7fn);
    value >>= 7n;
    bytes.push(value === 0n ? low : low | 0x80);
  } while (value !== 0n);
  return buf2hex(bytes);
};

/** Decodes a Zarith natural number. The result is the exact decimal, with no exponent. */
export const zarithDecoder = (n: Uint8ArrayConsumer): string => {
  let mostSignificantByte = 0;
  while (mostSignificantByte < n.length() && (n.get(mostSignificantByte) & 128) !== 0) {
    mostSignificantByte += 1;
  }

  const bytes = n.consume(mostSignificantByte + 1);
  let num = 0n;
  for (let i = mostSignificantByte; i >= 0; i -= 1) {
    num = (num << 7n) | BigInt(bytes[i] & 0x7f);
  }

  return num.toString();
};

export const entrypointDecoder = (value: Uint8ArrayConsumer) => {
  const preamble = pad(value.consume(1)[0], 2);

  if (preamble in entrypointMapping) {
    return entrypointMapping[preamble];
  } else {
    const entry = extractRequiredLen(value, 1);

    const entrypoint = decodeUtf8(entry);

    if (entry.length > ENTRYPOINT_MAX_LENGTH) {
      throw new OversizedEntryPointError(entrypoint);
    }
    return entrypoint;
  }
};

export const parametersDecoder = (val: Uint8ArrayConsumer) => {
  const preamble = val.consume(1);
  if (preamble[0] === 0x00) {
    return;
  } else {
    const encodedEntrypoint = entrypointDecoder(val);
    const params = extractRequiredLen(val);
    const parameters = valueDecoder(new Uint8ArrayConsumer(params));
    return {
      entrypoint: encodedEntrypoint,
      value: parameters,
    };
  }
};
/**
 * Encodes an entrypoint name. The ten reserved names get a one-byte tag. Any other name,
 * including `toString` or `constructor`, is `ff`, a one-byte length, and its UTF-8 bytes.
 * The protocol limit of 31 is counted in UTF-8 bytes.
 */
export const entrypointEncoder = (entrypoint: string) => {
  if (Object.prototype.hasOwnProperty.call(entrypointMappingReverse, entrypoint)) {
    return entrypointMappingReverse[entrypoint];
  }
  const utf8 = encodeUtf8ToHex(entrypoint);
  if (utf8.length / 2 > ENTRYPOINT_MAX_LENGTH) {
    throw new OversizedEntryPointError(entrypoint);
  }
  return `ff${pad(utf8.length / 2, 2)}${utf8}`;
};

export const parametersEncoder = (val: { entrypoint: string; value: MichelsonValue }) => {
  if (!val || (val.entrypoint === 'default' && 'prim' in val.value && val.value.prim === 'Unit')) {
    return '00';
  }

  const encodedEntrypoint = entrypointEncoder(val.entrypoint);
  const parameters = valueEncoder(val.value);
  const length = pad(parameters.length / 2);
  return `ff${encodedEntrypoint}${length}${parameters}`;
};

export const valueParameterEncoder = (value: MichelsonValue) => {
  const valueEncoded = valueEncoder(value);
  return `${pad(valueEncoded.length / 2)}${valueEncoded}`;
};

export const valueParameterDecoder = (val: Uint8ArrayConsumer) => {
  const value = extractRequiredLen(val);
  return valueDecoder(new Uint8ArrayConsumer(value));
};

export const blockPayloadHashEncoder = prefixEncoder(PrefixV2.ValueHash);
export const blockPayloadHashDecoder = prefixDecoder(PrefixV2.ValueHash);

/** Encodes the `transfer_ticket` entrypoint: a 4-byte length and the UTF-8 bytes, at most 31. */
export const entrypointNameEncoder = (entrypoint: string) => {
  const utf8 = encodeUtf8ToHex(entrypoint);
  if (utf8.length / 2 > ENTRYPOINT_MAX_LENGTH) {
    throw new OversizedEntryPointError(entrypoint);
  }
  return `${pad(utf8.length / 2)}${utf8}`;
};

export const entrypointNameDecoder = (val: Uint8ArrayConsumer) => {
  const entry = extractRequiredLen(val);

  return decodeUtf8(entry);
};

export const burnLimitEncoder = (val: string) => {
  return !val ? '00' : `ff${zarithEncoder(val)}`;
};

export const burnLimitDecoder = (value: Uint8ArrayConsumer) => {
  const prefix = value.consume(1);
  if (toHexString(prefix) !== '00') {
    return zarithDecoder(value);
  }
};

export const depositsLimitEncoder = (val: string) => {
  return !val ? '00' : `ff${zarithEncoder(val)}`;
};

export const depositsLimitDecoder = (value: Uint8ArrayConsumer) => {
  const prefix = value.consume(1);
  if (toHexString(prefix) !== '00') {
    return zarithDecoder(value);
  }
};

const signatureV1Encoder = (val: string) => {
  try {
    const [data, pre] = b58DecodeAndCheckPrefix(val, signaturePrefixes);
    if (pre === PrefixV2.BLS12_381Signature) {
      return paddedBytesEncoder(buf2hex(data));
    } else {
      throw new ProhibitedActionError(
        'we only support encoding of BLSIG signatures from protocol Seoul'
      );
    }
  } catch (err: unknown) {
    if (err instanceof ParameterValidationError) {
      throw new InvalidSignatureError(val, err.result);
    } else {
      throw err;
    }
  }
};

const signatureV1Decoder = (val: Uint8ArrayConsumer) => {
  const proof = extractRequiredLen(val);
  if (proof.length !== payloadLength[PrefixV2.BLS12_381Signature]) {
    throw new ProhibitedActionError('we only support decoding of BLSIG signatures');
  }
  return b58Encode(proof, PrefixV2.BLS12_381Signature);
};

export const signatureProofEncoder = (val: string) => {
  if (val) {
    return boolEncoder(true) + signatureV1Encoder(val);
  } else {
    return boolEncoder(false);
  }
};

export const signatureProofDecoder = (value: Uint8ArrayConsumer) => {
  const hasProof = boolDecoder(value);
  if (hasProof) {
    return signatureV1Decoder(value);
  }
};

export const paddedBytesEncoder = (val: string, paddingLength = 8) => {
  return `${pad(val.length / 2, paddingLength)}${val}`;
};

export const paddedBytesDecoder = (val: Uint8ArrayConsumer) => {
  const value = extractRequiredLen(val);
  return toHexString(value);
};

export const smartRollupMessageEncoder = (val: string[]) => {
  const message = val.reduce((prev, curr) => {
    return prev + `${pad(curr.length / 2)}${curr}`;
  }, '');
  return `${pad(message.length / 2)}${message}`;
};

export const smartRollupMessageDecoder = (val: Uint8ArrayConsumer) => {
  const valueArray = extractRequiredLen(val);
  const ret = stripLengthPrefixFromBytes(new Uint8ArrayConsumer(valueArray));
  return ret.map((value) => toHexString(value));
};

export const dalCommitmentEncoder = (val: string): string => {
  try {
    return prefixEncoder(PrefixV2.SlotHeader)(val);
  } catch (err: unknown) {
    if (err instanceof ParameterValidationError) {
      throw new InvalidDalCommitmentError(val);
    } else {
      throw err;
    }
  }
};

export const dalCommitmentDecoder = (val: Uint8ArrayConsumer) => {
  return prefixDecoder(PrefixV2.SlotHeader)(val);
};

export const slotHeaderEncoder = (val: {
  slot_index: number | string;
  commitment: string;
  commitment_proof: string;
}) => {
  return (
    dalSlotIndexEncoder(val.slot_index) +
    dalCommitmentEncoder(val.commitment) +
    val.commitment_proof
  );
};

export const slotHeaderDecoder = (val: Uint8ArrayConsumer) => {
  const preamble = val.consume(1);
  return {
    slot_index: Number(preamble[0].toString(10)),
    commitment: dalCommitmentDecoder(val),
    commitment_proof: toHexString(val.consume(96)), // rpcForger expect commitment_proof bytes to be len 96
  };
};

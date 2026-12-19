import {
  b58DecodeAndCheckPrefix,
  BLS12_381_DST,
  POP_DST,
  PrefixV2,
  b58Encode,
  compareArrays,
  InvalidPublicKeyError,
} from '@taquito/utils';
import { bls12_381 } from '@noble/curves/bls12-381.js';
import { blake2b } from '@noble/hashes/blake2.js';
import { PublicKey, SigningKeyWithProofOfPossession } from './key-interface';
import { RawSignResult } from '@taquito/core';

const bls = bls12_381.longSignatures; // AKA MinPK

export class BLSKey implements SigningKeyWithProofOfPossession {
  #key: Uint8Array;
  #publicKey: Uint8Array;

  constructor(key: string, decrypt?: (k: Uint8Array) => Uint8Array) {
    const tmp = b58DecodeAndCheckPrefix(key, [
      PrefixV2.BLS12_381EncryptedSecretKey,
      PrefixV2.BLS12_381SecretKey,
    ]);
    let [keyData] = tmp;
    const [, prefix] = tmp;

    if (prefix === PrefixV2.BLS12_381EncryptedSecretKey) {
      if (decrypt !== undefined) {
        keyData = decrypt(keyData);
      } else {
        throw new Error('decryption function is not provided');
      }
    }

    this.#key = keyData;
    this.#publicKey = bls.getPublicKey(this.sk()).toBytes();
  }

  private sk(): Uint8Array {
    return new Uint8Array(this.#key).reverse();
  }

  private signDst(message: Uint8Array, dst: string): RawSignResult {
    const point = bls.hash(message, dst);
    const sig = bls.sign(point, this.sk()).toBytes();
    // Octez's generic `sig` encoding only holds 64-byte signatures, so a BLS signature
    // has no untyped form. Both fields use `BLsig`, as Octez and RemoteSigner do.
    const encoded = b58Encode(sig, PrefixV2.BLS12_381Signature);
    return {
      rawSignature: sig,
      sig: encoded,
      prefixSig: encoded,
    };
  }

  sign(message: Uint8Array): RawSignResult {
    return this.signDst(message, BLS12_381_DST);
  }

  provePossession(overridePublicKey?: string): RawSignResult {
    let message = this.#publicKey;
    if (overridePublicKey !== undefined) {
      try {
        if (typeof overridePublicKey !== 'string') throw new Error('Expected a public key');
        message = b58DecodeAndCheckPrefix(overridePublicKey, [PrefixV2.BLS12_381PublicKey], true);
        // Match Octez's compressed G1 parser, including subgroup checks and its accepted infinity encoding.
        bls12_381.G1.Point.fromBytes(message).assertValidity();
      } catch {
        throw new InvalidPublicKeyError(
          'BLS override public key',
          'Expecting a valid BLS public key'
        );
      }
    }
    return this.signDst(message, POP_DST);
  }

  publicKey(): PublicKey {
    return new BLSPublicKey(this.#publicKey);
  }

  secretKey(): string {
    return b58Encode(this.#key, PrefixV2.BLS12_381SecretKey);
  }
}

export class BLSPublicKey implements PublicKey {
  #key: Uint8Array;

  constructor(src: string | Uint8Array) {
    if (typeof src === 'string') {
      const [key, _] = b58DecodeAndCheckPrefix(src, [PrefixV2.BLS12_381PublicKey]);
      this.#key = key;
    } else {
      this.#key = src;
    }
  }
  compare(other: PublicKey): number {
    if (other instanceof BLSPublicKey) {
      return compareArrays(this.bytes(), other.bytes());
    } else {
      throw new InvalidPublicKeyError('BLS key expected');
    }
  }
  hash(): string {
    return b58Encode(blake2b(this.#key, { dkLen: 20 }), PrefixV2.BLS12_381PublicKeyHash);
  }

  bytes(): Uint8Array {
    return this.#key;
  }

  toProtocol(): Uint8Array {
    const res = new Uint8Array(this.#key.length + 1);
    res[0] = 3;
    res.set(this.#key, 1);
    return res;
  }

  toString(): string {
    return b58Encode(this.#key, PrefixV2.BLS12_381PublicKey);
  }
}

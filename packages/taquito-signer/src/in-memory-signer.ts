import { openSecretBox } from '@stablelib/nacl';
import {
  hex2buf,
  mergebuf,
  PrefixV2,
  buf2hex,
  b58DecodeAndCheckPrefix,
  b58Encode,
} from '@taquito/utils';
import { EdKey, EdPublicKey } from './ed-key';
import { ECKey, ECPublicKey } from './ec-key';
import * as bip39 from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { pbkdf2 } from '@noble/hashes/pbkdf2.js';
import { deriveMnemonicSecretKey, type FromMnemonicParams } from './mnemonic';
export type { FromMnemonicParams } from './mnemonic';
import { InvalidMnemonicError, InvalidPassphraseError } from './errors';
import {
  InvalidKeyError,
  ProhibitedActionError,
  SignResult,
  RawSignResult,
  Signer,
} from '@taquito/core';
import { SigningKey, isPOP, PublicKey } from './key-interface';
import { BLSKey, BLSPublicKey } from './bls-key';
import { MLDSAKey, MLDSAPublicKey } from './mldsa-key';
import { sha512 } from '@noble/hashes/sha2.js';

type KeyPrefix =
  | PrefixV2.Ed25519EncryptedSeed
  | PrefixV2.Ed25519Seed
  | PrefixV2.Ed25519SecretKey
  | PrefixV2.Secp256k1EncryptedSecretKey
  | PrefixV2.Secp256k1SecretKey
  | PrefixV2.P256EncryptedSecretKey
  | PrefixV2.P256SecretKey
  | PrefixV2.BLS12_381EncryptedSecretKey
  | PrefixV2.BLS12_381SecretKey
  | PrefixV2.MLDSA44EncryptedSecretKey
  | PrefixV2.MLDSA44SecretKey;

/**
 * A local implementation of the signer. Will represent a Tezos account and be able to produce signature in its behalf
 *
 * @remarks If running in production and dealing with tokens that have real value, it is strongly recommended to use a HSM backed signer so that private key material is not stored in memory or on disk
 * @throws InvalidMnemonicError
 */
export class InMemorySigner implements Signer {
  #key!: SigningKey;

  static fromFundraiser(email: string, password: string, mnemonic: string) {
    if (!bip39.validateMnemonic(mnemonic, wordlist)) {
      throw new InvalidMnemonicError();
    }
    const seed = bip39.mnemonicToSeedSync(mnemonic, `${email}${password}`);
    const key = b58Encode(seed.subarray(0, 32), PrefixV2.Ed25519Seed);
    return new InMemorySigner(key);
  }

  /**
   *
   * Instantiation of an InMemorySigner instance from an encoded private key
   * @param key Encoded private key
   * @param passphrase Passphrase to decrypt the private key if it is encrypted
   * @returns InMemorySigner
   * @throws InvalidKeyError if the key cannot be decoded, for example a 64-byte `edsk` whose second half is not the public key of its seed
   */
  static async fromSecretKey(key: string, passphrase?: string) {
    return new InMemorySigner(key, passphrase);
  }

  /**
   *
   * Instantiation of an InMemorySigner instance from a mnemonic
   * @returns InMemorySigner
   * @throws InvalidMnemonicError
   */
  static fromMnemonic(params: FromMnemonicParams) {
    const { secretKey } = deriveMnemonicSecretKey(params);
    return new InMemorySigner(secretKey);
  }

  /**
   *
   * @param key Encoded private key
   * @param passphrase Passphrase to decrypt the private key if it is encrypted
   * @throws InvalidKeyError if the key cannot be decoded, for example a 64-byte `edsk` whose second half is not the public key of its seed
   *
   */
  constructor(key: string, passphrase?: string) {
    const keyPrefixes: KeyPrefix[] = [
      PrefixV2.Ed25519EncryptedSeed,
      PrefixV2.Ed25519Seed,
      PrefixV2.Ed25519SecretKey,
      PrefixV2.Secp256k1EncryptedSecretKey,
      PrefixV2.Secp256k1SecretKey,
      PrefixV2.P256EncryptedSecretKey,
      PrefixV2.P256SecretKey,
      PrefixV2.BLS12_381EncryptedSecretKey,
      PrefixV2.BLS12_381SecretKey,
      PrefixV2.MLDSA44EncryptedSecretKey,
      PrefixV2.MLDSA44SecretKey,
    ];
    const pre = (() => {
      try {
        const [, pre] = b58DecodeAndCheckPrefix(key, keyPrefixes);
        return pre;
      } catch {
        throw new InvalidKeyError(
          `Invalid private key, expecting one of the following prefixes '${keyPrefixes}'.`
        );
      }
    })();

    const encrypted =
      pre === PrefixV2.Ed25519EncryptedSeed ||
      pre === PrefixV2.Secp256k1EncryptedSecretKey ||
      pre === PrefixV2.P256EncryptedSecretKey ||
      pre === PrefixV2.BLS12_381EncryptedSecretKey ||
      pre === PrefixV2.MLDSA44EncryptedSecretKey;

    let decrypt: ((k: Uint8Array) => Uint8Array) | undefined;
    if (encrypted) {
      if (!passphrase) {
        throw new InvalidPassphraseError('No passphrase provided to decrypt encrypted key');
      }
      decrypt = (data: Uint8Array) => {
        // Noble rejects Buffer salts under jsdom/SSR realm boundaries. Normalize into this realm.
        const salt = Uint8Array.from(data.subarray(0, 8));
        const encryptedSk = data.subarray(8);
        const encryptionKey = pbkdf2(sha512, passphrase, salt, { c: 32768, dkLen: 32 });

        // Zero nonce is safe here: Tezos encrypted key format uses a fresh random salt per
        // encryption, producing a unique PBKDF2-derived key each time. The (key, nonce) pair
        // never repeats, satisfying NaCl secretbox requirements. This matches octez-client.
        // See: https://gitlab.com/tezos/tezos/-/blob/master/src/lib_signer_backends/encrypted.ml
        const res = openSecretBox(
          new Uint8Array(encryptionKey),
          new Uint8Array(24), // zero nonce - uniqueness provided by per-encryption derived key
          new Uint8Array(encryptedSk)
        );
        if (!res) {
          throw new Error("can't decrypt secret key");
        }
        return res;
      };
    }

    switch (pre) {
      case PrefixV2.Ed25519EncryptedSeed:
      case PrefixV2.Ed25519Seed:
      case PrefixV2.Ed25519SecretKey:
        this.#key = new EdKey(key, decrypt);
        break;

      case PrefixV2.Secp256k1EncryptedSecretKey:
      case PrefixV2.Secp256k1SecretKey:
      case PrefixV2.P256EncryptedSecretKey:
      case PrefixV2.P256SecretKey:
        this.#key = new ECKey(key, decrypt);
        break;

      case PrefixV2.BLS12_381EncryptedSecretKey:
      case PrefixV2.BLS12_381SecretKey:
        this.#key = new BLSKey(key, decrypt);
        break;

      case PrefixV2.MLDSA44EncryptedSecretKey:
      case PrefixV2.MLDSA44SecretKey:
        this.#key = new MLDSAKey(key, decrypt);
        break;
    }
  }

  /**
   *
   * @param message Bytes to sign
   * @param watermark Watermark to append to the bytes
   */
  async sign(message: string | Uint8Array, watermark?: Uint8Array): Promise<SignResult> {
    const msg = typeof message == 'string' ? hex2buf(message) : message;
    const watermarkMsg = watermark !== undefined ? mergebuf(watermark, msg) : msg;
    const {
      rawSignature,
      sig: signature,
      prefixSig: prefixedSignature,
    } = this.#key.sign(watermarkMsg);
    // Variable-length operation signatures carry the signature-prefix marker
    // and scheme tag before the complete signature payload (Octez signature_v3).
    const signatureTag =
      this.#key instanceof MLDSAKey ? 4 : this.#key instanceof BLSKey ? 3 : undefined;
    const signatureBytes =
      signatureTag === undefined
        ? rawSignature
        : mergebuf(new Uint8Array([255, signatureTag]), rawSignature);
    return {
      bytes: buf2hex(msg),
      sig: signature,
      prefixSig: prefixedSignature,
      sbytes: buf2hex(mergebuf(msg, signatureBytes)),
    };
  }

  async provePossession(overridePublicKey?: string): Promise<RawSignResult> {
    if (isPOP(this.#key)) {
      return this.#key.provePossession(overridePublicKey);
    } else {
      throw new ProhibitedActionError('Only BLS keys can prove possession');
    }
  }

  get canProvePossession(): boolean {
    return isPOP(this.#key);
  }

  /**
   * @returns Encoded public key
   */
  publicKey(): Promise<string> {
    return Promise.resolve(String(this.#key.publicKey()));
  }

  /**
   * @returns Encoded public key hash
   */
  publicKeyHash(): Promise<string> {
    return Promise.resolve(this.#key.publicKey().hash());
  }

  /**
   * @returns Encoded private key
   */
  secretKey(): Promise<string> {
    return Promise.resolve(this.#key.secretKey());
  }
}

export function publicKeyFromString(src: string): PublicKey {
  const [keyData, pre] = b58DecodeAndCheckPrefix(src, [
    PrefixV2.Ed25519PublicKey,
    PrefixV2.Secp256k1PublicKey,
    PrefixV2.P256PublicKey,
    PrefixV2.BLS12_381PublicKey,
    PrefixV2.MLDSA44PublicKey,
  ]);

  switch (pre) {
    case PrefixV2.Ed25519PublicKey:
      return new EdPublicKey(keyData);
    case PrefixV2.Secp256k1PublicKey:
      return new ECPublicKey(keyData, 'secp256k1');
    case PrefixV2.P256PublicKey:
      return new ECPublicKey(keyData, 'p256');
    case PrefixV2.BLS12_381PublicKey:
      return new BLSPublicKey(keyData);
    case PrefixV2.MLDSA44PublicKey:
      return new MLDSAPublicKey(keyData);
  }
}

/**
 * Signer interface which is used across taquito in order to sign and inject operation
 */
export interface Signer {
  /**
   * @param op Message to sign
   * @param magicByte Magic bytes 11 for block, 12 for preattestation, 13 for attestation, 3 for generic, 5 for the PACK format of michelson
   * Sign the message and return an object with bytes, sig, prefixSig and sbytes
   */
  sign(op: string, magicByte?: Uint8Array): Promise<SignResult>;
  /**
   * Return the public key of the account used by the signer
   */
  publicKey(): Promise<string>;

  /**
   * Return the public key hash of the account used by the signer
   */
  publicKeyHash(): Promise<string>;

  /**
   * Optionally return the secret key of the account used by the signer
   */
  secretKey(): Promise<string | undefined>;

  /**
   * Sign the public key to prove possession for bls key and return an object with bytes, sig, prefixSig and sbytes
   */
  provePossession?(): Promise<RawSignResult>;
}

export interface SignResult {
  bytes: string;
  // Base58 untyped signature ('sig...'). BLS (tz4) and ML-DSA (tz5) signatures have no
  // untyped encoding, so for them this equals prefixSig ('BLsig...' or 'mdsig...').
  sig: string;
  prefixSig: string; // Base58 typed signature
  sbytes: string; // bytes + signature
}

export interface RawSignResult {
  // Base58 untyped signature ('sig...'). BLS (tz4) and ML-DSA (tz5) signatures have no
  // untyped encoding, so for them this equals prefixSig ('BLsig...' or 'mdsig...').
  sig: string;
  prefixSig: string; // Base58 typed signature
  rawSignature: Uint8Array;
}

import * as sapling from '../sapling-wasm';
import BigNumberJs from 'bignumber.js';
type BigNumber = InstanceType<typeof BigNumberJs>;
const BigNumber = BigNumberJs;
import { buf2hex, hex2buf, mergebuf } from '@taquito/utils';
import { CommitmentsAndCiphertexts, SaplingDiffResponse } from '@taquito/rpc';
import { blake2b } from 'blakejs';
import { openSecretBox } from '@stablelib/nacl';
import { InMemoryViewingKey } from '../sapling-keys/in-memory-viewing-key';
import { convertValueToBigNumber, readableFormat } from './helpers';
import { KDF_KEY, OCK_KEY } from '../constants';
import { Input, SaplingContractId, SaplingIncomingAndOutgoingTransaction } from '../types';
import { SaplingTransactionViewerError } from '../errors';
import { TzReadProvider } from '@taquito/taquito';

/**
 * Allows to retrieve and decrypt sapling transactions using on a viewing key
 *
 * @param inMemoryViewingKey Holds the sapling viewing key
 * @param saplingContractId Address of the sapling contract or sapling id if the smart contract contains multiple sapling states
 * @param readProvider Allows to read data from the blockchain
 */
export class SaplingTransactionViewer {
  #viewingKeyProvider: InMemoryViewingKey;
  #readProvider: TzReadProvider;
  #saplingContractId: SaplingContractId;

  constructor(
    inMemoryViewingKey: InMemoryViewingKey,
    saplingContractId: SaplingContractId,
    readProvider: TzReadProvider
  ) {
    this.#viewingKeyProvider = inMemoryViewingKey;
    this.#saplingContractId = saplingContractId;
    this.#readProvider = readProvider;
  }

  /**
   * Retrieve the unspent balance associated with the configured viewing key and sapling state
   *
   * @returns the balance in mutez represented as a BigNumber
   *
   */
  async getBalance(): Promise<BigNumber> {
    let balance = new BigNumber(0);
    const { commitments_and_ciphertexts, nullifiers } = await this.getSaplingDiff();
    for (let i = 0; i < commitments_and_ciphertexts.length; i++) {
      const decrypted = await this.decryptCiphertextAsReceiver(commitments_and_ciphertexts[i]);
      if (decrypted) {
        const valueBigNumber = convertValueToBigNumber(decrypted.value);
        const isSpent = await this.isSpent(
          decrypted.paymentAddress,
          valueBigNumber.toString(),
          decrypted.randomCommitmentTrapdoor,
          i,
          nullifiers
        );
        if (!isSpent) {
          balance = balance.plus(valueBigNumber);
        }
      }
    }
    return balance;
  }

  /**
   * Retrieve all the incoming and outgoing transactions associated with the configured viewing key.
   * The response properties are in Uint8Array format; use the getIncomingAndOutgoingTransactions method for readable properties
   *
   * Each incoming and outgoing entry has a `position`, the index of its note in the pool's commitment list.
   * A note the viewing key both sent and received appears in both lists with the same position.
   */
  async getIncomingAndOutgoingTransactionsRaw() {
    const incoming = [];
    // Declared with an optional position so that objects written for 25.2.0, which had none,
    // still type-check. Every entry built here has one.
    const outgoing: Array<Omit<Input, 'position'> & { position?: number }> = [];

    const { commitments_and_ciphertexts, nullifiers } = await this.getSaplingDiff();

    for (let i = 0; i < commitments_and_ciphertexts.length; i++) {
      const decryptedAsReceiver = await this.decryptCiphertextAsReceiver(
        commitments_and_ciphertexts[i]
      );
      const decryptedAsSender = await this.decryptCiphertextAsSender(
        commitments_and_ciphertexts[i]
      );
      if (decryptedAsReceiver) {
        const balance = convertValueToBigNumber(decryptedAsReceiver.value);
        const isSpent = await this.isSpent(
          decryptedAsReceiver.paymentAddress,
          balance.toString(),
          decryptedAsReceiver.randomCommitmentTrapdoor,
          i,
          nullifiers
        );
        incoming.push({ ...decryptedAsReceiver, isSpent, position: i });
      }
      if (decryptedAsSender) {
        outgoing.push({ ...decryptedAsSender, position: i });
      }
    }
    return {
      incoming,
      outgoing,
    };
  }

  /**
   * Retrieve all the incoming and outgoing decoded transactions associated with the configured viewing key
   *
   * Each entry has the `position` of its note in the pool. Change from a spend is a note the key both
   * sent and received, so it appears in both lists with the same position. A deliberate payment to one
   * of the key's own addresses looks the same, so positions alone don't say whether a note is change.
   */
  async getIncomingAndOutgoingTransactions(): Promise<SaplingIncomingAndOutgoingTransaction> {
    const tx = await this.getIncomingAndOutgoingTransactionsRaw();
    const incoming = tx.incoming.map(({ isSpent, position, ...rest }) => {
      return { ...readableFormat(rest), isSpent, position };
    });
    const outgoing = tx.outgoing.map(({ position, ...rest }) => {
      return { ...readableFormat(rest), position };
    });
    return { incoming, outgoing };
  }

  private async getSaplingDiff() {
    let saplingDiffResponse: SaplingDiffResponse;
    if (this.#saplingContractId.saplingId) {
      saplingDiffResponse = await this.#readProvider.getSaplingDiffById(
        { id: this.#saplingContractId.saplingId },
        'head'
      );
    } else if (this.#saplingContractId.contractAddress) {
      saplingDiffResponse = await this.#readProvider.getSaplingDiffByContract(
        this.#saplingContractId.contractAddress,
        'head'
      );
    } else {
      throw new SaplingTransactionViewerError(
        'A contract address or a sapling id was expected in the SaplingTransactionViewer constructor.'
      );
    }
    return saplingDiffResponse;
  }

  private async decryptCiphertextAsReceiver(
    commitmentsAndCiphertexts: CommitmentsAndCiphertexts
  ): Promise<Omit<Input, 'position'> | undefined> {
    const commitment = commitmentsAndCiphertexts[0];
    const { epk, payload_enc, nonce_enc } = commitmentsAndCiphertexts[1];

    const incomingViewingKey = await this.#viewingKeyProvider.getIncomingViewingKey();
    const keyAgreement = await sapling.keyAgreement(epk, incomingViewingKey);
    const keyAgreementHash = blake2b(keyAgreement, KDF_KEY, 32);

    const decrypted = await this.decryptCiphertext(
      keyAgreementHash,
      hex2buf(nonce_enc),
      hex2buf(payload_enc)
    );

    if (decrypted) {
      const {
        diversifier,
        value,
        randomCommitmentTrapdoor: rcm,
        memo,
      } = this.extractTransactionProperties(decrypted);
      const paymentAddress = await sapling.getRawPaymentAddressFromIncomingViewingKey(
        incomingViewingKey,
        diversifier
      );

      try {
        const valid = await sapling.verifyCommitment(
          commitment,
          paymentAddress,
          convertValueToBigNumber(value).toString(),
          rcm
        );
        if (valid) {
          return { value, memo, paymentAddress, randomCommitmentTrapdoor: rcm };
        }
      } catch (ex: any) {
        if (!/invalid value/.test(ex)) {
          throw ex;
        }
      }
    }
  }

  private async decryptCiphertextAsSender(
    commitmentsAndCiphertexts: CommitmentsAndCiphertexts
  ): Promise<Omit<Input, 'position'> | undefined> {
    const commitment = commitmentsAndCiphertexts[0];
    const { epk, payload_enc, nonce_enc, payload_out, nonce_out, cv } =
      commitmentsAndCiphertexts[1];

    const outgoingViewingKey = await this.#viewingKeyProvider.getOutgoingViewingKey();
    const concat = cv.concat(commitment, epk, buf2hex(outgoingViewingKey));
    const outgoingCipherKey = blake2b(hex2buf(concat), OCK_KEY, 32);

    const decryptedOut = await this.decryptCiphertext(
      outgoingCipherKey,
      hex2buf(nonce_out),
      hex2buf(payload_out)
    );

    if (decryptedOut) {
      const { recipientDiversifiedTransmissionKey: pkd, ephemeralPrivateKey: esk } =
        this.extractPkdAndEsk(decryptedOut);
      const keyAgreement = await sapling.keyAgreement(pkd, esk);
      const keyAgreementHash = blake2b(keyAgreement, KDF_KEY, 32);

      const decryptedEnc = await this.decryptCiphertext(
        keyAgreementHash,
        hex2buf(nonce_enc),
        hex2buf(payload_enc)
      );

      if (decryptedEnc) {
        const {
          diversifier,
          value,
          randomCommitmentTrapdoor: rcm,
          memo,
        } = this.extractTransactionProperties(decryptedEnc);
        const paymentAddress = mergebuf(diversifier, pkd);

        try {
          const isValid = await sapling.verifyCommitment(
            commitment,
            paymentAddress,
            convertValueToBigNumber(value).toString(),
            rcm
          );
          if (isValid) {
            return { value, memo, paymentAddress, randomCommitmentTrapdoor: rcm };
          }
        } catch (ex: any) {
          if (!/invalid value/.test(ex)) {
            throw ex;
          }
        }
      }
    }
  }

  private async decryptCiphertext(
    keyAgreementHash: Uint8Array,
    nonce: Uint8Array,
    payload: Uint8Array
  ) {
    return openSecretBox(keyAgreementHash, nonce, payload);
  }

  private extractTransactionProperties(decrypted: Uint8Array) {
    return {
      diversifier: decrypted.slice(0, 11),
      value: decrypted.slice(11, 19),
      randomCommitmentTrapdoor: decrypted.slice(19, 51),
      memoSize: decrypted.slice(51, 55),
      memo: decrypted.slice(55),
    };
  }

  private extractPkdAndEsk(decrypted: Uint8Array) {
    return {
      recipientDiversifiedTransmissionKey: decrypted.slice(0, 32),
      ephemeralPrivateKey: decrypted.slice(32),
    };
  }

  private async isSpent(
    address: Uint8Array,
    value: string,
    randomCommitmentTrapdoor: Uint8Array,
    position: number,
    nullifiers: string[]
  ) {
    const computedNullifier = await sapling.computeNullifier(
      this.#viewingKeyProvider.getFullViewingKey(),
      address,
      value,
      randomCommitmentTrapdoor,
      position
    );
    return nullifiers.includes(buf2hex(computedNullifier));
  }
}

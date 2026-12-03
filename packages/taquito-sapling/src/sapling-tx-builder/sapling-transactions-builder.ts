import { concatBytes } from '@noble/hashes/utils.js';
import { shuffleOutputs } from './shuffle-outputs';
import { InvalidSaplingOutputOrderError, SpendingKeyRequiredError } from '../errors';
import { blake2b } from 'blakejs';
import { secretBox } from '@stablelib/nacl';
import { DEFAULT_MEMO, KDF_KEY, OCK_KEY } from '../constants';
import { SaplingForger } from '../sapling-forger/sapling-forger';
import BigNumberJs from 'bignumber.js';
type BigNumber = InstanceType<typeof BigNumberJs>;
const BigNumber = BigNumberJs;
import {
  Input,
  SaplingTransactionOutput,
  SaplingTransactionInput,
  ParametersBindingSig,
  SaplingTransactionInputSelection,
  ParametersOutputDescription,
  ParametersCiphertext,
  Ciphertext,
  SaplingContractDetails,
  SaplingTransaction,
  SaplingTransactionParams,
} from '../types';
import { SaplingDiffResponse } from '@taquito/rpc';
import { b58DecodeAndCheckPrefix, PrefixV2 } from '@taquito/utils';
import { TzReadProvider } from '@taquito/taquito';
import { convertValueToBigNumber } from '../sapling-tx-viewer/helpers';
import { SaplingState } from '../sapling-state/sapling-state';
import { SaplingWrapper } from '../sapling-module-wrapper';
import { InMemorySpendingKey } from '../sapling-keys/in-memory-spending-key';
import { InMemoryProvingKey } from '../sapling-keys/in-memory-proving-key';

/**
 * Build Sapling transactions with application-defined bound data.
 *
 * The caller validates recipients, amounts and memos, selects spendable inputs,
 * and passes the same bound data to this builder and `SaplingForger`.
 * Configure proving parameters with `initSapling` before generating proofs.
 *
 * `keys.saplingSigner` is only needed to spend notes (`createSaplingTx`). Shielding with
 * `createShieldedTx` creates outputs only and never reads a key, so an application can shield
 * to any payment address without holding a spending key.
 */
export class SaplingTransactionBuilder {
  #inMemorySpendingKey: InMemorySpendingKey | undefined;
  #inMemoryProvingKey: InMemoryProvingKey | undefined;
  #saplingForger: SaplingForger;
  #contractAddress: string;
  #saplingId: string | undefined;
  #memoSize: number;
  #outputOrder: 'preserve' | 'randomized';
  #readProvider: TzReadProvider;
  #saplingWrapper: SaplingWrapper;
  #chainId: string | undefined;
  #saplingState: SaplingState;

  constructor(
    keys: {
      saplingSigner?: InMemorySpendingKey;
      saplingProver?: InMemoryProvingKey;
    },
    saplingForger: SaplingForger,
    saplingContractDetails: SaplingContractDetails,
    readProvider: TzReadProvider,
    saplingWrapper = new SaplingWrapper()
  ) {
    this.#saplingForger = saplingForger;
    this.#contractAddress = saplingContractDetails.contractAddress;
    this.#memoSize = saplingContractDetails.memoSize;
    this.#outputOrder =
      saplingContractDetails.outputOrder === undefined
        ? 'preserve'
        : saplingContractDetails.outputOrder;
    if (this.#outputOrder !== 'preserve' && this.#outputOrder !== 'randomized') {
      throw new InvalidSaplingOutputOrderError();
    }
    this.#inMemorySpendingKey = keys.saplingSigner;
    this.#inMemoryProvingKey = keys.saplingProver;
    this.#saplingState = new SaplingState(32);
    this.#saplingId = saplingContractDetails.saplingId;
    this.#saplingWrapper = saplingWrapper;
    this.#readProvider = readProvider;
  }

  /**
   * Create recipient notes for a shielded deposit.
   * @param saplingTransactionParams Recipient payment addresses, base-unit amounts and memos.
   * @param txTotalAmount Total deposit in base units, without tez-to-mutez conversion.
   * @param boundData Contract-specific bytes included in the binding signature.
   * Pass the same bytes to the forger when serializing the transaction.
   * @returns Transaction descriptions, signature and balance for the forger.
   */
  async createShieldedTx(
    saplingTransactionParams: SaplingTransactionParams[],
    txTotalAmount: BigNumberJs.Value,
    boundData: Uint8Array
  ): Promise<Pick<SaplingTransaction, 'inputs' | 'outputs' | 'signature' | 'balance'>> {
    const balance = this.calculateTransactionBalance('0', new BigNumber(txTotalAmount).toString());

    const { signature, inputs, outputs } = await this.#saplingWrapper.withProvingContext(
      async (saplingContext: number) => {
        const outputs: SaplingTransactionOutput[] = [];
        const inputs: SaplingTransactionInput[] = [];

        for (const i in saplingTransactionParams) {
          const [address] = b58DecodeAndCheckPrefix(saplingTransactionParams[i].to, [
            PrefixV2.SaplingAddress,
          ]);
          outputs.push(
            await this.prepareSaplingOutputDescription({
              saplingContext,
              address,
              amount: saplingTransactionParams[i].amount,
              memo: saplingTransactionParams[i].memo,
              randomCommitmentTrapdoor: await this.#saplingWrapper.randR(),
            })
          );
        }

        if (this.#outputOrder === 'randomized') {
          shuffleOutputs(outputs, (length) => this.#saplingWrapper.getRandomBytes(length));
        }

        const signature = await this.createBindingSignature({
          saplingContext,
          inputs,
          outputs,
          balance,
          boundData,
        });
        return { signature, inputs, outputs };
      }
    );

    return {
      inputs,
      outputs,
      signature,
      balance,
    };
  }

  /**
   * Spend selected notes for a private transfer or withdrawal.
   * A withdrawal with positive selected inputs creates a payback note, even when its value is zero.
   * @param saplingTransactionParams Recipient notes. Use an empty list for a withdrawal.
   * @param txTotalAmount Amount to transfer or withdraw in base units.
   * @param boundData Contract-specific bytes included in the binding signature.
   * Pass the same bytes to the forger when serializing the transaction.
   * @param chosenInputs Unspent inputs and their total value. The caller must ensure this
   * total covers the amount; this low-level method does not perform the toolkit balance check.
   * @returns Transaction descriptions, signature and balance for the forger.
   * The caller supplies a consistent Sapling root when forging the transaction.
   * @throws {@link SpendingKeyRequiredError} when the builder was created without `saplingSigner`
   */
  async createSaplingTx(
    saplingTransactionParams: SaplingTransactionParams[],
    txTotalAmount: BigNumberJs.Value,
    boundData: Uint8Array,
    chosenInputs: SaplingTransactionInputSelection
  ) {
    const spendingKey = this.#requireSpendingKey();
    const sumSelectedInputs = new BigNumber(chosenInputs.sumSelectedInputs);
    const saplingViewer = await spendingKey.getSaplingViewingKeyProvider();
    const outgoingViewingKey = await saplingViewer.getOutgoingViewingKey();

    const { signature, balance, inputs, outputs } = await this.#saplingWrapper.withProvingContext(
      async (saplingContext: number) => {
        const outputs: SaplingTransactionOutput[] = [];
        const inputs: SaplingTransactionInput[] = [];

        inputs.push(
          ...(await this.prepareSaplingSpendDescription(saplingContext, chosenInputs.inputsToSpend))
        );

        let sumAmountOutput = new BigNumber(0);

        for (const i in saplingTransactionParams) {
          sumAmountOutput = sumAmountOutput.plus(new BigNumber(saplingTransactionParams[i].amount));
          const [address] = b58DecodeAndCheckPrefix(saplingTransactionParams[i].to, [
            PrefixV2.SaplingAddress,
          ]);
          outputs.push(
            await this.prepareSaplingOutputDescription({
              saplingContext,
              address,
              amount: saplingTransactionParams[i].amount,
              memo: saplingTransactionParams[i].memo,
              randomCommitmentTrapdoor: await this.#saplingWrapper.randR(),
              outgoingViewingKey,
            })
          );
        }

        if (sumSelectedInputs.isGreaterThan(sumAmountOutput)) {
          const payBackAddress = (await saplingViewer.getAddress()).address;
          const [address] = b58DecodeAndCheckPrefix(payBackAddress, [PrefixV2.SaplingAddress]);
          const { payBackOutput, payBackAmount } = await this.createPaybackOutput(
            {
              saplingContext,
              address,
              amount: new BigNumber(txTotalAmount).toString(),
              memo: DEFAULT_MEMO,
              randomCommitmentTrapdoor: await this.#saplingWrapper.randR(),
              outgoingViewingKey: outgoingViewingKey,
            },
            sumSelectedInputs
          );

          sumAmountOutput = sumAmountOutput.plus(new BigNumber(payBackAmount));
          outputs.push(payBackOutput);
        }

        const balance = this.calculateTransactionBalance(
          sumSelectedInputs.toString(),
          sumAmountOutput.toString()
        );

        if (this.#outputOrder === 'randomized') {
          shuffleOutputs(outputs, (length) => this.#saplingWrapper.getRandomBytes(length));
        }

        const signature = await this.createBindingSignature({
          saplingContext,
          inputs,
          outputs,
          balance,
          boundData,
        });

        return { signature, balance, inputs, outputs };
      }
    );

    return {
      inputs,
      outputs,
      signature,
      balance,
    };
  }

  // sum of values of inputs minus sums of values of output equals balance
  calculateTransactionBalance(inputTotal: string, outputTotal: string) {
    return new BigNumber(inputTotal).minus(new BigNumber(outputTotal));
  }

  /**
   * Build a single Sapling output description and encrypted note ciphertext.
   * Callers invoking this low-level helper directly must supply a freshly sampled
   * `randomCommitmentTrapdoor` (`rcm`) for each output; never reuse a trapdoor
   * across outputs or as an ephemeral private key.
   */
  async prepareSaplingOutputDescription(
    parametersOutputDescription: ParametersOutputDescription
  ): Promise<SaplingTransactionOutput> {
    const ephemeralPrivateKey = await this.#saplingWrapper.randR();
    const { commitmentValue, commitment, proof } =
      await this.#saplingWrapper.preparePartialOutputDescription({
        saplingContext: parametersOutputDescription.saplingContext,
        address: parametersOutputDescription.address,
        randomCommitmentTrapdoor: parametersOutputDescription.randomCommitmentTrapdoor,
        ephemeralPrivateKey,
        amount: parametersOutputDescription.amount,
      });

    const diversifier = await this.#saplingWrapper.getDiversifiedFromRawPaymentAddress(
      parametersOutputDescription.address
    );
    const ephemeralPublicKey = await this.#saplingWrapper.deriveEphemeralPublicKey(
      diversifier,
      ephemeralPrivateKey
    );
    const outgoingCipherKey = parametersOutputDescription.outgoingViewingKey
      ? blake2b(
          concatBytes(
            commitmentValue,
            commitment,
            ephemeralPublicKey,
            parametersOutputDescription.outgoingViewingKey
          ),
          OCK_KEY,
          32
        )
      : this.#saplingWrapper.getRandomBytes(32);
    const ciphertext = await this.encryptCiphertext({
      address: parametersOutputDescription.address,
      ephemeralPrivateKey,
      diversifier,
      outgoingCipherKey,
      amount: parametersOutputDescription.amount,
      randomCommitmentTrapdoor: parametersOutputDescription.randomCommitmentTrapdoor,
      memo: parametersOutputDescription.memo,
    });

    return {
      commitment,
      proof,
      ciphertext: {
        ...ciphertext,
        commitmentValue,
        ephemeralPublicKey,
      },
    };
  }

  /**
   * Build and sign a spend description for each input, with a Merkle witness read from the pool.
   * @param saplingContext Sapling proving context that `createSaplingTx` opens
   * @param inputsToSpend Notes to spend
   * @throws {@link SpendingKeyRequiredError} when the builder was created without `saplingSigner`
   */
  async prepareSaplingSpendDescription(saplingContext: number, inputsToSpend: Input[]) {
    const spendingKey = this.#requireSpendingKey();
    let stateDiff: SaplingDiffResponse;
    if (this.#saplingId) {
      stateDiff = await this.#readProvider.getSaplingDiffById({ id: this.#saplingId }, 'head');
    } else {
      stateDiff = await this.#readProvider.getSaplingDiffByContract(this.#contractAddress, 'head');
    }

    const stateTree = await this.#saplingState.getStateTree(stateDiff, true);

    const saplingSpendDescriptions: SaplingTransactionInput[] = [];

    for (let i = 0; i < inputsToSpend.length; i++) {
      const amount = convertValueToBigNumber(inputsToSpend[i].value).toString();
      const witness = await this.#saplingState.getWitness(
        stateTree,
        new BigNumber(inputsToSpend[i].position)
      );

      const publicKeyReRandomization = await this.#saplingWrapper.randR();
      const unsignedSpendDescription = this.#inMemoryProvingKey
        ? await this.#inMemoryProvingKey.prepareSpendDescription({
            saplingContext,
            address: inputsToSpend[i].paymentAddress,
            randomCommitmentTrapdoor: inputsToSpend[i].randomCommitmentTrapdoor,
            publicKeyReRandomization,
            amount,
            root: stateDiff.root,
            witness,
          })
        : await spendingKey.prepareSpendDescription({
            saplingContext,
            address: inputsToSpend[i].paymentAddress,
            randomCommitmentTrapdoor: inputsToSpend[i].randomCommitmentTrapdoor,
            publicKeyReRandomization,
            amount,
            root: stateDiff.root,
            witness,
          });

      const unsignedSpendDescriptionBytes =
        this.#saplingForger.forgeUnsignedTxInput(unsignedSpendDescription);
      const hash = blake2b(unsignedSpendDescriptionBytes, await this.getAntiReplay(), 32);
      const spendDescription = await spendingKey.signSpendDescription({
        publicKeyReRandomization,
        unsignedSpendDescription,
        hash,
      });

      if (spendDescription.signature === undefined) {
        throw new Error('Spend signing failed');
      }
      saplingSpendDescriptions.push(spendDescription);
    }

    return saplingSpendDescriptions;
  }

  /**
   * Encrypt a Sapling note plaintext and outgoing ciphertext for a single output.
   * Callers invoking this low-level helper directly must pass the freshly sampled
   * `randomCommitmentTrapdoor` (`rcm`) used for this output's commitment and a
   * separately sampled `ephemeralPrivateKey`.
   */
  async encryptCiphertext(
    parametersCiphertext: ParametersCiphertext
  ): Promise<Pick<Ciphertext, 'payloadEnc' | 'nonceEnc' | 'payloadOut' | 'nonceOut'>> {
    const recipientDiversifiedTransmissionKey =
      await this.#saplingWrapper.getPkdFromRawPaymentAddress(parametersCiphertext.address);
    const keyAgreement = await this.#saplingWrapper.keyAgreement(
      recipientDiversifiedTransmissionKey,
      parametersCiphertext.ephemeralPrivateKey
    );
    const keyAgreementHash = blake2b(keyAgreement, KDF_KEY, 32);
    const nonceEnc = this.#saplingWrapper.getRandomBytes(24);

    const transactionPlaintext = this.#saplingForger.forgeTransactionPlaintext({
      diversifier: parametersCiphertext.diversifier,
      amount: parametersCiphertext.amount,
      randomCommitmentTrapdoor: parametersCiphertext.randomCommitmentTrapdoor,
      memoSize: this.#memoSize * 2,
      memo: parametersCiphertext.memo,
    });

    const nonceOut = this.#saplingWrapper.getRandomBytes(24);
    const payloadEnc = secretBox(keyAgreementHash, nonceEnc, transactionPlaintext);
    const payloadOut = secretBox(
      parametersCiphertext.outgoingCipherKey,
      nonceOut,
      concatBytes(recipientDiversifiedTransmissionKey, parametersCiphertext.ephemeralPrivateKey)
    );

    return { payloadEnc, nonceEnc, payloadOut, nonceOut };
  }

  /**
   * Build the change (payback) output description for the remainder of `sumSelectedInputs`.
   * Callers invoking this low-level helper directly must supply a freshly sampled
   * `randomCommitmentTrapdoor` (`rcm`), distinct from any recipient output trapdoors.
   */
  async createPaybackOutput(params: ParametersOutputDescription, sumSelectedInputs: BigNumber) {
    const payBackAmount = sumSelectedInputs.minus(params.amount).toString();
    const payBackOutput = await this.prepareSaplingOutputDescription({
      saplingContext: params.saplingContext,
      address: params.address,
      amount: payBackAmount,
      memo: params.memo,
      randomCommitmentTrapdoor: params.randomCommitmentTrapdoor,
      outgoingViewingKey: params.outgoingViewingKey,
    });

    return { payBackOutput, payBackAmount };
  }

  async createBindingSignature(parametersBindingSig: ParametersBindingSig) {
    const outputs = this.#saplingForger.forgeOutputDescriptions(parametersBindingSig.outputs);
    const inputs = this.#saplingForger.forgeSpendDescriptions(parametersBindingSig.inputs);
    const transactionSigHash = blake2b(
      concatBytes(inputs, outputs, parametersBindingSig.boundData),
      await this.getAntiReplay(),
      32
    );

    return this.#saplingWrapper.createBindingSignature(
      parametersBindingSig.saplingContext,
      parametersBindingSig.balance.toFixed(),
      transactionSigHash
    );
  }

  #requireSpendingKey(): InMemorySpendingKey {
    if (!this.#inMemorySpendingKey) {
      throw new SpendingKeyRequiredError();
    }
    return this.#inMemorySpendingKey;
  }

  async getAntiReplay() {
    let chainId = this.#chainId;
    if (!chainId) {
      chainId = await this.#readProvider.getChainId();
      this.#chainId = chainId;
    }
    return new TextEncoder().encode(`${this.#contractAddress}${chainId}`);
  }
}

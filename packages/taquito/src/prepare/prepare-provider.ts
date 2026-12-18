import { signOperation } from '../operations/sign-operation';
import { Context } from '../context';
import { DetachedIdentity, detachedProof } from './detached-identity';
import {
  OperationContents,
  OpKind,
  VotingPeriodBlockResult,
  PreapplyParams,
  ConstantsResponse,
  MempoolFilterResponse,
} from '@taquito/rpc';
import {
  DelegateParams,
  RevealParams,
  RPCOperation,
  RPCOpWithFee,
  RPCOpWithSource,
  isOpRequireReveal,
  RegisterGlobalConstantParams,
  TransferParams,
  OriginateParams,
  UpdateConsensusKeyParams,
  UpdateCompanionKeyParams,
  TransferTicketParams,
  IncreasePaidStorageParams,
  BallotParams,
  ProposalsParams,
  DrainDelegateParams,
  ParamsWithKind,
  SmartRollupAddMessagesParams,
  SmartRollupOriginateParams,
  SmartRollupExecuteOutboxMessageParams,
  isOpWithFee,
  RegisterDelegateParams,
  ActivationParams,
  StakeParams,
  UnstakeParams,
  FinalizeUnstakeParams,
} from '../operations/types';
import { PreparationProvider, PreparedOperation } from './interface';
import {
  REVEAL_STORAGE_LIMIT,
  Protocols,
  getRevealFee,
  getRevealGasLimit,
  getRevealOperationSize,
} from '../constants';
import { RPCResponseError } from '../errors';
import {
  PublicKeyNotFoundError,
  InvalidOperationKindError,
  DeprecationError,
  InvalidProofError,
  ProhibitedActionError,
} from '@taquito/core';
import { ContractMethodObject } from '../contract/contract-methods/contract-method-object-param';
import { ContractProvider } from '../contract/interface';
import {
  createSetDelegateOperation,
  createTransferOperation,
  createRevealOperation,
  createRegisterGlobalConstantOperation,
  createOriginationOperation,
  createUpdateConsensusKeyOperation,
  createUpdateCompanionKeyOperation,
  createTransferTicketOperation,
  createIncreasePaidStorageOperation,
  createBallotOperation,
  createProposalsOperation,
  createDrainDelegateOperation,
  DefaultContractType,
  ContractStorageType,
  createSmartRollupAddMessagesOperation,
  createSmartRollupOriginateOperation,
  createSmartRollupExecuteOutboxMessageOperation,
  createRegisterDelegateOperation,
  createActivationOperation,
} from '../contract';
import { DEFAULT_FEE_PARAMS, Estimate, feeParamsFromMempoolFilter } from '../estimate/estimate';
import { ForgeParams } from '@taquito/local-forging';
import { Provider } from '../provider';
import BigNumberJs from 'bignumber.js';
type BigNumber = InstanceType<typeof BigNumberJs>;
const BigNumber = BigNumberJs;
import { BlockIdentifier } from '../read-provider/interface';
import {
  b58DecodeAndCheckPrefix,
  PrefixV2,
  publicKeyHashPrefixes,
  publicKeyPrefixes,
} from '@taquito/utils';

interface Limits {
  fee?: number;
  storageLimit?: number;
  gasLimit?: number;
}

interface OperationLimitsOptions {
  opsNeedingGasLimitPatch?: number;
  explicitGasLimitTotal?: BigNumber;
}

import { TzReadProvider } from '../read-provider/interface';

type ProtocolConstants = Awaited<ReturnType<TzReadProvider['getProtocolConstants']>>;

const mergeLimits = (
  userDefinedLimit: Limits,
  defaultLimits: Required<Limits>
): Required<Limits> => {
  return {
    fee: userDefinedLimit.fee ?? defaultLimits.fee,
    gasLimit: userDefinedLimit.gasLimit ?? defaultLimits.gasLimit,
    storageLimit: userDefinedLimit.storageLimit ?? defaultLimits.storageLimit,
  };
};

/**
 * PrepareProvider is a utility class to output the prepared format of an operation
 */
export class PrepareProvider extends Provider implements PreparationProvider {
  private preparedConstants = new WeakMap<PreparedOperation, ProtocolConstants>();

  constructor(
    context: Context,
    private readonly identity?: Readonly<DetachedIdentity>
  ) {
    super(context);
  }

  getProtocolConstantsForPrepared(prepared: PreparedOperation): ProtocolConstants | undefined {
    return this.preparedConstants.get(prepared);
  }

  private async revealProof(): Promise<string> {
    return this.identity
      ? detachedProof(this.identity)
      : (await this.signer.provePossession!()).prefixSig;
  }

  private async getBlockHash(block?: BlockIdentifier) {
    return this.context.readProvider.getBlockHash(block ?? 'head~2');
  }

  private async getProtocolHash() {
    return this.context.readProvider.getNextProtocol('head');
  }

  private async getHeadCounter(pkh: string): Promise<string> {
    return this.context.readProvider.getCounter(pkh, 'head') ?? '0';
  }

  private adjustGasForManagerOperations(
    gasLimitBlock: BigNumber,
    gaslimitOp: BigNumber,
    opsNeedingGasLimitPatch: number,
    explicitGasLimitTotal = new BigNumber(0)
  ) {
    if (opsNeedingGasLimitPatch <= 0) {
      return gaslimitOp;
    }

    const remainingBlockGas = gasLimitBlock.minus(explicitGasLimitTotal);

    if (remainingBlockGas.lte(0)) {
      return new BigNumber(0);
    }

    return BigNumber.min(
      gaslimitOp,
      remainingBlockGas.div(opsNeedingGasLimitPatch).integerValue(BigNumber.ROUND_DOWN)
    );
  }

  private getOperationLimits(
    constants: Pick<
      ConstantsResponse,
      | 'hard_gas_limit_per_operation'
      | 'hard_gas_limit_per_block'
      | 'hard_storage_limit_per_operation'
    >,
    options: OperationLimitsOptions = {}
  ) {
    const {
      hard_gas_limit_per_operation,
      hard_gas_limit_per_block,
      hard_storage_limit_per_operation,
    } = constants;

    return {
      fee: 0,
      gasLimit: this.adjustGasForManagerOperations(
        hard_gas_limit_per_block,
        hard_gas_limit_per_operation,
        options.opsNeedingGasLimitPatch ?? 0,
        options.explicitGasLimitTotal
      ).toNumber(),
      storageLimit: hard_storage_limit_per_operation.toNumber(),
    };
  }

  private async getOperationLimitsForManagerOperation(
    constants: Pick<
      ConstantsResponse,
      | 'hard_gas_limit_per_operation'
      | 'hard_gas_limit_per_block'
      | 'hard_storage_limit_per_operation'
    >,
    publicKeyHash: string,
    kind: OpKind,
    gasLimit?: number
  ) {
    const revealNeeded = await this.isRevealOpNeeded([{ kind } as RPCOperation], publicKeyHash);

    return {
      ...this.getOperationLimits(constants, {
        opsNeedingGasLimitPatch: typeof gasLimit === 'undefined' ? 1 : 0,
        explicitGasLimitTotal: revealNeeded
          ? new BigNumber(getRevealGasLimit(publicKeyHash))
          : undefined,
      }),
      revealNeeded,
    };
  }

  private getFee(op: RPCOpWithFee, counter: number) {
    return {
      counter: `${counter}`,
      fee: typeof op.fee === 'undefined' ? '0' : `${op.fee}`,
      gas_limit: typeof op.gas_limit === 'undefined' ? '0' : `${op.gas_limit}`,
      storage_limit: typeof op.storage_limit === 'undefined' ? '0' : `${op.storage_limit}`,
    };
  }

  private getSource(op: RPCOpWithSource, pkh: string, source: string | undefined) {
    return { source: typeof op.source === 'undefined' ? source || pkh : op.source };
  }

  private async getAutomaticRevealFee(pkh: string) {
    let filter: MempoolFilterResponse;
    try {
      filter = await this.rpc.getMempoolFilter({ include_default: true });
    } catch {
      // Preserve the historical fallback for nodes without a usable filter endpoint.
      return getRevealFee(pkh);
    }

    if (!filter) {
      return getRevealFee(pkh);
    }

    const feeParams = feeParamsFromMempoolFilter(filter);
    if (
      feeParams.minimalFeeMutez === DEFAULT_FEE_PARAMS.minimalFeeMutez &&
      feeParams.feePerGasMutez === DEFAULT_FEE_PARAMS.feePerGasMutez &&
      feeParams.feePerByteMutez === DEFAULT_FEE_PARAMS.feePerByteMutez
    ) {
      // Default-L1 callers use getRevealFee to reserve the exact fee when draining an account.
      return getRevealFee(pkh);
    }

    // Price the gas budget we will actually send, rather than a separately simulated limit.
    return new Estimate(
      getRevealGasLimit(pkh) * 1000,
      REVEAL_STORAGE_LIMIT,
      getRevealOperationSize(pkh),
      0,
      undefined,
      feeParams
    ).suggestedFeeMutez;
  }

  private async addRevealOperationIfNeeded(
    operation: RPCOperation,
    publicKeyHash: string,
    revealNeeded?: boolean
  ) {
    if (isOpRequireReveal(operation)) {
      const ops: RPCOperation[] = [operation];
      const { publicKey, pkh } = await this.getKeys();
      if (revealNeeded ?? (await this.isAccountRevealRequired(publicKeyHash))) {
        if (!publicKey) {
          throw new PublicKeyNotFoundError(pkh);
        }
        const [, pkhPrefix] = b58DecodeAndCheckPrefix(pkh, publicKeyHashPrefixes);
        ops.unshift(
          await createRevealOperation(
            {
              fee: await this.getAutomaticRevealFee(pkh),
              storageLimit: REVEAL_STORAGE_LIMIT,
              gasLimit: getRevealGasLimit(pkh),
              proof:
                pkhPrefix === PrefixV2.BLS12_381PublicKeyHash
                  ? await this.revealProof()
                  : undefined,
            },
            publicKeyHash,
            publicKey
          )
        );
        return ops;
      }
    }
    return operation;
  }

  private async getKeys(): Promise<{
    pkh: string;
    publicKey?: string;
  }> {
    if (this.identity) return this.identity;
    if (!this.context.isAnySignerConfigured()) return this.context.wallet.getIdentity();
    return {
      pkh: await this.signer.publicKeyHash(),
      publicKey: await this.signer.publicKey(),
    };
  }

  private convertIntoArray(op: RPCOperation | RPCOperation[]): RPCOperation[] {
    if (Array.isArray(op)) {
      return [...op];
    } else {
      return [op];
    }
  }

  private getSingleManagerOperationSimulation(
    ops: RPCOperation[],
    gasLimit?: number
  ): PreparedOperation['simulation'] | undefined {
    if (typeof gasLimit !== 'undefined' || ops.length === 0) {
      return;
    }

    return {
      gasLimitPatchableIndexes: [ops.length - 1],
    };
  }

  private withSimulationMetadata(
    preparedOperation: PreparedOperation,
    simulation?: PreparedOperation['simulation'],
    protocolConstants?: ProtocolConstants
  ): PreparedOperation {
    if (protocolConstants) {
      this.preparedConstants.set(preparedOperation, protocolConstants);
    }
    if (!simulation) {
      return preparedOperation;
    }

    // Keep retry bookkeeping available to estimation without changing the
    // enumerable shape of single-op prepared results.
    Object.defineProperty(preparedOperation, 'simulation', {
      value: simulation,
      configurable: true,
      enumerable: false,
      writable: true,
    });

    return preparedOperation;
  }

  private constructOpContents(
    ops: RPCOperation[],
    headCounter: number,
    pkh: string,
    source?: string | undefined,
    currentVotingPeriod?: VotingPeriodBlockResult
  ): OperationContents[] {
    // Each preparation owns its counter sequence, including any automatic reveal.
    let counter = headCounter;
    return ops.map((op: RPCOperation) => {
      switch (op.kind) {
        case OpKind.ACTIVATION:
        case OpKind.DRAIN_DELEGATE:
          return {
            ...op,
          };
        case OpKind.ORIGINATION:
          return {
            ...op,
            balance: typeof op.balance !== 'undefined' ? `${op.balance}` : '0',
            ...this.getSource(op, pkh, source),
            ...this.getFee(op, ++counter),
          };
        case OpKind.TRANSACTION: {
          const cops = {
            ...op,
            amount: typeof op.amount !== 'undefined' ? `${op.amount}` : '0',
            ...this.getSource(op, pkh, source),
            ...this.getFee(op, ++counter),
          };
          if (cops.source.toLowerCase().startsWith('kt1')) {
            throw new DeprecationError(
              `KT1 addresses are not supported as source since ${Protocols.PsBabyM1}`
            );
          }
          return cops;
        }
        case OpKind.REVEAL:
        case OpKind.DELEGATION:
        case OpKind.REGISTER_GLOBAL_CONSTANT:
        case OpKind.UPDATE_CONSENSUS_KEY:
        case OpKind.UPDATE_COMPANION_KEY:
        case OpKind.SMART_ROLLUP_ADD_MESSAGES:
        case OpKind.SMART_ROLLUP_ORIGINATE:
        case OpKind.SMART_ROLLUP_EXECUTE_OUTBOX_MESSAGE:
          return {
            ...op,
            ...this.getSource(op, pkh, source),
            ...this.getFee(op, ++counter),
          };
        case OpKind.TRANSFER_TICKET:
          return {
            ...op,
            ticket_amount: `${op.ticket_amount}`,
            ...this.getSource(op, pkh, source),
            ...this.getFee(op, ++counter),
          };
        case OpKind.INCREASE_PAID_STORAGE:
          return {
            ...op,
            amount: `${op.amount}`,
            ...this.getSource(op, pkh, source),
            ...this.getFee(op, ++counter),
          };
        case OpKind.BALLOT:
          if (currentVotingPeriod === undefined) {
            throw new RPCResponseError(`Failed to get the current voting period index`);
          }
          return {
            ...op,
            period: currentVotingPeriod?.voting_period.index,
            ...this.getSource(op, pkh, source),
          };
        case OpKind.PROPOSALS:
          if (currentVotingPeriod === undefined) {
            throw new RPCResponseError(`Failed to get the current voting period index`);
          }
          return {
            ...op,
            period: currentVotingPeriod?.voting_period.index,
            ...this.getSource(op, pkh, source),
          };
        default:
          throw new InvalidOperationKindError((op as RPCOperation).kind);
      }
    });
  }

  /**
   *
   * Method to prepare an activation operation
   * @returns a PreparedOperation object
   */
  async activate({ pkh, secret }: ActivationParams): Promise<PreparedOperation> {
    const op = await createActivationOperation({
      pkh,
      secret,
    });

    const ops = this.convertIntoArray(op);
    const hash = await this.getBlockHash();
    const protocol = await this.getProtocolHash();

    const headCounter = parseInt(await this.getHeadCounter(pkh), 10);
    const contents = this.constructOpContents(ops, headCounter, pkh);

    const preparedOperation = {
      opOb: {
        branch: hash,
        contents,
        protocol,
      },
      counter: headCounter,
    };

    return preparedOperation;
  }

  /**
   *
   * Method to prepare a reveal operation
   * @returns a PreparedOperation object
   */
  async reveal({ fee, gasLimit, storageLimit, proof }: RevealParams): Promise<PreparedOperation> {
    const { pkh, publicKey } = await this.getKeys();

    if (!publicKey) {
      throw new PublicKeyNotFoundError(pkh);
    }

    const [, pkhPrefix] = b58DecodeAndCheckPrefix(pkh, publicKeyHashPrefixes);
    if (pkhPrefix === PrefixV2.BLS12_381PublicKeyHash) {
      if (proof) {
        b58DecodeAndCheckPrefix(proof, [PrefixV2.BLS12_381Signature]); // validate proof to be a bls signature
      } else {
        proof = await this.revealProof();
      }
    } else {
      if (proof) {
        throw new ProhibitedActionError('Proof field is only allowed to reveal a bls account ');
      }
    }
    const protocolConstants = await this.context.readProvider.getProtocolConstants('head');
    const DEFAULT_PARAMS = await this.getOperationLimits(protocolConstants);
    const mergedEstimates = mergeLimits({ fee, storageLimit, gasLimit }, DEFAULT_PARAMS);

    const op = await createRevealOperation(
      {
        fee: mergedEstimates.fee,
        gasLimit: mergedEstimates.gasLimit,
        storageLimit: mergedEstimates.storageLimit,
        proof,
      },
      pkh,
      publicKey
    );

    const ops = this.convertIntoArray(op);

    const hash = await this.getBlockHash();
    const protocol = await this.getProtocolHash();

    const headCounter = parseInt(await this.getHeadCounter(pkh), 10);

    const contents = this.constructOpContents(ops, headCounter, pkh);

    const preparedOperation = {
      opOb: {
        branch: hash,
        contents,
        protocol,
      },
      counter: headCounter,
    };

    return preparedOperation;
  }

  /**
   *
   * Method to prepare an origination operation
   * @param source string or undefined source pkh
   * @returns a PreparedOperation object
   */
  async originate<TContract extends DefaultContractType = DefaultContractType>(
    { fee, storageLimit, gasLimit, ...rest }: OriginateParams<ContractStorageType<TContract>>,
    source?: string
  ): Promise<PreparedOperation> {
    const { pkh } = await this.getKeys();

    const protocolConstants = await this.context.readProvider.getProtocolConstants('head');
    const DEFAULT_PARAMS = await this.getOperationLimitsForManagerOperation(
      protocolConstants,
      pkh,
      OpKind.ORIGINATION,
      gasLimit
    );

    const op = await createOriginationOperation(
      await this.context.parser.prepareCodeOrigination({
        ...rest,
        ...mergeLimits({ fee, storageLimit, gasLimit }, DEFAULT_PARAMS),
      })
    );

    const operation = await this.addRevealOperationIfNeeded(op, pkh, DEFAULT_PARAMS.revealNeeded);
    const ops = this.convertIntoArray(operation);

    const hash = await this.getBlockHash();
    const protocol = await this.getProtocolHash();

    const headCounter = parseInt(await this.getHeadCounter(pkh), 10);

    const contents = this.constructOpContents(ops, headCounter, pkh, source);

    const preparedOperation = {
      opOb: {
        branch: hash,
        contents,
        protocol,
      },
      counter: headCounter,
    };

    return this.withSimulationMetadata(
      preparedOperation,
      this.getSingleManagerOperationSimulation(ops, gasLimit),
      protocolConstants
    );
  }

  /**
   *
   * Method to prepare a transaction operation
   * @returns a PreparedOperation object
   */
  async transaction({
    fee,
    storageLimit,
    gasLimit,
    ...rest
  }: TransferParams): Promise<PreparedOperation> {
    const { pkh } = await this.getKeys();

    const protocolConstants = await this.context.readProvider.getProtocolConstants('head');
    const DEFAULT_PARAMS = await this.getOperationLimitsForManagerOperation(
      protocolConstants,
      pkh,
      OpKind.TRANSACTION,
      gasLimit
    );
    const op = await createTransferOperation({
      ...rest,
      ...mergeLimits({ fee, storageLimit, gasLimit }, DEFAULT_PARAMS),
    });

    const operation = await this.addRevealOperationIfNeeded(op, pkh, DEFAULT_PARAMS.revealNeeded);
    const ops = this.convertIntoArray(operation);

    const hash = await this.getBlockHash();
    const protocol = await this.getProtocolHash();

    const headCounter = parseInt(await this.getHeadCounter(pkh), 10);

    const contents = this.constructOpContents(ops, headCounter, pkh, rest.source);

    const preparedOperation = {
      opOb: {
        branch: hash,
        contents,
        protocol,
      },
      counter: headCounter,
    };

    return this.withSimulationMetadata(
      preparedOperation,
      this.getSingleManagerOperationSimulation(ops, gasLimit),
      protocolConstants
    );
  }

  /**
   *
   * Method to prepare a stake pseudo-operation
   * @returns a PreparedOperation object
   */
  async stake({ fee, storageLimit, gasLimit, ...rest }: StakeParams): Promise<PreparedOperation> {
    const { pkh } = await this.getKeys();

    const protocolConstants = await this.context.readProvider.getProtocolConstants('head');
    const DEFAULT_PARAMS = await this.getOperationLimitsForManagerOperation(
      protocolConstants,
      pkh,
      OpKind.TRANSACTION,
      gasLimit
    );
    const op = await createTransferOperation({
      ...rest,
      to: pkh,
      ...mergeLimits({ fee, storageLimit, gasLimit }, DEFAULT_PARAMS),
      parameter: {
        entrypoint: 'stake',
        value: {
          prim: 'Unit',
        },
      },
    });

    const operation = await this.addRevealOperationIfNeeded(op, pkh, DEFAULT_PARAMS.revealNeeded);
    const ops = this.convertIntoArray(operation);

    const hash = await this.getBlockHash();
    const protocol = await this.getProtocolHash();

    const headCounter = parseInt(await this.getHeadCounter(pkh), 10);
    const contents = this.constructOpContents(ops, headCounter, pkh, rest.source);

    const preparedOperation = {
      opOb: {
        branch: hash,
        contents,
        protocol,
      },
      counter: headCounter,
    };

    return this.withSimulationMetadata(
      preparedOperation,
      this.getSingleManagerOperationSimulation(ops, gasLimit),
      protocolConstants
    );
  }

  /**
   *
   * Method to prepare a unstake pseudo-operation
   * @returns a PreparedOperation object
   */
  async unstake({
    fee,
    storageLimit,
    gasLimit,
    ...rest
  }: UnstakeParams): Promise<PreparedOperation> {
    const { pkh } = await this.getKeys();

    const protocolConstants = await this.context.readProvider.getProtocolConstants('head');
    const DEFAULT_PARAMS = await this.getOperationLimitsForManagerOperation(
      protocolConstants,
      pkh,
      OpKind.TRANSACTION,
      gasLimit
    );
    const op = await createTransferOperation({
      ...rest,
      to: pkh,
      ...mergeLimits({ fee, storageLimit, gasLimit }, DEFAULT_PARAMS),
      parameter: {
        entrypoint: 'unstake',
        value: { prim: 'Unit' },
      },
    });

    const operation = await this.addRevealOperationIfNeeded(op, pkh, DEFAULT_PARAMS.revealNeeded);
    const ops = this.convertIntoArray(operation);

    const hash = await this.getBlockHash();
    const protocol = await this.getProtocolHash();

    const headCounter = parseInt(await this.getHeadCounter(pkh), 10);
    const contents = this.constructOpContents(ops, headCounter, pkh, rest.source);

    const preparedOperation = {
      opOb: {
        branch: hash,
        contents,
        protocol,
      },
      counter: headCounter,
    };

    return this.withSimulationMetadata(
      preparedOperation,
      this.getSingleManagerOperationSimulation(ops, gasLimit),
      protocolConstants
    );
  }

  /**
   *
   * Method to prepare a finalize_unstake pseudo-operation
   * @returns a PreparedOperation object
   */
  async finalizeUnstake({
    fee,
    storageLimit,
    gasLimit,
    to,
    ...rest
  }: FinalizeUnstakeParams): Promise<PreparedOperation> {
    const { pkh } = await this.getKeys();

    const protocolConstants = await this.context.readProvider.getProtocolConstants('head');
    const DEFAULT_PARAMS = await this.getOperationLimitsForManagerOperation(
      protocolConstants,
      pkh,
      OpKind.TRANSACTION,
      gasLimit
    );
    const op = await createTransferOperation({
      ...rest,
      to: to ? to : pkh,
      amount: 0,
      ...mergeLimits({ fee, storageLimit, gasLimit }, DEFAULT_PARAMS),
      parameter: {
        entrypoint: 'finalize_unstake',
        value: { prim: 'Unit' },
      },
    });

    const operation = await this.addRevealOperationIfNeeded(op, pkh, DEFAULT_PARAMS.revealNeeded);
    const ops = this.convertIntoArray(operation);

    const hash = await this.getBlockHash();
    const protocol = await this.getProtocolHash();

    const headCounter = parseInt(await this.getHeadCounter(pkh), 10);
    const contents = this.constructOpContents(ops, headCounter, pkh, rest.source);

    const preparedOperation = {
      opOb: {
        branch: hash,
        contents,
        protocol,
      },
      counter: headCounter,
    };

    return this.withSimulationMetadata(
      preparedOperation,
      this.getSingleManagerOperationSimulation(ops, gasLimit),
      protocolConstants
    );
  }

  /**
   *
   * Method to prepare a delegation operation
   * @returns a PreparedOperation object
   */
  async delegation({
    fee,
    storageLimit,
    gasLimit,
    ...rest
  }: DelegateParams): Promise<PreparedOperation> {
    const { pkh } = await this.getKeys();

    const protocolConstants = await this.context.readProvider.getProtocolConstants('head');
    const DEFAULT_PARAMS = await this.getOperationLimitsForManagerOperation(
      protocolConstants,
      pkh,
      OpKind.DELEGATION,
      gasLimit
    );

    const op = await createSetDelegateOperation({
      ...rest,
      ...mergeLimits({ fee, storageLimit, gasLimit }, DEFAULT_PARAMS),
    });

    const operation = await this.addRevealOperationIfNeeded(op, pkh, DEFAULT_PARAMS.revealNeeded);
    const ops = this.convertIntoArray(operation);

    const hash = await this.getBlockHash();
    const protocol = await this.getProtocolHash();

    const headCounter = parseInt(await this.getHeadCounter(pkh), 10);

    const contents = this.constructOpContents(ops, headCounter, pkh, rest.source);

    const preparedOperation = {
      opOb: {
        branch: hash,
        contents,
        protocol,
      },
      counter: headCounter,
    };

    return this.withSimulationMetadata(
      preparedOperation,
      this.getSingleManagerOperationSimulation(ops, gasLimit),
      protocolConstants
    );
  }

  /**
   *
   * Method to prepare a register delegate operation
   * @param source string or undefined source pkh
   * @returns a PreparedOperation object
   */
  async registerDelegate(
    { fee, storageLimit, gasLimit }: RegisterDelegateParams,
    source?: string
  ): Promise<PreparedOperation> {
    const { pkh } = await this.getKeys();

    const protocolConstants = await this.context.readProvider.getProtocolConstants('head');
    const DEFAULT_PARAMS = await this.getOperationLimitsForManagerOperation(
      protocolConstants,
      pkh,
      OpKind.DELEGATION,
      gasLimit
    );
    const mergedEstimates = mergeLimits({ fee, storageLimit, gasLimit }, DEFAULT_PARAMS);

    const op = await createRegisterDelegateOperation(
      {
        fee: mergedEstimates.fee,
        storageLimit: mergedEstimates.storageLimit,
        gasLimit: mergedEstimates.gasLimit,
      },
      pkh
    );

    const operation = await this.addRevealOperationIfNeeded(op, pkh, DEFAULT_PARAMS.revealNeeded);
    const ops = this.convertIntoArray(operation);

    const hash = await this.getBlockHash();
    const protocol = await this.getProtocolHash();

    const headCounter = parseInt(await this.getHeadCounter(pkh), 10);

    const contents = this.constructOpContents(ops, headCounter, pkh, source);

    const preparedOperation = {
      opOb: {
        branch: hash,
        contents,
        protocol,
      },
      counter: headCounter,
    };

    return this.withSimulationMetadata(
      preparedOperation,
      this.getSingleManagerOperationSimulation(ops, gasLimit),
      protocolConstants
    );
  }

  /**
   *
   * Method to prepare a register_global_constant operation
   * @returns a PreparedOperation object
   */
  async registerGlobalConstant({
    fee,
    storageLimit,
    gasLimit,
    ...rest
  }: RegisterGlobalConstantParams): Promise<PreparedOperation> {
    const { pkh } = await this.getKeys();

    const protocolConstants = await this.context.readProvider.getProtocolConstants('head');
    const DEFAULT_PARAMS = await this.getOperationLimitsForManagerOperation(
      protocolConstants,
      pkh,
      OpKind.REGISTER_GLOBAL_CONSTANT,
      gasLimit
    );

    const op = await createRegisterGlobalConstantOperation({
      ...rest,
      ...mergeLimits({ fee, storageLimit, gasLimit }, DEFAULT_PARAMS),
    });

    const operation = await this.addRevealOperationIfNeeded(op, pkh, DEFAULT_PARAMS.revealNeeded);
    const ops = this.convertIntoArray(operation);

    const hash = await this.getBlockHash();
    const protocol = await this.getProtocolHash();

    const headCounter = parseInt(await this.getHeadCounter(pkh), 10);

    const contents = this.constructOpContents(ops, headCounter, pkh, rest.source);

    const preparedOperation = {
      opOb: {
        branch: hash,
        contents,
        protocol,
      },
      counter: headCounter,
    };

    return this.withSimulationMetadata(
      preparedOperation,
      this.getSingleManagerOperationSimulation(ops, gasLimit),
      protocolConstants
    );
  }

  /**
   *
   * Method to prepare an update_consensus_key operation
   * @param source string or undefined source pkh
   * @returns a PreparedOperation object
   */
  async updateConsensusKey(
    { fee, storageLimit, gasLimit, ...rest }: UpdateConsensusKeyParams,
    source?: string
  ): Promise<PreparedOperation> {
    const { pkh } = await this.getKeys();

    const [, pkPrefix] = b58DecodeAndCheckPrefix(rest.pk, publicKeyPrefixes);
    if (pkPrefix === PrefixV2.BLS12_381PublicKey) {
      if (!rest.proof) {
        throw new InvalidProofError('Proof is required to set a bls account as consensus key ');
      }
    } else {
      if (rest.proof) {
        throw new ProhibitedActionError(
          'Proof field is only allowed for a bls account as consensus key'
        );
      }
    }
    const protocolConstants = await this.context.readProvider.getProtocolConstants('head');
    const DEFAULT_PARAMS = await this.getOperationLimitsForManagerOperation(
      protocolConstants,
      pkh,
      OpKind.UPDATE_CONSENSUS_KEY,
      gasLimit
    );

    const op = await createUpdateConsensusKeyOperation({
      ...rest,
      ...mergeLimits({ fee, storageLimit, gasLimit }, DEFAULT_PARAMS),
    });

    const operation = await this.addRevealOperationIfNeeded(op, pkh, DEFAULT_PARAMS.revealNeeded);
    const ops = this.convertIntoArray(operation);

    const hash = await this.getBlockHash();
    const protocol = await this.getProtocolHash();

    const headCounter = parseInt(await this.getHeadCounter(pkh), 10);

    const contents = this.constructOpContents(ops, headCounter, pkh, source);

    const preparedOperation = {
      opOb: {
        branch: hash,
        contents,
        protocol,
      },
      counter: headCounter,
    };

    return this.withSimulationMetadata(
      preparedOperation,
      this.getSingleManagerOperationSimulation(ops, gasLimit),
      protocolConstants
    );
  }

  /**
   *
   * Method to prepare an update_companion_key operation
   * @param source string or undefined source pkh
   * @returns a PreparedOperation object
   */
  async updateCompanionKey(
    { fee, storageLimit, gasLimit, ...rest }: UpdateCompanionKeyParams,
    source?: string
  ): Promise<PreparedOperation> {
    const { pkh } = await this.getKeys();

    const [, pkPrefix] = b58DecodeAndCheckPrefix(rest.pk, publicKeyPrefixes);
    if (pkPrefix !== PrefixV2.BLS12_381PublicKey) {
      throw new ProhibitedActionError('companion key must be a bls account');
    }
    if (!rest.proof) {
      throw new InvalidProofError('Proof is required to set a bls account as companion key ');
    }
    const protocolConstants = await this.context.readProvider.getProtocolConstants('head');
    const DEFAULT_PARAMS = await this.getOperationLimitsForManagerOperation(
      protocolConstants,
      pkh,
      OpKind.UPDATE_COMPANION_KEY,
      gasLimit
    );

    const op = await createUpdateCompanionKeyOperation({
      ...rest,
      ...mergeLimits({ fee, storageLimit, gasLimit }, DEFAULT_PARAMS),
    });

    const operation = await this.addRevealOperationIfNeeded(op, pkh, DEFAULT_PARAMS.revealNeeded);
    const ops = this.convertIntoArray(operation);

    const hash = await this.getBlockHash();
    const protocol = await this.getProtocolHash();

    const headCounter = parseInt(await this.getHeadCounter(pkh), 10);

    const contents = this.constructOpContents(ops, headCounter, pkh, source);

    const preparedOperation = {
      opOb: {
        branch: hash,
        contents,
        protocol,
      },
      counter: headCounter,
    };

    return this.withSimulationMetadata(
      preparedOperation,
      this.getSingleManagerOperationSimulation(ops, gasLimit),
      protocolConstants
    );
  }

  /**
   *
   * Method to prepare an increase_paid_storage operation
   * @returns a PreparedOperation object
   */
  async increasePaidStorage({
    fee,
    storageLimit,
    gasLimit,
    ...rest
  }: IncreasePaidStorageParams): Promise<PreparedOperation> {
    const { pkh } = await this.getKeys();

    const protocolConstants = await this.context.readProvider.getProtocolConstants('head');
    const DEFAULT_PARAMS = await this.getOperationLimitsForManagerOperation(
      protocolConstants,
      pkh,
      OpKind.INCREASE_PAID_STORAGE,
      gasLimit
    );

    const op = await createIncreasePaidStorageOperation({
      ...rest,
      ...mergeLimits({ fee, storageLimit, gasLimit }, DEFAULT_PARAMS),
    });

    const operation = await this.addRevealOperationIfNeeded(op, pkh, DEFAULT_PARAMS.revealNeeded);
    const ops = this.convertIntoArray(operation);

    const hash = await this.getBlockHash();
    const protocol = await this.getProtocolHash();

    const headCounter = parseInt(await this.getHeadCounter(pkh), 10);

    const contents = this.constructOpContents(ops, headCounter, pkh, rest.source);

    const preparedOperation = {
      opOb: {
        branch: hash,
        contents,
        protocol,
      },
      counter: headCounter,
    };

    return this.withSimulationMetadata(
      preparedOperation,
      this.getSingleManagerOperationSimulation(ops, gasLimit),
      protocolConstants
    );
  }

  /**
   *
   * Method to prepare a ballot operation
   * @param params ballot operation parameters
   * @returns a PreparedOperation object
   */
  async ballot(params: BallotParams): Promise<PreparedOperation> {
    const { pkh } = await this.getKeys();
    const op = await createBallotOperation({
      ...params,
    });

    const ops = this.convertIntoArray(op);

    const hash = await this.getBlockHash();
    const protocol = await this.getProtocolHash();

    const headCounter = parseInt(await this.getHeadCounter(pkh), 10);

    let currentVotingPeriod: VotingPeriodBlockResult;

    try {
      currentVotingPeriod = await this.rpc.getCurrentPeriod();
    } catch {
      throw new RPCResponseError('Failed to get the current voting period index');
    }

    const contents = this.constructOpContents(
      ops,
      headCounter,
      pkh,
      params.source,
      currentVotingPeriod
    );

    const preparedOperation = {
      opOb: {
        branch: hash,
        contents,
        protocol,
      },
      counter: headCounter,
    };

    return preparedOperation;
  }

  /**
   *
   * Method to prepare a proposals operation
   * @param params proposals operation parameters
   * @returns a PreparedOperation object
   */
  async proposals(params: ProposalsParams): Promise<PreparedOperation> {
    const { pkh } = await this.getKeys();

    const op = await createProposalsOperation({
      ...params,
    });

    const ops = this.convertIntoArray(op);

    const hash = await this.getBlockHash();
    const protocol = await this.getProtocolHash();

    const headCounter = parseInt(await this.getHeadCounter(pkh), 10);

    let currentVotingPeriod: VotingPeriodBlockResult;

    try {
      currentVotingPeriod = await this.rpc.getCurrentPeriod();
    } catch {
      throw new RPCResponseError('Failed to get the current voting period index');
    }

    const contents = this.constructOpContents(
      ops,
      headCounter,
      pkh,
      params.source,
      currentVotingPeriod
    );

    const preparedOperation = {
      opOb: {
        branch: hash,
        contents,
        protocol,
      },
      counter: headCounter,
    };

    return preparedOperation;
  }

  /**
   *
   * Method to prepare a drain_delegate operation
   * @param params drainDelegate operation parameters
   * @returns a PreparedOperation object
   */
  async drainDelegate(params: DrainDelegateParams, source?: string): Promise<PreparedOperation> {
    const { pkh } = await this.getKeys();

    const op = await createDrainDelegateOperation({
      ...params,
    });

    const ops = this.convertIntoArray(op);

    const hash = await this.getBlockHash();
    const protocol = await this.getProtocolHash();

    const headCounter = parseInt(await this.getHeadCounter(pkh), 10);

    const contents = this.constructOpContents(ops, headCounter, pkh, source);

    const preparedOperation = {
      opOb: {
        branch: hash,
        contents,
        protocol,
      },
      counter: headCounter,
    };

    return preparedOperation;
  }

  /**
   *
   * Method to prepare a transfer_ticket operation
   * @returns a PreparedOperation object
   */
  async transferTicket({
    fee,
    storageLimit,
    gasLimit,
    ...rest
  }: TransferTicketParams): Promise<PreparedOperation> {
    const { pkh } = await this.getKeys();

    const protocolConstants = await this.context.readProvider.getProtocolConstants('head');
    const DEFAULT_PARAMS = await this.getOperationLimitsForManagerOperation(
      protocolConstants,
      pkh,
      OpKind.TRANSFER_TICKET,
      gasLimit
    );

    const op = await createTransferTicketOperation({
      ...rest,
      ...mergeLimits({ fee, storageLimit, gasLimit }, DEFAULT_PARAMS),
    });

    const operation = await this.addRevealOperationIfNeeded(op, pkh, DEFAULT_PARAMS.revealNeeded);
    const ops = this.convertIntoArray(operation);

    const hash = await this.getBlockHash();
    const protocol = await this.getProtocolHash();

    const headCounter = parseInt(await this.getHeadCounter(pkh), 10);

    const contents = this.constructOpContents(ops, headCounter, pkh, rest.source);

    const preparedOperation = {
      opOb: {
        branch: hash,
        contents,
        protocol,
      },
      counter: headCounter,
    };

    return this.withSimulationMetadata(
      preparedOperation,
      this.getSingleManagerOperationSimulation(ops, gasLimit),
      protocolConstants
    );
  }

  /**
   *
   * Method to prepare a smart_rollup_add_messages operation
   * @returns a PreparedOperation object
   */
  async smartRollupAddMessages({
    fee,
    storageLimit,
    gasLimit,
    ...rest
  }: SmartRollupAddMessagesParams): Promise<PreparedOperation> {
    const { pkh } = await this.getKeys();

    const protocolConstants = await this.context.readProvider.getProtocolConstants('head');
    const DEFAULT_PARAMS = await this.getOperationLimitsForManagerOperation(
      protocolConstants,
      pkh,
      OpKind.SMART_ROLLUP_ADD_MESSAGES,
      gasLimit
    );

    const op = await createSmartRollupAddMessagesOperation({
      ...rest,
      ...mergeLimits({ fee, storageLimit, gasLimit }, DEFAULT_PARAMS),
    });

    const operation = await this.addRevealOperationIfNeeded(op, pkh, DEFAULT_PARAMS.revealNeeded);
    const ops = this.convertIntoArray(operation);

    const hash = await this.getBlockHash();
    const protocol = await this.getProtocolHash();

    const headCounter = parseInt(await this.getHeadCounter(pkh), 10);
    const contents = this.constructOpContents(ops, headCounter, pkh, rest.source);

    const preparedOperation = {
      opOb: {
        branch: hash,
        contents,
        protocol,
      },
      counter: headCounter,
    };

    return this.withSimulationMetadata(
      preparedOperation,
      this.getSingleManagerOperationSimulation(ops, gasLimit),
      protocolConstants
    );
  }

  /**
   *
   * Method to prepare a smart_rollup_originate operation
   * @returns a PreparedOperation object
   */
  async smartRollupOriginate({
    fee,
    storageLimit,
    gasLimit,
    ...rest
  }: SmartRollupOriginateParams): Promise<PreparedOperation> {
    const { pkh } = await this.getKeys();

    const protocolConstants = await this.context.readProvider.getProtocolConstants('head');
    const DEFAULT_PARAMS = await this.getOperationLimitsForManagerOperation(
      protocolConstants,
      pkh,
      OpKind.SMART_ROLLUP_ORIGINATE,
      gasLimit
    );

    const op = await createSmartRollupOriginateOperation({
      ...mergeLimits({ fee, storageLimit, gasLimit }, DEFAULT_PARAMS),
      ...rest,
    });

    const operation = await this.addRevealOperationIfNeeded(op, pkh, DEFAULT_PARAMS.revealNeeded);
    const ops = this.convertIntoArray(operation);

    const hash = await this.getBlockHash();
    const protocol = await this.getProtocolHash();

    const headCounter = parseInt(await this.getHeadCounter(pkh), 10);
    const contents = this.constructOpContents(ops, headCounter, pkh, rest.source);

    const preparedOperation = {
      opOb: {
        branch: hash,
        contents,
        protocol,
      },
      counter: headCounter,
    };

    return this.withSimulationMetadata(
      preparedOperation,
      this.getSingleManagerOperationSimulation(ops, gasLimit),
      protocolConstants
    );
  }

  /**
   *
   * Method to prepare a smart_rollup_execute_outbox_message operation
   * @returns a PreparedOperation object
   */
  async smartRollupExecuteOutboxMessage({
    fee,
    storageLimit,
    gasLimit,
    ...rest
  }: SmartRollupExecuteOutboxMessageParams): Promise<PreparedOperation> {
    const { pkh } = await this.getKeys();

    const protocolConstants = await this.context.readProvider.getProtocolConstants('head');
    const DEFAULT_PARAMS = await this.getOperationLimitsForManagerOperation(
      protocolConstants,
      pkh,
      OpKind.SMART_ROLLUP_EXECUTE_OUTBOX_MESSAGE,
      gasLimit
    );

    const op = await createSmartRollupExecuteOutboxMessageOperation({
      ...rest,
      ...mergeLimits({ fee, storageLimit, gasLimit }, DEFAULT_PARAMS),
    });

    const operation = await this.addRevealOperationIfNeeded(op, pkh, DEFAULT_PARAMS.revealNeeded);
    const ops = this.convertIntoArray(operation);

    const hash = await this.getBlockHash();
    const protocol = await this.getProtocolHash();

    const headCounter = parseInt(await this.getHeadCounter(pkh), 10);
    const contents = this.constructOpContents(ops, headCounter, pkh, rest.source);

    const preparedOperation = {
      opOb: {
        branch: hash,
        contents,
        protocol,
      },
      counter: headCounter,
    };

    return this.withSimulationMetadata(
      preparedOperation,
      this.getSingleManagerOperationSimulation(ops, gasLimit),
      protocolConstants
    );
  }

  /**
   *
   * Method to prepare a batch operation
   * @param batchParams batch operation parameters
   * @returns a PreparedOperation object
   */
  async batch(batchParams: ParamsWithKind[], estimates?: Estimate[]): Promise<PreparedOperation> {
    const { pkh, publicKey } = await this.getKeys();

    const protocolConstants = await this.context.readProvider.getProtocolConstants('head');
    const revealNeeded = await this.isRevealOpNeeded(batchParams, pkh);
    const explicitGasLimitTotal = batchParams.reduce(
      (acc, op) =>
        isOpWithFee(op) && typeof op.gasLimit !== 'undefined' ? acc.plus(op.gasLimit) : acc,
      revealNeeded ? new BigNumber(getRevealGasLimit(pkh)) : new BigNumber(0)
    );
    const DEFAULT_PARAMS = this.getOperationLimits(protocolConstants, {
      opsNeedingGasLimitPatch: batchParams.filter(
        (op) => isOpWithFee(op) && typeof op.gasLimit === 'undefined'
      ).length,
      explicitGasLimitTotal,
    });

    const ops: RPCOperation[] = [];
    const gasLimitPatchableFlags: boolean[] = [];
    if (!estimates) {
      for (const op of batchParams) {
        if (isOpWithFee(op)) {
          const limits = mergeLimits(op, DEFAULT_PARAMS);

          ops.push(await this.getRPCOp({ ...op, ...limits }));
          gasLimitPatchableFlags.push(typeof op.gasLimit === 'undefined');
        } else {
          ops.push({ ...op });
          gasLimitPatchableFlags.push(false);
        }
      }
    } else {
      for (const op of batchParams) {
        if (isOpWithFee(op)) {
          const e = estimates.shift();
          const limits = mergeLimits(op, {
            fee: e!.suggestedFeeMutez,
            storageLimit: e!.storageLimit,
            gasLimit: e!.gasLimit,
          });
          ops.push(await this.getRPCOp({ ...op, ...limits }));
          gasLimitPatchableFlags.push(false);
        } else {
          ops.push({ ...op });
          gasLimitPatchableFlags.push(false);
        }
      }
    }

    if (revealNeeded) {
      if (!publicKey) {
        throw new PublicKeyNotFoundError(pkh);
      }
      const [, pkhPrefix] = b58DecodeAndCheckPrefix(pkh, publicKeyHashPrefixes);
      ops.unshift(
        await createRevealOperation(
          {
            fee: await this.getAutomaticRevealFee(pkh),
            storageLimit: REVEAL_STORAGE_LIMIT,
            gasLimit: getRevealGasLimit(pkh),
            proof:
              pkhPrefix === PrefixV2.BLS12_381PublicKeyHash ? await this.revealProof() : undefined,
          },
          pkh,
          publicKey
        )
      );
      gasLimitPatchableFlags.unshift(false);
    }

    const hash = await this.getBlockHash();
    const protocol = await this.getProtocolHash();

    const headCounter = parseInt(await this.getHeadCounter(pkh), 10);

    const contents = this.constructOpContents(ops, headCounter, pkh);
    const gasLimitPatchableIndexes = gasLimitPatchableFlags.flatMap((isPatchable, index) =>
      isPatchable ? [index] : []
    );
    const preparedOperation: PreparedOperation = {
      opOb: {
        branch: hash,
        contents,
        protocol,
      },
      counter: headCounter,
      simulation:
        gasLimitPatchableIndexes.length > 0
          ? {
              gasLimitPatchableIndexes,
            }
          : undefined,
    };
    this.preparedConstants.set(preparedOperation, protocolConstants);
    return preparedOperation;
  }

  /**
   *
   * Method to prepare a contract call operation
   * @param contractMethod ContractMethodObject retrieved from smart contract
   * @returns a PreparedOperation object
   */
  async contractCall(
    contractMethod: ContractMethodObject<ContractProvider>
  ): Promise<PreparedOperation> {
    const hash = await this.getBlockHash();
    const protocol = await this.getProtocolHash();

    const { pkh } = await this.getKeys();

    const headCounter = parseInt(await this.getHeadCounter(pkh), 10);

    const params = contractMethod.toTransferParams();

    const protocolConstants = await this.context.readProvider.getProtocolConstants('head');
    const DEFAULT_PARAMS = await this.getOperationLimitsForManagerOperation(
      protocolConstants,
      pkh,
      OpKind.TRANSACTION,
      params.gasLimit
    );

    const estimateLimits = mergeLimits(
      {
        fee: params.fee,
        storageLimit: params.storageLimit,
        gasLimit: params.gasLimit,
      },
      DEFAULT_PARAMS
    );

    const op = {
      kind: OpKind.TRANSACTION,
      fee: params.fee ?? estimateLimits.fee,
      gas_limit: params.gasLimit ?? estimateLimits.gasLimit,
      storage_limit: params.storageLimit ?? estimateLimits.storageLimit,
      amount: String(params.amount),
      destination: params.to,
      parameters: params.parameter,
    } as RPCOperation;

    const operation = await this.addRevealOperationIfNeeded(op, pkh, DEFAULT_PARAMS.revealNeeded);
    const ops = this.convertIntoArray(operation);

    const contents = this.constructOpContents(ops, headCounter, pkh);

    const preparedOperation = {
      opOb: {
        branch: hash,
        contents,
        protocol,
      },
      counter: headCounter,
    };

    return this.withSimulationMetadata(
      preparedOperation,
      this.getSingleManagerOperationSimulation(ops, params.gasLimit),
      protocolConstants
    );
  }

  /**
   *
   * Method to convert a PreparedOperation to the params needed for the preapplyOperation method
   * @param prepared a Prepared Operation
   * @returns a PreapplyParams object
   */
  async toPreapply(prepared: PreparedOperation): Promise<PreapplyParams> {
    const {
      opOb: { contents, branch, protocol },
    } = prepared;
    const { opbytes } = await this.forge(prepared);
    const sig = await signOperation(this.context, opbytes);

    return [{ contents, branch, protocol, signature: sig.prefixSig }];
  }

  /**
   *
   * Method to convert a PreparedOperation to the params needed for forging
   * @param param a Prepared Operation
   * @returns a ForgeParams object
   */
  toForge({ opOb: { contents, branch } }: PreparedOperation): ForgeParams {
    return {
      branch,
      contents,
    };
  }
}

import { Context } from '../context';
import { ContractAbstraction } from '../contract/contract';
import type { ContractStorageType, DefaultWalletType } from '../contract/contract';
import { SendParams } from '../contract/contract-methods/contract-method-interface';
import type { ContractMethodObject } from '../contract/contract-methods/contract-method-object-param';
import { OpKind, withKind } from '../operations/types';
import { OriginationWalletOperation } from './origination-operation';
import {
  WalletDelegateParams,
  WalletSmartRollupAddMessagesParams,
  WalletSmartRollupOriginateParams,
  WalletSmartRollupExecuteOutboxMessageParams,
  WalletFailingNoopParams,
  WalletIncreasePaidStorageParams,
  WalletOriginateParams,
  WalletProvider,
  WalletTransferParams,
  WalletStakeParams,
  WalletUnstakeParams,
  WalletFinalizeUnstakeParams,
  WalletTransferTicketParams,
  WalletRegisterGlobalConstantParams,
} from './interface';
import {
  UnsupportedActionError,
  InvalidAddressError,
  InvalidContractAddressError,
  InvalidOperationKindError,
  InvalidStakingAddressError,
  InvalidFinalizeUnstakeAmountError,
} from '@taquito/core';
import { validateAddress, validateContractAddress, ValidationResult } from '@taquito/utils';
import { EntrypointsResponse, OperationContentsFailingNoop, ScriptedContracts } from '@taquito/rpc';
import { BlockIdentifier } from '../read-provider/interface';
import { isNotFoundError, retryOnNotFound } from '../contract/not-found-retry';

export interface PKHOption {
  forceRefetch?: boolean;
}

export type WalletParamsWithKind =
  | withKind<WalletSmartRollupAddMessagesParams, OpKind.SMART_ROLLUP_ADD_MESSAGES>
  | withKind<WalletSmartRollupOriginateParams, OpKind.SMART_ROLLUP_ORIGINATE>
  | withKind<
      WalletSmartRollupExecuteOutboxMessageParams,
      OpKind.SMART_ROLLUP_EXECUTE_OUTBOX_MESSAGE
    >
  | withKind<WalletTransferParams, OpKind.TRANSACTION>
  | withKind<WalletOriginateParams, OpKind.ORIGINATION>
  | withKind<WalletDelegateParams, OpKind.DELEGATION>
  | withKind<WalletIncreasePaidStorageParams, OpKind.INCREASE_PAID_STORAGE>
  | withKind<WalletTransferTicketParams, OpKind.TRANSFER_TICKET>
  | withKind<WalletRegisterGlobalConstantParams, OpKind.REGISTER_GLOBAL_CONSTANT>;

async function sendOperations(context: Context, walletProvider: WalletProvider, params: unknown[]) {
  // The wallet can return its hash after inclusion, so anchor monitoring before submission.
  const level = await context.readProvider.getBlockLevel('head');
  const opHash = await walletProvider.sendOperations(params);
  return { opHash, blockIdentifier: String(level) };
}

export class WalletOperationBatch {
  private operations: WalletParamsWithKind[] = [];

  constructor(
    private walletProvider: WalletProvider,
    private context: Context
  ) {}

  /**
   * Add a transaction operation to the batch
   * @param params Transfer operation parameter
   */
  withTransfer(params: WalletTransferParams) {
    const toValidation = validateAddress(params.to);
    if (toValidation !== ValidationResult.VALID) {
      throw new InvalidAddressError(params.to, toValidation);
    }
    this.operations.push({ kind: OpKind.TRANSACTION, ...params });
    return this;
  }

  /**
   * Add a contract call to the batch
   * @param params Call a contract method
   * @param options Generic operation parameters
   */
  withContractCall(params: ContractMethodObject<Wallet>, options: Partial<SendParams> = {}) {
    return this.withTransfer(params.toTransferParams(options));
  }

  /**
   * Add a delegation operation to the batch
   * @param params Delegation operation parameter
   */
  withDelegation(params: WalletDelegateParams) {
    const delegateValidation = validateAddress(params.delegate ?? '');
    if (params.delegate && delegateValidation !== ValidationResult.VALID) {
      throw new InvalidAddressError(params.delegate, delegateValidation);
    }
    this.operations.push({ kind: OpKind.DELEGATION, ...params });
    return this;
  }

  /**
   * Add an origination operation to the batch
   * @param params Origination operation parameter
   */
  withOrigination<TWallet extends DefaultWalletType = DefaultWalletType>(
    params: WalletOriginateParams<ContractStorageType<TWallet>>
  ) {
    this.operations.push({ kind: OpKind.ORIGINATION, ...params });
    return this;
  }

  /**
   * Add an IncreasePaidStorage operation to the batch
   * @param params IncreasePaidStorage operation parameter
   */
  withIncreasePaidStorage(params: WalletIncreasePaidStorageParams) {
    const destinationValidation = validateAddress(params.destination);
    if (destinationValidation !== ValidationResult.VALID) {
      throw new InvalidAddressError(params.destination, destinationValidation);
    }
    this.operations.push({ kind: OpKind.INCREASE_PAID_STORAGE, ...params });
    return this;
  }

  /**
   * Add an TransferTicket operation to the batch
   * @param params TransferTicket operation parameter
   */
  withTransferTicket(params: WalletTransferTicketParams) {
    const destinationValidation = validateAddress(params.destination);
    if (destinationValidation !== ValidationResult.VALID) {
      throw new InvalidAddressError(params.destination, destinationValidation);
    }
    this.operations.push({ kind: OpKind.TRANSFER_TICKET, ...params });
    return this;
  }

  /**
   * Add a RegisterGlobalConstant operation to the batch
   * @param params RegisterGlobalConstant operation parameter
   */
  withRegisterGlobalConstant(params: WalletRegisterGlobalConstantParams) {
    this.operations.push({ kind: OpKind.REGISTER_GLOBAL_CONSTANT, ...params });
    return this;
  }

  /** Add a SmartRollupAddMessages operation to the batch. */
  withSmartRollupAddMessages(params: WalletSmartRollupAddMessagesParams) {
    this.operations.push({ ...params, kind: OpKind.SMART_ROLLUP_ADD_MESSAGES });
    return this;
  }

  /** Add a SmartRollupOriginate operation to the batch. */
  withSmartRollupOriginate(params: WalletSmartRollupOriginateParams) {
    this.operations.push({ ...params, kind: OpKind.SMART_ROLLUP_ORIGINATE });
    return this;
  }

  /** Add a SmartRollupExecuteOutboxMessage operation to the batch. */
  withSmartRollupExecuteOutboxMessage(params: WalletSmartRollupExecuteOutboxMessageParams) {
    this.operations.push({ ...params, kind: OpKind.SMART_ROLLUP_EXECUTE_OUTBOX_MESSAGE });
    return this;
  }

  private prepareOperationMapper(param: WalletParamsWithKind): () => Promise<unknown> {
    const provider = this.walletProvider;
    const kind = param.kind;
    switch (kind) {
      case OpKind.SMART_ROLLUP_ADD_MESSAGES: {
        const mapper = provider.mapSmartRollupAddMessagesParamsToWalletParams;
        if (!mapper) {
          throw new UnsupportedActionError(
            'Wallet provider does not support smartRollupAddMessages'
          );
        }
        return () => mapper.call(provider, async () => param);
      }
      case OpKind.SMART_ROLLUP_ORIGINATE: {
        const mapper = provider.mapSmartRollupOriginateParamsToWalletParams;
        if (!mapper) {
          throw new UnsupportedActionError('Wallet provider does not support smartRollupOriginate');
        }
        return () => mapper.call(provider, async () => param);
      }
      case OpKind.SMART_ROLLUP_EXECUTE_OUTBOX_MESSAGE: {
        const mapper = provider.mapSmartRollupExecuteOutboxMessageParamsToWalletParams;
        if (!mapper) {
          throw new UnsupportedActionError(
            'Wallet provider does not support smartRollupExecuteOutboxMessage'
          );
        }
        return () => mapper.call(provider, async () => param);
      }
      case OpKind.TRANSACTION:
        return () => provider.mapTransferParamsToWalletParams(async () => param);
      case OpKind.ORIGINATION:
        return () =>
          provider.mapOriginateParamsToWalletParams(async () =>
            this.context.parser.prepareCodeOrigination({ ...param })
          );
      case OpKind.DELEGATION:
        return () => provider.mapDelegateParamsToWalletParams(async () => param);
      case OpKind.INCREASE_PAID_STORAGE:
        return () => provider.mapIncreasePaidStorageWalletParams(async () => param);
      case OpKind.REGISTER_GLOBAL_CONSTANT:
        return () => provider.mapRegisterGlobalConstantParamsToWalletParams(async () => param);
      case OpKind.TRANSFER_TICKET:
        return () => provider.mapTransferTicketParamsToWalletParams(async () => param);
      default:
        throw new InvalidOperationKindError(JSON.stringify(kind));
    }
  }

  /**
   * Add a group operation to the batch. Operation will be applied in the order they are in the params array
   * @param params Operations parameter
   * @throws InvalidOperationKindError
   */
  with(params: WalletParamsWithKind[]) {
    for (const param of params) {
      switch (param.kind) {
        case OpKind.SMART_ROLLUP_ADD_MESSAGES:
          this.withSmartRollupAddMessages(param);
          break;
        case OpKind.SMART_ROLLUP_ORIGINATE:
          this.withSmartRollupOriginate(param);
          break;
        case OpKind.SMART_ROLLUP_EXECUTE_OUTBOX_MESSAGE:
          this.withSmartRollupExecuteOutboxMessage(param);
          break;

        case OpKind.TRANSACTION:
          this.withTransfer(param);
          break;
        case OpKind.ORIGINATION:
          this.withOrigination(param);
          break;
        case OpKind.DELEGATION:
          this.withDelegation(param);
          break;
        case OpKind.INCREASE_PAID_STORAGE:
          this.withIncreasePaidStorage(param);
          break;
        case OpKind.REGISTER_GLOBAL_CONSTANT:
          this.withRegisterGlobalConstant(param);
          break;
        case OpKind.TRANSFER_TICKET:
          this.withTransferTicket(param);
          break;
        default:
          throw new InvalidOperationKindError(JSON.stringify((param as any).kind));
      }
    }

    return this;
  }

  /**
   * Submit batch operation to wallet
   */
  async send() {
    const mappers = this.operations.map((op) => this.prepareOperationMapper(op));
    const ops: unknown[] = [];
    for (const map of mappers) {
      ops.push(await map());
    }

    const { opHash, blockIdentifier } = await sendOperations(
      this.context,
      this.walletProvider,
      ops
    );

    return this.context.operationFactory.createBatchOperation(opHash, { blockIdentifier });
  }
}

export class Wallet {
  constructor(private context: Context) {}

  private get walletProvider() {
    return this.context.walletProvider;
  }

  private identityCache: { pkh?: string; pk?: string } = {};

  /** @internal Discard identity values after an explicit wallet-provider installation. */
  resetIdentityCache() {
    this.identityCache = {};
  }

  /**
   * Retrieve the PKH of the account that is currently in use by the wallet
   * @param option Option to use while fetching the PKH.
   * If forceRefetch is specified the wallet provider implementation will refetch the PKH from the wallet
   */
  async pkh({ forceRefetch }: PKHOption = {}) {
    return this.readIdentity('pkh', forceRefetch);
  }

  /**
   * Retrieve the public key of the account currently in use by the wallet.
   * Pass forceRefetch to read it again from the wallet provider.
   */
  async pk({ forceRefetch }: PKHOption = {}) {
    return this.readIdentity('pk', forceRefetch);
  }

  /** @internal Capture one provider and cache for sequential identity reads. */
  async getIdentity() {
    const snapshot = { cache: this.identityCache, provider: this.walletProvider };
    return {
      pkh: await this.readIdentity('pkh', false, snapshot),
      publicKey: await this.readIdentity('pk', false, snapshot),
    };
  }

  private async readIdentity(
    field: 'pkh' | 'pk',
    forceRefetch = false,
    snapshot = { cache: this.identityCache, provider: this.walletProvider }
  ) {
    const cached = snapshot.cache[field];
    if (cached && !forceRefetch) return cached;
    const value = await (field === 'pkh' ? snapshot.provider.getPKH() : snapshot.provider.getPK());
    // A provider installation replaces the cache. Late reads only fill their captured cache.
    snapshot.cache[field] = value;
    return value;
  }

  private walletCommand = <T>(send: () => Promise<T>) => {
    return {
      send,
    };
  };

  /**
   * Originate a new contract according to the script in parameters.
   * @returns a OriginationWalletOperation promise object when followed by .send()
   * @param params Originate operation parameter
   * @throws {@link InvalidCodeParameter} from `send()` if `params.storage` is set and the script's storage section is missing or does not hold exactly one valid Michelson type
   */
  originate<TWallet extends DefaultWalletType = DefaultWalletType>(
    params: WalletOriginateParams<ContractStorageType<TWallet>>
  ): { send: () => Promise<OriginationWalletOperation<TWallet>> } {
    return this.walletCommand(async () => {
      const mappedParams = await this.walletProvider.mapOriginateParamsToWalletParams(() =>
        this.context.parser.prepareCodeOrigination({
          ...(params as WalletOriginateParams),
        })
      );
      const { opHash, blockIdentifier } = await sendOperations(this.context, this.walletProvider, [
        mappedParams,
      ]);
      return this.context.operationFactory.createOriginationOperation(opHash, {
        blockIdentifier,
      }) as Promise<OriginationWalletOperation<TWallet>>;
    });
  }

  /**
   * Set the delegate for a contract.
   * @returns a WalletDelegateParams promise object when followed by .send()
   * @param params operation parameter
   */
  setDelegate(params: WalletDelegateParams) {
    const delegateValidation = validateAddress(params.delegate ?? '');
    if (params.delegate && delegateValidation !== ValidationResult.VALID) {
      throw new InvalidAddressError(params.delegate, delegateValidation);
    }
    return this.walletCommand(async () => {
      const mappedParams = await this.walletProvider.mapDelegateParamsToWalletParams(
        async () => params
      );
      const { opHash, blockIdentifier } = await sendOperations(this.context, this.walletProvider, [
        mappedParams,
      ]);
      return this.context.operationFactory.createDelegationOperation(opHash, { blockIdentifier });
    });
  }

  /**
   * failing_noop operation that is guaranteed to fail. DISCLAIMER: Not all wallets support signing failing_noop operations.
   * @returns Signature for a failing_noop
   * @param params operation parameter
   */
  async signFailingNoop(params: WalletFailingNoopParams) {
    const op: OperationContentsFailingNoop = {
      kind: OpKind.FAILING_NOOP,
      arbitrary: params.arbitrary,
    };
    const hash = await this.context.readProvider.getBlockHash(params.basedOnBlock);
    const forgedBytes = await this.context.forger.forge({
      branch: hash,
      contents: [op],
    });
    const signature = await this.walletProvider.sign(forgedBytes, Uint8Array.from([3]));
    return {
      signature,
      bytes: forgedBytes,
      signedContent: {
        branch: hash,
        contents: [
          {
            kind: OpKind.FAILING_NOOP,
            arbitrary: params.arbitrary,
          },
        ],
      },
    };
  }

  /**
   * Register the current address as delegate.
   * @returns a DelegationWalletOperation promise object when followed by .send()
   */
  registerDelegate() {
    return this.walletCommand(async () => {
      const mappedParams = await this.walletProvider.mapDelegateParamsToWalletParams(async () => {
        const delegate = await this.pkh();
        return { delegate };
      });
      const { opHash, blockIdentifier } = await sendOperations(this.context, this.walletProvider, [
        mappedParams,
      ]);
      return this.context.operationFactory.createDelegationOperation(opHash, { blockIdentifier });
    });
  }

  /**
   * Transfer tezos tokens from current address to a specific address or call a smart contract.
   * @returns a TransactionWalletOperation promise object when followed by .send()
   * @param params operation parameter
   */
  transfer(params: WalletTransferParams) {
    const toValidation = validateAddress(params.to);
    if (toValidation !== ValidationResult.VALID) {
      throw new InvalidAddressError(params.to, toValidation);
    }
    return this.walletCommand(async () => {
      const mappedParams = await this.walletProvider.mapTransferParamsToWalletParams(
        async () => params
      );
      const { opHash, blockIdentifier } = await sendOperations(this.context, this.walletProvider, [
        mappedParams,
      ]);
      return this.context.operationFactory.createTransactionOperation(opHash, { blockIdentifier });
    });
  }

  /**
   * Transfer tezos tickets from current address to a specific address or a smart contract
   * @returns a TransferTicketWalletOperation promise object when followed by .send()
   * @param params operation parameter
   */
  transferTicket(params: WalletTransferTicketParams) {
    const toValidation = validateAddress(params.destination);
    if (toValidation !== ValidationResult.VALID) {
      throw new InvalidAddressError(params.destination, toValidation);
    }
    return this.walletCommand(async () => {
      const mappedParams = await this.walletProvider.mapTransferTicketParamsToWalletParams(
        async () => params
      );

      const { opHash, blockIdentifier } = await sendOperations(this.context, this.walletProvider, [
        mappedParams,
      ]);
      return this.context.operationFactory.createTransferTicketOperation(opHash, {
        blockIdentifier,
      });
    });
  }

  /**
   * Stake a given amount for the source address
   * @returns a TransactionWalletOperation promise object when followed by .send()
   * @param params Stake pseudo-operation parameter
   */
  stake(params: WalletStakeParams) {
    return this.walletCommand(async () => {
      const mappedParams = await this.walletProvider.mapStakeParamsToWalletParams(async () => {
        const source = await this.pkh();
        if (!params.to) {
          params.to = source;
        }
        if (params.to !== source) {
          throw new InvalidStakingAddressError(params.to);
        }
        params.parameter = { entrypoint: 'stake', value: { prim: 'Unit' } };
        return params;
      });
      const { opHash, blockIdentifier } = await sendOperations(this.context, this.walletProvider, [
        mappedParams,
      ]);
      return this.context.operationFactory.createTransactionOperation(opHash, { blockIdentifier });
    });
  }

  /**
   * Unstake the given amount. If "everything" is given as amount, unstakes everything from the staking balance.
   * Unstaked tez remains frozen for a set amount of cycles (the slashing period) after the operation. Once this period is over,
   * the operation "finalize unstake" must be called for the funds to appear in the liquid balance.
   * @returns a TransactionWalletOperation promise object when followed by .send()
   * @param params Unstake pseudo-operation parameter
   */
  unstake(params: WalletUnstakeParams) {
    return this.walletCommand(async () => {
      const mappedParams = await this.walletProvider.mapUnstakeParamsToWalletParams(async () => {
        const source = await this.pkh();
        if (!params.to) {
          params.to = source;
        }
        if (params.to !== source) {
          throw new InvalidStakingAddressError(params.to);
        }
        params.parameter = { entrypoint: 'unstake', value: { prim: 'Unit' } };
        return params;
      });
      const { opHash, blockIdentifier } = await sendOperations(this.context, this.walletProvider, [
        mappedParams,
      ]);
      return await this.context.operationFactory.createTransactionOperation(opHash, {
        blockIdentifier,
      });
    });
  }

  /**
   * Transfer all the finalizable unstaked funds of the source to their liquid balance
   * @returns a TransactionWalletOperation promise object when followed by .send()
   * @param params Finalize_unstake pseudo-operation parameter
   */
  finalizeUnstake(params: WalletFinalizeUnstakeParams) {
    return this.walletCommand(async () => {
      const mappedParams = await this.walletProvider.mapFinalizeUnstakeParamsToWalletParams(
        async () => {
          const source = await this.pkh();
          if (!params.to) {
            params.to = source;
          }
          if (!params.amount) {
            params.amount = 0;
          }
          if (params.amount !== 0) {
            throw new InvalidFinalizeUnstakeAmountError('Amount must be 0 to finalize unstake.');
          }
          params.parameter = { entrypoint: 'finalize_unstake', value: { prim: 'Unit' } };
          return params;
        }
      );
      const { opHash, blockIdentifier } = await sendOperations(this.context, this.walletProvider, [
        mappedParams,
      ]);
      return await this.context.operationFactory.createTransactionOperation(opHash, {
        blockIdentifier,
      });
    });
  }

  /**
   * Increase the paid storage of a smart contract.
   * @returns a IncreasePaidStorageWalletOperation promise object when followed by .send()
   * @param params operation parameter
   */
  increasePaidStorage(params: WalletIncreasePaidStorageParams) {
    const destinationValidation = validateAddress(params.destination);
    if (destinationValidation !== ValidationResult.VALID) {
      throw new InvalidAddressError(params.destination, destinationValidation);
    }
    return this.walletCommand(async () => {
      const mappedParams = await this.walletProvider.mapIncreasePaidStorageWalletParams(
        async () => params
      );
      const { opHash, blockIdentifier } = await sendOperations(this.context, this.walletProvider, [
        mappedParams,
      ]);
      return this.context.operationFactory.createIncreasePaidStorageOperation(opHash, {
        blockIdentifier,
      });
    });
  }

  /**
   * Register a Micheline expression in a global table of constants.
   * @returns a RegisterGlobalConstantWalletOperation promise object when followed by .send()
   * @param params operation parameter
   */
  registerGlobalConstant(params: WalletRegisterGlobalConstantParams) {
    return this.walletCommand(async () => {
      const mappedParams = await this.walletProvider.mapRegisterGlobalConstantParamsToWalletParams(
        async () => params
      );
      const { opHash, blockIdentifier } = await sendOperations(this.context, this.walletProvider, [
        mappedParams,
      ]);
      return this.context.operationFactory.createRegisterGlobalConstantOperation(opHash, {
        blockIdentifier,
      });
    });
  }

  /** Submit a SmartRollupAddMessages operation through the configured wallet. */
  smartRollupAddMessages(params: WalletSmartRollupAddMessagesParams) {
    return this.walletCommand(async () => {
      const provider = this.walletProvider;
      if (!provider.mapSmartRollupAddMessagesParamsToWalletParams) {
        throw new UnsupportedActionError('Wallet provider does not support smartRollupAddMessages');
      }
      const mapped = await provider.mapSmartRollupAddMessagesParamsToWalletParams(
        async () => params
      );
      const { opHash, blockIdentifier } = await sendOperations(this.context, provider, [mapped]);
      return this.context.operationFactory.createSmartRollupAddMessagesOperation(opHash, {
        blockIdentifier,
      });
    });
  }

  /** Submit a SmartRollupOriginate operation through the configured wallet. */
  smartRollupOriginate(params: WalletSmartRollupOriginateParams) {
    return this.walletCommand(async () => {
      const provider = this.walletProvider;
      if (!provider.mapSmartRollupOriginateParamsToWalletParams) {
        throw new UnsupportedActionError('Wallet provider does not support smartRollupOriginate');
      }
      const mapped = await provider.mapSmartRollupOriginateParamsToWalletParams(async () => params);
      const { opHash, blockIdentifier } = await sendOperations(this.context, provider, [mapped]);
      return this.context.operationFactory.createSmartRollupOriginateOperation(opHash, {
        blockIdentifier,
      });
    });
  }

  /** Submit a SmartRollupExecuteOutboxMessage operation through the configured wallet. */
  smartRollupExecuteOutboxMessage(params: WalletSmartRollupExecuteOutboxMessageParams) {
    return this.walletCommand(async () => {
      const provider = this.walletProvider;
      if (!provider.mapSmartRollupExecuteOutboxMessageParamsToWalletParams) {
        throw new UnsupportedActionError(
          'Wallet provider does not support smartRollupExecuteOutboxMessage'
        );
      }
      const mapped = await provider.mapSmartRollupExecuteOutboxMessageParamsToWalletParams(
        async () => params
      );
      const { opHash, blockIdentifier } = await sendOperations(this.context, provider, [mapped]);
      return this.context.operationFactory.createSmartRollupExecuteOutboxMessageOperation(opHash, {
        blockIdentifier,
      });
    });
  }

  /**
   * Create a batch of operation
   * @returns A batch object from which we can add more operation or send a command to the wallet to execute the batch
   * @param params List of operation to initialize the batch with
   */
  batch(params?: Parameters<WalletOperationBatch['with']>[0]) {
    const batch = new WalletOperationBatch(this.walletProvider, this.context);

    if (Array.isArray(params)) {
      batch.with(params);
    }

    return batch;
  }

  /**
   * Create an smart contract abstraction for the address specified. Calling entrypoints with the returned
   * smart contract abstraction will leverage the wallet provider to make smart contract calls
   * @param address Smart contract address
   * @throws InvalidContractAddressError If the contract address is not valid
   */
  async at<T extends ContractAbstraction<Wallet>>(
    address: string,
    contractAbstractionComposer: (abs: ContractAbstraction<Wallet>, context: Context) => T = (x) =>
      x as unknown as T,
    block: BlockIdentifier = 'head'
  ): Promise<T> {
    const addressValidation = validateContractAddress(address);
    if (addressValidation !== ValidationResult.VALID) {
      throw new InvalidContractAddressError(address, addressValidation);
    }
    const rpc = this.context.withExtensions().rpc;
    const readProvider = this.context.withExtensions().readProvider;

    const loadContractState = async (
      requestedBlock: BlockIdentifier
    ): Promise<{ script: ScriptedContracts; entrypoints: EntrypointsResponse }> => {
      const script = await readProvider.getScript(address, requestedBlock);
      const entrypoints =
        requestedBlock === 'head'
          ? await readProvider.getEntrypoints(address)
          : await rpc.getEntrypoints(address, { block: String(requestedBlock) });

      return { script, entrypoints };
    };

    let contractState: { script: ScriptedContracts; entrypoints: EntrypointsResponse };

    try {
      contractState = await loadContractState(block);
    } catch (error) {
      // Newly originated contracts can be visible at the operation's inclusion level in one RPC
      // call and still lag on another endpoint of the same rolling node. Retry at head so
      // wallet op.contract() behaves like octez-client, which resolves the originated contract
      // after confirmation instead of pinning itself to a stale context forever. The head index
      // can lag briefly as well, so bound a few retries there too.
      if (block !== 'head' && isNotFoundError(error)) {
        contractState = await retryOnNotFound(() => loadContractState('head'));
      } else {
        throw error;
      }
    }

    const abs = new ContractAbstraction(
      address,
      contractState.script,
      this,
      this.context.contract,
      contractState.entrypoints,
      rpc,
      readProvider,
      'head'
    );
    return contractAbstractionComposer(abs, this.context);
  }

  async atExactBlock<T extends ContractAbstraction<Wallet>>(
    address: string,
    contractAbstractionComposer: (abs: ContractAbstraction<Wallet>, context: Context) => T = (x) =>
      x as unknown as T,
    block: BlockIdentifier
  ): Promise<T> {
    const addressValidation = validateContractAddress(address);
    if (addressValidation !== ValidationResult.VALID) {
      throw new InvalidContractAddressError(address, addressValidation);
    }

    const rpc = this.context.withExtensions().rpc;
    const readProvider = this.context.withExtensions().readProvider;
    const script = await readProvider.getScript(address, block);
    const entrypoints = await rpc.getEntrypoints(address, { block: String(block) });
    const abs = new ContractAbstraction(
      address,
      script,
      this,
      this.context.contract,
      entrypoints,
      rpc,
      readProvider,
      block
    );

    return contractAbstractionComposer(abs, this.context);
  }
}

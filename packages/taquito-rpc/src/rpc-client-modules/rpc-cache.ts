import { UnsupportedActionError } from '@taquito/core';
import { RPCMethodName } from './../rpc-client-interface';
import type BigNumberJs from 'bignumber.js';
type BigNumber = InstanceType<typeof BigNumberJs>;
import { defaultRPCOptions, RpcClientInterface, RPCOptions } from '../rpc-client-interface';
import {
  normalizeBigMapPagination,
  normalizeSaplingDiffOffsets,
  prefersNarrowRead,
  type SaplingDiffQueryArguments,
} from '../utils/utils';
import {
  BlsPublicKeyWithProof,
  BigMapPagination,
  MichelsonV1Expression,
  BlsAggregatePublicKeysResponse,
  BlsAggregateSignaturesParams,
  BlsAggregateProofsParams,
  BlsSignatureResponse,
  BlsThresholdSignaturesParams,
  BakingRightsQueryArguments,
  BakingRightsResponse,
  BalanceResponse,
  UnstakeRequestsResponse,
  BallotListResponse,
  BallotsResponse,
  BigMapKey,
  BigMapResponse,
  BlockHeaderResponse,
  BlockHeaderShellResponse,
  BlockMetadata,
  BlockResponse,
  ConstantsResponse,
  ContractResponse,
  CurrentProposalResponse,
  CurrentQuorumResponse,
  DelegateResponse,
  DelegatesResponse,
  VotingInfoResponse,
  AttestationRightsQueryArguments,
  AttestationRightsResponse,
  EntrypointsResponse,
  ForgeOperationsParams,
  ManagerKeyResponse,
  OperationHash,
  PackDataParams,
  PreapplyParams,
  PreapplyResponse,
  ProposalsResponse,
  ProtocolsResponse,
  RPCRunCodeParam,
  RPCRunScriptViewParam,
  RPCRunViewParam,
  RunCodeResult,
  TraceCodeResult,
  RunScriptViewResult,
  RunViewResult,
  SaplingDiffResponse,
  SaplingDiffOffsets,
  ScriptResponse,
  StorageResponse,
  UnparsingMode,
  VotesListingsResponse,
  VotingPeriodBlockResult,
  TicketTokenParams,
  AllTicketBalances,
  PendingOperationsQueryArguments,
  PendingOperationsV2,
  MempoolFilterQueryArguments,
  MempoolFilterResponse,
  RPCSimulateOperationParam,
  AILaunchCycleResponse,
  AllDelegatesQueryArguments,
  ProtocolActivationsResponse,
  DestinationIndexResponse,
  PendingStakingParametersResponse,
  ActiveStakingParametersResponse,
} from '../types';
import { InvalidAddressError, InvalidContractAddressError } from '@taquito/core';
import {
  validateContractAddress,
  validateAddress,
  ValidationResult,
  validateProtocol,
  InvalidProtocolHashError,
} from '@taquito/utils';

interface CachedEntry {
  handle: ReturnType<typeof setTimeout>;
  response: Promise<any>;
}

interface CachedDataInterface {
  [key: string]: CachedEntry;
}

type RpcMethodParam =
  | string
  | UnparsingMode
  | BigMapKey
  | BakingRightsQueryArguments
  | AllDelegatesQueryArguments
  | PendingOperationsQueryArguments
  | MempoolFilterQueryArguments
  | AttestationRightsQueryArguments
  | SaplingDiffQueryArguments;

const defaultTtl = 1000;
const defaultMaxEntries = 10000;

/**
 * RpcClientCache acts as a decorator over the RpcClient instance by caching responses for the period defined by the ttl.
 */
export class RpcClientCache implements RpcClientInterface {
  // Insertion order lets eviction find the oldest entry in constant time.
  private _cache = new Map<string, CachedEntry>();
  /**
   *
   * @param rpcClient rpcClient responsible of the interaction with Tezos network through an rpc node
   * @param ttl number representing the time to live (default 1000 milliseconds)
   * @param maxEntries maximum number of cached entries before oldest entries are evicted (default 10000)
   *
   * @example new RpcClientCache(new RpcClient('https://mainnet.tezos.ecadinfra.com/'))
   */
  constructor(
    private rpcClient: RpcClientInterface,
    private ttl = defaultTtl,
    private maxEntries = defaultMaxEntries
  ) {}

  /**
   * Returns a live view of the cached entries, keyed by cache key. Entries added later appear in it,
   * and deleting a key from it removes that entry from the cache. Use `deleteAllCachedData()` to
   * clear the whole cache.
   */
  getAllCachedData(): CachedDataInterface {
    const cache = this._cache;
    const remove = (key: string) => this.remove(key);
    return new Proxy({} as CachedDataInterface, {
      get: (_target, key) => (typeof key === 'string' ? cache.get(key) : undefined),
      set: (_target, key, value: CachedEntry) => {
        if (typeof key !== 'string') return false;
        cache.set(key, value);
        return true;
      },
      has: (_target, key) => typeof key === 'string' && cache.has(key),
      deleteProperty: (_target, key) => {
        if (typeof key === 'string') remove(key);
        return true;
      },
      ownKeys: () => [...cache.keys()],
      getOwnPropertyDescriptor: (_target, key) => {
        if (typeof key !== 'string' || !cache.has(key)) return undefined;
        return { value: cache.get(key), writable: true, enumerable: true, configurable: true };
      },
    });
  }
  /**
   * Remove all the data in the cache.
   *
   */
  deleteAllCachedData() {
    for (const key of this._cache.keys()) {
      this.remove(key);
    }
  }

  private formatCacheKey(
    rpcUrl: string,
    rpcMethodName: RPCMethodName,
    rpcMethodParams: RpcMethodParam[],
    rpcMethodData?: object
  ) {
    let paramsToString = '';
    rpcMethodParams.forEach((param) => {
      paramsToString =
        typeof param === 'object'
          ? paramsToString + JSON.stringify(param) + '/'
          : paramsToString + param + '/';
    });
    return rpcMethodData
      ? `${rpcUrl}/${rpcMethodName}/${paramsToString}${JSON.stringify(rpcMethodData)}/`
      : `${rpcUrl}/${rpcMethodName}/${paramsToString}`;
  }

  private has(key: string) {
    return this._cache.has(key);
  }

  private get(key: string) {
    return this._cache.get(key)!.response;
  }

  private put<T>(key: string, response: Promise<T>) {
    this.remove(key);
    if (this.maxEntries <= 0) {
      return;
    }
    while (this._cache.size >= this.maxEntries) {
      const oldestKey = this._cache.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      this.remove(oldestKey);
    }
    const handle = setTimeout(() => {
      return this.remove(key);
    }, this.ttl);
    if (typeof (handle as { unref?: () => void }).unref === 'function') {
      (handle as { unref: () => void }).unref();
    }

    this._cache.set(key, { handle, response });
    Promise.resolve(response).catch(() => {
      if (this._cache.get(key)?.response === response) {
        this.remove(key);
      }
    });
  }

  private remove(key: string) {
    const entry = this._cache.get(key);
    if (entry) {
      clearTimeout(entry.handle);
      this._cache.delete(key);
    }
  }

  private validateAddress(address: string) {
    const addressValidation = validateAddress(address);
    if (addressValidation !== ValidationResult.VALID) {
      throw new InvalidAddressError(address, addressValidation);
    }
  }

  private validateContract(address: string) {
    const addressValidation = validateContractAddress(address);
    if (addressValidation !== ValidationResult.VALID) {
      throw new InvalidContractAddressError(address, addressValidation);
    }
  }

  /**
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Get the block's hash, its unique identifier.
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-hash
   */
  async getBlockHash({ block }: RPCOptions = defaultRPCOptions): Promise<string> {
    const key = this.formatCacheKey(this.rpcClient.getRpcUrl(), RPCMethodName.GET_BLOCK_HASH, [
      block,
    ]);
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getBlockHash({ block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * List the ancestors of the given block which, if referred to as the branch in an operation header, are recent enough for that operation to be included in the current block.
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-live-blocks
   */
  async getLiveBlocks({ block }: RPCOptions = defaultRPCOptions): Promise<string[]> {
    const key = this.formatCacheKey(this.rpcClient.getRpcUrl(), RPCMethodName.GET_LIVE_BLOCKS, [
      block,
    ]);
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getLiveBlocks({ block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param address address from which we want to retrieve the spendable balance
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * The spendable balance of a contract (in mutez), also known as liquid balance. Corresponds to tez owned by the contract that are neither staked, nor in unstaked requests, nor in frozen bonds. Identical to the 'spendable' RPC.
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-context-contracts-contract-id-balance
   */
  async getBalance(
    address: string,
    { block }: RPCOptions = defaultRPCOptions
  ): Promise<BalanceResponse> {
    this.validateAddress(address);
    const key = this.formatCacheKey(this.rpcClient.getRpcUrl(), RPCMethodName.GET_BALANCE, [
      block,
      address,
    ]);
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getBalance(address, { block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param address address from which we want to retrieve the balance
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * The spendable balance of a contract (in mutez), also known as liquid balance. Corresponds to tez owned by the contract that are neither staked, nor in unstaked requests, nor in frozen bonds. Identical to the 'balance' RPC.
   */
  async getSpendable(
    address: string,
    { block }: RPCOptions = defaultRPCOptions
  ): Promise<BalanceResponse> {
    this.validateAddress(address);
    const key = this.formatCacheKey(this.rpcClient.getRpcUrl(), RPCMethodName.GET_SPENDABLE, [
      block,
      address,
    ]);
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getSpendable(address, { block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param address address from which we want to retrieve balance and frozen bonds
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * The sum (in mutez) of the spendable balance and frozen bonds of a contract. Corresponds to the contract's full balance from which staked funds and unstake requests have been excluded. Identical to the 'spendable_and_frozen_bonds' RPC.
   */
  async getBalanceAndFrozenBonds(
    address: string,
    { block }: RPCOptions = defaultRPCOptions
  ): Promise<BalanceResponse> {
    this.validateAddress(address);
    const key = this.formatCacheKey(
      this.rpcClient.getRpcUrl(),
      RPCMethodName.GET_BALANCE_AND_FROZEN_BONDS,
      [block, address]
    );
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getBalanceAndFrozenBonds(address, { block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param address address from which we want to retrieve spendable and frozen bonds
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * The sum (in mutez) of the spendable balance and frozen bonds of a contract. Corresponds to the contract's full balance from which staked funds and unstake requests have been excluded. Identical to the 'balance_and_frozen_bonds' RPC.
   */
  async getSpendableAndFrozenBonds(
    address: string,
    { block }: RPCOptions = defaultRPCOptions
  ): Promise<BalanceResponse> {
    this.validateAddress(address);
    const key = this.formatCacheKey(
      this.rpcClient.getRpcUrl(),
      RPCMethodName.GET_SPENDABLE_AND_FROZEN_BONDS,
      [block, address]
    );
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getSpendableAndFrozenBonds(address, { block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param address address from which we want to retrieve the full balance
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Access the full balance of a contract, including frozen bonds and stake.
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-context-contracts-contract-id-full-balance
   */
  async getFullBalance(
    address: string,
    { block }: RPCOptions = defaultRPCOptions
  ): Promise<BalanceResponse> {
    this.validateAddress(address);
    const key = this.formatCacheKey(this.rpcClient.getRpcUrl(), RPCMethodName.GET_FULL_BALANCE, [
      block,
      address,
    ]);
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getFullBalance(address, { block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param address address from which we want to retrieve the staked balance
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Access the staked balance of a contract. Returns None if the contract is originated, or neither delegated nor a delegate.
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-context-contracts-contract-id-staked-balance
   */
  async getStakedBalance(
    address: string,
    { block }: RPCOptions = defaultRPCOptions
  ): Promise<BalanceResponse> {
    this.validateAddress(address);
    const key = this.formatCacheKey(this.rpcClient.getRpcUrl(), RPCMethodName.GET_STAKED_BALANCE, [
      block,
      address,
    ]);
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getStakedBalance(address, { block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param address address from which we want to retrieve the unstaked finalizable balance
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Access the balance of a contract that was requested for an unstake operation, and is no longer frozen, which means it will appear in the spendable balance of the contract after any stake/unstake/finalize_unstake operation. Returns None if the contract is originated.
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-context-contracts-contract-id-unstaked-finalizable-balance
   */
  async getUnstakedFinalizableBalance(
    address: string,
    { block }: RPCOptions = defaultRPCOptions
  ): Promise<BalanceResponse> {
    this.validateAddress(address);
    const key = this.formatCacheKey(
      this.rpcClient.getRpcUrl(),
      RPCMethodName.GET_UNSTAKED_FINALIZABLE_BALANCE,
      [block, address]
    );
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getUnstakedFinalizableBalance(address, { block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param address address from which we want to retrieve the unstaked frozen balance
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Access the balance of a contract that was requested for an unstake operation, but is still frozen for the duration of the slashing period. Returns None if the contract is originated.
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-context-contracts-contract-id-unstaked-frozen-balance
   */
  async getUnstakedFrozenBalance(
    address: string,
    { block }: RPCOptions = defaultRPCOptions
  ): Promise<BalanceResponse> {
    this.validateAddress(address);
    const key = this.formatCacheKey(
      this.rpcClient.getRpcUrl(),
      RPCMethodName.GET_UNSTAKED_FROZEN_BALANCE,
      [block, address]
    );
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getUnstakedFrozenBalance(address, { block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param address address from which we want to retrieve the unstake requests
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Access the unstake requests of the contract. The requests that appear in the finalizable field can be finalized, which means that the contract can transfer these (no longer frozen) funds to their spendable balance with a [finalize_unstake] operation call. Returns null if there is no unstake request pending.
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-context-contracts-contract-id-unstake-requests
   */
  async getUnstakeRequests(
    address: string,
    { block }: RPCOptions = defaultRPCOptions
  ): Promise<UnstakeRequestsResponse> {
    this.validateAddress(address);
    const key = this.formatCacheKey(
      this.rpcClient.getRpcUrl(),
      RPCMethodName.GET_UNSTAKE_REQUESTS,
      [block, address]
    );
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getUnstakeRequests(address, { block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param address contract address from which we want to retrieve the storage
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Access the data of the contract.
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-context-contracts-contract-id-storage
   */
  async getStorage(
    address: string,
    { block }: { block: string } = defaultRPCOptions
  ): Promise<StorageResponse> {
    this.validateContract(address);
    const key = this.formatCacheKey(this.rpcClient.getRpcUrl(), RPCMethodName.GET_STORAGE, [
      block,
      address,
    ]);
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getStorage(address, { block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param address contract address from which we want to retrieve the script
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Access the code and data of the contract.
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-context-contracts-contract-id-script
   */
  async getScript(
    address: string,
    { block }: { block: string } = defaultRPCOptions
  ): Promise<ScriptResponse> {
    this.validateContract(address);
    const key = this.formatCacheKey(this.rpcClient.getRpcUrl(), RPCMethodName.GET_SCRIPT, [
      block,
      address,
    ]);
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getScript(address, { block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param address contract address from which we want to retrieve the script
   * @param unparsingMode default is { unparsing_mode: "Readable" }
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Access the script of the contract and normalize it using the requested unparsing mode.
   */
  async getNormalizedScript(
    address: string,
    unparsingMode: UnparsingMode = { unparsing_mode: 'Readable' },
    { block }: { block: string } = defaultRPCOptions
  ): Promise<ScriptResponse> {
    this.validateContract(address);
    const key = this.formatCacheKey(
      this.rpcClient.getRpcUrl(),
      RPCMethodName.GET_NORMALIZED_SCRIPT,
      [block, address],
      unparsingMode
    );
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getNormalizedScript(address, unparsingMode, { block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param address contract address from which we want to retrieve
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Access the complete status of a contract.
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-context-contracts-contract-id
   */
  async getContract(
    address: string,
    { block }: { block: string } = defaultRPCOptions
  ): Promise<ContractResponse> {
    this.validateAddress(address);
    const key = this.formatCacheKey(this.rpcClient.getRpcUrl(), RPCMethodName.GET_CONTRACT, [
      block,
      address,
    ]);
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getContract(address, { block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param address address from which we want to retrieve the counter
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Access the counter of a contract, if any.
   */
  async getCounter(
    address: string,
    { block }: { block: string } = defaultRPCOptions
  ): Promise<string> {
    this.validateAddress(address);
    const key = this.formatCacheKey(this.rpcClient.getRpcUrl(), RPCMethodName.GET_COUNTER, [
      block,
      address,
    ]);
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response =
        prefersNarrowRead(this.rpcClient, ['getCounter'], ['getContract']) &&
        this.rpcClient.getCounter
          ? this.rpcClient.getCounter(address, { block })
          : this.rpcClient.getContract(address, { block }).then(({ counter }) => counter || '0');
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param address contract address from which we want to retrieve the manager
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Access the manager of an implicit contract
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-context-contracts-contract-id-manager-key
   */
  async getManagerKey(
    address: string,
    { block }: { block: string } = defaultRPCOptions
  ): Promise<ManagerKeyResponse> {
    this.validateAddress(address);
    const key = this.formatCacheKey(this.rpcClient.getRpcUrl(), RPCMethodName.GET_MANAGER_KEY, [
      block,
      address,
    ]);
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getManagerKey(address, { block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param address contract address from which we want to retrieve the delegate (baker)
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Access the delegate of a contract, if any
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-context-contracts-contract-id-delegate
   */
  async getDelegate(
    address: string,
    { block }: { block: string } = defaultRPCOptions
  ): Promise<DelegateResponse> {
    this.validateAddress(address);
    const key = this.formatCacheKey(this.rpcClient.getRpcUrl(), RPCMethodName.GET_DELEGATE, [
      block,
      address,
    ]);
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getDelegate(address, { block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param id Big Map ID
   * @param expr Expression hash to query (A b58check encoded Blake2b hash of the expression (The expression can be packed using the pack_data method))
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Access the value associated with a key in a big map.
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-context-big-maps-big-map-id-script-expr
   */
  async getBigMapExpr(
    id: string,
    expr: string,
    { block }: { block: string } = defaultRPCOptions
  ): Promise<BigMapResponse> {
    const key = this.formatCacheKey(this.rpcClient.getRpcUrl(), RPCMethodName.GET_BIG_MAP_EXPR, [
      block,
      id,
      expr,
    ]);
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getBigMapExpr(id, expr, { block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param id Big Map ID
   * @param page optional offset and length of the page (default offset 0 and length 100)
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Read one finite page of big-map values. The order is unspecified and the keys are not returned.
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-context-big-maps-big-map-id
   */
  async getBigMapValuesPage(
    id: string,
    page: BigMapPagination = {},
    { block }: { block: string } = defaultRPCOptions
  ): Promise<MichelsonV1Expression[]> {
    if (typeof this.rpcClient.getBigMapValuesPage !== 'function') {
      throw new UnsupportedActionError('The RPC client does not support big-map value reads');
    }
    const { offset, length } = normalizeBigMapPagination(page);
    const key = this.formatCacheKey(
      this.rpcClient.getRpcUrl(),
      RPCMethodName.GET_BIG_MAP_VALUES_PAGE,
      [block, id, String(offset), String(length)]
    );
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getBigMapValuesPage(id, { offset, length }, { block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param args contains optional query arguments (active, inactive, with_minimal_stake, without_minimal_stake)
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Lists all registered delegates by default with query arguments to filter unneeded values.
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-context-delegates-pkh
   */
  async getAllDelegates(
    args: AllDelegatesQueryArguments = {},
    { block }: { block: string } = defaultRPCOptions
  ): Promise<string[]> {
    const key = this.formatCacheKey(this.rpcClient.getRpcUrl(), RPCMethodName.GET_ALL_DELEGATES, [
      block,
      args,
    ]);
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getAllDelegates(args, { block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param address delegate address which we want to retrieve
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Everything about a delegate
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-context-delegates-pkh
   */
  async getDelegates(
    address: string,
    { block }: { block: string } = defaultRPCOptions
  ): Promise<DelegatesResponse> {
    this.validateAddress(address);
    const key = this.formatCacheKey(this.rpcClient.getRpcUrl(), RPCMethodName.GET_DELEGATES, [
      block,
      address,
    ]);
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getDelegates(address, { block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param address delegate address which we want to retrieve
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Returns the delegate info (e.g. voting power) found in the listings of the current voting period
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-context-delegates-pkh-voting-info
   */
  async getVotingInfo(
    address: string,
    { block }: { block: string } = defaultRPCOptions
  ): Promise<VotingInfoResponse> {
    this.validateAddress(address);
    const key = this.formatCacheKey(this.rpcClient.getRpcUrl(), RPCMethodName.GET_VOTING_INFO, [
      block,
      address,
    ]);
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getVotingInfo(address, { block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * All constants
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-context-constants
   */
  async getConstants({ block }: RPCOptions = defaultRPCOptions): Promise<ConstantsResponse> {
    const key = this.formatCacheKey(this.rpcClient.getRpcUrl(), RPCMethodName.GET_CONSTANTS, [
      block,
    ]);
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getConstants({ block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param options contains generic configuration for rpc calls to specified block (default to head) and version.
   * All the information about a block
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id
   * @example getBlock() will default to `/main/chains/block/head?version=1`
   * @example getBlock({ block: 'head~2') will return an offset of 2 from head blocks
   * @example getBlock({ block: 'BL8fTiWcSxWCjiMVnDkbh6EuhqVPZzgWheJ2dqwrxYRm9AephXh~2' }) will return an offset of 2 blocks from given block hash..
   */
  async getBlock({ block }: RPCOptions = defaultRPCOptions): Promise<BlockResponse> {
    const key = this.formatCacheKey(this.rpcClient.getRpcUrl(), RPCMethodName.GET_BLOCK, [block]);
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getBlock({ block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * The whole block header
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-header
   */
  async getBlockHeader({ block }: RPCOptions = defaultRPCOptions): Promise<BlockHeaderResponse> {
    const key = this.formatCacheKey(this.rpcClient.getRpcUrl(), RPCMethodName.GET_BLOCK_HEADER, [
      block,
    ]);
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getBlockHeader({ block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * The shell header of the block
   */
  async getBlockHeaderShell({
    block,
  }: RPCOptions = defaultRPCOptions): Promise<BlockHeaderShellResponse> {
    const key = this.formatCacheKey(
      this.rpcClient.getRpcUrl(),
      RPCMethodName.GET_BLOCK_HEADER_SHELL,
      [block]
    );
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response =
        prefersNarrowRead(this.rpcClient, ['getBlockHeaderShell'], ['getBlockHeader']) &&
        this.rpcClient.getBlockHeaderShell
          ? this.rpcClient.getBlockHeaderShell({ block })
          : this.getBlockHeader({ block }).then((header) => ({
              level: header.level,
              proto: header.proto,
              predecessor: header.predecessor,
              timestamp: header.timestamp,
              validation_pass: header.validation_pass,
              operations_hash: header.operations_hash,
              fitness: header.fitness,
              context: header.context,
            }));
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * List of operation hashes included in the block, grouped by validation pass.
   */
  async getOperationHashes({ block }: RPCOptions = defaultRPCOptions): Promise<string[][]> {
    const key = this.formatCacheKey(
      this.rpcClient.getRpcUrl(),
      RPCMethodName.GET_OPERATION_HASHES,
      [block]
    );
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response =
        prefersNarrowRead(this.rpcClient, ['getOperationHashes'], ['getBlock']) &&
        this.rpcClient.getOperationHashes
          ? this.rpcClient.getOperationHashes({ block })
          : this.getBlock({ block }).then((fullBlock) =>
              fullBlock.operations.map((pass) => pass.map((op) => op.hash))
            );
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param options contains generic configuration for rpc calls to specified block (default to head) and version
   * All the metadata associated to the block
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-metadata
   */
  async getBlockMetadata({ block }: RPCOptions = defaultRPCOptions): Promise<BlockMetadata> {
    const key = this.formatCacheKey(this.rpcClient.getRpcUrl(), RPCMethodName.GET_BLOCK_METADATA, [
      block,
    ]);
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getBlockMetadata({ block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param args contains optional query arguments (level, cycle, delegate, consensus_key, and max_round)
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Retrieves the list of delegates allowed to bake a block.
   * @see https://gitlab.com/tezos/tezos/-/blob/master/docs/api/alpha-openapi.json
   */
  async getBakingRights(
    args: BakingRightsQueryArguments = {},
    { block }: RPCOptions = defaultRPCOptions
  ): Promise<BakingRightsResponse> {
    const key = this.formatCacheKey(this.rpcClient.getRpcUrl(), RPCMethodName.GET_BAKING_RIGHTS, [
      block,
      args,
    ]);
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getBakingRights(args, { block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param args contains optional query arguments (level, cycle, delegate, and consensus_key)
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Retrieves the delegates allowed to attest a block
   * @see https://gitlab.com/tezos/tezos/-/blob/master/docs/api/alpha-openapi.json
   */
  async getAttestationRights(
    args: AttestationRightsQueryArguments = {},
    { block }: RPCOptions = defaultRPCOptions
  ): Promise<AttestationRightsResponse> {
    const key = this.formatCacheKey(
      this.rpcClient.getRpcUrl(),
      RPCMethodName.GET_ATTESTATION_RIGHTS,
      [block, args]
    );
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getAttestationRights(args, { block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Ballots casted so far during a voting period
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-votes-ballot-list
   */
  async getBallotList({ block }: RPCOptions = defaultRPCOptions): Promise<BallotListResponse> {
    const key = this.formatCacheKey(this.rpcClient.getRpcUrl(), RPCMethodName.GET_BALLOT_LIST, [
      block,
    ]);
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getBallotList({ block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Sum of ballots casted so far during a voting period
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-votes-ballots
   */
  async getBallots({ block }: RPCOptions = defaultRPCOptions): Promise<BallotsResponse> {
    const key = this.formatCacheKey(this.rpcClient.getRpcUrl(), RPCMethodName.GET_BALLOTS, [block]);
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getBallots({ block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Current proposal under evaluation.
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-votes-current-proposal
   */
  async getCurrentProposal({
    block,
  }: RPCOptions = defaultRPCOptions): Promise<CurrentProposalResponse> {
    const key = this.formatCacheKey(
      this.rpcClient.getRpcUrl(),
      RPCMethodName.GET_CURRENT_PROPOSAL,
      [block]
    );
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getCurrentProposal({ block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Current expected quorum.
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-votes-current-quorum
   */
  async getCurrentQuorum({
    block,
  }: RPCOptions = defaultRPCOptions): Promise<CurrentQuorumResponse> {
    const key = this.formatCacheKey(this.rpcClient.getRpcUrl(), RPCMethodName.GET_CURRENT_QUORUM, [
      block,
    ]);
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getCurrentQuorum({ block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * List of delegates with their voting power
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-votes-listings
   */
  async getVotesListings({
    block,
  }: RPCOptions = defaultRPCOptions): Promise<VotesListingsResponse> {
    const key = this.formatCacheKey(this.rpcClient.getRpcUrl(), RPCMethodName.GET_VOTES_LISTINGS, [
      block,
    ]);
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getVotesListings({ block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * List of proposals with number of supporters
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-votes-proposals
   */
  async getProposals({ block }: RPCOptions = defaultRPCOptions): Promise<ProposalsResponse> {
    const key = this.formatCacheKey(this.rpcClient.getRpcUrl(), RPCMethodName.GET_PROPOSALS, [
      block,
    ]);
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getProposals({ block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param data operation contents to forge
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Forge an operation returning the unsigned bytes
   * @see https://gitlab.com/tezos/tezos/-/blob/master/docs/api/alpha-openapi.json
   */
  async forgeOperations(
    data: ForgeOperationsParams,
    { block }: RPCOptions = defaultRPCOptions
  ): Promise<string> {
    return this.rpcClient.forgeOperations(data, { block });
  }

  /**
   * @param signedOpBytes signed bytes to inject
   * Inject an operation in node and broadcast it and return the ID of the operation
   * @see https://tezos.gitlab.io/shell/rpc.html#post-injection-operation
   */
  async injectOperation(signedOpBytes: string): Promise<OperationHash> {
    return this.rpcClient.injectOperation(signedOpBytes);
  }

  /**
   * @param ops Operations to apply
   * @param options contains generic configuration for rpc calls to specified block and version
   * Simulate the application of the operations with the context of the given block and return the result of each operation application
   * @see https://tezos.gitlab.io/active/rpc.html#post-block-id-helpers-preapply-operations
   */
  async preapplyOperations(
    ops: PreapplyParams,
    { block }: RPCOptions = defaultRPCOptions
  ): Promise<PreapplyResponse[]> {
    return this.rpcClient.preapplyOperations(ops, { block });
  }

  /**
   * @param contract address of the contract we want to get the entrypoints of
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Return the list of entrypoints of the contract
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-context-contracts-contract-id-entrypoints
   * @remarks version 005_PsBABY5H
   */
  async getEntrypoints(
    contract: string,
    { block }: RPCOptions = defaultRPCOptions
  ): Promise<EntrypointsResponse> {
    this.validateContract(contract);
    const key = this.formatCacheKey(this.rpcClient.getRpcUrl(), RPCMethodName.GET_ENTRYPOINTS, [
      block,
      contract,
    ]);
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getEntrypoints(contract, { block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param op Operation to simulate
   * @param options contains generic configuration for rpc calls to specified block and version
   * Simulate running an operation at some future moment (based on the number of blocks given in the `latency` argument), and return the operation application result.
   * @see https://gitlab.com/tezos/tezos/-/blob/master/docs/api/alpha-openapi.json
   */
  async simulateOperation(
    op: RPCSimulateOperationParam,
    { block }: RPCOptions = defaultRPCOptions
  ): Promise<PreapplyResponse> {
    return this.rpcClient.simulateOperation(op, { block });
  }

  /**
   * @param code Code to run
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Run a Michelson script in the current context
   * @see https://gitlab.com/tezos/tezos/-/blob/master/docs/api/alpha-openapi.json
   */
  async runCode(
    code: RPCRunCodeParam,
    { block }: RPCOptions = defaultRPCOptions
  ): Promise<RunCodeResult> {
    return this.rpcClient.runCode(code, { block });
  }

  /**
   * @param code Code to run, with the same parameters as `runCode`
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Forward trace requests without caching. Custom clients may omit this capability.
   * @see https://octez.tezos.com/docs/active/rpc.html#post-block-id-helpers-scripts-trace-code
   */
  async traceCode(
    code: RPCRunCodeParam,
    { block }: RPCOptions = defaultRPCOptions
  ): Promise<TraceCodeResult> {
    if (typeof this.rpcClient.traceCode !== 'function') {
      throw new UnsupportedActionError('The RPC client does not support traceCode');
    }
    return this.rpcClient.traceCode(code, { block });
  }

  /**
   * @param viewScriptParams Parameters of the script view to run
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Simulate a call to a michelson view
   * @see https://gitlab.com/tezos/tezos/-/blob/master/docs/api/alpha-openapi.json
   */
  async runScriptView(
    { unparsing_mode = 'Readable', ...rest }: RPCRunScriptViewParam,
    { block }: RPCOptions = defaultRPCOptions
  ): Promise<RunScriptViewResult> {
    return this.rpcClient.runScriptView(
      {
        unparsing_mode,
        ...rest,
      },
      { block }
    );
  }

  /**
   * @param viewParams Parameters of the view to run
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Simulate a call to a view following the TZIP-4 standard.
   * @see https://gitlab.com/tezos/tezos/-/blob/master/docs/api/alpha-openapi.json
   */
  async runView(
    { unparsing_mode = 'Readable', ...rest }: RPCRunViewParam,
    { block }: RPCOptions = defaultRPCOptions
  ): Promise<RunViewResult> {
    return this.rpcClient.runView(
      {
        unparsing_mode,
        ...rest,
      },
      { block }
    );
  }

  async getChainId() {
    const key = this.formatCacheKey(this.rpcClient.getRpcUrl(), RPCMethodName.GET_CHAIN_ID, []);
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getChainId();
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param data Data to pack
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Computes the serialized version of a data expression using the same algorithm as script instruction PACK
   * Note: You should always verify the packed bytes before signing or requesting that they be signed when using the RPC to pack.
   * This precaution helps protect you and your applications users from RPC nodes that have been compromised.
   * A node that is operated by a bad actor, or compromised by a bad actor could return a fully formed operation that does not correspond to the input provided to the RPC endpoint.
   * A safer solution to pack and sign data would be to use the `packDataBytes` function available in the `@taquito/michel-codec` package.
   * @example packData({ data: { string: "test" }, type: { prim: "string" } })
   * @see https://gitlab.com/tezos/tezos/-/blob/master/docs/api/alpha-openapi.json
   */
  async packData(
    data: PackDataParams,
    { block }: RPCOptions = defaultRPCOptions
  ): Promise<{ packed: string; gas: BigNumber | 'unaccounted' | undefined }> {
    const key = this.formatCacheKey(
      this.rpcClient.getRpcUrl(),
      RPCMethodName.PACK_DATA,
      [block],
      data
    );
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.packData(data, { block });
      this.put(key, response);
      return response;
    }
  }

  /**
   *
   * Return rpc root url
   */
  getRpcUrl() {
    return this.rpcClient.getRpcUrl();
  }

  /**
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Returns the voting period (index, kind, starting position) and related information (position, remaining) of the interrogated block
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-votes-current-period
   */
  async getCurrentPeriod({
    block,
  }: RPCOptions = defaultRPCOptions): Promise<VotingPeriodBlockResult> {
    const key = this.formatCacheKey(this.rpcClient.getRpcUrl(), RPCMethodName.GET_CURRENT_PERIOD, [
      block,
    ]);
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getCurrentPeriod({ block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Returns the voting period (index, kind, starting position) and related information (position, remaining) of the next block.Useful to craft operations that will be valid in the next block
   * @example getSuccessorPeriod() will default to successor voting period for /main/chains/block/head.
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-votes-successor-period
   */
  async getSuccessorPeriod({
    block,
  }: RPCOptions = defaultRPCOptions): Promise<VotingPeriodBlockResult> {
    const key = this.formatCacheKey(
      this.rpcClient.getRpcUrl(),
      RPCMethodName.GET_SUCCESSOR_PERIOD,
      [block]
    );
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getSuccessorPeriod({ block });
      this.put(key, response);
      return response;
    }
  }

  get supportsSaplingDiffOffsets(): boolean {
    return (
      this.rpcClient.supportsSaplingDiffOffsets === true &&
      this.getSaplingDiffById === RpcClientCache.prototype.getSaplingDiffById &&
      this.getSaplingDiffByContract === RpcClientCache.prototype.getSaplingDiffByContract
    );
  }

  private saplingDiffQuery(offsets: SaplingDiffOffsets) {
    const query = normalizeSaplingDiffOffsets(offsets);
    if (!query || this.rpcClient.supportsSaplingDiffOffsets === true) {
      return query;
    }
    if (query.offset_commitment || query.offset_nullifier) {
      throw new UnsupportedActionError('The RPC client does not support Sapling diff offsets');
    }
    return undefined;
  }

  /**
   * @param id Sapling state ID
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * @param offsets optional number of commitments and nullifiers to skip (default 0, the whole state)
   * @returns The state root and entries after the supplied offsets.
   * @throws {@link UnsupportedActionError} if the client cannot apply a nonzero offset.
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-context-sapling-sapling-state-id-get-diff
   */
  async getSaplingDiffById(
    id: string,
    { block }: { block: string } = defaultRPCOptions,
    offsets: SaplingDiffOffsets = {}
  ): Promise<SaplingDiffResponse> {
    const query = this.saplingDiffQuery(offsets);
    const key = this.formatCacheKey(
      this.rpcClient.getRpcUrl(),
      RPCMethodName.GET_SAPLING_DIFF_BY_ID,
      query ? [block, id, query] : [block, id]
    );
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = query
        ? this.rpcClient.getSaplingDiffById(id, { block }, offsets)
        : this.rpcClient.getSaplingDiffById(id, { block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param contract address of the contract we want to get the sapling diff
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * @param offsets optional number of commitments and nullifiers to skip (default 0, the whole state)
   * @returns The state root and entries after the supplied offsets.
   * @throws {@link UnsupportedActionError} if the client cannot apply a nonzero offset.
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-context-contracts-contract-id-single-sapling-get-diff
   */
  async getSaplingDiffByContract(
    contract: string,
    { block }: { block: string } = defaultRPCOptions,
    offsets: SaplingDiffOffsets = {}
  ): Promise<SaplingDiffResponse> {
    const query = this.saplingDiffQuery(offsets);
    const key = this.formatCacheKey(
      this.rpcClient.getRpcUrl(),
      RPCMethodName.GET_SAPLING_DIFF_BY_CONTRACT,
      query ? [block, contract, query] : [block, contract]
    );
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = query
        ? this.rpcClient.getSaplingDiffByContract(contract, { block }, offsets)
        : this.rpcClient.getSaplingDiffByContract(contract, { block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * get current and next protocol
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-protocols
   */
  async getProtocols({ block }: { block: string } = defaultRPCOptions): Promise<ProtocolsResponse> {
    const key = this.formatCacheKey(this.rpcClient.getRpcUrl(), RPCMethodName.GET_PROTOCOLS, [
      block,
    ]);
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getProtocols({ block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param protocol the protocol hash to look up (default to empty string)
   * get current and next protocol
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-protocols
   */
  async getProtocolActivations(protocol: string = ''): Promise<ProtocolActivationsResponse> {
    if (protocol) {
      const protocolValidation = validateProtocol(protocol);
      if (protocolValidation !== ValidationResult.VALID) {
        throw new InvalidProtocolHashError(protocol, protocolValidation);
      }
    }
    const key = this.formatCacheKey(
      this.rpcClient.getRpcUrl(),
      RPCMethodName.GET_PROTOCOL_ACTIVATIONS,
      [protocol]
    );
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getProtocolActivations(protocol);
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param contract address of the contract we want to retrieve storage information of
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Access the used storage space of the contract
   * @see https://gitlab.com/tezos/tezos/-/blob/master/docs/api/alpha-openapi.json
   */
  async getStorageUsedSpace(
    contract: string,
    { block }: { block: string } = defaultRPCOptions
  ): Promise<string> {
    const key = this.formatCacheKey(
      this.rpcClient.getRpcUrl(),
      RPCMethodName.GET_STORAGE_USED_SPACE,
      [block, contract]
    );
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getStorageUsedSpace(contract, { block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param contract address of the contract we want to retrieve storage information of
   * @param options contains generic configuration for rpc calls to specified block (default to head)
=   * Access the paid storage space of the contract
   * @see https://gitlab.com/tezos/tezos/-/blob/master/docs/api/alpha-openapi.json
   */
  async getStoragePaidSpace(
    contract: string,
    { block }: { block: string } = defaultRPCOptions
  ): Promise<string> {
    const key = this.formatCacheKey(
      this.rpcClient.getRpcUrl(),
      RPCMethodName.GET_STORAGE_PAID_SPACE,
      [block, contract]
    );
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getStoragePaidSpace(contract, { block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param contract implicit or originated address we want to retrieve ticket balance of
   * @param ticket object to specify a ticket by ticketer, content type and content
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Access the contract's balance of ticket with specified ticketer, content type, and content.
   * @example ticket { ticketer: 'address', content_type: { prim: "string" }, content: { string: 'ticket1' } }
   * @see https://gitlab.com/tezos/tezos/-/blob/master/docs/api/alpha-openapi.json
   */
  async getTicketBalance(
    contract: string,
    ticket: TicketTokenParams,
    { block }: RPCOptions = defaultRPCOptions
  ): Promise<string> {
    const key = this.formatCacheKey(
      this.rpcClient.getRpcUrl(),
      RPCMethodName.GET_TICKET_BALANCE,
      [block, contract],
      ticket
    );
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getTicketBalance(contract, ticket, { block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param contract originated address we want to retrieve ticket balances of
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Access the complete list of tickets owned by the given contract by scanning the contract's storage.
   * @see https://gitlab.com/tezos/tezos/-/blob/master/docs/api/alpha-openapi.json
   */
  async getAllTicketBalances(
    contract: string,
    { block }: RPCOptions = defaultRPCOptions
  ): Promise<AllTicketBalances> {
    const key = this.formatCacheKey(
      this.rpcClient.getRpcUrl(),
      RPCMethodName.GET_ALL_TICKET_BALANCES,
      [block, contract]
    );
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getAllTicketBalances(contract, { block });
      this.put(key, response);
      return response;
    }
  }
  /**
   * Returns the cycle at which the launch of the Adaptive Issuance feature is set to happen. A result of null means that the feature is not yet set to launch.
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-context-adaptive-issuance-launch-cycle
   */
  async getAdaptiveIssuanceLaunchCycle({
    block,
  }: RPCOptions = defaultRPCOptions): Promise<AILaunchCycleResponse> {
    const key = this.formatCacheKey(
      this.rpcClient.getRpcUrl(),
      RPCMethodName.GET_ADAPTIVE_ISSUANCE_LAUNCH_CYCLE,
      [block]
    );
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getAdaptiveIssuanceLaunchCycle({ block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * List the prevalidated operations in mempool (accessibility of mempool depends on each rpc endpoint)
   * @param args has 5 optional properties
   * @default args { version: '2', validated: true, refused: true, outdated, true, branchRefused: true, branchDelayed: true, validationPass: undefined }
   */
  async getPendingOperations(
    args: PendingOperationsQueryArguments = {}
  ): Promise<PendingOperationsV2> {
    const key = this.formatCacheKey(
      this.rpcClient.getRpcUrl(),
      RPCMethodName.GET_PENDING_OPERATIONS,
      [args]
    );
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getPendingOperations(args);
      this.put(key, response);
      return response;
    }
  }

  /**
   * Returns the current mempool fee filter configuration.
   * @param args optional query arguments for the mempool/filter endpoint
   */
  async getMempoolFilter(args: MempoolFilterQueryArguments = {}): Promise<MempoolFilterResponse> {
    const key = this.formatCacheKey(this.rpcClient.getRpcUrl(), RPCMethodName.GET_MEMPOOL_FILTER, [
      args,
    ]);
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getMempoolFilter(args);
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param delegate delegate address which we want to retrieve active staking parameters
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Returns the currently active staking parameters for the given delegate
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-context-delegates-pkh-active-staking-parameters
   */
  async getActiveStakingParameters(
    delegate: string,
    { block }: RPCOptions = defaultRPCOptions
  ): Promise<ActiveStakingParametersResponse> {
    this.validateAddress(delegate);
    const key = this.formatCacheKey(
      this.rpcClient.getRpcUrl(),
      RPCMethodName.GET_ACTIVE_STAKING_PARAMETERS,
      [block, delegate]
    );
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getActiveStakingParameters(delegate, { block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param delegate delegate address which we want to retrieve pending staking parameters
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Returns the pending values for the given delegate's staking parameters
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-context-delegates-pkh-pending-staking-parameters
   */
  async getPendingStakingParameters(
    delegate: string,
    { block }: RPCOptions = defaultRPCOptions
  ): Promise<PendingStakingParametersResponse> {
    this.validateAddress(delegate);
    const key = this.formatCacheKey(
      this.rpcClient.getRpcUrl(),
      RPCMethodName.GET_PENDING_STAKING_PARAMETERS,
      [block, delegate]
    );
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getPendingStakingParameters(delegate, { block });
      this.put(key, response);
      return response;
    }
  }

  /**
   * @param destination address to retrieve the index for
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Returns the index assigned to the address if it was indexed by the opcode INDEX_ADDRESS, otherwise returns null
   * @see https://octez.tezos.com/docs/alpha/rpc.html#get-block-id-context-destination-destination-id-index
   */
  async getDestinationIndex(
    destination: string,
    { block }: RPCOptions = defaultRPCOptions
  ): Promise<DestinationIndexResponse> {
    const key = this.formatCacheKey(
      this.rpcClient.getRpcUrl(),
      RPCMethodName.GET_DESTINATION_INDEX,
      [block, destination]
    );
    if (this.has(key)) {
      return this.get(key);
    } else {
      const response = this.rpcClient.getDestinationIndex(destination, { block });
      this.put(key, response);
      return response;
    }
  }
  /** Aggregate BLS public keys after checking their proofs of possession.
   * @param keys Base58Check-encoded public keys and proofs.
   * @returns The aggregate key and hash, or null if aggregation or proof verification fails.
   * @see https://octez.tezos.com/docs/_static/rpc-openapi.html
   */
  async aggregatePublicKeys(
    keys: BlsPublicKeyWithProof[]
  ): Promise<BlsAggregatePublicKeysResponse> {
    return this.rpcClient.aggregatePublicKeys(keys);
  }

  /** Check a Base58Check-encoded BLS proof of possession. Returns false for an invalid proof.
   * @see https://octez.tezos.com/docs/_static/rpc-openapi.html
   */
  async checkProof(key: BlsPublicKeyWithProof): Promise<boolean> {
    return this.rpcClient.checkProof(key);
  }

  /** Aggregate BLS signatures. Returns null if aggregation or signature verification fails.
   * @see https://octez.tezos.com/docs/_static/rpc-openapi.html
   */
  async aggregateSignatures(params: BlsAggregateSignaturesParams): Promise<BlsSignatureResponse> {
    return this.rpcClient.aggregateSignatures(params);
  }

  /** Reconstruct a BLS threshold signature. Returns null if reconstruction or verification fails.
   * @see https://octez.tezos.com/docs/_static/rpc-openapi.html
   */
  async thresholdSignatures(params: BlsThresholdSignaturesParams): Promise<BlsSignatureResponse> {
    return this.rpcClient.thresholdSignatures(params);
  }
  /** Forward aggregate proof requests without caching. Custom clients may omit this capability. */
  async aggregateProofs(params: BlsAggregateProofsParams): Promise<BlsSignatureResponse> {
    if (typeof this.rpcClient.aggregateProofs !== 'function') {
      throw new UnsupportedActionError('The RPC client does not support aggregateProofs');
    }
    return this.rpcClient.aggregateProofs(params);
  }
}

/**
 * @packageDocumentation
 * @module @taquito/rpc
 */
import {
  HttpBackend,
  HttpRequestOptions,
  HttpResponseError,
  STATUS_CODE,
} from '@taquito/http-utils';
import BigNumber from 'bignumber.js';
import {
  defaultChain,
  defaultRPCOptions,
  RpcClientInterface,
  RPCOptions,
} from './rpc-client-interface';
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
  MichelsonV1ExpressionExtended,
  OperationHash,
  PackDataParams,
  PackDataResponse,
  PreapplyParams,
  PreapplyResponse,
  ProposalsResponse,
  ProtocolsResponse,
  RPCRunCodeParam,
  RPCRunViewParam,
  RPCRunScriptViewParam,
  RunCodeResult,
  TraceCodeResult,
  RunViewResult,
  RunScriptViewResult,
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
  RPCSimulateOperationParam,
  AILaunchCycleResponse,
  AllDelegatesQueryArguments,
  ProtocolActivationsResponse,
  ActiveStakingParametersResponse,
  PendingStakingParametersResponse,
  DestinationIndexResponse,
  MempoolFilterQueryArguments,
  MempoolFilterResponse,
} from './types';
import {
  castToBigNumber,
  normalizeBigMapPagination,
  normalizeSaplingDiffOffsets,
} from './utils/utils';
import {
  validateAddress,
  validateBlock,
  validateChain,
  validateContractAddress,
  ValidationResult,
  validateProtocol,
  InvalidProtocolHashError,
  isValidPrefixedValue,
  PrefixV2,
} from '@taquito/utils';
import {
  InvalidAddressError,
  InvalidBigMapParameterError,
  InvalidBlockIdError,
  InvalidChainIdError,
  InvalidContractAddressError,
  ParameterValidationError,
} from '@taquito/core';

// Block identifiers that Octez `parse_block` accepts: a block hash, a level, or an alias, optionally
// followed by one `~N`, `-N` or `+N` offset. Levels and offsets use OCaml integer syntax, as in
// Octez (`0x2`, `0o2`, `0b10`, `1_000`, a leading `+`); the offset digits may be omitted (`head~`)
// and the identifier may start with `~`. Every form uses only characters that cannot change the
// route, and each one was sent unchanged by 25.2.0 and answered by the node.
const OCAML_NAT =
  '(?:0[xX][0-9a-fA-F][0-9a-fA-F_]*|0[oO][0-7][0-7_]*|0[bB][01][01_]*|[0-9][0-9_]*)';
const BLOCK_ID = new RegExp(
  `^~?(head|genesis|checkpoint|savepoint|caboose|[+-]?${OCAML_NAT}|B[1-9A-HJ-NP-Za-km-z]{50})(?:([~+-])(${OCAML_NAT})?)?$`
);
const NON_NEGATIVE_INTEGER = /^\d+$/;

// Parses an OCaml integer literal without its sign.
const parseOcamlNat = (value: string): bigint => BigInt(value.replace(/_/g, ''));

function isValidBlockId(block: string): boolean {
  const match = BLOCK_ID.exec(block);
  if (match === null) {
    return false;
  }
  const [, base, offset] = match;
  if (base === 'head') {
    return offset !== '+';
  }
  if (base === 'genesis') {
    return offset === undefined || offset === '+';
  }
  if (base.startsWith('B')) {
    return validateBlock(base) === ValidationResult.VALID;
  }
  if (base === 'checkpoint' || base === 'savepoint' || base === 'caboose') {
    return true;
  }
  // A level. Octez rejects negative levels but reads -0 as level 0.
  return !base.startsWith('-') || parseOcamlNat(base.slice(1)) === 0n;
}

export { castToBigNumber } from './utils/utils';

export { InvalidBigMapParameterError, UnsupportedActionError } from '@taquito/core';

export {
  RPCOptions,
  defaultChain,
  defaultRPCOptions,
  RpcClientInterface,
} from './rpc-client-interface';

export { RpcClientCache } from './rpc-client-modules/rpc-cache';

export * from './types';

export { OpKind } from './opkind';

export { VERSION } from './version';

/***
 * RpcClient allows interaction with Tezos network through an rpc node
 */
export class RpcClient implements RpcClientInterface {
  private checkedChain?: string;

  /**
   *
   * @param url rpc root url
   * @param chain chain (default main)
   * @param httpBackend Http backend that issue http request.
   * You can override it by providing your own if you which to hook in the request/response
   *
   * @example new RpcClient('https://mainnet.tezos.ecadinfra.com/', 'main') this will use https://mainnet.tezos.ecadinfra.com//chains/main
   */
  constructor(
    protected url: string,
    protected chain: string = defaultChain,
    protected httpBackend: HttpBackend = new HttpBackend()
  ) {}

  protected createURL(path: string) {
    // Trim trailing slashes because it is assumed to be included in path
    // the regex solution is prone to ReDoS. Please see: https://stackoverflow.com/questions/6680825/return-string-without-trailing-slash#comment124306698_6680877
    // We also got a CodeQL error for the regex based solution
    let rootUrl = this.url;
    while (rootUrl.endsWith('/')) {
      rootUrl = rootUrl.slice(0, -1);
    }
    return `${rootUrl}${path}`;
  }

  /**
   * Returns `/chains/<chain>` after checking the chain: `main`, `test` or a Base58 chain id,
   * the forms Octez `parse_chain` accepts. The last chain that passed is remembered so that a
   * client built with a chain id runs the checksum once.
   */
  private chainPath(): string {
    const chain = String(this.chain);
    if (chain !== this.checkedChain) {
      if (chain !== 'main' && chain !== 'test') {
        const chainValidation = validateChain(chain);
        if (chainValidation !== ValidationResult.VALID) {
          throw new InvalidChainIdError(chain, chainValidation);
        }
      }
      this.checkedChain = chain;
    }
    return `/chains/${chain}`;
  }

  /**
   * Returns `/chains/<chain>/blocks/<block>` after checking both identifiers.
   * The block can be a hash, a level, `head`, `genesis`, `checkpoint`, `savepoint` or `caboose`,
   * with an optional `~N`, `-N` or `+N` offset (`head` takes no `+N`, `genesis` takes only `+N`).
   */
  private blockPath(block: string): string {
    const chainPath = this.chainPath();
    const blockId = String(block);
    if (!isValidBlockId(blockId)) {
      throw new InvalidBlockIdError(
        blockId,
        'expected a block hash, a level, or head, genesis, checkpoint, savepoint or caboose, with an optional ~N, -N or +N offset'
      );
    }
    return `${chainPath}/blocks/${blockId}`;
  }

  private validateAddress(address: string) {
    const addressValidation = validateAddress(address);
    if (addressValidation !== ValidationResult.VALID) {
      throw new InvalidAddressError(address, addressValidation);
    }
    // validateAddress accepts a %entrypoint suffix, but every caller here puts the address in
    // a URL path, where the node expects the bare address.
    if (address.includes('%')) {
      throw new InvalidAddressError(address, 'expected an address without an entrypoint');
    }
  }

  private validateDestination(destination: string) {
    // Octez destinations also include zk rollups, which validateAddress does not accept.
    if (!isValidPrefixedValue(destination, [PrefixV2.ZkRollupHash])) {
      this.validateAddress(destination);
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
    const hash = await this.httpBackend.createRequest<string>({
      url: this.createURL(`${this.blockPath(block)}/hash`),
      method: 'GET',
    });
    return hash;
  }

  /**
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * List the ancestors of the given block which, if referred to as the branch in an operation header, are recent enough for that operation to be included in the current block.
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-live-blocks
   */
  async getLiveBlocks({ block }: RPCOptions = defaultRPCOptions): Promise<string[]> {
    const blocks = await this.httpBackend.createRequest<string[]>({
      url: this.createURL(`${this.blockPath(block)}/live_blocks`),
      method: 'GET',
    });
    return blocks;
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
    const balance = await this.httpBackend.createRequest<BalanceResponse>({
      url: this.createURL(`${this.blockPath(block)}/context/contracts/${address}/balance`),
      method: 'GET',
    });
    return new BigNumber(balance);
  }

  /**
   * @param address address from which we want to retrieve the spendable balance
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * The spendable balance of a contract (in mutez), also known as liquid balance. Corresponds to tez owned by the contract that are neither staked, nor in unstaked requests, nor in frozen bonds. Identical to the 'balance' RPC.
   */
  async getSpendable(
    address: string,
    { block }: RPCOptions = defaultRPCOptions
  ): Promise<BalanceResponse> {
    this.validateAddress(address);
    const balance = await this.httpBackend.createRequest<BalanceResponse>({
      url: this.createURL(`${this.blockPath(block)}/context/contracts/${address}/spendable`),
      method: 'GET',
    });
    return new BigNumber(balance);
  }

  /**
   * @param address address from which we want to retrieve balance and frozen bonds
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * The sum (in mutez) of the spendable balance and frozen bonds of a contract. Corresponds to the contract's full balance from which staked funds and unstake requests have been excluded. Identical to the 'spendable_and_frozen_bonds' RPC.
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-context-contracts-contract-id-full-balance
   */
  async getBalanceAndFrozenBonds(
    address: string,
    { block }: RPCOptions = defaultRPCOptions
  ): Promise<BalanceResponse> {
    this.validateAddress(address);
    const balance = await this.httpBackend.createRequest<BalanceResponse>({
      url: this.createURL(
        `${this.blockPath(block)}/context/contracts/${address}/balance_and_frozen_bonds`
      ),
      method: 'GET',
    });
    return new BigNumber(balance);
  }

  /**
   * @param address address from which we want to retrieve spendable and frozen bonds
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * The sum (in mutez) of the spendable balance and frozen bonds of a contract. Corresponds to the contract's full balance from which staked funds and unstake requests have been excluded. Identical to the 'balance_and_frozen_bonds' RPC.
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-context-contracts-contract-id-full-balance
   */
  async getSpendableAndFrozenBonds(
    address: string,
    { block }: RPCOptions = defaultRPCOptions
  ): Promise<BalanceResponse> {
    this.validateAddress(address);
    const balance = await this.httpBackend.createRequest<BalanceResponse>({
      url: this.createURL(
        `${this.blockPath(block)}/context/contracts/${address}/spendable_and_frozen_bonds`
      ),
      method: 'GET',
    });
    return new BigNumber(balance);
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
    const balance = await this.httpBackend.createRequest<BalanceResponse>({
      url: this.createURL(`${this.blockPath(block)}/context/contracts/${address}/full_balance`),
      method: 'GET',
    });
    return new BigNumber(balance);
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
    const balance = await this.httpBackend.createRequest<BalanceResponse>({
      url: this.createURL(`${this.blockPath(block)}/context/contracts/${address}/staked_balance`),
      method: 'GET',
    });
    return new BigNumber(balance);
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
    const balance = await this.httpBackend.createRequest<BalanceResponse>({
      url: this.createURL(
        `${this.blockPath(block)}/context/contracts/${address}/unstaked_finalizable_balance`
      ),
      method: 'GET',
    });
    return new BigNumber(balance);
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
    const balance = await this.httpBackend.createRequest<BalanceResponse>({
      url: this.createURL(
        `${this.blockPath(block)}/context/contracts/${address}/unstaked_frozen_balance`
      ),
      method: 'GET',
    });
    return new BigNumber(balance);
  }

  /**
   * @param address address from which we want to retrieve the unstaked requests
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Access the unstake requests of the contract. The requests that appear in the finalizable field can be finalized, which means that the contract can transfer these (no longer frozen) funds to their spendable balance with a [finalize_unstake] operation call. Returns null if there is no unstake request pending.
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-context-contracts-contract-id-unstake-requests
   */
  async getUnstakeRequests(
    address: string,
    { block }: RPCOptions = defaultRPCOptions
  ): Promise<UnstakeRequestsResponse> {
    this.validateAddress(address);
    const response = await this.httpBackend.createRequest<UnstakeRequestsResponse>({
      url: this.createURL(`${this.blockPath(block)}/context/contracts/${address}/unstake_requests`),
      method: 'GET',
    });
    return response === null
      ? null
      : {
          finalizable: response.finalizable.map(({ amount, ...rest }) => {
            const castedToBigNumber: any = castToBigNumber({ amount }, ['amount']);
            return {
              ...rest,
              amount: castedToBigNumber.amount,
            };
          }),
          unfinalizable: {
            delegate: response.unfinalizable.delegate,
            requests: response.unfinalizable.requests.map(({ amount, cycle }) => {
              const castedToBigNumber: any = castToBigNumber({ amount }, ['amount']);
              return {
                cycle,
                amount: castedToBigNumber.amount,
              };
            }),
          },
        };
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
    return this.httpBackend.createRequest<StorageResponse>({
      url: this.createURL(`${this.blockPath(block)}/context/contracts/${address}/storage`),
      method: 'GET',
    });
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
    return this.httpBackend.createRequest<ScriptResponse>({
      url: this.createURL(`${this.blockPath(block)}/context/contracts/${address}/script`),
      method: 'GET',
    });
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
    return this.httpBackend.createRequest<ScriptResponse>(
      {
        url: this.createURL(
          `${this.blockPath(block)}/context/contracts/${address}/script/normalized`
        ),
        method: 'POST',
      },
      unparsingMode
    );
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
    const contractResponse = await this.httpBackend.createRequest<ContractResponse>({
      url: this.createURL(`${this.blockPath(block)}/context/contracts/${address}`),
      method: 'GET',
    });
    return {
      ...contractResponse,
      balance: new BigNumber(contractResponse.balance),
    };
  }

  /**
   * @param address address from which we want to retrieve the counter
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Access the counter of a contract, if any.
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-context-contracts-contract-id-counter
   */
  async getCounter(
    address: string,
    { block }: { block: string } = defaultRPCOptions
  ): Promise<string> {
    this.validateAddress(address);
    const counter = await this.httpBackend.createRequest<string | undefined>({
      url: this.createURL(`${this.blockPath(block)}/context/contracts/${address}/counter`),
      method: 'GET',
    });
    return counter ?? '0';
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
    return this.httpBackend.createRequest<ManagerKeyResponse>({
      url: this.createURL(`${this.blockPath(block)}/context/contracts/${address}/manager_key`),
      method: 'GET',
    });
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
    let delegate: DelegateResponse;
    try {
      delegate = await this.httpBackend.createRequest<DelegateResponse>({
        url: this.createURL(`${this.blockPath(block)}/context/contracts/${address}/delegate`),
        method: 'GET',
      });
    } catch (ex) {
      if (ex instanceof HttpResponseError && ex.status === STATUS_CODE.NOT_FOUND) {
        delegate = null;
      } else {
        throw ex;
      }
    }
    return delegate;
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
    const mapId = String(id);
    const exprHash = String(expr);
    if (!NON_NEGATIVE_INTEGER.test(mapId)) {
      throw new InvalidBigMapParameterError(
        'ID',
        `expected a non-negative integer, got "${mapId}"`
      );
    }
    if (!isValidPrefixedValue(exprHash, [PrefixV2.ScriptExpr])) {
      throw new InvalidBigMapParameterError(
        'expression hash',
        `expected a Base58 "expr" hash, got "${exprHash}"`
      );
    }
    return this.httpBackend.createRequest<BigMapResponse>({
      url: this.createURL(`${this.blockPath(block)}/context/big_maps/${mapId}/${exprHash}`),
      method: 'GET',
    });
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
    if (typeof id !== 'string' || !/^\d+$/.test(id)) {
      throw new InvalidBigMapParameterError('ID', `expected a non-negative integer, got "${id}"`);
    }
    return this.httpBackend.createRequest<MichelsonV1Expression[]>({
      url: this.createURL(`${this.blockPath(block)}/context/big_maps/${id}`),
      method: 'GET',
      query: normalizeBigMapPagination(page),
    });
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
    return await this.httpBackend.createRequest<string[]>({
      url: this.createURL(`${this.blockPath(block)}/context/delegates`),
      method: 'GET',
      query: args,
    });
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
    const response = await this.httpBackend.createRequest<DelegatesResponse>({
      url: this.createURL(`${this.blockPath(block)}/context/delegates/${address}`),
      method: 'GET',
    });

    const castedResponse: any = castToBigNumber(response, [
      'balance',
      'full_balance',
      'current_frozen_deposits',
      'frozen_deposits',
      'frozen_balance',
      'frozen_deposits_limit',
      'staking_balance',
      'delegated_balance',
      'voting_power',
      'total_delegated_stake',
      'staking_denominator',
    ]);

    if (response.frozen_balance_by_cycle) {
      return {
        ...response,
        ...castedResponse,
        frozen_balance_by_cycle: response.frozen_balance_by_cycle.map(
          ({ deposit, deposits, fees, rewards, ...rest }) => {
            const castedToBigNumber: any = castToBigNumber({ deposit, deposits, fees, rewards }, [
              'deposit',
              'deposits',
              'fees',
              'rewards',
            ]);
            return {
              ...rest,
              deposit: castedToBigNumber.deposit,
              deposits: castedToBigNumber.deposits,
              fees: castedToBigNumber.fees,
              rewards: castedToBigNumber.rewards,
            };
          }
        ),
      };
    } else {
      return {
        ...response,
        ...castedResponse,
      };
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
    return await this.httpBackend.createRequest<VotingInfoResponse>({
      url: this.createURL(`${this.blockPath(block)}/context/delegates/${address}/voting_info`),
      method: 'GET',
    });
  }

  /**
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * All constants
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-context-constants
   */
  async getConstants({ block }: RPCOptions = defaultRPCOptions): Promise<ConstantsResponse> {
    const response = await this.httpBackend.createRequest<ConstantsResponse>({
      url: this.createURL(`${this.blockPath(block)}/context/constants`),
      method: 'GET',
    });

    const castedResponse: any = castToBigNumber(response, [
      'time_between_blocks',
      'hard_gas_limit_per_operation',
      'hard_gas_limit_per_block',
      'proof_of_work_threshold',
      'tokens_per_roll',
      'seed_nonce_revelation_tip',
      'block_security_deposit',
      'endorsement_security_deposit',
      'block_reward',
      'endorsement_reward',
      'cost_per_byte',
      'hard_storage_limit_per_operation',
      'test_chain_duration',
      'baking_reward_per_endorsement',
      'delay_per_missing_endorsement',
      'minimal_block_delay',
      'liquidity_baking_subsidy',
      'cache_layout',
      'baking_reward_fixed_portion',
      'baking_reward_bonus_per_slot',
      'endorsing_reward_per_slot',
      'double_baking_punishment',
      'delay_increment_per_round',
      'tx_rollup_commitment_bond',
      'vdf_difficulty',
      'sc_rollup_stake_amount',
      'minimal_stake',
    ]);

    return {
      ...response,
      ...(castedResponse as ConstantsResponse),
    };
  }

  /**
   * @param options contains generic configuration for rpc calls to specified block (default to head) and version.
   * All the information about a block
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id
   * @example getBlock() will default to `/main/chains/block/head?version=1`
   * @example getBlock({ block: 'head~2' }) will return an offset of 2 from head blocks
   * @example getBlock({ block: 'BL8fTiWcSxWCjiMVnDkbh6EuhqVPZzgWheJ2dqwrxYRm9AephXh~2' }) will return an offset of 2 blocks from given block hash..
   */
  async getBlock({ block, version }: RPCOptions = defaultRPCOptions): Promise<BlockResponse> {
    const requestOptions: HttpRequestOptions = {
      url: this.createURL(this.blockPath(block)),
      method: 'GET',
    };
    if (version !== undefined) {
      requestOptions.query = { version };
    }
    return await this.httpBackend.createRequest<BlockResponse>(requestOptions);
  }

  /**
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * The whole block header
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-header
   */
  async getBlockHeader({ block }: RPCOptions = defaultRPCOptions): Promise<BlockHeaderResponse> {
    const response = await this.httpBackend.createRequest<BlockHeaderResponse>({
      url: this.createURL(`${this.blockPath(block)}/header`),
      method: 'GET',
    });

    return response;
  }

  /**
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * The shell header of the block (omits protocol-specific payload, proof-of-work nonce, and signature).
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-header-shell
   */
  async getBlockHeaderShell({
    block,
  }: RPCOptions = defaultRPCOptions): Promise<BlockHeaderShellResponse> {
    return this.httpBackend.createRequest<BlockHeaderShellResponse>({
      url: this.createURL(`${this.blockPath(block)}/header/shell`),
      method: 'GET',
    });
  }

  /**
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * List of operation hashes included in the block, grouped by validation pass.
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-operation-hashes
   */
  async getOperationHashes({ block }: RPCOptions = defaultRPCOptions): Promise<string[][]> {
    return this.httpBackend.createRequest<string[][]>({
      url: this.createURL(`${this.blockPath(block)}/operation_hashes`),
      method: 'GET',
    });
  }

  /**
   * @param options contains generic configuration for rpc calls to specified block (default to head) and version
   * All the metadata associated to the block
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-metadata
   */
  async getBlockMetadata({
    block,
    version,
  }: RPCOptions = defaultRPCOptions): Promise<BlockMetadata> {
    const requestOptions: HttpRequestOptions = {
      url: this.createURL(`${this.blockPath(block)}/metadata`),
      method: 'GET',
    };
    if (version !== undefined) {
      requestOptions.query = { version };
    }
    return await this.httpBackend.createRequest<BlockMetadata>(requestOptions);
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
    const response = await this.httpBackend.createRequest<BakingRightsResponse>({
      url: this.createURL(`${this.blockPath(block)}/helpers/baking_rights`),
      method: 'GET',
      query: args,
    });

    return response;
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
    const response = await this.httpBackend.createRequest<AttestationRightsResponse>({
      url: this.createURL(`${this.blockPath(block)}/helpers/attestation_rights`),
      method: 'GET',
      query: args,
    });

    return response;
  }

  /**
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Ballots casted so far during a voting period
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-votes-ballot-list
   */
  async getBallotList({ block }: RPCOptions = defaultRPCOptions): Promise<BallotListResponse> {
    const response = await this.httpBackend.createRequest<BallotListResponse>({
      url: this.createURL(`${this.blockPath(block)}/votes/ballot_list`),
      method: 'GET',
    });

    return response;
  }

  /**
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Sum of ballots casted so far during a voting period
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-votes-ballots
   */
  async getBallots({ block }: RPCOptions = defaultRPCOptions): Promise<BallotsResponse> {
    const response = await this.httpBackend.createRequest<BallotsResponse>({
      url: this.createURL(`${this.blockPath(block)}/votes/ballots`),
      method: 'GET',
    });

    const casted: any = castToBigNumber(response, ['yay', 'nay', 'pass']);
    return casted;
  }

  /**
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Current proposal under evaluation.
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-votes-current-proposal
   */
  async getCurrentProposal({
    block,
  }: RPCOptions = defaultRPCOptions): Promise<CurrentProposalResponse> {
    const response = await this.httpBackend.createRequest<CurrentProposalResponse>({
      url: this.createURL(`${this.blockPath(block)}/votes/current_proposal`),
      method: 'GET',
    });

    return response;
  }

  /**
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Current expected quorum.
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-votes-current-quorum
   */
  async getCurrentQuorum({
    block,
  }: RPCOptions = defaultRPCOptions): Promise<CurrentQuorumResponse> {
    const response = await this.httpBackend.createRequest<CurrentQuorumResponse>({
      url: this.createURL(`${this.blockPath(block)}/votes/current_quorum`),
      method: 'GET',
    });

    return response;
  }

  /**
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * List of delegates with their voting power
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-votes-listings
   */
  async getVotesListings({
    block,
  }: RPCOptions = defaultRPCOptions): Promise<VotesListingsResponse> {
    const response = await this.httpBackend.createRequest<VotesListingsResponse>({
      url: this.createURL(`${this.blockPath(block)}/votes/listings`),
      method: 'GET',
    });

    response.map((item) => {
      if (item.voting_power) {
        item.voting_power = new BigNumber(item.voting_power);
      }
      return item;
    });

    return response;
  }

  /**
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * List of proposals with number of supporters
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-votes-proposals
   */
  async getProposals({ block }: RPCOptions = defaultRPCOptions): Promise<ProposalsResponse> {
    const response = await this.httpBackend.createRequest<ProposalsResponse>({
      url: this.createURL(`${this.blockPath(block)}/votes/proposals`),
      method: 'GET',
    });

    response.map((item) => {
      return (item[1] = new BigNumber(item[1]));
    });

    return response;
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
    return this.httpBackend.createRequest<string>(
      {
        url: this.createURL(`${this.blockPath(block)}/helpers/forge/operations`),
        method: 'POST',
      },
      data
    );
  }

  /**
   * @param signedOpBytes signed bytes to inject
   * Inject an operation in node and broadcast it and return the ID of the operation
   * @see https://tezos.gitlab.io/shell/rpc.html#post-injection-operation
   */
  async injectOperation(signedOpBytes: string): Promise<OperationHash> {
    return this.httpBackend.createRequest<any>(
      {
        url: this.createURL(`/injection/operation`),
        method: 'POST',
      },
      signedOpBytes
    );
  }

  /**
   * @param ops Operations to apply
   * @param options contains generic configuration for rpc calls to specified block and version
   * Simulate the application of the operations with the context of the given block and return the result of each operation application
   * @see https://tezos.gitlab.io/active/rpc.html#post-block-id-helpers-preapply-operations
   */
  async preapplyOperations(
    ops: PreapplyParams,
    { block, version }: RPCOptions = defaultRPCOptions
  ): Promise<PreapplyResponse[]> {
    const requestOptions: HttpRequestOptions = {
      url: this.createURL(`${this.blockPath(block)}/helpers/preapply/operations`),
      method: 'POST',
    };
    if (version !== undefined) {
      requestOptions.query = { version };
    }
    return await this.httpBackend.createRequest<PreapplyResponse[]>(requestOptions, ops);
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
    const contractResponse = await this.httpBackend.createRequest<{
      entrypoints: { [key: string]: MichelsonV1ExpressionExtended };
    }>({
      url: this.createURL(`${this.blockPath(block)}/context/contracts/${contract}/entrypoints`),
      method: 'GET',
    });

    return contractResponse;
  }

  /**
   * @param op Operation to simulate
   * @param options contains generic configuration for rpc calls to specified block and version
   * Simulate running an operation at some future moment (based on the number of blocks given in the `latency` argument), and return the operation application result.
   * @see https://gitlab.com/tezos/tezos/-/blob/master/docs/api/alpha-openapi.json
   */
  async simulateOperation(
    op: RPCSimulateOperationParam,
    { block, version }: RPCOptions = defaultRPCOptions
  ): Promise<PreapplyResponse> {
    const requestOptions: HttpRequestOptions = {
      url: this.createURL(`${this.blockPath(block)}/helpers/scripts/simulate_operation`),
      method: 'POST',
    };
    if (version !== undefined) {
      requestOptions.query = { version };
    }
    return await this.httpBackend.createRequest<any>(requestOptions, op);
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
    const response = await this.httpBackend.createRequest<any>(
      {
        url: this.createURL(`${this.blockPath(block)}/helpers/scripts/run_code`),
        method: 'POST',
      },
      code
    );

    return response;
  }

  /**
   * @param code Code to run, with the same parameters as `runCode`
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Run a Michelson script in the current context and return its trace: the starting stack, then
   * the stack after each instruction. A failing script rejects with an `HttpResponseError`.
   * @see https://octez.tezos.com/docs/active/rpc.html#post-block-id-helpers-scripts-trace-code
   * @example
   * const result = await rpc.traceCode({ script, storage, input, amount: '0', chain_id });
   * // result.trace[0].stack is [Pair input storage]; later entries follow each instruction
   */
  async traceCode(
    code: RPCRunCodeParam,
    { block }: RPCOptions = defaultRPCOptions
  ): Promise<TraceCodeResult> {
    return this.httpBackend.createRequest<TraceCodeResult>(
      {
        url: this.createURL(`${this.blockPath(block)}/helpers/scripts/trace_code`),
        method: 'POST',
      },
      code
    );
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
    return this.httpBackend.createRequest<any>(
      {
        url: this.createURL(`${this.blockPath(block)}/helpers/scripts/run_script_view`),
        method: 'POST',
      },
      {
        unparsing_mode,
        ...rest,
      }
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
    return this.httpBackend.createRequest<any>(
      {
        url: this.createURL(`${this.blockPath(block)}/helpers/scripts/run_view`),
        method: 'POST',
      },
      {
        unparsing_mode,
        ...rest,
      }
    );
  }

  async getChainId() {
    return this.httpBackend.createRequest<string>({
      url: this.createURL(`${this.chainPath()}/chain_id`),
      method: 'GET',
    });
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
  async packData(data: PackDataParams, { block }: RPCOptions = defaultRPCOptions) {
    const { gas, ...rest } = await this.httpBackend.createRequest<PackDataResponse>(
      {
        url: this.createURL(`${this.blockPath(block)}/helpers/scripts/pack_data`),
        method: 'POST',
      },
      data
    );

    let formattedGas = gas;
    if (typeof gas === 'string') {
      try {
        formattedGas = new BigNumber(gas);
      } catch {
        formattedGas = gas;
      }
    }

    return { gas: formattedGas, ...rest };
  }

  /**
   *
   * Return rpc root url
   */

  getRpcUrl() {
    return this.url;
  }

  /**
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Returns the voting period (index, kind, starting position) and related information (position, remaining) of the interrogated block
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-votes-current-period
   */
  async getCurrentPeriod({
    block,
  }: RPCOptions = defaultRPCOptions): Promise<VotingPeriodBlockResult> {
    const response = await this.httpBackend.createRequest<VotingPeriodBlockResult>({
      url: this.createURL(`${this.blockPath(block)}/votes/current_period`),
      method: 'GET',
    });

    return response;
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
    const response = await this.httpBackend.createRequest<VotingPeriodBlockResult>({
      url: this.createURL(`${this.blockPath(block)}/votes/successor_period`),
      method: 'GET',
    });

    return response;
  }

  get supportsSaplingDiffOffsets(): boolean {
    return (
      this.getSaplingDiffById === RpcClient.prototype.getSaplingDiffById &&
      this.getSaplingDiffByContract === RpcClient.prototype.getSaplingDiffByContract
    );
  }

  /**
   * @param id Sapling state ID
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * @param offsets optional number of commitments and nullifiers to skip (default 0, the whole state)
   * Returns the root and a diff of a state starting from the given offsets
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-context-sapling-sapling-state-id-get-diff
   * @example getSaplingDiffById('5', { block: 'head' }, { offsetCommitment: 24, offsetNullifier: 11 })
   */
  async getSaplingDiffById(
    id: string,
    { block }: { block: string } = defaultRPCOptions,
    offsets: SaplingDiffOffsets = {}
  ): Promise<SaplingDiffResponse> {
    const stateId = String(id);
    if (!NON_NEGATIVE_INTEGER.test(stateId)) {
      throw new ParameterValidationError(
        `Invalid sapling state ID "${stateId}"`,
        'expected a non-negative integer'
      );
    }
    return this.httpBackend.createRequest<SaplingDiffResponse>({
      url: this.createURL(`${this.blockPath(block)}/context/sapling/${stateId}/get_diff`),
      method: 'GET',
      query: normalizeSaplingDiffOffsets(offsets),
    });
  }

  /**
   * @param contract address of the contract we want to get the sapling diff
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * @param offsets optional number of commitments and nullifiers to skip (default 0, the whole state)
   * Returns the root and a diff of a state starting from the given offsets
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-context-contracts-contract-id-single-sapling-get-diff
   * @example getSaplingDiffByContract('KT1...', { block: 'head' }, { offsetCommitment: 24, offsetNullifier: 11 })
   */
  async getSaplingDiffByContract(
    contract: string,
    { block }: { block: string } = defaultRPCOptions,
    offsets: SaplingDiffOffsets = {}
  ): Promise<SaplingDiffResponse> {
    this.validateAddress(contract);
    return this.httpBackend.createRequest<SaplingDiffResponse>({
      url: this.createURL(
        `${this.blockPath(block)}/context/contracts/${contract}/single_sapling_get_diff`
      ),
      method: 'GET',
      query: normalizeSaplingDiffOffsets(offsets),
    });
  }

  /**
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * get current and next protocol
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-protocols
   */
  async getProtocols({ block }: { block: string } = defaultRPCOptions): Promise<ProtocolsResponse> {
    return this.httpBackend.createRequest<ProtocolsResponse>({
      url: this.createURL(`${this.blockPath(block)}/protocols`),
      method: 'GET',
    });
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
    return this.httpBackend.createRequest<ProtocolActivationsResponse>({
      url: this.createURL(`${this.chainPath()}/protocols/${protocol}`),
      method: 'GET',
    });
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
    this.validateAddress(contract);
    return this.httpBackend.createRequest<string>({
      url: this.createURL(
        `${this.blockPath(block)}/context/contracts/${contract}/storage/used_space`
      ),
      method: 'GET',
    });
  }

  /**
   * @param contract address of the contract we want to retrieve storage information of
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Access the paid storage space of the contract
   * @see https://gitlab.com/tezos/tezos/-/blob/master/docs/api/alpha-openapi.json
   */
  async getStoragePaidSpace(
    contract: string,
    { block }: { block: string } = defaultRPCOptions
  ): Promise<string> {
    this.validateAddress(contract);
    return this.httpBackend.createRequest<string>({
      url: this.createURL(
        `${this.blockPath(block)}/context/contracts/${contract}/storage/paid_space`
      ),
      method: 'GET',
    });
  }

  /**
   * @param contract implicit or originated address we want to retrieve ticket balance of
   * @param ticket object to specify a ticket by ticketer, content type and content
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Access the contract's balance of ticket with specified ticketer, content type, and content.
   * @example ticket { ticketer: 'address', content_type: { prim: "string" }, content: { string: 'ticket1' } }
   * @see https://tezos.gitlab.io/protocols/016_mumbai.html#rpc-changes
   */
  async getTicketBalance(
    contract: string,
    ticket: TicketTokenParams,
    { block }: { block: string } = defaultRPCOptions
  ): Promise<string> {
    this.validateAddress(contract);
    return this.httpBackend.createRequest<string>(
      {
        url: this.createURL(
          `${this.blockPath(block)}/context/contracts/${contract}/ticket_balance`
        ),
        method: 'POST',
      },
      ticket
    );
  }

  /**
   * @param contract originated address we want to retrieve ticket balances of
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * Access the complete list of tickets owned by the given contract by scanning the contract's storage.
   * @see https://tezos.gitlab.io/protocols/016_mumbai.html#rpc-changes
   */
  async getAllTicketBalances(
    contract: string,
    { block }: { block: string } = defaultRPCOptions
  ): Promise<AllTicketBalances> {
    this.validateAddress(contract);
    return this.httpBackend.createRequest<AllTicketBalances>({
      url: this.createURL(
        `${this.blockPath(block)}/context/contracts/${contract}/all_ticket_balances`
      ),
      method: 'GET',
    });
  }

  /**
   * Returns the cycle at which the launch of the Adaptive Issuance feature is set to happen. A result of null means that the feature is not yet set to launch.
   * @param options contains generic configuration for rpc calls to specified block (default to head)
   * @see https://tezos.gitlab.io/active/rpc.html#get-block-id-context-adaptive-issuance-launch-cycle
   */
  async getAdaptiveIssuanceLaunchCycle({
    block,
  }: { block: string } = defaultRPCOptions): Promise<AILaunchCycleResponse> {
    return this.httpBackend.createRequest<AILaunchCycleResponse>({
      url: this.createURL(`${this.blockPath(block)}/context/adaptive_issuance_launch_cycle`),
      method: 'GET',
    });
  }

  /**
   * List the prevalidated operations in mempool (accessibility of mempool depends on each rpc endpoint)
   * @param args has 5 optional properties
   * @default args { version: '2', validated: true, refused: true, outdated, true, branchRefused: true, branchDelayed: true, validationPass: undefined, source: undefined, operationHash: undefined }
   * @see https://gitlab.com/tezos/tezos/-/blob/master/docs/api/tallinn-mempool-openapi-rc.json
   */
  async getPendingOperations(
    args: PendingOperationsQueryArguments = {}
  ): Promise<PendingOperationsV2> {
    return this.httpBackend.createRequest<PendingOperationsV2>({
      url: this.createURL(`${this.chainPath()}/mempool/pending_operations`),
      method: 'GET',
      query: args,
    });
  }

  /**
   * Returns the current mempool fee filter configuration.
   *
   * On Tezos L1 these values commonly resemble the historical fee defaults used by clients.
   * On Tezos X / Tezlink, the same fields are used for estimation but may differ materially,
   * especially the byte fee and the gas-price component.
   *
   * @param args optional query arguments for the mempool/filter endpoint
   */
  async getMempoolFilter(args: MempoolFilterQueryArguments = {}): Promise<MempoolFilterResponse> {
    return this.httpBackend.createRequest<MempoolFilterResponse>({
      url: this.createURL(`${this.chainPath()}/mempool/filter`),
      method: 'GET',
      query: args,
    });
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
    return await this.httpBackend.createRequest<ActiveStakingParametersResponse>({
      url: this.createURL(
        `${this.blockPath(block)}/context/delegates/${delegate}/active_staking_parameters`
      ),
      method: 'GET',
    });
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
    return await this.httpBackend.createRequest<PendingStakingParametersResponse>({
      url: this.createURL(
        `${this.blockPath(block)}/context/delegates/${delegate}/pending_staking_parameters`
      ),
      method: 'GET',
    });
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
    this.validateDestination(destination);
    return await this.httpBackend.createRequest<DestinationIndexResponse>({
      url: this.createURL(`${this.blockPath(block)}/context/destination/${destination}/index`),
      method: 'GET',
    });
  }
  /** Aggregate BLS public keys after checking their proofs of possession.
   * @param keys Base58Check-encoded public keys and proofs.
   * @returns The aggregate key and hash, or null if aggregation or proof verification fails.
   * @see https://octez.tezos.com/docs/_static/rpc-openapi.html
   */
  async aggregatePublicKeys(
    keys: BlsPublicKeyWithProof[]
  ): Promise<BlsAggregatePublicKeysResponse> {
    return this.httpBackend.createRequest<BlsAggregatePublicKeysResponse>(
      { url: this.createURL('/bls/aggregate_public_keys'), method: 'POST' },
      keys
    );
  }

  /** Check a Base58Check-encoded BLS proof of possession. Returns false for an invalid proof.
   * @see https://octez.tezos.com/docs/_static/rpc-openapi.html
   */
  async checkProof(key: BlsPublicKeyWithProof): Promise<boolean> {
    return this.httpBackend.createRequest<boolean>(
      { url: this.createURL('/bls/check_proof'), method: 'POST' },
      key
    );
  }

  /** Aggregate BLS signatures. Returns null if aggregation or signature verification fails.
   * @see https://octez.tezos.com/docs/_static/rpc-openapi.html
   */
  async aggregateSignatures(params: BlsAggregateSignaturesParams): Promise<BlsSignatureResponse> {
    return this.httpBackend.createRequest<BlsSignatureResponse>(
      { url: this.createURL('/bls/aggregate_signatures'), method: 'POST' },
      params
    );
  }

  /** Reconstruct a BLS threshold signature. Returns null if reconstruction or verification fails.
   * @see https://octez.tezos.com/docs/_static/rpc-openapi.html
   */
  async thresholdSignatures(params: BlsThresholdSignaturesParams): Promise<BlsSignatureResponse> {
    return this.httpBackend.createRequest<BlsSignatureResponse>(
      { url: this.createURL('/bls/threshold_signatures'), method: 'POST' },
      params
    );
  }
  /** Aggregate participant proofs over one aggregate public key. Invalid combinations return null.
   * @see https://octez.tezos.com/docs/alpha/native_multisig.html
   */
  async aggregateProofs(params: BlsAggregateProofsParams): Promise<BlsSignatureResponse> {
    return this.httpBackend.createRequest<BlsSignatureResponse>(
      { url: this.createURL('/bls/aggregate_proofs'), method: 'POST' },
      params
    );
  }
}

import type BigNumberJs from 'bignumber.js';
type BigNumber = InstanceType<typeof BigNumberJs>;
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
  VotingInfoResponse,
  VotingPeriodBlockResult,
  TicketTokenParams,
  AllTicketBalances,
  PendingOperationsV2,
  PendingOperationsQueryArguments,
  MempoolFilterQueryArguments,
  MempoolFilterResponse,
  RPCSimulateOperationParam,
  AILaunchCycleResponse,
  AllDelegatesQueryArguments,
  ProtocolActivationsResponse,
  ActiveStakingParametersResponse,
  PendingStakingParametersResponse,
  DestinationIndexResponse,
} from './types';

export interface RPCOptions {
  block: string;
  version?: 1 | '1';
}

export const defaultChain = 'main';
export const defaultRPCOptions: RPCOptions = { block: 'head' };

export interface RpcClientInterface {
  thresholdSignatures(params: BlsThresholdSignaturesParams): Promise<BlsSignatureResponse>;
  aggregateProofs?(params: BlsAggregateProofsParams): Promise<BlsSignatureResponse>;
  aggregateSignatures(params: BlsAggregateSignaturesParams): Promise<BlsSignatureResponse>;
  checkProof(key: BlsPublicKeyWithProof): Promise<boolean>;
  aggregatePublicKeys(keys: BlsPublicKeyWithProof[]): Promise<BlsAggregatePublicKeysResponse>;
  getBlockHash(options?: RPCOptions): Promise<string>;
  getLiveBlocks(options?: RPCOptions): Promise<string[]>;
  getBalance(address: string, options?: RPCOptions): Promise<BalanceResponse>;
  getSpendable(address: string, options?: RPCOptions): Promise<BalanceResponse>;
  getBalanceAndFrozenBonds(address: string, options?: RPCOptions): Promise<BalanceResponse>;
  getSpendableAndFrozenBonds(address: string, options?: RPCOptions): Promise<BalanceResponse>;
  getFullBalance(address: string, options?: RPCOptions): Promise<BalanceResponse>;
  getStakedBalance(address: string, options?: RPCOptions): Promise<BalanceResponse>;
  getUnstakedFinalizableBalance(address: string, options?: RPCOptions): Promise<BalanceResponse>;
  getUnstakedFrozenBalance(address: string, options?: RPCOptions): Promise<BalanceResponse>;
  getUnstakeRequests(address: string, options?: RPCOptions): Promise<UnstakeRequestsResponse>;
  getStorage(address: string, options?: RPCOptions): Promise<StorageResponse>;
  getScript(address: string, options?: RPCOptions): Promise<ScriptResponse>;
  getNormalizedScript(
    address: string,
    unparsingMode?: UnparsingMode,
    options?: RPCOptions
  ): Promise<ScriptResponse>;
  getContract(address: string, options?: RPCOptions): Promise<ContractResponse>;
  getCounter?(address: string, options?: RPCOptions): Promise<string>;
  getManagerKey(address: string, options?: RPCOptions): Promise<ManagerKeyResponse>;
  getDelegate(address: string, options?: RPCOptions): Promise<DelegateResponse>;
  getBigMapExpr(id: string, expr: string, options?: RPCOptions): Promise<BigMapResponse>;
  getBigMapValuesPage?(
    id: string,
    page?: BigMapPagination,
    options?: RPCOptions
  ): Promise<MichelsonV1Expression[]>;
  getAllDelegates(args: AllDelegatesQueryArguments, options?: RPCOptions): Promise<string[]>;
  getDelegates(address: string, options?: RPCOptions): Promise<DelegatesResponse>;
  getVotingInfo(address: string, options?: RPCOptions): Promise<VotingInfoResponse>;
  getConstants(options?: RPCOptions): Promise<ConstantsResponse>;
  getBlock(options?: RPCOptions): Promise<BlockResponse>;
  getBlockHeader(options?: RPCOptions): Promise<BlockHeaderResponse>;
  getBlockHeaderShell?(options?: RPCOptions): Promise<BlockHeaderShellResponse>;
  getOperationHashes?(options?: RPCOptions): Promise<string[][]>;
  getBlockMetadata(options?: RPCOptions): Promise<BlockMetadata>;
  getBakingRights(
    args: BakingRightsQueryArguments,
    options?: RPCOptions
  ): Promise<BakingRightsResponse>;
  getAttestationRights(
    args: AttestationRightsQueryArguments,
    options?: RPCOptions
  ): Promise<AttestationRightsResponse>;
  getBallotList(options?: RPCOptions): Promise<BallotListResponse>;
  getBallots(options?: RPCOptions): Promise<BallotsResponse>;
  getCurrentProposal(options?: RPCOptions): Promise<CurrentProposalResponse>;
  getCurrentQuorum(options?: RPCOptions): Promise<CurrentQuorumResponse>;
  getVotesListings(options?: RPCOptions): Promise<VotesListingsResponse>;
  getProposals(options?: RPCOptions): Promise<ProposalsResponse>;
  forgeOperations(data: ForgeOperationsParams, options?: RPCOptions): Promise<string>;
  injectOperation(signedOpBytes: string): Promise<OperationHash>;
  preapplyOperations(ops: PreapplyParams, options?: RPCOptions): Promise<PreapplyResponse[]>;
  getEntrypoints(contract: string, options?: RPCOptions): Promise<EntrypointsResponse>;
  simulateOperation(op: RPCSimulateOperationParam, options?: RPCOptions): Promise<PreapplyResponse>;
  runCode(code: RPCRunCodeParam, options?: RPCOptions): Promise<RunCodeResult>;
  traceCode?(code: RPCRunCodeParam, options?: RPCOptions): Promise<TraceCodeResult>;
  runScriptView(
    viewScriptParams: RPCRunScriptViewParam,
    options?: RPCOptions
  ): Promise<RunScriptViewResult>;
  runView(viewParams: RPCRunViewParam, options?: RPCOptions): Promise<RunViewResult>;
  getChainId(): Promise<string>;
  packData(
    data: PackDataParams,
    options?: RPCOptions
  ): Promise<{ packed: string; gas: BigNumber | 'unaccounted' | undefined }>;
  getRpcUrl(): string;
  getCurrentPeriod(options?: RPCOptions): Promise<VotingPeriodBlockResult>;
  getSuccessorPeriod(options?: RPCOptions): Promise<VotingPeriodBlockResult>;
  /** Set to true only if both Sapling diff methods forward offsets to the node. */
  readonly supportsSaplingDiffOffsets?: boolean;
  getSaplingDiffById(
    id: string,
    options?: RPCOptions,
    offsets?: SaplingDiffOffsets
  ): Promise<SaplingDiffResponse>;
  getSaplingDiffByContract(
    contract: string,
    options?: RPCOptions,
    offsets?: SaplingDiffOffsets
  ): Promise<SaplingDiffResponse>;
  getProtocols(options?: RPCOptions): Promise<ProtocolsResponse>;
  getProtocolActivations(protocol?: string): Promise<ProtocolActivationsResponse>;
  getStorageUsedSpace(contract: string, options?: RPCOptions): Promise<string>;
  getStoragePaidSpace(contract: string, options?: RPCOptions): Promise<string>;
  getTicketBalance(
    contract: string,
    ticket: TicketTokenParams,
    options?: RPCOptions
  ): Promise<string>;
  getAllTicketBalances(contract: string, options?: RPCOptions): Promise<AllTicketBalances>;
  getAdaptiveIssuanceLaunchCycle(options?: RPCOptions): Promise<AILaunchCycleResponse>;
  getPendingOperations(args: PendingOperationsQueryArguments): Promise<PendingOperationsV2>;
  getMempoolFilter(args?: MempoolFilterQueryArguments): Promise<MempoolFilterResponse>;
  getActiveStakingParameters(
    delegate: string,
    options?: RPCOptions
  ): Promise<ActiveStakingParametersResponse>;
  getPendingStakingParameters(
    delegate: string,
    options?: RPCOptions
  ): Promise<PendingStakingParametersResponse>;
  getDestinationIndex(destination: string, options?: RPCOptions): Promise<DestinationIndexResponse>;
}

export enum RPCMethodName {
  GET_BAKING_RIGHTS = 'getBakingRights',
  GET_BALLOTS = 'getBallots',
  GET_BALLOT_LIST = 'getBallotList',
  GET_BIG_MAP_VALUES_PAGE = 'getBigMapValuesPage',
  GET_BIG_MAP_EXPR = 'getBigMapExpr',
  GET_BLOCK_HASH = 'getBlockHash',
  GET_BLOCK = 'getBlock',
  GET_BLOCK_HEADER = 'getBlockHeader',
  GET_BLOCK_HEADER_SHELL = 'getBlockHeaderShell',
  GET_OPERATION_HASHES = 'getOperationHashes',
  GET_BLOCK_METADATA = 'getBlockMetadata',
  GET_BALANCE = 'getBalance',
  GET_SPENDABLE = 'getSpendable',
  GET_BALANCE_AND_FROZEN_BONDS = 'getBalanceAndFrozenBonds',
  GET_SPENDABLE_AND_FROZEN_BONDS = 'getSpendableAndFrozenBonds',
  GET_FULL_BALANCE = 'getFullBalance',
  GET_STAKED_BALANCE = 'getStakedBalance',
  GET_UNSTAKED_FINALIZABLE_BALANCE = 'getUnstakedFinalizableBalance',
  GET_UNSTAKED_FROZEN_BALANCE = 'getUnstakedFrozenBalance',
  GET_UNSTAKE_REQUESTS = 'getUnstakeRequests',
  GET_CHAIN_ID = 'getChainId',
  GET_CONSTANTS = 'getConstants',
  GET_CONTRACT = 'getContract',
  GET_COUNTER = 'getCounter',
  GET_CURRENT_PERIOD = 'getCurrentPeriod',
  GET_CURRENT_PROPOSAL = 'getCurrentProposal',
  GET_CURRENT_QUORUM = 'getCurrentQuorum',
  GET_DELEGATE = 'getDelegate',
  GET_ALL_DELEGATES = 'getAllDelegates',
  GET_DELEGATES = 'getDelegates',
  GET_VOTING_INFO = 'getVotingInfo',
  GET_ACTIVE_STAKING_PARAMETERS = 'getActiveStakingParameters',
  GET_PENDING_STAKING_PARAMETERS = 'getPendingStakingParameters',
  GET_ATTESTATION_RIGHTS = 'getAttestationRights',
  GET_ENTRYPOINTS = 'getEntrypoints',
  GET_LIVE_BLOCKS = 'getLiveBlocks',
  GET_MANAGER_KEY = 'getManagerKey',
  GET_NORMALIZED_SCRIPT = 'getNormalizedScript',
  GET_PROPOSALS = 'getProposals',
  GET_PROTOCOLS = 'getProtocols',
  GET_SAPLING_DIFF_BY_CONTRACT = 'getSaplingDiffByContract',
  GET_PROTOCOL_ACTIVATIONS = 'getProtocolActivations',
  GET_SAPLING_DIFF_BY_ID = 'getSaplingDiffById',
  GET_SCRIPT = 'getScript',
  GET_STORAGE = 'getStorage',
  GET_SUCCESSOR_PERIOD = 'getSuccessorPeriod',
  GET_VOTES_LISTINGS = 'getVotesListings',
  PACK_DATA = 'packData',
  GET_STORAGE_USED_SPACE = 'getStorageUsedSpace',
  GET_STORAGE_PAID_SPACE = 'getStoragePaidSpace',
  GET_TICKET_BALANCE = 'getTicketBalance',
  GET_ALL_TICKET_BALANCES = 'getAllTicketBalances',
  GET_ADAPTIVE_ISSUANCE_LAUNCH_CYCLE = 'getAdaptiveIssuanceLaunchCycle',
  GET_PENDING_OPERATIONS = 'getPendingOperations',
  GET_MEMPOOL_FILTER = 'getMempoolFilter',
  GET_DESTINATION_INDEX = 'getDestinationIndex',
}

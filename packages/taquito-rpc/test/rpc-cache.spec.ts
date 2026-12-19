import { vi } from 'vitest';
import { RpcClientCache } from '../src/rpc-client-modules/rpc-cache';
import {
  rpcUrl,
  blockHash,
  liveBlocks,
  balance,
  unstakeRequestsResponse,
  storage,
  script,
  contract,
  managerKey,
  delegate,
  bigmapValue,
  delegates,
  votingInfo,
  blockHeader,
  blockMetadata,
  bakingRights,
  attestationRights,
  ballotList,
  ballots,
  currentProposal,
  currentQuorum,
  votesListing,
  proposals,
  entryPoints,
  chainId,
  packData,
  currentPeriod,
  successorPeriod,
  blockResponse,
  protocols,
  constants,
  ticketBalancesResponse,
  pendingOperationsResponse,
  aiLaunchCycle,
  protocolActivations,
  activeStakingParametersResponse,
  pendingStakingParametersResponse,
  destinationIndexResponse,
} from './data/rpc-responses';

/**
 * RpcClientCache test
 */
describe('RpcClientCache test', () => {
  let rpcCache: RpcClientCache;
  let mockRpcClient: any;

  const address = 'tz1QZ6KY7d3BuZDT1d19dUxoQrtFPN2QJ3hn';
  const contractAddress = 'KT1Fe71jyjrxFg9ZrYqtvaX7uQjcLo7svE4D';
  const ticketToken = {
    ticketer: contractAddress,
    content_type: { prim: 'string' },
    content: { string: 'ticket1' },
  };

  beforeEach(() => {
    mockRpcClient = {
      getRpcUrl: vi.fn(),
      getBlock: vi.fn(),
      getBlockHash: vi.fn(),
      getLiveBlocks: vi.fn(),
      getBalance: vi.fn(),
      getSpendable: vi.fn(),
      getBalanceAndFrozenBonds: vi.fn(),
      getSpendableAndFrozenBonds: vi.fn(),
      getFullBalance: vi.fn(),
      getStakedBalance: vi.fn(),
      getUnstakedFinalizableBalance: vi.fn(),
      getUnstakedFrozenBalance: vi.fn(),
      getUnstakeRequests: vi.fn(),
      getStorage: vi.fn(),
      getStorageUsedSpace: vi.fn(),
      getStoragePaidSpace: vi.fn(),
      getScript: vi.fn(),
      getNormalizedScript: vi.fn(),
      getContract: vi.fn(),
      getManagerKey: vi.fn(),
      getDelegate: vi.fn(),
      getBigMapExpr: vi.fn(),
      getAllDelegates: vi.fn(),
      getDelegates: vi.fn(),
      getVotingInfo: vi.fn(),
      getConstants: vi.fn(),
      getBlockHeader: vi.fn(),
      getBlockMetadata: vi.fn(),
      getBakingRights: vi.fn(),
      getAttestationRights: vi.fn(),
      getBallotList: vi.fn(),
      getBallots: vi.fn(),
      getCurrentProposal: vi.fn(),
      getCurrentQuorum: vi.fn(),
      getVotesListings: vi.fn(),
      getProposals: vi.fn(),
      getEntrypoints: vi.fn(),
      runCode: vi.fn(),
      getChainId: vi.fn(),
      packData: vi.fn(),
      getCurrentPeriod: vi.fn(),
      getSuccessorPeriod: vi.fn(),
      getProtocols: vi.fn(),
      getProtocolActivations: vi.fn(),
      getTicketBalance: vi.fn(),
      getAllTicketBalances: vi.fn(),
      getAdaptiveIssuanceLaunchCycle: vi.fn(),
      getPendingOperations: vi.fn(),
      getActiveStakingParameters: vi.fn(),
      getPendingStakingParameters: vi.fn(),
      getDestinationIndex: vi.fn(),
    };

    mockRpcClient.getRpcUrl.mockReturnValue(rpcUrl);
    mockRpcClient.getBlock.mockReturnValue(blockResponse);
    mockRpcClient.getBlockHash.mockReturnValue(blockHash);
    mockRpcClient.getLiveBlocks.mockReturnValue(liveBlocks);
    mockRpcClient.getBalance.mockReturnValue(balance);
    mockRpcClient.getSpendable.mockReturnValue(balance);
    mockRpcClient.getBalanceAndFrozenBonds.mockReturnValue(balance);
    mockRpcClient.getSpendableAndFrozenBonds.mockReturnValue(balance);
    mockRpcClient.getFullBalance.mockReturnValue(balance);
    mockRpcClient.getStakedBalance.mockReturnValue(balance);
    mockRpcClient.getUnstakedFinalizableBalance.mockReturnValue(balance);
    mockRpcClient.getUnstakedFrozenBalance.mockReturnValue(balance);
    mockRpcClient.getUnstakeRequests.mockReturnValue(unstakeRequestsResponse);
    mockRpcClient.getStorage.mockReturnValue(storage);
    mockRpcClient.getStorageUsedSpace.mockReturnValue('100');
    mockRpcClient.getStoragePaidSpace.mockReturnValue('120');
    mockRpcClient.getScript.mockReturnValue(script);
    mockRpcClient.getNormalizedScript.mockReturnValue(script);
    mockRpcClient.getContract.mockReturnValue(contract);
    mockRpcClient.getManagerKey.mockReturnValue(managerKey);
    mockRpcClient.getDelegate.mockReturnValue(delegate);
    mockRpcClient.getBigMapExpr.mockReturnValue(bigmapValue);
    mockRpcClient.getAllDelegates.mockReturnValue([delegate]);
    mockRpcClient.getDelegates.mockReturnValue(delegates);
    mockRpcClient.getVotingInfo.mockReturnValue(votingInfo);
    mockRpcClient.getConstants.mockReturnValue(constants);
    mockRpcClient.getBlockHeader.mockReturnValue(blockHeader);
    mockRpcClient.getBlockMetadata.mockReturnValue(blockMetadata);
    mockRpcClient.getBakingRights.mockReturnValue(bakingRights);
    mockRpcClient.getAttestationRights.mockReturnValue(attestationRights);
    mockRpcClient.getBallotList.mockReturnValue(ballotList);
    mockRpcClient.getBallots.mockReturnValue(ballots);
    mockRpcClient.getCurrentProposal.mockReturnValue(currentProposal);
    mockRpcClient.getCurrentQuorum.mockReturnValue(currentQuorum);
    mockRpcClient.getVotesListings.mockReturnValue(votesListing);
    mockRpcClient.getProposals.mockReturnValue(proposals);
    mockRpcClient.getEntrypoints.mockReturnValue(entryPoints);
    mockRpcClient.getChainId.mockReturnValue(chainId);
    mockRpcClient.packData.mockReturnValue(packData);
    mockRpcClient.getCurrentPeriod.mockReturnValue(currentPeriod);
    mockRpcClient.getSuccessorPeriod.mockReturnValue(successorPeriod);
    mockRpcClient.getProtocols.mockReturnValue(protocols);
    mockRpcClient.getProtocolActivations.mockReturnValue(protocolActivations);
    mockRpcClient.getTicketBalance.mockReturnValue('3');
    mockRpcClient.getAllTicketBalances.mockReturnValue(ticketBalancesResponse);
    mockRpcClient.getAdaptiveIssuanceLaunchCycle.mockReturnValue(aiLaunchCycle);
    mockRpcClient.getPendingOperations.mockReturnValue(pendingOperationsResponse);
    mockRpcClient.getActiveStakingParameters.mockReturnValue(activeStakingParametersResponse);
    mockRpcClient.getPendingStakingParameters.mockReturnValue(pendingStakingParametersResponse);
    mockRpcClient.getDestinationIndex.mockReturnValue(destinationIndexResponse);
    rpcCache = new RpcClientCache(mockRpcClient);
  });

  it('RpcClientCache is instantiable', () => {
    const rpcCache = new RpcClientCache(mockRpcClient);
    expect(rpcCache).toBeInstanceOf(RpcClientCache);
  });

  it('getAllCachedData', async () => {
    await rpcCache.getBlockHash();
    await rpcCache.getBlock();
    await rpcCache.getLiveBlocks();
    await rpcCache.getBalance(address);
    await rpcCache.getSpendable(address);
    await rpcCache.getBalanceAndFrozenBonds(address);
    await rpcCache.getSpendableAndFrozenBonds(address);
    await rpcCache.getFullBalance(address);
    await rpcCache.getStakedBalance(address);
    await rpcCache.getUnstakedFinalizableBalance(address);
    await rpcCache.getUnstakedFrozenBalance(address);
    await rpcCache.getUnstakeRequests(address);
    await rpcCache.getStorage(contractAddress);
    await rpcCache.getStoragePaidSpace(contractAddress);
    await rpcCache.getStorageUsedSpace(contractAddress);
    await rpcCache.getScript(contractAddress);
    await rpcCache.getNormalizedScript(contractAddress);
    await rpcCache.getContract(contractAddress);
    await rpcCache.getManagerKey(contractAddress);
    await rpcCache.getDelegate(address);
    await rpcCache.getBigMapExpr('72', 'expruPtxxirR4BVqFH43VcmEFZqHaQHJhZQDRVTMgSYAGGgBhBRxfp');
    await rpcCache.getAllDelegates();
    await rpcCache.getDelegates(address);
    await rpcCache.getVotingInfo(address);
    await rpcCache.getConstants();
    await rpcCache.getBlockHeader();
    await rpcCache.getBlockMetadata();
    await rpcCache.getBakingRights();
    await rpcCache.getAttestationRights();
    await rpcCache.getBallotList();
    await rpcCache.getBallots();
    await rpcCache.getCurrentProposal();
    await rpcCache.getCurrentQuorum();
    await rpcCache.getVotesListings();
    await rpcCache.getProposals();
    await rpcCache.getEntrypoints(contractAddress);
    await rpcCache.getChainId();
    await rpcCache.packData({
      data: { bytes: '0000b24ac1e1759565d5c9b69af8450ce7ea3d1ee64c' },
      type: { prim: 'bytes' },
    });
    await rpcCache.getCurrentPeriod();
    await rpcCache.getSuccessorPeriod();
    await rpcCache.getProtocols();
    await rpcCache.getProtocolActivations();
    await rpcCache.getTicketBalance(contractAddress, {
      ticketer: contractAddress,
      content_type: { prim: 'string' },
      content: { string: 'ticket1' },
    });
    await rpcCache.getAllTicketBalances(contractAddress);
    await rpcCache.getAdaptiveIssuanceLaunchCycle();
    await rpcCache.getPendingOperations();
    await rpcCache.getActiveStakingParameters(address);
    await rpcCache.getPendingStakingParameters(address);
    await rpcCache.getDestinationIndex(address);

    expect(rpcCache.getAllCachedData()['rpcTest/getBlockHash/head/'].response).toEqual(blockHash);
    expect(rpcCache.getAllCachedData()['rpcTest/getBlock/head/'].response).toEqual(blockResponse);
    expect(rpcCache.getAllCachedData()['rpcTest/getLiveBlocks/head/'].response).toEqual(liveBlocks);
    expect(rpcCache.getAllCachedData()[`rpcTest/getBalance/head/${address}/`].response).toEqual(
      balance
    );
    expect(rpcCache.getAllCachedData()[`rpcTest/getBalance/head/${address}/`].response).toEqual(
      balance
    );
    expect(rpcCache.getAllCachedData()[`rpcTest/getSpendable/head/${address}/`].response).toEqual(
      balance
    );
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getStakedBalance/head/${address}/`].response
    ).toEqual(balance);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getUnstakedFinalizableBalance/head/${address}/`].response
    ).toEqual(balance);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getUnstakedFrozenBalance/head/${address}/`].response
    ).toEqual(balance);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getUnstakeRequests/head/${address}/`].response
    ).toEqual(unstakeRequestsResponse);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getStorage/head/${contractAddress}/`].response
    ).toEqual(storage);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getStoragePaidSpace/head/${contractAddress}/`].response
    ).toEqual('120');
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getStorageUsedSpace/head/${contractAddress}/`].response
    ).toEqual('100');
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getScript/head/${contractAddress}/`].response
    ).toEqual(script);
    expect(
      rpcCache.getAllCachedData()[
        `rpcTest/getNormalizedScript/head/${contractAddress}/{"unparsing_mode":"Readable"}/`
      ].response
    ).toEqual(script);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getContract/head/${contractAddress}/`].response
    ).toEqual(contract);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getManagerKey/head/${contractAddress}/`].response
    ).toEqual(managerKey);
    expect(rpcCache.getAllCachedData()[`rpcTest/getDelegate/head/${address}/`].response).toEqual(
      delegate
    );
    expect(
      rpcCache.getAllCachedData()[
        'rpcTest/getBigMapExpr/head/72/expruPtxxirR4BVqFH43VcmEFZqHaQHJhZQDRVTMgSYAGGgBhBRxfp/'
      ].response
    ).toEqual(bigmapValue);
    expect(rpcCache.getAllCachedData()[`rpcTest/getAllDelegates/head/{}/`].response).toEqual([
      delegate,
    ]);
    expect(rpcCache.getAllCachedData()[`rpcTest/getDelegates/head/${address}/`].response).toEqual(
      delegates
    );
    expect(rpcCache.getAllCachedData()[`rpcTest/getVotingInfo/head/${address}/`].response).toEqual(
      votingInfo
    );
    expect(rpcCache.getAllCachedData()['rpcTest/getConstants/head/'].response).toEqual(constants);
    expect(rpcCache.getAllCachedData()['rpcTest/getBlockHeader/head/'].response).toEqual(
      blockHeader
    );
    expect(rpcCache.getAllCachedData()['rpcTest/getBakingRights/head/{}/'].response).toEqual(
      bakingRights
    );
    expect(rpcCache.getAllCachedData()['rpcTest/getAttestationRights/head/{}/'].response).toEqual(
      attestationRights
    );
    expect(rpcCache.getAllCachedData()['rpcTest/getBallotList/head/'].response).toEqual(ballotList);
    expect(rpcCache.getAllCachedData()['rpcTest/getBallots/head/'].response).toEqual(ballots);
    expect(rpcCache.getAllCachedData()['rpcTest/getCurrentProposal/head/'].response).toEqual(
      currentProposal
    );
    expect(rpcCache.getAllCachedData()['rpcTest/getCurrentQuorum/head/'].response).toEqual(
      currentQuorum
    );
    expect(rpcCache.getAllCachedData()['rpcTest/getVotesListings/head/'].response).toEqual(
      votesListing
    );
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getEntrypoints/head/${contractAddress}/`].response
    ).toEqual(entryPoints);
    expect(rpcCache.getAllCachedData()['rpcTest/getChainId/'].response).toEqual(chainId);
    expect(
      rpcCache.getAllCachedData()[
        'rpcTest/packData/head/{"data":{"bytes":"0000b24ac1e1759565d5c9b69af8450ce7ea3d1ee64c"},"type":{"prim":"bytes"}}/'
      ].response
    ).toEqual(packData);
    expect(rpcCache.getAllCachedData()['rpcTest/getCurrentPeriod/head/'].response).toEqual(
      currentPeriod
    );
    expect(rpcCache.getAllCachedData()['rpcTest/getSuccessorPeriod/head/'].response).toEqual(
      successorPeriod
    );
    expect(rpcCache.getAllCachedData()['rpcTest/getProtocols/head/'].response).toEqual(protocols);
    expect(rpcCache.getAllCachedData()['rpcTest/getProtocolActivations//'].response).toEqual(
      protocolActivations
    );
    expect(
      rpcCache.getAllCachedData()[
        `rpcTest/getTicketBalance/head/${contractAddress}/${JSON.stringify(ticketToken)}/`
      ].response
    ).toEqual('3');
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getAllTicketBalances/head/${contractAddress}/`].response
    ).toEqual(ticketBalancesResponse);
    expect(
      rpcCache.getAllCachedData()['rpcTest/getAdaptiveIssuanceLaunchCycle/head/'].response
    ).toEqual(aiLaunchCycle);
    expect(rpcCache.getAllCachedData()[`rpcTest/getPendingOperations/{}/`].response).toEqual(
      pendingOperationsResponse
    );
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getActiveStakingParameters/head/${address}/`].response
    ).toEqual(activeStakingParametersResponse);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getPendingStakingParameters/head/${address}/`].response
    ).toEqual(pendingStakingParametersResponse);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getDestinationIndex/head/${address}/`].response
    ).toEqual(destinationIndexResponse);

    rpcCache.deleteAllCachedData();
  });

  it('getAllCachedData when block level is different from head', async () => {
    const block = { block: '1111' };
    await rpcCache.getBlockHash(block);
    await rpcCache.getBlock(block);
    await rpcCache.getLiveBlocks(block);
    await rpcCache.getBalance(address, block);
    await rpcCache.getSpendable(address, block);
    await rpcCache.getBalanceAndFrozenBonds(address, block);
    await rpcCache.getSpendableAndFrozenBonds(address, block);
    await rpcCache.getFullBalance(address, block);
    await rpcCache.getStakedBalance(address, block);
    await rpcCache.getUnstakedFinalizableBalance(address, block);
    await rpcCache.getUnstakedFrozenBalance(address, block);
    await rpcCache.getUnstakeRequests(address, block);
    await rpcCache.getStorage(contractAddress, block);
    await rpcCache.getStoragePaidSpace(contractAddress, block);
    await rpcCache.getStorageUsedSpace(contractAddress, block);
    await rpcCache.getScript(contractAddress, block);
    await rpcCache.getNormalizedScript(contractAddress, { unparsing_mode: 'Readable' }, block);
    await rpcCache.getContract(contractAddress, block);
    await rpcCache.getManagerKey(contractAddress, block);
    await rpcCache.getDelegate(address, block);
    await rpcCache.getBigMapExpr(
      '72',
      'expruPtxxirR4BVqFH43VcmEFZqHaQHJhZQDRVTMgSYAGGgBhBRxfp',
      block
    );
    await rpcCache.getAllDelegates({}, block);
    await rpcCache.getDelegates(address, block);
    await rpcCache.getVotingInfo(address, block);
    await rpcCache.getConstants(block);
    await rpcCache.getBlockHeader(block);
    await rpcCache.getBlockMetadata(block);
    await rpcCache.getBakingRights({ level: 1111 }, block);
    await rpcCache.getAttestationRights({ level: 151187 }, block);
    await rpcCache.getBallotList(block);
    await rpcCache.getBallots(block);
    await rpcCache.getCurrentProposal(block);
    await rpcCache.getCurrentQuorum(block);
    await rpcCache.getVotesListings(block);
    await rpcCache.getProposals(block);
    await rpcCache.getEntrypoints(contractAddress, block);
    await rpcCache.getChainId();
    await rpcCache.packData(
      { data: { bytes: '0000b24ac1e1759565d5c9b69af8450ce7ea3d1ee64c' }, type: { prim: 'bytes' } },
      block
    );
    await rpcCache.getCurrentPeriod(block);
    await rpcCache.getSuccessorPeriod(block);
    await rpcCache.getProtocols(block);
    await rpcCache.getTicketBalance(
      contractAddress,
      {
        ticketer: contractAddress,
        content_type: { prim: 'string' },
        content: { string: 'ticket1' },
      },
      block
    );
    await rpcCache.getAllTicketBalances(contractAddress, block);
    await rpcCache.getAdaptiveIssuanceLaunchCycle(block);
    await rpcCache.getActiveStakingParameters(address, block);
    await rpcCache.getPendingStakingParameters(address, block);
    await rpcCache.getDestinationIndex(address, block);

    expect(rpcCache.getAllCachedData()[`rpcTest/getBlockHash/${block.block}/`].response).toEqual(
      blockHash
    );
    expect(rpcCache.getAllCachedData()[`rpcTest/getBlock/${block.block}/`].response).toEqual(
      blockResponse
    );
    expect(rpcCache.getAllCachedData()[`rpcTest/getLiveBlocks/${block.block}/`].response).toEqual(
      liveBlocks
    );
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getBalance/${block.block}/${address}/`].response
    ).toEqual(balance);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getSpendable/${block.block}/${address}/`].response
    ).toEqual(balance);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getBalanceAndFrozenBonds/${block.block}/${address}/`]
        .response
    ).toEqual(balance);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getSpendableAndFrozenBonds/${block.block}/${address}/`]
        .response
    ).toEqual(balance);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getFullBalance/${block.block}/${address}/`].response
    ).toEqual(balance);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getStakedBalance/${block.block}/${address}/`].response
    ).toEqual(balance);
    expect(
      rpcCache.getAllCachedData()[
        `rpcTest/getUnstakedFinalizableBalance/${block.block}/${address}/`
      ].response
    ).toEqual(balance);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getUnstakedFrozenBalance/${block.block}/${address}/`]
        .response
    ).toEqual(balance);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getUnstakeRequests/${block.block}/${address}/`].response
    ).toEqual(unstakeRequestsResponse);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getStorage/${block.block}/${contractAddress}/`].response
    ).toEqual(storage);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getStoragePaidSpace/${block.block}/${contractAddress}/`]
        .response
    ).toEqual('120');
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getStorageUsedSpace/${block.block}/${contractAddress}/`]
        .response
    ).toEqual('100');
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getScript/${block.block}/${contractAddress}/`].response
    ).toEqual(script);
    expect(
      rpcCache.getAllCachedData()[
        `rpcTest/getNormalizedScript/${block.block}/${contractAddress}/{"unparsing_mode":"Readable"}/`
      ].response
    ).toEqual(script);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getContract/${block.block}/${contractAddress}/`].response
    ).toEqual(contract);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getManagerKey/${block.block}/${contractAddress}/`]
        .response
    ).toEqual(managerKey);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getDelegate/${block.block}/${address}/`].response
    ).toEqual(delegate);
    expect(
      rpcCache.getAllCachedData()[
        `rpcTest/getBigMapExpr/${block.block}/72/expruPtxxirR4BVqFH43VcmEFZqHaQHJhZQDRVTMgSYAGGgBhBRxfp/`
      ].response
    ).toEqual(bigmapValue);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getAllDelegates/${block.block}/{}/`].response
    ).toEqual([delegate]);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getDelegates/${block.block}/${address}/`].response
    ).toEqual(delegates);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getVotingInfo/${block.block}/${address}/`].response
    ).toEqual(votingInfo);
    expect(rpcCache.getAllCachedData()[`rpcTest/getConstants/${block.block}/`].response).toEqual(
      constants
    );
    expect(rpcCache.getAllCachedData()[`rpcTest/getBlockHeader/${block.block}/`].response).toEqual(
      blockHeader
    );
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getBakingRights/${block.block}/{"level":1111}/`].response
    ).toEqual(bakingRights);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getAttestationRights/${block.block}/{"level":151187}/`]
        .response
    ).toEqual(attestationRights);
    expect(rpcCache.getAllCachedData()[`rpcTest/getBallotList/${block.block}/`].response).toEqual(
      ballotList
    );
    expect(rpcCache.getAllCachedData()[`rpcTest/getBallots/${block.block}/`].response).toEqual(
      ballots
    );
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getCurrentProposal/${block.block}/`].response
    ).toEqual(currentProposal);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getCurrentQuorum/${block.block}/`].response
    ).toEqual(currentQuorum);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getVotesListings/${block.block}/`].response
    ).toEqual(votesListing);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getEntrypoints/${block.block}/${contractAddress}/`]
        .response
    ).toEqual(entryPoints);
    expect(rpcCache.getAllCachedData()[`rpcTest/getChainId/`].response).toEqual(chainId);
    expect(
      rpcCache.getAllCachedData()[
        `rpcTest/packData/${block.block}/{"data":{"bytes":"0000b24ac1e1759565d5c9b69af8450ce7ea3d1ee64c"},"type":{"prim":"bytes"}}/`
      ].response
    ).toEqual(packData);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getCurrentPeriod/${block.block}/`].response
    ).toEqual(currentPeriod);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getSuccessorPeriod/${block.block}/`].response
    ).toEqual(successorPeriod);
    expect(rpcCache.getAllCachedData()[`rpcTest/getProtocols/${block.block}/`].response).toEqual(
      protocols
    );
    expect(
      rpcCache.getAllCachedData()[
        `rpcTest/getTicketBalance/${block.block}/${contractAddress}/${JSON.stringify(ticketToken)}/`
      ].response
    ).toEqual('3');
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getAllTicketBalances/${block.block}/${contractAddress}/`]
        .response
    ).toEqual(ticketBalancesResponse);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getAdaptiveIssuanceLaunchCycle/${block.block}/`].response
    ).toEqual(aiLaunchCycle);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getActiveStakingParameters/${block.block}/${address}/`]
        .response
    ).toEqual(activeStakingParametersResponse);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getPendingStakingParameters/${block.block}/${address}/`]
        .response
    ).toEqual(pendingStakingParametersResponse);
    expect(
      rpcCache.getAllCachedData()[`rpcTest/getDestinationIndex/${block.block}/${address}/`].response
    ).toEqual(destinationIndexResponse);
    rpcCache.deleteAllCachedData();
  });

  it('deleteAllCachedData', async () => {
    await rpcCache.getBlockHash();
    await rpcCache.getBlock();
    await rpcCache.getLiveBlocks();
    await rpcCache.getBalance(address);
    await rpcCache.getSpendable(address);
    await rpcCache.getBalanceAndFrozenBonds(address);
    await rpcCache.getSpendableAndFrozenBonds(address);
    await rpcCache.getFullBalance(address);
    await rpcCache.getStakedBalance(address);
    await rpcCache.getUnstakedFinalizableBalance(address);
    await rpcCache.getUnstakedFrozenBalance(address);
    await rpcCache.getUnstakeRequests(address);
    await rpcCache.getStorage(contractAddress);
    await rpcCache.getStoragePaidSpace(contractAddress);
    await rpcCache.getStorageUsedSpace(contractAddress);
    await rpcCache.getScript(contractAddress);
    await rpcCache.getNormalizedScript(contractAddress);
    await rpcCache.getContract(contractAddress);
    await rpcCache.getManagerKey(contractAddress);
    await rpcCache.getDelegate(address);
    await rpcCache.getBigMapExpr('72', 'expruPtxxirR4BVqFH43VcmEFZqHaQHJhZQDRVTMgSYAGGgBhBRxfp');
    await rpcCache.getAllDelegates();
    await rpcCache.getDelegates(address);
    await rpcCache.getVotingInfo(address);
    await rpcCache.getConstants();
    await rpcCache.getBlockHeader();
    await rpcCache.getBlockMetadata();
    await rpcCache.getBakingRights();
    await rpcCache.getAttestationRights();
    await rpcCache.getBallotList();
    await rpcCache.getBallots();
    await rpcCache.getCurrentProposal();
    await rpcCache.getCurrentQuorum();
    await rpcCache.getVotesListings();
    await rpcCache.getProposals();
    await rpcCache.getEntrypoints(contractAddress);
    await rpcCache.getChainId();
    await rpcCache.packData({
      data: { bytes: '0000b24ac1e1759565d5c9b69af8450ce7ea3d1ee64c' },
      type: { prim: 'bytes' },
    });
    await rpcCache.getCurrentPeriod();
    await rpcCache.getSuccessorPeriod();
    await rpcCache.getProtocols();
    await rpcCache.getProtocolActivations();
    await rpcCache.getTicketBalance(contractAddress, ticketToken);
    await rpcCache.getAllTicketBalances(contractAddress);
    await rpcCache.getAdaptiveIssuanceLaunchCycle();
    await rpcCache.getPendingOperations();
    await rpcCache.getActiveStakingParameters(address);
    await rpcCache.getPendingStakingParameters(address);
    await rpcCache.getDestinationIndex(address);

    rpcCache.deleteAllCachedData();

    expect(rpcCache.getAllCachedData()).toEqual({});
  });

  it('retrieves the block hash by calling the mocked RpcClient, not from the cache', async () => {
    mockRpcClient.getBlockHash.mockReturnValue('BlockHash');
    const blockHash = await rpcCache.getBlockHash();
    expect(mockRpcClient.getBlockHash).toHaveBeenCalledTimes(1);
    expect(blockHash).toEqual('BlockHash');
    rpcCache.deleteAllCachedData();
  });

  it('The first call to getBlockHash retrieves the block hash by calling the mocked RpcClient, the second request hits the cache', async () => {
    mockRpcClient.getBlockHash.mockReturnValue('BlockHash');
    await rpcCache.getBlockHash();
    await rpcCache.getBlockHash();
    // mockRpcClient should only be called once
    expect(mockRpcClient.getBlockHash).toHaveBeenCalledTimes(1);
    rpcCache.deleteAllCachedData();
  });

  it('evicts the oldest entry when maxEntries is exceeded', async () => {
    const boundedCache = new RpcClientCache(mockRpcClient, 10000, 2);
    await boundedCache.getBlockHash({ block: '1' });
    await boundedCache.getBlockHash({ block: '2' });
    await boundedCache.getBlockHash({ block: '3' });

    const keys = Object.keys(boundedCache.getAllCachedData());
    expect(keys).toHaveLength(2);
    expect(keys.some((k) => k.endsWith('/1/'))).toBe(false);
    expect(keys.some((k) => k.endsWith('/2/'))).toBe(true);
    expect(keys.some((k) => k.endsWith('/3/'))).toBe(true);
    boundedCache.deleteAllCachedData();
  });

  it('evicts entries in insertion order, counting a re-read entry as new', async () => {
    const boundedCache = new RpcClientCache(mockRpcClient, 10000, 3);
    await boundedCache.getBlockHash({ block: '1' });
    // A rejected read leaves the cache, so the next read of block 2 is stored as the newest.
    mockRpcClient.getBlockHash.mockRejectedValueOnce(new Error('unavailable'));
    await expect(boundedCache.getBlockHash({ block: '2' })).rejects.toThrow('unavailable');
    await boundedCache.getBlockHash({ block: '3' });
    await boundedCache.getBlockHash({ block: '2' });
    await boundedCache.getBlockHash({ block: '4' });
    await boundedCache.getBlockHash({ block: '5' });

    expect(Object.keys(boundedCache.getAllCachedData())).toEqual([
      'rpcTest/getBlockHash/2/',
      'rpcTest/getBlockHash/4/',
      'rpcTest/getBlockHash/5/',
    ]);
    boundedCache.deleteAllCachedData();
  });

  it('returns a copy from getAllCachedData', async () => {
    const cache = new RpcClientCache(mockRpcClient);
    await cache.getBlockHash({ block: '1' });
    const copy = cache.getAllCachedData();
    await cache.getBlockHash({ block: '2' });
    delete copy['rpcTest/getBlockHash/1/'];

    expect(Object.keys(copy)).toEqual([]);
    expect(Object.keys(cache.getAllCachedData())).toEqual([
      'rpcTest/getBlockHash/1/',
      'rpcTest/getBlockHash/2/',
    ]);
    cache.deleteAllCachedData();
  });

  it.each(['__proto__', 'constructor', 'toString'])(
    'stores an entry whose key is %s',
    async (key) => {
      const boundedCache = new RpcClientCache(mockRpcClient, 10000, 2);
      const internal = boundedCache as unknown as {
        has(key: string): boolean;
        get(key: string): Promise<unknown>;
        put(key: string, response: Promise<unknown>): void;
      };

      expect(internal.has(key)).toBe(false);
      internal.put(key, Promise.resolve('value'));
      expect(internal.has(key)).toBe(true);
      await expect(internal.get(key)).resolves.toBe('value');
      expect(Object.keys(boundedCache.getAllCachedData())).toEqual([key]);
      boundedCache.deleteAllCachedData();
      expect(internal.has(key)).toBe(false);
    }
  );
});

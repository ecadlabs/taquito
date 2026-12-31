import { RpcClient, RpcClientCache } from '@taquito/rpc';
import BigNumber from 'bignumber.js';
import { Context } from '../../src/context';
import { RpcReadAdapter } from '../../src/read-provider/rpc-read-adapter';
import { TezosToolkit } from '../../src/taquito';

describe('Wire-byte RPC optimizations', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('uses dedicated /counter endpoint in RpcReadAdapter.getCounter with fallback to getContract', async () => {
    const rpc = new RpcClient('http://unused.invalid');
    const getCounter = vi.spyOn(rpc, 'getCounter').mockResolvedValue('42');
    const getContract = vi.spyOn(rpc, 'getContract');
    const adapter = new RpcReadAdapter(rpc);

    expect(await adapter.getCounter('tz1VSUr8wwNhLAzempoch5d6hLRiTh8Cjcjb', 'head')).toBe('42');
    expect(getCounter).toHaveBeenCalledWith('tz1VSUr8wwNhLAzempoch5d6hLRiTh8Cjcjb', {
      block: 'head',
    });
    expect(getContract).not.toHaveBeenCalled();

    const legacyRpc = {
      getContract: vi.fn().mockResolvedValue({ counter: '99', balance: new BigNumber(0) }),
    } as any;
    const legacyAdapter = new RpcReadAdapter(legacyRpc);
    expect(await legacyAdapter.getCounter('tz1VSUr8wwNhLAzempoch5d6hLRiTh8Cjcjb', 'head')).toBe(
      '99'
    );
    expect(legacyRpc.getContract).toHaveBeenCalledTimes(1);
  });

  it('returns the readable script on every contract.at, with addresses in lambdas as strings', async () => {
    const address = 'KT1RJ6PbjHpwc3M5rw5s2Nbmefwbuwbdxton';
    const code = [
      { prim: 'parameter', args: [{ prim: 'unit' }] },
      {
        prim: 'storage',
        args: [{ prim: 'lambda', args: [{ prim: 'unit' }, { prim: 'address' }] }],
      },
      { prim: 'code', args: [[{ prim: 'CDR' }, { prim: 'NIL', args: [{ prim: 'operation' }] }]] },
    ];
    const lambda = (literal: object) => [
      { prim: 'DROP' },
      { prim: 'PUSH', args: [{ prim: 'address' }, literal] },
    ];
    // The node serves the readable form at /contracts/{id} and .../storage, and the stored form,
    // with addresses as bytes, at .../script.
    const readable = lambda({ string: address });
    const stored = lambda({ bytes: '01b752c7f3de31759bad246a28e7ea8ccb0ac0ac5200' });
    const rpc = new RpcClient('http://unused.invalid');
    vi.spyOn(rpc, 'getContract').mockResolvedValue({
      balance: new BigNumber(0),
      script: { code, storage: readable },
    });
    vi.spyOn(rpc, 'getScript').mockResolvedValue({ code, storage: stored });
    vi.spyOn(rpc, 'getStorage').mockResolvedValue(readable);
    vi.spyOn(rpc, 'getEntrypoints').mockResolvedValue({ entrypoints: {} });
    const { contract } = new TezosToolkit(rpc);

    const first = await contract.at(address);
    const second = await contract.at(address);

    expect(first.script.storage).toEqual(readable);
    expect(second.script.storage).toEqual(readable);
    expect(await first.storage()).toEqual(readable);
  });

  it('uses /header/shell for getBlockLevel and getBlockTimestamp with fallback to getBlockHeader', async () => {
    const rpc = new RpcClient('http://unused.invalid');
    const getShell = vi.spyOn(rpc, 'getBlockHeaderShell').mockResolvedValue({
      level: 12345,
      proto: 24,
      predecessor: 'BLockHashPredecessor1111111111111111111111111111111',
      timestamp: '2026-12-17T00:00:00Z',
      validation_pass: 4,
      operations_hash: 'LLoa',
      fitness: [],
      context: 'Co',
    });
    const getHeader = vi.spyOn(rpc, 'getBlockHeader');
    const adapter = new RpcReadAdapter(rpc);

    expect(await adapter.getBlockLevel('head')).toBe(12345);
    expect(await adapter.getBlockTimestamp('head')).toBe('2026-12-17T00:00:00Z');
    expect(getShell).toHaveBeenCalledTimes(2);
    expect(getHeader).not.toHaveBeenCalled();

    const legacyRpc = {
      getBlockHeader: vi.fn().mockResolvedValue({ level: 777, timestamp: '2026-01-01T00:00:00Z' }),
    } as any;
    const legacyAdapter = new RpcReadAdapter(legacyRpc);
    expect(await legacyAdapter.getBlockLevel('head')).toBe(777);
    expect(await legacyAdapter.getBlockTimestamp('head')).toBe('2026-01-01T00:00:00Z');
  });

  it('builds compact BlockConfirmationSummary without fetching full blocks and skips getBlockHash when block is already a hash', async () => {
    const blockHash = 'BLockGenesisGenesisGenesisGenesisGenesisGeneskvg68z';
    const predecessor = 'BLockGenesisGenesisGenesisGenesisGenesisd6f5afqo68z';
    const rpc = new RpcClient('http://unused.invalid');
    const getBlock = vi.spyOn(rpc, 'getBlock');
    const getBlockHash = vi.spyOn(rpc, 'getBlockHash').mockResolvedValue(blockHash);
    const getShell = vi.spyOn(rpc, 'getBlockHeaderShell').mockResolvedValue({
      level: 500,
      proto: 24,
      predecessor,
      timestamp: '2026-12-17T00:00:00Z',
      validation_pass: 4,
      operations_hash: 'LLoa',
      fitness: [],
      context: 'Co',
    });
    const getOpHashes = vi
      .spyOn(rpc, 'getOperationHashes')
      .mockResolvedValue([[], [], [], ['ooTestHash']]);

    const adapter = new RpcReadAdapter(rpc);

    const headSummary = await adapter.getBlockConfirmationSummary('head');
    expect(headSummary).toEqual({
      hash: blockHash,
      header: { level: 500, predecessor },
      operationHashes: [[], [], [], ['ooTestHash']],
    });
    expect(getBlockHash).toHaveBeenCalledTimes(1);
    expect(getShell).toHaveBeenCalledWith({ block: blockHash });
    expect(getOpHashes).toHaveBeenCalledWith({ block: blockHash });
    expect(getBlock).not.toHaveBeenCalled();

    const byHashSummary = await adapter.getBlockConfirmationSummary(blockHash);
    expect(byHashSummary.hash).toBe(blockHash);
    expect(getBlockHash).toHaveBeenCalledTimes(1);
    expect(getBlock).not.toHaveBeenCalled();
  });

  it('reads the summary of a block named relative to a hash in one round', async () => {
    const tip = 'BKjcGSmAbSoBvxvXkrzG7XZ722cW8sfQu6tyykT1e7tDcNJvj9m';
    const blockHash = 'BKiiym5cWWUEL6xzjK7FtMdP3RzHXYvGYGqmRLj5KvfhsCcaAQb';
    const predecessor = 'BKjAd6vPYydi8XwmF63kzwbF2jJPqDHqigsNhYb3V2GxjpbXB49';
    const rpc = {
      getBlockHash: vi.fn(),
      getBlockHeaderShell: vi.fn(),
      getBlockHeader: vi.fn().mockResolvedValue({ hash: blockHash, level: 498, predecessor }),
      getOperationHashes: vi.fn().mockResolvedValue([[], [], [], ['ooTestHash']]),
      getBlock: vi.fn(),
    } as any;

    const summary = await new RpcReadAdapter(rpc).getBlockConfirmationSummary(`${tip}~2`);

    expect(summary).toEqual({
      hash: blockHash,
      header: { level: 498, predecessor },
      operationHashes: [[], [], [], ['ooTestHash']],
    });
    // No request for the hash first: the header names it.
    expect(rpc.getBlockHash).not.toHaveBeenCalled();
    expect(rpc.getBlockHeaderShell).not.toHaveBeenCalled();
    expect(rpc.getBlockHeader).toHaveBeenCalledWith({ block: `${tip}~2` });
    expect(rpc.getOperationHashes).toHaveBeenCalledWith({ block: `${tip}~2` });
    expect(rpc.getBlock).not.toHaveBeenCalled();
  });

  it('falls back cleanly when RpcClientCache wraps a legacy RPC client without compact methods', async () => {
    const legacyRpc = {
      getRpcUrl: () => 'http://legacy.invalid',
      getBlockHeader: vi.fn().mockResolvedValue({
        level: 42,
        proto: 24,
        predecessor: 'BPrev',
        timestamp: '2026-12-17T00:00:00Z',
        validation_pass: 4,
        operations_hash: 'LLo',
        fitness: [],
        context: 'Co',
      }),
      getBlock: vi.fn().mockResolvedValue({
        operations: [[], [], [], [{ hash: 'ooLegacy' }]],
      }),
    } as any;
    const cache = new RpcClientCache(legacyRpc);
    try {
      expect((await cache.getBlockHeaderShell()).level).toBe(42);
      expect(await cache.getOperationHashes()).toEqual([[], [], [], ['ooLegacy']]);
    } finally {
      cache.deleteAllCachedData();
    }
  });

  it('caches getCounter, getBlockHeaderShell, and getOperationHashes in RpcClientCache', async () => {
    const rpc = new RpcClient('http://unused.invalid');
    const cache = new RpcClientCache(rpc);
    const getCounter = vi.spyOn(rpc, 'getCounter').mockResolvedValue('7');
    const getShell = vi.spyOn(rpc, 'getBlockHeaderShell').mockResolvedValue({
      level: 10,
      proto: 24,
      predecessor: 'BPredecessor',
      timestamp: '2026-12-17T00:00:00Z',
      validation_pass: 4,
      operations_hash: 'LLo',
      fitness: [],
      context: 'Co',
    });
    const getOpHashes = vi
      .spyOn(rpc, 'getOperationHashes')
      .mockResolvedValue([[], [], [], ['oo1']]);

    try {
      expect(await cache.getCounter('tz1VSUr8wwNhLAzempoch5d6hLRiTh8Cjcjb')).toBe('7');
      expect(await cache.getCounter('tz1VSUr8wwNhLAzempoch5d6hLRiTh8Cjcjb')).toBe('7');
      expect(getCounter).toHaveBeenCalledTimes(1);

      expect((await cache.getBlockHeaderShell()).level).toBe(10);
      expect((await cache.getBlockHeaderShell()).level).toBe(10);
      expect(getShell).toHaveBeenCalledTimes(1);

      expect(await cache.getOperationHashes()).toEqual([[], [], [], ['oo1']]);
      expect(await cache.getOperationHashes()).toEqual([[], [], [], ['oo1']]);
      expect(getOpHashes).toHaveBeenCalledTimes(1);

      const context = new Context(cache);
      expect(
        await context.readProvider.getCounter('tz1VSUr8wwNhLAzempoch5d6hLRiTh8Cjcjb', 'head')
      ).toBe('7');
      expect(getCounter).toHaveBeenCalledTimes(1);
    } finally {
      cache.deleteAllCachedData();
    }
  });
});

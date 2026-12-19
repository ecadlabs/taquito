import { ContractDefinitionCache } from '../../src/contract/contract-definition-cache';
import { TezosToolkit } from '../../src/taquito';
import { sample, sampleStorage } from './data';

const ADDRESS_1 = 'KT1KjGmnNQ6iXWr8VHGM8n8b8EQXHc6eRsPD';
const ADDRESS_2 = 'KT1Fe71jyjrxFg9ZrYqtvaX7uQjcLo7svE4D';
const ADDRESS_3 = 'KT1RJ6PbjHpwc3M5rw5s2Nbmefwbuwbdxton';

const SCRIPT = {
  code: [{ prim: 'parameter', args: [{ prim: 'unit' }] }, sample],
  storage: sampleStorage,
};

const ENTRYPOINTS = {
  entrypoints: {
    default: { prim: 'unit' },
  },
};

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createMockRpc(url = 'https://rpc-a.example') {
  return {
    getRpcUrl: vi.fn().mockReturnValue(url),
    getContract: vi.fn().mockResolvedValue({ script: SCRIPT }),
    getEntrypoints: vi.fn().mockResolvedValue(ENTRYPOINTS),
    getStorage: vi.fn().mockResolvedValue(sampleStorage),
    getChainId: vi.fn().mockResolvedValue('NetXdQprcVkpaWU'),
  };
}

describe('Parallel .at() loading and contract definition cache', () => {
  it('fetches script and entrypoints concurrently in contract.at()', async () => {
    const scriptDeferred = createDeferred<{ script: typeof SCRIPT }>();
    const entrypointsDeferred = createDeferred<typeof ENTRYPOINTS>();
    const mockRpc = createMockRpc();
    mockRpc.getContract.mockReturnValue(scriptDeferred.promise);
    mockRpc.getEntrypoints.mockReturnValue(entrypointsDeferred.promise);

    const toolkit = new TezosToolkit(mockRpc as any);
    const pending = toolkit.contract.at(ADDRESS_1);

    await Promise.resolve();
    expect(mockRpc.getContract).toHaveBeenCalledTimes(1);
    expect(mockRpc.getEntrypoints).toHaveBeenCalledTimes(1);

    entrypointsDeferred.resolve(ENTRYPOINTS);
    scriptDeferred.resolve({ script: SCRIPT });

    const contract = await pending;
    expect(contract.address).toBe(ADDRESS_1);
  });

  it('fetches script and entrypoints concurrently in wallet.at() and atExactBlock()', async () => {
    const scriptDeferred = createDeferred<{ script: typeof SCRIPT }>();
    const entrypointsDeferred = createDeferred<typeof ENTRYPOINTS>();
    const mockRpc = createMockRpc();
    mockRpc.getContract.mockReturnValue(scriptDeferred.promise);
    mockRpc.getEntrypoints.mockReturnValue(entrypointsDeferred.promise);

    const toolkit = new TezosToolkit(mockRpc as any);
    const pending = toolkit.wallet.atExactBlock(ADDRESS_1, undefined, 'BLockHash1');

    await Promise.resolve();
    expect(mockRpc.getContract).toHaveBeenCalledTimes(1);
    expect(mockRpc.getEntrypoints).toHaveBeenCalledTimes(1);

    entrypointsDeferred.resolve(ENTRYPOINTS);
    scriptDeferred.resolve({ script: SCRIPT });

    const contract = await pending;
    expect(contract.readBlock).toBe('BLockHash1');
  });

  it('memoizes immutable definitions and parsed schemas across repeated .at() calls', async () => {
    const mockRpc = createMockRpc();
    const toolkit = new TezosToolkit(mockRpc as any);

    const first = await toolkit.contract.at(ADDRESS_1);
    const second = await toolkit.contract.at(ADDRESS_1);
    const walletContract = await toolkit.wallet.at(ADDRESS_1);

    expect(mockRpc.getContract).toHaveBeenCalledTimes(1);
    expect(mockRpc.getEntrypoints).toHaveBeenCalledTimes(1);
    expect(mockRpc.getStorage).toHaveBeenCalledTimes(2);
    expect(second.schema).toBe(first.schema);
    expect(second.parameterSchema).toBe(first.parameterSchema);
    expect(second.viewSchema).toBe(first.viewSchema);
    expect(second.eventSchema).toBe(first.eventSchema);
    expect(walletContract.schema).toBe(first.schema);
  });

  it('fetches fresh head storage on cached .at() calls and keeps historical reads out of the cache', async () => {
    const historicalStorage = {
      prim: 'Pair',
      args: [
        { prim: 'Pair', args: [[], { string: 'tz1QZ6KY7d3BuZDT1d19dUxoQrtFPN2QJ3hn' }] },
        { prim: 'Pair', args: [{ prim: 'False' }, { int: '10' }] },
      ],
    };
    const updatedHeadStorage = {
      prim: 'Pair',
      args: [
        { prim: 'Pair', args: [[], { string: 'tz1QZ6KY7d3BuZDT1d19dUxoQrtFPN2QJ3hn' }] },
        { prim: 'Pair', args: [{ prim: 'True' }, { int: '250' }] },
      ],
    };

    const mockRpc = createMockRpc();
    mockRpc.getContract.mockResolvedValueOnce({
      script: { code: SCRIPT.code, storage: historicalStorage },
    });
    mockRpc.getStorage.mockResolvedValueOnce(updatedHeadStorage);

    const toolkit = new TezosToolkit(mockRpc as any);
    const historical = await (toolkit.contract as any).atExactBlock(ADDRESS_1, undefined, 50);
    expect(historical.script.storage).toEqual(historicalStorage);

    const head = await toolkit.contract.at(ADDRESS_1);
    expect(head.script.storage).toEqual(SCRIPT.storage);
    // A historical read must not seed the head cache: its code may predate a protocol migration.
    expect(mockRpc.getContract).toHaveBeenCalledTimes(2);
    expect(mockRpc.getContract).toHaveBeenLastCalledWith(ADDRESS_1, { block: 'head' });

    const cachedHead = await toolkit.contract.at(ADDRESS_1);
    expect(cachedHead.script.storage).toEqual(updatedHeadStorage);
    expect(cachedHead.schema).toBe(head.schema);
    expect(mockRpc.getContract).toHaveBeenCalledTimes(2);
    expect(mockRpc.getStorage).toHaveBeenCalledWith(ADDRESS_1, { block: 'head' });
  });

  it('deduplicates concurrent in-flight .at() calls for the same contract', async () => {
    const scriptDeferred = createDeferred<{ script: typeof SCRIPT }>();
    const mockRpc = createMockRpc();
    mockRpc.getContract.mockReturnValue(scriptDeferred.promise);

    const toolkit = new TezosToolkit(mockRpc as any);
    const p1 = toolkit.contract.at(ADDRESS_1);
    const p2 = toolkit.wallet.at(ADDRESS_1);

    await Promise.resolve();
    expect(mockRpc.getContract).toHaveBeenCalledTimes(1);
    expect(mockRpc.getEntrypoints).toHaveBeenCalledTimes(1);

    scriptDeferred.resolve({ script: SCRIPT });
    const [c1, c2] = await Promise.all([p1, p2]);
    expect(c1.schema).toBe(c2.schema);
    c1.entrypoints.entrypoints.default.prim = 'nat';
    c1.script.code.pop();
    expect(c2.entrypoints).toEqual(ENTRYPOINTS);
    expect(c2.script.code).toHaveLength(2);
    const cached = await toolkit.contract.at(ADDRESS_1);
    expect(cached.entrypoints.entrypoints.default.prim).toBe('unit');
    expect(cached.script.code).toHaveLength(2);
    cached.script.code.pop();
    delete cached.entrypoints.entrypoints.default;
    const pinned = await toolkit.wallet.atExactBlock(ADDRESS_1, undefined, 'BLockHash2');
    expect(pinned.script.code).toHaveLength(2);
    expect(pinned.entrypoints.entrypoints.default.prim).toBe('unit');
  });

  it('does not cache failed loads', async () => {
    const mockRpc = createMockRpc();
    mockRpc.getContract
      .mockRejectedValueOnce(new Error('transient rpc failure'))
      .mockResolvedValueOnce({ script: SCRIPT });

    const toolkit = new TezosToolkit(mockRpc as any);
    await expect(toolkit.contract.at(ADDRESS_1)).rejects.toThrow('transient rpc failure');

    const contract = await toolkit.contract.at(ADDRESS_1);
    expect(contract.address).toBe(ADDRESS_1);
    expect(mockRpc.getContract).toHaveBeenCalledTimes(2);
  });

  it('reads code, entrypoints and storage from the requested block in atExactBlock() even when head is cached', async () => {
    const mockRpc = createMockRpc();
    const blockStorage = {
      prim: 'Pair',
      args: [
        { prim: 'Pair', args: [[], { string: 'tz1QZ6KY7d3BuZDT1d19dUxoQrtFPN2QJ3hn' }] },
        { prim: 'Pair', args: [{ prim: 'True' }, { int: '999' }] },
      ],
    };
    mockRpc.getStorage.mockResolvedValue(blockStorage);

    const toolkit = new TezosToolkit(mockRpc as any);
    const first = await toolkit.contract.at(ADDRESS_1);
    const pinned = await (toolkit.contract as any).atExactBlock(ADDRESS_1, undefined, 'BLockHash2');

    expect(first.script.storage).toEqual(SCRIPT.storage);
    expect(mockRpc.getContract).toHaveBeenCalledTimes(2);
    expect(mockRpc.getContract).toHaveBeenLastCalledWith(ADDRESS_1, { block: 'BLockHash2' });
    expect(mockRpc.getEntrypoints).toHaveBeenLastCalledWith(ADDRESS_1, { block: 'BLockHash2' });
    expect(pinned.schema).not.toBe(first.schema);
    expect(pinned.script).toEqual(SCRIPT);
  });

  it('isolates cache entries when switching RPC providers', async () => {
    const mockRpcA = createMockRpc('https://rpc-a.example');
    const mockRpcB = createMockRpc('https://rpc-b.example');

    const toolkit = new TezosToolkit(mockRpcA as any);
    await toolkit.contract.at(ADDRESS_1);
    expect(mockRpcA.getContract).toHaveBeenCalledTimes(1);

    toolkit.setRpcProvider(mockRpcB as any);
    await toolkit.contract.at(ADDRESS_1);
    expect(mockRpcB.getContract).toHaveBeenCalledTimes(1);
  });

  it('keeps a cached definition when the same RPC client reports another URL', async () => {
    const mockRpc = createMockRpc('https://rpc-a.example');
    const toolkit = new TezosToolkit(mockRpc as any);
    await toolkit.contract.at(ADDRESS_1);

    // A client that fails over between nodes can report the node it uses at the moment.
    mockRpc.getRpcUrl.mockReturnValue('https://rpc-b.example');
    await toolkit.contract.at(ADDRESS_1);

    expect(mockRpc.getContract).toHaveBeenCalledTimes(1);
    expect(mockRpc.getEntrypoints).toHaveBeenCalledTimes(1);
  });

  it('drops cached definitions through TezosToolkit.clearContractCache()', async () => {
    const mockRpc = createMockRpc();
    const toolkit = new TezosToolkit(mockRpc as any);
    const first = await toolkit.contract.at(ADDRESS_1);

    toolkit.clearContractCache();
    const second = await toolkit.wallet.at(ADDRESS_1);

    expect(mockRpc.getContract).toHaveBeenCalledTimes(2);
    expect(second.schema).not.toBe(first.schema);
  });

  it('supports opting out via config.cacheContractDefinitions = false', async () => {
    const mockRpc = createMockRpc();
    const toolkit = new TezosToolkit(mockRpc as any);
    toolkit.setProvider({ config: { cacheContractDefinitions: false } });

    await toolkit.contract.at(ADDRESS_1);
    await toolkit.contract.at(ADDRESS_1);

    expect(mockRpc.getContract).toHaveBeenCalledTimes(2);
    expect(mockRpc.getEntrypoints).toHaveBeenCalledTimes(2);
  });

  it('evicts the least-recently-used entry when maxEntries is exceeded', () => {
    const cache = new ContractDefinitionCache(2);
    const rpc = createMockRpc() as any;
    const readProvider = {} as any;
    const def = { code: SCRIPT.code, entrypoints: ENTRYPOINTS, schemas: {} as any };

    cache.set(rpc, readProvider, ADDRESS_1, def);
    cache.set(rpc, readProvider, ADDRESS_2, def);
    // Touch ADDRESS_1 so ADDRESS_2 becomes least recently used.
    expect(cache.get(rpc, readProvider, ADDRESS_1)).toBe(def);
    cache.set(rpc, readProvider, ADDRESS_3, def);

    expect(cache.get(rpc, readProvider, ADDRESS_1)).toBe(def);
    expect(cache.get(rpc, readProvider, ADDRESS_2)).toBeUndefined();
    expect(cache.get(rpc, readProvider, ADDRESS_3)).toBe(def);

    cache.clear();
    expect(cache.get(rpc, readProvider, ADDRESS_1)).toBeUndefined();
  });

  it('does not repopulate the cache when clearContractCache() runs during an in-flight lookup', async () => {
    const firstScriptDeferred = createDeferred<{ script: typeof SCRIPT }>();
    const mockRpc = createMockRpc();
    mockRpc.getContract
      .mockReturnValueOnce(firstScriptDeferred.promise)
      .mockResolvedValueOnce({ script: SCRIPT });

    const toolkit = new TezosToolkit(mockRpc as any);
    const pending = toolkit.contract.at(ADDRESS_1);

    await Promise.resolve();
    (toolkit as any)._context.clearContractCache();

    firstScriptDeferred.resolve({ script: SCRIPT });
    const first = await pending;

    const second = await toolkit.contract.at(ADDRESS_1);
    expect(mockRpc.getContract).toHaveBeenCalledTimes(2);
    expect(mockRpc.getEntrypoints).toHaveBeenCalledTimes(2);
    expect(second.schema).not.toBe(first.schema);
  });
});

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

function createCachingToolkit(rpc: unknown) {
  const toolkit = new TezosToolkit(rpc as any);
  toolkit.setProvider({ config: { cacheContractDefinitions: true } });
  return toolkit;
}

describe('Parallel .at() loading and contract definition cache', () => {
  it('fetches script and entrypoints concurrently in contract.at()', async () => {
    const scriptDeferred = createDeferred<{ script: typeof SCRIPT }>();
    const entrypointsDeferred = createDeferred<typeof ENTRYPOINTS>();
    const mockRpc = createMockRpc();
    mockRpc.getContract.mockReturnValue(scriptDeferred.promise);
    mockRpc.getEntrypoints.mockReturnValue(entrypointsDeferred.promise);

    const toolkit = createCachingToolkit(mockRpc);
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

    const toolkit = createCachingToolkit(mockRpc);
    const pending = toolkit.wallet.atExactBlock(ADDRESS_1, undefined, 'BLockHash1');

    await Promise.resolve();
    expect(mockRpc.getContract).toHaveBeenCalledTimes(1);
    expect(mockRpc.getEntrypoints).toHaveBeenCalledTimes(1);

    entrypointsDeferred.resolve(ENTRYPOINTS);
    scriptDeferred.resolve({ script: SCRIPT });

    const contract = await pending;
    expect(contract.readBlock).toBe('BLockHash1');
  });

  it('memoizes immutable definitions but gives each .at() call its own parsed schemas', async () => {
    const mockRpc = createMockRpc();
    const toolkit = createCachingToolkit(mockRpc);

    const first = await toolkit.contract.at(ADDRESS_1);
    const second = await toolkit.contract.at(ADDRESS_1);
    const walletContract = await toolkit.wallet.at(ADDRESS_1);

    expect(mockRpc.getContract).toHaveBeenCalledTimes(1);
    expect(mockRpc.getEntrypoints).toHaveBeenCalledTimes(1);
    expect(mockRpc.getStorage).toHaveBeenCalledTimes(2);
    expect(second.schema).not.toBe(first.schema);
    expect(second.parameterSchema).not.toBe(first.parameterSchema);
    expect(second.viewSchema).not.toBe(first.viewSchema);
    expect(second.eventSchema).not.toBe(first.eventSchema);
    expect(walletContract.schema).not.toBe(first.schema);
    expect(second.schema.generateSchema()).toEqual(first.schema.generateSchema());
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

    const toolkit = createCachingToolkit(mockRpc);
    const historical = await (toolkit.contract as any).atExactBlock(ADDRESS_1, undefined, 50);
    expect(historical.script.storage).toEqual(historicalStorage);

    const head = await toolkit.contract.at(ADDRESS_1);
    expect(head.script.storage).toEqual(SCRIPT.storage);
    // A historical read must not seed the head cache: its code may predate a protocol migration.
    expect(mockRpc.getContract).toHaveBeenCalledTimes(2);
    expect(mockRpc.getContract).toHaveBeenLastCalledWith(ADDRESS_1, { block: 'head' });

    const cachedHead = await toolkit.contract.at(ADDRESS_1);
    expect(cachedHead.script.storage).toEqual(updatedHeadStorage);
    expect(cachedHead.schema).not.toBe(head.schema);
    expect(mockRpc.getContract).toHaveBeenCalledTimes(2);
    expect(mockRpc.getStorage).toHaveBeenCalledWith(ADDRESS_1, { block: 'head' });
  });

  it('deduplicates concurrent in-flight .at() calls for the same contract', async () => {
    const scriptDeferred = createDeferred<{ script: typeof SCRIPT }>();
    const mockRpc = createMockRpc();
    mockRpc.getContract.mockReturnValue(scriptDeferred.promise);

    const toolkit = createCachingToolkit(mockRpc);
    const p1 = toolkit.contract.at(ADDRESS_1);
    const p2 = toolkit.wallet.at(ADDRESS_1);

    await Promise.resolve();
    expect(mockRpc.getContract).toHaveBeenCalledTimes(1);
    expect(mockRpc.getEntrypoints).toHaveBeenCalledTimes(1);

    scriptDeferred.resolve({ script: SCRIPT });
    const [c1, c2] = await Promise.all([p1, p2]);
    expect(c1.schema).not.toBe(c2.schema);
    expect(c1.script.storage).not.toBe(c2.script.storage);
    expect(c1.script.storage).toEqual(c2.script.storage);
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

    const toolkit = createCachingToolkit(mockRpc);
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

    const toolkit = createCachingToolkit(mockRpc);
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

    const toolkit = createCachingToolkit(mockRpcA);
    await toolkit.contract.at(ADDRESS_1);
    expect(mockRpcA.getContract).toHaveBeenCalledTimes(1);

    toolkit.setRpcProvider(mockRpcB as any);
    await toolkit.contract.at(ADDRESS_1);
    expect(mockRpcB.getContract).toHaveBeenCalledTimes(1);
  });

  it('keeps a cached definition when the same RPC client reports another URL', async () => {
    const mockRpc = createMockRpc('https://rpc-a.example');
    const toolkit = createCachingToolkit(mockRpc);
    await toolkit.contract.at(ADDRESS_1);

    // A client that fails over between nodes can report the node it uses at the moment.
    mockRpc.getRpcUrl.mockReturnValue('https://rpc-b.example');
    await toolkit.contract.at(ADDRESS_1);

    expect(mockRpc.getContract).toHaveBeenCalledTimes(1);
    expect(mockRpc.getEntrypoints).toHaveBeenCalledTimes(1);
  });

  it('drops cached definitions through TezosToolkit.clearContractCache()', async () => {
    const mockRpc = createMockRpc();
    const toolkit = createCachingToolkit(mockRpc);
    const first = await toolkit.contract.at(ADDRESS_1);

    toolkit.clearContractCache();
    const second = await toolkit.wallet.at(ADDRESS_1);

    expect(mockRpc.getContract).toHaveBeenCalledTimes(2);
    expect(second.schema).not.toBe(first.schema);
  });

  it.each([undefined, {}, { cacheContractDefinitions: false }])(
    'reads the definition on every call when config is %j',
    async (config) => {
      const mockRpc = createMockRpc();
      const toolkit = new TezosToolkit(mockRpc as any);
      if (config) toolkit.setProvider({ config });

      await toolkit.contract.at(ADDRESS_1);
      await toolkit.contract.at(ADDRESS_1);

      expect(mockRpc.getContract).toHaveBeenCalledTimes(2);
      expect(mockRpc.getEntrypoints).toHaveBeenCalledTimes(2);
    }
  );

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

    const toolkit = createCachingToolkit(mockRpc);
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

// A script with a view and an event, so every schema kind has something to share.
const RICH_SCRIPT = {
  code: [
    {
      prim: 'parameter',
      args: [
        {
          prim: 'or',
          args: [
            { prim: 'nat', annots: ['%add'] },
            { prim: 'unit', annots: ['%reset'] },
          ],
        },
      ],
    },
    {
      prim: 'storage',
      args: [
        {
          prim: 'pair',
          args: [
            { prim: 'int', annots: ['%counter'] },
            { prim: 'string', annots: ['%label'] },
          ],
        },
      ],
    },
    {
      prim: 'code',
      args: [
        [
          { prim: 'CDR' },
          { prim: 'PUSH', args: [{ prim: 'nat' }, { int: '1' }] },
          { prim: 'EMIT', args: [{ prim: 'nat' }], annots: ['%changed'] },
          { prim: 'NIL', args: [{ prim: 'operation' }] },
          { prim: 'PAIR' },
        ],
      ],
    },
    {
      prim: 'view',
      args: [
        { string: 'current' },
        { prim: 'unit' },
        { prim: 'int' },
        [{ prim: 'CDR' }, { prim: 'CAR' }],
      ],
    },
  ],
  storage: {
    prim: 'Pair',
    args: [{ int: '22' }, { string: 'first' }],
  },
};

const RICH_ENTRYPOINTS = {
  entrypoints: {
    add: { prim: 'nat' },
    reset: { prim: 'unit' },
  },
};

// A real node answers each request with a new object. The default mock hands out one shared object.
function createNodeLikeRpc() {
  const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
  return {
    getRpcUrl: vi.fn().mockReturnValue('https://rpc.example'),
    getContract: vi.fn().mockImplementation(async () => ({ script: copy(RICH_SCRIPT) })),
    getEntrypoints: vi.fn().mockImplementation(async () => copy(RICH_ENTRYPOINTS)),
    getStorage: vi.fn().mockImplementation(async () => copy(RICH_SCRIPT.storage)),
    getChainId: vi.fn().mockResolvedValue('NetXdQprcVkpaWU'),
  };
}

const SKIPPED_KEYS = new Set(['provider', 'storageProvider', 'rpc', 'readProvider']);

// Overwrites every string and number reachable from the value and empties every array.
function wreck(root: unknown): number {
  const seen = new Set<object>();
  let touched = 0;
  const visit = (node: unknown) => {
    if (node === null || typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    const record = node as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (SKIPPED_KEYS.has(key)) continue;
      const value = record[key];
      if (typeof value === 'string') {
        record[key] = `edited ${value}`;
        touched++;
      } else if (typeof value === 'number') {
        record[key] = -1;
        touched++;
      } else {
        visit(value);
      }
    }
    if (Array.isArray(node)) {
      node.length = 0;
      touched++;
    }
  };
  visit(root);
  return touched;
}

// Everything a caller can read from an abstraction, as text.
function describeContract(contract: any): string {
  return JSON.stringify({
    script: contract.script,
    entrypoints: contract.entrypoints,
    storageType: contract.schema.val,
    storageSchema: contract.schema.generateSchema(),
    parameterSchema: contract.parameterSchema.generateSchema(),
    signatures: contract.parameterSchema.ExtractSignatures(),
    views: contract.viewSchema.map((view: any) => ({
      name: view.viewName,
      args: view.viewArgsType,
      returns: view.viewReturnType,
      instructions: view.instructions,
    })),
    events: contract.eventSchema.map((event: any) => ({ tag: event.tag, type: event.type })),
    methods: Object.keys(contract.methodsObject),
    contractViews: Object.keys(contract.contractViews),
  });
}

function wreckContract(contract: any): number {
  return [
    contract.script,
    contract.entrypoints,
    contract.schema,
    contract.parameterSchema,
    contract.viewSchema,
    contract.eventSchema,
  ]
    .map(wreck)
    .reduce((sum, count) => sum + count, 0);
}

describe('Contract definition cache isolation', () => {
  const expected = async () => {
    const toolkit = new TezosToolkit(createNodeLikeRpc() as any);
    return describeContract(await toolkit.contract.at(ADDRESS_1));
  };

  it('sees a view, an event and two entrypoints in the test contract', async () => {
    const toolkit = createCachingToolkit(createNodeLikeRpc());
    const contract = await toolkit.contract.at(ADDRESS_1);
    expect(contract.viewSchema).toHaveLength(1);
    expect(contract.eventSchema).toHaveLength(1);
    expect(Object.keys(contract.methodsObject)).toEqual(['add', 'reset']);
  });

  it('does not let an edit to one of two concurrent first reads reach the other or a later read', async () => {
    const before = await expected();
    const toolkit = createCachingToolkit(createNodeLikeRpc());

    const [fromContract, fromWallet] = await Promise.all([
      toolkit.contract.at(ADDRESS_1),
      toolkit.wallet.at(ADDRESS_1),
    ]);
    expect(wreckContract(fromContract)).toBeGreaterThan(40);

    expect(describeContract(fromWallet)).toBe(before);
    expect(describeContract(await toolkit.wallet.at(ADDRESS_1))).toBe(before);
    expect(describeContract(await toolkit.contract.at(ADDRESS_1))).toBe(before);
  });

  it('does not let an edit to a read served from the cache reach a held or a later read', async () => {
    const before = await expected();
    const toolkit = createCachingToolkit(createNodeLikeRpc());
    await toolkit.contract.at(ADDRESS_1);
    const held = await toolkit.wallet.at(ADDRESS_1);
    const edited = await toolkit.contract.at(ADDRESS_1);

    wreckContract(edited);

    expect(describeContract(held)).toBe(before);
    expect(describeContract(await toolkit.contract.at(ADDRESS_1))).toBe(before);
    expect(describeContract(await toolkit.wallet.at(ADDRESS_1))).toBe(before);
  });

  it('keeps the edited copy working on its own', async () => {
    const toolkit = createCachingToolkit(createNodeLikeRpc());
    const first = await toolkit.contract.at(ADDRESS_1);
    const second = await toolkit.contract.at(ADDRESS_1);
    first.script.code.length = 0;
    expect(second.script.code).toHaveLength(4);
    expect(second.methodsObject.add(1).toTransferParams().parameter).toEqual({
      entrypoint: 'add',
      value: { int: '1' },
    });
  });

  it('does not let an edit to a historical read reach a head read, or the other way round', async () => {
    const before = await expected();
    const toolkit = createCachingToolkit(createNodeLikeRpc());
    await toolkit.contract.at(ADDRESS_1);

    wreckContract(await toolkit.contract.at(ADDRESS_1, undefined, 'BLockHash1'));
    expect(describeContract(await toolkit.contract.at(ADDRESS_1))).toBe(before);

    wreckContract(await toolkit.contract.at(ADDRESS_1));
    expect(describeContract(await toolkit.contract.at(ADDRESS_1, undefined, 'BLockHash1'))).toBe(
      before
    );
  });

  it('does not let an edit to an atExactBlock() read at head reach later reads', async () => {
    const before = await expected();
    const toolkit = createCachingToolkit(createNodeLikeRpc());

    wreckContract(await (toolkit.wallet as any).atExactBlock(ADDRESS_1, undefined, 'head'));

    expect(describeContract(await toolkit.contract.at(ADDRESS_1))).toBe(before);
    expect(describeContract(await toolkit.wallet.at(ADDRESS_1))).toBe(before);
  });

  it('does not keep the objects the node answered with', async () => {
    // A cache in front of the RPC client, or a test double, returns one object again and again.
    const reused = { script: JSON.parse(JSON.stringify(RICH_SCRIPT)) };
    const rpc = createNodeLikeRpc();
    rpc.getContract.mockImplementation(async () => reused);
    const toolkit = createCachingToolkit(rpc);
    const first = await toolkit.contract.at(ADDRESS_1);
    const before = describeContract(first);

    wreck(reused);

    expect(describeContract(await toolkit.contract.at(ADDRESS_1))).toBe(before);
  });

  it('does not share the storage of concurrent first reads', async () => {
    const toolkit = createCachingToolkit(createNodeLikeRpc());
    const [a, b] = await Promise.all([
      toolkit.contract.at(ADDRESS_1),
      toolkit.wallet.at(ADDRESS_1),
    ]);
    (a.script.storage as any).args[0].int = '9999999';
    expect(b.script.storage).toEqual(RICH_SCRIPT.storage);
  });

  it('loads again after concurrent first reads fail together', async () => {
    const rpc = createNodeLikeRpc();
    rpc.getContract.mockRejectedValueOnce(new Error('node unavailable'));
    const toolkit = createCachingToolkit(rpc);

    const results = await Promise.allSettled([
      toolkit.contract.at(ADDRESS_1),
      toolkit.wallet.at(ADDRESS_1),
    ]);
    expect(results.map((result) => result.status)).toEqual(['rejected', 'rejected']);
    expect(rpc.getContract).toHaveBeenCalledTimes(1);

    const contract = await toolkit.contract.at(ADDRESS_1);
    expect(describeContract(contract)).toBe(await expected());
    expect(rpc.getContract).toHaveBeenCalledTimes(2);
  });
});

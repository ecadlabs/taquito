import { EventSchema, ParameterSchema, Schema, ViewSchema } from '@taquito/michelson-encoder';
import { EntrypointsResponse, RpcClientInterface, ScriptedContracts } from '@taquito/rpc';
import { BlockIdentifier, TzReadProvider } from '../read-provider/interface';
import { isNotFoundError, retryOnNotFound } from './not-found-retry';

export interface ContractSchemas {
  readonly schema: Schema;
  readonly parameterSchema: ParameterSchema;
  readonly viewSchema: ViewSchema[];
  readonly eventSchema: EventSchema[];
}

/**
 * The immutable part of a contract as JSON text. Text cannot be edited, so no caller can change
 * what the cache holds, and it takes about a tenth of the memory of the parsed Micheline.
 */
export interface CachedContractDefinition {
  readonly code: string;
  readonly entrypoints: string;
}

/**
 * What concurrent first loads of one contract share. Every caller parses its own copy, because the
 * abstraction exposes script, entrypoints and schemas as mutable objects.
 */
export interface SharedContractDefinition extends CachedContractDefinition {
  readonly storage?: string;
}

export interface LoadedContractDefinition {
  readonly script: ScriptedContracts;
  readonly entrypoints: EntrypointsResponse;
  readonly schemas: ContractSchemas;
}

export function parseContractSchemas(script: ScriptedContracts): ContractSchemas {
  return {
    schema: Schema.fromRPCResponse({ script }),
    parameterSchema: ParameterSchema.fromRPCResponse({ script }),
    viewSchema: ViewSchema.fromRPCResponse({ script }),
    eventSchema: EventSchema.fromRPCResponse({ script }),
  };
}

function toCached(
  script: ScriptedContracts,
  entrypoints: EntrypointsResponse
): CachedContractDefinition {
  return { code: JSON.stringify(script.code), entrypoints: JSON.stringify(entrypoints) };
}

function toShared(
  script: ScriptedContracts,
  entrypoints: EntrypointsResponse
): SharedContractDefinition {
  return { ...toCached(script, entrypoints), storage: JSON.stringify(script.storage) };
}

// The schemas keep references into the script they are parsed from, so each caller gets schemas
// parsed from its own script. Parsing takes about a millisecond for a 300 kB contract.
function forCaller(
  definition: CachedContractDefinition,
  storage: ScriptedContracts['storage']
): LoadedContractDefinition {
  const script: ScriptedContracts = { code: JSON.parse(definition.code), storage };
  return {
    script,
    entrypoints: JSON.parse(definition.entrypoints),
    schemas: parseContractSchemas(script),
  };
}

const DEFAULT_MAX_CACHE_ENTRIES = 256;

export class ContractDefinitionCache {
  // Each read provider and RPC client object gets its own bucket, so an address is enough as
  // the key. Adding the RPC URL would only cause misses when a client reports another node.
  private entries = new WeakMap<
    TzReadProvider,
    WeakMap<RpcClientInterface, Map<string, CachedContractDefinition>>
  >();
  private inflight = new WeakMap<
    TzReadProvider,
    WeakMap<RpcClientInterface, Map<string, Promise<SharedContractDefinition>>>
  >();
  private generation = 0;

  constructor(private readonly maxEntries: number = DEFAULT_MAX_CACHE_ENTRIES) {}

  getGeneration(): number {
    return this.generation;
  }

  private getBucket<V>(
    root: WeakMap<TzReadProvider, WeakMap<RpcClientInterface, Map<string, V>>>,
    rpc: RpcClientInterface,
    readProvider: TzReadProvider,
    create: boolean
  ): Map<string, V> | undefined {
    let byRpc = root.get(readProvider);
    if (!byRpc) {
      if (!create) return undefined;
      byRpc = new WeakMap();
      root.set(readProvider, byRpc);
    }
    let map = byRpc.get(rpc);
    if (!map) {
      if (!create) return undefined;
      map = new Map();
      byRpc.set(rpc, map);
    }
    return map;
  }

  get(
    rpc: RpcClientInterface,
    readProvider: TzReadProvider,
    address: string
  ): CachedContractDefinition | undefined {
    const bucket = this.getBucket(this.entries, rpc, readProvider, false);
    if (!bucket) return undefined;
    const key = address;
    const hit = bucket.get(key);
    if (hit !== undefined) {
      // Refresh LRU recency.
      bucket.delete(key);
      bucket.set(key, hit);
    }
    return hit;
  }

  set(
    rpc: RpcClientInterface,
    readProvider: TzReadProvider,
    address: string,
    definition: CachedContractDefinition,
    expectedGeneration?: number
  ): void {
    if (expectedGeneration !== undefined && expectedGeneration !== this.generation) {
      return;
    }
    const bucket = this.getBucket(this.entries, rpc, readProvider, true)!;
    const key = address;
    if (bucket.has(key)) {
      bucket.delete(key);
    } else if (bucket.size >= this.maxEntries) {
      const oldestKey = bucket.keys().next().value;
      if (oldestKey !== undefined) {
        bucket.delete(oldestKey);
      }
    }
    bucket.set(key, definition);
  }

  getOrLoad(
    rpc: RpcClientInterface,
    readProvider: TzReadProvider,
    address: string,
    loader: () => Promise<SharedContractDefinition>
  ): Promise<SharedContractDefinition> {
    const inflightBucket = this.getBucket(this.inflight, rpc, readProvider, true)!;
    const key = address;
    const existing = inflightBucket.get(key);
    if (existing) {
      return existing;
    }

    const clearGeneration = this.generation;
    const pending = loader()
      .then((loaded) => {
        // Storage changes with every block and is never cached.
        const { code, entrypoints } = loaded;
        this.set(rpc, readProvider, address, { code, entrypoints }, clearGeneration);
        return loaded;
      })
      .finally(() => {
        if (inflightBucket.get(key) === pending) {
          inflightBucket.delete(key);
        }
      });

    inflightBucket.set(key, pending);
    return pending;
  }

  clear(): void {
    this.generation += 1;
    this.entries = new WeakMap();
    this.inflight = new WeakMap();
  }
}

export async function fetchContractState(
  address: string,
  requestedBlock: BlockIdentifier,
  rpc: RpcClientInterface,
  readProvider: TzReadProvider
): Promise<{ script: ScriptedContracts; entrypoints: EntrypointsResponse }> {
  const [script, entrypoints] = await Promise.all([
    readProvider.getScript(address, requestedBlock),
    requestedBlock === 'head'
      ? readProvider.getEntrypoints(address)
      : rpc.getEntrypoints(address, { block: String(requestedBlock) }),
  ]);

  return { script, entrypoints };
}

export async function loadContractDefinitionForAt(
  address: string,
  block: BlockIdentifier,
  rpc: RpcClientInterface,
  readProvider: TzReadProvider,
  cache: ContractDefinitionCache,
  useCache: boolean
): Promise<LoadedContractDefinition> {
  const loadWithFallback = async (): Promise<{
    script: ScriptedContracts;
    entrypoints: EntrypointsResponse;
  }> => {
    try {
      return await fetchContractState(address, block, rpc, readProvider);
    } catch (error) {
      // Rolling nodes occasionally 404 a just-originated contract at the exact inclusion level
      // even after confirmation. Retry at head so the abstraction resolves once the index catches up.
      if (block !== 'head' && isNotFoundError(error)) {
        return retryOnNotFound(() => fetchContractState(address, 'head', rpc, readProvider));
      }
      throw error;
    }
  };

  // Only head reads use the cache, so code and storage always come from the same block.
  // A script read at an older block may predate a protocol migration that rewrote it.
  if (!useCache || block !== 'head') {
    const { script, entrypoints } = await loadWithFallback();
    return { script, entrypoints, schemas: parseContractSchemas(script) };
  }

  const cached = cache.get(rpc, readProvider, address);
  if (cached) {
    const storage = await readProvider.getStorage(address, 'head');
    return forCaller(cached, storage);
  }

  const shared = await cache.getOrLoad(rpc, readProvider, address, async () => {
    const { script, entrypoints } = await loadWithFallback();
    return toShared(script, entrypoints);
  });
  return forCaller(shared, shared.storage === undefined ? undefined : JSON.parse(shared.storage));
}

export async function loadContractDefinitionForExactBlock(
  address: string,
  block: BlockIdentifier,
  rpc: RpcClientInterface,
  readProvider: TzReadProvider,
  cache: ContractDefinitionCache,
  useCache: boolean
): Promise<LoadedContractDefinition> {
  const cacheable = useCache && block === 'head';
  if (cacheable) {
    const cached = cache.get(rpc, readProvider, address);
    if (cached) {
      const storage = await readProvider.getStorage(address, block);
      return forCaller(cached, storage);
    }
  }

  const clearGeneration = cache.getGeneration();
  const [script, entrypoints] = await Promise.all([
    readProvider.getScript(address, block),
    rpc.getEntrypoints(address, { block: String(block) }),
  ]);

  if (cacheable) {
    // The caller keeps the objects the node returned. The cache keeps only their text.
    cache.set(rpc, readProvider, address, toCached(script, entrypoints), clearGeneration);
  }

  return { script, entrypoints, schemas: parseContractSchemas(script) };
}

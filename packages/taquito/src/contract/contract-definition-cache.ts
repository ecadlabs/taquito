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

export interface CachedContractDefinition {
  readonly code: ScriptedContracts['code'];
  readonly entrypoints: EntrypointsResponse;
  readonly schemas: ContractSchemas;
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

// The public contract exposes mutable Micheline. Never hand a caller the cache's
// copy, even on a cold load shared by concurrent contract and wallet requests.
function forCaller({
  script,
  entrypoints,
  schemas,
}: LoadedContractDefinition): LoadedContractDefinition {
  return {
    script: { ...script, code: structuredClone(script.code) },
    entrypoints: structuredClone(entrypoints),
    schemas,
  };
}

const DEFAULT_MAX_CACHE_ENTRIES = 256;

export class ContractDefinitionCache {
  private entries = new WeakMap<
    TzReadProvider,
    WeakMap<RpcClientInterface, Map<string, CachedContractDefinition>>
  >();
  private inflight = new WeakMap<
    TzReadProvider,
    WeakMap<RpcClientInterface, Map<string, Promise<LoadedContractDefinition>>>
  >();
  private generation = 0;

  constructor(private readonly maxEntries: number = DEFAULT_MAX_CACHE_ENTRIES) {}

  getGeneration(): number {
    return this.generation;
  }

  private getKey(rpc: RpcClientInterface, address: string): string {
    const rpcUrl = typeof rpc.getRpcUrl === 'function' ? rpc.getRpcUrl() : '';
    return `${rpcUrl}\0${address}`;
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
    const key = this.getKey(rpc, address);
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
    const key = this.getKey(rpc, address);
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
    loader: () => Promise<LoadedContractDefinition>
  ): Promise<LoadedContractDefinition> {
    const inflightBucket = this.getBucket(this.inflight, rpc, readProvider, true)!;
    const key = this.getKey(rpc, address);
    const existing = inflightBucket.get(key);
    if (existing) {
      return existing;
    }

    const clearGeneration = this.generation;
    const pending = loader()
      .then((loaded) => {
        this.set(
          rpc,
          readProvider,
          address,
          {
            code: loaded.script.code,
            entrypoints: loaded.entrypoints,
            schemas: loaded.schemas,
          },
          clearGeneration
        );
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
  const loadWithFallback = async (): Promise<LoadedContractDefinition> => {
    let contractState: { script: ScriptedContracts; entrypoints: EntrypointsResponse };
    try {
      contractState = await fetchContractState(address, block, rpc, readProvider);
    } catch (error) {
      // Rolling nodes occasionally 404 a just-originated contract at the exact inclusion level
      // even after confirmation. Retry at head so the abstraction resolves once the index catches up.
      if (block !== 'head' && isNotFoundError(error)) {
        contractState = await retryOnNotFound(() =>
          fetchContractState(address, 'head', rpc, readProvider)
        );
      } else {
        throw error;
      }
    }
    return {
      script: contractState.script,
      entrypoints: contractState.entrypoints,
      schemas: parseContractSchemas(contractState.script),
    };
  };

  if (!useCache) {
    return loadWithFallback();
  }

  const cached = cache.get(rpc, readProvider, address);
  if (cached) {
    let storage;
    try {
      storage = await readProvider.getStorage(address, block);
    } catch (error) {
      if (block !== 'head' && isNotFoundError(error)) {
        storage = await retryOnNotFound(() => readProvider.getStorage(address, 'head'));
      } else {
        throw error;
      }
    }
    return {
      script: { code: structuredClone(cached.code), storage },
      entrypoints: structuredClone(cached.entrypoints),
      schemas: cached.schemas,
    };
  }

  if (block === 'head') {
    return forCaller(await cache.getOrLoad(rpc, readProvider, address, loadWithFallback));
  }

  const clearGeneration = cache.getGeneration();
  const loaded = await loadWithFallback();
  cache.set(
    rpc,
    readProvider,
    address,
    {
      code: loaded.script.code,
      entrypoints: loaded.entrypoints,
      schemas: loaded.schemas,
    },
    clearGeneration
  );
  return forCaller(loaded);
}

export async function loadContractDefinitionForExactBlock(
  address: string,
  block: BlockIdentifier,
  rpc: RpcClientInterface,
  readProvider: TzReadProvider,
  cache: ContractDefinitionCache,
  useCache: boolean
): Promise<LoadedContractDefinition> {
  if (useCache) {
    const cached = cache.get(rpc, readProvider, address);
    if (cached) {
      const storage = await readProvider.getStorage(address, block);
      return {
        script: { code: structuredClone(cached.code), storage },
        entrypoints: structuredClone(cached.entrypoints),
        schemas: cached.schemas,
      };
    }
  }

  const clearGeneration = cache.getGeneration();
  const [script, entrypoints] = await Promise.all([
    readProvider.getScript(address, block),
    rpc.getEntrypoints(address, { block: String(block) }),
  ]);

  const loaded: LoadedContractDefinition = {
    script,
    entrypoints,
    schemas: parseContractSchemas(script),
  };

  if (useCache) {
    cache.set(
      rpc,
      readProvider,
      address,
      {
        code: loaded.script.code,
        entrypoints: loaded.entrypoints,
        schemas: loaded.schemas,
      },
      clearGeneration
    );
    return forCaller(loaded);
  }

  return loaded;
}

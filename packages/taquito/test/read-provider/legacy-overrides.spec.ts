import {
  BlockHeaderResponse,
  BlockResponse,
  ContractResponse,
  RpcClient,
  RpcClientCache,
} from '@taquito/rpc';
import { HttpBackend, HttpRequestOptions } from '@taquito/http-utils';
import { RpcReadAdapter } from '../../src/read-provider/rpc-read-adapter';

const tz1 = 'tz1VSUr8wwNhLAzempoch5d6hLRiTh8Cjcjb';
const blockHash = 'BLockGenesisGenesisGenesisGenesisGenesisf79b5d1CoW2';

// Answers what the node would; the overrides below answer differently so a test can tell them apart.
class NodeBackend extends HttpBackend {
  readonly paths: string[] = [];
  async createRequest<T>({ url }: HttpRequestOptions): Promise<T> {
    const path = url.replace(/^.*\/blocks\/[^/]+\//, '');
    this.paths.push(path);
    const responses: Record<string, unknown> = {
      [`context/contracts/${tz1}/counter`]: '78',
      'header/shell': { level: 17, timestamp: 'node', predecessor: blockHash },
      operation_hashes: [['opNode']],
      hash: blockHash,
    };
    return responses[path] as T;
  }
}

class LegacyRpc extends RpcClient {
  async getContract(): Promise<ContractResponse> {
    return { balance: '0', counter: '77' } as ContractResponse;
  }
  async getBlockHeader(): Promise<BlockHeaderResponse> {
    return { level: 16, timestamp: 'override' } as BlockHeaderResponse;
  }
  async getBlock(): Promise<BlockResponse> {
    return {
      hash: blockHash,
      header: { level: 16, predecessor: blockHash },
      operations: [[{ hash: 'opOverride' }]],
    } as unknown as BlockResponse;
  }
}

describe('RpcReadAdapter with clients that override legacy reads', () => {
  let backend: NodeBackend;
  beforeEach(() => {
    backend = new NodeBackend();
  });

  async function reads(adapter: RpcReadAdapter) {
    return {
      counter: await adapter.getCounter(tz1, 'head'),
      level: await adapter.getBlockLevel('head'),
      timestamp: await adapter.getBlockTimestamp('head'),
      operationHashes: (await adapter.getBlockConfirmationSummary(blockHash)).operationHashes,
    };
  }

  const overridden = {
    counter: '77',
    level: 16,
    timestamp: 'override',
    operationHashes: [['opOverride']],
  };
  const fromNode = { counter: '78', level: 17, timestamp: 'node', operationHashes: [['opNode']] };

  it('keeps the overrides of an RpcClient subclass', async () => {
    expect(await reads(new RpcReadAdapter(new LegacyRpc('http://node', 'main', backend)))).toEqual(
      overridden
    );
    expect(backend.paths).toEqual([]);
  });

  it('keeps methods replaced on an RpcClient instance', async () => {
    const rpc = new RpcClient('http://node', 'main', backend);
    const legacy = new LegacyRpc('http://node', 'main', backend);
    rpc.getContract = legacy.getContract;
    rpc.getBlockHeader = legacy.getBlockHeader;
    rpc.getBlock = legacy.getBlock;
    expect(await reads(new RpcReadAdapter(rpc))).toEqual(overridden);
  });

  it('keeps the overrides behind RpcClientCache', async () => {
    const cache = new RpcClientCache(new LegacyRpc('http://node', 'main', backend));
    expect(await reads(new RpcReadAdapter(cache))).toEqual(overridden);
  });

  it('uses the narrow reads of an unmodified RpcClient', async () => {
    expect(await reads(new RpcReadAdapter(new RpcClient('http://node', 'main', backend)))).toEqual(
      fromNode
    );
    expect(backend.paths).toContain('header/shell');
    expect(backend.paths).toContain('operation_hashes');
  });

  it('keeps an override of only getBlockHeaderShell for a block relative to a hash', async () => {
    class ShellRpc extends RpcClient {
      async getBlockHeaderShell() {
        return { level: 15, timestamp: 'shell-override', predecessor: blockHash } as never;
      }
    }
    const adapter = new RpcReadAdapter(new ShellRpc('http://node', 'main', backend));
    for (const block of [blockHash, `${blockHash}~2`]) {
      expect((await adapter.getBlockConfirmationSummary(block as never)).header.level).toBe(15);
    }
  });

  it('uses the narrow reads when a subclass overrides them too', async () => {
    class BothRpc extends LegacyRpc {
      async getCounter() {
        return '90';
      }
    }
    const adapter = new RpcReadAdapter(new BothRpc('http://node', 'main', backend));
    expect(await adapter.getCounter(tz1, 'head')).toBe('90');
  });
});

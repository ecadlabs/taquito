import {
  BlockHeaderResponse,
  BlockResponse,
  ContractResponse,
  RpcClient,
  RpcClientCache,
} from '../src/taquito-rpc';

const tz1 = 'tz1VSUr8wwNhLAzempoch5d6hLRiTh8Cjcjb';

describe('RpcClientCache with a client that overrides legacy reads', () => {
  class LegacyRpc extends RpcClient {
    async getContract(): Promise<ContractResponse> {
      return { balance: '0', counter: '77' } as ContractResponse;
    }
    async getBlockHeader(): Promise<BlockHeaderResponse> {
      return { level: 16, timestamp: 'override' } as BlockHeaderResponse;
    }
    async getBlock(): Promise<BlockResponse> {
      return { operations: [[{ hash: 'opOverride' }]] } as unknown as BlockResponse;
    }
  }
  const request = vi.fn(async () => {
    throw new Error('the override should answer');
  });
  const cache = new RpcClientCache(
    new LegacyRpc('http://node', 'main', { createRequest: request } as never)
  );

  afterAll(() => cache.deleteAllCachedData());

  it('derives the counter from the overridden getContract', async () => {
    await expect(cache.getCounter(tz1)).resolves.toBe('77');
  });

  it('derives the shell header from the overridden getBlockHeader', async () => {
    await expect(cache.getBlockHeaderShell()).resolves.toMatchObject({ level: 16 });
  });

  it('derives operation hashes from the overridden getBlock', async () => {
    await expect(cache.getOperationHashes()).resolves.toEqual([['opOverride']]);
    expect(request).not.toHaveBeenCalled();
  });
});

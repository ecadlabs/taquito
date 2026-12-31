import { RpcClientCache, RpcClientInterface } from '../src/taquito-rpc';

describe('RpcClientCache.getAllCachedData', () => {
  let calls: number;
  let cache: RpcClientCache;

  beforeEach(() => {
    calls = 0;
    const client = {
      getRpcUrl: () => 'http://node',
      getBlockHash: async () => String(++calls),
    } as unknown as RpcClientInterface;
    cache = new RpcClientCache(client, 60000);
  });

  afterEach(() => cache.deleteAllCachedData());

  it('shows entries added after the object was obtained', async () => {
    await cache.getBlockHash({ block: 'head~1' });
    const data = cache.getAllCachedData();
    await cache.getBlockHash({ block: 'head~2' });
    expect(Object.keys(data)).toHaveLength(2);
  });

  it('removes an entry from the cache when it is deleted from the object', async () => {
    await cache.getBlockHash({ block: 'head~1' });
    const data = cache.getAllCachedData();
    const [key] = Object.keys(data);
    expect(key in data).toBe(true);
    delete data[key];
    expect(key in data).toBe(false);
    await expect(cache.getBlockHash({ block: 'head~1' })).resolves.toBe('2');
    expect(calls).toBe(2);
  });

  it('exposes each entry with its response', async () => {
    await cache.getBlockHash({ block: 'head~1' });
    const entries = Object.values(cache.getAllCachedData());
    expect(entries).toHaveLength(1);
    await expect(entries[0].response).resolves.toBe('1');
  });
});

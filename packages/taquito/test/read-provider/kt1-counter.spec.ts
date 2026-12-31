import { HttpResponseError, HttpRequestOptions, HttpBackend } from '@taquito/http-utils';
import { RpcClient } from '@taquito/rpc';
import { RpcReadAdapter } from '../../src/read-provider/rpc-read-adapter';

const KT1 = 'KT1RJ6PbjHpwc3M5rw5s2Nbmefwbuwbdxton';
const tz1 = 'tz1VSUr8wwNhLAzempoch5d6hLRiTh8Cjcjb';

// Answers like Octez: /counter exists only for implicit accounts.
class NodeBackend extends HttpBackend {
  readonly paths: string[] = [];
  async createRequest<T>({ url }: HttpRequestOptions): Promise<T> {
    const path = url.replace(/^.*\/blocks\/[^/]+\//, '');
    this.paths.push(path);
    if (path === `context/contracts/${KT1}/counter`) {
      throw new HttpResponseError('Http error response: (404)', 404, 'Not Found', '', url);
    }
    if (path === `context/contracts/${KT1}`) return { balance: '0', script: {} } as T;
    if (path === `context/contracts/${tz1}/counter`) return '41' as T;
    throw new Error(`Unexpected request ${path}`);
  }
}

describe('RpcReadAdapter.getCounter', () => {
  it('returns "0" for an originated contract, as in 25.2.0', async () => {
    const backend = new NodeBackend();
    const adapter = new RpcReadAdapter(new RpcClient('http://node', 'main', backend));
    await expect(adapter.getCounter(KT1, 'head')).resolves.toBe('0');
    expect(backend.paths).toEqual([`context/contracts/${KT1}`]);
  });

  it('reads the counter route for an implicit account', async () => {
    const backend = new NodeBackend();
    const adapter = new RpcReadAdapter(new RpcClient('http://node', 'main', backend));
    await expect(adapter.getCounter(tz1, 'head')).resolves.toBe('41');
    expect(backend.paths).toEqual([`context/contracts/${tz1}/counter`]);
  });
});

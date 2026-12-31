import { HttpResponseError } from '@taquito/http-utils';
import { RpcClient } from '@taquito/rpc';
import { Schema } from '@taquito/michelson-encoder';
import { packDataBytes, MichelsonData, MichelsonType } from '@taquito/michel-codec';
import { Context } from '../../src/context';
import { BigMapAbstraction } from '../../src/contract/big-map';
import { RpcContractProvider } from '../../src/contract/rpc-contract-provider';

describe('default packer with invalid big-map keys', () => {
  let rpc: RpcClient;
  let context: Context;

  beforeEach(() => {
    rpc = new RpcClient('http://localhost:0');
    // As Octez: pack_data typechecks the value and answers 500 when it does not fit the type.
    vi.spyOn(rpc, 'packData').mockImplementation(async ({ data, type }) => {
      const value = data as { int?: string; string?: string };
      if (
        value.int?.startsWith('-') ||
        (value.string !== undefined && /[^\x20-\x7e]/.test(value.string))
      ) {
        throw new HttpResponseError(
          'Http error response: (500)',
          500,
          'Internal Server Error',
          '[]',
          'pack_data'
        );
      }
      return {
        packed: packDataBytes(data as MichelsonData, type as MichelsonType).bytes,
        gas: '1',
      };
    });
    vi.spyOn(rpc, 'getBigMapExpr').mockRejectedValue(
      new HttpResponseError('Http error response: (404)', 404, 'Not Found', '', 'big_map')
    );
    context = new Context(rpc);
  });

  const get = (keyType: string, key: unknown) =>
    new BigMapAbstraction(
      1 as never,
      new Schema({ prim: 'big_map', args: [{ prim: keyType }, { prim: 'int' }] }),
      context.contract as RpcContractProvider
    ).get(key as string);

  it('rejects a negative nat key, as the node did in 25.2.0', async () => {
    await expect(get('nat', -1)).rejects.toMatchObject({ status: 500 });
  });

  it('rejects a string key with non-ASCII characters, as the node did in 25.2.0', async () => {
    await expect(get('string', 'é')).rejects.toMatchObject({ status: 500 });
  });

  it('packs a valid key locally', async () => {
    await expect(get('nat', 1)).resolves.toBeUndefined();
    await expect(get('string', 'abc')).resolves.toBeUndefined();
    expect(rpc.packData).not.toHaveBeenCalled();
  });
});

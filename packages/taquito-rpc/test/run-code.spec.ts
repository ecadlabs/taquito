import { expect, expectTypeOf, it, vi } from 'vitest';
import { HttpBackend } from '@taquito/http-utils';
import { OpKind, RpcClient } from '../src/taquito-rpc';
import type { InternalOperationResult, RPCRunCodeParam, RunCodeResult } from '../src/taquito-rpc';

const params: RPCRunCodeParam = {
  script: [],
  storage: { int: '1' },
  input: { prim: 'Unit' },
  amount: '0',
  chain_id: 'NetXsqzbfFenSTS',
};

const transferResponse = {
  storage: { int: '1' },
  operations: [
    {
      source: 'KT1BEqzeocNCLS53KxLiZZJAZQEU5YsvgsAN',
      nonce: 0,
      kind: OpKind.TRANSACTION,
      amount: '0',
      destination: 'tz1burnburnburnburnburnburnburjAYjjX',
    },
  ],
} satisfies RunCodeResult;

const responses = {
  omitted: transferResponse,
  empty: { ...transferResponse, lazy_storage_diff: [] },
  mixed: {
    ...transferResponse,
    lazy_storage_diff: [
      { kind: 'big_map', id: '0', diff: { action: 'update', updates: [] } },
      { kind: 'sapling_state', id: '1', diff: { action: 'alloc', memo_size: 8 } },
    ],
  },
} satisfies Record<string, RunCodeResult>;

it.each(Object.entries(responses))(
  'returns the response with %s lazy storage diffs',
  async (_, response) => {
    const backend = new HttpBackend();
    const request = vi.spyOn(backend, 'createRequest').mockResolvedValueOnce(response);
    const client = new RpcClient('https://rpc.invalid', undefined, backend);

    const result = await client.runCode(params);
    expect(result).toBe(response);
    expect(request).toHaveBeenCalledExactlyOnceWith(
      {
        url: 'https://rpc.invalid/chains/main/blocks/head/helpers/scripts/run_code',
        method: 'POST',
      },
      params
    );

    expectTypeOf<RunCodeResult['operations'][number]>().not.toHaveProperty('result');
    expectTypeOf<InternalOperationResult>().toMatchTypeOf<{
      result: InternalOperationResult['result'];
    }>();
  }
);

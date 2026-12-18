import { Signer } from '@taquito/core';
import BigNumber from 'bignumber.js';
import { Context } from '../../src/context';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe('independent reads start together', () => {
  const source = 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM';
  const destination = 'tz1QZ6KY7d3BuZDT1d19dUxoQrtFPN2QJ3hn';
  const constants = {
    hard_gas_limit_per_operation: new BigNumber(1040000),
    hard_gas_limit_per_block: new BigNumber(5200000),
    hard_storage_limit_per_operation: new BigNumber(60000),
    cost_per_byte: new BigNumber(250),
    smart_rollup_origination_size: 6314,
  };
  let context: Context;
  let started: string[];
  let gate: ReturnType<typeof deferred<void>>;

  // Each read records that it started and completes only when the gate opens.
  const held =
    <T>(name: string, value: T | (() => T)) =>
    async () => {
      started.push(name);
      await gate.promise;
      return typeof value === 'function' ? (value as () => T)() : value;
    };

  beforeEach(() => {
    started = [];
    gate = deferred<void>();
    context = new Context('http://example.test', {
      publicKeyHash: async () => source,
      publicKey: async () => 'edpkvGfYw3LyB1UcCahKQk4rF2tvbMUk8GFiTuMjL75uGXrpvKXhjn',
      secretKey: vi.fn<Signer['secretKey']>(),
      sign: vi.fn<Signer['sign']>(),
    });
    const read = context.readProvider;
    vi.spyOn(read, 'getProtocolConstants').mockImplementation(held('constants', constants));
    vi.spyOn(read, 'isAccountRevealed').mockImplementation(held('manager key', true));
    vi.spyOn(read, 'getBlockHash').mockImplementation(held('branch', 'BLockHash'));
    vi.spyOn(read, 'getNextProtocol').mockImplementation(held('protocol', 'PtProtocol'));
    vi.spyOn(read, 'getCounter').mockImplementation(held('counter', '155'));
  });

  it('prepares a transfer from head reads that run together', async () => {
    const prepared = context.prepare.transaction({ to: destination, amount: 1 });

    await vi.waitFor(() => expect(started).toHaveLength(5));
    gate.resolve();

    await expect(prepared).resolves.toMatchObject({
      counter: 155,
      opOb: { branch: 'BLockHash', protocol: 'PtProtocol' },
    });
  });

  it('reports the failure of the earliest read when several fail', async () => {
    const constantsError = new Error('constants unavailable');
    vi.mocked(context.readProvider.getProtocolConstants).mockImplementation(async () => {
      await gate.promise;
      throw constantsError;
    });
    vi.mocked(context.readProvider.getCounter).mockRejectedValue(new Error('counter unavailable'));

    const prepared = context.prepare.transaction({ to: destination, amount: 1 });
    gate.resolve();

    await expect(prepared).rejects.toBe(constantsError);
  });

  it('estimates with the fee filter, chain id and forge started together', async () => {
    gate.resolve();
    const estimateGate = deferred<void>();
    const heldForEstimate =
      <T>(name: string, value: T) =>
      async () => {
        started.push(name);
        await estimateGate.promise;
        return value;
      };
    vi.spyOn(context.rpc, 'getMempoolFilter').mockImplementation(heldForEstimate('fee filter', {}));
    vi.spyOn(context.readProvider, 'getChainId').mockImplementation(
      heldForEstimate('chain id', 'NetXChainId')
    );
    context.forger = { forge: vi.fn(heldForEstimate('forge', '00'.repeat(150))) };
    const stop = new Error('stop before simulation');
    vi.spyOn(context.rpc, 'simulateOperation').mockRejectedValue(stop);

    const estimate = context.estimate.transfer({ to: destination, amount: 1 });

    await vi.waitFor(() =>
      expect(started).toEqual(expect.arrayContaining(['fee filter', 'chain id', 'forge']))
    );
    estimateGate.resolve();
    await expect(estimate).rejects.toBe(stop);
  });
});

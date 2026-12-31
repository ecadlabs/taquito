import { BlockResponse, RpcClient } from '@taquito/rpc';
import { b58Encode, PrefixV2 } from '@taquito/utils';
import { Context } from '../../src/context';
import { Operation } from '../../src/operations/operations';
import { PollingSubscribeProvider } from '../../src/subscribe/polling-subcribe-provider';
import { SubscribeProvider, Subscription } from '../../src/subscribe/interface';
import { blockResponse } from '../read-provider/data';

const operationHash = 'ood2Y1FLHH9izvYghVcDGGAkvJFo1CgSEjPfWvGsaz3qypCmeUj';
const branchHash = blockResponse.hash;

function blockHash(level: number): string {
  if (level === 100) return branchHash;
  const bytes = new Uint8Array(32);
  bytes[31] = level;
  return b58Encode(bytes, PrefixV2.BlockHash);
}

const inclusion: BlockResponse = {
  ...blockResponse,
  hash: blockHash(101),
  header: { ...blockResponse.header, level: 101, predecessor: branchHash },
  operations: [
    [],
    [],
    [],
    [
      {
        protocol: blockResponse.protocol,
        chain_id: blockResponse.chain_id,
        hash: operationHash,
        branch: branchHash,
        contents: [],
      },
    ],
  ],
};

function subscription<T>(value: T): Subscription<T> {
  const handlers: Array<(data: T) => void> = [];
  setTimeout(() => handlers.forEach((handler) => handler(value)), 10);
  return {
    on: (type: string, handler: (data: T) => void) => {
      if (type === 'data') handlers.push(handler);
    },
    off: () => undefined,
    close: () => undefined,
  } as Subscription<T>;
}

describe('Operation head stream', () => {
  let rpc: RpcClient;
  let context: Context;

  beforeEach(() => {
    vi.useFakeTimers();
    rpc = new RpcClient('http://localhost:0');
    vi.spyOn(rpc, 'getBlock').mockResolvedValue(inclusion);
    vi.spyOn(rpc, 'getBlockHash').mockResolvedValue(inclusion.hash);
    vi.spyOn(rpc, 'getBlockHeaderShell').mockResolvedValue({
      ...inclusion.header,
      timestamp: String(inclusion.header.timestamp),
    });
    vi.spyOn(rpc, 'getOperationHashes').mockResolvedValue(
      inclusion.operations.map((pass) => pass.map((op) => op.hash))
    );
    context = new Context(rpc);
  });

  afterEach(async () => {
    await vi.advanceTimersByTimeAsync(10000);
    vi.clearAllTimers();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const createOperation = () =>
    new Operation(
      operationHash,
      { opbytes: '', opOb: { branch: branchHash, contents: [] }, counter: 0 },
      [],
      context
    );

  it('confirms with a custom stream that only delivers blocks', async () => {
    // Written for 25.2.0, which watched heads through subscribeBlock only.
    const stream: SubscribeProvider = {
      subscribeBlock: () => subscription(inclusion),
      subscribe: () => {
        throw new Error('subscribe is not implemented by this provider');
      },
      subscribeOperation: () => {
        throw new Error('not implemented');
      },
      subscribeEvent: () => {
        throw new Error('not implemented');
      },
    };
    context.stream = stream;
    const confirmation = createOperation().confirmation(1, 5);
    await vi.advanceTimersByTimeAsync(20);
    await expect(confirmation).resolves.toBe(101);
  });

  it('uses the blocks of a polling stream subclass that overrides subscribeBlock', async () => {
    const delivered = vi.fn();
    class FilteringStream extends PollingSubscribeProvider {
      subscribeBlock(filter: 'head') {
        delivered();
        return super.subscribeBlock(filter);
      }
    }
    context.stream = new FilteringStream(context, { pollingIntervalMilliseconds: 100 });
    const confirmation = createOperation().confirmation(1, 5);
    await vi.advanceTimersByTimeAsync(100);
    await expect(confirmation).resolves.toBe(101);
    expect(delivered).toHaveBeenCalled();
  });

  it('reads heads as full blocks with the polling stream, as 25.2.0 did', async () => {
    context.stream = new PollingSubscribeProvider(context, { pollingIntervalMilliseconds: 100 });
    const confirmation = createOperation().confirmation(1, 5);
    await vi.advanceTimersByTimeAsync(100);
    await expect(confirmation).resolves.toBe(101);
    expect(rpc.getBlock).toHaveBeenCalledWith({ block: inclusion.hash });
    // The head already holds the operation, so no summary is read for it.
    expect(rpc.getOperationHashes).not.toHaveBeenCalled();
  });
});

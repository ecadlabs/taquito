import { BlockResponse, RpcClient } from '@taquito/rpc';
import { b58Encode, PrefixV2 } from '@taquito/utils';
import { firstValueFrom } from 'rxjs';
import { Context } from '../../src/context';
import { Operation } from '../../src/operations/operations';
import { PollingSubscribeProvider } from '../../src/subscribe/polling-subcribe-provider';
import { blockResponse } from '../read-provider/data';

const operationHash = 'ood2Y1FLHH9izvYghVcDGGAkvJFo1CgSEjPfWvGsaz3qypCmeUj';
const branchHash = blockResponse.hash;
const timeoutSeconds = 30;

function blockHash(level: number): string {
  if (level === 100) return branchHash;
  const bytes = new Uint8Array(32);
  bytes[31] = level;
  return b58Encode(bytes, PrefixV2.BlockHash);
}

function makeBlock(level: number, includesOperation = false): BlockResponse {
  return {
    ...blockResponse,
    hash: blockHash(level),
    header: { ...blockResponse.header, level, predecessor: blockHash(level - 1) },
    operations: [
      [],
      [],
      [],
      includesOperation
        ? [
            {
              protocol: blockResponse.protocol,
              chain_id: blockResponse.chain_id,
              hash: operationHash,
              branch: branchHash,
              contents: [],
            },
          ]
        : [],
    ],
  };
}

// An extension written against 25.2.0, where the protected inclusion API gave a full block.
class Receipt extends Operation {
  inclusionBlock(): Promise<BlockResponse> {
    return this.getInclusionBlock();
  }
  includedBlock(): Promise<BlockResponse> {
    return firstValueFrom(this._includedInBlock);
  }
}

describe('Operation protected inclusion block', () => {
  let context: Context;
  let rpc: RpcClient;
  let blocks: BlockResponse[];
  let head: BlockResponse;

  beforeEach(() => {
    vi.useFakeTimers();
    blocks = [makeBlock(100), makeBlock(101, true), makeBlock(102)];
    head = blocks[1];
    rpc = new RpcClient('http://localhost:0');
    const find = (identifier = 'head'): BlockResponse => {
      const [id, offset] = identifier.split('~');
      let block = id === 'head' ? head : blocks.find((b) => b.hash === id);
      for (let n = 0; block && n < Number(offset ?? 0); n++) {
        const predecessor: string = block.header.predecessor;
        block = blocks.find((b) => b.hash === predecessor);
      }
      if (!block) throw new Error(`Unexpected block requested: ${identifier}`);
      return block;
    };
    vi.spyOn(rpc, 'getBlock').mockImplementation(async ({ block } = {}) => find(block));
    vi.spyOn(rpc, 'getBlockHash').mockImplementation(async ({ block } = {}) => find(block).hash);
    vi.spyOn(rpc, 'getBlockHeader').mockImplementation(async ({ block } = {}) => ({
      ...find(block).header,
      hash: find(block).hash,
      protocol: find(block).protocol,
      chain_id: find(block).chain_id,
    }));
    vi.spyOn(rpc, 'getBlockHeaderShell').mockImplementation(async ({ block } = {}) => {
      const { level, proto, predecessor, timestamp, validation_pass, operations_hash, fitness } =
        find(block).header;
      return {
        level,
        proto,
        predecessor,
        timestamp: String(timestamp),
        validation_pass,
        operations_hash,
        fitness,
        context: find(block).header.context,
      };
    });
    vi.spyOn(rpc, 'getOperationHashes').mockImplementation(async ({ block } = {}) =>
      find(block).operations.map((pass) => pass.map((op) => op.hash))
    );
    context = new Context(rpc);
    context.config = { ...context.config, confirmationPollingTimeoutSecond: timeoutSeconds };
    context.stream = new PollingSubscribeProvider(context, { pollingIntervalMilliseconds: 100 });
  });

  afterEach(async () => {
    await vi.advanceTimersByTimeAsync(timeoutSeconds * 1000);
    vi.clearAllTimers();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const createReceipt = () =>
    new Receipt(
      operationHash,
      { opbytes: '', opOb: { branch: branchHash, contents: [] }, counter: 0 },
      [],
      context
    );

  async function confirm(receipt: Receipt) {
    const confirmation = receipt.confirmation(1);
    await vi.advanceTimersByTimeAsync(100);
    await expect(confirmation).resolves.toBe(101);
  }

  const fullBlockReads = () =>
    vi.mocked(rpc.getBlock).mock.calls.map(([options]) => options?.block);

  it('gives subclasses the full inclusion block from getInclusionBlock', async () => {
    // The inclusion block is the head, which the stream delivered as a full block.
    const receipt = createReceipt();
    await confirm(receipt);
    const reads = fullBlockReads();
    expect(reads).toEqual([blocks[1].hash]);

    const block = await receipt.inclusionBlock();
    expect(block.hash).toBe(blocks[1].hash);
    expect(block.metadata).toEqual(blocks[1].metadata);
    expect(block.operations[3].map((op) => op.hash)).toEqual([operationHash]);
    expect(fullBlockReads()).toEqual(reads);
  });

  it('reads the full inclusion block once when a skipped level included the operation', async () => {
    // The first head is past the inclusion level, which polling reads as a summary.
    head = blocks[2];
    const receipt = createReceipt();
    await confirm(receipt);
    expect(fullBlockReads()).toEqual([blocks[2].hash]);

    const block = await receipt.inclusionBlock();
    expect(block.hash).toBe(blocks[1].hash);
    expect(block.metadata).toEqual(blocks[1].metadata);
    expect(block.operations[3].map((op) => op.hash)).toEqual([operationHash]);
    await receipt.inclusionBlock();
    expect(fullBlockReads()).toEqual([blocks[2].hash, blocks[1].hash]);
  });

  it('emits the full inclusion block on _includedInBlock', async () => {
    const receipt = createReceipt();
    await confirm(receipt);

    const block = await receipt.includedBlock();
    expect(block.hash).toBe(blocks[1].hash);
    expect(block.operations[3].map((op) => op.hash)).toEqual([operationHash]);
  });

  it('reads only the heads as full blocks while polling when no subclass asks for one', async () => {
    head = blocks[2];
    const receipt = createReceipt();
    await confirm(receipt);
    await vi.advanceTimersByTimeAsync(300);
    // The inclusion block at level 101 was a skipped level and stays a summary.
    expect(fullBlockReads()).toEqual([blocks[2].hash]);
    expect(rpc.getOperationHashes).toHaveBeenCalled();
  });

  it('returns a full block from a read provider without summaries without another read', async () => {
    const readProvider = context.readProvider;
    context.readProvider = Object.assign(Object.create(readProvider), {
      getBlockConfirmationSummary: undefined,
    });
    const receipt = createReceipt();
    const confirmation = receipt.confirmation(1);
    await vi.advanceTimersByTimeAsync(100);
    await expect(confirmation).resolves.toBe(101);
    const reads = vi.mocked(rpc.getBlock).mock.calls.length;

    const block = await receipt.inclusionBlock();
    expect(block.operations[3].map((op) => op.hash)).toEqual([operationHash]);
    expect(vi.mocked(rpc.getBlock).mock.calls.length).toBe(reads);
  });
});

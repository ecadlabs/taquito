import { BlockResponse, OpKind, RpcClient } from '@taquito/rpc';
import { Context } from '../../src/context';
import { ConfirmationTimeoutError } from '../../src/errors';
import { BlockIdentifier } from '../../src/read-provider/interface';
import { PollingSubscribeProvider } from '../../src/subscribe/polling-subcribe-provider';
import { Wallet, WalletOperation } from '../../src/wallet';
import { blockResponse } from '../read-provider/data';

const operationHash = 'ood2Y1FLHH9izvYghVcDGGAkvJFo1CgSEjPfWvGsaz3qypCmeUj';
const address = 'tz1KqTpEZ7Yob7QbPE4Hy4Wo8fHG8LhKxZSx';
const contract = 'KT1RJ6PbjHpwc3M5rw5s2Nbmefwbuwbdxton';
const confirmationTimeoutSeconds = 3;

function makeBlock(level: number, includesOperation = false): BlockResponse {
  return {
    ...blockResponse,
    hash: `block-${level}`,
    // Each block extends the one before it, so the reorg checks see one branch.
    header: { ...blockResponse.header, level, predecessor: `block-${level - 1}` },
    metadata: {
      protocol: blockResponse.protocol,
      next_protocol: blockResponse.protocol,
      test_chain_status: { status: 'not_running' },
      max_operations_ttl: 120,
      max_operation_data_length: 32768,
      max_block_header_length: 239,
      max_operation_list_length: [],
      baker: address,
    },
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
              branch: blockResponse.hash,
              contents: [
                {
                  kind: OpKind.TRANSACTION,
                  source: address,
                  destination: address,
                  amount: '1',
                  fee: '100',
                  counter: '1',
                  gas_limit: '1000',
                  storage_limit: '0',
                  metadata: { operation_result: { status: 'applied' } },
                },
              ],
            },
          ]
        : [],
    ],
  };
}

const sendCases: { name: string; send: (wallet: Wallet) => Promise<WalletOperation> }[] = [
  { name: 'transfer', send: (wallet) => wallet.transfer({ to: address, amount: 1 }).send() },
  {
    name: 'batch',
    send: (wallet) => wallet.batch().withTransfer({ to: address, amount: 1 }).send(),
  },
  {
    name: 'originate',
    send: (wallet) =>
      wallet
        .originate({
          code: 'parameter unit; storage unit; code { CDR; NIL operation; PAIR }',
          init: { prim: 'Unit' },
        })
        .send(),
  },
  { name: 'setDelegate', send: (wallet) => wallet.setDelegate({ delegate: address }).send() },
  { name: 'registerDelegate', send: (wallet) => wallet.registerDelegate().send() },
  { name: 'stake', send: (wallet) => wallet.stake({ amount: 1 }).send() },
  { name: 'unstake', send: (wallet) => wallet.unstake({ amount: 1 }).send() },
  { name: 'finalizeUnstake', send: (wallet) => wallet.finalizeUnstake({}).send() },
  {
    name: 'increasePaidStorage',
    send: (wallet) => wallet.increasePaidStorage({ destination: contract, amount: 1 }).send(),
  },
  {
    name: 'registerGlobalConstant',
    send: (wallet) => wallet.registerGlobalConstant({ value: { prim: 'Unit' } }).send(),
  },
  {
    name: 'transferTicket',
    send: (wallet) =>
      wallet
        .transferTicket({
          ticketContents: { string: 'ticket' },
          ticketTy: { prim: 'string' },
          ticketTicketer: contract,
          ticketAmount: 1,
          destination: address,
          entrypoint: 'default',
        })
        .send(),
  },
];

describe('Wallet confirmation', () => {
  let context: Context;
  let rpc: RpcClient;
  let head: BlockResponse;
  let blocks: BlockResponse[];

  beforeEach(() => {
    vi.useFakeTimers();
    blocks = Array.from({ length: 6 }, (_, offset) => makeBlock(100 + offset, offset === 1));
    head = blocks[0];
    rpc = new RpcClient('http://localhost:0');
    const getBlock = (identifier = 'head') => {
      const block =
        identifier === 'head'
          ? head
          : blocks.find(
              (candidate) =>
                candidate.hash === identifier || String(candidate.header.level) === identifier
            );
      if (!block || block.header.level > head.header.level) {
        throw new Error(`Unexpected block requested: ${identifier}`);
      }
      return block;
    };
    vi.spyOn(rpc, 'getBlock').mockImplementation(async ({ block } = { block: 'head' }) =>
      getBlock(block)
    );
    vi.spyOn(rpc, 'getBlockHash').mockImplementation(
      async ({ block } = {}) => getBlock(block).hash
    );
    vi.spyOn(rpc, 'getBlockHeaderShell').mockImplementation(
      async ({ block } = { block: 'head' }) => {
        const { header } = getBlock(block);
        return {
          level: header.level,
          proto: header.proto,
          predecessor: header.predecessor,
          timestamp: String(header.timestamp),
          validation_pass: header.validation_pass,
          operations_hash: header.operations_hash,
          fitness: header.fitness,
          context: header.context,
        };
      }
    );
    vi.spyOn(rpc, 'getOperationHashes').mockImplementation(async ({ block } = { block: 'head' }) =>
      getBlock(block).operations.map((pass) => pass.map((op) => op.hash))
    );
    context = new Context(rpc);
    vi.spyOn(context.readProvider, 'getBlockLevel').mockImplementation(
      async (identifier) => getBlock(String(identifier)).header.level
    );
    vi.spyOn(context.readProvider, 'getNextProtocol').mockResolvedValue(blockResponse.protocol);
    context.setPartialConfig({ confirmationPollingTimeoutSecond: confirmationTimeoutSeconds });
    context.stream = new PollingSubscribeProvider(context, { pollingIntervalMilliseconds: 100 });
    vi.spyOn(context.walletProvider, 'getPKH').mockResolvedValue(address);
    vi.spyOn(context.walletProvider, 'sendOperations').mockImplementation(async () => {
      // Inclusion and another block precede the wallet returning the operation hash.
      head = blocks[2];
      return operationHash;
    });
  });

  // Blocks are read as summaries until the inclusion and in full after it; intercept both.
  function interceptBlockReads(
    intercept: (block: string) => void | Promise<void> = () => undefined
  ) {
    const reads: string[] = [];
    const readProvider = context.readProvider;
    for (const method of ['getBlock', 'getBlockConfirmationSummary'] as const) {
      const read = readProvider[method]!.bind(readProvider) as (
        block: BlockIdentifier
      ) => Promise<never>;
      vi.spyOn(readProvider, method).mockImplementation(async (block: BlockIdentifier) => {
        reads.push(String(block));
        await intercept(String(block));
        return read(block);
      });
    }
    return reads;
  }

  afterEach(async () => {
    // Dispose polling even when a regression assertion fails before confirmation settles.
    await vi.advanceTimersByTimeAsync(confirmationTimeoutSeconds * 1000);
    vi.clearAllTimers();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it.each(sendCases)(
    '$name finds inclusion before the wallet returns the hash',
    async ({ send }) => {
      const operation = await send(context.wallet);
      const resolved = vi.fn();
      const rejected = vi.fn();
      void operation.confirmation(1).then(resolved, rejected);

      await vi.advanceTimersByTimeAsync(100);

      expect(resolved).toHaveBeenCalledWith(expect.objectContaining({ completed: true }));
      expect(rejected).not.toHaveBeenCalled();
      expect(await operation.operationResults()).toEqual(blocks[1].operations[3][0].contents);
      expect(context.walletProvider.sendOperations).toHaveBeenCalledTimes(1);
    }
  );

  it('reports applied status and waits for the remaining confirmations after historical inclusion', async () => {
    const operation = await context.wallet.transfer({ to: address, amount: 1 }).send();
    const resolved = vi.fn();
    const rejected = vi.fn();
    void operation.confirmation(3).then(resolved, rejected);
    await vi.advanceTimersByTimeAsync(100);

    expect(await operation.status()).toBe('applied');
    expect(await operation.getCurrentConfirmation()).toBe(2);
    expect(resolved).not.toHaveBeenCalled();

    head = blocks[3];
    await vi.advanceTimersByTimeAsync(100);
    expect(resolved).toHaveBeenCalledWith(
      expect.objectContaining({ currentConfirmation: 3, completed: true })
    );
    expect(rejected).not.toHaveBeenCalled();
  });

  it('captures a fresh reference when send is called, not when the command is created', async () => {
    const command = context.wallet.transfer({ to: address, amount: 1 });
    head = blocks[3];
    blocks[4] = makeBlock(104, true);
    vi.mocked(context.walletProvider.sendOperations).mockImplementation(async () => {
      head = blocks[5];
      return operationHash;
    });
    const operation = await command.send();
    const resolved = vi.fn();
    void operation.confirmation(1).then(resolved, vi.fn());
    await vi.advanceTimersByTimeAsync(100);

    expect(resolved).toHaveBeenCalledWith(expect.objectContaining({ block: blocks[4] }));
  });

  // A polling provider that overrides subscribeBlock keeps wallet operations on full head blocks.
  class FullHeadBlocks extends PollingSubscribeProvider {
    subscribeBlock(filter: 'head') {
      return super.subscribeBlock(filter);
    }
  }

  // Heads 100, 101 (the inclusion) and 102; events are `level:confirmation`.
  async function confirmTwice(operation: WalletOperation) {
    const events: string[] = [];
    const done = vi.fn();
    operation.confirmationObservable(2).subscribe({
      next: ({ block, currentConfirmation }) =>
        events.push(
          `${block.header.level}:${currentConfirmation}${block.metadata ? '' : ' (summary)'}`
        ),
      complete: done,
    });
    for (const next of [blocks[1], blocks[2], undefined]) {
      await vi.advanceTimersByTimeAsync(100);
      if (next) head = next;
    }
    expect(done).toHaveBeenCalledOnce();
    return events;
  }

  it.each([
    { heads: 'head hashes and summaries', stream: () => context.stream },
    {
      heads: 'full head blocks',
      stream: () => new FullHeadBlocks(context, { pollingIntervalMilliseconds: 100 }),
    },
  ])('publishes confirmation 0 to n with full blocks from $heads', async ({ stream }) => {
    context.stream = stream();
    const operation = await context.operationFactory.createTransactionOperation(operationHash);

    // n + 1 events: confirmation 0 carries the last head before the inclusion.
    expect(await confirmTwice(operation)).toEqual(['100:0', '101:1', '102:2']);
    expect(await operation.operationResults()).toEqual(blocks[1].operations[3][0].contents);
  });

  it('reads heads before the inclusion as summaries', async () => {
    const operation = await context.operationFactory.createTransactionOperation(operationHash);
    await confirmTwice(operation);

    expect(vi.mocked(rpc.getOperationHashes).mock.calls.map(([options]) => options?.block)).toEqual(
      ['block-100', 'block-101']
    );
    // The inclusion block, the head before it for confirmation 0, then each new head.
    expect(vi.mocked(rpc.getBlock).mock.calls.map(([options]) => options?.block)).toEqual([
      'block-101',
      'block-100',
      'block-102',
    ]);
  });

  it('keeps full head blocks for a polling provider that overrides subscribeBlock', async () => {
    context.stream = new FullHeadBlocks(context, { pollingIntervalMilliseconds: 100 });
    head = blocks[1];
    const operation = await context.operationFactory.createTransactionOperation(operationHash);
    const resolved = vi.fn();
    void operation.confirmation(1).then(resolved, vi.fn());
    await vi.advanceTimersByTimeAsync(100);

    expect(resolved).toHaveBeenCalledWith(expect.objectContaining({ block: blocks[1] }));
    expect(rpc.getOperationHashes).not.toHaveBeenCalled();
  });

  it.each([
    { replacement: 'observed', events: ['100:0', '101:1', '101:1', '102:2'] },
    { replacement: 'unobserved', events: ['100:0', '101:1', '102:2'] },
  ])(
    'finds the re-inclusion after a reorg replaces the inclusion block ($replacement replacement)',
    async ({ replacement, events }) => {
      // The reorg checks only follow predecessors that are valid block hashes.
      const [hashP, hashA, hashB, hashC] = [
        'BLockGenesisGenesisGenesisGenesisGenesisGeneskvg68z',
        'BKiiym5cWWUEL6xzjK7FtMdP3RzHXYvGYGqmRLj5KvfhsCcaAQb',
        'BKjAd6vPYydi8XwmF63kzwbF2jJPqDHqigsNhYb3V2GxjpbXB49',
        'BKjcGSmAbSoBvxvXkrzG7XZ722cW8sfQu6tyykT1e7tDcNJvj9m',
      ];
      const chainBlock = (hash: string, level: number, predecessor: string, withOp = false) => {
        const block = makeBlock(level, withOp);
        return { ...block, hash, header: { ...block.header, predecessor } };
      };
      const before = chainBlock(hashP, 100, 'block-99');
      const first = chainBlock(hashA, 101, hashP, true);
      const second = chainBlock(hashB, 101, hashP, true);
      const child = chainBlock(hashC, 102, hashB);
      blocks = [before, first];
      head = before;
      const operation = await context.operationFactory.createTransactionOperation(operationHash);
      const included: string[] = [];
      operation['_includedInBlock'].subscribe((block) => included.push(block.hash));
      const published: string[] = [];
      const done = vi.fn();
      operation.confirmationObservable(2).subscribe({
        next: ({ block, currentConfirmation }) =>
          published.push(`${block.header.level}:${currentConfirmation}`),
        complete: done,
      });

      await vi.advanceTimersByTimeAsync(100);
      head = first;
      await vi.advanceTimersByTimeAsync(100);
      blocks = [before, second, child];
      if (replacement === 'observed') {
        head = second;
        await vi.advanceTimersByTimeAsync(100);
      }
      head = child;
      await vi.advanceTimersByTimeAsync(100);

      expect(done).toHaveBeenCalledOnce();
      expect(published).toEqual(events);
      expect(included).toEqual([hashA, hashB]);
      // Heads before the first inclusion were read as summaries.
      expect(rpc.getOperationHashes).toHaveBeenCalledWith({ block: hashP });
    }
  );

  it('finishes a slow historical read while newer heads keep arriving', async () => {
    interceptBlockReads(async (identifier) => {
      if (identifier === '101') {
        await new Promise<void>((resolve) => setTimeout(resolve, 250));
      }
    });
    // An explicit reference isolates backfill cancellation from the wallet-send regression.
    head = blocks[2];
    const operation = await context.operationFactory.createTransactionOperation(operationHash, {
      blockIdentifier: '100',
    });
    const resolved = vi.fn();
    const rejected = vi.fn();
    void operation.confirmation(1).then(resolved, rejected);
    await vi.advanceTimersByTimeAsync(0);

    for (const level of [103, 104, 105]) {
      head = blocks[level - 100];
      await vi.advanceTimersByTimeAsync(100);
    }

    expect(resolved).toHaveBeenCalledWith(expect.objectContaining({ completed: true }));
    expect(rejected).not.toHaveBeenCalled();
    expect(await operation.status()).toBe('applied');
  });

  it.each([false, true])(
    'does not rewind confirmations when monitoring resumes (prior confirmation call: %s)',
    async (confirmFirst) => {
      const reads = interceptBlockReads();
      const operation = await context.wallet.transfer({ to: address, amount: 1 }).send();
      const first = confirmFirst ? operation.confirmation(1) : undefined;
      await vi.advanceTimersByTimeAsync(100);
      if (first) {
        await first;
      }
      // Both the constructor's inclusion monitor and confirmation(1) have unsubscribed.
      expect(await operation.status()).toBe('applied');
      const confirmations: number[] = [];
      const completed = vi.fn();
      const failed = vi.fn();
      const subscription = operation.confirmationObservable(3).subscribe({
        next: (result) => confirmations.push(result.currentConfirmation),
        complete: completed,
        error: failed,
      });
      try {
        await vi.advanceTimersByTimeAsync(100);
        expect(confirmations).toEqual([2]);
        expect(completed).not.toHaveBeenCalled();
        head = blocks[3];
        await vi.advanceTimersByTimeAsync(100);
        expect(confirmations).toEqual([2, 3]);
        expect(completed).toHaveBeenCalledOnce();
        expect(failed).not.toHaveBeenCalled();
        expect(reads.filter((identifier) => identifier === '101')).toHaveLength(1);
      } finally {
        subscription.unsubscribe();
      }
    }
  );

  it('confirms inclusion in the first observed head', async () => {
    vi.mocked(context.walletProvider.sendOperations).mockImplementation(async () => {
      head = blocks[1];
      return operationHash;
    });
    const operation = await context.wallet.transfer({ to: address, amount: 1 }).send();
    const resolved = vi.fn();
    void operation.confirmation(1).then(resolved, vi.fn());
    await vi.advanceTimersByTimeAsync(100);

    expect(resolved).toHaveBeenCalledWith(
      expect.objectContaining({ completed: true, currentConfirmation: 1 })
    );
  });

  it('times out when neither historical blocks nor new heads contain the operation', async () => {
    blocks = blocks.map((block) => makeBlock(block.header.level));
    head = blocks[0];
    const operation = await context.wallet.transfer({ to: address, amount: 1 }).send();
    const rejected = vi.fn();
    void operation.confirmation(1).then(vi.fn(), rejected);
    await vi.advanceTimersByTimeAsync(confirmationTimeoutSeconds * 1000);

    expect(rejected).toHaveBeenCalledWith(expect.any(ConfirmationTimeoutError));
    expect(await operation.status()).toBe('pending');
  });

  it('does not submit an operation when the reference block lookup fails', async () => {
    const error = new Error('Head unavailable');
    vi.mocked(context.readProvider.getBlockLevel).mockRejectedValue(error);
    const rejected = vi.fn();
    await context.wallet.transfer({ to: address, amount: 1 }).send().catch(rejected);
    expect(rejected).toHaveBeenCalledWith(error);
    expect(context.walletProvider.sendOperations).not.toHaveBeenCalled();
  });

  it('preserves wallet rejection without starting confirmation polling', async () => {
    const error = new Error('Wallet rejected request');
    vi.mocked(context.walletProvider.sendOperations).mockRejectedValue(error);
    const subscribe = vi.spyOn(context.stream, 'subscribeBlock');
    await expect(context.wallet.transfer({ to: address, amount: 1 }).send()).rejects.toBe(error);
    expect(subscribe).not.toHaveBeenCalled();
  });

  it('surfaces a historical read failure through confirmation', async () => {
    const error = new Error('Historical block unavailable');
    interceptBlockReads((identifier) => {
      if (identifier === '101') {
        throw error;
      }
    });
    const operation = await context.wallet.transfer({ to: address, amount: 1 }).send();
    const rejected = vi.fn();
    void operation.confirmation(1).then(vi.fn(), rejected);
    await vi.advanceTimersByTimeAsync(100);

    expect(rejected).toHaveBeenCalledWith(error);
  });

  it('allows retrying confirmation on the same WalletOperation after a transient historical read failure', async () => {
    const error = new Error('Historical block temporarily unavailable');
    let failBlock101 = true;
    interceptBlockReads((identifier) => {
      if (identifier === '101' && failBlock101) {
        throw error;
      }
    });

    const operation = await context.wallet.transfer({ to: address, amount: 1 }).send();
    const firstRejected = vi.fn();
    void operation.confirmation(1).then(vi.fn(), firstRejected);
    await vi.advanceTimersByTimeAsync(100);
    expect(firstRejected).toHaveBeenCalledWith(error);

    // Now the RPC recovers; a second confirmation(1) call should re-subscribe and succeed
    failBlock101 = false;
    const secondResolved = vi.fn();
    const secondRejected = vi.fn();
    void operation.confirmation(1).then(secondResolved, secondRejected);
    await vi.advanceTimersByTimeAsync(100);

    expect(secondRejected).not.toHaveBeenCalled();
    expect(secondResolved).toHaveBeenCalledWith(expect.objectContaining({ completed: true }));
  });

  it('allows retrying confirmation on the same WalletOperation after reference block lookup fails', async () => {
    const error = new Error('Reference block 100 temporarily unavailable');
    let failReferenceBlock = true;
    interceptBlockReads((identifier) => {
      if (identifier === '100' && failReferenceBlock) {
        throw error;
      }
    });

    const operation = await context.wallet.transfer({ to: address, amount: 1 }).send();
    const firstRejected = vi.fn();
    void operation.confirmation(1).then(vi.fn(), firstRejected);
    await vi.advanceTimersByTimeAsync(100);
    expect(firstRejected).toHaveBeenCalledWith(error);

    // Reference block 100 recovers; second confirmation(1) must re-run the past block walker and succeed
    failReferenceBlock = false;
    const secondResolved = vi.fn();
    const secondRejected = vi.fn();
    void operation.confirmation(1).then(secondResolved, secondRejected);
    await vi.advanceTimersByTimeAsync(100);

    expect(secondRejected).not.toHaveBeenCalled();
    expect(secondResolved).toHaveBeenCalledWith(expect.objectContaining({ completed: true }));
  });

  it('allows retrying confirmation on the same WalletOperation after a live head stream error', async () => {
    const streamError = new Error('Live head RPC failed');
    const baseGetBlock = vi.mocked(rpc.getBlock).getMockImplementation()!;
    const baseGetOperationHashes = vi.mocked(rpc.getOperationHashes!).getMockImplementation()!;
    let failHead = false;
    const failLiveHead = (args: { block: string }) => {
      if ((args.block === 'head' || args.block === head.hash) && failHead) {
        throw streamError;
      }
    };
    vi.spyOn(rpc, 'getBlock').mockImplementation(async (args = { block: 'head' }) => {
      failLiveHead(args);
      return baseGetBlock(args);
    });
    vi.spyOn(rpc, 'getOperationHashes').mockImplementation(async (args = { block: 'head' }) => {
      failLiveHead(args);
      return baseGetOperationHashes(args);
    });

    // Inclusion happens in block 102 after send() when head advances
    blocks = Array.from({ length: 6 }, (_, offset) => makeBlock(100 + offset, offset === 2));
    head = blocks[0];
    vi.mocked(context.walletProvider.sendOperations).mockImplementation(async () => {
      return operationHash;
    });

    const operation = await context.wallet.transfer({ to: address, amount: 1 }).send();
    failHead = true;
    const firstRejected = vi.fn();
    void operation.confirmation(1).then(vi.fn(), firstRejected);
    await vi.advanceTimersByTimeAsync(100);
    expect(firstRejected).toHaveBeenCalledWith(streamError);

    // Live head recovers and advances to block 102 (which includes the operation)
    failHead = false;
    head = blocks[2];
    const secondResolved = vi.fn();
    const secondRejected = vi.fn();
    void operation.confirmation(1).then(secondResolved, secondRejected);
    await vi.advanceTimersByTimeAsync(100);

    expect(secondRejected).not.toHaveBeenCalled();
    expect(secondResolved).toHaveBeenCalledWith(expect.objectContaining({ completed: true }));
  });

  it('times out with ConfirmationTimeoutError when the initial reference block lookup hangs', async () => {
    interceptBlockReads((identifier) =>
      identifier === '100' ? new Promise<void>(() => undefined) : undefined
    );

    const operation = await context.wallet.transfer({ to: address, amount: 1 }).send();
    const rejected = vi.fn();
    void operation.confirmation(1).then(vi.fn(), rejected);
    await vi.advanceTimersByTimeAsync(confirmationTimeoutSeconds * 1000);

    expect(rejected).toHaveBeenCalledWith(expect.any(ConfirmationTimeoutError));
  });
});

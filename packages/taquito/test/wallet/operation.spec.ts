import { TestScheduler } from 'rxjs/testing';
import { concat, defer, map, of, Subject, throwError, timer } from 'rxjs';
import { HttpResponseError } from '@taquito/http-utils';
import { BlockResponse } from '@taquito/rpc';
import { b58Encode, PrefixV2 } from '@taquito/utils';
import BigNumber from 'bignumber.js';
import { Context } from '../../src/context';
import { ConfirmationTimeoutError } from '../../src/errors';
import { OperationReorgError } from '../../src/operations/errors';
import { WalletOperation } from '../../src/wallet';
import { createNewPollingBasedHeadObservable } from '../../src/wallet/operation-factory';
import { blockResponse } from './data';

describe('WalletOperation', () => {
  let testScheduler: TestScheduler;

  beforeEach(() => {
    testScheduler = new TestScheduler((actual, expected) => {
      expect(actual).toMatchObject(expected);
    });
  });

  const toJSON = (x: any) => JSON.parse(JSON.stringify(x));
  const createFakeBlock = (level: number, opHash?: string) => {
    const op = {
      hash: `block_hash_${level}`,
      header: {
        level: level,
      },
      operations: [],
    } as unknown as BlockResponse;

    if (opHash) {
      op.operations.push([{ hash: opHash, contents: [] }] as any);
    }
    return op;
  };

  describe('confirmationObservable', () => {
    it('should emit confirmation after seeing operation in block', () => {
      testScheduler.run((helpers) => {
        const { cold, expectObservable } = helpers;
        const blockObservable = cold<BlockResponse>('--a', {
          a: createFakeBlock(1, 'ood2Y1FLHH9izvYghVcDGGAkvJFo1CgSEjPfWvGsaz3qypCmeUj'),
        });

        const op = new WalletOperation(
          'ood2Y1FLHH9izvYghVcDGGAkvJFo1CgSEjPfWvGsaz3qypCmeUj',
          new Context('url'),
          blockObservable
        );

        const confirmation = op.confirmationObservable(1);
        expectObservable(confirmation).toBe('--(a|)', {
          a: {
            block: createFakeBlock(1, 'ood2Y1FLHH9izvYghVcDGGAkvJFo1CgSEjPfWvGsaz3qypCmeUj'),
            expectedConfirmation: 1,
            currentConfirmation: 1,
            completed: true,
          },
        });
      });
    });

    it('should emit a false completed confirmation when given 2 confirmation', () => {
      testScheduler.run((helpers) => {
        const { cold, expectObservable } = helpers;
        const blockObservable = cold<BlockResponse>('--a', {
          a: createFakeBlock(1, 'ood2Y1FLHH9izvYghVcDGGAkvJFo1CgSEjPfWvGsaz3qypCmeUj'),
        });

        const op = new WalletOperation(
          'ood2Y1FLHH9izvYghVcDGGAkvJFo1CgSEjPfWvGsaz3qypCmeUj',
          new Context('url'),
          blockObservable
        );

        const confirmation = op.confirmationObservable(2);
        expectObservable(confirmation).toBe('--a', {
          a: {
            block: createFakeBlock(1, 'ood2Y1FLHH9izvYghVcDGGAkvJFo1CgSEjPfWvGsaz3qypCmeUj'),
            expectedConfirmation: 2,
            currentConfirmation: 1,
            completed: false,
          },
        });
      });
    });

    it('should emit 2 confirmations given that operation is included in the first block and a new head is applied on top', () => {
      testScheduler.run((helpers) => {
        const { cold, expectObservable } = helpers;
        const blockObservable = cold<BlockResponse>('--a--b', {
          a: createFakeBlock(1, 'ood2Y1FLHH9izvYghVcDGGAkvJFo1CgSEjPfWvGsaz3qypCmeUj'),
          b: createFakeBlock(2),
        });

        const op = new WalletOperation(
          'ood2Y1FLHH9izvYghVcDGGAkvJFo1CgSEjPfWvGsaz3qypCmeUj',
          new Context('url'),
          blockObservable
        );

        const confirmation = op.confirmationObservable(2);
        expectObservable(confirmation).toBe('--a--(b|)', {
          a: {
            block: createFakeBlock(1, 'ood2Y1FLHH9izvYghVcDGGAkvJFo1CgSEjPfWvGsaz3qypCmeUj'),
            expectedConfirmation: 2,
            currentConfirmation: 1,
            completed: false,
          },
          b: {
            block: createFakeBlock(2),
            expectedConfirmation: 2,
            currentConfirmation: 2,
            completed: true,
          },
        });
      });
    });
  });

  describe('confirmation handles skipped blocks', () => {
    let mockRpcClient: {
      getBlock: ReturnType<typeof vi.fn>;
    };

    beforeEach(() => {
      mockRpcClient = {
        getBlock: vi.fn(),
      };
    });

    it('should find operation in the missed block when 1 block was skipped', async () => {
      mockRpcClient.getBlock.mockResolvedValueOnce(
        createFakeBlock(2, 'ood2Y1FLHH9izvYghVcDGGAkvJFo1CgSEjPfWvGsaz3qypCmeUj')
      );

      await testScheduler.run(async (helpers) => {
        const { cold, flush } = helpers;
        const blockObservable = cold<BlockResponse>('--a--c', {
          a: createFakeBlock(1),
          c: createFakeBlock(3),
        });

        const op = new WalletOperation(
          'ood2Y1FLHH9izvYghVcDGGAkvJFo1CgSEjPfWvGsaz3qypCmeUj',
          new Context(mockRpcClient as any),
          blockObservable
        );

        const confirmation = await op.confirmation();
        flush();

        expect(confirmation).toEqual(
          expect.objectContaining({
            block: createFakeBlock(2, 'ood2Y1FLHH9izvYghVcDGGAkvJFo1CgSEjPfWvGsaz3qypCmeUj'),
            expectedConfirmation: 1,
            currentConfirmation: 1,
            completed: true,
          })
        );

        expect(mockRpcClient.getBlock).toHaveBeenCalledTimes(1);
        expect(mockRpcClient.getBlock).toHaveBeenCalledWith({ block: '2' });
      });
    });

    it('should find operation in the first missed block when 2 blocks were skipped', async () => {
      mockRpcClient.getBlock.mockResolvedValueOnce(
        createFakeBlock(2, 'ood2Y1FLHH9izvYghVcDGGAkvJFo1CgSEjPfWvGsaz3qypCmeUj')
      );

      await testScheduler.run(async (helpers) => {
        const { cold, flush } = helpers;
        const blockObservable = cold<BlockResponse>('--a--d', {
          a: createFakeBlock(1),
          d: createFakeBlock(4),
        });

        const op = new WalletOperation(
          'ood2Y1FLHH9izvYghVcDGGAkvJFo1CgSEjPfWvGsaz3qypCmeUj',
          new Context(mockRpcClient as any),
          blockObservable
        );

        const confirmation = await op.confirmation();
        flush();

        expect(confirmation).toEqual(
          expect.objectContaining({
            block: createFakeBlock(2, 'ood2Y1FLHH9izvYghVcDGGAkvJFo1CgSEjPfWvGsaz3qypCmeUj'),
            expectedConfirmation: 1,
            currentConfirmation: 1,
            completed: true,
          })
        );
      });

      expect(mockRpcClient.getBlock).toHaveBeenCalledTimes(1);
      expect(mockRpcClient.getBlock).toHaveBeenCalledWith({ block: '2' });
    });

    it('should find operation in the second missed block when 2 blocks were skipped', async () => {
      mockRpcClient.getBlock.mockResolvedValueOnce(createFakeBlock(2));
      mockRpcClient.getBlock.mockResolvedValueOnce(
        createFakeBlock(3, 'ood2Y1FLHH9izvYghVcDGGAkvJFo1CgSEjPfWvGsaz3qypCmeUj')
      );

      await testScheduler.run(async (helpers) => {
        const { cold, flush } = helpers;
        const blockObservable = cold<BlockResponse>('--a--d', {
          a: createFakeBlock(1),
          d: createFakeBlock(4),
        });

        const op = new WalletOperation(
          'ood2Y1FLHH9izvYghVcDGGAkvJFo1CgSEjPfWvGsaz3qypCmeUj',
          new Context(mockRpcClient as any),
          blockObservable
        );

        flush();

        expect(await op.confirmation()).toEqual(
          expect.objectContaining({
            block: createFakeBlock(3, 'ood2Y1FLHH9izvYghVcDGGAkvJFo1CgSEjPfWvGsaz3qypCmeUj'),
            expectedConfirmation: 1,
            currentConfirmation: 1,
            completed: true,
          })
        );

        expect(mockRpcClient.getBlock).toHaveBeenCalledTimes(2);
        expect(mockRpcClient.getBlock).toHaveBeenCalledWith({ block: '2' });
        expect(mockRpcClient.getBlock).toHaveBeenLastCalledWith({ block: '3' });
      });
    });
  });

  describe('confirmation error handling', () => {
    it('should reject when the head observable errors before the operation is included', async () => {
      const timeoutError = new ConfirmationTimeoutError('Confirmation polling timed out');
      const op = new WalletOperation(
        'ood2Y1FLHH9izvYghVcDGGAkvJFo1CgSEjPfWvGsaz3qypCmeUj',
        new Context('url'),
        throwError(() => timeoutError)
      );

      await expect(op.confirmation()).rejects.toBe(timeoutError);
    });
  });

  describe('receipt', () => {
    it('should return a receipt after the operation is included in block', async () => {
      await testScheduler.run(async (helpers) => {
        const { cold, flush } = helpers;

        const blockObservable = cold<BlockResponse>('--a', {
          a: createFakeBlock(1, 'ood2Y1FLHH9izvYghVcDGGAkvJFo1CgSEjPfWvGsaz3qypCmeUj'),
        });

        const op = new WalletOperation(
          'ood2Y1FLHH9izvYghVcDGGAkvJFo1CgSEjPfWvGsaz3qypCmeUj',
          new Context('url'),
          blockObservable
        );

        flush();
        const receipt = await op.receipt();

        expect(toJSON(receipt)).toEqual({
          totalAllocationBurn: '0',
          totalFee: '0',
          totalGas: '0',
          totalMilliGas: '0',
          totalOriginationBurn: '0',
          totalPaidStorageDiff: '0',
          totalStorage: '0',
          totalStorageBurn: '0',
        });
      });
    });

    it('should return a receipt from actual case values after including the operation in a block', async () => {
      await testScheduler.run(async (helpers) => {
        const { cold, flush } = helpers;

        const blockObservable = cold<BlockResponse>('--a', {
          a: blockResponse as unknown as BlockResponse,
        });

        const op = new WalletOperation(
          'oot9JqetdfF5KtZS7VoepGvB18aQENcQVzJ3G7WsQnCfQo3wmms',
          new Context('url'),
          blockObservable
        );

        flush();
        const config = BigNumber.config();
        const expected = BigNumber.config({
          DECIMAL_PLACES: 20,
          ROUNDING_MODE: BigNumber.ROUND_HALF_UP,
        });
        try {
          const receipt = await op.receipt();
          expect(receipt.totalGas.toString()).toBe('4056');
          expect(BigNumber.config()).toEqual(expected);

          expect(toJSON(receipt)).toEqual({
            totalFee: '6317',
            totalGas: '4056',
            totalMilliGas: '4055338',
            totalOriginationBurn: '257',
            totalPaidStorageDiff: '5334',
            totalStorage: '5591',
            totalStorageBurn: '1397750',
            totalAllocationBurn: '0',
          });
        } finally {
          BigNumber.config(config);
        }
      });
    });
  });

  describe('operationResults', () => {
    it('should return operation result after the operation is included in a block', async () => {
      await testScheduler.run(async (helpers) => {
        const { cold, flush } = helpers;
        const blockObservable = cold<BlockResponse>('--a', {
          a: createFakeBlock(1, 'ood2Y1FLHH9izvYghVcDGGAkvJFo1CgSEjPfWvGsaz3qypCmeUj'),
        });

        const op = new WalletOperation(
          'ood2Y1FLHH9izvYghVcDGGAkvJFo1CgSEjPfWvGsaz3qypCmeUj',
          new Context('url'),
          blockObservable
        );

        flush();
        const result = await op.operationResults();

        expect(result).toEqual([]);
      });
    });
  });

  describe('getCurrentConfirmation', () => {
    it('should return 0 when operation is not included', async () => {
      await testScheduler.run(async (helpers) => {
        const { cold, flush } = helpers;
        const blockObservable = cold<BlockResponse>('--a', {
          a: createFakeBlock(1),
        });

        const op = new WalletOperation(
          'ood2Y1FLHH9izvYghVcDGGAkvJFo1CgSEjPfWvGsaz3qypCmeUj',
          new Context('url'),
          blockObservable
        );

        flush();
        expect(await op.getCurrentConfirmation()).toEqual(0);
      });
    });

    it('should return 1 when there is 1 confirmation', async () => {
      await testScheduler.run(async (helpers) => {
        const { cold, flush } = helpers;
        const blockObservable = cold<BlockResponse>('--a', {
          a: createFakeBlock(1, 'ood2Y1FLHH9izvYghVcDGGAkvJFo1CgSEjPfWvGsaz3qypCmeUj'),
        });

        const op = new WalletOperation(
          'ood2Y1FLHH9izvYghVcDGGAkvJFo1CgSEjPfWvGsaz3qypCmeUj',
          {
            readProvider: {
              getBlock: vi.fn().mockResolvedValue(createFakeBlock(1)),
            },
          } as any,
          blockObservable
        );
        flush();

        expect(await op.getCurrentConfirmation()).toEqual(1);
      });
    });

    it('should return 2 when there is 2 confirmation', async () => {
      await testScheduler.run(async (helpers) => {
        const { cold, flush } = helpers;
        const blockObservable = cold<BlockResponse>('--a', {
          a: createFakeBlock(1, 'ood2Y1FLHH9izvYghVcDGGAkvJFo1CgSEjPfWvGsaz3qypCmeUj'),
          b: createFakeBlock(2),
        });

        const op = new WalletOperation(
          'ood2Y1FLHH9izvYghVcDGGAkvJFo1CgSEjPfWvGsaz3qypCmeUj',
          {
            readProvider: {
              getBlock: vi.fn().mockResolvedValue(createFakeBlock(2)),
            },
          } as any,
          blockObservable
        );

        flush();
        expect(await op.getCurrentConfirmation()).toEqual(2);
      });
    });
  });

  describe('reorg detection and backfill', () => {
    const opHash = 'ood2Y1FLHH9izvYghVcDGGAkvJFo1CgSEjPfWvGsaz3qypCmeUj';
    const blockHash1 = 'BLockGenesisGenesisGenesisGenesisGenesisGeneskvg68z';
    const validBlockHashA = 'BKiiym5cWWUEL6xzjK7FtMdP3RzHXYvGYGqmRLj5KvfhsCcaAQb';
    const validBlockHashB = 'BKjAd6vPYydi8XwmF63kzwbF2jJPqDHqigsNhYb3V2GxjpbXB49';
    const validBlockHashC = 'BKjcGSmAbSoBvxvXkrzG7XZ722cW8sfQu6tyykT1e7tDcNJvj9m';
    const validBlockHashD = 'BKjC4cpfpHQhtMPRSzPcuNqshaHi3CouizZnNjDS4ei9cGFuwUj';
    const validBlockHashE = 'BKjCKsditsV3M8Xgk9H5RJMxovN49Ac3CKK32KNtuyhQoXrcbCS';
    const validBlockHashF = 'BM6NRnbjdWqknmErSjMmkh49NjaVqq64TNmKTsdQRaWke5iqHpz';

    const hashAt = (n: number) =>
      b58Encode(
        new Uint8Array(32).map((_, i) => (i === 0 ? n & 0xff : i === 1 ? n >> 8 : 9)),
        PrefixV2.BlockHash
      );

    const chainBlock = (hash: string, level: number, predecessor: string, withOp = false) =>
      ({
        hash,
        header: { level, predecessor },
        operations: withOp ? [[{ hash: opHash, contents: [] }]] : [],
      }) as unknown as BlockResponse;

    it('waits for re-inclusion after a reorg drops the inclusion block', async () => {
      const a = chainBlock(validBlockHashA, 10, blockHash1, true);
      const b = chainBlock(validBlockHashB, 10, blockHash1);
      const c = chainBlock(validBlockHashC, 11, validBlockHashB);
      const d = chainBlock(validBlockHashD, 12, validBlockHashC, true);
      const e = chainBlock(validBlockHashE, 13, validBlockHashD);
      const readProvider = { getBlock: vi.fn().mockResolvedValue(b) };
      const op = new WalletOperation(
        opHash,
        { config: {}, readProvider } as unknown as Context,
        of(a, b, c, d, e)
      );
      const included: string[] = [];
      op['_includedInBlock'].subscribe((block) => included.push(block.hash));

      const result = await op.confirmation(2);

      expect(result).toMatchObject({ block: e, currentConfirmation: 2, completed: true });
      expect(included).toEqual([validBlockHashA, validBlockHashD]);
    });

    it('reports OperationReorgError when the wait for re-inclusion times out', async () => {
      const inclusionBlock = chainBlock(validBlockHashA, 10, blockHash1, true);
      const headAt12 = chainBlock(validBlockHashC, 12, validBlockHashB);
      // Level 11 of the new branch sits on a level 10 block other than the inclusion block.
      const readProvider = {
        getBlock: vi.fn().mockResolvedValue(chainBlock(validBlockHashB, 11, validBlockHashD)),
        getBlockHash: vi.fn().mockResolvedValue(validBlockHashB),
      };
      const timedOut = timer(0).pipe(
        map(() => {
          throw new ConfirmationTimeoutError('Confirmation polling timed out');
        })
      );
      const op = new WalletOperation(
        opHash,
        { config: {}, readProvider } as unknown as Context,
        concat(of(inclusionBlock, headAt12), timedOut)
      );

      await expect(op.confirmation(3)).rejects.toThrow(OperationReorgError);
      // The search for a block that includes the operation again went down the new branch.
      expect(readProvider.getBlock).toHaveBeenCalledWith(validBlockHashD);
    });

    it('returns false from isInCurrentBranch() on a same-level reorg', async () => {
      const inclusionBlock = {
        hash: validBlockHashA,
        header: { level: 10, predecessor: blockHash1 },
        operations: [[{ hash: opHash, contents: [] }]],
      } as unknown as BlockResponse;

      const readProvider = {
        getBlockLevel: vi.fn().mockResolvedValue(10),
        getBlockHash: vi.fn().mockResolvedValue(validBlockHashB),
      };
      const op = new WalletOperation(
        opHash,
        { config: { defaultConfirmationCount: 1 }, readProvider } as unknown as Context,
        of(inclusionBlock)
      );

      expect(await op.isInCurrentBranch('head')).toBe(false);
    });

    it.each(['same level', 'next level', 'unobserved replacement'])(
      'counts confirmations on the replacement branch (%s)',
      async (scenario) => {
        const first = { ...createFakeBlock(10, opHash), hash: validBlockHashA };
        const level = scenario === 'next level' ? 11 : 10;
        const replacement = {
          ...createFakeBlock(level, opHash),
          hash: validBlockHashB,
          header: { level, predecessor: blockHash1 },
        };
        const child = {
          ...createFakeBlock(level + 1),
          hash: validBlockHashC,
          header: { level: level + 1, predecessor: validBlockHashB },
        };
        const readProvider = { getBlock: vi.fn().mockResolvedValue(replacement) };
        const heads =
          scenario === 'unobserved replacement' ? of(first, child) : of(first, replacement, child);
        const op = new WalletOperation(
          opHash,
          { config: {}, readProvider } as unknown as Context,
          heads
        );
        const included: string[] = [];
        op['_includedInBlock'].subscribe((block) => included.push(block.hash));

        const result = await op.confirmation(2);

        expect(result).toMatchObject({ block: child, currentConfirmation: 2, completed: true });
        expect(included).toEqual([validBlockHashA, validBlockHashB]);
      }
    );

    // A load-balanced RPC node behind the polled head answers 404 for blocks it has not seen.
    const notFound = () =>
      new HttpResponseError('Http error response: (404)', 404, 'Not Found', '', 'http://rpc');

    it('retries the ancestor read when the RPC node has not seen the head yet', async () => {
      const inclusion = chainBlock(validBlockHashA, 10, blockHash1, true);
      // The head does not extend the level 11 block that the wallet reads, so its branch is checked.
      const head = chainBlock(validBlockHashC, 12, validBlockHashF);
      const readProvider = {
        getBlock: vi.fn().mockResolvedValue(chainBlock(validBlockHashB, 11, validBlockHashA)),
        getBlockHash: vi.fn().mockRejectedValueOnce(notFound()).mockResolvedValue(validBlockHashA),
      };
      const op = new WalletOperation(
        opHash,
        { config: {}, readProvider } as unknown as Context,
        of(inclusion, head)
      );

      const result = await op.confirmation(3);

      expect(result).toMatchObject({ block: head, currentConfirmation: 3, completed: true });
      expect(readProvider.getBlockHash).toHaveBeenCalledTimes(2);
    });

    it('retries a predecessor read in the re-inclusion search', async () => {
      const first = chainBlock(validBlockHashA, 10, blockHash1, true);
      const replacement = chainBlock(validBlockHashB, 10, blockHash1, true);
      const child = chainBlock(validBlockHashC, 11, validBlockHashB);
      const readProvider = {
        getBlock: vi.fn().mockRejectedValueOnce(notFound()).mockResolvedValue(replacement),
      };
      const op = new WalletOperation(
        opHash,
        { config: {}, readProvider } as unknown as Context,
        of(first, child)
      );

      const result = await op.confirmation(2);

      expect(result).toMatchObject({ block: child, currentConfirmation: 2, completed: true });
      expect(readProvider.getBlock).toHaveBeenCalledTimes(2);
    });

    it.each([
      [
        'HTTP 500',
        () => new HttpResponseError('Http error response: (500)', 500, '', '', 'http://rpc'),
      ],
      ['network error', () => new TypeError('fetch failed')],
    ])(
      'checks the branch again on the next head when the ancestor read fails (%s)',
      async (_, error) => {
        const inclusion = chainBlock(validBlockHashA, 10, blockHash1, true);
        const second = chainBlock(validBlockHashB, 11, validBlockHashA);
        // Level 12 extends a level 11 block that the wallet has not seen, so its branch is checked.
        const third = chainBlock(validBlockHashC, 12, validBlockHashF);
        const fourth = chainBlock(validBlockHashD, 13, validBlockHashC);
        const readProvider = {
          getBlockHash: vi.fn().mockRejectedValueOnce(error()).mockResolvedValue(validBlockHashA),
        };
        const heads = new Subject<BlockResponse>();
        const op = new WalletOperation(
          opHash,
          { config: {}, readProvider } as unknown as Context,
          heads
        );
        const events: string[] = [];
        const done = vi.fn();
        op.confirmationObservable(3).subscribe({
          next: ({ block, currentConfirmation, completed }) =>
            events.push(`${block.header.level}:${currentConfirmation}:${completed}`),
          complete: done,
        });

        for (const head of [inclusion, second, third, fourth]) {
          heads.next(head);
          await new Promise((resolve) => setTimeout(resolve, 0));
        }

        // No event for level 12, whose branch could not be checked.
        expect(events).toEqual(['10:1:false', '11:2:false', '13:4:true']);
        expect(done).toHaveBeenCalledOnce();
        expect(readProvider.getBlockHash.mock.calls).toEqual([
          [`${validBlockHashC}~2`],
          [`${validBlockHashD}~3`],
        ]);
      }
    );

    it('times out without a completed event while the ancestor read keeps failing', async () => {
      const inclusion = chainBlock(validBlockHashA, 10, blockHash1, true);
      const second = chainBlock(validBlockHashB, 11, validBlockHashA);
      // Level 12 extends a level 11 block that the wallet has not seen, so its branch is checked.
      const third = chainBlock(validBlockHashC, 12, validBlockHashF);
      const readProvider = {
        getBlockHash: vi
          .fn()
          .mockRejectedValue(
            new HttpResponseError('Http error response: (500)', 500, '', '', 'http://rpc')
          ),
      };
      const timedOut = timer(0).pipe(
        map(() => {
          throw new ConfirmationTimeoutError('Confirmation polling timed out');
        })
      );
      const op = new WalletOperation(
        opHash,
        { config: {}, readProvider } as unknown as Context,
        concat(of(inclusion, second, third), timedOut)
      );
      const events: boolean[] = [];
      const error = await new Promise((resolve) =>
        op.confirmationObservable(3).subscribe({
          next: ({ completed }) => events.push(completed),
          error: resolve,
          complete: () => resolve(undefined),
        })
      );

      expect(error).toBeInstanceOf(ConfirmationTimeoutError);
      expect(events).toEqual([false, false]);
    });

    it('keeps the failed branch-check read as the cause of the timeout error', async () => {
      const inclusion = chainBlock(validBlockHashA, 10, blockHash1, true);
      const second = chainBlock(validBlockHashB, 11, validBlockHashA);
      // Level 12 extends a level 11 block that the wallet has not seen, so its branch is checked.
      const third = chainBlock(validBlockHashC, 12, validBlockHashF);
      const readError = new HttpResponseError(
        'Http error response: (500)',
        500,
        '',
        '',
        'http://rpc'
      );
      const readProvider = { getBlockHash: vi.fn().mockRejectedValue(readError) };
      const timedOut = timer(0).pipe(
        map(() => {
          throw new ConfirmationTimeoutError('Confirmation polling timed out');
        })
      );
      const op = new WalletOperation(
        opHash,
        { config: {}, readProvider } as unknown as Context,
        concat(of(inclusion, second, third), timedOut)
      );

      const error = await op.confirmation(3).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConfirmationTimeoutError);
      expect((error as ConfirmationTimeoutError).cause).toBe(readError);
    });

    it.each(['fails', 'is still pending'])(
      'reports an unfinished replacement search in the timeout error when the search %s',
      async (state) => {
        const inclusion = chainBlock(validBlockHashA, 10, blockHash1, true);
        const second = chainBlock(validBlockHashB, 11, validBlockHashA);
        const head = chainBlock(validBlockHashC, 12, validBlockHashE);
        const readProvider = {
          // The ancestor at level 10 is not the inclusion block.
          getBlockHash: vi.fn().mockResolvedValue(validBlockHashF),
          getBlock: vi.fn(() =>
            state === 'fails'
              ? Promise.reject(
                  new HttpResponseError('Http error response: (500)', 500, '', '', 'http://rpc')
                )
              : new Promise(() => undefined)
          ),
        };
        const timedOut = timer(0).pipe(
          map(() => {
            throw new ConfirmationTimeoutError('Confirmation polling timed out');
          })
        );
        const op = new WalletOperation(
          opHash,
          { config: {}, readProvider } as unknown as Context,
          concat(of(inclusion, second, head), timedOut)
        );

        const error = await op.confirmation(3).catch((e: unknown) => e);

        // The search did not finish, so this is not known to be a reorg.
        expect(error).toBeInstanceOf(ConfirmationTimeoutError);
        expect(error).toMatchObject({
          offBranch: { inclusionBlockHash: validBlockHashA, headHash: validBlockHashC },
          cause: state === 'fails' ? expect.any(HttpResponseError) : undefined,
        });
      }
    );

    it('stops reading blocks once the confirmation subscription ends', async () => {
      const inclusion = chainBlock(validBlockHashA, 10, blockHash1, true);
      const second = chainBlock(validBlockHashB, 11, validBlockHashA);
      // Level 12 points to a branch where the operation is in a replacement block at level 10.
      const head = chainBlock(validBlockHashC, 12, validBlockHashE);
      const parent = chainBlock(validBlockHashE, 11, validBlockHashF);
      const replacement = chainBlock(validBlockHashF, 10, blockHash1, true);
      let resolveParent: (block: BlockResponse) => void = () => undefined;
      const readProvider = {
        getBlockHash: vi.fn().mockResolvedValue(validBlockHashF),
        getBlock: vi
          .fn()
          .mockReturnValueOnce(new Promise((resolve) => (resolveParent = resolve)))
          .mockResolvedValue(replacement),
      };
      const heads = new Subject<BlockResponse>();
      const op = new WalletOperation(
        opHash,
        { config: {}, readProvider } as unknown as Context,
        heads
      );
      const included: string[] = [];
      op['_includedInBlock'].subscribe((block) => included.push(block.hash));
      const subscription = op.confirmationObservable(3).subscribe();
      for (const block of [inclusion, second, head]) {
        heads.next(block);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      expect(readProvider.getBlock).toHaveBeenCalledTimes(1);

      subscription.unsubscribe();
      resolveParent(parent);
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(readProvider.getBlock).toHaveBeenCalledTimes(1);
      expect(included).toEqual([validBlockHashA]);
    });

    describe('timeout during an unfinished branch check', () => {
      const serverError = () =>
        new HttpResponseError('Http error response: (500)', 500, '', '', 'http://rpc');
      const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

      it('does not report a reorg when the search would have found the operation again', async () => {
        const genesis = hashAt(9999);
        const inclusion = chainBlock(hashAt(1), 10, genesis, true);
        // Replacement block at level 10 that also includes the operation.
        const replacement = chainBlock(hashAt(2), 10, genesis, true);
        const blocks = new Map([[replacement.hash, replacement]]);
        const heads: BlockResponse[] = [];
        for (let level = 11, parent = replacement.hash; level <= 40; level++) {
          const block = chainBlock(hashAt(100 + level), level, parent);
          blocks.set(block.hash, block);
          heads.push(block);
          parent = block.hash;
        }
        const readProvider = {
          getBlockHash: vi.fn().mockResolvedValue(replacement.hash),
          getBlock: vi.fn(async (hash: string) => {
            await new Promise((resolve) => setTimeout(resolve, 20));
            return blocks.get(hash);
          }),
        };
        const headSource = new Subject<BlockResponse>();
        const context = {
          config: { confirmationPollingTimeoutSecond: 0.1 },
          readProvider,
        } as unknown as Context;
        const op = new WalletOperation(
          opHash,
          context,
          createNewPollingBasedHeadObservable(headSource, context)
        );
        const pending = op.confirmation(31).catch((e: unknown) => e);
        headSource.next(inclusion);
        heads.forEach((head) => headSource.next(head));

        const error = await pending;

        // The search reads 30 blocks at 20 ms each and was stopped by the 100 ms timeout.
        expect(error).toBeInstanceOf(ConfirmationTimeoutError);
        expect(error).toMatchObject({
          offBranch: { inclusionBlockHash: inclusion.hash, headHash: heads[29].hash },
          cause: undefined,
        });
      });

      it('does not report a reorg from a fork head once later checks fail at the ancestor read', async () => {
        const genesis = hashAt(9998);
        const inclusion = chainBlock(hashAt(11), 10, genesis, true);
        const second = chainBlock(hashAt(12), 11, inclusion.hash);
        const fork10 = chainBlock(hashAt(13), 10, genesis);
        const fork11 = chainBlock(hashAt(14), 11, fork10.hash);
        const forkHead = chainBlock(hashAt(15), 12, fork11.hash);
        // Not a child of a head whose branch was checked, so the ancestor read is needed.
        const third = chainBlock(hashAt(16), 12, hashAt(18));
        const fourth = chainBlock(hashAt(17), 13, third.hash);
        let down = false;
        const readProvider = {
          getBlockHash: vi.fn(async () => {
            if (down) throw serverError();
            return fork10.hash;
          }),
          getBlock: vi.fn(async () => {
            throw serverError();
          }),
        };
        const heads = new Subject<BlockResponse>();
        const op = new WalletOperation(
          opHash,
          { config: {}, readProvider } as unknown as Context,
          heads
        );
        const pending = op.confirmation(3).catch((e: unknown) => e);
        for (const head of [inclusion, second, forkHead]) {
          heads.next(head);
          await flush();
        }
        down = true;
        for (const head of [third, fourth]) {
          heads.next(head);
          await flush();
        }
        heads.error(new ConfirmationTimeoutError('Confirmation polling timed out'));

        const error = await pending;

        expect(error).toBeInstanceOf(ConfirmationTimeoutError);
        expect(error).toMatchObject({ offBranch: undefined, cause: expect.any(HttpResponseError) });
      });

      // A finished search found the operation off the fork head; the canonical chain that
      // follows still includes it, but its checks fail.
      const forkThenCanonical = (seed: number) => {
        const genesis = hashAt(seed);
        const inclusion = chainBlock(hashAt(seed + 1), 10, genesis, true);
        const second = chainBlock(hashAt(seed + 2), 11, inclusion.hash);
        const fork10 = chainBlock(hashAt(seed + 3), 10, genesis);
        const fork11 = chainBlock(hashAt(seed + 4), 11, fork10.hash);
        const forkHead = chainBlock(hashAt(seed + 5), 12, fork11.hash);
        const forkChild = chainBlock(hashAt(seed + 6), 13, forkHead.hash);
        const third = chainBlock(hashAt(seed + 7), 12, second.hash);
        const fourth = chainBlock(hashAt(seed + 8), 13, third.hash);
        const fifth = chainBlock(hashAt(seed + 9), 14, fourth.hash);
        const blocks = new Map([fork10, fork11].map((block) => [block.hash, block]));
        const reads = { down: false, hang: false };
        const readProvider = {
          getBlockHash: vi.fn(async () => {
            if (reads.down) throw serverError();
            return fork10.hash;
          }),
          getBlock: vi.fn(async (hash: string) => {
            if (reads.hang) await new Promise(() => undefined);
            if (reads.down) throw serverError();
            return blocks.get(hash);
          }),
        };
        // Each confirmation call starts its own head stream, as polling does.
        let heads = new Subject<BlockResponse>();
        const op = new WalletOperation(
          opHash,
          { config: {}, readProvider } as unknown as Context,
          defer(() => (heads = new Subject<BlockResponse>()))
        );
        const push = async (...blocks: BlockResponse[]) => {
          for (const block of blocks) {
            heads.next(block);
            await flush();
          }
        };
        const timeOut = () =>
          heads.error(new ConfirmationTimeoutError('Confirmation polling timed out'));
        return {
          op,
          reads,
          push,
          timeOut,
          inclusion,
          second,
          forkHead,
          forkChild,
          third,
          fourth,
          fifth,
        };
      };

      it('does not report a reorg found on a fork head once later heads could not be checked', async () => {
        const chain = forkThenCanonical(9000);
        const pending = chain.op.confirmation(3).catch((e: unknown) => e);
        await chain.push(chain.inclusion, chain.second, chain.forkHead);
        chain.reads.down = true;
        await chain.push(chain.third, chain.fourth, chain.fifth);
        chain.timeOut();

        const error = await pending;

        expect(error).toBeInstanceOf(ConfirmationTimeoutError);
        expect(error).toMatchObject({
          offBranch: { inclusionBlockHash: chain.inclusion.hash, headHash: chain.forkHead.hash },
          cause: expect.any(HttpResponseError),
        });
      });

      it('does not report a reorg found by an earlier subscription once later heads could not be checked', async () => {
        const chain = forkThenCanonical(9100);
        const first = chain.op.confirmationObservable(3).subscribe({ error: () => undefined });
        await chain.push(chain.inclusion, chain.second, chain.forkHead);
        first.unsubscribe();
        chain.reads.down = true;

        const pending = chain.op.confirmation(3).catch((e: unknown) => e);
        await chain.push(chain.third, chain.fourth);
        chain.timeOut();

        const error = await pending;

        expect(error).toBeInstanceOf(ConfirmationTimeoutError);
        expect(error).toMatchObject({ cause: expect.any(HttpResponseError) });
      });

      it('reports a reorg found on a fork head while later heads extend it', async () => {
        const chain = forkThenCanonical(9200);
        const pending = chain.op.confirmation(3).catch((e: unknown) => e);
        await chain.push(chain.inclusion, chain.second, chain.forkHead);
        chain.reads.down = true;
        await chain.push(chain.forkChild);
        chain.timeOut();

        const error = await pending;

        expect(error).toBeInstanceOf(OperationReorgError);
        expect(error).toMatchObject({
          inclusionBlockHash: chain.inclusion.hash,
          headHash: chain.forkChild.hash,
        });
      });

      it('does not report a reorg while a newer head waits for the read of a skipped level', async () => {
        const chain = forkThenCanonical(9300);
        const pending = chain.op.confirmation(3).catch((e: unknown) => e);
        await chain.push(chain.inclusion, chain.second, chain.forkHead);
        chain.reads.hang = true;
        // Level 13 was skipped. The head at level 14 is on the branch that has the operation.
        await chain.push(chain.fifth);
        chain.timeOut();

        const error = await pending;

        expect(error).toBeInstanceOf(ConfirmationTimeoutError);
        expect(error).toMatchObject({
          offBranch: { inclusionBlockHash: chain.inclusion.hash, headHash: chain.forkHead.hash },
        });
      });

      it('does not repeat the reorg of an earlier confirmation call when no new head arrives', async () => {
        const chain = forkThenCanonical(9400);
        const first = chain.op.confirmation(3).catch((e: unknown) => e);
        await chain.push(chain.inclusion, chain.second, chain.forkHead);
        chain.timeOut();
        expect(await first).toBeInstanceOf(OperationReorgError);

        const second = chain.op.confirmation(3).catch((e: unknown) => e);
        await flush();
        chain.timeOut();

        const error = await second;

        expect(error).toBeInstanceOf(ConfirmationTimeoutError);
        expect(error).toMatchObject({
          offBranch: { inclusionBlockHash: chain.inclusion.hash, headHash: chain.forkHead.hash },
        });
      });

      it('reports the reorg again when a later confirmation call sees a head that extends the fork', async () => {
        const chain = forkThenCanonical(9500);
        const first = chain.op.confirmation(3).catch((e: unknown) => e);
        await chain.push(chain.inclusion, chain.second, chain.forkHead);
        chain.timeOut();
        await first;

        const second = chain.op.confirmation(3).catch((e: unknown) => e);
        await chain.push(chain.forkChild);
        chain.timeOut();

        const error = await second;

        expect(error).toBeInstanceOf(OperationReorgError);
        expect(error).toMatchObject({ headHash: chain.forkChild.hash });
      });

      it('does not carry an unfinished check into a later confirmation call', async () => {
        const genesis = hashAt(9997);
        const inclusion = chainBlock(hashAt(21), 10, genesis, true);
        const second = chainBlock(hashAt(22), 11, inclusion.hash);
        const fork10 = chainBlock(hashAt(23), 10, genesis);
        const fork11 = chainBlock(hashAt(24), 11, fork10.hash);
        const forkHead = chainBlock(hashAt(25), 12, fork11.hash);
        // Not a child of a head whose branch was checked, so the ancestor read is needed.
        const third = chainBlock(hashAt(26), 12, hashAt(28));
        const fourth = chainBlock(hashAt(27), 13, third.hash);
        let down = false;
        const readProvider = {
          getBlockHash: vi.fn(async () => {
            if (down) throw serverError();
            return fork10.hash;
          }),
          // The search on the fork head never finishes.
          getBlock: vi.fn(() => new Promise(() => undefined)),
        };
        const heads = new Subject<BlockResponse>();
        const op = new WalletOperation(
          opHash,
          { config: {}, readProvider } as unknown as Context,
          heads
        );
        const first = op.confirmationObservable(3).subscribe();
        for (const head of [inclusion, second, forkHead]) {
          heads.next(head);
          await flush();
        }
        first.unsubscribe();
        down = true;

        const pending = op.confirmation(3).catch((e: unknown) => e);
        for (const head of [third, fourth]) {
          heads.next(head);
          await flush();
        }
        heads.error(new ConfirmationTimeoutError('Confirmation polling timed out'));

        const error = await pending;

        expect(error).toBeInstanceOf(ConfirmationTimeoutError);
        expect(error).toMatchObject({ offBranch: undefined, cause: expect.any(HttpResponseError) });
      });
    });

    const timedOut = () =>
      timer(0).pipe(
        map(() => {
          throw new ConfirmationTimeoutError('Confirmation polling timed out');
        })
      );

    it.each([
      ['one level', 1],
      ['two levels', 2],
    ])(
      'finds the operation %s below the old inclusion level after a deeper reorg',
      async (_, depth) => {
        // Old branch: 9 <- 10 <- 11 <- 12 with the operation in 12.
        const shared = validBlockHashF;
        const old10 = chainBlock(hashAt(41), 10, shared);
        const old11 = chainBlock(hashAt(42), 11, depth === 1 ? old10.hash : hashAt(40));
        const inclusion = chainBlock(validBlockHashA, 12, old11.hash, true);
        // New branch: it leaves the old one below the new inclusion and includes the operation
        // again at level 12 - depth.
        const new10 = depth === 2 ? chainBlock(hashAt(43), 10, shared, true) : old10;
        const new11 = chainBlock(hashAt(44), 11, new10.hash, depth === 1);
        const new12 = chainBlock(validBlockHashB, 12, new11.hash);
        const new13 = chainBlock(validBlockHashC, 13, new12.hash);
        const blocks = new Map([new10, new11, new12].map((block) => [block.hash, block]));
        const readProvider = {
          getBlock: vi.fn(async (hash: string) => blocks.get(hash)),
          // Only the old branch is asked for an ancestor: the block below old level 11.
          getBlockHash: vi.fn(async () => (depth === 1 ? old10.hash : hashAt(40))),
        };
        const op = new WalletOperation(
          opHash,
          { config: {}, readProvider } as unknown as Context,
          concat(of(inclusion, new12, new13), timedOut())
        );

        const result = await op.confirmation(2);

        // Level 12 only replaces the old inclusion block. The search runs at level 13.
        expect(result).toMatchObject({
          block: new13,
          currentConfirmation: depth + 2,
          completed: true,
        });
        expect(await op['getInclusionBlock']()).toBe(depth === 1 ? new11 : new10);
      }
    );

    it('reports a reorg when the new branch reaches the shared block without the operation', async () => {
      const old10 = chainBlock(hashAt(51), 10, validBlockHashF);
      const old11 = chainBlock(hashAt(52), 11, old10.hash);
      const inclusion = chainBlock(validBlockHashA, 12, old11.hash, true);
      const new11 = chainBlock(hashAt(53), 11, old10.hash);
      const new12 = chainBlock(validBlockHashB, 12, new11.hash);
      const new13 = chainBlock(validBlockHashC, 13, new12.hash);
      const blocks = new Map([new11, new12].map((block) => [block.hash, block]));
      const readProvider = {
        getBlock: vi.fn(async (hash: string) => blocks.get(hash)),
        getBlockHash: vi.fn(async () => old10.hash),
      };
      const op = new WalletOperation(
        opHash,
        { config: {}, readProvider } as unknown as Context,
        concat(of(inclusion, new12, new13), timedOut())
      );

      await expect(op.confirmation(2)).rejects.toThrow(OperationReorgError);
      // The search reads levels 12 and 11 of the new branch and stops at level 10, which both
      // branches share.
      expect(readProvider.getBlock.mock.calls).toEqual([[new12.hash], [new11.hash]]);
      expect(readProvider.getBlockHash.mock.calls).toEqual([[`${old11.hash}~1`]]);
    });

    it('does not complete on a head that a replacement arrived for during its branch check', async () => {
      const inclusion = chainBlock(validBlockHashA, 10, blockHash1, true);
      // Both level 12 heads sit on level 11 blocks that the wallet has not seen.
      const head = chainBlock(validBlockHashC, 12, hashAt(61));
      const replacement = chainBlock(validBlockHashD, 12, hashAt(62));
      let answerFirstCheck: (hash: string) => void = () => undefined;
      const readProvider = {
        getBlockHash: vi
          .fn()
          // The check of `head` finds the inclusion block on its branch, but answers late.
          .mockImplementationOnce(() => new Promise((resolve) => (answerFirstCheck = resolve)))
          // The replacement has another block at the inclusion level.
          .mockResolvedValue(validBlockHashE),
        getBlock: vi.fn(async (block: string | number) =>
          // Level 11 as the node showed it when the wallet read the skipped level.
          block === 11
            ? chainBlock(hashAt(63), 11, validBlockHashA)
            : block === hashAt(62)
              ? chainBlock(hashAt(62), 11, validBlockHashE)
              : chainBlock(validBlockHashE, 10, blockHash1)
        ),
      };
      const heads = new Subject<BlockResponse>();
      const op = new WalletOperation(
        opHash,
        { config: {}, readProvider } as unknown as Context,
        heads
      );
      const events: string[] = [];
      const error = new Promise((resolve) =>
        op.confirmationObservable(3).subscribe({
          next: ({ block, currentConfirmation, completed }) =>
            events.push(`${block.header.level}:${currentConfirmation}:${completed}`),
          error: resolve,
        })
      );

      heads.next(inclusion);
      heads.next(head);
      await new Promise((resolve) => setTimeout(resolve, 0));
      heads.next(replacement);
      answerFirstCheck(validBlockHashA);
      await new Promise((resolve) => setTimeout(resolve, 0));
      heads.error(new ConfirmationTimeoutError('Confirmation polling timed out'));

      expect(await error).toBeInstanceOf(OperationReorgError);
      expect(events).toEqual(['10:1:false', '11:2:false']);
    });

    it('completes on a head once a newer head that extends it is confirmed by one read', async () => {
      const inclusion = chainBlock(validBlockHashA, 10, blockHash1, true);
      const head = chainBlock(validBlockHashC, 12, hashAt(71));
      // Two levels above `head`, on the same branch.
      const newer = chainBlock(validBlockHashD, 14, hashAt(72));
      let answerFirstCheck: (hash: string) => void = () => undefined;
      const readProvider = {
        getBlockHash: vi
          .fn()
          .mockImplementationOnce(() => new Promise((resolve) => (answerFirstCheck = resolve)))
          .mockResolvedValue(head.hash),
        getBlock: vi.fn(async (level: number) =>
          level === 11
            ? chainBlock(hashAt(73), 11, validBlockHashA)
            : chainBlock(hashAt(72), 13, head.hash)
        ),
      };
      const heads = new Subject<BlockResponse>();
      const op = new WalletOperation(
        opHash,
        { config: {}, readProvider } as unknown as Context,
        heads
      );
      const pending = op.confirmation(3);

      heads.next(inclusion);
      heads.next(head);
      await new Promise((resolve) => setTimeout(resolve, 0));
      heads.next(newer);
      answerFirstCheck(validBlockHashA);

      expect(await pending).toMatchObject({ block: head, currentConfirmation: 3, completed: true });
      expect(readProvider.getBlockHash.mock.calls).toEqual([
        [`${validBlockHashC}~2`],
        [`${validBlockHashD}~2`],
      ]);
    });

    it('ignores a failed read of a skipped level once a newer head has arrived', async () => {
      const inclusion = chainBlock(validBlockHashA, 10, blockHash1, true);
      const level11 = chainBlock(validBlockHashB, 11, validBlockHashA);
      const level12 = chainBlock(validBlockHashC, 12, validBlockHashB);
      const level13 = chainBlock(validBlockHashD, 13, validBlockHashC);
      let failFirstRead: (error: Error) => void = () => undefined;
      const readProvider = {
        getBlock: vi
          .fn()
          .mockImplementationOnce(() => new Promise((_, reject) => (failFirstRead = reject)))
          .mockImplementation(async (level: number) => (level === 11 ? level11 : level12)),
      };
      const heads = new Subject<BlockResponse>();
      const op = new WalletOperation(
        opHash,
        { config: {}, readProvider } as unknown as Context,
        heads
      );
      const pending = op.confirmation(3);

      heads.next(inclusion);
      heads.next(level12);
      await new Promise((resolve) => setTimeout(resolve, 0));
      heads.next(level13);
      failFirstRead(new HttpResponseError('Http error response: (500)', 500, '', '', 'http://rpc'));

      expect(await pending).toMatchObject({ currentConfirmation: 3, completed: true });
    });

    it('restarts the count when a reorg moves the inclusion to a later level', async () => {
      const inclusion = chainBlock(validBlockHashA, 10, blockHash1, true);
      const onInclusion = chainBlock(validBlockHashB, 11, validBlockHashA);
      // Level 10 was replaced by a block without the operation; level 11 includes it again.
      const reincluded = chainBlock(validBlockHashC, 11, validBlockHashD, true);
      const second = chainBlock(validBlockHashE, 12, validBlockHashC);
      const third = chainBlock(validBlockHashF, 13, validBlockHashE);
      const readProvider = { getBlockHash: vi.fn().mockResolvedValue(validBlockHashC) };
      const heads = new Subject<BlockResponse>();
      const op = new WalletOperation(
        opHash,
        { config: {}, readProvider } as unknown as Context,
        heads
      );
      const events: string[] = [];
      const done = vi.fn();
      op.confirmationObservable(3).subscribe({
        next: ({ block, currentConfirmation }) =>
          events.push(`${block.header.level}:${currentConfirmation}`),
        complete: done,
      });

      for (const head of [inclusion, onInclusion, reincluded, second, third]) {
        heads.next(head);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }

      // Confirmations count blocks on top of the inclusion on the current branch.
      expect(events).toEqual(['10:1', '11:2', '11:1', '12:2', '13:3']);
      expect(done).toHaveBeenCalledOnce();
      // Each head extends the one before it, so no branch read is needed.
      expect(readProvider.getBlockHash).not.toHaveBeenCalled();
    });
  });
});

import { settleInOrder } from '../src/settle-in-order';

describe('settleInOrder', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const after = <T>(ms: number, value: T) =>
    new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));
  const failAfter = (ms: number, error: Error) =>
    new Promise<never>((_, reject) => setTimeout(() => reject(error), ms));

  const settledAt = (promise: Promise<unknown>) => {
    const outcome: { at?: number; value?: unknown; error?: unknown } = {};
    promise.then(
      (value) => Object.assign(outcome, { at: Date.now(), value }),
      (error: unknown) => Object.assign(outcome, { at: Date.now(), error })
    );
    return outcome;
  };

  it('resolves to the values in order', async () => {
    const start = Date.now();
    const outcome = settledAt(settleInOrder([after(30, 'a'), after(10, 'b'), after(20, 'c')]));

    await vi.advanceTimersByTimeAsync(30);

    expect(outcome).toEqual({ at: start + 30, value: ['a', 'b', 'c'] });
  });

  it('rejects when the first read fails, without waiting for the others', async () => {
    const failure = new Error('constants');
    const start = Date.now();
    const outcome = settledAt(
      settleInOrder([failAfter(0, failure), after(1500, 'branch'), after(1500, 'counter')])
    );

    await vi.advanceTimersByTimeAsync(0);

    expect(outcome).toEqual({ at: start, error: failure });
  });

  it('waits for earlier reads and rejects with the earliest failure in order', async () => {
    const first = new Error('first');
    const second = new Error('second');
    const start = Date.now();
    const outcome = settledAt(
      settleInOrder([
        after(100, 'a'),
        failAfter(200, first),
        failAfter(0, second),
        after(1500, 'd'),
      ])
    );

    await vi.advanceTimersByTimeAsync(199);
    expect(outcome).toEqual({});

    await vi.advanceTimersByTimeAsync(1);
    expect(outcome).toEqual({ at: start + 200, error: first });
  });

  it('rejects with an earlier read failing later than a later read', async () => {
    const early = new Error('early');
    const late = new Error('late');
    const start = Date.now();
    const outcome = settledAt(settleInOrder([failAfter(300, early), failAfter(0, late)]));

    await vi.advanceTimersByTimeAsync(300);

    expect(outcome).toEqual({ at: start + 300, error: early });
  });

  it('resolves an empty list', async () => {
    await expect(settleInOrder([])).resolves.toEqual([]);
  });
});

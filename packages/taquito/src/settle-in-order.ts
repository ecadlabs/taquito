/**
 * Wait for independent reads started together. If any fails, reject with the failure of the
 * earliest read in `reads`, as the same reads awaited one after another would. The rejection
 * comes as soon as that read has failed and every read before it has resolved, without waiting
 * for the reads after it.
 *
 * @internal
 */
export function settleInOrder<T extends readonly unknown[] | []>(reads: {
  readonly [K in keyof T]: Promise<T[K]>;
}): Promise<T> {
  const pending = reads as readonly Promise<unknown>[];
  return new Promise((resolve, reject) => {
    const results: PromiseSettledResult<unknown>[] = new Array(pending.length);
    // Index of the first read whose result is not known yet.
    let next = 0;
    const advance = () => {
      while (next < pending.length && results[next] !== undefined) {
        const result = results[next];
        if (result.status === 'rejected') {
          reject(result.reason);
          return;
        }
        next++;
      }
      if (next === pending.length) {
        resolve(results.map((result) => (result as PromiseFulfilledResult<unknown>).value) as T);
      }
    };
    pending.forEach((read, index) => {
      Promise.resolve(read).then(
        (value) => {
          results[index] = { status: 'fulfilled', value };
          advance();
        },
        (reason: unknown) => {
          results[index] = { status: 'rejected', reason };
          advance();
        }
      );
    });
    advance();
  });
}

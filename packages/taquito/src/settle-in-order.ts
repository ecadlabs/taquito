/**
 * Wait for independent reads started together. If any fails, reject with the failure of the
 * earliest read in `reads`, as the same reads awaited one after another would.
 *
 * @internal
 */
export async function settleInOrder<T extends readonly unknown[] | []>(reads: {
  readonly [K in keyof T]: Promise<T[K]>;
}): Promise<T> {
  const results = await Promise.allSettled(reads as readonly Promise<unknown>[]);
  return results.map((result) => {
    if (result.status === 'rejected') throw result.reason;
    return result.value;
  }) as unknown as T;
}

import { beforeEach, afterEach, it, expect, vi } from 'vitest';

// Browsers have no process.env, so retry settings must also be reachable from code.
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubEnv('TAQUITO_HTTP_RETRY_COUNT', '3');
  vi.stubEnv('TAQUITO_HTTP_RETRY_BASE_MS', '0');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const unavailable = () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementation(async () => new Response('down', { status: 503 }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
};

const load = async () => (await import('../src/taquito-http-utils')).HttpBackend;

const settle = async (request: Promise<unknown>) => {
  const checked = expect(request).rejects.toMatchObject({ status: 503 });
  await vi.runAllTimersAsync();
  await checked;
};

const read = { url: 'https://rpc.example/chains/main/blocks/head/header' };
const inject = {
  url: 'https://rpc.example/injection/operation',
  method: 'POST' as const,
};

it('uses the constructor retry count instead of the environment', async () => {
  const fetch = unavailable();
  const HttpBackend = await load();
  await settle(new HttpBackend(30000, { retryCount: 0 }).createRequest(read));
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('uses the constructor base delay instead of the environment', async () => {
  vi.stubEnv('TAQUITO_HTTP_RETRY_BASE_MS', '10000');
  vi.spyOn(Math, 'random').mockReturnValue(0);
  const fetch = unavailable();
  const HttpBackend = await load();
  const pending = new HttpBackend(30000, { retryCount: 1, retryBaseMs: 50 }).createRequest(read);
  const checked = expect(pending).rejects.toMatchObject({ status: 503 });
  await vi.advanceTimersByTimeAsync(49);
  expect(fetch).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  await checked;
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('falls back to the environment for options left out', async () => {
  const fetch = unavailable();
  const HttpBackend = await load();
  await settle(new HttpBackend(30000, { retryTransient500: false }).createRequest(read));
  expect(fetch).toHaveBeenCalledTimes(4);
});

it('applies the constructor retry count to injections too', async () => {
  const fetch = unavailable();
  const HttpBackend = await load();
  await settle(new HttpBackend(30000, { retryCount: 2 }).createRequest(inject, '"00"'));
  expect(fetch).toHaveBeenCalledTimes(3);
});

it.each([
  { retryCount: -1 },
  { retryCount: 1.5 },
  { retryCount: Number.NaN },
  { retryBaseMs: -1 },
  { retryBaseMs: Number.POSITIVE_INFINITY },
])('rejects %o', async (options) => {
  const HttpBackend = await load();
  expect(() => new HttpBackend(30000, options)).toThrow(RangeError);
});

// setTimeout fires delays of 2^31 ms or more after 1 ms, so a large backoff would retry at once.
it.each([
  { retryCount: 1, retryBaseMs: 2 ** 31, waits: [30000] },
  { retryCount: 2, retryBaseMs: 20000, waits: [20000, 30000] },
])('caps each backoff at 30 seconds (%o)', async ({ waits, ...options }) => {
  vi.spyOn(Math, 'random').mockReturnValue(0);
  const fetch = unavailable();
  const HttpBackend = await load();
  const pending = new HttpBackend(30000, options).createRequest(read);
  const checked = expect(pending).rejects.toMatchObject({ status: 503 });
  for (const [retry, wait] of waits.entries()) {
    await vi.advanceTimersByTimeAsync(wait - 1);
    expect(fetch).toHaveBeenCalledTimes(retry + 1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(retry + 2);
  }
  await checked;
});

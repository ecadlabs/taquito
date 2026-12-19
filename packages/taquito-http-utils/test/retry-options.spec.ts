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

// Returns the time between consecutive requests, with Math.random returning `draws` in turn.
const delaysBetweenRequests = async (
  options: { retryCount: number; retryBaseMs: number },
  draws: number[]
) => {
  vi.spyOn(Math, 'random').mockImplementation(() => draws.shift() ?? 0);
  const sentAt: number[] = [];
  unavailable().mockImplementation(async () => {
    sentAt.push(Date.now());
    return new Response('down', { status: 503 });
  });
  const HttpBackend = await load();
  await settle(new HttpBackend(30000, options).createRequest(read));
  return sentAt.slice(1).map((time, index) => time - sentAt[index]);
};

// setTimeout fires delays of 2^31 ms or more after 1 ms, so a large backoff would retry at once.
// Capped backoffs keep their jitter so that clients do not retry in lockstep.
// Below the cap the documented `retryBaseMs * 2^n` plus jitter applies unchanged.
it.each([
  { retryCount: 1, retryBaseMs: 2 ** 31, draws: [0], delays: [29999] },
  { retryCount: 1, retryBaseMs: 2 ** 31, draws: [0.9999], delays: [15001] },
  { retryCount: 2, retryBaseMs: 12000, draws: [0, 0], delays: [12000, 24000] },
  {
    retryCount: 6,
    retryBaseMs: 5000,
    draws: [0, 0.5, 0.99, 0.25, 0.75, 0.1],
    delays: [5000, 12500, 24950, 28749, 26249, 29499],
  },
])('keeps each backoff under 30 seconds (%o)', async ({ draws, delays, ...options }) => {
  expect(await delaysBetweenRequests(options, [...draws])).toEqual(delays);
});

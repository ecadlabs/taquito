import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import { HttpResponseError } from '@taquito/http-utils';
import {
  DEFAULT_SHADOWNET_FALLBACK_RPCS,
  FailoverHttpBackend,
  type FailoverSchedule,
  isTransientHttp500Body,
  resolveShadownetRpcFailoverUrls,
} from '../failover-http-backend';

describe('resolveShadownetRpcFailoverUrls', () => {
  it('returns primary followed by deduplicated default trusted Shadownet RPCs', () => {
    const urls = resolveShadownetRpcFailoverUrls('https://rpc.shadownet.teztnets.com/', undefined);
    expect(urls).toEqual([
      'https://rpc.shadownet.teztnets.com',
      ...DEFAULT_SHADOWNET_FALLBACK_RPCS,
    ]);
  });

  it('deduplicates when primary is already in the fallback list', () => {
    const urls = resolveShadownetRpcFailoverUrls('https://tezos-shadownet.octez.io/', undefined);
    expect(urls[0]).toBe('https://tezos-shadownet.octez.io');
    expect(new Set(urls).size).toBe(urls.length);
  });

  it('disables failover when SHADOWNET_FALLBACK_RPCS=none', () => {
    expect(resolveShadownetRpcFailoverUrls('https://rpc.shadownet.teztnets.com', 'none')).toEqual([
      'https://rpc.shadownet.teztnets.com',
    ]);
  });
});

describe('FailoverHttpBackend', () => {
  const originalFetch = globalThis.fetch;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('fails over from primary HTML 500 to secondary RPC and emits diagnostics', async () => {
    const diagnostics: Record<string, unknown>[] = [];
    fetchMock
      .mockResolvedValueOnce(
        new Response('<html>500 Internal Server Error</html>', { status: 500 })
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ level: 42 }), { status: 200 }));

    const backend = new FailoverHttpBackend(
      'https://primary.example',
      ['https://secondary.example'],
      { onDiagnostic: (payload) => diagnostics.push(payload) }
    );

    const result = await backend.createRequest({
      url: 'https://primary.example/chains/main/blocks/head/header',
    });

    expect(result).toEqual({ level: 42 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe(
      'https://secondary.example/chains/main/blocks/head/header'
    );
    expect(diagnostics.some((d) => d.stage === 'http-500-body' && d.transient === true)).toBe(true);
    expect(
      diagnostics.some(
        (d) =>
          d.stage === 'rpc-failover' &&
          d.fromEndpoint === 'https://primary.example' &&
          d.toEndpoint === 'https://secondary.example'
      )
    ).toBe(true);
  });

  it('does not fail over on real Tezos protocol 500 errors', async () => {
    const diagnostics: Record<string, unknown>[] = [];
    const protoBody = JSON.stringify([
      { kind: 'permanent', id: 'proto.025.contract.balance_too_low' },
    ]);
    fetchMock.mockResolvedValueOnce(new Response(protoBody, { status: 500 }));

    const backend = new FailoverHttpBackend(
      'https://primary.example',
      ['https://secondary.example'],
      { onDiagnostic: (payload) => diagnostics.push(payload) }
    );

    await expect(
      backend.createRequest({
        url: 'https://primary.example/chains/main/blocks/head/helpers/scripts/simulate_operation',
        method: 'POST',
      })
    ).rejects.toBeInstanceOf(HttpResponseError);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(diagnostics.some((d) => d.stage === 'http-500-body' && d.transient === false)).toBe(
      true
    );
    expect(diagnostics.some((d) => d.stage === 'rpc-failover')).toBe(false);
  });

  it('never fails over POST /injection/operation on 500', async () => {
    fetchMock.mockResolvedValueOnce(new Response('Internal Server Error', { status: 500 }));

    const backend = new FailoverHttpBackend('https://primary.example', [
      'https://secondary.example',
    ]);

    await expect(
      backend.createRequest(
        {
          url: 'https://primary.example/injection/operation',
          method: 'POST',
        },
        'deadbeef'
      )
    ).rejects.toBeInstanceOf(HttpResponseError);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not fail over 404 responses', async () => {
    fetchMock.mockResolvedValueOnce(new Response('Not Found', { status: 404 }));

    const backend = new FailoverHttpBackend('https://primary.example', [
      'https://secondary.example',
    ]);

    await expect(
      backend.createRequest({
        url: 'https://primary.example/chains/main/blocks/head/context/contracts/tz1/storage',
      })
    ).rejects.toBeInstanceOf(HttpResponseError);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fails over a 404 for a block hash that the primary has not seen yet', async () => {
    const hash = 'BLTmVfy4zN9wQyzbKsoqHH1SeQ7Toy1AXZuvwMm6MFJnHvBzRtp';
    fetchMock.mockResolvedValueOnce(new Response('', { status: 404 })).mockResolvedValueOnce(
      new Response(JSON.stringify({ level: 7 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );

    const backend = new FailoverHttpBackend('https://primary.example', [
      'https://secondary.example',
    ]);

    await expect(
      backend.createRequest({ url: `https://primary.example/chains/main/blocks/${hash}/header` })
    ).resolves.toEqual({ level: 7 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][0])).toBe(
      `https://secondary.example/chains/main/blocks/${hash}/header`
    );
  });

  it('does not fail over a 404 for a missing item in the context of a known block', async () => {
    const hash = 'BLTmVfy4zN9wQyzbKsoqHH1SeQ7Toy1AXZuvwMm6MFJnHvBzRtp';
    fetchMock.mockResolvedValueOnce(new Response('', { status: 404 }));

    const backend = new FailoverHttpBackend('https://primary.example', [
      'https://secondary.example',
    ]);

    await expect(
      backend.createRequest({
        url: `https://primary.example/chains/main/blocks/${hash}/context/big_maps/999999999`,
      })
    ).rejects.toMatchObject({ status: 404 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fails over on a timeout to secondary RPC', async () => {
    fetchMock
      .mockImplementationOnce(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) =>
            init.signal?.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError'))
            )
          )
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ level: 99 }), { status: 200 }));
    const diagnostics: Record<string, unknown>[] = [];
    const backend = new FailoverHttpBackend(
      'https://primary.example',
      ['https://secondary.example'],
      { timeout: 50, onDiagnostic: (payload) => diagnostics.push(payload) }
    );

    const result = await backend.createRequest({
      url: 'https://primary.example/chains/main/blocks/head/header',
    });

    expect(result).toEqual({ level: 99 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(diagnostics.find((d) => d.stage === 'rpc-failover')).toMatchObject({
      errorName: 'HttpTimeoutError',
    });
  });

  // CI run 50384717685: the primary answered 503, so the branch, forge and preapply came from the
  // fallback, while the injection went to the primary, which did not know the branch yet.
  it('sends the injection to the endpoint that served the branch after a failover', async () => {
    const branch = 'BLHnM65uAXDV7LrppKf3HLLPvccKDnfXVFQ2qxSiUXJ1eR3MaCB';
    const unknownBranch = JSON.stringify([
      { kind: 'permanent', id: 'async_injection_failed' },
      { kind: 'temporary', id: 'failure', msg: 'Unknown branch (BLHnM65uAXDV), cannot inject.' },
    ]);
    const calls: string[] = [];
    let primaryAnswers = 0;
    fetchMock.mockImplementation(async (input: string) => {
      const url = new URL(String(input));
      calls.push(`${url.origin}${url.pathname}`);
      if (url.origin === 'https://primary.example') {
        // Two 503s, then back up but behind the fallback.
        if (primaryAnswers++ < 2) return new Response('Service Unavailable', { status: 503 });
        if (url.pathname === '/injection/operation') {
          return new Response(unknownBranch, { status: 500 });
        }
        return new Response(JSON.stringify('BLprimary'), { status: 200 });
      }
      if (url.pathname === '/injection/operation') {
        return new Response(JSON.stringify('ooInjected'), { status: 200 });
      }
      return new Response(JSON.stringify(branch), { status: 200 });
    });
    const backend = new FailoverHttpBackend(
      'https://primary.example',
      ['https://secondary.example'],
      { schedule: { endpointRetryDelayMs: 0 } }
    );

    await expect(
      backend.createRequest({ url: 'https://primary.example/chains/main/blocks/head~2/hash' })
    ).resolves.toBe(branch);
    await expect(
      backend.createRequest(
        { url: 'https://primary.example/injection/operation', method: 'POST' },
        'deadbeef'
      )
    ).resolves.toBe('ooInjected');

    expect(calls).toEqual([
      'https://primary.example/chains/main/blocks/head~2/hash',
      'https://primary.example/chains/main/blocks/head~2/hash',
      'https://secondary.example/chains/main/blocks/head~2/hash',
      'https://secondary.example/injection/operation',
    ]);
  });

  it('stays on the fallback until it fails, then tries the primary again', async () => {
    const calls: string[] = [];
    let primaryDown = true;
    let secondaryDown = false;
    fetchMock.mockImplementation(async (input: string) => {
      const { origin } = new URL(String(input));
      calls.push(origin);
      const down = origin === 'https://primary.example' ? primaryDown : secondaryDown;
      return down
        ? new Response('Service Unavailable', { status: 503 })
        : new Response(JSON.stringify({ origin }), { status: 200 });
    });
    const backend = new FailoverHttpBackend(
      'https://primary.example',
      ['https://secondary.example'],
      { schedule: { endpointRetryDelayMs: 0 } }
    );
    const header = { url: 'https://primary.example/chains/main/blocks/head/header' };

    await backend.createRequest(header);
    primaryDown = false;
    await backend.createRequest(header);
    secondaryDown = true;
    await backend.createRequest(header);
    await backend.createRequest(header);

    expect(calls).toEqual([
      'https://primary.example',
      'https://primary.example',
      'https://secondary.example',
      'https://secondary.example',
      'https://secondary.example',
      'https://secondary.example',
      'https://primary.example',
      'https://primary.example',
    ]);
  });

  // config.ts builds one backend for `lib` and one per `createAddress()` toolkit.
  it('moves every backend that shares the current endpoint', async () => {
    const calls: string[] = [];
    fetchMock.mockImplementation(async (input: string) => {
      const url = new URL(String(input));
      calls.push(`${url.origin}${url.pathname}`);
      return url.origin === 'https://primary.example'
        ? new Response('Service Unavailable', { status: 503 })
        : new Response(JSON.stringify('ok'), { status: 200 });
    });
    const currentEndpoint = {};
    const create = () =>
      new FailoverHttpBackend('https://primary.example', ['https://secondary.example'], {
        currentEndpoint,
        schedule: { endpointRetryDelayMs: 0 },
      });
    const lib = create();
    const created = create();

    await lib.createRequest({ url: 'https://primary.example/chains/main/blocks/head/header' });
    await created.createRequest(
      { url: 'https://primary.example/injection/operation', method: 'POST' },
      'deadbeef'
    );

    expect(calls).toEqual([
      'https://primary.example/chains/main/blocks/head/header',
      'https://primary.example/chains/main/blocks/head/header',
      'https://secondary.example/chains/main/blocks/head/header',
      'https://secondary.example/injection/operation',
    ]);
  });

  it('starts on its primary when the shared endpoint is not in its list', async () => {
    const calls: string[] = [];
    fetchMock.mockImplementation(async (input: string) => {
      calls.push(new URL(String(input)).origin);
      return new Response(JSON.stringify('ok'), { status: 200 });
    });
    const backend = new FailoverHttpBackend(
      'https://primary.example',
      ['https://secondary.example'],
      { currentEndpoint: { url: 'https://elsewhere.example' } }
    );

    await backend.createRequest({ url: 'https://primary.example/chains/main/blocks/head/header' });
    await backend.createRequest(
      { url: 'https://primary.example/injection/operation', method: 'POST' },
      'deadbeef'
    );

    expect(calls).toEqual(['https://primary.example', 'https://primary.example']);
  });

  it('keeps the switch when a request that started before it is answered by the primary', async () => {
    const calls: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    fetchMock.mockImplementation(async (input: string) => {
      const url = new URL(String(input));
      calls.push(`${url.origin}${url.pathname}`);
      if (url.origin === 'https://primary.example') {
        if (url.pathname.endsWith('/hash')) {
          await gate;
          return new Response(JSON.stringify('BLslow'), { status: 200 });
        }
        return new Response('Service Unavailable', { status: 503 });
      }
      return new Response(JSON.stringify('ok'), { status: 200 });
    });
    const backend = new FailoverHttpBackend(
      'https://primary.example',
      ['https://secondary.example'],
      { schedule: { endpointRetryDelayMs: 0 } }
    );

    const slow = backend.createRequest({
      url: 'https://primary.example/chains/main/blocks/head~2/hash',
    });
    await backend.createRequest({ url: 'https://primary.example/chains/main/blocks/head/header' });
    release();
    await expect(slow).resolves.toBe('BLslow');
    await backend.createRequest(
      { url: 'https://primary.example/injection/operation', method: 'POST' },
      'deadbeef'
    );

    expect(calls.at(-1)).toBe('https://secondary.example/injection/operation');
  });

  it('goes round four endpoints in order from the current one', async () => {
    const [primary, b, c, d] = [
      'https://primary.example',
      'https://b.example',
      'https://c.example',
      'https://d.example',
    ];
    const down = new Set([primary]);
    const calls: string[] = [];
    fetchMock.mockImplementation(async (input: string) => {
      const { origin } = new URL(String(input));
      calls.push(origin);
      return down.has(origin)
        ? new Response('Service Unavailable', { status: 503 })
        : new Response(JSON.stringify({ origin }), { status: 200 });
    });
    const backend = new FailoverHttpBackend(primary, [b, c, d], {
      schedule: { endpointRetryDelayMs: 0 },
    });
    const header = { url: `${primary}/chains/main/blocks/head/header` };

    await backend.createRequest(header);
    down.add(b);
    await backend.createRequest(header);
    down.add(c);
    await backend.createRequest(header);
    down.add(d);
    down.delete(primary);
    await backend.createRequest(header);

    expect(calls).toEqual([primary, primary, b, b, b, c, c, c, d, d, d, primary]);
  });

  it('classifies transient vs protocol 500 bodies accurately', () => {
    expect(isTransientHttp500Body('<html>500</html>')).toBe(true);
    expect(
      isTransientHttp500Body(JSON.stringify([{ kind: 'temporary', id: 'store.missing_key' }]))
    ).toBe(true);
    expect(
      isTransientHttp500Body(
        JSON.stringify([{ kind: 'branch', id: 'proto.025.contract.counter_in_the_past' }])
      )
    ).toBe(false);
    expect(
      isTransientHttp500Body(JSON.stringify([{ id: 'proto.025.gas_exhausted.operation' }]))
    ).toBe(false);
  });
});

// Fake endpoints on fake time, with the retry settings that Shadownet CI uses.
describe('FailoverHttpBackend timing with TAQUITO_HTTP_RETRY_COUNT=7', () => {
  const endpoints = [
    'https://primary.example',
    'https://a.example',
    'https://b.example',
    'https://c.example',
  ];
  const header = '/chains/main/blocks/head/header';
  let calls: string[];

  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.stubEnv('TAQUITO_HTTP_RETRY_COUNT', '7');
    vi.stubEnv('TAQUITO_HTTP_RETRY_BASE_MS', '1000');
    calls = [];
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  // `status` gives each endpoint's HTTP status for a request made `elapsedMs` after the start.
  const serve = (status: (origin: string, elapsedMs: number) => number) => {
    const startedAt = Date.now();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        const { origin } = new URL(input);
        calls.push(origin);
        const code = status(origin, Date.now() - startedAt);
        return code === 200
          ? new Response(JSON.stringify({ level: 1 }), { status: 200 })
          : new Response(code === 404 ? '' : 'Service Unavailable', { status: code });
      })
    );
  };

  const request = async (path: string, method?: 'POST', schedule?: Partial<FailoverSchedule>) => {
    const { FailoverHttpBackend } = await import('../failover-http-backend');
    const backend = new FailoverHttpBackend(endpoints[0], endpoints.slice(1), { schedule });
    const startedAt = Date.now();
    let outcome: { value?: unknown; error?: unknown } | undefined;
    backend.createRequest({ url: `${endpoints[0]}${path}`, method }, method && '"00"').then(
      (value) => (outcome = { value }),
      (error: unknown) => (outcome = { error })
    );
    while (!outcome && Date.now() - startedAt < 600_000) {
      await vi.advanceTimersByTimeAsync(100);
    }
    return { ...outcome, seconds: (Date.now() - startedAt) / 1000 };
  };

  it('answers from a fallback within seconds while the primary returns 503', async () => {
    serve((origin) => (origin === endpoints[0] ? 503 : 200));

    const result = await request(header);

    expect(result.value).toEqual({ level: 1 });
    expect(result.seconds).toBeLessThan(3);
  });

  it('answers once a 45 s outage of every endpoint ends', async () => {
    serve((_origin, elapsedMs) => (elapsedMs < 45_000 ? 503 : 200));

    const result = await request(header);

    expect(result.value).toEqual({ level: 1 });
    expect(result.seconds).toBeLessThan(55);
  });

  it('gives up within the time budget and names every endpoint', async () => {
    serve(() => 503);

    const result = await request(header);

    expect(result.error).toMatchObject({ status: 503 });
    expect(result.seconds).toBeLessThanOrEqual(121);
    for (const endpoint of endpoints) {
      expect((result.error as Error).message).toContain(`${endpoint} (HTTP 503)`);
    }
  });

  it('moves to the next endpoint at once when the primary answers 429', async () => {
    serve((origin) => (origin === endpoints[0] ? 429 : 200));

    const result = await request(header);

    expect(result.value).toEqual({ level: 1 });
    expect(calls).toEqual([endpoints[0], endpoints[1]]);
  });

  it('rejects with a clear error when the budget allows no attempt', async () => {
    serve(() => 200);

    const result = await request(header, undefined, { budgetMs: 0 });

    expect(result.error).toBeInstanceOf(Error);
    expect((result.error as Error).message).toMatch(/no attempt.*budgetMs is 0/);
    expect(calls).toEqual([]);
  });

  it('stops after one pass when every endpoint answers 404 for a block hash', async () => {
    serve(() => 404);

    const result = await request(
      '/chains/main/blocks/BLTmVfy4zN9wQyzbKsoqHH1SeQ7Toy1AXZuvwMm6MFJnHvBzRtp/header'
    );

    expect(result.error).toMatchObject({ status: 404 });
    expect(calls).toEqual(endpoints);
  });

  it('retries POST /injection/operation on the primary only', async () => {
    serve(() => 503);

    const result = await request('/injection/operation', 'POST');

    expect(result.error).toMatchObject({ status: 503 });
    expect(calls).toEqual(Array(8).fill(endpoints[0]));
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpBackend, HttpResponseError, isTransientHttp500Body } from '../src/taquito-http-utils';

const mockResponse = (status: number, body: string, statusText = 'Internal Server Error') =>
  new Response(body, {
    status,
    statusText,
    headers: { 'content-type': 'application/json' },
  });

// HTTP 500 bodies captured from Octez 26.0 (protocol PtUSHuai) on Shadownet on 2026-12-18.
// Octez ends the body with a newline and adds error-specific fields next to `kind` and `id`.
const octez500 = {
  // POST /chains/main/blocks/head/helpers/scripts/run_code with a script that runs FAILWITH
  scriptRejected:
    '[{"kind":"temporary","id":"proto.026-PtUSHuai.michelson_v1.runtime_error","contract_handle":"KT1BEqzn5Wx8uJrZNvuS9DVHmLvG9td3fDLi","contract_code":"Deprecated"},{"kind":"temporary","id":"proto.026-PtUSHuai.michelson_v1.script_rejected","location":7,"with":{"prim":"Pair","args":[{"prim":"Unit"},{"prim":"Unit"}]}}]\n',
  // GET /chains/main/blocks/head/context/delegates/<implicit account that is not a delegate>
  delegateNotRegistered:
    '[{"kind":"temporary","id":"proto.026-PtUSHuai.delegate.not_registered","pkh":"tz1iD5nmudc4QtfNW14WWaiP7JEDuUHnbXuv"}]\n',
  // POST .../helpers/scripts/simulate_operation for a transfer from an unfunded account
  emptyImplicitContract:
    '[{"kind":"branch","id":"proto.026-PtUSHuai.implicit.empty_implicit_contract","implicit":"tz1iD5nmudc4QtfNW14WWaiP7JEDuUHnbXuv"}]\n',
  // POST /injection/operation rejected by the mempool (CI diagnostics log; `msg` shortened)
  asyncInjectionFailed:
    '[{"kind":"permanent","id":"async_injection_failed"},{"kind":"temporary","id":"failure","msg":"Error while validating injected operation ontEw5a8e1bi87cutFbY457ag33mMFmGyGZZBPMTFmG2ihNHtYk"}]\n',
};

// Transient node errors cannot be triggered on demand. RPC_context.Not_found follows the
// shape Octez registers in src/lib_rpc/RPC_context.ml: a `branch` error with `method` and `uri`.
const rpcContextNotFound =
  '[{"kind":"branch","id":"RPC_context.Not_found","method":"GET","uri":"/chains/main/blocks/head/context/raw/json/cycle"}]\n';

describe('isTransientHttp500Body', () => {
  it.each([
    ['empty body', ''],
    ['whitespace body', '   \n\t '],
    ['HTML proxy 500', '<html><body><h1>500 Internal Server Error</h1></body></html>'],
    ['plain text proxy 500', 'Internal Server Error'],
    ['non-Octez JSON object', JSON.stringify({ error: 'upstream timeout' })],
    ['empty JSON array', '[]'],
    ['Octez RPC_context.Not_found', rpcContextNotFound],
    [
      'Octez temporary store.missing_key',
      JSON.stringify([{ kind: 'temporary', id: 'store.missing_key' }]),
    ],
    [
      'Octez prevalidator version error',
      JSON.stringify([
        { kind: 'temporary', id: 'node.prevalidator.pending_operations_version_error' },
      ]),
    ],
  ])('classifies %s as transient', (_label, body) => {
    expect(isTransientHttp500Body(body)).toBe(true);
  });

  it.each([
    ['captured temporary script_rejected', octez500.scriptRejected],
    ['captured temporary delegate.not_registered', octez500.delegateNotRegistered],
    ['captured branch empty_implicit_contract', octez500.emptyImplicitContract],
    ['captured async_injection_failed', octez500.asyncInjectionFailed],
    [
      'permanent store.missing_key',
      JSON.stringify([{ kind: 'permanent', id: 'store.missing_key' }]),
    ],
    [
      'transient error next to a captured protocol error',
      JSON.stringify([
        { kind: 'temporary', id: 'store.missing_key' },
        ...JSON.parse(octez500.emptyImplicitContract),
      ]),
    ],
    [
      'protocol error without kind',
      JSON.stringify([{ id: 'proto.026-PtUSHuai.michelson_v1.script_rejected' }]),
    ],
  ])('does not classify %s as transient', (_label, body) => {
    expect(isTransientHttp500Body(body)).toBe(false);
  });
});

describe('HttpBackend transient HTTP 500 retry', () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = process.env.TAQUITO_HTTP_RETRY_TRANSIENT_500;
  const originalTrace = process.env.TAQUITO_HTTP_TRACE;
  let fetchMock: ReturnType<typeof vi.fn>;

  const restoreEnv = (name: string, value: string | undefined) => {
    if (value === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = value;
    }
  };

  beforeEach(() => {
    vi.useFakeTimers();
    fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    delete process.env.TAQUITO_HTTP_RETRY_TRANSIENT_500;
    delete process.env.TAQUITO_HTTP_TRACE;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    globalThis.fetch = originalFetch;
    restoreEnv('TAQUITO_HTTP_RETRY_TRANSIENT_500', originalEnv);
    restoreEnv('TAQUITO_HTTP_TRACE', originalTrace);
  });

  it('does not retry HTTP 500 by default', async () => {
    fetchMock.mockResolvedValueOnce(mockResponse(500, '<html>500 Internal Server Error</html>'));
    const backend = new HttpBackend(5000);

    await expect(
      backend.createRequest({ url: 'https://rpc.example.com/chains/main/blocks/head/header' })
    ).rejects.toBeInstanceOf(HttpResponseError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries non-protocol HTML HTTP 500 on GET when retryTransient500 is true', async () => {
    fetchMock
      .mockResolvedValueOnce(mockResponse(500, '<html>500 Internal Server Error</html>'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ level: 123 }), { status: 200 }));
    const backend = new HttpBackend(5000, { retryTransient500: true });

    const promise = backend.createRequest({
      url: 'https://rpc.example.com/chains/main/blocks/head/header',
    });
    await vi.runAllTimersAsync();

    await expect(promise).resolves.toEqual({ level: 123 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retries a transient Octez node 500 on an allowlisted simulation POST', async () => {
    fetchMock
      .mockResolvedValueOnce(mockResponse(500, rpcContextNotFound))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const backend = new HttpBackend(5000, { retryTransient500: true });

    const promise = backend.createRequest(
      {
        url: 'https://rpc.example.com/chains/main/blocks/head/helpers/scripts/simulate_operation',
        method: 'POST',
      },
      { operation: {} }
    );
    await vi.runAllTimersAsync();

    await expect(promise).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    [
      'run_code',
      'POST',
      '/chains/main/blocks/head/helpers/scripts/run_code',
      octez500.scriptRejected,
    ],
    [
      'delegate read',
      'GET',
      '/chains/main/blocks/head/context/delegates/tz1iD5nmudc4QtfNW14WWaiP7JEDuUHnbXuv',
      octez500.delegateNotRegistered,
    ],
  ])(
    'never retries a captured Octez protocol 500 from %s when retryTransient500 is true',
    async (_label, method, path, body) => {
      fetchMock.mockResolvedValueOnce(mockResponse(500, body));
      const backend = new HttpBackend(5000, { retryTransient500: true });

      const error = await backend
        .createRequest({ url: `https://rpc.example.com${path}`, method: method as 'GET' | 'POST' })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(HttpResponseError);
      expect((error as HttpResponseError).body).toBe(body);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  );

  it('never retries HTTP 500 on POST /injection/operation even with non-JSON body', async () => {
    fetchMock.mockResolvedValueOnce(mockResponse(500, 'Internal Server Error'));
    const backend = new HttpBackend(5000, { retryTransient500: true });

    await expect(
      backend.createRequest(
        {
          url: 'https://rpc.example.com/injection/operation',
          method: 'POST',
        },
        'deadbeef'
      )
    ).rejects.toBeInstanceOf(HttpResponseError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('honors TAQUITO_HTTP_RETRY_TRANSIENT_500=1 when constructor option is omitted', async () => {
    process.env.TAQUITO_HTTP_RETRY_TRANSIENT_500 = '1';
    fetchMock
      .mockResolvedValueOnce(mockResponse(500, '<html>500</html>'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const backend = new HttpBackend(5000);

    const promise = backend.createRequest({
      url: 'https://rpc.example.com/chains/main/blocks/head/header',
    });
    await vi.runAllTimersAsync();

    await expect(promise).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('records the retry reason in the HTTP trace', async () => {
    process.env.TAQUITO_HTTP_TRACE = '1';
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const connectionReset = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
    fetchMock
      .mockResolvedValueOnce(mockResponse(500, rpcContextNotFound))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockResolvedValueOnce(mockResponse(503, 'Service Unavailable', 'Service Unavailable'))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockRejectedValueOnce(new TypeError('fetch failed', { cause: connectionReset }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }));
    const backend = new HttpBackend(5000, { retryTransient500: true });

    for (const path of ['/a', '/b', '/c']) {
      const promise = backend.createRequest({ url: `https://rpc.example.com${path}` });
      await vi.runAllTimersAsync();
      await promise;
    }

    const retries = logSpy.mock.calls
      .map(([line]) => JSON.parse(String(line).replace(/^\[taquito:http-trace\] /, '')))
      .filter((trace) => trace.stage === 'request-retry');
    expect(retries).toEqual([
      expect.objectContaining({ url: 'https://rpc.example.com/a', reason: 'transient-500' }),
      expect.objectContaining({ url: 'https://rpc.example.com/b', reason: 'gateway-error' }),
      expect.objectContaining({ url: 'https://rpc.example.com/c', reason: 'transport-error' }),
    ]);
  });
});

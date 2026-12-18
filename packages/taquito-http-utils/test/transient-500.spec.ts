import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HttpBackend,
  HttpResponseError,
  isTransientHttp500Body,
} from '../src/taquito-http-utils';

const mockResponse = (status: number, body: string, statusText = 'Internal Server Error') =>
  new Response(body, {
    status,
    statusText,
    headers: { 'content-type': 'application/json' },
  });

describe('isTransientHttp500Body', () => {
  it.each([
    ['empty body', ''],
    ['whitespace body', '   \n\t '],
    ['HTML proxy 500', '<html><body><h1>500 Internal Server Error</h1></body></html>'],
    ['plain text proxy 500', 'Internal Server Error'],
    ['non-Octez JSON object', JSON.stringify({ error: 'upstream timeout' })],
    ['empty JSON array', '[]'],
    [
      'Octez temporary store.missing_key',
      JSON.stringify([{ kind: 'temporary', id: 'store.missing_key' }]),
    ],
    [
      'Octez branch RPC_context.Not_found',
      JSON.stringify([{ kind: 'branch', id: 'RPC_context.Not_found' }]),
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
    [
      'permanent protocol balance_too_low',
      JSON.stringify([{ kind: 'permanent', id: 'proto.025.contract.balance_too_low' }]),
    ],
    [
      'branch counter_in_the_past',
      JSON.stringify([{ kind: 'branch', id: 'proto.025.contract.counter_in_the_past' }]),
    ],
    [
      'temporary gas_exhausted',
      JSON.stringify([{ kind: 'temporary', id: 'proto.025.gas_exhausted.operation' }]),
    ],
    [
      'michelson script_rejected',
      JSON.stringify([{ kind: 'temporary', id: 'proto.025.michelson_v1.script_rejected' }]),
    ],
    [
      'permanent store.missing_key',
      JSON.stringify([{ kind: 'permanent', id: 'store.missing_key' }]),
    ],
    [
      'mixed transient + protocol error',
      JSON.stringify([
        { kind: 'temporary', id: 'store.missing_key' },
        { kind: 'branch', id: 'proto.025.contract.counter_in_the_past' },
      ]),
    ],
    [
      'protocol gas_exhausted omitting kind',
      JSON.stringify([{ id: 'proto.025.gas_exhausted.operation' }]),
    ],
    [
      'async_injection_failed',
      JSON.stringify([{ kind: 'temporary', id: 'failure', msg: 'async_injection_failed' }]),
    ],
  ])('does not classify %s as transient', (_label, body) => {
    expect(isTransientHttp500Body(body)).toBe(false);
  });
});

describe('HttpBackend transient HTTP 500 retry', () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = process.env.TAQUITO_HTTP_RETRY_TRANSIENT_500;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    delete process.env.TAQUITO_HTTP_RETRY_TRANSIENT_500;
  });

  afterEach(() => {
    vi.useRealTimers();
    globalThis.fetch = originalFetch;
    if (originalEnv === undefined) {
      delete process.env.TAQUITO_HTTP_RETRY_TRANSIENT_500;
    } else {
      process.env.TAQUITO_HTTP_RETRY_TRANSIENT_500 = originalEnv;
    }
  });

  it('does not retry HTTP 500 by default', async () => {
    fetchMock.mockResolvedValueOnce(
      mockResponse(500, '<html>500 Internal Server Error</html>')
    );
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

  it('retries transient Octez node 500 on allowlisted simulation POST', async () => {
    fetchMock
      .mockResolvedValueOnce(
        mockResponse(500, JSON.stringify([{ kind: 'temporary', id: 'store.missing_key' }]))
      )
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

  it('never retries real Tezos protocol HTTP 500 errors even when retryTransient500 is true', async () => {
    fetchMock.mockResolvedValueOnce(
      mockResponse(
        500,
        JSON.stringify([{ kind: 'permanent', id: 'proto.025.contract.balance_too_low' }])
      )
    );
    const backend = new HttpBackend(5000, { retryTransient500: true });

    await expect(
      backend.createRequest({ url: 'https://rpc.example.com/chains/main/blocks/head/header' })
    ).rejects.toBeInstanceOf(HttpResponseError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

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
});

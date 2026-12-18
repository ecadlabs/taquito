import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import { HttpResponseError, HttpTimeoutError } from '@taquito/http-utils';
import {
  DEFAULT_SHADOWNET_FALLBACK_RPCS,
  FailoverHttpBackend,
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

  it('fails over on HttpTimeoutError to secondary RPC', async () => {
    const backend = new FailoverHttpBackend('https://primary.example', [
      'https://secondary.example',
    ]);
    const superSpy = vi
      .spyOn(Object.getPrototypeOf(FailoverHttpBackend.prototype), 'createRequest')
      .mockRejectedValueOnce(new HttpTimeoutError(1000, 'https://primary.example/head'))
      .mockResolvedValueOnce({ level: 99 });

    const result = await backend.createRequest({
      url: 'https://primary.example/chains/main/blocks/head/header',
    });

    expect(result).toEqual({ level: 99 });
    expect(superSpy).toHaveBeenCalledTimes(2);
    superSpy.mockRestore();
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

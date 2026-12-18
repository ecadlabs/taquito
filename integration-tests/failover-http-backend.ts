import {
  HttpBackend,
  HttpRequestFailed,
  HttpRequestOptions,
  HttpResponseError,
  HttpTimeoutError,
  STATUS_CODE,
} from '@taquito/http-utils';

/**
 * Verified live public trusted Shadownet RPC endpoints (Octez 26.0.0, chain NetXsqzbfFenSTS)
 * operated by ecosystem providers listed in website/public/rpc_nodes.json.
 */
export const DEFAULT_SHADOWNET_FALLBACK_RPCS = [
  'https://tezos-shadownet.octez.io',
  'https://shadownet.smartpy.io',
  'https://rpc.tzkt.io/shadownet',
] as const;

const TRANSIENT_OCTEZ_500_ERROR_IDS = [
  'store.missing_key',
  'store.block_not_found',
  'store.inconsistent_block_hash',
  'RPC_context.Not_found',
  'node.prevalidator.pending_operations_version_error',
  'unix.error',
  'exn.Lwt.Canceled',
  'exn.Unix.Unix_error',
];

const isTransientOctezErrorId = (id: string) =>
  TRANSIENT_OCTEZ_500_ERROR_IDS.some((suffix) => id === suffix || id.endsWith(`.${suffix}`));

/**
 * Returns `true` when an HTTP 500 body looks like a transient proxy/node failure rather than
 * a Tezos protocol or operation error array (`[{ kind, id }]`).
 */
export function isTransientHttp500Body(body: string): boolean {
  const trimmed = body.trim();
  if (!trimmed) {
    return true;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return true;
  }

  if (!Array.isArray(parsed) || parsed.length === 0) {
    return true;
  }

  const isOctezErrorArray = parsed.every(
    (entry): entry is { kind?: string; id: string } =>
      typeof entry === 'object' &&
      entry !== null &&
      !Array.isArray(entry) &&
      typeof (entry as { id?: unknown }).id === 'string' &&
      (entry as { id: string }).id.length > 0 &&
      ((entry as { kind?: unknown }).kind === undefined ||
        typeof (entry as { kind?: unknown }).kind === 'string')
  );

  if (!isOctezErrorArray) {
    return true;
  }

  return parsed.every((entry) => entry.kind !== 'permanent' && isTransientOctezErrorId(entry.id));
}

const stripTrailingSlash = (url: string) => url.replace(/\/+$/, '');

export function resolveShadownetRpcFailoverUrls(
  primaryRpc: string,
  envValue: string | undefined = process.env['SHADOWNET_FALLBACK_RPCS']
): string[] {
  const primary = stripTrailingSlash(primaryRpc);
  if (envValue !== undefined && /^(none|false|0)$/i.test(envValue.trim())) {
    return [primary];
  }

  const configured =
    envValue && envValue.trim().length > 0
      ? envValue
          .split(',')
          .map((u) => stripTrailingSlash(u.trim()))
          .filter(Boolean)
      : [...DEFAULT_SHADOWNET_FALLBACK_RPCS];

  const seen = new Set<string>([primary]);
  const urls = [primary];
  for (const url of configured) {
    if (!seen.has(url)) {
      seen.add(url);
      urls.push(url);
    }
  }
  return urls;
}

const isFailoverEligibleRequest = (method: string | undefined, url: string) => {
  const normalizedMethod = (method ?? 'GET').toUpperCase();
  if (normalizedMethod === 'GET') {
    return true;
  }
  if (normalizedMethod !== 'POST') {
    return false;
  }
  const path = url.split('?')[0];
  return (
    path.endsWith('/helpers/forge/operations') ||
    path.endsWith('/helpers/preapply/operations') ||
    path.endsWith('/helpers/scripts/simulate_operation') ||
    path.endsWith('/helpers/scripts/run_operation') ||
    path.endsWith('/helpers/scripts/run_code') ||
    path.endsWith('/helpers/scripts/run_view') ||
    path.endsWith('/helpers/scripts/run_script_view') ||
    path.endsWith('/helpers/scripts/pack_data')
  );
};

// Reads of the block itself, addressed by hash (e.g. /chains/main/blocks/BL.../header). These
// return 404 only when the node does not know the block. A 404 under /context means the item
// is missing and must not fail over.
const BLOCK_HASH_PATH =
  /^\/chains\/[^/]+\/blocks\/B[1-9A-HJ-NP-Za-km-z]{50}(\/(header(\/shell)?|hash|metadata|protocols|operation_hashes|operations))?$/;

export interface FailoverHttpBackendOptions {
  timeout?: number;
  onDiagnostic?: (payload: Record<string, unknown>) => void;
}

/**
 * Integration-test HttpBackend wrapper that fails over across trusted public Shadownet RPCs
 * on transport errors, 502/503/504, and transient (non-protocol) 500 responses for idempotent
 * read and simulation requests. Real Tezos protocol 500s and `/injection/operation` never fail over.
 */
export class FailoverHttpBackend extends HttpBackend {
  private readonly primaryRpc: string;
  private readonly endpoints: string[];
  private readonly onDiagnostic?: (payload: Record<string, unknown>) => void;

  constructor(
    primaryRpc: string,
    fallbackRpcs: readonly string[] = DEFAULT_SHADOWNET_FALLBACK_RPCS,
    options?: FailoverHttpBackendOptions
  ) {
    super(options?.timeout);
    this.primaryRpc = stripTrailingSlash(primaryRpc);
    this.endpoints = resolveShadownetRpcFailoverUrls(
      this.primaryRpc,
      fallbackRpcs.length > 0 ? fallbackRpcs.join(',') : 'none'
    );
    this.onDiagnostic = options?.onDiagnostic;
  }

  override async createRequest<T>(options: HttpRequestOptions, data?: object | string): Promise<T> {
    const canFailover =
      this.endpoints.length > 1 &&
      options.url.startsWith(this.primaryRpc) &&
      isFailoverEligibleRequest(options.method, options.url);

    if (!canFailover) {
      return this.runWithDiagnostics(() => super.createRequest<T>(options, data), options);
    }

    const suffix = options.url.slice(this.primaryRpc.length);
    let lastError: unknown;

    for (let i = 0; i < this.endpoints.length; i++) {
      const endpoint = this.endpoints[i];
      const attemptOptions: HttpRequestOptions = {
        ...options,
        url: `${endpoint}${suffix}`,
      };

      try {
        return await this.runWithDiagnostics(
          () => super.createRequest<T>(attemptOptions, data),
          attemptOptions
        );
      } catch (error) {
        lastError = error;
        const isLast = i === this.endpoints.length - 1;
        if (isLast || !this.shouldFailover(error, options.method, suffix)) {
          throw error;
        }
        this.onDiagnostic?.({
          stage: 'rpc-failover',
          method: (options.method ?? 'GET').toUpperCase(),
          fromEndpoint: endpoint,
          toEndpoint: this.endpoints[i + 1],
          path: suffix.split('?')[0],
          status: error instanceof HttpResponseError ? error.status : null,
          errorName: error instanceof Error ? error.name : typeof error,
        });
      }
    }

    throw lastError;
  }

  private async runWithDiagnostics<T>(
    execute: () => Promise<T>,
    options: HttpRequestOptions
  ): Promise<T> {
    try {
      return await execute();
    } catch (error) {
      if (
        error instanceof HttpResponseError &&
        error.status === STATUS_CODE.INTERNAL_SERVER_ERROR
      ) {
        this.onDiagnostic?.({
          stage: 'http-500-body',
          method: (options.method ?? 'GET').toUpperCase(),
          url: options.url.split('?')[0],
          transient: isTransientHttp500Body(error.body),
          bodyPreview: error.body.slice(0, 300),
        });
      }
      throw error;
    }
  }

  private shouldFailover(error: unknown, method: string | undefined, suffix: string): boolean {
    if (error instanceof HttpResponseError) {
      if ([502, 503, 504].includes(error.status)) {
        return true;
      }
      // After a failover, a block hash can come from another endpoint. A node that has not
      // seen that block yet answers 404, so ask the other endpoints before failing.
      if (
        error.status === STATUS_CODE.NOT_FOUND &&
        (method ?? 'GET').toUpperCase() === 'GET' &&
        BLOCK_HASH_PATH.test(suffix.split('?')[0])
      ) {
        return true;
      }
      if (error.status === STATUS_CODE.INTERNAL_SERVER_ERROR) {
        return isTransientHttp500Body(error.body);
      }
      return false;
    }
    return error instanceof HttpRequestFailed || error instanceof HttpTimeoutError;
  }
}

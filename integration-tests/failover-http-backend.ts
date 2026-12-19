import {
  classifyTransportError,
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

/**
 * When a request that may fail over is retried. Each pass tries every endpoint in order, up to
 * `attemptsPerEndpoint` times each. Passes repeat with growing pauses until `budgetMs` runs out.
 */
export interface FailoverSchedule {
  /** Attempts on one endpoint in a pass. Only 502-504 and transport errors get more than one. */
  attemptsPerEndpoint: number;
  /** Pause between attempts on the same endpoint. */
  endpointRetryDelayMs: number;
  /** Pause after the first pass. It doubles after each further pass, up to `passDelayMaxMs`. */
  passDelayBaseMs: number;
  passDelayMaxMs: number;
  /** Time from the first attempt after which no attempt starts or keeps running. */
  budgetMs: number;
}

// budgetMs matches the roughly two minutes that CI's TAQUITO_HTTP_RETRY_COUNT=7 and
// TAQUITO_HTTP_RETRY_BASE_MS=1000 gave one endpoint. With the 8 s cap (10 s with jitter), a
// request notices within about 10 s that an outage of every endpoint has ended.
export const DEFAULT_FAILOVER_SCHEDULE: FailoverSchedule = {
  attemptsPerEndpoint: 2,
  endpointRetryDelayMs: 250,
  passDelayBaseMs: 1000,
  passDelayMaxMs: 8000,
  budgetMs: 120_000,
};

/** The endpoint that requests start on. `url` is unset until the first switch (primary). */
export interface CurrentEndpoint {
  url?: string;
}

export interface FailoverHttpBackendOptions {
  timeout?: number;
  onDiagnostic?: (payload: Record<string, unknown>) => void;
  schedule?: Partial<FailoverSchedule>;
  /**
   * Backends given the same object start on the same endpoint and switch together. Without it,
   * each backend keeps its own.
   */
  currentEndpoint?: CurrentEndpoint;
}

// How a failed attempt affects the rest of the request.
// - unavailable: retry this endpoint, then the next one, then another pass
// - failed: next endpoint, then another pass (429 included: a quick retry would hit the limit
//   again, and the other endpoints have their own limits)
// - block-unknown: next endpoint; on its own it does not start another pass
// - final: throw
type FailureKind = 'unavailable' | 'failed' | 'block-unknown' | 'final';

const withJitter = (ms: number) => ms + Math.floor((Math.random() * ms) / 4);

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted();
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });

const describeFailure = (error: unknown) => {
  if (error instanceof HttpResponseError) return `HTTP ${error.status}`;
  if (error instanceof HttpTimeoutError) return `timeout after ${error.timeout} ms`;
  if (error instanceof HttpRequestFailed) {
    return `request failed (${error.transportError?.kind ?? 'unknown'})`;
  }
  return error instanceof Error ? error.name : String(error);
};

/**
 * Integration-test HttpBackend wrapper that fails over across trusted public Shadownet RPCs
 * on transport errors, timeouts, 429, 502/503/504, and transient (non-protocol) 500 responses
 * for idempotent read and simulation requests. It tries each endpoint once or twice, then the
 * next, and repeats passes over all endpoints until {@link FailoverSchedule.budgetMs} runs out.
 * These requests ignore `TAQUITO_HTTP_RETRY_COUNT`. Real Tezos protocol 500s never fail over.
 * `/injection/operation` and other requests go to the current endpoint only, with the inherited
 * `HttpBackend` retries.
 *
 * The current endpoint starts as the primary. When a request fails over and another endpoint
 * answers, that endpoint becomes the current one, and every later request starts there until it
 * fails. A node that is behind rejects a branch it has not seen yet, so the branch read and the
 * injection of one operation should reach the same node. That holds unless any request in the
 * file, from any toolkit sharing the current endpoint, fails over between the branch read and the
 * injection: the injection then goes to the new node. Such requests include the operation's own
 * reads, forge, simulation and preapply, confirmation polls, and other operations' requests. The
 * branch read can also be an `RpcClientCache` hit up to `RPC_CACHE_MILLISECONDS` (default 1000) old,
 * made for an earlier estimate or operation. With the branch at `head~2`, that injection fails
 * only if the new node is 3 or more blocks behind the old one.
 */
export class FailoverHttpBackend extends HttpBackend {
  private readonly primaryRpc: string;
  private readonly endpoints: string[];
  private readonly onDiagnostic?: (payload: Record<string, unknown>) => void;
  private readonly attemptTimeoutMs: number;
  private readonly schedule: FailoverSchedule;
  private readonly currentEndpoint: CurrentEndpoint;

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
    this.attemptTimeoutMs = options?.timeout ?? 30000;
    this.schedule = { ...DEFAULT_FAILOVER_SCHEDULE, ...options?.schedule };
    this.currentEndpoint = options?.currentEndpoint ?? {};
  }

  /** Index of the current endpoint; the primary when it is not one of this backend's. */
  private get current(): number {
    const { url } = this.currentEndpoint;
    const index = url === undefined ? 0 : this.endpoints.indexOf(url);
    return index < 0 ? 0 : index;
  }

  override async createRequest<T>(options: HttpRequestOptions, data?: object | string): Promise<T> {
    const toPrimary = options.url.startsWith(this.primaryRpc);
    const canFailover =
      this.endpoints.length > 1 &&
      toPrimary &&
      isFailoverEligibleRequest(options.method, options.url);

    if (!canFailover) {
      const routed: HttpRequestOptions = toPrimary
        ? {
            ...options,
            url: `${this.endpoints[this.current]}${options.url.slice(this.primaryRpc.length)}`,
          }
        : options;
      return this.runWithDiagnostics(() => super.createRequest<T>(routed, data), routed);
    }

    const { attemptsPerEndpoint, endpointRetryDelayMs, passDelayBaseMs, passDelayMaxMs, budgetMs } =
      this.schedule;
    const method = (options.method ?? 'GET').toUpperCase();
    const suffix = options.url.slice(this.primaryRpc.length);
    const path = suffix.split('?')[0];
    const startedAt = Date.now();
    const deadline = startedAt + budgetMs;
    const lastFailure = new Map<string, string>();
    let lastError: unknown;
    let passes = 0;

    const giveUp = () => {
      if (lastError === undefined) {
        return new Error(
          `RPC failover made no attempt on ${method} ${path}: schedule.budgetMs is ${budgetMs}`
        );
      }
      const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
      const tried = this.endpoints
        .map((endpoint) => `${endpoint} (${lastFailure.get(endpoint) ?? 'not tried'})`)
        .join(', ');
      this.onDiagnostic?.({ stage: 'rpc-failover-exhausted', method, path, passes, seconds });
      // Keep the last error's class and status for callers; add what every endpoint answered.
      if (lastError instanceof Error) {
        const summary = `RPC failover gave up on ${method} ${path} after ${passes} passes`;
        lastError.message += `\n${summary} in ${seconds} s: ${tried}`;
      }
      return lastError;
    };

    // Start on the current endpoint and go round the list from there.
    const first = this.current;
    const count = this.endpoints.length;
    for (;;) {
      passes++;
      let sawOutage = false;
      for (let n = 0; n < count; n++) {
        const index = (first + n) % count;
        const endpoint = this.endpoints[index];
        const attemptOptions: HttpRequestOptions = { ...options, url: `${endpoint}${suffix}` };
        for (let attempt = 0; attempt < attemptsPerEndpoint; attempt++) {
          const remaining = deadline - Date.now();
          if (remaining <= 0) throw giveUp();
          try {
            const result = await this.runWithDiagnostics(
              () =>
                this.requestOnce<T>(
                  {
                    ...attemptOptions,
                    timeout: Math.min(options.timeout ?? this.attemptTimeoutMs, remaining),
                  },
                  data
                ),
              attemptOptions
            );
            // An answer from the endpoint this request started on leaves the current one alone,
            // so a request that started before a switch does not undo it.
            if (index !== first) this.switchTo(index, method, path);
            return result;
          } catch (error) {
            if (options.signal?.aborted) throw error;
            const kind = this.classifyFailure(error, method, path);
            if (kind === 'final') throw error;
            lastError = error;
            lastFailure.set(endpoint, describeFailure(error));
            if (kind !== 'block-unknown') sawOutage = true;
            if (kind !== 'unavailable' || attempt + 1 >= attemptsPerEndpoint) break;
            await sleep(Math.min(withJitter(endpointRetryDelayMs), remaining), options.signal);
          }
        }
        if (n + 1 < count) {
          const next = this.endpoints[(index + 1) % count];
          this.onDiagnostic?.({
            stage: 'rpc-failover',
            method,
            fromEndpoint: endpoint,
            toEndpoint: next,
            path,
            pass: passes,
            status: lastError instanceof HttpResponseError ? lastError.status : null,
            errorName: lastError instanceof Error ? lastError.name : typeof lastError,
          });
        }
      }

      // Every endpoint answered 404 for the block hash: the block is unknown, not unavailable.
      if (!sawOutage) throw lastError;
      const delay = withJitter(Math.min(passDelayMaxMs, passDelayBaseMs * 2 ** (passes - 1)));
      if (Date.now() + delay >= deadline) throw giveUp();
      this.onDiagnostic?.({
        stage: 'rpc-failover-pass',
        method,
        path,
        pass: passes,
        delayMs: delay,
      });
      await sleep(delay, options.signal);
    }
  }

  private switchTo(index: number, method: string, path: string) {
    const from = this.current;
    if (index === from) return;
    this.onDiagnostic?.({
      stage: 'rpc-endpoint-switch',
      fromEndpoint: this.endpoints[from],
      toEndpoint: this.endpoints[index],
      method,
      path,
    });
    this.currentEndpoint.url = this.endpoints[index];
  }

  /** One attempt without the inherited retries, mirroring `HttpBackend` errors. */
  private async requestOnce<T>(options: HttpRequestOptions, data?: object | string): Promise<T> {
    const { url, method, timeout = this.attemptTimeoutMs, signal, query, headers = {} } = options;
    const target = url + this.serialize(query);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      let response: Response;
      try {
        response = await globalThis.fetch(target, {
          method,
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify(data),
          signal: signal ? AbortSignal.any([controller.signal, signal]) : controller.signal,
        });
      } catch (error) {
        if (signal?.aborted) throw error;
        const classified = classifyTransportError(error);
        if (classified?.kind === 'abort') throw new HttpTimeoutError(timeout, target);
        const cause = error instanceof Error ? error : new Error(String(error));
        throw new HttpRequestFailed(String(method ?? 'GET'), target, cause, classified);
      }
      if (response.status >= 400) {
        let body: string;
        try {
          body = await response.text();
        } catch {
          body = response.statusText || '';
        }
        throw new HttpResponseError(
          `Http error response: (${response.status}) ${body}`,
          response.status as STATUS_CODE,
          response.statusText,
          body,
          target
        );
      }
      try {
        return options.json === false
          ? ((await response.text()) as unknown as T)
          : ((await response.json()) as T);
      } catch (error) {
        // Like HttpBackend: the timeout also covers the body; other body errors pass through.
        if (!signal?.aborted && classifyTransportError(error)?.kind === 'abort') {
          throw new HttpTimeoutError(timeout, target);
        }
        throw error;
      }
    } finally {
      clearTimeout(timer);
    }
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

  private classifyFailure(error: unknown, method: string, path: string): FailureKind {
    if (error instanceof HttpResponseError) {
      if ([502, 503, 504].includes(error.status)) {
        return 'unavailable';
      }
      if (error.status === STATUS_CODE.TOO_MANY_REQUESTS) {
        return 'failed';
      }
      // After a failover, a block hash can come from another endpoint. A node that has not
      // seen that block yet answers 404, so ask the other endpoints before failing.
      if (
        error.status === STATUS_CODE.NOT_FOUND &&
        method === 'GET' &&
        BLOCK_HASH_PATH.test(path)
      ) {
        return 'block-unknown';
      }
      if (
        error.status === STATUS_CODE.INTERNAL_SERVER_ERROR &&
        isTransientHttp500Body(error.body)
      ) {
        return 'failed';
      }
      return 'final';
    }
    if (error instanceof HttpRequestFailed) {
      return error.transportError?.kind === 'tls' ? 'failed' : 'unavailable';
    }
    return error instanceof HttpTimeoutError ? 'failed' : 'final';
  }
}

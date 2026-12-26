# Taquito HTTP Utilities package
*TypeDoc style documentation is available [here](https://taquito.io/typedoc/modules/_taquito_http_utils.html)*

`@taquito/http-utils` is an npm package that provides developers with http functionality for Taquito.

## General Information

The `HttpBackend` class contains a `createRequest` method which accepts options to be passed for the HTTP request (url, method, timeout, json, query, headers). This method will help users interact with the RPC with a more familiar HTTP format.

Parameters for `createRequest`:

`url`(string): RPC URL pointing to the Tezos node 
`method`(string): HTTP method of the request
`timeout`(number): request timeout 
`json`(boolean): Parse response into JSON when set to `true`; defaults to `true`
`query`(object): Query that we would like to pass as an HTTP request
`headers`(object): HTTP request header


## Install
The package(s) need to be installed as follows
```
npm install @taquito/http-utils
```

## Usage
Create an instance of `HttpBackend` and call it's member function `createRequest` to construct an HTTP request. 
```ts
import { HttpBackend } from '@taquito/http-utils';

const httpBackend = new HttpBackend();
const response = httpBackend.createRequest<string>({
    url: `/chains/${chain}/blocks/${block}/context/contracts/${address}/script`,
    method: 'GET',
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    json: false
});

```

## Module formats

The package `exports` map selects one of these files:

- `require('@taquito/http-utils')` loads the CommonJS bundle `dist/taquito-http-utils.cjs`.
- `import` in Node.js loads `dist/taquito-http-utils.mjs`, which re-exports that CommonJS bundle. Both routes return the same classes, so `instanceof` checks such as `error instanceof HttpResponseError` work across them.
- Browser bundlers use the `browser` condition and load the ESM bundle `dist/taquito-http-utils.es6.js`. Bundlers that use the `module` condition load `dist/taquito-http-utils.bundler.mjs`, which re-exports that ESM bundle.

Use named imports such as `import { HttpBackend } from '@taquito/http-utils'`. The browser ESM bundle has no default export.

The package does not ship a UMD file or the `taquitoHttpUtils` browser global. Import it through a bundler.

Imports outside the package root are limited to `package.json`, `README.md` and files under `dist`.

## Additional Info
Taquito uses the built-in `globalThis.fetch` (requires Node.js >= 22 or a browser environment).

For diagnostics, you can emit request timing logs with:

`TAQUITO_HTTP_TRACE=true`

Each `request-retry` record includes a `reason`: `rate-limit`, `gateway-error`, `transient-500` or `transport-error`.

See the top-level https://github.com/ecadlabs/taquito file for details on reporting issues, contributing, and versioning.

## Retry settings

`HttpBackend` retries a failed request depending on its method and endpoint:

| Request | Retried after |
| --- | --- |
| GET | HTTP 429, 502, 503 and 504, and transport failures |
| POST to `helpers/forge/operations`, `helpers/preapply/operations` and the `helpers/scripts` endpoints `simulate_operation`, `run_operation`, `run_code`, `run_view`, `run_script_view` and `pack_data` | HTTP 502, 503 and 504, and transport failures |
| POST to `/injection/operation` | HTTP 502, 503 and 504, and transport failures |
| Any other request | Never |

Timeouts and TLS errors are not retried. With `retryTransient500`, the first two rows also retry transient HTTP 500 responses; injection never does. If a retried injection returns an error, check the operation hash before reporting a failure, because the first attempt may have reached the node.

Pass `HttpBackendOptions` as the second constructor argument to set retries for one backend:

- `retryCount`: retries after the first attempt, shared by every reason in the table. `0` turns retries off. Defaults to `1`.
- `retryBaseMs`: base backoff delay in milliseconds. Retry `n`, counting from 0, waits `retryBaseMs * 2^n` plus up to `retryBaseMs` of jitter. A delay that would reach 30 seconds is drawn from below 30 seconds instead, at most `retryBaseMs` and at most 15 seconds lower. Defaults to `100`. A valid `Retry-After` header on a GET 429 replaces this delay.
- `retryTransient500`: see [Transient HTTP 500 retries](#transient-http-500-retries-opt-in). Defaults to `false`.

The constructor throws `RangeError` if `retryCount` is not a non-negative integer or `retryBaseMs` is not a finite non-negative number.

```ts
import { HttpBackend } from '@taquito/http-utils';
import { RpcClient } from '@taquito/rpc';
import { TezosToolkit } from '@taquito/taquito';

const httpBackend = new HttpBackend(30000, { retryCount: 3, retryBaseMs: 500 });
const Tezos = new TezosToolkit(
  new RpcClient('https://YOUR_PREFERRED_RPC_URL', 'main', httpBackend)
);
```

In Node.js, an option left out falls back to an environment variable, then to the default:

| Option | Variable | When the variable is read |
| --- | --- | --- |
| `retryCount` | `TAQUITO_HTTP_RETRY_COUNT` | Once, when `@taquito/http-utils` loads |
| `retryBaseMs` | `TAQUITO_HTTP_RETRY_BASE_MS` | Once, when `@taquito/http-utils` loads |
| `retryTransient500` | `TAQUITO_HTTP_RETRY_TRANSIENT_500` (`true` or `1`) | On each request |

Set the first two before the first import, or pass the options. A negative or non-numeric value is ignored, and `TAQUITO_HTTP_RETRY_COUNT` is rounded down. Browsers have no environment variables, so use the options there.

## GET rate limits

After receiving an HTTP 429 response, `HttpBackend` can retry GET requests. The retry counts against `retryCount`. A POST request that gets a 429 is not retried, including injection, forging and preapplication.

`Retry-After` can contain integer seconds or an HTTP date. A valid delay up to 30 seconds is honored. A longer delay returns the original HTTP error instead of retrying early. Missing or invalid headers use the existing exponential backoff and jitter. Browsers can read this header only when the server exposes it through CORS. Past dates retry without a delay.

`HttpBackend` discards the unused 429 response body in the background so a quick response can leave the connection open for reuse. It cancels the read if the read reaches 10 ms or consumes more than 64 KiB. This does not delay the retry. If the response ends the retry sequence, `HttpResponseError` still includes the body when it can be read. The timeout applies to each attempt. An external abort cancels any retry wait, including gateway and transport backoff.

## Transient HTTP 500 retries (opt-in)

Octez reports protocol and operation errors as HTTP 500 with a JSON array of errors, for example `[{"kind":"temporary","id":"proto.026-PtUSHuai.michelson_v1.script_rejected",...}]`. `HttpBackend` therefore does not retry HTTP 500 by default.

To retry HTTP 500 responses that come from a proxy or a briefly unavailable node, pass `retryTransient500: true`, or set `TAQUITO_HTTP_RETRY_TRANSIENT_500` to `true` or `1`. The constructor option takes precedence, and the variable is read on each request.

```ts
import { HttpBackend } from '@taquito/http-utils';
import { RpcClient } from '@taquito/rpc';
import { TezosToolkit } from '@taquito/taquito';

const httpBackend = new HttpBackend(30000, { retryTransient500: true });
const Tezos = new TezosToolkit(
  new RpcClient('https://YOUR_PREFERRED_RPC_URL', 'main', httpBackend)
);
```

`isTransientHttp500Body` decides which bodies are transient, and it is exported for callers that need the same rule:

- An empty, HTML or plain-text body, a JSON value that is not an array, or an empty array is transient. Load balancers and proxies send these.
- An Octez error array is transient only if no entry has `kind: "permanent"` and every `id` is one of `store.missing_key`, `store.block_not_found`, `store.inconsistent_block_hash`, `RPC_context.Not_found`, `node.prevalidator.pending_operations_version_error`, `unix.error`, `exn.Lwt.Canceled` or `exn.Unix.Unix_error`. An id may also end with `.` and one of these names.
- Any other Octez error array is returned to the caller at once, including protocol errors with `kind: "temporary"` or `kind: "branch"`.

The retry applies to GET and to POST to `helpers/forge/operations`, `helpers/preapply/operations` and the `helpers/scripts` endpoints `simulate_operation`, `run_operation`, `run_code`, `run_view`, `run_script_view` and `pack_data`. It never applies to `/injection/operation`, which is retried after HTTP 502, 503 and 504 but not after HTTP 500. It counts against `retryCount`.

## Disclaimer

THIS SOFTWARE IS PROVIDED "AS IS" AND ANY EXPRESSED OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE REGENTS OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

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

## Additional Info
Taquito uses the built-in `globalThis.fetch` (requires Node.js >= 22 or a browser environment).

For diagnostics, you can emit request timing logs with:

`TAQUITO_HTTP_TRACE=true`

Each `request-retry` record includes a `reason`: `rate-limit`, `gateway-error`, `transient-500` or `transport-error`.

See the top-level https://github.com/ecadlabs/taquito file for details on reporting issues, contributing, and versioning.

## GET rate limits

After receiving an HTTP 429 response, `HttpBackend` can retry GET requests. Status retries and transport retries share `TAQUITO_HTTP_RETRY_COUNT`, which defaults to one retry. Set it to zero to disable both. POST response handling is unchanged, including injection, forging and preapplication.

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

The retry applies only to requests that are already retried after HTTP 502, 503 and 504: GET, and POST to `helpers/forge/operations`, `helpers/preapply/operations` and the `helpers/scripts` endpoints `simulate_operation`, `run_operation`, `run_code`, `run_view`, `run_script_view` and `pack_data`. It never applies to `/injection/operation`. It uses the shared `TAQUITO_HTTP_RETRY_COUNT` budget.

## Disclaimer

THIS SOFTWARE IS PROVIDED "AS IS" AND ANY EXPRESSED OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE REGENTS OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

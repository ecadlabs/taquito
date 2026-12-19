# Taquito Integration Tests

## Common CI Reliability Variables

- `TAQUITO_KEYGEN_URL`: overrides the Keygen API base URL (default: `http://keygen-direct.ecadinfra.com` on GitHub Actions, otherwise `https://keygen.ecadinfra.com`)
- `TAQUITO_KEYGEN_REQUEST_TIMEOUT_MS`: fail-fast timeout (in ms) for Keygen API HTTP requests (default: `30000`)
- `TAQUITO_FRESH_KEY_MAX_ATTEMPTS`: max attempts when selecting a fresh key (default: `5`)
- `TAQUITO_FRESH_KEY_RETRY_MS`: delay between fresh-key retry attempts in ms (default: `1000`)
- `TAQUITO_FRESH_KEY_PREFETCH` sets the number of keys to request ahead of time. GitHub Actions requests keys on demand by default. Local runs prefetch two keys. Unrevealed keys have a limit of one. Requests above 15 tez always run on demand.
- `TAQUITO_ITEST_DIAGNOSTICS=true` enables structured setup and selection logs. When setup ends with an HTTP response error, check `service` and `status` in the `setup-failed` event. A 504 can come from either keygen or the RPC node.

Fresh-key selection retries HTTP 502, 503 and 504 while selection attempts remain.
A failed consumed prefetch entry uses the same retry policy. Other HTTP errors
and invalid successful responses still fail immediately. The configured delay
applies before the next selection attempt. Prefetch can start background requests
before that delay, so the selection budget does not cap all network requests.

Invalid signer keys still fail immediately. A balance read is required when
`minBalanceMutez` is positive, and a manager-key read is required when
`requireUnrevealed` is true. A failed required read stops setup with its RPC error
instead of allocating another key. HTTP 502, 503 and 504 and classified transient
transport failures get one additional read for the same address, after the HTTP
backend's own retries. Request timeouts, TLS failures, other HTTP statuses and
malformed responses are not retried. Required balances must be finite,
nonnegative integers. A required manager key must be null for an unrevealed
account, or a nonempty string or legacy `{ key: string }` for a revealed account.

The RPC cache evicts the failed read and keeps successful reads. The retry adds
at most five seconds of waiting. An already-started GET can continue under the HTTP backend's timeout
after setup stops waiting. RPC fields that no selection constraint requires
remain best-effort. Confirmed low balances and revealed keys still consume
selection attempts.

## Refresh known-contract fixtures

Run `npm -w integration-tests run originate-known-contracts` with the intended network configuration and a funded test account. The command waits for origination on every configured network before replacing any fixture. Origination or staging failure preserves the previous files. Each file replacement is atomic. If a later replacement fails, an earlier file can already contain a complete new fixture. The command exits nonzero in that case. A failed final balance read is a warning.

# Taquito Integration Tests

## Run against a testnet

From the `integration-tests` directory, run one file, or one test by name:

```bash
npm run test:shadownet contract-with-bigmap-init.spec.ts
npm run test:shadownet -- -t "Verify contract.originate for a contract and call deposit method with unit param"
```

To use a node that Taquito does not configure, export `TEZOS_RPC_<NETWORK>`, for
example `TEZOS_RPC_SHADOWNET='http://localhost:8732'`.

Without access to the keygen service, run the `<testnet>-secret-key` script, such as
`npm run test:shadownet-secret-key contract-with-bigmap-init.spec.ts`. It signs with
`SECRET_KEY` (and an optional password) from the environment, or with
`defaultSecretKey` from `config.ts`. The account needs a nonzero balance on the
target testnet.

Run the controlled fresh-key setup checks with
`npx vitest run __tests__/fresh-key-setup.spec.ts`. They use local HTTP key-service
and RPC fixtures, request no real keys and send no operations. They do not verify
recovery from a real key-service outage.

## BLS shell RPC tests

Run from the repository root against an Octez node that exposes the BLS shell RPCs:

```sh
TAQUITO_BLS_RPC=https://rpc.shadownet.teztnets.com npx vitest run --config integration-tests/bls/vitest.config.ts
```

The five BLS methods are required on `RpcClientInterface`. External custom
implementations of that interface must add them.

## FA2.1 mockup tests

With Octez 25.3 installed, run from the repository root:

```sh
OCTEZ_CLIENT=/absolute/path/to/octez-client npm run test:fa21:local
```

`OCTEZ_CLIENT` defaults to `octez-client` on `PATH`. The mockup does not test
Taquito injection, real-node prevalidation, network transport or confirmation
polling, and a passing mockup run does not show that the network test
`__tests__/contract/fa21.spec.ts` passed. The tests do not claim complete FA2.1
conformance. The network test needs a funded test account: do not use public
bootstrap keys on public networks.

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

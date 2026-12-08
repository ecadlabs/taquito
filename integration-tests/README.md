# Taquito Integration Tests

The `integration-tests` directory contains the integration test suite for Taquito. These tests are executed against live Tezos testnets (and a local Octez Docker sandbox for `tz5` tests), ensuring a comprehensive evaluation of various Taquito use cases.

In CI, Taquito runs integration tests in parallel across shards using an internal keygen service (`go-tezos-keygen`) that pre-funds and leases ephemeral accounts per test. External contributors without access to the internal keygen service can run integration tests sequentially using a funded secret key.

## Running the tests

Build the packages first (`npm ci && npm run build` from the repository root). Networks, RPC URLs, known contracts and signer settings are in [`config.ts`](./config.ts), where environment variables override the defaults. The scripts in [`package.json`](./package.json) select the network and signer.

## Using a secret key instead of the Keygen API

The `*-secret-key` scripts sign with `SECRET_KEY` (and `PASSWORD_SECRET_KEY` for an encrypted key), or with `defaultSecretKey` from `config.ts`. The account needs a balance on the target testnet.

## The Keygen Service

The Keygen service (`go-tezos-keygen`) derives HD keys from a master seed, maintains a pre-funded pool in BoltDB, and hands out accounts via HTTP for parallel CI test runs:

1. **Fresh key mode (`/v2/<network>`)**: Returns a funded `secret_key` and `pkh` for tests that sign locally via `InMemorySigner` (for example, unrevealed account tests or higher-balance tests).
2. **Ephemeral lease mode (`/v2/<network>/ephemeral`)**: Leases a funded key from the pool and exposes a `RemoteSigner` endpoint (`/<network>/ephemeral/<id>/`) until the lease expires, after which the key is recycled back into the pool if sufficient balance remains.

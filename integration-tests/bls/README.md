# BLS shell RPC integration tests

Run from the repository root against an Octez node that exposes the BLS shell RPCs:

```sh
TAQUITO_BLS_RPC=https://rpc.shadownet.teztnets.com npx vitest run --config integration-tests/bls/vitest.config.ts
```

These endpoints perform cryptographic computations. The suite uses no account,
secret key, keygen service, signer or transaction. The explicit endpoint prevents
an accidental public-network dependency in ordinary package tests. Missing endpoint
configuration fails rather than silently skipping the suite.

See test-fixtures/bls-rpc.md and test-fixtures/bls-aggregate-proofs.md for the
independent Octez vector provenance.

# tz5 sandbox tests

The harness refuses implicit image downloads, so pull the pinned image first. From
the Taquito root, with Docker running and Node 24:

```sh
docker pull tezos/tezos@sha256:409124c53d848413eb83a5d1b19164fec5afe56117073534b657042d04173d07
npm run test:tz5:local
```

If the runner is killed before cleanup, locate its container with
`docker ps -a --filter label=taquito.test-suite=tz5` and remove that run's container
with `docker rm -f <container-name>`. Other runs may be active, so select the exact
container rather than removing everything with that label.

## Scope

The fee tests intentionally require a small per-content buffer for tz5 instead
of a percentage surcharge on its large byte fee. The default automatic reveal
fee must agree with the public `getRevealFee` helper.
Local unrevealed transfer and batch cases are required to validate reveal gas.
Contract schema signature bytes retain the existing hex return format; the
Michelson codec supplies typed signature unpacking.

This suite targets Octez 25.2's Ushuaia sandbox. A successful sandbox run does not
establish activation on mainnet or support for Quantumnet's other experimental
changes. Remote and hardware signer support is outside its scope. Follow-up
coverage should exercise originations, contract calls, contract parameters
containing ML-DSA values, and large operation payloads on the node.

## Known estimator limitations

- `smartRollupExecuteOutboxMessage` does not subtract the automatic reveal's size
  allocation from the remaining estimate. This overestimates fees, with a larger
  effect for tz5. A separate reveal avoids the duplicated allocation.
- The fixed automatic reveal gas budget can reject large batches because the
  first operation pays for checking the entire unsigned group. A separate reveal
  lets the following operation's simulation estimate that cost.

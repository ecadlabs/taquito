# tz5 sandbox tests

```sh
docker pull tezos/tezos@sha256:409124c53d848413eb83a5d1b19164fec5afe56117073534b657042d04173d07
```

## Known estimator limitations

- `smartRollupExecuteOutboxMessage` does not subtract the automatic reveal's size
  allocation from the remaining estimate. This overestimates fees, with a larger
  effect for tz5. A separate reveal avoids the duplicated allocation.
- The fixed automatic reveal gas budget can reject large batches because the
  first operation pays for checking the entire unsigned group. A separate reveal
  lets the following operation's simulation estimate that cost.

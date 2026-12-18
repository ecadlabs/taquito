'use strict';
// Representative read and simulation flows. Nothing here signs or injects: the signer only
// knows a public key, and flows that reach signing stop at the signer's error.

const SIGNING_STOP = 'wire-bench: read-only signer reached sign()';

class ReadOnlySigner {
  constructor(pkh, pk) {
    this.pkh = pkh;
    this.pk = pk;
  }
  async publicKeyHash() {
    return this.pkh;
  }
  async publicKey() {
    return this.pk;
  }
  async secretKey() {
    return undefined;
  }
  async sign() {
    throw new Error(SIGNING_STOP);
  }
}

async function untilSigning(promise) {
  try {
    await promise;
  } catch (e) {
    if (e && e.message === SIGNING_STOP) return 'stopped-at-sign';
    throw e;
  }
  throw new Error('flow unexpectedly completed without signing');
}

// Shadownet fixtures (see integration-tests/known-contracts-shadownet.ts).
const defaults = {
  // Funded, revealed account; only its public key is used.
  sourcePkh: 'tz1TnEtqDV9mZyts2pfMy6Jw1BTPs4LMjL8M',
  sourcePk: 'edpktosVHk2f3Yrz9Jb6rMrk6uVy4sTxVhP2iyF39AdgzvsTWgbaLy',
  recipient: 'tz1bwsEWCwSEXdRvnJxvegQZKeX5dj6oKEys',
  fa2: 'KT1K1PkGpfnQJxB8t5NhDJ9CCaUkZKyrdu6N',
  fa2Owner: 'tz1bwsEWCwSEXdRvnJxvegQZKeX5dj6oKEys',
  viewContract: 'KT1GeT5vTQu24zgP275kEGCcAWk7SjqL9hZv',
  saplingContract: 'KT1X2Y12axiKCiPkHhnvS5aBHcnPKYWgWxnN',
  // BIP39 test vector; any viewing key gives a full scan.
  saplingMnemonic:
    'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
  operators: [
    'tz1bwsEWCwSEXdRvnJxvegQZKeX5dj6oKEys',
    'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
    'tz1ZT7mkUoeTY1TiFuQYTT7Fc1ad7czaMXoE',
    'tz1QCxt7w3AFUEGQ4PNyHCy9BqoiNj9qyRtb',
    'tz3dmQDL4y6LnP94ciPjmpZwE1SXSgjUE3ik',
  ],
};

function makeToolkit(T, rpcUrl, { cache = false } = {}) {
  const rpc = cache ? new T.rpc.RpcClientCache(new T.rpc.RpcClient(rpcUrl)) : rpcUrl;
  return new T.taquito.TezosToolkit(rpc);
}

function withSigner(T, tezos, fx) {
  tezos.setSignerProvider(new ReadOnlySigner(fx.sourcePkh, fx.sourcePk));
  return tezos;
}

// Poll the head every pollMs instead of a third of the block time (replay runs fast blocks).
function withPolling(T, tezos, pollMs) {
  if (pollMs) {
    const { PollingSubscribeProvider } = T.taquito;
    tezos.setStreamProvider(
      tezos.getFactory(PollingSubscribeProvider)({ pollingIntervalMilliseconds: pollMs })
    );
  }
  return tezos;
}

function updateOperator(fx, operator) {
  return [{ add_operator: { owner: fx.sourcePkh, operator, token_id: 0 } }];
}

/** Flow definitions. `run(ctx)` gets { T, rpcUrl, fx, cache, setup }. */
const flows = {
  '1-balance-delegate': {
    async run({ T, rpcUrl, fx, cache }) {
      const tezos = makeToolkit(T, rpcUrl, { cache });
      await Promise.all([tezos.tz.getBalance(fx.sourcePkh), tezos.tz.getDelegate(fx.sourcePkh)]);
    },
  },
  '2-contract-read': {
    async run({ T, rpcUrl, fx, cache }) {
      const tezos = makeToolkit(T, rpcUrl, { cache });
      const c = await tezos.contract.at(fx.fa2);
      const storage = await c.storage();
      await storage.ledger.get({ 0: fx.fa2Owner, 1: 0 });
      const keys = [];
      for (let i = 0; i < 10; i++) keys.push({ 0: fx.fa2Owner, 1: i });
      await storage.ledger.getMultipleValues(keys);
      const v = await tezos.contract.at(fx.viewContract);
      await v.contractViews.add(1).executeView({ viewCaller: fx.fa2 });
    },
  },
  '2a-at-storage': {
    async run({ T, rpcUrl, fx, cache }) {
      const tezos = makeToolkit(T, rpcUrl, { cache });
      const c = await tezos.contract.at(fx.fa2);
      await c.storage();
      await c.storage();
    },
  },
  '3a-estimate-transfer': {
    async run({ T, rpcUrl, fx, cache }) {
      const tezos = withSigner(T, makeToolkit(T, rpcUrl, { cache }), fx);
      await tezos.estimate.transfer({ to: fx.recipient, amount: 1, mutez: true });
    },
  },
  '3b-estimate-call': {
    async run({ T, rpcUrl, fx, cache }) {
      const tezos = withSigner(T, makeToolkit(T, rpcUrl, { cache }), fx);
      const c = await tezos.contract.at(fx.fa2);
      await tezos.estimate.contractCall(
        c.methodsObject.update_operators(updateOperator(fx, fx.operators[0]))
      );
    },
  },
  '3c-estimate-batch5': {
    async run({ T, rpcUrl, fx, cache }) {
      const tezos = withSigner(T, makeToolkit(T, rpcUrl, { cache }), fx);
      const c = await tezos.contract.at(fx.fa2);
      await tezos.estimate.batch(
        fx.operators.map((op) => ({
          kind: 'transaction',
          ...c.methodsObject.update_operators(updateOperator(fx, op)).toTransferParams(),
        }))
      );
    },
  },
  '4a-transfer-to-sign': {
    async run({ T, rpcUrl, fx, cache }) {
      const tezos = withSigner(T, makeToolkit(T, rpcUrl, { cache }), fx);
      return untilSigning(tezos.contract.transfer({ to: fx.recipient, amount: 1, mutez: true }));
    },
  },
  '4b-call-to-sign': {
    async run({ T, rpcUrl, fx, cache }) {
      const tezos = withSigner(T, makeToolkit(T, rpcUrl, { cache }), fx);
      const c = await tezos.contract.at(fx.fa2);
      return untilSigning(
        c.methodsObject.update_operators(updateOperator(fx, fx.operators[0])).send()
      );
    },
  },
  '4c-batch3-to-sign': {
    async run({ T, rpcUrl, fx, cache }) {
      const tezos = withSigner(T, makeToolkit(T, rpcUrl, { cache }), fx);
      const c = await tezos.contract.at(fx.fa2);
      const batch = tezos.contract
        .batch()
        .withTransfer({ to: fx.recipient, amount: 1, mutez: true })
        .withTransfer({ to: fx.operators[1], amount: 1, mutez: true })
        .withContractCall(c.methodsObject.update_operators(updateOperator(fx, fx.operators[0])));
      return untilSigning(batch.send());
    },
  },
  '5a-wallet-confirm3': {
    pending: true,
    async run({ T, rpcUrl, setup, pollMs }) {
      const tezos = withPolling(T, makeToolkit(T, rpcUrl), pollMs);
      tezos.setProvider({ config: { confirmationPollingTimeoutSecond: 60 } });
      const op = await tezos.operation.createOperation(setup.opHash);
      const res = await op.confirmation(3);
      return { blocks: res && res.block ? res.block.header.level - setup.headLevel : undefined };
    },
  },
  // As after wallet.transfer().send(): monitoring starts at the head level read before sending.
  '5c-wallet-send-confirm1': {
    pending: true,
    async run({ T, rpcUrl, setup, pollMs }) {
      const tezos = withPolling(T, makeToolkit(T, rpcUrl), pollMs);
      tezos.setProvider({ config: { confirmationPollingTimeoutSecond: 60 } });
      const op = await tezos.operation.createOperation(setup.opHash, {
        blockIdentifier: String(setup.headLevel),
      });
      const res = await op.confirmation(1);
      return { blocks: res && res.block ? res.block.header.level - setup.headLevel : undefined };
    },
  },
  '5b-contract-confirm3': {
    pending: true,
    async run({ T, rpcUrl, setup, pollMs }) {
      const tezos = withPolling(T, makeToolkit(T, rpcUrl), pollMs);
      const op = new T.taquito.Operation(
        setup.opHash,
        { opbytes: '', opOb: { branch: setup.branch, contents: [] } },
        [],
        tezos.operation['context']
      );
      const level = await op.confirmation(3, 60);
      return { blocks: level - setup.headLevel };
    },
  },
  '6-token-metadata': {
    liveOnly: true,
    async run({ T, rpcUrl, fx, cache }) {
      const tezos = makeToolkit(T, rpcUrl, { cache });
      tezos.addExtension(new T.tzip16.Tzip16Module());
      const c = await tezos.contract.at(
        fx.fa2,
        T.taquito.compose(T.tzip12.tzip12, T.tzip16.tzip16)
      );
      await c.tzip12().getTokenMetadata(0);
    },
  },
  '7-sapling-scan': {
    liveOnly: true,
    async run({ T, rpcUrl, fx }) {
      const tezos = makeToolkit(T, rpcUrl);
      const sk = await T.sapling.InMemorySpendingKey.fromMnemonic(fx.saplingMnemonic);
      const toolkit = new T.sapling.SaplingToolkit(
        { saplingSigner: sk },
        { contractAddress: fx.saplingContract, memoSize: 8 },
        new T.taquito.RpcReadAdapter(tezos.rpc)
      );
      const viewer = await toolkit.getSaplingTransactionViewer();
      await viewer.getIncomingAndOutgoingTransactions();
    },
  },
};

/**
 * For confirmation flows: pick a validated mempool operation that will land in the next block,
 * so polling starts before inclusion as it would after an injection. Not recorded.
 */
async function pendingOperation(rpcUrl) {
  const get = (p) => fetch(rpcUrl + p).then((r) => r.json());
  const managerOps = async () => {
    const { validated = [] } = await get('/chains/main/mempool/pending_operations?validated=true');
    return validated.filter(
      (o) => o.contents && o.contents[0] && o.contents[0].counter !== undefined
    );
  };
  // Operations that stay in the mempool across blocks (for example failing outbox executions)
  // may never be included. Wait for a new block and take a manager operation that arrived
  // after it, so polling starts before the operation lands, as after an injection.
  const stale = new Set((await managerOps()).map((o) => o.hash));
  const start = (await get('/chains/main/blocks/head/header')).level;
  let header;
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 250));
    header = await get('/chains/main/blocks/head/header');
    if (header.level !== start) break;
  }
  let pick;
  for (let i = 0; i < 40 && !pick; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, 250));
    pick = (await managerOps()).find((o) => !stale.has(o.hash));
  }
  if (!pick) throw new Error('no fresh pending operation in mempool');
  return { opHash: pick.hash, branch: pick.branch, headLevel: header.level };
}

module.exports = { flows, defaults, ReadOnlySigner, pendingOperation, SIGNING_STOP };

import {
  InvalidAddressError,
  InvalidBigMapParameterError,
  InvalidBlockIdError,
  InvalidChainIdError,
  InvalidContractAddressError,
  ParameterValidationError,
} from '@taquito/core';
import { encodeExpr } from '@taquito/utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpBackend } from '@taquito/http-utils';
import { RpcClient, RpcClientCache } from '../src/taquito-rpc';

const ROOT = 'https://rpc.invalid';
const TZ1 = 'tz1KqYu4VQG67fgq1Pfn93ASoZxhSW7mTDbC';
const TZ4 = 'tz4HQ8VeXAyrZMhES1qLMJAc9uAVXjbMpS8u';
const KT1 = 'KT1Fe71jyjrxFg9ZrYqtvaX7uQjcLo7svE4D';
const SR1 = 'sr1J4MBaQqTGNwUqfcUusy3xUmH6HbMK7kYy';
const EPX1 = 'epx18RJJqrYuJQqhB636BWvukU3XBNQGbtm8C';
const BLOCK_HASH = 'BLockGenesisGenesisGenesisGenesisGenesisf79b5d1CoW2';
const EXPR = encodeExpr('050100000003616263');

function setup(chain?: string) {
  const backend = new HttpBackend();
  const request = vi.spyOn(backend, 'createRequest').mockResolvedValue({});
  const rpc = new RpcClient(ROOT, chain, backend);
  return { rpc, request };
}

function requestedUrl(request: ReturnType<typeof setup>['request']): string {
  expect(request).toHaveBeenCalledTimes(1);
  return request.mock.calls[0][0].url;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('block identifiers', () => {
  // Forms accepted by Octez parse_block (src/lib_shell_services/block_services.ml).
  const valid = [
    'head',
    'head~2',
    'head-2',
    'genesis',
    'genesis+5',
    'checkpoint',
    'checkpoint~1',
    'checkpoint-1',
    'checkpoint+1',
    'savepoint',
    'savepoint~2',
    'savepoint+3',
    'caboose',
    'caboose-1',
    'caboose+3',
    '0',
    '42',
    '123~2',
    '123-2',
    '123+2',
    BLOCK_HASH,
    `${BLOCK_HASH}~2`,
    `${BLOCK_HASH}-2`,
    `${BLOCK_HASH}+2`,
    // OCaml integer syntax and delimiter forms that Octez also parses and 25.2.0 sent unchanged.
    'head~0x2',
    'head~0o2',
    'head~0b10',
    'head~1_0',
    'head~',
    '~head',
    '+5',
    '-0',
    '0x5',
    '1_000',
  ];

  it.each(valid)('sends %s unchanged', async (block) => {
    const { rpc, request } = setup();
    await rpc.getBlockHeader({ block });
    expect(requestedUrl(request)).toBe(`${ROOT}/chains/main/blocks/${block}/header`);
  });

  it('accepts a numeric level passed as a number', async () => {
    const { rpc, request } = setup();
    await rpc.getBlockHeader({ block: 42 as unknown as string });
    expect(requestedUrl(request)).toBe(`${ROOT}/chains/main/blocks/42/header`);
  });

  const invalid = [
    '',
    '../../../network/peers?',
    '%2e%2e/%2e%2e/%2e%2e/network/peers?',
    'head/../../network/peers',
    'head?x',
    'head#x',
    'head/',
    'head+1',
    'genesis~1',
    'genesis-1',
    '-1',
    '1.5',
    'head~2~3',
    'head~+2',
    'head~-1',
    'head~ 2',
    'Head',
    ' head',
    'BLnotahash',
    `${BLOCK_HASH.slice(0, -1)}3`,
    `${BLOCK_HASH}%2f..`,
  ];

  it.each(invalid)('rejects %j before any request', async (block) => {
    const { rpc, request } = setup();
    await expect(rpc.getBlockHeader({ block })).rejects.toBeInstanceOf(InvalidBlockIdError);
    expect(request).not.toHaveBeenCalled();
  });

  it('puts the checked string in the path when the value converts differently each time', async () => {
    const { rpc, request } = setup();
    const values = ['head', '../../../network/peers?'];
    const shifty = { toString: () => values.shift() ?? 'head' };
    await rpc.getBlockHeader({ block: shifty as unknown as string });
    expect(requestedUrl(request)).toBe(`${ROOT}/chains/main/blocks/head/header`);
  });

  it('rejects a bad block on a POST helper before any request', async () => {
    const { rpc, request } = setup();
    await expect(
      rpc.forgeOperations({ branch: BLOCK_HASH, contents: [] }, { block: '../../injection' })
    ).rejects.toBeInstanceOf(InvalidBlockIdError);
    expect(request).not.toHaveBeenCalled();
  });
});

describe('chain identifiers', () => {
  // Forms accepted by Octez parse_chain (src/lib_shell_services/block_services.ml).
  it.each(['main', 'test', 'NetXdQprcVkpaWU', 'NetXnHfVqm9iesp'])(
    'sends %s unchanged',
    async (chain) => {
      const { rpc, request } = setup(chain);
      await rpc.getChainId();
      expect(requestedUrl(request)).toBe(`${ROOT}/chains/${chain}/chain_id`);
    }
  );

  it('defaults to main', async () => {
    const { rpc, request } = setup(undefined);
    await rpc.getBlockHash();
    expect(requestedUrl(request)).toBe(`${ROOT}/chains/main/blocks/head/hash`);
  });

  it.each(['', 'Main', 'custom', 'main/../../network/peers?', 'main?x', '..', 'NetXdQprcVkpaWX'])(
    'rejects %j before any request',
    async (chain) => {
      const { rpc, request } = setup(chain);
      await expect(rpc.getChainId()).rejects.toBeInstanceOf(InvalidChainIdError);
      await expect(rpc.getBlockHash()).rejects.toBeInstanceOf(InvalidChainIdError);
      await expect(rpc.getPendingOperations()).rejects.toBeInstanceOf(InvalidChainIdError);
      expect(request).not.toHaveBeenCalled();
    }
  );

  it('checks the chain again after it changes', async () => {
    const { rpc, request } = setup('NetXdQprcVkpaWU');
    await rpc.getChainId();
    Object.assign(rpc, { chain: 'main/../../network/peers?' });
    await expect(rpc.getChainId()).rejects.toBeInstanceOf(InvalidChainIdError);
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe('big map identifiers', () => {
  it.each(['0', '123'])('sends id %s and an expression hash unchanged', async (id) => {
    const { rpc, request } = setup();
    await rpc.getBigMapExpr(id, EXPR);
    expect(requestedUrl(request)).toBe(
      `${ROOT}/chains/main/blocks/head/context/big_maps/${id}/${EXPR}`
    );
  });

  it.each(['', '-1', '1.5', 'x', '1/../../../../network/peers?', '1?x'])(
    'rejects id %j before any request',
    async (id) => {
      const { rpc, request } = setup();
      await expect(rpc.getBigMapExpr(id, EXPR)).rejects.toBeInstanceOf(InvalidBigMapParameterError);
      expect(request).not.toHaveBeenCalled();
    }
  );

  it.each([
    '',
    '../../../../network/peers#',
    `${EXPR}/../x`,
    `${EXPR.slice(0, -1)}${EXPR.endsWith('a') ? 'b' : 'a'}`,
    TZ1,
  ])('rejects expression %j before any request', async (expr) => {
    const { rpc, request } = setup();
    await expect(rpc.getBigMapExpr('1', expr)).rejects.toBeInstanceOf(InvalidBigMapParameterError);
    expect(request).not.toHaveBeenCalled();
  });

  it('puts the checked id in the path when the value converts differently each time', async () => {
    const { rpc, request } = setup();
    const values = ['1', '1/../../../../network/peers?'];
    const shifty = { toString: () => values.shift() ?? '1' };
    await rpc.getBigMapExpr(shifty as unknown as string, EXPR);
    expect(requestedUrl(request)).toBe(
      `${ROOT}/chains/main/blocks/head/context/big_maps/1/${EXPR}`
    );
  });
});

describe('sapling state identifiers', () => {
  it.each(['0', '5'])('sends id %s unchanged', async (id) => {
    const { rpc, request } = setup();
    await rpc.getSaplingDiffById(id);
    expect(requestedUrl(request)).toBe(
      `${ROOT}/chains/main/blocks/head/context/sapling/${id}/get_diff`
    );
  });

  it.each(['', '-1', 'x', '1/../../../../../../network/peers?', '1#'])(
    'rejects id %j before any request',
    async (id) => {
      const { rpc, request } = setup();
      await expect(rpc.getSaplingDiffById(id)).rejects.toBeInstanceOf(ParameterValidationError);
      expect(request).not.toHaveBeenCalled();
    }
  );
});

describe('addresses in path segments', () => {
  type Call = (rpc: RpcClient, address: string) => Promise<unknown>;
  const ticket = { ticketer: KT1, content_type: { prim: 'string' }, content: { string: 'a' } };
  const methods: [string, string, Call][] = [
    ['getBalance', 'contracts/A/balance', (r, a) => r.getBalance(a)],
    ['getSpendable', 'contracts/A/spendable', (r, a) => r.getSpendable(a)],
    [
      'getBalanceAndFrozenBonds',
      'contracts/A/balance_and_frozen_bonds',
      (r, a) => r.getBalanceAndFrozenBonds(a),
    ],
    [
      'getSpendableAndFrozenBonds',
      'contracts/A/spendable_and_frozen_bonds',
      (r, a) => r.getSpendableAndFrozenBonds(a),
    ],
    ['getFullBalance', 'contracts/A/full_balance', (r, a) => r.getFullBalance(a)],
    ['getStakedBalance', 'contracts/A/staked_balance', (r, a) => r.getStakedBalance(a)],
    [
      'getUnstakedFinalizableBalance',
      'contracts/A/unstaked_finalizable_balance',
      (r, a) => r.getUnstakedFinalizableBalance(a),
    ],
    [
      'getUnstakedFrozenBalance',
      'contracts/A/unstaked_frozen_balance',
      (r, a) => r.getUnstakedFrozenBalance(a),
    ],
    ['getUnstakeRequests', 'contracts/A/unstake_requests', (r, a) => r.getUnstakeRequests(a)],
    ['getContract', 'contracts/A', (r, a) => r.getContract(a)],
    ['getCounter', 'contracts/A/counter', (r, a) => r.getCounter(a)],
    ['getManagerKey', 'contracts/A/manager_key', (r, a) => r.getManagerKey(a)],
    ['getDelegate', 'contracts/A/delegate', (r, a) => r.getDelegate(a)],
    ['getDelegates', 'delegates/A', (r, a) => r.getDelegates(a)],
    ['getVotingInfo', 'delegates/A/voting_info', (r, a) => r.getVotingInfo(a)],
    [
      'getSaplingDiffByContract',
      'contracts/A/single_sapling_get_diff',
      (r, a) => r.getSaplingDiffByContract(a),
    ],
    ['getStorageUsedSpace', 'contracts/A/storage/used_space', (r, a) => r.getStorageUsedSpace(a)],
    ['getStoragePaidSpace', 'contracts/A/storage/paid_space', (r, a) => r.getStoragePaidSpace(a)],
    ['getTicketBalance', 'contracts/A/ticket_balance', (r, a) => r.getTicketBalance(a, ticket)],
    [
      'getAllTicketBalances',
      'contracts/A/all_ticket_balances',
      (r, a) => r.getAllTicketBalances(a),
    ],
    [
      'getActiveStakingParameters',
      'delegates/A/active_staking_parameters',
      (r, a) => r.getActiveStakingParameters(a),
    ],
    [
      'getPendingStakingParameters',
      'delegates/A/pending_staking_parameters',
      (r, a) => r.getPendingStakingParameters(a),
    ],
    ['getDestinationIndex', 'destination/A/index', (r, a) => r.getDestinationIndex(a)],
  ];
  const contractOnly: [string, string, Call][] = [
    ['getStorage', 'contracts/A/storage', (r, a) => r.getStorage(a)],
    ['getScript', 'contracts/A/script', (r, a) => r.getScript(a)],
    ['getNormalizedScript', 'contracts/A/script/normalized', (r, a) => r.getNormalizedScript(a)],
    ['getEntrypoints', 'contracts/A/entrypoints', (r, a) => r.getEntrypoints(a)],
  ];

  const valid = [TZ1, TZ4, KT1, SR1];
  const bad = [
    `${TZ1}%/../../../../../../../network/peers?`,
    `${KT1}%2f..%2f..`,
    `${KT1}%default`,
    `${TZ1}/../x`,
    `${TZ1}?x`,
    `${TZ1}#x`,
    '../../../../network/peers?',
    '..',
    '',
  ];

  describe.each(methods)('%s', (_name, path, call) => {
    it('sends tz1, tz4, KT1 and sr1 addresses unchanged', async () => {
      for (const address of valid) {
        const { rpc, request } = setup();
        await call(rpc, address).catch(() => undefined);
        expect(requestedUrl(request)).toBe(
          `${ROOT}/chains/main/blocks/head/context/${path.replace('A', address)}`
        );
      }
    });

    it('rejects an entrypoint suffix, path characters and non-addresses before any request', async () => {
      for (const address of bad) {
        const { rpc, request } = setup();
        await expect(call(rpc, address), address).rejects.toBeInstanceOf(InvalidAddressError);
        expect(request).not.toHaveBeenCalled();
      }
    });
  });

  describe.each(contractOnly)('%s', (_name, path, call) => {
    it('sends a contract address unchanged', async () => {
      const { rpc, request } = setup();
      await call(rpc, KT1).catch(() => undefined);
      expect(requestedUrl(request)).toBe(
        `${ROOT}/chains/main/blocks/head/context/${path.replace('A', KT1)}`
      );
    });

    it('rejects the same inputs before any request', async () => {
      for (const address of bad) {
        const { rpc, request } = setup();
        await expect(call(rpc, address), address).rejects.toBeInstanceOf(
          InvalidContractAddressError
        );
        expect(request).not.toHaveBeenCalled();
      }
    });
  });

  it('getDestinationIndex also takes a zk rollup address', async () => {
    const { rpc, request } = setup();
    await rpc.getDestinationIndex(EPX1);
    expect(requestedUrl(request)).toBe(
      `${ROOT}/chains/main/blocks/head/context/destination/${EPX1}/index`
    );
    for (const bad of [`${EPX1.slice(0, -1)}D`, `${EPX1}%deposit`, `${EPX1}/../x`]) {
      await expect(rpc.getDestinationIndex(bad), bad).rejects.toBeInstanceOf(InvalidAddressError);
    }
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('rejects through RpcClientCache before any request', async () => {
    const { rpc, request } = setup();
    const cache = new RpcClientCache(rpc);
    await expect(cache.getBalance(`${TZ1}%/../../x`)).rejects.toBeInstanceOf(InvalidAddressError);
    await expect(cache.getBalance(TZ1, { block: '../x' })).rejects.toBeInstanceOf(
      InvalidBlockIdError
    );
    expect(request).not.toHaveBeenCalled();
    cache.deleteAllCachedData();
  });
});

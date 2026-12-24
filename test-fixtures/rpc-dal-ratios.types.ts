import type { RpcClient } from '@taquito/rpc';

type DalConstants = Awaited<ReturnType<RpcClient['getConstants']>>['dal_parametric'];
// As nodes return them, for example rpc.tzkt.io/mainnet on 2026-12-24.
const ratios: Pick<
  DalConstants,
  'minimal_participation_ratio' | 'rewards_ratio' | 'traps_fraction'
> = {
  minimal_participation_ratio: { numerator: '16', denominator: '25' },
  rewards_ratio: { numerator: '1', denominator: '10' },
  traps_fraction: { numerator: '1', denominator: '2000' },
};
// @ts-expect-error The node sends strings, so `+` would join them instead of adding.
const invalid: DalConstants['rewards_ratio'] = { numerator: 1, denominator: 10 };
void [ratios, invalid];

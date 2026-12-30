import type { RpcClient } from '@taquito/rpc';

type Constants = Awaited<ReturnType<RpcClient['getConstants']>>;
type DalConstants = Constants['dal_parametric'];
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
declare const response: Constants;
const constants: Pick<Constants, 'liquidity_baking_subsidy' | 'max_slashing_threshold'> = {
  // `getConstants` converts it to a `BigNumber`, like `cost_per_byte`.
  liquidity_baking_subsidy: response.cost_per_byte,
  // As nodes return it since protocol 022.
  max_slashing_threshold: { numerator: 1, denominator: 3 },
};
void [ratios, invalid, constants];

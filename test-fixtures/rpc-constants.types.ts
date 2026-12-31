import type {
  ConstantsResponseProto020,
  ConstantsResponseProto021,
  Ratio,
  RpcClient,
} from '@taquito/rpc';

// Code written against Taquito 25.2.0 must keep compiling in every 25.x release, so these
// declarations stay as they were even where the node sends something else.
type Constants = Awaited<ReturnType<RpcClient['getConstants']>>;
declare const response: Constants;

const ratios: Ratio[] = [
  response.dal_parametric.minimal_participation_ratio,
  response.dal_parametric.rewards_ratio,
  response.dal_parametric.traps_fraction,
];
const mock: Pick<Constants['dal_parametric'], 'rewards_ratio'> = {
  rewards_ratio: { numerator: 1, denominator: 10 },
};
const zkRollup: number = response.zk_rollup_enable;
const zkRollupMock: Pick<Constants, 'zk_rollup_enable'> = { zk_rollup_enable: 0 };
const subsidyText: string = response.liquidity_baking_subsidy;
const subsidy: Constants['cost_per_byte'] = response.liquidity_baking_subsidy;
const slashing: Ratio = response.max_slashing_threshold;
const slashingNumber: number = response.max_slashing_threshold;
const proto021: ConstantsResponseProto021 = response;
const proto020: ConstantsResponseProto020 = response;
void [ratios, mock, zkRollup, zkRollupMock, subsidyText, subsidy];
void [slashing, slashingNumber, proto021, proto020];

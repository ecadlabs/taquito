// Octez-client reveal gas budgets: Tallinn for tz1 to tz4, Ushuaia for tz5.
const REVEAL_GAS_LIMIT = {
  TZ1: 171,
  TZ2: 157,
  TZ3: 447,
  TZ4: 3252,
  // Octez 25.2, Ushuaia sandbox: 211.313 gas consumed by a standalone tz5 reveal.
  TZ5: 212,
};
// value is based on octez-client reveal operation fee of each address type in Tallinn Protocol
const REVEAL_FEE = {
  TZ1: 278,
  TZ2: 277,
  TZ3: 306,
  TZ4: 736,
};
// value is based on octez-client reveal operation storageLimit of all address type in Tallinn Protocol
export const REVEAL_STORAGE_LIMIT = 0;
// protocol constants in Tallinn Protocol
// NOTE: When updating constants here, also check:
//   website/src/config/tezos-constants.mjs (documentation constants, versioned by doc version)
export const ORIGINATION_SIZE = 257;
// protocol constants in Tallinn Protocol
export const COST_PER_BYTE = 250;

export enum Protocols {
  Pt24m4xi = 'Pt24m4xiPbLDhVgVfABUjirbmda3yohdN82Sp9FeuAXJ4eV9otd',
  PsBABY5H = 'PsBABY5HQTSkA4297zNHfsZNKtxULfL18y95qb3m53QJiXGmrbU',
  PsBabyM1 = 'PsBabyM1eUXZseaJdmXFApDSBqj8YBfwELoxZHHW77EMcAbbwAS',
  PsCARTHA = 'PsCARTHAGazKbHtnKfLzQg3kms52kSRpgnDY982a9oYsSXRLQEb',
  PsDELPH1 = 'PsDELPH1Kxsxt8f9eWbxQeRxkjfbxoqM52jvs5Y5fBxWWh4ifpo',
  PtEdo2Zk = 'PtEdo2ZkT9oKpimTah6x2embF25oss54njMuPzkJTEi5RqfdZFA',
  PsFLorena = 'PsFLorenaUUuikDWvMDr6fGBRG8kt3e3D3fHoXK1j1BFRxeSH4i',
  PtGRANADs = 'PtGRANADsDU8R9daYKAgWnQYAJ64omN1o3KMGVCykShA97vQbvV',
  PtHangz2 = 'PtHangz2aRngywmSRGGvrcTyMbbdpWdpFKuS4uMWxg2RaH9i1qx',
  PsiThaCa = 'PsiThaCaT47Zboaw71QWScM8sXeMM7bbQFncK9FLqYc6EKdpjVP',
  Psithaca2 = 'Psithaca2MLRFYargivpo7YvUr7wUDqyxrdhC5CQq78mRvimz6A',
  PtJakart2 = 'PtJakart2xVj7pYXJBXrqHgd82rdkLey5ZeeGwDgPp9rhQUbSqY',
  PtKathman = 'PtKathmankSpLLDALzWw7CGD2j2MtyveTwboEYokqUCP4a1LxMg',
  PtLimaPtL = 'PtLimaPtLMwfNinJi9rCfDPWea8dFgTZ1MeJ9f1m2SRic6ayiwW',
  PtMumbaii = 'PtMumbaiiFFEGbew1rRjzSPyzRbA51Tm3RVZL5suHPxSZYDhCEc',
  PtMumbai2 = 'PtMumbai2TmsJHNGRkD8v8YDbtao7BLUC3wjASn1inAKLFCjaH1',
  PtNairobi = 'PtNairobiyssHuh87hEhfVBGCVrK3WnS8Z2FT4ymB5tAa4r1nQf',
  ProxfordY = 'ProxfordYmVfjWnRcgjWH36fW6PArwqykTFzotUxRs6gmTcZDuH',
  PtParisBx = 'PtParisBxoLz5gzMmn3d9WBQNoPSZakgnkMC2VNuQ3KXfUtUQeZ',
  PsParisCZ = 'PsParisCZo7KAh1Z1smVd9ZMZ1HHn5gkzbM94V3PLCpknFWhUAi',
  PsQuebecn = 'PsQuebecnLByd3JwTiGadoG4nGWi3HYiLXUjkibeFV8dCFeVMUg',
  PsRiotuma = 'PsRiotumaAMotcRoDWW1bysEhQy2n1M5fy8JgRp8jjRfHGmfeA7',
  PtSeouLou = 'PtSeouLouXkxhg39oWzjxDWaCydNfR3RxCUrNe4Q9Ro8BTehcbh',
  PtTALLiNt = 'PtTALLiNtPec7mE7yY4m3k26J8Qukef3E3ehzhfXgFZKGtDdAXu',
  PsUshuai9 = 'PsUshuai9QapM5TGj1JpuVGkdxz5GykdnEvS6Rh8SUVrARvZLCY',
  PtUSHuaiA = 'PtUSHuaiA2pg9vB3Lruk6qkuvu55J41qxECxUuNRXj3HDFmykQy',
  ProtoALpha = 'ProtoALphaALphaALphaALphaALphaALphaALphaALphaDdp3zK',
}

export const protocols = {
  '004': [Protocols.Pt24m4xi],
  '005': [Protocols.PsBABY5H, Protocols.PsBabyM1],
  '006': [Protocols.PsCARTHA],
  '007': [Protocols.PsDELPH1],
  '008': [Protocols.PtEdo2Zk], // edonet v2
  '009': [Protocols.PsFLorena],
  '010': [Protocols.PtGRANADs],
  '011': [Protocols.PtHangz2], // hangzhou v2,
  '012': [Protocols.PsiThaCa, Protocols.Psithaca2],
  '013': [Protocols.PtJakart2],
  '014': [Protocols.PtKathman],
  '015': [Protocols.PtLimaPtL],
  '016': [Protocols.PtMumbai2], // mumbai v2
  '017': [Protocols.PtNairobi],
  '019': [Protocols.ProxfordY],
  '020': [Protocols.PtParisBx, Protocols.PsParisCZ],
  '021': [Protocols.PsQuebecn],
  '022': [Protocols.PsRiotuma],
  '023': [Protocols.PtSeouLou],
  '024': [Protocols.PtTALLiNt],
  '025': [Protocols.PsUshuai9],
  '026': [Protocols.PtUSHuaiA],
  '027': [Protocols.ProtoALpha],
};

export enum ChainIds {
  MAINNET = 'NetXdQprcVkpaWU',
  GHOSTNET = 'NetXnHfVqm9iesp',
  SHADOWNET = 'NetXsqzbfFenSTS',
  CARTHAGENET = 'NetXjD3HPJJjmcd',
  DELPHINET = 'NetXm8tYqnMWky1',
  EDONET = 'NetXSgo1ZT2DRUG',
  FLORENCENET = 'NetXxkAx4woPLyu',
  GRANADANET = 'NetXz969SFaFn8k',
  HANGZHOUNET = 'NetXZSsxBpMQeAT',
  ITHACANET = 'NetXbhmtAbMukLc',
  JAKARTANET2 = 'NetXLH1uAxK7CCh',
  KATHMANDUNET = 'NetXazhm4yetmff',
  LIMANET = 'NetXizpkH94bocH',
  MUMBAINET = 'NetXQw6nWSnrJ5t',
  MUMBAINET2 = 'NetXgbcrNtXD2yA',
  NAIROBINET = 'NetXyuzvDo2Ugzb',
  OXFORDNET2 = 'NetXxWsskGahzQB',
  PARISBNET = 'NetXo8SqH1c38SS',
  PARISCNET = 'NetXXWAHLEvre9b',
  QUEBECNET = 'NetXuTeGinLEqxp',
  RIONET = 'NetXPdgaoabtBth',
  SEOULNET = 'NetXd56aBs1aeW3',
  TALLINNNET = 'NetXe8DbhW9A1eS',
  USHUAIANET = 'NetXpX8WSZkAZZA',
}

export const getRevealGasLimit = (address: string) =>
  Math.round((getRevealGasLimitInternal(address) * 37) / 10);

/** Signed standalone reveal size allowance used when allocating estimated operation bytes. */
export const getRevealOperationSize = (address: string) => {
  if (address.startsWith('tz5')) {
    // Branch + manager fields + 1313-byte tagged key + proof option + 2422-byte
    // tagged signature, with room for the variable-width fee, counter and limits.
    return 3808;
  }
  return address.startsWith('tz4') ? 311 : 162;
};

const getRevealGasLimitInternal = (address: string) => {
  switch (address.substring(0, 3)) {
    case 'tz1':
      return REVEAL_GAS_LIMIT.TZ1;
    case 'tz2':
      return REVEAL_GAS_LIMIT.TZ2;
    case 'tz3':
      return REVEAL_GAS_LIMIT.TZ3;
    case 'tz4':
      return REVEAL_GAS_LIMIT.TZ4;
    case 'tz5':
      return REVEAL_GAS_LIMIT.TZ5;
    default:
      throw new Error(`Cannot estimate reveal gas limit for ${address}`);
  }
};

export const getRevealFee = (address: string) => {
  const fee = getRevealFeeInternal(address);
  // Keep a fixed buffer for tz5 instead of a percentage on its large byte fee.
  return address.startsWith('tz5') ? fee + 20 : Math.round((fee * 12) / 10);
};

export const getRevealFeeInternal = (address: string) => {
  switch (address.substring(0, 3)) {
    case 'tz1':
      return REVEAL_FEE.TZ1;
    case 'tz2':
      return REVEAL_FEE.TZ2;
    case 'tz3':
      return REVEAL_FEE.TZ3;
    case 'tz4':
      return REVEAL_FEE.TZ4 * 1.7;
    case 'tz5':
      // Default node prices: 1 mutez/byte, 0.1 mutez/gas, 100 mutez base fee.
      return Math.ceil(getRevealOperationSize(address) + getRevealGasLimit(address) / 10 + 100);
    default:
      throw new Error(`Cannot estimate reveal fee for ${address}`);
  }
};

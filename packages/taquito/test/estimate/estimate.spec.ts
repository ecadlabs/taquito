import {
  Estimate,
  feeParamsFromMempoolFilter,
  DEFAULT_FEE_PARAMS,
} from '../../src/estimate/estimate';

describe('Estimate', () => {
  it('Calculate fees in mutez properly for Carthagenet', () => {
    const estimate = new Estimate(27147000, 960, 861, 1000);
    expect(estimate.minimalFeeMutez).toStrictEqual(3676);
    expect(estimate.suggestedFeeMutez).toStrictEqual(3696);
    expect(estimate.totalCost).toStrictEqual(963676);
    expect(estimate.burnFeeMutez).toStrictEqual(960000);
    expect(estimate.consumedMilligas).toStrictEqual(27147000);
  });

  it('Calculate fees in mutez properly with string for Carthagenet', () => {
    const estimate = new Estimate('17311000', '300', '180', '1000', '10000');
    expect(estimate.minimalFeeMutez).toStrictEqual(2012);
    expect(estimate.suggestedFeeMutez).toStrictEqual(2032);
    expect(estimate.usingBaseFeeMutez).toStrictEqual(11912);
    expect(estimate.burnFeeMutez).toStrictEqual(300000);
    expect(estimate.totalCost).toEqual(302012);
    expect(estimate.consumedMilligas).toStrictEqual(17311000);
  });

  it('Calculate fees in mutez properly for Delphinet', () => {
    const estimate = new Estimate(27147000, 960, 861, 250);
    expect(estimate.minimalFeeMutez).toStrictEqual(3676);
    expect(estimate.suggestedFeeMutez).toStrictEqual(3696);
    expect(estimate.totalCost).toStrictEqual(243676);
    expect(estimate.burnFeeMutez).toStrictEqual(240000);
    expect(estimate.consumedMilligas).toStrictEqual(27147000);
  });

  it('Calculate fees in mutez properly with string for Delphinet', () => {
    const estimate = new Estimate('17311000', '300', '180', '250', '10000');
    expect(estimate.minimalFeeMutez).toStrictEqual(2012);
    expect(estimate.suggestedFeeMutez).toStrictEqual(2032);
    expect(estimate.usingBaseFeeMutez).toStrictEqual(11912);
    expect(estimate.burnFeeMutez).toStrictEqual(75000);
    expect(estimate.totalCost).toEqual(77012);
    expect(estimate.consumedMilligas).toStrictEqual(17311000);
  });

  it('Calculate fees in mutez properly with dynamic mempool/filter parameters', () => {
    const estimate = new Estimate(
      2100000,
      0,
      152,
      250,
      undefined,
      feeParamsFromMempoolFilter({
        minimal_fees: '100',
        minimal_nanotez_per_gas_unit: ['4000', '1'],
        minimal_nanotez_per_byte: ['4000', '1'],
      })
    );

    expect(estimate.minimalFeeMutez).toStrictEqual(9108);
    expect(estimate.suggestedFeeMutez).toStrictEqual(9128);
    expect(estimate.totalCost).toStrictEqual(9108);
  });

  it('Falls back to L1 defaults when mempool/filter values are malformed', () => {
    expect(
      feeParamsFromMempoolFilter({
        minimal_fees: 'wat',
        minimal_nanotez_per_gas_unit: ['100', '0'],
        minimal_nanotez_per_byte: ['nan', '1'],
      })
    ).toEqual(DEFAULT_FEE_PARAMS);
  });

  it.each(['', ' ', '+1', '1e3', '1.2', -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])(
    'rejects malformed fee component %j and preserves other fields',
    (value) => {
      expect(
        feeParamsFromMempoolFilter({
          minimal_fees: value,
          minimal_nanotez_per_gas_unit: [value, 1],
          minimal_nanotez_per_byte: [500, '2'],
        })
      ).toEqual({ minimalFeeMutez: 100, feePerGasMutez: 0.1, feePerByteMutez: 0.25 });
    }
  );

  it('rejects two negative components even when the ratio is positive', () => {
    expect(
      feeParamsFromMempoolFilter({
        minimal_nanotez_per_gas_unit: ['-4000', '-1'],
        minimal_nanotez_per_byte: [0, -2],
      })
    ).toEqual(DEFAULT_FEE_PARAMS);
  });

  it('Falls back to L1 defaults for negative mempool/filter values and keeps zero', () => {
    expect(
      feeParamsFromMempoolFilter({
        minimal_fees: '-50',
        minimal_nanotez_per_gas_unit: ['-100', '1'],
        minimal_nanotez_per_byte: ['1000', '-1'],
      })
    ).toEqual(DEFAULT_FEE_PARAMS);
    expect(
      feeParamsFromMempoolFilter({
        minimal_fees: '0',
        minimal_nanotez_per_gas_unit: ['0', '1'],
        minimal_nanotez_per_byte: ['0', '1'],
      })
    ).toEqual({ minimalFeeMutez: 0, feePerGasMutez: 0, feePerByteMutez: 0 });
  });
});

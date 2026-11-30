import { Protocols, protocols } from '../src/constants';

describe('Protocol constants', () => {
  it('registers Ushuaia2 (026) and shifts ProtoALpha to 027', () => {
    expect(Protocols.PtUSHuaiA).toBe('PtUSHuaiA2pg9vB3Lruk6qkuvu55J41qxECxUuNRXj3HDFmykQy');
    expect(protocols['026']).toEqual([Protocols.PtUSHuaiA]);
    expect(protocols['027']).toEqual([Protocols.ProtoALpha]);
  });
});

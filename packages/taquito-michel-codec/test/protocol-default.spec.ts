import { DefaultProtocol, Protocol, ProtoInferiorTo } from '../src/michelson-types';

describe('Protocol defaults', () => {
  it('uses U026 (Ushuaia2) as the default protocol', () => {
    expect(Protocol.PtUSHuaiA).toBe('PtUSHuaiA2pg9vB3Lruk6qkuvu55J41qxECxUuNRXj3HDFmykQy');
    expect(DefaultProtocol).toBe(Protocol.PtUSHuaiA);
  });

  it('orders U026 after Ushuaia (U025) and before ProtoALpha', () => {
    expect(ProtoInferiorTo(Protocol.PtTALLiNt, Protocol.PsUshuai9)).toBe(true);
    expect(ProtoInferiorTo(Protocol.PsUshuai9, Protocol.PtUSHuaiA)).toBe(true);
    expect(ProtoInferiorTo(Protocol.PtUSHuaiA, Protocol.ProtoALpha)).toBe(true);
  });
});

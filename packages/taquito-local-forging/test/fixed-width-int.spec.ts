import { CODEC, getCodec, ProtocolsHash } from '../src/taquito-local-forging';

const protocol = ProtocolsHash.PtUSHuaiA;
const slot = getCodec(CODEC.INT16, protocol);
const period = getCodec(CODEC.INT32, protocol);
const attestation = getCodec(CODEC.OP_ATTESTATION, protocol);
const dal = getCodec(CODEC.SLOT_HEADER, protocol);
const consensus = {
  slot: 65535,
  level: 0,
  round: 2147483647,
  block_payload_hash: 'vh3FEkypvxUYLwjGYd2Sme7aWyfX8npDsqxcL6imVpBWnAZeNn2n',
};
const header = {
  commitment: 'sh1vHbHrPSt7eWqYJmM9EUk5scjbvR5PKBckJxmmDJzYHHBkca8Lz4hxXX6zpW5wbhJhswJd4v',
  commitment_proof: '00'.repeat(96),
};

describe('fixed-width integers', () => {
  it.each([
    [slot, 0, '0000'],
    [slot, 65535, 'ffff'],
    [period, -2147483648, '80000000'],
    [period, 2147483647, '7fffffff'],
  ] as const)('round trips $1 as $2', (codec, value, hex) => {
    expect(codec.encoder(value)).toBe(hex);
    expect(codec.encoder(String(value))).toBe(hex);
    expect(codec.decoder(hex)).toBe(value);
  });

  it.each([1e21, 1e-7, 1.5, NaN, Infinity, '1.5', '123abc', '1e2', ' 1', '+1', '', null, true])(
    'rejects %j without truncation or coercion',
    (value) => {
      expect(() => slot.encoder(value)).toThrow(TypeError);
      expect(() => period.encoder(value)).toThrow(TypeError);
      expect(() => dal.encoder({ ...header, slot_index: value })).toThrow(TypeError);
    }
  );

  it('rejects integers outside each field range', () => {
    for (const value of [-1, '-1', 65536, '65536']) {
      expect(() => slot.encoder(value)).toThrow(TypeError);
    }
    for (const value of [-2147483649, '-2147483649', 2147483648, '4294967295']) {
      expect(() => period.encoder(value)).toThrow(TypeError);
    }
    for (const value of [-1, '-1', 256, '256']) {
      expect(() => dal.encoder({ ...header, slot_index: value })).toThrow(TypeError);
    }
  });

  it('rejects negative levels and rounds in attestation bytes', () => {
    const hex = attestation.encoder(consensus);
    expect(() => attestation.decoder('ffffffffffff' + hex.slice(12))).toThrow(TypeError);
    expect(() => attestation.decoder(hex.slice(0, 12) + 'ffffffff' + hex.slice(20))).toThrow(
      TypeError
    );
  });

  it.each(['level', 'round'] as const)('requires a nonnegative int32 for %s', (field) => {
    for (const value of [-1, '-1', 2147483648, '2147483648']) {
      expect(() => attestation.encoder({ ...consensus, [field]: value })).toThrow(TypeError);
    }
    const hex = attestation.encoder({ ...consensus, [field]: String(consensus[field]) });
    expect(attestation.decoder(hex)).toEqual(consensus);
  });

  it.each([0, 10, 255])('round trips DAL slot index %i as one byte', (slot_index) => {
    const bytes = dal.encoder({ ...header, slot_index });
    expect(dal.encoder({ ...header, slot_index: String(slot_index) })).toBe(bytes);
    expect(dal.decoder(bytes)).toEqual({ ...header, slot_index });
  });
});

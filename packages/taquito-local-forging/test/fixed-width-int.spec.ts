import { int16Encoder, int32Encoder } from '../src/codec';

// `slot` is forged with int16Encoder; `level`, `round` and `period` with int32Encoder.
describe('int16Encoder', () => {
  it('encodes the smallest and largest values that fit in 16 bits', () => {
    expect(int16Encoder(-32768)).toBe('8000');
    expect(int16Encoder(65535)).toBe('ffff');
  });

  it.each([65536, -32769, 'abc', ''])('rejects %j instead of truncating it', (value) => {
    expect(() => int16Encoder(value)).toThrow(TypeError);
  });
});

describe('int32Encoder', () => {
  it('encodes the smallest and largest values that fit in 32 bits', () => {
    expect(int32Encoder(-2147483648)).toBe('80000000');
    expect(int32Encoder(4294967295)).toBe('ffffffff');
  });

  it.each([4294967296, -2147483649, 'abc', ''])('rejects %j instead of truncating it', (value) => {
    expect(() => int32Encoder(value)).toThrow(TypeError);
  });
});

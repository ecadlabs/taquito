import { HexParseError } from '../src/errors';
import { hexBytes, parseHex } from '../src/utils';

// `parseHex` decodes even-length hex digits through a lookup table and sends everything else
// to the older `parseInt` loop. These cases pin the results of both paths.
describe('parseHex', () => {
  it('decodes upper, lower and mixed case hex digits', () => {
    expect(parseHex('DeadBEEF')).toEqual([0xde, 0xad, 0xbe, 0xef]);
    expect(parseHex('00ff7F80')).toEqual([0x00, 0xff, 0x7f, 0x80]);
  });

  it('reads an odd trailing digit as a byte of its own', () => {
    expect(parseHex('abc')).toEqual([0xab, 0x0c]);
  });

  it('keeps the lenient parseInt results for pairs that are not two hex digits', () => {
    expect(parseHex('1g')).toEqual([1]);
    expect(parseHex('ab1g')).toEqual([0xab, 1]);
    expect(parseHex('-f')).toEqual([-15]);
  });

  it('rejects pairs with no leading hex digit, including non-ASCII characters', () => {
    expect(() => parseHex('zz')).toThrow(HexParseError);
    // U+0130 has 0x30 ('0') as its low byte.
    expect(() => parseHex('İ0')).toThrow(HexParseError);
  });
});

describe('hexBytes', () => {
  it('encodes each value as two lowercase hex digits', () => {
    expect(hexBytes([0x00, 0x0f, 0x10, 0xab, 0xff])).toBe('000f10abff');
  });

  it('keeps the low 8 bits of values outside 0 to 255', () => {
    expect(hexBytes([-15, 256, 0x1ab])).toBe('f100ab');
  });
});

import { buf2hex } from '@taquito/utils';

let utf8Encoder: TextEncoder | undefined;
let utf8Decoder: TextDecoder | undefined;

export const concat = (...arr: Uint8Array[]) => {
  return arr.reduce((a: Uint8Array, b: Uint8Array) => {
    const c = new Uint8Array(a.length + b.length);
    c.set(a);
    c.set(b, a.length);
    return c;
  }, new Uint8Array());
};

export const toHexString = (bytes: Uint8Array): string => buf2hex(bytes);

export const encodeUtf8ToHex = (value: string): string => {
  if (typeof value !== 'string') {
    throw new TypeError('The "string" argument must be of type string.');
  }
  utf8Encoder ??= new TextEncoder();
  return toHexString(utf8Encoder.encode(value));
};

export const decodeUtf8 = (bytes: Uint8Array): string => {
  utf8Decoder ??= new TextDecoder('utf-8', { ignoreBOM: true });
  return utf8Decoder.decode(bytes);
};

export const pad = (num: number, paddingLen = 8) => {
  return num.toString(16).padStart(paddingLen, '0');
};

// Spellings of an integer that the BigNumber parser of 25.2.0 encoded as that integer: surrounding
// whitespace, a leading `+`, and a fraction made only of zeros. Fractions with other digits, empty
// strings and other text were encoded as wrong values and stay rejected.
const LEGACY_INTEGER = /^\s*([+-]?)(\d+)(?:\.0*)?\s*$/;

/**
 * Returns the canonical decimal (`-?[0-9]+`, no `-0`) for a string that 25.2.0 encoded as an
 * integer, or `undefined` for any other value.
 */
export const canonicalInteger = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }
  const match = LEGACY_INTEGER.exec(value);
  if (match === null) {
    return undefined;
  }
  const digits = match[2].replace(/^0+(?=\d)/, '');
  return match[1] === '-' && digits !== '0' ? `-${digits}` : digits;
};

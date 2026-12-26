import { describe, expect, it, vi } from 'vitest';
import { assertSignPayloadConsistent } from '@ecadlabs/beacon-utils';
import { packDataBytes } from '@taquito/michel-codec';
import {
  inspectSignPayload,
  inspectSignPayloadByPrefix,
  packMessageText,
  type SignPayloadSigningType,
} from '../src/taquito-wallet-requests';

describe('packMessageText', () => {
  it.each(['', 'hello', 'é', '🌍', 'Tezos Signed Message: example.org 2026-12-03T10:00:00Z'])(
    'packs %j exactly like the Michelson PACK of a string',
    (text) => {
      expect(packMessageText(text)).toBe(packDataBytes({ string: text }).bytes);
    }
  );

  it('frames the UTF-8 byte length, not the UTF-16 length', () => {
    expect(packMessageText('é')).toBe('050100000002c3a9');
  });

  it('keeps a leading byte order mark', () => {
    expect(packMessageText('﻿a')).toBe('050100000004efbbbf61');
  });

  it('rejects text that is not valid Unicode', () => {
    expect(() => packMessageText('\ud800')).toThrow(TypeError);
  });

  it('rejects text whose packed form exceeds 1 MiB', () => {
    expect(packMessageText('a'.repeat(1024 * 1024 - 6))).toHaveLength(2 * 1024 * 1024);
    expect(() => packMessageText('a'.repeat(1024 * 1024 - 5))).toThrow(RangeError);
  });
});

describe('inspectSignPayload', () => {
  it('previews a packed signed message and normalizes the hex', () => {
    const text = 'Tezos Signed Message: example.org 2026-12-03T10:00:00Z Hello 🌍';
    const payload = packMessageText(text);
    expect(inspectSignPayload('0x' + payload.toUpperCase(), 'micheline')).toEqual({
      valid: true,
      normalizedHex: payload,
      kind: 'signed_message_text',
      validation: 'canonical_micheline',
      decodedText: text,
    });
  });

  it('labels other packed text as plain Micheline', () => {
    expect(inspectSignPayload(packMessageText('é'), 'micheline')).toEqual({
      valid: true,
      normalizedHex: '050100000002c3a9',
      kind: 'micheline',
      validation: 'canonical_micheline',
      decodedText: 'é',
    });
  });

  it.each([
    ['a right-to-left override', 'pay ‮0001 ꜩ to Bob‬'],
    ['a directional isolate', 'pay ⁧Bob⁩'],
    ['a right-to-left mark', 'a‏b'],
    ['an Arabic letter mark', 'a؜b'],
    ['NUL', 'a\u0000b'],
    ['a carriage return', 'a\rb'],
    ['an escape', 'a\u001b[2Jb'],
    ['DEL', 'a\u007fb'],
    ['a C1 control', 'a\u0085b'],
  ])('flags decoded text with %s', (_name, text) => {
    const decodedText = 'Tezos Signed Message: ' + text;
    const payload = packMessageText(decodedText);
    expect(inspectSignPayload(payload, 'micheline')).toEqual({
      valid: true,
      normalizedHex: payload,
      kind: 'signed_message_text',
      validation: 'canonical_micheline',
      decodedText,
      hasControlCharacters: true,
    });
    expect(inspectSignPayload(payload, 'raw')).toMatchObject({ hasControlCharacters: true });
  });

  it('does not flag tabs, line feeds or other text', () => {
    for (const text of ['a\tb\nc', 'é 🌍 ꜩ', '﻿a', 'Tezos Signed Message: hi', '']) {
      expect(inspectSignPayload(packMessageText(text), 'micheline')).not.toHaveProperty(
        'hasControlCharacters'
      );
    }
  });
});

const len4 = (bytes: number) => bytes.toString(16).padStart(8, '0');
const sequence = (body: string) => '02' + len4(body.length / 2) + body;
const nestedPair = (depth: number) => {
  let expression = '030b';
  for (let level = 0; level < depth; level++) expression = '0707' + expression + '030b';
  return '05' + expression;
};
const pushNatZero = '0743' + '0362' + '0000';

describe('inspectSignPayload with packed Micheline', () => {
  it.each([
    ['an int', '050007'],
    ['Unit', '05030b'],
    ['a sequence', '05' + sequence('030b')],
    ['code with PUSH', '05' + sequence(pushNatZero)],
    ['Pair nested 64 deep', nestedPair(64)],
    ['top-level bytes', '050a00000003ff00ab'],
  ])('accepts canonical %s', (_name, payload) => {
    expect(inspectSignPayload(payload, 'micheline')).toEqual({
      valid: true,
      normalizedHex: payload,
      kind: 'micheline',
      validation: 'canonical_micheline',
    });
  });

  it.each([
    ['a watermark without a value', '05'],
    ['a string shorter than its length', '05010000000261'],
    ['bytes shorter than their length', '050a00000002ab'],
    ['invalid UTF-8', '050100000001ff'],
    ['an overlong UTF-8 sequence', '050100000002c0af'],
    ['a trailing byte after a string', '0501000000016100'],
    ['a trailing byte after an int', '05000700'],
    ['a noncanonical int', '05008000'],
    ['an unknown tag', '050b'],
    ['a nested string with a byte order mark', '0502000000090100000004efbbbf61'],
  ])('rejects %s', (_name, payload) => {
    expect(inspectSignPayload(payload, 'micheline')).toMatchObject({ valid: false });
  });

  it('accepts a top-level string or bytes value up to 1 MiB', () => {
    const text = 'a'.repeat(1024 * 1024 - 6);
    expect(inspectSignPayload(packMessageText(text), 'micheline')).toMatchObject({
      valid: true,
      decodedText: text,
    });
    const bytes = '050a' + len4(1024 * 1024 - 6) + 'ab'.repeat(1024 * 1024 - 6);
    expect(inspectSignPayload(bytes, 'micheline')).toMatchObject({ valid: true });
    expect(inspectSignPayload(bytes + 'ab', 'micheline')).toEqual({
      valid: false,
      reason: 'Signing payload exceeds 1 MiB',
    });
  });

  it('reports other values over 8 KiB as unsupported, and as raw bytes for a raw request', () => {
    const payload = '05' + sequence('030b'.repeat(4 * 1024));
    expect(inspectSignPayload(payload, 'micheline')).toEqual({
      valid: false,
      reason: 'Packed Micheline over 8 KiB is supported only as a top-level string or bytes value',
    });
    expect(inspectSignPayload(payload, 'raw')).toMatchObject({ valid: true, kind: 'raw_bytes' });
  });
});

describe('inspectSignPayload with raw and operation requests', () => {
  it('describes raw hex as packed Micheline when it is, and as raw bytes otherwise', () => {
    expect(inspectSignPayload(packMessageText('Tezos Signed Message: hi'), 'raw')).toMatchObject({
      valid: true,
      kind: 'signed_message_text',
    });
    expect(inspectSignPayload('0xABCD', 'raw')).toEqual({
      valid: true,
      normalizedHex: 'abcd',
      kind: 'raw_bytes',
      validation: 'hex',
    });
    expect(inspectSignPayload('05ff', 'raw')).toMatchObject({ valid: true, kind: 'raw_bytes' });
  });

  it.each(['01', '02', '11', '12', '13'])(
    'flags raw bytes that start with the consensus watermark %s',
    (watermark) => {
      const payload = watermark + '00'.repeat(40);
      const flagged = {
        valid: true,
        normalizedHex: payload,
        kind: 'raw_bytes',
        validation: 'hex',
        consensusWatermark: true,
      };
      expect(inspectSignPayload(payload, 'raw')).toEqual(flagged);
      expect(inspectSignPayload('0X' + payload, 'raw')).toEqual(flagged);
      expect(inspectSignPayloadByPrefix(payload)).toEqual(flagged);
    }
  );

  it('does not flag other raw bytes, or a watermark byte without a payload', () => {
    // Beacon's check needs one byte after the watermark.
    for (const payload of ['0400', '1400', 'ab01', '11']) {
      expect(inspectSignPayload(payload, 'raw')).not.toHaveProperty('consensusWatermark');
      expect(inspectSignPayloadByPrefix(payload)).not.toHaveProperty('consensusWatermark');
    }
  });

  it('reports the Beacon message before its own size and type checks', () => {
    expect(inspectSignPayload('03ab'.repeat(1024 * 1024), 'raw')).toEqual({
      valid: false,
      reason:
        'Refusing "raw" sign payload starting with Tezos operation watermark "03". Use signing type "operation" instead.',
    });
    expect(inspectSignPayload(7 as unknown as string, 'micheline')).toEqual({
      valid: false,
      reason: 'Sign payload must be a non-empty string.',
    });
  });

  it('does not guess an encoding for raw text', () => {
    expect(inspectSignPayload('Hello Tezos', 'raw')).toEqual({
      valid: false,
      reason: 'Expected nonempty, even-length hex payload',
    });
  });

  it('checks only the watermark of an operation', () => {
    expect(inspectSignPayload('0300', 'operation')).toEqual({
      valid: true,
      normalizedHex: '0300',
      kind: 'operation',
      validation: 'watermark_only',
    });
    expect(inspectSignPayload('03', 'operation')).toMatchObject({ valid: false });
  });

  it('rejects a request that omits the signing type, as Beacon does', () => {
    const request = JSON.parse(
      JSON.stringify({ payload: packMessageText('Tezos Signed Message: hi') })
    ) as { payload: string; signingType: SignPayloadSigningType };
    const rejectedAsBeacon = {
      valid: false,
      reason: 'Unsupported signing type "undefined". Expected "raw", "operation", or "micheline".',
    };
    expect(inspectSignPayload(request.payload, request.signingType)).toEqual(rejectedAsBeacon);
    expect(inspectSignPayload('0300ab', request.signingType)).toEqual(rejectedAsBeacon);
  });
});

describe('inspectSignPayloadByPrefix', () => {
  it('describes bytes by their prefix', () => {
    expect(inspectSignPayloadByPrefix('03ab')).toMatchObject({ valid: true, kind: 'operation' });
    expect(inspectSignPayloadByPrefix('050007')).toMatchObject({ valid: true, kind: 'micheline' });
    expect(inspectSignPayloadByPrefix('05ff')).toMatchObject({ valid: false });
    expect(inspectSignPayloadByPrefix('ab')).toMatchObject({ valid: true, kind: 'raw_bytes' });
  });
});

describe('agreement with Beacon WalletClient', () => {
  // [signing type, payload, Beacon accepts, preview is valid]
  // The preview is stricter where Beacon accepts: it requires hex and decodes 05 payloads.
  const requests: [unknown, string, boolean, boolean][] = [
    ['raw', '0300', false, false],
    ['raw', '0x03abcd', false, false],
    ['raw', '0X03AB', false, false],
    ['raw', '', false, false],
    ['raw', '03', true, true],
    ['raw', '03zz', true, false],
    ['raw', 'Hello Tezos', true, false],
    ['raw', '050007', true, true],
    ['raw', '0x1100', true, true],
    ['raw', '0X02AB', true, true],
    ['raw', '11', true, true],
    ['operation', '0300', true, true],
    ['operation', '0x03ab', true, true],
    ['operation', '03', true, false],
    ['operation', '05abcd', false, false],
    ['operation', '03abc', false, false],
    ['operation', '0x03zz', false, false],
    ['micheline', '0x050007', true, true],
    ['micheline', '05ff', true, false],
    ['micheline', '0300', false, false],
    ['micheline', '050', false, false],
    ['micheline', '', false, false],
    ['unknown', '050007', false, false],
    [undefined, '050007', false, false],
    [undefined, '0300ab', false, false],
    [null, '050007', false, false],
  ];

  it.each(requests)(
    'treats a %s request for %j as Beacon does',
    (signingType, payload, beaconAccepts, previewValid) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      warn.mockClear();
      let beaconError: Error | undefined;
      try {
        assertSignPayloadConsistent(signingType, payload);
      } catch (error) {
        beaconError = error as Error;
      }
      expect(beaconError === undefined).toBe(beaconAccepts);

      const preview = inspectSignPayload(payload, signingType as SignPayloadSigningType);
      expect(preview.valid).toBe(previewValid);
      if (beaconError) {
        expect(preview).toEqual({ valid: false, reason: beaconError.message });
      } else if (preview.valid) {
        // Beacon warns about a consensus watermark; the preview flags it.
        expect('consensusWatermark' in preview).toBe(warn.mock.calls.length > 0);
      }
    }
  );
});

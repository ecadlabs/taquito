import { packDataBytes, unpackDataBytes } from '@taquito/michel-codec';

const MAX_PAYLOAD_BYTES = 1024 * 1024;
const TOO_LARGE = 'Signing payload exceeds 1 MiB';
// 0x05 watermark, one tag byte and a four-byte length
const SCALAR_HEADER_BYTES = 6;
const HEX_DIGITS = Array.from('0123456789abcdef', (digit) => digit.charCodeAt(0));

// Writes the digits into one buffer; concatenating a million short strings is slower and
// allocates more.
const bytesToHex = (bytes: Uint8Array): string => {
  const hex = new Uint8Array(bytes.length * 2);
  for (let index = 0, offset = 0; index < bytes.length; index++, offset += 2) {
    hex[offset] = HEX_DIGITS[bytes[index] >> 4];
    hex[offset + 1] = HEX_DIGITS[bytes[index] & 15];
  }
  return new TextDecoder().decode(hex);
};

/**
 * Packs text as a Michelson string, the bytes a wallet signs for a `micheline` sign request:
 * `05`, `01`, the four-byte UTF-8 length, then the UTF-8 bytes. The result is identical to
 * `packDataBytes({ string: text }).bytes` from `@taquito/michel-codec`, and it keeps a leading
 * byte order mark.
 *
 * The text is packed as given. Add any prefix, such as `Tezos Signed Message: `, a domain, a
 * nonce or a timestamp yourself.
 *
 * @param text the exact message text
 * @returns lowercase hex without a `0x` prefix
 * @throws {@link TypeError} if `text` is not a string or contains a lone surrogate
 * @throws {@link RangeError} if the packed bytes exceed 1 MiB
 *
 * @example
 * ```typescript
 * import { packMessageText } from '@taquito/wallet-requests';
 *
 * const payload = packMessageText('Tezos Signed Message: example.org 2026-12-03T10:00:00Z Hello');
 * // '0501000000...'
 * ```
 */
export const packMessageText = (text: string): string => {
  if (typeof text !== 'string') {
    throw new TypeError('Expected message text');
  }
  if (/\p{Cs}/u.test(text)) {
    throw new TypeError('Message text contains a lone surrogate');
  }
  // A UTF-16 code unit never encodes to fewer UTF-8 bytes, so this rejects early without encoding.
  if (text.length + SCALAR_HEADER_BYTES > MAX_PAYLOAD_BYTES) {
    throw new RangeError(TOO_LARGE);
  }
  const bytes = new TextEncoder().encode(text);
  if (bytes.length + SCALAR_HEADER_BYTES > MAX_PAYLOAD_BYTES) {
    throw new RangeError(TOO_LARGE);
  }
  return `0501${bytes.length.toString(16).padStart(8, '0')}${bytesToHex(bytes)}`;
};

/**
 * Signing types of a TZIP-10 `sign_payload_request`, spelled as in Beacon's `SigningType`.
 * Beacon's enum values can be passed where this type is expected.
 *
 * @example
 * ```typescript
 * import { SigningType } from '@taquito/beacon-wallet/types';
 * import type { SignPayloadSigningType } from '@taquito/wallet-requests';
 *
 * const signingType: SignPayloadSigningType = SigningType.MICHELINE;
 * ```
 */
export type SignPayloadSigningType = 'raw' | 'operation' | 'micheline';

/**
 * Result of {@link inspectSignPayload} and {@link inspectSignPayloadByPrefix}.
 *
 * `kind` describes the bytes, not the signing type the dApp asked for. `validation` says how far
 * the bytes were checked. `valid: false` means the payload is invalid or not supported by the
 * preview; it does not prove that the bytes are malformed.
 *
 * `consensusWatermark: true` marks `raw_bytes` that start with a consensus watermark: `01`
 * (legacy block), `02` (legacy endorsement), `11` (block), `12` (preattestation) or `13`
 * (attestation), followed by at least one byte. A baker or consensus key that signs such bytes
 * can be slashed for double signing. Beacon's `WalletClient` only logs a warning for these
 * payloads, so the preview stays valid. A wallet should refuse to sign them with a baker or
 * consensus key, or at least warn the user prominently.
 *
 * `hasControlCharacters: true` marks a `decodedText` that contains a control character other than
 * tab and line feed (U+0000 to U+001F, U+007F to U+009F) or a bidirectional control character
 * such as U+202E RIGHT-TO-LEFT OVERRIDE. Rendered as is, such text can display in a different order
 * than it is stored, or hide parts of it. Show these characters escaped, or warn the user. The
 * flag concerns display only: `decodedText` and `normalizedHex` still hold exactly the signed bytes.
 *
 * @example
 * ```typescript
 * import { inspectSignPayload, type SignPayloadInspection } from '@taquito/wallet-requests';
 *
 * const preview: SignPayloadInspection = inspectSignPayload('050007', 'micheline');
 * // { valid: true, normalizedHex: '050007', kind: 'micheline', validation: 'canonical_micheline' }
 * ```
 */
export type SignPayloadInspection =
  | { valid: false; reason: string }
  | {
      valid: true;
      normalizedHex: string;
      kind: 'signed_message_text' | 'micheline';
      validation: 'canonical_micheline';
      decodedText?: string;
      hasControlCharacters?: true;
    }
  | { valid: true; normalizedHex: string; kind: 'operation'; validation: 'watermark_only' }
  | {
      valid: true;
      normalizedHex: string;
      kind: 'raw_bytes';
      validation: 'hex';
      consensusWatermark?: true;
    };

// Values other than a top-level string or bytes go through the michel-codec decoder and encoder.
// Their cost grows faster than their size (long integers are quadratic, deep nesting exhausts the
// stack), so the preview declines them above this size instead of blocking the wallet.
const MAX_DECODED_BYTES = 8 * 1024;
const SIGNED_MESSAGE_PREFIX = 'Tezos Signed Message: ';
const RAW_OPERATION_WATERMARK = /^(?:0x)?03[0-9a-f]{2}/i;
// RAW_CONSENSUS_WATERMARK_RE in `@ecadlabs/beacon-utils` 4.9.0-ecad
const RAW_CONSENSUS_WATERMARK = /^(?:0x)?(?:01|02|11|12|13)[0-9a-fA-F]{2}/i;
const HEX = /^[0-9a-f]+$/i;
// C0 and C1 controls other than tab and line feed, and the Unicode Bidi_Control characters
// (U+061C, U+200E, U+200F, U+202A to U+202E, U+2066 to U+2069).
const CONTROL_CHARACTER = /(?![\t\n])[\p{Cc}\p{Bidi_Control}]/u;

const rejected = (reason: string): SignPayloadInspection => ({ valid: false, reason });

const stripHexPrefix = (value: string): string =>
  value.startsWith('0x') || value.startsWith('0X') ? value.slice(2) : value;

/**
 * The rules of `assertSignPayloadConsistent` in `@ecadlabs/beacon-utils` 4.9.0-ecad, which
 * Beacon's `WalletClient` applies to every incoming sign request. The test suite compares both.
 */
const signPayloadInconsistency = (signingType: unknown, payload: unknown): string | undefined => {
  if (signingType !== 'raw' && signingType !== 'operation' && signingType !== 'micheline') {
    return `Unsupported signing type "${String(signingType)}". Expected "raw", "operation", or "micheline".`;
  }
  if (typeof payload !== 'string' || payload.length === 0) {
    return 'Sign payload must be a non-empty string.';
  }
  if (signingType === 'raw') {
    return RAW_OPERATION_WATERMARK.test(payload)
      ? 'Refusing "raw" sign payload starting with Tezos operation watermark "03". Use signing type "operation" instead.'
      : undefined;
  }
  const prefix = signingType === 'operation' ? '03' : '05';
  const bare = stripHexPrefix(payload);
  if (bare.length < 2 || bare.length % 2 !== 0 || !HEX.test(bare)) {
    return `When using signing type "${signingType}", the payload must be even-length hexadecimal.`;
  }
  if (!bare.startsWith(prefix)) {
    return `When using signing type "${signingType}", the payload must start with prefix "${prefix}".`;
  }
  return undefined;
};

// Expects lowercase hex digits, which the caller has already checked.
const nibble = (code: number): number => (code <= 57 ? code - 48 : code - 87);

const hexToBytes = (hex: string, start: number): Uint8Array => {
  const bytes = new Uint8Array((hex.length - start) / 2);
  for (let index = 0, offset = start; index < bytes.length; index++, offset += 2) {
    bytes[index] = nibble(hex.charCodeAt(offset)) * 16 + nibble(hex.charCodeAt(offset + 1));
  }
  return bytes;
};

const michelineResult = (normalizedHex: string, decodedText?: string): SignPayloadInspection => ({
  valid: true,
  normalizedHex,
  kind: decodedText?.startsWith(SIGNED_MESSAGE_PREFIX) ? 'signed_message_text' : 'micheline',
  validation: 'canonical_micheline',
  ...(decodedText !== undefined ? { decodedText } : {}),
  ...(decodedText !== undefined && CONTROL_CHARACTER.test(decodedText)
    ? { hasControlCharacters: true }
    : {}),
});

const inspectScalar = (normalizedHex: string): SignPayloadInspection => {
  const headerLength = SCALAR_HEADER_BYTES * 2;
  if (
    normalizedHex.length < headerLength ||
    parseInt(normalizedHex.slice(4, headerLength), 16) * 2 !== normalizedHex.length - headerLength
  ) {
    return rejected('Invalid packed Micheline length');
  }
  if (normalizedHex.startsWith('050a')) {
    return michelineResult(normalizedHex);
  }
  try {
    // The codec's decoder drops a leading byte order mark and replaces invalid UTF-8.
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      hexToBytes(normalizedHex, headerLength)
    );
    return michelineResult(normalizedHex, text);
  } catch {
    return rejected('Invalid UTF-8 in packed Micheline string');
  }
};

const inspectMicheline = (normalizedHex: string): SignPayloadInspection => {
  if (normalizedHex.startsWith('0501') || normalizedHex.startsWith('050a')) {
    return inspectScalar(normalizedHex);
  }
  if (normalizedHex.length / 2 > MAX_DECODED_BYTES) {
    return rejected(
      'Packed Micheline over 8 KiB is supported only as a top-level string or bytes value'
    );
  }
  try {
    const decoded = unpackDataBytes({ bytes: normalizedHex });
    return packDataBytes(decoded).bytes === normalizedHex
      ? michelineResult(normalizedHex)
      : rejected('Unsupported or noncanonical packed Micheline encoding');
  } catch {
    return rejected('Invalid or unsupported packed Micheline data');
  }
};

// The checks after Beacon's rules. `signingType` is undefined only for inspectSignPayloadByPrefix.
const inspectBytes = (
  payload: string,
  signingType: SignPayloadSigningType | undefined
): SignPayloadInspection => {
  if (typeof payload !== 'string') {
    return rejected('Expected hex payload');
  }
  if (payload.length > MAX_PAYLOAD_BYTES * 2 + 2) {
    return rejected(TOO_LARGE);
  }
  const normalizedHex = stripHexPrefix(payload).toLowerCase();
  if (normalizedHex.length === 0 || normalizedHex.length % 2 !== 0 || !HEX.test(normalizedHex)) {
    return rejected('Expected nonempty, even-length hex payload');
  }
  if (normalizedHex.length / 2 > MAX_PAYLOAD_BYTES) {
    return rejected(TOO_LARGE);
  }
  if (signingType === 'micheline') {
    return inspectMicheline(normalizedHex);
  }
  // A raw request with a 03 watermark was rejected by Beacon's rules, so here 03 only marks an
  // operation for an operation request or a payload inspected by its prefix.
  if (signingType === 'operation' || (normalizedHex.startsWith('03') && normalizedHex.length > 2)) {
    return normalizedHex.length > 2
      ? { valid: true, normalizedHex, kind: 'operation', validation: 'watermark_only' }
      : rejected('Operation payload requires 03 watermark and payload bytes');
  }
  if (normalizedHex.startsWith('05')) {
    const inspected = inspectMicheline(normalizedHex);
    if (inspected.valid || signingType !== 'raw') {
      return inspected;
    }
  }
  return {
    valid: true,
    normalizedHex,
    kind: 'raw_bytes',
    validation: 'hex',
    ...(RAW_CONSENSUS_WATERMARK.test(normalizedHex) ? { consensusWatermark: true } : {}),
  };
};

/**
 * Describes the bytes of a TZIP-10 sign request so a wallet can show the user what they sign.
 * It does not change the request.
 *
 * The payload must first pass the rules of `assertSignPayloadConsistent` from
 * `@ecadlabs/beacon-utils`, which Beacon's `WalletClient` applies to every incoming sign request.
 * A request that check rejects is never reported as valid here, and `reason` is Beacon's message.
 * Examples are a `raw` payload that starts with the `03` operation watermark, and a request
 * without a signing type: `undefined`, `null` or any other value than `raw`, `operation` or
 * `micheline` is rejected as Beacon rejects it. For a payload that comes without a signing type
 * by design, use {@link inspectSignPayloadByPrefix}.
 *
 * On top of that check, the payload must be nonempty, even-length hex with an optional `0x`
 * prefix, and at most 1 MiB. `raw` text is not guessed into bytes.
 *
 * - `05` payloads are decoded. A top-level string or bytes value is read directly, so it can use
 *   the full 1 MiB. Other values are decoded with `@taquito/michel-codec` up to 8 KiB and must
 *   re-encode to the same bytes. The codec drops a leading byte order mark from a nested string,
 *   so such a value fails that comparison. A string gets `decodedText`, and the kind
 *   `signed_message_text` when it starts with `Tezos Signed Message: `. That label is a display
 *   convention, not proof of a domain or freshness.
 * - `03` payloads get `validation: 'watermark_only'`. The preview does not decode the operation.
 * - Other `raw` payloads are `raw_bytes`. A `raw` payload that is not valid packed Micheline also
 *   falls back to `raw_bytes`; a `micheline` request does not. `raw_bytes` that start with a
 *   consensus watermark get `consensusWatermark: true` (see {@link SignPayloadInspection}). Refuse
 *   to sign those with a baker or consensus key, or warn the user prominently.
 *
 * @param payload the request payload
 * @param signingType the request's signing type, passed as received
 * @returns a description of the bytes, or `valid: false` with a reason
 *
 * @example
 * ```typescript
 * import { inspectSignPayload } from '@taquito/wallet-requests';
 *
 * const preview = inspectSignPayload(request.payload, request.signingType);
 * if (!preview.valid) {
 *   // Reject the request, or warn the user: preview.reason
 * } else if (preview.kind === 'signed_message_text') {
 *   // Show preview.decodedText
 * }
 * ```
 */
export const inspectSignPayload = (
  payload: string,
  signingType: SignPayloadSigningType
): SignPayloadInspection => {
  // Beacon's rules come first, so a request that WalletClient rejects gets the same message.
  const reason = signPayloadInconsistency(signingType, payload);
  return reason === undefined ? inspectBytes(payload, signingType) : rejected(reason);
};

/**
 * Describes sign-request bytes by their prefix, for a request that has no signing type by design,
 * such as a WalletConnect `tezos_sign` request. Do not use it for a Beacon request whose
 * `signingType` is missing; {@link inspectSignPayload} rejects that request as Beacon does.
 *
 * The payload must be nonempty, even-length hex with an optional `0x` prefix, at most 1 MiB. `03`
 * followed by at least one byte is an `operation`. A `05` payload must be canonical packed
 * Micheline, as for a `micheline` request. Anything else is `raw_bytes`, with
 * `consensusWatermark: true` as for {@link inspectSignPayload}.
 *
 * @param payload the request payload
 * @returns a description of the bytes, or `valid: false` with a reason
 *
 * @example
 * ```typescript
 * import { inspectSignPayloadByPrefix } from '@taquito/wallet-requests';
 *
 * const preview = inspectSignPayloadByPrefix(params.payload);
 * ```
 */
export const inspectSignPayloadByPrefix = (payload: string): SignPayloadInspection =>
  inspectBytes(payload, undefined);

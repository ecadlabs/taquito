import { describe, expect, it } from 'vitest';
import { Parser } from '@taquito/michel-codec';
import {
  isPartialTezosOperation,
  sanitizePartialTezosOperations,
} from '../src/taquito-wallet-requests';
import { cement, dissection, managerOperations } from './data/manager-operations';

const transaction = managerOperations[0];
const withValue = (value: unknown) => ({ kind: 'register_global_constant', value });

describe('isPartialTezosOperation and sanitizePartialTezosOperations', () => {
  it.each(managerOperations)('keep every supported field of $kind', (operation) => {
    expect(isPartialTezosOperation(operation)).toBe(true);
    expect(sanitizePartialTezosOperations([operation])).toEqual([operation]);
  });

  it('rejects a commitment on cement and removes it when sanitizing', () => {
    const operation = { ...cement, commitment: 'src1commitment' };
    expect(isPartialTezosOperation(operation)).toBe(false);
    expect(sanitizePartialTezosOperations([operation])).toEqual([cement]);
  });

  it.each([0, '01', '-1', '1.5'])('rejects the dissection tick %j', (tick) => {
    const operation = {
      ...dissection,
      refutation: { ...dissection.refutation, step: [{ tick }] },
    };
    expect(isPartialTezosOperation(operation)).toBe(false);
    expect(() => sanitizePartialTezosOperations([operation])).toThrow(TypeError);
  });

  it('strip wallet-owned, unknown and malformed optional fields without touching the input', () => {
    const input = {
      ...transaction,
      source: 'tz1spoof',
      fee: '1',
      counter: '2',
      injected: true,
      gas_limit: '100',
      storage_limit: '2.5',
      parameters: { entrypoint: 'default', value: { int: '7', source: 'spoof' }, extra: true },
    };
    const before = JSON.stringify(input);
    const [sanitized] = sanitizePartialTezosOperations([input]);
    expect(sanitized).toEqual({ ...transaction, gas_limit: '100' });
    expect(JSON.stringify(input)).toBe(before);
    expect(sanitized.kind === 'transaction' && sanitized.parameters).not.toBe(input.parameters);
    expect(isPartialTezosOperation(input)).toBe(false);
  });

  it.each([
    ['a dApp-supplied fee', { ...transaction, fee: '1' }],
    ['a consensus operation', { kind: 'attestation', slot: 0 }],
    ['a numeric amount', { ...transaction, amount: 1 }],
    ['a negative amount', { ...transaction, amount: '-1' }],
    ['an origination without script', { kind: 'origination', balance: '0' }],
    ['an unknown primitive', withValue({ prim: 'NOT_A_PRIMITIVE' })],
    ['an Object.prototype name as primitive', withValue({ prim: 'constructor' })],
    ['a node with two Micheline tags', withValue({ int: '1', string: '1' })],
    ['a present undefined optional field', { kind: 'delegation', delegate: undefined }],
    ['a sparse sequence', withValue(new Array(1))],
    [
      'an array with an extra property',
      { kind: 'smart_rollup_add_messages', message: Object.assign(['00'], { extra: 1 }) },
    ],
    ['a class instance', Object.assign(new (class Operation {})(), transaction)],
  ])('reject %s', (_name, operation) => {
    expect(isPartialTezosOperation(operation)).toBe(false);
  });

  it.each([
    ['null', null],
    ['an array', []],
    ['an unsupported kind', { kind: 'attestation', slot: 0 }],
    ['a missing required field', { kind: 'transaction', amount: '1' }],
    ['an unknown primitive', withValue({ prim: 'NOT_A_PRIMITIVE' })],
  ])('refuse to sanitize a batch with %s and name its index', (_name, operation) => {
    expect(() => sanitizePartialTezosOperations([transaction, operation])).toThrow(
      'Invalid wallet operation at index 1'
    );
  });

  const holeWithExtraProperty = () => {
    const message: unknown[] = ['00', '01', '02'];
    delete message[1];
    return Object.assign(message, { extra: 1 });
  };
  it.each([
    ['a non-enumerable element', Object.defineProperty(['00', '01'], 1, { enumerable: false })],
    [
      'an accessor element',
      Object.defineProperty(['00'], 0, { enumerable: true, get: () => '00' }),
    ],
    ['a symbol key', Object.assign(['00'], { [Symbol('extra')]: 1 })],
    ['a hole and an extra property', holeWithExtraProperty()],
  ])('reject a message array with %s', (_name, message) => {
    expect(isPartialTezosOperation({ kind: 'smart_rollup_add_messages', message })).toBe(false);
  });

  it('reject a non-enumerable Micheline argument and sanitize it into a plain array', () => {
    const args = Object.defineProperty([{ int: '1' }, { int: '2' }], 1, { enumerable: false });
    const operation = withValue({ prim: 'Pair', args });
    expect(isPartialTezosOperation(operation)).toBe(false);
    const [sanitized] = sanitizePartialTezosOperations([operation]);
    expect(sanitized).toEqual(withValue({ prim: 'Pair', args: [{ int: '1' }, { int: '2' }] }));
    expect(isPartialTezosOperation(sanitized)).toBe(true);
  });

  it('read data properties only, without invoking accessors', () => {
    let reads = 0;
    const operation = Object.defineProperty({ kind: 'delegation' }, 'delegate', {
      enumerable: true,
      get() {
        reads++;
        return 'tz1VSUr8wwNhLAzempoch5d6hLRiTh8Cjcjb';
      },
    });
    expect(isPartialTezosOperation(operation)).toBe(false);
    expect(() => sanitizePartialTezosOperations([operation])).toThrow(/index 0/);
    expect(reads).toBe(0);
  });

  it.each([
    'PUSH',
    'UNPAIR',
    'Lambda_rec',
    'TICKET',
    'Ticket',
    'EMIT',
    'VIEW',
    'IS_IMPLICIT_ACCOUNT',
  ])('accept the primitive %s known to the codec', (prim) => {
    expect(isPartialTezosOperation(withValue({ prim }))).toBe(true);
  });

  it('accept deep Micheline and reject cyclic Micheline', () => {
    let deep: unknown = { prim: 'Unit' };
    for (let level = 0; level < 200; level++) deep = { prim: 'Pair', args: [deep, { int: '1' }] };
    expect(isPartialTezosOperation(withValue(deep))).toBe(true);

    const cyclic: { prim: string; args?: unknown[] } = { prim: 'Pair' };
    cyclic.args = [cyclic, { int: '1' }];
    expect(isPartialTezosOperation(withValue(cyclic))).toBe(false);
    expect(() => sanitizePartialTezosOperations([withValue(cyclic)])).toThrow(/index 0/);
  });

  it('accept Micheline from the michel-codec Parser only after sanitizing', () => {
    const value = new Parser().parseMichelineExpression('Pair 1 "hello"');
    expect(isPartialTezosOperation(withValue(value))).toBe(false);
    const [sanitized] = sanitizePartialTezosOperations([withValue(value)]);
    expect(sanitized).toEqual(
      withValue({ prim: 'Pair', args: [{ int: '1' }, { string: 'hello' }] })
    );
    expect(isPartialTezosOperation(sanitized)).toBe(true);
  });
});

import { intEncoder, intDecoder } from '../../src/michelson/codec';

import { Uint8ArrayConsumer } from '../../src/uint8array-consumer';
import { UnexpectedMichelsonValueError } from '../../src/errors';

import { fromHexString } from '../utils';

describe('Int', () => {
  test('Encode/Decode negative int', () => {
    const encoded = intEncoder({ int: '-123654' });
    const val = new Uint8ArrayConsumer(fromHexString(encoded));
    val.consume(1);
    const { int } = intDecoder(val);

    expect(int).toEqual('-123654');
  });

  test('Encode/Decode large negative int', () => {
    const encoded = intEncoder({ int: (-(10n ** 100n)).toString() });
    const val = new Uint8ArrayConsumer(fromHexString(encoded));
    val.consume(1);
    const { int } = intDecoder(val);

    expect(int).toEqual((-(10n ** 100n)).toString());
  });

  test('Encode/Decode large positive int', () => {
    const encoded = intEncoder({ int: (10n ** 100n).toString() });
    const val = new Uint8ArrayConsumer(fromHexString(encoded));
    val.consume(1);
    const { int } = intDecoder(val);

    expect(int).toEqual((10n ** 100n).toString());
  });

  test('Encode/Decode positive int', () => {
    const encoded = intEncoder({ int: '123456' });
    const val = new Uint8ArrayConsumer(fromHexString(encoded));
    val.consume(1);
    const { int } = intDecoder(val);

    expect(int).toEqual('123456');
  });

  test('Encode/Decode int zero', () => {
    const encoded = intEncoder({ int: '0' });
    const val = new Uint8ArrayConsumer(fromHexString(encoded));
    val.consume(1);
    const { int } = intDecoder(val);

    expect(int).toEqual('0');
  });

  test('Encode/Decode int 10', () => {
    const encoded = intEncoder({ int: '10' });
    const val = new Uint8ArrayConsumer(fromHexString(encoded));
    val.consume(1);
    const { int } = intDecoder(val);

    expect(int).toEqual('10');
  });

  test('Reject int literals that are not decimal integers', () => {
    for (const int of ['', ' 1', '+5', '1.0', '0x10']) {
      expect(() => intEncoder({ int })).toThrow(UnexpectedMichelsonValueError);
    }
  });
});

import fs from 'fs';
import path from 'path';

import { MichelsonData, MichelsonType, ProtocolID } from '../src/michelson-types';
import { packData, unpackData } from '../src/binary';
import { MichelsonTypeError, parseHex } from '../src/utils';
import { Expr } from '../src/micheline';
import { MichelineParseError } from '../src/micheline-parser';

interface TypedTestData {
  type?: MichelsonType;
  data: MichelsonData;
  expect?: MichelsonData;
  packed: string;
  proto?: ProtocolID;
}

describe('Binary', () => {
  // Address regression vectors were checked with Octez's `hash data ... of type ...`.
  const files = [
    'binary-data1.json',
    'binary-data2.json',
    'binary-data3.json',
    'binary-address-regressions.json',
  ];
  const paths = files.map((f) => path.resolve(__dirname, f));
  const src: TypedTestData[] = [].concat(
    ...paths.map((p) => JSON.parse(fs.readFileSync(p).toString()))
  );

  describe('pack', () => {
    it.each(['toString', 'constructor', '__proto__', 'valueOf', 'notAPrimitive'])(
      'rejects an unregistered primitive %s',
      (prim) => {
        expect(() => packData({ prim } as unknown as MichelsonData)).toThrow(TypeError);
      }
    );

    it('continues to encode the registered primitive with opcode zero', () => {
      expect(packData({ prim: 'parameter' } as unknown as MichelsonData)).toEqual([5, 3, 0]);
    });

    for (const s of src) {
      it(JSON.stringify(s.data), () => {
        const p = packData(s.data, s.type);
        expect(p).toEqual(parseHex(s.packed));
      });
    }
  });
  describe('unpack', () => {
    for (const s of src) {
      it(JSON.stringify(s.data), () => {
        const ex = unpackData(parseHex(s.packed), s.type);
        expect(ex).toEqual(s.expect || s.data);
      });
    }
  });

  describe('constructor arity', () => {
    // Exercise invalid JavaScript inputs without claiming they satisfy MichelsonData.
    const packInvalidJavaScriptData = (data: unknown, type: MichelsonType) =>
      Reflect.apply(packData, undefined, [data, type]);

    const optionType: MichelsonType = { prim: 'option', args: [{ prim: 'nat' }] };
    const orType: MichelsonType = {
      prim: 'or',
      args: [{ prim: 'nat' }, { prim: 'nat' }],
    };

    it.each([
      { name: 'Some with string args', data: { prim: 'Some', args: '1' }, type: optionType },
      { name: 'None with null args', data: { prim: 'None', args: null }, type: optionType },
      { name: 'None with string args', data: { prim: 'None', args: '' }, type: optionType },
      {
        name: 'None with array-like args',
        data: { prim: 'None', args: { length: 0 } },
        type: optionType,
      },
      {
        name: 'Left with array-like args',
        data: { prim: 'Left', args: { length: 1 } },
        type: orType,
      },
      { name: 'Right with string args', data: { prim: 'Right', args: '1' }, type: orType },
    ] satisfies { name: string; data: unknown; type: MichelsonType }[])(
      'rejects $name as an argument container',
      ({ data, type }) => {
        expect(() => packInvalidJavaScriptData(data, type)).toThrow(MichelsonTypeError);
      }
    );

    it.each([
      { name: 'Some without an argument', data: { prim: 'Some' }, packed: '050309' },
      {
        name: 'Some with two arguments',
        data: { prim: 'Some', args: [{ int: '1' }, { int: '2' }] },
        packed: '05070900010002',
      },
      {
        name: 'None with an argument',
        data: { prim: 'None', args: [{ int: '1' }] },
        packed: '0505060001',
      },
    ] satisfies { name: string; data: Expr; packed: string }[])(
      'rejects $name when packing and unpacking',
      ({ data, packed }) => {
        expect(() => packInvalidJavaScriptData(data, optionType)).toThrow(MichelsonTypeError);
        expect(() => unpackData(parseHex(packed), optionType)).toThrow(MichelsonTypeError);
      }
    );

    it.each([
      { name: 'Left without an argument', data: { prim: 'Left' }, packed: '050305' },
      {
        name: 'Left with two arguments',
        data: { prim: 'Left', args: [{ int: '1' }, { int: '2' }] },
        packed: '05070500010002',
      },
      { name: 'Right without an argument', data: { prim: 'Right' }, packed: '050308' },
      {
        name: 'Right with two arguments',
        data: { prim: 'Right', args: [{ int: '1' }, { int: '2' }] },
        packed: '05070800010002',
      },
    ] satisfies { name: string; data: Expr; packed: string }[])(
      'rejects $name when packing and unpacking',
      ({ data, packed }) => {
        expect(() => packInvalidJavaScriptData(data, orType)).toThrow(MichelsonTypeError);
        expect(() => unpackData(parseHex(packed), orType)).toThrow(MichelsonTypeError);
      }
    );
  });

  describe('nested option', () => {
    const chainId = 'NetXynUjJNZm7wi';
    const nested: MichelsonType = {
      prim: 'option',
      args: [{ prim: 'option', args: [{ prim: 'chain_id' }] }],
    };

    it('round-trips Some of Some chain id', () => {
      const data: MichelsonData = {
        prim: 'Some',
        args: [{ prim: 'Some', args: [{ string: chainId }] }],
      };
      const packed = '05050905090a00000004f3d48554';
      expect(packData(data, nested)).toEqual(parseHex(packed));
      expect(unpackData(parseHex(packed), nested)).toEqual(data);
    });

    it('round-trips Some of None', () => {
      const data: MichelsonData = { prim: 'Some', args: [{ prim: 'None' }] };
      const packed = '0505090306';
      expect(packData(data, nested)).toEqual(parseHex(packed));
      expect(unpackData(parseHex(packed), nested)).toEqual(data);
    });

    it('rejects a value that is not Some or None', () => {
      const type: MichelsonType = { prim: 'option', args: [{ prim: 'nat' }] };
      const data: MichelsonData = { prim: 'Unit' };
      expect(() => packData(data, type)).toThrow(MichelsonTypeError);
      expect(() => unpackData(parseHex('05030b'), type)).toThrow(MichelsonTypeError);
    });
  });

  describe('unpack of deeply nested values', () => {
    const depth = 40;
    const address = 'tz1KqTpEZ7Yob7QbPE4Hy4Wo8fHG8LhKxZSx';

    it('reads untyped nested sequences and prims once', () => {
      let data: MichelsonData = { int: '0' };
      for (let i = 0; i < depth; i++) {
        data = [{ prim: 'Pair', args: [{ int: String(i) }, data] }];
      }
      expect(unpackData(packData(data))).toEqual(data);
    });

    it('applies type conversions at every level of a nested type', () => {
      let type: MichelsonType = { prim: 'address' };
      let data: MichelsonData = { string: address };
      for (let i = 0; i < depth; i++) {
        type = { prim: 'option', args: [{ prim: 'pair', args: [{ prim: 'address' }, type] }] };
        data = { prim: 'Some', args: [{ prim: 'Pair', args: [{ string: address }, data] }] };
      }
      expect(unpackData(packData(data, type), type)).toEqual(data);
    });

    it('converts a PUSH inline type inside nested lambdas', () => {
      let data: MichelsonData = [
        { prim: 'PUSH', args: [{ prim: 'address' }, { string: address }] },
      ];
      for (let i = 0; i < depth; i++) {
        data = [{ prim: 'LAMBDA', args: [{ prim: 'unit' }, { prim: 'unit' }, data] }];
      }
      expect(unpackData(packData(data))).toEqual(data);
    });
  });

  describe('unpack nesting limit', () => {
    // A pair comb of 1001 fields is the largest that fits the Octez type size limit of 2001.
    // Packed data writes it as 1000 nested binary Pairs.
    it('unpacks a pair comb of 1001 fields', () => {
      let type: MichelsonType = { prim: 'nat' };
      let data: MichelsonData = { int: '1000' };
      for (let i = 999; i >= 0; i--) {
        type = { prim: 'pair', args: [{ prim: 'nat' }, type] };
        data = { prim: 'Pair', args: [{ int: String(i) }, data] };
      }
      const packed = packData(data, type);
      expect(unpackData(packed, type)).toEqual(data);
      expect(unpackData(packed)).toEqual(data);
    });

    // `depth` times Some (05 09) around int 1 (00 01), after the 05 prefix
    const nestedSome = (depth: number) => [
      0x05,
      ...new Array(depth).fill([0x05, 0x09]).flat(),
      0x00,
      0x01,
    ];

    it.each([1001, 100_000])('rejects a value nested %i levels deep', (depth) => {
      expect(() => unpackData(nestedSome(depth))).toThrow(MichelineParseError);
    });
  });

  describe('large and nested values', () => {
    it('packs a bytes literal longer than the engine argument limit', () => {
      // 200,000 arguments to Array.prototype.push threw RangeError in the old writer.
      const length = 200_000;
      const packed = packData({ bytes: 'ab'.repeat(length) });
      expect(packed.length).toBe(1 + 1 + 4 + length);
      expect(packed.slice(0, 6)).toEqual([0x05, 0x0a, 0x00, 0x03, 0x0d, 0x40]);
      expect(packed[packed.length - 1]).toBe(0xab);
    });

    it('writes each length prefix of nested sequences and prims with three arguments', () => {
      let value: MichelsonData = [{ string: 'x'.repeat(300) }];
      for (let i = 0; i < 4; i++) {
        value = [{ prim: 'Pair', args: [{ int: String(i) }, value, { bytes: 'ff' }] }];
      }
      expect(unpackData(packData(value))).toEqual(value);
    });

    // `parseHex` reads '-f' as -15. The writer keeps the low 8 bits, as it always did.
    it('packs each value of a leniently parsed bytes literal as one byte', () => {
      expect(packData({ bytes: '-f' })).toEqual([0x05, 0x0a, 0x00, 0x00, 0x00, 0x01, 0xf1]);
    });

    it('packs each value of a long leniently parsed bytes literal as one byte', () => {
      const packed = packData({ bytes: '-f'.repeat(10_000) });
      expect(packed.length).toBe(1 + 1 + 4 + 10_000);
      expect(packed.slice(6).every((b) => b === 0xf1)).toBe(true);
    });
  });
});

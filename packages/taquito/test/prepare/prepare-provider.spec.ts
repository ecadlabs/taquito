/* eslint-disable @typescript-eslint/no-explicit-any */
import { Context } from '../../src/context';
import { createOriginationOperation } from '../../src/contract/prepare';
import { InvalidCodeParameter } from '../../src/contract/errors';
import { PrepareProvider } from '../../src/prepare/prepare-provider';
import BigNumber from 'bignumber.js';
import { preparedOriginationOpWithReveal, preparedOriginationOpNoReveal } from './data';

import { TransferTicketParams, OpKind } from '../../src/operations/types';
import { PvmKind } from '@taquito/rpc';
import { Expr, emitMicheline } from '@taquito/michel-codec';
import { MichelsonMap } from '@taquito/michelson-encoder';
import { preparedTransactionMock } from '../helpers';
import { PreparedOperation } from '../../src/prepare';

describe('PrepareProvider test', () => {
  let prepareProvider: PrepareProvider;

  let mockForger: {
    forge: ReturnType<typeof vi.fn>;
  };

  let mockReadProvider: {
    getBlockHash: ReturnType<typeof vi.fn>;
    getNextProtocol: ReturnType<typeof vi.fn>;
    getCounter: ReturnType<typeof vi.fn>;
    getProtocolConstants: ReturnType<typeof vi.fn>;
    getBalance: ReturnType<typeof vi.fn>;
    getSpendable: ReturnType<typeof vi.fn>;
    isAccountRevealed: ReturnType<typeof vi.fn>;
    getChainId: ReturnType<typeof vi.fn>;
  };

  let mockRpcClient: {
    getBlockHeader: ReturnType<typeof vi.fn>;
    getProtocols: ReturnType<typeof vi.fn>;
    getContract: ReturnType<typeof vi.fn>;
    getCurrentPeriod: ReturnType<typeof vi.fn>;
    getConstants: ReturnType<typeof vi.fn>;
    getManagerKey: ReturnType<typeof vi.fn>;
    forgeOperations: ReturnType<typeof vi.fn>;
  };

  let mockSigner: {
    publicKeyHash: ReturnType<typeof vi.fn>;
    publicKey: ReturnType<typeof vi.fn>;
    sign: ReturnType<typeof vi.fn>;
  };

  let context: Context;

  beforeEach(() => {
    mockReadProvider = {
      getBlockHash: vi.fn(),
      getNextProtocol: vi.fn(),
      getCounter: vi.fn(),
      getProtocolConstants: vi.fn(),
      getBalance: vi.fn(),
      getSpendable: vi.fn(),
      isAccountRevealed: vi.fn(),
      getChainId: vi.fn(),
    };

    mockForger = {
      forge: vi.fn(),
    };

    mockRpcClient = {
      getBlockHeader: vi.fn(),
      getProtocols: vi.fn(),
      getContract: vi.fn(),
      getCurrentPeriod: vi.fn(),
      getConstants: vi.fn(),
      getManagerKey: vi.fn(),
      forgeOperations: vi.fn(),
    };

    mockSigner = {
      publicKeyHash: vi.fn(),
      publicKey: vi.fn(),
      sign: vi.fn(),
    };

    mockRpcClient.getContract.mockResolvedValue({
      counter: 0,
      script: {
        code: [],
        storage: 'sampleStorage',
      },
    });

    mockRpcClient.getConstants.mockResolvedValue({
      hard_gas_limit_per_operation: new BigNumber(1040000),
      hard_storage_limit_per_operation: new BigNumber(60000),
      hard_gas_limit_per_block: new BigNumber(5200000),
      cost_per_byte: new BigNumber(1000),
    });

    mockReadProvider.getProtocolConstants.mockResolvedValue({
      hard_gas_limit_per_operation: new BigNumber('1040000'),
      hard_gas_limit_per_block: new BigNumber('5200000'),
      cost_per_byte: new BigNumber('250'),
      hard_storage_limit_per_operation: new BigNumber('60000'),
      minimal_block_delay: new BigNumber('30'),
      time_between_blocks: [new BigNumber('60'), new BigNumber('40')],
    });

    mockReadProvider.getBalance.mockResolvedValue(new BigNumber('10000000000'));
    mockRpcClient.getBlockHeader.mockResolvedValue({ hash: 'test_block_header' });
    mockRpcClient.getProtocols.mockResolvedValue({ next_protocol: 'test_proto' });
    mockRpcClient.getCurrentPeriod.mockResolvedValue({
      voting_period: {
        index: 103,
        kind: 'proposal',
        start_position: 421888,
      },
      position: 3413,
      remaining: 682,
    });

    mockReadProvider.getChainId.mockResolvedValue('chain-id');

    mockSigner.publicKeyHash.mockResolvedValue('tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM');
    mockSigner.publicKey.mockResolvedValue('test_pub_key');

    mockReadProvider.getBlockHash.mockResolvedValue('test_block_hash');
    mockReadProvider.getNextProtocol.mockResolvedValue('test_protocol');
    mockReadProvider.getCounter.mockResolvedValue('0');

    context = new Context(mockRpcClient as any, mockSigner as any);
    context.readProvider = mockReadProvider as any;

    context.forger = mockForger;

    prepareProvider = new PrepareProvider(context);
  });

  describe('activate', () => {
    it('should return a prepared activation operation', async () => {
      const prepared = await prepareProvider.activate({
        pkh: 'tz1QZ6KY7d3BuZDT1d19dUxoQrtFPN2QJ3hn',
        secret: '123',
      });

      expect(prepared).toEqual({
        counter: 0,
        opOb: {
          branch: 'test_block_hash',
          contents: [
            {
              kind: 'activate_account',
              pkh: 'tz1QZ6KY7d3BuZDT1d19dUxoQrtFPN2QJ3hn',
              secret: '123',
            },
          ],
          protocol: 'test_protocol',
        },
      });
    });
  });

  describe('originate', () => {
    it.each([
      { name: 'missing storage section', sections: [] },
      ...[
        { prim: 'DROP' },
        { prim: 'pair', args: [] },
        { prim: 'option' },
        { prim: 'string', args: [{ prim: 'nat' }] },
        { prim: 'constant', args: [] },
        { prim: 'option', args: [[{ prim: 'nat' }]] },
        [],
      ].map((type) => ({
        name: JSON.stringify(type),
        sections: [{ prim: 'storage', args: [type] }],
      })),
      { name: 'missing arguments', sections: [{ prim: 'storage' }] },
      { name: 'empty arguments', sections: [{ prim: 'storage', args: [] }] },
      {
        name: 'a literal instead of a type',
        sections: [{ prim: 'storage', args: [{ int: '1' }] }],
      },
      {
        name: 'extra arguments',
        sections: [{ prim: 'storage', args: [{ prim: 'string' }, { prim: 'int' }] }],
      },
    ])('rejects $name before building the script', async ({ sections }) => {
      const code = [{ prim: 'parameter', args: [{ prim: 'string' }] }, ...sections];
      await expect(prepareProvider.originate({ code, storage: 'test' })).rejects.toBeInstanceOf(
        InvalidCodeParameter
      );
      await expect(createOriginationOperation({ code, storage: 'test' })).rejects.toBeInstanceOf(
        InvalidCodeParameter
      );
    });

    it.each([
      { prim: 'pair', args: [{ prim: 'int', annots: [42] }, { prim: 'string' }] },
      { prim: 'sapling_state', args: [{ int: 'oops' }] },
      { prim: 'sapling_state', args: [{ bytes: '00', int: '8' }] },
      { prim: 'constant', args: [{ bytes: '00', string: 'expr' }] },
      { prim: 'constant', args: [{ int: '8', string: 'expr' }] },
      { prim: 'string', bytes: '00' },
      { prim: 'sapling_state', args: [{ prim: 'DROP', int: '8' }] },
      { prim: 'sapling_state', args: [{ string: 'text', int: '8' }] },
      { prim: 'constant', args: [{ prim: 'DROP', string: 'expr' }] },
    ])('rejects malformed raw Micheline before encoding', async (type) => {
      await expect(
        createOriginationOperation({
          code: [{ prim: 'storage', args: [type] }],
          storage: {},
        })
      ).rejects.toBeInstanceOf(InvalidCodeParameter);
    });

    describe('comparable keys', () => {
      const nat = { prim: 'nat' };
      const constant = {
        prim: 'constant',
        args: [{ string: 'expruu5BTdW7ajqJ9XPTF3kgcV78pRiaBW3Gq31mgp3WSYjjUBYxre' }],
      };

      // Each type that needs a comparable argument, with an empty value that encodes.
      const holders = (key: Expr) => [
        { type: { prim: 'set', args: [key] }, storage: () => [], init: [] },
        { type: { prim: 'map', args: [key, nat] }, storage: () => new MichelsonMap(), init: [] },
        {
          type: { prim: 'big_map', args: [key, nat] },
          storage: () => new MichelsonMap(),
          init: [],
        },
        {
          type: { prim: 'option', args: [{ prim: 'ticket', args: [key] }] },
          storage: () => null,
          init: { prim: 'None' },
        },
      ];
      const cases = (keys: Expr[]) =>
        keys.flatMap(holders).map((c) => ({ ...c, name: emitMicheline(c.type) }));

      const nonComparableKeys: Expr[] = [
        { prim: 'list', args: [nat] },
        { prim: 'set', args: [nat] },
        { prim: 'map', args: [nat, nat] },
        { prim: 'big_map', args: [nat, nat] },
        { prim: 'lambda', args: [nat, nat] },
        { prim: 'operation' },
        { prim: 'contract', args: [{ prim: 'unit' }] },
        { prim: 'ticket', args: [nat] },
        { prim: 'sapling_state', args: [{ int: '8' }] },
        { prim: 'sapling_transaction', args: [{ int: '8' }] },
        { prim: 'bls12_381_fr' },
        { prim: 'chest_key' },
        { prim: 'pair', args: [nat, { prim: 'list', args: [nat] }] },
        [nat, { prim: 'set', args: [nat] }],
        { prim: 'option', args: [{ prim: 'lambda', args: [nat, nat] }] },
        { prim: 'or', args: [nat, { prim: 'operation' }] },
        {
          prim: 'pair',
          args: [nat, { prim: 'option', args: [{ prim: 'contract', args: [nat] }] }],
        },
      ];

      const comparableKeys: Expr[] = [
        ...[
          'unit',
          'never',
          'bool',
          'int',
          'nat',
          'string',
          'chain_id',
          'bytes',
          'mutez',
          'key_hash',
          'key',
          'signature',
          'timestamp',
          'address',
        ].map((prim) => ({ prim })),
        { prim: 'pair', args: [nat, { prim: 'string' }] },
        [nat, { prim: 'string' }],
        { prim: 'option', args: [{ prim: 'address' }] },
        { prim: 'or', args: [{ prim: 'int' }, { prim: 'string' }] },
        {
          prim: 'pair',
          args: [
            { prim: 'option', args: [{ prim: 'or', args: [nat, { prim: 'bytes' }] }] },
            { prim: 'timestamp' },
            { prim: 'key_hash' },
          ],
        },
        {
          prim: 'pair',
          args: [
            { ...nat, annots: ['%id'] },
            { prim: 'string', annots: ['%name'] },
          ],
        },
        // The operation builder does not expand constants.
        constant,
      ];

      it.each([{ storage: [] }, { storage: [[1]] }])(
        'rejects set (list nat) with storage $storage',
        async ({ storage }) => {
          const code = [
            { prim: 'storage', args: [{ prim: 'set', args: [{ prim: 'list', args: [nat] }] }] },
          ];
          await expect(prepareProvider.originate({ code, storage })).rejects.toBeInstanceOf(
            InvalidCodeParameter
          );
          await expect(createOriginationOperation({ code, storage })).rejects.toBeInstanceOf(
            InvalidCodeParameter
          );
        }
      );

      it.each(cases(nonComparableKeys))('rejects $name', async ({ type, storage }) => {
        const code = [{ prim: 'storage', args: [type] }];
        await expect(
          prepareProvider.originate({ code, storage: storage() })
        ).rejects.toBeInstanceOf(InvalidCodeParameter);
        await expect(
          createOriginationOperation({ code, storage: storage() })
        ).rejects.toBeInstanceOf(InvalidCodeParameter);
      });

      it.each(cases(comparableKeys))('encodes $name', async ({ type, storage, init }) => {
        const code = [{ prim: 'storage', args: [type] }];
        const op = await createOriginationOperation({ code, storage: storage() });
        expect(op.script).toEqual({ code, storage: init });
      });
    });

    describe('big_map values and contract parameters', () => {
      const nat = { prim: 'nat' };
      const unit = { prim: 'unit' };
      const operation = { prim: 'operation' };
      const memoConstant = {
        prim: 'constant',
        args: [{ string: 'expruu5BTdW7ajqJ9XPTF3kgcV78pRiaBW3Gq31mgp3WSYjjUBYxre' }],
      };

      const inBigMap = (value: Expr) => ({
        type: { prim: 'big_map', args: [nat, value] },
        storage: () => new MichelsonMap(),
        init: [],
      });
      // Octez rejects `contract` in storage except inside a lambda, so the parameter types are
      // tested as `lambda (contract param) unit`.
      const lambdaCode = [{ prim: 'DROP' }, { prim: 'UNIT' }];
      const inContract = (param: Expr) => ({
        type: { prim: 'lambda', args: [{ prim: 'contract', args: [param] }, unit] },
        storage: () => lambdaCode,
        init: lambdaCode,
      });
      const named = (cs: { type: Expr }[]) =>
        cs.map((c) => ({ ...c, name: emitMicheline(c.type) }));

      const invalid = named([
        inBigMap({ prim: 'big_map', args: [nat, nat] }),
        inBigMap(operation),
        inBigMap({ prim: 'sapling_state', args: [{ int: '8' }] }),
        inBigMap({ prim: 'pair', args: [nat, { prim: 'big_map', args: [nat, nat] }] }),
        inBigMap({ prim: 'option', args: [operation] }),
        inBigMap({ prim: 'list', args: [{ prim: 'sapling_state', args: [{ int: '8' }] }] }),
        inBigMap({ prim: 'contract', args: [operation] }),
        inContract(operation),
        inContract({ prim: 'pair', args: [nat, operation] }),
        inContract({ prim: 'list', args: [operation] }),
        inContract({ prim: 'or', args: [unit, operation] }),
        inContract({ prim: 'big_map', args: [nat, operation] }),
        inContract({ prim: 'contract', args: [operation] }),
      ]);

      const valid = named([
        inBigMap({ prim: 'pair', args: [nat, { prim: 'string' }] }),
        inBigMap({ prim: 'ticket', args: [nat] }),
        inBigMap({ prim: 'map', args: [nat, { prim: 'set', args: [nat] }] }),
        inBigMap({ prim: 'lambda', args: [unit, { prim: 'list', args: [operation] }] }),
        inBigMap({ prim: 'sapling_transaction', args: [{ int: '8' }] }),
        inContract(unit),
        inContract(nat),
        inContract({ prim: 'pair', args: [{ prim: 'address' }, nat] }),
        inContract({ prim: 'big_map', args: [nat, nat] }),
        inContract({ prim: 'ticket', args: [nat] }),
        inContract({ prim: 'lambda', args: [unit, { prim: 'list', args: [operation] }] }),
        inContract({ prim: 'sapling_transaction', args: [memoConstant] }),
      ]);

      it.each(invalid)('rejects $name', async ({ type, storage }) => {
        const code = [{ prim: 'storage', args: [type] }];
        await expect(
          prepareProvider.originate({ code, storage: storage() })
        ).rejects.toBeInstanceOf(InvalidCodeParameter);
        await expect(
          createOriginationOperation({ code, storage: storage() })
        ).rejects.toBeInstanceOf(InvalidCodeParameter);
      });

      it.each(valid)('encodes $name', async ({ type, storage, init }) => {
        mockReadProvider.isAccountRevealed.mockResolvedValue(true);
        const code = [{ prim: 'storage', args: [type] }];
        const prepared = await prepareProvider.originate({ code, storage: storage() });
        expect(prepared.opOb.contents).toEqual([
          expect.objectContaining({ script: { code, storage: init } }),
        ]);
        const op = await createOriginationOperation({ code, storage: storage() });
        expect(op.script).toEqual({ code, storage: init });
      });
    });

    describe('types a contract can store', () => {
      const nat = { prim: 'nat' };
      const unit = { prim: 'unit' };
      const operation = { prim: 'operation' };
      const contractUnit = { prim: 'contract', args: [unit] };
      const lambda = (param: Expr, result: Expr) => ({ prim: 'lambda', args: [param, result] });
      const lambdaCode = [{ prim: 'DROP' }, { prim: 'UNIT' }];
      const named = (cs: { type: Expr }[]) =>
        cs.map((c) => ({ ...c, name: emitMicheline(c.type) }));

      // Octez rejects each of these storage types (unexpected_operation or unexpected_contract).
      const invalid = named([
        { type: operation, storage: () => 'operation' },
        { type: contractUnit, storage: () => 'KT1Fe71jyjrxFg9ZrYqtvaX7uQjcLo7svE4D' },
        { type: { prim: 'option', args: [contractUnit] }, storage: () => null },
        { type: { prim: 'option', args: [operation] }, storage: () => null },
        { type: { prim: 'list', args: [operation] }, storage: () => [] },
        { type: { prim: 'list', args: [contractUnit] }, storage: () => [] },
        { type: { prim: 'map', args: [nat, contractUnit] }, storage: () => new MichelsonMap() },
        { type: { prim: 'big_map', args: [nat, contractUnit] }, storage: () => new MichelsonMap() },
        {
          type: { prim: 'pair', args: [nat, { prim: 'option', args: [contractUnit] }] },
          storage: () => ({ 0: 1, 1: null }),
        },
        {
          type: [nat, { prim: 'option', args: [contractUnit] }],
          storage: () => ({ 0: 1, 1: null }),
        },
      ]);

      // Octez accepts these: a lambda type may mention operation and contract.
      const valid = named([
        { type: lambda(contractUnit, unit), storage: () => lambdaCode, init: lambdaCode },
        { type: lambda(unit, operation), storage: () => lambdaCode, init: lambdaCode },
        {
          type: { prim: 'big_map', args: [nat, lambda(contractUnit, unit)] },
          storage: () => new MichelsonMap(),
          init: [],
        },
        {
          type: { prim: 'option', args: [lambda(unit, { prim: 'list', args: [operation] })] },
          storage: () => null,
          init: { prim: 'None' },
        },
      ]);

      it.each(invalid)('rejects $name', async ({ type, storage }) => {
        const code = [{ prim: 'storage', args: [type] }];
        await expect(
          prepareProvider.originate({ code, storage: storage() })
        ).rejects.toBeInstanceOf(InvalidCodeParameter);
        await expect(
          createOriginationOperation({ code, storage: storage() })
        ).rejects.toBeInstanceOf(InvalidCodeParameter);
      });

      it.each(valid)('encodes $name', async ({ type, storage, init }) => {
        mockReadProvider.isAccountRevealed.mockResolvedValue(true);
        const code = [{ prim: 'storage', args: [type] }];
        const prepared = await prepareProvider.originate({ code, storage: storage() });
        expect(prepared.opOb.contents).toEqual([
          expect.objectContaining({ script: { code, storage: init } }),
        ]);
        const op = await createOriginationOperation({ code, storage: storage() });
        expect(op.script).toEqual({ code, storage: init });
      });
    });

    it.each([
      {
        type: { prim: 'set', args: [{ prim: 'list', args: [{ prim: 'nat' }] }] },
        storage: () => [],
        reason: 'list: type is not comparable',
      },
      {
        type: {
          prim: 'big_map',
          args: [{ prim: 'nat' }, { prim: 'big_map', args: [{ prim: 'nat' }, { prim: 'nat' }] }],
        },
        storage: () => new MichelsonMap(),
        reason: "big_map: type can't be used inside a big_map",
      },
      {
        type: {
          prim: 'lambda',
          args: [{ prim: 'contract', args: [{ prim: 'operation' }] }, { prim: 'unit' }],
        },
        storage: () => [],
        reason: "operation: type can't be used as part of a parameter",
      },
      {
        type: { prim: 'option', args: [{ prim: 'contract', args: [{ prim: 'unit' }] }] },
        storage: () => null,
        reason: "contract: type can't be used as part of a storage",
      },
    ])('names the michel-codec reason: $reason', async ({ type, storage, reason }) => {
      const code = [{ prim: 'storage', args: [type] }];
      const error = {
        name: 'InvalidCodeParameter',
        message: `The storage section must contain one Michelson type: ${reason}`,
        data: code,
      };
      await expect(prepareProvider.originate({ code, storage: storage() })).rejects.toMatchObject(
        error
      );
      await expect(createOriginationOperation({ code, storage: storage() })).rejects.toMatchObject(
        error
      );
    });

    it('keeps the message for a structural error without a michel-codec reason', async () => {
      const code = [{ prim: 'storage', args: [{ prim: 'pair', args: [{ prim: 'nat' }] }] }];
      await expect(createOriginationOperation({ code, storage: {} })).rejects.toMatchObject({
        message: 'The storage section must contain one Michelson type',
        data: code,
      });
    });

    // Octez accepts memo sizes 0 to 65535 and rejects others with invalid_syntactic_constant.
    const memoType = (prim: string, memo: string) => ({
      prim: 'option',
      args: [{ prim, args: [{ int: memo }] }],
    });
    it.each([
      ['sapling_state', '-1'],
      ['sapling_state', '65536'],
      ['sapling_state', '70000'],
      ['sapling_transaction', '65536'],
    ])('rejects %s with memo size %s', async (prim, memo) => {
      const code = [{ prim: 'storage', args: [memoType(prim, memo)] }];
      await expect(prepareProvider.originate({ code, storage: null })).rejects.toBeInstanceOf(
        InvalidCodeParameter
      );
      await expect(createOriginationOperation({ code, storage: null })).rejects.toBeInstanceOf(
        InvalidCodeParameter
      );
    });

    it.each([
      ['sapling_state', '0'],
      ['sapling_state', '65535'],
      ['sapling_state', '008'],
      ['sapling_state', '-0'],
      ['sapling_transaction', '65535'],
    ])('encodes %s with memo size %s, which Octez accepts', async (prim, memo) => {
      const code = [{ prim: 'storage', args: [memoType(prim, memo)] }];
      const op = await createOriginationOperation({ code, storage: null });
      expect(op.script).toEqual({ code, storage: { prim: 'None' } });
    });

    it('preserves a global constant in a Sapling memo size', async () => {
      mockReadProvider.isAccountRevealed.mockResolvedValue(true);
      const constant = {
        prim: 'constant',
        args: [{ string: 'expruu5BTdW7ajqJ9XPTF3kgcV78pRiaBW3Gq31mgp3WSYjjUBYxre' }],
      };
      const code = [{ prim: 'storage', args: [{ prim: 'sapling_state', args: [constant] }] }];
      const prepared = await prepareProvider.originate({ code, storage: {} });
      expect(prepared.opOb.contents).toEqual([
        expect.objectContaining({ script: { code, storage: [] } }),
      ]);
    });

    it('encodes a sequence-form pair without changing the script', async () => {
      const code = [{ prim: 'storage', args: [[{ prim: 'string' }, { prim: 'int' }]] }];
      const op = await createOriginationOperation({ code, storage: { 0: 'abc', 1: 42 } });
      expect(op.script).toEqual({
        code,
        storage: { prim: 'Pair', args: [{ string: 'abc' }, { int: '42' }] },
      });
    });

    it('encodes a supplied storage value from the script type', async () => {
      mockReadProvider.isAccountRevealed.mockResolvedValue(true);
      const prepared = await prepareProvider.originate({
        balance: '1',
        code: 'parameter string; storage string; code { CAR; NIL operation; PAIR };',
        storage: 'test',
      });

      expect(prepared.opOb.contents).toEqual([
        expect.objectContaining({
          script: expect.objectContaining({ storage: { string: 'test' } }),
        }),
      ]);
    });

    it('should return a prepared origination operation with a reveal operation', async () => {
      mockReadProvider.isAccountRevealed.mockResolvedValue(false);

      const prepared = await prepareProvider.originate({
        balance: '1',
        code: `parameter string;
        storage string;
        code {CAR;
          PUSH string "Hello ";
          CONCAT;
          NIL operation; PAIR};
          `,
        init: `"test"`,
      });

      const res = JSON.parse(JSON.stringify(prepared));
      expect(res).toEqual(preparedOriginationOpWithReveal);
    });

    it('should be able to prepare origination op without reveal op', async () => {
      mockReadProvider.isAccountRevealed.mockResolvedValue(true);

      const prepared = await prepareProvider.originate({
        balance: '1',
        code: `parameter string;
        storage string;
        code {CAR;
              PUSH string "Hello ";
              CONCAT;
              NIL operation; PAIR};
        `,
        init: `"test"`,
      });

      const res = JSON.parse(JSON.stringify(prepared));

      expect(res).toEqual(preparedOriginationOpNoReveal);
    });
  });

  describe('transaction', () => {
    it('should return a prepared Transaction operation with a reveal op', async () => {
      mockReadProvider.isAccountRevealed.mockResolvedValue(false);

      const prepared = await prepareProvider.transaction({
        to: 'tz1QZ6KY7d3BuZDT1d19dUxoQrtFPN2QJ3hn',
        amount: 2,
      });

      expect(prepared).toEqual({
        opOb: {
          branch: 'test_block_hash',
          contents: [
            {
              kind: 'reveal',
              fee: '334',
              public_key: 'test_pub_key',
              proof: undefined,
              source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
              gas_limit: '633',
              storage_limit: '0',
              counter: '1',
            },
            {
              kind: 'transaction',
              fee: '0',
              gas_limit: '1040000',
              storage_limit: '60000',
              amount: '2000000',
              destination: 'tz1QZ6KY7d3BuZDT1d19dUxoQrtFPN2QJ3hn',
              source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
              counter: '2',
              parameters: undefined,
            },
          ],
          protocol: 'test_protocol',
        },
        counter: 0,
      });
    });

    it('should reserve reveal gas from the block budget when operation and block gas limits are equal', async () => {
      mockReadProvider.isAccountRevealed.mockResolvedValue(false);
      mockRpcClient.getConstants.mockResolvedValue({
        hard_gas_limit_per_operation: new BigNumber(1040000),
        hard_storage_limit_per_operation: new BigNumber(60000),
        hard_gas_limit_per_block: new BigNumber(1040000),
        cost_per_byte: new BigNumber(1000),
      });
      mockReadProvider.getProtocolConstants.mockResolvedValue({
        hard_gas_limit_per_operation: new BigNumber('1040000'),
        hard_gas_limit_per_block: new BigNumber('1040000'),
        cost_per_byte: new BigNumber('250'),
        hard_storage_limit_per_operation: new BigNumber('60000'),
        minimal_block_delay: new BigNumber('30'),
        time_between_blocks: [new BigNumber('60'), new BigNumber('40')],
      });

      const prepared = await prepareProvider.transaction({
        to: 'tz1QZ6KY7d3BuZDT1d19dUxoQrtFPN2QJ3hn',
        amount: 2,
      });

      expect(prepared).toEqual({
        opOb: {
          branch: 'test_block_hash',
          contents: [
            {
              kind: 'reveal',
              fee: '334',
              public_key: 'test_pub_key',
              proof: undefined,
              source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
              gas_limit: '633',
              storage_limit: '0',
              counter: '1',
            },
            {
              kind: 'transaction',
              fee: '0',
              gas_limit: '1039367',
              storage_limit: '60000',
              amount: '2000000',
              destination: 'tz1QZ6KY7d3BuZDT1d19dUxoQrtFPN2QJ3hn',
              source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
              counter: '2',
              parameters: undefined,
            },
          ],
          protocol: 'test_protocol',
        },
        counter: 0,
      });
    });

    it('should track the auto-assigned manager operation gas for simulation retries', async () => {
      mockReadProvider.isAccountRevealed.mockResolvedValue(false);
      mockRpcClient.getConstants.mockResolvedValue({
        hard_gas_limit_per_operation: new BigNumber(1040000),
        hard_storage_limit_per_operation: new BigNumber(60000),
        hard_gas_limit_per_block: new BigNumber(1040000),
        cost_per_byte: new BigNumber(1000),
      });
      mockReadProvider.getProtocolConstants.mockResolvedValue({
        hard_gas_limit_per_operation: new BigNumber('1040000'),
        hard_gas_limit_per_block: new BigNumber('1040000'),
        cost_per_byte: new BigNumber('250'),
        hard_storage_limit_per_operation: new BigNumber('60000'),
        minimal_block_delay: new BigNumber('30'),
        time_between_blocks: [new BigNumber('60'), new BigNumber('40')],
      });

      const prepared = await prepareProvider.transaction({
        to: 'tz1QZ6KY7d3BuZDT1d19dUxoQrtFPN2QJ3hn',
        amount: 2,
      });

      expect(prepared.simulation).toEqual({
        gasLimitPatchableIndexes: [1],
      });
      expect(Object.keys(prepared)).not.toContain('simulation');
    });

    it('should be able to prepare transaction op without reveal op when estimate returns undefined', async () => {
      mockReadProvider.isAccountRevealed.mockResolvedValue(true);

      const prepared = await prepareProvider.transaction({
        to: 'tz1QZ6KY7d3BuZDT1d19dUxoQrtFPN2QJ3hn',
        amount: 2,
      });

      expect(prepared).toEqual({
        opOb: {
          branch: 'test_block_hash',
          contents: [
            {
              kind: 'transaction',
              fee: '0',
              gas_limit: '1040000',
              storage_limit: '60000',
              amount: '2000000',
              destination: 'tz1QZ6KY7d3BuZDT1d19dUxoQrtFPN2QJ3hn',
              source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
              counter: '1',
            },
          ],
          protocol: 'test_protocol',
        },
        counter: 0,
      });
    });
  });

  describe('stake', () => {
    it('should return a prepared stake pseudo operation with a reveal op', async () => {
      mockReadProvider.isAccountRevealed.mockResolvedValue(false);

      const prepared = await prepareProvider.stake({
        amount: 1000000000,
      });

      expect(prepared).toEqual({
        opOb: {
          branch: 'test_block_hash',
          contents: [
            {
              kind: 'reveal',
              fee: '334',
              public_key: 'test_pub_key',
              source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
              gas_limit: '633',
              storage_limit: '0',
              counter: '1',
            },
            {
              kind: 'transaction',
              fee: '0',
              gas_limit: '1040000',
              storage_limit: '60000',
              amount: '1000000000000000',
              destination: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
              parameters: {
                entrypoint: 'stake',
                value: {
                  prim: 'Unit',
                },
              },
              source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
              counter: '2',
            },
          ],
          protocol: 'test_protocol',
        },
        counter: 0,
      });
    });

    it('should return a prepared stake pseudo operation without a reveal op', async () => {
      mockReadProvider.isAccountRevealed.mockResolvedValue(true);

      const prepared = await prepareProvider.stake({
        amount: 1000000000,
      });

      expect(prepared).toEqual({
        opOb: {
          branch: 'test_block_hash',
          contents: [
            {
              kind: 'transaction',
              fee: '0',
              gas_limit: '1040000',
              storage_limit: '60000',
              amount: '1000000000000000',
              destination: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
              parameters: {
                entrypoint: 'stake',
                value: {
                  prim: 'Unit',
                },
              },
              source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
              counter: '1',
            },
          ],
          protocol: 'test_protocol',
        },
        counter: 0,
      });
    });
  });

  describe('finalize_unstake', () => {
    it('should return an unstake pseudo operation with a reveal op', async () => {
      mockReadProvider.isAccountRevealed.mockResolvedValue(false);

      const prepared = await prepareProvider.unstake({
        amount: 9999,
      });

      expect(prepared).toEqual({
        opOb: {
          branch: 'test_block_hash',
          contents: [
            {
              kind: 'reveal',
              fee: '334',
              public_key: 'test_pub_key',
              source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
              gas_limit: '633',
              storage_limit: '0',
              counter: '1',
            },
            {
              kind: 'transaction',
              fee: '0',
              gas_limit: '1040000',
              storage_limit: '60000',
              amount: '9999000000',
              destination: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
              parameters: {
                entrypoint: 'unstake',
                value: {
                  prim: 'Unit',
                },
              },
              source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
              counter: '2',
            },
          ],
          protocol: 'test_protocol',
        },
        counter: 0,
      });
    });

    it('should return an unstake pseudo operation without a reveal op', async () => {
      mockReadProvider.isAccountRevealed.mockResolvedValue(true);

      const prepared = await prepareProvider.unstake({
        amount: 9999,
      });

      expect(prepared).toEqual({
        opOb: {
          branch: 'test_block_hash',
          contents: [
            {
              kind: 'transaction',
              fee: '0',
              gas_limit: '1040000',
              storage_limit: '60000',
              amount: '9999000000',
              destination: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
              parameters: {
                entrypoint: 'unstake',
                value: {
                  prim: 'Unit',
                },
              },
              source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
              counter: '1',
            },
          ],
          protocol: 'test_protocol',
        },
        counter: 0,
      });
    });
  });

  describe('finalize_unstake', () => {
    it('should return a prepared finalize_unstake pseudo operation with a reveal op', async () => {
      mockReadProvider.isAccountRevealed.mockResolvedValue(false);

      const prepared = await prepareProvider.finalizeUnstake({});

      expect(prepared).toEqual({
        opOb: {
          branch: 'test_block_hash',
          contents: [
            {
              kind: 'reveal',
              fee: '334',
              public_key: 'test_pub_key',
              source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
              gas_limit: '633',
              storage_limit: '0',
              counter: '1',
            },
            {
              kind: 'transaction',
              fee: '0',
              gas_limit: '1040000',
              storage_limit: '60000',
              amount: '0',
              destination: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
              parameters: {
                entrypoint: 'finalize_unstake',
                value: {
                  prim: 'Unit',
                },
              },
              source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
              counter: '2',
            },
          ],
          protocol: 'test_protocol',
        },
        counter: 0,
      });
    });

    it('should return a prepared finalize_unstake pseudo operation without a reveal op', async () => {
      mockReadProvider.isAccountRevealed.mockResolvedValue(true);

      const prepared = await prepareProvider.finalizeUnstake({
        to: 'tz1NFvwejbSCLBBuzCrZQgod3GkaMQJ9HoMf',
      });

      expect(prepared).toEqual({
        opOb: {
          branch: 'test_block_hash',
          contents: [
            {
              kind: 'transaction',
              fee: '0',
              gas_limit: '1040000',
              storage_limit: '60000',
              amount: '0',
              destination: 'tz1NFvwejbSCLBBuzCrZQgod3GkaMQJ9HoMf',
              parameters: {
                entrypoint: 'finalize_unstake',
                value: {
                  prim: 'Unit',
                },
              },
              source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
              counter: '1',
            },
          ],
          protocol: 'test_protocol',
        },
        counter: 0,
      });
    });

    it('should return a prepared finalize_unstake pseudo operation without a reveal op with different source and destination', async () => {
      mockReadProvider.isAccountRevealed.mockResolvedValue(true);

      const prepared = await prepareProvider.finalizeUnstake({});

      expect(prepared).toEqual({
        opOb: {
          branch: 'test_block_hash',
          contents: [
            {
              kind: 'transaction',
              fee: '0',
              gas_limit: '1040000',
              storage_limit: '60000',
              amount: '0',
              destination: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
              parameters: {
                entrypoint: 'finalize_unstake',
                value: {
                  prim: 'Unit',
                },
              },
              source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
              counter: '1',
            },
          ],
          protocol: 'test_protocol',
        },
        counter: 0,
      });
    });
  });

  describe('drainDelegate', () => {
    it('should return a prepared drain_delegate operation', async () => {
      mockReadProvider.isAccountRevealed.mockResolvedValue(true);

      const prepared = await prepareProvider.drainDelegate({
        consensus_key: 'tz1KvJCU5cNdz5RAS3diEtdRvS9wfhRC7Cwj',
        delegate: 'tz1MY8g5UqVmQtpAp7qs1cUwEof1GjZCHgVv',
        destination: 'tz1KvJCU5cNdz5RAS3diEtdRvS9wfhRC7Cwj',
      });

      expect(prepared).toEqual({
        opOb: {
          branch: 'test_block_hash',
          contents: [
            {
              kind: 'drain_delegate',
              consensus_key: 'tz1KvJCU5cNdz5RAS3diEtdRvS9wfhRC7Cwj',
              delegate: 'tz1MY8g5UqVmQtpAp7qs1cUwEof1GjZCHgVv',
              destination: 'tz1KvJCU5cNdz5RAS3diEtdRvS9wfhRC7Cwj',
            },
          ],
          protocol: 'test_protocol',
        },
        counter: 0,
      });
    });
  });

  describe('delegation', () => {
    it('should return a prepared delegation operation with reveal operation', async () => {
      mockReadProvider.isAccountRevealed.mockResolvedValue(false);

      const prepared = await prepareProvider.delegation({
        source: 'tz1QZ6KY7d3BuZDT1d19dUxoQrtFPN2QJ3hn',
        delegate: 'KT1Fe71jyjrxFg9ZrYqtvaX7uQjcLo7svE4D',
      });

      expect(prepared).toEqual({
        opOb: {
          branch: 'test_block_hash',
          contents: [
            {
              kind: 'reveal',
              fee: '334',
              public_key: 'test_pub_key',
              source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
              gas_limit: '633',
              storage_limit: '0',
              counter: '1',
            },
            {
              kind: 'delegation',
              source: 'tz1QZ6KY7d3BuZDT1d19dUxoQrtFPN2QJ3hn',
              fee: '0',
              gas_limit: '1040000',
              storage_limit: '60000',
              delegate: 'KT1Fe71jyjrxFg9ZrYqtvaX7uQjcLo7svE4D',
              counter: '2',
            },
          ],
          protocol: 'test_protocol',
        },
        counter: 0,
      });
    });

    it('should return a prepared delegation op without reveal operation when reveal Estimation returns undefined', async () => {
      mockReadProvider.isAccountRevealed.mockResolvedValue(true);

      const prepared = await prepareProvider.delegation({
        source: 'tz1QZ6KY7d3BuZDT1d19dUxoQrtFPN2QJ3hn',
        delegate: 'KT1Fe71jyjrxFg9ZrYqtvaX7uQjcLo7svE4D',
      });

      expect(prepared).toEqual({
        opOb: {
          branch: 'test_block_hash',
          contents: [
            {
              kind: 'delegation',
              source: 'tz1QZ6KY7d3BuZDT1d19dUxoQrtFPN2QJ3hn',
              fee: '0',
              gas_limit: '1040000',
              storage_limit: '60000',
              delegate: 'KT1Fe71jyjrxFg9ZrYqtvaX7uQjcLo7svE4D',
              counter: '1',
            },
          ],
          protocol: 'test_protocol',
        },
        counter: 0,
      });
    });
  });

  describe('registerGlobalConstant', () => {
    it('should return a prepared registerGlobalConstant operation with reveal', async () => {
      mockReadProvider.isAccountRevealed.mockResolvedValue(false);

      const prepared = await prepareProvider.registerGlobalConstant({
        value: { prim: 'Pair', args: [{ int: '999' }, { int: '999' }] },
      });

      expect(prepared).toEqual({
        opOb: {
          branch: 'test_block_hash',
          contents: [
            {
              kind: 'reveal',
              fee: '334',
              public_key: 'test_pub_key',
              source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
              gas_limit: '633',
              storage_limit: '0',
              counter: '1',
            },
            {
              kind: 'register_global_constant',
              value: {
                prim: 'Pair',
                args: [
                  {
                    int: '999',
                  },
                  {
                    int: '999',
                  },
                ],
              },
              fee: '0',
              gas_limit: '1040000',
              storage_limit: '60000',
              source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
              counter: '2',
            },
          ],
          protocol: 'test_protocol',
        },
        counter: 0,
      });
    });

    it('should be able to prepare register_global_constant op without reveal', async () => {
      mockReadProvider.isAccountRevealed.mockResolvedValue(true);

      const prepared = await prepareProvider.registerGlobalConstant({
        value: { prim: 'Pair', args: [{ int: '999' }, { int: '999' }] },
      });

      expect(prepared).toEqual({
        opOb: {
          branch: 'test_block_hash',
          contents: [
            {
              kind: 'register_global_constant',
              value: {
                prim: 'Pair',
                args: [
                  {
                    int: '999',
                  },
                  {
                    int: '999',
                  },
                ],
              },
              fee: '0',
              gas_limit: '1040000',
              storage_limit: '60000',
              source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
              counter: '1',
            },
          ],
          protocol: 'test_protocol',
        },
        counter: 0,
      });
    });
  });

  describe('updateConsensusKey', () => {
    it('should return a prepared udpateConsensusKey operation', async () => {
      mockReadProvider.isAccountRevealed.mockResolvedValue(false);

      const prepared = await prepareProvider.updateConsensusKey({
        pk: 'edpkti5K5JbdLpp2dCqiTLoLQqs5wqzeVhfHVnNhsSCuoU8zdHYoY7',
      });

      expect(prepared).toEqual({
        opOb: {
          branch: 'test_block_hash',
          contents: [
            {
              kind: 'reveal',
              fee: '334',
              public_key: 'test_pub_key',
              source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
              gas_limit: '633',
              storage_limit: '0',
              counter: '1',
            },
            {
              kind: 'update_consensus_key',
              source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
              fee: '0',
              gas_limit: '1040000',
              storage_limit: '60000',
              pk: 'edpkti5K5JbdLpp2dCqiTLoLQqs5wqzeVhfHVnNhsSCuoU8zdHYoY7',
              counter: '2',
            },
          ],
          protocol: 'test_protocol',
        },
        counter: 0,
      });
    });

    describe('updateConsensusKey', () => {
      it('should return a prepared udpateConsensusKey operation', async () => {
        mockReadProvider.isAccountRevealed.mockResolvedValue(false);

        const prepared = await prepareProvider.updateConsensusKey({
          pk: 'edpkti5K5JbdLpp2dCqiTLoLQqs5wqzeVhfHVnNhsSCuoU8zdHYoY7',
        });

        expect(prepared).toEqual({
          opOb: {
            branch: 'test_block_hash',
            contents: [
              {
                kind: 'reveal',
                fee: '334',
                public_key: 'test_pub_key',
                proof: undefined,
                source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
                gas_limit: '633',
                storage_limit: '0',
                counter: '1',
              },
              {
                kind: 'update_consensus_key',
                source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
                fee: '0',
                gas_limit: '1040000',
                storage_limit: '60000',
                pk: 'edpkti5K5JbdLpp2dCqiTLoLQqs5wqzeVhfHVnNhsSCuoU8zdHYoY7',
                counter: '2',
                proof: undefined,
              },
            ],
            protocol: 'test_protocol',
          },
          counter: 0,
        });
      });

      it('should be able to prepare update_consensus_key operation prepended with reveal op', async () => {
        mockReadProvider.isAccountRevealed.mockResolvedValue(true);

        const prepared = await prepareProvider.updateConsensusKey({
          pk: 'edpkti5K5JbdLpp2dCqiTLoLQqs5wqzeVhfHVnNhsSCuoU8zdHYoY7',
        });

        expect(prepared).toEqual({
          opOb: {
            branch: 'test_block_hash',
            contents: [
              {
                kind: 'update_consensus_key',
                source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
                fee: '0',
                gas_limit: '1040000',
                storage_limit: '60000',
                pk: 'edpkti5K5JbdLpp2dCqiTLoLQqs5wqzeVhfHVnNhsSCuoU8zdHYoY7',
                counter: '1',
              },
            ],
            protocol: 'test_protocol',
          },
          counter: 0,
        });
      });
    });

    describe('updateCompanionKey', () => {
      it('should return a prepared udpateCompanionKey operation', async () => {
        mockReadProvider.isAccountRevealed.mockResolvedValue(false);

        const prepared = await prepareProvider.updateCompanionKey({
          pk: 'BLpk1wMU34nS7N96D2owyejLxQtwZwLARLg6tdTFMP5N8fz6yCiLogfFXkYo9ZHnZ95Kba3D3cvt',
          proof:
            'BLsig9cW2ffM82s8cZWNDQTmecxHPHmJcTUh5DF2dVP7GV7oUmmptd4JpxBvSyE1VDeLtGyV68KaTuaEM1qiSUELMqkdwCLJFDQYGL6ZZLZDEUAfyu3Vu3ivs66jhV8ANwt3tKg6qABoqx',
        });

        expect(prepared).toEqual({
          opOb: {
            branch: 'test_block_hash',
            contents: [
              {
                kind: 'reveal',
                fee: '334',
                public_key: 'test_pub_key',
                proof: undefined,
                source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
                gas_limit: '633',
                storage_limit: '0',
                counter: '1',
              },
              {
                kind: 'update_companion_key',
                source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
                fee: '0',
                gas_limit: '1040000',
                storage_limit: '60000',
                pk: 'BLpk1wMU34nS7N96D2owyejLxQtwZwLARLg6tdTFMP5N8fz6yCiLogfFXkYo9ZHnZ95Kba3D3cvt',
                proof:
                  'BLsig9cW2ffM82s8cZWNDQTmecxHPHmJcTUh5DF2dVP7GV7oUmmptd4JpxBvSyE1VDeLtGyV68KaTuaEM1qiSUELMqkdwCLJFDQYGL6ZZLZDEUAfyu3Vu3ivs66jhV8ANwt3tKg6qABoqx',
                counter: '2',
              },
            ],
            protocol: 'test_protocol',
          },
          counter: 0,
        });
      });

      it('should be able to prepare update_companion_key operation prepended with reveal op', async () => {
        mockReadProvider.isAccountRevealed.mockResolvedValue(true);

        const prepared = await prepareProvider.updateCompanionKey({
          pk: 'BLpk1wMU34nS7N96D2owyejLxQtwZwLARLg6tdTFMP5N8fz6yCiLogfFXkYo9ZHnZ95Kba3D3cvt',
          proof:
            'BLsig9cW2ffM82s8cZWNDQTmecxHPHmJcTUh5DF2dVP7GV7oUmmptd4JpxBvSyE1VDeLtGyV68KaTuaEM1qiSUELMqkdwCLJFDQYGL6ZZLZDEUAfyu3Vu3ivs66jhV8ANwt3tKg6qABoqx',
        });

        expect(prepared).toEqual({
          opOb: {
            branch: 'test_block_hash',
            contents: [
              {
                kind: 'update_companion_key',
                source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
                fee: '0',
                gas_limit: '1040000',
                storage_limit: '60000',
                pk: 'BLpk1wMU34nS7N96D2owyejLxQtwZwLARLg6tdTFMP5N8fz6yCiLogfFXkYo9ZHnZ95Kba3D3cvt',
                proof:
                  'BLsig9cW2ffM82s8cZWNDQTmecxHPHmJcTUh5DF2dVP7GV7oUmmptd4JpxBvSyE1VDeLtGyV68KaTuaEM1qiSUELMqkdwCLJFDQYGL6ZZLZDEUAfyu3Vu3ivs66jhV8ANwt3tKg6qABoqx',
                counter: '1',
              },
            ],
            protocol: 'test_protocol',
          },
          counter: 0,
        });
      });
    });

    describe('transferTicket', () => {
      it('should return a prepared transferTicket operation', async () => {
        mockReadProvider.isAccountRevealed.mockResolvedValue(false);

        const params: TransferTicketParams = {
          source: 'tz1iedjFYksExq8snZK9MNo4AvXHBdXfTsGX',
          ticketContents: { string: 'foobar' },
          ticketTy: { prim: 'string' },
          ticketTicketer: 'KT1AL8we1Bfajn2M7i3gQM5PJEuyD36sXaYb',
          ticketAmount: 2,
          destination: 'KT1SUT2TBFPCknkBxLqM5eJZKoYVY6mB26Fg',
          entrypoint: 'default',
        };

        const prepared = await prepareProvider.transferTicket(params);

        expect(prepared).toEqual({
          opOb: {
            branch: 'test_block_hash',
            contents: [
              {
                kind: 'reveal',
                fee: '334',
                public_key: 'test_pub_key',
                proof: undefined,
                source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
                gas_limit: '633',
                storage_limit: '0',
                counter: '1',
              },
              {
                kind: 'transfer_ticket',
                fee: '0',
                gas_limit: '1040000',
                storage_limit: '60000',
                source: 'tz1iedjFYksExq8snZK9MNo4AvXHBdXfTsGX',
                ticket_contents: {
                  string: 'foobar',
                },
                ticket_ty: {
                  prim: 'string',
                },
                ticket_ticketer: 'KT1AL8we1Bfajn2M7i3gQM5PJEuyD36sXaYb',
                ticket_amount: '2',
                destination: 'KT1SUT2TBFPCknkBxLqM5eJZKoYVY6mB26Fg',
                entrypoint: 'default',
                counter: '2',
              },
            ],
            protocol: 'test_protocol',
          },
          counter: 0,
        });
      });

      it('should be able to prepare transfer_ticket operation prepended with reveal op', async () => {
        mockReadProvider.isAccountRevealed.mockResolvedValue(true);

        const params: TransferTicketParams = {
          source: 'tz1iedjFYksExq8snZK9MNo4AvXHBdXfTsGX',
          ticketContents: { string: 'foobar' },
          ticketTy: { prim: 'string' },
          ticketTicketer: 'KT1AL8we1Bfajn2M7i3gQM5PJEuyD36sXaYb',
          ticketAmount: 2,
          destination: 'KT1SUT2TBFPCknkBxLqM5eJZKoYVY6mB26Fg',
          entrypoint: 'default',
        };
        const prepared = await prepareProvider.transferTicket(params);

        expect(prepared).toEqual({
          opOb: {
            branch: 'test_block_hash',
            contents: [
              {
                kind: 'transfer_ticket',
                fee: '0',
                gas_limit: '1040000',
                storage_limit: '60000',
                source: 'tz1iedjFYksExq8snZK9MNo4AvXHBdXfTsGX',
                ticket_contents: {
                  string: 'foobar',
                },
                ticket_ty: {
                  prim: 'string',
                },
                ticket_ticketer: 'KT1AL8we1Bfajn2M7i3gQM5PJEuyD36sXaYb',
                ticket_amount: '2',
                destination: 'KT1SUT2TBFPCknkBxLqM5eJZKoYVY6mB26Fg',
                entrypoint: 'default',
                counter: '1',
              },
            ],
            protocol: 'test_protocol',
          },
          counter: 0,
        });
      });

      it('should be able to prepare transfer_ticket op with estimates overriden', async () => {
        mockReadProvider.isAccountRevealed.mockResolvedValue(true);

        const params: TransferTicketParams = {
          source: 'tz1iedjFYksExq8snZK9MNo4AvXHBdXfTsGX',
          fee: 804,
          gasLimit: 5009,
          storageLimit: 130,
          ticketContents: { string: 'foobar' },
          ticketTy: { prim: 'string' },
          ticketTicketer: 'KT1AL8we1Bfajn2M7i3gQM5PJEuyD36sXaYb',
          ticketAmount: 2,
          destination: 'KT1SUT2TBFPCknkBxLqM5eJZKoYVY6mB26Fg',
          entrypoint: 'default',
        };
        const prepared = await prepareProvider.transferTicket(params);

        expect(prepared).toEqual({
          opOb: {
            branch: 'test_block_hash',
            contents: [
              {
                kind: 'transfer_ticket',
                fee: '804',
                gas_limit: '5009',
                storage_limit: '130',
                source: 'tz1iedjFYksExq8snZK9MNo4AvXHBdXfTsGX',
                ticket_contents: {
                  string: 'foobar',
                },
                ticket_ty: {
                  prim: 'string',
                },
                ticket_ticketer: 'KT1AL8we1Bfajn2M7i3gQM5PJEuyD36sXaYb',
                ticket_amount: '2',
                destination: 'KT1SUT2TBFPCknkBxLqM5eJZKoYVY6mB26Fg',
                entrypoint: 'default',
                counter: '1',
              },
            ],
            protocol: 'test_protocol',
          },
          counter: 0,
        });
      });
    });

    describe('increasePaidStorage', () => {
      it('should return a prepared increasePaidStorage operation with reveal op', async () => {
        mockReadProvider.isAccountRevealed.mockResolvedValue(false);

        const prepared = await prepareProvider.increasePaidStorage({
          amount: 1,
          destination: 'KT1UiLW7MQCrgaG8pubSJsnpFZzxB2PMs92W',
        });

        expect(prepared).toEqual({
          opOb: {
            branch: 'test_block_hash',
            contents: [
              {
                kind: 'reveal',
                fee: '334',
                public_key: 'test_pub_key',
                proof: undefined,
                source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
                gas_limit: '633',
                storage_limit: '0',
                counter: '1',
              },
              {
                kind: 'increase_paid_storage',
                source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
                fee: '0',
                gas_limit: '1040000',
                storage_limit: '60000',
                amount: '1',
                destination: 'KT1UiLW7MQCrgaG8pubSJsnpFZzxB2PMs92W',
                counter: '2',
              },
            ],
            protocol: 'test_protocol',
          },
          counter: 0,
        });
      });

      it('should be able to prepare increase_paid_storage op without reveal op when estimate is undefined', async () => {
        mockReadProvider.isAccountRevealed.mockResolvedValue(true);

        const prepared = await prepareProvider.increasePaidStorage({
          amount: 1,
          destination: 'KT1UiLW7MQCrgaG8pubSJsnpFZzxB2PMs92W',
        });

        expect(prepared).toEqual({
          opOb: {
            branch: 'test_block_hash',
            contents: [
              {
                kind: 'increase_paid_storage',
                source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
                fee: '0',
                gas_limit: '1040000',
                storage_limit: '60000',
                amount: '1',
                destination: 'KT1UiLW7MQCrgaG8pubSJsnpFZzxB2PMs92W',
                counter: '1',
              },
            ],
            protocol: 'test_protocol',
          },
          counter: 0,
        });
      });
    });

    describe('ballot', () => {
      it('should return a prepared ballot operation', async () => {
        const prepared = await prepareProvider.ballot({
          proposal: 'PtKathmankSpLLDALzWw7CGD2j2MtyveTwboEYokqUCP4a1LxMg',
          ballot: 'yay',
        });

        expect(prepared).toEqual({
          opOb: {
            branch: 'test_block_hash',
            contents: [
              {
                ballot: 'yay',
                kind: 'ballot',
                period: 103,
                proposal: 'PtKathmankSpLLDALzWw7CGD2j2MtyveTwboEYokqUCP4a1LxMg',
                source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
              },
            ],
            protocol: 'test_protocol',
          },
          counter: 0,
        });
      });

      it('should be able to prepare ballot operation with the source overridden', async () => {
        const prepared = await prepareProvider.ballot({
          proposal: 'PtKathmankSpLLDALzWw7CGD2j2MtyveTwboEYokqUCP4a1LxMg',
          ballot: 'yay',
          source: 'test_override_source',
        });

        expect(prepared).toEqual({
          opOb: {
            branch: 'test_block_hash',
            contents: [
              {
                kind: 'ballot',
                period: 103,
                proposal: 'PtKathmankSpLLDALzWw7CGD2j2MtyveTwboEYokqUCP4a1LxMg',
                ballot: 'yay',
                source: 'test_override_source',
              },
            ],
            protocol: 'test_protocol',
          },
          counter: 0,
        });
      });
    });

    describe('proposals', () => {
      it('should return a prepared proposals operation', async () => {
        const prepared = await prepareProvider.proposals({
          proposals: ['PtKathmankSpLLDALzWw7CGD2j2MtyveTwboEYokqUCP4a1LxMg'],
        });

        expect(prepared).toEqual({
          opOb: {
            branch: 'test_block_hash',
            contents: [
              {
                kind: 'proposals',
                period: 103,
                proposals: ['PtKathmankSpLLDALzWw7CGD2j2MtyveTwboEYokqUCP4a1LxMg'],
                source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
              },
            ],
            protocol: 'test_protocol',
          },
          counter: 0,
        });
      });

      it('should be able to prepare proposals operation with the source overridden', async () => {
        const prepared = await prepareProvider.proposals({
          proposals: ['PtKathmankSpLLDALzWw7CGD2j2MtyveTwboEYokqUCP4a1LxMg'],
          source: 'test_override_source',
        });

        expect(prepared).toEqual({
          opOb: {
            branch: 'test_block_hash',
            contents: [
              {
                kind: 'proposals',
                period: 103,
                proposals: ['PtKathmankSpLLDALzWw7CGD2j2MtyveTwboEYokqUCP4a1LxMg'],
                source: 'test_override_source',
              },
            ],
            protocol: 'test_protocol',
          },
          counter: 0,
        });
      });
    });

    describe('smartRollupAddMessages', () => {
      it('should be able to prepare a smartRollupAddMessages operation', async () => {
        mockReadProvider.isAccountRevealed.mockResolvedValue(false);

        const prepared = await prepareProvider.smartRollupAddMessages({
          message: [
            '0000000062010000000b48656c6c6f20776f726c6401bdb6f61e4f12c952f807ae7d3341af5367887dac000000000764656661756c74010000000b48656c6c6f20776f726c6401bdb6f61e4f12c952f807ae7d3341af5367887dac000000000764656661756c74',
          ],
        });

        expect(prepared).toEqual({
          opOb: {
            branch: 'test_block_hash',
            contents: [
              {
                kind: 'reveal',
                fee: '334',
                public_key: 'test_pub_key',
                proof: undefined,
                source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
                gas_limit: '633',
                storage_limit: '0',
                counter: '1',
              },
              {
                kind: 'smart_rollup_add_messages',
                source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
                fee: '0',
                gas_limit: '1040000',
                storage_limit: '60000',
                message: [
                  '0000000062010000000b48656c6c6f20776f726c6401bdb6f61e4f12c952f807ae7d3341af5367887dac000000000764656661756c74010000000b48656c6c6f20776f726c6401bdb6f61e4f12c952f807ae7d3341af5367887dac000000000764656661756c74',
                ],
                counter: '2',
              },
            ],
            protocol: 'test_protocol',
          },
          counter: 0,
        });
      });

      it('should be able to prepare smartRollupAddMessages op without reveal when estimate is undefined', async () => {
        mockReadProvider.isAccountRevealed.mockResolvedValue(true);

        const prepared = await prepareProvider.smartRollupAddMessages({
          message: [
            '0000000062010000000b48656c6c6f20776f726c6401bdb6f61e4f12c952f807ae7d3341af5367887dac000000000764656661756c74010000000b48656c6c6f20776f726c6401bdb6f61e4f12c952f807ae7d3341af5367887dac000000000764656661756c74',
          ],
        });

        expect(prepared).toEqual({
          opOb: {
            branch: 'test_block_hash',
            contents: [
              {
                kind: 'smart_rollup_add_messages',
                source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
                fee: '0',
                gas_limit: '1040000',
                storage_limit: '60000',
                message: [
                  '0000000062010000000b48656c6c6f20776f726c6401bdb6f61e4f12c952f807ae7d3341af5367887dac000000000764656661756c74010000000b48656c6c6f20776f726c6401bdb6f61e4f12c952f807ae7d3341af5367887dac000000000764656661756c74',
                ],
                counter: '1',
              },
            ],
            protocol: 'test_protocol',
          },
          counter: 0,
        });
      });
    });

    describe('batch', () => {
      it('should be able to prepare a batch operation', async () => {
        mockReadProvider.isAccountRevealed.mockResolvedValue(false);

        const prepared = await prepareProvider.batch([
          {
            kind: OpKind.TRANSACTION,
            to: 'KT1Fe71jyjrxFg9ZrYqtvaX7uQjcLo7svE4D',
            amount: 2,
          },
          {
            kind: OpKind.TRANSACTION,
            to: 'tz1QZ6KY7d3BuZDT1d19dUxoQrtFPN2QJ3hn',
            amount: 2,
          },
        ]);

        expect(prepared).toEqual({
          opOb: {
            branch: 'test_block_hash',
            contents: [
              {
                kind: 'reveal',
                fee: '334',
                public_key: 'test_pub_key',
                proof: undefined,
                source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
                gas_limit: '633',
                storage_limit: '0',
                counter: '1',
              },
              {
                kind: 'transaction',
                fee: '0',
                gas_limit: '1040000',
                storage_limit: '60000',
                amount: '2000000',
                destination: 'KT1Fe71jyjrxFg9ZrYqtvaX7uQjcLo7svE4D',
                source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
                counter: '2',
                parameters: undefined,
              },
              {
                kind: 'transaction',
                fee: '0',
                gas_limit: '1040000',
                storage_limit: '60000',
                amount: '2000000',
                destination: 'tz1QZ6KY7d3BuZDT1d19dUxoQrtFPN2QJ3hn',
                source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
                counter: '3',
                parameters: undefined,
              },
            ],
            protocol: 'test_protocol',
          },
          simulation: {
            gasLimitPatchableIndexes: [1, 2],
          },
          counter: 0,
        });
      });

      it('should patch remaining batch operations with 0 gas when reveal and explicit gas exhaust the block budget', async () => {
        mockReadProvider.isAccountRevealed.mockResolvedValue(false);
        mockReadProvider.getProtocolConstants.mockResolvedValue({
          hard_gas_limit_per_operation: new BigNumber('1040000'),
          hard_gas_limit_per_block: new BigNumber('1040000'),
          cost_per_byte: new BigNumber('250'),
          hard_storage_limit_per_operation: new BigNumber('60000'),
          minimal_block_delay: new BigNumber('30'),
          time_between_blocks: [new BigNumber('60'), new BigNumber('40')],
        });

        const prepared = await prepareProvider.batch([
          {
            kind: OpKind.TRANSACTION,
            to: 'KT1Fe71jyjrxFg9ZrYqtvaX7uQjcLo7svE4D',
            amount: 2,
            gasLimit: 1039367,
          },
          {
            kind: OpKind.TRANSACTION,
            to: 'tz1QZ6KY7d3BuZDT1d19dUxoQrtFPN2QJ3hn',
            amount: 2,
          },
        ]);

        expect(prepared.opOb.contents).toEqual([
          expect.objectContaining({
            kind: 'reveal',
            gas_limit: '633',
          }),
          expect.objectContaining({
            kind: 'transaction',
            gas_limit: '1039367',
          }),
          expect.objectContaining({
            kind: 'transaction',
            gas_limit: '0',
          }),
        ]);
      });

      it('should be able to prepare a batch operation', async () => {
        mockReadProvider.isAccountRevealed.mockResolvedValue(true);

        const prepared = await prepareProvider.batch([
          {
            kind: OpKind.TRANSACTION,
            to: 'KT1Fe71jyjrxFg9ZrYqtvaX7uQjcLo7svE4D',
            amount: 2,
          },
          {
            kind: OpKind.TRANSACTION,
            to: 'tz1QZ6KY7d3BuZDT1d19dUxoQrtFPN2QJ3hn',
            amount: 2,
          },
        ]);

        expect(prepared).toEqual({
          opOb: {
            branch: 'test_block_hash',
            contents: [
              {
                kind: 'transaction',
                fee: '0',
                gas_limit: '1040000',
                storage_limit: '60000',
                amount: '2000000',
                destination: 'KT1Fe71jyjrxFg9ZrYqtvaX7uQjcLo7svE4D',
                source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
                counter: '1',
                parameters: undefined,
              },
              {
                kind: 'transaction',
                fee: '0',
                gas_limit: '1040000',
                storage_limit: '60000',
                amount: '2000000',
                destination: 'tz1QZ6KY7d3BuZDT1d19dUxoQrtFPN2QJ3hn',
                source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
                counter: '2',
                parameters: undefined,
              },
            ],
            protocol: 'test_protocol',
          },
          simulation: {
            gasLimitPatchableIndexes: [0, 1],
          },
          counter: 0,
        });
      });

      it('toPreapply should forge, sign forged bytes and return the PreapplyParams object', async () => {
        mockReadProvider.isAccountRevealed.mockResolvedValue(true);
        mockSigner.sign.mockResolvedValue({
          sig: '',
          bytes: '',
          prefixSig:
            'spsig18HJsGY8pVAeHNHE7hURPsFfkGGBuH7cVifwabCAby2iN5R5ckNUqWfPBr8KxwUMJfrug1DZS1fjGzyemWDgukbAeRpwUe',
          sbytes: '',
        });

        const { contents, branch, protocol } = preparedTransactionMock.opOb;

        const result = await prepareProvider.toPreapply(preparedTransactionMock);
        expect(result).toEqual([
          {
            contents,
            branch,
            protocol,
            signature:
              'spsig18HJsGY8pVAeHNHE7hURPsFfkGGBuH7cVifwabCAby2iN5R5ckNUqWfPBr8KxwUMJfrug1DZS1fjGzyemWDgukbAeRpwUe',
          },
        ]);
      });

      it('toForge should return the ForgeParams that can be forged', async () => {
        mockRpcClient.forgeOperations.mockResolvedValue('1234');
        const { contents, branch } = preparedTransactionMock.opOb;

        const result = prepareProvider.toForge(preparedTransactionMock as PreparedOperation);
        expect(result).toEqual({
          contents,
          branch,
        });
        const forged = await prepareProvider.rpc.forgeOperations(result);
        expect(forged).toEqual('1234');
      });
    });

    describe('smartRollupOriginate', () => {
      it('Should prepare smartRollupOriginate without reveal', async () => {
        mockReadProvider.isAccountRevealed.mockResolvedValue(true);

        const prepared = await prepareProvider.smartRollupOriginate({
          pvmKind: PvmKind.WASM2,
          kernel: '123456789',
          parametersType: {
            prim: 'bytes',
          },
        });
        expect(prepared).toEqual({
          opOb: {
            branch: 'test_block_hash',
            contents: [
              {
                kind: 'smart_rollup_originate',
                pvm_kind: 'wasm_2_0_0',
                kernel: '123456789',
                parameters_ty: {
                  prim: 'bytes',
                },
                fee: '0',
                gas_limit: '1040000',
                storage_limit: '60000',
                counter: '1',
                source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
              },
            ],
            protocol: 'test_protocol',
          },
          counter: 0,
        });
      });

      it('Should prepare smartRollupOriginate with reveal', async () => {
        mockReadProvider.isAccountRevealed.mockResolvedValue(false);

        const prepared = await prepareProvider.smartRollupOriginate({
          pvmKind: PvmKind.WASM2,
          kernel: '123456789',
          parametersType: {
            prim: 'bytes',
          },
        });
        expect(prepared).toEqual({
          opOb: {
            branch: 'test_block_hash',
            contents: [
              {
                kind: 'reveal',
                fee: '334',
                public_key: 'test_pub_key',
                source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
                gas_limit: '633',
                storage_limit: '0',
                counter: '1',
              },
              {
                kind: 'smart_rollup_originate',
                pvm_kind: 'wasm_2_0_0',
                kernel: '123456789',
                parameters_ty: {
                  prim: 'bytes',
                },
                fee: '0',
                gas_limit: '1040000',
                storage_limit: '60000',
                counter: '2',
                source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
              },
            ],
            protocol: 'test_protocol',
          },
          counter: 0,
        });
      });
    });

    describe('smartRollupExecuteOutboxMessage', () => {
      it('should be able to prepare smartRollupExecuteOutboxMessage op without reveal', async () => {
        mockReadProvider.isAccountRevealed.mockResolvedValue(true);

        const prepared = await prepareProvider.smartRollupExecuteOutboxMessage({
          rollup: 'sr1J4MBaQqTGNwUqfcUusy3xUmH6HbMK7kYy',
          cementedCommitment: 'src13aUmJ5fEVJJM1qH1n9spuppXVAWc8wmHpTaC81pz5rrZN5e628',
          outputProof:
            '030002268259c7843df9a14e2cd5b4d187d3d603a535c64f0cc3ce3c9a3bdd5ecb3d95268259c7843df9a14e2cd5b4d187d3d603a535c64f0cc3ce3c9a3bdd5ecb3d950005820764757261626c65d07eb5216be3fcfd8317136e559c80d1a5eeb8f7b684c2101e92efb2b1b9c5324603746167c00800000004536f6d650003c004a99c0224241978be1e088cf42eaca4bc53a6266842bcbf0ecad4400abeb2e5820576616c7565810370766d8107627566666572738205696e707574820468656164c00100066c656e677468c00100066f75747075740004820132810a6c6173745f6c6576656cc0040000087a0133810f76616c69646974795f706572696f64c00400013b0082013181086f7574626f7865730028001700090006820432313337820468656164c00100066c656e677468c0010004323133380003810468656164c001008208636f6e74656e7473810130c03a000000360000000031010000000b48656c6c6f20776f726c6401bdb6f61e4f12c952f807ae7d3341af5367887dac000000000764656661756c74066c656e677468c00101c0c619e3af574a846a44f61eb98ae7a0007d1e76039f6729e3e113c2f993dad600c0b7b6d5ebea80e0e4b148815c768de7570b7a5ad617a2bf3a3f989df81be9a224c055b19953c4aa26132da57ef8205c8ab61b518fb6e4c87c5853298042d17c98bbc08bac9f033f9d823c04b4de152892edc0767d0634c51c5d311f46a127f730f6950134810d6d6573736120555f6c696d6974c002a401047761736dd04822a3ddd2900dcb30a958d10818ea3d90407a79f88eab967063bac2452e99c7268259c7843df9a14e2cd5b4d187d3d603a535c64f0cc3ce3c9a3bdd5ecb3d950000085a000000000031010000000b48656c6c6f20776f726c6401bdb6f61e4f12c952f807ae7d3341af5367887dac000000000764656661756c74',
        });

        expect(prepared).toEqual({
          opOb: {
            branch: 'test_block_hash',
            contents: [
              {
                kind: 'smart_rollup_execute_outbox_message',
                source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
                fee: '0',
                gas_limit: '1040000',
                storage_limit: '60000',
                rollup: 'sr1J4MBaQqTGNwUqfcUusy3xUmH6HbMK7kYy',
                cemented_commitment: 'src13aUmJ5fEVJJM1qH1n9spuppXVAWc8wmHpTaC81pz5rrZN5e628',
                output_proof:
                  '030002268259c7843df9a14e2cd5b4d187d3d603a535c64f0cc3ce3c9a3bdd5ecb3d95268259c7843df9a14e2cd5b4d187d3d603a535c64f0cc3ce3c9a3bdd5ecb3d950005820764757261626c65d07eb5216be3fcfd8317136e559c80d1a5eeb8f7b684c2101e92efb2b1b9c5324603746167c00800000004536f6d650003c004a99c0224241978be1e088cf42eaca4bc53a6266842bcbf0ecad4400abeb2e5820576616c7565810370766d8107627566666572738205696e707574820468656164c00100066c656e677468c00100066f75747075740004820132810a6c6173745f6c6576656cc0040000087a0133810f76616c69646974795f706572696f64c00400013b0082013181086f7574626f7865730028001700090006820432313337820468656164c00100066c656e677468c0010004323133380003810468656164c001008208636f6e74656e7473810130c03a000000360000000031010000000b48656c6c6f20776f726c6401bdb6f61e4f12c952f807ae7d3341af5367887dac000000000764656661756c74066c656e677468c00101c0c619e3af574a846a44f61eb98ae7a0007d1e76039f6729e3e113c2f993dad600c0b7b6d5ebea80e0e4b148815c768de7570b7a5ad617a2bf3a3f989df81be9a224c055b19953c4aa26132da57ef8205c8ab61b518fb6e4c87c5853298042d17c98bbc08bac9f033f9d823c04b4de152892edc0767d0634c51c5d311f46a127f730f6950134810d6d6573736120555f6c696d6974c002a401047761736dd04822a3ddd2900dcb30a958d10818ea3d90407a79f88eab967063bac2452e99c7268259c7843df9a14e2cd5b4d187d3d603a535c64f0cc3ce3c9a3bdd5ecb3d950000085a000000000031010000000b48656c6c6f20776f726c6401bdb6f61e4f12c952f807ae7d3341af5367887dac000000000764656661756c74',
                counter: '1',
              },
            ],
            protocol: 'test_protocol',
          },
          counter: 0,
        });
      });

      it('should be able to prepare a smartRollupExecuteOutboxMessage operation with reveal', async () => {
        mockReadProvider.isAccountRevealed.mockResolvedValue(false);

        const prepared = await prepareProvider.smartRollupExecuteOutboxMessage({
          rollup: 'sr1J4MBaQqTGNwUqfcUusy3xUmH6HbMK7kYy',
          cementedCommitment: 'src13aUmJ5fEVJJM1qH1n9spuppXVAWc8wmHpTaC81pz5rrZN5e628',
          outputProof:
            '030002268259c7843df9a14e2cd5b4d187d3d603a535c64f0cc3ce3c9a3bdd5ecb3d95268259c7843df9a14e2cd5b4d187d3d603a535c64f0cc3ce3c9a3bdd5ecb3d950005820764757261626c65d07eb5216be3fcfd8317136e559c80d1a5eeb8f7b684c2101e92efb2b1b9c5324603746167c00800000004536f6d650003c004a99c0224241978be1e088cf42eaca4bc53a6266842bcbf0ecad4400abeb2e5820576616c7565810370766d8107627566666572738205696e707574820468656164c00100066c656e677468c00100066f75747075740004820132810a6c6173745f6c6576656cc0040000087a0133810f76616c69646974795f706572696f64c00400013b0082013181086f7574626f7865730028001700090006820432313337820468656164c00100066c656e677468c0010004323133380003810468656164c001008208636f6e74656e7473810130c03a000000360000000031010000000b48656c6c6f20776f726c6401bdb6f61e4f12c952f807ae7d3341af5367887dac000000000764656661756c74066c656e677468c00101c0c619e3af574a846a44f61eb98ae7a0007d1e76039f6729e3e113c2f993dad600c0b7b6d5ebea80e0e4b148815c768de7570b7a5ad617a2bf3a3f989df81be9a224c055b19953c4aa26132da57ef8205c8ab61b518fb6e4c87c5853298042d17c98bbc08bac9f033f9d823c04b4de152892edc0767d0634c51c5d311f46a127f730f6950134810d6d6573736120555f6c696d6974c002a401047761736dd04822a3ddd2900dcb30a958d10818ea3d90407a79f88eab967063bac2452e99c7268259c7843df9a14e2cd5b4d187d3d603a535c64f0cc3ce3c9a3bdd5ecb3d950000085a000000000031010000000b48656c6c6f20776f726c6401bdb6f61e4f12c952f807ae7d3341af5367887dac000000000764656661756c74',
        });

        expect(prepared).toEqual({
          opOb: {
            branch: 'test_block_hash',
            contents: [
              {
                kind: 'reveal',
                fee: '334',
                public_key: 'test_pub_key',
                source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
                gas_limit: '633',
                storage_limit: '0',
                counter: '1',
              },
              {
                kind: 'smart_rollup_execute_outbox_message',
                source: 'tz1gvF4cD2dDtqitL3ZTraggSR1Mju2BKFEM',
                fee: '0',
                gas_limit: '1040000',
                storage_limit: '60000',
                rollup: 'sr1J4MBaQqTGNwUqfcUusy3xUmH6HbMK7kYy',
                cemented_commitment: 'src13aUmJ5fEVJJM1qH1n9spuppXVAWc8wmHpTaC81pz5rrZN5e628',
                output_proof:
                  '030002268259c7843df9a14e2cd5b4d187d3d603a535c64f0cc3ce3c9a3bdd5ecb3d95268259c7843df9a14e2cd5b4d187d3d603a535c64f0cc3ce3c9a3bdd5ecb3d950005820764757261626c65d07eb5216be3fcfd8317136e559c80d1a5eeb8f7b684c2101e92efb2b1b9c5324603746167c00800000004536f6d650003c004a99c0224241978be1e088cf42eaca4bc53a6266842bcbf0ecad4400abeb2e5820576616c7565810370766d8107627566666572738205696e707574820468656164c00100066c656e677468c00100066f75747075740004820132810a6c6173745f6c6576656cc0040000087a0133810f76616c69646974795f706572696f64c00400013b0082013181086f7574626f7865730028001700090006820432313337820468656164c00100066c656e677468c0010004323133380003810468656164c001008208636f6e74656e7473810130c03a000000360000000031010000000b48656c6c6f20776f726c6401bdb6f61e4f12c952f807ae7d3341af5367887dac000000000764656661756c74066c656e677468c00101c0c619e3af574a846a44f61eb98ae7a0007d1e76039f6729e3e113c2f993dad600c0b7b6d5ebea80e0e4b148815c768de7570b7a5ad617a2bf3a3f989df81be9a224c055b19953c4aa26132da57ef8205c8ab61b518fb6e4c87c5853298042d17c98bbc08bac9f033f9d823c04b4de152892edc0767d0634c51c5d311f46a127f730f6950134810d6d6573736120555f6c696d6974c002a401047761736dd04822a3ddd2900dcb30a958d10818ea3d90407a79f88eab967063bac2452e99c7268259c7843df9a14e2cd5b4d187d3d603a535c64f0cc3ce3c9a3bdd5ecb3d950000085a000000000031010000000b48656c6c6f20776f726c6401bdb6f61e4f12c952f807ae7d3341af5367887dac000000000764656661756c74',
                counter: '2',
              },
            ],
            protocol: 'test_protocol',
          },
          counter: 0,
        });
      });
    });
  });
});

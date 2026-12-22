import { OriginateParams } from '../../src/operations/types';
import { Context, MichelCodecParser, Protocols, InvalidCodeParameter } from '../../src/taquito';

describe('MichelCodec parser', () => {
  const mockRpcClient = {
    getProtocols: vi.fn(),
  };
  const mockGlobalConstantsProvider = {
    getGlobalConstantByHash: vi.fn(),
  };

  mockRpcClient.getProtocols.mockResolvedValue({
    next_protocol: 'PtEdo2ZkT9oKpimTah6x2embF25oss54njMuPzkJTEi5RqfdZFA',
  });

  it('is instantiable', () => {
    expect(new MichelCodecParser(new Context('url'))).toBeInstanceOf(MichelCodecParser);
  });

  describe('getNextProto', () => {
    it('calls getProtocols from the rpc client', async () => {
      const parser = new MichelCodecParser(new Context(mockRpcClient as any));
      const result = await parser['getNextProto']();
      expect(result).toStrictEqual(Protocols.PtEdo2Zk);
    });
  });

  describe('prepareCodeOrigination', () => {
    it('prepares code and init parameters when they are in Michelson', async () => {
      const code = `parameter int; storage (pair int address); code { DUP; };`;
      const init = '(Pair 0 "tz1QZ6KY7d3BuZDT1d19dUxoQrtFPN2QJ3hn")';
      const originateParams: OriginateParams = { code, init };
      const parser = new MichelCodecParser(new Context(mockRpcClient as any));
      const result = await parser.prepareCodeOrigination(originateParams);

      expect(JSON.stringify(result)).toEqual(
        JSON.stringify({
          code: [
            { prim: 'parameter', args: [{ prim: 'int' }] },
            {
              prim: 'storage',
              args: [{ prim: 'pair', args: [{ prim: 'int' }, { prim: 'address' }] }],
            },
            {
              prim: 'code',
              args: [[{ prim: 'DUP' }]],
            },
          ],
          init: {
            prim: 'Pair',
            args: [{ int: '0' }, { string: 'tz1QZ6KY7d3BuZDT1d19dUxoQrtFPN2QJ3hn' }],
          },
        })
      );
    });

    it('prepares code and init parameters when they are in JSON Michelson', async () => {
      const code = [
        { prim: 'parameter', args: [{ prim: 'int' }] },
        { prim: 'storage', args: [{ prim: 'pair', args: [{ prim: 'int' }, { prim: 'address' }] }] },
        {
          prim: 'code',
          args: [[{ prim: 'DUP' }]],
        },
      ];
      const init = {
        prim: 'Pair',
        args: [{ int: '0' }, { string: 'tz1QZ6KY7d3BuZDT1d19dUxoQrtFPN2QJ3hn' }],
      };
      const originateParams: OriginateParams = { code, init };
      const parser = new MichelCodecParser(new Context(mockRpcClient as any));
      const result = await parser.prepareCodeOrigination(originateParams);

      expect(JSON.stringify(result)).toEqual(
        JSON.stringify({
          code: [
            { prim: 'parameter', args: [{ prim: 'int' }] },
            {
              prim: 'storage',
              args: [{ prim: 'pair', args: [{ prim: 'int' }, { prim: 'address' }] }],
            },
            {
              prim: 'code',
              args: [[{ prim: 'DUP' }]],
            },
          ],
          init: {
            prim: 'Pair',
            args: [{ int: '0' }, { string: 'tz1QZ6KY7d3BuZDT1d19dUxoQrtFPN2QJ3hn' }],
          },
        })
      );
    });

    it(`Ensures correct ordering for RPC: 'parameter', 'storage', 'code'`, async () => {
      const code = [
        { prim: 'parameter', args: [{ prim: 'int' }] },
        {
          prim: 'code',
          args: [[{ prim: 'DUP' }]],
        },
        { prim: 'storage', args: [{ prim: 'pair', args: [{ prim: 'int' }, { prim: 'address' }] }] },
      ];
      const init = {
        prim: 'Pair',
        args: [{ int: '0' }, { string: 'tz1QZ6KY7d3BuZDT1d19dUxoQrtFPN2QJ3hn' }],
      };
      const originateParams: OriginateParams = { code, init };
      const parser = new MichelCodecParser(new Context(mockRpcClient as any));
      const result = await parser.prepareCodeOrigination(originateParams);

      expect(JSON.stringify(result)).toEqual(
        JSON.stringify({
          code: [
            { prim: 'parameter', args: [{ prim: 'int' }] },
            {
              prim: 'storage',
              args: [{ prim: 'pair', args: [{ prim: 'int' }, { prim: 'address' }] }],
            },
            {
              prim: 'code',
              args: [[{ prim: 'DUP' }]],
            },
          ],
          init: {
            prim: 'Pair',
            args: [{ int: '0' }, { string: 'tz1QZ6KY7d3BuZDT1d19dUxoQrtFPN2QJ3hn' }],
          },
        })
      );
    });

    it('Throws InvalidMichelsonCode when code is an empty string', async () => {
      const code = ``;
      const init = '(Pair 0 "tz1QZ6KY7d3BuZDT1d19dUxoQrtFPN2QJ3hn")';
      const originateParams: OriginateParams = { code, init };
      const parser = new MichelCodecParser(new Context(mockRpcClient as any));

      try {
        await parser.prepareCodeOrigination(originateParams);
      } catch (err: any) {
        expect(err).toBeInstanceOf(InvalidCodeParameter);
        expect(err.message).toContain('Unable to parse');
      }
    });

    it('encodes None without resolving a constant in the unused option type', async () => {
      const parser = new MichelCodecParser(new Context(mockRpcClient as any));
      const constant = {
        prim: 'constant',
        args: [{ string: 'expruu5BTdW7ajqJ9XPTF3kgcV78pRiaBW3Gq31mgp3WSYjjUBYxre' }],
      };
      const code = [{ prim: 'storage', args: [{ prim: 'option', args: [constant] }] }];
      await expect(parser.prepareCodeOrigination({ code, storage: null })).resolves.toEqual({
        code,
        init: { prim: 'None' },
      });
    });

    it.each([null, ''])('encodes storage when init is %j', async (init) => {
      const code = [
        { prim: 'parameter', args: [{ prim: 'unit' }] },
        { prim: 'storage', args: [{ prim: 'int' }] },
        { prim: 'code', args: [[{ prim: 'CDR' }]] },
      ];
      // The types forbid this, but untyped callers can send it.
      const params = { code, init, storage: 5 } as unknown as OriginateParams;
      const parser = new MichelCodecParser(new Context(mockRpcClient as any));

      await expect(parser.prepareCodeOrigination(params)).resolves.toEqual({
        code,
        init: { int: '5' },
      });
    });

    it('rejects a global constant which expands to a malformed type', async () => {
      const context = new Context(mockRpcClient as any);
      context.globalConstantsProvider = mockGlobalConstantsProvider;
      mockGlobalConstantsProvider.getGlobalConstantByHash.mockResolvedValue({
        prim: 'pair',
        args: [],
      });
      const code = [
        {
          prim: 'storage',
          args: [
            {
              prim: 'constant',
              args: [{ string: 'expruu5BTdW7ajqJ9XPTF3kgcV78pRiaBW3Gq31mgp3WSYjjUBYxre' }],
            },
          ],
        },
      ];
      await expect(
        new MichelCodecParser(context).prepareCodeOrigination({ code, storage: 0 })
      ).rejects.toBeInstanceOf(InvalidCodeParameter);
    });

    it('rejects a global constant which expands to a type a contract cannot store', async () => {
      const context = new Context(mockRpcClient as any);
      context.globalConstantsProvider = mockGlobalConstantsProvider;
      mockGlobalConstantsProvider.getGlobalConstantByHash.mockResolvedValue({
        prim: 'list',
        args: [{ prim: 'operation' }],
      });
      const code = [
        {
          prim: 'storage',
          args: [
            {
              prim: 'constant',
              args: [{ string: 'expruu5BTdW7ajqJ9XPTF3kgcV78pRiaBW3Gq31mgp3WSYjjUBYxre' }],
            },
          ],
        },
      ];
      await expect(
        new MichelCodecParser(context).prepareCodeOrigination({ code, storage: [] })
      ).rejects.toBeInstanceOf(InvalidCodeParameter);
    });

    describe('a set key given as a global constant', () => {
      const code = [
        {
          prim: 'storage',
          args: [
            {
              prim: 'set',
              args: [
                {
                  prim: 'constant',
                  args: [{ string: 'expruu5BTdW7ajqJ9XPTF3kgcV78pRiaBW3Gq31mgp3WSYjjUBYxre' }],
                },
              ],
            },
          ],
        },
      ];
      const parserFor = (expanded: object) => {
        const context = new Context(mockRpcClient as any);
        context.globalConstantsProvider = mockGlobalConstantsProvider;
        mockGlobalConstantsProvider.getGlobalConstantByHash.mockResolvedValue(expanded);
        return new MichelCodecParser(context);
      };

      it('rejects when the constant expands to a type that is not comparable', async () => {
        const parser = parserFor({ prim: 'list', args: [{ prim: 'nat' }] });
        await expect(parser.prepareCodeOrigination({ code, storage: [] })).rejects.toBeInstanceOf(
          InvalidCodeParameter
        );
      });

      it('encodes when the constant expands to a comparable type', async () => {
        const parser = parserFor({ prim: 'pair', args: [{ prim: 'nat' }, { prim: 'string' }] });
        await expect(parser.prepareCodeOrigination({ code, storage: [] })).resolves.toEqual({
          code,
          init: [],
        });
      });
    });

    it.each([0, 10])('expands global constants before encoding storage %i', async (storage) => {
      const context = new Context(mockRpcClient as any);
      mockGlobalConstantsProvider.getGlobalConstantByHash.mockResolvedValue({ prim: 'int' });
      context.globalConstantsProvider = mockGlobalConstantsProvider;
      const parser = new MichelCodecParser(context);

      const code = [
        { prim: 'parameter', args: [{ prim: 'int' }] },
        {
          prim: 'storage',
          args: [
            {
              prim: 'constant',
              args: [{ string: 'expruu5BTdW7ajqJ9XPTF3kgcV78pRiaBW3Gq31mgp3WSYjjUBYxre' }],
            },
          ],
        },
        {
          prim: 'code',
          args: [[{ prim: 'DUP' }]],
        },
      ];

      const result = await parser.prepareCodeOrigination({ code, storage });

      expect(result).toEqual({
        code: [
          { prim: 'parameter', args: [{ prim: 'int' }] },
          {
            prim: 'storage',
            args: [
              {
                prim: 'constant',
                args: [{ string: 'expruu5BTdW7ajqJ9XPTF3kgcV78pRiaBW3Gq31mgp3WSYjjUBYxre' }],
              },
            ],
          },
          {
            prim: 'code',
            args: [[{ prim: 'DUP' }]],
          },
        ],
        init: { int: String(storage) },
      });
    });
  });
});

import {
  abiToScript,
  ContractAbi,
  ContractsLibrary,
  deriveEntrypoints,
  extractContractAbi,
  formatContractAbisModule,
  InvalidScriptFormatError,
  isContractAbi,
} from '../src/taquito-contracts-library';
import { ReadWrapperContractsLibrary } from '../src/read-provider-wrapper';
import { ContractAbstraction } from '@taquito/taquito';
import { entrypoints, entrypoints2 } from './data/contract-entrypoints';
import { script, script2 } from './data/contract-script';
import { ScriptedContracts } from '@taquito/rpc';

describe('Compact type-only ContractAbi tests', () => {
  const contractAddress = 'KT1NGV6nvvedwwjMjCsWY6Vfm6p1q5sMMLDY';
  const contractAddress2 = 'KT1HN6wQquJDFBvRH4Tsbx9SVazK7KzHXZYs';

  it('derives entrypoints matching Octez RPC output for FA1.2 and counter contracts', () => {
    const abi1 = extractContractAbi(script);
    const abi2 = extractContractAbi(script2);

    expect(deriveEntrypoints(abi1.parameter)).toEqual(entrypoints);
    expect(deriveEntrypoints(abi2.parameter)).toEqual(entrypoints2);
  });

  it('handles single-entrypoint, nested or-annotated, and type-annotated parameters', () => {
    expect(deriveEntrypoints({ prim: 'int' })).toEqual({ entrypoints: {} });

    expect(deriveEntrypoints({ prim: 'nat', annots: ['%default'] })).toEqual({ entrypoints: {} });

    expect(deriveEntrypoints({ prim: 'nat', annots: ['%customRoot'] })).toEqual({
      entrypoints: { customRoot: { prim: 'nat' } },
    });

    const nestedWithGroupAnnot = {
      prim: 'or',
      args: [
        {
          prim: 'or',
          annots: ['%admin'],
          args: [
            { prim: 'address', annots: ['%setAdmin', ':admin_addr'] },
            { prim: 'bool', annots: ['%pause'] },
          ],
        },
        { prim: 'unit', annots: ['%default'] },
      ],
    };

    expect(deriveEntrypoints(nestedWithGroupAnnot)).toEqual({
      entrypoints: {
        admin: {
          prim: 'or',
          args: [
            { prim: 'address', annots: ['%setAdmin', ':admin_addr'] },
            { prim: 'bool', annots: ['%pause'] },
          ],
        },
        setAdmin: { prim: 'address', annots: [':admin_addr'] },
        pause: { prim: 'bool' },
        default: { prim: 'unit' },
      },
    });
  });

  it('extracts compact ABI with views and EMIT events while stripping code and storage snapshot', () => {
    const scriptWithViewsAndEvents: ScriptedContracts = {
      code: [
        {
          prim: 'parameter',
          args: [
            {
              prim: 'or',
              args: [
                { prim: 'nat', annots: ['%add'] },
                { prim: 'unit', annots: ['%reset'] },
              ],
            },
          ],
        },
        { prim: 'storage', args: [{ prim: 'nat' }] },
        {
          prim: 'code',
          args: [
            [
              { prim: 'UNPAIR' },
              { prim: 'EMIT', annots: ['%updated'], args: [{ prim: 'nat' }] },
              { prim: 'EMIT', annots: ['%updated'], args: [{ prim: 'nat' }] },
              { prim: 'NIL', args: [{ prim: 'operation' }] },
              { prim: 'PAIR' },
            ],
          ],
        },
        {
          prim: 'view',
          args: [{ string: 'get_value' }, { prim: 'unit' }, { prim: 'nat' }, [{ prim: 'CDR' }]],
        },
      ],
      storage: { int: '999999' },
    };

    const abi = extractContractAbi(scriptWithViewsAndEvents);
    expect(abi).toEqual({
      parameter: {
        prim: 'or',
        args: [
          { prim: 'nat', annots: ['%add'] },
          { prim: 'unit', annots: ['%reset'] },
        ],
      },
      storage: { prim: 'nat' },
      views: [
        {
          name: 'get_value',
          parameter: { prim: 'unit' },
          returnType: { prim: 'nat' },
        },
      ],
      events: [
        {
          tag: '%updated',
          type: { prim: 'nat' },
        },
      ],
    });

    const reconstructed = abiToScript(abi);
    const lib = new ContractsLibrary();
    lib.addContractAbi({ [contractAddress]: abi });
    const stored = lib.getContract(contractAddress);
    expect(stored.script).toEqual(reconstructed);
    expect(stored.entrypoints).toEqual({
      entrypoints: {
        add: { prim: 'nat' },
        reset: { prim: 'unit' },
      },
    });
  });

  it('produces a fully functional ContractAbstraction from compact ABI with zero RPC calls for script/entrypoints', async () => {
    const abi = extractContractAbi(script);
    const lib = new ContractsLibrary();
    lib.addContract({
      [contractAddress]: abi,
      [contractAddress2]: { abi: extractContractAbi(script2) },
    });

    const mockReadProvider = {
      getScript: vi.fn(),
      getEntrypoints: vi.fn(),
      getStorage: vi.fn().mockResolvedValue({ int: '42' }),
    };

    const wrapper = new ReadWrapperContractsLibrary(mockReadProvider as any, lib);
    const resolvedScript = await wrapper.getScript(contractAddress, 'head');
    const resolvedEntrypoints = await wrapper.getEntrypoints(contractAddress);

    expect(mockReadProvider.getScript).not.toHaveBeenCalled();
    expect(mockReadProvider.getEntrypoints).not.toHaveBeenCalled();

    const mockProvider: any = {};
    const mockStorageProvider: any = { getStorage: vi.fn() };
    const mockRpc: any = {};

    const contract = new ContractAbstraction(
      contractAddress,
      resolvedScript,
      mockProvider,
      mockStorageProvider,
      resolvedEntrypoints,
      mockRpc,
      wrapper
    );

    const legacyContract = new ContractAbstraction(
      contractAddress,
      script,
      mockProvider,
      mockStorageProvider,
      entrypoints,
      mockRpc,
      wrapper
    );

    expect(Object.keys(contract.methodsObject).sort()).toEqual(
      Object.keys(legacyContract.methodsObject).sort()
    );
    expect(Object.keys(contract.views).sort()).toEqual(Object.keys(legacyContract.views).sort());
    expect(contract.schema.generateSchema()).toEqual(legacyContract.schema.generateSchema());
    expect(contract.parameterSchema.generateSchema()).toEqual(
      legacyContract.parameterSchema.generateSchema()
    );

    // Verify dramatic bundle-size reduction compared to raw script + entrypoints
    const legacyBytes = Buffer.byteLength(JSON.stringify({ script, entrypoints }), 'utf8');
    const compactBytes = Buffer.byteLength(JSON.stringify(abi), 'utf8');
    expect(compactBytes).toBeLessThan(legacyBytes * 0.15);
  });

  it('validates invalid ABI entries and formats TS/JSON modules', () => {
    expect(isContractAbi({ parameter: { prim: 'unit' }, storage: { prim: 'int' } })).toBe(true);
    expect(isContractAbi({ parameter: { prim: 'unit' } })).toBe(false);

    const lib = new ContractsLibrary();
    expect(() =>
      lib.addContract({
        [contractAddress]: { abi: { parameter: { prim: 'unit' } } as unknown as ContractAbi },
      })
    ).toThrow(InvalidScriptFormatError);

    const abi: ContractAbi = extractContractAbi(script2);
    const tsOut = formatContractAbisModule({ [contractAddress2]: abi }, 'ts');
    const jsonOut = formatContractAbisModule({ [contractAddress2]: abi }, 'json');
    expect(tsOut).toContain(`import type { ContractsAbiData } from '@taquito/contracts-library';`);
    expect(tsOut).toContain(contractAddress2);
    expect(JSON.parse(jsonOut)).toEqual({ [contractAddress2]: abi });
  });

  it('fetches historical storage when reading an ABI-backed contract at a non-head block', async () => {
    const abi = extractContractAbi(script2);
    const contractsLibrary = new ContractsLibrary();
    contractsLibrary.addContractAbi({ [contractAddress2]: abi });

    const historicalStorage = { int: '42' };
    const mockReadProvider = {
      getScript: vi.fn(),
      getEntrypoints: vi.fn(),
      getStorage: vi.fn().mockResolvedValue(historicalStorage),
    } as any;

    const wrapper = new ReadWrapperContractsLibrary(mockReadProvider, contractsLibrary);

    const headScript = await wrapper.getScript(contractAddress2, 'head');
    expect(headScript.storage).toEqual({ prim: 'Unit' });
    expect(mockReadProvider.getStorage).not.toHaveBeenCalled();

    const historicalScript = await wrapper.getScript(contractAddress2, 123456);
    expect(historicalScript.storage).toEqual(historicalStorage);
    expect(mockReadProvider.getStorage).toHaveBeenCalledWith(contractAddress2, 123456);
    expect(mockReadProvider.getScript).not.toHaveBeenCalled();
  });

  it('preserves explicit root %default on an or parameter and prototype-colliding entrypoint names', () => {
    const paramWithRootDefault = {
      prim: 'or',
      annots: ['%default'],
      args: [
        { prim: 'int', annots: ['%toString'] },
        { prim: 'nat', annots: ['%constructor'] },
      ],
    };

    const { entrypoints } = deriveEntrypoints(paramWithRootDefault);
    expect(Object.keys(entrypoints).sort()).toEqual(['constructor', 'default', 'toString']);
    expect(entrypoints.default).toEqual({
      prim: 'or',
      args: [
        { prim: 'int', annots: ['%toString'] },
        { prim: 'nat', annots: ['%constructor'] },
      ],
    });
    expect(entrypoints.toString).toEqual({ prim: 'int' });
    expect(entrypoints.constructor).toEqual({ prim: 'nat' });
  });

  it('stores %__proto__ as an own enumerable entrypoint without mutating prototype', () => {
    const paramWithProto = {
      prim: 'or',
      args: [
        { prim: 'int', annots: ['%__proto__'] },
        { prim: 'unit', annots: ['%ping'] },
      ],
    };
    const { entrypoints } = deriveEntrypoints(paramWithProto);
    expect(Object.prototype.hasOwnProperty.call(entrypoints, '__proto__')).toBe(true);
    expect(Object.keys(entrypoints).sort()).toEqual(['__proto__', 'ping']);
    expect(entrypoints['__proto__']).toEqual({ prim: 'int' });
  });

  it('rejects storage or parameter snapshots without a Michelson prim in isContractAbi', () => {
    expect(isContractAbi({ parameter: { prim: 'unit' }, storage: { int: '42' } })).toBe(false);
    expect(isContractAbi({ parameter: { string: 'bad' }, storage: { prim: 'nat' } })).toBe(false);
    expect(isContractAbi({ parameter: { prim: 'unit' }, storage: { prim: 'nat' } })).toBe(true);
  });
});

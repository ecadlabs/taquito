import BigNumber from 'bignumber.js';
import { TezosToolkit } from '@taquito/taquito';
import { InvalidScriptFormatError } from '../src/errors';
import {
  ContractEntry,
  ContractsLibrary,
  extractContractAbi,
  VERSION,
} from '../src/taquito-contracts-library';
import { entrypoints, entrypoints2 } from './data/contract-entrypoints';
import { script, script2 } from './data/contract-script';
import { InvalidAddressError } from '@taquito/core';

describe('ContractsLibrary tests', () => {
  it('ContractsLibrary is instantiable', () => {
    expect(new ContractsLibrary()).toBeInstanceOf(ContractsLibrary);
  });

  it('get VERSION for ContractsLibrary', () => {
    expect(VERSION).toEqual({
      commitHash: expect.any(String),
      version: expect.any(String),
    });
  });

  it('adds one contract to the library', () => {
    const contractAddress = 'KT1NGV6nvvedwwjMjCsWY6Vfm6p1q5sMMLDY';
    const contractLib = new ContractsLibrary();

    contractLib.addContract({
      [contractAddress]: {
        script,
        entrypoints,
      },
    });
    const contractData = contractLib.getContract(contractAddress);

    expect(contractData.entrypoints).toEqual(entrypoints);
    expect(contractData.script).toEqual(script);
  });

  it('adds two contracts to the library', () => {
    const contractAddress = 'KT1NGV6nvvedwwjMjCsWY6Vfm6p1q5sMMLDY';
    const contractAddress2 = 'KT1HN6wQquJDFBvRH4Tsbx9SVazK7KzHXZYs';

    const contractLib = new ContractsLibrary();

    contractLib.addContract({
      [contractAddress]: {
        script,
        entrypoints,
      },
      [contractAddress2]: {
        script: script2,
        entrypoints: entrypoints2,
      },
    });
    const contractData = contractLib.getContract(contractAddress);
    const contractData2 = contractLib.getContract(contractAddress2);

    expect(contractData.entrypoints).toEqual(entrypoints);
    expect(contractData.script).toEqual(script);
    expect(contractData2.entrypoints).toEqual(entrypoints2);
    expect(contractData2.script).toEqual(script2);
  });

  it('replaces a contract entry in the library', () => {
    const contractAddress = 'KT1NGV6nvvedwwjMjCsWY6Vfm6p1q5sMMLDY';

    const contractLib = new ContractsLibrary();

    contractLib.addContract({
      [contractAddress]: {
        script,
        entrypoints,
      },
    });

    contractLib.addContract({
      [contractAddress]: {
        script: script2,
        entrypoints: entrypoints2,
      },
    });
    const contractData = contractLib.getContract(contractAddress);

    expect(contractData.entrypoints).toEqual(entrypoints2);
    expect(contractData.script).toEqual(script2);
  });

  it('returns undefined when querying a contract address that is not in the library', () => {
    const contractAdress = 'KT1NGV6nvvedwwjMjCsWY6Vfm6p1q5sMMLDY';
    const contractLib = new ContractsLibrary();

    expect(contractLib.getContract(contractAdress)).toBeUndefined();
  });

  it('throw an InvalidAddress error if the contract address is invalid', () => {
    const contractAddress = 'KTinvalid';
    const contractLib = new ContractsLibrary();
    expect(() =>
      contractLib.addContract({
        [contractAddress]: {
          script,
          entrypoints,
        },
      })
    ).toThrow(InvalidAddressError);
    expect(() =>
      contractLib.addContract({
        [contractAddress]: {
          script,
          entrypoints,
        },
      })
    ).toThrow(
      expect.objectContaining({
        message: expect.stringContaining(`Invalid address "KTinvalid"`),
      })
    );
  });

  it('do not throw an InvalidAddress error if the contract address is valid', () => {
    const contractAddress = 'KT1NGV6nvvedwwjMjCsWY6Vfm6p1q5sMMLDY';
    const contractLib = new ContractsLibrary();

    contractLib.addContract({
      [contractAddress]: {
        script,
        entrypoints,
      },
    });
    const contractData = contractLib.getContract(contractAddress);
    expect(contractData.entrypoints).toEqual(entrypoints);
    expect(contractData.script).toEqual(script);
  });

  it('throw an InvalidScriptFormatError error if the script format is invalid', () => {
    const contractAddress = 'KT1NGV6nvvedwwjMjCsWY6Vfm6p1q5sMMLDY';
    const contractLib = new ContractsLibrary();
    const script: any = 'invalid';

    expect(script.code).toBeUndefined();

    expect(() =>
      contractLib.addContract({
        [contractAddress]: {
          script,
          entrypoints,
        },
      })
    ).toThrow(InvalidScriptFormatError);
    expect(() =>
      contractLib.addContract({
        [contractAddress]: {
          script,
          entrypoints,
        },
      })
    ).toThrow(
      expect.objectContaining({
        message: expect.stringContaining('Invalid script format'),
      })
    );
  });
});

describe.each(['contract', 'wallet'] as const)('registered %s reads', (api) => {
  const address = 'KT1NGV6nvvedwwjMjCsWY6Vfm6p1q5sMMLDY';

  function setup(entry: ContractEntry = { script: script2, entrypoints: entrypoints2 }) {
    const toolkit = new TezosToolkit('https://rpc.invalid');
    const library = new ContractsLibrary();
    library.addContract({ [address]: entry });
    toolkit.addExtension(library);
    const getContract = vi.spyOn(toolkit.rpc, 'getContract');
    const getStorage = vi.spyOn(toolkit.rpc, 'getStorage');
    const getEntrypoints = vi.spyOn(toolkit.rpc, 'getEntrypoints').mockResolvedValue(entrypoints2);
    const at = () =>
      api === 'contract' ? toolkit.contract.at(address) : toolkit.wallet.at(address);
    const atExactBlock = (level: number) =>
      api === 'contract'
        ? toolkit.contract.atExactBlock(address, undefined, level)
        : toolkit.wallet.atExactBlock(address, undefined, level);
    return { at, atExactBlock, getContract, getStorage, getEntrypoints };
  }

  it('reads current storage without downloading the script again', async () => {
    const { at, getContract, getStorage, getEntrypoints } = setup();
    getContract.mockRejectedValue(new Error('unexpected script lookup'));
    getStorage.mockResolvedValueOnce({ int: '21' }).mockResolvedValueOnce({ int: '22' });
    const contract = await at();
    expect(String(await contract.storage())).toBe('21');
    expect(String(await contract.storage())).toBe('22');
    expect(getContract).not.toHaveBeenCalled();
    expect(getEntrypoints).not.toHaveBeenCalled();
    expect(getStorage).toHaveBeenCalledWith(address, { block: 'head' });
  });

  it('keeps the script and storage from each requested block together', async () => {
    const { atExactBlock, getContract, getStorage, getEntrypoints } = setup();
    for (const [level, int] of [
      [1234, '41'],
      [1235, '52'],
    ] as const) {
      getContract.mockResolvedValueOnce({
        balance: new BigNumber(0),
        script: { ...script2, storage: { int } },
      });
      const contract = await atExactBlock(level);
      expect(String(await contract.storage())).toBe(int);
      expect(String(await contract.storage())).toBe(int);
      expect(getContract).toHaveBeenLastCalledWith(address, { block: String(level) });
      expect(getEntrypoints).toHaveBeenLastCalledWith(address, { block: String(level) });
    }
    expect(getContract).toHaveBeenCalledTimes(2);
    expect(getStorage).not.toHaveBeenCalled();
  });

  it('keeps the registered types of an ABI and reads its storage at the requested block', async () => {
    const { atExactBlock, getContract, getStorage, getEntrypoints } = setup(
      extractContractAbi(script2)
    );
    getContract.mockRejectedValue(new Error('unexpected script lookup'));
    getStorage.mockResolvedValue({ int: '63' });
    const contract = await atExactBlock(1234);
    expect(String(await contract.storage())).toBe('63');
    expect(String(await contract.storage())).toBe('63');
    expect(getStorage).toHaveBeenCalledExactlyOnceWith(address, { block: '1234' });
    expect(getEntrypoints).toHaveBeenCalledExactlyOnceWith(address, { block: '1234' });
    expect(getContract).not.toHaveBeenCalled();
  });

  it('propagates a missing block without falling back to head', async () => {
    const { atExactBlock, getContract } = setup();
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response('before origination', { status: 404 }));
    try {
      await expect(atExactBlock(1200)).rejects.toMatchObject({ status: 404 });
      expect(getContract).toHaveBeenCalledTimes(1);
      expect(getContract).toHaveBeenCalledWith(address, { block: '1200' });
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      fetch.mockRestore();
    }
  });
});

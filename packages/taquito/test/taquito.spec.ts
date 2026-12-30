import { TezosToolkit, SetProviderOptions, Wallet, MichelCodecPacker } from '../src/taquito';
import { RpcTzProvider } from '../src/tz/rpc-tz-provider';
import { RpcContractProvider } from '../src/contract/rpc-contract-provider';
import { PrepareProvider } from '../src/prepare/prepare-provider';
import { PollingSubscribeProvider } from '../src/subscribe/polling-subcribe-provider';
import { NoopSigner } from '../src/signer/noop';
import { RpcClient } from '@taquito/rpc';
import { RPCEstimateProvider } from '../src/estimate/rpc-estimate-provider';
import { OperationFactory } from '../src/wallet/operation-factory';
import { NoopGlobalConstantsProvider } from '../src/global-constants/noop-global-constants-provider';
import { TaquitoLocalForger } from '../src/forger/taquito-local-forger';
import { RpcInjector } from '../src/taquito';

describe('TezosToolkit test', () => {
  let mockRpcClient: any;
  let toolkit: TezosToolkit;

  beforeEach(() => {
    mockRpcClient = {
      getBlock: vi.fn(),
      getScript: vi.fn(),
      getManagerKey: vi.fn(),
      getStorage: vi.fn(),
      getBlockHeader: vi.fn(),
      getBlockMetadata: vi.fn(),
      getContract: vi.fn(),
      forgeOperations: vi.fn(),
      injectOperation: vi.fn(),
      preapplyOperations: vi.fn(),
    };

    mockRpcClient.getContract.mockResolvedValue({ counter: 0 });
    mockRpcClient.getBlockHeader.mockResolvedValue({ hash: 'test' });
    mockRpcClient.preapplyOperations.mockResolvedValue([]);
    mockRpcClient.getBlockMetadata.mockResolvedValue({ next_protocol: 'test_proto' });

    // Required for operations confirmation polling
    mockRpcClient.getBlock.mockResolvedValue({
      operations: [[{ hash: 'test' }], [], [], []],
      header: {
        level: 0,
      },
    });

    mockRpcClient.getManagerKey.mockResolvedValue('test');
    toolkit = new TezosToolkit(mockRpcClient);
  });

  it('the default providers are set on the TezosToolkit at instantiation', () => {
    const tezos = new TezosToolkit('rpc');
    expect(tezos.globalConstants).toBeInstanceOf(NoopGlobalConstantsProvider);
    expect(tezos.contract).toBeInstanceOf(RpcContractProvider);
    expect(tezos.estimate).toBeInstanceOf(RPCEstimateProvider);
    expect(tezos.operation).toBeInstanceOf(OperationFactory);
    expect(tezos.signer).toBeInstanceOf(NoopSigner);
    expect(tezos.stream).toBeInstanceOf(PollingSubscribeProvider);
    expect(tezos.tz).toBeInstanceOf(RpcTzProvider);
    expect(tezos.wallet).toBeInstanceOf(Wallet);
    expect(tezos.prepare).toBeInstanceOf(PrepareProvider);
  });

  it('setProvider with string should create rpc provider', () => {
    toolkit.setProvider({ rpc: 'test' });
    expect(toolkit.tz).toBeInstanceOf(RpcTzProvider);
    expect(toolkit.contract).toBeInstanceOf(RpcContractProvider);
  });

  const providerKey: (keyof SetProviderOptions)[] = [
    'signer',
    'rpc',
    'stream',
    'protocol',
    'config',
    'forger',
    'wallet',
    'packer',
    'globalConstantsProvider',
    'readProvider',
    'injectorProvider',
  ];
  providerKey
    .filter((x) => x !== 'rpc')
    .forEach((key) => {
      it(`setting ${key} provider should not override the rpc provider`, () => {
        toolkit = new TezosToolkit('rpc');
        expect(toolkit.rpc).toBeInstanceOf(RpcClient);
        toolkit.setProvider({ rpc: 'test' });
        expect(toolkit.rpc.getRpcUrl()).toEqual('test');
        toolkit.setProvider({ [key]: 'test' as any });
        expect(toolkit.rpc.getRpcUrl()).toEqual('test');
      });
    });

  providerKey
    .filter((x) => x !== 'signer')
    .forEach((key) => {
      it(`setting ${key} provider should not override the signer provider`, () => {
        expect(toolkit.signer).toBeInstanceOf(NoopSigner);
        toolkit.setProvider({ signer: 'test' as any });
        const instance = toolkit.signer;
        expect(instance).toEqual('test');
        toolkit.setProvider({ [key]: 'test' as any });
        expect(toolkit.signer).toEqual(instance);
      });
    });

  providerKey
    .filter((x) => x !== 'stream')
    .forEach((key) => {
      it(`setting ${key} provider should not override the stream provider`, () => {
        expect(toolkit.stream).toBeInstanceOf(PollingSubscribeProvider);
        toolkit.setProvider({ stream: 'test' as any });
        const instance = toolkit.stream;
        expect(instance).toBeInstanceOf(PollingSubscribeProvider);
        toolkit.setProvider({ [key]: 'test' as any });
        expect(toolkit.stream).toEqual(instance);
      });
    });

  providerKey
    .filter((x) => x !== 'packer')
    .forEach((key) => {
      it(`setting ${key} provider should not override the packer provider`, () => {
        expect(toolkit['_context'].packer).toBeInstanceOf(MichelCodecPacker);
        toolkit.setProvider({ packer: 'test' as any });
        const instance = toolkit['_context'].packer;
        expect(instance).toEqual('test');
        toolkit.setProvider({ [key]: 'test' as any });
        expect(toolkit['_context'].packer).toEqual(instance);
      });
    });

  providerKey
    .filter((x) => x !== 'globalConstantsProvider')
    .forEach((key) => {
      it(`setting ${key} provider should not override the globalConstantsProvider`, () => {
        expect(toolkit.globalConstants).toBeInstanceOf(NoopGlobalConstantsProvider);
        toolkit.setProvider({ globalConstantsProvider: 'test' as any });
        const instance = toolkit.globalConstants;
        expect(instance).toEqual('test');
        toolkit.setProvider({ [key]: 'test' as any });
        expect(toolkit.globalConstants).toEqual(instance);
      });
    });

  providerKey.forEach((key) => {
    it(`setting ${key} provider should not override the forger provider`, () => {
      expect(toolkit['_context'].forger).toBeInstanceOf(TaquitoLocalForger);
      toolkit.setProvider({ forger: 'test' as any });
      const instance = toolkit['_context'].forger;
      expect(instance).toEqual('test');
      toolkit.setProvider({ [key]: 'test' as any });
      expect(toolkit['_context'].forger).toEqual(instance);
    });
  });

  providerKey.forEach((key) => {
    it(`setting ${key} provider should not override the injector provider`, () => {
      expect(toolkit['_context'].injector).toBeInstanceOf(RpcInjector);
      toolkit.setProvider({ injectorProvider: 'test' as any });
      const instance = toolkit['_context'].injector;
      expect(instance).toEqual('test');
      toolkit.setProvider({ [key]: 'test' as any });
      expect(toolkit['_context'].injector).toEqual(instance);
    });
  });

  it('getVersionInfo returns well formed response', () => {
    const versionInfo = toolkit.getVersionInfo();
    expect(versionInfo.commitHash).toBeTruthy();
    expect(versionInfo.version).toBeTruthy();
  });

  it('setProvider allows to change configurations for the confirmation methods', () => {
    // There is default config set on the context class:
    expect(toolkit['_context'].config.confirmationPollingTimeoutSecond).toEqual(180);
    expect(toolkit['_context'].config.defaultConfirmationCount).toEqual(1);

    // can customize one of the config: confirmationPollingTimeoutSecond
    toolkit.setProvider({ config: { confirmationPollingTimeoutSecond: 2 } });
    expect(toolkit['_context'].config.confirmationPollingTimeoutSecond).toEqual(2);
    expect(toolkit['_context'].config.defaultConfirmationCount).toEqual(1);

    // can customize another config: confirmationPollingIntervalSecond
    // confirmationPollingTimeoutSecond should remain to 2 as set precedently
    toolkit.setProvider({ config: { defaultConfirmationCount: 40 } });
    expect(toolkit['_context'].config.confirmationPollingTimeoutSecond).toEqual(2);
    expect(toolkit['_context'].config.defaultConfirmationCount).toEqual(40);
  });
});

describe('@taquito/taquito error exports', () => {
  it('exports the confirmation errors a caller can catch', async () => {
    const taquito = await import('../src/taquito');
    expect(new taquito.ConfirmationTimeoutError('timed out')).toBeInstanceOf(Error);
    expect(taquito.OperationReorgError).toBeTypeOf('function');
  });
});

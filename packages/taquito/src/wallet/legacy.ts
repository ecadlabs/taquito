import { signOperation } from '../operations/sign-operation';
import { Context } from '../context';
import { attachKind, OpKind } from '../operations/types';
import {
  WalletDelegateParams,
  WalletSmartRollupAddMessagesParams,
  WalletSmartRollupOriginateParams,
  WalletSmartRollupExecuteOutboxMessageParams,
  WalletIncreasePaidStorageParams,
  WalletOriginateParams,
  WalletProvider,
  WalletTransferParams,
  WalletStakeParams,
  WalletUnstakeParams,
  WalletFinalizeUnstakeParams,
  WalletTransferTicketParams,
  WalletRegisterGlobalConstantParams,
} from './interface';
import { WalletParamsWithKind } from './wallet';

export class LegacyWalletProvider implements WalletProvider {
  constructor(private context: Context) {}

  async getPKH(): Promise<string> {
    return this.context.signer.publicKeyHash();
  }

  async getPK(): Promise<string> {
    return this.context.signer.publicKey();
  }

  async mapTransferParamsToWalletParams(params: () => Promise<WalletTransferParams>) {
    return attachKind(await params(), OpKind.TRANSACTION);
  }

  async mapStakeParamsToWalletParams(params: () => Promise<WalletStakeParams>) {
    return attachKind(await params(), OpKind.TRANSACTION);
  }

  async mapUnstakeParamsToWalletParams(params: () => Promise<WalletUnstakeParams>) {
    return attachKind(await params(), OpKind.TRANSACTION);
  }

  async mapFinalizeUnstakeParamsToWalletParams(params: () => Promise<WalletFinalizeUnstakeParams>) {
    return attachKind(await params(), OpKind.TRANSACTION);
  }

  async mapOriginateParamsToWalletParams(params: () => Promise<WalletOriginateParams>) {
    return attachKind(await params(), OpKind.ORIGINATION);
  }

  async mapDelegateParamsToWalletParams(params: () => Promise<WalletDelegateParams>) {
    return attachKind(await params(), OpKind.DELEGATION);
  }

  async mapIncreasePaidStorageWalletParams(params: () => Promise<WalletIncreasePaidStorageParams>) {
    return attachKind(await params(), OpKind.INCREASE_PAID_STORAGE);
  }

  async mapTransferTicketParamsToWalletParams(params: () => Promise<WalletTransferTicketParams>) {
    return attachKind(await params(), OpKind.TRANSFER_TICKET);
  }

  async mapRegisterGlobalConstantParamsToWalletParams(
    params: () => Promise<WalletRegisterGlobalConstantParams>
  ) {
    return attachKind(await params(), OpKind.REGISTER_GLOBAL_CONSTANT);
  }

  async mapSmartRollupAddMessagesParamsToWalletParams(
    params: () => Promise<WalletSmartRollupAddMessagesParams>
  ) {
    return attachKind(await params(), OpKind.SMART_ROLLUP_ADD_MESSAGES);
  }

  async mapSmartRollupOriginateParamsToWalletParams(
    params: () => Promise<WalletSmartRollupOriginateParams>
  ) {
    return attachKind(await params(), OpKind.SMART_ROLLUP_ORIGINATE);
  }

  async mapSmartRollupExecuteOutboxMessageParamsToWalletParams(
    params: () => Promise<WalletSmartRollupExecuteOutboxMessageParams>
  ) {
    return attachKind(await params(), OpKind.SMART_ROLLUP_EXECUTE_OUTBOX_MESSAGE);
  }

  async sendOperations(params: WalletParamsWithKind[]) {
    const op = await this.context.batch.batch(params as any).send();
    return op.hash;
  }

  async sign(bytes: string, watermark?: Uint8Array) {
    const { prefixSig } =
      watermark?.length === 1 && watermark[0] === 3
        ? await signOperation(this.context, bytes)
        : await this.context.signer.sign(bytes, watermark);
    return prefixSig;
  }
}

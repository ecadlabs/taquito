/**
 * @packageDocumentation
 * @module @taquito/wallet-requests
 */
export { VERSION } from './version';
export {
  isPartialTezosOperation,
  sanitizePartialTezosOperations,
  type WalletPartialTezosOperation,
  type ValidatedWalletPartialTezosOperation,
} from './operations';
export {
  packMessageText,
  inspectSignPayload,
  inspectSignPayloadByPrefix,
  type SignPayloadInspection,
  type SignPayloadSigningType,
} from './sign-payload';

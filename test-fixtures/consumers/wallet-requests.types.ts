import {
  inspectSignPayload,
  inspectSignPayloadByPrefix,
  isPartialTezosOperation,
  sanitizePartialTezosOperations,
  type SignPayloadInspection,
  type ValidatedWalletPartialTezosOperation,
  type WalletPartialTezosOperation,
} from '@taquito/wallet-requests';
import { SigningType } from '@taquito/beacon-wallet/types';
import { OpKind } from '@taquito/rpc';

// Beacon's SigningType values are accepted without a cast.
const preview: SignPayloadInspection = inspectSignPayload('050007', SigningType.MICHELINE);
if (preview.valid && preview.kind === 'signed_message_text') {
  const text: string | undefined = preview.decodedText;
  void text;
}

const requested: unknown[] = [{ kind: 'delegation' }];
const operations: WalletPartialTezosOperation[] = sanitizePartialTezosOperations(requested);
const validated: ValidatedWalletPartialTezosOperation[] = requested.filter(isPartialTezosOperation);
for (const operation of validated) {
  if (operation.kind === OpKind.TRANSACTION) {
    const amount: string = operation.amount;
    void amount;
  }
}

const delegation: WalletPartialTezosOperation = { kind: OpKind.DELEGATION };
// @ts-expect-error the wallet owns the fee
const withFee: WalletPartialTezosOperation = { kind: OpKind.DELEGATION, fee: '1' };
// @ts-expect-error an unvalidated operation is not marked as validated
const unchecked: ValidatedWalletPartialTezosOperation = delegation;
// @ts-expect-error signing types are raw, operation or micheline
inspectSignPayload('00', 'text');
// @ts-expect-error a request without a signing type goes to inspectSignPayloadByPrefix
inspectSignPayload('050007');
const byPrefix: SignPayloadInspection = inspectSignPayloadByPrefix('050007');
void [operations, withFee, unchecked, byPrefix];

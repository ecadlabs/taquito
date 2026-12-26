# Taquito wallet request checks

`@taquito/wallet-requests` is for wallets that receive operation and signing requests from dApps, for example over Beacon or WalletConnect. It depends on `@taquito/michel-codec` and uses types from `@taquito/rpc`. It does not depend on Beacon or on the Taquito toolkit.

```sh
npm install @taquito/wallet-requests
```

## Operation requests

```typescript
import { isPartialTezosOperation, sanitizePartialTezosOperations } from '@taquito/wallet-requests';

// Reject a request that carries anything the wallet would drop, such as a dApp-supplied fee
const exact = request.operationDetails.every(isPartialTezosOperation);

// Or copy only the supported fields. Throws with the index of an unsupported operation.
const operations = sanitizePartialTezosOperations(request.operationDetails);
```

Both drop or reject `source`, `fee`, `counter` and unknown properties. The checks are structural. They do not check addresses, keys, proofs or fees.

## Sign requests

```typescript
import { inspectSignPayload, packMessageText } from '@taquito/wallet-requests';

const preview = inspectSignPayload(request.payload, request.signingType);
if (preview.valid && preview.kind === 'signed_message_text') {
  // Show preview.decodedText to the user
}

const payload = packMessageText('Tezos Signed Message: example.org 2026-12-03T10:00:00Z Log in');
```

`inspectSignPayload` applies the signing-type rules of Beacon's `WalletClient` first, so a request that `WalletClient` rejects is never valid here. That includes a request without a signing type. For a payload that has no signing type by design, such as a WalletConnect `tezos_sign` request, use `inspectSignPayloadByPrefix(payload)`.

See the [Wallet request checks](https://taquito.io/docs/wallet_requests) guide for details and limits.

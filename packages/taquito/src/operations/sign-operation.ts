import { localForger } from '@taquito/local-forging';
import type { OperationContents } from '@taquito/rpc';
import type { Context } from '../context';
import { FeeLimitExceededError, InvalidEstimateValueError, InvalidFeeLimitError } from './errors';

export function assertOperationFees(contents: OperationContents[], maxFeeMutez?: number) {
  for (const content of contents) {
    if (!('fee' in content)) {
      if ('counter' in content) {
        throw new InvalidEstimateValueError('A manager operation requires a fee.');
      }
      continue;
    }
    const { fee } = content;
    if (typeof fee !== 'string' || !/^\d+$/.test(fee)) {
      throw new InvalidEstimateValueError('Operation fees must be decimal strings of whole mutez.');
    }
    if (maxFeeMutez !== undefined && BigInt(fee) > BigInt(maxFeeMutez)) {
      throw new FeeLimitExceededError(fee, maxFeeMutez);
    }
  }
}

export async function signOperation(context: Context, bytes: string) {
  const { maxFeeMutez } = context.config;
  if (maxFeeMutez !== undefined) {
    if (!Number.isSafeInteger(maxFeeMutez) || maxFeeMutez < 0) {
      throw new InvalidFeeLimitError(maxFeeMutez);
    }
    const { contents } = await localForger.parse(bytes);
    if (!contents.length) {
      throw new InvalidEstimateValueError('Cannot check fees for an empty operation group.');
    }
    assertOperationFees(contents, maxFeeMutez);
  }
  return context.signer.sign(bytes, new Uint8Array([3]));
}

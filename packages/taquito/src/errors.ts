import { ParameterValidationError, RpcError, NetworkError } from '@taquito/core';

/**
 *  @category Error
 *  Error that indicates invalid confirmation count has been passed or configured
 */
export class InvalidConfirmationCountError extends ParameterValidationError {
  constructor(public readonly invalidConfirmations: number) {
    super();
    this.name = 'InvalidConfirmationCountError';
    this.message = `Invalid confirmation count ${invalidConfirmations} expecting at least 1`;
  }
}

/**
 *  @category Error
 *  Error that indicates that confirmation polling timed out
 */
export class ConfirmationTimeoutError extends NetworkError {
  /**
   * @param message Error message
   * @param cause Set by `WalletOperation` confirmation to the last failed read of a branch check
   * that had not finished when the wait timed out
   * @param offBranch Set by `WalletOperation` confirmation when the inclusion block was found not
   * to be an ancestor of `headHash`, but it is not known whether the latest head's branch includes
   * the operation: the search for a block that includes it again had not finished, or a check on
   * a later head had not finished. It does not mean the operation was dropped.
   */
  constructor(
    public readonly message: string,
    public readonly cause?: unknown,
    public readonly offBranch?: { inclusionBlockHash: string; headHash: string }
  ) {
    super();
    this.name = 'ConfirmationTimeoutError';
  }
}

/**
 *  @category Error
 *  Error that indicates an error being returned from the RPC response
 */
export class RPCResponseError extends RpcError {
  constructor(public readonly message: string, public readonly cause?: any) {
    super();
    this.name = 'RPCResponseError';
  }
}

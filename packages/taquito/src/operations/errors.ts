import {
  ParameterValidationError,
  RpcError,
  TaquitoError,
  TezosToolkitConfigError,
} from '@taquito/core';
import {
  MichelsonV1ExpressionBase,
  OperationContentsAndResult,
  OperationResult,
  OperationResultDelegation,
  OperationResultOrigination,
  OperationResultRegisterGlobalConstant,
  OperationResultReveal,
  OperationResultSmartRollupOriginate,
  OperationResultTransaction,
  OperationResultTransferTicket,
  PreapplyResponse,
  TezosGenericOperationError,
} from '@taquito/rpc';
import {
  hasMetadata,
  hasMetadataWithInternalOperationResult,
  hasMetadataWithResult,
} from './types';

export interface TezosOperationErrorWithMessage extends TezosGenericOperationError {
  with: MichelsonV1ExpressionBase;
}

const isErrorWithMessage = (error: any): error is TezosOperationErrorWithMessage => {
  return 'with' in error;
};

/**
 *  @category Error
 *  Generic tezos error that will be thrown when a mistake occurs when doing an operation; more details here https://tezos.gitlab.io/api/errors.html
 */
export class TezosOperationError extends RpcError {
  public readonly lastError: TezosGenericOperationError;

  constructor(
    public readonly errors: TezosGenericOperationError[],
    public readonly errorDetails: string,
    public readonly operationsWithResults: OperationContentsAndResult[]
  ) {
    super();
    this.name = 'TezosOperationError';
    // Last error is 'often' the one with more detail
    this.lastError = errors[errors.length - 1];

    this.message = `(${this.kind}) ${this.id}`;

    if (isErrorWithMessage(this.lastError)) {
      if (this.lastError.with.string) {
        this.message = this.lastError.with.string;
      } else if (this.lastError.with.int) {
        this.message = this.lastError.with.int;
      } else {
        this.message = JSON.stringify(this.lastError.with);
      }
    }
  }

  get id(): string {
    return this.lastError.id;
  }
  get kind(): string {
    return this.lastError.kind;
  }
}

/**
 *  @category Error
 *  Tezos error that will be thrown when a mistake happens during the preapply stage
 */
export class TezosPreapplyFailureError extends Error {
  constructor(public readonly result: any) {
    super();
    this.name = 'TezosPreapplyFailureError';
    this.message = 'Preapply returned an unexpected result';
  }
}

export type MergedOperationResult = OperationResultTransaction &
  OperationResultOrigination &
  OperationResultDelegation &
  OperationResultRegisterGlobalConstant &
  OperationResultTransferTicket &
  Partial<OperationResultSmartRollupOriginate> &
  OperationResultReveal & {
    fee?: string;
  };

// Flatten all operation content results and internal operation results into a single array
// Some cases where we can have multiple operation results or internal operation results are:
// - When an operation includes a reveal operation
// - When an operation is made using the batch API
// - Smart contract call can contains internal operation results when they call other smart contract internally or originate contracts
export const flattenOperationResult = (response: PreapplyResponse | PreapplyResponse[]) => {
  const results = Array.isArray(response) ? response : [response];

  const returnedResults: MergedOperationResult[] = [];
  for (let i = 0; i < results.length; i++) {
    for (let j = 0; j < results[i].contents.length; j++) {
      const content = results[i].contents[j];
      if (hasMetadataWithResult(content) && 'fee' in content) {
        returnedResults.push({
          fee: content.fee,
          ...content.metadata.operation_result,
        });

        if (Array.isArray(content.metadata.internal_operation_results)) {
          content.metadata.internal_operation_results.forEach((x) =>
            returnedResults.push(x.result)
          );
        }
      }
    }
  }

  return returnedResults;
};

/***
 * Flatten all error from preapply response (including internal error)
 */
export const flattenErrors = (
  response: PreapplyResponse | PreapplyResponse[],
  status = 'failed'
) => {
  const results = Array.isArray(response) ? response : [response];

  let errors: TezosGenericOperationError[] = [];
  // Transaction that do not fail will be backtracked in case one failure occur
  for (let i = 0; i < results.length; i++) {
    for (let j = 0; j < results[i].contents.length; j++) {
      const content = results[i].contents[j];
      if (hasMetadata(content)) {
        if (
          hasMetadataWithResult(content) &&
          (content.metadata.operation_result as OperationResult).status === status
        ) {
          errors = errors.concat(
            (content.metadata.operation_result as OperationResult).errors || []
          );
        }
        if (
          hasMetadataWithInternalOperationResult(content) &&
          Array.isArray(content.metadata.internal_operation_results)
        ) {
          for (const internalResult of content.metadata.internal_operation_results) {
            if ('result' in internalResult && internalResult.result.status === status) {
              errors = errors.concat(internalResult.result.errors || []);
            }
          }
        }
      }
    }
  }

  return errors;
};

/**
 *  @category Error
 *  The observed branch dropped the operation's inclusion and did not include it again before
 *  confirmation timed out.
 */
export class OperationReorgError extends TaquitoError {
  constructor(
    public readonly operationHash: string,
    public readonly inclusionBlockHash: string,
    public readonly headHash: string
  ) {
    super();
    this.name = 'OperationReorgError';
    this.message = `Operation ${operationHash} included in ${inclusionBlockHash} is not an ancestor of ${headHash}`;
  }
}

/**
 *  @category Error
 *  Error that indicates a general failure happening during an origination operation.
 */
export class OriginationOperationError extends TaquitoError {
  constructor(public readonly message: string) {
    super();
    this.name = 'OriginationOperationError';
  }
}

/**
 *  @category Error
 *  Error that indicates an invalid estimate value being passed
 */
export class InvalidEstimateValueError extends ParameterValidationError {
  constructor(public readonly message: string) {
    super();
    this.name = 'InvalidEstimateValueError';
  }
}

/**
 *  @category Error
 *  Error that indicates an operation fee above the configured `maxFeeMutez`
 */
export class FeeLimitExceededError extends ParameterValidationError {
  constructor(
    public readonly fee: string,
    public readonly maxFeeMutez: number
  ) {
    super();
    this.name = 'FeeLimitExceededError';
    this.message = `Operation fee ${fee} mutez is above the configured maxFeeMutez of ${maxFeeMutez}. Nothing was signed.`;
  }
}

/**
 *  @category Error
 *  Error that indicates a configured `maxFeeMutez` that is not a finite number of 0 or more
 */
export class InvalidFeeLimitError extends TezosToolkitConfigError {
  constructor(public readonly maxFeeMutez: unknown) {
    super();
    this.name = 'InvalidFeeLimitError';
    this.message = `Invalid maxFeeMutez ${String(maxFeeMutez)}: expected a finite number of mutez, 0 or more. Nothing was signed.`;
  }
}

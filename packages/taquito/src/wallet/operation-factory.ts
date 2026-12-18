import { SmartRollupAddMessagesWalletOperation } from './smart-rollup-add-messages-operation';
import { SmartRollupOriginateWalletOperation } from './smart-rollup-originate-operation';
import { SmartRollupExecuteOutboxMessageWalletOperation } from './smart-rollup-execute-outbox-message-operation';
import { BlockResponse } from '@taquito/rpc';
import {
  BehaviorSubject,
  concat,
  defer,
  EMPTY,
  from,
  Observable,
  of,
  range,
  ReplaySubject,
  SchedulerLike,
  throwError,
} from 'rxjs';
import {
  concatMap,
  map,
  mergeMap,
  share,
  startWith,
  switchMap,
  tap,
  timeout,
} from 'rxjs/operators';
import { Context } from '../context';
import { BlockIdentifier } from '../read-provider/interface';
import { createObservableFromSubscription } from '../subscribe/create-observable-from-subscription';
import { canReadHeadSummaries, headStub, readBlockSummary } from './head-reader';
import { BatchWalletOperation } from './batch-operation';
import { DelegationWalletOperation } from './delegation-operation';
import { IncreasePaidStorageWalletOperation } from './increase-paid-storage-operation';
import { WalletOperation } from './operation';
import { OriginationWalletOperation } from './origination-operation';
import { TransactionWalletOperation } from './transaction-operation';
import { TransferTicketWalletOperation } from './transfer-ticket-operation';
import { ConfirmationTimeoutError } from '../errors';
import { RegisterGlobalConstantWalletOperation } from './register-global-constant-operation';

export function timeoutAfter<T>(timeoutMillisec: number): (source: Observable<T>) => Observable<T> {
  return function inner(source: Observable<T>): Observable<T> {
    return new BehaviorSubject(null).pipe(
      timeout({
        each: timeoutMillisec,
        with: () =>
          throwError(() => new ConfirmationTimeoutError(`Confirmation polling timed out`)),
      }),
      mergeMap(() => source)
    );
  };
}

export const createNewPollingBasedHeadObservable = (
  sharedHeadOb: Observable<BlockResponse>,
  context: Context,
  _scheduler?: SchedulerLike
): Observable<BlockResponse> => {
  return sharedHeadOb.pipe(
    timeoutAfter(context.config.confirmationPollingTimeoutSecond * 1000),
    share({
      connector: () => new ReplaySubject(1),
      resetOnError: true,
      resetOnComplete: false,
      resetOnRefCountZero: true,
    })
  );
};

export interface OperationFactoryConfig {
  blockIdentifier?: string;
}

export class OperationFactory {
  constructor(private context: Context) {}

  // Cache the last block for one second across all operations
  private sharedHeadObs = defer(() => {
    const { stream, readProvider } = this.context;
    if (canReadHeadSummaries(stream, readProvider)) {
      // Poll head hashes only; each operation reads the heads it needs, in full or as summaries.
      return createObservableFromSubscription(stream.subscribe('head')).pipe(map(headStub));
    }
    return createObservableFromSubscription(stream.subscribeBlock('head'));
  });

  private async createNewHeadObservable() {
    return createNewPollingBasedHeadObservable(this.sharedHeadObs, this.context);
  }

  private createPastBlockWalker(startBlock: string, count = 1) {
    const { stream, readProvider } = this.context;
    if (count === 1 && canReadHeadSummaries(stream, readProvider)) {
      // The operation reads the full block only if the summary contains the operation.
      return from(readBlockSummary(readProvider, startBlock));
    }
    return from(this.context.readProvider.getBlock(startBlock as BlockIdentifier)).pipe(
      switchMap((block) => {
        if (count === 1) {
          return of(block);
        }

        return range(block.header.level, count - 1).pipe(
          startWith(block),
          concatMap(async (level) => {
            return this.context.readProvider.getBlock(
              typeof level === 'number' ? level : level.header.level
            );
          })
        );
      })
    );
  }

  private async createHeadObservableFromConfig({ blockIdentifier }: OperationFactoryConfig) {
    const observableSequence: Observable<BlockResponse>[] = [];

    if (blockIdentifier) {
      let started = false;
      observableSequence.push(
        defer(() => {
          // A later confirmation subscription must resume polling, not replay the reference block.
          if (started) {
            return EMPTY;
          }
          return this.createPastBlockWalker(blockIdentifier).pipe(
            timeout({
              each: this.context.config.confirmationPollingTimeoutSecond * 1000,
              with: () =>
                throwError(() => new ConfirmationTimeoutError(`Confirmation polling timed out`)),
            }),
            tap(() => {
              started = true;
            })
          );
        })
      );
    }

    observableSequence.push(await this.createNewHeadObservable());

    return concat(...observableSequence);
  }

  async createOperation(
    hash: string,
    config: OperationFactoryConfig = {}
  ): Promise<WalletOperation> {
    return new WalletOperation(
      hash,
      this.context.clone(),
      await this.createHeadObservableFromConfig(config)
    );
  }

  async createBatchOperation(
    hash: string,
    config: OperationFactoryConfig = {}
  ): Promise<BatchWalletOperation> {
    return new BatchWalletOperation(
      hash,
      this.context.clone(),
      await this.createHeadObservableFromConfig(config)
    );
  }

  async createTransactionOperation(
    hash: string,
    config: OperationFactoryConfig = {}
  ): Promise<TransactionWalletOperation> {
    return new TransactionWalletOperation(
      hash,
      this.context.clone(),
      await this.createHeadObservableFromConfig(config)
    );
  }

  async createTransferTicketOperation(
    hash: string,
    config: OperationFactoryConfig = {}
  ): Promise<TransferTicketWalletOperation> {
    return new TransferTicketWalletOperation(
      hash,
      this.context.clone(),
      await this.createHeadObservableFromConfig(config)
    );
  }

  async createDelegationOperation(
    hash: string,
    config: OperationFactoryConfig = {}
  ): Promise<DelegationWalletOperation> {
    return new DelegationWalletOperation(
      hash,
      this.context.clone(),
      await this.createHeadObservableFromConfig(config)
    );
  }

  async createOriginationOperation(
    hash: string,
    config: OperationFactoryConfig = {}
  ): Promise<OriginationWalletOperation> {
    return new OriginationWalletOperation(
      hash,
      this.context.clone(),
      await this.createHeadObservableFromConfig(config)
    );
  }

  async createIncreasePaidStorageOperation(
    hash: string,
    config: OperationFactoryConfig = {}
  ): Promise<IncreasePaidStorageWalletOperation> {
    return new IncreasePaidStorageWalletOperation(
      hash,
      this.context.clone(),
      await this.createHeadObservableFromConfig(config)
    );
  }

  async createRegisterGlobalConstantOperation(
    hash: string,
    config: OperationFactoryConfig = {}
  ): Promise<RegisterGlobalConstantWalletOperation> {
    return new RegisterGlobalConstantWalletOperation(
      hash,
      this.context.clone(),
      await this.createHeadObservableFromConfig(config)
    );
  }
  async createSmartRollupAddMessagesOperation(
    hash: string,
    config: OperationFactoryConfig = {}
  ): Promise<SmartRollupAddMessagesWalletOperation> {
    return new SmartRollupAddMessagesWalletOperation(
      hash,
      this.context.clone(),
      await this.createHeadObservableFromConfig(config)
    );
  }

  async createSmartRollupOriginateOperation(
    hash: string,
    config: OperationFactoryConfig = {}
  ): Promise<SmartRollupOriginateWalletOperation> {
    return new SmartRollupOriginateWalletOperation(
      hash,
      this.context.clone(),
      await this.createHeadObservableFromConfig(config)
    );
  }

  async createSmartRollupExecuteOutboxMessageOperation(
    hash: string,
    config: OperationFactoryConfig = {}
  ): Promise<SmartRollupExecuteOutboxMessageWalletOperation> {
    return new SmartRollupExecuteOutboxMessageWalletOperation(
      hash,
      this.context.clone(),
      await this.createHeadObservableFromConfig(config)
    );
  }
}

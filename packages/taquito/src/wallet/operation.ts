import { BlockResponse, OperationContentsAndResult, OperationResultStatusEnum } from '@taquito/rpc';
import {
  combineLatest,
  defer,
  EMPTY,
  firstValueFrom,
  from,
  lastValueFrom,
  Observable,
  of,
  range,
  ReplaySubject,
  throwError,
} from 'rxjs';
import {
  catchError,
  concatMap,
  distinctUntilChanged,
  endWith,
  filter,
  first,
  map,
  share,
  takeWhile,
  tap,
} from 'rxjs/operators';
import { Context } from '../context';
import { Receipt, receiptFromOperation } from './receipt';
import { validateOperation, ValidationResult } from '@taquito/utils';
import { BlockIdentifier, isBlockHashIdentifier } from '../read-provider/interface';
import { ConfirmationTimeoutError, InvalidConfirmationCountError } from '../errors';
import { OperationReorgError } from '../operations/errors';
import { ConfirmationUndefinedError, ObservableError } from './errors';
import { InvalidOperationHashError } from '@taquito/core';
import { retryOnNotFound } from '../contract/not-found-retry';

export type OperationStatus = 'pending' | 'unknown' | OperationResultStatusEnum;

const MAX_BRANCH_ANCESTORS = 60;
const MAX_REINCLUSION_SEARCH = 120;
const env = typeof process !== 'undefined' ? process.env : undefined;
const walletOpTraceEnabled = /^(1|true)$/i.test(env?.TAQUITO_OP_TRACE ?? '');
const walletOpTraceVerbose = /^(1|true)$/i.test(env?.TAQUITO_OP_TRACE_VERBOSE ?? '');
const parsedWalletOpTraceSlowMs = Number(env?.TAQUITO_OP_TRACE_SLOW_MS ?? '60000');
const walletOpTraceSlowMs =
  Number.isFinite(parsedWalletOpTraceSlowMs) && parsedWalletOpTraceSlowMs >= 0
    ? parsedWalletOpTraceSlowMs
    : 60000;

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined;

const getErrors = (value: unknown) => (Array.isArray(value) ? value : []);

const summarizeWalletOperationResults = (results?: OperationContentsAndResult[]) =>
  Array.isArray(results)
    ? results.map((result) => {
        const resultRecord = asRecord(result) ?? {};
        const metadata = asRecord(resultRecord.metadata);
        const operationResult = asRecord(metadata?.operation_result);
        return {
          kind: typeof resultRecord.kind === 'string' ? resultRecord.kind : 'unknown',
          status: typeof operationResult?.status === 'string' ? operationResult.status : 'unknown',
          errors: getErrors(operationResult?.errors),
          consumed_milligas:
            typeof operationResult?.consumed_milligas === 'string'
              ? operationResult.consumed_milligas
              : undefined,
        };
      })
    : [];

const toErrorMessage = (error: unknown) => {
  if (error instanceof Error) {
    return `${error.name}: ${error.message}`;
  }
  return String(error);
};

const traceWalletOperation = (payload: Record<string, unknown>) => {
  if (!walletOpTraceEnabled) {
    return;
  }
  // JSON logs are easier to aggregate when diagnosing flaky CI behavior.
  console.log(`[taquito:wallet-op-trace] ${JSON.stringify(payload)}`);
};

/**
 * WalletOperation allows to monitor operation inclusion on chains and surface information related to the operation
 */
export class WalletOperation {
  protected _operationResult = new ReplaySubject<OperationContentsAndResult[]>(1);
  protected _includedInBlock = new ReplaySubject<BlockResponse>(1);
  protected _included = false;

  private lastHead: BlockResponse | undefined;
  // The newest head received since the head stream started. It can be ahead of the head being
  // checked: heads wait here while skipped levels are read and earlier heads are checked.
  private latestHead?: BlockResponse;
  private get latestHeadHash() {
    return this.latestHead?.hash;
  }
  protected newHead$: Observable<BlockResponse> = defer(() => {
    this.latestHead = undefined;
    return this._newHead$;
  }).pipe(
    tap((newHead) => (this.latestHead = newHead)),
    // Finish each backfill even when another head arrives before its reads complete.
    concatMap((newHead) => {
      const prevHead = this.lastHead?.header.level ?? newHead.header.level - 1;
      const missed = Math.max(0, newHead.header.level - prevHead - 1);
      return range(prevHead + 1, missed).pipe(
        concatMap((level) => this.context.readProvider.getBlock(level)),
        endWith(newHead),
        // A newer head has replaced this one, so its skipped levels are no longer needed.
        catchError((error: unknown) =>
          newHead.hash === this.latestHeadHash ? throwError(() => error) : EMPTY
        )
      );
    }),
    tap((newHead) => (this.lastHead = newHead)),
    share({
      connector: () => new ReplaySubject(1),
      resetOnError: true,
      resetOnComplete: false,
      resetOnRefCountZero: true,
    })
  );

  private latestInclusion?: BlockResponse;
  // Set while a reorg has removed the inclusion block from the observed branch. `head` is the
  // latest head known to be on a branch without the operation: from a finished search, a different
  // block at the inclusion level, or a head that directly extends such a head. A timeout is only
  // reported as a reorg while `head` is also the newest head received.
  private orphaned?: { inclusion: BlockResponse; head: BlockResponse };
  // Left by the latest branch check if it did not finish, to explain a timeout: the inclusion
  // block was found off the head's branch before the search for a replacement ended, and the
  // error of the read that failed. Neither proves a reorg, since the search may still have found
  // the operation. Cleared when a check starts, when it finishes, when it is cancelled before it
  // settles, when a head includes the operation, and when a confirmation subscription starts. A
  // check that settled with a failed read keeps its error after its subscription ends.
  private offBranch?: { inclusion: BlockResponse; head: BlockResponse };
  private branchCheckError?: unknown;
  // The last head known to have `inclusion` on its branch. A head that directly extends it needs
  // no read.
  private verified?: { inclusion: BlockResponse; head: BlockResponse };

  private clearUnfinishedCheck() {
    this.offBranch = undefined;
    this.branchCheckError = undefined;
  }

  private recordInclusion(head: BlockResponse): BlockResponse | undefined {
    if (this.latestInclusion?.hash === head.hash) return this.latestInclusion;
    for (const group of head.operations) {
      const match = group.find((op) => op.hash === this.opHash);
      if (match) {
        this._included = true;
        this.latestInclusion = head;
        this._operationResult.next(match.contents as OperationContentsAndResult[]);
        this._includedInBlock.next(head);
        return head;
      }
    }
  }

  private confirmed$ = this.newHead$.pipe(
    map((head) => this.recordInclusion(head)),
    filter<BlockResponse | undefined, BlockResponse>((x): x is BlockResponse => {
      return typeof x !== 'undefined';
    }),
    first(),
    share({
      connector: () => new ReplaySubject(1),
      resetOnError: true,
      resetOnComplete: false,
      resetOnRefCountZero: true,
    })
  );

  async operationResults() {
    return firstValueFrom(this._operationResult.pipe(first()), { defaultValue: undefined });
  }

  protected async getInclusionBlock() {
    const inclusionBlock = await firstValueFrom(this._includedInBlock.pipe(first()), {
      defaultValue: undefined,
    });
    if (!inclusionBlock) {
      throw new ObservableError('Inclusion block is undefined');
    }

    return inclusionBlock;
  }

  private async getOperationResultsIfIncluded() {
    if (!this._included) {
      return undefined;
    }

    return this.operationResults().catch(() => undefined);
  }
  /**
   * Receipt expose the total amount of tezos token burn and spent on fees
   * The promise returned by receipt will resolve only once the transaction is included
   */
  async receipt(): Promise<Receipt> {
    const results = await this.operationResults();
    if (!results) {
      throw new ObservableError('Unable to get operation results');
    }
    return receiptFromOperation(results);
  }

  /**
   *
   * @param opHash Operation hash
   * @param context Taquito context allowing access to rpc and signer
   * @throws {InvalidOperationHashError}
   */
  constructor(
    public readonly opHash: string,
    protected readonly context: Context,
    private _newHead$: Observable<BlockResponse>
  ) {
    if (validateOperation(this.opHash) !== ValidationResult.VALID) {
      throw new InvalidOperationHashError(this.opHash);
    }
    this.confirmed$
      .pipe(
        first(),
        catchError(() => of(undefined))
      )
      .subscribe();
  }

  async getCurrentConfirmation() {
    if (!this._included) {
      return 0;
    }

    const headLevel$ = from(
      typeof this.context.readProvider.getBlockLevel === 'function'
        ? this.context.readProvider.getBlockLevel('head')
        : this.context.readProvider.getBlock('head').then((head) => head.header.level)
    );

    return firstValueFrom(
      combineLatest([this._includedInBlock, headLevel$]).pipe(
        map(([foundAtBlock, headLevel]) => {
          return headLevel - foundAtBlock.header.level + 1;
        }),
        first()
      ),
      { defaultValue: undefined }
    );
  }

  async isInCurrentBranch(tipBlockIdentifier: BlockIdentifier = 'head') {
    // By default it is assumed that the operation is in the current branch
    if (!this._included) {
      return true;
    }

    const tipBlockHash = await this.context.readProvider.getBlockHash(tipBlockIdentifier);
    const tipBlockHeaderLevel = await this.context.readProvider.getBlockLevel(
      tipBlockHash as BlockIdentifier
    );
    const inclusionBlock = await this.getInclusionBlock();
    const levelDiff = (tipBlockHeaderLevel - inclusionBlock.header.level) as number;

    // Block produced before the operation is included are assumed to be part of the current branch
    if (levelDiff < 0) {
      return true;
    }

    if (levelDiff === 0) {
      return tipBlockHash === inclusionBlock.hash;
    }

    const tipBlockLevel = Math.min(
      inclusionBlock.header.level + levelDiff,
      inclusionBlock.header.level + MAX_BRANCH_ANCESTORS
    );

    const blocks = new Set(await this.context.readProvider.getLiveBlocks(tipBlockLevel));
    return blocks.has(inclusionBlock.hash);
  }

  // Resolves to the block that includes the operation on the head's branch, or to undefined
  // when the operation is not on that branch. Rejects when a read fails. Once `isCancelled`
  // returns true, it makes no further reads and records nothing.
  private async inclusionOnBranch(
    head: BlockResponse,
    inclusion: BlockResponse,
    isCancelled: () => boolean
  ) {
    const { readProvider } = this.context;
    // Behind a load balancer, the node answering may not have seen the polled head yet and
    // answers 404 for it and its new ancestors. Retry for up to 1.4 s before failing.
    const stopIfCancelled = () => {
      if (isCancelled()) throw new Error('Branch check cancelled');
    };
    const read = async <T>(load: () => Promise<T>) => {
      const value = await retryOnNotFound(() => {
        stopIfCancelled();
        return load();
      });
      stopIfCancelled();
      return value;
    };
    const distance = head.header.level - inclusion.header.level;
    let ancestor = head.header.predecessor;
    if (distance > 1) {
      const headHash = head.hash;
      if (!isBlockHashIdentifier(headHash)) return inclusion;
      ancestor = await read(() => readProvider.getBlockHash(`${headHash}~${distance}`));
    }
    if (ancestor === inclusion.hash) return inclusion;
    this.offBranch = { inclusion, head };

    // The branch changed without an observed replacement at the old inclusion
    // level. Check the replacement blocks by hash before reporting a reorg.
    let block = head;
    let searched = 0;
    const readParent = async () => {
      const hash = block.header.predecessor;
      if (!isBlockHashIdentifier(hash)) return undefined;
      const parent = await read(() => readProvider.getBlock(hash));
      if (parent.hash !== hash || parent.header.level !== block.header.level - 1) return undefined;
      searched++;
      return parent;
    };
    while (block.header.level > inclusion.header.level && searched < MAX_REINCLUSION_SEARCH) {
      const parent = await readParent();
      if (!parent) return undefined;
      if (this.recordInclusion(parent)) return parent;
      block = parent;
    }
    if (block.header.level !== inclusion.header.level) return undefined;

    // A reorg of two or more levels can include the operation again below the old inclusion
    // level. Search down to the block that both branches share.
    let oldAncestor = inclusion.header.predecessor;
    while (block.header.predecessor !== oldAncestor && searched < MAX_REINCLUSION_SEARCH) {
      const parent = await readParent();
      if (!parent) return undefined;
      if (this.recordInclusion(parent)) return parent;
      const below = oldAncestor;
      if (!isBlockHashIdentifier(below)) return undefined;
      oldAncestor = await read(() => readProvider.getBlockHash(`${below}~1`));
      block = parent;
    }
  }

  // Wait for re-inclusion. The head observable's timeout still bounds the wait.
  private orphan(inclusion: BlockResponse, head: BlockResponse) {
    this.latestInclusion = undefined;
    this.verified = undefined;
    this.orphaned = { inclusion, head };
    return undefined;
  }

  // Emits the inclusion block on the head's branch, or undefined when the operation is off it.
  // When a read fails, the branch is not verified: it completes without emitting, leaves the
  // state unchanged and the next head checks again. The head observable's timeout still bounds
  // the wait. Unsubscribing stops the reads.
  private verifyOnBranch(
    head: BlockResponse,
    inclusion: BlockResponse
  ): Observable<BlockResponse | undefined> {
    return new Observable((subscriber) => {
      let cancelled = false;
      let settled = false;
      this.clearUnfinishedCheck();
      this.inclusionOnBranch(head, inclusion, () => cancelled).then(
        (found) => {
          if (cancelled) return;
          settled = true;
          this.clearUnfinishedCheck();
          if (found) {
            this.orphaned = undefined;
            this.verified = { inclusion: found, head };
            subscriber.next(this.recordInclusion(found));
          } else {
            subscriber.next(this.orphan(inclusion, head));
          }
          subscriber.complete();
        },
        (error: unknown) => {
          if (cancelled) return;
          settled = true;
          this.branchCheckError = error;
          subscriber.complete();
        }
      );
      return () => {
        if (settled) return;
        cancelled = true;
        this.clearUnfinishedCheck();
      };
    });
  }

  // Whether the newest head received is `head` or has `head` on its branch, when that can be
  // told without a read. Undefined when the newest head is two or more levels above `head`.
  private extendsToNewestHead(head: BlockResponse): boolean | undefined {
    const newest = this.latestHead;
    if (!newest || newest.hash === head.hash) return true;
    // Hashes that are not block hashes cannot be compared or looked up.
    if (!isBlockHashIdentifier(newest.hash) || !isBlockHashIdentifier(head.hash)) return true;
    const gap = newest.header.level - head.header.level;
    if (gap <= 0) return false;
    if (gap === 1) return newest.header.predecessor === head.hash;
    return undefined;
  }

  // Passes `found` on when the newest head received is `head` or extends it. A head that
  // reaches the confirmation count is checked against its own branch first, and a newer head can
  // arrive during that check. When the newest head does not extend `head`, nothing is emitted
  // and that head is checked in its turn. A failed read is handled as in `verifyOnBranch`.
  private whenOnNewestBranch<T>(head: BlockResponse, found: T): Observable<T> {
    const known = this.extendsToNewestHead(head);
    if (known !== undefined) return known ? of(found) : EMPTY;
    return new Observable((subscriber) => {
      let cancelled = false;
      let settled = false;
      const check = async () => {
        for (;;) {
          const extended = this.extendsToNewestHead(head);
          if (extended !== undefined) return extended;
          // Read the ancestor of the newest head at the level of `head`. A head that arrives
          // during the read is checked in the next round.
          const newest = this.latestHead as BlockResponse;
          const gap = newest.header.level - head.header.level;
          const ancestor = await retryOnNotFound(() => {
            if (cancelled) throw new Error('Branch check cancelled');
            return this.context.readProvider.getBlockHash(
              `${newest.hash}~${gap}` as BlockIdentifier
            );
          });
          if (cancelled) throw new Error('Branch check cancelled');
          if (ancestor !== head.hash) return false;
          if (this.latestHead === newest) return true;
        }
      };
      check().then(
        (extended) => {
          if (cancelled) return;
          settled = true;
          if (extended) subscriber.next(found);
          subscriber.complete();
        },
        (error: unknown) => {
          if (cancelled) return;
          settled = true;
          this.branchCheckError = error;
          subscriber.complete();
        }
      );
      return () => {
        if (!settled) cancelled = true;
      };
    });
  }

  private confirmationInclusion(
    head: BlockResponse,
    firstInclusion: BlockResponse,
    conf: number
  ): Observable<BlockResponse | undefined> {
    if (this.recordInclusion(head)) {
      this.orphaned = undefined;
      this.clearUnfinishedCheck();
      this.verified = { inclusion: head, head };
      return of(head);
    }
    if (this.orphaned) {
      // A head on top of the checked branch can only add the operation itself.
      if (head.header.predecessor === this.orphaned.head.hash) {
        this.orphaned.head = head;
        return of(undefined);
      }
      return this.verifyOnBranch(head, this.orphaned.inclusion);
    }
    const inclusion = this.latestInclusion ?? firstInclusion;
    const distance = head.header.level - inclusion.header.level;
    const { verified } = this;
    if (
      (distance === 0 && head.hash === inclusion.hash) ||
      (distance === 1 && head.header.predecessor === inclusion.hash) ||
      (verified?.inclusion.hash === inclusion.hash &&
        (head.hash === verified.head.hash || head.header.predecessor === verified.head.hash))
    ) {
      this.verified = { inclusion, head };
      return of(inclusion);
    }
    if (distance + 1 < conf) return of(inclusion);
    if (
      (distance === 0 && inclusion.hash !== head.hash) ||
      (distance === 1 &&
        head.header.predecessor !== undefined &&
        head.header.predecessor !== inclusion.hash) ||
      distance > 1
    ) {
      return this.verifyOnBranch(head, inclusion);
    }
    return of(inclusion);
  }

  /**
   * Emits for each new head once the operation is included, until `confirmations` is reached.
   * `currentConfirmation` counts the blocks from the inclusion block to the head on the head's
   * branch. When a reorg moves the inclusion to a later level, the count restarts from the new
   * inclusion block and can be lower than in an earlier event.
   * Before `confirmations` is reached, the head is not checked against the inclusion block's
   * branch (except while the operation is looked for again after a reorg), so counts in earlier
   * events are provisional; the event with `completed: true` is checked. If a read for that check
   * fails, no event is emitted for that head and the next head is checked again.
   * A timeout after a check found no block on the newest head's branch that includes the
   * operation is an `OperationReorgError`. A timeout before the newest head was checked, or before
   * any head arrived, is a `ConfirmationTimeoutError` with the last failed read as `cause` and, if
   * the inclusion block was found off a head's branch, `offBranch` naming that head.
   *
   * @param confirmations Number of confirmations to wait for, default `config.defaultConfirmationCount`
   */
  confirmationObservable(confirmations?: number) {
    if (typeof confirmations !== 'undefined' && confirmations < 1) {
      throw new InvalidConfirmationCountError(confirmations);
    }

    const { defaultConfirmationCount } = this.context.config;

    const conf = confirmations !== undefined ? confirmations : defaultConfirmationCount;

    if (conf === undefined) {
      throw new ConfirmationUndefinedError();
    }

    const confirmations$ = combineLatest([
      defer(() => (this._included ? this._includedInBlock : this.confirmed$)),
      this.newHead$,
    ]).pipe(
      distinctUntilChanged(([, previousHead], [, newHead]) => {
        return previousHead.hash === newHead.hash;
      }),
      concatMap(([firstInclusion, head]) =>
        this.confirmationInclusion(head, firstInclusion, conf).pipe(
          filter((foundAtBlock): foundAtBlock is BlockResponse => foundAtBlock !== undefined),
          map((foundAtBlock) => ({ foundAtBlock, head })),
          // Only the event that completes the wait is held back for the newest head.
          concatMap((found) =>
            head.header.level - found.foundAtBlock.header.level >= conf - 1
              ? this.whenOnNewestBranch(head, found)
              : of(found)
          )
        )
      ),
      map(({ foundAtBlock, head }) => {
        return {
          block: head,
          expectedConfirmation: conf,
          currentConfirmation: head.header.level - foundAtBlock.header.level + 1,
          completed: head.header.level - foundAtBlock.header.level >= conf - 1,
          isInCurrentBranch: () => this.isInCurrentBranch(head.hash as BlockIdentifier),
        };
      }),
      takeWhile(({ completed }) => !completed, true),
      catchError((error: unknown) => {
        if (!(error instanceof ConfirmationTimeoutError)) throw error;
        const { orphaned, branchCheckError } = this;
        // As in the contract API, a timeout while the inclusion is off the branch is a reorg, if
        // that was found for the newest head.
        if (orphaned && orphaned.head.hash === this.latestHeadHash) {
          throw new OperationReorgError(this.opHash, orphaned.inclusion.hash, orphaned.head.hash);
        }
        const offBranch = this.offBranch ?? orphaned;
        if (
          (offBranch || branchCheckError !== undefined) &&
          error.cause === undefined &&
          error.offBranch === undefined
        ) {
          throw new ConfirmationTimeoutError(
            error.message,
            branchCheckError,
            offBranch && {
              inclusionBlockHash: offBranch.inclusion.hash,
              headHash: offBranch.head.hash,
            }
          );
        }
        throw error;
      })
    );
    return defer(() => {
      this.clearUnfinishedCheck();
      return confirmations$;
    });
  }

  /**
   *
   * @param confirmations [0] Number of confirmation to wait for
   */
  async confirmation(confirmations?: number) {
    const startedAt = Date.now();
    const expectedConfirmation = confirmations ?? this.context.config.defaultConfirmationCount;

    try {
      const confirmationResult = await lastValueFrom(this.confirmationObservable(confirmations), {
        defaultValue: undefined,
      });
      const operationResults = await this.getOperationResultsIfIncluded();
      const summary = summarizeWalletOperationResults(operationResults);
      const nonAppliedStatuses = summary
        .filter((result) => result.status !== 'applied')
        .map((result) => result.status);
      const elapsedMs = Date.now() - startedAt;

      if (
        walletOpTraceVerbose ||
        elapsedMs >= walletOpTraceSlowMs ||
        nonAppliedStatuses.length > 0
      ) {
        traceWalletOperation({
          stage: 'confirmation-complete',
          opHash: this.opHash,
          elapsedMs,
          expectedConfirmation,
          currentConfirmation: confirmationResult?.currentConfirmation,
          completed: confirmationResult?.completed,
          statuses: summary.map((result) => result.status),
          results: summary,
        });
      }
      return confirmationResult;
    } catch (error: unknown) {
      const operationResults = await this.getOperationResultsIfIncluded();
      traceWalletOperation({
        stage: 'confirmation-error',
        opHash: this.opHash,
        elapsedMs: Date.now() - startedAt,
        expectedConfirmation,
        error: toErrorMessage(error),
        results: summarizeWalletOperationResults(operationResults),
      });
      throw error;
    }
  }
}

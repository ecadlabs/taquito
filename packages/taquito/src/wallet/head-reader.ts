import { BlockResponse, OperationEntry } from '@taquito/rpc';
import { BlockIdentifier, isBlockHashIdentifier, TzReadProvider } from '../read-provider/interface';
import { SubscribeProvider } from '../subscribe/interface';
import { PollingSubscribeProvider } from '../subscribe/polling-subcribe-provider';

// A wallet operation waiting for inclusion only needs each block's hash, level and operation
// hashes. A full block also carries every operation with its receipts, so blocks without the
// operation are read as summaries when the read provider can serve them. Blocks from the
// inclusion on are read in full because confirmationObservable publishes them.

// Summaries are BlockResponse-shaped: `operations` holds `{ hash }` entries only and there is
// no metadata. They never leave the wallet operation.
const summaries = new WeakSet<BlockResponse>();
// Heads known only by their hash, announced by the shared head stream.
const stubs = new WeakSet<BlockResponse>();

/**
 * @internal Whether wallet operations can poll head hashes and read the blocks they need
 * themselves: the stream is the built-in polling provider, whose subscribeBlock reads every new
 * head in full, and the read provider serves block summaries.
 */
export const canReadHeadSummaries = (stream: SubscribeProvider, readProvider: TzReadProvider) =>
  stream instanceof PollingSubscribeProvider &&
  stream.subscribeBlock === PollingSubscribeProvider.prototype.subscribeBlock &&
  typeof readProvider.getBlockConfirmationSummary === 'function';

/**
 * @internal A placeholder for a head known only by its hash. The wallet operation that receives
 * it decides how to read the block.
 */
export function headStub(hash: string): BlockResponse {
  const stub = { hash } as BlockResponse;
  stubs.add(stub);
  return stub;
}

/** @internal Whether `block` is a placeholder from headStub. */
export const isHeadStub = (block: BlockResponse) => stubs.has(block);

const includes = (block: BlockResponse, opHash: string) =>
  block.operations.some((pass) => pass.some((op) => op.hash === opHash));

/**
 * @internal Read a block summary, or the full block when the read provider has no summaries.
 */
export function readBlockSummary(
  readProvider: TzReadProvider,
  block: BlockIdentifier | string
): Promise<BlockResponse> {
  const id = block as BlockIdentifier;
  if (typeof readProvider.getBlockConfirmationSummary !== 'function') {
    return readProvider.getBlock(id);
  }
  return shareRecent(recentSummaries, readProvider, id, async () => {
    const { hash, header, operationHashes } = await readProvider.getBlockConfirmationSummary!(id);
    const read = {
      hash,
      header,
      operations: operationHashes.map((pass) => pass.map((h) => ({ hash: h }) as OperationEntry)),
    } as unknown as BlockResponse;
    summaries.add(read);
    return read;
  });
}

/**
 * @internal Read a block while waiting for `opHash`: a summary when the block does not contain
 * it, the full block when it does or when the read provider has no summaries.
 */
export async function readBlockForOperation(
  readProvider: TzReadProvider,
  block: BlockIdentifier | string,
  opHash: string
): Promise<BlockResponse> {
  const read = await readBlockSummary(readProvider, block);
  return isBlockSummary(read) && includes(read, opHash)
    ? readFullBlock(readProvider, read.hash)
    : read;
}

/** @internal Read a full block, sharing recent reads of blocks named by their hash. */
export function readFullBlock(
  readProvider: TzReadProvider,
  block: BlockIdentifier | string
): Promise<BlockResponse> {
  const id = block as BlockIdentifier;
  return shareRecent(recentFullBlocks, readProvider, id, () => readProvider.getBlock(id));
}

/** @internal Whether `block` is a summary from readBlockSummary rather than a full block. */
export const isBlockSummary = (block: BlockResponse) => summaries.has(block);

type RecentReads = WeakMap<TzReadProvider, Map<string, Promise<BlockResponse>>>;
const recentSummaries: RecentReads = new WeakMap();
const recentFullBlocks: RecentReads = new WeakMap();
const RECENT_READS = 2;

// Wallet operations confirming at the same time read the same heads. A block named by its hash
// does not change, so they share the last few reads; other identifiers are read every time.
function shareRecent(
  reads: RecentReads,
  readProvider: TzReadProvider,
  block: BlockIdentifier,
  read: () => Promise<BlockResponse>
): Promise<BlockResponse> {
  let recent = reads.get(readProvider);
  if (!recent) {
    recent = new Map();
    reads.set(readProvider, recent);
  }
  const entries = recent;
  const remember = (hash: string, started: Promise<BlockResponse>) => {
    entries.set(hash, started);
    void started.catch(() => entries.delete(hash));
    if (entries.size > RECENT_READS) entries.delete(entries.keys().next().value as string);
  };
  const key = String(block);
  if (!isBlockHashIdentifier(key)) {
    // A level or `head` can name another block later; share the result under its hash only.
    const started = read();
    void started.then((b) => remember(b.hash, started)).catch(() => undefined);
    return started;
  }
  const shared = entries.get(key);
  if (shared) return shared;
  const started = read();
  remember(key, started);
  return started;
}

import type { SaplingTransactionViewer } from '@taquito/sapling';

type History = Awaited<ReturnType<SaplingTransactionViewer['getIncomingAndOutgoingTransactions']>>;

// A fixture written for 25.2.0, before entries had a position.
declare const value: History['incoming'][number]['value'];
const transfer = { value, memo: 'test', paymentAddress: 'example' };
export const previous: History = {
  incoming: [{ ...transfer, isSpent: false }],
  outgoing: [transfer],
};

// The viewer sets position on every entry.
export const current: History = {
  incoming: [{ ...transfer, isSpent: false, position: 0 }],
  outgoing: [{ ...transfer, position: 0 }],
};
export const position: number | undefined = current.incoming[0].position;

type RawHistory = Awaited<
  ReturnType<SaplingTransactionViewer['getIncomingAndOutgoingTransactionsRaw']>
>;
declare const rawIncoming: RawHistory['incoming'][number];
// 25.2.0 already gave raw incoming entries a position; raw outgoing entries had none.
export const previousRaw: RawHistory = {
  incoming: [rawIncoming],
  outgoing: [
    {
      value: rawIncoming.value,
      memo: rawIncoming.memo,
      paymentAddress: rawIncoming.paymentAddress,
      randomCommitmentTrapdoor: rawIncoming.randomCommitmentTrapdoor,
    },
  ],
};

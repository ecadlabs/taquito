import {
  OpKind,
  PvmKind,
  SmartRollupRefutationOptions,
  SmartRollupInputProofKind,
  SmartRollupRefuteRevealProofKind,
} from '@taquito/rpc';
import type { WalletPartialTezosOperation } from '../../src/taquito-wallet-requests';

export const cement = {
  kind: OpKind.SMART_ROLLUP_CEMENT,
  rollup: 'sr1CCHLfB1jjz4ikB2bm4XGPvTjafVgUzhLB',
} satisfies WalletPartialTezosOperation;

export const dissection = {
  kind: OpKind.SMART_ROLLUP_REFUTE,
  rollup: 'sr1LhGA2zC9VcYALSifpRBCgDiQfDSQ6bb4x',
  opponent: 'tz1ZpuBypK6G754crXDZyoMPaVPoBmBsPda2',
  refutation: {
    refutation_kind: SmartRollupRefutationOptions.MOVE,
    choice: '0',
    step: [
      { state: 'srs11y1ZCJfeWnHzoX3rAjcTXiphwg8NvqQhvishP3PU68jgSREuk6', tick: '0' },
      { state: 'srs12ti4nRqiqahBZedqjgnFx9ZK88KkSgpYD8ns5Q41UMEXGg9w3b', tick: '22000000000' },
      { tick: '9007199254740993' },
    ],
  },
} satisfies WalletPartialTezosOperation;

export const managerOperations = [
  {
    kind: OpKind.TRANSACTION,
    amount: '1',
    destination: 'tz1VSUr8wwNhLAzempoch5d6hLRiTh8Cjcjb',
    parameters: { entrypoint: 'default', value: { int: '7' } },
  },
  {
    kind: OpKind.ORIGINATION,
    balance: '0',
    script: {
      code: [
        { prim: 'parameter', args: [{ prim: 'unit' }] },
        { prim: 'storage', args: [{ prim: 'unit' }] },
        {
          prim: 'code',
          args: [
            [
              { prim: 'CDR' },
              { prim: 'PUSH', args: [{ prim: 'nat' }, { int: '1' }] },
              { prim: 'DROP' },
              { prim: 'NIL', args: [{ prim: 'operation' }] },
              { prim: 'PAIR' },
            ],
          ],
        },
      ],
      storage: { prim: 'Unit' },
    },
  },
  { kind: OpKind.DELEGATION, delegate: 'tz1VSUr8wwNhLAzempoch5d6hLRiTh8Cjcjb' },
  { kind: OpKind.REVEAL, public_key: 'edpkvGfYw3LyB1UcCahKQk4rF2tvbMUk8GFiTuMjL75uGXrpvKXhjn' },
  { kind: OpKind.SET_DEPOSITS_LIMIT, limit: '0' },
  {
    kind: OpKind.REGISTER_GLOBAL_CONSTANT,
    value: { prim: 'Pair', args: [{ int: '1' }, { string: 'hello' }] },
  },
  {
    kind: OpKind.TRANSFER_TICKET,
    ticket_contents: { int: '1' },
    ticket_ty: { prim: 'nat' },
    ticket_ticketer: 'KT1GFkBEDZtngCS737gNgtt6LemG2a8kaifC',
    ticket_amount: '1',
    destination: 'KT1GFkBEDZtngCS737gNgtt6LemG2a8kaifC',
    entrypoint: 'default',
  },
  {
    kind: OpKind.INCREASE_PAID_STORAGE,
    amount: '1',
    destination: 'KT1GFkBEDZtngCS737gNgtt6LemG2a8kaifC',
  },
  { kind: OpKind.UPDATE_CONSENSUS_KEY, pk: 'BLpkkey', proof: 'BLsigproof' },
  { kind: OpKind.UPDATE_COMPANION_KEY, pk: 'BLpkkey', proof: 'BLsigproof' },
  {
    kind: OpKind.SMART_ROLLUP_ORIGINATE,
    pvm_kind: PvmKind.WASM2,
    kernel: '00',
    parameters_ty: { prim: 'unit' },
    whitelist: ['tz1VSUr8wwNhLAzempoch5d6hLRiTh8Cjcjb'],
  },
  { kind: OpKind.SMART_ROLLUP_ADD_MESSAGES, message: ['00'] },
  {
    kind: OpKind.SMART_ROLLUP_EXECUTE_OUTBOX_MESSAGE,
    rollup: 'sr1rollup',
    cemented_commitment: 'src1commitment',
    output_proof: '00',
  },
  {
    kind: OpKind.SMART_ROLLUP_PUBLISH,
    rollup: 'sr1rollup',
    commitment: {
      compressed_state: 'srs1state',
      inbox_level: 1,
      predecessor: 'src1previous',
      number_of_ticks: '1',
    },
  },
  cement,
  dissection,
  { kind: OpKind.SMART_ROLLUP_RECOVER_BOND, rollup: 'sr1rollup', staker: 'tz1staker' },
  {
    kind: OpKind.SMART_ROLLUP_REFUTE,
    rollup: 'sr1rollup',
    opponent: 'tz1opponent',
    refutation: {
      refutation_kind: SmartRollupRefutationOptions.MOVE,
      choice: '0',
      step: {
        pvm_step: '00',
        input_proof: {
          input_proof_kind: SmartRollupInputProofKind.REVEAL_PROOF,
          reveal_proof: {
            reveal_proof_kind: SmartRollupRefuteRevealProofKind.DAL_PAGE_PROOF,
            dal_page_id: { published_level: 1, slot_index: 0, page_index: 0 },
            dal_proof: '00',
          },
        },
      },
    },
  },
  {
    kind: OpKind.SMART_ROLLUP_TIMEOUT,
    rollup: 'sr1rollup',
    stakers: { alice: 'tz1alice', bob: 'tz1bob' },
  },
  {
    kind: OpKind.DAL_PUBLISH_COMMITMENT,
    slot_header: { slot_index: 0, commitment: 'sh1commitment', commitment_proof: 'proof' },
  },
] satisfies WalletPartialTezosOperation[];

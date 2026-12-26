import { packDataBytes, type MichelsonData } from '@taquito/michel-codec';
import type {
  OperationContentsDalPublishCommitment,
  OperationContentsDelegation,
  OperationContentsIncreasePaidStorage,
  OperationContentsOrigination,
  OperationContentsRegisterGlobalConstant,
  OperationContentsReveal,
  OperationContentsSetDepositsLimit,
  OperationContentsSmartRollupAddMessages,
  OperationContentsSmartRollupCement,
  OperationContentsSmartRollupExecuteOutboxMessage,
  OperationContentsSmartRollupOriginate,
  OperationContentsSmartRollupPublish,
  OperationContentsSmartRollupRecoverBond,
  OperationContentsSmartRollupRefute,
  OperationContentsSmartRollupTimeout,
  OperationContentsTransaction,
  OperationContentsTransferTicket,
  OperationContentsUpdateCompanionKey,
  OperationContentsUpdateConsensusKey,
} from '@taquito/rpc';

type ManagerFields = 'source' | 'fee' | 'counter' | 'gas_limit' | 'storage_limit';

/** A manager operation without the fields the wallet owns: source, fee and counter. */
type WalletManager<T extends Record<ManagerFields, string>> = Omit<T, ManagerFields> &
  Partial<Pick<T, 'gas_limit' | 'storage_limit'>> & {
    source?: never;
    fee?: never;
    counter?: never;
  };

/**
 * A manager operation as a dApp may request it from a wallet. It is the `@taquito/rpc` operation
 * contents type without `source`, `fee` and `counter`, and with optional `gas_limit` and
 * `storage_limit`. An origination must include its script.
 *
 * This is a shape, not proof that addresses, keys or proofs are valid or that the protocol
 * accepts the operation.
 *
 * @example
 * ```typescript
 * import { OpKind } from '@taquito/rpc';
 * import type { WalletPartialTezosOperation } from '@taquito/wallet-requests';
 *
 * const transfer: WalletPartialTezosOperation = {
 *   kind: OpKind.TRANSACTION,
 *   amount: '1000000',
 *   destination: 'tz1VSUr8wwNhLAzempoch5d6hLRiTh8Cjcjb',
 * };
 * ```
 */
export type WalletPartialTezosOperation =
  | WalletManager<OperationContentsTransaction>
  | (WalletManager<OperationContentsOrigination> &
      Required<Pick<OperationContentsOrigination, 'script'>>)
  | WalletManager<OperationContentsDelegation>
  | WalletManager<OperationContentsReveal>
  | WalletManager<OperationContentsSetDepositsLimit>
  | WalletManager<OperationContentsRegisterGlobalConstant>
  | WalletManager<OperationContentsTransferTicket>
  | WalletManager<OperationContentsIncreasePaidStorage>
  | WalletManager<OperationContentsUpdateConsensusKey>
  | WalletManager<OperationContentsUpdateCompanionKey>
  | WalletManager<OperationContentsSmartRollupOriginate>
  | WalletManager<OperationContentsSmartRollupAddMessages>
  | WalletManager<OperationContentsSmartRollupExecuteOutboxMessage>
  | WalletManager<OperationContentsSmartRollupPublish>
  | WalletManager<OperationContentsSmartRollupCement>
  | WalletManager<OperationContentsSmartRollupRecoverBond>
  | WalletManager<OperationContentsSmartRollupRefute>
  | WalletManager<OperationContentsSmartRollupTimeout>
  | WalletManager<OperationContentsDalPublishCommitment>;

declare const validatedWalletOperation: unique symbol;
declare class WalletOperationValidation {
  private readonly [validatedWalletOperation]: true;
}

/**
 * A {@link WalletPartialTezosOperation} that passed {@link isPartialTezosOperation}. The mark
 * exists only in TypeScript. It describes the value at the time of the check; revalidate after
 * changing or copying the operation.
 *
 * @example
 * ```typescript
 * import {
 *   isPartialTezosOperation,
 *   type ValidatedWalletPartialTezosOperation,
 * } from '@taquito/wallet-requests';
 *
 * const operation: unknown = request.operationDetails[0];
 * if (isPartialTezosOperation(operation)) {
 *   const checked: ValidatedWalletPartialTezosOperation = operation;
 * }
 * ```
 */
export type ValidatedWalletPartialTezosOperation = WalletPartialTezosOperation &
  WalletOperationValidation;

type Parser = (value: unknown, strict: boolean, depth: number) => unknown;
type Field = Parser | { parse: Parser; optional: true };

// Counts nested objects and arrays. Deep enough for compiled contracts, shallow enough to stay
// clear of the JavaScript stack limit.
const MAX_DEPTH = 1000;

const optional = (parse: Parser): Field => ({ parse, optional: true });
const invalid = (): never => {
  throw new TypeError('Invalid operation field');
};
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const ownDataValue = (value: object, key: PropertyKey): unknown => {
  const property = Object.getOwnPropertyDescriptor(value, key);
  if (!property || !('value' in property)) {
    return invalid();
  }
  return property.value;
};

const text: Parser = (value) => (typeof value === 'string' && value.length > 0 ? value : invalid());
const integer: Parser = (value) =>
  typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value) ? value : invalid();
const natural: Parser = (value) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : invalid();
const hex: Parser = (value) =>
  typeof value === 'string' && /^(?:[a-fA-F0-9]{2})*$/.test(value) ? value : invalid();
const oneOf =
  (...values: string[]): Parser =>
  (value) =>
    typeof value === 'string' && values.includes(value) ? value : invalid();

const knownPrimitives = new Set<string>();
const primitive: Parser = (value) => {
  if (typeof value !== 'string') {
    return invalid();
  }
  if (!knownPrimitives.has(value)) {
    try {
      // Asks the codec whether it has a tag for the name. The unit arguments also satisfy the
      // typed encoding the codec applies to PUSH.
      packDataBytes({
        prim: value,
        args: [{ prim: 'unit' }, { prim: 'Unit' }],
      } as unknown as MichelsonData);
    } catch {
      return invalid();
    }
    knownPrimitives.add(value);
  }
  return value;
};

const array =
  (parse: Parser): Parser =>
  (value, strict, depth) => {
    if (!Array.isArray(value) || depth >= MAX_DEPTH) {
      return invalid();
    }
    if (
      strict &&
      (Object.getPrototypeOf(value) !== Array.prototype ||
        Reflect.ownKeys(value).length !== value.length + 1)
    ) {
      return invalid();
    }
    const result: unknown[] = [];
    for (let index = 0; index < value.length; index++) {
      if (strict && !Object.prototype.propertyIsEnumerable.call(value, index)) {
        return invalid();
      }
      result.push(parse(ownDataValue(value, index), strict, depth + 1));
    }
    return result;
  };

const shape =
  (fields: Record<string, Field>): Parser =>
  (value, strict, depth) => {
    if (!isRecord(value) || depth >= MAX_DEPTH) {
      return invalid();
    }
    if (
      strict &&
      Reflect.ownKeys(value).some(
        (key) =>
          typeof key !== 'string' ||
          !Object.prototype.hasOwnProperty.call(fields, key) ||
          Object.getOwnPropertyDescriptor(value, key)?.enumerable !== true
      )
    ) {
      return invalid();
    }
    const result: Record<string, unknown> = {};
    for (const [name, field] of Object.entries(fields)) {
      if (typeof field !== 'function' && !Object.prototype.hasOwnProperty.call(value, name)) {
        continue;
      }
      const fieldValue = ownDataValue(value, name);
      if (typeof field !== 'function' && !strict && fieldValue === undefined) {
        continue;
      }
      const parse = typeof field === 'function' ? field : field.parse;
      result[name] = parse(fieldValue, strict, depth + 1);
    }
    return result;
  };

const micheline: Parser = (value, strict, depth) => {
  if (Array.isArray(value)) {
    return array(micheline)(value, strict, depth);
  }
  if (!isRecord(value)) {
    return invalid();
  }
  const tags = ['int', 'string', 'bytes', 'prim'].filter((tag) =>
    Object.prototype.hasOwnProperty.call(value, tag)
  );
  if (tags.length !== 1) {
    return invalid();
  }
  switch (tags[0]) {
    case 'int':
      return shape({ int: (v) => (typeof v === 'string' && /^-?\d+$/.test(v) ? v : invalid()) })(
        value,
        strict,
        depth
      );
    case 'string':
      return shape({ string: (v) => (typeof v === 'string' ? v : invalid()) })(
        value,
        strict,
        depth
      );
    case 'bytes':
      return shape({ bytes: hex })(value, strict, depth);
    default:
      return shape({
        prim: primitive,
        args: optional(array(micheline)),
        annots: optional(array(text)),
      })(value, strict, depth);
  }
};

const byKind =
  (key: string, variants: Record<string, Record<string, Field>>): Parser =>
  (value, strict, depth) => {
    if (!isRecord(value)) {
      return invalid();
    }
    const kind = ownDataValue(value, key);
    if (typeof kind !== 'string' || !Object.prototype.hasOwnProperty.call(variants, kind)) {
      return invalid();
    }
    return shape({ [key]: oneOf(kind), ...variants[kind] })(value, strict, depth);
  };

const revealProof = byKind('reveal_proof_kind', {
  raw_data_proof: { raw_data: hex },
  metadata_proof: {},
  dal_page_proof: {
    dal_page_id: shape({ published_level: natural, slot_index: natural, page_index: natural }),
    dal_proof: hex,
  },
  dal_parameters_proof: {},
});
const inputProof = byKind('input_proof_kind', {
  inbox_proof: { level: natural, message_counter: integer, serialized_proof: hex },
  reveal_proof: { reveal_proof: revealProof },
  first_input: {},
});
const refutation = byKind('refutation_kind', {
  start: { player_commitment_hash: text, opponent_commitment_hash: text },
  move: {
    choice: integer,
    step: (step, strict, depth) =>
      Array.isArray(step)
        ? array(shape({ state: optional(text), tick: integer }))(step, strict, depth)
        : shape({ pvm_step: hex, input_proof: optional(inputProof) })(step, strict, depth),
  },
});

const operationFields: Record<`${WalletPartialTezosOperation['kind']}`, Record<string, Field>> = {
  transaction: {
    amount: integer,
    destination: text,
    parameters: optional(shape({ entrypoint: text, value: micheline })),
  },
  origination: {
    balance: integer,
    delegate: optional(text),
    script: shape({ code: array(micheline), storage: micheline }),
  },
  delegation: { delegate: optional(text) },
  reveal: { public_key: text, proof: optional(text) },
  set_deposits_limit: { limit: optional(integer) },
  register_global_constant: { value: micheline },
  transfer_ticket: {
    ticket_contents: micheline,
    ticket_ty: micheline,
    ticket_ticketer: text,
    ticket_amount: integer,
    destination: text,
    entrypoint: text,
  },
  increase_paid_storage: { amount: integer, destination: text },
  update_consensus_key: { pk: text, proof: optional(text) },
  update_companion_key: { pk: text, proof: optional(text) },
  smart_rollup_originate: {
    pvm_kind: oneOf('wasm_2_0_0', 'arith', 'riscv'),
    kernel: hex,
    parameters_ty: micheline,
    whitelist: optional(array(text)),
  },
  smart_rollup_add_messages: { message: array(hex) },
  smart_rollup_execute_outbox_message: {
    rollup: text,
    cemented_commitment: text,
    output_proof: hex,
  },
  smart_rollup_publish: {
    rollup: text,
    commitment: shape({
      compressed_state: text,
      inbox_level: natural,
      predecessor: text,
      number_of_ticks: integer,
    }),
  },
  smart_rollup_cement: { rollup: text },
  smart_rollup_recover_bond: { rollup: text, staker: text },
  smart_rollup_refute: { rollup: text, opponent: text, refutation },
  smart_rollup_timeout: { rollup: text, stakers: shape({ alice: text, bob: text }) },
  dal_publish_commitment: {
    slot_header: shape({ slot_index: natural, commitment: text, commitment_proof: text }),
  },
};

// Sanitizing drops a malformed optional limit instead of rejecting the operation.
const lenientInteger: Parser = (value, strict, depth) => {
  try {
    return integer(value, strict, depth);
  } catch {
    return undefined;
  }
};

const withLimits = (limit: Parser): Parser =>
  byKind(
    'kind',
    Object.fromEntries(
      Object.entries(operationFields).map(([kind, fields]) => [
        kind,
        { ...fields, gas_limit: optional(limit), storage_limit: optional(limit) },
      ])
    )
  );
const strictOperation = withLimits(integer);
const lenientOperation = withLimits(lenientInteger);

const parseOperation = (value: unknown, strict: boolean): WalletPartialTezosOperation => {
  const parse = strict ? strictOperation : lenientOperation;
  const result = parse(value, strict, 0) as Record<string, unknown>;
  for (const name of ['gas_limit', 'storage_limit']) {
    if (result[name] === undefined) {
      delete result[name];
    }
  }
  return result as WalletPartialTezosOperation;
};

/**
 * Checks that a value is a {@link WalletPartialTezosOperation} with nothing else in it.
 *
 * The check fails on dApp-supplied `source`, `fee` or `counter`, on unknown properties, on
 * operation kinds other than the supported manager operations, on Micheline primitives that
 * `@taquito/michel-codec` does not know, and on accessors, symbol keys, non-enumerable fields
 * or array elements, sparse arrays and non-plain objects, so a value that passes serializes to
 * JSON with the same fields.
 * A Proxy can show the check different values than later reads see, so check data from
 * `JSON.parse` or the sanitized copy rather than an object another script handed over.
 * Optional fields must be absent or hold a value; a present `undefined` fails.
 *
 * Pass plain JSON data, such as a request's `operationDetails`. Micheline built with
 * michel-codec's `Parser` carries symbol-keyed source locations and fails; run it through
 * {@link sanitizePartialTezosOperations} first.
 *
 * @param value an operation from a dApp request
 * @returns whether `value` is a supported wallet operation
 *
 * @example
 * ```typescript
 * import { isPartialTezosOperation } from '@taquito/wallet-requests';
 *
 * if (!request.operationDetails.every(isPartialTezosOperation)) {
 *   // Reject the request
 * }
 * ```
 */
export const isPartialTezosOperation = (
  value: unknown
): value is ValidatedWalletPartialTezosOperation => {
  try {
    parseOperation(value, true);
    return true;
  } catch {
    return false;
  }
};

/**
 * Copies a batch of requested operations, keeping only the supported fields of each
 * {@link WalletPartialTezosOperation}.
 *
 * The copy drops `source`, `fee`, `counter`, unknown properties, optional fields set to
 * `undefined`, and `gas_limit` or `storage_limit` values that are not canonical nonnegative
 * integer strings such as `"0"` or `"100"`. It never drops an operation. An unsupported kind or
 * a missing or malformed required field rejects the whole batch with the index of the
 * operation. It does not modify the input.
 *
 * @param operations the operations of a dApp request
 * @returns fresh operations
 * @throws {@link TypeError} `Invalid wallet operation at index <n>` for the first operation that
 * cannot be kept
 *
 * @example
 * ```typescript
 * import { sanitizePartialTezosOperations } from '@taquito/wallet-requests';
 *
 * const operations = sanitizePartialTezosOperations(request.operationDetails);
 * // Add source, fee and counter, estimate, and show the operations for approval.
 * ```
 */
export const sanitizePartialTezosOperations = (
  operations: readonly unknown[]
): WalletPartialTezosOperation[] => {
  if (!Array.isArray(operations)) {
    throw new TypeError('Expected an operation array');
  }
  const result: WalletPartialTezosOperation[] = [];
  for (let index = 0; index < operations.length; index++) {
    try {
      result.push(parseOperation(ownDataValue(operations, index), false));
    } catch {
      throw new TypeError(`Invalid wallet operation at index ${index}`);
    }
  }
  return result;
};

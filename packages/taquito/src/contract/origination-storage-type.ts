import {
  Expr,
  assertMichelsonBigMapStorableType,
  assertMichelsonComparableType,
  assertMichelsonPassableType,
  assertMichelsonStorableType,
  isMichelsonType,
} from '@taquito/michel-codec';
import { InvalidCodeParameter } from './errors';

// Global constants are not expanded yet. Put in values that pass michel-codec's checks: `unit`
// for a type and `0` for a Sapling memo size, which isStorageType has already checked.
// MichelCodecParser checks the type again after it expands constants.
// michel-codec's type class checks skip sequence-form pairs, so those are checked as `pair`.
function withConstantPlaceholders(node: Expr): Expr {
  if (Array.isArray(node)) return { prim: 'pair', args: node.map(withConstantPlaceholders) };
  if (!('prim' in node)) return node;
  if (node.prim === 'constant') return { prim: 'unit' };
  if (node.prim.startsWith('sapling_')) return { ...node, args: [{ int: '0' }] };
  return node.args === undefined
    ? node
    : { ...node, args: node.args.map(withConstantPlaceholders) };
}

// Carries michel-codec's reason for a failed type class check up to requireStorageType.
class TypeClassFailure {
  constructor(readonly reason: string) {}
}

// Runs a michel-codec type class check, such as comparable or passable. A failure throws
// TypeClassFailure, which ends the whole check like a false result would.
function satisfies(check: (ex: Expr) => boolean, node: Expr): boolean {
  try {
    return check(withConstantPlaceholders(node));
  } catch (err) {
    throw new TypeClassFailure(err instanceof Error ? err.message : String(err));
  }
}

function isPairArgs(args: unknown[]): boolean {
  if (args.length < 2) return false;
  for (const arg of args) {
    if (!isStorageType(arg)) return false;
  }
  return true;
}

function isConstantArgs(args: unknown[]): boolean {
  const [hash] = args;
  return (
    args.length === 1 &&
    typeof hash === 'object' &&
    hash !== null &&
    !Array.isArray(hash) &&
    !('prim' in hash) &&
    !('bytes' in hash) &&
    !('int' in hash) &&
    'string' in hash &&
    typeof hash.string === 'string' &&
    hash.string.length > 0
  );
}

// Octez accepts memo sizes 0 to 65535, also spelled `008` or `-0`, and rejects others with
// invalid_syntactic_constant.
const MAX_MEMO_SIZE = 65535;

function isMemoSize(node: unknown): boolean {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return false;
  if ('prim' in node) return node.prim === 'constant' && isStorageType(node);
  if (
    'bytes' in node ||
    'string' in node ||
    !('int' in node) ||
    typeof node.int !== 'string' ||
    !/^-?[0-9]+$/.test(node.int)
  )
    return false;
  const size = Number(node.int);
  return size >= 0 && size <= MAX_MEMO_SIZE;
}

// Constants and legacy types can occur before the encoder has a fully expanded type.
function isStorageType(node: unknown): node is Expr {
  if (!node || typeof node !== 'object') return false;
  if (Array.isArray(node)) return isPairArgs(node);
  if (!('prim' in node) || typeof node.prim !== 'string') return false;
  // Raw scripts can reach the forger directly. A type node must have a single Micheline kind.
  if ('bytes' in node || 'string' in node || 'int' in node) return false;
  if (
    'annots' in node &&
    node.annots !== undefined &&
    (!Array.isArray(node.annots) || !node.annots.every((annot) => typeof annot === 'string'))
  )
    return false;
  const args = 'args' in node && node.args !== undefined ? node.args : [];
  if (!Array.isArray(args)) return false;
  const count = args.length;
  switch (node.prim) {
    case 'constant':
      return isConstantArgs(args);
    case 'sapling_state':
    case 'sapling_transaction':
    case 'sapling_transaction_deprecated':
      return count === 1 && isMemoSize(args[0]);
    case 'pair':
      return isPairArgs(args);
    case 'map':
      return (
        count === 2 &&
        isStorageType(args[0]) &&
        satisfies(assertMichelsonComparableType, args[0]) &&
        isStorageType(args[1])
      );
    case 'big_map':
      return (
        count === 2 &&
        isStorageType(args[0]) &&
        satisfies(assertMichelsonComparableType, args[0]) &&
        isStorageType(args[1]) &&
        satisfies(assertMichelsonBigMapStorableType, args[1])
      );
    case 'or':
    case 'lambda':
      return count === 2 && isStorageType(args[0]) && isStorageType(args[1]);
    case 'set':
    case 'ticket':
    case 'ticket_deprecated':
      return (
        count === 1 && isStorageType(args[0]) && satisfies(assertMichelsonComparableType, args[0])
      );
    case 'contract':
      return (
        count === 1 && isStorageType(args[0]) && satisfies(assertMichelsonPassableType, args[0])
      );
    case 'option':
    case 'list':
      return count === 1 && isStorageType(args[0]);
    default:
      return count === 0 && isMichelsonType({ prim: node.prim });
  }
}

// The storage section check of michel-codec's assertMichelsonContract: no `operation`, and no
// `contract` outside a lambda. Octez rejects both (unexpected_operation, unexpected_contract).
export function requireStorageType(node: unknown, code: object[]): Expr {
  const message = 'The storage section must contain one Michelson type';
  try {
    if (isStorageType(node) && satisfies(assertMichelsonStorableType, node)) {
      return node;
    }
  } catch (err) {
    if (err instanceof TypeClassFailure) {
      throw new InvalidCodeParameter(`${message}: ${err.reason}`, code);
    }
    throw err;
  }
  throw new InvalidCodeParameter(message, code);
}

export function getOriginationStorageType(code: object[]): Expr {
  const section = code.find(
    (node) => node && typeof node === 'object' && 'prim' in node && node.prim === 'storage'
  );
  if (!section) {
    throw new InvalidCodeParameter('The storage section is missing from the script', code);
  }
  const args = 'args' in section ? section.args : undefined;
  if (!Array.isArray(args) || args.length !== 1) {
    throw new InvalidCodeParameter('The storage section must contain one Michelson type', code);
  }
  return requireStorageType(args[0], code);
}

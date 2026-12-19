import {
  EntrypointsResponse,
  MichelsonV1Expression,
  MichelsonV1ExpressionExtended,
  ScriptedContracts,
} from '@taquito/rpc';

/**
 * Compact on-chain view descriptor containing only type signatures (no instruction body).
 */
export interface ContractAbiView {
  name: string;
  parameter: MichelsonV1Expression;
  returnType: MichelsonV1Expression;
}

/**
 * Compact contract event descriptor extracted from Michelson `EMIT` instructions.
 */
export interface ContractAbiEvent {
  tag?: string;
  type?: MichelsonV1Expression;
}

/**
 * Type-only Michelson ABI descriptor for a Tezos smart contract.
 * Omits the full Michelson `code` instruction body and build-time `storage` snapshot.
 */
export interface ContractAbi {
  parameter: MichelsonV1Expression;
  storage: MichelsonV1Expression;
  views?: ContractAbiView[];
  events?: ContractAbiEvent[];
  entrypoints?: EntrypointsResponse;
}

const isExtendedExpression = (
  expr: MichelsonV1Expression | undefined
): expr is MichelsonV1ExpressionExtended =>
  typeof expr === 'object' && expr !== null && !Array.isArray(expr) && 'prim' in expr;

const getFieldAnnotation = (annots?: string[]): string | undefined => {
  if (!Array.isArray(annots)) {
    return undefined;
  }
  const fieldAnnot = annots.find((annot) => annot.startsWith('%') && annot.length > 1);
  return fieldAnnot ? fieldAnnot.slice(1) : undefined;
};

const stripFieldAnnotation = (
  expr: MichelsonV1ExpressionExtended
): MichelsonV1ExpressionExtended => {
  if (!Array.isArray(expr.annots)) {
    return expr;
  }
  const remainingAnnots = expr.annots.filter((annot) => !annot.startsWith('%'));
  const copy: MichelsonV1ExpressionExtended = { ...expr };
  if (remainingAnnots.length > 0) {
    copy.annots = remainingAnnots;
  } else {
    delete copy.annots;
  }
  return copy;
};

/**
 * Type guard for {@link ContractAbi}.
 */
export function isContractAbi(value: unknown): value is ContractAbi {
  return (
    typeof value === 'object' &&
    value !== null &&
    'parameter' in value &&
    'storage' in value &&
    isExtendedExpression((value as ContractAbi).parameter) &&
    isExtendedExpression((value as ContractAbi).storage)
  );
}

/**
 * Derives the Octez-compatible `EntrypointsResponse` locally from a Michelson `parameter` type,
 * eliminating the need to fetch or bundle `/entrypoints` RPC responses.
 */
export function deriveEntrypoints(parameter: MichelsonV1Expression): EntrypointsResponse {
  const entrypoints: Record<string, MichelsonV1ExpressionExtended> = {};

  const visit = (expr: MichelsonV1Expression, isRoot: boolean) => {
    if (!isExtendedExpression(expr)) {
      return;
    }

    const fieldName = getFieldAnnotation(expr.annots);
    const isOr = expr.prim === 'or' && Array.isArray(expr.args) && expr.args.length === 2;

    if (
      fieldName &&
      !(isRoot && fieldName === 'default' && !isOr) &&
      !Object.prototype.hasOwnProperty.call(entrypoints, fieldName)
    ) {
      Object.defineProperty(entrypoints, fieldName, {
        value: stripFieldAnnotation(expr),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }

    if (isOr && expr.args) {
      visit(expr.args[0], false);
      visit(expr.args[1], false);
    }
  };

  visit(parameter, true);
  return { entrypoints };
}

const extractEmitEvents = (code: MichelsonV1Expression): ContractAbiEvent[] => {
  const events: ContractAbiEvent[] = [];
  const seen = new Set<string>();

  const walk = (node: MichelsonV1Expression) => {
    if (Array.isArray(node)) {
      for (const item of node) {
        walk(item);
      }
      return;
    }
    if (!isExtendedExpression(node)) {
      return;
    }
    if (node.prim === 'EMIT') {
      const tag = node.annots?.[0];
      const type = node.args?.[0];
      const key = `${tag ?? ''}:${JSON.stringify(type ?? null)}`;
      if (!seen.has(key)) {
        seen.add(key);
        const event: ContractAbiEvent = {};
        if (tag !== undefined) {
          event.tag = tag;
        }
        if (type !== undefined) {
          event.type = type;
        }
        events.push(event);
      }
      return;
    }
    if (Array.isArray(node.args)) {
      for (const arg of node.args) {
        walk(arg);
      }
    }
  };

  walk(code);
  return events;
};

/**
 * Extracts a compact, type-only {@link ContractAbi} from a full RPC `ScriptedContracts` payload.
 * Strips the Michelson `code` instruction body, view instruction bodies, and `storage` snapshot.
 */
export function extractContractAbi(
  script: ScriptedContracts,
  entrypoints?: EntrypointsResponse
): ContractAbi {
  if (!script || !Array.isArray(script.code)) {
    throw new Error('Cannot extract ContractAbi: script.code must be an array');
  }

  const parameterSection = script.code.find(
    (section): section is MichelsonV1ExpressionExtended =>
      isExtendedExpression(section) && section.prim === 'parameter'
  );
  const storageSection = script.code.find(
    (section): section is MichelsonV1ExpressionExtended =>
      isExtendedExpression(section) && section.prim === 'storage'
  );

  if (!parameterSection?.args?.[0]) {
    throw new Error('Cannot extract ContractAbi: missing "parameter" section in script.code');
  }
  if (!storageSection?.args?.[0]) {
    throw new Error('Cannot extract ContractAbi: missing "storage" section in script.code');
  }

  const abi: ContractAbi = {
    parameter: parameterSection.args[0],
    storage: storageSection.args[0],
  };

  const views: ContractAbiView[] = [];
  for (const section of script.code) {
    if (
      isExtendedExpression(section) &&
      section.prim === 'view' &&
      Array.isArray(section.args) &&
      section.args.length >= 3 &&
      typeof section.args[0] === 'object' &&
      section.args[0] !== null &&
      'string' in section.args[0] &&
      typeof section.args[0].string === 'string'
    ) {
      views.push({
        name: section.args[0].string,
        parameter: section.args[1],
        returnType: section.args[2],
      });
    }
  }
  if (views.length > 0) {
    abi.views = views;
  }

  const codeSection = script.code.find(
    (section): section is MichelsonV1ExpressionExtended =>
      isExtendedExpression(section) && section.prim === 'code'
  );
  if (codeSection?.args) {
    const events = extractEmitEvents(codeSection.args);
    if (events.length > 0) {
      abi.events = events;
    }
  }

  if (entrypoints) {
    abi.entrypoints = entrypoints;
  }

  return abi;
}

/**
 * Synthesizes a minimal `ScriptedContracts` structure from a {@link ContractAbi}
 * that satisfies `Schema`, `ParameterSchema`, `ViewSchema`, `EventSchema`, and `ContractAbstraction`.
 */
export function abiToScript(abi: ContractAbi): ScriptedContracts {
  const code: MichelsonV1Expression[] = [
    { prim: 'parameter', args: [abi.parameter] },
    { prim: 'storage', args: [abi.storage] },
  ];

  if (abi.events && abi.events.length > 0) {
    const emitStubs: MichelsonV1ExpressionExtended[] = abi.events.map((event) => {
      const stub: MichelsonV1ExpressionExtended = { prim: 'EMIT' };
      if (event.tag !== undefined) {
        stub.annots = [event.tag];
      }
      if (event.type !== undefined) {
        stub.args = [event.type];
      }
      return stub;
    });
    code.push({ prim: 'code', args: [emitStubs] });
  }

  if (abi.views && abi.views.length > 0) {
    for (const view of abi.views) {
      code.push({
        prim: 'view',
        args: [{ string: view.name }, view.parameter, view.returnType, []],
      });
    }
  }

  return {
    code,
    storage: { prim: 'Unit' },
  };
}

/**
 * Formats extracted contract ABIs as a ready-to-import TypeScript module or JSON document.
 */
export function formatContractAbisModule(
  abis: Record<string, ContractAbi>,
  format: 'ts' | 'json' = 'ts'
): string {
  const serialized = JSON.stringify(abis, null, 2);
  if (format === 'json') {
    return `${serialized}\n`;
  }
  return [
    `import type { ContractsAbiData } from '@taquito/contracts-library';`,
    '',
    `export const contractsAbi: ContractsAbiData = ${serialized};`,
    '',
  ].join('\n');
}

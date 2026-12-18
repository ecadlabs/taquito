/**
 * @packageDocumentation
 * @module @taquito/contracts-library
 */

import { EntrypointsResponse, ScriptedContracts } from '@taquito/rpc';
import { Extension, Context } from '@taquito/taquito';
import { validateAddress, ValidationResult } from '@taquito/utils';
import { InvalidScriptFormatError } from './errors';
import { ReadWrapperContractsLibrary } from './read-provider-wrapper';
import { InvalidAddressError } from '@taquito/core';
import {
  abiToScript,
  ContractAbi,
  deriveEntrypoints,
  isContractAbi,
} from './abi';

export { VERSION } from './version';
export {
  abiToScript,
  deriveEntrypoints,
  extractContractAbi,
  formatContractAbisModule,
  isContractAbi,
} from './abi';
export type { ContractAbi, ContractAbiEvent, ContractAbiView } from './abi';
export { InvalidScriptFormatError } from './errors';

export interface LegacyContractData {
  script: ScriptedContracts;
  entrypoints: EntrypointsResponse;
}

export interface AbiContractData {
  abi: ContractAbi;
}

export type ContractEntry = LegacyContractData | AbiContractData | ContractAbi;

export interface ContractsData {
  [contractAddress: string]: ContractEntry;
}

export interface ContractsAbiData {
  [contractAddress: string]: ContractAbi;
}

interface StoredContractsData {
  [contractAddress: string]: LegacyContractData;
}

/**
 * Allows specifying static contract data (full script + entrypoints or compact type-only ABI)
 * so Taquito can instantiate contracts without fetching scripts and entrypoints over the network.
 *
 * @example
 * ```ts
 * import { ContractsLibrary } from '@taquito/contracts-library';
 * import { TezosToolkit } from '@taquito/taquito';
 *
 * const Tezos = new TezosToolkit('rpcUrl');
 * const contractsLibrary = new ContractsLibrary();
 *
 * // Compact type-only ABI (no Michelson code body, storage snapshot, or separate entrypoints needed):
 * contractsLibrary.addContract({
 *   KT1...: {
 *     parameter: { prim: 'or', args: [{ prim: 'int', annots: ['%decrement'] }, { prim: 'int', annots: ['%increment'] }] },
 *     storage: { prim: 'int' },
 *   },
 * });
 *
 * Tezos.addExtension(contractsLibrary);
 * ```
 */
export class ContractsLibrary implements Extension {
  private _contractsLibrary: StoredContractsData = {};
  private _abiContracts = new Set<string>();

  /**
   * Saves one or more contracts in the library.
   * Accepts either legacy `{ script, entrypoints }` objects or compact type-only {@link ContractAbi}
   * descriptors (`{ parameter, storage, views?, events?, entrypoints? }` or `{ abi }`).
   *
   * @param contract Map of contract address to contract script/entrypoints or compact ABI descriptor.
   * @throws InvalidAddressError If a contract address is not valid
   * @throws InvalidScriptFormatError If a contract entry is not in the expected format
   */
  addContract(contract: ContractsData) {
    for (const contractAddress in contract) {
      this.validateContractAddress(contractAddress);
      const entry = contract[contractAddress];
      const { data, isAbi } = this.normalizeContractEntry(entry, contractAddress);
      this._contractsLibrary[contractAddress] = data;
      if (isAbi) {
        this._abiContracts.add(contractAddress);
      } else {
        this._abiContracts.delete(contractAddress);
      }
    }
  }

  /**
   * Convenience method to register one or more contracts using compact type-only {@link ContractAbi} descriptors.
   *
   * @param contracts Map of contract address to {@link ContractAbi}
   * @throws InvalidAddressError If a contract address is not valid
   * @throws InvalidScriptFormatError If an ABI descriptor is invalid
   */
  addContractAbi(contracts: ContractsAbiData) {
    this.addContract(contracts);
  }

  getContract(contractAddress: string): LegacyContractData {
    return this._contractsLibrary[contractAddress];
  }

  /**
   * Returns true if the registered contract was added as a compact type-only ABI
   * (without a bundled storage snapshot).
   */
  isAbiContract(contractAddress: string): boolean {
    return this._abiContracts.has(contractAddress);
  }

  configureContext(context: Context) {
    context.registerProviderDecorator((context: Context) => {
      context.readProvider = new ReadWrapperContractsLibrary(context.readProvider, this);
      return context;
    });
  }

  private normalizeContractEntry(
    entry: ContractEntry,
    address: string
  ): { data: LegacyContractData; isAbi: boolean } {
    if (entry && typeof entry === 'object' && 'abi' in entry) {
      if (!isContractAbi(entry.abi)) {
        throw new InvalidScriptFormatError(
          `Invalid ABI format of ${address}: expected "parameter" and "storage" Michelson type expressions.`,
          entry.abi as unknown as ScriptedContracts,
          address
        );
      }
      return {
        isAbi: true,
        data: {
          script: abiToScript(entry.abi),
          entrypoints: entry.abi.entrypoints ?? deriveEntrypoints(entry.abi.parameter),
        },
      };
    }

    if (isContractAbi(entry)) {
      return {
        isAbi: true,
        data: {
          script: abiToScript(entry),
          entrypoints: entry.entrypoints ?? deriveEntrypoints(entry.parameter),
        },
      };
    }

    const legacy = entry as LegacyContractData;
    this.validateContractScriptFormat(legacy?.script, address);
    return {
      isAbi: false,
      data: {
        script: legacy.script,
        entrypoints: legacy.entrypoints,
      },
    };
  }

  private validateContractAddress(address: string) {
    const addressValidation = validateAddress(address);
    if (addressValidation !== ValidationResult.VALID) {
      throw new InvalidAddressError(address, addressValidation);
    }
  }

  private validateContractScriptFormat(script: ScriptedContracts, address: string) {
    if (!script || !script.code) {
      throw new InvalidScriptFormatError(
        `Invalid script format of ${address} missing property "code". Valid script can be retrieved from "TezosToolkit.rpc.getNormalizedScript(${address})".`,
        script,
        address
      );
    }
  }
}

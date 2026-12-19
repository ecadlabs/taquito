import { validateBlock, ValidationResult } from '@taquito/utils';
import {
  BlockResponse,
  BigMapPagination,
  EntrypointsResponse,
  MichelsonV1Expression,
  SaplingDiffResponse,
  ScriptedContracts,
  AILaunchCycleResponse,
} from '@taquito/rpc';
import type BigNumberJs from 'bignumber.js';
type BigNumber = InstanceType<typeof BigNumberJs>;

export type BigMapQuery = {
  id: string;
  expr: string;
};

export type SaplingStateQuery = {
  id: string;
};

// A block identifier can be a level, head, a block hash, or an ancestor of head or a block hash.
// For example, `head~2` and `B...~2` both select the block two levels before the named block.
export type BlockIdentifier = 'head' | `head~${number}` | `B${string}` | number;

export const isBlockHashIdentifier = (block: string): block is `B${string}` => {
  return validateBlock(block) === ValidationResult.VALID;
};

export interface BlockConfirmationSummary {
  hash: string;
  header: {
    level: number;
    predecessor: string;
  };
  operationHashes: string[][];
}

export interface TzReadProvider {
  /**
   * The spendable balance of a contract (in mutez), also known as liquid balance. Corresponds to tez owned by the contract that are neither staked, nor in unstaked requests, nor in frozen bonds. Identical to the 'spendable' RPC.
   * @param address address from which we want to retrieve the spendable balance
   * @param block from which we want to retrieve the balance
   * @returns the balance in mutez
   */
  getBalance(address: string, block: BlockIdentifier): Promise<BigNumber>;
  /**
   * The spendable balance of a contract (in mutez), also known as liquid balance. Corresponds to tez owned by the contract that are neither staked, nor in unstaked requests, nor in frozen bonds. Identical to the 'balance' RPC.
   * @param address address from which we want to retrieve the spendable balance
   * @param block from which we want to retrieve the balance
   * @returns the balance in mutez
   */
  getSpendable(address: string, block: BlockIdentifier): Promise<BigNumber>;
  /**
   * Access the delegate of a contract, if any.
   * @param address contract address from which we want to retrieve the delegate (baker)
   * @param block from which we want to retrieve the delegate
   * @returns the public key hash of the delegate or null if no delegate
   */
  getDelegate(address: string, block: BlockIdentifier): Promise<string | null>;

  /**
   * Access the next protocol hash
   * @param block from which we want to retrieve the next protocol hash
   */
  getNextProtocol(block: BlockIdentifier): Promise<string>;

  /**
   * Access protocol constants used in Taquito
   * @param block from which we want to retrieve the constants
   */
  getProtocolConstants(block: BlockIdentifier): Promise<{
    time_between_blocks?: BigNumber[];
    minimal_block_delay?: BigNumber;
    hard_gas_limit_per_operation: BigNumber;
    hard_gas_limit_per_block: BigNumber;
    hard_storage_limit_per_operation: BigNumber;
    cost_per_byte: BigNumber;
    smart_rollup_origination_size: number;
  }>;

  /**
   * Access the script (code and storage) of a smart contract
   * @param contract contract address from which we want to retrieve the script
   * @param block from which we want to retrieve the storage value
   * @returns Note: The code must be in the JSON format and not contain global constant
   */
  getScript(contract: string, block: BlockIdentifier): Promise<ScriptedContracts>;

  /**
   * Access the storage of a contract
   * @param contract contract address from which we want to retrieve the storage
   * @param block from which we want to retrieve the storage value
   */
  getStorage(contract: string, block: BlockIdentifier): Promise<MichelsonV1Expression>;

  /**
   * Access the block hash. Contract confirmation uses `<block hash>~<distance>` to read an ancestor.
   */
  getBlockHash(block: BlockIdentifier): Promise<string>;

  /**
   * Access the block level
   */
  getBlockLevel(block: BlockIdentifier): Promise<number>;

  /**
   * Access the counter of an address
   * @param pkh from which we want to retrieve the counter
   * @param block from which we want to retrieve the counter
   */
  getCounter(pkh: string, block: BlockIdentifier): Promise<string>;

  /**
   * Access the timestamp of a block
   * @param block from which we want to retrieve the timestamp
   * @returns date ISO format zero UTC offset ("2022-01-19T22:37:07Z")
   */
  getBlockTimestamp(block: BlockIdentifier): Promise<string>;

  /**
   * Access the value associated with a key in a big map.
   * @param bigMapQuery Big Map ID and Expression hash to query (A b58check encoded Blake2b hash of the expression)
   * @param block from which we want to retrieve the big map value
   */
  getBigMapValue(bigMapQuery: BigMapQuery, block: BlockIdentifier): Promise<MichelsonV1Expression>;

  /**
   * Optional. Access one finite page of raw big-map values. The order is unspecified and the keys are not returned.
   * @param id Big Map ID
   * @param page offset and length of the page
   * @param block from which we want to retrieve the big map values
   */
  getBigMapValuesPage?(
    id: string,
    page: BigMapPagination,
    block: BlockIdentifier
  ): Promise<MichelsonV1Expression[]>;

  /**
   * Access the value associated with a sapling state ID.
   * @param saplingStateQuery Sapling state ID query
   * @param block from which we want to retrieve the sapling state
   */
  getSaplingDiffById(
    saplingStateQuery: SaplingStateQuery,
    block: BlockIdentifier
  ): Promise<SaplingDiffResponse>;

  /**
   * Access the sapling state of a smart contract.
   * @param contractAddress The address of the smart contract
   * @param block The block you want to retrieve the sapling state from
   */
  getSaplingDiffByContract(
    contractAddress: string,
    block: BlockIdentifier
  ): Promise<SaplingDiffResponse>;

  /**
   * Return the list of entrypoints of the contract
   * @param contract address of the contract we want to get the entrypoints of
   */
  getEntrypoints(contract: string): Promise<EntrypointsResponse>;

  /**
   * Access the chain id
   */
  getChainId(): Promise<string>;

  /**
   * Indicate if an account is revealed
   * @param publicKeyHash of the account
   * @param block from which we want to know if the account is revealed
   */
  isAccountRevealed(publicKeyHash: string, block: BlockIdentifier): Promise<boolean>;

  /**
   * Return all the information about a block. Contract confirmation may request an ancestor
   * using `<block hash>~<distance>`.
   * @param block from which we want to retrieve the information
   */
  getBlock(block: BlockIdentifier): Promise<BlockResponse>;

  /**
   * Optional. Return minimal block metadata and operation hashes needed to track operation confirmation
   * without downloading full block contents and receipts.
   * @param block from which we want to retrieve the summary
   */
  getBlockConfirmationSummary?(block: BlockIdentifier): Promise<BlockConfirmationSummary>;

  /**
   * Return a list of the ancestors of the given block which, if referred to as the branch in an operation header, are recent enough for that operation to be included in the current block.
   * @param block from which we want to retrieve the information
   */
  getLiveBlocks(block: BlockIdentifier): Promise<string[]>;

  /**
   * Returns the cycle at which the launch of the Adaptive Issuance feature is set to happen. A result of null means that the feature is not yet set to launch.
   * @param block from which we want to retrieve the information
   */
  getAdaptiveIssuanceLaunchCycle(block: BlockIdentifier): Promise<AILaunchCycleResponse>;
}

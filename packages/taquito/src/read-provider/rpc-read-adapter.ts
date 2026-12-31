import { UnsupportedActionError } from '@taquito/core';
import {
  BlockResponse,
  BigMapPagination,
  EntrypointsResponse,
  MichelsonV1Expression,
  RpcClientInterface,
  SaplingDiffResponse,
  ScriptedContracts,
  AILaunchCycleResponse,
} from '@taquito/rpc';
import type BigNumberJs from 'bignumber.js';
type BigNumber = InstanceType<typeof BigNumberJs>;
import {
  BigMapQuery,
  BlockConfirmationSummary,
  BlockIdentifier,
  isBlockHashIdentifier,
  SaplingStateQuery,
  TzReadProvider,
} from './interface';

// How far up the prototype chain `name` is defined: 0 on the object itself.
function definitionDepth(target: object, name: string): number {
  let depth = 0;
  for (let o: object | null = target; o !== null; o = Object.getPrototypeOf(o), depth++) {
    if (Object.prototype.hasOwnProperty.call(o, name)) {
      return depth;
    }
  }
  return Number.POSITIVE_INFINITY;
}

// True when the client has the narrow reads and none of the legacy methods they replace is defined
// closer to the object, so a subclass or an instance overriding only `getContract`, `getBlockHeader`
// or `getBlock` keeps that override.
function prefersNarrowRead(rpc: RpcClientInterface, narrow: string[], legacy: string[]): boolean {
  const record = rpc as unknown as Record<string, unknown>;
  if (!narrow.every((name) => typeof record[name] === 'function')) {
    return false;
  }
  const depth = Math.max(...narrow.map((name) => definitionDepth(rpc, name)));
  return legacy.every((name) => definitionDepth(rpc, name) >= depth);
}

/**
 * Converts calls from TzReadProvider into calls to the wrapped RpcClient in a format it can understand.
 */
export class RpcReadAdapter implements TzReadProvider {
  constructor(private rpc: RpcClientInterface) {}

  /**
   * The spendable balance of a contract (in mutez), also known as liquid balance. Corresponds to tez owned by the contract that are neither staked, nor in unstaked requests, nor in frozen bonds. Identical to the 'spendable' RPC.
   * @param address address from which we want to retrieve the spendable balance
   * @param block from which we want to retrieve the balance
   * @returns the balance in mutez
   */
  async getBalance(address: string, block: BlockIdentifier): Promise<BigNumber> {
    return this.rpc.getBalance(address, { block: String(block) });
  }

  /**
   * The spendable balance of a contract (in mutez), also known as liquid balance. Corresponds to tez owned by the contract that are neither staked, nor in unstaked requests, nor in frozen bonds. Identical to the 'balance' RPC.
   * @param address address from which we want to retrieve the spendable balance
   * @param block from which we want to retrieve the balance
   * @returns the balance in mutez
   */
  async getSpendable(address: string, block: BlockIdentifier): Promise<BigNumber> {
    return this.rpc.getSpendable(address, { block: String(block) });
  }

  /**
   * Access the delegate of a contract, if any.
   * @param address contract address from which we want to retrieve the delegate (baker)
   * @param block from which we want to retrieve the delegate
   * @returns the public key hash of the delegate or null if no delegate
   */
  async getDelegate(address: string, block: BlockIdentifier): Promise<string | null> {
    return this.rpc.getDelegate(address, { block: String(block) });
  }

  /**
   * Access the next protocol hash
   * @param block from which we want to retrieve the next protocol hash
   */
  async getNextProtocol(block: BlockIdentifier): Promise<string> {
    const protocols = await this.rpc.getProtocols({ block: String(block) });
    return protocols.next_protocol;
  }

  /**
   * Access protocol constants used in Taquito
   * @param block from which we want to retrieve the constants
   */
  async getProtocolConstants(block: BlockIdentifier): Promise<{
    time_between_blocks?: BigNumber[];
    minimal_block_delay?: BigNumber | undefined;
    hard_gas_limit_per_operation: BigNumber;
    hard_gas_limit_per_block: BigNumber;
    hard_storage_limit_per_operation: BigNumber;
    cost_per_byte: BigNumber;
    smart_rollup_origination_size: number;
  }> {
    const {
      time_between_blocks,
      minimal_block_delay,
      hard_gas_limit_per_operation,
      hard_gas_limit_per_block,
      hard_storage_limit_per_operation,
      cost_per_byte,
      smart_rollup_origination_size,
    } = await this.rpc.getConstants({ block: String(block) });
    return {
      time_between_blocks,
      minimal_block_delay,
      hard_gas_limit_per_operation,
      hard_gas_limit_per_block,
      hard_storage_limit_per_operation,
      cost_per_byte,
      smart_rollup_origination_size,
    };
  }

  /**
   * Access the script (code and storage) of a smart contract
   * @param contract contract address from which we want to retrieve the script
   * @param block from which we want to retrieve the storage value
   * @returns Note: The code must be in the JSON format and not contain global constant
   */
  async getScript(contract: string, block: BlockIdentifier): Promise<ScriptedContracts> {
    // Not /script: the node returns that one in its stored form, with addresses as bytes and right
    // combs as sequences, while /storage, which later reads use, is in the readable form.
    const { script } = await this.rpc.getContract(contract, { block: String(block) });
    return script;
  }

  /**
   * Access the storage value of a contract
   * @param contract contract address from which we want to retrieve the storage
   * @param block from which we want to retrieve the storage value
   */
  async getStorage(contract: string, block: BlockIdentifier): Promise<MichelsonV1Expression> {
    return this.rpc.getStorage(contract, { block: String(block) });
  }

  /**
   * Access the block hash
   */
  async getBlockHash(block: BlockIdentifier): Promise<string> {
    return this.rpc.getBlockHash({ block: String(block) });
  }

  /**
   * Access the block level
   */
  async getBlockLevel(block: BlockIdentifier): Promise<number> {
    if (prefersNarrowRead(this.rpc, ['getBlockHeaderShell'], ['getBlockHeader'])) {
      const { level } = await this.rpc.getBlockHeaderShell!({ block: String(block) });
      return level;
    }
    const { level } = await this.rpc.getBlockHeader({ block: String(block) });
    return level;
  }

  /**
   * Access the counter of an address
   * @param pkh from which we want to retrieve the counter
   * @param block from which we want to retrieve the counter
   */
  async getCounter(pkh: string, block: BlockIdentifier): Promise<string> {
    // The node has no counter route for originated contracts. Their contract read has no counter,
    // which has always given '0'.
    if (!pkh.startsWith('KT1') && prefersNarrowRead(this.rpc, ['getCounter'], ['getContract'])) {
      const counter = await this.rpc.getCounter!(pkh, { block: String(block) });
      return counter || '0';
    }
    const { counter } = await this.rpc.getContract(pkh, { block: String(block) });
    return counter || '0';
  }

  /**
   * Access the timestamp of a block
   * @param block from which we want to retrieve the timestamp
   * @returns date ISO format zero UTC offset ("2022-01-19T22:37:07Z")
   */
  async getBlockTimestamp(block: BlockIdentifier): Promise<string> {
    if (prefersNarrowRead(this.rpc, ['getBlockHeaderShell'], ['getBlockHeader'])) {
      const { timestamp } = await this.rpc.getBlockHeaderShell!({ block: String(block) });
      return timestamp;
    }
    const { timestamp } = await this.rpc.getBlockHeader({ block: String(block) });
    return timestamp;
  }

  /**
   * Access the value associated with a key in a big map.
   * @param bigMapQuery Big Map ID and Expression hash to query (A b58check encoded Blake2b hash of the expression)
   * @param block from which we want to retrieve the big map value
   */
  async getBigMapValue(
    bigMapQuery: BigMapQuery,
    block: BlockIdentifier
  ): Promise<MichelsonV1Expression> {
    return this.rpc.getBigMapExpr(bigMapQuery.id, bigMapQuery.expr, {
      block: String(block),
    });
  }

  /**
   * Access one finite page of raw big-map values. The order is unspecified and the keys are not returned.
   * @param id Big Map ID
   * @param page offset and length of the page
   * @param block from which we want to retrieve the big map values
   */
  async getBigMapValuesPage(
    id: string,
    page: BigMapPagination,
    block: BlockIdentifier
  ): Promise<MichelsonV1Expression[]> {
    if (typeof this.rpc.getBigMapValuesPage !== 'function') {
      throw new UnsupportedActionError('The RPC client does not support big-map value reads');
    }
    return this.rpc.getBigMapValuesPage(id, page, { block: String(block) });
  }

  /**
   * Access the value associated with a sapling state ID.
   * @param saplingStateQuery Sapling state ID query
   * @param block from which we want to retrieve the sapling state
   */
  async getSaplingDiffById(
    saplingStateQuery: SaplingStateQuery,
    block: BlockIdentifier
  ): Promise<SaplingDiffResponse> {
    return this.rpc.getSaplingDiffById(saplingStateQuery.id, { block: String(block) });
  }

  /**
   * Access the sapling state of a smart contract.
   * @param contractAddress The address of the smart contract
   * @param block The block you want to retrieve the sapling state from
   */
  async getSaplingDiffByContract(
    contractAddress: string,
    block: BlockIdentifier
  ): Promise<SaplingDiffResponse> {
    return this.rpc.getSaplingDiffByContract(contractAddress, { block: String(block) });
  }

  /**
   * Return the list of entrypoints of the contract
   * @param contract address of the contract we want to get the entrypoints of
   */
  async getEntrypoints(contract: string): Promise<EntrypointsResponse> {
    return this.rpc.getEntrypoints(contract);
  }

  /**
   * Access the chain id
   */
  async getChainId(): Promise<string> {
    return this.rpc.getChainId();
  }

  /**
   * Indicate if an account is revealed
   * @param publicKeyHash of the account
   * @param block from which we want to know if the account is revealed
   */
  async isAccountRevealed(publicKeyHash: string, block: BlockIdentifier): Promise<boolean> {
    const manager = await this.rpc.getManagerKey(publicKeyHash, { block: String(block) });
    const haveManager = manager && typeof manager === 'object' ? !!manager.key : !!manager;
    return haveManager;
  }

  /**
   * Return all the information about a block
   * @param block from which we want to retrieve the information
   */
  async getBlock(block: BlockIdentifier): Promise<BlockResponse> {
    return this.rpc.getBlock({ block: String(block) });
  }

  /**
   * Return minimal block metadata and operation hashes needed to track operation confirmation
   * without downloading full block contents and receipts.
   * @param block from which we want to retrieve the summary
   */
  async getBlockConfirmationSummary(block: BlockIdentifier): Promise<BlockConfirmationSummary> {
    const blockId = String(block);
    if (prefersNarrowRead(this.rpc, ['getBlockHeaderShell', 'getOperationHashes'], ['getBlock'])) {
      // A block named relative to a hash, such as `B...~2`, is the same block for every request,
      // so the header can give its hash in the same round as the operation hashes.
      // The full header stands in for the shell header here, so a client that overrides only
      // getBlockHeaderShell keeps the two-round path below and its override.
      if (
        isBlockHashIdentifier(blockId.split('~')[0]) &&
        !isBlockHashIdentifier(blockId) &&
        prefersNarrowRead(this.rpc, ['getBlockHeader'], ['getBlockHeaderShell'])
      ) {
        const [header, operationHashes] = await Promise.all([
          this.rpc.getBlockHeader({ block: blockId }),
          this.rpc.getOperationHashes!({ block: blockId }),
        ]);
        return {
          hash: header.hash,
          header: { level: header.level, predecessor: header.predecessor },
          operationHashes,
        };
      }
      const hash = isBlockHashIdentifier(blockId)
        ? blockId
        : await this.rpc.getBlockHash({ block: blockId });
      const [header, operationHashes] = await Promise.all([
        this.rpc.getBlockHeaderShell!({ block: hash }),
        this.rpc.getOperationHashes!({ block: hash }),
      ]);
      return {
        hash,
        header: {
          level: header.level,
          predecessor: header.predecessor,
        },
        operationHashes,
      };
    }

    const fullBlock = await this.rpc.getBlock({ block: blockId });
    return {
      hash: fullBlock.hash,
      header: {
        level: fullBlock.header.level,
        predecessor: fullBlock.header.predecessor,
      },
      operationHashes: fullBlock.operations.map((pass) => pass.map((op) => op.hash)),
    };
  }

  /**
   * Return a list of the ancestors of the given block which, if referred to as the branch in an operation header, are recent enough for that operation to be included in the current block.
   * @param block from which we want to retrieve the information
   */
  getLiveBlocks(block: BlockIdentifier): Promise<string[]> {
    return this.rpc.getLiveBlocks({ block: String(block) });
  }

  /**
   * Returns the cycle at which the launch of the Adaptive Issuance feature is set to happen. A result of null means that the feature is not yet set to launch.
   * @param block from which we want to retrieve the information
   */
  getAdaptiveIssuanceLaunchCycle(block: BlockIdentifier): Promise<AILaunchCycleResponse> {
    return this.rpc.getAdaptiveIssuanceLaunchCycle({ block: String(block) });
  }
}

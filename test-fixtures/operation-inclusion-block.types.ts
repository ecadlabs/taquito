import type { BlockResponse } from '@taquito/rpc';
import { Operation, TransactionOperation } from '@taquito/taquito';

// Subclasses written against 25.2.0, where the protected inclusion API gave a full block.
export class Receipt extends TransactionOperation {
  async baker(): Promise<string> {
    return (await this.getInclusionBlock()).metadata.baker;
  }
  async operationCount(): Promise<number> {
    return (await this.getInclusionBlock()).operations.length;
  }
  observe() {
    return this._includedInBlock.subscribe((block: BlockResponse) => block.header.timestamp);
  }
}

export class Summary extends Operation {
  async hashes(): Promise<string> {
    return (await this.getInclusionSummary()).hash;
  }
}

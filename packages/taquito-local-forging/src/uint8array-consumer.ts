import { InvalidHexStringError } from '@taquito/core';
import { hex2buf } from '@taquito/utils';
import { OperationDecodingError } from './errors';

export class Uint8ArrayConsumer {
  /** Accepts an even number of hex digits in either case. Unlike `hex2buf`, a `0x` prefix is rejected. */
  static fromHexString(hex: string) {
    if (!hex.startsWith('0x')) {
      try {
        return new Uint8ArrayConsumer(hex2buf(hex));
      } catch {
        // reported below with the same error as before
      }
    }
    throw new InvalidHexStringError(hex.toLowerCase());
  }

  constructor(
    private readonly arr: Uint8Array,
    private offset: number = 0
  ) {
    if (!Number.isInteger(offset) || offset < 0 || offset > arr.length) {
      throw new OperationDecodingError(
        `Invalid offset ${offset} for buffer of length ${arr.length}`
      );
    }
  }

  public consume(count: number): Uint8Array {
    if (!Number.isInteger(count) || count < 0) {
      throw new OperationDecodingError(`Invalid byte count to consume: ${count}`);
    }
    if (this.offset + count > this.arr.length) {
      throw new OperationDecodingError(
        `Cannot consume ${count} bytes from offset ${this.offset} (available: ${this.length()})`
      );
    }
    const subArr = this.arr.subarray(this.offset, this.offset + count);
    this.offset += count;
    return subArr;
  }

  public get(idx: number) {
    return this.arr[this.offset + idx];
  }

  public length() {
    return this.arr.length - this.offset;
  }

  public slice(start: number, end?: number) {
    return new Uint8ArrayConsumer(this.arr.subarray(this.offset).slice(start, end));
  }
}

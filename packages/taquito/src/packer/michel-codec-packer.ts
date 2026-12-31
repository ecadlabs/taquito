import { Packer } from './interface';
import { packDataBytes, isDataValid, MichelsonData, MichelsonType } from '@taquito/michel-codec';
import { PackDataResponse, PackDataParams } from '@taquito/rpc';

// True when every string literal in the value is printable ASCII, the only characters that local
// validation and the node are known to treat the same way.
function hasOnlyPrintableStrings(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.every(hasOnlyPrintableStrings);
  }
  if (typeof value !== 'object' || value === null) {
    return true;
  }
  const node = value as { string?: unknown; args?: unknown };
  if (typeof node.string === 'string' && !/^[\x20-\x7e]*$/.test(node.string)) {
    return false;
  }
  return node.args === undefined || hasOnlyPrintableStrings(node.args);
}

export class MichelCodecPacker implements Packer {
  /**
   * @param invalidInputPacker optional packer for values that local validation rejects or cannot
   * vouch for. The default toolkit passes an `RpcPacker`, so the node checks such values and
   * rejects invalid ones as it did before local packing became the default.
   */
  constructor(private readonly invalidInputPacker?: Packer) {}

  async packData(data: PackDataParams): Promise<PackDataResponse> {
    const value = data.data as MichelsonData;
    const type = data.type as MichelsonType;
    if (
      this.invalidInputPacker !== undefined &&
      !(hasOnlyPrintableStrings(value) && isDataValid(value, type))
    ) {
      return this.invalidInputPacker.packData(data);
    }
    const { bytes } = packDataBytes(value, type);
    return { packed: bytes };
  }
}

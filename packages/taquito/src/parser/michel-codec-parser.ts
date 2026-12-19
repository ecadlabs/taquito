import { Context } from '../context';
import { ParserProvider } from './interface';
import { Expr, GlobalConstantHashAndValue, Parser, Prim, ProtocolID } from '@taquito/michel-codec';
import { OriginateParams } from '../operations/types';
import { InvalidInitParameter, InvalidCodeParameter } from '../contract/errors';
import {
  getOriginationStorageType,
  requireStorageType,
} from '../contract/origination-storage-type';
import { Schema } from '@taquito/michelson-encoder';
import { MichelsonV1ExpressionBase } from '@taquito/rpc';
import { Protocols } from '../constants';

export class MichelCodecParser implements ParserProvider {
  constructor(private context: Context) {}

  private async getNextProto(): Promise<ProtocolID> {
    if (!this.context.proto) {
      const nextProto = await this.context.readProvider.getNextProtocol('head');
      this.context.proto = nextProto as Protocols;
    }
    return this.context.proto as ProtocolID;
  }

  async parseScript(src: string): Promise<Expr[] | null> {
    const parser = new Parser({ protocol: await this.getNextProto() });
    return parser.parseScript(src);
  }

  async parseMichelineExpression(src: string): Promise<Expr | null> {
    const parser = new Parser({ protocol: await this.getNextProto() });
    return parser.parseMichelineExpression(src);
  }

  async parseJSON(src: object): Promise<Expr> {
    const parser = new Parser({ protocol: await this.getNextProto() });
    return parser.parseJSON(src);
  }

  /**
   * Converts origination parameters to JSON Michelson.
   *
   * Parses `code` and `init` when they are Michelson strings. When `storage` is set instead of
   * `init`, encodes it into `init` with the script's storage type. Global constants in that type
   * are first expanded through the context's global constants provider. A `null` storage for an
   * `option` type encodes as `None` without resolving the option's inner type.
   *
   * @param params Origination parameters with `code` and either `init` or `storage`
   * @returns The same parameters object, with `code` and `init` in JSON Michelson and `storage` removed
   * @throws {@link InvalidCodeParameter} if the code cannot be parsed, or if `storage` is set and
   * the storage section is missing or does not hold exactly one Michelson type that a contract can store, also after
   * global constant expansion
   */
  async prepareCodeOrigination(params: OriginateParams): Promise<OriginateParams> {
    const parsedParams = params;
    const code = await this.formatCodeParam(params.code);
    parsedParams.code = code;
    if (params.init) {
      parsedParams.init = await this.formatInitParam(params.init);
    } else if (params.init === undefined && params.storage !== undefined) {
      const storageType = getOriginationStorageType(code);
      const schema = new Schema(storageType);
      // None does not use the option's inner type, which can contain an unresolved constant.
      const isNone =
        params.storage === null && 'prim' in storageType && storageType.prim === 'option';
      const globalconstantsHashAndValue = isNone
        ? {}
        : await this.findGlobalConstantsHashAndValue(schema);

      if (Object.keys(globalconstantsHashAndValue).length !== 0) {
        // If there are global constants in the storage part of the contract code,
        // they need to be locally expanded in order to encode the storage arguments
        const p = new Parser({ expandGlobalConstant: globalconstantsHashAndValue });
        const storageTypeNoGlobalConst = p.parseJSON(storageType);
        const schemaNoGlobalConst = new Schema(requireStorageType(storageTypeNoGlobalConst, code));
        parsedParams.init = schemaNoGlobalConst.Encode(params.storage);
      } else {
        parsedParams.init = schema.Encode(params.storage);
      }
      delete parsedParams.storage;
    }
    return parsedParams;
  }

  private async formatCodeParam(code: string | object[]) {
    let parsedCode: Expr[];
    if (typeof code === 'string') {
      const c = await this.parseScript(code);
      if (c === null) {
        throw new InvalidCodeParameter('Unable to parse', code);
      }
      parsedCode = c;
    } else {
      const c = await this.parseJSON(code);
      const order = ['parameter', 'storage', 'code'];
      // Ensure correct ordering for RPC
      parsedCode = (c as Prim[]).sort((a, b) => order.indexOf(a.prim) - order.indexOf(b.prim));
    }
    return parsedCode;
  }

  private async formatInitParam(init: string | object) {
    let parsedInit: Expr;
    if (typeof init === 'string') {
      const c = await this.parseMichelineExpression(init);
      if (c === null) {
        throw new InvalidInitParameter('Invalid init parameter', init);
      }
      parsedInit = c;
    } else {
      parsedInit = await this.parseJSON(init);
    }
    return parsedInit;
  }

  private async findGlobalConstantsHashAndValue(schema: Schema) {
    const globalConstantTokens = schema.findToken('constant');
    const globalConstantsHashAndValue: GlobalConstantHashAndValue = {};

    if (globalConstantTokens.length !== 0) {
      for (const token of globalConstantTokens) {
        const tokenArgs = token.tokenVal.args;
        if (tokenArgs) {
          const expression = tokenArgs[0] as MichelsonV1ExpressionBase;
          if (expression.string) {
            const hash: string = expression.string;
            const michelineValue =
              await this.context.globalConstantsProvider.getGlobalConstantByHash(hash);
            Object.assign(globalConstantsHashAndValue, {
              [hash]: michelineValue,
            });
          }
        }
      }
    }
    return globalConstantsHashAndValue;
  }
}

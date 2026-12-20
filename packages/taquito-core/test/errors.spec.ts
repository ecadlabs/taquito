import {
  TaquitoError,
  ParameterValidationError,
  RpcError,
  TezosToolkitConfigError,
  UnsupportedActionError,
  NetworkError,
  PermissionDeniedError,
  InvalidAddressError,
  InvalidBlockHashError,
  InvalidBlockIdError,
  InvalidDerivationPathError,
  InvalidHexStringError,
  InvalidMessageError,
  InvalidViewParameterError,
  InvalidKeyError,
  InvalidPublicKeyError,
  InvalidSignatureError,
  InvalidContractAddressError,
  InvalidChainIdError,
  InvalidKeyHashError,
  InvalidOperationHashError,
  InvalidOperationKindError,
  DeprecationError,
  ProhibitedActionError,
  InvalidBigMapParameterError,
  VERSION,
} from '../src/taquito-core';

describe('package version metadata', () => {
  it('exports VERSION from the root entrypoint', () => {
    expect(VERSION).toEqual({
      commitHash: expect.any(String),
      version: expect.any(String),
    });
  });
});

describe('parent errors classes', () => {
  it('should throw an ParameterValidationError', () => {
    try {
      throw new ParameterValidationError();
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect(error).toBeInstanceOf(TaquitoError);
      expect(error).toBeInstanceOf(ParameterValidationError);
    }
  });

  it('should throw an RpcError', () => {
    try {
      throw new RpcError();
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect(error).toBeInstanceOf(TaquitoError);
      expect(error).toBeInstanceOf(RpcError);
    }
  });

  it('should throw an TezosToolkitConfigError', () => {
    try {
      throw new TezosToolkitConfigError();
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect(error).toBeInstanceOf(TaquitoError);
      expect(error).toBeInstanceOf(TezosToolkitConfigError);
    }
  });

  it('should throw an UnsupportedActionError', () => {
    try {
      throw new UnsupportedActionError();
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect(error).toBeInstanceOf(TaquitoError);
      expect(error).toBeInstanceOf(UnsupportedActionError);
    }
  });

  it('should throw an NetworkError', () => {
    try {
      throw new NetworkError();
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect(error).toBeInstanceOf(TaquitoError);
      expect(error).toBeInstanceOf(NetworkError);
    }
  });

  it('should throw an PermissionDeniedError', () => {
    try {
      throw new PermissionDeniedError();
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect(error).toBeInstanceOf(TaquitoError);
      expect(error).toBeInstanceOf(PermissionDeniedError);
    }
  });
});

describe('common error classes', () => {
  it('should throw an InvalidAddressError', () => {
    try {
      throw new InvalidAddressError('foo');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(ParameterValidationError);
      expect(error).toBeInstanceOf(InvalidAddressError);
      if (error instanceof InvalidAddressError) {
        expect(error.message).toContain(`Invalid address "foo"`);
      }
    }
  });

  it('should throw an InvalidBlockHashError', () => {
    try {
      throw new InvalidBlockHashError('foo');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(ParameterValidationError);
      expect(error).toBeInstanceOf(InvalidBlockHashError);
      if (error instanceof InvalidBlockHashError) {
        expect(error.message).toContain(`Invalid block hash "foo"`);
      }
    }
  });

  it('should throw an InvalidBlockIdError', () => {
    const error = new InvalidBlockIdError('head+1', 'expected a hash, level or alias');
    expect(error).toBeInstanceOf(ParameterValidationError);
    expect(error.name).toBe('InvalidBlockIdError');
    expect(error.blockId).toBe('head+1');
    expect(error.message).toBe('Invalid block identifier "head+1"');
    expect(error.errorDetail).toBe('expected a hash, level or alias');
  });

  it('should throw an InvalidBigMapParameterError', () => {
    try {
      throw new InvalidBigMapParameterError('ID', 'expected a non-negative integer, got "1/2"');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(ParameterValidationError);
      expect(error).toBeInstanceOf(InvalidBigMapParameterError);
      if (error instanceof InvalidBigMapParameterError) {
        expect(error.parameter).toBe('ID');
        expect(error.message).toBe(
          'Invalid big-map ID: expected a non-negative integer, got "1/2"'
        );
      }
    }
  });

  it('should throw an InvalidDerivationPathError', () => {
    try {
      throw new InvalidDerivationPathError('foo');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(ParameterValidationError);
      expect(error).toBeInstanceOf(InvalidDerivationPathError);
      if (error instanceof InvalidDerivationPathError) {
        expect(error.message).toContain(`Invalid derivation path "foo"`);
      }
    }
  });

  it('should throw an InvalidHexStringError', () => {
    try {
      throw new InvalidHexStringError('0x12');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(ParameterValidationError);
      expect(error).toBeInstanceOf(InvalidHexStringError);
      if (error instanceof InvalidHexStringError) {
        expect(error.message).toContain(`Invalid hex string "0x12"`);
      }
    }
  });

  it('should throw an InvalidMessageError', () => {
    try {
      throw new InvalidMessageError('foo');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(ParameterValidationError);
      expect(error).toBeInstanceOf(InvalidMessageError);
      if (error instanceof InvalidMessageError) {
        expect(error.message).toContain(`Invalid message "foo"`);
      }
    }
  });

  it('should throw an InvalidViewParameterError', () => {
    try {
      throw new InvalidViewParameterError('foo', { parameter: 'nat', result: 'nat' }, 'bar');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(ParameterValidationError);
      expect(error).toBeInstanceOf(InvalidViewParameterError);
      if (error instanceof InvalidViewParameterError) {
        expect(error.message).toContain(
          `Invalid view arguments "bar" received for name "foo" expecting one of the following signatures ${JSON.stringify(
            { parameter: 'nat', result: 'nat' }
          )}`
        );
      }
    }
  });

  it('should throw an InvalidKeyError', () => {
    try {
      throw new InvalidKeyError();
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(ParameterValidationError);
      expect(error).toBeInstanceOf(InvalidKeyError);
      if (error instanceof InvalidKeyError) {
        expect(error.message).toContain(`Invalid private key`);
      }
    }
  });

  it('should throw an InvalidPublicKeyError', () => {
    try {
      throw new InvalidPublicKeyError('foo');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(ParameterValidationError);
      expect(error).toBeInstanceOf(InvalidPublicKeyError);
      if (error instanceof InvalidPublicKeyError) {
        expect(error.message).toContain(`Invalid public key "foo"`);
      }
    }
  });

  it('should throw an InvalidSignatureError', () => {
    try {
      throw new InvalidSignatureError('foo');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(ParameterValidationError);
      expect(error).toBeInstanceOf(InvalidSignatureError);
      if (error instanceof InvalidSignatureError) {
        expect(error.message).toContain(`Invalid signature "foo"`);
      }
    }
  });

  it('should throw an InvalidContractAddressError', () => {
    try {
      throw new InvalidContractAddressError('foo');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(ParameterValidationError);
      expect(error).toBeInstanceOf(InvalidContractAddressError);
      if (error instanceof InvalidContractAddressError) {
        expect(error.message).toContain(`Invalid contract address "foo"`);
      }
    }
  });

  it('should throw an InvalidChainIdError', () => {
    try {
      throw new InvalidChainIdError('foo');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(ParameterValidationError);
      expect(error).toBeInstanceOf(InvalidChainIdError);
      if (error instanceof InvalidChainIdError) {
        expect(error.message).toContain(`Invalid chain id "foo"`);
      }
    }
  });

  it('should throw an InvalidKeyHashError', () => {
    try {
      throw new InvalidKeyHashError('foo');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(ParameterValidationError);
      expect(error).toBeInstanceOf(InvalidKeyHashError);
      if (error instanceof InvalidKeyHashError) {
        expect(error.message).toContain(`Invalid public key hash "foo"`);
      }
    }
  });

  it('should throw an InvalidOperationHashError', () => {
    try {
      throw new InvalidOperationHashError('foo');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(ParameterValidationError);
      expect(error).toBeInstanceOf(InvalidOperationHashError);
      if (error instanceof InvalidOperationHashError) {
        expect(error.message).toContain(`Invalid operation hash "foo"`);
      }
    }
  });

  it('should throw an InvalidOperationKindError', () => {
    try {
      throw new InvalidOperationKindError('foo');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(ParameterValidationError);
      expect(error).toBeInstanceOf(InvalidOperationKindError);
      if (error instanceof InvalidOperationKindError) {
        expect(error.message).toContain(`Invalid operation kind "foo"`);
      }
    }
  });

  it('should throw an DeprecationError', () => {
    try {
      throw new DeprecationError('foo');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(UnsupportedActionError);
      expect(error).toBeInstanceOf(DeprecationError);
      if (error instanceof DeprecationError) {
        expect(error.message).toContain(`foo`);
      }
    }
  });

  it('should throw an ProhibitedActionError', () => {
    try {
      throw new ProhibitedActionError('foo');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(UnsupportedActionError);
      expect(error).toBeInstanceOf(ProhibitedActionError);
      if (error instanceof ProhibitedActionError) {
        expect(error.message).toContain(`foo`);
      }
    }
  });
});

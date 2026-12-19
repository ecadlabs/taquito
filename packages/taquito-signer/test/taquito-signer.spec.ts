import { InvalidCurveError, InvalidMnemonicError, ToBeImplemented } from '../src/errors';
import { InMemorySigner } from '../src/taquito-signer';
import { InvalidDerivationPathError, InvalidKeyError, InvalidPassphraseError } from '@taquito/core';
import { runInNewContext } from 'node:vm';
import { b58Encode, PrefixV2, verifySignature } from '@taquito/utils';

const serialize = (value: unknown): string => {
  try {
    return JSON.stringify(value) ?? '';
  } catch {
    return String(value);
  }
};

const expectNoSecretLeak = (error: Error, secret: string) => {
  const errorRecord = error as unknown as Record<string, unknown>;
  const ownPropertyValues = Object.getOwnPropertyNames(error)
    .map((key) => serialize(errorRecord[key]))
    .join(' ');
  const surfaces = [error.message, String(error), serialize(error), ownPropertyValues];

  for (const surface of surfaces) {
    expect(surface).not.toContain(secret);
  }
};

describe('inmemory-signer', () => {
  const mnemonic = 'prefer wait flock brown volume recycle scrub elder rate pair twenty giant';
  it('fromFundraiser', async () => {
    const signer = InMemorySigner.fromFundraiser(
      'rtphpwty.yohjelcp@tezos.example.org',
      'HMYlTEu0EF',
      [
        'zone',
        'cheese',
        'venture',
        'sad',
        'marriage',
        'attitude',
        'borrow',
        'limit',
        'country',
        'agent',
        'away',
        'raven',
        'nerve',
        'laptop',
        'oven',
      ].join(' ')
    );

    expect(await signer.publicKeyHash()).toBe('tz1ZfrERcALBwmAqwonRXYVQBDT9BjNjBHJu');
  });
  it('fromFundraiser bad mnemonic', () => {
    expect(() =>
      InMemorySigner.fromFundraiser(
        'rtphpwty.yohjelcp@tezos.example.org',
        'HMYlTEu0EF',
        [
          'zone',
          'cheese',
          'venture',
          'sad',
          'marriage',
          'attitude',
          'borrow',
          'limit',
          'country',
          'agent',
          'away',
          'veryveryverwrong',
          'nerve',
          'laptop',
          'oven',
        ].join(' ')
      )
    ).toThrowError(InvalidMnemonicError);
  });

  it('fromFundraiser: InvalidMnemonicError must not leak mnemonic in message or properties', () => {
    const invalidWord = 'veryveryverwrong';
    const mnemonic = [
      'economy',
      'venture',
      'sad',
      'marriage',
      'attitude',
      'borrow',
      'limit',
      'country',
      'agent',
      'away',
      invalidWord,
      'nerve',
      'laptop',
      'oven',
    ].join(' ');

    try {
      InMemorySigner.fromFundraiser('test@test.com', 'password', mnemonic);
      throw new Error('Expected InvalidMnemonicError to be thrown');
    } catch (e) {
      if (!(e instanceof InvalidMnemonicError)) throw e;
      expectNoSecretLeak(e, mnemonic);
      expectNoSecretLeak(e, invalidWord);
      expect(e.message).toContain('Invalid mnemonic');
    }
  });

  it('deprecated InvalidMnemonicError(mnemonic) constructor must not leak secret', () => {
    const secret =
      'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
    const err = new InvalidMnemonicError();
    expectNoSecretLeak(err, secret);
    expect(err.message).toContain('Invalid mnemonic');
  });

  it('Invalid key', () => {
    expect(function () {
      new InMemorySigner('test');
    }).toThrow(InvalidKeyError);
  });

  it('(tz1) Invalid key unable to decode', () => {
    expect(function () {
      new InMemorySigner('edsk4TjJWEszkHKono7XMnepqwi37FrbVt1KCsifJeAGimxheShG');
    }).toThrow(InvalidKeyError);
  });

  it('(tz2) Invalid key unable to decode', () => {
    expect(function () {
      new InMemorySigner('spsk4TjJWEszkHKono7XMnepqwi37FrbVt1KCsifJeAGimxheShG');
    }).toThrow(InvalidKeyError);
  });

  it('(tz3) Invalid key unable to decode', () => {
    expect(function () {
      new InMemorySigner('p2sk4TjJWEszkHKono7XMnepqwi37FrbVt1KCsifJeAGimxheShG');
    }).toThrow(InvalidKeyError);
  });

  it('Tz1 64 bytes', async () => {
    const signer = new InMemorySigner(
      'edskS3DtVSbWbPD1yviMGebjYwWJtruMjDcfAZsH9uba22EzKeYhmQkkraFosFETmEMfFNVcDYQ5QbFerj9ozDKroXZ6mb5oxV'
    );
    expect(await signer.publicKey()).toEqual(
      'edpkvJELH15q7a8ShGRsoULGxLQfUQaGahwRTFywCsnWPPdwnmASRH'
    );
    expect(await signer.publicKeyHash()).toEqual('tz1RvhdZ5pcjD19vCCK9PgZpnmErTba3dsBs');
    expect(await signer.secretKey()).toEqual(
      'edskS3DtVSbWbPD1yviMGebjYwWJtruMjDcfAZsH9uba22EzKeYhmQkkraFosFETmEMfFNVcDYQ5QbFerj9ozDKroXZ6mb5oxV'
    );

    expect((await signer.sign('1234', new Uint8Array([3]))).sig).toEqual(
      'sigeeho3jK4MZKsyqcTc9mjhtz9w6enG3AFniufgUXCuXFW7VjShxLoNmxqkQSRYUwP1LHRMere5LrvxcqLgU9KmDGN356Yz'
    );
  });

  it('Tz1 64 bytes whose public half is not the seed public key', () => {
    // Seed of 32 bytes 0x07 followed by 32 bytes 0x09. publicKey() used to report the 0x09
    // bytes while sign() used the seed, so the reported account could not verify signatures.
    const mismatched = b58Encode(
      Uint8Array.from([...new Array(32).fill(0x07), ...new Array(32).fill(0x09)]),
      PrefixV2.Ed25519SecretKey
    );
    expect(() => new InMemorySigner(mismatched)).toThrow(InvalidKeyError);
  });

  it('Tz1 32 bytes', async () => {
    const signer = new InMemorySigner('edsk4TjJWEszkHKono7XMnepVqwi37FrpbVt1KCsifJeAGimxheShG');
    expect(await signer.publicKey()).toEqual(
      'edpkuhmrbunxumoiVdQuxBZUPMmwkPt7yLtY5Qnua3VJVTLWr3vXXa'
    );
    expect(await signer.publicKeyHash()).toEqual('tz1b9kV41KV9N3sp69ycLdSoZ2Ak8jXwtNPv');
    expect(await signer.secretKey()).toEqual(
      'edskS8rh49SrQHQxMu5sVsyRXX3Kaodfgbk8qqtTFjxSg2tJbLEtbMnimfJzSz7TTZQeP7EMhZoegHbQWa548RcXJP9kn2J8P8'
    );

    expect((await signer.sign('1234', new Uint8Array([3]))).sig).toEqual(
      'sigpKAnfQGzG4Rk5pV7z9mx2TL9veQCHD7qN4PhsUZMj1BqsumBoApBS9Ue616vKVymxrzfZE2L4h27zzxRUVy6BNPRMpufb'
    );
  });

  it.each([undefined, Uint8Array.of(3)])(
    'keeps signed bytes consistent when the caller reuses a buffer (watermark %s)',
    async (watermark) => {
      const signer = new InMemorySigner('edsk4TjJWEszkHKono7XMnepVqwi37FrpbVt1KCsifJeAGimxheShG');
      const expected = await signer.sign('1234', watermark);
      const message = Buffer.from('1234', 'hex');
      const pending = signer.sign(message, watermark);
      message.fill(0);
      expect(await pending).toEqual(expected);
    }
  );

  it('Tz2', async () => {
    const signer = new InMemorySigner('spsk2rBDDeUqakQ42nBHDGQTtP3GErb6AahHPwF9bhca3Q5KA5HESE');
    expect(await signer.publicKey()).toEqual(
      'sppk7aqSksZan1AGXuKtCz9UBLZZ77e3ZWGpFxR7ig1Z17GneEhSSbH'
    );
    expect(await signer.publicKeyHash()).toEqual('tz2Ch1abG7FNiibmV26Uzgdsnfni9XGrk5wD');
    expect(await signer.secretKey()).toEqual(
      'spsk2rBDDeUqakQ42nBHDGQTtP3GErb6AahHPwF9bhca3Q5KA5HESE'
    );

    expect((await signer.sign('1234', new Uint8Array([3]))).sig).toEqual(
      'sigREwM1SuRN5WzjH5xGJuyeZQ9kWi8XtbA4wRqGTumJwNY18PmF1XQMLCXEQBr4frnriKHWdPUynF1vGUvPcoWrNjb3s5xp'
    );
  });

  it('Tz2 with bytes producing public key that needs padding', async () => {
    const signer = new InMemorySigner('spsk33kCcKpgrvXRQJB2GVGxAMxrSEmwKXLh2KR4ztLcbaCnQq3FFs');
    expect(await signer.publicKeyHash()).toEqual('tz2JFbdFh1RVYuYX4gWbVQz9SAtqEZSwZaB8');
    expect(await signer.publicKey()).toEqual(
      'sppk7bFd7b4DWcabg4yw4N5q8rn9thycWmY21EJDCKfTskNiBH8RJrd'
    );
  });

  it('Tz2 having "y" coordinate shorter than 32 bytes', async () => {
    const signer = new InMemorySigner('spsk24EJohZHJkZnWEzj3w9wE7BFARpFmq5WAo9oTtqjdJ2t4pyoB3');
    expect(await signer.publicKey()).toEqual(
      'sppk7bcmsCiZmrzrfGpPHnZMx73s6pUC4Tf1zdASQ3rgXfq8uGP3wgV'
    );
    expect(await signer.publicKeyHash()).toEqual('tz2T7hMiWgLAtpsB1JXEP59h3QA8rNVAP1Ue');
    expect(await signer.secretKey()).toEqual(
      'spsk24EJohZHJkZnWEzj3w9wE7BFARpFmq5WAo9oTtqjdJ2t4pyoB3'
    );
    expect((await signer.sign('1234', new Uint8Array([3]))).sig).toEqual(
      'sigmVKa3AcvzDTPGD7rJXkrMh8XMVkVQUkLwGLL3h1APWgicRKBmgjZ3624vqHA2FufBrLTQuPS9YBN1h2Z16kexp9F8NRXp'
    );
  });

  it('Tz3', async () => {
    const signer = new InMemorySigner('p2sk2obfVMEuPUnadAConLWk7Tf4Dt3n4svSgJwrgpamRqJXvaYcg1');
    expect(await signer.publicKey()).toEqual(
      'p2pk66tTYL5EvahKAXncbtbRPBkAnxo3CszzUho5wPCgWauBMyvybuB'
    );
    expect(await signer.publicKeyHash()).toEqual('tz3Lfm6CyfSTZ7EgMckptZZGiPxzs9GK59At');
    expect(await signer.secretKey()).toEqual(
      'p2sk2obfVMEuPUnadAConLWk7Tf4Dt3n4svSgJwrgpamRqJXvaYcg1'
    );

    expect((await signer.sign('1234', new Uint8Array([3]))).sig).toEqual(
      'sigRUobRZ4oG7CvdtQfNoDe3Gqn8zrLw6RXjXVa84rX3HMzWuCuncWgDqY8wRkssofLUsfbdR6MNGJzDWaNXEwTxDktfrKmj'
    );
  });

  it('Tz3 Encrypted', async () => {
    const signer = new InMemorySigner(
      'p2esk2TFqgNcoT4u99ut5doGTUFNwo9x4nNvkpM6YMLqXrt4SbFdQnqLM3hoAXLMB2uZYazj6LZGvcoYzk16H6Et',
      'test1234'
    );
    expect(await signer.publicKey()).toEqual(
      'p2pk65zwHGP9MdvANKkp267F4VzoKqL8DMNpPfTHUNKbm8S9DUqqdpw'
    );
    expect(await signer.publicKeyHash()).toEqual('tz3hFR7NZtjT2QtzgMQnWb4xMuD6yt2YzXUt');
    expect(await signer.secretKey()).toEqual(
      'p2sk2mJNRYqs3UXJzzF44Ym6jk38RVDPVSuLCfNd5ShE5zyVdu8Au9'
    );

    expect((await signer.sign('1234', new Uint8Array([3]))).sig).toEqual(
      'sigZiUh7khZmjP1kGSSNe3LQdZC5GMpWHuyFkqcR37pwiGUJrpKaatUxWcRPBE5sHwqfydUsPM4JvK14dBMoHbCxC7VHdMZC'
    );
  }, 15000);

  it('Tz3 Encrypted works when Uint8Array comes from another realm', async () => {
    const originalUint8Array = globalThis.Uint8Array;
    let signer!: InMemorySigner;

    // This mimics jsdom/SSR realm boundaries where Buffer no longer passes
    // instanceof checks against the active Uint8Array constructor.
    const foreignUint8Array: Uint8ArrayConstructor = runInNewContext('Uint8Array');
    globalThis.Uint8Array = foreignUint8Array;
    try {
      signer = new InMemorySigner(
        'p2esk2TFqgNcoT4u99ut5doGTUFNwo9x4nNvkpM6YMLqXrt4SbFdQnqLM3hoAXLMB2uZYazj6LZGvcoYzk16H6Et',
        'test1234'
      );
    } finally {
      globalThis.Uint8Array = originalUint8Array;
    }

    expect(await signer.publicKeyHash()).toEqual('tz3hFR7NZtjT2QtzgMQnWb4xMuD6yt2YzXUt');
    expect(await signer.secretKey()).toEqual(
      'p2sk2mJNRYqs3UXJzzF44Ym6jk38RVDPVSuLCfNd5ShE5zyVdu8Au9'
    );
  }, 15000);

  it('Tz3 Encrypted rejects missing or wrong passphrase', () => {
    expect(
      () =>
        new InMemorySigner(
          'p2esk2TFqgNcoT4u99ut5doGTUFNwo9x4nNvkpM6YMLqXrt4SbFdQnqLM3hoAXLMB2uZYazj6LZGvcoYzk16H6Et'
        )
    ).toThrow(InvalidPassphraseError);

    expect(
      () =>
        new InMemorySigner(
          'p2esk2TFqgNcoT4u99ut5doGTUFNwo9x4nNvkpM6YMLqXrt4SbFdQnqLM3hoAXLMB2uZYazj6LZGvcoYzk16H6Et',
          'wrong-passphrase'
        )
    ).toThrow("can't decrypt secret key");
  }, 15000);

  it('Tz3 with bytes producing signature that needs padding', async () => {
    const signer = new InMemorySigner('p2sk2ke47zhFz3znRZj39TW5KKS9VgfU1Hax7KeErgnShNe9oQFQUP');
    expect(await signer.publicKeyHash()).toEqual('tz3bBDnPj3Bvek1DeJtsTvicBUPEoTpm2ySt');
    expect(await signer.secretKey()).toEqual(
      'p2sk2ke47zhFz3znRZj39TW5KKS9VgfU1Hax7KeErgnShNe9oQFQUP'
    );

    expect(
      (
        await signer.sign(
          '03051d7ba791fbe8ccfb6f83dd9c760db5642358909eede2a915a26275e6880b9a6c02a2dea17733a2ef2685e5511bd3f160fd510fea7db50edd8122997800c0843d016910882a9436c31ce1d51570e21ae277bb8d91b800006c02a2dea17733a2ef2685e5511bd3f160fd510fea7df416de812294cd010000016910882a9436c31ce1d51570e21ae277bb8d91b800ff020000004602000000410320053d036d0743035d0100000024747a31655935417161316b5844466f6965624c3238656d7958466f6e65416f5667317a68031e0743036a0032034f034d031b6c02a2dea17733a2ef2685e5511bd3f160fd510fea7dd016df8122a6ca010000016910882a9436c31ce1d51570e21ae277bb8d91b800ff020000003e02000000390320053d036d0743035d0100000024747a3161575850323337424c774e484a6343443462334475744365766871713254315a390346034e031b6c02a2dea17733a2ef2685e5511bd3f160fd510fea7dc916e08122dec9010000016910882a9436c31ce1d51570e21ae277bb8d91b800ff0200000013020000000e0320053d036d053e035d034e031b'
        )
      ).prefixSig
    ).toEqual(
      'p2sigMMsHbzzKh6Eg3cDxfLURiUpTMkyjyPWd7RFtBUH7ZyGBzBqMZH9xZc16akQWZNKkCMHnf1vYjjckPEfru456ikHaFWXFD'
    );
  });

  it('Tz4', async () => {
    const signer = new InMemorySigner('BLsk2zk6pBGysG9BJn4u3XNtFnJQ1wpUYz6sQMTZQdfxQaiBWkqLyh');
    expect(await signer.publicKey()).toEqual(
      'BLpk1oWB1ZbeKePu8FiRMpktQoZw1rPs67qu6zbnYxiCcJDyZih8PXUiGnLyMWR6Fay9cDNyCzj9'
    );
    expect(await signer.publicKeyHash()).toEqual('tz4JmbuiJGyC2thisABCS59PnGr749dsP4WY');
    expect(await signer.secretKey()).toEqual(
      'BLsk2zk6pBGysG9BJn4u3XNtFnJQ1wpUYz6sQMTZQdfxQaiBWkqLyh'
    );
    expect((await signer.sign(new Uint8Array([1, 2, 3, 4]))).prefixSig).toEqual(
      'BLsigAMExDCYjNtvjLUqvLiEQJro6VrJFZ7yr7eNY4YCAVTYVerMnrNtk7cY8ve8D4HfJ55YtK93sQNFTcXTYGt8c6HutFneTz31aR198QkbBfZpHmvJV4zGQTHKroNFDRWLw3c3eJXyAu'
    );
    expect(signer.canProvePossession).toEqual(true);
    expect((await signer.provePossession())?.prefixSig).toEqual(
      'BLsigAp94rBWCJU7yM7X5F4zSw15AKkW1JZ5dwkqa2Xjdo1y4jhcQKVf6Sh7GFV261MUEx3WbfStUkP83tmKRpAucD4NEo1bLCB3s1TM4ByDUYZ1vUV5qsAWFLagvbnHfn61DnouoxmTij'
    );
  });

  it('Tz4 sig is a decodable BLsig, like prefixSig and the remote signer', async () => {
    const signer = new InMemorySigner('BLsk2zk6pBGysG9BJn4u3XNtFnJQ1wpUYz6sQMTZQdfxQaiBWkqLyh');
    const publicKey = await signer.publicKey();
    const signed = await signer.sign(`03${'11'.repeat(32)}`);
    // Octez has no generic `sig` encoding for 96-byte BLS signatures.
    expect(signed.sig).toBe(signed.prefixSig);
    expect(verifySignature(signed.bytes, publicKey, signed.sig)).toBe(true);

    const proof = await signer.provePossession();
    expect(proof.sig).toBe(proof.prefixSig);
  });

  it('Should instantiate tz1 from mnemonic from in memory signer', async () => {
    const signer = InMemorySigner.fromMnemonic({ mnemonic });
    const pkh = await signer.publicKeyHash();

    expect(pkh).toEqual('tz1e42w8ZaGAbM3gucbBy8iRypdbnqUj7oWY');
  });

  it('Should instantiate tz1 from mnemonic will throw an error with non-hardened derivation paths', () => {
    // good path: 44'/1729'/0'/0' || 44h/1729h/0h/0h
    const badPath = '44/1729/0/0';

    expect(() => InMemorySigner.fromMnemonic({ mnemonic, derivationPath: badPath })).toThrowError(
      InvalidDerivationPathError
    );
  });

  it('Should instantiate tz1 from mnemonic will throw an error if path option is greater than 2^31', () => {
    // good path: 44'/1729'/0'/0' || 44h/1729h/0h/0h
    const badPath = `44/1729/${Number('0x80000000') + 10}'/0'`;

    expect(() => InMemorySigner.fromMnemonic({ mnemonic, derivationPath: badPath })).toThrowError(
      InvalidDerivationPathError
    );
  });

  it('Should instantiate tz1 from mnemonic will throw an error if path option NaN', () => {
    // good path: 44'/1729'/0'/0' || 44h/1729h/0h/0h
    const badPath = `44/1729/suspicious'/0'`;

    expect(() => InMemorySigner.fromMnemonic({ mnemonic, derivationPath: badPath })).toThrowError(
      InvalidDerivationPathError
    );
  });

  it('Should throw error if invalid mnemonic provided', () => {
    const mnemonic = 'prefer wait something wrong';

    expect(() =>
      InMemorySigner.fromMnemonic({ mnemonic, derivationPath: "44'/1729'/0'/0'" })
    ).toThrowError(InvalidMnemonicError);
  });

  it('Should throw error if invalid mnemonic provided', () => {
    const mnemonic =
      'prefer wait flock brown volume recycle scrubbyiswrong elder rate pair twenty giant';

    expect(() =>
      InMemorySigner.fromMnemonic({ mnemonic, derivationPath: "44'/1729'/0'/0'" })
    ).toThrowError(InvalidMnemonicError);
  });

  it('fromMnemonic: InvalidMnemonicError must not leak mnemonic in message or properties', () => {
    const invalidWord = 'scrubbyiswrong';
    const mnemonic = `prefer wait flock brown volume recycle ${invalidWord} elder rate pair twenty giant`;

    try {
      InMemorySigner.fromMnemonic({ mnemonic, derivationPath: "44'/1729'/0'/0'" });
      throw new Error('Expected InvalidMnemonicError to be thrown');
    } catch (e) {
      if (!(e instanceof InvalidMnemonicError)) throw e;
      expectNoSecretLeak(e, mnemonic);
      expectNoSecretLeak(e, invalidWord);
      expect(e.message).toContain('Invalid mnemonic');
    }
  });

  it('Should instantiate tz2 hardened from mnemonic from in memory signer', async () => {
    const signer = InMemorySigner.fromMnemonic({
      mnemonic,
      derivationPath: "44'/1729'/0'/0'",
      curve: 'secp256k1',
    });
    const pkh = await signer.publicKeyHash();

    expect(pkh).toEqual('tz2SxDTGnT3mHzaHf6mwy6Wtw1qUX1hzm1Sw');
  });

  it('Should instantiate tz2 non-hardened from mnemonic from in memory signer', async () => {
    const signer = InMemorySigner.fromMnemonic({
      mnemonic,
      derivationPath: "44'/1729'/0/0",
      curve: 'secp256k1',
    });
    const pkh = await signer.publicKeyHash();

    expect(pkh).toEqual('tz2X7pd16c4op3Ne2n4kgDXii4qHUZshguK6');
  });

  it('Should instantiate tz3 hardened path from mnemonic from in memory signer', async () => {
    const signer = InMemorySigner.fromMnemonic({
      mnemonic,
      derivationPath: "44'/1729'/0'/0'",
      curve: 'p256',
    });
    const pkh = await signer.publicKeyHash();

    expect(pkh).toEqual('tz3daJuvyT1K3JMDXu7YoW6EyVDbysr2ohL1');
  });

  it('Should instantiate tz3 non-hardened path from mnemonic from in memory signer', async () => {
    const signer = InMemorySigner.fromMnemonic({
      mnemonic,
      derivationPath: "44'/1729'/0/0",
      curve: 'p256',
    });
    const pkh = await signer.publicKeyHash();

    expect(pkh).toEqual('tz3fL9g1uvwGbQrs52jytzNZ27AnLTX7iY8G');
  });

  // REMOVE WHEN BIP32 IMPLEMENTED
  it('Should throw error if bip32 requested', () => {
    expect(() =>
      InMemorySigner.fromMnemonic({
        mnemonic,
        derivationPath: "44'/1729'/0'/0'",
        curve: 'bip25519',
      })
    ).toThrowError(ToBeImplemented);
  });

  it('Should throw error with wrong curve', () => {
    // account for js error / bad type cast
    expect(() =>
      InMemorySigner.fromMnemonic({
        mnemonic,
        derivationPath: "44'/1729'/0'/0'",
        curve: 'wrong' as any,
      })
    ).toThrowError(InvalidCurveError);
  });
});

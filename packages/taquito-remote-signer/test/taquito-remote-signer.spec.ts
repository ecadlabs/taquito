import { vi, type Mock } from 'vitest';
import { HttpResponseError, STATUS_CODE } from '@taquito/http-utils';
import {
  BadSigningDataError,
  OperationNotAuthorizedError,
  PublicKeyVerificationError,
} from '../src/errors';
import { PublicKeyNotFoundError } from '@taquito/core';
import { RemoteSigner } from '../src/taquito-remote-signer';

/**
 * RemoteSigner test
 */
describe('RemoteSigner test', () => {
  let httpBackend: {
    createRequest: Mock;
  };

  beforeEach(() => {
    httpBackend = {
      createRequest: vi.fn(),
    };
  });

  it('RemoteSigner is instantiable', () => {
    expect(
      new RemoteSigner(
        'tz1iD5nmudc4QtfNW14WWaiP7JEDuUHnbXuv',
        'http://127.0.0.1:6732',
        {},
        httpBackend as any
      )
    ).toBeInstanceOf(RemoteSigner);
  });

  describe('Sign messages', () => {
    it('Should sign messages', async () => {
      const signer = new RemoteSigner(
        'tz1iD5nmudc4QtfNW14WWaiP7JEDuUHnbXuv',
        'http://127.0.0.1:6732',
        {},
        httpBackend as any
      );

      httpBackend.createRequest
        .mockResolvedValueOnce({
          signature:
            'sigiGUGvWRkoYuf7ReH3wWAYnpgBFTa2DJ4Nxi7v1Wy5KqS7sZaxNhRiW6ivuoSUdKZnyGTABVk23WnppatuYqHty7uDtWRY',
        })
        .mockResolvedValueOnce({
          public_key: 'edpkuAhkJ81xGyf4PcmRMHLSaQGbDEpkGhNbcjNVnKWKR8kqkgQR3f',
        });

      const signed = await signer.sign(
        '0365cac93523b8c10346c0107cfea5e12ff3c759459020e532f299e2f41082f7cb6d0000f68c4abfa21dfc0c9efcf588190388cac85d9db60f81d6038b79d8030000000000b902000000b405000764045b0000000a2564656372656d656e74045b0000000a25696e6372656d656e740501035b0502020000008503210317057000010321057100020316072e020000002b032105700002032105710003034203210317057000010321057100020316034b051f020000000405200002020000002b0321057000020321057100030342032103170570000103210571000203160312051f0200000004052000020321053d036d0342051f020000000405200003000000020000'
      );

      expect(httpBackend.createRequest.mock.calls[0][0]).toEqual({
        method: 'POST',
        url: 'http://127.0.0.1:6732/keys/tz1iD5nmudc4QtfNW14WWaiP7JEDuUHnbXuv',
        headers: undefined,
      });

      expect(httpBackend.createRequest.mock.calls[0][1]).toEqual(
        '0365cac93523b8c10346c0107cfea5e12ff3c759459020e532f299e2f41082f7cb6d0000f68c4abfa21dfc0c9efcf588190388cac85d9db60f81d6038b79d8030000000000b902000000b405000764045b0000000a2564656372656d656e74045b0000000a25696e6372656d656e740501035b0502020000008503210317057000010321057100020316072e020000002b032105700002032105710003034203210317057000010321057100020316034b051f020000000405200002020000002b0321057000020321057100030342032103170570000103210571000203160312051f0200000004052000020321053d036d0342051f020000000405200003000000020000'
      );

      expect(httpBackend.createRequest.mock.calls[1][0]).toEqual({
        method: 'GET',
        url: 'http://127.0.0.1:6732/keys/tz1iD5nmudc4QtfNW14WWaiP7JEDuUHnbXuv',
        headers: undefined,
      });

      expect(signed).toEqual({
        bytes:
          '0365cac93523b8c10346c0107cfea5e12ff3c759459020e532f299e2f41082f7cb6d0000f68c4abfa21dfc0c9efcf588190388cac85d9db60f81d6038b79d8030000000000b902000000b405000764045b0000000a2564656372656d656e74045b0000000a25696e6372656d656e740501035b0502020000008503210317057000010321057100020316072e020000002b032105700002032105710003034203210317057000010321057100020316034b051f020000000405200002020000002b0321057000020321057100030342032103170570000103210571000203160312051f0200000004052000020321053d036d0342051f020000000405200003000000020000',
        prefixSig:
          'sigiGUGvWRkoYuf7ReH3wWAYnpgBFTa2DJ4Nxi7v1Wy5KqS7sZaxNhRiW6ivuoSUdKZnyGTABVk23WnppatuYqHty7uDtWRY',
        sbytes:
          '0365cac93523b8c10346c0107cfea5e12ff3c759459020e532f299e2f41082f7cb6d0000f68c4abfa21dfc0c9efcf588190388cac85d9db60f81d6038b79d8030000000000b902000000b405000764045b0000000a2564656372656d656e74045b0000000a25696e6372656d656e740501035b0502020000008503210317057000010321057100020316072e020000002b032105700002032105710003034203210317057000010321057100020316034b051f020000000405200002020000002b0321057000020321057100030342032103170570000103210571000203160312051f0200000004052000020321053d036d0342051f0200000004052000030000000200009b00f3b02e3760092415595548e2bd6532b0223d8ff282d31b6f30e35592b6b91a4c37fb0a6a24cc8b5176cc497e204ab722a4711803121ff51dc5a450cfd10b',
        sig: 'sigiGUGvWRkoYuf7ReH3wWAYnpgBFTa2DJ4Nxi7v1Wy5KqS7sZaxNhRiW6ivuoSUdKZnyGTABVk23WnppatuYqHty7uDtWRY',
      });
    });

    it('Should sign messages with 5 digit edsig prefix', async () => {
      const signer = new RemoteSigner(
        'tz1e42w8ZaGAbM3gucbBy8iRypdbnqUj7oWY',
        'http://127.0.0.1:6732',
        {},
        httpBackend as any
      );

      httpBackend.createRequest
        .mockResolvedValueOnce({
          signature:
            'edsigu38iivupB2WoYAUtithpX28W1y9vZDHHQxGdm2XD6DFaiEYRbKAgrj33KEorjiXFSYQrQER1rLQHqkaN5WDDKg8E9QHvNZ',
        })
        .mockResolvedValueOnce({
          public_key: 'edpkuRkcStobJ569XFxmE6edyRQQzMmtf4ZnmPkTPfSQnt6P3Nym2V',
        });

      const signed = await signer.sign(
        '03281e35275248696304421740804c13f1434162474ee9449f70fb0f02cfd178f26c00c9fc72e8491bd2973e196f04ec6918ad5bcee22daa0abeb98d01c35000c09a0c0000eadc0855adb415fa69a76fc10397dc2fb37039a000'
      );

      expect(httpBackend.createRequest.mock.calls[0][0]).toEqual({
        method: 'POST',
        url: 'http://127.0.0.1:6732/keys/tz1e42w8ZaGAbM3gucbBy8iRypdbnqUj7oWY',
        headers: undefined,
      });

      expect(httpBackend.createRequest.mock.calls[0][1]).toEqual(
        '03281e35275248696304421740804c13f1434162474ee9449f70fb0f02cfd178f26c00c9fc72e8491bd2973e196f04ec6918ad5bcee22daa0abeb98d01c35000c09a0c0000eadc0855adb415fa69a76fc10397dc2fb37039a000'
      );

      expect(httpBackend.createRequest.mock.calls[1][0]).toEqual({
        method: 'GET',
        url: 'http://127.0.0.1:6732/keys/tz1e42w8ZaGAbM3gucbBy8iRypdbnqUj7oWY',
        headers: undefined,
      });

      expect(signed).toEqual({
        bytes:
          '03281e35275248696304421740804c13f1434162474ee9449f70fb0f02cfd178f26c00c9fc72e8491bd2973e196f04ec6918ad5bcee22daa0abeb98d01c35000c09a0c0000eadc0855adb415fa69a76fc10397dc2fb37039a000',
        prefixSig:
          'edsigu38iivupB2WoYAUtithpX28W1y9vZDHHQxGdm2XD6DFaiEYRbKAgrj33KEorjiXFSYQrQER1rLQHqkaN5WDDKg8E9QHvNZ',
        sbytes:
          '03281e35275248696304421740804c13f1434162474ee9449f70fb0f02cfd178f26c00c9fc72e8491bd2973e196f04ec6918ad5bcee22daa0abeb98d01c35000c09a0c0000eadc0855adb415fa69a76fc10397dc2fb37039a000e029a32d628fe101d9c07f82bfd34c86c0b04ee7e3bbe317420ea098944464f18d701857c42fae94ff81bfaf838b6c16df1188ca462bd78b5dd1a2b7371f3108',
        sig: 'sigsKFbsguu6KmUyVbarrdZiqzF94zaaQh3GWu2gXE5sEdQQbq6RFbmfo8GeC4eFLtzzwEUidf1iSX6xYARMsF8d48HAxQv9',
      });
    });

    it('Should fail if signature is invalid', async () => {
      const signer = new RemoteSigner(
        'tz1iD5nmudc4QtfNW14WWaiP7JEDuUHnbXuv',
        'http://127.0.0.1:6732',
        {},
        httpBackend as any
      );

      httpBackend.createRequest
        .mockResolvedValueOnce({
          signature:
            'sigSpyZVEaJAsudrgCwqM7barZMR7XDB8xrEiEhKNz6hxeGc4EXh2NwM4TgeucxARMHYxGGZsAcwxFx5hfoerrztKtopmvvt', // Invalid signature
        })
        .mockResolvedValueOnce({
          public_key: 'edpkuAhkJ81xGyf4PcmRMHLSaQGbDEpkGhNbcjNVnKWKR8kqkgQR3f',
        });

      await expect(
        signer.sign(
          '0365cac93523b8c10346c0107cfea5e12ff3c759459020e532f299e2f41082f7cb6d0000f68c4abfa21dfc0c9efcf588190388cac85d9db60f81d6038b79d8030000000000b902000000b405000764045b0000000a2564656372656d656e74045b0000000a25696e6372656d656e740501035b0502020000008503210317057000010321057100020316072e020000002b032105700002032105710003034203210317057000010321057100020316034b051f020000000405200002020000002b0321057000020321057100030342032103170570000103210571000203160312051f0200000004052000020321053d036d0342051f020000000405200003000000020000'
        )
      ).rejects.toThrowError(/Invalid signature of bytes failed verification agaisnt public key/);
    });

    it('Should fail if pkh is invalid', async () => {
      try {
        new RemoteSigner(
          'tz9iD5nmudc4QtfNW14WWaiP7JEDuUHnbXuv',
          'http://127.0.0.1:6732',
          {},
          httpBackend as any
        );
      } catch (error: any) {
        expect(error.message).toContain(
          'Invalid public key hash "tz9iD5nmudc4QtfNW14WWaiP7JEDuUHnbXuv"'
        );
      }
    });

    it('Should strip trailing slashes when creating URL because it is assumed to be included in path', async () => {
      const signer = new RemoteSigner(
        'tz1iD5nmudc4QtfNW14WWaiP7JEDuUHnbXuv',
        'http://127.0.0.1:6732///',
        {},
        httpBackend as any
      );

      httpBackend.createRequest
        .mockResolvedValueOnce({
          signature:
            'sigiGUGvWRkoYuf7ReH3wWAYnpgBFTa2DJ4Nxi7v1Wy5KqS7sZaxNhRiW6ivuoSUdKZnyGTABVk23WnppatuYqHty7uDtWRY',
        })
        .mockResolvedValueOnce({
          public_key: 'edpkuAhkJ81xGyf4PcmRMHLSaQGbDEpkGhNbcjNVnKWKR8kqkgQR3f',
        });

      const signed = await signer.sign(
        '0365cac93523b8c10346c0107cfea5e12ff3c759459020e532f299e2f41082f7cb6d0000f68c4abfa21dfc0c9efcf588190388cac85d9db60f81d6038b79d8030000000000b902000000b405000764045b0000000a2564656372656d656e74045b0000000a25696e6372656d656e740501035b0502020000008503210317057000010321057100020316072e020000002b032105700002032105710003034203210317057000010321057100020316034b051f020000000405200002020000002b0321057000020321057100030342032103170570000103210571000203160312051f0200000004052000020321053d036d0342051f020000000405200003000000020000'
      );

      expect(httpBackend.createRequest.mock.calls[0][0]).toEqual({
        method: 'POST',
        url: 'http://127.0.0.1:6732/keys/tz1iD5nmudc4QtfNW14WWaiP7JEDuUHnbXuv',
        headers: undefined,
      });

      expect(httpBackend.createRequest.mock.calls[0][1]).toEqual(
        '0365cac93523b8c10346c0107cfea5e12ff3c759459020e532f299e2f41082f7cb6d0000f68c4abfa21dfc0c9efcf588190388cac85d9db60f81d6038b79d8030000000000b902000000b405000764045b0000000a2564656372656d656e74045b0000000a25696e6372656d656e740501035b0502020000008503210317057000010321057100020316072e020000002b032105700002032105710003034203210317057000010321057100020316034b051f020000000405200002020000002b0321057000020321057100030342032103170570000103210571000203160312051f0200000004052000020321053d036d0342051f020000000405200003000000020000'
      );

      expect(httpBackend.createRequest.mock.calls[1][0]).toEqual({
        method: 'GET',
        url: 'http://127.0.0.1:6732/keys/tz1iD5nmudc4QtfNW14WWaiP7JEDuUHnbXuv',
        headers: undefined,
      });

      expect(signed).toEqual({
        bytes:
          '0365cac93523b8c10346c0107cfea5e12ff3c759459020e532f299e2f41082f7cb6d0000f68c4abfa21dfc0c9efcf588190388cac85d9db60f81d6038b79d8030000000000b902000000b405000764045b0000000a2564656372656d656e74045b0000000a25696e6372656d656e740501035b0502020000008503210317057000010321057100020316072e020000002b032105700002032105710003034203210317057000010321057100020316034b051f020000000405200002020000002b0321057000020321057100030342032103170570000103210571000203160312051f0200000004052000020321053d036d0342051f020000000405200003000000020000',
        prefixSig:
          'sigiGUGvWRkoYuf7ReH3wWAYnpgBFTa2DJ4Nxi7v1Wy5KqS7sZaxNhRiW6ivuoSUdKZnyGTABVk23WnppatuYqHty7uDtWRY',
        sbytes:
          '0365cac93523b8c10346c0107cfea5e12ff3c759459020e532f299e2f41082f7cb6d0000f68c4abfa21dfc0c9efcf588190388cac85d9db60f81d6038b79d8030000000000b902000000b405000764045b0000000a2564656372656d656e74045b0000000a25696e6372656d656e740501035b0502020000008503210317057000010321057100020316072e020000002b032105700002032105710003034203210317057000010321057100020316034b051f020000000405200002020000002b0321057000020321057100030342032103170570000103210571000203160312051f0200000004052000020321053d036d0342051f0200000004052000030000000200009b00f3b02e3760092415595548e2bd6532b0223d8ff282d31b6f30e35592b6b91a4c37fb0a6a24cc8b5176cc497e204ab722a4711803121ff51dc5a450cfd10b',
        sig: 'sigiGUGvWRkoYuf7ReH3wWAYnpgBFTa2DJ4Nxi7v1Wy5KqS7sZaxNhRiW6ivuoSUdKZnyGTABVk23WnppatuYqHty7uDtWRY',
      });
    });

    it('Verify error message for signer.publicKey HttpResponse failure with STATUS_CODE.NOT_FOUND', async () => {
      const signer = new RemoteSigner(
        'tz1iD5nmudc4QtfNW14WWaiP7JEDuUHnbXuv',
        'http://127.0.0.1:6732',
        {},
        httpBackend as any
      );

      const expectedError = new HttpResponseError(
        'fail',
        STATUS_CODE.NOT_FOUND,
        'err',
        'test',
        'https://test.com'
      );

      httpBackend.createRequest.mockRejectedValue(expectedError);

      try {
        await signer.publicKey();
      } catch (error: any) {
        expect(error).toBeInstanceOf(PublicKeyNotFoundError);
      }
    });

    it('Verify error messages for signer.sign HttpResponse failure with STATUS_CODE.FORBIDDEN', async () => {
      const signer = new RemoteSigner(
        'tz1iD5nmudc4QtfNW14WWaiP7JEDuUHnbXuv',
        'http://127.0.0.1:6732',
        {},
        httpBackend as any
      );

      const expectedError = new HttpResponseError(
        'fail',
        STATUS_CODE.FORBIDDEN,
        'err',
        'test',
        'https://test.com'
      );

      httpBackend.createRequest.mockRejectedValue(expectedError);

      try {
        await signer.sign(
          '0365cac93523b8c10346c0107cfea5e12ff3c759459020e532f299e2f41082f7cb6d0000f68c4abfa21dfc0c9efcf588190388cac85d9db60f81d6038b79d8030000000000b902000000b405000764045b0000000a2564656372656d656e74045b0000000a25696e6372656d656e740501035b0502020000008503210317057000010321057100020316072e020000002b032105700002032105710003034203210317057000010321057100020316034b051f020000000405200002020000002b0321057000020321057100030342032103170570000103210571000203160312051f0200000004052000020321053d036d0342051f020000000405200003000000020000'
        );
      } catch (error: any) {
        expect(error).toBeInstanceOf(OperationNotAuthorizedError);
      }
    });

    it('Verify error messages for HttpResponse failure with STATUS_CODE.BAD_REQUEST', async () => {
      const signer = new RemoteSigner(
        'tz1iD5nmudc4QtfNW14WWaiP7JEDuUHnbXuv',
        'http://127.0.0.1:6732',
        {},
        httpBackend as any
      );

      const expectedError = new HttpResponseError(
        'fail',
        STATUS_CODE.BAD_REQUEST,
        'err',
        'test',
        'https://test.com'
      );

      httpBackend.createRequest.mockRejectedValue(expectedError);

      try {
        await signer.sign(
          '0365cac93523b8c10346c0107cfea5e12ff3c759459020e532f299e2f41082f7cb6d0000f68c4abfa21dfc0c9efcf588190388cac85d9db60f81d6038b79d8030000000000b902000000b405000764045b0000000a2564656372656d656e74045b0000000a25696e6372656d656e740501035b0502020000008503210317057000010321057100020316072e020000002b032105700002032105710003034203210317057000010321057100020316034b051f020000000405200002020000002b0321057000020321057100030342032103170570000103210571000203160312051f0200000004052000020321053d036d0342051f020000000405200003000000020000'
        );
      } catch (error: any) {
        expect(error).toBeInstanceOf(BadSigningDataError);
      }
    });

    it('signs and verifies operation bytes without global Buffer', async () => {
      const signer = new RemoteSigner(
        'tz1iD5nmudc4QtfNW14WWaiP7JEDuUHnbXuv',
        'http://127.0.0.1:6732',
        {},
        httpBackend as any
      );
      const signingBytes =
        '0365cac93523b8c10346c0107cfea5e12ff3c759459020e532f299e2f41082f7cb6d0000f68c4abfa21dfc0c9efcf588190388cac85d9db60f81d6038b79d8030000000000b902000000b405000764045b0000000a2564656372656d656e74045b0000000a25696e6372656d656e740501035b0502020000008503210317057000010321057100020316072e020000002b032105700002032105710003034203210317057000010321057100020316034b051f020000000405200002020000002b0321057000020321057100030342032103170570000103210571000203160312051f0200000004052000020321053d036d0342051f020000000405200003000000020000';
      const signature =
        'sigiGUGvWRkoYuf7ReH3wWAYnpgBFTa2DJ4Nxi7v1Wy5KqS7sZaxNhRiW6ivuoSUdKZnyGTABVk23WnppatuYqHty7uDtWRY';
      const signatureHex =
        '9b00f3b02e3760092415595548e2bd6532b0223d8ff282d31b6f30e35592b6b91a4c37fb0a6a24cc8b5176cc497e204ab722a4711803121ff51dc5a450cfd10b';

      httpBackend.createRequest
        .mockResolvedValueOnce({ signature })
        .mockResolvedValueOnce({
          public_key: 'edpkuAhkJ81xGyf4PcmRMHLSaQGbDEpkGhNbcjNVnKWKR8kqkgQR3f',
        })
        .mockResolvedValueOnce({ signature })
        .mockResolvedValueOnce({
          public_key: 'edpkuAhkJ81xGyf4PcmRMHLSaQGbDEpkGhNbcjNVnKWKR8kqkgQR3f',
        });

      const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'Buffer');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      delete (globalThis as any).Buffer;
      try {
        expect('Buffer' in globalThis).toBe(false);
        const unwatermarked = signingBytes.slice(2);
        const subviewWatermark = new Uint8Array([0xff, 3, 0xaa]).subarray(1, 2);
        const signed = await signer.sign(unwatermarked, subviewWatermark);
        expect(httpBackend.createRequest.mock.calls[0][1]).toBe(signingBytes);
        expect(signed).toEqual({
          bytes: unwatermarked,
          sig: signature,
          prefixSig: signature,
          sbytes: unwatermarked + signatureHex,
        });

        await expect(signer.sign(unwatermarked + '00', subviewWatermark)).rejects.toThrow();
      } finally {
        if (descriptor) {
          Object.defineProperty(globalThis, 'Buffer', descriptor);
        }
      }
    });

    it('rejects a mismatched public key in publicKey() and caches a verified public key', async () => {
      const badSigner = new RemoteSigner(
        'tz1iD5nmudc4QtfNW14WWaiP7JEDuUHnbXuv',
        'http://127.0.0.1:6732',
        {},
        httpBackend as any
      );
      httpBackend.createRequest.mockResolvedValueOnce({
        public_key: 'edpkuRkcStobJ569XFxmE6edyRQQzMmtf4ZnmPkTPfSQnt6P3Nym2V',
      });
      await expect(badSigner.publicKey()).rejects.toThrow(PublicKeyVerificationError);

      httpBackend.createRequest.mockReset();
      const goodSigner = new RemoteSigner(
        'tz1iD5nmudc4QtfNW14WWaiP7JEDuUHnbXuv',
        'http://127.0.0.1:6732',
        {},
        httpBackend as any
      );
      const signature =
        'sigiGUGvWRkoYuf7ReH3wWAYnpgBFTa2DJ4Nxi7v1Wy5KqS7sZaxNhRiW6ivuoSUdKZnyGTABVk23WnppatuYqHty7uDtWRY';
      const signingBytes =
        '0365cac93523b8c10346c0107cfea5e12ff3c759459020e532f299e2f41082f7cb6d0000f68c4abfa21dfc0c9efcf588190388cac85d9db60f81d6038b79d8030000000000b902000000b405000764045b0000000a2564656372656d656e74045b0000000a25696e6372656d656e740501035b0502020000008503210317057000010321057100020316072e020000002b032105700002032105710003034203210317057000010321057100020316034b051f020000000405200002020000002b0321057000020321057100030342032103170570000103210571000203160312051f0200000004052000020321053d036d0342051f020000000405200003000000020000';

      httpBackend.createRequest
        .mockResolvedValueOnce({
          public_key: 'edpkuAhkJ81xGyf4PcmRMHLSaQGbDEpkGhNbcjNVnKWKR8kqkgQR3f',
        })
        .mockResolvedValueOnce({ signature })
        .mockResolvedValueOnce({ signature });

      expect(await goodSigner.publicKey()).toBe(
        'edpkuAhkJ81xGyf4PcmRMHLSaQGbDEpkGhNbcjNVnKWKR8kqkgQR3f'
      );
      await goodSigner.sign(signingBytes);
      await goodSigner.sign(signingBytes);

      const getCalls = httpBackend.createRequest.mock.calls.filter(
        (call) => call[0].method === 'GET'
      );
      expect(getCalls).toHaveLength(1);
    });

    it('signs and verifies tz4 (BLS12-381) signatures', async () => {
      const signer = new RemoteSigner(
        'tz4BsmHRmR9BPaC5XVYNdXvtanf7FhocbPuX',
        'http://127.0.0.1:6732',
        {},
        httpBackend as any
      );
      const blsSig =
        'BLsigB6eNV5UFiQJRupPDaTBSAf5nJPdfePU9gEcGdktDb1zikKqj4jSYW9G6k3FkHggKEK9d2R3JYNExD7Cfr3XFFdPxcDnLBpBufW8NicuEpWYEeZfYtPFZxhm8gHbe1iyus8P9fvHxr';
      const blsPk =
        'BLpk1uUYc54VWmZ3Qgt4jmKDyDMSCq3VMDmNYrnV86U1T7ZbTms7NVLKD9T1qFfWPWM7mBuYa9uy';
      const msg = '0365cac93523b8c10346c0107cfea5e12ff3c759459020e532f299e2f41082f7cb';

      httpBackend.createRequest
        .mockResolvedValueOnce({ signature: blsSig })
        .mockResolvedValueOnce({ public_key: blsPk });

      const signed = await signer.sign(msg);
      expect(signed.prefixSig).toBe(blsSig);
      expect(signed.sig).toBe(blsSig);
      expect(signed.bytes).toBe(msg);
      expect(signed.sbytes).toBe(
        msg +
          'ff03a8f65d50fe4e8fd36bfc8ea8236051f05cc14c4275355a352ce291436ec05f22a5488ae8d95c63c1f5ce84dc2dba995204168bafe6027c54cde9be362dc40693a974c6be308a5ec5a8bc22fb953394ec5e188c738a83afb6ff17db30cd4639c8'
      );
    });

    it('signs and verifies tz5 (ML-DSA-44) signatures', async () => {
      const signer = new RemoteSigner(
        'tz5eLmWYMSgxKkJmrZXRixJdThd3dRMrM31A',
        'http://127.0.0.1:6732',
        {},
        httpBackend as any
      );
      const mldsaPk =
        'mdpk2t6WjNBdN6RvJEHQ8pQFg3V4HoegkV3jzKNPtBXG7UWuFRSH2YPNayk29WUHYBzo4KzuXVEj2G4uk5sz6mwwNr7muMts4CLaLA8fr6dntU2xNm2c7iBP27xQPi1N38j6jZoakezv9Ge1ityUGXu6DW9RJLfJTtSdUmdLMPTAZqyr8U4hpJjAVETD7SZEvznpsPz5gUCsgkEEauEAvMzJRzBunaWApWCr6P9uxDzXaJJCEJh5KY8MWLoLLvjxS62uh6y916xj8Rm8im3JqkLSFFmrBwMt1i6X2aNeyfpkD56z1USWn1CmWgH7AcDc3yDCft2eNc5yVRjj2nKEg9aQUjyiqJwq6Du8oqQdk6E9s6TCXqhuod1qYDkTrB4sB1bxpDau8Nqn83xgRE919Ttror71KyfSUnu76T1vUCX1fHvU6XC4j2mdqi2xXhQwajdvdUyyDd38CxejRfGAHYE3GqfXsnG6FPRpJSwkoYZMbigQXvNZwzxHtMNZ9nW89egUyghSTYH2ANshV6yMP5Hftkk1tmGpksid3eE13oKmwmveRTPq42NMEPnsDUweFUK4GQbXPjojeqAyV6oytRVhK1CQsGzmqFKtG1TLUQV2aT2Hrh4DsMkBHCkGLwfv6VpJe4r4BqrcDPbWQ4jipAsmxpLbxJQ9jRvmMZJot5yE6H92p1s2k4Cgip9awGygg5LPy7m9kcFsZKe1rBZyCrUJXrT3bXykxAergAQu8x8eeHWZ4ko5smRr1uQHDNRPE2S14XxgMLu1kjkn63QU2seQM95ZApXcP4HjmyBMVYzYkWxdfa6j4KpzLn36oc7Mu4vUCoNAjaNg5Nwceoy5cRfwPgrR9o1aAVoK7d1gkrU4fDEkv2agAd6AsNAF1gLTiTawcM83RUWRKaUD8svvGbdDTE7DHitZQFS5ebPFHNeqyg1iXLJ54RiNXnanhC213rMXnweVkUEd6uWxTpoUaCJYZDsQMQ3AeqL1hS4136fE1aFi5GHFMu4FuqP9rx2SWW7BLU7qjJVDXFpNVetAA1Rkd2QJT5DVQHajFEKSGYSs7mNT5sK45ep8s73kjLQESL7fy5RRdCCCgQAe6aDscasr4eUzzvBFD1piwM9kvEXrA7VCBDY5skTwgCKWmmbWea2AQueEREpzcc5jYmoFVNMm2sJUdYbreYnmv23dFYp3RnMJepTiFXFwotPd8YZuQTgV1tcKQXQY7tzrUhHChDvYvUhRLn5BYxk5Ux6Q4gPMA3xgvNt5FMEuoPfiPNVuDF1aRX2BaEpqz59iF6guRgJNbhDvPJgnAiKsgwdUNsEi1zYHm2buUJ5aqAS3FUdcaR3fokytKnyJm5C9t4aY3QwSTzynxA2b9mn5DZnsg83GHnB7DzxL71PdsGUt1Q7dFb7mCDBApy9hZbZBYkv4ffzp2HYM9jFab4GTKQBmxznJDf7NrnAoEPHZ9DV2yZEcb1p2QYTEB8ZsNw7FsZUnzWyafDDu4QYqtKNVou4xWf8XdYRHTd4MWKKfmrGpYkgWd4fxTx7PfnBnMhE3zpEpjQ75DKH8CYtNDUhZ66fVzahnxXryMoLAYjtSdrNiwsVNpR7T9tt2FUMSMcYfLsVKGPQZWVdUQkbpUag2gLVmXCRmT6uz2ywk3cysM1PAYeg5UtrTbgYC9RRfGmj2qRr9WtAiZfpjkPXmiGB9A4TmkviFmcLotaBtKsccVPYX4ZphhckMHvRsqq6rM8uQV7M16WkigL7gFJC6ut1xkKw8rjvXoQRboyrhczTQdn1gnv57RMFkbH1eGY';
      const mldsaSig =
        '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';
      const msg = '0365cac93523b8c10346c0107cfea5e12ff3c759459020e532f299e2f41082f7cb';

      httpBackend.createRequest
        .mockResolvedValueOnce({ signature: mldsaSig })
        .mockResolvedValueOnce({ public_key: mldsaPk });

      const signed = await signer.sign(msg);
      expect(signed.prefixSig).toBe(mldsaSig);
      expect(signed.sig).toBe(mldsaSig);
      expect(signed.bytes).toBe(msg);
      expect(signed.sbytes.startsWith(msg + 'ff04')).toBe(true);
      expect(signed.sbytes.length).toBe(msg.length + 4 + 2420 * 2);
    });
  });
});

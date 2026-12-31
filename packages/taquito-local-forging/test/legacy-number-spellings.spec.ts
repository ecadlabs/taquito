import { LocalForger } from '../src/taquito-local-forging';

const forger = new LocalForger();
const branch = 'BLockGenesisGenesisGenesisGenesisGenesisf79b5d1CoW2';
const source = 'tz1VSUr8wwNhLAzempoch5d6hLRiTh8Cjcjb';

const transaction = (fields: Record<string, unknown>) => ({
  branch,
  contents: [
    {
      kind: 'transaction',
      source,
      fee: '1420',
      counter: '1',
      gas_limit: '10600',
      storage_limit: '300',
      amount: '1000',
      destination: source,
      ...fields,
    },
  ],
});

const attestation = (level: unknown) => ({
  branch,
  contents: [
    {
      kind: 'attestation',
      slot: 7,
      level,
      round: 0,
      block_payload_hash: 'vh1g87ZG6scSYxKhspAUzprQVuLAyoa5qMBKcUfjgnQGnFb3dJcG',
    },
  ],
});

const forge = (op: unknown) => forger.forge(op as never);

// 25.2.0 parsed these with BigNumber and encoded them as the integer they spell.
describe('number spellings that 25.2.0 encoded as integers', () => {
  it.each(['+1420', ' 1420', '1420 ', '1420.0', '1420.', '01420'])(
    'forges Zarith fee %j like "1420"',
    async (fee) => {
      expect(await forge(transaction({ fee }))).toBe(await forge(transaction({ fee: '1420' })));
    }
  );

  it('forges Zarith "-0" like "0"', async () => {
    expect(await forge(transaction({ fee: '-0' }))).toBe(await forge(transaction({ fee: '0' })));
  });

  it.each([
    ['+5', '5'],
    [' 5', '5'],
    ['1.0', '1'],
    ['-0', '0'],
    ['-05', '-5'],
  ])('forges Michelson int %j like %j', async (spelled, canonical) => {
    const withInt = (int: string) =>
      transaction({ parameters: { entrypoint: 'default', value: { int } } });
    expect(await forge(withInt(spelled))).toBe(await forge(withInt(canonical)));
  });

  it.each(['+7', ' 7', '7.0'])('forges level %j like 7', async (level) => {
    expect(await forge(attestation(level))).toBe(await forge(attestation(7)));
  });
});

// 25.2.0 encoded these as some other value, so rejecting them fixes a silent error.
describe('number spellings that 25.2.0 encoded as wrong values', () => {
  it.each(['', '-1', '1420.5', 'abc', '1e3', ' '])('rejects Zarith fee %j', (fee) => {
    expect(() => forge(transaction({ fee }))).toThrow(TypeError);
  });

  it.each(['', '1.5', '+', 'abc'])('rejects Michelson int %j', (int) => {
    expect(() =>
      forge(transaction({ parameters: { entrypoint: 'default', value: { int } } }))
    ).toThrow('Invalid Michelson value');
  });

  it.each(['7.5', '', '-1'])('rejects level %j', (level) => {
    expect(() => forge(attestation(level))).toThrow(TypeError);
  });
});

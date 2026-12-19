// Some runtimes have no TextEncoder or TextDecoder. Importing the package must still work there;
// only packing or unpacking strings needs them.
describe('import without TextEncoder and TextDecoder', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('does not throw', async () => {
    vi.resetModules();
    vi.stubGlobal('TextEncoder', undefined);
    vi.stubGlobal('TextDecoder', undefined);

    await expect(import('../src/taquito-michel-codec')).resolves.toHaveProperty('packDataBytes');
  });

  it('creates the encoder on first use', async () => {
    vi.resetModules();
    vi.stubGlobal('TextEncoder', undefined);
    vi.stubGlobal('TextDecoder', undefined);
    const { packDataBytes, unpackData } = await import('../src/taquito-michel-codec');
    vi.unstubAllGlobals();

    const packed = packDataBytes({ string: 'tez' }, { prim: 'string' });
    expect(packed.bytes).toBe('05010000000374657a');
    expect(unpackData(packed.bytes.match(/../g)!.map((b) => parseInt(b, 16)))).toEqual({
      string: 'tez',
    });
  });
});

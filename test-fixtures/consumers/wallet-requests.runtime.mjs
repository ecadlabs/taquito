// Runs against the installed packages through require and import (see scripts/test-installed-consumers.mjs).
export default async function ({ assert, load }) {
  const api = await load('@taquito/wallet-requests');
  const payload = api.packMessageText('Tezos Signed Message: é');
  assert.equal(payload, '05010000001854657a6f73205369676e6564204d6573736167653a20c3a9');
  assert.deepEqual(api.inspectSignPayload(payload, 'micheline'), {
    valid: true,
    normalizedHex: payload,
    kind: 'signed_message_text',
    validation: 'canonical_micheline',
    decodedText: 'Tezos Signed Message: é',
  });
  assert.equal(api.inspectSignPayload('0300', 'raw').valid, false);
  assert.equal(api.inspectSignPayload(payload, undefined).valid, false);
  assert.equal(api.inspectSignPayloadByPrefix(payload).kind, 'signed_message_text');

  const delegation = { kind: 'delegation', delegate: 'tz1VSUr8wwNhLAzempoch5d6hLRiTh8Cjcjb' };
  assert.equal(api.isPartialTezosOperation(delegation), true);
  assert.equal(api.isPartialTezosOperation({ ...delegation, fee: '1' }), false);
  assert.deepEqual(api.sanitizePartialTezosOperations([{ ...delegation, counter: '1' }]), [
    delegation,
  ]);
  assert.match(api.VERSION.commitHash, /^[0-9a-f]{40}$/);
}

import { CONFIGS, createRpcClient, waitForRpcState } from "../../config";
import { PrefixV2 } from "@taquito/utils";
import { UnitValue, OpKind, TezosToolkit } from "@taquito/taquito";
import crypto from 'crypto';
import { PvmKind } from "@taquito/rpc";
import { sequentialTestSuite } from '../../sequential-test';

CONFIGS().forEach(({ lib, rpc, networkName, setup, createAddress, knownBaker, knownTicketContract }) => {
  const Tezos = lib;

  const createFundedTz4 = async () => {
    const tz4 = await createAddress(PrefixV2.BLS12_381SecretKey);
    const fundOp = await Tezos.contract.transfer({ to: await tz4.signer.publicKeyHash(), amount: 8.5 });
    await fundOp.confirmation();
    expect(fundOp.status).toBe('applied');
    return tz4;
  };

  const createFundedRevealedTz4 = async () => {
    const tz4 = await createFundedTz4();
    const revealOp = await tz4.contract.reveal({});
    await revealOp.confirmation();
    expect(revealOp.status).toBe('applied');
    return tz4;
  };

  describe(`Test Tz4 account operations through contract API using: ${rpc}`, () => {
    let Tz4: TezosToolkit;
    let contractAddress = 'KT1XgwgLtcD79LzFifBKxU2TYwKzQ6iUwwj1';
    const step = sequentialTestSuite();

    beforeAll(async () => {
      await setup({
        preferFreshKey: true,
        minBalanceMutez: 9000000,
        maxAttempts: 8,
      });
      Tz4 = await createFundedTz4();
    });

    step('verify that reveal fee and gas is sufficient', async () => {
      const estimated = await Tz4.estimate.reveal({});
      expect(estimated?.suggestedFeeMutez).toBeGreaterThanOrEqual(735);
      expect(estimated?.gasLimit).toBeGreaterThanOrEqual(3250);
      expect(estimated?.storageLimit).toBe(0);

      const revealOp = await Tz4.contract.reveal({});
      await revealOp.confirmation();
      expect(revealOp.status).toBe('applied');
    });

    step('verify that transfer to revealed account fee and gas is sufficient', async () => {
      const estimated = await Tz4.estimate.transfer({ to: knownBaker, amount: 1 });
      expect(estimated?.suggestedFeeMutez).toBeGreaterThanOrEqual(366);
      expect(estimated?.gasLimit).toBeGreaterThanOrEqual(2101);
      expect(estimated?.storageLimit).toBe(0);

      const transferOp = await Tz4.contract.transfer({ to: knownBaker, amount: 1 });
      await transferOp.confirmation();
      expect(transferOp.status).toBe('applied');
    });

    step('verify that transfer to unrevealed account fee and gas is sufficient', async () => {
      const unrevealedAcc = await createAddress(PrefixV2.P256SecretKey);
      const unrevealedPkh = await unrevealedAcc.signer.publicKeyHash();
      const estimated = await Tz4.estimate.transfer({ to: unrevealedPkh, amount: 1 });
      expect(estimated?.suggestedFeeMutez).toBeGreaterThanOrEqual(368);
      expect(estimated?.gasLimit).toBeGreaterThanOrEqual(2101);
      expect(estimated?.storageLimit).toBe(277);

      const transferOp = await Tz4.contract.transfer({ to: unrevealedPkh, amount: 1 });
      await transferOp.confirmation();
      expect(transferOp.status).toBe('applied');
    });

    step('verify that originate fee and gas is sufficient', async () => {
      const estimated = await Tz4.estimate.originate({ code: "parameter unit; storage unit; code {CDR; NIL operation; PAIR};", storage: "unit" });
      expect(estimated?.suggestedFeeMutez).toBeGreaterThanOrEqual(232);
      expect(estimated?.gasLimit).toBeGreaterThanOrEqual(609);
      expect(estimated?.storageLimit).toBe(315);

      const originateOp = await Tz4.contract.originate({ code: "parameter unit; storage unit; code {CDR; NIL operation; PAIR};", storage: "unit" });
      await originateOp.confirmation();
      contractAddress = originateOp.contractAddress!;
      expect(originateOp.status).toBe('applied');
    });

    step('verify that contractCall fee and gas is sufficient', async () => {
      const contract = await Tz4.contract.at(contractAddress);
      const method = contract.methodsObject.default(UnitValue);
      const estimated = await Tz4.estimate.contractCall(method);
      expect(estimated?.suggestedFeeMutez).toBeGreaterThanOrEqual(195);
      expect(estimated?.gasLimit).toBeGreaterThanOrEqual(404);
      expect(estimated?.storageLimit).toBe(0);

      const contractCallOp = await method.send();
      await contractCallOp.confirmation();
      expect(contractCallOp.status).toBe('applied');
    });

    step('verify that setDelegate fee and gas is sufficient', async () => {
      const estimated = await Tz4.estimate.setDelegate({ delegate: knownBaker, source: await Tz4.signer.publicKeyHash() });
      expect(estimated?.suggestedFeeMutez).toBeGreaterThanOrEqual(161);
      expect(estimated?.gasLimit).toBeGreaterThanOrEqual(100);
      expect(estimated?.storageLimit).toBe(0);

      const setDelegateOp = await Tz4.contract.setDelegate({ delegate: knownBaker, source: await Tz4.signer.publicKeyHash() });
      await setDelegateOp.confirmation();
      expect(setDelegateOp.status).toBe('applied');
    });

    step('verify that registerDelegate fee and gas is sufficient', async () => {
      const estimated = await Tz4.estimate.registerDelegate({});
      expect(estimated?.suggestedFeeMutez).toBeGreaterThanOrEqual(161);
      expect(estimated?.gasLimit).toBeGreaterThanOrEqual(100);
      expect(estimated?.storageLimit).toBe(0);

      const registerDelegateOp = await Tz4.contract.registerDelegate({});
      await registerDelegateOp.confirmation();
      expect(registerDelegateOp.status).toBe('applied');
    });

    step('verify that increase_paid_storage fee and gas is sufficient', async () => {
      const estimated = await Tz4.estimate.increasePaidStorage({ amount: 3, destination: contractAddress });
      expect(estimated?.suggestedFeeMutez).toBeGreaterThanOrEqual(162);
      expect(estimated?.gasLimit).toBeGreaterThanOrEqual(100);
      expect(estimated?.storageLimit).toBe(0);

      const increasePaidStorageOp = await Tz4.contract.increasePaidStorage({ amount: 3, destination: contractAddress });
      await increasePaidStorageOp.confirmation();
      expect(increasePaidStorageOp.status).toBe('applied');
    });

    step('verify that register_global_constant fee and gas is sufficient', async () => {
      const randomAnnots = () => crypto.randomBytes(3).toString('hex');
      const code = {
        prim: 'list',
        args: [{ prim: 'nat' }],
        annots: [`%${randomAnnots()}`]
      };

      const estimated = await Tz4.estimate.registerGlobalConstant({ value: code });
      expect(estimated?.suggestedFeeMutez).toBeGreaterThanOrEqual(193);
      expect(estimated?.gasLimit).toBeGreaterThanOrEqual(433);
      expect(estimated?.storageLimit).toBe(100);

      const registerGlobalConstantOp = await Tz4.contract.registerGlobalConstant({
        value: code,
      });
      await registerGlobalConstantOp.confirmation();
      expect(registerGlobalConstantOp.status).toBe('applied');
    });
  });

  describe(`Test Tz4 consensus key updates through contract API using: ${rpc}`, () => {
    let Tz4: TezosToolkit;

    beforeAll(async () => {
      await setup({
        preferFreshKey: true,
        minBalanceMutez: 9000000,
        maxAttempts: 8,
      });
      Tz4 = await createFundedTz4();
    });

    it('verify that update_consensus_key fee and gas is sufficient', async () => {
      const consensusAcc = await createAddress(PrefixV2.BLS12_381SecretKey);
      const consensusPk = await consensusAcc.signer.publicKey();
      const proof = await consensusAcc.signer.provePossession!();
      const estimated = await Tz4.estimate.batch([
        { kind: OpKind.DELEGATION, source: await Tz4.signer.publicKeyHash(), delegate: await Tz4.signer.publicKeyHash() },
        { kind: OpKind.UPDATE_CONSENSUS_KEY, pk: consensusPk, proof: proof.prefixSig }]);

      expect(estimated).toHaveLength(3);
      const [, delegationEstimate, keyUpdateEstimate] = estimated;
      expect(delegationEstimate.gasLimit).toBeGreaterThanOrEqual(100);
      expect(delegationEstimate.storageLimit).toBe(0);
      expect(keyUpdateEstimate.gasLimit).toBeGreaterThanOrEqual(1772);
      expect(keyUpdateEstimate.storageLimit).toBe(0);

      const updateConsensusKeyOp = await Tz4.contract.batch()
        .withDelegation({
          source: await Tz4.signer.publicKeyHash(),
          delegate: await Tz4.signer.publicKeyHash(),
          fee: delegationEstimate.suggestedFeeMutez,
          gasLimit: delegationEstimate.gasLimit,
          storageLimit: delegationEstimate.storageLimit,
        })
        .withUpdateConsensusKey({
          pk: consensusPk,
          proof: proof.prefixSig,
          fee: keyUpdateEstimate.suggestedFeeMutez,
          gasLimit: keyUpdateEstimate.gasLimit,
          storageLimit: keyUpdateEstimate.storageLimit,
        })
        .send();
      await updateConsensusKeyOp.confirmation();
      expect(updateConsensusKeyOp.status).toBe('applied');
    });
  });

  describe(`Test Tz4 companion key updates through contract API using: ${rpc}`, () => {
    let Tz4: TezosToolkit;

    beforeAll(async () => {
      await setup({
        preferFreshKey: true,
        minBalanceMutez: 9000000,
        maxAttempts: 8,
      });
      Tz4 = await createFundedTz4();
    });

    it('verify that update_companion_key fee and gas is sufficient', async () => {
      const companionAcc = await createAddress(PrefixV2.BLS12_381SecretKey);
      const companionPk = await companionAcc.signer.publicKey();
      const companionProof = (await companionAcc.signer.provePossession!()).prefixSig;
      const estimated = await Tz4.estimate.batch([
        { kind: OpKind.DELEGATION, source: await Tz4.signer.publicKeyHash(), delegate: await Tz4.signer.publicKeyHash() },
        { kind: OpKind.UPDATE_COMPANION_KEY, pk: companionPk, proof: companionProof }]);

      expect(estimated).toHaveLength(3);
      const [, delegationEstimate, keyUpdateEstimate] = estimated;
      expect(delegationEstimate.gasLimit).toBeGreaterThanOrEqual(100);
      expect(delegationEstimate.storageLimit).toBe(0);
      expect(keyUpdateEstimate.gasLimit).toBeGreaterThanOrEqual(1772);
      expect(keyUpdateEstimate.storageLimit).toBe(0);

      const updateCompanionKeyOp = await Tz4.contract.batch()
        .withDelegation({
          source: await Tz4.signer.publicKeyHash(),
          delegate: await Tz4.signer.publicKeyHash(),
          fee: delegationEstimate.suggestedFeeMutez,
          gasLimit: delegationEstimate.gasLimit,
          storageLimit: delegationEstimate.storageLimit,
        })
        .withUpdateCompanionKey({
          pk: companionPk,
          proof: companionProof,
          fee: keyUpdateEstimate.suggestedFeeMutez,
          gasLimit: keyUpdateEstimate.gasLimit,
          storageLimit: keyUpdateEstimate.storageLimit,
        })
        .send();
      await updateCompanionKeyOp.confirmation();
      expect(updateCompanionKeyOp.status).toBe('applied');
    });
  });

  describe(`Test Tz4 ticket and smart rollup operations through contract API using: ${rpc}`, () => {
    let Tz4: TezosToolkit;

    beforeAll(async () => {
      await setup({
        preferFreshKey: true,
        minBalanceMutez: 9000000,
        maxAttempts: 8,
      });
      Tz4 = await createFundedRevealedTz4();
    });

    it('verify that transferTicket fee and gas is sufficient', async () => {
      const client = createRpcClient(rpc, networkName);
      const tz4Pkh = await Tz4.signer.publicKeyHash();
      const ticketContract = await Tezos.contract.at(knownTicketContract);
      const ticket = { ticketer: knownTicketContract, content_type: { prim: 'string' }, content: { string: 'Ticket' } };
      const issueOp = await ticketContract.methodsObject.default([tz4Pkh, '3']).send();
      await issueOp.confirmation();

      const block = await waitForRpcState(
        Tezos,
        () => client.getBlock({ block: String(issueOp.includedInBlock) }),
        (candidate) => candidate.operations[3]?.some(({ hash }) => hash === issueOp.hash) ?? false,
        { description: `ticket issuance block ${issueOp.includedInBlock} for ${issueOp.hash}` }
      );
      const issuance = block.operations[3]?.find(({ hash }) => hash === issueOp.hash);
      const transaction = issuance?.contents.find(
        (content) => content.kind === OpKind.TRANSACTION && 'metadata' in content
      );
      const receiptContext = `Ticket issuance ${issueOp.hash} in block ${block.hash}`;
      expect(transaction?.metadata.operation_result.status, receiptContext).toBe('applied');

      const delivery = transaction?.metadata.internal_operation_results?.find(
        (operation) => operation.kind === OpKind.TRANSACTION && operation.destination === tz4Pkh
      );
      expect(delivery?.result, receiptContext).toMatchObject({
        status: 'applied',
        ticket_receipt: expect.arrayContaining([
          expect.objectContaining({
            ticket_token: ticket,
            updates: expect.arrayContaining([{ account: tz4Pkh, amount: '3' }]),
          }),
        ]),
      });

      const ticketBalance = await client.getTicketBalance(tz4Pkh, ticket, { block: block.hash });
      expect(ticketBalance, `${receiptContext}, balance for ${tz4Pkh}`).toBe('3');

      const estimated = await Tz4.estimate.transferTicket({
        ticketContents: ticket.content,
        ticketTy: ticket.content_type,
        ticketTicketer: ticket.ticketer,
        ticketAmount: 1,
        destination: knownBaker,
        entrypoint: 'default'
      });
      expect(estimated?.suggestedFeeMutez).toBeGreaterThanOrEqual(355);
      expect(estimated?.gasLimit).toBeGreaterThanOrEqual(1545);
      // storageLimit is 0 or 86 depending on whether the ticket destination
      // already holds a balance for this ticket (allocation jitter, not protocol).
      expect([0, 86]).toContain(estimated?.storageLimit);

      const transferTicketOp = await Tz4.contract.transferTicket({
        ticketContents: ticket.content,
        ticketTy: ticket.content_type,
        ticketTicketer: ticket.ticketer,
        ticketAmount: 1,
        destination: knownBaker,
        entrypoint: 'default',
      });
      await transferTicketOp.confirmation();
      expect(transferTicketOp.status).toBe('applied');
    });

    it('verify that smart_rollup_originate fee and gas is sufficient', async () => {
      const kernel = '23212f7573722f62696e2f656e762073680a6578706f7274204b45524e454c3d22303036313733366430313030303030303031323830373630303337663766376630313766363030323766376630313766363030353766376637663766376630313766363030313766303036303031376630313766363030323766376630303630303030303032363130333131373336643631373237343566373236663663366337353730356636333666373236353061373236353631363435663639366537303735373430303030313137333664363137323734356637323666366336633735373035663633366637323635306337373732363937343635356636663735373437303735373430303031313137333664363137323734356637323666366336633735373035663633366637323635306237333734366637323635356637373732363937343635303030323033303530343033303430353036303530333031303030313037313430323033366436353664303230303061366236353732366536353663356637323735366530303036306161343031303432613031303237663431666130303266303130303231303132303030326630313030323130323230303132303032343730343430343165343030343131323431303034316534303034313030313030323161306230623038303032303030343163343030366230623530303130353766343166653030326430303030323130333431666330303266303130303231303232303030326430303030323130343230303032663031303032313035323030313130303432313036323030343230303334363034343032303030343130313661323030313431303136623130303131613035323030353230303234363034343032303030343130373661323030363130303131613062306230623164303130313766343164633031343138343032343139303163313030303231303034313834303232303030313030353431383430323130303330623062333830353030343165343030306231323266366236353732366536353663326636353665373632663732363536323666366637343030343166383030306230323030303130303431666130303062303230303032303034316663303030623032303030303030343166653030306230313031220a';
      const parametersType = { prim: 'bytes' };
      const estimated = await Tz4.estimate.smartRollupOriginate({
        pvmKind: PvmKind.WASM2,
        kernel,
        parametersType,
      });
      expect(estimated?.suggestedFeeMutez).toBeGreaterThanOrEqual(1191);
      expect(estimated?.gasLimit).toBeGreaterThanOrEqual(1965);
      expect(estimated?.storageLimit).toBe(6572);

      const smartRollupOriginateOp = await Tz4.contract.smartRollupOriginate({
        pvmKind: PvmKind.WASM2,
        kernel,
        parametersType,
      });
      await smartRollupOriginateOp.confirmation();
      expect(smartRollupOriginateOp.status).toBe('applied');
    });

    it('verify that smart_rollup_add_messages fee and gas is sufficient', async () => {
      const message = ['0000000031010000000b48656c6c6f20776f726c6401bdb6f61e4f12c952f807ae7d3341af5367887dac000000000764656661756c74'];
      const estimated = await Tz4.estimate.smartRollupAddMessages({
        message,
      });
      expect(estimated?.suggestedFeeMutez).toBeGreaterThanOrEqual(213);
      expect(estimated?.gasLimit).toBeGreaterThanOrEqual(203);
      expect(estimated?.storageLimit).toBe(0);

      const smartRollupAddMessagesOp = await Tz4.contract.smartRollupAddMessages({
        message,
      });
      await smartRollupAddMessagesOp.confirmation();
      expect(smartRollupAddMessagesOp.status).toBe('applied');
    });
  });
});

// Month 2: move governance to a new DAO contract. TESTNET ONLY.
//
//   node scripts/month2/dao_rollout.mjs revoke-old [--dry-run]
//     Takes the Executor role away from two wallets on the OLD DAO. Touches
//     nothing else there. --dry-run only simulates.
//   node scripts/month2/dao_rollout.mjs deploy [--dry-run]
//     SENDS up to five transactions from `deployer`: upload the pinned build,
//     deploy, initialize straight after, grant two roles. Then runs check.
//     Does NOT link the vault. --dry-run sends nothing and signs nothing.
//   node scripts/month2/dao_rollout.mjs check
//     Read-only: the new DAO's code, vault and roles, and which DAO the vault obeys.
//   node scripts/month2/dao_rollout.mjs link [--dry-run]
//     SENDS one transaction: the vault obeys the new DAO. Then checks that
//     nothing else in the vault changed. --dry-run simulates it with a real
//     admin signature, valid only for this address and the current nonce.
//   node scripts/month2/dao_rollout.mjs link-rollback [--dry-run]
//     SENDS one transaction: back to the old DAO, with its known problems.
//
// Safe to run again: the chain is read first, and a step that is already done
// is not sent again. The new DAO's address follows from the deployer and SALT,
// so it is known in advance and a second run finds the same contract. A send
// that was interrupted stops the script until a person has checked the chain.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Account, Address, Networks, Operation, StrKey, TransactionBuilder, hash as sha256, rpc, scValToNative, xdr } from '@stellar/stellar-sdk';
import { ID, NET, TxLog, VAULT, XLM_SAC, addressOf, adminSigs, root, sourceArgs, sv, view } from './lib.mjs';

/** The September DAO. Fixed here on purpose: the shared DAO constant will move to the new one. */
const OLD_DAO = 'CB3A3IZMHF7EUM75CP5FFA6XZNABLRZAT5JL6XC4SZX3FWGRVMQM6KPY';
const REVOKE = [
  'CBC6URNHFXRGCOT5U3H7H2WH5SE5X43EE3XMMDAEXWAWDBCLJ6IOLTE2',
  'CC3URXMR75TCD46NCPRSRSFQ7ZITAPDGX6VPERNRXSSHYT3N25MFPHDO',
];
/** Roles that must not change on the old DAO. */
const KEEP = {
  GA4M2FME27D2IG7W5AFMZCVUJ2U67PIIYIRGJNSAUCFY6NZHYE7KSVSV: 'Admin',
  GAQLUBJ44ZQFRLQD44KB5ZMVDJNVDJXUIVH7R7JCGX2ZQKECOQ3RHVT5: 'Proposer',
  CCMMEA3XNM2OMEOBRU7PO2ZWQUD4BD3NQDPLPMM6MGMFRRASK4CPFIB5: 'Executor',
};

const DAO_WASM = path.join(root, 'contracts', 'target', 'wasm32v1-none', 'release', 'tyfi_dao.wasm');
/** The build the suites were run on. Nothing else may be uploaded. */
const DAO_WASM_HASH = 'b19ce9ea8c5f934080bfb25dbc414512537518f98f2e681ff8997232c337a4a2';
const SALT = crypto.createHash('sha256').update('tyfi-dao month 2 testnet').digest();
/** The only roles on the new DAO, besides Admin for the deployer. */
const GRANT = {
  GAQLUBJ44ZQFRLQD44KB5ZMVDJNVDJXUIVH7R7JCGX2ZQKECOQ3RHVT5: 'Proposer', // alice
  CCMMEA3XNM2OMEOBRU7PO2ZWQUD4BD3NQDPLPMM6MGMFRRASK4CPFIB5: 'Executor', // co-op passkey wallet
};

const log = new TxLog(path.join(root, 'contracts', 'deployments', 'month2-dao-testnet.json'), { network: 'testnet', oldDao: OLD_DAO, steps: [] });
const server = new rpc.Server('https://soroban-testnet.stellar.org');
const dryRun = process.argv.includes('--dry-run');
const stop = (why) => { throw new Error(`STOP: ${why}`); };
const role = (dao, address) => JSON.parse(view(dao, 'get_role', ['--addr', address]) || 'null');
const proposals = (dao) => {
  const count = Number(view(dao, 'get_proposal_count').replace(/"/g, ''));
  return Array.from({ length: count }, (_, i) => JSON.parse(view(dao, 'get_proposal_status', ['--proposal_id', String(i + 1)])));
};
const firstLines = (s) => s.trim().split('\n').slice(0, 4).join('\n');
const call = (dao, fn, args, send) => spawnSync('stellar', ['contract', 'invoke', '--id', dao, ...sourceArgs(ID.deployer), ...NET, `--send=${send}`, '--', fn, ...args], { encoding: 'utf8' });

/** Simulates, then sends once. The hash is the CLI's own, confirmed on the RPC. */
async function simulateAndSend(step, dao, fn, args, details) {
  const sim = call(dao, fn, args, 'no');
  if (sim.status !== 0) stop(`${step} is refused in simulation:\n${firstLines(sim.stderr)}`);
  console.log(`  simulation ok: ${step}`);
  if (dryRun) return;
  await sendOnce(step, () => call(dao, fn, args, 'yes'), { contract: dao, ...details });
}

async function sendOnce(step, send, details) {
  if (log.data.sending) stop(`${log.data.sending} was being sent when an earlier run ended. Check the chain first.`);
  log.data.sending = step;
  log.save();
  const res = send();
  // The CLI also prints the code hash when it uploads or deploys.
  const hash = (res.stderr.match(/\b[0-9a-f]{64}\b/g) ?? []).find((h) => h !== DAO_WASM_HASH);
  if (res.status !== 0 || !hash) stop(`${step} did not finish${hash ? ` (${hash})` : ''}:\n${firstLines(res.stderr)}`);
  let tx = await server.getTransaction(hash);
  for (let i = 0; i < 20 && tx.status === 'NOT_FOUND'; i++) {
    await new Promise((r) => setTimeout(r, 1_000));
    tx = await server.getTransaction(hash);
  }
  if (tx.status !== 'SUCCESS') stop(`${step} ${hash} is ${tx.status}`);
  delete log.data.sending;
  log.record(step, { hash, actor: ID.deployer, ledger: tx.ledger, closedAt: new Date(Number(tx.createdAt) * 1000).toISOString(), ...details });
}

const createOp = (admin, wasmHash) => Operation.createCustomContract({ address: Address.fromString(admin), wasmHash: Buffer.from(wasmHash, 'hex'), salt: SALT });
const instanceKey = xdr.ScVal.scvLedgerKeyContractInstance();
/** The contract's code hash and instance storage, or null if it does not exist. */
async function instanceOf(id) {
  const key = xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: Address.fromString(id).toScAddress(), key: instanceKey, durability: xdr.ContractDataDurability.persistent() }));
  const [entry] = (await server.getLedgerEntries(key)).entries;
  if (!entry) return null;
  const instance = entry.val.contractData().val().instance();
  return { wasmHash: instance.executable().wasmHash().toString('hex'), storage: Object.fromEntries((instance.storage() ?? []).map((e) => [[scValToNative(e.key())].flat().join(':'), scValToNative(e.val())])) };
}
const codeExists = async () => (await server.getLedgerEntries(xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(DAO_WASM_HASH, 'hex') })))).entries.length > 0;

/** The address `deployer` gets for SALT, before anything is deployed. */
function newDaoAddress(deployer) {
  const preimage = xdr.ContractIdPreimage.contractIdPreimageFromAddress(new xdr.ContractIdPreimageFromAddress({ address: Address.fromString(deployer).toScAddress(), salt: SALT }));
  return StrKey.encodeContract(sha256(xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({ networkId: sha256(Buffer.from(Networks.TESTNET)), contractIdPreimage: preimage })).toXDR()));
}

function builtWasm() {
  const wasm = fs.readFileSync(DAO_WASM);
  const built = crypto.createHash('sha256').update(wasm).digest('hex');
  if (built !== DAO_WASM_HASH) stop(`the local build is ${built}, not the tested ${DAO_WASM_HASH}`);
  return wasm;
}

/** Simulates without a signature and returns the result with the fee in XLM. */
async function simulate(source, what, operation) {
  const tx = new TransactionBuilder(new Account(source, '0'), { fee: '1000', networkPassphrase: Networks.TESTNET }).addOperation(operation).setTimeout(60).build();
  const sim = await server.simulateTransaction(tx);
  if (sim.error) stop(`${what} is refused in simulation:\n${firstLines(sim.error)}`);
  return { value: scValToNative(sim.result.retval), fee: `${(Number(sim.minResourceFee) / 1e7).toFixed(2)} XLM` };
}

/** The vault as far as the link could touch it: all instance storage and the balance. */
const vaultState = async () => {
  const { wasmHash, storage } = await instanceOf(VAULT);
  return { ...storage, wasmHash, balance: view(XLM_SAC, 'balance', ['--id', VAULT]) };
};
const text = (v) => JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? x.toString() : x));

/** One admin call: the vault stops obeying `from` and obeys `to`. */
async function setVaultDao(step, from, to) {
  const before = await vaultState();
  if (before.DaoAddress === to) return console.log(`• the vault is already linked to ${to}`);
  if (before.DaoAddress !== from) stop(`the vault is linked to ${before.DaoAddress}, expected ${from}`);
  console.log(`Vault ${VAULT}\n  from ${from}\n  to   ${to}\n  admin nonce ${before.AdminNonce}`);
  const args = ['--signatures', adminSigs('set_dao_address', sv.address(to)), '--dao', to];
  await simulateAndSend(step, VAULT, 'set_dao_address', args, { from, to });
  if (dryRun) return console.log('Nothing was sent.');
  log.data.linkedDao = to;
  log.save();
  const after = await vaultState();
  const rows = Object.keys({ ...before, ...after }).map((k) => [k, k === 'DaoAddress' ? to : k === 'AdminNonce' ? BigInt(before[k]) + 1n : before[k], after[k]]);
  for (const [k, want, got] of rows) {
    if (text(got) !== text(want)) stop(`${k} is ${text(got)}, expected ${text(want)}`);
  }
  console.log(`OK   linked to ${after.DaoAddress}; admin nonce ${before.AdminNonce} -> ${after.AdminNonce}`);
  console.log(`OK   unchanged: balance ${after.balance}, shares ${after.TotalReinsuranceShares}, payout hold ${after.DisputeWindowSecs} s and ${rows.length - 5} other entries`);
}

const stages = {
  async 'revoke-old'() {
    const before = proposals(OLD_DAO);
    for (const target of REVOKE) {
      const held = role(OLD_DAO, target);
      if (held === null) { console.log(`• ${target.slice(0, 8)}… has no role, nothing to do`); continue; }
      if (held !== 'Executor') stop(`${target} holds ${held}, expected Executor`);
      await simulateAndSend(`old_dao_revoke_${target.slice(0, 8)}`, OLD_DAO, 'revoke_role', ['--caller', addressOf(ID.deployer), '--target', target], { target, roleBefore: held });
      if (!dryRun && role(OLD_DAO, target) !== null) stop(`${target} still has a role`);
    }
    for (const [address, want] of Object.entries(KEEP)) if (role(OLD_DAO, address) !== want) stop(`${address} no longer holds ${want}`);
    if (JSON.stringify(proposals(OLD_DAO)) !== JSON.stringify(before)) stop('a proposal status changed');
    console.log(`Roles now: ${REVOKE.map((a) => `${a.slice(0, 8)}… ${role(OLD_DAO, a)}`).join(', ')}. Other roles and proposals unchanged: ${before.join(', ')}`);
  },

  async deploy() {
    const wasm = builtWasm();
    const admin = addressOf(ID.deployer);
    const dao = newDaoAddress(admin);
    let live = await instanceOf(dao);
    const uploaded = await codeExists();
    console.log(`Build   ${DAO_WASM_HASH} (${wasm.length} bytes), the tested one\nAdmin   ${admin} (${ID.deployer})\nVault   ${VAULT}\nNew DAO ${dao}, ${live ? 'already deployed' : 'nothing there yet'}`);
    if (dao === OLD_DAO) stop('the new address is the old DAO');

    if (dryRun) {
      const upload = await simulate(admin, 'the upload', Operation.uploadContractWasm({ wasm }));
      if (Buffer.from(upload.value).toString('hex') !== DAO_WASM_HASH) stop('the network computes another code hash');
      console.log(`1 upload      ${uploaded ? 'already on the network, will be skipped' : `accepted by the network, resource fee ${upload.fee}`}`);
      if (live) console.log('2 deploy      already done, will be skipped');
      else if (uploaded) {
        const created = await simulate(admin, 'the deploy', createOp(admin, DAO_WASM_HASH));
        if (created.value !== dao) stop(`the network computes the address ${created.value}`);
        console.log(`2 deploy      accepted by the network at that address, resource fee ${created.fee}`);
      } else {
        // Only stored code can be deployed. The address does not depend on the
        // code, so the old DAO's code can confirm it.
        const created = await simulate(admin, 'the deploy', createOp(admin, (await instanceOf(OLD_DAO)).wasmHash));
        if (created.value !== dao) stop(`the network computes the address ${created.value}`);
        console.log('2 deploy      the network confirms the address, simulated with the old DAO\'s code because the new code is not uploaded yet');
      }
      console.log(`3 initialize  admin ${admin}, vault ${VAULT}`);
      Object.entries(GRANT).forEach(([who, want], i) => console.log(`${i + 4} grant_role  ${want} to ${who}`));
      if (live?.storage.Admin) { console.log('Already initialized:'); await stages.check(); }
      else console.log('3 to 5 cannot be simulated until the contract exists; each is simulated before it is sent.\n  Rehearsed locally with this build: cargo test -p typhoon_resilience_vault --test test_dao_deploy');
      console.log('Nothing was signed or sent.');
      return;
    }

    if (!log.data.vaultDaoBefore) log.data.vaultDaoBefore = (await instanceOf(VAULT)).storage.DaoAddress;
    Object.assign(log.data, { newDao: dao, newDaoWasmHash: DAO_WASM_HASH });
    log.save();
    if (uploaded) console.log('• upload: already on the network');
    else await sendOnce('new_dao_upload', () => spawnSync('stellar', ['contract', 'upload', '--wasm', DAO_WASM, ...sourceArgs(ID.deployer), ...NET], { encoding: 'utf8' }), { wasmHash: DAO_WASM_HASH });
    if (!(await codeExists())) stop('the tested code is not on the network; not deploying');
    if (live) console.log('• deploy: already done');
    else {
      const created = await simulate(admin, 'the deploy', createOp(admin, DAO_WASM_HASH));
      if (created.value !== dao) stop(`the network computes the address ${created.value}`);
      await sendOnce('new_dao_deploy', () => spawnSync('stellar', ['contract', 'deploy', '--wasm-hash', DAO_WASM_HASH, '--salt', SALT.toString('hex'), ...sourceArgs(ID.deployer), ...NET], { encoding: 'utf8' }), { contract: dao, wasmHash: DAO_WASM_HASH });
      live = await instanceOf(dao);
    }
    if (live?.wasmHash !== DAO_WASM_HASH) stop(`${dao} runs ${live?.wasmHash}`);
    if (live.storage.Admin) {
      // Anyone can initialize a new contract. If someone else was first, it is theirs.
      if (live.storage.Admin !== admin || live.storage.VaultId !== VAULT) stop(`${dao} was initialized by ${live.storage.Admin} for ${live.storage.VaultId}. Abandon this address.`);
      console.log('• initialize: already done');
    } else await simulateAndSend('new_dao_initialize', dao, 'initialize', ['--admin', admin, '--vault_id', VAULT], { admin, vault: VAULT });
    for (const [target, want] of Object.entries(GRANT)) {
      const held = role(dao, target);
      if (held === want) { console.log(`• ${target.slice(0, 8)}… is already ${want}`); continue; }
      if (held !== null) stop(`${target} holds ${held}, expected no role`);
      await simulateAndSend(`new_dao_grant_${want.toLowerCase()}`, dao, 'grant_role', ['--caller', admin, '--target', target, '--role', JSON.stringify(want)], { target, role: want });
    }
    await stages.check();
  },

  async check() {
    const admin = addressOf(ID.deployer);
    const dao = newDaoAddress(admin);
    const live = await instanceOf(dao) ?? stop(`${dao} does not exist yet`);
    const vaultDao = (await instanceOf(VAULT)).storage.DaoAddress;
    const rows = [
      ['code is the tested build', live.wasmHash, DAO_WASM_HASH],
      ['vault', live.storage.VaultId, VAULT],
      ['admin', live.storage.Admin, admin],
      ...Object.entries({ [admin]: 'Admin', ...GRANT }).map(([who, want]) => [`role of ${who.slice(0, 8)}…`, role(dao, who), want]),
      // The two Executors removed from the old DAO must have nothing here.
      ...REVOKE.map((who) => [`role of ${who.slice(0, 8)}…`, role(dao, who), null]),
      ['vault is linked to', vaultDao, log.data.linkedDao ?? OLD_DAO],
    ];
    for (const [name, got, want] of rows) console.log(`${got === want ? 'OK  ' : 'FAIL'} ${name}: ${got}`);
    if (rows.some(([, got, want]) => got !== want)) stop('a check failed. Look at it before doing anything else.');
    console.log(`New DAO ${dao}, ${live.storage.ProposalCount} proposals: all checks passed. The vault is ${vaultDao === dao ? '' : 'not '}linked to it.`);
  },

  async link() {
    const dao = newDaoAddress(addressOf(ID.deployer));
    await stages.check();
    await setVaultDao('link_vault', OLD_DAO, dao);
  },

  async 'link-rollback'() {
    await setVaultDao('unlink_vault', newDaoAddress(addressOf(ID.deployer)), OLD_DAO);
  },
};

const stage = process.argv[2];
if (!Object.hasOwn(stages, stage ?? '')) {
  console.error(`Usage: node scripts/month2/dao_rollout.mjs <${Object.keys(stages).join(' | ')}> [--dry-run]`);
  process.exit(2);
}
try {
  await stages[stage]();
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}

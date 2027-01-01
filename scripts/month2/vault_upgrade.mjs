// Month 2: upgrade the testnet vault to one pinned, tested build. TESTNET ONLY.
//
//   node scripts/month2/vault_upgrade.mjs <release> status     read-only: state, holders, what the live code does
//   node scripts/month2/vault_upgrade.mjs <release> dry-run    read-only: simulate the upload and the upgrade
//   node scripts/month2/vault_upgrade.mjs <release> upgrade    SENDS: upload + upgrade, then runs check
//   node scripts/month2/vault_upgrade.mjs <release> check      read-only: compare with the state saved before the upgrade
//   node scripts/month2/vault_upgrade.mjs <release> rollback   SENDS: back to the previous build, WITHOUT the fixes
//
// Safe to run again: a step in the log or already on the chain is not sent
// twice, and an interrupted send stops the script until a person has looked.
// Admin signatures follow the format the live code checks (see adminSigs).
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Account, Address, Contract, Operation, TransactionBuilder, Networks, nativeToScVal, rpc, scValToNative, xdr } from '@stellar/stellar-sdk';
import { FARMER_IDS, ID, NET, TxLog, VAULT, XLM_SAC, addressOf, adminSigs, root, sourceArgs, sv, view } from './lib.mjs';

const WASM = path.join(root, 'contracts', 'target', 'wasm32v1-none', 'release', 'typhoon_resilience_vault.wasm');
/** wasmHash is the build the suites were run on: nothing else may be uploaded. previous is the only rollback target. */
const RELEASES = {
  'share-fix': {
    log: 'month2-share-fix-testnet.json',
    wasmHash: '9901fbdfd529ddce3d9401d6b76d82329b4e807e2cbedb3a7739c2ed84054d14',
    previous: '662d97905d54d3b225e6b287fa280985c275c179eee4004ff88d95c8cb199ab4',
  },
  hardening: {
    log: 'month2-hardening-testnet.json',
    wasmHash: '3a75f5781b3414a064d0afaa07370c1b87a5e18fc6e6c4d39b09cd06487352a5',
    previous: '9901fbdfd529ddce3d9401d6b76d82329b4e807e2cbedb3a7739c2ed84054d14',
    probes: simulateSales,
  },
  // Adds the farmer_verified event to verify_farmer. Nothing else changes.
  'verify-event': {
    log: 'month2-verify-event-testnet.json',
    wasmHash: 'bd56527371124c12659c9ef05501474cd6516d272c1a8fb4911809341756b580',
    previous: '3a75f5781b3414a064d0afaa07370c1b87a5e18fc6e6c4d39b09cd06487352a5',
    probes: simulateSales,
  },
};
const release = RELEASES[process.argv[2]];
if (!release) {
  console.error(`Usage: node scripts/month2/vault_upgrade.mjs <${Object.keys(RELEASES).join(' | ')}> <stage>`);
  process.exit(2);
}
const { wasmHash: FIXED, previous: PREVIOUS } = release;
const INVALID_AMOUNT = 'Error(Contract, #7)';
const CAP_EXCEEDED = 'Error(Contract, #15)';

const log = new TxLog(path.join(root, 'contracts', 'deployments', release.log), { network: 'testnet', vault: VAULT, wasmHash: FIXED, rollbackWasmHash: PREVIOUS, steps: [] });
const server = new rpc.Server('https://soroban-testnet.stellar.org');
const REGION = 'Eastern_Visayas';
const stop = (why) => { throw new Error(`STOP: ${why}`); };
const plain = (v) => JSON.parse(JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? x.toString() : x?.type === 'Buffer' ? Buffer.from(x.data).toString('hex') : x)));
const firstLines = (s) => s.trim().split('\n').slice(0, 4).join('\n');

async function readInstance() {
  const entry = await server.getContractData(VAULT, xdr.ScVal.scvLedgerKeyContractInstance());
  const instance = entry.val.contractData().val().instance();
  const storage = Object.fromEntries((instance.storage() ?? []).map((e) => [plain(scValToNative(e.key())).join(':'), plain(scValToNative(e.val()))]));
  return { wasmHash: instance.executable().wasmHash().toString('hex'), storage };
}

/** Every storage key the vault has ever written, from Stellar Expert's index. */
async function storageKeys() {
  const keys = [];
  let url = `/explorer/testnet/contract-data/${VAULT}?order=asc&limit=50`;
  for (;;) {
    const page = await (await fetch(`https://api.stellar.expert${url}`)).json();
    if (!page._embedded.records.length) return keys;
    keys.push(...page._embedded.records.map((r) => xdr.ScVal.fromXDR(r.key, 'base64')).filter((k) => k.switch().name === 'scvVec'));
    url = page._links.next.href;
  }
}

/** All persistent entries, read from the ledger itself. */
async function readPersistent() {
  const entries = {};
  const keys = (await storageKeys()).map((key) => xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: Address.fromString(VAULT).toScAddress(), key, durability: xdr.ContractDataDurability.persistent() })));
  for (let i = 0; i < keys.length; i += 100) {
    for (const e of (await server.getLedgerEntries(...keys.slice(i, i + 100))).entries) {
      const data = e.val.contractData();
      entries[plain(scValToNative(data.key())).join(':')] = plain(scValToNative(data.val()));
    }
  }
  return entries;
}

async function snapshot() {
  const [{ wasmHash, storage }, persistent] = await Promise.all([readInstance(), readPersistent()]);
  const pick = (prefix) => Object.fromEntries(Object.entries(persistent).filter(([k]) => k.startsWith(`${prefix}:`)).map(([k, v]) => [k.slice(prefix.length + 1), v]));
  const holders = pick('LpShares');
  const holds = pick('ConsensusHold');
  const now = Date.now() / 1000;
  return {
    at: new Date().toISOString(),
    wasmHash,
    vaultBalance: view(XLM_SAC, 'balance', ['--id', VAULT]).replace(/"/g, ''),
    totalShares: storage.TotalReinsuranceShares,
    totalDeposited: storage.TotalReinsuranceDeposited,
    outstandingCoverage: storage.TotalOutstandingCoverage,
    disputeWindowSecs: storage.DisputeWindowSecs,
    daoAddress: storage.DaoAddress,
    adminNonce: storage.AdminNonce,
    sumOfHolderShares: Object.values(holders).reduce((a, b) => a + BigInt(b), 0n).toString(),
    holders,
    holds,
    activeHolds: Object.keys(holds).filter((k) => !holds[k].cancelled && Number(holds[k].release_at) > now),
    instanceStorage: storage,
    persistentStorage: persistent,
  };
}

const requireSharesAddUp = (s) => {
  if (s.sumOfHolderShares !== s.totalShares) stop(`holders' shares add up to ${s.sumOfHolderShares}, the vault says ${s.totalShares}`);
};

function print(s) {
  for (const k of ['wasmHash', 'vaultBalance', 'totalShares', 'sumOfHolderShares', 'totalDeposited', 'outstandingCoverage', 'disputeWindowSecs', 'daoAddress', 'adminNonce']) console.log(`  ${k.padEnd(20)} ${s[k]}`);
  console.log(`  holders with shares  ${Object.values(s.holders).filter((v) => v !== '0').length}`);
  console.log(`  holds                ${Object.keys(s.holds).length}, active now: ${s.activeHolds.length ? s.activeHolds.join(', ') : 'none'}`);
  console.log(`  other storage        ${Object.keys(s.instanceStorage).length} instance, ${Object.keys(s.persistentStorage).length} persistent entries`);
}

const simulate = (source, operation) => server.simulateTransaction(new TransactionBuilder(new Account(source, '0'), { fee: '1000', networkPassphrase: Networks.TESTNET }).addOperation(operation).setTimeout(60).build());

/** What the vault answers when `deployer` sends all its shares to itself. */
async function simulateSelfTransfer() {
  const me = addressOf(ID.deployer);
  const shares = BigInt(view(VAULT, 'get_lp_shares', ['--lp', me]).replace(/"/g, ''));
  const res = await simulate(me, new Contract(VAULT).call('transfer_shares', Address.fromString(me).toScVal(), Address.fromString(me).toScVal(), nativeToScVal(shares, { type: 'i128' })));
  return res.error ? res.error.split('\n')[0] : 'ACCEPTED';
}

/**
 * What two policy sales would do, simulated for a verified demo farmer: how much
 * a 10 XLM premium adds to the recorded pool next to the tokens that arrive, and
 * whether cover above the solvency cap (but within the pool) is sold.
 */
async function simulateSales() {
  const farmer = addressOf(FARMER_IDS[0]);
  const { storage } = await readInstance();
  const read = (fn, args = []) => BigInt(view(VAULT, fn, args).replace(/"/g, ''));
  const rate = read('get_premium_rate', ['--region', REGION]);
  const [pool, used] = [BigInt(storage.TotalReinsuranceDeposited), BigInt(storage.TotalOutstandingCoverage)];
  const cap = (pool * read('get_solvency_cap')) / 10_000n;
  const sell = (farm, premium) => simulate(farmer, new Contract(VAULT).call('subscribe', Address.fromString(farmer).toScVal(), sv.symbol(farm), sv.symbol(REGION), sv.symbol('SIMULATED'), nativeToScVal(premium, { type: 'i128' })));

  const small = await sell('SIM_SMALL', 100_000_000n);
  if (small.error) stop(`a 10 XLM sale is refused: ${firstLines(small.error)}`);
  const after = small.stateChanges.map((c) => c.after?.data()).filter((d) => d?.switch().name === 'contractData').map((d) => d.contractData())
    .find((d) => d.key().switch().name === 'scvLedgerKeyContractInstance' && Address.fromScAddress(d.contract()).toString() === VAULT);
  const total = (after.val().instance().storage()).find((e) => plain(scValToNative(e.key())).join(':') === 'TotalReinsuranceDeposited');
  const subsidy = (after.val().instance().storage()).find((e) => plain(scValToNative(e.key())).join(':') === 'SubsidyBalance');
  const recorded = BigInt(scValToNative(total.val())) - pool;
  const fromSubsidy = BigInt(storage.SubsidyBalance) - BigInt(scValToNative(subsidy.val()));
  const received = ((100_000_000n - fromSubsidy) * rate) / 100n + fromSubsidy;

  // Cover halfway between the cap and the whole pool.
  const large = await sell('SIM_LARGE', (((cap + pool) / 2n - used) * 10n) / rate);
  return { rate: rate.toString(), capStroops: cap.toString(), usedStroops: used.toString(), roomStroops: (cap - used).toString(), recorded: recorded.toString(), received: received.toString(), aboveCap: large.error ? large.error.split('\n')[0] : 'ACCEPTED' };
}

function builtWasm() {
  const wasm = fs.readFileSync(WASM);
  const hash = crypto.createHash('sha256').update(wasm).digest('hex');
  if (hash !== FIXED) stop(`the local build is ${hash}, not the tested ${FIXED}`);
  return wasm;
}

async function codeExists(hash) {
  return (await server.getLedgerEntries(xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(hash, 'hex') })))).entries.length > 0;
}

/** Runs a sending CLI command once. The hash is the CLI's own, confirmed on the RPC. */
async function sendOnce(step, isDone, args, details) {
  if (log.has(step)) return console.log(`• ${step}: already in the log, skipped`);
  if (log.data.sending) stop(`${log.data.sending} was being sent when an earlier run ended. Check the chain first.`);
  if (await isDone()) return console.log(`• ${step}: already on the chain, not sent`);
  log.data.sending = step;
  log.save();
  const res = spawnSync('stellar', args(), { encoding: 'utf8' });
  const hash = (res.stderr.match(/\b[0-9a-f]{64}\b/g) ?? []).find((h) => h !== FIXED && h !== PREVIOUS);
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

const upgradeArgs = (hash, send) => ['contract', 'invoke', '--id', VAULT, ...sourceArgs(ID.deployer), ...NET, `--send=${send}`, '--', 'upgrade', '--signatures', adminSigs('upgrade', sv.bytes(hash)), '--new_wasm_hash', hash];

const stages = {
  async status() {
    const s = await snapshot();
    print(s);
    requireSharesAddUp(s);
    console.log("  Holders' shares add up exactly to the total.");
    console.log(`  Simulated self-transfer: ${await simulateSelfTransfer()}`);
    if (release.probes) console.log('  Simulated sales:', await release.probes());
    return s;
  },

  async 'dry-run'() {
    const s = await stages.status();
    if (s.wasmHash !== PREVIOUS) stop(`unexpected live code ${s.wasmHash}`);
    const wasm = builtWasm();
    const upload = await simulate(addressOf(ID.deployer), Operation.uploadContractWasm({ wasm }));
    if (upload.error) stop(`the upload is refused: ${firstLines(upload.error)}`);
    const uploaded = Buffer.from(scValToNative(upload.result.retval)).toString('hex');
    if (uploaded !== FIXED) stop(`the network computes ${uploaded}`);
    console.log(`DRY RUN 1/2 upload: accepted, ${wasm.length} bytes, hash ${uploaded}, resource fee ${(Number(upload.minResourceFee) / 1e7).toFixed(2)} XLM`);
    // The network only accepts an upgrade to code it already stores, so until
    // the upload is real this can only be simulated with the live code.
    const target = (await codeExists(FIXED)) ? FIXED : PREVIOUS;
    const res = spawnSync('stellar', upgradeArgs(target, 'no'), { encoding: 'utf8' });
    if (res.status !== 0) stop(`the upgrade is refused:\n${firstLines(res.stderr)}`);
    console.log(`DRY RUN 2/2 upgrade: admin signature and nonce accepted, simulated with ${target === FIXED ? 'the new code' : 'the live code because the new code is not uploaded yet'}`);
    console.log('Nothing was sent.');
  },

  async upgrade() {
    builtWasm();
    if (!log.has('upgrade_vault')) {
      const before = await snapshot();
      if (before.wasmHash === PREVIOUS) {
        requireSharesAddUp(before);
        if (release.probes) before.probes = await release.probes();
        log.data.before = before;
        log.save();
      }
    }
    await sendOnce('upload_wasm', () => codeExists(FIXED), () => ['contract', 'upload', '--wasm', WASM, ...sourceArgs(ID.deployer), ...NET], { wasmHash: FIXED });
    if (!(await codeExists(FIXED))) stop('the tested code is not on the network; not upgrading');
    await sendOnce('upgrade_vault', async () => (await readInstance()).wasmHash === FIXED, () => upgradeArgs(FIXED, 'yes'), { wasmHash: FIXED, rollbackWasmHash: PREVIOUS });
    await stages.check();
  },

  async check() {
    const before = log.data.before ?? stop('no saved state from before the upgrade');
    const after = await snapshot();
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const rows = [['live code is the fix', after.wasmHash === FIXED, before.wasmHash, after.wasmHash]];
    for (const k of ['vaultBalance', 'totalShares', 'totalDeposited', 'outstandingCoverage', 'disputeWindowSecs', 'daoAddress']) rows.push([k, same(before[k], after[k]), before[k], after[k]]);
    rows.push(['admin nonce +1', BigInt(after.adminNonce) === BigInt(before.adminNonce) + 1n, before.adminNonce, after.adminNonce]);
    rows.push(["holders' shares add up to the total", after.sumOfHolderShares === after.totalShares, before.sumOfHolderShares, after.sumOfHolderShares]);
    const compare = (name, b, a, ignore = []) => {
      const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter((k) => !ignore.includes(k));
      const changed = keys.filter((k) => !same(b[k], a[k]));
      rows.push([name, changed.length === 0, `${keys.length} entries`, changed.length ? `changed: ${changed.join(', ')}` : 'identical']);
    };
    compare("every holder's shares", before.holders, after.holders);
    compare('holds', before.holds, after.holds);
    compare('all instance storage except the admin nonce', before.instanceStorage, after.instanceStorage, ['AdminNonce']);
    compare('all persistent storage', before.persistentStorage, after.persistentStorage);
    const self = await simulateSelfTransfer();
    rows.push(['simulated self-transfer is refused', self.includes(INVALID_AMOUNT), release === RELEASES['share-fix'] ? 'ACCEPTED' : 'refused', self]);
    if (release.probes) {
      const [b, a] = [before.probes, await release.probes()];
      rows.push(['a simulated sale records what the pool receives', a.recorded === a.received, `recorded ${b.recorded} of ${b.received}`, `recorded ${a.recorded} of ${a.received}`]);
      rows.push(['a simulated sale above the cap is refused', a.aboveCap.includes(CAP_EXCEEDED), b.aboveCap, a.aboveCap]);
    }

    log.data.checks = { ok: rows.every((r) => r[1]), at: new Date().toISOString(), rows: rows.map(([name, ok, b, a]) => ({ name, ok, before: b, after: a })) };
    log.save();
    for (const [name, ok, b, a] of rows) console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}: ${b} -> ${a}`);
    if (!log.data.checks.ok) stop('a check failed. Look at it before doing anything else.');
    console.log('All checks passed.');
  },

  async rollback() {
    await sendOnce('rollback_vault', async () => (await readInstance()).wasmHash === PREVIOUS, () => upgradeArgs(PREVIOUS, 'yes'), { wasmHash: PREVIOUS });
  },
};

const stage = process.argv[3];
if (!Object.hasOwn(stages, stage ?? '')) {
  console.error(`Usage: node scripts/month2/vault_upgrade.mjs ${process.argv[2]} <${Object.keys(stages).join(' | ')}>`);
  process.exit(2);
}
try {
  await stages[stage]();
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}

// Month 2 / week 2 testnet rollout, second upgrade: a policy bought after an
// old storm can no longer claim it (error #19). TESTNET ONLY. One stage at a time:
//
//   node scripts/month2/week2_rollout.mjs baseline     read-only: save what must not change
//   node scripts/month2/week2_rollout.mjs upgrade      SENDS: upload + upgrade, then runs check
//   node scripts/month2/week2_rollout.mjs check        read-only: compare the vault with the baseline
//   node scripts/month2/week2_rollout.mjs old-storms   read-only: simulate the four old-storm claims
//   node scripts/month2/week2_rollout.mjs rollback     SENDS: back to the first week 2 build
//
// The first upgrade and the 600 s window are done; their steps, baseline and
// checks stay in the same deployment JSON.
//
// Resumable: a step in the log is never sent again, and before sending, each
// step also looks at the chain, so a run that died after a transaction landed
// but before it was logged does not repeat it.
//
// The only rollback target is the first week 2 build, which understands holds
// and cancels. Older code ignores them and must never be restored.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { rpc, scValToNative, xdr } from '@stellar/stellar-sdk';
import {
  ID, NET, TxLog, VAULT, XLM_SAC, addressOf, adminSignaturesFor, invokeVault, latestTx, root, uploadWasm, view,
} from './lib.mjs';

const WASM = path.join(root, 'contracts', 'target', 'wasm32v1-none', 'release', 'typhoon_resilience_vault.wasm');
const OUT = process.env.ROLLOUT_LOG || path.join(root, 'contracts', 'deployments', 'month2-week2-testnet.json');
/** The optimized build the suite was run on. Nothing else may be uploaded. */
const TESTED_WASM_HASH = '662d97905d54d3b225e6b287fa280985c275c179eee4004ff88d95c8cb199ab4';
/** First week 2 build: live before this upgrade, and the only rollback target. */
const ROLLBACK_WASM_HASH = 'e8b3a620bca49f4670fac835f674d78273566fb29842310e67268c4c8955c189';
const DISPUTE_WINDOW_SECS = '600'; // demo value; the contract default is 24 h
const GUARDIAN_NONCE = '2';
const REGION = 'Eastern_Visayas';
const SEASON = 'Wet_Season_2026';
/** Consensus reached in week 4, before holds existed. */
const LEGACY_TYPHOONS = ['ODETTE_2026', 'KRISTINE_2026'];
const COOP_WALLET = 'CCMMEA3XNM2OMEOBRU7PO2ZWQUD4BD3NQDPLPMM6MGMFRRASK4CPFIB5';
const policies = () => [
  [COOP_WALLET, 'TYFI_COOP_FARM_01'],
  [COOP_WALLET, 'TYFI_COOP_FARM_02'],
  [addressOf('user_1'), 'W1_FARM_1'],
  [addressOf('user_2'), 'W1_FARM_2'],
];
/** The demo policies, bought after both old storms were reported. */
const NEW_POLICIES = [['user_1', 'W1_FARM_1'], ['user_2', 'W1_FARM_2']];
const WAITING_PERIOD_ERROR = 19;

const log = new TxLog(OUT, { network: 'testnet', vault: VAULT, region: REGION, steps: [] });
/** Everything about this upgrade, next to the first upgrade's own records. */
const fix = (log.data.oldStormFix ??= { wasmHash: TESTED_WASM_HASH, rollbackWasmHash: ROLLBACK_WASM_HASH });
const server = new rpc.Server('https://soroban-testnet.stellar.org');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const unq = (s) => s.replace(/"/g, '');
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const plain = (v) => JSON.parse(JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? x.toString() : x?.type === 'Buffer' ? Buffer.from(x.data).toString('hex') : x)));

/** The vault's wasm hash and its whole instance storage, read from the ledger. */
async function readInstance() {
  const entry = await server.getContractData(VAULT, xdr.ScVal.scvLedgerKeyContractInstance());
  const instance = entry.val.contractData().val().instance();
  const storage = {};
  for (const e of instance.storage() ?? []) storage[plain(scValToNative(e.key())).join(':')] = plain(scValToNative(e.val()));
  return { wasmHash: instance.executable().wasmHash().toString('hex'), storage };
}

/** Payout bands for the demo region, or null when none were ever set. */
async function readBands() {
  const key = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('ParametricBands'), xdr.ScVal.scvSymbol(REGION)]);
  try {
    return plain(scValToNative((await server.getContractData(VAULT, key, rpc.Durability.Persistent)).val.contractData().val()));
  } catch (e) {
    if (e?.code === 404) return null;
    throw e;
  }
}

async function snapshot() {
  const { wasmHash, storage } = await readInstance();
  return {
    wasmHash,
    policies: Object.fromEntries(policies().map(([farmer, farm]) => [farm, JSON.parse(view(VAULT, 'get_farm_policy', ['--farmer', farmer, '--farm_id', farm, '--season', SEASON]))])),
    guardians: JSON.parse(view(VAULT, 'get_guardians')),
    waitingPeriodSecs: unq(view(VAULT, 'get_waiting_period')),
    quorum: storage.QuorumThreshold ?? null,
    payoutBands: await readBands(),
    disputeWindowSecs: unq(view(VAULT, 'get_dispute_window')),
    guardianNonce: unq(view(VAULT, 'get_guardian_nonce')),
    vaultBalanceStroops: unq(view(XLM_SAC, 'balance', ['--id', VAULT])),
    legacyConsensusDamage: Object.fromEntries(LEGACY_TYPHOONS.map((t) => [t, JSON.parse(view(VAULT, 'get_consensus_damage_percentage', ['--typhoon_id', t, '--region', REGION]))])),
    instanceStorage: storage,
  };
}

/** Runs `send` and returns the hash of the transaction it created, confirmed on Horizon. */
async function sendAndConfirm(send) {
  const account = addressOf(ID.deployer);
  const previous = latestTx(account);
  if (!previous) throw new Error('Horizon did not answer; nothing was sent');
  await send();
  for (let i = 0; i < 20; i++) {
    const hash = latestTx(account); // Horizon can trail the RPC by a few seconds
    if (hash && hash !== previous) {
      const tx = await (await fetch(`https://horizon-testnet.stellar.org/transactions/${hash}`)).json();
      if (!tx.successful) throw new Error(`Transaction ${hash} failed`);
      return { hash, ledger: tx.ledger };
    }
    await sleep(3_000);
  }
  throw new Error('Sent, but Horizon has not shown the transaction. Rerun: the on-chain check stops a repeat.');
}

/** Sends a step at most once. `isDone` reads the chain. */
async function once(step, isDone, send, details = {}) {
  if (log.has(step)) return console.log(`• ${step}: already in the log, skipped`);
  if (await isDone()) {
    log.record(step, { actor: ID.deployer, ...details, note: 'Already applied on-chain when this ran; not sent again. Look the hash up in the deployer history.' });
    return;
  }
  const { hash, ledger } = await sendAndConfirm(send);
  log.record(step, { hash, actor: ID.deployer, ledger, ...details });
}

/**
 * What the vault answers if `identity` claims for an old storm. Simulation
 * only (--send=no): these claims must never be sent.
 */
function simulateClaim(identity, farmId, typhoonId) {
  const res = spawnSync('stellar', ['contract', 'invoke', '--id', VAULT, '--source', identity, ...NET, '--send=no', '--', 'claim_payout',
    '--farmer', addressOf(identity), '--farm_id', farmId, '--season', SEASON, '--typhoon_id', typhoonId], { encoding: 'utf8' });
  const claim = { identity, farmId, typhoonId };
  if (res.status === 0) return { ...claim, contractError: null, wouldPayStroops: unq(res.stdout.trim()) };
  const code = res.stderr.match(/Error\(Contract, #(\d+)\)/)?.[1];
  if (!code) throw new Error(`Could not simulate ${farmId} / ${typhoonId}: ${res.stderr.trim().split('\n')[0]}`);
  return { ...claim, contractError: Number(code), wouldPayStroops: null };
}
const simulateOldStormClaims = () => NEW_POLICIES.flatMap(([id, farm]) => LEGACY_TYPHOONS.map((t) => simulateClaim(id, farm, t)));

const requireBaseline = () => {
  if (!fix.baseline) throw new Error('Run the baseline stage first');
};

/** Is code with this hash stored on the network? */
async function codeExists(hash) {
  const key = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(hash, 'hex') }));
  return (await server.getLedgerEntries(key)).entries.length > 0;
}

/** sha256 of the code the vault runs now, downloaded from the network. */
function liveWasmHash() {
  const res = spawnSync('stellar', ['contract', 'fetch', '--id', VAULT, ...NET], { maxBuffer: 1 << 24 });
  if (res.status !== 0) throw new Error(`fetch failed: ${res.stderr}`);
  return sha256(res.stdout);
}

const stages = {
  async baseline() {
    if (fix.baseline) return console.log('• baseline already saved, kept as it is');
    const b = await snapshot();
    if (b.wasmHash !== ROLLBACK_WASM_HASH) throw new Error(`Unexpected live code ${b.wasmHash}`);
    if (b.disputeWindowSecs !== DISPUTE_WINDOW_SECS || b.guardianNonce !== GUARDIAN_NONCE) throw new Error(`Unexpected window ${b.disputeWindowSecs} or guardian nonce ${b.guardianNonce}`);
    fix.baseline = { ...b, oldStormClaims: simulateOldStormClaims(), at: new Date().toISOString() };
    log.save();
    console.log(JSON.stringify({ ...fix.baseline, instanceStorage: `${Object.keys(b.instanceStorage).length} entries saved` }, null, 2));
  },

  async upgrade() {
    requireBaseline();
    const built = fs.readFileSync(WASM);
    if (sha256(built) !== TESTED_WASM_HASH) throw new Error(`Local build is ${sha256(built)}, not the tested ${TESTED_WASM_HASH}`);
    fix.wasmSizeBytes = built.length;
    log.save();
    console.log(`Local build is the tested ${TESTED_WASM_HASH} (${built.length} bytes)`);

    await once('upload_wasm_old_storm_fix', () => codeExists(TESTED_WASM_HASH), () => uploadWasm(ID.deployer, WASM), { wasmHash: TESTED_WASM_HASH });
    if (!(await codeExists(TESTED_WASM_HASH))) throw new Error('The tested code is not on the network; not upgrading');
    await once(
      'upgrade_vault_old_storm_fix',
      async () => (await readInstance()).wasmHash === TESTED_WASM_HASH,
      () => invokeVault(ID.deployer, 'upgrade', ['--signatures', adminSignaturesFor('upgrade'), '--new_wasm_hash', TESTED_WASM_HASH]),
      { wasmHash: TESTED_WASM_HASH, rollbackWasmHash: ROLLBACK_WASM_HASH },
    );
    log.data.wasmHash = TESTED_WASM_HASH;
    log.data.rollback_wasm_hash = ROLLBACK_WASM_HASH;
    log.save();
    await stages.check();
  },

  async check() {
    requireBaseline();
    const before = fix.baseline;
    const after = await snapshot();
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const rows = [];
    const row = (name, b, a, ok) => rows.push({ name, before: b, after: a, ok });

    const live = liveWasmHash();
    row('live code', before.wasmHash, live, live === TESTED_WASM_HASH && after.wasmHash === TESTED_WASM_HASH);
    for (const farm of Object.keys(before.policies)) row(`policy ${farm}`, before.policies[farm], after.policies[farm], !!after.policies[farm] && same(before.policies[farm], after.policies[farm]));
    for (const k of ['guardians', 'waitingPeriodSecs', 'quorum', 'payoutBands', 'disputeWindowSecs', 'guardianNonce', 'vaultBalanceStroops']) row(k, before[k], after[k], same(before[k], after[k]));
    const nonce = (s) => s.instanceStorage.AdminNonce;
    row('admin nonce (+1 for the upgrade)', nonce(before), nonce(after), BigInt(nonce(after)) === BigInt(nonce(before)) + 1n);
    const keys = [...new Set([...Object.keys(before.instanceStorage), ...Object.keys(after.instanceStorage)])].filter((k) => k !== 'AdminNonce');
    const changed = keys.filter((k) => !same(before.instanceStorage[k], after.instanceStorage[k]));
    row(`other instance storage (${keys.length} entries)`, 'baseline', changed.length ? `changed: ${changed.join(', ')}` : 'identical', changed.length === 0);
    for (const t of LEGACY_TYPHOONS) {
      const key = ['--typhoon_id', t, '--region', REGION];
      const a = { damage: after.legacyConsensusDamage[t], hold: JSON.parse(view(VAULT, 'get_consensus_hold', key)), claimable: JSON.parse(view(VAULT, 'is_claimable', key)) };
      row(`old consensus ${t}`, { damage: before.legacyConsensusDamage[t] }, a, a.damage !== null && a.damage === before.legacyConsensusDamage[t] && a.hold === null && a.claimable === true);
    }

    const ok = rows.every((r) => r.ok);
    fix.checks = { ok, rows, at: new Date().toISOString() };
    log.save();
    for (const r of rows) console.log(`${r.ok ? 'OK  ' : 'FAIL'} ${r.name}\n       before ${JSON.stringify(r.before)}\n       after  ${JSON.stringify(r.after)}`);
    if (!ok) throw new Error('CHECK FAILED. Run the rollback stage.');
    console.log('All checks passed.');
  },

  async 'old-storms'() {
    fix.oldStormClaims = { claims: simulateOldStormClaims(), at: new Date().toISOString() };
    fix.oldStormClaims.ok = fix.oldStormClaims.claims.every((c) => c.contractError === WAITING_PERIOD_ERROR);
    log.save();
    for (const c of fix.oldStormClaims.claims) console.log(`${c.identity} / ${c.farmId} / ${c.typhoonId}: ${c.contractError ? `error #${c.contractError}` : `WOULD PAY ${c.wouldPayStroops} stroops`}`);
    if (!fix.oldStormClaims.ok) throw new Error('An old-storm claim did not return #19');
  },

  async rollback() {
    await once(
      'rollback_old_storm_fix',
      async () => (await readInstance()).wasmHash === ROLLBACK_WASM_HASH,
      () => invokeVault(ID.deployer, 'upgrade', ['--signatures', adminSignaturesFor('upgrade'), '--new_wasm_hash', ROLLBACK_WASM_HASH]),
      { wasmHash: ROLLBACK_WASM_HASH },
    );
  },
};

const stage = process.argv[2];
if (!Object.hasOwn(stages, stage ?? '')) {
  console.error(`Usage: node scripts/month2/week2_rollout.mjs <${Object.keys(stages).join('|')}>`);
  process.exit(2);
}
await stages[stage]();

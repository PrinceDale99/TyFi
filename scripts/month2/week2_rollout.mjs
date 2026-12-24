// Month 2 / week 2 testnet rollout: the payout circuit breaker.
// TESTNET ONLY. Run one stage at a time:
//
//   node scripts/month2/week2_rollout.mjs baseline   read-only: save what must not change
//   node scripts/month2/week2_rollout.mjs upgrade    SENDS: upload + upgrade, then runs check
//   node scripts/month2/week2_rollout.mjs window     SENDS: set_dispute_window 600 s, then runs check
//   node scripts/month2/week2_rollout.mjs check      read-only: compare the vault with the baseline
//   node scripts/month2/week2_rollout.mjs rollback   SENDS: back to the week 1 code (see below)
//
// Resumable: a step in the log is never sent again, and before sending, each
// step also looks at the chain, so a run that died after a transaction landed
// but before it was logged does not repeat it.
//
// Rollback is only safe before the first storm report on the new code. The old
// code ignores holds, so a report the guardians cancelled would become
// claimable again. The rollback stage refuses once any report step is logged.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { rpc, scValToNative, xdr } from '@stellar/stellar-sdk';
import {
  ID, NET, TxLog, VAULT, XLM_SAC, addressOf, adminSignaturesDisputeWindow, adminSignaturesFor, invokeVault, latestTx, root, uploadWasm, view,
} from './lib.mjs';

const WASM = path.join(root, 'contracts', 'target', 'wasm32v1-none', 'release', 'typhoon_resilience_vault.wasm');
const OUT = process.env.ROLLOUT_LOG || path.join(root, 'contracts', 'deployments', 'month2-week2-testnet.json');
/** The optimized build the week 2 suite was run on. Nothing else may be uploaded. */
const TESTED_WASM_HASH = 'e8b3a620bca49f4670fac835f674d78273566fb29842310e67268c4c8955c189';
const ROLLBACK_WASM_HASH = '63fe875f0ff64f05442e5c9e930213b53f9d9a914566a2d42cedc3c522395ca8';
const DISPUTE_WINDOW_SECS = 600; // demo value; the contract default is 24 h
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
/** Instance entries this rollout is meant to change. */
const EXPECTED_CHANGES = ['AdminNonce', 'DisputeWindowSecs'];

const log = new TxLog(OUT, { network: 'testnet', vault: VAULT, region: REGION, rollback_wasm_hash: ROLLBACK_WASM_HASH, wasmHash: TESTED_WASM_HASH, steps: [] });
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

const requireBaseline = () => {
  if (!log.data.baseline) throw new Error('Run the baseline stage first');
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
    if (log.data.baseline) return console.log('• baseline already saved, kept as it is');
    const b = await snapshot();
    if (b.wasmHash !== ROLLBACK_WASM_HASH) throw new Error(`Unexpected live code ${b.wasmHash}`);
    log.data.baseline = { ...b, at: new Date().toISOString() };
    log.save();
    console.log(JSON.stringify(log.data.baseline, null, 2));
  },

  async upgrade() {
    requireBaseline();
    const built = fs.readFileSync(WASM);
    if (sha256(built) !== TESTED_WASM_HASH) throw new Error(`Local build is ${sha256(built)}, not the tested ${TESTED_WASM_HASH}`);
    log.data.wasmSizeBytes = built.length;
    log.save();
    console.log(`Local build is the tested ${TESTED_WASM_HASH} (${built.length} bytes)`);

    await once('upload_wasm', () => codeExists(TESTED_WASM_HASH), () => uploadWasm(ID.deployer, WASM), { wasmHash: TESTED_WASM_HASH });
    if (!(await codeExists(TESTED_WASM_HASH))) throw new Error('The tested code is not on the network; not upgrading');
    await once(
      'upgrade_vault',
      async () => (await readInstance()).wasmHash === TESTED_WASM_HASH,
      () => invokeVault(ID.deployer, 'upgrade', ['--signatures', adminSignaturesFor('upgrade'), '--new_wasm_hash', TESTED_WASM_HASH]),
      { wasmHash: TESTED_WASM_HASH, rollbackWasmHash: ROLLBACK_WASM_HASH },
    );
    await stages.check();
  },

  async window() {
    if (!log.data.checks?.ok) throw new Error('The upgrade check has not passed');
    await once(
      'set_dispute_window',
      () => unq(view(VAULT, 'get_dispute_window')) === String(DISPUTE_WINDOW_SECS),
      () => invokeVault(ID.deployer, 'set_dispute_window', ['--signatures', adminSignaturesDisputeWindow(DISPUTE_WINDOW_SECS), '--secs', String(DISPUTE_WINDOW_SECS)]),
      { secs: DISPUTE_WINDOW_SECS },
    );
    await stages.check();
  },

  async check() {
    requireBaseline();
    const before = log.data.baseline;
    const after = await snapshot();
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const rows = [];
    const row = (name, b, a, ok) => rows.push({ name, before: b, after: a, ok });

    const live = liveWasmHash();
    row('live code', before.wasmHash, live, live === TESTED_WASM_HASH && after.wasmHash === TESTED_WASM_HASH);
    for (const farm of Object.keys(before.policies)) row(`policy ${farm}`, before.policies[farm], after.policies[farm], !!after.policies[farm] && same(before.policies[farm], after.policies[farm]));
    for (const k of ['guardians', 'waitingPeriodSecs', 'quorum', 'payoutBands', 'vaultBalanceStroops']) row(k, before[k], after[k], same(before[k], after[k]));
    const keys = [...new Set([...Object.keys(before.instanceStorage), ...Object.keys(after.instanceStorage)])].filter((k) => !EXPECTED_CHANGES.includes(k));
    const changed = keys.filter((k) => !same(before.instanceStorage[k], after.instanceStorage[k]));
    row(`other instance storage (${keys.length} entries)`, 'baseline', changed.length ? `changed: ${changed.join(', ')}` : 'identical', changed.length === 0);
    for (const t of LEGACY_TYPHOONS) {
      const key = ['--typhoon_id', t, '--region', REGION];
      const a = { damage: after.legacyConsensusDamage[t], hold: JSON.parse(view(VAULT, 'get_consensus_hold', key)), claimable: JSON.parse(view(VAULT, 'is_claimable', key)) };
      row(`old consensus ${t}`, { damage: before.legacyConsensusDamage[t] }, a, a.damage !== null && a.damage === before.legacyConsensusDamage[t] && a.hold === null && a.claimable === true);
    }
    const expectedWindow = log.has('set_dispute_window') ? DISPUTE_WINDOW_SECS : 86_400;
    const window = unq(view(VAULT, 'get_dispute_window'));
    row('dispute window (s)', '(not in old code)', window, window === String(expectedWindow));

    const ok = rows.every((r) => r.ok);
    log.data.checks = { ok, rows, at: new Date().toISOString() };
    log.save();
    for (const r of rows) console.log(`${r.ok ? 'OK  ' : 'FAIL'} ${r.name}\n       before ${JSON.stringify(r.before)}\n       after  ${JSON.stringify(r.after)}`);
    if (!ok) throw new Error('CHECK FAILED. If no storm report has been sent on the new code, run the rollback stage.');
    console.log('All checks passed.');
  },

  async rollback() {
    if (log.data.steps.some((s) => s.step.startsWith('report_'))) {
      throw new Error('A storm report was already sent on the new code. The old code ignores holds and cancels: stop and ask.');
    }
    await once(
      'rollback_vault',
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

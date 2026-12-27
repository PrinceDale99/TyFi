// Month 2 / week 1 testnet rollout: the "Approaching Storm" lock-out.
// TESTNET ONLY. Every stage sends transactions, so run them one at a time:
//
//   node scripts/month2/week1_rollout.mjs status        read-only, sends nothing
//   node scripts/month2/week1_rollout.mjs upgrade       upload + upgrade the vault wasm, then run postcheck
//   node scripts/month2/week1_rollout.mjs postcheck     read-only: Month 1 policies still decode, defaults hold
//   node scripts/month2/week1_rollout.mjs guardians     set_guardians (2-of-3 test keys)
//   node scripts/month2/week1_rollout.mjs waiting       set_waiting_period 600 s
//   node scripts/month2/week1_rollout.mjs verify        verify_farmer for the demo farmers
//   node scripts/month2/week1_rollout.mjs alert-set     oracle (SIMULATE) raises an alert
//   node scripts/month2/week1_rollout.mjs buy-blocked   two purchases that must fail with #18
//   node scripts/month2/week1_rollout.mjs alert-clear   oracle (SIMULATE) clears the alert
//   node scripts/month2/week1_rollout.mjs buy           purchases that must now succeed
//   node scripts/month2/week1_rollout.mjs guardian-demo guardians set then clear an alert
//   node scripts/month2/week1_rollout.mjs restore-wallet restore an archived passkey wallet (instance + wasm), paid by user_3
//
// Every stage is idempotent: steps already in the log are skipped. Every hash
// goes to contracts/deployments/month2-week1-testnet.json.
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  FARMER_IDS, GUARDIAN_IDS, ID, NET, TxLog, VAULT, addressOf, adminSigs, adminSignaturesSetGuardians, sv,
  guardianSignatures, invokeVault, latestTx, rawPublicKey, root, secretOf, stellar, uploadWasm, tupleXdr, view,
} from './lib.mjs';

const BUILT_WASM = path.join(root, 'contracts', 'target', 'wasm32v1-none', 'release', 'typhoon_resilience_vault.wasm');
const WASM = path.join(root, 'contracts', 'target', 'typhoon_resilience_vault.week1.optimized.wasm');
const OUT = process.env.ROLLOUT_LOG || path.join(root, 'contracts', 'deployments', 'month2-week1-testnet.json');

const REGION = 'Eastern_Visayas'; //             demo region (vault symbol form)
const GUARDIAN_REGION = 'Bicol_Region'; //       separate region so the guardian demo cannot disturb the main flow
const SEASON = 'Wet_Season_2026';
const WAITING_SECS = 600;
const PREMIUM_STROOPS = '200000000'; //          20 XLM, as in week 4
const ROLLBACK_WASM_HASH = '86963c0e16f723d3f26cadac9938f4418405779f3c1a82b614de0a4e8fd47b9b'; // live code before this week
// Month 1 policies (week 4 co-op wallet) that must keep decoding after the upgrade.
const MONTH1_POLICIES = { farmer: 'CCMMEA3XNM2OMEOBRU7PO2ZWQUD4BD3NQDPLPMM6MGMFRRASK4CPFIB5', farmIds: ['TYFI_COOP_FARM_01', 'TYFI_COOP_FARM_02'], season: 'Wet_Season_2026' };

const log = new TxLog(OUT, { network: 'testnet', vault: VAULT, region: REGION, rollback_wasm_hash: ROLLBACK_WASM_HASH, steps: [] });
const unq = (s) => s.replace(/"/g, '');
const farmId = (i) => `W1_FARM_${i + 1}`;
const sendVault = (step, actor, fn, args, extra = {}) => {
  const r = invokeVault(actor, fn, args);
  log.record(step, { hash: r.hash, actor, ...extra });
  return r;
};

/** Runs the oracle module in functions/ (SIMULATE mode) with the oracle key taken from the CLI keystore. */
function runOracle(simulate) {
  const out = execFileSync(process.execPath, ['-r', 'ts-node/register/transpile-only', 'oracles/stormAlerts.ts'], {
    cwd: path.join(root, 'functions'),
    encoding: 'utf8',
    env: { ...process.env, ORACLE_SECRET_KEY: secretOf(ID.oracle), SIMULATE_ALERT: simulate },
  });
  return out.trim();
}

/** A purchase attempt. Returns { ok, hash } or { ok:false, code, message } when the vault rejects it. */
function trySubscribe(identity, i, region = REGION) {
  const farmer = addressOf(identity);
  const res = spawnSync('stellar', ['contract', 'invoke', '--id', VAULT, '--source', identity, ...NET, '--send=yes', '--',
    'subscribe', '--farmer', farmer, '--farm_id', farmId(i), '--region', region, '--season', SEASON, '--premium', PREMIUM_STROOPS], { encoding: 'utf8' });
  if (res.status === 0) return { ok: true, hash: latestTx(farmer) };
  const code = res.stderr.match(/Error\(Contract, #(\d+)\)/)?.[1];
  return { ok: false, code: code ? Number(code) : null, message: res.stderr.trim().split('\n').slice(0, 3).join(' | ') };
}

const readMonth1Policies = () =>
  Object.fromEntries(MONTH1_POLICIES.farmIds.map((f) => [f, view(VAULT, 'get_farm_policy', ['--farmer', MONTH1_POLICIES.farmer, '--farm_id', f, '--season', MONTH1_POLICIES.season])]));

/** Read-only post-upgrade checks. Returns the results and whether every expectation held. */
function postUpgradeChecks() {
  const before = log.data.preUpgradePolicies ?? {};
  const after = readMonth1Policies();
  const results = {
    month1Policies: Object.fromEntries(Object.keys(after).map((f) => [f, { decodes: after[f].startsWith('{'), unchanged: before[f] === after[f], value: after[f] }])),
    waitingPeriodSecs: unq(view(VAULT, 'get_waiting_period')),
    stormAlert: alertOf(),
    guardians: view(VAULT, 'get_guardians'),
  };
  results.ok = Object.values(results.month1Policies).every((p) => p.decodes && p.unchanged) && results.waitingPeriodSecs === '259200' && results.stormAlert === 'null' && results.guardians === 'null';
  return results;
}

const alertOf = (region = REGION) => view(VAULT, 'get_storm_alert', ['--region', region]);

// The week 4 passkey wallet used for the real-UI Add Farm run. Unused since week 4, its entries expired.
const UI_WALLET = 'CCMMEA3XNM2OMEOBRU7PO2ZWQUD4BD3NQDPLPMM6MGMFRRASK4CPFIB5';
const UI_WALLET_WASM_HASH = '5d59961865c3bc4a03db146e5a47e361b5eb7f5392fc379e3c2f0457e6dac4b1';

const stages = {
  status() {
    const j = (f, a = []) => { try { return view(VAULT, f, a); } catch (e) { return `(unavailable: ${String(e.message).split('\n')[0]})`; } };
    console.log('guardians       ', j('get_guardians'));
    console.log('waiting period  ', j('get_waiting_period'));
    console.log(`storm alert ${REGION}`, j('get_storm_alert', ['--region', REGION]));
    for (const [i, id] of FARMER_IDS.entries()) {
      const a = addressOf(id);
      console.log(`${id} verified`, j('is_farmer_verified', ['--farmer', a]), ' active_from', j('get_policy_active_from', ['--farmer', a, '--farm_id', farmId(i), '--season', SEASON]));
    }
  },

  upgrade() {
    if (!fs.existsSync(BUILT_WASM)) throw new Error(`Build first: ${BUILT_WASM}`);
    stellar(['contract', 'optimize', '--wasm', BUILT_WASM, '--wasm-out', WASM], { quiet: true });
    const wasmHash = crypto.createHash('sha256').update(fs.readFileSync(WASM)).digest('hex');
    log.data.wasmHash = wasmHash;
    log.data.wasmSizeBytes = fs.statSync(WASM).size;
    log.save();
    if (!log.data.preUpgradePolicies) {
      log.data.preUpgradePolicies = readMonth1Policies(); // baseline, read before anything is sent
      log.save();
    }
    if (!log.has('upload_wasm')) {
      log.record('upload_wasm', { hash: uploadWasm(ID.deployer, WASM), actor: ID.deployer, wasmHash });
    }
    if (!log.has('upgrade_vault')) {
      sendVault('upgrade_vault', ID.deployer, 'upgrade', ['--signatures', adminSigs('upgrade', sv.bytes(wasmHash)), '--new_wasm_hash', wasmHash], { wasmHash, rollbackWasmHash: ROLLBACK_WASM_HASH });
    }
    stages.postcheck();
  },

  postcheck() {
    const r = postUpgradeChecks();
    log.data.postUpgradeChecks = { ...r, at: new Date().toISOString() };
    log.save();
    console.log(JSON.stringify(r, null, 2));
    if (!r.ok) throw new Error(`POST-UPGRADE CHECK FAILED. Roll back by calling upgrade with ${ROLLBACK_WASM_HASH}.`);
    console.log('post-upgrade checks: all passed');
  },

  guardians() {
    for (const id of GUARDIAN_IDS) {
      try { addressOf(id); } catch { stellar(['keys', 'generate', id], { quiet: true }); console.log(`• created CLI identity ${id} (unfunded: guardians only sign)`); }
    }
    const keys = GUARDIAN_IDS.map(rawPublicKey);
    log.data.guardians = { keys, threshold: 2, identities: GUARDIAN_IDS };
    log.save();
    if (!log.has('set_guardians')) {
      sendVault('set_guardians', ID.deployer, 'set_guardians', ['--signatures', adminSignaturesSetGuardians(keys, 2), '--keys', JSON.stringify(keys), '--threshold', '2']);
    }
  },

  waiting() {
    if (!log.has('set_waiting_period')) {
      sendVault('set_waiting_period', ID.deployer, 'set_waiting_period', ['--signatures', adminSigs('set_waiting_period', sv.u64(WAITING_SECS)), '--secs', String(WAITING_SECS)], { waitingSecs: WAITING_SECS });
    }
  },

  verify() {
    for (const id of FARMER_IDS) {
      const step = `verify_farmer_${id}`;
      if (log.has(step)) continue;
      sendVault(step, ID.deployer, 'verify_farmer', ['--signatures', adminSigs('verify_farmer', sv.address(addressOf(id)), sv.bool(true)), '--farmer', addressOf(id), '--is_verified', 'true'], { farmer: addressOf(id) });
    }
  },

  'alert-set'() {
    if (log.has('oracle_set_storm_alert')) return console.log('already done');
    const before = latestTx(addressOf(ID.oracle));
    console.log(runOracle(REGION).split('\n').slice(0, 12).join('\n'));
    const hash = latestTx(addressOf(ID.oracle));
    const alert = alertOf();
    if (alert === 'null' || hash === before) throw new Error(`Oracle did not set the alert (get_storm_alert = ${alert})`);
    log.record('oracle_set_storm_alert', { hash, actor: `${ID.oracle} (SIMULATE_ALERT=${REGION})`, region: REGION, alert: JSON.parse(alert) });
  },

  'buy-blocked'() {
    if (alertOf() === 'null') throw new Error('No active alert: run alert-set first, otherwise these purchases would succeed.');
    for (const [i, id] of FARMER_IDS.slice(0, 2).entries()) {
      const step = `subscribe_blocked_${i + 1}`;
      if (log.has(step)) continue;
      const r = trySubscribe(id, i);
      if (r.ok) throw new Error(`${id} purchase SUCCEEDED during a lock-out (tx ${r.hash}). Stopping.`);
      if (r.code !== 18) throw new Error(`${id} rejected with #${r.code} instead of #18: ${r.message}`);
      // Soroban rejects at simulation, so no transaction exists: the evidence is the error itself.
      log.record(step, { hash: null, actor: id, farmer: addressOf(id), farmId: farmId(i), region: REGION, rejectedAt: 'simulation', contractError: 18, errorName: 'RegionLockedOut', message: r.message });
    }
  },

  'alert-clear'() {
    if (log.has('oracle_clear_storm_alert')) return console.log('already done');
    const before = latestTx(addressOf(ID.oracle));
    console.log(runOracle('none').split('\n').slice(0, 12).join('\n'));
    const hash = latestTx(addressOf(ID.oracle));
    if (alertOf() !== 'null' || hash === before) throw new Error(`Oracle did not clear the alert (get_storm_alert = ${alertOf()})`);
    log.record('oracle_clear_storm_alert', { hash, actor: `${ID.oracle} (SIMULATE_ALERT=none)`, region: REGION });
  },

  buy() {
    if (alertOf() !== 'null') throw new Error('Alert still active: run alert-clear first.');
    for (const [i, id] of FARMER_IDS.slice(0, 2).entries()) {
      const step = `subscribe_after_clear_${i + 1}`;
      if (log.has(step)) continue;
      const r = trySubscribe(id, i);
      if (!r.ok) throw new Error(`${id} purchase failed after the alert was cleared (#${r.code}): ${r.message}`);
      const activeFrom = Number(unq(view(VAULT, 'get_policy_active_from', ['--farmer', addressOf(id), '--farm_id', farmId(i), '--season', SEASON])));
      log.record(step, { hash: r.hash, actor: id, farmer: addressOf(id), farmId: farmId(i), region: REGION, premiumStroops: PREMIUM_STROOPS, policyActiveFrom: activeFrom, policyActiveFromIso: new Date(activeFrom * 1000).toISOString() });
    }
  },

  'restore-wallet'() {
    const payer = FARMER_IDS[2]; // user_3: not one of the two demo purchasers
    const restore = (step, args, extra) => {
      if (log.has(step)) return;
      const res = spawnSync('stellar', ['contract', 'restore', ...args, '--source-account', payer, ...NET], { encoding: 'utf8' });
      if (res.status !== 0) throw new Error(`${step} failed:\n${res.stderr}`);
      log.record(step, { hash: latestTx(addressOf(payer)), actor: payer, ...extra });
    };
    restore('restore_wallet_instance', ['--id', UI_WALLET, '--durability', 'persistent'], { wallet: UI_WALLET });
    restore('restore_wallet_code', ['--wasm-hash', UI_WALLET_WASM_HASH], { wasmHash: UI_WALLET_WASM_HASH });
  },

  'guardian-demo'() {
    const signers = GUARDIAN_IDS.slice(0, 2);
    const expiresAt = Math.floor(Date.now() / 1000) + 3600;
    if (!log.has('guardian_set_storm_alert')) {
      const sigs = guardianSignatures(signers, 'guardian_set_storm_alert', tupleXdr(sv.symbol(GUARDIAN_REGION), sv.symbol('GUARDIAN_TEST'), sv.u64(expiresAt)));
      sendVault('guardian_set_storm_alert', ID.deployer, 'guardian_set_storm_alert', ['--signatures', sigs, '--region', GUARDIAN_REGION, '--typhoon_id', 'GUARDIAN_TEST', '--expires_at', String(expiresAt)], { region: GUARDIAN_REGION, signers });
      if (alertOf(GUARDIAN_REGION) === 'null') throw new Error('Guardian alert not visible after set');
    }
    if (!log.has('guardian_clear_storm_alert')) {
      const sigs = guardianSignatures(signers, 'guardian_clear_storm_alert', tupleXdr(sv.symbol(GUARDIAN_REGION)));
      sendVault('guardian_clear_storm_alert', ID.deployer, 'guardian_clear_storm_alert', ['--signatures', sigs, '--region', GUARDIAN_REGION], { region: GUARDIAN_REGION, signers });
      if (alertOf(GUARDIAN_REGION) !== 'null') throw new Error('Guardian alert still active after clear');
    }
  },
};

const stage = process.argv[2];
if (!stages[stage]) {
  console.error(`Usage: node scripts/month2/week1_rollout.mjs <${Object.keys(stages).join('|')}>`);
  process.exit(1);
}
try {
  stages[stage]();
} catch (e) {
  console.error(e.message);
  process.exit(1);
}

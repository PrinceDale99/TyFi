// Month 2 / week 2: scenarios A and B on the live testnet vault. TESTNET ONLY.
// Six transactions in total, one stage at a time:
//
//   node scripts/month2/week2_scenarios.mjs prepare    read-only: make the typhoon ids, check the vault
//   node scripts/month2/week2_scenarios.mjs a-report   SENDS 1: 80 % report, then the early claim is refused (#22)
//   node scripts/month2/week2_scenarios.mjs a-claim    waits for the release, then SENDS 1: user_1 claims 200 XLM
//   node scripts/month2/week2_scenarios.mjs b-cancel   SENDS 3: false report, guardian cancel, clean 40 % report
//   node scripts/month2/week2_scenarios.mjs b-claim    waits for the release, then SENDS 1: user_2 claims 100 XLM
//   node scripts/month2/week2_scenarios.mjs publish    copies the finished run into the deployment JSON
//
// The typhoon ids and the run log stay in a gitignored file until `publish`,
// because anyone who knows an id can report on it through the public testnet
// weather trigger.
//
// A transaction is never sent twice: each send is marked in the log first, and a
// marked step without a result stops the run until a person has looked at it.
// Any unexpected code, amount or balance stops the run too.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { rpc } from '@stellar/stellar-sdk';
import {
  GUARDIAN_IDS, ID, NET, TxLog, VAULT, XLM_SAC, addressOf, cancelHoldArgs, guardianSignatures, root, simulateClaim, sourceArgs, view,
} from './lib.mjs';

const { Capture } = createRequire(import.meta.url)('./week2_capture.cjs');
const RUN = process.env.SCENARIO_LOG || path.join(root, 'scripts', 'week4', '.state', 'week2-scenarios.json');
const DEPLOYMENT = path.join(root, 'contracts', 'deployments', 'month2-week2-testnet.json');
const REGION = 'Eastern_Visayas';
const SEASON = 'Wet_Season_2026';
const WINDOW = 600;
const START_BALANCE = 786501250002n;
const XLM = 10_000_000n;
const A = { farmer: 'user_1', farmId: 'W1_FARM_1', damage: 80, paysXlm: 200 };
const B = { farmer: 'user_2', farmId: 'W1_FARM_2', falseDamage: 100, damage: 40, paysXlm: 100 };
/** The cancel must land with at least this much of the window left. */
const CANCEL_MARGIN_SECS = 120;

const log = new TxLog(RUN, { network: 'testnet', vault: VAULT, region: REGION, steps: [] });
const run = log.data;
const server = new rpc.Server('https://soroban-testnet.stellar.org');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const unq = (s) => s.replace(/"/g, '');
const iso = (secs) => new Date(Number(secs) * 1000).toISOString();
const stop = (why) => { throw new Error(`STOP: ${why}`); };
const expect = (label, got, want) => {
  if (String(got) !== String(want)) stop(`${label} is ${got}, expected ${want}`);
  console.log(`  ok ${label}: ${got}`);
};

const key = (id) => ['--typhoon_id', id, '--region', REGION];
const readHold = (id) => JSON.parse(view(VAULT, 'get_consensus_hold', key(id)));
const claimable = (id) => view(VAULT, 'is_claimable', key(id));
const balanceOf = (address) => BigInt(unq(view(XLM_SAC, 'balance', ['--id', address])));
const policyOf = (s) => JSON.parse(view(VAULT, 'get_farm_policy', ['--farmer', addressOf(s.farmer), '--farm_id', s.farmId, '--season', SEASON]));
const guardianNonce = () => unq(view(VAULT, 'get_guardian_nonce'));
const state = (s) => ({ vaultBalanceStroops: String(balanceOf(VAULT)), farmerBalanceStroops: String(balanceOf(addressOf(s.farmer))), policy: policyOf(s) });

/** Sends one vault call, once. The hash is the CLI's own, confirmed on the RPC. */
async function sendOnce(step, identity, fn, args, details = {}) {
  if (log.has(step)) { console.log(`• ${step}: already done, not sent again`); return log.get(step); }
  if (run.sending) stop(`${run.sending} was being sent when an earlier run ended. Check the chain before going on.`);
  run.sending = step;
  log.save();
  const res = spawnSync('stellar', ['contract', 'invoke', '--id', VAULT, ...sourceArgs(identity), ...NET, '--send=yes', '--', fn, ...args], { encoding: 'utf8' });
  const hash = res.stderr.match(/\b[0-9a-f]{64}\b/)?.[0];
  if (res.status !== 0) {
    // Refused in simulation: nothing was signed or sent, so the step may run again.
    if (!hash) { delete run.sending; log.save(); }
    stop(`${step} failed${hash ? ` after sending ${hash}` : ', nothing was sent'}:\n${res.stderr.trim().split('\n').slice(0, 4).join('\n')}`);
  }
  if (!hash) stop(`${step} was sent but the CLI printed no hash`);
  let tx;
  for (let i = 0; i < 20; i++) {
    tx = await server.getTransaction(hash);
    if (tx.status !== 'NOT_FOUND') break;
    await sleep(1_000);
  }
  if (tx.status !== 'SUCCESS') stop(`${step} ${hash} is ${tx.status}`);
  delete run.sending;
  log.record(step, { hash, actor: identity, ledger: tx.ledger, closedAt: iso(tx.createdAt), result: unq(res.stdout.trim()), ...details });
  return log.get(step);
}

const report = (step, id, damage, wind) =>
  sendOnce(step, ID.oracle, 'submit_weather_report', ['--oracle', addressOf(ID.oracle), ...key(id), '--damage_percentage', String(damage), '--wind_speed', String(wind)], { damage, wind });

/** Records the hold a report just made and checks its window. */
function saveHold(name, id) {
  if (run[name]) return run[name];
  const hold = readHold(id);
  if (!hold || hold.cancelled) stop(`${name}: no live hold`);
  expect(`${name} window`, Number(hold.release_at) - Number(hold.created_at), WINDOW);
  run[name] = { createdAt: iso(hold.created_at), releaseAt: iso(hold.release_at) };
  log.save();
  return run[name];
}

/** Simulates a claim, records the error code and stops on any other answer. */
function refused(name, s, id, code) {
  const claim = simulateClaim(s.farmer, s.farmId, SEASON, id);
  expect(`${name} (simulated claim)`, claim.contractError ?? `accepted, ${claim.wouldPayStroops}`, code);
  (run.simulatedClaims ??= []).push({ name, farmId: s.farmId, contractError: claim.contractError, at: new Date().toISOString() });
  log.save();
}

let browser;
/** Screenshots never stop the run on their own: returns false when they fail. */
async function shoot(name, s, id, options, tries = 1) {
  if (run.screenshots?.[name]) return true;
  for (let i = 0; i < tries; i++) {
    try {
      browser ??= await Capture.start();
      const files = await browser.shot(name, { farmer: addressOf(s.farmer), farmId: s.farmId, typhoonId: id, ...options });
      (run.screenshots ??= {})[name] = files.map((f) => path.basename(f));
      log.save();
      console.log(`  screenshots: ${run.screenshots[name].join(', ')}`);
      return true;
    } catch (e) {
      console.log(`  screenshot ${name} failed: ${e.message}`);
    }
  }
  (run.failedScreenshots ??= []).push(name);
  log.save();
  return false;
}

/** Waits for the ledger to pass the release time. Nobody calls finalize_hold. */
async function waitForRelease(name, id) {
  const { releaseAt } = run[name];
  while (claimable(id) !== 'true') {
    if (readHold(id)?.cancelled) stop(`${name} was cancelled`);
    const left = (Date.parse(releaseAt) - Date.now()) / 1000;
    if (left < -120) stop(`${name} is still closed two minutes after its release time`);
    console.log(`  ${name} opens ${releaseAt} (${Math.max(0, Math.round(left))} s)`);
    await sleep(Math.min(120, Math.max(3, left)) * 1000);
  }
  const hold = readHold(id);
  expect(`${name} release time unchanged`, iso(hold.release_at), releaseAt);
  expect(`${name} finalize_hold called`, hold.released, false);
  run[name].openedByItself = true;
  log.save();
}

async function claim(step, s, id, holdName, screenshot) {
  if (log.has(step)) return;
  await waitForRelease(holdName, id);
  if (screenshot && !await shoot(screenshot, s, id, { state: 'open', damage: s.damage }, 3)) stop('no picture of the open claim button yet; nothing was claimed');
  const before = state(s);
  expect('policy active before the claim', before.policy.is_active, true);
  const pays = BigInt(s.paysXlm) * XLM;
  expect('simulated payout', simulateClaim(s.farmer, s.farmId, SEASON, id).wouldPayStroops, pays);
  const tx = await sendOnce(step, s.farmer, 'claim_payout', ['--farmer', addressOf(s.farmer), '--farm_id', s.farmId, '--season', SEASON, '--typhoon_id', id], { holdReleaseAt: run[holdName].releaseAt });
  const after = state(s);
  run[`${step}_state`] = { before, after };
  log.save();
  expect('payout', tx.result, pays);
  expect('vault balance change', BigInt(after.vaultBalanceStroops) - BigInt(before.vaultBalanceStroops), -pays);
  expect('policy active after the claim', after.policy.is_active, false);
}

const need = (step) => { if (!log.has(step)) stop(`run the stage with ${step} first`); };

const stages = {
  async prepare() {
    run.ids ??= { a: `W2A_${crypto.randomBytes(8).toString('hex')}`, b: `W2B_${crypto.randomBytes(8).toString('hex')}` };
    log.save();
    expect('dispute window', unq(view(VAULT, 'get_dispute_window')), WINDOW);
    expect('guardian nonce', guardianNonce(), 2);
    expect('vault balance', balanceOf(VAULT), START_BALANCE);
    for (const s of [A, B]) {
      const p = policyOf(s);
      expect(`${s.farmId} active`, p.is_active, true);
      expect(`${s.farmId} cover`, p.payout_amount, 250n * XLM);
    }
    for (const id of Object.values(run.ids)) {
      expect('no hold on a new id', readHold(id), null);
      expect('not claimable on a new id', claimable(id), 'false');
    }
    refused('unreported storm, A', A, run.ids.a, 9);
    refused('unreported storm, B', B, run.ids.b, 9);
  },

  async 'a-report'() {
    if (!run.ids) stop('run prepare first');
    await report('a_report', run.ids.a, A.damage, 160);
    saveHold('aHold', run.ids.a);
    refused('A, during the hold', A, run.ids.a, 22);
    await shoot('a1-held', A, run.ids.a, { state: 'held', damage: A.damage }, 3);
  },

  async 'a-claim'() {
    need('a_report');
    await claim('a_claim', A, run.ids.a, 'aHold', 'a2-claimable');
    expect('vault balance after A', balanceOf(VAULT), START_BALANCE - 200n * XLM);
    await shoot('a3-paid', A, run.ids.a, { state: 'paid', damage: A.damage, paidXlm: A.paysXlm }, 3);
  },

  async 'b-cancel'() {
    need('a_claim');
    const id = run.ids.b;
    if (!log.has('b_clean_report')) browser ??= await Capture.start(); // before the report, so the cancel never waits for it
    await report('b_false_report', id, B.falseDamage, 200);
    if (!log.has('b_cancel')) {
      const hold = saveHold('bFalseHold', id);
      refused('B, false report held', B, id, 22);
      run.bBeforeCancel = { ...state(B), guardianNonce: guardianNonce() };
      log.save();
      if (Date.parse(hold.releaseAt) - Date.now() < CANCEL_MARGIN_SECS * 1000) stop('less than two minutes left to cancel');
      await sendOnce('b_cancel', ID.deployer, 'guardian_cancel_hold', ['--signatures', guardianSignatures(GUARDIAN_IDS.slice(0, 2), 'guardian_cancel_hold', cancelHoldArgs(id, REGION)), ...key(id)], { guardians: GUARDIAN_IDS.slice(0, 2) });
      if (Date.parse(hold.releaseAt) - Date.parse(log.get('b_cancel').closedAt) < CANCEL_MARGIN_SECS * 1000) stop('the cancel landed with less than two minutes left');
    }
    if (!log.has('b_clean_report')) {
      const after = { ...state(B), guardianNonce: guardianNonce() };
      run.bAfterCancel ??= after;
      log.save();
      expect('hold cancelled', readHold(id).cancelled, true);
      expect('vault balance across the cancel', after.vaultBalanceStroops, run.bBeforeCancel.vaultBalanceStroops);
      expect('farmer balance across the cancel', after.farmerBalanceStroops, run.bBeforeCancel.farmerBalanceStroops);
      expect('policy across the cancel', JSON.stringify(after.policy), JSON.stringify(run.bBeforeCancel.policy));
      expect('guardian nonce', after.guardianNonce, 3);
      refused('B, after the cancel', B, id, 23);
      await shoot('b1-cancelled', B, id, { state: 'cancelled', damage: B.falseDamage, timeout: 20_000 }); // one try only
    }
    await report('b_clean_report', id, B.damage, 120);
    saveHold('bCleanHold', id);
    refused('B, clean report held', B, id, 22);
    await shoot('b2-new-hold', B, id, { state: 'held', damage: B.damage }, 3);
  },

  async 'b-claim'() {
    need('b_clean_report');
    await claim('b_claim', B, run.ids.b, 'bCleanHold');
    run.finalVaultBalanceStroops = String(balanceOf(VAULT));
    log.save();
    expect('final vault balance', run.finalVaultBalanceStroops, START_BALANCE - 300n * XLM);
  },

  async publish() {
    need('b_claim');
    if (run.finalVaultBalanceStroops !== String(START_BALANCE - 300n * XLM)) stop('the final balance was not confirmed');
    const { network, vault, region, sending, ...record } = run;
    const out = JSON.parse(fs.readFileSync(DEPLOYMENT, 'utf8'));
    out.scenarios = record;
    fs.writeFileSync(DEPLOYMENT, JSON.stringify(out, null, 2) + '\n');
    console.log('Scenarios copied into the deployment JSON');
  },
};

const stage = process.argv[2];
if (!Object.hasOwn(stages, stage ?? '')) {
  console.error(`Usage: node scripts/month2/week2_scenarios.mjs <${Object.keys(stages).join(' | ')}>`);
  process.exit(2);
}
try {
  await stages[stage]();
  console.log(`${stage} finished`);
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  if (browser) {
    if (run.ids) { run.browserFunctions = [...new Set([...(run.browserFunctions ?? []), ...browser.functions])]; log.save(); }
    await browser.stop();
  }
}

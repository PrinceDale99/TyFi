// Builds month2/week2.md from contracts/deployments/month2-week2-testnet.json
// and month2/week2-test-output.txt, so the tables always match the records.
//
//   node scripts/month2/week2_report.mjs
import fs from 'node:fs';
import path from 'node:path';
import { root } from '../week4/lib.mjs';

const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
const log = JSON.parse(read('contracts', 'deployments', 'month2-week2-testnet.json'));
const tests = read('month2', 'week2-test-output.txt').replace(/\r/g, '').trim();
const fix = log.oldStormFix;
if (!fix?.checks?.ok || !fix.oldStormClaims?.ok) throw new Error('The old-storm fix is not verified on testnet yet');

// Test results, counted from the raw output so the summary cannot drift from it.
const count = (text, re) => [...text.matchAll(re)].reduce((n, m) => n + Number(m[1]), 0);
const [earlierRuns, finalRun] = tests.split('# Final run before the PR');
if (!finalRun) throw new Error('week2-test-output.txt has no final run');
const nodeRun = (text) => ({ pass: count(text, /^ℹ pass (\d+)/gm), fail: count(text, /^ℹ fail (\d+)/gm) });
const section = (command) => finalRun.split('\n$ ').find((x) => x.startsWith(command)) ?? (() => { throw new Error(`No final run of ${command}`); })();
const suites = {
  contracts: { pass: count(section('cd contracts'), /^test result: .*?(\d+) passed/gm), fail: count(section('cd contracts'), /^test result: .*?(\d+) failed/gm) },
  functions: nodeRun(section('cd functions')),
  frontend: { pass: count(section('cd frontend'), /^ *Tests .*?(\d+) passed/gm), fail: count(section('cd frontend'), /^ *Tests .*?(\d+) failed/gm) },
  build: /built in/.test(section('npm run build')),
  scripts: nodeRun(section('node --test')),
};
const earlier = earlierRuns.split('\n$ ').filter((x) => /^(cd functions && )?npm test/.test(x)).map(nodeRun);

const xlm = (stroops) => `${(Number(stroops) / 1e7).toLocaleString('en-US', { maximumFractionDigits: 7 })} XLM`;
const row = (label, name, note) => {
  const s = log.steps.find((x) => x.step === name);
  if (!s) throw new Error(`Missing step ${name}`);
  return `| ${label} | [\`${s.txHash.slice(0, 8)}…${s.txHash.slice(-6)}\`](${s.explorerUrl}) | ${note} |`;
};
const claims = fix.baseline.oldStormClaims.map((b, i) => {
  const a = fix.oldStormClaims.claims[i];
  if (a.farmId !== b.farmId || a.typhoonId !== b.typhoonId) throw new Error('Claim order differs');
  return `| ${a.identity} / ${a.farmId} | ${a.typhoonId} | would pay ${xlm(b.wouldPayStroops)} | **#${a.contractError} PolicyInWaitingPeriod** |`;
});

const sc = log.scenarios;
if (!sc?.finalVaultBalanceStroops) throw new Error('Scenarios A and B are not published to the deployment JSON yet');
const step = (name) => sc.steps.find((x) => x.step === name) ?? (() => { throw new Error(`Missing step ${name}`); })();
const time = (at) => `${at.slice(11, 19)} UTC`;
const send = (label, name, result) => {
  const s = step(name);
  return `| ${label} | \`${s.actor}\` | [\`${s.txHash.slice(0, 8)}…${s.txHash.slice(-6)}\`](${s.explorerUrl}) | ${time(s.closedAt)} | ${result} |`;
};
const hold = (label, h, end) => `| ${label} | ${time(h.createdAt)} | ${time(h.releaseAt)} | ${end} |`;
const ERRORS = { 9: 'NoConsensus', 22: 'PayoutHeld', 23: 'PayoutCancelled' };
const refusals = sc.simulatedClaims.map((c) => `| ${c.name} | ${c.farmId} | **#${c.contractError} ${ERRORS[c.contractError]}** |`);
const [before, after] = [sc.bBeforeCancel, sc.bAfterCancel];
const across = (label, pick) => `| ${label} | ${pick(before)} | ${pick(after)} |`;
const SHOTS = {
  'a1-held': 'A, during the hold', 'a2-claimable': 'A, after the release, before the claim', 'a3-paid': 'A, after the claim',
  'b1-cancelled': 'B, after the cancel', 'b2-new-hold': 'B, after the clean report',
};
const shots = Object.entries(SHOTS).map(([name, label]) => `| ${label} | ${(sc.screenshots[name] ?? []).map((f) => `[${f.includes('phone') ? 'phone' : 'desktop'}](screenshots/week2/${f})`).join(' · ') || 'not captured'} |`);

const md = `# Month 2 · Week 2: payout circuit breaker (Stellar Testnet only)

Goal: a single bad oracle report must not be able to drain the vault. Nothing here is deployed to mainnet. All amounts are testnet XLM, which has no value.

## What it does

1. **Every payout is held first.** When consensus is reached, by a plain, Groth16 or Noir report, claims stay blocked for a dispute window (error #22). This applies to the mainnet-mode code path too, which is the one intended change there.
2. **It opens by itself.** The vault compares timestamps when someone claims. No keeper or cron job is needed.
3. **Two of three guardians can cancel during the window.** Claims then fail with #23. The guardians cannot move funds, change an amount or redirect a payout, and have no power once the window ends.
4. **An oracle can report the storm again after a cancel.** The new report gets its own full window, and nothing from the cancelled one counts.

**The window on testnet is 600 s (10 minutes), a demo value. The contract default is 24 h**, with bounds of 60 s to 7 days. The admin multisig sets it, and the signature covers the value. The DAO can change it too, since a new DAO was deployed and linked on 2026-12-27 (see [DEPLOYMENTS.md](../contracts/DEPLOYMENTS.md)). No vote has changed it yet.

## Bug found this week: new policies could claim old storms

**What was wrong.** A policy bought in December could be paid for a storm reported in October. \`claim_payout\` compares the time cover starts with the time of the report. Reports from before the Week 1 upgrade have no stored time, and the code skipped the comparison when either time was missing. Those reports also have no hold, so the circuit breaker did not stop them either.

**How it was found.** The project owner simulated \`claim_payout\` on the live vault for \`user_1\` / \`W1_FARM_1\`, a policy bought on 2026-12-21, against \`ODETTE_2026\` and \`KRISTINE_2026\`, both reported on 2026-10-24. Both simulations succeeded. The unit tests had missed it: \`legacy_consensus_without_consensus_at_still_pays\` asserted this behaviour as correct, and the review of the hold logic did not question it.

**Exposure.** The waiting period added on 2026-12-21 was meant to stop this, and the gap in it was live on testnet until the fix on 2026-12-24. (Month 1 code had no such check at all.) Three active policies were exposed: the two demo policies and \`FARM_8832\`, bought through the real Add Farm form, with 3,162.5 XLM of cover. Only testnet XLM was at risk, so no real funds were involved. No claim was made this way: all three policies were still active after the fix. There is no active mainnet deployment.

**The fix.** \`subscribe\` always stores when cover starts, and every report since Week 1 stores its time. So a policy with a start time and a report without one can only mean the report is older, and the claim is refused with #19. Month 1 policies have no start time and can still claim old storms, as before.

\`is_claimable\` knows only the storm and region, so it stays true for old storms. The app therefore simulates the farmer's own claim before offering the button, and shows the reason when the vault would refuse.

The same four claims, simulated on the live vault before and after. They were never sent. After the fix, \`FARM_8832\` is refused with #19 for both storms too.

| Policy | Storm | Before the fix | After the fix |
|---|---|---|---|
${claims.join('\n')}

## Testnet evidence

Vault \`${log.vault}\` · live wasm \`${fix.wasmHash}\` (${fix.wasmSizeBytes.toLocaleString('en-US')} bytes)

| Step | Transaction | Note |
|---|---|---|
${row('Upload the circuit breaker', 'upload_wasm', 'build `e8b3a620…55c189`')}
${row('Upgrade the vault', 'upgrade_vault', 'from the Week 1 build `63fe875f…395ca8`')}
${row('Set the dispute window to 600 s', 'set_dispute_window', 'admin multisig, value-bound signature')}
${row('Upload the old-storm fix', 'upload_wasm_old_storm_fix', 'build `662d9790…199ab4`')}
${row('Upgrade the vault', 'upgrade_vault_old_storm_fix', 'from `e8b3a620…55c189`')}

After each upgrade the vault was compared with a baseline read just before it. For the fix, ${fix.checks.rows.length} of ${fix.checks.rows.length} checks passed: the Month 1 and demo policies, guardians, waiting period, quorum, payout bands, dispute window (${fix.checks.rows.find((r) => r.name === 'disputeWindowSecs').after} s), guardian nonce (${fix.checks.rows.find((r) => r.name === 'guardianNonce').after}) and vault balance (${xlm(fix.checks.rows.find((r) => r.name === 'vaultBalanceStroops').after)}) are unchanged. Every value is in [\`month2-week2-testnet.json\`](../contracts/deployments/month2-week2-testnet.json).

**Rollback:** the only allowed target is \`${fix.rollbackWasmHash}\`. Older builds ignore holds, so a report the guardians cancelled would become claimable again.

## Scenarios on testnet (2026-12-25)

Each scenario used its own random typhoon id, kept private until the run ended: \`${sc.ids.a}\` (A) and \`${sc.ids.b}\` (B). Each policy covers 250 XLM.

- **A, a real storm:** the payout is held, opens by itself and is paid.
- **B, a false report:** two guardians cancel it, the oracle reports again with the right damage, and only the right amount is paid.

| Step | Sent by | Transaction | Ledger time | Result |
|---|---|---|---|---|
${send('A: report, 80% damage', 'a_report', 'held')}
${send('A: claim', 'a_claim', `**${xlm(step('a_claim').result)} paid**`)}
${send('B: false report, 100% damage', 'b_false_report', 'held')}
${send('B: guardian cancel', 'b_cancel', `cancelled, signed by ${step('b_cancel').guardians.map((x) => `\`${x}\``).join(' and ')}`)}
${send('B: clean report, 40% damage', 'b_clean_report', 'held again, new window')}
${send('B: claim', 'b_claim', `**${xlm(step('b_claim').result)} paid**`)}

| Hold | Created | Release time | Ended by |
|---|---|---|---|
${hold('A', sc.aHold, `claim at ${time(step('a_claim').closedAt)}`)}
${hold('B, false report', sc.bFalseHold, `cancel at ${time(step('b_cancel').closedAt)}`)}
${hold('B, clean report', sc.bCleanHold, `claim at ${time(step('b_claim').closedAt)}`)}

Nobody called \`finalize_hold\`: both paid holds opened because the ledger time passed. A was claimed hours after its release because the run was interrupted while waiting. The script checked the chain, resumed, and sent nothing twice.

Claims refused in simulation. They were never sent, so they have no transaction hash:

| Claim | Policy | Vault answer |
|---|---|---|
${refusals.join('\n')}

The cancel moved no funds and did not touch the policy:

| | Before the cancel | After the cancel |
|---|---|---|
${across('Vault balance', (s) => xlm(s.vaultBalanceStroops))}
${across('`user_2` balance', (s) => xlm(s.farmerBalanceStroops))}
${across('`W1_FARM_2` active', (s) => s.policy.is_active)}
${across('`W1_FARM_2` cover', (s) => xlm(s.policy.payout_amount))}
${across('Guardian nonce', (s) => s.guardianNonce)}

**Final vault balance: ${xlm(sc.finalVaultBalanceStroops)}**, which is ${xlm(fix.checks.rows.find((r) => r.name === 'vaultBalanceStroops').after)} minus the two payouts.

### Screenshots

These are **partly mocked**, so their file names start with \`mocked-\` and each image carries a yellow label. The app takes a storm's name and damage from public weather feeds, and no real storm has these ids, so the weather was replaced to match each report. The farm entry shown was seeded too. The policy check, hold, countdown, cancellation and claim status come from the live vault. The "paid" picture is mocked further: the app keeps that state only in the claimant's own browser, so it was seeded with the amount paid on-chain. No key was given to the browser.

| State | Images |
|---|---|
${shots.join('\n')}

## Known limits

- **A cancel does not stop the oracle.** In a real incident the admin must also deactivate it with \`set_oracle(oracle, false)\`.
- **A new report counts from its own time.** Cover bought after a cancelled report can qualify for the new one if its waiting period has ended by then. The region storm alert, which blocks new cover, is the protection against that.
- **The weather-trigger endpoint is a public testnet sandbox.** Anyone can submit a report through it, and the vault accepts a single report (quorum 1), which is a testnet setting. **Access control and a rate limit are required before mainnet.** Neither is built.

## Tests

Final run before the PR, on 2026-12-25:

| Suite | Passed | Failed |
|---|---|---|
| Contracts (\`cargo test --workspace\`) | ${suites.contracts.pass} | ${suites.contracts.fail} |
| Functions (\`npm test\`) | ${suites.functions.pass} | ${suites.functions.fail} |
| Frontend (\`vitest run\`) | ${suites.frontend.pass} | ${suites.frontend.fail} |
| Frontend build | ${suites.build ? 'ok' : '-'} | ${suites.build ? '-' : 'failed'} |
| Scripts (\`lib.test.mjs\`) | ${suites.scripts.pass} | ${suites.scripts.fail} |

**The \`functions\` suite needs free memory.** ${earlier.filter((r) => r.fail > 0).length} of ${earlier.length} earlier runs on 2026-12-24 failed, on unchanged code, each time because the Groth16 proof test (\`zk/prover.test.ts\`) ran out of memory. The final run was made with other heavy programs closed. No test is skipped.

Raw output of every run, including the failed ones: [\`week2-test-output.txt\`](week2-test-output.txt).

## Run it yourself

\`\`\`bash
cd contracts && CARGO_BUILD_JOBS=1 cargo test --workspace
cd functions && npm test
cd frontend && npx vitest run && npm run build
node --test scripts/month2/lib.test.mjs
node scripts/month2/week2_rollout.mjs old-storms   # read-only
node scripts/month2/week2_report.mjs               # regenerate this file
\`\`\`
`;
fs.writeFileSync(path.join(root, 'month2', 'week2.md'), md);
console.log(`month2/week2.md written: ${log.steps.length + sc.steps.length} transactions, ${claims.length} old-storm claims`);

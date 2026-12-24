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

const md = `# Month 2 · Week 2: payout circuit breaker (Stellar Testnet only)

Goal: a single bad oracle report must not be able to drain the vault. Nothing here is deployed to mainnet. All amounts are testnet XLM, which has no value.

## What it does

1. **Every payout is held first.** When consensus is reached, by a plain, Groth16 or Noir report, claims stay blocked for a dispute window (error #22). This applies to the mainnet-mode code path too, which is the one intended change there.
2. **It opens by itself.** The vault compares timestamps when someone claims. No keeper or cron job is needed.
3. **Two of three guardians can cancel during the window.** Claims then fail with #23. The guardians cannot move funds, change an amount or redirect a payout, and have no power once the window ends.
4. **An oracle can report the storm again after a cancel.** The new report gets its own full window, and nothing from the cancelled one counts.

**The window on testnet is 600 s (10 minutes), a demo value. The contract default is 24 h**, with bounds of 60 s to 7 days. The admin multisig sets it, and the signature covers the value. The DAO control for it is **built and tested but not live**: the deployed testnet DAO is not upgradable and was not redeployed this week.

## Bug found this week: new policies could claim old storms

**What was wrong.** A policy bought in December could be paid for a storm reported in October. \`claim_payout\` compares the time cover starts with the time of the report. Reports from before the Week 1 upgrade have no stored time, and the code skipped the comparison when either time was missing. Those reports also have no hold, so the circuit breaker did not stop them either.

**How it was found.** The project owner simulated \`claim_payout\` on the live vault for \`user_1\` / \`W1_FARM_1\`, a policy bought on 2026-12-21, against \`ODETTE_2026\` and \`KRISTINE_2026\`, both reported on 2026-10-24. Both simulations succeeded. The unit tests had missed it: \`legacy_consensus_without_consensus_at_still_pays\` asserted this behaviour as correct, and the review of the hold logic did not question it.

**Exposure.** The waiting period added on 2026-12-21 was meant to stop this, and the gap in it was live on testnet until the fix on 2026-12-24. (Month 1 code had no such check at all.) Three active policies were exposed: the two demo policies and \`FARM_8832\`, bought through the real Add Farm form, with 3,162.5 XLM of cover. Only testnet XLM was at risk, so no real funds were involved. No claim was made this way: all three policies are still active. There is no active mainnet deployment.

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

**Not run yet:** a held payout released and claimed on testnet, and one cancelled by the guardians.

## Known limits

- **A cancel does not stop the oracle.** In a real incident the admin must also deactivate it with \`set_oracle(oracle, false)\`.
- **A new report counts from its own time.** Cover bought after a cancelled report can qualify for the new one if its waiting period has ended by then. The region storm alert, which blocks new cover, is the protection against that.
- **The weather-trigger endpoint is a public testnet sandbox.** Anyone can submit a report through it, and the vault accepts a single report (quorum 1), which is a testnet setting. **Access control and a rate limit are required before mainnet.** Neither is built.

## Tests

**The \`functions\` suite is not reliable on the development machine when memory is low.** Three of the seven runs below failed. Each time the Groth16 proof test (\`zk/prover.test.ts\`) ran out of memory, on code that did not change between runs; every other test passed.

- With all test files at once: 1 failed, 3 passed. In the failed run the whole proof file crashed, so its tests did not run.
- One file at a time, which is now how \`npm test\` runs: 2 failed, 1 passed, while another program was using about 4 GB.

No test is skipped. All runs are below, including the failed ones. The proof code was not changed this week.

\`\`\`text
${tests}
\`\`\`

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
console.log(`month2/week2.md written: ${log.steps.length} transactions, ${claims.length} old-storm claims`);

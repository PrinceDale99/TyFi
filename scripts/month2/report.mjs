// Builds month2/week1.md from contracts/deployments/month2-week1-testnet.json,
// month2/week1-test-output.txt and the screenshots folder, so the evidence
// tables always match what is on-chain. Same idea as scripts/week4/report.mjs.
//
//   node scripts/month2/report.mjs
import fs from 'node:fs';
import path from 'node:path';
import { root } from '../week4/lib.mjs';

const log = JSON.parse(fs.readFileSync(path.join(root, 'contracts', 'deployments', 'month2-week1-testnet.json'), 'utf8'));
const tests = fs.readFileSync(path.join(root, 'month2', 'week1-test-output.txt'), 'utf8').trim();
const shotDir = path.join(root, 'month2', 'screenshots', 'week1');
const shots = fs.readdirSync(shotDir).filter((f) => f.endsWith('.png')).sort();

const tx = (h) => (h ? `[\`${h.slice(0, 8)}…${h.slice(-6)}\`](https://stellar.expert/explorer/testnet/tx/${h})` : '—');
const step = (n) => log.steps.find((s) => s.step === n);
const row = (label, signer, n, note = '') => {
  const s = step(n);
  return `| ${label} | ${signer} | ${s ? tx(s.txHash) : '_not sent_'} | ${note} |`;
};
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;

const blocked = [1, 2].map((i) => step(`subscribe_blocked_${i}`)).filter(Boolean)
  .map((s) => `| ${s.actor} (${short(s.farmer)}) | ${s.farmId} · ${s.region} | **#${s.contractError} ${s.errorName}** | rejected at simulation, so no transaction exists |`);
const bought = [1, 2].map((i) => step(`subscribe_after_clear_${i}`)).filter(Boolean);
const ui = step('ui_add_farm');
const uiNote = ui ? `farm ${ui.farmId}, premium ${Number(ui.premiumStroops) / 1e7} XLM, cover starts ${new Date(ui.policyActiveFrom * 1000).toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' })} PHT` : '';
const fin = log.archivedWalletFinding;
const when = (s) => new Date(s.policyActiveFrom * 1000).toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' }) + ' PHT';

const shotLabel = {
  '1-no-alert': 'State 1: no alert, buy enabled',
  '2-active-alert': 'State 2: active alert, button disabled, paused banner',
  '3-coverage-starts': 'State 3: policy card shows "Coverage starts"',
  '4-error-18': 'State 4: error #18 (region locked out) after a rejected purchase',
  '4-error-4': 'State 4: error #4 ("waiting for co-op verification")',
  '5-add-farm-form': 'Real Add Farm form: 0.1 ha, valued at 220 XLM',
  '5-add-farm-result': 'Real Add Farm: "Stellar ledger transaction confirmed!"',
  '5-add-farm-card': 'New policy card: "Coverage starts" (the older farm has no start time, so no line)',
};
const shotRows = shots.map((f) => {
  const real = f.startsWith('real-');
  const key = Object.keys(shotLabel).find((k) => f.replace(/^real-/, '').startsWith(k));
  const width = f.includes('phone390') ? '390 px phone' : '1280 px desktop';
  return `| [\`${f}\`](screenshots/week1/${f}) | ${shotLabel[key] ?? f} | ${width} | ${real ? 'real testnet vault' : 'mocked vault RPC'} |`;
});

const prUrl = process.env.PR_URL || log.pullRequest;
const md = `${prUrl ? `**Pull request: ${prUrl}**` : '**Pull request: _link added when it is opened_**'}

# Month 2 · Week 1: "Approaching Storm" lock-out (Stellar Testnet only)

Branch \`month2/week1-storm-lockout\`. Nothing here touches mainnet: the oracle module has no mainnet configuration, mainnet-mode vault behaviour is unchanged, and every transaction below is on Stellar Testnet.

## What it does

1. **Region lock-out.** While a storm alert is active for a region, \`subscribe\` for that region fails with \`RegionLockedOut\` (#18). Checked before any transfer or write.
2. **Waiting period.** A new policy stores \`PolicyActiveFrom = purchase time + waiting period\`. \`claim_payout\` fails with \`PolicyInWaitingPeriod\` (#19) if the consensus it would pay on was reached before that time. Policies bought before the upgrade have no start time and keep working.
3. **Oracle alert setter.** \`functions/oracles/stormAlerts.ts\` reads the PAGASA tropical cyclone bulletin and sets or clears region alerts. A failed or unreadable fetch never clears an alert.
4. **Guardian backup.** A 2-of-3 guardian multisig can set or clear an alert and has no power over funds.
5. **App.** The Add Farm screen pauses the buy button with a reason while the region is locked; policy cards show "Coverage starts <date>" in Philippine time; errors #4, #18 and #19 are explained.

## Changes by area

| Area | Files | Notes |
|---|---|---|
| Vault contract | \`contracts/typhoon_resilience_vault/src/lib.rs\` | errors 18–21 (existing 1–17 untouched), \`StormAlert\` and \`GuardianMultisig\` types, new \`DataKey\` variants appended, \`require_guardian_auth\`, alert / guardian / waiting-period entry points, \`subscribe\` and \`claim_payout\` checks, \`ConsensusAt\` written by \`process_weather_report\`. No field added to \`Policy\`. |
| Contract tests | \`src/test_guardian.rs\` (20), \`src/test_lockout.rs\` (37), \`test.rs\`, \`test_security.rs\`, \`tests/test_multisig_auth.rs\` | existing tests keep the waiting period at 0 through a shared helper |
| Oracle | \`functions/oracles/{phRegions,pagasaBulletin,stormAlerts}.ts\`, \`server.ts\`, \`package.json\` | opt-in schedule (\`STORM_ALERTS_ENABLED=1\`), \`DRY_RUN=1\`, \`SIMULATE_ALERT=<region>\` or \`none\`; \`npm run storm-alerts\` |
| Oracle tests | \`functions/oracles/*.test.ts\`, \`oracles/fixtures/pagasa/\` | 42 tests; the 19 parser tests run on real PAGASA bulletins (signals in force, lifted, no active cyclone) |
| Frontend | \`lib/stormLockout.ts\`, \`lib/stellar.ts\`, \`hooks/useStormAlert.ts\`, \`components/CoverageStarts.tsx\`, \`App.tsx\`, \`PayoutClaim.tsx\`, \`FarmerVerification.tsx\`, \`lib/passkey/errors.ts\` | alert re-read every 60 s, no reload needed |
| Add Farm fix | \`frontend/src/lib/stroops.ts\` (+ test, 17 cases), \`App.tsx\` | \`expectedHarvestValue × 1.15\` is XLM and usually not an integer, so \`BigInt()\` threw before any transaction was built. It is now converted to whole stroops with \`Math.round\` (the vault's premium unit, 7 decimals). Tested with 3622.4999, 3622.4999999999995, 114.99999999999999 and others. |
| Onboarding charge fix | \`frontend/src/lib/premium.ts\` (+ test, 18 cases), \`components/FarmerVerification.tsx\` | The plan price (whole XLM) was sent to the vault as stroops, so a 173 XLM plan charged 173 stroops; and the same total was charged once per farm. Now the price is split across the farms in whole stroops (shares add up exactly) and the pay button is disabled with a message when the wallet cannot cover it. |
| Rollout | \`scripts/month2/{lib,week1_rollout,report}.mjs\`, \`contracts/deployments/month2-week1-testnet.json\`, \`contracts/deployments/current.json\`, \`contracts/DEPLOYMENTS.md\` | |

## Testnet evidence

Waiting period set to 600 s (10 min) on testnet for demos; the contract default and intended setting is 72 h (259,200 s).

Vault \`${log.vault}\` · new wasm \`${log.wasmHash.slice(0, 16)}…\` (${log.wasmSizeBytes.toLocaleString('en-US')} bytes) · **rollback wasm hash** \`${log.rollback_wasm_hash}\`

Before the upgrade the new build was checked to keep all 47 existing entry points and add 11. After it, read-only checks passed: both Month 1 policies decode unchanged, \`get_waiting_period\` = 259200, no storm alert, no guardians.

| Step | Signed by | Transaction | Note |
|---|---|---|---|
${row('Upload vault wasm', 'deployer account', 'upload_wasm')}
${row('Upgrade vault in place', 'deployer account · admin multisig', 'upgrade_vault', 'rollback hash recorded')}
${row('Set guardians (2-of-3 test keys)', 'deployer account · admin multisig', 'set_guardians')}
${row('Set waiting period to 600 s', 'deployer account · admin multisig', 'set_waiting_period')}
${['user_1', 'user_2', 'user_3'].map((u) => row(`Verify farmer ${u}`, 'deployer account · admin multisig', `verify_farmer_${u}`)).join('\n')}
${row('Oracle raises alert (SIMULATE) for Eastern_Visayas', 'oracle', 'oracle_set_storm_alert')}
${row('Oracle clears alert (SIMULATE=none)', 'oracle', 'oracle_clear_storm_alert')}
${bought.map((s, i) => row(`Purchase after clear: ${s.actor}`, s.actor, `subscribe_after_clear_${i + 1}`, `cover starts ${when(s)}`)).join('\n')}
${row('Restore archived passkey wallet: instance', 'user_3', 'restore_wallet_instance', 'see finding below')}
${row('Restore archived passkey wallet: wasm', 'user_3', 'restore_wallet_code', 'see finding below')}
${row('**Add Farm through the real UI** (0.1 ha, 253 XLM premium)', 'passkey wallet via relayer', 'ui_add_farm', uiNote)}
${row('Guardians set alert on Bicol_Region (2 of 3)', 'deployer account · 2 guardians', 'guardian_set_storm_alert')}
${row('Guardians clear it (2 of 3)', 'deployer account · 2 guardians', 'guardian_clear_storm_alert')}

### Purchases during the lock-out

Both attempts happened while the alert was active and were rejected by the vault **at simulation**, so they never became transactions and cost nothing. The evidence is the contract error, recorded in [\`month2-week1-testnet.json\`](../contracts/deployments/month2-week1-testnet.json). The alert-set, alert-clear and successful purchases above are on Stellar Expert.

| Farmer | Attempt | Result | Note |
|---|---|---|---|
${blocked.join('\n')}

## Finding: unused passkey wallets get archived

Reaching the real-UI run took one extra step. The passkey wallet from week 4 had not been used for weeks and its ledger entries had expired (lifetime 0). Its first purchase had to pay a one-time restore of the wallet instance and wasm, and the relayer refused it: \`${fin.relayerRefusal}\` (the sponsor cap is 5 XLM). The same \`subscribe\` costs ${(fin.simulatedResourceFeeStroops.plainAccountFarmer / 1e7).toFixed(3)} XLM for an ordinary account, ${(fin.simulatedResourceFeeStroops.archived / 1e7).toFixed(2)} XLM from the archived wallet, and ${(fin.simulatedResourceFeeStroops.afterRestore / 1e7).toFixed(2)} XLM once restored. I restored both entries myself (the two \`restore\` transactions above), after which the UI purchase went through.

**Any returning Month 1 tester will hit this.** Count, read-only at ledger ${fin.inventory.checkedAtLedger}: of the **${fin.inventory.passkeyWalletsFound} passkey wallets recorded in this repo's deployment logs, ${fin.inventory.archived} are archived and ${fin.inventory.live} is live** (and the live one is the wallet restored here). That counts only wallets in \`contracts/deployments/\` and \`scripts/week4/.state/\`; real users' wallets cannot be enumerated from the repo, so the true number is unknown.

Proposed fix (not built): the relayer detects archived wallet entries and restores them (\`RestoreFootprint\`) in a separate sponsor step with its own cap, and extends the wallet's TTL whenever the wallet is used.

## Onboarding charge: what it costs now

Computed from the code and the live relayer config (\`welcomeFundingXlm: 5\`); the guard and the split are unit-tested, but the onboarding payment itself was **not** run on-chain or in a browser. Price = 10% of harvest value minus the 45% demo subsidy; the vault's testnet subsidy then pays half of that.

| Farm | Plan | Price shown | Wallet pays |
|---|---|---|---|
| 1.5 ha rice, valued 3,150 XLM | full | 173 XLM | ~86.5 XLM |
| same | 4 parts | 43 XLM | ~21.5 XLM |
| 0.1 ha rice, valued 220 XLM | full | 12 XLM | ~6 XLM |

A new testnet passkey wallet used to start with 5 XLM, so most plans exceeded it. Two things follow: the **balance guard** (button disabled, message states the shortfall; an unknown balance never blocks) and a **deployment change that is not in this PR**: \`PASSKEY_WELCOME_XLM\` (allowed range 0–100) was raised to 100 on the Render service \`tyfi-yzbn\` (checked: \`/api/passkey/config\` reports \`welcomeFundingXlm: 100\`). Wallets that already exist keep their balance; only new ones get the 100 XLM. The funder is the relayer's sponsor account \`GDUF46FC…JPKMJ7\`, which also pays relayer fees. At 100 XLM per wallet its balance (9,548 XLM when checked) covers about 95 wallets, about 85 if 1,000 XLM is kept for fees; \`PASSKEY_FUND_LIMIT_PER_HOUR\` (default 5 per IP) bounds how fast it can drain.

## Tests

\`\`\`text
${tests}
\`\`\`

\`npm run lint\` reports 317 errors repo-wide, the same count as \`master\` in the files this week touched, apart from the new files (0); the existing ones are not fixed here.

## Screenshots

| File | State | Width | Data |
|---|---|---|---|
${shotRows.join('\n')}

The \`real-*\` shots were taken against the upgraded testnet vault with a live alert / a real policy. The others use a mocked Soroban RPC and cover the error states, which need a rejected purchase. The "Coverage starts" line refreshes without a reload; the lock-out banner appeared 58 s after an alert was raised and cleared 60 s after it was lifted (60 s poll).

## Could not be verified

- **Error #19 end to end.** Reaching it needs a payout claim against consensus that predates the policy, which needs a ZK/Noir weather proof on testnet. It is covered by unit tests and a message test only; no screenshot.
- **Live PAGASA signals.** No cyclone was active on 2026-12-21, so the parser ran on archived real bulletins (fixtures) and on the live "no active cyclone" page; the on-chain alert used \`SIMULATE_ALERT\`.
- **Physical biometrics and wallet-kit signing.** The real-UI purchase was signed by a Chrome virtual authenticator holding the saved passkey, through the real relayer. A phone's Face ID / fingerprint prompt and extension-wallet signing (Freighter etc.) were not exercised.
- **Onboarding payment and the balance guard** were not driven in a browser or on-chain (they sit behind identity, farm and plan steps). They are covered by unit tests, type-check and build.
- **Mainnet**, deliberately.

## Notes and deviations

- **Done:** welcome funding raised to 100 testnet XLM on Render (service \`tyfi-yzbn\`, 2026-12-22).
- **Deployer key.** The \`deployer\` account's master key was rotated out after a leak, so deployer-paid transactions are signed with the \`deployer-v2\` key. Before sending, the old key and every key in \`init.cjs\` history were compared with the vault's admin multisig key: no overlap.
- **One red commit.** "claim_payout rejects consensus that predates the waiting period" fails 10 older tests (they buy and settle in the same ledger second); the next three commits fix them. History was not rewritten.
- **Mocked error shots.** The \`4-error-*\` screenshots were taken before the stroops fix and used a test-browser workaround for the BigInt crash; the \`real-5-*\` shots need no workaround.
- **Guardian clear can be re-asserted.** If PAGASA still lists a region, the oracle may set the alert again after a guardian clears it. Documented limitation.

## Deferred

- **Relayer and archived wallets** (proposed, not built): detect archived wallet entries and restore them in a separate, separately capped sponsor step, and extend wallet TTL on every use. See the finding above.
- \`AddFarmModal.tsx\` is not mounted anywhere; the live modal is inline in \`App.tsx\`.
- Per-signal thresholds (only "any TCWS signal 1–5" is implemented).
- WebAuthn error name/message in the passkey-failure analytics event (optional item, not started).
- Frontend lint backlog (317 errors).

## Run it yourself

\`\`\`bash
cd contracts && CARGO_BUILD_JOBS=1 cargo test --workspace
cd functions && npm test
cd frontend && npx vitest run && npm run build
DRY_RUN=1 SIMULATE_ALERT=Eastern_Visayas npm run storm-alerts --prefix functions   # sends nothing (needs ORACLE_SECRET_KEY)
node scripts/month2/week1_rollout.mjs status                                      # read-only
node scripts/month2/report.mjs                                                    # regenerate this file
\`\`\`
`;
fs.writeFileSync(path.join(root, 'month2', 'week1.md'), md);
console.log(`month2/week1.md written: ${log.steps.length} steps, ${shots.length} screenshots`);

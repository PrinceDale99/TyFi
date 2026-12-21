# Month 2 · Week 1: "Approaching Storm" lock-out (Stellar Testnet only)

Branch `month2/week1-storm-lockout`. Nothing here touches mainnet: the oracle module has no mainnet configuration, mainnet-mode vault behaviour is unchanged, and every transaction below is on Stellar Testnet.

## What it does

1. **Region lock-out.** While a storm alert is active for a region, `subscribe` for that region fails with `RegionLockedOut` (#18). Checked before any transfer or write.
2. **Waiting period.** A new policy stores `PolicyActiveFrom = purchase time + waiting period`. `claim_payout` fails with `PolicyInWaitingPeriod` (#19) if the consensus it would pay on was reached before that time. Policies bought before the upgrade have no start time and keep working.
3. **Oracle alert setter.** `functions/oracles/stormAlerts.ts` reads the PAGASA tropical cyclone bulletin and sets or clears region alerts. A failed or unreadable fetch never clears an alert.
4. **Guardian backup.** A 2-of-3 guardian multisig can set or clear an alert and has no power over funds.
5. **App.** The Add Farm screen pauses the buy button with a reason while the region is locked; policy cards show "Coverage starts <date>" in Philippine time; errors #4, #18 and #19 are explained.

## Changes by area

| Area | Files | Notes |
|---|---|---|
| Vault contract | `contracts/typhoon_resilience_vault/src/lib.rs` | errors 18–21 (existing 1–17 untouched), `StormAlert` and `GuardianMultisig` types, new `DataKey` variants appended, `require_guardian_auth`, alert / guardian / waiting-period entry points, `subscribe` and `claim_payout` checks, `ConsensusAt` written by `process_weather_report`. No field added to `Policy`. |
| Contract tests | `src/test_guardian.rs` (20), `src/test_lockout.rs` (37), `test.rs`, `test_security.rs`, `tests/test_multisig_auth.rs` | existing tests keep the waiting period at 0 through a shared helper |
| Oracle | `functions/oracles/{phRegions,pagasaBulletin,stormAlerts}.ts`, `server.ts`, `package.json` | opt-in schedule (`STORM_ALERTS_ENABLED=1`), `DRY_RUN=1`, `SIMULATE_ALERT=<region>` or `none`; `npm run storm-alerts` |
| Oracle tests | `functions/oracles/*.test.ts`, `oracles/fixtures/pagasa/` | 42 tests; the 19 parser tests run on real PAGASA bulletins (signals in force, lifted, no active cyclone) |
| Frontend | `lib/stormLockout.ts`, `lib/stellar.ts`, `hooks/useStormAlert.ts`, `components/CoverageStarts.tsx`, `App.tsx`, `PayoutClaim.tsx`, `FarmerVerification.tsx`, `lib/passkey/errors.ts` | alert re-read every 60 s, no reload needed |
| Rollout | `scripts/month2/{lib,week1_rollout,report}.mjs`, `contracts/deployments/month2-week1-testnet.json`, `contracts/deployments/current.json`, `contracts/DEPLOYMENTS.md` | |

## Testnet evidence

Vault `CARODUWJWUBI5UPKQCAVGT7GXKJN65ZDVEOPSYCWPBGC6F5MYQJXCQZR` · new wasm `63fe875f0ff64f05…` (47,698 bytes) · **rollback wasm hash** `86963c0e16f723d3f26cadac9938f4418405779f3c1a82b614de0a4e8fd47b9b`

Before the upgrade the new build was checked to keep all 47 existing entry points and add 11. After it, read-only checks passed: both Month 1 policies decode unchanged, `get_waiting_period` = 259200, no storm alert, no guardians.

| Step | Signed by | Transaction | Note |
|---|---|---|---|
| Upload vault wasm | deployer account | [`440f3147…a25543`](https://stellar.expert/explorer/testnet/tx/440f3147781a7f528aa892fe4e5bf8c740fe84fa6c9b56297ae77e5cb4a25543) |  |
| Upgrade vault in place | deployer account · admin multisig | [`1cafa1ca…346c96`](https://stellar.expert/explorer/testnet/tx/1cafa1ca2b01d6080a6555d57094c13856f68ee032599ed6ec74bdbd82346c96) | rollback hash recorded |
| Set guardians (2-of-3 test keys) | deployer account · admin multisig | [`688490d0…c9c33b`](https://stellar.expert/explorer/testnet/tx/688490d0989385e3180f4d3d0eab9b6aecfa9692bdbfe3df3d9ce459d9c9c33b) |  |
| Set waiting period to 600 s | deployer account · admin multisig | [`377a4b8b…352a31`](https://stellar.expert/explorer/testnet/tx/377a4b8bee92bfa52c4302ea28981335cebb9011f338e80902cfe21404352a31) |  |
| Verify farmer user_1 | deployer account · admin multisig | [`0f884de6…c98276`](https://stellar.expert/explorer/testnet/tx/0f884de6b37166ef007bbe0324604da9de3b77bb2349bbb8eaa0df87d5c98276) |  |
| Verify farmer user_2 | deployer account · admin multisig | [`7b1d03d1…d83bb9`](https://stellar.expert/explorer/testnet/tx/7b1d03d189ae5dc9519fd16b371591b5e005dda9f08b210a97c79c9174d83bb9) |  |
| Verify farmer user_3 | deployer account · admin multisig | [`fa264619…3b179e`](https://stellar.expert/explorer/testnet/tx/fa264619bd583dbdcb609e37eac0cb73da8ef440b71851e2a51b93b14f3b179e) |  |
| Oracle raises alert (SIMULATE) for Eastern_Visayas | oracle | [`a82de0c8…564764`](https://stellar.expert/explorer/testnet/tx/a82de0c8318f7d2bcd2d371aa4200000bfcf5fbbed1d92a062a540c95d564764) |  |
| Oracle clears alert (SIMULATE=none) | oracle | [`8e9c3c7a…3fc7be`](https://stellar.expert/explorer/testnet/tx/8e9c3c7a1a5a593c331110ae2f645e063af3a2a57bd1fe59ac1c51cdb13fc7be) |  |
| Purchase after clear: user_1 | user_1 | [`74aae8c1…e4bde4`](https://stellar.expert/explorer/testnet/tx/74aae8c1020bc0ef941277475908e8021edf648eabf8c018d6a5cf8ae1e4bde4) | cover starts Dec 21, 2026, 6:36 PM PHT |
| Purchase after clear: user_2 | user_2 | [`c9955865…2b7f23`](https://stellar.expert/explorer/testnet/tx/c995586574bf0dd29d0e08440f4c04899e8c0ce569a7a5c0e90f10e7992b7f23) | cover starts Dec 21, 2026, 6:36 PM PHT |
| Guardians set alert on Bicol_Region (2 of 3) | deployer account · 2 guardians | [`1393d4e4…7facdb`](https://stellar.expert/explorer/testnet/tx/1393d4e438a14e7a9fed87ca0ffcd3b2b2fa33c010fd1d5a56924c65427facdb) |  |
| Guardians clear it (2 of 3) | deployer account · 2 guardians | [`3894811a…3275fc`](https://stellar.expert/explorer/testnet/tx/3894811aab1af5b7cb6c0f4fe1b10ea7fbf3669752b8b8c23cc92ef3c83275fc) |  |

### Purchases during the lock-out

Both attempts happened while the alert was active and were rejected by the vault **at simulation**, so they never became transactions and cost nothing. The evidence is the contract error, recorded in [`month2-week1-testnet.json`](../contracts/deployments/month2-week1-testnet.json). The alert-set, alert-clear and successful purchases above are on Stellar Expert.

| Farmer | Attempt | Result | Note |
|---|---|---|---|
| user_1 (GBF7B4…I7KM) | W1_FARM_1 · Eastern_Visayas | **#18 RegionLockedOut** | rejected at simulation, so no transaction exists |
| user_2 (GACVUJ…RV2J) | W1_FARM_2 · Eastern_Visayas | **#18 RegionLockedOut** | rejected at simulation, so no transaction exists |

## Tests

```text
# Week 1 test output (run 2026-12-21, branch month2/week1-storm-lockout)

$ cd contracts && CARGO_BUILD_JOBS=1 cargo test --workspace
     Running unittests src\lib.rs (smart_wallet_factory)
running 16 tests
test result: ok. 16 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.45s
     Running unittests src\lib.rs (smart_wallet)
running 30 tests
test result: ok. 30 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.14s
     Running unittests src\lib.rs (tyfi_dao)
running 21 tests
test result: ok. 21 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.13s
     Running unittests src\lib.rs (typhoon_resilience_vault)
running 95 tests
test result: ok. 95 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 1.46s
     Running tests\test_admin_multisig.rs (test_admin_multisig)
running 6 tests
test result: ok. 6 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.05s
     Running tests\test_dao_bridge.rs (test_dao_bridge)
running 10 tests
test result: ok. 10 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.22s
     Running tests\test_microloan.rs (test_microloan)
running 8 tests
test result: ok. 8 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.18s
     Running tests\test_multisig_auth.rs (test_multisig_auth)
running 10 tests
test result: ok. 10 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.16s

$ cd functions && npm test
tests 85 | pass 85 | fail 0 | cancelled 0 | skipped 0

$ cd frontend && npx vitest run
Test Files  3 passed (3)
Tests  28 passed (28)
```

`npm run build` in `frontend/` passes. `npm run lint` reports 317 errors repo-wide, the same count as `master` in the files this week touched (new files: 0); the existing ones are not fixed here.

## Screenshots

| File | State | Width | Data |
|---|---|---|---|
| [`1-no-alert-buy-enabled-desktop.png`](screenshots/week1/1-no-alert-buy-enabled-desktop.png) | State 1: no alert, buy enabled | 1280 px desktop | mocked vault RPC |
| [`1-no-alert-buy-enabled-phone390.png`](screenshots/week1/1-no-alert-buy-enabled-phone390.png) | State 1: no alert, buy enabled | 390 px phone | mocked vault RPC |
| [`2-active-alert-button-disabled-desktop.png`](screenshots/week1/2-active-alert-button-disabled-desktop.png) | State 2: active alert, button disabled, paused banner | 1280 px desktop | mocked vault RPC |
| [`2-active-alert-button-disabled-phone390.png`](screenshots/week1/2-active-alert-button-disabled-phone390.png) | State 2: active alert, button disabled, paused banner | 390 px phone | mocked vault RPC |
| [`3-coverage-starts-desktop.png`](screenshots/week1/3-coverage-starts-desktop.png) | State 3: policy card shows "Coverage starts" | 1280 px desktop | mocked vault RPC |
| [`3-coverage-starts-phone390.png`](screenshots/week1/3-coverage-starts-phone390.png) | State 3: policy card shows "Coverage starts" | 390 px phone | mocked vault RPC |
| [`4-error-18-desktop.png`](screenshots/week1/4-error-18-desktop.png) | State 4: error #18 (region locked out) after a rejected purchase | 1280 px desktop | mocked vault RPC |
| [`4-error-18-phone390.png`](screenshots/week1/4-error-18-phone390.png) | State 4: error #18 (region locked out) after a rejected purchase | 390 px phone | mocked vault RPC |
| [`4-error-4-desktop.png`](screenshots/week1/4-error-4-desktop.png) | State 4: error #4 ("waiting for co-op verification") | 1280 px desktop | mocked vault RPC |
| [`4-error-4-phone390.png`](screenshots/week1/4-error-4-phone390.png) | State 4: error #4 ("waiting for co-op verification") | 390 px phone | mocked vault RPC |
| [`real-1-no-alert-desktop.png`](screenshots/week1/real-1-no-alert-desktop.png) | State 1: no alert, buy enabled | 1280 px desktop | real testnet vault |
| [`real-1-no-alert-phone390.png`](screenshots/week1/real-1-no-alert-phone390.png) | State 1: no alert, buy enabled | 390 px phone | real testnet vault |
| [`real-2-active-alert-desktop.png`](screenshots/week1/real-2-active-alert-desktop.png) | State 2: active alert, button disabled, paused banner | 1280 px desktop | real testnet vault |
| [`real-2-active-alert-phone390.png`](screenshots/week1/real-2-active-alert-phone390.png) | State 2: active alert, button disabled, paused banner | 390 px phone | real testnet vault |
| [`real-3-coverage-starts-desktop.png`](screenshots/week1/real-3-coverage-starts-desktop.png) | State 3: policy card shows "Coverage starts" | 1280 px desktop | real testnet vault |
| [`real-3-coverage-starts-phone390.png`](screenshots/week1/real-3-coverage-starts-phone390.png) | State 3: policy card shows "Coverage starts" | 390 px phone | real testnet vault |

The `real-*` shots were taken against the upgraded testnet vault with a live alert / a real policy. The others use a mocked Soroban RPC and cover the error states, which need a rejected purchase. The "Coverage starts" line refreshes without a reload; the lock-out banner appeared 58 s after an alert was raised and cleared 60 s after it was lifted (60 s poll).

## Could not be verified

- **Error #19 end to end.** Reaching it needs a payout claim against consensus that predates the policy, which needs a ZK/Noir weather proof on testnet. It is covered by unit tests and a message test only; no screenshot.
- **Live PAGASA signals.** No cyclone was active on 2026-12-21, so the parser ran on archived real bulletins (fixtures) and on the live "no active cyclone" page; the on-chain alert used `SIMULATE_ALERT`.
- **Passkey sign-in in a browser**, and wallet-kit signing of a real purchase from the UI.
- **Mainnet**, deliberately.

## Notes and deviations

- **Deployer key.** The `deployer` account's master key was rotated out after a leak, so deployer-paid transactions are signed with the `deployer-v2` key. Before sending, the old key and every key in `init.cjs` history were compared with the vault's admin multisig key: no overlap.
- **One red commit.** "claim_payout rejects consensus that predates the waiting period" fails 10 older tests (they buy and settle in the same ledger second); the next three commits fix them. History was not rewritten.
- **Screenshot harness.** To reach the on-chain error path from the Add Farm form, the test browser rounds numbers passed to `BigInt`. That works around the bug below and is not in the app.
- **Guardian clear can be re-asserted.** If PAGASA still lists a region, the oracle may set the alert again after a guardian clears it. Documented limitation.

## Deferred

- **Add Farm fails for most valuations (existing bug).** `App.tsx` passes `expectedHarvestValue × 1.15` to `BigInt(...)`, which throws for non-integers (e.g. 3622.4999…). Needs a rounding decision, since it changes the premium.
- `AddFarmModal.tsx` is not mounted anywhere; the live modal is inline in `App.tsx`.
- Per-signal thresholds (only "any TCWS signal 1–5" is implemented).
- WebAuthn error name/message in the passkey-failure analytics event (optional item, not started).
- Frontend lint backlog (317 errors).

## Run it yourself

```bash
cd contracts && CARGO_BUILD_JOBS=1 cargo test --workspace
cd functions && npm test
cd frontend && npx vitest run && npm run build
DRY_RUN=1 SIMULATE_ALERT=Eastern_Visayas npm run storm-alerts --prefix functions   # sends nothing (needs ORACLE_SECRET_KEY)
node scripts/month2/week1_rollout.mjs status                                      # read-only
node scripts/month2/report.mjs                                                    # regenerate this file
```

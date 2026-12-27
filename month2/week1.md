**Pull request: https://github.com/PrinceDale99/TyFi/pull/13**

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
| Add Farm fix | `frontend/src/lib/stroops.ts` (+ test, 17 cases), `App.tsx` | `expectedHarvestValue × 1.15` is XLM and usually not an integer, so `BigInt()` threw before any transaction was built. It is now converted to whole stroops with `Math.round` (the vault's premium unit, 7 decimals). Tested with 3622.4999, 3622.4999999999995, 114.99999999999999 and others. |
| Onboarding charge fix | `frontend/src/lib/premium.ts` (+ test, 18 cases), `components/FarmerVerification.tsx` | The plan price (whole XLM) was sent to the vault as stroops, so a 173 XLM plan charged 173 stroops; and the same total was charged once per farm. Now the price is split across the farms in whole stroops (shares add up exactly) and the pay button is disabled with a message when the wallet cannot cover it. |
| Rollout | `scripts/month2/{lib,week1_rollout,report}.mjs`, `contracts/deployments/month2-week1-testnet.json`, `contracts/deployments/current.json`, `contracts/DEPLOYMENTS.md` | |

## Testnet evidence

Waiting period set to 600 s (10 min) on testnet for demos; the contract default and intended setting is 72 h (259,200 s).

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
| Restore archived passkey wallet: instance | user_3 | [`c7bfdaa3…72a34a`](https://stellar.expert/explorer/testnet/tx/c7bfdaa3451ca69016c8c62f519d06cca855cfc55820149ecffb8d89ea72a34a) | see finding below |
| Restore archived passkey wallet: wasm | user_3 | [`4dd9b088…3b9d78`](https://stellar.expert/explorer/testnet/tx/4dd9b08805ea05b5189cbc57dd7a6299ce5f9b3321ae6662ccd2af26a13b9d78) | see finding below |
| **Add Farm through the real UI** (0.1 ha, 253 XLM premium) | passkey wallet via relayer | [`337ba598…bd3b64`](https://stellar.expert/explorer/testnet/tx/337ba5982835f1c757400ea87db4abe2f29661c6b5e12bfde69cd2e2dfbd3b64) | farm FARM_8832, premium 253 XLM, cover starts Dec 21, 2026, 6:52 PM PHT |
| Guardians set alert on Bicol_Region (2 of 3) | deployer account · 2 guardians | [`1393d4e4…7facdb`](https://stellar.expert/explorer/testnet/tx/1393d4e438a14e7a9fed87ca0ffcd3b2b2fa33c010fd1d5a56924c65427facdb) |  |
| Guardians clear it (2 of 3) | deployer account · 2 guardians | [`3894811a…3275fc`](https://stellar.expert/explorer/testnet/tx/3894811aab1af5b7cb6c0f4fe1b10ea7fbf3669752b8b8c23cc92ef3c83275fc) |  |

### Purchases during the lock-out

Both attempts happened while the alert was active and were rejected by the vault **at simulation**, so they never became transactions and cost nothing. The evidence is the contract error, recorded in [`month2-week1-testnet.json`](../contracts/deployments/month2-week1-testnet.json). The alert-set, alert-clear and successful purchases above are on Stellar Expert.

| Farmer | Attempt | Result | Note |
|---|---|---|---|
| user_1 (GBF7B4…I7KM) | W1_FARM_1 · Eastern_Visayas | **#18 RegionLockedOut** | rejected at simulation, so no transaction exists |
| user_2 (GACVUJ…RV2J) | W1_FARM_2 · Eastern_Visayas | **#18 RegionLockedOut** | rejected at simulation, so no transaction exists |

## Finding: unused passkey wallets get archived

Reaching the real-UI run took one extra step. The passkey wallet from week 4 had not been used for weeks and its ledger entries had expired (lifetime 0). Its first purchase had to pay a one-time restore of the wallet instance and wasm, and the relayer refused it: `Fee 115715410 stroops exceeds the sponsor limit of 50000000` (the sponsor cap is 5 XLM). The same `subscribe` costs 0.075 XLM for an ordinary account, 11.65 XLM from the archived wallet, and 0.27 XLM once restored. I restored both entries myself (the two `restore` transactions above), after which the UI purchase went through.

**Any returning Month 1 tester will hit this.** Count, read-only at ledger 6365234: of the **8 passkey wallets recorded in this repo's deployment logs, 7 are archived and 1 is live** (and the live one is the wallet restored here). That counts only wallets in `contracts/deployments/` and `scripts/week4/.state/`; real users' wallets cannot be enumerated from the repo, so the true number is unknown.

Proposed fix (not built): the relayer detects archived wallet entries and restores them (`RestoreFootprint`) in a separate sponsor step with its own cap, and extends the wallet's TTL whenever the wallet is used.

## Onboarding charge: what it costs now

Computed from the code and the live relayer config (`welcomeFundingXlm: 5`); the guard and the split are unit-tested, but the onboarding payment itself was **not** run on-chain or in a browser. Price = 10% of harvest value minus the 45% demo subsidy; the vault's testnet subsidy then pays half of that.

| Farm | Plan | Price shown | Wallet pays |
|---|---|---|---|
| 1.5 ha rice, valued 3,150 XLM | full | 173 XLM | ~86.5 XLM |
| same | 4 parts | 43 XLM | ~21.5 XLM |
| 0.1 ha rice, valued 220 XLM | full | 12 XLM | ~6 XLM |

A new testnet passkey wallet used to start with 5 XLM, so most plans exceeded it. Two things follow: the **balance guard** (button disabled, message states the shortfall; an unknown balance never blocks) and a **deployment change that is not in this PR**: `PASSKEY_WELCOME_XLM` (allowed range 0–100) was raised to 100 on the Render service `tyfi-yzbn` (checked: `/api/passkey/config` reports `welcomeFundingXlm: 100`). Wallets that already exist keep their balance; only new ones get the 100 XLM. The funder is the relayer's sponsor account `GDUF46FC…JPKMJ7`, which also pays relayer fees. At 100 XLM per wallet its balance (9,548 XLM when checked) covers about 95 wallets, about 85 if 1,000 XLM is kept for fees; `PASSKEY_FUND_LIMIT_PER_HOUR` (default 5 per IP) bounds how fast it can drain.

## Tests

```text
# Week 1 full test run (2026-12-21, branch month2/week1-storm-lockout)

$ cd contracts && CARGO_BUILD_JOBS=1 cargo test --workspace
     Running unittests src\lib.rs (smart_wallet_factory)
running 16 tests
test result: ok. 16 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.43s
     Running unittests src\lib.rs (smart_wallet)
running 30 tests
test result: ok. 30 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.13s
     Running unittests src\lib.rs (tyfi_dao)
running 21 tests
test result: ok. 21 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.10s
     Running unittests src\lib.rs (typhoon_resilience_vault)
running 95 tests
test result: ok. 95 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 1.54s
     Running tests\helpers.rs (helpers)
test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
     Running tests\test_admin_multisig.rs (test_admin_multisig)
running 6 tests
test result: ok. 6 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.05s
     Running tests\test_dao_bridge.rs (test_dao_bridge)
running 10 tests
test result: ok. 10 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.20s
     Running tests\test_microloan.rs (test_microloan)
running 8 tests
test result: ok. 8 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.19s
     Running tests\test_multisig_auth.rs (test_multisig_auth)
running 10 tests
test result: ok. 10 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.15s
   Doc-tests smart_wallet_factory
test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
   Doc-tests smart_wallet
test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
   Doc-tests tyfi_dao
test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
   Doc-tests typhoon_resilience_vault
test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s

$ cd functions && npm test
✔ page: the live "No Active Tropical Cyclone" page means none (47.6308ms)
✔ page: an active page yields one cyclone with its bulletin PDF (19.4788ms)
✔ page: unreadable HTML is unreadable, never "none" (1.6893ms)
✔ page: a PDF link to a non-PAGASA host is ignored (54.5418ms)
✔ bulletin 2 (TCWS #1): Visayas, Caraga and Northern Mindanao regions (268.557ms)
✔ bulletin 24 (Palawan only): MIMAROPA, and not the towns Quezon / Rizal / Roxas (99.5892ms)
✔ bulletin 29F (final): all signals lifted, and rainfall provinces are not read (52.5763ms)
✔ a bulletin without a TCWS section is indeterminate (0.3269ms)
✔ a TCWS section that names nothing and does not say lifted is indeterminate (0.815ms)
✔ a TCWS section without an end marker is indeterminate (could be truncated) (0.3621ms)
✔ "No Tropical Cyclone Wind Signal" counts as lifted (0.359ms)
✔ matchRegions: longest name wins and neighbours do not leak (0.6641ms)
✔ matchRegions: whole words only, case-insensitive, bodies of water ignored (0.3581ms)
✔ matchRegions: parenthesised municipalities are ignored, including nested (0.1245ms)
✔ matchRegions: macro areas in the table header match nothing (0.0886ms)
✔ fetch: no active cyclone (18.1252ms)
✔ fetch: active cyclone with signals (106.6499ms)
✔ fetch: page request failure is unreadable, not "none" (0.3959ms)
✔ fetch: PDF failure leaves that cyclone indeterminate (27.5565ms)
✔ no active cyclone is authoritative with nothing to set (71.2331ms)
✔ Odette bulletin 2 sets four regions under ODETTE (292.1342ms)
✔ Odette final bulletin lifts everything and is authoritative (70.4919ms)
✔ an unreadable page or an indeterminate bulletin is not authoritative (0.3684ms)
✔ one indeterminate cyclone makes the whole run non-authoritative but still sets the readable one (0.3075ms)
✔ plan: sets an alert for a signalled region with the standard TTL (0.7262ms)
✔ plan: skips when an equal or later alert exists (0.4057ms)
✔ plan: refreshes an alert that is about to run out (0.3242ms)
✔ plan: clears our own alert for a region PAGASA no longer lists (authoritative) (0.2526ms)
✔ plan: never clears when the status is not authoritative (0.5227ms)
✔ plan: never clears an alert someone else set (guardian, other oracle) (0.2748ms)
✔ plan: a still-listed region is not cleared while others are (0.189ms)
✔ plan is idempotent: replanning after applying the actions does nothing (0.2968ms)
✔ simulate: region names are normalised to vault symbols, others untouched (0.254ms)
✔ simulate: "none" is an authoritative no-cyclone status (0.0743ms)
✔ run: DRY_RUN logs the intended calls and sends nothing (0.9261ms)
✔ run: SIMULATE_ALERT sets the region without reading PAGASA (0.2632ms)
✔ run: SIMULATE_ALERT=none clears alerts this oracle set (0.2316ms)
✔ run: a failed fetch NEVER clears an existing alert (0.2458ms)
✔ run: an explicit no-active-cyclone page clears our alert (0.2068ms)
✔ run: running twice sends transactions only the first time (0.3351ms)
✔ run: one failing transaction does not stop the others and is reported (0.3052ms)
✔ run: Open-Meteo is only a log line and a failure does not block the alert (0.237ms)
✔ parseKeyId accepts base64url credential ids (3.0933ms)
✔ parseKeyId rejects empty, oversized and non-base64url values (6.9734ms)
✔ parsePublicKey accepts real P-256 keys as base64url and hex (2.9387ms)
✔ parsePublicKey rejects compressed points and points off the curve (0.9474ms)
✔ codes are long, prefixed and unguessable (3.951ms)
✔ full pairing flow: claim once, approve, new device learns the wallet (27.2035ms)
✔ status needs the private claim token; other wallets cannot resolve (0.9681ms)
✔ codes expire, and a new code cancels the old one (1.992ms)
✔ accepts an allowlisted invocation authorized by a smart wallet (7.1062ms)
✔ rejects contracts that are not allowlisted (1.867ms)
✔ rejects the factory on the generic endpoint (deployments use /deploy) (0.6803ms)
✔ rejects source-account credentials that the sponsor signature would satisfy (0.497ms)
✔ rejects the sponsor as an explicit authorizer (0.5944ms)
✔ rejects classic G-account authorizers (1.8445ms)
✔ requires at least one authorization entry (0.4525ms)
✔ rejects non-invoke host functions such as contract uploads (0.3448ms)
✔ decodeInvocation rejects malformed payloads and too many entries (2.2606ms)
✔ decodeInvocation round-trips valid XDR (1.5344ms)
✔ allows a wallet to manage its own passkeys when it is the only authorizer (1.3536ms)
✔ rejects self-admin calls authorized by another wallet, and other self-calls (1.1082ms)
✔ challenges are single-use, wallet-bound and expire (4.5717ms)
✔ session tokens verify, expire and resist tampering (3.5369ms)
✔ describes common devices (2.1648ms)
✔ handles missing or hostile user agents (0.7614ms)
✔ accepts a genuine biometric assertion (7.3593ms)
✔ rejects a signature from a different passkey (4.1062ms)
✔ rejects a replayed assertion for another challenge (1.7199ms)
✔ rejects assertions without user verification, wrong site, wrong origin or wrong type (3.3897ms)
✔ rejects tampered authenticator data (2.1611ms)
✔ proves a reading with the Noir circuit in the verifier's format (7396.1176ms)
✔ a reading below the claimed band has no proof (96.5151ms)
✔ symbolToField fits the BN254 scalar field and is deterministic (1.9614ms)
✔ g2Bytes puts the imaginary component first (0.455ms)
✔ a signed reading above the floor proves and verifies (3092.9867ms)
✔ the raw proof verifies off-chain and fails with a tampered signal (1946.8127ms)
✔ a reading below the floor cannot be proven (224.1923ms)
✔ a reading signed by a different key cannot be proven against the registered hash (204.3202ms)
✔ loadOracleZkKey rejects malformed secrets (0.5464ms)
✔ windFloorFor picks the highest band the reading clears (1.6891ms)
✔ toSymbol matches the frontend sanitizeSymbol rule (0.43ms)
✔ parseWeatherTrigger accepts a valid reading and derives the floor (1.7873ms)
✔ parseWeatherTrigger rejects bad input (0.5305ms)
✔ proofToScVal encodes the Groth16Proof struct as a sorted a/b/c map (4.6678ms)
ℹ tests 85
ℹ suites 0
ℹ pass 85
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 10161.4251

$ cd frontend && npx vitest run
✓ src/lib/stroops.test.ts (17 tests) 6ms
✓ src/lib/stormLockout.test.ts (15 tests) 32ms
✓ src/lib/premium.test.ts (18 tests) 34ms
✓ src/lib/demoMode.test.ts (3 tests) 7ms
✓ src/lib/passkey/passkey.test.ts (10 tests) 71ms
Test Files  5 passed (5)
Tests  63 passed (63)

$ cd frontend && npm run build
✓ built in 2.86s
PWA v1.3.0
precache  11 entries (2343.07 KiB)
```

`npm run lint` reports 317 errors repo-wide, the same count as `master` in the files this week touched, apart from the new files (0); the existing ones are not fixed here.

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
| [`real-5-add-farm-card-desktop.png`](screenshots/week1/real-5-add-farm-card-desktop.png) | New policy card: "Coverage starts" (the older farm has no start time, so no line) | 1280 px desktop | real testnet vault |
| [`real-5-add-farm-card-phone390.png`](screenshots/week1/real-5-add-farm-card-phone390.png) | New policy card: "Coverage starts" (the older farm has no start time, so no line) | 390 px phone | real testnet vault |
| [`real-5-add-farm-form-desktop.png`](screenshots/week1/real-5-add-farm-form-desktop.png) | Real Add Farm form: 0.1 ha, valued at 220 XLM | 1280 px desktop | real testnet vault |
| [`real-5-add-farm-result-desktop.png`](screenshots/week1/real-5-add-farm-result-desktop.png) | Real Add Farm: "Stellar ledger transaction confirmed!" | 1280 px desktop | real testnet vault |

The `real-*` shots were taken against the upgraded testnet vault with a live alert / a real policy. The others use a mocked Soroban RPC and cover the error states, which need a rejected purchase. The "Coverage starts" line refreshes without a reload; the lock-out banner appeared 58 s after an alert was raised and cleared 60 s after it was lifted (60 s poll).

## Could not be verified

- **Error #19 end to end.** Reaching it needs a payout claim against consensus that predates the policy, which needs a ZK/Noir weather proof on testnet. It is covered by unit tests and a message test only; no screenshot.
- **Live PAGASA signals.** No cyclone was active on 2026-12-21, so the parser ran on archived real bulletins (fixtures) and on the live "no active cyclone" page; the on-chain alert used `SIMULATE_ALERT`.
- **Physical biometrics and wallet-kit signing.** The real-UI purchase was signed by a Chrome virtual authenticator holding the saved passkey, through the real relayer. A phone's Face ID / fingerprint prompt and extension-wallet signing (Freighter etc.) were not exercised.
- **Onboarding payment and the balance guard** were not driven in a browser or on-chain (they sit behind identity, farm and plan steps). They are covered by unit tests, type-check and build.
- **Mainnet**, deliberately.

## Notes and deviations

- **Done:** welcome funding raised to 100 testnet XLM on Render (service `tyfi-yzbn`, 2026-12-22).
- **Deployer key.** The `deployer` account's master key was rotated out after a leak, so deployer-paid transactions are signed with the `deployer-v2` key. Before sending, the old key and every key in `init.cjs` history were compared with the vault's admin multisig key: no overlap.
- **One red commit.** "claim_payout rejects consensus that predates the waiting period" fails 10 older tests (they buy and settle in the same ledger second); the next three commits fix them. History was not rewritten.
- **Mocked error shots.** The `4-error-*` screenshots were taken before the stroops fix and used a test-browser workaround for the BigInt crash; the `real-5-*` shots need no workaround.
- **Guardian clear can be re-asserted.** If PAGASA still lists a region, the oracle may set the alert again after a guardian clears it. Documented limitation.

## Deferred

- **Relayer and archived wallets** (proposed, not built): detect archived wallet entries and restore them in a separate, separately capped sponsor step, and extend wallet TTL on every use. See the finding above.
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

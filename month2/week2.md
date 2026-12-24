# Month 2 · Week 2: payout circuit breaker (Stellar Testnet only)

Goal: a single bad oracle report must not be able to drain the vault. Nothing here is deployed to mainnet. All amounts are testnet XLM, which has no value.

## What it does

1. **Every payout is held first.** When consensus is reached, by a plain, Groth16 or Noir report, claims stay blocked for a dispute window (error #22). This applies to the mainnet-mode code path too, which is the one intended change there.
2. **It opens by itself.** The vault compares timestamps when someone claims. No keeper or cron job is needed.
3. **Two of three guardians can cancel during the window.** Claims then fail with #23. The guardians cannot move funds, change an amount or redirect a payout, and have no power once the window ends.
4. **An oracle can report the storm again after a cancel.** The new report gets its own full window, and nothing from the cancelled one counts.

**The window on testnet is 600 s (10 minutes), a demo value. The contract default is 24 h**, with bounds of 60 s to 7 days. The admin multisig sets it, and the signature covers the value. The DAO control for it is **built and tested but not live**: the deployed testnet DAO is not upgradable and was not redeployed this week.

## Bug found this week: new policies could claim old storms

**What was wrong.** A policy bought in December could be paid for a storm reported in October. `claim_payout` compares the time cover starts with the time of the report. Reports from before the Week 1 upgrade have no stored time, and the code skipped the comparison when either time was missing. Those reports also have no hold, so the circuit breaker did not stop them either.

**How it was found.** The project owner simulated `claim_payout` on the live vault for `user_1` / `W1_FARM_1`, a policy bought on 2026-12-21, against `ODETTE_2026` and `KRISTINE_2026`, both reported on 2026-10-24. Both simulations succeeded. The unit tests had missed it: `legacy_consensus_without_consensus_at_still_pays` asserted this behaviour as correct, and the review of the hold logic did not question it.

**Exposure.** The waiting period added on 2026-12-21 was meant to stop this, and the gap in it was live on testnet until the fix on 2026-12-24. (Month 1 code had no such check at all.) Three active policies were exposed: the two demo policies and `FARM_8832`, bought through the real Add Farm form, with 3,162.5 XLM of cover. Only testnet XLM was at risk, so no real funds were involved. No claim was made this way: all three policies are still active. There is no active mainnet deployment.

**The fix.** `subscribe` always stores when cover starts, and every report since Week 1 stores its time. So a policy with a start time and a report without one can only mean the report is older, and the claim is refused with #19. Month 1 policies have no start time and can still claim old storms, as before.

`is_claimable` knows only the storm and region, so it stays true for old storms. The app therefore simulates the farmer's own claim before offering the button, and shows the reason when the vault would refuse.

The same four claims, simulated on the live vault before and after. They were never sent. After the fix, `FARM_8832` is refused with #19 for both storms too.

| Policy | Storm | Before the fix | After the fix |
|---|---|---|---|
| user_1 / W1_FARM_1 | ODETTE_2026 | would pay 212.5 XLM | **#19 PolicyInWaitingPeriod** |
| user_1 / W1_FARM_1 | KRISTINE_2026 | would pay 212.5 XLM | **#19 PolicyInWaitingPeriod** |
| user_2 / W1_FARM_2 | ODETTE_2026 | would pay 212.5 XLM | **#19 PolicyInWaitingPeriod** |
| user_2 / W1_FARM_2 | KRISTINE_2026 | would pay 212.5 XLM | **#19 PolicyInWaitingPeriod** |

## Testnet evidence

Vault `CARODUWJWUBI5UPKQCAVGT7GXKJN65ZDVEOPSYCWPBGC6F5MYQJXCQZR` · live wasm `662d97905d54d3b225e6b287fa280985c275c179eee4004ff88d95c8cb199ab4` (53,200 bytes)

| Step | Transaction | Note |
|---|---|---|
| Upload the circuit breaker | [`89d4f86b…2c5942`](https://stellar.expert/explorer/testnet/tx/89d4f86b21794300ae8031be8617ea6bcaea44c975d930d9e7c957d31b2c5942) | build `e8b3a620…55c189` |
| Upgrade the vault | [`5846d77d…fdf6cc`](https://stellar.expert/explorer/testnet/tx/5846d77d0b1b5bfef55ae45389415125477d070cccd30beb260085e1d2fdf6cc) | from the Week 1 build `63fe875f…395ca8` |
| Set the dispute window to 600 s | [`f2ae2fda…a5676e`](https://stellar.expert/explorer/testnet/tx/f2ae2fdaac726f9f71b8bcbb1ef1bb99fa9418db5825dda706862bac1fa5676e) | admin multisig, value-bound signature |
| Upload the old-storm fix | [`cee4155f…dacf45`](https://stellar.expert/explorer/testnet/tx/cee4155f0ccd6a17cc8539180fa47ebda6ab72f51173307a942431e57bdacf45) | build `662d9790…199ab4` |
| Upgrade the vault | [`1304ecc2…12260c`](https://stellar.expert/explorer/testnet/tx/1304ecc2ea699fe034ab971cc586697184679e986e0cb9b42a1fdf0cb712260c) | from `e8b3a620…55c189` |

After each upgrade the vault was compared with a baseline read just before it. For the fix, 16 of 16 checks passed: the Month 1 and demo policies, guardians, waiting period, quorum, payout bands, dispute window (600 s), guardian nonce (2) and vault balance (78,650.1250002 XLM) are unchanged. Every value is in [`month2-week2-testnet.json`](../contracts/deployments/month2-week2-testnet.json).

**Rollback:** the only allowed target is `e8b3a620bca49f4670fac835f674d78273566fb29842310e67268c4c8955c189`. Older builds ignore holds, so a report the guardians cancelled would become claimable again.

**Not run yet:** a held payout released and claimed on testnet, and one cancelled by the guardians.

## Known limits

- **A cancel does not stop the oracle.** In a real incident the admin must also deactivate it with `set_oracle(oracle, false)`.
- **A new report counts from its own time.** Cover bought after a cancelled report can qualify for the new one if its waiting period has ended by then. The region storm alert, which blocks new cover, is the protection against that.
- **The weather-trigger endpoint is a public testnet sandbox.** Anyone can submit a report through it, and the vault accepts a single report (quorum 1), which is a testnet setting. **Access control and a rate limit are required before mainnet.** Neither is built.

## Tests

**The `functions` suite is not reliable on the development machine when memory is low.** Three of the seven runs below failed. Each time the Groth16 proof test (`zk/prover.test.ts`) ran out of memory, on code that did not change between runs; every other test passed.

- With all test files at once: 1 failed, 3 passed. In the failed run the whole proof file crashed, so its tests did not run.
- One file at a time, which is now how `npm test` runs: 2 failed, 1 passed, while another program was using about 4 GB.

No test is skipped. All runs are below, including the failed ones. The proof code was not changed this week.

```text
# Week 2 test runs (2026-12-24, branch month2/week2-circuit-breaker)

$ cd contracts && CARGO_BUILD_JOBS=1 cargo test --workspace
     Running unittests src\lib.rs (smart_wallet_factory)
running 16 tests
test result: ok. 16 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.88s
     Running unittests src\lib.rs (smart_wallet)
running 30 tests
test result: ok. 30 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.24s
     Running unittests src\lib.rs (tyfi_dao)
running 24 tests
test result: ok. 24 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.30s
     Running unittests src\lib.rs (typhoon_resilience_vault)
running 129 tests
test result: ok. 129 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 4.86s
     Running tests\helpers.rs (helpers)
test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
     Running tests\test_admin_multisig.rs (test_admin_multisig)
running 6 tests
test result: ok. 6 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.09s
     Running tests\test_dao_bridge.rs (test_dao_bridge)
running 12 tests
test result: ok. 12 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.38s
     Running tests\test_microloan.rs (test_microloan)
running 8 tests
test result: ok. 8 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.39s
     Running tests\test_multisig_auth.rs (test_multisig_auth)
running 10 tests
test result: ok. 10 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.38s
   Doc-tests smart_wallet_factory
test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
   Doc-tests smart_wallet
test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
   Doc-tests tyfi_dao
test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
   Doc-tests typhoon_resilience_vault
test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
total: 235 passed, 0 failed

$ cd functions && npm test   # all test files at once: FAILED, out of memory
✔ proves a reading with the Noir circuit in the verifier's format (14696.5799ms)
Could not allocate 2147418112 bytes. This may cause severe instability. Trying with 1073709056 bytes
✖ zk\prover.test.ts (11377.2765ms)
ℹ tests 81
ℹ pass 80
ℹ fail 1
ℹ skipped 0

$ npm test   # same setup, rerun 1 of 3
✔ proves a reading with the Noir circuit in the verifier's format (13639.5534ms)
✔ a signed reading above the floor proves and verifies (5781.8367ms)
Could not allocate 2147418112 bytes. This may cause severe instability. Trying with 1073709056 bytes
Could not allocate 1073676288 bytes. This may cause severe instability. Trying with 536838144 bytes
Could not allocate 536805376 bytes. This may cause severe instability. Trying with 268402688 bytes
✔ the raw proof verifies off-chain and fails with a tampered signal (4352.6348ms)
ℹ tests 85
ℹ pass 85
ℹ fail 0
ℹ skipped 0

$ npm test   # same setup, rerun 2 of 3
✔ proves a reading with the Noir circuit in the verifier's format (13305.1968ms)
✔ a signed reading above the floor proves and verifies (5290.6654ms)
Could not allocate 2147418112 bytes. This may cause severe instability. Trying with 1073709056 bytes
Could not allocate 1073676288 bytes. This may cause severe instability. Trying with 536838144 bytes
✔ the raw proof verifies off-chain and fails with a tampered signal (4199.7657ms)
ℹ tests 85
ℹ pass 85
ℹ fail 0
ℹ skipped 0

$ npm test   # same setup, rerun 3 of 3
✔ proves a reading with the Noir circuit in the verifier's format (13154.7553ms)
✔ a signed reading above the floor proves and verifies (5124.6204ms)
Could not allocate 2147418112 bytes. This may cause severe instability. Trying with 1073709056 bytes
Could not allocate 1073676288 bytes. This may cause severe instability. Trying with 536838144 bytes
✔ the raw proof verifies off-chain and fails with a tampered signal (4219.2591ms)
ℹ tests 85
ℹ pass 85
ℹ fail 0
ℹ skipped 0

$ npm test   # from here on one file at a time: FAILED, out of memory
✔ proves a reading with the Noir circuit in the verifier's format (6690.8924ms)
✔ a signed reading above the floor proves and verifies (3082.7686ms)
Could not allocate 2147418112 bytes. This may cause severe instability. Trying with 1073709056 bytes
✖ the raw proof verifies off-chain and fails with a tampered signal (1932.7053ms)
ℹ tests 85
ℹ pass 84
ℹ fail 1
ℹ skipped 0
DataCloneError: Data cannot be cloned, out of memory.

$ npm test   # one file at a time, second run
✔ proves a reading with the Noir circuit in the verifier's format (6224.2346ms)
✔ a signed reading above the floor proves and verifies (3078.5812ms)
Could not allocate 2147418112 bytes. This may cause severe instability. Trying with 1073709056 bytes
✔ the raw proof verifies off-chain and fails with a tampered signal (2285.7575ms)
ℹ tests 85
ℹ pass 85
ℹ fail 0
ℹ skipped 0

$ npm test   # one file at a time, third run: FAILED, out of memory
✔ proves a reading with the Noir circuit in the verifier's format (6567.0776ms)
✔ a signed reading above the floor proves and verifies (2861.3295ms)
Could not allocate 2147418112 bytes. This may cause severe instability. Trying with 1073709056 bytes
✖ the raw proof verifies off-chain and fails with a tampered signal (1906.9487ms)
ℹ tests 85
ℹ pass 84
ℹ fail 1
ℹ skipped 0
DataCloneError: Data cannot be cloned, out of memory.
$ node --test scripts/month2/lib.test.mjs
✔ guardian_cancel_hold message matches the shared vector (32.6456ms)
✔ set_dispute_window message matches the shared vector (4.951ms)
✔ changing any argument or the nonce changes the message (0.7123ms)
ℹ tests 3
ℹ pass 3
ℹ fail 0

$ cd frontend && npx vitest run && npm run build
 ✓ src/lib/stroops.test.ts (17 tests) 11ms
 ✓ src/lib/stormLockout.test.ts (15 tests) 48ms
 ✓ src/lib/premium.test.ts (18 tests) 55ms
 ✓ src/lib/demoMode.test.ts (3 tests) 12ms
 ✓ src/lib/passkey/passkey.test.ts (10 tests) 110ms
 ✓ src/lib/payoutHold.test.ts (21 tests) 41ms
 ✓ src/lib/claimEligibility.test.ts (6 tests) 46ms
 Test Files  7 passed (7)
      Tests  90 passed (90)
✓ built in 3.15s
```

## Run it yourself

```bash
cd contracts && CARGO_BUILD_JOBS=1 cargo test --workspace
cd functions && npm test
cd frontend && npx vitest run && npm run build
node --test scripts/month2/lib.test.mjs
node scripts/month2/week2_rollout.mjs old-storms   # read-only
node scripts/month2/week2_report.mjs               # regenerate this file
```

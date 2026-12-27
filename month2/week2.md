# Month 2 · Week 2: payout circuit breaker (Stellar Testnet only)

Goal: a single bad oracle report must not be able to drain the vault. Nothing here is deployed to mainnet. All amounts are testnet XLM, which has no value.

## What it does

1. **Every payout is held first.** When consensus is reached, by a plain, Groth16 or Noir report, claims stay blocked for a dispute window (error #22). This applies to the mainnet-mode code path too, which is the one intended change there.
2. **It opens by itself.** The vault compares timestamps when someone claims. No keeper or cron job is needed.
3. **Two of three guardians can cancel during the window.** Claims then fail with #23. The guardians cannot move funds, change an amount or redirect a payout, and have no power once the window ends.
4. **An oracle can report the storm again after a cancel.** The new report gets its own full window, and nothing from the cancelled one counts.

**The window on testnet is 600 s (10 minutes), a demo value. The contract default is 24 h**, with bounds of 60 s to 7 days. The admin multisig sets it, and the signature covers the value. The DAO can change it too, since a new DAO was deployed and linked on 2026-12-27 (see [DEPLOYMENTS.md](../contracts/DEPLOYMENTS.md)). No vote has changed it yet.

## Bug found this week: new policies could claim old storms

**What was wrong.** A policy bought in December could be paid for a storm reported in October. `claim_payout` compares the time cover starts with the time of the report. Reports from before the Week 1 upgrade have no stored time, and the code skipped the comparison when either time was missing. Those reports also have no hold, so the circuit breaker did not stop them either.

**How it was found.** The project owner simulated `claim_payout` on the live vault for `user_1` / `W1_FARM_1`, a policy bought on 2026-12-21, against `ODETTE_2026` and `KRISTINE_2026`, both reported on 2026-10-24. Both simulations succeeded. The unit tests had missed it: `legacy_consensus_without_consensus_at_still_pays` asserted this behaviour as correct, and the review of the hold logic did not question it.

**Exposure.** The waiting period added on 2026-12-21 was meant to stop this, and the gap in it was live on testnet until the fix on 2026-12-24. (Month 1 code had no such check at all.) Three active policies were exposed: the two demo policies and `FARM_8832`, bought through the real Add Farm form, with 3,162.5 XLM of cover. Only testnet XLM was at risk, so no real funds were involved. No claim was made this way: all three policies were still active after the fix. There is no active mainnet deployment.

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

## Scenarios on testnet (2026-12-25)

Each scenario used its own random typhoon id, kept private until the run ended: `W2A_669705be11e59713` (A) and `W2B_45405a0fb535217b` (B). Each policy covers 250 XLM.

- **A, a real storm:** the payout is held, opens by itself and is paid.
- **B, a false report:** two guardians cancel it, the oracle reports again with the right damage, and only the right amount is paid.

| Step | Sent by | Transaction | Ledger time | Result |
|---|---|---|---|---|
| A: report, 80% damage | `tyfi_zk_oracle` | [`c8d6142d…46c0f9`](https://stellar.expert/explorer/testnet/tx/c8d6142d6139fa26db69b7512ed1ef1937ffdff8fec84630835308a8cd46c0f9) | 09:43:09 UTC | held |
| A: claim | `user_1` | [`ec306384…056a7f`](https://stellar.expert/explorer/testnet/tx/ec30638433d429a1c4410d152f9c1664dde497d2742c15344b5f467817056a7f) | 14:30:59 UTC | **200 XLM paid** |
| B: false report, 100% damage | `tyfi_zk_oracle` | [`73358902…8fc352`](https://stellar.expert/explorer/testnet/tx/73358902c1952605f8bc51247dbd618708e424681189e59b45dee473f48fc352) | 14:31:19 UTC | held |
| B: guardian cancel | `deployer` | [`572f0390…b21e8d`](https://stellar.expert/explorer/testnet/tx/572f0390f5633ba1e811f7704538f223312008f668d15ad7e95747c064b21e8d) | 14:31:34 UTC | cancelled, signed by `w1_guardian_1` and `w1_guardian_2` |
| B: clean report, 40% damage | `tyfi_zk_oracle` | [`3936076c…0a034e`](https://stellar.expert/explorer/testnet/tx/3936076c0f0ffea67a7dbaa267d8127583bbc23cdc884560095c2214d20a034e) | 14:31:49 UTC | held again, new window |
| B: claim | `user_2` | [`1ac271eb…c1f3af`](https://stellar.expert/explorer/testnet/tx/1ac271eb6e47d6d35d2cfd9e28c1b25747f2f220be730006e268b4f168c1f3af) | 14:41:59 UTC | **100 XLM paid** |

| Hold | Created | Release time | Ended by |
|---|---|---|---|
| A | 09:43:09 UTC | 09:53:09 UTC | claim at 14:30:59 UTC |
| B, false report | 14:31:19 UTC | 14:41:19 UTC | cancel at 14:31:34 UTC |
| B, clean report | 14:31:49 UTC | 14:41:49 UTC | claim at 14:41:59 UTC |

Nobody called `finalize_hold`: both paid holds opened because the ledger time passed. A was claimed hours after its release because the run was interrupted while waiting. The script checked the chain, resumed, and sent nothing twice.

Claims refused in simulation. They were never sent, so they have no transaction hash:

| Claim | Policy | Vault answer |
|---|---|---|
| unreported storm, A | W1_FARM_1 | **#9 NoConsensus** |
| unreported storm, B | W1_FARM_2 | **#9 NoConsensus** |
| A, during the hold | W1_FARM_1 | **#22 PayoutHeld** |
| B, false report held | W1_FARM_2 | **#22 PayoutHeld** |
| B, after the cancel | W1_FARM_2 | **#23 PayoutCancelled** |
| B, clean report held | W1_FARM_2 | **#22 PayoutHeld** |

The cancel moved no funds and did not touch the policy:

| | Before the cancel | After the cancel |
|---|---|---|
| Vault balance | 78,450.1250002 XLM | 78,450.1250002 XLM |
| `user_2` balance | 19,977.4330359 XLM | 19,977.4330359 XLM |
| `W1_FARM_2` active | true | true |
| `W1_FARM_2` cover | 250 XLM | 250 XLM |
| Guardian nonce | 2 | 3 |

**Final vault balance: 78,350.1250002 XLM**, which is 78,650.1250002 XLM minus the two payouts.

### Screenshots

These are **partly mocked**, so their file names start with `mocked-` and each image carries a yellow label. The app takes a storm's name and damage from public weather feeds, and no real storm has these ids, so the weather was replaced to match each report. The farm entry shown was seeded too. The policy check, hold, countdown, cancellation and claim status come from the live vault. The "paid" picture is mocked further: the app keeps that state only in the claimant's own browser, so it was seeded with the amount paid on-chain. No key was given to the browser.

| State | Images |
|---|---|
| A, during the hold | [desktop](screenshots/week2/mocked-weather-a1-held-desktop.png) · [phone](screenshots/week2/mocked-weather-a1-held-phone390.png) |
| A, after the release, before the claim | [desktop](screenshots/week2/mocked-weather-a2-claimable-desktop.png) · [phone](screenshots/week2/mocked-weather-a2-claimable-phone390.png) |
| A, after the claim | [desktop](screenshots/week2/mocked-paid-a3-paid-desktop.png) · [phone](screenshots/week2/mocked-paid-a3-paid-phone390.png) |
| B, after the cancel | [desktop](screenshots/week2/mocked-weather-b1-cancelled-desktop.png) · [phone](screenshots/week2/mocked-weather-b1-cancelled-phone390.png) |
| B, after the clean report | [desktop](screenshots/week2/mocked-weather-b2-new-hold-desktop.png) · [phone](screenshots/week2/mocked-weather-b2-new-hold-phone390.png) |

## Known limits

- **A cancel does not stop the oracle.** In a real incident the admin must also deactivate it with `set_oracle(oracle, false)`.
- **A new report counts from its own time.** Cover bought after a cancelled report can qualify for the new one if its waiting period has ended by then. The region storm alert, which blocks new cover, is the protection against that.
- **The weather-trigger endpoint is a public testnet sandbox.** Anyone can submit a report through it, and the vault accepts a single report (quorum 1), which is a testnet setting. **Access control and a rate limit are required before mainnet.** Neither is built.

## Tests

Final run before the PR, on 2026-12-25:

| Suite | Passed | Failed |
|---|---|---|
| Contracts (`cargo test --workspace`) | 235 | 0 |
| Functions (`npm test`) | 85 | 0 |
| Frontend (`vitest run`) | 96 | 0 |
| Frontend build | ok | - |
| Scripts (`lib.test.mjs`) | 3 | 0 |

**The `functions` suite needs free memory.** 3 of 7 earlier runs on 2026-12-24 failed, on unchanged code, each time because the Groth16 proof test (`zk/prover.test.ts`) ran out of memory. The final run was made with other heavy programs closed. No test is skipped.

Raw output of every run, including the failed ones: [`week2-test-output.txt`](week2-test-output.txt).

## Run it yourself

```bash
cd contracts && CARGO_BUILD_JOBS=1 cargo test --workspace
cd functions && npm test
cd frontend && npx vitest run && npm run build
node --test scripts/month2/lib.test.mjs
node scripts/month2/week2_rollout.mjs old-storms   # read-only
node scripts/month2/week2_report.mjs               # regenerate this file
```

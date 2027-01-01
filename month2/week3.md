# Month 2 · Week 3: public transparency page (Stellar Testnet only)

Goal: anyone can see the vault's storm alerts, held payouts, cancellations, verifications and paid claims, and check each one on Stellar Expert. Nothing here is deployed to mainnet. All amounts are testnet XLM, which has no value.

**Status on 2027-01-01: the page is live at [www.tyfi.site/transparency](https://www.tyfi.site/transparency),** and the testnet vault is upgraded. The farmer verification queue is live at [www.tyfi.site/console](https://www.tyfi.site/console), and three farmers, all team test wallets, were verified through it.

## What was built

1. **Public page, `/transparency`.** It needs no wallet or login and cannot sign or send. It is in English, Tagalog, Cebuano and Waray, and is linked from the home page and the app menu. Code: `frontend/src/components/TransparencyPage.tsx`, `frontend/src/lib/transparency.ts`.
2. **Event indexer**, `functions/chainEvents.ts`. It reads the vault's public events from Stellar RPC, holds no key, and saves its place only after the events are stored. If it was stopped for too long, it records which ledgers it missed and the page says so.
3. **Public API**, `GET /api/transparency/events`, in `functions/transparencyRouter.ts`. Filter by type, pages of up to 100, 60 requests a minute. It returns chain data only.
4. **Saved records**, `functions/data/transparency-seed.json`: 23 older events that RPC no longer keeps. If the database is down, the API serves these and the page reads the last 7 days from RPC itself.
5. **A `farmer_verified` event** in `verify_farmer`, one added line in the contract, live on testnet since 2027-01-01.
6. **Reviewer guide:** [`docs/TRANSPARENCY_GUIDE.md`](../docs/TRANSPARENCY_GUIDE.md).

## Live check

Done on 2027-01-01 in a real browser on `www.tyfi.site`, without a wallet, at desktop width and 390 px.

- All 14 entries show, and their 16 transaction links are the ones in our evidence files.
- The API served 23 events from the database (`savedRecordsOnly: false`) with no gaps. Its last ledger went from 6,552,908 to 6,552,945 in three minutes, so the indexer is running.
- After Render restarted for the next deploy, the API still served all 23 events with no gaps, and its last ledger moved from 6,554,215 to 6,554,227 in a minute. The page still showed all 14 entries.
- The live console loaded its list from the backend: one farmer, `GC5W…O5ED`, waiting.

Screenshots: `live-page.png`, `live-holds.png`, `live-page-phone390.png`.

## Farmer verification queue (start of Deliverable 4)

- **Farmer:** when the vault refuses cover because the co-op has not verified them, the app says "You are not insured yet" and offers **Request verification**. Before this, sign-up said the farm was "verified and secured on Stellar" even after a refusal. That is fixed.
- **List:** `GET /api/verification-queue` gives only the short wallet, region, date and on-chain status. `POST /api/verification-requests` saves only the wallet, region and date, and refuses repeats, large requests and a full queue.
- **Co-op console, `/console`:** lists the farmers and calls the vault's `verify_farmer`. Anyone can open it, but only an approval signed with the co-op key works.
- **Signing:** `node scripts/month2/sign_verify_farmer.mjs <full address>` runs on the computer that holds the key. The officer confirms the full address, then pastes the printed approval into the console. The key never reaches the browser or our server.
- **Before sending,** the console checks the farmer, the signatures, the signers and the nonce against the live vault. Afterwards it reads the farmer's status back.

Checked in a browser with the real vault (read only) and a local backend: sign-up with an unverified wallet was refused with error 4 and stayed on the payment step; an old approval and one from a stranger's key were refused. 

### First farmers verified through the console

| Farmer | When | Ledger | Transaction |
|---|---|---|---|
| `GC5W…O5ED`, team test wallet | 2027-01-01 09:32:13Z | 6,554,454 | [`075ed5ad…f1b97c`](https://stellar.expert/explorer/testnet/tx/075ed5ada57c02c0ba1ff294288b45a703e71158ab98e6cb8098d5c468f1b97c) |
| `GBZZ…UZCV`, team test wallet | 2027-01-01 10:18:08Z | 6,555,005 | [`e321ba54…4a9174`](https://stellar.expert/explorer/testnet/tx/e321ba541523a23390e9331a3baf18d50cd74edc236950890cfbe8de0d4a9174) |
| `GAYH…HZS7`, team test wallet | 2027-01-01 10:18:33Z | 6,555,010 | [`ace99d04…4bf982`](https://stellar.expert/explorer/testnet/tx/ace99d04e8a2018b2cc1d5b7000c5f82392fd125685d4be5785628f8464bf982) |

Each approval was signed offline and sent from the live console with a connected wallet. Afterwards the vault returned `is_farmer_verified: true`, the admin nonce went from 28 to 31, and the live queue showed all three as verified. That meets the sprint target of three.

The second and third farmers are new testnet wallets made for this test. An automated Chrome took them through the live site with demo details and a simulated Freighter that signed with each wallet's own key: sign-up, refusal by the vault, **Request verification**, then the console. They are not real farmers. Screenshot: `live-console-verified.png`.

## Loading and saving profiles

Closing `user_profiles` to browsers had a side effect: a returning user on a browser with no local copy was shown sign-up again. Their profile was not deleted.

- During sign-up the app now offers **Load my profile**. The wallet signs a short message (SEP-53, not a transaction) and the backend returns only that wallet's profile, and only six listed fields.
- **Passkey wallets** confirm with one passkey prompt instead. The backend checks it against the key stored in the wallet on-chain, then returns the profile. If the wallet has none of its own, it uses the profile of the account it is linked to.
- A message works once, for five minutes, for one wallet and network. `POST /api/profile/challenge` and `POST /api/profile/load` are limited to 20 requests a minute per visitor.
- Checked in a browser with a local backend, a made-up profile and a simulated Freighter: loading, a refused signature and a signature from another account. Passkeys were checked in Chrome with a virtual passkey and a simulated on-chain key: loading, a closed prompt, a removed passkey and a wallet with no profile. On the live site, a throwaway key got "no saved profile", and a wrong signature and a reused message were refused. The project owner then loaded their own profile there with their wallet.
- **Limit:** Albedo cannot use it, because it cannot sign messages.

Closing browser writes had a second effect: new sign-ups and new farms were kept only in that browser. They are now saved through the backend.

- **The owner confirms once.** The same signature or passkey prompt also gives the browser a token that can only save that wallet's profile, for 12 hours with a wallet and 2 hours with a passkey. Signing out removes it, and a backend restart ends it. If changes are waiting and there is no token, the dashboard says they are only on this device and offers **Save to my account**.
- **Two devices do not overwrite each other.** Every save names the revision it started from (`POST /api/profile/save`). If the cloud copy changed since, the app merges both by farm and by field, then saves again. If both changed the same thing, the device saving last wins. An empty copy never deletes anything in the cloud.
- The backend accepts only the six listed fields, checks their shape, and limits the size to 200 kB. What the profile says about verification or insurance is never trusted for payouts: the vault checks those itself.
- Checked in Chrome with a local backend and made-up profiles. Simulated Freighter, phone and laptop: a refused signature, joining an older cloud profile, editing and deleting, the backend being down, and a restarted backend. Virtual passkey: a refused prompt, saving, and reloading. Firestore was replaced by a stand-in, and the live site has not been checked yet.

## Entry check against the evidence files

Every entry on the page was compared in real Chrome with `week4-e2e-testnet.json`, `month2-week1-testnet.json` and `month2-week2-testnet.json`: transaction, time, region or farmer, storm, damage and amount. The page shows 14 entries covering these 16 transactions (a lifted alert is shown on the alert it ended). **No mismatches.** Stellar Expert returned all 16 transactions.

| Entry | Ledger time (UTC) | Transaction | Recovered from | Evidence | Result |
|---|---|---|---|---|---|
| Alert set, Eastern Visayas, `SIMULATED` | 2026-12-21 10:20:51Z | [`a82de0c8…564764`](https://stellar.expert/explorer/testnet/tx/a82de0c8318f7d2bcd2d371aa4200000bfcf5fbbed1d92a062a540c95d564764) | Stellar Expert | Week 1 | match |
| Alert lifted, Eastern Visayas | 2026-12-21 10:25:51Z | [`8e9c3c7a…3fc7be`](https://stellar.expert/explorer/testnet/tx/8e9c3c7a1a5a593c331110ae2f645e063af3a2a57bd1fe59ac1c51cdb13fc7be) | Stellar Expert | Week 1 | match |
| Alert set, Bicol Region, `GUARDIAN_TEST` | 2026-12-21 10:26:21Z | [`1393d4e4…7facdb`](https://stellar.expert/explorer/testnet/tx/1393d4e438a14e7a9fed87ca0ffcd3b2b2fa33c010fd1d5a56924c65427facdb) | Stellar Expert | Week 1 | match |
| Alert lifted, Bicol Region | 2026-12-21 10:26:31Z | [`3894811a…3275fc`](https://stellar.expert/explorer/testnet/tx/3894811aab1af5b7cb6c0f4fe1b10ea7fbf3669752b8b8c23cc92ef3c83275fc) | Stellar Expert | Week 1 | match |
| Farmer verified, user_1 | 2026-12-21 10:18:26Z | [`0f884de6…c98276`](https://stellar.expert/explorer/testnet/tx/0f884de6b37166ef007bbe0324604da9de3b77bb2349bbb8eaa0df87d5c98276) | transaction | Week 1 | match |
| Farmer verified, user_2 | 2026-12-21 10:18:36Z | [`7b1d03d1…d83bb9`](https://stellar.expert/explorer/testnet/tx/7b1d03d189ae5dc9519fd16b371591b5e005dda9f08b210a97c79c9174d83bb9) | transaction | Week 1 | match |
| Farmer verified, user_3 | 2026-12-21 10:18:46Z | [`fa264619…3b179e`](https://stellar.expert/explorer/testnet/tx/fa264619bd583dbdcb609e37eac0cb73da8ef440b71851e2a51b93b14f3b179e) | transaction | Week 1 | match |
| Hold A, 80% damage | 2026-12-25 09:43:09Z | [`c8d6142d…46c0f9`](https://stellar.expert/explorer/testnet/tx/c8d6142d6139fa26db69b7512ed1ef1937ffdff8fec84630835308a8cd46c0f9) | event snapshot | Week 2 | match |
| Hold B, false report, 100% | 2026-12-25 14:31:19Z | [`73358902…8fc352`](https://stellar.expert/explorer/testnet/tx/73358902c1952605f8bc51247dbd618708e424681189e59b45dee473f48fc352) | event snapshot | Week 2 | match |
| Hold B cancelled by two guardians | 2026-12-25 14:31:34Z | [`572f0390…b21e8d`](https://stellar.expert/explorer/testnet/tx/572f0390f5633ba1e811f7704538f223312008f668d15ad7e95747c064b21e8d) | event snapshot | Week 2 | match |
| Hold B, corrected report, 40% | 2026-12-25 14:31:49Z | [`3936076c…0a034e`](https://stellar.expert/explorer/testnet/tx/3936076c0f0ffea67a7dbaa267d8127583bbc23cdc884560095c2214d20a034e) | event snapshot | Week 2 | match |
| Claim A paid, 200 XLM | 2026-12-25 14:30:59Z | [`ec306384…056a7f`](https://stellar.expert/explorer/testnet/tx/ec30638433d429a1c4410d152f9c1664dde497d2742c15344b5f467817056a7f) | event snapshot | Week 2 | match |
| Claim B paid, 100 XLM | 2026-12-25 14:41:59Z | [`1ac271eb…c1f3af`](https://stellar.expert/explorer/testnet/tx/1ac271eb6e47d6d35d2cfd9e28c1b25747f2f220be730006e268b4f168c1f3af) | event snapshot | Week 2 | match |
| Farmer verified, Month 1 passkey wallet | 2026-10-23 14:27:22Z | [`7b0944b8…cb1df2`](https://stellar.expert/explorer/testnet/tx/7b0944b8457faa339b94ede5b1432c1fc393a9ceb32834380667d8d65dcb1df2) | transaction | Month 1 | match |
| Claim paid, 170 XLM | 2026-10-24 10:12:17Z | [`d9962ba0…497706`](https://stellar.expert/explorer/testnet/tx/d9962ba020588862def4e25f6fc348cfd8f660516d336cc726a6f1ba7d497706) | Stellar Expert | Month 1 | match |
| Claim paid, 212.5 XLM | 2026-10-24 16:27:27Z | [`194bb2bd…25053d`](https://stellar.expert/explorer/testnet/tx/194bb2bd96d8facc3605be4fc7675aa717c34936d510adc80f9e5654f525053d) | Stellar Expert | Month 1 | match |

**How older entries were recovered.** RPC keeps about 7 days of events. The Week 2 events come from a snapshot saved in time. The Week 1 alerts and the Month 1 claims come from Stellar Expert's public API. `verify_farmer` emitted no event, so verifications come from the transactions themselves. All 23 were checked against their transactions. Two Month 1 test reports (`eeae878f`, `fe1d7daa`) are in the records but in no evidence file; the page does not list reports on their own, so they are not shown.

## The contract change

`verify_farmer` now emits `farmer_verified`. The testnet vault was upgraded on 2027-01-01, in two transactions:

| Step | Transaction | Ledger time (UTC) |
|---|---|---|
| Upload the new build | [`1ae000d9…43e811`](https://stellar.expert/explorer/testnet/tx/1ae000d93784b0ec54161fa44f434e2be580346a471eb08544e878344743e811) | 2027-01-01 06:09:43Z |
| Upgrade the vault | [`f1830784…d0d18d`](https://stellar.expert/explorer/testnet/tx/f1830784a94bc62ccf5787a14ee216e2e7e9a38b49a697959f16c54ee2d0d18d) | 2027-01-01 06:09:53Z |

| | Wasm hash |
|---|---|
| Live build (54,161 bytes) | `bd56527371124c12659c9ef05501474cd6516d272c1a8fb4911809341756b580` |
| Previous build, and the rollback target | `3a75f5781b3414a064d0afaa07370c1b87a5e18fc6e6c4d39b09cd06487352a5` |

- **Before sending:** the live hash and the built file's hash were confirmed. The unchanged source rebuilds to exactly the previous hash, so the added line is the only difference.
- **After sending:** the vault was compared with a baseline read just before. All 16 checks passed. Only the code and the admin nonce (27 to 28) changed; the balance, every holder's shares, both holds, all 114 persistent entries and the other instance settings are identical. Every value is in [`month2-verify-event-testnet.json`](../contracts/deployments/month2-verify-event-testnet.json).
- **Rehearsal:** the tests go upgrade, rollback, upgrade from the previous build. Every stored entry and answer stays the same, and older cover still pays.
- **Seen live:** the first verification after the upgrade (`075ed5ad…f1b97c`, ledger 6,554,454) was saved by the indexer as event 24 and appeared on the public page, with no gaps.

## Tests

Run on 2027-01-01. Raw output: [`week3-test-output.txt`](week3-test-output.txt).

| Suite | Passed | Failed |
|---|---|---|
| Contracts (`cargo test --workspace`) | 289 | 0 |
| Functions (`npm test`) | 157 | 0 |
| Frontend (`vitest run`) | 229 | 0 |
| Type check and production build | ok | - |
| Page in real Chrome (`week3_capture.cjs`) | 39 | 0 |
| Scripts (`lib.test.mjs`, `sign_verify_farmer.test.mjs`) | 19 | 0 |
| Firestore rules (local emulator) | 55 | 0 |

Functions, frontend, scripts, the type check and the build were run again after the queue was added. The contracts, Firestore rules and `week3_capture.cjs` were not: the contracts and rules did not change, and the capture ran before the saved-history change.

Earlier runs that failed: two contract runs stopped while compiling (first because the other contracts were not built yet, then because the computer ran out of memory with 3 build jobs), and two test files in each of the app suites needed a PostHog key that this checkout did not have. The runs above use one build job and a placeholder key.

Before going to Supabase, the SQL was run in a local Postgres (pglite): each file can be run twice, and the public role is refused on every table. On 2027-01-01 the indexer was then run twice from a local computer against the real Supabase project: all 23 saved events were stored with the same content, the second run added none, and it read up to ledger 6,551,864 with no gaps. The project's public key is refused on both tables (Postgres error 42501, permission denied).

## Screenshots

In [`screenshots/week3/`](screenshots/week3/), at 1280 and 390 px: the full page, alerts, held payouts, cancellations, verifications and paid claims. Files starting with `live-` are from the live site, and `console-` files are the co-op console on a local server. The others show real testnet data from a local server. `mocked-active-alert-and-hold-phone390.png` is the exception: nothing was active that day, so its alert and hold are invented, and a yellow label on the image says so.

## Known limits

- **Team test data.** Every storm shown so far is the team's own test.
- **The list of early verifications may be incomplete**, because there was no event to search for.
- **With a sleeping backend, recent events appeared after about 13 seconds** in the browser check: 8 seconds of waiting, then the time RPC needs to search 7 days.
- **Cebuano and Waray need a native speaker.** The lines are in [`week3-translations-to-check.md`](week3-translations-to-check.md).
- **Keyboard and page structure were checked by script.** No one has tried the page with a real screen reader yet.

## Keeping the event history complete

- **A sleeping backend loses nothing unless it sleeps for about 7 days.** When it wakes, the indexer continues from its saved ledger. It records a gap only if RPC has already dropped ledgers it had not read.
- **Tested on 2027-01-01** with the real server, real RPC reads and a local stand-in for Supabase. After a simulated sleep of 12 hours, 6 days and 6.75 days it caught up in 7 to 11 seconds with no gap. The longest run also found the 7 vault events from that time.
- **A GitHub job wakes the backend twice a day** (`.github/workflows/keep-backend-awake.yml`, 6:17 AM and 6:17 PM Philippine time). It tries twice and then shows as failed. The old job ran more often but showed green even when every try was refused with 429.
- **`ENABLE_EVENT_LISTENER=false` is the setting chosen for Render.** It stops only `functions/listener.ts`. The indexer starts separately and kept working with it in the test above.
- **If the backend is blocked for a visitor,** the page shows its own copy of the saved records together with the last 7 days from RPC, and says so. It names any ledgers that neither covers. Tested with two kinds of 429, a 403 challenge and an HTML page in place of data: all 14 entries still show. Before this, only 6 did. This is deployed, but the blocked case was tested locally, not on the live site.

## Known issues

- **The Vercel copy of the API crashes:** `/api/health` returns 500 (`FUNCTION_INVOCATION_FAILED`). The page uses the Render backend.
- **Supabase was offline when this work started** (2027-01-01: its address did not exist, and `/api/dao/metrics` returned 503). The same project is online again and is used for the event tables; no new project was made. Only `functions/sql/transparency.sql` is meant to be run there.
- **Cash payouts are now off unless `ENABLE_FIAT_PAYOUTS` is exactly `true`.** Leave it unset. The paths behind it are still unsafe: no login, an amount taken from the request, no region or policy check, and made-up details where some are missing (15,000 PHP, account `09000000000`, the name "Typhoon Survivor").
  - While it is off, `/api/execute-offramp` and `/api/preferences` answer 503, Auto Collect is skipped, and the payout function itself refuses.
  - The Payment screen still says "saved" when the backend refuses. Nothing is stored on the server.
- **Two tables were renamed on purpose:** `user_preferences` is now `user_preferences_off`, and `dao_metrics` is now `dao_metrics_off`. **Do not rename or recreate either table**, and do not run `functions/sql/existing-tables.sql`. `/api/dao/metrics` returns an error meanwhile.
- **The existing event listener (`functions/listener.ts`) never matches vault events.** It was left alone on purpose: with a working filter, each `payout_claimed` would start the payout notification and PDAX off-ramp code, and each `subscribe` would create a certificate.
- **Firestore: personal data is closed, two collections are not.** Since 2027-01-01 a browser cannot read `subsidy_requests`, `sponsors` or `user_profiles` (checked live, all refused). `predictions` and `payouts` can still be read by anyone; they hold wallet addresses, regions and farm names. Until there is a sign-in, the marketplace list shows "Temporarily unavailable" and profiles stay on the device where they were made.

### Before cash payouts can be turned on

Require a wallet-signed login, and let a wallet change only its own details. Take the amount from the vault's `payout_claimed` event, never from the request. Check the region and the policy on-chain. Refuse when a detail is missing instead of inventing one.

## Run it yourself

```bash
cd contracts && CARGO_BUILD_JOBS=1 cargo test --workspace
cd functions && npm test
cd frontend && npx vitest run && npm run build
node scripts/month2/vault_upgrade.mjs verify-event dry-run                # sends nothing
APP_URL=http://localhost:5191 node scripts/month2/week3_capture.cjs       # needs the production build and a backend running
```

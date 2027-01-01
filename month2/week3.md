# Month 2 · Week 3: public transparency page (Stellar Testnet only)

Goal: anyone can see the vault's storm alerts, held payouts, cancellations, verifications and paid claims, and check each one on Stellar Expert. Nothing here is deployed to mainnet. All amounts are testnet XLM, which has no value.

**Status on 2027-01-01: built and tested on a local branch. Not deployed, and no transaction was sent this week.** The page link, the vault upgrade and the live database check will be added here once each is done.

## What was built

1. **Public page, `/transparency`.** It needs no wallet or login and cannot sign or send. It is in English, Tagalog, Cebuano and Waray, and is linked from the home page and the app menu. Code: `frontend/src/components/TransparencyPage.tsx`, `frontend/src/lib/transparency.ts`.
2. **Event indexer**, `functions/chainEvents.ts`. It reads the vault's public events from Stellar RPC, holds no key, and saves its place only after the events are stored. If it was stopped for too long, it records which ledgers it missed and the page says so.
3. **Public API**, `GET /api/transparency/events`, in `functions/transparencyRouter.ts`. Filter by type, pages of up to 100, 60 requests a minute. It returns chain data only.
4. **Saved records**, `functions/data/transparency-seed.json`: 23 older events that RPC no longer keeps. If the database is down, the API serves these and the page reads the last 7 days from RPC itself.
5. **A `farmer_verified` event** in `verify_farmer`, one added line in the contract. **Not live yet.**
6. **Reviewer guide:** [`docs/TRANSPARENCY_GUIDE.md`](../docs/TRANSPARENCY_GUIDE.md).

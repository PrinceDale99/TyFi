# TyFi Contract Deployments

This file is the single source of truth for which TyFi contracts are in use.
The machine-readable copy is [`deployments/current.json`](deployments/current.json).
To check it against the chain, run `node scripts/verify_deployments.mjs`.

**Last verified on-chain: 2027-01-01** (Stellar testnet ledger 6,552,046)

---

## ✅ Active contracts (Stellar Testnet)

These are the only contracts the app, backend and docs should point at.

| Contract | Address | WASM hash | Source | Deployed / last upgraded |
|---|---|---|---|---|
| **Vault** (`typhoon_resilience_vault`) | [`CARODUWJWUBI5UPKQCAVGT7GXKJN65ZDVEOPSYCWPBGC6F5MYQJXCQZR`](https://stellar.expert/explorer/testnet/contract/CARODUWJWUBI5UPKQCAVGT7GXKJN65ZDVEOPSYCWPBGC6F5MYQJXCQZR) | `bd565273…56b580` | [`typhoon_resilience_vault/`](typhoon_resilience_vault) | 2026-09-30 / 2027-01-01 ([farmer verification event](../month2/week3.md#the-contract-change)) |
| **DAO** (`tyfi_dao`) | [`CCNU67ER4X43LORP7NFB4AW5G2WBTZK2ADW4ZATSZ6GLMLFQWLVMHYSJ`](https://stellar.expert/explorer/testnet/contract/CCNU67ER4X43LORP7NFB4AW5G2WBTZK2ADW4ZATSZ6GLMLFQWLVMHYSJ) | `b19ce9ea…37a4a2` | [`tyfi_dao/`](tyfi_dao) | 2026-12-27 |
| **Passkey wallet factory** (`smart_wallet_factory`) | [`CDL7BZJG6R3HNNVV5XDYR3WJ735DD3P63YCI4VTB2DEDTYS3NAWRV7WM`](https://stellar.expert/explorer/testnet/contract/CDL7BZJG6R3HNNVV5XDYR3WJ735DD3P63YCI4VTB2DEDTYS3NAWRV7WM) | `f891bdfa…fa0811` | [`smart_wallet_factory/`](smart_wallet_factory) | 2026-10-12 / 2026-10-12 (account linking) |
| **Passkey wallet** (`smart_wallet`) | one instance per user, deployed by the factory | `5d599618…dac4b1` | [`smart_wallet/`](smart_wallet) | 2026-10-12 |
| **Noir verifier** (`noir_verifier`) | [`CBOR46OZEO26T7HWG7SG7WZB34ZBPJXTO2F5EUJLXQGUVC3MSB2LERW6`](https://stellar.expert/explorer/testnet/contract/CBOR46OZEO26T7HWG7SG7WZB34ZBPJXTO2F5EUJLXQGUVC3MSB2LERW6) | `957c5665…d919b8` | [`noir_verifier/`](noir_verifier) | 2026-10-24 |

Full hashes are in [`deployments/current.json`](deployments/current.json).
The vault calls the Noir verifier through `set_noir_verifier`.
The XLM token the vault uses is the native SAC, `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`.

> **Storage note:** the factory and Noir verifier instances are archived on testnet (their TTL lapsed).
> They still exist, but the first transaction that touches them must restore them first.
> Simulation in `@stellar/stellar-sdk` returns the restore preamble for this.

There is **no active mainnet deployment.**

---

## ⚠️ Deprecated contracts: no longer in use

> **DISCLAIMER: Do not use any address in this section.**
> These contracts are retired. They run older code that lacks later security fixes, the ZK and Noir verifiers, and the DAO bridge.
> They are not maintained and are not connected to the TyFi app or backend.
> Some of them still exist on-chain, because Soroban contracts cannot be deleted.
> They are listed only so that old links, transactions and sprint write-ups can be traced.

### Mainnet (early deployment, inactive)

Deployed in July 2026, before the Instawards sprint. No user activity: the vault holds about 1 XLM from a single team test deposit.
The DAO was never initialized. A new mainnet deployment will replace these.

| Contract | Address | Referenced in repo | Why retired |
|---|---|---|---|
| Vault | [`CAQCA3H4UIGESIJZE3LF7TYKQY6TBQV2OQ7OVBRRRRIARX5JOTXZUNVT`](https://stellar.expert/explorer/public/contract/CAQCA3H4UIGESIJZE3LF7TYKQY6TBQV2OQ7OVBRRRRIARX5JOTXZUNVT) | Jul 2026 | Predates ZK verifier, DAO bridge and security fixes. Has the [self-transfer bug](../SECURITY.md#self-transfers-created-vault-shares-fixed-2026-12-27) |
| DAO | [`CCSOWCGXDJSZJ3TLQOHHIC5YKD6XLF2WOSIZE5FLNDTXB73J76TXLDAO`](https://stellar.expert/explorer/public/contract/CCSOWCGXDJSZJ3TLQOHHIC5YKD6XLF2WOSIZE5FLNDTXB73J76TXLDAO) | Jul 2026 | Never initialized |
| Vault (earlier) | [`CAAQCLJ7SF5IP3BHD4OKPLMCDQTEVTRYWEXYBQIGNL6U6ZYIK7HNCHEK`](https://stellar.expert/explorer/public/contract/CAAQCLJ7SF5IP3BHD4OKPLMCDQTEVTRYWEXYBQIGNL6U6ZYIK7HNCHEK) | May – Jul 2026 | Replaced by `CAQCA3H4…` |

### Testnet

| Contract | Address | Referenced in repo | Why retired |
|---|---|---|---|
| Vault | `CB62WJ6VDF4JSYX6DWOPPYFBCM4ULM2WX4CEJADZCHSY7RLUFBVP2GFW` | May 2026 | Prototype vault |
| Vault | `CBMNXUY6U2PO56JB5TZNUNQQZFXVUJ6XOZ3T3LJZJ3U6RH64RXTP3WRN` | May – Jun 2026 | Superseded by a redeploy |
| Vault | `CCN2PKUYBI33EVUW3NUZ57YWY7DW5V7BS4LMDJTWOMYQUJOFHQAQVFJT` | Jun 2026 | Superseded by a redeploy |
| Vault | `CD3DIZYGHVYPB6VP7D642MZ23LNVKTL3AOND7HM2GEUX2CAXNA7OO7HH` | Jun 2026 | Superseded by a redeploy |
| Vault | `CDSJ2G3EVYPFXBGITE6DI7ZO3VAOYYWUOZZCQDXSPFBTTXVXVNYNJLFK` | Jun 2026 | Superseded by a redeploy |
| Vault | `CAS5CPEPNDP5J6LEQLRJWOXHICCNL5KXHGQTVYD4E4FTTOWFSXVXPT5Q` | Jun 2026 | Superseded by a redeploy |
| Vault | `CA5LYHCA4PVITUBE6TBEVMHADXEE5G2DL3QXLUNBODLDS6JUOR6IBX47` | Jun 2026 | Superseded by a redeploy |
| Vault | `CCA7FZTWEJDESXHLOENHB6FV3DN5YZYZDNZWKKUPPP2NGNSJCZ7APEYH` | Jun – Oct 2026 | Replaced by the Week 1 vault `CARODUWJ…` |
| Vault | `CAQWBSIJK2R2DSRCOVQDN2CC3A7IW3T5LWDJAK4QWTLNUJC4OL5IJUAM` | Sep – Oct 2026 | Replaced by the Week 1 vault `CARODUWJ…` |
| Vault | `CA7TF7SLHLBNS6VLF2VGQ5NPC4F6WBUWMNR7QW3Y5RBTZCKNU7BCXAYM` | Sep – Oct 2026 | Replaced by the Week 1 vault `CARODUWJ…` |
| DAO | `CCNOLKFAVVGPI665RM2OHOFOTRKAGF572IILENIIVXJK37RKNFPX4KKN` | Jul – Oct 2026 | Replaced by the Week 2 DAO `CB3A3IZM…` |
| DAO | `CB3A3IZMHF7EUM75CP5FFA6XZNABLRZAT5JL6XC4SZX3FWGRVMQM6KPY` | Sep – Dec 2026 | Replaced by `CCNU67ER…`, which locks shares while they vote and can change the payout hold time. The vault no longer accepts its calls: do not vote or execute proposals there |
| Passkey wallet factory | `CBN5WLCDEIMPGDIXCDTF6PI2TZF7GWLMLOQ2FECC4EKMPFNIY4DE2T4M` | Oct 2026 | `__check_auth` extended shared code TTL, so a wallet's first payment cost ~28.6 XLM. Replaced by `CDL7BZJG…` |
| Vault (replication dry run) | `CCF6BMB3ASCP7Y5WYHGEM23VWJZ3LJAN2I4ELNXAZDBKFMAENOWWZYIJ` | Oct 2026 | One-off proof that a fresh deploy works ([record](deployments/fresh-testnet-2026-10-23T14-41-59-398Z.json)). Never used by the app |
| DAO (replication dry run) | `CDVE6BQNJ5LAOGNS43XIKWURLMSOVCVDH2KUJFV6VK35R2RCLN4A7OYK` | Oct 2026 | Same dry run as above. Never used by the app |

### Invalid addresses found in old commits

Old commits contain these strings as contract IDs, but they fail the strkey checksum or do not exist on either network.
They were placeholders and were never deployed contracts. Ignore them if you see them in history:
`CCYYM6VOPD7HUP337W4334A2MYL6KAZ55K4JMXYOPX3EWYDSDYY6C23G`, `CDMYX2V5Y6J34U4GTRU32O65XQ64R7PXZ4E4X7C2WYYU5ZQGQJ3F6E2V`,
`CAS3J7AVONGEJ757545DG5TZAT24DQZGX357FBCT6UW674ATCQZ3E367`, `CDLZFC3SYJYDZT7KMGCCEEH45FAZ6COCYPIBA67KEHWOAAZ5KVHQ64VL`,
`CAMB6K2KOVZGEGXX5V7C3QMI6FVLZM7LS5TJOOUX74MFOMP32RCEAYIQ`.

---

## Deployment records

Each JSON file in [`deployments/`](deployments) is the log of one deploy run, kept as history. Read [`current.json`](deployments/current.json) for what is live.

| File | What it records | Status |
|---|---|---|
| [`current.json`](deployments/current.json) | Active addresses and WASM hashes | ✅ **Current** |
| [`testnet.json`](deployments/testnet.json) | Weeks 1–2: vault + DAO deploy | Vault address current. ⚠️ DAO `CB3A3IZM…` retired. The vault `wasmHash` is pre-upgrade: see `week4-noir-testnet.json` |
| [`testnet-passkey.json`](deployments/testnet-passkey.json) | Week 3: passkey wallet + factory | Current. Its `superseded` entry is deprecated |
| [`week4-zk-testnet.json`](deployments/week4-zk-testnet.json) | Week 4: Groth16 ZK key setup on the vault | Historical: vault upgraded again since |
| [`month2-share-fix-testnet.json`](deployments/month2-share-fix-testnet.json) | Month 2: vault upgrade that refuses share transfers to the sender's own address, with the state before and after | ⚠️ Its vault WASM `9901fbdf…054d14` was replaced the same day by `3a75f578…7352a5`, which includes the fix |
| [`month2-hardening-testnet.json`](deployments/month2-hardening-testnet.json) | Month 2: vault upgrade for admin signatures, premium records and the solvency cap, with the state before and after | Vault WASM `3a75f578…7352a5` was replaced on 2027-01-01 by `bd565273…56b580`, which keeps these fixes. It is the rollback target |
| [`month2-verify-event-testnet.json`](deployments/month2-verify-event-testnet.json) | Month 2 week 3: vault upgrade that announces farmer verifications, with the state before and after | ✅ Current vault WASM |
| [`month2-dao-testnet.json`](deployments/month2-dao-testnet.json) | Month 2: the current DAO: deployment, roles and vote screen test. Also two roles removed from the retired DAO | ✅ Current DAO |
| [`month2-week2-testnet.json`](deployments/month2-week2-testnet.json) | Month 2 week 2: payout circuit breaker upgrade, then the old-storm claim fix | ⚠️ Deprecated vault WASM `662d9790…199ab4`: it has the self-transfer bug (the 600 s window is still current). ⚠️ First week 2 build `e8b3a620…55c189` deprecated: it lets new policies claim old storms |
| [`month2-week1-testnet.json`](deployments/month2-week1-testnet.json) | Month 2 week 1: storm lock-out upgrade, guardians, waiting period | ⚠️ Deprecated vault WASM `63fe875f…395ca8` (guardians and waiting period still current) |
| [`week4-noir-testnet.json`](deployments/week4-noir-testnet.json) | Week 4: vault Noir upgrade + verifier deploy | ⚠️ Deprecated vault WASM `86963c0e…d47b9b` (verifier deploy still current) |
| [`week4-e2e-testnet.json`](deployments/week4-e2e-testnet.json) | Week 4: end-to-end scenario run | Historical: test wallets only |
| [`fresh-testnet-2026-10-23T14-41-59-398Z.json`](deployments/fresh-testnet-2026-10-23T14-41-59-398Z.json) | Replication-guide dry run | ⚠️ Deprecated: never used by the app |

## When you deploy or upgrade

1. Update `deployments/current.json` with the new address and WASM hash.
2. Move the replaced address into the **Deprecated** table above, with the reason.
3. Update the fallbacks in `frontend/src/lib/stellar.ts`, `frontend/src/lib/passkey/config.ts` and `functions/config.ts`, and the `.env.example` files.
4. Run `node scripts/verify_deployments.mjs` and commit.

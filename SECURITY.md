# NOTICE TO THE PUBLIC: OUR BUG BOUNTY PROGRAM IS CURRENTLY CLOSED DUE TO ONGOING DEVELOPMENT

# 🏆 Security Hall of Fame

The TyFi protocol is built on transparency, resilience, and community trust. We are deeply grateful to the independent security researchers and white-hat hackers who dedicate their time and expertise to reviewing our Soroban smart contracts. 

Their proactive disclosures are critical to securing our infrastructure and protecting our farmers.

Below is a list of individuals who have made significant contributions to the security of the TyFi protocol.

### 2026

* **[gwei_hunter]** 
  * **Date:** September 2026
  * **Severity:** CRITICAL
  * **Contribution:** Conducted a comprehensive audit of the Typhoon Resilience Vault prior to scaled deployment. Responsibly disclosed a critical vulnerability bypassing zero-knowledge proof verification, alongside medium and low-severity findings regarding oracle data clamping and consensus finalization locks. Their exceptional work successfully prevented a potential mainnet exploit.


# Security Policy

## Supported Versions

| Version | Supported          |
| ------- | ------------------ |
| 1.0.x   | :white_check_mark: |
| < 1.0   | :x:                |

## Automated Static Analysis

We utilize standard Rust security and linting tools to ensure the integrity of our smart contracts.

### Cargo Clippy
The Soroban smart contract was analyzed using `cargo clippy` with strict linting rules.
**Result:** No warnings, vulnerabilities, or unsafe memory patterns detected. The build compiles cleanly.

TyFi is committed to the security of our farmers and liquidity providers. We invite the developer community to review our Soroban smart contract.

If you discover a critical vulnerability (e.g., unauthorized fund withdrawal, oracle manipulation), please report it to us immediately.

## Security Advisories

### The same shares could vote more than once in the DAO (fixed 2026-12-27)

**Severity:** high. **Status:** fixed on testnet by a new DAO, `CCNU67ER…`. The vault has obeyed it since [this transaction](https://stellar.expert/explorer/testnet/tx/256fbcc899a395c0d12e5f3de09a4eeede7a7b6b4a24084ed51170b76808f567) ([record](contracts/deployments/month2-dao-testnet.json)). The old DAO `CB3A3IZM…` still has the bug and cannot be upgraded, but the vault no longer accepts its calls. **Do not vote there.**

**The bug.** A vote counted the pool shares in the voter's wallet at that moment and left them there. The holder could send the shares to a second wallet, or withdraw and deposit again from one, and vote again on the same proposal. A holder with 20% of the shares could reach the 30% quorum and pass a proposal alone.

**A related gap.** The quorum was 30% of the shares that existed when the proposal was created. Shares deposited later could vote but did not raise the quorum, so a large late deposit could pass a proposal with less than 30% of the new total.

**What it could change.** Only what the DAO controls. Anyone with a few shares could propose a premium rate or how many oracle reports a payout needs. The solvency cap, the oracle list and the payout hold time need a proposal from an admin. A passed change also waits about 12 hours, and an admin can veto it.

**How it was found.** By our own code review. No vote using the bug was sent to testnet by us.

**Was it abused?** We don't know for certain. In all eight proposals on the old DAO, the votes add up to less than the share total recorded when the proposal was created. That does not rule out reused shares, and we have not traced each voter's transfers.

**The fix.**

- A vote moves all of the voter's shares into the DAO until voting ends. The vote's weight is what the DAO holds, so those shares cannot be moved, withdrawn or used from another wallet.
- After voting ends, only the voter can take the shares back, whatever the result. They come back in full.
- Each vote raises the quorum base towards the vault's current total, by at most the shares that vote carries. A deposit that never votes cannot push the quorum up by itself.
- Voting lasts at most 30 days, so shares cannot be locked for longer by one proposal.

Tests run both attacks against the real vault code and check that the total number of shares never changes.

**Known limits of the new DAO**

- **Locked shares cannot be withdrawn** until every proposal they voted on has closed. Shares that arrive in the wallet later are locked by the next vote.
- **Late deposits can still vote.** They now need 30% of the larger total. A large deposit left in the pool can raise the turnout needed from the original holders to about 43%.
- **Anyone can propose a premium rate or the number of oracle reports with 1,000 raw units of shares (0.0001 share).** This is too low for mainnet and will be raised.
- **A passed change waits 8,640 ledgers, about 12 hours at 5 seconds each.** The code comment that says 48 hours is wrong. Mainnet will use a longer wait.
- **Shares sent straight to the DAO's address are stuck.** Only shares locked by voting can be taken back.
- **The DAO cannot be upgraded.** A change needs a new DAO and an admin call to link it.

### Admin signatures, premium records and the solvency cap (fixed 2026-12-27)

**Status:** fixed on testnet in one upgrade: [transaction](https://stellar.expert/explorer/testnet/tx/f143f34cf73398962248a87df337fd1f682ce23185b2da284113c42e6672c57f), [record](contracts/deployments/month2-hardening-testnet.json). Found by our own code review. The upgrade changed no balances or stored data other than the admin nonce.

- **Admin signatures did not cover the values (high).** For 12 vault admin functions, including `upgrade`, `set_dao_address` and `rotate_admin_multisig`, a signature approved only the function name and the nonce. Anyone who saw a signed call before it was final could have sent the same signature first with other values. Every admin function now signs its exact arguments. Each one is tested: a signature made for one value fails with any other.
- **Premiums were recorded at the wrong amount (medium).** `subscribe` added the base premium to the pool's total, not what the vault received after the region's rate and the subsidy. At rates below 100 the total could run ahead of the real balance. On testnet it was 39.125 XLM too low, from four policies sold at rate 125, and no money was missing. The vault now records what it receives. The old difference has not been corrected.
- **The solvency cap was not enforced (medium).** The DAO could set the cap, but `subscribe` only refused cover above 100% of the pool. It now refuses cover above the cap (80% by default). Policies already sold are not affected. Testnet cover was about 5% of the pool.

### Self-transfers created vault shares (fixed 2026-12-27)

**Severity:** critical. **Status:** fixed on testnet. The retired mainnet vault still has it.

**The bug.** `transfer_shares` in the vault did not check that the sender and the receiver were different. It read both balances before writing either, so when an LP sent shares to its own address, the added balance overwrote the reduced one. Each self-transfer could double the holder's shares, while the vault's total stayed the same.

**Who could use it.** Anyone holding reinsurance pool shares, and anyone can get shares by depositing. The extra shares could be withdrawn as XLM that belonged to other LPs, up to the capital not reserved for active policies (about 60,805 testnet XLM when it was found), or used as extra DAO voting power.

**What was affected.**

- The testnet vault `CARODUWJ…`, until the upgrade on 2026-12-27.
- The retired mainnet vault `CAQCA3H4…`. It is not used by the app and holds about 1 XLM from a team test deposit. It has no upgrade function, so it cannot be fixed. **Do not deposit into it.**
- Older retired testnet vaults were not checked. Treat them as affected.

**How it was found.** By our own code review, while designing vote locking for the DAO. A local test showed a holder with 20% of the pool growing to 80% and withdrawing 40,000 XLM. The live testnet vault accepted a self-transfer in a simulation. For mainnet, the contract's code was downloaded and run locally. No transaction using the bug was sent to either network.

**Was it abused?** We found no sign of it. Shares created this way would leave the holders' balances adding up to more than the vault's total, and later transfers or withdrawals would not remove that difference. On testnet, all holders' shares added up exactly to the total before and after the upgrade. The mainnet vault still holds its original 1 XLM.

**The fix.** `transfer_shares` now refuses a transfer to the sender's own address (`InvalidAmount`, error #7). It had no tests before. It now has six, including the attack itself and a check that all shares add up to the total after a mix of deposits, transfers and withdrawals. The upgrade changed no balances: [transaction](https://stellar.expert/explorer/testnet/tx/395c8643b148f3a435eacda67e514fecda14afda9cdfc24ee7624614d34f26d9), [record](contracts/deployments/month2-share-fix-testnet.json).

## Seedless Passkey Wallets (Week 3)

`smart_wallet` and `smart_wallet_factory` were added in Week 3. Their full threat model is in [docs/passkey-architecture.md](docs/passkey-architecture.md). Key invariants:

- **Passkey-only authorization.** `__check_auth` accepts only WebAuthn secp256r1 assertions verified with the native `secp256r1_verify` host function; there is no Ed25519 or admin bypass.
- **Biometric required.** Assertions without the User Verified (UV) flag are rejected on-chain.
- **Exact payload binding.** The WebAuthn challenge must equal the Soroban signature payload (invocation + nonce + expiry); replay is prevented by host nonces.
- **Sponsor can never authorize.** The relayer rejects source-account credentials, the sponsor as an authorizer, and any assembly that adds authorization not signed by a passkey. Fees are capped per transaction and endpoints are rate limited per client IP.
- **No lockout.** The last passkey on a wallet cannot be removed.

**Static analysis:** `cargo clippy -p smart_wallet -p smart-wallet-factory --all-targets` reports no warnings. **Tests:** 42 contract tests (real P-256 signatures, no mocked crypto), 14 relayer unit tests, 10 frontend unit tests, and a browser end-to-end test against testnet.

**Status:** testnet only. Mainnet passkey wallets stay disabled until an independent audit.

### Reporting a Vulnerability
Please reach out to the core team directly before disclosing any vulnerability publicly. See the main repository for contact information.

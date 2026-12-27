//! Vote locking, against the real vault: a vote moves the voter's LP shares into
//! the DAO until voting ends, so the same shares cannot vote twice.

extern crate std;

mod helpers;
use helpers::{make_sigs, AdminKey};

use p256::ecdsa::{signature::hazmat::PrehashSigner, Signature as EcdsaSignature, SigningKey};
use sha2::{Digest, Sha256};
use smart_wallet::{Secp256r1Signature, Signature, Signatures, SignerKey, SmartWallet};
use soroban_sdk::{
    testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke},
    token::StellarAssetClient,
    vec,
    xdr::{
        self, HashIdPreimage, HashIdPreimageSorobanAuthorization, InvokeContractArgs, Limits, ScAddress, ScVal,
        SorobanAddressCredentials, SorobanAuthorizationEntry, SorobanAuthorizedFunction, SorobanAuthorizedInvocation,
        SorobanCredentials, WriteXdr,
    },
    Address, Bytes, BytesN, Env, IntoVal, Map, String, Symbol, TryFromVal, Val,
};
use tyfi_dao::{ActionType, DaoError, LockedShares, ProposalStatus, TyfiDaoContract, TyfiDaoContractClient};
use typhoon_resilience_vault::{Error as VaultError, TyphoonVault, TyphoonVaultClient};

const VOTING: u32 = 100;

struct Fx {
    env: Env,
    vault: TyphoonVaultClient<'static>,
    dao: TyfiDaoContractClient<'static>,
    token: Address,
    vault_admin: AdminKey,
    dao_admin: Address,
}

impl Fx {
    /// A vault linked to the DAO. `rest` belongs to an LP that never votes.
    fn new(rest: i128) -> Self {
        let env = Env::default();
        env.mock_all_auths();
        let vault_admin = AdminKey::from_seed([7; 32]);
        let token = env.register_stellar_asset_contract_v2(Address::generate(&env)).address();
        let vault = TyphoonVaultClient::new(&env, &env.register(TyphoonVault, ()));
        vault.initialize(&vec![&env, vault_admin.pub_key_bytes(&env)], &1, &token, &1, &false, &Address::generate(&env));
        let dao = TyfiDaoContractClient::new(&env, &env.register(TyfiDaoContract, ()));
        let dao_admin = Address::generate(&env);
        dao.initialize(&dao_admin, &vault.address);
        let f = Fx { env, vault, dao, token, vault_admin, dao_admin };
        f.link(&f.dao.address);
        f.lp(rest);
        f
    }

    fn link(&self, dao: &Address) {
        let sigs = make_sigs(&self.env, b"set_dao_address", (dao.clone(),), self.vault.admin_nonce(), &[&self.vault_admin]);
        self.vault.set_dao_address(&sigs, dao);
    }

    fn deposit(&self, lp: &Address, amount: i128) {
        StellarAssetClient::new(&self.env, &self.token).mint(lp, &amount);
        self.vault.deposit_reinsurance(lp, &amount);
    }

    fn lp(&self, amount: i128) -> Address {
        let lp = Address::generate(&self.env);
        self.deposit(&lp, amount);
        lp
    }

    fn propose(&self, voting: u32) -> u64 {
        self.dao.create_proposal(
            &self.dao_admin, &String::from_str(&self.env, "Hold payouts for 15 minutes"), &ActionType::UpdateDisputeWindow,
            &900, &Symbol::new(&self.env, ""), &self.dao_admin, &0, &(voting as u64),
        )
    }

    fn advance(&self, by: u32) {
        self.env.ledger().with_mut(|l| l.sequence_number += by);
    }

    fn wallet(&self, who: &Address) -> i128 {
        self.vault.get_lp_shares(who)
    }

    fn locked(&self, who: &Address) -> i128 {
        self.dao.get_locked_shares(who).map_or(0, |l| l.shares)
    }

    fn vote(&self, who: &Address, id: u64, support: bool) -> Result<(), DaoError> {
        self.dao.try_vote(who, &id, &support).map(|r| r.unwrap()).map_err(|e| e.unwrap())
    }

    fn unlock(&self, who: &Address) -> Result<i128, DaoError> {
        self.dao.try_withdraw_locked_shares(who).map(|r| r.unwrap()).map_err(|e| e.unwrap())
    }

    fn votes_for(&self, id: u64) -> i128 {
        self.dao.get_vote_summary(&id).0
    }
}

// ─── The same shares cannot vote twice ───────────────────────────────────────

#[test]
fn a_vote_moves_every_wallet_share_into_the_dao() {
    let f = Fx::new(700);
    let lp = f.lp(300);
    let id = f.propose(VOTING);
    f.vote(&lp, id, true).unwrap();

    assert_eq!((f.wallet(&lp), f.locked(&lp), f.wallet(&f.dao.address)), (0, 300, 300));
    assert_eq!(f.votes_for(id), 300);
    assert_eq!(f.dao.get_locked_shares(&lp), Some(LockedShares { shares: 300, unlock_ledger: VOTING as u64 }));
}

#[test]
fn voting_power_counts_wallet_and_locked_shares() {
    let f = Fx::new(700);
    let lp = f.lp(300);
    assert_eq!(f.dao.get_voting_power(&lp), 300);
    f.vote(&lp, f.propose(VOTING), true).unwrap();
    assert_eq!(f.dao.get_voting_power(&lp), 300);
    f.deposit(&lp, 50);
    assert_eq!((f.wallet(&lp), f.dao.get_voting_power(&lp)), (50, 350));
}

#[test]
fn shares_that_voted_cannot_be_sent_to_a_second_wallet() {
    let f = Fx::new(700);
    let (lp, second) = (f.lp(300), Address::generate(&f.env));
    let id = f.propose(VOTING);
    f.vote(&lp, id, true).unwrap();

    assert_eq!(f.vault.try_transfer_shares(&lp, &second, &1), Err(Ok(VaultError::InvalidAmount)));
    assert_eq!(f.vote(&second, id, true), Err(DaoError::NoVotingPower));
    assert_eq!(f.votes_for(id), 300);
}

#[test]
fn shares_that_voted_cannot_be_withdrawn_and_deposited_from_a_second_wallet() {
    let f = Fx::new(700);
    let (lp, second) = (f.lp(300), Address::generate(&f.env));
    let id = f.propose(VOTING);
    f.vote(&lp, id, true).unwrap();

    assert_eq!(f.vault.try_withdraw_reinsurance(&lp, &1), Err(Ok(VaultError::InvalidAmount)));
    assert_eq!(f.vote(&second, id, true), Err(DaoError::NoVotingPower));
    assert_eq!(f.votes_for(id), 300);
}

/// The attack on the previous DAO: 20% of the shares passed a 30% quorum.
#[test]
fn a_20_percent_holder_no_longer_reaches_the_30_percent_quorum() {
    let f = Fx::new(800);
    let lp = f.lp(200);
    let id = f.propose(VOTING);
    f.vote(&lp, id, true).unwrap();
    for _ in 0..5 {
        let next = Address::generate(&f.env);
        assert!(f.vault.try_transfer_shares(&lp, &next, &200).is_err());
        assert!(f.vault.try_transfer_shares(&lp, &lp, &200).is_err());
        assert_eq!(f.vote(&next, id, true), Err(DaoError::NoVotingPower));
        assert_eq!(f.vote(&lp, id, true), Err(DaoError::AlreadyVoted));
    }
    assert_eq!(f.dao.get_vote_summary(&id), (200, 0, 300));
    f.advance(VOTING + 1);
    assert_eq!(f.dao.execute_proposal(&id), ProposalStatus::Failed);
}

// ─── Deposits and withdrawals while voting is open ───────────────────────────

/// 300 of 1,000 shares used to be enough, also for someone who only deposited
/// them after seeing the proposal: 300 of what were by then 1,300.
#[test]
fn a_late_deposit_raises_the_quorum_it_has_to_reach() {
    let f = Fx::new(1_000);
    let id = f.propose(VOTING);
    assert_eq!(f.dao.get_vote_summary(&id).2, 300);
    let late = f.lp(300);
    f.vote(&late, id, true).unwrap();
    assert_eq!(f.dao.get_vote_summary(&id), (300, 0, 390));
    f.advance(VOTING + 1);
    assert_eq!(f.dao.get_proposal_status(&id), ProposalStatus::Failed);
    assert_eq!(f.dao.execute_proposal(&id), ProposalStatus::Failed);
}

#[test]
fn a_late_deposit_still_passes_with_30_percent_of_the_new_total() {
    let f = Fx::new(700);
    let id = f.propose(VOTING);
    let late = f.lp(300);
    f.vote(&late, id, true).unwrap();
    assert_eq!(f.dao.get_vote_summary(&id), (300, 0, 300));
    f.advance(VOTING + 1);
    assert_eq!(f.dao.execute_proposal(&id), ProposalStatus::TimelockPending);
}

#[test]
fn withdrawals_never_lower_the_quorum() {
    let f = Fx::new(400);
    let (voter, second, leaver) = (f.lp(200), f.lp(50), f.lp(350)); // 1,000 in total
    let id = f.propose(VOTING);
    f.vault.withdraw_reinsurance(&leaver, &350);
    f.vote(&voter, id, true).unwrap();
    assert_eq!(f.dao.get_vote_summary(&id), (200, 0, 300), "30% of 650 would have been 195");

    // Raised by a deposit, then not lowered when that deposit leaves.
    let visitor = f.lp(1_350); // 2,000 in total
    f.vote(&second, id, true).unwrap();
    assert_eq!(f.dao.get_vote_summary(&id).2, 315, "30% of 1,000 plus the 50 that voted, not of all 2,000");
    f.vault.withdraw_reinsurance(&visitor, &1_350);
    f.vote(&f.lp(10), id, true).unwrap();
    assert_eq!(f.dao.get_vote_summary(&id).2, 315);
    f.advance(VOTING + 1);
    assert_eq!(f.dao.execute_proposal(&id), ProposalStatus::Failed);
}

#[test]
fn votes_without_new_deposits_keep_the_quorum_from_creation() {
    let f = Fx::new(700);
    let (a, b) = (f.lp(200), f.lp(100));
    let id = f.propose(VOTING);
    for lp in [&a, &b] {
        f.vote(lp, id, true).unwrap();
        assert_eq!(f.dao.get_vote_summary(&id).2, 300);
    }
    f.advance(VOTING + 1);
    assert_eq!(f.dao.execute_proposal(&id), ProposalStatus::TimelockPending);
}

/// A deposit that leaves again used to raise the quorum for good, once any vote
/// was cast while it was there. 40% turnout then failed at no cost to the attacker.
#[test]
fn a_deposit_that_is_taken_straight_back_does_not_block_a_vote() {
    let f = Fx::new(600);
    let honest = f.lp(400);
    let id = f.propose(VOTING);
    f.vote(&honest, id, true).unwrap();

    let (helper, attacker) = (f.lp(1), f.lp(1_000_000));
    f.vote(&helper, id, false).unwrap();
    assert_eq!(f.vault.withdraw_reinsurance(&attacker, &1_000_000), 1_000_000);

    assert_eq!(f.dao.get_vote_summary(&id), (400, 1, 300), "only the helper's 1 share was added to the base of 1,000");
    f.advance(VOTING + 1);
    assert_eq!(f.dao.execute_proposal(&id), ProposalStatus::TimelockPending);
}

/// 428,571 of 1,428,571 shares is 30%; one share less is not.
#[test]
fn a_late_depositor_who_votes_with_everything_needs_30_percent_of_the_new_total() {
    for (deposit, quorum, end) in [
        (300_000, 390_000, ProposalStatus::Failed), // 30% of the old total only
        (428_570, 428_571, ProposalStatus::Failed),
        (428_571, 428_571, ProposalStatus::TimelockPending),
    ] {
        let f = Fx::new(1_000_000);
        let id = f.propose(VOTING);
        let late = f.lp(deposit);
        f.vote(&late, id, true).unwrap();
        assert_eq!(f.dao.get_vote_summary(&id), (deposit, 0, quorum));
        f.advance(VOTING + 1);
        assert_eq!(f.dao.execute_proposal(&id), end, "{deposit}");
    }
}

/// The most a deposit that never votes can do is stay in the vault while the
/// others vote. Turnout V then needs V >= 30% of (total + V), so V >= 3/7 of the
/// total at creation: 42.86%, however large the deposit and however V is split.
#[test]
fn a_large_deposit_left_in_place_cannot_raise_the_needed_turnout_above_43_percent() {
    for size in [1_000_000, 1_000_000_000_000] {
        for (votes, end) in [
            ([200_000, 150_000, 78_570], ProposalStatus::Failed),
            ([200_000, 150_000, 78_571], ProposalStatus::TimelockPending), // 42.86%
            ([430_000, 0, 0], ProposalStatus::TimelockPending),
        ] {
            let turnout: i128 = votes.iter().sum();
            let f = Fx::new(1_000_000 - turnout);
            let voters: std::vec::Vec<Address> = votes.iter().filter(|v| **v > 0).map(|v| f.lp(*v)).collect();
            let id = f.propose(VOTING);
            let deposit = f.lp(size);
            for lp in &voters {
                f.vote(lp, id, true).unwrap();
            }
            assert_eq!(f.dao.get_vote_summary(&id), (turnout, 0, (1_000_000 + turnout) * 3 / 10));
            f.vault.withdraw_reinsurance(&deposit, &size);
            f.advance(VOTING + 1);
            assert_eq!(f.dao.execute_proposal(&id), end, "turnout {turnout}, deposit {size}");
        }
    }
}

/// Whatever the order of deposits, withdrawals and votes, a vote never lowers
/// the base, never raises it above the vault's total at that moment, and never
/// raises it by more than its own weight.
#[test]
fn a_vote_never_raises_the_quorum_base_above_the_vaults_current_total() {
    let f = Fx::new(1_000);
    let voters = [f.lp(400), f.lp(300), f.lp(200), f.lp(100), f.lp(90)];
    let passer_by = f.lp(10);
    let id = f.propose(VOTING);
    let base = || f.dao.get_proposal(&id).unwrap().quorum_snapshot;
    let total = || f.vault.get_total_reinsurance_shares();
    assert_eq!((base(), total()), (2_100, 2_100));

    // (deposit, withdraw) by someone else before each vote, and the base after it.
    let steps = [
        (0, 0, 2_100),   // nothing new: 400 shares vote, no change
        (50, 0, 2_150),  // 300 vote, but the vault only grew by 50
        (500, 0, 2_350), // 200 vote: raised by 200, the total is 2,650
        (0, 560, 2_350), // the total falls to 2,090: not lowered
        (300, 0, 2_390), // 90 vote: 2,440 is above the total of 2,390
    ];
    for (voter, (deposit, withdraw, want)) in voters.iter().zip(steps) {
        if deposit > 0 { f.deposit(&passer_by, deposit); }
        if withdraw > 0 { f.vault.withdraw_reinsurance(&passer_by, &withdraw); }
        let (before, weight) = (base(), f.wallet(voter));
        f.vote(voter, id, true).unwrap();
        assert_eq!(base(), want);
        assert!(base() >= before && base() <= before + weight);
        assert!(base() == before || base() <= total());
    }
}

// ─── Several proposals, and shares added later ───────────────────────────────

#[test]
fn locked_shares_vote_once_on_each_overlapping_proposal() {
    let f = Fx::new(700);
    let lp = f.lp(300);
    let (long, short) = (f.propose(3 * VOTING), f.propose(VOTING));
    f.vote(&lp, long, true).unwrap();
    f.vote(&lp, short, false).unwrap();

    assert_eq!((f.dao.get_vote_summary(&long).0, f.dao.get_vote_summary(&short).1), (300, 300));
    assert_eq!(f.locked(&lp), 300, "voting twice must not lock twice");
    for id in [long, short] {
        assert_eq!(f.vote(&lp, id, true), Err(DaoError::AlreadyVoted));
    }

    // The later deadline counts, also when the shorter proposal was voted on last.
    f.advance(VOTING + 1);
    assert_eq!(f.unlock(&lp), Err(DaoError::SharesStillLocked));
    f.advance(2 * VOTING);
    assert_eq!(f.unlock(&lp), Ok(300));
}

#[test]
fn shares_added_later_are_locked_by_the_next_vote_and_leave_past_votes_alone() {
    let f = Fx::new(700);
    let lp = f.lp(300);
    let (first, second) = (f.propose(VOTING), f.propose(VOTING));
    f.vote(&lp, first, true).unwrap();
    f.deposit(&lp, 40);
    assert_eq!((f.wallet(&lp), f.locked(&lp)), (40, 300));

    f.vote(&lp, second, true).unwrap();
    assert_eq!((f.wallet(&lp), f.locked(&lp)), (0, 340));
    assert_eq!((f.votes_for(first), f.votes_for(second)), (300, 340));
    assert_eq!(f.dao.get_vote_record(&first, &lp).unwrap().weight, 300);

    f.advance(VOTING + 1);
    assert_eq!(f.unlock(&lp), Ok(340));
}

#[test]
fn shares_left_locked_can_vote_again_and_lock_until_the_new_deadline() {
    let f = Fx::new(700);
    let lp = f.lp(300);
    f.vote(&lp, f.propose(VOTING), true).unwrap();
    f.advance(VOTING + 1);
    let next = f.propose(VOTING);
    f.vote(&lp, next, true).unwrap();
    assert_eq!(f.votes_for(next), 300);
    assert_eq!(f.unlock(&lp), Err(DaoError::SharesStillLocked));
}

// ─── Getting the shares back ─────────────────────────────────────────────────

#[test]
fn unlock_works_once_and_only_after_the_deadline() {
    let f = Fx::new(700);
    let lp = f.lp(300);
    assert_eq!(f.unlock(&lp), Err(DaoError::NoLockedShares));
    let id = f.propose(VOTING);
    f.vote(&lp, id, true).unwrap();

    assert_eq!(f.unlock(&lp), Err(DaoError::SharesStillLocked));
    f.advance(VOTING); // the deadline ledger itself: voting is still open
    assert_eq!(f.unlock(&lp), Err(DaoError::SharesStillLocked));
    f.advance(1);
    assert_eq!(f.unlock(&lp), Ok(300));
    assert_eq!((f.wallet(&lp), f.locked(&lp), f.wallet(&f.dao.address)), (300, 0, 0));
    assert_eq!(f.unlock(&lp), Err(DaoError::NoLockedShares));

    // Really usable again.
    assert_eq!(f.vault.withdraw_reinsurance(&lp, &300), 300);
}

#[test]
fn shares_come_back_after_passed_failed_vetoed_and_unsettled_proposals() {
    #[derive(Debug, PartialEq)]
    enum End { Passed, Failed, Vetoed, Unsettled }
    for end in [End::Passed, End::Failed, End::Vetoed, End::Unsettled] {
        let f = Fx::new(600);
        let lp = f.lp(400);
        let id = f.propose(VOTING);
        f.vote(&lp, id, end != End::Failed).unwrap();
        if end == End::Vetoed {
            f.dao.veto_proposal(&f.dao_admin, &id, &String::from_str(&f.env, "test"));
        }
        f.advance(VOTING + 1);
        match end {
            End::Passed => assert_eq!(f.dao.execute_proposal(&id), ProposalStatus::TimelockPending),
            End::Failed => assert_eq!(f.dao.execute_proposal(&id), ProposalStatus::Failed),
            End::Vetoed => assert_eq!(f.dao.get_proposal_status(&id), ProposalStatus::Vetoed),
            End::Unsettled => {}
        }
        assert_eq!(f.unlock(&lp), Ok(400), "{end:?}");
        assert_eq!(f.wallet(&lp), 400, "{end:?}");
        if end == End::Passed {
            f.advance(8_640);
            f.dao.finalize_proposal(&f.dao_admin, &id);
            assert_eq!(f.vault.get_dispute_window(), 900);
        }
    }
}

#[test]
fn shares_come_back_after_the_vault_moves_to_another_dao() {
    let f = Fx::new(700);
    let lp = f.lp(300);
    f.vote(&lp, f.propose(VOTING), true).unwrap();
    f.link(&Address::generate(&f.env));
    f.advance(VOTING + 1);
    assert_eq!(f.unlock(&lp), Ok(300));
}

#[test]
fn each_voter_gets_back_exactly_their_own_shares() {
    let f = Fx::new(700);
    let (a, b) = (f.lp(120), f.lp(180));
    let id = f.propose(VOTING);
    f.vote(&a, id, true).unwrap();
    f.vote(&b, id, false).unwrap();
    f.advance(VOTING + 1);
    assert_eq!(f.unlock(&f.dao_admin), Err(DaoError::NoLockedShares));
    assert_eq!(f.unlock(&b), Ok(180));
    assert_eq!(f.wallet(&f.dao.address), 120);
    assert_eq!(f.unlock(&a), Ok(120));
    assert_eq!((f.wallet(&a), f.wallet(&b), f.wallet(&f.dao.address)), (120, 180, 0));
}

#[test]
fn total_shares_never_change() {
    let f = Fx::new(700);
    let lps = [f.lp(100), f.lp(90), f.lp(110)];
    let total = f.vault.get_total_reinsurance_shares();
    let check = |step: &str| {
        assert_eq!(f.vault.get_total_reinsurance_shares(), total, "{step}");
        let held: i128 = lps.iter().map(|lp| f.wallet(lp)).sum::<i128>() + f.wallet(&f.dao.address);
        assert_eq!(held, 300, "{step}");
        assert_eq!(lps.iter().map(|lp| f.locked(lp)).sum::<i128>(), f.wallet(&f.dao.address), "{step}");
    };
    let ids = [f.propose(VOTING), f.propose(2 * VOTING)];
    for (i, lp) in lps.iter().enumerate() {
        f.vote(lp, ids[i % 2], true).unwrap();
        check("vote");
    }
    f.vote(&lps[0], ids[1], false).unwrap();
    check("second vote");
    f.advance(VOTING + 1);
    for lp in &lps { let _ = f.unlock(lp); check("first unlock"); }
    f.advance(VOTING);
    for lp in &lps { let _ = f.unlock(lp); check("second unlock"); }
    assert_eq!(f.wallet(&f.dao.address), 0);
}

// ─── Authorization: normal wallets ───────────────────────────────────────────

#[test]
fn a_normal_wallet_signs_one_vote_that_covers_the_lock() {
    let f = Fx::new(700);
    let lp = f.lp(300);
    let id = f.propose(VOTING);
    let (dao, vault) = (f.dao.address.clone(), f.vault.address.clone());
    let lock = MockAuthInvoke { contract: &vault, fn_name: "transfer_shares", args: (&lp, &dao, 300i128).into_val(&f.env), sub_invokes: &[] };
    let try_vote = |sub: &[MockAuthInvoke]| {
        let invoke = MockAuthInvoke { contract: &dao, fn_name: "vote", args: (&lp, id, true).into_val(&f.env), sub_invokes: sub };
        f.dao.mock_auths(&[MockAuth { address: &lp, invoke: &invoke }]).try_vote(&lp, &id, &true).is_ok()
    };
    assert!(!try_vote(&[]), "a signature that does not mention the lock must not move shares");
    assert_eq!(f.wallet(&lp), 300);
    assert!(try_vote(&[lock]));
    assert_eq!(f.locked(&lp), 300);

    f.advance(VOTING + 1);
    let by = |who: &Address| {
        let invoke = MockAuthInvoke { contract: &dao, fn_name: "withdraw_locked_shares", args: (&lp,).into_val(&f.env), sub_invokes: &[] };
        f.dao.mock_auths(&[MockAuth { address: who, invoke: &invoke }]).try_withdraw_locked_shares(&lp).is_ok()
    };
    assert!(!by(&f.dao_admin), "the DAO admin cannot move a voter's shares");
    assert!(!by(&Address::generate(&f.env)), "nor can anyone else");
    assert!(by(&lp));
    assert_eq!(f.wallet(&lp), 300);
}

// ─── Authorization: a real passkey wallet with real P-256 signatures ─────────

struct Passkey {
    key: SigningKey,
    id: [u8; 16],
}

impl Passkey {
    fn new(seed: u8) -> Self {
        let mut scalar = [seed; 32];
        scalar[0] = 1;
        Passkey { key: SigningKey::from_bytes(&scalar.into()).unwrap(), id: [seed; 16] }
    }

    fn wallet(&self, env: &Env) -> Address {
        let point = self.key.verifying_key().to_encoded_point(false);
        let public_key: BytesN<65> = BytesN::from_array(env, point.as_bytes().try_into().unwrap());
        env.register(SmartWallet, (Bytes::from_array(env, &self.id), public_key))
    }

    /// The WebAuthn assertion a browser returns for this payload.
    fn sign(&self, env: &Env, payload: &[u8; 32]) -> Signatures {
        let mut auth_data = std::vec![0x49u8; 32];
        auth_data.extend_from_slice(&[0x05, 0, 0, 0, 1]); // user present and verified, counter
        let client_data = std::format!(r#"{{"type":"webauthn.get","challenge":"{}","origin":"https://www.tyfi.site"}}"#, base64url(payload));
        let mut message = auth_data.clone();
        message.extend_from_slice(&Sha256::digest(client_data.as_bytes()));
        let sig: EcdsaSignature = self.key.sign_prehash(&Sha256::digest(&message)).unwrap();
        let sig = sig.normalize_s().unwrap_or(sig);
        let mut map = Map::new(env);
        map.set(
            SignerKey::Secp256r1(Bytes::from_array(env, &self.id)),
            Signature::Secp256r1(Secp256r1Signature {
                authenticator_data: Bytes::from_slice(env, &auth_data),
                client_data_json: Bytes::from_slice(env, client_data.as_bytes()),
                signature: BytesN::from_array(env, &sig.to_bytes().into()),
            }),
        );
        Signatures(map)
    }
}

fn base64url(data: &[u8]) -> std::string::String {
    const ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    data.chunks(3)
        .flat_map(|c| {
            let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
            (0..=c.len()).map(move |i| ALPHABET[(n >> (18 - 6 * i) & 63) as usize] as char)
        })
        .collect()
}

fn sc<T: IntoVal<Env, Val>>(env: &Env, v: T) -> ScVal {
    ScVal::try_from_val(env, &v.into_val(env)).unwrap()
}

fn sc_address(env: &Env, a: &Address) -> ScAddress {
    let ScVal::Address(a) = sc(env, a.clone()) else { panic!() };
    a
}

fn invocation(env: &Env, contract: &Address, name: &str, args: std::vec::Vec<ScVal>, sub: std::vec::Vec<SorobanAuthorizedInvocation>) -> SorobanAuthorizedInvocation {
    SorobanAuthorizedInvocation {
        function: SorobanAuthorizedFunction::ContractFn(InvokeContractArgs {
            contract_address: sc_address(env, contract),
            function_name: name.try_into().unwrap(),
            args: args.try_into().unwrap(),
        }),
        sub_invocations: sub.try_into().unwrap(),
    }
}

/// Install one passkey-signed authorization entry, as the app and relayer do.
fn authorize(env: &Env, wallet: &Address, passkey: &Passkey, nonce: i64, root: SorobanAuthorizedInvocation) {
    let expiration = env.ledger().sequence() + 60;
    let preimage = HashIdPreimage::SorobanAuthorization(HashIdPreimageSorobanAuthorization {
        network_id: xdr::Hash(env.ledger().network_id().to_array()),
        nonce,
        signature_expiration_ledger: expiration,
        invocation: root.clone(),
    });
    let payload: [u8; 32] = Sha256::digest(preimage.to_xdr(Limits::none()).unwrap()).into();
    env.set_auths(&[SorobanAuthorizationEntry {
        credentials: SorobanCredentials::Address(SorobanAddressCredentials {
            address: sc_address(env, wallet),
            nonce,
            signature_expiration_ledger: expiration,
            signature: sc(env, passkey.sign(env, &payload)),
        }),
        root_invocation: root,
    }]);
}

#[test]
fn a_passkey_wallet_locks_and_unlocks_with_one_approval_each() {
    let f = Fx::new(700);
    let env = &f.env;
    let (owner, stranger) = (Passkey::new(7), Passkey::new(9));
    let wallet = owner.wallet(env);
    f.deposit(&wallet, 300);
    let id = f.propose(VOTING);

    let vote = || {
        let lock = invocation(env, &f.vault.address, "transfer_shares", std::vec![sc(env, &wallet), sc(env, &f.dao.address), sc(env, 300i128)], std::vec![]);
        invocation(env, &f.dao.address, "vote", std::vec![sc(env, &wallet), sc(env, id), sc(env, true)], std::vec![lock])
    };
    authorize(env, &wallet, &stranger, 1, vote());
    assert!(f.dao.try_vote(&wallet, &id, &true).is_err(), "another passkey cannot vote for this wallet");
    authorize(env, &wallet, &owner, 2, vote());
    f.dao.vote(&wallet, &id, &true);
    assert_eq!((f.wallet(&wallet), f.locked(&wallet), f.votes_for(id)), (0, 300, 300));

    f.advance(VOTING + 1);
    let unlock = || invocation(env, &f.dao.address, "withdraw_locked_shares", std::vec![sc(env, &wallet)], std::vec![]);
    authorize(env, &wallet, &stranger, 3, unlock());
    assert!(f.dao.try_withdraw_locked_shares(&wallet).is_err(), "another passkey cannot take the shares");
    authorize(env, &wallet, &owner, 4, unlock());
    assert_eq!(f.dao.withdraw_locked_shares(&wallet), 300);
    assert_eq!((f.wallet(&wallet), f.locked(&wallet)), (300, 0));
}

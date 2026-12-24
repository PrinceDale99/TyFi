//! Payout circuit breaker: every consensus is held for a dispute window, opens
//! by itself afterwards, and can be cancelled by the guardians until then.

extern crate std;

use super::*;
use crate::test::{pass_dispute_window, set_oracle_active};
use crate::test_guardian::{digest, guardian_sigs, vault, xdr_bytes, Key};
use crate::test_lockout::*;
use soroban_sdk::{testutils::{Address as _, Events, Ledger}, vec, Address, Env, Vec};

const DAY: u64 = 86_400;
const WEEK: u64 = 7 * DAY;

fn set_window(f: &Fx, secs: u64) {
    f.env.as_contract(&f.id, || f.env.storage().instance().set(&DataKey::DisputeWindowSecs, &secs));
}

fn hold(f: &Fx, typhoon: &str, region: &str) -> Option<ConsensusHold> {
    f.client.get_consensus_hold(&sym(&f.env, typhoon), &sym(&f.env, region))
}

fn claimable(f: &Fx, typhoon: &str, region: &str) -> bool {
    f.client.is_claimable(&sym(&f.env, typhoon), &sym(&f.env, region))
}

fn policy_active(f: &Fx, farm: &str) -> bool {
    f.client.get_farm_policy(&f.farmer, &sym(&f.env, farm), &sym(&f.env, "Wet2026")).unwrap().is_active
}

/// One insured farm in Luzon and a 600 s window.
fn insured() -> Fx {
    let f = fx();
    set_window(&f, 600);
    assert_eq!(subscribe(&f, "Farm1", "Luzon", "Wet2026"), Ok(()));
    f
}

// --- hold creation and automatic release ---------------------------------------

#[test]
fn a_report_creates_a_hold_and_blocks_claims() {
    let f = insured();
    assert!(hold(&f, "YOLANDA", "Luzon").is_none());
    assert!(!claimable(&f, "YOLANDA", "Luzon"));
    consensus(&f, "YOLANDA", "Luzon");
    assert_eq!(
        hold(&f, "YOLANDA", "Luzon"),
        Some(ConsensusHold { release_at: T0 + 600, cancelled: false, created_at: T0, released: false })
    );
    // The values stay readable during the hold, for the UI.
    assert_eq!(f.client.get_consensus_damage_percentage(&sym(&f.env, "YOLANDA"), &sym(&f.env, "Luzon")), Some(100));

    let (farmer, pool) = (f.token.balance(&f.farmer), f.token.balance(&f.id));
    for ts in [T0, T0 + 599] {
        at(&f, ts);
        assert!(!claimable(&f, "YOLANDA", "Luzon"));
        assert_eq!(claim(&f, "Farm1", "Wet2026", "YOLANDA"), Err(Ok(Error::PayoutHeld)));
    }
    assert_eq!((f.token.balance(&f.farmer), f.token.balance(&f.id)), (farmer, pool));
    assert!(policy_active(&f, "Farm1"));
}

#[test]
fn the_payout_opens_by_itself_at_release_at_and_pays_the_full_amount() {
    let f = insured();
    consensus(&f, "YOLANDA", "Luzon");
    at(&f, T0 + 600); // exactly release_at; nobody called finalize_hold
    assert!(claimable(&f, "YOLANDA", "Luzon"));
    let before = f.token.balance(&f.farmer);
    assert_eq!(claim(&f, "Farm1", "Wet2026", "YOLANDA"), Ok(1_000)); // premium 100 x 10
    assert_eq!(f.token.balance(&f.farmer), before + 1_000);
    assert!(!policy_active(&f, "Farm1"));
}

#[test]
fn the_window_defaults_to_24_hours() {
    let f = fx();
    assert_eq!(f.client.get_dispute_window(), DAY);
    consensus(&f, "YOLANDA", "Luzon");
    assert_eq!(hold(&f, "YOLANDA", "Luzon").unwrap().release_at, T0 + DAY);
}

#[test]
fn holds_are_separate_per_typhoon_and_region() {
    let f = insured();
    consensus(&f, "YOLANDA", "Luzon");
    at(&f, T0 + 300);
    consensus(&f, "YOLANDA", "Visayas");
    consensus(&f, "ODETTE", "Luzon");
    at(&f, T0 + 600);
    assert!(claimable(&f, "YOLANDA", "Luzon"));
    assert!(!claimable(&f, "YOLANDA", "Visayas"));
    assert!(!claimable(&f, "ODETTE", "Luzon"));
}

#[test]
fn with_quorum_2_the_hold_starts_at_the_second_report() {
    let f = insured();
    f.env.as_contract(&f.id, || f.env.storage().instance().set(&DataKey::QuorumThreshold, &2u32));
    let second = Address::generate(&f.env);
    set_oracle_active(&f.env, &f.id, &second, true);
    consensus(&f, "YOLANDA", "Luzon");
    assert!(hold(&f, "YOLANDA", "Luzon").is_none());
    at(&f, T0 + 100);
    f.client.submit_weather_report(&second, &sym(&f.env, "YOLANDA"), &sym(&f.env, "Luzon"), &100, &150);
    assert_eq!(hold(&f, "YOLANDA", "Luzon").unwrap().release_at, T0 + 700);
}

#[test]
fn mainnet_mode_single_oracle_consensus_is_held_too() {
    let f = insured();
    f.env.as_contract(&f.id, || f.env.storage().instance().set(&DataKey::IsMainnetMode, &true));
    consensus(&f, "YOLANDA", "Luzon");
    assert_eq!(claim(&f, "Farm1", "Wet2026", "YOLANDA"), Err(Ok(Error::PayoutHeld)));
    pass_dispute_window(&f.env, &f.client, &sym(&f.env, "YOLANDA"), &sym(&f.env, "Luzon"));
    assert_eq!(claim(&f, "Farm1", "Wet2026", "YOLANDA"), Ok(1_000));
}

// --- dispute window setters ----------------------------------------------------

/// Admin signatures for `set_dispute_window`, bound to `secs`.
fn window_sigs(env: &Env, client: &TyphoonVaultClient, signers: &[&Key], secs: u64) -> Sigs {
    let mut fn_name = b"set_dispute_window".to_vec();
    fn_name.extend_from_slice(&digest_of_args(env, secs));
    let d = digest(client.admin_nonce(), &fn_name, &[]);
    let mut sigs = Vec::new(env);
    for s in signers {
        sigs.push_back(s.sign(env, d));
    }
    sigs
}

fn digest_of_args(env: &Env, secs: u64) -> [u8; 32] {
    use sha2::Digest;
    sha2::Sha256::digest(xdr_bytes(&(secs,).to_xdr(env))).into()
}

#[test]
fn admin_sets_the_window_within_60_seconds_and_7_days() {
    let env = Env::default();
    let (client, _id, a) = vault(&env);
    let try_set = |secs: u64| client.try_set_dispute_window(&window_sigs(&env, &client, &[&a[0], &a[1]], secs), &secs);
    for bad in [0, 59, WEEK + 1, u64::MAX] {
        assert_eq!(try_set(bad), Err(Ok(Error::InvalidAmount)), "{bad}");
    }
    assert_eq!(client.get_dispute_window(), DAY);
    for good in [60, 600, WEEK] {
        assert_eq!(try_set(good), Ok(Ok(())), "{good}");
        assert_eq!(client.get_dispute_window(), good);
    }
}

#[test]
fn a_window_signature_is_bound_to_its_value() {
    let env = Env::default();
    let (client, _id, a) = vault(&env);
    let for_a_day = window_sigs(&env, &client, &[&a[0], &a[1]], DAY);
    assert!(client.try_set_dispute_window(&for_a_day, &60).is_err(), "signed for a day, sent as 60 s");
    assert_eq!(client.get_dispute_window(), DAY);
    assert_eq!(client.admin_nonce(), 0, "a rejected call must not use the nonce");
    client.set_dispute_window(&for_a_day, &DAY);
    assert!(client.try_set_dispute_window(&for_a_day, &DAY).is_err(), "replay");
}

#[test]
fn set_dispute_window_needs_the_admin_threshold() {
    let env = Env::default();
    let (client, _id, a) = vault(&env);
    let one = window_sigs(&env, &client, &[&a[0]], 600);
    assert_eq!(client.try_set_dispute_window(&one, &600), Err(Ok(Error::InsufficientSignatures)));
    let g = guardians();
    let by_guardians = window_sigs(&env, &client, &[&g[0], &g[1]], 600);
    assert_eq!(client.try_set_dispute_window(&by_guardians, &600), Err(Ok(Error::InsufficientSignatures)));
}

#[test]
fn the_dao_setter_needs_the_dao_and_keeps_the_bounds() {
    let env = Env::default();
    let (client, id, _a) = vault(&env);
    env.mock_all_auths();
    assert_eq!(client.try_dao_update_dispute_window(&600), Err(Ok(Error::Unauthorized)), "no DAO configured");

    let dao = Address::generate(&env);
    env.as_contract(&id, || env.storage().instance().set(&DataKey::DaoAddress, &dao));
    env.set_auths(&[]);
    assert!(client.try_dao_update_dispute_window(&600).is_err(), "caller is not the DAO");
    assert_eq!(client.get_dispute_window(), DAY);

    env.mock_all_auths();
    client.dao_update_dispute_window(&600);
    assert_eq!(env.auths()[0].0, dao, "it is the DAO's authorization that was required");
    assert_eq!(client.get_dispute_window(), 600);
    for bad in [59, WEEK + 1] {
        assert_eq!(client.try_dao_update_dispute_window(&bad), Err(Ok(Error::InvalidAmount)));
    }
}

#[test]
fn changing_the_window_never_moves_an_existing_hold() {
    let f = insured();
    consensus(&f, "YOLANDA", "Luzon");
    let before = hold(&f, "YOLANDA", "Luzon");
    let dao = Address::generate(&f.env);
    f.env.as_contract(&f.id, || f.env.storage().instance().set(&DataKey::DaoAddress, &dao));

    f.client.dao_update_dispute_window(&60);
    assert_eq!(hold(&f, "YOLANDA", "Luzon"), before);
    at(&f, T0 + 60);
    assert_eq!(claim(&f, "Farm1", "Wet2026", "YOLANDA"), Err(Ok(Error::PayoutHeld)), "a shorter window must not release it early");

    f.client.dao_update_dispute_window(&WEEK);
    assert_eq!(hold(&f, "YOLANDA", "Luzon"), before);
    at(&f, T0 + 600);
    assert_eq!(claim(&f, "Farm1", "Wet2026", "YOLANDA"), Ok(1_000), "a longer window must not delay it");
}

// --- guardian cancel -----------------------------------------------------------

const CANCEL: &[u8] = b"guardian_cancel_hold";

fn cancel_sigs(f: &Fx, signers: &[&Key], typhoon: &str, region: &str) -> Sigs {
    let args = (sym(&f.env, typhoon), sym(&f.env, region)).to_xdr(&f.env);
    guardian_sigs(&f.env, f.client.get_guardian_nonce(), CANCEL, &args, signers)
}

type CallResult = Result<(), Result<Error, soroban_sdk::InvokeError>>;

fn cancel(f: &Fx, sigs: &Sigs, typhoon: &str, region: &str) -> CallResult {
    f.client.try_guardian_cancel_hold(sigs, &sym(&f.env, typhoon), &sym(&f.env, region)).map(|r| r.unwrap())
}

fn finalize(f: &Fx, typhoon: &str, region: &str) -> CallResult {
    f.client.try_finalize_hold(&sym(&f.env, typhoon), &sym(&f.env, region)).map(|r| r.unwrap())
}

/// `insured()` plus 2-of-3 guardians and a held YOLANDA consensus in Luzon.
fn held() -> (Fx, [Key; 3]) {
    let f = insured();
    let g = guardians();
    install_guardians(&f, &[&g[0], &g[1], &g[2]], 2);
    consensus(&f, "YOLANDA", "Luzon");
    (f, g)
}

#[test]
fn two_guardians_cancel_a_hold_and_nothing_else_changes() {
    let (f, g) = held();
    let money = |f: &Fx| (
        f.token.balance(&f.farmer),
        f.token.balance(&f.id),
        f.client.get_total_reinsurance_deposited(),
        f.client.get_total_outstanding_coverage(),
        f.client.get_subsidy_balance(),
    );
    let policy = |f: &Fx| f.client.get_farm_policy(&f.farmer, &sym(&f.env, "Farm1"), &sym(&f.env, "Wet2026"));
    let (money_before, policy_before) = (money(&f), policy(&f));

    at(&f, T0 + 599); // last second of the window
    assert_eq!(cancel(&f, &cancel_sigs(&f, &[&g[0], &g[2]], "YOLANDA", "Luzon"), "YOLANDA", "Luzon"), Ok(()));
    assert_eq!(
        f.env.events().all(),
        vec![&f.env, (
            f.id.clone(),
            (Symbol::new(&f.env, "hold_cancelled"), sym(&f.env, "YOLANDA"), sym(&f.env, "Luzon")).into_val(&f.env),
            (T0 + 599).into_val(&f.env),
        )],
        "one event, and no token transfer"
    );
    assert_eq!(
        hold(&f, "YOLANDA", "Luzon"),
        Some(ConsensusHold { release_at: T0 + 600, cancelled: true, created_at: T0, released: false })
    );

    // Unclaimable now, after the window, and long after it.
    for ts in [T0 + 599, T0 + 600, T0 + 365 * DAY] {
        at(&f, ts);
        assert!(!claimable(&f, "YOLANDA", "Luzon"));
        assert_eq!(claim(&f, "Farm1", "Wet2026", "YOLANDA"), Err(Ok(Error::PayoutCancelled)));
    }
    assert_eq!((money(&f), policy(&f)), (money_before, policy_before));
    assert!(policy_active(&f, "Farm1"));
}

#[test]
fn cancel_needs_two_distinct_guardians() {
    let (f, g) = held();
    let outsider = Key::new(99);
    let mut dup = cancel_sigs(&f, &[&g[0]], "YOLANDA", "Luzon");
    dup.push_back(dup.get(0).unwrap());
    let cases: [(&str, Sigs, Error); 4] = [
        ("none", Vec::new(&f.env), Error::InsufficientSignatures),
        ("one", cancel_sigs(&f, &[&g[0]], "YOLANDA", "Luzon"), Error::InsufficientSignatures),
        ("duplicate", dup, Error::Unauthorized),
        ("outsider", cancel_sigs(&f, &[&g[0], &outsider], "YOLANDA", "Luzon"), Error::Unauthorized),
    ];
    for (name, sigs, err) in cases {
        assert_eq!(cancel(&f, &sigs, "YOLANDA", "Luzon"), Err(Ok(err)), "{name}");
    }
    assert!(!hold(&f, "YOLANDA", "Luzon").unwrap().cancelled);
    assert_eq!(f.client.get_guardian_nonce(), 0);
}

#[test]
fn cancel_without_guardians_configured_is_rejected() {
    let f = insured();
    consensus(&f, "YOLANDA", "Luzon");
    let g = guardians();
    assert_eq!(cancel(&f, &cancel_sigs(&f, &[&g[0], &g[1]], "YOLANDA", "Luzon"), "YOLANDA", "Luzon"), Err(Ok(Error::GuardianNotSet)));
}

#[test]
fn guardians_have_no_power_once_the_window_ends() {
    let (f, g) = held();
    at(&f, T0 + 600);
    let sigs = cancel_sigs(&f, &[&g[0], &g[1]], "YOLANDA", "Luzon");
    assert_eq!(cancel(&f, &sigs, "YOLANDA", "Luzon"), Err(Ok(Error::HoldNotCancellable)));
    assert_eq!(claim(&f, "Farm1", "Wet2026", "YOLANDA"), Ok(1_000));
}

#[test]
fn cancel_reports_missing_and_already_cancelled_holds() {
    let (f, g) = held();
    let two = [&g[0], &g[1]];
    assert_eq!(cancel(&f, &cancel_sigs(&f, &two, "ODETTE", "Luzon"), "ODETTE", "Luzon"), Err(Ok(Error::HoldNotFound)));
    assert_eq!(cancel(&f, &cancel_sigs(&f, &two, "YOLANDA", "Luzon"), "YOLANDA", "Luzon"), Ok(()));
    // Freshly signed with the new nonce, so this is not the replay case.
    assert_eq!(cancel(&f, &cancel_sigs(&f, &two, "YOLANDA", "Luzon"), "YOLANDA", "Luzon"), Err(Ok(Error::HoldNotCancellable)));
}

#[test]
fn cancel_signatures_are_bound_to_typhoon_and_region() {
    let (f, g) = held();
    for (t, r) in [("ODETTE", "Luzon"), ("YOLANDA", "Visayas"), ("ODETTE", "Visayas")] {
        consensus(&f, t, r);
    }
    let sigs = cancel_sigs(&f, &[&g[0], &g[1]], "YOLANDA", "Luzon");
    for (t, r) in [("ODETTE", "Luzon"), ("YOLANDA", "Visayas"), ("ODETTE", "Visayas")] {
        assert!(cancel(&f, &sigs, t, r).is_err(), "{t}/{r}");
        assert!(!hold(&f, t, r).unwrap().cancelled);
    }
    assert_eq!(cancel(&f, &sigs, "YOLANDA", "Luzon"), Ok(()), "still valid for the call they were made for");
}

#[test]
fn cancel_signatures_cannot_be_replayed() {
    let (f, g) = held();
    let sigs = cancel_sigs(&f, &[&g[0], &g[1]], "YOLANDA", "Luzon");
    assert_eq!(cancel(&f, &sigs, "YOLANDA", "Luzon"), Ok(()));
    assert_eq!(f.client.get_guardian_nonce(), 1);
    // Reset the flag by hand: only the spent nonce can now stop the replay.
    f.env.as_contract(&f.id, || {
        let key = DataKey::ConsensusHold(sym(&f.env, "YOLANDA"), sym(&f.env, "Luzon"));
        let mut h: ConsensusHold = f.env.storage().persistent().get(&key).unwrap();
        h.cancelled = false;
        f.env.storage().persistent().set(&key, &h);
    });
    assert!(cancel(&f, &sigs, "YOLANDA", "Luzon").is_err());
    assert!(!hold(&f, "YOLANDA", "Luzon").unwrap().cancelled);
}

// --- finalize_hold ---------------------------------------------------------------

#[test]
fn finalize_announces_the_release_once_and_only_after_the_window() {
    let (f, _g) = held();
    f.env.set_auths(&[]); // permissionless: no authorization of any kind
    assert_eq!(finalize(&f, "ODETTE", "Luzon"), Err(Ok(Error::HoldNotFound)));
    at(&f, T0 + 599);
    assert_eq!(finalize(&f, "YOLANDA", "Luzon"), Err(Ok(Error::PayoutHeld)));
    assert!(!hold(&f, "YOLANDA", "Luzon").unwrap().released);

    at(&f, T0 + 700);
    assert_eq!(finalize(&f, "YOLANDA", "Luzon"), Ok(()));
    assert_eq!(
        f.env.events().all(),
        vec![&f.env, (
            f.id.clone(),
            (Symbol::new(&f.env, "hold_released"), sym(&f.env, "YOLANDA"), sym(&f.env, "Luzon")).into_val(&f.env),
            (T0 + 600).into_val(&f.env),
        )]
    );
    assert_eq!(finalize(&f, "YOLANDA", "Luzon"), Ok(()));
    assert_eq!(f.env.events().all(), vec![&f.env], "the second call is silent");

    f.env.mock_all_auths();
    assert_eq!(claim(&f, "Farm1", "Wet2026", "YOLANDA"), Ok(1_000));
}

#[test]
fn finalize_refuses_a_cancelled_hold() {
    let (f, g) = held();
    assert_eq!(cancel(&f, &cancel_sigs(&f, &[&g[0], &g[1]], "YOLANDA", "Luzon"), "YOLANDA", "Luzon"), Ok(()));
    for ts in [T0, T0 + 600] {
        at(&f, ts);
        assert_eq!(finalize(&f, "YOLANDA", "Luzon"), Err(Ok(Error::PayoutCancelled)));
    }
}

#[test]
fn claims_ignore_the_released_flag() {
    let (f, _g) = held();
    f.env.as_contract(&f.id, || {
        let key = DataKey::ConsensusHold(sym(&f.env, "YOLANDA"), sym(&f.env, "Luzon"));
        let mut h: ConsensusHold = f.env.storage().persistent().get(&key).unwrap();
        h.released = true;
        f.env.storage().persistent().set(&key, &h);
    });
    assert_eq!(claim(&f, "Farm1", "Wet2026", "YOLANDA"), Err(Ok(Error::PayoutHeld)));
}

// --- re-reporting after a cancel -------------------------------------------------

/// Reports for YOLANDA in Luzon as `oracle`.
fn report(f: &Fx, oracle: &Address, damage: u32, wind: u32) -> CallResult {
    f.client
        .try_submit_weather_report(oracle, &sym(&f.env, "YOLANDA"), &sym(&f.env, "Luzon"), &damage, &wind)
        .map(|r| r.unwrap())
}

fn cancel_yolanda(f: &Fx, g: &[Key; 3]) {
    assert_eq!(cancel(f, &cancel_sigs(f, &[&g[0], &g[1]], "YOLANDA", "Luzon"), "YOLANDA", "Luzon"), Ok(()));
}

fn damage(f: &Fx) -> Option<u32> {
    f.client.get_consensus_damage_percentage(&sym(&f.env, "YOLANDA"), &sym(&f.env, "Luzon"))
}

fn another_oracle(f: &Fx) -> Address {
    let o = Address::generate(&f.env);
    set_oracle_active(&f.env, &f.id, &o, true);
    o
}

fn set_quorum(f: &Fx, quorum: u32) {
    f.env.as_contract(&f.id, || f.env.storage().instance().set(&DataKey::QuorumThreshold, &quorum));
}

#[test]
fn a_new_report_after_a_cancel_gets_its_own_full_window() {
    let (f, g) = held(); // 100% damage at T0
    at(&f, T0 + 100);
    cancel_yolanda(&f, &g);
    at(&f, T0 + 5_000);
    assert_eq!(report(&f, &f.oracle, 40, 95), Ok(()));
    assert_eq!(
        hold(&f, "YOLANDA", "Luzon"),
        Some(ConsensusHold { release_at: T0 + 5_600, cancelled: false, created_at: T0 + 5_000, released: false })
    );
    assert_eq!(damage(&f), Some(40));
    at(&f, T0 + 5_599);
    assert_eq!(claim(&f, "Farm1", "Wet2026", "YOLANDA"), Err(Ok(Error::PayoutHeld)));
    at(&f, T0 + 5_600);
    assert_eq!(claim(&f, "Farm1", "Wet2026", "YOLANDA"), Ok(400), "pays the new 40%, not the cancelled 100%");
}

#[test]
fn the_new_consensus_can_be_cancelled_again() {
    let (f, g) = held();
    cancel_yolanda(&f, &g);
    assert_eq!(report(&f, &f.oracle, 90, 150), Ok(()));
    cancel_yolanda(&f, &g);
    at(&f, T0 + DAY);
    assert_eq!(claim(&f, "Farm1", "Wet2026", "YOLANDA"), Err(Ok(Error::PayoutCancelled)));
}

#[test]
fn a_live_consensus_still_cannot_be_overwritten() {
    let (f, _g) = held();
    assert_eq!(report(&f, &f.oracle, 10, 80), Err(Ok(Error::AlreadyInitialized)));
    at(&f, T0 + DAY); // released
    assert_eq!(report(&f, &f.oracle, 10, 80), Err(Ok(Error::AlreadyInitialized)));
    assert_eq!(damage(&f), Some(100));
}

#[test]
fn a_non_oracle_cannot_clear_a_cancelled_consensus() {
    let (f, g) = held();
    cancel_yolanda(&f, &g);
    let before = hold(&f, "YOLANDA", "Luzon");
    let stranger = Address::generate(&f.env);
    assert_eq!(report(&f, &stranger, 100, 200), Err(Ok(Error::Unauthorized)));
    // A removed oracle is a stranger too.
    set_oracle_active(&f.env, &f.id, &f.oracle, false);
    assert_eq!(report(&f, &f.oracle, 100, 200), Err(Ok(Error::Unauthorized)));
    assert_eq!(hold(&f, "YOLANDA", "Luzon"), before);
    assert_eq!(claim(&f, "Farm1", "Wet2026", "YOLANDA"), Err(Ok(Error::PayoutCancelled)));
}

#[test]
fn an_invalid_report_leaves_the_cancelled_state_untouched() {
    let (f, g) = held();
    cancel_yolanda(&f, &g);
    assert_eq!(report(&f, &f.oracle, 101, 150), Err(Ok(Error::InvalidAmount)));
    assert_eq!(claim(&f, "Farm1", "Wet2026", "YOLANDA"), Err(Ok(Error::PayoutCancelled)));
}

#[test]
fn quorum_2_needs_two_new_reports_and_nothing_old_leaks_in() {
    let f = insured();
    let g = guardians();
    install_guardians(&f, &[&g[0], &g[1], &g[2]], 2);
    set_quorum(&f, 2);
    let (b, c) = (another_oracle(&f), another_oracle(&f));
    assert_eq!(report(&f, &f.oracle, 100, 200), Ok(()));
    assert_eq!(report(&f, &b, 100, 200), Ok(()));
    assert_eq!(damage(&f), Some(100));
    cancel_yolanda(&f, &g);

    // First new report: the cancelled round is gone and one report is not
    // a quorum, although two oracles had reported before.
    at(&f, T0 + 1_000);
    assert_eq!(report(&f, &c, 20, 90), Ok(()));
    assert_eq!(hold(&f, "YOLANDA", "Luzon"), None);
    assert_eq!(damage(&f), None);
    f.env.as_contract(&f.id, || {
        let s = f.env.storage().persistent();
        let (t, r) = (sym(&f.env, "YOLANDA"), sym(&f.env, "Luzon"));
        assert_eq!(s.get(&DataKey::ReportedOracles(t.clone(), r.clone())), Some(vec![&f.env, c.clone()]));
        for old in [&f.oracle, &b] {
            assert!(!s.has(&DataKey::Report(t.clone(), r.clone(), old.clone())));
        }
        assert!(!s.has(&DataKey::ConsensusReached(t.clone(), r.clone())));
        assert!(!s.has(&DataKey::ConsensusDamagePercentage(t.clone(), r.clone())));
        assert!(!s.has(&DataKey::OracleWindSpeed(t.clone(), r.clone())));
        assert!(!s.has(&DataKey::ConsensusAt(t, r)));
    });
    at(&f, T0 + 10 * DAY);
    assert_eq!(claim(&f, "Farm1", "Wet2026", "YOLANDA"), Err(Ok(Error::NoConsensus)), "waiting does not open a half-reported storm");

    // Second new report: average of the two new readings only.
    assert_eq!(report(&f, &b, 40, 100), Ok(()));
    assert_eq!(damage(&f), Some(30));
    assert_eq!(hold(&f, "YOLANDA", "Luzon").unwrap().release_at, T0 + 10 * DAY + 600);
    assert_eq!(claim(&f, "Farm1", "Wet2026", "YOLANDA"), Err(Ok(Error::PayoutHeld)));
    at(&f, T0 + 10 * DAY + 600);
    assert_eq!(claim(&f, "Farm1", "Wet2026", "YOLANDA"), Ok(300));
}

#[test]
fn mainnet_mode_can_re_report_after_a_cancel() {
    let (f, g) = held();
    f.env.as_contract(&f.id, || f.env.storage().instance().set(&DataKey::IsMainnetMode, &true));
    cancel_yolanda(&f, &g);
    let stranger = another_oracle(&f); // active in the testnet list, but not the single oracle
    assert_eq!(report(&f, &stranger, 50, 120), Err(Ok(Error::Unauthorized)));
    assert_eq!(report(&f, &f.oracle, 50, 120), Ok(()));
    at(&f, T0 + 600);
    assert_eq!(claim(&f, "Farm1", "Wet2026", "YOLANDA"), Ok(500));
}

#[test]
fn clearing_one_typhoon_leaves_the_others_alone() {
    let (f, g) = held();
    consensus(&f, "ODETTE", "Luzon");
    consensus(&f, "YOLANDA", "Visayas");
    let others = (hold(&f, "ODETTE", "Luzon"), hold(&f, "YOLANDA", "Visayas"));
    cancel_yolanda(&f, &g);
    assert_eq!(report(&f, &f.oracle, 40, 95), Ok(()));
    assert_eq!((hold(&f, "ODETTE", "Luzon"), hold(&f, "YOLANDA", "Visayas")), others);
}

#[test]
fn a_re_report_is_judged_on_its_own_time_for_the_waiting_period() {
    // Farm2 is bought after the first report. The re-report replaces
    // ConsensusAt, so Farm2 qualifies only if its own wait ended by then.
    let (f, g) = held();
    set_wait(&f, 1_000);
    at(&f, T0 + 10);
    assert_eq!(subscribe(&f, "Farm2", "Luzon", "Wet2026"), Ok(()));
    cancel_yolanda(&f, &g);
    at(&f, T0 + 500);
    assert_eq!(report(&f, &f.oracle, 100, 150), Ok(()));
    release(&f, "YOLANDA", "Luzon");
    assert_eq!(claim(&f, "Farm2", "Wet2026", "YOLANDA"), Err(Ok(Error::PolicyInWaitingPeriod)));
    assert_eq!(claim(&f, "Farm1", "Wet2026", "YOLANDA"), Ok(1_000));
}

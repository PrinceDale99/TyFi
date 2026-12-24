//! Approaching-storm lock-out, policy waiting period and guardian backup.

use super::*;
use crate::test::{pass_dispute_window, set_farmer_verified, set_oracle_active, setup};
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token, Address, Env, Symbol,
};

pub(crate) const T0: u64 = 1_000_000;
const DAY: u64 = 86_400;

pub(crate) struct Fx {
    pub env: Env,
    pub client: TyphoonVaultClient<'static>,
    pub id: Address,
    pub oracle: Address,
    pub farmer: Address,
    pub token: token::Client<'static>,
    pub minter: token::StellarAssetClient<'static>,
}

/// Verified farmer with 1_000 XLM, an active oracle, a funded pool, and the
/// ledger clock at T0. The waiting period is 0 (setup() default for tests).
pub(crate) fn fx() -> Fx {
    let (env, client, id, oracle, _xlm, token, minter) = setup();
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = T0);
    set_oracle_active(&env, &id, &oracle, true);
    let farmer = Address::generate(&env);
    set_farmer_verified(&env, &id, &farmer, true);
    let lp = Address::generate(&env);
    minter.mint(&lp, &50_000);
    client.deposit_reinsurance(&lp, &50_000);
    minter.mint(&farmer, &1_000);
    Fx { env, client, id, oracle, farmer, token, minter }
}

pub(crate) fn sym(env: &Env, s: &str) -> Symbol {
    Symbol::new(env, s)
}

fn set_alert(f: &Fx, region: &str, secs_ahead: u64) {
    f.client.set_storm_alert(&f.oracle, &sym(&f.env, region), &sym(&f.env, "YOLANDA"), &(T0 + secs_ahead));
}

pub(crate) fn subscribe(f: &Fx, farm: &str, region: &str, season: &str) -> Result<(), Result<Error, soroban_sdk::InvokeError>> {
    f.client
        .try_subscribe(&f.farmer, &sym(&f.env, farm), &sym(&f.env, region), &sym(&f.env, season), &100)
        .map(|r| r.unwrap())
}

// --- 1. Active alert blocks subscribe, nothing moves -------------------------

#[test]
fn active_alert_blocks_subscribe_and_moves_no_funds() {
    let f = fx();
    set_alert(&f, "Luzon", DAY);

    let farmer_before = f.token.balance(&f.farmer);
    let vault_before = f.token.balance(&f.id);
    let coverage_before = f.client.get_total_outstanding_coverage();

    assert_eq!(subscribe(&f, "Farm1", "Luzon", "Wet2026"), Err(Ok(Error::RegionLockedOut)));

    assert_eq!(f.token.balance(&f.farmer), farmer_before);
    assert_eq!(f.token.balance(&f.id), vault_before);
    assert_eq!(f.client.get_total_outstanding_coverage(), coverage_before);
    assert!(f.client.get_farm_policy(&f.farmer, &sym(&f.env, "Farm1"), &sym(&f.env, "Wet2026")).is_none());
    assert_eq!(f.client.get_farmer_farms(&f.farmer).len(), 0);
}

#[test]
fn get_storm_alert_returns_what_the_oracle_set() {
    let f = fx();
    set_alert(&f, "Luzon", DAY);
    let a = f.client.get_storm_alert(&sym(&f.env, "Luzon")).expect("alert");
    assert_eq!(a.typhoon_id, sym(&f.env, "YOLANDA"));
    assert_eq!(a.set_at, T0);
    assert_eq!(a.expires_at, T0 + DAY);
    assert_eq!(a.set_by, f.oracle);
}

// --- 2. Alert is per region ----------------------------------------------------

#[test]
fn alert_for_region_a_does_not_block_region_b() {
    let f = fx();
    set_alert(&f, "Luzon", DAY);
    assert_eq!(subscribe(&f, "Farm1", "Visayas", "Wet2026"), Ok(()));
    assert!(f.client.get_storm_alert(&sym(&f.env, "Visayas")).is_none());
}

// --- 3. Expired alert does not block ------------------------------------------

#[test]
fn expired_alert_does_not_block_and_reads_as_absent() {
    let f = fx();
    set_alert(&f, "Luzon", 3_600);
    assert_eq!(subscribe(&f, "Farm1", "Luzon", "Wet2026"), Err(Ok(Error::RegionLockedOut)));

    f.env.ledger().with_mut(|l| l.timestamp = T0 + 3_599);
    assert!(f.client.get_storm_alert(&sym(&f.env, "Luzon")).is_some());

    // expires_at itself counts as expired.
    f.env.ledger().with_mut(|l| l.timestamp = T0 + 3_600);
    assert!(f.client.get_storm_alert(&sym(&f.env, "Luzon")).is_none());
    assert_eq!(subscribe(&f, "Farm1", "Luzon", "Wet2026"), Ok(()));
}

// --- 4. Only an active oracle may set or clear ------------------------------------

#[test]
fn inactive_oracle_cannot_set_alert() {
    let f = fx();
    let rogue = Address::generate(&f.env);
    let r = f.client.try_set_storm_alert(&rogue, &sym(&f.env, "Luzon"), &sym(&f.env, "YOLANDA"), &(T0 + DAY));
    assert_eq!(r, Err(Ok(Error::Unauthorized)));
    assert!(f.client.get_storm_alert(&sym(&f.env, "Luzon")).is_none());

    // An oracle that has been switched off loses the right too.
    set_oracle_active(&f.env, &f.id, &f.oracle, false);
    let r = f.client.try_set_storm_alert(&f.oracle, &sym(&f.env, "Luzon"), &sym(&f.env, "YOLANDA"), &(T0 + DAY));
    assert_eq!(r, Err(Ok(Error::Unauthorized)));
}

#[test]
fn inactive_oracle_cannot_clear_alert() {
    let f = fx();
    set_alert(&f, "Luzon", DAY);
    let rogue = Address::generate(&f.env);
    assert_eq!(f.client.try_clear_storm_alert(&rogue, &sym(&f.env, "Luzon")), Err(Ok(Error::Unauthorized)));
    assert!(f.client.get_storm_alert(&sym(&f.env, "Luzon")).is_some());
}

#[test]
fn oracle_clear_lifts_the_lockout_and_missing_alert_errors() {
    let f = fx();
    assert_eq!(
        f.client.try_clear_storm_alert(&f.oracle, &sym(&f.env, "Luzon")),
        Err(Ok(Error::AlertNotFound))
    );
    set_alert(&f, "Luzon", DAY);
    f.client.clear_storm_alert(&f.oracle, &sym(&f.env, "Luzon"));
    assert!(f.client.get_storm_alert(&sym(&f.env, "Luzon")).is_none());
    assert_eq!(subscribe(&f, "Farm1", "Luzon", "Wet2026"), Ok(()));
    // Already cleared.
    assert_eq!(
        f.client.try_clear_storm_alert(&f.oracle, &sym(&f.env, "Luzon")),
        Err(Ok(Error::AlertNotFound))
    );
}

#[test]
fn mainnet_mode_only_the_single_oracle_may_set_alerts() {
    let f = fx();
    // Flip to mainnet mode with `oracle` as the single oracle.
    f.env.as_contract(&f.id, || {
        f.env.storage().instance().set(&DataKey::IsMainnetMode, &true);
        f.env.storage().instance().set(&DataKey::SingleOracle, &f.oracle);
    });
    let other = Address::generate(&f.env);
    set_oracle_active(&f.env, &f.id, &other, true); // active flag is ignored on mainnet
    assert_eq!(
        f.client.try_set_storm_alert(&other, &sym(&f.env, "Luzon"), &sym(&f.env, "YOLANDA"), &(T0 + DAY)),
        Err(Ok(Error::Unauthorized))
    );
    f.client.set_storm_alert(&f.oracle, &sym(&f.env, "Luzon"), &sym(&f.env, "YOLANDA"), &(T0 + DAY));
}

// --- 5. expires_at bounds ---------------------------------------------------------

#[test]
fn expires_at_must_be_in_the_future_and_within_14_days() {
    let f = fx();
    let region = sym(&f.env, "Luzon");
    let typhoon = sym(&f.env, "YOLANDA");
    for bad in [0u64, T0 - 1, T0, T0 + 14 * DAY + 1, u64::MAX] {
        assert_eq!(
            f.client.try_set_storm_alert(&f.oracle, &region, &typhoon, &bad),
            Err(Ok(Error::InvalidAmount)),
            "expires_at {bad} must be rejected"
        );
    }
    assert!(f.client.get_storm_alert(&region).is_none());
    // Boundaries that are allowed.
    f.client.set_storm_alert(&f.oracle, &region, &typhoon, &(T0 + 1));
    f.client.set_storm_alert(&f.oracle, &region, &typhoon, &(T0 + 14 * DAY));
    assert_eq!(f.client.get_storm_alert(&region).unwrap().expires_at, T0 + 14 * DAY);
}

#[test]
fn setting_an_alert_again_replaces_it() {
    let f = fx();
    set_alert(&f, "Luzon", DAY);
    set_alert(&f, "Luzon", 2 * DAY);
    assert_eq!(f.client.get_storm_alert(&sym(&f.env, "Luzon")).unwrap().expires_at, T0 + 2 * DAY);
}

// --- 10. A rejected subscription does not consume the key ---------------------------

#[test]
fn rejected_subscription_does_not_consume_the_farm_season_key() {
    let f = fx();
    set_alert(&f, "Luzon", DAY);
    assert_eq!(subscribe(&f, "Farm1", "Luzon", "Wet2026"), Err(Ok(Error::RegionLockedOut)));
    assert_eq!(subscribe(&f, "Farm1", "Luzon", "Wet2026"), Err(Ok(Error::RegionLockedOut)));

    f.client.clear_storm_alert(&f.oracle, &sym(&f.env, "Luzon"));
    // The very same (farm_id, season) now succeeds, not PolicyAlreadyUsed.
    assert_eq!(subscribe(&f, "Farm1", "Luzon", "Wet2026"), Ok(()));
    assert_eq!(subscribe(&f, "Farm1", "Luzon", "Wet2026"), Err(Ok(Error::PolicyAlreadyUsed)));
}

#[test]
fn testnet_subsidy_is_untouched_by_a_rejected_subscription() {
    let f = fx();
    let donor = Address::generate(&f.env);
    f.minter.mint(&donor, &500);
    f.client.deposit_subsidy(&donor, &500);
    set_alert(&f, "Luzon", DAY);
    assert_eq!(f.client.get_subsidy_balance(), 500);
    assert_eq!(subscribe(&f, "Farm1", "Luzon", "Wet2026"), Err(Ok(Error::RegionLockedOut)));
    assert_eq!(f.client.get_subsidy_balance(), 500);
    // Once the alert clears the 50% subsidy still applies: 100 premium -> 50 paid.
    f.client.clear_storm_alert(&f.oracle, &sym(&f.env, "Luzon"));
    assert_eq!(subscribe(&f, "Farm1", "Luzon", "Wet2026"), Ok(()));
    assert_eq!(f.client.get_subsidy_balance(), 450);
    assert_eq!(f.token.balance(&f.farmer), 950);
}

// --- 11. Verification still comes first -------------------------------------------

#[test]
fn unverified_farmer_still_fails_with_not_verified() {
    let f = fx();
    set_farmer_verified(&f.env, &f.id, &f.farmer, false);
    assert_eq!(subscribe(&f, "Farm1", "Luzon", "Wet2026"), Err(Ok(Error::NotVerified)));
    // Even inside a locked-out region the verification error is reported.
    set_alert(&f, "Luzon", DAY);
    assert_eq!(subscribe(&f, "Farm1", "Luzon", "Wet2026"), Err(Ok(Error::NotVerified)));
}

// =============================================================================
// Guardian backup (tests 6 and 7)
// =============================================================================

use crate::test_guardian::{guardian_sigs, keys_vec, Key};
use soroban_sdk::{xdr::ToXdr, Bytes, BytesN, Vec};

pub(crate) type Sigs = Vec<(BytesN<32>, BytesN<64>)>;

/// Installs a guardian set straight into storage; the real admin path for
/// set_guardians is covered in test_guardian.rs.
pub(crate) fn install_guardians(f: &Fx, keys: &[&Key], threshold: u32) {
    let ms = GuardianMultisig { keys: keys_vec(&f.env, keys), threshold };
    f.env.as_contract(&f.id, || f.env.storage().instance().set(&DataKey::GuardianMultisig, &ms));
}

fn set_args(f: &Fx, region: &str, expires_at: u64) -> Bytes {
    (sym(&f.env, region), sym(&f.env, "YOLANDA"), expires_at).to_xdr(&f.env)
}

fn clear_args(f: &Fx, region: &str) -> Bytes {
    (sym(&f.env, region),).to_xdr(&f.env)
}

fn g_set_sigs(f: &Fx, signers: &[&Key], region: &str, expires_at: u64) -> Sigs {
    guardian_sigs(&f.env, f.client.get_guardian_nonce(), b"guardian_set_storm_alert", &set_args(f, region, expires_at), signers)
}

fn g_clear_sigs(f: &Fx, signers: &[&Key], region: &str) -> Sigs {
    guardian_sigs(&f.env, f.client.get_guardian_nonce(), b"guardian_clear_storm_alert", &clear_args(f, region), signers)
}

fn g_set(f: &Fx, sigs: &Sigs, region: &str, expires_at: u64) -> bool {
    f.client
        .try_guardian_set_storm_alert(sigs, &sym(&f.env, region), &sym(&f.env, "YOLANDA"), &expires_at)
        .is_ok()
}

pub(crate) fn guardians() -> [Key; 3] {
    [Key::new(11), Key::new(12), Key::new(13)]
}

#[test]
fn guardian_set_and_clear_work_with_two_of_three() {
    let f = fx();
    let g = guardians();
    install_guardians(&f, &[&g[0], &g[1], &g[2]], 2);

    let sigs = g_set_sigs(&f, &[&g[0], &g[2]], "Luzon", T0 + DAY);
    f.client.guardian_set_storm_alert(&sigs, &sym(&f.env, "Luzon"), &sym(&f.env, "YOLANDA"), &(T0 + DAY));
    let alert = f.client.get_storm_alert(&sym(&f.env, "Luzon")).expect("alert set by guardians");
    assert_eq!(alert.expires_at, T0 + DAY);
    assert_eq!(alert.set_by, f.id, "guardian alerts are attributed to the vault itself");
    assert_eq!(subscribe(&f, "Farm1", "Luzon", "Wet2026"), Err(Ok(Error::RegionLockedOut)));

    let sigs = g_clear_sigs(&f, &[&g[1], &g[2]], "Luzon");
    f.client.guardian_clear_storm_alert(&sigs, &sym(&f.env, "Luzon"));
    assert!(f.client.get_storm_alert(&sym(&f.env, "Luzon")).is_none());
    assert_eq!(subscribe(&f, "Farm1", "Luzon", "Wet2026"), Ok(()));
    assert_eq!(f.client.get_guardian_nonce(), 2);
}

#[test]
fn guardian_set_fails_without_guardians_configured() {
    let f = fx();
    let g = guardians();
    let sigs = g_set_sigs(&f, &[&g[0], &g[1]], "Luzon", T0 + DAY);
    let r = f.client.try_guardian_set_storm_alert(&sigs, &sym(&f.env, "Luzon"), &sym(&f.env, "YOLANDA"), &(T0 + DAY));
    assert_eq!(r, Err(Ok(Error::GuardianNotSet)));
    let sigs = g_clear_sigs(&f, &[&g[0], &g[1]], "Luzon");
    assert_eq!(
        f.client.try_guardian_clear_storm_alert(&sigs, &sym(&f.env, "Luzon")),
        Err(Ok(Error::GuardianNotSet))
    );
}

#[test]
fn guardian_set_fails_with_one_signature() {
    let f = fx();
    let g = guardians();
    install_guardians(&f, &[&g[0], &g[1], &g[2]], 2);
    let sigs = g_set_sigs(&f, &[&g[0]], "Luzon", T0 + DAY);
    let r = f.client.try_guardian_set_storm_alert(&sigs, &sym(&f.env, "Luzon"), &sym(&f.env, "YOLANDA"), &(T0 + DAY));
    assert_eq!(r, Err(Ok(Error::InsufficientSignatures)));
    assert!(f.client.get_storm_alert(&sym(&f.env, "Luzon")).is_none());
    assert_eq!(f.client.get_guardian_nonce(), 0);
}

#[test]
fn guardian_set_fails_with_duplicate_signer_or_wrong_key() {
    let f = fx();
    let g = guardians();
    install_guardians(&f, &[&g[0], &g[1], &g[2]], 2);

    let dup = g_set_sigs(&f, &[&g[1], &g[1]], "Luzon", T0 + DAY);
    let r = f.client.try_guardian_set_storm_alert(&dup, &sym(&f.env, "Luzon"), &sym(&f.env, "YOLANDA"), &(T0 + DAY));
    assert_eq!(r, Err(Ok(Error::Unauthorized)));

    let outsider = Key::new(99);
    let wrong = g_set_sigs(&f, &[&g[0], &outsider], "Luzon", T0 + DAY);
    let r = f.client.try_guardian_set_storm_alert(&wrong, &sym(&f.env, "Luzon"), &sym(&f.env, "YOLANDA"), &(T0 + DAY));
    assert_eq!(r, Err(Ok(Error::Unauthorized)));

    assert!(f.client.get_storm_alert(&sym(&f.env, "Luzon")).is_none());
}

#[test]
fn guardian_set_validates_expiry_like_the_oracle_path() {
    let f = fx();
    let g = guardians();
    install_guardians(&f, &[&g[0], &g[1], &g[2]], 2);
    let too_far = T0 + 15 * DAY;
    let sigs = g_set_sigs(&f, &[&g[0], &g[1]], "Luzon", too_far);
    let r = f.client.try_guardian_set_storm_alert(&sigs, &sym(&f.env, "Luzon"), &sym(&f.env, "YOLANDA"), &too_far);
    assert_eq!(r, Err(Ok(Error::InvalidAmount)));
    // The failed call rolled back, so the nonce was not burned.
    assert_eq!(f.client.get_guardian_nonce(), 0);
}

#[test]
fn guardian_clear_without_alert_is_alert_not_found() {
    let f = fx();
    let g = guardians();
    install_guardians(&f, &[&g[0], &g[1], &g[2]], 2);
    let sigs = g_clear_sigs(&f, &[&g[0], &g[1]], "Luzon");
    assert_eq!(
        f.client.try_guardian_clear_storm_alert(&sigs, &sym(&f.env, "Luzon")),
        Err(Ok(Error::AlertNotFound))
    );
}

#[test]
fn guardian_signatures_for_region_x_cannot_be_replayed_for_region_y() {
    let f = fx();
    let g = guardians();
    install_guardians(&f, &[&g[0], &g[1], &g[2]], 2);
    let for_x = g_set_sigs(&f, &[&g[0], &g[1]], "Luzon", T0 + DAY);
    // Same signatures, different region.
    assert!(!g_set(&f, &for_x, "Visayas", T0 + DAY));
    // Same signatures, different expiry.
    assert!(!g_set(&f, &for_x, "Luzon", T0 + 2 * DAY));
    assert!(f.client.get_storm_alert(&sym(&f.env, "Visayas")).is_none());
    assert!(f.client.get_storm_alert(&sym(&f.env, "Luzon")).is_none());
    // The signatures still work for exactly what was signed.
    assert!(g_set(&f, &for_x, "Luzon", T0 + DAY));
}

#[test]
fn guardian_set_signatures_cannot_be_used_to_clear_and_vice_versa() {
    let f = fx();
    let g = guardians();
    install_guardians(&f, &[&g[0], &g[1], &g[2]], 2);
    set_alert(&f, "Luzon", DAY);
    let set_sigs = g_set_sigs(&f, &[&g[0], &g[1]], "Luzon", T0 + DAY);
    assert!(f.client.try_guardian_clear_storm_alert(&set_sigs, &sym(&f.env, "Luzon")).is_err());
    assert!(f.client.get_storm_alert(&sym(&f.env, "Luzon")).is_some());
}

#[test]
fn guardian_signatures_cannot_be_reused_after_success() {
    let f = fx();
    let g = guardians();
    install_guardians(&f, &[&g[0], &g[1], &g[2]], 2);
    let sigs = g_set_sigs(&f, &[&g[0], &g[1]], "Luzon", T0 + DAY);
    assert!(g_set(&f, &sigs, "Luzon", T0 + DAY));
    f.client.clear_storm_alert(&f.oracle, &sym(&f.env, "Luzon"));
    // Replaying the identical, previously valid signatures must now fail.
    assert!(!g_set(&f, &sigs, "Luzon", T0 + DAY));
    assert!(f.client.get_storm_alert(&sym(&f.env, "Luzon")).is_none());
}

#[test]
fn oracle_and_guardian_alerts_share_one_lockout() {
    // A guardian can clear an oracle's alert and vice versa; both feed the same key.
    let f = fx();
    let g = guardians();
    install_guardians(&f, &[&g[0], &g[1], &g[2]], 2);
    set_alert(&f, "Luzon", DAY);
    let sigs = g_clear_sigs(&f, &[&g[0], &g[1]], "Luzon");
    f.client.guardian_clear_storm_alert(&sigs, &sym(&f.env, "Luzon"));
    assert_eq!(subscribe(&f, "Farm1", "Luzon", "Wet2026"), Ok(()));
}

// =============================================================================
// Waiting period (tests 8 and 9)
// =============================================================================

pub(crate) fn set_wait(f: &Fx, secs: u64) {
    f.env.as_contract(&f.id, || f.env.storage().instance().set(&DataKey::WaitingPeriodSecs, &secs));
}

pub(crate) fn at(f: &Fx, ts: u64) {
    f.env.ledger().with_mut(|l| l.timestamp = ts);
}

pub(crate) fn consensus(f: &Fx, typhoon: &str, region: &str) {
    f.client.submit_weather_report(&f.oracle, &sym(&f.env, typhoon), &sym(&f.env, region), &100, &150);
}

/// Lets the dispute window end. The clock moves only after consensus is recorded.
pub(crate) fn release(f: &Fx, typhoon: &str, region: &str) {
    pass_dispute_window(&f.env, &f.client, &sym(&f.env, typhoon), &sym(&f.env, region));
}

pub(crate) fn claim(f: &Fx, farm: &str, season: &str, typhoon: &str) -> Result<i128, Result<Error, soroban_sdk::InvokeError>> {
    f.client
        .try_claim_payout(&f.farmer, &sym(&f.env, farm), &sym(&f.env, season), &sym(&f.env, typhoon))
        .map(|r| r.unwrap())
}

fn active_from(f: &Fx, farm: &str, season: &str) -> Option<u64> {
    f.client.get_policy_active_from(&f.farmer, &sym(&f.env, farm), &sym(&f.env, season))
}

#[test]
fn default_waiting_period_is_72_hours_when_unset() {
    let f = fx();
    f.env.as_contract(&f.id, || f.env.storage().instance().remove(&DataKey::WaitingPeriodSecs));
    assert_eq!(f.client.get_waiting_period(), 259_200);
    assert_eq!(subscribe(&f, "Farm1", "Luzon", "Wet2026"), Ok(()));
    assert_eq!(active_from(&f, "Farm1", "Wet2026"), Some(T0 + 259_200));
}

#[test]
fn subscribe_records_active_from_now_plus_waiting_period() {
    let f = fx();
    set_wait(&f, 600);
    assert_eq!(subscribe(&f, "Farm1", "Luzon", "Wet2026"), Ok(()));
    assert_eq!(active_from(&f, "Farm1", "Wet2026"), Some(T0 + 600));
    assert!(active_from(&f, "Farm2", "Wet2026").is_none());
}

#[test]
fn consensus_before_active_from_is_in_waiting_period() {
    // Policy bought at T0 with a 600 s wait; the storm resolves at T0+300.
    let f = fx();
    set_wait(&f, 600);
    assert_eq!(subscribe(&f, "Farm1", "Luzon", "Wet2026"), Ok(()));
    at(&f, T0 + 300);
    consensus(&f, "YOLANDA", "Luzon");
    release(&f, "YOLANDA", "Luzon"); // claiming later does not help: it is consensus time that counts
    let before = f.token.balance(&f.farmer);
    assert_eq!(claim(&f, "Farm1", "Wet2026", "YOLANDA"), Err(Ok(Error::PolicyInWaitingPeriod)));
    assert_eq!(f.token.balance(&f.farmer), before);
    let p = f.client.get_farm_policy(&f.farmer, &sym(&f.env, "Farm1"), &sym(&f.env, "Wet2026")).unwrap();
    assert!(p.is_active, "a refused claim must leave the policy active");
}

#[test]
fn buying_cover_after_the_storm_formed_is_useless() {
    // Consensus at T0+100; farmer only buys at T0+200 (an alert was missed).
    let f = fx();
    set_wait(&f, 600);
    at(&f, T0 + 100);
    consensus(&f, "YOLANDA", "Luzon");
    at(&f, T0 + 200);
    assert_eq!(subscribe(&f, "Farm1", "Luzon", "Wet2026"), Ok(()));
    release(&f, "YOLANDA", "Luzon");
    assert_eq!(claim(&f, "Farm1", "Wet2026", "YOLANDA"), Err(Ok(Error::PolicyInWaitingPeriod)));
}

#[test]
fn consensus_after_active_from_pays() {
    let f = fx();
    set_wait(&f, 600);
    assert_eq!(subscribe(&f, "Farm1", "Luzon", "Wet2026"), Ok(()));
    at(&f, T0 + 601);
    consensus(&f, "YOLANDA", "Luzon");
    release(&f, "YOLANDA", "Luzon");
    let before = f.token.balance(&f.farmer);
    assert_eq!(claim(&f, "Farm1", "Wet2026", "YOLANDA"), Ok(1_000));
    assert_eq!(f.token.balance(&f.farmer), before + 1_000);
}

#[test]
fn consensus_exactly_at_active_from_pays() {
    let f = fx();
    set_wait(&f, 600);
    assert_eq!(subscribe(&f, "Farm1", "Luzon", "Wet2026"), Ok(()));
    at(&f, T0 + 600);
    consensus(&f, "YOLANDA", "Luzon");
    release(&f, "YOLANDA", "Luzon");
    assert_eq!(claim(&f, "Farm1", "Wet2026", "YOLANDA"), Ok(1_000));
}

#[test]
fn zero_waiting_period_pays_for_consensus_in_the_same_second() {
    let f = fx();
    set_wait(&f, 0);
    assert_eq!(subscribe(&f, "Farm1", "Luzon", "Wet2026"), Ok(()));
    consensus(&f, "YOLANDA", "Luzon");
    release(&f, "YOLANDA", "Luzon");
    assert_eq!(claim(&f, "Farm1", "Wet2026", "YOLANDA"), Ok(1_000));
}

#[test]
fn waiting_period_does_not_stop_a_later_storm_paying_the_same_policy() {
    // Typhoon A resolves inside the wait and is refused; typhoon B afterwards pays.
    let f = fx();
    set_wait(&f, 600);
    assert_eq!(subscribe(&f, "Farm1", "Luzon", "Wet2026"), Ok(()));
    at(&f, T0 + 100);
    consensus(&f, "AGATON", "Luzon");
    at(&f, T0 + 700);
    consensus(&f, "BASYANG", "Luzon");
    release(&f, "BASYANG", "Luzon"); // the later of the two windows
    assert_eq!(claim(&f, "Farm1", "Wet2026", "AGATON"), Err(Ok(Error::PolicyInWaitingPeriod)));
    assert_eq!(claim(&f, "Farm1", "Wet2026", "BASYANG"), Ok(1_000));
}

#[test]
fn legacy_policy_without_active_from_still_pays() {
    let f = fx();
    set_wait(&f, 600);
    assert_eq!(subscribe(&f, "Farm1", "Luzon", "Wet2026"), Ok(()));
    // Simulate a policy written before the upgrade: no PolicyActiveFrom key.
    f.env.as_contract(&f.id, || {
        f.env.storage().persistent().remove(&DataKey::PolicyActiveFrom(f.farmer.clone(), sym(&f.env, "Farm1"), sym(&f.env, "Wet2026")))
    });
    assert!(active_from(&f, "Farm1", "Wet2026").is_none());
    at(&f, T0 + 10);
    consensus(&f, "YOLANDA", "Luzon");
    release(&f, "YOLANDA", "Luzon");
    assert_eq!(claim(&f, "Farm1", "Wet2026", "YOLANDA"), Ok(1_000));
}

/// Consensus as the Month 1 code left it: no ConsensusAt and no ConsensusHold key.
fn legacy_consensus(f: &Fx, typhoon: &str, region: &str) {
    consensus(f, typhoon, region);
    f.env.as_contract(&f.id, || {
        f.env.storage().persistent().remove(&DataKey::ConsensusAt(sym(&f.env, typhoon), sym(&f.env, region)));
        f.env.storage().persistent().remove(&DataKey::ConsensusHold(sym(&f.env, typhoon), sym(&f.env, region)));
    });
}

#[test]
fn new_policy_cannot_claim_a_legacy_consensus() {
    // The storm resolved before the upgrades; the policy was bought afterwards
    // and its own waiting period is long over.
    let f = fx();
    set_wait(&f, 600);
    legacy_consensus(&f, "ODETTE", "Luzon");
    at(&f, T0 + DAY);
    assert_eq!(subscribe(&f, "Farm1", "Luzon", "Wet2026"), Ok(()));
    at(&f, T0 + 30 * DAY);

    let farmer_before = f.token.balance(&f.farmer);
    let vault_before = f.token.balance(&f.id);
    let coverage_before = f.client.get_total_outstanding_coverage();
    let deposited_before = f.client.get_total_reinsurance_deposited();

    // The storm itself is open: only this policy is refused.
    assert!(f.client.is_claimable(&sym(&f.env, "ODETTE"), &sym(&f.env, "Luzon")));
    assert_eq!(claim(&f, "Farm1", "Wet2026", "ODETTE"), Err(Ok(Error::PolicyInWaitingPeriod)));

    assert_eq!(f.token.balance(&f.farmer), farmer_before);
    assert_eq!(f.token.balance(&f.id), vault_before);
    assert_eq!(f.client.get_total_outstanding_coverage(), coverage_before);
    assert_eq!(f.client.get_total_reinsurance_deposited(), deposited_before);
    let p = f.client.get_farm_policy(&f.farmer, &sym(&f.env, "Farm1"), &sym(&f.env, "Wet2026")).unwrap();
    assert!(p.is_active, "a refused claim must leave the policy active");

    // The same policy still pays for a storm reported after its cover started.
    consensus(&f, "PEPITO", "Luzon");
    release(&f, "PEPITO", "Luzon");
    assert_eq!(claim(&f, "Farm1", "Wet2026", "PEPITO"), Ok(1_000));
}

#[test]
fn zero_waiting_period_does_not_open_a_legacy_consensus() {
    let f = fx();
    set_wait(&f, 0);
    legacy_consensus(&f, "ODETTE", "Luzon");
    assert_eq!(subscribe(&f, "Farm1", "Luzon", "Wet2026"), Ok(()));
    assert_eq!(active_from(&f, "Farm1", "Wet2026"), Some(T0));
    assert_eq!(claim(&f, "Farm1", "Wet2026", "ODETTE"), Err(Ok(Error::PolicyInWaitingPeriod)));
}

#[test]
fn legacy_policy_still_claims_a_legacy_consensus() {
    // Both written by the Month 1 code: no timestamps and no hold.
    let f = fx();
    assert_eq!(subscribe(&f, "Farm1", "Luzon", "Wet2026"), Ok(()));
    f.env.as_contract(&f.id, || {
        f.env.storage().persistent().remove(&DataKey::PolicyActiveFrom(f.farmer.clone(), sym(&f.env, "Farm1"), sym(&f.env, "Wet2026")))
    });
    legacy_consensus(&f, "ODETTE", "Luzon");
    let before = f.token.balance(&f.farmer);
    assert_eq!(claim(&f, "Farm1", "Wet2026", "ODETTE"), Ok(1_000));
    assert_eq!(f.token.balance(&f.farmer), before + 1_000);
}

#[test]
fn consensus_at_is_recorded_once_with_the_ledger_time() {
    let f = fx();
    at(&f, T0 + 42);
    consensus(&f, "YOLANDA", "Luzon");
    let ts: Option<u64> = f.env.as_contract(&f.id, || {
        f.env.storage().persistent().get(&DataKey::ConsensusAt(sym(&f.env, "YOLANDA"), sym(&f.env, "Luzon")))
    });
    assert_eq!(ts, Some(T0 + 42));
}

// --- admin: set_waiting_period (real signatures) -----------------------------------

use crate::test_guardian::{digest, vault};

fn wait_sigs(env: &Env, client: &TyphoonVaultClient, signers: &[&Key]) -> Sigs {
    let d = digest(client.admin_nonce(), b"set_waiting_period", &[]);
    let mut sigs = Vec::new(env);
    for s in signers {
        sigs.push_back(s.sign(env, d));
    }
    sigs
}

#[test]
fn admin_sets_waiting_period_with_threshold_signatures() {
    let env = Env::default();
    let (client, _id, admins) = vault(&env);
    assert_eq!(client.get_waiting_period(), 259_200);
    client.set_waiting_period(&wait_sigs(&env, &client, &[&admins[0], &admins[1]]), &600);
    assert_eq!(client.get_waiting_period(), 600);
    client.set_waiting_period(&wait_sigs(&env, &client, &[&admins[1], &admins[2]]), &0);
    assert_eq!(client.get_waiting_period(), 0);
}

#[test]
fn set_waiting_period_needs_the_admin_threshold() {
    let env = Env::default();
    let (client, _id, admins) = vault(&env);
    let one = wait_sigs(&env, &client, &[&admins[0]]);
    assert_eq!(client.try_set_waiting_period(&one, &600), Err(Ok(Error::InsufficientSignatures)));
    // Guardian keys are not admins.
    let g = guardians();
    let by_guardians = wait_sigs(&env, &client, &[&g[0], &g[1]]);
    assert_eq!(client.try_set_waiting_period(&by_guardians, &600), Err(Ok(Error::InsufficientSignatures)));
    assert_eq!(client.get_waiting_period(), 259_200);
}

#[test]
fn set_waiting_period_is_capped_at_30_days() {
    let env = Env::default();
    let (client, _id, admins) = vault(&env);
    let max = 30 * DAY;
    assert_eq!(
        client.try_set_waiting_period(&wait_sigs(&env, &client, &[&admins[0], &admins[1]]), &(max + 1)),
        Err(Ok(Error::InvalidAmount))
    );
    client.set_waiting_period(&wait_sigs(&env, &client, &[&admins[0], &admins[1]]), &max);
    assert_eq!(client.get_waiting_period(), max);
}

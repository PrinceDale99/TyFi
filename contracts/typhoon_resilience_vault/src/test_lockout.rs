//! Approaching-storm lock-out, policy waiting period and guardian backup.

use super::*;
use crate::test::{set_farmer_verified, set_oracle_active, setup};
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token, Address, Env, Symbol,
};

const T0: u64 = 1_000_000;
const DAY: u64 = 86_400;

struct Fx {
    env: Env,
    client: TyphoonVaultClient<'static>,
    id: Address,
    oracle: Address,
    farmer: Address,
    token: token::Client<'static>,
    minter: token::StellarAssetClient<'static>,
}

/// Verified farmer with 1_000 XLM, an active oracle, a funded pool, and the
/// ledger clock at T0. The waiting period is 0 (setup() default for tests).
fn fx() -> Fx {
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

fn sym(env: &Env, s: &str) -> Symbol {
    Symbol::new(env, s)
}

fn set_alert(f: &Fx, region: &str, secs_ahead: u64) {
    f.client.set_storm_alert(&f.oracle, &sym(&f.env, region), &sym(&f.env, "YOLANDA"), &(T0 + secs_ahead));
}

fn subscribe(f: &Fx, farm: &str, region: &str, season: &str) -> Result<(), Result<Error, soroban_sdk::InvokeError>> {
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

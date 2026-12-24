//! Payout circuit breaker: every consensus is held for a dispute window, opens
//! by itself afterwards, and can be cancelled by the guardians until then.

extern crate std;

use super::*;
use crate::test::{pass_dispute_window, set_oracle_active};
use crate::test_lockout::*;
use soroban_sdk::{testutils::Address as _, Address};

const DAY: u64 = 86_400;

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

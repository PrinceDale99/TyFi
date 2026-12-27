//! What a policy sale records and allows: the pool's total must follow the
//! tokens the vault really holds, and cover must stay under the solvency cap.

extern crate std;

use super::*;
use crate::test::set_farmer_verified;
use soroban_sdk::{
    testutils::Address as _,
    token::{Client as TokenClient, StellarAssetClient},
    vec,
};

struct Fx<'a> {
    env: Env,
    vault: TyphoonVaultClient<'a>,
    token: TokenClient<'a>,
    farmer: Address,
    lp: Address,
}

impl Fx<'_> {
    fn new(mainnet: bool, pool: i128, subsidy: i128) -> Self {
        let env = Env::default();
        env.mock_all_auths();
        let token_id = env.register_stellar_asset_contract_v2(Address::generate(&env)).address();
        let vault = TyphoonVaultClient::new(&env, &env.register(TyphoonVault, ()));
        vault.initialize(&vec![&env, BytesN::from_array(&env, &[1; 32])], &1, &token_id, &1, &mainnet, &Address::generate(&env));
        let (farmer, lp, dao) = (Address::generate(&env), Address::generate(&env), Address::generate(&env));
        env.as_contract(&vault.address, || env.storage().instance().set(&DataKey::DaoAddress, &dao));
        set_farmer_verified(&env, &vault.address, &farmer, true);
        let f = Fx { token: TokenClient::new(&env, &token_id), vault, farmer, lp, env };
        let mint = StellarAssetClient::new(&f.env, &token_id);
        mint.mint(&f.farmer, &1_000_000_000);
        mint.mint(&f.lp, &(pool + subsidy));
        f.vault.deposit_reinsurance(&f.lp, &pool);
        if subsidy > 0 {
            f.vault.deposit_subsidy(&f.lp, &subsidy);
        }
        f
    }

    fn try_subscribe(&self, farm: &str, premium: i128) -> Result<(), Result<Error, soroban_sdk::InvokeError>> {
        let s = |x| Symbol::new(&self.env, x);
        self.vault.try_subscribe(&self.farmer, &s(farm), &s("Luzon"), &s("S1"), &premium).map(|_| ())
    }

    fn set_rate(&self, rate: u32) {
        self.vault.update_premium_rate(&Symbol::new(&self.env, "Luzon"), &rate);
    }

    /// The pool's total and the subsidy pool are exactly the tokens held.
    fn assert_total_matches_tokens(&self) {
        assert_eq!(
            self.vault.get_total_reinsurance_deposited() + self.vault.get_subsidy_balance(),
            self.token.balance(&self.vault.address),
        );
    }
}

const POOL: i128 = 10_000_000;

#[test]
fn records_what_the_pool_receives_at_every_rate_with_and_without_a_subsidy() {
    // (rate, subsidy pool, farmer pays, subsidy pays) for a 1,000 premium.
    for (rate, subsidy, farmer_pays, subsidy_pays) in [
        (1, 0, 10, 0),
        (50, 0, 500, 0),
        (99, 0, 990, 0),
        (100, 0, 1_000, 0),
        (101, 0, 1_010, 0),
        (125, 0, 1_250, 0),
        (1000, 0, 10_000, 0),
        (1, 5_000, 5, 500),
        (50, 5_000, 250, 500),
        (99, 5_000, 495, 500),
        (100, 5_000, 500, 500),
        (101, 5_000, 505, 500),
        (125, 5_000, 625, 500),
        (1000, 5_000, 5_000, 500),
        (125, 500, 625, 500),  // the last of the subsidy
        (125, 499, 1_250, 0), // one too little: no subsidy
    ] {
        let f = Fx::new(false, POOL, subsidy);
        f.set_rate(rate);
        let farmer = f.token.balance(&f.farmer);
        f.try_subscribe("F1", 1_000).unwrap();

        let case = std::format!("rate {rate}, subsidy {subsidy}");
        assert_eq!(farmer - f.token.balance(&f.farmer), farmer_pays, "{case}");
        assert_eq!(subsidy - f.vault.get_subsidy_balance(), subsidy_pays, "{case}");
        assert_eq!(f.vault.get_total_reinsurance_deposited() - POOL, farmer_pays + subsidy_pays, "{case}");
        f.assert_total_matches_tokens();
    }
}

#[test]
fn mainnet_mode_records_the_rate_adjusted_premium_and_leaves_the_subsidy_alone() {
    for (rate, farmer_pays) in [(50, 500), (100, 1_000), (125, 1_250)] {
        let f = Fx::new(true, POOL, 5_000);
        f.set_rate(rate);
        f.try_subscribe("F1", 1_000).unwrap();
        assert_eq!(f.vault.get_total_reinsurance_deposited() - POOL, farmer_pays);
        assert_eq!(f.vault.get_subsidy_balance(), 5_000);
        f.assert_total_matches_tokens();
    }
}

#[test]
fn total_matches_the_tokens_after_many_odd_sized_sales() {
    let f = Fx::new(false, POOL, 1_000);
    for (i, (rate, premium)) in [(33, 7), (125, 333), (99, 1), (101, 999), (3, 50), (777, 501)].into_iter().enumerate() {
        f.set_rate(rate);
        f.try_subscribe(["A", "B", "C", "D", "E", "F"][i], premium).unwrap();
        f.assert_total_matches_tokens();
    }
}

#[test]
fn the_last_lp_can_withdraw_everything_the_pool_received() {
    let f = Fx::new(false, POOL, 0);
    // At a rate below 100 the total used to run ahead of the tokens.
    f.set_rate(1);
    f.try_subscribe("F1", 1_000).unwrap();
    f.env.as_contract(&f.vault.address, || f.env.storage().instance().set(&DataKey::TotalOutstandingCoverage, &0i128)); // season over
    assert_eq!(f.vault.withdraw_reinsurance(&f.lp, &f.vault.get_lp_shares(&f.lp)), POOL + 10);
    assert_eq!(f.token.balance(&f.vault.address), 0);
}

// --- solvency cap ---------------------------------------------------------

const REFUSED: Result<(), Result<Error, soroban_sdk::InvokeError>> = Err(Ok(Error::CoverageCapExceeded));

impl Fx<'_> {
    /// A refused sale takes no money and stores nothing.
    fn assert_refused(&self, farm: &str, premium: i128) {
        let state = || (self.token.balance(&self.farmer), self.vault.get_total_reinsurance_deposited(), self.vault.get_total_outstanding_coverage(), self.vault.get_subsidy_balance());
        let before = state();
        assert_eq!(self.try_subscribe(farm, premium), REFUSED, "premium {premium}");
        assert_eq!(state(), before);
        assert!(self.vault.get_farm_policy(&self.farmer, &Symbol::new(&self.env, farm), &Symbol::new(&self.env, "S1")).is_none());
    }
}

#[test]
fn default_cap_sells_cover_up_to_exactly_80_percent_of_the_pool() {
    // Cover is 10 times the premium, so 800 is exactly 80% of a 10,000 pool.
    let just_below = Fx::new(false, 10_000, 0);
    just_below.try_subscribe("F1", 799).unwrap();
    assert_eq!(just_below.vault.get_total_outstanding_coverage(), 7_990);

    let exactly = Fx::new(false, 10_000, 0);
    exactly.try_subscribe("F1", 800).unwrap();
    assert_eq!(exactly.vault.get_total_outstanding_coverage(), 8_000);

    let just_above = Fx::new(false, 10_000, 0);
    just_above.assert_refused("F1", 801);
    // One unit of pool too few for 8,000 of cover.
    Fx::new(false, 9_999, 0).assert_refused("F1", 800);
}

#[test]
fn cap_counts_the_cover_of_all_active_policies_and_the_regional_rate() {
    let f = Fx::new(false, 100_000, 5_000);
    f.set_rate(125);
    f.try_subscribe("F1", 4_000).unwrap(); // 50,000 cover; the pool is now 100,000 + 2,500 + 2,000
    assert_eq!((f.vault.get_total_outstanding_coverage(), f.vault.get_total_reinsurance_deposited()), (50_000, 104_500));
    // Room for 83,600 - 50,000 = 33,600 more: a premium of 2,688 at rate 125.
    f.assert_refused("F2", 2_689);
    f.try_subscribe("F2", 2_688).unwrap();
    assert_eq!(f.vault.get_total_outstanding_coverage(), 83_600);
}

#[test]
fn a_cap_changed_by_the_dao_applies_to_the_next_sale_only() {
    let f = Fx::new(false, 10_000, 0);
    f.try_subscribe("F1", 500).unwrap(); // 5,000 cover, pool 10,500
    let policy = |farm| f.vault.get_farm_policy(&f.farmer, &Symbol::new(&f.env, farm), &Symbol::new(&f.env, "S1"));
    let sold = policy("F1");

    // Lowered below what is already sold: that policy stays, nothing new is sold.
    f.vault.dao_update_solvency_cap(&4_000);
    assert_eq!(policy("F1"), sold);
    assert_eq!(f.vault.get_total_outstanding_coverage(), 5_000);
    f.assert_refused("F2", 1);

    // 60% of 10,500 is 6,300: room for 1,300 more.
    f.vault.dao_update_solvency_cap(&6_000);
    f.assert_refused("F2", 131);
    f.try_subscribe("F2", 130).unwrap();

    // Raised to the maximum, 95% of 10,630 = 10,098.5: room for 3,798.5 more.
    f.vault.dao_update_solvency_cap(&9_500);
    f.assert_refused("F3", 380);
    f.try_subscribe("F3", 379).unwrap();
}

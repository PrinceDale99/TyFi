//! What a policy sale records: the pool's total must follow the tokens the
//! vault really holds.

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

//! Reinsurance shares: transfers between LPs, and the rule that all holders'
//! shares add up to the vault's total.

extern crate std;

use super::*;
use soroban_sdk::{
    testutils::Address as _,
    token::{Client as TokenClient, StellarAssetClient},
    vec,
};

const XLM: i128 = 10_000_000;

struct Pool<'a> {
    env: Env,
    vault: TyphoonVaultClient<'a>,
    token: TokenClient<'a>,
}

impl Pool<'_> {
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        let token_id = env.register_stellar_asset_contract_v2(Address::generate(&env)).address();
        let vault = TyphoonVaultClient::new(&env, &env.register(TyphoonVault, ()));
        let admin_keys = vec![&env, BytesN::from_array(&env, &[1; 32])];
        vault.initialize(&admin_keys, &1, &token_id, &1, &false, &Address::generate(&env));
        Pool { token: TokenClient::new(&env, &token_id), vault, env }
    }

    /// A new LP that deposits all the XLM it is given.
    fn lp(&self, amount: i128) -> Address {
        let lp = Address::generate(&self.env);
        StellarAssetClient::new(&self.env, &self.token.address).mint(&lp, &amount);
        if amount > 0 {
            self.vault.deposit_reinsurance(&lp, &amount);
        }
        lp
    }

    fn shares(&self, lp: &Address) -> i128 {
        self.vault.get_lp_shares(lp)
    }

    /// Everything a refused transfer must leave alone.
    fn state(&self, holders: &[&Address]) -> std::vec::Vec<i128> {
        let mut all: std::vec::Vec<i128> = holders.iter().map(|h| self.shares(h)).collect();
        all.push(self.vault.get_total_reinsurance_shares());
        all.push(self.vault.get_total_reinsurance_deposited());
        all.push(self.token.balance(&self.vault.address));
        all
    }

    fn assert_refused(&self, from: &Address, to: &Address, amount: i128) {
        let before = self.state(&[from, to]);
        assert_eq!(self.vault.try_transfer_shares(from, to, &amount), Err(Ok(Error::InvalidAmount)), "amount {amount}");
        assert_eq!(self.state(&[from, to]), before, "a refused transfer of {amount} changed state");
    }
}

#[test]
fn self_transfer_of_part_or_all_is_refused_and_changes_nothing() {
    let p = Pool::new();
    let lp = p.lp(1_000 * XLM);
    p.lp(500 * XLM);
    for amount in [1, 400 * XLM, 1_000 * XLM] {
        p.assert_refused(&lp, &lp, amount);
    }
}

#[test]
fn transfer_moves_the_exact_amount() {
    let p = Pool::new();
    let from = p.lp(1_000 * XLM);
    let to = p.lp(200 * XLM);
    let before = p.state(&[]);

    p.vault.transfer_shares(&from, &to, &(300 * XLM + 7));
    assert_eq!(p.shares(&from), 700 * XLM - 7);
    assert_eq!(p.shares(&to), 500 * XLM + 7);

    // All of it, to a holder with no shares yet.
    let newcomer = p.lp(0);
    p.vault.transfer_shares(&from, &newcomer, &(700 * XLM - 7));
    assert_eq!(p.shares(&from), 0);
    assert_eq!(p.shares(&newcomer), 700 * XLM - 7);

    assert_eq!(p.state(&[]), before, "a transfer must not change the pool");
}

#[test]
fn zero_negative_and_too_large_transfers_are_refused() {
    let p = Pool::new();
    let from = p.lp(1_000 * XLM);
    let to = p.lp(200 * XLM);
    for amount in [0, -1, i128::MIN, 1_000 * XLM + 1, i128::MAX] {
        p.assert_refused(&from, &to, amount);
    }
    p.assert_refused(&p.lp(0), &to, 1);
}

#[test]
#[should_panic(expected = "Error(Auth, InvalidAction)")]
fn transfer_needs_the_senders_authorization() {
    let p = Pool::new();
    let from = p.lp(1_000 * XLM);
    let to = p.lp(0);
    p.env.set_auths(&[]);
    p.vault.transfer_shares(&from, &to, &XLM);
}

/// The attack: a 20% holder doubles its shares twice, then withdraws 80% of the pool.
#[test]
fn a_small_holder_cannot_grow_its_shares_and_drain_the_pool() {
    let p = Pool::new();
    let small = p.lp(10_000 * XLM);
    p.lp(40_000 * XLM);

    p.assert_refused(&small, &small, 10_000 * XLM);
    p.assert_refused(&small, &small, 20_000 * XLM);
    assert_eq!(p.shares(&small), 10_000 * XLM);

    assert_eq!(p.vault.try_withdraw_reinsurance(&small, &(40_000 * XLM)), Err(Ok(Error::InvalidAmount)));
    assert_eq!(p.vault.withdraw_reinsurance(&small, &(10_000 * XLM)), 10_000 * XLM);
    assert_eq!(p.token.balance(&p.vault.address), 40_000 * XLM);
}

#[test]
fn holders_always_add_up_to_the_total() {
    let p = Pool::new();
    let holders: std::vec::Vec<Address> = (1..=5).map(|i| p.lp(i * 1_000 * XLM + i)).collect();
    // Premiums and payouts move the pool without moving shares, so one share is
    // not one stroop and every deposit and withdrawal rounds.
    p.env.as_contract(&p.vault.address, || {
        p.env.storage().instance().set(&DataKey::TotalReinsuranceDeposited, &(14_321 * XLM + 3));
    });

    // Fixed-seed generator: the same mix on every run.
    let mut seed: u64 = 42;
    let mut next = |below: usize| {
        seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
        (seed >> 33) as usize % below
    };
    let (mut done, mut refused) = ([0u32; 3], 0u32);
    for step in 0..150 {
        let (action, a, b) = (next(3), &holders[next(5)], &holders[next(5)]);
        let amount = next(900 * XLM as usize) as i128 + 1;
        let ok = match action {
            0 => {
                StellarAssetClient::new(&p.env, &p.token.address).mint(a, &amount);
                p.vault.try_deposit_reinsurance(a, &amount).is_ok()
            }
            1 => p.vault.try_transfer_shares(a, b, &amount).is_ok(),
            _ => p.vault.try_withdraw_reinsurance(a, &amount).is_ok(),
        };
        if ok { done[action] += 1 } else { refused += 1 }

        let sum: i128 = holders.iter().map(|h| p.shares(h)).sum();
        assert_eq!(sum, p.vault.get_total_reinsurance_shares(), "after step {step}, action {action}");
    }
    assert!(done.iter().all(|n| *n > 20) && refused > 5, "the mix must exercise everything: {done:?}, {refused} refused");
}

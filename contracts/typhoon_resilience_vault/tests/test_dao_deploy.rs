//! Rehearses the DAO deployment with the real release build, in the order of
//! `scripts/month2/dao_rollout.mjs deploy`: initialize, grant two roles, link.
//!
//! Build first, from `contracts/`:
//!   stellar contract build --package tyfi_dao --optimize

mod helpers;
use helpers::{make_sigs, AdminKey};

use soroban_sdk::{testutils::{Address as _, Ledger}, token::StellarAssetClient, vec, Address, Env, String, Symbol};
use std::path::Path;
use tyfi_dao::{ActionType, DaoError, DaoRole, ProposalStatus, TyfiDaoContractClient};
use typhoon_resilience_vault::{TyphoonVault, TyphoonVaultClient};

#[test]
fn the_release_build_is_set_up_and_governs_the_vault() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../target/wasm32v1-none/release/tyfi_dao.wasm");
    let wasm = std::fs::read(&path).unwrap_or_else(|e| panic!("{e}: build the DAO first ({})", path.display()));

    let env = Env::default();
    env.mock_all_auths();
    let key = AdminKey::from_seed([7; 32]);
    let token = env.register_stellar_asset_contract_v2(Address::generate(&env)).address();
    let vault = TyphoonVaultClient::new(&env, &env.register(TyphoonVault, ()));
    vault.initialize(&vec![&env, key.pub_key_bytes(&env)], &1, &token, &1, &false, &Address::generate(&env));
    let [admin, proposer, executor, lp, late, attacker] = core::array::from_fn(|_| Address::generate(&env));
    let deposit = |who: &Address, amount: i128| {
        StellarAssetClient::new(&env, &token).mint(who, &amount);
        vault.deposit_reinsurance(who, &amount);
    };
    deposit(&lp, 1_000);

    let dao = TyfiDaoContractClient::new(&env, &env.register(wasm.as_slice(), ()));
    dao.initialize(&admin, &vault.address);
    assert_eq!(dao.try_initialize(&attacker, &vault.address), Err(Ok(DaoError::AlreadyInitialized)));
    dao.grant_role(&admin, &proposer, &DaoRole::Proposer);
    dao.grant_role(&admin, &executor, &DaoRole::Executor);
    assert_eq!((dao.get_role(&admin), dao.get_role(&proposer), dao.get_role(&executor), dao.get_role(&attacker)),
        (Some(DaoRole::Admin), Some(DaoRole::Proposer), Some(DaoRole::Executor), None));
    assert_eq!((dao.get_vault_id(), dao.get_proposal_count()), (vault.address.clone(), 0));

    vault.set_dao_address(&make_sigs(&env, b"set_dao_address", (dao.address.clone(),), vault.admin_nonce(), &[&key]), &dao.address);
    let id = dao.create_proposal(&admin, &String::from_str(&env, "Hold payouts for 15 minutes"), &ActionType::UpdateDisputeWindow,
        &900, &Symbol::new(&env, ""), &admin, &0, &100);
    deposit(&late, 500);
    dao.vote(&lp, &id, &true);
    dao.vote(&late, &id, &true);
    assert_eq!(dao.get_vote_summary(&id), (1_500, 0, 450));
    env.ledger().with_mut(|l| l.sequence_number += 101);
    assert_eq!(dao.execute_proposal(&id), ProposalStatus::TimelockPending);
    assert_eq!(dao.withdraw_locked_shares(&lp), 1_000);
    env.ledger().with_mut(|l| l.sequence_number += 8_640);
    dao.finalize_proposal(&executor, &id);
    assert_eq!(vault.get_dispute_window(), 900);
}

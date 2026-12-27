//! Rehearses the next testnet upgrade with the real code on both sides: the
//! build that is live on testnet (fixtures/vault_9901fbdf.wasm) holding every
//! kind of data the vault stores, upgraded to the current release build, then
//! rolled back.
//!
//! Build first, from `contracts/`:
//!   stellar contract build --package typhoon_resilience_vault --optimize

mod helpers;
use helpers::{make_sigs, make_unbound_sigs, AdminKey};

use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    vec,
    xdr::{ContractDataDurability, LedgerEntryData, ScAddress, ScVal},
    Address, Bytes, BytesN, Env, Symbol, U256,
};
use std::{collections::BTreeMap, path::Path};
use typhoon_resilience_vault::{verifier::Groth16VerifyingKey, Error, PayoutBand, TyphoonVaultClient};

const LIVE: &[u8] = include_bytes!("fixtures/vault_9901fbdf.wasm");

fn release_build() -> Vec<u8> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../target/wasm32v1-none/release/typhoon_resilience_vault.wasm");
    std::fs::read(&path).unwrap_or_else(|e| panic!("{e}: build the vault first ({})", path.display()))
}

struct Fx {
    env: Env,
    vault: TyphoonVaultClient<'static>,
    token: TokenClient<'static>,
    admin: AdminKey,
    dao: Address,
    lp: Address,
    lp2: Address,
    farmer: Address,
    oracle: Address,
}

fn sym(f: &Fx, s: &str) -> Symbol {
    Symbol::new(&f.env, s)
}

/// The live build with every kind of entry in storage, set through its own
/// entry points. Admin calls use that build's signature format.
fn live_vault_with_data() -> Fx {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = 1_800_000_000);
    let admin = AdminKey::from_seed([0x11; 32]);
    let xlm = env.register_stellar_asset_contract_v2(Address::generate(&env)).address();
    let vault = TyphoonVaultClient::new(&env, &env.register(LIVE, ()));
    let who = || Address::generate(&env);
    let (dao, lp, lp2, farmer, oracle) = (who(), who(), who(), who(), who());
    let f = Fx { token: TokenClient::new(&env, &xlm), vault, admin, dao, lp, lp2, farmer, oracle, env };
    let (env, v) = (&f.env, &f.vault);
    let old = |name: &[u8]| make_unbound_sigs(env, name, v.admin_nonce(), &[&f.admin]);

    v.initialize(&vec![env, f.admin.pub_key_bytes(env)], &1, &xlm, &1, &false, &f.oracle);
    v.set_oracle(&old(b"set_oracle"), &f.oracle, &true);
    v.set_single_oracle(&old(b"set_single_oracle"), &f.oracle);
    v.verify_farmer(&old(b"verify_farmer"), &f.farmer, &true);
    v.set_waiting_period(&old(b"set_waiting_period"), &0);
    v.set_quorum_threshold(&old(b"set_quorum_threshold"), &1);
    v.set_dao_address(&old(b"set_dao_address"), &f.dao);
    v.set_noir_verifier(&old(b"set_noir_verifier"), &f.dao);
    v.set_oracle_zk_key(&old(b"set_oracle_zk_key"), &f.oracle, &U256::from_u32(env, 7));
    let g1 = |b: u8| BytesN::from_array(env, &[b; 64]);
    let g2 = |b: u8| BytesN::from_array(env, &[b; 128]);
    v.set_zk_verifying_key(&old(b"set_zk_verifying_key"), &Groth16VerifyingKey { alpha: g1(1), beta: g2(2), gamma: g2(3), delta: g2(4), ic: vec![env, g1(5), g1(6), g1(7), g1(8), g1(9), g1(10)] });
    v.update_parametric_bands(&old(b"update_parametric_bands"), &sym(&f, "Bicol"), &vec![env, PayoutBand { min_wind_speed: 100, payout_percentage: 50 }]);
    let guardians = vec![env, f.admin.pub_key_bytes(env)];
    v.set_guardians(&make_sigs(env, b"set_guardians", (guardians.clone(), 1u32), v.admin_nonce(), &[&f.admin]), &guardians, &1);
    v.set_dispute_window(&make_sigs(env, b"set_dispute_window", (600u64,), v.admin_nonce(), &[&f.admin]), &600);

    let mint = StellarAssetClient::new(env, &xlm);
    for who in [&f.lp, &f.lp2, &f.farmer] {
        mint.mint(who, &100_000);
    }
    v.deposit_reinsurance(&f.lp, &8_000);
    v.deposit_reinsurance(&f.lp2, &2_000);
    v.deposit_subsidy(&f.lp, &1_000);
    v.update_premium_rate(&sym(&f, "Luzon"), &125);
    // Luzon: cover sold at rate 125 with a subsidy. Bicol: a claimed policy.
    v.subscribe(&f.farmer, &sym(&f, "PAID"), &sym(&f, "Bicol"), &sym(&f, "S1"), &100);
    v.submit_weather_report(&f.oracle, &sym(&f, "ODETTE"), &sym(&f, "Bicol"), &80, &120);
    env.ledger().with_mut(|l| l.timestamp += 600);
    v.claim_payout(&f.farmer, &sym(&f, "PAID"), &sym(&f, "S1"), &sym(&f, "ODETTE"));
    v.originate_microloan(&f.farmer, &sym(&f, "LOAN"), &500, &100);
    v.repay_microloan(&f.farmer, &sym(&f, "LOAN"), &200);
    v.subscribe(&f.farmer, &sym(&f, "ACTIVE"), &sym(&f, "Luzon"), &sym(&f, "S1"), &700);
    v.submit_weather_report(&f.oracle, &sym(&f, "YOLANDA"), &sym(&f, "Luzon"), &100, &150);
    v.set_storm_alert(&f.oracle, &sym(&f, "Samar"), &sym(&f, "PAENG"), &(env.ledger().timestamp() + 86_400));
    f
}

/// Every storage entry of the vault, instance and persistent, except the nonce.
fn storage(f: &Fx) -> BTreeMap<String, String> {
    let mut all = BTreeMap::new();
    for (_, (entry, _)) in f.env.to_ledger_snapshot().ledger_entries {
        let LedgerEntryData::ContractData(d) = entry.data else { continue };
        if d.contract != ScAddress::from(&f.vault.address) {
            continue;
        }
        if let ScVal::ContractInstance(i) = &d.val {
            for e in i.storage.iter().flat_map(|m| m.0.iter()) {
                all.insert(format!("instance {:?}", e.key), format!("{:?}", e.val));
            }
        } else if d.durability == ContractDataDurability::Persistent {
            all.insert(format!("persistent {:?}", d.key), format!("{:?}", d.val));
        }
    }
    all.retain(|k, _| !k.contains("AdminNonce"));
    all
}

/// What the vault answers about that data. Reading proves it still decodes.
fn answers(f: &Fx) -> Vec<String> {
    let v = &f.vault;
    let s = |x: &str| sym(f, x);
    std::vec![
        format!("{:?}", v.get_admin_multisig()),
        format!("{:?}", v.get_guardians()),
        format!("{:?}", (v.get_guardian_nonce(), v.get_waiting_period(), v.get_dispute_window(), v.get_solvency_cap())),
        format!("{:?}", (v.get_zk_verifying_key(), v.get_noir_verifier(), v.get_oracle_zk_key(&f.oracle))),
        format!("{:?}", (v.get_total_reinsurance_deposited(), v.get_total_reinsurance_shares(), v.get_total_outstanding_coverage(), v.get_subsidy_balance())),
        format!("{:?}", (v.get_lp_shares(&f.lp), v.get_lp_shares(&f.lp2), v.get_premium_rate(&s("Luzon")))),
        format!("{:?}", (v.get_farmer_farms(&f.farmer), v.is_farmer_verified(&f.farmer), v.get_farmer_outstanding_principal(&f.farmer))),
        format!("{:?}", v.get_farm_policy(&f.farmer, &s("PAID"), &s("S1"))),
        format!("{:?}", v.get_farm_policy(&f.farmer, &s("ACTIVE"), &s("S1"))),
        format!("{:?}", v.get_policy_active_from(&f.farmer, &s("ACTIVE"), &s("S1"))),
        format!("{:?}", v.get_consensus_hold(&s("YOLANDA"), &s("Luzon"))),
        format!("{:?}", v.get_consensus_damage_percentage(&s("ODETTE"), &s("Bicol"))),
        format!("{:?}", v.get_storm_alert(&s("Samar"))),
    ]
}

fn upload(f: &Fx, wasm: &[u8]) -> BytesN<32> {
    f.env.deployer().upload_contract_wasm(Bytes::from_slice(&f.env, wasm))
}

fn runs(f: &Fx, hash: &BytesN<32>) -> bool {
    f.vault.address.executable() == Some(soroban_sdk::Executable::Wasm(hash.clone()))
}

/// The live code checks the old message, so this upgrade is signed the old way.
fn upgrade_to_release(f: &Fx) -> BytesN<32> {
    let new = upload(f, &release_build());
    let nonce = f.vault.admin_nonce();
    let bound = make_sigs(&f.env, b"upgrade", (new.clone(),), nonce, &[&f.admin]);
    assert!(f.vault.try_upgrade(&bound, &new).is_err(), "the live build accepted the new signature format");
    f.vault.upgrade(&make_unbound_sigs(&f.env, b"upgrade", nonce, &[&f.admin]), &new);
    assert!(runs(f, &new));
    assert_eq!(f.vault.admin_nonce(), nonce + 1);
    new
}

#[test]
fn every_entry_survives_the_upgrade_and_the_rollback() {
    let f = live_vault_with_data();
    let (stored, answered, balance) = (storage(&f), answers(&f), f.token.balance(&f.vault.address));
    // Every kind of key the vault writes today is in the fixture.
    for key in [
        "AdminMultisig", "XlmToken", "QuorumThreshold", "Oracle", "SingleOracle", "IsMainnetMode", "Verified", "SubsidyBalance",
        "TotalReinsuranceShares", "TotalReinsuranceDeposited", "TotalOutstandingCoverage", "LpShares", "Policy", "FarmList", "Report",
        "ReportedOracles", "ConsensusDamagePercentage", "ConsensusReached", "DaoAddress", "RiskZoneMultiplier", "MicroLoan",
        "FarmerOutstandingPrincipal", "ParametricBands", "OracleWindSpeed", "ZkVerifyingKey", "OracleZkKeyHash", "NoirVerifier", "StormAlert",
        "WaitingPeriodSecs", "PolicyActiveFrom", "ConsensusAt", "GuardianMultisig", "ConsensusHold", "DisputeWindowSecs",
    ] {
        assert!(stored.keys().any(|k| k.contains(&format!("ScSymbol(StringM({key}))"))), "{key} is not in the fixture");
    }

    let new = upgrade_to_release(&f);
    assert_eq!(storage(&f), stored);
    assert_eq!(answers(&f), answered);
    assert_eq!(f.token.balance(&f.vault.address), balance);

    // From here on the new format is needed, also to go back.
    let live = upload(&f, LIVE);
    let nonce = f.vault.admin_nonce();
    assert!(f.vault.try_upgrade(&make_unbound_sigs(&f.env, b"upgrade", nonce, &[&f.admin]), &live).is_err());
    let for_new = make_sigs(&f.env, b"upgrade", (new.clone(),), nonce, &[&f.admin]);
    assert!(f.vault.try_upgrade(&for_new, &live).is_err());
    f.vault.upgrade(&make_sigs(&f.env, b"upgrade", (live.clone(),), nonce, &[&f.admin]), &live);
    assert!(runs(&f, &live));
    assert_eq!(storage(&f), stored);
    assert_eq!(answers(&f), answered);

    // And the old code takes the old format again.
    f.vault.upgrade(&make_unbound_sigs(&f.env, b"upgrade", nonce + 1, &[&f.admin]), &new);
    assert!(runs(&f, &new));
}

#[test]
fn cover_and_deposits_from_before_the_upgrade_still_pay_out() {
    let f = live_vault_with_data();
    upgrade_to_release(&f);
    let v = &f.vault;
    // More cover is active than 80% of the pool: allowed when it was sold.
    assert!(v.get_total_outstanding_coverage() * 10 > v.get_total_reinsurance_deposited() * 8);
    // The release build sells nothing more on top, but keeps what was sold.
    let more = v.try_subscribe(&f.farmer, &sym(&f, "NEW"), &sym(&f, "Bicol"), &sym(&f, "S1"), &10);
    assert_eq!(more, Err(Ok(Error::CoverageCapExceeded)));

    f.env.ledger().with_mut(|l| l.timestamp += 600);
    let before = f.token.balance(&f.farmer);
    assert_eq!(v.claim_payout(&f.farmer, &sym(&f, "ACTIVE"), &sym(&f, "S1"), &sym(&f, "YOLANDA")), 8_750); // 700 * 125% * 10
    assert_eq!(f.token.balance(&f.farmer), before + 8_750);
    assert_eq!(v.get_total_outstanding_coverage(), 0);

    v.repay_microloan(&f.farmer, &sym(&f, "LOAN"), &300);
    for lp in [&f.lp, &f.lp2] {
        assert!(v.withdraw_reinsurance(lp, &v.get_lp_shares(lp)) > 0);
    }
    assert_eq!(v.get_total_reinsurance_shares(), 0);
}

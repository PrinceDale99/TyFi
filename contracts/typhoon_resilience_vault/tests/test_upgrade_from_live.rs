//! Rehearses the next testnet upgrade with the real code on both sides: the
//! build that is live on testnet (fixtures/vault_3a75f578.wasm) holding every
//! kind of data the vault stores, upgraded to the current release build, then
//! rolled back.
//!
//! Build first, from `contracts/`:
//!   stellar contract build --package typhoon_resilience_vault --optimize

mod helpers;
use helpers::{make_sigs, AdminKey};

use soroban_sdk::{
    testutils::{Address as _, ContractEvents, Events as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    vec,
    xdr::{ContractDataDurability, LedgerEntryData, ScAddress, ScVal},
    Address, Bytes, BytesN, Env, IntoVal, Symbol, U256,
};
use std::{collections::BTreeMap, path::Path};
use typhoon_resilience_vault::{verifier::Groth16VerifyingKey, Error, PayoutBand, TyphoonVaultClient};

const LIVE: &[u8] = include_bytes!("fixtures/vault_3a75f578.wasm");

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
/// entry points.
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
    macro_rules! admin {
        ($method:ident, $($arg:expr),+) => {
            v.$method(&make_sigs(env, stringify!($method).as_bytes(), ($($arg.clone(),)+), v.admin_nonce(), &[&f.admin]), $(&$arg),+)
        };
    }

    v.initialize(&vec![env, f.admin.pub_key_bytes(env)], &1, &xlm, &1, &false, &f.oracle);
    let g1 = |b: u8| BytesN::from_array(env, &[b; 64]);
    let g2 = |b: u8| BytesN::from_array(env, &[b; 128]);
    let vk = Groth16VerifyingKey { alpha: g1(1), beta: g2(2), gamma: g2(3), delta: g2(4), ic: vec![env, g1(5), g1(6), g1(7), g1(8), g1(9), g1(10)] };
    let guardians = vec![env, f.admin.pub_key_bytes(env)];
    admin!(set_oracle, f.oracle, true);
    admin!(set_single_oracle, f.oracle);
    admin!(verify_farmer, f.farmer, true);
    admin!(set_waiting_period, 0u64);
    admin!(set_quorum_threshold, 1u32);
    admin!(set_dao_address, f.dao);
    admin!(set_noir_verifier, f.dao);
    admin!(set_oracle_zk_key, f.oracle, U256::from_u32(env, 7));
    admin!(set_zk_verifying_key, vk);
    admin!(update_parametric_bands, sym(&f, "Bicol"), vec![env, PayoutBand { min_wind_speed: 100, payout_percentage: 50 }]);
    admin!(set_guardians, guardians, 1u32);
    admin!(set_dispute_window, 600u64);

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
    v.subscribe(&f.farmer, &sym(&f, "ACTIVE"), &sym(&f, "Luzon"), &sym(&f, "S1"), &500);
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

fn upgrade(f: &Fx, hash: &BytesN<32>) {
    let nonce = f.vault.admin_nonce();
    f.vault.upgrade(&make_sigs(&f.env, b"upgrade", (hash.clone(),), nonce, &[&f.admin]), hash);
    assert!(runs(f, hash));
    assert_eq!(f.vault.admin_nonce(), nonce + 1);
}

fn upgrade_to_release(f: &Fx) -> BytesN<32> {
    let new = upload(f, &release_build());
    upgrade(f, &new);
    new
}

/// Verifies a farmer and returns the vault's events from that call.
fn verify(f: &Fx, farmer: &Address, is_verified: bool) -> ContractEvents {
    let sigs = make_sigs(&f.env, b"verify_farmer", (farmer.clone(), is_verified), f.vault.admin_nonce(), &[&f.admin]);
    f.vault.verify_farmer(&sigs, farmer, &is_verified);
    f.env.events().all().filter_by_contract(&f.vault.address)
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

    // Back to the build that is live today, and forward again.
    let live = upload(&f, LIVE);
    for hash in [&live, &new] {
        upgrade(&f, hash);
        assert_eq!(storage(&f), stored);
        assert_eq!(answers(&f), answered);
    }
}

/// The one intended difference between the two builds.
#[test]
fn only_the_release_build_announces_a_verification() {
    let f = live_vault_with_data();
    let farmer = Address::generate(&f.env);
    assert_eq!(verify(&f, &farmer, true), vec![&f.env], "the live build is silent");
    assert!(f.vault.is_farmer_verified(&farmer));

    upgrade_to_release(&f);
    for is_verified in [false, true] {
        let topics = (sym(&f, "farmer_verified"), farmer.clone()).into_val(&f.env);
        assert_eq!(verify(&f, &farmer, is_verified), vec![&f.env, (f.vault.address.clone(), topics, is_verified.into_val(&f.env))]);
        assert_eq!(f.vault.is_farmer_verified(&farmer), is_verified);
    }
}

#[test]
fn cover_and_deposits_from_before_the_upgrade_still_pay_out() {
    let f = live_vault_with_data();
    upgrade_to_release(&f);
    let v = &f.vault;
    // The solvency cap still refuses cover beyond 80% of the pool.
    let more = v.try_subscribe(&f.farmer, &sym(&f, "NEW"), &sym(&f, "Bicol"), &sym(&f, "S1"), &500);
    assert_eq!(more, Err(Ok(Error::CoverageCapExceeded)));

    f.env.ledger().with_mut(|l| l.timestamp += 600);
    let before = f.token.balance(&f.farmer);
    assert_eq!(v.claim_payout(&f.farmer, &sym(&f, "ACTIVE"), &sym(&f, "S1"), &sym(&f, "YOLANDA")), 6_250); // 500 * 125% * 10
    assert_eq!(f.token.balance(&f.farmer), before + 6_250);
    assert_eq!(v.get_total_outstanding_coverage(), 0);

    v.repay_microloan(&f.farmer, &sym(&f, "LOAN"), &300);
    for lp in [&f.lp, &f.lp2] {
        assert!(v.withdraw_reinsurance(lp, &v.get_lp_shares(lp)) > 0);
    }
    assert_eq!(v.get_total_reinsurance_shares(), 0);
}

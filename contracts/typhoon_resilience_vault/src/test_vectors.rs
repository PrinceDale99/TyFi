//! Signed-message vectors shared with the Node signer (scripts/month2/lib.mjs).
//! The signatures in the file are fed to the real contract, so if either side
//! changes how it encodes the message, one of the two test suites fails.

extern crate std;

use super::*;
use crate::test::set_oracle_active;
use crate::test_guardian::{digest, keys_vec, vault, xdr_bytes, Key};
use crate::verifier::Groth16VerifyingKey;
use soroban_sdk::{testutils::Address as _, vec, Bytes, Env, Vec};
use std::string::String;

const FILE: &str = include_str!("../../test_vectors/multisig_args.json");

/// The object stored under a top-level `name`.
fn section(name: &str) -> &'static str {
    let start = FILE.find(&std::format!("\"{name}\": {{")).expect("section");
    let rest = &FILE[start..];
    &rest[..rest.find("\n  }").expect("section end")]
}

/// Every value of `"key": value` in document order, without quotes.
fn values(json: &str, key: &str) -> std::vec::Vec<String> {
    json.split(&std::format!("\"{key}\": "))
        .skip(1)
        .map(|s| s.split([',', '\n', '\r']).next().unwrap().trim_matches('"').into())
        .collect()
}

fn hex<const N: usize>(s: &str) -> [u8; N] {
    assert_eq!(s.len(), 2 * N);
    core::array::from_fn(|i| u8::from_str_radix(&s[2 * i..2 * i + 2], 16).unwrap())
}

fn to_hex(b: &[u8]) -> String {
    b.iter().map(|x| std::format!("{x:02x}")).collect()
}

fn signatures(env: &Env, json: &str) -> Vec<(BytesN<32>, BytesN<64>)> {
    let mut sigs = Vec::new(env);
    for (k, s) in values(json, "public_key").iter().zip(values(json, "signature")) {
        sigs.push_back((BytesN::from_array(env, &hex(k)), BytesN::from_array(env, &hex(&s))));
    }
    assert_eq!(sigs.len(), 2);
    sigs
}

#[test]
fn contract_accepts_the_shared_guardian_cancel_vector() {
    let v = section("guardian_cancel_hold");
    let env = Env::default();
    let (client, id, _) = vault(&env);
    let typhoon = Symbol::new(&env, &values(v, "typhoon_id")[0]);
    let region = Symbol::new(&env, &values(v, "region")[0]);

    let args = xdr_bytes(&(typhoon.clone(), region.clone()).to_xdr(&env));
    assert_eq!(to_hex(&args), values(v, "args_xdr")[0]);
    assert_eq!(to_hex(&digest(0, b"guardian_cancel_hold", &args)), values(v, "digest")[0]);

    let g = [Key::new(11), Key::new(12), Key::new(13)];
    let ms = GuardianMultisig { keys: keys_vec(&env, &[&g[0], &g[1], &g[2]]), threshold: 2 };
    env.as_contract(&id, || env.storage().instance().set(&DataKey::GuardianMultisig, &ms));
    let oracle = Address::generate(&env);
    set_oracle_active(&env, &id, &oracle, true);
    env.mock_all_auths();
    client.submit_weather_report(&oracle, &typhoon, &region, &100, &150);

    client.guardian_cancel_hold(&signatures(&env, v), &typhoon, &region);
    assert!(client.get_consensus_hold(&typhoon, &region).unwrap().cancelled);
}

/// Checks one admin vector: the encoding of `args` and the digest match the
/// file, and the contract accepts the file's signatures for that call.
macro_rules! admin_vector {
    ($env:ident, $method:ident, $name:literal, $($arg:expr),+) => {{
        let v = section($name);
        let (client, _id, _) = vault(&$env); // admins are seeds 1..=3, threshold 2
        let args = xdr_bytes(&($($arg.clone(),)+).to_xdr(&$env));
        assert_eq!(to_hex(&args), values(v, "args_xdr")[0], $name);
        let args_hash = xdr_bytes(&$env.crypto().sha256(&Bytes::from_slice(&$env, &args)).into());
        assert_eq!(to_hex(&digest(0, $name.as_bytes(), &args_hash)), values(v, "digest")[0], $name);
        assert_eq!(client.$method(&signatures(&$env, v), $(&$arg),+), Ok(Ok(())), $name);
        assert_eq!(client.admin_nonce(), 1, $name);
    }};
}

/// The same values are written out in scripts/month2/lib.test.mjs.
#[test]
fn contract_accepts_the_shared_admin_vectors() {
    let env = Env::default();
    let account = Address::from_str(&env, "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF");
    let contract = Address::from_str(&env, "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC");
    let g1 = |b: u8| BytesN::from_array(&env, &[b; 64]);
    let g2 = |b: u8| BytesN::from_array(&env, &[b; 128]);
    let keys: Vec<BytesN<32>> = vec![&env, BytesN::from_array(&env, &[7; 32]), BytesN::from_array(&env, &[8; 32])];
    let vk = Groth16VerifyingKey { alpha: g1(1), beta: g2(2), gamma: g2(3), delta: g2(4), ic: vec![&env, g1(5), g1(6), g1(7), g1(8), g1(9), g1(10)] };
    let key_hash = U256::from_u128(&env, 12_345_678_901_234_567_890);
    let bands = vec![&env, PayoutBand { min_wind_speed: 100, payout_percentage: 20 }];
    let luzon = Symbol::new(&env, "Luzon");
    let wasm = env.deployer().upload_contract_wasm(Bytes::from_slice(&env, include_bytes!("../tests/fixtures/vault_9901fbdf.wasm")));

    admin_vector!(env, try_set_guardians, "set_guardians", keys, 2u32);
    admin_vector!(env, try_rotate_admin_multisig, "rotate_admin_multisig", keys, 2u32);
    admin_vector!(env, try_set_oracle, "set_oracle", account, true);
    admin_vector!(env, try_set_single_oracle, "set_single_oracle", account);
    admin_vector!(env, try_set_zk_verifying_key, "set_zk_verifying_key", vk);
    admin_vector!(env, try_set_oracle_zk_key, "set_oracle_zk_key", account, key_hash);
    admin_vector!(env, try_set_noir_verifier, "set_noir_verifier", contract);
    admin_vector!(env, try_verify_farmer, "verify_farmer", contract, true);
    admin_vector!(env, try_set_waiting_period, "set_waiting_period", 600u64);
    admin_vector!(env, try_set_dispute_window, "set_dispute_window", 600u64);
    admin_vector!(env, try_set_quorum_threshold, "set_quorum_threshold", 2u32);
    admin_vector!(env, try_set_dao_address, "set_dao_address", contract);
    admin_vector!(env, try_update_parametric_bands, "update_parametric_bands", luzon, bands);
    admin_vector!(env, try_upgrade, "upgrade", wasm);
}

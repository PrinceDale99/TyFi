//! Signed-message vectors shared with the Node signer (scripts/month2/lib.mjs).
//! The signatures in the file are fed to the real contract, so if either side
//! changes how it encodes the message, one of the two test suites fails.

extern crate std;

use super::*;
use crate::test::set_oracle_active;
use crate::test_guardian::{digest, keys_vec, vault, xdr_bytes, Key};
use soroban_sdk::{testutils::Address as _, Env, Vec};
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

#[test]
fn contract_accepts_the_shared_dispute_window_vector() {
    let v = section("set_dispute_window");
    let env = Env::default();
    let (client, _id, _) = vault(&env); // admins are seeds 1..=3, threshold 2
    let secs: u64 = values(v, "secs")[0].parse().unwrap();
    assert_eq!(to_hex(&xdr_bytes(&(secs,).to_xdr(&env))), values(v, "args_xdr")[0]);
    client.set_dispute_window(&signatures(&env, v), &secs);
    assert_eq!(client.get_dispute_window(), secs);
}

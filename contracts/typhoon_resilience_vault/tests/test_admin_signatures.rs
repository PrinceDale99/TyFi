//! Every admin call signs its exact arguments: a signature made for one value
//! must fail with any other value, and signatures that do not cover the
//! arguments must fail always. Real ed25519 keys against the production check.

mod helpers;
use helpers::{make_sigs, make_unbound_sigs, AdminKey};

use soroban_sdk::{testutils::Address as _, vec, Address, Bytes, BytesN, Env, Symbol, Vec, U256};
use typhoon_resilience_vault::{verifier::Groth16VerifyingKey, PayoutBand, TyphoonVault, TyphoonVaultClient};

struct Fx {
    env: Env,
    vault: TyphoonVaultClient<'static>,
    admins: [AdminKey; 2],
}

fn setup() -> Fx {
    let env = Env::default();
    let admins = [AdminKey::from_seed([0x11; 32]), AdminKey::from_seed([0x22; 32])];
    let vault = TyphoonVaultClient::new(&env, &env.register(TyphoonVault, ()));
    let keys = vec![&env, admins[0].pub_key_bytes(&env), admins[1].pub_key_bytes(&env)];
    vault.initialize(&keys, &2, &Address::generate(&env), &1, &false, &Address::generate(&env));
    Fx { env, vault, admins }
}

/// Signs `$name` for the arguments `$good`, then checks that:
/// each `$bad` argument list is refused with that signature and changes nothing,
/// a signature that leaves the arguments out is refused,
/// `$good` itself is accepted, once.
macro_rules! signature_covers_arguments {
    ($f:ident, $method:ident, $name:literal, ($($good:expr),+), $( bad ($($bad:expr),+) ),+) => {{
        let keys = [&$f.admins[0], &$f.admins[1]];
        let nonce = $f.vault.admin_nonce();
        let sigs = make_sigs(&$f.env, $name, ($($good.clone(),)+), nonce, &keys);
        $(
            let refused = $f.vault.$method(&sigs, $(&$bad),+);
            assert!(matches!(refused, Err(Err(_))), "a signature for other arguments was accepted: {refused:?}");
            assert_eq!($f.vault.admin_nonce(), nonce);
        )+
        let unbound = make_unbound_sigs(&$f.env, $name, nonce, &keys);
        let refused = $f.vault.$method(&unbound, $(&$good),+);
        assert!(matches!(refused, Err(Err(_))), "a signature without arguments was accepted: {refused:?}");
        assert_eq!($f.vault.admin_nonce(), nonce);

        assert_eq!($f.vault.$method(&sigs, $(&$good),+), Ok(Ok(())));
        assert_eq!($f.vault.admin_nonce(), nonce + 1);
        assert!($f.vault.$method(&sigs, $(&$good),+).is_err(), "the same signature worked twice");
    }};
}

#[test]
fn set_oracle() {
    let f = setup();
    let (a, b) = (Address::generate(&f.env), Address::generate(&f.env));
    signature_covers_arguments!(f, try_set_oracle, b"set_oracle", (a, true), bad(b, true), bad(a, false));
}

#[test]
fn set_single_oracle() {
    let f = setup();
    let (a, b) = (Address::generate(&f.env), Address::generate(&f.env));
    signature_covers_arguments!(f, try_set_single_oracle, b"set_single_oracle", (a), bad(b));
}

#[test]
fn set_zk_verifying_key() {
    let f = setup();
    let g1 = |n: u8| BytesN::from_array(&f.env, &[n; 64]);
    let g2 = |n: u8| BytesN::from_array(&f.env, &[n; 128]);
    let vk = Groth16VerifyingKey { alpha: g1(1), beta: g2(2), gamma: g2(3), delta: g2(4), ic: vec![&f.env, g1(5), g1(6), g1(7), g1(8), g1(9), g1(10)] };
    let mut other = vk.clone();
    other.ic.set(5, g1(11));
    signature_covers_arguments!(f, try_set_zk_verifying_key, b"set_zk_verifying_key", (vk), bad(other));
}

#[test]
fn set_oracle_zk_key() {
    let f = setup();
    let (a, b) = (Address::generate(&f.env), Address::generate(&f.env));
    let (one, two) = (U256::from_u32(&f.env, 1), U256::from_u32(&f.env, 2));
    signature_covers_arguments!(f, try_set_oracle_zk_key, b"set_oracle_zk_key", (a, one), bad(b, one), bad(a, two));
}

#[test]
fn set_noir_verifier() {
    let f = setup();
    let (a, b) = (Address::generate(&f.env), Address::generate(&f.env));
    signature_covers_arguments!(f, try_set_noir_verifier, b"set_noir_verifier", (a), bad(b));
}

#[test]
fn verify_farmer() {
    let f = setup();
    let (a, b) = (Address::generate(&f.env), Address::generate(&f.env));
    signature_covers_arguments!(f, try_verify_farmer, b"verify_farmer", (a, true), bad(b, true), bad(a, false));
}

#[test]
fn set_waiting_period() {
    let f = setup();
    signature_covers_arguments!(f, try_set_waiting_period, b"set_waiting_period", (600u64), bad(0u64));
}

#[test]
fn set_quorum_threshold() {
    let f = setup();
    signature_covers_arguments!(f, try_set_quorum_threshold, b"set_quorum_threshold", (3u32), bad(1u32));
}

#[test]
fn set_dao_address() {
    let f = setup();
    let (a, b) = (Address::generate(&f.env), Address::generate(&f.env));
    signature_covers_arguments!(f, try_set_dao_address, b"set_dao_address", (a), bad(b));
}

#[test]
fn update_parametric_bands() {
    let f = setup();
    let band = |wind, pct| PayoutBand { min_wind_speed: wind, payout_percentage: pct };
    let (luzon, visayas) = (Symbol::new(&f.env, "Luzon"), Symbol::new(&f.env, "Visayas"));
    let bands = vec![&f.env, band(100, 20), band(150, 60)];
    let easier = vec![&f.env, band(100, 20), band(151, 60)];
    signature_covers_arguments!(f, try_update_parametric_bands, b"update_parametric_bands", (luzon, bands), bad(visayas, bands), bad(luzon, easier));
}

#[test]
fn rotate_admin_multisig() {
    let f = setup();
    let key = |n: u8| AdminKey::from_seed([n; 32]).pub_key_bytes(&f.env);
    let (new, other) = (vec![&f.env, key(1), key(2)], vec![&f.env, key(1), key(3)]);
    signature_covers_arguments!(f, try_rotate_admin_multisig, b"rotate_admin_multisig", (new, 2u32), bad(other, 2u32), bad(new, 1u32));
}

/// The two that already signed their arguments, held to the same check.
#[test]
fn set_guardians_and_set_dispute_window() {
    let f = setup();
    let key = |n: u8| AdminKey::from_seed([n; 32]).pub_key_bytes(&f.env);
    let (keys, other): (Vec<BytesN<32>>, _) = (vec![&f.env, key(1), key(2)], vec![&f.env, key(1), key(3)]);
    signature_covers_arguments!(f, try_set_guardians, b"set_guardians", (keys, 2u32), bad(other, 2u32), bad(keys, 1u32));
    signature_covers_arguments!(f, try_set_dispute_window, b"set_dispute_window", (600u64), bad(60u64));
}

#[test]
fn upgrade() {
    let f = setup();
    let keys = [&f.admins[0], &f.admins[1]];
    let approved = f.env.deployer().upload_contract_wasm(Bytes::from_slice(&f.env, include_bytes!("fixtures/vault_9901fbdf.wasm")));
    let other = BytesN::from_array(&f.env, &[0x42; 32]);
    let sigs = make_sigs(&f.env, b"upgrade", (approved.clone(),), 0, &keys);

    assert!(matches!(f.vault.try_upgrade(&sigs, &other), Err(Err(_))));
    assert!(matches!(f.vault.try_upgrade(&make_unbound_sigs(&f.env, b"upgrade", 0, &keys), &approved), Err(Err(_))));
    assert_eq!(f.vault.admin_nonce(), 0);

    assert_eq!(f.vault.try_upgrade(&sigs, &approved), Ok(Ok(())));
    assert_eq!(f.vault.admin_nonce(), 1);
}

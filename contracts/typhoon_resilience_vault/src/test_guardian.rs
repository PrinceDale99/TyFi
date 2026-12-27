//! Guardian multisig: storage, `set_guardians` (admin-authorised) and the
//! `require_guardian_auth` helper. Real ed25519 signatures throughout; the
//! helper is exercised through `env.as_contract` because the guardian entry
//! points that call it arrive in the next commit group.

extern crate std;

use super::*;
use ed25519_dalek::{Signer, SigningKey};
use sha2::{Digest, Sha256};
use soroban_sdk::{testutils::Address as _, xdr::ToXdr, Address, Bytes, BytesN, Env, Vec};

pub(crate) struct Key(SigningKey);

impl Key {
    pub(crate) fn new(seed: u8) -> Self {
        Key(SigningKey::from_bytes(&[seed; 32]))
    }
    pub(crate) fn public(&self, env: &Env) -> BytesN<32> {
        BytesN::from_array(env, self.0.verifying_key().as_bytes())
    }
    pub(crate) fn sign(&self, env: &Env, digest: [u8; 32]) -> (BytesN<32>, BytesN<64>) {
        (self.public(env), BytesN::from_array(env, &self.0.sign(&digest).to_bytes()))
    }
}

pub(crate) fn digest(nonce: u64, fn_name: &[u8], args: &[u8]) -> [u8; 32] {
    let mut h = Sha256::new();
    h.update(nonce.to_be_bytes());
    h.update(fn_name);
    h.update(args);
    h.finalize().into()
}

pub(crate) fn xdr_bytes(b: &Bytes) -> std::vec::Vec<u8> {
    let mut out = std::vec![0u8; b.len() as usize];
    b.copy_into_slice(&mut out);
    out
}

pub(crate) fn keys_vec(env: &Env, keys: &[&Key]) -> Vec<BytesN<32>> {
    let mut v = Vec::new(env);
    for k in keys {
        v.push_back(k.public(env));
    }
    v
}

/// Vault with a 2-of-3 admin multisig (seeds 1..=3). Returns client, id, admin keys.
pub(crate) fn vault(env: &Env) -> (TyphoonVaultClient<'static>, Address, [Key; 3]) {
    let admins = [Key::new(1), Key::new(2), Key::new(3)];
    let id = env.register_contract(None, TyphoonVault);
    let client = TyphoonVaultClient::new(env, &id);
    let token_admin = Address::generate(env);
    let xlm = env.register_stellar_asset_contract(token_admin);
    let oracle = Address::generate(env);
    client.initialize(&keys_vec(env, &[&admins[0], &admins[1], &admins[2]]), &2, &xlm, &1, &false, &oracle);
    (client, id, admins)
}

/// Admin signatures for one call, bound to its arguments:
/// sha256( nonce || fn_name || sha256(xdr(args)) ).
pub(crate) fn admin_sigs(env: &Env, client: &TyphoonVaultClient, signers: &[&Key], fn_name: &[u8], args: impl ToXdr) -> Vec<(BytesN<32>, BytesN<64>)> {
    let args_hash: [u8; 32] = Sha256::digest(xdr_bytes(&args.to_xdr(env))).into();
    let d = digest(client.admin_nonce(), fn_name, &args_hash);
    let mut sigs = Vec::new(env);
    for s in signers {
        sigs.push_back(s.sign(env, d));
    }
    sigs
}

fn admin_sigs_set_guardians(env: &Env, client: &TyphoonVaultClient, signers: &[&Key], keys: &Vec<BytesN<32>>, threshold: u32) -> Vec<(BytesN<32>, BytesN<64>)> {
    admin_sigs(env, client, signers, b"set_guardians", (keys.clone(), threshold))
}

/// Vault with guardians (seeds 11..=13, 2-of-3) installed via the real admin path.
fn vault_with_guardians(env: &Env) -> (TyphoonVaultClient<'static>, Address, [Key; 3]) {
    let (client, id, admins) = vault(env);
    let g = [Key::new(11), Key::new(12), Key::new(13)];
    let keys = keys_vec(env, &[&g[0], &g[1], &g[2]]);
    let sigs = admin_sigs_set_guardians(env, &client, &[&admins[0], &admins[1]], &keys, 2);
    client.set_guardians(&sigs, &keys, &2);
    (client, id, g)
}

fn args_for(env: &Env, region: &str) -> Bytes {
    (Symbol::new(env, region), Symbol::new(env, "YOLANDA"), 9_999u64).to_xdr(env)
}

pub(crate) fn guardian_sigs(env: &Env, nonce: u64, fn_name: &[u8], args: &Bytes, signers: &[&Key]) -> Vec<(BytesN<32>, BytesN<64>)> {
    let d = digest(nonce, fn_name, &xdr_bytes(args));
    let mut sigs = Vec::new(env);
    for s in signers {
        sigs.push_back(s.sign(env, d));
    }
    sigs
}

fn call_helper(
    env: &Env,
    id: &Address,
    fn_name: &[u8],
    args: Bytes,
    sigs: Vec<(BytesN<32>, BytesN<64>)>,
) -> Result<(), Error> {
    env.as_contract(id, || require_guardian_auth(env, fn_name, args, sigs))
}

// --- set_guardians --------------------------------------------------------

#[test]
fn set_guardians_stores_keys_and_advances_admin_nonce() {
    let env = Env::default();
    let (client, _id, g) = vault_with_guardians(&env);
    let stored = client.get_guardians().expect("guardians stored");
    assert_eq!(stored.threshold, 2);
    assert_eq!(stored.keys, keys_vec(&env, &[&g[0], &g[1], &g[2]]));
    assert_eq!(client.admin_nonce(), 1);
    assert_eq!(client.get_guardian_nonce(), 0);
}

#[test]
fn guardians_are_unset_by_default() {
    let env = Env::default();
    let (client, _id, _) = vault(&env);
    assert!(client.get_guardians().is_none());
    assert_eq!(client.get_guardian_nonce(), 0);
}

#[test]
fn set_guardians_needs_admin_threshold() {
    let env = Env::default();
    let (client, _id, admins) = vault(&env);
    let g = [Key::new(11), Key::new(12)];
    let keys = keys_vec(&env, &[&g[0], &g[1]]);
    let sigs = admin_sigs_set_guardians(&env, &client, &[&admins[0]], &keys, 1);
    assert_eq!(client.try_set_guardians(&sigs, &keys, &1), Err(Ok(Error::InsufficientSignatures)));
    assert!(client.get_guardians().is_none());
}

#[test]
fn set_guardians_rejects_guardian_signatures() {
    // Guardian keys must not be able to rotate themselves.
    let env = Env::default();
    let (client, _id, g) = vault_with_guardians(&env);
    let new = Key::new(21);
    let keys = keys_vec(&env, &[&new]);
    let sigs = admin_sigs_set_guardians(&env, &client, &[&g[0], &g[1]], &keys, 1);
    assert_eq!(client.try_set_guardians(&sigs, &keys, &1), Err(Ok(Error::InsufficientSignatures)));
}

#[test]
fn set_guardians_signature_is_bound_to_its_arguments() {
    // Admin signs for keys A; replaying that signature with keys B must fail.
    let env = Env::default();
    let (client, _id, admins) = vault(&env);
    let a = keys_vec(&env, &[&Key::new(11), &Key::new(12)]);
    let b = keys_vec(&env, &[&Key::new(66), &Key::new(67)]);
    let sigs = admin_sigs_set_guardians(&env, &client, &[&admins[0], &admins[1]], &a, 2);
    assert!(client.try_set_guardians(&sigs, &b, &2).is_err());
    assert!(client.get_guardians().is_none());
}

#[test]
fn set_guardians_validates_threshold_and_duplicates() {
    let env = Env::default();
    let (client, _id, admins) = vault(&env);
    let g = [Key::new(11), Key::new(12)];
    let keys = keys_vec(&env, &[&g[0], &g[1]]);

    for bad in [0u32, 3u32] {
        let sigs = admin_sigs_set_guardians(&env, &client, &[&admins[0], &admins[1]], &keys, bad);
        assert_eq!(client.try_set_guardians(&sigs, &keys, &bad), Err(Ok(Error::InsufficientSignatures)));
    }

    let dup = keys_vec(&env, &[&g[0], &g[0]]);
    let sigs = admin_sigs_set_guardians(&env, &client, &[&admins[0], &admins[1]], &dup, 1);
    assert_eq!(client.try_set_guardians(&sigs, &dup, &1), Err(Ok(Error::InvalidAmount)));
    assert!(client.get_guardians().is_none());
}

#[test]
fn set_guardians_can_replace_existing_guardians() {
    let env = Env::default();
    let (client, _id, admins) = vault(&env);
    let first = keys_vec(&env, &[&Key::new(11)]);
    let sigs = admin_sigs_set_guardians(&env, &client, &[&admins[0], &admins[1]], &first, 1);
    client.set_guardians(&sigs, &first, &1);
    let second = keys_vec(&env, &[&Key::new(31), &Key::new(32)]);
    let sigs = admin_sigs_set_guardians(&env, &client, &[&admins[1], &admins[2]], &second, 2);
    client.set_guardians(&sigs, &second, &2);
    assert_eq!(client.get_guardians().unwrap().keys, second);
}

// --- require_guardian_auth ------------------------------------------------

#[test]
fn guardian_auth_fails_when_guardians_not_set() {
    let env = Env::default();
    let (_client, id, _) = vault(&env);
    let args = args_for(&env, "REGION_X");
    let sigs = guardian_sigs(&env, 0, b"guardian_set_storm_alert", &args, &[&Key::new(11), &Key::new(12)]);
    assert_eq!(call_helper(&env, &id, b"guardian_set_storm_alert", args, sigs), Err(Error::GuardianNotSet));
}

#[test]
fn guardian_auth_accepts_two_of_three_and_advances_nonce() {
    let env = Env::default();
    let (client, id, g) = vault_with_guardians(&env);
    let args = args_for(&env, "REGION_X");
    let sigs = guardian_sigs(&env, 0, b"guardian_set_storm_alert", &args, &[&g[0], &g[2]]);
    assert_eq!(call_helper(&env, &id, b"guardian_set_storm_alert", args, sigs), Ok(()));
    assert_eq!(client.get_guardian_nonce(), 1);
}

#[test]
fn guardian_auth_accepts_extra_valid_signatures() {
    let env = Env::default();
    let (_client, id, g) = vault_with_guardians(&env);
    let args = args_for(&env, "REGION_X");
    let sigs = guardian_sigs(&env, 0, b"f", &args, &[&g[0], &g[1], &g[2]]);
    assert_eq!(call_helper(&env, &id, b"f", args, sigs), Ok(()));
}

#[test]
fn guardian_auth_one_signature_is_not_enough_and_nonce_stays() {
    let env = Env::default();
    let (client, id, g) = vault_with_guardians(&env);
    let args = args_for(&env, "REGION_X");
    let sigs = guardian_sigs(&env, 0, b"f", &args, &[&g[0]]);
    assert_eq!(call_helper(&env, &id, b"f", args, sigs), Err(Error::InsufficientSignatures));
    assert_eq!(client.get_guardian_nonce(), 0);
}

#[test]
fn guardian_auth_empty_signature_list_fails() {
    let env = Env::default();
    let (_client, id, _g) = vault_with_guardians(&env);
    assert_eq!(
        call_helper(&env, &id, b"f", args_for(&env, "REGION_X"), Vec::new(&env)),
        Err(Error::InsufficientSignatures)
    );
}

#[test]
fn guardian_auth_rejects_duplicate_signer() {
    // One guardian signing twice must not satisfy a 2-of-3 threshold.
    let env = Env::default();
    let (client, id, g) = vault_with_guardians(&env);
    let args = args_for(&env, "REGION_X");
    let sigs = guardian_sigs(&env, 0, b"f", &args, &[&g[0], &g[0]]);
    assert_eq!(call_helper(&env, &id, b"f", args, sigs), Err(Error::Unauthorized));
    assert_eq!(client.get_guardian_nonce(), 0);
}

#[test]
fn guardian_auth_rejects_key_outside_guardian_set() {
    let env = Env::default();
    let (_client, id, g) = vault_with_guardians(&env);
    let args = args_for(&env, "REGION_X");
    let outsider = Key::new(99);
    let sigs = guardian_sigs(&env, 0, b"f", &args, &[&g[0], &outsider]);
    assert_eq!(call_helper(&env, &id, b"f", args, sigs), Err(Error::Unauthorized));
}

#[test]
fn guardian_auth_rejects_admin_keys() {
    let env = Env::default();
    let (_client, id, _g) = vault_with_guardians(&env);
    let args = args_for(&env, "REGION_X");
    let sigs = guardian_sigs(&env, 0, b"f", &args, &[&Key::new(1), &Key::new(2)]);
    assert_eq!(call_helper(&env, &id, b"f", args, sigs), Err(Error::Unauthorized));
}

#[test]
#[should_panic]
fn guardian_auth_signature_for_region_x_cannot_be_replayed_for_region_y() {
    let env = Env::default();
    let (_client, id, g) = vault_with_guardians(&env);
    let signed_for = args_for(&env, "REGION_X");
    let sigs = guardian_sigs(&env, 0, b"f", &signed_for, &[&g[0], &g[1]]);
    let _ = call_helper(&env, &id, b"f", args_for(&env, "REGION_Y"), sigs);
}

#[test]
#[should_panic]
fn guardian_auth_signature_for_one_function_cannot_be_used_for_another() {
    let env = Env::default();
    let (_client, id, g) = vault_with_guardians(&env);
    let args = args_for(&env, "REGION_X");
    let sigs = guardian_sigs(&env, 0, b"guardian_set_storm_alert", &args, &[&g[0], &g[1]]);
    let _ = call_helper(&env, &id, b"guardian_clear_storm_alert", args, sigs);
}

#[test]
#[should_panic]
fn guardian_auth_signatures_cannot_be_reused() {
    let env = Env::default();
    let (_client, id, g) = vault_with_guardians(&env);
    let args = args_for(&env, "REGION_X");
    let sigs = guardian_sigs(&env, 0, b"f", &args, &[&g[0], &g[1]]);
    assert_eq!(call_helper(&env, &id, b"f", args.clone(), sigs.clone()), Ok(()));
    // Nonce is now 1; the same signatures were made over nonce 0.
    let _ = call_helper(&env, &id, b"f", args, sigs);
}

#[test]
fn guardian_auth_works_again_with_the_next_nonce() {
    let env = Env::default();
    let (client, id, g) = vault_with_guardians(&env);
    let args = args_for(&env, "REGION_X");
    for n in 0..3u64 {
        let sigs = guardian_sigs(&env, n, b"f", &args, &[&g[1], &g[2]]);
        assert_eq!(call_helper(&env, &id, b"f", args.clone(), sigs), Ok(()));
    }
    assert_eq!(client.get_guardian_nonce(), 3);
}

#[test]
fn guardian_nonce_is_independent_of_admin_nonce() {
    let env = Env::default();
    let (client, id, g) = vault_with_guardians(&env);
    let admin_nonce_before = client.admin_nonce();
    let args = args_for(&env, "REGION_X");
    let sigs = guardian_sigs(&env, 0, b"f", &args, &[&g[0], &g[1]]);
    call_helper(&env, &id, b"f", args, sigs).unwrap();
    assert_eq!(client.admin_nonce(), admin_nonce_before);
}

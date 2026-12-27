// Run: node --test scripts/month2/lib.test.mjs
// The Rust side of the same vectors is contracts/typhoon_resilience_vault/src/test_vectors.rs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import { adminDigest, adminDigestFor, cancelHoldArgs, multisigDigest, sv, tupleXdr } from './lib.mjs';

const vectors = JSON.parse(fs.readFileSync(new URL('../../contracts/test_vectors/multisig_args.json', import.meta.url), 'utf8'));

function checkSigners(v, digest) {
  for (const s of v.signers) {
    const kp = Keypair.fromRawEd25519Seed(Buffer.alloc(32, s.seed_byte));
    assert.equal(kp.rawPublicKey().toString('hex'), s.public_key);
    assert.equal(kp.sign(digest).toString('hex'), s.signature);
  }
}

test('guardian_cancel_hold message matches the shared vector', () => {
  const v = vectors.guardian_cancel_hold;
  const args = cancelHoldArgs(v.typhoon_id, v.region);
  assert.equal(args.toString('hex'), v.args_xdr);
  const digest = multisigDigest(v.nonce, v.fn_name, args);
  assert.equal(digest.toString('hex'), v.digest);
  checkSigners(v, digest);
});

// The same values are written out in Rust in test_vectors.rs.
const ACCOUNT = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const CONTRACT = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const fill = (byte, length) => sv.bytes(Buffer.alloc(length, byte).toString('hex'));
const ADMIN_CALLS = {
  set_guardians: [sv.vec([fill(7, 32), fill(8, 32)]), sv.u32(2)],
  rotate_admin_multisig: [sv.vec([fill(7, 32), fill(8, 32)]), sv.u32(2)],
  set_oracle: [sv.address(ACCOUNT), sv.bool(true)],
  set_single_oracle: [sv.address(ACCOUNT)],
  set_zk_verifying_key: [sv.struct({ alpha: fill(1, 64), beta: fill(2, 128), gamma: fill(3, 128), delta: fill(4, 128), ic: sv.vec([5, 6, 7, 8, 9, 10].map((b) => fill(b, 64))) })],
  set_oracle_zk_key: [sv.address(ACCOUNT), sv.u256(12345678901234567890n)],
  set_noir_verifier: [sv.address(CONTRACT)],
  verify_farmer: [sv.address(CONTRACT), sv.bool(true)],
  set_waiting_period: [sv.u64(600)],
  set_dispute_window: [sv.u64(600)],
  set_quorum_threshold: [sv.u32(2)],
  set_dao_address: [sv.address(CONTRACT)],
  upgrade: [sv.bytes('9901fbdfd529ddce3d9401d6b76d82329b4e807e2cbedb3a7739c2ed84054d14')],
  update_parametric_bands: [sv.symbol('Luzon'), sv.vec([sv.struct({ min_wind_speed: sv.u32(100), payout_percentage: sv.u32(20) })])],
};

for (const [fn, args] of Object.entries(ADMIN_CALLS)) {
  test(`${fn} message matches the shared vector`, () => {
    const v = vectors[fn];
    assert.equal(tupleXdr(...args).toString('hex'), v.args_xdr);
    const digest = adminDigest(v.nonce, v.fn_name, args);
    assert.equal(digest.toString('hex'), v.digest);
    checkSigners(v, digest);
  });
}

test('the live build decides the message: name only before the upgrade and after a rollback, arguments otherwise', () => {
  const old = '9901fbdfd529ddce3d9401d6b76d82329b4e807e2cbedb3a7739c2ed84054d14';
  const hex = (d) => d.toString('hex');
  assert.equal(hex(adminDigestFor(old, 25, 'upgrade', ADMIN_CALLS.upgrade)), hex(multisigDigest(25, 'upgrade')));
  assert.equal(hex(adminDigestFor(old, 25, 'set_dispute_window', [sv.u64(600)])), hex(adminDigest(25, 'set_dispute_window', [sv.u64(600)])));
  // Any build that is not on the list, known or not, gets the bound message.
  assert.equal(hex(adminDigestFor('00'.repeat(32), 25, 'upgrade', ADMIN_CALLS.upgrade)), hex(adminDigest(25, 'upgrade', ADMIN_CALLS.upgrade)));
});

test('changing any argument or the nonce changes the message', () => {
  const d = (nonce, t, r) => multisigDigest(nonce, 'guardian_cancel_hold', cancelHoldArgs(t, r)).toString('hex');
  const all = [d(0, 'YOLANDA', 'Luzon'), d(1, 'YOLANDA', 'Luzon'), d(0, 'ODETTE', 'Luzon'), d(0, 'YOLANDA', 'Visayas'), d(0, 'Luzon', 'YOLANDA')];
  assert.equal(new Set(all).size, all.length);
});

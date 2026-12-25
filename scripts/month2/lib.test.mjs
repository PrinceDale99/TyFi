// Run: node --test scripts/month2/lib.test.mjs
// The Rust side of the same vectors is contracts/typhoon_resilience_vault/src/test_vectors.rs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import { boundFnName, cancelHoldArgs, disputeWindowArgs, multisigDigest } from './lib.mjs';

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

test('set_dispute_window message matches the shared vector', () => {
  const v = vectors.set_dispute_window;
  const args = disputeWindowArgs(v.secs);
  assert.equal(args.toString('hex'), v.args_xdr);
  const digest = multisigDigest(v.nonce, boundFnName(v.fn_name, args));
  assert.equal(digest.toString('hex'), v.digest);
  checkSigners(v, digest);
});

test('changing any argument or the nonce changes the message', () => {
  const d = (nonce, t, r) => multisigDigest(nonce, 'guardian_cancel_hold', cancelHoldArgs(t, r)).toString('hex');
  const all = [d(0, 'YOLANDA', 'Luzon'), d(1, 'YOLANDA', 'Luzon'), d(0, 'ODETTE', 'Luzon'), d(0, 'YOLANDA', 'Visayas'), d(0, 'Luzon', 'YOLANDA')];
  assert.equal(new Set(all).size, all.length);
});

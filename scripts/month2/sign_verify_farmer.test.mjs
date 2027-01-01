// Run: node --test scripts/month2/sign_verify_farmer.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { approvalFor, pickByShort } from './sign_verify_farmer.mjs';

const vector = JSON.parse(fs.readFileSync(new URL('../../contracts/test_vectors/multisig_args.json', import.meta.url), 'utf8')).verify_farmer;
const FARMER = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const signers = vector.signers.map((s) => Keypair.fromRawEd25519Seed(Buffer.alloc(32, s.seed_byte)));

test('the approval has the signatures the contract tests accept, and no secret', () => {
  const approval = approvalFor(FARMER, vector.nonce, signers);
  assert.deepEqual(approval.signatures, vector.signers.map((s) => [s.public_key, s.signature]));
  assert.deepEqual(Object.keys(approval), ['action', 'network', 'vault', 'farmer', 'isVerified', 'nonce', 'signatures']);
  const text = JSON.stringify(approval);
  for (const kp of signers) {
    assert.ok(!text.includes(kp.secret()));
    assert.ok(!text.includes(kp.rawSecretKey().toString('hex')));
  }
});

test('a short address is used only when it stands for exactly one wallet', () => {
  const a = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 1)).publicKey();
  const short = `${a.slice(0, 4)}…${a.slice(-4)}`;
  assert.equal(pickByShort(short, [a, a, FARMER, 'Unknown Address']), a);
  assert.equal(pickByShort(short.replace('…', '...'), [a]), a);
  assert.throws(() => pickByShort(short, [FARMER]), /No wallet/);
  const seen = new Map();
  for (let i = 0; ; i++) {
    const raw = Buffer.alloc(32, 7); raw.writeUInt32BE(i, 12);
    const c = StrKey.encodeContract(raw); const s = `${c.slice(0, 4)}…${c.slice(-4)}`;
    if (seen.has(s)) { assert.throws(() => pickByShort(s, [seen.get(s), c]), /2 wallets look like/); break; }
    seen.set(s, c);
  }
});

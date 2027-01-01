import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import type { Firestore } from 'firebase-admin/firestore';
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { FirestoreProfileStore, LIFETIME_MS, ProfileDeps, createProfileRouter, readSignature, signedHash } from '../savedProfile';

const key = (n: number) => Keypair.fromRawEd25519Seed(Buffer.alloc(32, n));
const owner = key(1); const stranger = key(2);
const SAVED = { role: 'farmer', farms: [{ id: 'f1' }], isVerified: true, hasAgreedToLegal: true, profileForm: { name: 'Juan' }, walletAddress: owner.publicKey(), internalNote: 'private' };

async function serve(t: { after(fn: () => void): void }, over: Partial<ProfileDeps> = {}) {
  const asked: string[] = [];
  const store = { get: async (a: string, n: string) => { asked.push(`${n}_${a}`); return a === owner.publicKey() && n === 'testnet' ? SAVED : null; } };
  const server = express().use('/p', createProfileRouter({ store: () => store, requestsPerMinute: 1000, ...over })).listen(0);
  await new Promise((r) => server.once('listening', r));
  t.after(() => server.close());
  const post = async (path: string, body: unknown) => {
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/p/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) });
    return { status: res.status, cache: res.headers.get('cache-control'), body: (await res.json()) as any };
  };
  const ask = async (kp = owner, network = 'testnet') => {
    const { message, ...rest } = (await post('challenge', { address: kp.publicKey(), network })).body;
    return { message: message as string, proof: { address: kp.publicKey(), network, ...rest } };
  };
  return { post, ask, asked };
}
const sign = (kp: Keypair, message: string) => kp.sign(signedHash(message)).toString('base64');

test('the owner gets their profile, with only the listed fields', async (t) => {
  const s = await serve(t);
  const { message, proof } = await s.ask();
  assert.match(message, new RegExp(owner.publicKey()));
  const { status, body, cache } = await s.post('load', { ...proof, signature: sign(owner, message) });
  assert.equal(status, 200);
  assert.equal(cache, 'no-store');
  assert.deepEqual(body.profile, { role: 'farmer', farms: [{ id: 'f1' }], isVerified: true, hasAgreedToLegal: true, profileForm: { name: 'Juan' } });
});

test('the signature follows SEP-53, checked with the example in the standard', () => {
  const kp = Keypair.fromSecret('SAKICEVQLYWGSOJS4WW7HZJWAHZVEEBS527LHK5V4MLJALYKICQCJXMW');
  assert.equal(kp.sign(signedHash('Hello, World!')).toString('base64'), 'fO5dbYhXUhBMhe6kId/cuVq/AfEnHRHEvsP8vXh03M1uLpi5e46yO2Q8rEBzu3feXQewcQE5GArp88u6ePK6BA==');
});

test('nobody else can load it, and the database is not asked', async (t) => {
  const s = await serve(t);
  const { message, proof } = await s.ask();
  for (const signature of [sign(stranger, message), owner.sign(Buffer.from(message)).toString('base64'), '', 'x', null, undefined, 5]) {
    const { status, body } = await s.post('load', { ...proof, signature });
    assert.deepEqual([status, body], [401, { error: 'bad_signature' }]);
  }
  // A stranger's own valid proof, pointed at the owner's address.
  const theirs = await s.ask(stranger);
  assert.equal((await s.post('load', { ...theirs.proof, address: owner.publicKey(), signature: sign(stranger, theirs.message) })).status, 401);
  assert.deepEqual(s.asked, []);
});

test('a message works once, and failed tries do not use it up', async (t) => {
  const s = await serve(t);
  const { message, proof } = await s.ask();
  const good = { ...proof, signature: sign(owner, message) };
  assert.equal((await s.post('load', { ...proof, signature: sign(stranger, message) })).status, 401);
  assert.equal((await s.post('load', good)).status, 200);
  assert.deepEqual((await s.post('load', good)).body, { error: 'expired' });
  assert.deepEqual((await s.post('load', { ...good, signature: readSignature(good.signature)!.toString('hex') })).body, { error: 'expired' });
  assert.equal(s.asked.length, 1);
});

test('a message stops working after five minutes, on another network, when changed, or from another server', async (t) => {
  let time = 1_800_000_000_000;
  const s = await serve(t, { now: () => time });
  const { message, proof } = await s.ask();
  const good = { ...proof, signature: sign(owner, message) };
  assert.equal((await s.post('load', { ...good, network: 'mainnet' })).status, 401);
  assert.equal((await s.post('load', { ...good, expiresAt: proof.expiresAt - 1 })).status, 401);
  assert.equal((await s.post('load', { ...good, expiresAt: proof.expiresAt + 1 })).status, 400);
  assert.equal((await s.post('load', { ...good, nonce: 'a'.repeat(32) })).status, 401);
  assert.equal((await (await serve(t, { now: () => time })).post('load', good)).status, 401);
  time += LIFETIME_MS;
  assert.deepEqual((await s.post('load', good)).body, { error: 'expired' });
  assert.deepEqual(s.asked, []);
});

test('a wallet with no saved profile gets null; a database problem is not "no profile"', async (t) => {
  const s = await serve(t);
  const none = await s.ask(stranger);
  assert.deepEqual((await s.post('load', { ...none.proof, signature: sign(stranger, none.message) })).body, { profile: null });
  for (const store of [() => null, () => ({ get: async () => { throw new Error('down'); } })]) {
    const bad = await serve(t, { store });
    const a = await bad.ask();
    const { status, body } = await bad.post('load', { ...a.proof, signature: sign(owner, a.message) });
    assert.deepEqual([status, body], [503, { error: 'unavailable' }]);
  }
});

test('bad input, passkey wallets, large bodies and too many requests are refused', async (t) => {
  const s = await serve(t);
  assert.deepEqual((await s.post('challenge', { address: StrKey.encodeContract(Buffer.alloc(32, 5)), network: 'testnet' })).body, { error: 'wallet_not_supported' });
  assert.equal((await s.post('challenge', { address: 'GABC', network: 'testnet' })).status, 400);
  assert.equal((await s.post('challenge', { address: owner.publicKey(), network: '../x' })).status, 400);
  assert.equal((await s.post('load', { address: owner.publicKey(), network: 'testnet' })).status, 400);
  assert.equal((await s.post('challenge', '{bad')).status, 400);
  assert.equal((await s.post('challenge', { address: owner.publicKey(), network: 'testnet', pad: 'x'.repeat(3000) })).status, 413);
  const slow = await serve(t, { requestsPerMinute: 1 });
  await slow.ask();
  assert.deepEqual((await slow.post('challenge', {})).status, 429);
});

test('the database read is one document, named by network and wallet', async () => {
  let path = '';
  const db = { collection: (c: string) => ({ doc: (d: string) => { path = `${c}/${d}`; return { get: async () => ({ data: () => undefined }) }; } }) } as unknown as Firestore;
  assert.equal(await new FirestoreProfileStore(db).get(owner.publicKey(), 'testnet'), null);
  assert.equal(path, `user_profiles/testnet_${owner.publicKey()}`);
});

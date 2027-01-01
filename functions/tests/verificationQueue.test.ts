import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import type { Firestore } from 'firebase-admin/firestore';
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { FirestoreQueueStore, MAX_OPEN, MAX_ROWS, QueueDeps, QueueDocument, QueueStore, createVerificationRouter, shortWallet, toEntries } from '../verificationQueue';

const wallet = (n: number) => Keypair.fromRawEd25519Seed(Buffer.alloc(32, n)).publicKey();
const many = (count: number) => Array.from({ length: count }, (_, i) => {
  const seed = Buffer.alloc(32, 7); seed.writeUInt16BE(i, 0);
  return doc(Keypair.fromRawEd25519Seed(seed).publicKey());
});
const CONTRACT_WALLET = StrKey.encodeContract(Buffer.alloc(32, 5));
const doc = (address: unknown, over: Partial<QueueDocument> = {}): QueueDocument => ({ address, region: 'Bicol Region', network: 'testnet', at: '2027-01-01T00:00:00.000Z', kind: undefined, ...over });

class FakeStore implements QueueStore {
  lists = 0;
  constructor(public docs: QueueDocument[] = []) {}
  async list() { this.lists++; return [...this.docs]; }
  async add(address: string, region: string) {
    if (this.docs.some((d) => d.address === address && d.kind === 'verification')) return false;
    this.docs.push(doc(address, { region, kind: 'verification' }));
    return true;
  }
}

async function serve(t: { after(fn: () => void): void }, store: QueueStore | null, over: Partial<QueueDeps> = {}) {
  const server = express().use('/api', createVerificationRouter({ store: () => store, isVerified: async () => false, readsPerMinute: 1000, requestsPerHour: 1000, ...over })).listen(0);
  await new Promise((r) => server.once('listening', r));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const answer = async (res: Response) => ({ status: res.status, body: (await res.json()) as any });
  return {
    get: async () => answer(await fetch(`${url}/verification-queue`)),
    raw: async (body: string) => answer(await fetch(`${url}/verification-requests`, { method: 'POST', headers: { 'content-type': 'application/json' }, body })),
    post: async (body: unknown) => answer(await fetch(`${url}/verification-requests`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })),
  };
}

test('only the short wallet, region, date and status leave the server', async (t) => {
  const withPersonalData = { ...doc(wallet(1)), farmerName: 'Juan', rsbsaNumber: '05-17-1', phoneNumber: '+63' } as QueueDocument;
  const { body, status } = await (await serve(t, new FakeStore([withPersonalData]))).get();
  assert.equal(status, 200);
  assert.deepEqual(body.farmers, [{ wallet: shortWallet(wallet(1)), region: 'Bicol Region', requestedAt: '2027-01-01T00:00:00.000Z', status: 'waiting' }]);
  assert.doesNotMatch(JSON.stringify(body), new RegExp(`Juan|05-17|\\+63|${wallet(1)}`));
});

test('the database query asks for five named fields of testnet rows, and nothing else', async () => {
  const calls: unknown[][] = [];
  const query: any = { where: (...a: unknown[]) => { calls.push(['where', ...a]); return query; }, select: (...a: unknown[]) => { calls.push(['select', ...a]); return query; }, limit: () => query, get: async () => ({ docs: [{ data: () => ({ farmerAddress: wallet(1), region: 'CALABARZON', network: 'testnet', timestamp: { toDate: () => new Date(0) } }) }] }) };
  const found = await new FirestoreQueueStore({ collection: () => query } as unknown as Firestore).list();
  assert.deepEqual(calls, [['where', 'network', '==', 'testnet'], ['select', 'farmerAddress', 'region', 'network', 'timestamp', 'kind']]);
  assert.deepEqual(found, [doc(wallet(1), { region: 'CALABARZON', at: '1970-01-01T00:00:00.000Z' })]);
});

test('a saved request has no other fields, and a second one for the wallet is refused by the database', async () => {
  let saved: any; let name = '';
  const db = (create: (d: unknown) => Promise<void>) => ({ collection: () => ({ doc: (id: string) => { name = id; return { create }; } }) }) as unknown as Firestore;
  assert.equal(await new FirestoreQueueStore(db(async (d) => { saved = d; })).add(wallet(1), 'CALABARZON'), true);
  assert.equal(name, `verification_testnet_${wallet(1)}`);
  assert.deepEqual(Object.keys(saved).sort(), ['farmerAddress', 'kind', 'network', 'region', 'timestamp']);
  assert.equal(await new FirestoreQueueStore(db(async () => { throw Object.assign(new Error(), { code: 6 }); })).add(wallet(1), 'CALABARZON'), false);
  await assert.rejects(new FirestoreQueueStore(db(async () => { throw Object.assign(new Error('down'), { code: 14 }); })).add(wallet(1), 'CALABARZON'), /down/);
});

test('one row per testnet wallet; mainnet rows, bad addresses and unknown regions are not shown as they are', () => {
  const rows = toEntries([
    doc(wallet(1), { at: '2027-01-03T00:00:00.000Z', region: 'CALABARZON' }), doc(wallet(1)), doc(CONTRACT_WALLET, { at: '2027-01-02T00:00:00.000Z', region: '<b>Juan</b>' }),
    doc(wallet(2), { network: 'mainnet' }), doc('Unknown Address'), doc(undefined), doc(`${wallet(3).slice(0, -1)}A`),
  ]);
  assert.deepEqual(rows, [{ address: wallet(1), region: 'CALABARZON', at: '2027-01-01T00:00:00.000Z' }, { address: CONTRACT_WALLET, region: 'Unknown', at: '2027-01-02T00:00:00.000Z' }]);
});

test('status comes from the vault, and a failed read is "unavailable"', async (t) => {
  const isVerified = async (a: string) => { if (a === wallet(3)) throw new Error('rpc'); return a === wallet(2); };
  const { body } = await (await serve(t, new FakeStore([doc(wallet(1)), doc(wallet(2)), doc(wallet(3))]), { isVerified })).get();
  assert.deepEqual(body.farmers.map((f: any) => f.status), ['waiting', 'verified', 'unavailable']);
});

test('two wallets with the same short address stay two rows', async (t) => {
  // Same start, and a counter in the middle until two addresses also end alike.
  const seen = new Map<string, string>();
  let pair: [string, string] | null = null;
  for (let i = 0; !pair; i++) {
    const raw = Buffer.alloc(32, 7); raw.writeUInt32BE(i, 12);
    const address = StrKey.encodeContract(raw);
    const other = seen.get(shortWallet(address));
    if (other) pair = [other, address];
    seen.set(shortWallet(address), address);
  }
  const [a, b] = pair;
  assert.notEqual(a, b);
  const { body } = await (await serve(t, new FakeStore([doc(a), doc(b)]))).get();
  assert.equal(body.farmers.length, 2);
  assert.equal(body.farmers[0].wallet, body.farmers[1].wallet);
});

test('answers are shared for 30 seconds, and a new request shows at once', async (t) => {
  let clock = 0;
  const store = new FakeStore([doc(wallet(1))]);
  const api = await serve(t, store, { now: () => clock });
  await Promise.all([api.get(), api.get(), api.get()]);
  assert.equal(store.lists, 1);
  clock = 30_001;
  await api.get();
  assert.equal(store.lists, 2);
  assert.equal((await api.post({ address: wallet(2), region: 'CALABARZON' })).status, 201);
  assert.equal((await api.get()).body.farmers.length, 2);
});

test('a database failure is "unavailable", not an empty queue, and is not remembered', async (t) => {
  const store = new FakeStore([doc(wallet(1))]);
  const list = store.list.bind(store);
  store.list = async () => { throw new Error('secret detail'); };
  const api = await serve(t, store);
  assert.deepEqual(await api.get(), { status: 503, body: { error: 'Queue unavailable' } });
  store.list = list;
  assert.equal((await api.get()).status, 200);
  assert.equal((await (await serve(t, null)).get()).status, 503);
  assert.equal((await (await serve(t, null)).post({ address: wallet(1), region: 'CALABARZON' })).status, 503);
});

test('a request keeps the wallet and region only', async (t) => {
  const store = new FakeStore();
  const added: unknown[][] = [];
  store.add = async (...a) => { added.push(a); return true; };
  const api = await serve(t, store);
  assert.equal((await api.post({ address: CONTRACT_WALLET, region: 'Bicol Region', farmerName: 'Juan', kind: 'x', isFunded: false, network: 'mainnet' })).status, 201);
  assert.deepEqual(added, [[CONTRACT_WALLET, 'Bicol Region']]);
});

test('bad, repeated and already verified requests are refused', async (t) => {
  const store = new FakeStore([doc(wallet(1))]);
  const api = await serve(t, store, { isVerified: async (a) => a === wallet(4) });
  for (const body of [{}, null, [], { address: 'G123', region: 'CALABARZON' }, { address: [wallet(2)], region: 'CALABARZON' }, { address: wallet(2), region: 'Atlantis' }, { address: wallet(2) }]) {
    assert.equal((await api.post(body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await api.raw('{')).status, 400);
  assert.equal((await api.raw(JSON.stringify({ address: wallet(2), region: 'CALABARZON', x: 'y'.repeat(2000) }))).status, 413);
  assert.deepEqual(await api.post({ address: wallet(1), region: 'CALABARZON' }), { status: 409, body: { error: 'already_requested' } });
  assert.deepEqual(await api.post({ address: wallet(4), region: 'CALABARZON' }), { status: 409, body: { error: 'already_verified' } });
  const both = await Promise.all([1, 2].map(() => api.post({ address: wallet(2), region: 'CALABARZON' })));
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 409]);
  assert.equal(store.docs.length, 2);
});

test('the queue has a limit, and verified farmers do not count towards it', async (t) => {
  const full = many(MAX_OPEN);
  assert.deepEqual(await (await serve(t, new FakeStore(full))).post({ address: wallet(1), region: 'CALABARZON' }), { status: 503, body: { error: 'queue_full' } });
  assert.equal((await (await serve(t, new FakeStore(full), { isVerified: async (a) => a === full[0].address })).post({ address: wallet(1), region: 'CALABARZON' })).status, 201);
  const long = (await (await serve(t, new FakeStore(many(MAX_ROWS + 1)))).get()).body;
  assert.deepEqual([long.farmers.length, long.truncated], [MAX_ROWS, true]);
});

test('one visitor cannot send many requests', async (t) => {
  const api = await serve(t, new FakeStore(), { requestsPerHour: 2, readsPerMinute: 1 });
  const codes = [];
  for (const n of [1, 2, 3]) codes.push((await api.post({ address: wallet(n), region: 'CALABARZON' })).status);
  assert.deepEqual(codes, [201, 201, 429]);
  assert.equal((await api.get()).status, 200);
  assert.equal((await api.get()).status, 429);
});

test('the server mounts the queue before the general body parser, so its own size limit counts', () => {
  const server = fs.readFileSync(path.join(__dirname, '../server.ts'), 'utf8');
  assert.ok(server.indexOf('createVerificationRouter({') < server.indexOf('app.use(express.json())'));
});

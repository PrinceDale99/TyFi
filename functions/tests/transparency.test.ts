import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { createClient } from '@supabase/supabase-js';
import { Keypair, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { CHAIN_EVENT_TYPES, ChainEvent, RawChainEvent, RpcCall, decodeChainEvent, decodeChainEvents } from '../chainEventDecode';
import { IndexerState, MemoryEventStore, SEED, SupabaseEventStore, TransparencySeed, VAULT_ID, indexOnce, nextDelay } from '../chainEvents';
import { createTransparencyRouter, parseQuery } from '../transparencyRouter';

// ── Real events, as the RPC or Stellar Expert sent them ────────────────────
// fixtures/vaultEvents.json: real base64 topics and values. hold_released and
// farmer_verified have never been emitted on testnet, so those two are built here.
const REAL = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/vaultEvents.json'), 'utf8')) as Record<string, RawChainEvent>;
const sym = (s: string) => xdr.ScVal.scvSymbol(s);
const b64 = (v: xdr.ScVal) => v.toXDR('base64');
const FARMER = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 9)).publicKey();
const built = (topic: xdr.ScVal[], value: xdr.ScVal, over: Partial<RawChainEvent> = {}): RawChainEvent => ({
  id: '0027700000000000000-0000000000', ledger: 6449400, ledgerClosedAt: '2026-12-26T00:00:00Z', txHash: 'ab'.repeat(32), topic: topic.map(b64), value: b64(value), ...over,
});
const verified = (value: xdr.ScVal = xdr.ScVal.scvBool(true)) => built([sym('farmer_verified'), nativeToScVal(FARMER, { type: 'address' })], value);

test('every event type is decoded', () => {
  const d = (raw: RawChainEvent) => decodeChainEvent(raw, 'rpc')!;
  const shape = (raw: RawChainEvent) => { const { type, region, typhoonId, data } = d(raw); return { type, region, typhoonId, data }; };

  assert.deepEqual(shape(REAL.storm_alert_set), { type: 'storm_alert_set', region: 'Eastern_Visayas', typhoonId: 'SIMULATED', data: { expiresAt: 1797891635 } });
  assert.deepEqual(shape(REAL.storm_alert_cleared), { type: 'storm_alert_cleared', region: 'Eastern_Visayas', typhoonId: null, data: {} });
  assert.deepEqual(shape(REAL.hold_created), { type: 'hold_created', region: 'Eastern_Visayas', typhoonId: 'W2A_669705be11e59713', data: { releaseAt: 1798192389 } });
  assert.deepEqual(shape(REAL.consensus_reached), { type: 'consensus_reached', region: 'Eastern_Visayas', typhoonId: 'W2A_669705be11e59713', data: { damagePercent: 80 } });
  assert.deepEqual(shape(REAL.hold_cancelled), { type: 'hold_cancelled', region: 'Eastern_Visayas', typhoonId: 'W2B_45405a0fb535217b', data: { cancelledAt: 1798209094 } });
  assert.deepEqual(shape(REAL.payout_claimed), {
    type: 'payout_claimed', region: null, typhoonId: 'W2A_669705be11e59713',
    data: { farmer: 'GBF7B4NU2S7HXVB6ODWWR5VGGGPQGYSV5CNPGXK3JJVFJSV3TMVXI7KM', farmId: 'W1_FARM_1', damagePercent: 80, amountStroops: '2000000000' },
  });
  assert.deepEqual(shape(built([sym('hold_released'), sym('YOLANDA'), sym('Luzon')], nativeToScVal(1798192389n, { type: 'u64' }))), { type: 'hold_released', region: 'Luzon', typhoonId: 'YOLANDA', data: { releaseAt: 1798192389 } });
  assert.deepEqual(shape(verified()), { type: 'farmer_verified', region: null, typhoonId: null, data: { farmer: FARMER, isVerified: true } });

  const e = d(REAL.hold_created);
  assert.deepEqual([e.id, e.ledger, e.at, e.source], ['0027632213264793600-0000000000', 6433626, '2026-12-25T09:43:09.000Z', 'rpc']);
  assert.match(e.txHash, /^c8d6142d/);
});

test('amounts larger than a JavaScript number stay exact', () => {
  const raw = built([sym('payout_claimed'), nativeToScVal(FARMER, { type: 'address' }), sym('F')], xdr.ScVal.scvVec([sym('T'), xdr.ScVal.scvU32(50), nativeToScVal(90071992547409931n, { type: 'i128' })]));
  assert.equal(decodeChainEvent(raw, 'rpc')!.data.amountStroops, '90071992547409931');
});

test('malformed events are skipped and reported; other vault events are ignored', () => {
  const bad = [
    { ...REAL.hold_created, value: 'not xdr' },
    { ...REAL.hold_created, value: b64(sym('soon')) },
    { ...REAL.hold_created, topic: REAL.hold_created.topic.slice(0, 2) },
    { ...REAL.payout_claimed, value: REAL.consensus_reached.value },
    { ...REAL.consensus_reached, value: b64(xdr.ScVal.scvU32(101)) },
    { ...REAL.storm_alert_set, txHash: 'nope' },
    { ...REAL.storm_alert_set, id: '12' },
    verified(xdr.ScVal.scvU32(1)),
    { ...REAL.hold_created, topic: undefined } as unknown as RawChainEvent,
  ];
  const skipped: string[] = [];
  assert.deepEqual(decodeChainEvents([...bad, REAL.deposit_reinsurance, REAL.hold_created], 'rpc', (id) => skipped.push(id)).map((e) => e.type), ['hold_created']);
  assert.equal(skipped.length, bad.length);
  assert.equal(decodeChainEvent({ ...REAL.hold_created, inSuccessfulContractCall: false }, 'rpc'), null);
});

test('the browser uses the same decoder', () => {
  const read = (p: string) => fs.readFileSync(path.join(__dirname, p), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(read('../../frontend/src/lib/chainEventDecode.ts'), read('../chainEventDecode.ts'));
});

// ── Indexer ────────────────────────────────────────────────────────────────

const cursorAt = (ledger: number) => `${String((BigInt(ledger + 1) << 32n) - 1n).padStart(19, '0')}-4294967295`;
const rawAt = (ledger: number, n = 0): RawChainEvent => ({ ...REAL.hold_created, ledger, id: `${String(BigInt(ledger) << 32n).padStart(19, '0')}-${String(n).padStart(10, '0')}` });

/** An RPC that keeps ledgers oldest..latest and scans `step` ledgers per call. */
function fakeRpc(chain: RawChainEvent[], range: { oldest: number; latest: number }, step = 10) {
  const starts: (string | number)[] = [];
  const call = mock.fn(async (method: string, params: any) => {
    if (method === 'getHealth') return { oldestLedger: range.oldest, latestLedger: range.latest };
    const { startLedger, pagination } = params;
    assert.equal(startLedger === undefined, pagination.cursor !== undefined, 'either a start ledger or a cursor');
    const from = startLedger ?? Number(BigInt(pagination.cursor.split('-')[0]) >> 32n) + 1;
    starts.push(pagination.cursor ?? startLedger);
    if (from < range.oldest || from > range.latest + 1) throw new Error('startLedger must be within the ledger range');
    const to = Math.min(from + step - 1, range.latest);
    return { events: chain.filter((e) => e.ledger >= from && e.ledger <= to), cursor: cursorAt(to), latestLedger: range.latest };
  });
  return { call: call as unknown as RpcCall, starts };
}
const seedOf = (coveredThroughLedger: number, events: ChainEvent[] = []): TransparencySeed => ({ contractId: VAULT_ID, coveredThroughLedger, savedAt: '2026-12-31T00:00:00.000Z', events });
const quiet = async () => {};
const ledgers = async (store: MemoryEventStore) => (await store.page({ limit: 100 })).map((e) => e.ledger);
const run = (call: RpcCall, store: MemoryEventStore, seed: TransparencySeed | null = seedOf(100), log: any = quiet) => indexOnce({ call, store, contractId: VAULT_ID, seed, log });

test('empty pages in the middle do not stop the indexer', async () => {
  const store = new MemoryEventStore();
  const { call, starts } = fakeRpc([rawAt(105), rawAt(148)], { oldest: 50, latest: 150 });
  await run(call, store);
  assert.deepEqual(await ledgers(store), [148, 105]);
  assert.equal(starts.length, 5);
  assert.equal((await store.getState())!.lastLedger, 150);
  assert.deepEqual((await store.getState())!.gaps, []);
});

test('running twice, or reading a page again, stores nothing twice', async () => {
  const store = new MemoryEventStore();
  const rpc = fakeRpc([rawAt(105), rawAt(105, 1)], { oldest: 50, latest: 150 });
  await run(rpc.call, store);
  await store.saveState({ ...(await store.getState())!, cursor: cursorAt(101), lastLedger: 101 });
  await run(rpc.call, store);
  await run(rpc.call, store);
  assert.deepEqual(await ledgers(store), [105, 105]);
});

test('a restart continues from the saved cursor', async () => {
  const store = new MemoryEventStore();
  const range = { oldest: 50, latest: 120 };
  const rpc = fakeRpc([rawAt(110), rawAt(125)], range);
  await run(rpc.call, store);
  range.latest = 130;
  rpc.starts.length = 0;
  await run(rpc.call, store);
  assert.deepEqual(rpc.starts, [cursorAt(120)]);
  assert.deepEqual(await ledgers(store), [125, 110]);
});

test('the cursor is saved only after the events are stored', async () => {
  const store = new MemoryEventStore();
  const order: string[] = [];
  const [add, save] = [store.add.bind(store), store.saveState.bind(store)];
  store.add = async (e) => { order.push('add'); await add(e); };
  store.saveState = async (s) => { order.push('save'); await save(s); };
  const { call } = fakeRpc([rawAt(105)], { oldest: 50, latest: 110 });
  await run(call, store);
  assert.deepEqual(order, ['add', 'add', 'save']); // saved events, page, cursor

  store.add = async () => { throw new Error('database down'); };
  await assert.rejects(run(fakeRpc([rawAt(115)], { oldest: 50, latest: 120 }).call, store), /database down/);
  assert.equal((await store.getState())!.lastLedger, 110);
});

test('a cursor older than the RPC keeps is recorded as a gap once', async () => {
  const store = new MemoryEventStore();
  await store.saveState({ cursor: cursorAt(100), lastLedger: 100, updatedAt: '2026-12-01T00:00:00.000Z', gaps: [] });
  const log = mock.fn(quiet);
  const range = { oldest: 200, latest: 230 };
  const { call } = fakeRpc([rawAt(150), rawAt(210)], range);
  await run(call, store, null, log);
  await run(call, store, null, log);
  const state = (await store.getState()) as IndexerState;
  assert.deepEqual(state.gaps, [{ fromLedger: 101, toLedger: 201 }]);
  assert.deepEqual(await ledgers(store), [210]);
  assert.equal(log.mock.callCount(), 1);
});

test('a first run that starts later than the saved records also records the gap', async () => {
  const store = new MemoryEventStore();
  await run(fakeRpc([], { oldest: 200, latest: 210 }).call, store, seedOf(100));
  assert.deepEqual((await store.getState())!.gaps, [{ fromLedger: 101, toLedger: 201 }]);
});

test('an RPC failure keeps what was stored, and waits longer each time', async () => {
  const store = new MemoryEventStore();
  const good = fakeRpc([rawAt(105), rawAt(118)], { oldest: 50, latest: 120 });
  let calls = 0;
  const flaky = (async (m: string, p: any) => {
    if (m === 'getEvents' && ++calls === 2) throw new Error('HTTP 503');
    return good.call(m, p);
  }) as RpcCall;
  await assert.rejects(run(flaky, store), /503/);
  assert.deepEqual(await ledgers(store), [105]);
  assert.equal((await store.getState())!.lastLedger, 110);
  await run(good.call, store);
  assert.deepEqual(await ledgers(store), [118, 105]);
  assert.deepEqual([0, 1, 2, 10].map(nextDelay), [60_000, 120_000, 240_000, 900_000]);
});

test('an event that cannot be decoded is logged and does not stop the run', async () => {
  const store = new MemoryEventStore();
  const log = mock.fn(quiet);
  await run(fakeRpc([{ ...rawAt(105), value: 'broken' }, rawAt(106)], { oldest: 50, latest: 110 }).call, store, seedOf(100), log);
  assert.deepEqual(await ledgers(store), [106]);
  assert.equal(log.mock.callCount(), 1);
});

// ── Saved events ───────────────────────────────────────────────────────────

test('the saved events match the Week 1 and Week 2 evidence files', () => {
  const step = (file: string) => {
    const json = JSON.parse(fs.readFileSync(path.join(__dirname, '../../contracts/deployments', file), 'utf8'));
    const all = new Map<string, any>();
    const walk = (o: any): void => { if (o && typeof o === 'object') { if (o.txHash) all.set(o.step, o); Object.values(o).forEach(walk); } };
    walk(json);
    return (name: string) => all.get(name);
  };
  const [w1, w2, w4] = [step('month2-week1-testnet.json'), step('month2-week2-testnet.json'), step('week4-e2e-testnet.json')];
  const find = (type: string, hash: string) => SEED.events.filter((e) => e.type === type && e.txHash === hash);
  const one = (type: string, s: any) => { const f = find(type, s.txHash); assert.equal(f.length, 1, `${type} ${s.step}`); return f[0]; };

  const alert = one('storm_alert_set', w1('oracle_set_storm_alert'));
  assert.deepEqual([alert.region, alert.typhoonId, alert.data.expiresAt], ['Eastern_Visayas', 'SIMULATED', w1('oracle_set_storm_alert').alert.expires_at]);
  assert.equal(one('storm_alert_cleared', w1('oracle_clear_storm_alert')).region, 'Eastern_Visayas');
  assert.equal(one('storm_alert_set', w1('guardian_set_storm_alert')).region, 'Bicol_Region');
  assert.equal(one('storm_alert_cleared', w1('guardian_clear_storm_alert')).region, 'Bicol_Region');
  for (const n of [1, 2, 3]) assert.equal(one('farmer_verified', w1(`verify_farmer_user_${n}`)).data.farmer, w1(`verify_farmer_user_${n}`).farmer);

  for (const name of ['a_report', 'b_false_report', 'b_clean_report']) {
    const s = w2(name);
    assert.equal(one('consensus_reached', s).data.damagePercent, s.damage);
    assert.deepEqual([one('hold_created', s).ledger, one('hold_created', s).at], [s.ledger, s.closedAt]);
  }
  assert.equal(one('hold_cancelled', w2('b_cancel')).at, w2('b_cancel').closedAt);
  for (const name of ['a_claim', 'b_claim']) assert.equal(one('payout_claimed', w2(name)).data.amountStroops, w2(name).result);

  for (const name of ['passkey_claim_payout', 'passkey_claim_payout_noir']) {
    const s = w4(name);
    assert.equal(one('payout_claimed', s).data.amountStroops, String(BigInt(s.balanceAfterStroops) - BigInt(s.balanceBeforeStroops)));
  }
  assert.equal(new Set(SEED.events.map((e) => e.id)).size, SEED.events.length);
});

// ── API ────────────────────────────────────────────────────────────────────

async function serve(t: { after(fn: () => void): void }, ...args: Parameters<typeof createTransparencyRouter>) {
  const server = express().use('/api/transparency', createTransparencyRouter(...args)).listen(0);
  await new Promise((r) => server.once('listening', r));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/transparency/events`;
  return async (query = '') => { const res = await fetch(url + query); return { status: res.status, body: (await res.json()) as any }; };
}
const storeWith = async (events: ChainEvent[]) => {
  const store = new MemoryEventStore(events);
  await store.saveState({ cursor: cursorAt(500), lastLedger: 500, updatedAt: '2027-01-01T00:00:00.000Z', gaps: [{ fromLedger: 1, toLedger: 2 }] });
  return store;
};

test('the API filters, pages newest first and reports the indexer state', async (t) => {
  const store = await storeWith(SEED.events);
  const get = await serve(t, () => store);
  const all = (await get('?limit=100')).body;
  assert.equal(all.events.length, SEED.events.length);
  assert.deepEqual([all.network, all.contractId, all.lastLedger, all.lastUpdatedAt, all.gaps, all.nextBefore, all.savedRecordsOnly], ['testnet', VAULT_ID, 500, '2027-01-01T00:00:00.000Z', [{ fromLedger: 1, toLedger: 2 }], null, false]);

  const paged: string[] = [];
  for (let before = ''; ;) {
    const { body } = await get(`?limit=4${before}`);
    assert.ok(body.events.length <= 4);
    paged.push(...body.events.map((e: ChainEvent) => e.id));
    if (!body.nextBefore) break;
    before = `&before=${body.nextBefore}`;
  }
  assert.deepEqual(paged, all.events.map((e: ChainEvent) => e.id));
  assert.deepEqual(paged, [...paged].sort().reverse());

  const some = (await get('?type=hold_created,hold_cancelled')).body.events;
  assert.deepEqual(some.map((e: ChainEvent) => e.type), ['hold_created', 'hold_cancelled', 'hold_created', 'hold_created']);
});

test('the API refuses bad parameters and limits page size and request rate', async (t) => {
  assert.equal((parseQuery({ limit: '5000' }) as { limit: number }).limit, 100);
  for (const q of [{ limit: '0' }, { limit: '-1' }, { limit: 'x' }, { limit: ['1', '2'] }, { type: 'deposit_reinsurance' }, { type: '' }, { type: ['a'] }, { before: "' or 1=1" }]) assert.equal(typeof parseQuery(q), 'string', JSON.stringify(q));
  const store = await storeWith([]);
  const get = await serve(t, () => store, null, 3);
  assert.equal((await get('?type=nope')).status, 400);
  assert.equal((await get()).status, 200);
  assert.equal((await get()).status, 200);
  assert.equal((await get()).status, 429);
});

test('the API returns only the listed public fields', async (t) => {
  const leaky = { ...SEED.events[0], farmerName: 'x', stored_at: 'x', data: { ...SEED.events[0].data, phoneNumber: 'x', latitude: 1 } } as unknown as ChainEvent;
  const store = await storeWith([leaky, ...SEED.events.slice(1)]);
  const { body } = await (await serve(t, () => store))('?limit=100');
  const allowed = new Set(['id', 'type', 'ledger', 'at', 'txHash', 'region', 'typhoonId', 'source', 'data']);
  const allowedData = new Set(['expiresAt', 'releaseAt', 'cancelledAt', 'damagePercent', 'farmer', 'farmId', 'amountStroops', 'isVerified']);
  for (const e of body.events) {
    for (const k of Object.keys(e)) assert.ok(allowed.has(k), k);
    for (const k of Object.keys(e.data)) assert.ok(allowedData.has(k), k);
    assert.ok((CHAIN_EVENT_TYPES as readonly string[]).includes(e.type));
  }
  assert.deepEqual(Object.keys(body).sort(), ['contractId', 'events', 'gaps', 'lastLedger', 'lastUpdatedAt', 'network', 'nextBefore', 'savedRecordsOnly']);
});

test('saved records are served, and labelled, when the database fails or is still empty', async (t) => {
  t.mock.method(console, 'log', () => {});
  const broken = { page: async () => { throw new Error('secret connection string'); }, getState: async () => null } as unknown as MemoryEventStore;
  for (const store of [broken, new MemoryEventStore()]) {
    const { status, body } = await (await serve(t, () => store))('?limit=100');
    assert.equal(status, 200);
    assert.equal(body.savedRecordsOnly, true);
    assert.equal(body.events.length, SEED.events.length);
    assert.equal(body.lastLedger, SEED.coveredThroughLedger);
  }
  const noSeed = await (await serve(t, () => broken, null))();
  assert.deepEqual(noSeed, { status: 503, body: { error: 'Events unavailable' } });
});

// ── Supabase ───────────────────────────────────────────────────────────────

test('the Supabase store ignores duplicates, asks only for this vault and reports errors', async () => {
  const requests: { method: string; url: URL; prefer: string; body: any }[] = [];
  let reply: { status: number; body: unknown } = { status: 201, body: null };
  const fetchFn = async (input: any, init: any) => {
    requests.push({ method: init.method, url: new URL(String(input)), prefer: new Headers(init.headers).get('prefer') ?? '', body: init.body && JSON.parse(init.body) });
    return new Response(reply.body === null ? null : JSON.stringify(reply.body), { status: reply.status, headers: { 'content-type': 'application/json' } });
  };
  const store = new SupabaseEventStore(createClient('http://db.test', 'test-key', { global: { fetch: fetchFn as typeof fetch } }), VAULT_ID);

  await store.add([]);
  assert.equal(requests.length, 0);
  await store.add(SEED.events);
  const add = requests.pop()!;
  assert.equal(add.url.pathname, '/rest/v1/chain_events');
  assert.equal(add.url.searchParams.get('on_conflict'), 'id');
  assert.match(add.prefer, /resolution=ignore-duplicates/);

  // What was written comes back as the same events.
  reply = { status: 200, body: add.body.map((r: any) => ({ ...r, occurred_at: r.occurred_at.replace('.000Z', '+00:00') })) };
  assert.deepEqual(await store.page({ types: ['hold_created', 'payout_claimed'], limit: 5, before: SEED.events[3].id }), SEED.events);
  const q = requests.pop()!.url.searchParams;
  assert.deepEqual([q.get('contract_id'), q.get('type'), q.get('id'), q.get('order'), q.get('limit')], [`eq.${VAULT_ID}`, 'in.(hold_created,payout_claimed)', `lt.${SEED.events[3].id}`, 'id.desc', '5']);

  const state: IndexerState = { cursor: cursorAt(5), lastLedger: 5, updatedAt: '2027-01-01T00:00:00.000Z', gaps: [{ fromLedger: 1, toLedger: 2 }] };
  reply = { status: 201, body: null };
  await store.saveState(state);
  const row = requests.pop()!.body;
  reply = { status: 200, body: [row] };
  assert.deepEqual(await store.getState(), state);
  reply = { status: 200, body: [] };
  assert.equal(await store.getState(), null);

  reply = { status: 404, body: { message: 'table not found' } };
  await assert.rejects(store.page({ limit: 1 }), /table not found/);
  await assert.rejects(store.add(SEED.events), /table not found/);
  await assert.rejects(store.getState(), /table not found/);
});

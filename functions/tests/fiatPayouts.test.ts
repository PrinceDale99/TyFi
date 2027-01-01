// Set before the imports: dotenv keeps what is already set, so a local .env with
// real keys can never connect this test to the real database.
Object.assign(process.env, {
  FIREBASE_PROJECT_ID: '', SUPABASE_URL: 'http://127.0.0.1:9', SUPABASE_SECRET_KEY: 'test',
  POSTHOG_PROJECT_TOKEN: 'test', POSTHOG_API_KEY: 'test', POSTHOG_HOST: 'http://127.0.0.1:9', SMS_ENABLED: '', PASSKEY_SPONSOR_SECRET: '',
});
import test, { mock, TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { AddressInfo } from 'node:net';
import axios from 'axios';
import admin from 'firebase-admin';
import { FIAT_PAYOUTS_OFF, fiatPayoutsEnabled } from '../fiatPayouts';
import { safeInitiatePayout } from '../payoutService';
import { app } from '../server';
import { supabase } from '../supabase';

const WALLET = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const STORM = { isTyphoonActive: true, maxWindSpeed: 200, averageWindSpeed: 150 };

function setting(t: TestContext, values: Record<string, string | undefined>) {
  for (const [name, value] of Object.entries(values)) {
    const saved = process.env[name];
    t.after(() => { if (saved === undefined) delete process.env[name]; else process.env[name] = saved; });
    if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
}

/** The real server, with every way out replaced: no database, payout provider or text message is reached. */
async function serve(t: TestContext) {
  const tables: string[] = [];
  const result = { data: [], error: null };
  const query: any = { select: () => query, upsert: () => query, eq: () => query, single: () => query, then: (ok: any) => Promise.resolve(result).then(ok) };
  t.mock.method(supabase, 'from', ((table: string) => { tables.push(table); return query; }) as any);
  const post = t.mock.method(axios, 'post', async () => { throw new Error('blocked by the test'); });
  assert.equal(admin.apps.length, 0);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((done) => server.once('listening', done));
  t.after(() => new Promise((done) => server.close(done)));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', authorization: 'Bearer test-key' }, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json() as any };
  };
  return { tables, post, call };
}

test('cash payouts are on only when the setting is exactly "true"', (t) => {
  for (const value of [undefined, '', '0', '1', 'false', 'TRUE', 'yes', ' true']) {
    setting(t, { ENABLE_FIAT_PAYOUTS: value });
    assert.equal(fiatPayoutsEnabled(), false, String(value));
  }
  setting(t, { ENABLE_FIAT_PAYOUTS: 'true' });
  assert.equal(fiatPayoutsEnabled(), true);
});

test('off: the payout routes answer 503 and touch nothing', async (t) => {
  setting(t, { ENABLE_FIAT_PAYOUTS: undefined });
  const { tables, post, call } = await serve(t);
  for (const [method, path, body] of [
    ['POST', '/api/execute-offramp', { address: WALLET, amount: 1000000 }],
    ['POST', '/api/preferences', { walletAddress: WALLET, accountNumber: '1', isAutoCollectEnabled: true }],
    ['GET', `/api/preferences/${WALLET}`, undefined],
  ] as const) {
    assert.deepEqual(await call(method, path, body), { status: 503, body: { error: FIAT_PAYOUTS_OFF } }, path);
  }
  assert.deepEqual(tables, []);
  assert.equal(post.mock.callCount(), 0);
});

test('off: a typhoon report is accepted but nobody is looked up or paid', async (t) => {
  setting(t, { ENABLE_FIAT_PAYOUTS: undefined, ORACLE_API_KEY: 'test-key', TREASURY_SECRET_KEY: undefined });
  const { tables, post, call } = await serve(t);
  const { status, body } = await call('POST', '/oracle/api/v1/scraper-update', STORM);
  assert.equal(status, 200);
  assert.equal(body.triggerThresholdMet, true);
  assert.deepEqual(tables, []);
  assert.equal(post.mock.callCount(), 0);
});

test('on: the same requests get past the switch', async (t) => {
  setting(t, { ENABLE_FIAT_PAYOUTS: 'true', ORACLE_API_KEY: 'test-key', TREASURY_SECRET_KEY: undefined });
  const { tables, call } = await serve(t);
  assert.equal((await call('POST', '/api/preferences', { walletAddress: WALLET })).status, 200);
  assert.equal((await call('GET', `/api/preferences/${WALLET}`)).status, 200);
  assert.notEqual((await call('POST', '/api/execute-offramp', { address: WALLET, amount: 1 })).status, 503);
  assert.equal((await call('POST', '/oracle/api/v1/scraper-update', STORM)).status, 200);
  assert.deepEqual(tables, ['user_preferences', 'user_preferences', 'user_preferences']);
});

test('off: the payout function itself refuses, whoever calls it', async (t) => {
  setting(t, { ENABLE_FIAT_PAYOUTS: undefined });
  const post = t.mock.method(axios, 'post', mock.fn());
  for (const source of ['AUTO_COLLECT_ORACLE', 'EXECUTE_OFFRAMP_API', 'AUTO_CLAIM_SMS', 'CLAIM_SMS_WITH_VISION', 'MICROLOAN_PIPELINE']) {
    await assert.rejects(safeInitiatePayout(15000, { provider: 'gcash' }, { source, phoneNumber: '+639171234567' }), { message: FIAT_PAYOUTS_OFF });
  }
  assert.equal(post.mock.callCount(), 0);
});

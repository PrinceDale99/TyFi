import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import axios from 'axios';
import express from 'express';
import { CycloneStatus, claimStormCheck } from '../oracles/publicFeeds';
import { checkClaim, handleIncomingSms, SMS_MAINTENANCE_MESSAGE, smsUnderMaintenance } from '../smsHandler';
import { isFromTwilio, requireTwilioSignature, twilioSignature } from '../twilioSignature';

const TOKEN = '12345';
// The example Twilio tests its own libraries with.
const DOC_URL = 'https://mycompany.com/myapp.php?foo=1&bar=2';
const DOC_FIELDS = { CallSid: 'CA1234567890ABCDE', Caller: '+14158675309', Digits: '1234', From: '+14158675309', To: '+18005551212' };

test('the signature matches the example from Twilio', () => {
  const signature = 'RSOYDt4T1cUTdK1PDd93/VVr8B8=';
  assert.equal(twilioSignature(TOKEN, DOC_URL, DOC_FIELDS), signature);
  assert.equal(isFromTwilio(TOKEN, DOC_URL, DOC_FIELDS, signature), true);
  assert.equal(isFromTwilio(TOKEN, DOC_URL, { ...DOC_FIELDS, From: '+639000000000' }, signature), false);
  assert.equal(isFromTwilio(TOKEN, DOC_URL, DOC_FIELDS, undefined), false);
});

test('the webhook accepts only messages Twilio signed', async t => {
  const saved = { token: process.env.TWILIO_AUTH_TOKEN, url: process.env.TWILIO_WEBHOOK_URL };
  const restore = (key: string, value?: string) => { if (value === undefined) delete process.env[key]; else process.env[key] = value; };
  delete process.env.TWILIO_WEBHOOK_URL;
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.urlencoded({ extended: true }));
  let handled = 0;
  app.post('/api/sms/webhook', requireTwilioSignature, (_req, res) => { handled++; res.send('OK'); });
  const server = app.listen(0);
  t.after(() => {
    server.close();
    restore('TWILIO_AUTH_TOKEN', saved.token);
    restore('TWILIO_WEBHOOK_URL', saved.url);
  });
  await once(server, 'listening');
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  const fields = { From: '+639171234567', Body: 'AUTO CLAIM' };
  const send = async (signature?: string) => (await fetch(`http://${host}/api/sms/webhook`, {
    method: 'POST',
    // Render ends HTTPS in front of the app
    headers: { 'x-forwarded-proto': 'https', ...(signature ? { 'x-twilio-signature': signature } : {}) },
    body: new URLSearchParams(fields),
  })).status;
  const good = twilioSignature(TOKEN, `https://${host}/api/sms/webhook`, fields);

  delete process.env.TWILIO_AUTH_TOKEN;
  assert.equal(await send(good), 503);
  process.env.TWILIO_AUTH_TOKEN = TOKEN;
  assert.equal(await send(), 403);
  assert.equal(await send('wrong'), 403);
  assert.equal(handled, 0);
  assert.equal(await send(good), 200);
  assert.equal(handled, 1);
});

const STORM = { status: 'active', worldwideStorms: 1, signalRegions: ['Bicol_Region'], signalsComplete: true } as CycloneStatus;

test('a claim needs a wind signal over the registered region', () => {
  assert.equal(claimStormCheck(STORM, 'Bicol Region'), 'confirmed');
  assert.equal(claimStormCheck(STORM, 'Davao Region'), 'outside');
  assert.equal(claimStormCheck({ ...STORM, signalsComplete: false }, 'Davao Region'), 'unknown');
  for (const region of [undefined, '', 'Atlantis', { $ne: '' }]) assert.equal(claimStormCheck(STORM, region), 'no-region');
});

function farmersDb(farmer: { region?: string } | null) {
  const query = { where: () => query, limit: () => query, get: async () => ({ empty: !farmer, docs: farmer ? [{ id: 'G1', data: () => farmer }] : [] }) };
  return { collection: () => query } as any;
}

test('only a registered farmer under the storm gets past the claim check', async () => {
  const gate = (farmer: { region?: string } | null) => checkClaim(farmersDb(farmer), '+639171234567', async () => STORM);
  const stopOf = async (farmer: { region?: string } | null) => ((await gate(farmer)) as { stop: string }).stop;
  assert.match(await stopOf(null), /not registered/);
  assert.match(await stopOf({}), /no valid region/);
  assert.match(await stopOf({ region: 'Davao Region' }), /no wind signal over your registered region/);
  assert.equal(((await gate({ region: 'Bicol Region' })) as any).farmerDoc.id, 'G1');
});

test('while texts are locked, every message gets only the maintenance reply', async t => {
  const saved = process.env.SMS_ENABLED;
  t.after(() => { if (saved === undefined) delete process.env.SMS_ENABLED; else process.env.SMS_ENABLED = saved; });
  const get = t.mock.method(axios, 'get', async () => { throw new Error('nothing should be read'); });
  const post = t.mock.method(axios, 'post', async () => ({ data: {} }) as any);
  const db = { collection: mock.fn(() => { throw new Error('the database should not be used'); }) };
  const send = mock.fn();
  const res = { status: () => ({ send, json: send }) };

  for (const value of [undefined, '', '0', 'true']) {
    if (value === undefined) delete process.env.SMS_ENABLED; else process.env.SMS_ENABLED = value;
    assert.equal(smsUnderMaintenance(), true);
  }
  for (const Body of ['CLAIM', 'AUTO CLAIM', 'EDIT PAYMENT GCASH 09170000000', 'my farm is flooded', undefined]) {
    post.mock.resetCalls();
    await handleIncomingSms({ body: { From: '+639171234567', Body }, query: {} }, res, db as any);
    assert.ok(post.mock.callCount() > 0);
    for (const { arguments: [, body] } of post.mock.calls) {
      const sent = body as any;
      assert.equal(sent instanceof URLSearchParams ? sent.get('Body') : sent.message ?? sent.content, SMS_MAINTENANCE_MESSAGE);
    }
  }
  assert.equal(db.collection.mock.callCount(), 0);
  assert.equal(get.mock.callCount(), 0);

  process.env.SMS_ENABLED = '1';
  assert.equal(smsUnderMaintenance(), false);
});

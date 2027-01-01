import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import express, { Router } from 'express';
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import type { PasskeyConfig } from './config';
import { registerDeviceRoutes } from './devicesRouter';
import type { PasskeyRelayer } from './relayer';
import { ProfileSessions } from '../savedProfile';
import { SessionSigner } from './sessions';

const sha256 = (d: Buffer | string) => createHash('sha256').update(d).digest();
const wallet = (n: number) => StrKey.encodeContract(Buffer.alloc(32, n));
const LINKED = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 9)).publicKey();
const KEY_ID = Buffer.from('a passkey credential').toString('base64url');
const SECRET = 's'.repeat(32);

function passkey() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  return { privateKey, raw: Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, 'base64url'), Buffer.from(jwk.y!, 'base64url')]) };
}
function answer(key: ReturnType<typeof passkey>, challenge: string) {
  const auth = Buffer.concat([sha256('www.tyfi.site'), Buffer.from([5, 0, 0, 0, 1])]);
  const client = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge, origin: 'https://www.tyfi.site' }));
  return { keyId: KEY_ID, authenticatorData: auth.toString('base64url'), clientDataJSON: client.toString('base64url'), signature: sign('sha256', Buffer.concat([auth, sha256(client)]), { key: key.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url') };
}

async function serve(t: { after(fn: () => void): void }, saved: Record<string, Record<string, unknown>> | null, linked: string | null = null) {
  const key = passkey(); const asked: string[] = []; const sessions = new ProfileSessions();
  const relayer = { getWalletSigner: async (w: string, id: Buffer) => (w === wallet(1) && id.toString('base64url') === KEY_ID ? key.raw : null), getLinkedAccount: async () => linked } as unknown as PasskeyRelayer;
  const config = { network: 'testnet', allowedRpIds: ['www.tyfi.site'], allowedOrigins: ['https://www.tyfi.site'], sessionSecret: SECRET } as unknown as PasskeyConfig;
  const router = Router();
  registerDeviceRoutes(router, { relayer, config, profiles: () => saved && { get: async (a, n) => { asked.push(`${n}_${a}`); return saved[a] ?? null; }, save: async () => null }, profileSessions: sessions });
  const server = express().use(express.json()).use(router).listen(0);
  await new Promise((r) => server.once('listening', r));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = async (path: string, body: unknown) => { const r = await fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, body: (await r.json()) as any }; };
  const signIn = async (w = wallet(1), k = key) => { const { challengeId, challenge } = (await post('/devices/challenge', { wallet: w })).body; return post('/devices/session', { wallet: w, challengeId, assertion: answer(k, challenge) }); };
  const profile = async (token?: string) => { const r = await fetch(`${url}/devices/profile`, { headers: token ? { authorization: `Bearer ${token}` } : {} }); return { status: r.status, cache: r.headers.get('cache-control'), body: (await r.json()) as any }; };
  return { signIn, profile, asked, sessions };
}

test('a passkey owner gets their own profile, with only the listed fields', async (t) => {
  const s = await serve(t, { [wallet(1)]: { role: 'farmer', farms: [{ id: 'f' }], note: 'private' } }, LINKED);
  const { status, body, cache } = await s.profile((await s.signIn()).body.token);
  assert.deepEqual([status, body.profile, body.revision, cache], [200, { role: 'farmer', farms: [{ id: 'f' }] }, 0, 'no-store']);
  assert.deepEqual(s.sessions.read(body.token), { address: wallet(1), network: 'testnet' });
  assert.deepEqual(s.asked, [`testnet_${wallet(1)}`]);
});

test('without a valid session the database is not asked', async (t) => {
  const s = await serve(t, { [wallet(1)]: { role: 'farmer' } });
  const old = new SessionSigner(SECRET).issue(wallet(1), KEY_ID, Date.now() - 16 * 60_000).token;
  const forged = new SessionSigner('x'.repeat(32)).issue(wallet(1), KEY_ID).token;
  for (const token of [undefined, 'junk', old, forged]) assert.equal((await s.profile(token)).status, 401);
  assert.equal((await s.signIn(wallet(1), passkey())).status, 403); // someone else's passkey
  assert.equal((await s.signIn(wallet(2))).status, 403); // a wallet this passkey is not on
  assert.deepEqual(s.asked, []);
});

test('a linked wallet with an empty profile gets the linked account’s', async (t) => {
  const s = await serve(t, { [wallet(1)]: { farms: [], isVerified: false }, [LINKED]: { role: 'sponsor', email: 'x@y.z' } }, LINKED);
  const { body } = await s.profile((await s.signIn()).body.token);
  assert.deepEqual(body.profile, { role: 'sponsor' });
  assert.deepEqual(s.sessions.read(body.token), { address: wallet(1), network: 'testnet' }); // saves to the wallet, not the account
});

test('no profile is null, and a missing database is not "no profile"', async (t) => {
  const none = await serve(t, {});
  assert.equal((await none.profile((await none.signIn()).body.token)).body.profile, null);
  const down = await serve(t, null);
  const { status, body } = await down.profile((await down.signIn()).body.token);
  assert.deepEqual([status, body.error.code], [503, 'PROFILE_UNAVAILABLE']);
});

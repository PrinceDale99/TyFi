/**
 * Lets a wallet's owner load and save their own TyFi profile. Browsers cannot use
 * `user_profiles` directly, because Firestore cannot tell whose browser it is.
 *
 *   POST /api/profile/challenge  { address, network }  → { message, expiresAt, nonce, seal }
 *   POST /api/profile/load       { address, network, expiresAt, nonce, seal, signature }  → { profile, revision, token, tokenExpiresAt }
 *   POST /api/profile/current    Bearer token  → { profile, revision }
 *   POST /api/profile/save       Bearer token, { profile, revision }  → { revision }
 *
 * A save names the revision it started from. If the profile changed since, nothing
 * is saved and the answer is 409 with the newer one, so no device overwrites another.
 *
 * The wallet signs `message` the SEP-53 way. A message works once, for five
 * minutes, for one address and network. It is not a transaction.
 *
 * Passkey wallets cannot sign text. They prove ownership with a passkey session
 * and use GET /api/passkey/devices/profile (passkey/devicesRouter.ts).
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import express, { ErrorRequestHandler, RequestHandler, Response, Router } from 'express';
import rateLimit from 'express-rate-limit';
import type { Firestore } from 'firebase-admin/firestore';
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { logEvent } from './logger';

export const LIFETIME_MS = 5 * 60_000;
/** The only fields that are returned. */
export const PROFILE_FIELDS = ['role', 'farms', 'claims', 'isVerified', 'hasAgreedToLegal', 'profileForm'] as const;

export type Network = 'testnet' | 'mainnet';
type Profile = Record<string, unknown>;
export interface ProfileStore {
  get(address: string, network: Network): Promise<Profile | null>;
  /** Saves and returns the new revision, or returns null when `from` is no longer the current one. */
  save(address: string, network: Network, fields: Profile, from: number): Promise<number | null>;
}
const revisionOf = (saved: Profile | null | undefined) => (Number.isSafeInteger(saved?.revision) ? (saved!.revision as number) : 0);

export class FirestoreProfileStore implements ProfileStore {
  constructor(private db: Firestore) {}
  async get(address: string, network: Network): Promise<Profile | null> {
    const found = await this.db.collection('user_profiles').doc(`${network}_${address}`).get();
    return found.data() ?? null;
  }
  async save(address: string, network: Network, fields: Profile, from: number): Promise<number | null> {
    const ref = this.db.collection('user_profiles').doc(`${network}_${address}`);
    return this.db.runTransaction(async (t) => {
      if (revisionOf((await t.get(ref)).data()) !== from) return null;
      const data = { ...fields, walletAddress: address, network, revision: from + 1, updatedAt: new Date() };
      // Replaces each of these fields whole, and leaves any other field as it is.
      t.set(ref, data, { mergeFields: Object.keys(data) });
      return from + 1;
    });
  }
}

/** Proof, kept by the browser, that this wallet's owner confirmed a short while ago. */
export class ProfileSessions {
  private secret = randomBytes(32); // a restart ends every session
  constructor(private now: () => number = Date.now) {}
  private mac = (body: string) => createHmac('sha256', this.secret).update(body).digest();

  issue(address: string, network: Network, lifetimeMs: number) {
    const tokenExpiresAt = this.now() + lifetimeMs;
    const body = Buffer.from(JSON.stringify({ address, network, exp: tokenExpiresAt })).toString('base64url');
    return { token: `${body}.${this.mac(body).toString('base64url')}`, tokenExpiresAt };
  }
  read(token: string): { address: string; network: Network } | null {
    const [body, mac] = token.length < 1024 ? token.split('.') : [];
    if (!body || !mac) return null;
    const given = Buffer.from(mac, 'base64url'); const expected = this.mac(body);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    const { address, network, exp } = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return exp > this.now() ? { address, network } : null;
  }
}
export const WALLET_SESSION_MS = 12 * 3_600_000;
/** Shorter, because a passkey can be removed from a wallet, for example after a phone is lost. */
export const PASSKEY_SESSION_MS = 2 * 3_600_000;

const MAX_ITEMS = 200;
const isPlain = (v: unknown, depth = 0): boolean => {
  if (v === null || typeof v === 'boolean' || typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v))) return true;
  if (typeof v !== 'object' || depth > 6) return false;
  // Firestore refuses a list directly inside a list, and names like __x__.
  if (Array.isArray(v)) return v.every((x) => !Array.isArray(x) && isPlain(x, depth + 1));
  return Object.entries(v as object).every(([k, x]) => k !== '' && !/^__.*__$/.test(k) && isPlain(x, depth + 1));
};
const isList = (v: unknown) => Array.isArray(v) && v.length <= MAX_ITEMS && v.every((x) => !!x && typeof x === 'object' && !Array.isArray(x) && isPlain(x));
const CHECKS: Record<(typeof PROFILE_FIELDS)[number], (v: unknown) => boolean> = {
  role: (v) => v === 'farmer' || v === 'sponsor',
  farms: isList,
  claims: isList,
  isVerified: (v) => typeof v === 'boolean',
  hasAgreedToLegal: (v) => typeof v === 'boolean',
  profileForm: (v) => !!v && typeof v === 'object' && !Array.isArray(v) && isPlain(v),
};
/** The listed fields of a profile sent by a browser, or null when one of them is not right. */
export function checkProfile(sent: unknown): Profile | null {
  if (!sent || typeof sent !== 'object') return null;
  const fields: Profile = {};
  for (const f of PROFILE_FIELDS) {
    const value = (sent as Profile)[f];
    if (value === undefined || value === null) continue;
    if (!CHECKS[f](value)) return null;
    fields[f] = value;
  }
  return fields;
}

/** The saved profile with only the listed fields, or null, and its revision (0 when never saved here). */
export async function readProfile(store: ProfileStore, address: string, network: Network): Promise<{ profile: Profile | null; revision: number }> {
  const saved = await store.get(address, network);
  return { profile: saved && Object.fromEntries(PROFILE_FIELDS.filter((f) => saved[f] !== undefined).map((f) => [f, saved[f]])), revision: revisionOf(saved) };
}

/** False for the empty profile the app used to save right after connecting. */
export const isUseful = (p: Profile | null) => !!p && (!!p.role || p.isVerified === true || (Array.isArray(p.farms) && p.farms.length > 0));

export const messageFor = (address: string, network: Network, expiresAt: number, nonce: string) => [
  'Load my saved TyFi profile.',
  'It also lets this browser save your changes to it for 12 hours.',
  'Only sign this on www.tyfi.site. It is free and sends no transaction.',
  `Wallet: ${address}`,
  `Network: ${network}`,
  `Expires: ${new Date(expiresAt).toISOString()}`,
  `Code: ${nonce}`,
].join('\n');

/** What a SEP-53 wallet signs. The prefix means it can never be a transaction. */
export const signedHash = (message: string) => createHash('sha256').update(`Stellar Signed Message:\n${message}`, 'utf8').digest();

/** Wallets answer in base64, a few in hex. Null when it is not a 64-byte signature. */
export function readSignature(text: unknown): Buffer | null {
  if (typeof text !== 'string') return null;
  const bytes = /^[0-9a-f]{128}$/i.test(text) ? Buffer.from(text, 'hex') : /^[A-Za-z0-9+/]{86}(==)?$/.test(text) ? Buffer.from(text, 'base64') : null;
  return bytes?.length === 64 ? bytes : null;
}

export interface ProfileDeps {
  /** Null when the database is not set up. */
  store: () => ProfileStore | null;
  sessions?: ProfileSessions;
  now?: () => number;
  requestsPerMinute?: number;
}

export function createProfileRouter({ store, now = Date.now, sessions = new ProfileSessions(now), requestsPerMinute = 20 }: ProfileDeps): Router {
  // Made at start-up and never stored. After a restart, old messages stop working and a new one is asked for.
  const secret = randomBytes(32);
  const seal = (message: string) => createHmac('sha256', secret).update(message).digest('hex');
  /** Seals already used, until they expire. Only a valid signature adds one. */
  const used = new Map<string, number>();

  const limit = () => rateLimit({ windowMs: 60_000, max: requestsPerMinute, message: { error: 'too_many' }, standardHeaders: true, legacyHeaders: false });
  const failed = async (res: Response, what: string, e: unknown) => {
    await logEvent('ERROR', `Saved profile could not be ${what}`, { errorMessage: e instanceof Error ? e.message : String(e) });
    res.status(503).json({ error: 'unavailable' });
  };

  const ownerOnly: RequestHandler = (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    // Checked before the body is read, so only an owner can send a large one.
    res.locals.owner = sessions.read((req.headers.authorization ?? '').replace(/^Bearer /, ''));
    if (!res.locals.owner) return res.status(401).json({ error: 'session' });
    next();
  };

  const router = Router();
  router.post('/current', limit(), ownerOnly, async (_req, res) => {
    const { address, network } = res.locals.owner as { address: string; network: Network };
    const from = store();
    if (!from) return res.status(503).json({ error: 'unavailable' });
    try {
      res.json(await readProfile(from, address, network));
    } catch (e) {
      await failed(res, 'read', e);
    }
  });
  router.post('/save', limit(), ownerOnly, express.json({ limit: '200kb' }), async (req, res) => {
    const { address, network } = res.locals.owner as { address: string; network: Network };
    const { profile, revision } = (req.body ?? {}) as Record<string, unknown>;
    const fields = checkProfile(profile);
    // An empty profile is never a real change. It would only erase a good one.
    if (!fields || !isUseful(fields) || !Number.isSafeInteger(revision) || (revision as number) < 0) return res.status(400).json({ error: 'bad_profile' });
    const to = store();
    if (!to) return res.status(503).json({ error: 'unavailable' });
    try {
      const saved = await to.save(address, network, fields, revision as number);
      if (saved === null) return res.status(409).json({ error: 'changed', ...(await readProfile(to, address, network)) });
      res.json({ revision: saved });
    } catch (e) {
      await failed(res, 'written', e);
    }
  });

  router.use(
    limit(),
    express.json({ limit: '2kb' }),
    (req, res, next) => {
      const { address, network } = (req.body ?? {}) as Record<string, unknown>;
      res.set('Cache-Control', 'no-store');
      if (network !== 'testnet' && network !== 'mainnet') return res.status(400).json({ error: 'bad_network' });
      if (typeof address === 'string' && StrKey.isValidContract(address)) return res.status(400).json({ error: 'wallet_not_supported' });
      if (typeof address !== 'string' || !StrKey.isValidEd25519PublicKey(address)) return res.status(400).json({ error: 'bad_address' });
      next();
    },
  );

  router.post('/challenge', (req, res) => {
    const { address, network } = req.body as { address: string; network: Network };
    const expiresAt = now() + LIFETIME_MS;
    const nonce = randomBytes(16).toString('hex');
    const message = messageFor(address, network, expiresAt, nonce);
    res.json({ message, expiresAt, nonce, seal: seal(message) });
  });

  router.post('/load', async (req, res) => {
    const { address, network, expiresAt, nonce, seal: given, signature } = req.body as Record<string, unknown> & { address: string; network: Network };
    const wellFormed = typeof expiresAt === 'number' && Number.isSafeInteger(expiresAt) && expiresAt <= now() + LIFETIME_MS
      && typeof nonce === 'string' && /^[0-9a-f]{32}$/.test(nonce) && typeof given === 'string' && /^[0-9a-f]{64}$/.test(given);
    if (!wellFormed) return res.status(400).json({ error: 'bad_request' });
    if (expiresAt <= now()) return res.status(401).json({ error: 'expired' });

    const message = messageFor(address, network, expiresAt, nonce);
    const expected = seal(message);
    // Also the answer after a restart, when the secret is new.
    if (!timingSafeEqual(Buffer.from(given, 'hex'), Buffer.from(expected, 'hex')) || used.has(expected)) return res.status(401).json({ error: 'expired' });
    const bytes = readSignature(signature);
    if (!bytes || !Keypair.fromPublicKey(address).verify(signedHash(message), bytes)) return res.status(401).json({ error: 'bad_signature' });

    for (const [old, until] of used) if (until <= now()) used.delete(old);
    used.set(expected, expiresAt);

    const from = store();
    if (!from) return res.status(503).json({ error: 'unavailable' });
    try {
      res.json({ ...(await readProfile(from, address, network)), ...sessions.issue(address, network, WALLET_SESSION_MS) });
    } catch (e) {
      await failed(res, 'read', e);
    }
  });

  const badBody: ErrorRequestHandler = (err, _req, res, next) => {
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'bad_request' });
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'bad_request' });
    next(err);
  };
  router.use(badBody);
  return router;
}

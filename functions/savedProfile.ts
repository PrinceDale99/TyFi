/**
 * Lets a wallet's owner load their own saved TyFi profile. Browsers cannot read
 * `user_profiles` directly, because Firestore cannot tell whose browser it is.
 *
 *   POST /api/profile/challenge  { address, network }  → { message, expiresAt, nonce, seal }
 *   POST /api/profile/load       { address, network, expiresAt, nonce, seal, signature }  → { profile }
 *
 * The wallet signs `message` the SEP-53 way. A message works once, for five
 * minutes, for one address and network. It is not a transaction.
 *
 * Passkey wallets cannot sign text. They prove ownership with a passkey session
 * and use GET /api/passkey/devices/profile (passkey/devicesRouter.ts).
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import express, { ErrorRequestHandler, Router } from 'express';
import rateLimit from 'express-rate-limit';
import type { Firestore } from 'firebase-admin/firestore';
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { logEvent } from './logger';

export const LIFETIME_MS = 5 * 60_000;
/** The only fields that are returned. */
export const PROFILE_FIELDS = ['role', 'farms', 'claims', 'isVerified', 'hasAgreedToLegal', 'profileForm'] as const;

export type Network = 'testnet' | 'mainnet';
type Profile = Record<string, unknown>;
export interface ProfileStore { get(address: string, network: Network): Promise<Profile | null> }

export class FirestoreProfileStore implements ProfileStore {
  constructor(private db: Firestore) {}
  async get(address: string, network: Network): Promise<Profile | null> {
    const found = await this.db.collection('user_profiles').doc(`${network}_${address}`).get();
    return found.data() ?? null;
  }
}

/** The saved profile with only the listed fields, or null. */
export async function readProfile(store: ProfileStore, address: string, network: Network): Promise<Profile | null> {
  const saved = await store.get(address, network);
  return saved && Object.fromEntries(PROFILE_FIELDS.filter((f) => saved[f] !== undefined).map((f) => [f, saved[f]]));
}

/** False for the empty profile the app used to save right after connecting. */
export const isUseful = (p: Profile | null) => !!p && (!!p.role || p.isVerified === true || (Array.isArray(p.farms) && p.farms.length > 0));

export const messageFor = (address: string, network: Network, expiresAt: number, nonce: string) => [
  'Load my saved TyFi profile.',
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
  now?: () => number;
  requestsPerMinute?: number;
}

export function createProfileRouter({ store, now = Date.now, requestsPerMinute = 20 }: ProfileDeps): Router {
  // Made at start-up and never stored. After a restart, old messages stop working and a new one is asked for.
  const secret = randomBytes(32);
  const seal = (message: string) => createHmac('sha256', secret).update(message).digest('hex');
  /** Seals already used, until they expire. Only a valid signature adds one. */
  const used = new Map<string, number>();

  const router = Router();
  router.use(
    rateLimit({ windowMs: 60_000, max: requestsPerMinute, message: { error: 'too_many' }, standardHeaders: true, legacyHeaders: false }),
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
      res.json({ profile: await readProfile(from, address, network) });
    } catch (e) {
      await logEvent('ERROR', 'Saved profile could not be read', { errorMessage: e instanceof Error ? e.message : String(e) });
      res.status(503).json({ error: 'unavailable' });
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

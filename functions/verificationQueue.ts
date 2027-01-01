/**
 * Farmers waiting for the co-op to verify them on the testnet vault.
 *
 *   GET  /api/verification-queue      short wallet, region, date and on-chain status only
 *   POST /api/verification-requests   { address, region }
 *
 * Requests share the Firestore collection `subsidy_requests` with marketplace
 * listings, so a farmer who listed a farm is in the queue too. Names, ID numbers
 * and phone numbers in those documents are never read here: see SELECTED.
 * Rows saved here have kind "verification" and no `isFunded`, so the marketplace
 * query never returns them.
 */
import express, { ErrorRequestHandler, Router } from 'express';
import rateLimit from 'express-rate-limit';
import type { Firestore } from 'firebase-admin/firestore';
import { Account, Address, Contract, Networks, StrKey, TransactionBuilder, rpc, scValToNative } from '@stellar/stellar-sdk';
import { VAULT_ID } from './chainEvents';
import { logEvent } from './logger';
import { PH_REGIONS } from './oracles/phRegions';

const COLLECTION = 'subsidy_requests';
/** The only fields that leave the database. */
const SELECTED = ['farmerAddress', 'region', 'network', 'timestamp', 'kind'] as const;
const MAX_DOCUMENTS = 500;
/** Wallets listed at most, and so vault reads per refresh. */
export const MAX_ROWS = 100;
/** Unverified requests accepted at most, so a script cannot fill the queue without end. */
export const MAX_OPEN = 60;
const CACHE_MS = 30_000;
const REGIONS = new Set(PH_REGIONS.map((r) => r.name));

export interface QueueDocument { address: unknown; region: unknown; network: unknown; at: string | null; kind: unknown }
export interface QueueStore {
  list(): Promise<QueueDocument[]>;
  /** False when this wallet already has a request. */
  add(address: string, region: string): Promise<boolean>;
}
export type QueueStatus = 'waiting' | 'verified' | 'unavailable';
export interface QueueRow { wallet: string; region: string; requestedAt: string | null; status: QueueStatus }

export const shortWallet = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
export const isWallet = (a: unknown): a is string => typeof a === 'string' && (StrKey.isValidEd25519PublicKey(a) || StrKey.isValidContract(a));

export class FirestoreQueueStore implements QueueStore {
  constructor(private db: Firestore) {}

  async list(): Promise<QueueDocument[]> {
    const found = await this.db.collection(COLLECTION).where('network', '==', 'testnet').select(...SELECTED).limit(MAX_DOCUMENTS).get();
    return found.docs.map((doc) => {
      const d = doc.data();
      return { address: d.farmerAddress, region: d.region, network: d.network, at: d.timestamp?.toDate?.().toISOString() ?? null, kind: d.kind };
    });
  }

  async add(address: string, region: string): Promise<boolean> {
    try {
      // One document name per wallet: two requests at the same moment cannot both be saved.
      await this.db.collection(COLLECTION).doc(`verification_testnet_${address}`)
        .create({ farmerAddress: address, region, network: 'testnet', kind: 'verification', timestamp: new Date() });
      return true;
    } catch (e) {
      if ((e as { code?: unknown }).code === 6) return false; // ALREADY_EXISTS
      throw e;
    }
  }
}

/** Asks the vault by simulation: no wallet, no fee, nothing sent. */
export async function isVerifiedOnChain(farmer: string): Promise<boolean> {
  const server = new rpc.Server(process.env.SOROBAN_RPC_URL || 'https://soroban-testnet.stellar.org', { timeout: 10_000 });
  const tx = new TransactionBuilder(new Account('GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF', '0'), { fee: '100', networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(VAULT_ID).call('is_farmer_verified', Address.fromString(farmer).toScVal()))
    .setTimeout(60)
    .build();
  const sim = await server.simulateTransaction(tx);
  const answer = rpc.Api.isSimulationSuccess(sim) && sim.result ? scValToNative(sim.result.retval) : null;
  if (typeof answer !== 'boolean') throw new Error('is_farmer_verified could not be read');
  return answer;
}

interface Entry { address: string; region: string; at: string | null; status: QueueStatus }

/** One entry per testnet wallet, oldest request first. The wallet's newest region is kept. */
export function toEntries(docs: QueueDocument[]): Omit<Entry, 'status'>[] {
  const byWallet = new Map<string, Omit<Entry, 'status'>>();
  for (const d of [...docs].sort((a, b) => (a.at ?? '').localeCompare(b.at ?? ''))) {
    if (d.network !== 'testnet' || !isWallet(d.address)) continue;
    const region = typeof d.region === 'string' && REGIONS.has(d.region) ? d.region : 'Unknown';
    byWallet.set(d.address, { address: d.address, region, at: byWallet.get(d.address)?.at ?? d.at });
  }
  return [...byWallet.values()];
}

export interface QueueDeps {
  /** Null when the database is not set up. */
  store: () => QueueStore | null;
  isVerified?: (address: string) => Promise<boolean>;
  now?: () => number;
  readsPerMinute?: number;
  requestsPerHour?: number;
}

export function createVerificationRouter({ store, isVerified = isVerifiedOnChain, now = Date.now, readsPerMinute = 30, requestsPerHour = 10 }: QueueDeps): Router {
  let cached: { at: number; result: Promise<{ entries: Entry[]; truncated: boolean }> } | null = null;

  async function load(from: QueueStore) {
    const docs = await from.list();
    const all = toEntries(docs);
    const entries: Entry[] = all.slice(-MAX_ROWS).map((e) => ({ ...e, status: 'unavailable' }));
    const queue = [...entries];
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let e = queue.shift(); e; e = queue.shift()) {
        // A failed read is "unavailable", never "waiting".
        e.status = await isVerified(e.address).then((v) => (v ? 'verified' : 'waiting'), () => 'unavailable');
      }
    }));
    return { entries, truncated: all.length > MAX_ROWS || docs.length >= MAX_DOCUMENTS };
  }
  /** Shared by everyone who asks within 30 seconds, so visitors cannot multiply the reads. */
  function current(from: QueueStore) {
    if (!cached || now() - cached.at > CACHE_MS) {
      const mine = { at: now(), result: load(from) };
      cached = mine;
      mine.result.catch(() => { if (cached === mine) cached = null; });
    }
    return cached.result;
  }
  const failed = async (what: string, e: unknown) => {
    await logEvent('ERROR', `Verification queue: ${what}`, { errorMessage: e instanceof Error ? e.message : String(e) });
  };
  const limit = (windowMs: number, max: number) => rateLimit({ windowMs, max, message: { error: 'Too many requests, please try again later.' }, standardHeaders: true, legacyHeaders: false });

  const router = Router();
  router.get('/verification-queue', limit(60_000, readsPerMinute), async (_req, res) => {
    const from = store();
    if (!from) return res.status(503).json({ error: 'Queue unavailable' });
    try {
      const { entries, truncated } = await current(from);
      const farmers: QueueRow[] = entries.map((e) => ({ wallet: shortWallet(e.address), region: e.region, requestedAt: e.at, status: e.status }));
      res.set('Cache-Control', 'no-store').json({ network: 'testnet', contractId: VAULT_ID, farmers, truncated });
    } catch (e) {
      await failed('could not be read', e);
      res.status(503).json({ error: 'Queue unavailable' });
    }
  });

  router.post('/verification-requests', limit(3_600_000, requestsPerHour), express.json({ limit: '1kb' }), async (req, res) => {
    const { address, region } = (req.body ?? {}) as Record<string, unknown>;
    if (!isWallet(address)) return res.status(400).json({ error: 'address must be a Stellar wallet address' });
    if (typeof region !== 'string' || !REGIONS.has(region)) return res.status(400).json({ error: 'region must be a Philippine region' });
    const to = store();
    if (!to) return res.status(503).json({ error: 'Requests cannot be saved right now' });
    try {
      const { entries } = await current(to);
      const known = entries.find((e) => e.address === address);
      if (known) return res.status(409).json({ error: known.status === 'verified' ? 'already_verified' : 'already_requested' });
      if (await isVerified(address).catch(() => false)) return res.status(409).json({ error: 'already_verified' });
      if (entries.filter((e) => e.status !== 'verified').length >= MAX_OPEN) return res.status(503).json({ error: 'queue_full' });
      if (!(await to.add(address, region))) return res.status(409).json({ error: 'already_requested' });
      cached = null;
      res.status(201).json({ saved: true });
    } catch (e) {
      await failed('a request could not be saved', e);
      res.status(503).json({ error: 'Requests cannot be saved right now' });
    }
  });

  const badBody: ErrorRequestHandler = (err, _req, res, next) => {
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'Request too large' });
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Request is not valid JSON' });
    next(err);
  };
  router.use(badBody);
  return router;
}


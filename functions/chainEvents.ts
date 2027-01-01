/**
 * Event indexer for the public transparency page. Reads the vault's events from
 * Stellar Testnet RPC and stores them, because the RPC forgets them after about
 * 7 days. Read-only: it holds no key and never sends a transaction.
 *
 * Separate from listener.ts on purpose. That listener triggers payout messages,
 * the PDAX off-ramp and certificates; this file must never do any of that.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { ChainEvent, ChainEventType, RpcCall, decodeChainEvents, ledgerOfCursor, readEventPages, rpcCaller } from './chainEventDecode';
import { NETWORK_CONFIGS } from './config';
import { logEvent } from './logger';

/** Ledgers the RPC had already dropped before the indexer could read them. */
export interface LedgerGap {
  fromLedger: number;
  toLedger: number;
}

export interface IndexerState {
  /** Null only when no page has been read yet. */
  cursor: string | null;
  lastLedger: number;
  updatedAt: string;
  gaps: LedgerGap[];
}

export interface EventQuery {
  types?: ChainEventType[];
  limit: number;
  /** Only events older than this event id. */
  before?: string;
}

export interface EventStore {
  add(events: ChainEvent[]): Promise<void>;
  /** Newest first. */
  page(query: EventQuery): Promise<ChainEvent[]>;
  getState(): Promise<IndexerState | null>;
  saveState(state: IndexerState): Promise<void>;
}

/** Events saved in the repo, built by scripts/buildTransparencySeed.ts. */
export interface TransparencySeed {
  contractId: string;
  /** Every ledger up to this one was read when the file was built. */
  coveredThroughLedger: number;
  savedAt: string;
  events: ChainEvent[];
}

// require, not import: keeps tsconfig unchanged, and Vercel still bundles it.
export const SEED = require('./data/transparency-seed.json') as TransparencySeed;
export const VAULT_ID = NETWORK_CONFIGS.testnet.vaultContractId;

/** Saved events belong to one vault. A different CONTRACT_ID_TESTNET must not show them. */
export const seedFor = (contractId: string): TransparencySeed | null => (SEED.contractId === contractId ? SEED : null);

/** Used without a database, in tests, and to serve the saved events when the database is down. */
export class MemoryEventStore implements EventStore {
  private events = new Map<string, ChainEvent>();
  private state: IndexerState | null = null;

  constructor(initial: ChainEvent[] = []) {
    for (const e of initial) this.events.set(e.id, e);
  }
  async add(events: ChainEvent[]) {
    for (const e of events) if (!this.events.has(e.id)) this.events.set(e.id, e);
  }
  async page({ types, limit, before }: EventQuery) {
    return [...this.events.values()]
      .filter((e) => (!types || types.includes(e.type)) && (!before || e.id < before))
      .sort((a, b) => (a.id < b.id ? 1 : -1))
      .slice(0, limit);
  }
  async getState() {
    return this.state;
  }
  async saveState(state: IndexerState) {
    this.state = state;
  }
}

const DB_TIMEOUT_MS = 8_000;

/** Tables: functions/sql/transparency.sql. */
export class SupabaseEventStore implements EventStore {
  constructor(private db: SupabaseClient, private contractId: string) {}

  async add(events: ChainEvent[]) {
    if (events.length === 0) return;
    const rows = events.map((e) => ({
      id: e.id, contract_id: this.contractId, type: e.type, ledger: e.ledger, occurred_at: e.at, tx_hash: e.txHash,
      region: e.region, typhoon_id: e.typhoonId, data: e.data, source: e.source,
    }));
    const { error } = await this.db.from('chain_events').upsert(rows, { onConflict: 'id', ignoreDuplicates: true }).abortSignal(AbortSignal.timeout(DB_TIMEOUT_MS));
    if (error) throw new Error(`chain_events: ${error.message}`);
  }

  async page({ types, limit, before }: EventQuery) {
    let q = this.db.from('chain_events').select('id,type,ledger,occurred_at,tx_hash,region,typhoon_id,data,source').eq('contract_id', this.contractId);
    if (types) q = q.in('type', types);
    if (before) q = q.lt('id', before);
    const { data, error } = await q.order('id', { ascending: false }).limit(limit).abortSignal(AbortSignal.timeout(DB_TIMEOUT_MS));
    if (error) throw new Error(`chain_events: ${error.message}`);
    return (data ?? []).map((r): ChainEvent => ({
      id: r.id, type: r.type, ledger: Number(r.ledger), at: new Date(r.occurred_at).toISOString(), txHash: r.tx_hash,
      region: r.region, typhoonId: r.typhoon_id, data: r.data, source: r.source,
    }));
  }

  async getState() {
    const { data, error } = await this.db.from('chain_indexer_state').select('cursor,last_ledger,updated_at,gaps')
      .eq('contract_id', this.contractId).abortSignal(AbortSignal.timeout(DB_TIMEOUT_MS)).maybeSingle();
    if (error) throw new Error(`chain_indexer_state: ${error.message}`);
    return data && { cursor: data.cursor, lastLedger: Number(data.last_ledger), updatedAt: new Date(data.updated_at).toISOString(), gaps: data.gaps ?? [] };
  }

  async saveState(s: IndexerState) {
    const row = { contract_id: this.contractId, cursor: s.cursor, last_ledger: s.lastLedger, updated_at: s.updatedAt, gaps: s.gaps };
    const { error } = await this.db.from('chain_indexer_state').upsert(row, { onConflict: 'contract_id' }).abortSignal(AbortSignal.timeout(DB_TIMEOUT_MS));
    if (error) throw new Error(`chain_indexer_state: ${error.message}`);
  }
}

let defaultStore: EventStore | undefined;
/** Supabase when it is configured, otherwise memory filled with the saved events. */
export function getEventStore(): EventStore {
  if (!defaultStore) {
    if (process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY) {
      const { supabase } = require('./supabase') as typeof import('./supabase');
      defaultStore = new SupabaseEventStore(supabase, VAULT_ID);
    } else {
      defaultStore = new MemoryEventStore(seedFor(VAULT_ID)?.events);
    }
  }
  return defaultStore;
}

/** The RPC's oldest ledger moves while a run starts, so stay just inside it. */
const OLDEST_MARGIN = 2;

export interface IndexerDeps {
  call: RpcCall;
  store: EventStore;
  contractId: string;
  seed: TransparencySeed | null;
  log?: typeof logEvent;
  now?: () => Date;
}

/** One pass: from the saved cursor to the latest ledger. Safe to repeat or interrupt. */
export async function indexOnce({ call, store, contractId, seed, log = logEvent, now = () => new Date() }: IndexerDeps): Promise<void> {
  const saved = await store.getState();
  if (!saved && seed) await store.add(seed.events);

  const health = await call<{ oldestLedger: number; latestLedger: number }>('getHealth');
  const firstReadable = health.oldestLedger + OLDEST_MARGIN;
  const covered = saved?.lastLedger ?? seed?.coveredThroughLedger ?? firstReadable - 1;
  const gaps = [...(saved?.gaps ?? [])];

  let from: { cursor: string } | { startLedger: number };
  if (covered + 1 < firstReadable) {
    gaps.push({ fromLedger: covered + 1, toLedger: firstReadable - 1 });
    await log('WARNING', 'Transparency indexer: the RPC no longer has some ledgers', gaps[gaps.length - 1]);
    from = { startLedger: firstReadable };
  } else if (saved?.cursor) {
    from = { cursor: saved.cursor };
  } else {
    if (covered >= health.latestLedger) return;
    from = { startLedger: covered + 1 };
  }

  await readEventPages(call, contractId, from, async (page) => {
    const skipped: Record<string, string>[] = [];
    await store.add(decodeChainEvents(page.events, 'rpc', (id, reason) => skipped.push({ id, reason })));
    for (const s of skipped) await log('WARNING', 'Transparency indexer: skipped an event it could not decode', s);
    // The cursor is saved only once the events are stored, so a crash between
    // the two reads the page again and the ids remove the duplicates.
    const ledger = ledgerOfCursor(page.cursor);
    const fullyRead = page.cursor.endsWith('-4294967295') ? ledger : ledger - 1;
    await store.saveState({ cursor: page.cursor, lastLedger: fullyRead, updatedAt: now().toISOString(), gaps });
  });
}

const POLL_MS = 60_000;
const MAX_BACKOFF_MS = 15 * 60_000;
export const nextDelay = (failures: number): number => Math.min(POLL_MS * 2 ** failures, MAX_BACKOFF_MS);

let started = false;
/** Starts polling. Called only by the long-running server, never on Vercel. */
export function startTransparencyIndexer(deps: IndexerDeps = {
  call: rpcCaller(NETWORK_CONFIGS.testnet.rpcUrl), store: getEventStore(), contractId: VAULT_ID, seed: seedFor(VAULT_ID),
}): void {
  if (started) return;
  started = true;
  let failures = 0;
  // The next run is scheduled only after this one ends, so runs never overlap.
  const tick = async () => {
    try {
      await indexOnce(deps);
      failures = 0;
    } catch (e) {
      failures++;
      await logEvent('WARNING', 'Transparency indexer: run failed, will retry', { failures, errorMessage: e instanceof Error ? e.message : String(e) });
    }
    setTimeout(tick, nextDelay(failures)).unref();
  };
  void tick();
}

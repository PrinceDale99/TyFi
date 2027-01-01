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

/**
 * Decodes the vault's public events into one clean shape. Used by the indexer
 * (functions/chainEvents.ts) and, when the backend is down, by the browser.
 *
 * functions/chainEventDecode.ts and frontend/src/lib/chainEventDecode.ts are
 * the same file: the two packages are deployed separately and cannot import
 * from each other. A test fails when they differ.
 */
import { StrKey, scValToNative, xdr } from '@stellar/stellar-sdk';

export const CHAIN_EVENT_TYPES = [
  'storm_alert_set',
  'storm_alert_cleared',
  'hold_created',
  'hold_cancelled',
  'hold_released',
  'consensus_reached',
  'payout_claimed',
  'farmer_verified',
] as const;
export type ChainEventType = (typeof CHAIN_EVENT_TYPES)[number];

/** Where a row was read: the RPC, a saved RPC response, Stellar Expert's index, or a transaction that emitted no event. */
export type ChainEventSource = 'rpc' | 'saved_snapshot' | 'stellar_expert' | 'transaction';

export interface ChainEvent {
  /** The RPC event id. Zero-padded, so text order is ledger order. */
  id: string;
  type: ChainEventType;
  ledger: number;
  /** Ledger close time, ISO 8601 UTC. */
  at: string;
  txHash: string;
  region: string | null;
  typhoonId: string | null;
  /** Values of this type only. Times are unix seconds; amounts are stroops as text, so they stay exact. */
  data: {
    expiresAt?: number;
    releaseAt?: number;
    cancelledAt?: number;
    damagePercent?: number;
    farmer?: string;
    farmId?: string;
    amountStroops?: string;
    isVerified?: boolean;
  };
  source: ChainEventSource;
}

/** One item of a getEvents response (base64 XDR). */
export interface RawChainEvent {
  id: string;
  ledger: number;
  ledgerClosedAt: string;
  txHash: string;
  topic: string[];
  value: string;
  inSuccessfulContractCall?: boolean;
}

const fail = (what: string): never => {
  throw new Error(`unexpected ${what}`);
};
const text = (v: unknown, what: string): string => (typeof v === 'string' && v.length > 0 ? v : fail(what));
const address = (v: unknown): string =>
  typeof v === 'string' && (StrKey.isValidEd25519PublicKey(v) || StrKey.isValidContract(v)) ? v : fail('address');
const time = (v: unknown, what: string): number =>
  typeof v === 'bigint' && v > 0n && v < 100_000_000_000n ? Number(v) : fail(what);
const percent = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100 ? v : fail('percentage'));
const tuple = (v: unknown, size: number): unknown[] => (Array.isArray(v) && v.length === size ? v : fail('value'));

const isKnown = (name: unknown): name is ChainEventType => (CHAIN_EVENT_TYPES as readonly unknown[]).includes(name);

/**
 * The decoded event, or null for a vault event the page does not show (deposits,
 * policy sales and so on). Throws when an event of a known type is malformed.
 */
export function decodeChainEvent(raw: RawChainEvent, source: ChainEventSource): ChainEvent | null {
  const topics = raw.topic.map((t) => scValToNative(xdr.ScVal.fromXDR(t, 'base64')) as unknown);
  const type = topics[0];
  if (!isKnown(type) || raw.inSuccessfulContractCall === false) return null;
  const value = scValToNative(xdr.ScVal.fromXDR(raw.value, 'base64')) as unknown;

  if (!/^\d{19}-\d{10}$/.test(raw.id)) fail('id');
  if (!/^[0-9a-f]{64}$/.test(raw.txHash)) fail('transaction hash');
  if (!Number.isSafeInteger(raw.ledger) || raw.ledger <= 0) fail('ledger');
  const closedAt = new Date(raw.ledgerClosedAt);
  if (Number.isNaN(closedAt.getTime())) fail('ledger time');

  const event: ChainEvent = {
    id: raw.id, type, ledger: raw.ledger, at: closedAt.toISOString(), txHash: raw.txHash, region: null, typhoonId: null, data: {}, source,
  };
  const topicCount = (n: number) => {
    if (topics.length !== n) fail('number of topics');
  };
  switch (type) {
    case 'storm_alert_set': {
      topicCount(2);
      const [typhoonId, expiresAt] = tuple(value, 2);
      event.region = text(topics[1], 'region');
      event.typhoonId = text(typhoonId, 'typhoon id');
      event.data = { expiresAt: time(expiresAt, 'expiry') };
      break;
    }
    case 'storm_alert_cleared':
      topicCount(2);
      event.region = text(topics[1], 'region');
      break;
    case 'hold_created':
    case 'hold_released':
    case 'hold_cancelled':
    case 'consensus_reached':
      topicCount(3);
      event.typhoonId = text(topics[1], 'typhoon id');
      event.region = text(topics[2], 'region');
      if (type === 'consensus_reached') event.data = { damagePercent: percent(value) };
      else if (type === 'hold_cancelled') event.data = { cancelledAt: time(value, 'cancel time') };
      else event.data = { releaseAt: time(value, 'release time') };
      break;
    case 'payout_claimed': {
      // No region in this event: it stays null rather than being guessed.
      topicCount(3);
      const [typhoonId, damage, amount] = tuple(value, 3);
      if (typeof amount !== 'bigint' || amount < 0n) fail('amount');
      event.typhoonId = text(typhoonId, 'typhoon id');
      event.data = {
        farmer: address(topics[1]),
        farmId: text(topics[2], 'farm id'),
        damagePercent: percent(damage),
        amountStroops: String(amount),
      };
      break;
    }
    case 'farmer_verified':
      topicCount(2);
      if (typeof value !== 'boolean') fail('value');
      event.data = { farmer: address(topics[1]), isVerified: value as boolean };
      break;
  }
  return event;
}

/** Ledger number inside an RPC event id or paging cursor. */
export const ledgerOfCursor = (cursor: string): number => Number(BigInt(cursor.split('-')[0]) >> 32n);

/** Decodes a page. An event that cannot be decoded is reported and skipped, never fatal. */
export function decodeChainEvents(raws: RawChainEvent[], source: ChainEventSource, onSkip: (id: string, reason: string) => void): ChainEvent[] {
  return raws.flatMap((raw) => {
    try {
      return decodeChainEvent(raw, source) ?? [];
    } catch (e) {
      onSkip(String(raw?.id), e instanceof Error ? e.message : String(e));
      return [];
    }
  });
}

interface RpcEventsPage {
  events: RawChainEvent[];
  cursor: string;
  latestLedger: number;
}

export type RpcCall = <T>(method: string, params?: Record<string, unknown>) => Promise<T>;

export const rpcCaller = (url: string, fetchFn: typeof fetch = fetch, timeoutMs = 20_000): RpcCall =>
  async <T>(method: string, params?: Record<string, unknown>): Promise<T> => {
    const res = await fetchFn(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`${method}: HTTP ${res.status}`);
    const body = await res.json() as { result?: T; error?: { message?: string } };
    if (body.error || body.result === undefined) throw new Error(`${method}: ${body.error?.message ?? 'empty answer'}`);
    return body.result;
  };

/** More than enough for the whole 7 days the RPC keeps (about 13 pages), and a stop for an RPC that never catches up. */
const MAX_PAGES = 60;

/**
 * Reads events page by page until the latest ledger. Each call scans only part
 * of the range, so an empty page is not the end: only the cursor says so.
 * `onPage` runs before the next page is asked for.
 */
export async function readEventPages(
  call: RpcCall,
  contractId: string,
  from: { cursor: string } | { startLedger: number },
  onPage: (page: RpcEventsPage) => Promise<void> | void,
): Promise<void> {
  let start: { cursor?: string; startLedger?: number } = from;
  for (let i = 0; i < MAX_PAGES; i++) {
    const page = await call<RpcEventsPage>('getEvents', {
      ...(start.cursor ? {} : { startLedger: start.startLedger }),
      filters: [{ type: 'contract', contractIds: [contractId] }],
      pagination: { limit: 100, ...(start.cursor ? { cursor: start.cursor } : {}) },
    });
    if (!Array.isArray(page.events) || typeof page.cursor !== 'string') throw new Error('getEvents: unexpected answer');
    await onPage(page);
    if (ledgerOfCursor(page.cursor) >= page.latestLedger) return;
    if (page.cursor === start.cursor) throw new Error('getEvents: the cursor did not move');
    start = { cursor: page.cursor };
  }
  throw new Error('getEvents: too many pages');
}

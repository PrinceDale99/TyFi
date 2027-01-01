/**
 * Data for the public /transparency page. Read-only: nothing here can sign or
 * send, and it does not import the wallet code.
 */
import { Account, Contract, Networks, TransactionBuilder, rpc, scValToNative, xdr } from '@stellar/stellar-sdk';
import { PHILIPPINE_REGIONS } from '../constants';
import { decodeChainEvents, readEventPages, rpcCaller, type ChainEvent } from './chainEventDecode';
import { toConsensusHold, type ConsensusHoldInfo } from './payoutHold';
import { toStormAlert, type StormAlertInfo } from './stormLockout';

/** contracts/deployments/current.json. A test compares them. */
export const VAULT_ID = 'CARODUWJWUBI5UPKQCAVGT7GXKJN65ZDVEOPSYCWPBGC6F5MYQJXCQZR';
const RPC_URL = 'https://soroban-testnet.stellar.org';
const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'https://tyfi-yzbn.onrender.com';
const EXPLORER = 'https://stellar.expert/explorer/testnet';

export const txUrl = (hash: string) => `${EXPLORER}/tx/${hash}`;
export const vaultUrl = `${EXPLORER}/contract/${VAULT_ID}`;
export const shortAddress = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/** "212.5" from "2125000000". Works on the digits, so large amounts stay exact. */
export const formatStroops = (stroops: string): string => {
  const digits = stroops.padStart(8, '0');
  const whole = digits.slice(0, -7).replace(/\B(?=(\d{3})+$)/g, ',');
  const fraction = digits.slice(-7).replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole;
};

// ── Regions ────────────────────────────────────────────────────────────────

/** Same transform the app uses when it writes a region to the vault. */
export const regionSymbol = (name: string) => name.replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 32);
const REGION_NAMES = new Map(PHILIPPINE_REGIONS.map((r) => [regionSymbol(r.name), r.name]));
export const regionName = (symbol: string) => REGION_NAMES.get(symbol) ?? symbol.replace(/_/g, ' ');

/** Every region the app sells cover in, plus any other region that ever had an alert. */
export const regionsToCheck = (events: ChainEvent[]): string[] => [
  ...new Set([...REGION_NAMES.keys(), ...events.filter((e) => e.type === 'storm_alert_set').map((e) => e.region!)]),
];

/** Storm ids the team used for its own testnet runs. None of them was a real typhoon report. */
export const isTestStorm = (id: string | null) => id !== null && /^(SIMULATED|GUARDIAN_TEST|W2[AB]_[0-9a-f]{16}|ODETTE_2026|KRISTINE_2026)$/.test(id);
export const isMonth1 = (e: ChainEvent) => e.at < '2026-12-01';

// ── Loading the history ────────────────────────────────────────────────────

export interface LedgerGap { fromLedger: number; toLedger: number }
export interface BackendEvents {
  events: ChainEvent[];
  savedRecordsOnly: boolean;
  lastLedger: number | null;
  lastUpdatedAt: string | null;
  gaps: LedgerGap[];
  /** True when there are more entries than the page loads. */
  truncated: boolean;
}
export interface RecentEvents { events: ChainEvent[]; fromLedger: number }

const MAX_API_PAGES = 10;

/** Everything the backend has stored. Throws when it does not answer properly. */
export async function fetchBackendEvents(signal?: AbortSignal, fetchFn: typeof fetch = fetch): Promise<BackendEvents> {
  const events: ChainEvent[] = [];
  let first: Omit<BackendEvents, 'events' | 'truncated'> | null = null;
  let before: string | null = null;
  for (let i = 0; i < MAX_API_PAGES; i++) {
    const timeout = AbortSignal.timeout(60_000);
    const res: Response = await fetchFn(`${BACKEND_URL}/api/transparency/events?limit=100${before ? `&before=${before}` : ''}`, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json() as Partial<BackendEvents> & { contractId?: string; nextBefore?: string | null };
    if (!Array.isArray(body.events) || body.contractId !== VAULT_ID) throw new Error('unexpected answer');
    events.push(...body.events);
    first ??= { savedRecordsOnly: body.savedRecordsOnly === true, lastLedger: body.lastLedger ?? null, lastUpdatedAt: body.lastUpdatedAt ?? null, gaps: body.gaps ?? [] };
    before = body.nextBefore ?? null;
    if (!before) break;
  }
  return { ...first!, events, truncated: before !== null };
}

/** The last 7 days, straight from the RPC. */
export async function fetchRecentEvents(): Promise<RecentEvents> {
  const call = rpcCaller(RPC_URL, (...a) => fetch(...a));
  const { oldestLedger } = await call<{ oldestLedger: number }>('getHealth');
  const fromLedger = oldestLedger + 2;
  const events: ChainEvent[] = [];
  await readEventPages(call, VAULT_ID, { startLedger: fromLedger }, (page) => {
    events.push(...decodeChainEvents(page.events, 'rpc', (id, reason) => console.warn(`Skipped event ${id}: ${reason}`)));
  });
  return { events, fromLedger };
}

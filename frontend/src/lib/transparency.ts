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
export const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'https://tyfi-yzbn.onrender.com';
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
/** The team's own test farmers, by transaction (month2/week1.md and month2/week3.md). A hash can never match a real farmer's verification. */
const TEAM_TEST_VERIFICATIONS = new Set([
  '0f884de6b37166ef007bbe0324604da9de3b77bb2349bbb8eaa0df87d5c98276',
  '7b1d03d189ae5dc9519fd16b371591b5e005dda9f08b210a97c79c9174d83bb9',
  'fa264619bd583dbdcb609e37eac0cb73da8ef440b71851e2a51b93b14f3b179e',
  '075ed5ada57c02c0ba1ff294288b45a703e71158ab98e6cb8098d5c468f1b97c',
  'e321ba541523a23390e9331a3baf18d50cd74edc236950890cfbe8de0d4a9174',
  'ace99d04e8a2018b2cc1d5b7000c5f82392fd125685d4be5785628f8464bf982',
]);
export const isTeamTest = (e: ChainEvent) => isTestStorm(e.typhoonId) || (e.type === 'farmer_verified' && TEAM_TEST_VERIFICATIONS.has(e.txHash));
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
/** The saved records that ship with the page (src/data/transparency-seed.json). */
export interface SavedRecords { contractId: string; coveredThroughLedger: number; savedAt: string; events: ChainEvent[] }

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

export interface Timeline {
  /** Newest first. Null until something has been read. */
  events: ChainEvent[] | null;
  /** True once the backend has answered. */
  stored: boolean;
  /** slow: no answer yet after a few seconds. down: it failed; still retrying. */
  backend: 'loading' | 'slow' | 'down' | 'ok';
  /** Neither the backend nor the RPC could be read. */
  failed: boolean;
  savedRecordsOnly: boolean;
  truncated: boolean;
  lastUpdatedAt: string | null;
  gaps: LedgerGap[];
  /** Date of the page's own saved records, while they stand in for the backend. */
  savedUntil: string | null;
  /** True once the last 7 days have been read from the RPC. */
  recentRead: boolean;
}

const merge = (...lists: ChainEvent[][]): ChainEvent[] =>
  [...new Map(lists.flat().map((e) => [e.id, e])).values()].sort((a, b) => (a.id < b.id ? 1 : -1));

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const id = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => { clearTimeout(id); resolve(); }, { once: true });
  });

export interface TimelineDeps {
  backend: (signal: AbortSignal) => Promise<BackendEvents>;
  recent: () => Promise<RecentEvents>;
  /** Shown while the backend has not answered. Ignored when they are from another vault. */
  saved?: SavedRecords;
  now?: () => Date;
  slowMs?: number;
  retryMs?: number;
  refreshMs?: number;
}

/**
 * Keeps the history up to date until `signal` aborts. The free backend can take
 * about 40 seconds to wake, so after `slowMs` recent events come straight from
 * the RPC while the backend is still being asked. The RPC keeps only 7 days, so
 * the page's saved records are shown with them.
 */
export async function followTimeline(
  { backend, recent, saved, now = () => new Date(), slowMs = 8_000, retryMs = 15_000, refreshMs = 60_000 }: TimelineDeps,
  publish: (t: Timeline) => void,
  signal: AbortSignal,
): Promise<void> {
  let stored: BackendEvents | null = null;
  let live: (RecentEvents & { readAt: string }) | null = null;
  let state: Timeline['backend'] = 'loading';
  let recentFailed = false;
  let reading: Promise<void> | null = null;

  const emit = () => {
    if (signal.aborted) return;
    const gaps = [...(stored?.gaps ?? [])];
    const own = !stored && state !== 'loading' && saved?.contractId === VAULT_ID ? saved : null;
    // Saved records end at a fixed ledger; the RPC may start later than that.
    const savedThrough = own?.coveredThroughLedger ?? (stored?.savedRecordsOnly ? stored.lastLedger : null);
    if (savedThrough !== null && live && live.fromLedger > savedThrough + 1) {
      gaps.push({ fromLedger: savedThrough + 1, toLedger: live.fromLedger - 1 });
    }
    const useLive = live && (!stored || stored.savedRecordsOnly || state !== 'ok');
    publish({
      events: stored || live || own ? merge(own?.events ?? [], stored?.events ?? [], live?.events ?? []) : null,
      stored: stored !== null,
      backend: state,
      failed: !stored && !live && !own && state === 'down' && recentFailed,
      savedRecordsOnly: stored?.savedRecordsOnly ?? false,
      truncated: stored?.truncated ?? false,
      lastUpdatedAt: useLive ? live!.readAt : stored?.lastUpdatedAt ?? own?.savedAt ?? null,
      gaps,
      savedUntil: own?.savedAt ?? null,
      recentRead: live !== null,
    });
  };
  const readRecent = () => {
    reading ??= recent()
      .then((r) => { live = { ...r, readAt: now().toISOString() }; recentFailed = false; }, () => { recentFailed = true; })
      .then(() => { reading = null; emit(); });
  };

  emit();
  while (!signal.aborted) {
    const slow = setTimeout(() => {
      if (state === 'loading') state = 'slow';
      readRecent();
      emit();
    }, slowMs);
    try {
      stored = await backend(signal);
      state = 'ok';
      if (stored.savedRecordsOnly) readRecent();
    } catch {
      state = 'down';
      readRecent();
    } finally {
      clearTimeout(slow);
    }
    emit();
    await sleep(state === 'ok' ? refreshMs : retryMs, signal);
  }
}

// ── Current state, read from the vault ─────────────────────────────────────

/** A value that could not be read. Never shown as "none" or zero. */
export const FAILED = 'failed' as const;
export type Read<T> = T | typeof FAILED;

/** Calls a read function of the vault by simulation: no wallet, no fee, nothing sent. */
export async function readVaultWith(method: string, ...args: xdr.ScVal[]): Promise<unknown> {
  const tx = new TransactionBuilder(new Account('GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF', '0'), { fee: '100', networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(VAULT_ID).call(method, ...args))
    .setTimeout(60)
    .build();
  const sim = await new rpc.Server(RPC_URL).simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) throw new Error(`${method} could not be read`);
  return scValToNative(sim.result.retval);
}

const readVault = (method: string, ...symbols: string[]) => readVaultWith(method, ...symbols.map((a) => xdr.ScVal.scvSymbol(a)));

/** Runs `read` for each key, a few at a time. One failure does not hide the others. */
export async function readEach<T>(keys: string[], read: (key: string) => Promise<T>, atOnce = 6): Promise<Record<string, Read<T>>> {
  const out: Record<string, Read<T>> = {};
  const queue = [...keys];
  await Promise.all(Array.from({ length: atOnce }, async () => {
    for (let key = queue.shift(); key !== undefined; key = queue.shift()) {
      out[key] = await read(key).catch(() => FAILED);
    }
  }));
  return out;
}

export type AlertReads = Record<string, Read<StormAlertInfo | null>>;
export const readAlerts = (regions: string[]): Promise<AlertReads> =>
  readEach(regions, async (region) => {
    const native = await readVault('get_storm_alert', region);
    const alert = toStormAlert(native);
    if (native && !alert) throw new Error('unexpected alert');
    return alert;
  });

export const readDisputeWindow = async (): Promise<Read<number>> => {
  const secs = await readVault('get_dispute_window').then(Number, () => NaN);
  return Number.isFinite(secs) && secs > 0 ? secs : FAILED;
};

export interface LiveHold { hold: ConsensusHoldInfo | null; claimable: boolean }
export type HoldReads = Record<string, Read<LiveHold>>;
export const holdKey = (e: ChainEvent) => `${e.typhoonId}|${e.region}`;
export const readHolds = (keys: string[]): Promise<HoldReads> =>
  readEach(keys, async (key) => {
    const args = key.split('|');
    const [hold, claimable] = await Promise.all([readVault('get_consensus_hold', ...args), readVault('is_claimable', ...args)]);
    return { hold: toConsensusHold(hold), claimable: claimable === true };
  });

// ── Entries ────────────────────────────────────────────────────────────────

const seconds = (iso: string) => Date.parse(iso) / 1000;
const oldestFirst = (events: ChainEvent[]) => [...events].sort((a, b) => (a.id < b.id ? -1 : 1));

export interface ActiveAlert { region: string; alert: StormAlertInfo; event: ChainEvent | null }

/** Alerts the vault reports now. An alert also ends without an event, so events alone cannot tell. */
export const activeAlerts = (events: ChainEvent[], reads: AlertReads, nowMs: number): ActiveAlert[] =>
  Object.entries(reads).flatMap(([region, alert]) => {
    if (alert === FAILED || !alert || alert.expiresAt * 1000 <= nowMs) return [];
    const event = events.find((e) => e.type === 'storm_alert_set' && e.region === region && seconds(e.at) === alert.setAt) ?? null;
    return [{ region, alert, event }];
  });

export interface PastAlert {
  event: ChainEvent;
  /** unknown: it should still be active, but the vault could not be read. */
  outcome: 'cleared' | 'replaced' | 'expired' | 'ended' | 'unknown';
  endedBy: ChainEvent | null;
}

/** Every alert that is not active now, newest first. */
export const pastAlerts = (events: ChainEvent[], reads: AlertReads, nowMs: number): PastAlert[] => {
  const active = new Set(activeAlerts(events, reads, nowMs).map((a) => a.event?.id));
  const ordered = oldestFirst(events).filter((e) => e.type === 'storm_alert_set' || e.type === 'storm_alert_cleared');
  return ordered.flatMap((event, i): PastAlert[] => {
    if (event.type !== 'storm_alert_set' || active.has(event.id)) return [];
    const next = ordered.slice(i + 1).find((e) => e.region === event.region);
    if (next && seconds(next.at) < event.data.expiresAt!) return [{ event, outcome: next.type === 'storm_alert_cleared' ? 'cleared' : 'replaced', endedBy: next }];
    if (event.data.expiresAt! * 1000 <= nowMs) return [{ event, outcome: 'expired', endedBy: null }];
    const read = reads[event.region!];
    return [{ event, outcome: read === undefined || read === FAILED ? 'unknown' : 'ended', endedBy: null }];
  }).reverse();
};

export interface HoldEntry {
  event: ChainEvent;
  releaseAt: number;
  /** From the report in the same transaction. */
  damagePercent: number | null;
  /**
   * open: the window ended and nobody announced it. released: someone called
   * finalize_hold. checking: waiting for the vault's answer. unavailable: it
   * could not be read.
   */
  status: 'held' | 'open' | 'released' | 'cancelled' | 'replaced' | 'checking' | 'unavailable';
  /** The transaction that cancelled or released it. */
  endedBy: ChainEvent | null;
}

/**
 * One entry per hold, newest first. The same storm and region can be held again
 * after a cancel, and the vault only remembers the latest, so each hold is
 * matched to the vault's answer by the time it was created.
 */
export const holdEntries = (events: ChainEvent[], reads: HoldReads, nowMs: number): HoldEntry[] => {
  const ordered = oldestFirst(events);
  return ordered.flatMap((event, i): HoldEntry[] => {
    if (event.type !== 'hold_created') return [];
    const releaseAt = event.data.releaseAt!;
    const damagePercent = ordered.find((e) => e.type === 'consensus_reached' && e.txHash === event.txHash)?.data.damagePercent ?? null;
    const entry = (status: HoldEntry['status'], endedBy: ChainEvent | null = null): HoldEntry[] => [{ event, releaseAt, damagePercent, status, endedBy }];

    const later = ordered.slice(i + 1).filter((e) => holdKey(e) === holdKey(event));
    const next = later.findIndex((e) => e.type === 'hold_created');
    const own = next < 0 ? later : later.slice(0, next);
    const cancel = own.find((e) => e.type === 'hold_cancelled');
    if (cancel) return entry('cancelled', cancel);
    const release = own.find((e) => e.type === 'hold_released');
    if (release) return entry('released', release);
    if (next >= 0) return entry('replaced');

    const read = reads[holdKey(event)];
    if (read === undefined) return entry('checking');
    if (read === FAILED || !read.hold) return entry('unavailable');
    if (read.hold.createdAt !== seconds(event.at)) return entry(read.hold.createdAt > seconds(event.at) ? 'replaced' : 'unavailable');
    if (read.hold.cancelled) return entry('cancelled');
    if (read.claimable) return entry('open');
    // The countdown is over but the vault has not said so yet: ask again first.
    return entry(releaseAt * 1000 > nowMs ? 'held' : 'checking');
  }).reverse();
};

/** Holds whose state only the vault can tell. Finished ones never change again. */
export const holdsToRead = (events: ChainEvent[], reads: HoldReads, nowMs: number): string[] => [
  ...new Set(holdEntries(events, reads, nowMs).filter((h) => ['held', 'checking', 'unavailable'].includes(h.status)).map((h) => holdKey(h.event))),
];

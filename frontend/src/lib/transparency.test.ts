import { describe, expect, it, vi } from 'vitest';
import current from '../../../contracts/deployments/current.json';
import seed from '../../../functions/data/transparency-seed.json';
import pageSeed from '../data/transparency-seed.json';
import ceb from '../locales/ceb.json';
import en from '../locales/en.json';
import tl from '../locales/tl.json';
import war from '../locales/war.json';
import type { ChainEvent } from './chainEventDecode';
import {
  FAILED, VAULT_ID, activeAlerts, fetchBackendEvents, followTimeline, formatStroops, holdEntries, holdKey, holdsToRead, isTeamTest, isTestStorm, pastAlerts, readEach,
  regionName, regionSymbol, regionsToCheck, type BackendEvents, type HoldReads, type RecentEvents, type SavedRecords, type Timeline,
} from './transparency';

const SEED = seed.events as ChainEvent[];
const sec = (iso: string) => Date.parse(iso) / 1000;
let n = 0;
const ev = (type: ChainEvent['type'], at: number, over: Partial<ChainEvent> = {}): ChainEvent => ({
  id: `${String(at).padStart(19, '0')}-${String(n++).padStart(10, '0')}`, type, ledger: at, at: new Date(at * 1000).toISOString(), txHash: `tx${n}`.padEnd(64, '0'),
  region: 'Luzon', typhoonId: 'T1', data: {}, source: 'rpc', ...over,
});
const hold = (createdAt: number, over = {}) => ({ hold: { createdAt, releaseAt: createdAt + 600, cancelled: false }, claimable: false, ...over });

describe('holds', () => {
  const created = ev('hold_created', 1000, { data: { releaseAt: 1600 } });
  const key = holdKey(created);
  const status = (events: ChainEvent[], reads: HoldReads, now: number) => holdEntries(events, reads, now * 1000).map((h) => h.status);

  it('is held before the release time, and is never opened by the clock alone', () => {
    const reads = { [key]: hold(1000) };
    expect(status([created], reads, 1599)).toEqual(['held']);
    expect(status([created], reads, 1600)).toEqual(['checking']);
    expect(status([created], reads, 9999)).toEqual(['checking']);
    expect(holdsToRead([created], reads, 1600_000)).toEqual([key]);
  });

  it('opens when the vault says so, with no hold_released event and no link', () => {
    const [h] = holdEntries([created], { [key]: hold(1000, { claimable: true }) }, 1601_000);
    expect(h).toMatchObject({ status: 'open', endedBy: null });
    expect(holdsToRead([created], { [key]: hold(1000, { claimable: true }) }, 1601_000)).toEqual([]);
  });

  it('is released only with the event', () => {
    const released = ev('hold_released', 1700, { data: { releaseAt: 1600 } });
    expect(holdEntries([created, released], {}, 1800_000)[0]).toMatchObject({ status: 'released', endedBy: released });
  });

  it('says so when the vault could not be read', () => {
    expect(status([created], {}, 1100)).toEqual(['checking']);
    expect(status([created], { [key]: FAILED }, 1100)).toEqual(['unavailable']);
    expect(status([created], { [key]: { hold: null, claimable: false } }, 1100)).toEqual(['unavailable']);
  });

  it('keeps a cancelled hold and the new hold for the same storm apart', () => {
    const cancel = ev('hold_cancelled', 1100);
    const again = ev('hold_created', 1200, { data: { releaseAt: 1800 } });
    const entries = holdEntries([again, cancel, created], { [key]: hold(1200) }, 1300_000);
    expect(entries.map((h) => [h.event.id, h.status])).toEqual([[again.id, 'held'], [created.id, 'cancelled']]);
    expect(entries[1].endedBy).toBe(cancel);
    // The vault's answer about an older hold is not used for the newer one.
    expect(holdEntries([again, cancel, created], { [key]: hold(1000, { claimable: true }) }, 1300_000)[0].status).toBe('unavailable');
  });

  it('shows the three Week 2 holds with their own reports', () => {
    const reads = Object.fromEntries(SEED.filter((e) => e.type === 'hold_created').map((e) => [holdKey(e), hold(sec(e.at), { claimable: true })]));
    const rows = holdEntries(SEED, reads, Date.parse('2027-01-01')).map((h) => [h.event.txHash.slice(0, 8), h.damagePercent, h.status, h.endedBy?.txHash.slice(0, 8)]);
    expect(rows).toEqual([['3936076c', 40, 'open', undefined], ['73358902', 100, 'cancelled', '572f0390'], ['c8d6142d', 80, 'open', undefined]]);
  });
});

describe('alerts', () => {
  const set = ev('storm_alert_set', 1000, { data: { expiresAt: 5000 } });
  const alert = { typhoonId: 'T1', setAt: 1000, expiresAt: 5000, setBy: 'G' };
  const outcome = (events: ChainEvent[], reads = {}, now = 2000) => pastAlerts(events, reads, now * 1000).map((a) => a.outcome);

  it('an alert is active only while the vault says so and it has not expired', () => {
    expect(activeAlerts([set], { Luzon: alert }, 2000_000)).toEqual([{ region: 'Luzon', alert, event: set }]);
    expect(activeAlerts([set], { Luzon: alert }, 5000_000)).toEqual([]);
    expect(activeAlerts([set], { Luzon: null }, 2000_000)).toEqual([]);
    expect(activeAlerts([], { Luzon: alert }, 2000_000)[0].event).toBeNull();
    expect(pastAlerts([set], { Luzon: alert }, 2000_000)).toEqual([]);
  });

  it('an alert with no later event ends by expiring', () => {
    expect(outcome([set], { Luzon: null }, 6000)).toEqual(['expired']);
    expect(outcome([set, ev('storm_alert_cleared', 7000)], {}, 8000)).toEqual(['expired']);
  });

  it('tells lifted, replaced and unknown apart', () => {
    expect(outcome([set, ev('storm_alert_cleared', 1500)])).toEqual(['cleared']);
    expect(outcome([set, ev('storm_alert_set', 1500, { data: { expiresAt: 1900 } })])).toEqual(['expired', 'replaced']);
    expect(outcome([set], { Luzon: FAILED })).toEqual(['unknown']);
    expect(outcome([set], { Luzon: null })).toEqual(['ended']);
    expect(outcome([set, ev('storm_alert_cleared', 1500, { region: 'Samar' })], { Luzon: null })).toEqual(['ended']);
  });

  it('checks all 18 regions of the app, and any other region that had an alert', () => {
    const regions = regionsToCheck([set]);
    expect(regions).toHaveLength(19);
    expect(regions).toEqual(expect.arrayContaining(['Eastern_Visayas', 'Bicol_Region', 'Bangsamoro_Autonomous_Region_in_', 'Luzon']));
    expect(regionName(regionSymbol('Bangsamoro Autonomous Region in Muslim Mindanao'))).toBe('Bangsamoro Autonomous Region in Muslim Mindanao');
  });

  it('one region that cannot be read does not hide the others', async () => {
    expect(await readEach(['a', 'b', 'c'], async (k) => { if (k === 'b') throw new Error('rpc'); return null; })).toEqual({ a: null, b: FAILED, c: null });
  });
});

it('amounts stay exact', () => {
  expect(['2125000000', '1', '10000000', '0', '90071992547409931', '12345670000000'].map(formatStroops)).toEqual(['212.5', '0.0000001', '1', '0', '9,007,199,254.7409931', '1,234,567']);
});

it('labels the team’s own test storms only', () => {
  expect(new Set(SEED.filter((e) => e.type === 'hold_created' || e.type === 'storm_alert_set' || e.type === 'payout_claimed').map((e) => isTestStorm(e.typhoonId)))).toEqual(new Set([true]));
  expect(['PAENG', 'ODETTE', null].map(isTestStorm)).toEqual([false, false, false]);
});

it('labels the three Week 1 verifications by transaction, never by farmer', () => {
  const verified = SEED.filter((e) => e.type === 'farmer_verified');
  expect(verified.filter(isTeamTest).map((e) => e.txHash.slice(0, 8))).toEqual(['0f884de6', '7b1d03d1', 'fa264619']);
  // The same farmers verified in any other transaction are not labelled.
  expect(verified.filter((e) => isTeamTest({ ...e, txHash: 'ab'.repeat(32) }))).toEqual([]);
});

it('uses the vault in current.json', () => {
  expect(VAULT_ID).toBe(current.contracts.typhoon_resilience_vault.address);
});

it('every language has the same texts and placeholders', () => {
  const flat = (o: object, p = ''): [string, string][] => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? flat(v, `${p}${k}.`) : [[p + k, v] as [string, string]]));
  const marks = (s: string) => (s.match(/{{\w+}}/g) ?? []).sort().join();
  const english = flat(en);
  for (const other of [tl, ceb, war]) {
    const map = new Map(flat(other));
    expect([...map.keys()]).toEqual(english.map(([k]) => k));
    for (const [k, v] of english) {
      expect(map.get(k)).toBeTruthy();
      expect(marks(map.get(k)!), k).toBe(marks(v));
    }
  }
});

describe('loading', () => {
  const stored = (over: Partial<BackendEvents> = {}): BackendEvents => ({ events: [ev('hold_created', 100)], savedRecordsOnly: false, lastLedger: 100, lastUpdatedAt: '2027-01-01T00:00:00.000Z', gaps: [], truncated: false, ...over });
  const recentEvents: RecentEvents = { events: [ev('hold_created', 900)], fromLedger: 500 };

  /** Runs the loader on a fake clock for `ms` and returns what the page was told. */
  async function follow(backend: (signal: AbortSignal) => Promise<BackendEvents>, recent: () => Promise<RecentEvents>, ms: number, saved?: SavedRecords) {
    vi.useFakeTimers();
    const seen: Timeline[] = [];
    const stop = new AbortController();
    void followTimeline({ backend, recent, saved }, (x) => seen.push(x), stop.signal);
    await vi.advanceTimersByTimeAsync(ms);
    stop.abort();
    vi.useRealTimers();
    return seen;
  }
  const after = (ms: number, v: BackendEvents) => () => new Promise<BackendEvents>((r) => setTimeout(() => r(v), ms));

  it('a quick backend needs no RPC', async () => {
    const recent = vi.fn(async () => recentEvents);
    const seen = await follow(after(500, stored()), recent, 7_000);
    expect(seen[0]).toMatchObject({ events: null, backend: 'loading', failed: false });
    expect(seen.at(-1)).toMatchObject({ backend: 'ok', lastUpdatedAt: '2027-01-01T00:00:00.000Z' });
    expect(recent).not.toHaveBeenCalled();
  });

  it('after 8 seconds recent events are shown while a sleeping backend is still asked', async () => {
    const slow = after(40_000, stored());
    const waiting = await follow(slow, async () => recentEvents, 9_000);
    expect(waiting.at(-1)).toMatchObject({ backend: 'slow', stored: false });
    expect(waiting.at(-1)!.events).toEqual(recentEvents.events);
    const done = await follow(slow, async () => recentEvents, 41_000);
    expect(done.at(-1)).toMatchObject({ backend: 'ok', stored: true });
    expect(done.at(-1)!.events).toHaveLength(2);
  });

  it('falls back to the RPC when the backend is down, and recovers', async () => {
    const backend = vi.fn<() => Promise<BackendEvents>>().mockRejectedValueOnce(new Error('502')).mockResolvedValue(stored());
    const seen = await follow(backend, async () => recentEvents, 16_000);
    expect(seen.find((x) => x.backend === 'down' && x.events)).toMatchObject({ failed: false });
    expect(seen.at(-1)).toMatchObject({ backend: 'ok' });
  });

  it('fails only when both are down, and keeps trying', async () => {
    const no = async () => { throw new Error('down'); };
    const seen = await follow(no, no, 1_000);
    expect(seen.at(-1)).toMatchObject({ failed: true, events: null, lastUpdatedAt: null });
    const recent = vi.fn(no).mockRejectedValueOnce(new Error('down')).mockResolvedValue(recentEvents as never);
    expect((await follow(no, recent as never, 16_000)).at(-1)).toMatchObject({ failed: false, events: recentEvents.events });
  });

  it('saved records are joined with recent events, and ledgers between them are a gap', async () => {
    const seen = await follow(async () => stored({ savedRecordsOnly: true }), async () => recentEvents, 1_000);
    expect(seen.at(-1)!.events).toHaveLength(2);
    expect(seen.at(-1)!.gaps).toEqual([{ fromLedger: 101, toLedger: 499 }]);
  });

  describe('with the page’s own saved records', () => {
    const saved = pageSeed as SavedRecords;
    const through = saved.coveredThroughLedger;
    const nothingOld: RecentEvents = { events: [], fromLedger: through + 1 };
    const no = async () => { throw new Error('down'); };
    const answers: Record<string, () => Response> = {
      '429 with a challenge page': () => new Response('<html>Just a moment...</html>', { status: 429, headers: { 'content-type': 'text/html' } }),
      '429 without a body': () => new Response(null, { status: 429 }),
      '403 challenge': () => new Response('<html>', { status: 403 }),
      'a web page instead of data': () => new Response('<html>', { status: 200 }),
    };

    it('are the same file as the backend’s', () => expect(pageSeed).toEqual(seed));

    it.each(Object.keys(answers))('all show when the backend answers with %s and the RPC has nothing old', async (name) => {
      const last = (await follow((s) => fetchBackendEvents(s, async () => answers[name]()), async () => nothingOld, 1_000, saved)).at(-1)!;
      expect(last).toMatchObject({ backend: 'down', failed: false, savedUntil: saved.savedAt, recentRead: true, gaps: [] });
      expect(last.events!.map((e) => e.id)).toEqual(SEED.map((e) => e.id).sort().reverse());
    });

    it('join recent events without repeating one that is in both', async () => {
      const again: ChainEvent = { ...SEED.at(-1)!, source: 'rpc' };
      const fresh = ev('farmer_verified', 9_000_000_000, { id: '9000000000000000000-0000000001' });
      const last = (await follow(no, async () => ({ events: [again, fresh], fromLedger: through }), 1_000, saved)).at(-1)!;
      expect(last.events).toHaveLength(SEED.length + 1);
      expect(last.events![0]).toBe(fresh);
      expect(last.events!.find((e) => e.id === again.id)!.source).toBe('rpc');
    });

    it('name the ledgers that neither covers', async () => {
      const last = (await follow(no, async () => ({ events: [], fromLedger: through + 50 }), 1_000, saved)).at(-1)!;
      expect(last.gaps).toEqual([{ fromLedger: through + 1, toLedger: through + 49 }]);
    });

    it('show with their own date when the RPC is down too', async () => {
      const last = (await follow(no, no, 1_000, saved)).at(-1)!;
      expect(last).toMatchObject({ failed: false, recentRead: false, lastUpdatedAt: saved.savedAt });
      expect(last.events).toHaveLength(SEED.length);
    });

    it('give way to the backend, and are not used for another vault', async () => {
      const done = (await follow(after(20_000, stored()), async () => nothingOld, 21_000, saved)).at(-1)!;
      expect(done).toMatchObject({ backend: 'ok', savedUntil: null });
      expect(done.events).toHaveLength(1);
      expect((await follow(no, no, 1_000, { ...saved, contractId: 'other' })).at(-1)).toMatchObject({ failed: true, events: null });
    });
  });

  it('follows the backend’s pages and refuses an unexpected answer', async () => {
    const page = (events: ChainEvent[], nextBefore: string | null) => Response.json({ contractId: VAULT_ID, events, nextBefore, gaps: [], lastLedger: 9, savedRecordsOnly: false });
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValueOnce(page([SEED[1]], SEED[1].id)).mockResolvedValueOnce(page([SEED[0]], null));
    expect(await fetchBackendEvents(undefined, fetchFn)).toMatchObject({ events: [SEED[1], SEED[0]], truncated: false, lastLedger: 9 });
    expect(String(fetchFn.mock.calls[1][0])).toContain(`before=${SEED[1].id}`);
    await expect(fetchBackendEvents(undefined, async () => new Response('<html>', { status: 200 }))).rejects.toThrow();
    await expect(fetchBackendEvents(undefined, async () => Response.json({ contractId: 'other', events: [] }))).rejects.toThrow('unexpected answer');
    await expect(fetchBackendEvents(undefined, async () => new Response('', { status: 503 }))).rejects.toThrow('503');
  });
});

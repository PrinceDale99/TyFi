import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { BulletinIo, BulletinStatus, fetchBulletinStatus } from './pagasaBulletin';
import {
  ALERT_TTL_SECS,
  Action,
  ExistingAlert,
  REFRESH_WITHIN_SECS,
  Resolution,
  SIMULATED_TYPHOON_ID,
  VaultIo,
  planActions,
  resolveStatus,
  runStormAlertCycle,
  simulatedResolution,
} from './stormAlerts';

const FIX = path.join(__dirname, 'fixtures', 'pagasa');
const ORACLE = 'GORACLE';
const NOW = 1_700_000_000;

const res = (sets: Record<string, string>, authoritative: boolean): Resolution => ({
  source: 'pagasa',
  sets: new Map(Object.entries(sets)),
  authoritative,
  notes: [],
});
const own = (expiresAt: number, typhoonId = 'ODETTE'): ExistingAlert => ({ typhoonId, expiresAt, setBy: ORACLE });
const plan = (r: Resolution, existing: Record<string, ExistingAlert | null> = {}) =>
  planActions(r, existing, { oracleAddress: ORACLE, nowSec: NOW }).filter((a) => a.type !== 'skip' || existing[a.region]);
const kinds = (actions: Action[]) => actions.map((a) => `${a.type}:${a.region}`).sort();

// --- resolveStatus on real bulletins ----------------------------------------------

async function statusFor(page: string, pdf?: string): Promise<BulletinStatus> {
  const io: BulletinIo = {
    getPage: async () => fs.readFileSync(path.join(FIX, page), 'utf8'),
    getPdfText: async () => {
      const parse = require('pdf-parse/lib/pdf-parse.js') as (b: Buffer) => Promise<{ text: string }>;
      return (await parse(fs.readFileSync(path.join(FIX, pdf!)))).text;
    },
  };
  return fetchBulletinStatus(io);
}

test('no active cyclone is authoritative with nothing to set', async () => {
  const r = resolveStatus(await statusFor('bulletin_page_no_active_2026-12-21.html'));
  assert.equal(r.authoritative, true);
  assert.equal(r.sets.size, 0);
});

test('Odette bulletin 2 sets four regions under ODETTE', async () => {
  const r = resolveStatus(await statusFor('bulletin_page_active_odette_2021-12-16.html', 'bulletin_odette_no02_2021-12-15.pdf'));
  assert.equal(r.authoritative, true);
  assert.deepEqual([...r.sets.keys()].sort(), ['Caraga_Region', 'Central_Visayas', 'Eastern_Visayas', 'Northern_Mindanao']);
  assert.ok([...r.sets.values()].every((id) => id === 'ODETTE'));
});

test('Odette final bulletin lifts everything and is authoritative', async () => {
  const r = resolveStatus(await statusFor('bulletin_page_active_odette_2021-12-16.html', 'bulletin_odette_no29F_2021-12-19.pdf'));
  assert.equal(r.authoritative, true);
  assert.equal(r.sets.size, 0);
});

test('an unreadable page or an indeterminate bulletin is not authoritative', () => {
  assert.equal(resolveStatus({ kind: 'unreadable', reason: 'timeout' }).authoritative, false);
  const r = resolveStatus({
    kind: 'cyclones',
    cyclones: [{ name: 'X', typhoonId: 'X', result: { state: 'indeterminate', reason: 'no section' } }],
  });
  assert.equal(r.authoritative, false);
});

test('one indeterminate cyclone makes the whole run non-authoritative but still sets the readable one', () => {
  const r = resolveStatus({
    kind: 'cyclones',
    cyclones: [
      { name: 'A', typhoonId: 'A', result: { state: 'signals', regions: ['Bicol_Region'] } },
      { name: 'B', typhoonId: 'B', result: { state: 'indeterminate', reason: 'x' } },
    ],
  });
  assert.equal(r.authoritative, false);
  assert.deepEqual([...r.sets.keys()], ['Bicol_Region']);
});

// --- planActions ----------------------------------------------------------------------

test('plan: sets an alert for a signalled region with the standard TTL', () => {
  const actions = plan(res({ Bicol_Region: 'ODETTE' }, true));
  assert.deepEqual(actions, [{ type: 'set', region: 'Bicol_Region', typhoonId: 'ODETTE', expiresAt: NOW + ALERT_TTL_SECS }]);
});

test('plan: skips when an equal or later alert exists', () => {
  const later = plan(res({ Bicol_Region: 'ODETTE' }, true), { Bicol_Region: own(NOW + ALERT_TTL_SECS + 100) });
  const equal = plan(res({ Bicol_Region: 'ODETTE' }, true), { Bicol_Region: own(NOW + REFRESH_WITHIN_SECS) });
  for (const a of [...later, ...equal]) assert.equal(a.type, 'skip');
});

test('plan: refreshes an alert that is about to run out', () => {
  const a = plan(res({ Bicol_Region: 'ODETTE' }, true), { Bicol_Region: own(NOW + REFRESH_WITHIN_SECS - 1) });
  assert.deepEqual(kinds(a), ['set:Bicol_Region']);
});

test('plan: clears our own alert for a region PAGASA no longer lists (authoritative)', () => {
  const a = plan(res({}, true), { Bicol_Region: own(NOW + 3600) });
  assert.deepEqual(a, [{ type: 'clear', region: 'Bicol_Region' }]);
});

test('plan: never clears when the status is not authoritative', () => {
  const a = plan(res({}, false), { Bicol_Region: own(NOW + 3600) });
  assert.deepEqual(kinds(a), ['skip:Bicol_Region']);
});

test('plan: never clears an alert someone else set (guardian, other oracle)', () => {
  const a = plan(res({}, true), { Bicol_Region: { typhoonId: 'G', expiresAt: NOW + 3600, setBy: 'GGUARDIAN' } });
  assert.deepEqual(kinds(a), ['skip:Bicol_Region']);
});

test('plan: a still-listed region is not cleared while others are', () => {
  const a = plan(res({ Bicol_Region: 'ODETTE' }, true), {
    Bicol_Region: own(NOW + 3 * 3600),
    Western_Visayas: own(NOW + 3 * 3600),
  });
  assert.deepEqual(kinds(a), ['clear:Western_Visayas', 'set:Bicol_Region']);
});

test('plan is idempotent: replanning after applying the actions does nothing', () => {
  const r = res({ Bicol_Region: 'ODETTE', Caraga_Region: 'ODETTE' }, true);
  const chain: Record<string, ExistingAlert | null> = { Western_Visayas: own(NOW + 3600) };
  for (const a of planActions(r, chain, { oracleAddress: ORACLE, nowSec: NOW })) {
    if (a.type === 'set') chain[a.region] = own(a.expiresAt, a.typhoonId);
    if (a.type === 'clear') chain[a.region] = null;
  }
  const again = planActions(r, chain, { oracleAddress: ORACLE, nowSec: NOW + 900 });
  assert.deepEqual(again.filter((a) => a.type !== 'skip'), []);
});

// --- simulated mode -----------------------------------------------------------------------

test('simulate: region names are normalised to vault symbols, others untouched', () => {
  const r = simulatedResolution('Eastern Visayas, Caraga_Region');
  assert.deepEqual([...r.sets.entries()], [['Eastern_Visayas', SIMULATED_TYPHOON_ID], ['Caraga_Region', SIMULATED_TYPHOON_ID]]);
  assert.equal(r.authoritative, false);
});

test('simulate: "none" is an authoritative no-cyclone status', () => {
  const r = simulatedResolution('none');
  assert.equal(r.authoritative, true);
  assert.equal(r.sets.size, 0);
});

// --- runStormAlertCycle with a fake vault ----------------------------------------------------

function fakeVault(initial: Record<string, ExistingAlert> = {}) {
  const chain = new Map<string, ExistingAlert>(Object.entries(initial));
  const calls: string[] = [];
  const failOn = new Set<string>();
  const io: VaultIo = {
    readAlert: async (region) => {
      const a = chain.get(region);
      return a && a.expiresAt > NOW ? a : null;
    },
    setAlert: async (region, typhoonId, expiresAt) => {
      calls.push(`set:${region}`);
      if (failOn.has(region)) throw new Error('boom');
      chain.set(region, own(expiresAt, typhoonId));
      return `tx-set-${region}`;
    },
    clearAlert: async (region) => {
      calls.push(`clear:${region}`);
      chain.delete(region);
      return `tx-clear-${region}`;
    },
  };
  return { io, chain, calls, failOn };
}

const base = { oracleAddress: ORACLE, nowSec: () => NOW, windCheck: async () => 42 };

test('run: DRY_RUN logs the intended calls and sends nothing', async () => {
  const v = fakeVault();
  const logs: string[] = [];
  const rep = await runStormAlertCycle({
    ...base, io: v.io, dryRun: true, log: (m) => logs.push(m),
    fetchStatus: async () => ({ kind: 'cyclones', cyclones: [{ name: 'ODETTE', typhoonId: 'ODETTE', result: { state: 'signals', regions: ['Bicol_Region'] } }] }),
  });
  assert.deepEqual(v.calls, []);
  assert.equal(v.chain.size, 0);
  assert.ok(logs.some((l) => l.includes('DRY_RUN would call set_storm_alert(Bicol_Region, ODETTE,')));
  assert.equal(rep.results.filter((r) => r.dryRun).length, 1);
});

test('run: SIMULATE_ALERT sets the region without reading PAGASA', async () => {
  const v = fakeVault();
  const rep = await runStormAlertCycle({
    ...base, io: v.io, simulate: 'Eastern_Visayas',
    fetchStatus: async () => { throw new Error('PAGASA must not be fetched in simulate mode'); },
  });
  assert.deepEqual(v.calls, ['set:Eastern_Visayas']);
  assert.equal(v.chain.get('Eastern_Visayas')!.typhoonId, SIMULATED_TYPHOON_ID);
  assert.equal(rep.source, 'simulated');
});

test('run: SIMULATE_ALERT=none clears alerts this oracle set', async () => {
  const v = fakeVault({ Eastern_Visayas: own(NOW + 3600, SIMULATED_TYPHOON_ID) });
  await runStormAlertCycle({ ...base, io: v.io, simulate: 'none' });
  assert.deepEqual(v.calls, ['clear:Eastern_Visayas']);
  assert.equal(v.chain.size, 0);
});

test('run: a failed fetch NEVER clears an existing alert', async () => {
  const v = fakeVault({ Eastern_Visayas: own(NOW + 3600) });
  await runStormAlertCycle({ ...base, io: v.io, fetchStatus: async () => ({ kind: 'unreadable', reason: 'ETIMEDOUT' }) });
  assert.deepEqual(v.calls, []);
  assert.ok(v.chain.has('Eastern_Visayas'));
});

test('run: an explicit no-active-cyclone page clears our alert', async () => {
  const v = fakeVault({ Eastern_Visayas: own(NOW + 3600) });
  await runStormAlertCycle({ ...base, io: v.io, fetchStatus: async () => ({ kind: 'none' }) });
  assert.deepEqual(v.calls, ['clear:Eastern_Visayas']);
});

test('run: running twice sends transactions only the first time', async () => {
  const v = fakeVault();
  const status = async (): Promise<BulletinStatus> => ({ kind: 'cyclones', cyclones: [{ name: 'ODETTE', typhoonId: 'ODETTE', result: { state: 'signals', regions: ['Bicol_Region'] } }] });
  await runStormAlertCycle({ ...base, io: v.io, fetchStatus: status });
  await runStormAlertCycle({ ...base, io: v.io, fetchStatus: status, nowSec: () => NOW + 900 });
  assert.deepEqual(v.calls, ['set:Bicol_Region']);
});

test('run: one failing transaction does not stop the others and is reported', async () => {
  const v = fakeVault();
  v.failOn.add('Bicol_Region');
  const rep = await runStormAlertCycle({
    ...base, io: v.io,
    fetchStatus: async () => ({ kind: 'cyclones', cyclones: [{ name: 'ODETTE', typhoonId: 'ODETTE', result: { state: 'signals', regions: ['Bicol_Region', 'Caraga_Region'] } }] }),
  });
  assert.ok(v.chain.has('Caraga_Region'));
  assert.equal(rep.results.find((r) => r.action.region === 'Bicol_Region')!.error, 'boom');
});

test('run: Open-Meteo is only a log line and a failure does not block the alert', async () => {
  const v = fakeVault();
  const logs: string[] = [];
  await runStormAlertCycle({
    ...base, io: v.io, log: (m) => logs.push(m), windCheck: async () => null,
    fetchStatus: async () => ({ kind: 'cyclones', cyclones: [{ name: 'ODETTE', typhoonId: 'ODETTE', result: { state: 'signals', regions: ['Bicol_Region'] } }] }),
  });
  assert.ok(v.chain.has('Bicol_Region'));
  assert.ok(logs.some((l) => l.includes('Open-Meteo unavailable')));
});

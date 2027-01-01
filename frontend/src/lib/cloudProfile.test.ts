import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createCloudProfile, forgetCloudSession, mergeProfiles, type CloudStatus } from './cloudProfile';
import type { SavedProfile } from './savedProfile';

const ME = `G${'A'.repeat(55)}`;
const farm = (id: string, more = {}) => ({ id, farmName: id, region: 'Bicol', farmSize: 1, initialInvestment: 1, expectedHarvestValue: 1, totalCropValue: 1, isInsured: false, ...more });
const farmer = (...farms: object[]): SavedProfile => ({ role: 'farmer', farms, claims: [], isVerified: true });
const ids = (p: SavedProfile | null) => (p?.farms ?? []).map((f) => (f as { id: string }).id).sort();

/** The real endpoint's rules: a token, and the revision the change started from. */
function server(saved: SavedProfile | null = null, revision = 0) {
  const s = { saved, revision, tokens: new Set(['t']), down: false, calls: [] as string[], before: null as null | (() => void) };
  const sortKeys = (v: unknown): unknown => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort().map(([k, x]) => [k, sortKeys(x)])) : v);
  const copy = () => ({ profile: sortKeys(s.saved), revision: s.revision }); // Firestore sorts keys
  const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
    const path = url.split('/').pop()!;
    s.calls.push(path);
    s.before?.(); s.before = null;
    if (s.down) throw new TypeError('offline');
    const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    if (!s.tokens.has((init.headers as Record<string, string>).Authorization.slice(7))) return answer(401, { error: 'session' });
    if (path === 'current') return answer(200, copy());
    const body = JSON.parse(init.body as string);
    if (body.revision !== s.revision) return answer(409, { error: 'changed', ...copy() });
    s.saved = { ...s.saved, ...body.profile };
    return answer(200, { revision: ++s.revision });
  });
  return Object.assign(s, { fetchFn: fetchFn as unknown as typeof fetch, answer: () => ({ ...(s.saved ? { profile: s.saved } : { problem: 'none' as const }), session: { token: 't', tokenExpiresAt: 1e15, revision: s.revision } }) });
}
function device(s: ReturnType<typeof server>, start?: SavedProfile) {
  const data: Record<string, string> = {};
  const storage = { getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => { data[k] = v; } };
  const key = `typhoon_vault_testnet_${ME}`;
  const write = (p: SavedProfile) => { data[key] = JSON.stringify(p); };
  if (start) write(start);
  const statuses: CloudStatus[] = []; const merged = vi.fn();
  const open = () => createCloudProfile({ address: ME, network: 'testnet', storage, fetchFn: s.fetchFn, onMerged: merged, onStatus: (x) => statuses.push(x), waitMs: 10, retryMs: 1000 });
  return { data, storage, write, read: () => JSON.parse(data[key]) as SavedProfile, statuses, merged, open, cloud: open() };
}
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

test('asks once, then saves each change by itself', async () => {
  const s = server(); const d = device(s, farmer(farm('a')));
  d.cloud.changed();
  expect(d.statuses).toEqual(['confirm']);
  expect(s.calls).toEqual([]);
  await d.cloud.confirmed(s.answer());
  expect([ids(s.saved), s.revision, d.statuses.at(-1)]).toEqual([['a'], 1, 'saved']);
  d.write(farmer(farm('a'), farm('b')));
  d.cloud.changed(); d.cloud.changed();
  await vi.advanceTimersByTimeAsync(20);
  expect([ids(s.saved), s.calls.length]).toEqual([['a', 'b'], 2]);
  d.cloud.changed();
  await vi.advanceTimersByTimeAsync(20);
  expect(s.calls).toHaveLength(2); // nothing new, so nothing is sent
  expect(d.merged).not.toHaveBeenCalled();
});

test('two devices add farms at the same time, and both end up with both', async () => {
  const s = server(farmer(farm('a')), 3);
  const phone = device(s); const laptop = device(s);
  await phone.cloud.confirmed(s.answer()); await laptop.cloud.confirmed(s.answer());
  expect(ids(phone.read())).toEqual(['a']);
  phone.write(farmer(farm('a'), farm('p'))); await phone.cloud.flush();
  laptop.write(farmer(farm('a'), farm('l'))); await laptop.cloud.flush();
  expect(ids(s.saved)).toEqual(['a', 'l', 'p']);
  expect(ids(laptop.read())).toEqual(['a', 'l', 'p']);
  expect(laptop.merged).toHaveBeenCalled();
  await phone.cloud.refresh();
  expect(ids(phone.read())).toEqual(['a', 'l', 'p']);
  expect(s.revision).toBe(5);
});

test('a farm deleted on one device stays deleted on the other', async () => {
  const s = server(farmer(farm('a'), farm('b')), 1);
  const phone = device(s); const laptop = device(s);
  await phone.cloud.confirmed(s.answer()); await laptop.cloud.confirmed(s.answer());
  phone.write(farmer(farm('a'))); await phone.cloud.flush();
  laptop.write({ ...laptop.read(), profileForm: { farmerName: 'Ana' } }); await laptop.cloud.flush();
  expect([ids(s.saved), ids(laptop.read()), s.saved?.profileForm]).toEqual([['a'], ['a'], { farmerName: 'Ana' }]);
});

test('an empty copy on this device never deletes what is in the cloud', async () => {
  const s = server(farmer(farm('a')), 1); const d = device(s);
  await d.cloud.confirmed(s.answer());
  d.write({ farms: [], claims: [], isVerified: false, hasAgreedToLegal: false });
  d.cloud.changed(); await d.cloud.flush();
  await d.cloud.refresh();
  expect([ids(s.saved), ids(d.read())]).toEqual([['a'], ['a']]);
});

test('an older cloud profile joins what was made on this device since', async () => {
  const s = server({ ...farmer(farm('old')), profileForm: { farmerName: 'Old', region: 'Bicol' } });
  const d = device(s, { ...farmer(farm('new')), profileForm: { farmerName: 'New', region: '' } });
  await d.cloud.confirmed(s.answer());
  expect([ids(s.saved), ids(d.read()), s.saved?.profileForm]).toEqual([['new', 'old'], ['new', 'old'], { farmerName: 'New', region: 'Bicol' }]);
});

test('a change made while saving is not lost', async () => {
  const s = server(); const d = device(s, farmer(farm('a')));
  s.before = () => d.write(farmer(farm('a'), farm('b')));
  await d.cloud.confirmed(s.answer());
  expect([ids(s.saved), ids(d.read())]).toEqual([['a', 'b'], ['a', 'b']]);
});

test('an ended session asks again; being offline tries again by itself', async () => {
  const s = server(); const d = device(s, farmer(farm('a')));
  await d.cloud.confirmed(s.answer());
  s.down = true;
  d.write(farmer()); await d.cloud.flush();
  expect([d.statuses.at(-1), ids(s.saved)]).toEqual(['failed', ['a']]);
  s.down = false;
  await vi.advanceTimersByTimeAsync(1100);
  expect([d.statuses.at(-1), ids(s.saved)]).toEqual(['saved', []]);
  s.tokens.clear();
  d.write(farmer(farm('c'))); await d.cloud.flush();
  expect([d.statuses.at(-1), ids(d.read())]).toEqual(['confirm', ['c']]);
  const calls = s.calls.length;
  await d.cloud.flush(); await d.cloud.refresh();
  expect(s.calls).toHaveLength(calls); // no token, so nothing is sent
});

test('signing out removes the token and keeps the rest', async () => {
  const s = server(); const d = device(s, farmer(farm('a')));
  await d.cloud.confirmed(s.answer());
  forgetCloudSession(ME, 'testnet', d.storage);
  expect(d.data[`typhoon_vault_cloud_testnet_${ME}`]).not.toContain('token');
  d.open().changed();
  expect(d.statuses.at(-1)).toBe('saved'); // all saved, so there is nothing to ask for
});

test('a stopped one sends and reports nothing more', async () => {
  const s = server(); const d = device(s, farmer(farm('a')));
  await d.cloud.confirmed(s.answer());
  d.write(farmer(farm('b'))); d.cloud.changed(); d.cloud.stop();
  const before = d.statuses.length;
  await vi.advanceTimersByTimeAsync(5000);
  expect([s.calls.length, d.statuses.length]).toEqual([1, before]);
});

test('merging: the side that changed wins, and this device when both did', () => {
  const base = { ...farmer(farm('x'), farm('y'), farm('z')), profileForm: { name: 'A', phone: '1', note: 'n' } };
  const mine = { ...farmer(farm('x', { farmSize: 2 }), farm('z', { farmSize: 5 })), profileForm: { name: 'B', phone: '1', note: '' } };
  const theirs = { ...farmer(farm('x', { farmSize: 3 }), farm('y', { farmSize: 9 })), profileForm: { name: 'C', phone: '2', note: 'n' } };
  const m = mergeProfiles(base, mine, theirs);
  expect((m.farms as { id: string; farmSize: number }[]).map((f) => [f.id, f.farmSize])).toEqual([['x', 2], ['y', 9], ['z', 5]]);
  expect(m.profileForm).toEqual({ name: 'B', phone: '2', note: '' });
  expect(mergeProfiles(null, { isVerified: false }, { isVerified: true, role: 'sponsor' })).toMatchObject({ isVerified: true, role: 'sponsor' });
});

test('the same farms in another order settle after one save', async () => {
  const s = server(farmer(farm('a'), farm('b')), 1); const d = device(s, farmer(farm('b'), farm('a'), farm('c')));
  await d.cloud.confirmed(s.answer());
  const order = (p: SavedProfile | null) => (p?.farms as { id: string }[]).map((f) => f.id).join('');
  expect([order(s.saved), order(d.read()), s.revision]).toEqual(['abc', 'abc', 2]);
  await d.cloud.refresh(); await d.cloud.flush();
  expect(s.revision).toBe(2);
});

test('when the app restarts syncing, the new one still tells the app about a change', async () => {
  const s = server(farmer(farm('a'), farm('b')), 1); const d = device(s);
  await d.cloud.confirmed(s.answer());
  s.saved = farmer(farm('a')); s.revision = 2; // deleted on another device
  const old = d.open(); const first = old.refresh(); old.stop();
  d.merged.mockClear();
  const now = d.open(); await Promise.all([first, now.refresh()]);
  expect(ids(d.read())).toEqual(['a']);
  expect(d.merged).toHaveBeenCalledTimes(1);
});

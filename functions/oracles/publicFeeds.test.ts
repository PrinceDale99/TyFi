import test from 'node:test';
import assert from 'node:assert/strict';
import { claimStopMessage, claimStormCheck, CycloneIo, fetchCropPrices, fetchCycloneStatus } from './publicFeeds';

const down = async (): Promise<never> => { throw new Error('source is down'); };
const io = (over: Partial<CycloneIo>): CycloneIo => ({
  bulletin: async () => ({ kind: 'none' }),
  worldwideStorms: async () => [],
  ...over,
});
const active: CycloneIo['bulletin'] = async () => ({
  kind: 'cyclones',
  cyclones: [{ name: 'Odette', typhoonId: 'ODETTE', result: { state: 'signals', regions: [] } }],
});

test('crop prices are read from the price table', async () => {
  const html = '<table><tr><td>Rice</td><td>PHP 45.50</td></tr><tr><td>Corn</td><td>21</td></tr></table>';
  const prices = await fetchCropPrices(async () => html);
  assert.equal(prices.rice, 45.5);
  assert.equal(prices.corn, 21);
});

test('crop prices are null when the source fails', async () => {
  const prices = await fetchCropPrices(down);
  assert.equal(prices.rice, null);
  assert.equal(prices.corn, null);
});

test('only the crop that is missing from the page is null', async () => {
  const prices = await fetchCropPrices(async () => '<table><tr><td>Rice</td><td>45.50</td></tr><tr><td>Corn</td><td>n/a</td></tr></table>');
  assert.equal(prices.rice, 45.5);
  assert.equal(prices.corn, null);
});

test('PAGASA failing is reported as unknown, never as no storm', async () => {
  for (const bulletin of [down, async () => ({ kind: 'unreadable' as const, reason: 'page changed' })]) {
    const s = await fetchCycloneStatus(io({ bulletin }));
    assert.equal(s.status, 'unknown');
    assert.doesNotMatch(`${s.title} ${s.summary}`, /no active|no storm|no severe/i);
    assert.match(s.summary, /pagasa\.dost\.gov\.ph/);
  }
});

test('an empty NASA list does not hide that PAGASA failed', async () => {
  const s = await fetchCycloneStatus({ bulletin: down, worldwideStorms: async () => [] });
  assert.equal(s.status, 'unknown');
});

test('every source failing is still unknown', async () => {
  const s = await fetchCycloneStatus({ bulletin: down, worldwideStorms: down });
  assert.equal(s.status, 'unknown');
  assert.equal(s.worldwideStorms, null);
});

test('PAGASA decides the status when it can be read', async () => {
  assert.equal((await fetchCycloneStatus(io({ worldwideStorms: down }))).status, 'none');
  const s = await fetchCycloneStatus(io({ bulletin: active }));
  assert.equal(s.status, 'active');
  assert.match(s.title, /Odette/);
});

test('a text-message claim goes on only when both sources see a storm', () => {
  const check = (status: 'active' | 'none' | 'unknown', worldwideStorms: number | null) =>
    claimStormCheck({ status, worldwideStorms, signalRegions: ['Bicol_Region'], signalsComplete: true }, 'Bicol Region');
  assert.equal(check('active', 1), 'confirmed');
  assert.equal(check('active', 0), 'unknown');
  assert.equal(check('active', null), 'unknown');
  assert.equal(check('unknown', 3), 'unknown');
  assert.equal(check('none', 3), 'none');
});

test('the claim message does not say there is no storm when the source failed', () => {
  assert.equal(claimStopMessage('confirmed'), null);
  const message = claimStopMessage('unknown')!;
  assert.match(message, /does not mean there is no storm/);
  assert.match(message, /pagasa\.dost\.gov\.ph/);
  assert.match(claimStopMessage('none')!, /PAGASA lists no active/);
});

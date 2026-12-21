import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  BULLETIN_INDEX_URL,
  BulletinIo,
  fetchBulletinStatus,
  matchRegions,
  parseBulletinPage,
  parseTcws,
} from './pagasaBulletin';

const FIX = path.join(__dirname, 'fixtures', 'pagasa');
const html = (name: string) => fs.readFileSync(path.join(FIX, name), 'utf8');
const pdfText = async (name: string): Promise<string> => {
  const pdf = require('pdf-parse/lib/pdf-parse.js') as (b: Buffer) => Promise<{ text: string }>;
  return (await pdf(fs.readFileSync(path.join(FIX, name)))).text;
};

const NO_ACTIVE = 'bulletin_page_no_active_2026-12-21.html';
const ACTIVE = 'bulletin_page_active_odette_2021-12-16.html';
const NO02 = 'bulletin_odette_no02_2021-12-15.pdf';
const NO24 = 'bulletin_odette_no24_2021-12-18.pdf';
const NO29F = 'bulletin_odette_no29F_2021-12-19.pdf';

// --- bulletin page ---------------------------------------------------------

test('page: the live "No Active Tropical Cyclone" page means none', () => {
  assert.deepEqual(parseBulletinPage(html(NO_ACTIVE)), { kind: 'none' });
});

test('page: an active page yields one cyclone with its bulletin PDF', () => {
  assert.deepEqual(parseBulletinPage(html(ACTIVE)), {
    kind: 'active',
    cyclones: [{ name: 'ODETTE', pdfUrl: 'https://pubfiles.pagasa.dost.gov.ph/tamss/weather/bulletin_odette.pdf' }],
  });
});

test('page: unreadable HTML is unreadable, never "none"', () => {
  assert.equal(parseBulletinPage('<html><body>Service Unavailable</body></html>').kind, 'unreadable');
  assert.equal(parseBulletinPage('').kind, 'unreadable');
});

test('page: a PDF link to a non-PAGASA host is ignored', () => {
  const evil = html(ACTIVE).split('https://pubfiles.pagasa.dost.gov.ph').join('https://evil.example.com');
  assert.equal(parseBulletinPage(evil).kind, 'unreadable');
  const http = html(ACTIVE).split('https://pubfiles.pagasa.dost.gov.ph').join('http://pubfiles.pagasa.dost.gov.ph');
  assert.equal(parseBulletinPage(http).kind, 'unreadable');
});

// --- TCWS section of real bulletins ------------------------------------------

test('bulletin 2 (TCWS #1): Visayas, Caraga and Northern Mindanao regions', async () => {
  assert.deepEqual(parseTcws(await pdfText(NO02)), {
    state: 'signals',
    regions: ['Caraga_Region', 'Central_Visayas', 'Eastern_Visayas', 'Northern_Mindanao'],
  });
});

test('bulletin 24 (Palawan only): MIMAROPA, and not the towns Quezon / Rizal / Roxas', async () => {
  // Quezon and Rizal are CALABARZON provinces but Palawan towns here; the page
  // footer also says "Quezon City" (NCR). None of them may leak in.
  assert.deepEqual(parseTcws(await pdfText(NO24)), { state: 'signals', regions: ['MIMAROPA_Region'] });
});

test('bulletin 29F (final): all signals lifted, and rainfall provinces are not read', async () => {
  // Its rainfall section names Metro Manila, Cagayan, Isabela, Rizal, Quezon...
  assert.deepEqual(parseTcws(await pdfText(NO29F)), { state: 'lifted' });
});

test('a bulletin without a TCWS section is indeterminate', () => {
  assert.equal(parseTcws('TROPICAL CYCLONE BULLETIN NO. 1 Location of Center').state, 'indeterminate');
});

test('a TCWS section that names nothing and does not say lifted is indeterminate', () => {
  const r = parseTcws('TROPICAL CYCLONE WIND SIGNALS (TCWS) IN EFFECT ??? HAZARDS AFFECTING LAND AREAS Bicol Region');
  assert.equal(r.state, 'indeterminate');
});

test('a TCWS section without an end marker is indeterminate (could be truncated)', () => {
  assert.equal(parseTcws('TROPICAL CYCLONE WIND SIGNALS (TCWS) IN EFFECT Palawan').state, 'indeterminate');
});

test('"No Tropical Cyclone Wind Signal" counts as lifted', () => {
  const r = parseTcws('TROPICAL CYCLONE WIND SIGNALS (TCWS) IN EFFECT No Tropical Cyclone Wind Signal in effect HAZARDS AFFECTING LAND AREAS');
  assert.deepEqual(r, { state: 'lifted' });
});

// --- area matching -------------------------------------------------------------

test('matchRegions: longest name wins and neighbours do not leak', () => {
  assert.deepEqual(matchRegions('Lanao del Sur'), ['Bangsamoro_Autonomous_Region_in_']);
  assert.deepEqual(matchRegions('Lanao del Norte'), ['Northern_Mindanao']);
  assert.deepEqual(matchRegions('Cotabato City'), ['Bangsamoro_Autonomous_Region_in_']);
  assert.deepEqual(matchRegions('Cotabato'), ['SOCCSKSARGEN']);
  assert.deepEqual(matchRegions('Cagayan de Oro'), ['Northern_Mindanao']);
  assert.deepEqual(matchRegions('Quezon City'), ['National_Capital_Region']);
  assert.deepEqual(matchRegions('Occidental Mindoro'), ['MIMAROPA_Region']);
});

test('matchRegions: whole words only, case-insensitive, bodies of water ignored', () => {
  assert.deepEqual(matchRegions('PALAWAN'), ['MIMAROPA_Region']);
  assert.deepEqual(matchRegions('Cebuano speakers'), []);
  assert.deepEqual(matchRegions('over the Sulu Sea and the Mindoro Strait'), []);
});

test('matchRegions: parenthesised municipalities are ignored, including nested', () => {
  assert.deepEqual(matchRegions('Palawan (Quezon, Rizal (old), Roxas)'), ['MIMAROPA_Region']);
});

test('matchRegions: macro areas in the table header match nothing', () => {
  assert.deepEqual(matchRegions('TCWS No. Luzon Visayas Mindanao'), []);
});

// --- fetching with injected I/O --------------------------------------------------

function io(over: Partial<BulletinIo>): BulletinIo {
  return {
    getPage: async () => {
      throw new Error('unexpected getPage');
    },
    getPdfText: async () => {
      throw new Error('unexpected getPdfText');
    },
    ...over,
  };
}

test('fetch: no active cyclone', async () => {
  assert.deepEqual(await fetchBulletinStatus(io({ getPage: async () => html(NO_ACTIVE) })), { kind: 'none' });
});

test('fetch: active cyclone with signals', async () => {
  const requested: string[] = [];
  const status = await fetchBulletinStatus(
    io({
      getPage: async (url) => {
        requested.push(url);
        return html(ACTIVE);
      },
      getPdfText: async (url) => {
        requested.push(url);
        return pdfText(NO02);
      },
    }),
  );
  assert.deepEqual(requested, [BULLETIN_INDEX_URL, 'https://pubfiles.pagasa.dost.gov.ph/tamss/weather/bulletin_odette.pdf']);
  assert.equal(status.kind, 'cyclones');
  if (status.kind !== 'cyclones') return;
  assert.equal(status.cyclones[0].typhoonId, 'ODETTE');
  assert.equal(status.cyclones[0].result.state, 'signals');
});

test('fetch: page request failure is unreadable, not "none"', async () => {
  const status = await fetchBulletinStatus(io({ getPage: async () => { throw new Error('ETIMEDOUT'); } }));
  assert.equal(status.kind, 'unreadable');
});

test('fetch: PDF failure leaves that cyclone indeterminate', async () => {
  const status = await fetchBulletinStatus(
    io({ getPage: async () => html(ACTIVE), getPdfText: async () => { throw new Error('404'); } }),
  );
  assert.equal(status.kind, 'cyclones');
  if (status.kind === 'cyclones') assert.equal(status.cyclones[0].result.state, 'indeterminate');
});

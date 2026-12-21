import axios from 'axios';
import * as cheerio from 'cheerio';
import { toSymbol } from '../zk/request';
import { PH_REGIONS } from './phRegions';

/**
 * PAGASA tropical cyclone bulletin reader.
 *
 * What PAGASA publishes (verified against the live site and archived pages,
 * see oracles/fixtures/pagasa/README.md):
 *  - https://www.pagasa.dost.gov.ph/tropical-cyclone-bulletin-iframe is plain
 *    HTML. With nothing active it says "No Active Tropical Cyclone within the
 *    Philippine Area of Responsibility". Otherwise it has one tab per cyclone,
 *    each embedding the bulletin PDF.
 *  - The Tropical Cyclone Wind Signals (TCWS) section of that PDF lists the
 *    areas under a signal. Areas not listed are lifted.
 *
 * The functions that parse are pure; only fetchBulletinStatus does I/O.
 * Anything this reader cannot understand is reported as unreadable or
 * indeterminate, never as "no signals": callers must not clear alerts on it.
 */

export const BULLETIN_INDEX_URL = 'https://www.pagasa.dost.gov.ph/tropical-cyclone-bulletin-iframe';

export type BulletinPage =
  | { kind: 'none' }
  | { kind: 'active'; cyclones: { name: string; pdfUrl: string }[] }
  | { kind: 'unreadable'; reason: string };

export type TcwsResult =
  | { state: 'signals'; regions: string[] }
  | { state: 'lifted' }
  | { state: 'indeterminate'; reason: string };

export interface CycloneBulletin {
  name: string;
  /** Soroban Symbol for the cyclone, e.g. ODETTE. */
  typhoonId: string;
  result: TcwsResult;
}

export type BulletinStatus =
  | { kind: 'none' }
  | { kind: 'cyclones'; cyclones: CycloneBulletin[] }
  | { kind: 'unreadable'; reason: string };

// ---------------------------------------------------------------------------
// Bulletin page (HTML)
// ---------------------------------------------------------------------------

/** The PDF link comes from remote HTML, so only follow PAGASA https hosts. */
function isPagasaUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && (u.hostname === 'pagasa.dost.gov.ph' || u.hostname.endsWith('.pagasa.dost.gov.ph'));
  } catch {
    return false;
  }
}

export function parseBulletinPage(html: string): BulletinPage {
  const $ = cheerio.load(html);
  const text = $('body').text().replace(/\s+/g, ' ');
  if (/no active tropical cyclone/i.test(text)) return { kind: 'none' };

  const cyclones: { name: string; pdfUrl: string }[] = [];
  $('.tab-pane[id^="tcwb-"]').each((_, pane) => {
    const id = $(pane).attr('id') ?? '';
    const name = $(`a[href="#${id}"]`).first().text().trim();
    const src = $(pane).find('iframe[src$=".pdf"]').first().attr('src')?.trim();
    if (name && src && isPagasaUrl(src)) cyclones.push({ name, pdfUrl: src });
  });
  if (cyclones.length === 0) return { kind: 'unreadable', reason: 'no cyclone tabs with a PAGASA bulletin PDF found' };
  return { kind: 'active', cyclones };
}

// ---------------------------------------------------------------------------
// Bulletin text (PDF)
// ---------------------------------------------------------------------------

const TCWS_START = /TROPICAL CYCLONE WIND SIGNALS \(TCWS\) IN EFFECT/i;
const TCWS_END = /HAZARDS AFFECTING LAND AREAS/i;

// Page headers and footers repeat inside the TCWS section when the table
// crosses a page. The footer address contains "Quezon City", which is NCR.
const BOILERPLATE: RegExp[] = [
  /Page \d+ of \d+/gi,
  /Republic of the Philippines.*?Weather Division/gi,
  /Prepared by:.*?bagong\.pagasa\.dost\.gov\.ph/gi,
  /TROPICAL CYCLONE BULLETIN NO\.?\s*\S+/gi,
  /Issued at [^,]+,\s*\d{1,2} \w+ \d{4}/gi,
  /Valid for broadcast until the next bulletin at [^.]*?(?:today|tomorrow)/gi,
];

const LIFTED = /(?:all )?(?:tropical cyclone )?wind signals?(?: hoisted)?(?: are| is)?(?: now| hereby)? lifted|no (?:tropical cyclone )?wind signals?/i;

/** Words that make a province name a body of water: "Sulu Sea", "Mindoro Strait". */
const WATER_SUFFIX = /^\s*(?:sea|strait|channel|passage|gulf|bay)\b/i;

interface AreaEntry {
  area: string;
  symbol: string;
}

const AREAS: AreaEntry[] = PH_REGIONS.flatMap((r) => r.areas.map((area) => ({ area: area.toLowerCase(), symbol: r.symbol })))
  // Longest first, so "Cotabato City" is read before "Cotabato".
  .sort((a, b) => b.area.length - a.area.length);

const isLetter = (ch: string | undefined) => ch !== undefined && /[a-z]/i.test(ch);

/** Vault region symbols for every region named in `text`. Pure. */
export function matchRegions(text: string): string[] {
  // Municipality lists in parentheses: Quezon, Rizal and Roxas are Palawan towns.
  let stripped = text;
  for (let prev = ''; prev !== stripped; ) {
    prev = stripped;
    stripped = stripped.replace(/\([^()]*\)/g, ' ');
  }
  const lower = stripped.toLowerCase();
  const consumed = new Array<boolean>(lower.length).fill(false);
  const found = new Set<string>();

  for (const { area, symbol } of AREAS) {
    let from = 0;
    for (;;) {
      const at = lower.indexOf(area, from);
      if (at === -1) break;
      from = at + 1;
      const end = at + area.length;
      if (isLetter(lower[at - 1]) || isLetter(lower[end])) continue;
      if (WATER_SUFFIX.test(lower.slice(end))) continue;
      if (consumed.slice(at, end).some(Boolean)) continue;
      consumed.fill(true, at, end);
      found.add(symbol);
    }
  }
  return [...found].sort();
}

/** Reads the TCWS section of a bulletin's extracted text. Pure. */
export function parseTcws(rawText: string): TcwsResult {
  let text = rawText.replace(/[“”]/g, '"').replace(/\s+/g, ' ');
  const start = text.search(TCWS_START);
  if (start === -1) return { state: 'indeterminate', reason: 'TCWS section not found' };
  text = text.slice(start);
  const end = text.search(TCWS_END);
  if (end === -1) return { state: 'indeterminate', reason: 'end of TCWS section not found' };
  let section = text.slice(0, end).replace(TCWS_START, ' ');
  for (const re of BOILERPLATE) section = section.replace(re, ' ');

  const regions = matchRegions(section);
  if (regions.length > 0) return { state: 'signals', regions };
  if (LIFTED.test(section)) return { state: 'lifted' };
  return { state: 'indeterminate', reason: 'TCWS section names no known area and does not say signals are lifted' };
}

// ---------------------------------------------------------------------------
// Fetching (the only I/O)
// ---------------------------------------------------------------------------

const USER_AGENT = 'Mozilla/5.0 (compatible; storm-alert-oracle/1.0)';

export interface BulletinIo {
  getPage(url: string): Promise<string>;
  getPdfText(url: string): Promise<string>;
}

export const defaultBulletinIo: BulletinIo = {
  async getPage(url) {
    const res = await axios.get<string>(url, {
      timeout: 10_000,
      responseType: 'text',
      maxContentLength: 2_000_000,
      headers: { 'User-Agent': USER_AGENT },
    });
    return res.data;
  },
  async getPdfText(url) {
    const res = await axios.get<ArrayBuffer>(url, {
      timeout: 15_000,
      responseType: 'arraybuffer',
      maxContentLength: 5_000_000,
      headers: { 'User-Agent': USER_AGENT },
    });
    // The lib/ entry avoids pdf-parse's index.js, which reads a test file when run directly.
    const pdf = require('pdf-parse/lib/pdf-parse.js') as (b: Buffer) => Promise<{ text: string }>;
    return (await pdf(Buffer.from(res.data))).text;
  },
};

/**
 * One bulletin run: the index page, then one PDF per active cyclone.
 * Never throws; failures come back as unreadable / indeterminate.
 */
export async function fetchBulletinStatus(io: BulletinIo = defaultBulletinIo): Promise<BulletinStatus> {
  let page: BulletinPage;
  try {
    page = parseBulletinPage(await io.getPage(BULLETIN_INDEX_URL));
  } catch (err: any) {
    return { kind: 'unreadable', reason: `bulletin page fetch failed: ${err?.message ?? err}` };
  }
  if (page.kind === 'none') return { kind: 'none' };
  if (page.kind === 'unreadable') return page;

  const cyclones: CycloneBulletin[] = [];
  for (const c of page.cyclones) {
    const typhoonId = toSymbol(c.name).toUpperCase();
    let result: TcwsResult;
    try {
      result = parseTcws(await io.getPdfText(c.pdfUrl));
    } catch (err: any) {
      result = { state: 'indeterminate', reason: `bulletin PDF failed: ${err?.message ?? err}` };
    }
    cyclones.push({ name: c.name, typhoonId, result });
  }
  return { kind: 'cyclones', cyclones };
}

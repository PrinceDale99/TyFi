import axios from 'axios';
import * as cheerio from 'cheerio';
import { toSymbol } from '../zk/request';
import { BulletinStatus, fetchBulletinStatus } from './pagasaBulletin';
import { PH_REGION_SYMBOLS } from './phRegions';
import { resolveStatus } from './stormAlerts';

/**
 * Data the app shows to farmers: crop prices and storm status.
 * A source that fails is reported as missing (null / 'unknown'). It is never
 * replaced by a made-up number, and never read as "there is no storm".
 */

export const PAGASA_URL = 'https://bagong.pagasa.dost.gov.ph/';
const CROP_PRICES_URL = 'https://www.da.gov.ph/price-monitoring/';
const EONET_URL = 'https://eonet.gsfc.nasa.gov/api/v3/events?category=severeStorms&status=open';

// ---------------------------------------------------------------------------
// Crop prices
// ---------------------------------------------------------------------------

export interface CropPrices {
  /** PHP per kg, or null when the source gave no usable price. */
  rice: number | null;
  corn: number | null;
  date: string;
}

function readPrice(text: string): number | null {
  const match = text.replace(/,/g, '').match(/\d+(\.\d+)?/);
  const price = match ? Number(match[0]) : 0;
  return price > 0 && price < 1000 ? price : null;
}

export function parseCropPrices(html: string): Pick<CropPrices, 'rice' | 'corn'> {
  const $ = cheerio.load(html);
  const priceOf = (crop: string) => readPrice($(`td:contains("${crop}")`).first().next().text());
  return { rice: priceOf('Rice'), corn: priceOf('Corn') };
}

export async function fetchCropPrices(
  getPage: () => Promise<string> = async () => (await axios.get<string>(CROP_PRICES_URL, { timeout: 8000 })).data,
): Promise<CropPrices> {
  const date = new Date().toISOString();
  try {
    return { ...parseCropPrices(await getPage()), date };
  } catch {
    return { rice: null, corn: null, date };
  }
}

// ---------------------------------------------------------------------------
// Storm status
// ---------------------------------------------------------------------------

export interface CycloneStatus {
  /** Decided by PAGASA only. 'unknown' means the bulletin could not be read. */
  status: 'active' | 'none' | 'unknown';
  title: string;
  summary: string;
  source: string;
  date: string;
  url: string;
  /** Open severe storms NASA EONET lists worldwide, or null when it could not be read. */
  worldwideStorms: number | null;
  /** Vault region symbols PAGASA lists under a wind signal. */
  signalRegions: string[];
  /** False when part of the bulletin could not be read, so a missing region proves nothing. */
  signalsComplete: boolean;
}

export interface CycloneIo {
  bulletin(): Promise<BulletinStatus>;
  /** Titles of the storms NASA EONET lists as open. */
  worldwideStorms(): Promise<string[]>;
}

const defaultCycloneIo: CycloneIo = {
  bulletin: () => fetchBulletinStatus(),
  async worldwideStorms() {
    const key = process.env.NASA_API_KEY;
    const res = await axios.get(key ? `${EONET_URL}&api_key=${key}` : EONET_URL, { timeout: 8000 });
    if (!Array.isArray(res.data?.events)) throw new Error('EONET answer has no event list');
    return res.data.events.map((e: { title?: string }) => String(e.title ?? 'Unnamed storm'));
  },
};

export async function fetchCycloneStatus(io: CycloneIo = defaultCycloneIo): Promise<CycloneStatus> {
  const [bulletinResult, stormsResult] = await Promise.allSettled([io.bulletin(), io.worldwideStorms()]);
  const bulletin: BulletinStatus = bulletinResult.status === 'fulfilled'
    ? bulletinResult.value
    : { kind: 'unreadable', reason: String(bulletinResult.reason) };
  const storms = stormsResult.status === 'fulfilled' ? stormsResult.value : null;

  const signals = resolveStatus(bulletin);

  let status: CycloneStatus['status'];
  let title: string;
  let summary: string;
  if (bulletin.kind === 'cyclones' && bulletin.cyclones.length > 0) {
    const names = bulletin.cyclones.map(c => c.name).join(', ');
    status = 'active';
    title = `PAGASA tropical cyclone bulletin: ${names}`;
    summary = `PAGASA has an active tropical cyclone bulletin for ${names}. Read the full bulletin at ${PAGASA_URL}`;
  } else if (bulletin.kind === 'none') {
    status = 'none';
    title = 'No active tropical cyclone bulletin';
    summary = 'PAGASA lists no active tropical cyclone bulletin right now.';
  } else {
    status = 'unknown';
    title = 'Storm information unavailable';
    summary = `We could not read the PAGASA bulletin, so we do not know if there is a storm. Check ${PAGASA_URL}`;
  }
  if (storms && storms.length > 0) {
    summary += ` NASA EONET lists open severe storms worldwide: ${storms.slice(0, 5).join(', ')}.`;
  }

  return {
    status,
    title,
    summary,
    source: storms ? 'PAGASA & NASA EONET' : 'PAGASA',
    date: new Date().toISOString(),
    url: PAGASA_URL,
    worldwideStorms: storms ? storms.length : null,
    signalRegions: [...signals.sets.keys()],
    signalsComplete: signals.authoritative,
  };
}

export type ClaimCheck = 'confirmed' | 'none' | 'unknown' | 'outside' | 'no-region';

/**
 * Whether a text-message claim may go on. It needs a PAGASA bulletin, a storm
 * that NASA also lists, and a PAGASA wind signal over the farmer's registered
 * region. Anything less stops the claim, and nothing is paid.
 */
export function claimStormCheck(
  s: Pick<CycloneStatus, 'status' | 'worldwideStorms' | 'signalRegions' | 'signalsComplete'>,
  registeredRegion: unknown,
): ClaimCheck {
  if (s.status === 'none') return 'none';
  if (s.status !== 'active' || !((s.worldwideStorms ?? 0) > 0)) return 'unknown';
  const region = typeof registeredRegion === 'string' ? toSymbol(registeredRegion.trim()) : '';
  if (!PH_REGION_SYMBOLS.includes(region)) return 'no-region';
  if (s.signalRegions.includes(region)) return 'confirmed';
  return s.signalsComplete ? 'outside' : 'unknown';
}

/** The text message for a claim that cannot go on, or null when it can. */
export function claimStopMessage(check: ClaimCheck): string | null {
  switch (check) {
    case 'confirmed':
      return null;
    case 'none':
      return 'CLAIM NOT STARTED: PAGASA lists no active tropical cyclone bulletin right now, so we cannot process a claim.';
    case 'outside':
      return `CLAIM NOT STARTED: PAGASA lists no wind signal over your registered region right now. Check ${PAGASA_URL}`;
    case 'no-region':
      return 'CLAIM NOT STARTED: Your registration has no valid region. Please update your farmer profile in the TyFi app.';
    default:
      return `CLAIM NOT STARTED: We cannot confirm the storm information right now. This does not mean there is no storm. Check PAGASA at ${PAGASA_URL} and try again later.`;
  }
}

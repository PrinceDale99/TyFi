/** Crop prices and storm status for the dashboard. A failed source stays unknown. */

export const PAGASA_URL = 'https://bagong.pagasa.dost.gov.ph/';

export interface CropPrices {
  rice: number | null;
  corn: number | null;
}

export interface StormStatus {
  status: 'active' | 'none' | 'unknown';
  title: string;
  summary: string;
  date: string | null;
}

export const NO_PRICES: CropPrices = { rice: null, corn: null };

export const STORM_UNKNOWN: StormStatus = {
  status: 'unknown',
  title: 'Storm information unavailable',
  summary: 'We could not read the PAGASA bulletin, so we do not know if there is a storm. Check the PAGASA website.',
  date: null,
};

type GetJson = (path: string) => Promise<any>;

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:3001';

const getFromBackend: GetJson = async path => {
  const res = await fetch(`${BACKEND_URL}${path}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};

const price = (value: unknown): number | null => (typeof value === 'number' && value > 0 ? value : null);

export async function loadCropPrices(getJson: GetJson = getFromBackend): Promise<CropPrices> {
  try {
    const { data } = await getJson('/api/market-prices');
    return { rice: price(data?.rice), corn: price(data?.corn) };
  } catch {
    return NO_PRICES;
  }
}

export async function loadStormStatus(getJson: GetJson = getFromBackend): Promise<StormStatus> {
  try {
    const { data } = await getJson('/api/pagasa-weather');
    // An answer without a clear status is not proof that there is no storm.
    if (data?.status !== 'active' && data?.status !== 'none') return STORM_UNKNOWN;
    return { status: data.status, title: String(data.title), summary: String(data.summary), date: data.date ?? null };
  } catch {
    return STORM_UNKNOWN;
  }
}

export const formatCropPrice = (value: number | null): string =>
  value === null ? 'Unavailable' : `₱${value.toFixed(2)}`;

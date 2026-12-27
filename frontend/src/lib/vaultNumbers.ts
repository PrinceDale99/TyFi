/** Text for vault amounts read from the chain. A failed read is null and shows as "Unavailable". */

export const UNAVAILABLE = 'Unavailable';

export const formatVaultXlm = (xlm: number | null, digits = 2): string =>
  xlm === null ? UNAVAILABLE : `${xlm.toLocaleString(undefined, { maximumFractionDigits: digits })} XLM`;

/** Pool money compared with the cover it has promised, e.g. 200% means twice as much. */
export const reserveRatioText = (pool: number | null, cover: number | null): string => {
  if (pool === null || cover === null) return UNAVAILABLE;
  return cover > 0 ? `${Math.round((pool / cover) * 100).toLocaleString()}%` : 'No active cover';
};

/** A stake as a share of the pool, or "Unavailable" when the pool could not be read. */
export const poolShareText = (stake: number, pool: number | null): string => {
  if (pool === null) return UNAVAILABLE;
  return pool > 0 ? `${((stake / pool) * 100).toFixed(1)}%` : '0%';
};

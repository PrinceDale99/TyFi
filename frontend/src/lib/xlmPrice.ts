/** Text for an XLM amount in another currency. Without a live price it says so, instead of using an old or fixed one. */

/** A price older than this is no longer shown. */
export const PRICE_MAX_AGE_MS = 15 * 60_000;

export const readPrice = (value: unknown): number | null => {
  const n = Number(value);
  return value != null && Number.isFinite(n) && n > 0 ? n : null;
};

export const isPriceFresh = (readAt: number, now = Date.now()): boolean => now - readAt <= PRICE_MAX_AGE_MS;

export const formatXlmValue = (xlm: number, price: number | null, symbol: string): string => {
  if (price === null) return `${symbol} price unavailable`;
  const value = xlm * price;
  return `${symbol}${value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

import { describe, expect, it } from 'vitest';
import { formatVaultXlm, poolShareText, reserveRatioText } from './vaultNumbers';
import { formatXlmValue, isPriceFresh, PRICE_MAX_AGE_MS, readPrice } from './xlmPrice';

describe('vault numbers', () => {
  it('says unavailable when the vault could not be read', () => {
    expect(formatVaultXlm(null)).toBe('Unavailable');
    expect(reserveRatioText(null, 100)).toBe('Unavailable');
    expect(reserveRatioText(100, null)).toBe('Unavailable');
    expect(poolShareText(10, null)).toBe('Unavailable');
  });

  it('works out the ratio and the share from the real amounts', () => {
    expect(formatVaultXlm(0)).toBe('0 XLM');
    expect(reserveRatioText(300, 100)).toBe('300%');
    expect(reserveRatioText(300, 0)).toBe('No active cover');
    expect(poolShareText(25, 100)).toBe('25.0%');
    expect(poolShareText(0, 0)).toBe('0%');
  });
});

describe('XLM price', () => {
  it('says the price is unavailable instead of using a fixed one', () => {
    expect(formatXlmValue(100, null, '₱')).toBe('₱ price unavailable');
    expect(formatXlmValue(100, 7.5, '₱')).toBe('₱750.00');
  });

  it('does not accept a missing or broken price', () => {
    for (const value of [undefined, null, '', 'abc', 0, -1, NaN]) expect(readPrice(value)).toBeNull();
    expect(readPrice('7.46')).toBe(7.46);
  });

  it('stops using a price that is too old', () => {
    expect(isPriceFresh(1000, 1000 + PRICE_MAX_AGE_MS)).toBe(true);
    expect(isPriceFresh(1000, 1001 + PRICE_MAX_AGE_MS)).toBe(false);
  });
});

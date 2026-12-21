import { describe, expect, it } from 'vitest';
import { STROOPS_PER_XLM, xlmToStroops } from './stroops';

describe('xlmToStroops', () => {
  it('uses 7 decimals', () => {
    expect(STROOPS_PER_XLM).toBe(10_000_000);
    expect(xlmToStroops(1)).toBe(10_000_000);
    expect(xlmToStroops(20)).toBe(200_000_000); // the 20 XLM premium used in week 4
  });

  it.each([
    [3622.4999, 36_224_999_000],
    [3622.4999999999995, 36_225_000_000], // the value that crashed Add Farm: 3150 * 1.15
    [100 * 1.15, 1_150_000_000], //          114.99999999999999
    [200 * 1.15, 2_300_000_000], //          229.99999999999997
    [400 * 1.15, 4_600_000_000], //          459.99999999999994
    [0.1 + 0.2, 3_000_000], //               0.30000000000000004
    [1150, 11_500_000_000],
    [0.0000001, 1], //                       one stroop
  ])('%s XLM -> %s stroops, a whole number BigInt accepts', (xlm, expected) => {
    const stroops = xlmToStroops(xlm);
    expect(stroops).toBe(expected);
    expect(Number.isInteger(stroops)).toBe(true);
    expect(() => BigInt(stroops)).not.toThrow();
  });

  it('shows the crash this fixes: BigInt rejects the raw XLM value', () => {
    expect(() => BigInt(3150 * 1.15)).toThrow();
    expect(() => BigInt(xlmToStroops(3150 * 1.15))).not.toThrow();
  });

  it('rounds half a stroop up, and sub-half-stroop amounts below one stroop are rejected', () => {
    expect(xlmToStroops(0.00000015)).toBe(2);
    expect(() => xlmToStroops(0.00000004)).toThrow(RangeError);
  });

  it.each([0, -1, NaN, Infinity, -Infinity])('rejects %s instead of sending a bad premium', (bad) => {
    expect(() => xlmToStroops(bad)).toThrow(RangeError);
  });

  it('rejects amounts too large to be exact', () => {
    expect(() => xlmToStroops(1e12)).toThrow(RangeError);
  });
});

import { describe, expect, it } from 'vitest';
import { PremiumError, checkBalance, expectedWalletCharge, insufficientBalanceMessage, splitPremiumStroops } from './premium';

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);

describe('splitPremiumStroops', () => {
  it('sends one farm the whole plan price in stroops (173 XLM, not 173 stroops)', () => {
    expect(splitPremiumStroops(173, [3150])).toEqual([1_730_000_000]);
  });

  it('splits across farms in proportion to harvest value and adds up exactly', () => {
    const shares = splitPremiumStroops(346, [3150, 3150]);
    expect(shares).toEqual([1_730_000_000, 1_730_000_000]);
    expect(sum(shares)).toBe(3_460_000_000);
  });

  it('puts the rounding remainder on the last farm so the total never drifts', () => {
    const shares = splitPremiumStroops(10, [1, 1, 1]); // 100,000,000 stroops / 3
    expect(shares).toEqual([33_333_333, 33_333_333, 33_333_334]);
    expect(sum(shares)).toBe(100_000_000);
  });

  it.each([
    [173, [3150, 220, 1000]],
    [87, [1, 2, 3, 4]],
    [43.5, [5, 5]],
    [12, [220, 3150]],
  ])('always totals the plan price: %s XLM over %j', (xlm, weights) => {
    const shares = splitPremiumStroops(xlm, weights);
    expect(sum(shares)).toBe(Math.round(xlm * 1e7));
    shares.forEach((s) => expect(Number.isInteger(s) && s > 0).toBe(true));
  });

  it('splits equally when harvest values are missing or zero', () => {
    expect(splitPremiumStroops(10, [0, 0])).toEqual([50_000_000, 50_000_000]);
    expect(splitPremiumStroops(10, [NaN, -5])).toEqual([50_000_000, 50_000_000]);
  });

  it('refuses a plan that rounds to nothing instead of sending a zero premium', () => {
    expect(() => splitPremiumStroops(0, [100])).toThrow(PremiumError);
    expect(() => splitPremiumStroops(0, [100])).toThrow(/nothing to activate/);
  });

  it('refuses when a farm would get a zero share, and when there are no farms', () => {
    expect(() => splitPremiumStroops(0.0000001, [1, 1])).toThrow(/too small/);
    expect(() => splitPremiumStroops(10, [])).toThrow(PremiumError);
  });
});

describe('expectedWalletCharge', () => {
  it('is half on testnet (the vault subsidy) and everything on mainnet', () => {
    expect(expectedWalletCharge(173, 'testnet')).toBe(86.5);
    expect(expectedWalletCharge(173, 'mainnet')).toBe(173);
  });

  it('rounds the odd stroop towards the farmer, as the contract does (premium - premium/2)', () => {
    expect(expectedWalletCharge(0.0000001, 'testnet')).toBe(0.0000001); // 1 - floor(1/2) = 1 stroop
    expect(expectedWalletCharge(0.0000003, 'testnet')).toBe(0.0000002); // 3 - 1 = 2 stroops
  });
});

describe('checkBalance', () => {
  it('blocks the default farm for a new wallet that only got 5 XLM of welcome funding', () => {
    const c = checkBalance({ premiumXlm: 173, balanceXlm: 5, network: 'testnet', reserveXlm: 0 });
    expect(c).toEqual({ ok: false, requiredXlm: 86.5, shortfallXlm: 81.5 });
  });

  it('lets a 100 XLM welcome balance buy the default farm, but not the two-farm full plan', () => {
    expect(checkBalance({ premiumXlm: 173, balanceXlm: 100, network: 'testnet' }).ok).toBe(true);
    expect(checkBalance({ premiumXlm: 346, balanceXlm: 100, network: 'testnet' }).ok).toBe(false);
  });

  it('accepts an exact balance and rejects one stroop less', () => {
    expect(checkBalance({ premiumXlm: 12, balanceXlm: 6, network: 'testnet' }).ok).toBe(true);
    expect(checkBalance({ premiumXlm: 12, balanceXlm: 5.9999999, network: 'testnet' })).toMatchObject({ ok: false, shortfallXlm: 0.0000001 });
  });

  it('keeps the account reserve for classic accounts', () => {
    expect(checkBalance({ premiumXlm: 12, balanceXlm: 6, network: 'testnet', reserveXlm: 1.5 })).toMatchObject({ ok: false, shortfallXlm: 1.5 });
  });

  it('never blocks on an unknown balance (demo wallet, offline, failed fetch)', () => {
    expect(checkBalance({ premiumXlm: 173, balanceXlm: null, network: 'testnet' }).ok).toBe(true);
    expect(checkBalance({ premiumXlm: 173, balanceXlm: NaN, network: 'testnet' }).ok).toBe(true);
  });

  it('explains the shortfall in plain language', () => {
    const c = checkBalance({ premiumXlm: 173, balanceXlm: 5, network: 'testnet' });
    expect(insufficientBalanceMessage(c, 5, 'testnet')).toBe(
      'Your wallet has 5 XLM but this plan needs about 86.5 XLM (testnet pays half of the premium). Add 81.5 more XLM, pick a smaller plan, or list your farm on the marketplace.',
    );
    expect(insufficientBalanceMessage(c, 5, 'mainnet')).not.toMatch(/testnet pays half/);
  });
});

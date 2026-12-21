import { STROOPS_PER_XLM, xlmToStroops } from './stroops';

/** Thrown when a plan cannot be turned into a valid on-chain premium. The message is safe to show. */
export class PremiumError extends Error {}

/**
 * Splits one plan price (whole or fractional XLM) across farms, in whole
 * stroops, in proportion to `weights` (each farm's expected harvest value).
 * The shares always add up to exactly the plan price: the rounding remainder
 * goes to the last farm. Equal split when the weights are all zero.
 */
export const splitPremiumStroops = (totalXlm: number, weights: number[]): number[] => {
  if (weights.length === 0) throw new PremiumError('There is no farm to insure.');
  let total: number;
  try {
    total = xlmToStroops(totalXlm);
  } catch {
    throw new PremiumError('The premium for this plan rounds to 0 XLM, so there is nothing to activate.');
  }
  const safe = weights.map((w) => (Number.isFinite(w) && w > 0 ? w : 0));
  const sum = safe.reduce((a, b) => a + b, 0);
  const w = sum > 0 ? safe : safe.map(() => 1);
  const wSum = sum > 0 ? sum : w.length;

  const shares: number[] = [];
  let assigned = 0;
  for (let i = 0; i < w.length - 1; i++) {
    const share = Math.floor((total * w[i]) / wSum);
    shares.push(share);
    assigned += share;
  }
  shares.push(total - assigned);
  if (shares.some((s) => s <= 0)) throw new PremiumError('This plan is too small to split across your farms. Try fewer farms or the full-payment plan.');
  return shares;
};

/**
 * What the wallet will actually pay for a premium, in XLM. On testnet the vault
 * subsidises half (premium / 2, integer stroops, while its subsidy pool lasts);
 * on mainnet the farmer pays all of it. Deliberately the lowest realistic
 * charge, so the guard never blocks someone who could have paid.
 */
export const expectedWalletCharge = (premiumXlm: number, network: 'testnet' | 'mainnet'): number => {
  const stroops = xlmToStroops(premiumXlm);
  const paid = network === 'testnet' ? stroops - Math.floor(stroops / 2) : stroops;
  return paid / STROOPS_PER_XLM;
};

export interface BalanceCheck {
  ok: boolean;
  requiredXlm: number;
  shortfallXlm: number;
}

/**
 * Can the wallet cover the plan? `balanceXlm` null means "unknown" (demo wallet,
 * offline, fetch failed): never block on a guess. `reserveXlm` is what must stay
 * in the account (classic accounts keep a base reserve; smart wallets keep none).
 */
export const checkBalance = (opts: { premiumXlm: number; balanceXlm: number | null; network: 'testnet' | 'mainnet'; reserveXlm?: number }): BalanceCheck => {
  const requiredXlm = expectedWalletCharge(opts.premiumXlm, opts.network);
  if (opts.balanceXlm === null || !Number.isFinite(opts.balanceXlm)) return { ok: true, requiredXlm, shortfallXlm: 0 };
  const available = opts.balanceXlm - (opts.reserveXlm ?? 0);
  const shortfallXlm = Math.max(0, Math.round((requiredXlm - available) * STROOPS_PER_XLM) / STROOPS_PER_XLM);
  return { ok: shortfallXlm === 0, requiredXlm, shortfallXlm };
};

const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });

/** One-line explanation for the pay button. */
export const insufficientBalanceMessage = (c: BalanceCheck, balanceXlm: number, network: 'testnet' | 'mainnet'): string =>
  `Your wallet has ${fmt(balanceXlm)} XLM but this plan needs about ${fmt(c.requiredXlm)} XLM${network === 'testnet' ? ' (testnet pays half of the premium)' : ''}. ` +
  `Add ${fmt(c.shortfallXlm)} more XLM, pick a smaller plan, or list your farm on the marketplace.`;

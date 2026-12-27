/**
 * Which payout figure to show: the vault's own whenever it is known, the app's
 * weather estimate only as a labelled fallback. Pure, so it is unit-tested.
 */
export interface VaultPayout {
  xlm: number;
  /** Share of the policy's cover, or null when the cover is unknown. */
  percent: number | null;
}

export interface ShownAmount {
  xlm: number;
  percent: number | null;
  /** True when this is the app's estimate, not a figure from the vault. */
  estimated: boolean;
}

const STROOPS_PER_XLM = 1e7;

/** Decodes what a simulated `claim_payout` returned; null when that is not an amount. */
export const toVaultPayout = (returned: unknown, coverStroops: unknown): VaultPayout | null => {
  if (typeof returned !== 'bigint') return null;
  const cover = typeof coverStroops === 'bigint' && coverStroops > 0n ? Number(coverStroops) : null;
  return {
    xlm: Number(returned) / STROOPS_PER_XLM,
    percent: cover === null ? null : Math.round((Number(returned) / cover) * 1000) / 10,
  };
};

/** The amount on the claim button. */
export const payoutToShow = (vault: VaultPayout | null | undefined, estimate: VaultPayout): ShownAmount =>
  vault ? { ...vault, estimated: false } : { ...estimate, estimated: true };

/** The amount on a finished claim. `claimedXlm` is only stored when the vault gave it. */
export const claimedToShow = (claimedXlm: number | undefined, estimateXlm: number): ShownAmount =>
  claimedXlm ? { xlm: claimedXlm, percent: null, estimated: false } : { xlm: estimateXlm, percent: null, estimated: true };

export const formatXlm = (xlm: number): string => xlm.toLocaleString('en-US', { maximumFractionDigits: 7 });

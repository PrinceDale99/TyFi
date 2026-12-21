/** Stellar amounts have 7 decimal places: 1 XLM = 10,000,000 stroops. */
export const STROOPS_PER_XLM = 10_000_000;

/**
 * Converts an XLM amount to whole stroops, the unit the vault's `subscribe`
 * takes for `premium` (an i128). Rounds to the nearest stroop, so floating
 * point noise such as 3622.4999999999995 or 114.99999999999999 cannot reach
 * `BigInt(...)`, which throws on non-integers.
 */
export const xlmToStroops = (xlm: number): number => {
  if (!Number.isFinite(xlm) || xlm <= 0) {
    throw new RangeError(`Cannot convert ${xlm} XLM to stroops: amount must be a positive number`);
  }
  const stroops = Math.round(xlm * STROOPS_PER_XLM);
  if (!Number.isSafeInteger(stroops) || stroops <= 0) {
    throw new RangeError(`${xlm} XLM is out of range for a stroop amount`);
  }
  return stroops;
};

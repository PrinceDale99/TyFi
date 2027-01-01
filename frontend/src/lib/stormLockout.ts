/**
 * Pure helpers for the approaching-storm lock-out and the policy waiting
 * period. No network or React in here, so they are unit-tested directly.
 */

export interface StormAlertInfo {
  typhoonId: string;
  setAt: number;
  /** Unix seconds. The vault already hides expired alerts. */
  expiresAt: number;
  setBy: string;
}

/** Vault contract errors the app explains in plain language (contracts/typhoon_resilience_vault Error enum). */
export const VAULT_ERROR_NOT_VERIFIED = 4;
export const VAULT_ERROR_COVERAGE_CAP = 15;
export const VAULT_ERROR_REGION_LOCKED_OUT = 18;
export const VAULT_ERROR_POLICY_IN_WAITING_PERIOD = 19;
export const VAULT_ERROR_PAYOUT_HELD = 22;
export const VAULT_ERROR_PAYOUT_CANCELLED = 23;

export const lockoutMessage = (region: string): string =>
  `Cover is paused in ${region.replace(/_/g, ' ')} while a typhoon is approaching`;

export const WAITING_PERIOD_MESSAGE =
  'This storm was reported before this policy’s cover started, so it is not covered. Cover only counts for storms reported after the waiting period ends.';

/**
 * Turns a vault error surfaced as "Error(Contract, #N)" into a readable
 * message, or null when it is not one the app explains. `region` personalises
 * the lock-out message.
 */
export const describeVaultError = (error: unknown, region?: string): string | null => {
  const text = String((error as { message?: unknown })?.message ?? error ?? '');
  const match = text.match(/Error\(Contract, #(\d+)\)/);
  if (!match) return null;
  switch (Number(match[1])) {
    case VAULT_ERROR_NOT_VERIFIED:
      return 'Your farm is waiting for co-op verification';
    case VAULT_ERROR_COVERAGE_CAP:
      return 'The pool cannot take on this much cover right now. Try a smaller amount, or come back once the pool has grown.';
    case VAULT_ERROR_REGION_LOCKED_OUT:
      return region ? lockoutMessage(region) : 'Cover is paused in this region while a typhoon is approaching';
    case VAULT_ERROR_POLICY_IN_WAITING_PERIOD:
      return WAITING_PERIOD_MESSAGE;
    case VAULT_ERROR_PAYOUT_HELD:
      return 'This payout is still under review. You can claim it once the review period ends.';
    case VAULT_ERROR_PAYOUT_CANCELLED:
      return 'This storm report was cancelled by the co-op guardians';
    default:
      return null;
  }
};

/** The co-op has not verified this farmer, so the vault refuses cover. */
export const isNotVerifiedError = (error: unknown): boolean =>
  String((error as { message?: unknown })?.message ?? error ?? '').includes(`Error(Contract, #${VAULT_ERROR_NOT_VERIFIED})`);

/** Decodes the vault's StormAlert struct (scValToNative output); null for None or anything unexpected. */
export const toStormAlert = (native: unknown): StormAlertInfo | null => {
  if (!native || typeof native !== 'object') return null;
  const a = native as Record<string, unknown>;
  const expiresAt = Number(a.expires_at);
  if (!Number.isFinite(expiresAt) || expiresAt <= 0) return null;
  return {
    typhoonId: String(a.typhoon_id ?? ''),
    setAt: Number(a.set_at) || 0,
    expiresAt,
    setBy: String(a.set_by ?? ''),
  };
};

const MANILA = 'Asia/Manila';

/** "Dec 22, 2026, 5:35 PM PHT" for a unix-seconds timestamp, always in Philippine time. */
export const formatManila = (unixSeconds: number): string =>
  `${new Intl.DateTimeFormat('en-PH', { timeZone: MANILA, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(unixSeconds * 1000))} PHT`;

/**
 * The line shown on a policy card. Policies bought before the waiting period
 * existed have no on-chain start time (null) and show nothing; so does any
 * value that is not a real timestamp, so the card can never print "Invalid Date".
 */
export const coverageStartLine = (activeFromSec: number | null | undefined, nowMs: number): string | null => {
  if (activeFromSec === null || activeFromSec === undefined) return null;
  if (!Number.isFinite(activeFromSec) || activeFromSec <= 0) return null;
  const when = formatManila(activeFromSec);
  return activeFromSec * 1000 > nowMs ? `Coverage starts ${when}` : `Coverage active since ${when}`;
};

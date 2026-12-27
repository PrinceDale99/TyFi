/**
 * Pure helpers for the payout dispute window (vault circuit breaker). No
 * network or React in here, so they are unit-tested directly.
 */
import { describeVaultError, formatManila, WAITING_PERIOD_MESSAGE } from './stormLockout';

export interface ConsensusHoldInfo {
  /** Unix seconds when claims open. Fixed when consensus is reached. */
  releaseAt: number;
  /** Unix seconds when consensus was reached. */
  createdAt: number;
  cancelled: boolean;
}

/** What the vault says about one storm in one region. */
export interface ConsensusStatus {
  consensusReached: boolean;
  /** `is_claimable`: open for claims in this region. Says nothing about one farmer's policy. */
  claimable: boolean;
  /** null when the consensus has no hold (reached before holds existed). */
  hold: ConsensusHoldInfo | null;
}

export type PayoutPhase = 'no-consensus' | 'held' | 'cancelled' | 'open';

/**
 * The state to show. `claimable` comes from the chain and wins: the local
 * clock only drives the countdown and never opens a claim on its own.
 */
export const payoutPhase = (s: ConsensusStatus): PayoutPhase => {
  if (s.claimable) return 'open';
  if (!s.consensusReached) return 'no-consensus';
  return s.hold?.cancelled ? 'cancelled' : 'held';
};

/** Decodes the vault's ConsensusHold struct (scValToNative output); null for None or anything unexpected. */
export const toConsensusHold = (native: unknown): ConsensusHoldInfo | null => {
  if (!native || typeof native !== 'object') return null;
  const h = native as Record<string, unknown>;
  const releaseAt = Number(h.release_at);
  if (!Number.isFinite(releaseAt) || releaseAt <= 0) return null;
  return { releaseAt, createdAt: Number(h.created_at), cancelled: h.cancelled === true };
};

/**
 * Why a held storm will never pay this policy, or null. Same comparison as
 * `claim_payout`, made early so the farmer is not shown a countdown to a
 * claim that will be refused. `activeFrom` is null for Month 1 policies.
 */
export const heldRefusal = (hold: ConsensusHoldInfo, activeFrom: number | null): string | null =>
  activeFrom !== null && hold.createdAt < activeFrom ? WAITING_PERIOD_MESSAGE : null;

/** The reason when the vault itself refused a simulated claim; null for any other failure (network, RPC). */
export const claimRefusal = (error: unknown): string | null => {
  const text = String((error as { message?: unknown })?.message ?? error ?? '');
  if (!/Error\(Contract, #\d+\)/.test(text)) return null;
  return describeVaultError(error) ?? 'The vault would refuse this claim right now';
};

/** True when a simulation failed because the deployed vault lacks the function (not upgraded yet). */
export const isMissingFunctionError = (error: unknown): boolean =>
  /Error\(WasmVm, MissingValue\)/.test(String((error as { message?: unknown })?.message ?? error ?? ''));

export const HOLD_CANCELLED_MESSAGE = 'This storm report was cancelled by the co-op guardians';
export const heldMessage = (releaseAtSec: number): string => `Payout under review until ${formatManila(releaseAtSec)}`;

/** "1d 02h 03m", "2h 03m 04s" or "9m 05s" until `releaseAtSec`; null once it has passed. */
export const formatCountdown = (releaseAtSec: number, nowMs: number): string | null => {
  const left = Math.ceil(releaseAtSec - nowMs / 1000);
  if (!Number.isFinite(left) || left <= 0) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  const d = Math.floor(left / 86_400);
  const h = Math.floor(left / 3_600) % 24;
  const m = Math.floor(left / 60) % 60;
  if (d > 0) return `${d}d ${pad(h)}h ${pad(m)}m`;
  if (h > 0) return `${h}h ${pad(m)}m ${pad(left % 60)}s`;
  return `${m}m ${pad(left % 60)}s`;
};

/** Limits the DAO and the vault put on the payout hold (UpdateDisputeWindow), in seconds: 1 minute to 7 days. */
export const HOLD_MIN_SECONDS = 60;
export const HOLD_MAX_SECONDS = 604_800;
export type HoldUnit = 'minutes' | 'hours';
export const HOLD_UNIT_SECONDS: Record<HoldUnit, number> = { minutes: 60, hours: 3_600 };

/** Seconds for a whole number of minutes or hours, or null when it is not whole or outside the limits. */
export const holdSeconds = (value: string, unit: HoldUnit): number | null => {
  if (!/^\d+$/.test(value.trim())) return null;
  const seconds = Number(value) * HOLD_UNIT_SECONDS[unit];
  return seconds >= HOLD_MIN_SECONDS && seconds <= HOLD_MAX_SECONDS ? seconds : null;
};

/** "15 minutes", "1 hour 30 minutes", "7 days" */
export const formatHoldTime = (seconds: number): string => {
  const parts = ([['day', Math.floor(seconds / 86_400)], ['hour', Math.floor(seconds / 3_600) % 24], ['minute', Math.floor(seconds / 60) % 60], ['second', seconds % 60]] as const)
    .filter(([, n]) => n > 0)
    .map(([unit, n]) => `${n} ${unit}${n === 1 ? '' : 's'}`);
  return parts.join(' ') || '0 seconds';
};

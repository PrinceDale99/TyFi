/**
 * Pure helpers for the DAO's vote lock: voting moves the voter's LP shares into
 * the DAO until voting ends. No network or React in here, so they are
 * unit-tested directly.
 */

export const STROOPS_PER_SHARE = 10_000_000;
/** Average ledger time. Unlock dates are estimates: the chain counts ledgers. */
const SECONDS_PER_LEDGER = 5;
/** MAX_VOTING_LEDGERS in the DAO contract, ~30 days. */
export const DAO_MAX_VOTING_LEDGERS = 518_400;

/** What the DAO holds for one wallet. */
export interface VoteLock {
  /** Locked LP shares, in stroops. 0 when nothing is locked. */
  shares: number;
  /** The shares can be taken back after this ledger. */
  unlockLedger: number;
}

export const NO_LOCK: VoteLock = { shares: 0, unlockLedger: 0 };

/** Decodes get_locked_shares (Option<LockedShares>); no lock for None. */
export const toVoteLock = (native: unknown): VoteLock => {
  const lock = native as { shares?: bigint | number; unlock_ledger?: bigint | number } | null | undefined;
  return lock ? { shares: Number(lock.shares ?? 0), unlockLedger: Number(lock.unlock_ledger ?? 0) } : NO_LOCK;
};

/** Same comparison as withdraw_locked_shares: voting is still open on the unlock ledger itself. */
export const canUnlock = (lock: VoteLock, currentLedger: number): boolean =>
  lock.shares > 0 && currentLedger > lock.unlockLedger;

/** The ledger a vote on a proposal would lock shares until. Never earlier than an existing lock. */
export const unlockLedgerAfterVote = (lock: VoteLock, deadlineLedger: number): number =>
  Math.max(lock.unlockLedger, deadlineLedger);

/** Estimated time of a ledger, in milliseconds. */
export const ledgerTime = (ledger: number, currentLedger: number, nowMs: number): number =>
  nowMs + (ledger - currentLedger) * SECONDS_PER_LEDGER * 1000;

export const formatUnlockTime = (ms: number): string =>
  new Date(ms).toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

export const formatShares = (stroops: number): string =>
  (stroops / STROOPS_PER_SHARE).toLocaleString(undefined, { maximumFractionDigits: 2 });

/**
 * Decodes the vault's public events into one clean shape. Used by the indexer
 * (functions/chainEvents.ts) and, when the backend is down, by the browser.
 *
 * functions/chainEventDecode.ts and frontend/src/lib/chainEventDecode.ts are
 * the same file: the two packages are deployed separately and cannot import
 * from each other. A test fails when they differ.
 */
import { StrKey, scValToNative, xdr } from '@stellar/stellar-sdk';

export const CHAIN_EVENT_TYPES = [
  'storm_alert_set',
  'storm_alert_cleared',
  'hold_created',
  'hold_cancelled',
  'hold_released',
  'consensus_reached',
  'payout_claimed',
  'farmer_verified',
] as const;
export type ChainEventType = (typeof CHAIN_EVENT_TYPES)[number];

/** Where a row was read: the RPC, a saved RPC response, Stellar Expert's index, or a transaction that emitted no event. */
export type ChainEventSource = 'rpc' | 'saved_snapshot' | 'stellar_expert' | 'transaction';

export interface ChainEvent {
  /** The RPC event id. Zero-padded, so text order is ledger order. */
  id: string;
  type: ChainEventType;
  ledger: number;
  /** Ledger close time, ISO 8601 UTC. */
  at: string;
  txHash: string;
  region: string | null;
  typhoonId: string | null;
  /** Values of this type only. Times are unix seconds; amounts are stroops as text, so they stay exact. */
  data: {
    expiresAt?: number;
    releaseAt?: number;
    cancelledAt?: number;
    damagePercent?: number;
    farmer?: string;
    farmId?: string;
    amountStroops?: string;
    isVerified?: boolean;
  };
  source: ChainEventSource;
}

/** One item of a getEvents response (base64 XDR). */
export interface RawChainEvent {
  id: string;
  ledger: number;
  ledgerClosedAt: string;
  txHash: string;
  topic: string[];
  value: string;
  inSuccessfulContractCall?: boolean;
}

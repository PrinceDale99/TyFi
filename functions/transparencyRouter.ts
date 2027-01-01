/**
 * GET /api/transparency/events: the vault's public events, newest first.
 * Public chain data only. Nothing here reads Firebase or a user table.
 *
 *   type    comma-separated event types (default: all)
 *   limit   1 to 100 (default 50; more than 100 gives 100)
 *   before  an event id; returns older events
 */
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { CHAIN_EVENT_TYPES, ChainEvent, ChainEventType } from './chainEventDecode';
import { EventQuery, EventStore, MemoryEventStore, TransparencySeed, VAULT_ID, getEventStore, seedFor } from './chainEvents';
import { logEvent } from './logger';

export const MAX_PAGE_SIZE = 100;
const DEFAULT_PAGE_SIZE = 50;

/** Names every field that leaves the server, so a new column is never published by accident. */
const toPublic = (e: ChainEvent): ChainEvent => {
  const d = e.data;
  return {
    id: e.id, type: e.type, ledger: e.ledger, at: e.at, txHash: e.txHash, region: e.region, typhoonId: e.typhoonId, source: e.source,
    data: {
      expiresAt: d.expiresAt, releaseAt: d.releaseAt, cancelledAt: d.cancelledAt, damagePercent: d.damagePercent,
      farmer: d.farmer, farmId: d.farmId, amountStroops: d.amountStroops, isVerified: d.isVerified,
    },
  };
};

/** The query, or a message saying which parameter is wrong. */
export function parseQuery(q: Record<string, unknown>): EventQuery | string {
  const query: EventQuery = { limit: DEFAULT_PAGE_SIZE };
  if (q.type !== undefined) {
    const types = typeof q.type === 'string' ? q.type.split(',') : [];
    if (!types.length || !types.every((t) => (CHAIN_EVENT_TYPES as readonly string[]).includes(t))) return `type must be one or more of: ${CHAIN_EVENT_TYPES.join(', ')}`;
    query.types = types as ChainEventType[];
  }
  if (q.limit !== undefined) {
    if (typeof q.limit !== 'string' || !/^[1-9]\d{0,5}$/.test(q.limit)) return 'limit must be a whole number from 1';
    query.limit = Math.min(Number(q.limit), MAX_PAGE_SIZE);
  }
  if (q.before !== undefined) {
    if (typeof q.before !== 'string' || !/^\d{19}-(\d{10}|tx)$/.test(q.before)) return 'before must be an event id';
    query.before = q.before;
  }
  return query;
}

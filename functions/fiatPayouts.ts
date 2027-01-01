import type { RequestHandler } from 'express';

/**
 * Cash payouts are off unless ENABLE_FIAT_PAYOUTS is exactly "true". Do not turn
 * them on yet: these paths have no login, no region or policy check, and replace
 * missing details with made-up ones (month2/week3.md, "Proposed separate fix").
 */
export const fiatPayoutsEnabled = () => process.env.ENABLE_FIAT_PAYOUTS === 'true';

export const FIAT_PAYOUTS_OFF = 'Cash payouts are turned off';

/** Answers 503 before the route reads or saves anything. */
export const requireFiatPayouts: RequestHandler = (_req, res, next) => {
  if (!fiatPayoutsEnabled()) {
    res.status(503).json({ error: FIAT_PAYOUTS_OFF });
    return;
  }
  next();
};

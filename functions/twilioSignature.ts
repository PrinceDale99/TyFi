import { createHmac, timingSafeEqual } from 'crypto';

/**
 * Accepts a text-message webhook only when Twilio signed it with our auth token.
 * https://www.twilio.com/docs/usage/security#validating-requests
 */

/** Twilio's signature: HMAC-SHA1 over the full URL plus every form field, sorted by name. */
export function twilioSignature(authToken: string, url: string, fields: Record<string, unknown>): string {
  const data = Object.keys(fields).sort().reduce((text, key) => text + key + String(fields[key]), url);
  return createHmac('sha1', authToken).update(data, 'utf8').digest('base64');
}

export function isFromTwilio(authToken: string, url: string, fields: Record<string, unknown>, signature: unknown): boolean {
  if (typeof signature !== 'string') return false;
  const expected = Buffer.from(twilioSignature(authToken, url, fields));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** Express middleware. Without an auth token nothing can be checked, so every message is refused. */
export function requireTwilioSignature(req: any, res: any, next: () => void) {
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  if (!authToken) return res.status(503).json({ error: 'Text messages are not set up on this server' });
  // Must be the address entered in Twilio. Set TWILIO_WEBHOOK_URL if a proxy changes it.
  const url = process.env.TWILIO_WEBHOOK_URL || `${req.protocol}://${req.get('host')}${req.originalUrl}`;
  if (!isFromTwilio(authToken, url, req.body ?? {}, req.get('x-twilio-signature'))) {
    return res.status(403).json({ error: 'Invalid signature' });
  }
  next();
}

/** The backend's list of farmers waiting for verification, and asking to join it. */
import { BACKEND_URL, VAULT_ID } from './transparency';

export interface QueueFarmer { wallet: string; region: string; requestedAt: string | null; status: 'waiting' | 'verified' | 'unavailable' }
export interface Queue { farmers: QueueFarmer[]; truncated: boolean }

/** Throws when the list could not be read, which is not the same as empty. */
export async function fetchQueue(fetchFn: typeof fetch = fetch): Promise<Queue> {
  const res = await fetchFn(`${BACKEND_URL}/api/verification-queue`, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.json() as Partial<Queue> & { contractId?: string };
  if (!Array.isArray(body.farmers) || body.contractId !== VAULT_ID) throw new Error('unexpected answer');
  return { farmers: body.farmers, truncated: body.truncated === true };
}

export type RequestResult = 'saved' | 'already_requested' | 'already_verified' | 'queue_full' | 'too_many' | 'failed';

export async function requestVerification(address: string, region: string, fetchFn: typeof fetch = fetch): Promise<RequestResult> {
  try {
    const res = await fetchFn(`${BACKEND_URL}/api/verification-requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ address, region }),
      signal: AbortSignal.timeout(60_000),
    });
    const body = await res.json().catch(() => null) as { saved?: boolean; error?: string } | null;
    if (res.status === 201 && body?.saved) return 'saved';
    if (body?.error === 'already_requested' || body?.error === 'already_verified' || body?.error === 'queue_full') return body.error;
    return res.status === 429 && body?.error ? 'too_many' : 'failed';
  } catch {
    return 'failed';
  }
}

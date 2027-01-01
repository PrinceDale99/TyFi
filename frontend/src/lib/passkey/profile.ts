import type { LoadResult, SavedProfile } from '../savedProfile';
import { PasskeyApiError, request } from './api';
import { startDeviceSession } from './devices';
import { loadPasskeySession } from './session';

/** Turns a passkey-flow error into the same problems the wallet path reports. */
export function profileProblem(err: unknown): LoadResult {
  if (err instanceof PasskeyApiError) {
    if (err.code === 'CHALLENGE_EXPIRED' || err.code === 'SESSION_REQUIRED') return { problem: 'expired' };
    if (err.code === 'RATE_LIMITED') return { problem: 'too_many' };
    if (err.code === 'NOT_A_SIGNER' || err.code === 'INVALID_ASSERTION') return { problem: 'wrong_wallet' };
    return { problem: 'failed' };
  }
  const e = err as { name?: string; message?: string; cause?: { name?: string } };
  const closed = (e?.cause?.name ?? e?.name) === 'NotAllowedError' || /not allowed|cancel|timed out|WebAuthn authentication failed/i.test(String(e?.message));
  return { problem: closed ? 'cancelled' : 'failed' };
}

/** Loads the signed-in passkey wallet's saved profile after one passkey prompt. Testnet, like the wallets. */
export async function loadPasskeyProfile(address: string, network: 'testnet' | 'mainnet'): Promise<LoadResult> {
  const session = loadPasskeySession();
  if (network !== 'testnet' || session?.walletAddress !== address) return { problem: 'wallet_not_supported' };
  try {
    const { token } = await startDeviceSession(session);
    const { profile } = await request<{ profile: SavedProfile | null }>('/devices/profile', undefined, token);
    return profile ? { profile } : { problem: 'none' };
  } catch (err) {
    return profileProblem(err);
  }
}

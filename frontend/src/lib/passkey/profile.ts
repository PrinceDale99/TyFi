import { sessionIn, type LoadResult, type SavedProfile } from '../savedProfile';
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
    const answer = await request<{ profile: SavedProfile | null }>('/devices/profile', undefined, token);
    const cloud = sessionIn(answer);
    return answer.profile ? { profile: answer.profile, session: cloud } : { problem: 'none', session: cloud };
  } catch (err) {
    return profileProblem(err);
  }
}

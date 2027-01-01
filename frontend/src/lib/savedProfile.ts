/** Loads the connected wallet's own saved profile, after the wallet signs a short message. */
import { BACKEND_URL } from './transparency';

export type Network = 'testnet' | 'mainnet';
export interface SavedProfile {
  role?: 'farmer' | 'sponsor';
  farms?: unknown[];
  claims?: unknown[];
  isVerified?: boolean;
  hasAgreedToLegal?: boolean;
  profileForm?: Record<string, unknown>;
}
/** Lets this browser save the profile for a while. `revision` is the one the cloud had. */
export interface CloudSession { token: string; tokenExpiresAt: number; revision: number }
export type LoadResult = { session?: CloudSession } & (
  | { profile: SavedProfile }
  | { problem: 'none' | 'cancelled' | 'wrong_wallet' | 'wallet_not_supported' | 'expired' | 'too_many' | 'failed' }
);
export type SignMessage = (message: string, address: string, network: Network) => Promise<{ signature: string; signer?: string }>;

/** Passkey wallets (C…) cannot sign text. They use passkey/profile.ts. */
export const canSignMessages = (address: string) => /^G[A-Z2-7]{55}$/.test(address);

async function post(path: string, body: unknown, fetchFn: typeof fetch) {
  const res = await fetchFn(`${BACKEND_URL}/api/profile/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  return { ok: res.ok, body: await res.json().catch(() => null) as Record<string, unknown> | null };
}

/** The session in an answer, if the backend gave one. */
export const sessionIn = (body: object): CloudSession | undefined => {
  const { token, tokenExpiresAt, revision } = body as Partial<CloudSession>;
  return typeof token === 'string' && typeof tokenExpiresAt === 'number' && typeof revision === 'number' ? { token, tokenExpiresAt, revision } : undefined;
};

const problemOf = (body: Record<string, unknown> | null): LoadResult => {
  const error = body?.error;
  if (error === 'expired' || error === 'too_many' || error === 'wallet_not_supported') return { problem: error };
  return { problem: error === 'bad_signature' ? 'wrong_wallet' : 'failed' };
};

export async function loadSavedProfile(address: string, network: Network, sign: SignMessage, fetchFn: typeof fetch = fetch): Promise<LoadResult> {
  if (!canSignMessages(address)) return { problem: 'wallet_not_supported' };
  try {
    const asked = await post('challenge', { address, network }, fetchFn);
    if (!asked.ok || typeof asked.body?.message !== 'string') return problemOf(asked.body);
    const { message, expiresAt, nonce, seal } = asked.body as { message: string; expiresAt: number; nonce: string; seal: string };
    // The wallet only ever sees a message about this wallet.
    if (!message.startsWith('Load my saved TyFi profile.\n') || !message.includes(`Wallet: ${address}\n`)) return { problem: 'failed' };

    let signed: { signature: string; signer?: string };
    try {
      signed = await sign(message, address, network);
    } catch (e) {
      const text = String((e as { message?: unknown })?.message ?? e);
      if (/not support/i.test(text)) return { problem: 'wallet_not_supported' };
      return { problem: /reject|declin|denied|cancel|closed/i.test(text) ? 'cancelled' : 'failed' };
    }
    if (signed.signer && signed.signer !== address) return { problem: 'wrong_wallet' };

    const loaded = await post('load', { address, network, expiresAt, nonce, seal, signature: signed.signature }, fetchFn);
    if (!loaded.ok || !loaded.body || !('profile' in loaded.body)) return problemOf(loaded.body);
    const profile = loaded.body.profile as SavedProfile | null;
    const session = sessionIn(loaded.body);
    return profile ? { profile, session } : { problem: 'none', session };
  } catch {
    return { problem: 'failed' };
  }
}

const number = (value: unknown, otherwise = 0) => (Number.isFinite(Number(value ?? NaN)) ? Number(value) : otherwise);

/** The dashboard fails on a farm without these, and old profiles may lack some. */
function completeFarm(farm: Record<string, unknown>, i: number) {
  const expectedHarvestValue = number(farm.expectedHarvestValue);
  return {
    ...farm,
    id: String(farm.id ?? `FARM-SAVED-${i + 1}`),
    farmName: String(farm.farmName ?? 'Saved farm'),
    region: String(farm.region ?? 'Central Luzon'),
    farmSize: number(farm.farmSize),
    initialInvestment: number(farm.initialInvestment),
    expectedHarvestValue,
    totalCropValue: number(farm.totalCropValue, expectedHarvestValue * 1.15),
    isInsured: farm.isInsured === true,
  };
}

/**
 * Puts a loaded profile where the app reads a wallet's data on this device.
 * Returns false, and changes nothing, when there is nothing useful in it.
 */
export function keepOnThisDevice(address: string, network: Network, profile: SavedProfile, storage: Pick<Storage, 'setItem'> = localStorage): boolean {
  const farms = (Array.isArray(profile.farms) ? profile.farms : []).filter((f): f is Record<string, unknown> => !!f && typeof f === 'object').map(completeFarm);
  const role = profile.role === 'farmer' || profile.role === 'sponsor' ? profile.role : farms.length ? 'farmer' : null;
  if (!role && !profile.isVerified) return false;
  storage.setItem(`typhoon_vault_${network}_${address}`, JSON.stringify({ ...profile, farms, claims: Array.isArray(profile.claims) ? profile.claims : [], isVerified: profile.isVerified === true }));
  if (role) storage.setItem(`typhoon_vault_role_${network}_${address}`, role);
  // Terms accepted here a moment ago stay accepted.
  if (profile.hasAgreedToLegal === true) storage.setItem(`typhoon_vault_legal_consent_${network}_${address}`, 'true');
  return true;
}

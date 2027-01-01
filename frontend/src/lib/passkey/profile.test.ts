import { beforeEach, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ session: vi.fn(), start: vi.fn(), request: vi.fn() }));
vi.mock('./session', () => ({ loadPasskeySession: mocks.session }));
vi.mock('./devices', () => ({ startDeviceSession: mocks.start }));
vi.mock('./api', async (original) => ({ ...(await original<typeof import('./api')>()), request: mocks.request }));
import { PasskeyApiError } from './api';
import { loadPasskeyProfile } from './profile';

const ME = `C${'A'.repeat(55)}`;
beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockReturnValue({ walletAddress: ME, keyId: 'k' });
  mocks.start.mockResolvedValue({ token: 't' });
});

test('loads the profile with the session from one passkey prompt', async () => {
  mocks.request.mockResolvedValue({ profile: { role: 'farmer' } });
  expect(await loadPasskeyProfile(ME, 'testnet')).toEqual({ profile: { role: 'farmer' } });
  expect(mocks.request).toHaveBeenCalledWith('/devices/profile', undefined, 't');
  mocks.request.mockResolvedValue({ profile: null });
  expect(await loadPasskeyProfile(ME, 'testnet')).toEqual({ problem: 'none' });
});

test('never prompts for a wallet that is not signed in here', async () => {
  expect(await loadPasskeyProfile(`C${'B'.repeat(55)}`, 'testnet')).toEqual({ problem: 'wallet_not_supported' });
  expect(await loadPasskeyProfile(ME, 'mainnet')).toEqual({ problem: 'wallet_not_supported' });
  expect(mocks.start).not.toHaveBeenCalled();
});

test('says what went wrong', async () => {
  const after = async (e: unknown) => { mocks.start.mockRejectedValueOnce(e); return loadPasskeyProfile(ME, 'testnet'); };
  expect(await after(Object.assign(new Error('x'), { name: 'NotAllowedError' }))).toEqual({ problem: 'cancelled' });
  expect(await after(new PasskeyApiError('NOT_A_SIGNER', ''))).toEqual({ problem: 'wrong_wallet' });
  expect(await after(new PasskeyApiError('CHALLENGE_EXPIRED', ''))).toEqual({ problem: 'expired' });
  expect(await after(new PasskeyApiError('RATE_LIMITED', ''))).toEqual({ problem: 'too_many' });
  expect(await after(new PasskeyApiError('NETWORK_ERROR', ''))).toEqual({ problem: 'failed' });
});

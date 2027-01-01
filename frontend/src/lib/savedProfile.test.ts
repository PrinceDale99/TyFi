import { expect, test, vi } from 'vitest';
import { canSignMessages, keepOnThisDevice, loadSavedProfile } from './savedProfile';

const ME = `G${'A'.repeat(55)}`;
const OTHER = `G${'B'.repeat(55)}`;
const message = `Load my saved TyFi profile.\nWallet: ${ME}\nCode: 1`;
const ticket = { message, expiresAt: 5, nonce: 'n', seal: 's' };
const answers = (...list: [number, unknown][]) => {
  const f = vi.fn();
  for (const [status, body] of list) f.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
  return f as unknown as typeof fetch & ReturnType<typeof vi.fn>;
};
const sign = async () => ({ signature: 'sig', signer: ME });

test('signs the message it was given and sends the proof, not the message', async () => {
  const f = answers([200, ticket], [200, { profile: { role: 'farmer' } }]);
  const signer = vi.fn(sign);
  expect(await loadSavedProfile(ME, 'testnet', signer, f)).toEqual({ profile: { role: 'farmer' } });
  expect(signer).toHaveBeenCalledWith(message, ME, 'testnet');
  expect(JSON.parse(f.mock.calls[1][1].body)).toEqual({ address: ME, network: 'testnet', expiresAt: 5, nonce: 'n', seal: 's', signature: 'sig' });
});

test('says what went wrong', async () => {
  const fails = (text: string) => async () => { throw { code: -4, message: text }; };
  expect(await loadSavedProfile(ME, 'testnet', sign, answers([200, ticket], [200, { profile: null }]))).toEqual({ problem: 'none' });
  expect(await loadSavedProfile(ME, 'testnet', sign, answers([200, ticket], [401, { error: 'expired' }]))).toEqual({ problem: 'expired' });
  expect(await loadSavedProfile(ME, 'testnet', sign, answers([200, ticket], [401, { error: 'bad_signature' }]))).toEqual({ problem: 'wrong_wallet' });
  expect(await loadSavedProfile(ME, 'testnet', sign, answers([429, { error: 'too_many' }]))).toEqual({ problem: 'too_many' });
  expect(await loadSavedProfile(ME, 'testnet', sign, answers([404, '<html>']))).toEqual({ problem: 'failed' });
  expect(await loadSavedProfile(ME, 'testnet', fails('The user rejected this request.'), answers([200, ticket]))).toEqual({ problem: 'cancelled' });
  expect(await loadSavedProfile(ME, 'testnet', fails('Albedo does not support the "signMessage" function'), answers([200, ticket]))).toEqual({ problem: 'wallet_not_supported' });
});

test('a different signer, a message about another wallet, and passkey wallets never reach the load step', async () => {
  const f = answers([200, ticket]);
  expect(await loadSavedProfile(ME, 'testnet', async () => ({ signature: 'sig', signer: OTHER }), f)).toEqual({ problem: 'wrong_wallet' });
  expect(f).toHaveBeenCalledTimes(1);
  const signer = vi.fn(sign);
  expect(await loadSavedProfile(OTHER, 'testnet', signer, answers([200, ticket]))).toEqual({ problem: 'failed' });
  expect(signer).not.toHaveBeenCalled();
  expect(canSignMessages(`C${'A'.repeat(55)}`)).toBe(false);
  expect(await loadSavedProfile(`C${'A'.repeat(55)}`, 'testnet', signer, answers())).toEqual({ problem: 'wallet_not_supported' });
});

test('keeps a useful profile on this device, and ignores an empty one', () => {
  const saved: Record<string, string> = {};
  const storage = { setItem: (k: string, v: string) => { saved[k] = v; } };
  expect(keepOnThisDevice(ME, 'testnet', { farms: [], hasAgreedToLegal: true }, storage)).toBe(false);
  expect(saved).toEqual({});
  expect(keepOnThisDevice(ME, 'testnet', { farms: [{ id: 'f' }], isVerified: true, hasAgreedToLegal: false }, storage)).toBe(true);
  expect(saved[`typhoon_vault_role_testnet_${ME}`]).toBe('farmer');
  expect(JSON.parse(saved[`typhoon_vault_testnet_${ME}`])).toMatchObject({ farms: [{ id: 'f' }], claims: [], isVerified: true });
  expect(saved).not.toHaveProperty(`typhoon_vault_legal_consent_testnet_${ME}`);
});

test('fills what the dashboard needs when an old farm lacks it, and keeps what is there', () => {
  let text = '';
  const storage = { setItem: (k: string, v: string) => { if (k === `typhoon_vault_testnet_${ME}`) text = v; } };
  keepOnThisDevice(ME, 'testnet', { farms: [{ farmName: 'Old', expectedHarvestValue: '100' }, null, { id: 'x', totalCropValue: 7, cropType: 'Rice', isInsured: true }] }, storage);
  const { farms } = JSON.parse(text);
  expect(farms).toHaveLength(2);
  expect(farms[0]).toMatchObject({ id: 'FARM-SAVED-1', farmName: 'Old', farmSize: 0, initialInvestment: 0, isInsured: false });
  expect(farms[0].totalCropValue).toBeCloseTo(115);
  expect(farms[1]).toMatchObject({ id: 'x', totalCropValue: 7, cropType: 'Rice', isInsured: true });
});

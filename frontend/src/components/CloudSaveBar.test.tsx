import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import type { CloudStatus } from '../lib/cloudProfile';
import { VAULT_ID } from '../lib/transparency';
import { CloudSaveBar } from './CloudSaveBar';

vi.mock('../lib/passkey/session', async (original) => ({ ...(await original<object>()), isPasskeyWalletAddress: (a: string) => a.startsWith('C') }));

const show = (status: CloudStatus, address = `G${'A'.repeat(55)}`) => renderToStaticMarkup(
  <CloudSaveBar address={address} network="testnet" status={status} sign={async () => ({ signature: '' })} onConfirmed={async () => {}} onRetry={() => {}} />,
);

test('says nothing while everything is saved', () => {
  for (const status of ['idle', 'saving', 'saved'] as const) expect(show(status)).toBe('');
});

test('asks for the wallet or the passkey, and says for how long', () => {
  expect(show('confirm')).toMatch(/only on this device.*Sign a short message.*12 hours.*free.*Save to my account.*Not now/s);
  expect(show('confirm', VAULT_ID)).toMatch(/Confirm with your passkey.*2 hours.*Save to my account/s);
});

test('a failed save says the changes are safe and offers another try', () => {
  expect(show('failed')).toMatch(/Not saved to your account yet.*safe on this device.*Try again/s);
});

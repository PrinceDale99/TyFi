import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import { getBondPortfolio } from '../bondService';
import { executeMicroloanPipeline, MicroloanDeps } from '../loanService';
import { getXlmRates } from '../pdax';

const WALLET = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const FARM = { farmSizeHectares: 1, cropType: 'Rice', region: 'Bicol', historicalYield: 4, damagePercentage: 40 };

function loanDeps(originate: MicroloanDeps['originate']) {
  const payout = mock.fn(async () => ({ mode: 'MANUAL_QUEUE', txId: 'queued' }));
  const predict = async () => ({ approved: true, recommendedAmountXlm: 100, predictedYieldPercentage: 80, reasoning: 'ok' });
  return { deps: { predict, originate, payout } as unknown as MicroloanDeps, payout };
}

test('a loan with no confirmed transaction is not a success and pays nothing', async () => {
  for (const originate of [async () => null, async () => { throw new Error('rejected'); }]) {
    const { deps, payout } = loanDeps(originate);
    const result = await executeMicroloanPipeline(WALLET, FARM, 'gcash', '0', deps);
    assert.equal(result.success, false);
    assert.equal(payout.mock.callCount(), 0);
  }
});

test('a loan confirmed on-chain returns its transaction and is paid once', async () => {
  const { deps, payout } = loanDeps(async () => 'confirmed-hash');
  const result = await executeMicroloanPipeline(WALLET, FARM, 'gcash', '0', deps);
  assert.equal(result.success, true);
  assert.equal((result as { txHash: string }).txHash, 'confirmed-hash');
  assert.equal(payout.mock.callCount(), 1);
});

test('the bond portfolio uses the share numbers from the vault', async () => {
  const vault: Record<string, bigint> = {
    get_lp_shares: 200_0000000n,
    get_total_reinsurance_shares: 1000_0000000n,
    get_total_reinsurance_deposited: 1100_0000000n,
  };
  assert.deepEqual(await getBondPortfolio(WALLET, 'testnet', async m => vault[m]), { shares: 200, currentValueXLM: 220 });
  assert.deepEqual(await getBondPortfolio(WALLET, 'testnet', async () => 0n), { shares: 0, currentValueXLM: 0 });
});

test('the bond portfolio fails when the vault cannot be read', async () => {
  await assert.rejects(getBondPortfolio(WALLET, 'testnet', async () => { throw new Error('rpc down'); }));
});

test('the XLM price throws when the source fails or sends no price', async t => {
  t.mock.method(console, 'error', () => {});
  const get = t.mock.method(axios, 'get', async () => { throw new Error('down'); });
  await assert.rejects(getXlmRates(), /unavailable/);
  get.mock.mockImplementation(async () => ({ data: { data: { rates: {} } } }) as any);
  await assert.rejects(getXlmRates(), /unavailable/);
  get.mock.mockImplementation(async () => ({ data: { data: { rates: { PHP: '7.4', USD: '0.11' } } } }) as any);
  assert.deepEqual(await getXlmRates(), { php: 7.4, usd: 0.11 });
});

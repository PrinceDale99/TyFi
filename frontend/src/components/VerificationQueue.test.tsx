import { Keypair } from '@stellar/stellar-sdk';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import vectors from '../../../contracts/test_vectors/multisig_args.json';
import { fetchQueue, requestVerification, type Queue } from '../lib/verificationQueue';
import { VAULT_ID, shortAddress } from '../lib/transparency';
import { isNotVerifiedError } from '../lib/stormLockout';
import { RequestVerification } from './RequestVerification';
import { checkPasted } from '../lib/verifyFarmer';
import { VerificationQueueView, type QueueViewProps } from './VerificationQueue';

const V = vectors.verify_farmer;
const FARMER = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const OFFICER = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 9)).publicKey();
const HASH = 'ab'.repeat(32);
const admin = { nonce: BigInt(V.nonce), keys: V.signers.map((s) => s.public_key), threshold: 2 };
const printed = JSON.stringify({ action: 'verify_farmer', network: 'testnet', vault: VAULT_ID, farmer: FARMER, isVerified: true, nonce: '0', signatures: V.signers.map((s) => [s.public_key, s.signature]) });
const queue: Queue = { truncated: false, farmers: [
  { wallet: shortAddress(FARMER), region: 'Bicol Region', requestedAt: '2027-01-01T04:00:00.000Z', status: 'waiting' },
  { wallet: 'GAAA…AAAA', region: 'CALABARZON', requestedAt: null, status: 'verified' },
  { wallet: 'GBBB…BBBB', region: 'Unknown', requestedAt: null, status: 'unavailable' },
] };
const no = () => {};
const html = (over: Partial<QueueViewProps> = {}) => renderToStaticMarkup(
  <VerificationQueueView queue={queue} selected={null} pasted="" check={{ approval: null, problem: null }} officer={null} walletError={null} sending={false} outcome={null} onReload={no} onSelect={no} onPaste={no} onConnect={no} onSubmit={no} {...over} />);
const submitOff = (page: string) => /<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*(Verify farmer|Verifying…)<\/button>/.test(page);
const good = checkPasted(printed, queue.farmers[0].wallet, admin);

describe('co-op console', () => {
  it('lists farmers with their status, and offers Verify only to those not verified', () => {
    const page = html();
    for (const s of ['Farmers (1 waiting)', 'CDLZ…CYSC', 'Bicol Region', 'Jan 1, 2027', 'Waiting', 'Verified', 'Unavailable']) expect(page).toContain(s);
    expect(page.match(/aria-label="Verify /g)).toHaveLength(2);
    expect(page).not.toContain('Verify GAAA…AAAA');
  });

  it('loading, failed and empty look different', () => {
    expect(html({ queue: null })).toContain('Loading…');
    expect(html({ queue: 'failed' })).toContain('This does not mean it is empty');
    expect(html({ queue: 'failed' })).not.toContain('No farmers are waiting');
    expect(html({ queue: { farmers: [], truncated: false } })).toContain('No farmers are waiting');
  });

  it('Submit is on only with a checked approval and a wallet', () => {
    expect(good).toMatchObject({ problem: null, approval: { farmer: FARMER } });
    const on = { selected: 0, pasted: printed, check: good, officer: OFFICER };
    expect(submitOff(html(on))).toBe(false);
    expect(html(on)).toContain(FARMER);
    expect(submitOff(html({ ...on, officer: null }))).toBe(true);
    expect(submitOff(html({ ...on, check: { approval: null, problem: null } }))).toBe(true);
    expect(submitOff(html({ ...on, sending: true }))).toBe(true);
    expect(submitOff(html({ ...on, outcome: { kind: 'verified', hash: HASH } }))).toBe(true);
    for (const check of [checkPasted(printed, 'GAAA…AAAA', admin), checkPasted(printed, queue.farmers[0].wallet, null), checkPasted(printed, queue.farmers[0].wallet, 'failed'), checkPasted(printed, queue.farmers[0].wallet, { ...admin, nonce: 1n })]) {
      expect(check.problem).toBeTruthy();
      expect(submitOff(html({ ...on, check }))).toBe(true);
    }
  });

  it('shows what happened, with a link', () => {
    expect(html({ selected: 0, outcome: { kind: 'verified', hash: HASH } })).toContain(`https://stellar.expert/explorer/testnet/tx/${HASH}`);
    expect(html({ selected: 0, outcome: { kind: 'unconfirmed', hash: null } })).toContain('Refresh the list before you try again');
    expect(html({ selected: 0, outcome: { kind: 'refused', message: 'You cancelled' } })).toContain('You cancelled');
  });
});

describe('asking for verification', () => {
  it('says the farmer is not insured', () => {
    const page = renderToStaticMarkup(<RequestVerification address={OFFICER} region="CALABARZON" />);
    expect(page).toContain('You are not insured yet');
    expect(page).toContain('Request verification');
  });

  it('recognises only the vault’s "not verified" error', () => {
    expect(isNotVerifiedError(new Error('HostError: Error(Contract, #4)'))).toBe(true);
    for (const e of [new Error('Error(Contract, #41)'), new Error('Error(Contract, #18)'), new Error('x'), null]) expect(isNotVerifiedError(e)).toBe(false);
  });

  it('sends the wallet and region only, and reads each answer', async () => {
    const answer = (status: number, body: unknown) => async () => Response.json(body, { status });
    let sent: RequestInit | undefined;
    expect(await requestVerification(OFFICER, 'CALABARZON', async (_url, init) => { sent = init; return Response.json({ saved: true }, { status: 201 }); })).toBe('saved');
    expect(JSON.parse(String(sent!.body))).toEqual({ address: OFFICER, region: 'CALABARZON' });
    for (const error of ['already_requested', 'already_verified']) expect(await requestVerification(OFFICER, 'x', answer(409, { error }))).toBe(error);
    expect(await requestVerification(OFFICER, 'x', answer(503, { error: 'queue_full' }))).toBe('queue_full');
    expect(await requestVerification(OFFICER, 'x', answer(429, { error: 'Too many' }))).toBe('too_many');
    expect(await requestVerification(OFFICER, 'x', async () => new Response('<html>', { status: 429 }))).toBe('failed');
    expect(await requestVerification(OFFICER, 'x', async () => { throw new Error('offline'); })).toBe('failed');
  });

  it('a list that cannot be read is an error, never an empty list', async () => {
    await expect(fetchQueue(async () => new Response('<html>', { status: 200 }))).rejects.toThrow();
    await expect(fetchQueue(async () => Response.json({ contractId: 'other', farmers: [] }))).rejects.toThrow('unexpected');
    expect(await fetchQueue(async () => Response.json({ contractId: VAULT_ID, ...queue }))).toEqual(queue);
  });
});

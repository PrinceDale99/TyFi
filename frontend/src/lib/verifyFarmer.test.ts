import { Keypair } from '@stellar/stellar-sdk';
import { describe, expect, it, vi } from 'vitest';
import vectors from '../../../contracts/test_vectors/multisig_args.json';
import { VAULT_ID, shortAddress } from './transparency';
import { approvalArgs, approvalDigest, approvalProblem, createVerifier, parseApproval, type AdminState, type Approval, type VerifyDeps } from './verifyFarmer';

// The signed values the contract's own tests check (test_vectors.rs).
const V = vectors.verify_farmer;
const FARMER = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const G_FARMER = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 9)).publicKey();
const [A, B] = V.signers.map((s) => s.public_key);
const admin = (over: Partial<AdminState> = {}): AdminState => ({ nonce: BigInt(V.nonce), keys: [A, B], threshold: 2, ...over });
const pairs = V.signers.map((s) => [s.public_key, s.signature] as [string, string]);
const approval = (over: Partial<Approval> = {}): Approval => ({ vault: VAULT_ID, farmer: FARMER, nonce: String(V.nonce), signatures: pairs, ...over });
const printed = (over = {}) => JSON.stringify({ action: 'verify_farmer', network: 'testnet', isVerified: true, ...approval(), ...over });
const signFor = (farmer: string, nonce: bigint): [string, string][] => V.signers.map((s) => {
  const kp = Keypair.fromRawEd25519Seed(Buffer.alloc(32, s.seed_byte));
  return [s.public_key, kp.sign(approvalDigest(farmer, nonce)).toString('hex')];
});

describe('the approval', () => {
  it('is the message the contract checks', () => {
    expect(approvalDigest(FARMER, BigInt(V.nonce)).toString('hex')).toBe(V.digest);
    expect(approvalProblem(approval(), admin())).toBeNull();
  });

  it('works for G and C farmers', () => {
    for (const farmer of [G_FARMER, FARMER]) {
      const a = approval({ farmer, nonce: '28', signatures: signFor(farmer, 28n) });
      expect(approvalProblem(a, admin({ nonce: 28n }))).toBeNull();
      expect(approvalArgs(a)).toHaveLength(3);
    }
  });

  it('is refused for another farmer, even one character away', () => {
    expect(approvalProblem(approval({ farmer: G_FARMER }), admin())).toContain('does not match this farmer');
    const i = 20;
    const typo = FARMER.slice(0, i) + (FARMER[i] === 'A' ? 'B' : 'A') + FARMER.slice(i + 1);
    expect(() => parseApproval(printed({ farmer: typo }))).toThrow('not valid');
  });

  it('is refused with an old number, a strange signer or too few signers', () => {
    expect(approvalProblem(approval(), admin({ nonce: 1n }))).toContain('out of date');
    expect(approvalProblem(approval(), admin({ keys: [A] }))).toContain('not a co-op signer');
    expect(approvalProblem(approval({ signatures: [pairs[0]] }), admin())).toContain('1 of the 2 signatures');
    // The same signer twice counts once, as in the contract.
    expect(approvalProblem(approval({ signatures: [pairs[0], pairs[0]] }), admin())).toContain('1 of the 2 signatures');
    expect(approvalProblem(approval({ signatures: [[A, pairs[1][1]], pairs[1]] }), admin())).toContain('does not match');
  });

  it('must be complete and for this vault', () => {
    expect(parseApproval(`\n ${printed()} \n`)).toEqual(approval());
    for (const bad of ['', 'hello', 'null', '[]', printed({ isVerified: false }), printed({ action: 'upgrade' }), printed({ network: 'mainnet' }), printed({ vault: FARMER }), printed({ nonce: 28 }), printed({ nonce: '-1' }), printed({ signatures: [] }), printed({ signatures: [[A, 'ff']] })]) {
      expect(() => parseApproval(bad), bad).toThrow();
    }
    // A secret key pasted by mistake is refused and is not repeated in the message.
    const secret = Keypair.random().secret();
    expect(() => parseApproval(secret)).toThrow(/^(?!.*S[A-Z2-7]{55})/);
  });
});

describe('sending', () => {
  const HASH = 'ab'.repeat(32);
  const wallet = shortAddress(FARMER);
  const setup = (over: Partial<VerifyDeps> = {}) => {
    let verified = false;
    const send = vi.fn(async () => { verified = true; return HASH; });
    const deps: VerifyDeps = { readAdmin: async () => admin(), readVerified: async () => verified, send, isRejection: (e) => (e as Error).message === 'User declined', wait: async () => {}, ...over };
    return { verify: createVerifier(deps), send: (over.send ?? send) as typeof send };
  };

  it('sends, then reads the farmer’s status back from the vault', async () => {
    const { verify, send } = setup();
    expect(await verify(approval(), wallet)).toEqual({ kind: 'verified', hash: HASH });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('a double click sends once', async () => {
    const { verify, send } = setup();
    const results = await Promise.all([verify(approval(), wallet), verify(approval(), wallet)]);
    expect(results.map((r) => r.kind)).toEqual(['verified', 'busy']);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['the row is another farmer', { }, 'GAAA…AAAA', 'not for GAAA…AAAA'],
    ['the farmer is already verified', { readVerified: async () => true }, wallet, 'already verified'],
    ['the number has moved on', { readAdmin: async () => admin({ nonce: 5n }) }, wallet, 'out of date'],
    ['the vault cannot be read', { readAdmin: async () => { throw new Error('rpc'); } }, wallet, 'nothing was sent'],
  ])('sends nothing when %s', async (_name, over, row, message) => {
    const { verify, send } = setup(over as Partial<VerifyDeps>);
    expect(await verify(approval(), row)).toMatchObject({ kind: 'refused', message: expect.stringContaining(message) });
    expect(send).not.toHaveBeenCalled();
  });

  const failing = (message: string, readVerified: VerifyDeps['readVerified'] = async () => false) => setup({ send: async () => { throw new Error(message); }, readVerified }).verify(approval(), wallet);

  it('explains a cancelled wallet, a refusal and a failed send', async () => {
    expect(await failing('User declined')).toMatchObject({ message: expect.stringContaining('You cancelled') });
    expect(await failing('HostError: Error(Contract, #31)')).toMatchObject({ message: expect.stringContaining('The vault refused') });
    expect(await failing('Transaction failed: FAILED')).toMatchObject({ message: expect.stringContaining('The vault refused') });
    expect(await failing('Failed to fetch')).toMatchObject({ kind: 'refused', message: expect.stringContaining('could not be sent') });
  });

  it('never says it failed when it may have gone through', async () => {
    expect(await failing(`Transaction not confirmed after 90s: ${HASH}`)).toEqual({ kind: 'unconfirmed', hash: HASH });
    let reads = 0;
    expect(await failing('Failed to fetch', async () => { if (reads++) throw new Error('rpc'); return false; })).toEqual({ kind: 'unconfirmed', hash: null });
    expect(await setup({ send: async () => HASH, readVerified: async () => false }).verify(approval(), wallet)).toEqual({ kind: 'unconfirmed', hash: HASH });
  });

  it('can be used again after a refusal', async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error('User declined')).mockResolvedValue(HASH);
    const { verify } = setup({ send });
    expect((await verify(approval(), wallet)).kind).toBe('refused');
    expect((await verify(approval(), wallet)).kind).toBe('unconfirmed');
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Address, Networks, nativeToScVal, rpc, SorobanDataBuilder, TransactionBuilder, xdr } from '@stellar/stellar-sdk';

// Browser wallets: not used here, and they do not load outside a bundler.
vi.mock('@creit.tech/stellar-wallets-kit', () => ({ StellarWalletsKit: class { static init() {} }, Networks: {}, SwkAppDarkTheme: class { static init() {} } }));
vi.mock('@creit.tech/stellar-wallets-kit/modules/albedo', () => ({ AlbedoModule: class { static init() {} }, ALBEDO_ID: 'x' }));
vi.mock('@creit.tech/stellar-wallets-kit/modules/freighter', () => ({ FreighterModule: class { static init() {} }, FREIGHTER_ID: 'x' }));
vi.mock('@creit.tech/stellar-wallets-kit/modules/hana', () => ({ HanaModule: class { static init() {} } }));
vi.mock('@creit.tech/stellar-wallets-kit/modules/lobstr', () => ({ LobstrModule: class { static init() {} } }));
vi.mock('@creit.tech/stellar-wallets-kit/modules/rabet', () => ({ RabetModule: class { static init() {} } }));
vi.mock('@creit.tech/stellar-wallets-kit/modules/wallet-connect', () => ({ WalletConnectModule: class { static init() {} }, WALLET_CONNECT_ID: 'x' }));
vi.mock('@creit.tech/stellar-wallets-kit/modules/xbull', () => ({ xBullModule: class { static init() {} } }));
import { getClaimEligibility } from './stellar';

const FARMER = 'GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H';
const u64 = (n: number) => nativeToScVal(BigInt(n), { type: 'u64' });
const struct = (o: Record<string, xdr.ScVal>) =>
  xdr.ScVal.scvMap(Object.keys(o).sort().map(k => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: o[k] })));
const policy = struct({ is_active: xdr.ScVal.scvBool(true), region: xdr.ScVal.scvSymbol('Eastern_Visayas'), payout_amount: nativeToScVal(2_500_000_000n, { type: 'i128' }) });
const hold = (createdAt: number, cancelled = false) =>
  struct({ created_at: u64(createdAt), release_at: u64(createdAt + 600), cancelled: xdr.ScVal.scvBool(cancelled), released: xdr.ScVal.scvBool(false) });

/** What the fake vault answers per function: a value, or an error string. */
let vault: Record<string, xdr.ScVal | string>;
let calls: { fn: string; args: unknown[] }[];

beforeEach(() => {
  calls = [];
  vault = {
    get_farm_policy: policy,
    get_consensus_damage_percentage: xdr.ScVal.scvU32(85),
    is_claimable: xdr.ScVal.scvBool(true),
    get_consensus_hold: xdr.ScVal.scvVoid(),
    get_policy_active_from: u64(1_000),
    claim_payout: nativeToScVal(2_125_000_000n, { type: 'i128' }),
  };
  vi.spyOn(rpc.Server.prototype, 'simulateTransaction').mockImplementation(async (tx) => {
    const op = TransactionBuilder.fromXDR(tx.toXDR(), Networks.TESTNET).operations[0] as unknown as { func: xdr.HostFunction };
    const call = op.func.invokeContract();
    const fn = call.functionName().toString();
    calls.push({ fn, args: call.args() });
    const answer = vault[fn];
    if (typeof answer === 'string') return { id: '1', latestLedger: 1, events: [], _parsed: true, error: answer };
    return { id: '1', latestLedger: 1, events: [], _parsed: true, minResourceFee: '1', transactionData: new SorobanDataBuilder(), result: { auth: [], retval: answer } } as never;
  });
});

const check = () => getClaimEligibility(FARMER, 'W1_FARM_1', 'ODETTE_2026');

describe('getClaimEligibility', () => {
  it('refuses an old storm the policy does not cover, although the storm is claimable', async () => {
    vault.claim_payout = 'HostError: Error(Contract, #19)';
    const e = await check();
    expect(e.claimable).toBe(true);
    expect(e.refusal).toMatch(/not covered/);
  });

  it('asks about the farmer’s own policy and storm', async () => {
    expect((await check()).refusal).toBeNull();
    const claim = calls.find(c => c.fn === 'claim_payout')!;
    expect(Address.fromScVal(claim.args[0] as xdr.ScVal).toString()).toBe(FARMER);
    expect(claim.args.slice(1).map(a => (a as xdr.ScVal).sym().toString())).toEqual(['W1_FARM_1', 'Wet_Season_2026', 'ODETTE_2026']);
  });

  it('returns the amount the simulated claim pays', async () => {
    expect((await check()).payout).toEqual({ xlm: 212.5, percent: 85 });
  });

  it('gives no amount when the vault returns none, refuses, or still holds the payout', async () => {
    vault.claim_payout = xdr.ScVal.scvVoid();
    expect(await check()).toMatchObject({ refusal: null, payout: null });
    vault.claim_payout = 'HostError: Error(Contract, #19)';
    expect((await check()).payout).toBeNull();
    vault.is_claimable = xdr.ScVal.scvBool(false);
    vault.get_consensus_hold = hold(1_000);
    expect((await check()).payout).toBeNull();
  });

  it('throws when the claim could not be simulated, instead of offering it', async () => {
    vault.claim_payout = 'connection reset';
    await expect(check()).rejects.toThrow('connection reset');
  });

  it('while held, refuses a policy whose cover started after the report', async () => {
    vault.is_claimable = xdr.ScVal.scvBool(false);
    vault.get_consensus_hold = hold(999);
    expect((await check()).refusal).toMatch(/not covered/);
    vault.get_consensus_hold = hold(1_000);
    expect((await check()).refusal).toBeNull();
    expect(calls.some(c => c.fn === 'claim_payout')).toBe(false);
  });

  it('shows a cancelled report as cancelled, whatever the policy', async () => {
    vault.is_claimable = xdr.ScVal.scvBool(false);
    vault.get_consensus_hold = hold(1, true);
    expect(await check()).toMatchObject({ refusal: null, hold: { cancelled: true } });
  });

  it('stops at the policy when there is none', async () => {
    vault.get_farm_policy = xdr.ScVal.scvVoid();
    expect(await check()).toMatchObject({ policyActive: false, claimable: false });
    expect(calls).toHaveLength(1);
  });
});

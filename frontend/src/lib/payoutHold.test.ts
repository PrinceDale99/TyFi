import { describe, expect, it } from 'vitest';
import { formatCountdown, heldMessage, isMissingFunctionError, payoutPhase, toConsensusHold } from './payoutHold';
import { describeVaultError } from './stormLockout';
import { describePasskeyError } from './passkey/errors';
import { PasskeyAuthorizationError } from './passkey/authorize';

const hold = { releaseAt: 1_000, cancelled: false };

describe('payoutPhase', () => {
  it.each([
    ['no consensus yet', { consensusReached: false, claimable: false, hold: null }, 'no-consensus'],
    ['inside the window', { consensusReached: true, claimable: false, hold }, 'held'],
    ['cancelled', { consensusReached: true, claimable: false, hold: { ...hold, cancelled: true } }, 'cancelled'],
    ['released', { consensusReached: true, claimable: true, hold }, 'open'],
    ['consensus from before holds existed', { consensusReached: true, claimable: true, hold: null }, 'open'],
  ] as const)('%s', (_name, status, phase) => {
    expect(payoutPhase(status)).toBe(phase);
  });

  it('stays held after the release time until the chain says it is claimable', () => {
    // releaseAt is long past on any device clock, but the vault still says no.
    expect(payoutPhase({ consensusReached: true, claimable: false, hold })).toBe('held');
  });
});

describe('toConsensusHold', () => {
  it('decodes the contract struct', () => {
    expect(toConsensusHold({ release_at: 1_798_000_000n, cancelled: false, created_at: 1n, released: false })).toEqual({
      releaseAt: 1_798_000_000,
      cancelled: false,
    });
    expect(toConsensusHold({ release_at: 5n, cancelled: true })?.cancelled).toBe(true);
  });

  it('is null for None and malformed values', () => {
    for (const v of [undefined, null, 5, 'x', {}, { release_at: 0n }, { release_at: 'soon' }]) {
      expect(toConsensusHold(v)).toBeNull();
    }
  });
});

describe('formatCountdown', () => {
  it.each([
    [600, '10m 00s'],
    [545, '9m 05s'],
    [1, '0m 01s'],
    [7_384, '2h 03m 04s'],
    [93_780, '1d 02h 03m'],
  ])('%i s left', (left, text) => {
    expect(formatCountdown(1_000_000 + left, 1_000_000_000)).toBe(text);
  });

  it('ends at the release time, not before', () => {
    expect(formatCountdown(1_000, 999_001)).toBe('0m 01s');
    expect(formatCountdown(1_000, 1_000_000)).toBeNull();
    expect(formatCountdown(1_000, 2_000_000)).toBeNull();
    expect(formatCountdown(NaN, 0)).toBeNull();
  });
});

describe('messages', () => {
  it('shows the release time in Philippine time', () => {
    expect(heldMessage(1_797_850_371)).toBe('Payout under review until Dec 21, 2026, 6:52 PM PHT');
  });

  it('explains #22 and #23, for wallets and for passkey simulations', () => {
    expect(describeVaultError('Error(Contract, #22)')).toMatch(/under review/);
    expect(describeVaultError('Error(Contract, #23)')).toBe('This storm report was cancelled by the co-op guardians');
    const passkey = new PasskeyAuthorizationError('simulation', 'HostError: Error(Contract, #22)');
    expect(describePasskeyError(passkey)).toMatch(/under review/);
  });
});

describe('isMissingFunctionError', () => {
  it('only matches a vault without the function, not other failures', () => {
    expect(isMissingFunctionError(new Error('is_claimable simulation failed: HostError: Error(WasmVm, MissingValue)'))).toBe(true);
    expect(isMissingFunctionError(new Error('Error(Storage, MissingValue)'))).toBe(false);
    expect(isMissingFunctionError(new Error('fetch failed'))).toBe(false);
  });
});

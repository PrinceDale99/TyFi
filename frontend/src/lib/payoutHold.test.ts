import { describe, expect, it } from 'vitest';
import { claimRefusal, formatCountdown, formatHoldTime, heldMessage, heldRefusal, holdSeconds, isMissingFunctionError, payoutPhase, toConsensusHold } from './payoutHold';
import { describeVaultError } from './stormLockout';
import { describePasskeyError } from './passkey/errors';
import { PasskeyAuthorizationError } from './passkey/authorize';

const hold = { releaseAt: 1_000, createdAt: 400, cancelled: false };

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
    expect(toConsensusHold({ release_at: 1_798_000_000n, cancelled: false, created_at: 1_797_999_400n, released: false })).toEqual({
      releaseAt: 1_798_000_000,
      createdAt: 1_797_999_400,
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

describe('heldRefusal', () => {
  it('uses the contract rule: consensus before the cover started is refused', () => {
    expect(heldRefusal(hold, 401)).toMatch(/not covered/);
    expect(heldRefusal(hold, 400)).toBeNull(); // the same second is covered
    expect(heldRefusal(hold, 399)).toBeNull();
  });
  it('never refuses a Month 1 policy, which has no start time', () => {
    expect(heldRefusal(hold, null)).toBeNull();
  });
});

describe('claimRefusal', () => {
  it('explains a vault refusal and has a fallback for other contract errors', () => {
    expect(claimRefusal(new Error('claim_payout simulation failed: HostError: Error(Contract, #19)'))).toMatch(/not covered/);
    expect(claimRefusal(new Error('HostError: Error(Contract, #8)'))).toBeTruthy();
  });
  it('is null when the vault did not answer', () => {
    for (const e of [new Error('fetch failed'), new Error('HostError: Error(WasmVm, MissingValue)'), undefined]) {
      expect(claimRefusal(e)).toBeNull();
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

describe('payout hold time in a proposal', () => {
  it.each([
    ['1', 'minutes', 60], ['15', 'minutes', 900], ['10080', 'minutes', 604_800], ['1', 'hours', 3_600], ['168', 'hours', 604_800], [' 24 ', 'hours', 86_400],
  ] as const)('%s %s is %i seconds', (value, unit, seconds) => {
    expect(holdSeconds(value, unit)).toBe(seconds);
  });

  it.each([
    ['0', 'minutes'], ['10081', 'minutes'], ['169', 'hours'], ['1.5', 'hours'], ['-5', 'minutes'], ['', 'hours'], ['1e2', 'minutes'],
  ] as const)('refuses "%s" %s', (value, unit) => {
    expect(holdSeconds(value, unit)).toBeNull();
  });

  it.each([
    [60, '1 minute'], [600, '10 minutes'], [900, '15 minutes'], [5_400, '1 hour 30 minutes'], [86_400, '1 day'], [604_800, '7 days'], [90, '1 minute 30 seconds'],
  ])('%i seconds reads "%s"', (seconds, text) => {
    expect(formatHoldTime(seconds)).toBe(text);
  });
});

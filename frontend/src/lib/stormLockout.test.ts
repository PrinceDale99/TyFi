import { describe, expect, it } from 'vitest';
import {
  coverageStartLine,
  describeVaultError,
  formatManila,
  lockoutMessage,
  toStormAlert,
} from './stormLockout';

describe('describeVaultError', () => {
  it('explains #18 with the region', () => {
    expect(describeVaultError(new Error('HostError: Error(Contract, #18)'), 'Eastern_Visayas')).toBe(
      'Cover is paused in Eastern Visayas while a typhoon is approaching',
    );
  });

  it('explains #15, cover above the solvency cap', () => {
    expect(describeVaultError('Error(Contract, #15)')).toMatch(/cannot take on this much cover/);
  });

  it('explains #18 without a region', () => {
    expect(describeVaultError('Error(Contract, #18)')).toBe('Cover is paused in this region while a typhoon is approaching');
  });

  it('explains #19 as a waiting period', () => {
    expect(describeVaultError(new Error('Error(Contract, #19)'))).toMatch(/waiting period/);
  });

  it('explains #4 as waiting for co-op verification', () => {
    expect(describeVaultError(new Error('simulation failed: Error(Contract, #4)'))).toBe(
      'Your farm is waiting for co-op verification',
    );
  });

  it('returns null for other errors so callers keep their own message', () => {
    expect(describeVaultError(new Error('Error(Contract, #7)'))).toBeNull();
    expect(describeVaultError(new Error('network down'))).toBeNull();
    expect(describeVaultError(undefined)).toBeNull();
  });

  it('does not confuse #4 with #14 or #40', () => {
    expect(describeVaultError('Error(Contract, #14)')).toBeNull();
    expect(describeVaultError('Error(Contract, #40)')).toBeNull();
  });
});

describe('lockoutMessage', () => {
  it('turns vault symbols back into readable names', () => {
    expect(lockoutMessage('Central_Luzon')).toBe('Cover is paused in Central Luzon while a typhoon is approaching');
  });
});

describe('toStormAlert', () => {
  it('decodes the vault struct, including bigint timestamps', () => {
    expect(
      toStormAlert({ typhoon_id: 'ODETTE', set_at: 100n, expires_at: 200n, set_by: 'GABC' }),
    ).toEqual({ typhoonId: 'ODETTE', setAt: 100, expiresAt: 200, setBy: 'GABC' });
  });

  it('treats None and malformed values as no alert', () => {
    expect(toStormAlert(undefined)).toBeNull();
    expect(toStormAlert(null)).toBeNull();
    expect(toStormAlert('x')).toBeNull();
    expect(toStormAlert({ typhoon_id: 'X' })).toBeNull();
    expect(toStormAlert({ expires_at: 0 })).toBeNull();
  });
});

describe('formatManila', () => {
  it('always renders Philippine time, whatever the browser zone', () => {
    // 2026-12-22 09:35 UTC is 17:35 in Manila (UTC+8).
    const ts = Date.UTC(2026, 11, 22, 9, 35) / 1000;
    expect(formatManila(ts)).toBe('Dec 22, 2026, 5:35 PM PHT');
  });

  it('rolls over midnight in Manila, not UTC', () => {
    // 2026-12-22 17:00 UTC is already 01:00 on the 23rd in Manila.
    expect(formatManila(Date.UTC(2026, 11, 22, 17, 0) / 1000)).toBe('Dec 23, 2026, 1:00 AM PHT');
  });
});

describe('coverageStartLine', () => {
  const now = Date.UTC(2026, 11, 22, 0, 0);
  const later = Date.UTC(2026, 11, 22, 9, 35) / 1000;
  const earlier = Date.UTC(2026, 11, 20, 9, 35) / 1000;

  it('says when cover starts for a future time', () => {
    expect(coverageStartLine(later, now)).toBe('Coverage starts Dec 22, 2026, 5:35 PM PHT');
  });

  it('says cover is active once the time has passed', () => {
    expect(coverageStartLine(earlier, now)).toBe('Coverage active since Dec 20, 2026, 5:35 PM PHT');
  });

  it('shows nothing for a policy bought before the upgrade (no key)', () => {
    expect(coverageStartLine(null, now)).toBeNull();
    expect(coverageStartLine(undefined, now)).toBeNull();
  });

  it('never prints "Invalid Date" for garbage values', () => {
    for (const bad of [0, -5, NaN, Infinity]) {
      expect(coverageStartLine(bad, now)).toBeNull();
    }
    expect(coverageStartLine(later, now)).not.toMatch(/Invalid/);
  });
});

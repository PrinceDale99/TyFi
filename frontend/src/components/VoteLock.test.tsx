import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { canUnlock, ledgerTime, NO_LOCK, toVoteLock, unlockLedgerAfterVote } from '../lib/voteLock';
import { LockedSharesPanel, LockedStakeNote, VoteLockConfirm } from './VoteLock';

const lock = { shares: 1_250_000_000, unlockLedger: 1_000 };
const noop = () => {};

describe('vote lock', () => {
  it('decodes the contract’s answer, and None as no lock', () => {
    expect(toVoteLock({ shares: 1_250_000_000n, unlock_ledger: 1_000n })).toEqual(lock);
    expect(toVoteLock(null)).toEqual(NO_LOCK);
    expect(toVoteLock(undefined)).toEqual(NO_LOCK);
  });

  it('unlocks only after the deadline ledger, like the contract', () => {
    expect([999, 1_000, 1_001].map(l => canUnlock(lock, l))).toEqual([false, false, true]);
    expect(canUnlock(NO_LOCK, 5_000)).toBe(false);
  });

  it('keeps the latest deadline when voting on several proposals', () => {
    expect(unlockLedgerAfterVote(NO_LOCK, 700)).toBe(700);
    expect(unlockLedgerAfterVote(lock, 700)).toBe(1_000);
    expect(unlockLedgerAfterVote(lock, 1_500)).toBe(1_500);
  });

  it('estimates ledger times at 5 seconds each', () => {
    expect(ledgerTime(1_012, 1_000, 0)).toBe(60_000);
  });
});

describe('before voting', () => {
  it('says how much is locked, until when, and how to get it back', () => {
    const html = renderToStaticMarkup(
      <VoteLockConfirm support proposalId={3} walletShares={500_000_000} lock={lock} deadlineLedger={2_000} currentLedger={1_500} onConfirm={noop} onCancel={noop} />,
    );
    expect(html).toContain('175 vTYFI');
    expect(html).toMatch(/locked in the DAO until about/);
    expect(html).toMatch(/20\d\d/);
    expect(html).toContain('Get my shares back');
  });
});

describe('getting shares back', () => {
  const panel = (currentLedger: number, l = lock) =>
    renderToStaticMarkup(<LockedSharesPanel lock={l} currentLedger={currentLedger} busy={false} onUnlock={noop} />);

  it('shows the button disabled until voting ends', () => {
    expect(panel(1_000)).toMatch(/<button disabled=""/);
    expect(panel(1_000)).toContain('Unlocks about');
    expect(panel(1_001)).not.toContain('disabled=""');
    expect(panel(1_001)).toContain('125 vTYFI locked');
  });

  it('is hidden when nothing is locked', () => {
    expect(panel(1_001, NO_LOCK)).toBe('');
    expect(renderToStaticMarkup(<LockedStakeNote lockedXlm={0} />)).toBe('');
    expect(renderToStaticMarkup(<LockedStakeNote lockedXlm={12.5} />)).toContain('12.5 XLM locked');
  });
});

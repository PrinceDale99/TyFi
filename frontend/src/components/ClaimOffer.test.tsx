import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { claimedToShow, payoutToShow, toVaultPayout } from '../lib/claimAmount';
import { ClaimOffer } from './ClaimOffer';

/** The weather feed says 60% of 250 XLM. */
const feed = { xlm: 150, percent: 60 };
const render = (vault: ReturnType<typeof toVaultPayout>) =>
  renderToStaticMarkup(<ClaimOffer amount={payoutToShow(vault, feed)} formatPhp={x => `P${x}`} onClaim={() => {}} />);

describe('claim amount', () => {
  it('shows the vault’s figure when the weather feed disagrees', () => {
    const html = render(toVaultPayout(2_000_000_000n, 2_500_000_000n));
    expect(html).toContain('Claim 200 XLM (80% Payout)');
    expect(html).toContain('P200');
    expect(html).not.toMatch(/150|60%|Estimate/);
  });

  it('keeps fractions of an XLM', () => {
    expect(render(toVaultPayout(2_125_000_000n, 2_500_000_000n))).toContain('Claim 212.5 XLM (85% Payout)');
  });

  it('labels the figure as an estimate when the simulation gives no amount', () => {
    expect(toVaultPayout(undefined, 2_500_000_000n)).toBeNull();
    const html = render(null);
    expect(html).toContain('Claim 150 XLM (60% Payout)');
    expect(html).toContain('Estimate only');
  });

  it('shows a paid claim with the vault’s amount, or marks it as estimated', () => {
    expect(claimedToShow(200, 150)).toMatchObject({ xlm: 200, estimated: false });
    expect(claimedToShow(undefined, 150)).toMatchObject({ xlm: 150, estimated: true });
  });
});

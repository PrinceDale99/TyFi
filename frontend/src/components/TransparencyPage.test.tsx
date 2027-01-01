import i18n from '../i18n.ts';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import seed from '../../../functions/data/transparency-seed.json';
import type { ChainEvent } from '../lib/chainEventDecode';
import { FAILED, holdKey, type Timeline } from '../lib/transparency';
import { TransparencyView, type TransparencyViewProps } from './TransparencyPage';

const events = [...(seed.events as ChainEvent[])].reverse();
const NOW = Date.parse('2027-01-01T05:00:00Z');
const base: Timeline = { events, stored: true, backend: 'ok', failed: false, savedRecordsOnly: false, truncated: false, lastUpdatedAt: '2027-01-01T04:59:00.000Z', gaps: [] };
const nothing: Timeline = { ...base, events: null, stored: false, backend: 'loading', lastUpdatedAt: null };
const open = Object.fromEntries(events.filter((e) => e.type === 'hold_created').map((e) => [holdKey(e), { hold: { createdAt: Date.parse(e.at) / 1000, releaseAt: e.data.releaseAt!, cancelled: false }, claimable: true }]));

const html = (timeline: Partial<Timeline>, over: Partial<TransparencyViewProps> = {}) =>
  renderToStaticMarkup(<TransparencyView timeline={{ ...base, ...timeline }} alerts={{ Bicol_Region: null, Eastern_Visayas: null }} holds={open} disputeWindow={600} nowMs={NOW} onRetry={() => {}} {...over} />);
const count = (s: string, part: string | RegExp) => s.split(part).length - 1;

afterEach(async () => { await i18n.changeLanguage('en'); });

describe('transparency page', () => {
  it('shows every Week 1-2 entry with a link to its transaction', () => {
    const page = html({});
    for (const e of events.filter((x) => x.type !== 'consensus_reached' && x.type !== 'storm_alert_cleared')) expect(page).toContain(`https://stellar.expert/explorer/testnet/tx/${e.txHash}`);
    expect(page).toContain('Stellar Testnet. Test funds only, no real value.');
    expect(page).toContain('No active storm alerts');
    expect(page).toContain('Window ended, open for claims');
    expect(page).not.toContain(' Released<');
    expect(page).toContain('Cancelled by guardians');
    expect(page).toContain('Amount paid: 212.5 XLM');
    expect(page).toContain('Reported damage: 85%');
    expect(page).toContain('Review period for new reports: 10 minutes');
    expect(page).toContain('Dec 25, 2026, 5:43 PM PHT');
    expect(count(page, 'Month 1')).toBe(3); // two claims and one verification
  });

  it('shortens farmer addresses', () => {
    const page = html({});
    expect(page).toContain('GBF7…I7KM');
    for (const e of events) if (e.data.farmer) expect(page).not.toContain(e.data.farmer);
  });

  it('has nothing that can sign or send', () => {
    expect(html({})).not.toMatch(/<form|<input|connect wallet/i);
    expect(html({})).not.toContain('<button');
  });

});

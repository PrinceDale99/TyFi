import i18n from '../i18n.ts';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import seed from '../../../functions/data/transparency-seed.json';
import type { ChainEvent } from '../lib/chainEventDecode';
import { FAILED, holdKey, type Timeline } from '../lib/transparency';
import { TransparencyView, type TransparencyViewProps } from './TransparencyPage';

const events = [...(seed.events as ChainEvent[])].reverse();
const NOW = Date.parse('2027-01-01T05:00:00Z');
const base: Timeline = { events, stored: true, backend: 'ok', failed: false, savedRecordsOnly: false, truncated: false, lastUpdatedAt: '2027-01-01T04:59:00.000Z', gaps: [], savedUntil: null, recentRead: false };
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
    expect(page).toContain('Review period ended: Dec 25, 2026, 5:53 PM PHT');
    expect(page).not.toContain('Review period ends');
    expect(count(page, 'Month 1')).toBe(3); // two claims and one verification
  });

  it('shortens farmer addresses', () => {
    const page = html({});
    expect(page).toContain('GBF7…I7KM');
    for (const e of events) if (e.data.farmer) expect(page).not.toContain(e.data.farmer);
  });

  it('says in words whether a farmer was verified or removed', () => {
    const [first] = events.filter((e) => e.type === 'farmer_verified');
    const card = (isVerified: boolean) => html({ events: [{ ...first, data: { ...first.data, isVerified } }] });
    expect(card(true)).toContain(' Verified<');
    expect(card(true)).not.toContain('Verification removed');
    expect(card(false)).toContain(' Verification removed<');
    expect(card(false)).not.toContain(' Verified<');
  });

  it('has nothing that can sign or send', () => {
    expect(html({})).not.toMatch(/<form|<input|connect wallet/i);
    expect(html({})).not.toContain('<button');
  });

  it('loading, empty and failed look different', () => {
    const loading = html(nothing, { alerts: null, disputeWindow: null });
    expect(loading).toContain('Loading…');
    expect(loading).not.toMatch(/No active|No paid|Unavailable/);
    // An alert that has not expired is not called "unavailable" while the vault is still being read.
    const running = events.filter((e) => e.type === 'storm_alert_set').slice(0, 1).map((e) => ({ ...e, data: { expiresAt: NOW / 1000 + 60 } }));
    expect(html({ events: running }, { alerts: null })).not.toContain('unavailable');

    const empty = html({ events: [] });
    for (const s of ['No active storm alerts', 'No payouts are being held now', 'No cancellations', 'No verifications', 'No paid claims']) expect(empty).toContain(s);

    const failed = html({ ...nothing, backend: 'down', failed: true }, { alerts: { Bicol_Region: FAILED }, disputeWindow: FAILED });
    expect(count(failed, 'Try again')).toBe(5);
    expect(failed).toContain('Could not check: Bicol Region');
    expect(failed).toContain('Review period for new reports: Unavailable');
    expect(failed).not.toMatch(/No active|No paid|No payouts/);
  });

  it('never says "no alerts" when a region could not be checked', () => {
    const page = html({}, { alerts: { Bicol_Region: FAILED, Eastern_Visayas: null } });
    expect(page).toContain('Could not check: Bicol Region');
    expect(page).not.toContain('No active storm alerts');
  });

  it('explains a slow or stopped backend, saved records and gaps', () => {
    expect(html({ backend: 'slow', stored: false })).toContain('Older entries are still loading');
    expect(html({ backend: 'down', stored: false })).toContain('Only events from the last 7 days are shown');
    expect(html({ backend: 'down' })).toContain('may be out of date');
    expect(html({ savedRecordsOnly: true })).toContain('Showing saved records');
    expect(html({ gaps: [{ fromLedger: 5, toLedger: 9 }] })).toContain('Events in ledgers 5 to 9 were not recorded');
  });

  it('shows all entries from the page’s own saved records, and says until when, while the backend is down', () => {
    const down: Partial<Timeline> = { backend: 'down', stored: false, savedUntil: seed.savedAt, recentRead: true };
    const page = html(down);
    expect(count(page, '<li')).toBe(count(html({}), '<li'));
    expect(page).toContain('Showing saved records up to Jan 1, 2027, 12:37 PM PHT and the last 7 days');
    expect(page).not.toContain('Only events from the last 7 days');
    expect(page).toContain('Saved record');
    expect(html({ ...down, recentRead: false })).toContain('newer events could not be read');
    expect(html({ ...down, gaps: [{ fromLedger: 5, toLedger: 9 }] })).toContain('Events in ledgers 5 to 9 cannot be shown until our server answers');
  });

  it('shows a countdown and an active alert in words', () => {
    const at = '2027-01-01T04:55:00.000Z';
    const created: ChainEvent = { ...events.find((e) => e.type === 'hold_created')!, id: '0099999999999999999-0000000000', at, typhoonId: 'PAENG', data: { releaseAt: NOW / 1000 + 125 } };
    const page = html({ events: [created] }, {
      alerts: { Bicol_Region: { typhoonId: 'PAENG', setAt: NOW / 1000 - 60, expiresAt: NOW / 1000 + 3600, setBy: 'G' } },
      holds: { [holdKey(created)]: { hold: { createdAt: Date.parse(at) / 1000, releaseAt: NOW / 1000 + 125, cancelled: false }, claimable: false } },
    });
    expect(page).toContain('Time left: 2m 05s');
    expect(page).toContain('Review period ends: Jan 1, 2027');
    expect(page).not.toContain('Review period ended');
    expect(page).toContain(' On hold<');
    expect(page).toContain('Storm alert for Bicol Region, storm PAENG.');
    expect(page).toContain('transaction is not in our records yet');
  });

  it.each(['tl', 'ceb', 'war'])('has no English left over and no missing text in %s', async (lang) => {
    await i18n.changeLanguage(lang);
    const page = html({});
    expect(page).not.toContain('transparency.');
    expect(page).not.toMatch(/Paid claims|Farmer verifications|Amount paid|On hold|{{/);
  });
});

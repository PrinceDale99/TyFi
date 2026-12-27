import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { NO_PRICES, STORM_UNKNOWN } from '../lib/marketFeeds';
import { RecentProposals } from './RecentProposals';

vi.mock('lightweight-charts', () => ({ createChart: vi.fn(), ColorType: {}, CandlestickSeries: {} }));
// The translation service loads Firebase, which needs a browser.
vi.mock('../services/aiService', () => ({ translateText: vi.fn() }));

const { MarketPanel } = await import('./MarketWidget');
const { PoolFigures } = await import('./VaultAnalytics');

describe('screens when a source fails', () => {
  it('the market panel says unavailable and links to PAGASA', () => {
    const html = renderToStaticMarkup(
      <MarketPanel prices={NO_PRICES} storm={STORM_UNKNOWN} summary={STORM_UNKNOWN.summary} isLoading={false} />,
    );
    expect(html.match(/>Unavailable</g)).toHaveLength(2);
    expect(html).not.toContain('₱');
    expect(html).toContain('Storm information unavailable');
    expect(html).toContain('href="https://bagong.pagasa.dost.gov.ph/"');
    expect(html).not.toMatch(/no active/i);
  });

  it('the vault figures say unavailable instead of zero', () => {
    const html = renderToStaticMarkup(<PoolFigures pool={null} subsidy={null} coverage={null} />);
    expect(html.match(/>Unavailable</g)).toHaveLength(4);
    expect(html).not.toContain('XLM');
  });

  it('proposals that cannot be read are not replaced by examples', () => {
    expect(renderToStaticMarkup(<RecentProposals proposals={null} />)).toContain('unavailable');
    expect(renderToStaticMarkup(<RecentProposals proposals={[]} />)).toContain('no proposals yet');
    const html = renderToStaticMarkup(<RecentProposals proposals={[{ id: 1, description: 'Longer hold', status: 'Failed' }]} />);
    expect(html).toContain('Proposal #1');
    expect(html).toContain('Did not pass');
  });
});

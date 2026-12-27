import { describe, expect, it } from 'vitest';
import { formatCropPrice, loadCropPrices, loadStormStatus } from './marketFeeds';

const down = async () => { throw new Error('source is down'); };

describe('crop prices', () => {
  it('shows the price the source sent', async () => {
    expect(await loadCropPrices(async () => ({ data: { rice: 45.5, corn: 21 } }))).toEqual({ rice: 45.5, corn: 21 });
    expect(formatCropPrice(45.5)).toBe('₱45.50');
  });

  it('is unavailable when the source fails, never a fixed price', async () => {
    expect(await loadCropPrices(down)).toEqual({ rice: null, corn: null });
    expect(formatCropPrice(null)).toBe('Unavailable');
  });

  it('keeps the crop that works when only one is missing', async () => {
    expect(await loadCropPrices(async () => ({ data: { rice: 45.5, corn: null } }))).toEqual({ rice: 45.5, corn: null });
  });
});

describe('storm status', () => {
  it('is unknown when the source fails or gives no clear answer', async () => {
    const answers = [down, async () => ({}), async () => ({ data: { status: 'unknown' } }), async () => ({ data: { title: 'No active storms' } })];
    for (const answer of answers) {
      const storm = await loadStormStatus(answer);
      expect(storm.status).toBe('unknown');
      expect(`${storm.title} ${storm.summary}`).not.toMatch(/no active|no storm|no severe/i);
      expect(storm.summary).toContain('PAGASA');
    }
  });

  it('passes on what PAGASA says', async () => {
    const storm = await loadStormStatus(async () => ({ data: { status: 'none', title: 'T', summary: 'S', date: 'D' } }));
    expect(storm).toEqual({ status: 'none', title: 'T', summary: 'S', date: 'D' });
  });
});

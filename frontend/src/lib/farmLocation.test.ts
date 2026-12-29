import { describe, expect, it } from 'vitest';
import { hasFarmLocation } from './farmLocation';

describe('hasFarmLocation', () => {
  it('needs both numbers', () => {
    expect(hasFarmLocation({})).toBe(false);
    expect(hasFarmLocation({ latitude: 13.4 })).toBe(false);
    expect(hasFarmLocation({ latitude: NaN, longitude: 123 })).toBe(false);
    expect(hasFarmLocation({ latitude: 13.4, longitude: 123.4 })).toBe(true);
    expect(hasFarmLocation({ latitude: 0, longitude: 0 })).toBe(true);
  });
});

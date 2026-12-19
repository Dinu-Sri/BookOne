import { describe, expect, it } from 'vitest';
import { iconLetter, letterIconSvg } from '../src/lib/letter-icon';

describe('default browser icon', () => {
  it('uses the first letter or digit of the shop name', () => {
    expect(iconLetter('WatercolorLK')).toBe('W');
    expect(iconLetter('  "best" buys')).toBe('B');
    expect(iconLetter('7 Seas')).toBe('7');
    expect(iconLetter('—')).toBe('S');
  });

  it('draws the main colour with readable text and escapes nothing unsafe in', () => {
    const svg = letterIconSvg('<x>', '#1E4D7B');
    expect(svg).toContain('fill="#1e4d7b"');
    expect(svg).toContain('fill="#ffffff"');
    expect(svg).not.toContain('<x>');
    expect(letterIconSvg('Shop', '#fde68a')).toContain('fill="#111111"');
    expect(letterIconSvg('Shop', 'red;')).toContain('fill="#1f5fbf"');
  });
});

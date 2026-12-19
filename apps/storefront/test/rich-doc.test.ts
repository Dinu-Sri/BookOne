import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { pageHref, pageImage, RichDocView } from '@/templates/mobile-shop/rich-doc';
import type { RichDoc } from '@/lib/types';

const T = '11111111-1111-1111-1111-111111111111';
const M = '22222222-2222-2222-2222-222222222222';

describe('website pages on the shop (design section 18)', () => {
  it('draws a page document as elements, with text escaped', () => {
    const doc = {
      v: 1,
      blocks: [
        { type: 'h2', runs: [{ text: 'Returns <script>alert(1)</script>' }] },
        { type: 'p', runs: [{ text: 'Within ' }, { text: '7 days', b: true }, { text: '\nCall us', i: true }] },
        { type: 'ul', items: [[{ text: 'Unused' }], [{ text: 'Boxed', u: true }]] },
        { type: 'quote', runs: [{ text: 'Easy', href: 'https://example.lk' }] },
        { type: 'table', head: true, rows: [[[{ text: 'Area' }], [{ text: 'Fee' }]], [[{ text: 'Colombo' }], [{ text: '350' }]]] },
        { type: 'img', id: M, w: 800, h: 600, alt: 'Van', url: `https://shop.example/api/commerce/media/${T}/s_${M}/${M}.webp` },
        { type: 'hr' },
      ],
    } as RichDoc;
    const html = renderToStaticMarkup(createElement(RichDocView, { doc }));
    expect(html).toContain('<h2>Returns &lt;script&gt;alert(1)&lt;/script&gt;</h2>');
    expect(html).toContain('<strong>7 days</strong>');
    expect(html).toContain('<br/>');
    expect(html).toContain('<a href="https://example.lk" target="_blank" rel="noopener noreferrer nofollow">Easy</a>');
    expect(html).toContain('<th scope="col">Area</th>');
    expect(html).toContain(`src="https://shop.example/api/commerce/media/${T}/s_${M}/${M}.webp"`);
    expect(html).not.toMatch(/<script/);
  });

  it('drops unsafe links, outside pictures and unknown blocks even if the API sent them', () => {
    const doc = {
      v: 1,
      blocks: [
        { type: 'p', runs: [{ text: 'x', href: 'javascript:alert(1)' }] },
        { type: 'img', id: M, w: 1, h: 1, alt: '', url: 'https://evil.example/x.png' },
        { type: 'html', html: '<img src=x onerror=alert(1)>' },
      ],
    } as unknown as RichDoc;
    const html = renderToStaticMarkup(createElement(RichDocView, { doc }));
    expect(html).toBe('<div class="sh-prose"><p>x</p></div>');
  });

  it('checks links and picture addresses', () => {
    for (const bad of ['javascript:x', '//evil.example', 'data:text/html,x', 'vbscript:x', 'https://a\\b', '']) expect(pageHref(bad), bad).toBeNull();
    expect(pageHref('/pages/size-guide')).toBe('/pages/size-guide');
    expect(pageHref('mailto:a@b.lk')).toBe('mailto:a@b.lk');
    expect(pageImage(`http://localhost:3000/api/commerce/media/${T}/s_${M}/${M}.webp`)).not.toBeNull();
    expect(pageImage(`https://shop.example/api/commerce/media/${T}/p_${M}/${M}.webp`)).toBeNull();
    expect(pageImage('https://evil.example/x.png')).toBeNull();
  });
});

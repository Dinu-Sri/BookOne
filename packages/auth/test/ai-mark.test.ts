import { createRequire } from 'node:module';
import path from 'node:path';
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';

// The AI mark "Orbit" (docs/AI_AGENTS_DESIGN.md 3.6): which state a run shows, and that the mark stays decorative.
const { AiMark, runFailed, runMarkState } = await import('@/components/ai/ai-mark');

const webRequire = createRequire(path.resolve(__dirname, '../../../apps/web/package.json'));
const { renderToStaticMarkup } = webRequire('react-dom/server') as typeof import('react-dom/server');

const text = { type: 'text' as const };
const reading = { type: 'tool' as const, chip: {} };
const read = { type: 'tool' as const, chip: { preview: '{"period":"Dec 2026"}' } };

describe('runMarkState: what the mark shows during a run', () => {
  it('thinks until something comes back', () => {
    expect(runMarkState(true, undefined, null)).toBe('thinking');
  });

  it('shows tool while a report is being read, and thinks again once it is read', () => {
    expect(runMarkState(true, reading, null)).toBe('tool');
    expect(runMarkState(true, read, null)).toBe('thinking');
  });

  it('shows writing while answer text arrives', () => {
    expect(runMarkState(true, text, null)).toBe('writing');
  });

  it('after the run: the done or error flash, then idle', () => {
    expect(runMarkState(false, text, 'done')).toBe('done');
    expect(runMarkState(false, text, 'error')).toBe('error');
    expect(runMarkState(false, text, null)).toBe('idle');
  });

  it('a flash left over from the last run never shows while a new run goes', () => {
    expect(runMarkState(true, undefined, 'done')).toBe('thinking');
  });
});

describe('runFailed: which finished runs show the "something failed" mascot', () => {
  it('a provider or server error is a failure', () => {
    expect(runFailed('error')).toBe(true);
  });

  it('an answer, a stop by the person and the month limit are not', () => {
    expect(runFailed('done')).toBe(false);
    expect(runFailed('stopped')).toBe(false);
    expect(runFailed('over_budget')).toBe(false);
  });
});

describe('AiMark markup', () => {
  it('is a decorative 96-unit svg at the asked size, drawn by script after mount', () => {
    const html = renderToStaticMarkup(createElement(AiMark, { size: 20, state: 'thinking' }));
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('viewBox="0 0 96 96"');
    expect(html).toContain('width="20"');
    expect(html).toContain('class="ai-mark"');
  });
});

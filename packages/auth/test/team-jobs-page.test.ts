import { describe, expect, it } from 'vitest';
import { jobToShow } from '../../../apps/web/src/lib/job-descriptions';

/** Company → Team → Jobs: which job's permission grid opens (staging 2026-12-10: an unknown ?role= crashed the page). */
describe('jobToShow', () => {
  const jobs = [
    { id: 'a', slug: 'owner' },
    { id: 'b', slug: 'cashier' },
  ];
  it('opens the job in the link when it is a job of this company', () => {
    expect(jobToShow(jobs, 'a')).toBe('a');
  });
  it('falls back to Cashier for a job of another company or an old link', () => {
    expect(jobToShow(jobs, '00000000-0000-4000-8000-000000000000')).toBe('b');
    expect(jobToShow(jobs, undefined)).toBe('b');
  });
  it('falls back to the first job without a Cashier, and to nothing without jobs', () => {
    expect(jobToShow([{ id: 'x', slug: 'owner' }], 'zzz')).toBe('x');
    expect(jobToShow([], 'zzz')).toBe('');
  });
});

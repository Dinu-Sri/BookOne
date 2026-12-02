import type { Certificate } from '../src/lab/certificate';

export const goodCertificate = (sha: string): Certificate => ({
  productSha: sha,
  productVersion: '2.39.0',
  coreguardVersion: '2.1.0',
  rulesetHash: 'h',
  ciRunUrl: null,
  createdAt: '2026-12-02T15:00:00.000Z',
  body: {
    suites: ['migrate', 'guards', 'flows', 'detectors', 'pilot'].map((name) => ({ name, outcome: 'passed' })),
    gate: { baseSha: 'c'.repeat(40), headSha: sha, passed: true, rules: [] },
  },
});

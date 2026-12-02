/** Build certificate (guide Step 6): what the lab and the gate found for one commit. Pure, so it can be unit-tested. */
export type Suite = {
  name: string;
  /** `blocked` = could not run. It is never counted as passed. */
  outcome: 'passed' | 'failed' | 'blocked';
  passed?: number;
  failed?: number;
  skipped?: number;
  detail?: string;
};
export type GateReport = { baseSha: string; headSha: string; passed: boolean; rules: Array<{ rule: string; outcome: string }> };
export type Certificate = {
  productSha: string;
  productVersion: string;
  coreguardVersion: string;
  rulesetHash: string;
  ciRunUrl: string | null;
  createdAt: string;
  body: { suites: Suite[]; gate: GateReport };
};

type VitestJson = { numTotalTests: number; numPassedTests: number; numFailedTests: number; numPendingTests: number; numTodoTests?: number; success: boolean };

/** A suite passes only when something ran, nothing failed and nothing was skipped. */
export function suiteFromVitest(name: string, report: VitestJson | null): Suite {
  if (!report) return { name, outcome: 'failed', detail: 'No test report was written.' };
  const skipped = report.numPendingTests + (report.numTodoTests ?? 0);
  const counts = { passed: report.numPassedTests, failed: report.numFailedTests, skipped };
  if (report.numTotalTests === 0) return { name, outcome: 'blocked', ...counts, detail: 'No test ran.' };
  if (!report.success || report.numFailedTests > 0) return { name, outcome: 'failed', ...counts };
  if (skipped > 0) return { name, outcome: 'blocked', ...counts, detail: `${skipped} tests were skipped.` };
  return { name, outcome: 'passed', ...counts };
}

const REQUIRED = ['migrate', 'guards', 'flows', 'detectors', 'pilot'];
const SHA = /^[0-9a-f]{40}$/;

/** Why there can be no certificate; empty when there can. Suites of later steps may be blocked, the required ones may not. */
export function certificateProblems(productSha: string, suites: readonly Suite[], gate: GateReport | null): string[] {
  const problems: string[] = [];
  if (!SHA.test(productSha)) problems.push('The commit is not known.');
  if (!gate) problems.push('There is no gate report.');
  else {
    if (!gate.passed) problems.push('The gate did not pass.');
    if (gate.headSha !== productSha) problems.push('The gate report is for another commit.');
  }
  for (const s of suites) if (s.outcome === 'failed') problems.push(`Suite ${s.name} failed.`);
  for (const name of REQUIRED) if (suites.find((s) => s.name === name)?.outcome === 'blocked' || !suites.some((s) => s.name === name)) problems.push(`Suite ${name} did not run.`);
  return problems;
}

/** Accepts only a complete certificate of this very build. Throws a plain message otherwise. */
export function readCertificate(text: string, productSha: string): Certificate {
  const c = JSON.parse(text) as Certificate;
  if (c.productSha !== productSha) throw new Error(`The certificate is for build ${String(c.productSha).slice(0, 7)}, not ${productSha.slice(0, 7)}.`);
  const problems = certificateProblems(productSha, c.body?.suites ?? [], c.body?.gate ?? null);
  if (problems.length) throw new Error(`The certificate is not valid: ${problems.join(' ')}`);
  if (!c.productVersion || !c.coreguardVersion || !c.rulesetHash || Number.isNaN(Date.parse(c.createdAt))) throw new Error('The certificate is incomplete.');
  return c;
}

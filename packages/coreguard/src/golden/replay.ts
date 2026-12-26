/**
 * Runs a golden company through a driver and compares each event with the answer key (guide Step 9).
 * The driver uses the real BookOne actions and lives outside this package (CI-8).
 */
import { compareJournal, compareStock } from './compare';
import type { Golden, GoldenEvent, Line, StockLine } from './dsl';
import { refusalMatches } from './refusals';

export type DriverResult = { status: 'done' } | { status: 'refused'; reason: string };

export interface GoldenDriver {
  perform(event: GoldenEvent): Promise<DriverResult>;
}

export interface Probe {
  /** What was posted and what moved in stock since the last call; `day` holds back entries dated later than it. */
  take(day?: string): Promise<{ journal: Line[]; stock: StockLine[] }>;
  /** Differences at a month end. `skipped`: events BookOne did not do. */
  snapshot(date: string, skipped: ReadonlySet<string>): Promise<string[]>;
}

/** An event where BookOne and the key differ. Without a waiver it is an open difference: shown, never hidden. */
export interface GoldenGap {
  code: string;
  events: string[];
  text: string;
  waiver: { id: string; expires: string } | null;
  /** The books can be made right with a second entry, which the replay enters. It still counts as a difference, not as a pass. */
  byHand?: boolean;
}

export interface CompanyReport {
  code: string;
  name: string;
  key: 'draft' | 'signed';
  events: number;
  passed: number;
  knownGaps: number;
  openGaps: number;
  waiting: number;
  failures: string[];
}

export async function replay(input: {
  golden: Golden;
  driver: GoldenDriver;
  probe: Probe;
  gaps: readonly GoldenGap[];
  /** Event id → which waiting or missing event it builds on. */
  after: Readonly<Record<string, string>>;
  /** Modules BookOne has now: an event that needs one of these is entered, not left waiting. */
  built?: ReadonlySet<string>;
  /** The real date: the replay runs with the clock of the scenario. */
  today: string;
}): Promise<CompanyReport> {
  const { golden, driver, probe, after, today } = input;
  const { company, events } = golden.scenario;
  const report: CompanyReport = {
    code: company.code, name: company.name, key: golden.expected.answerKey.status,
    events: events.length, passed: 0, knownGaps: 0, openGaps: 0, waiting: 0, failures: [],
  };
  const skipped = new Set<string>();
  const fail = (id: string, text: string) => report.failures.push(`${company.code} ${id}: ${text}`);

  for (const event of events) {
    if ((event.requiresModule && !input.built?.has(event.requiresModule)) || after[event.id]) {
      report.waiting += 1;
      skipped.add(event.id);
      continue;
    }
    const key = golden.expected.events.find((e) => e.id === event.id)!;
    let result: DriverResult;
    try {
      result = await driver.perform(event);
    } catch (error) {
      // The replay itself broke: never a refusal, so never a pass.
      fail(event.id, `the replay could not enter it: ${(error as Error).message}`);
      await probe.take(event.performedOn);
      skipped.add(event.id);
      continue;
    }
    const { journal, stock } = await probe.take(event.performedOn);
    const problems: string[] = [];
    if (event.expect.outcome === 'rejected') {
      if (result.status !== 'refused') problems.push('it should have been refused, but it was accepted');
      else if (!refusalMatches(event, result.reason)) problems.push(`refused for another reason: ${result.reason}`);
      if (journal.length || stock.length) problems.push('something was posted');
    } else if (result.status === 'refused') {
      problems.push(`refused: ${result.reason}`);
    } else {
      problems.push(...compareJournal(key.journal ?? [], journal), ...compareStock(key.stock ?? [], stock));
    }
    const gap = input.gaps.find((g) => g.code === company.code && g.events.includes(event.id));
    if (!gap) {
      if (problems.length) fail(event.id, problems.join('; '));
      else report.passed += 1;
    } else if (gap.byHand ? problems.length : false) {
      fail(event.id, problems.join('; '));
    } else if (!gap.byHand && !problems.length) {
      fail(event.id, 'passes now. Take it off the list of gaps.');
    } else if (!gap.byHand && journal.length) {
      // A gap that posts something else would make every later balance wrong too.
      fail(event.id, `listed as a gap, but BookOne posts something different: ${problems.join('; ')}`);
    } else {
      if (!gap.byHand) skipped.add(event.id);
      if (!gap.waiver) report.openGaps += 1;
      else if (gap.waiver.expires >= today) report.knownGaps += 1;
      else fail(event.id, `${gap.waiver.id} has expired (${gap.waiver.expires}).`);
    }
  }
  for (const date of Object.keys(golden.expected.snapshots)) {
    for (const d of await probe.snapshot(date, skipped)) fail(`month end ${date}`, d);
  }
  return report;
}

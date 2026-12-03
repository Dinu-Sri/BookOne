/** Golden companies (guide §6.3): the files as delivered, typed. No BookOne imports (CI-8). */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const GOLDEN_DIR = path.resolve(__dirname, '../../golden');

export interface GoldenAccount {
  code: string;
  name: string;
  type: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
  normalSide: 'debit' | 'credit';
  custom: boolean;
}

export interface GoldenCompany {
  code: string;
  name: string;
  vatRegistered: boolean;
  parties: { id: string; kind: string; name: string }[];
  products: { sku: string; name: string; unit: string; vat: string; note: string }[];
  locations: { code: string; name: string }[];
  accounts: GoldenAccount[];
}

export interface GoldenEvent {
  id: string;
  performedOn: string;
  date: string;
  type: string;
  summary: string;
  // What a user would enter; the shape depends on the type and is read by the driver.
  inputs: Record<string, any>;
  expect: { outcome: string; rejectReason?: string };
  requiresModule?: string;
}

export interface Line {
  date: string;
  account: string;
  party: string | null;
  debit: number;
  credit: number;
}

export interface StockLine {
  product: string;
  location: string | null;
  qty: number;
  value: number;
}

export interface ExpectedEvent {
  id: string;
  outcome: string;
  journal?: (Line & { cashFlowClass?: string | null })[];
  stock?: StockLine[];
}

export interface Snapshot {
  trialBalance: Record<string, { debit: number; credit: number }>;
  profitOrLossMonth: Record<string, number>;
  profitOrLossYearToDate: Record<string, number>;
  financialPosition: Record<string, number>;
  cashFlowMonth: Record<string, number>;
  arAging?: Record<string, { total: number }>;
  apAging?: Record<string, { total: number }>;
  vatMonth?: { outputTax: number; inputTax: number; netPayable: number };
  openAdvancesAndDeposits: { ref: string; party: string; gross: number }[];
}

export interface Golden {
  scenario: { company: GoldenCompany; events: GoldenEvent[] };
  expected: { answerKey: { status: 'draft' | 'signed' }; events: ExpectedEvent[]; snapshots: Record<string, Snapshot> };
}

export function goldenCodes(): string[] {
  return readdirSync(GOLDEN_DIR).filter((d) => d.startsWith('gc-')).sort().map((d) => d.slice(0, 6).toUpperCase());
}

export function loadGolden(code: string): Golden {
  const dir = readdirSync(GOLDEN_DIR).find((d) => d.startsWith(`${code.toLowerCase()}-`));
  if (!dir) throw new Error(`There is no golden company ${code}.`);
  const read = (file: string) => JSON.parse(readFileSync(path.join(GOLDEN_DIR, dir, file), 'utf8'));
  return { scenario: read('scenario.v1.json'), expected: read('expected.v1.json') };
}

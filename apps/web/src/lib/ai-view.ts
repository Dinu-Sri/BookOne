/**
 * How a chat shows in the AI panel (docs/AI_AGENTS_DESIGN.md section 3.3): what the person typed, the answer's text, and each
 * tool the assistant used as a quiet chip ("Read trial balance, 1 Nov 2026 – 30 Nov 2026"). Shared by the server (history)
 * and the panel (live stream), so both read the same.
 */
import type { Block } from '@bookone/ai';

export type AiChip = { id: string; name: string; label: string; preview?: string; isError?: boolean };
export type AiViewPart = { type: 'text'; text: string } | { type: 'tool'; chip: AiChip };
export type AiViewItem =
  | { kind: 'user'; id: string; text: string }
  | { kind: 'assistant'; id: string; parts: AiViewPart[]; model: string | null; note?: string };

const TOOL_NAMES: Record<string, string> = {
  trial_balance: 'Read trial balance',
  profit_and_loss: 'Read profit and loss',
  balance_sheet: 'Read balance sheet',
  cash_flow: 'Read cash flow',
  account_ledger: 'Read account ledger',
  find_accounts: 'Looked up accounts',
  search_transactions: 'Searched transactions',
  party_balances: 'Read balances',
  aging: 'Read aging',
  stock_levels: 'Read stock levels',
  vat_summary: 'Read VAT summary',
  assets_summary: 'Read fixed assets',
  bank_sessions: 'Read bank reconciliations',
  calculate: 'Calculated',
  search_docs: 'Searched the user guide',
};

function fmtDate(iso: unknown): string | null {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const d = new Date(`${iso}T00:00:00Z`);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** A short, plain label for a tool call. */
export function toolLabel(name: string, input: unknown): string {
  const base = TOOL_NAMES[name] ?? `Used ${name.replace(/_/g, ' ')}`;
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const from = fmtDate(i.from);
  const to = fmtDate(i.to) ?? fmtDate(i.as_of);
  const bits: string[] = [];
  if (typeof i.account === 'string' && i.account) bits.push(i.account);
  if (typeof i.side === 'string') bits.push(i.side === 'vendors' ? 'suppliers' : 'customers');
  if (typeof i.text === 'string' && i.text) bits.push(`"${i.text.slice(0, 40)}"`);
  if (typeof i.query === 'string' && i.query) bits.push(`"${i.query.slice(0, 40)}"`);
  if (name === 'calculate' && typeof i.operation === 'string') bits.push(i.operation);
  if (from && to) bits.push(`${from} – ${to}`);
  else if (to) bits.push(`as at ${to}`);
  return bits.length ? `${base}: ${bits.join(', ')}` : base;
}

const preview = (s: string) => (s.length > 600 ? `${s.slice(0, 599)}…` : s);

/** Stored messages → what the panel shows. Tool results attach to their chips; reasoning is never shown. */
export function toView(messages: { id: string; role: 'user' | 'assistant' | 'tool'; content: Block[]; model: string | null }[]): AiViewItem[] {
  const items: AiViewItem[] = [];
  const chips = new Map<string, AiChip>();
  let current: Extract<AiViewItem, { kind: 'assistant' }> | null = null;
  for (const m of messages) {
    if (m.role === 'user') {
      const text = m.content.filter((b) => b.type === 'text').map((b) => (b as { text: string }).text).join('\n');
      items.push({ kind: 'user', id: m.id, text });
      current = null;
      continue;
    }
    if (m.role === 'tool') {
      for (const b of m.content) {
        if (b.type !== 'tool_result') continue;
        const chip = chips.get(b.id);
        if (chip) {
          chip.preview = preview(b.content);
          chip.isError = Boolean(b.isError);
        }
      }
      continue;
    }
    if (!current) {
      current = { kind: 'assistant', id: m.id, parts: [], model: m.model };
      items.push(current);
    }
    current.model = m.model ?? current.model;
    for (const b of m.content) {
      if (b.type === 'text' && b.text.trim()) current.parts.push({ type: 'text', text: b.text });
      if (b.type === 'tool_call') {
        const chip: AiChip = { id: b.id, name: b.name, label: toolLabel(b.name, b.input) };
        chips.set(b.id, chip);
        current.parts.push({ type: 'tool', chip });
      }
    }
  }
  return items;
}

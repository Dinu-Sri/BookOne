/** Moving amounts between departments (roadmap item 14 DP3, guard G33): the entry a move becomes. No database here. */
import { NO_DEPARTMENT } from '@/lib/department-words';
import { centsText, journalCents } from '@/lib/general-journal';

export type MoveTarget = { department: string; amount: string };
export type MovePostingLine = { side: 'debit' | 'credit'; amount: string; departmentId?: string };
export const MAX_MOVE_TARGETS = 20;
export const DEPARTMENT_MOVE = 'department_move';

const idOf = (department: string) => (department === NO_DEPARTMENT ? undefined : department);

/** One line out of the department the amount is in, and one into each that gets a part. The account's normal side is the side that adds to it. */
export function moveLines(from: string, targets: MoveTarget[], normalSide: 'debit' | 'credit'): { ok: true; total: bigint; lines: MovePostingLine[] } | { ok: false; error: string } {
  if (!from) return { ok: false, error: 'Choose the department the amount is in now.' };
  const into: MovePostingLine[] = [];
  const seen = new Set<string>();
  let total = 0n;
  for (const [index, t] of targets.entries()) {
    const at = targets.length > 1 ? `Line ${index + 1}: ` : '';
    const cents = journalCents(t.amount);
    if (cents === null) return { ok: false, error: `${at}enter the amount as a number with up to two decimals.` };
    if (!t.department && !cents) continue;
    if (!t.department) return { ok: false, error: `${at}choose the department it moves to.` };
    if (!cents) return { ok: false, error: `${at}enter an amount.` };
    if (t.department === from) return { ok: false, error: `${at}choose another department than the one it is in now.` };
    if (seen.has(t.department)) return { ok: false, error: `${at}this department is already in the list.` };
    seen.add(t.department);
    total += cents;
    into.push({ side: normalSide, amount: centsText(cents), departmentId: idOf(t.department) });
  }
  if (into.length === 0) return { ok: false, error: 'Choose a department and an amount to move.' };
  return { ok: true, total, lines: [{ side: normalSide === 'debit' ? 'credit' : 'debit', amount: centsText(total), departmentId: idOf(from) }, ...into] };
}

export type DepartmentAmount = { department: string; cents: number };

/** What each department has now and after the move, in the order of `now`, then the new ones. */
export function afterMove(now: DepartmentAmount[], from: string, targets: MoveTarget[]): (DepartmentAmount & { after: number })[] {
  const change = new Map<string, number>();
  const add = (department: string, cents: number) => change.set(department, (change.get(department) ?? 0) + cents);
  for (const t of targets) {
    const cents = Number(journalCents(t.amount) ?? 0n);
    if (!from || !t.department || t.department === from || !cents) continue;
    add(from, -cents);
    add(t.department, cents);
  }
  const have = new Map(now.map((r) => [r.department, r.cents]));
  return [...new Set([...have.keys(), ...change.keys()])].map((department) => {
    const cents = have.get(department) ?? 0;
    return { department, cents, after: cents + (change.get(department) ?? 0) };
  });
}

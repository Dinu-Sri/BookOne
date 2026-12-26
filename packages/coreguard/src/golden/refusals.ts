/**
 * A refusal counts only for the reason the key gives. Left: words of the key's reason; right: what BookOne tells the user.
 * A reason that is not listed here never matches, so a new rejected event needs its line first.
 */
import type { GoldenEvent } from './dsl';

const REASONS: ReadonlyArray<readonly [key: RegExp, bookOne: RegExp]> = [
  [/COREGUARD G05/, /month is closed|closed month|locked/i],
  [/Set a cost for this product/, /has no cost.*Set the cost/i],
  [/Payer differs from the invoice's customer/, /reason and a reference/i],
  [/The money came from CUS-004/, /CUS-004/],
  [/would exceed the receipt/, /exceed|more than|left/i],
  [/money received before an invoice is a customer advance/, /under Advances as a customer advance/i],
  [/Operation key is required/, /form|open it again|reload/i],
  [/Refund exceeds the deposit balance/, /deposit/i],
  [/Refund exceeds the amount paid/, /exceeds the remaining value/i],
  [/Not enough stock/, /not enough|only .* (available|in stock)|negative stock|insufficient/i],
  [/needs 5 % WHT/, /needs 5 % WHT/],
];

export function refusalMatches(event: GoldenEvent, message: string): boolean {
  const rule = REASONS.find(([key]) => key.test(event.expect.rejectReason ?? ''));
  return Boolean(rule?.[1].test(message));
}

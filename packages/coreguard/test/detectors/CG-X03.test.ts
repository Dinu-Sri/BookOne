import { agentBook } from '../agent-fixture';
import { corrupt } from '../clean-company';
import { detector } from '../detector';

/** CG-X03: a finished run records its steps, and runs stop at the monthly AI limit (docs/AI_AGENTS_DESIGN.md sections 7 and 9). */
const planted = { empty: '', over: '' };

detector('CG-X03', [
  {
    name: 'finds a run that finished with no steps, and a run started after the limit was used',
    plant: async (h, c) => {
      const b = agentBook(c);
      const empty = b.run({ steps: 0, started: '2026-10-02 10:00:00+05:30', finished: '2026-10-02 10:01:00+05:30' });
      // The owner's limit is LKR 100; the first run used 150, so the second should not have started.
      const first = b.run({ agent: 'ask_books', cost: 150, started: '2026-11-10 10:00:00+05:30', finished: '2026-11-10 10:01:00+05:30' });
      const over = b.run({ agent: 'ask_books', status: 'failed', cost: 0, started: '2026-11-10 11:00:00+05:30', finished: '2026-11-10 11:00:30+05:30' });
      Object.assign(planted, { empty: empty.id, over: over.id });
      await corrupt(
        h,
        `${b.setup} INSERT INTO ai_settings(tenant_id, owner_budget_lkr) VALUES ('${c.tenant}', 100);
         ${empty.sql} ${first.sql} ${b.step(first.id)} ${over.sql}`,
      );
    },
    expect: () => [
      { subject: { kind: 'no_steps', run: planted.empty }, difference: null, severity: 'warning' },
      { subject: { kind: 'over_limit', run: planted.over }, difference: null, severity: 'warning' },
    ],
  },
  {
    name: 'accepts runs within the limit, a new month, and a run stopped before its first step',
    plant: async (h, c) => {
      const b = agentBook(c);
      const first = b.run({ agent: 'ask_books', cost: 150, started: '2026-10-31 10:00:00+05:30', finished: '2026-10-31 10:01:00+05:30' });
      const next = b.run({ agent: 'ask_books', cost: 20, started: '2026-11-01 09:00:00+05:30', finished: '2026-11-01 09:01:00+05:30' });
      const stopped = b.run({ status: 'stopped', steps: 0, started: '2026-11-02 09:00:00+05:30', finished: '2026-11-02 09:00:05+05:30' });
      await corrupt(
        h,
        `${b.setup} INSERT INTO ai_settings(tenant_id, owner_budget_lkr) VALUES ('${c.tenant}', 100);
         ${first.sql} ${b.step(first.id)} ${next.sql} ${b.step(next.id)} ${stopped.sql}`,
      );
    },
    expect: () => [],
  },
]);

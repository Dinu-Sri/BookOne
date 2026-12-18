import { randomUUID } from 'node:crypto';
import { agentBook } from '../agent-fixture';
import { corrupt, must } from '../clean-company';
import { detector } from '../detector';

/**
 * CG-X03: a finished run records its steps; runs stop at the owner's monthly limit and when the AI credits are used up; every
 * finished run is charged, and the credits add up (docs/AI_AGENTS_DESIGN.md sections 7 and 9; PARTNER_PROGRAMME_DESIGN 6.7).
 */
const planted = { empty: '', over: '', noCredits: '', owing: '', lot: '' };

/** SQL for a lot of AI credits, a charge and a draw, written as they were at the given times. */
const lotSql = (tenant: string, id: string, credits: number, used: number, from: string, to: string, by?: string) =>
  `INSERT INTO ai_credit_lots(id, tenant_id, source, credits, used, valid_from, expires_at, month, note, created_by, created_at)
     VALUES ('${id}', '${tenant}', '${by ? 'adjustment' : 'allowance'}', ${credits}, ${used}, '${from}', '${to}',
             ${by ? 'NULL' : `'${from.slice(0, 7)}'`}, ${by ? `'Goodwill', '${by}'` : 'NULL, NULL'}, '${from}');`;
const usageSql = (tenant: string, id: string, run: string, cost: number, covered: number, at: string) =>
  `INSERT INTO ai_credit_usage(id, tenant_id, run_id, cost_lkr, markup, credits, covered, created_at)
     VALUES ('${id}', '${tenant}', '${run}', ${cost}, 1.5, ${Math.round(cost * 150) / 100}, ${covered}, '${at}');`;
/** Credits are written only by the database's own functions: plant them past the guards with the platform login. */
const plantCredits = (h: Parameters<typeof corrupt>[0], body: string) =>
  must(h, 'admin', `BEGIN; SET LOCAL bookone.ledger_maintenance = 'coreguard_corruption'; ${body} COMMIT;`);
/** A draw; the database moves the lot's used and the charge's covered by it. */
const drawSql = (tenant: string, usage: string, lot: string, credits: number, at: string) =>
  `INSERT INTO ai_credit_draws(tenant_id, usage_id, lot_id, credits, created_at) VALUES ('${tenant}', '${usage}', '${lot}', ${credits}, '${at}');`;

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
  {
    name: 'finds a run started with no credits left, a run never charged, credits that do not add up, and a charge left owing',
    plant: async (h, c) => {
      const b = agentBook(c);
      const t = c.tenant;
      const [lot1, lot2, useA, useC] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
      // 900 credits for November; run A costs all of them, so run B should not have started, and was never charged.
      const a = b.run({ agent: 'ask_books', cost: 600, started: '2026-11-05 08:00:00+05:30', finished: '2026-11-05 08:01:00+05:30' });
      const bRun = b.run({ agent: 'ask_books', cost: 10, started: '2026-11-06 09:00:00+05:30', finished: '2026-11-06 09:01:00+05:30' });
      // More credits on 10 November show 5 used with no draw; run C is charged but left owing although they are unused.
      const cRun = b.run({ agent: 'ask_books', cost: 10, started: '2026-11-20 09:00:00+05:30', finished: '2026-11-20 09:01:00+05:30' });
      Object.assign(planted, { noCredits: bRun.id, owing: cRun.id, lot: lot2 });
      await corrupt(h, `${b.setup} ${a.sql} ${b.step(a.id)} ${bRun.sql} ${b.step(bRun.id)} ${cRun.sql} ${b.step(cRun.id)}`);
      await plantCredits(
        h,
        `${lotSql(t, lot1, 900, 0, '2026-11-01 00:00:00+05:30', '2026-12-01 00:00:00+05:30')}
         ${usageSql(t, useA, a.id, 600, 0, '2026-11-05 08:01:00+05:30')}
         ${drawSql(t, useA, lot1, 900, '2026-11-05 08:01:00+05:30')}
         ${lotSql(t, lot2, 100, 5, '2026-11-10 00:00:00+05:30', '2099-01-01 00:00:00+05:30', c.user)}
         ${usageSql(t, useC, cRun.id, 10, 0, '2026-11-20 09:01:00+05:30')}`,
      );
    },
    expect: () => [
      { subject: { kind: 'no_credits', run: planted.noCredits }, difference: null, severity: 'warning' },
      { subject: { kind: 'unmetered', run: planted.noCredits }, difference: null, severity: 'warning' },
      { subject: { kind: 'lot_mismatch', run: planted.lot }, difference: null, severity: 'warning' },
      { subject: { kind: 'unsettled', run: planted.owing }, difference: null, severity: 'warning' },
    ],
  },
  {
    name: 'accepts runs charged from credits that add up',
    plant: async (h, c) => {
      const b = agentBook(c);
      const t = c.tenant;
      const [lot, use] = [randomUUID(), randomUUID()];
      const r = b.run({ agent: 'ask_books', cost: 100, started: '2026-11-05 08:00:00+05:30', finished: '2026-11-05 08:01:00+05:30' });
      await corrupt(h, `${b.setup} ${r.sql} ${b.step(r.id)}`);
      await plantCredits(
        h,
        `${lotSql(t, lot, 1000, 0, '2026-11-01 00:00:00+05:30', '2026-12-01 00:00:00+05:30')}
         ${usageSql(t, use, r.id, 100, 0, '2026-11-05 08:01:00+05:30')}
         ${drawSql(t, use, lot, 150, '2026-11-05 08:01:00+05:30')}`,
      );
    },
    expect: () => [],
  },
]);

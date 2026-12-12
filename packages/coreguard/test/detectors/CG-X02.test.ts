import { agentBook } from '../agent-fixture';
import { corrupt } from '../clean-company';
import { detector } from '../detector';

/** CG-X02: a person confirms an AI suggestion, on the workbench's record (docs/AI_AGENTS_DESIGN.md section 7). */
const planted = { none: '', during: '', run: '' };

detector('CG-X02', [
  {
    name: 'finds a suggestion confirmed with no person, and one confirmed during its run with no workbench record',
    plant: async (h, c) => {
      const b = agentBook(c);
      const run = b.run({ status: 'running', started: '2026-11-10 10:00:00+05:30', finished: null });
      const none = b.aiCase(run.id, { state: 'confirmed', at: '2026-11-10 10:01:00+05:30' });
      const during = b.aiCase(run.id, { state: 'confirmed', by: c.user, at: '2026-11-10 10:02:00+05:30' });
      Object.assign(planted, { none: none.id, during: during.id, run: run.id });
      await corrupt(h, `${b.setup} ${run.sql} ${b.step(run.id)} ${none.sql} ${during.sql}`);
    },
    expect: () => [
      { subject: { kind: 'no_person', id: planted.none, run: planted.run }, difference: null, severity: 'high' },
      { subject: { kind: 'during_run', id: planted.during, run: planted.run }, difference: null, severity: 'high' },
    ],
  },
  {
    name: 'accepts a confirmation after the run, and one during the run that the workbench recorded',
    plant: async (h, c) => {
      const b = agentBook(c);
      const run = b.run({ status: 'running', started: '2026-11-10 10:00:00+05:30', finished: null });
      const later = b.run({ started: '2026-10-10 10:00:00+05:30', finished: '2026-10-10 10:05:00+05:30' });
      const after = b.aiCase(later.id, { state: 'confirmed', by: c.user, at: '2026-10-11 09:00:00+05:30' });
      const recorded = b.aiCase(run.id, { state: 'confirmed', by: c.user, at: '2026-11-10 10:03:00+05:30' });
      await corrupt(h, `${b.setup} ${run.sql} ${later.sql} ${after.sql} ${recorded.sql} ${b.event(recorded.id)}`);
    },
    expect: () => [],
  },
]);

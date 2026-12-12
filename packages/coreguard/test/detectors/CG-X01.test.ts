import { agentBook } from '../agent-fixture';
import { corrupt } from '../clean-company';
import { detector } from '../detector';

/** CG-X01: an entry added from an AI suggestion is a person's decision (docs/AI_AGENTS_DESIGN.md section 7). */
let planted = '';

detector('CG-X01', [
  {
    name: 'finds an entry added from an AI suggestion nobody confirmed',
    plant: async (h, c) => {
      const b = agentBook(c);
      const run = b.run();
      const lone = b.aiCase(run.id, { state: 'confirmed', tx: c.receipt.tx });
      planted = lone.id;
      await corrupt(h, `${b.setup} ${run.sql} ${lone.sql}`);
    },
    expect: () => [{ subject: { kind: 'entry_without_person', id: planted }, difference: null, severity: 'critical' }],
  },
  {
    name: 'accepts an entry added with the person who confirmed it, and plain suggestions',
    plant: async (h, c) => {
      const b = agentBook(c);
      const run = b.run();
      const ok = b.aiCase(run.id, { state: 'confirmed', by: c.user, at: '2026-11-11 09:00:00+05:30', tx: c.receipt.tx });
      const open = b.aiCase(run.id);
      await corrupt(h, `${b.setup} ${run.sql} ${ok.sql} ${open.sql}`);
    },
    expect: () => [],
  },
]);

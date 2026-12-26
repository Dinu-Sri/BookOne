import { must } from '../clean-company';
import { detector } from '../detector';

const minute = (ago: number) => `INSERT INTO server_minutes(minute, boot, started_at, version, measured) VALUES (date_trunc('minute', now()) - interval '${ago} minutes', 'b', now() - interval '1 day', 'v1', '{}')`;

detector('CG-P06', [
  {
    name: 'finds a web app that stopped reporting, and is quiet once it reports again',
    plant: (h) => must(h, 'admin', `UPDATE server_monitor_state SET measuring = true; ${minute(7)}`),
    expect: () => [{ subject: { kind: 'silent' }, difference: null, severity: 'critical' }],
    restore: (h) => must(h, 'admin', `DELETE FROM server_minutes; UPDATE server_monitor_state SET measuring = false`),
  },
  {
    name: 'is quiet while measurements arrive',
    plant: (h) => must(h, 'admin', `UPDATE server_monitor_state SET measuring = true; ${minute(7)}; ${minute(1)}`),
    expect: () => [],
    restore: (h) => must(h, 'admin', `DELETE FROM server_minutes; UPDATE server_monitor_state SET measuring = false`),
  },
  {
    name: 'is quiet when measuring is switched off',
    plant: (h) => must(h, 'admin', minute(7)),
    expect: () => [],
    restore: (h) => must(h, 'admin', 'DELETE FROM server_minutes'),
  },
]);

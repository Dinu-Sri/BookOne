import { must } from '../clean-company';
import { detector } from '../detector';

detector('CG-P05', [
  {
    name: 'finds a worker that stopped reporting',
    plant: (h) => must(h, 'admin', `INSERT INTO coreguard.heartbeats(worker_id,product_version,product_sha,coreguard_version,started_at,last_beat_at)
      VALUES ('w','t','t','t',now() - interval '1 hour',now() - interval '5 minutes')`),
    expect: () => [{ subject: { kind: 'heartbeat' }, difference: null }],
    restore: (h) => must(h, 'admin', 'DELETE FROM coreguard.heartbeats'),
  },
  {
    name: 'finds a job that was given up, until a later one of its kind succeeds',
    plant: (h) => must(h, 'admin', `INSERT INTO coreguard.jobs(id,kind,status) VALUES (901,'retention','dead'),(902,'notify','dead'),(903,'notify','done')`),
    expect: () => [{ subject: { kind: 'dead_job', jobId: '901', job: 'retention' }, difference: null }],
    restore: (h) => must(h, 'admin', 'DELETE FROM coreguard.jobs'),
  },
]);

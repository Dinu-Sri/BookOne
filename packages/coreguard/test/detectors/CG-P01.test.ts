import { must } from '../clean-company';
import { detector } from '../detector';

const trigger = (name: string, on: string) => [{ subject: { kind: 'trigger', name, on, migration: '062' }, difference: null }];
const run = (text: string) => (h: Parameters<typeof must>[0]) => must(h, 'admin', text);

detector('CG-P01', [
  {
    name: 'finds a disabled trigger',
    plant: run('ALTER TABLE journal_lines DISABLE TRIGGER cg_g02_lines'),
    expect: () => trigger('cg_g02_lines', 'journal_lines'),
    restore: run('ALTER TABLE journal_lines ENABLE TRIGGER cg_g02_lines'),
  },
  {
    name: 'finds a trigger that only fires on replicas',
    plant: run('ALTER TABLE journal_lines ENABLE REPLICA TRIGGER cg_g02_lines'),
    expect: () => trigger('cg_g02_lines', 'journal_lines'),
    restore: run('ALTER TABLE journal_lines ENABLE TRIGGER cg_g02_lines'),
  },
  {
    name: 'finds a trigger moved to another table',
    plant: run(`DROP TRIGGER cg_g02_lines ON journal_lines;
      CREATE TRIGGER cg_g02_lines BEFORE INSERT ON parties FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g02_line_shape()`),
    expect: () => trigger('cg_g02_lines', 'journal_lines'),
    restore: run(`DROP TRIGGER cg_g02_lines ON parties;
      CREATE TRIGGER cg_g02_lines BEFORE INSERT ON journal_lines FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g02_line_shape()`),
  },
  {
    name: 'finds a missing function',
    plant: run('ALTER FUNCTION coreguard.unlock_period(uuid, text, uuid, text) RENAME TO unlock_period_gone'),
    expect: () => [{ subject: { kind: 'function', name: 'unlock_period', on: 'coreguard', migration: '063' }, difference: null }],
    restore: run('ALTER FUNCTION coreguard.unlock_period_gone(uuid, text, uuid, text) RENAME TO unlock_period'),
  },
  {
    name: 'finds a missing index',
    plant: run('ALTER INDEX cg_one_live_entry_per_tx RENAME TO cg_gone'),
    expect: () => [{ subject: { kind: 'index', name: 'cg_one_live_entry_per_tx', on: 'journal_entries', migration: '061' }, difference: null }],
    restore: run('ALTER INDEX cg_gone RENAME TO cg_one_live_entry_per_tx'),
  },
]);

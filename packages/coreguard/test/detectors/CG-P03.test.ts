import { must } from '../clean-company';
import { detector } from '../detector';

detector('CG-P03', [
  {
    name: 'finds a web login that can switch the guards off',
    plant: (h) => must(h, 'admin', `ALTER ROLE cg_test_app BYPASSRLS`),
    expect: () => [{ subject: { kind: 'web_login_bypasses_rls', name: 'cg_test_app' }, difference: null }],
    restore: (h) => must(h, 'admin', `ALTER ROLE cg_test_app NOBYPASSRLS`),
  },
  {
    name: 'finds a web login that owns a table',
    plant: (h) => must(h, 'admin', `ALTER TABLE opening_balance_lines OWNER TO cg_test_app`),
    expect: () => [{ subject: { kind: 'web_login_owns_tables', name: 'cg_test_app' }, difference: null }],
    restore: (h) => must(h, 'admin', `ALTER TABLE opening_balance_lines OWNER TO CURRENT_USER`),
  },
  {
    name: 'finds a company table without row-level security',
    plant: (h) => must(h, 'admin', `ALTER TABLE inventory_products DISABLE ROW LEVEL SECURITY`),
    expect: () => [{ subject: { kind: 'table_without_rls', name: 'inventory_products' }, difference: null }],
    restore: (h) => must(h, 'admin', `ALTER TABLE inventory_products ENABLE ROW LEVEL SECURITY`),
  },
  {
    name: 'reports it when no start has recorded the web login (fails closed)',
    plant: (h) => must(h, 'admin', `DELETE FROM coreguard.app_logins`),
    expect: () => [{ subject: { kind: 'web_login_unknown', name: '' }, difference: null }],
    restore: (h) => must(h, 'admin', `INSERT INTO coreguard.app_logins(kind,login_role) VALUES ('web','cg_test_app')`),
  },
]);

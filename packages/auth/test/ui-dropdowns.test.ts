import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = path.resolve(__dirname, '../../../apps/web/src');
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : e.name.endsWith('.tsx') ? [path.join(dir, e.name)] : []));

// The company switcher stayed open until the owner reported it (2026-12-26): it had a menu and no rule to close it.
describe('everything that drops down closes when a person presses outside it', () => {
  const drops = files(SRC)
    .map((f) => ({ name: path.relative(SRC, f).replace(/\\/g, '/'), code: readFileSync(f, 'utf8') }))
    .filter(({ code }) => /role="(menu|listbox)"/.test(code) || /aria-haspopup=/.test(code) || /className="date-menu"/.test(code));

  it('finds the dropdowns of the app', () => {
    const names = drops.map((d) => d.name);
    for (const known of ['components/ui/select-field.tsx', 'components/layout/workspace-switcher.tsx', 'components/layout/bookone-shell.tsx', 'components/accounts/coa-manager.tsx']) expect(names).toContain(known);
  });

  it('each one uses useDismiss, or listens for a press on the page itself', () => {
    expect(drops.filter(({ code }) => !/useDismiss\(/.test(code) && !/document\.addEventListener\('(mousedown|pointerdown)'/.test(code)).map((d) => d.name)).toEqual([]);
  });
});

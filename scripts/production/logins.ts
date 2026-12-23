/**
 * The database logins for a production server, made from the owner's script (scripts/coreguard/create-db-logins.sql), so there
 * is one list of rights. The lab login (section 4) is for testing servers and is left out.
 */
export const LOGIN_PASSWORDS = {
  bookone_owner: 'DB_OWNER_PASSWORD',
  bookone_app: 'DB_APP_PASSWORD',
  bookone_platform: 'DB_PLATFORM_PASSWORD',
  bookone_maintenance: 'DB_MAINTENANCE_PASSWORD',
  coreguard_monitor: 'DB_MONITOR_PASSWORD',
  coreguard_monitor_rw: 'DB_MONITOR_WRITER_PASSWORD',
  bookone_backup: 'DB_BACKUP_PASSWORD',
} as const;

export type Passwords = Record<string, string>;

/** Letters and digits only: the passwords also stand in addresses (postgres://login:password@…). Never prints a password. */
export function passwordProblems(passwords: Passwords): string[] {
  const out: string[] = [];
  const seen = new Map<string, string>();
  for (const [login, password] of Object.entries(passwords)) {
    if (!/^[A-Za-z0-9]{24,}$/.test(password)) out.push(`The password of ${login} must have 24 or more letters and digits, and nothing else.`);
    else if (seen.has(password)) out.push(`${login} and ${seen.get(password)} have the same password. Give each its own.`);
    seen.set(password, login);
  }
  return out;
}

/** `roles` can run at every start (it sets the passwords); `rights` hands the tables over and is needed once per database. */
export function loginStatements(script: string, database: string, passwords: Passwords): { roles: string; rights: string } {
  const bad = passwordProblems(passwords);
  if (bad.length) throw new Error(bad.join(' '));
  const parts = script.replace(/\r\n/g, '\n').split(/^(?=-- \d+\. )/m);
  const section = (n: number) => {
    const text = parts.find((p) => p.startsWith(`-- ${n}. `));
    if (!text) throw new Error(`create-db-logins.sql has no section ${n}.`);
    return text.replace(/^\s*--.*$/gm, '');
  };
  const sql = [1, 2, 3, 6, 8]
    .map(section)
    .join('\n')
    .replace(/<current app user>, /g, '')
    .replace(/<DB_NAME>/g, () => `"${database.replace(/"/g, '""')}"`);

  const roles: string[] = [];
  const rights = sql.replace(/^(?:CREATE ROLE (\w+)\s+([^;]*)|ALTER\s+ROLE \w+\s+SET [^;]*);[^\n]*$/gm, (line, role: string | undefined, options: string) => {
    if (!role) {
      roles.push(line);
      return '';
    }
    const password = passwords[role];
    if (!password) throw new Error(`No password is given for ${role}.`);
    const group = /IN ROLE (\w+)/.exec(options)?.[1];
    const plain = options.replace(/\s*IN ROLE \w+/, '').replace(/<password>/, () => password).replace(/\s+/g, ' ').trim();
    roles.push(
      `DO $r$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN CREATE ROLE ${role}; END IF; END $r$;`,
      `ALTER ROLE ${role} ${plain};`,
      ...(group ? [`GRANT ${group} TO ${role};`] : []),
    );
    return '';
  });
  return { roles: roles.join('\n'), rights };
}

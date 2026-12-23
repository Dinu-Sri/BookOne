/** Runs before the web app starts in production (docker/entrypoint.sh). Exit 1 stops it, with the reasons in plain words. */
import postgres from 'postgres';
import { settingProblems } from './settings';

async function main() {
  const problems = settingProblems(process.env);
  if (!problems.length) {
    const sql = postgres(process.env.DATABASE_URL!, { max: 1, connect_timeout: 10, onnotice: () => {} });
    try {
      const [me] = await sql`
        SELECT r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb AS strong,
               EXISTS (SELECT 1 FROM pg_class c WHERE c.relowner = r.oid) AS owner
          FROM pg_roles r WHERE r.rolname = current_user`;
      if (me?.strong || me?.owner) problems.push('The web login has more rights than it may have. Run the prepare job again.');
    } catch (error) {
      problems.push(`The web login cannot open the database (${(error as { code?: string }).code ?? 'no answer'}).`);
    } finally {
      await sql.end({ timeout: 5 });
    }
  }
  if (problems.length) {
    console.error(`BookOne does not start until this is put right:\n${problems.map((p) => ` - ${p}`).join('\n')}`);
    process.exit(1);
  }
  console.log('Production settings are in order.');
}

main();

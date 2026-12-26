import { defineCheck } from '../define';

/** The web app measures itself every minute (migration 122). It cannot tell anybody when it is dead, so the worker does. */
export const CG_P06 = defineCheck({
  id: 'CG-P06',
  revision: 1,
  title: 'BookOne does not report its measurements',
  explain: 'The web app writes how it is doing every minute. Nothing has arrived for more than 5 minutes: it stopped, or it cannot write to the database.',
  remediation: 'Open BookOne. If it does not answer, restart the bookone-web container in Portainer and read its log.',
  area: 'platform',
  severity: 'critical',
  scope: 'platform',
  cadence: 'full',
  sql: `SELECT last FROM (SELECT public.server_last_measured() AS last) m WHERE last < now() - interval '5 minutes'`,
  subjectKey: () => 'silent',
  toFinding: () => ({ subject: { kind: 'silent' }, message: 'BookOne has not reported its measurements for more than 5 minutes.' }),
});

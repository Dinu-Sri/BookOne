import { randomUUID } from 'node:crypto';
import { assetBook } from '../asset-fixture';
import { corrupt } from '../clean-company';
import { detector } from '../detector';

/**
 * CG-F07: a closed verification round has every asset counted and decided, its write-offs posted, and nothing is written off or
 * marked verified outside an approved round (docs/ASSETS_MODULE_DESIGN.md sections 10 and 13.6). Planted past G19.
 */
function verification(c: { tenant: string }, user: string) {
  const t = c.tenant;
  const round = (q: { number: string; status: 'counting' | 'review' | 'closed'; closedOn?: string }) => {
    const id = randomUUID();
    const closed = q.status === 'closed';
    return {
      id,
      sql: `INSERT INTO asset_verification_rounds(id,tenant_id,number,name,started_on,status,closed_on,closed_at,closed_by,approver_name,signature_key)
        VALUES ('${id}','${t}','${q.number}','Year end','2026-04-01','${q.status}',${closed ? `'${q.closedOn ?? '2026-04-10'}',now(),'${user}','Kamal Silva','sig.png'` : 'NULL,NULL,NULL,NULL,NULL'});`,
    };
  };
  const item = (q: { round: string; asset: string; tag: string; result: string | null; decision: string | null; tx?: string }) =>
    `INSERT INTO asset_verification_items(tenant_id,round_id,asset_id,tag,name,result,decision,transaction_id)
      VALUES ('${t}','${q.round}','${q.asset}','${q.tag}','${q.tag}',${q.result ? `'${q.result}'` : 'NULL'},${q.decision ? `'${q.decision}'` : 'NULL'},${q.tx ? `'${q.tx}'` : 'NULL'});`;
  return { round, item };
}

detector('CG-F07', [
  {
    name: 'finds a closed round with an undecided asset and a write-off that was never posted',
    plant: async (h, c) => {
      const b = assetBook(c);
      const v = verification(c, c.user);
      const r = v.round({ number: 'AVR-2026-0001', status: 'closed' });
      const open = b.asset({ tag: 'AST-000001', cost: 1000, tx: null });
      const lost = b.asset({ tag: 'AST-000002', cost: 1000, tx: null });
      await corrupt(
        h,
        `${b.setup} ${open.sql} ${lost.sql} ${r.sql}
         ${v.item({ round: r.id, asset: open.id, tag: 'AST-000001', result: 'damaged', decision: null })}
         ${v.item({ round: r.id, asset: lost.id, tag: 'AST-000002', result: 'not_found', decision: 'write_off' })}`,
      );
    },
    expect: () => [
      { subject: { rule: 'undecided', round: 'AVR-2026-0001', asset: 'AST-000001' }, difference: null, severity: 'warning' },
      { subject: { rule: 'write_off_not_posted', round: 'AVR-2026-0001', asset: 'AST-000002' }, difference: null, severity: 'warning' },
    ],
  },
  {
    name: 'finds a write-off posted from a round still in review, and an asset marked verified with no closed round',
    plant: async (h, c) => {
      const b = assetBook(c);
      const v = verification(c, c.user);
      const r = v.round({ number: 'AVR-2026-0002', status: 'review' });
      const lost = b.asset({ tag: 'AST-000001', cost: 1000, tx: null });
      const seen = b.asset({ tag: 'AST-000002', cost: 1000, tx: null });
      const off = b.writeOff(lost.id, 1, 1000);
      await corrupt(
        h,
        `${b.setup} ${lost.sql} ${seen.sql} ${r.sql} ${off.sql}
         UPDATE assets SET status = 'disposed', disposed_on = '2026-04-10' WHERE id = '${lost.id}';
         ${v.item({ round: r.id, asset: lost.id, tag: 'AST-000001', result: 'not_found', decision: 'write_off', tx: off.tx })}
         UPDATE assets SET last_verified_on = '2026-04-10' WHERE id = '${seen.id}';`,
      );
    },
    expect: () => [
      { subject: { rule: 'write_off_not_approved', round: 'AVR-2026-0002', asset: 'AST-000001' }, difference: null, severity: 'warning' },
      { subject: { rule: 'verified_without_round', round: '', asset: 'AST-000002' }, difference: null, severity: 'warning' },
    ],
  },
  {
    name: 'accepts a closed round with a posted write-off, a verified asset and one still being looked for',
    plant: async (h, c) => {
      const b = assetBook(c);
      const v = verification(c, c.user);
      const r = v.round({ number: 'AVR-2026-0003', status: 'closed', closedOn: '2026-04-10' });
      const lost = b.asset({ tag: 'AST-000001', cost: 1000, tx: null });
      const seen = b.asset({ tag: 'AST-000002', cost: 1000, tx: null });
      const missing = b.asset({ tag: 'AST-000003', cost: 1000, tx: null });
      const off = b.writeOff(lost.id, 1, 1000);
      await corrupt(
        h,
        `${b.setup} ${lost.sql} ${seen.sql} ${missing.sql} ${r.sql} ${off.sql}
         UPDATE assets SET status = 'disposed', disposed_on = '2026-04-10' WHERE id = '${lost.id}';
         ${v.item({ round: r.id, asset: lost.id, tag: 'AST-000001', result: 'not_found', decision: 'write_off', tx: off.tx })}
         ${v.item({ round: r.id, asset: seen.id, tag: 'AST-000002', result: 'found', decision: 'confirmed' })}
         ${v.item({ round: r.id, asset: missing.id, tag: 'AST-000003', result: 'not_found', decision: 'keep_looking' })}
         UPDATE assets SET last_verified_on = '2026-04-10' WHERE id = '${seen.id}';`,
      );
    },
    expect: () => [],
  },
]);

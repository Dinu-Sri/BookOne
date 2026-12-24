import 'server-only';
import { randomUUID } from 'node:crypto';
import { platformSql } from '@bookone/db';
import { companyJobs, type JobChoice } from '@/lib/access-grants';
import { queueEmail } from '@/lib/notify';
import { MAX_PRIVATE_FILE_BYTES, PRIVATE_FILE_EXT, readPrivateFile, storePrivateFile } from '@/lib/private-files';
import { tellCompanySide, tellPartnerSide } from '@/lib/support-links';

/**
 * Support tickets (docs/PARTNER_PROGRAMME_DESIGN.md 10.4; migration 107, guard G27 part 2). One module for the three
 * sides: the company (Get help), its support partner (Partner Hub → Tickets) and BookOne (Control Room → Support). Every
 * read is limited to what the side may see: a company person sees the tickets they raised, its owners and admins all of
 * them; a partner the tickets that are its own; notes between the partner and BookOne never reach the company.
 */
const sqlp = () => platformSql();
type Tx = Parameters<Parameters<ReturnType<typeof platformSql>['begin']>[1]>[0];
const iso = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const txt = (v: unknown): string | null => (v == null || v === '' ? null : String(v));

export type Viewer =
  | { kind: 'company'; tenantId: string; userId: string; name: string; manager: boolean }
  | { kind: 'partner'; partnerId: string; userId: string; name: string }
  | { kind: 'bookone'; userId: string; name: string };

const authorKind = (v: Viewer) => v.kind;

export type TicketRow = {
  id: string;
  number: string;
  tenantId: string;
  tenantName: string;
  partnerName: string | null;
  handler: string;
  category: string;
  priority: string;
  subject: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  /** The next time to keep: the first answer while nobody answered, then the fix. */
  dueAt: string | null;
  dueKind: 'first' | 'fix' | null;
  overdue: boolean;
  escalated: boolean;
  csat: number | null;
};

const seen = (v: Viewer) =>
  v.kind === 'company'
    ? v.manager
      ? sqlp()`t.tenant_id = ${v.tenantId}`
      : sqlp()`t.tenant_id = ${v.tenantId} AND t.raised_by_kind = 'company' AND t.raised_by = ${v.userId}`
    : v.kind === 'partner'
      ? sqlp()`t.partner_id = ${v.partnerId}`
      : sqlp()`true`;

const SELECT = () => sqlp()`
  SELECT t.*, c.name AS tenant_name, coalesce(o.trading_name, o.legal_name) AS partner_name
    FROM support_tickets t JOIN tenants c ON c.id = t.tenant_id LEFT JOIN partner_orgs o ON o.id = t.partner_id`;

function toRow(r: Record<string, unknown>): TicketRow {
  const working = !['resolved', 'closed'].includes(String(r.status));
  const first = r.first_due != null && r.first_responded_at == null;
  const dueAt = working ? iso(first ? r.first_due : r.fix_due) : null;
  return {
    id: String(r.id),
    number: `T-${String(r.number)}`,
    tenantId: String(r.tenant_id),
    tenantName: String(r.tenant_name),
    partnerName: txt(r.partner_name),
    handler: String(r.handler),
    category: String(r.category),
    priority: String(r.priority),
    subject: String(r.subject),
    status: String(r.status),
    createdAt: iso(r.created_at)!,
    updatedAt: iso(r.updated_at)!,
    dueAt,
    dueKind: working ? (first ? 'first' : 'fix') : null,
    overdue: dueAt !== null && new Date(dueAt).getTime() < Date.now(),
    escalated: r.escalated_at != null,
    csat: r.csat_score == null ? null : Number(r.csat_score),
  };
}

/** Open tickets first, the nearest time to keep on top; then the finished ones, newest first. */
export async function listTickets(v: Viewer, limit = 500): Promise<TicketRow[]> {
  const rows = await sqlp()`${SELECT()} WHERE ${seen(v)}
    ORDER BY (t.status IN ('resolved', 'closed')),
             CASE WHEN t.status IN ('resolved', 'closed') THEN NULL WHEN t.first_responded_at IS NULL THEN coalesce(t.first_due, t.fix_due) ELSE t.fix_due END,
             t.updated_at DESC LIMIT ${limit}`;
  return rows.map(toRow);
}

export type TicketMessage = { id: string; kind: string; authorKind: string; authorName: string; internal: boolean; body: string; at: string };
export type TicketFile = { id: string; name: string; byKind: string; at: string };
export type TicketAccess = { id: string; status: string; job: string; endsAt: string; mine: boolean };
export type TicketDetail = TicketRow & {
  description: string;
  raisedByKind: string;
  raisedByName: string;
  recordingUrl: string | null;
  page: string | null;
  browser: string | null;
  appVersion: string | null;
  escalationSummary: string | null;
  csatComment: string | null;
  canReopen: boolean;
  messages: TicketMessage[];
  files: TicketFile[];
  access: TicketAccess[];
  jobs: JobChoice[];
};

async function rowFor(id: string, v: Viewer): Promise<Record<string, unknown>> {
  const [r] = /^[0-9a-f-]{36}$/i.test(id) ? await sqlp()`${SELECT()} WHERE t.id = ${id} AND ${seen(v)}` : [];
  if (!r) throw new Error('That ticket was not found.');
  return r;
}

export async function ticketDetail(id: string, v: Viewer): Promise<TicketDetail | null> {
  const r = await rowFor(id, v).catch(() => null);
  if (!r) return null;
  const staff = v.kind !== 'company';
  const [messages, files, access, [who], [set]] = await Promise.all([
    sqlp()`SELECT * FROM support_ticket_messages WHERE ticket_id = ${id} ${staff ? sqlp()`` : sqlp()`AND NOT internal`} ORDER BY seq`,
    sqlp()`SELECT id, file_name, uploaded_by_kind, created_at FROM support_ticket_files WHERE ticket_id = ${id} ORDER BY created_at`,
    sqlp()`SELECT g.id, g.status, g.ends_at, g.partner_id, j.name AS job, (g.status = 'active' AND now() < g.ends_at) AS live,
                  (g.partner_id = public.bookone_partner_id()) AS bookone
             FROM access_grants g JOIN tenant_roles j ON j.id = g.role_id
            WHERE g.purpose_id = ${id} AND g.purpose IN ('ticket', 'bookone_support') AND g.status IN ('requested', 'active') ORDER BY g.created_at DESC`,
    r.raised_by_kind === 'company'
      ? sqlp()`SELECT coalesce(name, email) AS name FROM users WHERE id::text = ${String(r.raised_by)}`
      : sqlp()`SELECT coalesce(name, email) AS name FROM auth_users WHERE id::text = ${String(r.raised_by)}`,
    sqlp()`SELECT reopen_days FROM support_settings WHERE id = 1`,
  ]);
  return {
    ...toRow(r),
    description: String(r.description),
    raisedByKind: String(r.raised_by_kind),
    raisedByName: who ? String(who.name) : 'Someone who left',
    recordingUrl: txt(r.recording_url),
    page: txt(r.page),
    browser: staff ? txt(r.browser) : null,
    appVersion: staff ? txt(r.app_version) : null,
    escalationSummary: staff ? txt(r.escalation_summary) : null,
    csatComment: txt(r.csat_comment),
    canReopen: r.resolved_at != null && Date.now() - new Date(r.resolved_at as Date).getTime() < Number(set?.reopen_days ?? 7) * 86_400_000,
    messages: messages.map((m) => ({
      id: String(m.id),
      kind: String(m.kind),
      authorKind: String(m.author_kind),
      authorName: String(m.author_name),
      internal: Boolean(m.internal),
      body: String(m.body),
      at: iso(m.created_at)!,
    })),
    files: files.map((f) => ({ id: String(f.id), name: String(f.file_name), byKind: String(f.uploaded_by_kind), at: iso(f.created_at)! })),
    access: access.map((g) => ({
      id: String(g.id),
      status: g.live ? 'active' : String(g.status) === 'requested' ? 'requested' : 'ended',
      job: String(g.job),
      endsAt: iso(g.ends_at)!,
      mine: v.kind === 'bookone' ? Boolean(g.bookone) : v.kind === 'partner' && String(g.partner_id) === v.partnerId,
    })),
    jobs: staff ? await companyJobs(String(r.tenant_id)) : [],
  };
}

// ---------- Files ----------

export type Upload = { name: string; type: string; bytes: Buffer };

function checkFiles(files: Upload[]): void {
  if (files.length > 5) throw new Error('Add at most 5 files at a time.');
  for (const f of files) {
    if (!PRIVATE_FILE_EXT[f.type]) throw new Error(`${f.name}: add a PDF, JPG, PNG or WebP file.`);
    if (f.bytes.length === 0 || f.bytes.length > MAX_PRIVATE_FILE_BYTES) throw new Error(`${f.name}: the file must be smaller than 12 MB.`);
  }
}

async function addFiles(tx: Tx, ticketId: string, tenantId: string, v: Viewer, files: Upload[]): Promise<void> {
  for (const f of files) {
    const id = randomUUID();
    const key = `support/${ticketId}/${id}.${PRIVATE_FILE_EXT[f.type]}`;
    // The row first: the database refuses a person who may not add to this ticket before anything is stored.
    await tx`
      INSERT INTO support_ticket_files (id, ticket_id, tenant_id, storage_key, file_name, content_type, size_bytes, uploaded_by_kind, uploaded_by)
      VALUES (${id}, ${ticketId}, ${tenantId}, ${key}, ${f.name.slice(0, 200) || 'file'}, ${f.type}, ${f.bytes.length}, ${authorKind(v)}, ${v.userId})`;
    await storePrivateFile(key, f.bytes, f.type);
  }
}

export async function readTicketFile(fileId: string, v: Viewer): Promise<{ bytes: Buffer; contentType: string; fileName: string } | null> {
  const [f] = await sqlp()`SELECT * FROM support_ticket_files WHERE id = ${fileId}`;
  if (!f || !(await rowFor(String(f.ticket_id), v).catch(() => null))) return null;
  const bytes = await readPrivateFile(String(f.storage_key));
  return bytes ? { bytes, contentType: String(f.content_type), fileName: String(f.file_name) } : null;
}

// ---------- Writing ----------

async function say(tx: Tx, r: Record<string, unknown>, v: Viewer, body: string, o: { event?: boolean; internal?: boolean } = {}): Promise<void> {
  await tx`
    INSERT INTO support_ticket_messages (ticket_id, tenant_id, kind, author_kind, author_id, author_name, internal, body)
    VALUES (${String(r.id)}, ${String(r.tenant_id)}, ${o.event ? 'event' : 'message'}, ${authorKind(v)}, ${v.userId}, ${v.name.slice(0, 200)}, ${o.internal ?? false}, ${body.trim().slice(0, 8000)})`;
}

export async function raiseTicket(
  v: Viewer,
  input: { tenantId: string; category: string; priority: string; subject: string; description: string; recordingUrl: string; page: string; browser: string; appVersion: string; files: Upload[] },
): Promise<string> {
  if (v.kind === 'bookone') throw new Error('BookOne answers tickets; the company or its support partner raises them.');
  if (input.subject.trim().length < 3) throw new Error('Say in a few words what you need help with.');
  if (input.description.trim().length < 3) throw new Error('Describe what happens.');
  if (input.recordingUrl && !/^https:\/\/\S+$/.test(input.recordingUrl)) throw new Error('The recording link starts with https://');
  checkFiles(input.files);
  const id = randomUUID();
  await sqlp().begin(async (tx) => {
    await tx`
      INSERT INTO support_tickets (id, tenant_id, raised_by_kind, raised_by, category, priority, subject, description, recording_url, page, browser, app_version)
      VALUES (${id}, ${v.kind === 'company' ? v.tenantId : input.tenantId}, ${v.kind}, ${v.userId}, ${input.category}, ${input.priority}, ${input.subject.trim().slice(0, 160)},
              ${input.description.trim().slice(0, 8000)}, ${input.recordingUrl || null}, ${input.page.slice(0, 300) || null}, ${input.browser.slice(0, 400) || null}, ${input.appVersion.slice(0, 40) || null})`;
    await addFiles(tx, id, v.kind === 'company' ? v.tenantId : input.tenantId, v, input.files);
  });
  const [r] = await sqlp()`${SELECT()} WHERE t.id = ${id}`;
  if (r!.handler === 'partner' && v.kind === 'company') await tellStaff(r!, 'New ticket', String(r!.description));
  if (r!.handler === 'bookone' && String(r!.priority) === 'urgent') await tellOperators(r!, 'Urgent ticket');
  return id;
}

/** A reply; `waitFor` says whose turn it is next. A company's reply reopens a resolved ticket. */
export async function replyTicket(id: string, v: Viewer, input: { body: string; internal: boolean; waitFor: 'customer' | 'partner' | null; files: Upload[] }): Promise<void> {
  const r = await rowFor(id, v);
  if (!input.body.trim()) throw new Error('Write a message.');
  checkFiles(input.files);
  const status = String(r.status);
  const withBookOne = r.handler === 'bookone';
  const working = withBookOne && r.partner_id ? 'escalated' : 'open';
  const internal = v.kind !== 'company' && input.internal;
  let next = status;
  if (v.kind === 'company') {
    if (status === 'resolved') next = 'open';
    else if (status === 'waiting_customer') next = working;
  } else if (v.kind === 'partner') {
    if (withBookOne) next = status === 'waiting_partner' ? 'escalated' : status;
    else if (!internal && status !== 'resolved') next = input.waitFor === 'customer' ? 'waiting_customer' : 'open';
  } else if (status !== 'resolved') {
    if (input.waitFor === 'partner') next = 'waiting_partner';
    else if (!internal) next = input.waitFor === 'customer' ? 'waiting_customer' : working;
  }
  // A new ticket of a partner stays with it until BookOne is asked, so BookOne only leaves notes there.
  if (v.kind === 'bookone' && !withBookOne) throw new Error('The support partner has this ticket. It comes to BookOne when the partner escalates it.');
  await sqlp().begin(async (tx) => {
    await say(tx, r, v, input.body, { internal });
    await addFiles(tx, id, String(r.tenant_id), v, input.files);
    if (next !== status) await tx`UPDATE support_tickets SET status = ${next} WHERE id = ${id}`;
  });
  if (v.kind === 'company') await tellStaff(r, 'New reply', input.body);
  else {
    if (!internal) await tellCustomer(r, v.kind === 'partner' ? `${String(r.partner_name)} answered` : 'BookOne answered', input.body);
    if (v.kind === 'bookone' && r.partner_id) await tellStaff(r, input.waitFor === 'partner' ? 'BookOne asks you' : 'BookOne answered', input.body);
  }
}

export async function resolveTicket(id: string, v: Viewer, body: string): Promise<void> {
  const r = await rowFor(id, v);
  if (v.kind === 'company') return closeTicket(id, v);
  if (v.kind === 'partner' ? r.handler !== 'partner' : r.handler !== 'bookone') throw new Error('Someone else is working on this ticket now.');
  if (!body.trim()) throw new Error('Say what solved it.');
  await sqlp().begin(async (tx) => {
    await say(tx, r, v, body);
    await tx`UPDATE support_tickets SET status = 'resolved' WHERE id = ${id}`;
    await say(tx, r, v, 'Marked as resolved.', { event: true });
  });
  await tellCustomer(r, 'Your ticket is resolved', `${body}\n\nIf it is not solved, reply in the ticket and it opens again. You can also rate the help there.`);
  if (v.kind === 'bookone' && r.partner_id) await tellStaff(r, 'BookOne resolved it', body);
}

/** The company says it is done: closed at once, whatever its status. */
async function closeTicket(id: string, v: Viewer): Promise<void> {
  const r = await rowFor(id, v);
  if (r.status === 'closed') throw new Error('This ticket is already closed.');
  await sqlp().begin(async (tx) => {
    if (r.status !== 'resolved') await tx`UPDATE support_tickets SET status = 'resolved' WHERE id = ${id}`;
    await say(tx, r, v, 'Closed by the company: it is solved.', { event: true });
    await tx`UPDATE support_tickets SET status = 'closed' WHERE id = ${id}`;
  });
}

export async function reopenTicket(id: string, v: Viewer, body: string): Promise<void> {
  const r = await rowFor(id, v);
  if (!body.trim()) throw new Error('Say what is still wrong.');
  await sqlp().begin(async (tx) => {
    const rows = await tx`UPDATE support_tickets SET status = 'open' WHERE id = ${id} AND status IN ('resolved', 'closed') RETURNING id`;
    if (!rows[0]) throw new Error('This ticket is already open.');
    await say(tx, r, v, body);
  });
  const [now] = await sqlp()`${SELECT()} WHERE t.id = ${id}`;
  await tellStaff(now!, 'Reopened', body);
}

/** The partner passes the ticket to BookOne with what it tried (design 10.4). */
export async function escalateTicket(id: string, v: Viewer, summary: string): Promise<void> {
  const r = await rowFor(id, v);
  if (v.kind !== 'partner' || r.handler !== 'partner') throw new Error('Only the support partner working on a ticket escalates it.');
  if (summary.trim().length < 10) throw new Error('Say what you tried, so BookOne does not start again (at least 10 letters).');
  await sqlp().begin(async (tx) => {
    await say(tx, r, v, `What we tried: ${summary}`, { internal: true });
    await tx`
      UPDATE support_tickets SET handler = 'bookone', status = 'escalated', escalated_at = now(), escalated_by = ${v.userId}, escalation_summary = ${summary.trim().slice(0, 4000)}
       WHERE id = ${id}`;
    await say(tx, r, v, 'Passed to BookOne support.', { event: true });
  });
  await tellOperators(r, 'Escalated');
}

export async function handBackTicket(id: string, v: Viewer, notes: string): Promise<void> {
  const r = await rowFor(id, v);
  if (v.kind !== 'bookone') throw new Error('Only BookOne hands a ticket back.');
  if (!notes.trim()) throw new Error('Tell the partner what to do.');
  await sqlp().begin(async (tx) => {
    await say(tx, r, v, notes, { internal: true });
    await tx`UPDATE support_tickets SET handler = 'partner', status = 'open' WHERE id = ${id}`;
    await say(tx, r, v, `Back with ${String(r.partner_name)}.`, { event: true });
  });
  await tellStaff(r, 'BookOne handed it back', notes);
}

export async function rateTicket(id: string, v: Viewer, score: number, comment: string): Promise<void> {
  if (v.kind !== 'company') throw new Error('The company rates the help it got.');
  await rowFor(id, v);
  if (!Number.isInteger(score) || score < 1 || score > 5) throw new Error('Choose 1 to 5.');
  await sqlp()`UPDATE support_tickets SET csat_score = ${score}, csat_comment = ${comment.trim().slice(0, 1000) || null}, csat_by = ${v.userId} WHERE id = ${id}`;
}

/** Asks the company for access from the ticket (design 8.5, 8.6): it ends when the ticket closes. */
export async function requestTicketAccess(id: string, v: Viewer, input: { roleId: string; days: number; note: string }): Promise<void> {
  const r = await rowFor(id, v);
  if (v.kind === 'company') throw new Error('Give access in Company → Access.');
  const tenantId = String(r.tenant_id);
  const job = (await companyJobs(tenantId)).find((j) => j.id === input.roleId);
  if (!job) throw new Error('Choose one of the company’s jobs.');
  if (!input.note.trim()) throw new Error('Say what you need the access for.');
  const [open] = await sqlp()`
    SELECT 1 FROM access_grants WHERE purpose_id = ${id} AND status IN ('requested', 'active')
       AND partner_id = ${v.kind === 'partner' ? v.partnerId : sqlp()`public.bookone_partner_id()`}`;
  if (open) throw new Error('You already asked for access from this ticket.');
  await sqlp().begin(async (tx) => {
    if (v.kind === 'bookone') await tx`SELECT public.bookone_operator_member(${v.userId})`;
    await tx`
      INSERT INTO access_grants (tenant_id, partner_id, purpose, purpose_id, role_id, write_access, sensitive, note, ends_at, status, requested_by_kind, requested_by)
      VALUES (${tenantId}, ${v.kind === 'partner' ? v.partnerId : tx`public.bookone_partner_id()`}, ${v.kind === 'partner' ? 'ticket' : 'bookone_support'}, ${id}, ${input.roleId},
              ${job.write}, ${job.sensitive}, ${input.note.trim().slice(0, 500)}, now() + make_interval(days => ${input.days}), 'requested', 'partner', ${v.userId})`;
    await say(tx, r, v, `Asked for access to the books as ${job.name}, for ${input.days} day${input.days === 1 ? '' : 's'}. An owner or admin decides in Company → Access.`, { event: true });
  });
  const who = v.kind === 'partner' ? String(r.partner_name) : 'BookOne support';
  await tellCompanySide(tenantId, `${who} asks for access to your books`, `For ticket T-${String(r.number)}, as ${job.name}: ${input.note.trim()}\n\nApprove or decline in Company → Access.`, `ticket_access:${id}:${Date.now()}`);
}

// ---------- Telling people ----------

const excerpt = (s: string) => (s.length > 600 ? `${s.slice(0, 600)}…` : s);
const about = (r: Record<string, unknown>) => `T-${String(r.number)} ${String(r.subject)}`;

/** Whoever is working on it: the partner's people. BookOne's queue is Control Room → Support. */
async function tellStaff(r: Record<string, unknown>, what: string, body: string): Promise<void> {
  if (!r.partner_id) return;
  await tellPartnerSide(String(r.partner_id), `${what}: ${about(r)}`, `${String(r.tenant_name)}\n\n${excerpt(body)}`, `ticket:${String(r.id)}:${randomUUID()}`, `/hub/tickets/${String(r.id)}`, true);
}

/** The person who raised it; when the partner did, the company's owners and admins. */
async function tellCustomer(r: Record<string, unknown>, what: string, body: string): Promise<void> {
  const text = `${about(r)}\n\n${excerpt(body)}\n\nOpen it in BookOne: Get help → Your tickets.`;
  if (r.raised_by_kind !== 'company') return tellCompanySide(String(r.tenant_id), `${what}: ${about(r)}`, text, `ticket:${String(r.id)}:${randomUUID()}`);
  const [u] = await sqlp()`SELECT email FROM users WHERE id::text = ${String(r.raised_by)} AND voided_at IS NULL`;
  if (u) await queueEmail({ to: String(u.email), template: 'support', subject: `${what}: ${about(r)}`, body: text });
}

async function tellOperators(r: Record<string, unknown>, what: string): Promise<void> {
  const rows = await sqlp()`SELECT DISTINCT lower(email) AS email FROM users WHERE role = 'super_admin' AND voided_at IS NULL`;
  for (const u of rows) await queueEmail({ to: String(u.email), template: 'support_operator', subject: `${what}: ${about(r)}`, body: `${String(r.tenant_name)} · ${String(r.priority)}\n\nControl Room → Support.` });
}

// ---------- Service levels (Control Room → Support) ----------

export type ServiceRow = { partnerId: string | null; name: string; tickets: number; open: number; overdue: number; onTimePct: number | null; csatPct: number | null; ratings: number; warning: string | null };

/** The last 90 days by who had to answer: first answers on time, and ratings of 4 or 5. BookOne's own are a row too. */
export async function serviceLevels(): Promise<ServiceRow[]> {
  const rows = await sqlp()`
    WITH t AS (
      SELECT t.*, CASE WHEN t.first_responded_at IS NOT NULL THEN t.first_response_partner_id ELSE t.partner_id END AS answers
        FROM support_tickets t WHERE t.created_at > now() - interval '90 days')
    SELECT t.answers, coalesce(o.trading_name, o.legal_name, 'BookOne') AS name, count(*)::int AS tickets,
           count(*) FILTER (WHERE t.status NOT IN ('resolved', 'closed'))::int AS open,
           count(*) FILTER (WHERE t.status NOT IN ('resolved', 'closed') AND t.fix_due < now())::int AS overdue,
           count(*) FILTER (WHERE t.first_due IS NOT NULL AND (t.first_responded_at IS NOT NULL OR t.first_due < now()))::int AS due,
           count(*) FILTER (WHERE t.first_responded_at <= t.first_due)::int AS on_time,
           count(t.csat_score)::int AS ratings, count(*) FILTER (WHERE t.csat_score >= 4)::int AS good
      FROM t LEFT JOIN partner_orgs o ON o.id = t.answers GROUP BY t.answers, o.trading_name, o.legal_name ORDER BY 2`;
  const [terms] = await sqlp()`SELECT settings FROM programme_terms WHERE role = 'support' ORDER BY version DESC LIMIT 1`;
  const min = (terms?.settings ?? {}) as Record<string, number>;
  return rows.map((r) => {
    const onTimePct = Number(r.due) ? Math.round((Number(r.on_time) / Number(r.due)) * 100) : null;
    const csatPct = Number(r.ratings) ? Math.round((Number(r.good) / Number(r.ratings)) * 100) : null;
    // A warning needs five tickets behind it, so one bad day is not a pattern.
    const slow = r.answers && Number(r.due) >= 5 && onTimePct! < (min.first_response_min_bp ?? 8500) / 100;
    const unhappy = r.answers && Number(r.ratings) >= 5 && csatPct! < (min.csat_min_bp ?? 8000) / 100;
    return {
      partnerId: r.answers ? String(r.answers) : null,
      name: String(r.name),
      tickets: Number(r.tickets),
      open: Number(r.open),
      overdue: Number(r.overdue),
      onTimePct,
      csatPct,
      ratings: Number(r.ratings),
      warning: slow && unhappy ? 'Slow answers and low ratings' : slow ? 'Slow first answers' : unhappy ? 'Low ratings' : null,
    };
  });
}

export type SupportSettings = {
  dayStart: string;
  dayEnd: string;
  workdays: number[];
  targets: Record<string, { first: number; fix: number }>;
  closeDays: number;
  reopenDays: number;
  proposalDays: number;
  holidays: { day: string; name: string }[];
};

export async function supportSettings(): Promise<SupportSettings> {
  const [[s], holidays] = await Promise.all([
    sqlp()`SELECT *, day_start::text AS ds, day_end::text AS de FROM support_settings WHERE id = 1`,
    sqlp()`SELECT day::text AS day, name FROM business_holidays WHERE day >= (now() AT TIME ZONE 'Asia/Colombo')::date ORDER BY day`,
  ]);
  return {
    dayStart: String(s!.ds).slice(0, 5),
    dayEnd: String(s!.de).slice(0, 5),
    workdays: s!.workdays as number[],
    targets: s!.targets as SupportSettings['targets'],
    closeDays: Number(s!.close_days),
    reopenDays: Number(s!.reopen_days),
    proposalDays: Number(s!.proposal_days),
    holidays: holidays.map((h) => ({ day: String(h.day), name: String(h.name) })),
  };
}

export async function saveSupportSettings(s: Omit<SupportSettings, 'holidays'>, by: string): Promise<void> {
  if (!/^\d{2}:\d{2}$/.test(s.dayStart) || !/^\d{2}:\d{2}$/.test(s.dayEnd) || s.dayEnd <= s.dayStart) throw new Error('The support day ends after it starts (for example 08:30 to 17:30).');
  if (s.workdays.length === 0) throw new Error('Choose at least one working day.');
  await sqlp()`
    UPDATE support_settings SET day_start = ${s.dayStart}::time, day_end = ${s.dayEnd}::time, workdays = ${s.workdays}, targets = ${JSON.stringify(s.targets)}::text::jsonb,
           close_days = ${s.closeDays}, reopen_days = ${s.reopenDays}, proposal_days = ${s.proposalDays}, updated_by = ${by} WHERE id = 1`;
}

export async function saveHoliday(day: string, name: string, by: string): Promise<void> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('Choose the day.');
  if (name.trim().length < 2) throw new Error('Name the holiday.');
  await sqlp()`INSERT INTO business_holidays (day, name, added_by) VALUES (${day}, ${name.trim().slice(0, 120)}, ${by}) ON CONFLICT (day) DO UPDATE SET name = excluded.name, added_by = excluded.added_by`;
}

export async function removeHoliday(day: string): Promise<void> {
  await sqlp()`DELETE FROM business_holidays WHERE day = ${day}`;
}

/**
 * Ask the books: one question in a chat, answered as server-sent events (docs/AI_AGENTS_DESIGN.md sections 3.3, 4 and 8.3).
 * POST /api/ai/sessions/new/messages starts a chat; /api/ai/sessions/<id>/messages continues one of the person's own.
 *
 * Events: session {id,title} · text {text} · tool_start {id,name,label} · tool_end {id,isError,preview} · fallback {from,to}
 * · done {status,note,costLkr,model,budget} · title {title} · error {message}. Closing the request stops the run; what was
 * said so far is kept.
 */
import { NextResponse } from 'next/server';
import { requireTenantContext } from '@bookone/auth';
import { pgClient, withTenantContext } from '@bookone/db';
import { runAgent, ZERO_USAGE, type RunEvent, type RunResult } from '@bookone/ai';
import { getMyAccess } from '@/lib/access';
import { budgetState } from '@/lib/ai-budget';
import { askBooksSystem, TITLE_SYSTEM } from '@/lib/ai-prompts';
import {
  AI_BLOCK_MESSAGE,
  addMonthUsage,
  appendMessages,
  askBlock,
  closeStaleRuns,
  finishRun,
  historyForModel,
  loadAiState,
  modelsForRole,
  recordStep,
  remainingUsd,
  runMessagesToStore,
  sessionMessages,
  startRun,
  type AiState,
} from '@/lib/ai-runtime';
import { askBooksTools } from '@/lib/ai-tools';
import { toolLabel } from '@/lib/ai-view';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Most a chat answer may cost, in USD, before the run stops (the month's limit also caps it). */
const RUN_CAP_USD = { main: 0.6, deep: 2 };

type Body = { text?: unknown; deep?: unknown; screen?: { path?: unknown; label?: unknown } | null };

const fail = (status: number, message: string) => NextResponse.json({ error: message }, { status });

function today(timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (id !== 'new' && !UUID.test(id)) return fail(404, 'That chat was not found.');

  let user: Awaited<ReturnType<typeof requireTenantContext>>;
  try {
    user = await requireTenantContext();
  } catch {
    return fail(401, 'Sign in again to use the AI assistant.');
  }
  const body = (await request.json().catch(() => ({}))) as Body;
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (!text) return fail(400, 'Type a question first.');
  if (text.length > 4000) return fail(400, 'That question is too long. Keep it under 4,000 characters.');
  const deep = body.deep === true;
  const screen =
    body.screen && typeof body.screen.path === 'string' && body.screen.path.startsWith('/')
      ? { path: body.screen.path.slice(0, 200), label: typeof body.screen.label === 'string' ? body.screen.label.slice(0, 120) : null }
      : null;

  const access = await getMyAccess();
  if (!access) return fail(403, AI_BLOCK_MESSAGE.no_permission);
  const tenantId = user.tenantId;

  // Everything checked and the chat prepared on short database calls; none is held during the run.
  const prep = await withTenantContext(tenantId, async () => {
    const state = await loadAiState(tenantId);
    const block = askBlock(state, { canUse: access.allows('ai.assistant.use', 'write') });
    if (block) return { error: { status: block === 'over_budget' ? 402 : 403, message: AI_BLOCK_MESSAGE[block] } } as const;
    const q = pgClient();
    const [company] = await q<{ name: string; currency: string | null; tz: string | null }[]>`
      SELECT t.name, cp.base_currency AS currency, cp.timezone AS tz
        FROM tenants t LEFT JOIN company_profiles cp ON cp.tenant_id = t.id WHERE t.id = ${tenantId} LIMIT 1`;
    let sessionId = id;
    let title = 'New chat';
    if (id === 'new') {
      const [row] = await q<{ id: string }[]>`
        INSERT INTO ai_sessions (tenant_id, user_id, kind, context) VALUES (${tenantId}, ${user.id}, 'chat', ${JSON.stringify(screen ?? {})}::jsonb)
        RETURNING id`;
      sessionId = row!.id;
    } else {
      const [row] = await q<{ title: string; archived_at: Date | null }[]>`
        SELECT title, archived_at FROM ai_sessions WHERE id = ${id} AND tenant_id = ${tenantId} AND user_id = ${user.id}`;
      if (!row) return { error: { status: 404, message: 'That chat was not found.' } } as const;
      if (row.archived_at) return { error: { status: 409, message: 'That chat is archived. Restore it to continue.' } } as const;
      title = row.title;
    }
    return { state, company, sessionId, title } as const;
  });
  if ('error' in prep && prep.error) return fail(prep.error.status, prep.error.message);
  const { state, company, sessionId } = prep as Exclude<typeof prep, { error: unknown }>;
  let title = (prep as { title: string }).title;

  await closeStaleRuns(tenantId, sessionId);
  const busy = await withTenantContext(tenantId, async () => {
    const [r] = await pgClient()<{ n: number }[]>`SELECT count(*)::int AS n FROM ai_runs WHERE session_id = ${sessionId} AND status = 'running'`;
    return Number(r?.n ?? 0) > 0;
  });
  if (busy) return fail(409, 'This chat is still answering. Wait for it, or press Stop.');

  const models = await withTenantContext(tenantId, async () => {
    const main = await modelsForRole('main', state);
    if (!deep) return main;
    const d = await modelsForRole('deep', state);
    return d.specs.length ? d : main;
  });
  if (models.specs.length === 0) {
    console.error('[ai] no model for company', tenantId, models.skipped);
    return fail(503, AI_BLOCK_MESSAGE.no_model);
  }

  const timeZone = company?.tz || 'Asia/Colombo';
  const tools = askBooksTools({
    tenantId,
    access,
    modules: { assets: state.modules.assets, inventory: state.modules.inventory, sales: state.modules.sales, purchase: state.modules.purchase },
    timeZone,
  });
  const history = historyForModel(await sessionMessages(tenantId, sessionId));
  const userMessage = { role: 'user' as const, content: [{ type: 'text' as const, text }] };
  await appendMessages(tenantId, sessionId, [{ role: 'user', content: userMessage.content }]);
  const runId = await startRun({ tenantId, sessionId, agent: 'ask_books', userId: user.id });

  const system = askBooksSystem({
    company: company?.name ?? 'this company',
    currency: company?.currency || 'LKR',
    today: today(timeZone),
    timeZone,
    screen,
    toolNames: tools.map((t) => t.name),
  });

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const send = (event: string, data: unknown) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          open = false;
        }
      };
      send('session', { id: sessionId, title, runId });
      let modelCalls = 0;
      let result: RunResult;
      try {
        result = await runAgent({
          models: models.specs,
          system,
          messages: [...history, userMessage],
          tools,
          signal: request.signal,
          limits: { maxCostUsd: Math.min(remainingUsd(state), deep ? RUN_CAP_USD.deep : RUN_CAP_USD.main) },
          onEvent: (e: RunEvent) => {
            if (e.type === 'text') send('text', { text: e.text });
            else if (e.type === 'tool_start') send('tool_start', { id: e.id, name: e.name, label: toolLabel(e.name, e.input) });
            else if (e.type === 'tool_end') send('tool_end', { id: e.id, isError: e.isError, preview: e.summary });
            else if (e.type === 'fallback') send('fallback', { from: e.from, to: e.to });
          },
          onStep: (s) => {
            if (s.kind === 'model') modelCalls += 1;
            return recordStep(tenantId, runId, s).catch((err) => console.error('[ai] step', err));
          },
        });
      } catch (err) {
        console.error('[ai] run', err);
        result = { status: 'failed', messages: [], usage: ZERO_USAGE, costUsd: 0, steps: 0, fallbacks: 0, note: 'The assistant stopped unexpectedly.' };
      }

      const costLkr = await finishRun(tenantId, runId, result, state.usdToLkr).catch((err) => {
        console.error('[ai] finish', err);
        return 0;
      });
      await appendMessages(tenantId, sessionId, runMessagesToStore(result, runId)).catch((err) => console.error('[ai] messages', err));
      await addMonthUsage({
        tenantId,
        month: state.month,
        agent: 'ask_books',
        calls: modelCalls,
        usage: result.usage,
        costUsd: result.costUsd,
        costLkr,
      }).catch((err) => console.error('[ai] usage', err));
      const usedLkr = state.usedLkr + costLkr;
      send('done', {
        status: result.status,
        note: noteFor(result),
        costLkr,
        model: result.model ?? null,
        budget: { state: budgetState(usedLkr, state.limitLkr), usedLkr, limitLkr: state.limitLkr },
      });

      if (title === 'New chat' && result.status !== 'failed') {
        title = await nameChat(state, text).catch(() => fallbackTitle(text));
        await withTenantContext(tenantId, () => pgClient()`UPDATE ai_sessions SET title = ${title} WHERE id = ${sessionId} AND title = 'New chat'`).catch(
          (err) => console.error('[ai] title', err),
        );
        send('title', { title });
      }
      open = false;
      try {
        controller.close();
      } catch {
        // The browser already went away.
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    },
  });
}

/** What to tell the person when a run did not finish normally. */
function noteFor(r: RunResult): string | null {
  if (r.status === 'done') return null;
  if (r.status === 'over_budget') return "Stopped: this answer reached the month's AI limit.";
  if (r.status === 'stopped') {
    if (r.note === 'aborted') return 'Stopped.';
    if (r.note === 'step_limit' || r.note === 'time_limit') return 'Stopped: the question needed more steps than allowed. Try a narrower question.';
    if (r.note === 'refusal') return 'The model declined to answer that.';
    if (r.note === 'max_tokens') return 'The answer was cut short. Ask for less at a time.';
    return 'Stopped.';
  }
  return 'Something went wrong while answering. Try again in a moment.';
}

function fallbackTitle(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > 60 ? `${clean.slice(0, 59)}…` : clean;
}

/** A short title from the light model, counted in the month's usage. Falls back to the question's start. */
async function nameChat(state: AiState, question: string): Promise<string> {
  const light = await withTenantContext(state.tenantId, () => modelsForRole('light', state));
  if (!light.specs.length) return fallbackTitle(question);
  const run = await runAgent({
    models: light.specs,
    system: TITLE_SYSTEM,
    messages: [{ role: 'user', content: [{ type: 'text', text: question.slice(0, 1000) }] }],
    tools: [],
    maxTokens: 40,
    limits: { maxSteps: 1, maxMs: 20_000, maxCostUsd: 0.01 },
  });
  const costLkr = Math.round(run.costUsd * state.usdToLkr * 100) / 100;
  await addMonthUsage({ tenantId: state.tenantId, month: state.month, agent: 'titles', calls: 1, usage: run.usage, costUsd: run.costUsd, costLkr });
  const answer = run.messages
    .flatMap((m) => m.content)
    .filter((b) => b.type === 'text')
    .map((b) => (b as { text: string }).text)
    .join(' ')
    .replace(/["'.\n]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return answer ? answer.slice(0, 80) : fallbackTitle(question);
}

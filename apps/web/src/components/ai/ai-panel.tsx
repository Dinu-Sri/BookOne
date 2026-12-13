'use client';

/**
 * The AI panel (docs/AI_AGENTS_DESIGN.md section 3). It lives in the root layout so it stays open, and a chat keeps
 * streaming, while the person moves between screens. It shows only on screens whose shell has the AI button (that is,
 * when AI is on and this job may use it).
 *
 * Desktop (1100 px and wider): docked on the right, the page narrows, 420 px by default and 360–640 px by dragging its
 * left edge. Narrower: an overlay sheet with a scrim. Open or closed, width and the current chat are remembered per company.
 */
import { Archive, ArchiveRestore, History, ListChecks, MessageSquarePlus, Pencil, Pin, PinOff, Square, ThumbsDown, ThumbsUp, X } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  archiveAiSession,
  getAiPanel,
  getAiSession,
  pinAiSession,
  renameAiSession,
  restoreAiSession,
  sendAiFeedback,
  type AiPanelState,
  type AiSessionRow,
} from '@/app/actions/ai-sessions';
import { AiMark, runFailed, runMarkState } from '@/components/ai/ai-mark';
import { AiMarkdown } from '@/components/ai/ai-markdown';
import { AiTasks } from '@/components/ai/ai-tasks';
import { AI_EVENT, aiPanelSignal, currentAiTenant, type AiPanelMessage } from '@/components/ai/ai-signal';
import { pushStatusToast } from '@/components/layout/status-toast';
import { askText } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { SearchField, TextAreaField } from '@/components/ui/text-field';
import type { AiChip, AiViewItem, AiViewPart } from '@/lib/ai-view';

const MIN_W = 360;
const MAX_W = 640;
const DEFAULT_W = 420;
const DOCK_AT = 1100;

type Saved = { open: boolean; width: number; sessionId: string | null };
const storeKey = (tenantId: string) => `bookone.ai.panel.${tenantId}`;

function load(tenantId: string): Saved {
  try {
    const raw = JSON.parse(localStorage.getItem(storeKey(tenantId)) ?? 'null') as Partial<Saved> | null;
    return {
      open: Boolean(raw?.open),
      width: Math.min(MAX_W, Math.max(MIN_W, Number(raw?.width) || DEFAULT_W)),
      sessionId: typeof raw?.sessionId === 'string' ? raw.sessionId : null,
    };
  } catch {
    return { open: false, width: DEFAULT_W, sessionId: null };
  }
}

/** A live answer being streamed: its parts as they arrive. */
/** failed: the request did not get an answer (not a stop by the person), so the mascot shows the "something failed" face. */
type Live = { parts: AiViewPart[]; note?: string | null; failed?: boolean };

/** Once per browser: the mascot says hello the first time the panel opens on an empty chat. */
const HELLO_KEY = 'bookone.ai.hello';

const SUGGESTIONS = ['What was our profit this month?', 'Who owes us the most?', 'How much VAT do we owe this month?', 'What did we pay in bank charges last month?'];

function suggestionsFor(path: string): string[] {
  if (path.startsWith('/reports')) return ['Explain this month’s profit', 'Compare profit with last month', 'What is our cash position?', 'Show the trial balance totals'];
  if (path.startsWith('/sales')) return ['Which customers are more than 60 days overdue?', 'Who owes us the most?', 'How much did we sell this month?', SUGGESTIONS[2]!];
  if (path.startsWith('/purchase')) return ['Which supplier bills are overdue?', 'Who do we owe the most?', 'How much did we buy this month?', SUGGESTIONS[3]!];
  if (path.startsWith('/inventory')) return ['Which items are below the reorder level?', 'What is our stock worth?', SUGGESTIONS[0]!, SUGGESTIONS[1]!];
  if (path.startsWith('/assets')) return ['What is the book value of our assets?', 'Book value by category', SUGGESTIONS[0]!, SUGGESTIONS[1]!];
  return SUGGESTIONS;
}

function group(s: AiSessionRow, now: Date): string {
  if (s.pinned) return 'Pinned';
  const d = new Date(s.lastActivityAt);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86_400_000);
  if (diff <= 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  if (diff < 7) return 'Last 7 days';
  return 'Older';
}

const fmtLkr = (n: number) => `LKR ${n.toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Server-sent events from the answer route, one at a time. */
async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<{ event: string; data: unknown }> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let cut: number;
    while ((cut = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, cut);
      buf = buf.slice(cut + 2);
      let event = 'message';
      let data = '';
      for (const line of chunk.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data += line.slice(5).trim();
      }
      try {
        yield { event, data: data ? JSON.parse(data) : null };
      } catch {
        // A broken event is skipped.
      }
    }
  }
}

export function AiPanel() {
  const pathname = usePathname() ?? '/';
  const [tenantId, setTenantId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [width, setWidth] = useState(DEFAULT_W);
  const [wide, setWide] = useState(true);
  const [view, setView] = useState<'chat' | 'history' | 'tasks'>('chat');
  // A background agent is working (Tasks tab): the mark waits while the chat is quiet.
  const [tasksRunning, setTasksRunning] = useState(false);
  const [panel, setPanel] = useState<AiPanelState | null>(null);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [title, setTitle] = useState('New chat');
  const [items, setItems] = useState<AiViewItem[]>([]);
  const [live, setLive] = useState<Live | null>(null);
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [deep, setDeep] = useState(false);
  const [busy, setBusy] = useState(false);
  const [rated, setRated] = useState<Record<string, 1 | -1>>({});
  const [archivedView, setArchivedView] = useState(false);
  const [find, setFind] = useState('');
  const [opening, setOpening] = useState(false);
  /** Done or error, shown by the mark for a moment after a run ends. */
  const [flash, setFlash] = useState<'done' | 'error' | null>(null);
  const [hello, setHello] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const threadRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const hideTimer = useRef<number | null>(null);

  // ---------------------------------------------------------------- company, open state and layout

  useEffect(() => {
    const start = currentAiTenant();
    if (start) setTenantId(start);
    const onMessage = (e: Event) => {
      const m = (e as CustomEvent<AiPanelMessage>).detail;
      if (m.action === 'available') {
        if (hideTimer.current) window.clearTimeout(hideTimer.current);
        setTenantId(m.tenantId);
      } else if (m.action === 'unavailable') {
        // A page change unmounts one shell and mounts the next; wait a moment before hiding.
        if (hideTimer.current) window.clearTimeout(hideTimer.current);
        hideTimer.current = window.setTimeout(() => setTenantId(currentAiTenant()), 400);
      } else if (m.action === 'toggle') setOpen((v) => !v);
      else if (m.action === 'open') {
        setOpen(true);
        if (m.prompt) setDraft(m.prompt);
      } else if (m.action === 'close') setOpen(false);
    };
    window.addEventListener(AI_EVENT, onMessage);
    return () => window.removeEventListener(AI_EVENT, onMessage);
  }, []);

  // Restore this company's panel when its shell appears.
  useEffect(() => {
    if (!tenantId) return;
    const s = load(tenantId);
    setOpen(s.open);
    setWidth(s.width);
    setSessionId(s.sessionId);
    setItems([]);
    setTitle('New chat');
    setPanel(null);
  }, [tenantId]);

  useEffect(() => {
    if (!tenantId) return;
    try {
      localStorage.setItem(storeKey(tenantId), JSON.stringify({ open, width, sessionId } satisfies Saved));
    } catch {
      // Private mode: nothing is remembered.
    }
  }, [tenantId, open, width, sessionId]);

  const shown = Boolean(tenantId) && open;

  useEffect(() => {
    aiPanelSignal({ action: 'state', open: shown });
  }, [shown, tenantId]);

  useEffect(() => {
    const media = window.matchMedia(`(min-width: ${DOCK_AT}px)`);
    const set = () => setWide(media.matches);
    set();
    media.addEventListener('change', set);
    return () => media.removeEventListener('change', set);
  }, []);

  useEffect(() => {
    const docked = shown && wide;
    document.body.classList.toggle('ai-docked', docked);
    document.documentElement.style.setProperty('--ai-panel-w', `${width}px`);
    return () => document.body.classList.remove('ai-docked');
  }, [shown, wide, width]);

  // ---------------------------------------------------------------- loading

  const refreshPanel = useCallback(async (archived = false) => {
    const res = await getAiPanel({ archived });
    if (res.ok) {
      setPanel(res);
      setPanelError(null);
    } else setPanelError(res.error);
  }, []);

  const openSession = useCallback(async (id: string | null) => {
    setSessionId(id);
    setLive(null);
    setPendingQuestion(null);
    setRated({});
    if (!id) {
      setItems([]);
      setTitle('New chat');
      return;
    }
    setOpening(true);
    setTitle('');
    const res = await getAiSession(id).finally(() => setOpening(false));
    if (res.ok) {
      setItems(res.items);
      setTitle(res.session.title);
    } else {
      setSessionId(null);
      setItems([]);
      setTitle('New chat');
    }
  }, []);

  useEffect(() => {
    if (!shown) return;
    void refreshPanel(false);
    if (sessionId && items.length === 0 && !busy) void openSession(sessionId);
    // Load once when the panel opens for a company.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, tenantId]);

  useEffect(() => {
    if (shown && view === 'chat') composerRef.current?.focus();
  }, [shown, view]);

  useEffect(() => {
    const el = threadRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [items, live, pendingQuestion]);

  // ---------------------------------------------------------------- the mark (design 3.6)

  // While a run goes: reading a report shows "tool", answer text arriving shows "writing", anything else "thinking".
  // After it: done or error for a moment, then idle. The header's mark follows through the activity signal.
  const chatMark = runMarkState(busy, live?.parts[live.parts.length - 1], flash);
  const markState = chatMark === 'idle' && tasksRunning ? 'waiting' : chatMark;
  const statusText = markState === 'tool' ? 'Reading your books…' : markState === 'writing' ? 'Writing…' : 'Thinking…';
  const empty = items.length === 0 && !pendingQuestion && !live && !opening;

  useEffect(() => {
    aiPanelSignal({ action: 'activity', state: markState });
  }, [markState]);

  useEffect(() => {
    if (!flash) return;
    const id = window.setTimeout(() => setFlash(null), flash === 'done' ? 2600 : 2200);
    return () => window.clearTimeout(id);
  }, [flash]);

  // The mascot's first hello: once per browser, on an empty chat the assistant can answer.
  useEffect(() => {
    if (!shown || view !== 'chat' || !empty || !panel || panel.blocked) return;
    try {
      if (localStorage.getItem(HELLO_KEY)) return;
      localStorage.setItem(HELLO_KEY, '1');
    } catch {
      return;
    }
    setHello(true);
    const id = window.setTimeout(() => setHello(false), 4500);
    return () => window.clearTimeout(id);
  }, [shown, view, empty, panel]);

  // ---------------------------------------------------------------- asking

  async function ask(question: string) {
    const text = question.trim();
    if (!text || busy) return;
    setBusy(true);
    setFlash(null);
    setHello(false);
    setDraft('');
    setPendingQuestion(text);
    setLive({ parts: [] });
    const controller = new AbortController();
    abortRef.current = controller;
    let currentId = sessionId;
    try {
      const res = await fetch(`/api/ai/sessions/${sessionId ?? 'new'}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, deep, screen: { path: pathname, label: document.title.replace(/ \| BookOne$/, '') } }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        const err = (await res.json().catch(() => null)) as { error?: string } | null;
        setLive({ parts: [], note: err?.error ?? 'The assistant could not answer. Try again.', failed: true });
        setFlash('error');
        if (res.status === 402 || res.status === 403) void refreshPanel(false);
        return;
      }
      for await (const { event, data } of readEvents(res.body)) {
        const d = (data ?? {}) as Record<string, unknown>;
        if (event === 'session') {
          currentId = String(d.id);
          setSessionId(currentId);
          if (typeof d.title === 'string') setTitle(d.title);
        } else if (event === 'text') {
          const chunk = String(d.text ?? '');
          setLive((l) => {
            const parts = [...(l?.parts ?? [])];
            const last = parts[parts.length - 1];
            if (last?.type === 'text') parts[parts.length - 1] = { type: 'text', text: last.text + chunk };
            else parts.push({ type: 'text', text: chunk });
            return { ...l, parts };
          });
        } else if (event === 'tool_start') {
          const chip: AiChip = { id: String(d.id), name: String(d.name), label: String(d.label) };
          setLive((l) => ({ ...l, parts: [...(l?.parts ?? []), { type: 'tool', chip }] }));
        } else if (event === 'tool_end') {
          setLive((l) => ({
            ...l,
            parts: (l?.parts ?? []).map((p) =>
              p.type === 'tool' && p.chip.id === d.id ? { type: 'tool', chip: { ...p.chip, isError: Boolean(d.isError), preview: String(d.preview ?? '') } } : p,
            ),
          }));
        } else if (event === 'done') {
          // The answer is in; naming the chat may still follow, but the person can ask again now.
          setBusy(false);
          // A provider or server failure ends the run with an error status, not a dropped stream: show it as failed.
          const status = String(d.status ?? 'done');
          const failed = runFailed(status);
          setFlash(status === 'done' ? 'done' : failed ? 'error' : null);
          setLive((l) => ({ parts: l?.parts ?? [], note: typeof d.note === 'string' ? d.note : null, failed }));
          const b = d.budget as { state: 'ok' | 'near' | 'over'; usedLkr: number; limitLkr: number } | undefined;
          if (b) setPanel((p) => (p ? { ...p, budget: { ...p.budget, ...b } } : p));
        } else if (event === 'title') {
          if (typeof d.title === 'string') setTitle(d.title);
        }
      }
    } catch (e) {
      if ((e as Error).name === 'AbortError') setLive((l) => ({ parts: l?.parts ?? [], note: 'Stopped.' }));
      else {
        setLive((l) => ({ parts: l?.parts ?? [], note: 'The connection dropped. What was answered so far is kept.', failed: true }));
        setFlash('error');
      }
    } finally {
      abortRef.current = null;
      setBusy(false);
      // The saved chat is the record: reload it (with message ids for feedback) once the answer is in.
      if (currentId) {
        const res = await getAiSession(currentId);
        if (res.ok) {
          setItems(res.items);
          setTitle(res.session.title);
          setLive((l) => (l?.note && l.note !== 'Stopped.' ? { parts: [], note: l.note, failed: l.failed } : null));
          setPendingQuestion(null);
        }
      }
    }
  }

  function stop() {
    abortRef.current?.abort();
  }

  function newChat() {
    if (busy) return;
    void openSession(null);
    setView('chat');
  }

  async function rename() {
    if (!sessionId) return;
    const next = await askText({ title: 'Rename chat', label: 'Name', defaultValue: title, confirmLabel: 'Rename' });
    if (next === null) return;
    const res = await renameAiSession(sessionId, next);
    if (!res.ok) return pushStatusToast({ kind: 'error', message: res.error });
    setTitle(next.trim());
    void refreshPanel(archivedView);
  }

  async function sessionAction(s: AiSessionRow, what: 'pin' | 'archive' | 'restore' | 'rename') {
    let res: { ok: true } | { ok: false; error: string };
    if (what === 'pin') res = await pinAiSession(s.id, !s.pinned);
    else if (what === 'archive') res = await archiveAiSession(s.id);
    else if (what === 'restore') res = await restoreAiSession(s.id);
    else {
      const next = await askText({ title: 'Rename chat', label: 'Name', defaultValue: s.title, confirmLabel: 'Rename' });
      if (next === null) return;
      res = await renameAiSession(s.id, next);
      if (res.ok && s.id === sessionId) setTitle(next.trim());
    }
    if (!res.ok) return pushStatusToast({ kind: 'error', message: res.error });
    if (what === 'archive' && s.id === sessionId) void openSession(null);
    void refreshPanel(archivedView);
  }

  async function rate(messageId: string, rating: 1 | -1) {
    if (rated[messageId]) return;
    let reason: string | undefined;
    if (rating === -1) {
      const r = await askText({
        title: 'What was wrong?',
        label: 'Tell us briefly (optional)',
        placeholder: 'For example: the figure does not match the report',
        confirmLabel: 'Send',
      });
      if (r === null) return;
      reason = r;
    }
    const res = await sendAiFeedback({ messageId, rating, reason });
    if (!res.ok) return pushStatusToast({ kind: 'error', message: res.error });
    setRated((x) => ({ ...x, [messageId]: rating }));
  }

  // ---------------------------------------------------------------- resizing

  function startResize(e: React.PointerEvent<HTMLDivElement>) {
    if (!wide) return;
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    const move = (ev: PointerEvent) => setWidth(Math.min(MAX_W, Math.max(MIN_W, startW + (startX - ev.clientX))));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.classList.remove('ai-resizing');
    };
    document.body.classList.add('ai-resizing');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  function resizeKey(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'ArrowLeft') setWidth((w) => Math.min(MAX_W, w + 20));
    if (e.key === 'ArrowRight') setWidth((w) => Math.max(MIN_W, w - 20));
  }

  // ---------------------------------------------------------------- drawing

  const grouped = useMemo(() => {
    const now = new Date();
    const list = (panel?.sessions ?? []).filter((s) => s.title.toLowerCase().includes(find.trim().toLowerCase()));
    const order = ['Pinned', 'Today', 'Yesterday', 'Last 7 days', 'Older'];
    const map = new Map<string, AiSessionRow[]>();
    for (const s of list) {
      const g = archivedView ? 'Archived' : group(s, now);
      map.set(g, [...(map.get(g) ?? []), s]);
    }
    return [...map.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
  }, [panel?.sessions, find, archivedView]);

  if (!shown) return null;

  const blocked = panel?.blocked ?? null;
  const budget = panel?.budget;

  const renderParts = (parts: AiViewPart[]) =>
    parts.map((p, i) =>
      p.type === 'text' ? (
        <AiMarkdown key={i} text={p.text} />
      ) : (
        <details key={p.chip.id} className={`ai-chip${p.chip.isError ? ' is-error' : ''}`}>
          <summary>{p.chip.label}</summary>
          {p.chip.preview ? <pre>{p.chip.preview}</pre> : <p className="ai-chip-wait">Reading…</p>}
        </details>
      ),
    );

  return (
    <>
      {!wide ? <div className="ai-scrim" onClick={() => setOpen(false)} aria-hidden /> : null}
      <aside
        className={`ai-panel ${wide ? 'is-docked' : 'is-sheet'}`}
        style={{ width: wide ? width : undefined }}
        aria-label="AI assistant"
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !draft && !busy) setOpen(false);
        }}
      >
        {wide ? (
          <div
            className="ai-resize"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize the AI panel"
            aria-valuemin={MIN_W}
            aria-valuemax={MAX_W}
            aria-valuenow={width}
            tabIndex={0}
            onPointerDown={startResize}
            onKeyDown={resizeKey}
          />
        ) : null}
        <header className="ai-head">
          <Button
            variant="secondary"
            className={`icon${view === 'history' ? ' is-on' : ''}`}
            aria-label="History"
            title="History"
            aria-pressed={view === 'history'}
            onClick={() => {
              setView((v) => (v === 'history' ? 'chat' : 'history'));
              setArchivedView(false);
              void refreshPanel(false);
            }}
          >
            <History size={16} />
          </Button>
          <Button
            variant="secondary"
            className={`icon${view === 'tasks' ? ' is-on' : ''}`}
            aria-label="Tasks"
            title="Tasks"
            aria-pressed={view === 'tasks'}
            onClick={() => setView((v) => (v === 'tasks' ? 'chat' : 'tasks'))}
          >
            <ListChecks size={16} />
          </Button>
          <div className="ai-title">
            <AiMark size={22} state={markState} />
            {view === 'history' ? (
              <strong>History</strong>
            ) : view === 'tasks' ? (
              <strong>Tasks</strong>
            ) : (
              <>
                <strong title={title}>{title}</strong>
                {sessionId && title ? (
                  <button type="button" className="ai-title-edit" aria-label="Rename chat" title="Rename chat" onClick={rename}>
                    <Pencil size={13} />
                  </button>
                ) : null}
              </>
            )}
          </div>
          <Button variant="secondary" className="icon" aria-label="New chat" title="New chat" onClick={newChat} disabled={busy}>
            <MessageSquarePlus size={16} />
          </Button>
          <Button variant="secondary" className="icon" aria-label="Close the AI panel" title="Close (Esc)" onClick={() => setOpen(false)}>
            <X size={16} />
          </Button>
        </header>

        {budget && budget.state !== 'ok' && !blocked ? (
          <p className={`ai-banner ${budget.state === 'over' ? 'is-danger' : ''}`}>
            {budget.state === 'over'
              ? `This month's AI limit (${fmtLkr(budget.limitLkr)}) is used up.`
              : `${Math.round((budget.usedLkr / Math.max(1, budget.limitLkr)) * 100)} % of ${budget.monthLabel}'s AI limit is used (${fmtLkr(budget.usedLkr)} of ${fmtLkr(budget.limitLkr)}).`}
          </p>
        ) : null}

        {view === 'tasks' ? (
          <AiTasks pathname={pathname} onRunningChange={setTasksRunning} />
        ) : view === 'history' ? (
          <div className="ai-history">
            <div className="ai-history-tools">
              <SearchField id="ai-find" label="Find a chat" placeholder="Find a chat" value={find} onChange={setFind} />
              <Button
                variant="ghost"
                onClick={() => {
                  const next = !archivedView;
                  setArchivedView(next);
                  void refreshPanel(next);
                }}
              >
                {archivedView ? 'Back to chats' : 'Archived'}
              </Button>
            </div>
            {panelError ? <p className="ai-empty">{panelError}</p> : null}
            {grouped.length === 0 ? (
              <p className="ai-empty">{archivedView ? 'No archived chats.' : find ? 'No chat matches.' : 'No chats yet. Ask a question to start one.'}</p>
            ) : (
              grouped.map(([name, rows]) => (
                <section key={name} className="ai-history-group" aria-label={name}>
                  <h3>{name}</h3>
                  <ul>
                    {rows.map((s) => (
                      <li key={s.id} className={s.id === sessionId ? 'is-current' : undefined}>
                        <button
                          type="button"
                          className="ai-history-open"
                          title={s.title}
                          disabled={archivedView}
                          onClick={() => {
                            void openSession(s.id);
                            setView('chat');
                          }}
                        >
                          {s.title}
                        </button>
                        <span className="ai-history-acts">
                          {archivedView ? (
                            <button type="button" aria-label={`Restore ${s.title}`} title="Restore" onClick={() => sessionAction(s, 'restore')}>
                              <ArchiveRestore size={14} />
                            </button>
                          ) : (
                            <>
                              <button type="button" aria-label={`${s.pinned ? 'Unpin' : 'Pin'} ${s.title}`} title={s.pinned ? 'Unpin' : 'Pin'} onClick={() => sessionAction(s, 'pin')}>
                                {s.pinned ? <PinOff size={14} /> : <Pin size={14} />}
                              </button>
                              <button type="button" aria-label={`Rename ${s.title}`} title="Rename" onClick={() => sessionAction(s, 'rename')}>
                                <Pencil size={14} />
                              </button>
                              <button type="button" aria-label={`Archive ${s.title}`} title="Archive" onClick={() => sessionAction(s, 'archive')}>
                                <Archive size={14} />
                              </button>
                            </>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              ))
            )}
            <p className="ai-foot-note">Your chats are private to you. They are removed after the period the company keeps chats; pinned chats stay.</p>
          </div>
        ) : (
          <>
            <div className="ai-thread" ref={threadRef} aria-live="polite">
              {blocked ? (
                <div className="ai-empty">
                  {blocked.reason === 'over_budget' ? <AiMark size={64} moment="limit" /> : <AiMark size={40} />}
                  <p>{blocked.message}</p>
                </div>
              ) : opening ? (
                <p className="ai-thinking">Opening the chat…</p>
              ) : empty ? (
                <div className="ai-welcome">
                  <AiMark size={64} moment={hello ? 'welcome' : null} />
                  <p>
                    <strong>Ask about your books.</strong> Answers come from BookOne&apos;s own reports, and each figure links to where it came from. The
                    assistant only reads; it never posts or changes anything.
                  </p>
                  <div className="ai-suggest">
                    {suggestionsFor(pathname).map((s) => (
                      <button key={s} type="button" onClick={() => ask(s)}>
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
              {items.map((it) =>
                it.kind === 'user' ? (
                  <div key={it.id} className="ai-msg is-user">
                    <p>{it.text}</p>
                  </div>
                ) : (
                  <div key={it.id} className="ai-msg is-ai">
                    {renderParts(it.parts)}
                    <div className="ai-msg-foot">
                      {it.model ? <span className="ai-model">{it.model}</span> : null}
                      <button
                        type="button"
                        aria-label="Good answer"
                        title="Good answer"
                        aria-pressed={rated[it.id] === 1}
                        disabled={Boolean(rated[it.id])}
                        onClick={() => rate(it.id, 1)}
                      >
                        <ThumbsUp size={14} />
                      </button>
                      <button
                        type="button"
                        aria-label="Wrong or unhelpful answer"
                        title="Report a wrong answer"
                        aria-pressed={rated[it.id] === -1}
                        disabled={Boolean(rated[it.id])}
                        onClick={() => rate(it.id, -1)}
                      >
                        <ThumbsDown size={14} />
                      </button>
                    </div>
                  </div>
                ),
              )}
              {pendingQuestion ? (
                <div className="ai-msg is-user">
                  <p>{pendingQuestion}</p>
                </div>
              ) : null}
              {live ? (
                <div className="ai-msg is-ai">
                  {renderParts(live.parts)}
                  {busy ? (
                    <p className="ai-status">
                      <AiMark size={22} state={markState} />
                      <span>{statusText}</span>
                    </p>
                  ) : null}
                  {live.note && live.failed ? (
                    <div className="ai-note is-failed">
                      <AiMark size={40} moment="oops" />
                      <p>{live.note}</p>
                    </div>
                  ) : live.note ? (
                    <p className="ai-note">{live.note}</p>
                  ) : null}
                </div>
              ) : null}
            </div>

            <form
              className="ai-composer"
              onSubmit={(e) => {
                e.preventDefault();
                void ask(draft);
              }}
            >
              <TextAreaField
                id="ai-ask"
                label="Ask about your books"
                className="ai-composer-field"
                ref={composerRef}
                rows={2}
                placeholder={blocked ? 'The assistant is not available' : 'Ask about your books…'}
                value={draft}
                disabled={Boolean(blocked)}
                maxLength={4000}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void ask(draft);
                  }
                }}
              />
              <div className="ai-composer-row">
                {panel?.canThinkHarder ? (
                  <button
                    type="button"
                    className={`ai-deep${deep ? ' is-on' : ''}`}
                    aria-pressed={deep}
                    title="Use the strongest model for this question (costs more of the monthly limit)"
                    onClick={() => setDeep((v) => !v)}
                  >
                    Think harder
                  </button>
                ) : (
                  <span />
                )}
                {budget ? <Badge tone={budget.state === 'over' ? 'danger' : budget.state === 'near' ? 'warning' : 'neutral'}>{fmtLkr(budget.usedLkr)} used</Badge> : null}
                {busy ? (
                  <Button variant="secondary" onClick={stop}>
                    <Square size={13} /> Stop
                  </Button>
                ) : (
                  // Sending streams the answer inline, so it does not use the "Working… please wait" overlay (design 3.5).
                  <Button variant="primary" onClick={() => ask(draft)} disabled={!draft.trim() || Boolean(blocked)}>
                    Send
                  </Button>
                )}
              </div>
            </form>
          </>
        )}
      </aside>
    </>
  );
}

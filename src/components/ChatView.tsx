import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Brain,
  Check,
  ChevronRight,
  Circle,
  CircleAlert,
  CircleDot,
  Copy,
  FileText,
  GitFork,
  Globe,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Quote,
  Terminal as TermIcon,
  Volume2,
  Workflow,
  Wrench,
  X,
} from 'lucide-react';
import type { ConversationTurn, PendingQuestion, ToolCallRecord } from '../../server/types';
import { api } from '../lib/api';
import { useAppStore } from '../store/useAppStore';
import { Composer } from './Composer';
import { Markdown } from './Markdown';
import { copyText } from '../lib/phone';

function ToolRow({ tc }: { tc: ToolCallRecord }) {
  const [open, setOpen] = useState(false);
  const label =
    tc.summary ||
    (tc.name === 'run_command'
      ? String(tc.args.CommandLine || '').slice(0, 80)
      : (tc.args.Path as string) ||
        (tc.args.Title as string) ||
        (tc.args.Role as string) ||
        (tc.args.Url as string) ||
        (tc.args.query as string) ||
        (tc.args.Description as string) ||
        '');
  const Icon =
    tc.name === 'run_command'
      ? TermIcon
      : tc.name.includes('file') || tc.name === 'write_artifact'
        ? FileText
        : tc.name === 'invoke_subagent' || tc.name === 'swarm'
          ? Bot
          : tc.name === 'run_workflow'
            ? Workflow
            : tc.name === 'search_web' || tc.name.startsWith('browser_') || tc.name === 'open_browser'
              ? Globe
              : Wrench;

  return (
    <div className="my-1">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-[13px] text-[var(--muted-foreground)] hover:bg-[var(--muted)]"
      >
        <ChevronRight size={12} className={open ? 'rotate-90 transition-transform' : 'transition-transform'} />
        <Icon size={13} />
        <span className="font-medium text-[var(--foreground)]">{tc.name}</span>
        <span className="truncate font-mono text-xs">{label}</span>
        <span className="ml-auto">
          {tc.status === 'running' && <Loader2 size={13} className="animate-spin text-[var(--primary)]" />}
          {tc.status === 'done' && <Check size={13} className="text-[var(--success)]" />}
          {(tc.status === 'error' || tc.status === 'denied') && <X size={13} className="text-[var(--error)]" />}
          {tc.status === 'pending_approval' && <CircleAlert size={13} className="text-[var(--warning)]" />}
        </span>
      </button>
      {tc.status === 'pending_approval' && (
        <div className="ml-6 mt-1 rounded-xl border border-[var(--warning)]/40 bg-[var(--card)] p-3">
          <p className="mb-2 text-[13px]">{tc.approvalReason}</p>
          {tc.name === 'run_command' && (
            <pre className="mb-2 overflow-x-auto rounded-md bg-[var(--muted)] p-2 text-xs">
              {String(tc.args.CommandLine)}
            </pre>
          )}
          {tc.name !== 'run_command' && (
            <pre className="agy-scroll mb-2 max-h-60 overflow-auto rounded-md bg-[var(--muted)] p-2 text-xs">
              {tc.name === 'run_workflow' ? String(tc.args.Script ?? '') : JSON.stringify(tc.args, null, 2)}
            </pre>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              className="rounded-lg bg-[var(--primary)] px-3 py-1 text-xs text-[var(--primary-foreground)]"
              onClick={() => api.resolveApproval(tc.id, 'allow')}
            >
              Permitir
            </button>
            {tc.name === 'run_command' && (
              <button
                type="button"
                className="rounded-lg bg-[var(--muted)] px-3 py-1 text-xs"
                onClick={() => api.resolveApproval(tc.id, 'always')}
              >
                Permitir siempre
              </button>
            )}
            <button
              type="button"
              className="rounded-lg bg-[var(--muted)] px-3 py-1 text-xs text-[var(--error)]"
              onClick={() => api.resolveApproval(tc.id, 'deny')}
            >
              Denegar
            </button>
          </div>
        </div>
      )}
      {open && (
        <div className="ml-6 mt-1 space-y-1">
          <pre className="agy-scroll max-h-40 overflow-auto rounded-md bg-[var(--muted)] p-2 text-xs">
            {JSON.stringify(tc.args, null, 2)}
          </pre>
          {(tc.output || tc.error) && (
            <pre
              className={`agy-scroll max-h-60 overflow-auto rounded-md bg-[var(--muted)] p-2 text-xs ${
                tc.error ? 'text-[var(--error)]' : ''
              }`}
            >
              {tc.error || tc.output}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

function QuestionCard({ q }: { q: PendingQuestion }) {
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({});
  const toggle = (question: string, opt: string, multi?: boolean) =>
    setAnswers((a) => {
      if (!multi) return { ...a, [question]: opt };
      const cur = (a[question] as string[]) || [];
      return { ...a, [question]: cur.includes(opt) ? cur.filter((x) => x !== opt) : [...cur, opt] };
    });
  const shown = q.answered ? q.answers || {} : answers;
  return (
    <div className="my-2 space-y-3 rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-4">
      {q.questions.map((item) => (
        <div key={item.question}>
          <p className="mb-2 text-[13px] font-medium">{item.question}</p>
          <div className="flex flex-wrap gap-2">
            {item.options.map((opt) => {
              const v = shown[item.question];
              const on = Array.isArray(v) ? v.includes(opt) : v === opt;
              return (
                <button
                  key={opt}
                  type="button"
                  disabled={q.answered}
                  onClick={() => toggle(item.question, opt, item.isMultiSelect)}
                  className={`rounded-lg border px-3 py-1.5 text-left text-[13px] ${
                    on ? 'border-[var(--primary)] bg-[var(--primary)]/15' : 'border-[var(--border)] hover:bg-[var(--muted)]'
                  }`}
                >
                  {opt}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      {!q.answered && (
        <button
          type="button"
          onClick={() => api.resolveQuestion(q.id, answers)}
          className="rounded-lg bg-[var(--primary)] px-4 py-1.5 text-xs text-[var(--primary-foreground)]"
        >
          Enviar respuestas
        </button>
      )}
    </div>
  );
}

/** Everything above stays visible here; the model reads this summary instead. */
function CompactionMark({ summary }: { summary: string }) {
  return (
    <details className="my-4 text-xs text-[var(--muted-foreground)]">
      <summary className="flex cursor-pointer select-none list-none items-center gap-3">
        <span className="h-px flex-1 bg-[var(--border)]" />
        Conversación comprimida · ver resumen
        <span className="h-px flex-1 bg-[var(--border)]" />
      </summary>
      <div className="mt-2 rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-3">
        <Markdown content={summary} />
      </div>
    </details>
  );
}

function Turn({ turn, index, convId }: { turn: ConversationTurn; index: number; convId: string }) {
  const { openTab, openLiveBrowserTab, forkConversation, conversations } = useAppStore();
  const conv = conversations.find((c) => c.id === convId);
  const [copied, setCopied] = useState(false);

  if (turn.role === 'system') {
    return <div className="my-3 text-center text-xs text-[var(--muted-foreground)]">{turn.content}</div>;
  }
  if (turn.role === 'user') {
    return (
      <div className="group my-4 flex justify-end">
        <div className="max-w-[85%] rounded-2xl bg-[var(--card)] px-4 py-2.5 text-[14px] shadow-sm ring-1 ring-[var(--card-border)]">
          {turn.quotedText && (
            <div className="mb-1.5 border-l-2 border-[var(--primary)] pl-2 text-xs text-[var(--muted-foreground)]">
              {turn.quotedText}
            </div>
          )}
          <div className="whitespace-pre-wrap">{turn.content}</div>
          {(turn.attachments?.length ?? 0) > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {turn.attachments!.map((a) =>
                a.dataUrl ? (
                  <img key={a.id} src={a.dataUrl} alt={a.name} className="h-16 rounded-lg" />
                ) : (
                  <span key={a.id} className="rounded bg-[var(--muted)] px-2 py-0.5 text-xs">
                    {a.name}
                  </span>
                ),
              )}
            </div>
          )}
          <button
            type="button"
            title="Bifurcar desde aquí"
            onClick={() => void forkConversation(convId, index)}
            className="mt-1 hidden items-center gap-1 text-[11px] text-[var(--muted-foreground)] group-hover:flex touch:flex"
          >
            <GitFork size={11} /> Fork
          </button>
        </div>
      </div>
    );
  }

  const embeddedArtifacts = (conv?.artifacts || []).filter((a) => a.inlineEmbed && turn.content.includes(a.filename));
  return (
    <div className="my-3">
      {turn.thinking && (
        <details className="mb-1.5 text-[13px] text-[var(--muted-foreground)]">
          <summary className="flex cursor-pointer select-none items-center gap-1.5">
            <Brain size={13} /> Pensamiento
          </summary>
          <div className="mt-1 whitespace-pre-wrap border-l border-[var(--border)] pl-3 text-xs leading-relaxed">
            {turn.thinking}
          </div>
        </details>
      )}
      {turn.toolCalls?.map((tc) => (
        <ToolRow key={tc.id} tc={tc} />
      ))}
      {turn.pendingQuestion && <QuestionCard q={turn.pendingQuestion} />}
      {turn.content && <Markdown content={turn.content} />}

      {embeddedArtifacts.length === 0 &&
        turn.toolCalls?.some((t) => t.name === 'write_artifact' && t.status === 'done' && t.args.InlineEmbed) &&
        conv &&
        conv.artifacts
          .filter((a) => a.inlineEmbed)
          .slice(-1)
          .map((a) => (
            <div key={a.id} className="relative my-2">
              <button
                type="button"
                title="Abrir en panel lateral"
                onClick={() => openTab({ id: `artifact:${a.id}`, type: 'artifact', title: a.title, artifact: a })}
                className="absolute right-2 top-2 z-10 rounded-md border border-[var(--border)] bg-[var(--card)]/90 p-1 text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
              >
                <Maximize2 size={12} />
              </button>
              <iframe
                title={a.title}
                sandbox="allow-scripts"
                src={`/api/artifacts/${a.conversationId}/${a.filename}`}
                className="h-[380px] w-full rounded-xl border border-[var(--border)]"
              />
            </div>
          ))}

      {turn.toolCalls?.some((t) => t.name.startsWith('browser_')) && (
        <button
          type="button"
          onClick={() => openLiveBrowserTab()}
          className="my-1.5 inline-flex items-center gap-2 rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3 py-1.5 text-xs text-[var(--primary)] hover:bg-[var(--card-hover)]"
        >
          <Globe size={13} /> Ver navegador Chrome del agente en vivo
        </button>
      )}

      {turn.toolCalls
        ?.filter((t) => (t.name === 'write_artifact' || t.name === 'browser_screenshot') && t.status === 'done' && !t.args.InlineEmbed)
        .map((t) => {
          const art =
            t.name === 'write_artifact'
              ? conv?.artifacts.find((a) => a.filename === String(t.args.Filename).replace(/[^a-zA-Z0-9._-]/g, '_'))
              : conv?.artifacts.find((a) => a.kind === 'image' && t.output?.includes(a.filename));
          if (!art) return null;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => openTab({ id: `artifact:${art.id}`, type: 'artifact', title: art.title, artifact: art })}
              className="my-1.5 flex w-full items-center gap-3 rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3 py-2 text-left hover:bg-[var(--card-hover)]"
            >
              {art.kind === 'image' ? (
                <ImageIcon size={16} className="text-[var(--primary)]" />
              ) : (
                <FileText size={16} className="text-[var(--primary)]" />
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium">{art.title}</div>
                {art.summary && <div className="truncate text-xs text-[var(--muted-foreground)]">{art.summary}</div>}
              </div>
              {art.kind === 'image' && (
                <img
                  src={`/api/artifacts/${art.conversationId}/${art.filename}`}
                  alt={art.title}
                  className="h-10 w-16 rounded border border-[var(--border)] object-cover"
                />
              )}
            </button>
          );
        })}

      <div className="mt-1.5 flex items-center gap-2 text-[11px] text-[var(--muted-foreground)]">
        {turn.usage && turn.usage.totalTokens > 0 && (
          <span>
            {turn.model} · {turn.usage.totalTokens.toLocaleString()} tokens
          </span>
        )}
        {turn.content && (
          <div className="ml-auto flex items-center gap-1 opacity-70 hover:opacity-100">
            <button
              type="button"
              title="Copiar respuesta"
              onClick={() => {
                void copyText(turn.content);
                setCopied(true);
                setTimeout(() => setCopied(false), 1200);
              }}
              className="rounded p-1 hover:bg-[var(--muted)]"
            >
              {copied ? <Check size={12} className="text-[var(--success)]" /> : <Copy size={12} />}
            </button>
            <button
              type="button"
              title="Leer en voz alta"
              onClick={() => {
                if ('speechSynthesis' in window) {
                  window.speechSynthesis.cancel();
                  const u = new SpeechSynthesisUtterance(turn.content.replace(/[#`*]/g, ''));
                  u.lang = 'es-ES';
                  window.speechSynthesis.speak(u);
                }
              }}
              className="rounded p-1 hover:bg-[var(--muted)]"
            >
              <Volume2 size={12} />
            </button>
            <button
              type="button"
              title="Bifurcar desde aquí (Fork)"
              onClick={() => void forkConversation(convId, index)}
              className="rounded p-1 hover:bg-[var(--muted)]"
            >
              <GitFork size={12} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function ChatView() {
  const {
    conversations,
    activeConversationId,
    settings,
    customThemes,
    setQuotedText,
    setDraftText,
    setSettingsOpen,
    omlxOnline,
    omlxError,
    activeProjectId,
    projects,
  } = useAppStore();
  const conv = conversations.find((c) => c.id === activeConversationId) || null;
  const scrollRef = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState<{ text: string; x: number; y: number } | null>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 240;
    if (nearBottom) el.scrollTop = el.scrollHeight;
  }, [conv?.turns, conv?.focus]);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [conv?.id]);

  const width =
    settings?.conversationWidth === 'full'
      ? 'max-w-none'
      : settings?.conversationWidth === 'wide'
        ? 'max-w-[1000px]'
        : 'max-w-[760px]';
  const project = projects.find((p) => p.id === activeProjectId);
  const hour = new Date().getHours();
  const greeting = hour < 6 ? 'Buenas noches' : hour < 13 ? 'Buenos días' : hour < 21 ? 'Buenas tardes' : 'Buenas noches';

  const activeCustomTheme = customThemes.find((t) => t.id === settings?.themeId);
  const homeWallpaper = activeCustomTheme?.wallpapers?.home;
  const chatWallpaper = activeCustomTheme?.wallpapers?.chat;

  const suggestions = useMemo(
    () => [
      'Explícame la estructura de este proyecto',
      '/plan Diseña una nueva funcionalidad paso a paso',
      '/swarm Analiza arquitectura, seguridad y rendimiento en paralelo',
      'Crea un dashboard interactivo en HTML (Generative UI)',
    ],
    [],
  );

  if (!conv) {
    return (
      <div
        className="relative flex h-full flex-col items-center justify-center overflow-hidden px-4 phone:justify-[safe_center] phone:overflow-y-auto phone:px-0 phone:py-4"
        style={{ background: 'radial-gradient(ellipse 70% 45% at 50% 0%, var(--home-glow), transparent 70%)' }}
      >
        {homeWallpaper?.src && (
          <img
            src={homeWallpaper.src}
            alt=""
            className="pointer-events-none absolute inset-0 h-full w-full object-cover"
            style={{
              opacity: homeWallpaper.opacity ?? 0.35,
              maskImage: 'linear-gradient(to bottom, black 12%, rgba(0,0,0,0.25) 55%, transparent 88%)',
              WebkitMaskImage: 'linear-gradient(to bottom, black 12%, rgba(0,0,0,0.25) 55%, transparent 88%)',
            }}
          />
        )}
        <div className="relative z-10 mb-8 text-center phone:mb-5 phone:px-4">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full border border-[#FFB454]/25 bg-[#1C1730] shadow-lg">
            <svg xmlns="http://www.w3.org/2000/svg" width="38" height="38" viewBox="0 0 128 128" aria-hidden="true">
              <g fill="none" stroke="#FFB454" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M36 98V50a28 28 0 0 1 56 0v48Z" />
                <path d="M50 98v14M78 98v14M50 48h28" />
              </g>
              <path d="M68 57 53 79h10l-3 14 15-22H65Z" fill="#FFB454" />
            </svg>
          </div>
          <h1 className="text-[28px] font-semibold tracking-tight">{greeting}</h1>
          <p className="mt-1 text-[var(--muted-foreground)]">
            Thyratron · tu agente en el Mac{project ? ` · ${project.name}` : ''}
          </p>
          {!omlxOnline && (
            <button
              type="button"
              onClick={() => setSettingsOpen(true, 'Proveedores y Modelos')}
              className="mt-3 inline-flex items-center gap-2 rounded-xl border border-[var(--error)]/30 bg-[var(--error)]/10 px-3.5 py-2 text-xs text-[var(--error)] hover:bg-[var(--error)]/15"
            >
              oMLX sin conectar ({omlxError || 'falta API key'}) · Haz clic para configurar ahora
            </button>
          )}
        </div>
        <div className="relative z-10 w-full">
          <Composer conv={null} floating />
        </div>
        <div className="relative z-10 mt-4 flex max-w-[760px] flex-wrap justify-center gap-2">
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              className="rounded-full border border-[var(--border)] bg-[var(--card)]/70 px-3 py-1.5 text-xs text-[var(--muted-foreground)] backdrop-blur hover:bg-[var(--muted)] hover:text-[var(--foreground)]"
              onClick={() => setDraftText(s)}
            >
              {s}
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex h-full flex-col">
      {chatWallpaper?.src && (
        <img
          src={chatWallpaper.src}
          alt=""
          className="pointer-events-none absolute inset-0 h-full w-full object-cover"
          style={{ opacity: chatWallpaper.opacity ?? 0.14 }}
        />
      )}
      <div
        ref={scrollRef}
        className="agy-scroll relative z-10 min-h-0 flex-1 overflow-y-auto px-4 pt-2"
        onMouseUp={() => {
          const s = window.getSelection();
          const t = s?.toString().trim();
          if (t && t.length > 2 && s?.rangeCount) {
            const r = s.getRangeAt(0).getBoundingClientRect();
            setSelection({ text: t, x: r.left + r.width / 2, y: r.top - 8 });
          } else setSelection(null);
        }}
      >
        <div className={`mx-auto w-full ${width} pb-6`}>
          {conv.turns.map((t, i) => (
            <Fragment key={t.id}>
              <Turn turn={t} index={i} convId={conv.id} />
              {conv.compaction?.upToTurnId === t.id && <CompactionMark summary={conv.compaction.summary} />}
            </Fragment>
          ))}

          {conv.steps.length > 0 && (
            <div className="my-3 rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-3">
              {conv.steps.map((s, i) => (
                <div key={i} className="flex items-center gap-2 py-0.5 text-[13px]">
                  {s.status === 'done' ? (
                    <Check size={14} className="text-[var(--success)]" />
                  ) : s.status === 'in_progress' ? (
                    <Loader2 size={14} className="animate-spin text-[var(--primary)]" />
                  ) : s.status === 'failed' ? (
                    <X size={14} className="text-[var(--error)]" />
                  ) : (
                    <Circle size={14} className="text-[var(--muted-foreground)]" />
                  )}
                  <span className={s.status === 'done' || s.status === 'skipped' ? 'text-[var(--muted-foreground)] line-through' : ''}>
                    {s.title}
                  </span>
                </div>
              ))}
            </div>
          )}

          {conv.runState !== 'idle' && (
            <div className="my-2 flex items-center gap-2 text-[13px]">
              <Loader2 size={14} className="animate-spin text-[var(--primary)]" />
              <span className="animate-shimmer-text">
                {conv.runState === 'waiting_approval' ? 'Esperando tu respuesta…' : conv.focus || 'Trabajando…'}
              </span>
            </div>
          )}
        </div>
        {selection && (
          <button
            type="button"
            style={{ position: 'fixed', left: selection.x, top: selection.y, transform: 'translate(-50%,-100%)' }}
            className="z-40 flex items-center gap-1 rounded-lg bg-[var(--foreground)] px-2.5 py-1 text-xs text-[var(--background)] shadow-lg"
            onMouseDown={(e) => {
              e.preventDefault();
              setQuotedText(selection.text);
              setSelection(null);
              window.getSelection()?.removeAllRanges();
            }}
          >
            <Quote size={11} /> Citar
          </button>
        )}
      </div>
      <div className="relative z-10">
        <Composer conv={conv} />
      </div>
    </div>
  );
}

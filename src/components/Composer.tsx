import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  AtSign,
  ChevronDown,
  Mic,
  MicOff,
  Paperclip,
  Quote,
  Shield,
  Square,
  X,
} from 'lucide-react';
import type { Attachment, Conversation, ExecutionPolicy, MentionRef } from '../../server/types';
import { api } from '../lib/api';
import { useAppStore } from '../store/useAppStore';
import { isPhone } from '../lib/phone';

const SLASH_COMMANDS = [
  { cmd: '/plan', desc: 'Planificar antes de actuar (crea un Implementation Plan)' },
  { cmd: '/boost', desc: 'Razonamiento profundo con verificación rigurosa' },
  { cmd: '/goal', desc: 'Trabajar de forma autónoma hasta completar el objetivo' },
  { cmd: '/grill-me', desc: 'Entrevista interactiva de diseño antes de implementar' },
  { cmd: '/browser', desc: 'Inspeccionar o verificar una web con Chrome + Browser' },
  { cmd: '/swarm', desc: 'Equipo de agentes en paralelo con pizarra compartida' },
  { cmd: '/teamwork', desc: 'Coordinar equipo multi-agente completo' },
  { cmd: '/workflow', desc: 'Orquestar agentes mediante Dynamic Workflow en Python' },
  { cmd: '/automation', desc: 'Diseñar una tarea programada (cron)' },
  { cmd: '/theme', desc: 'Diseñar un tema visual personalizado' },
  { cmd: '/compact', desc: 'Compactar el contexto de la conversación' },
];

const MAX_ATTACHMENT = 15 * 1024 * 1024;
const EFFORTS: Conversation['effort'][] = ['low', 'medium', 'high', 'extra'];
const EFFORT_LABEL: Record<string, string> = { low: 'Low', medium: 'Medium', high: 'High', extra: 'Extra' };
const MODES: { id: Conversation['mode']; label: string }[] = [
  { id: 'agent', label: 'Agent' },
  { id: 'plan', label: 'Planning' },
  { id: 'orchestrator', label: 'Orchestrator' },
];
const POLICIES: { id: ExecutionPolicy; label: string; desc: string }[] = [
  { id: 'full', label: 'Full Access', desc: 'Acceso completo sin sandbox (como agente total)' },
  { id: 'auto', label: 'Auto (Sandbox)', desc: 'Automático con sandbox macOS Seatbelt' },
  { id: 'ask', label: 'Ask', desc: 'Pregunta antes de comandos no permitidos' },
  { id: 'strict', label: 'Strict', desc: 'Aprueba cada edición y comando' },
];

export function Composer({ conv, floating }: { conv: Conversation | null; floating?: boolean }) {
  const {
    omlxModels,
    omlxOnline,
    settings,
    updateSettings,
    setSettingsOpen,
    activeProjectId,
    quotedText,
    setQuotedText,
    draftText,
    setDraftText,
    createNewConversation,
    skills,
    rules,
    mcpServers,
    conversations,
  } = useAppStore();

  const [text, setText] = useState('');
  const [mentions, setMentions] = useState<MentionRef[]>([]);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [flatFiles, setFlatFiles] = useState<{ path: string; relativePath: string; isDirectory: boolean }[]>([]);
  const [menu, setMenu] = useState<null | 'model' | 'mode' | 'policy'>(null);
  const [model, setModel] = useState('');
  const [effort, setEffort] = useState<Conversation['effort']>(settings?.defaultEffort || 'high');
  const [mode, setMode] = useState<Conversation['mode']>('agent');
  const [sel, setSel] = useState(0);
  const [listening, setListening] = useState(false);

  const taRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);

  const running = conv?.runState === 'running' || conv?.runState === 'waiting_approval';

  useEffect(() => {
    if (draftText) {
      setText(draftText);
      setDraftText('');
      requestAnimationFrame(() => {
        if (taRef.current) {
          taRef.current.focus();
          autoGrow(taRef.current);
        }
      });
    }
  }, [draftText]);

  useEffect(() => {
    if (conv) {
      setModel(conv.model || settings?.defaultModel || omlxModels[0]?.id || '');
      setEffort(conv.effort);
      setMode(conv.mode);
    } else {
      setModel(settings?.defaultModel || omlxModels[0]?.id || '');
    }
  }, [conv?.id, settings?.defaultModel, omlxModels.length]);

  useEffect(() => {
    if (activeProjectId) api.getFlatFiles(activeProjectId).then(setFlatFiles).catch(() => {});
  }, [activeProjectId]);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setMenu(null);
    };
    window.addEventListener('mousedown', onOutside);
    return () => window.removeEventListener('mousedown', onOutside);
  }, []);

  const slashMatch = text.match(/^\/([\w-]*)$/);
  const mentionMatch = text.match(/@([^\s@]*)$/);

  const slashItems = useMemo(
    () => {
      if (!slashMatch) return [];
      const rank = { workspace: 0, global: 1, builtin: 2, plugin: 3 };
      const fromSkills = [...skills]
        .sort((a, b) => rank[a.scope] - rank[b.scope])
        .map((s) => ({ cmd: `/${s.name}`, desc: s.description }));
      return [...SLASH_COMMANDS, ...fromSkills].filter((c) => c.cmd.startsWith('/' + slashMatch[1]));
    },
    [text, skills],
  );

  const mentionItems = useMemo(() => {
    if (!mentionMatch) return [];
    const q = mentionMatch[1].toLowerCase();
    const items: MentionRef[] = [];
    for (const f of flatFiles)
      if (f.relativePath.toLowerCase().includes(q))
        items.push({ type: f.isDirectory ? 'folder' : 'file', label: f.relativePath, value: f.path });
    for (const r of rules)
      if (r.name.toLowerCase().includes(q)) items.push({ type: 'rule', label: r.name, value: r.path });
    for (const s of skills)
      if (s.name.toLowerCase().includes(q)) items.push({ type: 'skill', label: s.name, value: s.path });
    for (const m of mcpServers)
      if (m.name.toLowerCase().includes(q)) items.push({ type: 'mcp', label: m.name, value: m.name });
    for (const c of conversations.slice(0, 30))
      if (c.title.toLowerCase().includes(q)) items.push({ type: 'conversation', label: c.title, value: c.id });
    return items.slice(0, 8);
  }, [text, flatFiles, rules, skills, mcpServers, conversations]);

  const popup = slashItems.length > 0 ? 'slash' : mentionItems.length > 0 ? 'mention' : null;
  useEffect(() => setSel(0), [popup, text]);

  const pickSlash = (cmd: string) => {
    setText(cmd + ' ');
    taRef.current?.focus();
  };
  const pickMention = (m: MentionRef) => {
    setText((t) => t.replace(/@([^\s@]*)$/, `@${m.label} `));
    setMentions((prev) => [...prev, m]);
    taRef.current?.focus();
  };

  const toggleVoice = () => {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      window.alert('El dictado de voz requiere Chrome/Electron con soporte Web Speech API.');
      return;
    }
    const rec = new SpeechRec();
    rec.lang = 'es-ES';
    rec.continuous = true;
    rec.interimResults = false;
    rec.onresult = (ev) => {
      let chunk = '';
      for (let i = 0; i < ev.results.length; i++) {
        chunk += ev.results[i][0].transcript + ' ';
      }
      setText((prev) => (prev ? `${prev.trim()} ${chunk.trim()}` : chunk.trim()));
      requestAnimationFrame(() => taRef.current && autoGrow(taRef.current));
    };
    rec.onerror = (ev) => {
      setListening(false);
      if (ev.error === 'no-speech' || ev.error === 'aborted') return;
      window.alert('El dictado integrado no está disponible aquí. Usa el de macOS: pon el cursor en el mensaje y pulsa dos veces la tecla fn (se activa en Ajustes del Sistema → Teclado → Dictado).');
    };
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  };

  const addFiles = async (files: FileList | null) => {
    if (!files) return;
    const out: Attachment[] = [];
    for (const f of Array.from(files)) {
      const att: Attachment = { id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, name: f.name, mimeType: f.type || 'text/plain', size: f.size };
      if (f.size > MAX_ATTACHMENT) {
        window.alert(`${f.name} supera los 15 MB. Guárdalo en la carpeta del proyecto y menciónalo con @.`);
        continue;
      }
      const head = new Uint8Array(await f.slice(0, 8000).arrayBuffer());
      const isText = !f.type.startsWith('image/') && !/\.(pdf|rtf)$/i.test(f.name) && !head.includes(0);
      if (isText && f.size < 2_000_000) {
        att.textContent = await f.text();
      } else {
        att.dataUrl = await new Promise<string>((res) => {
          const r = new FileReader();
          r.onload = () => res(String(r.result));
          r.readAsDataURL(f);
        });
      }
      out.push(att);
    }
    setAttachments((a) => [...a, ...out]);
  };

  const send = async () => {
    const content = text.trim();
    if (!content && attachments.length === 0) return;
    if (running) return;
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
    }
    let target = conv;
    if (!target) target = await createNewConversation({ model, effort, mode });
    const activeMentions = mentions.filter((m) => content.includes('@' + m.label));
    setText('');
    if (taRef.current) taRef.current.style.height = 'auto';
    setMentions([]);
    setAttachments([]);
    const q = quotedText;
    setQuotedText('');
    await api.sendMessage(target.id, {
      content,
      mentions: activeMentions,
      attachments,
      quotedText: q || undefined,
      modelOverride: model || undefined,
      modeOverride: mode,
      effortOverride: effort,
    });
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (popup) {
      const n = popup === 'slash' ? slashItems.length : mentionItems.length;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSel((s) => (s + 1) % n);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSel((s) => (s - 1 + n) % n);
        return;
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        e.preventDefault();
        if (popup === 'slash') pickSlash(slashItems[sel].cmd);
        else pickMention(mentionItems[sel]);
        return;
      }
    }
    // On a phone, Enter starts a new line and the button sends.
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !isPhone()) {
      e.preventDefault();
      void send();
    }
  };

  const autoGrow = (el: HTMLTextAreaElement) => {
    el.style.height = 'auto';
    el.style.height = Math.min(220, el.scrollHeight) + 'px';
  };

  const activePolicy = settings?.executionPolicy || 'auto';

  return (
    <div ref={boxRef} className={floating ? 'mx-auto w-full max-w-[760px] px-4 phone:px-2' : 'mx-auto w-full max-w-[760px] px-4 pb-4 phone:px-2 phone:pb-2'}>
      <div
        className="relative rounded-2xl border border-[var(--card-border)] bg-[var(--card)] shadow-lg"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void addFiles(e.dataTransfer.files);
        }}
        onPaste={(e) => {
          if (e.clipboardData.files.length) {
            e.preventDefault();
            void addFiles(e.clipboardData.files);
          }
        }}
      >
        {popup && (
          <div className="absolute bottom-full left-0 z-30 mb-2 agy-scroll max-h-[340px] w-full max-w-[460px] overflow-y-auto rounded-xl border border-[var(--card-border)] bg-[var(--card)] shadow-2xl">
            {popup === 'slash'
              ? slashItems.map((c, i) => (
                  <button
                    key={c.cmd}
                    ref={i === sel ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      pickSlash(c.cmd);
                    }}
                    className={`flex w-full flex-col px-3 py-2 text-left ${i === sel ? 'bg-[var(--muted)]' : ''}`}
                  >
                    <span className="font-mono text-[13px] text-[var(--primary)]">{c.cmd}</span>
                    <span className="line-clamp-2 text-xs text-[var(--muted-foreground)]">{c.desc}</span>
                  </button>
                ))
              : mentionItems.map((m, i) => (
                  <button
                    key={m.type + m.value}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      pickMention(m);
                    }}
                    className={`flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] phone:py-3 phone:text-[15px] ${
                      i === sel ? 'bg-[var(--muted)]' : ''
                    }`}
                  >
                    <span className="rounded bg-[var(--muted)] px-1.5 py-0.5 text-[10px] uppercase text-[var(--muted-foreground)]">
                      {m.type}
                    </span>
                    <span className="truncate">{m.label}</span>
                  </button>
                ))}
          </div>
        )}

        {(quotedText || attachments.length > 0) && (
          <div className="flex flex-wrap gap-2 px-3 pt-3">
            {quotedText && (
              <span className="flex max-w-full items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--muted)] px-2 py-1 text-xs text-[var(--muted-foreground)]">
                <Quote size={12} />
                <span className="max-w-[360px] truncate">{quotedText}</span>
                <button type="button" aria-label="Quitar cita" onClick={() => setQuotedText('')}>
                  <X size={12} />
                </button>
              </span>
            )}
            {attachments.map((a) => (
              <span key={a.id} className="flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--muted)] px-2 py-1 text-xs">
                {a.dataUrl && a.mimeType.startsWith('image/') ? <img src={a.dataUrl} alt="" className="h-5 w-5 rounded object-cover" /> : <Paperclip size={12} />}
                {a.name}
                <button type="button" aria-label="Quitar adjunto" onClick={() => setAttachments((x) => x.filter((y) => y.id !== a.id))}>
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
        )}

        <textarea
          ref={taRef}
          value={text}
          rows={1}
          onChange={(e) => {
            setText(e.target.value);
            autoGrow(e.target);
          }}
          onKeyDown={onKeyDown}
          placeholder={
            isPhone()
              ? 'Escribe un mensaje…'
              : conv
              ? 'Pregunta, usa @ para contexto o / para comandos…'
              : '¿Qué quieres construir hoy? Usa @ para contexto o / para comandos'
          }
          className="agy-scroll block w-full resize-none bg-transparent px-4 py-3.5 text-[14px] outline-none placeholder:text-[var(--placeholder)]"
        />

        <div className="flex items-center gap-1 px-2.5 pb-2.5">
          <input
            ref={fileRef}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              void addFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            title="Adjuntar archivos o imágenes"
            aria-label="Adjuntar archivos"
            onClick={() => fileRef.current?.click()}
            className="rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] phone:p-2.5"
          >
            <Paperclip size={15} />
          </button>
          <button
            type="button"
            title="Mencionar archivo, regla, skill o MCP (@)"
            aria-label="Mencionar"
            onClick={() => {
              setText((t) => t + '@');
              taRef.current?.focus();
            }}
            className="rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] phone:hidden"
          >
            <AtSign size={15} />
          </button>
          <button
            type="button"
            title={listening ? 'Detener dictado de voz' : 'Modo Voz (dictar)'}
            aria-label="Modo Voz"
            onClick={toggleVoice}
            className={`rounded-lg p-1.5 phone:hidden ${
              listening ? 'animate-pulse bg-[var(--error)]/15 text-[var(--error)]' : 'text-[var(--muted-foreground)] hover:bg-[var(--muted)]'
            }`}
          >
            {listening ? <MicOff size={15} /> : <Mic size={15} />}
          </button>

          <div className="relative phone:static">
            <button
              type="button"
              onClick={() => setMenu(menu === 'mode' ? null : 'mode')}
              className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs phone:whitespace-nowrap phone:px-1.5 phone:py-2.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)]"
            >
              {MODES.find((m) => m.id === mode)?.label} <ChevronDown size={12} />
            </button>
            {menu === 'mode' && (
              <div className="absolute bottom-full left-0 z-30 mb-1 w-40 phone:w-full overflow-hidden rounded-xl border border-[var(--card-border)] bg-[var(--card)] shadow-xl">
                {MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setMode(m.id);
                      setMenu(null);
                    }}
                    className={`block w-full px-3 py-2 text-left text-[13px] phone:py-3 phone:text-[15px] hover:bg-[var(--muted)] ${
                      m.id === mode ? 'text-[var(--primary)]' : ''
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="relative phone:static">
            <button
              type="button"
              title="Política de permisos"
              onClick={() => setMenu(menu === 'policy' ? null : 'policy')}
              className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs phone:whitespace-nowrap phone:px-1.5 phone:py-2.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)]"
            >
              <Shield size={12} /> {POLICIES.find((p) => p.id === activePolicy)?.label}
            </button>
            {menu === 'policy' && (
              <div className="absolute bottom-full left-0 z-30 mb-1 w-44 phone:w-full overflow-hidden rounded-xl border border-[var(--card-border)] bg-[var(--card)] shadow-xl">
                {POLICIES.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      void updateSettings({ executionPolicy: p.id });
                      setMenu(null);
                    }}
                    className={`block w-full px-3 py-2 text-left text-[13px] phone:py-3 phone:text-[15px] hover:bg-[var(--muted)] ${
                      p.id === activePolicy ? 'text-[var(--primary)]' : ''
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="relative ml-auto phone:static phone:min-w-0">
            <button
              type="button"
              onClick={() => setMenu(menu === 'model' ? null : 'model')}
              className="flex max-w-[260px] items-center gap-1.5 rounded-lg px-2 py-1.5 phone:max-w-full phone:px-1.5 phone:py-2.5 text-xs hover:bg-[var(--muted)]"
            >
              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${omlxOnline ? 'bg-[var(--success)]' : 'bg-[var(--error)]'}`} />
              <span className="truncate">{model || 'Configurar oMLX'}</span>
              <span className="text-[var(--muted-foreground)] phone:hidden">· {EFFORT_LABEL[effort]}</span>
              <ChevronDown size={12} />
            </button>
            {menu === 'model' && (
              <div className="absolute bottom-full right-0 z-30 mb-1 w-[310px] phone:w-full overflow-hidden rounded-xl border border-[var(--card-border)] bg-[var(--card)] shadow-xl">
                <div className="agy-scroll max-h-60 overflow-y-auto">
                  {omlxModels.length === 0 && (
                    <div className="p-3 text-xs text-[var(--muted-foreground)]">
                      <p className="mb-2">Sin modelos detectados en oMLX.</p>
                      <button
                        type="button"
                        className="rounded-md bg-[var(--primary)] px-2.5 py-1 text-[var(--primary-foreground)]"
                        onClick={() => {
                          setMenu(null);
                          setSettingsOpen(true, 'Proveedores y Modelos');
                        }}
                      >
                        Abrir Ajustes de oMLX
                      </button>
                    </div>
                  )}
                  {omlxModels.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setModel(m.id);
                        setMenu(null);
                      }}
                      className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[13px] phone:py-3 phone:text-[15px] hover:bg-[var(--muted)] ${
                        m.id === model ? 'text-[var(--primary)]' : ''
                      }`}
                    >
                      <span className="truncate">{m.label || m.id}</span>
                      <span className="shrink-0 rounded bg-[var(--muted)] px-1.5 py-0.5 text-[10px] uppercase text-[var(--muted-foreground)]">
                        {m.provider || 'omlx'}
                      </span>
                    </button>
                  ))}
                </div>
                <div className="flex gap-1 border-t border-[var(--border)] p-2">
                  {EFFORTS.map((ef) => (
                    <button
                      key={ef}
                      type="button"
                      onClick={() => setEffort(ef)}
                      className={`flex-1 rounded-md px-2 py-1 text-xs ${
                        ef === effort ? 'bg-[var(--primary)] text-[var(--primary-foreground)]' : 'bg-[var(--muted)]'
                      }`}
                    >
                      {EFFORT_LABEL[ef]}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {running ? (
            <button
              type="button"
              aria-label="Detener"
              onClick={() => conv && api.cancelConversation(conv.id)}
              className="shrink-0 rounded-full bg-[var(--foreground)] p-2 phone:p-3 text-[var(--background)]"
            >
              <Square size={14} fill="currentColor" />
            </button>
          ) : (
            <button
              type="button"
              aria-label="Enviar"
              onClick={() => void send()}
              disabled={!text.trim() && attachments.length === 0}
              className="shrink-0 rounded-full bg-[var(--primary)] p-2 phone:p-3 text-[var(--primary-foreground)] disabled:opacity-40"
            >
              <ArrowUp size={14} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

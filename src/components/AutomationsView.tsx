import { useState } from 'react';
import { CalendarClock, Play, Plus, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { useAppStore } from '../store/useAppStore';

const PRESETS: [string, string][] = [['Cada hora', '0 * * * *'], ['Diario 9:00', '0 9 * * *'], ['Laborables 9:00', '0 9 * * 1-5'], ['Lunes 9:00', '0 9 * * 1'], ['Cada 30 min', '*/30 * * * *']];

export function AutomationsView() {
  const { automations, refreshAutomations, activeProjectId, settings } = useAppStore();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [cron, setCron] = useState('0 9 * * *');
  const [prompt, setPrompt] = useState('');
  const [reuse, setReuse] = useState(false);
  const inp = 'w-full rounded-lg border border-[var(--border)] bg-transparent px-3 py-1.5 text-[13px] outline-none focus:border-[var(--primary)]';

  const create = async () => {
    if (!name.trim() || !prompt.trim()) return;
    await api.saveAutomation({ displayName: name, cron, prompt, reuseConversation: reuse, enabled: false, projectId: activeProjectId, model: settings?.defaultModel, description: `${cron}` });
    setCreating(false); setName(''); setPrompt('');
    await refreshAutomations();
  };

  return (
    <div className="agy-scroll h-full overflow-y-auto px-8 py-8 phone:px-4 phone:py-5">
      <div className="mx-auto max-w-[820px]">
        <div className="mb-6 flex items-center justify-between phone:gap-3">
          <div><h1 className="text-xl font-semibold">Tareas programadas</h1><p className="text-[13px] text-[var(--muted-foreground)]">Ejecuciones recurrentes del agente con cron. Las nuevas se crean desactivadas.</p></div>
          <button type="button" onClick={() => setCreating(!creating)} className="flex shrink-0 items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3 py-2 text-[13px] font-medium text-[var(--primary-foreground)]"><Plus size={14} /> Nueva</button>
        </div>

        {creating && (
          <div className="mb-6 space-y-3 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-5">
            <input className={inp} placeholder="Nombre (p. ej. Resumen diario de PRs)" value={name} onChange={(e) => setName(e.target.value)} />
            <div className="flex flex-wrap gap-1.5">{PRESETS.map(([l, c]) => <button key={c} type="button" onClick={() => setCron(c)} className={`rounded-full border px-3 py-1 text-xs ${cron === c ? 'border-[var(--primary)] text-[var(--primary)]' : 'border-[var(--border)]'}`}>{l}</button>)}</div>
            <input className={`${inp} font-mono`} value={cron} onChange={(e) => setCron(e.target.value)} placeholder="Expresión cron" />
            <textarea rows={4} className={inp} placeholder="Prompt autocontenido que se ejecutará en cada run" value={prompt} onChange={(e) => setPrompt(e.target.value)} />
            <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={reuse} onChange={(e) => setReuse(e.target.checked)} /> Reutilizar la misma conversación en cada ejecución</label>
            <div className="flex justify-end gap-2"><button type="button" className="rounded-lg px-3 py-1.5 text-[13px] hover:bg-[var(--muted)]" onClick={() => setCreating(false)}>Cancelar</button><button type="button" className="rounded-lg bg-[var(--primary)] px-4 py-1.5 text-[13px] text-[var(--primary-foreground)]" onClick={() => void create()}>Crear</button></div>
          </div>
        )}

        {automations.length === 0 && !creating && <div className="rounded-2xl border border-dashed border-[var(--border)] p-10 text-center text-[var(--muted-foreground)]"><CalendarClock className="mx-auto mb-2" />Aún no hay tareas programadas.</div>}

        <div className="space-y-3">
          {automations.map((a) => (
            <div key={a.id} className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-4">
              <div className="flex items-center gap-3 phone:flex-wrap phone:gap-2">
                <div className="min-w-0 flex-1 phone:basis-full">
                  <div className="font-medium">{a.displayName}</div>
                  <div className="font-mono text-xs text-[var(--muted-foreground)]">{a.cron} · {a.timezone}{a.enabled && a.nextRunAt ? ` · próxima: ${new Date(a.nextRunAt).toLocaleString()}` : ''}</div>
                </div>
                {a.lastStatus && <span className={`text-xs ${a.lastStatus === 'error' ? 'text-[var(--error)]' : a.lastStatus === 'ok' ? 'text-[var(--success)]' : ''}`}>{a.lastStatus}</span>}
                <button type="button" aria-label="Ejecutar ahora" className="rounded-lg p-2 hover:bg-[var(--muted)]" onClick={() => void api.runAutomationNow(a.id)}><Play size={14} /></button>
                <button type="button" aria-label="Eliminar" className="rounded-lg p-2 text-[var(--error)] hover:bg-[var(--muted)]" onClick={() => api.deleteAutomation(a.id).then(refreshAutomations)}><Trash2 size={14} /></button>
                <label className="flex cursor-pointer items-center gap-2 text-xs"><input type="checkbox" checked={a.enabled} onChange={(e) => api.saveAutomation({ ...a, enabled: e.target.checked }).then(refreshAutomations)} /> {a.enabled ? 'Activa' : 'Desactivada'}</label>
              </div>
              <p className="mt-2 line-clamp-2 text-[13px] text-[var(--muted-foreground)]">{a.prompt}</p>
              {a.lastError && <p className="mt-1 text-xs text-[var(--error)]">{a.lastError}</p>}
              {a.runs?.length > 0 && (
                <div className="mt-3 space-y-1 border-t border-[var(--border)] pt-2">
                  {a.runs.slice(0, 4).map((r) => (
                    <button key={r.id} type="button" disabled={!r.conversationId} onClick={() => r.conversationId && void useAppStore.getState().selectConversation(r.conversationId)} className="flex w-full items-center gap-2 rounded px-1 py-0.5 text-left text-xs hover:bg-[var(--muted)]">
                      <span className={r.status === 'error' ? 'text-[var(--error)]' : r.status === 'ok' ? 'text-[var(--success)]' : ''}>●</span>
                      {new Date(r.startedAt).toLocaleString()} <span className="truncate text-[var(--muted-foreground)]">{r.summary || r.error}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

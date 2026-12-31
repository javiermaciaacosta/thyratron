import { useState } from 'react';
import { Palette, Plug, RefreshCw, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { BUILTIN_THEMES } from '../lib/themes';
import { useAppStore } from '../store/useAppStore';

const TABS = ['Skills', 'Reglas', 'MCP Servers', 'Hooks', 'Temas'] as const;
const SCOPES = {
  workspace: { rank: 0, label: 'proyecto' },
  global: { rank: 1, label: 'tuya' },
  builtin: { rank: 2, label: 'incluida' },
  plugin: { rank: 3, label: 'plugin' },
};
const inp =
  'w-full rounded-lg border border-[var(--border)] bg-transparent px-3 py-1.5 text-[13px] outline-none focus:border-[var(--primary)]';

export function PluginsView() {
  const {
    skills,
    rules,
    hooks,
    mcpServers,
    customThemes,
    settings,
    activeProjectId,
    refreshCustomizations,
    updateSettings,
    openTab,
  } = useAppStore();
  const [tab, setTab] = useState<(typeof TABS)[number]>('Skills');
  const [f, setF] = useState({
    name: '',
    desc: '',
    body: '',
    command: '',
    args: '',
    url: '',
    ruleName: '',
    ruleBody: '',
    themeLabel: '',
    themeMode: 'dark' as 'dark' | 'light',
    bg: '#10141f',
    card: '#181e2e',
    fg: '#eef2ff',
    primary: '#60a5fa',
    homeWallpaper: '',
    chatWallpaper: '',
  });
  const up = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((s) => ({ ...s, [k]: v }));
  const refresh = () => refreshCustomizations();

  const createCustomTheme = async () => {
    if (!f.themeLabel.trim()) return;
    const id = f.themeLabel.toLowerCase().replace(/[^a-z0-9-]+/g, '-') || `theme-${Date.now()}`;
    await api.saveCustomTheme({
      id,
      label: f.themeLabel.trim(),
      mode: f.themeMode,
      seeds: {
        background: f.bg,
        sidebar: f.bg,
        card: f.card,
        foreground: f.fg,
        primary: f.primary,
      },
      wallpapers: {
        ...(f.homeWallpaper.trim() ? { home: { src: f.homeWallpaper.trim(), opacity: 0.4 } } : {}),
        ...(f.chatWallpaper.trim() ? { chat: { src: f.chatWallpaper.trim(), opacity: 0.14 } } : {}),
      },
    });
    await refresh();
    await updateSettings({ themeId: id });
    up('themeLabel', '');
  };

  return (
    <div className="agy-scroll h-full overflow-y-auto px-8 py-8 phone:px-4 phone:py-5">
      <div className="mx-auto max-w-[900px]">
        <h1 className="mb-1 text-xl font-semibold">Plugins y personalización</h1>
        <p className="mb-5 text-[13px] text-[var(--muted-foreground)]">
          Skills, reglas, servidores MCP, hooks y temas con wallpapers. Compatible con <code>.agents/</code>,{' '}
          <code>SKILL.md</code>, <code>mcp_config.json</code> y <code>hooks.json</code>.
        </p>
        <div className="agy-scroll mb-5 flex gap-1 border-b border-[var(--border)] phone:overflow-x-auto">
          {TABS.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`shrink-0 px-4 py-2 text-[13px] phone:py-3 ${
                t === tab ? 'border-b-2 border-[var(--primary)] font-medium' : 'text-[var(--muted-foreground)]'
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        {tab === 'Skills' && (
          <>
            <div className="mb-5 space-y-2 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-4">
              <div className="text-[13px] font-semibold">Crear skill</div>
              <input className={inp} placeholder="nombre-de-la-skill" value={f.name} onChange={(e) => up('name', e.target.value)} />
              <input className={inp} placeholder="Descripción: cuándo debe usarse" value={f.desc} onChange={(e) => up('desc', e.target.value)} />
              <textarea rows={4} className={inp} placeholder="Instrucciones paso a paso (Markdown)" value={f.body} onChange={(e) => up('body', e.target.value)} />
              <button
                type="button"
                className="rounded-lg bg-[var(--primary)] px-4 py-1.5 text-[13px] text-[var(--primary-foreground)]"
                onClick={async () => {
                  if (f.name && f.desc) {
                    await api.createSkill(f.name, f.desc, f.body);
                    setF((s) => ({ ...s, name: '', desc: '', body: '' }));
                    await refresh();
                  }
                }}
              >
                Guardar skill
              </button>
            </div>
            <div className="mb-2 text-xs text-[var(--muted-foreground)]">
              {skills.length} skills disponibles. El agente las usa solo cuando encajan; también puedes escribir{' '}
              <code>/nombre</code> en el chat.
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {[...skills]
                .sort((a, b) => SCOPES[a.scope].rank - SCOPES[b.scope].rank)
                .map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => openTab({ id: `file:${s.path}`, type: 'fileView', title: 'SKILL.md', filePath: s.path })}
                  className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-3 text-left hover:bg-[var(--card-hover)]"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-[13px] font-medium">{s.name}</span>
                    <span className="rounded bg-[var(--muted)] px-1.5 text-[10px] uppercase text-[var(--muted-foreground)]">{SCOPES[s.scope].label}</span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs text-[var(--muted-foreground)]">{s.description}</p>
                </button>
              ))}
            </div>
          </>
        )}

        {tab === 'Reglas' && (
          <>
            <div className="mb-5 space-y-2 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-4">
              <div className="text-[13px] font-semibold">Crear regla del proyecto (.agents/rules)</div>
              <input className={inp} placeholder="estilo-codigo.md" value={f.ruleName} onChange={(e) => up('ruleName', e.target.value)} />
              <textarea rows={4} className={inp} placeholder="Contenido de la regla" value={f.ruleBody} onChange={(e) => up('ruleBody', e.target.value)} />
              <button
                type="button"
                className="rounded-lg bg-[var(--primary)] px-4 py-1.5 text-[13px] text-[var(--primary-foreground)]"
                onClick={async () => {
                  if (f.ruleName) {
                    await api.createRule(f.ruleName, f.ruleBody, activeProjectId || undefined);
                    setF((s) => ({ ...s, ruleName: '', ruleBody: '' }));
                    await refresh();
                  }
                }}
              >
                Guardar regla
              </button>
            </div>
            {rules.length === 0 && <div className="text-[13px] text-[var(--muted-foreground)]">Sin reglas. Añade AGENTS.md o GEMINI.md en tu proyecto.</div>}
            {rules.map((r) => (
              <div key={r.id} className="mb-2 rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-3">
                <div className="text-[13px] font-medium">
                  {r.name} <span className="text-xs text-[var(--muted-foreground)]">({r.scope})</span>
                </div>
                <div className="truncate font-mono text-xs text-[var(--muted-foreground)]">{r.path}</div>
              </div>
            ))}
          </>
        )}

        {tab === 'MCP Servers' && (
          <>
            <div className="mb-5 space-y-2 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-4">
              <div className="text-[13px] font-semibold">Añadir servidor MCP</div>
              <input className={inp} placeholder="Nombre" value={f.name} onChange={(e) => up('name', e.target.value)} />
              <div className="grid gap-2 sm:grid-cols-2">
                <input className={inp} placeholder="Comando (stdio): npx" value={f.command} onChange={(e) => up('command', e.target.value)} />
                <input className={inp} placeholder="Args separados por espacio" value={f.args} onChange={(e) => up('args', e.target.value)} />
              </div>
              <input className={inp} placeholder="…o URL HTTP remota (Streamable HTTP)" value={f.url} onChange={(e) => up('url', e.target.value)} />
              <button
                type="button"
                className="rounded-lg bg-[var(--primary)] px-4 py-1.5 text-[13px] text-[var(--primary-foreground)]"
                onClick={async () => {
                  if (f.name && (f.command || f.url)) {
                    await api.upsertMcpServer({
                      name: f.name,
                      transport: f.url ? 'http' : 'stdio',
                      command: f.command || undefined,
                      args: f.args.split(' ').filter(Boolean),
                      url: f.url || undefined,
                      enabled: true,
                    });
                    setF((s) => ({ ...s, name: '', command: '', args: '', url: '' }));
                    await refresh();
                  }
                }}
              >
                Conectar
              </button>
            </div>
            {mcpServers.map((m) => (
              <div key={m.id} className="mb-2 rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-3">
                <div className="flex items-center gap-2">
                  <Plug size={14} />
                  <span className="text-[13px] font-medium">{m.name}</span>
                  <span className={`text-xs ${m.status === 'connected' ? 'text-[var(--success)]' : m.status === 'error' ? 'text-[var(--error)]' : 'text-[var(--muted-foreground)]'}`}>
                    {m.status}
                  </span>
                  <button type="button" aria-label="Reconectar" className="ml-auto rounded p-1 hover:bg-[var(--muted)]" onClick={() => api.reconnectMcpServer(m.name).then(refresh)}>
                    <RefreshCw size={13} />
                  </button>
                  <button type="button" aria-label="Eliminar" className="rounded p-1 text-[var(--error)] hover:bg-[var(--muted)]" onClick={() => api.deleteMcpServer(m.name).then(refresh)}>
                    <Trash2 size={13} />
                  </button>
                </div>
                {m.error && <div className="mt-1 text-xs text-[var(--error)]">{m.error}</div>}
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {m.tools.map((t) => (
                    <button
                      key={t.name}
                      type="button"
                      title={t.description}
                      disabled={!t.uiResourceUri}
                      onClick={() =>
                        t.uiResourceUri &&
                        openTab({
                          id: `mcp:${m.name}:${t.name}`,
                          type: 'mcpApp',
                          title: t.entrypoints?.[0]?.title || t.name,
                          mcpServerName: m.name,
                          mcpResourceUri: t.uiResourceUri,
                          mcpToolName: t.name,
                        })
                      }
                      className={`rounded-md px-2 py-0.5 font-mono text-[11px] ${
                        t.uiResourceUri ? 'bg-[var(--primary)]/15 text-[var(--primary)]' : 'bg-[var(--muted)]'
                      }`}
                    >
                      {t.name}
                      {t.uiResourceUri ? ' ▣' : ''}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            {mcpServers.length === 0 && (
              <div className="text-[13px] text-[var(--muted-foreground)]">
                Sin servidores MCP. Las herramientas con interfaz (▣) se abren como MCP Apps en el panel lateral.
              </div>
            )}
          </>
        )}

        {tab === 'Hooks' && (
          <>
            <p className="mb-3 text-[13px] text-[var(--muted-foreground)]">
              Se leen de <code>.agents/hooks.json</code> del proyecto o <code>~/.thyratron/hooks.json</code>. Eventos activos:{' '}
              <b>SessionStart</b>, <b>PreToolUse</b>, <b>PostToolUse</b>, <b>PreInvocation</b>, <b>PostInvocation</b> y <b>Stop</b>.
            </p>
            {hooks.length === 0 && <div className="text-[13px] text-[var(--muted-foreground)]">Sin hooks configurados.</div>}
            {hooks.map((h) => (
              <div key={h.name + h.sourcePath} className="mb-2 rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-3">
                <div className="text-[13px] font-medium">
                  {h.name} <span className={h.enabled ? 'text-[var(--success)]' : 'text-[var(--muted-foreground)]'}>{h.enabled ? 'activo' : 'desactivado'}</span>
                </div>
                <div className="text-xs text-[var(--muted-foreground)]">
                  {h.events.join(', ')} · {h.sourcePath}
                </div>
              </div>
            ))}
          </>
        )}

        {tab === 'Temas' && (
          <>
            <div className="mb-5 space-y-3 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-4">
              <div className="flex items-center gap-2 text-[13px] font-semibold">
                <Palette size={14} /> Crear tema personalizado + Wallpapers
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <input className={inp} placeholder="Nombre del tema (ej. Midnight Ocean)" value={f.themeLabel} onChange={(e) => up('themeLabel', e.target.value)} />
                <select className={inp} value={f.themeMode} onChange={(e) => up('themeMode', e.target.value as 'dark' | 'light')}>
                  <option value="dark">Modo Oscuro</option>
                  <option value="light">Modo Claro</option>
                </select>
              </div>
              <div className="grid grid-cols-4 gap-2 text-xs phone:grid-cols-2">
                <label className="flex items-center gap-2">
                  <input type="color" value={f.bg} onChange={(e) => up('bg', e.target.value)} /> Fondo
                </label>
                <label className="flex items-center gap-2">
                  <input type="color" value={f.card} onChange={(e) => up('card', e.target.value)} /> Tarjeta
                </label>
                <label className="flex items-center gap-2">
                  <input type="color" value={f.fg} onChange={(e) => up('fg', e.target.value)} /> Texto
                </label>
                <label className="flex items-center gap-2">
                  <input type="color" value={f.primary} onChange={(e) => up('primary', e.target.value)} /> Acento
                </label>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <input className={inp} placeholder="URL / data-URI wallpaper Home (opcional)" value={f.homeWallpaper} onChange={(e) => up('homeWallpaper', e.target.value)} />
                <input className={inp} placeholder="URL / data-URI wallpaper Chat (opcional)" value={f.chatWallpaper} onChange={(e) => up('chatWallpaper', e.target.value)} />
              </div>
              <button type="button" onClick={() => void createCustomTheme()} className="rounded-lg bg-[var(--primary)] px-4 py-1.5 text-[13px] text-[var(--primary-foreground)]">
                Guardar y aplicar tema
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              {[
                ...BUILTIN_THEMES.map((t) => ({
                  id: t.id,
                  label: t.label,
                  mode: t.mode,
                  bg: t.seeds.background,
                  card: t.seeds.card,
                  fg: t.seeds.foreground,
                  primary: t.seeds.primary,
                })),
                ...customThemes.map((t) => ({
                  id: t.id,
                  label: t.label,
                  mode: t.mode,
                  bg: t.seeds.background,
                  card: t.seeds.card || t.seeds.background,
                  fg: t.seeds.foreground,
                  primary: t.seeds.primary,
                })),
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => void updateSettings({ themeId: t.id })}
                  className={`overflow-hidden rounded-xl border text-left ${
                    settings?.themeId === t.id ? 'border-[var(--primary)]' : 'border-[var(--card-border)]'
                  }`}
                >
                  <div className="p-3" style={{ background: t.bg, color: t.fg }}>
                    <div className="mb-2 h-2 w-16 rounded-full" style={{ background: t.primary }} />
                    <div className="rounded-lg p-2 text-xs" style={{ background: t.card }}>
                      Aa · {t.label}
                    </div>
                  </div>
                  <div className="flex justify-between px-3 py-1.5 text-xs">
                    <span>{t.label}</span>
                    <span className="text-[var(--muted-foreground)]">
                      {t.mode}
                      {settings?.themeId === t.id ? ' · activo' : ''}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

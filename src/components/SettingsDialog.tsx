import { useEffect, useState } from 'react';
import { Check, Eye, EyeOff, Loader2, RefreshCw, ShieldCheck, Wifi } from 'lucide-react';
import type { AppSettings } from '../../server/types';
import { BUILTIN_THEMES } from '../lib/themes';
import { openInstaller } from '../lib/api';
import { useAppStore } from '../store/useAppStore';
import { Dialog } from './Dialog';

const TABS = ['Proveedores y Modelos', 'Permisos', 'Apariencia', 'Voz y Red'] as const;

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="block py-1.5">
      <div className="mb-1 text-[13px] font-medium">{label}</div>
      {children}
      {hint && <div className="mt-1 text-xs text-[var(--muted-foreground)]">{hint}</div>}
    </label>
  );
}

const input =
  'w-full rounded-lg border border-[var(--border)] bg-transparent px-3 py-1.5 text-[13px] outline-none focus:border-[var(--primary)]';

/** The server only returns a masked key, so an empty box means "keep the saved one". */
function SecretInput({
  value,
  saved,
  onChange,
  onRemove,
  placeholder,
}: {
  value: string;
  saved?: string;
  onChange: (v: string) => void;
  onRemove: () => void;
  placeholder: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative flex items-center">
      <input
        className={`${input} pr-16 font-mono`}
        type={show ? 'text' : 'password'}
        autoComplete="off"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={saved ? `Guardada (${saved})` : placeholder}
      />
      {value ? (
        <button
          type="button"
          aria-label={show ? 'Ocultar clave' : 'Mostrar clave'}
          onClick={() => setShow(!show)}
          className="absolute right-2 rounded p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)]"
        >
          {show ? <EyeOff size={14} /> : <Eye size={14} />}
        </button>
      ) : (
        saved && (
          <button
            type="button"
            onClick={onRemove}
            className="absolute right-2 rounded px-1.5 py-0.5 text-xs text-[var(--error)] hover:bg-[var(--muted)]"
          >
            Quitar
          </button>
        )
      )}
    </div>
  );
}

function SearchAccount() {
  const [connected, setConnected] = useState<boolean | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState('');
  const call = async (method: string) => {
    const res = await fetch('/api/search-account', { method });
    const json = (await res.json()) as { connected?: boolean; error?: string };
    if (!res.ok) throw new Error(json.error || 'No se ha podido conectar.');
    setConnected(Boolean(json.connected));
  };
  useEffect(() => void call('GET').catch(() => {}), []);
  const toggle = async () => {
    setError('');
    setWaiting(!connected);
    try {
      await call(connected ? 'DELETE' : 'POST');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setWaiting(false);
    }
  };
  return (
    <Field
      label="Búsqueda web: cuenta de Exa"
      hint="La búsqueda ya funciona gratis y sin cuenta, con un límite de uso. Si se te queda corta, entra con tu cuenta"
    >
      <button
        type="button"
        disabled={connected === null}
        onClick={() => void toggle()}
        className="flex items-center gap-2 rounded-lg border border-[var(--border)] px-3 py-2 text-[13px] hover:bg-[var(--muted)] disabled:opacity-50"
      >
        {waiting ? <Loader2 size={14} className="animate-spin" /> : connected ? <Check size={14} className="text-[var(--success)]" /> : null}
        {waiting ? 'Termina en el navegador…' : connected ? 'Conectado · Desconectar' : 'Conectar buscador'}
      </button>
      {error && <p className="mt-1 text-xs text-[var(--error)]">{error}</p>}
    </Field>
  );
}

export function SettingsDialog() {
  const {
    settingsOpen,
    setSettingsOpen,
    settings,
    updateSettings,
    omlxModels,
    omlxOnline,
    omlxError,
    providersStatus,
    refreshOmlx,
    customThemes,
    networkInfo,
    updateInfo,
    checkUpdates,
  } = useAppStore();

  const [tab, setTab] = useState<(typeof TABS)[number]>(TABS[0]);
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  const [anthropicKey, setAnthropicKey] = useState('');
  const [geminiKey, setGeminiKey] = useState('');
  const [openaiKey, setOpenaiKey] = useState('');
  const [searchKey, setSearchKey] = useState('');
  const [openaiUrl, setOpenaiUrl] = useState('https://api.openai.com/v1');
  const [testing, setTesting] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [checking, setChecking] = useState(false);
  const [updateError, setUpdateError] = useState(false);

  const searchUpdates = async () => {
    setChecking(true);
    setUpdateError(false);
    try {
      await window.thyratronDesktop?.checkForUpdates?.();
    } catch {
      setUpdateError(true);
    }
    await checkUpdates();
    setChecking(false);
  };

  useEffect(() => {
    if (settings && settingsOpen) {
      setUrl(settings.omlxBaseUrl);
      setKey('');
      setAnthropicKey('');
      setGeminiKey('');
      setOpenaiKey('');
      setSearchKey('');
      setOpenaiUrl(settings.openaiBaseUrl || 'https://api.openai.com/v1');
      setSavedNotice(false);
    }
  }, [
    settingsOpen,
    settings?.omlxBaseUrl,
    settings?.omlxApiKey,
    settings?.anthropicApiKey,
    settings?.geminiApiKey,
    settings?.openaiApiKey,
    settings?.searchApiKey,
    settings?.openaiBaseUrl,
  ]);

  if (!settings) return null;
  const set = (p: Partial<AppSettings>) => void updateSettings(p);
  const lines = (v: string) =>
    v
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
  const sel = (value: string, opts: [string, string][], on: (v: string) => void) => (
    <select value={value} onChange={(e) => on(e.target.value)} className={input}>
      {opts.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </select>
  );
  const modelSel = (value: string, on: (v: string) => void) =>
    sel(
      value,
      [
        ['', '(modelo por defecto)'],
        ...omlxModels.map((m) => [m.id, `${m.provider ? `[${m.provider.toUpperCase()}] ` : ''}${m.label || m.id}`] as [string, string]),
      ],
      on,
    );
  const providerError = (error?: string) =>
    error ? <div className="mt-1 text-xs text-[var(--error)]">No se pudo cargar tu lista de modelos: {error}</div> : null;
  const policy: [string, string][] = [
    ['allow', 'Permitir'],
    ['ask', 'Preguntar'],
    ['deny', 'Denegar'],
  ];

  const saveAndConnectProviders = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setTesting(true);
    setSavedNotice(false);
    try {
      await updateSettings({
        omlxBaseUrl: url.trim() || 'http://127.0.0.1:8000/v1',
        ...(key.trim() ? { omlxApiKey: key.trim() } : {}),
        ...(anthropicKey.trim() ? { anthropicApiKey: anthropicKey.trim() } : {}),
        ...(geminiKey.trim() ? { geminiApiKey: geminiKey.trim() } : {}),
        ...(openaiKey.trim() ? { openaiApiKey: openaiKey.trim() } : {}),
        ...(searchKey.trim() ? { searchApiKey: searchKey.trim() } : {}),
        openaiBaseUrl: openaiUrl.trim() || 'https://api.openai.com/v1',
      });
      await refreshOmlx();
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 3000);
    } finally {
      setTesting(false);
    }
  };

  return (
    <Dialog open={settingsOpen} onClose={() => setSettingsOpen(false)} title="Ajustes" width={880}>
      <div className="flex gap-6">
        <nav className="w-48 shrink-0 space-y-0.5">
          {TABS.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`block w-full rounded-lg px-3 py-2 text-left text-[13px] ${
                t === tab ? 'bg-[var(--muted)] font-medium' : 'text-[var(--muted-foreground)] hover:bg-[var(--muted)]'
              }`}
            >
              {t}
            </button>
          ))}
        </nav>

        <div className="min-w-0 flex-1">
          {tab === 'Proveedores y Modelos' && (
            <form onSubmit={(e) => void saveAndConnectProviders(e)} className="space-y-3">
              <div
                className={`flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-[13px] ${
                  omlxOnline
                    ? 'bg-[var(--success)]/12 text-[var(--success)]'
                    : 'bg-[var(--error)]/12 text-[var(--error)]'
                }`}
              >
                <span className="h-2 w-2 shrink-0 rounded-full bg-current" />
                <span className="min-w-0 flex-1 truncate">
                  {omlxOnline
                    ? `${omlxModels.length} modelo(s) listos · oMLX (${providersStatus?.omlx.count ?? 0})${
                        providersStatus?.anthropic.configured ? ' · Claude API' : ''
                      }${providersStatus?.gemini.configured ? ' · Gemini API' : ''}${
                        providersStatus?.openai.configured ? ' · OpenAI/OpenRouter' : ''
                      }`
                    : `Sin modelos: arranca tu servidor local o añade una API key (${omlxError || 'sin conexión'})`}
                </span>
                <button
                  type="button"
                  disabled={testing}
                  className="flex items-center gap-1 rounded-md bg-[var(--card)] px-2.5 py-1 text-xs text-[var(--foreground)] ring-1 ring-[var(--border)] hover:bg-[var(--muted)]"
                  onClick={() => void saveAndConnectProviders()}
                >
                  {testing ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} Probar
                </button>
              </div>

              <div className="rounded-xl border border-[var(--border)] p-3">
                <div className="mb-1 flex items-center justify-between text-[13px] font-semibold">
                  <span>Modelos locales (oMLX, LM Studio, Ollama…)</span>
                  <span className={`text-xs ${providersStatus?.omlx.online ? 'text-[var(--success)]' : 'text-[var(--muted-foreground)]'}`}>
                    {providersStatus?.omlx.online ? `${providersStatus.omlx.count} modelos` : 'Offline'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="URL base" hint="LM Studio: http://127.0.0.1:1234/v1 · Ollama: http://127.0.0.1:11434/v1">
                    <input
                      className={input}
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      placeholder="http://127.0.0.1:8000/v1"
                    />
                  </Field>
                  <Field label="API key local">
                    <SecretInput
                      value={key}
                      saved={settings.omlxApiKey}
                      onChange={setKey}
                      onRemove={() => set({ omlxApiKey: '' })}
                      placeholder="Opcional"
                    />
                  </Field>
                </div>
              </div>

              <div className="rounded-xl border border-[var(--border)] p-3">
                <div className="mb-1 text-[13px] font-semibold">APIs en la nube y búsqueda (opcional)</div>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Anthropic API Key" hint="Carga los modelos Claude de tu cuenta">
                    <SecretInput
                      value={anthropicKey}
                      saved={settings.anthropicApiKey}
                      onChange={setAnthropicKey}
                      onRemove={() => set({ anthropicApiKey: '' })}
                      placeholder="sk-ant-..."
                    />
                    {providerError(providersStatus?.anthropic.error)}
                  </Field>
                  <Field label="Google Gemini API Key" hint="Carga los modelos Gemini de tu cuenta">
                    <SecretInput
                      value={geminiKey}
                      saved={settings.geminiApiKey}
                      onChange={setGeminiKey}
                      onRemove={() => set({ geminiApiKey: '' })}
                      placeholder="AIza..."
                    />
                    {providerError(providersStatus?.gemini.error)}
                  </Field>
                  <Field label="OpenAI / OpenRouter API Key" hint="También sirve cualquier API compatible con OpenAI">
                    <SecretInput
                      value={openaiKey}
                      saved={settings.openaiApiKey}
                      onChange={setOpenaiKey}
                      onRemove={() => set({ openaiApiKey: '' })}
                      placeholder="sk-..."
                    />
                    {providerError(providersStatus?.openai.error)}
                  </Field>
                  <Field label="URL OpenAI / OpenRouter" hint="https://api.openai.com/v1 o https://openrouter.ai/api/v1">
                    <input
                      className={input}
                      value={openaiUrl}
                      onChange={(e) => setOpenaiUrl(e.target.value)}
                      placeholder="https://api.openai.com/v1"
                    />
                  </Field>
                  <SearchAccount />
                  <Field label="Búsqueda web: Tavily API Key" hint="Alternativa opcional, de tavily.com. Si la pones, se usa primero">
                    <SecretInput
                      value={searchKey}
                      saved={settings.searchApiKey}
                      onChange={setSearchKey}
                      onRemove={() => set({ searchApiKey: '' })}
                      placeholder="tvly-..."
                    />
                  </Field>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <button
                  type="submit"
                  disabled={testing}
                  className="flex items-center gap-2 rounded-lg bg-[var(--primary)] px-4 py-2 text-[13px] font-medium text-[var(--primary-foreground)] hover:opacity-95 disabled:opacity-50"
                >
                  {testing ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                  Guardar y actualizar modelos
                </button>
                {savedNotice && <span className="text-xs text-[var(--success)]">¡Guardado y catálogo actualizado!</span>}
              </div>

              <div className="grid grid-cols-2 gap-3 border-t border-[var(--border)] pt-3">
                <Field label="Modelo por defecto">
                  {modelSel(settings.defaultModel, (v) => set({ defaultModel: v }))}
                </Field>
                <Field label="Razonamiento por defecto">
                  {sel(
                    settings.defaultEffort,
                    [
                      ['low', 'Low'],
                      ['medium', 'Medium'],
                      ['high', 'High'],
                      ['extra', 'Extra'],
                    ],
                    (v) => set({ defaultEffort: v as AppSettings['defaultEffort'] }),
                  )}
                </Field>
                <Field label="Orchestrator · Planificador (Planner)" hint="Puedes planificar en Claude/Gemini y ejecutar en oMLX">
                  {modelSel(settings.orchestratorPlannerModel, (v) => set({ orchestratorPlannerModel: v }))}
                </Field>
                <Field label="Orchestrator · Ejecutor (Executor)">
                  {modelSel(settings.orchestratorExecutorModel, (v) => set({ orchestratorExecutorModel: v }))}
                </Field>
              </div>
            </form>
          )}

          {tab === 'Permisos' && (
            <>
              <div className="mb-3 flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--muted)]/50 px-3 py-2 text-xs text-[var(--muted-foreground)]">
                <ShieldCheck size={15} className="text-[var(--success)]" />
                {networkInfo?.macSandboxAvailable
                  ? 'macOS Seatbelt (/usr/bin/sandbox-exec) disponible. Se aplica a los comandos del agente si está activado abajo y la política no es Full Access.'
                  : 'Sandbox nativo de SO no disponible en esta plataforma.'}
              </div>
              <Field label="Política de ejecución de herramientas">
                {sel(
                  settings.executionPolicy,
                  [
                    ['full', 'Full Access (Acceso total sin sandbox, salvo lista negra)'],
                    ['auto', 'Auto (proceder con sandbox macOS, salvo lista negra)'],
                    ['ask', 'Preguntar por comandos no incluidos en lista blanca'],
                    ['strict', 'Estricto (aprobar cada escritura y comando)'],
                  ],
                  (v) => set({ executionPolicy: v as AppSettings['executionPolicy'] }),
                )}
              </Field>
              <Field label="Acceso a archivos fuera del workspace">
                {sel(settings.nonWorkspaceAccess, policy, (v) =>
                  set({ nonWorkspaceAccess: v as AppSettings['nonWorkspaceAccess'] }),
                )}
              </Field>
              <Field label="Acceso a Internet">
                {sel(settings.internetAccess, policy, (v) =>
                  set({ internetAccess: v as AppSettings['internetAccess'] }),
                )}
              </Field>
              <label className="flex items-center gap-2 py-2 text-[13px]">
                <input
                  type="checkbox"
                  checked={settings.sandboxMode}
                  onChange={(e) => set({ sandboxMode: e.target.checked })}
                />
                Sandbox macOS Seatbelt en terminal (limita escrituras al workspace)
              </label>
              <Field label="Comandos permitidos (uno por línea)">
                <textarea
                  rows={4}
                  className={`${input} font-mono`}
                  defaultValue={settings.commandAllowlist.join('\n')}
                  onBlur={(e) => set({ commandAllowlist: lines(e.target.value) })}
                />
              </Field>
              <Field label="Comandos bloqueados (uno por línea)">
                <textarea
                  rows={3}
                  className={`${input} font-mono`}
                  defaultValue={settings.commandDenylist.join('\n')}
                  onBlur={(e) => set({ commandDenylist: lines(e.target.value) })}
                />
              </Field>
              <Field label="Dominios permitidos del navegador (vacío = todos)">
                <textarea
                  rows={2}
                  className={`${input} font-mono`}
                  defaultValue={settings.browserAllowlist.join('\n')}
                  onBlur={(e) => set({ browserAllowlist: lines(e.target.value) })}
                />
              </Field>
            </>
          )}

          {tab === 'Apariencia' && (
            <>
              <Field label="Tema">
                <select
                  className={input}
                  value={settings.themeId}
                  onChange={(e) => set({ themeId: e.target.value })}
                >
                  {BUILTIN_THEMES.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label} ({t.mode})
                    </option>
                  ))}
                  {customThemes.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label} (personalizado)
                    </option>
                  ))}
                </select>
              </Field>
              <label className="flex items-center gap-2 py-2 text-[13px]">
                <input
                  type="checkbox"
                  checked={settings.strongContrast}
                  onChange={(e) => set({ strongContrast: e.target.checked })}
                />
                Contraste fuerte (Strong contrast)
              </label>
              <Field label="Ancho de conversación">
                {sel(
                  settings.conversationWidth,
                  [
                    ['standard', 'Estándar'],
                    ['wide', 'Ancho'],
                    ['full', 'Completo'],
                  ],
                  (v) => set({ conversationWidth: v as AppSettings['conversationWidth'] }),
                )}
              </Field>
              <Field
                label="Diseño de interfaz"
                hint="Knowledge Work adapta el panel Overview a documentos, carpetas y artifacts."
              >
                {sel(
                  settings.interfaceLayout,
                  [
                    ['developer', 'Developer (Review, Files, Terminal, Browser, Plugins)'],
                    ['knowledge', 'Knowledge Work (Folders, Documents, Artifacts, Links)'],
                  ],
                  (v) => set({ interfaceLayout: v as AppSettings['interfaceLayout'] }),
                )}
              </Field>
            </>
          )}

          {tab === 'Voz y Red' && (
            <div className="space-y-3">
              <div className="text-[13px] font-semibold">Notificaciones y Modo Voz</div>
              <label className="flex items-center gap-2 text-[13px]">
                <input
                  type="checkbox"
                  checked={settings.notificationsEnabled}
                  onChange={(e) => set({ notificationsEnabled: e.target.checked })}
                />
                Notificaciones de escritorio al finalizar tareas
              </label>
              <label className="flex items-center gap-2 text-[13px]">
                <input
                  type="checkbox"
                  checked={settings.soundEffectsEnabled}
                  onChange={(e) => set({ soundEffectsEnabled: e.target.checked })}
                />
                Sonido sutil al terminar cada turno del agente
              </label>
              <label className="flex items-center gap-2 text-[13px]">
                <input
                  type="checkbox"
                  checked={Boolean(settings.voiceReplyEnabled)}
                  onChange={(e) => set({ voiceReplyEnabled: e.target.checked })}
                />
                Leer respuestas en voz alta automáticamente (Voice Reply)
              </label>

              <div className="mt-4 border-t border-[var(--border)] pt-4">
                <div className="mb-1 flex items-center gap-2 text-[13px] font-semibold">
                  <Wifi size={15} /> Control Remoto en red local (Móvil / iPad)
                </div>
                <p className="mb-2 text-xs text-[var(--muted-foreground)]">
                  Permite controlar tu agente desde el móvil o tablet en la misma red Wi-Fi. Quien tenga el enlace controla este Mac, y la conexión no va cifrada: úsalo solo en redes de confianza.
                </p>
                <label className="flex items-center gap-2 text-[13px]">
                  <input
                    type="checkbox"
                    checked={Boolean(settings.remoteAccessEnabled)}
                    onChange={(e) => set({ remoteAccessEnabled: e.target.checked })}
                  />
                  Escuchar en red local (se aplica al reiniciar la app)
                </label>
                {networkInfo?.remoteUrl && (
                  <div className="mt-2 break-all rounded-lg border border-[var(--border)] bg-[var(--muted)]/50 px-3 py-2 font-mono text-xs">
                    Enlace privado (cambia en cada inicio): <span className="text-[var(--link)]">{networkInfo.remoteUrl}</span>
                  </div>
                )}
              </div>

              <div className="mt-4 border-t border-[var(--border)] pt-4">
                <div className="mb-1 text-[13px] font-semibold">Actualizaciones</div>
                <p className="mb-2 text-xs text-[var(--muted-foreground)]">
                  Versión activa: <span className="font-mono">{updateInfo?.runningVersion || '1.3.0'}</span>{' '}
                  (<span className="font-mono">{updateInfo?.runningBuildId || 'embedded'}</span>)
                </p>
                <label className="mb-2 flex items-center gap-2 text-[13px]">
                  <input
                    type="checkbox"
                    checked={settings.autoUpdateEnabled !== false}
                    onChange={(e) => set({ autoUpdateEnabled: e.target.checked })}
                  />
                  Actualizar automáticamente (se descarga sola y se aplica al volver a abrir la app)
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={checking}
                    onClick={() => void searchUpdates()}
                    className="flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs hover:bg-[var(--muted)]"
                  >
                    <RefreshCw size={12} className={checking ? 'animate-spin' : ''} />{' '}
                    {checking ? 'Buscando…' : 'Comprobar actualizaciones'}
                  </button>
                  {updateInfo?.available ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (window.thyratronDesktop?.relaunchApp) void window.thyratronDesktop.relaunchApp();
                        else window.location.reload();
                      }}
                      className="flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-[var(--primary-foreground)]"
                    >
                      <RefreshCw size={12} /> Reiniciar y aplicar ({updateInfo.latestVersion})
                    </button>
                  ) : updateInfo?.installer ? (
                    <button
                      type="button"
                      onClick={() => openInstaller(updateInfo.installer!.url)}
                      className="rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-[var(--primary-foreground)]"
                    >
                      Descargar instalador {updateInfo.installer.version}
                    </button>
                  ) : updateError ? (
                    <span className="text-xs text-[var(--error)]">No se pudo comprobar. Revisa tu conexión.</span>
                  ) : (
                    <span className="text-xs text-[var(--success)]">Tu app está al día.</span>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}

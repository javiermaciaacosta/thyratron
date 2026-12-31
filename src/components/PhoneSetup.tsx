import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Loader2, Smartphone, Wifi } from 'lucide-react';
import { encode } from 'uqr';
import { openInstaller } from '../lib/api';
import { useAppStore } from '../store/useAppStore';

const TAILSCALE = 'https://tailscale.com/download';

interface PhoneStatus {
  onMac: boolean;
  enabled: boolean;
  keepAwake: boolean;
  installed: boolean;
  connected: boolean;
  phone: boolean;
  ready: boolean;
  error: string;
  devices: { id: string; name: string; createdAt: string; lastSeenAt: string }[];
}

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  const json = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(json.error || 'No se ha podido completar.');
  return json;
}

function QrCode({ text, label }: { text: string; label: string }) {
  const { size, path } = useMemo(() => {
    const qr = encode(text, { border: 3 });
    let d = '';
    qr.data.forEach((row, y) => row.forEach((on, x) => on && (d += `M${x} ${y}h1v1h-1z`)));
    return { size: qr.size, path: d };
  }, [text]);
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" className="h-52 w-52 max-w-full shrink-0 rounded-xl bg-white">
      <path d={path} fill="#000" />
    </svg>
  );
}

function Step({ n, done, title, children }: { n: number; done: boolean; title: string; children?: React.ReactNode }) {
  return (
    <div className="flex gap-3 rounded-xl border border-[var(--border)] p-3.5">
      <span
        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
          done ? 'bg-[var(--success)]/20 text-[var(--success)]' : 'bg-[var(--muted)]'
        }`}
      >
        {done ? <Check size={14} aria-label="Hecho" /> : n}
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-medium leading-6">{title}</div>
        {children && <div className="mt-1 space-y-2.5 text-[13px] text-[var(--muted-foreground)]">{children}</div>}
      </div>
    </div>
  );
}

const button = 'rounded-lg border border-[var(--border)] px-3 py-1.5 text-[13px] text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50';
const mainButton =
  'inline-flex items-center gap-2 rounded-lg bg-[var(--primary)] px-3.5 py-2 text-[13px] font-medium text-[var(--primary-foreground)] disabled:opacity-50';

export function PhoneSetup() {
  const { settings, updateSettings, networkInfo } = useAppStore();
  const [status, setStatus] = useState<PhoneStatus | null>(null);
  const [pairing, setPairing] = useState<{ url: string; expiresAt: number; known: string[] } | null>(null);
  const [justPaired, setJustPaired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    const load = () =>
      call<PhoneStatus>('GET', '/api/phone')
        .then((s) => alive.current && setStatus(s))
        .catch(() => {});
    void load();
    const t = setInterval(load, 3000);
    return () => {
      alive.current = false;
      clearInterval(t);
    };
  }, []);

  useEffect(() => {
    if (!pairing || !status) return;
    if (status.devices.some((d) => !pairing.known.includes(d.id))) {
      setPairing(null);
      setJustPaired(true);
    } else if (Date.now() > pairing.expiresAt) setPairing(null);
  }, [status, pairing]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  const connect = () =>
    run(async () => {
      setJustPaired(false);
      const s = await call<PhoneStatus>('POST', '/api/phone', { enabled: true });
      setStatus(s);
      if (s.error) throw new Error(s.error);
      const p = await call<{ url: string; expiresAt: number }>('POST', '/api/phone/pair');
      setPairing({ ...p, known: s.devices.map((d) => d.id) });
    });
  const change = (patch: { enabled?: boolean; keepAwake?: boolean }) =>
    run(async () => {
      if (patch.enabled === false) setPairing(null);
      setStatus(await call<PhoneStatus>('POST', '/api/phone', patch));
    });

  if (!status) return <Loader2 size={16} className="animate-spin text-[var(--muted-foreground)]" />;
  if (!status.onMac) {
    return (
      <p className="text-[13px] text-[var(--muted-foreground)]">
        Este dispositivo ya está conectado a tu Mac. Para añadir o quitar dispositivos, abre Thyratron en el Mac.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <div>
        <div className="flex items-center gap-2 text-[14px] font-semibold">
          <Smartphone size={16} /> Usa Thyratron desde el móvil, estés donde estés
        </div>
        <p className="mt-1 text-[13px] text-[var(--muted-foreground)]">
          Tu móvil y tu Mac se unen por una red privada y cifrada con Tailscale, una app aparte con plan gratuito para uso personal. Solo se prepara una vez.
        </p>
      </div>

      <Step n={1} done={status.connected} title={status.connected ? 'Tailscale está conectado en este Mac' : 'Conecta Tailscale en este Mac'}>
        {!status.connected &&
          (status.installed ? (
            <p>Ya lo tienes instalado. Ábrelo y comprueba que has iniciado sesión y que pone «Connected».</p>
          ) : (
            <>
              <p>Instálalo, ábrelo y entra con tu cuenta de Google, Apple o Microsoft.</p>
              <button type="button" className={mainButton} onClick={() => openInstaller(TAILSCALE)}>
                Descargar Tailscale
              </button>
            </>
          ))}
      </Step>

      <Step n={2} done={status.phone} title={status.phone ? 'Tailscale está en tu móvil' : 'Pon Tailscale en el móvil'}>
        {status.connected && !status.phone && (
          <>
            <p>Escanea este código con la cámara, instala la app y entra con la misma cuenta que en el Mac.</p>
            <QrCode text={TAILSCALE} label="Código para descargar Tailscale" />
          </>
        )}
      </Step>

      <Step n={3} done={status.devices.length > 0 && !pairing} title="Conecta el móvil con Thyratron">
        {pairing ? (
          <>
            <p>
              Con Tailscale activado en el móvil, escanea este código con la cámara y pulsa <b>Conectar este dispositivo</b>. Sirve una vez y caduca en 10 minutos.
            </p>
            <QrCode text={pairing.url} label="Código para conectar el móvil" />
            <button type="button" className={button} onClick={() => setPairing(null)}>
              Cancelar
            </button>
          </>
        ) : (
          <>
            {justPaired && <p className="text-[var(--success)]">Conectado. Guarda la página en favoritos del móvil para volver cuando quieras.</p>}
            <p>Un móvil conectado puede hacer lo mismo que tú en esta app, también dar permisos y usar la terminal. Conecta solo los tuyos.</p>
            <button type="button" className={mainButton} disabled={busy || !status.connected} onClick={() => void connect()}>
              {busy && <Loader2 size={14} className="animate-spin" />}
              {status.devices.length > 0 ? 'Conectar otro móvil' : 'Conectar un móvil'}
            </button>
          </>
        )}
      </Step>
      {(error || status.error) && <p className="text-[13px] text-[var(--error)]">{error || status.error}</p>}

      {status.devices.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[13px] font-semibold">Dispositivos conectados</div>
          {status.devices.map((d) => (
            <div key={d.id} className="flex items-center gap-3 rounded-lg border border-[var(--border)] px-3 py-2 text-[13px]">
              <div className="min-w-0 flex-1">
                <div>{d.name}</div>
                <div className="text-xs text-[var(--muted-foreground)]">Último uso: {new Date(d.lastSeenAt).toLocaleString()}</div>
              </div>
              <button
                type="button"
                className={button}
                disabled={busy}
                onClick={() => void run(async () => setStatus(await call<PhoneStatus>('DELETE', `/api/phone/devices/${d.id}`)))}
              >
                Quitar
              </button>
            </div>
          ))}
        </div>
      )}

      {status.enabled && (
        <div className="space-y-2.5">
          <label className="flex items-center gap-2 text-[13px]">
            <input type="checkbox" checked={status.keepAwake} onChange={(e) => void change({ keepAwake: e.target.checked })} />
            Evitar que el Mac se duerma mientras está enchufado
          </label>
          <p className="text-xs text-[var(--muted-foreground)]">
            Para usarlo desde fuera, el Mac tiene que estar encendido, con la tapa abierta, con internet y con Thyratron abierto. Si el Mac pregunta si aceptas conexiones para Thyratron, elige Permitir.
          </p>
          <button type="button" className={button} disabled={busy} onClick={() => void change({ enabled: false })}>
            Desactivar el acceso desde el móvil
          </button>
        </div>
      )}

      <details className="border-t border-[var(--border)] pt-3 text-[13px]">
        <summary className="cursor-pointer text-[var(--muted-foreground)]">Solo en casa, por Wi-Fi y sin Tailscale</summary>
        <div className="mt-2 space-y-2.5">
          <p className="text-xs text-[var(--muted-foreground)]">
            La conexión no va cifrada y el enlace cambia cada vez que abres la app. Úsalo solo en una red de confianza: quien tenga el enlace controla este Mac.
          </p>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={Boolean(settings?.remoteAccessEnabled)}
              onChange={(e) => void updateSettings({ remoteAccessEnabled: e.target.checked })}
            />
            <Wifi size={14} /> Permitir el acceso por Wi-Fi (se aplica al volver a abrir la app)
          </label>
          {networkInfo?.remoteUrl && (
            <>
              <QrCode text={networkInfo.remoteUrl} label="Código para entrar por Wi-Fi" />
              <div className="break-all font-mono text-xs text-[var(--link)]">{networkInfo.remoteUrl}</div>
            </>
          )}
        </div>
      </details>
    </div>
  );
}

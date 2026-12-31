import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  session,
  shell,
  utilityProcess,
  type UtilityProcess,
} from 'electron';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import shellInfo from './shell.json';
import { UPDATE_PUBLIC_KEY, UPDATE_REPO } from './updateConfig';
import {
  applyStagedUpdate,
  autoUpdateEnabled,
  checkForUpdate,
  compareVersions,
  importLegacyData,
  readJson,
  rollBack,
} from './updater';

const PORT = Number(process.env.THYRATRON_PORT || 5480);
const DEV = process.env.ELECTRON_DEV === '1';
const INSTALLED = fs.existsSync(path.join(process.resourcesPath || '', 'web-dist', 'index.html'));
const DATA_DIR = path.join(os.homedir(), '.thyratron');
const RUNTIME_DIR = path.join(DATA_DIR, 'runtime');

let utilityProc: UtilityProcess | null = null;
let fallbackProc: ChildProcess | null = null;

function buildRichMacPath(): string {
  const home = os.homedir();
  const extras = [
    '/opt/homebrew/bin',
    '/opt/homebrew/sbin',
    '/usr/local/bin',
    path.join(home, '.omlx', 'bin'),
    path.join(home, '.local', 'bin'),
    path.join(home, '.cargo', 'bin'),
  ];
  const nvmDir = path.join(home, '.nvm', 'versions', 'node');
  try {
    if (fs.existsSync(nvmDir)) {
      const versions = fs.readdirSync(nvmDir).sort().reverse();
      if (versions[0]) extras.unshift(path.join(nvmDir, versions[0], 'bin'));
    }
  } catch {}
  return [...extras, process.env.PATH || '/usr/bin:/bin:/usr/sbin:/sbin'].join(':');
}

/** The server writes a new token on every launch, readable only by this user. */
async function signIn(appUrl: string) {
  const file = path.join(DATA_DIR, `auth-token-${PORT}`);
  const token = fs.readFileSync(file, 'utf-8').trim();
  await session.defaultSession.cookies.set({
    url: appUrl,
    name: `agy_session_${PORT}`,
    value: token,
    path: '/',
    httpOnly: true,
    sameSite: 'strict',
  });
}

function ping(): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port: PORT, path: '/healthz', timeout: 800 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function stopServer(): Promise<void> {
  return new Promise((resolve) => {
    if (utilityProc) {
      const proc = utilityProc;
      utilityProc = null;
      const timer = setTimeout(resolve, 800);
      proc.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      try {
        proc.kill();
      } catch {
        clearTimeout(timer);
        resolve();
      }
      return;
    }
    if (fallbackProc && !fallbackProc.killed) {
      const proc = fallbackProc;
      fallbackProc = null;
      const timer = setTimeout(resolve, 800);
      proc.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      try {
        proc.kill('SIGTERM');
      } catch {
        clearTimeout(timer);
        resolve();
      }
      return;
    }
    resolve();
  });
}

async function ensureServer() {
  if (await ping()) return;

  try {
    importLegacyData(path.join(os.homedir(), '.antigravity-local'), DATA_DIR);
  } catch (err) {
    console.error('[import]', err);
  }

  const richPath = buildRichMacPath();
  const baseEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === 'string') baseEnv[k] = v;
  }
  baseEnv.PATH = richPath;
  baseEnv.THYRATRON_PORT = String(PORT);

  const packagedServer = path.join(process.resourcesPath || '', 'server', 'server.cjs');
  const packagedDist = path.join(process.resourcesPath || '', 'web-dist');
  const unpackedNodeModules = path.join(process.resourcesPath || '', 'app.asar.unpacked', 'node_modules');
  const asarNodeModules = path.join(process.resourcesPath || '', 'app.asar', 'node_modules');

  const nodePathEntries = [unpackedNodeModules, asarNodeModules].filter((p) => p && fs.existsSync(p));
  if (nodePathEntries.length > 0) {
    // Electron ignores NODE_PATH here; the server bundle applies this one itself (see scripts/build-server.mjs).
    baseEnv.THYRATRON_NODE_PATH = nodePathEntries.join(':');
  }

  const root = path.resolve(__dirname, '..');
  // Runs as an internal Electron Helper instead of a separate background executable.
  const launch = async (server: string, dist: string, version: string, buildId: string, cwd: string) => {
    const proc = utilityProcess.fork(server, [], {
      cwd,
      serviceName: 'Thyratron Agent Server',
      stdio: 'inherit',
      env: {
        ...baseEnv,
        THYRATRON_DIST_DIR: dist,
        THYRATRON_RUNNING_VERSION: version,
        THYRATRON_RUNNING_BUILD_ID: buildId,
      },
    });
    utilityProc = proc;
    let exited = false;
    proc.once('exit', () => {
      exited = true;
    });
    return waitForServer(() => exited);
  };

  applyStagedUpdate(DATA_DIR, app.getVersion());

  // Downloaded version first. If it does not start, go back to the previous one, then to the one in the DMG.
  // Versions older than the installed app are ignored, so installing a new DMG always takes effect.
  for (let attempt = 0; attempt < 2; attempt++) {
    const manifest = readJson<{ version?: string; buildId?: string }>(path.join(RUNTIME_DIR, 'manifest.json'));
    const server = path.join(RUNTIME_DIR, 'server', 'server.cjs');
    const dist = path.join(RUNTIME_DIR, 'web-dist');
    if (!manifest?.version || !manifest.buildId || compareVersions(manifest.version, app.getVersion()) < 0) break;
    if (fs.existsSync(server) && fs.existsSync(path.join(dist, 'index.html'))) {
      if (await launch(server, dist, manifest.version, manifest.buildId, os.homedir())) return;
      await stopServer();
    }
    console.error(`[update] La versión ${manifest.version} no arranca; se vuelve a la anterior.`);
    rollBack(DATA_DIR);
  }

  if (fs.existsSync(packagedServer) && fs.existsSync(packagedDist)) {
    const embedded = readJson<{ version?: string; buildId?: string }>(
      path.join(process.resourcesPath, 'server', 'manifest.json'),
    );
    await launch(
      packagedServer,
      packagedDist,
      embedded?.version || app.getVersion(),
      embedded?.buildId || `embedded-${app.getVersion()}`,
      os.homedir(),
    );
    return;
  }

  const bundledServer = path.join(root, 'dist-server', 'server.cjs');
  if (fs.existsSync(bundledServer)) {
    await launch(bundledServer, path.join(root, 'dist'), app.getVersion(), `local-${app.getVersion()}`, root);
    return;
  }
  fallbackProc = spawn(path.join(root, 'node_modules', '.bin', 'tsx'), ['server/index.ts'], {
    cwd: root,
    env: baseEnv,
    stdio: 'inherit',
  });
  await waitForServer(() => false);
}

async function waitForServer(hasExited: () => boolean): Promise<boolean> {
  for (let i = 0; i < 60; i++) {
    if (hasExited()) return false;
    if (await ping()) return true;
    await new Promise((r) => setTimeout(r, 350));
  }
  return false;
}

let updateCheck: Promise<void> | null = null;

function checkUpdates(): Promise<void> {
  if (!INSTALLED) return Promise.resolve();
  updateCheck ??= checkForUpdate({
    dataDir: DATA_DIR,
    // The override helps test releases; the signature is still required.
    baseUrl: process.env.THYRATRON_UPDATE_URL || `https://github.com/${UPDATE_REPO}/releases/latest/download`,
    downloadPage: `https://github.com/${UPDATE_REPO}/releases/latest`,
    publicKey: UPDATE_PUBLIC_KEY,
    shell: shellInfo.shell,
    currentVersion: app.getVersion(),
  })
    .then((result) => console.log(`[update] ${result}`))
    .finally(() => {
      updateCheck = null;
    });
  return updateCheck;
}

function scheduleUpdateChecks() {
  const check = () => {
    // Being offline is normal: try again later.
    if (autoUpdateEnabled(DATA_DIR)) checkUpdates().catch((err) => console.warn('[update]', err));
  };
  check();
  setInterval(check, 4 * 60 * 60_000);
}

async function createWindow() {
  await ensureServer();
  const win = new BrowserWindow({
    width: 1460,
    height: 920,
    minWidth: 960,
    minHeight: 620,
    title: 'Thyratron',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 14 },
    backgroundColor: '#0d0f12',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
    },
  });

  const appUrl = DEV ? 'http://127.0.0.1:5173' : `http://127.0.0.1:${PORT}`;

  // Only our own UI may run in this window: it has the preload bridge and the session cookie.
  win.webContents.on('will-navigate', (ev, url) => {
    if (new URL(url).origin !== appUrl) {
      ev.preventDefault();
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    }
  });
  win.webContents.on('will-attach-webview', (_ev, webPreferences) => {
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });

  try {
    await signIn(appUrl);
    await win.loadURL(appUrl);
  } catch (err) {
    dialog.showErrorBox(
      'No se pudo iniciar el servidor local',
      `Comprueba que ningún otro programa usa el puerto ${PORT} y vuelve a abrir la app.\n\n${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

app.setName('Thyratron');

app.whenReady().then(async () => {
  const chromeMajor = process.versions.chrome.split('.')[0];
  const chromeUa = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeMajor}.0.0.0 Safari/537.36`;
  session.fromPartition('persist:agy-browser').setUserAgent(chromeUa);

  app.on('web-contents-created', (_ev, contents) => {
    if (contents.getType() === 'webview') {
      contents.setWindowOpenHandler(({ url }) => {
        if (/^https?:\/\//i.test(url)) {
          void contents.loadURL(url);
        }
        return { action: 'deny' };
      });
    }
  });

  ipcMain.handle('dialog:open-folder', async () => {
    const res = await dialog.showOpenDialog({
      properties: ['openDirectory', 'createDirectory'],
      title: 'Seleccionar carpeta de proyecto',
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('shell:open-external', async (_ev, url: string) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
      await shell.openExternal(url);
    }
  });

  ipcMain.handle('app:check-updates', () => checkUpdates());

  ipcMain.handle('app:relaunch', async () => {
    await stopServer();
    app.relaunch();
    app.exit(0);
  });

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: 'appMenu' },
      { role: 'editMenu' },
      { role: 'viewMenu' },
      { role: 'windowMenu' },
    ]),
  );
  await createWindow();
  scheduleUpdateChecks();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  try {
    utilityProc?.kill();
  } catch {}
  try {
    fallbackProc?.kill('SIGTERM');
  } catch {}
});

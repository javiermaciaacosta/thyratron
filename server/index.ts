import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { installBuiltinSkills } from './builtinSkills.ts';
import { AgentHarness } from './agentHarness.ts';
import { automationScheduler } from './automationScheduler.ts';
import { browserManager } from './browserManager.ts';
import {
  createUserRule,
  createUserSkill,
  discoverHooks,
  discoverRules,
  discoverSkills,
} from './customizationLoader.ts';
import {
  commitGit,
  flattenFiles,
  getGitFileDiff,
  getGitSummary,
  listFileTree,
  stageGitFile,
} from './gitService.ts';
import { mcpManager } from './mcpManager.ts';
import { listAllModels } from './omlxClient.ts';
import { connectSearchAccount, disconnectSearchAccount, searchAccountConnected } from './searchAccount.ts';
import { isMacSandboxAvailable } from './sandbox.ts';
import { PhoneAccess } from './phoneAccess.ts';
import { isTailscaleAddress, lanAddresses, redactSettings, sanitizeSettingsPatch, ServerSecurity } from './security.ts';
import { DEFAULT_SETTINGS, store } from './store.ts';
import { terminalManager } from './terminalManager.ts';
import type { AutomationConfig, CustomThemePlugin, ServerEvent } from './types.ts';

const PORT = Number(process.env.THYRATRON_PORT || 5480);
const DIST_DIR = process.env.THYRATRON_DIST_DIR || path.resolve(process.cwd(), 'dist');

// Fixed at startup: changing the setting takes effect on the next launch.
const REMOTE_ACCESS = Boolean(store.getSettings().remoteAccessEnabled);
const phone = new PhoneAccess(PORT, REMOTE_ACCESS);
const security = new ServerSecurity(PORT, REMOTE_ACCESS, process.env.ELECTRON_DEV === '1', phone);

const app = express();
app.disable('x-powered-by');
app.use(security.middleware);
app.use(express.json({ limit: '80mb' }));

const server = http.createServer(app);
const eventClients = new Set<WebSocket>();

function broadcastEvent(event: ServerEvent) {
  const payload = JSON.stringify(event);
  for (const ws of eventClients) {
    if (ws.readyState === ws.OPEN) {
      ws.send(payload);
    }
  }
}

installBuiltinSkills();
// A failure in a background task must not close the app.
process.on('unhandledRejection', (err) => console.error('[background]', err));

const harness = new AgentHarness(broadcastEvent);
browserManager.setEmitter(broadcastEvent);

automationScheduler.start(async (auto) => {
  const existingConv = auto.reuseConversation
    ? store
        .listConversations({ projectId: auto.projectId || undefined })
        .find((c) => c.tags.includes(`automation:${auto.id}`))
    : undefined;

  const conv =
    existingConv ||
    store.createConversation({
      projectId: auto.projectId,
      title: `⏱ ${auto.displayName}`,
      model: auto.model || store.getSettings().defaultModel,
      tags: ['automation', `automation:${auto.id}`],
    });
  const reply = await harness.sendUserMessage(conv.id, { content: auto.prompt });
  return { conversationId: conv.id, summary: reply.slice(0, 240) };
}, broadcastEvent);

void mcpManager.connectAllEnabled();

// ================= WebSocket Router =================
const wss = new WebSocketServer({ noServer: true });

const onUpgrade = (req: http.IncomingMessage, socket: Duplex, head: Buffer) => {
  if (!security.allowUpgrade(req)) {
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    return;
  }
  const device = security.phoneOf(req);
  if (device) phone.track(socket, device);
  const url = new URL(req.url || '/', `http://${req.headers.host}`);
  if (url.pathname === '/ws/events') {
    wss.handleUpgrade(req, socket, head, (ws) => {
      eventClients.add(ws);
      ws.on('close', () => eventClients.delete(ws));
    });
    return;
  }

  const termMatch = url.pathname.match(/^\/ws\/terminal\/([^/]+)$/);
  if (termMatch) {
    const termId = decodeURIComponent(termMatch[1]);
    wss.handleUpgrade(req, socket, head, (ws) => {
      const session = terminalManager.get(termId);
      if (!session) {
        ws.close(1008, 'Terminal session not found');
        return;
      }
      if (session.history) {
        ws.send(JSON.stringify({ type: 'data', data: session.history }));
      }
      const onData = (data: string) => {
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: 'data', data }));
      };
      const onExit = (code: number | null) => {
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: 'exit', code }));
      };
      session.listeners.add(onData);
      session.exitListeners.add(onExit);

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString('utf-8')) as { type: string; data?: string; cols?: number; rows?: number };
          if (msg.type === 'input' && typeof msg.data === 'string') {
            terminalManager.write(termId, msg.data);
          } else if (msg.type === 'resize' && msg.cols && msg.rows) {
            terminalManager.resize(termId, msg.cols, msg.rows);
          }
        } catch {}
      });

      ws.on('close', () => {
        session.listeners.delete(onData);
        session.exitListeners.delete(onExit);
      });
    });
    return;
  }

  socket.destroy();
};
server.on('upgrade', onUpgrade);

/** Agent-generated documents must never run with the app's own origin, even if opened directly. */
function isolateDocument(res: express.Response, filePath: string) {
  if (/\.(html?|svg|xhtml|xml)$/i.test(filePath)) {
    res.setHeader('Content-Security-Policy', 'sandbox allow-scripts');
  }
}

function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

const RUNNING_VERSION = process.env.THYRATRON_RUNNING_VERSION || '0.0.0-dev';
const RUNNING_BUILD_ID = process.env.THYRATRON_RUNNING_BUILD_ID || `embedded-${RUNNING_VERSION}`;
const DATA_ROOT = path.join(os.homedir(), '.thyratron');

// ================= Health, Updates, Network & oMLX =================
app.get('/healthz', (_req, res) => {
  res.json({
    ok: true,
    version: RUNNING_VERSION,
    buildId: RUNNING_BUILD_ID,
    port: PORT,
    macSandbox: isMacSandboxAvailable(),
  });
});

app.get('/api/update/status', (_req, res) => {
  const read = <T>(...parts: string[]): T | null => {
    try {
      return JSON.parse(fs.readFileSync(path.join(DATA_ROOT, ...parts), 'utf-8')) as T;
    } catch {
      return null;
    }
  };
  type Manifest = { version?: string; buildId?: string; builtAt?: string; notes?: string };
  // runtime-next: downloaded from GitHub. runtime: also written by `npm run update:app`.
  const latest = read<Manifest>('runtime-next', 'manifest.json') || read<Manifest>('runtime', 'manifest.json');
  const installer = read<{ version: string; url: string }>('update-installer.json');
  const available = Boolean(
    latest?.buildId &&
      latest.buildId !== RUNNING_BUILD_ID &&
      compareVersions(latest.version || '0', RUNNING_VERSION) >= 0,
  );
  res.json({
    runningVersion: RUNNING_VERSION,
    runningBuildId: RUNNING_BUILD_ID,
    available,
    latestVersion: latest?.version || RUNNING_VERSION,
    latestBuildId: latest?.buildId || RUNNING_BUILD_ID,
    builtAt: latest?.builtAt || null,
    notes: latest?.notes || null,
    installer: installer && compareVersions(installer.version, RUNNING_VERSION) > 0 ? installer : null,
  });
});

app.get('/api/network/info', (_req, res) => {
  const lanIp = lanAddresses().find((ip) => !isTailscaleAddress(ip)) || null;
  const settings = store.getSettings();
  res.json({
    port: PORT,
    localUrl: `http://127.0.0.1:${PORT}`,
    lanIp,
    // Contains the access token; only shown to an already signed-in session.
    remoteUrl: lanIp && REMOTE_ACCESS ? `http://${lanIp}:${PORT}${security.loginPath()}` : null,
    remoteAccessEnabled: Boolean(settings.remoteAccessEnabled),
    macSandboxAvailable: isMacSandboxAvailable(),
  });
});

// ================= Phone access (Tailscale) =================
/** A paired phone can use the app, but not add phones or change this access. */
const onlyOnMac: express.RequestHandler = (req, res, next) => {
  if (security.hasSession(req)) return next();
  res.status(403).json({ error: 'Esto se cambia desde la app en el Mac.' });
};

app.get('/api/phone', async (req, res) => {
  res.json({ ...(await phone.status()), onMac: security.hasSession(req) });
});

app.post('/api/phone', onlyOnMac, async (req, res) => {
  await phone.configure(req.body || {});
  res.json({ ...(await phone.status()), onMac: true });
});

app.post('/api/phone/pair', onlyOnMac, (_req, res) => {
  const pairing = phone.newPairing();
  if (pairing) res.json(pairing);
  else res.status(409).json({ error: 'Tailscale no está conectado en este Mac.' });
});

app.delete('/api/phone/devices/:id', onlyOnMac, async (req, res) => {
  phone.forget(String(req.params.id));
  res.json({ ...(await phone.status()), onMac: true });
});

app.get('/api/omlx/status', async (_req, res) => {
  const settings = store.getSettings();
  const status = await listAllModels(settings);
  if (status.online && status.models.length > 0 && !settings.defaultModel) {
    store.updateSettings({ defaultModel: status.models[0].id });
  }
  res.json({
    ...status,
    baseUrl: settings.omlxBaseUrl,
    defaultModel: store.getSettings().defaultModel,
  });
});

// ================= Settings =================
app.get('/api/settings', (_req, res) => {
  res.json(redactSettings(store.getSettings()));
});

app.patch('/api/settings', (req, res) => {
  const updated = store.updateSettings(sanitizeSettingsPatch(req.body, DEFAULT_SETTINGS));
  res.json(redactSettings(updated));
});

// ================= Projects & Directory Browser =================
app.get('/api/projects', (_req, res) => {
  res.json(store.getProjects());
});

app.post('/api/projects', (req, res) => {
  const { path: projectPath, name } = req.body as { path?: string; name?: string };
  if (!projectPath || !fs.existsSync(projectPath)) {
    res.status(400).json({ error: 'La carpeta especificada no existe.' });
    return;
  }
  res.json(store.addProject(projectPath, name));
});

app.patch('/api/projects/:id', (req, res) => {
  const updated = store.updateProject(req.params.id, req.body || {});
  if (!updated) return res.status(404).json({ error: 'Proyecto no encontrado' });
  res.json(updated);
});

app.delete('/api/projects/:id', (req, res) => {
  res.json({ deleted: store.deleteProject(req.params.id) });
});

app.get('/api/files/browse-dirs', (req, res) => {
  const target = req.query.dir ? path.resolve(String(req.query.dir)) : os.homedir();
  if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
    return res.status(400).json({ error: 'Directorio inválido' });
  }
  const entries = fs
    .readdirSync(target, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .map((e) => ({ name: e.name, path: path.join(target, e.name) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  res.json({
    current: target,
    parent: path.dirname(target) !== target ? path.dirname(target) : null,
    directories: entries,
  });
});

// ================= Workspace Files & Git =================
app.get('/api/files/tree', (req, res) => {
  const projectId = String(req.query.projectId || '');
  const project = store.getProject(projectId) || store.getProjects()[0];
  if (!project) return res.json([]);
  res.json(listFileTree(project.path, 4));
});

app.get('/api/files/flat', (req, res) => {
  const projectId = String(req.query.projectId || '');
  const project = store.getProject(projectId) || store.getProjects()[0];
  if (!project) return res.json([]);
  res.json(flattenFiles(project.path, 500));
});

app.get('/api/files/content', (req, res) => {
  const filePath = String(req.query.path || '');
  if (!filePath || !fs.existsSync(filePath)) return res.status(404).json({ error: 'Archivo no encontrado' });
  const stat = fs.statSync(filePath);
  if (stat.isDirectory()) return res.status(400).json({ error: 'Es un directorio' });
  if (stat.size > 15 * 1024 * 1024) return res.status(413).json({ error: 'Archivo demasiado grande (>15MB)' });
  const ext = path.extname(filePath).toLowerCase();
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.pdf', '.svg'].includes(ext)) {
    isolateDocument(res, filePath);
    res.sendFile(filePath, { dotfiles: 'allow' });
    return;
  }
  res.json({
    path: filePath,
    name: path.basename(filePath),
    content: fs.readFileSync(filePath, 'utf-8'),
    size: stat.size,
  });
});

app.post('/api/files/content', (req, res) => {
  const { path: filePath, content } = req.body as { path?: string; content?: string };
  if (!filePath || typeof content !== 'string') return res.status(400).json({ error: 'Parámetros inválidos' });
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf-8');
  res.json({ ok: true });
});

app.get('/api/git/summary', async (req, res) => {
  const projectId = String(req.query.projectId || '');
  const project = store.getProject(projectId) || store.getProjects()[0];
  if (!project) return res.json({ isRepo: false, branch: '', totalAdditions: 0, totalDeletions: 0, files: [] });
  res.json(await getGitSummary(project.path));
});

app.get('/api/git/diff', async (req, res) => {
  const projectId = String(req.query.projectId || '');
  const filePath = String(req.query.file || '');
  const project = store.getProject(projectId) || store.getProjects()[0];
  if (!project || !filePath) return res.status(400).json({ error: 'Faltan parámetros' });
  res.json(await getGitFileDiff(project.path, filePath));
});

app.post('/api/git/stage', async (req, res) => {
  const { projectId, file, unstage } = req.body as { projectId?: string; file?: string; unstage?: boolean };
  const project = store.getProject(projectId) || store.getProjects()[0];
  if (!project || !file) return res.status(400).json({ error: 'Faltan parámetros' });
  try {
    await stageGitFile(project.path, file, Boolean(unstage));
    res.json(await getGitSummary(project.path));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/git/commit', async (req, res) => {
  const { projectId, message } = req.body as { projectId?: string; message?: string };
  const project = store.getProject(projectId) || store.getProjects()[0];
  if (!project || !message) return res.status(400).json({ error: 'Faltan parámetros' });
  try {
    const output = await commitGit(project.path, message);
    res.json({ ok: true, output, summary: await getGitSummary(project.path) });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// ================= Live Playwright Chrome Browser Control =================
app.get('/api/browser/state', (_req, res) => {
  res.json(browserManager.getQuickState());
});

app.get('/api/browser/screenshot', (_req, res) => {
  const p = browserManager.getLiveScreenshotPath();
  if (!fs.existsSync(p)) return res.status(404).end();
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(p, { dotfiles: 'allow' });
});

app.post('/api/browser/action', async (req, res) => {
  try {
    const { action, url, target, text, submit, direction, key, headed, index } = req.body as Record<string, unknown>;
    let snap;
    if (action === 'navigate') snap = await browserManager.navigate(String(url || ''));
    else if (action === 'click') snap = await browserManager.click(String(target || ''));
    else if (action === 'type') snap = await browserManager.type(String(target || ''), String(text || ''), Boolean(submit));
    else if (action === 'scroll') snap = await browserManager.scroll((direction as 'up' | 'down' | 'top' | 'bottom') || 'down');
    else if (action === 'press') snap = await browserManager.pressKey(String(key || 'Enter'));
    else if (action === 'back') snap = await browserManager.goBack();
    else if (action === 'forward') snap = await browserManager.goForward();
    else if (action === 'newTab') snap = await browserManager.newTab(typeof url === 'string' ? url : undefined);
    else if (action === 'switchTab') snap = await browserManager.switchTab(Number(index) || 0);
    else if (action === 'headed') snap = await browserManager.setHeaded(Boolean(headed));
    else if (action === 'close') {
      await browserManager.close();
      return res.json({ closed: true });
    } else {
      snap = await browserManager.snapshot();
    }
    res.json(snap);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// ================= Conversations & Workflows =================
app.get('/api/conversations', (req, res) => {
  const projectId = req.query.projectId ? String(req.query.projectId) : undefined;
  const includeArchived = req.query.includeArchived === 'true';
  const includeSubagents = req.query.includeSubagents === 'true';
  res.json(store.listConversations({ projectId, includeArchived, includeSubagents }));
});

app.post('/api/conversations', (req, res) => {
  const conv = store.createConversation(req.body || {});
  broadcastEvent({ type: 'conversation:updated', conversationId: conv.id, payload: conv });
  res.json(conv);
});

app.get('/api/conversations/:id', (req, res) => {
  const conv = store.getConversation(req.params.id);
  if (!conv) return res.status(404).json({ error: 'Conversación no encontrada' });
  res.json(conv);
});

app.patch('/api/conversations/:id', (req, res) => {
  const updated = store.updateConversation(req.params.id, req.body || {});
  if (!updated) return res.status(404).json({ error: 'Conversación no encontrada' });
  broadcastEvent({ type: 'conversation:updated', conversationId: updated.id, payload: updated });
  res.json(updated);
});

app.delete('/api/conversations/:id', (req, res) => {
  harness.cancelConversation(req.params.id);
  res.json({ deleted: store.deleteConversation(req.params.id) });
});

app.post('/api/conversations/:id/fork', (req, res) => {
  const { turnIndex } = req.body as { turnIndex?: number };
  const forked = store.forkConversation(req.params.id, turnIndex);
  if (!forked) return res.status(404).json({ error: 'Conversación no encontrada' });
  broadcastEvent({ type: 'conversation:updated', conversationId: forked.id, payload: forked });
  res.json(forked);
});

app.post('/api/conversations/:id/messages', (req, res) => {
  const conv = store.getConversation(req.params.id);
  if (!conv) return res.status(404).json({ error: 'Conversación no encontrada' });
  harness.sendUserMessage(conv.id, req.body || {}).catch((err) => {
    console.error('[messages]', err);
    harness.reportFailure(conv.id, err);
  });
  res.json({ accepted: true, conversationId: conv.id });
});

app.post('/api/conversations/:id/cancel', (req, res) => {
  harness.cancelConversation(req.params.id);
  res.json({ ok: true });
});

app.post('/api/workflows/agent-turn', async (req, res) => {
  try {
    const out = await harness.runWorkflowAgentTurn(req.body);
    res.json(out);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.get('/api/swarm/:conversationId', (req, res) => {
  res.json(harness.getSwarmState(req.params.conversationId));
});

app.get('/api/approvals', (_req, res) => {
  res.json(harness.listPendingApprovals());
});

app.post('/api/approvals/:toolCallId', (req, res) => {
  const { decision } = req.body as { decision?: 'allow' | 'always' | 'deny' };
  harness.resolveApproval(req.params.toolCallId, decision || 'deny');
  res.json({ ok: true });
});

app.post('/api/questions/:questionId', (req, res) => {
  const { answers } = req.body as { answers?: Record<string, string | string[]> };
  harness.resolveQuestion(req.params.questionId, answers || {});
  res.json({ ok: true });
});

// ================= Artifacts =================
app.get('/api/artifacts/:convId/:filename', (req, res) => {
  const safeFile = path.basename(req.params.filename);
  const filePath = path.join(store.getArtifactDir(req.params.convId), safeFile);
  if (!fs.existsSync(filePath)) return res.status(404).send('Artifact not found');
  isolateDocument(res, filePath);
  res.sendFile(filePath, { dotfiles: 'allow' });
});

// ================= Subagents & Background Tasks =================
app.get('/api/subagents', (req, res) => {
  const parentId = req.query.parentId ? String(req.query.parentId) : undefined;
  res.json(store.listSubagents(parentId));
});

app.get('/api/tasks', (req, res) => {
  const convId = req.query.conversationId ? String(req.query.conversationId) : undefined;
  res.json(store.listTasks(convId));
});

app.post('/api/tasks/:id/kill', (req, res) => {
  res.json({ killed: harness.killTask(req.params.id) });
});

// ================= Interactive Terminals (PTY) =================
app.get('/api/terminals', (_req, res) => {
  res.json(terminalManager.list());
});

app.post('/api/terminals', (req, res) => {
  const { projectId, cwd, title } = req.body as { projectId?: string; cwd?: string; title?: string };
  const project = store.getProject(projectId);
  const session = terminalManager.create(cwd || project?.path, title);
  res.json({ id: session.id, cwd: session.cwd, title: session.title });
});

app.delete('/api/terminals/:id', (req, res) => {
  terminalManager.kill(req.params.id);
  res.json({ ok: true });
});

// ================= Customizations =================
app.get('/api/customizations', (req, res) => {
  const projectId = req.query.projectId ? String(req.query.projectId) : undefined;
  const project = store.getProject(projectId) || store.getProjects()[0];
  res.json({
    skills: discoverSkills(project?.path),
    rules: discoverRules(project?.path),
    hooks: discoverHooks(project?.path),
    mcpServers: mcpManager.listServers(),
    customThemes: store.listCustomThemes(),
  });
});

app.post('/api/customizations/skills', (req, res) => {
  const { name, description, body } = req.body as { name?: string; description?: string; body?: string };
  if (!name || !description) return res.status(400).json({ error: 'Nombre y descripción son obligatorios' });
  res.json(createUserSkill(name, description, body || ''));
});

app.post('/api/customizations/rules', (req, res) => {
  const { filename, content, projectId } = req.body as { filename?: string; content?: string; projectId?: string };
  if (!filename || typeof content !== 'string') return res.status(400).json({ error: 'Parámetros inválidos' });
  const project = store.getProject(projectId);
  res.json(createUserRule(filename, content, project?.path));
});

app.post('/api/customizations/themes', (req, res) => {
  const theme = req.body as CustomThemePlugin;
  if (!theme?.id || !theme?.label) return res.status(400).json({ error: 'Tema inválido' });
  store.saveCustomTheme(theme);
  res.json(theme);
});

app.post('/api/mcp/servers', async (req, res) => {
  const srv = await mcpManager.upsertServer(req.body);
  res.json(srv);
});

app.post('/api/mcp/servers/:name/reconnect', async (req, res) => {
  const srv = await mcpManager.connectServer(req.params.name);
  if (!srv) return res.status(404).json({ error: 'Servidor no encontrado' });
  res.json(srv);
});

app.delete('/api/mcp/servers/:name', async (req, res) => {
  res.json({ deleted: await mcpManager.removeServer(req.params.name) });
});

app.post('/api/mcp/servers/:name/call', async (req, res) => {
  try {
    const { toolName, arguments: args } = req.body as { toolName: string; arguments?: Record<string, unknown> };
    const result = await mcpManager.callTool(req.params.name, toolName, args || {});
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.get('/api/mcp/servers/:name/resource', async (req, res) => {
  try {
    const uri = String(req.query.uri || '');
    const result = await mcpManager.readResource(req.params.name, uri);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// ================= Automations =================
app.get('/api/search-account', (_req, res) => {
  res.json({ connected: searchAccountConnected() });
});

app.post('/api/search-account', async (_req, res) => {
  try {
    await connectSearchAccount();
    res.json({ connected: true });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.delete('/api/search-account', async (_req, res) => {
  await disconnectSearchAccount();
  res.json({ connected: false });
});

app.get('/api/automations', (_req, res) => {
  res.json(store.listAutomations());
});

app.post('/api/automations', (req, res) => {
  const body = req.body as Partial<AutomationConfig>;
  const auto: AutomationConfig = {
    id: body.id || crypto.randomUUID().slice(0, 10),
    displayName: body.displayName || 'Automatización sin título',
    description: body.description || '',
    cron: body.cron || '0 9 * * *',
    timezone: body.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Madrid',
    prompt: body.prompt || '',
    projectId: body.projectId ?? store.getProjects()[0]?.id ?? null,
    model: body.model,
    reuseConversation: Boolean(body.reuseConversation),
    enabled: Boolean(body.enabled),
    runs: body.runs || [],
  };
  store.upsertAutomation(auto);
  automationScheduler.syncAll();
  const fresh = store.listAutomations().find((a) => a.id === auto.id) || auto;
  broadcastEvent({ type: 'automation:updated', payload: fresh });
  res.json(fresh);
});

app.post('/api/automations/:id/run', async (req, res) => {
  void automationScheduler.triggerNow(req.params.id);
  res.json({ started: true });
});

app.delete('/api/automations/:id', (req, res) => {
  const deleted = store.deleteAutomation(req.params.id);
  automationScheduler.syncAll();
  res.json({ deleted });
});

// ================= Serve Built Web UI =================
if (fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  app.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/ws/')) return next();
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
}

const BIND_HOST = REMOTE_ACCESS ? '0.0.0.0' : '127.0.0.1';
server.listen(PORT, BIND_HOST, () => {
  security.persistToken();
  phone.start(() => http.createServer(app).on('upgrade', onUpgrade));
  console.log(`[thyratron] Server running at http://${BIND_HOST}:${PORT}`);
  // The desktop shell signs in by itself; print the link only when run from a terminal.
  if (process.stdout.isTTY || process.env.ELECTRON_DEV === '1' || process.argv.includes('--hub')) {
    const uiPort = process.env.ELECTRON_DEV === '1' ? 5173 : PORT;
    console.log(`[thyratron] Abre en tu navegador: http://127.0.0.1:${uiPort}${security.loginPath()}`);
  }
});

process.on('SIGINT', () => {
  void browserManager.close();
  automationScheduler.stopAll();
  terminalManager.killAll();
  phone.stop();
  process.exit(0);
});
process.on('SIGTERM', () => {
  void browserManager.close();
  automationScheduler.stopAll();
  terminalManager.killAll();
  phone.stop();
  process.exit(0);
});

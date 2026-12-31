import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { exec } from 'node:child_process';
import yaml from 'js-yaml';
import { BUILTIN_SKILLS_DIR } from './builtinSkills.ts';
import type { HookDefinition, RuleDefinition, SkillDefinition } from './types.ts';

const GLOBAL_LOCAL_DIR = path.join(os.homedir(), '.thyratron');
const GLOBAL_GEMINI_DIR = path.join(os.homedir(), '.gemini', 'config');

function parseSkillFile(
  filePath: string,
  scope: SkillDefinition['scope'],
  pluginName?: string,
): SkillDefinition | null {
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const fmMatch = raw.match(/^---\s*\n([\s\S]*?)\n---/);
    let name = path.basename(path.dirname(filePath));
    let description = '';
    if (fmMatch) {
      const parsed = yaml.load(fmMatch[1]) as Record<string, unknown> | undefined;
      if (parsed && typeof parsed === 'object') {
        if (typeof parsed.name === 'string' && parsed.name.trim()) name = parsed.name.trim();
        if (typeof parsed.description === 'string') description = parsed.description.trim();
      }
    }
    return {
      id: `${scope}:${pluginName || 'root'}:${name}`,
      name,
      description: description || `Skill en ${path.basename(path.dirname(filePath))}`,
      path: filePath,
      scope,
      pluginName,
    };
  } catch {
    return null;
  }
}

function scanSkillsDir(
  dir: string,
  scope: SkillDefinition['scope'],
  pluginName?: string,
): SkillDefinition[] {
  const out: SkillDefinition[] = [];
  if (!fs.existsSync(dir)) return out;
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const skillFile = path.join(dir, entry.name, 'SKILL.md');
      if (fs.existsSync(skillFile)) {
        const parsed = parseSkillFile(skillFile, scope, pluginName);
        if (parsed) out.push(parsed);
      }
    }
  } catch {}
  return out;
}

export function discoverSkills(workspacePath?: string): SkillDefinition[] {
  const byName = new Map<string, SkillDefinition>();
  const addAll = (list: SkillDefinition[]) => {
    for (const s of list) {
      if (!byName.has(s.name)) byName.set(s.name, s);
    }
  };

  if (workspacePath) {
    addAll(scanSkillsDir(path.join(workspacePath, '.agents', 'skills'), 'workspace'));
    addAll(scanSkillsDir(path.join(workspacePath, '.agent', 'skills'), 'workspace'));
  }

  addAll(scanSkillsDir(path.join(GLOBAL_LOCAL_DIR, 'skills'), 'global'));
  const localPluginsDir = path.join(GLOBAL_LOCAL_DIR, 'plugins');
  if (fs.existsSync(localPluginsDir)) {
    for (const entry of fs.readdirSync(localPluginsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      addAll(scanSkillsDir(path.join(localPluginsDir, entry.name, 'skills'), 'plugin', entry.name));
    }
  }

  // A skill with the same name in the project or in the user's folder replaces the built-in one.
  addAll(scanSkillsDir(BUILTIN_SKILLS_DIR, 'builtin'));

  addAll(scanSkillsDir(path.join(GLOBAL_GEMINI_DIR, 'skills'), 'global'));
  const geminiPluginsDir = path.join(GLOBAL_GEMINI_DIR, 'plugins');
  if (fs.existsSync(geminiPluginsDir)) {
    try {
      for (const entry of fs.readdirSync(geminiPluginsDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        addAll(scanSkillsDir(path.join(geminiPluginsDir, entry.name, 'skills'), 'plugin', entry.name));
      }
    } catch {}
  }

  return Array.from(byName.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export function discoverRules(workspacePath?: string): RuleDefinition[] {
  const seen = new Set<string>();
  const rules: RuleDefinition[] = [];

  const tryAddRule = (filePath: string, scope: RuleDefinition['scope']) => {
    const resolved = path.resolve(filePath);
    if (seen.has(resolved) || !fs.existsSync(resolved)) return;
    try {
      const content = fs.readFileSync(resolved, 'utf-8').slice(0, 24_000);
      seen.add(resolved);
      rules.push({
        id: resolved,
        name: path.basename(resolved),
        path: resolved,
        scope,
        alwaysOn: true,
        content,
      });
    } catch {}
  };

  if (workspacePath) {
    tryAddRule(path.join(workspacePath, 'AGENTS.md'), 'workspace');
    tryAddRule(path.join(workspacePath, 'GEMINI.md'), 'workspace');
    const rulesDir = path.join(workspacePath, '.agents', 'rules');
    if (fs.existsSync(rulesDir)) {
      for (const file of fs.readdirSync(rulesDir)) {
        if (file.endsWith('.md')) tryAddRule(path.join(rulesDir, file), 'workspace');
      }
    }
  }

  tryAddRule(path.join(GLOBAL_LOCAL_DIR, 'AGENTS.md'), 'global');
  tryAddRule(path.join(GLOBAL_LOCAL_DIR, 'GEMINI.md'), 'global');
  return rules;
}

export function discoverHooks(workspacePath?: string): HookDefinition[] {
  const out: HookDefinition[] = [];
  const candidates = [
    workspacePath ? path.join(workspacePath, '.agents', 'hooks.json') : null,
    path.join(GLOBAL_LOCAL_DIR, 'hooks.json'),
  ].filter(Boolean) as string[];

  for (const filePath of candidates) {
    if (!fs.existsSync(filePath)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as Record<string, Record<string, unknown>>;
      for (const [name, spec] of Object.entries(parsed)) {
        if (!spec || typeof spec !== 'object') continue;
        const events = ['SessionStart', 'PreToolUse', 'PostToolUse', 'PreInvocation', 'PostInvocation', 'Stop'].filter(
          (ev) => Array.isArray(spec[ev]),
        );
        out.push({
          name,
          enabled: spec.enabled !== false,
          sourcePath: filePath,
          events,
          raw: spec,
        });
      }
    } catch {}
  }
  return out;
}

export interface PreToolHookOutcome {
  decision: 'allow' | 'deny' | 'ask' | 'force_ask';
  reason?: string;
  overwrite?: Record<string, unknown>;
}

function runHookCommand(
  command: string,
  cwd: string,
  payload: unknown,
  timeoutSec = 15,
): Promise<Record<string, unknown> | null> {
  return new Promise((resolve) => {
    const child = exec(command, { cwd, timeout: timeoutSec * 1000 }, (err, stdout) => {
      if (err) {
        resolve(null);
        return;
      }
      try {
        resolve(JSON.parse(stdout.trim()) as Record<string, unknown>);
      } catch {
        resolve(null);
      }
    });
    child.stdin?.write(JSON.stringify(payload));
    child.stdin?.end();
  });
}

export async function runPreToolHooks(params: {
  workspacePath?: string;
  conversationId: string;
  toolName: string;
  args: Record<string, unknown>;
}): Promise<PreToolHookOutcome> {
  const hooks = discoverHooks(params.workspacePath).filter((h) => h.enabled);
  let decision: PreToolHookOutcome['decision'] = 'allow';
  let reason: string | undefined;
  let overwrite: Record<string, unknown> | undefined;

  for (const h of hooks) {
    const groups = h.raw.PreToolUse as Array<{ matcher?: string; hooks?: Array<{ command: string; timeout?: number }> }> | undefined;
    if (!Array.isArray(groups)) continue;
    for (const group of groups) {
      const matcher = group.matcher || '*';
      const matches = matcher === '*' || matcher === '' || new RegExp(`^(${matcher})$`).test(params.toolName);
      if (!matches || !Array.isArray(group.hooks)) continue;
      for (const handler of group.hooks) {
        if (!handler.command) continue;
        const res = await runHookCommand(
          handler.command,
          path.dirname(h.sourcePath),
          {
            conversationId: params.conversationId,
            hookEventName: 'PreToolUse',
            cwd: params.workspacePath || process.cwd(),
            toolCall: { name: params.toolName, args: params.args },
          },
          handler.timeout ?? 15,
        );
        if (!res) continue;
        if (res.overwrite && typeof res.overwrite === 'object') {
          overwrite = { ...(overwrite || {}), ...(res.overwrite as Record<string, unknown>) };
        }
        if (res.decision === 'deny' || res.decision === 'ask' || res.decision === 'force_ask') {
          decision = res.decision;
          if (typeof res.reason === 'string') reason = res.reason;
          if (decision === 'deny') return { decision, reason, overwrite };
        }
      }
    }
  }

  return { decision, reason, overwrite };
}

export async function runPostToolHooks(params: {
  workspacePath?: string;
  conversationId: string;
  toolName: string;
  args: Record<string, unknown>;
  error?: string;
}): Promise<{ overwriteResult?: string }> {
  const hooks = discoverHooks(params.workspacePath).filter((h) => h.enabled);
  let overwriteResult: string | undefined;

  for (const h of hooks) {
    const groups = h.raw.PostToolUse as Array<{ matcher?: string; hooks?: Array<{ command: string; timeout?: number }> }> | undefined;
    if (!Array.isArray(groups)) continue;
    for (const group of groups) {
      const matcher = group.matcher || '*';
      const matches = matcher === '*' || matcher === '' || new RegExp(`^(${matcher})$`).test(params.toolName);
      if (!matches || !Array.isArray(group.hooks)) continue;
      for (const handler of group.hooks) {
        if (!handler.command) continue;
        const res = await runHookCommand(
          handler.command,
          path.dirname(h.sourcePath),
          {
            conversationId: params.conversationId,
            hookEventName: 'PostToolUse',
            cwd: params.workspacePath || process.cwd(),
            toolCall: { name: params.toolName, args: params.args },
            ...(params.error ? { error: params.error } : {}),
          },
          handler.timeout ?? 15,
        );
        if (res && typeof res.overwriteResult === 'string') {
          overwriteResult = res.overwriteResult;
        }
      }
    }
  }
  return { overwriteResult };
}

export async function runLifecycleEventHooks(params: {
  event: 'SessionStart' | 'PreInvocation' | 'PostInvocation' | 'Stop';
  workspacePath?: string;
  conversationId: string;
  extra?: Record<string, unknown>;
}): Promise<{
  injectedMessages: string[];
  terminationBehavior?: string;
  stopDecision?: 'continue' | 'stop';
  stopReason?: string;
}> {
  const hooks = discoverHooks(params.workspacePath).filter((h) => h.enabled);
  const injectedMessages: string[] = [];
  let terminationBehavior: string | undefined;
  let stopDecision: 'continue' | 'stop' | undefined;
  let stopReason: string | undefined;

  for (const h of hooks) {
    const handlers = h.raw[params.event] as Array<{ command: string; timeout?: number }> | undefined;
    if (!Array.isArray(handlers)) continue;
    for (const handler of handlers) {
      if (!handler.command) continue;
      const res = await runHookCommand(
        handler.command,
        path.dirname(h.sourcePath),
        {
          conversationId: params.conversationId,
          hookEventName: params.event,
          cwd: params.workspacePath || process.cwd(),
          ...(params.extra || {}),
        },
        handler.timeout ?? 15,
      );
      if (!res) continue;
      if (Array.isArray(res.injectSteps)) {
        for (const step of res.injectSteps as Array<Record<string, unknown>>) {
          const sys = step.systemMessage as { systemMessage?: string } | undefined;
          if (sys?.systemMessage) injectedMessages.push(sys.systemMessage);
          else if (typeof step.userMessage === 'string') injectedMessages.push(step.userMessage);
        }
      }
      if (typeof res.terminationBehavior === 'string' && res.terminationBehavior) {
        terminationBehavior = res.terminationBehavior;
      }
      if (params.event === 'Stop' && res.decision === 'continue') {
        stopDecision = 'continue';
        if (typeof res.reason === 'string') stopReason = res.reason;
      }
    }
  }

  return { injectedMessages, terminationBehavior, stopDecision, stopReason };
}

export function createUserSkill(name: string, description: string, body: string): SkillDefinition {
  const slug = name.toLowerCase().replace(/[^a-z0-9-_]+/g, '-').replace(/^-|-$/g, '') || 'custom-skill';
  const dir = path.join(GLOBAL_LOCAL_DIR, 'skills', slug);
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, 'SKILL.md');
  const content = `---\nname: ${slug}\ndescription: ${JSON.stringify(description)}\n---\n\n${body}\n`;
  fs.writeFileSync(filePath, content, 'utf-8');
  return {
    id: `global:root:${slug}`,
    name: slug,
    description,
    path: filePath,
    scope: 'global',
    content,
  };
}

export function createUserRule(filename: string, content: string, workspacePath?: string): RuleDefinition {
  const safeName = filename.endsWith('.md') ? filename : `${filename}.md`;
  const target = workspacePath
    ? path.join(workspacePath, '.agents', 'rules', safeName)
    : path.join(GLOBAL_LOCAL_DIR, safeName);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, 'utf-8');
  return {
    id: path.resolve(target),
    name: safeName,
    path: path.resolve(target),
    scope: workspacePath ? 'workspace' : 'global',
    alwaysOn: true,
    content,
  };
}

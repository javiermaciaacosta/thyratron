import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { issueWorkflowToken, revokeWorkflowToken } from './security.ts';

/**
 * Python runtime prelude providing the Dynamic Workflow primitives:
 * `agent()`, `parallel()`, `pipeline()`, `phase()`, `log()`, `with_budget()`, `tokens_used()`.
 * Communicates with the local server's `/api/workflows/agent-turn` endpoint.
 */
const WORKFLOW_PRELUDE = `
import asyncio, json, os, sys, time, urllib.request

_SERVER_URL = os.environ["AGY_WORKFLOW_SERVER"]
_AUTH_TOKEN = os.environ.pop("AGY_WORKFLOW_TOKEN", "")
_PARENT_CONV_ID = os.environ["AGY_PARENT_CONV_ID"]
_DEFAULT_MODEL = os.environ.get("AGY_WORKFLOW_MODEL", "")
_LOGS = []
_CURRENT_PHASE = "Default"
_TOKENS = {"input_tokens": 0, "output_tokens": 0, "total_tokens": 0}
_AGENT_COUNT = 0

class BudgetExceeded(Exception):
    pass

class WorkflowError(Exception):
    pass

def log(*a):
    msg = " ".join(str(x) for x in a)
    _LOGS.append(f"[{_CURRENT_PHASE}] {msg}")
    print(f"[workflow:{_CURRENT_PHASE}] {msg}", flush=True)

def phase(name):
    global _CURRENT_PHASE
    _CURRENT_PHASE = str(name)
    log(f"--- Phase: {_CURRENT_PHASE} ---")

def tokens_used(scope=None):
    return dict(_TOKENS)

def _post_turn(payload):
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        f"{_SERVER_URL}/api/workflows/agent-turn",
        data=data,
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {_AUTH_TOKEN}"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=300) as resp:
        return json.loads(resp.read().decode("utf-8"))

class _AgentHandle:
    def __init__(self, prompt=None, schema=None, role=None, type_name="self", workspace="inherit", model=None):
        self.prompt = prompt
        self.schema = schema
        self.role = role or (prompt.splitlines()[0][:40] if prompt else "Workflow Agent")
        self.type_name = type_name
        self.workspace = workspace
        self.model = model or _DEFAULT_MODEL
        self.conversation_id = None
        self._ran = False
        self._result = None

    async def _run_turn(self, prompt_text, schema=None):
        global _AGENT_COUNT
        if self.conversation_id is None:
            _AGENT_COUNT += 1
        res = await asyncio.to_thread(_post_turn, {
            "parentConversationId": _PARENT_CONV_ID,
            "conversationId": self.conversation_id,
            "role": self.role,
            "typeName": self.type_name,
            "model": self.model,
            "prompt": prompt_text,
            "schema": schema if schema is not None else self.schema,
        })
        if res.get("error"):
            raise WorkflowError(res["error"])
        self.conversation_id = res.get("conversationId")
        u = res.get("usage") or {}
        _TOKENS["input_tokens"] += int(u.get("promptTokens", 0))
        _TOKENS["output_tokens"] += int(u.get("completionTokens", 0))
        _TOKENS["total_tokens"] += int(u.get("totalTokens", 0))
        return res.get("result")

    def __await__(self):
        async def _once():
            if not self._ran:
                self._ran = True
                self._result = await self._run_turn(self.prompt or "", self.schema)
            return self._result
        return _once().__await__()

    def __call__(self, prompt_text, schema=None):
        full = f"{self.prompt}\\n\\n{prompt_text}" if (self.prompt and self.conversation_id is None) else prompt_text
        return self._run_turn(full, schema)

def agent(prompt=None, schema=None, role=None, type_name="self", workspace="inherit", model=None):
    return _AgentHandle(prompt=prompt, schema=schema, role=role, type_name=type_name, workspace=workspace, model=model)

async def parallel(items, fn):
    coros = [fn(item) for item in items]
    return list(await asyncio.gather(*coros))

async def pipeline(items, fn):
    out = []
    for item in items:
        out.append(await fn(item))
    return out

async def with_budget(target, max_tokens=None, max_agents=None, max_seconds=None, *, timeout=None):
    limit_sec = max_seconds if max_seconds is not None else timeout
    coro = target(None) if callable(target) else target
    try:
        res = await asyncio.wait_for(coro, timeout=limit_sec) if limit_sec else await coro
    except asyncio.TimeoutError:
        raise BudgetExceeded(f"Timeout exceeded ({limit_sec}s)")
    if max_tokens and _TOKENS["total_tokens"] > max_tokens:
        raise BudgetExceeded(f"Token budget exceeded ({_TOKENS['total_tokens']} > {max_tokens})")
    if max_agents and _AGENT_COUNT > max_agents:
        raise BudgetExceeded(f"Agent budget exceeded ({_AGENT_COUNT} > {max_agents})")
    return res
`;

export async function executePythonWorkflow(opts: {
  script: string;
  cwd: string;
  serverUrl: string;
  parentConversationId: string;
  defaultModel: string;
  args?: Record<string, unknown>;
  signal?: AbortSignal;
}): Promise<{ output: string; logs: string; ok: boolean }> {
  const indented = opts.script
    .split('\n')
    .map((line) => `    ${line}`)
    .join('\n');

  const fullCode = `${WORKFLOW_PRELUDE}
CONVERSATION_ID = ${JSON.stringify(opts.parentConversationId)}
WORKSPACES = (${JSON.stringify(opts.cwd)},)
args = json.loads(${JSON.stringify(JSON.stringify(opts.args || {}))})

async def __agy_workflow_main__():
${indented}

try:
    _ret = asyncio.run(__agy_workflow_main__())
    if _ret is not None:
        print(repr(_ret))
except Exception as _e:
    import traceback
    traceback.print_exc()
    sys.exit(1)
`;

  const scriptPath = path.join(os.tmpdir(), `agy-wf-${crypto.randomBytes(6).toString('hex')}.py`);
  fs.writeFileSync(scriptPath, fullCode, 'utf-8');

  const authToken = issueWorkflowToken();

  return new Promise((resolve) => {
    const proc = spawn('python3', ['-u', scriptPath], {
      cwd: opts.cwd,
      env: {
        ...process.env,
        AGY_WORKFLOW_SERVER: opts.serverUrl,
        AGY_WORKFLOW_TOKEN: authToken,
        AGY_PARENT_CONV_ID: opts.parentConversationId,
        AGY_WORKFLOW_MODEL: opts.defaultModel,
      },
    });

    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (d: Buffer) => {
      stdout += d.toString('utf-8');
    });
    proc.stderr.on('data', (d: Buffer) => {
      stderr += d.toString('utf-8');
    });

    const cleanup = () => {
      revokeWorkflowToken(authToken);
      try {
        if (fs.existsSync(scriptPath)) fs.unlinkSync(scriptPath);
      } catch {}
    };

    opts.signal?.addEventListener(
      'abort',
      () => {
        try {
          proc.kill('SIGTERM');
        } catch {}
      },
      { once: true },
    );

    proc.on('close', (code) => {
      cleanup();
      const combined = [stdout.trim(), stderr.trim()].filter(Boolean).join('\n--- stderr ---\n');
      resolve({
        ok: code === 0,
        output: combined || '(workflow finalizado sin salida)',
        logs: stdout,
      });
    });

    proc.on('error', (err) => {
      cleanup();
      resolve({ ok: false, output: err.message, logs: '' });
    });
  });
}

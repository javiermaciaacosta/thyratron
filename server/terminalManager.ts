import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';

export interface TerminalSession {
  id: string;
  cwd: string;
  title: string;
  process: ChildProcessWithoutNullStreams;
  history: string;
  listeners: Set<(data: string) => void>;
  exitListeners: Set<(code: number | null) => void>;
}

/**
 * Portable macOS/Linux real PTY bridge using Python's built-in `pty` module.
 * Supports true interactive shells (zsh/bash), ANSI colors, Ctrl+C, and dynamic TIOCSWINSZ resizing
 * without needing C++ node-gyp compilation.
 */
const PYTHON_PTY_BRIDGE = `
import os, pty, select, signal, struct, sys, termios, fcntl, json

cwd = sys.argv[1]
shell = os.environ.get("SHELL", "/bin/zsh")
os.chdir(cwd)

pid, fd = pty.fork()
if pid == 0:
    os.environ["TERM"] = "xterm-256color"
    os.environ["COLORTERM"] = "truecolor"
    os.execvpe(shell, [shell, "-i"], os.environ)

def set_winsize(rows, cols):
    try:
        fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
        os.kill(pid, signal.SIGWINCH)
    except Exception:
        pass

set_winsize(30, 110)

stdin_fd = sys.stdin.fileno()
stdout_fd = sys.stdout.fileno()
ctrl_prefix = b"\\x1dRESIZE:"

try:
    while True:
        r, _, _ = select.select([fd, stdin_fd], [], [], 0.1)
        if fd in r:
            try:
                data = os.read(fd, 4096)
                if not data:
                    break
                os.write(stdout_fd, data)
            except OSError:
                break
        if stdin_fd in r:
            data = os.read(stdin_fd, 4096)
            if not data:
                break
            if ctrl_prefix in data:
                parts = data.split(ctrl_prefix)
                if parts[0]:
                    os.write(fd, parts[0])
                for seg in parts[1:]:
                    nl = seg.find(b"\\n")
                    if nl != -1:
                        spec = seg[:nl].decode("utf-8", "ignore")
                        rest = seg[nl+1:]
                        try:
                            cols, rows = spec.split("x")
                            set_winsize(int(rows), int(cols))
                        except Exception:
                            pass
                        if rest:
                            os.write(fd, rest)
            else:
                os.write(fd, data)
except KeyboardInterrupt:
    pass
finally:
    try:
        os.kill(pid, signal.SIGTERM)
    except Exception:
        pass
`;

export class TerminalManager {
  private sessions = new Map<string, TerminalSession>();

  public create(cwd?: string, title?: string): TerminalSession {
    const resolvedCwd = cwd && fs.existsSync(cwd) ? cwd : os.homedir();
    const id = crypto.randomUUID();
    const proc = spawn('python3', ['-u', '-c', PYTHON_PTY_BRIDGE, resolvedCwd], {
      cwd: resolvedCwd,
      env: {
        ...process.env,
        TERM: 'xterm-256color',
      },
    });

    const session: TerminalSession = {
      id,
      cwd: resolvedCwd,
      title: title || `Terminal (${resolvedCwd.split('/').pop() || '~'})`,
      process: proc,
      history: '',
      listeners: new Set(),
      exitListeners: new Set(),
    };

    const handleData = (chunk: Buffer) => {
      const str = chunk.toString('utf-8');
      session.history = (session.history + str).slice(-40_000);
      for (const cb of session.listeners) cb(str);
    };

    proc.stdout.on('data', handleData);
    proc.stderr.on('data', handleData);
    proc.on('exit', (code) => {
      for (const cb of session.exitListeners) cb(code);
      this.sessions.delete(id);
    });

    this.sessions.set(id, session);
    return session;
  }

  public get(id: string): TerminalSession | undefined {
    return this.sessions.get(id);
  }

  public list() {
    return Array.from(this.sessions.values()).map((s) => ({
      id: s.id,
      cwd: s.cwd,
      title: s.title,
    }));
  }

  public write(id: string, data: string) {
    const session = this.sessions.get(id);
    if (!session) return;
    session.process.stdin.write(data);
  }

  public resize(id: string, cols: number, rows: number) {
    const session = this.sessions.get(id);
    if (!session) return;
    const safeCols = Math.max(20, Math.min(300, Math.floor(cols)));
    const safeRows = Math.max(5, Math.min(120, Math.floor(rows)));
    session.process.stdin.write(`\x1dRESIZE:${safeCols}x${safeRows}\n`);
  }

  public kill(id: string) {
    const session = this.sessions.get(id);
    if (!session) return;
    try {
      session.process.kill('SIGTERM');
    } catch {}
    this.sessions.delete(id);
  }

  public killAll() {
    for (const id of this.sessions.keys()) {
      this.kill(id);
    }
  }
}

export const terminalManager = new TerminalManager();

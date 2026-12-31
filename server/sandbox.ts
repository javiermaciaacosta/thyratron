import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { SEARCH_ACCOUNT_FILE, authTokenFile, DATA_ROOT, LEGACY_DATA_ROOT, MCP_CONFIG_FILE, PHONE_FILE, realPathLoose, SETTINGS_FILE } from './paths.ts';

const SANDBOX_EXEC_BIN = '/usr/bin/sandbox-exec';

export function isMacSandboxAvailable(): boolean {
  return process.platform === 'darwin' && fs.existsSync(SANDBOX_EXEC_BIN);
}

function escapeSbPath(p: string): string {
  // Seatbelt matches real paths (e.g. /var is /private/var on macOS).
  return realPathLoose(p).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/**
 * Generates a macOS Seatbelt (.sb) sandbox profile that allows reading system libraries/tools
 * while restricting filesystem writes strictly to the active workspace, artifacts dir, and temp dirs.
 * Optionally blocks outbound network when internetAccess === 'deny'.
 */
export function createSeatbeltProfile(opts: {
  workspacePath: string;
  artifactsDir: string;
  allowNetwork: boolean;
}): string {
  const ws = escapeSbPath(opts.workspacePath);
  const art = escapeSbPath(opts.artifactsDir);
  const tmpDir = escapeSbPath(os.tmpdir());
  const homeCache = escapeSbPath(path.join(os.homedir(), '.cache'));
  const npmCache = escapeSbPath(path.join(os.homedir(), '.npm'));

  const networkRule = opts.allowNetwork
    ? '(allow network*)'
    : '(allow network* (local ip "localhost:*"))\n(deny network-outbound (remote ip "*:*"))';

  // Commands run by the agent must not read API keys or the token that controls this app.
  const port = Number(process.env.THYRATRON_PORT || 5480);
  const secretRules = [
    SETTINGS_FILE,
    MCP_CONFIG_FILE,
    authTokenFile(port),
    SEARCH_ACCOUNT_FILE,
    PHONE_FILE,
    ...['browser-profile', 'runtime', 'runtime-next', 'runtime-prev'].map((d) => path.join(DATA_ROOT, d)),
    ...['settings.json', 'mcp_config.json', 'browser-profile'].map((d) => path.join(LEGACY_DATA_ROOT, d)),
  ]
    .map((p) => `  (subpath "${escapeSbPath(p)}")`)
    .join('\n');

  const profile = `(version 1)
(allow default)
(deny file-write*)
(allow file-write*
  (subpath "${ws}")
  (subpath "${art}")
  (subpath "/tmp")
  (subpath "/private/tmp")
  (subpath "/private/var/tmp")
  (subpath "${tmpDir}")
  (subpath "${homeCache}")
  (subpath "${npmCache}")
  (literal "/dev/null")
  (literal "/dev/tty")
  (regex #"^/dev/fd/")
)
(deny file-read* file-write*
${secretRules}
)
${networkRule}
`;

  const filePath = path.join(os.tmpdir(), `agy-sb-${crypto.randomBytes(6).toString('hex')}.sb`);
  fs.writeFileSync(filePath, profile, 'utf-8');
  return filePath;
}

export function buildSandboxedSpawnArgs(opts: {
  command: string;
  workspacePath: string;
  artifactsDir: string;
  sandboxEnabled: boolean;
  allowNetwork: boolean;
}): { bin: string; args: string[]; cleanup: () => void } {
  if (!opts.sandboxEnabled || !isMacSandboxAvailable()) {
    return {
      bin: '/bin/zsh',
      args: ['-c', opts.command],
      cleanup: () => {},
    };
  }

  const profilePath = createSeatbeltProfile({
    workspacePath: opts.workspacePath,
    artifactsDir: opts.artifactsDir,
    allowNetwork: opts.allowNetwork,
  });

  return {
    bin: SANDBOX_EXEC_BIN,
    args: ['-f', profilePath, '/bin/zsh', '-c', opts.command],
    cleanup: () => {
      try {
        if (fs.existsSync(profilePath)) fs.unlinkSync(profilePath);
      } catch {}
    },
  };
}

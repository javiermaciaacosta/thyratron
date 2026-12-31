import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DATA_ROOT = path.join(os.homedir(), '.thyratron');
/** Folder used under the app's previous name; it may still hold API keys. */
export const LEGACY_DATA_ROOT = path.join(os.homedir(), '.antigravity-local');
export const SETTINGS_FILE = path.join(DATA_ROOT, 'settings.json');
/** The "auth-token" prefix keeps it out of the agent's reach. */
export const SEARCH_ACCOUNT_FILE = path.join(DATA_ROOT, 'auth-token-search.json');
export const PHONE_FILE = path.join(DATA_ROOT, 'auth-token-phone.json');
export const MCP_CONFIG_FILE = path.join(DATA_ROOT, 'mcp_config.json');

export function authTokenFile(port: number): string {
  return path.join(DATA_ROOT, `auth-token-${port}`);
}

/** Resolves symlinks even when the final path does not exist yet. */
export function realPathLoose(target: string): string {
  let current = path.resolve(target);
  const pending: string[] = [];
  for (;;) {
    try {
      return path.join(fs.realpathSync(current), ...pending);
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return path.resolve(target);
      pending.unshift(path.basename(current));
      current = parent;
    }
  }
}

export function isInside(parent: string, target: string): boolean {
  const rel = path.relative(realPathLoose(parent), realPathLoose(target));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/** API keys, session tokens and the app's own downloaded code: off limits for the agent. */
export function isSensitivePath(target: string): boolean {
  // Compare case-insensitively: the default macOS filesystem is.
  const real = realPathLoose(target).toLowerCase();
  return [DATA_ROOT, LEGACY_DATA_ROOT].some((dir) => {
    const root = realPathLoose(dir).toLowerCase();
    if (path.relative(root, real).startsWith('runtime')) return true;
    if (path.dirname(real) !== root) return false;
    const name = path.basename(real);
    return name.startsWith('settings.json') || name.startsWith('mcp_config.json') || name.startsWith('auth-token');
  });
}

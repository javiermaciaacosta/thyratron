import path from 'node:path';
import { isInside } from './paths.ts';

/** Anything that lets one command line run a second command, redirect or expand variables. */
const SHELL_SYNTAX = /[;&|`$<>\\(){}\r\n]/;

/**
 * True only when a command can skip approval: it matches an allowlist entry on a word boundary,
 * is a single plain command, and (unless allowed) does not reference paths outside the workspace.
 */
export function isAutoAllowedCommand(
  command: string,
  allowlist: string[],
  workspacePath: string,
  allowOutsideWorkspace: boolean,
): boolean {
  const cmd = command.trim();
  if (!cmd || SHELL_SYNTAX.test(cmd)) return false;
  const matches = allowlist.some((entry) => {
    const allowed = entry.trim();
    return allowed !== '' && (cmd === allowed || cmd.startsWith(`${allowed} `));
  });
  if (!matches) return false;
  if (allowOutsideWorkspace) return true;

  return cmd
    .split(/\s+/)
    .slice(1)
    .every((raw) => {
      const token = raw.replace(/["']/g, '');
      if (token.includes('~')) return false;
      let candidate = token;
      if (token.startsWith('-')) {
        const eq = token.indexOf('=');
        const slash = token.indexOf('/');
        if (eq !== -1) candidate = token.slice(eq + 1);
        else if (slash !== -1) candidate = token.slice(slash);
        else return !token.includes('..');
      }
      return isInside(workspacePath, path.resolve(workspacePath, candidate));
    });
}

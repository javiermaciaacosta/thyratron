import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface FileTreeNode {
  name: string;
  path: string;
  relativePath: string;
  isDirectory: boolean;
  size?: number;
  children?: FileTreeNode[];
}

export interface GitFileChange {
  path: string;
  status: string;
  staged: boolean;
  additions: number;
  deletions: number;
}

export interface GitSummary {
  isRepo: boolean;
  branch: string;
  totalAdditions: number;
  totalDeletions: number;
  files: GitFileChange[];
}

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'dist-electron',
  '.next',
  '.venv',
  '__pycache__',
  '.DS_Store',
  'coverage',
  '.cache',
]);

export function listFileTree(rootDir: string, maxDepth = 4, currentDepth = 0, baseRoot = rootDir): FileTreeNode[] {
  if (currentDepth > maxDepth || !fs.existsSync(rootDir)) return [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const nodes: FileTreeNode[] = [];
  for (const entry of entries) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const fullPath = path.join(rootDir, entry.name);
    const relativePath = path.relative(baseRoot, fullPath);
    if (entry.isDirectory()) {
      nodes.push({
        name: entry.name,
        path: fullPath,
        relativePath,
        isDirectory: true,
        children: currentDepth < maxDepth ? listFileTree(fullPath, maxDepth, currentDepth + 1, baseRoot) : [],
      });
    } else {
      let size = 0;
      try {
        size = fs.statSync(fullPath).size;
      } catch {}
      nodes.push({
        name: entry.name,
        path: fullPath,
        relativePath,
        isDirectory: false,
        size,
      });
    }
  }

  return nodes.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

export function flattenFiles(rootDir: string, maxFiles = 600): { path: string; relativePath: string; isDirectory: boolean }[] {
  const results: { path: string; relativePath: string; isDirectory: boolean }[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 6 || results.length >= maxFiles) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (results.length >= maxFiles) break;
      if (IGNORED_DIRS.has(entry.name)) continue;
      const fullPath = path.join(dir, entry.name);
      const relativePath = path.relative(rootDir, fullPath);
      results.push({ path: fullPath, relativePath, isDirectory: entry.isDirectory() });
      if (entry.isDirectory()) walk(fullPath, depth + 1);
    }
  };
  if (fs.existsSync(rootDir)) walk(rootDir, 0);
  return results;
}

async function runGit(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', args, {
    cwd,
    maxBuffer: 10 * 1024 * 1024,
  });
  return stdout;
}

export async function getGitSummary(cwd: string): Promise<GitSummary> {
  try {
    await runGit(cwd, ['rev-parse', '--is-inside-work-tree']);
  } catch {
    return { isRepo: false, branch: '', totalAdditions: 0, totalDeletions: 0, files: [] };
  }

  let branch = 'HEAD';
  try {
    branch = (await runGit(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
  } catch {}

  const filesMap = new Map<string, GitFileChange>();

  try {
    const statusOut = await runGit(cwd, ['status', '--porcelain']);
    for (const line of statusOut.split('\n')) {
      if (!line.trim()) continue;
      const x = line[0];
      const y = line[1];
      const filePath = line.slice(3).trim().replace(/^"|"$/g, '');
      const status = x === '?' && y === '?' ? 'untracked' : x !== ' ' ? x : y;
      filesMap.set(filePath, {
        path: filePath,
        status,
        staged: x !== ' ' && x !== '?',
        additions: 0,
        deletions: 0,
      });
    }
  } catch {}

  const parseNumstat = (out: string) => {
    for (const line of out.split('\n')) {
      const parts = line.split('\t');
      if (parts.length < 3) continue;
      const add = parts[0] === '-' ? 0 : parseInt(parts[0], 10) || 0;
      const del = parts[1] === '-' ? 0 : parseInt(parts[1], 10) || 0;
      const filePath = parts[2].trim();
      const existing = filesMap.get(filePath);
      if (existing) {
        existing.additions += add;
        existing.deletions += del;
      } else {
        filesMap.set(filePath, {
          path: filePath,
          status: 'M',
          staged: false,
          additions: add,
          deletions: del,
        });
      }
    }
  };

  try {
    parseNumstat(await runGit(cwd, ['diff', '--numstat']));
  } catch {}
  try {
    parseNumstat(await runGit(cwd, ['diff', '--cached', '--numstat']));
  } catch {}

  // Count lines for untracked files
  for (const change of filesMap.values()) {
    if (change.status === 'untracked' && change.additions === 0) {
      try {
        const full = path.join(cwd, change.path);
        const stat = fs.statSync(full);
        if (stat.isFile() && stat.size < 512_000) {
          change.additions = fs.readFileSync(full, 'utf-8').split('\n').length;
        }
      } catch {}
    }
  }

  const files = Array.from(filesMap.values()).sort((a, b) => a.path.localeCompare(b.path));
  const totalAdditions = files.reduce((s, f) => s + f.additions, 0);
  const totalDeletions = files.reduce((s, f) => s + f.deletions, 0);

  return { isRepo: true, branch, totalAdditions, totalDeletions, files };
}

export async function getGitFileDiff(cwd: string, filePath: string): Promise<{
  diff: string;
  original: string;
  modified: string;
}> {
  let diff = '';
  let original = '';
  let modified = '';

  try {
    original = await runGit(cwd, ['show', `HEAD:${filePath}`]);
  } catch {
    original = '';
  }

  const fullPath = path.join(cwd, filePath);
  if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
    try {
      modified = fs.readFileSync(fullPath, 'utf-8');
    } catch {}
  }

  try {
    diff = await runGit(cwd, ['diff', 'HEAD', '--', filePath]);
  } catch {
    try {
      diff = await runGit(cwd, ['diff', '--', filePath]);
    } catch {
      diff = '';
    }
  }

  if (!diff && modified && !original) {
    const lines = modified.split('\n').map((l) => `+${l}`).join('\n');
    diff = `--- /dev/null\n+++ b/${filePath}\n@@ -0,0 +1,${modified.split('\n').length} @@\n${lines}`;
  }

  return { diff, original, modified };
}

export async function stageGitFile(cwd: string, filePath: string, unstage = false): Promise<void> {
  if (unstage) {
    await runGit(cwd, ['reset', 'HEAD', '--', filePath]);
  } else {
    await runGit(cwd, ['add', '--', filePath]);
  }
}

export async function commitGit(cwd: string, message: string): Promise<string> {
  return runGit(cwd, ['commit', '-m', message]);
}

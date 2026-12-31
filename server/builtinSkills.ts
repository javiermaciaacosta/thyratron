import fs from 'node:fs';
import path from 'node:path';
import { DATA_ROOT } from './paths.ts';

/** Filled in by scripts/build-server.mjs so the skills travel inside every app update. */
declare const __BUILTIN_SKILLS__: Record<string, string> | undefined;

export const BUILTIN_SKILLS_DIR = path.join(DATA_ROOT, 'builtin', 'skills');

function sourceFiles(): Record<string, string> {
  if (typeof __BUILTIN_SKILLS__ !== 'undefined') return __BUILTIN_SKILLS__;
  const root = path.resolve('skills');
  const files: Record<string, string> = {};
  if (!fs.existsSync(root)) return files;
  for (const entry of fs.readdirSync(root, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile() || entry.name.startsWith('.')) continue;
    const full = path.join(entry.parentPath, entry.name);
    files[path.relative(root, full)] = fs.readFileSync(full, 'utf-8');
  }
  return files;
}

/** Rewrites the bundled skills on every start, so they always match the running version. */
export function installBuiltinSkills(): void {
  try {
    fs.rmSync(BUILTIN_SKILLS_DIR, { recursive: true, force: true });
    for (const [name, content] of Object.entries(sourceFiles())) {
      const file = path.join(BUILTIN_SKILLS_DIR, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content, 'utf-8');
    }
  } catch (err) {
    console.error('[skills]', err);
  }
}

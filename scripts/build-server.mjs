import fs from 'node:fs';
import path from 'node:path';
import { buildSync } from 'esbuild';

const { version } = JSON.parse(fs.readFileSync('package.json', 'utf-8'));

const skills = {};
for (const entry of fs.readdirSync('skills', { withFileTypes: true, recursive: true })) {
  if (!entry.isFile() || entry.name.startsWith('.')) continue;
  const file = path.join(entry.parentPath, entry.name);
  skills[path.relative('skills', file)] = fs.readFileSync(file, 'utf-8');
}

buildSync({
  entryPoints: ['server/index.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  outfile: 'dist-server/server.cjs',
  external: ['playwright-core'],
  define: { __BUILTIN_SKILLS__: JSON.stringify(skills) },
  // Lets the packaged app and hot updates find playwright-core inside the app bundle.
  banner: {
    js: "if (process.env.THYRATRON_NODE_PATH) { process.env.NODE_PATH = process.env.THYRATRON_NODE_PATH; require('node:module').Module._initPaths(); }",
  },
});

const builtAt = new Date().toISOString();
const buildId = `${version}-${builtAt.replace(/\D/g, '').slice(0, 14)}`;
fs.writeFileSync('dist-server/manifest.json', JSON.stringify({ version, buildId, builtAt }, null, 2));

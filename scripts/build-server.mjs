import fs from 'node:fs';
import { buildSync } from 'esbuild';

const { version } = JSON.parse(fs.readFileSync('package.json', 'utf-8'));

buildSync({
  entryPoints: ['server/index.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  outfile: 'dist-server/server.cjs',
  external: ['playwright-core'],
  // Lets the packaged app and hot updates find playwright-core inside the app bundle.
  banner: {
    js: "if (process.env.THYRATRON_NODE_PATH) { process.env.NODE_PATH = process.env.THYRATRON_NODE_PATH; require('node:module').Module._initPaths(); }",
  },
});

const builtAt = new Date().toISOString();
const buildId = `${version}-${builtAt.replace(/\D/g, '').slice(0, 14)}`;
fs.writeFileSync('dist-server/manifest.json', JSON.stringify({ version, buildId, builtAt }, null, 2));

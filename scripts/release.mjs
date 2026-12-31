// npm run release -- 1.4.1 "Qué hay de nuevo"
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: 'inherit' });
const read = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf-8' }).trim();
const stop = (msg) => {
  console.error(msg);
  process.exit(1);
};

const [version, ...rest] = process.argv.slice(2);
const notes = rest.join(' ').trim();
if (!/^\d+\.\d+\.\d+$/.test(version || '') || !notes) stop('Uso: npm run release -- 1.4.1 "Qué hay de nuevo"');
if (read('git', 'branch', '--show-current') !== 'main') stop('Cambia a la rama main antes de publicar.');
if (read('git', 'status', '--porcelain')) stop('Hay cambios sin guardar. Haz commit antes de publicar.');

const current = JSON.parse(fs.readFileSync('package.json', 'utf-8')).version;
const value = (v) => v.split('.').reduce((n, p) => n * 1e5 + Number(p), 0);
const tags = read('git', 'tag', '--list', 'v*');
if (value(version) < value(current) || (version === current && tags.split('\n').includes(`v${version}`))) {
  stop(`La versión debe ser mayor que ${current}.`);
}

run('node', 'scripts/shell-fingerprint.mjs', '--check');
run('npm', 'run', 'typecheck');
run('npm', 'test');
if (version !== current) {
  run('npm', 'version', version, '--no-git-tag-version');
  run('git', 'commit', '-am', `Versión ${version}`);
}
run('git', 'tag', '-a', `v${version}`, '-m', notes);
run('git', 'push', '--atomic', 'origin', 'main', `v${version}`);
console.log(`\nGitHub está compilando y publicando la v${version}. Síguelo en la pestaña Actions.`);

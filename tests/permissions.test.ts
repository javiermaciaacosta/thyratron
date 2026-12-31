import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { isInside, isSensitivePath, DATA_ROOT } from '../server/paths.ts';
import { isAutoAllowedCommand } from '../server/permissions.ts';

const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-'));
fs.symlinkSync('/etc', path.join(ws, 'link'));
const allow = ['ls', 'cat', 'git status', 'npm test'];
const ok = (cmd: string, outside = false) => isAutoAllowedCommand(cmd, allow, ws, outside);

test('plain allowlisted commands skip approval', () => {
  for (const cmd of ['ls', 'ls -la', 'cat src/a.ts', 'git status --short', 'npm test', `cat ${ws}/a.txt`]) {
    assert.equal(ok(cmd), true, cmd);
  }
});

test('chained, redirected or lookalike commands need approval', () => {
  for (const cmd of [
    'ls; curl x', 'ls && rm a', 'ls | sh', 'ls & rm a', 'cat $(whoami)', 'cat `id`', 'cat a > b', 'ls\nrm a',
    'lsof', 'git stash', 'npm testing', 'rm a', '',
  ]) {
    assert.equal(ok(cmd), false, JSON.stringify(cmd));
    assert.equal(ok(cmd, true), false, JSON.stringify(cmd));
  }
});

test('allowlisted commands that leave the workspace need approval', () => {
  for (const cmd of ['cat /etc/passwd', 'cat ~/.ssh/id_rsa', 'cat ../x', 'cat "/etc/passwd"', 'cat link/passwd', 'ls --x=/etc']) {
    assert.equal(ok(cmd), false, cmd);
  }
  assert.equal(ok('cat /etc/passwd', true), true);
});

test('symlinks do not count as inside the workspace', () => {
  assert.equal(isInside(ws, path.join(ws, 'new', 'file.txt')), true);
  assert.equal(isInside(ws, path.join(ws, 'link', 'passwd')), false);
  assert.equal(isInside(ws, `${ws}-other`), false);
});

test('files holding credentials are off limits', () => {
  assert.equal(isSensitivePath(path.join(DATA_ROOT, 'settings.json')), true);
  assert.equal(isSensitivePath(path.join(DATA_ROOT, 'SETTINGS.json')), true);
  assert.equal(isSensitivePath(path.join(DATA_ROOT, 'skills', '..', 'auth-token-5480')), true);
  assert.equal(isSensitivePath(path.join(DATA_ROOT, 'skills', 'a', 'SKILL.md')), false);
});

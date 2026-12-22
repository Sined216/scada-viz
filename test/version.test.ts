// Версия модуля одна во всех местах: manifest.json — источник, npm-пакет, lock, демо-проект и CHANGELOG следуют за ним.
// Падение теста значит, что версию поднимали вручную и забыли одно из мест — поднимать только `npm run bump`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const json = (rel: string): any => JSON.parse(readFileSync(join(root, rel), 'utf8'));

test('версия модуля согласована: манифест, npm-пакет, lock, демо-проект', () => {
  const manifest = json('manifest.json');
  const pkg = json('package.json');
  const lock = json('package-lock.json');
  const demo = json('examples/demo-viz/project.json');
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/, 'версия манифеста — semver');
  assert.equal(pkg.version, manifest.version, 'package.json');
  assert.equal(lock.version, manifest.version, 'package-lock.json: корневая версия');
  assert.equal(lock.packages[''].version, manifest.version, 'package-lock.json: версия пакета ""');
  const viz = (demo.modules as { id: string; version: string }[]).find((m) => m.id === 'viz');
  assert.equal(viz?.version, manifest.version, 'демо-проект закрепляет текущую версию viz');
});

test('CHANGELOG: верхний раздел — текущая версия с записью об изменении', () => {
  const version = json('manifest.json').version as string;
  const log = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');
  const sections = log.split(/^## /m);
  assert.equal(sections[0].trim(), '# scada-viz', 'заголовок перед разделами');
  const [head, ...body] = (sections[1] ?? '').split(/\r?\n/);
  assert.equal(head.trim(), version, 'верхний раздел CHANGELOG — текущая версия');
  assert.ok(body.some((line) => /^- \S/.test(line.trim())), 'в разделе есть запись об изменении');
});

#!/usr/bin/env node
// Упаковка модуля viz в .tgz для установки в Engineering («Модули») и пакет проекта runtime.
// В архив кладутся manifest.json, client/ и schemas/ — без исходников и тестов.
// Архивы всех выпущенных версий копятся в releases/ (папка не удаляется `npm run clean`) — из неё
// собирается каталог модулей ядра (`npm run catalog -- ../scada-viz/releases` в scada).
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
const out = resolve(process.argv[2] ?? join(root, 'releases', `viz-${manifest.version}.tgz`));
const client = join(root, 'client');
if (!existsSync(client)) throw new Error('нет client/: сначала npm run build');
if (!manifest.engineering?.entry || !existsSync(join(client, manifest.engineering.entry.replace(/^client\//, '')))) {
  throw new Error(`нет точки входа клиента из манифеста: ${manifest.engineering?.entry}`);
}
const tarExe = process.platform === 'win32' && existsSync('C:\\Windows\\System32\\tar.exe')
  ? 'C:\\Windows\\System32\\tar.exe' : 'tar';
const tmp = mkdtempSync(join(tmpdir(), 'pack-viz-'));
try {
  cpSync(join(root, 'manifest.json'), join(tmp, 'manifest.json'));
  cpSync(client, join(tmp, 'client'), { recursive: true });
  if (existsSync(join(root, 'schemas'))) cpSync(join(root, 'schemas'), join(tmp, 'schemas'), { recursive: true });
  mkdirSync(dirname(out), { recursive: true });
  execFileSync(tarExe, ['-czf', out, '-C', tmp, '.']);
  console.log(`упаковано: ${out}`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

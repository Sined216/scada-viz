#!/usr/bin/env node
// Выпуск новой версии модуля viz. Каталог модулей живёт в самом репозитории:
// index.json в корне + архивы в releases/. Станция находит его по ссылке на репозиторий.
// Использование:
//   npm run release -- patch|minor|major|x.y.z --note "что изменилось" [--e2e]
//   npm run release -- --catalog-only [--dry-run]
// Шаги выпуска: bump версии (manifest, package, lock, демо-проект, CHANGELOG) → сборка, typecheck,
// юнит-тесты (и браузерные с --e2e) → упаковка в releases/ → обновление index.json репозитория →
// коммит, тег и push scada-viz.
// --catalog-only обновляет index.json по текущим архивам releases/ без выпуска новой версии.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const noteIdx = argv.indexOf('--note');
const note = noteIdx >= 0 ? (argv[noteIdx + 1] ?? '').trim() : '';
const catalogOnly = argv.includes('--catalog-only');
const dryRun = argv.includes('--dry-run');
const withE2e = argv.includes('--e2e');
const kind = argv.find((a, i) => !a.startsWith('--') && !(noteIdx >= 0 && i === noteIdx + 1));
const tarExe = process.platform === 'win32' && existsSync('C:\\Windows\\System32\\tar.exe') ? 'C:\\Windows\\System32\\tar.exe' : 'tar';

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit', ...opts });
const runNpm = (args) => run(process.platform === 'win32' ? 'cmd.exe' : 'npm', process.platform === 'win32' ? ['/d', '/s', '/c', `npm ${args.join(' ')}`] : args);
const gitOut = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const fail = (msg) => { console.error(`release: ${msg}`); process.exit(1); };

if (!catalogOnly) {
  if (!kind || !note || note.startsWith('--')) fail('использование: npm run release -- patch|minor|major|x.y.z --note "что изменилось"');
  const dirty = gitOut(['status', '--porcelain']);
  if (dirty) fail('рабочее дерево scada-viz должно быть чистым перед выпуском (есть незакоммиченные изменения)');
}

function manifestOf(file) {
  for (const name of ['./manifest.json', 'manifest.json']) {
    try { return JSON.parse(execFileSync(tarExe, ['-xzOf', file, name], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 })); } catch { /* пробуем другое имя */ }
  }
  throw new Error(`в архиве ${file} нет manifest.json в корне`);
}

/** index.json репозитория по всем архивам releases/ (ссылки на архивы относительные, от корня репозитория). */
function buildIndex() {
  const releasesDir = join(root, 'releases');
  const archives = readdirSync(releasesDir).filter((x) => x.endsWith('.tgz')).sort();
  if (!archives.length) fail('в releases/ нет архивов .tgz — сначала npm run pack');
  const meta = existsSync(join(root, 'catalog-meta.json')) ? JSON.parse(readFileSync(join(root, 'catalog-meta.json'), 'utf8')) : {};
  const modules = new Map();
  for (const f of archives) {
    const file = join(releasesDir, f);
    const m = manifestOf(file);
    const buf = readFileSync(file);
    const e = modules.get(m.id) ?? { id: m.id, name: m.name ?? m.id, description: meta[m.id]?.description ?? '', homepage: meta[m.id]?.homepage ?? '', provides: m.provides ?? [], versions: [] };
    e.versions.push({
      version: m.version,
      coreApi: m.coreApi,
      archive: `releases/${f}`,
      sha256: createHash('sha256').update(buf).digest('hex'),
      size: statSync(file).size,
      date: new Date(statSync(file).mtime).toISOString().slice(0, 10),
    });
    modules.set(m.id, e);
  }
  const list = [...modules.values()].sort((a, b) => a.id.localeCompare(b.id));
  for (const m of list) m.versions.sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }));
  const versions = list.reduce((n, m) => n + m.versions.length, 0);
  return { json: JSON.stringify({ formatVersion: 1, modules: list }, null, 2) + '\n', modules: list.length, versions };
}

function writeIndex() {
  const idx = buildIndex();
  writeFileSync(join(root, 'index.json'), idx.json);
  console.log(`[release] index.json: модулей ${idx.modules}, версий ${idx.versions}`);
  return idx;
}

let version = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')).version;
if (!catalogOnly && !dryRun) {
  run(process.execPath, ['scripts/bump.mjs', kind, '--note', note]);
  version = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')).version;
  runNpm(['run', 'build']);
  runNpm(['run', 'typecheck']);
  runNpm(['test']);
  if (withE2e) runNpm(['run', 'test:e2e']);
  run(process.execPath, ['scripts/pack.mjs']);
  writeIndex();
  const files = ['manifest.json', 'package.json', 'package-lock.json', 'CHANGELOG.md', 'examples/demo-viz/project.json', 'index.json', `releases/viz-${version}.tgz`];
  for (const f of files) if (!existsSync(join(root, f))) fail(`не найден файл выпуска: ${f}`);
  run('git', ['add', '--', ...files]);
  run('git', ['commit', '-m', `viz ${version}: ${note}`]);
  run('git', ['tag', `v${version}`]);
  const branch = gitOut(['rev-parse', '--abbrev-ref', 'HEAD']);
  run('git', ['push', 'origin', branch]);
  run('git', ['push', 'origin', `v${version}`]);
  console.log(`[release] выпущено viz ${version} (тег v${version})`);
} else {
  const indexPath = join(root, 'index.json');
  const idx = buildIndex();
  const old = existsSync(indexPath) ? readFileSync(indexPath, 'utf8') : '';
  if (old === idx.json) {
    console.log('[release] index.json уже актуален');
  } else if (dryRun) {
    console.log(`[release] dry-run: index.json изменится (модулей ${idx.modules}, версий ${idx.versions})`);
  } else {
    writeIndex();
    run('git', ['add', '--', 'index.json']);
    run('git', ['commit', '-m', `viz ${version}: index.json каталога`, '--', 'index.json']);
    const branch = gitOut(['rev-parse', '--abbrev-ref', 'HEAD']);
    run('git', ['push', 'origin', branch]);
    console.log(`[release] index.json репозитория обновлён и отправлен в origin/${branch}`);
  }
}

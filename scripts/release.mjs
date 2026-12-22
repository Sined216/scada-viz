#!/usr/bin/env node
// Выпуск новой версии модуля viz и публикация в основной каталог SCADA.
// Использование:
//   npm run release -- patch|minor|major|x.y.z --note "что изменилось" [--e2e] [--dry-run]
//   npm run release -- --catalog-only [--dry-run]
// Шаги выпуска: bump версии (manifest, package, lock, демо-проект, CHANGELOG) → сборка, typecheck,
// юнит-тесты (и браузерные с --e2e) → упаковка в releases/ → обновление раздела viz/ в публичном
// репозитории scada-catalog (архивы всех версий + viz/index.json) → коммит, тег и push scada-viz.
// --catalog-only публикует текущие архивы releases/ без выпуска новой версии.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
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
const catalogRepo = process.env.CATALOG_REPO ?? 'https://github.com/Sined216/scada-catalog.git';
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

/** Собрать viz/index.json в папке viz по всем архивам releases/ (тот же формат, что make-catalog.mjs в scada). */
function writeVizIndex(dir) {
  const meta = existsSync(join(root, 'catalog-meta.json')) ? JSON.parse(readFileSync(join(root, 'catalog-meta.json'), 'utf8')) : {};
  const modules = new Map();
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.tgz')).sort()) {
    const file = join(dir, f);
    const m = manifestOf(file);
    const buf = readFileSync(file);
    const e = modules.get(m.id) ?? { id: m.id, name: m.name ?? m.id, description: meta[m.id]?.description ?? '', homepage: meta[m.id]?.homepage ?? '', provides: m.provides ?? [], versions: [] };
    e.versions.push({
      version: m.version,
      coreApi: m.coreApi,
      archive: f,
      sha256: createHash('sha256').update(buf).digest('hex'),
      size: statSync(file).size,
      date: new Date(statSync(file).mtime).toISOString().slice(0, 10),
    });
    modules.set(m.id, e);
  }
  for (const m of modules.values()) m.versions.sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }));
  writeFileSync(join(dir, 'index.json'), JSON.stringify({ formatVersion: 1, modules: [...modules.values()] }, null, 2) + '\n');
  console.log(`[release] viz/index.json: модулей ${modules.size}, версий ${[...modules.values()].reduce((n, m) => n + m.versions.length, 0)}`);
}

function publishCatalog() {
  const releasesDir = join(root, 'releases');
  const archives = readdirSync(releasesDir).filter((x) => x.endsWith('.tgz'));
  if (!archives.length) fail('в releases/ нет архивов .tgz — сначала npm run pack');
  const tmp = mkdtempSync(join(tmpdir(), 'scada-catalog-viz-'));
  try {
    const repo = join(tmp, 'repo');
    const git = (args, cwd = repo) => execFileSync('git', args, { cwd, stdio: 'inherit' });
    git(['clone', '--depth', '1', '--branch', 'main', catalogRepo, repo], tmp);
    // Корневой указатель должен ссылаться на viz/index.json — его ведёт основной каталог SCADA.
    const rootIndex = JSON.parse(readFileSync(join(repo, 'index.json'), 'utf8'));
    const links = Array.isArray(rootIndex.catalogs) ? rootIndex.catalogs : [];
    const pointed = links.some((l) => typeof l?.url === 'string' && l.url.replace(/^\.\//, '') === 'viz/index.json');
    if (!pointed) throw new Error('в основном index.json нет ссылки на viz/index.json — добавьте её в scada (catalog/index.json) и опубликуйте');

    const vizDir = join(repo, 'viz');
    rmSync(vizDir, { recursive: true, force: true });
    mkdirSync(vizDir);
    for (const f of archives) copyFileSync(join(releasesDir, f), join(vizDir, f));
    if (existsSync(join(root, 'catalog-meta.json'))) copyFileSync(join(root, 'catalog-meta.json'), join(vizDir, 'catalog-meta.json'));
    writeVizIndex(vizDir);
    git(['add', '-A', 'viz']);
    const changes = execFileSync('git', ['status', '--porcelain'], { cwd: repo, encoding: 'utf8' }).trim();
    if (!changes) {
      console.log('[release] scada-catalog: раздел viz/ уже актуален');
      return;
    }
    if (dryRun) {
      console.log(`[release] dry-run: изменения в scada-catalog:\n${changes}`);
      return;
    }
    const version = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')).version;
    git(['commit', '-m', `viz ${version}: каталог раздела viz/`]);
    git(['push', 'origin', 'main']);
    console.log('[release] scada-catalog: раздел viz/ опубликован');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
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
  const files = ['manifest.json', 'package.json', 'package-lock.json', 'CHANGELOG.md', 'examples/demo-viz/project.json', `releases/viz-${version}.tgz`];
  for (const f of files) if (!existsSync(join(root, f))) fail(`не найден файл выпуска: ${f}`);
  run('git', ['add', '--', ...files]);
  run('git', ['commit', '-m', `viz ${version}: ${note}`]);
  run('git', ['tag', `v${version}`]);
  publishCatalog();
  const branch = gitOut(['rev-parse', '--abbrev-ref', 'HEAD']);
  run('git', ['push', 'origin', branch]);
  run('git', ['push', 'origin', `v${version}`]);
  console.log(`[release] выпущено viz ${version} (тег v${version})`);
} else {
  if (dryRun) packIfMissing();
  publishCatalog();
  if (catalogOnly) console.log(`[release] catalog-only: раздел viz/ (${version})${dryRun ? ' проверен в dry-run' : ' опубликован'}`);
}

/** В dry-run архив текущей версии может отсутствовать (упаковываем во временную папку, не трогая releases/). */
function packIfMissing() {
  version = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')).version;
  const rel = join(root, 'releases', `viz-${version}.tgz`);
  if (existsSync(rel)) return;
  fail(`нет архива releases/viz-${version}.tgz — сначала npm run pack`);
}

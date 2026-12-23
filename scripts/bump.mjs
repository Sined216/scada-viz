#!/usr/bin/env node
// Подъём версии модуля viz: каждое изменение — отдельная версия.
// Один источник версии — manifest.json; скрипт синхронизирует её с npm-пакетом (package.json,
// package-lock.json), закреплением модуля в демо-проекте (examples/demo-viz/project.json)
// и добавляет раздел в CHANGELOG.md.
// Использование: node scripts/bump.mjs patch|minor|major|x.y.z --note "что изменилось"
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const noteIdx = argv.indexOf('--note');
const note = noteIdx >= 0 ? argv[noteIdx + 1]?.trim() : '';
const kind = argv.find((a, i) => !a.startsWith('--') && i !== noteIdx + 1);

const usage = 'использование: node scripts/bump.mjs patch|minor|major|x.y.z --note "что изменилось"';
if (!kind || !note || note.startsWith('--')) {
  console.error(usage);
  process.exit(2);
}

const parse = (v) => {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v);
  if (!m) throw new Error(`не semver: ${v}`);
  return m.slice(1).map(Number);
};
const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
const old = manifest.version;
const cur = parse(old);
let next;
if (kind === 'patch') next = `${cur[0]}.${cur[1]}.${cur[2] + 1}`;
else if (kind === 'minor') next = `${cur[0]}.${cur[1] + 1}.0`;
else if (kind === 'major') next = `${cur[0] + 1}.0.0`;
else {
  if (cmp(parse(kind), cur) <= 0) throw new Error(`версия ${kind} не больше текущей ${old}`);
  next = kind;
}

/** Заменить версию в первых `limit` полях "version" JSON-файла (окончания строк файла сохраняются). */
function replaceVersion(rel, limit) {
  const path = join(root, rel);
  const text = readFileSync(path, 'utf8');
  const re = new RegExp(`("version"\\s*:\\s*")${esc(old)}(")`, 'g');
  let n = 0;
  const out = text.replace(re, (m, a, b) => (++n <= limit ? `${a}${next}${b}` : m));
  if (n < limit) throw new Error(`${rel}: не найдено ${limit} полей version со значением ${old}`);
  writeFileSync(path, out);
  return n;
}

// manifest.json и package.json: поле version одно; package-lock.json: корневая версия и версия пакета ""
// (следующие поля version — у соседних пакетов ядра ../scada/packages/*, их не трогаем).
replaceVersion('manifest.json', 1);
replaceVersion('package.json', 1);
// Соседние пакеты ядра (../scada/packages/*) имеют свою версию — снимаем до правки и сверяем после,
// чтобы подъём версии модуля не задел их и не зависел от совпадения номеров.
const neighborVersions = (lock) => Object.entries(lock.packages ?? {})
  .filter(([k, v]) => k.startsWith('../') && v && typeof v.version === 'string')
  .map(([k, v]) => `${k}@${v.version}`).join(', ');
const lockBefore = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
const lockCount = replaceVersion('package-lock.json', 2);
const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
if (lock.version !== next || lock.packages[''].version !== next) throw new Error('package-lock.json: версия не обновилась');
if (neighborVersions(lock) !== neighborVersions(lockBefore)) throw new Error('package-lock.json: затронута версия соседнего пакета ядра');

// Демо-проект закрепляет текущую версию модуля: иначе проверка проекта требует неё установленной.
const demoPath = join(root, 'examples/demo-viz/project.json');
const demoText = readFileSync(demoPath, 'utf8');
const demoRe = new RegExp(`("id"\\s*:\\s*"viz"\\s*,\\s*"version"\\s*:\\s*")${esc(old)}(")`);
if (!demoRe.test(demoText)) throw new Error(`examples/demo-viz/project.json: viz не закреплён на версии ${old}`);
writeFileSync(demoPath, demoText.replace(demoRe, `$1${next}$2`));

// CHANGELOG: новый раздел первым, сразу после заголовка.
const logPath = join(root, 'CHANGELOG.md');
const log = readFileSync(logPath, 'utf8');
const eol = log.includes('\r\n') ? '\r\n' : '\n';
if (!log.startsWith('# scada-viz')) throw new Error('CHANGELOG.md: нет заголовка «# scada-viz»');
if (new RegExp(`^## ${esc(next)}$`, 'm').test(log)) throw new Error(`CHANGELOG.md: раздел ${next} уже есть`);
const rest = log.slice(log.indexOf(eol) + eol.length).replace(new RegExp(`^(${esc(eol)})+`), '');
writeFileSync(logPath, `# scada-viz${eol}${eol}## ${next}${eol}${eol}- ${note}${eol}${eol}${rest}`);

console.log(`версия ${old} → ${next} (manifest.json, package.json, package-lock.json, демо-проект, CHANGELOG.md)`);

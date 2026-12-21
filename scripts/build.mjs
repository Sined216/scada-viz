#!/usr/bin/env node
// Сборка клиентской части модуля viz: esbuild → client (ядро и Engineering раздают эту папку).
// Write=false + fs.writeFileSync: нативный esbuild.exe не пишет в свежие папки под Windows (уровень целостности).
import { build } from 'esbuild';
import { copyFileSync, cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'client');
mkdirSync(out, { recursive: true });

for (const [entry, name] of [['operator.ts', 'operator.js'], ['engineering.ts', 'engineering.js']]) {
  const result = await build({
    entryPoints: [join(root, 'src', entry)], bundle: true, format: 'esm', target: 'es2023',
    write: false, logLevel: 'warning',
  });
  writeFileSync(join(out, name), result.outputFiles[0].text);
}
copyFileSync(join(root, 'src', 'operator.html'), join(out, 'operator.html'));
cpSync(join(root, 'src', 'locales'), join(out, 'locales'), { recursive: true });
console.log('[build] готово:', out);

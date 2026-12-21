// Демо-проект viz (examples/demo-viz) и его манифест модуля принимаются проверкой проекта ядра.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readProjectDir } from '@scada/core/dist/src/project/loader.js';
import { buildProject, CORE_RIGHTS, validators as projectValidators, type ManifestLike } from '@scada/core/dist/src/project/validate.js';
import { coreDir, repoRoot } from './harness.js';

const demoViz = join(repoRoot, 'examples/demo-viz');
const moduleManifest = (name: string): ManifestLike =>
  JSON.parse(readFileSync(join(coreDir, 'modules', name, 'manifest.json'), 'utf8')) as ManifestLike;

test('демо-проект viz с faceplate принимается проверкой проекта', async () => {
  const files = await readProjectDir(demoViz);
  const libBuf = files.get('library/faceplate/AnalogOutput.json');
  assert.ok(libBuf, 'тип faceplate лежит в библиотеке проекта');
  const lib = JSON.parse(libBuf.toString('utf8')) as { kind: string; name: string; version: number; payload: { name: string } };
  assert.equal(lib.kind, 'faceplate');
  assert.equal(lib.name, 'AnalogOutput');
  assert.equal(lib.payload.name, 'AnalogOutput');
  assert.ok(projectValidators.libraryItem(lib), JSON.stringify(projectValidators.libraryItem.errors));
  const manifests: Record<string, ManifestLike> = {
    viz: JSON.parse(readFileSync(join(repoRoot, 'manifest.json'), 'utf8')) as ManifestLike,
    'driver-sim': moduleManifest('driver-sim'),
  };
  const { model, report } = buildProject(files, {
    coreVersion: '1.0.0', coreRights: CORE_RIGHTS,
    modules: {
      manifest: (id: string) => manifests[id],
      bindingErrors: () => null,
      capabilities: () => undefined,
    },
  });
  assert.deepEqual(report.errors, [], 'проект demo-viz принимается без ошибок');
  assert.ok(model, 'модель проекта построена');
});

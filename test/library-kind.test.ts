import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { EditorContext, LibraryItemDoc } from '@scada/ui-sdk';
import { exportFaceplate, importFaceplate } from '../src/library-kind.js';
import type { FaceplateType } from '../src/model.js';

const type: FaceplateType = {
  name: 'AnalogOutput', formatVersion: 2, version: 1,
  variables: [{ name: 'rValue', dataType: 'Real' }, { name: 'ao', dataType: 'udtHMI_AnalogOutput_aV1' }],
  windows: [{ id: 'icon', title: 'Значок', kind: 'icon', width: 240, height: 150, objects: [] }],
};

const wrapped = (doc: FaceplateType, version = doc.version): LibraryItemDoc => ({
  kind: 'faceplate', name: doc.name, version, comment: `Faceplate ${doc.name} (${doc.windows.length} окон)`, payload: doc,
});

function ctxWith(files: Record<string,string>): EditorContext {
  return {
    object: { kind: 'viz:faceplate', id: 'AnalogOutput' },
    project: { read: async (p: string) => (files[p] ? { content: files[p], version: 1 } : null), write: async () => 2, draft: async () => {}, list: async () => [] } as any,
    messages: { post: () => {}, clear: () => {} }, setDirty: () => {},
    workspace: { get: () => undefined, set: () => {} }, select: () => {},
    acceptDrop: () => () => {}, open: () => {}, t: (k: string) => k, propsChanged: () => {},
    driver: () => ({ browse: async () => undefined, readType: async () => undefined }),
  };
}

test('export: старый сырой документ в библиотеке читается как элемент с переменными и требованиями UDT', async () => {
  const ctx = ctxWith({ 'library/faceplate/AnalogOutput.json': JSON.stringify(type) });
  const items = await exportFaceplate('viz:faceplate:AnalogOutput', ctx);
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'faceplate');
  assert.equal(items[0].name, 'AnalogOutput');
  assert.equal(items[0].version, 1);
  assert.equal(items[0].comment, 'Faceplate AnalogOutput (1 окон)');
  assert.deepEqual(items[0].payload, type);
  assert.deepEqual(items[0].requires, [{ kind: 'type', name: 'udtHMI_AnalogOutput_aV1' }]);
});

test('export: из обёрнутого элемента библиотеки достаётся payload, версия — из обёртки', async () => {
  const ctx = ctxWith({ 'library/faceplate/AnalogOutput.json': JSON.stringify(wrapped(type, 5)) });
  const items = await exportFaceplate('viz:faceplate:AnalogOutput', ctx);
  assert.equal(items.length, 1);
  assert.equal(items[0].version, 5);
  assert.deepEqual(items[0].payload, type);
  assert.deepEqual(items[0].requires, [{ kind: 'type', name: 'udtHMI_AnalogOutput_aV1' }]);
});

test('import: библиотека — обёрнутый элемент, зеркало — сырой документ с происхождением', async () => {
  const item: LibraryItemDoc = { kind: 'faceplate', name: 'AnalogOutput', version: 2, payload: type };
  const files = await importFaceplate(item);
  assert.deepEqual(files.map((f) => f.path), ['library/faceplate/AnalogOutput.json', 'modules/viz/faceplates/AnalogOutput.json']);
  const lib = JSON.parse(files[0].content) as LibraryItemDoc;
  assert.equal(lib.kind, 'faceplate');
  assert.equal(lib.name, 'AnalogOutput');
  assert.equal(lib.version, 2);
  const payload = lib.payload as FaceplateType;
  assert.equal(payload.name, 'AnalogOutput');
  assert.equal(payload.version, 2);
  assert.deepEqual(payload.origin, { library: 'library', item: 'AnalogOutput', version: 2 });
  const mirror = JSON.parse(files[1].content) as FaceplateType;
  assert.equal((mirror as unknown as Record<string, unknown>).kind, undefined);
  assert.equal(mirror.name, 'AnalogOutput');
  assert.deepEqual(mirror.origin, { library: 'library', item: 'AnalogOutput', version: 2 });
  assert.deepEqual(mirror, payload);
});

test('import: имя элемента библиотеки задаёт имя типа', async () => {
  const item: LibraryItemDoc = { kind: 'faceplate', name: 'Renamed', version: 3, payload: type };
  const files = await importFaceplate(item);
  assert.deepEqual(files.map((f) => f.path), ['library/faceplate/Renamed.json', 'modules/viz/faceplates/Renamed.json']);
  const lib = JSON.parse(files[0].content) as LibraryItemDoc;
  assert.equal(lib.name, 'Renamed');
  assert.equal(lib.version, 3);
  assert.equal((lib.payload as FaceplateType).name, 'Renamed');
  assert.equal((JSON.parse(files[1].content) as FaceplateType).name, 'Renamed');
});

test('export: примитив LInt не считается пользовательским типом в requires', async () => {
  const doc: FaceplateType = { ...type, variables: [{ name: 'n', dataType: 'LInt' }] };
  const ctx = ctxWith({ 'library/faceplate/AnalogOutput.json': JSON.stringify(wrapped(doc)) });
  const items = await exportFaceplate('viz:faceplate:AnalogOutput', ctx);
  assert.deepEqual(items[0].requires, []);
});

test('export не находит отсутствующий тип', async () => {
  assert.deepEqual(await exportFaceplate('viz:faceplate:Missing', ctxWith({})), []);
});

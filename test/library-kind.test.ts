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

test('export: элемент библиотеки с переменными и требованиями UDT', async () => {
  const ctx = ctxWith({ 'library/faceplate/AnalogOutput.json': JSON.stringify(type) });
  const items = await exportFaceplate('viz:faceplate:AnalogOutput', ctx);
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'faceplate');
  assert.deepEqual(items[0].requires, [{ kind: 'type', name: 'udtHMI_AnalogOutput_aV1' }]);
});

test('import: библиотека + зеркало с происхождением', async () => {
  const item: LibraryItemDoc = { kind: 'faceplate', name: 'AnalogOutput', version: 2, payload: type };
  const files = await importFaceplate(item);
  assert.deepEqual(files.map((f) => f.path), ['library/faceplate/AnalogOutput.json', 'modules/viz/faceplates/AnalogOutput.json']);
  const copy = JSON.parse(files[0].content) as FaceplateType;
  assert.deepEqual(copy.origin, { library: 'library', item: 'AnalogOutput', version: 2 });
});

test('export не находит отсутствующий тип', async () => {
  assert.deepEqual(await exportFaceplate('viz:faceplate:Missing', ctxWith({})), []);
});

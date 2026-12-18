import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FaceplateType } from '../src/model.js';
import { getFaceplate, setCatalog, setCatalogFromSection, unwrapFaceplate, wrapFaceplate } from '../src/faceplates.js';
import { instanceState, migrateLegacyType, migrateInstanceBindings, renameBindings, validateFaceplate, validateSection } from '../src/validate.js';

const doc = (): FaceplateType => ({
  name: 'AnalogOutput', formatVersion: 2, version: 1,
  variables: [
    { name: 'rValue', dataType: 'Real', default: 0 },
    { name: 'iMode', dataType: 'DInt', default: 1 },
    { name: 'color', dataType: 'String', default: '#fff' },
  ],
  windows: [
    { id: 'icon', title: 'Значок', kind: 'icon', width: 240, height: 150,
      objects: [{ name: 'val', type: 'base:value', x: 0, y: 0, bindings: { 'props.source': 'rValue' } }] },
  ],
});

test('валидация корректного документа v2', () => {
  assert.deepEqual(validateFaceplate(doc(), 'faceplates/AnalogOutput.json'), []);
});

test('валидация отклоняет неизвестную переменную в привязке', () => {
  const bad = doc();
  bad.windows[0].objects[0].bindings = { 'props.source': 'unknown' };
  const issues = validateFaceplate(bad, 'faceplates/AnalogOutput.json');
  assert.ok(issues.some((i) => /неизвестная переменная/.test(i.message)));
});

test('валидация отклоняет несовпадение имени и файла и дубли переменных', () => {
  const bad = doc();
  bad.name = 'Other';
  bad.variables.push({ name: 'rValue', dataType: 'Real' });
  const issues = validateFaceplate(bad, 'faceplates/AnalogOutput.json');
  assert.ok(issues.some((i) => /не совпадает с файлом/.test(i.message)));
  assert.ok(issues.some((i) => /повторное имя переменной/.test(i.message)));
});

test('каталог читает зеркало из раздела viz', () => {
  const issues = setCatalogFromSection({ 'faceplates/AnalogOutput.json': doc() });
  assert.deepEqual(issues, []);
  assert.equal(getFaceplate('AnalogOutput')?.variables.length, 3);
  setCatalog([]);
  assert.equal(getFaceplate('AnalogOutput'), undefined);
});

test('состояние экземпляра по карте привязок', () => {
  const types = new Map([['AnalogOutput', doc()]]);
  const tagDataType = (t: string): string | undefined => ({ AO_R: 'Real', AO_M: 'DInt', AO_S: 'String' } as Record<string,string>)[t];
  const inst = (bindings: Record<string,string>) => ({ name: 'fp', type: 'faceplate:AnalogOutput', x: 0, y: 0, bindings });
  assert.equal(instanceState(inst({ rValue: 'AO_R', iMode: 'AO_M' }), types, tagDataType), 'ok');
  assert.equal(instanceState(inst({ rValue: 'AO_M' }), types, tagDataType), 'needsTag');
  assert.equal(instanceState(inst({}), types, tagDataType), 'ok');
  assert.equal(instanceState({ name: 'fp', type: 'faceplate:Missing', x: 0, y: 0 }, types, tagDataType), 'missingType');
});

test('проверка раздела выявляет несовместимую привязку', () => {
  const section = {
    'faceplates/AnalogOutput.json': doc(),
    'screens/mnemo.json': { name: 'mnemo', width: 100, height: 100, objects: [
      { name: 'fp', type: 'faceplate:AnalogOutput', x: 0, y: 0, bindings: { rValue: 'AO_M' } }] },
  };
  const issues = validateSection(section, (t) => (t === 'AO_M' ? 'DInt' : undefined));
  assert.ok(issues.some((i) => /несовместимая привязка/.test(i.message)));
});

test('миграция документа 003: параметры становятся переменными, виды — окнами', () => {
  const legacy = { name: 'Old', formatVersion: 1, version: 1,
    interface: { dataType: 'UdtAO', params: [{ key: 'title', label: 'Заголовок', default: 'AO' }] },
    views: [{ id: 'icon', title: 'Значок', kind: 'icon', width: 240, height: 150, objects: [] }] };
  const migrated = migrateLegacyType(legacy);
  assert.ok(migrated);
  assert.equal(migrated.formatVersion, 2);
  assert.equal(migrated.variables[0].name, 'title');
  assert.equal(migrated.windows[0].id, 'icon');
});

test('пустой props.source и пустая команда кнопки не считаются ошибкой', () => {
  const bad = doc();
  bad.windows[0].objects[0].props = { source: '' };
  bad.windows[0].objects[0].events = { click: [{ tag: '' }] } as any;
  assert.deepEqual(validateFaceplate(bad, 'faceplates/AnalogOutput.json'), []);
});

test('экземпляр без привязок использует значения по умолчанию', () => {
  const types = new Map([['AnalogOutput', doc()]]);
  assert.equal(instanceState({ name: 'fp', type: 'faceplate:AnalogOutput', x: 0, y: 0 }, types), 'ok');
});

test('поле UDT в пути тега совместимо с переменной', () => {
  const types = new Map([['AnalogOutput', doc()]]);
  const inst = { name: 'fp', type: 'faceplate:AnalogOutput', x: 0, y: 0, bindings: { rValue: 'dbAO.rValue' } };
  assert.equal(instanceState(inst, types, (t) => (t === 'dbAO.rValue' ? 'udtHMI_AnalogOutput_aV1' : undefined)), 'ok');
  assert.equal(instanceState(inst, types, (t) => (t === 'dbAO.rValue' ? 'Bool' : undefined)), 'needsTag');
});

test('имя типа должно точно совпадать с файлом', () => {
  const bad = doc(); bad.name = 'analogoutput';
  assert.ok(validateFaceplate(bad, 'faceplates/AnalogOutput.json').some((i) => /не совпадает с файлом/.test(i.message)));
});

test('T046: legacy instance props.tag migrated to bindings map', () => {
  
  const inst = { name: 'fp', type: 'faceplate:AnalogOutput', x: 0, y: 0,
    props: { tag: 'AO_R', source: 'AO_S', value: 'AO_M' } };
  const migrated = migrateInstanceBindings(inst, doc());
  assert.ok(migrated.bindings, 'bindings map created');
  assert.equal(migrated.bindings.rValue, 'AO_R', 'default param mapped by position');
  assert.equal(migrated.props?.tag, undefined, 'legacy tag removed');
});

test('T049: instanceState reports needsTag for incompatible binding', () => {
  const types = new Map([['AnalogOutput', doc()]]);
  const tagType = (t: string) => (t === 'AO_M' ? 'DInt' : undefined);
  const inst = { name: 'fp', type: 'faceplate:AnalogOutput', x: 0, y: 0, bindings: { rValue: 'AO_M' } };
  assert.equal(instanceState(inst, types, tagType), 'needsTag');
});

test('T051: validateSection error names instance and variable', () => {
  const section = {
    'faceplates/AnalogOutput.json': doc(),
    'screens/mnemo.json': { name: 'mnemo', width: 100, height: 100, objects: [
      { name: 'fp1', type: 'faceplate:AnalogOutput', x: 0, y: 0, bindings: { rValue: 'AO_M' } }] },
  };
  const issues = validateSection(section, (t) => (t === 'AO_M' ? 'DInt' : undefined));
  assert.ok(issues.some((i) => /fp1/.test(i.message) && /rValue/.test(i.message)),
    'error should mention instance name and variable');
});

test('T056: import honors source library name in origin', async () => {
  const { importFaceplate } = await import('../src/library-kind.js');
  const item = { kind: 'faceplate', name: 'AnalogOutput', version: 2,
    payload: { ...doc(), origin: { library: 'GlobalLib', item: 'AnalogOutput', version: 2 } } };
  const files = await importFaceplate(item as any);
  const lib = JSON.parse(files[0].content);
  assert.equal(lib.kind, 'faceplate');
  assert.equal(lib.payload.origin.library, 'GlobalLib', 'source library preserved in library item payload');
  const imported = JSON.parse(files[1].content);
  assert.equal(imported.kind, undefined);
  assert.equal(imported.origin.library, 'GlobalLib', 'source library preserved in mirror');
});

test('T030: rename variable preserves bindings and property values', () => {
  const o: any = { name: 'val', type: 'base:value', x: 0, y: 0,
    bindings: { rValue: 'AO_R', props: 'rValue', events: 'rValue' } };
  const changed = renameBindings(o, 'rValue', 'value');
  assert.ok(changed);
  assert.equal(o.bindings!.value, 'AO_R', 'binding key renamed with tag preserved');
  assert.equal(o.bindings!.props, 'value', 'property source updated');
  assert.equal(o.bindings!.events, 'value', 'event target updated');
  assert.equal(o.bindings!.rValue, undefined, 'old key removed');
  assert.equal(renameBindings(o, 'value', 'value'), false, 'no-op when names equal');
});

test('T055: faceplate write goes through existing TagSource.write pipeline', async () => {
  const { makeCtx } = await import('../src/renderer.js');
  const writes: Array<{ path: string; value: unknown }> = [];
  const tags = {
    get: () => undefined,
    write: async (path: string, value: unknown) => { writes.push({ path, value }); },
  } as any;
  const ctx = makeCtx(tags, 'fp1', undefined, { setpoint: 42 }, { setpoint: 'AO_SET' });
  await ctx.write('.setpoint', 77);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].path, 'AO_SET', 'internal variable resolved to bound tag');
  assert.equal(writes[0].value, 77);
});

test('T053: catalog update with 50 types × 5 windows × 20 objects under 2s', () => {
  const makeType = (i: number): FaceplateType => ({
    name: `FP${i}`, formatVersion: 2, version: 1,
    variables: [{ name: 'v', dataType: 'Real', default: 0 }],
    windows: Array.from({ length: 5 }, (_, w) => ({
      id: `w${w}`, title: `Окно ${w}`, kind: w === 0 ? 'icon' : 'control', width: 200, height: 100,
      objects: Array.from({ length: 20 }, (_, o) => ({ name: `o${o}`, type: 'base:value', x: o * 10, y: 0,
        bindings: { v: 'v' } })),
    })),
  });
  const all = Array.from({ length: 50 }, (_, i) => makeType(i));
  const start = performance.now();
  setCatalog(all);
  // simulate type save: rebuild one type and upsert
  all[49] = { ...all[49], version: 2 };
  setCatalog(all);
  const elapsed = performance.now() - start;
  assert.ok(elapsed < 2000, `пересборка каталога 50×5×20 заняла ${elapsed.toFixed(0)}мс`);
  assert.equal(getFaceplate('FP49')?.version, 2);
  setCatalog([]);
});

test('T054: ≥95% incompatible bindings blocked before save', () => {
  const types = new Map([['AnalogOutput', doc()]]);
  const tagType = (t: string) => (t === 'AO_M' ? 'DInt' : t === 'AO_R' ? 'Real' : undefined);
  let blocked = 0;
  const total = 100;
  for (let i = 0; i < total; i++) {
    const inst = { name: `fp${i}`, type: 'faceplate:AnalogOutput', x: 0, y: 0,
      bindings: { rValue: i % 20 < 19 ? 'AO_M' : 'AO_R' } };
    if (instanceState(inst, types, tagType) === 'needsTag') blocked++;
  }
  const rate = blocked / total;
  assert.ok(rate >= 0.95, `блокировано ${(rate * 100).toFixed(0)}% некорректных привязок`);
});

test('T055: тип faceplate — элемент библиотеки с payload; старый сырой документ читается', () => {
  const t = doc();
  const item = wrapFaceplate(t);
  assert.equal(item.kind, 'faceplate');
  assert.equal(item.name, 'AnalogOutput');
  assert.equal(item.version, 1);
  assert.equal(item.comment, 'Faceplate AnalogOutput (1 окон)');
  assert.deepEqual(item.payload, t);
  assert.deepEqual(item.requires, []);
  assert.deepEqual(unwrapFaceplate(JSON.parse(JSON.stringify(item))), t, 'обёрнутый элемент разворачивается в документ типа');
  assert.deepEqual(unwrapFaceplate(JSON.parse(JSON.stringify(t))), t, 'старый сырой документ остаётся документом типа');
  assert.equal(unwrapFaceplate({ kind: 'screen', name: 'x' }), null);
  const withUdt: FaceplateType = { ...t, variables: [{ name: 'v', dataType: 'udtHMI_Drive_aV1' }, { name: 'r', dataType: 'Real' }] };
  assert.deepEqual(wrapFaceplate(withUdt, { version: 4, comment: 'свой' }), {
    kind: 'faceplate', name: 'AnalogOutput', version: 4, comment: 'свой', payload: withUdt,
    requires: [{ kind: 'type', name: 'udtHMI_Drive_aV1' }],
  });
});

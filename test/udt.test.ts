import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fieldKey, fieldLeaves, nestedFromKeys, pathValue, refRest, refRoot, sampleUdt, type ScadaTypeDoc } from '../src/udt.js';
import { collectFaceplatePaths, collectTagPaths, makeCtx } from '../src/renderer.js';
import { evalBindingExpression } from '../src/expr.js';
import { renameVarRefs, validateFaceplate } from '../src/validate.js';
import { setCatalog } from '../src/faceplates.js';
import type { FaceplateType, ScreenModel, ScreenObject } from '../src/model.js';

const tagsOf = (values: Record<string, unknown>) => {
  const writes: Array<{ path: string; value: unknown }> = [];
  const tags = {
    get: (p: string) => (p in values ? { v: values[p], q: 0, t: 0 } : undefined),
    write: async (p: string, v: unknown) => { writes.push({ path: p, value: v }); },
  };
  return { tags: tags as any, writes };
};

test('UDT: ссылка на переменную и её поля разбирается на корень и хвост', () => {
  assert.equal(refRoot('ao'), 'ao');
  assert.equal(refRoot('.ao.rValue'), 'ao');
  assert.equal(refRoot('ao.Speed.iMode'), 'ao');
  assert.equal(refRoot('ao.aTemps[0]'), 'ao');
  assert.equal(refRest('ao'), '');
  assert.equal(refRest('ao.rValue'), '.rValue');
  assert.equal(refRest('ao.Speed.iMode'), '.Speed.iMode');
  assert.equal(refRest('ao.aTemps[0]'), '.aTemps[0]');
});

test('UDT: ключ значения подписки — полный путь тег.поле, путь не удваивается', () => {
  assert.equal(fieldKey('Tank_Level', ''), 'Tank_Level');
  assert.equal(fieldKey('dbDataTest_AO01', 'rValue'), 'dbDataTest_AO01.rValue');
  assert.equal(fieldKey('DRV01', 'Speed.iMode'), 'DRV01.Speed.iMode');
  assert.equal(fieldKey('dbDataTest_AO01.rValue', 'rValue'), 'dbDataTest_AO01.rValue');
  assert.equal(fieldKey('DRV01.Speed.iMode', 'Speed.iMode'), 'DRV01.Speed.iMode');
});

test('UDT: объект переменной собирается из подписанных полей тега', () => {
  const values = new Map<string, unknown>([
    ['dbDataTest_AO01.rValue', 42], ['dbDataTest_AO01.Speed.iMode', 2],
    ['dbDataTest_AO01.aTemps', [40, 50, 60, 70]], ['dbDataTest_AO02.rValue', 7],
  ]);
  const obj = nestedFromKeys(values.keys(), 'dbDataTest_AO01', (k) => values.get(k)) as any;
  assert.equal(obj.rValue, 42);
  assert.equal(obj.Speed.iMode, 2);
  assert.deepEqual(obj.aTemps, [40, 50, 60, 70]);
  assert.equal(nestedFromKeys(values.keys(), 'Tank_Level', (k) => values.get(k)), undefined, 'нет полей — нет объекта');
  assert.equal(pathValue(obj, '.Speed.iMode'), 2);
  assert.equal(pathValue(obj, '.aTemps[0]'), 40);
  assert.equal(pathValue(obj, '.aTemps[9]'), undefined);
});

test('UDT: чтение полей и запись в поле через привязку переменной', async () => {
  const { tags, writes } = tagsOf({});
  const vars = { ao: { rValue: 42, Speed: { iMode: 2 }, aTemps: [40, 50, 60, 70] } };
  const ctx = makeCtx(tags, 'fp1', undefined, vars, { ao: 'dbDataTest_AO01' });
  assert.equal(ctx.get('ao.rValue'), 42);
  assert.equal(ctx.get('.ao.Speed.iMode'), 2);
  assert.equal(ctx.get('ao.aTemps[0]'), 40);
  assert.equal(ctx.qual('ao.rValue'), 0, 'переменная всегда достоверна');
  await ctx.write('.ao.rValue', 25);
  await ctx.write('ao.Speed.iMode', 1);
  assert.deepEqual(writes, [
    { path: 'dbDataTest_AO01.rValue', value: 25 },
    { path: 'dbDataTest_AO01.Speed.iMode', value: 1 },
  ]);
});

test('UDT: старая плоская привязка и запись без привязки работают как раньше', async () => {
  const { tags, writes } = tagsOf({});
  const flat = makeCtx(tags, 'fp1', undefined, { setpoint: 42 }, { setpoint: 'AO_SET' });
  assert.equal(flat.get('.setpoint'), 42);
  await flat.write('.setpoint', 77);
  const plain = makeCtx(tags, 'dbDataTest_AO01', undefined, undefined, undefined);
  await plain.write('.rValue', 5);
  assert.deepEqual(writes, [
    { path: 'AO_SET', value: 77 },
    { path: 'dbDataTest_AO01.rValue', value: 5 },
  ]);
});

test('UDT: ссылки окна переводятся в пути тега, имя переменной не уходит в подписку', () => {
  const type: FaceplateType = {
    name: 'AOFp', formatVersion: 2, version: 1,
    variables: [{ name: 'ao', dataType: 'udtHMI_AnalogOutput_aV1', default: 0 }],
    windows: [{
      id: 'icon', title: 'Значок', kind: 'icon', width: 200, height: 100,
      objects: [
        { name: 'val', type: 'base:value', x: 0, y: 0, bindings: { 'props.source': 'ao.rValue' } },
        { name: 'mode', type: 'base:value', x: 0, y: 20, props: { source: 'ao.Speed.iMode' } },
        { name: 'arr', type: 'base:value', x: 0, y: 40, props: { source: 'ao.aTemps[0]' } },
        { name: 'lamp', type: 'base:rect', x: 0, y: 60, dynamics: { fill: { kind: 'expression', source: '{ao.rValue} >= 90 ? "#ff6b6b" : "#e6e6e6"' } } },
        { name: 'btn', type: 'base:button', x: 0, y: 80, events: { click: [{ action: 'setTag', tag: 'ao.rValue', value: 25 }] } },
      ],
    }],
  };
  setCatalog([type]);
  const paths = collectFaceplatePaths('AOFp', 'icon', { ao: 'dbDataTest_AO01' });
  assert.deepEqual([...paths].sort(), [
    'dbDataTest_AO01', 'dbDataTest_AO01.Speed.iMode', 'dbDataTest_AO01.aTemps', 'dbDataTest_AO01.rValue',
  ]);
  const screen: ScreenModel = {
    name: 'scr', width: 400, height: 300, objects: [
      { name: 'fp1', type: 'faceplate:AOFp', x: 0, y: 0, bindings: { ao: 'dbDataTest_AO01' } },
      { name: 'lamp', type: 'base:rect', x: 0, y: 0, dynamics: { fill: { kind: 'expression', source: '{dbDataTest_AO02.rValue} > 80' } } },
    ],
  };
  const screenPaths = collectTagPaths(screen);
  assert.ok(screenPaths.includes('dbDataTest_AO01.rValue'));
  assert.ok(screenPaths.includes('dbDataTest_AO02.rValue'));
  assert.ok(!screenPaths.some((p) => p === 'ao' || p.startsWith('ao.')), 'имя переменной не подписывается');
  setCatalog([]);
});

test('UDT: поля вложенного типа и массив в списке привязок и примере значений', () => {
  const types = new Map<string, ScadaTypeDoc>([
    ['udtHMI_AnalogOutput_aV1', { name: 'udtHMI_AnalogOutput_aV1', fields: [
      { name: 'iMode', dataType: 'Int' }, { name: 'rValue', dataType: 'Real' }, { name: 'wAlarms', dataType: 'Word' },
    ] }],
    ['udtHMI_Drive_aV1', { name: 'udtHMI_Drive_aV1', fields: [
      { name: 'Speed', dataType: 'udtHMI_AnalogOutput_aV1' }, { name: 'bRun', dataType: 'Bool' },
      { name: 'aTemps', dataType: 'Real', array: 4 }, { name: 'rCurrent', dataType: 'Int' },
    ] }],
  ]);
  const leaves = fieldLeaves(types.get('udtHMI_Drive_aV1')!, types).map((f) => f.path);
  assert.deepEqual(leaves, ['Speed.iMode', 'Speed.rValue', 'Speed.wAlarms', 'bRun', 'aTemps', 'rCurrent']);
  assert.equal(fieldLeaves(types.get('udtHMI_Drive_aV1')!, types).find((f) => f.path === 'aTemps')?.array, 4);
  const sample = sampleUdt(types.get('udtHMI_Drive_aV1')!, types) as any;
  assert.equal(sample.bRun, false);
  assert.equal(sample.Speed.rValue, 0);
  assert.deepEqual(sample.aTemps, [0, 0, 0, 0]);
  assert.equal(sample.rCurrent, 0);
});

test('UDT: валидация принимает поля переменной и отклоняет неизвестный корень', () => {
  const doc = (): FaceplateType => ({
    name: 'AOFp', formatVersion: 2, version: 1,
    variables: [{ name: 'ao', dataType: 'udtHMI_AnalogOutput_aV1', default: 0 }],
    windows: [{ id: 'icon', title: 'Значок', kind: 'icon', width: 200, height: 100, objects: [
      { name: 'val', type: 'base:value', x: 0, y: 0, bindings: { 'props.source': 'ao.rValue' }, props: { source: 'ao.Speed.iMode' },
        events: { click: [{ action: 'setTag', tag: 'ao.rValue', value: 25 }] } },
    ] }],
  });
  assert.deepEqual(validateFaceplate(doc(), 'faceplates/AOFp.json'), []);
  const bad = doc();
  const o = bad.windows[0].objects[0];
  o.bindings = { 'props.source': 'zz.rValue' };
  o.props = { source: 'zz.rValue' };
  o.events = { click: [{ action: 'setTag', tag: 'zz.rValue', value: 1 }] };
  const issues = validateFaceplate(bad, 'faceplates/AOFp.json');
  assert.ok(issues.some((i) => /неизвестная переменная/.test(i.message)));
  assert.ok(issues.some((i) => /абсолютный источник/.test(i.message)));
  assert.ok(issues.some((i) => /абсолютная запись/.test(i.message)));
});

test('UDT: переименование переменной меняет корень ссылок, не трогая соседей', () => {
  const o: ScreenObject = {
    name: 'val', type: 'base:value', x: 0, y: 0,
    bindings: { 'props.source': 'ao.rValue', 'props.fill': 'aoo.x' },
    props: { source: 'ao.Speed.iMode', fill: 'ao2' },
    dynamics: {
      fill: { kind: 'expression', source: '{ao.rValue} >= 90 ? "#ff6b6b" : "#e6e6e6"' },
      stroke: { kind: 'tag', source: 'ao.aTemps[0]' },
    },
    events: { click: [{ action: 'setTag', tag: 'ao.rValue', value: 25 }] },
  };
  assert.equal(renameVarRefs(o, 'ao', 'a2'), true);
  assert.equal(o.bindings!['props.source'], 'a2.rValue');
  assert.equal(o.bindings!['props.fill'], 'aoo.x', 'похожее имя не переименовано');
  assert.equal(o.props!.source, 'a2.Speed.iMode');
  assert.equal(o.props!.fill, 'ao2', 'другое имя не переименовано');
  assert.equal(o.dynamics!.fill.source, '{a2.rValue} >= 90 ? "#ff6b6b" : "#e6e6e6"');
  assert.equal(o.dynamics!.stroke.source, 'a2.aTemps[0]');
  assert.equal(o.events!.click![0].tag, 'a2.rValue');
});

test('UDT: выражение читает элемент массива и поле вложенного типа', () => {
  const resolve = (p: string): unknown => ({ 'ao.aTemps[0]': 50, 'ao.Speed.iMode': 2 }[p]);
  assert.equal(evalBindingExpression('{ao.aTemps[0]} > 45', resolve), true);
  assert.equal(evalBindingExpression('{ao.Speed.iMode} == 2', resolve), true);
});

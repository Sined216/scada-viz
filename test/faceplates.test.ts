import { test } from 'node:test';
import assert from 'node:assert/strict';
import { migrateHotspots, type FaceplateType, type ScreenObject } from '../src/model.js';
import { getFaceplate, setCatalog, setCatalogFromSection, unwrapFaceplate, wrapFaceplate } from '../src/faceplates.js';
import { instanceState, migrateLegacyType, migrateInstanceBindings, renameBindings, validateFaceplate, validateSection } from '../src/validate.js';

const doc = (): FaceplateType => ({
  name: 'AnalogOutput', formatVersion: 3, version: 1,
  variables: [
    { name: 'rValue', dataType: 'Real', default: 0 },
    { name: 'iMode', dataType: 'DInt', default: 1 },
    { name: 'color', dataType: 'String', default: '#fff' },
  ],
  width: 240, height: 150,
  objects: [{ name: 'val', type: 'base:value', x: 0, y: 0, bindings: { 'props.source': 'rValue' } }],
});

test('валидация корректного документа v3', () => {
  assert.deepEqual(validateFaceplate(doc(), 'faceplates/AnalogOutput.json'), []);
});

test('валидация отклоняет неизвестную переменную в привязке', () => {
  const bad = doc();
  bad.objects[0].bindings = { 'props.source': 'unknown' };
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

test('миграция документа 003: параметры становятся переменными, вид — единственным окном v3', () => {
  const legacy = { name: 'Old', formatVersion: 1, version: 1,
    interface: { dataType: 'UdtAO', params: [{ key: 'title', label: 'Заголовок', default: 'AO' }] },
    views: [{ id: 'icon', title: 'Значок', kind: 'icon', width: 240, height: 150, objects: [] }] };
  const migrated = migrateLegacyType(legacy);
  assert.ok(migrated);
  assert.equal(migrated.formatVersion, 3);
  assert.equal(migrated.variables[0].name, 'title');
  assert.equal(migrated.width, 240);
  assert.equal(migrated.height, 150);
  assert.deepEqual(migrated.objects, []);
  assert.equal('windows' in migrated, false);
});

test('миграция v2: из окон берётся окно-значок, остальное отбрасывается', () => {
  const legacy = { name: 'Old', formatVersion: 2, version: 1,
    variables: [{ name: 'v', dataType: 'Real' }],
    windows: [
      { id: 'ctl', title: 'Управление', kind: 'control', width: 320, height: 220, objects: [{ name: 'b', type: 'base:button', x: 0, y: 0 }] },
      { id: 'icon', title: 'Значок', kind: 'icon', width: 240, height: 150, objects: [{ name: 't', type: 'base:text', x: 1, y: 2 }] },
    ],
    events: [{ name: 'onStart', item: 'b', event: 'click' }] };
  const migrated = migrateLegacyType(legacy);
  assert.ok(migrated);
  assert.equal(migrated.formatVersion, 3);
  assert.deepEqual(migrated.objects.map((o) => o.name), ['t']);
  assert.deepEqual([migrated.width, migrated.height], [240, 150]);
  assert.deepEqual(migrated.events, [{ name: 'onStart', item: 'b', event: 'click' }]);
});

test('пустой props.source и пустая команда кнопки не считаются ошибкой', () => {
  const bad = doc();
  bad.objects[0].props = { source: '' };
  bad.objects = [...bad.objects, { name: 'btn', type: 'base:button', x: 0, y: 40, events: { click: [{ tag: '' }] } } as any];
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

test('T053: catalog update with 50 types × 20 objects under 2s', () => {
  const makeType = (i: number): FaceplateType => ({
    name: `FP${i}`, formatVersion: 3, version: 1,
    variables: [{ name: 'v', dataType: 'Real', default: 0 }],
    width: 200, height: 100,
    objects: Array.from({ length: 20 }, (_, o) => ({ name: `o${o}`, type: 'base:value', x: o * 10, y: 0,
      bindings: { v: 'v' } })),
  });
  const all = Array.from({ length: 50 }, (_, i) => makeType(i));
  const start = performance.now();
  setCatalog(all);
  // simulate type save: rebuild one type and upsert
  all[49] = { ...all[49], version: 2 };
  setCatalog(all);
  const elapsed = performance.now() - start;
  assert.ok(elapsed < 2000, `пересборка каталога 50×20 заняла ${elapsed.toFixed(0)}мс`);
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
  assert.equal(item.comment, 'Faceplate AnalogOutput');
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

test('события интерфейса: объявление проверяется — объект, вид события, имя', () => {
  const withBtn = (): FaceplateType => ({
    ...doc(),
    objects: [...doc().objects,
      { name: 'btn', type: 'base:button', x: 0, y: 30, props: { text: 'Пуск' }, events: { click: [{ action: 'setTag', tag: 'iMode', value: 2 }] } }],
    events: [{ name: 'onStart', item: 'btn', event: 'click' }],
  });
  assert.deepEqual(validateFaceplate(withBtn(), 'faceplates/AnalogOutput.json'), []);
  const bad = withBtn();
  bad.events = [
    { name: 'onStart', item: 'nope', event: 'click' },
    { name: 'onStart', item: 'val', event: 'click' },
    { name: 'onVal', item: 'val', event: 'click' },
    { name: 'плохое имя', item: 'btn', event: 'click' },
  ];
  const issues = validateFaceplate(bad, 'faceplates/AnalogOutput.json');
  assert.ok(issues.some((i) => /объект «nope» не найден в окне/.test(i.message)), 'объект должен быть в окне');
  assert.ok(issues.some((i) => /повторное имя события/.test(i.message)), 'имя события уникально');
  assert.ok(issues.some((i) => /у объекта «val» типа base:value нет событий/.test(i.message)), 'у не-кнопки событий нет');
  // события кнопки — то, что даёт движок: click, press, release
  for (const kind of ['click', 'press', 'release']) {
    const ok = withBtn();
    ok.events = [{ name: 'onStart', item: 'btn', event: kind }];
    assert.deepEqual(validateFaceplate(ok, 'faceplates/AnalogOutput.json'), [], `событие ${kind} у кнопки допустимо`);
  }
  const wrongKind = withBtn();
  wrongKind.events = [{ name: 'onStart', item: 'btn', event: 'hover' }];
  assert.ok(validateFaceplate(wrongKind, 'faceplates/AnalogOutput.json').some((i) => /только события click, press, release/.test(i.message)));
  // ключи events объекта — только события его типа (у кнопки press/release допустимы, у прямоугольника событий нет)
  const badKeys = withBtn();
  badKeys.objects = [...badKeys.objects,
    { name: 'btn2', type: 'base:button', x: 0, y: 60, events: { press: [{ action: 'setTag', tag: 'iMode', value: 1 }], release: [{ action: 'setTag', tag: 'iMode', value: 0 }], hover: [{ action: 'setTag', tag: 'iMode', value: 1 }] } },
    { name: 'box', type: 'base:rect', x: 10, y: 10, events: { click: [{ action: 'setTag', tag: 'iMode', value: 1 }] } }];
  const keyIssues = validateFaceplate(badKeys, 'faceplates/AnalogOutput.json');
  assert.ok(keyIssues.some((i) => /объект «btn2»: у типа base:button нет события «hover»/.test(i.message)), 'неизвестное событие кнопки отклоняется');
  assert.ok(!keyIssues.some((i) => /btn2.*(press|release)/.test(i.message)), 'press и release у кнопки допустимы');
  assert.ok(keyIssues.some((i) => /объект «box»: у типа base:rect нет события «click»/.test(i.message)), 'у прямоугольника событий нет');
});

test('события интерфейса: невидимая кнопка — источник события наравне с кнопкой', () => {
  const withHot = (): FaceplateType => ({
    ...doc(),
    objects: [...doc().objects,
      { name: 'hot', type: 'base:button', x: 0, y: 30, width: 40, height: 40, props: { invisible: true }, events: { click: [{ action: 'openPopup', popup: 'popup1' }] } }],
    events: [{ name: 'open', item: 'hot', event: 'click' }],
  });
  assert.deepEqual(validateFaceplate(withHot(), 'faceplates/AnalogOutput.json'), [], 'событие click невидимой кнопки допустимо');
  for (const kind of ['press', 'release']) {
    const ok = withHot();
    ok.events = [{ name: 'open', item: 'hot', event: kind }];
    assert.deepEqual(validateFaceplate(ok, 'faceplates/AnalogOutput.json'), [], `событие ${kind} невидимой кнопки допустимо`);
  }
  const wrong = withHot();
  wrong.events = [{ name: 'open', item: 'hot', event: 'hover' }];
  const issues = validateFaceplate(wrong, 'faceplates/AnalogOutput.json');
  assert.ok(issues.some((i) => /у объекта «hot» есть только события click, press, release/.test(i.message)), 'чужой вид события у невидимой кнопки отклоняется');
  assert.ok(!issues.some((i) => /нет событий/.test(i.message)), 'невидимая кнопка — не «объект без событий»');
});

test('migrateHotspots: устаревшая невидимая кнопка становится кнопкой со свойством invisible', () => {
  const objects: ScreenObject[] = [
    { name: 'hot', type: 'base:hotspot', x: 0, y: 0, width: 40, height: 40, events: { click: [{ action: 'closePopup' }] } },
    { name: 'btn', type: 'base:button', x: 0, y: 50, width: 80, height: 30, props: { text: 'Кнопка' } },
  ];
  assert.equal(migrateHotspots(objects), true, 'документ изменён');
  assert.equal(objects[0].type, 'base:button');
  assert.equal(objects[0].props?.invisible, true, 'свойство «Невидимая» включено');
  assert.deepEqual(objects[0].events?.click, [{ action: 'closePopup' }], 'события сохранены');
  assert.equal(objects[1].props?.invisible, undefined, 'обычная кнопка не тронута');
  assert.equal(migrateHotspots(objects), false, 'повторная миграция ничего не меняет');
});

test('события экземпляра: действие на объявленное событие допустимо, на чужое — ошибка', () => {
  const type: FaceplateType = {
    ...doc(),
    objects: [...doc().objects,
      { name: 'btn', type: 'base:button', x: 0, y: 30, props: { text: 'Пуск' }, events: { click: [{ action: 'setTag', tag: 'iMode', value: 2 }] } }],
    events: [{ name: 'onStart', item: 'btn', event: 'click' }],
  };
  const section = {
    'faceplates/AnalogOutput.json': type,
    'screens/mnemo.json': { name: 'mnemo', width: 100, height: 100, objects: [
      { name: 'fp1', type: 'faceplate:AnalogOutput', x: 0, y: 0,
        events: {
          onStart: [{ action: 'setTag', tag: 'AO_M', value: 1 }],
          onOther: [{ action: 'setTag', tag: 'AO_M', value: 1 }],
        } }] },
  };
  const issues = validateSection(section as any);
  assert.ok(issues.some((i) => /событие «onOther» не объявлено в типе/.test(i.message)), 'чужое событие экземпляра отклоняется');
  assert.ok(!issues.some((i) => /onStart/.test(i.message)), 'объявленное событие допустимо');
});
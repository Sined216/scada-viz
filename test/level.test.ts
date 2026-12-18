import { test } from 'node:test';
import assert from 'node:assert/strict';
import { needLevel, setObjectLevel, type ScreenModel, type ScreenObject } from '../src/model.js';
import { validateFaceplate, validateScreen, validateSection } from '../src/validate.js';

function screen(objects: unknown[]): ScreenModel {
  return { name: 's', width: 640, height: 480, objects: objects as ScreenObject[] };
}
const btn = (level?: unknown): Record<string, unknown> => (level === undefined ? { name: 'btn', type: 'base:button', x: 0, y: 0 } : { name: 'btn', type: 'base:button', x: 0, y: 0, level });

test('validateScreen: level необязателен и допускает целое 0…1000', () => {
  assert.deepEqual(validateScreen(screen([btn()])), []);
  assert.deepEqual(validateScreen(screen([btn(0)])), []);
  assert.deepEqual(validateScreen(screen([btn(500)])), []);
  assert.deepEqual(validateScreen(screen([btn(1000)])), []);
});

test('validateScreen: некорректный level отвергается с русским сообщением', () => {
  for (const bad of [-1, 1001, 1.5, '500', null, true]) {
    const issues = validateScreen(screen([btn(bad)]));
    assert.equal(issues.length, 1, `level=${String(bad)}`);
    assert.equal(issues[0].level, 'error');
    assert.equal(issues[0].message, 'объект «btn»: требуемый уровень доступа должен быть целым числом 0…1000');
  }
});

test('validateSection: ошибка level экрана попадает в общую проверку раздела', () => {
  const issues = validateSection({ 'screens/mnemo-1.json': screen([btn(2000)]) });
  assert.equal(issues.length, 1);
  assert.equal(issues[0].path, 'screens/mnemo-1.json');
  assert.match(issues[0].message, /требуемый уровень доступа/);
  assert.deepEqual(validateSection({ 'screens/mnemo-1.json': screen([btn(100)]) }), []);
});

test('needLevel: 0 (нет поля) — доступно всем, иначе сравнение с уровнем пользователя', () => {
  const none: ScreenObject = { name: 'a', type: 'base:button', x: 0, y: 0 };
  assert.equal(needLevel(none, 0), false);
  assert.equal(needLevel(none, 500), false);
  const o0: ScreenObject = { ...none, level: 0 };
  assert.equal(needLevel(o0, 0), false);
  const o300: ScreenObject = { ...none, level: 300 };
  assert.equal(needLevel(o300, 0), true);
  assert.equal(needLevel(o300, 299), true);
  assert.equal(needLevel(o300, 300), false);
  assert.equal(needLevel(o300, 1000), false);
});

test('setObjectLevel: запись, округление/ограничение и снятие поля пустым или 0', () => {
  const o: ScreenObject = { name: 'a', type: 'base:button', x: 0, y: 0 };
  setObjectLevel(o, '250');
  assert.equal(o.level, 250);
  setObjectLevel(o, 12.6);
  assert.equal(o.level, 13);
  setObjectLevel(o, 5000);
  assert.equal(o.level, 1000);
  setObjectLevel(o, '');
  assert.equal('level' in o, false);
  setObjectLevel(o, 0);
  assert.equal('level' in o, false);
  setObjectLevel(o, 'abc');
  assert.equal('level' in o, false);
  setObjectLevel(o, -5);
  assert.equal('level' in o, false);
  // после округления 0 (например, 0.4) — поле снимается, а не остаётся level: 0
  o.level = 9;
  setObjectLevel(o, 0.4);
  assert.equal('level' in o, false);
});

test('validateScreen: objects не массив — ошибка проверки, а не исключение', () => {
  for (const bad of [{}, 5, 'obj', null]) {
    const issues = validateScreen({ name: 's', width: 640, height: 480, objects: bad } as any);
    assert.equal(issues.length, 1, `objects=${JSON.stringify(bad)}`);
    assert.equal(issues[0].level, 'error');
    assert.equal(issues[0].message, 'поле objects экрана должно быть массивом объектов');
  }
  const sec = validateSection({ 'screens/mnemo-1.json': { name: 's', width: 640, height: 480, objects: {} } as any });
  assert.equal(sec.length, 1);
  assert.equal(sec[0].level, 'error');
  assert.match(sec[0].message, /должно быть массивом объектов/);
});

test('validateFaceplate: некорректный level объекта окна отклоняется', () => {
  const doc = {
    name: 'F', formatVersion: 2, version: 1,
    variables: [{ name: 'v', dataType: 'Real', default: 0 }],
    windows: [{ id: 'icon', title: 'Значок', kind: 'icon', width: 240, height: 150,
      objects: [{ name: 'btn', type: 'base:button', x: 0, y: 0, level: 2000 }] }],
  };
  const issues = validateFaceplate(doc, 'faceplates/F.json');
  assert.equal(issues.length, 1);
  assert.equal(issues[0].level, 'error');
  assert.equal(issues[0].message, 'объект «btn»: требуемый уровень доступа должен быть целым числом 0…1000');
  assert.deepEqual(validateFaceplate({ ...doc, windows: [{ ...doc.windows[0], objects: [{ ...doc.windows[0].objects[0], level: 100 }] }] }, 'faceplates/F.json'), []);
});

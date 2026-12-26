import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FaceplateType, ScreenModel, ScreenObject } from '../src/model.js';
import { validateFaceplate, validateScreen } from '../src/validate.js';

const screen = (objects: unknown[]): ScreenModel => ({ name: 's', width: 640, height: 480, objects: objects as ScreenObject[] });
const rect = (dynamics: unknown): Record<string, unknown> => ({ name: 'lamp', type: 'base:rect', x: 0, y: 0, width: 20, height: 20, dynamics });

test('validateScreen: анимации свойств — тег, диапазоны значений, выражение', () => {
  const ok = rect({
    fill: { kind: 'expression', source: '{LevelHigh} ? "#e74c3c" : "#2ecc71"' },
    visible: { kind: 'ranges', source: 'Level', ranges: [{ value: 45, set: true }, { value: 0, set: false }], default: false },
  });
  const txt = { name: 'mode', type: 'base:text', x: 0, y: 0, width: 80, height: 20, dynamics: { text: { kind: 'tag', source: 'Mode' } } };
  assert.deepEqual(validateScreen(screen([ok, txt])), []);
});

test('validateScreen: неизвестный вид анимации и пустой источник отклоняются', () => {
  const issues = validateScreen(screen([rect({
    fill: { kind: 'color', source: 'Level' },
    visible: { kind: 'expression', source: '  ' },
  })]));
  assert.equal(issues.length, 2);
  assert.equal(issues[0].level, 'error');
  assert.match(issues[0].message, /анимация свойства «fill» — неизвестный вид/);
  assert.match(issues[1].message, /анимация свойства «visible» — не задан источник/);
});

test('validateScreen: анимация свойства, которого нет у типа, — предупреждение', () => {
  const issues = validateScreen(screen([rect({ color: { kind: 'tag', source: 'Level' } })]));
  assert.equal(issues.length, 1);
  assert.equal(issues[0].level, 'warning');
  assert.match(issues[0].message, /анимация свойства «color» не применяется — у типа base:rect нет такого свойства/);
});

const typeDoc = (objects: unknown[]): FaceplateType => ({
  name: 'Lamp', formatVersion: 3, version: 1,
  variables: [{ name: 'rLevel', dataType: 'Real', default: 0 }],
  width: 100, height: 60,
  objects: objects as ScreenObject[],
});

test('validateFaceplate: источник анимации — внутренняя переменная типа', () => {
  const ok = { name: 'lamp', type: 'base:rect', x: 0, y: 0, width: 20, height: 20,
    dynamics: { fill: { kind: 'ranges', source: 'rLevel', ranges: [{ value: 45, set: '#e74c3c' }], default: '#2ecc71' } } };
  assert.deepEqual(validateFaceplate(typeDoc([ok])), []);
  const expr = { name: 'lamp', type: 'base:rect', x: 0, y: 0, width: 20, height: 20,
    dynamics: { visible: { kind: 'expression', source: '{rLevel} >= 45' } } };
  assert.deepEqual(validateFaceplate(typeDoc([expr])), []);
});

test('validateFaceplate: абсолютный тег и неизвестная переменная в анимации отклоняются', () => {
  const bad = { name: 'lamp', type: 'base:rect', x: 0, y: 0, width: 20, height: 20,
    dynamics: {
      fill: { kind: 'tag', source: 'TankUnit.Level' },
      visible: { kind: 'expression', source: '{rLevel} >= 45 && {nope} > 0' },
    } };
  const issues = validateFaceplate(typeDoc([bad]));
  assert.equal(issues.length, 2);
  assert.match(issues[0].message, /анимация свойства «fill» — неизвестная переменная «TankUnit.Level»/);
  assert.match(issues[1].message, /анимация свойства «visible» — неизвестная переменная «nope»/);
});

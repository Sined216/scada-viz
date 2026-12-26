import { test } from 'node:test';
import assert from 'node:assert/strict';
import { migrateAnimations } from '../src/model.js';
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

test('validateScreen: анимация внешнего вида — один тег, диапазоны «от–до» с несколькими свойствами и мерцанием', () => {
  const ok = {
    name: 'lamp', type: 'base:rect', x: 0, y: 0, width: 20, height: 20,
    animation: {
      kind: 'ranges', source: 'Level',
      rows: [
        { from: 0, to: 49, set: { fill: '#2ecc71', stroke: '#1e8449' }, flash: false },
        { from: 50, to: 100, set: { fill: '#e74c3c' }, flash: true },
      ],
      otherwise: { set: { fill: '#333333' } },
    },
    dynamics: { visible: { kind: 'ranges', source: 'Level', ranges: [{ from: 50, to: 100, set: false }], default: true } },
  };
  const tag = { name: 'txt', type: 'base:text', x: 0, y: 0, width: 80, height: 20,
    animation: { kind: 'tag', source: 'Mode', target: 'text' } };
  const expr = { name: 'txt2', type: 'base:text', x: 0, y: 0, width: 80, height: 20,
    animation: { kind: 'expression', source: '', expressions: [{ prop: 'fill', source: '{Level} > 50 ? "#e74c3c" : "#2ecc71"' }] } };
  assert.deepEqual(validateScreen(screen([ok, tag, expr])), []);
});

test('validateScreen: ошибки анимации внешнего вида — границы, источник, вид, свойство типа', () => {
  const bad = {
    name: 'lamp', type: 'base:rect', x: 0, y: 0, width: 20, height: 20,
    animation: {
      kind: 'ranges', source: 'Level',
      rows: [
        { from: 90, to: 10, set: { fill: '#fff' } },
        { set: { fill: '#fff' } },
        { from: 0, to: 5, set: { color: '#fff' } },
      ],
    },
  };
  const issues = validateScreen(screen([bad]));
  assert.equal(issues.length, 3);
  assert.match(issues[0].message, /диапазон 1: «от» больше «до»/);
  assert.match(issues[1].message, /диапазон 2: не заданы границы «от–до»/);
  assert.equal(issues[2].level, 'warning');
  assert.match(issues[2].message, /анимация — диапазон 3 — свойство «color» не применяется, у типа base:rect его нет/);

  const noSource = { name: 'lamp', type: 'base:rect', x: 0, y: 0, width: 20, height: 20, animation: { kind: 'tag', source: ' ', target: 'fill' } };
  const noKind = { name: 'lamp', type: 'base:rect', x: 0, y: 0, width: 20, height: 20, animation: { kind: 'color', source: 'Level' } };
  const noTarget = { name: 'lamp', type: 'base:rect', x: 0, y: 0, width: 20, height: 20, animation: { kind: 'tag', source: 'Level' } };
  const noExpr = { name: 'lamp', type: 'base:rect', x: 0, y: 0, width: 20, height: 20, animation: { kind: 'expression', source: '', expressions: [] } };
  const more = validateScreen(screen([noSource, noKind, noTarget, noExpr]));
  assert.equal(more.length, 4);
  assert.match(more[0].message, /анимация — не задан тег/);
  assert.match(more[1].message, /анимация — неизвестный вид/);
  assert.match(more[2].message, /анимация \(значение тега\) — не задано свойство/);
  assert.match(more[3].message, /анимация \(выражение\) — не задано ни одного выражения/);
});

test('migrateAnimations: анимации свойств одного тега сводятся в одну animation, видимость остаётся', () => {
  const objects = [{
    name: 'lamp', type: 'base:rect', x: 0, y: 0, width: 20, height: 20,
    dynamics: {
      fill: { kind: 'ranges', source: 'Level', ranges: [{ from: 0, to: 49, set: '#2ecc71' }, { from: 50, to: 100, set: '#e74c3c' }], default: '#333333' },
      stroke: { kind: 'ranges', source: 'Level', ranges: [{ from: 0, to: 49, set: '#1e8449' }, { from: 50, to: 100, set: '#922b21' }], default: '#333333' },
      visible: { kind: 'tag', source: 'Run' },
    },
  }] as unknown as ScreenObject[];
  assert.equal(migrateAnimations(objects), true);
  assert.deepEqual(objects[0].animation, {
    kind: 'ranges', source: 'Level',
    rows: [
      { from: 0, to: 49, set: { fill: '#2ecc71', stroke: '#1e8449' } },
      { from: 50, to: 100, set: { fill: '#e74c3c', stroke: '#922b21' } },
    ],
    otherwise: { set: { fill: '#333333', stroke: '#333333' } },
  });
  assert.deepEqual(objects[0].dynamics, { visible: { kind: 'tag', source: 'Run' } });
});

test('migrateAnimations: тег и выражения переносятся; разные теги не сводятся', () => {
  const tagObj = { name: 'a', type: 'base:text', x: 0, y: 0, width: 20, height: 20,
    dynamics: { text: { kind: 'tag', source: 'Mode' } } } as unknown as ScreenObject;
  const exprObj = { name: 'b', type: 'base:rect', x: 0, y: 0, width: 20, height: 20,
    dynamics: {
      fill: { kind: 'expression', source: '{Level} > 50 ? "#e74c3c" : "#2ecc71"' },
      stroke: { kind: 'expression', source: '{Level} > 50 ? "#922b21" : "#1e8449"' },
    } } as unknown as ScreenObject;
  const mixed = { name: 'c', type: 'base:rect', x: 0, y: 0, width: 20, height: 20,
    dynamics: {
      fill: { kind: 'tag', source: 'Level' },
      stroke: { kind: 'tag', source: 'Other' },
    } } as unknown as ScreenObject;
  const objects = [tagObj, exprObj, mixed];
  assert.equal(migrateAnimations(objects), true);
  assert.deepEqual(tagObj.animation, { kind: 'tag', source: 'Mode', target: 'text' });
  assert.equal(tagObj.dynamics, undefined);
  assert.deepEqual(exprObj.animation, { kind: 'expression', source: '', expressions: [
    { prop: 'fill', source: '{Level} > 50 ? "#e74c3c" : "#2ecc71"' },
    { prop: 'stroke', source: '{Level} > 50 ? "#922b21" : "#1e8449"' },
  ] });
  assert.equal(mixed.animation, undefined, 'разные теги не сводятся в одну анимацию');
  assert.equal(Object.keys(mixed.dynamics ?? {}).length, 2, 'старые анимации остаются работать');
  // повторный проход ничего не меняет
  assert.equal(migrateAnimations(objects), false);
});

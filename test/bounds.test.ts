import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FaceplateType, FaceplateWindow, ScreenObject } from '../src/model.js';
import { setCatalog } from '../src/faceplates.js';
import { objectSize, windowContentBounds } from '../src/bounds.js';

const win = (objects: ScreenObject[]): FaceplateWindow => ({
  id: 'icon', title: 'Значок', kind: 'icon', width: 240, height: 150, objects,
});

const type = (name: string, objects: ScreenObject[], width = 240, height = 150): FaceplateType => ({
  name, formatVersion: 2, version: 1,
  variables: [{ name: 'value', dataType: 'String', default: '' }],
  windows: [{ id: 'icon', title: 'Значок', kind: 'icon', width, height, objects }],
});

test('габариты содержимого окна — объединение рамок объектов, без пустых полей окна', () => {
  const b = windowContentBounds(win([
    { name: 'r', type: 'base:rect', x: 30, y: 20, width: 60, height: 40 },
    { name: 'v', type: 'base:value', x: 30, y: 80, width: 80, height: 20, props: { source: 'x' } },
  ]));
  assert.deepEqual(b, { x: 30, y: 20, w: 80, h: 80 });
});

test('пустое окно не имеет габаритов содержимого', () => {
  assert.equal(windowContentBounds(win([])), null);
});

test('линия входит в габариты по концам с учётом толщины', () => {
  const b = windowContentBounds(win([{ name: 'l', type: 'base:line', x: 100, y: 50, width: -40, height: 30 }]));
  assert.deepEqual(b, { x: 59.5, y: 49.5, w: 41, h: 31 });
});

test('экземпляр faceplate занимает размер содержимого окна-значка, а не окна', () => {
  setCatalog([type('Small', [{ name: 'r', type: 'base:rect', x: 20, y: 10, width: 60, height: 40 }])]);
  const inst: ScreenObject = { name: 'fp', type: 'faceplate:Small', x: 300, y: 200, bindings: {} };
  assert.deepEqual(objectSize(inst), { w: 60, h: 40 });
  // пустое окно — остаётся размер окна, чтобы экземпляр можно было выделить
  setCatalog([type('Empty', [], 180, 120)]);
  assert.deepEqual(objectSize({ name: 'fp', type: 'faceplate:Empty', x: 0, y: 0, bindings: {} }), { w: 180, h: 120 });
  // неизвестный тип — диагностический прямоугольник рендерера
  assert.deepEqual(objectSize({ name: 'fp', type: 'faceplate:Missing', x: 0, y: 0 }), { w: 240, h: 60 });
  setCatalog([]);
});

test('вложенный экземпляр faceplate учитывается по своему содержимому', () => {
  setCatalog([
    type('Inner', [{ name: 'r', type: 'base:rect', x: 50, y: 50, width: 30, height: 30 }]),
    type('Outer', [
      { name: 'bg', type: 'base:rect', x: 10, y: 10, width: 100, height: 100 },
      { name: 'in', type: 'faceplate:Inner', x: 40, y: 70, bindings: {} },
    ]),
  ]);
  // Inner сдвигается к своей точке вставки (40, 70): 40+30 = 70 < 110 — габариты остаются по bg
  assert.deepEqual(objectSize({ name: 'fp', type: 'faceplate:Outer', x: 0, y: 0, bindings: {} }), { w: 100, h: 100 });
  setCatalog([
    type('Inner', [{ name: 'r', type: 'base:rect', x: 50, y: 50, width: 30, height: 30 }]),
    type('Outer', [{ name: 'in', type: 'faceplate:Inner', x: 40, y: 70, bindings: {} }]),
  ]);
  assert.deepEqual(objectSize({ name: 'fp', type: 'faceplate:Inner', x: 0, y: 0, bindings: {} }), { w: 30, h: 30 });
  assert.deepEqual(objectSize({ name: 'fp', type: 'faceplate:Outer', x: 0, y: 0, bindings: {} }), { w: 30, h: 30 });
  setCatalog([]);
});

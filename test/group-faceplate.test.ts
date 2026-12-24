import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ScreenObject } from '../src/model.js';
import { groupIntoFaceplate } from '../src/group-faceplate.js';
import { validateFaceplate } from '../src/validate.js';

test('faceplate из выделения: теги становятся переменными, объекты сдвигаются к габариту', () => {
  const objects: ScreenObject[] = [
    { name: 'r', type: 'base:rect', x: 40, y: 30, width: 100, height: 60 },
    { name: 'v', type: 'base:value', x: 60, y: 40, width: 80, height: 20, props: { source: 'Tank.Level' } },
    { name: 'b', type: 'base:bar', x: 60, y: 70, width: 80, height: 12, props: { source: 'Tank.Level' }, dynamics: { fill: { kind: 'tag', source: 'Tank.Level' } } },
    { name: 'btn', type: 'base:button', x: 160, y: 30, width: 90, height: 30, events: { click: [{ action: 'setTag', tag: 'Tank.Auto', value: 1 }] } },
  ];
  const { type, instance } = groupIntoFaceplate('Group', objects, new Map([['Tank.Level', 'Real'], ['Tank.Auto', 'Bool']]));
  assert.deepEqual(type.variables.map((v) => [v.name, v.dataType]), [['Level', 'Real'], ['Auto', 'Bool']]);
  assert.equal(type.variables[0].comment, 'Tank.Level');
  assert.deepEqual(validateFaceplate(type), []);
  const win = type.windows[0];
  assert.equal(win.kind, 'icon');
  // габарит: x 40…250, y 30…90 → окно 210×60, начало в (40, 30)
  assert.deepEqual([win.width, win.height], [210, 60]);
  assert.equal(instance.x, 40);
  assert.equal(instance.y, 30);
  assert.equal(instance.type, 'faceplate:Group');
  assert.deepEqual(instance.bindings, { Level: 'Tank.Level', Auto: 'Tank.Auto' });
  const [r, v, b, btn] = win.objects;
  assert.deepEqual([r.x, r.y], [0, 0]);
  assert.deepEqual([v.x, v.y], [20, 10]);
  assert.equal(v.props?.source, 'Level');
  assert.equal(b.props?.source, 'Level');
  assert.deepEqual(b.dynamics?.fill, { kind: 'tag', source: 'Level' });
  assert.equal(btn.events?.click?.[0].tag, 'Auto');
  // исходные объекты не изменены
  assert.equal(objects[1].props?.source, 'Tank.Level');
  assert.equal(objects[1].x, 60);
});

test('одноимённые последние сегменты тегов получают разные имена переменных', () => {
  const objects: ScreenObject[] = [
    { name: 'a', type: 'base:value', x: 0, y: 0, props: { source: 'Room1.Temp' } },
    { name: 'b', type: 'base:value', x: 0, y: 40, props: { source: 'Room2.Temp' } },
    { name: 'c', type: 'base:value', x: 0, y: 80, props: { source: 'Room2.4' } },
  ];
  const { type, instance } = groupIntoFaceplate('Temps', objects, new Map());
  assert.deepEqual(type.variables.map((v) => v.name), ['Temp', 'Temp2', 'v_4']);
  assert.deepEqual(instance.bindings, { Temp: 'Room1.Temp', Temp2: 'Room2.Temp', v_4: 'Room2.4' });
  assert.equal(type.variables[0].dataType, 'String');
});

test('вложенный экземпляр: его привязки тоже переносятся в переменные', () => {
  const objects: ScreenObject[] = [
    { name: 'fp', type: 'faceplate:Valve', x: 10, y: 10, bindings: { open: 'Line1.ValveOpen', cmd: 'Line1.ValveCmd' } },
  ];
  const { type, instance } = groupIntoFaceplate('Line', objects, new Map([['Line1.ValveCmd', 'Bool']]));
  assert.deepEqual(type.variables.map((v) => [v.name, v.dataType]), [['ValveOpen', 'String'], ['ValveCmd', 'Bool']]);
  assert.deepEqual(type.windows[0].objects[0].bindings, { open: 'ValveOpen', cmd: 'ValveCmd' });
  assert.deepEqual(instance.bindings, { ValveOpen: 'Line1.ValveOpen', ValveCmd: 'Line1.ValveCmd' });
});

test('выделение без тегов получает одну пустую переменную, тип проходит проверку', () => {
  const objects: ScreenObject[] = [
    { name: 'r', type: 'base:rect', x: 100, y: 50, width: 40, height: 30 },
    { name: 't', type: 'base:text', x: 100, y: 90, props: { text: 'Насос' } },
  ];
  const { type, instance } = groupIntoFaceplate('Shapes', objects, new Map());
  assert.deepEqual(type.variables, [{ name: 'value', dataType: 'String', default: '' }]);
  assert.deepEqual(instance.bindings, {});
  assert.deepEqual(validateFaceplate(type), []);
});

test('выражение и относительные пути остаются как есть', () => {
  const objects: ScreenObject[] = [
    { name: 'v', type: 'base:value', x: 0, y: 0, props: { source: 'Tank.Level' },
      dynamics: { fill: { kind: 'expression', source: 'x > 0 ? "#0f0" : "#f00"' } } },
  ];
  const { type } = groupIntoFaceplate('Expr', objects, new Map());
  assert.equal(type.windows[0].objects[0].dynamics?.fill?.source, 'x > 0 ? "#0f0" : "#f00"');
  assert.equal(type.variables.length, 1);
});

test('больше 50 тегов — ошибка с понятным текстом', () => {
  const objects: ScreenObject[] = Array.from({ length: 51 }, (_, i) => ({
    name: `v${i}`, type: 'base:value', x: 0, y: i * 20, props: { source: `Tags.T${i}` },
  }));
  assert.throws(() => groupIntoFaceplate('Many', objects, new Map()), /более чем на 50 тегов/);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ScreenObject } from '../src/model.js';
import { groupIntoFaceplate } from '../src/group-faceplate.js';
import { validateFaceplate } from '../src/validate.js';

test('faceplate из выделения: ссылки на теги удаляются, объекты сдвигаются к габариту', () => {
  const objects: ScreenObject[] = [
    { name: 'r', type: 'base:rect', x: 40, y: 30, width: 100, height: 60 },
    { name: 'v', type: 'base:value', x: 60, y: 40, width: 80, height: 20, props: { source: 'Tank.Level', format: '%d', unit: 'м' } },
    { name: 'b', type: 'base:bar', x: 60, y: 70, width: 80, height: 12, props: { source: 'Tank.Level', min: 0, max: 100 }, dynamics: { fill: { kind: 'tag', source: 'Tank.Level' } } },
    { name: 'btn', type: 'base:button', x: 160, y: 30, width: 90, height: 30, props: { text: 'Авто' }, events: { click: [{ action: 'setTag', tag: 'Tank.Auto', value: 1 }] } },
  ];
  const { type, instance } = groupIntoFaceplate('Group', objects);
  assert.deepEqual(type.variables, [{ name: 'value', dataType: 'String', default: '' }]);
  assert.deepEqual(validateFaceplate(type), []);
  const win = type.windows[0];
  assert.equal(win.kind, 'icon');
  // габарит: x 40…250, y 30…90 → окно 210×60, начало в (40, 30)
  assert.deepEqual([win.width, win.height], [210, 60]);
  assert.equal(instance.x, 40);
  assert.equal(instance.y, 30);
  assert.equal(instance.type, 'faceplate:Group');
  assert.equal(instance.bindings, undefined, 'экземпляр без привязок');
  const [r, v, b, btn] = win.objects;
  assert.deepEqual([r.x, r.y], [0, 0]);
  assert.deepEqual([v.x, v.y], [20, 10]);
  // тег свойства удалён, остальные свойства на месте
  assert.equal('source' in (v.props ?? {}), false);
  assert.deepEqual(v.props, { format: '%d', unit: 'м' });
  assert.equal('source' in (b.props ?? {}), false);
  assert.equal(b.props?.min, 0);
  // динамика по тегу удалена целиком
  assert.equal(b.dynamics, undefined);
  // событие записи тега удалено, прочие свойства кнопки на месте
  assert.equal(btn.events, undefined);
  assert.equal(btn.props?.text, 'Авто');
  // исходные объекты не изменены
  assert.equal(objects[1].props?.source, 'Tank.Level');
  assert.equal(objects[3].events?.click?.length, 1);
  assert.equal(objects[1].x, 60);
});

test('вложенный экземпляр: его привязки к тегам удаляются', () => {
  const objects: ScreenObject[] = [
    { name: 'fp', type: 'faceplate:Valve', x: 10, y: 10, bindings: { open: 'Line1.ValveOpen', cmd: 'Line1.ValveCmd' } },
  ];
  const { type, instance } = groupIntoFaceplate('Line', objects);
  assert.equal(type.windows[0].objects[0].bindings, undefined);
  assert.equal(instance.bindings, undefined);
  assert.deepEqual(type.windows[0].objects[0], { name: 'fp', type: 'faceplate:Valve', x: 0, y: 0 });
  assert.deepEqual(validateFaceplate(type), []);
});

test('выделение без тегов: тип проходит проверку, объекты не меняются', () => {
  const objects: ScreenObject[] = [
    { name: 'r', type: 'base:rect', x: 100, y: 50, width: 40, height: 30 },
    { name: 't', type: 'base:text', x: 100, y: 90, props: { text: 'Насос' } },
  ];
  const { type, instance } = groupIntoFaceplate('Shapes', objects);
  assert.deepEqual(type.variables, [{ name: 'value', dataType: 'String', default: '' }]);
  assert.equal(instance.bindings, undefined);
  assert.deepEqual(validateFaceplate(type), []);
  assert.deepEqual(type.windows[0].objects[1], { name: 't', type: 'base:text', x: 0, y: 40, props: { text: 'Насос' } });
});

test('выражение в динамике остаётся как есть', () => {
  const objects: ScreenObject[] = [
    { name: 'v', type: 'base:value', x: 0, y: 0, props: { source: 'Tank.Level' },
      dynamics: { fill: { kind: 'expression', source: 'x > 0 ? "#0f0" : "#f00"' } } },
  ];
  const { type } = groupIntoFaceplate('Expr', objects);
  assert.equal(type.windows[0].objects[0].dynamics?.fill?.source, 'x > 0 ? "#0f0" : "#f00"');
  assert.equal('source' in (type.windows[0].objects[0].props ?? {}), false);
});

test('много тегов в выделении — не ошибка: переменные не создаются', () => {
  const objects: ScreenObject[] = Array.from({ length: 51 }, (_, i) => ({
    name: `v${i}`, type: 'base:value', x: 0, y: i * 20, props: { source: `Tags.T${i}` },
  }));
  const { type } = groupIntoFaceplate('Many', objects);
  assert.equal(type.variables.length, 1);
  assert.equal(type.windows[0].objects.every((o) => !('source' in (o.props ?? {}))), true);
  assert.deepEqual(validateFaceplate(type), []);
});

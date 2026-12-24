// Сборка faceplate из выделенных на экране объектов: ссылки объектов на теги удаляются —
// тип получается без привязок к тегам, экземпляр вставляется на экран без привязок.
import { objectRect } from './bounds.js';
import type { FaceplateType, FaceplateWindow, ScreenObject } from './model.js';

export interface GroupResult {
  type: FaceplateType;
  /** Экземпляр для вставки на экран: (x, y) — левый верхний угол габарита выделения. */
  instance: ScreenObject;
}

/** Убрать из объекта всё, что ссылается на теги: тег свойства, динамику по тегу, запись тега по клику, привязки экземпляра. */
function stripTags(o: ScreenObject): void {
  if (o.type.startsWith('faceplate:')) {
    delete o.bindings;
    return;
  }
  if (o.props && 'source' in o.props) delete o.props.source;
  if (o.dynamics) {
    // выражения не ссылаются на тег напрямую — их не трогаем
    for (const [k, d] of Object.entries(o.dynamics)) if (d.kind !== 'expression') delete o.dynamics[k];
    if (!Object.keys(o.dynamics).length) delete o.dynamics;
  }
  // события — только запись тега, других действий нет
  delete o.events;
}

export function groupIntoFaceplate(name: string, selected: ScreenObject[]): GroupResult {
  if (!selected.length) throw new Error('не выбрано ни одного объекта');
  // габарит выделения: окно-значок нового типа — ровно содержимое, без пустых полей
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const o of selected) {
    const r = objectRect(o);
    if (r.x < minX) minX = r.x;
    if (r.y < minY) minY = r.y;
    if (r.x + r.w > maxX) maxX = r.x + r.w;
    if (r.y + r.h > maxY) maxY = r.y + r.h;
  }
  const x0 = Math.floor(minX), y0 = Math.floor(minY);
  const width = Math.max(1, Math.ceil(maxX - x0));
  const height = Math.max(1, Math.ceil(maxY - y0));

  const objects = selected.map((src) => {
    const o = JSON.parse(JSON.stringify(src)) as ScreenObject;
    o.x -= x0;
    o.y -= y0;
    stripTags(o);
    return o;
  });

  // тип без переменных не проходит проверку (1…50) — одна пустая переменная, как у пустого типа из библиотеки
  const win: FaceplateWindow = { id: 'icon', title: 'Значок', kind: 'icon', width, height, objects };
  const type: FaceplateType = {
    name, formatVersion: 2, version: 1,
    variables: [{ name: 'value', dataType: 'String', default: '' }],
    windows: [win],
  };
  const instance: ScreenObject = { name, type: `faceplate:${name}`, x: x0, y: y0, layer: 0 };
  return { type, instance };
}

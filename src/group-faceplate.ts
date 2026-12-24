// Сборка faceplate из выделенных на экране объектов: ссылки объектов на теги становятся
// внутренними переменными типа, экземпляр привязывается к тем же тегам — экран ведёт себя как прежде.
import { objectRect } from './bounds.js';
import type { FaceplateType, FaceplateWindow, InternalVariable, ScreenObject } from './model.js';

/** Предел числа внутренних переменных типа (validateFaceplate: 1…50). */
const MAX_VARIABLES = 50;

export interface GroupResult {
  type: FaceplateType;
  /** Экземпляр для вставки на экран: (x, y) — левый верхний угол габарита выделения. */
  instance: ScreenObject;
}

/** Имя переменной из пути тега: последний сегмент, только допустимые символы, без повторов. */
function variableName(tag: string, taken: Set<string>): string {
  const seg = tag.split('.').filter(Boolean).pop() ?? 'tag';
  let base = seg.replace(/[^A-Za-z0-9_]/g, '_');
  if (!/^[A-Za-z_]/.test(base)) base = `v_${base}`;
  let name = base;
  for (let i = 2; taken.has(name); i++) name = `${base}${i}`;
  taken.add(name);
  return name;
}

/** Значение по умолчанию для переменной по типу SCADA. */
function defaultValue(dataType: string): unknown {
  if (/^bool$/i.test(dataType)) return false;
  if (/^(real|lreal|int|dint|sint|uint|udint|usint|word|dword|byte|lint|ulint|lword)$/i.test(dataType)) return 0;
  return '';
}

/** Ссылка на тег (абсолютный путь), а не пустая строка и не относительный путь «.tag». */
const isRef = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '' && !v.trim().startsWith('.');

export function groupIntoFaceplate(name: string, selected: ScreenObject[], tagTypes: Map<string, string>): GroupResult {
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

  const variables: InternalVariable[] = [];
  const vars = new Map<string, string>(); // тег → имя внутренней переменной
  const taken = new Set<string>();
  const varOf = (tag: string): string => {
    const t = tag.trim();
    const known = vars.get(t);
    if (known) return known;
    if (vars.size >= MAX_VARIABLES) {
      throw new Error(`выделение ссылается более чем на ${MAX_VARIABLES} тегов — столько внутренних переменных у faceplate быть не может`);
    }
    const v = variableName(t, taken);
    vars.set(t, v);
    const dataType = tagTypes.get(t) ?? 'String';
    variables.push({ name: v, dataType, default: defaultValue(dataType), comment: t });
    return v;
  };

  const objects = selected.map((src) => {
    const o = JSON.parse(JSON.stringify(src)) as ScreenObject;
    o.x -= x0;
    o.y -= y0;
    if (o.type.startsWith('faceplate:')) {
      // вложенный экземпляр: его привязки — тоже ссылки на теги
      for (const [k, tag] of Object.entries(o.bindings ?? {})) if (isRef(tag)) (o.bindings ??= {})[k] = varOf(tag);
      return o;
    }
    const source = o.props?.source;
    if (isRef(source)) (o.props ??= {}).source = varOf(source);
    for (const ev of o.events?.click ?? []) if (isRef(ev.tag)) ev.tag = varOf(ev.tag);
    // выражение не трогаем: его пути рендерер разрешает через теги, как и раньше
    for (const d of Object.values(o.dynamics ?? {})) if (d.kind !== 'expression' && isRef(d.source)) d.source = varOf(d.source);
    return o;
  });

  // тип без переменных не проходит проверку (1…50) — как у пустого типа из библиотеки
  if (!variables.length) variables.push({ name: 'value', dataType: 'String', default: '' });

  const win: FaceplateWindow = { id: 'icon', title: 'Значок', kind: 'icon', width, height, objects };
  const type: FaceplateType = { name, formatVersion: 2, version: 1, variables, windows: [win] };
  const bindings: Record<string, string> = {};
  for (const [tag, v] of vars) bindings[v] = tag;
  const instance: ScreenObject = { name, type: `faceplate:${name}`, x: x0, y: y0, layer: 0, bindings };
  return { type, instance };
}

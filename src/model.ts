// Общая модель экрана (формат v1) и каталог графических объектов.
// Этот модуль владеет форматом экрана (provides: screen-format@1).

export interface Action { action: 'setTag'; tag: string; value: unknown }
export interface Dynamics {
  kind: 'tag' | 'ranges' | 'expression';
  source: string;
  ranges?: Array<{ value: unknown; set: unknown }>;
  default?: unknown;
}
export interface ScreenObject {
  name: string;
  type: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  rotate?: number;
  props?: Record<string, unknown>;
  dynamics?: Record<string, Dynamics>;
  events?: { click?: Action[] };
}
export interface ScreenModel {
  name: string;
  width: number;
  height: number;
  background?: string;
  objects: ScreenObject[];
}

/** Значение тега: v — значение, q — качество (0 хорошее, 2 нет связи, 4 нет данных), t — время. */
export interface TagValue { v: unknown; q: number; t: number }

/** Единый доступ к тегам: в runtime — WebSocket ядра, в редакторе — имитация или заглушка. */
export interface TagSource {
  get(path: string): TagValue | undefined;
  subscribe(cb: (path: string) => void): () => void;
  write(path: string, value: unknown): void;
}

export interface PropSpec { key: string; label: string; kind: 'text' | 'number' | 'color' }
export interface ObjectType {
  type: string;
  label: string;
  defaults: () => ScreenObject;
  props: PropSpec[];
}

/** Каталог базовых объектов (библиотека модуля). Схема props нужна панели свойств редактора. */
export const OBJECT_TYPES: ObjectType[] = [
  { type: 'base:text', label: 'Текст', defaults: () => ({ name: 'text1', type: 'base:text', x: 40, y: 40, props: { text: 'Текст', fill: '#e6e6e6', size: 16 } }),
    props: [{ key: 'text', label: 'Текст', kind: 'text' }, { key: 'fill', label: 'Цвет', kind: 'color' }, { key: 'size', label: 'Размер', kind: 'number' }] },
  { type: 'base:rect', label: 'Прямоугольник', defaults: () => ({ name: 'rect1', type: 'base:rect', x: 40, y: 40, width: 100, height: 60, props: { fill: '#1e2a36', stroke: '#4a90d9', strokeWidth: 1 } }),
    props: [{ key: 'fill', label: 'Заливка', kind: 'color' }, { key: 'stroke', label: 'Контур', kind: 'color' }] },
  { type: 'base:ellipse', label: 'Эллипс', defaults: () => ({ name: 'ell1', type: 'base:ellipse', x: 40, y: 40, width: 40, height: 40, props: { fill: '#808080', stroke: '#000' } }),
    props: [{ key: 'fill', label: 'Заливка', kind: 'color' }, { key: 'stroke', label: 'Контур', kind: 'color' }] },
  { type: 'base:line', label: 'Линия', defaults: () => ({ name: 'line1', type: 'base:line', x: 40, y: 40, width: 100, height: 0, props: { stroke: '#888', strokeWidth: 2 } }),
    props: [{ key: 'stroke', label: 'Цвет', kind: 'color' }] },
  { type: 'base:triangle', label: 'Треугольник', defaults: () => ({ name: 'tri1', type: 'base:triangle', x: 40, y: 40, width: 50, height: 44, props: { fill: '#1e2a36', stroke: '#4a90d9' } }),
    props: [{ key: 'fill', label: 'Заливка', kind: 'color' }, { key: 'stroke', label: 'Контур', kind: 'color' }] },
  { type: 'base:circle', label: 'Круг', defaults: () => ({ name: 'circ1', type: 'base:circle', x: 40, y: 40, width: 40, height: 40, props: { fill: '#808080', stroke: '#000' } }),
    props: [{ key: 'fill', label: 'Заливка', kind: 'color' }, { key: 'stroke', label: 'Контур', kind: 'color' }] },
  { type: 'base:image', label: 'Изображение', defaults: () => ({ name: 'img1', type: 'base:image', x: 40, y: 40, width: 80, height: 60, props: { src: '', stroke: '#4a5a6a' } }),
    props: [{ key: 'src', label: 'Файл/URL', kind: 'text' }] },
  { type: 'base:value', label: 'Значение', defaults: () => ({ name: 'val1', type: 'base:value', x: 40, y: 40, props: { source: '', format: '%.1f', unit: '', size: 18 } }),
    props: [{ key: 'source', label: 'Тег', kind: 'text' }, { key: 'format', label: 'Формат', kind: 'text' }, { key: 'unit', label: 'Ед.', kind: 'text' }] },
  { type: 'base:bar', label: 'Полоса', defaults: () => ({ name: 'bar1', type: 'base:bar', x: 40, y: 40, width: 120, height: 14, props: { source: '', min: 0, max: 100, fill: '#2E8B57' } }),
    props: [{ key: 'source', label: 'Тег', kind: 'text' }, { key: 'min', label: 'Мин', kind: 'number' }, { key: 'max', label: 'Макс', kind: 'number' }] },
  { type: 'base:gauge', label: 'Индикатор', defaults: () => ({ name: 'gauge1', type: 'base:gauge', x: 40, y: 40, width: 80, height: 60, props: { source: '', min: 0, max: 100, fill: '#2E8B57' } }),
    props: [{ key: 'source', label: 'Тег', kind: 'text' }, { key: 'min', label: 'Мин', kind: 'number' }, { key: 'max', label: 'Макс', kind: 'number' }] },
  { type: 'base:button', label: 'Кнопка', defaults: () => ({ name: 'btn1', type: 'base:button', x: 40, y: 40, width: 110, height: 30, props: { text: 'Кнопка', fill: '#2b3a4a' }, events: { click: [{ action: 'setTag', tag: '', value: 1 }] } }),
    props: [{ key: 'text', label: 'Текст', kind: 'text' }, { key: 'fill', label: 'Цвет', kind: 'color' }] },
  { type: 'faceplate:AnalogOutput', label: 'Faceplate АО', defaults: () => ({ name: 'ao1', type: 'faceplate:AnalogOutput', x: 40, y: 40, props: { tag: '' } }),
    props: [{ key: 'tag', label: 'Тег (UDT)', kind: 'text' }] },
];

export const typeOf = (type: string): ObjectType | undefined => OBJECT_TYPES.find((t) => t.type === type);

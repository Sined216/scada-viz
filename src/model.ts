// Общая модель экрана (формат v1) и каталог графических объектов.
// Этот модуль владеет форматом экрана (provides: screen-format@1).

/**
 * Действие события объекта: запись тега, открытие экрана, открытие всплывающего окна,
 * закрытие всплывающего окна (того, внутри которого нажата кнопка).
 */
export type Action =
  | { action: 'setTag'; tag: string; value: unknown }
  | { action: 'openScreen'; screen: string }
  | { action: 'openPopup'; popup: string }
  | { action: 'closePopup' };
/** События объекта, которые даёт движок (DOM-события SVG-элемента): id → подпись как в TIA Portal. */
export const OBJECT_EVENTS: Record<string, ReadonlyArray<{ id: string; title: string }>> = {
  'base:button': [
    { id: 'click', title: 'Клик' },
    { id: 'press', title: 'Нажатие' },
    { id: 'release', title: 'Отпускание' },
  ],
  // устаревший тип невидимой кнопки: читается старыми проектами, при открытии в редакторе
  // переводится в base:button с props.invisible (migrateHotspots)
  'base:hotspot': [
    { id: 'click', title: 'Клик' },
    { id: 'press', title: 'Нажатие' },
    { id: 'release', title: 'Отпускание' },
  ],
};
/** Доступные события типа объекта: у кнопки — click/press/release, у остальных пока нет. */
export function objectEvents(type: string): ReadonlyArray<{ id: string; title: string }> {
  return OBJECT_EVENTS[type] ?? [];
}
export interface Dynamics {
  kind: 'tag' | 'ranges' | 'expression';
  source: string;
  /** Строки диапазонов: тег равен value или попадает в from…to; set — значение свойства. */
  ranges?: Array<{ value?: unknown; from?: number; to?: number; set: unknown }>;
  default?: unknown;
}
/** Строка диапазона анимации внешнего вида: границы значения тега → значения свойств и мерцание. */
export interface AnimationRow {
  /** Тег равен value (когда границы from/to не заданы). */
  value?: unknown;
  /** Нижняя граница диапазона (включительно). */
  from?: number;
  /** Верхняя граница диапазона (включительно). */
  to?: number;
  /** Значения свойств объекта в этом диапазоне; отсутствующее свойство не меняется. */
  set?: Record<string, unknown>;
  /** Мерцание объекта в этом диапазоне (как Flashing в TIA Portal). */
  flash?: boolean;
}
/**
 * Анимация внешнего вида: один тег и одна таблица, где строка — диапазон значения тега,
 * а в строке задаются сразу несколько свойств и мерцание (как «Анимация» в TIA Portal).
 * Видимость задаётся отдельно — в dynamics.visible.
 */
export interface Animation {
  kind: 'tag' | 'ranges' | 'expression';
  /** Тег (или внутренняя переменная faceplate) — источник значения. */
  source: string;
  /** Свойство, получающее значение тега (для kind === 'tag'). */
  target?: string;
  /** Диапазоны значений тега (для kind === 'ranges'). */
  rows?: AnimationRow[];
  /** Значения свойств и мерцание, если ни один диапазон не совпал. */
  otherwise?: { set?: Record<string, unknown>; flash?: boolean };
  /** Выражения по свойствам (для kind === 'expression'). */
  expressions?: Array<{ prop: string; source: string }>;
}
export interface ScreenObject {
  name: string;
  type: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  /** Слой (0 — нижний). Объекты слоя рисуются выше объектов предыдущих слоёв. */
  layer?: number;
  props?: Record<string, unknown>;
  dynamics?: Record<string, Dynamics>;
  /** Анимация внешнего вида: один тег, диапазоны значений и несколько свойств в строке. */
  animation?: Animation;
  /**
   * События объекта: ключ — имя события, значение — действия.
   * У обычных объектов событие 'click' (клик по объекту); у экземпляра faceplate — имена событий
   * интерфейса типа (событие кнопки внутри окна становится событием интерфейса типа).
   */
  events?: Record<string, Action[]>;
  /** Привязки свойств к внутренним переменным faceplate. */
  bindings?: PropertyBindings;
  /** Требуемый уровень доступа (как в WinCC): целое 0…1000; 0 или нет поля — доступно всем. */
  level?: number;
  /** Подсказка при наведении в операторской (как Tooltip в TIA Portal). */
  tooltip?: string;
}

/** Требуется ли для объекта уровень выше текущего уровня пользователя. */
export function needLevel(o: ScreenObject, level: number): boolean {
  return (o.level ?? 0) > level;
}

/** Установка требуемого уровня объекта из значения поля редактора: пустое/0 снимает поле, диапазон 0…1000. */
export function setObjectLevel(o: ScreenObject, value: unknown): void {
  const n = typeof value === 'string' && value.trim() === '' ? 0 : Number(value);
  const rounded = Number.isFinite(n) ? Math.round(n) : 0;
  if (rounded <= 0) { delete o.level; return; }
  o.level = Math.min(1000, rounded);
}
export interface ScreenModel {
  name: string;
  width: number;
  height: number;
  background?: string;
  /** Цвет точек сетки редактора (как в TIA Portal); нет поля — цвет темы. */
  gridColor?: string;
  /** Всплывающее окно: заголовок верхней панели (нет поля — имя документа). */
  title?: string;
  /** Всплывающее окно: верхняя панель видна (перетаскивание и закрытие); нет поля — видна. */
  titleBar?: boolean;
  objects: ScreenObject[];
}

/** Привязка свойства объекта к внутренней переменной: путь свойства → имя переменной. */
export type PropertyBindings = Record<string, string>;
/** Внутренняя переменная faceplate; тип — из системы типов SCADA проекта. */
export interface InternalVariable {
  name: string;
  dataType: string;
  default?: unknown;
  comment?: string;
}
/** Событие интерфейса faceplate: имя события в интерфейсе типа → событие объекта внутри окна. */
export interface FaceplateEvent {
  /** Имя события в интерфейсе типа (его видит экземпляр: events[имя]). */
  name: string;
  /** Имя объекта внутри окна, чьё событие включено в интерфейс типа. */
  item: string;
  /** Вид события объекта: 'click' у кнопки, имя события интерфейса у вложенного экземпляра. */
  event: string;
  comment?: string;
}
/** Тип faceplate v3: одно окно с внутренними переменными и событиями интерфейса; живёт в библиотеке проекта. */
export interface FaceplateType {
  name: string;
  formatVersion: 3;
  version: number;
  variables: InternalVariable[];
  width: number;
  height: number;
  objects: ScreenObject[];
  /** События интерфейса: клики внутренних объектов, доступные экземпляру снаружи. */
  events?: FaceplateEvent[];
  origin?: { library: string; item: string; version: number };
  /** Устаревшие поля форматов v1/v2 — только для миграции. */
  interface?: { dataType: string; params: Array<{ key: string; label: string; default?: unknown }> };
  views?: Array<{ id?: string; title?: string; kind?: string; width?: number; height?: number; objects?: ScreenObject[] }>;
  windows?: Array<{ id?: string; title?: string; kind?: string; width?: number; height?: number; objects?: ScreenObject[] }>;
}
/** Карта привязок экземпляра: имя внутренней переменной → путь тега ПЛК. */
export type InstanceBindings = Record<string, string>;
export type InstanceState = 'ok' | 'missingType' | 'missingTag' | 'needsTag';

/** Значение тега: v — значение, q — качество (0 хорошее, 2 нет связи, 4 нет данных), t — время. */
export interface TagValue { v: unknown; q: number; t: number }

/** Единый доступ к тегам: в runtime — WebSocket ядра, в редакторе — имитация или заглушка. */
export interface TagSource {
  get(path: string): TagValue | undefined;
  subscribe(cb: (path: string) => void): () => void;
  write(path: string, value: unknown): void | Promise<unknown>;
}

export interface PropOption { value: string; label: string }
export interface PropSpec {
  key: string;
  label: string;
  kind: 'text' | 'number' | 'color' | 'select' | 'check';
  /** Варианты для kind: 'select'. */
  options?: PropOption[];
  min?: number;
  max?: number;
  step?: number;
  /** Значение по умолчанию, если свойства ещё нет в объекте. */
  def?: number | boolean;
  /** Группа свойств в панели (как «Заливка», «Контур», «Линия» в TIA Portal). */
  group?: string;
  /** Подсказка поля (title), чтобы не занимать место в панели. */
  hint?: string;
}

/** Стили линии/контура (SVG stroke-dasharray). */
export const STROKE_STYLES: PropOption[] = [
  { value: 'solid', label: 'Сплошная' },
  { value: 'dash', label: 'Пунктир' },
  { value: 'dot', label: 'Точки' },
  { value: 'dashdot', label: 'Штрих-пунктир' },
];
/** Кончик линии (SVG stroke-linecap). */
export const LINE_CAPS: PropOption[] = [
  { value: 'butt', label: 'Срез' },
  { value: 'round', label: 'Скругление' },
  { value: 'square', label: 'Выступ' },
];
/** Окончания линии: начало/конец («Line ends» в TIA Portal). */
export const LINE_ENDS: PropOption[] = [
  { value: 'none', label: 'По умолчанию' },
  { value: 'arrow', label: 'Стрелка' },
];
/** Форма наконечника стрелки. */
export const LINE_END_SHAPES: PropOption[] = [
  { value: 'filled', label: 'Залитая' },
  { value: 'open', label: 'Открытая' },
];
/** Шрифты текстовых объектов («Font» в TIA Portal). */
export const TEXT_FONTS: PropOption[] = [
  { value: 'Segoe UI', label: 'Segoe UI' },
  { value: 'Arial', label: 'Arial' },
  { value: 'Tahoma', label: 'Tahoma' },
  { value: 'Verdana', label: 'Verdana' },
  { value: 'Courier New', label: 'Courier New' },
  { value: 'Times New Roman', label: 'Times New Roman' },
];
/** Горизонтальное выравнивание текста. */
export const ALIGN_H: PropOption[] = [
  { value: 'left', label: 'По левому краю' },
  { value: 'center', label: 'По центру' },
  { value: 'right', label: 'По правому краю' },
];
/** Вертикальное выравнивание текста. */
export const ALIGN_V: PropOption[] = [
  { value: 'top', label: 'По верхнему краю' },
  { value: 'middle', label: 'По центру' },
  { value: 'bottom', label: 'По нижнему краю' },
];
/** Шаблон заливки фона («Fill pattern» в TIA Portal). */
export const FILL_PATTERNS: PropOption[] = [
  { value: 'transparent', label: 'Прозрачный' },
  { value: 'solid', label: 'Сплошной' },
];
export interface ObjectType {
  type: string;
  label: string;
  defaults: () => ScreenObject;
  props: PropSpec[];
}

/** Каталог базовых объектов (библиотека модуля). Схема props нужна панели свойств редактора. */
export const OBJECT_TYPES: ObjectType[] = [
  { type: 'base:text', label: 'Текст', defaults: () => ({ name: 'text1', type: 'base:text', x: 40, y: 40, width: 80, height: 24, props: {
      text: 'Текст', fill: '#e6e6e6', size: 16, font: 'Segoe UI', bold: false, italic: false,
      alignH: 'left', alignV: 'middle', fit: true,
      fillPattern: 'transparent', bg: '#1e2a36', rx: 0,
      stroke: '#888', strokeWidth: 0, strokeStyle: 'solid' } }),
    props: [
      { key: 'text', label: 'Текст', kind: 'text', group: 'Текст', hint: 'Отображаемый текст; можно привязать к тегу' },
      { key: 'font', label: 'Шрифт', kind: 'select', options: TEXT_FONTS, group: 'Текст' },
      { key: 'size', label: 'Размер, px', kind: 'number', min: 6, max: 200, step: 1, def: 16, group: 'Текст' },
      { key: 'bold', label: 'Жирный', kind: 'check', group: 'Текст' },
      { key: 'italic', label: 'Курсив', kind: 'check', group: 'Текст' },
      { key: 'fill', label: 'Цвет текста', kind: 'color', group: 'Текст' },
      { key: 'alignH', label: 'По горизонтали', kind: 'select', options: ALIGN_H, group: 'Выравнивание' },
      { key: 'alignV', label: 'По вертикали', kind: 'select', options: ALIGN_V, group: 'Выравнивание' },
      { key: 'fillPattern', label: 'Заливка', kind: 'select', options: FILL_PATTERNS, group: 'Фон' },
      { key: 'bg', label: 'Цвет фона', kind: 'color', group: 'Фон' },
      { key: 'rx', label: 'Скругление, px', kind: 'number', min: 0, max: 100, step: 1, def: 0, group: 'Фон' },
      { key: 'strokeWidth', label: 'Толщина', kind: 'number', min: 0, max: 50, step: 1, def: 0, group: 'Контур' },
      { key: 'strokeStyle', label: 'Стиль', kind: 'select', options: STROKE_STYLES, group: 'Контур' },
      { key: 'stroke', label: 'Цвет', kind: 'color', group: 'Контур' },
      { key: 'fit', label: 'Подгонять под текст', kind: 'check', group: 'Размер', hint: 'Объект принимает размер текста; снимите, чтобы задать ширину и высоту вручную' },
    ] },
  { type: 'base:rect', label: 'Прямоугольник', defaults: () => ({ name: 'rect1', type: 'base:rect', x: 40, y: 40, width: 100, height: 60, props: { fill: '#1e2a36', stroke: '#4a90d9', strokeWidth: 1, strokeStyle: 'solid' } }),
    props: [
      { key: 'fill', label: 'Фон', kind: 'color', group: 'Заливка' },
      { key: 'stroke', label: 'Цвет', kind: 'color', group: 'Контур' },
      { key: 'strokeWidth', label: 'Толщина', kind: 'number', min: 0, max: 50, step: 1, def: 1, group: 'Контур' },
      { key: 'strokeStyle', label: 'Стиль', kind: 'select', options: STROKE_STYLES, group: 'Контур' },
    ] },
  { type: 'base:ellipse', label: 'Эллипс', defaults: () => ({ name: 'ell1', type: 'base:ellipse', x: 40, y: 40, width: 40, height: 40, props: { fill: '#808080', stroke: '#000', strokeWidth: 1, strokeStyle: 'solid' } }),
    props: [
      { key: 'fill', label: 'Фон', kind: 'color', group: 'Заливка' },
      { key: 'stroke', label: 'Цвет', kind: 'color', group: 'Контур' },
      { key: 'strokeWidth', label: 'Толщина', kind: 'number', min: 0, max: 50, step: 1, def: 1, group: 'Контур' },
      { key: 'strokeStyle', label: 'Стиль', kind: 'select', options: STROKE_STYLES, group: 'Контур' },
    ] },
  { type: 'base:line', label: 'Линия', defaults: () => ({ name: 'line1', type: 'base:line', x: 40, y: 40, width: 100, height: 0, props: { stroke: '#888', strokeWidth: 2, strokeStyle: 'solid', linecap: 'butt', lineStart: 'none', lineEnd: 'none', endShape: 'filled' } }),
    props: [
      { key: 'stroke', label: 'Цвет', kind: 'color', group: 'Линия' },
      { key: 'strokeWidth', label: 'Толщина', kind: 'number', min: 0, max: 50, step: 1, def: 2, group: 'Линия' },
      { key: 'strokeStyle', label: 'Стиль', kind: 'select', options: STROKE_STYLES, group: 'Линия' },
      { key: 'linecap', label: 'Кончик', kind: 'select', options: LINE_CAPS, group: 'Линия' },
      { key: 'lineStart', label: 'Начало', kind: 'select', options: LINE_ENDS, group: 'Окончания линии' },
      { key: 'lineEnd', label: 'Конец', kind: 'select', options: LINE_ENDS, group: 'Окончания линии' },
      { key: 'endShape', label: 'Форма', kind: 'select', options: LINE_END_SHAPES, group: 'Окончания линии' },
    ] },
  { type: 'base:circle', label: 'Круг', defaults: () => ({ name: 'circ1', type: 'base:circle', x: 40, y: 40, width: 40, height: 40, props: { fill: '#808080', stroke: '#000', strokeWidth: 1, strokeStyle: 'solid' } }),
    props: [
      { key: 'fill', label: 'Фон', kind: 'color', group: 'Заливка' },
      { key: 'stroke', label: 'Цвет', kind: 'color', group: 'Контур' },
      { key: 'strokeWidth', label: 'Толщина', kind: 'number', min: 0, max: 50, step: 1, def: 1, group: 'Контур' },
      { key: 'strokeStyle', label: 'Стиль', kind: 'select', options: STROKE_STYLES, group: 'Контур' },
    ] },
  { type: 'base:image', label: 'Изображение', defaults: () => ({ name: 'img1', type: 'base:image', x: 40, y: 40, width: 80, height: 60, props: { src: '', stroke: '#4a5a6a' } }),
    props: [{ key: 'src', label: 'Файл/URL', kind: 'text' }] },
  { type: 'base:value', label: 'Значение', defaults: () => ({ name: 'val1', type: 'base:value', x: 40, y: 40, width: 90, height: 24, props: { source: '', format: '%.1f', unit: '', size: 18, alignH: 'left', alignV: 'top' } }),
    props: [
      { key: 'source', label: 'Тег', kind: 'text' },
      { key: 'format', label: 'Формат', kind: 'text' },
      { key: 'unit', label: 'Ед.', kind: 'text' },
      { key: 'size', label: 'Размер, px', kind: 'number', min: 6, max: 200, step: 1, def: 18, group: 'Текст' },
      { key: 'alignH', label: 'По горизонтали', kind: 'select', options: ALIGN_H, group: 'Выравнивание' },
      { key: 'alignV', label: 'По вертикали', kind: 'select', options: ALIGN_V, group: 'Выравнивание' },
    ] },
  { type: 'base:bar', label: 'Полоса', defaults: () => ({ name: 'bar1', type: 'base:bar', x: 40, y: 40, width: 120, height: 14, props: { source: '', min: 0, max: 100, fill: '#2E8B57' } }),
    props: [{ key: 'source', label: 'Тег', kind: 'text' }, { key: 'min', label: 'Мин', kind: 'number' }, { key: 'max', label: 'Макс', kind: 'number' }] },
  { type: 'base:gauge', label: 'Индикатор', defaults: () => ({ name: 'gauge1', type: 'base:gauge', x: 40, y: 40, width: 80, height: 60, props: { source: '', min: 0, max: 100, fill: '#2E8B57' } }),
    props: [{ key: 'source', label: 'Тег', kind: 'text' }, { key: 'min', label: 'Мин', kind: 'number' }, { key: 'max', label: 'Макс', kind: 'number' }] },
  { type: 'base:button', label: 'Кнопка', defaults: () => ({ name: 'btn1', type: 'base:button', x: 40, y: 40, width: 110, height: 30, props: { text: 'Кнопка', fill: '#2b3a4a' }, events: { click: [{ action: 'setTag', tag: '', value: 1 }] } }),
    props: [
      { key: 'text', label: 'Текст', kind: 'text' },
      { key: 'fill', label: 'Фон', kind: 'color', group: 'Заливка' },
      { key: 'stroke', label: 'Цвет', kind: 'color', group: 'Контур' },
      { key: 'strokeWidth', label: 'Толщина', kind: 'number', min: 0, max: 50, step: 1, def: 1, group: 'Контур' },
      { key: 'invisible', label: 'Невидимая', kind: 'check', hint: 'Кнопка не отрисовывается: в редакторе — рамка с сеткой точек, в окне оператора — прозрачная область с событиями кнопки' },
    ] },
];

/** Устаревший тип base:hotspot → base:button со свойством invisible. Возвращает true, если документ изменён. */
export function migrateHotspots(objects: ScreenObject[] | undefined): boolean {
  let changed = false;
  for (const o of objects ?? []) {
    if (o.type !== 'base:hotspot') continue;
    o.type = 'base:button';
    o.props = { ...(o.props ?? {}), invisible: true };
    changed = true;
  }
  return changed;
}
/**
 * Анимация внешнего вида до появления animation хранилась отдельно на каждое свойство (dynamics).
 * Если все такие записи объекта совместимы (один вид, один тег, одинаковые диапазоны), они
 * переносятся в animation. Видимость (dynamics.visible) остаётся отдельно.
 */
export function migrateAnimations(objects: ScreenObject[] | undefined): boolean {
  let changed = false;
  for (const o of objects ?? []) {
    const dyn = o.dynamics;
    if (!dyn || o.animation) continue;
    const entries = Object.entries(dyn).filter(([k]) => k !== 'visible');
    if (!entries.length) continue;
    const kind = entries[0][1].kind;
    // у выражения источник — само выражение, у него общим является только вид анимации
    if (!entries.every(([, d]) => d.kind === kind)) continue;
    if (kind !== 'expression' && !entries.every(([, d]) => d.source === entries[0][1].source)) continue;
    let anim: Animation;
    if (kind === 'tag') {
      if (entries.length !== 1) continue;
      anim = { kind: 'tag', source: entries[0][1].source, target: entries[0][0] };
    } else if (kind === 'expression') {
      anim = { kind: 'expression', source: '', expressions: entries.map(([k, d]) => ({ prop: k, source: d.source })) };
    } else {
      const first = entries[0][1].ranges ?? [];
      const same = entries.every(([, d]) => {
        const r = d.ranges ?? [];
        return r.length === first.length && r.every((x, i) => x.value === first[i].value && x.from === first[i].from && x.to === first[i].to);
      });
      if (!same) continue;
      const rows: AnimationRow[] = first.map((r, i) => {
        const row: AnimationRow = {};
        if (r.from !== undefined) row.from = r.from;
        if (r.to !== undefined) row.to = r.to;
        if (row.from === undefined && row.to === undefined) row.value = r.value;
        const set: Record<string, unknown> = {};
        for (const [k, d] of entries) { const v = d.ranges?.[i]?.set; if (v !== undefined) set[k] = v; }
        if (Object.keys(set).length) row.set = set;
        return row;
      });
      const set: Record<string, unknown> = {};
      for (const [k, d] of entries) if (d.default !== undefined) set[k] = d.default;
      anim = { kind: 'ranges', source: entries[0][1].source, rows, ...(Object.keys(set).length ? { otherwise: { set } } : {}) };
    }
    o.animation = anim;
    for (const [k] of entries) delete dyn[k];
    if (!Object.keys(dyn).length) delete o.dynamics;
    changed = true;
  }
  return changed;
}
/** Дополнительные типы объектов, которые регистрирует каталог faceplate. */
let extraObjectTypes: ObjectType[] = [];
export function setExtraObjectTypes(types: ObjectType[]): void { extraObjectTypes = types; }

export const typeOf = (type: string): ObjectType | undefined =>
  [...OBJECT_TYPES, ...extraObjectTypes].find((t) => t.type === type);
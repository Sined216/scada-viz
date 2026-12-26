// Рендерер экрана: JSON (формат v1) → один общий SVG.
// Графические объекты — SVG в light DOM общего <svg>; shadow DOM — только на уровне <scada-screen>.
// Источник тегов — общий интерфейс TagSource: в runtime это WebSocket ядра, в редакторе — имитация.
import { LitElement, css, svg, type TemplateResult } from 'lit';
import { evalBindingExpression } from './expr.js';
import { getFaceplate } from './faceplates.js';
import { contentBounds, textBox } from './bounds.js';
import { setTextMeasurer } from './measure.js';
import { expressionRefs, pathValue, refRoot, refRest } from './udt.js';
import type { Action, Dynamics, FaceplateType, InstanceBindings, ScreenModel, ScreenObject, TagSource } from './model.js';
import { needLevel } from './model.js';

interface Ctx {
  base: string;
  tags: TagSource;
  vars?: Record<string, unknown>;
  bindings?: InstanceBindings;
  /** Текущий уровень доступа пользователя (для проверки required level объекта). */
  level: number;
  onNeedLevel?: (required: number, run: () => void) => void;
  get(path: string): unknown;
  qual(path: string): number;
  write(path: string, value: unknown): Promise<void>;
  onWriteError?: (tag: string, e: Error) => void;
  /** Запись выполнена успешно: тот же тег, что в onWriteError. */
  onWriteOk?: (tag: string) => void;
  /** Событие объекта внутри окна faceplate: (имя объекта, вид события) — сопоставляется с событиями интерфейса типа. */
  onObjectEvent?: (item: string, event: string) => void;
  /** Режим редактора: служебная отрисовка объектов (невидимая кнопка — рамка и сетка точек). */
  edit?: boolean;
  /** Действия события: открыть экран, открыть всплывающее окно, закрыть всплывающее окно. */
  onOpenScreen?: (name: string) => void;
  onOpenPopup?: (name: string) => void;
  onClosePopup?: () => void;
}

/** Дополнительные возможности контекста: режим редактора и действия открытия/закрытия окон. */
export interface CtxExtra {
  edit?: boolean;
  onOpenScreen?: (name: string) => void;
  onOpenPopup?: (name: string) => void;
  onClosePopup?: () => void;
}

/** Значение переменной (или её поля) из vars: точное имя, затем обход по точкам и индексам (ao.Speed.iMode, ao.aTemps[0]). */
function lookupVars(vars: Record<string, unknown> | undefined, ref: string): { found: boolean; value?: unknown } {
  if (!vars) return { found: false };
  const root = refRoot(ref);
  if (!root || !(root in vars)) return { found: false };
  return { found: true, value: pathValue(vars[root], refRest(ref)) };
}

export function makeCtx(tags: TagSource, base: string, onWriteError?: (tag: string, e: Error) => void, vars?: Record<string, unknown>, bindings?: InstanceBindings, level = 0, onNeedLevel?: (required: number, run: () => void) => void, onObjectEvent?: (item: string, event: string) => void, onWriteOk?: (tag: string) => void, extra?: CtxExtra): Ctx {
  return {
    ...extra,
    base,
    tags,
    vars,
    bindings,
    onObjectEvent,
    level,
    onNeedLevel,
    get(path) { const v = path.startsWith('.') ? path.slice(1) : path; const hit = lookupVars(vars, v); if (hit.found) return hit.value; return tags.get(path.startsWith('.') ? base + path : path)?.v; },
    qual(path) { const v = path.startsWith('.') ? path.slice(1) : path; if (lookupVars(vars, v).found) return 0; return tags.get(path.startsWith('.') ? base + path : path)?.q ?? 4; },
    write(path, value): Promise<void> {
      const v = path.startsWith('.') ? path.slice(1) : path;
      // Привязка переменной: сама переменная (ao → тег) или её поле (ao.rValue → тег.rValue).
      let target = bindings?.[v];
      if (target === undefined) {
        const root = refRoot(v);
        const bound = root ? bindings?.[root] : undefined;
        if (bound !== undefined) target = bound + refRest(v);
      }
      if (target === undefined) target = path.startsWith('.') ? base + path : path;
      const p = tags.write(target, value);
      return Promise.resolve(p).then(() => undefined);
    },
    onWriteError,
    onWriteOk,
  };
}

export function fmt(v: unknown, format?: string): string {
  if (v === undefined || v === null) return '—';
  const m = /^%\.(\d+)f$/.exec(format ?? '');
  if (m) { const n = Number(v); return Number.isFinite(n) ? n.toFixed(Number(m[1])) : '—'; }
  if (format === '%d') { const n = Number(v); return Number.isFinite(n) ? String(Math.trunc(n)) : '—'; }
  return String(v);
}

// Свойство объекта с анимацией: animation (один тег, диапазоны, несколько свойств) и dynamics (видимость,
// старые экраны). Диапазон — интервал from…to по числу или равенство value (scada-decisions.md §6.1).
function rangeHit(v: unknown, r: { value?: unknown; from?: number; to?: number }): boolean {
  if (r.from !== undefined || r.to !== undefined) {
    const n = Number(v);
    return Number.isFinite(n) && n >= (r.from ?? -Infinity) && n <= (r.to ?? Infinity);
  }
  return v === r.value;
}

function prop(o: ScreenObject, name: string, ctx: Ctx): unknown {
  let raw: unknown;
  const a = o.animation;
  if (a?.kind === 'tag') {
    if (a.target === name) raw = ctx.get(a.source);
  } else if (a?.kind === 'ranges') {
    const row = (a.rows ?? []).find((r) => rangeHit(ctx.get(a.source), r));
    raw = row ? row.set?.[name] : a.otherwise?.set?.[name];
  } else if (a?.kind === 'expression') {
    const e = (a.expressions ?? []).find((x) => x.prop === name);
    if (e) raw = evalBindingExpression(e.source, (p) => ctx.get(p));
  }
  if (raw === undefined) {
    const d: Dynamics | undefined = o.dynamics?.[name];
    raw = !d ? o.props?.[name]
      : d.kind === 'tag' ? ctx.get(d.source)
      : d.kind === 'expression' ? evalBindingExpression(d.source, (p) => ctx.get(p))
      : (() => { const v = ctx.get(d.source); for (const r of d.ranges ?? []) if (rangeHit(v, r) && r.set !== undefined) return r.set; return d.default ?? o.props?.[name]; })();
  }
  const bound = o.bindings?.[name] ?? o.bindings?.[`props.${name}`] ?? o.bindings?.[`dynamics.${name}.source`];
  if (bound) {
    const hit = lookupVars(ctx.vars, bound);
    if (hit.found) return hit.value;
  }
  return raw;
}

/** Мерцание объекта в окне оператора: строка диапазона анимации с признаком flash. */
function flashOn(o: ScreenObject, ctx: Ctx): boolean {
  const a = o.animation;
  if (a?.kind !== 'ranges') return false;
  const row = (a.rows ?? []).find((r) => rangeHit(ctx.get(a.source), r));
  return row ? row.flash === true : a.otherwise?.flash === true;
}

/** Ссылка-источник значения: привязка props.source (переменная окна) или свойство props.source. */
function sourceRef(o: ScreenObject): string {
  const bound = o.bindings?.source ?? o.bindings?.['props.source'];
  return String(bound ?? o.props?.source ?? '');
}

const num = (v: unknown, d = 0): number => (typeof v === 'number' ? v : d);
// Стиль линии/контура → SVG stroke-dasharray (solid — сплошная).
const DASH: Record<string, string> = { dash: '6 4', dot: '1 3', dashdot: '6 3 1 3' };
const dash = (o: ScreenObject, ctx: Ctx): string => DASH[String(prop(o, 'strokeStyle', ctx) ?? 'solid')] ?? 'none';

// ---- каталог объектов: тип → SVG-фрагмент ----
type RenderFn = (o: ScreenObject, ctx: Ctx) => TemplateResult;
const objects = new Map<string, RenderFn>();
function def(type: string, fn: RenderFn): void { objects.set(type, fn); }

// Ширина текста по canvas: рамка выделения и рендер совпадают с нарисованными буквами.
if (typeof document !== 'undefined') {
  const mc = document.createElement('canvas').getContext('2d');
  if (mc) setTextMeasurer((text, font, size, bold, italic) => {
    mc.font = `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${size}px "${font}", sans-serif`;
    let w = 1, left = 0;
    for (const l of String(text ?? '').split('\n')) {
      const m = mc.measureText(l);
      w = Math.max(w, m.actualBoundingBoxLeft + m.actualBoundingBoxRight);
      left = Math.max(left, m.actualBoundingBoxLeft);
    }
    return { w, left };
  });
}

def('base:text', (o, ctx) => {
  const text = String(prop(o, 'text', ctx) ?? '');
  const size = num(prop(o, 'size', ctx), 16);
  const bold = Boolean(prop(o, 'bold', ctx));
  const italic = Boolean(prop(o, 'italic', ctx));
  const fit = prop(o, 'fit', ctx) !== false;
  const font = String(prop(o, 'font', ctx) ?? 'Segoe UI');
  const box = fit ? textBox(text, size, bold, font, italic) : { w: o.width ?? 0, h: o.height ?? 0, left: 2 };
  const { w, h, left } = box;
  const fill = String(prop(o, 'fill', ctx) ?? '#e6e6e6');
  const bg = String(prop(o, 'bg', ctx) ?? '#ffffff');
  const solid = String(prop(o, 'fillPattern', ctx) ?? 'transparent') === 'solid';
  const sw = num(prop(o, 'strokeWidth', ctx), 0);
  const stroke = String(prop(o, 'stroke', ctx) ?? '#888');
  const rx = num(prop(o, 'rx', ctx), 0);
  const alignH = String(prop(o, 'alignH', ctx) ?? 'left');
  const alignV = String(prop(o, 'alignV', ctx) ?? 'middle');
  const x = alignH === 'center' ? left + (w - 4) / 2 : alignH === 'right' ? left + (w - 4) : left;
  const anchor = alignH === 'center' ? 'middle' : alignH === 'right' ? 'end' : 'start';
  const base = alignV === 'top' ? 'text-before-edge' : alignV === 'bottom' ? 'text-after-edge' : 'central';
  const lines = text.split('\n');
  const lh = size * 1.3;
  const y = alignV === 'top' ? 1 : alignV === 'bottom' ? h - 1 - (lines.length - 1) * lh : h / 2 - ((lines.length - 1) * lh) / 2;
  return svg`${solid || sw > 0 ? svg`<rect x="0" y="0" width=${w} height=${h} rx=${rx} fill=${solid ? bg : 'none'}
    stroke=${sw > 0 ? stroke : 'none'} stroke-width=${sw} stroke-dasharray=${dash(o, ctx)}></rect>` : svg``}<text x=${x} y=${y}
    text-anchor=${anchor} dominant-baseline=${base} fill=${fill} font-size=${size} font-family=${`${font}, sans-serif`}
    font-weight=${bold ? 'bold' : 'normal'} font-style=${italic ? 'italic' : 'normal'}>${lines.map((l, k) => svg`<tspan x=${x} dy=${k === 0 ? 0 : lh}>${l}</tspan>`)}</text>`;
});

def('base:rect', (o, ctx) => svg`<rect x="0" y="0" width=${o.width ?? 0} height=${o.height ?? 0}
  rx=${num(prop(o, 'rx', ctx))} fill=${String(prop(o, 'fill', ctx) ?? '#333')}
  stroke=${String(prop(o, 'stroke', ctx) ?? 'none')} stroke-width=${num(prop(o, 'strokeWidth', ctx), 1)}
  stroke-dasharray=${dash(o, ctx)}></rect>`);

def('base:ellipse', (o, ctx) => svg`<ellipse cx=${(o.width ?? 0) / 2} cy=${(o.height ?? 0) / 2}
  rx=${(o.width ?? 0) / 2} ry=${(o.height ?? 0) / 2}
  fill=${String(prop(o, 'fill', ctx) ?? '#333')} stroke=${String(prop(o, 'stroke', ctx) ?? 'none')}
  stroke-width=${num(prop(o, 'strokeWidth', ctx), 1)} stroke-dasharray=${dash(o, ctx)}></ellipse>`);

// Наконечник линии (стрелка): filled — залитый треугольник, open — открытая «галочка».
function lineEndMark(w: number, h: number, at: 'start' | 'end', shape: string, color: string, sw: number): TemplateResult {
  const len = Math.hypot(w, h);
  if (!len) return svg``;
  const ux = w / len, uy = h / len;
  const L = 6 + sw * 2.2, hw = 2.5 + sw;
  const s = at === 'end' ? 1 : -1;
  const ex = at === 'end' ? w : 0, ey = at === 'end' ? h : 0;
  const bx = ex - s * ux * L, by = ey - s * uy * L;
  const px = -uy * hw, py = ux * hw;
  if (shape === 'open') {
    return svg`<path d=${`M ${bx + px} ${by + py} L ${ex} ${ey} L ${bx - px} ${by - py}`} fill="none" stroke=${color}
      stroke-width=${sw} stroke-linecap="round" stroke-linejoin="round"></path>`;
  }
  return svg`<path d=${`M ${ex} ${ey} L ${bx + px} ${by + py} L ${bx - px} ${by - py} Z`} fill=${color} stroke=${color}
    stroke-width=${Math.max(0.5, sw * 0.3)} stroke-linejoin="round"></path>`;
}

def('base:line', (o, ctx) => {
  const w = o.width ?? 0, h = o.height ?? 0;
  const color = String(prop(o, 'stroke', ctx) ?? '#888');
  const sw = num(prop(o, 'strokeWidth', ctx), 1);
  const start = String(prop(o, 'lineStart', ctx) ?? 'none');
  const end = String(prop(o, 'lineEnd', ctx) ?? 'none');
  const shape = String(prop(o, 'endShape', ctx) ?? 'filled');
  return svg`<line x1="0" y1="0" x2=${w} y2=${h}
    stroke=${color} stroke-width=${sw}
    stroke-dasharray=${dash(o, ctx)} stroke-linecap=${String(prop(o, 'linecap', ctx) ?? 'butt')}></line>${
    start !== 'none' ? lineEndMark(w, h, 'start', shape, color, sw) : svg``}${
    end !== 'none' ? lineEndMark(w, h, 'end', shape, color, sw) : svg``}`;
});

def('base:circle', (o, ctx) => {
  const w = o.width ?? 40, h = o.height ?? 40;
  return svg`<circle cx=${w / 2} cy=${h / 2} r=${Math.min(w, h) / 2}
    fill=${String(prop(o, 'fill', ctx) ?? '#333')} stroke=${String(prop(o, 'stroke', ctx) ?? 'none')}
    stroke-width=${num(prop(o, 'strokeWidth', ctx), 1)} stroke-dasharray=${dash(o, ctx)}></circle>`;
});

def('base:image', (o, ctx) => {
  const w = o.width ?? 80, h = o.height ?? 60;
  const src = String(o.props?.src ?? '');
  if (src) return svg`<image x="0" y="0" width=${w} height=${h} preserveAspectRatio="xMidYMid slice" href=${src}></image>`;
  // плейсхолдер без файла: рамка + значок изображения (небо/горы/солнце)
  return svg`<rect x="0" y="0" width=${w} height=${h} fill="#0d151d" stroke=${String(prop(o, 'stroke', ctx) ?? '#4a5a6a')} stroke-width="1"></rect>
    <circle cx=${w * 0.72} cy=${h * 0.3} r=${Math.min(w, h) * 0.09} fill="#c9a227"></circle>
    <path d=${`M ${w * 0.1} ${h * 0.82} L ${w * 0.36} ${h * 0.5} L ${w * 0.55} ${h * 0.72} L ${w * 0.68} ${h * 0.58} L ${w * 0.9} ${h * 0.82} Z`} fill="#33475a"></path>`;
});

def('base:gauge', (o, ctx) => {
  const w = o.width ?? 80, h = o.height ?? 60;
  const v = num(ctx.get(sourceRef(o)));
  const min = num(o.props?.min, 0), max = num(o.props?.max, 100);
  const frac = max === min ? 0 : Math.max(0, Math.min(1, (v - min) / (max - min)));
  const cx = w / 2, cy = h * 0.86, r = Math.min(w / 2, h * 0.86) * 0.82;
  const arc = `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`;
  const ang = Math.PI + Math.PI * frac;
  const nx = cx + r * Math.cos(ang), ny = cy + r * Math.sin(ang);
  const len = Math.PI * r;
  return svg`<path d=${arc} fill="none" stroke="#2a3a4a" stroke-width="4"></path>
    <path d=${arc} fill="none" stroke=${String(prop(o, 'fill', ctx) ?? '#2E8B57')} stroke-width="4" stroke-dasharray=${`${len * frac} ${len}`}></path>
    <line x1=${cx} y1=${cy} x2=${nx} y2=${ny} stroke="#e6e6e6" stroke-width="2"></line>
    <circle cx=${cx} cy=${cy} r="3" fill="#e6e6e6"></circle>`;
});

def('base:value', (o, ctx) => {
  const src = sourceRef(o);
  const q = ctx.qual(src);
  const fill = q === 0 ? String(prop(o, 'fill', ctx) ?? '#e6e6e6') : '#7a848e';
  const text = fmt(ctx.get(src), String(o.props?.format ?? '')) + String(o.props?.unit ?? '');
  // Текст позиционируется внутри рамки объекта width × height; по умолчанию — левый верхний угол, как раньше.
  const w = o.width ?? 0, h = o.height ?? 0;
  const alignH = String(prop(o, 'alignH', ctx) ?? 'left');
  const alignV = String(prop(o, 'alignV', ctx) ?? 'top');
  const x = alignH === 'center' ? w / 2 : alignH === 'right' ? w : 0;
  const anchor = alignH === 'center' ? 'middle' : alignH === 'right' ? 'end' : 'start';
  const y = alignV === 'middle' ? h / 2 : alignV === 'bottom' ? h : 0;
  const base = alignV === 'middle' ? 'central' : alignV === 'bottom' ? 'text-after-edge' : 'text-before-edge';
  return svg`<text x=${x} y=${y} text-anchor=${anchor} dominant-baseline=${base} fill=${fill} font-size=${num(prop(o, 'size', ctx), 16)} font-family="Consolas, monospace">${text}</text>`;
});

def('base:bar', (o, ctx) => {
  const v = num(ctx.get(sourceRef(o)));
  const min = num(o.props?.min, 0), max = num(o.props?.max, 100);
  const frac = max === min ? 0 : Math.max(0, Math.min(1, (v - min) / (max - min)));
  const w = o.width ?? 100, h = o.height ?? 12;
  return svg`<rect x="0" y="0" width=${w} height=${h} fill="#0a1118" stroke="#3a4a5a" stroke-width="1"></rect>
    <rect x="1" y="1" width=${(w - 2) * frac} height=${h - 2} fill=${String(prop(o, 'fill', ctx) ?? '#2E8B57')}></rect>`;
});

/** Выполнить действия события в контексте объекта: запись тега, открытие и закрытие окон. */
function runActions(list: Action[] | undefined, ctx: Ctx): void {
  for (const ev of list ?? []) {
    if (ev.action === 'setTag') {
      // действие без тега (только добавлено в редакторе) ничего не пишет
      if (ev.tag) void ctx.write(ev.tag, ev.value).then(() => { ctx.onWriteOk?.(ev.tag); }, (e) => { ctx.onWriteError?.(ev.tag, e); });
    } else if (ev.action === 'openScreen') {
      if (ev.screen) ctx.onOpenScreen?.(ev.screen);
    } else if (ev.action === 'openPopup') {
      if (ev.popup) ctx.onOpenPopup?.(ev.popup);
    } else if (ev.action === 'closePopup') {
      ctx.onClosePopup?.();
    }
  }
}

/** События объекта — то, что даёт движок (DOM): click, press (pointerdown), release (pointerup). */
function eventHandlers(o: ScreenObject, ctx: Ctx): Record<'click' | 'press' | 'release', (e: Event) => void> {
  const onEvent = (kind: string) => (e: Event): void => {
    e.stopPropagation();
    const run = (): void => {
      runActions(o.events?.[kind], ctx);
      // событие объекта внутри окна faceplate сопоставляется с событиями интерфейса типа
      ctx.onObjectEvent?.(o.name, kind);
    };
    if (needLevel(o, ctx.level)) {
      if (kind !== 'click') return; // на press/release форму входа не открываем: она перехватила бы клик и его действие
      if (ctx.onNeedLevel) ctx.onNeedLevel(o.level ?? 0, run); else run();
    } else run();
  };
  return { click: onEvent('click'), press: onEvent('press'), release: onEvent('release') };
}

// Невидимая кнопка — свойство «Невидимая» обычной кнопки: в runtime прозрачная область с её событиями,
// в редакторе — рамка и сетка точек. forceInvisible — устаревший тип base:hotspot.
let hotspotSeq = 0;
function renderButton(o: ScreenObject, ctx: Ctx, forceInvisible: boolean): TemplateResult {
  const w = o.width ?? 100, h = o.height ?? 30;
  if (forceInvisible || o.props?.invisible === true) {
    if (ctx.edit) {
      const id = 'vzh' + (++hotspotSeq);
      return svg`<g pointer-events="none">
        <defs><pattern id=${id} width="6" height="6" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" style="fill:#A7B8C7;opacity:.8"></circle></pattern></defs>
        <rect x="0" y="0" width=${w} height=${h} fill=${'url(#' + id + ')'} stroke="#16B8A6" stroke-width="1" stroke-dasharray="4 2"></rect>
      </g>`;
    }
    const ev = eventHandlers(o, ctx);
    return svg`<g @click=${ev.click} @pointerdown=${ev.press} @pointerup=${ev.release} style="cursor:pointer">
      <rect x="0" y="0" width=${w} height=${h} fill="transparent" pointer-events="all"></rect>
    </g>`;
  }
  const ev = eventHandlers(o, ctx);
  return svg`<g @click=${ev.click} @pointerdown=${ev.press} @pointerup=${ev.release} style="cursor:pointer">
    <rect x="0" y="0" width=${w} height=${h} rx="4" fill=${String(prop(o, 'fill', ctx) ?? '#2b3a4a')} stroke=${String(prop(o, 'stroke', ctx) ?? '#4a5a6a')} stroke-width=${num(prop(o, 'strokeWidth', ctx), 1)}></rect>
    <text x=${w / 2} y=${h / 2 + 5} text-anchor="middle" fill="#e6e6e6" font-size="13" font-family="Segoe UI, sans-serif">${String(prop(o, 'text', ctx) ?? '')}</text>
  </g>`;
}

def('base:button', (o, ctx) => renderButton(o, ctx, false));
def('base:hotspot', (o, ctx) => renderButton(o, ctx, true));

// ---- faceplate v2: окно с внутренними переменными и привязками экземпляра ----
function resolveVars(type: FaceplateType, bindings: InstanceBindings, tags: TagSource): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const v of type.variables ?? []) {
    const tag = bindings[v.name];
    out[v.name] = tag ? tags.get(tag)?.v : v.default;
  }
  return out;
}

function faceplateDiagnostic(text: string, o: ScreenObject): TemplateResult {
  return svg`<g transform=${`translate(${o.x} ${o.y})`}>
    <rect x="0" y="0" width="240" height="60" fill="#2a1418" stroke="#a33"></rect>
    <text x="10" y="24" fill="#f88" font-size="13">${text}</text></g>`;
}

function renderObject(o: ScreenObject, ctx: Ctx): TemplateResult {
  if (prop(o, 'visible', ctx) === false) return svg``;
  const body = renderObjectBody(o, ctx);
  // мерцание (Flashing в TIA Portal): в окне оператора объект пульсирует прозрачностью, в редакторе — статично
  return !ctx.edit && flashOn(o, ctx) ? svg`<g class="viz-flash">${body}</g>` : body;
}

function renderObjectBody(o: ScreenObject, ctx: Ctx): TemplateResult {
  if (o.type.startsWith('faceplate:')) {
    const name = o.type.slice('faceplate:'.length);
    const type = getFaceplate(name);
    if (!type) return faceplateDiagnostic(`Тип faceplate «${name}» не найден`, o);
    const bindings = (o.bindings ?? {}) as InstanceBindings;
    // Вложенный экземпляр видит переменные внешнего типа: его привязки могут ссылаться на них
    // (faceplate, собранный из выделения, переносит теги в переменные и внутри вложенных экземпляров).
    const nestedTags: TagSource = {
      get: (p) => { const v = ctx.get(p); return v === undefined ? undefined : { v, q: ctx.qual(p), t: 0 }; },
      subscribe: () => () => {},
      write: (p, value) => ctx.write(p, value),
    };
    // Событие внутреннего объекта → события интерфейса типа: действия экземпляра и проброс в интерфейс.
    // Вложенный экземпляр пробрасывает так своё событие интерфейса внешнему типу (цепочка до экрана).
    const childCtx = makeCtx(nestedTags, '', ctx.onWriteError, resolveVars(type, bindings, nestedTags), bindings, ctx.level, ctx.onNeedLevel, (item, event) => {
      const run = (): void => {
        for (const ev of type.events ?? []) {
          if (ev.item !== item || ev.event !== event) continue;
          runActions(o.events?.[ev.name], childCtx);
          ctx.onObjectEvent?.(o.name, ev.name);
        }
      };
      if (needLevel(o, ctx.level) && ctx.onNeedLevel) ctx.onNeedLevel(o.level ?? 0, run);
      else run();
    }, ctx.onWriteOk, { edit: ctx.edit, onOpenScreen: ctx.onOpenScreen, onOpenPopup: ctx.onOpenPopup, onClosePopup: ctx.onClosePopup });
    // Экземпляр занимает ровно область содержимого окна: его верхний левый угол
    // ставится в (x, y), пустые поля окна, в котором редактировался тип, отбрасываются.
    const b = contentBounds(type.objects ?? []);
    const tx = o.x - (b?.x ?? 0), ty = o.y - (b?.y ?? 0);
    const tip = o.tooltip ? svg`<title>${o.tooltip}</title>` : svg``;
    return svg`<g transform=${`translate(${tx} ${ty})`}>${tip}${(type.objects ?? []).map((c) => renderObject(c, childCtx))}</g>`;
  }
  const fn = objects.get(o.type);
  if (!fn) return svg``;
  const tip = o.tooltip ? svg`<title>${o.tooltip}</title>` : svg``;
  return svg`<g transform=${`translate(${o.x} ${o.y})`}>${tip}${fn(o, ctx)}</g>`;
}

/** Все абсолютные пути тегов, на которые ссылается набор объектов. */
function addTagPath(out: Set<string>, path: string, base: string): void {
  if (!path) return;
  // Индекс элемента массива снимается: подписка идёт на поле-массив целиком (Тег.aTemps).
  const abs = (path.startsWith('.') ? base + path : path).replace(/\[\d+\]/g, '');
  if (abs && abs !== '.' && !abs.endsWith('.')) out.add(abs);
}
/** Ссылки на теги в объекте: анимация, динамика (у выражения — каждая ссылка «{…}»), источник значения, событие клика. */
function objectRefs(o: ScreenObject, base: string, out: Set<string>): void {
  const a = o.animation;
  if (a?.kind === 'expression') {
    for (const e of a.expressions ?? []) {
      const refs = expressionRefs(e.source);
      if (refs.length) for (const r of refs) addTagPath(out, r, base);
      else addTagPath(out, e.source, base);
    }
  } else if (a) {
    addTagPath(out, a.source, base);
  }
  for (const d of Object.values(o.dynamics ?? {})) {
    const refs = d.kind === 'expression' ? expressionRefs(d.source) : [];
    if (refs.length) for (const r of refs) addTagPath(out, r, base);
    else addTagPath(out, d.source, base);
  }
  for (const key of ['source', 'props.source']) {
    const ref = o.bindings?.[key];
    if (typeof ref === 'string') addTagPath(out, ref, base);
  }
  const src = o.props?.source;
  if (typeof src === 'string') {
    const refs = expressionRefs(src);
    if (refs.length) for (const r of refs) addTagPath(out, r, base);
    else addTagPath(out, src, base);
  }
  for (const list of Object.values(o.events ?? {})) for (const ev of list ?? []) if (ev.action === 'setTag') addTagPath(out, ev.tag, base);
}
/**
 * Ссылка окна faceplate → путь тега: переменная внутреннего окна подставляется по привязке экземпляра
 * и так до внешнего экрана (ao.Speed.iMode → тег.Speed.iMode, а сама переменная ao → тег).
 */
function resolveFaceplateRef(ref: string, chain: InstanceBindings[]): string | undefined {
  if (!ref || ref.startsWith('.')) return undefined;
  let cur = ref;
  for (let i = chain.length - 1; i >= 0; i--) {
    const root = refRoot(cur);
    const tag = chain[i][root];
    if (!tag) return undefined;
    cur = tag + refRest(cur);
  }
  return cur;
}
/** Пути тегов окна faceplate с цепочкой привязок экземпляров (внешняя → вложенные). */
function collectWindowTags(objects: ScreenObject[], chain: InstanceBindings[], out: Set<string>, depth = 0): void {
  for (const o of objects) {
    const refs = new Set<string>();
    objectRefs(o, '', refs);
    for (const r of refs) { const tag = resolveFaceplateRef(r, chain); if (tag) out.add(tag); }
    if (!o.type.startsWith('faceplate:') || depth >= 8) continue;
    const name = o.type.slice('faceplate:'.length);
    const inner = (o.bindings ?? {}) as InstanceBindings;
    collectWindowTags(getFaceplate(name)?.objects ?? [], [...chain, inner], out, depth + 1);
  }
}
/** все абсолютные пути, на которые ссылается экран, включая экземпляры faceplate. */
export function collectTagPaths(model: ScreenModel): string[] {
  const out = new Set<string>();
  for (const o of model.objects) {
    if (!o.type.startsWith('faceplate:')) { objectRefs(o, '', out); continue; }
    const name = o.type.slice('faceplate:'.length);
    const type = getFaceplate(name);
    const bindings = (o.bindings ?? {}) as InstanceBindings;
    for (const tag of Object.values(bindings)) if (tag) out.add(tag);
    // события экземпляра: тег — переменная типа (через привязку) или абсолютный путь экрана
    const vars = new Set((type?.variables ?? []).map((v) => v.name));
    for (const list of Object.values(o.events ?? {})) {
      for (const ev of list ?? []) {
        if (ev.action !== 'setTag' || !ev.tag) continue;
        const tag = vars.has(refRoot(ev.tag)) ? resolveFaceplateRef(ev.tag, [bindings]) : ev.tag;
        if (tag) addTagPath(out, tag, '');
      }
    }
    if (type) collectWindowTags(type.objects ?? [], [bindings], out);
  }
  return [...out].filter((p) => !p.startsWith('.'));
}

export class ScadaScreen extends LitElement {
  // мерцание (Flashing): объект гаснет и появляется, частота 1 Гц, как в WinCC
  static override styles = css`
    @keyframes viz-flash { 0%, 49.9% { opacity: 1; } 50%, 100% { opacity: .3; } }
    .viz-flash { animation: viz-flash 1s steps(1, end) infinite; }
    svg { display: block; }
  `;
  static override properties = { model: { type: Object }, tags: { type: Object }, vars: { attribute: false }, rev: { type: Number }, tick: { state: true }, grid: { type: Number }, level: { type: Number }, edit: { type: Boolean }, fit: { attribute: false }, onNeedLevel: { attribute: false }, onOpenScreen: { attribute: false }, onOpenPopup: { attribute: false }, onClosePopup: { attribute: false } };
  declare model?: ScreenModel;
  declare tags?: TagSource;
  /** Значения переменных для холста редактора типа faceplate (пример значений). */
  declare vars?: Record<string, unknown>;
  declare rev?: number;
  declare grid?: number;
  declare level?: number;
  declare onWriteError?: (tag: string, e: Error) => void;
  declare onWriteOk?: (tag: string) => void;
  declare onNeedLevel?: (required: number, run: () => void) => void;
  /** Режим редактора: невидимая кнопка рисуется рамкой и сеткой точек. */
  declare edit?: boolean;
  /** Вписывать мнемосхему в размер элемента (редактор); `false` — 1:1 в пикселях экрана (окно оператора). */
  declare fit?: boolean;
  declare onOpenScreen?: (name: string) => void;
  declare onOpenPopup?: (name: string) => void;
  declare onClosePopup?: () => void;
  declare tick: number;
  private unsub?: () => void;
  private readonly gridPat = 'vz' + Math.random().toString(36).slice(2, 8);

  constructor() { super(); this.tick = 0; }

  override connectedCallback(): void {
    super.connectedCallback();
    this.resubscribe();
  }
  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unsub?.();
    this.unsub = undefined;
  }
  private resubscribe(): void {
    this.unsub?.();
    this.unsub = this.tags?.subscribe(() => { this.tick++; });
    this.tick++;
  }
  override updated(changed: Map<string, unknown>): void {
    if (changed.has('tags')) this.resubscribe();
    else if (changed.has('rev')) this.tick++;
  }

  override render(): TemplateResult {
    const m = this.model;
    if (!m || !this.tags) return svg``;
    const g = this.grid ?? 0;
    // 1:1: размеры svg равны размеру экрана, без масштабирования по viewBox
    const one = this.fit === false;
    return svg`<svg viewBox="0 0 ${m.width} ${m.height}" width=${one ? m.width : '100%'} height=${one ? m.height : '100%'}
      preserveAspectRatio=${one ? 'none' : 'xMidYMid meet'} xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y="0" width=${m.width} height=${m.height} fill=${m.background ?? '#0e141a'}></rect>
      ${g > 0 ? svg`<defs><pattern id=${this.gridPat} width=${g} height=${g} patternUnits="userSpaceOnUse"><circle cx="0" cy="0" r="1.6" style=${`fill:${m.gridColor ?? 'var(--mute,#A7B8C7)'};opacity:.5`}/></pattern></defs><rect x="0" y="0" width=${m.width} height=${m.height} fill=${'url(#' + this.gridPat + ')'}></rect>` : svg``}
      ${m.objects.map((o) => renderObject(o, makeCtx(this.tags!, '', this.onWriteError, this.vars, undefined, this.level ?? 0, this.onNeedLevel, undefined, this.onWriteOk, { edit: this.edit, onOpenScreen: this.onOpenScreen, onOpenPopup: this.onOpenPopup, onClosePopup: this.onClosePopup })))}
    </svg>`;
  }
}

if (!customElements.get('scada-screen')) customElements.define('scada-screen', ScadaScreen);

export interface MountOptions {
  onWriteError?: (tag: string, e: Error) => void;
  /** Запись выполнена успешно: тот же тег, что в onWriteError. */
  onWriteOk?: (tag: string) => void;
  /** Текущий уровень доступа пользователя (0 — по умолчанию). */
  level?: number;
  /** Вызывается при клике по объекту с недостаточным уровнем; `run` выполняет действие. */
  onNeedLevel?: (required: number, run: () => void) => void;
  /** Действия события: открыть экран, открыть всплывающее окно, закрыть всплывающее окно. */
  onOpenScreen?: (name: string) => void;
  onOpenPopup?: (name: string) => void;
  onClosePopup?: () => void;
  /** `false` — мнемосхема 1:1 в пикселях экрана (окно оператора); по умолчанию вписывается в контейнер. */
  fit?: boolean;
}

/** Подключить экран к контейнеру. Возвращает отмену и установку уровня. */
export function mountScreen(container: HTMLElement, model: ScreenModel, tags: TagSource, options: MountOptions | ((tag: string, e: Error) => void) = {}): { dispose(): void; setLevel(level: number): void } {
  const opts: MountOptions = typeof options === 'function' ? { onWriteError: options } : options;
  const el = document.createElement('scada-screen') as ScadaScreen;
  el.model = model;
  el.level = opts.level ?? 0;
  el.onNeedLevel = opts.onNeedLevel;
  el.onWriteError = opts.onWriteError;
  el.onWriteOk = opts.onWriteOk;
  el.onOpenScreen = opts.onOpenScreen;
  el.onOpenPopup = opts.onOpenPopup;
  el.onClosePopup = opts.onClosePopup;
  el.fit = opts.fit ?? true;
  el.tags = tags;
  container.append(el);
  return { dispose: () => { el.remove(); }, setLevel: (level: number) => { el.level = level; } };
}
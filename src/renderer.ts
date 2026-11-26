// Рендерер экрана: JSON (формат v1) → один общий SVG.
// Графические объекты — SVG в light DOM общего <svg>; shadow DOM — только на уровне <scada-screen>.
// Источник тегов — общий интерфейс TagSource: в runtime это WebSocket ядра, в редакторе — имитация.
import { LitElement, svg, type TemplateResult } from 'lit';
import { evalBindingExpression } from './expr.js';
import type { Action, Dynamics, ScreenModel, ScreenObject, TagSource } from './model.js';

interface Ctx {
  base: string;
  tags: TagSource;
  get(path: string): unknown;
  qual(path: string): number;
  write(path: string, value: unknown): Promise<void>;
  onWriteError?: (tag: string, e: Error) => void;
}

function makeCtx(tags: TagSource, base: string, onWriteError?: (tag: string, e: Error) => void): Ctx {
  return {
    base,
    tags,
    get(path) { return tags.get(path.startsWith('.') ? base + path : path)?.v; },
    qual(path) { return tags.get(path.startsWith('.') ? base + path : path)?.q ?? 4; },
    write(path, value): Promise<void> { const p = tags.write(path.startsWith('.') ? base + path : path, value); return Promise.resolve(p).then(() => undefined); },
    onWriteError,
  };
}

export function fmt(v: unknown, format?: string): string {
  if (v === undefined || v === null) return '—';
  const m = /^%\.(\d+)f$/.exec(format ?? '');
  if (m) { const n = Number(v); return Number.isFinite(n) ? n.toFixed(Number(m[1])) : '—'; }
  if (format === '%d') { const n = Number(v); return Number.isFinite(n) ? String(Math.trunc(n)) : '—'; }
  return String(v);
}

// Свойство объекта с динамикой: tag | ranges | expression (scada-decisions.md §6.1).
function prop(o: ScreenObject, name: string, ctx: Ctx): unknown {
  const d: Dynamics | undefined = o.dynamics?.[name];
  if (!d) return o.props?.[name];
  if (d.kind === 'tag') return ctx.get(d.source);
  if (d.kind === 'ranges') {
    const v = ctx.get(d.source);
    for (const r of d.ranges ?? []) if (v === r.value) return r.set;
    return d.default ?? o.props?.[name];
  }
  if (d.kind === 'expression') return evalBindingExpression(d.source, (p) => ctx.get(p));
  return o.props?.[name];
}

const num = (v: unknown, d = 0): number => (typeof v === 'number' ? v : d);

// ---- каталог объектов: тип → SVG-фрагмент ----
type RenderFn = (o: ScreenObject, ctx: Ctx) => TemplateResult;
const objects = new Map<string, RenderFn>();
function def(type: string, fn: RenderFn): void { objects.set(type, fn); }

def('base:text', (o, ctx) => svg`<text x="0" y="0" dominant-baseline="text-before-edge" fill=${String(prop(o, 'fill', ctx) ?? '#e6e6e6')}
  font-size=${num(prop(o, 'size', ctx), 16)} font-family="Segoe UI, sans-serif">${String(prop(o, 'text', ctx) ?? '')}</text>`);

def('base:rect', (o, ctx) => svg`<rect x="0" y="0" width=${o.width ?? 0} height=${o.height ?? 0}
  rx=${num(prop(o, 'rx', ctx))} fill=${String(prop(o, 'fill', ctx) ?? '#333')}
  stroke=${String(prop(o, 'stroke', ctx) ?? 'none')} stroke-width=${num(prop(o, 'strokeWidth', ctx), 1)}></rect>`);

def('base:ellipse', (o, ctx) => svg`<ellipse cx=${(o.width ?? 0) / 2} cy=${(o.height ?? 0) / 2}
  rx=${(o.width ?? 0) / 2} ry=${(o.height ?? 0) / 2}
  fill=${String(prop(o, 'fill', ctx) ?? '#333')} stroke=${String(prop(o, 'stroke', ctx) ?? 'none')}
  stroke-width=${num(prop(o, 'strokeWidth', ctx), 1)}></ellipse>`);

def('base:line', (o, ctx) => svg`<line x1="0" y1="0" x2=${o.width ?? 0} y2=${o.height ?? 0}
  stroke=${String(prop(o, 'stroke', ctx) ?? '#888')} stroke-width=${num(prop(o, 'strokeWidth', ctx), 1)}></line>`);

def('base:circle', (o, ctx) => {
  const w = o.width ?? 40, h = o.height ?? 40;
  return svg`<circle cx=${w / 2} cy=${h / 2} r=${Math.min(w, h) / 2}
    fill=${String(prop(o, 'fill', ctx) ?? '#333')} stroke=${String(prop(o, 'stroke', ctx) ?? 'none')}
    stroke-width=${num(prop(o, 'strokeWidth', ctx), 1)}></circle>`;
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
  const v = num(ctx.get(String(o.props?.source ?? '')));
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
  const src = String(o.props?.source ?? '');
  const q = ctx.qual(src);
  const fill = q === 0 ? String(prop(o, 'fill', ctx) ?? '#e6e6e6') : '#7a848e';
  const text = fmt(ctx.get(src), String(o.props?.format ?? '')) + String(o.props?.unit ?? '');
  return svg`<text x="0" y="0" dominant-baseline="text-before-edge" fill=${fill} font-size=${num(prop(o, 'size', ctx), 16)} font-family="Consolas, monospace">${text}</text>`;
});

def('base:bar', (o, ctx) => {
  const v = num(ctx.get(String(o.props?.source ?? '')));
  const min = num(o.props?.min, 0), max = num(o.props?.max, 100);
  const frac = max === min ? 0 : Math.max(0, Math.min(1, (v - min) / (max - min)));
  const w = o.width ?? 100, h = o.height ?? 12;
  return svg`<rect x="0" y="0" width=${w} height=${h} fill="#0a1118" stroke="#3a4a5a" stroke-width="1"></rect>
    <rect x="1" y="1" width=${(w - 2) * frac} height=${h - 2} fill=${String(prop(o, 'fill', ctx) ?? '#2E8B57')}></rect>`;
});

def('base:button', (o, ctx) => {
  const w = o.width ?? 100, h = o.height ?? 30;
  const onClick = (): void => {
    for (const ev of (o.events?.click ?? []) as Action[]) {
      if (ev.action === 'setTag') { void ctx.write(ev.tag, ev.value).catch((e) => { ctx.onWriteError?.(ev.tag, e); }); }
    }
  };
  return svg`<g @click=${onClick} style="cursor:pointer">
    <rect x="0" y="0" width=${w} height=${h} rx="4" fill=${String(prop(o, 'fill', ctx) ?? '#2b3a4a')} stroke="#4a5a6a" stroke-width="1"></rect>
    <text x=${w / 2} y=${h / 2 + 5} text-anchor="middle" fill="#e6e6e6" font-size="13" font-family="Segoe UI, sans-serif">${String(prop(o, 'text', ctx) ?? '')}</text>
  </g>`;
});

// ---- faceplate-виды (§6.2): вид устроен как экран, теги относительные (.rValue, .iMode) ----
interface FaceplateDef { children: ScreenObject[] }
const faceplates = new Map<string, FaceplateDef>();

faceplates.set('AnalogOutput', {
  children: [
    { name: 'bg', type: 'base:rect', x: 0, y: 0, width: 240, height: 150, props: { fill: '#14202b', stroke: '#3a4a5a' } },
    { name: 'title', type: 'base:text', x: 12, y: 22, props: { text: 'Аналоговый выход', fill: '#8fb3d9', size: 13 } },
    { name: 'val', type: 'base:value', x: 12, y: 52, props: { source: '.rValue', format: '%.1f', unit: ' %', size: 24 } },
    { name: 'bar', type: 'base:bar', x: 12, y: 68, width: 216, height: 14, props: { source: '.rValue', min: 0, max: 100 } },
    { name: 'mode', type: 'base:ellipse', x: 12, y: 96, width: 14, height: 14, props: { fill: '#808080' },
      dynamics: { fill: { kind: 'ranges', source: '.iMode', ranges: [{ value: 1, set: '#2E8B57' }, { value: 2, set: '#c9a227' }] } } },
    { name: 'modetxt', type: 'base:text', x: 32, y: 101, props: { text: 'iMode (1=авто, 2=ручн.)', fill: '#8fa3b5', size: 12 } },
    { name: 'btnAuto', type: 'base:button', x: 12, y: 122, width: 96, height: 22, props: { text: 'Авто (1)', fill: '#1d3a2a' },
      events: { click: [{ action: 'setTag', tag: '.iMode', value: 1 }] } },
  ],
});

function renderObject(o: ScreenObject, ctx: Ctx): TemplateResult {
  if (prop(o, 'visible', ctx) === false) return svg``;
  if (o.type.startsWith('faceplate:')) {
    const fp = faceplates.get(o.type.slice('faceplate:'.length));
    if (!fp) return svg``;
    const childCtx = makeCtx(ctx.tags, String(o.props?.tag ?? ''), ctx.onWriteError);
    return svg`<g transform=${`translate(${o.x} ${o.y})`}>${fp.children.map((c) => renderObject(c, childCtx))}</g>`;
  }
  const fn = objects.get(o.type);
  if (!fn) return svg``;
  const rot = o.rotate ?? 0;
  const cx = (o.width ?? 0) / 2, cy = (o.height ?? 0) / 2;
  return svg`<g transform=${`translate(${o.x} ${o.y})${rot ? ` rotate(${rot} ${cx} ${cy})` : ''}`}>${fn(o, ctx)}</g>`;
}

/** Все абсолютные пути тегов, на которые ссылается экран (для подписки одним сообщением, §2.5). */
export function collectTagPaths(model: ScreenModel): string[] {
  const out = new Set<string>();
  const add = (path: string, base: string): void => {
    if (!path) return;
    const abs = path.startsWith('.') ? base + path : path;
    if (abs && abs !== '.' && !abs.endsWith('.')) out.add(abs);
  };
  const walk = (objs: ScreenObject[], base: string): void => {
    for (const o of objs) {
      for (const d of Object.values(o.dynamics ?? {})) add(d.source, base);
      const src = o.props?.source;
      if (typeof src === 'string') add(src, base);
      for (const ev of o.events?.click ?? []) add(ev.tag, base);
      if (o.type.startsWith('faceplate:')) {
        const fp = faceplates.get(o.type.slice('faceplate:'.length));
        if (fp) walk(fp.children, String(o.props?.tag ?? ''));
      }
    }
  };
  walk(model.objects, '');
  return [...out];
}

export class ScadaScreen extends LitElement {
  static override properties = { model: { type: Object }, tags: { type: Object }, rev: { type: Number }, tick: { state: true }, grid: { type: Number } };
  declare model?: ScreenModel;
  declare tags?: TagSource;
  declare rev?: number;
  declare grid?: number;
  declare onWriteError?: (tag: string, e: Error) => void;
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
    return svg`<svg viewBox="0 0 ${m.width} ${m.height}" width="100%" height="100%"
      preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y="0" width=${m.width} height=${m.height} fill=${m.background ?? '#0e141a'}></rect>
      ${g > 0 ? svg`<defs><pattern id=${this.gridPat} width=${g} height=${g} patternUnits="userSpaceOnUse"><circle cx="0" cy="0" r="1.6" style="fill:var(--mute,#A7B8C7);opacity:.5"/></pattern></defs><rect x="0" y="0" width=${m.width} height=${m.height} fill=${'url(#' + this.gridPat + ')'}></rect>` : svg``}
      ${m.objects.map((o) => renderObject(o, makeCtx(this.tags!, o.props?.tag ? String(o.props.tag) : '', this.onWriteError)))}
    </svg>`;
  }
}

if (!customElements.get('scada-screen')) customElements.define('scada-screen', ScadaScreen);

/** Подключить экран к контейнеру. Возвращает отмену (снимает подписку и убирает элемент). */
export function mountScreen(container: HTMLElement, model: ScreenModel, tags: TagSource, onWriteError?: (tag: string, e: Error) => void): { dispose(): void } {
  const el = document.createElement('scada-screen') as ScadaScreen;
  el.model = model;
  el.onWriteError = onWriteError;
  el.tags = tags;
  container.append(el);
  return { dispose: () => { el.remove(); } };
}

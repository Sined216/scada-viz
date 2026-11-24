// Клиентская часть модуля viz в Engineering: узел «Экраны», редактор «Экран» (холст),
// панель «Свойства» и команда «Добавить объект». Подключение — только через договор activate(shell).
import { html, render, svg, type TemplateResult } from 'lit';
import { SHELL_VERSION, type Activate, type CommandContext, type EditorContext, type EditorInstance, type PanelContext, type Shell, type TreeNode } from '@scada/ui-sdk';
import { typeOf, type ScreenModel, type ScreenObject, type TagSource } from './model.js';
import './renderer.js'; // регистрация <scada-screen>

const MODULE_ID = 'viz';
const SCREENS_PREFIX = `modules/${MODULE_ID}/screens/`;
const noopTags: TagSource = { get: () => undefined, subscribe: () => () => {}, write: () => {} };

interface GridSettings { size: number; snap: boolean; show: boolean }
let gridSeq = 0;

function loadGrid(): GridSettings {
  try {
    const raw = localStorage.getItem('viz.grid');
    if (raw) {
      const g = JSON.parse(raw) as Partial<GridSettings>;
      if (typeof g.size === 'number' && g.size >= 1) return { size: Math.round(g.size), snap: g.snap !== false, show: g.show !== false };
    }
  } catch { /* ignore */ }
  return { size: 20, snap: true, show: true };
}
const gridState: GridSettings = loadGrid();
function saveGrid(): void { try { localStorage.setItem('viz.grid', JSON.stringify(gridState)); } catch { /* ignore */ } }

const iconTrash = svg`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 4.5h9M6 4.5v-2h4v2M4.5 4.5l.5 9h6l.5-9"/></svg>`;
const iconGrid = svg`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 2h12v12H2zM8 2v12M2 8h12"/></svg>`;
const iconZoomIn = svg`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9"/></svg>`;
const iconZoomOut = svg`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8h9"/></svg>`;
const iconFit = svg`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 6V2h4M14 6V2h-4M2 10v4h4M14 10v4h-4"/></svg>`;

function cursorOf(id: string): string {
  if (id === 'n' || id === 's') return 'ns-resize';
  if (id === 'e' || id === 'w') return 'ew-resize';
  if (id === 'nw' || id === 'se') return 'nwse-resize';
  return 'nesw-resize';
}

// Иконки объектов тулбокса (16×16, класс .ico — как требует дизайн-система)
const TOOL_ICONS: Record<string, TemplateResult> = {
  'base:line': svg`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 13.5L13.5 2.5"/></svg>`,
  'base:ellipse': svg`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 4.5c3.3 0 6 1.6 6 3.5s-2.7 3.5-6 3.5-6-1.6-6-3.5 2.7-3.5 6-3.5z"/></svg>`,
  'base:circle': svg`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/></svg>`,
  'base:rect': svg`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 3.5h11v9h-11z"/></svg>`,
  'base:text': svg`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 13L8 3l5 10M5 9.5h6"/></svg>`,
  'base:image': svg`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 3.5h11v9h-11zM2.5 10l3-3 2.5 2.5 2-2 3 3"/><circle cx="10.5" cy="6" r="1"/></svg>`,
  'base:value': svg`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 11.5V4.5h3v7M3 8h3M8.5 11.5v-4l3 4v-4"/></svg>`,
  'base:bar': svg`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 3.5h11v9h-11zM5 10.5V7M8 10.5V5.5M11 10.5V8"/></svg>`,
  'base:gauge': svg`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 11.5a5.5 5.5 0 0 1 11 0M8 11.5l3-3.2"/></svg>`,
  'base:button': svg`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 5h11v6h-11z"/></svg>`,
  'faceplate:AnalogOutput': svg`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 3.5h11v9h-11zM5 6h6M5 8.5h6M5 11h3"/></svg>`,
};
// Группы тулбокса — как в TIA Portal: «Базовые объекты» и «Элементы»
const TOOL_GROUPS: Array<{ title: string; types: string[] }> = [
  { title: 'Базовые объекты', types: ['base:line', 'base:ellipse', 'base:circle', 'base:rect', 'base:text', 'base:image'] },
  { title: 'Элементы', types: ['base:value', 'base:bar', 'base:gauge', 'base:button', 'faceplate:AnalogOutput'] },
];

function injectStyles(): void {
  if (document.getElementById('viz-editor-style')) return;
  const s = document.createElement('style');
  s.id = 'viz-editor-style';
  s.textContent = `
  .viz-ed{display:flex;flex-direction:column;min-height:0;flex:1;background:var(--work,#131F2B);color:var(--text,#E2EAF1);font-size:13px;line-height:1.5;font-family:var(--font-ui,system-ui)}
  .viz-toolbar{display:flex;flex-wrap:wrap;gap:6px;padding:8px;border-bottom:1px solid var(--line,#293C4D);background:var(--panel2,#1D2C3B)}
  .viz-toolbar button{padding:5px 10px;background:var(--panel,#172431);color:var(--text,#E2EAF1);border:1px solid var(--line,#293C4D);border-radius:var(--r-sm,4px);cursor:pointer}
  .viz-toolbar button:hover{background:var(--hover,#24394A);border-color:var(--accent,#16B8A6)}
  .viz-toolbar button.on{background:var(--accent,#16B8A6);border-color:var(--accent,#16B8A6);color:var(--accent-fg,#04282B)}
  .viz-toolbar button.icon{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0}
  .viz-toolbar button.icon:disabled{opacity:.4;cursor:not-allowed}
  .viz-canvas{position:relative;flex:1;min-height:0;overflow:auto;background:var(--work,#131F2B);display:flex}
  .viz-workspace{position:relative;margin:auto;flex:0 0 auto}
  .viz-workspace scada-screen{display:block;width:100%;height:100%}
  .viz-overlay{position:absolute;inset:0;width:100%;height:100%;cursor:crosshair}
  .viz-spacer{flex:1}
  .viz-zoom{color:var(--mute,#A7B8C7);font-size:12px;min-width:44px;text-align:center;line-height:28px}
  .viz-toolbox{flex:1;min-height:0;overflow:auto;padding:8px;display:flex;flex-direction:column;gap:10px}
  .viz-tgroup{display:flex;flex-direction:column;gap:6px}
  .viz-tgroup-title{color:var(--mute,#A7B8C7);font-size:12px;font-weight:600;border-bottom:1px solid var(--line,#293C4D);padding-bottom:3px}
  .viz-tgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(62px,1fr));gap:4px}
  .viz-tool{display:flex;flex-direction:column;align-items:center;gap:3px;padding:6px 4px;background:var(--panel2,#1D2C3B);color:var(--text,#E2EAF1);border:1px solid var(--line,#293C4D);border-radius:var(--r-sm,4px);cursor:pointer;font-size:11px}
  .viz-tool:hover{background:var(--hover,#24394A);border-color:var(--accent,#16B8A6)}
  .viz-tool-ico{display:flex;align-items:center;justify-content:center;height:22px;color:var(--text,#E2EAF1)}
  .viz-toolbox .viz-tool-ico svg{width:20px;height:20px}
  .viz-tool-lbl{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
  .viz-hint{padding:4px 8px;color:var(--mute,#A7B8C7);font-size:11px;border-top:1px solid var(--line,#293C4D)}
  .viz-gridset{display:flex;flex-wrap:wrap;align-items:center;gap:14px;padding:6px 8px;border-bottom:1px solid var(--line,#293C4D);background:var(--panel2,#1D2C3B)}
  .viz-gridset-title{color:var(--text,#E2EAF1);font-weight:600;font-size:12px}
  .viz-gridset label{display:flex;align-items:center;gap:5px;color:var(--mute,#A7B8C7);font-size:12px}
  .viz-gridset input[type=number]{width:56px;padding:3px 5px;background:var(--panel,#172431);border:1px solid var(--line,#293C4D);color:var(--text,#E2EAF1);border-radius:var(--r-sm,4px)}
  .viz-props{display:flex;flex-direction:column}
  .viz-props .viz-row{display:grid;grid-template-columns:132px 1fr;align-items:center;gap:8px;margin:6px 0;color:var(--mute,#A7B8C7)}
  .viz-props input{width:100%;box-sizing:border-box;margin:0;padding:4px 6px;background:var(--panel,#172431);border:1px solid var(--line,#293C4D);color:var(--text,#E2EAF1);border-radius:var(--r-sm,4px)}
  .viz-props input:focus{outline:none;border-color:var(--accent,#16B8A6);box-shadow:0 0 0 2px var(--accent-bg,#12363E)}
  .viz-props input[type=color]{width:34px;height:24px;padding:0;border:1px solid var(--line,#293C4D);background:none;flex:none}
  .viz-props .viz-color{display:flex;align-items:center;gap:8px}
  .viz-props .viz-color code{color:var(--mute,#A7B8C7);font-family:var(--font-mono,monospace)}
  .viz-list{flex:1;min-height:0;overflow:auto;padding:8px}
  .viz-list .viz-row{padding:6px 8px;border:1px solid var(--line,#293C4D);border-radius:var(--r-sm,4px);margin-bottom:4px;cursor:pointer;font-family:var(--font-mono,monospace)}
  .viz-list .viz-row:hover{background:var(--hover,#24394A)}
  .viz-new{flex:1;margin-right:6px;padding:5px;background:var(--panel,#172431);border:1px solid var(--line,#293C4D);color:var(--text,#E2EAF1);border-radius:var(--r-sm,4px);font-family:var(--font-mono,monospace)}
  `;
  document.head.append(s);
}

const bbox = (o: ScreenObject): { w: number; h: number } => {
  if (o.type.startsWith('faceplate:')) return { w: 240, h: 150 };
  if (o.type === 'base:text' || o.type === 'base:value') {
    const text = String(o.props?.text ?? o.props?.source ?? '');
    const size = Number(o.props?.size ?? 16);
    return { w: o.width ?? Math.max(20, text.length * size * 0.62), h: o.height ?? size };
  }
  return { w: o.width ?? 20, h: o.height ?? 20 };
};

class ScreenEditor implements EditorInstance {
  readonly element = document.createElement('div');
  private doc!: ScreenModel;
  private base: string | null = null;
  private selected = -1;
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private revision = 0;
  private savedRevision = 0;
  private dragging = false;
  private dragStart = { x: 0, y: 0, ox: 0, oy: 0 };
  private dragBefore = '';
  private resizing: string | null = null;
  private resizeStart = { x: 0, y: 0, ox: 0, oy: 0, ow: 0, oh: 0 };
  private readonly gridId: string;
  private zoom = 1;
  private fit = true;
  private path: string;

  constructor(private ctx: EditorContext, private name: string) {
    if (!/^[\w-]+$/.test(name)) throw new Error(`недопустимое имя экрана: "${name}"`);
    this.path = `${SCREENS_PREFIX}${name}.json`;
    injectStyles();
    this.element.className = 'viz-ed';
    this.element.style.cssText = 'display:flex;flex-direction:column;min-height:0;flex:1';
    this.gridId = `viz-grid-${++gridSeq}`;
  }

  async init(): Promise<this> {
    const f = await this.ctx.project.read(this.path);
    this.doc = f ? JSON.parse(f.content) as ScreenModel : { name: this.name, width: 1280, height: 720, background: '#0e141a', objects: [] };
    this.base = f?.version ?? null;
    this.savedRevision = 0;
    this.paint();
    return this;
  }

  private commit(mutate: () => void): void {
    this.undoStack.push(JSON.stringify(this.doc));
    if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack = [];
    mutate();
    this.revision++;
    this.changed();
  }
  private changed(): void {
    this.ctx.setDirty(this.revision !== this.savedRevision);
    void this.ctx.project.draft(this.path, JSON.stringify(this.doc, null, 2) + '\n');
    this.paint();
    this.ctx.propsChanged();
  }
  private pick(index: number): void {
    this.selected = index;
    this.ctx.select(index >= 0 ? `screen:${this.name}#${this.doc.objects[index].name}` : null);
    this.ctx.propsChanged();
    this.paint();
  }

  addObject(type?: string): void {
    const t = type ?? 'base:rect';
    const def = typeOf(t);
    if (!def) return;
    const o = def.defaults();
    let n = o.name; let i = 2;
    while (this.doc.objects.some((x) => x.name === n)) n = `${o.name}${i++}`;
    o.name = n;
    this.commit(() => { this.doc.objects.push(o); this.selected = this.doc.objects.length - 1; this.clampToScreen(o); });
    this.ctx.propsChanged();
  }
  removeSelected(): void {
    if (this.selected < 0) return;
    this.commit(() => { this.doc.objects.splice(this.selected, 1); this.selected = -1; });
    this.ctx.propsChanged();
  }
  toggleGrid(): void { gridState.show = !gridState.show; saveGrid(); this.paint(); }
  private snapVal(v: number): number {
    return gridState.snap ? Math.round(v / gridState.size) * gridState.size : Math.round(v);
  }
  zoomBy(factor: number): void { this.fit = false; this.zoom = Math.min(8, Math.max(0.1, this.zoom * factor)); this.paint(); }
  fitToWindow(): void { this.fit = true; this.paint(); }
  private workspaceStyle(): string {
    return this.fit ? 'width:100%;height:100%' : `width:${this.doc.width * this.zoom}px;height:${this.doc.height * this.zoom}px`;
  }
  /** Прижать объект к границам экрана (0 ≤ x ≤ ширина−w, 0 ≤ y ≤ высота−h). */
  private clampToScreen(o: ScreenObject): void {
    const { w, h } = bbox(o);
    o.x = Math.min(Math.max(o.x, 0), Math.max(0, this.doc.width - w));
    o.y = Math.min(Math.max(o.y, 0), Math.max(0, this.doc.height - h));
  }

  private toSvg(e: MouseEvent): { x: number; y: number } {
    const svg = this.element.querySelector('.viz-overlay') as SVGSVGElement;
    const r = svg.getBoundingClientRect();
    const vb = svg.viewBox.baseVal;
    const scale = Math.min(r.width / (vb.width || 1), r.height / (vb.height || 1));
    const ox = (r.width - vb.width * scale) / 2, oy = (r.height - vb.height * scale) / 2;
    return { x: (e.clientX - r.left - ox) / scale, y: (e.clientY - r.top - oy) / scale };
  }
  private hit(x: number, y: number): number {
    for (let i = this.doc.objects.length - 1; i >= 0; i--) {
      const o = this.doc.objects[i];
      const { w, h } = bbox(o);
      if (x >= o.x && x <= o.x + w && y >= o.y && y <= o.y + h) return i;
    }
    return -1;
  }
  private onDown = (e: MouseEvent): void => {
    const handle = (e.target as SVGElement | null)?.getAttribute?.('data-handle') ?? null;
    if (handle && this.selected >= 0) {
      const o = this.doc.objects[this.selected];
      const { w, h } = bbox(o);
      const p0 = this.toSvg(e);
      this.resizing = handle;
      this.resizeStart = { x: p0.x, y: p0.y, ox: o.x, oy: o.y, ow: o.width ?? w, oh: o.height ?? h };
      this.dragBefore = JSON.stringify(this.doc);
      window.addEventListener('mousemove', this.onMove);
      window.addEventListener('mouseup', this.onUp);
      e.preventDefault();
      return;
    }
    const p = this.toSvg(e);
    const i = this.hit(p.x, p.y);
    this.pick(i);
    if (i < 0) return;
    const o = this.doc.objects[i];
    this.dragging = true;
    this.dragBefore = JSON.stringify(this.doc);
    this.dragStart = { x: p.x, y: p.y, ox: o.x, oy: o.y };
    window.addEventListener('mousemove', this.onMove);
    window.addEventListener('mouseup', this.onUp);
  };
  private onMove = (e: MouseEvent): void => {
    if (this.resizing && this.selected >= 0) {
      const o = this.doc.objects[this.selected];
      if (o.width === undefined && o.height === undefined) return;
      const p = this.toSvg(e);
      const dx = p.x - this.resizeStart.x, dy = p.y - this.resizeStart.y;
      let { ox, oy, ow, oh } = this.resizeStart;
      if (this.resizing.includes('e')) ow += dx;
      if (this.resizing.includes('s')) oh += dy;
      if (this.resizing.includes('w')) { ow -= dx; ox += dx; }
      if (this.resizing.includes('n')) { oh -= dy; oy += dy; }
      ox = this.snapVal(ox); oy = this.snapVal(oy);
      ow = Math.max(gridState.size, this.snapVal(ow));
      oh = Math.max(gridState.size, this.snapVal(oh));
      ox = Math.max(0, Math.min(ox, this.doc.width - ow));
      oy = Math.max(0, Math.min(oy, this.doc.height - oh));
      o.x = ox; o.y = oy;
      if (o.width !== undefined) o.width = ow;
      if (o.height !== undefined) o.height = oh;
      this.revision++;
      this.paint();
      return;
    }
    if (!this.dragging || this.selected < 0) return;
    const p = this.toSvg(e);
    const o = this.doc.objects[this.selected];
    o.x = this.snapVal(this.dragStart.ox + (p.x - this.dragStart.x));
    o.y = this.snapVal(this.dragStart.oy + (p.y - this.dragStart.y));
    this.clampToScreen(o);
    this.revision++; // перерисовать холст на каждом шаге (объект движется вместе с курсором)
    this.paint();
  };
  private onUp = (): void => {
    if (this.dragging || this.resizing) {
      this.dragging = false;
      this.resizing = null;
      this.undoStack.push(this.dragBefore);
      this.redoStack = [];
      this.revision++;
      this.changed();
    }
    window.removeEventListener('mousemove', this.onMove);
    window.removeEventListener('mouseup', this.onUp);
  };

  private selectionRect(): TemplateResult {
    if (this.selected < 0) return svg``;
    const o = this.doc.objects[this.selected];
    const { w, h } = bbox(o);
    const resizable = o.width !== undefined || o.height !== undefined;
    const hs: Array<[string, number, number]> = [
      ['nw', o.x, o.y], ['n', o.x + w / 2, o.y], ['ne', o.x + w, o.y],
      ['e', o.x + w, o.y + h / 2], ['se', o.x + w, o.y + h],
      ['s', o.x + w / 2, o.y + h], ['sw', o.x, o.y + h], ['w', o.x, o.y + h / 2],
    ];
    return svg`<rect x=${o.x} y=${o.y} width=${w} height=${h} fill="none" style="stroke:var(--accent)" stroke-width="1.5" pointer-events="none"></rect>
      ${resizable ? hs.map(([id, hx, hy]) => svg`<rect data-handle=${id} x=${hx - 3.5} y=${hy - 3.5} width="7" height="7" rx="1" style=${`fill:var(--accent);stroke:var(--panel2,#1D2C3B);cursor:${cursorOf(id)}`} stroke-width="1"></rect>`) : ''}`;
  }

  private view(): TemplateResult {
    return html`<div class="viz-ed">
      <div class="viz-toolbar">
        <button class="icon" title="Удалить выбранный объект" ?disabled=${this.selected < 0} @click=${() => this.removeSelected()}>${iconTrash}</button>
        <button class="icon ${gridState.show ? 'on' : ''}" title="Показать/скрыть сетку" @click=${() => this.toggleGrid()}>${iconGrid}</button>
        <span class="viz-spacer"></span>
        <button class="icon" title="Уменьшить" @click=${() => this.zoomBy(1 / 1.25)}>${iconZoomOut}</button>
        <span class="viz-zoom">${this.fit ? 'Вписать' : `${Math.round(this.zoom * 100)}%`}</span>
        <button class="icon" title="Увеличить" @click=${() => this.zoomBy(1.25)}>${iconZoomIn}</button>
        <button class="icon ${this.fit ? 'on' : ''}" title="Вписать в окно" @click=${() => this.fitToWindow()}>${iconFit}</button>
      </div>
      <div class="viz-canvas">
        <div class="viz-workspace" style=${this.workspaceStyle()}>
          <scada-screen .model=${this.doc} .tags=${noopTags} .rev=${this.revision}></scada-screen>
          <svg class="viz-overlay" viewBox="0 0 ${this.doc.width} ${this.doc.height}"
            @mousedown=${this.onDown}>${gridState.show ? svg`<defs><pattern id=${this.gridId} width=${gridState.size} height=${gridState.size} patternUnits="userSpaceOnUse"><circle cx="0" cy="0" r="1.6" style="fill:var(--mute,#A7B8C7);opacity:.85"/></pattern></defs><rect x="0" y="0" width="100%" height="100%" fill=${'url(#' + this.gridId + ')'} pointer-events="none"/>` : svg``}${this.selectionRect()}</svg>
        </div>
      </div>
      <div class="viz-hint">Клик — выбрать, перетащить — переместить. Слева в «Свойствах» — разделы: без выделения «Размер»/«Фон», у объекта «Положение»/«Внешний вид»/«Событие». Сетка — в настройках «Экраны», объекты — вкладка «Тулбокс» справа.</div>
    </div>`;
  }
  private paint(): void { render(this.view(), this.element); }

  async save(): Promise<void> {
    this.base = await this.ctx.project.write(this.path, JSON.stringify(this.doc, null, 2) + '\n', this.base);
    this.savedRevision = this.revision;
    this.ctx.setDirty(false);
    void this.ctx.project.draft(this.path, null);
  }
  undo(): void {
    const v = this.undoStack.pop();
    if (!v) return;
    this.redoStack.push(JSON.stringify(this.doc));
    this.doc = JSON.parse(v) as ScreenModel;
    this.revision++;
    this.changed();
  }
  redo(): void {
    const v = this.redoStack.pop();
    if (!v) return;
    this.undoStack.push(JSON.stringify(this.doc));
    this.doc = JSON.parse(v) as ScreenModel;
    this.revision++;
    this.changed();
  }
  snapshot(): unknown { return { doc: this.doc }; }
  restore(s: unknown): void {
    const d = (s as { doc?: ScreenModel } | null)?.doc;
    if (!d) return;
    this.doc = d; this.revision++; this.changed();
  }
  revisionOf(): number { return this.revision; }
  discard(): void { void this.ctx.project.draft(this.path, null).catch(() => {}); }
  dispose(): void { window.removeEventListener('mousemove', this.onMove); window.removeEventListener('mouseup', this.onUp); }

  properties(): { sections: Array<{ id: string; title: string; render(el: HTMLElement): void }> } {
    // слева — разделы свойств текущего выделения (экран или конкретный объект), как в TIA Portal
    const o = this.selected >= 0 ? this.doc.objects[this.selected] : null;
    if (o) {
      const secs: Array<{ id: string; title: string; render(el: HTMLElement): void }> = [
        { id: 'pos', title: 'Положение', render: (el: HTMLElement) => this.renderPos(el) },
      ];
      if ((typeOf(o.type)?.props ?? []).length) secs.push({ id: 'look', title: 'Внешний вид', render: (el: HTMLElement) => this.renderStyle(el) });
      if (o.type === 'base:button' && (o.events?.click ?? []).length) secs.push({ id: 'ev', title: 'Событие: клик', render: (el: HTMLElement) => this.renderEvent(el) });
      return { sections: secs };
    }
    return { sections: [
      { id: 'size', title: 'Размер', render: (el: HTMLElement) => this.renderSize(el) },
      { id: 'bg', title: 'Фон', render: (el: HTMLElement) => this.renderLook(el) },
    ] };
  }
  private renderSize(el: HTMLElement): void {
    const toPx = (v: string): number => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= 1 ? n : 1; };
    const set = (key: 'width' | 'height', value: unknown): void => {
      this.undoStack.push(JSON.stringify(this.doc)); this.redoStack = [];
      (this.doc as unknown as Record<string, unknown>)[key] = value;
      this.revision++; this.changed();
    };
    render(html`<div class="viz-props">
      <label class="viz-row"><span>Ширина, px</span><input type="number" min="1" .value=${String(this.doc.width)} @input=${(e: Event) => set('width', toPx((e.target as HTMLInputElement).value))}></label>
      <label class="viz-row"><span>Высота, px</span><input type="number" min="1" .value=${String(this.doc.height)} @input=${(e: Event) => set('height', toPx((e.target as HTMLInputElement).value))}></label>
    </div>`, el);
  }
  private renderLook(el: HTMLElement): void {
    const bg = String(this.doc.background ?? '#0e141a');
    const set = (value: unknown): void => {
      this.undoStack.push(JSON.stringify(this.doc)); this.redoStack = [];
      this.doc.background = value as string; this.revision++; this.changed();
    };
    render(html`<div class="viz-props">
      <label class="viz-row"><span>Фон</span><span class="viz-color"><input type="color" .value=${bg} @input=${(e: Event) => set((e.target as HTMLInputElement).value)}><code>${bg}</code></span></label>
    </div>`, el);
  }
  private renderPos(el: HTMLElement): void {
    const o = this.doc.objects[this.selected];
    if (!o) { render(html`<div class="viz-props mute">Объект не выбран</div>`, el); return; }
    render(html`<div class="viz-props">
      <label class="viz-row"><span>Имя</span><input .value=${o.name} @input=${(e: Event) => this.setField(o, 'name', (e.target as HTMLInputElement).value)}></label>
      <label class="viz-row"><span>X</span><input type="number" .value=${String(o.x)} @input=${(e: Event) => this.setField(o, 'x', Number((e.target as HTMLInputElement).value))}></label>
      <label class="viz-row"><span>Y</span><input type="number" .value=${String(o.y)} @input=${(e: Event) => this.setField(o, 'y', Number((e.target as HTMLInputElement).value))}></label>
      ${o.width !== undefined ? html`<label class="viz-row"><span>Ширина</span><input type="number" .value=${String(o.width)} @input=${(e: Event) => this.setField(o, 'width', Number((e.target as HTMLInputElement).value))}></label>` : html``}
      ${o.height !== undefined ? html`<label class="viz-row"><span>Высота</span><input type="number" .value=${String(o.height)} @input=${(e: Event) => this.setField(o, 'height', Number((e.target as HTMLInputElement).value))}></label>` : html``}
    </div>`, el);
  }
  private renderStyle(el: HTMLElement): void {
    const o = this.doc.objects[this.selected];
    if (!o) { render(html``, el); return; }
    const props = (o.props ??= {});
    const spec = typeOf(o.type)?.props ?? [];
    render(html`<div class="viz-props">${spec.map((s) => {
      const cur = props[s.key];
      if (s.kind === 'color') {
        const v = String(cur ?? '#808080');
        return html`<label class="viz-row"><span>${s.label}</span><span class="viz-color"><input type="color" .value=${v} @input=${(e: Event) => this.setProp(props, s.key, (e.target as HTMLInputElement).value)}><code>${v}</code></span></label>`;
      }
      if (s.kind === 'number') return html`<label class="viz-row"><span>${s.label}</span><input type="number" .value=${String(cur ?? '')} @input=${(e: Event) => this.setProp(props, s.key, Number((e.target as HTMLInputElement).value))}></label>`;
      return html`<label class="viz-row"><span>${s.label}</span><input .value=${String(cur ?? '')} @input=${(e: Event) => this.setProp(props, s.key, (e.target as HTMLInputElement).value)}></label>`;
    })}</div>`, el);
  }
  private renderEvent(el: HTMLElement): void {
      const o = this.doc.objects[this.selected];
      const act = o ? (o.events?.click ?? [])[0] : null;
      if (!act) { render(html``, el); return; }
      render(html`<div class="viz-props">
        <label class="viz-row"><span>Тег записи</span><input .value=${act.tag} @input=${(e: Event) => this.setEventField(act, 'tag', (e.target as HTMLInputElement).value)}></label>
        <label class="viz-row"><span>Значение</span><input .value=${String(act.value)} @input=${(e: Event) => this.setEventField(act, 'value', (e.target as HTMLInputElement).value)}></label>
      </div>`, el);
    }
    private setEventField(act: { tag: string; value: unknown }, key: 'tag' | 'value', value: unknown): void {
      this.undoStack.push(JSON.stringify(this.doc)); this.redoStack = [];
      (act as Record<string, unknown>)[key] = value;
      this.revision++; this.changed();
    }
  private setField(o: ScreenObject, key: string, value: unknown): void {
    const apply = () => {
      (o as unknown as Record<string, unknown>)[key] = value;
      if (key === 'x' || key === 'y') this.clampToScreen(o);
    };
    this.undoStack.push(JSON.stringify(this.doc)); this.redoStack = [];
    apply(); this.revision++; this.changed();
  }
  private setProp(props: Record<string, unknown>, key: string, value: unknown): void {
    this.undoStack.push(JSON.stringify(this.doc)); this.redoStack = [];
    props[key] = value; this.revision++; this.changed();
  }
}

/** Список экранов: создать новый экран (файл modules/viz/screens/<имя>.json) и открыть существующий. */
class ScreensEditor implements EditorInstance {
  readonly element = document.createElement('div');
  private names: string[] = [];
  private newName = '';

  constructor(private ctx: EditorContext) {
    injectStyles();
    this.element.className = 'viz-ed';
    this.element.style.cssText = 'display:flex;flex-direction:column;min-height:0;flex:1';
  }

  async init(): Promise<this> { await this.reload(); return this; }

  private async reload(): Promise<void> {
    const files = await this.ctx.project.list(SCREENS_PREFIX, { draft: true });
    this.names = files
      .filter((f) => f.path.startsWith(SCREENS_PREFIX) && f.path.endsWith('.json'))
      .map((f) => f.path.slice(SCREENS_PREFIX.length, -'.json'.length))
      .sort();
    this.paint();
  }

  private async create(): Promise<void> {
    const name = this.newName.trim();
    if (!name) return;
    if (!/^[\w-]+$/.test(name)) { this.ctx.messages.post({ level: 'error', source: 'Визуализация', text: `недопустимое имя экрана: "${name}"` }); return; }
    if (this.names.includes(name)) { this.ctx.messages.post({ level: 'error', source: 'Визуализация', text: `экран "${name}" уже существует` }); return; }
    const path = `${SCREENS_PREFIX}${name}.json`;
    const doc: ScreenModel = { name, width: 1280, height: 720, background: '#0e141a', objects: [] };
    try {
      await this.ctx.project.write(path, JSON.stringify(doc, null, 2) + '\n', null);
      await this.reload();
      this.ctx.open({ kind: 'viz:screen', id: name });
    } catch (e: any) {
      this.ctx.messages.post({ level: 'error', source: 'Визуализация', text: e?.message ?? String(e) });
    }
  }

  private view(): TemplateResult {
    return html`<div class="viz-ed">
      <div class="viz-toolbar">
        <input class="viz-new" placeholder="Имя нового экрана" .value=${this.newName}
          @input=${(e: Event) => { this.newName = (e.target as HTMLInputElement).value; }}
          @keydown=${(e: KeyboardEvent) => { if (e.key === 'Enter') void this.create(); }}>
        <button @click=${() => void this.create()}>Создать</button>
      </div>
      <div class="viz-gridset">
        <span class="viz-gridset-title">Сетка экранов</span>
        <label><input type="checkbox" .checked=${gridState.show} @change=${(e: Event) => { gridState.show = (e.target as HTMLInputElement).checked; saveGrid(); this.paint(); }}>Показывать</label>
        <label><input type="checkbox" .checked=${gridState.snap} @change=${(e: Event) => { gridState.snap = (e.target as HTMLInputElement).checked; saveGrid(); this.paint(); }}>Привязка</label>
        <label>Шаг, px <input type="number" min="1" max="200" .value=${String(gridState.size)} @change=${(e: Event) => { const n = Math.round(Number((e.target as HTMLInputElement).value)); if (n >= 1) { gridState.size = n; saveGrid(); this.paint(); } }}></label>
      </div>
      <div class="viz-list">
        ${this.names.length
          ? this.names.map((n) => html`<div class="viz-row" @dblclick=${() => this.ctx.open({ kind: 'viz:screen', id: n })}>${n}</div>`)
          : html`<div class="viz-hint">Экранов нет — введите имя и нажмите «Создать».</div>`}
      </div>
    </div>`;
  }
  private paint(): void { render(this.view(), this.element); }

  save(): Promise<void> { return Promise.resolve(); }
  dispose(): void {}
}

export const activate: Activate = (shell: Shell): void => {
  if (shell.version !== SHELL_VERSION) return;
  shell.editors.register('screens', { open: (ctx: EditorContext) => new ScreensEditor(ctx).init() });
  shell.editors.register('screen', { open: (ctx: EditorContext) => new ScreenEditor(ctx, ctx.object.id).init() });
  shell.commands.register('addObject', (c: CommandContext) => {
    const ed = c.editor as ScreenEditor | null;
    if (ed && typeof ed.addObject === 'function') ed.addObject();
  });
  // Тулбокс — вкладка правой панели (рядом с «Библиотеки»); видна только при активном редакторе экрана.
  shell.panels.register('toolbox', {
    title: 'Тулбокс',
    when: 'editor:screen',
    render(el: HTMLElement, active: PanelContext): void {
      const ed = active.editor as ScreenEditor | null;
      render(html`<div class="viz-toolbox">
        ${TOOL_GROUPS.map((g) => html`<div class="viz-tgroup">
          <div class="viz-tgroup-title">${g.title}</div>
          <div class="viz-tgrid">${g.types.map((type) => {
            const t = typeOf(type);
            if (!t) return html``;
            return html`<button class="viz-tool" title=${t.label} @click=${() => ed?.addObject?.(type)}>
              <span class="viz-tool-ico">${TOOL_ICONS[type] ?? ''}</span>
              <span class="viz-tool-lbl">${t.label}</span>
            </button>`;
          })}</div>
        </div>`)}
      </div>`, el);
    },
  });
  // Узел «Экраны» раскрывается как «Типы»/«Теги»: каждый экран — команда, открывающая редактор.
  shell.tree.provide('screens', {
    children: async (): Promise<TreeNode[]> => {
      try {
        const r = await fetch('/api/eng/files?prefix=' + encodeURIComponent('modules/viz/screens/') + '&draft=1');
        if (!r.ok) return [];
        const j = (await r.json()) as { files?: Array<{ path: string }> };
        return (j.files ?? [])
          .filter((f) => f.path.startsWith('modules/viz/screens/') && f.path.endsWith('.json'))
          .map((f) => {
            const name = f.path.slice('modules/viz/screens/'.length, -'.json'.length);
            return { id: `screen:${name}`, title: name, kind: 'command' as const, icon: 'screen', open: { kind: 'viz:screen', id: name } };
          })
          .sort((a, b) => a.title.localeCompare(b.title));
      } catch { return []; }
    },
  });
};

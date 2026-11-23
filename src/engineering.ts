// Клиентская часть модуля viz в Engineering: узел «Экраны», редактор «Экран» (холст),
// панель «Свойства» и команда «Добавить объект». Подключение — только через договор activate(shell).
import { html, render, type TemplateResult } from 'lit';
import { SHELL_VERSION, type Activate, type CommandContext, type EditorContext, type EditorInstance, type PanelContext, type Shell, type TreeNode } from '@scada/ui-sdk';
import { OBJECT_TYPES, typeOf, type ScreenModel, type ScreenObject, type TagSource } from './model.js';
import './renderer.js'; // регистрация <scada-screen>

const noopTags: TagSource = { get: () => undefined, subscribe: () => () => {}, write: () => {} };

interface GridSettings { size: number; snap: boolean; show: boolean }
let gridSeq = 0;

function injectStyles(): void {
  if (document.getElementById('viz-editor-style')) return;
  const s = document.createElement('style');
  s.id = 'viz-editor-style';
  s.textContent = `
  .viz-ed{display:flex;flex-direction:column;min-height:0;flex:1;background:#0e141a;color:#dce6ef;font:13px/1.5 "Segoe UI",sans-serif}
  .viz-toolbar{display:flex;flex-wrap:wrap;gap:6px;padding:8px;border-bottom:1px solid #1c2832;background:#131b23}
  .viz-toolbar button{padding:5px 10px;background:#2b3a4a;color:#e6e6e6;border:1px solid #4a5a6a;border-radius:4px;cursor:pointer}
  .viz-toolbar button.on{background:#2E8B57;border-color:#3fae6d}
  .viz-canvas{position:relative;flex:1;min-height:0;overflow:hidden}
  .viz-canvas scada-screen{display:block;width:100%;height:100%}
  .viz-overlay{position:absolute;inset:0;width:100%;height:100%;cursor:crosshair}
  .viz-toolbox{flex:1;min-height:0;overflow:auto;padding:8px;display:flex;flex-direction:column;gap:6px}
  .viz-tool{display:block;width:100%;box-sizing:border-box;padding:6px 10px;text-align:left;background:#1c2832;color:#dce6ef;border:1px solid #2b3a4a;border-radius:4px;cursor:pointer}
  .viz-tool:hover{background:#253442;border-color:#3fae6d}
  .viz-hint{padding:4px 8px;color:#7a848e;font-size:11px;border-top:1px solid #1c2832}
  .viz-gridset{display:flex;flex-wrap:wrap;gap:14px;padding:6px 8px;border-bottom:1px solid #1c2832;background:#131b23}
  .viz-gridset label{display:flex;align-items:center;gap:5px;color:#8fa3b5;font-size:12px}
  .viz-gridset input[type=number]{width:56px;padding:3px 5px;background:#14202b;border:1px solid #3a4a5a;color:#e6e6e6;border-radius:3px}
  .viz-props label{display:block;margin:8px 0;color:#8fa3b5}
  .viz-props input{display:block;width:100%;box-sizing:border-box;margin-top:3px;padding:5px;background:#14202b;border:1px solid #3a4a5a;color:#e6e6e6;border-radius:3px}
  .viz-props input[type=color]{width:48px;height:28px;padding:0;border:0;background:none}
  .viz-list{flex:1;min-height:0;overflow:auto;padding:8px}
  .viz-row{padding:6px 8px;border:1px solid #1c2832;border-radius:4px;margin-bottom:4px;cursor:pointer}
  .viz-row:hover{background:#1c2832}
  .viz-new{flex:1;margin-right:6px;padding:5px;background:#14202b;border:1px solid #3a4a5a;color:#e6e6e6;border-radius:3px}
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
  private grid: GridSettings = { size: 20, snap: true, show: true };
  private gridOpen = false;
  private readonly gridId: string;
  private path: string;

  constructor(private ctx: EditorContext, private name: string) {
    if (!/^[\w-]+$/.test(name)) throw new Error(`недопустимое имя экрана: "${name}"`);
    this.path = `modules/viz/screens/${name}.json`;
    injectStyles();
    this.element.className = 'viz-ed';
    this.element.style.cssText = 'display:flex;flex-direction:column;min-height:0;flex:1';
    this.gridId = `viz-grid-${++gridSeq}`;
    try {
      const raw = localStorage.getItem('viz.grid');
      if (raw) {
        const g = JSON.parse(raw) as Partial<GridSettings>;
        if (typeof g.size === 'number' && g.size >= 1) this.grid = { size: Math.round(g.size), snap: g.snap !== false, show: g.show !== false };
      }
    } catch { /* нет сохранённых настроек сетки */ }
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
    this.commit(() => { this.doc.objects.push(o); this.selected = this.doc.objects.length - 1; });
    this.ctx.propsChanged();
  }
  removeSelected(): void {
    if (this.selected < 0) return;
    this.commit(() => { this.doc.objects.splice(this.selected, 1); this.selected = -1; });
    this.ctx.propsChanged();
  }
  toggleGrid(): void { this.gridOpen = !this.gridOpen; this.paint(); }
  private snapVal(v: number): number {
    return this.grid.snap ? Math.round(v / this.grid.size) * this.grid.size : Math.round(v);
  }
  private saveGrid(): void {
    try { localStorage.setItem('viz.grid', JSON.stringify(this.grid)); } catch { /* ignore */ }
    this.paint();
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
    if (!this.dragging || this.selected < 0) return;
    const p = this.toSvg(e);
    const o = this.doc.objects[this.selected];
    o.x = this.snapVal(this.dragStart.ox + (p.x - this.dragStart.x));
    o.y = this.snapVal(this.dragStart.oy + (p.y - this.dragStart.y));
    this.revision++; // перерисовать холст на каждом шаге (объект движется вместе с курсором)
    this.paint();
  };
  private onUp = (): void => {
    if (this.dragging) {
      this.dragging = false;
      this.undoStack.push(this.dragBefore);
      this.redoStack = [];
      this.revision++;
      this.changed();
    }
    window.removeEventListener('mousemove', this.onMove);
    window.removeEventListener('mouseup', this.onUp);
  };

  private selectionRect(): TemplateResult {
    if (this.selected < 0) return html``;
    const o = this.doc.objects[this.selected];
    const { w, h } = bbox(o);
    return html`<rect x=${o.x - 3} y=${o.y - 3} width=${w + 6} height=${h + 6} fill="none" stroke="#f1c40f" stroke-width="2" stroke-dasharray="6 3"></rect>`;
  }

  private view(): TemplateResult {
    return html`<div class="viz-ed">
      <div class="viz-toolbar">
        <button ?disabled=${this.selected < 0} @click=${() => this.removeSelected()}>Удалить</button>
        <button class=${this.gridOpen ? 'on' : ''} @click=${() => this.toggleGrid()}>Сетка</button>
      </div>
      ${this.gridOpen ? html`<div class="viz-gridset">
        <label><input type="checkbox" .checked=${this.grid.show} @change=${(e: Event) => { this.grid.show = (e.target as HTMLInputElement).checked; this.saveGrid(); }}>Показывать</label>
        <label><input type="checkbox" .checked=${this.grid.snap} @change=${(e: Event) => { this.grid.snap = (e.target as HTMLInputElement).checked; this.saveGrid(); }}>Привязка</label>
        <label>Шаг, px <input type="number" min="1" max="200" .value=${String(this.grid.size)} @change=${(e: Event) => { const n = Math.round(Number((e.target as HTMLInputElement).value)); if (n >= 1) { this.grid.size = n; this.saveGrid(); } }}></label>
      </div>` : html``}
      <div class="viz-canvas">
        <scada-screen .model=${this.doc} .tags=${noopTags} .rev=${this.revision}></scada-screen>
        <svg class="viz-overlay" viewBox="0 0 ${this.doc.width} ${this.doc.height}"
          @mousedown=${this.onDown}>${this.grid.show ? html`<defs><pattern id=${this.gridId} width=${this.grid.size} height=${this.grid.size} patternUnits="userSpaceOnUse"><path d="M ${this.grid.size} 0 H 0 V ${this.grid.size}" fill="none" stroke="#243342" stroke-width="1"/></pattern></defs><rect x="0" y="0" width="100%" height="100%" fill=${'url(#' + this.gridId + ')'} pointer-events="none"/>` : html``}${this.selectionRect()}</svg>
      </div>
      <div class="viz-hint">Клик — выбрать объект, перетащить — переместить (привязка к сетке — кнопка «Сетка»). Объекты для вставки — во вкладке «Тулбокс» правой панели; свойства — в нижней панели.</div>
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
    return { sections: [{ id: 'obj', title: 'Объект', render: (el) => this.renderProps(el) }] };
  }
  private renderProps(el: HTMLElement): void {
    const o = this.doc.objects[this.selected];
    if (!o) { render(html`<div class="viz-props mute">Объект не выбран</div>`, el); return; }
    const props = (o.props ??= {});
    const spec = typeOf(o.type)?.props ?? [];
    const fields: TemplateResult[] = [
      html`<label>Имя<input value=${o.name} @input=${(e: Event) => this.setField(o, 'name', (e.target as HTMLInputElement).value)}></label>`,
      html`<label>X<input type="number" .value=${String(o.x)} @input=${(e: Event) => this.setField(o, 'x', Number((e.target as HTMLInputElement).value))}></label>`,
      html`<label>Y<input type="number" .value=${String(o.y)} @input=${(e: Event) => this.setField(o, 'y', Number((e.target as HTMLInputElement).value))}></label>`,
    ];
    if (o.width !== undefined) fields.push(html`<label>Ширина<input type="number" .value=${String(o.width)} @input=${(e: Event) => this.setField(o, 'width', Number((e.target as HTMLInputElement).value))}></label>`);
    if (o.height !== undefined) fields.push(html`<label>Высота<input type="number" .value=${String(o.height)} @input=${(e: Event) => this.setField(o, 'height', Number((e.target as HTMLInputElement).value))}></label>`);
    for (const s of spec) {
      const cur = props[s.key];
      const input = s.kind === 'color'
        ? html`<input type="color" .value=${String(cur ?? '#808080')} @input=${(e: Event) => this.setProp(props, s.key, (e.target as HTMLInputElement).value)}>`
        : s.kind === 'number'
          ? html`<input type="number" .value=${String(cur ?? '')} @input=${(e: Event) => this.setProp(props, s.key, Number((e.target as HTMLInputElement).value))}>`
          : html`<input .value=${String(cur ?? '')} @input=${(e: Event) => this.setProp(props, s.key, (e.target as HTMLInputElement).value)}>`;
      fields.push(html`<label>${s.label}${input}</label>`);
    }
    if (o.type === 'base:button') {
      const act = (o.events?.click ?? [])[0];
      if (act) {
        fields.push(html`<label>Тег записи<input .value=${act.tag} @input=${(e: Event) => { act.tag = (e.target as HTMLInputElement).value; this.changed(); }}></label>`);
        fields.push(html`<label>Значение<input .value=${String(act.value)} @input=${(e: Event) => { act.value = (e.target as HTMLInputElement).value; this.changed(); }}></label>`);
      }
    }
    render(html`<div class="viz-props">${fields}</div>`, el);
  }
  private setField(o: ScreenObject, key: string, value: unknown): void {
    const apply = () => { (o as unknown as Record<string, unknown>)[key] = value; };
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
    const files = await this.ctx.project.list('modules/viz/screens/', { draft: true });
    this.names = files
      .filter((f) => f.path.startsWith('modules/viz/screens/') && f.path.endsWith('.json'))
      .map((f) => f.path.slice('modules/viz/screens/'.length, -'.json'.length))
      .sort();
    this.paint();
  }

  private async create(): Promise<void> {
    const name = this.newName.trim();
    if (!name) return;
    if (!/^[\w-]+$/.test(name)) { this.ctx.messages.post({ level: 'error', source: 'Визуализация', text: `недопустимое имя экрана: "${name}"` }); return; }
    if (this.names.includes(name)) { this.ctx.messages.post({ level: 'error', source: 'Визуализация', text: `экран "${name}" уже существует` }); return; }
    const path = `modules/viz/screens/${name}.json`;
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
        ${OBJECT_TYPES.map((t) => html`<button class="viz-tool" title=${t.label} @click=${() => ed?.addObject?.(t.type)}>${t.label}</button>`)}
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

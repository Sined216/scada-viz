// Список типов faceplate в библиотеке проекта. Редактор типа — наследник ScreenEditor (см. engineering.ts):
// палитра, холст, инспектор, слои и выравнивание полностью переиспользуются.
import { html, render, type TemplateResult } from 'lit';
import type { EditorContext, EditorInstance } from '@scada/ui-sdk';
import { type FaceplateType, type FaceplateWindow } from './model.js';
import { FACEPLATES_PREFIX, LIBRARY_PREFIX, wrapFaceplate } from './faceplates.js';

export const emptyType = (name: string): FaceplateType => ({
  name, formatVersion: 2, version: 1,
  variables: [{ name: 'value', dataType: 'String', default: '' }],
  windows: [{ id: 'icon', title: 'Значок', kind: 'icon', width: 240, height: 150, objects: [] }],
});
export const emptyWindow = (n: number): FaceplateWindow => ({ id: `window${n}`, title: 'Окно', kind: 'control', width: 320, height: 220, objects: [] });

/** Список типов faceplate в библиотеке проекта. */
export class FaceplatesEditor implements EditorInstance {
  readonly element = document.createElement('div');
  private names: string[] = [];
  private newName = '';
  constructor(private ctx: EditorContext) {
    this.element.className = 'viz-ed';
    this.element.style.cssText = 'display:flex;flex-direction:column;min-height:0;flex:1';
  }
  async init(): Promise<this> { await this.reload(); return this; }
  private async reload(): Promise<void> {
    const files = await this.ctx.project.list(LIBRARY_PREFIX, { draft: true });
    this.names = files.filter((f) => f.path.startsWith(LIBRARY_PREFIX) && f.path.endsWith('.json'))
      .map((f) => f.path.slice(LIBRARY_PREFIX.length, -'.json'.length)).sort();
    this.paint();
  }
  private async create(): Promise<void> {
    const name = this.newName.trim();
    if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(name)) {
      this.ctx.messages.post({ level: 'error', source: 'Визуализация', text: `недопустимое имя типа: "${name}"` }); return;
    }
    if (this.names.includes(name)) {
      this.ctx.messages.post({ level: 'error', source: 'Визуализация', text: `тип faceplate уже существует: "${name}"` }); return;
    }
    const doc = emptyType(name);
    const mirror = JSON.stringify(doc, null, 2) + '\n';
    const content = JSON.stringify(wrapFaceplate(doc), null, 2) + '\n';
    try {
      await this.ctx.project.write(`${LIBRARY_PREFIX}${name}.json`, content, null);
      await this.ctx.project.write(`${FACEPLATES_PREFIX}${name}.json`, mirror, null);
      await this.reload();
      this.ctx.open({ kind: 'viz:faceplate', id: name });
    } catch (e) { this.ctx.messages.post({ level: 'error', source: 'Визуализация', text: e instanceof Error ? e.message : String(e) }); }
  }
  private renderView(): TemplateResult {
    return html`<div class="viz-toolbar">
        <input class="viz-new" placeholder="Имя нового типа" .value=${this.newName}
          @input=${(e: Event) => { this.newName = (e.target as HTMLInputElement).value; }}
          @keydown=${(e: KeyboardEvent) => { if (e.key === 'Enter') void this.create(); }}>
        <button @click=${() => void this.create()}>${this.ctx.t('faceplate.create')}</button>
      </div>
      <div class="viz-list">${this.names.length
        ? this.names.map((n) => html`<div class="viz-row" @dblclick=${() => this.ctx.open({ kind: 'viz:faceplate', id: n })}>${n}</div>`)
        : html`<div class="viz-hint">Типов нет — введите имя и нажмите «Создать».</div>`}</div>`;
  }
  private paint(): void { render(this.renderView(), this.element); }
  save(): Promise<void> { return Promise.resolve(); }
  dispose(): void {}
}

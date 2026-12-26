// Клиентская часть модуля viz в Engineering: узел «Экраны», редактор «Экран» (холст),
// панель «Свойства», тулбокс объектов и дерево слоёв. Подключение — только через договор activate(shell).
import { html, nothing, render, svg, type TemplateResult } from 'lit';
import { SHELL_VERSION, type Activate, type DialogAnswer, type DialogSpec, type DragPayload, type EditorContext, type EditorInstance, type LibraryItemDoc, type PanelContext, type Shell, type TreeNode, type TreeMenuAction } from '@scada/ui-sdk';
import { migrateAnimations, migrateHotspots, objectEvents, setObjectLevel, typeOf, type Action, type Animation, type Dynamics, type PropSpec, type FaceplateEvent, type FaceplateType, type ScreenModel, type ScreenObject, type TagSource } from './model.js';
import { migrateInstanceBindings, migrateLegacyType, renameBindings, renameVarRefs, validateFaceplate } from './validate.js';
import { fieldLeaves, refRoot, sampleUdt, type ScadaTypeDoc } from './udt.js';
import { faceplateComment, faceplateRequires, FACEPLATES_PREFIX, LIBRARY_PREFIX, getFaceplate, loadScadaTypes, setCatalog, unwrapFaceplate, upsertCatalog, wrapFaceplate, type FaceplateLibraryItem } from './faceplates.js';
import { emptyType } from './faceplate-editor.js';
import { faceplateLibraryKind, exportFaceplate } from './library-kind.js';
import { objectSize } from './bounds.js';
import { groupIntoFaceplate } from './group-faceplate.js';
import './renderer.js'; // регистрация <scada-screen>

const MODULE_ID = 'viz';
const SCREENS_PREFIX = `modules/${MODULE_ID}/screens/`;
const POPUPS_PREFIX = `modules/${MODULE_ID}/popups/`;
const noopTags: TagSource = { get: () => undefined, subscribe: () => () => {}, write: () => {} };

/** Прочитать все типы faceplate проекта в общий каталог (используют редактор экрана и редактор типа). */
async function loadFaceplateCatalog(ctx: EditorContext): Promise<void> {
  let files: Array<{ path: string }>;
  try {
    files = await ctx.project.list(LIBRARY_PREFIX, { draft: true });
  } catch { return; /* список не получен — оставляем прежний каталог: показанные экземпляры не пропадают */ }
  const types = [];
  for (const f of files) {
    if (!f.path.startsWith(LIBRARY_PREFIX) || !f.path.endsWith('.json')) continue;
    try {
      const file = await ctx.project.read(f.path, { draft: true });
      if (!file) continue;
      // в библиотеке может лежать элемент library-item или старый сырой документ типа
      const doc = unwrapFaceplate(JSON.parse(file.content));
      if (doc) types.push(doc);
    } catch { /* один нечитаемый файл не отменяет остальные */ }
  }
  setCatalog(types);
}

async function loadTagTypes(ctx: EditorContext): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  try {
    const files = await ctx.project.list('tags/');
    for (const f of files) {
      if (!f.path.startsWith('tags/') || !f.path.endsWith('.json')) continue;
      const doc = JSON.parse((await ctx.project.read(f.path))?.content ?? '{}') as { tags?: Array<{ name: string; dataType: string }> };
      for (const t of doc.tags ?? []) if (t.name && t.dataType) out.set(t.name, t.dataType);
    }
  } catch { /* без тегов список просто пуст */ }
  return out;
}

/** Поля пользовательских типов SCADA (types/<имя>.json) — для ссылок на поля переменных-UDT. */
async function loadTypeDocs(ctx: EditorContext): Promise<Map<string, ScadaTypeDoc>> {
  const out = new Map<string, ScadaTypeDoc>();
  try {
    const files = await ctx.project.list('types/');
    for (const f of files) {
      if (!f.path.startsWith('types/') || !f.path.endsWith('.json')) continue;
      const doc = JSON.parse((await ctx.project.read(f.path))?.content ?? '{}') as { name?: string; fields?: ScadaTypeDoc['fields'] };
      const name = doc.name || f.path.slice('types/'.length, -'.json'.length);
      out.set(name, { name, fields: doc.fields ?? [] });
    }
  } catch { /* без пользовательских типов остаются примитивы */ }
  return out;
}

interface GridSettings { size: number; snap: boolean; show: boolean }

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
const iconFaceplate = svg`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.5" y="2.5" width="11" height="11" rx="1"/><path d="M5.5 5.5h5v5h-5z"/></svg>`;
const iconGrid = svg`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 2h12v12H2zM8 2v12M2 8h12"/></svg>`;
const iconZoomIn = svg`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9"/></svg>`;
const iconZoomOut = svg`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8h9"/></svg>`;
const iconFit = svg`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 6V2h4M14 6V2h-4M2 10v4h4M14 10v4h-4"/></svg>`;
const iconFront = svg`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 2.5h10M8 13.5V5.5M4.5 9L8 5.5l3.5 3.5"/></svg>`;
const iconBack = svg`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 13.5h10M8 2.5V10.5M4.5 7L8 10.5l3.5-3.5"/></svg>`;
const iconUp = svg`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 12.5V3.5M4 7.5L8 3.5l4 4"/></svg>`;
const iconDown = svg`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M4 8.5l4 4 4-4"/></svg>`;
const iconPencil = svg`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M10.6 2.4l3 3-8.1 8.1H2.5v-3z"/><path d="M9.2 3.8l3 3"/></svg>`;
const iconEye = svg`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.6 8s2.4-4.2 6.4-4.2S14.4 8 14.4 8s-2.4 4.2-6.4 4.2S1.6 8 1.6 8z"/><circle cx="8" cy="8" r="1.8"/></svg>`;
const iconEyeOff = svg`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.6 8s2.4-4.2 6.4-4.2S14.4 8 14.4 8s-2.4 4.2-6.4 4.2S1.6 8 1.6 8z"/><circle cx="8" cy="8" r="1.8"/><path d="M2.6 2.6l10.8 10.8"/></svg>`;
const iconCopy = svg`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1"/><path d="M3.5 10.5h-1v-8h8v1"/></svg>`;
const iconCut = svg`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><circle cx="4.5" cy="11.5" r="2"/><circle cx="11.5" cy="11.5" r="2"/><path d="M5.8 10.2L11 2.5M10.2 10.2L5 2.5"/></svg>`;
const iconPaste = svg`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 3.5h-2v10h9v-10h-2"/><rect x="5.5" y="2.5" width="5" height="2.5" rx="0.5"/></svg>`;
const iconAll = svg`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.5" y="2.5" width="11" height="11" rx="1" stroke-dasharray="3 2"/></svg>`;
/**
 * Буфер обмена редактора: копия выделенных объектов, их левый верхний угол (x, y) и число вставок
 * подряд (сдвиг каждой следующей вставки +20 px). Общий для вкладок экранов, окон и типов faceplate.
 */
const VIZ_CLIP: { objects: ScreenObject[]; x: number; y: number; step: number } = { objects: [], x: 0, y: 0, step: 0 };

/** Число слоёв экрана: «Слой 0» … «Слой 29», как Layer_0… в TIA Portal. Слой 0 — верхний. */
const LAYER_COUNT = 30;
const layerOf = (o: ScreenObject): number => Math.max(0, Math.min(LAYER_COUNT - 1, Math.round(o.layer ?? 0)));
/** Ранг рисования: слой 0 рисуется последним (поверх всех), у слоя 29 ранг 0 — он самый нижний. */
const layerRank = (layer: number): number => LAYER_COUNT - 1 - layer;

function cursorOf(id: string): string {
  if (id === 'p1' || id === 'p2') return 'crosshair';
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
  { title: 'Элементы', types: ['base:value', 'base:bar', 'base:gauge', 'base:button'] },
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
  .viz-tool{display:flex;flex-direction:column;align-items:center;gap:3px;padding:6px 4px;background:var(--panel2,#1D2C3B);color:var(--text,#E2EAF1);border:1px solid var(--line,#293C4D);border-radius:var(--r-sm,4px);cursor:grab;font-size:11px}
  .viz-tool:hover{background:var(--hover,#24394A);border-color:var(--accent,#16B8A6)}
  .viz-tool-ico{display:flex;align-items:center;justify-content:center;height:22px;color:var(--text,#E2EAF1)}
  .viz-toolbox .viz-tool-ico svg{width:20px;height:20px}
  .viz-tool-lbl{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
  .viz-hint{padding:4px 8px;color:var(--mute,#A7B8C7);font-size:11px;border-top:1px solid var(--line,#293C4D)}
  .viz-gridset{display:flex;flex-wrap:wrap;align-items:center;gap:14px;padding:6px 8px;border-bottom:1px solid var(--line,#293C4D);background:var(--panel2,#1D2C3B)}
  .viz-gridset-title{color:var(--text,#E2EAF1);font-weight:600;font-size:12px}
  .viz-gridset label{display:flex;align-items:center;gap:5px;color:var(--mute,#A7B8C7);font-size:12px}
  .viz-gridset input[type=number]{width:56px;padding:3px 5px;background:var(--panel,#172431);border:1px solid var(--line,#293C4D);color:var(--text,#E2EAF1);border-radius:var(--r-sm,4px)}
  .viz-props{display:flex;flex-direction:column;padding:2px 0}
  .viz-props .viz-grp{margin:0 0 5px}
  .viz-props .viz-grp-h{display:flex;align-items:center;gap:4px;padding:3px 0 2px;margin-bottom:2px;font-size:11px;font-weight:600;color:var(--text,#E2EAF1);border-bottom:1px solid var(--line,#293C4D);cursor:pointer;user-select:none}
  .viz-props .viz-grp-h .car{width:10px;flex:none;font-size:10px;color:var(--mute,#A7B8C7)}
  .viz-props .viz-grp.collapsed .viz-grp-b{display:none}
  .viz-props .viz-row{display:grid;grid-template-columns:104px 1fr;align-items:center;gap:5px;min-height:22px;margin:0;padding:1px 0;color:var(--mute,#A7B8C7);font-size:12px;line-height:1.2}
  .viz-props .viz-row>span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right}
  .viz-props .viz-row>span:first-child::after{content:':'}
  .viz-props input,.viz-props select{width:100%;box-sizing:border-box;margin:0;height:22px;padding:0 5px;font:inherit;font-size:12px;line-height:20px;background:var(--panel,#172431);border:1px solid var(--line,#293C4D);color:var(--text,#E2EAF1);border-radius:var(--r-sm,4px)}
  .viz-props input[type=number]{width:64px;flex:none;text-align:left}
  .viz-props input[type=checkbox]{width:14px;height:14px;padding:0;margin:0;accent-color:var(--accent,#16B8A6)}
  .viz-props select{width:150px;max-width:100%;padding-right:2px}
  .viz-props input:focus,.viz-props select:focus{outline:none;border-color:var(--accent,#16B8A6);box-shadow:0 0 0 2px var(--accent-bg,#12363E)}
  .viz-props input[type=color]{width:26px;height:22px;padding:0;border:1px solid var(--line,#293C4D);background:none;flex:none;cursor:pointer;border-radius:var(--r-sm,4px)}
  .viz-props .viz-color{display:flex;align-items:center;gap:4px;min-width:0;height:22px;width:150px;max-width:100%}
  .viz-props .viz-color input.viz-cval{flex:1;min-width:0;font-family:var(--font-mono,monospace)}
  .viz-props .viz-pair-i{display:flex;gap:4px;min-width:0}
  .viz-anim-wrap{overflow-x:auto;margin:3px 0}
  .viz-props .viz-anim-table{width:100%;border-collapse:collapse;font-size:12px;color:var(--mute,#A7B8C7)}
  .viz-props .viz-anim-table th{position:sticky;top:0;z-index:1;background:var(--panel,#172431);font-weight:600;font-size:11px;text-align:left;padding:2px 4px;border-bottom:1px solid var(--line,#293C4D);white-space:nowrap;text-transform:none;letter-spacing:0}
  .viz-props .viz-anim-table td{padding:2px 4px;border-bottom:1px solid var(--line,#293C4D);vertical-align:middle}
  .viz-props .viz-anim-table td.viz-center{text-align:center}
  .viz-props .viz-anim-table td.viz-range{white-space:nowrap;color:var(--text,#E2EAF1)}
  .viz-props .viz-anim-table input.viz-num{width:52px;flex:none;text-align:left}
  .viz-props .viz-anim-table .viz-anim-cell{display:flex;align-items:center;gap:3px;min-width:0;height:22px}
  .viz-props .viz-anim-table .viz-color{width:170px}
  .viz-props .viz-anim-table .viz-color input.viz-cval{min-width:92px;font-size:11px;padding:0 3px}
  .viz-props .viz-anim-table input{font-size:11px}
  .viz-props .viz-anim-table td.viz-mute-cell{color:var(--mute,#A7B8C7);font-style:italic}
  .viz-props .viz-val{color:var(--text,#E2EAF1)}
  .viz-layers{display:flex;flex-direction:column;gap:6px;height:100%;min-height:0;padding:6px;box-sizing:border-box}
  .viz-layers-list{flex:1;min-height:0;overflow:auto;padding:0}
  .viz-lobj.dragging{opacity:.45}
  .viz-drag-ghost{position:fixed;left:0;top:0;z-index:2147483000;pointer-events:none;padding:3px 8px;border-radius:var(--r-sm,4px);font-size:12px;line-height:1.4;white-space:nowrap;background:var(--panel,#172431);color:var(--text,#E2EAF1);border:1px solid var(--accent,#16B8A6);box-shadow:0 6px 18px rgba(0,0,0,.45);transform:translate(14px,12px)}
  body.viz-dragging,body.viz-dragging *{cursor:grabbing!important;-webkit-user-select:none!important;user-select:none!important}
  .viz-layer.cur{background:var(--sel,#1D3A48);box-shadow:inset 2px 0 0 var(--accent,#16B8A6)}
  .viz-layer.off .lab{opacity:.55;text-decoration:line-through}
  .viz-layer .mk{display:inline-flex;align-items:center;color:var(--mute,#A7B8C7)}
  .viz-layer .mk.cur{color:var(--accent,#16B8A6)}
  .viz-layer .mk .ico{width:11px;height:11px}
  .viz-ctx{position:fixed;z-index:2147483000;min-width:210px;padding:4px;display:flex;flex-direction:column;gap:2px;background:var(--panel,#172431);border:1px solid var(--line,#293C4D);border-radius:var(--r-sm,4px);box-shadow:0 10px 28px rgba(0,0,0,.5)}
  .viz-ctx-item{display:flex;align-items:center;gap:8px;padding:5px 8px;background:none;border:0;border-radius:4px;color:var(--text,#E2EAF1);font:inherit;font-size:12px;text-align:left;cursor:pointer}
  .viz-ctx-item:hover{background:var(--hover,#24394A)}
  .viz-ctx-item:disabled{opacity:.4;cursor:not-allowed}
  .viz-ctx-item:disabled:hover{background:none}
  .viz-ctx-item.on{color:var(--accent,#16B8A6)}
  .viz-ctx-item .ico{width:14px;height:14px;flex:none}
  .viz-ctx-title{padding:4px 8px 6px;font-size:11px;color:var(--mute,#A7B8C7);border-bottom:1px solid var(--line,#293C4D);margin-bottom:2px;max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .viz-ctx-sep{height:1px;background:var(--line,#293C4D);margin:3px 4px}
  .viz-layers-list .n{padding-right:8px}
  .viz-lobj .tipo{display:inline-flex;align-items:center;flex:none;margin-right:6px;color:var(--mute,#A7B8C7)}
  .viz-lobj.sel .tipo{color:var(--accent,#16B8A6)}
  .viz-lobj .tipo .ico{width:13px;height:13px}
  .viz-list{flex:1;min-height:0;overflow:auto;padding:8px}
  .viz-list .viz-row{padding:6px 8px;border:1px solid var(--line,#293C4D);border-radius:var(--r-sm,4px);margin-bottom:4px;cursor:pointer;font-family:var(--font-mono,monospace)}
  .viz-list .viz-row:hover{background:var(--hover,#24394A)}
  .viz-new{flex:1;margin-right:6px;padding:5px;background:var(--panel,#172431);border:1px solid var(--line,#293C4D);color:var(--text,#E2EAF1);border-radius:var(--r-sm,4px);font-family:var(--font-mono,monospace)}
  `;
  document.head.append(s);
}

/** Экземпляр faceplate занимает ровно содержимое своего окна-значка: width/height не задают. */
const isFaceplate = (o: ScreenObject): boolean => o.type.startsWith('faceplate:');
/** Подвкладки нижней панели как в TIA Portal. У обычного объекта и экрана — «Свойства», «Анимации», «События», «Тексты». */
const OBJ_TABS: Array<{ id: string; title: string }> = [
  { id: 'props', title: 'Свойства' },
  { id: 'anim', title: 'Анимации' },
  { id: 'events', title: 'События' },
  { id: 'texts', title: 'Тексты' },
];
/** У faceplate (экземпляра и типа) между «Свойствами» и «Анимациями» добавляется «Интерфейс». */
const FP_TABS: Array<{ id: string; title: string }> = [
  { id: 'props', title: 'Свойства' },
  { id: 'iface', title: 'Интерфейс' },
  { id: 'anim', title: 'Анимации' },
  { id: 'events', title: 'События' },
  { id: 'texts', title: 'Тексты' },
];
const bbox = (o: ScreenObject): { w: number; h: number } => objectSize(o);

function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1, dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

// ---- панель свойств: компактные поля как в TIA Portal ----

/** Свёрнутые группы свойств (запоминаются между сессиями, как в TIA Portal). */
function loadFolded(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem('viz.props.fold') ?? '[]') as string[]); } catch { return new Set(); }
}
const foldedGroups = loadFolded();
function saveFolded(): void { try { localStorage.setItem('viz.props.fold', JSON.stringify([...foldedGroups])); } catch { /* ignore */ } }
function toggleGroup(key: string, h: HTMLElement): void {
  const grp = h.parentElement;
  if (!grp) return;
  const closed = grp.classList.toggle('collapsed');
  if (closed) foldedGroups.add(key); else foldedGroups.delete(key);
  const car = h.querySelector('.car');
  if (car) car.textContent = closed ? '▸' : '▾';
  saveFolded();
}
/** Группа полей с заголовком-разделителем и сворачиванием (как «Position & size» в TIA Portal). */
function group(key: string, title: string, body: unknown, cls = ''): TemplateResult {
  const open = !foldedGroups.has(key);
  return html`<div class="viz-grp ${open ? '' : 'collapsed'}" data-grp=${key}>
    <div class="viz-grp-h ${cls}" @click=${(e: Event) => toggleGroup(key, e.currentTarget as HTMLElement)}>
      <span class="car">${open ? '▾' : '▸'}</span>${title}</div>
    <div class="viz-grp-b">${body}</div></div>`;
}

/** hex (#rgb / #rrggbb) → «r, g, b» как в TIA Portal; null — не цвет. */
function hexToRgb(hex: string): string | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  return `${parseInt(h.slice(0, 2), 16)}, ${parseInt(h.slice(2, 4), 16)}, ${parseInt(h.slice(4, 6), 16)}`;
}
/** Значение поля цвета: «182, 182, 182», «#b6b6b6», «b6b6b6», «none» → hex/none; null — не разобрать. */
function parseColorInput(raw: string): string | null {
  const s = raw.trim();
  if (/^none$/i.test(s)) return 'none';
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
  if (hex) {
    let h = hex[1].toLowerCase();
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    return `#${h}`;
  }
  const rgb = /^(\d{1,3})\s*[,;\s]\s*(\d{1,3})\s*[,;\s]\s*(\d{1,3})$/.exec(s);
  if (rgb) {
    const c = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
    if (c.some((n) => n > 255)) return null;
    return `#${c.map((n) => n.toString(16).padStart(2, '0')).join('')}`;
  }
  return null;
}
/** Значение для <input type="color">: только #rrggbb. */
function pickerColor(v: string): string {
  const p = parseColorInput(v);
  return p && p !== 'none' ? p : '#000000';
}
/** Поле цвета: образец + значение в RGB (или hex/none); принять можно и RGB, и hex. */
function colorField(label: string, raw: unknown, fallback: string, set: (v: string) => void, hint?: string): TemplateResult {
  const v = raw === undefined || raw === null || raw === '' ? fallback : String(raw);
  const text = hexToRgb(v) ?? v;
  return html`<label class="viz-row" title=${hint ?? ''}><span>${label}</span><span class="viz-color">
    <input type="color" .value=${pickerColor(v)} @input=${(e: Event) => set((e.target as HTMLInputElement).value)}>
    <input class="viz-cval" .value=${text} @change=${(e: Event) => {
      const input = e.target as HTMLInputElement;
      const p = parseColorInput(input.value);
      if (p === null) { input.value = text; return; }
      set(p);
    }}>
  </span></label>`;
}
/** Числовое поле. */
function numField(label: string, raw: unknown, set: (n: number) => void, opts: { min?: number; max?: number; step?: number; hint?: string; placeholder?: string } = {}): TemplateResult {
  return html`<label class="viz-row" title=${opts.hint ?? ''}><span>${label}</span>
    <input type="number" min=${opts.min ?? nothing} max=${opts.max ?? nothing} step=${opts.step ?? nothing} placeholder=${opts.placeholder ?? nothing}
      .value=${raw === undefined || raw === null ? '' : String(raw)}
      @input=${(e: Event) => set(Number((e.target as HTMLInputElement).value))}></label>`;
}
/** Строка из двух числовых полей (X / Y, Ширина / Высота) — компактнее, как в TIA Portal. */
function pairField(label: string, a: unknown, setA: (n: number) => void, b: unknown, setB: (n: number) => void, hint?: string): TemplateResult {
  const inp = (v: unknown, set: (n: number) => void): TemplateResult => html`<input type="number" .value=${v === undefined || v === null ? '' : String(v)}
    @input=${(e: Event) => set(Number((e.target as HTMLInputElement).value))}>`;
  return html`<div class="viz-row viz-pair" title=${hint ?? ''}><span>${label}</span>
    <span class="viz-pair-i">${inp(a, setA)}${inp(b, setB)}</span></div>`;
}

class ScreenEditor implements EditorInstance {
  readonly element = document.createElement('div');
  protected doc!: ScreenModel;
  protected base: string | null = null;
  /** Выбранные объекты (индексы в doc.objects). Primary — последний добавленный. */
  protected sel = new Set<number>();
  protected get primary(): number { const a = [...this.sel]; return a.length ? a[a.length - 1] : -1; }
  protected undoStack: string[] = [];
  protected redoStack: string[] = [];
  /** Серия сдвигов стрелками одной и той же выборки идёт одной записью в undo. */
  protected nudgeMark: string | null = null;
  /** Идёт сдвиг стрелками: changed() не сбрасывает nudgeMark, пока серия не закончена. */
  protected nudging = false;
  protected revision = 0;
  protected savedRevision = 0;
  /** FR-009: обновляем каталог и перерисовываем экземпляры при сохранении типа в другой вкладке. */
  protected readonly onFaceplateSaved = (): void => {
    void loadFaceplateCatalog(this.ctx).then(() => { this.paint(); this.ctx.propsChanged(); });
  };
  /** Диалог оболочки (имя нового типа faceplate); назначает модуль при открытии вкладки. */
  dialog: ((spec: DialogSpec) => Promise<DialogAnswer>) | null = null;
  /** Типы тегов проекта — для фильтрации тегов при привязке экземпляра faceplate. */
  private tagTypes = new Map<string, string>();
  private dragging = false;
  private dragStart = { x: 0, y: 0 };
  private dragOrig: Array<{ i: number; x: number; y: number }> = [];
  private dragBefore = '';
  private marquee: { x1: number; y1: number; x2: number; y2: number } | null = null;
  private resizing: string | null = null;
  private resizeStart = { x: 0, y: 0, ox: 0, oy: 0, ow: 0, oh: 0 };
  /** Активный слой: в него добавляются новые объекты и переносятся выделенные. */
  private curLayer = 0;
  /** Свёрнутые слои в дереве (по умолчанию развёрнуты — как дерево слева). */
  private collapsed = new Set<number>();
  /** Слой под курсором при перетаскивании объекта. */
  private dropLayer: number | null = null;
  /** Индекс перетаскиваемого объекта (строка в дереве притухает). */
  private dragIndex: number | null = null;
  /** Подпись, которая едет за курсором при перетаскивании. */
  private ghost: HTMLElement | null = null;
  /** Скрытые слои: объекты не рисуются и не выделяются мышью. */
  private hiddenLayers = new Set<number>();
  /** Открытое контекстное меню слоя и его обработчики закрытия. */
  private ctxMenu: HTMLElement | null = null;
  private ctxOff: { away: (ev: PointerEvent) => void; esc: (ev: KeyboardEvent) => void } | null = null;
  /** Подключение приёма бросков на холст (отключение при dispose). */
  private offDrop: (() => void) | null = null;
  /** Обработчик броска элемента библиотеки; назначает модуль при открытии вкладки. */
  libraryDrop: ((p: DragPayload, e: DragEvent) => void | Promise<void>) | null = null;
  get currentLayer(): number { return this.curLayer; }
  get hasSelection(): boolean { return this.sel.size > 0; }
  private zoom = 1;
  private fit = true;
  protected path: string;
  /** Документ — всплывающее окно (popups/): в свойствах доступны заголовок и верхняя панель. */
  protected readonly isPopup: boolean;
  /** Имена экранов проекта — цели действия «Открыть окно». */
  protected screenNames: string[] = [];
  /** Имена всплывающих окон проекта — цели действий «Открыть/Закрыть всплывающее окно». */
  protected popupNames: string[] = [];

  constructor(protected ctx: EditorContext, protected name: string, opts: { path?: string; pattern?: RegExp; popup?: boolean } = {}) {
    if (!(opts.pattern ?? /^[\w-]+$/).test(name)) throw new Error(`недопустимое имя документа: "${name}"`);
    this.path = opts.path ?? (opts.popup ? `${POPUPS_PREFIX}${name}.json` : `${SCREENS_PREFIX}${name}.json`);
    this.isPopup = opts.popup === true;
    injectStyles();
    this.element.className = 'viz-ed';
    this.element.style.cssText = 'display:flex;flex-direction:column;min-height:0;flex:1';
  }

  async init(): Promise<this> {
    await loadFaceplateCatalog(this.ctx);
    this.tagTypes = await loadTagTypes(this.ctx);
    await this.loadActionTargets();
    // рабочая версия проекта (draft — полная копия work/); сохранённый файл рабочей папки — только для отметки «изменено»
    const f = await this.ctx.project.read(this.path);
    const s = await this.ctx.project.read(this.path, { saved: true }).catch(() => null);
    const content: string | null = f ? f.content : null;
    this.doc = content ? JSON.parse(content) as ScreenModel : this.isPopup ? emptyPopup(this.name) : emptyScreen(this.name);
    this.doc.objects ??= [];
    let dirty = false;
    if (content !== null) {
      try { dirty = !s || JSON.stringify(JSON.parse(s.content)) !== JSON.stringify(this.doc); } catch { dirty = true; }
    }
    // устаревшая невидимая кнопка base:hotspot становится кнопкой со свойством invisible
    if (migrateHotspots(this.doc.objects)) dirty = true;
    // анимации свойств старого формата (dynamics) переносятся в одну анимацию внешнего вида (animation)
    if (migrateAnimations(this.doc.objects)) dirty = true;
    // FR-014: миграция старых экземпляров faceplate v1 (props.tag → bindings)
    this.doc.objects = this.doc.objects.map((o) => {
      if (!o.type.startsWith('faceplate:')) return o;
      // размер экземпляра задаёт содержимое окна-значка: устаревшие width/height не храним
      if (o.width !== undefined || o.height !== undefined) { o = { ...o }; delete o.width; delete o.height; }
      if (o.bindings && Object.keys(o.bindings).length) return o;
      const type = getFaceplate(o.type.slice('faceplate:'.length));
      return type ? migrateInstanceBindings(o, type) : o;
    });
    // слои: нормализуем и держим массив объектов упорядоченным по слою — порядок массива и есть z-порядок
    this.doc.objects.forEach((o) => { o.layer = layerOf(o); });
    this.normalizeLayers();
    window.addEventListener('viz-faceplate-saved', this.onFaceplateSaved);
    document.addEventListener('keydown', this.onKey);
    this.base = f?.version ?? null;
    this.revision = dirty ? 1 : 0;
    this.savedRevision = 0;
    this.ctx.setDirty(dirty);
    this.paint();
    this.bindDrop();
    return this;
  }
  /** Приём бросков: объект из тулбокса и элемент библиотеки. */
  protected bindDrop(): void {
    this.offDrop?.();
    this.offDrop = this.ctx.acceptDrop(this.element, ['library', 'viz-tool'], (p, e) => {
      if (p.kind === 'viz-tool') { this.addObject(p.ref, this.dropPoint(e)); this.repaintSoon(); return; }
      if (this.libraryDrop) void this.libraryDrop(p, e);
    });
  }
  /**
   * Перерисовать холст в следующем кадре после броска: браузер может не перерисовать DOM, изменённый
   * внутри drop/dragend, до следующего действия пользователя — экземпляр «исчезал» до клика.
   */
  repaintSoon(): void { requestAnimationFrame(() => { this.paint(); }); }
  /** Стабильная сортировка объектов: по слою (слой 0 — верхний, рисуется последним), внутри слоя порядок сохраняется. */
  protected normalizeLayers(): void {
    const idx = this.doc.objects.map((o, i) => ({ o, i }));
    idx.sort((a, b) => layerRank(layerOf(a.o)) - layerRank(layerOf(b.o)) || a.i - b.i);
    this.doc.objects = idx.map((x) => x.o);
  }

  protected commit(mutate: () => void): void {
    this.nudgeMark = null;
    this.undoStack.push(JSON.stringify(this.doc));
    if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack = [];
    mutate();
    this.revision++;
    this.changed();
  }
  /** Путь и содержимое черновика: наследник типа пишет в библиотеку весь документ типа. */
  protected draftPath(): string { return this.path; }
  protected draftContent(): string { return JSON.stringify(this.doc, null, 2) + '\n'; }
  protected changed(): void {
    if (!this.nudging) this.nudgeMark = null; // любая правка, кроме сдвига стрелками, закрывает серию
    this.ctx.setDirty(this.revision !== this.savedRevision);
    void this.ctx.project.draft(this.draftPath(), this.draftContent());
    this.paint();
    this.ctx.propsChanged();
    this.notifyLayers();
  }
  /** Перерисовать панель «Слои» (правая панель): она не подписана на каналы оболочки. */
  private notifyLayers(): void { window.dispatchEvent(new Event('viz-doc')); }
  /** Индекс вставки в конец блока слоя (массив упорядочен по рангу слоя). */
  private layerEndOf(arr: ScreenObject[], layer: number): number {
    let at = 0;
    const r = layerRank(layer);
    for (let i = 0; i < arr.length; i++) if (layerRank(layerOf(arr[i])) <= r) at = i + 1;
    return at;
  }
  /** Индекс вставки в начало блока слоя. */
  private layerStartOf(arr: ScreenObject[], layer: number): number {
    const r = layerRank(layer);
    const i = arr.findIndex((o) => layerRank(layerOf(o)) >= r);
    return i < 0 ? arr.length : i;
  }
  /** Объекты слоя (снизу вверх) с индексами в doc.objects. */
  objectsInLayer(layer: number): Array<{ i: number; name: string; type: string }> {
    const out: Array<{ i: number; name: string; type: string }> = [];
    this.doc.objects.forEach((o, i) => { if (layerOf(o) === layer) out.push({ i, name: o.name, type: o.type }); });
    return out;
  }
  private pickOne(index: number): void {
    this.nudgeMark = null;
    this.sel.clear();
    if (index >= 0) this.sel.add(index);
    this.afterSelect();
  }
  /** Выбрать один объект (для панели «Слои»). */
  selectOnly(index: number): void { this.pickOne(index); }
  isSelected(index: number): boolean { return this.sel.has(index); }
  private afterSelect(): void {
    const p = this.primary;
    const o = p >= 0 ? this.doc.objects[p] : null;
    this.ctx.select(o ? `screen:${this.name}#${o.name}` : null);
    this.ctx.propsChanged();
    this.paint();
    this.notifyLayers();
  }

  addObject(type?: string, at?: { x: number; y: number } | null): void {
    const t = type ?? 'base:rect';
    const def = typeOf(t);
    if (!def) return;
    const o = def.defaults();
    let n = o.name; let i = 2;
    while (this.doc.objects.some((x) => x.name === n)) n = `${o.name}${i++}`;
    o.name = n;
    o.layer = this.curLayer;
    if (at) { o.x = this.snapVal(at.x); o.y = this.snapVal(at.y); }
    this.commit(() => {
      const at = this.layerEndOf(this.doc.objects, this.curLayer);
      this.doc.objects.splice(at, 0, o);
      this.sel = new Set([at]);
      this.clampToScreen(o);
    });
  }
  removeSelected(): void {
    if (!this.sel.size) return;
    this.commit(() => { this.doc.objects = this.doc.objects.filter((_, i) => !this.sel.has(i)); this.sel.clear(); });
  }
  /** Свободное имя объекта: к занятому имени добавляется 2, 3, … */
  private uniqueName(base: string): string {
    if (!this.doc.objects.some((o) => o.name === base)) return base;
    for (let k = 2; ; k++) {
      const nm = `${base}${k}`;
      if (!this.doc.objects.some((o) => o.name === nm)) return nm;
    }
  }
  /** Записать выделенные объекты в буфер обмена редактора. */
  private clipSelected(): boolean {
    const objs = [...this.sel].sort((a, b) => a - b)
      .map((i) => this.doc.objects[i]).filter((o): o is ScreenObject => !!o);
    if (!objs.length) return false;
    const copies = objs.map((o) => JSON.parse(JSON.stringify(o)) as ScreenObject);
    const lefts = copies.map((o) => { const { w } = bbox(o); return Math.min(o.x, o.x + w); });
    const tops = copies.map((o) => { const { h } = bbox(o); return Math.min(o.y, o.y + h); });
    VIZ_CLIP.objects = copies;
    VIZ_CLIP.x = Math.min(...lefts);
    VIZ_CLIP.y = Math.min(...tops);
    VIZ_CLIP.step = 0;
    return true;
  }
  /** Есть ли что вставлять (буфер обмена редактора не пуст). */
  hasClipboard(): boolean { return VIZ_CLIP.objects.length > 0; }
  /** Копировать выделенное (Ctrl+C). */
  copySelected(): boolean { return this.clipSelected(); }
  /** Вырезать выделенное (Ctrl+X): в буфер обмена и удалить с экрана. */
  cutSelected(): void {
    if (!this.clipSelected()) return;
    this.removeSelected();
  }
  /**
   * Вставить из буфера обмена (Ctrl+V). Без точки — со сдвигом 20 px (каждая следующая вставка ещё +20);
   * с точкой — левым верхним углом объекта в эту точку (правой кнопкой по холсту).
   */
  pasteClipboard(at?: { x: number; y: number } | null): void {
    const clip = VIZ_CLIP;
    if (!clip.objects.length) return;
    const dx = at ? at.x - clip.x : 20 * (clip.step + 1);
    const dy = at ? at.y - clip.y : 20 * (clip.step + 1);
    if (!at) clip.step++; // счётчик серии растёт только у вставок без точки (Ctrl+V)
    const placed: ScreenObject[] = [];
    this.commit(() => {
      for (const src of clip.objects) {
        const o = JSON.parse(JSON.stringify(src)) as ScreenObject;
        o.name = this.uniqueName(o.name);
        o.x = this.snapVal(o.x + dx);
        o.y = this.snapVal(o.y + dy);
        o.layer = layerOf(o);
        this.doc.objects.splice(this.layerEndOf(this.doc.objects, o.layer), 0, o);
        placed.push(o);
      }
      this.sel = new Set(placed.map((o) => this.doc.objects.indexOf(o)));
      for (const o of placed) this.clampToScreen(o);
    });
  }
  /** Дублировать выделенное (Ctrl+D): копия со сдвигом 20 px; буфер обмена не меняется. */
  duplicateSelected(): void {
    if (!this.sel.size) return;
    const keep = { objects: VIZ_CLIP.objects, x: VIZ_CLIP.x, y: VIZ_CLIP.y, step: VIZ_CLIP.step };
    if (!this.clipSelected()) return;
    this.pasteClipboard();
    VIZ_CLIP.objects = keep.objects; VIZ_CLIP.x = keep.x; VIZ_CLIP.y = keep.y; VIZ_CLIP.step = keep.step;
  }
  /** Выделить все объекты видимых слоёв (Ctrl+A). */
  selectAll(): void {
    this.nudgeMark = null;
    this.sel = new Set(this.doc.objects.map((_, i) => i).filter((i) => !this.hiddenLayers.has(layerOf(this.doc.objects[i]))));
    this.afterSelect();
  }
  /** Снимок состояния для отмены перед первой правкой серии (наследник со своим undo переопределяет). */
  protected undoSnapshot(): void {
    this.undoStack.push(JSON.stringify(this.doc));
    if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack = [];
  }
  /** Сдвинуть выделенное стрелками: 1 px, с Shift — 10 px. Серия сдвигов — одна запись в undo. */
  nudge(dx: number, dy: number): void {
    if (!this.sel.size) return;
    const moved: Array<{ o: ScreenObject; x: number; y: number }> = [];
    for (const i of this.sel) {
      const o = this.doc.objects[i];
      if (!o) continue;
      const x = o.x; const y = o.y;
      o.x += dx; o.y += dy;
      this.clampToScreen(o);
      moved.push({ o, x, y });
    }
    // всё выделение упёрлось в границу экрана — сдвига нет, запись отмены не нужна
    if (!moved.some((v) => v.o.x !== v.x || v.o.y !== v.y)) return;
    const key = [...this.sel].sort((a, b) => a - b).join(',');
    if (this.nudgeMark !== key) {
      this.nudgeMark = key;
      this.undoSnapshot();
    }
    this.nudging = true;
    try { this.revision++; this.changed(); } finally { this.nudging = false; }
  }
  /**
   * Горячие клавиши редактора (работают только у видимой вкладки и не в полях ввода):
   * Ctrl+C/X/V/D, Delete, Ctrl+A, Esc — снять выделение, стрелки — сдвиг (Ctrl+Z/Y — оболочка).
   */
  protected onKey = (e: KeyboardEvent): void => {
    if (e.defaultPrevented || !this.isActive()) return;
    if (document.querySelector('.overlay')) return; // открыт модальный диалог или оверлей оболочки (например, «Модули»)
    const t = e.target as HTMLElement | null;
    if (t && typeof t.closest === 'function' && t.closest('input, textarea, select, [contenteditable="true"]')) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    // буквы — по физической клавише (e.code): в русской раскладке e.key равен 'с'/'ч'/'м'/'в'/'ф'
    const letter = e.code.startsWith('Key') ? e.code.slice(3).toLowerCase() : key;
    if (mod && !e.altKey) {
      if (letter === 'c' && this.sel.size) { e.preventDefault(); this.copySelected(); return; }
      if (letter === 'x' && this.sel.size) { e.preventDefault(); this.cutSelected(); return; }
      if (letter === 'v' && this.hasClipboard()) { e.preventDefault(); this.pasteClipboard(); return; }
      if (letter === 'd' && this.sel.size) { e.preventDefault(); this.duplicateSelected(); return; }
      if (letter === 'a') { e.preventDefault(); this.selectAll(); return; }
      // Ctrl+Z / Ctrl+Y обрабатывает оболочка (вызывает undo()/redo() активного редактора) — здесь не дублируем
      return;
    }
    if (e.altKey) return;
    if (key === 'delete' || key === 'backspace') {
      if (this.sel.size) { e.preventDefault(); this.removeSelected(); }
      return;
    }
    if (key === 'escape') {
      if (this.sel.size) { e.preventDefault(); this.pickOne(-1); }
      return;
    }
    if (key.startsWith('arrow') && this.sel.size) {
      e.preventDefault();
      const d = e.shiftKey ? 10 : 1;
      const dx = key === 'arrowleft' ? -d : key === 'arrowright' ? d : 0;
      const dy = key === 'arrowup' ? -d : key === 'arrowdown' ? d : 0;
      this.nudge(dx, dy);
    }
  };
  /** Вкладка редактора активна и видима (скрытые вкладки горячие клавиши не перехватывают). */
  private isActive(): boolean {
    if (!this.element.isConnected) return false;
    const r = this.element.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }
  /** Создать тип faceplate из выделенных объектов и заменить их экземпляром; ссылки на теги удаляются. */
  async createFaceplateFromSelection(): Promise<void> {
    const indices = [...this.sel].sort((a, b) => a - b).filter((i) => !!this.doc.objects[i]);
    if (!indices.length) return;
    const fail = (text: string): void => { this.ctx.messages.post({ level: 'error', source: 'Визуализация', text }); };
    let names: string[] = [];
    try {
      const files = await this.ctx.project.list(LIBRARY_PREFIX, { draft: true });
      names = files.filter((f) => f.path.startsWith(LIBRARY_PREFIX) && f.path.endsWith('.json'))
        .map((f) => f.path.slice(LIBRARY_PREFIX.length, -'.json'.length));
    } catch { /* список не получен — имя всё равно проверит запись */ }
    let n = 1;
    while (names.includes(`faceplate${n}`)) n++;
    const answer = await this.dialog?.({
      title: 'Создать faceplate из выделения',
      text: `Объектов в выделении: ${indices.length}. Ссылки на теги (свойства, динамика, запись по клику) будут удалены.`,
      fields: [{ id: 'name', label: 'Имя типа', value: `faceplate${n}` }],
      buttons: [{ id: 'ok', label: 'Создать', primary: true }, { id: 'cancel', label: 'Отмена' }],
    });
    if (answer?.button !== 'ok') return;
    const name = (answer.values.name ?? '').trim();
    if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(name)) { fail(`недопустимое имя типа: «${name}»`); return; }
    if (names.includes(name)) { fail(`тип faceplate «${name}» уже есть в библиотеке проекта`); return; }
    const objects = indices.map((i) => this.doc.objects[i]);
    let group: ReturnType<typeof groupIntoFaceplate>;
    try {
      group = groupIntoFaceplate(name, objects);
    } catch (e) { fail(e instanceof Error ? e.message : String(e)); return; }
    const { type, instance } = group;
    const bad = validateFaceplate(type).filter((m) => m.level === 'error');
    if (bad.length) { fail(`новый тип не проходит проверку: ${bad[0].message}`); return; }
    try {
      await this.ctx.project.draft(`${LIBRARY_PREFIX}${name}.json`, JSON.stringify(wrapFaceplate(type), null, 2) + '\n');
      await this.ctx.project.draft(`${FACEPLATES_PREFIX}${name}.json`, JSON.stringify(type, null, 2) + '\n');
    } catch (e) { fail(e instanceof Error ? e.message : String(e)); return; }
    upsertCatalog([type]);
    window.dispatchEvent(new CustomEvent('viz-faceplate-saved', { detail: { name, version: type.version } }));
    const at = indices[indices.length - 1];
    const layer = layerOf(objects[objects.length - 1]);
    this.commit(() => {
      const chosen = new Set(objects);
      let nm = name;
      for (let k = 2; this.doc.objects.some((o) => o.name === nm); k++) nm = `${name}${k}`;
      instance.name = nm;
      instance.layer = layer;
      const rest = this.doc.objects.filter((o) => !chosen.has(o));
      const pos = this.doc.objects.slice(0, at).filter((o) => !chosen.has(o)).length;
      rest.splice(pos, 0, instance);
      this.doc.objects = rest;
      this.sel = new Set([pos]);
    });
    this.ctx.messages.post({ level: 'info', source: 'Визуализация', text: `создан faceplate «${name}»: объектов ${objects.length}, ссылки на теги удалены` });
  }
  /** Порядок отображения внутри слоя: выделенные — в начало/конец своего слоя. */
  reorder(mode: 'front' | 'back'): void {
    if (!this.sel.size) return;
    this.commit(() => {
      const chosen = [...this.sel].sort((a, b) => a - b)
        .map((i) => this.doc.objects[i]).filter((o): o is ScreenObject => !!o);
      if (!chosen.length) return;
      const rest = this.doc.objects.filter((o) => !chosen.includes(o));
      for (const o of chosen) {
        const at = mode === 'front' ? this.layerEndOf(rest, layerOf(o)) : this.layerStartOf(rest, layerOf(o));
        rest.splice(at, 0, o);
      }
      this.doc.objects = rest;
      this.sel = new Set(chosen.map((o) => this.doc.objects.indexOf(o)));
    });
  }
  /** Сдвинуть выделенные на один шаг выше/ниже в пределах слоя. */
  moveZ(dir: -1 | 1): void {
    if (!this.sel.size) return;
    this.commit(() => {
      const chosen = [...this.sel].sort((a, b) => (dir > 0 ? b - a : a - b))
        .map((i) => this.doc.objects[i]).filter((o): o is ScreenObject => !!o);
      if (!chosen.length) return;
      for (const o of chosen) {
        const i = this.doc.objects.indexOf(o);
        const j = i + dir;
        if (i < 0 || j < 0 || j >= this.doc.objects.length) continue;
        if (layerOf(this.doc.objects[j]) !== layerOf(o)) continue;
        this.doc.objects[i] = this.doc.objects[j];
        this.doc.objects[j] = o;
      }
      this.sel = new Set(chosen.map((o) => this.doc.objects.indexOf(o)));
    });
  }
  /** Сделать слой активным: в него попадут новые объекты (выделение не меняется). */
  setLayer(layer: number): void {
    this.curLayer = Math.max(0, Math.min(LAYER_COUNT - 1, layer));
    this.notifyLayers();
  }
  /** Свернуть/развернуть слой в дереве (треугольник — только у слоёв с объектами). */
  toggleLayer(layer: number): void {
    if (this.collapsed.has(layer)) this.collapsed.delete(layer); else this.collapsed.add(layer);
    this.notifyLayers();
  }
  /** Перенести объекты (по индексам) в указанный слой. */
  moveToLayer(indices: number[], layer: number): void {
    const L = Math.max(0, Math.min(LAYER_COUNT - 1, layer));
    const objs = [...new Set(indices)].sort((a, b) => a - b)
      .map((i) => this.doc.objects[i])
      .filter((o): o is ScreenObject => !!o)
      .filter((o) => layerOf(o) !== L);
    if (!objs.length) { this.notifyLayers(); return; }
    this.commit(() => {
      const rest = this.doc.objects.filter((o) => !objs.includes(o));
      for (const o of objs) { o.layer = L; rest.splice(this.layerEndOf(rest, L), 0, o); }
      this.doc.objects = rest;
      this.sel = new Set(objs.map((o) => this.doc.objects.indexOf(o)));
      this.collapsed.delete(L); // показать, куда переехали объекты
    });
  }
  /** Скрыть/показать слой: объекты слоя не рисуются и не выделяются мышью. */
  toggleHidden(layer: number): void {
    if (this.hiddenLayers.has(layer)) this.hiddenLayers.delete(layer);
    else this.hiddenLayers.add(layer);
    this.notifyLayers();
    this.paint();
  }
  isLayerHidden(layer: number): boolean { return this.hiddenLayers.has(layer); }
  /** Контекстное меню слоя (правая кнопка): выбрать редактируемый слой или скрыть его. */
  private layerMenu(e: MouseEvent, layer: number): void {
    const hidden = this.hiddenLayers.has(layer);
    this.openContextMenu(e, 'layer', html`
      <button class="viz-ctx-item ${this.curLayer === layer ? 'on' : ''}" title="Новые объекты будут попадать в этот слой"
        @click=${() => { this.setLayer(layer); this.closeContextMenu(); }}>${iconPencil}<span>Редактировать слой ${layer}</span></button>
      <button class="viz-ctx-item" title=${hidden ? 'Показать объекты слоя' : 'Не рисовать объекты слоя'}
        @click=${() => { this.toggleHidden(layer); this.closeContextMenu(); }}>${hidden ? iconEye : iconEyeOff}<span>${hidden ? 'Показать слой' : 'Скрыть слой'}</span></button>
    `);
  }
  /** Контекстное меню объекта экрана (правая кнопка): выделение и действия над объектом. */
  private objectMenu(e: MouseEvent, index: number): void {
    const o = this.doc.objects[index];
    if (!o) return;
    if (!this.sel.has(index)) this.pickOne(index);
    else { this.ctx.propsChanged(); this.paint(); }
    const one = this.sel.size === 1;
    const title = one ? o.name : `выбрано объектов: ${this.sel.size}`;
    this.openContextMenu(e, 'object', html`
      <div class="viz-ctx-title">${title}</div>
      <button class="viz-ctx-item" data-act="front" title="Поместить поверх остальных объектов своего слоя"
        @click=${() => { this.reorder('front'); this.closeContextMenu(); }}>${iconFront}<span>На передний план слоя</span></button>
      <button class="viz-ctx-item" data-act="up" title="Поднять на один уровень выше в слое"
        @click=${() => { this.moveZ(1); this.closeContextMenu(); }}>${iconUp}<span>Выше</span></button>
      <button class="viz-ctx-item" data-act="down" title="Опустить на один уровень ниже в слое"
        @click=${() => { this.moveZ(-1); this.closeContextMenu(); }}>${iconDown}<span>Ниже</span></button>
      <button class="viz-ctx-item" data-act="back" title="Поместить под остальные объекты своего слоя"
        @click=${() => { this.reorder('back'); this.closeContextMenu(); }}>${iconBack}<span>На задний план слоя</span></button>
      <div class="viz-ctx-sep"></div>
      <button class="viz-ctx-item" data-act="copy" title="Копировать в буфер обмена редактора (Ctrl+C)"
        @click=${() => { this.copySelected(); this.closeContextMenu(); }}>${iconCopy}<span>Копировать</span></button>
      <button class="viz-ctx-item" data-act="cut" title="Вырезать: копировать в буфер обмена и удалить (Ctrl+X)"
        @click=${() => { this.cutSelected(); this.closeContextMenu(); }}>${iconCut}<span>Вырезать</span></button>
      <button class="viz-ctx-item" data-act="paste" title="Вставить из буфера обмена (Ctrl+V)" ?disabled=${!this.hasClipboard()}
        @click=${() => { this.pasteClipboard(); this.closeContextMenu(); }}>${iconPaste}<span>Вставить</span></button>
      <button class="viz-ctx-item" data-act="dup" title="Дублировать выделенное со сдвигом 20 px (Ctrl+D)"
        @click=${() => { this.duplicateSelected(); this.closeContextMenu(); }}>${iconCopy}<span>Дублировать</span></button>
      <div class="viz-ctx-sep"></div>
      ${this.dialog ? html`<button class="viz-ctx-item" data-act="toFaceplate" title="Собрать выделенные объекты в новый тип faceplate и заменить их экземпляром"
        @click=${() => { this.closeContextMenu(); void this.createFaceplateFromSelection(); }}>${iconFaceplate}<span>Создать faceplate из выделения…</span></button>` : nothing}
      <button class="viz-ctx-item" data-act="delete" title="Удалить выбранное (Delete)"
        @click=${() => { this.removeSelected(); this.closeContextMenu(); }}>${iconTrash}<span>Удалить</span></button>
    `);
  }
  /** Контекстное меню пустого места холста: вставка в точку курсора и выделение всего. */
  private canvasMenu(e: MouseEvent, at: { x: number; y: number }): void {
    this.openContextMenu(e, 'canvas', html`
      <div class="viz-ctx-title">Холст экрана</div>
      <button class="viz-ctx-item" data-act="paste" title="Вставить из буфера обмена: левый верхний угол — в точку курсора" ?disabled=${!this.hasClipboard()}
        @click=${() => { this.pasteClipboard(at); this.closeContextMenu(); }}>${iconPaste}<span>Вставить сюда</span></button>
      <button class="viz-ctx-item" data-act="all" title="Выделить все объекты видимых слоёв (Ctrl+A)" ?disabled=${!this.doc.objects.length}
        @click=${() => { this.selectAll(); this.closeContextMenu(); }}>${iconAll}<span>Выделить всё</span></button>
    `);
  }
  private openContextMenu(e: MouseEvent, kind: 'layer' | 'object' | 'canvas', body: TemplateResult): void {
    e.preventDefault();
    e.stopPropagation();
    this.closeContextMenu();
    const host = document.createElement('div');
    host.className = 'viz-ctx';
    host.dataset.menu = kind;
    host.style.visibility = 'hidden';
    render(body, host);
    document.body.appendChild(host);
    const left = Math.max(4, Math.min(e.clientX, window.innerWidth - host.offsetWidth - 4));
    const top = Math.max(4, Math.min(e.clientY, window.innerHeight - host.offsetHeight - 4));
    host.style.left = `${left}px`;
    host.style.top = `${top}px`;
    host.style.visibility = '';
    this.ctxMenu = host;
    const away = (ev: PointerEvent): void => { if (!host.contains(ev.target as Node)) this.closeContextMenu(); };
    const esc = (ev: KeyboardEvent): void => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); this.closeContextMenu(); } };
    this.ctxOff = { away, esc };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', esc, true);
  }
  private closeContextMenu(): void {
    if (this.ctxOff) {
      document.removeEventListener('pointerdown', this.ctxOff.away, true);
      document.removeEventListener('keydown', this.ctxOff.esc, true);
      this.ctxOff = null;
    }
    this.ctxMenu?.remove();
    this.ctxMenu = null;
  }
  /** Документ для отрисовки: без объектов скрытых слоёв (индексы выделения считаются по полному doc.objects). */
  private visibleDoc(): ScreenModel {
    if (!this.hiddenLayers.size) return this.doc;
    return { ...this.doc, objects: this.doc.objects.filter((o) => !this.hiddenLayers.has(layerOf(o))) };
  }
  /** Перетаскивание строки объекта на строку слоя (перенос между слоями). */
  private beginLayerDrag(e: PointerEvent, index: number): void {
    if (e.button !== 0) return;
    const x0 = e.clientX, y0 = e.clientY;
    let moved = false;
    const label = this.sel.has(index) && this.sel.size > 1
      ? `${this.sel.size} объекта`
      : (this.doc.objects[index]?.name ?? 'объект');
    const onMove = (ev: PointerEvent): void => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      if (!moved) {
        moved = true;
        this.dragIndex = index;
        document.body.classList.add('viz-dragging');
        this.showGhost(label);
        this.notifyLayers(); // строка объекта притухает — видно, что тащим её
      }
      this.moveGhost(ev.clientX, ev.clientY);
      const el = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
      const row = el?.closest('.viz-layer[data-layer]') as HTMLElement | null;
      const next = row ? Number(row.dataset.layer) : null;
      if (next !== this.dropLayer) { this.dropLayer = next; this.notifyLayers(); }
    };
    const end = (): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', end);
      document.body.classList.remove('viz-dragging');
      this.hideGhost();
      this.dragIndex = null;
    };
    const onUp = (): void => {
      end();
      const target = this.dropLayer;
      this.dropLayer = null;
      if (moved && target !== null && Number.isFinite(target)) {
        this.moveToLayer(this.sel.has(index) ? [...this.sel] : [index], target);
      } else this.notifyLayers();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', end);
  }
  /** Подпись-«призрак», которая едет за курсором при перетаскивании объекта в другой слой. */
  private showGhost(text: string): void {
    this.hideGhost();
    const g = document.createElement('div');
    g.className = 'viz-drag-ghost';
    g.textContent = text;
    document.body.appendChild(g);
    this.ghost = g;
  }
  private moveGhost(x: number, y: number): void {
    if (!this.ghost) return;
    this.ghost.style.left = `${x}px`;
    this.ghost.style.top = `${y}px`;
  }
  private hideGhost(): void {
    this.ghost?.remove();
    this.ghost = null;
  }
  /** Список объектов для панели слоёв (порядок отображения). */
  listObjects(): Array<{ i: number; name: string; type: string }> {
    return this.doc.objects.map((o, i) => ({ i, name: o.name, type: o.type }));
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
  /** Точка броска в координатах экрана (вставка объекта под курсор). */
  dropPoint(e: DragEvent): { x: number; y: number } { return this.toSvg(e); }
  private hit(x: number, y: number): number {
    const tol = 5;
    for (let i = this.doc.objects.length - 1; i >= 0; i--) {
      const o = this.doc.objects[i];
      if (this.hiddenLayers.has(layerOf(o))) continue;
      if (o.type === 'base:line') {
        if (distToSegment(x, y, o.x, o.y, o.x + (o.width ?? 0), o.y + (o.height ?? 0)) <= tol) return i;
        continue;
      }
      const { w, h } = bbox(o);
      if (x >= o.x && x <= o.x + w && y >= o.y && y <= o.y + h) return i;
    }
    return -1;
  }
  private onDown = (e: MouseEvent): void => {
    if (e.button !== 0) return; // правая кнопка — контекстное меню объекта
    this.nudgeMark = null; // новый клик закрывает серию сдвигов стрелками
    const handle = (e.target as SVGElement | null)?.getAttribute?.('data-handle') ?? null;
    if (handle && this.primary >= 0) {
      const o = this.doc.objects[this.primary];
      const { w, h } = bbox(o);
      const p0 = this.toSvg(e);
      this.dragBefore = JSON.stringify(this.doc);
      // текст с «Подгонять под текст»: тяга рамки фиксирует текущий подогнанный размер
      if (o.type === 'base:text' && handle !== 'p1' && handle !== 'p2' && (o.props?.fit ?? true) !== false) {
        (o.props ??= {}).fit = false;
        o.width = w; o.height = h;
      }
      this.resizing = handle;
      // для концов линии в ow/oh храним координаты конца (x2, y2), в ox/oy — начала
      this.resizeStart = (handle === 'p1' || handle === 'p2')
        ? { x: p0.x, y: p0.y, ox: o.x, oy: o.y, ow: o.x + (o.width ?? 0), oh: o.y + (o.height ?? 0) }
        : { x: p0.x, y: p0.y, ox: o.x, oy: o.y, ow: o.width ?? w, oh: o.height ?? h };
      window.addEventListener('mousemove', this.onMove);
      window.addEventListener('mouseup', this.onUp);
      e.preventDefault();
      return;
    }
    const p = this.toSvg(e);
    const i = this.hit(p.x, p.y);
    if (i < 0) {
      // пустое место — рамка выделения (мультивыбор)
      this.marquee = { x1: p.x, y1: p.y, x2: p.x, y2: p.y };
      if (!e.shiftKey) this.sel.clear();
      window.addEventListener('mousemove', this.onMove);
      window.addEventListener('mouseup', this.onUp);
      return;
    }
    if (e.shiftKey || e.ctrlKey) {
      if (this.sel.has(i)) this.sel.delete(i); else this.sel.add(i);
      this.afterSelect();
      return;
    }
    if (!this.sel.has(i)) this.pickOne(i);
    this.dragging = true;
    this.dragBefore = JSON.stringify(this.doc);
    this.dragStart = { x: p.x, y: p.y };
    this.dragOrig = [...this.sel]
      .filter((k) => !!this.doc.objects[k])
      .map((k) => ({ i: k, x: this.doc.objects[k].x, y: this.doc.objects[k].y }));
    window.addEventListener('mousemove', this.onMove);
    window.addEventListener('mouseup', this.onUp);
  };
  private onMove = (e: MouseEvent): void => {
    if (this.marquee) {
      const p = this.toSvg(e);
      this.marquee.x2 = p.x; this.marquee.y2 = p.y;
      this.revision++;
      this.paint();
      return;
    }
    if ((this.resizing === 'p1' || this.resizing === 'p2') && this.primary >= 0) {
      const o = this.doc.objects[this.primary];
      const p = this.toSvg(e);
      const px = Math.min(Math.max(this.snapVal(p.x), 0), this.doc.width);
      const py = Math.min(Math.max(this.snapVal(p.y), 0), this.doc.height);
      const { ox, oy, ow, oh } = this.resizeStart; // ox/oy — начало, ow/oh — конец линии
      if (this.resizing === 'p1') { o.x = px; o.y = py; o.width = ow - px; o.height = oh - py; }
      else { o.width = px - ox; o.height = py - oy; }
      this.revision++;
      this.paint();
      return;
    }
    if (this.resizing && this.primary >= 0) {
      const o = this.doc.objects[this.primary];
      if (isFaceplate(o) || (o.width === undefined && o.height === undefined)) return;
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
      if (o.type === 'base:text') (o.props ??= {}).fit = false; // тяга рамки — размер вручную
      this.revision++;
      this.paint();
      return;
    }
    if (!this.dragging || !this.sel.size) return;
    const p = this.toSvg(e);
    const dx = p.x - this.dragStart.x, dy = p.y - this.dragStart.y;
    for (const d of this.dragOrig) {
      const o = this.doc.objects[d.i];
      if (!o) continue;
      o.x = this.snapVal(d.x + dx);
      o.y = this.snapVal(d.y + dy);
      this.clampToScreen(o);
    }
    this.revision++; // перерисовать холст на каждом шаге (объект движется вместе с курсором)
    this.paint();
  };
  /** Правая кнопка по объекту на холсте: выделить его и открыть меню действий. */
  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
    this.closeContextMenu();
    const p = this.toSvg(e);
    const i = this.hit(p.x, p.y);
    if (i >= 0) this.objectMenu(e, i);
    else this.canvasMenu(e, p);
  };
  private onUp = (): void => {
    if (this.marquee) {
      const m = this.marquee;
      const rx = Math.min(m.x1, m.x2), ry = Math.min(m.y1, m.y2);
      const rw = Math.abs(m.x2 - m.x1), rh = Math.abs(m.y2 - m.y1);
      if (rw > 2 || rh > 2) {
        this.doc.objects.forEach((o, i) => {
          if (this.hiddenLayers.has(layerOf(o))) return; // объекты скрытых слоёв не выделяются
          const { w, h } = bbox(o);
          const pad = o.type === 'base:line' ? 3 : 0;
          if (o.x - pad < rx + rw && o.x + w + pad > rx && o.y - pad < ry + rh && o.y + h + pad > ry) this.sel.add(i);
        });
      }
      this.marquee = null;
      this.afterSelect();
    }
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
    const frames: TemplateResult[] = [];
    for (const i of this.sel) {
      const o = this.doc.objects[i];
      if (!o || this.hiddenLayers.has(layerOf(o))) continue;
      const { w, h } = bbox(o);
      const isLine = o.type === 'base:line';
      const x = isLine ? Math.min(o.x, o.x + w) - 2 : o.x;
      const y = isLine ? Math.min(o.y, o.y + h) - 2 : o.y;
      const ww = isLine ? Math.abs(w) + 4 : w;
      const hh = isLine ? Math.abs(h) + 4 : h;
      frames.push(svg`<rect x=${x} y=${y} width=${ww} height=${hh} fill="none" style="stroke:var(--accent)" stroke-width="1.5" pointer-events="none"></rect>`);
    }
    if (this.sel.size === 1 && this.primary >= 0) {
      const o = this.doc.objects[this.primary];
      if (o && !this.hiddenLayers.has(layerOf(o)) && !isFaceplate(o) && (o.width !== undefined || o.height !== undefined) && o.type !== 'base:line') {
        const { w, h } = bbox(o);
        const hs: Array<[string, number, number]> = [
          ['nw', o.x, o.y], ['n', o.x + w / 2, o.y], ['ne', o.x + w, o.y],
          ['e', o.x + w, o.y + h / 2], ['se', o.x + w, o.y + h],
          ['s', o.x + w / 2, o.y + h], ['sw', o.x, o.y + h], ['w', o.x, o.y + h / 2],
        ];
        frames.push(...hs.map(([id, hx, hy]) => svg`<rect data-handle=${id} x=${hx - 3.5} y=${hy - 3.5} width="7" height="7" rx="1" style=${`fill:var(--accent);stroke:var(--panel2,#1D2C3B);cursor:${cursorOf(id)}`} stroke-width="1"></rect>`));
      }
      // концы линии: отдельные маркеры, тянутся каждый за своё начало/конец
      if (o && !this.hiddenLayers.has(layerOf(o)) && o.type === 'base:line') {
        const x2 = o.x + (o.width ?? 0), y2 = o.y + (o.height ?? 0);
        const pts: Array<[string, number, number]> = [['p1', o.x, o.y], ['p2', x2, y2]];
        frames.push(...pts.map(([id, hx, hy]) => svg`<circle data-handle=${id} cx=${hx} cy=${hy} r="4.5" style=${`fill:var(--accent);stroke:var(--panel2,#1D2C3B);cursor:${cursorOf(id)}`} stroke-width="1"></circle>`));
      }
    }
    if (this.marquee) {
      const m = this.marquee;
      frames.push(svg`<rect x=${Math.min(m.x1, m.x2)} y=${Math.min(m.y1, m.y2)} width=${Math.abs(m.x2 - m.x1)} height=${Math.abs(m.y2 - m.y1)} fill="rgba(22,184,166,.08)" style="stroke:var(--accent)" stroke-width="1" stroke-dasharray="4 3" pointer-events="none"></rect>`);
    }
    return svg`${frames}`;
  }

  protected view(): TemplateResult {
    return html`<div class="viz-ed">
      <div class="viz-toolbar">
        <button class="icon" title="Удалить выбранное" ?disabled=${!this.sel.size} @click=${() => this.removeSelected()}>${iconTrash}</button>
        <button class="icon" title="На передний план слоя" ?disabled=${!this.sel.size} @click=${() => this.reorder('front')}>${iconFront}</button>
        <button class="icon" title="Выше" ?disabled=${!this.sel.size} @click=${() => this.moveZ(1)}>${iconUp}</button>
        <button class="icon" title="Ниже" ?disabled=${!this.sel.size} @click=${() => this.moveZ(-1)}>${iconDown}</button>
        <button class="icon" title="На задний план слоя" ?disabled=${!this.sel.size} @click=${() => this.reorder('back')}>${iconBack}</button>
        <button class="icon ${gridState.show ? 'on' : ''}" title="Показать/скрыть сетку" @click=${() => this.toggleGrid()}>${iconGrid}</button>
        <span class="viz-spacer"></span>
        <button class="icon" title="Уменьшить" @click=${() => this.zoomBy(1 / 1.25)}>${iconZoomOut}</button>
        <span class="viz-zoom">${this.fit ? 'Вписать' : `${Math.round(this.zoom * 100)}%`}</span>
        <button class="icon" title="Увеличить" @click=${() => this.zoomBy(1.25)}>${iconZoomIn}</button>
        <button class="icon ${this.fit ? 'on' : ''}" title="Вписать в окно" @click=${() => this.fitToWindow()}>${iconFit}</button>
      </div>
      <div class="viz-canvas">
        <div class="viz-workspace" style=${this.workspaceStyle()}>
          <scada-screen .model=${this.visibleDoc()} .tags=${noopTags} .vars=${this.previewVars()} .rev=${this.revision} .edit=${true} .grid=${gridState.show ? gridState.size : undefined}></scada-screen>
          <svg class="viz-overlay" viewBox="0 0 ${this.doc.width} ${this.doc.height}"
            @mousedown=${this.onDown} @contextmenu=${this.onContextMenu}>${this.selectionRect()}</svg>
        </div>
      </div>
      <div class="viz-hint">Клик — выбрать, перетащить — переместить, правая кнопка — меню действий (объект или холст). Горячие клавиши: Ctrl+C — копировать, Ctrl+X — вырезать, Ctrl+V — вставить, Ctrl+D — дублировать, Delete — удалить, Ctrl+Z / Ctrl+Y — отменить / повторить, Ctrl+A — выделить всё, Esc — снять выделение, стрелки — сдвиг на 1 px (с Shift — на 10 px). Слева в «Свойствах» — разделы: без выделения «Размер»/«Фон», у объекта «Положение»/«Внешний вид»/«Событие». Сетка — в настройках «Экраны», объекты — вкладка «Тулбокс» справа.</div>
    </div>`;
  }
  /** Значения переменных для холста: у экрана их нет, редактор типа подставляет пример значений. */
  protected previewVars(): Record<string, unknown> | undefined { return undefined; }
  protected paint(): void { render(this.view(), this.element); }

  /** Подготовить рабочую версию к «Сохранить» (в рабочую папку правки переносит оболочка, см. onSaved). */
  async save(): Promise<void> {
    if (this.revision === this.savedRevision) return;
    await this.ctx.project.draft(this.draftPath(), this.draftContent());
  }
  /** «Сохранить» перенесло рабочую версию в рабочую папку: отметка сохранения обновлена. */
  onSaved(versions: Record<string, string>): void {
    if (versions[this.path] !== undefined) this.base = versions[this.path];
    this.savedRevision = this.revision;
    this.ctx.setDirty(false);
  }
  undo(): void {
    const v = this.undoStack.pop();
    if (!v) return;
    this.nudgeMark = null;
    this.redoStack.push(JSON.stringify(this.doc));
    this.doc = JSON.parse(v) as ScreenModel;
    this.sel.clear(); // индексы выделения относятся к прежнему массиву объектов
    this.revision++;
    this.changed();
  }
  redo(): void {
    const v = this.redoStack.pop();
    if (!v) return;
    this.nudgeMark = null;
    this.undoStack.push(JSON.stringify(this.doc));
    this.doc = JSON.parse(v) as ScreenModel;
    this.sel.clear();
    this.revision++;
    this.changed();
  }
  snapshot(): unknown { return { doc: this.doc }; }
  restore(s: unknown): void {
    const d = (s as { doc?: ScreenModel } | null)?.doc;
    if (!d) return;
    this.doc = d; this.sel.clear(); this.revision++; this.changed();
  }
  revisionOf(): number { return this.revision; }
  discard(): void { void this.ctx.project.draft(this.draftPath(), null).catch(() => {}); }
  dispose(): void { this.closeContextMenu(); document.removeEventListener('keydown', this.onKey); window.removeEventListener('mousemove', this.onMove); window.removeEventListener('mouseup', this.onUp); window.removeEventListener('viz-faceplate-saved', this.onFaceplateSaved); this.offDrop?.(); this.offDrop = null; }

  properties(): { tabs?: Array<{ id: string; title: string }>; sections: Array<{ id: string; title: string; tab?: string; render(el: HTMLElement): void }> } {
    // слева — разделы свойств текущего выделения (экран или конкретный объект), как в TIA Portal
    const empty = (tab: string) => ({ id: tab, title: '', tab, render: (el: HTMLElement) => this.renderEmptyTab(el) });
    if (this.sel.size > 1) {
      return { tabs: OBJ_TABS, sections: [
        { id: 'multi', title: 'Выделение', tab: 'props', render: (el: HTMLElement) => this.renderMulti(el) },
        { id: 'access', title: 'Доступ', tab: 'props', render: (el: HTMLElement) => this.renderLevel(el) },
        empty('anim'), empty('events'), empty('texts'),
      ] };
    }
    const p = this.primary;
    const o = p >= 0 ? this.doc.objects[p] : null;
    if (o) {
      if (o.type.startsWith('faceplate:')) {
        const ft = getFaceplate(o.type.slice('faceplate:'.length));
        // экземпляр faceplate — подвкладки как в TIA Portal: Свойства | Интерфейс | Анимации | События | Тексты
        // «События»: слева список событий интерфейса типа, справа — действия экземпляра на выбранное событие
        const iev = ft?.events ?? [];
        const evSecs: Array<{ id: string; title: string; tab?: string; render(el: HTMLElement): void }> = iev.length
          ? iev.map((ev) => ({ id: `ev:${ev.name}`, title: ev.name, tab: 'events', render: (el: HTMLElement) => this.renderEventActions(el, o, ev.name) }))
          : [{ id: 'fpev', title: 'События', tab: 'events', render: (el: HTMLElement) => { render(html`<div class="viz-props mute">В типе нет событий интерфейса</div>`, el); } }];
        return { tabs: FP_TABS, sections: [
          { id: 'pos', title: 'Положение', tab: 'props', render: (el: HTMLElement) => this.renderPos(el) },
          { id: 'common', title: 'Общие', tab: 'props', render: (el: HTMLElement) => this.renderGeneral(el) },
          { id: 'access', title: 'Доступ', tab: 'props', render: (el: HTMLElement) => this.renderLevel(el) },
          { id: 'iface', title: 'Привязки переменных', tab: 'iface', render: (el: HTMLElement) => this.renderBindings(el) },
          { id: 'anim', title: 'Анимации', tab: 'anim', render: (el: HTMLElement) => this.renderEmptyTab(el) },
          ...evSecs,
          { id: 'texts', title: 'Тексты', tab: 'texts', render: (el: HTMLElement) => this.renderEmptyTab(el) },
        ] };
      }
      // обычный объект — Свойства | Анимации | События | Тексты
      const secs: Array<{ id: string; title: string; tab?: string; render(el: HTMLElement): void }> = [
        { id: 'pos', title: 'Положение', tab: 'props', render: (el: HTMLElement) => this.renderPos(el) },
      ];
      if ((typeOf(o.type)?.props ?? []).length) secs.push({ id: 'look', title: 'Внешний вид', tab: 'props', render: (el: HTMLElement) => this.renderStyle(el) });
      secs.push({ id: 'common', title: 'Общие', tab: 'props', render: (el: HTMLElement) => this.renderGeneral(el) });
      secs.push({ id: 'access', title: 'Доступ', tab: 'props', render: (el: HTMLElement) => this.renderLevel(el) });
      // «События» как в TIA Portal: слева — доступные события (то, что даёт движок), справа — действия выбранного события
      const kinds = objectEvents(o.type);
      if (kinds.length) secs.push(...kinds.map((k) => ({ id: `ev:${k.id}`, title: k.title, tab: 'events', render: (el: HTMLElement) => this.renderEventActions(el, o, k.id) })));
      else secs.push({ id: 'ev', title: 'События', tab: 'events', render: (el: HTMLElement) => this.renderEmptyTab(el) });
      secs.push(...this.animSections(o), empty('texts'));
      return { tabs: OBJ_TABS, sections: secs };
    }
    return { tabs: OBJ_TABS, sections: [
      { id: 'size', title: 'Размер', tab: 'props', render: (el: HTMLElement) => this.renderSize(el) },
      { id: 'bg', title: 'Фон', tab: 'props', render: (el: HTMLElement) => this.renderLook(el) },
      empty('anim'), empty('events'), empty('texts'),
    ] };
  }
  /** Панель «Слои» (правая панель): 30 слоёв деревом как в левом дереве; «Слой 0» — верхний. */
  layersView(): TemplateResult {
    const rows: TemplateResult[] = [];
    for (let L = 0; L < LAYER_COUNT; L++) {
      const objs = this.objectsInLayer(L).slice().reverse(); // верх списка — передний план слоя
      const has = objs.length > 0;
      const open = has && !this.collapsed.has(L);
      const on = this.curLayer === L;
      const hidden = this.hiddenLayers.has(L);
      const drop = this.dropLayer === L;
      rows.push(html`<div class="n viz-layer ${on ? 'cur' : ''} ${drop ? 'drop-over' : ''} ${hidden ? 'off' : ''}" data-layer=${L} style="--d:0"
          title=${`Слой ${L}: правая кнопка — редактировать слой или скрыть его`} @contextmenu=${(e: MouseEvent) => this.layerMenu(e, L)}>
        <span class="car" @click=${(e: Event) => { e.stopPropagation(); if (has) this.toggleLayer(L); }}>${has ? (open ? '▾' : '▸') : ''}</span>
        <span class="lab">Слой ${L}</span>
        <span class="badges">${on ? html`<i class="mk cur" title="Редактируемый слой">${iconPencil}</i>` : nothing}${hidden ? html`<i class="mk" title="Слой скрыт">${iconEyeOff}</i>` : nothing}</span>
      </div>
      ${open ? objs.map((o) => html`<div class="n viz-lobj ${this.sel.has(o.i) ? 'sel' : ''}${this.dragIndex === o.i ? ' dragging' : ''}" data-obj=${o.i} data-layer=${L} style="--d:1"
          title=${`${o.name} — ${o.type}. Перетащите на другой слой, чтобы перенести`}
          @click=${() => this.selectOnly(o.i)}
          @contextmenu=${(e: MouseEvent) => this.objectMenu(e, o.i)}
          @pointerdown=${(e: PointerEvent) => this.beginLayerDrag(e, o.i)}>
        <span class="car"></span>
        <i class="tipo">${TOOL_ICONS[o.type] ?? TOOL_ICONS['base:rect']}</i>
        <span class="lab viz-lobj-name">${o.name}</span>
      </div>`) : nothing}`);
    }
    return html`<div class="viz-layers">
      <div class="viz-layers-list tree">${rows}</div>
    </div>`;
  }
  private renderSize(el: HTMLElement): void {
    const toPx = (v: number): number => { const n = Math.round(v); return Number.isFinite(n) && n >= 1 ? n : 1; };
    const set = (key: 'width' | 'height' | 'title' | 'titleBar', value: unknown): void => {
      this.undoStack.push(JSON.stringify(this.doc)); this.redoStack = [];
      (this.doc as unknown as Record<string, unknown>)[key] = value;
      this.revision++; this.changed();
    };
    render(html`<div class="viz-props">
      ${group('size:screen', 'Экран', html`<div class="viz-row"><span>Имя</span><span class="viz-val">${this.doc.name}</span></div>`)}
      ${group('size:main', 'Размер окна', html`
        ${pairField('Ширина/Высота, px', this.doc.width, (n) => set('width', toPx(n)), this.doc.height, (n) => set('height', toPx(n)))}
      `)}
      ${this.isPopup ? group('size:popup', 'Всплывающее окно', html`
        <label class="viz-row"><span>Заголовок</span><input placeholder=${this.name} .value=${this.doc.title ?? ''} @change=${(e: Event) => set('title', (e.target as HTMLInputElement).value.trim() || undefined)}></label>
        <label class="viz-row"><span>Верхняя панель</span><input type="checkbox" title="Показывать верхнюю панель: перетаскивание и закрытие окна" .checked=${this.doc.titleBar !== false} @change=${(e: Event) => set('titleBar', (e.target as HTMLInputElement).checked)}></label>
      `) : nothing}
    </div>`, el);
  }
  private renderLook(el: HTMLElement): void {
    const set = (key: 'background' | 'gridColor', value: string): void => {
      this.undoStack.push(JSON.stringify(this.doc)); this.redoStack = [];
      this.doc[key] = value; this.revision++; this.changed();
    };
    render(html`<div class="viz-props">
      ${group('bg:screen', 'Экран', html`
        ${colorField('Фон', this.doc.background, '#0e141a', (v) => set('background', v))}
        ${colorField('Цвет сетки', this.doc.gridColor, '#A7B8C7', (v) => set('gridColor', v), 'Цвет точек сетки в редакторе')}
      `)}
    </div>`, el);
  }
  private renderPos(el: HTMLElement): void {
    const o = this.doc.objects[this.primary];
    if (!o) { render(html`<div class="viz-props mute">Объект не выбран</div>`, el); return; }
    const fp = isFaceplate(o);
    const props = (o.props ??= {});
    const parts: TemplateResult[] = [];
    const size = !fp && o.width !== undefined && o.height !== undefined
      ? pairField('Ширина/Высота', o.width, (n) => this.setField(o, 'width', n), o.height, (n) => this.setField(o, 'height', n))
      : !fp && o.width !== undefined ? numField('Ширина', o.width, (n) => this.setField(o, 'width', n))
      : !fp && o.height !== undefined ? numField('Высота', o.height, (n) => this.setField(o, 'height', n)) : nothing;
    parts.push(group('pos:main', 'Положение и размер', html`
      ${pairField('X/Y', o.x, (n) => this.setField(o, 'x', n), o.y, (n) => this.setField(o, 'y', n))}
      ${size}
    `));
    if (o.type === 'base:line') {
      const x2 = o.x + (o.width ?? 0), y2 = o.y + (o.height ?? 0);
      parts.push(group('pos:points', 'Точки линии', html`
        ${pairField('Начало X/Y', o.x, (n) => this.setLinePoint(o, 'start', 'x', n), o.y, (n) => this.setLinePoint(o, 'start', 'y', n))}
        ${pairField('Конец X/Y', x2, (n) => this.setLinePoint(o, 'end', 'x', n), y2, (n) => this.setLinePoint(o, 'end', 'y', n))}
      `));
    }
    if (o.type === 'base:rect') {
      parts.push(group('pos:radius', 'Скругление углов', html`
        ${numField('Скругление, px', props.rx ?? 0, (n) => this.setProp(props, 'rx', Math.max(0, Math.round(n))), { min: 0, step: 1, hint: 'Радиус скругления углов прямоугольника, px' })}
      `));
    }
    render(html`<div class="viz-props">${parts}</div>`, el);
  }
  /** Правка начала/конца линии: начало — (x, y), конец — (x + width, y + height). */
  private setLinePoint(o: ScreenObject, which: 'start' | 'end', axis: 'x' | 'y', value: number): void {
    if (!Number.isFinite(value)) return;
    const ex = o.x + (o.width ?? 0), ey = o.y + (o.height ?? 0);
    this.undoStack.push(JSON.stringify(this.doc)); this.redoStack = [];
    if (which === 'end') {
      if (axis === 'x') o.width = value - o.x; else o.height = value - o.y;
    } else if (axis === 'x') {
      // начало двигается, конец остаётся на месте
      o.x = value; o.width = ex - value;
    } else {
      o.y = value; o.height = ey - value;
    }
    this.revision++; this.changed();
  }
  private renderGeneral(el: HTMLElement): void {
    const o = this.doc.objects[this.primary];
    if (!o) { render(html`<div class="viz-props mute">Объект не выбран</div>`, el); return; }
    render(html`<div class="viz-props">
      ${group('common:main', 'Общие', html`
        <label class="viz-row"><span>Имя</span><input .value=${o.name} @input=${(e: Event) => this.setField(o, 'name', (e.target as HTMLInputElement).value)}></label>
        <label class="viz-row" title="Показывается при наведении в операторской"><span>Подсказка</span><input .value=${o.tooltip ?? ''} @input=${(e: Event) => this.setTooltip(o, (e.target as HTMLInputElement).value)}></label>
      `)}
    </div>`, el);
  }
  private setTooltip(o: ScreenObject, value: string): void {
    this.undoStack.push(JSON.stringify(this.doc)); this.redoStack = [];
    if (value) o.tooltip = value; else delete o.tooltip;
    this.revision++; this.changed();
  }
  private renderStyle(el: HTMLElement): void {
    const o = this.doc.objects[this.primary];
    if (!o) { render(html``, el); return; }
    const props = (o.props ??= {});
    const spec = typeOf(o.type)?.props ?? [];
    const blocks: TemplateResult[] = [];
    // свойства типа, сгруппированные как в TIA Portal: «Заливка», «Контур», «Линия»
    const grouped = new Map<string, typeof spec>();
    for (const s of spec) {
      const list = grouped.get(s.group ?? '') ?? [];
      list.push(s); grouped.set(s.group ?? '', list);
    }
    for (const [g, list] of grouped) {
      const body = list.map((s) => {
        const cur = props[s.key];
        // наследник может заменить поле свойства своим контролом (в типе faceplate «Тег» — выбор переменной типа)
        const custom = this.customPropField(s, cur);
        if (custom) return custom;
        if (s.kind === 'color') return colorField(s.label, cur, '#808080', (v) => this.setProp(props, s.key, v), s.hint);
        if (s.kind === 'number') return numField(s.label, cur ?? s.def ?? 0, (n) => this.setProp(props, s.key, Number.isFinite(n) ? n : 0), { min: s.min, max: s.max, step: s.step ?? 1, hint: s.hint });
        if (s.kind === 'check') {
          const v = Boolean(cur ?? s.def ?? false);
          return html`<label class="viz-row" title=${s.hint ?? ''}><span>${s.label}</span>
            <input type="checkbox" ?checked=${v} @change=${(e: Event) => this.setProp(props, s.key, (e.target as HTMLInputElement).checked)}></label>`;
        }
        if (s.kind === 'select') {
          const v = String(cur ?? s.options?.[0]?.value ?? '');
          return html`<label class="viz-row" title=${s.hint ?? ''}><span>${s.label}</span>
            <select @change=${(e: Event) => this.setProp(props, s.key, (e.target as HTMLSelectElement).value)}>
              ${(s.options ?? []).map((op) => html`<option value=${op.value} ?selected=${v === op.value}>${op.label}</option>`)}
            </select></label>`;
        }
        return html`<label class="viz-row" title=${s.hint ?? ''}><span>${s.label}</span><input .value=${String(cur ?? '')} @input=${(e: Event) => this.setProp(props, s.key, (e.target as HTMLInputElement).value)}></label>`;
      });
      blocks.push(group(`look:${g || 'props'}`, g || 'Свойства', body));
    }
    render(html`<div class="viz-props">${blocks}</div>`, el);
  }
  /** Особое поле свойства в панели «Свойства»; null — обычное поле по описанию свойства. */
  protected customPropField(_s: PropSpec, _cur: unknown): TemplateResult | null { return null; }
  private renderMulti(el: HTMLElement): void {
    const objs = [...this.sel].sort((a, b) => a - b).map((i) => this.doc.objects[i]).filter((o): o is ScreenObject => !!o);
    const shift = (axis: 'x' | 'y', n: number): void => {
      if (!Number.isFinite(n) || n === 0) return;
      this.undoStack.push(JSON.stringify(this.doc)); this.redoStack = [];
      for (const o of objs) { if (axis === 'x') o.x += n; else o.y += n; this.clampToScreen(o); }
      this.revision++; this.changed();
    };
    const setAll = (key: string, value: unknown): void => {
      const targets = objs.filter((o) => (typeOf(o.type)?.props ?? []).some((s) => s.key === key));
      if (!targets.length) return;
      this.undoStack.push(JSON.stringify(this.doc)); this.redoStack = [];
      for (const o of targets) (o.props ??= {})[key] = value;
      this.revision++; this.changed();
    };
    const has = (key: string): boolean => objs.some((o) => (typeOf(o.type)?.props ?? []).some((s) => s.key === key));
    render(html`<div class="viz-props">
      ${group('multi:main', 'Выделение', html`
        <div class="viz-row"><span>Объектов выбрано</span><span class="viz-val">${objs.length}</span></div>
        ${numField('Сдвиг X', '', (n) => shift('x', Math.round(n)), { step: 1, placeholder: '0', hint: 'Сдвинуть выделенные объекты по X, px' })}
        ${numField('Сдвиг Y', '', (n) => shift('y', Math.round(n)), { step: 1, placeholder: '0', hint: 'Сдвинуть выделенные объекты по Y, px' })}
        ${has('fill') ? colorField('Фон', undefined, '#808080', (v) => setAll('fill', v), 'Общий цвет заливки выделенных объектов') : nothing}
        ${has('strokeWidth') ? numField('Толщина контура', '', (n) => setAll('strokeWidth', Math.max(0, n)), { min: 0, max: 50, step: 1, placeholder: '—', hint: 'Общая толщина контура выделенных объектов' }) : nothing}
      `)}
    </div>`, el);
  }
  private renderLevel(el: HTMLElement): void {
    const objs = [...this.sel].sort((a, b) => a - b).map((i) => this.doc.objects[i]).filter((o): o is ScreenObject => !!o);
    if (!objs.length) { render(html`<div class="viz-props mute">Объект не выбран</div>`, el); return; }
    const cur = objs[0].level;
    const same = objs.every((o) => o.level === cur);
    render(html`<div class="viz-props">
      ${group('access:main', 'Уровень доступа', html`
        <label class="viz-row" title="0 — доступно всем"><span>Требуемый уровень</span>
          <input type="number" min="0" max="1000" step="1" placeholder="0" .value=${same && cur !== undefined ? String(cur) : ''}
            @input=${(e: Event) => this.setLevel(objs, (e.target as HTMLInputElement).value)}></label>
      `)}
    </div>`, el);
  }
  private setLevel(objs: ScreenObject[], raw: string): void {
    const targets = objs.map((o) => this.doc.objects.indexOf(o)).filter((i) => i >= 0);
    if (!targets.length) return;
    const prev = targets.map((i) => this.doc.objects[i].level);
    const before = JSON.stringify(this.doc);
    for (const i of targets) setObjectLevel(this.doc.objects[i], raw);
    // Неизменное значение (например, «0» при отсутствии уровня) не создаёт шаг undo.
    if (!targets.some((i, k) => this.doc.objects[i].level !== prev[k])) return;
    this.undoStack.push(before); this.redoStack = [];
    this.revision++; this.changed();
  }
  /**
   * Подвкладка «События» как в TIA Portal: слева список событий (секции-подвкладки), справа — действия выбранного
   * события: список назначенных действий и выбор «<Добавить действие>».
   */
  private renderEventActions(el: HTMLElement, o: ScreenObject, kind: string): void {
    // цели действий (экраны и всплывающие окна) обновляются при показе подвкладки; список перерисовывается при изменении
    void this.loadActionTargets().then((changed) => { if (changed && el.isConnected) this.renderEventActions(el, o, kind); });
    const list = o.events?.[kind] ?? [];
    const title = (a: Action): string => a.action === 'setTag' ? 'Записать тег'
      : a.action === 'openScreen' ? 'Открыть окно'
      : a.action === 'openPopup' ? 'Открыть всплывающее окно'
      : 'Закрыть всплывающее окно';
    const target = (names: string[], cur: string): TemplateResult => {
      const all = cur && !names.includes(cur) ? [cur, ...names] : names;
      return html`${all.length ? all.map((n) => html`<option value=${n} ?selected=${n === cur}>${n}</option>`) : html`<option value="">— нет —</option>`}`;
    };
    render(html`<div class="viz-props">
      ${list.length
        ? list.map((act, i) => html`
          <div class="viz-tgroup-title">${title(act)} <button class="viz-del-action" title="Удалить действие" @click=${() => this.removeEventAction(o, kind, i)}>×</button></div>
          ${act.action === 'setTag' ? html`
            <label class="viz-row"><span>Тег записи</span><input placeholder="Тег или переменная типа" .value=${act.tag ?? ''} @input=${(e: Event) => this.setEventAction(o, kind, i, 'tag', (e.target as HTMLInputElement).value)}></label>
            <label class="viz-row"><span>Значение</span><input placeholder="1" .value=${act.value === undefined ? '' : String(act.value)} @input=${(e: Event) => this.setEventAction(o, kind, i, 'value', (e.target as HTMLInputElement).value)}></label>` : nothing}
          ${act.action === 'openScreen' ? html`
            <label class="viz-row"><span>Экран</span><select @change=${(e: Event) => this.setEventAction(o, kind, i, 'screen', (e.target as HTMLSelectElement).value)}>${target(this.screenNames, act.screen)}</select></label>` : nothing}
          ${act.action === 'openPopup' ? html`
            <label class="viz-row"><span>Всплывающее окно</span><select @change=${(e: Event) => this.setEventAction(o, kind, i, 'popup', (e.target as HTMLSelectElement).value)}>${target(this.popupNames, act.popup)}</select></label>` : nothing}`)
        : html`<div class="viz-props mute">Действия не заданы</div>`}
      <select class="viz-add-action" title="Добавить действие" @change=${(e: Event) => {
        const sel = e.target as HTMLSelectElement;
        const action = sel.value;
        sel.value = '';
        if (action) this.addEventAction(o, kind, action);
      }}>
        <option value="">&lt;Добавить действие&gt;</option>
        <option value="setTag">Записать тег</option>
        <option value="openScreen">Открыть окно</option>
        <option value="openPopup">Открыть всплывающее окно</option>
        <option value="closePopup">Закрыть всплывающее окно</option>
      </select>
    </div>`, el);
  }
  /** Обновить списки экранов и всплывающих окон проекта; true — состав изменился. */
  protected async loadActionTargets(): Promise<boolean> {
    const names = async (prefix: string): Promise<string[]> => {
      try {
        const files = await this.ctx.project.list(prefix, { draft: true });
        return files.filter((f) => f.path.startsWith(prefix) && f.path.endsWith('.json'))
          .map((f) => f.path.slice(prefix.length, -'.json'.length)).sort();
      } catch { return []; }
    };
    const s = await names(SCREENS_PREFIX);
    const p = await names(POPUPS_PREFIX);
    const changed = s.join('|') !== this.screenNames.join('|') || p.join('|') !== this.popupNames.join('|');
    this.screenNames = s;
    this.popupNames = p;
    return changed;
  }
  private addEventAction(o: ScreenObject, kind: string, action: string): void {
    let next: Action;
    if (action === 'setTag') next = { action: 'setTag', tag: '', value: '' };
    else if (action === 'openScreen') next = { action: 'openScreen', screen: this.screenNames[0] ?? '' };
    else if (action === 'openPopup') next = { action: 'openPopup', popup: this.popupNames[0] ?? '' };
    else if (action === 'closePopup') next = { action: 'closePopup' };
    else return;
    this.undoStack.push(JSON.stringify(this.doc)); this.redoStack = [];
    const events = (o.events ??= {});
    (events[kind] ??= []).push(next);
    this.revision++; this.changed();
  }
  private removeEventAction(o: ScreenObject, kind: string, i: number): void {
    const events = o.events;
    const list = events?.[kind];
    if (!events || !list?.[i]) return;
    this.undoStack.push(JSON.stringify(this.doc)); this.redoStack = [];
    list.splice(i, 1);
    if (!list.length) delete events[kind];
    if (!Object.keys(events).length) delete o.events;
    this.revision++; this.changed();
  }
  private setEventAction(o: ScreenObject, kind: string, i: number, key: 'tag' | 'value' | 'screen' | 'popup', value: string): void {
    const act = o.events?.[kind]?.[i];
    if (!act) return;
    this.undoStack.push(JSON.stringify(this.doc)); this.redoStack = [];
    if (act.action === 'setTag' && (key === 'tag' || key === 'value')) {
      if (key === 'tag') act.tag = value.trim(); else act.value = value;
    } else if (act.action === 'openScreen' && key === 'screen') act.screen = value;
    else if (act.action === 'openPopup' && key === 'popup') act.popup = value;
    else return;
    this.revision++; this.changed();
  }
  /** Подвкладка «Интерфейс» экземпляра faceplate: привязки переменных типа к тегам проекта. */
  private renderBindings(el: HTMLElement): void {
    const o = this.doc.objects[this.primary];
    if (!o) { render(html``, el); return; }
    const type = getFaceplate(o.type.slice('faceplate:'.length));
    const rows = (type?.variables ?? []).map((v) => {
      const tags = [...this.tagTypes].filter(([, dt]) => dt === v.dataType).map(([n]) => n);
      const cur = String(o.bindings?.[v.name] ?? '');
      return html`<label class="viz-row"><span>${v.name} (${v.dataType})</span>
        <select @change=${(e: Event) => this.setBinding(o, v.name, (e.target as HTMLSelectElement).value)}>
          <option value="" ?selected=${cur === ''}>— не выбран —</option>
          ${tags.map((t) => html`<option value=${t} ?selected=${cur === t}>${t}</option>`)}
        </select></label>`;
    });
    render(html`<div class="viz-props">
      ${rows.length ? group('look:bind', 'Привязки переменных', rows, 'viz-tgroup-title') : html`<div class="viz-props mute">У типа нет переменных</div>`}
    </div>`, el);
  }
  /**
   * Вкладка «Анимации»: две подвкладки по одному экземпляру на объект — «Видимость» (dynamics.visible)
   * и «Анимация» внешнего вида (animation), как Visibility и Appearance в TIA Portal.
   */
  protected animSections(o: ScreenObject | null): Array<{ id: string; title: string; tab?: string; render(el: HTMLElement): void }> {
    if (!o) return [{ id: 'anim', title: 'Анимации', tab: 'anim', render: (el: HTMLElement) => this.renderEmptyTab(el) }];
    return [
      { id: 'anim:visible', title: 'Видимость', tab: 'anim', render: (el: HTMLElement) => this.renderVisibleAnim(el, o) },
      { id: 'anim:appearance', title: 'Анимация', tab: 'anim', render: (el: HTMLElement) => this.renderAppearanceAnim(el, o) },
    ];
  }
  /** Подвкладка «Видимость»: значение тега или выражение скрывает объект (dynamics.visible). */
  private renderVisibleAnim(el: HTMLElement, o: ScreenObject): void {
    const d = o.dynamics?.visible;
    const kind = d?.kind ?? '';
    const source = html`
      <label class="viz-row"><span>${d?.kind === 'expression' ? 'Выражение' : 'Тег'}</span>
        <input placeholder=${d?.kind === 'expression' ? '{Тег} >= 45' : 'Тег или переменная типа'} title="Источник значения видимости"
          .value=${d?.source ?? ''} @input=${(e: Event) => this.setVisibleSource(o, (e.target as HTMLInputElement).value)}></label>`;
    let body: TemplateResult | typeof nothing = nothing;
    if (d?.kind === 'tag') {
      body = html`${source}<div class="viz-props mute">Объект виден, пока значение тега не равно 0.</div>`;
    } else if (d?.kind === 'ranges') {
      const rows = (d.ranges ?? []).map((r, i) => html`
        <tr>
          <td><input type="number" class="viz-num" title="От" placeholder="от" .value=${r.from === undefined ? '' : String(r.from)}
            @change=${(e: Event) => this.setVisibleBound(o, i, 'from', (e.target as HTMLInputElement).value)}></td>
          <td><input type="number" class="viz-num" title="До" placeholder="до" .value=${r.to === undefined ? '' : String(r.to)}
            @change=${(e: Event) => this.setVisibleBound(o, i, 'to', (e.target as HTMLInputElement).value)}></td>
          <td class="viz-center"><input type="checkbox" title="Видимость объекта в этом диапазоне" ?checked=${r.set !== false}
            @change=${(e: Event) => this.setVisibleRange(o, i, (e.target as HTMLInputElement).checked)}></td>
          <td><button class="viz-del-action" title="Удалить диапазон" @click=${() => this.removeVisibleRange(o, i)}>×</button></td>
        </tr>`);
      body = html`${source}
        <div class="viz-anim-wrap"><table class="viz-anim-table">
          <thead><tr><th>От</th><th>До</th><th title="Видимость объекта в диапазоне">Видимо</th><th></th></tr></thead>
          <tbody>${rows.length ? rows : html`<tr><td colspan="4" class="viz-mute-cell">Диапазоны не заданы</td></tr>`}</tbody>
        </table></div>
        <label class="viz-row" title="Видимость объекта, если ни один диапазон не совпал"><span>Иначе</span>
          <input type="checkbox" ?checked=${d.default !== false} @change=${(e: Event) => this.setVisibleDefault(o, (e.target as HTMLInputElement).checked)}></label>
        <button class="viz-add-action" @click=${() => this.addVisibleRange(o)}>Добавить диапазон</button>`;
    } else if (d?.kind === 'expression') {
      body = html`${source}<div class="viz-props mute">Объект виден, пока выражение не равно 0.</div>`;
    }
    render(html`<div class="viz-props">
      <label class="viz-row" title="Одна видимость на объект: значение тега, диапазон или выражение"><span>Видимость</span>
        <select @change=${(e: Event) => this.setVisibleKind(o, (e.target as HTMLSelectElement).value as '' | Dynamics['kind'])}>
          <option value="" ?selected=${kind === ''}>Нет</option>
          <option value="tag" ?selected=${kind === 'tag'}>Значение тега</option>
          <option value="ranges" ?selected=${kind === 'ranges'}>Диапазон значений</option>
          <option value="expression" ?selected=${kind === 'expression'}>Выражение</option>
        </select></label>
      ${body}
    </div>`, el);
  }
  /**
   * Подвкладка «Анимация»: одна анимация внешнего вида на объект — один тег, строки-диапазоны «от–до»,
   * в каждой строке несколько свойств (цвета, текст) и мерцание, как в TIA Portal.
   */
  private renderAppearanceAnim(el: HTMLElement, o: ScreenObject): void {
    const a = o.animation;
    const kind = a?.kind ?? '';
    const cols = this.animAppearanceProps(o);
    const legacy = Object.keys(o.dynamics ?? {}).filter((k) => k !== 'visible');
    let body: TemplateResult | typeof nothing = nothing;
    if (a?.kind === 'tag') {
      body = html`
        ${this.animSourceField(o)}
        <label class="viz-row" title="Свойство получает значение тега"><span>Свойство</span>
          <select @change=${(e: Event) => this.setAnimTarget(o, (e.target as HTMLSelectElement).value)}>
            <option value="" ?selected=${!a.target}>— не выбрано —</option>
            ${cols.map((c) => html`<option value=${c.key} ?selected=${a.target === c.key}>${c.label}</option>`)}
          </select></label>
        <div class="viz-props mute">Значение свойства равно значению тега.</div>`;
    } else if (a?.kind === 'ranges') {
      const rows = (a.rows ?? []).map((r, i) => html`
        <tr>
          <td class="viz-range">
            <input type="number" class="viz-num" title="От" placeholder="от" .value=${r.from === undefined ? '' : String(r.from)}
              @change=${(e: Event) => this.setAnimRowBound(o, i, 'from', (e.target as HTMLInputElement).value)}>
            <input type="number" class="viz-num" title="До" placeholder="до" .value=${r.to === undefined ? '' : String(r.to)}
              @change=${(e: Event) => this.setAnimRowBound(o, i, 'to', (e.target as HTMLInputElement).value)}></td>
          ${cols.map((c) => html`<td>${this.animCell(c, r.set?.[c.key],
            (v) => this.setAnimCell(o, i, c.key, v), () => this.clearAnimCell(o, i, c.key))}</td>`)}
          <td class="viz-center"><input type="checkbox" title="Объект мигает в этом диапазоне" ?checked=${r.flash === true}
            @change=${(e: Event) => this.setAnimRowFlash(o, i, (e.target as HTMLInputElement).checked)}></td>
          <td><button class="viz-del-action" title="Удалить диапазон" @click=${() => this.removeAnimRow(o, i)}>×</button></td>
        </tr>`);
      const elseRow = html`
        <tr>
          <td class="viz-range" title="Значения свойств, если ни один диапазон не совпал">Иначе</td>
          ${cols.map((c) => html`<td>${this.animCell(c, a.otherwise?.set?.[c.key],
            (v) => this.setAnimOtherwise(o, c.key, v), () => this.clearAnimOtherwise(o, c.key))}</td>`)}
          <td class="viz-center"><input type="checkbox" title="Объект мигает, если ни один диапазон не совпал" ?checked=${a.otherwise?.flash === true}
            @change=${(e: Event) => this.setAnimOtherwiseFlash(o, (e.target as HTMLInputElement).checked)}></td>
          <td></td>
        </tr>`;
      body = html`
        ${this.animSourceField(o)}
        <div class="viz-anim-wrap"><table class="viz-anim-table">
          <thead><tr><th>Диапазон</th>${cols.map((c) => html`<th title=${`Свойство «${c.label}»`}>${c.label}</th>`)}<th title="Мерцание объекта">Мерцание</th><th></th></tr></thead>
          <tbody>${rows.length ? rows : html`<tr><td colspan=${cols.length + 3} class="viz-mute-cell">Диапазоны не заданы</td></tr>`}${elseRow}</tbody>
        </table></div>
        <button class="viz-add-action" @click=${() => this.addAnimRow(o)}>Добавить диапазон</button>`;
    } else if (a?.kind === 'expression') {
      const list = a.expressions ?? [];
      body = html`
        ${list.map((e, i) => html`
          <div class="viz-tgroup-title">${cols.find((c) => c.key === e.prop)?.label ?? e.prop} <button class="viz-del-action" title="Удалить выражение" @click=${() => this.removeAnimExpr(o, i)}>×</button></div>
          <label class="viz-row"><span>Свойство</span>
            <select @change=${(ev: Event) => this.setAnimExprProp(o, i, (ev.target as HTMLSelectElement).value)}>
              ${cols.map((c) => html`<option value=${c.key} ?selected=${e.prop === c.key}>${c.label}</option>`)}
            </select></label>
          <label class="viz-row"><span>Выражение</span>
            <input placeholder=${'{Тег} >= 45 ? "#e74c3c" : "#2ecc71"'} title="Синтаксис evalBindingExpression: {Тег}, сравнения, логика, ? :"
              .value=${e.source} @input=${(ev: Event) => this.setAnimExprSource(o, i, (ev.target as HTMLInputElement).value)}></label>`)}
        ${list.length ? nothing : html`<div class="viz-props mute">Выражения не заданы</div>`}
        <button class="viz-add-action" @click=${() => this.addAnimExpr(o)}>Добавить выражение</button>`;
    }
    render(html`<div class="viz-props">
      <label class="viz-row" title="Одна анимация внешнего вида на объект: один тег, диапазоны и свойства"><span>Анимация</span>
        <select @change=${(e: Event) => this.setAnimKind(o, (e.target as HTMLSelectElement).value as '' | Animation['kind'])}>
          <option value="" ?selected=${kind === ''}>Нет</option>
          <option value="tag" ?selected=${kind === 'tag'}>Значение тега</option>
          <option value="ranges" ?selected=${kind === 'ranges'}>Диапазоны значений</option>
          <option value="expression" ?selected=${kind === 'expression'}>Выражение</option>
        </select></label>
      ${legacy.length && !a ? html`<div class="viz-props mute">Есть анимации свойств старого формата (${legacy.join(', ')}) — они продолжают работать; новая анимация их заменит.</div>` : nothing}
      ${body}
    </div>`, el);
  }
  /** Свойства, которыми управляет анимация внешнего вида: цвета, текст и фон (fill) типа. */
  private animAppearanceProps(o: ScreenObject): Array<{ key: string; label: string; spec: PropSpec }> {
    const spec = typeOf(o.type)?.props ?? [];
    const out: Array<{ key: string; label: string; spec: PropSpec }> = [];
    const add = (key: string, label: string, s: PropSpec): void => { if (!out.some((p) => p.key === key)) out.push({ key, label, spec: s }); };
    for (const s of spec) if (s.kind === 'color' || s.key === 'text') add(s.key, s.label, s);
    add('fill', spec.find((s) => s.key === 'fill')?.label ?? 'Фон', spec.find((s) => s.key === 'fill') ?? { key: 'fill', label: 'Фон', kind: 'color' });
    const extra = [...Object.keys(o.dynamics ?? {}), ...(o.animation?.rows ?? []).flatMap((r) => Object.keys(r.set ?? {})), ...Object.keys(o.animation?.otherwise?.set ?? {})];
    for (const key of extra) {
      if (key === 'visible') continue;
      add(key, spec.find((s) => s.key === key)?.label ?? key, spec.find((s) => s.key === key) ?? { key, label: key, kind: 'text' });
    }
    return out;
  }
  /** Поле тега анимации внешнего вида. */
  private animSourceField(o: ScreenObject): TemplateResult {
    return html`<label class="viz-row"><span>Тег</span>
      <input placeholder="Тег или переменная типа" title="Тег, значение которого сравнивается с диапазонами"
        .value=${o.animation?.source ?? ''} @input=${(e: Event) => this.setAnimSource(o, (e.target as HTMLInputElement).value)}></label>`;
  }
  /**
   * Ячейка свойства в строке таблицы анимации: флажок включает изменение свойства, рядом — контрол
   * значения. Без флажка свойство в этом диапазоне не меняется; подпись — в шапке столбца.
   */
  private animCell(col: { key: string; label: string; spec: PropSpec }, raw: unknown, set: (v: unknown) => void, clear: () => void): TemplateResult {
    const on = raw !== undefined;
    let ctl: TemplateResult | typeof nothing = nothing;
    if (on) {
      if (col.spec.kind === 'color') {
        const v = raw === null ? '' : String(raw);
        const text = /^#[0-9a-f]{3,6}$/i.test(v) ? v : (hexToRgb(v) ?? v);
        ctl = html`<span class="viz-color">
          <input type="color" .value=${pickerColor(v || '#808080')} @input=${(e: Event) => set((e.target as HTMLInputElement).value)}>
          <input class="viz-cval" .value=${text} @change=${(e: Event) => {
            const input = e.target as HTMLInputElement;
            const parsed = parseColorInput(input.value);
            if (parsed === null) { input.value = v; return; }
            set(parsed);
          }}></span>`;
      } else if (col.spec.kind === 'number') {
        ctl = html`<input type="number" .value=${String(raw ?? '')} @input=${(e: Event) => set(Number((e.target as HTMLInputElement).value))}>`;
      } else if (col.spec.kind === 'check') {
        ctl = html`<input type="checkbox" ?checked=${Boolean(raw)} @change=${(e: Event) => set((e.target as HTMLInputElement).checked)}>`;
      } else {
        ctl = html`<input .value=${raw === null ? '' : String(raw)} @input=${(e: Event) => set((e.target as HTMLInputElement).value)}>`;
      }
    }
    const spec = col.spec;
    const def: unknown = spec.kind === 'color' ? '#808080' : spec.kind === 'number' ? 0 : spec.kind === 'check' ? false : '';
    return html`<span class="viz-anim-cell">
        <input type="checkbox" title=${`Менять «${col.label}» в этом диапазоне`} ?checked=${on}
          @change=${(e: Event) => { if ((e.target as HTMLInputElement).checked) set(def); else clear(); }}>
        ${ctl}</span>`;
  }
  /** Правка animation с записью в стек отмены. */
  private animEdit(o: ScreenObject, fn: (a: Animation) => void): void {
    const a = o.animation;
    if (!a) return;
    this.undoStack.push(JSON.stringify(this.doc)); this.redoStack = [];
    fn(a);
    this.revision++; this.changed();
  }
  private setAnimKind(o: ScreenObject, kind: '' | Animation['kind']): void {
    this.undoStack.push(JSON.stringify(this.doc)); this.redoStack = [];
    // новая анимация заменяет анимации свойств старого формата; видимость остаётся отдельно
    if (kind) {
      for (const k of Object.keys(o.dynamics ?? {})) if (k !== 'visible') delete o.dynamics![k];
      if (o.dynamics && !Object.keys(o.dynamics).length) delete o.dynamics;
    }
    const prev = o.animation;
    if (!kind) delete o.animation;
    else if (kind === 'ranges') o.animation = { kind, source: prev?.source ?? '', rows: prev?.kind === 'ranges' && prev.rows?.length ? prev.rows : [{ from: 0, to: 99, set: {}, flash: false }], otherwise: prev?.otherwise ?? {} };
    else if (kind === 'tag') o.animation = { kind, source: prev?.source ?? '', target: prev?.kind === 'tag' ? prev.target : '' };
    else o.animation = { kind, source: '', expressions: prev?.kind === 'expression' ? prev.expressions : [] };
    this.revision++; this.changed();
  }
  private setAnimSource(o: ScreenObject, source: string): void {
    this.animEdit(o, (a) => { a.source = source.trim(); });
  }
  private setAnimTarget(o: ScreenObject, target: string): void {
    this.animEdit(o, (a) => { a.target = target; });
  }
  private addAnimRow(o: ScreenObject): void {
    this.animEdit(o, (a) => {
      const rows = (a.rows ??= []);
      const last = rows[rows.length - 1];
      const from = last?.to !== undefined ? last.to + 1 : last?.from !== undefined ? last.from + 1 : 0;
      rows.push({ from, to: from + 99, set: {}, flash: false });
    });
  }
  private removeAnimRow(o: ScreenObject, i: number): void {
    this.animEdit(o, (a) => { a.rows?.splice(i, 1); });
  }
  private setAnimRowBound(o: ScreenObject, i: number, part: 'from' | 'to', raw: string): void {
    const n = raw.trim() === '' ? undefined : Number(raw);
    if (n !== undefined && !Number.isFinite(n)) return;
    this.animEdit(o, (a) => {
      const r = a.rows?.[i];
      if (!r) return;
      r[part] = n;
      if (r.from === undefined && r.to === undefined) r.from = 0;
    });
  }
  private setAnimCell(o: ScreenObject, i: number, key: string, value: unknown): void {
    this.animEdit(o, (a) => {
      const r = a.rows?.[i];
      if (r) (r.set ??= {})[key] = value;
    });
  }
  private clearAnimCell(o: ScreenObject, i: number, key: string): void {
    this.animEdit(o, (a) => {
      const r = a.rows?.[i];
      if (!r?.set) return;
      delete r.set[key];
      if (!Object.keys(r.set).length) delete r.set;
    });
  }
  private setAnimRowFlash(o: ScreenObject, i: number, on: boolean): void {
    this.animEdit(o, (a) => { const r = a.rows?.[i]; if (r) r.flash = on; });
  }
  private setAnimOtherwise(o: ScreenObject, key: string, value: unknown): void {
    this.animEdit(o, (a) => { ((a.otherwise ??= {}).set ??= {})[key] = value; });
  }
  private clearAnimOtherwise(o: ScreenObject, key: string): void {
    this.animEdit(o, (a) => {
      if (!a.otherwise?.set) return;
      delete a.otherwise.set[key];
      if (!Object.keys(a.otherwise.set).length) delete a.otherwise.set;
    });
  }
  private setAnimOtherwiseFlash(o: ScreenObject, on: boolean): void {
    this.animEdit(o, (a) => { (a.otherwise ??= {}).flash = on; });
  }
  private addAnimExpr(o: ScreenObject): void {
    this.animEdit(o, (a) => {
      const list = (a.expressions ??= []);
      const cols = this.animAppearanceProps(o);
      const free = cols.find((c) => !list.some((e) => e.prop === c.key)) ?? cols[0];
      list.push({ prop: free?.key ?? 'fill', source: '' });
    });
  }
  private removeAnimExpr(o: ScreenObject, i: number): void {
    this.animEdit(o, (a) => { a.expressions?.splice(i, 1); });
  }
  private setAnimExprProp(o: ScreenObject, i: number, prop: string): void {
    this.animEdit(o, (a) => { const e = a.expressions?.[i]; if (e) e.prop = prop; });
  }
  private setAnimExprSource(o: ScreenObject, i: number, source: string): void {
    this.animEdit(o, (a) => { const e = a.expressions?.[i]; if (e) e.source = source; });
  }
  private setVisibleKind(o: ScreenObject, kind: '' | Dynamics['kind']): void {
    this.undoStack.push(JSON.stringify(this.doc)); this.redoStack = [];
    const dyn = (o.dynamics ??= {});
    const prev = dyn.visible;
    if (!kind) {
      delete dyn.visible;
      if (!Object.keys(dyn).length) delete o.dynamics;
    } else if (kind === 'ranges') {
      dyn.visible = { kind, source: prev?.source ?? '', ranges: prev?.ranges?.length ? prev.ranges : [{ from: 0, to: 99, set: false }], default: prev?.default ?? false };
    } else {
      dyn.visible = { kind, source: prev?.source ?? '' };
    }
    this.revision++; this.changed();
  }
  private setVisibleSource(o: ScreenObject, source: string): void {
    const d = o.dynamics?.visible;
    if (!d) return;
    this.undoStack.push(JSON.stringify(this.doc)); this.redoStack = [];
    d.source = source.trim();
    this.revision++; this.changed();
  }
  private addVisibleRange(o: ScreenObject): void {
    const d = o.dynamics?.visible;
    if (d?.kind !== 'ranges') return;
    this.undoStack.push(JSON.stringify(this.doc)); this.redoStack = [];
    const rows = (d.ranges ??= []);
    const last = rows[rows.length - 1];
    const from = last?.to !== undefined ? last.to + 1 : last?.from !== undefined ? last.from + 1 : 0;
    rows.push({ from, to: from + 99, set: false });
    this.revision++; this.changed();
  }
  private removeVisibleRange(o: ScreenObject, i: number): void {
    const d = o.dynamics?.visible;
    if (d?.kind !== 'ranges' || !d.ranges?.[i]) return;
    this.undoStack.push(JSON.stringify(this.doc)); this.redoStack = [];
    d.ranges.splice(i, 1);
    this.revision++; this.changed();
  }
  private setVisibleBound(o: ScreenObject, i: number, part: 'from' | 'to', raw: string): void {
    const r = o.dynamics?.visible?.ranges?.[i];
    if (!r) return;
    const n = raw.trim() === '' ? undefined : Number(raw);
    if (n !== undefined && !Number.isFinite(n)) return;
    this.undoStack.push(JSON.stringify(this.doc)); this.redoStack = [];
    r[part] = n;
    if (r.from === undefined && r.to === undefined) r.from = 0;
    this.revision++; this.changed();
  }
  private setVisibleRange(o: ScreenObject, i: number, visible: boolean): void {
    const r = o.dynamics?.visible?.ranges?.[i];
    if (!r) return;
    this.undoStack.push(JSON.stringify(this.doc)); this.redoStack = [];
    r.set = visible;
    this.revision++; this.changed();
  }
  private setVisibleDefault(o: ScreenObject, visible: boolean): void {
    const d = o.dynamics?.visible;
    if (!d) return;
    this.undoStack.push(JSON.stringify(this.doc)); this.redoStack = [];
    d.default = visible;
    this.revision++; this.changed();
  }
  /** Подвкладка без содержимого (как «Тексты» в портале, пока не поддержана моделью). */
  protected renderEmptyTab(el: HTMLElement): void {
    render(html`<div class="viz-props mute">Нет данных</div>`, el);
  }
  private setField(o: ScreenObject, key: string, value: unknown): void {
    const apply = () => {
      (o as unknown as Record<string, unknown>)[key] = value;
      // ручной размер текста выключает «Подгонять под текст»
      if (o.type === 'base:text' && (key === 'width' || key === 'height')) (o.props ??= {}).fit = false;
      if (key === 'x' || key === 'y') this.clampToScreen(o);
    };
    this.undoStack.push(JSON.stringify(this.doc)); this.redoStack = [];
    apply(); this.revision++; this.changed();
  }
  private setBinding(o: ScreenObject, variable: string, tag: string): void {
    const type = o.type.startsWith('faceplate:') ? getFaceplate(o.type.slice('faceplate:'.length)) : undefined;
    const decl = type?.variables.find((v) => v.name === variable);
    const actual = tag ? this.tagTypes.get(tag) : undefined;
    // FR-007: несовместимая привязка блокируется до сохранения, а не только предупреждается.
    if (tag && decl && actual && actual !== decl.dataType && !/^udt/i.test(actual)) {
      this.ctx.messages.post({ level: 'error', source: 'Визуализация',
        text: `переменная «${variable}» (${decl.dataType}) несовместима с тегом «${tag}» (${actual}) — привязка отклонена` });
      return;
    }
    if (tag && decl && !actual) {
      this.ctx.messages.post({ level: 'warning', source: 'Визуализация',
        text: `тип тега «${tag}» неизвестен — привязка переменной «${variable}» сохранена без проверки` });
    }
    this.undoStack.push(JSON.stringify(this.doc)); this.redoStack = [];
    (o.bindings ??= {})[variable] = tag;
    if (!tag) delete o.bindings[variable];
    this.revision++; this.changed();
  }
  private setProp(props: Record<string, unknown>, key: string, value: unknown): void {
    this.undoStack.push(JSON.stringify(this.doc)); this.redoStack = [];
    // текст: снятие «Подгонять под текст» фиксирует текущий размер, рамка не прыгает
    if (key === 'fit' && value === false) {
      const o = this.doc.objects.find((x) => x.props === props);
      if (o && o.type === 'base:text') { const { w, h } = bbox(o); o.width = w; o.height = h; }
    }
    props[key] = value; this.revision++; this.changed();
  }
}


/** Редактор типа faceplate: тот же холст, палитра, инспектор, слои и выравнивание, что у обычного окна. */
/** Привязка источника в документе типа: props.source прежних версий → bindings['props.source'] (одно хранилище). */
function migrateTypeSourceBindings(doc: FaceplateType): boolean {
  let changed = false;
  for (const o of doc.objects ?? []) {
    const src = o.props?.source;
    if (typeof src !== 'string' || !src) continue;
    if (o.bindings?.['props.source'] === undefined && o.bindings?.source === undefined) {
      (o.bindings ??= {})['props.source'] = src;
      changed = true;
    }
    delete o.props!.source;
    changed = true;
  }
  return changed;
}

class FaceplateEditor extends ScreenEditor {
  private typeDoc: FaceplateType = emptyType('');
  private scadaTypes: string[] = [];
  private typeDocs = new Map<string, ScadaTypeDoc>();
  private typeUndo: string[] = [];
  private typeRedo: string[] = [];
  private lastTypeJson = '';
  private get typePath(): string { return `${LIBRARY_PREFIX}${this.name}.json`; }
  private get mirrorPath(): string { return `${FACEPLATES_PREFIX}${this.name}.json`; }
  constructor(ctx: EditorContext, name: string) {
    super(ctx, name, { path: `${LIBRARY_PREFIX}${name}.json`, pattern: /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/ });
  }
  protected override draftPath(): string { return this.typePath; }
  protected override draftContent(): string { return JSON.stringify(wrapFaceplate(this.typeDoc), null, 2) + '\n'; }
  /** Пример значений переменных на холсте типа: UDT — объект по полям, примитивы — default. */
  protected override previewVars(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const v of this.typeDoc.variables) {
      const doc = this.typeDocs.get(v.dataType);
      const def: unknown = v.default;
      if (!doc) out[v.name] = def ?? '';
      else if (def && typeof def === 'object' && !Array.isArray(def)) out[v.name] = def;
      else out[v.name] = sampleUdt(doc, this.typeDocs);
    }
    return out;
  }
  /** Файл библиотеки (элемент kind 'faceplate' или старый сырой документ) → документ типа. */
  private parseType(content: string): FaceplateType {
    const raw = unwrapFaceplate(JSON.parse(content)) ?? emptyType(this.name);
    return migrateLegacyType(raw) ?? raw;
  }

  override async init(): Promise<this> {
    await loadFaceplateCatalog(this.ctx);
    this.scadaTypes = await loadScadaTypes((p) => this.ctx.project.list(p));
    this.typeDocs = await loadTypeDocs(this.ctx);
    // рабочая версия проекта; сохранённый файл рабочей папки — только для отметки «изменено»
    const f = await this.ctx.project.read(this.typePath);
    const s = await this.ctx.project.read(this.typePath, { saved: true }).catch(() => null);
    const content: string | null = f ? f.content : null;
    let dirty = false;
    if (content !== null) {
      try { dirty = !s || JSON.stringify(JSON.parse(s.content)) !== JSON.stringify(JSON.parse(content)); } catch { dirty = true; }
    }
    const raw = content ? this.parseType(content) : emptyType(this.name);
    this.typeDoc = raw;
    this.typeDoc.variables ??= [];
    this.typeDoc.events ??= [];
    // одно хранилище привязки источника: props.source прежних версий переносим в bindings['props.source']
    if (migrateTypeSourceBindings(this.typeDoc)) dirty = true;
    if (migrateHotspots(this.typeDoc.objects)) dirty = true;
    if (migrateAnimations(this.typeDoc.objects)) dirty = true;
    this.base = f?.version ?? null;
    this.revision = dirty ? 1 : 0;
    window.addEventListener('viz-faceplate-saved', this.onFaceplateSaved);
    document.addEventListener('keydown', this.onKey); // горячие клавиши работают и в редакторе типа
    this.applyType();
    this.lastTypeJson = JSON.stringify(this.typeDoc);
    this.ctx.setDirty(dirty);
    upsertCatalog([this.typeDoc]);
    this.paint();
    this.bindDrop();
    return this;
  }
  /** Единственное окно типа становится документом ScreenEditor — весь холст работает без дублирования. */
  private applyType(): void {
    this.typeDoc.width = this.typeDoc.width || 320;
    this.typeDoc.height = this.typeDoc.height || 220;
    this.typeDoc.objects ??= [];
    this.doc = { name: this.name, width: this.typeDoc.width, height: this.typeDoc.height, background: '#0e141a', objects: this.typeDoc.objects };
    this.normalizeLayers();
    this.typeDoc.objects = this.doc.objects;
    this.sel.clear();
  }
  private syncType(): void {
    this.typeDoc.objects = this.doc.objects;
    this.typeDoc.width = this.doc.width;
    this.typeDoc.height = this.doc.height;
  }
  protected override changed(): void {
    this.syncType();
    const json = JSON.stringify(this.typeDoc);
    // во время серии сдвигов стрелками снимок уже сделан в undoSnapshot(), промежуточные не нужны
    if (this.lastTypeJson && json !== this.lastTypeJson && !this.nudging) {
      this.typeUndo.push(this.lastTypeJson);
      if (this.typeUndo.length > 100) this.typeUndo.shift();
      this.typeRedo = [];
    }
    this.lastTypeJson = json;
    upsertCatalog([this.typeDoc]);
    super.changed();
  }
  private restoreType(json: string): void {
    this.nudgeMark = null;
    this.typeDoc = JSON.parse(json) as FaceplateType;
    this.applyType();
    this.lastTypeJson = json;
    this.revision++;
    this.changed();
  }
  /** Отмена в редакторе типа хранится в typeUndo, а не в базовом undoStack. */
  protected override undoSnapshot(): void {
    if (!this.lastTypeJson) return;
    this.typeUndo.push(this.lastTypeJson);
    if (this.typeUndo.length > 100) this.typeUndo.shift();
    this.typeRedo = [];
  }
  override undo(): void {
    const s = this.typeUndo.pop();
    if (!s) return;
    this.typeRedo.push(JSON.stringify(this.typeDoc));
    this.restoreType(s);
  }
  override redo(): void {
    const s = this.typeRedo.pop();
    if (!s) return;
    this.typeUndo.push(JSON.stringify(this.typeDoc));
    this.restoreType(s);
  }
  override snapshot(): unknown { return { doc: this.doc, type: this.typeDoc }; }
  override restore(s: unknown): void {
    const v = s as { type?: FaceplateType } | null;
    if (!v?.type) return;
    this.typeDoc = v.type;
    this.applyType();
    this.revision++;
    this.changed();
  }
  override async discard(): Promise<void> {
    await this.ctx.project.draft(this.typePath, null);
    const f = await this.ctx.project.read(this.typePath);
    const raw = f ? this.parseType(f.content) : emptyType(this.name);
    this.typeDoc = raw;
    this.typeUndo = []; this.typeRedo = [];
    this.base = f?.version ?? null;
    this.applyType();
    this.lastTypeJson = JSON.stringify(this.typeDoc);
    upsertCatalog([this.typeDoc]);
    this.savedRevision = this.revision;
    this.ctx.setDirty(false);
    this.paint();
  }
  override async save(): Promise<void> {
    this.syncType();
    const json = JSON.stringify(this.typeDoc);
    if (this.revision === this.savedRevision && json === this.lastTypeJson) return; // правок нет
    const issues = validateFaceplate(this.typeDoc).filter((i) => i.level === 'error');
    if (issues.length) throw new Error(issues[0].message); // «Сохранить» прерывается: в рабочую папку не пишется неверный тип
    // версия документа растёт при записи в рабочую папку; сама запись идёт рабочей версией проекта (draft)
    this.typeDoc = { ...this.typeDoc, version: (this.typeDoc.version ?? 1) + 1 };
    this.lastTypeJson = JSON.stringify(this.typeDoc);
    this.revision++;
    const mirror = JSON.stringify(this.typeDoc, null, 2) + '\n';
    const content = JSON.stringify(wrapFaceplate(this.typeDoc), null, 2) + '\n';
    await this.ctx.project.write(this.mirrorPath, mirror, null);
    await this.ctx.project.write(this.typePath, content, null);
  }
  override onSaved(versions: Record<string, string>): void {
    if (versions[this.typePath] !== undefined) this.base = versions[this.typePath];
    this.lastTypeJson = JSON.stringify(this.typeDoc);
    this.savedRevision = this.revision;
    this.ctx.setDirty(false);
    upsertCatalog([this.typeDoc]);
    window.dispatchEvent(new CustomEvent('viz-faceplate-saved', { detail: { name: this.name, version: this.typeDoc.version } }));
  }
  private renameVariable(oldName: string, newName: string): void {
    if (!oldName || oldName === newName) return;
    if (!newName || this.typeDoc.variables.some((v) => v.name === newName)) {
      this.ctx.messages.post({ level: 'error', source: 'Визуализация', text: 'недопустимое или повторное имя переменной' });
      this.paint(); return;
    }
    this.commit(() => {
      const v = this.typeDoc.variables.find((x) => x.name === oldName);
      if (v) v.name = newName;
      for (const o of this.typeDoc.objects ?? []) renameVarRefs(o, oldName, newName);
    });
    void this.ctx.project.list('modules/viz/screens/').then(async (files) => {
      for (const f of files) {
        const file = await this.ctx.project.read(f.path);
        if (!file) continue;
        const screen = JSON.parse(file.content) as { objects?: ScreenObject[] };
        let changed = false;
        for (const o of screen.objects ?? []) {
          if (o.type !== `faceplate:${this.name}`) continue;
          if (renameBindings(o, oldName, newName)) changed = true;
        }
        if (changed) await this.ctx.project.write(f.path, JSON.stringify(screen, null, 2) + '\n', file.version);
      }
    }).catch(() => {});
  }
  private removeVariable(index: number): void {
    const v = this.typeDoc.variables[index];
    if (!v) return;
    const used: string[] = [];
    for (const o of this.typeDoc.objects ?? []) {
      for (const [property, variable] of Object.entries(o.bindings ?? {})) if (refRoot(variable) === v.name) used.push(`${o.name}.${property}`);
      if (typeof o.props?.source === 'string' && refRoot(o.props.source) === v.name) used.push(`${o.name}.props.source`);
      for (const list of Object.values(o.events ?? {})) for (const ev of list ?? []) if (ev.action === 'setTag' && ev.tag && refRoot(ev.tag) === v.name) used.push(`${o.name}.click`);
    }
    if (used.length) {
      this.ctx.messages.post({ level: 'error', source: 'Визуализация',
        text: `переменная «${v.name}» используется: ${used.slice(0, 5).join('; ')}${used.length > 5 ? ` и ещё ${used.length - 5}` : ''}` });
      return;
    }
    this.commit(() => { this.typeDoc.variables.splice(index, 1); });
  }
  private setTypeBinding(property: string, variable: string, alias = ''): void {
    const o = this.doc.objects[this.primary];
    if (!o) return;
    this.commit(() => {
      if (variable) (o.bindings ??= {})[property] = variable;
      else if (o.bindings) delete o.bindings[property];
      // ключ-синоним («source» вместо «props.source») убираем: привязка хранится в одном виде
      if (alias && o.bindings && o.bindings[alias] !== undefined) delete o.bindings[alias];
      // то же значение могло лежать в props.<свойство> (поле «Тег» вкладки «Свойства») — одно хранилище
      if (alias && o.props && o.props[alias] !== undefined) delete o.props[alias];
    });
  }
  /** Варианты привязки: переменные и поля их UDT-типов (ao, ao.rValue, ao.Speed.iMode, ao.aTemps). */
  private varRefOptions(): Array<{ value: string; label: string }> {
    const out: Array<{ value: string; label: string }> = [];
    for (const v of this.typeDoc.variables) {
      out.push({ value: v.name, label: `${v.name} (${v.dataType})` });
      const doc = this.typeDocs.get(v.dataType);
      if (!doc) continue;
      for (const f of fieldLeaves(doc, this.typeDocs)) {
        out.push({ value: `${v.name}.${f.path}`, label: `${v.name}.${f.path} (${f.dataType}${f.array ? `[${f.array}]` : ''})` });
      }
    }
    return out;
  }
  /** Объекты окна, которые могут выбрасывать событие: объект с событиями модели (кнопка, невидимая кнопка) и экземпляр faceplate с объявленными событиями. */
  private eventSources(): Array<{ name: string; kinds: string[] }> {
    const out: Array<{ name: string; kinds: string[] }> = [];
    for (const o of this.typeDoc.objects ?? []) {
      const own = objectEvents(o.type).map((k) => k.id);
      if (own.length) out.push({ name: o.name, kinds: own });
      else if (o.type.startsWith('faceplate:')) {
        const nested = getFaceplate(o.type.slice('faceplate:'.length));
        const kinds = (nested?.events ?? []).map((e) => e.name).filter(Boolean);
        if (kinds.length) out.push({ name: o.name, kinds });
      }
    }
    return out;
  }
  private addEvent(): void {
    const src = this.eventSources()[0];
    if (!src) {
      this.ctx.messages.post({ level: 'warning', source: 'Визуализация', text: 'в окне нет объекта с событием: добавьте кнопку или экземпляр faceplate с событиями' });
      return;
    }
    this.commit(() => {
      const list = (this.typeDoc.events ??= []);
      let n = list.length + 1;
      while (list.some((e) => e.name === `event${n}`)) n++;
      list.push({ name: `event${n}`, item: src.name, event: src.kinds[0] });
    });
  }
  private updateEvent(i: number, patch: Partial<FaceplateEvent>): void {
    this.commit(() => {
      const list = this.typeDoc.events ?? [];
      const ev = list[i];
      if (!ev) return;
      if (patch.name !== undefined) {
        const name = patch.name.trim();
        if (!name || list.some((x, k) => k !== i && x.name === name)) {
          this.ctx.messages.post({ level: 'error', source: 'Визуализация', text: 'недопустимое или повторное имя события' });
          this.paint();
          return;
        }
        ev.name = name;
      }
      if (patch.item !== undefined) {
        ev.item = patch.item;
        const kinds = this.eventSources().find((s) => s.name === patch.item)?.kinds ?? [];
        if (!kinds.includes(ev.event)) ev.event = kinds[0] ?? '';
      }
      if (patch.event !== undefined) ev.event = patch.event;
      if (patch.comment !== undefined) { if (patch.comment) ev.comment = patch.comment; else delete ev.comment; }
    });
  }
  private removeEvent(i: number): void {
    this.commit(() => { (this.typeDoc.events ?? []).splice(i, 1); });
  }
  /** Подвкладка «Интерфейс» типа: переменные и привязки свойств выбранного объекта. */
  /** В типе faceplate «Тег» (source) — выбор переменной типа; хранится в bindings['props.source'], как и строка «Привязки свойств». */
  protected override customPropField(s: PropSpec, cur: unknown): TemplateResult | null {
    if (s.key !== 'source') return null;
    const o = this.doc.objects[this.primary];
    if (!o) return null;
    const v = String(o.bindings?.['props.source'] ?? o.bindings?.source ?? cur ?? '');
    const opts = this.varRefOptions();
    if (v && !opts.some((x) => x.value === v)) opts.unshift({ value: v, label: v });
    return html`<label class="viz-row" title=${s.hint ?? ''}><span>${s.label}</span>
      <select @change=${(e: Event) => this.setTypeBinding('props.source', (e.target as HTMLSelectElement).value, 'source')}>
        <option value="" ?selected=${v === ''}>— нет —</option>
        ${opts.map((x) => html`<option value=${x.value} ?selected=${v === x.value}>${x.label}</option>`)}
      </select></label>`;
  }
  private renderTypeInterface(el: HTMLElement): void {
    const o = this.doc.objects[this.primary];
    render(html`<div style="display:flex;flex-direction:column;gap:4px">
      <div class="viz-tgroup-title">Переменные</div>
      ${this.typeDoc.variables.map((v, i) => html`<div class="viz-row">
        <input .value=${v.name} @change=${(e: Event) => this.renameVariable(v.name, (e.target as HTMLInputElement).value)}>
        <select @change=${(e: Event) => this.commit(() => { v.dataType = (e.target as HTMLSelectElement).value; })}>
          ${[...new Set([v.dataType, ...this.scadaTypes.filter((t) => t === v.dataType || !this.typeDoc.variables.some((x) => x.dataType === t))])].map((t) => html`<option value=${t} ?selected=${t === v.dataType}>${t}</option>`)}
        </select>
        <button @click=${() => this.removeVariable(i)}>×</button></div>`)}
      <button @click=${() => this.commit(() => {
        let n = this.typeDoc.variables.length + 1;
        while (this.typeDoc.variables.some((v) => v.name === `var${n}`)) n++;
        this.typeDoc.variables.push({ name: `var${n}`, dataType: 'String', default: '' });
      })}>Добавить переменную</button>
      ${o ? html`<div class="viz-tgroup-title">${o.type.startsWith('faceplate:') ? 'Привязки переменных' : 'Привязки свойств'}</div>
        ${(() => {
          const nested = o.type.startsWith('faceplate:') ? getFaceplate(o.type.slice('faceplate:'.length)) : undefined;
          // Вложенный экземпляр: его переменные привязываются к переменным внешнего типа, ключ привязки — имя переменной.
          // Обычный объект: свойства, которые движок берёт из привязки (fill, source, text) — только те, что есть у типа объекта.
          const rows: Array<{ key: string; alias: string; label: string }> = nested
            ? (nested.variables ?? []).map((v) => ({ key: v.name, alias: '', label: `${v.name} (${v.dataType})` }))
            : (typeOf(o.type)?.props ?? [])
                .filter((d) => ['fill', 'source', 'text'].includes(d.key))
                .map((d) => ({ key: `props.${d.key}`, alias: d.key, label: `props.${d.key}` }));
          if (!rows.length) return html`<div class="viz-props mute">${nested ? 'У типа экземпляра нет переменных' : 'У объекта нет привязываемых свойств'}</div>`;
          return rows.map(({ key, alias, label }) => {
            // движок принимает и «props.source», и «source», и props.source: показываем заданное в любом виде
            const cur = String(o.bindings?.[key] ?? (alias ? o.bindings?.[alias] : undefined) ?? (alias === 'source' ? o.props?.source : undefined) ?? '');
            const opts = this.varRefOptions();
            // значение привязки, которого нет среди полей (устаревшая ссылка), показываем отдельной опцией, чтобы не терялось
            if (cur && !opts.some((x) => x.value === cur)) opts.unshift({ value: cur, label: cur });
            return html`<label>${label}
            <select @change=${(e: Event) => this.setTypeBinding(key, (e.target as HTMLSelectElement).value, alias)}>
              <option value="" ?selected=${cur === ''}>— нет —</option>
              ${opts.map((x) => html`<option value=${x.value} ?selected=${cur === x.value}>${x.label}</option>`)}</select></label>`;
          });
        })()}` : nothing}
    </div>`, el);
  }
  /** Подвкладка «События» типа: объявления событий интерфейса. */
  private renderTypeEvents(el: HTMLElement): void {
    const sources = this.eventSources();
    render(html`<div style="display:flex;flex-direction:column;gap:4px">
      <div class="viz-tgroup-title">События</div>
      ${(this.typeDoc.events ?? []).map((ev, i) => {
        const kinds = sources.find((s) => s.name === ev.item)?.kinds ?? [];
        return html`<div class="viz-row">
          <input .value=${ev.name} title="Имя события в интерфейсе типа" @change=${(e: Event) => this.updateEvent(i, { name: (e.target as HTMLInputElement).value })}>
          <select @change=${(e: Event) => this.updateEvent(i, { item: (e.target as HTMLSelectElement).value })}>
            ${!sources.some((s) => s.name === ev.item) ? html`<option value=${ev.item} ?selected=${true}>${ev.item}</option>` : nothing}
            ${sources.map((s) => html`<option value=${s.name} ?selected=${s.name === ev.item}>${s.name}</option>`)}
          </select>
          <select @change=${(e: Event) => this.updateEvent(i, { event: (e.target as HTMLSelectElement).value })}>
            ${!kinds.includes(ev.event) ? html`<option value=${ev.event} ?selected=${true}>${ev.event}</option>` : nothing}
            ${kinds.map((k) => html`<option value=${k} ?selected=${k === ev.event}>${k}</option>`)}
          </select>
          <button title="Удалить событие" @click=${() => this.removeEvent(i)}>×</button></div>`;
      })}
      <button @click=${() => this.addEvent()}>Добавить событие</button>
    </div>`, el);
  }
  /**
   * Событие объекта внутри типа: действие задать нельзя — событие включается в интерфейс типа,
   * а действие экземпляр на экране назначит сам.
   */
  private renderExposeEvent(el: HTMLElement, o: ScreenObject, kind: string): void {
    const mine = (this.typeDoc.events ?? []).map((ev, i) => ({ ev, i })).filter(({ ev }) => ev.item === o.name && ev.event === kind);
    render(html`<div style="display:flex;flex-direction:column;gap:4px">
      <div class="viz-tgroup-title">Событие интерфейса</div>
      ${mine.length
        ? mine.map(({ ev, i }) => html`<div class="viz-row">
            <input .value=${ev.name} title="Имя события в интерфейсе типа" @change=${(e: Event) => this.updateEvent(i, { name: (e.target as HTMLInputElement).value })}>
            <button title="Убрать из интерфейса" @click=${() => this.removeEvent(i)}>×</button></div>`)
        : html`<div class="viz-props mute">Событие не включено в интерфейс типа</div>`}
      <button class="viz-expose" @click=${() => this.exposeEvent(o.name, kind)}>Создать событие интерфейса</button>
      <div class="viz-props mute">Действие для события задаётся у экземпляра на экране</div>
    </div>`, el);
  }
  private exposeEvent(item: string, event: string): void {
    this.commit(() => {
      const list = (this.typeDoc.events ??= []);
      let n = list.length + 1;
      while (list.some((e) => e.name === `event${n}`)) n++;
      list.push({ name: `event${n}`, item, event });
    });
  }
  /** Секции вкладки «События» типа: у выбранного объекта — его события (включение в интерфейс типа), без выделения — события интерфейса. */
  private typeEventSections(): Array<{ id: string; title: string; tab?: string; render(el: HTMLElement): void }> {
    const o = this.doc.objects[this.primary];
    if (!o) return [{ id: 'fpev', title: 'События', tab: 'events', render: (el: HTMLElement) => this.renderTypeEvents(el) }];
    const own = objectEvents(o.type).map((k) => ({ id: k.id, title: k.title }));
    const kinds = own.length
      ? own
      : o.type.startsWith('faceplate:')
        ? (getFaceplate(o.type.slice('faceplate:'.length))?.events ?? []).map((ev) => ({ id: ev.name, title: ev.name }))
        : [];
    if (!kinds.length) return [{ id: 'fpev', title: 'События', tab: 'events', render: (el: HTMLElement) => this.renderEmptyTab(el) }];
    return kinds.map((k) => ({ id: `ev:${k.id}`, title: k.title, tab: 'events', render: (el: HTMLElement) => this.renderExposeEvent(el, o, k.id) }));
  }
  override properties(): { tabs?: Array<{ id: string; title: string }>; sections: Array<{ id: string; title: string; tab?: string; render(el: HTMLElement): void }> } {
    // тип faceplate — подвкладки как в TIA Portal: Свойства | Интерфейс | Анимации | События | Тексты
    // «Свойства» — только разделы свойств выбранного объекта; события объекта — на вкладке «События»
    const base = super.properties().sections.filter((s) => s.title && (s.tab ?? 'props') === 'props');
    return { tabs: FP_TABS, sections: [
      ...base,
      { id: 'faceplate', title: 'Переменные', tab: 'iface', render: (el: HTMLElement) => this.renderTypeInterface(el) },
      ...this.animSections(this.doc.objects[this.primary] ?? null),
      ...this.typeEventSections(),
      { id: 'texts', title: 'Тексты', tab: 'texts', render: (el: HTMLElement) => this.renderEmptyTab(el) },
    ] };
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
    const doc: ScreenModel = emptyScreen(name);
    try {
      await this.ctx.project.draft(path, JSON.stringify(doc, null, 2) + '\n');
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

/** Свободное имя экрана по умолчанию: screen1, screen2, … */
function nextScreenName(names: string[]): string {
  for (let i = 1; ; i++) if (!names.includes(`screen${i}`)) return `screen${i}`;
}

/** Шаблон пустого экрана (как в редакторе списка экранов). */
function emptyScreen(name: string): ScreenModel {
  return { name, width: 1280, height: 720, background: '#0e141a', objects: [] };
}

/** Свободное имя всплывающего окна по умолчанию: popup1, popup2, … */
function nextPopupName(names: string[]): string {
  for (let i = 1; ; i++) if (!names.includes(`popup${i}`)) return `popup${i}`;
}

/** Шаблон пустого всплывающего окна: верхняя панель видна (перетаскивание и закрытие). */
function emptyPopup(name: string): ScreenModel {
  return { name, width: 480, height: 320, background: '#0e141a', titleBar: true, objects: [] };
}

/**
 * Элемент панели «Слои». Живёт в правой панели оболочки, которая не подписана на каналы редактора,
 * поэтому сам подписывается на событие `viz-doc` и перерисовывается; при переключении вкладки
 * элемент удаляется и подписка снимается.
 */
class VizLayersPanel extends HTMLElement {
  private ed: ScreenEditor | null = null;
  private readonly onDoc = (): void => this.paintPanel();
  connectedCallback(): void {
    if (!this.style.height) this.style.cssText = 'display:flex;flex-direction:column;height:100%;min-height:0';
    window.addEventListener('viz-doc', this.onDoc);
    this.paintPanel();
  }
  disconnectedCallback(): void { window.removeEventListener('viz-doc', this.onDoc); }
  set editor(ed: ScreenEditor | null) { this.ed = ed; this.paintPanel(); }
  get editor(): ScreenEditor | null { return this.ed; }
  private paintPanel(): void { if (this.ed) render(this.ed.layersView(), this); }
}
if (!customElements.get('viz-layers-panel')) customElements.define('viz-layers-panel', VizLayersPanel);

export const activate: Activate = (shell: Shell): void => {
  if (shell.version !== SHELL_VERSION) return;
  shell.editors.register('screens', { open: (ctx: EditorContext) => new ScreensEditor(ctx).init() });
  shell.editors.register('faceplate', { open: async (ctx: EditorContext) => {
    const ed = await new FaceplateEditor(ctx, ctx.object.id).init();
    ed.libraryDrop = makeLibraryDrop(ed, ctx);
    return ed;
  } });
  /**
   * Файлы шаблона faceplate для проекта: проверяет зависимые типы данных и разбирает конфликт имени
   * с проектом (заменить / переименовать / отмена). `null` — работа прервана: пользователь отказался
   * или ошибка (сообщение уже показано).
   */
  const prepareFaceplateFiles = async (item: LibraryItemDoc): Promise<Array<{ path: string; content: string }> | null> => {
    const files = await faceplateLibraryKind.import(item);
    const required = new Set<string>();
    for (const r of item.requires ?? []) if (r.kind === 'type') required.add(r.name);
    const payload = item.payload as FaceplateType | null;
    for (const r of payload ? faceplateRequires(payload) : []) required.add(r.name);
    for (const name of required) {
      if (shell.project && !(await shell.project.read(`types/${name}.json`, { draft: true }))) {
        shell.messages.post({ level: 'error', source: 'Визуализация', text: `нет зависимого типа данных: ${name}` });
        return null;
      }
    }
    const target = files[0]?.path;
    const existing = target && shell.project ? await shell.project.read(target, { draft: true }) : null;
    if (!existing || !shell.dialog) return files;
    const r = await shell.dialog({
      title: 'Шаблон faceplate',
      text: `Тип «${item.name}» уже есть в проекте.`,
      fields: [{ id: 'name', label: 'Имя для вставки', value: item.name }],
      buttons: [{ id: 'replace', label: 'Заменить', primary: true }, { id: 'rename', label: 'Переименовать' }, { id: 'cancel', label: 'Отмена' }],
    });
    if (r?.button === 'cancel' || !r) return null;
    if (r.button === 'rename') {
      const name = (r.values.name ?? '').trim();
      if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(name)) {
        shell.messages.post({ level: 'error', source: 'Визуализация', text: `недопустимое имя типа: "${name}"` });
        return null;
      }
      if (name !== item.name && shell.project && (await shell.project.read(`${LIBRARY_PREFIX}${name}.json`, { draft: true }))) {
        shell.messages.post({ level: 'error', source: 'Визуализация', text: `тип faceplate уже существует: «${name}»` });
        return null;
      }
      const raw = JSON.parse(files[0].content) as FaceplateLibraryItem;
      const doc = unwrapFaceplate(raw);
      if (!doc) return null;
      doc.name = name;
      raw.name = name;
      raw.comment = faceplateComment(doc);
      const lib = JSON.stringify(raw, null, 2) + '\n';
      const mirror = JSON.stringify(doc, null, 2) + '\n';
      return [{ path: `${LIBRARY_PREFIX}${name}.json`, content: lib }, { path: `${FACEPLATES_PREFIX}${name}.json`, content: mirror }];
    }
    return files;
  };
  /**
   * Вставить шаблон faceplate в редактор экрана (или типа faceplate) экземпляром. `at` — точка броска
   * мышью в координатах экрана; без неё объект ставится по умолчанию. Возвращает true, если элемент
   * обработан (вставлен, либо пользователь отменил, либо показана ошибка).
   */
  const insertFaceplate = async (editor: ScreenEditor, ctx: EditorContext, item: LibraryItemDoc, scope: string, at?: { x: number; y: number } | null): Promise<boolean> => {
    let doc: FaceplateType | null;
    if (scope === 'project') {
      // элемент библиотеки проекта уже указывает на тип проекта — файлы писать не нужно
      const raw = unwrapFaceplate(item);
      doc = raw ? { ...raw, name: item.name } : null;
    } else {
      // шаблон из внешней библиотеки сначала переносится в проект (библиотека + зеркало)
      const files = await prepareFaceplateFiles(item);
      if (!files) return true; // отменено или ошибка — сообщение уже показано
      for (const f of files) {
        const cur = await ctx.project.read(f.path);
        await ctx.project.write(f.path, f.content, cur?.version ?? null);
      }
      const lib = files.find((f) => f.path.startsWith(LIBRARY_PREFIX));
      doc = lib ? unwrapFaceplate(JSON.parse(lib.content)) : null;
    }
    if (!doc) {
      shell.messages.post({ level: 'error', source: 'Визуализация', text: `элемент «${item.name}» не является шаблоном faceplate` });
      return true;
    }
    const errors = validateFaceplate(doc).filter((i) => i.level === 'error');
    if (errors.length) {
      shell.messages.post({ level: 'error', source: 'Визуализация', text: `шаблон «${item.name}» некорректен: ${errors[0].message}` });
      return true;
    }
    upsertCatalog([doc]);
    // сначала экземпляр на холст и перерисовка в следующем кадре (браузер может не перерисовать DOM,
    // изменённый внутри drop, до следующего действия), затем остальные вкладки перечитают каталог
    editor.addObject(`faceplate:${doc.name}`, at);
    editor.repaintSoon();
    window.dispatchEvent(new CustomEvent('viz-faceplate-saved', { detail: { name: doc.name, version: doc.version } }));
    shell.messages.post({ level: 'info', source: 'Визуализация', text: editor instanceof FaceplateEditor
      ? `faceplate «${doc.name}» вставлен в тип`
      : `faceplate «${doc.name}» вставлен на экран` });
    return true;
  };
  // бросок элемента библиотеки на холст (вид faceplate — экземпляром под курсор); общий для экрана и типа
  const makeLibraryDrop = (editor: ScreenEditor, ctx: EditorContext) => async (p: DragPayload, e: DragEvent): Promise<void> => {
    if (p.itemKind !== 'faceplate' || !p.scope || !p.itemPath) return;
    if (!ctx.library) {
      shell.messages.post({ level: 'error', source: 'Визуализация', text: 'оболочка не даёт читать библиотеку' });
      return;
    }
    try {
      const item = await ctx.library.read(p.scope, p.itemPath);
      await insertFaceplate(editor, ctx, item, p.scope, editor.dropPoint(e));
    } catch (err) {
      shell.messages.post({ level: 'error', source: 'Визуализация', text: err instanceof Error ? err.message : String(err) });
    }
  };
  shell.editors.register('screen', { open: async (ctx: EditorContext) => {
    const ed = await new ScreenEditor(ctx, ctx.object.id).init();
    ed.libraryDrop = makeLibraryDrop(ed, ctx);
    ed.dialog = shell.dialog ?? null;
    return ed;
  } });
  // Всплывающее окно — тот же документ экрана, но из папки popups/ и со свойствами окна (заголовок, верхняя панель).
  shell.editors.register('popup', { open: async (ctx: EditorContext) => {
    const ed = await new ScreenEditor(ctx, ctx.object.id, { popup: true }).init();
    ed.libraryDrop = makeLibraryDrop(ed, ctx);
    ed.dialog = shell.dialog ?? null;
    return ed;
  } });
  /** Где используется тип faceplate: экраны проекта и другие типы (их окна) — рабочая папка и черновик. */
  const faceplateUsers = async (name: string): Promise<string[]> => {
    if (!shell.project) return [];
    const ref = `faceplate:${name}`;
    const out: string[] = [];
    const scan = async (prefix: string, label: string, skip?: string): Promise<void> => {
      const files = await shell.project!.list(prefix, { draft: true });
      for (const f of files) {
        if (!f.path.startsWith(prefix) || !f.path.endsWith('.json') || f.path === skip) continue;
        const raw = await shell.project!.read(f.path, { draft: true });
        if (!raw) continue;
        let doc: any;
        try { doc = JSON.parse(raw.content); } catch { continue; }
        const windows: any[] = [...(doc?.windows ?? []), ...(doc?.views ?? [])];
        const objs: any[] = [...(doc?.objects ?? []), ...windows.flatMap((w) => w?.objects ?? [])];
        if (objs.some((o) => o?.type === ref)) out.push(`${label} «${f.path.slice(prefix.length, -'.json'.length)}»`);
      }
    };
    await scan(SCREENS_PREFIX, 'экран');
    await scan(POPUPS_PREFIX, 'всплывающее окно');
    await scan(FACEPLATES_PREFIX, 'шаблон', `${FACEPLATES_PREFIX}${name}.json`);
    return out;
  };
  shell.library.registerKind('faceplate', {
    export: (ref, ctx) => exportFaceplate(ref, ctx),
    // Новый тип создаётся в библиотеке проекта: рабочая папка библиотеки показывает черновик сразу.
    create: {
      label: shell.t('faceplate.create'),
      run: async () => {
        const files = await shell.project?.list(LIBRARY_PREFIX, { draft: true }) ?? [];
        const names = files.filter((f) => f.path.startsWith(LIBRARY_PREFIX) && f.path.endsWith('.json'))
          .map((f) => f.path.slice(LIBRARY_PREFIX.length, -'.json'.length));
        let n = 1;
        while (names.includes(`faceplate${n}`)) n++;
        const r = await shell.dialog?.({ title: 'Создать тип faceplate',
          fields: [{ id: 'name', label: 'Имя типа', value: `faceplate${n}` }],
          buttons: [{ id: 'ok', label: 'Создать', primary: true }, { id: 'cancel', label: 'Отмена' }] });
        if (r?.button !== 'ok') return;
        const name = (r.values.name ?? '').trim();
        if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(name)) { shell.messages.post({ level: 'error', source: 'Визуализация', text: `недопустимое имя типа: "${name}"` }); return; }
        if (names.includes(name)) { shell.messages.post({ level: 'error', source: 'Визуализация', text: `тип faceplate уже существует: "${name}"` }); return; }
        try {
          const doc = emptyType(name);
          await shell.project?.draft(`${LIBRARY_PREFIX}${name}.json`, JSON.stringify(wrapFaceplate(doc), null, 2) + '\n');
          await shell.project?.draft(`${FACEPLATES_PREFIX}${name}.json`, JSON.stringify(doc, null, 2) + '\n');
          shell.open?.({ kind: 'viz:faceplate', id: name });
        } catch (e) { shell.messages.post({ level: 'error', source: 'Визуализация', text: e instanceof Error ? e.message : String(e) }); }
      },
    },
    // Нельзя удалить тип, пока он используется на экранах или в других шаблонах.
    canDelete: async (item, scope) => {
      if (scope !== 'project') return null;
      const users = await faceplateUsers(item.name);
      return users.length ? `тип faceplate «${item.name}» используется: ${users.join(', ')} — удаление запрещено` : null;
    },
    // FR-002: двойной клик по типу в панели «Библиотеки» открывает редактор документа типа.
    open: async (item) => {
      if (!shell.project || !(await shell.project.read(`${LIBRARY_PREFIX}${item.name}.json`, { draft: true }))) {
        shell.messages.post({ level: 'warning', source: 'Визуализация', text: `тип «${item.name}» отсутствует в проекте — вставьте его из библиотеки` });
        return null;
      }
      return { kind: 'viz:faceplate', id: item.name };
    },
    import: async (item) => (await prepareFaceplateFiles(item)) ?? [],
    // Вставка в открытый редактор, который принимает вид: экран или тип faceplate (acceptsLibraryKinds манифеста).
    insert: async (item, editor, ctx, scope) => {
      if (!(editor instanceof ScreenEditor)) return false;
      return insertFaceplate(editor, ctx, item, scope, null);
    },
  });
  shell.commands.register('faceplate.toLibrary', async ({ editor, ctx }): Promise<void> => {
    if (!editor || !ctx) return;
    const ref = `faceplate:${ctx.object.id}`;
    try {
      const items = await exportFaceplate(ref, ctx);
      if (!items.length) shell.messages.post({ level: 'warning', source: 'Визуализация', text: 'тип не найден в проекте' });
      else shell.messages.post({ level: 'info', source: 'Визуализация', text: `тип «${items[0].name}» готов к сохранению в библиотеку` });
    } catch (e) { shell.messages.post({ level: 'error', source: 'Визуализация', text: e instanceof Error ? e.message : String(e) }); }
  });
  // Тулбокс — палитра объектов для редактора экрана и редактора типа faceplate (FR-001).
  // Типы faceplate здесь не показываются: их вставляют в экран из библиотеки проекта (вид «faceplate»).
  const renderToolbox = (el: HTMLElement, active: PanelContext): void => {
      const ed = active.editor as ScreenEditor | null;
      render(html`<div class="viz-toolbox">
        ${TOOL_GROUPS.map((g) => html`<div class="viz-tgroup">
          <div class="viz-tgroup-title">${g.title}</div>
          <div class="viz-tgrid">${g.types.map((type) => {
            const t = typeOf(type);
            if (!t) return html``;
            return html`<button class="viz-tool" title=${t.label} draggable="true"
              @dragstart=${(e: DragEvent) => active.ctx?.startDrag?.(e, { kind: 'viz-tool', ref: type, label: t.label })}
              @click=${() => ed?.addObject?.(type)}>
              <span class="viz-tool-ico">${TOOL_ICONS[type] ?? ''}</span>
              <span class="viz-tool-lbl">${t.label}</span>
            </button>`;
          })}</div>
        </div>`)}
      </div>`, el);
  };
  shell.panels.register('toolbox', { title: 'Тулбокс', when: 'editor:screen', render: renderToolbox });
  shell.panels.register('toolbox-faceplate', { title: 'Тулбокс', when: 'editor:faceplate', render: renderToolbox });
  shell.panels.register('toolbox-popup', { title: 'Тулбокс', when: 'editor:popup', render: renderToolbox });
  // Слои — вкладка правой панели: 30 слоёв с объектами, кнопки порядка Z сверху.
  const renderLayers = (el: HTMLElement, active: PanelContext): void => {
    const ed = active.editor as ScreenEditor | null;
    if (!ed || typeof ed.layersView !== 'function') { render(html`<div class="viz-hint">Откройте экран</div>`, el); return; }
    render(html`<viz-layers-panel .editor=${ed}></viz-layers-panel>`, el);
  };
  shell.panels.register('layers', { title: 'Слои', when: 'editor:screen', render: renderLayers });
  shell.panels.register('layers-faceplate', { title: 'Слои', when: 'editor:faceplate', render: renderLayers });
  shell.panels.register('layers-popup', { title: 'Слои', when: 'editor:popup', render: renderLayers });
  // Узел «Экраны» раскрывается как «Типы»/«Теги»: каждый экран — команда, открывающая редактор.
  // Правая кнопка по узлу → «Создать экран»: имя спрашивается диалогом оболочки, экран сразу открывается.
  shell.tree.provide('screens', {
    children: async (): Promise<TreeNode[]> => {
      try {
        const r = await fetch('/api/eng/files?prefix=' + encodeURIComponent('modules/viz/screens/') + '&draft=1');
        if (!r.ok) return [];
        const j = (await r.json()) as { files?: Array<{ path: string }> };
        const screens = (j.files ?? [])
          .filter((f) => f.path.startsWith('modules/viz/screens/') && f.path.endsWith('.json'))
          .map((f) => {
            const name = f.path.slice('modules/viz/screens/'.length, -'.json'.length);
            return { id: `screen:${name}`, title: name, kind: 'command' as const, icon: 'screen', open: { kind: 'viz:screen', id: name } };
          })
          .sort((a, b) => a.title.localeCompare(b.title));
        // подпапка «Всплывающие окна»: свой провайдер дерева с id viz:popups
        return [{ id: 'viz:popups', title: 'Всплывающие окна', kind: 'container' as const, icon: 'screen' }, ...screens];
      } catch { return []; }
    },
    menu: (nodeId: string): TreeMenuAction[] => {
      const api = shell.project, open = shell.open, ask = shell.dialog, close = shell.close;
      if (!api) return [];
      const fail = (e: unknown): void => shell.messages.post({ level: 'error', source: 'Визуализация', text: e instanceof Error ? e.message : String(e) });
      // Узел модуля: создать экран.
      if (nodeId.endsWith(':screens') || nodeId === 'screens') {
        if (!open) return [];
        return [{
          id: 'createScreen',
          label: 'Создать экран…',
          run: async (): Promise<void> => {
            try {
              const files = await api.list(SCREENS_PREFIX, { draft: true });
              const names = files
                .filter((f) => f.path.startsWith(SCREENS_PREFIX) && f.path.endsWith('.json'))
                .map((f) => f.path.slice(SCREENS_PREFIX.length, -'.json'.length));
              const r = await ask?.({
                title: 'Новый экран',
                fields: [{ id: 'name', label: 'Имя экрана', value: nextScreenName(names) }],
                buttons: [{ id: 'ok', label: 'Создать', primary: true }, { id: 'cancel', label: 'Отмена' }],
              });
              if (!r || r.button !== 'ok') return;
              const name = (r.values.name ?? '').trim();
              if (!/^[\w-]+$/.test(name)) { shell.messages.post({ level: 'error', source: 'Визуализация', text: `недопустимое имя экрана: "${name}"` }); return; }
              if (names.includes(name)) { shell.messages.post({ level: 'error', source: 'Визуализация', text: `экран "${name}" уже существует` }); return; }
              await api.draft(`${SCREENS_PREFIX}${name}.json`, JSON.stringify(emptyScreen(name), null, 2) + '\n');
              open({ kind: 'viz:screen', id: name });
            } catch (e) { fail(e); }
          },
        }];
      }
      // Экран в дереве: удалить вместе с файлом (с подтверждением).
      const m = /^screen:(.+)$/.exec(nodeId);
      if (m) {
        const name = m[1];
        return [{
          id: 'deleteScreen',
          label: 'Удалить экран…',
          run: async (): Promise<void> => {
            try {
              const r = await ask?.({
                title: 'Удалить экран',
                text: `Экран "${name}" и его файл будут удалены.`,
                buttons: [{ id: 'ok', label: 'Удалить', primary: true }, { id: 'cancel', label: 'Отмена' }],
              });
              if (!r || r.button !== 'ok') return;
              close?.({ kind: 'viz:screen', id: name }); // вкладку закрываем до удаления файла
              const path = `${SCREENS_PREFIX}${name}.json`;
              await api.draft(path, null).catch(() => {});
              const f = await api.read(path);
              if (!f) { shell.messages.post({ level: 'warning', source: 'Визуализация', text: `экран "${name}" уже удалён` }); return; }
              await api.remove(path, f.version);
              shell.messages.post({ level: 'info', source: 'Визуализация', text: `экран "${name}" удалён` });
            } catch (e) { fail(e); }
          },
        }];
      }
      return [];
    },
  });
  // Подпапка «Всплывающие окна» дерева слева: документы popups/<имя>.json, создание и удаление — правая кнопка по узлу.
  shell.tree.provide('popups', {
    children: async (): Promise<TreeNode[]> => {
      try {
        const r = await fetch('/api/eng/files?prefix=' + encodeURIComponent(POPUPS_PREFIX) + '&draft=1');
        if (!r.ok) return [];
        const j = (await r.json()) as { files?: Array<{ path: string }> };
        return (j.files ?? [])
          .filter((f) => f.path.startsWith(POPUPS_PREFIX) && f.path.endsWith('.json'))
          .map((f) => {
            const name = f.path.slice(POPUPS_PREFIX.length, -'.json'.length);
            return { id: `popup:${name}`, title: name, kind: 'command' as const, icon: 'screen', open: { kind: 'viz:popup', id: name } };
          })
          .sort((a, b) => a.title.localeCompare(b.title));
      } catch { return []; }
    },
    menu: (nodeId: string): TreeMenuAction[] => {
      const api = shell.project, open = shell.open, ask = shell.dialog, close = shell.close;
      if (!api) return [];
      const fail = (e: unknown): void => shell.messages.post({ level: 'error', source: 'Визуализация', text: e instanceof Error ? e.message : String(e) });
      // Узел «Всплывающие окна»: создать окно.
      if (nodeId === 'viz:popups' || nodeId.endsWith(':popups')) {
        if (!open) return [];
        return [{
          id: 'createPopup',
          label: 'Создать всплывающее окно…',
          run: async (): Promise<void> => {
            try {
              const files = await api.list(POPUPS_PREFIX, { draft: true });
              const names = files
                .filter((f) => f.path.startsWith(POPUPS_PREFIX) && f.path.endsWith('.json'))
                .map((f) => f.path.slice(POPUPS_PREFIX.length, -'.json'.length));
              const r = await ask?.({
                title: 'Новое всплывающее окно',
                fields: [{ id: 'name', label: 'Имя окна', value: nextPopupName(names) }],
                buttons: [{ id: 'ok', label: 'Создать', primary: true }, { id: 'cancel', label: 'Отмена' }],
              });
              if (!r || r.button !== 'ok') return;
              const name = (r.values.name ?? '').trim();
              if (!/^[\w-]+$/.test(name)) { shell.messages.post({ level: 'error', source: 'Визуализация', text: `недопустимое имя всплывающего окна: "${name}"` }); return; }
              if (names.includes(name)) { shell.messages.post({ level: 'error', source: 'Визуализация', text: `всплывающее окно "${name}" уже существует` }); return; }
              await api.draft(`${POPUPS_PREFIX}${name}.json`, JSON.stringify(emptyPopup(name), null, 2) + '\n');
              open({ kind: 'viz:popup', id: name });
            } catch (e) { fail(e); }
          },
        }];
      }
      // Всплывающее окно в дереве: удалить вместе с файлом (с подтверждением).
      const m = /^popup:(.+)$/.exec(nodeId);
      if (m) {
        const name = m[1];
        return [{
          id: 'deletePopup',
          label: 'Удалить всплывающее окно…',
          run: async (): Promise<void> => {
            try {
              const r = await ask?.({
                title: 'Удалить всплывающее окно',
                text: `Всплывающее окно "${name}" и его файл будут удалены.`,
                buttons: [{ id: 'ok', label: 'Удалить', primary: true }, { id: 'cancel', label: 'Отмена' }],
              });
              if (!r || r.button !== 'ok') return;
              close?.({ kind: 'viz:popup', id: name });
              const path = `${POPUPS_PREFIX}${name}.json`;
              await api.draft(path, null).catch(() => {});
              const f = await api.read(path);
              if (!f) { shell.messages.post({ level: 'warning', source: 'Визуализация', text: `всплывающее окно "${name}" уже удалено` }); return; }
              await api.remove(path, f.version);
              shell.messages.post({ level: 'info', source: 'Визуализация', text: `всплывающее окно "${name}" удалено` });
            } catch (e) { fail(e); }
          },
        }];
      }
      return [];
    },
  });

};

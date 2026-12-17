// Библиотечный вид «faceplate»: канонический документ в библиотеке проекта + зеркало в разделе viz.
import type { EditorContext, LibraryItemDoc, LibraryKindHandler } from '@scada/ui-sdk';
import { FACEPLATES_PREFIX, LIBRARY_PREFIX } from './faceplates.js';
import type { FaceplateType } from './model.js';
import { validateFaceplate } from './validate.js';

export const FACEPLATE_LIBRARY_KIND = 'faceplate';
const PRIMITIVES = new Set(['Bool', 'DInt', 'Int', 'Real', 'LReal', 'String', 'Word', 'DWord', 'LWord', 'Byte', 'Time', 'Date', 'SInt', 'USInt', 'UInt', 'UDInt', 'SWord', 'SLInt', 'ULInt', 'Char', 'WChar']);

export async function exportFaceplate(ref: string, ctx: EditorContext): Promise<LibraryItemDoc[]> {
  const name = ref.split(':').pop() ?? '';
  if (!name) return [];
  const file = await ctx.project.read(`${LIBRARY_PREFIX}${name}.json`);
  if (!file) return [];
  const doc = JSON.parse(file.content) as FaceplateType;
  if (validateFaceplate(doc).some((i) => i.level === 'error')) {
    throw new Error(`тип «${name}» не проходит проверку и не может быть сохранён в библиотеку`);
  }
  const requires = [...new Set(doc.variables.map((v) => v.dataType).filter((t) => !PRIMITIVES.has(t)))]
    .map((t) => ({ kind: 'type', name: t }));
  return [{ kind: FACEPLATE_LIBRARY_KIND, name: doc.name, version: doc.version,
    comment: `Faceplate ${doc.name} (${doc.windows.length} окон)`, payload: doc, requires }];
}

export async function importFaceplate(item: LibraryItemDoc): Promise<Array<{ path: string; content: string }>> {
  const doc = { ...(item.payload as FaceplateType) };
  const issues = validateFaceplate(doc);
  if (issues.some((i) => i.level === 'error')) throw new Error(`шаблон «${item.name}» некорректен: ${issues[0].message}`);
  const source = (item.payload as FaceplateType)?.origin?.library;
  doc.origin = { library: source || 'library', item: item.name, version: item.version };
  const content = JSON.stringify(doc, null, 2) + '\n';
  return [
    { path: `${LIBRARY_PREFIX}${doc.name}.json`, content },
    { path: `${FACEPLATES_PREFIX}${doc.name}.json`, content },
  ];
}

export const faceplateLibraryKind: LibraryKindHandler = { export: exportFaceplate, import: importFaceplate };

// Библиотечный вид «faceplate»: канонический документ в библиотеке проекта + зеркало в разделе viz.
// В библиотеке тип — элемент library-item (kind 'faceplate', payload — документ типа); в зеркале — сам документ.
import type { EditorContext, LibraryItemDoc, LibraryKindHandler } from '@scada/ui-sdk';
import { FACEPLATE_KIND, FACEPLATES_PREFIX, LIBRARY_PREFIX, unwrapFaceplate, wrapFaceplate } from './faceplates.js';
import type { FaceplateType } from './model.js';
import { validateFaceplate } from './validate.js';

export const FACEPLATE_LIBRARY_KIND = FACEPLATE_KIND;

export async function exportFaceplate(ref: string, ctx: EditorContext): Promise<LibraryItemDoc[]> {
  const name = ref.split(':').pop() ?? '';
  if (!name) return [];
  const file = await ctx.project.read(`${LIBRARY_PREFIX}${name}.json`);
  if (!file) return [];
  const raw = JSON.parse(file.content) as unknown;
  // допустимы оба формата: элемент библиотеки и старый сырой документ типа
  const doc = unwrapFaceplate(raw);
  if (!doc) return [];
  if (validateFaceplate(doc).some((i) => i.level === 'error')) {
    throw new Error(`тип «${name}» не проходит проверку и не может быть сохранён в библиотеку`);
  }
  const wrappedVersion = (raw as { kind?: string; version?: number }).kind === FACEPLATE_KIND ? (raw as { version?: number }).version : undefined;
  return [wrapFaceplate(doc, typeof wrappedVersion === 'number' ? { version: wrappedVersion } : {})];
}

export async function importFaceplate(item: LibraryItemDoc): Promise<Array<{ path: string; content: string }>> {
  const payload = { ...(item.payload as FaceplateType) };
  payload.name = item.name;
  const issues = validateFaceplate(payload);
  if (issues.some((i) => i.level === 'error')) throw new Error(`шаблон «${item.name}» некорректен: ${issues[0].message}`);
  const source = (item.payload as FaceplateType)?.origin?.library;
  // Версия элемента библиотеки и версия документа совпадают (questions.md, п. 117).
  const doc: FaceplateType = { ...payload, version: item.version, origin: { library: source || 'library', item: item.name, version: item.version } };
  return [
    { path: `${LIBRARY_PREFIX}${doc.name}.json`, content: JSON.stringify(wrapFaceplate(doc, { version: item.version }), null, 2) + '\n' },
    { path: `${FACEPLATES_PREFIX}${doc.name}.json`, content: JSON.stringify(doc, null, 2) + '\n' },
  ];
}

export const faceplateLibraryKind: LibraryKindHandler = { export: exportFaceplate, import: importFaceplate };

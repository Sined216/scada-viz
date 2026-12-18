// Каталог типов faceplate: зеркало раздела viz — один источник графики для редактора и оператора.
// В библиотеке проекта тип — элемент библиотеки (kind 'faceplate', payload — документ типа);
// в зеркале modules/viz/faceplates/<имя>.json — сам документ типа. Чтение понимает оба формата.
import { setExtraObjectTypes, type FaceplateType, type FaceplateWindow, type ObjectType } from './model.js';
import { migrateLegacyType, validateFaceplate, type ValidationIssue } from './validate.js';

export const FACEPLATES_PREFIX = 'modules/viz/faceplates/';
export const LIBRARY_PREFIX = 'library/faceplate/';
export const FACEPLATE_KIND = 'faceplate';
const catalog = new Map<string, FaceplateType>();

export interface FaceplateLibraryItem {
  kind: 'faceplate';
  name: string;
  version: number;
  comment?: string;
  payload: FaceplateType;
  requires?: Array<{ kind: string; name: string }>;
}

const PRIMITIVES = new Set(['Bool', 'DInt', 'Int', 'Real', 'LReal', 'String', 'Word', 'DWord', 'LWord', 'Byte', 'Time', 'Date', 'SInt', 'USInt', 'UInt', 'UDInt', 'SWord', 'SLInt', 'ULInt', 'Char', 'WChar']);

/** Пользовательские типы SCADA, используемые переменными типа (requires элемента библиотеки). */
export function faceplateRequires(type: FaceplateType): Array<{ kind: string; name: string }> {
  return [...new Set((type.variables ?? []).map((v) => v.dataType).filter((t) => !PRIMITIVES.has(t)))]
    .map((t) => ({ kind: 'type', name: t }));
}

export function faceplateComment(type: FaceplateType): string {
  return `Faceplate ${type.name} (${type.windows?.length ?? 0} окон)`;
}

/** Документ типа → элемент библиотеки проекта (запись только в этом формате). */
export function wrapFaceplate(type: FaceplateType, opts: { version?: number; comment?: string } = {}): FaceplateLibraryItem {
  return {
    kind: FACEPLATE_KIND,
    name: type.name,
    version: opts.version ?? type.version ?? 1,
    comment: opts.comment ?? faceplateComment(type),
    payload: type,
    requires: faceplateRequires(type),
  };
}

/** Содержимое файла библиотеки (элемент или старый сырой документ) → документ типа. */
export function unwrapFaceplate(raw: unknown): FaceplateType | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.kind === FACEPLATE_KIND && r.payload && typeof r.payload === 'object' && !Array.isArray(r.payload)) {
    return r.payload as FaceplateType;
  }
  // старый формат: файл библиотеки сам был документом типа (v2 или v003 с views/interface)
  if (typeof r.name === 'string' && ('formatVersion' in r || 'windows' in r || 'views' in r || 'interface' in r)) {
    return raw as FaceplateType;
  }
  return null;
}

export function setCatalog(types: FaceplateType[]): void {
  catalog.clear();
  for (const t of types) catalog.set(t.name, t);
  setExtraObjectTypes([...catalog.values()].map((t): ObjectType => ({
    type: `faceplate:${t.name}`,
    label: `Faceplate ${t.name}`,
    defaults: () => ({ name: 'fp1', type: `faceplate:${t.name}`, x: 40, y: 40, bindings: {} }),
    props: [{ key: 'tag', label: 'Тег интерфейса', kind: 'text' }],
  })));
}

export function upsertCatalog(types: FaceplateType[]): void {
  for (const t of types) catalog.set(t.name, t);
  setCatalog([...catalog.values()]);
}

/** Заполнить каталог из раздела проекта `sections.viz` (зеркала типов). */
export function setCatalogFromSection(section: Record<string, unknown>): ValidationIssue[] {
  const types: FaceplateType[] = [];
  const issues: ValidationIssue[] = [];
  for (const [path, value] of Object.entries(section)) {
    if (!path.startsWith('faceplates/') || !path.endsWith('.json')) continue;
    const errs = validateFaceplate(value, path).filter((i) => i.level === 'error');
    for (const i of errs) issues.push(i);
    if (errs.length) continue;
    const migrated = migrateLegacyType(value);
    const type = migrated ?? (value as FaceplateType);
    if (type && typeof type === 'object') types.push(type);
  }
  setCatalog(types);
  return issues;
}

/** Имена всех типов SCADA проекта (примитивы + пользовательские UDT из раздела types/). */
export const SCADA_PRIMITIVES = [
  'Bool', 'SInt', 'USInt', 'Byte', 'Int', 'UInt', 'Word', 'DInt', 'UDInt', 'DWord',
  'LInt', 'ULInt', 'LWord', 'Real', 'LReal', 'Time', 'Date', 'Char', 'WChar', 'String',
];

export async function loadScadaTypes(list: (prefix: string) => Promise<Array<{ path: string }>>): Promise<string[]> {
  const found = new Set<string>(SCADA_PRIMITIVES);
  try {
    for (const f of await list('types/')) {
      if (!f.path.startsWith('types/') || !f.path.endsWith('.json')) continue;
      const name = f.path.slice('types/'.length, -'.json'.length);
      if (name) found.add(name);
    }
  } catch { /* без пользовательских типов остаются примитивы */ }
  return [...found].sort((a, b) => a.localeCompare(b));
}

export function getFaceplate(name: string): FaceplateType | undefined { return catalog.get(name); }
export function allFaceplates(): FaceplateType[] { return [...catalog.values()].sort((a, b) => a.name.localeCompare(b.name)); }

/** Окно строго по kind; при отсутствии нужного окна вызывающий показывает диагностику. */
export function faceplateWindow(name: string, kind: string): FaceplateWindow | undefined {
  return catalog.get(name)?.windows?.find((w) => w.kind === kind);
}

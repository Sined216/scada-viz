/**
 * Переменная-UDT целиком в faceplate: ссылки окна вида «ao», «ao.rValue», «ao.Speed.iMode», «ao.aTemps[0]»
 * разворачиваются в путь тега привязки экземпляра; значения полей подписки хранятся по ключу «тег.путь».
 */

/** Корневое имя переменной в ссылке (до первой точки или индекса). */
export function refRoot(ref: string): string {
  const s = ref.startsWith('.') ? ref.slice(1) : ref;
  const m = /^[^.[]+/.exec(s);
  return m ? m[0] : '';
}

/** Хвост ссылки после корня: '' для самой переменной, '.rValue' / '.aTemps[0]' для поля. */
export function refRest(ref: string): string {
  const s = ref.startsWith('.') ? ref.slice(1) : ref;
  return s.slice(refRoot(ref).length);
}

/** Значение по хвосту пути: '.a.b', '[0]', '.aTemps[0]' от базового значения. */
export function pathValue(base: unknown, rest: string): unknown {
  let cur = base;
  let s = rest;
  while (s) {
    if (cur === undefined || cur === null) return undefined;
    let m = /^\.([^.[\]]+)/.exec(s);
    if (m) { cur = (cur as Record<string, unknown>)[m[1]]; s = s.slice(m[0].length); continue; }
    m = /^\[(\d+)\]/.exec(s);
    if (m) { cur = (cur as unknown[])[Number(m[1])]; s = s.slice(m[0].length); continue; }
    return undefined;
  }
  return cur;
}

/** Ключ значения поля в снимке подписки: тег + путь поля; тег, уже содержащий путь, не удваивается. */
export function fieldKey(tag: string, fieldPath: string): string {
  if (!fieldPath) return tag;
  if (tag === fieldPath || tag.endsWith('.' + fieldPath)) return tag;
  return `${tag}.${fieldPath}`;
}

/** Ссылки на теги/переменные внутри выражения: «{ao.rValue} >= 90» → ['ao.rValue']. */
export function expressionRefs(source: string): string[] {
  return [...source.matchAll(/\{([\w.$]+(?:\[\d+\])*)\}/g)].map((m) => m[1]);
}

/** Объект переменной-UDT из значений подписанных полей: ключи «тег.a.b» → { a: { b: значение } }. */
export function nestedFromKeys(keys: Iterable<string>, prefix: string, value: (key: string) => unknown): unknown {
  const p = `${prefix}.`;
  let found = false;
  const root: Record<string, unknown> = {};
  for (const k of keys) {
    if (!k.startsWith(p)) continue;
    found = true;
    const parts = k.slice(p.length).split('.');
    let cur = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const nxt = cur[parts[i]];
      cur = (nxt && typeof nxt === 'object' ? nxt : (cur[parts[i]] = {})) as Record<string, unknown>;
    }
    const last = parts[parts.length - 1];
    if (!(last in cur)) cur[last] = value(k);
  }
  return found ? root : undefined;
}

/** Поле пользовательского типа SCADA (types/<имя>.json). */
export interface ScadaTypeField { name: string; dataType: string; array?: number }
/** Документ пользовательского типа SCADA для полей переменных-UDT. */
export interface ScadaTypeDoc { name: string; fields?: ScadaTypeField[] }

/** Поля-листья UDT для выбора привязки: [{ path: 'Speed.iMode', dataType: 'Int' }, …]. */
export function fieldLeaves(doc: ScadaTypeDoc, types: Map<string, ScadaTypeDoc>, prefix = '', seen = new Set<string>()): Array<{ path: string; dataType: string; array?: number }> {
  const out: Array<{ path: string; dataType: string; array?: number }> = [];
  if (seen.has(doc.name)) return out;
  seen.add(doc.name);
  for (const f of doc.fields ?? []) {
    const path = prefix ? `${prefix}.${f.name}` : f.name;
    const nested = f.array ? undefined : types.get(f.dataType);
    if (nested?.fields?.length) out.push(...fieldLeaves(nested, types, path, new Set(seen)));
    else out.push({ path, dataType: f.dataType, array: f.array });
  }
  return out;
}

/** Пример значения UDT для холста редактора типа: нули/пустые по типам полей. */
export function sampleUdt(doc: ScadaTypeDoc, types: Map<string, ScadaTypeDoc>, seen = new Set<string>()): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (seen.has(doc.name)) return out;
  seen.add(doc.name);
  for (const f of doc.fields ?? []) {
    if (f.array) out[f.name] = Array.from({ length: f.array }, () => sampleScalar(f.dataType));
    else {
      const nested = types.get(f.dataType);
      out[f.name] = nested?.fields?.length ? sampleUdt(nested, types, new Set(seen)) : sampleScalar(f.dataType);
    }
  }
  return out;
}

function sampleScalar(dt: string): unknown {
  if (dt === 'Bool') return false;
  if (dt === 'String' || dt === 'WString' || dt === 'Char' || dt === 'WChar') return '';
  return 0;
}

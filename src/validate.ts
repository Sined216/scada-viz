// Валидация faceplate v3: одно окно, внутренние переменные, привязки свойств, события интерфейса.
// Ядро грузит раздел modules/viz без знания формата — проверка живёт в модуле.
import type { FaceplateType, InstanceState, InternalVariable, ScreenModel, ScreenObject } from './model.js';
import { objectEvents, typeOf } from './model.js';
import { refRoot } from './udt.js';

export interface ValidationIssue { path: string; message: string; level: 'error' | 'warning' }

const NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

/** Требуемый уровень доступа объекта: если задан — целое 0…1000. */
function checkObjectLevel(o: ScreenObject, path: string, issues: ValidationIssue[]): void {
  if (o.level === undefined) return;
  const lv: unknown = o.level;
  if (typeof lv !== 'number' || !Number.isInteger(lv) || lv < 0 || lv > 1000) {
    issues.push({ path, message: `объект «${o.name}»: требуемый уровень доступа должен быть целым числом 0…1000`, level: 'error' });
  }
}

/** Проверка экрана (формат v1): в частности требуемый уровень доступа объектов. */
export function validateScreen(screen: ScreenModel, path = 'screen'): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!screen || typeof screen !== 'object') return [{ path, message: 'экран пуст или не является объектом', level: 'error' }];
  if (!Array.isArray(screen.objects)) return [{ path, message: 'поле objects экрана должно быть массивом объектов', level: 'error' }];
  if (screen.titleBar !== undefined && typeof screen.titleBar !== 'boolean') {
    issues.push({ path, message: 'поле titleBar всплывающего окна должно быть true или false', level: 'error' });
  }
  if (screen.title !== undefined && typeof screen.title !== 'string') {
    issues.push({ path, message: 'поле title всплывающего окна должно быть строкой', level: 'error' });
  }
  for (const o of screen.objects) {
    checkObjectLevel(o, path, issues);
    checkEventKinds(o, path, issues);
    checkAnimations(o, path, issues);
    checkAnimation(o, path, issues);
  }
  return issues;
}

/**
 * Анимации (dynamics): вид (tag | ranges | expression), непустой источник и известное свойство типа.
 * В типе faceplate источник — внутренняя переменная типа (vars), абсолютные теги недопустимы.
 */
function checkAnimations(o: ScreenObject, path: string, issues: ValidationIssue[], vars?: Set<string>): void {
  const dyn = o.dynamics;
  if (dyn === undefined) return;
  if (!dyn || typeof dyn !== 'object' || Array.isArray(dyn)) {
    issues.push({ path, message: `объект «${o.name}»: поле dynamics должно быть объектом`, level: 'error' });
    return;
  }
  const spec = typeOf(o.type)?.props ?? [];
  const known = new Set(['visible', ...spec.map((s) => s.key)]);
  for (const [key, d] of Object.entries(dyn)) {
    if (!d || typeof d !== 'object' || !['tag', 'ranges', 'expression'].includes(d.kind)) {
      issues.push({ path, message: `объект «${o.name}»: анимация свойства «${key}» — неизвестный вид (допустимо: tag, ranges, expression)`, level: 'error' });
      continue;
    }
    if (spec.length && !known.has(key)) {
      issues.push({ path, message: `объект «${o.name}»: анимация свойства «${key}» не применяется — у типа ${o.type} нет такого свойства`, level: 'warning' });
    }
    if (d.kind === 'ranges' && d.ranges !== undefined && !Array.isArray(d.ranges)) {
      issues.push({ path, message: `объект «${o.name}»: анимация свойства «${key}» — поле ranges должно быть массивом`, level: 'error' });
    }
    const src = typeof d.source === 'string' ? d.source.trim() : '';
    if (!src) {
      issues.push({ path, message: `объект «${o.name}»: анимация свойства «${key}» — не задан источник`, level: 'error' });
      continue;
    }
    if (!vars || o.type.startsWith('faceplate:')) continue;
    if (d.kind === 'tag') {
      if (!src.startsWith('.') && !vars.has(refRoot(src))) {
        issues.push({ path, message: `объект «${o.name}»: анимация свойства «${key}» — неизвестная переменная «${src}»`, level: 'error' });
      }
    } else if (d.kind === 'expression') {
      for (const m of src.matchAll(/\{([\w.$]+(?:\[\d+\])*)\}/g)) {
        if (!vars.has(refRoot(m[1]))) {
          issues.push({ path, message: `объект «${o.name}»: анимация свойства «${key}» — неизвестная переменная «${m[1]}»`, level: 'error' });
        }
      }
    }
  }
}

/**
 * Анимация внешнего вида (animation): один тег, строки-диапазоны «от–до» с несколькими свойствами и мерцанием.
 * Вид tag — свойство-приёмник значения тега; expression — выражения по свойствам. Источник в типе faceplate —
 * внутренняя переменная типа (vars).
 */
function checkAnimation(o: ScreenObject, path: string, issues: ValidationIssue[], vars?: Set<string>): void {
  const a = o.animation;
  if (a === undefined) return;
  if (!a || typeof a !== 'object' || !['tag', 'ranges', 'expression'].includes(a.kind)) {
    issues.push({ path, message: `объект «${o.name}»: анимация — неизвестный вид (допустимо: tag, ranges, expression)`, level: 'error' });
    return;
  }
  const spec = typeOf(o.type)?.props ?? [];
  // fill рисуют и типы без свойства fill в списке (шкала, индикатор, значение)
  const known = new Set(['visible', 'flash', 'fill', ...spec.map((s) => s.key)]);
  const checkProp = (key: string, where: string): void => {
    if (spec.length && !known.has(key)) {
      issues.push({ path, message: `объект «${o.name}»: анимация${where} — свойство «${key}» не применяется, у типа ${o.type} его нет`, level: 'warning' });
    }
  };
  const checkVar = (src: string, where: string): void => {
    if (!vars || o.type.startsWith('faceplate:') || src.startsWith('.')) return;
    if (!vars.has(refRoot(src))) {
      issues.push({ path, message: `объект «${o.name}»: анимация${where} — неизвестная переменная «${src}»`, level: 'error' });
    }
  };
  if (a.kind === 'expression') {
    const list = Array.isArray(a.expressions) ? a.expressions : [];
    if (!list.length) {
      issues.push({ path, message: `объект «${o.name}»: анимация (выражение) — не задано ни одного выражения`, level: 'error' });
    }
    for (const e of list) {
      if (!e || typeof e.prop !== 'string' || !e.prop) {
        issues.push({ path, message: `объект «${o.name}»: анимация (выражение) — не задано свойство`, level: 'error' });
        continue;
      }
      checkProp(e.prop, ' (выражение)');
      const src = typeof e.source === 'string' ? e.source.trim() : '';
      if (!src) {
        issues.push({ path, message: `объект «${o.name}»: анимация свойства «${e.prop}» — не задано выражение`, level: 'error' });
        continue;
      }
      if (vars && !o.type.startsWith('faceplate:')) {
        for (const m of src.matchAll(/\{([\w.$]+(?:\[\d+\])*)\}/g)) {
          if (!vars.has(refRoot(m[1]))) {
            issues.push({ path, message: `объект «${o.name}»: анимация свойства «${e.prop}» — неизвестная переменная «${m[1]}»`, level: 'error' });
          }
        }
      }
    }
    return;
  }
  const src = typeof a.source === 'string' ? a.source.trim() : '';
  if (!src) {
    issues.push({ path, message: `объект «${o.name}»: анимация — не задан тег`, level: 'error' });
    return;
  }
  checkVar(src, '');
  if (a.kind === 'tag') {
    const t = typeof a.target === 'string' ? a.target : '';
    if (!t) issues.push({ path, message: `объект «${o.name}»: анимация (значение тега) — не задано свойство`, level: 'error' });
    else checkProp(t, ' (значение тега)');
    return;
  }
  if (a.rows !== undefined && !Array.isArray(a.rows)) {
    issues.push({ path, message: `объект «${o.name}»: анимация — поле rows должно быть массивом`, level: 'error' });
    return;
  }
  const rows = a.rows ?? [];
  if (!rows.length) issues.push({ path, message: `объект «${o.name}»: анимация — не задано ни одного диапазона`, level: 'error' });
  rows.forEach((r, i) => {
    if (!r || typeof r !== 'object') {
      issues.push({ path, message: `объект «${o.name}»: анимация — диапазон ${i + 1} не является объектом`, level: 'error' });
      return;
    }
    const hasFrom = r.from !== undefined;
    const hasTo = r.to !== undefined;
    if (hasFrom || hasTo) {
      if (hasFrom && (typeof r.from !== 'number' || !Number.isFinite(r.from))) {
        issues.push({ path, message: `объект «${o.name}»: анимация — диапазон ${i + 1}: «от» должно быть числом`, level: 'error' });
      }
      if (hasTo && (typeof r.to !== 'number' || !Number.isFinite(r.to))) {
        issues.push({ path, message: `объект «${o.name}»: анимация — диапазон ${i + 1}: «до» должно быть числом`, level: 'error' });
      }
      if (typeof r.from === 'number' && typeof r.to === 'number' && r.from > r.to) {
        issues.push({ path, message: `объект «${o.name}»: анимация — диапазон ${i + 1}: «от» больше «до»`, level: 'error' });
      }
    } else if (r.value === undefined) {
      issues.push({ path, message: `объект «${o.name}»: анимация — диапазон ${i + 1}: не заданы границы «от–до»`, level: 'error' });
    }
    for (const k of Object.keys(r.set ?? {})) checkProp(k, ` — диапазон ${i + 1}`);
  });
  for (const k of Object.keys(a.otherwise?.set ?? {})) checkProp(k, ' — иначе');
}

/** События объекта — только те, что даёт движок у его типа (у кнопки: click, press, release). */
function checkEventKinds(o: ScreenObject, path: string, issues: ValidationIssue[]): void {
  if (o.type.startsWith('faceplate:')) return; // у экземпляра — имена событий интерфейса типа
  for (const key of Object.keys(o.events ?? {})) {
    if (!objectEvents(o.type).some((k) => k.id === key)) {
      issues.push({ path, message: `объект «${o.name}»: у типа ${o.type} нет события «${key}»`, level: 'error' });
    }
  }
}

/** V-01…V-10: проверка документа типа по data-model.md. */
export function validateFaceplate(value: unknown, path = 'faceplate'): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const d = value as Partial<FaceplateType> | null;
  if (!d || typeof d !== 'object') return [{ path, message: 'документ типа пуст или не является объектом', level: 'error' }];
  if (!d.name || !NAME.test(d.name)) issues.push({ path, message: `недопустимое имя типа «${String(d.name)}»`, level: 'error' });
  const m = /\/([^/]+)\.json$/.exec(path);
  if (m && d.name && m[1] !== d.name) {
    issues.push({ path, message: `имя типа «${d.name}» не совпадает с файлом «${m[1]}.json»`, level: 'error' });
  }
  if (!Number.isInteger(d.version) || (d.version ?? 0) < 1) issues.push({ path, message: 'version должен быть целым числом ≥ 1', level: 'error' });
  if (Number(d.formatVersion) === 1 || Number(d.formatVersion) === 2) {
    issues.push({ path, message: `документ формата v${String(d.formatVersion)} требует миграции в библиотеку проекта`, level: 'warning' });
    return issues;
  }
  if (d.formatVersion !== 3) issues.push({ path, message: `неизвестная версия формата faceplate: ${String(d.formatVersion)}`, level: 'error' });
  const vars = d.variables ?? [];
  if (vars.length < 1 || vars.length > 50) issues.push({ path, message: 'количество внутренних переменных должно быть от 1 до 50', level: 'error' });
  const names = new Set<string>();
  for (const v of vars) {
    if (!v.name || names.has(v.name)) issues.push({ path, message: `пустое или повторное имя переменной «${String(v.name)}»`, level: 'error' });
    names.add(v.name);
    if (typeof v.dataType !== 'string' || !v.dataType.trim()) issues.push({ path, message: `переменная «${v.name}»: не задан тип SCADA`, level: 'error' });
  }
  if (!(Number(d.width) >= 1) || !(Number(d.height) >= 1)) issues.push({ path, message: 'размеры окна должны быть ≥ 1', level: 'error' });
  const objects = Array.isArray(d.objects) ? d.objects : [];
  const byName = new Map<string, ScreenObject>();
  for (const o of objects) {
    if (!o.name || byName.has(o.name)) issues.push({ path, message: `пустое или повторное имя объекта «${o.name}»`, level: 'error' });
    byName.set(o.name, o);
    checkObjectLevel(o, path, issues);
    checkEventKinds(o, path, issues);
    checkAnimations(o, path, issues, names);
    checkAnimation(o, path, issues, names);
    for (const variable of Object.values(o.bindings ?? {})) {
      if (!names.has(refRoot(variable))) issues.push({ path, message: `объект «${o.name}»: неизвестная переменная «${variable}»`, level: 'error' });
    }
    const src = o.props?.source;
    if (typeof src === 'string' && src.trim() && !src.startsWith('.') && !names.has(refRoot(src))) {
      issues.push({ path, message: `объект «${o.name}»: абсолютный источник «${src}»`, level: 'error' });
    }
    for (const [kind, list] of Object.entries(o.events ?? {})) {
      for (const ev of list ?? []) {
        if (ev.action !== 'setTag' || !ev.tag) continue;
        if (!ev.tag.startsWith('.') && !names.has(refRoot(ev.tag))) {
          issues.push({ path, message: `объект «${o.name}»: абсолютная запись «${ev.tag}» (${kind})`, level: 'error' });
        }
      }
    }
  }
  // события интерфейса: имя в интерфейсе типа → событие объекта внутри окна
  const evNames = new Set<string>();
  for (const ev of d.events ?? []) {
    if (!ev.name || !NAME.test(ev.name) || evNames.has(ev.name)) {
      issues.push({ path, message: `пустое, недопустимое или повторное имя события «${String(ev.name)}»`, level: 'error' });
    }
    evNames.add(ev.name);
    const item = byName.get(ev.item);
    if (!item) {
      issues.push({ path, message: `событие «${ev.name}»: объект «${ev.item}» не найден в окне`, level: 'error' });
      continue;
    }
    // события даёт модель типа (кнопка, невидимая кнопка), а не имя типа
    const kinds = objectEvents(item.type).map((k) => k.id);
    if (kinds.length) {
      if (!kinds.includes(ev.event)) issues.push({ path, message: `событие «${ev.name}»: у объекта «${ev.item}» есть только события ${kinds.join(', ')}`, level: 'error' });
    } else if (!item.type.startsWith('faceplate:') || !ev.event) {
      issues.push({ path, message: `событие «${ev.name}»: у объекта «${ev.item}» типа ${item.type} нет событий`, level: 'error' });
    }
  }
  return issues;
}

/** V-06: состояние экземпляра вычисляется, а не пишется в файл экрана. */
export function instanceState(
  instance: ScreenObject,
  types: Map<string, FaceplateType>,
  tagDataType?: (tag: string) => string | undefined,
): InstanceState {
  const name = instance.type.startsWith('faceplate:') ? instance.type.slice('faceplate:'.length) : '';
  const type = types.get(name);
  if (!type) return 'missingType';
  const bindings = instance.bindings ?? {};
  const entries = Object.entries(bindings);
  if (!entries.length) return 'ok';
  if (tagDataType) {
    for (const [variable, tag] of entries) {
      const decl = (type.variables ?? []).find((v) => v.name === variable);
      if (!decl) return 'needsTag';
      const actual = tagDataType(tag);
      if (!actual) continue;
      // Неструктурированный UDT: dbTag.rValue → тип базового тега UDT и имя поля совпадает с переменной.
      if (actual === decl.dataType) continue;
      if (tag.includes('.') && tag.split('.').pop() === variable && /^udt/i.test(actual)) continue;
      return 'needsTag';
    }
  }
  return 'ok';
}

/** V-08: проверка раздела viz перед загрузкой. */
export function validateSection(
  section: Record<string, unknown>,
  tagDataType?: (tag: string) => string | undefined,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const types = new Map<string, FaceplateType>();
  for (const [path, value] of Object.entries(section)) {
    if (!path.startsWith('faceplates/') || !path.endsWith('.json')) continue;
    const item = value as FaceplateType;
    for (const i of validateFaceplate(item, path)) if (i.level === 'error') issues.push(i);
    if (item?.name && NAME.test(item.name)) types.set(item.name, item);
  }
  const screenNames = new Set<string>();
  const popupNames = new Set<string>();
  for (const path of Object.keys(section)) {
    if (path.startsWith('screens/') && path.endsWith('.json')) screenNames.add(path.slice('screens/'.length, -'.json'.length));
    else if (path.startsWith('popups/') && path.endsWith('.json')) popupNames.add(path.slice('popups/'.length, -'.json'.length));
  }
  // экраны и всплывающие окна проверяются одинаково: тот же формат документа и те же экземпляры faceplate
  for (const [path, value] of Object.entries(section)) {
    if ((!path.startsWith('screens/') && !path.startsWith('popups/')) || !path.endsWith('.json')) continue;
    const screen = value as ScreenModel;
    for (const i of validateScreen(screen, path)) issues.push(i);
    // действия событий: открытие экрана и открытие всплывающего окна ссылаются на существующие документы
    for (const o of Array.isArray(screen?.objects) ? screen.objects : []) {
      for (const list of Object.values(o.events ?? {})) {
        for (const ev of list ?? []) {
          if (ev.action === 'openScreen' && !screenNames.has(ev.screen)) {
            issues.push({ path, message: `${path}: объект «${o.name}»: экран «${ev.screen}» для действия «Открыть окно» не найден`, level: 'warning' });
          } else if (ev.action === 'openPopup' && !popupNames.has(ev.popup)) {
            issues.push({ path, message: `${path}: объект «${o.name}»: всплывающее окно «${ev.popup}» для действия «Открыть всплывающее окно» не найдено`, level: 'warning' });
          }
        }
      }
    }
    for (const o of Array.isArray(screen?.objects) ? screen.objects : []) {
      if (!o.type.startsWith('faceplate:')) continue;
      const state = instanceState(o, types, tagDataType);
      if (state === 'needsTag') {
        const type = types.get(o.type.slice('faceplate:'.length));
        const bad = Object.entries(o.bindings ?? {}).find(([variable, tag]) => {
          const decl = type?.variables?.find((v) => v.name === variable);
          const actual = tagDataType?.(tag);
          return !!decl && !!actual && actual !== decl.dataType && !(tag.includes('.') && /^udt/i.test(actual));
        });
        issues.push({ path, message: `${path}: экземпляр «${o.name}»: несовместимая привязка переменной «${bad?.[0] ?? ''}» к тегу «${bad?.[1] ?? ''}» — требуется переназначение тега`, level: 'error' });
      }
      if (state === 'missingType') issues.push({ path, message: `${path}: экземпляр «${o.name}»: тип не найден`, level: 'error' });
      const type = types.get(o.type.slice('faceplate:'.length));
      if (type) {
        for (const key of Object.keys(o.events ?? {})) {
          if (!(type.events ?? []).some((e) => e.name === key)) {
            issues.push({ path, message: `${path}: экземпляр «${o.name}»: событие «${key}» не объявлено в типе «${type.name}»`, level: 'error' });
          }
        }
      }
    }
  }
  return issues;
}

/** Переименование переменной: переносит привязки и значения свойств на новое имя. */
export function renameBindings(obj: { bindings?: Record<string, string> }, oldName: string, newName: string): boolean {
  if (oldName === newName) return false;
  const bindings = (obj.bindings ??= {});
  let changed = false;
  if (bindings[oldName] !== undefined) {
    bindings[newName] = bindings[oldName];
    delete bindings[oldName];
    changed = true;
  }
  for (const [key, value] of Object.entries(bindings)) {
    if (value === oldName) { bindings[key] = newName; changed = true; }
  }
  return changed;
}

/** Ссылка на переменную или её поле: ao → ao2, ao.rValue → ao2.rValue, ao.aTemps[0] → ao2.aTemps[0]. */
function renameRef(ref: string, oldName: string, newName: string): string | null {
  if (ref === oldName) return newName;
  if (ref.startsWith(oldName + '.') || ref.startsWith(oldName + '[')) return newName + ref.slice(oldName.length);
  return null;
}

/** Переименование переменной в окне типа faceplate: привязки свойств, источник значения, события и выражения. */
export function renameVarRefs(o: ScreenObject, oldName: string, newName: string): boolean {
  if (oldName === newName) return false;
  let changed = false;
  for (const [key, value] of Object.entries(o.bindings ?? {})) {
    const r = renameRef(value, oldName, newName);
    if (r !== null) { o.bindings![key] = r; changed = true; }
  }
  if (typeof o.props?.source === 'string') {
    const r = renameRef(o.props.source, oldName, newName);
    if (r !== null) { o.props!.source = r; changed = true; }
  }
  for (const list of Object.values(o.events ?? {})) {
    for (const ev of list ?? []) {
      if (ev.action !== 'setTag' || !ev.tag) continue;
      const r = renameRef(ev.tag, oldName, newName);
      if (r !== null) { ev.tag = r; changed = true; }
    }
  }
  const anim = o.animation;
  if (anim) {
    if (anim.kind === 'expression') {
      for (const e of anim.expressions ?? []) {
        const next = e.source.replace(/\{([\w.$]+(?:\[\d+\])*)\}/g, (m, ref: string) => {
          const r = renameRef(ref, oldName, newName);
          return r === null ? m : `{${r}}`;
        });
        if (next !== e.source) { e.source = next; changed = true; }
      }
    } else {
      const r = renameRef(anim.source, oldName, newName);
      if (r !== null) { anim.source = r; changed = true; }
    }
  }
  for (const d of Object.values(o.dynamics ?? {})) {
    const next = d.source.replace(/\{([\w.$]+(?:\[\d+\])*)\}/g, (m, ref: string) => {
      const r = renameRef(ref, oldName, newName);
      return r === null ? m : `{${r}}`;
    });
    if (next !== d.source) { d.source = next; changed = true; }
    if (d.kind !== 'expression') {
      const r = renameRef(d.source, oldName, newName);
      if (r !== null) { d.source = r; changed = true; }
    }
  }
  return changed;
}

/**
 * Миграция старого экземпляра faceplate v1: `props.tag` (один тег интерфейса)
 * переносится в карту `bindings` первой переменной типа. Остальные props сохраняются.
 */
export function migrateInstanceBindings(
  instance: ScreenObject,
  type: FaceplateType,
): ScreenObject {
  const props = { ...(instance.props ?? {}) } as Record<string, unknown>;
  const legacyTag = typeof props.tag === 'string' && props.tag ? props.tag : '';
  if (!legacyTag || !type.variables?.length) return instance;
  const first = type.variables[0].name;
  const bindings = { ...(instance.bindings ?? {}) };
  if (bindings[first] === undefined) bindings[first] = legacyTag;
  delete props.tag;
  return { ...instance, props, bindings };
}

/**
 * Миграция старого документа типа в v3 (одно окно):
 * v1 (003): параметры → внутренние переменные, виды → окна; v2: окна → одно окно.
 * Из окон берётся окно-значок (kind 'icon'), иначе первое.
 */
export function migrateLegacyType(value: unknown): FaceplateType | null {
  const d = value as any;
  if (!d || typeof d !== 'object' || Number(d.formatVersion) === 3) return null;
  let variables: InternalVariable[];
  let windows: Array<{ id?: string; kind?: string; width?: number; height?: number; objects?: ScreenObject[] }>;
  if (d.formatVersion === 1) {
    variables = (d.interface?.params ?? []).map((p: any) => ({
      name: p.key, dataType: 'String', default: p.default, comment: p.label,
    }));
    windows = Array.isArray(d.views) ? d.views : [];
  } else if (d.formatVersion === 2) {
    variables = Array.isArray(d.variables) ? d.variables : [];
    windows = Array.isArray(d.windows) ? d.windows : [];
  } else return null;
  if (!variables.length) variables.push({ name: 'value', dataType: 'String' });
  const win = windows.find((w) => w.kind === 'icon') ?? windows[0];
  const out: FaceplateType = {
    name: String(d.name), formatVersion: 3, version: Number(d.version) || 1,
    variables,
    width: Number(win?.width) || 240, height: Number(win?.height) || 150,
    objects: Array.isArray(win?.objects) ? win.objects : [],
  };
  if (Array.isArray(d.events) && d.events.length) out.events = d.events;
  if (d.origin && typeof d.origin === 'object') out.origin = d.origin;
  return out;
}
import { measureLineInk } from './measure.js';
// Габариты объектов на холсте. Экземпляр faceplate занимает на экране ровно область
// содержимого своего окна-значка: пустые поля окна, в котором тип редактировался, в размер не входят.
import { faceplateWindow, getFaceplate } from './faceplates.js';
import type { FaceplateWindow, ScreenObject } from './model.js';

export interface Rect { x: number; y: number; w: number; h: number }

/** Предел вложенности faceplate-экземпляров при подсчёте габаритов (защита от циклов). */
const MAX_DEPTH = 8;

/** Габариты текста: ширина «чернил» измеряется (canvas в браузере, иначе оценка), высота — по строкам.
 *  left — x точки начала строки при выравнивании по левому краю (поля по 2 px). */
export function textBox(text: string, size: number, bold = false, font = 'Segoe UI', italic = false): { w: number; h: number; left: number } {
  const lines = String(text ?? '').split('\n');
  const ink = measureLineInk(text, font, size, bold, italic);
  const h = lines.length * size * 1.3 + 2;
  return { w: ink.w + 4, h: Math.ceil(h), left: ink.left + 2 };
}

/** Размер объекта без учёта его позиции (x, y). */
export function objectSize(o: ScreenObject, depth = 0): { w: number; h: number } {
  if (o.type.startsWith('faceplate:')) {
    const name = o.type.slice('faceplate:'.length);
    const win = faceplateWindow(name, 'icon');
    // Нет типа или окна-значка — рендерер рисует диагностический прямоугольник 240×60.
    if (!win) return { w: 240, h: 60 };
    const b = depth < MAX_DEPTH ? windowContentBounds(win, depth + 1) : null;
    // Пустое окно (или превышена вложенность) — размер окна, чтобы экземпляр оставался выделяемым.
    return b ? { w: b.w, h: b.h } : { w: win.width, h: win.height };
  }
  if (o.type === 'base:text') {
    // «Подгонять под текст» (fit) — размер объекта по содержимому; выключено — по width/height.
    const fit = o.props?.fit !== false;
    if (fit || (o.width === undefined && o.height === undefined)) return textBox(String(o.props?.text ?? ''), Number(o.props?.size ?? 16), Boolean(o.props?.bold), String(o.props?.font ?? 'Segoe UI'), Boolean(o.props?.italic));
    return { w: o.width ?? 20, h: o.height ?? 20 };
  }
  if (o.type === 'base:value') {
    const text = String(o.props?.text ?? o.props?.source ?? '');
    const size = Number(o.props?.size ?? 16);
    return { w: o.width ?? Math.max(20, text.length * size * 0.62), h: o.height ?? size };
  }
  return { w: o.width ?? 20, h: o.height ?? 20 };
}

/** Прямоугольник, который объект занимает в координатах родителя. */
export function objectRect(o: ScreenObject, depth = 0): Rect {
  if (o.type === 'base:line') {
    const x2 = o.x + (o.width ?? 0), y2 = o.y + (o.height ?? 0);
    const pad = Math.max(1, Number(o.props?.strokeWidth ?? 1)) / 2;
    return {
      x: Math.min(o.x, x2) - pad, y: Math.min(o.y, y2) - pad,
      w: Math.abs(x2 - o.x) + pad * 2, h: Math.abs(y2 - o.y) + pad * 2,
    };
  }
  const { w, h } = objectSize(o, depth);
  return { x: o.x, y: o.y, w, h };
}

/** Объединённые габариты содержимого окна faceplate в координатах окна; null — окно пустое. */
export function windowContentBounds(win: FaceplateWindow, depth = 0): Rect | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const o of win.objects ?? []) {
    const r = objectRect(o, depth);
    if (r.x < minX) minX = r.x;
    if (r.y < minY) minY = r.y;
    if (r.x + r.w > maxX) maxX = r.x + r.w;
    if (r.y + r.h > maxY) maxY = r.y + r.h;
  }
  if (!Number.isFinite(minX)) return null;
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/** Габариты экземпляра faceplate: содержимое окна-значка (без пустых полей окна). */
export function faceplateContentRect(name: string): Rect | null {
  const type = getFaceplate(name);
  const win = type?.windows?.find((w) => w.kind === 'icon') ?? type?.windows?.[0];
  return win ? windowContentBounds(win) : null;
}

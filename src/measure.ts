// Измерение ширины текста. В браузере подключается canvas-мерилка (renderer.ts),
// чтобы рамка выделения совпадала с нарисованными буквами; без DOM — оценка по символам.

/** Ширина «чернил» строки и выступ влево от точки начала (actualBoundingBoxLeft), px. */
export interface TextInk { w: number; left: number }

export type TextMeasurer = (text: string, font: string, size: number, bold: boolean, italic: boolean) => TextInk;

let measurer: TextMeasurer | null = null;

/** Подключить измеритель (canvas measureText); null — вернуться к оценке. */
export function setTextMeasurer(m: TextMeasurer | null): void {
  measurer = m;
}

/** «Чернила» самой широкой строки текста: ширина и выступ влево. */
export function measureLineInk(text: string, font: string, size: number, bold: boolean, italic: boolean): TextInk {
  const lines = String(text ?? '').split('\n');
  if (measurer) {
    const m = measurer(text, font, size, bold, italic);
    return { w: Math.ceil(Math.max(0, m.w)), left: Math.ceil(Math.max(0, m.left)) };
  }
  const k = bold ? 0.6 : 0.56;
  return { w: Math.ceil(Math.max(1, ...lines.map((l) => l.length)) * size * k), left: 0 };
}

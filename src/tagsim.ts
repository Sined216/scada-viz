// Имитация источника тегов для предпросмотра в редакторе: значения вычисляются по имени пути.
// В runtime этот же интерфейс TagSource реализуется WebSocket-каналом ядра (operator.ts).
import type { TagSource, TagValue } from './model.js';

export interface SimTags extends TagSource { start(): void; stop(): void }

const sin = (t: number, period: number): number => 0.5 + 0.5 * Math.sin((2 * Math.PI * t) / period);

function compute(path: string, t: number): unknown {
  if (path.endsWith('.iMode')) return Math.floor(t / 6) % 2 === 0 ? 1 : 2;
  if (path.endsWith('.bOpen') || path.endsWith('.bRun') || path.endsWith('.bAutoCmd') || path.endsWith('.bManCmd')) return Math.floor(t / 10) % 2 === 0;
  if (path.endsWith('.bFault')) return false;
  if (path.endsWith('.wAlarms')) return (t % 9) < 0.6 ? 1 : 0;
  if (path.endsWith('.rManualValue')) return 25;
  if (path.endsWith('.rPos') || path.endsWith('.rValue') || path.endsWith('.rCurrent') || path.endsWith('.rSpeed')) {
    return Math.round(Math.sin(2 * Math.PI * t / 20) * 50 + 50);
  }
  // число по умолчанию — медленный синус с периодом по хэшу пути
  let h = 0;
  for (const c of path) h = (h + c.charCodeAt(0)) % 997;
  return Math.round(sin(t, 12 + (h % 9)) * 100) / 10;
}

export function simTags(): SimTags {
  const overrides = new Map<string, unknown>();
  const listeners = new Set<(p: string) => void>();
  const t0 = Date.now();
  let iv: ReturnType<typeof setInterval> | undefined;

  const notify = (p: string): void => { for (const cb of listeners) cb(p); };

  return {
    get(path) {
      const v: TagValue = overrides.has(path)
        ? { v: overrides.get(path), q: 0, t: Date.now() }
        : { v: compute(path, (Date.now() - t0) / 1000), q: 0, t: Date.now() };
      return v;
    },
    subscribe(cb) { listeners.add(cb); return () => listeners.delete(cb); },
    write(path, value) { overrides.set(path, value); notify(path); },
    start() { if (!iv) iv = setInterval(() => { for (const cb of [...listeners]) cb('*'); }, 250); },
    stop() { if (iv) { clearInterval(iv); iv = undefined; } overrides.clear(); },
  };
}

// Операторский хост runtime: вход → список экранов → показ с живыми значениями по WebSocket ядра (/ws).
// Это клиентская часть модуля viz, раздаётся ядром из /modules/viz/<ver>/client/operator.html.
import { mountScreen, collectTagPaths } from './renderer.js';
import { setCatalogFromSection } from './faceplates.js';
import { validateSection } from './validate.js';
import { fieldKey, nestedFromKeys } from './udt.js';
import type { ScreenModel, TagSource, TagValue } from './model.js';

interface WsHandle { tags: TagSource; subscribePaths(paths: string[]): Promise<void>; close(): void }

const WRITE_TIMEOUT_MS = 5000;
const RELOAD_BASE_MS = 1000;
const RELOAD_MAX_MS = 30000;

interface PendingWrite { resolve: (v: WriteOutcome) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }

// TagSource поверх WebSocket ядра (§2.5): подписка по путям, данные пачками [item, field, value, quality, time].
function wsTags(ws: WebSocket, onRights?: (level: number) => void): WsHandle {
  const values = new Map<string, TagValue>();
  const byItemField = new Map<string, string>();
  const listeners = new Set<(p: string) => void>();
  const pending = new Map<number, (msg: any) => void>();
  const pendingWrites = new Map<number, PendingWrite>();
  const pendingTimers = new Map<number, ReturnType<typeof setTimeout>>;
  let nextId = 1;

  const clearPendingTimer = (id: number): void => {
    const t = pendingTimers.get(id);
    if (t) { clearTimeout(t); pendingTimers.delete(id); }
  };
  const armPendingTimer = (id: number, ms: number): void => {
    clearPendingTimer(id);
    pendingTimers.set(id, setTimeout(() => {
      pendingTimers.delete(id);
      const fn = pending.get(id);
      if (fn) { pending.delete(id); fn({ error: { message: 'timeout ' + ms + 'ms' } }); }
    }, ms));
  };

  let reloadTimer: ReturnType<typeof setTimeout> | undefined;
  const clearReloadTimer = (): void => { if (reloadTimer) { clearTimeout(reloadTimer); reloadTimer = undefined; } };
  const getReloadAttempts = (): number => {
    try { const v = Number(sessionStorage.getItem('viz:reloadAttempts')); return Number.isFinite(v) && v > 0 ? Math.floor(v) : 0; } catch { return 0; }
  };
  const setReloadAttempts = (n: number): void => { try { sessionStorage.setItem('viz:reloadAttempts', String(n)); } catch { /* ignore */ } };
  const scheduleReload = (): void => {
    const attempts = getReloadAttempts() + 1;
    setReloadAttempts(attempts);
    const delay = Math.min(RELOAD_MAX_MS, RELOAD_BASE_MS * 2 ** (attempts - 1));
    clearReloadTimer();
    reloadTimer = setTimeout(() => { reloadTimer = undefined; location.reload(); }, delay);
  };

  const queue: string[] = [];
  const send = (text: string): void => {
    if (ws.readyState === WebSocket.OPEN) ws.send(text);
    else queue.push(text);
  };
  ws.addEventListener('open', () => { setReloadAttempts(0); clearReloadTimer(); while (queue.length) ws.send(queue.shift()!); });

  const notify = (p: string): void => { for (const cb of listeners) cb(p); };

  ws.onmessage = (e: MessageEvent) => {
    let msg: any;
    try { msg = JSON.parse(String(e.data)); } catch { return; }
    if (msg.id !== undefined && pending.has(msg.id)) { const fn = pending.get(msg.id)!; pending.delete(msg.id); clearPendingTimer(msg.id); fn(msg); return; }
    if (msg.method === 'data') {
      for (const ch of msg.params?.changes ?? []) {
        const [item, field, value, quality, time] = ch;
        const path = byItemField.get(`${item}:${field}`);
        if (!path) continue;
        values.set(path, { v: value, q: quality, t: time });
        notify(path);
      }
    } else if (msg.method === 'session') {
      if (msg.params?.state === 'closed') location.reload();
      else if (msg.params?.state === 'rights') {
        const lv = Number(msg.params?.level);
        if (Number.isFinite(lv)) onRights?.(lv);
      }
    } else if (msg.method === 'writeResult') {
      const { requestId, ok, code, message } = msg.params ?? {};
      const w = pendingWrites.get(requestId);
      if (w) {
        clearTimeout(w.timer);
        pendingWrites.delete(requestId);
        if (ok) w.resolve({ ok: true });
        else w.reject(new Error(message ?? `write failed: ${code}`));
      }
    }
  };
  ws.addEventListener('close', () => {
    for (const w of pendingWrites.values()) { clearTimeout(w.timer); w.reject(new Error('connection closed')); }
    pendingWrites.clear();
    for (const t of pendingTimers.values()) clearTimeout(t);
    pendingTimers.clear();
    for (const fn of pending.values()) fn({ error: { message: 'connection closed' } });
    pending.clear();
    scheduleReload();
  });

  return {
    tags: {
      get(path) {
        const hit = values.get(path);
        if (hit) return hit;
        // Переменная-UDT целиком: объект из подписанных полей (ключи «тег.путь»).
        const obj = nestedFromKeys(values.keys(), path, (k) => values.get(k)?.v);
        return obj === undefined ? undefined : { v: obj, q: 0, t: 0 };
      },
      subscribe(cb) { listeners.add(cb); return () => listeners.delete(cb); },
      write(path, value): Promise<WriteOutcome> {
        const id = nextId++;
        // таймаут срабатывает, но кадр уже ушёл в сеть — семантика «at-least-once»: результат может прийти после reject
        const timer = setTimeout(() => { const w = pendingWrites.get(id); if (w) { clearTimeout(w.timer); pendingWrites.delete(id); w.reject(new Error(`write timeout (${WRITE_TIMEOUT_MS}ms)`)); } }, WRITE_TIMEOUT_MS);
        return new Promise<WriteOutcome>((resolve, reject) => {
          pendingWrites.set(id, { resolve: (v) => { clearTimeout(timer); pendingWrites.delete(id); resolve(v); }, reject: (e) => { clearTimeout(timer); pendingWrites.delete(id); reject(e); }, timer });
          send(JSON.stringify({ id, method: 'write', params: { tag: path, value, requestId: id } }));
        });
      },
    },
    subscribePaths(paths) {
      return new Promise<void>((resolve, reject) => {
        const id = nextId++;
        armPendingTimer(id, WRITE_TIMEOUT_MS);
        pending.set(id, (msg) => {
          if (msg.error) { reject(new Error(msg.error.message)); return; }
          for (const it of msg.result?.items ?? []) {
            if (it.error) continue;
            for (const f of it.fields ?? []) {
              const key = `${it.item}:${f.field}`;
              // Ключ значения — полный путь «тег.поле»: поля UDT-тега приходят под именами item:field.
              byItemField.set(key, fieldKey(it.tag, f.path));
            }
          }
          for (const ch of msg.result?.snapshot ?? []) {
            const [item, field, value, quality, time] = ch;
            const path = byItemField.get(`${item}:${field}`);
            if (path) values.set(path, { v: value, q: quality, t: time });
          }
          resolve();
        });
        send(JSON.stringify({ id, method: 'subscribe', params: { tags: paths } }));
      });
    },
    close() { ws.close(); },
  };
}

interface WriteOutcome { ok: boolean; code?: string; message?: string }

async function api(path: string, opts: RequestInit = {}): Promise<any> {
  const r = await fetch(path, opts);
  if (r.status === 401 && path !== '/api/login') { showLogin(); throw new Error('unauthorized'); }
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(j?.message ?? `HTTP ${r.status}`);
  return j;
}

const el = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

type Mounted = { dispose(): void; setLevel(level: number): void };
let current: Mounted | undefined;
let wsHandle: WsHandle | undefined;
/** Открытые всплывающие окна поверх экрана (последнее — сверху). */
interface PopupView { name: string; box: HTMLElement; dispose(): void; setLevel(level: number): void }
const popups: PopupView[] = [];
/** Раздел viz, загруженный текущим экраном: из него читаются документы всплывающих окон. */
let currentSection: Record<string, unknown> = {};

/** Текущий уровень доступа пользователя (из /api/session и WS session). */
let userLevel = 0;
let pendingAction: { required: number; run: () => void } | undefined;

function applyLevel(level: number): void {
  userLevel = Number.isFinite(level) ? level : 0;
  current?.setLevel(userLevel);
  for (const p of popups) p.setLevel(userLevel);
}

function showLogin(required?: number): void {
  // Обычный вход (без требования уровня) сбрасывает отложенное действие.
  if (required === undefined) pendingAction = undefined;
  el('login').hidden = false;
  el('app').hidden = true;
  const req = el('loginRequired');
  if (required !== undefined) {
    req.textContent = `Требуется уровень доступа: ${required}`;
    req.hidden = false;
  } else {
    req.textContent = '';
    req.hidden = true;
  }
  if (required === undefined) el('loginError').textContent = '';
}

/** Клик по объекту с недостаточным уровнем: вход, затем повторить действие, если прав хватает. */
function needLevel(required: number, run: () => void): void {
  if (userLevel >= required) { pendingAction = undefined; run(); return; }
  // Отложенное действие живёт до успешного входа с достаточным уровнем; новый отказ (в т.ч. с другим required) его вытесняет.
  pendingAction = { required, run };
  showLogin(required);
}

async function fetchSessionLevel(fallback = 0): Promise<number> {
  try {
    const s = await api('/api/session');
    const lv = Number(s?.level);
    return Number.isFinite(lv) ? lv : fallback;
  } catch { return fallback; }
}

async function login(): Promise<void> {
  const name = el<HTMLInputElement>('name').value;
  const password = el<HTMLInputElement>('password').value;
  const pending = pendingAction;
  try {
    const res = await api('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, password }) });
    const fromLogin = Number(res?.level);
    const level = await fetchSessionLevel(Number.isFinite(fromLogin) ? fromLogin : 0);
    applyLevel(level);
    if (pending) {
      if (userLevel >= pending.required) {
        pendingAction = undefined;
        el('loginError').textContent = '';
        el('loginRequired').hidden = true;
        el('login').hidden = true;
        el('app').hidden = false;
        pending.run();
      } else {
        // Действие сохраняется: можно повторить вход другим пользователем с достаточным уровнем.
        pendingAction = pending;
        el('loginError').textContent = 'Недостаточно прав';
      }
      return;
    }
    pendingAction = undefined;
    el('loginError').textContent = '';
    el('loginRequired').hidden = true;
    el('login').hidden = true;
    el('app').hidden = false;
    await main();
  } catch (e: any) {
    el('loginError').textContent = e?.message ?? String(e);
  }
}

const WRITE_ERR_TTL_MS = 10000;
/** Таймер автоснятия сообщения об ошибке записи. */
let writeErrTimer: ReturnType<typeof setTimeout> | undefined;

/** Показать ошибку записи тега; сообщение снимается следующей успешной записью или по таймауту. */
function showWriteError(tag: string, e: unknown): void {
  if (writeErrTimer) clearTimeout(writeErrTimer);
  el('err').textContent = `Запись тега ${tag} не выполнена: ${(e as Error | undefined)?.message ?? e}`;
  writeErrTimer = setTimeout(() => clearWriteError(), WRITE_ERR_TTL_MS);
}

/** Снять сообщение об ошибке записи. */
function clearWriteError(): void {
  if (writeErrTimer) { clearTimeout(writeErrTimer); writeErrTimer = undefined; }
  if (el('err').textContent?.startsWith('Запись тега ')) el('err').textContent = '';
}

/** Закрыть всплывающее окно по имени. */
function closePopup(name: string): void {
  const i = popups.findIndex((p) => p.name === name);
  if (i < 0) return;
  const [p] = popups.splice(i, 1);
  p.dispose();
  p.box.remove();
}

/** Закрыть все всплывающие окна (при смене экрана). */
function closeAllPopups(): void {
  for (const p of [...popups]) closePopup(p.name);
}

/** Открыть всплывающее окно поверх экрана: верхняя панель (перетаскивание и закрытие) — по полю titleBar документа. */
function openPopup(name: string): void {
  const model = currentSection[`popups/${name}.json`] as ScreenModel | undefined;
  if (!model) { el('err').textContent = `всплывающее окно ${name} не найдено`; return; }
  if (!wsHandle) return;
  // окно уже открыто — поднимаем его наверх
  const exist = popups.find((p) => p.name === name);
  if (exist) { el('popups').append(exist.box); return; }
  const stage = el('stage');
  const layer = el('popups');
  const titleBar = model.titleBar !== false;
  const box = document.createElement('div');
  box.className = 'viz-popup';
  box.dataset.popup = name;
  if (titleBar) {
    const bar = document.createElement('div');
    bar.className = 'viz-popup-bar';
    const cap = document.createElement('span');
    cap.className = 'viz-popup-title';
    cap.textContent = model.title ?? name;
    const x = document.createElement('button');
    x.className = 'viz-popup-x';
    x.type = 'button';
    x.title = 'Закрыть';
    x.textContent = '×';
    x.addEventListener('click', () => closePopup(name));
    bar.append(cap, x);
    bar.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('.viz-popup-x')) return;
      const r = box.getBoundingClientRect(), sr = stage.getBoundingClientRect();
      const ox = e.clientX - r.left, oy = e.clientY - r.top;
      bar.setPointerCapture(e.pointerId);
      const move = (ev: PointerEvent): void => {
        const nx = Math.min(Math.max(0, ev.clientX - sr.left - ox), Math.max(0, sr.width - r.width));
        const ny = Math.min(Math.max(0, ev.clientY - sr.top - oy), Math.max(0, sr.height - r.height));
        box.style.left = `${Math.round(nx)}px`;
        box.style.top = `${Math.round(ny)}px`;
      };
      const up = (): void => {
        bar.removeEventListener('pointermove', move);
        bar.removeEventListener('pointerup', up);
        bar.removeEventListener('pointercancel', up);
      };
      bar.addEventListener('pointermove', move);
      bar.addEventListener('pointerup', up);
      bar.addEventListener('pointercancel', up);
    });
    box.append(bar);
  }
  const body = document.createElement('div');
  body.className = 'viz-popup-body';
  body.style.width = `${model.width}px`;
  body.style.height = `${model.height}px`;
  box.append(body);
  // начальное положение — по центру области экрана
  box.style.left = `${Math.max(0, Math.round((stage.clientWidth - model.width) / 2))}px`;
  box.style.top = `${Math.max(0, Math.round((stage.clientHeight - model.height - (titleBar ? 30 : 0)) / 2))}px`;
  layer.append(box);
  const paths = collectTagPaths(model);
  void wsHandle.subscribePaths(paths).then(() => {
    if (!box.isConnected) return;
    const mounted = mountScreen(body, model, wsHandle!.tags, {
      fit: false,
      onWriteError: (tag, e) => showWriteError(tag, e),
      onWriteOk: () => clearWriteError(),
      level: userLevel,
      onNeedLevel: (required, run) => needLevel(required, run),
      onOpenScreen: (n) => { void openScreen(n).catch((e) => { el('err').textContent = e?.message ?? String(e); }); },
      onOpenPopup: (n) => openPopup(n),
      onClosePopup: () => closePopup(name),
    });
    mounted.setLevel(userLevel);
    popups.push({ name, box, dispose: () => mounted.dispose(), setLevel: (lv) => mounted.setLevel(lv) });
  });
}

async function openScreen(name: string): Promise<void> {
  clearWriteError();
  el('err').textContent = '';
  const section = await api('/api/sections/viz');
  setCatalogFromSection(section);
  let tagTypes: Record<string, string> = {};
  try { tagTypes = Object.fromEntries(((await api('/api/tags?limit=5000')).items ?? []).map((t: any) => [t.name, t.dataType])); } catch { /* без списка тегов проверяем только наличие типа */ }
  const problems = validateSection(section, (t) => tagTypes[t] ?? tagTypes[t.split('.')[0]]).filter((p) => p.level === 'error');
  if (problems.length) {
    el('err').textContent = `Проект содержит ошибки: ${problems.slice(0, 3).map((p) => p.message).join('; ')}`;
    return;
  }
  const key = Object.keys(section).find((k) => k === `screens/${name}.json`) ?? `screens/${name}.json`;
  const model = section[key] as ScreenModel;
  if (!model) throw new Error(`экран ${name} не найден`);

  currentSection = section;
  closeAllPopups();
  current?.dispose();
  if (!wsHandle) {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    wsHandle = wsTags(new WebSocket(`${proto}//${location.host}/ws`), (lv) => { applyLevel(lv); });
  }
  const paths = collectTagPaths(model);
  await wsHandle.subscribePaths(paths);
  current = mountScreen(el('canvas'), model, wsHandle.tags, {
    fit: false,
    onWriteError: (tag, e) => showWriteError(tag, e),
    onWriteOk: () => clearWriteError(),
    level: userLevel,
    onNeedLevel: (required, run) => needLevel(required, run),
    onOpenScreen: (n) => { void openScreen(n).catch((e) => { el('err').textContent = e?.message ?? String(e); }); },
    onOpenPopup: (n) => openPopup(n),
  });
  el('screenTitle').textContent = `${model.name} (${model.width}×${model.height})`;
}

async function loadScreens(): Promise<void> {
  const section = await api('/api/sections/viz');
  const names = Object.keys(section).filter((k) => k.startsWith('screens/') && k.endsWith('.json'))
    .map((k) => k.slice('screens/'.length, -'.json'.length)).sort();
  const list = el('screenList');
  list.innerHTML = '';
  if (!names.length) { list.innerHTML = '<option value="">— нет экранов —</option>'; return; }
  for (const n of names) { const o = document.createElement('option'); o.value = n; o.textContent = n; list.append(o); }
  el('openBtn').onclick = () => { const v = el<HTMLSelectElement>('screenList').value; if (v) void openScreen(v).catch((e) => { el('err').textContent = e?.message ?? String(e); }); };
}

async function main(): Promise<void> {
  try { await loadScreens(); } catch { showLogin(); }
}

(window as any).doLogin = login;
(window as any).logout = async () => { pendingAction = undefined; await api('/api/logout', { method: 'POST' }).catch(() => {}); location.reload(); };

void api('/api/session').then((s) => { applyLevel(Number(s?.level) || 0); el('login').hidden = true; el('app').hidden = false; void main(); }).catch(() => { showLogin(); });

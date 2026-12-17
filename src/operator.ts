// Операторский хост runtime: вход → список экранов → показ с живыми значениями по WebSocket ядра (/ws).
// Это клиентская часть модуля viz, раздаётся ядром из /modules/viz/<ver>/client/operator.html.
import { mountScreen, collectTagPaths, collectFaceplatePaths } from './renderer.js';
import { setCatalogFromSection } from './faceplates.js';
import { validateSection } from './validate.js';
import type { InstanceBindings, ScreenModel, TagSource, TagValue } from './model.js';

interface WsHandle { tags: TagSource; subscribePaths(paths: string[]): Promise<void>; close(): void }

const WRITE_TIMEOUT_MS = 5000;
const RELOAD_BASE_MS = 1000;
const RELOAD_MAX_MS = 30000;

interface PendingWrite { resolve: (v: WriteOutcome) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }

// TagSource поверх WebSocket ядра (§2.5): подписка по путям, данные пачками [item, field, value, quality, time].
function wsTags(ws: WebSocket): WsHandle {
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
      get(path) { return values.get(path); },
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
              byItemField.set(key, it.tag);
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

function showLogin(): void {
  el('login').hidden = false;
  el('app').hidden = true;
}

async function login(): Promise<void> {
  const name = el<HTMLInputElement>('name').value;
  const password = el<HTMLInputElement>('password').value;
  try {
    await api('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, password }) });
    el('login').hidden = true;
    el('app').hidden = false;
    await main();
  } catch (e: any) {
    el('loginError').textContent = e?.message ?? String(e);
  }
}

let current: { dispose(): void } | undefined;
let control: { dispose(): void } | undefined;
let wsHandle: WsHandle | undefined;

/** Открыть окно управления с привязками внутренних переменных экземпляра. */
async function openControl(typeName: string, bindings: InstanceBindings): Promise<void> {
  if (!wsHandle) return;
  control?.dispose();
  el('err').textContent = '';
  try { await wsHandle.subscribePaths(collectFaceplatePaths(typeName, 'control', bindings)); }
  catch (e) { el('err').textContent = `не удалось подписаться на теги окна управления: ${e instanceof Error ? e.message : String(e)}`; }
  const overlay = el('fpOverlay');
  overlay.hidden = false;
  el('fpTitle').textContent = `Управление: ${typeName}`;
  const host = el('fpControl');
  host.innerHTML = '';
  control = mountScreen(host, { name: 'faceplate', width: 320, height: 220, objects: [] }, wsHandle.tags, {
    faceplate: { name: typeName, kind: 'control', bindings },
    onWriteError: (t, e) => { el('err').textContent = `Запись тега ${t} не выполнена: ${e?.message ?? e}`; },
  });
}
function closeControl(): void { control?.dispose(); control = undefined; el('fpOverlay').hidden = true; }
(window as any).closeFaceplateControl = closeControl;

async function openScreen(name: string): Promise<void> {
  el('err').textContent = '';
  closeControl();
  const section = await api('/api/sections/viz');
  setCatalogFromSection(section);
  let tagTypes: Record<string, string> = {};
  try { tagTypes = Object.fromEntries(((await api('/api/tags?limit=5000')).items ?? []).map((t: any) => [t.name, t.dataType])); } catch { /* без списка тегов проверяем только наличие типа */ }
  const problems = validateSection(section, (t) => tagTypes[t] ?? tagTypes[t.split('.')[0]]);
  if (problems.length) {
    el('err').textContent = `Проект содержит ошибки faceplate: ${problems.slice(0, 3).map((p) => p.message).join('; ')}`;
    return;
  }
  const key = Object.keys(section).find((k) => k === `screens/${name}.json`) ?? `screens/${name}.json`;
  const model = section[key] as ScreenModel;
  if (!model) throw new Error(`экран ${name} не найден`);

  current?.dispose();
  if (!wsHandle) {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    wsHandle = wsTags(new WebSocket(`${proto}//${location.host}/ws`));
  }
  const paths = collectTagPaths(model);
  await wsHandle.subscribePaths(paths);
  current = mountScreen(el('canvas'), model, wsHandle.tags, {
    onWriteError: (tag, e) => { el('err').textContent = `Запись тега ${tag} не выполнена: ${e?.message ?? e}`; },
    onFaceplateClick: (typeName, bindings) => { void openControl(typeName, bindings).catch((e) => { el('err').textContent = e instanceof Error ? e.message : String(e); }); },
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
(window as any).logout = async () => { await api('/api/logout', { method: 'POST' }).catch(() => {}); location.reload(); };

void api('/api/session').then(() => { el('login').hidden = true; el('app').hidden = false; void main(); }).catch(() => { el('login').hidden = false; el('app').hidden = true; });

// Операторский хост runtime: вход → список экранов → показ с живыми значениями по WebSocket ядра (/ws).
// Это клиентская часть модуля viz, раздаётся ядром из /modules/viz/<ver>/client/operator.html.
import { mountScreen, collectTagPaths } from './renderer.js';
import type { ScreenModel, TagSource, TagValue } from './model.js';

interface WsHandle { tags: TagSource; subscribePaths(paths: string[]): Promise<void>; close(): void }

// TagSource поверх WebSocket ядра (§2.5): подписка по путям, данные пачками [item, field, value, quality, time].
function wsTags(ws: WebSocket): WsHandle {
  const values = new Map<string, TagValue>();
  const byItemField = new Map<string, string>();
  const listeners = new Set<(p: string) => void>();
  const pending = new Map<number, (msg: any) => void>();
  let nextId = 1;

  const queue: string[] = [];
  const send = (text: string): void => {
    if (ws.readyState === WebSocket.OPEN) ws.send(text);
    else queue.push(text);
  };
  ws.addEventListener('open', () => { while (queue.length) ws.send(queue.shift()!); });

  const notify = (p: string): void => { for (const cb of listeners) cb(p); };

  ws.onmessage = (e: MessageEvent) => {
    let msg: any;
    try { msg = JSON.parse(String(e.data)); } catch { return; }
    if (msg.id !== undefined && pending.has(msg.id)) { pending.get(msg.id)!(msg); pending.delete(msg.id); return; }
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
    }
  };
  ws.addEventListener('close', () => location.reload());

  return {
    tags: {
      get(path) { return values.get(path); },
      subscribe(cb) { listeners.add(cb); return () => listeners.delete(cb); },
      write(path, value) { const id = nextId++; send(JSON.stringify({ id, method: 'write', params: { tag: path, value, requestId: id } })); },
    },
    subscribePaths(paths) {
      return new Promise<void>((resolve, reject) => {
        const id = nextId++;
        pending.set(id, (msg) => {
          if (msg.error) { reject(new Error(msg.error.message)); return; }
          for (const it of msg.result?.items ?? []) {
            if (it.error) continue;
            for (const f of it.fields ?? []) {
              const key = `${it.item}:${f.field}`;
              // подписка идёт по листовым путям (dbDataTest_AO01.rValue) — it.tag уже полный путь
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
let wsHandle: WsHandle | undefined;

async function openScreen(name: string): Promise<void> {
  el('err').textContent = '';
  const section = await api('/api/sections/viz');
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
  current = mountScreen(el('canvas'), model, wsHandle.tags);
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

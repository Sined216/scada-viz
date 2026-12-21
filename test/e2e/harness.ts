// Харнесс браузерных тестов модуля viz: Engineering-станция и runtime из соседнего репозитория scada.
// Расположение: scada-viz и scada — соседние папки (по умолчанию ../scada); иначе задаётся SCADA_CORE_DIR.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { Core, defaultConfig, deepMerge, Engineering, startApi, startEngineeringApi, type ApiHandle, type EngApiHandle } from '@scada/core';

export const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
export const coreDir = process.env.SCADA_CORE_DIR ? resolve(process.env.SCADA_CORE_DIR) : resolve(repoRoot, '..', 'scada');
export const notesModule = join(coreDir, 'modules/notes');
export const simModule = join(coreDir, 'modules/driver-sim');
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export interface Station {
  eng: Engineering; api: EngApiHandle; dir: string; key: string; url: string;
  /** Остановить, не удаляя данные (имитация сбоя сервера). */
  halt(): Promise<void>;
  stop(): Promise<void>;
  work(project: string, rel: string): string;
  /** Файл рабочей версии (черновик): правка до «Сохранить». */
  draft(project: string, rel: string): string;
}

export async function startStation(dir?: string, over: Record<string, any> = {}): Promise<Station> {
  const d = dir ?? mkdtempSync(join(tmpdir(), 'eng-e2e-'));
  const cfg = deepMerge(defaultConfig, {
    mode: 'engineering', dataDir: join(d, 'data'), http: { port: 0 },
    modules: { devModules: [notesModule, simModule], heartbeatMs: 200 },
    engineering: { key: 'k1', requireKey: true, autosaveMs: 300, tabsAutoCloseOver: 20 },
  });
  const eng = new Engineering(deepMerge(cfg, over));
  await eng.start();
  const api = await startEngineeringApi(eng);
  const halt = async () => { await api.close(); await eng.stop(); };
  return {
    eng, api, dir: d, key: 'k1', url: api.url, halt,
    stop: async () => { await halt(); rmSync(d, { recursive: true, force: true }); },
    work: (project, rel) => readFileSync(join(d, 'data/projects', project, 'work', rel), 'utf8'),
    draft: (project, rel) => readFileSync(join(d, 'data/projects', project, 'draft', rel), 'utf8'),
  };
}

export async function launch(): Promise<Browser> { return chromium.launch(); }

/** Открыть страницу с ключом; если задан проект и показана стартовая страница — открыть его. */
export async function openPage(browser: Browser, st: Station, opts: { ctx?: BrowserContext; project?: string } = {}): Promise<{ ctx: BrowserContext; page: Page }> {
  if (opts.project) await st.eng.closeProject(); // на сервере мог остаться открытый проект прежнего теста
  const c = opts.ctx ?? (await browser.newContext({ viewport: { width: 1400, height: 900 } }));
  const page = await c.newPage();
  await page.goto(`${st.url}/?k=${st.key}`);
  await page.waitForSelector('#menubar');
  if (opts.project) {
    await page.waitForSelector('#projects, #st-project');
    if (await page.locator('#projects').count()) await page.click(`[data-project="${opts.project}"] [data-act=open]`);
    await page.waitForFunction((n) => document.querySelector('#st-project b')?.textContent === n, opts.project);
  }
  return { ctx: c, page };
}

export async function createProject(page: Page, name: string): Promise<void> {
  await page.click('#btn-new');
  await page.fill('#dialog [data-field=name]', name);
  await page.press('#dialog [data-field=name]', 'Enter');
  await page.waitForFunction((n) => document.querySelector('#st-project b')?.textContent === n, name);
}

export interface TestRuntime { core: Core; api: ApiHandle; dir: string; stop(): Promise<void> }

/** Настоящий runtime без проекта и без модулей; учётная запись admin с заданным паролем. */
export async function startRuntime(password: string, opts: { tls?: boolean; projectDir?: string; devModules?: string[] } = {}): Promise<TestRuntime> {
  const dir = mkdtempSync(join(tmpdir(), 'rt-'));
  const cfg = deepMerge(defaultConfig, {
    dataDir: dir, modules: { devModules: opts.devModules ?? (opts.projectDir ? [simModule] : []), heartbeatMs: 200 },
    ...(opts.projectDir ? { project: { keepVersions: 10, initialDir: opts.projectDir } } : {}),
    http: { host: '127.0.0.1', port: 0, tls: { enabled: !!opts.tls } },
    access: { loginFailDelayMs: 0, bootstrapUsers: [{ name: 'admin', password, role: 'admin' }] },
  });
  const core = new Core(cfg);
  await core.start();
  const api = await startApi(core);
  return { core, api, dir, stop: async () => { await api.close(); await core.stop(); rmSync(dir, { recursive: true, force: true }); } };
}

/** Есть ли файл по относительному пути в проекте станции (work или draft). */
export const hasProjectFile = (st: Station, project: string, rel: string): boolean =>
  existsSync(join(st.dir, 'data/projects', project, 'work', rel)) || existsSync(join(st.dir, 'data/projects', project, 'draft', rel));

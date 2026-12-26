// Переменная-UDT целиком в faceplate: окно ссылается на поля (ao.rValue, drv.Speed.rValue, drv.aTemps[0]),
// подписка идёт на корневой тег, запись — в поле тега.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser, BrowserContext, Page } from 'playwright';
import { createProject, launch, notesModule, openPage, repoRoot, simModule, sleep, startRuntime, startStation, type Station, type TestRuntime } from './harness.js';

const vizModule = repoRoot;
const vizOption = `viz ${(JSON.parse(readFileSync(join(repoRoot, 'manifest.json'), 'utf8')) as { version: string }).version}`;
const demoViz = join(repoRoot, 'examples/demo-viz');

/** Копия demo-viz: users.json и два типа faceplate с переменной-UDT (AnalogOutput и Drive). */
function makeProject(): string {
  const dir = mkdtempSync(join(tmpdir(), 'viz-udt-'));
  cpSync(demoViz, dir, { recursive: true });
  writeFileSync(join(dir, 'users.json'), JSON.stringify({ users: [
    { name: 'oper', role: 'operator' },
    { name: 'admin', role: 'admin' },
  ] }, null, 2));
  const udtAO = {
    name: 'UdtAO', formatVersion: 2, version: 1,
    variables: [{ name: 'ao', dataType: 'udtHMI_AnalogOutput_aV1', default: 0 }],
    windows: [{ id: 'icon', title: 'Значок', kind: 'icon', width: 320, height: 160, objects: [
      { name: 'val', type: 'base:value', x: 10, y: 10, width: 200, height: 24,
        bindings: { 'props.source': 'ao.rValue' }, props: { format: '%.1f', size: 16 } },
      { name: 'mode', type: 'base:value', x: 10, y: 40, width: 200, height: 24,
        props: { source: 'ao.iMode', format: '%d', size: 16 } },
      { name: 'btn', type: 'base:button', x: 10, y: 80, width: 160, height: 32, props: { text: 'Ручной' },
        events: { click: [{ action: 'setTag', tag: 'ao.iMode', value: 2 }] } },
      { name: 'lamp', type: 'base:rect', x: 230, y: 10, width: 60, height: 60,
        dynamics: { fill: { kind: 'expression', source: '{ao.iMode} == 2 ? "#00ff00" : "#ff6b6b"' } } },
    ] }],
  };
  const udtDrive = {
    name: 'UdtDrive', formatVersion: 2, version: 1,
    variables: [{ name: 'drv', dataType: 'udtHMI_Drive_aV1', default: 0 }],
    windows: [{ id: 'icon', title: 'Значок', kind: 'icon', width: 320, height: 120, objects: [
      { name: 'spd', type: 'base:value', x: 10, y: 10, width: 200, height: 24,
        props: { source: 'drv.Speed.rValue', format: '%.0f', size: 16 } },
      { name: 't0', type: 'base:value', x: 10, y: 40, width: 200, height: 24,
        props: { source: 'drv.aTemps[0]', format: '%.0f', size: 16 } },
    ] }],
  };
  for (const t of [udtAO, udtDrive]) {
    writeFileSync(join(dir, `modules/viz/faceplates/${t.name}.json`), JSON.stringify(t, null, 2));
    writeFileSync(join(dir, `library/faceplate/${t.name}.json`), JSON.stringify({
      kind: 'faceplate', name: t.name, version: 1, comment: `Faceplate ${t.name}`, payload: t, requires: [],
    }, null, 2));
  }
  const screen = {
    name: 'UDT', width: 720, height: 420,
    objects: [
      { name: 'fp_ao', type: 'faceplate:UdtAO', x: 20, y: 20, bindings: { ao: 'dbDataTest_AO01' } },
      { name: 'fp_drv', type: 'faceplate:UdtDrive', x: 20, y: 240, bindings: { drv: 'DRV01' } },
    ],
  };
  writeFileSync(join(dir, 'modules/viz/screens/udt.json'), JSON.stringify(screen, null, 2));
  return dir;
}

/** Значение поля-листа UDT-тега в ядре. */
const fieldValue = (rt: TestRuntime, name: string, path: string): unknown => {
  const inst = rt.core.engine.byName.get(name)!;
  const f = inst.def.fields.find((x) => x.path === path)!;
  return inst.values[f.index];
};

async function waitField(rt: TestRuntime, name: string, path: string, expected: unknown, ms = 5000): Promise<void> {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (fieldValue(rt, name, path) === expected) return;
    await sleep(50);
  }
  assert.equal(fieldValue(rt, name, path), expected, `поле ${name}.${path}`);
}

async function login(page: Page, name: string): Promise<void> {
  await page.fill('#name', name);
  await page.fill('#password', '');
  await page.click('#login button');
}

describe('viz: переменная-UDT целиком в faceplate', () => {
  let rt: TestRuntime, browser: Browser, proj: string;
  before(async () => {
    proj = makeProject();
    rt = await startRuntime('', { projectDir: proj, devModules: [simModule, vizModule] });
    browser = await launch();
  });
  after(async () => {
    await browser?.close();
    await rt?.stop();
    if (proj) rmSync(proj, { recursive: true, force: true });
  });

  it('поля UDT читаются, выражение по полю обновляется, запись идёт в поле тега', async () => {
    const ctx: BrowserContext = await browser.newContext();
    try {
      const page = await ctx.newPage();
      await page.goto(`${rt.api.url}/operator`);
      // операторская без входа открывается сразу гостем (guest-сессия ядра), с входом — форма #login
      await page.waitForFunction(() => !document.querySelector('#login')?.hasAttribute('hidden')
        || !document.querySelector('#app')?.hasAttribute('hidden'), undefined, { timeout: 10000 });
      if (await page.locator('#login:not([hidden])').count()) await login(page, 'oper');
      await page.waitForSelector('#app:not([hidden])', { timeout: 10000 });
      await page.waitForFunction(() => [...document.querySelectorAll('#screenList option')].some((o) => (o as HTMLOptionElement).value === 'udt'), undefined, { timeout: 10000 });
      await page.selectOption('#screenList', 'udt');
      await page.click('#openBtn');
      await page.waitForSelector('#canvas scada-screen');

      const texts = (): Promise<string[]> => page.evaluate(() => {
        const host = document.querySelector('#canvas scada-screen') as any;
        return [...(host?.shadowRoot?.querySelectorAll('text') ?? [])].map((t: Element) => (t.textContent ?? '').trim());
      });
      const waitText = async (pred: (t: string[]) => boolean, what: string): Promise<void> => {
        for (let i = 0; i < 100; i++) {
          if (pred(await texts())) return;
          await page.waitForTimeout(50);
        }
        assert.fail(`${what}: показано ${JSON.stringify(await texts())}`);
      };

      // ao.rValue (синус 0..100, %.1f) и ao.iMode (store 1, %d)
      await waitText((t) => t.some((x) => /^\d+\.\d$/.test(x)), 'ao.rValue показан числом с одним знаком');
      await waitText((t) => t.includes('1'), 'ao.iMode показан как 1');
      // drv.Speed.rValue (случайное 1400..1500) и drv.aTemps[0] (случайное 40..60)
      await waitText((t) => t.some((x) => { const n = Number(x); return Number.isFinite(n) && n >= 1400 && n <= 1500; }), 'drv.Speed.rValue показан');
      await waitText((t) => t.some((x) => { const n = Number(x); return Number.isFinite(n) && n >= 40 && n <= 60; }), 'drv.aTemps[0] показан');
      const hasFill = (fill: string): Promise<boolean> => page.evaluate((f) => {
        const host = document.querySelector('#canvas scada-screen') as any;
        return !!host?.shadowRoot?.querySelector(`rect[fill="${f}"]`);
      }, fill);
      assert.equal(await hasFill('#ff6b6b'), true, 'выражение по полю ao.iMode даёт #ff6b6b при iMode=1');

      // кнопка пишет ao.iMode = 2 → поле тега dbDataTest_AO01.iMode
      assert.equal(fieldValue(rt, 'dbDataTest_AO01', 'iMode'), 1, 'до нажатия iMode = 1');
      await page.locator('#canvas').getByText('Ручной', { exact: true }).click();
      await waitField(rt, 'dbDataTest_AO01', 'iMode', 2);
      await waitText((t) => t.includes('2'), 'ao.iMode перерисован как 2');
      let green = false;
      for (let i = 0; i < 100 && !green; i++) {
        green = await hasFill('#00ff00');
        if (!green) await page.waitForTimeout(50);
      }
      assert.equal(green, true, 'выражение по полю пересчитано после записи: #00ff00');
    } finally { await ctx.close(); }
  });
});

describe('viz: редактор типа faceplate — пример значений полей UDT на холсте', { concurrency: false }, () => {
  let st: Station, browser: Browser;
  before(async () => {
    st = await startStation(undefined, { modules: { devModules: [notesModule, simModule, vizModule], heartbeatMs: 200 } });
    browser = await launch();
  });
  after(async () => { await browser?.close(); await st?.stop(); });

  it('холст типа показывает пример значений полей UDT, а не «—»', async () => {
    const P = 'UDT-Редактор';
    await st.eng.closeProject();
    const { page, ctx } = await openPage(browser, st);
    try {
      await createProject(page, P);
      await page.dblclick('[data-node="core:project"]');
      await page.waitForSelector('.pane:not(.hidden) #mod-grid', { timeout: 10000 });
      await page.click('.pane:not(.hidden) [data-cmd=addModule]');
      await page.waitForSelector('#dialog [data-field=mod]', { timeout: 5000 });
      await page.selectOption('#dialog [data-field=mod]', vizOption);
      await page.click('#dialog [data-btn=ok]');
      await page.waitForSelector('[data-node="viz:screens"]', { timeout: 20000 });
      // типы и библиотека проекта — в рабочей версии (draft), как в T047
      const workDir = join(st.dir, 'data', 'projects', P, 'draft');
      mkdirSync(join(workDir, 'types'), { recursive: true });
      mkdirSync(join(workDir, 'library/faceplate'), { recursive: true });
      mkdirSync(join(workDir, 'modules/viz/faceplates'), { recursive: true });
      cpSync(join(demoViz, 'types/udtHMI_Drive_aV1.json'), join(workDir, 'types/udtHMI_Drive_aV1.json'));
      cpSync(join(demoViz, 'types/udtHMI_AnalogOutput_aV1.json'), join(workDir, 'types/udtHMI_AnalogOutput_aV1.json'));
      cpSync(join(demoViz, 'modules/viz/faceplates/AnalogOutput.json'), join(workDir, 'modules/viz/faceplates/AnalogOutput.json'));
      cpSync(join(demoViz, 'library/faceplate/AnalogOutput.json'), join(workDir, 'library/faceplate/AnalogOutput.json'));
      const typeDoc = {
        name: 'UdtEdit', formatVersion: 2, version: 1,
        variables: [{ name: 'drv', dataType: 'udtHMI_Drive_aV1', default: 0 }, { name: 'spdVal', dataType: 'Real', default: 0 }],
        windows: [{ id: 'icon', title: 'Значок', kind: 'icon', width: 260, height: 120, objects: [
          { name: 'spd', type: 'base:value', x: 10, y: 10, width: 200, height: 24,
            bindings: { 'props.source': 'drv.Speed.rValue' }, props: { format: '%.1f', size: 16 } },
          { name: 'cnt', type: 'base:value', x: 10, y: 40, width: 200, height: 24,
            props: { source: 'drv.aTemps[0]', format: '%.0f', size: 16 } },
          // вложенный экземпляр: переменная rValue привязана к переменной внешнего типа
          { name: 'nest', type: 'faceplate:AnalogOutput', x: 10, y: 70, bindings: { rValue: 'spdVal' } },
          // привязка записана синонимом «source» вместо «props.source» — селект обязан её показать
          { name: 'al', type: 'base:value', x: 10, y: 100, width: 200, height: 24,
            bindings: { source: 'drv.Speed.rValue' }, props: { format: '%.1f', size: 16 } },
        ] }],
      };
      writeFileSync(join(workDir, 'library/faceplate/UdtEdit.json'), JSON.stringify({
        kind: 'faceplate', name: 'UdtEdit', version: 1, comment: 'Faceplate UdtEdit', payload: typeDoc, requires: [],
      }, null, 2));
      writeFileSync(join(workDir, 'modules/viz/faceplates/UdtEdit.json'), JSON.stringify(typeDoc, null, 2));
      st.eng.globals.create('тест-udt');
      st.eng.globals.rootOf('тест-udt').write('faceplate/UdtEdit.json', {
        kind: 'faceplate', name: 'UdtEdit', version: 1, payload: typeDoc,
      } as any);
      await page.evaluate(() => window.dispatchEvent(new Event('eng-library-changed')));
      await page.click('#libstrip .lstab:last-child');
      await page.waitForSelector('#lib-tree', { timeout: 8000 });
      const projItem = '#lib-tree [data-item="project|faceplate/UdtEdit.json"]';
      await page.waitForSelector(projItem, { timeout: 8000 });
      const libRow = page.locator('#lib-tree [data-lib="global:тест-udt"]');
      if (await libRow.count()) await libRow.click();
      await page.waitForSelector('#lib-tree [data-item="global:тест-udt|faceplate/UdtEdit.json"]', { timeout: 8000 });
      await page.dblclick(projItem);
      await page.waitForSelector('.tab[data-tab="viz:faceplate:UdtEdit"]', { timeout: 8000 });
      await page.waitForSelector('.pane:not(.hidden) .viz-canvas scada-screen', { timeout: 5000 });
      let texts: string[] = [];
      for (let i = 0; i < 60; i++) {
        texts = await page.evaluate(() => {
          const host = document.querySelector('.pane:not(.hidden) .viz-canvas scada-screen') as any;
          return [...(host?.shadowRoot?.querySelectorAll('text') ?? [])].map((e: Element) => (e.textContent ?? '').trim());
        });
        if (texts.includes('0.0') && texts.includes('0')) break;
        await page.waitForTimeout(100);
      }
      assert.ok(texts.includes('0.0'), `drv.Speed.rValue примером 0.0, показано ${JSON.stringify(texts)}`);
      assert.ok(texts.includes('0'), `drv.aTemps[0] примером 0, показано ${JSON.stringify(texts)}`);
      assert.ok(!texts.includes('—'), 'нет прочерка вместо значения');
      // issue #2: селект «Привязки свойств» показывает заданную привязку, а не «— нет —»
      const layers = page.locator('#lib-panel-body .viz-lobj:has-text("spd")');
      if (!(await layers.count())) {
        await page.click('#libstrip .lstab:has-text("Слои")');
      }
      await page.locator('#lib-panel-body .viz-lobj:has-text("spd")').first().click({ timeout: 8000 });
      await page.click('#props-tabs [data-ptab=iface]');
      const shown = await page.waitForFunction(() => {
        const labels = [...document.querySelectorAll('#props-body label, #props label')];
        const l = labels.find((x) => (x.textContent ?? '').trim().startsWith('props.source'));
        const s = l?.querySelector('select') as HTMLSelectElement | null;
        return s && s.value !== '' ? s.value : null;
      }, undefined, { timeout: 5000 }).then((h) => h.jsonValue());
      assert.equal(shown, 'drv.Speed.rValue', 'селект props.source показывает заданную привязку');
      // синоним «source» тоже виден в селекте «props.source»
      const pick = async (obj: string): Promise<void> => {
        if (!(await page.locator('#lib-panel-body .viz-lobj').count())) await page.click('#libstrip .lstab:has-text("Слои")');
        await page.locator(`#lib-panel-body .viz-lobj:has-text("${obj}")`).first().click({ timeout: 8000 });
        await page.click('#props-tabs [data-ptab=iface]');
      };
      const selectValue = (prefix: string): Promise<string | null> => page.waitForFunction((p: string) => {
        const labels = [...document.querySelectorAll('#props-body label, #props label')];
        const l = labels.find((x) => (x.textContent ?? '').trim().startsWith(p));
        const s = l?.querySelector('select') as HTMLSelectElement | null;
        return s ? s.value : null;
      }, prefix, { timeout: 5000 }).then((h) => h.jsonValue());
      await pick('al');
      assert.equal(await selectValue('props.source'), 'drv.Speed.rValue', 'привязка, записанная ключом «source», видна в селекте');
      // вложенный экземпляр: список привязок — переменные его типа, в селекте — привязанная переменная внешнего типа
      await pick('nest');
      assert.equal(await selectValue('rValue (Real)'), 'spdVal', 'селект переменной вложенного экземпляра показывает привязку к переменной внешнего типа');
      // issue #5: props.source перенесён в bindings при загрузке типа — виден в «Привязках свойств» и в поле «Тег»
      await pick('cnt');
      assert.equal(await selectValue('props.source'), 'drv.aTemps[0]', 'привязка из props.source видна в «Привязках свойств»');
      await page.click('#props-tabs [data-ptab=props]');
      await page.waitForSelector('#props-tabs .st', { timeout: 5000 });
      await page.locator('#props .pnav .pn:has-text("Внешний вид")').first().click({ timeout: 5000 });
      const tagSel = await page.waitForFunction(() => {
        const labels = [...document.querySelectorAll('#props-body label, #props label')];
        const l = labels.find((x) => (x.textContent ?? '').trim().startsWith('Тег'));
        const s = l?.querySelector('select') as HTMLSelectElement | null;
        return s && s.value !== '' ? s.value : null;
      }, undefined, { timeout: 5000 }).then((h) => h.jsonValue());
      assert.equal(tagSel, 'drv.aTemps[0]', 'поле «Тег» в свойствах типа — селект переменных типа с тем же значением');
      await page.locator('#props-body label, #props label').filter({ hasText: 'Тег' }).first().locator('select').selectOption('spdVal');
      await page.click('#props-tabs [data-ptab=iface]');
      assert.equal(await selectValue('props.source'), 'spdVal', 'выбор в «Тег» меняет ту же привязку, что видна в «Привязках свойств»');
    } finally { await ctx.close(); }
  });
});

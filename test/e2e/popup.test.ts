// Всплывающие окна viz: создание в дереве редактора, свойства окна, невидимая кнопка и действия события,
// показ окна поверх экрана в окне оператора (верхняя панель, закрытие действием «Закрыть всплывающее окно»).
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser, Page } from 'playwright';
import { createProject, launch, openPage, repoRoot, simModule, sleep, startRuntime, startStation, type Station, type TestRuntime } from './harness.js';

const vizModule = repoRoot;
const vizOption = `viz ${(JSON.parse(readFileSync(join(repoRoot, 'manifest.json'), 'utf8')) as { version: string }).version}`;
const P = 'Виз-Окна';

/** Проект с модулем viz и экраном main, открытым в редакторе. */
async function openVizProject(browser: Browser, st: Station, name: string): Promise<Page> {
  await st.eng.closeProject();
  const { page } = await openPage(browser, st);
  await createProject(page, name);
  await page.dblclick('[data-node="core:project"]');
  await page.waitForSelector('.pane:not(.hidden) #mod-grid', { timeout: 10000 });
  await page.click('.pane:not(.hidden) [data-cmd=addModule]');
  await page.waitForSelector('#dialog [data-field=mod]', { timeout: 5000 });
  await page.selectOption('#dialog [data-field=mod]', vizOption);
  await page.click('#dialog [data-btn=ok]');
  await page.waitForSelector('[data-node="viz:screens"]', { timeout: 20000 });
  await page.dblclick('[data-node="viz:screens"]');
  await page.waitForSelector('.tab[data-tab="viz:screens:screens"]', { timeout: 8000 });
  await page.fill('.pane:not(.hidden) .viz-new', 'main');
  await page.click('.pane:not(.hidden) .viz-toolbar button');
  await page.waitForSelector('.tab[data-tab="viz:screen:main"]', { timeout: 8000 });
  return page;
}

/** Обычная кнопка из тулбокса, у которой включено свойство «Невидимая». */
async function addInvisibleButton(page: Page): Promise<void> {
  await page.click('#lib-panel-body .viz-tool:has-text("Кнопка")');
  await page.waitForSelector('#props-tabs [data-ptab=props]', { timeout: 5000 });
  await page.click('#props-tabs [data-ptab=props]');
  await page.click('#props .pnav .pn:has-text("Внешний вид")');
  await page.waitForSelector('#props-body .viz-row:has-text("Невидимая") input[type=checkbox]', { timeout: 5000 });
  await page.check('#props-body .viz-row:has-text("Невидимая") input[type=checkbox]');
  await page.waitForFunction(() => [...document.querySelectorAll('#props-body .viz-row')].some((r) => r.textContent?.includes('Невидимая') && (r.querySelector('input[type=checkbox]') as HTMLInputElement | null)?.checked === true), undefined, { timeout: 5000 });
  // у обычной кнопки есть заготовка действия «Записать в тег» — у невидимой кнопки её убираем
  await page.click('#props-tabs [data-ptab=events]');
  await page.click('#props .pnav .pn:has-text("Клик")');
  // в типе faceplate у объекта заготовки действия нет — тогда убирать нечего
  await page.waitForSelector('#props-body .viz-del-action', { timeout: 1500 }).catch(() => {});
  if (await page.locator('#props-body .viz-del-action').count()) {
    await page.click('#props-body .viz-del-action');
    await page.waitForFunction(() => !document.querySelector('#props-body .viz-del-action'), undefined, { timeout: 5000 });
  }
}

describe('viz: всплывающие окна в редакторе', { concurrency: false }, () => {
  let st: Station, browser: Browser;
  before(async () => { st = await startStation(undefined, { modules: { devModules: [simModule, vizModule], heartbeatMs: 200 } }); browser = await launch(); });
  after(async () => { await browser?.close(); await st.stop(); });

  it('подпапка «Всплывающие окна» в дереве: создание, свойства окна, невидимая кнопка и действия события', async () => {
    const page = await openVizProject(browser, st, P);
    // узел «Экраны» раскрывается: первым идёт узел «Всплывающие окна»
    await page.click('[data-node="viz:screens"] .car');
    await page.waitForSelector('[data-node="viz:popups"]', { timeout: 5000 });
    assert.equal((await page.locator('[data-node="viz:popups"]').innerText()).trim(), 'Всплывающие окна');
    // правая кнопка по узлу «Всплывающие окна» → «Создать всплывающее окно…»
    await page.locator('[data-node="viz:popups"]').click({ button: 'right' });
    await page.waitForSelector('#node-menu .it[data-act="createPopup"]', { timeout: 5000 });
    await page.click('#node-menu .it[data-act="createPopup"]');
    await page.waitForSelector('#dialog input[data-field="name"]', { timeout: 5000 });
    assert.equal(await page.locator('#dialog input[data-field="name"]').inputValue(), 'popup1', 'предложено свободное имя окна');
    await page.click('#dialog button[data-btn="ok"]');
    await page.waitForSelector('.tab[data-tab="viz:popup:popup1"]', { timeout: 8000 });
    const doc0 = JSON.parse(st.draft(P, 'modules/viz/popups/popup1.json') ?? '{}') as { titleBar?: boolean; width?: number };
    assert.equal(doc0.titleBar, true, 'верхняя панель окна включена по умолчанию');
    assert.equal(doc0.width, 480);
    // свойства окна: заголовок и видимость верхней панели
    await page.waitForSelector('#props-body .viz-row:has-text("Верхняя панель") input[type=checkbox]', { timeout: 5000 });
    assert.equal(await page.locator('#props-body .viz-row:has-text("Верхняя панель") input[type=checkbox]').isChecked(), true);
    await page.fill('#props-body .viz-row:has-text("Заголовок") input', 'Управление');
    await page.press('#props-body .viz-row:has-text("Заголовок") input', 'Tab');
    let doc = JSON.parse(st.draft(P, 'modules/viz/popups/popup1.json') ?? '{}') as { title?: string; titleBar?: boolean };
    for (let i = 0; i < 40 && doc.title !== 'Управление'; i++) { await sleep(50); doc = JSON.parse(st.draft(P, 'modules/viz/popups/popup1.json') ?? '{}') as typeof doc; }
    assert.equal(doc.title, 'Управление', 'заголовок окна записан в документ');
    await page.uncheck('#props-body .viz-row:has-text("Верхняя панель") input[type=checkbox]');
    for (let i = 0; i < 40 && doc.titleBar !== false; i++) { await sleep(50); doc = JSON.parse(st.draft(P, 'modules/viz/popups/popup1.json') ?? '{}') as typeof doc; }
    assert.equal(doc.titleBar, false, 'верхняя панель отключается в свойствах окна');
    await page.check('#props-body .viz-row:has-text("Верхняя панель") input[type=checkbox]');
    for (let i = 0; i < 40 && doc.titleBar !== true; i++) { await sleep(50); doc = JSON.parse(st.draft(P, 'modules/viz/popups/popup1.json') ?? '{}') as typeof doc; }
    assert.equal(doc.titleBar, true);

    // невидимая кнопка — обычная кнопка со свойством «Невидимая»; в свойствах — события движка
    await addInvisibleButton(page);
    await page.waitForSelector('#props-tabs [data-ptab=events]', { timeout: 5000 });
    await page.click('#props-tabs [data-ptab=events]');
    await page.waitForSelector('#props .pnav .pn:has-text("Клик")', { timeout: 5000 });
    assert.deepEqual(await page.locator('#props .pnav .pn').allInnerTexts(), ['Клик', 'Нажатие', 'Отпускание'], 'у невидимой кнопки те же события движка');
    // список действий: запись тега, открытие экрана, открытие и закрытие всплывающего окна
    const opts = await page.locator('#props-body .viz-add-action option').allInnerTexts();
    assert.deepEqual(opts.map((s) => s.trim()), ['<Добавить действие>', 'Записать тег', 'Открыть окно', 'Открыть всплывающее окно', 'Закрыть всплывающее окно']);
    await page.selectOption('#props-body .viz-add-action', 'closePopup');
    await page.waitForSelector('#props-body .viz-tgroup-title:has-text("Закрыть всплывающее окно")', { timeout: 5000 });
    await page.selectOption('#props-body .viz-add-action', 'openScreen');
    await page.waitForSelector('#props-body .viz-row:has-text("Экран") select', { timeout: 5000 });
    await page.waitForFunction(() => [...document.querySelectorAll('#props-body .viz-row select option')].some((o) => (o as HTMLOptionElement).value === 'main'), undefined, { timeout: 5000 });
    await page.selectOption('#props-body .viz-row:has-text("Экран") select', 'main');
    await page.selectOption('#props-body .viz-add-action', 'openPopup');
    await page.waitForSelector('#props-body .viz-row:has-text("Всплывающее окно") select', { timeout: 5000 });
    await page.waitForFunction(() => [...document.querySelectorAll('#props-body .viz-row select option')].some((o) => (o as HTMLOptionElement).value === 'popup1'), undefined, { timeout: 5000 });
    // сохранение: действия в документе окна
    await page.keyboard.press('Control+s');
    await page.waitForFunction(() => !document.querySelector('.tab[data-tab="viz:popup:popup1"] i'), null, { timeout: 10000 });
    const saved = JSON.parse(st.work(P, 'modules/viz/popups/popup1.json')) as { objects: Array<{ type: string; props?: Record<string, unknown>; events?: Record<string, Array<Record<string, unknown>>> }> };
    const hs = saved.objects.find((o) => o.type === 'base:button' && o.props?.invisible === true);
    assert.ok(hs, 'невидимая кнопка сохранена в документ окна обычной кнопкой со свойством invisible');
    assert.equal(saved.objects.filter((o) => o.type === 'base:hotspot').length, 0, 'отдельного типа невидимой кнопки в документе нет');
    assert.deepEqual(hs!.events!.click, [
      { action: 'closePopup' },
      { action: 'openScreen', screen: 'main' },
      { action: 'openPopup', popup: 'popup1' },
    ], 'действия события сохранены');

    // экран main: невидимая кнопка открывает всплывающее окно popup1
    await page.click('.tab[data-tab="viz:screen:main"]');
    await addInvisibleButton(page);
    await page.click('#props-tabs [data-ptab=events]');
    await page.selectOption('#props-body .viz-add-action', 'openPopup');
    await page.waitForSelector('#props-body .viz-row:has-text("Всплывающее окно") select', { timeout: 5000 });
    await page.keyboard.press('Control+s');
    await page.waitForFunction(() => !document.querySelector('.tab[data-tab="viz:screen:main"] i'), null, { timeout: 10000 });
    const main = JSON.parse(st.work(P, 'modules/viz/screens/main.json')) as { objects: Array<{ type: string; props?: Record<string, unknown>; events?: Record<string, Array<Record<string, unknown>>> }> };
    assert.deepEqual(main.objects.find((o) => o.type === 'base:button' && o.props?.invisible === true)?.events?.click, [{ action: 'openPopup', popup: 'popup1' }]);

    // правая кнопка по окну в дереве → «Удалить всплывающее окно…»: файл и вкладка уходят
    await page.click('[data-node="viz:popups"] .car');
    await page.waitForSelector('[data-node="popup:popup1"]', { timeout: 8000 });
    await page.locator('[data-node="popup:popup1"]').click({ button: 'right' });
    await page.waitForSelector('#node-menu .it[data-act="deletePopup"]', { timeout: 5000 });
    await page.click('#node-menu .it[data-act="deletePopup"]');
    await page.waitForSelector('#dialog [data-btn="ok"]', { timeout: 5000 });
    assert.match(await page.locator('#dialog').innerText(), /Удалить всплывающее окно/);
    await page.click('#dialog [data-btn="ok"]');
    await page.waitForFunction(() => !document.querySelector('[data-node="popup:popup1"]'), null, { timeout: 15000 });
    assert.equal(await page.locator('.tab[data-tab="viz:popup:popup1"]').count(), 0, 'вкладка окна закрыта');
    assert.equal(existsSync(join(st.dir, 'data/projects', P, 'draft', 'modules/viz/popups/popup1.json')), false, 'окно удалено из рабочей версии');
    await page.keyboard.press('Control+s');
    const workPath = join(st.dir, 'data/projects', P, 'work', 'modules/viz/popups/popup1.json');
    for (let i = 0; i < 80 && existsSync(workPath); i++) await sleep(100);
    assert.equal(existsSync(workPath), false, 'после «Сохранить» файл окна удалён из рабочей папки');
  });

  it('событие интерфейса типа через невидимую кнопку: источник в списке, включение в интерфейс', async () => {
    const page = await openVizProject(browser, st, 'Виз-Соб8');
    if (!(await page.locator('#lib-tree').count())) await page.click('#libstrip .lstab:last-child');
    await page.waitForSelector('#libpnl [data-act="create-faceplate"]', { timeout: 8000 });
    await page.click('#libpnl [data-act="create-faceplate"]');
    await page.waitForSelector('#dialog [data-field=name]', { timeout: 5000 });
    await page.fill('#dialog [data-field=name]', 'HotFP');
    await page.click('#dialog [data-btn=ok]');
    await page.waitForSelector('.tab[data-tab="viz:faceplate:HotFP"]', { timeout: 8000 });
    // невидимая кнопка внутри типа: обычная кнопка со свойством «Невидимая», события — как у кнопки
    await addInvisibleButton(page);
    await page.waitForSelector('#props-tabs [data-ptab=events]', { timeout: 5000 });
    await page.click('#props-tabs [data-ptab=events]');
    await page.waitForSelector('#props .pnav .pn:has-text("Клик")', { timeout: 5000 });
    assert.deepEqual(await page.locator('#props .pnav .pn').allInnerTexts(), ['Клик', 'Нажатие', 'Отпускание'], 'слева события невидимой кнопки внутри типа');
    await page.click('#props .pnav .pn:has-text("Клик")');
    await page.waitForSelector('#props-body .viz-expose', { timeout: 5000 });
    await page.click('#props-body .viz-expose');
    const nameIn = '#props-body .viz-row input[title="Имя события в интерфейсе типа"]';
    await page.waitForSelector(nameIn, { timeout: 5000 });
    await page.fill(nameIn, 'open');
    await page.press(nameIn, 'Tab');
    let typeDoc: { objects?: Array<{ name: string; type: string; props?: Record<string, unknown> }>; events?: Array<Record<string, string>> } | null = null;
    for (let i = 0; i < 60 && !(typeDoc?.events ?? []).length; i++) {
      typeDoc = JSON.parse(st.draft('Виз-Соб8', 'library/faceplate/HotFP.json') ?? '{}')?.payload ?? null;
      if (!(typeDoc?.events ?? []).length) await sleep(50);
    }
    const hotName = (typeDoc?.objects ?? []).find((o) => o.type === 'base:button' && o.props?.invisible === true)?.name;
    assert.ok(hotName, 'невидимая кнопка в документе типа');
    assert.deepEqual(typeDoc?.events, [{ name: 'open', item: hotName, event: 'click' }], 'событие интерфейса типа объявлено от невидимой кнопки');
    // без выделения: вкладка «События» типа предлагает невидимую кнопку источником
    const ov = page.locator('.pane:not(.hidden) .viz-overlay').first();
    const ovBox = await ov.boundingBox();
    assert.ok(ovBox, 'оверлей холста типа на месте');
    await page.mouse.click(ovBox.x + ovBox.width - 6, ovBox.y + 6);
    await page.waitForSelector('#props-tabs [data-ptab=events]', { timeout: 5000 });
    await page.click('#props-tabs [data-ptab=events]');
    await page.waitForSelector('#props-body .viz-tgroup-title:has-text("События")', { timeout: 5000 });
    const itemOpts = await page.locator('#props-body .viz-row select').first().locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
    assert.ok(itemOpts.includes(hotName!), 'невидимая кнопка — в списке источников события интерфейса');
  });
});

describe('viz: всплывающее окно в окне оператора', () => {
  let rt: TestRuntime, browser: Browser, proj: string;
  before(async () => {
    proj = mkdtempSync(join(tmpdir(), 'viz-pop-'));
    cpSync(join(repoRoot, 'examples/demo-viz'), proj, { recursive: true });
    const dir = join(proj, 'modules/viz');
    mkdirSync(join(dir, 'popups'), { recursive: true });
    writeFileSync(join(dir, 'popups/popup1.json'), JSON.stringify({
      name: 'popup1', width: 480, height: 320, title: 'Управление', titleBar: true, objects: [
        { name: 'btn_close', type: 'base:button', x: 20, y: 40, width: 160, height: 30, props: { text: 'Закрыть окно' }, events: { click: [{ action: 'closePopup' }] } },
        // устаревший тип base:hotspot: читается без миграции (совместимость старых документов)
        { name: 'hs_close', type: 'base:hotspot', x: 20, y: 240, width: 200, height: 40, events: { click: [{ action: 'closePopup' }] } },
      ],
    }, null, 2));
    writeFileSync(join(dir, 'popups/popup2.json'), JSON.stringify({
      name: 'popup2', width: 240, height: 160, title: 'Без панели', titleBar: false, objects: [
        { name: 'btn_close2', type: 'base:button', x: 20, y: 40, width: 180, height: 30, props: { text: 'Закрыть без панели' }, events: { click: [{ action: 'closePopup' }] } },
      ],
    }, null, 2));
    writeFileSync(join(dir, 'screens/popups.json'), JSON.stringify({
      name: 'Окна', width: 640, height: 360, objects: [
        { name: 'hs_open', type: 'base:button', x: 20, y: 20, width: 120, height: 60, props: { invisible: true }, events: { click: [{ action: 'openPopup', popup: 'popup1' }] } },
        { name: 'hs_open2', type: 'base:button', x: 160, y: 20, width: 120, height: 60, props: { invisible: true }, events: { click: [{ action: 'openPopup', popup: 'popup2' }] } },
        { name: 'btn_scr', type: 'base:button', x: 20, y: 100, width: 180, height: 30, props: { text: 'Открыть второй экран' }, events: { click: [{ action: 'openScreen', screen: 'second' }] } },
      ],
    }, null, 2));
    const hotFp = {
      name: 'HotFp', formatVersion: 3, version: 1,
      variables: [{ name: 'v', dataType: 'Real', default: 0 }],
      width: 60, height: 60, objects: [
        { name: 'box', type: 'base:rect', x: 0, y: 0, width: 60, height: 60, props: { fill: '#223344', stroke: 'none' } },
        { name: 'hot_open', type: 'base:button', x: 0, y: 0, width: 60, height: 60, props: { invisible: true } },
      ],
      events: [{ name: 'open', item: 'hot_open', event: 'click' }],
    };
    writeFileSync(join(dir, 'faceplates/HotFp.json'), JSON.stringify(hotFp, null, 2));
    writeFileSync(join(proj, 'library/faceplate/HotFp.json'), JSON.stringify({
      kind: 'faceplate', name: 'HotFp', version: 1, comment: 'Faceplate HotFp', payload: hotFp, requires: [],
    }, null, 2));
    writeFileSync(join(dir, 'screens/hotfp.json'), JSON.stringify({
      name: 'Зона', width: 640, height: 360, objects: [
        { name: 'fp_hot', type: 'faceplate:HotFp', x: 20, y: 20, bindings: { v: 'Tank_Level' }, events: { open: [{ action: 'openPopup', popup: 'popup1' }] } },
      ],
    }, null, 2));
    writeFileSync(join(dir, 'screens/second.json'), JSON.stringify({
      name: 'Второй', width: 640, height: 360, objects: [
        { name: 'lbl', type: 'base:text', x: 20, y: 20, width: 200, height: 30, props: { text: 'Второй экран' } },
      ],
    }, null, 2));
    rt = await startRuntime('', { projectDir: proj, devModules: [simModule, vizModule] });
    browser = await launch();
  });
  after(async () => {
    await browser?.close();
    await rt?.stop();
    if (proj) rmSync(proj, { recursive: true, force: true });
  });

  /** Точка экрана (в координатах документа) → координаты окна браузера. */
  async function screenPoint(page: Page, vx: number, vy: number, scope: 'canvas' | 'popup1' = 'canvas'): Promise<{ x: number; y: number }> {
    return page.evaluate(([x, y, sc]) => {
      const host = sc === 'canvas'
        ? document.querySelector('#canvas scada-screen')
        : document.querySelector('#popups .viz-popup[data-popup="popup1"] scada-screen');
      const svg = (host as any).shadowRoot.querySelector('svg') as SVGSVGElement;
      const p = svg.createSVGPoint();
      p.x = x; p.y = y;
      const c = p.matrixTransform(svg.getScreenCTM()!);
      return { x: c.x, y: c.y };
    }, [vx, vy, scope] as const) as Promise<{ x: number; y: number }>;
  }

  it('невидимая кнопка открывает окно с верхней панелью; кнопка и невидимая кнопка внутри закрывают его', async () => {
    const ctx = await browser.newContext();
    try {
      const page = await ctx.newPage();
      await page.goto(`${rt.api.url}/operator`);
      await page.waitForSelector('#app:not([hidden])', { timeout: 10000 });
      await page.waitForFunction(() => [...document.querySelectorAll('#screenList option')].some((o) => (o as HTMLOptionElement).value === 'popups'), undefined, { timeout: 10000 });
      await page.selectOption('#screenList', 'popups');
      await page.click('#openBtn');
      await page.waitForSelector('#canvas scada-screen');
      // в окне оператора невидимая кнопка не рисуется: только прозрачный прямоугольник
      const hidden = await page.evaluate(() => {
        const host = document.querySelector('#canvas scada-screen') as any;
        const r = host.shadowRoot.querySelector('rect[fill="transparent"]');
        return !!r && !host.shadowRoot.querySelector('pattern');
      });
      assert.equal(hidden, true, 'невидимая кнопка без рамки и сетки в окне оператора');

      // клик по невидимой кнопке hs_open (20..140, 20..80) открывает popup1
      const p1 = await screenPoint(page, 80, 50);
      await page.mouse.click(p1.x, p1.y);
      await page.waitForSelector('#popups .viz-popup[data-popup="popup1"]', { timeout: 5000 });
      await page.waitForSelector('#popups .viz-popup[data-popup="popup1"] .viz-popup-bar', { timeout: 5000 });
      assert.equal((await page.locator('#popups .viz-popup[data-popup="popup1"] .viz-popup-title').innerText()).trim(), 'Управление');

      // кнопка внутри окна: действие «Закрыть всплывающее окно»
      await page.locator('#popups').getByText('Закрыть окно', { exact: true }).click();
      await page.waitForFunction(() => !document.querySelector('#popups .viz-popup'), null, { timeout: 5000 });

      // повторное открытие: окно закрывает невидимая кнопка внутри него
      const p2 = await screenPoint(page, 80, 50);
      await page.mouse.click(p2.x, p2.y);
      await page.waitForSelector('#popups .viz-popup[data-popup="popup1"] scada-screen', { timeout: 5000 });
      await page.waitForSelector('#popups .viz-popup[data-popup="popup1"] scada-screen svg', { timeout: 5000 }).catch(() => {});
      for (let i = 0; i < 40; i++) {
        const ok = await page.evaluate(() => {
          const host = document.querySelector('#popups .viz-popup[data-popup="popup1"] scada-screen') as any;
          return !!host?.shadowRoot?.querySelector('svg');
        });
        if (ok) break;
        await sleep(50);
      }
      const q = await screenPoint(page, 120, 260, 'popup1');
      await page.mouse.click(q.x, q.y);
      await page.waitForFunction(() => !document.querySelector('#popups .viz-popup'), null, { timeout: 5000 });

      // окно без верхней панели: панели нет, закрывает кнопка внутри окна
      const p3 = await screenPoint(page, 220, 50);
      await page.mouse.click(p3.x, p3.y);
      await page.waitForSelector('#popups .viz-popup[data-popup="popup2"]', { timeout: 5000 });
      assert.equal(await page.locator('#popups .viz-popup[data-popup="popup2"] .viz-popup-bar').count(), 0, 'верхняя панель отключена в атрибутах окна');
      await page.locator('#popups').getByText('Закрыть без панели', { exact: true }).click();
      await page.waitForFunction(() => !document.querySelector('#popups .viz-popup'), null, { timeout: 5000 });
    } finally { await ctx.close(); }
  });

  it('невидимая кнопка внутри типа faceplate: событие интерфейса открывает всплывающее окно', async () => {
    const ctx = await browser.newContext();
    try {
      const page = await ctx.newPage();
      await page.goto(`${rt.api.url}/operator`);
      await page.waitForSelector('#app:not([hidden])', { timeout: 10000 });
      await page.waitForFunction(() => [...document.querySelectorAll('#screenList option')].some((o) => (o as HTMLOptionElement).value === 'hotfp'), undefined, { timeout: 10000 });
      await page.selectOption('#screenList', 'hotfp');
      await page.click('#openBtn');
      await page.waitForSelector('#canvas scada-screen');
      await sleep(200);
      // экземпляр HotFp стоит в (20, 20) размером 60×60: клик по невидимой кнопке внутри типа
      const p1 = await screenPoint(page, 50, 50);
      await page.mouse.click(p1.x, p1.y);
      await page.waitForSelector('#popups .viz-popup[data-popup="popup1"]', { timeout: 5000 });
      await page.locator('#popups').getByText('Закрыть окно', { exact: true }).click();
      await page.waitForFunction(() => !document.querySelector('#popups .viz-popup'), null, { timeout: 5000 });
    } finally { await ctx.close(); }
  });

  it('действие «Открыть окно» открывает экран и снимает открытые всплывающие окна', async () => {
    const ctx = await browser.newContext();
    try {
      const page = await ctx.newPage();
      await page.goto(`${rt.api.url}/operator`);
      await page.waitForSelector('#app:not([hidden])', { timeout: 10000 });
      await page.waitForFunction(() => [...document.querySelectorAll('#screenList option')].some((o) => (o as HTMLOptionElement).value === 'popups'), undefined, { timeout: 10000 });
      await page.selectOption('#screenList', 'popups');
      await page.click('#openBtn');
      await page.waitForSelector('#canvas scada-screen');
      const p1 = await screenPoint(page, 80, 50);
      await page.mouse.click(p1.x, p1.y);
      await page.waitForSelector('#popups .viz-popup[data-popup="popup1"]', { timeout: 5000 });
      // кнопка экрана вне окна: экран меняется, всплывающее окно закрывается
      const pb = await screenPoint(page, 110, 115);
      await page.mouse.click(pb.x, pb.y);
      await page.waitForFunction(() => (document.querySelector('#screenTitle')?.textContent ?? '').includes('Второй'), null, { timeout: 8000 });
      assert.equal(await page.locator('#popups .viz-popup').count(), 0, 'при смене экрана всплывающие окна закрыты');
    } finally { await ctx.close(); }
  });
});

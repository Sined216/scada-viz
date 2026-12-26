// Горячие клавиши и типовые операции редактора экрана: копировать, вырезать, вставить, дублировать,
// удалить, отменить/повторить, выделить всё, сдвиг стрелками; те же действия — в меню правой кнопки.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import type { Browser } from 'playwright';
import { createProject, launch, notesModule, openPage, repoRoot, simModule, startStation, type Station } from './harness.js';

const vizModule = repoRoot;
const vizOption = `viz ${(JSON.parse(readFileSync(join(repoRoot, 'manifest.json'), 'utf8')) as { version: string }).version}`;
const P = 'Виз-ОП01';

describe('горячие клавиши и копирование/вставка в редакторе экрана', { concurrency: false }, () => {
  let st: Station, browser: Browser;
  before(async () => { st = await startStation(undefined, { modules: { devModules: [notesModule, simModule, vizModule], heartbeatMs: 200 } }); browser = await launch(); });
  after(async () => { await browser?.close(); await st.stop(); });

  it('Ctrl+C/X/V/D, Delete, Ctrl+Z/Y, Ctrl+A, стрелки и меню правой кнопки', async () => {
    await st.eng.closeProject();
    const { page, ctx } = await openPage(browser, st);
    await createProject(page, P);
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
    await page.click('.pane:not(.hidden) .viz-toolbar button:has-text("Создать")');
    await page.waitForSelector('.tab[data-tab="viz:screen:main"]', { timeout: 8000 });
    await page.waitForSelector('#lib-panel-body .viz-tool:has-text("Прямоугольник")', { timeout: 8000 });

    const objs = (): any[] => {
      try { return (JSON.parse(st.draft(P, 'modules/viz/screens/main.json') ?? '{}') as any).objects ?? []; } catch { return []; }
    };
    const until = async (what: string, ok: () => boolean, ms = 5000): Promise<void> => {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) { if (ok()) return; await page.waitForTimeout(100); }
      assert.fail(`не дождались: ${what} (объектов: ${objs().length}, ${JSON.stringify(objs().map((o) => [o.name, o.x, o.y]))})`);
    };
    /** Точка страницы по координатам модели (холст редактора масштабируется под вкладку). */
    const at = async (mx: number, my: number): Promise<{ x: number; y: number }> => page.evaluate(([x, y]) => {
      const el = document.querySelector('.pane:not(.hidden) .viz-overlay') as SVGSVGElement;
      const pt = el.createSVGPoint();
      pt.x = x as number; pt.y = y as number;
      const q = pt.matrixTransform(el.getScreenCTM() as DOMMatrix);
      return { x: q.x, y: q.y };
    }, [mx, my]);
    const ctxMenu = (kind: 'object' | 'canvas') => page.locator(`.viz-ctx[data-menu="${kind}"]`);
    // привязка к сетке 20 px включена по умолчанию: вставка и сдвиг прижимаются к узлам сетки
    const snap = (v: number): number => Math.round(v / 20) * 20;

    // объект из тулбокса добавлен и выделен
    await page.click('#lib-panel-body .viz-tool:has-text("Прямоугольник")');
    await until('объект на экране', () => objs().length === 1);
    assert.deepEqual([objs()[0].name, objs()[0].x, objs()[0].y], ['rect1', 40, 40], 'исходный объект');

    // Ctrl+C, Ctrl+V — копия со сдвигом 20 px и свободным именем
    await page.keyboard.press('Control+c');
    await page.keyboard.press('Control+v');
    await until('вставка', () => objs().length === 2);
    assert.equal(objs()[1].name, 'rect12', 'копии дано свободное имя');
    assert.deepEqual([objs()[1].x, objs()[1].y], [60, 60], 'вставка со сдвигом 20 px');
    assert.equal(objs()[1].type, 'base:rect', 'тип скопирован');

    // повторная вставка — ещё +20 px
    await page.keyboard.press('Control+v');
    await until('вторая вставка', () => objs().length === 3);
    assert.deepEqual([objs()[2].name, objs()[2].x, objs()[2].y], ['rect13', 80, 80], 'следующая вставка — ещё +20 px');

    // Ctrl+D — дубликат выделенного со сдвигом 20 px
    await page.keyboard.press('Control+d');
    await until('дубликат', () => objs().length === 4);
    assert.deepEqual([objs()[3].x, objs()[3].y], [100, 100], 'дубликат со сдвигом 20 px');

    // Delete — удалить выделенное (последний дубликат)
    await page.keyboard.press('Delete');
    await until('удаление выделенного', () => objs().length === 3);
    // Ctrl+Z — отменить, Ctrl+Y — повторить
    await page.keyboard.press('Control+z');
    await until('отмена удаления', () => objs().length === 4);
    await page.keyboard.press('Control+y');
    await until('повтор удаления', () => objs().length === 3);

    // Ctrl+A — выделить все видимые слои: Delete удаляет всё, отмена возвращает
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Delete');
    await until('удалено всё', () => objs().length === 0);
    await page.keyboard.press('Control+z');
    await until('отмена удаления всего', () => objs().length === 3);

    // стрелки — сдвиг на 1 px, с Shift — на 10 px
    const p1 = await at(45, 45);
    await page.mouse.click(p1.x, p1.y);
    await page.waitForTimeout(150);
    const x0 = objs()[0].x, y0 = objs()[0].y;
    await page.keyboard.press('ArrowRight');
    await until('сдвиг на 1 px', () => objs()[0].x === x0 + 1 && objs()[0].y === y0);
    await page.keyboard.press('Shift+ArrowDown');
    await until('сдвиг на 10 px', () => objs()[0].x === x0 + 1 && objs()[0].y === y0 + 10);

    // Esc снимает выделение: Delete больше ничего не удаляет
    await page.keyboard.press('Escape');
    await page.keyboard.press('Delete');
    await page.waitForTimeout(200);
    assert.equal(objs().length, 3, 'после Esc выделения нет — Delete ничего не удаляет');

    // Ctrl+X — вырезать: объект ушёл с экрана, Ctrl+V возвращает его с прежним именем
    const p1b = await at(45, 60); // rect1 сдвинут вниз на 10 px
    await page.mouse.click(p1b.x, p1b.y);
    await page.waitForTimeout(150);
    await page.keyboard.press('Control+x');
    await until('вырезано', () => objs().length === 2);
    await page.keyboard.press('Control+v');
    await until('вставлено после вырезания', () => objs().length === 3);
    const back = objs().find((o) => o.name === 'rect1');
    assert.ok(back, 'объект вернулся с прежним именем');
    assert.deepEqual([back.x, back.y], [snap(x0 + 21), snap(y0 + 30)], 'вставка вырезанного — со сдвигом 20 px от места вырезания (с привязкой к сетке)');

    // меню правой кнопки по объекту: копировать / вырезать / вставить / дублировать / удалить
    const p2 = await at(x0 + 24, y0 + 50);
    await page.mouse.click(p2.x, p2.y, { button: 'right' });
    await page.waitForSelector('.viz-ctx[data-menu="object"]', { timeout: 5000 });
    const items = (await ctxMenu('object').locator('.viz-ctx-item').allInnerTexts()).map((t) => t.trim());
    for (const need of ['Копировать', 'Вырезать', 'Вставить', 'Дублировать', 'Удалить']) {
      assert.ok(items.includes(need), `пункт «${need}» в меню объекта: ${items.join(', ')}`);
    }
    await ctxMenu('object').locator('.viz-ctx-item:has-text("Копировать")').click();
    await page.waitForSelector('.viz-ctx[data-menu="object"]', { state: 'detached', timeout: 5000 });
    assert.equal(objs().length, 3, 'копирование из меню не меняет экран');

    // меню правой кнопки по пустому месту: вставка в точку курсора и выделение всего
    const empty = await at(1200, 100); // вдали от вставленного позже объекта (1000,600, 100×60)
    await page.mouse.click(empty.x, empty.y, { button: 'right' });
    await page.waitForSelector('.viz-ctx[data-menu="canvas"]', { timeout: 5000 });
    const canvasItems = (await ctxMenu('canvas').locator('.viz-ctx-item').allInnerTexts()).map((t) => t.trim());
    assert.deepEqual(canvasItems, ['Вставить сюда', 'Выделить всё'], 'пункты меню холста');
    await ctxMenu('canvas').locator('.viz-ctx-item:has-text("Вставить сюда")').click();
    await until('вставка в точку курсора', () => objs().length === 4);
    const atCursor = objs()[3];
    assert.deepEqual([atCursor.x, atCursor.y], [1180, 100], 'левый верхний угол вставленного — в точке курсора (1200 ограничено экраном: 1280 − 100)');
    assert.equal(atCursor.name, 'rect14', 'имя вставленного свободно');

    // поле ввода не перехватывается горячими клавишами: Ctrl+A и Delete работают с текстом поля
    await page.click('#props .pnav .pn:text-is("Общие")');
    const nameInput = page.locator('#props-body label.viz-row:has(> span:text-is("Имя")) input');
    await nameInput.waitFor({ timeout: 5000 });
    await nameInput.click();
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Delete');
    await page.waitForTimeout(200);
    assert.equal(objs().length, 4, 'в поле «Имя» клавиши относятся к тексту, а не к объектам');

    // «Выделить всё» из меню холста и удаление
    await page.mouse.click(empty.x, empty.y, { button: 'right' });
    await page.waitForSelector('.viz-ctx[data-menu="canvas"]', { timeout: 5000 });
    await ctxMenu('canvas').locator('.viz-ctx-item:has-text("Выделить всё")').click();
    await page.keyboard.press('Delete');
    await until('выделено и удалено всё', () => objs().length === 0);

    // русская раскладка: клавиши определяются по физической клавише (e.code), а не по e.key
    await page.evaluate(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'м', code: 'KeyV', ctrlKey: true, bubbles: true, cancelable: true }));
    });
    await until('вставка в русской раскладке', () => objs().length === 1);
    await ctx.close();
  });

  it('горячие клавиши работают в редакторе типа faceplate', async () => {
    const P2 = 'Виз-Тип01';
    await st.eng.closeProject();
    const { page, ctx } = await openPage(browser, st);
    await createProject(page, P2);
    await page.dblclick('[data-node="core:project"]');
    await page.waitForSelector('.pane:not(.hidden) #mod-grid', { timeout: 10000 });
    await page.click('.pane:not(.hidden) [data-cmd=addModule]');
    await page.waitForSelector('#dialog [data-field=mod]', { timeout: 5000 });
    await page.selectOption('#dialog [data-field=mod]', vizOption);
    await page.click('#dialog [data-btn=ok]');
    await page.waitForSelector('[data-node="viz:screens"]', { timeout: 20000 });
    if (!(await page.locator('#lib-tree').count())) await page.click('#libstrip .lstab:last-child');
    await page.waitForSelector('#libpnl [data-act="create-faceplate"]', { timeout: 8000 });
    await page.click('#libpnl [data-act="create-faceplate"]');
    await page.waitForSelector('#dialog [data-field=name]', { timeout: 5000 });
    await page.fill('#dialog [data-field=name]', 'FPKeys');
    await page.click('#dialog [data-btn=ok]');
    await page.waitForSelector('.tab[data-tab="viz:faceplate:FPKeys"]', { timeout: 8000 });
    await page.waitForSelector('#lib-panel-body .viz-tool:has-text("Прямоугольник")', { timeout: 8000 });

    const fpObjs = (): any[] => {
      try { return ((JSON.parse(st.draft(P2, 'library/faceplate/FPKeys.json') ?? '{}') as any).payload?.objects) ?? []; } catch { return []; }
    };
    const until = async (what: string, ok: () => boolean, ms = 5000): Promise<void> => {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) { if (ok()) return; await page.waitForTimeout(100); }
      assert.fail(`не дождались: ${what} (объектов: ${fpObjs().length}, ${JSON.stringify(fpObjs().map((o) => [o.name, o.x, o.y]))})`);
    };

    await page.click('#lib-panel-body .viz-tool:has-text("Прямоугольник")');
    await until('объект в типе', () => fpObjs().length === 1);
    await page.keyboard.press('Control+d');
    await until('дубликат в типе', () => fpObjs().length === 2);
    assert.deepEqual([fpObjs()[1].x, fpObjs()[1].y], [60, 60], 'дубликат со сдвигом 20 px');
    const x0 = fpObjs()[1].x;
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await until('сдвиг стрелками в типе', () => fpObjs()[1].x === x0 + 2);
    // правка свойства после серии сдвигов — отдельная запись отмены (не теряется за меткой серии)
    await page.click('#props .pnav .pn:text-is("Общие")');
    const fpName = page.locator('#props-body label.viz-row:has(> span:text-is("Имя")) input');
    await fpName.waitFor({ timeout: 5000 });
    await fpName.fill('FPrect');
    await fpName.evaluate((el) => (el as HTMLElement).blur());
    await until('имя объекта в типе', () => fpObjs()[1].name === 'FPrect');
    await page.keyboard.press('Control+z');
    await until('отмена правки имени', () => fpObjs().length === 2 && fpObjs()[1].name !== 'FPrect' && fpObjs()[1].x === x0 + 2);
    // серия сдвигов отменяется одной записью: объект возвращается на 60, а не на 61
    await page.keyboard.press('Control+z');
    await until('отмена серии сдвигов в типе', () => fpObjs().length === 2 && fpObjs()[1].x === x0);
    await page.keyboard.press('Control+z');
    await until('отмена дублирования в типе', () => fpObjs().length === 1);
    await ctx.close();
  });
});

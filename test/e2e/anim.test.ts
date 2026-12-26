// Вкладка «Анимации» редактора: две подвкладки по одному экземпляру — «Видимость» (dynamics.visible)
// и «Анимация» внешнего вида (animation): один тег, диапазоны «от–до» с несколькими свойствами и мерцанием.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import type { Browser } from 'playwright';
import { createProject, launch, notesModule, openPage, repoRoot, simModule, startStation, type Station } from './harness.js';

const vizModule = repoRoot;
const vizOption = `viz ${(JSON.parse(readFileSync(join(repoRoot, 'manifest.json'), 'utf8')) as { version: string }).version}`;
const P = 'Виз-A001';

describe('анимации объекта в редакторе', { concurrency: false }, () => {
  let st: Station, browser: Browser;
  before(async () => { st = await startStation(undefined, { modules: { devModules: [notesModule, simModule, vizModule], heartbeatMs: 200 } }); browser = await launch(); });
  after(async () => { await browser?.close(); await st.stop(); });

  it('«Видимость» и «Анимация» отдельно: диапазоны видимости, диапазоны внешнего вида с цветом и мерцанием', async () => {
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
    await page.click('#lib-panel-body .viz-tool:has-text("Прямоугольник")');
    await page.waitForSelector('#props .pnav .pn:has-text("Положение")', { timeout: 5000 });

    const draft = (): any => {
      try { return (JSON.parse(st.draft(P, 'modules/viz/screens/main.json') ?? '{}') as any).objects?.[0] ?? {}; } catch { return {}; }
    };
    const animation = (): any => draft().animation;
    const visible = (): any => draft().dynamics?.visible;
    const until = async (what: string, ok: () => boolean, ms = 5000): Promise<void> => {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) { if (ok()) return; await page.waitForTimeout(100); }
      assert.fail(`не дождались: ${what} (animation: ${JSON.stringify(animation())}, dynamics: ${JSON.stringify(draft().dynamics)})`);
    };
    const section = (title: string) => page.locator(`#props .pnav .pn:text-is("${title}")`);
    const row = (title: string) => page.locator(`#props-body label.viz-row:has(> span:text-is("${title}"))`);
    const field = (title: string) => row(title).locator('input');
    const kind = (title: string) => row(title).locator('select');
    // диапазоны — таблица: строки диапазонов и «Иначе», столбцы — свойства и «Мерцание»
    const tbl = '#props-body table.viz-anim-table';
    let colCache: string[] = [];
    const heads = async (): Promise<string[]> => {
      colCache = (await page.locator(`${tbl} thead th`).allInnerTexts()).map((t) => t.trim());
      return colCache;
    };
    const cell = (rowIdx: number, title: string) => {
      const i = colCache.indexOf(title);
      assert.ok(i >= 0, `нет столбца «${title}»: ${colCache.join(', ')}`);
      return page.locator(`${tbl} tbody tr`).nth(rowIdx).locator('td').nth(i);
    };
    const setNum = async (rowIdx: number, title: string, value: string): Promise<void> => {
      const inp = cell(rowIdx, title).locator('input').first();
      await inp.fill(value);
      await inp.blur();
    };

    // слева ровно две подвкладки: «Видимость» и «Анимация», по одному экземпляру
    await page.click('#props-tabs [data-ptab=anim]');
    await page.waitForSelector('#props .pnav .pn:text-is("Видимость")', { timeout: 5000 });
    const nav = await page.locator('#props .pnav .pn').allInnerTexts();
    assert.deepEqual(nav.map((t) => t.trim()), ['Видимость', 'Анимация'], 'подвкладки «Анимации»');

    // «Видимость»: диапазоны значений скрывают объект
    await section('Видимость').click();
    await page.waitForSelector('#props-body label.viz-row:has(> span:text-is("Видимость")) select', { timeout: 5000 });
    await kind('Видимость').selectOption('ranges');
    await until('вид видимости ranges', () => visible()?.kind === 'ranges');
    await field('Тег').fill('Level');
    assert.deepEqual(await heads(), ['От', 'До', 'Видимо', ''], 'шапка таблицы видимости');
    await setNum(0, 'От', '10');
    await setNum(0, 'До', '45');
    await cell(0, 'Видимо').locator('input[type=checkbox]').check();
    await until('видимость в диапазоне', () => visible().ranges[0].set === true);
    await row('Иначе').locator('input[type=checkbox]').check();
    await page.click('#props-body .viz-add-action');
    await until('второй диапазон видимости', () => visible()?.ranges?.length === 2);
    assert.deepEqual(visible(), {
      kind: 'ranges', source: 'Level',
      ranges: [{ from: 10, to: 45, set: true }, { from: 46, to: 145, set: false }],
      default: true,
    }, 'видимость по диапазонам');

    // видимость по значению тега и снятие
    await kind('Видимость').selectOption('tag');
    await until('вид видимости tag', () => visible()?.kind === 'tag');
    await field('Тег').fill('Run');
    await until('видимость по тегу', () => visible()?.source === 'Run');
    assert.deepEqual(visible(), { kind: 'tag', source: 'Run' }, 'видимость по значению тега');
    await kind('Видимость').selectOption('');
    await until('снятие видимости', () => visible() === undefined);
    assert.equal(draft().dynamics, undefined, 'без видимости и анимаций свойств поле dynamics удалено');

    // «Анимация»: один тег, диапазоны «от–до», в строке цвет фона и мерцание
    await section('Анимация').click();
    await page.waitForSelector('#props-body label.viz-row:has(> span:text-is("Анимация")) select', { timeout: 5000 });
    await kind('Анимация').selectOption('ranges');
    await until('вид анимации ranges', () => animation()?.kind === 'ranges');
    await field('Тег').fill('Level');
    const hs = await heads();
    assert.equal(hs[0], 'Диапазон', 'первый столбец — диапазон «от–до»');
    assert.ok(hs.includes('Фон'), `столбец «Фон»: ${hs.join(', ')}`);
    assert.equal(hs[hs.length - 2], 'Мерцание', 'столбец мерцания');
    assert.equal(hs[hs.length - 1], '', 'столбец удаления строки');
    // первое поле строки — «от», второе — «до»
    await page.locator(`${tbl} tbody tr`).nth(0).locator('td').first().locator('input').nth(1).fill('49');
    await page.locator(`${tbl} tbody tr`).nth(0).locator('td').first().locator('input').nth(1).blur();
    await until('верхняя граница первой строки', () => animation().rows[0].to === 49);
    await cell(0, 'Фон').locator('input[type=checkbox]').check();
    await until('фон первой строки', () => animation().rows[0].set?.fill !== undefined);
    await cell(0, 'Фон').locator('.viz-cval').fill('#2ecc71');
    await cell(0, 'Фон').locator('.viz-cval').blur();
    await cell(0, 'Мерцание').locator('input[type=checkbox]').check();
    await until('цвет и мерцание первой строки', () => animation().rows[0].set?.fill === '#2ecc71' && animation().rows[0].flash === true);
    await page.click('#props-body .viz-add-action');
    await until('второй диапазон анимации', () => animation()?.rows?.length === 2);
    await cell(1, 'Фон').locator('input[type=checkbox]').check();
    await until('фон второй строки', () => animation().rows[1].set?.fill !== undefined);
    await cell(1, 'Фон').locator('.viz-cval').fill('#e74c3c');
    await cell(1, 'Фон').locator('.viz-cval').blur();
    await until('цвет второй строки', () => animation().rows[1].set?.fill === '#e74c3c');
    // «Иначе» — третья строка таблицы (после двух диапазонов)
    await cell(2, 'Фон').locator('input[type=checkbox]').check();
    await until('фон ветки иначе', () => animation().otherwise?.set?.fill !== undefined);
    await cell(2, 'Фон').locator('.viz-cval').fill('#333333');
    await cell(2, 'Фон').locator('.viz-cval').blur();
    await until('цвет ветки иначе', () => animation().otherwise?.set?.fill === '#333333');
    assert.deepEqual(animation(), {
      kind: 'ranges', source: 'Level',
      rows: [
        { from: 0, to: 49, set: { fill: '#2ecc71' }, flash: true },
        { from: 50, to: 149, set: { fill: '#e74c3c' }, flash: false },
      ],
      otherwise: { set: { fill: '#333333' } },
    }, 'анимация внешнего вида по диапазонам');

    // анимация по значению тега: одно свойство получает значение тега
    await kind('Анимация').selectOption('tag');
    await until('вид анимации tag', () => animation()?.kind === 'tag');
    await field('Тег').fill('Level');
    await row('Свойство').locator('select').selectOption('fill');
    await until('приёмник значения тега', () => animation()?.source === 'Level' && animation()?.target === 'fill');
    assert.deepEqual(animation(), { kind: 'tag', source: 'Level', target: 'fill' }, 'анимация по значению тега');

    // анимация по выражению: свойство и выражение
    await kind('Анимация').selectOption('expression');
    await until('вид анимации expression', () => animation()?.kind === 'expression');
    await page.click('#props-body .viz-add-action');
    await until('выражение свойства', () => animation()?.expressions?.length === 1);
    await field('Выражение').fill('{Level} > 50 ? "#e74c3c" : "#2ecc71"');
    await until('текст выражения', () => animation().expressions[0].source === '{Level} > 50 ? "#e74c3c" : "#2ecc71"');
    assert.deepEqual(animation(), {
      kind: 'expression', source: '',
      expressions: [{ prop: 'fill', source: '{Level} > 50 ? "#e74c3c" : "#2ecc71"' }],
    }, 'анимация внешнего вида по выражению');

    // снятие анимации
    await kind('Анимация').selectOption('');
    await until('снятие анимации', () => animation() === undefined);
    assert.equal(animation(), undefined, 'анимация внешнего вида снята');
    await ctx.close();
  });
});

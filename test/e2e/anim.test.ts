// Подвкладка «Анимации» редактора: свойства объекта с динамикой (dynamics) — вид, тег, диапазоны значений, выражение.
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

  it('«Анимации»: выражение для фона, диапазоны значений для видимости, снятие анимации', async () => {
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
    const anim = (): any => draft().dynamics ?? {};
    const until = async (what: string, ok: () => boolean, ms = 5000): Promise<void> => {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) { if (ok()) return; await page.waitForTimeout(100); }
      assert.fail(`не дождались: ${what} (dynamics: ${JSON.stringify(anim())})`);
    };
    const section = (title: string) => page.locator(`#props .pnav .pn:text-is("${title}")`);
    const field = (title: string) => page.locator(`#props-body label.viz-row:has(> span:text-is("${title}")) input`);
    const kind = () => page.locator('#props-body label.viz-row:has(> span:text-is("Анимация")) select');

    // слева — анимируемые свойства объекта: «Видимость» и свойства типа («Фон», «Цвет», …)
    await page.click('#props-tabs [data-ptab=anim]');
    await page.waitForSelector('#props .pnav .pn:text-is("Видимость")', { timeout: 5000 });
    const nav = await page.locator('#props .pnav .pn').allInnerTexts();
    assert.ok(nav.includes('Видимость') && nav.includes('Фон'), `разделы «Анимации»: ${nav.join(', ')}`);

    // фон по выражению
    await section('Фон').click();
    await page.waitForSelector('#props-body label.viz-row:has(> span:text-is("Анимация")) select', { timeout: 5000 });
    await kind().selectOption('expression');
    await page.waitForSelector('#props-body label.viz-row:has(> span:text-is("Выражение")) input', { timeout: 5000 });
    await field('Выражение').fill('{LevelHigh} ? "#e74c3c" : "#2ecc71"');
    await until('выражение в dynamics.fill', () => anim().fill?.source === '{LevelHigh} ? "#e74c3c" : "#2ecc71"');
    assert.deepEqual(anim().fill, { kind: 'expression', source: '{LevelHigh} ? "#e74c3c" : "#2ecc71"' }, 'выражение записано в dynamics.fill');

    // видимость по диапазонам значений
    await section('Видимость').click();
    await page.waitForSelector('#props-body label.viz-row:has(> span:text-is("Анимация")) select', { timeout: 5000 });
    await kind().selectOption('ranges');
    await page.waitForSelector('#props-body label.viz-row:has(> span:text-is("Тег")) input', { timeout: 5000 });
    await field('Тег').fill('Level');
    await field('Если тег равен').check();
    await field('Свойство').check();
    await until('диапазоны в dynamics.visible', () => anim().visible?.ranges?.[0]?.set === true && anim().visible?.ranges?.[0]?.value === true);
    assert.deepEqual(anim().visible, { kind: 'ranges', source: 'Level', ranges: [{ value: true, set: true }], default: false }, 'диапазоны видимости: true → true, иначе false');

    // второе значение и «иначе» для фона-числа не нужны; проверяем добавление значения
    await page.click('#props-body .viz-add-action');
    await until('второе значение диапазонов', () => anim().visible?.ranges?.length === 2);
    assert.equal(anim().visible.ranges.length, 2, 'добавлено второе значение диапазонов');

    // снятие анимации: «Нет» убирает свойство из dynamics, остальные анимации остаются
    await kind().selectOption('');
    await until('снятие анимации видимости', () => anim().visible === undefined);
    assert.equal(anim().visible, undefined, 'анимация видимости снята');
    assert.deepEqual(anim().fill, { kind: 'expression', source: '{LevelHigh} ? "#e74c3c" : "#2ecc71"' }, 'анимация фона сохранена');

    // анимация по значению тега
    await kind().selectOption('tag');
    await page.waitForSelector('#props-body label.viz-row:has(> span:text-is("Тег")) input', { timeout: 5000 });
    await field('Тег').fill('Run');
    await until('видимость по тегу', () => anim().visible?.source === 'Run');
    assert.deepEqual(anim().visible, { kind: 'tag', source: 'Run' }, 'видимость по значению тега');
    await ctx.close();
  });
});

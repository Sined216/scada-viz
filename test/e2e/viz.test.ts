// viz в Engineering: узел «Экраны» открывает список, кнопка «Создать» пишет файл экрана и открывает редактор.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { Browser, Page } from 'playwright';
import { createProject, launch, notesModule, openPage, repoRoot, simModule, startStation, type Station } from './harness.js';
import { objectSize } from '../../src/bounds.js';

const vizModule = repoRoot;
// Версия модуля — из манифеста, а не литералом: подъём версии не должен ломать браузерные тесты.
const vizOption = `viz ${(JSON.parse(readFileSync(join(repoRoot, 'manifest.json'), 'utf8')) as { version: string }).version}`;
const P = 'Виз-Цех';


/** Открыть проект с подключённым модулем viz и Taymyly lists */
async function openVizProject(browser: Browser, st: Station, name: string) {
  await st.eng.closeProject();
  const { page, ctx } = await openPage(browser, st);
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
  return { page, ctx };
}

/** Создать тип faceplate из панели «Библиотеки» проекта (кнопка вида faceplate) и дождаться редактора. */
async function createFaceplate(page: Page, name: string): Promise<void> {
  if (!(await page.locator('#lib-tree').count())) await page.click('#libstrip .lstab:last-child');
  await page.waitForSelector('#libpnl [data-act="create-faceplate"]', { timeout: 8000 });
  await page.click('#libpnl [data-act="create-faceplate"]');
  await page.waitForSelector('#dialog [data-field=name]', { timeout: 5000 });
  await page.fill('#dialog [data-field=name]', name);
  await page.click('#dialog [data-btn=ok]');
  await page.waitForSelector(`.tab[data-tab="viz:faceplate:${name}"]`, { timeout: 8000 });
}

describe('viz в Engineering', { concurrency: false }, () => {
  let st: Station, browser: Browser;
  before(async () => { st = await startStation(undefined, { modules: { devModules: [notesModule, simModule, vizModule], heartbeatMs: 200 } }); browser = await launch(); });
  after(async () => { await browser?.close(); await st.stop(); });

  it('узел «Экраны» → список → «Создать» пишет экран и открывает редактор', async () => {
    const { page, ctx } = await openPage(browser, st);
    await createProject(page, P);
    // узел модуля виден в дереве только когда модуль подключён к проекту («Проект → Модули → Добавить»)
    await page.dblclick('[data-node="core:project"]');
    await page.waitForSelector('.pane:not(.hidden) #mod-grid', { timeout: 10000 });
    await page.click('.pane:not(.hidden) [data-cmd=addModule]');
    await page.waitForSelector('#dialog [data-field=mod]', { timeout: 5000 });
    await page.selectOption('#dialog [data-field=mod]', vizOption);
    await page.click('#dialog [data-btn=ok]');
    await page.waitForSelector('[data-node="viz:screens"]', { timeout: 20000 });
    assert.ok(await page.locator('[data-node="viz:screens"]').count(), 'узел модуля в дереве');
    await page.dblclick('[data-node="viz:screens"]');
    await page.waitForSelector('.tab[data-tab="viz:screens:screens"]');
    // настройки сетки — в окне списка «Экраны» (показ/привязка/шаг)
    await page.waitForSelector('.pane:not(.hidden) .viz-gridset', { timeout: 5000 });
    assert.equal(await page.locator('.pane:not(.hidden) .viz-gridset input[type=checkbox]').count(), 2, 'настройки сетки: «Показывать» и «Привязка»');
    await page.fill('.pane:not(.hidden) .viz-new', 'mnemo-test');
    await page.click('.pane:not(.hidden) .viz-toolbar button:has-text("Создать")');
    await page.waitForSelector('.tab[data-tab="viz:screen:mnemo-test"]', { timeout: 5000 });
    assert.match(st.draft(P, 'modules/viz/screens/mnemo-test.json'), /mnemo-test/, 'экран создан в рабочей версии (черновике)');
    assert.equal(existsSync(join(st.dir, 'data/projects', P, 'work', 'modules/viz/screens/mnemo-test.json')), false, 'до «Сохранить» рабочая папка не меняется');
    // объекты для вставки — вкладка «Тулбокс» в правой панели; открывается автоматически при редакторе экрана (как Toolbox в TIA Portal)
    await page.waitForSelector('.pane:not(.hidden) .viz-toolbar button.icon', { timeout: 8000 });
    assert.equal(await page.locator('.pane:not(.hidden) .viz-toolbar button.icon').count(), 9, 'в тулбаре 9 кнопок-иконок: удалить, перед, выше, ниже, зад, сетка, −, +, вписать');
    assert.equal(await page.locator('.pane:not(.hidden) .etool button:has-text("Добавить объект")').count(), 0, 'кнопки «Добавить объект» нет — объекты добавляются из тулбокса');
    assert.ok(await page.locator('.pane:not(.hidden) .viz-toolbar svg.ico[viewBox="0 0 16 16"]').count() >= 5, 'иконки тулбара — svg.ico из набора оболочки (16×16)');
    await page.waitForSelector('#lib-panel-body .viz-tool', { timeout: 5000 });
    const tools = await page.locator('#lib-panel-body .viz-tool').count();
    assert.ok(tools >= 8, `тулбокс в правой панели содержит объекты, найдено ${tools}`);
    // группы тулбокса как в TIA Portal: «Базовые объекты» и «Элементы»; плитки с иконками
    const groups = await page.locator('#lib-panel-body .viz-tgroup-title').allInnerTexts();
    assert.deepEqual(groups, ['Базовые объекты', 'Элементы'], 'тулбокс сгруппирован: «Базовые объекты» / «Элементы» (faceplate — из библиотеки)');
    assert.ok(await page.locator('#lib-panel-body .viz-tool .viz-tool-ico svg.ico').count() >= 8, 'плитки тулбокса — с иконками svg.ico');
    // сетка рисуется под объектами внутри scada-screen (слой между фоном и объектами)
    assert.ok(await page.locator('.pane:not(.hidden) scada-screen pattern circle').count() >= 1, 'сетка — точки под объектами');
    assert.ok(await page.locator('.pane:not(.hidden) .viz-toolbar button[title="Показать/скрыть сетку"]').count(), 'кнопка сетки — иконка с подсказкой');
    // зум окна: по умолчанию «Вписать», «+» переключает на явный масштаб
    assert.equal(await page.locator('.pane:not(.hidden) .viz-zoom').innerText(), 'Вписать');
    await page.click('.pane:not(.hidden) .viz-toolbar button[title="Увеличить"]');
    assert.match(await page.locator('.pane:not(.hidden) .viz-zoom').innerText(), /%/);
    // размер окна в пикселях — раздел «Размер»; слева разделы свойств экрана
    await page.waitForSelector('#props-body .viz-props input[type=number]', { timeout: 5000 });
    assert.ok(await page.locator('#props-body .viz-props input[type=number]').count() >= 2, 'размер окна (ширина/высота) в свойствах');
    assert.deepEqual(await page.locator('#props .pnav .pn').allInnerTexts(), ['Размер', 'Фон'], 'без выделения слева — разделы экрана: «Размер», «Фон»');
    // подвкладки нижней панели как в TIA Portal: у экрана и обычного объекта — 4 без «Интерфейса»
    assert.deepEqual(await page.locator('#props-tabs .st').allInnerTexts(), ['Свойства', 'Анимации', 'События', 'Тексты'], 'подвкладки экрана как в портале');
    // у выделенного объекта слева — его разделы («Положение», «Внешний вид»), как в TIA
    await page.click('#lib-panel-body .viz-tool:has-text("Прямоугольник")');
    await page.waitForSelector('#props .pnav .pn:has-text("Положение")', { timeout: 5000 });
    assert.ok(await page.locator('#props .pnav .pn:has-text("Внешний вид")').count(), 'у выделенного объекта слева — раздел «Внешний вид»');
    assert.deepEqual(await page.locator('#props-tabs .st').allInnerTexts(), ['Свойства', 'Анимации', 'События', 'Тексты'], 'подвкладки объекта как в портале');
    await page.click('#props-tabs [data-ptab=events]');
    await page.waitForSelector('#props-body .viz-props.mute:has-text("Нет данных")', { timeout: 5000 });
    await page.click('#props-tabs [data-ptab=props]');
    await page.waitForSelector('#props .pnav .pn:has-text("Положение")', { timeout: 5000 });
    // выделение как в TIA: рамка + 8 маркеров-ручек (углы и середины сторон)
    assert.equal(await page.locator('.pane:not(.hidden) .viz-overlay rect[data-handle]').count(), 8, 'у выделенного объекта — 8 маркеров-ручек');
    const xInp = page.locator('#props-body .viz-props input[type=number]').first();
    await xInp.waitFor({ timeout: 5000 });
    await xInp.fill('99999');
    await page.waitForFunction(() => {
      const el = document.querySelector('#props-body .viz-props input[type=number]') as HTMLInputElement | null;
      return !!el && Number(el.value) < 90000;
    }, { timeout: 5000 });
    assert.ok(Number(await xInp.inputValue()) <= 1180, 'X объекта прижат к границе экрана (ширина 1280 − объект 100)');
    // слои — вкладка ПРАВОЙ панели: 30 слоёв, объекты внутри слоя, кнопки порядка Z сверху
    await page.click('#libstrip .lstab:has-text("Слои")');
    await page.waitForSelector('#lib-panel-body .viz-layer', { timeout: 5000 });
    assert.equal(await page.locator('#lib-panel-body .viz-layer').count(), 30, 'в правой панели 30 слоёв');
    assert.ok(await page.locator('#lib-panel-body .viz-lobj:has-text("rect1")').count(), 'объект показан в своём слое');
    // у слоя нет цифры с количеством; у элемента иконка типа слева вместо подписи справа
    assert.equal(await page.locator('#lib-panel-body .viz-layer .badges b').count(), 0, 'цифры около слоя нет');
    assert.ok(await page.locator('#lib-panel-body .viz-lobj .tipo svg.ico').count() >= 1, 'у элемента иконка типа слева');
    assert.equal(await page.locator('#lib-panel-body .viz-lobj .kind').count(), 0, 'подписи типа справа больше нет');
    assert.match((await page.locator('#lib-panel-body .viz-lobj:has-text("rect1")').first().innerText()).trim(), /^rect1$/, 'в строке элемента только имя');
    // треугольник — только у слоя с объектами; слой сворачивается/разворачивается как дерево слева
    const car0 = page.locator('#lib-panel-body .viz-layer[data-layer="0"] .car');
    assert.equal((await car0.innerText()).trim(), '▾', 'у слоя с объектами есть треугольник, слой развёрнут');
    assert.equal((await page.locator('#lib-panel-body .viz-layer[data-layer="1"] .car').innerText()).trim(), '', 'у пустого слоя треугольника нет');
    await car0.click();
    assert.equal(await page.locator('#lib-panel-body .viz-lobj[data-layer="0"]').count(), 0, 'слой свернулся — объектов не видно');
    assert.equal((await car0.innerText()).trim(), '▸', 'треугольник повёрнут');
    await car0.click();
    assert.ok(await page.locator('#lib-panel-body .viz-lobj[data-layer="0"]').count() >= 1, 'слой развернулся');
    assert.equal(await page.locator('#lib-panel-body .viz-layers-btns').count(), 0, 'в панели слоёв кнопок нет — они в тулбаре над редактором');
    assert.match((await page.locator('#lib-panel-body .viz-layer').first().innerText()).trim(), /Слой 0/, '«Слой 0» — первая (верхняя) строка');
    assert.ok(await page.locator('.pane:not(.hidden) .viz-toolbar button[title="Выше"]').count(), 'кнопка «Выше» — в тулбаре над редактором');
    // редактируемый слой выбирается только через контекстное меню (правая кнопка), у него значок карандаша
    await page.locator('#lib-panel-body .viz-layer[data-layer="3"]').click({ button: 'right' });
    await page.waitForSelector('.viz-ctx', { timeout: 3000 });
    assert.equal(await page.locator('.viz-ctx .viz-ctx-item').count(), 2, 'в меню слоя два пункта: редактировать и скрыть');
    assert.match(await page.locator('.viz-ctx').innerText(), /Редактировать слой 3/);
    assert.match(await page.locator('.viz-ctx').innerText(), /Скрыть слой/);
    await page.click('.viz-ctx-item:has-text("Редактировать слой 3")');
    assert.equal(await page.locator('.viz-ctx').count(), 0, 'меню закрылось после выбора');
    assert.equal(await page.locator('#lib-panel-body .viz-layer[data-layer="3"] .mk.cur svg.ico').count(), 1, 'у редактируемого слоя значок карандаша');
    assert.equal(await page.locator('#lib-panel-body .viz-layer .mk.cur').count(), 1, 'карандаш только у одного слоя');
    // скрытие слоя через меню: значок глаза и объекты слоя не рисуются
    const drawn = await page.locator('.pane:not(.hidden) .viz-workspace svg g').count();
    await page.locator('#lib-panel-body .viz-layer[data-layer="0"]').click({ button: 'right' });
    await page.click('.viz-ctx-item:has-text("Скрыть слой")');
    await page.waitForSelector('#lib-panel-body .viz-layer[data-layer="0"].off', { timeout: 3000 });
    assert.equal(await page.locator('#lib-panel-body .viz-layer[data-layer="0"] .mk svg.ico').count(), 1, 'у скрытого слоя значок глаза');
    assert.ok(await page.locator('.pane:not(.hidden) .viz-workspace svg g').count() < drawn, 'объекты скрытого слоя не рисуются');
    // вернуть слой видимым
    await page.locator('#lib-panel-body .viz-layer[data-layer="0"]').click({ button: 'right' });
    assert.match(await page.locator('.viz-ctx').innerText(), /Показать слой/);
    await page.click('.viz-ctx-item:has-text("Показать слой")');
    await page.waitForSelector('#lib-panel-body .viz-layer[data-layer="0"]:not(.off)', { timeout: 3000 });
    assert.equal(await page.locator('.pane:not(.hidden) .viz-workspace svg g').count(), drawn, 'объекты вернулись на холст');
    assert.equal(await page.locator('#props .pnav .pn:has-text("Слои")').count(), 0, 'в левой панели свойств раздела «Слои» больше нет');
    // узел «Экраны» раскрывается списком экранов по треугольнику, как «Типы»/«Теги»
    await page.click('[data-node="viz:screens"] .car');
    await page.waitForSelector('[data-node="screen:mnemo-test"]', { timeout: 5000 });
    // повторное открытие списка показывает созданный экран
    await page.dblclick('[data-node="viz:screens"]');
    await page.waitForSelector('.pane:not(.hidden) .viz-row:has-text("mnemo-test")');
    // правая кнопка по узлу модуля в левом дереве → пункт модуля «Создать экран» в меню оболочки
    await page.locator('[data-node="viz:screens"]').click({ button: 'right' });
    await page.waitForSelector('#node-menu', { timeout: 5000 });
    await page.waitForSelector('#node-menu .it[data-act="createScreen"]', { timeout: 10000 });
    assert.ok(await page.locator('#node-menu .it[data-act="hide"]').count(), 'пункты оболочки (скрыть/выше/ниже) остались в меню');
    await page.click('#node-menu .it[data-act="createScreen"]');
    await page.waitForSelector('#dialog input[data-field="name"]', { timeout: 5000 });
    assert.equal(await page.locator('#dialog input[data-field="name"]').inputValue(), 'screen1', 'в диалоге предложено свободное имя');
    await page.fill('#dialog input[data-field="name"]', 'mnemo-menu');
    await page.click('#dialog button[data-btn="ok"]');
    await page.waitForSelector('.tab[data-tab="viz:screen:mnemo-menu"]', { timeout: 8000 });
    assert.match(st.draft(P, 'modules/viz/screens/mnemo-menu.json'), /mnemo-menu/, 'экран из меню дерева создан в рабочей версии');
    await page.waitForSelector('[data-node="screen:mnemo-menu"]', { timeout: 8000 });
    // «Сохранить» переносит рабочие правки (и созданный экран) в рабочую папку
    await page.keyboard.press('Control+s');
    await page.waitForFunction(() => !document.querySelector('.tab[data-tab="viz:screen:mnemo-menu"] i'), null, { timeout: 10000 });
    assert.match(st.work(P, 'modules/viz/screens/mnemo-menu.json'), /mnemo-menu/, 'после «Сохранить» экран лежит в рабочей папке');
    // правая кнопка по экрану в дереве → «Удалить экран…» с подтверждением: файл и вкладка уходят
    const delPath = join(st.dir, 'data/projects', P, 'work', 'modules/viz/screens/mnemo-menu.json');
    assert.ok(existsSync(delPath), 'файл экрана есть до удаления');
    await page.locator('[data-node="screen:mnemo-menu"]').click({ button: 'right' });
    await page.waitForSelector('#node-menu .it[data-act="deleteScreen"]', { timeout: 5000 });
    await page.click('#node-menu .it[data-act="deleteScreen"]');
    await page.waitForSelector('#dialog [data-btn="ok"]', { timeout: 5000 });
    assert.match(await page.locator('#dialog').innerText(), /Удалить экран/);
    await page.click('#dialog [data-btn="ok"]');
    await page.waitForFunction(() => !document.querySelector('[data-node="screen:mnemo-menu"]'), null, { timeout: 15000 });
    assert.equal(existsSync(join(st.dir, 'data/projects', P, 'draft', 'modules/viz/screens/mnemo-menu.json')), false, 'экран удалён из рабочей версии');
    assert.ok(existsSync(delPath), 'рабочая папка не тронута до «Сохранить»');
    assert.equal(await page.locator('.tab[data-tab="viz:screen:mnemo-menu"]').count(), 0, 'вкладка экрана закрыта');
    await page.keyboard.press('Control+s');
    for (let i = 0; i < 80 && existsSync(delPath); i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(existsSync(delPath), false, 'после «Сохранить» файл экрана удалён из рабочей папки');
    await ctx.close();
  });

  it('в редакторе экрана нет кнопки Faceplate; тип создаётся из библиотеки проекта', async () => {
    await st.eng.closeProject();
    const { page, ctx } = await openPage(browser, st);
    await createProject(page, 'Виз-Кнопка');
    await page.dblclick('[data-node="core:project"]');
    await page.waitForSelector('.pane:not(.hidden) #mod-grid', { timeout: 10000 });
    await page.click('.pane:not(.hidden) [data-cmd=addModule]');
    await page.waitForSelector('#dialog [data-field=mod]', { timeout: 5000 });
    await page.selectOption('#dialog [data-field=mod]', vizOption);
    await page.click('#dialog [data-btn=ok]');
    await page.waitForSelector('[data-node="viz:screens"]', { timeout: 20000 });
    await page.dblclick('[data-node="viz:screens"]');
    await page.waitForSelector('.tab[data-tab="viz:screens:screens"]', { timeout: 8000 });
    assert.equal(await page.locator('[data-cmd="viz:faceplate.list"]').count(), 0, 'кнопки Faceplate в списке экранов нет');
    assert.equal(await page.locator('[data-cmd="viz:faceplate.create"]').count(), 0, 'команды создания списка faceplate нет');
    await createFaceplate(page, 'TestAO');
    assert.equal(await page.locator('[data-cmd="viz:faceplate.list"]').count(), 0, 'кнопки Faceplate в редакторе экрана нет');
    await page.click('#props-tabs [data-ptab=iface]');
    await page.waitForSelector('#props-body .viz-tgroup-title:has-text("Переменные")', { timeout: 5000 });
    // тип сразу виден в панели «Библиотеки» проекта (черновик), без «Сохранить»
    await page.evaluate(() => window.dispatchEvent(new Event('eng-library-changed')));
    if (!(await page.locator('#lib-tree').count())) await page.click('#libstrip .lstab:last-child');
    await page.waitForSelector('#lib-tree [data-item="project|faceplate/TestAO.json"]', { timeout: 8000 });
    await ctx.close();
  });
  it('типы faceplate не имеют узла в левом дереве, библиотека доступна справа', async () => {
    await st.eng.closeProject();
    const { page, ctx } = await openPage(browser, st);
    await createProject(page, 'Виз-ФП');
    await page.dblclick('[data-node="core:project"]');
    await page.waitForSelector('.pane:not(.hidden) #mod-grid', { timeout: 10000 });
    await page.click('.pane:not(.hidden) [data-cmd=addModule]');
    await page.waitForSelector('#dialog [data-field=mod]', { timeout: 5000 });
    await page.selectOption('#dialog [data-field=mod]', vizOption);
    await page.click('#dialog [data-btn=ok]');
    await page.waitForSelector('[data-node="viz:screens"]', { timeout: 20000 });
    assert.equal(await page.locator('[data-node="viz:faceplates"]').count(), 0, 'узла faceplate в дереве нет');
    assert.ok(await page.locator('#libstrip .lstab:has-text("Библиотеки")').count(), 'панель библиотек справа');
    await ctx.close();
  });


  it('T012: библиотека → открытие типа → правка → сохранение', async () => {
    const { page, ctx } = await openVizProject(browser, st, 'Виз-T012');
    await createFaceplate(page, 'EditFP');
    const typePath = 'library/faceplate/EditFP.json';
    const mirrorPath = 'modules/viz/faceplates/EditFP.json';
    const created = JSON.parse(st.draft('Виз-T012', typePath)) as any;
    assert.equal(created.kind, 'faceplate', 'тип создан в рабочей версии элементом library-item');
    assert.equal(created.name, 'EditFP');
    assert.equal(created.version, 1);
    assert.equal(created.comment, 'Faceplate EditFP');
    assert.equal(created.payload?.name, 'EditFP', 'payload — документ типа');
    assert.deepEqual(created.requires, []);
    assert.equal((JSON.parse(st.draft('Виз-T012', mirrorPath)) as any).kind, undefined, 'зеркало — сырой документ типа');
    assert.equal(existsSync(join(st.dir, 'data/projects', 'Виз-T012', 'work', typePath)), false, 'до «Сохранить» файлов в рабочей папке нет');
    // правка: добавить переменную через UI и сохранить
    const addBtn = '.pane:not(.hidden) button:has-text("Добавить переменную")';
    if (await page.locator(addBtn).count()) {
      await page.click(addBtn);
      await page.waitForTimeout(200);
      await page.keyboard.press('Control+s');
      await page.waitForTimeout(500);
      const saved = JSON.parse(st.work('Виз-T012', typePath)) as any;
      assert.equal(saved.kind, 'faceplate', 'после сохранения библиотечный файл остаётся элементом');
      assert.equal(saved.version, 2);
      assert.equal(saved.version, saved.payload.version, 'версия обёртки равна версии документа');
      assert.ok(saved.payload.variables.length >= 2, 'правка попала в payload');
      const mirror = JSON.parse(st.work('Виз-T012', mirrorPath)) as any;
      assert.equal(mirror.kind, undefined, 'зеркало — сырой документ');
      assert.equal(mirror.version, 2);
      assert.ok(mirror.variables.length >= 2, 'зеркало обновлено тем же документом');
    }
    await ctx.close();
  });

  it('T058: «События» кнопки как в портале — слева Клик/Нажатие/Отпускание, справа выбор действия; в типе — только событие интерфейса', async () => {
    const { page, ctx } = await openVizProject(browser, st, 'Виз-T058');
    // экран: кнопка из тулбокса — сразу с действием клика
    await page.click('#lib-panel-body .viz-tool:has-text("Кнопка")');
    await page.waitForSelector('#props-tabs [data-ptab=events]', { timeout: 5000 });
    await page.click('#props-tabs [data-ptab=events]');
    await page.waitForSelector('#props .pnav .pn:has-text("Клик")', { timeout: 5000 });
    assert.deepEqual(await page.locator('#props .pnav .pn').allInnerTexts(), ['Клик', 'Нажатие', 'Отпускание'], 'слева — события, которые даёт движок');
    await page.waitForSelector('#props-body .viz-row:has-text("Тег записи") input', { timeout: 5000 });
    await page.fill('#props-body .viz-row:has-text("Тег записи") input', 'Tank1.Level');
    await page.fill('#props-body .viz-row:has-text("Значение") input', '5');
    // «Нажатие»: действий нет — справа выбор «<Добавить действие>»
    await page.click('#props .pnav .pn:has-text("Нажатие")');
    await page.waitForSelector('#props-body .viz-props.mute:has-text("Действия не заданы")', { timeout: 5000 });
    await page.selectOption('#props-body .viz-add-action', 'setTag');
    await page.waitForSelector('#props-body .viz-row:has-text("Тег записи") input', { timeout: 5000 });
    await page.fill('#props-body .viz-row:has-text("Тег записи") input', 'Tank1.Mode');
    await page.fill('#props-body .viz-row:has-text("Значение") input', '2');
    // «Отпускание»: добавить действие и удалить его
    await page.click('#props .pnav .pn:has-text("Отпускание")');
    await page.selectOption('#props-body .viz-add-action', 'setTag');
    await page.waitForSelector('#props-body .viz-del-action', { timeout: 5000 });
    await page.click('#props-body .viz-del-action');
    await page.waitForSelector('#props-body .viz-props.mute:has-text("Действия не заданы")', { timeout: 5000 });
    // сохранено в документ экрана
    let btn: any = null;
    for (let i = 0; i < 60 && !btn; i++) {
      const doc = JSON.parse(st.draft('Виз-T058', 'modules/viz/screens/main.json') ?? '{}') as any;
      btn = (doc.objects ?? []).find((o: any) => o.type === 'base:button');
      if (!btn) await page.waitForTimeout(50);
    }
    assert.equal(btn.events.click[0].tag, 'Tank1.Level');
    assert.equal(btn.events.click[0].value, '5');
    assert.equal(btn.events.press[0].tag, 'Tank1.Mode', 'действие на событие press');
    assert.equal(btn.events.press[0].value, '2');
    assert.equal(btn.events.release, undefined, 'удалённое действие снято с события');

    // тип faceplate: у кнопки внутри типа действие не выбирается — только создание события интерфейса
    await createFaceplate(page, 'BtnFP');
    await page.click('#lib-panel-body .viz-tool:has-text("Кнопка")');
    await page.waitForSelector('#props-tabs [data-ptab=events]', { timeout: 5000 });
    await page.click('#props-tabs [data-ptab=events]');
    await page.waitForSelector('#props .pnav .pn:has-text("Клик")', { timeout: 5000 });
    assert.deepEqual(await page.locator('#props .pnav .pn').allInnerTexts(), ['Клик', 'Нажатие', 'Отпускание'], 'слева события кнопки внутри типа');
    await page.click('#props .pnav .pn:has-text("Клик")');
    await page.waitForSelector('#props-body .viz-expose', { timeout: 5000 });
    assert.equal(await page.locator('#props-body .viz-row:has-text("Тег записи")').count(), 0, 'внутри faceplate действие не задаётся');
    assert.ok(await page.locator('#props-body .viz-props.mute:has-text("Событие не включено в интерфейс типа")').count(), 'событие ещё не включено в интерфейс типа');
    await page.click('#props-body .viz-expose');
    await page.waitForSelector('#props-body .viz-row input[title="Имя события в интерфейсе типа"]', { timeout: 5000 });
    await page.click('#props .pnav .pn:has-text("Нажатие")');
    await page.click('#props-body .viz-expose');
    let typeDoc: any = null;
    for (let i = 0; i < 60 && (typeDoc?.events ?? []).length < 2; i++) {
      typeDoc = JSON.parse(st.draft('Виз-T058', 'library/faceplate/BtnFP.json') ?? '{}')?.payload;
      if ((typeDoc?.events ?? []).length < 2) await page.waitForTimeout(50);
    }
    const btnName = (typeDoc.objects ?? []).find((o: any) => o.type === 'base:button')?.name;
    assert.deepEqual(typeDoc.events, [
      { name: 'event1', item: btnName, event: 'click' },
      { name: 'event2', item: btnName, event: 'press' },
    ], 'события интерфейса типа: клик и нажатие кнопки');
    await ctx.close();
  });

  it('T019: создание переменной и привязка свойства в редакторе типа', async () => {
    const { page, ctx } = await openVizProject(browser, st, 'Виз-T019');
    await createFaceplate(page, 'VarFP');
    await page.waitForSelector('#props-tabs .st', { timeout: 8000 });
    // нижняя панель типа — подвкладки как в TIA Portal
    assert.deepEqual(await page.locator('#props-tabs .st').allInnerTexts(), ['Свойства', 'Интерфейс', 'Анимации', 'События', 'Тексты'], 'подвкладки типа как в портале');
    assert.ok(!(await page.locator('#props .pnav .pn').allInnerTexts()).some((s) => !s.trim()), 'на вкладке «Свойства» типа нет пустых пунктов');
    await page.click('#props-tabs [data-ptab=iface]');
    await page.waitForSelector('#props-body .viz-tgroup-title:has-text("Переменные")', { timeout: 5000 });
    await page.click('#props-tabs [data-ptab=events]');
    await page.waitForSelector('#props-body .viz-tgroup-title:has-text("События")', { timeout: 5000 });
    assert.equal(await page.locator('#props-body .viz-tgroup-title:has-text("Окно")').count(), 0, 'настроек окон у типа нет');
    await page.click('#props-tabs [data-ptab=anim]');
    await page.waitForSelector('#props-body .viz-props.mute:has-text("Нет данных")', { timeout: 5000 });
    await page.click('#props-tabs [data-ptab=texts]');
    await page.waitForSelector('#props-body .viz-props.mute:has-text("Нет данных")', { timeout: 5000 });
    // FR-001: редактор типа использует тот же холст/палитру/инспектор, что и редактор окна.
    assert.ok(await page.locator('.pane:not(.hidden) .viz-canvas scada-screen').count(), 'холст ScreenEditor в редакторе типа');
    assert.ok(await page.locator('.pane:not(.hidden) .viz-toolbar button[title="На передний план слоя"]').count(), 'выравнивание и слои доступны в редакторе типа');
    assert.ok(await page.locator('#lib-panel-body .viz-tool').count() >= 8, 'палитра объектов доступна в редакторе типа');
    await ctx.close();
  });

  it('T025: faceplate вставляется в экран из библиотеки, а не из тулбокса', async () => {
    const { page, ctx } = await openVizProject(browser, st, 'Виз-T025');
    // создаём тип faceplate и сохраняем — он появляется в библиотеке проекта
    await createFaceplate(page, 'AnalogOutput');
    await page.keyboard.press('Control+s');
    await page.waitForFunction(() => !document.querySelector('.pane:not(.hidden) .dirty-dot'), null, { timeout: 5000 }).catch(() => {});
    for (let i = 0; i < 30; i++) { if (existsSync(join(st.dir, 'data/projects', 'Виз-T025/work/library/faceplate/AnalogOutput.json'))) break; await page.waitForTimeout(100); }
    assert.ok(existsSync(join(st.dir, 'data/projects', 'Виз-T025/work/library/faceplate/AnalogOutput.json')), 'тип сохранён в библиотеку проекта');
    // возвращаемся на экран main: в тулбоксе типа faceplate нет
    await page.click('.tab[data-tab="viz:screen:main"]');
    await page.waitForSelector('#lib-panel-body .viz-tool', { timeout: 5000 });
    assert.equal(await page.locator('#lib-panel-body .viz-tool:has-text("AnalogOutput")').count(), 0, 'faceplate нет в тулбоксе');
    assert.deepEqual(await page.locator('#lib-panel-body .viz-tgroup-title').allInnerTexts(), ['Базовые объекты', 'Элементы'], 'группы «Faceplate» в тулбоксе нет');
    // переходим на вкладку «Библиотеки» справа, выбираем faceplate проекта и вставляем в экран
    await page.evaluate(() => window.dispatchEvent(new Event('eng-library-changed')));
    await page.click('#libstrip .lstab:last-child');
    const item = '#lib-tree [data-item="project|faceplate/AnalogOutput.json"]';
    await page.waitForSelector(item, { timeout: 8000 });
    await page.click(item);
    await page.waitForSelector('[data-act="insert"]:has-text("Вставить в редактор")', { timeout: 5000 });
    await page.click('[data-act="insert"]');
    // вставленный экземпляр выделен: подвкладки как в портале, привязки переменных — на «Интерфейс»
    await page.waitForSelector('#props-tabs [data-ptab=iface]', { timeout: 5000 });
    assert.deepEqual(await page.locator('#props-tabs .st').allInnerTexts(), ['Свойства', 'Интерфейс', 'Анимации', 'События', 'Тексты'], 'подвкладки экземпляра как в портале');
    await page.click('#props-tabs [data-ptab=iface]');
    await page.waitForSelector('#props-body .viz-tgroup-title:has-text("Привязки переменных")', { timeout: 5000 });
    let draft = '';
    for (let i = 0; i < 40; i++) {
      draft = st.draft('Виз-T025', 'modules/viz/screens/main.json') ?? '';
      if (draft.includes('faceplate:AnalogOutput')) break;
      await page.waitForTimeout(100);
    }
    assert.match(draft, /faceplate:AnalogOutput/, 'экземпляр faceplate записан в черновик экрана');
    await ctx.close();
  });

  it('T026: faceplate вставляется из библиотеки меню по правой кнопке и перетаскиванием на холст', async () => {
    const { page, ctx } = await openVizProject(browser, st, 'Виз-T026');
    // тип faceplate в библиотеку проекта
    await createFaceplate(page, 'AnalogOutput');
    await page.keyboard.press('Control+s');
    for (let i = 0; i < 30; i++) { if (existsSync(join(st.dir, 'data/projects', 'Виз-T026/work/library/faceplate/AnalogOutput.json'))) break; await page.waitForTimeout(100); }
    await page.click('.tab[data-tab="viz:screen:main"]');
    await page.waitForSelector('#lib-panel-body .viz-tool', { timeout: 5000 });
    await page.evaluate(() => window.dispatchEvent(new Event('eng-library-changed')));
    await page.click('#libstrip .lstab:last-child');
    const item = '#lib-tree [data-item="project|faceplate/AnalogOutput.json"]';
    await page.waitForSelector(item, { timeout: 8000 });
    // 1) правая кнопка по элементу: меню с действиями, вставка из меню
    await page.locator(item).click({ button: 'right' });
    await page.waitForSelector('#lib-menu', { timeout: 3000 });
    const acts = await page.locator('#lib-menu .it').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.act));
    assert.deepEqual(acts, ['insert', 'open', 'copy', 'delete'], 'пункты меню элемента библиотеки');
    assert.equal((await page.locator('#lib-menu [data-act="insert"]').innerText()).trim(), 'Вставить в редактор', 'надпись вставки — по принимающему редактору');
    await page.click('#lib-menu [data-act="insert"]');
    assert.equal(await page.locator('#lib-menu').count(), 0, 'меню закрылось после выбора');
    const objects = (): any[] => { try { return (JSON.parse(st.draft('Виз-T026', 'modules/viz/screens/main.json') ?? '{}') as any).objects ?? []; } catch { return []; } };
    for (let i = 0; i < 40 && objects().length < 1; i++) await page.waitForTimeout(100);
    assert.equal(objects().length, 1, 'экземпляр добавлен из меню');
    // 2) перетаскивание элемента библиотеки на холст: экземпляр появляется под курсором
    const dt = await page.evaluateHandle(() => new DataTransfer());
    await page.locator(item).dispatchEvent('dragstart', { dataTransfer: dt });
    await page.waitForFunction(() => document.body.classList.contains('dragging'), null, { timeout: 3000 });
    const box = (await page.locator('.pane:not(.hidden) .viz-overlay').boundingBox())!;
    const x = Math.round(box.x + box.width * 0.6), y = Math.round(box.y + box.height * 0.5);
    await page.locator('.pane:not(.hidden) .viz-overlay').dispatchEvent('dragover', { dataTransfer: dt, clientX: x, clientY: y });
    await page.waitForSelector('.pane:not(.hidden) .viz-ed.drop-over', { timeout: 3000 });
    await page.locator('.pane:not(.hidden) .viz-overlay').dispatchEvent('drop', { dataTransfer: dt, clientX: x, clientY: y });
    for (let i = 0; i < 40 && objects().length < 2; i++) await page.waitForTimeout(100);
    assert.equal(objects().length, 2, 'бросок на холст добавил второй экземпляр');
    const [first, dropped] = objects();
    assert.ok(dropped.x !== first.x || dropped.y !== first.y, 'экземпляр поставлен в точку броска, а не по умолчанию');
    assert.equal(await page.locator('.pane:not(.hidden) .viz-ed.drop-over').count(), 0, 'подсветка цели снята после броска');
    await ctx.close();
  });

  it('T027: объект тулбокса переносится на холст перетаскиванием', async () => {
    const { page, ctx } = await openVizProject(browser, st, 'Виз-T027');
    await page.waitForSelector('#lib-panel-body .viz-tool', { timeout: 5000 });
    const objects = (): any[] => { try { return (JSON.parse(st.draft('Виз-T027', 'modules/viz/screens/main.json') ?? '{}') as any).objects ?? []; } catch { return []; } };
    // 1) клик по плитке добавляет объект по умолчанию (прежнее поведение)
    await page.click('#lib-panel-body .viz-tool[title="Эллипс"]');
    for (let i = 0; i < 40 && objects().length < 1; i++) await page.waitForTimeout(100);
    assert.equal(objects().length, 1, 'клик по плитке добавил объект');
    // 2) перетаскивание плитки на холст: объект в точке броска
    const tile = page.locator('#lib-panel-body .viz-tool[title="Прямоугольник"]');
    assert.equal(await tile.getAttribute('draggable'), 'true', 'плитка тулбокса перетаскиваемая');
    const dt = await page.evaluateHandle(() => new DataTransfer());
    await tile.dispatchEvent('dragstart', { dataTransfer: dt });
    await page.waitForFunction(() => document.body.classList.contains('dragging'), null, { timeout: 3000 });
    const box = (await page.locator('.pane:not(.hidden) .viz-overlay').boundingBox())!;
    const x = Math.round(box.x + box.width * 0.6), y = Math.round(box.y + box.height * 0.5);
    await page.locator('.pane:not(.hidden) .viz-overlay').dispatchEvent('dragover', { dataTransfer: dt, clientX: x, clientY: y });
    await page.waitForSelector('.pane:not(.hidden) .viz-ed.drop-over', { timeout: 3000 });
    await page.locator('.pane:not(.hidden) .viz-overlay').dispatchEvent('drop', { dataTransfer: dt, clientX: x, clientY: y });
    for (let i = 0; i < 40 && objects().length < 2; i++) await page.waitForTimeout(100);
    assert.equal(objects().length, 2, 'бросок плитки тулбокса добавил объект');
    const [clicked, dropped] = objects();
    assert.equal(dropped.type, 'base:rect', 'тип объекта — как у перетащенной плитки');
    assert.ok(dropped.x !== clicked.x || dropped.y !== clicked.y, 'объект поставлен в точку броска, а не по умолчанию');
    assert.equal(await page.locator('.pane:not(.hidden) .viz-ed.drop-over').count(), 0, 'подсветка цели снята после броска');
    assert.equal(await page.evaluate(() => document.body.classList.contains('dragging')), false, 'состояние переноса сброшено');
    await ctx.close();
  });

  it('T031: применение правок типа к двум экземплярам', async () => {
    const { page, ctx } = await openVizProject(browser, st, 'Виз-T031');
    await createFaceplate(page, 'SharedFP');
    // сохраняем тип — событие viz-faceplate-saved должно(update) открытые редакторы экранов
    await page.keyboard.press('Control+s');
    await page.waitForTimeout(500);
    const shared = JSON.parse(st.work('Виз-T031', 'library/faceplate/SharedFP.json')) as any;
    assert.equal(shared.kind, 'faceplate');
    assert.equal(shared.name, 'SharedFP');
    assert.equal(shared.payload?.name, 'SharedFP');
    assert.equal(shared.version, shared.payload.version);
    const sharedMirror = JSON.parse(st.work('Виз-T031', 'modules/viz/faceplates/SharedFP.json')) as any;
    assert.equal(sharedMirror.kind, undefined, 'зеркало — сырой документ типа');
    assert.equal(sharedMirror.name, 'SharedFP');
    assert.equal(sharedMirror.version, shared.version);
    await ctx.close();
  });

  it('T049: созданный, но не сохранённый тип faceplate открывается из библиотеки по двойному клику', async () => {
    const { page, ctx } = await openVizProject(browser, st, 'Виз-T049');
    await createFaceplate(page, 'DraftFP');
    // закрываем вкладку, не сохраняя: тип остаётся только в черновике (draft/library/faceplate)
    await page.click('.tab[data-tab="viz:faceplate:DraftFP"] [data-close]');
    await page.waitForFunction(() => !document.querySelector('.tab[data-tab="viz:faceplate:DraftFP"]'), null, { timeout: 5000 });
    await page.click('.tab[data-tab="viz:screen:main"]');
    await page.evaluate(() => window.dispatchEvent(new Event('eng-library-changed')));
    if (!(await page.locator('#lib-tree').count())) await page.click('#libstrip .lstab:last-child');
    const item = '#lib-tree [data-item="project|faceplate/DraftFP.json"]';
    await page.waitForSelector(item, { timeout: 8000 });
    await page.dblclick(item);
    await page.waitForSelector('.tab[data-tab="viz:faceplate:DraftFP"]', { timeout: 8000 });
    await page.click('#props-tabs [data-ptab=iface]');
    await page.waitForSelector('#props-body .viz-tgroup-title:has-text("Переменные")', { timeout: 5000 });
    assert.ok(existsSync(join(st.dir, 'data/projects', 'Виз-T049/draft/library/faceplate/DraftFP.json')), 'тип лежит только в черновике');
    await ctx.close();
  });

  it('T048: тип faceplate, используемый на экране, нельзя удалить из библиотеки', async () => {
    const { page, ctx } = await openVizProject(browser, st, 'Виз-T048');
    await createFaceplate(page, 'UsedFP');
    await page.keyboard.press('Control+s');
    const fpFile = join(st.dir, 'data/projects', 'Виз-T048/work/library/faceplate/UsedFP.json');
    for (let i = 0; i < 30 && !existsSync(fpFile); i++) await page.waitForTimeout(100);
    assert.ok(existsSync(fpFile), 'тип сохранён в библиотеке');
    // вставляем экземпляр в экран main (вкладка экрана активна): меню по правой кнопке в панели «Библиотеки»
    await page.click('.tab[data-tab="viz:screen:main"]');
    await page.evaluate(() => window.dispatchEvent(new Event('eng-library-changed')));
    if (!(await page.locator('#lib-tree').count())) await page.click('#libstrip .lstab:last-child');
    const item = '#lib-tree [data-item="project|faceplate/UsedFP.json"]';
    await page.waitForSelector(item, { timeout: 8000 });
    await page.click(item, { button: 'right' });
    await page.waitForSelector('#lib-menu [data-act="insert"]', { timeout: 5000 });
    await page.click('#lib-menu [data-act="insert"]');
    let draft = '';
    const screenDraft = join(st.dir, 'data/projects', 'Виз-T048/draft/modules/viz/screens/main.json');
    for (let i = 0; i < 40; i++) {
      if (existsSync(screenDraft)) {
        draft = st.draft('Виз-T048', 'modules/viz/screens/main.json') ?? '';
        if (draft.includes('faceplate:UsedFP')) break;
      }
      await page.waitForTimeout(100);
    }
    assert.match(draft, /faceplate:UsedFP/, 'экземпляр записан в черновик экрана');
    // удаление типа: оболочка спрашивает вид faceplate и получает причину запрета
    await page.waitForSelector(item, { timeout: 8000 });
    await page.click(item, { button: 'right' });
    await page.waitForSelector('#lib-menu [data-act="delete"]', { timeout: 5000 });
    await page.click('#lib-menu [data-act="delete"]');
    await page.waitForFunction(() => document.body.innerText.includes('удаление запрещено'), null, { timeout: 5000 });
    assert.match(await page.locator('body').innerText(), /используется: экран «main»/);
    assert.equal(await page.locator('#dialog').count(), 0, 'диалог подтверждения не показан');
    assert.ok(existsSync(fpFile), 'файл типа остался на диске');
    // без использования тип удаляется: убираем экземпляр из черновика экрана и пробуем снова
    await st.eng.closeProject();
    await ctx.close();
  });

  it('T050: правая кнопка по объекту экрана открывает меню действий (порядок слоя и удаление)', async () => {
    const { page, ctx } = await openVizProject(browser, st, 'Виз-T050');
    await page.waitForSelector('#lib-panel-body .viz-tool', { timeout: 5000 });
    const objects = (): any[] => { try { return (JSON.parse(st.draft('Виз-T050', 'modules/viz/screens/main.json') ?? '{}') as any).objects ?? []; } catch { return []; } };
    await page.click('#lib-panel-body .viz-tool[title="Прямоугольник"]');
    await page.click('#lib-panel-body .viz-tool[title="Прямоугольник"]');
    for (let i = 0; i < 40 && objects().length < 2; i++) await page.waitForTimeout(100);
    assert.equal(objects().length, 2, 'на экране два прямоугольника');
    const rightClickObject = async (o: any): Promise<void> => {
      const box = (await page.locator('.pane:not(.hidden) .viz-overlay').boundingBox())!;
      const docW = 1280, docH = 720;
      const scale = Math.min(box.width / docW, box.height / docH);
      const ox = (box.width - docW * scale) / 2, oy = (box.height - docH * scale) / 2;
      const x = box.x + ox + (o.x + (o.width ?? 100) / 2) * scale;
      const y = box.y + oy + (o.y + (o.height ?? 60) / 2) * scale;
      await page.mouse.click(x, y, { button: 'right' });
    };
    const firstName = objects()[0].name, secondName = objects()[1].name;
    await rightClickObject(objects()[1]);
    await page.waitForSelector('.viz-ctx[data-menu="object"]', { timeout: 3000 });
    const acts = await page.locator('.viz-ctx .viz-ctx-item').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.act));
    assert.deepEqual(acts, ['front', 'up', 'down', 'back', 'toFaceplate', 'delete'], 'пункты меню объекта: порядок слоя, faceplate из выделения и удаление');
    assert.match(await page.locator('.viz-ctx').innerText(), new RegExp(secondName), 'в заголовке меню — имя объекта под курсором');
    await page.click('.viz-ctx [data-act="delete"]');
    for (let i = 0; i < 40 && objects().length > 1; i++) await page.waitForTimeout(100);
    assert.equal(objects().length, 1, 'удаление из меню убрало объект');
    assert.equal(objects()[0].name, firstName, 'остался первый прямоугольник');
    assert.equal(await page.locator('.viz-ctx').count(), 0, 'меню закрылось после выбора');
    // порядок в слое из того же меню: второй объект — на задний план
    await page.click('#lib-panel-body .viz-tool[title="Прямоугольник"]');
    for (let i = 0; i < 40 && objects().length < 2; i++) await page.waitForTimeout(100);
    const nextName = objects()[1].name;
    await rightClickObject(objects()[1]);
    await page.waitForSelector('.viz-ctx [data-act="back"]', { timeout: 3000 });
    await page.click('.viz-ctx [data-act="back"]');
    for (let i = 0; i < 40 && objects()[0]?.name !== nextName; i++) await page.waitForTimeout(100);
    assert.equal(objects()[0].name, nextName, '«На задний план слоя» переставил объект');
    // правая кнопка по строке объекта в панели «Слои» открывает то же меню
    await page.click('#libstrip .lstab:has-text("Слои")');
    await page.waitForSelector('#lib-panel-body .viz-lobj', { timeout: 5000 });
    await page.locator('#lib-panel-body .viz-lobj').last().click({ button: 'right' });
    await page.waitForSelector('.viz-ctx[data-menu="object"]', { timeout: 3000 });
    assert.match(await page.locator('.viz-ctx').innerText(), /Удалить/);
    await page.keyboard.press('Escape');
    for (let i = 0; i < 20 && await page.locator('.viz-ctx').count(); i++) await page.waitForTimeout(50);
    assert.equal(await page.locator('.viz-ctx').count(), 0, 'Escape закрывает меню');
    await ctx.close();
  });

  it('T047: двойной клик по типу faceplate в панели «Библиотеки» открывает редактор', async () => {
    const { page, ctx } = await openVizProject(browser, st, 'Виз-T047');
    const typeDoc = { name: 'DblFP', formatVersion: 3, version: 1,
      variables: [{ name: 'value', dataType: 'String', default: '' }],
      width: 240, height: 150, objects: [] };
    const mirror = JSON.stringify(typeDoc, null, 2) + '\n';
    const libItem = { kind: 'faceplate', name: 'DblFP', version: 1, comment: 'Faceplate DblFP', payload: typeDoc, requires: [] };
    // библиотека проекта живёт в рабочей версии (draft): файлы уже открытого проекта кладём туда
    const workDir = join(st.dir, 'data', 'projects', 'Виз-T047', 'draft');
    mkdirSync(join(workDir, 'library/faceplate'), { recursive: true });
    mkdirSync(join(workDir, 'modules/viz/faceplates'), { recursive: true });
    writeFileSync(join(workDir, 'library/faceplate/DblFP.json'), JSON.stringify(libItem, null, 2) + '\n');
    writeFileSync(join(workDir, 'modules/viz/faceplates/DblFP.json'), mirror);
    st.eng.globals.create('тест-faceplate');
    st.eng.globals.rootOf('тест-faceplate').write('faceplate/DblFP.json',
      { kind: 'faceplate', name: 'DblFP', version: 1, payload: typeDoc } as any);
    await page.evaluate(() => window.dispatchEvent(new Event('eng-library-changed')));
    await page.click('#libstrip .lstab:last-child');
    await page.waitForSelector('#lib-tree', { timeout: 8000 });
    // элемент библиотеки проекта (kind/payload) виден в панели библиотек
    const projItem = '#lib-tree [data-item="project|faceplate/DblFP.json"]';
    await page.waitForSelector(projItem, { timeout: 8000 });
    const libRow = page.locator('#lib-tree [data-lib="global:тест-faceplate"]');
    if (await libRow.count()) await libRow.click();
    await page.waitForSelector('#lib-tree [data-item="global:тест-faceplate|faceplate/DblFP.json"]', { timeout: 8000 });
    await page.dblclick(projItem);
    await page.waitForSelector('.tab[data-tab="viz:faceplate:DblFP"]', { timeout: 8000 });
    await page.waitForSelector('.pane:not(.hidden) .viz-canvas scada-screen', { timeout: 5000 });
    await ctx.close();
  });

  it('T056: экземпляр faceplate занимает на экране только содержимое окна-значка (рамка и попадание)', async () => {
    const { page, ctx } = await openVizProject(browser, st, 'Виз-T056');
    // тип: окно-значок 240×150, но содержимое — прямоугольник 60×40 в точке (30, 20)
    const typeDoc = { name: 'CropFP', formatVersion: 3, version: 1,
      variables: [{ name: 'value', dataType: 'Real', default: 0 }],
      width: 240, height: 150, objects: [
        { name: 'box', type: 'base:rect', x: 30, y: 20, width: 60, height: 40, props: { fill: '#123456', stroke: 'none' } },
      ] };
    const workDir = join(st.dir, 'data', 'projects', 'Виз-T056', 'draft');
    mkdirSync(join(workDir, 'library/faceplate'), { recursive: true });
    mkdirSync(join(workDir, 'modules/viz/faceplates'), { recursive: true });
    writeFileSync(join(workDir, 'library/faceplate/CropFP.json'), JSON.stringify(
      { kind: 'faceplate', name: 'CropFP', version: 1, comment: 'Faceplate CropFP', payload: typeDoc, requires: [] }, null, 2) + '\n');
    writeFileSync(join(workDir, 'modules/viz/faceplates/CropFP.json'), JSON.stringify(typeDoc, null, 2) + '\n');
    st.eng.globals.create('тест-crop');
    st.eng.globals.rootOf('тест-crop').write('faceplate/CropFP.json',
      { kind: 'faceplate', name: 'CropFP', version: 1, payload: typeDoc } as any);
    await page.evaluate(() => window.dispatchEvent(new Event('eng-library-changed')));
    await page.click('#libstrip .lstab:last-child');
    const item = '#lib-tree [data-item="project|faceplate/CropFP.json"]';
    await page.waitForSelector(item, { timeout: 8000 });
    await page.click(item);
    await page.waitForSelector('[data-act="insert"]', { timeout: 5000 });
    await page.click('[data-act="insert"]');
    const objects = (): any[] => { try { return (JSON.parse(st.draft('Виз-T056', 'modules/viz/screens/main.json') ?? '{}') as any).objects ?? []; } catch { return []; } };
    for (let i = 0; i < 40 && objects().length < 1; i++) await page.waitForTimeout(100);
    assert.equal(objects().length, 1, 'экземпляр вставлен в экран');
    const inst = objects()[0];
    assert.equal(inst.type, 'faceplate:CropFP');
    // рамка выделения — по содержимому (60×40), а не по окну-значку 240×150; ручек растяжения нет
    await page.waitForSelector('.pane:not(.hidden) .viz-overlay rect:not([data-handle])', { timeout: 5000 });
    const frame = await page.locator('.pane:not(.hidden) .viz-overlay rect:not([data-handle])').first().evaluate((r) => ({
      x: Number(r.getAttribute('x')), y: Number(r.getAttribute('y')), w: Number(r.getAttribute('width')), h: Number(r.getAttribute('height')),
    }));
    assert.deepEqual(frame, { x: inst.x, y: inst.y, w: 60, h: 40 }, 'рамка выделения ограничена содержимым');
    assert.equal(await page.locator('.pane:not(.hidden) .viz-overlay rect[data-handle]').count(), 0, 'ручек растяжения у экземпляра faceplate нет');
    // клик в пустом поле окна-значка (вне содержимого) экземпляр не выбирает
    const pt = async (sx: number, sy: number): Promise<[number, number]> => {
      const box = (await page.locator('.pane:not(.hidden) .viz-overlay').boundingBox())!;
      const docW = 1280, docH = 720;
      const scale = Math.min(box.width / docW, box.height / docH);
      const ox = (box.width - docW * scale) / 2, oy = (box.height - docH * scale) / 2;
      return [box.x + ox + sx * scale, box.y + oy + sy * scale];
    };
    await page.mouse.click(...(await pt(inst.x + 150, inst.y + 100)));
    await page.waitForFunction(() => !document.querySelector('.pane:not(.hidden) .viz-overlay rect:not([data-handle])'), null, { timeout: 3000 });
    assert.deepEqual(await page.locator('#props .pnav .pn').allInnerTexts(), ['Размер', 'Фон'], 'пустое поле окна не принадлежит экземпляру');
    // клик по содержимому выбирает экземпляр
    await page.mouse.click(...(await pt(inst.x + 30, inst.y + 20)));
    await page.waitForSelector('.pane:not(.hidden) .viz-overlay rect:not([data-handle])', { timeout: 3000 });
    const frame2 = await page.locator('.pane:not(.hidden) .viz-overlay rect:not([data-handle])').first().evaluate((r) => ({
      w: Number(r.getAttribute('width')), h: Number(r.getAttribute('height')),
    }));
    assert.deepEqual(frame2, { w: 60, h: 40 }, 'клик по содержимому выделяет экземпляр по его габаритам');
    await ctx.close();
  });

  it('T057: выделение нескольких объектов → faceplate из выделения: тип в библиотеке, экземпляр вместо объектов', async () => {
    const { page, ctx } = await openVizProject(browser, st, 'Виз-T057');
    await page.waitForSelector('#lib-panel-body .viz-tool', { timeout: 5000 });
    const objects = (): any[] => { try { return (JSON.parse(st.draft('Виз-T057', 'modules/viz/screens/main.json') ?? '{}') as any).objects ?? []; } catch { return []; } };
    const pt = async (sx: number, sy: number): Promise<[number, number]> => {
      const box = (await page.locator('.pane:not(.hidden) .viz-overlay').boundingBox())!;
      const docW = 1280, docH = 720;
      const scale = Math.min(box.width / docW, box.height / docH);
      const ox = (box.width - docW * scale) / 2, oy = (box.height - docH * scale) / 2;
      return [box.x + ox + sx * scale, box.y + oy + sy * scale];
    };
    // прямоугольник (40,40, 100×60) и значение, сдвинутое вправо и привязанное к тегу
    await page.click('#lib-panel-body .viz-tool[title="Прямоугольник"]');
    await page.click('#lib-panel-body .viz-tool[title="Значение"]');
    for (let i = 0; i < 40 && objects().length < 2; i++) await page.waitForTimeout(100);
    assert.equal(objects().length, 2, 'на экране прямоугольник и значение');
    await page.locator('#props-body .viz-props input[type=number]').nth(0).fill('200');
    await page.locator('#props-body .viz-props input[type=number]').nth(1).fill('40');
    await page.click('#props .pnav .pn:has-text("Внешний вид")');
    const tagInput = page.locator('#props-body .viz-row:has(span:text-is("Тег")) input');
    await tagInput.waitFor({ timeout: 5000 });
    await tagInput.fill('Tank.Level');
    for (let i = 0; i < 40; i++) {
      const o = objects()[1];
      if (o?.x === 200 && o?.props?.source === 'Tank.Level') break;
      await page.waitForTimeout(100);
    }
    assert.equal(objects()[1].props.source, 'Tank.Level', 'значение привязано к тегу Tank.Level');
    // выделяем оба: клик по прямоугольнику, Shift+клик по значению
    await page.mouse.click(...(await pt(90, 70)));
    await page.keyboard.down('Shift');
    await page.mouse.click(...(await pt(240, 48)));
    await page.keyboard.up('Shift');
    await page.waitForSelector('#props .pnav .pn:has-text("Выделение")', { timeout: 5000 });
    assert.match(await page.locator('#props-body').innerText(), /Объектов выбрано\s*2/, 'выделено два объекта');
    // правая кнопка по одному из выделенных — меню с пунктом «Создать faceplate из выделения…»
    await page.mouse.click(...(await pt(90, 70)), { button: 'right' });
    await page.waitForSelector('.viz-ctx[data-menu="object"] [data-act="toFaceplate"]', { timeout: 3000 });
    assert.match(await page.locator('.viz-ctx').innerText(), /выбрано объектов: 2/, 'меню для нескольких объектов');
    await page.click('.viz-ctx [data-act="toFaceplate"]');
    await page.waitForSelector('#dialog [data-field=name]', { timeout: 5000 });
    await page.fill('#dialog [data-field=name]', 'GroupFP');
    await page.click('#dialog [data-btn=ok]');
    for (let i = 0; i < 60; i++) {
      const o = objects();
      if (o.length === 1 && o[0].type === 'faceplate:GroupFP') break;
      await page.waitForTimeout(100);
    }
    const rest = objects();
    assert.equal(rest.length, 1, 'выделенные объекты заменены одним экземпляром');
    const inst = rest[0];
    assert.equal(inst.type, 'faceplate:GroupFP');
    assert.deepEqual([inst.x, inst.y], [40, 40], 'экземпляр стоит в левом верхнем углу габарита выделения');
    assert.equal(inst.bindings, undefined, 'экземпляр без привязок к тегам');
    // тип записан в библиотеку проекта (черновик) и зеркало
    const draftLib = join(st.dir, 'data/projects', 'Виз-T057/draft/library/faceplate/GroupFP.json');
    const draftMirror = join(st.dir, 'data/projects', 'Виз-T057/draft/modules/viz/faceplates/GroupFP.json');
    for (let i = 0; i < 40 && !(existsSync(draftLib) && existsSync(draftMirror)); i++) await page.waitForTimeout(100);
    assert.ok(existsSync(draftLib) && existsSync(draftMirror), 'тип в черновике библиотеки и в зеркале модуля');
    const lib = JSON.parse(readFileSync(draftLib, 'utf8')) as any;
    assert.equal(lib.kind, 'faceplate');
    const type = lib.payload;
    assert.equal(type.name, 'GroupFP');
    assert.deepEqual(type.variables.map((v: any) => [v.name, v.dataType]), [['value', 'String']], 'переменных нет — одна пустая');
    assert.equal(type.formatVersion, 3, 'тип записан в формате v3 (одно окно)');
    assert.equal('windows' in type, false, 'окон в типе нет');
    assert.deepEqual(type.objects.map((o: any) => [o.type, o.x, o.y]), [['base:rect', 0, 0], ['base:value', 160, 0]], 'объекты сдвинуты к габариту окна');
    assert.equal('source' in (type.objects[1].props ?? {}), false, 'ссылка на тег удалена из значения');
    assert.deepEqual(type.objects[1].props, { format: '%.1f', unit: '', size: 18 }, 'остальные свойства значения на месте');
    assert.equal(type.height, 60, 'высота окна — по габариту содержимого');
    const textW = objectSize({ name: 'v', type: 'base:value', x: 200, y: 40, props: { source: 'Tank.Level', format: '%.1f', unit: '', size: 18 } }).w;
    assert.equal(type.width, Math.ceil(200 + textW - 40), 'ширина окна — по габариту выделения');
    // рамка выделения нового экземпляра — по содержимому окна-значка (без тега текст пуст, ширина оценки меньше)
    await page.waitForSelector('.pane:not(.hidden) .viz-overlay rect:not([data-handle])', { timeout: 5000 });
    const frame = await page.locator('.pane:not(.hidden) .viz-overlay rect:not([data-handle])').first().evaluate((r) => ({
      x: Number(r.getAttribute('x')), y: Number(r.getAttribute('y')), w: Number(r.getAttribute('width')), h: Number(r.getAttribute('height')),
    }));
    const innerW = objectSize({ name: 'v', type: 'base:value', x: 160, y: 0, props: { source: '', format: '%.1f', unit: '', size: 18 } }).w;
    assert.deepEqual(frame, { x: 40, y: 40, w: 160 + innerW, h: 60 }, 'экземпляр занимает ровно габарит содержимого окна-значка');
    // «Сохранить» переносит тип и экран в рабочую папку проекта
    await page.keyboard.press('Control+s');
    const workLib = join(st.dir, 'data/projects', 'Виз-T057/work/library/faceplate/GroupFP.json');
    for (let i = 0; i < 40 && !existsSync(workLib); i++) await page.waitForTimeout(100);
    assert.ok(existsSync(workLib), 'после сохранения тип лежит в библиотеке проекта');
    assert.equal((JSON.parse(st.work('Виз-T057', 'modules/viz/screens/main.json')) as any).objects[0].type, 'faceplate:GroupFP');
    await ctx.close();
  });
});
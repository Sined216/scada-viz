// Окно оператора viz в браузере: вход, экран с объектом требуемого уровня доступа.
// Проверяется на настоящем runtime с проектом (копия demo-viz + users.json + экран access.json).
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser, BrowserContext, Page } from 'playwright';
import { launch, repoRoot, simModule, sleep, startRuntime, type TestRuntime } from './harness.js';

const vizModule = repoRoot;
const demoViz = join(repoRoot, 'examples/demo-viz');

/** Копия demo-viz: users.json без паролей, внутренний тег AccessTag и экран access.json. */
function makeProject(): string {
  const dir = mkdtempSync(join(tmpdir(), 'viz-op-'));
  cpSync(demoViz, dir, { recursive: true });
  // демо-проект копируется как есть: библиотека проекта (элемент kind 'faceplate') валидна и принимается runtime
  const tagsPath = join(dir, 'tags/Process.json');
  const tags = JSON.parse(readFileSync(tagsPath, 'utf8'));
  tags.tags.push({ name: 'AccessTag', dataType: 'Real', connection: null, initial: 0 });
  tags.tags.push({ name: 'AccessMode', dataType: 'DInt', connection: null, initial: 0 });
  tags.tags.push({ name: 'NestVal', dataType: 'Real', connection: null, initial: 42 });
  writeFileSync(tagsPath, JSON.stringify(tags, null, 2));
  writeFileSync(join(dir, 'users.json'), JSON.stringify({ users: [
    { name: 'oper', role: 'operator' },
    { name: 'admin', role: 'admin' },
  ] }, null, 2));
  const screen = {
    name: 'Доступ', width: 640, height: 360,
    objects: [
      { name: 'btn_free', type: 'base:button', x: 40, y: 40, width: 180, height: 40,
        props: { text: 'Без уровня' },
        events: { click: [{ action: 'setTag', tag: 'AccessTag', value: 7 }] } },
      { name: 'btn_high', type: 'base:button', x: 40, y: 100, width: 180, height: 40, level: 50,
        props: { text: 'Закрыть смену' },
        events: { click: [{ action: 'setTag', tag: 'AccessTag', value: 50 }] } },
      // события кнопки, которые даёт движок (DOM): press — нажатие (pointerdown), release — отпускание (pointerup)
      { name: 'btn_hold', type: 'base:button', x: 40, y: 160, width: 180, height: 40,
        props: { text: 'Удержание' },
        events: {
          press: [{ action: 'setTag', tag: 'AccessTag', value: 11 }],
          release: [{ action: 'setTag', tag: 'AccessTag', value: 12 }],
        } },
      { name: 'fp', type: 'faceplate:AnalogOutput', x: 300, y: 40, bindings: { rValue: 'AccessTag', iMode: 'AccessMode' } },
      // запись тега, которого нет в проекте: ядро отвечает ошибкой
      { name: 'btn_bad', type: 'base:button', x: 40, y: 220, width: 180, height: 40,
        props: { text: 'Ошибка записи' },
        events: { click: [{ action: 'setTag', tag: 'NoSuchTag', value: 1 }] } },
      // base:value в рамке 120×40 с центрированием и без выравнивания (по умолчанию левый верхний угол)
      { name: 'val_center', type: 'base:value', x: 400, y: 200, width: 120, height: 40,
        props: { source: 'AccessTag', format: '%.0f', unit: '', size: 16, alignH: 'center', alignV: 'middle' } },
      { name: 'val_plain', type: 'base:value', x: 400, y: 260, width: 120, height: 40,
        props: { source: 'AccessTag', format: '%.0f', unit: '', size: 16 } },
    ],
  };
  writeFileSync(join(dir, 'modules/viz/screens/access.json'), JSON.stringify(screen, null, 2));
  // компактный faceplate: в окне-значке 240×150 один прямоугольник 60×40 в точке (30, 20)
  const compact = {
    name: 'Compact', formatVersion: 3, version: 1,
    variables: [{ name: 'v', dataType: 'Real', default: 0 }],
    width: 240, height: 150, objects: [
      { name: 'box', type: 'base:rect', x: 30, y: 20, width: 60, height: 40, props: { fill: '#123456', stroke: 'none' } },
    ],
  };
  writeFileSync(join(dir, 'modules/viz/faceplates/Compact.json'), JSON.stringify(compact, null, 2));
  writeFileSync(join(dir, 'library/faceplate/Compact.json'), JSON.stringify({
    kind: 'faceplate', name: 'Compact', version: 1, comment: 'Faceplate Compact', payload: compact, requires: [],
  }, null, 2));
  const cropScreen = {
    name: 'Компакт', width: 640, height: 360,
    objects: [{ name: 'fp_crop', type: 'faceplate:Compact', x: 300, y: 40, bindings: { v: 'AccessTag' } }],
  };
  writeFileSync(join(dir, 'modules/viz/screens/crop.json'), JSON.stringify(cropScreen, null, 2));
  // вложенный faceplate: экземпляр Inner внутри Outer привязан к переменной внешнего типа
  // (так выглядит тип, собранный из выделения, если в выделение попал существующий экземпляр)
  // Inner объявляет событие onPlus (кнопка «Плюс»), Outer пробрасывает его дальше как onPlus
  const inner = {
    name: 'Inner', formatVersion: 3, version: 1,
    variables: [{ name: 'v', dataType: 'Real', default: 0 }],
    width: 120, height: 60, objects: [
      { name: 'txt', type: 'base:value', x: 0, y: 0, width: 120, height: 24, props: { source: 'v', format: '%.1f', unit: '', size: 18 } },
      { name: 'btn', type: 'base:button', x: 0, y: 30, width: 80, height: 24, props: { text: 'Плюс' },
        events: {
          click: [{ action: 'setTag', tag: 'v', value: 43 }],
          press: [{ action: 'setTag', tag: 'v', value: 41 }],
        } },
    ],
    events: [{ name: 'onPlus', item: 'btn', event: 'click' }, { name: 'onHold', item: 'btn', event: 'press' }],
  };
  const outer = {
    name: 'Outer', formatVersion: 3, version: 1,
    variables: [{ name: 'level', dataType: 'Real', default: 0 }],
    width: 140, height: 80, objects: [
      { name: 'inner', type: 'faceplate:Inner', x: 10, y: 10, bindings: { v: 'level' } },
    ],
    events: [{ name: 'onPlus', item: 'inner', event: 'onPlus' }, { name: 'onHold', item: 'inner', event: 'onHold' }],
  };
  for (const t of [inner, outer]) {
    writeFileSync(join(dir, `modules/viz/faceplates/${t.name}.json`), JSON.stringify(t, null, 2));
    writeFileSync(join(dir, `library/faceplate/${t.name}.json`), JSON.stringify({
      kind: 'faceplate', name: t.name, version: 1, comment: `Faceplate ${t.name}`, payload: t, requires: [],
    }, null, 2));
  }
  // событие интерфейса onPlus экземпляра пишет тег NestVal=99 (после записи самой кнопки v=43)
  const nestedScreen = {
    name: 'Вложенный', width: 640, height: 360,
    objects: [{ name: 'fp_nested', type: 'faceplate:Outer', x: 100, y: 80, bindings: { level: 'NestVal' },
      events: {
        onPlus: [{ action: 'setTag', tag: 'NestVal', value: 99 }],
        onHold: [{ action: 'setTag', tag: 'NestVal', value: 55 }],
      } }],
  };
  writeFileSync(join(dir, 'modules/viz/screens/nested.json'), JSON.stringify(nestedScreen, null, 2));
  // кнопка внутри единственного окна faceplate требует уровень 50 (правка копии в каталоге теста, не demo-данных)
  const fpPath = join(dir, 'modules/viz/faceplates/AnalogOutput.json');
  const fp = JSON.parse(readFileSync(fpPath, 'utf8'));
  fp.objects.push({ name: 'btn_auto', type: 'base:button', x: 12, y: 110, width: 120, height: 28, level: 50,
    props: { text: 'Авто (1)' }, events: { click: [{ action: 'setTag', tag: 'iMode', value: 1 }] } });
  writeFileSync(fpPath, JSON.stringify(fp, null, 2));
  return dir;
}

const tagValue = (rt: TestRuntime, name: string): unknown => rt.core.engine.byName.get(name)!.values[0];

async function waitTag(rt: TestRuntime, name: string, expected: unknown, ms = 5000): Promise<void> {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (tagValue(rt, name) === expected) return;
    await sleep(50);
  }
  assert.equal(tagValue(rt, name), expected, `значение тега ${name}`);
}

/** Вход на странице оператора: имя и пустой пароль. */
async function login(page: Page, name: string): Promise<void> {
  await page.fill('#name', name);
  await page.fill('#password', '');
  await page.click('#login button');
}

/** Кнопка экрана по подписи (SVG внутри shadow DOM scada-screen; клик всплывает к <g @click>). */
const screenButton = (page: Page, text: string) => page.locator('#canvas').getByText(text, { exact: true });

/** Открыть экран access на странице оператора (уже после входа). */
async function openAccessScreen(page: Page): Promise<void> {
  await page.waitForSelector('#app:not([hidden])', { timeout: 10000 });
  await page.waitForFunction(() => [...document.querySelectorAll('#screenList option')].some((o) => (o as HTMLOptionElement).value === 'access'), undefined, { timeout: 10000 });
  await page.selectOption('#screenList', 'access');
  await page.click('#openBtn');
  await page.waitForSelector('#canvas scada-screen');
  await screenButton(page, 'Закрыть смену').waitFor({ timeout: 10000 });
}

describe('окно оператора viz: требуемый уровень доступа объекта', () => {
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

  it('после входа с уровнем ниже требуемого — «Недостаточно прав», действие не выполняется', async () => {
    const ctx: BrowserContext = await browser.newContext();
    try {
      const page = await ctx.newPage();
      await page.goto(`${rt.api.url}/operator`);
      // ядро открывает операторскую гостю (уровень 0) без формы входа
      await openAccessScreen(page);

      // объект без уровня выполняется сразу, форма входа не появляется
      await screenButton(page, 'Без уровня').click();
      await waitTag(rt, 'AccessTag', 7);

      // объект с уровнем 50: у оператора уровень 10 — форма входа с требуемым уровнем, запись не идёт
      await screenButton(page, 'Закрыть смену').click();
      await page.waitForSelector('#login:not([hidden])', { timeout: 5000 });
      assert.equal(await page.locator('#app').isHidden(), true, 'окно приложения скрыто на время входа');
      assert.equal(await page.locator('#loginRequired').isHidden(), false, 'подсказка о требуемом уровне видна');
      assert.equal((await page.locator('#loginRequired').textContent())?.trim(), 'Требуется уровень доступа: 50');
      assert.equal(tagValue(rt, 'AccessTag'), 7, 'действие не выполнено до входа');

      // повторный вход оператором (уровень 10 < 50): отказ, действие по-прежнему не выполнено
      await login(page, 'oper');
      await page.waitForFunction(() => document.querySelector('#loginError')?.textContent === 'Недостаточно прав', undefined, { timeout: 5000 });
      assert.equal(await page.locator('#login').isHidden(), false, 'форма входа осталась');
      assert.equal(await page.locator('#app').isHidden(), true, 'окно приложения не показано');
      assert.equal(tagValue(rt, 'AccessTag'), 7, 'действие не выполнено при нехватке прав');
    } finally { await ctx.close(); }
  });

  it('после входа с достаточным уровнем действие выполняется', async () => {
    const ctx: BrowserContext = await browser.newContext();
    try {
      const page = await ctx.newPage();
      await page.goto(`${rt.api.url}/operator`);
      await openAccessScreen(page);
      const before = tagValue(rt, 'AccessTag');

      await screenButton(page, 'Закрыть смену').click();
      await page.waitForSelector('#login:not([hidden])', { timeout: 5000 });
      assert.equal((await page.locator('#loginRequired').textContent())?.trim(), 'Требуется уровень доступа: 50');
      assert.equal(tagValue(rt, 'AccessTag'), before, 'действие ждёт входа');

      // администратор: уровень 1000 ≥ 50 — действие повторяется после входа
      await login(page, 'admin');
      await page.waitForSelector('#app:not([hidden])', { timeout: 5000 });
      await waitTag(rt, 'AccessTag', 50);
      assert.equal(await page.locator('#login').isHidden(), true, 'форма входа закрыта');
      assert.equal(await page.locator('#loginRequired').isHidden(), true, 'подсказка о требуемом уровне скрыта');
    } finally { await ctx.close(); }
  });

  it('кнопка с уровнем внутри экземпляра faceplate: форма входа видима, окна управления нет; pendingAction переживает отказ', async () => {
    const ctx: BrowserContext = await browser.newContext();
    try {
      const page = await ctx.newPage();
      await page.goto(`${rt.api.url}/operator`);
      await openAccessScreen(page);

      // единственное окно экземпляра нарисовано на экране: клик по нему окно управления не открывает
      const controlBtn = page.locator('#canvas').getByText('Авто (1)', { exact: true });
      await controlBtn.waitFor({ timeout: 5000 });
      await page.locator('#canvas').getByText('Аналоговый выход', { exact: true }).click();
      assert.equal(await page.locator('#fpOverlay').count(), 0, 'окна управления faceplate больше нет');

      // у оператора (10) не хватает уровня 50: открывается форма входа, запись не выполнена
      await controlBtn.click();
      await page.waitForSelector('#login:not([hidden])', { timeout: 5000 });
      assert.equal((await page.locator('#loginRequired').textContent())?.trim(), 'Требуется уровень доступа: 50');
      const topId = await page.evaluate(() => {
        const b = document.getElementById('name')!.getBoundingClientRect();
        return document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)?.id ?? '';
      });
      assert.equal(topId, 'name', 'поле ввода формы входа доступно');
      assert.equal(tagValue(rt, 'AccessMode'), 0, 'запись не выполнена до входа');

      // повторный вход оператором (10 < 50): отказ, но отложенное действие сохранено
      await login(page, 'oper');
      await page.waitForFunction(() => document.querySelector('#loginError')?.textContent === 'Недостаточно прав', undefined, { timeout: 5000 });
      assert.equal(tagValue(rt, 'AccessMode'), 0, 'запись не выполнена при нехватке прав');

      // администратор (1000 ≥ 50): отложенное действие выполняется
      await login(page, 'admin');
      await page.waitForSelector('#app:not([hidden])', { timeout: 5000 });
      await waitTag(rt, 'AccessMode', 1);
    } finally { await ctx.close(); }
  });

  it('экземпляр faceplate на экране занимает только содержимое окна-значка, без пустых полей окна', async () => {
    const ctx: BrowserContext = await browser.newContext();
    try {
      const page = await ctx.newPage();
      await page.goto(`${rt.api.url}/operator`);
      await page.waitForSelector('#app:not([hidden])', { timeout: 10000 });
      await page.waitForFunction(() => [...document.querySelectorAll('#screenList option')].some((o) => (o as HTMLOptionElement).value === 'crop'), undefined, { timeout: 10000 });
      await page.selectOption('#screenList', 'crop');
      await page.click('#openBtn');
      await page.waitForSelector('#canvas scada-screen');
      await page.waitForFunction(() => {
        const host = document.querySelector('#canvas scada-screen') as any;
        return !!host?.shadowRoot?.querySelector('rect[fill="#123456"]');
      }, undefined, { timeout: 10000 });
      // прямоугольник из окна-значка (30, 20; 60×40) прижат к точке вставки экземпляра (300, 40)
      const box = await page.evaluate(() => {
        const host = document.querySelector('#canvas scada-screen') as any;
        const r = host.shadowRoot.querySelector('rect[fill="#123456"]') as SVGRectElement;
        const svg = r.ownerSVGElement!;
        const m = svg.getCTM()!.inverse().multiply(r.getCTM()!);
        const p0 = new DOMPoint(0, 0).matrixTransform(m);
        const p1 = new DOMPoint(r.width.baseVal.value, r.height.baseVal.value).matrixTransform(m);
        return { x: p0.x, y: p0.y, w: p1.x - p0.x, h: p1.y - p0.y };
      });
      for (const [k, want] of Object.entries({ x: 300, y: 40, w: 60, h: 40 })) {
        assert.ok(Math.abs((box as any)[k] - want) < 0.01, `${k}: ${(box as any)[k]} ≈ ${want} (пустые поля окна-значка не занимают экран)`);
      }
    } finally { await ctx.close(); }
  });

  it('вложенный faceplate: переменная внешнего типа доходит до тега, событие внутренней кнопки пробрасывается в интерфейс', async () => {
    const ctx: BrowserContext = await browser.newContext();
    try {
      const page = await ctx.newPage();
      await page.goto(`${rt.api.url}/operator`);
      await page.waitForSelector('#app:not([hidden])', { timeout: 10000 });
      await page.waitForFunction(() => [...document.querySelectorAll('#screenList option')].some((o) => (o as HTMLOptionElement).value === 'nested'), undefined, { timeout: 10000 });
      await page.selectOption('#screenList', 'nested');
      await page.click('#openBtn');
      await page.waitForSelector('#canvas scada-screen');
      const shown = (): Promise<boolean> => page.evaluate(() => {
        const host = document.querySelector('#canvas scada-screen') as any;
        return [...(host?.shadowRoot?.querySelectorAll('text') ?? [])].some((t: Element) => (t.textContent ?? '').includes('42.0'));
      });
      for (let i = 0; i < 100 && !(await shown()); i++) await page.waitForTimeout(50);
      assert.equal(await shown(), true, 'значение тега NestVal показано через переменные Outer → Inner');
      // кнопка внутри Inner пишет v=43, затем событие onPlus (Inner → Outer → экран) пишет NestVal=99
      await page.locator('#canvas').getByText('Плюс', { exact: true }).click();
      await waitTag(rt, 'NestVal', 99);
      let updated = false;
      for (let i = 0; i < 100 && !updated; i++) {
        updated = await page.evaluate(() => {
          const host = document.querySelector('#canvas scada-screen') as any;
          return [...(host?.shadowRoot?.querySelectorAll('text') ?? [])].some((t: Element) => (t.textContent ?? '').includes('99.0'));
        });
        if (!updated) await page.waitForTimeout(50);
      }
      assert.equal(updated, true, 'запись из вложенного экземпляра дошла до тега и отрисована');
    } finally { await ctx.close(); }
  });

  it('события кнопки press и release: нажатие и отпускание пишут тег; press пробрасывается из faceplate', async () => {
    const ctx: BrowserContext = await browser.newContext();
    try {
      const page = await ctx.newPage();
      await page.goto(`${rt.api.url}/operator`);
      await openAccessScreen(page);

      // press (pointerdown) и release (pointerup) — обычные DOM-события движка
      const hold = screenButton(page, 'Удержание');
      const box = (await hold.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await waitTag(rt, 'AccessTag', 11);
      await page.mouse.up();
      await waitTag(rt, 'AccessTag', 12);

      // вложенный faceplate: press кнопки Inner пробрасывается как onHold → onHold → запись NestVal=55, затем клик — 99
      await page.waitForFunction(() => [...document.querySelectorAll('#screenList option')].some((o) => (o as HTMLOptionElement).value === 'nested'), undefined, { timeout: 10000 });
      await page.selectOption('#screenList', 'nested');
      await page.click('#openBtn');
      await page.waitForSelector('#canvas scada-screen');
      const plus = page.locator('#canvas').getByText('Плюс', { exact: true });
      await plus.waitFor({ timeout: 10000 });
      const pb = (await plus.boundingBox())!;
      await page.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2);
      await page.mouse.down();
      await waitTag(rt, 'NestVal', 55);
      await page.mouse.up();
      await waitTag(rt, 'NestVal', 99);
    } finally { await ctx.close(); }
  });

  it('баннер ошибки записи снимается после следующей успешной записи', async () => {
    const ctx: BrowserContext = await browser.newContext();
    try {
      const page = await ctx.newPage();
      await page.goto(`${rt.api.url}/operator`);
      await openAccessScreen(page);

      // запись в несуществующий тег: ядро отвечает ошибкой, в шапке появляется сообщение
      await screenButton(page, 'Ошибка записи').click();
      await page.waitForFunction(() => /^Запись тега NoSuchTag не выполнена: /.test(document.querySelector('#err')?.textContent ?? ''), undefined, { timeout: 8000 });

      // следующая запись проходит успешно — сообщение об ошибке снимается
      await screenButton(page, 'Без уровня').click();
      await waitTag(rt, 'AccessTag', 7);
      await page.waitForFunction(() => (document.querySelector('#err')?.textContent ?? '') === '', undefined, { timeout: 8000 });
      assert.equal((await page.locator('#err').textContent()) ?? '', '', 'сообщение об ошибке записи снято');
    } finally { await ctx.close(); }
  });

  it('base:value позиционируется внутри рамки width × height по alignH/alignV; по умолчанию — левый верхний угол', async () => {
    const ctx: BrowserContext = await browser.newContext();
    try {
      const page = await ctx.newPage();
      await page.goto(`${rt.api.url}/operator`);
      await openAccessScreen(page);
      await screenButton(page, 'Без уровня').click();
      await waitTag(rt, 'AccessTag', 7);

      const attrs = (): Promise<Array<{ x: string; y: string; anchor: string; base: string }>> => page.evaluate(() => {
        const host = document.querySelector('#canvas scada-screen') as any;
        return [...(host?.shadowRoot?.querySelectorAll('text') ?? [])]
          .filter((t: Element) => (t.textContent ?? '').trim() === '7')
          .map((t: Element) => ({
            x: t.getAttribute('x') ?? '', y: t.getAttribute('y') ?? '',
            anchor: t.getAttribute('text-anchor') ?? 'start', base: t.getAttribute('dominant-baseline') ?? '',
          }));
      });
      await page.waitForFunction(() => {
        const host = document.querySelector('#canvas scada-screen') as any;
        return [...(host?.shadowRoot?.querySelectorAll('text') ?? [])].filter((t: Element) => (t.textContent ?? '').trim() === '7').length >= 2;
      }, undefined, { timeout: 8000 });

      const list = await attrs();
      const center = list.find((a) => a.anchor === 'middle');
      const plain = list.find((a) => a.anchor === 'start');
      assert.deepEqual(center, { x: '60', y: '20', anchor: 'middle', base: 'central' }, 'центрирование в рамке 120×40: середина и по горизонтали, и по вертикали');
      assert.deepEqual(plain, { x: '0', y: '0', anchor: 'start', base: 'text-before-edge' }, 'без alignH/alignV текст в левом верхнем углу, как раньше');
    } finally { await ctx.close(); }
  });

  it('мнемосхема в окне оператора — 1:1 без масштаба: размер svg равен размеру экрана', async () => {
    const ctx: BrowserContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    try {
      const page = await ctx.newPage();
      await page.goto(`${rt.api.url}/operator`);
      await openAccessScreen(page);
      const m = await page.evaluate(() => {
        const host = document.querySelector('#canvas scada-screen') as any;
        const svg = host?.shadowRoot?.querySelector('svg') as SVGSVGElement | null;
        if (!svg) return null;
        const r = svg.getBoundingClientRect();
        const ctm = svg.getScreenCTM();
        const cr = document.getElementById('canvas')!.getBoundingClientRect();
        return {
          attrW: svg.getAttribute('width'), attrH: svg.getAttribute('height'), par: svg.getAttribute('preserveAspectRatio'),
          w: r.width, h: r.height, a: ctm?.a, d: ctm?.d, left: r.left - cr.left, top: r.top - cr.top,
        };
      });
      assert.ok(m, 'svg экрана отрисован');
      // экран access — 640×360: в области 1280×660 вписывание растянуло бы его почти вдвое
      assert.equal(m.attrW, '640', 'ширина svg равна ширине экрана');
      assert.equal(m.attrH, '360', 'высота svg равна высоте экрана');
      assert.equal(m.w, 640, 'ширина на странице — 640 px');
      assert.equal(m.h, 360, 'высота на странице — 360 px');
      assert.equal(m.a, 1, 'масштаб по X — 1');
      assert.equal(m.d, 1, 'масштаб по Y — 1');
      assert.equal(m.par, 'none', 'без вписывания по viewBox');
      assert.deepEqual([m.left, m.top], [0, 0], 'экран прижат к левому верхнему углу');
    } finally { await ctx.close(); }
  });
});
// Окно оператора viz: анимация внешнего вида (диапазоны «от–до» с цветом и мерцанием) и видимость по диапазонам.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser, Page } from 'playwright';
import { launch, repoRoot, simModule, sleep, startRuntime, type TestRuntime } from './harness.js';

const vizModule = repoRoot;
const demoViz = join(repoRoot, 'examples/demo-viz');

/** Копия demo-viz: внутренний тег AnimLevel и экран anim.json с анимацией и видимостью. */
function makeProject(): string {
  const dir = mkdtempSync(join(tmpdir(), 'viz-anim-'));
  cpSync(demoViz, dir, { recursive: true });
  const tagsPath = join(dir, 'tags/Process.json');
  const tags = JSON.parse(readFileSync(tagsPath, 'utf8'));
  tags.tags.push({ name: 'AnimLevel', dataType: 'Real', connection: null, initial: 0 });
  writeFileSync(tagsPath, JSON.stringify(tags, null, 2));
  writeFileSync(join(dir, 'users.json'), JSON.stringify({ users: [
    { name: 'oper', role: 'operator' },
    { name: 'admin', role: 'admin' },
  ] }, null, 2));
  const screen = {
    name: 'Анимация', width: 640, height: 360,
    objects: [
      {
        name: 'r_low', type: 'base:rect', x: 40, y: 40, width: 120, height: 60,
        props: { fill: '#111111', stroke: 'none' },
        animation: {
          kind: 'ranges', source: 'AnimLevel',
          rows: [
            { from: 0, to: 49, set: { fill: '#2ecc71' }, flash: false },
            { from: 50, to: 100, set: { fill: '#e74c3c' }, flash: true },
          ],
          otherwise: { set: { fill: '#333333' } },
        },
      },
      {
        name: 'r_hidden', type: 'base:rect', x: 40, y: 140, width: 120, height: 60,
        props: { fill: '#1f6feb', stroke: 'none' },
        dynamics: { visible: { kind: 'ranges', source: 'AnimLevel', ranges: [{ from: 50, to: 100, set: false }], default: true } },
      },
      { name: 'btn_40', type: 'base:button', x: 300, y: 40, width: 100, height: 32, props: { text: '40' },
        events: { click: [{ action: 'setTag', tag: 'AnimLevel', value: 40 }] } },
      { name: 'btn_70', type: 'base:button', x: 300, y: 80, width: 100, height: 32, props: { text: '70' },
        events: { click: [{ action: 'setTag', tag: 'AnimLevel', value: 70 }] } },
      { name: 'btn_200', type: 'base:button', x: 300, y: 120, width: 100, height: 32, props: { text: '200' },
        events: { click: [{ action: 'setTag', tag: 'AnimLevel', value: 200 }] } },
    ],
  };
  writeFileSync(join(dir, 'modules/viz/screens/anim.json'), JSON.stringify(screen, null, 2));
  return dir;
}

async function openAnimScreen(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/operator`);
  await page.waitForSelector('#app:not([hidden])', { timeout: 10000 });
  await page.waitForFunction(() => [...document.querySelectorAll('#screenList option')].some((o) => (o as HTMLOptionElement).value === 'anim'), undefined, { timeout: 10000 });
  await page.selectOption('#screenList', 'anim');
  await page.click('#openBtn');
  await page.waitForSelector('#canvas scada-screen', { timeout: 10000 });
  await page.locator('#canvas').getByText('40', { exact: true }).waitFor({ timeout: 10000 });
}

/** Дождаться прямоугольника заданного цвета в окне оператора. */
async function waitFill(page: Page, fill: string, ms = 5000): Promise<void> {
  const loc = page.locator(`#canvas scada-screen rect[fill="${fill}"]`);
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await loc.count() > 0) return;
    await sleep(100);
  }
  assert.fail(`не дождались прямоугольника с заливкой ${fill}`);
}

describe('окно оператора viz: анимация внешнего вида и видимость', () => {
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

  it('диапазоны «от–до»: цвет и мерцание по значению тега, иначе; видимость по диапазону', async () => {
    const ctx = await browser.newContext();
    try {
      const page = await ctx.newPage();
      await openAnimScreen(page, rt.api.url);
      const button = (text: string) => page.locator('#canvas').getByText(text, { exact: true });

      // 0 → первая строка: зелёный фон, без мерцания; скрытого объекта нет
      await waitFill(page, '#2ecc71');
      assert.equal(await page.locator('#canvas scada-screen g.viz-flash').count(), 0, 'в первой строке мерцания нет');
      await waitFill(page, '#1f6feb');

      // 70 → вторая строка: красный фон и мерцание (g.viz-flash), видимость по диапазону 50–100 скрывает r_hidden
      await button('70').click();
      await waitFill(page, '#e74c3c');
      await page.waitForSelector('#canvas scada-screen g.viz-flash rect[fill="#e74c3c"]', { timeout: 5000 });
      const t0 = Date.now();
      while (Date.now() - t0 < 5000 && await page.locator('#canvas scada-screen rect[fill="#1f6feb"]').count() > 0) await sleep(100);
      assert.equal(await page.locator('#canvas scada-screen rect[fill="#1f6feb"]').count(), 0, 'объект скрыт диапазоном видимости');

      // 200 → ни один диапазон не совпал: «иначе» — серый фон без мерцания, объект снова виден
      await button('200').click();
      await waitFill(page, '#333333');
      assert.equal(await page.locator('#canvas scada-screen g.viz-flash').count(), 0, 'в ветке «иначе» мерцания нет');
      await waitFill(page, '#1f6feb');
    } finally { await ctx.close(); }
  });
});

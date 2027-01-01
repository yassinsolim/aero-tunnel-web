import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';

const SHOTS = process.env.SHOTS ?? 'shots';
const GPU = process.env.GPU === '1';
/** Software rendering only has to prove the pipeline works, so it runs the smallest grid. */
const QUERY = GPU ? '?grid=high' : '?grid=low';
/** Solver steps before a reading counts. */
const SETTLE = GPU ? 900 : 240;

mkdirSync(SHOTS, { recursive: true });

const inspect = (page: Page) => page.evaluate(() => window.aeroTunnel!.inspect());

async function advance(page: Page, steps = SETTLE) {
  const { steps: from } = await inspect(page);
  await expect.poll(async () => (await inspect(page)).steps - from, { timeout: 300_000, intervals: [250] }).toBeGreaterThanOrEqual(steps);
}

async function slide(page: Page, key: string, value: number) {
  await page.locator(`[data-control="${key}"]`).fill(String(value));
}

const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${name}.png` });

/** Distinct colours in what the canvas shows, from a screenshot rather than the drawing buffer. */
async function colours(page: Page): Promise<number> {
  const png = (await page.locator('#stage').screenshot()).toString('base64');
  return page.evaluate(async (data) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const c = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
    c.drawImage(image, 0, 0);
    const px = c.getImageData(0, 0, image.width, image.height).data;
    const seen = new Set<number>();
    for (let i = 0; i < px.length; i += 52) seen.add((px[i] << 16) | (px[i + 1] << 8) | px[i + 2]);
    return seen.size;
  }, png);
}

async function expectTelemetry(page: Page) {
  const { telemetry, glError } = await inspect(page);
  expect(glError).toBe(0);
  for (const key of ['cd', 'cl', 'dragN', 'downforceKg', 'efficiency'] as const) expect(Number.isFinite(telemetry?.[key]), key).toBe(true);
  for (const id of ['t-down', 't-drag', 't-ld', 't-cd', 't-cl']) await expect(page.locator(`#${id}`)).toHaveText(/^\u2212?\d+(\.\d+)?$/);
}

let problems: string[];
test.beforeEach(({ page }) => {
  problems = [];
  page.on('console', (m) => {
    // Chromium reports its own readPixels timing here, including for the screenshots above.
    if (m.type() === 'error') problems.push(m.text());
  });
  page.on('pageerror', (e) => problems.push(e.message));
});
test.afterEach(() => expect(problems).toEqual([]));

test('every profile flows, with the GPU mask equal to the tested one', async ({ page }) => {
  await page.goto(QUERY);
  for (const id of ['coupe', 'gt3', 'formula', 'prototype', 'airfoil', 'sculpt']) {
    await page.click(`[data-profile="${id}"]`);
    await advance(page);
    const s = await inspect(page);
    expect(s.profile).toBe(id);
    expect(s.backend).toContain('GPU');
    expect(s.solidCells).toBeGreaterThan(200);
    expect(s.maskMismatch).toBeLessThanOrEqual(s.solidCells * 0.002);
    expect(s.telemetry!.cd).toBeGreaterThan(0);
    expect(s.telemetry!.cd).toBeLessThan(5);
    await expectTelemetry(page);
    expect(await colours(page)).toBeGreaterThan(300);
    await shot(page, `profile-${id}`);
  }
});

test('every view draws a different picture', async ({ page }) => {
  await page.goto(QUERY);
  await page.click('[data-profile="gt3"]');
  await advance(page);
  const seen = new Set<string>();
  for (const mode of ['smoke', 'velocity', 'pressure', 'vorticity', 'schlieren']) {
    await page.click(`[data-mode="${mode}"]`);
    await page.waitForTimeout(300);
    expect(await colours(page)).toBeGreaterThan(100);
    seen.add((await page.locator('#stage').screenshot()).toString('base64'));
    await shot(page, `view-${mode}`);
  }
  expect(seen.size).toBe(5);
  await page.click('[data-mode="velocity"]');
  await page.check('#show-arrows');
  await page.waitForTimeout(300);
  await shot(page, 'view-velocity-arrows');
});

test('the wing, DRS, ride height and wind change the forces, and A/B shows by how much', async ({ page }) => {
  await page.goto(QUERY);
  await page.click('[data-profile="gt3"]');
  await slide(page, 'wingAngle', 30);
  await advance(page, SETTLE * 1.5);
  const closed = (await inspect(page)).telemetry!;
  await page.click('#pin');
  await expect(page.locator('#compare')).toBeVisible();

  await page.click('#drs');
  await expect(page.locator('#drs-state')).toHaveText('Open');
  await advance(page, SETTLE * 1.5);
  const open = (await inspect(page)).telemetry!;
  expect(open.dragN).toBeLessThan(closed.dragN);
  expect(open.downforceKg).toBeLessThan(closed.downforceKg);
  await expect(page.locator('#d-drag')).toHaveText(/^\u2212\d+$/);
  await expect(page.locator('#d-down')).toHaveText(/^\u2212\d+$/);
  await shot(page, 'compare-drs');

  const { solidCells } = await inspect(page);
  await slide(page, 'rideHeight', -20);
  await slide(page, 'wingAngle', 5);
  await advance(page, 20);
  expect((await inspect(page)).solidCells).not.toBe(solidCells);
  await expectTelemetry(page);

  const before = (await inspect(page)).telemetry!.dragN;
  await slide(page, 'wind', 340);
  await advance(page, 60);
  expect((await inspect(page)).telemetry!.dragN).toBeGreaterThan(before * 1.5);

  await page.click('#unpin');
  await expect(page.locator('#compare')).toBeHidden();
});

test('smoke wand, sculpting, airfoil stall and PNG export', async ({ page }) => {
  await page.goto(QUERY);
  await page.click('[data-profile="coupe"]');
  const box = (await page.locator('#stage').boundingBox())!;
  const at = (x: number, y: number) => [box.x + box.width * x, box.y + box.height * y] as const;
  await page.mouse.move(...at(0.1, 0.35));
  await page.mouse.down();
  for (let i = 1; i <= 25; i++) {
    await page.mouse.move(...at(0.1 + i * 0.012, 0.35 + 0.08 * Math.sin(i / 3)));
    await page.waitForTimeout(25);
  }
  await shot(page, 'smoke-wand');
  await page.mouse.up();

  await page.click('[data-profile="sculpt"]');
  await page.click('#sculpt-clear');
  await expect.poll(async () => (await inspect(page)).solidCells).toBe(0);
  await expectTelemetry(page);
  await page.mouse.move(...at(0.35, 0.6));
  await page.mouse.down();
  await page.mouse.move(...at(0.55, 0.7), { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await inspect(page)).solidCells).toBeGreaterThan(200);
  await page.click('#sculpt-smooth');
  await advance(page);
  expect((await inspect(page)).telemetry!.cd).toBeGreaterThan(0);
  await shot(page, 'sculpt-painted');

  await page.click('[data-profile="airfoil"]');
  await slide(page, 'aoa', 22);
  await advance(page);
  await expect(page.locator('#chip-stall')).toContainText('NACA 2412');
  await page.click('[data-mode="vorticity"]');
  await shot(page, 'airfoil-stall');

  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export')]);
  expect(download.suggestedFilename()).toBe('aero-tunnel-airfoil-vorticity.png');
  await download.saveAs(`${SHOTS}/export.png`);
  const png = readFileSync(`${SHOTS}/export.png`);
  expect(png.subarray(1, 4).toString()).toBe('PNG');
  expect(png.length).toBeGreaterThan(50_000);
});

for (const [name, query, label] of [
  ['half-float', '&precision=half', 'GPU 16F'],
  ['CPU', '&backend=cpu', 'CPU fallback'],
]) {
  test(`${name} path solves the same car`, async ({ page }) => {
    await page.goto(QUERY + query);
    await advance(page, 200);
    const s = await inspect(page);
    expect(s.backend).toBe(label);
    expect(s.telemetry!.cd).toBeGreaterThan(0);
    expect(s.telemetry!.cd).toBeLessThan(5);
    await expectTelemetry(page);
    expect(await colours(page)).toBeGreaterThan(300);
  });
}

test('a GPU that returns samples late still settles on time', async ({ page }) => {
  await page.addInitScript(() => {
    const proto = WebGL2RenderingContext.prototype;
    const wait = proto.clientWaitSync;
    const polls = new WeakMap<WebGLSync, number>();
    proto.clientWaitSync = function (sync, flags, timeout) {
      const n = (polls.get(sync) ?? 0) + 1;
      polls.set(sync, n);
      return n <= 4 ? this.TIMEOUT_EXPIRED : wait.call(this, sync, flags, timeout);
    };
  });
  await page.goto(QUERY);
  await advance(page, 240);
  // 240 steps are 2 s, less 0.6 s of start-up and a few late frames.
  expect((await inspect(page)).settledFor).toBeGreaterThan(1);
  await expectTelemetry(page);
});

test('fits a phone without sideways scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(QUERY);
  await advance(page, 240);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await expectTelemetry(page);
  await page.screenshot({ path: `${SHOTS}/phone.png`, fullPage: true });
});

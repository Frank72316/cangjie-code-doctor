// Open the actual file with a new, offline browser profile before delivering it.
// The original workbench is deliberately inaccessible from this context.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { defensePage } from './build.mjs';

async function inspect(page, doc, { report, json }) {
  const errors = [],
    requests = [];
  page.setDefaultTimeout(10000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text().slice(0, 120));
  });
  page.on('request', (r) => {
    if (/^https?:/i.test(r.url())) requests.push(r.url());
  });
  await page.goto(pathToFileURL(doc).href);
  for (let i = 0; i < 4; i++) {
    if (i) await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator('#progress').innerText(), i + 1 + ' / 4');
    const choices = page.locator('#views button');
    const count = await choices.count();
    if (i >= 2) assert.equal(count, 3);
    for (let j = 0; j < Math.max(1, count); j++) {
      if (count) await choices.nth(j).click();
      await page.locator('#shot').evaluate((img) => img.decode());
      await page.click('#picture');
      await page.locator('#large').evaluate((img) => img.decode());
      await page.click('#size');
      await page.keyboard.press('Escape');
    }
  }
  const downloaded = async (locator) => {
    const [file] = await Promise.all([page.waitForEvent('download'), locator.click()]);
    return readFile(await file.path(), 'utf8');
  };
  await page.click('#next');
  const runs = page.frameLocator('#runs');
  await runs.locator('.track-api').waitFor();
  assert.equal(await runs.locator('.track-step').count(), 2);
  assert.equal(await runs.locator('.slice-extra').count(), 1);
  assert.ok((await downloaded(page.locator('#html'))) === report, 'HTML changed');
  assert.ok((await downloaded(page.locator('#json'))) === json, 'JSON changed');
  await page.click('#go-study');
  const study = page.frameLocator('#research');
  await study.locator('#study-body').waitFor();
  const summary = await study.locator('#study-overview').innerText();
  for (const n of ['35 / 48', '34 / 48', '45 / 48', '44 / 48', '20.83']) assert.ok(summary.includes(n));
  for (const name of ['cases', 'line', 'strength', 'transfer', 'method', 'overview']) {
    await study.locator('#study-' + name + '-tab').click();
    await study.locator('#study-' + name).waitFor();
    if (name === 'cases') {
      assert.equal(await study.locator('#study-item option').count(), 48);
      for (const index of [0, 29, 47]) {
        await study.locator('#study-item').selectOption({ index });
        assert.ok((await study.locator('#study-detail').innerText()).length > 100);
      }
    }
  }
  const csv = await downloaded(study.locator('#study-export'));
  assert.equal(csv.trimEnd().split(/\r?\n/).length, 49);
  await page.click('nav [data-tab=story]');
  for (const [width, height] of [
    [1280, 720],
    [1024, 768],
    [390, 844],
    [320, 640],
  ]) {
    await page.setViewportSize({ width, height });
    for (let i = 0; i < 4; i++) {
      await page.locator('#steps button').nth(i).click();
      const fit = await page.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
      assert.ok(fit, 'Horizontal overflow at width ' + width + ' step ' + i);
    }
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, []);
}

export async function exportVerifiedPage(browser, scratch, dest, capture) {
  const html = await defensePage(capture);
  const file = join(scratch, 'offline-preview.html');
  await writeFile(file, html, { flag: 'wx' });
  const context = await browser.newContext({
    offline: true,
    acceptDownloads: true,
    viewport: { width: 1366, height: 768 },
  });
  try {
    await inspect(await context.newPage(), file, capture);
  } finally {
    await context.close();
  }
  await mkdir(dirname(dest), { recursive: true });
  await writeFile(dest, html, { flag: 'wx' });
  console.log(
    'PASS offline presentation: 8 screenshots, 2 checks, 6 research sections, 48 tasks, 3 downloads. Saved ' +
      dest
  );
}

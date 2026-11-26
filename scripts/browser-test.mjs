// Run explicitly on a machine that permits a local HTTP server and Chrome.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { PDFDocument, degrees } from 'pdf-lib';
import { createCanvas } from '@napi-rs/canvas';
import { createHandler } from '../lib/index.js';

await mkdir('test-results/browser', { recursive: true });
const pdf = await PDFDocument.create();
for (let i = 0; i < 4; i++) {
  const page = pdf.addPage([595, 842]);
  page.drawText(`SAMPLE CONTRACT / PAGE ${i + 1}`, { x: 55, y: 760, size: 16 });
  page.setRotation(degrees(i * 90));
}
await writeFile('test-results/browser/input.pdf', await pdf.save());
const c = createCanvas(600, 800), ctx = c.getContext('2d');
ctx.fillStyle = 'white'; ctx.fillRect(0, 0, 600, 800); ctx.fillStyle = '#253346'; ctx.font = '24px sans-serif'; ctx.fillText('SAMPLE IMAGE CONTRACT', 40, 65);
await writeFile('test-results/browser/image.png', c.toBuffer('image/png'));
const server = createServer(createHandler());
let browser;
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const errors = [], network = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith(origin) || /^(blob:|data:)/.test(url)) return route.continue();
    network.push(url); return route.abort();
  });
  await page.goto(`${origin}/contract-stamp/`);
  await page.getByRole('tab', { name: '文字印章' }).click();
  await page.locator('#document-file').setInputFiles('test-results/browser/input.pdf');
  await page.waitForFunction(() => !document.querySelector('#export').disabled);
  await page.locator('#page-range').selectOption('all');
  await page.locator('#seam-enabled').check();
  await page.locator('#seam-span').fill('3');
  await page.locator('#stamp-position').selectOption('center');
  await page.locator('#regular-overlay').focus(); await page.keyboard.press('Shift+ArrowLeft');
  const downloadEvent = page.waitForEvent('download'); await page.locator('#export').click();
  const download = await downloadEvent; assert.match(download.suggestedFilename(), /已盖章\.pdf$/);
  await download.saveAs('test-results/browser/output.pdf');
  assert.equal((await PDFDocument.load(await readFile('test-results/browser/output.pdf'))).getPageCount(), 4);
  await page.screenshot({ path: 'test-results/browser/workbench.png', fullPage: true });
  await page.locator('#page-range').selectOption('custom'); await page.locator('#custom-pages').fill('0,99');
  assert.ok(await page.locator('#export').isDisabled());
  await page.locator('#custom-pages').fill('1,3-4'); assert.ok(await page.locator('#export').isEnabled());
  await page.locator('#page-range').selectOption('last');
  await page.locator('#document-file').setInputFiles('test-results/browser/image.png');
  await page.waitForFunction(() => !document.querySelector('#export').disabled);
  assert.ok(await page.locator('#seam-enabled').isDisabled());
  const imageDownload = page.waitForEvent('download'); await page.locator('#export').click();
  const imageResult = await imageDownload; assert.match(imageResult.suggestedFilename(), /已盖章\.png$/);
  await imageResult.saveAs('test-results/browser/output.png');
  await page.locator('#document-file').setInputFiles(['test-results/browser/image.png', 'test-results/browser/image.png']);
  await page.waitForFunction(() => !document.querySelector('#export').disabled);
  assert.equal(await page.locator('#image-order > div').count(), 2);
  await page.locator('#seam-enabled').check();
  const multiDownload = page.waitForEvent('download'); await page.locator('#export').click();
  await (await multiDownload).saveAs('test-results/browser/images.pdf');
  assert.equal((await PDFDocument.load(await readFile('test-results/browser/images.pdf'))).getPageCount(), 2);
  await page.locator('#clear').click();
  await page.waitForFunction(() => document.querySelector('#empty').hidden === false);
  assert.ok(await page.locator('#export').isDisabled());
  // A failed replacement must not leave a prior file available for export.
  await page.locator('#document-file').setInputFiles({ name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a PDF') });
  await page.waitForFunction(() => document.querySelector('#status').classList.contains('error'));
  assert.ok(await page.locator('#export').isDisabled());
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: 'test-results/browser/mobile.png', fullPage: true });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []); assert.deepEqual(network, []);
  console.log('浏览器验收通过：PDF/PNG/图片组导出、拖动键盘定位、无效页码、清空、损坏文件、移动布局与无外网请求。');
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}

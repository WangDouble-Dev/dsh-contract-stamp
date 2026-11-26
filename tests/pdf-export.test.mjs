import test from 'node:test';
import {mkdir, writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import { PDFDocument, degrees, rgb, PDFName, PDFNumber } from 'pdf-lib';
import { createCanvas } from '@napi-rs/canvas';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { exportPdf } from '../src/pdf-export.mjs';
import { regularRect, seamRect, seamGroup } from '../src/geometry.mjs';

const fontPath = new URL('../node_modules/pdfjs-dist/standard_fonts/', import.meta.url).pathname;
function open(bytes) { return pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false, standardFontDataUrl: fontPath }).promise; }
async function render(doc, index) {
  const page = await doc.getPage(index + 1), view = page.getViewport({ scale: 1 });
  const c = createCanvas(Math.ceil(view.width), Math.ceil(view.height));
  await page.render({ canvasContext: c.getContext('2d'), viewport: view }).promise;
  return c;
}
function seal() {
  const c = createCanvas(1200, 1200), ctx = c.getContext('2d');
  ctx.fillStyle = '#bd3030'; ctx.strokeStyle = '#bd3030'; ctx.lineWidth = 32;
  ctx.beginPath(); ctx.arc(600, 600, 530, 0, 2 * Math.PI); ctx.stroke();
  // Asymmetric details detect flipped and rotated output, unlike a plain circle.
  ctx.fillRect(300, 250, 100, 350); ctx.fillRect(300, 250, 420, 100); ctx.fillRect(820, 700, 100, 200);
  return c;
}
function slice(source, index, count) {
  const c = createCanvas(Math.ceil(source.width / count), source.height);
  c.getContext('2d').drawImage(source, index * source.width / count, 0, source.width / count, source.height, 0, 0, c.width, c.height);
  return c;
}
function mask(c) {
  const pixels = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  return Uint8Array.from({ length: pixels.length / 4 }, (_, i) => Number(pixels[i*4] > pixels[i*4+1] + 40 && pixels[i*4] > pixels[i*4+2] + 40));
}
function overlap(a, b) {
  assert.equal(a.length, b.length); let union = 0, intersection = 0;
  for (let i = 0; i < a.length; i++) { if (a[i] || b[i]) union++; if (a[i] && b[i]) intersection++; }
  return union ? intersection / union : 1;
}
function bounds(c) {
  const pixels = mask(c); let left = c.width, right = -1, top = c.height, bottom = -1;
  pixels.forEach((red, index) => {
    if (!red) return; const x = index % c.width, y = Math.floor(index / c.width);
    left = Math.min(left,x); right = Math.max(right,x); top = Math.min(top,y); bottom = Math.max(bottom,y);
  });
  return [left, top, right, bottom];
}

test('PDF 逐页像素比对：旋转、裁切、UserUnit、混合尺寸、骑缝章尾组与原文保留', async () => {
  const source = await PDFDocument.create();
  for (const [rotation, w, h, userUnit] of [[0,595,842,1], [90,595,842,1], [180,720,550,1], [270,595,842,1], [0,320,400,2]]) {
    const page = source.addPage([w, h]); page.setCropBox(20, 30, w - 40, h - 60); page.setRotation(degrees(rotation));
    if (userUnit !== 1) page.node.set(PDFName.of('UserUnit'), PDFNumber.of(userUnit));
    page.drawText('CONTRACT - ORIGINAL CONTENT', { x: 55, y: h - 100, size: 12, color: rgb(.15,.2,.25) });
    page.drawRectangle({ x: 60, y: 100, width: 150, height: 250, borderWidth: 1, borderColor: rgb(.6,.6,.6) });
  }
  const bytes = await source.save(), originalBytes = bytes.slice(), input = await open(bytes), pages = [];
  for (let i = 1; i <= input.numPages; i++) {
    const page = await input.getPage(i), v = page.getViewport({ scale: 1 }); pages.push({ width: v.width, height: v.height, transform: v.transform });
  }
  const stamp = seal();
  const opts = { regular: true, seam: true, size: 120, seamSize: 135, span: 3, range: 'all', custom: '', position: { x: .32, y: .57 }, preset: 'bottom-right', side: 'right', alignment: 'top', opacity: .65 };
  const outputBytes = await exportPdf({ kind: 'pdf', bytes, pages }, stamp.toDataURL('image/png'), opts, (i, n) => slice(stamp, i, n).toDataURL('image/png'));
  assert.deepEqual(bytes, originalBytes, '输入文件字节不得被改写');
  const output = await open(outputBytes), saved = await PDFDocument.load(outputBytes);
  assert.equal(saved.getPageCount(), 5);
  for (let i = 0; i < 5; i++) {
    assert.equal(saved.getPage(i).getRotation().angle, source.getPage(i).getRotation().angle);
    assert.deepEqual(saved.getPage(i).getCropBox(), source.getPage(i).getCropBox());
    const view = pages[i], expected = await render(input, i), actual = await render(output, i), ctx = expected.getContext('2d');
    const regular = regularRect(view.width, view.height, opts.size, opts.position, opts.preset);
    const group = seamGroup(i, 5, opts.span), seam = seamRect(view.width, view.height, opts.seamSize, group, opts.side, opts.alignment);
    ctx.globalAlpha = opts.opacity;
    ctx.drawImage(slice(stamp, group.index, group.length), seam.x, seam.y, seam.width, seam.height);
    ctx.drawImage(stamp, regular.x, regular.y, regular.width, regular.height);
    const ratio = overlap(mask(expected), mask(actual));
    await mkdir('test-results/raster', {recursive: true});
    await writeFile(`test-results/raster/expected-${i}.png`, expected.toBuffer('image/png'));
    await writeFile(`test-results/raster/actual-${i}.png`, actual.toBuffer('image/png'));
    console.log(`page ${i + 1} mask overlap: ${ratio}`);
    // Native Canvas and PDF.js use different image resampling. Allow edge
    // antialiasing differences while requiring the same shape and placement.
    assert.ok(ratio > .9, `第 ${i+1} 页预览/导出印章像素重合率 ${ratio}`);
    const expectedBounds = bounds(expected), actualBounds = bounds(actual);
    expectedBounds.forEach((value, edge) => assert.ok(Math.abs(value - actualBounds[edge]) <= 1, '印章外接边界相差不得超过 1 px'));
    const text = await (await output.getPage(i + 1)).getTextContent();
    assert.ok(text.items.some(item => item.str.includes('ORIGINAL CONTENT')), '原有文字必须保持可提取');
  }
  await input.destroy(); await output.destroy();
});

test('多张图片合成 PDF，普通章只应用到指定页，左侧下方骑缝章', async () => {
  const image = createCanvas(600, 800); image.getContext('2d').fillStyle = '#ffffff'; image.getContext('2d').fillRect(0,0,600,800);
  const pages = [0,1,2].map(() => ({ width: 595, height: 793, transform: [1,0,0,-1,0,793], dataUrl: image.toDataURL('image/png') }));
  const stamp = seal(), opts = { regular: true, seam: false, size: 100, range: 'custom', custom: '2', position: null, preset: 'center', opacity: .9 };
  const bytes = await exportPdf({ kind: 'images', pages }, stamp.toDataURL('image/png'), opts, () => {});
  const output = await open(bytes);
  for (let i = 0; i < 3; i++) {
    const redPixels = mask(await render(output, i)).reduce((a,b) => a+b, 0);
    assert.equal(redPixels > 0, i === 1);
  }
  await output.destroy();
  opts.regular = false; opts.seam = true; opts.seamSize = 120; opts.span = 2; opts.side = 'left'; opts.alignment = 'bottom';
  const seams = await open(await exportPdf({ kind: 'images', pages }, stamp.toDataURL('image/png'), opts, (i,n) => slice(stamp,i,n).toDataURL('image/png')));
  for (let i = 0; i < 3; i++) assert.ok(mask(await render(seams,i)).some(Boolean));
  await seams.destroy();
});

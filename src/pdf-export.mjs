import { PDFDocument, degrees } from 'pdf-lib';
import { pageTargets, seamGroup, regularRect, seamRect, pdfPlacement } from './geometry.mjs';

export async function exportPdf(document, seal, options, sliceSeal) {
  const pdf = document.kind === 'pdf'
    ? await PDFDocument.load(document.bytes.slice(), { updateMetadata: false })
    : await PDFDocument.create();
  if (document.kind === 'images') {
    for (const source of document.pages) {
      const page = pdf.addPage([source.width, source.height]);
      const image = await pdf.embedPng(source.dataUrl);
      page.drawImage(image, { x: 0, y: 0, width: source.width, height: source.height });
    }
  }
  const targets = options.regular ? new Set(pageTargets(options.range, options.custom, document.pages.length)) : new Set();
  const full = options.regular ? await pdf.embedPng(seal) : null;
  const slices = new Map();
  for (let index = 0; index < document.pages.length; index++) {
    const view = document.pages[index], page = pdf.getPage(index);
    const draw = (image, rect) => {
      const { angle, ...placement } = pdfPlacement(rect, view.transform);
      page.drawImage(image, { ...placement, rotate: degrees(angle), opacity: options.opacity });
    };
    if (options.seam) {
      const group = seamGroup(index, document.pages.length, options.span);
      const key = `${group.length}:${group.index}`;
      if (!slices.has(key)) slices.set(key, await pdf.embedPng(sliceSeal(group.index, group.length)));
      draw(slices.get(key), seamRect(view.width, view.height, options.seamSize, group, options.side, options.alignment));
    }
    if (targets.has(index)) draw(full, regularRect(view.width, view.height, options.size, options.position, options.preset));
  }
  return pdf.save();
}

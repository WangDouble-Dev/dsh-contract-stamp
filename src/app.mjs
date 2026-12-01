import * as pdfjs from 'pdfjs-dist/build/pdf.mjs';
import { PDFDocument } from 'pdf-lib';
import { clamp, pageTargets, seamGroup, regularRect, seamRect } from './geometry.mjs';
import { exportPdf } from './pdf-export.mjs';
import { loadXlsx, stampXlsx, worksheetView, worksheetMarker, cellAddress } from './xlsx.mjs';
import { drawWorksheet } from './xlsx-preview.mjs';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('./pdf.worker.mjs', location.href).href;
const $ = (selector) => document.querySelector(selector);
const state = { doc: null, page: 0, mode: 'upload', seal: null, uploadedSeal: null, position: null,
  loading: false, loadingSeal: false, rendering: false, previewError: false, excelDraft: false, exporting: false, generation: 0, sealGeneration: 0, renderGeneration: 0, task: null, renderTask: null, urls: new Set(), slices: new Map() };
const MAX_FILE = 50 * 1024 * 1024, MAX_TOTAL = 100 * 1024 * 1024, MAX_PIXELS = 40_000_000;
const report = (message, error = false) => { $('#status').textContent = message; $('#status').classList.toggle('error', error); };
const imageType = (file) => /\.(png|jpe?g|webp)$/i.test(file.name) || ['image/png', 'image/jpeg', 'image/webp'].includes(file.type);
const canvas = (width, height) => { const c = document.createElement('canvas'); c.width = width; c.height = height; return c; };

function options() {
  const size = Number($('#stamp-size').value), seamSize = Number($('#seam-size').value), span = Number($('#seam-span').value);
  const excel = state.doc?.kind === 'excel';
  const regular = $('#regular-enabled').checked, seam = !excel && $('#seam-enabled').checked && state.doc?.pages.length > 1;
  if (regular && (!Number.isFinite(size) || size < 12 || size > 4000)) throw new Error('印章宽度应为 12–4000。');
  if (seam && (!Number.isFinite(seamSize) || seamSize < 12 || seamSize > 4000)) throw new Error('骑缝章宽度应为 12–4000。');
  if (seam && (!Number.isInteger(span) || span < 0 || span === 1 || span > 500)) throw new Error('每组页数填写 0 或 2–500 的整数。');
  if (!regular && !seam) throw new Error('请启用普通盖章或骑缝章。');
  const result = { regular, seam, size, seamSize, span, range: excel ? 'all' : $('#page-range').value, custom: $('#custom-pages').value,
    preset: $('#stamp-position').value, position: state.position, side: $('#seam-side').value,
    alignment: $('#seam-position').value, opacity: Number($('#opacity').value) / 100 };
  if (regular && state.doc) pageTargets(result.range, result.custom, state.doc.pages.length);
  return result;
}

function ready() {
  const excel = state.doc?.kind === 'excel';
  $('#controls').disabled = state.loading || state.exporting;
  $('#clear').disabled = state.exporting;
  $('#seam-enabled').disabled = !state.doc || excel || state.doc.pages.length < 2;
  $('#excel-options').hidden = !excel;
  $('#pdf-page-options').hidden = excel;
  $('#stamp-position-label').hidden = excel;
  $('#seam-hint').textContent = excel ? 'Excel 插入完整印章。骑缝章请先从 Excel 导出 PDF，再导入本工具。' : '至少需要 2 页合同。';
  $('#export').firstChild.textContent = excel ? '导出盖章 Excel ' : '导出盖章文件 ';
  $('#regular-hint').textContent = excel ? '在预览中拖动印章；方向键微调，Shift 加速。仅盖在选定工作表。' : '在预览中拖动印章；方向键微调，Shift 加速。位置应用到选定页。';
  $('#regular-options').hidden = !$('#regular-enabled').checked;
  $('#seam-options').hidden = !$('#seam-enabled').checked || $('#seam-enabled').disabled;
  $('#seam-hint').hidden = !$('#seam-options').hidden;
  $('#custom-pages-label').hidden = $('#page-range').value !== 'custom';
  $('#opacity-value').value = `${$('#opacity').value}%`;
  $('#prev').disabled = state.loading || !state.doc || state.page <= 0;
  $('#next').disabled = state.loading || !state.doc || state.page >= state.doc.pages.length - 1;
  let valid = true;
  try { options(); } catch { valid = false; }
  $('#export').disabled = state.loading || state.loadingSeal || state.rendering || state.previewError || (excel && state.excelDraft) || state.exporting || !state.doc || !state.seal || !valid;
}

async function releaseDocument() {
  state.renderGeneration++;
  state.rendering = false;
  state.previewError = false;
  state.renderTask?.cancel(); state.renderTask = null;
  const oldTask = state.task; state.task = null;
  state.doc = null;
  if (oldTask) await oldTask.destroy().catch(() => {});
}

function clearDocumentUI() {
  $('#page').hidden = true; $('#empty').hidden = false;
  $('#file-info').textContent = '尚未导入合同'; $('#image-order').replaceChildren();
  $('#preview-title').textContent = '合同预览'; $('#page-indicator').textContent = '— / —';
  $('#page-size').textContent = ''; $('#group-info').textContent = '';
  $('#excel-sheet').replaceChildren();
}

async function loadImage(file) {
  if (!imageType(file)) throw new Error('图片支持 PNG、JPG 和 WebP 格式。');
  if (file.size > MAX_FILE) throw new Error('单个文件不能超过 50 MB。');
  const url = URL.createObjectURL(file); state.urls.add(url);
  try {
    const image = new Image(); image.src = url; await image.decode();
    if (!image.naturalWidth || image.naturalWidth * image.naturalHeight > MAX_PIXELS) throw new Error('图片不能超过 4000 万像素，请缩小后重试。');
    return image;
  } catch (error) { throw new Error(error.message.includes('像素') ? error.message : '无法读取图片，请确认文件未损坏。'); }
  finally { URL.revokeObjectURL(url); state.urls.delete(url); }
}

async function loadDocuments(fileList) {
  const files = [...fileList]; if (!files.length || state.exporting) return;
  const token = ++state.generation;
  state.excelDraft=false;
  state.loading = true; state.position = null; state.page = 0;
  clearDocumentUI(); ready(); report('正在读取合同…');
  await releaseDocument();
  try {
    if (files.some(f => f.size > MAX_FILE) || files.reduce((s, f) => s + f.size, 0) > MAX_TOTAL) throw new Error('单个文件最多 50 MB，一次导入最多 100 MB。');
    const isPdf = files.length === 1 && (/\.pdf$/i.test(files[0].name) || files[0].type === 'application/pdf');
    const excel = files.length === 1 && /\.xlsx$/i.test(files[0].name);
    if (files.some(file => /\.(xls|xlsm|xlsb)$/i.test(file.name))) throw new Error('Excel 盖章支持 .xlsx，请先在 Excel 中另存为 .xlsx 后导入。');
    if (!isPdf && !excel && !files.every(imageType)) throw new Error('请选择一个 PDF、一个 .xlsx 工作簿，或一组图片；不能混合导入。');
    if (files.length > 100) throw new Error('一次最多导入 100 张图片。');
    let doc;
    if (excel) {
      report('正在读取 Excel 工作簿…');
      const workbook = await loadXlsx(new Uint8Array(await files[0].arrayBuffer()));
      if (token !== state.generation) return;
      let sheet, lastError;
      for (let i=0;i<workbook.sheets.length;i++) {
        try { sheet = await workbook.sheet(i); break; } catch (error) { lastError = error; }
        if (token !== state.generation) return;
      }
      if (!sheet) throw lastError || new Error('工作簿中没有可盖章的工作表。');
      if (token !== state.generation) return;
      // A default cell may be hidden; choose the first visible row/column there.
      const col=sheet.columns.locate(sheet.columns.at(Math.max(0,Math.min(sheet.maxCol-1,4)))).index;
      const row=sheet.rows.locate(sheet.rows.at(Math.max(0,sheet.maxRow-1))).index;
      const visibleAddress=cellAddress(col,row);
      const view=worksheetView(sheet,visibleAddress);
      state.position=view.anchor; $('#excel-cell').value=visibleAddress; $('#excel-x').value='0'; $('#excel-y').value='0';
      workbook.sheets.forEach((item,index)=>{ const option=document.createElement('option');option.value=String(index);option.textContent=item.name;$('#excel-sheet').append(option); });
      $('#excel-sheet').value=String(sheet.index);
      $('#regular-enabled').checked=true; $('#seam-enabled').checked=false;
      doc={kind:'excel',name:files[0].name,workbook,pages:[view]};
    } else if (isPdf) {
      const bytes = new Uint8Array(await files[0].arrayBuffer());
      if (token !== state.generation) return;
      // Validate exportability before offering a preview that cannot be saved.
      let source;
      try { source = await PDFDocument.load(bytes.slice(), { updateMetadata: false }); }
      catch (error) { throw new Error(error.message.includes('encrypted') ? '此 PDF 有密码保护，请先在原软件中解除保护后重新导入。' : '无法读取 PDF，请确认文件完整且格式正确。'); }
      if (token !== state.generation) return;
      if (source.getPageCount() > 500) throw new Error('PDF 最多支持 500 页，请分拆后处理。');
      const task = pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false,
        cMapUrl: new URL('./cmaps/', location.href).href, cMapPacked: true,
        standardFontDataUrl: new URL('./standard_fonts/', location.href).href,
        wasmUrl: new URL('./wasm/', location.href).href });
      state.task = task;
      task.onPassword = () => { task.destroy().catch(() => {}); };
      const pdf = await task.promise;
      const pages = [];
      for (let i = 1; i <= pdf.numPages; i++) {
        if (token !== state.generation) return;
        const page = await pdf.getPage(i), view = page.getViewport({ scale: 1 });
        pages.push({ width: view.width, height: view.height, transform: view.transform });
      }
      doc = { kind: 'pdf', name: files[0].name, bytes, pdf, pages };
    } else {
      const pages = []; let totalPixels = 0;
      for (const file of files) {
        const image = await loadImage(file);
        if (token !== state.generation) return;
        totalPixels += image.naturalWidth * image.naturalHeight;
        if (totalPixels > 100_000_000) throw new Error('这组图片超过 1 亿像素，请分批处理或缩小图片。');
        const single = files.length === 1;
        const width = single ? image.naturalWidth : 595.28;
        const height = single ? image.naturalHeight : width * image.naturalHeight / image.naturalWidth;
        const c = canvas(image.naturalWidth, image.naturalHeight); c.getContext('2d').drawImage(image, 0, 0);
        pages.push({ name: file.name, image, dataUrl: c.toDataURL('image/png'), width, height, transform: [1, 0, 0, -1, 0, height] });
        c.width = c.height = 0;
      }
      doc = { kind: 'images', name: files[0].name, pages };
    }
    if (token !== state.generation) return;
    state.doc = doc;
    state.page = $('#page-range').value === 'last' ? doc.pages.length - 1 : 0;
    const singleImage = doc.kind === 'images' && doc.pages.length === 1;
    document.querySelectorAll('.unit').forEach(el => el.textContent = singleImage || doc.kind === 'excel' ? 'px' : 'pt');
    $('#stamp-size').value = singleImage ? Math.round(clamp(doc.pages[0].width * .2, 12, 4000)) : 120;
    if (doc.pages.length < 2) $('#seam-enabled').checked = false;
    $('#file-info').textContent = `${files.length === 1 ? files[0].name : `${files.length} 张图片`} · ${doc.kind === 'excel' ? `${doc.workbook.sheets.length} 个可见工作表` : `${doc.pages.length} 页`}`;
    $('#preview-title').textContent = doc.name;
    $('#preview-hint').textContent = doc.kind === 'excel' ? '工作表局部定位预览；以定位单元格为准。导出后请在 Excel 中核对。' : singleImage ? '按原始像素尺寸导出 PNG。' : '拖动普通章调整位置；导出前可逐页核对。';
    $('#empty').hidden = true; $('#page').hidden = false;
    renderOrder();
    await renderPage();
    if (token === state.generation && !state.previewError) {
      try { options(); report(state.seal ? '合同已就绪，请核对盖章位置后导出。' : '合同已导入，请上传印章或选择文字印章。'); }
      catch (error) { report(error.message, true); }
    }
  } catch (error) {
    if (token === state.generation) { await releaseDocument(); clearDocumentUI(); report(error.message || '导入失败，请换一个文件重试。', true); }
  } finally {
    if (token === state.generation) { state.loading = false; ready(); }
  }
}

function renderOrder() {
  $('#image-order').replaceChildren();
  if (state.doc?.kind !== 'images' || state.doc.pages.length < 2) return;
  state.doc.pages.forEach((page, index) => {
    const row = document.createElement('div'), label = document.createElement('span');
    label.textContent = `${index + 1}. ${page.name}`; label.title = page.name; row.append(label);
    for (const [delta, text] of [[-1, '↑'], [1, '↓']]) {
      const button = document.createElement('button'); button.textContent = text;
      button.setAttribute('aria-label', `${page.name}${delta < 0 ? '上移' : '下移'}`);
      button.disabled = index + delta < 0 || index + delta >= state.doc.pages.length;
      button.addEventListener('click', () => {
        const pages = state.doc.pages; [pages[index], pages[index + delta]] = [pages[index + delta], pages[index]];
        state.page = index + delta; renderOrder(); renderPage(); ready(); report('图片顺序已更新，请核对骑缝章。');
      }); row.append(button);
    }
    $('#image-order').append(row);
  });
}

async function renderPage() {
  const doc = state.doc; if (!doc) return;
  const token = ++state.renderGeneration, index = state.page;
  state.rendering = true; ready();
  $('#regular-overlay').hidden = $('#seam-overlay').hidden = true;
  state.renderTask?.cancel();
  const view = doc.pages[index];
  const available = Math.max(80, $('#stage').clientWidth - (innerWidth <= 760 ? 40 : 64));
  const scale = Math.min(available, 1000) / view.width;
  const pixelRatio = Math.min(devicePixelRatio || 1, 2);
  // Cap preview backing pixels for exceptionally tall or wide source pages.
  const backingScale = Math.min(scale * pixelRatio, Math.sqrt(8_000_000 / (view.width * view.height)));
  const c = canvas(Math.max(1, Math.round(view.width * backingScale)), Math.max(1, Math.round(view.height * backingScale)));
  try {
    if (doc.kind === 'pdf') {
      const page = await doc.pdf.getPage(index + 1);
      if (token !== state.renderGeneration) return;
      const task = page.render({ canvasContext: c.getContext('2d'), viewport: page.getViewport({ scale: backingScale }) });
      state.renderTask = task; await task.promise;
    } else if (doc.kind === 'excel') drawWorksheet(c, view);
    else c.getContext('2d').drawImage(view.image, 0, 0, c.width, c.height);
    if (token !== state.renderGeneration) return;
    state.previewError = false;
    $('#page').hidden = false;
    c.id = 'page-canvas'; $('#page-canvas').replaceWith(c);
    $('#page').style.width = `${view.width * scale}px`; $('#page').style.height = `${view.height * scale}px`;
    $('#page-indicator').textContent = `${index + 1} / ${doc.pages.length}`;
    $('#page-size').textContent = doc.kind === 'excel' ? `${view.sheet.name} · ${view.range} 局部预览` : `${Math.round(view.width)} × ${Math.round(view.height)} ${doc.kind === 'images' && doc.pages.length === 1 ? 'px' : 'pt'}`;
    updateOverlays(); ready();
  } catch (error) {
    if (token === state.renderGeneration && error.name !== 'RenderingCancelledException') {
      state.previewError = true;
      $('#page').hidden = true; report('本页预览失败，请换页或重新导入合同。', true);
    }
  } finally { if (token === state.renderGeneration) { state.rendering = false; ready(); } }
}

function makeTextSeal() {
  const c = canvas(1200, 1200), ctx = c.getContext('2d');
  const title = [...($('#seal-text').value.trim() || '示例章')].slice(0, 12).join('');
  ctx.strokeStyle = ctx.fillStyle = '#b62e3c'; ctx.lineWidth = 32;
  ctx.beginPath(); ctx.arc(600, 600, 535, 0, Math.PI * 2); ctx.stroke();
  ctx.lineWidth = 7; ctx.beginPath(); ctx.arc(600, 600, 485, 0, Math.PI * 2); ctx.stroke();
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const chars = [...title], lines = chars.length > 5 ? [chars.slice(0, Math.ceil(chars.length / 2)).join(''), chars.slice(Math.ceil(chars.length / 2)).join('')] : [title];
  let size = lines.length === 1 ? 280 : 210;
  do { ctx.font = `bold ${size}px "Songti SC", "SimSun", serif`; if (lines.every(line => ctx.measureText(line).width <= 780)) break; size -= 4; } while (size > 60);
  lines.forEach((line, index) => ctx.fillText(line, 600, lines.length === 1 ? 605 : 490 + index * 235));
  ctx.font = '44px sans-serif'; ctx.fillText($('#seal-subtext').value.trim(), 600, 960, 620);
  return c;
}

function updateSeal() {
  state.slices.clear();
  state.seal = null;
  if (state.mode === 'text') state.seal = makeTextSeal();
  else if (state.uploadedSeal) {
    const c = canvas(1200, 1200), ctx = c.getContext('2d'), image = state.uploadedSeal;
    const scale = Math.min(1140 / image.naturalWidth, 1140 / image.naturalHeight);
    const w = image.naturalWidth * scale, h = image.naturalHeight * scale;
    ctx.drawImage(image, (1200 - w) / 2, (1200 - h) / 2, w, h);
    if ($('#remove-white').checked) {
      const pixels = ctx.getImageData(0, 0, 1200, 1200), data = pixels.data;
      for (let i = 0; i < data.length; i += 4) {
        const white = Math.min(data[i], data[i + 1], data[i + 2]);
        if (white > 220) data[i + 3] *= (255 - white) / 35;
      }
      ctx.putImageData(pixels, 0, 0);
    }
    state.seal = c;
  }
  $('#seal-preview').hidden = !state.seal; $('#seal-placeholder').hidden = !!state.seal;
  if (state.seal) $('#seal-preview').src = state.seal.toDataURL('image/png');
  else $('#seal-preview').removeAttribute('src');
  ready(); updateOverlays();
}

function sliceSeal(index, count) {
  const key = `${index}:${count}`;
  if (state.slices.has(key)) return state.slices.get(key);
  const source = state.seal, slice = canvas(Math.ceil(source.width / count), source.height);
  slice.getContext('2d').drawImage(source, index * source.width / count, 0, source.width / count, source.height, 0, 0, slice.width, slice.height);
  const result = slice.toDataURL('image/png'); state.slices.set(key, result); return result;
}

function updateOverlays() {
  $('#regular-overlay').hidden = $('#seam-overlay').hidden = true;
  $('#group-info').textContent = '';
  if (!state.doc || !state.seal) return;
  let opts;
  try { opts = options(); } catch (error) { report(error.message, true); return; }
  const { width, height } = state.doc.pages[state.page];
  const show = (element, src, rect) => {
    element.src = src; element.hidden = false;
    Object.assign(element.style, { left: `${rect.x / width * 100}%`, top: `${rect.y / height * 100}%`, width: `${rect.width / width * 100}%`, height: `${rect.height / height * 100}%`, opacity: opts.opacity });
  };
  if (opts.regular && pageTargets(opts.range, opts.custom, state.doc.pages.length).includes(state.page)) {
    const rect=regularRect(width, height, opts.size, state.position, opts.preset);
    show($('#regular-overlay'), $('#seal-preview').src, rect);
    if(state.doc.kind==='excel' && !state.excelDraft) {
      const marker=worksheetMarker(state.doc.pages[0],rect);
      $('#excel-cell').value=cellAddress(marker.col,marker.row);
      $('#excel-x').value=String(Math.round(marker.colOff/9525*100)/100);
      $('#excel-y').value=String(Math.round(marker.rowOff/9525*100)/100);
      $('#group-info').textContent=`印章锚点 ${cellAddress(marker.col,marker.row)}`;
    }
  } else if (opts.regular) {
    $('#group-info').textContent = '当前页未选中普通盖章';
  }
  if (opts.seam) {
    const group = seamGroup(state.page, state.doc.pages.length, opts.span);
    show($('#seam-overlay'), sliceSeal(group.index, group.length), seamRect(width, height, opts.seamSize, group, opts.side, opts.alignment));
    $('#group-info').textContent = `第 ${group.start + 1}–${group.start + group.length} 页一组 · 第 ${group.index + 1}/${group.length} 片`;
  }
}

function download(blob, name) {
  const url = URL.createObjectURL(blob); state.urls.add(url);
  const link = document.createElement('a'); link.href = url; link.download = name; document.body.append(link); link.click(); link.remove();
  setTimeout(() => { URL.revokeObjectURL(url); state.urls.delete(url); }, 30_000);
}

async function exportDocument() {
  if (state.exporting || state.loading || state.loadingSeal || state.rendering || state.previewError || (state.doc?.kind==='excel'&&state.excelDraft) || !state.doc || !state.seal) return;
  let opts;
  try { opts = options(); } catch (error) { report(error.message, true); return; }
  state.exporting = true; ready(); report('正在生成盖章文件…');
  try {
    // Yield once so the busy state is visible before image/PDF encoding.
    await new Promise(resolve => requestAnimationFrame(resolve));
    const doc = state.doc, base = doc.name.replace(/\.[^.]+$/, '');
    if (doc.kind === 'excel') {
      const view=doc.pages[0],rect=regularRect(view.width,view.height,opts.size,opts.position,opts.preset);
      const stamp=canvas(state.seal.width,state.seal.height),ctx=stamp.getContext('2d');
      ctx.globalAlpha=opts.opacity;ctx.drawImage(state.seal,0,0);
      const bytes=await stampXlsx(doc.workbook,view.sheet,worksheetMarker(view,rect),stamp.toDataURL('image/png'));
      download(new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),`${base}-已盖章.xlsx`);
      stamp.width=stamp.height=0;
    } else if (doc.kind === 'images' && doc.pages.length === 1) {
      const view = doc.pages[0], c = canvas(view.width, view.height), ctx = c.getContext('2d');
      ctx.drawImage(view.image, 0, 0); ctx.globalAlpha = opts.opacity;
      const rect = regularRect(view.width, view.height, opts.size, opts.position, opts.preset);
      ctx.drawImage(state.seal, rect.x, rect.y, rect.width, rect.height);
      const blob = await new Promise(resolve => c.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('图片编码失败，请缩小文件后重试。');
      download(blob, `${base}-已盖章.png`); c.width = c.height = 0;
    } else {
      const bytes = await exportPdf(doc, state.seal.toDataURL('image/png'), opts, sliceSeal);
      download(new Blob([bytes], { type: 'application/pdf' }), `${base}-已盖章.pdf`);
    }
    report('盖章文件已生成，已发起下载。请打开文件核对结果。');
  } catch (error) { report(`导出失败：${error.message || '请重新导入文件后重试。'}`, true); }
  finally { state.exporting = false; ready(); }
}

$('#document-file').addEventListener('change', e => { loadDocuments(e.target.files); e.target.value = ''; });
$('#drop-zone').addEventListener('dragover', e => { e.preventDefault(); $('#drop-zone').classList.add('dragging'); });
$('#drop-zone').addEventListener('dragleave', () => $('#drop-zone').classList.remove('dragging'));
$('#drop-zone').addEventListener('drop', e => { e.preventDefault(); $('#drop-zone').classList.remove('dragging'); if (!state.loading) loadDocuments(e.dataTransfer.files); });
// Prevent a file dropped outside the importer from navigating away from the workbench.
window.addEventListener('dragover', e => e.preventDefault()); window.addEventListener('drop', e => e.preventDefault());
$('#seal-file').addEventListener('change', async e => {
  const file = e.target.files[0]; e.target.value = ''; if (!file) return;
  const token = ++state.sealGeneration;
  state.loadingSeal = true;
  state.uploadedSeal = null; updateSeal();
  try { const image = await loadImage(file); if (token !== state.sealGeneration) return; state.uploadedSeal = image; updateSeal(); report('印章已导入，可在预览中调整位置。'); }
  catch (error) { if (token === state.sealGeneration) report(error.message, true); }
  finally { if (token === state.sealGeneration) { state.loadingSeal = false; ready(); } }
});
document.querySelectorAll('[data-mode]').forEach(button => button.addEventListener('click', () => {
  state.mode = button.dataset.mode;
  document.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-selected', b === button ? 'true' : 'false'));
  $('#upload-panel').hidden = state.mode !== 'upload'; $('#text-panel').hidden = state.mode !== 'text'; updateSeal();
  report(state.doc ? '请核对盖章页码和位置。' : '请导入需要盖章的合同。');
}));
['seal-text', 'seal-subtext', 'remove-white'].forEach(id => $(`#${id}`).addEventListener('input', updateSeal));
['regular-enabled', 'seam-enabled', 'page-range', 'custom-pages', 'stamp-position', 'stamp-size', 'seam-size', 'seam-side', 'seam-position', 'seam-span', 'opacity'].forEach(id => $(`#${id}`).addEventListener('input', () => {
  if (id === 'stamp-position') state.position = null;
  ready(); report(state.doc ? '设置已更新，请核对盖章效果。' : '请先导入合同。'); updateOverlays();
}));
$('#prev').addEventListener('click', () => { if (state.page > 0) { state.page--; renderPage(); ready(); } });
$('#next').addEventListener('click', () => { if (state.doc && state.page + 1 < state.doc.pages.length) { state.page++; renderPage(); ready(); } });
$('#export').addEventListener('click', exportDocument);
$('#excel-sheet').addEventListener('change',async()=>{
  const doc=state.doc,token=state.generation;if(doc?.kind!=='excel')return;
  const previous=doc.pages[0];state.loading=true;ready();
  try {
    const sheet=await doc.workbook.sheet(Number($('#excel-sheet').value));
    if(token!==state.generation)return;
    const address=cellAddress(sheet.columns.locate(0).index,sheet.rows.locate(0).index);
    const view=worksheetView(sheet,address);doc.pages=[view];state.position=view.anchor;state.excelDraft=false;
    $('#excel-cell').value=address;$('#excel-x').value='0';$('#excel-y').value='0';
    await renderPage();report(`将印章插入「${sheet.name}」，其他工作表保持原样。`);
  } catch(error) {if(token===state.generation){$('#excel-sheet').value=String(previous.sheet.index);report(error.message,true);}}
  finally {if(token===state.generation){state.loading=false;ready();}}
});
$('#excel-locate').addEventListener('click',()=>{
  if(state.doc?.kind!=='excel')return;
  try {
    const view=worksheetView(state.doc.pages[0].sheet,$('#excel-cell').value,Number($('#excel-x').value),Number($('#excel-y').value));
    state.doc.pages=[view];state.position=view.anchor;state.excelDraft=false;renderPage();report('位置已更新，可拖动印章继续微调。');
  } catch(error) {report(error.message,true);}
});
['excel-cell','excel-x','excel-y'].forEach(id=>$(`#${id}`).addEventListener('input',()=>{state.excelDraft=true;ready();report('点击「应用定位」后核对印章位置，再导出。');}));
$('#clear').addEventListener('click', async () => {
  const token = ++state.generation; ++state.sealGeneration; state.loading = true; state.loadingSeal = false; ready();
  await releaseDocument(); if (token !== state.generation) return;
  state.loading = false; state.uploadedSeal = null; state.seal = null; state.position = null; state.slices.clear();
  for (const url of state.urls) URL.revokeObjectURL(url); state.urls.clear();
  $('#seal-preview').hidden = true; $('#seal-preview').removeAttribute('src'); $('#seal-placeholder').hidden = false;
  $('#seal-text').value = '示例章'; $('#seal-subtext').value = '';
  clearDocumentUI(); ready(); report('合同和印章已清空。');
});

const overlay = $('#regular-overlay'); let drag = null;
overlay.addEventListener('pointerdown', e => {
  if (state.exporting || !state.doc || (state.doc.kind==='excel'&&state.excelDraft)) return;
  e.preventDefault(); overlay.focus(); overlay.setPointerCapture(e.pointerId);
  const rect = overlay.getBoundingClientRect(); drag = { x: e.clientX - rect.left, y: e.clientY - rect.top };
});
overlay.addEventListener('pointermove', e => {
  if (!drag || !overlay.hasPointerCapture(e.pointerId) || !state.doc) return;
  const page = $('#page').getBoundingClientRect();
  const x = clamp(e.clientX - page.left - drag.x, 0, page.width - overlay.getBoundingClientRect().width);
  const y = clamp(e.clientY - page.top - drag.y, 0, page.height - overlay.getBoundingClientRect().height);
  state.position = { x: x / page.width, y: y / page.height }; updateOverlays();
});
overlay.addEventListener('pointerup', e => { if (overlay.hasPointerCapture(e.pointerId)) overlay.releasePointerCapture(e.pointerId); drag = null; });
overlay.addEventListener('lostpointercapture', () => { drag = null; });
overlay.addEventListener('keydown', e => {
  const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!delta || !state.doc || state.exporting || (state.doc.kind==='excel'&&state.excelDraft)) return;
  e.preventDefault(); const view = state.doc.pages[state.page], opts = options();
  const rect = regularRect(view.width, view.height, opts.size, state.position, opts.preset), step = e.shiftKey ? 10 : 1;
  state.position = { x: clamp(rect.x + delta[0] * step, 0, view.width - rect.width) / view.width, y: clamp(rect.y + delta[1] * step, 0, view.height - rect.height) / view.height };
  updateOverlays();
});
let resizeTimer;
const observer = new ResizeObserver(() => { clearTimeout(resizeTimer); resizeTimer = setTimeout(renderPage, 120); }); observer.observe($('#stage'));
window.addEventListener('pagehide', () => { ++state.generation; ++state.sealGeneration; observer.disconnect(); clearTimeout(resizeTimer); releaseDocument(); for (const url of state.urls) URL.revokeObjectURL(url); });
ready();

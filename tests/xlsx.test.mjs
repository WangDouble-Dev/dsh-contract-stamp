import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { createCanvas } from '@napi-rs/canvas';
import { mkdir,writeFile } from 'node:fs/promises';
import { loadXlsx,stampXlsx,worksheetView,worksheetMarker,parseCell,cellAddress,checkZip } from '../src/xlsx.mjs';
import { drawWorksheet } from '../src/xlsx-preview.mjs';
import { excelFixture } from './xlsx-fixture.mjs';
const parse=text=>new DOMParser().parseFromString(text,'application/xml');
const nodes=(doc,name)=>Array.from(doc.getElementsByTagNameNS('*',name));
const marker={col:3,row:12,colOff:95250,rowOff:47625,width:1143000,height:1143000};
function seal(){const c=createCanvas(200,200),ctx=c.getContext('2d');ctx.strokeStyle='#b62e3c';ctx.lineWidth=10;ctx.beginPath();ctx.arc(100,100,85,0,Math.PI*2);ctx.stroke();ctx.fillStyle='#b62e3c';ctx.font='bold 34px sans-serif';ctx.fillText('TEST',52,112);return c.toDataURL('image/png');}

test('Excel 读取格式、公式缓存、合并及隐藏行列，单元格与像素坐标往返一致',async()=>{
  const book=await loadXlsx(await excelFixture()),sheet=await book.sheet(0);
  assert.deepEqual(book.sheets.map(s=>s.name),['合同','附表']);
  assert.equal(sheet.cells.get('1:3').text,'30.00');
  assert.equal(sheet.columns.size(2),0);assert.equal(sheet.rows.size(4),0);
  assert.equal(sheet.columns.locate(sheet.columns.at(2)).index,3);
  assert.throws(()=>worksheetView(sheet,'C5'),/隐藏/);
  const view=worksheetView(sheet,'D13',10,5),position=worksheetMarker(view,{x:view.anchor.x*view.width,y:view.anchor.y*view.height,width:120,height:120});
  assert.deepEqual(position,marker);
  assert.equal(cellAddress(16383,1048575),'XFD1048576');
  assert.deepEqual(parseCell('$XFD$1048576'),{col:16383,row:1048575});
  for(const cell of ['A0','XFE1','A1048577','1A','<xml>'])assert.throws(()=>parseCell(cell));
});

for(const hasDrawing of [false,true])test(`Excel 插入印章并保留其他部件（已有绘图：${hasDrawing}）`,async()=>{
  const bytes=await excelFixture({drawing:hasDrawing}),before=await JSZip.loadAsync(bytes),book=await loadXlsx(bytes),sheet=await book.sheet(0);
  const output=await stampXlsx(book,sheet,marker,seal()),after=await JSZip.loadAsync(output);
  const modified=new Set(['[Content_Types].xml','xl/worksheets/sheet1.xml','xl/worksheets/_rels/sheet1.xml.rels']);
  for(const [path,entry]of Object.entries(before.files))if(!entry.dir&&!modified.has(path))assert.deepEqual(await after.file(path).async('uint8array'),await entry.async('uint8array'),`${path} must remain unchanged`);
  const sheetBefore=parse(await before.file('xl/worksheets/sheet1.xml').async('string')),sheetAfter=parse(await after.file('xl/worksheets/sheet1.xml').async('string'));
  for(const tag of ['sheetData','mergeCells','dataValidations','hyperlinks','pageSetup','pageMargins'])assert.equal(new XMLSerializer().serializeToString(nodes(sheetBefore,tag)[0]),new XMLSerializer().serializeToString(nodes(sheetAfter,tag)[0]));
  const drawing=parse(await after.file('xl/drawings/stamp1.xml').async('string'));
  assert.equal(nodes(drawing,'oneCellAnchor').length,hasDrawing?2:1);
  const inserted=nodes(drawing,'oneCellAnchor').at(-1);
  assert.equal(nodes(inserted,'col')[0].textContent,'3');assert.equal(nodes(inserted,'row')[0].textContent,'12');
  assert.equal(nodes(inserted,'colOff')[0].textContent,'95250');assert.equal(nodes(inserted,'ext')[0].getAttribute('cx'),'1143000');
  if(hasDrawing){assert.equal(nodes(drawing,'cNvPr')[0].getAttribute('name'),'已有图片');assert.match(await after.file('xl/drawings/_rels/stamp1.xml.rels').async('string'),/Target="\/xl\/media\/original.png"/);}
  assert.equal((await loadXlsx(output)).sheets.length,2);
  const again=await JSZip.loadAsync(await stampXlsx(book,sheet,marker,seal()));
  assert.equal(nodes(parse(await again.file('xl/drawings/stamp1.xml').async('string')),'oneCellAnchor').length,hasDrawing?2:1,'重复导出不累积印章');
  await mkdir('test-results/excel',{recursive:true});
  await writeFile(`test-results/excel/input-${hasDrawing}.xlsx`,bytes);
  await writeFile(`test-results/excel/stamped-${hasDrawing}.xlsx`,output);
  const view=worksheetView(sheet,'D13',10,5),preview=createCanvas(1000,800);drawWorksheet(preview,view);
  await writeFile(`test-results/excel/preview-${hasDrawing}.png`,preview.toBuffer('image/png'));
});

test('Excel 支持无原绘图的第二工作表，拒绝受保护工作表与无效压缩包',async()=>{
  const book=await loadXlsx(await excelFixture()),sheet=await book.sheet(1);
  const output=await JSZip.loadAsync(await stampXlsx(book,sheet,marker,seal()));
  assert.deepEqual(await output.file('xl/worksheets/sheet1.xml').async('uint8array'),await book.zip.file('xl/worksheets/sheet1.xml').async('uint8array'));
  assert.match(await output.file('xl/worksheets/sheet2.xml').async('string'),/drawing/);
  const protectedBook=await loadXlsx(await excelFixture({protection:true}));
  await assert.rejects(()=>protectedBook.sheet(0),/保护/);
  assert.throws(()=>checkZip(new Uint8Array([1,2,3])),/无法读取/);
  const zip=await JSZip.loadAsync(await excelFixture());zip.file('bad/../evil.xml','x');
  const invalid=await zip.generateAsync({type:'uint8array'});
  await assert.rejects(()=>loadXlsx(invalid),/路径/);
});

import JSZip from 'jszip';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import SSF from 'ssf';

const S = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const P = 'http://schemas.openxmlformats.org/package/2006/relationships';
const D = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const C = 'http://schemas.openxmlformats.org/package/2006/content-types';
const serializer = new XMLSerializer();
const children = (node, name) => Array.from(node?.childNodes || []).filter(n => n.nodeType === 1 && (!name || n.localName === name));
const first = (node, name) => children(node, name)[0];
const descendants = (node, name) => Array.from(node.getElementsByTagNameNS('*', name));
const attr = (node, name, fallback = '') => node?.getAttribute(name) || fallback;
const number = (node, name, fallback = 0) => { const value = attr(node, name); return value === '' || !Number.isFinite(Number(value)) ? fallback : Number(value); };
function xml(text) {
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error('不支持包含外部实体声明的 Excel 文件。');
  let invalid = false;
  const doc = new DOMParser({ onError: () => { invalid = true; } }).parseFromString(text, 'application/xml');
  if (invalid || !doc?.documentElement) throw new Error('Excel 内部 XML 损坏，无法读取。');
  return doc;
}
function resolvePart(source, target) {
  if (!target || /[\\?#\u0000]/.test(target) || /^[a-z]+:/i.test(target)) throw new Error('Excel 内部引用无效。');
  const segments = target.startsWith('/') ? [] : source.split('/').slice(0,-1);
  for (const part of target.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') { if (!segments.length) throw new Error('Excel 内部引用越界。'); segments.pop(); }
    else segments.push(part);
  }
  return segments.join('/');
}
const relPath = part => `${part.slice(0,part.lastIndexOf('/')+1)}_rels/${part.split('/').pop()}.rels`;
const relationship = (doc, id) => children(doc.documentElement, 'Relationship').find(n => attr(n,'Id') === id);
function internalTarget(doc, id, source) {
  const node = relationship(doc,id);
  if (!node || attr(node,'TargetMode') === 'External') throw new Error('工作表或绘图引用缺失，无法安全插入印章。');
  return resolvePart(source, attr(node,'Target'));
}
function element(doc, ns, name, attrs = {}) {
  const el = doc.createElementNS(ns, name);
  for (const [key,value] of Object.entries(attrs)) el.setAttribute(key,String(value));
  return el;
}
function nextId(doc) {
  const ids = new Set(children(doc.documentElement,'Relationship').map(n => attr(n,'Id')));
  let i = 1; while (ids.has(`rId${i}`)) i++; return `rId${i}`;
}
function addRel(doc, id, type, target) { doc.documentElement.appendChild(element(doc,P,'Relationship',{Id:id,Type:`${R}/${type}`,Target:target})); }
const emptyRels = () => xml(`<Relationships xmlns="${P}"/>`);

// Inspect the central directory before decompression. ZIP64/encrypted archives
// are deliberately rejected; imported parts remain byte-for-byte unchanged.
export function checkZip(bytes) {
  if (bytes.length > 50*1024*1024) throw new Error('Excel 文件不能超过 50 MB。');
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0,bytes.length - 65557); i--) {
    if (v.getUint32(i,true) === 0x06054b50 && i + 22 + v.getUint16(i+20,true) === bytes.length) { end = i; break; }
  }
  if (end < 0 || v.getUint16(end+4,true) || v.getUint16(end+6,true)) throw new Error('无法读取 .xlsx 文件；加密文件请先解除密码保护。');
  const count = v.getUint16(end+10,true), size = v.getUint32(end+12,true);
  let offset = v.getUint32(end+16,true), total = 0;
  if (count > 5000 || offset + size > end) throw new Error('Excel 压缩包结构过大或无效。');
  const names = new Set();
  for (let i=0;i<count;i++) {
    if (offset + 46 > end || v.getUint32(offset,true) !== 0x02014b50) throw new Error('Excel 压缩包目录损坏。');
    const uncompressed=v.getUint32(offset+24,true), len=v.getUint16(offset+28,true), extra=v.getUint16(offset+30,true), comment=v.getUint16(offset+32,true);
    if (v.getUint16(offset+8,true)&1 || uncompressed > 32*1024*1024) throw new Error('不支持加密 Excel，或文件内部单项超过 32 MB。');
    total += uncompressed;
    if (total > 150*1024*1024 || offset+46+len+extra+comment > end) throw new Error('Excel 解压后超过 150 MB 或目录损坏。');
    const name = new TextDecoder().decode(bytes.subarray(offset+46,offset+46+len));
    if (/^\/|\\|\u0000/.test(name) || name.split('/').includes('..') || names.has(name)) throw new Error('Excel 包含无效或重复的内部路径。');
    names.add(name); offset += 46+len+extra+comment;
  }
}

export function cellAddress(col, row) {
  let text='', n=col+1;
  while (n) { text=String.fromCharCode(65+(n-1)%26)+text; n=Math.floor((n-1)/26); }
  return `${text}${row+1}`;
}
export function parseCell(text) {
  const match = String(text).trim().toUpperCase().match(/^\$?([A-Z]{1,3})\$?([1-9]\d*)$/);
  if (!match) throw new Error('定位单元格格式不正确，例如 H20。');
  const col = [...match[1]].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0)-1, row=Number(match[2])-1;
  if (col>=16384 || row>=1048576) throw new Error('定位单元格超出 Excel 范围。');
  return {col,row};
}
function axis(defaultSize, overrides, count) {
  if(!Number.isFinite(defaultSize)||defaultSize<=0||defaultSize>2000||[...overrides.values()].some(v=>!Number.isFinite(v)||v<0||v>2000)) throw new Error('工作表行高或列宽无效。');
  const entries=[...overrides].sort((a,b)=>a[0]-b[0]);
  const indices=[], sums=[]; let sum=0;
  for (const [index,value] of entries) { indices.push(index); sum += value-defaultSize; sums.push(sum); }
  const at=index=> {
    let lo=0,hi=indices.length;
    while(lo<hi) { const mid=(lo+hi)>>1; if(indices[mid]<index) lo=mid+1; else hi=mid; }
    return index*defaultSize+(lo?sums[lo-1]:0);
  };
  return {at, size:index=>overrides.get(index)??defaultSize, count,
    locate(pixel) {
      pixel=Math.max(0,pixel); let lo=0,hi=count;
      while(lo<hi) { const mid=Math.floor((lo+hi)/2); if(at(mid+1)<=pixel) lo=mid+1; else hi=mid; }
      if (lo>=count) throw new Error('印章位置超出工作表边界。');
      return {index:lo,offset:pixel-at(lo)};
    },
  };
}
const colPixels = width => width < 1 ? Math.floor(width*12+.5) : Math.floor(width*7+5);
function rgb(node, fallback) {
  const value=attr(node,'rgb'); return /^[a-f0-9]{6,8}$/i.test(value)?`#${value.slice(-6)}`:fallback;
}
function styles(doc) {
  if (!doc) return [{}];
  const root=doc.documentElement, fonts=children(first(root,'fonts'),'font'), fills=children(first(root,'fills'),'fill'), borders=children(first(root,'borders'),'border');
  const formats = new Map(children(first(root,'numFmts'),'numFmt').map(n=>[number(n,'numFmtId'),attr(n,'formatCode')]));
  return children(first(root,'cellXfs'),'xf').map(xf=>{
    const font=fonts[number(xf,'fontId')], fill=first(fills[number(xf,'fillId')],'patternFill'), border=borders[number(xf,'borderId')], align=first(xf,'alignment');
    return {font:attr(first(font,'name'),'val','Calibri'),fontSize:number(first(font,'sz'),'val',11)*96/72,
      bold:!!first(font,'b')&&attr(first(font,'b'),'val')!=='0',italic:!!first(font,'i')&&attr(first(font,'i'),'val')!=='0',
      color:rgb(first(font,'color'),'#222222'),fill:attr(fill,'patternType')==='solid'?rgb(first(fill,'fgColor'),null):null,
      borders:Object.fromEntries(['top','right','bottom','left'].map(side=>[side,!!attr(first(border,side),'style')])),
      align:attr(align,'horizontal'),vertical:attr(align,'vertical','bottom'),wrap:attr(align,'wrapText')==='1',
      format:formats.get(number(xf,'numFmtId')) || number(xf,'numFmtId'),};
  });
}

export async function loadXlsx(bytes) {
  checkZip(bytes);
  const zip=await JSZip.loadAsync(bytes);
  const read=async path=> { const file=zip.file(path); if(!file) throw new Error(`Excel 缺少必要部件：${path}`); return xml(await file.async('string')); };
  const rootRels=await read('_rels/.rels');
  const office=children(rootRels.documentElement,'Relationship').find(n=>attr(n,'Type')===`${R}/officeDocument`);
  if (!office || attr(office,'TargetMode')==='External') throw new Error('不支持此 Excel 文件结构，请另存为标准 .xlsx 后重试。');
  const workbookPath=resolvePart('',attr(office,'Target')), workbook=await read(workbookPath), relations=await read(relPath(workbookPath));
  if(workbook.documentElement.namespaceURI!==S) throw new Error('请将工作簿另存为标准 Excel 工作簿（.xlsx）后重试。');
  const types=await read('[Content_Types].xml');
  if(descendants(types,'Override').some(n=>/macroEnabled|vbaProject/i.test(attr(n,'ContentType')))) throw new Error('暂不支持含宏工作簿，请另存为 .xlsx 后重试。');
  const sheets=children(first(workbook.documentElement,'sheets'),'sheet').filter(n=>!['hidden','veryHidden'].includes(attr(n,'state'))).map(n=>({name:attr(n,'name'),path:internalTarget(relations,n.getAttributeNS(R,'id'),workbookPath)}));
  if(!sheets.length) throw new Error('没有可见的工作表。');
  const findType=type=>children(relations.documentElement,'Relationship').find(n=>attr(n,'Type')===`${R}/${type}`);
  const sharedRel=findType('sharedStrings'),styleRel=findType('styles');
  const shared=sharedRel?descendants(await read(resolvePart(workbookPath,attr(sharedRel,'Target'))),'si').map(si=>descendants(si,'t').map(n=>n.textContent).join('')):[];
  const formats=styles(styleRel?await read(resolvePart(workbookPath,attr(styleRel,'Target'))):null);
  const date1904=attr(first(workbook.documentElement,'workbookPr'),'date1904')==='1';
  return {zip,sheets,read,async sheet(index) {
    const info=sheets[index]; if(!info) throw new Error('请选择有效工作表。');
    const doc=await read(info.path),root=doc.documentElement;
    if(root.namespaceURI!==S) throw new Error('所选项目不是可盖章的标准工作表。');
    if(first(root,'sheetProtection')) throw new Error('此工作表有保护设置，请在 Excel 中解除保护后重试。');
    if(attr(first(first(root,'sheetViews'),'sheetView'),'rightToLeft')==='1') throw new Error('暂不支持从右向左显示的工作表。');
    const defaults=first(root,'sheetFormatPr'), cols=new Map(),rows=new Map(),cells=new Map();
    for(const col of children(first(root,'cols'),'col')) {
      const start=number(col,'min')-1,end=number(col,'max')-1;
      if(start<0||end>=16384||end<start) throw new Error('Excel 列范围无效。');
      for(let i=start;i<=end;i++) cols.set(i,attr(col,'hidden')==='1'?0:colPixels(number(col,'width',8.43)));
    }
    let maxRow=0,maxCol=0;
    for(const row of children(first(root,'sheetData'),'row')) {
      const ri=number(row,'r')-1; if(ri<0||ri>=1048576) throw new Error('Excel 行号无效。');
      if(attr(row,'hidden')==='1') rows.set(ri,0); else if(attr(row,'ht')) rows.set(ri,number(row,'ht',15)*96/72);
      for(const cell of children(row,'c')) {
        if(cells.size>=150000) throw new Error('工作表超过 15 万个非空单元格，请缩小后重试。');
        const position=parseCell(attr(cell,'r')),type=attr(cell,'t'),value=first(cell,'v')?.textContent||'',style=formats[number(cell,'s')]||{};
        let text=type==='s'?shared[Number(value)]||'':type==='inlineStr'?descendants(cell,'t').map(n=>n.textContent).join(''):type==='b'?(value==='1'?'TRUE':'FALSE'):value;
        if((!type||type==='n')&&value!==''&&Number.isFinite(Number(value))) { try {text=SSF.format(style.format||0,Number(value),{date1904});}catch{text=value;} }
        if(!value&&first(cell,'f')) text=`=${first(cell,'f').textContent}`;
        cells.set(`${position.col}:${position.row}`,{...position,text,style,numeric:(!type||type==='n')&&value!==''});
        maxRow=Math.max(maxRow,position.row); maxCol=Math.max(maxCol,position.col);
      }
    }
    const merges=children(first(root,'mergeCells'),'mergeCell').map(n=>{const [a,b]=attr(n,'ref').split(':');const from=parseCell(a),to=parseCell(b||a);if(to.col<from.col||to.row<from.row)throw new Error('合并单元格范围无效。');return {from,to};});
    return {...info,index,doc,cells,merges,maxRow,maxCol,
      columns:axis(colPixels(number(defaults,'defaultColWidth',8.43)),cols,16384),
      rows:axis(number(defaults,'defaultRowHeight',15)*96/72,rows,1048576),
      hasDrawings:!!first(root,'drawing'),};
  }};
}

export function worksheetView(sheet, address, offsetX=0, offsetY=0) {
  const cell=parseCell(address);
  if(sheet.columns.size(cell.col)===0||sheet.rows.size(cell.row)===0) throw new Error('定位单元格位于隐藏行或列，请选择可见单元格。');
  if(!Number.isFinite(offsetX)||!Number.isFinite(offsetY)||offsetX<0||offsetY<0||offsetX>2000||offsetY>2000) throw new Error('位置偏移应为 0–2000 px。');
  const x=sheet.columns.at(cell.col)+offsetX,y=sheet.rows.at(cell.row)+offsetY;
  const originX=Math.max(0,x-300),originY=Math.max(0,y-300);
  const width=Math.min(1000,sheet.columns.at(sheet.columns.count)-originX),height=Math.min(800,sheet.rows.at(sheet.rows.count)-originY);
  return {width,height,originX,originY,anchor:{x:(x-originX)/width,y:(y-originY)/height},sheet,
    range:`${cellAddress(sheet.columns.locate(originX).index,sheet.rows.locate(originY).index)}:${cellAddress(sheet.columns.locate(originX+width-1).index,sheet.rows.locate(originY+height-1).index)}`};
}
export function worksheetMarker(view, rect) {
  const col=view.sheet.columns.locate(view.originX+rect.x),row=view.sheet.rows.locate(view.originY+rect.y);
  return {col:col.index,row:row.index,colOff:Math.round(col.offset*9525),rowOff:Math.round(row.offset*9525),width:Math.round(rect.width*9525),height:Math.round(rect.height*9525)};
}

export async function stampXlsx(workbook, sheet, marker, pngDataUrl) {
  if(!Object.values(marker).every(Number.isFinite)||marker.col<0||marker.col>=16384||marker.row<0||marker.row>=1048576||marker.width<=0||marker.height<=0||marker.colOff<0||marker.rowOff<0) throw new Error('Excel 印章位置无效。');
  // Re-load a compressed snapshot, so repeated exports never accumulate stamps.
  const zip=await JSZip.loadAsync(await workbook.zip.generateAsync({type:'uint8array'}));
  const read=async path=>xml(await zip.file(path).async('string'));
  const sheetDoc=await read(sheet.path),relsFile=relPath(sheet.path),rels=zip.file(relsFile)?await read(relsFile):emptyRels();
  const oldDrawing=first(sheetDoc.documentElement,'drawing');
  let drawing, drawingRels;
  if(oldDrawing) {
    const oldPath=internalTarget(rels,oldDrawing.getAttributeNS(R,'id'),sheet.path);
    if(!zip.file(oldPath)) throw new Error('工作表已有绘图缺失，无法保留原有对象。');
    drawing=await read(oldPath); drawingRels=zip.file(relPath(oldPath))?await read(relPath(oldPath)):emptyRels();
    // New drawing can live in a different directory: preserve original targets.
    for(const rel of children(drawingRels.documentElement,'Relationship')) if(attr(rel,'TargetMode')!=='External') rel.setAttribute('Target',`/${resolvePart(oldPath,attr(rel,'Target'))}`);
  } else { drawing=xml(`<xdr:wsDr xmlns:xdr="${D}" xmlns:a="${A}"/>`); drawingRels=emptyRels(); }
  let serial=1;
  while(zip.file(`xl/drawings/stamp${serial}.xml`)||zip.file(`xl/drawings/_rels/stamp${serial}.xml.rels`)||zip.file(`xl/media/stamp${serial}.png`)) serial++;
  const drawingPath=`xl/drawings/stamp${serial}.xml`,imagePath=`xl/media/stamp${serial}.png`;
  const imageId=nextId(drawingRels); addRel(drawingRels,imageId,'image',`/${imagePath}`);
  const pictureId=descendants(drawing,'cNvPr').reduce((max,n)=>Math.max(max,number(n,'id')),0)+1;
  const anchor=xml(`<xdr:oneCellAnchor xmlns:xdr="${D}" xmlns:a="${A}" xmlns:r="${R}"><xdr:from><xdr:col>${Math.trunc(marker.col)}</xdr:col><xdr:colOff>${Math.round(marker.colOff)}</xdr:colOff><xdr:row>${Math.trunc(marker.row)}</xdr:row><xdr:rowOff>${Math.round(marker.rowOff)}</xdr:rowOff></xdr:from><xdr:ext cx="${marker.width}" cy="${marker.height}"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${pictureId}" name="合同印章 ${pictureId}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="${imageId}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${marker.width}" cy="${marker.height}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>`);
  drawing.documentElement.appendChild(drawing.importNode(anchor.documentElement,true));
  if(oldDrawing) relationship(rels,oldDrawing.getAttributeNS(R,'id')).setAttribute('Target',`/${drawingPath}`);
  else {
    const id=nextId(rels);addRel(rels,id,'drawing',`/${drawingPath}`);
    const node=element(sheetDoc,S,'drawing'); node.setAttributeNS(R,'r:id',id);
    const after=new Set(['legacyDrawing','legacyDrawingHF','picture','oleObjects','controls','webPublishItems','tableParts','extLst']);
    sheetDoc.documentElement.insertBefore(node,children(sheetDoc.documentElement).find(n=>after.has(n.localName))||null);
  }
  const types=await read('[Content_Types].xml');
  types.documentElement.appendChild(element(types,C,'Override',{PartName:`/${drawingPath}`,ContentType:'application/vnd.openxmlformats-officedocument.drawing+xml'}));
  types.documentElement.appendChild(element(types,C,'Override',{PartName:`/${imagePath}`,ContentType:'image/png'}));
  if(!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(pngDataUrl)) throw new Error('印章图片格式无效。');
  zip.file(imagePath,pngDataUrl.split(',')[1],{base64:true});
  for(const [path,doc] of [[sheet.path,sheetDoc],[relsFile,rels],[drawingPath,drawing],[relPath(drawingPath),drawingRels],['[Content_Types].xml',types]]) zip.file(path,serializer.serializeToString(doc));
  return zip.generateAsync({type:'uint8array',compression:'DEFLATE',compressionOptions:{level:6}});
}

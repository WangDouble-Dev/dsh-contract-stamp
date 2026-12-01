// This is a worksheet placement preview, not an Excel print-layout engine.
// The exported workbook retains its original styles, drawings and print setup.
export function drawWorksheet(canvas, view) {
  const ctx=canvas.getContext('2d'),sheet=view.sheet;
  ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.save();ctx.scale(canvas.width/view.width,canvas.height/view.height);
  const left=sheet.columns.locate(view.originX).index,right=sheet.columns.locate(view.originX+view.width-1).index;
  const top=sheet.rows.locate(view.originY).index,bottom=sheet.rows.locate(view.originY+view.height-1).index;
  const merges=sheet.merges.filter(m=>m.from.col<=right&&m.to.col>=left&&m.from.row<=bottom&&m.to.row>=top),drawn=new Set();
  for(let row=top;row<=bottom;row++) for(let col=left;col<=right;col++) {
    if(!sheet.rows.size(row)||!sheet.columns.size(col))continue;
    const merge=merges.find(m=>col>=m.from.col&&col<=m.to.col&&row>=m.from.row&&row<=m.to.row);
    const c=merge?.from.col??col,r=merge?.from.row??row,key=`${c}:${r}`;
    if(drawn.has(key))continue;drawn.add(key);
    const x=sheet.columns.at(c)-view.originX,y=sheet.rows.at(r)-view.originY;
    const w=sheet.columns.at((merge?.to.col??c)+1)-sheet.columns.at(c),h=sheet.rows.at((merge?.to.row??r)+1)-sheet.rows.at(r);
    const cell=sheet.cells.get(key),style=cell?.style||{};
    ctx.fillStyle=style.fill||'#ffffff';ctx.fillRect(x,y,w,h);
    ctx.strokeStyle='#e3e8ed';ctx.lineWidth=.6;ctx.strokeRect(x,y,w,h);
    if(style.borders) {
      ctx.strokeStyle='#45515e';ctx.lineWidth=1;
      for(const [side,points] of Object.entries({top:[x,y,x+w,y],right:[x+w,y,x+w,y+h],bottom:[x,y+h,x+w,y+h],left:[x,y,x,y+h]}))if(style.borders[side]){ctx.beginPath();ctx.moveTo(points[0],points[1]);ctx.lineTo(points[2],points[3]);ctx.stroke();}
    }
    if(!cell?.text)continue;
    ctx.save();ctx.beginPath();ctx.rect(x+2,y+1,Math.max(0,w-4),Math.max(0,h-2));ctx.clip();
    const fontSize=style.fontSize||14.67;
    const font=String(style.font||'Calibri').replace(/["\\\r\n]/g,'');
    ctx.font=`${style.italic?'italic ':''}${style.bold?'bold ':''}${fontSize}px "${font}", "Microsoft YaHei", sans-serif`;
    ctx.fillStyle=style.color||'#222222';ctx.textBaseline='top';
    let lines=String(cell.text).split('\n');
    if(style.wrap){const wrapped=[];for(const line of lines){let current='';for(const char of [...line].slice(0,5000)){if(current&&ctx.measureText(current+char).width>w-6){wrapped.push(current);current='';}current+=char;}wrapped.push(current);}lines=wrapped;}
    const lineHeight=fontSize*1.2,total=lines.length*lineHeight;
    const startY=style.vertical==='top'?y+2:style.vertical==='center'?y+(h-total)/2:y+h-total-2;
    for(let i=0;i<lines.length&&i<200;i++) {
      const line=lines[i],textWidth=ctx.measureText(line).width;
      const align=style.align||(cell.numeric?'right':'left');
      ctx.fillText(line,align==='center'?x+(w-textWidth)/2:align==='right'?x+w-textWidth-3:x+3,startY+i*lineHeight);
    }
    ctx.restore();
  }
  ctx.restore();
}

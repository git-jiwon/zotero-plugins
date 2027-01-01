/* The reader panel: listen to the paper, a summary when it opens, a chat about
   it, and a paragraph-by-paragraph translation, all inside the Zotero reader.

   Where things live
   - The panel is an <aside> fixed to the right of the reader's own document
     (the same document the toolbar hook receives). Opening it moves #split-view
     over by the panel width; closing puts that back.
   - Text comes from pdf.js inside the reader (primary view's PDFViewerApplication)
     through StyleCustomPaperText, once per attachment, cached in the plugin's
     own folder keyed by file size and modification time. Without the extraction
     module, or when pdf.js cannot be reached, Zotero.PDFWorker.getFullText and the
     plain-text fallback in read-aloud.js stand in (no rectangles, so no highlight
     on the page; everything else works).
   - Nothing runs by itself except the opt-in summary (aiSummaryOnOpen). Every
     button that plays audio, calls an AI or a translator, or writes (memo, note,
     cache) says so with data-opens / data-writes; a button that only changes the
     view says data-safe="view". The self-check probe only measures: it presses
     nothing. unmarkedButtons() is the test of that contract. */
(function(root,factory){const api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;root.CustomStyleReaderAssist=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(root){
 'use strict';
 const HTML='http://www.w3.org/1999/xhtml',SVG='http://www.w3.org/2000/svg';
 /* The panel's width includes its rail (RAIL_WIDTH, the tabs down its outer edge), so the reading column inside is
    WIDTH - RAIL_WIDTH: 372 px by default and never under 280. The rail is icons alone (their names are the
    tooltips): 48 px, where icons over their names would take 72. */
 const RAIL_WIDTH=48,WIDTH=372+RAIL_WIDTH,MIN_WIDTH=280+RAIL_WIDTH,TOP=41,MAX_CHAT=200,CHAT_LIMIT=4000;
 // The PDF keeps at least this much of the reader's split area; below it the panel narrows, then folds to the rail.
 const MIN_PDF=360;
 /* The panel may stand at the foot of the reader, under the paper (setDock). Its height there, the least it
    takes, the strip of tabs it folds to, and the least height of paper it leaves; below that it folds to the strip. */
 const BOTTOM_H=340,BOTTOM_MIN=170,STRIP_H=48,MIN_PDF_H=200;
 // The translation column beside the paper: its width, the least it takes, and its three text sizes.
 const TC_WIDTH=440,TC_MIN=300,TC_SIZES=[15,17,19];
 // The panel's text buttons are pills; the button added to the reader's selection popup has the same corners.
 const BUTTON_RADIUS='999px';
 // The cached structure's own version: v2 is the extraction that reads the viewport itself (v1 often fell back to plain text).
 const STRUCT_VERSION=2,CACHE_PAPERS=200,CACHE_BYTES=100*1024*1024,STATE_PAPERS=5000,STATE_BYTES=300*1024*1024;
 const need=(name,file)=>root[name]||(typeof require==='function'?require(file):null);
 const clean=text=>String(text==null?'':text).replace(/\s+/g,' ').trim();
 // The extraction module (and the plain-text fallback) number pages from 0 and give rectangles as [x, y, w, h] from the top left of the page at scale 1.
 const PAGES_ARE_INDEXES=true;
 const PAGE_BASE=PAGES_ARE_INDEXES?1:0;
 const pageNumberOf=unit=>{const n=Number(unit&&unit.page);return Number.isFinite(n)?n+PAGE_BASE:null;};

 /* ---- talking to pdf.js in the reader's content compartment --------------
    pdf.js runs as content code; an object made here (chrome) cannot be read by it,
    so pdf.js destructuring {scale} from a chrome literal threw and every paper fell
    back to plain text. Nothing made here is handed to pdf.js any more except
    through toContent() (Cu.cloneInto, as Zotero's own reader code does), and the
    viewport is computed here from page.view and page.rotate instead of asking. */
 function toContent(value,win){
  const C=root.Components||globalThis.Components;
  try{if(C&&C.utils&&typeof C.utils.cloneInto==='function'&&win)return C.utils.cloneInto(value,win,{cloneFunctions:true});}catch(_){}
  return value;
 }
 /* What chrome code gets back from pdf.js is an Xray: a promise from content resolves, on the chrome side, to an
    Xray wrapper that shows none of pdf.js's own methods or fields (page.getTextContent was "not a function" in
    Zotero 9.0.6). Zotero's own reader code reaches content with .wrappedJSObject; Cu.waiveXrays does the same for
    any value. Everything read through a waived object is copied into plain chrome values before it is used. */
 function waive(value){
  if(value===null||value===undefined||(typeof value!=='object'&&typeof value!=='function'))return value;
  const C=root.Components||globalThis.Components;
  try{if(C&&C.utils&&typeof C.utils.waiveXrays==='function')return C.utils.waiveXrays(value);}catch(_){}
  try{return value.wrappedJSObject||value;}catch(_){return value;}
 }
 function contentFunction(fn,win){
  const C=root.Components||globalThis.Components;
  try{if(C&&C.utils&&typeof C.utils.exportFunction==='function'&&win)return C.utils.exportFunction(fn,win);}catch(_){}
  return fn;
 }
 /* pdf.js PageViewport at a scale, as numbers: the same matrix pdf.js builds (see PageViewport in pdf.mjs). */
 function viewportFor(view,rotate=0,{scale=1,userUnit=1}={}){
  const box=Array.from(view||[0,0,612,792]).map(Number),k=scale*(Number(userUnit)||1);
  const cx=(box[2]+box[0])/2,cy=(box[3]+box[1])/2;
  let r=((Number(rotate)||0)%360+360)%360;
  const [a,b,c,d]=r===90?[0,1,1,0]:r===180?[-1,0,0,1]:r===270?[0,-1,-1,0]:[1,0,0,-1];
  let ox,oy,width,height;
  if(a===0){ox=Math.abs(cy-box[1])*k;oy=Math.abs(cx-box[0])*k;width=(box[3]-box[1])*k;height=(box[2]-box[0])*k;}
  else{ox=Math.abs(cx-box[0])*k;oy=Math.abs(cy-box[1])*k;width=(box[2]-box[0])*k;height=(box[3]-box[1])*k;}
  return {width,height,rotation:r,scale,transform:[a*k,b*k,c*k,d*k,ox-a*k*cx-c*k*cy,oy-b*k*cx-d*k*cy]};
 }
 /* Rectangles from the extraction ([x, y, w, h], top left, scale 1, the page's own rotation) as boxes in percent
    of a live viewport (any zoom, any rotation the reader applies): back to PDF user space, then forward. */
 function overlayBoxes(rects,size,viewport){
  if(!size||!Array.isArray(size.transform)||!Array.isArray(rects))return [];
  const [a,b,c,d,e,f]=size.transform,det=a*d-b*c;if(!det)return [];
  const back=(vx,vy)=>[(d*(vx-e)-c*(vy-f))/det,(-b*(vx-e)+a*(vy-f))/det];
  const v=viewport&&Array.isArray(viewport.transform)&&viewport.width>0&&viewport.height>0?viewport:{transform:size.transform,width:size.width,height:size.height};
  const [A,B,C,D,E,F]=v.transform;
  const fwd=([x,y])=>[A*x+C*y+E,B*x+D*y+F];
  return rects.filter(r=>Array.isArray(r)&&r.length>=4).map(([x,y,w,h])=>{
   const pts=[[x,y],[x+w,y],[x,y+h],[x+w,y+h]].map(([px,py])=>fwd(back(px,py)));
   const xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]);
   const L=Math.min(...xs),T=Math.min(...ys),R=Math.max(...xs),Bm=Math.max(...ys);
   return {left:L/v.width*100,top:T/v.height*100,width:(R-L)/v.width*100,height:(Bm-T)/v.height*100};
  });
 }

 /* One band per line of the sentence.

    Drawn straight from the extraction, a sentence is a stack of rectangles that each hug their own run of
    glyphs: they start and end a pixel apart, their heights differ where a superscript or an italic sits, and
    the eye reads that as a ragged block (the reader, 2026-10-11: "미세하게 안맞잖아 블럭이"). Here the boxes of
    one line are merged into a single band, the bands are given the line's own height, edges that are within a
    hair of each other are pulled onto the same pixel, and everything is snapped to whole pixels of the page as
    it is shown. Boxes far apart on the same line -- the two columns of a paper -- are left as separate bands.

    `view` is the viewport the boxes are drawn in ({width, height} in pixels); the boxes are in percent of it. */
 function mergeBands(boxes,view){
  const W=Number(view&&view.width)||0,H=Number(view&&view.height)||0;
  if(!Array.isArray(boxes)||boxes.length<1||!(W>0)||!(H>0))return Array.isArray(boxes)?boxes:[];
  const px=boxes.map(b=>({l:b.left/100*W,t:b.top/100*H,r:(b.left+b.width)/100*W,b:(b.top+b.height)/100*H}))
   .filter(b=>b.r>b.l&&b.b>b.t)
   .sort((x,y)=>x.t-y.t||x.l-y.l);
  if(!px.length)return [];
  // Same line: the two boxes overlap vertically by more than half of the shorter one.
  const lines=[];
  for(const box of px){
   const line=lines[lines.length-1];
   if(line){
    const over=Math.min(line.b,box.b)-Math.max(line.t,box.t);
    if(over>0.5*Math.min(line.b-line.t,box.b-box.t)){line.t=Math.min(line.t,box.t);line.b=Math.max(line.b,box.b);line.parts.push(box);continue;}
   }
   lines.push({t:box.t,b:box.b,parts:[box]});
  }
  const out=[];
  for(const line of lines){
   const height=line.b-line.t;
   line.parts.sort((x,y)=>x.l-y.l);
   // A word space joins; the gutter between two columns does not.
   const gapMax=height*0.9;
   const runs=[];
   for(const part of line.parts){
    const last=runs[runs.length-1];
    if(last&&part.l-last.r<=gapMax){last.r=Math.max(last.r,part.r);continue;}
    runs.push({l:part.l,r:part.r});
   }
   for(const run of runs)out.push({l:run.l,r:run.r,t:line.t,b:line.b});
  }
  // Every band gets the sentence's usual line height, so one with a superscript is not taller than its neighbours.
  const heights=out.map(b=>b.b-b.t).sort((x,y)=>x-y);
  const median=heights[Math.floor(heights.length/2)];
  for(const band of out){
   const h=band.b-band.t;
   if(median>0&&Math.abs(h-median)<=median*0.35){const mid=(band.t+band.b)/2;band.t=mid-median/2;band.b=mid+median/2;}
  }
  /* A glyph's rectangle is its font box, and a font box has more air over the capitals than under the
     baseline, so a band drawn straight on it sits high on the words (the reader, 2026-10-13: "형광위치
     살짝 아래로 내려야될거같은데"). The whole band is moved down a fourteenth of a line, which puts the
     text in the middle of its own highlight without changing how tall the band is. */
  const DROP=0.07;
  for(const band of out){const h=band.b-band.t;band.t+=h*DROP;band.b+=h*DROP;}
  // Edges a hair apart become the same edge, and the band is given a little air around the glyphs.
  const SNAP=2.5,PAD=1.5;
  for(const side of ['l','r']){
   const values=out.map(b=>b[side]).sort((x,y)=>x-y);
   const groups=[];
   for(const value of values){
    const last=groups[groups.length-1];
    if(last&&value-last[last.length-1]<=SNAP)last.push(value);else groups.push([value]);
   }
   for(const group of groups){
    const to=side==='l'?Math.min(...group):Math.max(...group);
    for(const band of out)if(group.includes(band[side]))band[side]=to;
   }
  }
  return out.map(band=>{
   const l=Math.round(band.l-PAD),r=Math.round(band.r+PAD),t=Math.round(band.t),b=Math.round(band.b);
   return {left:l/W*100,top:t/H*100,width:Math.max(1,r-l)/W*100,height:Math.max(1,b-t)/H*100};
  });
 }

 /* A point on the page element (fractions of its box) in the extraction's page space: the page element shows the
    live viewport (the reader's zoom and its own rotation), so the point goes back through that viewport to PDF user
    space and forward through the extraction's viewport. Without a live viewport the page is taken as unturned. */
 function pointToPage(fx,fy,live,size){
  if(!size||!(size.width>0))return null;
  const ok=v=>v&&Array.isArray(v.transform)&&v.transform.length>=6&&v.width>0&&v.height>0;
  if(!ok(live)||!Array.isArray(size.transform))return [fx*size.width,fy*size.height];
  const [a,b,c,d,e,f]=live.transform.map(Number),det=a*d-b*c;if(!det)return [fx*size.width,fy*size.height];
  const vx=fx*live.width,vy=fy*live.height;
  const ux=(d*(vx-e)-c*(vy-f))/det,uy=(-b*(vx-e)+a*(vy-f))/det;
  const [A,B,C,D,E,F]=size.transform.map(Number);
  return [A*ux+C*uy+E,B*ux+D*uy+F];
 }

 /* A box drawn on the reader's document, placed on one page of the view inside it. `frame` is the view's iframe as
    the reader's document sees it (null: the same origin); `pages` are the page boxes in the iframe's own viewport
    ({page, rect}). The page is the one under the middle of the box, else the one the box covers most. The box is
    clipped to that page and returned as fractions of the page's box; null when it touches no page. */
 function regionOnPage(box,frame,pages){
  const ox=frame?Number(frame.left)||0:0,oy=frame?Number(frame.top)||0:0;
  const b={left:box.left-ox,top:box.top-oy,right:box.right-ox,bottom:box.bottom-oy};
  const cx=(b.left+b.right)/2,cy=(b.top+b.bottom)/2;
  let best=null,most=0;
  for(const p of pages||[]){
   const r=p&&p.rect;if(!r||!(r.width>0&&r.height>0))continue;
   const w=Math.min(b.right,r.right)-Math.max(b.left,r.left),h=Math.min(b.bottom,r.bottom)-Math.max(b.top,r.top);
   if(!(w>0&&h>0))continue;
   const score=w*h*(cx>=r.left&&cx<=r.right&&cy>=r.top&&cy<=r.bottom?1e6:1);
   if(score>most){best=p;most=score;}
  }
  if(!best)return null;
  const r=best.rect,l=Math.max(b.left,r.left),t=Math.max(b.top,r.top),rt=Math.min(b.right,r.right),bt=Math.min(b.bottom,r.bottom);
  return {page:best.page,fx0:(l-r.left)/r.width,fy0:(t-r.top)/r.height,fx1:(rt-r.left)/r.width,fy1:(bt-r.top)/r.height,pageWidth:r.width,pageHeight:r.height};
 }
 /* That box in the pixels of a rendering of the page (`canvas`: its width and height), and in the extraction's page
    space (`space`: [x, y, w, h], top left, scale 1) when the page's size is known. The page on screen may be shown
    turned: the live viewport takes the box back to the page as pdf.js draws it. */
 function regionPixels(region,canvas,size,live){
  let space=null,x0=region.fx0*canvas.width,y0=region.fy0*canvas.height,x1=region.fx1*canvas.width,y1=region.fy1*canvas.height;
  if(size&&size.width>0&&size.height>0){
   const a=pointToPage(region.fx0,region.fy0,live,size),b=pointToPage(region.fx1,region.fy1,live,size);
   if(a&&b){
    space=[Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.abs(b[0]-a[0]),Math.abs(b[1]-a[1])];
    const sx=canvas.width/size.width,sy=canvas.height/size.height;
    x0=space[0]*sx;y0=space[1]*sy;x1=x0+space[2]*sx;y1=y0+space[3]*sy;
   }
  }
  const x=Math.max(0,Math.min(canvas.width-1,Math.round(x0))),y=Math.max(0,Math.min(canvas.height-1,Math.round(y0)));
  return {x,y,width:Math.max(1,Math.min(canvas.width-x,Math.round(x1-x0))),height:Math.max(1,Math.min(canvas.height-y,Math.round(y1-y0))),space};
 }
 /* Zotero's order key of an annotation: page | characters before it | distance from the top of the page. */
 const sortIndexFor=(pageIndex,top)=>[String(Math.max(0,Math.round(Number(pageIndex)||0))).padStart(5,'0'),'000000',String(Math.max(0,Math.min(99999,Math.round(Number(top)||0)))).padStart(5,'0')].join('|');

 /* Find tight non-white content bounds of an RGBA pixel buffer (stride 2-3px for speed).
    Returns {x, y, width, height} only when cropping removes >= minShrink (12%) of wasted PDF
    page margins while keeping at least 22% width and 18% height — so full-bleed figures,
    dark slides, or sparse pages are never over-cropped. */
 function findContentBounds(data,w,h,{pad=14,threshold=246,minShrink=0.12}={}){
  if(!data||!(w>32)||!(h>32)||data.length<w*h*4)return null;
  const step=w*h>1.6e6?3:2;
  let minX=w,minY=h,maxX=-1,maxY=-1;
  for(let y=0;y<h;y+=step){
   const row=y*w*4;
   for(let x=0;x<w;x+=step){
    const i=row+x*4;
    if(data[i+3]<20)continue;
    if(data[i]<threshold||data[i+1]<threshold||data[i+2]<threshold){
     if(x<minX)minX=x;if(x>maxX)maxX=x;
     if(y<minY)minY=y;if(y>maxY)maxY=y;
    }
   }
  }
  if(maxX<=minX||maxY<=minY)return null;
  const x0=Math.max(0,minX-pad),y0=Math.max(0,minY-pad);
  const x1=Math.min(w,maxX+pad+step),y1=Math.min(h,maxY+pad+step);
  const cw=x1-x0,ch=y1-y0;
  if(cw<w*0.22||ch<h*0.18)return null;
  if(cw*ch>=w*h*(1-minShrink))return null;
  return {x:x0,y:y0,width:cw,height:ch};
 }
 function trimCanvasWhitespace(canvas,doc,opts={}){
  if(!canvas||!(canvas.width>32)||!(canvas.height>32))return false;
  try{
   const ctx=canvas.getContext&&canvas.getContext('2d');
   if(!ctx||typeof ctx.getImageData!=='function')return false;
   const img=ctx.getImageData(0,0,canvas.width,canvas.height);
   const b=findContentBounds(img&&img.data,canvas.width,canvas.height,opts);
   if(!b)return false;
   const owner=doc||canvas.ownerDocument;
   if(!owner||typeof owner.createElementNS!=='function')return false;
   const tmp=owner.createElementNS(HTML,'canvas');
   tmp.width=b.width;tmp.height=b.height;
   const tctx=tmp.getContext&&tmp.getContext('2d');
   if(!tctx)return false;
   tctx.drawImage(canvas,b.x,b.y,b.width,b.height,0,0,b.width,b.height);
   canvas.width=b.width;canvas.height=b.height;
   ctx.clearRect(0,0,b.width,b.height);
   ctx.drawImage(tmp,0,0);
   try{tmp.width=tmp.height=0;}catch(_){}
   return true;
  }catch(_){return false;}
 }
 function isEditableTarget(target){
  if(!target)return false;
  try{
   const tag=String(target.nodeName||'').toUpperCase();
   if(/^(INPUT|TEXTAREA|SELECT)$/.test(tag))return true;
   if(typeof target.getAttribute==='function'&&target.getAttribute('contenteditable')==='true')return true;
   if(typeof target.closest==='function'&&target.closest('[contenteditable="true"]'))return true;
  }catch(_){}
  return false;
 }

 /* ---- small DOM helpers ------------------------------------------------- */
 const ICONS={
  play:['M8 5.5v13l10-6.5z'],pause:['M9 6v12','M15 6v12'],prev:['M15 6l-6 6 6 6'],next:['M9 6l6 6-6 6'],
  sectionPrev:['M12 6l-6 6 6 6','M19 6l-6 6 6 6'],sectionNext:['M5 6l6 6-6 6','M12 6l6 6-6 6'],
  close:['M6 6l12 12','M18 6L6 18'],more:['M5 12a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0-2.4 0','M10.8 12a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0-2.4 0','M16.6 12a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0-2.4 0'],
  textSize:['M3 18l5.5-13 5.5 13','M5 13.5h7','M15 18l3-7.5 3 7.5','M16.1 15.5h3.8'],copy:['M9 9h11v11H9z','M5 15V5h10'],note:['M6 4h9l3 3v13H6z','M9 12h6','M9 16h6'],
  refresh:['M20 12a8 8 0 1 1-2.3-5.6','M20 4v5h-5'],send:['M4 12l16-8-6 16-3-7z'],stop:['M7 7h10v10H7z'],trash:['M5 7h14','M10 7V5h4v2','M7 7l1 12h8l1-12'],
  pencil:['M5 19l1-4L15.5 5.5a2.1 2.1 0 0 1 3 3L9 18z','M13.5 7.5l3 3'],checks:['M4 7.5l2 2 3.5-3.5','M4 15.5l2 2 3.5-3.5','M13 8.5h7','M13 16.5h7'],check:['M6.5 12.5l3.5 3.5 7.5-8'],
  headphones:['M4 14v-2a8 8 0 0 1 16 0v2','M4 14h3v5H5a1 1 0 0 1-1-1z','M20 14h-3v5h2a1 1 0 0 0 1-1z'],
  translate:['M4 6h9','M8.5 4v2','M6 6c0 4 3 7 6 8','M12 6c-1 4-4 7-7 8','M13 20l4-9 4 9','M14.5 17h5'],
  message:['M5 5h14v10H10l-4 4v-4H5z'],list:['M5 7h14','M5 12h14','M5 17h9'],caret:['M7 10l5 5 5-5'],panel:['M4 5h16v14H4z','M15 5v14'],
  collapse:['M13 6l6 6-6 6','M6 6l6 6-6 6'],expand:['M11 6l-6 6 6 6','M18 6l-6 6 6 6'],
  noteAdd:['M6 3h8l4 4v14H6z','M14 3v4h4','M12 11v6','M9 14h6'],
  figure:['M4 5h16v14H4z','M8.6 11.1a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2','M4 17l5-4.2 3.2 2.4L15.6 12 20 15.6'],
  nav:['M4 5h16v14H4z','M9 5v14','M4 10h5','M4 14h5'],
  expand2:['M15 3h6v6','M9 21H3v-6','M21 3l-7 7','M3 21l7-7'],
  grip:['M20 11l-9 9','M20 16l-4 4'],
  pin:['M12 17v5','M9 4h6l-1 6 3 3v2H7v-2l3-3z'],
  splitH:['M4 5h16v14H4z','M4 13h16'],
  dockBottom:['M4 5h16v14H4z','M4 14h16','M8 16.5h8'],dockEnd:['M4 5h16v14H4z','M14 5v14','M16.5 9v6'],
  foldDown:['M6 6l6 6 6-6','M6 12l6 6 6-6'],foldUp:['M6 18l6-6 6 6','M6 12l6-6 6 6'],
  splitV:['M4 5h16v14H4z','M12 5v14'],
  zoomIn:['M11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12z','M20 20l-4.2-4.2','M11 8v6','M8 11h6'],
  zoomOut:['M11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12z','M20 20l-4.2-4.2','M8 11h6'],
  highlight:['M5 20h14','M9 16l-1-4 8-8 4 4-8 8z','M8 12l4 4'],
  crop:['M4 9V5h4','M16 5h4v4','M20 15v4h-4','M8 19H4v-4','M12 9v6','M9 12h6'],
  bulb:['M9 18h6','M10 21h4','M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.3 1.1 2.2h5c0-.9.4-1.6 1.1-2.2A6 6 0 0 0 12 3z'],
  comment:['M4 5h16v11H11l-4 4v-4H4z','M8 9h8','M8 12h5'],
  quote:['M10 7H6v5h4v2a3 3 0 0 1-3 3','M18 7h-4v5h4v2a3 3 0 0 1-3 3'],
  quiz:['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z','M9.6 9.5a2.5 2.5 0 1 1 3.6 2.2c-.8.5-1.2 1-1.2 1.8','M12 17h.01'],
  speaker:['M4 9.5h3.5L12 6v12l-4.5-3.5H4z','M15.5 9.5a3.5 3.5 0 0 1 0 5','M18 7a7 7 0 0 1 0 10'],
  book:['M5 5.5A2.5 2.5 0 0 1 7.5 3H19v15H7.5A2.5 2.5 0 0 0 5 20.5z','M5 20.5A2.5 2.5 0 0 1 7.5 18H19v3H7.5'],
  up:['M7 14l5-5 5 5'],down:['M7 10l5 5 5-5'],
  fitHeight:['M7 3.5h10v17H7z','M12 7.5v9','M9.8 9.7 12 7.5l2.2 2.2','M9.8 14.3 12 16.5l2.2-2.2'],
  // A card with a title band, a line of text and three bars (인포그래픽).
  infographic:['M4 4h16v16H4z','M4 8.5h16','M7.5 12h9','M8 19v-3.5','M12 19v-5','M16 19v-2']
 };
 function icon(doc,name,size=16){
  const svg=doc.createElementNS(SVG,'svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('width',String(size));svg.setAttribute('height',String(size));
  svg.setAttribute('fill','none');svg.setAttribute('stroke','currentColor');svg.setAttribute('stroke-width','1.8');svg.setAttribute('stroke-linecap','round');svg.setAttribute('stroke-linejoin','round');svg.setAttribute('aria-hidden','true');
  for(const d of ICONS[name]||[]){const p=doc.createElementNS(SVG,'path');p.setAttribute('d',d);svg.appendChild(p);}
  return svg;
 }
 function el(doc,tag,props={},parent=null){
  const n=doc.createElementNS(HTML,tag);
  for(const[k,v]of Object.entries(props)){
   if(v===undefined||v===null||v===false)continue;
   if(k==='class')n.setAttribute('class',v);else if(k==='text')n.textContent=v;else n.setAttribute(k,v===true?'':String(v));
  }
  if(parent)parent.appendChild(n);return n;
 }
 /* Every button says what pressing it does to the world. */
 const MARKS=['data-safe','data-opens','data-writes'];
 const unmarkedButtons=container=>[...container.querySelectorAll('button')].filter(b=>!MARKS.some(m=>b.hasAttribute(m)));
 const pressable=container=>[...container.querySelectorAll('button')].filter(b=>b.hasAttribute('data-opens')||b.hasAttribute('data-writes'));

 /* Keys for our player: Option(Alt)+Shift with K (play/pause; Space too), J (previous sentence) and L (next), the
    layout video players use. Zotero has no binding there (reader.js KeyboardManager takes R/L, H, S, digits, and
    Space and Alt(+Shift)+←/→ while its own Read Aloud runs; zoteroPane.js takes Cmd/Ctrl chords and Cmd+Option+←/→;
    its configurable keys are Cmd/Ctrl+Shift+letter). Matched by event.code, since Option changes event.key on a Mac.
    Never in a text box or a form control, and never while an input method is composing. */
 function shortcutOf(event){
  if(!event||event.repeat||event.isComposing||!event.altKey||!event.shiftKey||event.ctrlKey||event.metaKey)return null;
  const target=event.target;let tag='',editable=false;
  try{tag=String(target&&target.nodeName||'').toUpperCase();editable=!!(target&&typeof target.getAttribute==='function'&&target.getAttribute('contenteditable')==='true');}catch(_){}
  if(editable||/^(INPUT|TEXTAREA|SELECT)$/.test(tag))return null;
  return {KeyK:'toggle',Space:'toggle',KeyJ:'prev',KeyL:'next',KeyE:'snip'}[String(event.code||'')]||null;
 }
 const KEY_HINTS={mac:{toggle:'⌥⇧K',prev:'⌥⇧J',next:'⌥⇧L',snip:'⌥⇧E'},other:{toggle:'Alt+Shift+K',prev:'Alt+Shift+J',next:'Alt+Shift+L',snip:'Alt+Shift+E'}};

 /* ---- what the voice menu remembers of this Mac's own voices ----
    A list once given stands for ten minutes, so a bridge too busy to answer -- baking a paper, every
    core taken -- does not empty the voice menu; a bridge really gone loses its voices once the ten
    minutes are up. A failed look is tried again sooner than a good one. */
 const VOICES_FRESH=60000,VOICES_RETRY=10000,VOICES_KEEP=600000;
 const voicesFresh=(last,at)=>!!last&&at-last.at<(last.value?VOICES_FRESH:VOICES_RETRY);
 function voiceCache(last,value,at){
  if(value)return {at,good:at,value};
  if(last&&last.value&&at-last.good<VOICES_KEEP)return {at,good:last.good,value:last.value};
  return {at,good:0,value:null};
 }

 /* A short Markdown (headings, bullets, **bold**) as DOM nodes, never as HTML. A
    "(Results, p. 4)" becomes a button that calls onPage(4). */
 function renderMarkdown(doc,parent,text,{pages=0,onPage=null}={}){
  const PC=need('CustomStylePaperChat','./paper-chat.js');
  parent.replaceChildren();
  const inline=(host,source)=>{
   const parts=String(source).split(/(\*\*[^*]+\*\*)/);
   for(const part of parts){
    const bold=/^\*\*([^*]+)\*\*$/.exec(part),body=bold?bold[1]:part;if(!body)continue;
    const holder=bold?el(doc,'strong',{},host):host;
    for(const seg of PC.linkCitations(body,{pages})){
     if(seg.type==='cite'&&onPage){const b=el(doc,'button',{type:'button','class':'sc-ra-cite','data-safe':'view','data-page':seg.page,text:seg.text,title:'p. '+seg.page},holder);b.addEventListener('click',()=>onPage(seg.page));}
     else holder.appendChild(doc.createTextNode(seg.text));
    }
   }
  };
  let list=null;
  for(const raw of String(text==null?'':text).split(/\r?\n/)){
   const line=raw.trimEnd();if(!line.trim()){list=null;continue;}
   let m;
   if((m=/^\s{0,3}#{1,4}\s+(.*)$/.exec(line))){list=null;inline(el(doc,'h4',{'class':'sc-ra-h'},parent),m[1].replace(/\*+/g,''));}
   else if((m=/^\s*(?:[-*•]|\d+[.)])\s+(.*)$/.exec(line))){if(!list)list=el(doc,'ul',{'class':'sc-ra-list'},parent);inline(el(doc,'li',{},list),m[1]);}
   else{list=null;inline(el(doc,'p',{},parent),line.trim());}
  }
  return parent;
 }

 function create({Zotero:Z,runtime}){
  const RA=need('CustomStyleReadAloud','./read-aloud.js'),PC=need('CustomStylePaperChat','./paper-chat.js'),TR=need('CustomStylePaperTranslate','./paper-translate.js');
  const FIG=need('CustomStyleReaderFigures','./reader-figures.js');
  // The dictionary of a selection, and how a selection is read across line breaks.
  const DICT=need('CustomStyleDictionary','./dictionary.js');
  // 인포그래픽 of a selection: the question, the reading of the answer and the card.
  const IG=need('CustomStyleInfographic','./infographic.js');
  // The panel's own words, selected: what is copied and the menu beside them.
  const PT=need('CustomStylePanelText','./panel-text.js');
  const t=value=>typeof runtime.t==='function'?runtime.t(value):value;
  const T=(key,...values)=>t(key).replace(/\{(\d+)\}/g,(m,i)=>values[Number(i)]);
  const log=error=>{try{Z.logError?.(error);}catch(_){}};
  // A message this plugin wrote for its reader is shown as written; only transport errors go through the generic wording (whose 429 means a daily quota).
  const describe=error=>{if(error&&error.own)return t(String(error.message));const fail=root.CustomStyleFailures;return t(fail?fail.describe(error):String(error&&error.message||error));};
  const paperText=()=>root.StyleCustomPaperText||RA.fallbackPaperText;
  /* The reader toolbar's buttons per reader: a tab's toolbar is made before its panel, so the session finds them here
     when it is made, and a press on its tiles shows on them from the start. */
  const toolbars=new WeakMap();
  const sessions=new Map();let stopped=false,cssPromise=null,sequence=0,probing=0,guard=null;
  // The text selected in each reader while its selection popup is open: what the dictionary's key looks up.
  const selections=new WeakMap();
  // The words selected in the panel (panel-text.js), made once with what this module lends it.
  let texts=null;
  // Readers a live self-check opened for itself: sync() leaves them alone, so no ordinary session (one that may save) is made.
  const reserved=new WeakSet();
  const setting=(key,fallback)=>{try{const v=runtime.getSetting(key);return v===undefined||v===null?fallback:v;}catch(_){return fallback;}};
  /* The answer language: "auto" (the default) follows the panel's own language, so an English panel gets English
     summaries; a person who chose Korean or English keeps it. */
  const language=()=>{const v=setting('aiLanguage','auto');if(v&&v!=='auto')return v;try{return runtime.i18n&&typeof runtime.i18n.isKorean==='function'&&runtime.i18n.isKorean()?'Korean':'English';}catch(_){return 'English';}};
  /* A wait that the job's Stop ends at once. The work behind it (the paper's text, which other features share)
     goes on; only this job stops waiting for it. */
  const cancelledError=()=>Object.assign(new Error('중지했습니다.'),{code:'cancelled',own:true});
  const untilCancelled=(promise,tok)=>new Promise((resolve,reject)=>{
   if(tok&&tok.cancelled){reject(cancelledError());return;}
   const off=tok?tok.onCancel(()=>reject(cancelledError())):()=>{};
   Promise.resolve(promise).then(v=>{off();resolve(v);},e=>{off();reject(e);});
  });
  const isCancel=(error,tok)=>!!(tok&&tok.cancelled)||!!(error&&error.code==='cancelled');
  /* What an AI result was made with: model, language, server and prompt revision. Taken in the same tick as the
     request starts (assist.js resolves its own config synchronously then), and filed under it on completion. */
  const endpointTag=()=>{const e=String(runtime.pref('aiEndpoint','')||'').trim();return e?TR.hash(e).slice(0,8):'bridge';};
  const ASSIST=need('CustomStyleAssist','./assist.js')||{};
  /* The command that installs the AI bridge and its voices on this computer, for the messages that ask for it: assist.js
     decides it (install.ps1 through PowerShell on Windows, install.sh elsewhere). Windows also keeps its own system
     voices somewhere else than a Mac does. */
  const installCmd=()=>{try{if(typeof ASSIST.installCommand==='function')return ASSIST.installCommand(Z);}catch(_){}return 'bridge/install.sh';};
  const onWindows=()=>{try{return Z.isWin===true;}catch(_){return false;}};
  // Where the settings install the bridge (Windows and macOS), a message sends the reader to their button.
  const setupHere=()=>{try{return Z.isWin===true||Z.isMac===true;}catch(_){return false;}};
  /* The model an answer is filed under. With an address in the settings that is the model box. With the local bridge
     it is the box too while 로컬 AI 모델 and 추론 수준 are both on 자동 (so what was saved before those settings
     existed is still found), and "opus·high" once either is chosen: another model or level is another answer. */
  const modelTag=()=>{
   const typed=String(runtime.pref('aiModel','')).trim();
   try{
    if(String(runtime.pref('aiEndpoint','')||'').trim()||typeof ASSIST.bridgeChoice!=='function')return typed;
    if(String(runtime.pref('aiLocalModel','auto')||'auto')==='auto'&&String(runtime.pref('aiEffort','auto')||'auto')==='auto')return typed;
    const chosen=ASSIST.bridgeChoice((key,fallback)=>runtime.pref(key,fallback));
    return chosen.model+(chosen.effort?'·'+chosen.effort:'');
   }catch(_){return typed;}
  };
  const aiSettings=()=>({model:modelTag(),language:language(),endpoint:endpointTag(),rev:String(PC.PROMPT_REVISION||'1')});
  /* What the local bridge is asked for, in a few words: "opus · 추론 높음". '' for an address in the settings. */
  const EFFORT_LABEL={low:'낮음',medium:'보통',high:'높음',xhigh:'매우 높음',max:'최대'};
  const localAI=()=>{try{return runtime.assist&&typeof runtime.assist.local==='function'?runtime.assist.local():null;}catch(_){return null;}};
  const LOCAL_NAMES={claude:'Claude Sonnet',sonnet:'Claude Sonnet',opus:'Claude Opus',haiku:'Claude Haiku',fable:'Claude Fable',chatgpt:'ChatGPT',codex:'ChatGPT'};
  /* A ChatGPT model picked from the bridge's list is named under ChatGPT: by the name the bridge's latest
     list gives it (GPT-6.2-Sol, as the menu says), by its id before a list has come or once it names it no more. */
  const codexNames=new Map();
  // The names a ChatGPT model is asked for by: the settings' own two, and those of the bridge's list.
  const CHATGPT_NAME=/^(?:(?:chatgpt|codex)(?:$|-)|gpt-|o\d)/;
  const localName=m=>LOCAL_NAMES[m]||(CHATGPT_NAME.test(String(m))?'ChatGPT · '+(codexNames.get(String(m).toLowerCase())||m):m);
  const localLine=()=>{const l=localAI();return l?localName(l.model)+(l.effort?' · '+T('추론 {0}',t(EFFORT_LABEL[l.effort]||l.effort)):''):'';};
  // What a saved answer was filed under ("opus·high"), in the same words.
  const tagLabel=tag=>{const [m,e]=String(tag||'').split('·');return m?localName(m)+(e?' · '+T('추론 {0}',t(EFFORT_LABEL[e]||e)):''):'';};
  /* A bridge installed before 1.3.0 takes the request and ignores the reasoning level and the newer model names
     without a word. Said where an answer is asked for, and only when a setting it ignores has been chosen. */
  const bridgeNotice=()=>{
   const l=localAI();if(!l||l.current)return '';
   const named=!/^(?:claude|sonnet|opus|haiku|chatgpt|codex)$/.test(String(l.model||''));
   return l.effort||named?t(setupHere()?'설치된 AI 브리지가 오래되어 추론 수준과 일부 모델 설정이 적용되지 않습니다. Zotero 설정 → Zotelier → 번역·AI에서 ‘AI 브리지 설치·업데이트’를 누르세요.':'설치된 AI 브리지가 오래되어 추론 수준과 일부 모델 설정이 적용되지 않습니다. 플러그인 폴더의 bridge 설치 스크립트를 다시 실행하세요.'):'';
  };
  const summaryKeyOf=a=>[a.model,a.language,a.endpoint,a.rev].join('|');
  /* Which account of the local bridge answered (it says so in a header, assist.js keeps it): 'claude', 'codex' for a
     ChatGPT model, or for Claude's when it could not (its limit, or an error), or null for an address in the settings. */
  const answeredBy=()=>{try{const s=runtime.assist&&typeof runtime.assist.status==='function'?runtime.assist.status():null;return s&&s.source==='bridge'&&(s.provider==='claude'||s.provider==='codex')?s.provider:null;}catch(_){return null;}};
  const BRIDGE_LABEL=(need('CustomStyleAssist','./assist.js')||{}).BRIDGE_LABEL||{claude:'Claude 계정 (이 컴퓨터)',codex:'ChatGPT 계정 (이 컴퓨터)'};
  const accountName=by=>by&&BRIDGE_LABEL[by]?t(BRIDGE_LABEL[by]):'';
  // Of a saved answer. Shared with the reader's other computers, it may not be "this computer's" that answered.
  const byLabel=by=>together()?accountName(by).replace(/\s*\([^()]*\)$/,''):accountName(by);
  /* Said under an answer when ChatGPT stood in: its account answered what was asked of Claude. Asked of a ChatGPT
     model, it answered as asked and there is nothing to say. The answer's own model tells (modelTag). */
  const FALLBACK_NOTE='Claude가 답하지 못해 ChatGPT 계정이 대신 답했습니다';
  const stoodIn=m=>m.by==='codex'&&!CHATGPT_NAME.test(String(m.model||'').toLowerCase().split('·')[0].trim());
  const owner=(runtime.id||'style-custom')+'/reader-assist-'+Math.random().toString(36).slice(2);

  /* ---- the plugin's own cache folder ------------------------------------ */
  const io=()=>runtime.io||(typeof IOUtils!=='undefined'?IOUtils:null);
  const paths=()=>runtime.paths||(typeof PathUtils!=='undefined'?PathUtils:null);
  const folder=()=>paths().join(Z.DataDirectory.dir,'style-custom-reader');
  const safeName=name=>/^[\w.-]{1,80}$/.test(name)?name:null;
  // Characters in one file. A character takes three bytes at the most, so whatever was saved can be read back.
  const FILE_MOST=14*1024*1024;
  /* The saved work of a paper (.state) that is in its file and could not be read, by name. What is saved next does not take
     its place: the file is put aside first, under a name of its own. */
  const unread=new Map();
  const putAside=(name,file)=>{
   const moved=unread.get(name)||(async()=>{
    if(await io().exists(file))await io().move(file,paths().join(folder(),name.replace(/\.state$/,'.unread-'+Date.now()+'.state.json')));
    unread.delete(name);
   })();
   unread.set(name,moved);moved.catch(()=>{unread.set(name,null);});
   return moved;
  };
  const store={
   unread:name=>unread.has(name),
   async read(name,{touch=true}={}){
    try{
     const file=safeName(name)&&paths().join(folder(),name+'.json');if(!file||!await io().exists(file))return null;
     if((await io().stat(file)).size>FILE_MOST*3)throw new Error(name+' is too large to read');
     const value=JSON.parse(await io().readUTF8(file));
     unread.delete(name);
     // A read is a use: the cache drops the least recently used papers. A self-check's read is not a use and writes nothing.
     // A live check counts every write anyone makes, including the touch of a reader the user left open.
     if(touch&&!guard)try{if(io().setModificationTime)await io().setModificationTime(file);}catch(_){}
     return value;
    }catch(error){log(error);if(/\.state$/.test(name))unread.set(name,null);return null;}
   },
   async write(name,value){
    try{
     const file=safeName(name)&&paths().join(folder(),name+'.json');if(!file)return false;
     const text=JSON.stringify(value);if(text.length>FILE_MOST)return false;
     await io().makeDirectory?.(folder(),{ignoreExisting:true,createAncestors:true});
     if(unread.has(name))await putAside(name,file);
     await io().writeUTF8(file,text,{tmpPath:file+'.tmp'});return true;
    }catch(error){log(error);return false;}
   },
   async remove(name){try{const file=safeName(name)&&paths().join(folder(),name+'.json');if(file&&await io().exists(file))await io().remove(file);}catch(error){log(error);}}
  };
  /* The panel's width counts its rail. A width saved without it (the reading column alone) gains the rail once. */
  const uiState=()=>{
   const s=runtime.cache.readerAssist||(runtime.cache.readerAssist={});
   if(s.layout!==2){if(Number(s.width)>0)s.width=Math.round(Number(s.width))+RAIL_WIDTH;s.layout=2;}
   return s;
  };
  const persistUI=()=>{runtime.dirty=true;try{runtime.scheduleFlush?.(3000);}catch(_){}};

  /* ---- what the reader is showing --------------------------------------- */
  const coreOf=reader=>reader&&reader._internalReader;
  const stats=reader=>coreOf(reader)?._state?.primaryViewStats||{};
  const currentPage=reader=>{const p=stats(reader).pageIndex;return Number.isInteger(p)&&p>=0?p+1:null;};
  const pageCount=reader=>{const n=stats(reader).pagesCount;return Number.isInteger(n)&&n>0?n:0;};
  // The reader's views: the primary one, and the second pane of a split view.
  const viewOf=(reader,which='primary')=>coreOf(reader)?.[which==='secondary'?'_secondaryView':'_primaryView'];
  const viewerWindow=(reader,which='primary')=>{const w=viewOf(reader,which)?._iframeWindow;return w?waive(w):null;};
  const viewerDoc=(reader,which='primary')=>{try{return viewOf(reader,which)?._iframeWindow?.document||null;}catch(_){return null;}};
  const attachmentOf=reader=>Z.Items.get(reader.itemID);
  const itemOf=reader=>{const a=attachmentOf(reader);return a&&a.parentID?Z.Items.get(a.parentID):a;};
  const fieldOf=(item,name)=>{try{return clean(item&&item.getField(name));}catch(_){return '';}};

  /* A rectangle in the extraction module's page space (top left, scale 1) as the reader wants it: PDF user space, bottom left. */
  function toPdfRects(session,pageIndex,rects){
   const size=session.pageSizes&&session.pageSizes[pageIndex];
   if(!size||!Array.isArray(size.transform)||!Array.isArray(rects))return null;
   const [a,b,c,d,e,f]=size.transform,det=a*d-b*c;if(!det)return null;
   const back=(vx,vy)=>[(d*(vx-e)-c*(vy-f))/det,(-b*(vx-e)+a*(vy-f))/det];
   return rects.filter(r=>Array.isArray(r)&&r.length>=4).slice(0,1).map(([x,y,w,h])=>{const p=back(x,y),q=back(x+w,y+h);return [Math.min(p[0],q[0]),Math.min(p[1],q[1]),Math.max(p[0],q[0]),Math.max(p[1],q[1])];});
  }
  function goToPage(session,page,rects){
   const pageIndex=Math.max(0,Number(page)-1);if(!Number.isFinite(pageIndex))return;
   const location={pageIndex},pdf=toPdfRects(session,pageIndex,rects);
   if(pdf&&pdf.length)location.position={pageIndex,rects:pdf};
   try{Promise.resolve(session.reader.navigate(location)).catch(log);}catch(error){log(error);}
  }

  /* ---- the paper's text, once per attachment ------------------------------ */
  const sleepIn=(win,ms)=>new Promise(resolve=>(win&&win.setTimeout?win:globalThis).setTimeout(resolve,ms));
  const plainContent=content=>({items:Array.from(content.items||[]).map(raw=>{const i=waive(raw);return {str:String(i.str||''),dir:i.dir==null?undefined:String(i.dir),transform:Array.from(i.transform||[]).map(Number),width:Number(i.width)||0,height:Number(i.height)||0,fontName:i.fontName==null?undefined:String(i.fontName),hasEOL:!!i.hasEOL};}),styles:JSON.parse(JSON.stringify(waive(content.styles)||{}))});
  /* A font reaches commonObjs only once pdf.js has bound it, a moment after the operator list: wait a little, then go without its name. */
  const fontsKnown=(page,content)=>{try{const objs=waive(page.commonObjs);return typeof objs.has==='function'&&Object.keys(content.styles||{}).every(id=>!!objs.has(id));}catch(_){return false;}};
  async function fontsOf(page,content,win,{waitMs=400}={}){
   const fonts={},ids=Object.keys(content.styles||{});
   const has=id=>{try{const objs=waive(page.commonObjs);return typeof objs.has==='function'?!!objs.has(id):true;}catch(_){return false;}};
   for(let waited=0;ids.some(id=>!has(id))&&waited<waitMs;waited+=25)await sleepIn(win,25);
   for(const id of ids){if(!has(id))continue;try{const font=waive(waive(page.commonObjs).get(id));if(font)fonts[id]={name:String(font.name||''),bold:!!font.bold||!!font.black,italic:!!font.italic};}catch(_){}}
   return fonts;
  }
  async function pdfDocumentOf(session,{tries=60}={}){
   const win=session.doc.defaultView;
   // A view found with the file open is one that had it (noteView): a reload right after is seen as one, before the
   // once-a-second look.
   for(let i=0;i<tries;i++){if(session.destroyed)return null;const app=waive(viewerWindow(session.reader)?.PDFViewerApplication);if(app&&app.pdfDocument){try{noteView(session);}catch(error){log(error);}return waive(app.pdfDocument);}await sleepIn(win,250);}
   return null;
  }
  /* One page through pdf.js into the extraction module's page shape, and its size. Nothing chrome-made is passed to pdf.js. */
  async function readPage(session,pdf,number,{fonts=true,stats=null}={}){
   const win=session.doc.defaultView;
   const page=waive(await waive(pdf).getPage(number));
   const viewport=viewportFor(Array.from(page.view||[0,0,612,792]).map(Number),Number(page.rotate)||0,{userUnit:Number(page.userUnit)||1});
   const content=waive(await page.getTextContent());
   // Bold and italic come from the fonts pdf.js has loaded for the page; without them the extractor infers headings from glyph widths.
   let fontMap={};
   // The list is asked for its fonts alone, and pdf.js draws up the whole page for it: only when the page brings a font not seen yet.
   if(fonts)try{if(!fontsKnown(page,content))await page.getOperatorList();fontMap=await fontsOf(page,content,win);}catch(_){}
   // The live self-check counts how many of the page's fonts pdf.js resolved to a name.
   if(stats){const ids=Object.keys(content.styles||{});stats.fonts+=ids.length;stats.named+=ids.filter(id=>fontMap[id]&&fontMap[id].name).length;stats.pages++;}
   return {page:paperText().pageFromPdfjs(number-1,viewport,plainContent(content),{fonts:fontMap}),size:{width:viewport.width,height:viewport.height,transform:viewport.transform,rotation:viewport.rotation}};
  }
  /* One page's text as pdf.js reads it, for the layout translation: where each run stands, in what size and
     font, so a translated box is set as the original is. {width, height, transform, items}; null when the file is
     not open or the page cannot be read. */
  async function pageLook(session,number){
   try{
    const pdf=await pdfDocumentOf(session,{tries:12});
    if(!pdf||session.destroyed)return null;
    const got=await readPage(session,pdf,number,{fonts:true});
    return got&&got.page&&got.size?{width:got.size.width,height:got.size.height,transform:got.size.transform,items:got.page.items}:null;
   }catch(error){log(error);return null;}
  }
  async function extractWithPdfjs(session,progress){
   const win=session.doc.defaultView;
   const pdf=await pdfDocumentOf(session);if(!pdf)return null;
   const pages=[],sizes=[];
   for(let i=1;i<=pdf.numPages;i++){
    if(session.destroyed)return null;
    const got=await readPage(session,pdf,i,{fonts:pdf.numPages<=60});
    pages.push(got.page);sizes.push(got.size);
    progress&&progress(i,pdf.numPages);
    if(i%3===0)await sleepIn(win,0);
   }
   return {pages,sizes};
  }
  /* The fingerprint of the file the derived data was made from: size and time, and the extractor that read it. */
  const extractorVersion=()=>String(paperText().VERSION||'1')+'.'+STRUCT_VERSION;
  function fileSignature(session){
   if(!session.sigPromise)session.sigPromise=(async()=>{
    try{const attachment=attachmentOf(session.reader);const path=await attachment.getFilePathAsync();if(path){const st=await io().stat(path);return st.size+':'+(st.lastModified||st.lastModifiedMs||0);}}catch(_){}
    return '';
   })();
   return session.sigPromise;
  }
  const fingerprintOf=sig=>sig?sig+'|'+extractorVersion():'';
  /* The extraction a few milliseconds at a time: in one piece it held Zotero for a tenth of a second on a short paper and
     for seconds on a book. A hidden tab's own timers wait a second each, so the pauses are layoutTimers'. */
  async function structureInSlices(session,input,budget=8){
   const PT=root.StyleCustomPaperText;
   if(typeof PT.structure.steps!=='function'||input.pages.length<4)return PT.structure(input);
   const steps=PT.structure.steps(input);
   for(let at=Date.now();;){
    const step=steps.next();if(step.done)return step.value;
    if(Date.now()-at<budget)continue;
    await new Promise(done=>{const tm=layoutTimers(session);if(tm)tm.set(done,0);else done();});
    if(session.destroyed)return null;
    at=Date.now();
   }
  }
  async function loadStructure(session,{current=()=>true}={}){
   const attachment=attachmentOf(session.reader),item=itemOf(session.reader);
   const meta={title:fieldOf(item,'title'),abstract:fieldOf(item,'abstractNote')};
   const sig=await fileSignature(session);
   const name=session.name+'.struct';
   const saved=await store.read(name,{touch:!session.probing});
   // A structure made from plain text is not kept once the real extractor is there to do better.
   if(saved&&sig&&saved.sig===sig&&saved.structured&&saved.v===STRUCT_VERSION&&saved.extractor===extractorVersion()&&(!saved.fallback||saved.unreadable||!root.StyleCustomPaperText))return {structured:saved.structured,fallback:!!saved.fallback,unreadable:!!saved.unreadable,sizes:saved.sizes||[],fromCache:true};
   let structured=null,fallback=false,sizes=[],unreadable=false;
   const setProgress=(i,n)=>{if(!current())return;session.extracting={i,n};session.onProgress&&session.onProgress();};
   try{
    if(root.StyleCustomPaperText){
     const got=await extractWithPdfjs(session,setProgress);
     if(got&&got.pages.length){structured=await structureInSlices(session,{pages:got.pages,meta});sizes=got.sizes;}
     // A broken text layer (a font without a usable map): the extractor says so and leaves the sections empty.
     if(structured&&structured.stats&&structured.stats.unreadable){unreadable=true;structured=null;}
    }
   }catch(error){log(error);}
   if(session.destroyed)throw new Error('The reader was closed');
   if(current())session.extracting=null;
   if(!structured){
    // Zotero's own text index: no positions, so no highlight on the page, but the rest works.
    let text='';
    try{const full=await Z.PDFWorker.getFullText(attachment.id);text=full&&full.text||'';}catch(error){log(error);}
    if(!text)throw new Error('이 PDF에서 본문을 읽지 못했습니다. 스캔한 이미지일 수 있습니다.');
    structured=RA.fallbackPaperText.structure({text,meta});fallback=true;
    if(!structured.title)structured.title=meta.title;if(!structured.abstract)structured.abstract=meta.abstract;
   }
   const pageSizes=unreadable?[]:sizes;
   // A read a reload overtook is not kept under the old file's name either: its text may be the new file's.
   if(sig&&!session.probing&&current())store.write(name,{v:STRUCT_VERSION,extractor:extractorVersion(),sig,structured,sizes:pageSizes,fallback,unreadable,at:Date.now()});
   return {structured,fallback,unreadable,sizes:pageSizes,fromCache:false};
  }
  /* The paper's text as read from the file in the view, with the page sizes it was read at. A reload while it is read
     (fileReloaded moves fileGen, forgetText lets it go) makes it the old file's: nothing keeps it, and whoever waits on
     it is handed the new file's text instead, read from the start, so no wait ends in the old file nor hangs on a view
     Zotero has taken down. */
  function structure(session){
   if(session.structurePromise)return session.structurePromise;
   const gen=session.fileGen||0,current=()=>!session.destroyed&&(session.fileGen||0)===gen;
   let handOver=null,promise=null;
   // The read of the file in the view as it is now, for whoever was waiting on this one.
   const again=()=>{if(session.structurePromise===promise)session.structurePromise=null;return structure(session);};
   const over=new Promise(resolve=>{handOver=resolve;});
   // An old read that ends after the reload, well or not, hands over too: its waiters never get the old file's text.
   const read=loadStructure(session,{current}).then(result=>{
    if(!current())return session.destroyed?result:again();
    session.structured=result.structured;session.fallback=result.fallback;session.unreadable=!!result.unreadable;session.pageSizes=result.sizes||[];session.chunks=null;
    if(result.unreadable)noteUnreadable(session);
    return result;
   },error=>{
    if(!current()&&!session.destroyed)return again();
    if(current()){session.structureError=error;if(session.structurePromise===promise)session.structurePromise=null;}
    throw error;
   });
   promise=Promise.race([read,over.then(()=>session.destroyed?read:again())]);
   session.structurePromise=promise;session.structureOver=handOver;
   return promise;
  }
  /* "본문 읽는 중… 12/30쪽" while the first extraction runs (once per paper; later it comes from the cache). */
  const readingText=session=>{const x=session.extracting;return x&&x.n?T('본문 읽는 중… {0}/{1}쪽',x.i,x.n):'';};
  function showReading(session){
   const ui=session.ui;if(session.destroyed||!ui)return;
   const text=readingText(session);
   if(!session.player&&ui.progress&&(text||session.preparing))ui.progress.textContent=text||t('준비하는 중…');
   const loading=ui.summaryBody&&session.summaryState==='loading'&&ui.summaryBody.querySelector('.sc-ra-muted');
   if(loading)loading.textContent=t('요약하는 중…')+(text?' '+text:'');
  }
  function noteUnreadable(session){
   if(session.destroyed||!session.ui)return;
   say(session,t('이 PDF는 글자층이 깨져 본문을 구분할 수 없습니다'),true);
   if(session.ui.unreadable)session.ui.unreadable.hidden=false;
  }
  const tools=session=>session.fallback?RA.fallbackPaperText:paperText();

  /* ---- per-paper saved state -------------------------------------------- */
  /* A paper open twice, in two windows or in a tab and a window of its own, has one saved work, and its readers hold the
     same object (`data`): what is done in one is in the other, and a save by either is of everything. The session a
     self-check makes for itself shares nothing. */
  const sharers=session=>[...sessions.values()].filter(s=>s!==session&&s.data===session.data);
  async function workInHand(session){
   const other=session.noSave?null:[...sessions.values()].find(s=>s!==session&&s.name===session.name&&!s.noSave&&s.reading);
   if(!other)return false;
   try{await other.reading;}catch(_){return false;}
   session.data=other.data;session.unreadWork=apart.has(other.data);
   // The file was replaced since that reader opened it. As after a reload (forgetText), what was made stays; the places on the file before go.
   const fp=fingerprintOf(await fileSignature(session)),data=session.data;
   if(fp&&data.fp&&data.fp!==fp){const lost=apart.get(data);if(lost)lost.moved=true;dropKeptPlaces(session);dropListenPage(data);data.fp=fp;saveSoon(session,{drawn:''});}
   return true;
  }
  /* The paper's saved work as its file has it, or null. Another program, a virus scanner or a sync program for one, may hold
     the file for a moment: it is tried again. One that cannot be read at all is said to be (drawSaved), and kept (putAside). */
  async function readWork(session){
   const name=session.name+'.state',pause=ms=>typeof Z.Promise?.delay==='function'?Z.Promise.delay(ms):sleepIn(null,ms);
   await saves.get(name)?.done;                              // a reader of the paper closed a moment ago may still be writing it
   for(const ms of [300,1000,0]){
    const saved=await store.read(name,{touch:!session.probing});
    if(saved||!store.unread(name))return saved;
    if(ms)await pause(ms);
   }
   apart.set(session.data,{});session.unreadWork=true;return null;
  }
  // Saved while an answer was being written, and never finished: what had come of it is an answer cut short.
  // With nothing come yet, the exchange it was to replace stands there again, and the question put right at the end.
  function endUnfinished(chat){
   if(Array.isArray(chat))for(let i=chat.length-1;i>=0;i--){
    const m=chat[i];if(!m||!m.streaming)continue;
    delete m.streaming;m.incomplete=m.incomplete||'closed';
    if(!m.content&&i&&Array.isArray(m.replaced)&&m.replaced.length){const asked=chat[i-1];chat.splice(i-1,2,...m.replaced);chat.push(...unanswered(asked));}
   }
  }
  /* Saved work, as it fits the PDF's file now (`fp`). Summary, chat and translations belong to the file they were made from: a
     replaced PDF starts them over (the listening position stays; it finds its sentence by text). The reader's own (notes, pins,
     kept explanations) stays. True when a kept explanation lost its place. */
  function fitWork(saved,fp){
   const known=!!(fp&&saved.fp),file=x=>String(x).split('|')[0];let moved=false;
   // Moved into another folder (handOver), the PDF is the one it was: the time its file has there is the file's time now.
   if(saved.carried&&fp){if(known&&file(saved.fp).split(':')[0]===file(fp).split(':')[0])saved.fp=file(fp)+saved.fp.slice(file(saved.fp).length);delete saved.carried;}
   endUnfinished(saved.chat);
   /* Another file, not only another extractor (pages turned or taken out, a PDF replaced): a kept explanation keeps its
      answer, and its place on the file before goes. So does the listening place's page: its sentence is found by its words. */
   if(known&&file(saved.fp)!==file(fp)){moved=clearPlaces(saved)>0;dropListenPage(saved);}
   // Also what the study tabs made from the old file's text goes. Nothing of the file went with a general question.
   if(known&&saved.fp!==fp)Object.assign(saved,{summary:{},chat:(Array.isArray(saved.chat)?saved.chat:[]).filter(m=>modeOf(m)==='general'),tr:{},autoSummary:false,brief:{},quiz:null,cite:{}});
   // Pages were taken out of this file while it was open (dropPlaces): what the study tabs made before that goes.
   else dropPrior(saved);
   return moved;
  }
  async function loadData(session){
   if(await workInHand(session))return session.data;
   const gen=session.fileGen||0,goneAt=session.placesGone||0;
   const [saved,sig,others]=await Promise.all([readWork(session),fileSignature(session),session.probing?null:elsewhere(session.name)]);
   const fp=fingerprintOf(sig),lost=apart.get(session.data);
   if(lost){lost.fp=fp;if((session.placesGone||0)!==goneAt)lost.cut=true;}
   if(saved&&saved.v===1){
    if(others)others.stamp(saved);
    const moved=fitWork(saved,fp);if(others)records().forget(saved);
    Object.assign(session.data,saved);
    if(moved)saveSoon(session,{drawn:'ex'});
   }
   /* Zotero reloaded the file while this was read (fileReloaded): the kept state names the new file, as forgetText has
      it do for what is made from here on. Pages taken out meanwhile (dropPlaces) make what was read here the file's
      before them: the kept places go, and so does what the study tabs made, the next time the paper is opened. */
   if((session.fileGen||0)!==gen){
    if(saved&&saved.v===1&&(session.placesGone||0)!==goneAt){dropKeptPlaces(session);markPrior(session.data);dropListenPage(session.data);}
    const now=fingerprintOf(await fileSignature(session));
    if(now||fp){session.data.fp=now||fp;saveSoon(session,{drawn:''});}
   }else if(fp)session.data.fp=fp;
   if(!session.data.summary||typeof session.data.summary!=='object')session.data.summary={};
   if(!Array.isArray(session.data.chat))session.data.chat=[];
   if(!session.data.tr||typeof session.data.tr!=='object')session.data.tr={};
   if(others&&!lost&&others.takeIn(session.data).changed)saveSoon(session,{drawn:''});
   return session.data;
  }
  /* The PDF `from` was moved into another folder and is another attachment to Zotero now, `to` (pdf-folder.js; the names of
     their files here). What was made of it goes with it, and so does what the reader's other computers have made of it.
     `size` is the PDF's, or 0. The file under the old name stays; one that the new name has already is not touched. */
  async function handOver(from,to,size=0){
   const was=from+'.state',name=to+'.state';
   await saves.get(was)?.done;await saves.get(name)?.done;
   if(await io().exists(paths().join(folder(),name+'.json')))return false;
   const saved=await store.read(was,{touch:false});
   if(!saved&&store.unread(was)||saved&&saved.v!==1)throw new Error(was+' could not be read');
   const data=saved||{v:1,summary:{},chat:[],tr:{},...(size>0&&{fp:fingerprintOf(size+':0')})},others=await elsewhere(from);
   const more=!!others&&others.takeIn(data).changed;
   if(!saved&&!more)return false;
   data.carried=1;
   if(!await store.write(name,data))throw new Error(name+' could not be written');
   if(records())records().wrote(to);
   return true;
  }
  /* -- the reader's other computers --
     With syncRecords on, what was made of a paper on them is in its saved work too (record-sync.js). It is put in when the
     paper is opened, and soon after it has come while the paper is open (recordsArrived). */
  const records=()=>runtime.recordSync||null,together=()=>!!(records()&&records().together());
  const elsewhere=async name=>{try{return records()?await records().papers(name):null;}catch(error){log(error);return null;}};
  /* What is in the reader's hands waits until it is let go: words being put right, the note while the caret is in it, and the
     conversation while an exchange just deleted can still come back. By the beginning of the names record-merge.js has for them. */
  const inHand=session=>[['summary:',editing(session,'summary')],['brief:tldr:',editing(session,'tldr')],['brief:keys:',editing(session,'keys')],['chat:',!!session.gone],['note',!!study&&study.writing(session)]].filter(([,held])=>held).map(([name])=>name);
  const openReaders=name=>[...sessions.values()].filter(s=>s.name===name&&!s.noSave&&!s.probing);
  /* This computer is one of several from now on (record-sync.js): what is open is looked at before any of it is sent, so
     that what is deleted next leaves its mark. What is sent comes from the files, and one that lacks the last of it, such as
     a question deleted a moment ago, is saved first. Saved work that could not be read is not here to be looked at (takeBack). */
  async function recordsBegun(){
   const open=[...sessions.values()],look=s=>{if(!s.noSave&&!s.probing&&!s.destroyed&&s.loaded&&!apart.has(s.data))try{records().stamp(s.data);}catch(error){log(error);}};
   for(const s of open){look(s);if(!s.loaded&&s.ready)s.ready.then(()=>look(s)).catch(log);}
   await Promise.all([...open.filter(s=>s.changed&&s.loaded&&!s.noSave&&!s.probing).map(s=>saveNow(s)),...[...saves.values()].map(save=>save.done)]);
  }
  // `names` are papers of which something has come from another computer, or null for any.
  async function recordsArrived(names=null){
   for(const name of new Set([...sessions.values()].map(s=>s.name)))if(!names||names.includes(name)){
    const open=openReaders(name);if(!open.length)continue;
    for(const s of open)s.taking=(s.taking||0)+1;
    try{await Promise.all(open.map(s=>s.ready));putTogether(name,await elsewhere(name));}catch(error){log(error);}
    for(const s of open)s.taking--;
   }
  }
  function putTogether(name,others){
   const open=openReaders(name).filter(s=>s.loaded);if(!others)return;
   for(const data of new Set(open.map(s=>s.data))){
    // Saved work that could not be read is not here to be put together with (takeBack).
    if(apart.has(data))continue;
    const readers=open.filter(s=>s.data===data),held=readers.flatMap(inHand);let waits=false;
    const {changed,drawn}=others.takeIn(data,id=>{const waiting=held.some(name=>id.startsWith(name));waits=waits||waiting;return waiting;});
    for(const s of readers){
     s.waits=waits;
     if(drawn.size){const behind=s.behind||(s.behind=new Set());for(const part of drawn)behind.add(part);}
    }
    if(changed)saveSoon(readers[0],{drawn:''});
   }
  }
  // Every second, of a reader with something that waits (sync).
  function takeWaiting(session){
   const readers=[session,...sharers(session)];if(readers.some(s=>inHand(s).length))return;
   for(const s of readers)s.waits=false;
   recordsArrived([session.name]);
  }
  // Whether what the others have of the paper is here, or has been waited for long enough: there may be a summary in it.
  const heardAll=session=>!together()||!session.taking&&records().complete(session.name)||Date.now()-session.openedAt>20000;
  /* What the study tabs made from the file before pages were taken out of it (a summary, the conversation, the brief,
     the quiz) names that file's pages. It is marked when they are taken out (dropPlaces), and what is marked is let go
     when the paper is opened next (loadData); what is made from then on is not marked, however close in time. The
     translations are kept by their text, and the citation cards by their reference: they stay. */
  function markPrior(data,since=null){
   if(!data)return;
   const mark=x=>{if(x&&typeof x==='object')x.prior=true;};
   if(data.summary&&typeof data.summary==='object')for(const k of Object.keys(data.summary))mark(data.summary[k]);
   // A question asked after the reload, while the new file's length was not known yet, is read from the new file
   // (chatSince): it and its answer stay.
   // Nothing of the file went with a general question (일반 대화): it stays too.
   if(Array.isArray(data.chat))for(const all of data.chat)for(const m of [all,...(all&&Array.isArray(all.replaced)?all.replaced:[])])if(!(since&&since.has(m))&&modeOf(m)!=='general')mark(m);
   if(data.brief&&typeof data.brief==='object')for(const kind of Object.keys(data.brief)){const all=data.brief[kind];if(all&&typeof all==='object')for(const lang of Object.keys(all))mark(all[lang]);}
   mark(data.quiz);
  }
  function dropPrior(data){
   if(!data)return;
   const prior=x=>!!(x&&typeof x==='object'&&x.prior);let summaries=0;
   if(data.summary&&typeof data.summary==='object')for(const k of Object.keys(data.summary))if(prior(data.summary[k])){delete data.summary[k];summaries++;}
   // A question asked before it goes, and its answer with it.
   if(Array.isArray(data.chat)&&data.chat.some(prior)){let stays=false;data.chat=data.chat.filter(m=>{if(m&&m.role==='user')stays=!m.prior;return stays;});}
   if(Array.isArray(data.chat))for(const m of data.chat)if(m&&Array.isArray(m.replaced)&&m.replaced.some(prior))delete m.replaced;
   if(data.brief&&typeof data.brief==='object')for(const kind of Object.keys(data.brief)){const all=data.brief[kind];if(all&&typeof all==='object')for(const lang of Object.keys(all))if(prior(all[lang]))delete all[lang];}
   if(prior(data.quiz))data.quiz=null;
   // The summary made on opening went with the old file: the new file's is made on opening again.
   if(summaries&&!Object.keys(data.summary).length)data.autoSummary=false;
  }
  /* Every change of a paper's saved work comes through here. A reader closed with none since its last save (`changed`),
     and with that save done (`writing`), writes nothing. `drawn`: the part of it (PARTS) that the paper's other readers
     have to draw again (catchUp), 'all' of them, or ''. */
  const PARTS=['summary','chat','brief','marks','ex','cites','quiz','note'];
  const tellSharers=(session,drawn='all')=>{for(const s of sharers(session)){const behind=s.behind||(s.behind=new Set());for(const part of drawn==='all'?PARTS:[drawn])behind.add(part);}};
  // The conversation was changed in another reader of the paper since it was drawn here.
  const chatBehind=session=>!!session.behind&&session.behind.has('chat');
  function saveSoon(session,{drawn='all'}={}){
   session.changed=true;
   if(drawn)tellSharers(session,drawn);
   if(session.saveTimer||session.destroyed)return;
   const win=session.doc.defaultView;
   if(session.probing)return;
   session.saveTimer=win.setTimeout(()=>{
    session.saveTimer=null;
    // The saved work is still being read: what is here now would take its place.
    if(!session.loaded){saveSoon(session,{drawn:''});return;}
    writeWork(session);
   },800);
  }
  /* Work that could not be read when the paper was opened (`apart`: the data begun without it) is read once more before
     anything is saved over it: another program may have let go of the file since. What it holds comes back in front of
     what was made meanwhile, and every reader of the paper draws it. It is of the PDF's file as that was then (`fp`), and
     pages taken out since (`cut`), or the file replaced (`moved`), do to it what they did to the rest. Not read this time
     either, it is put aside (store.write). Such saves (`held`) go one after another. */
  const apart=new WeakMap(),UNREAD='저장된 대화와 노트를 읽지 못했습니다. 새로 쓰기 전에 PDF를 닫았다가 다시 열면 돌아올 수 있습니다. 파일은 지우지 않고 Zotero 데이터 폴더의 style-custom-reader에 남겨 둡니다.';
  async function takeBack(session){
   const name=session.name+'.state',data=session.data,lost=apart.get(data);if(!lost)return;
   const saved=await store.read(name,{touch:!session.probing});if(!saved)return;
   const typed=String(data.note&&data.note.text||'');
   try{
    if(saved.v!==1)throw new Error(name+' holds something else');
    fitWork(saved,lost.fp);if(records())records().forget(saved);
    if(lost.cut)markPrior(saved);
    if(lost.cut||lost.moved){clearPlaces(saved);dropListenPage(saved);}
    apart.delete(data);joinWork(data,saved);
   }catch(error){log(error);unread.set(name,null);return;}
   const front=Array.isArray(saved.chat)?saved.chat.length:0;
   for(const s of [session,...sharers(session)])if(!s.destroyed)try{
    s.behind=new Set(PARTS);s.unreadWork=false;
    if(s.gone)s.gone.at+=front;                              // an exchange deleted since goes back behind what came in front
    if(s.ui.chatNote.textContent===t(UNREAD))s.ui.chatNote.textContent='';
    if(s.ui.status.textContent===t(UNREAD))say(s,'');
    if(study){study.noteOver(s,saved.note&&saved.note.text,typed);s.behind.delete('note');}
    catchUp(s);
   }catch(error){log(error);}
  }
  /* What was saved, under or in front of what was made since. The conversation stays the array it is and an object the
     object it is, for what is being made holds on to them. Of what there is one of (a summary in a language, a card's
     answer, the quiz, the listening place) the one made since stays, but for one the reader had put right by hand
     (`editedAt`); `DEPTH` is how many keys down such a one is. */
  const DEPTH={summary:1,tr:1,cite:2,brief:2,hl:2};
  function joinWork(data,saved){
   const plain=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
   const under=(now,was,depth)=>{
    const since={...now};for(const k of Object.keys(now))delete now[k];
    Object.assign(now,was,since);
    for(const k of Object.keys(since))if(plain(since[k])&&plain(was[k])){
     if(depth>1)under(since[k],was[k],depth-1);
     else if(was[k].editedAt&&!since[k].editedAt)now[k]=was[k];
    }
   };
   for(const key of Object.keys(saved)){
    const was=saved[key],now=data[key];
    if(!was||key==='chatMode')continue;                      // the button that says how the next question goes stays as it is
    if(!now)data[key]=was;
    else if(key==='chat'){if(Array.isArray(was))now.unshift(...was);}
    else if(key==='ex')data.ex=[...now,...was];              // newest first
    else if(key==='pins')data.pins=[...new Set([...was,...now])];
    else if(key==='note'){const over=String(was.text||'');Object.assign(now,{...was,...now,text:!clean(now.text)?over:over.trimEnd()?over.trimEnd()+'\n\n'+now.text:now.text});}
    else if(DEPTH[key]&&plain(was)&&plain(now))under(now,was,DEPTH[key]);
   }
  }
  /* The save under way of each file, by name: {done, held}. The paper opened next waits for it (readWork). A write that fails
     is left to whoever closes last: every reader of the paper has something to save then. */
  const saves=new Map();
  function writeWork(session){
   session.changed=false;session.writing=(session.writing||0)+1;
   const name=session.name+'.state',data=session.data,last=saves.get(name),held=apart.has(data)||!!last&&last.held;
   const write=()=>{const all=records();if(all)all.stamp(data);return store.write(name,data).then(ok=>{if(ok&&all)all.wrote(session.name);return ok;});};
   const done=held?Promise.resolve(last&&last.done).then(()=>takeBack(session)).then(write).then(ok=>{if(ok)apart.delete(data);return ok;}):write();
   const save={done,held};saves.set(name,save);done.then(()=>{if(saves.get(name)===save)saves.delete(name);});
   return done.then(ok=>{session.writing--;if(!ok)for(const s of [session,...sharers(session)])s.changed=true;});
  }
  async function saveNow(session){
   if(session.saveTimer){try{session.doc.defaultView.clearTimeout(session.saveTimer);}catch(_){}session.saveTimer=null;}
   if(session.data)await writeWork(session);
  }
  /* What was done in another reader of the paper is drawn here within a second (sync), and by a closed panel when it is
     opened (drawSaved). The question box, the box a question is put right in and a note being typed keep their words, and
     what is being dragged over stays as it is until the button is let go. */
  function catchUp(session){
   const what=session.behind;if(!what||!session.loaded)return;
   if(!session.open){session.undrawn=true;return;}
   if(texts&&texts.holding(session,session.ui.root))return;
   keepingSight(session,()=>{
    for(const [part,draw] of [['summary',renderSummary],['chat',renderChat]])if(what.has(part))try{draw(session);}catch(error){log(error);}
    session.behind=null;
    if(study)study.follow(session,what);                     // the short cards stand over the conversation too
   });
  }

  /* ---- styles ------------------------------------------------------------ */
  // The panel's own sheet, then the citation card's (cite-card.js), in one <style> in the reader's document.
  function stylesheet(){
   if(!cssPromise)cssPromise=Promise.resolve().then(async()=>{
    const read=async name=>{try{return String(await Z.File.getResourceAsync(runtime.rootURI+'content/'+name));}catch(error){log(error);return '';}};
    const [own,cite]=await Promise.all([read('reader-assist.css'),read('cite-card.css')]);
    return own?own+(cite?'\n'+cite:''):'';
   });
   return cssPromise;
  }

  /* ---- the panel ------------------------------------------------------------ */
  function button(session,parent,{label,title,iconName,cls='',mark,onClick,disabled=false,keys=''}){
   const doc=session.doc;
   const b=el(doc,'button',{type:'button','class':'sc-ra-btn '+cls,title:title?t(title)+(keys?' ('+keys+')':''):(label?t(label):undefined),'aria-label':t(title||label||''),'aria-keyshortcuts':keys?keys.replace('⌥⇧','Alt+Shift+'):undefined},parent);
   // The mark is one of: view | audio | ai | network | memo | note | cache | bake | library (an annotation)
   if(['view'].includes(mark))b.setAttribute('data-safe','view');
   else if(['memo','note','cache','bake','library'].includes(mark))b.setAttribute('data-writes',mark);
   else b.setAttribute('data-opens',mark);
   if(iconName)b.appendChild(icon(doc,iconName));
   if(label){const s=el(doc,'span',{'class':'sc-ra-btn-text'},b);s.textContent=t(label);}
   if(disabled)b.disabled=true;
   if(onClick)b.addEventListener('click',event=>{event.stopPropagation();if(b.disabled)return;Promise.resolve().then(()=>onClick(event)).catch(error=>{log(error);session.say&&session.say(describe(error),true);});});
   return b;
  }
  /* A menu drawn inside the panel with an opaque background: a native <select> popup is
     unreliable over some surfaces (see the XHTML window notes), and this is drivable and testable. */
  function menu(session,parent,{label,items,current,onPick,mark='view',ariaLabel}){
   const doc=session.doc,wrap=el(doc,'span',{'class':'sc-ra-menu-wrap'},parent);
   const toggle=el(doc,'button',{type:'button','class':'sc-ra-pill','data-safe':'view','aria-haspopup':'menu','aria-expanded':'false','aria-label':t(ariaLabel||label)},wrap);
   const text=el(doc,'span',{'class':'sc-ra-pill-text'},toggle);toggle.appendChild(icon(doc,'caret',12));
   const list=el(doc,'div',{'class':'sc-ra-menu',role:'menu',hidden:true},wrap);
   const handle={toggle,list,text,close(){list.hidden=true;toggle.setAttribute('aria-expanded','false');},
    set(next){
     handle.items=next.items||handle.items;handle.current=next.current!==undefined?next.current:handle.current;
     text.textContent=next.label!==undefined?next.label:(handle.items.find(i=>i.value===handle.current)||{}).label||t(label);
     list.replaceChildren();
     for(const item of handle.items){
      const b=el(doc,'button',{type:'button',role:'menuitemradio','aria-checked':String(item.value===handle.current),'class':'sc-ra-menu-item'},list);
      mark==='view'?b.setAttribute('data-safe','view'):b.setAttribute('data-opens',mark);
      b.textContent=item.label;
      b.addEventListener('click',event=>{event.stopPropagation();handle.close();Promise.resolve().then(()=>onPick(item.value,item)).catch(log);});
     }
    }};
   handle.items=items||[];handle.set({items,current});
   toggle.addEventListener('click',event=>{
    event.stopPropagation();const open=list.hidden;for(const other of session.menus)other.close();
    list.hidden=!open;toggle.setAttribute('aria-expanded',String(open));
   });
   session.menus.add(handle);return handle;
  }

  /* Keyboard: the reader's FocusManager owns Tab (it calls preventDefault and moves between [data-tabstop] groups,
     then focuses the group's first [tabindex="-1"] item) and moves inside a group with the arrow keys. So the
     panel is built the same way: each visible block is a group, its controls are tabindex=-1, and nothing hidden
     is a stop (the FocusManager only skips `.hidden`, not [hidden]). Marked here, kept current by tabstops(). */
  const group=node=>{node.setAttribute('data-sc-ra-group','1');return node;};
  const ITEMS='button,input,summary,[contenteditable="true"]';
  const ITEMS_ON=ITEMS.split(',').map(one=>one+'[tabindex]').join();
  function tabstops(session){
   const ui=session.ui,root_=ui&&ui.root;if(!root_)return;
   const folded=isFolded(session);
   const shown=node=>{
    if(!session.open||node.closest('[hidden]'))return false;
    /* A folded row of the AI tab keeps only its name line in reach, as it is drawn: its copy and save icons go with what
       is under it. Only the rows: a long answer folded in the conversation keeps its 더 보기 and its links. */
    const row=node.closest('[data-section][data-folded="true"]');
    if(row&&(!node.closest('.sc-ra-card-head')||(node.classList.contains('sc-ra-icon')&&node.closest('.sc-ra-actions'))))return false;
    return node.closest('.sc-ra-rail')?true:!folded;            // the rail always; the panel and its edge when not folded
   };
   // A pane that is not shown has no stop, and its controls are not looked at: a long conversation or sentence list cost every press.
   const parts=[],dig=node=>{for(const c of node.children){if(c===ui.main)dig(c);else if(c===ui.body){for(const pane of c.children)if(!pane.hidden)parts.push(pane);else{for(const g of pane.querySelectorAll('[data-tabstop]'))g.removeAttribute('data-tabstop');for(const n of pane.querySelectorAll(ITEMS_ON))n.removeAttribute('tabindex');}}else parts.push(c);}};
   dig(root_);
   const every=what=>parts.flatMap(p=>[...(p.matches(what)?[p]:[]),...p.querySelectorAll(what)]);
   for(const g of every('[data-sc-ra-group]')){
    // A group whose every control is hidden has nothing to land on: it is not a stop.
    if(shown(g)&&(g.hasAttribute('tabindex')||[...g.querySelectorAll(ITEMS)].some(n=>!n.closest('[hidden]'))))g.setAttribute('data-tabstop','1');else g.removeAttribute('data-tabstop');
   }
   for(const n of every(ITEMS)){if(n===ui.resizer)continue;if(shown(n))n.setAttribute('tabindex','-1');else n.removeAttribute('tabindex');}
   columnTabstops(session);
  }

  /* The panel's tabs: id, the short word under the icon, the icon, what the tab is for (its tooltip and its
     accessible name), and the name the panel's head carries while it is shown. AI first, then the study tabs that
     reader-study.js draws, then the two the panel began with. A tab is a way to look at the paper's saved work:
     showing one sends nothing. */
  const TABS=[['ask','AI','message','AI: 3줄 요약 · 키워드 사전 · 요약 · 대화','AI 요약과 대화'],['marks','하이라이트','highlight','하이라이트 목록과 자동 하이라이트','하이라이트'],['explain','설명','bulb','받은 설명과 영역 설명','설명'],
   ['comments','주석','comment','PDF에 남긴 주석','주석'],['cites','인용','quote','인용 카드: 이 논문이 인용한 문헌','인용 카드'],['note','노트','note','읽기 노트','노트'],['quiz','퀴즈','quiz','이해도 퀴즈','퀴즈'],
   ['listen','듣기','headphones','본문 읽어주기와 문장 목록','듣기']];
  const STUDY_TABS=['marks','explain','comments','cites','note','quiz'];
  // The tabs whose count is worth a badge on the rail: what the reader has collected on this paper.
  const BADGE_TABS=['marks','explain','comments','cites'];
  const validTab=id=>TABS.some(x=>x[0]===id)?id:'ask';

  /* ---- the reader's buttons where the reader puts them --------------------------------------------------
     A long press (HOLD_MS) on one of the panel's tabs, or on one of this plugin's buttons in the reader's toolbar, lifts
     it; dragged along its row it takes the place of each one it passes, and let go it stays there. The order is kept for
     every paper and every reader tab (uiState tabOrder, toolOrder), and the other open readers follow at once. A pointer
     that moves more than HOLD_SLOP before the press has held is a scroll or another drag, and nothing is lifted; a press
     let go sooner is the usual click, and the click that ends a lift does nothing else. Escape (or the window losing the
     pointer) puts the row back as it was. With the keyboard, Alt+Shift and an arrow move the button that has focus.
     패널 설정 (⋯) → 처음 순서로 puts both rows back. */
  const HOLD_MS=500,HOLD_SLOP=6;
  const TOOL_KEYS=['panel','listen','figures','snip','translate','tools'];
  const TAB_KEYS=TABS.map(tab=>tab[0]);
  const orderKey=node=>node&&node.nodeType===1&&typeof node.getAttribute==='function'?node.getAttribute('data-sc-order')||'':'';
  const savedOrder=name=>{const v=uiState()[name];return Array.isArray(v)&&v.length?v.filter(key=>typeof key==='string'&&key).slice(0,40):null;};
  // Every row that can be put in order, with what to redraw after it moved (the rail's white pill).
  const orderRows=new Set(),liftCancels=new Set();
  const rowItems=row=>[...row.children].filter(node=>orderKey(node));
  // A row without one of the buttons (no 번역 where the translator is off) keeps it where it was, after the one before it.
  const mergeOrder=(keys,previous)=>{
   const out=keys.slice();let after=null;
   for(const key of previous){if(out.includes(key)){after=key;continue;}out.splice(after===null?0:out.indexOf(after)+1,0,key);after=key;}
   return out;
  };
  /* The row's buttons in the order saved. A button the order does not name (one a later version adds) keeps its place
     after the one before it in the default order. false when nothing had to move. */
  function arrangeRow(row,order,defaults){
   const items=rowItems(row);if(items.length<2)return false;
   const rank=new Map((order||defaults).map((key,i)=>[key,i]));
   let last=-1;const of=new Map();
   for(const key of defaults){if(rank.has(key)){last=rank.get(key);of.set(key,last);}else of.set(key,last+0.5);}
   for(const [key,i] of rank)if(!of.has(key))of.set(key,i);
   const at=node=>of.has(orderKey(node))?of.get(orderKey(node)):Infinity;
   const sorted=items.slice().sort((a,b)=>at(a)-at(b));
   if(sorted.every((node,i)=>node===items[i]))return false;
   const end=items[items.length-1].nextSibling;
   for(const node of sorted)row.insertBefore(node,end);
   return true;
  }
  function wireReorder(row,{kind,doc,axis,defaults,stateKey,after=null}){
   const win=doc.defaultView;if(!win||row.hasAttribute('data-sc-reorder'))return;
   row.setAttribute('data-sc-reorder',kind);
   let hold=null,drag=null,swallow=null;
   const along=point=>axis()==='y'?Number(point.clientY)||0:Number(point.clientX)||0;
   const centre=node=>{const r=node.getBoundingClientRect();return axis()==='y'?r.top+r.height/2:r.left+r.width/2;};
   const rtl=()=>{try{return win.getComputedStyle(row).direction==='rtl';}catch(_){return false;}};
   const redraw=()=>{if(after)try{after();}catch(error){log(error);}};
   const save=()=>{
    const keys=mergeOrder(rowItems(row).map(orderKey),savedOrder(stateKey)||defaults);uiState()[stateKey]=keys;persistUI();
    for(const other of orderRows)if(other.kind===kind&&other.row!==row&&other.row.isConnected)try{if(arrangeRow(other.row,keys,defaults)&&other.after)other.after();}catch(error){log(error);}
   };
   const cancel=()=>{if(drag)finish(false);else end();};
   const watch=on=>{
    for(const [type,fn] of [['pointermove',move],['pointerup',up],['pointercancel',cancel],['keydown',key],['contextmenu',block],['dragstart',block],['selectstart',block]])try{doc[on?'addEventListener':'removeEventListener'](type,fn,true);}catch(_){}
    try{win[on?'addEventListener':'removeEventListener']('blur',cancel);}catch(_){}
    if(on)liftCancels.add(cancel);else liftCancels.delete(cancel);
   };
   function end(){if(hold){try{win.clearTimeout(hold.timer);}catch(_){}hold=null;}if(!drag)watch(false);}
   function lift(){
    const h=hold;hold=null;
    if(!h||stopped||!h.item.isConnected||h.item.parentNode!==row){end();return;}
    drag={item:h.item,start:rowItems(row).map(orderKey),grab:along(h)-centre(h.item),tx:0,pointerId:h.pointerId};
    h.item.setAttribute('data-sc-lifted','true');row.setAttribute('data-sc-sorting','true');
    try{if(typeof h.item.setPointerCapture==='function'&&h.pointerId!==undefined)h.item.setPointerCapture(h.pointerId);}catch(_){}
    follow(along(h));redraw();
   }
   // The lifted button stays under the pointer, along its row only.
   function follow(p){
    const d=drag;if(!d)return;
    const slot=centre(d.item)-d.tx;
    d.tx=p-d.grab-slot;
    d.item.style.setProperty('transform',(axis()==='y'?'translateY(':'translateX(')+Math.round(d.tx)+'px) scale(1.06)');
   }
   // It takes the place of each button whose middle its own middle has passed (p: where its middle is).
   function place(p){
    const d=drag,items=rowItems(row),others=items.filter(node=>node!==d.item);if(!others.length)return false;
    const c=others.map(centre),forward=c.length<2||c[c.length-1]>=c[0];
    const k=c.filter(v=>forward?v<p:v>p).length;
    if(items.indexOf(d.item)===k)return false;
    row.insertBefore(d.item,others[k]||others[others.length-1].nextSibling);
    return true;
   }
   function move(event){
    if(hold){if(Math.abs((Number(event.clientX)||0)-hold.clientX)>HOLD_SLOP||Math.abs((Number(event.clientY)||0)-hold.clientY)>HOLD_SLOP)end();return;}
    if(!drag)return;
    try{event.preventDefault();}catch(_){}
    const p=along(event);
    if(place(p-drag.grab))redraw();
    follow(p);
   }
   function up(){if(drag)finish(true);else end();}
   function key(event){
    if(!drag||event.key!=='Escape')return;
    try{event.preventDefault();event.stopPropagation();}catch(_){}
    finish(false);
   }
   // No menu, no text selection and no native drag of the button while it is held or lifted.
   function block(event){if(drag||hold)try{event.preventDefault();}catch(_){}}
   function finish(keep){
    const d=drag;drag=null;end();if(!d)return;
    try{if(typeof d.item.releasePointerCapture==='function'&&d.pointerId!==undefined)d.item.releasePointerCapture(d.pointerId);}catch(_){}
    d.item.style.removeProperty('transform');d.item.removeAttribute('data-sc-lifted');row.removeAttribute('data-sc-sorting');
    if(!keep)arrangeRow(row,d.start,defaults);
    else if(rowItems(row).map(orderKey).join(',')!==d.start.join(','))save();
    redraw();
    // The click the press ends in, on the button let go, is not a press of that button.
    swallow={item:d.item,until:Date.now()+800};
   }
   row.addEventListener('pointerdown',event=>{
    swallow=null;
    if(stopped||event.button!==0||hold||drag)return;
    const item=rowItems(row).find(node=>node===event.target||node.contains(event.target));if(!item)return;
    hold={item,clientX:Number(event.clientX)||0,clientY:Number(event.clientY)||0,pointerId:event.pointerId,timer:win.setTimeout(lift,HOLD_MS)};
    watch(true);
   });
   row.addEventListener('click',event=>{
    const s=swallow;if(!s||Date.now()>s.until||!(event.target===s.item||s.item.contains(event.target)))return;
    swallow=null;
    try{event.preventDefault();event.stopPropagation();}catch(_){}
   },true);
   row.addEventListener('keydown',event=>{
    if(!event.altKey||!event.shiftKey||event.ctrlKey||event.metaKey||drag)return;
    const name=String(event.key||'');if(!/^Arrow(Up|Down|Left|Right)$/.test(name))return;
    const items=rowItems(row),item=items.find(node=>node===event.target||node.contains(event.target));if(!item)return;
    try{event.preventDefault();event.stopPropagation();}catch(_){}
    let step=name==='ArrowUp'||name==='ArrowLeft'?-1:1;
    if((name==='ArrowLeft'||name==='ArrowRight')&&rtl())step=-step;
    const i=items.indexOf(item),j=i+step;if(j<0||j>=items.length)return;
    row.insertBefore(item,step<0?items[j]:items[j].nextSibling);
    try{item.focus();}catch(_){}
    save();redraw();
   });
  }
  /* 패널 설정 → 처음 순서로: both rows as they come, in every reader. */
  function resetOrder(){
   const s=uiState(),had=!!(s.tabOrder||s.toolOrder);delete s.tabOrder;delete s.toolOrder;if(had)persistUI();
   for(const r of orderRows)if(r.row.isConnected)try{if(arrangeRow(r.row,null,r.kind==='tab'?TAB_KEYS:TOOL_KEYS)&&r.after)r.after();}catch(error){log(error);}
  }
  /* The tabs go down a rail on the panel's outer edge, always in sight. Folding the panel leaves the rail, so every
     feature stays one click away while the paper has the room; the tab already shown folds it. */
  function buildPanel(session){
   const doc=session.doc,ui=session.ui={};
   const rootEl=el(doc,'aside',{'class':'sc-ra','data-sc-ra':'1','aria-label':t('논문 도우미'),role:'complementary',hidden:true,'data-collapsed':'false'});
   ui.root=rootEl;
   // The left edge is a drag handle for the width (and arrow keys when it has focus).
   ui.resizer=group(el(doc,'div',{'class':'sc-ra-resizer',role:'separator','aria-orientation':'vertical','aria-label':t('패널 너비 조절'),title:t('끌어서 패널 너비 조절'),tabindex:'-1'},rootEl));
   wireResizer(session);
   const main=ui.main=el(doc,'div',{'class':'sc-ra-main'},rootEl);
   const head=group(el(doc,'header',{'class':'sc-ra-head'},main));
   // The head names the tab that is shown (paintTab), so the reader always knows where they are.
   ui.title=el(doc,'strong',{'class':'sc-ra-title',text:t('논문 도우미')},head);
   ui.status=el(doc,'span',{'class':'sc-ra-status',role:'status','aria-live':'polite'},head);
   ui.headMenu=buildHeadMenu(session,head);
   button(session,head,{title:'패널 닫기',iconName:'close',cls:'sc-ra-icon',mark:'view',onClick:()=>setOpen(session,false)});
   ui.unreadable=el(doc,'p',{'class':'sc-ra-banner',hidden:true,text:t('이 PDF는 글자층이 깨져 본문을 구분할 수 없습니다')+' '+t('Zotero가 추출한 일반 텍스트를 사용합니다')},main);
   buildClash(session,main);
   const body=el(doc,'div',{'class':'sc-ra-body'},main);ui.body=body;ui.panes={};
   // The rail, on the outer edge: fold, the nine tabs on a soft track with the white pill on the chosen one, and at its
   // foot the button that sends the panel under the paper.
   const rail=ui.rail=el(doc,'nav',{'class':'sc-ra-rail','aria-label':t('도우미 메뉴')},rootEl);
   const top=group(el(doc,'div',{'class':'sc-ra-rail-top'},rail));
   ui.fold=button(session,top,{title:'패널 접기',iconName:'collapse',cls:'sc-ra-icon sc-ra-rail-fold',mark:'view',onClick:()=>setCollapsed(session,!isFolded(session))});
   ui.fold.setAttribute('aria-expanded','true');
   const tabs=group(el(doc,'div',{'class':'sc-ra-tabs',role:'tablist','aria-orientation':'vertical','aria-label':t('도우미 메뉴')},rail));ui.tabs={};ui.tabBar=tabs;
   for(const[id,label,ic,title]of TABS){
    const b=el(doc,'button',{type:'button',role:'tab','class':'sc-ra-tab','data-safe':'view','data-tab':id,'data-sc-order':id,'aria-selected':'false',title:t(title),'aria-label':t(title)},tabs);
    b.appendChild(icon(doc,ic,18));el(doc,'span',{'class':'sc-ra-tab-text',text:t(label)},b);
    ui.tabs[id]={button:b,badge:BADGE_TABS.includes(id)?el(doc,'span',{'class':'sc-ra-badge',hidden:true},b):null};
    b.addEventListener('click',event=>{event.stopPropagation();pickTab(session,id);});
   }
   // In the order the reader put them, and moved by a long press (wireReorder).
   arrangeRow(tabs,savedOrder('tabOrder'),TAB_KEYS);
   if(session.railRow)orderRows.delete(session.railRow);
   session.railRow={kind:'tab',row:tabs,after:()=>slideIndicator(tabs)};orderRows.add(session.railRow);
   wireReorder(tabs,{kind:'tab',doc,axis:()=>tabs.getAttribute('aria-orientation')==='horizontal'?'x':'y',defaults:TAB_KEYS,stateKey:'tabOrder',after:session.railRow.after});
   /* The foot keeps only what the reader's toolbar has not, the panel under the paper and back. 번역, 그림 and
      ▷ are the toolbar's alone: they were here as well, and two buttons for one thing read as two things. */
   const foot=group(el(doc,'div',{'class':'sc-ra-rail-foot'},rail));
   // The panel under the paper, for a wide window, and back beside it (setDock; its words and picture follow, paintDock).
   ui.dockBtn=button(session,foot,{title:'패널을 아래에 놓기',iconName:'dockBottom',cls:'sc-ra-icon sc-ra-rail-dock',mark:'view',onClick:()=>setDock(session,atBottom(session)?'end':'bottom')});
   // Someone scrolling the panel is reading something: the sentence list does not pull them back for a while.
   for(const name of ['wheel','touchmove'])body.addEventListener(name,()=>{session.scrolledAt=Date.now();});
   for(const[id]of TABS)ui.panes[id]=el(doc,'div',{'class':'sc-ra-pane',role:'tabpanel','data-pane':id,hidden:true},body);
   buildAsk(session,ui.panes.ask);
   // The player sits on the listening tab, over the sentences it reads: the other tabs keep their room.
   buildPlayer(session,ui.panes.listen);buildListen(session,ui.panes.listen);
   // The study tabs are drawn by reader-study.js; one that cannot be built says so in its own pane.
   if(study)for(const id of STUDY_TABS)study.build(session,id,ui.panes[id]);
   // The remembered tab is drawn from the start, so an open panel is never an empty grey column.
   paintTab(session,validTab(session.tab));
   // A click anywhere else closes an open menu or citation popover.
   session.onDocClick=event=>{
    for(const m of session.menus)m.close();
    if(session.citePop&&!session.citePop.hidden&&!(event&&event.target&&event.target.closest&&event.target.closest('.sc-cite-pop')))closeCitationPopover(session);
   };
   on(session,doc,'click',session.onDocClick);
   // The citation card closes on a press anywhere else, before anything under it is redrawn.
   session.onDocDown=event=>{
    supersedeCite(session);
    try{if(citeCard&&citeCard.isOpen(session)&&!(event&&event.target&&event.target.closest&&event.target.closest('.sc-cite-card')))citeCard.close(session);}catch(error){log(error);}
   };
   on(session,doc,'pointerdown',session.onDocDown,true);
   /* Layered keyboard ergonomics across reader chrome AND PDF viewer iframes (vdoc/vdoc2):
      - Escape dismisses one topmost layer at a time: dropdown menu -> region snip -> Lightbox -> Citation Popover ->
        citation card -> a figure's hover bar -> non-empty Rail search -> answer card -> Pin Drawer -> Left Figure Rail (so clicking Fig. 1A then pressing Esc
        closes the figure window right back!).
      - Inside Lightbox: ArrowLeft/ArrowRight/[ / ] step figures, +/- zoom, 0 fit, P pin, G jump, C caption.
      - With Figure Rail open: [ / ] step figures; inside Rail: 1/2/3 switch tabs, / focuses search. */
   session.onKey=event=>{
    if(session.destroyed||stopped||!event||event.isComposing)return;
    try{if(texts&&texts.key(session,event))return;}catch(error){log(error);}
    // E and C for the figure under the pointer, when the keys reach the reader's own document rather than the
    // PDF's (the hover hears those itself).
    try{if(figureHover&&event.target&&event.target.ownerDocument===session.doc&&figureHover.key(session,event))return;}catch(error){log(error);}
    const key=event.key;
    if(key==='Escape'){
     supersedeCite(session);
     let closedMenu=false;
     for(const m of session.menus){if(m.list&&!m.list.hidden){m.close();closedMenu=true;}}
     if(closedMenu){stopIt(event);return;}
     if(session.snip){stopIt(event);cancelSnip(session);return;}
     if(session.lb&&!session.lb.root.hidden){stopIt(event);closeLightbox(session);return;}
     if(session.igView){stopIt(event);closeGraphicView(session);return;}
     if(session.citePop&&!session.citePop.hidden){stopIt(event);closeCitationPopover(session);return;}
     try{if(citeCard&&citeCard.isOpen(session)){stopIt(event);citeCard.close(session);return;}}catch(error){log(error);}
     // A figure's outline and its 설명받기 bar, while the pointer is on it.
     try{if(figureHover&&figureHover.current(session)){stopIt(event);figureHover.hide(session);return;}}catch(error){log(error);}
     if(session.figOpen&&session.fig&&session.fig.search&&session.fig.search.value){
      stopIt(event);session.fig.search.value='';syncFigureSearchClear(session);renderNavigatorTab(session);return;
     }
     if(isEditableTarget(event.target)&&event.target.closest&&event.target.closest('.sc-ra')){
      try{event.target.blur&&event.target.blur();}catch(_){}
      return;
     }
     // Picking exchanges to remove (startSelect).
     if(session.chatSelect){stopIt(event);endSelect(session);return;}
     // A folded card was put aside: Esc closes it only from its own bar.
     if(session.inline&&!session.inline.root.hidden&&(!session.inline.folded||session.inline.root.contains(event.target))){stopIt(event);closeInline(session);return;}
     if(hasPins(session)){stopIt(event);clearPins(session);return;}
     if(session.figOpen){stopIt(event);setFigureOpen(session,false);return;}
     return;
    }
    if(event.metaKey||event.ctrlKey||event.altKey)return;
    if(session.lb&&!session.lb.root.hidden){
     if(key==='ArrowLeft'||key==='['){stopIt(event);stepLightbox(session,-1);return;}
     if(key==='ArrowRight'||key===']'){stopIt(event);stepLightbox(session,1);return;}
     if(key==='+'||key==='='){stopIt(event);stepLightboxZoom(session,0.25);return;}
     if(key==='-'||key==='_'){stopIt(event);stepLightboxZoom(session,-0.25);return;}
     if(key==='0'){stopIt(event);resetLightboxTransform(session);return;}
     if(key==='p'||key==='P'){stopIt(event);if(session.lbItem){togglePin(session,session.lbItem);paintLightboxMeta(session);}return;}
     if(key==='g'||key==='G'){stopIt(event);if(session.lbItem){const p=session.lbItem.page;closeLightbox(session);jumpWithReturn(session,p);}return;}
     if(key==='c'||key==='C'){stopIt(event);toggleLightboxCaption(session);return;}
     return;
    }
    if(session.figOpen&&!isEditableTarget(event.target)){
     if(key==='['){stopIt(event);stepFigureBy(session,-1);return;}
     if(key===']'){stopIt(event);stepFigureBy(session,1);return;}
     const inRail=!!(event.target&&event.target.closest&&event.target.closest('.sc-fig'));
     if(inRail){
      if(key==='1'||key==='2'||key==='3'){
       const tabId=key==='1'?'figures':key==='2'?'refs':'outline';
       stopIt(event);session.figTab=tabId;paintFigureTab(session);renderNavigatorTab(session,{scrollActive:tabId==='outline'});return;
      }
      if(key==='/'&&session.fig&&session.fig.search){
       stopIt(event);try{session.fig.search.focus();}catch(_){}return;
      }
     }
    }
   };
   on(session,doc,'keydown',session.onKey,true);
   return rootEl;
  }
  /* Zotero 9's own Read Aloud shares the speech queue: offer to stop it rather than fight it. The reader where it
     plays is kept with the pending start, so the one that is stopped is that reader, not this one. */
  function buildClash(session,parent){
   const doc=session.doc,ui=session.ui;
   ui.clash=group(el(doc,'section',{'class':'sc-ra-card sc-ra-clash',hidden:true,role:'alert'},parent));
   el(doc,'p',{'class':'sc-ra-note',text:t('다른 읽어주기가 재생 중입니다. 중지하고 시작할까요?')},ui.clash);
   const row=el(doc,'div',{'class':'sc-ra-row sc-ra-wrap'},ui.clash);
   button(session,row,{label:'중지하고 시작',cls:'sc-ra-primary',mark:'audio',onClick:()=>{const pending=session.pendingPlay;session.pendingPlay=null;ui.clash.hidden=true;tabstops(session);if(!pending)return;
    // A reload this press is the first to see: the start it waited on was the old file's (its sentence, its page). As
    // every other press in that moment, it starts nothing and says why, and Zotero's own Read Aloud is left playing.
    let reloaded=false;try{reloaded=noteView(session);}catch(error){log(error);}
    if(reloaded){sayVisibly(session,t('파일이 다시 열려 읽어주기를 멈췄습니다. 다시 누르면 새 파일로 읽습니다.'),false);return;}
    stopBuiltIn(pending.reader);return pending.go();}});
   button(session,row,{label:'취소',cls:'sc-ra-secondary',mark:'view',onClick:()=>{session.pendingPlay=null;ui.clash.hidden=true;tabstops(session);}});
  }

  /* -- the player bar -- */
  /* Where the chosen voice is kept: Korean papers have their own. */
  const voiceKey=lang=>String(lang||'').toLowerCase().startsWith('ko')?'readAloudVoiceKo':'readAloudVoice';
  /* A breath at a paragraph end and a longer one before a section (ms at 1×), as a person reading aloud does. */
  const SPEECH_PAUSES={paragraph:450,section:900};
  const PLAY_TIP='본문만 읽어 줍니다. 그림·표 캡션, 참고문헌, 머리말·꼬리말·쪽 번호는 건너뜁니다(Zotero의 읽어주기는 페이지의 글을 모두 읽습니다). PDF에서 Alt(Option)+더블클릭하거나 글을 선택해 ‘여기서부터 듣기’를 누르면 그 문장부터 읽습니다.';
  function buildPlayer(session,parent){
   const doc=session.doc,ui=session.ui;
   const bar=group(el(doc,'section',{'class':'sc-ra-card sc-ra-player','aria-label':t('읽어주기')},parent));
   const row=el(doc,'div',{'class':'sc-ra-row sc-ra-transport'},bar);
   const keys=keyHints();
   ui.sectionPrev=button(session,row,{title:'이전 섹션',iconName:'sectionPrev',cls:'sc-ra-icon',mark:'audio',onClick:()=>withPlayer(session,p=>p.prevSection())});
   ui.prev=button(session,row,{title:'이전 문장',keys:keys.prev,iconName:'prev',cls:'sc-ra-icon',mark:'audio',onClick:()=>withPlayer(session,p=>p.prev())});
   ui.play=button(session,row,{label:'본문만 읽기',title:PLAY_TIP,keys:keys.toggle,iconName:'play',cls:'sc-ra-play',mark:'audio',onClick:()=>togglePlay(session)});
   ui.next=button(session,row,{title:'다음 문장',keys:keys.next,iconName:'next',cls:'sc-ra-icon',mark:'audio',onClick:()=>withPlayer(session,p=>p.next())});
   ui.sectionNext=button(session,row,{title:'다음 섹션',iconName:'sectionNext',cls:'sc-ra-icon',mark:'audio',onClick:()=>withPlayer(session,p=>p.nextSection())});
   ui.progress=el(doc,'p',{'class':'sc-ra-progress',text:''},bar);
   // How far into the paper the listening is: a plain track and fill, inside the card (no edge bar).
   ui.meter=el(doc,'div',{'class':'sc-ra-meter',role:'progressbar','aria-label':t('들은 분량'),'aria-valuemin':'0','aria-valuemax':'100','aria-valuenow':'0',hidden:true},bar);
   ui.meterFill=el(doc,'span',{'class':'sc-ra-meter-fill'},ui.meter);
   const opts=el(doc,'div',{'class':'sc-ra-row sc-ra-opts'},bar);
   const rateWrap=el(doc,'label',{'class':'sc-ra-rate'},opts);el(doc,'span',{text:t('속도')},rateWrap);
   ui.rate=el(doc,'input',{type:'range',min:'80',max:'180',step:'10',value:String(setting('readAloudSpeed',100)),'aria-label':t('읽는 속도'),'data-opens':'audio'},rateWrap);
   ui.rateText=el(doc,'span',{'class':'sc-ra-rate-text'},rateWrap);
   ui.rate.addEventListener('input',()=>{const pct=Number(ui.rate.value);ui.rateText.textContent=(pct/100).toFixed(1)+'×';});
   ui.rate.addEventListener('change',()=>setRate(session,Number(ui.rate.value)/100));
   ui.rateText.textContent=(Number(ui.rate.value)/100).toFixed(1)+'×';
   ui.voice=menu(session,opts,{label:'목소리',ariaLabel:'목소리 고르기',items:[{value:'',label:t('자동')}],current:'',mark:'audio',onPick:value=>setVoice(session,value)});
   // Short labels so the three fit side by side at any panel width; the full meaning is the tooltip.
   const filters=el(doc,'div',{'class':'sc-ra-seg',role:'group','aria-label':t('읽을 범위')},bar);ui.filters={};
   for(const[id,label,title]of [['body','본문','본문만 읽습니다'],['captions','+ 캡션','본문과 그림·표 캡션을 읽습니다'],['references','+ 참고문헌','본문, 캡션, 참고문헌까지 읽습니다']]){
    const b=el(doc,'button',{type:'button','class':'sc-ra-seg-btn','data-opens':'audio','data-filter':id,'aria-pressed':String(id==='body'),title:t(title)},filters);b.textContent=t(label);ui.filters[id]=b;
    b.addEventListener('click',event=>{event.stopPropagation();setFilter(session,id);});
   }
   ui.more=el(doc,'div',{'class':'sc-ra-row sc-ra-more',hidden:true},bar);
   ui.resume=button(session,ui.more,{label:'이어서 듣기',iconName:'play',cls:'sc-ra-link',mark:'audio',onClick:()=>resumeListening(session)});
   const why=el(doc,'details',{'class':'sc-ra-why'},bar);
   const sum=el(doc,'summary',{text:t('건너뛴 내용')},why);void sum;
   ui.why=el(doc,'pre',{'class':'sc-ra-pre'},why);
   why.addEventListener('toggle',()=>{if(why.open)fillWhy(session);});
  }
  async function fillWhy(session){
   try{
    const {structured}=await structure(session);
    session.ui.why.textContent=String(tools(session).debug?tools(session).debug(structured):'')||t('건너뛴 부분이 없습니다.');
   }catch(error){session.ui.why.textContent=describe(error);}
  }

  /* -- the head's menu --
     ⋯ in the panel's head: the two switches that work on the paper itself (그림 설명, 인용 이유 자동 표시), which were tiles of a
     grid at the top of the AI tab, and the language the AI answers in, which was a row of its own in the summary. Drawn
     as it opens, so it says what each is now. */
  function buildHeadMenu(session,parent){
   const doc=session.doc,wrap=el(doc,'span',{'class':'sc-ra-menu-wrap sc-ra-head-more'},parent);
   const toggle=el(doc,'button',{type:'button','class':'sc-ra-btn sc-ra-icon','data-safe':'view','aria-haspopup':'menu','aria-expanded':'false',title:t('패널 설정'),'aria-label':t('패널 설정')},wrap);
   toggle.appendChild(icon(doc,'more'));
   const list=el(doc,'div',{'class':'sc-ra-menu sc-ra-head-menu',role:'menu','aria-label':t('패널 설정'),hidden:true},wrap);
   const handle={wrap,toggle,list,close(){list.hidden=true;toggle.setAttribute('aria-expanded','false');}};
   toggle.addEventListener('click',event=>{
    event.stopPropagation();const open=list.hidden;for(const other of session.menus)other.close();
    if(open)fillHeadMenu(session,handle);
    list.hidden=!open;toggle.setAttribute('aria-expanded',String(open));tabstops(session);
   });
   session.menus.add(handle);return handle;
  }
  function fillHeadMenu(session,m){
   const doc=session.doc,list=m.list;list.replaceChildren();
   const item=(label,{role='menuitemcheckbox',checked=false,title='',disabled=false,onPick})=>{
    const b=el(doc,'button',{type:'button',role,'class':'sc-ra-menu-item','data-writes':'cache','aria-checked':String(!!checked)},list);
    if(title)b.title=t(title);
    b.textContent=label;b.disabled=!!disabled;
    b.addEventListener('click',event=>{event.stopPropagation();m.close();Promise.resolve().then(onPick).catch(error=>log(error));});
    return b;
   };
   el(doc,'div',{'class':'sc-ra-menu-head',role:'presentation',text:t('읽기 도구')},list);
   // Without the paper's structure (an older Zotero, or a PDF it could not read) hovering finds nothing to explain.
   const none=session.sdtState==='none';
   item(t('그림 설명'),{checked:!none&&figureHoverOn(),disabled:none,title:none?'이 PDF는 구조를 읽을 수 없어 쓸 수 없습니다.':'그림·표·수식에 마우스를 올려 설명받기',onPick:()=>setFigureHover(session,!figureHoverOn())});
   item(t('인용 이유 자동 표시'),{checked:citeAutoOn(),title:'인용 번호를 누르면 인용 이유도 함께 보여 줍니다. 끄면 카드에서 ‘인용 이유 묻기’를 눌러야 묻습니다.',onPick:()=>setCiteAuto(session,!citeAutoOn())});
   el(doc,'div',{'class':'sc-ra-menu-head',role:'presentation',text:t('AI 답 언어')},list);
   // Each language keeps its own summary and short texts. Not while a summary is being written in one of them.
   for(const[id,label]of [['English','English'],['Korean','한국어']])item(label,{role:'menuitemradio',checked:language()===id,disabled:session.summaryState==='loading',title:'AI 요약·대화를 이 언어로 씁니다',onPick:()=>setSummaryLanguage(session,id)});
   // The tabs and the toolbar's buttons move by a long press; this puts both back as they come.
   el(doc,'div',{'class':'sc-ra-menu-head',role:'presentation',text:t('버튼 순서')},list);
   const back=item(t('처음 순서로'),{role:'menuitem',disabled:!(savedOrder('tabOrder')||savedOrder('toolOrder')),title:'도구 막대와 오른쪽 탭의 버튼은 꾹 누른 채 끌어 옮깁니다',onPick:()=>resetOrder()});
   back.removeAttribute('aria-checked');
  }
  // A switch moved while the menu is open (from another reader's panel): the menu is drawn again.
  function paintSwitches(session){const m=session.ui&&session.ui.headMenu;if(m&&!m.list.hidden)fillHeadMenu(session,m);}

  /* -- the AI tab --
     Four rows, each opened on its name (arrangeAsk): 키워드 사전 and 3줄 요약 (reader-study.js), 요약 and 대화. */
  function buildAsk(session,pane){
   const doc=session.doc,ui=session.ui;
   if(study)try{study.buildBrief(session,pane);}catch(error){log(error);}
   const card=group(el(doc,'section',{'class':'sc-ra-card sc-ra-summary','aria-label':t('요약')},pane));
   const head=el(doc,'div',{'class':'sc-ra-card-head'},card);el(doc,'h3',{'class':'sc-ra-h3',text:t('요약')},head);
   ui.summaryCard=card;ui.summaryActions=el(doc,'div',{'class':'sc-ra-actions'},head);
   ui.summaryCopy=button(session,ui.summaryActions,{title:'요약 복사',iconName:'copy',cls:'sc-ra-icon',mark:'view',onClick:()=>copyText(session,summaryEntry(session)?.text||'')});
   ui.summaryMemo=button(session,ui.summaryActions,{title:'메모에 넣기',iconName:'note',cls:'sc-ra-icon',mark:'memo',onClick:()=>toMemo(session,summaryEntry(session)?.text||'',t('AI 요약'))});
   ui.summaryNoteSave=button(session,ui.summaryActions,{title:'하위 노트로 저장',iconName:'noteAdd',cls:'sc-ra-icon',mark:'note',onClick:()=>{const e=summaryEntry(session);return toNote(session,{heading:t('AI 요약'),text:e?.text||'',by:e?.by,model:e?.model});}});
   // Corrected by hand (editSummary); 다시 만들기 over such words takes a second press (confirmRedo).
   ui.summaryEdit=button(session,ui.summaryActions,{title:'요약 고치기',iconName:'pencil',cls:'sc-ra-icon',mark:'cache',onClick:()=>editSummary(session)});
   ui.summaryAgain=button(session,ui.summaryActions,{title:'다시 만들기',iconName:'refresh',cls:'sc-ra-icon',mark:'ai',onClick:()=>confirmRedo(session,'summary',summaryEntry(session),()=>runSummary(session,{force:true}))});
   ui.summaryBody=el(doc,'div',{'class':'sc-ra-md'},card);
   ui.summaryStart=button(session,card,{label:'요약 만들기',cls:'sc-ra-secondary',mark:'ai',onClick:()=>runSummary(session,{})});
   ui.summaryNote=el(doc,'p',{'class':'sc-ra-note'},card);
   const chat=el(doc,'section',{'class':'sc-ra-card sc-ra-chat','aria-label':t('대화')},pane);
   const chead=el(doc,'div',{'class':'sc-ra-card-head'},chat);el(doc,'h3',{'class':'sc-ra-h3',text:t('대화')},chead);
   const cactions=group(el(doc,'div',{'class':'sc-ra-actions'},chead));
   // Part of the conversation, picked (startSelect); 대화 지우기 still takes all of it.
   ui.selToggle=button(session,cactions,{title:'골라 지우기',iconName:'checks',cls:'sc-ra-icon',mark:'view',onClick:()=>session.chatSelect?endSelect(session):startSelect(session)});
   ui.selToggle.setAttribute('aria-pressed','false');
   ui.chatClear=button(session,cactions,{title:'대화 지우기',iconName:'trash',cls:'sc-ra-icon',mark:'cache',onClick:()=>clearChat(session)});
   /* The conversation runs on in the panel's own scroll, under the tab's other sections. In a box of its own inside
      the card it would be a window within a window: two scrollers, and a long answer read through a slot. */
   ui.chatList=group(el(doc,'div',{'class':'sc-ra-messages',role:'log','aria-live':'polite'},chat));
   // Room at the end of the tab, so the newest question can come to the top of the panel with its answer under it (fitChatRoom).
   ui.chatRoom=el(doc,'div',{'class':'sc-ra-chat-room','aria-hidden':'true',hidden:true},pane);
   buildAskBar(session);
   arrangeAsk(session,pane);
  }
  /* -- the question box --
     At the foot of the panel, under its scroller, whatever is scrolled above it: the quick questions, the box with the
     model it asks and Send, and the line that says what Enter does. It stays when
     the chat card is folded or moved. Over the box, while an answer is written, a line that says so,
     with Stop, and the question waiting behind it. Stop is never where Send is: a habitual second click there
     would cancel the answer just asked for. Shown with the AI tab (paintTab). */
  function buildAskBar(session){
   const doc=session.doc,ui=session.ui;
   const area=ui.askbar=el(doc,'div',{'class':'sc-ra-askbar',hidden:true},ui.main);
   ui.askState=group(el(doc,'div',{'class':'sc-ra-ask-state',hidden:true},area));
   ui.busy=el(doc,'div',{'class':'sc-ra-busy',role:'status',hidden:true},ui.askState);
   el(doc,'span',{'class':'sc-ra-busy-dot','aria-hidden':'true'},ui.busy);
   el(doc,'span',{'class':'sc-ra-busy-text',text:t('답을 쓰는 중…')},ui.busy);
   ui.stop=button(session,ui.busy,{title:'중지',label:'중지',cls:'sc-ra-link',mark:'view',onClick:()=>stopAnswer(session)});ui.stop.hidden=true;
   // The question waiting for the running answer, with the button that drops it: queued is never a surprise. Held back (paintAskState), it has one that asks it.
   ui.queued=el(doc,'div',{'class':'sc-ra-queued',hidden:true},ui.askState);
   ui.queuedText=el(doc,'span',{'class':'sc-ra-queued-text'},ui.queued);
   ui.queuedSend=button(session,ui.queued,{label:'지금 보내기',cls:'sc-ra-link',mark:'ai',onClick:()=>sendWaiting(session,waitingFor(session)[0])});
   button(session,ui.queued,{title:'대기 중인 질문 취소',iconName:'close',cls:'sc-ra-icon',mark:'view',onClick:()=>dropWaiting(session,waitingFor(session)[0])});
   // An exchange just deleted (dropQuestion), with the press that puts it back.
   ui.gone=el(doc,'div',{'class':'sc-ra-gone',role:'status',hidden:true},ui.askState);
   ui.goneText=el(doc,'span',{'class':'sc-ra-gone-text'},ui.gone);
   ui.goneBack=button(session,ui.gone,{label:'되돌리기',cls:'sc-ra-link',mark:'cache',onClick:event=>putBack(session,{keyboard:event.detail===0})});
   const chips=ui.askChips=group(el(doc,'div',{'class':'sc-ra-chips'},area));
   // The 3-line summary and the glossary have cards of their own at the top of this tab: not asked for twice here.
   const OWN_CARD=study?['tldr3','glossary']:[];
   for(const id of Object.keys(PC.QUICK)){
    if(OWN_CARD.includes(id))continue;
    const q=PC.QUICK[id];button(session,chips,{label:q.label,cls:'sc-ra-chip',mark:'ai',onClick:()=>sendQuick(session,id)});
   }
   // A notice about the answer (the paper could not be read, an old bridge) sits over the box, where it is read.
   ui.chatNote=el(doc,'p',{'class':'sc-ra-note'},area);
   const composer=ui.composer=group(el(doc,'div',{'class':'sc-ra-composer'},area));
   /* The question box is an editable <div>, not a <textarea>: the reader's KeyboardManager treats a key as a
      shortcut unless isTextBox(target) — <input type="text"> or contenteditable="true" — so in a textarea "r" or
      "l" started Zotero's Read Aloud and the arrows moved focus. Its window listeners run in the capture phase
      before anything on this panel, so the box has to be one Zotero recognises. */
   // What the next question is about, when it is some words of an answer (quoteText).
   ui.quote=el(doc,'div',{'class':'sc-ra-quote',hidden:true},composer);
   ui.quoteText=el(doc,'span',{'class':'sc-ra-quote-text'},ui.quote);
   button(session,ui.quote,{title:'인용 빼기',iconName:'close',cls:'sc-ra-icon',mark:'view',onClick:()=>{setQuote(session,null);toQuestionBox(session);}});
   ui.input=el(doc,'div',{'class':'sc-ra-input',contenteditable:'true',role:'textbox','aria-multiline':'true',spellcheck:'false','data-placeholder':t('이 논문에 대해 물어보세요'),'aria-label':t('질문 입력')},composer);
   // Only plain text goes in: a paste or a drop of formatted text would otherwise bring its markup along.
   const plain=(event,data)=>{
    const text=data&&typeof data.getData==='function'?String(data.getData('text/plain')||''):'';
    event.preventDefault();if(!text)return;
    let done=false;try{done=!!doc.execCommand('insertText',false,text);}catch(_){}
    if(!done)ui.input.appendChild(doc.createTextNode(text));
   };
   ui.input.addEventListener('paste',event=>plain(event,event.clipboardData));
   ui.input.addEventListener('drop',event=>plain(event,event.dataTransfer));
   /* Only the composition that was already open when we sent is swallowed; one the user starts afterwards is
      theirs to keep. A composition that never ends (focus taken away mid-word) must not arm the next clear. */
   ui.composing=false;ui.clearOnCommit=false;
   ui.input.addEventListener('compositionstart',()=>{ui.composing=true;ui.clearOnCommit=false;});
   ui.input.addEventListener('compositionend',()=>{ui.composing=false;if(ui.clearOnCommit){ui.clearOnCommit=false;setInputText(session,ui.holds);}syncSend(session);});
   ui.input.addEventListener('blur',()=>{ui.composing=false;ui.clearOnCommit=false;});
   // Send is dead on an empty box, so it looks dead: a click that does nothing and says nothing is a bug.
   ui.input.addEventListener('input',()=>syncSend(session));
   // Under the words: the model the question goes to at the left; at the right what it is about, and Send.
   const bar=el(doc,'div',{'class':'sc-ra-composer-bar'},composer);
   ui.model=buildModelPicker(session,bar);
   ui.mode=buildModeButton(session,bar);
   ui.send=button(session,bar,{title:'보내기',iconName:'send',cls:'sc-ra-send',mark:'ai',onClick:()=>sendTyped(session)});
   ui.input.addEventListener('keydown',event=>{
    // Enter sends; Shift+Enter is a new line; Enter that confirms a Korean/Japanese composition does not send.
    if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing&&event.keyCode!==229){event.preventDefault();sendTyped(session);}
   });
   ui.askHint=el(doc,'p',{'class':'sc-ra-hint',text:t(HINTS.paper)},area);
   // While exchanges are picked to go (startSelect), this line stands where the question box is, the rest hidden (paintSelect).
   const sel=ui.selbar=group(el(doc,'div',{'class':'sc-ra-selbar',hidden:true},area));
   ui.selCount=el(doc,'span',{'class':'sc-ra-selcount',role:'status','aria-live':'polite'},sel);
   ui.selAll=button(session,sel,{label:'모두 고르기',cls:'sc-ra-link',mark:'view',onClick:()=>selectAll(session)});
   button(session,sel,{label:'취소',cls:'sc-ra-link',mark:'view',onClick:()=>endSelect(session)});
   ui.selDrop=button(session,sel,{label:'삭제',iconName:'trash',cls:'sc-ra-seldrop',mark:'cache',onClick:()=>dropSelected(session)});
   syncSend(session);syncModel(session);syncMode(session);
  }
  /* 이 논문만: one button, pressed or not, for what a question typed here is about. Pressed, the paper's excerpts and
     summary go with it, and the answer keeps to them. Not pressed is 일반 대화: nothing of the paper is sent, so the
     answer is about the question alone, and the quick questions, all about the paper, step aside. Each goes on from its
     own turns only. Kept with this paper's conversation; a paper opened for the first time starts with it pressed. The
     button follows what is asked by another press (a follow-up, a passage of the page): it always says how the next
     typed question goes. */
  const MODE_TIPS={paper:'켜짐: 이 논문의 본문과 요약을 함께 보내, 논문 안에서 답합니다. 끄면 일반 대화입니다.',general:'꺼짐: 일반 대화입니다. 논문을 보내지 않고, 무엇이든 묻고 답합니다.'};
  const HINTS={paper:'Enter 전송 · Shift+Enter 줄바꿈 · AI 답은 원문에서 확인하세요',general:'Enter 전송 · Shift+Enter 줄바꿈 · 이 논문의 내용은 보내지 않습니다'};
  const chatMode=session=>session.data&&session.data.chatMode==='general'?'general':'paper';
  const modeOf=m=>m&&m.mode==='general'?'general':'paper';
  function buildModeButton(session,parent){
   const b=el(session.doc,'button',{type:'button','class':'sc-ra-only','aria-pressed':'true','data-writes':'cache',text:t('이 논문만')},parent);
   // Pressed with the mouse, the next thing is the question: the words go straight to the box.
   b.addEventListener('click',event=>{event.stopPropagation();setChatMode(session,chatMode(session)==='general'?'paper':'general');if(event.detail>0)toQuestionBox(session);});
   return b;
  }
  function setChatMode(session,mode){
   if(chatMode(session)===mode)return;
   if(mode==='general')session.data.chatMode='general';else delete session.data.chatMode;
   if(session.data.chat.length)syncMode(session);else renderChat(session);
   saveSoon(session,{drawn:'chat'});tabstops(session);
  }
  function syncMode(session){
   const ui=session.ui;if(!ui||!ui.mode)return;
   const mode=chatMode(session);
   ui.mode.setAttribute('aria-pressed',String(mode==='paper'));ui.mode.title=t(MODE_TIPS[mode]);
   ui.input.setAttribute('data-placeholder',t(session.quote?'이 부분에 대해 물어보세요':mode==='general'?'무엇이든 물어보세요':'이 논문에 대해 물어보세요'));
   ui.askHint.textContent=t(HINTS[mode]);
   ui.askChips.hidden=mode==='general'||!!session.chatSelect;
  }
  /* The model and the reasoning level the AI bridge is asked for, chosen where the question is asked: the
     choices of 설정 → 번역·AI → 로컬 AI 모델 and 추론 수준 (settings-schema.js; a test keeps the two lists the same),
     written to the same settings. With an address in the settings the model is that server's, shown and not a menu.
     A choice holds from the next answer, and the summary and brief shown are those filed under it.
     The ChatGPT models are those the bridge names (GPT-6.3-Astra, GPT-6-Luna, …), as the settings list them;
     the account's default model (codex with no model named) is offered only while the bridge names none. 설정 →
     메뉴에 보일 모델 leaves out the ones unchecked there; 자동 and the model chosen are always in. On 자동 the
     bridge (1.5.0) sends no reasoning level at all, so each model thinks at its own default (Claude Code's for a Claude
     model, Codex's list's for a ChatGPT one), and 자동 names that level for a ChatGPT model the bridge gives one for.
     A bridge before 1.5.0 sends Codex low, and 자동 says so. */
  const MODEL_CHOICES=[['auto','자동 (Claude Sonnet, 안 되면 ChatGPT)'],['sonnet','Claude Sonnet'],['opus','Claude Opus'],['haiku','Claude Haiku (가장 빠름)'],['fable','Claude Fable']];
  const CODEX_DEFAULT='ChatGPT (Codex 기본 모델)';
  const AUTO_BEFORE_OWN='자동 (Claude 기본값 · ChatGPT 낮음)';
  const EFFORT_CHOICES=[['auto','자동 (모델 기본값)'],['low','낮음 (가장 빠름)'],['medium','보통'],['high','높음'],['xhigh','매우 높음'],['max','최대 (가장 느림)']];
  function buildModelPicker(session,parent){
   const doc=session.doc,wrap=el(doc,'span',{'class':'sc-ra-menu-wrap sc-ra-model'},parent);
   const toggle=el(doc,'button',{type:'button','class':'sc-ra-pill','data-safe':'view','aria-haspopup':'menu','aria-expanded':'false','aria-label':t('답할 모델과 추론 수준')},wrap);
   const text=el(doc,'span',{'class':'sc-ra-pill-text'},toggle);toggle.appendChild(icon(doc,'up',12));
   // With an address in the settings: the model's name, read-only.
   const name=el(doc,'span',{'class':'sc-ra-model-name',hidden:true},wrap);
   // It opens upward: the box is at the foot of the panel.
   const list=el(doc,'div',{'class':'sc-ra-menu',role:'menu','aria-label':t('답할 모델과 추론 수준'),hidden:true},wrap);
   const handle={wrap,toggle,text,name,list,close(){list.hidden=true;toggle.setAttribute('aria-expanded','false');}};
   toggle.addEventListener('click',event=>{
    event.stopPropagation();const open=list.hidden;for(const other of session.menus)other.close();
    if(open)fillModelMenu(session,handle);
    list.hidden=!open;toggle.setAttribute('aria-expanded',String(open));
    if(open)askCodexModels(session,handle);
   });
   session.menus.add(handle);return handle;
  }
  /* The ChatGPT models the bridge names (assist.chatgptModels, kept a minute there), known to the session
     once asked (session.codexModels, null till then). The menu is filled from what is known, and again when the list
     comes if it is still open and the list is another. */
  function askCodexModels(session,m){
   let asked=null;try{asked=runtime.assist&&typeof runtime.assist.chatgptModels==='function'?runtime.assist.chatgptModels():null;}catch(_){asked=null;}
   if(!asked||typeof asked.then!=='function')return;
   asked.then(list=>{
    if(session.destroyed)return;
    const next=(Array.isArray(list)?list:[]).filter(one=>one&&typeof one.id==='string'&&one.id).map(one=>({id:one.id.toLowerCase(),name:typeof one.name==='string'&&one.name.trim()?one.name.trim():one.id,defaultEffort:EFFORT_LABEL[one.defaultEffort]?one.defaultEffort:null}));
    const known=session.codexModels,same=!!known&&known.length===next.length&&known.every((one,i)=>one.id===next[i].id&&one.name===next[i].name&&one.defaultEffort===next[i].defaultEffort);
    session.codexModels=next;
    codexNames.clear();for(const one of next)codexNames.set(one.id,one.name);
    // The button says the model chosen in the words the list gives it.
    if(m&&m.text&&!m.toggle.hidden)nameModel(m);
    if(!same&&m&&!m.list.hidden)fillModelMenu(session,m);
   },()=>{});
  }
  const hiddenModels=()=>new Set(String(runtime.pref('aiMenuHidden','')||'').split(',').map(part=>part.trim().toLowerCase()).filter(Boolean));
  const choiceOf=key=>String(runtime.pref(key,'auto')||'auto').trim().toLowerCase();
  function fillModelMenu(session,m){
   const doc=session.doc,model=choiceOf('aiLocalModel'),effort=choiceOf('aiEffort'),hidden=hiddenModels(),codex=session.codexModels;
   const models=[];
   for(const [value,label] of MODEL_CHOICES)if(value==='auto'||value===model||!hidden.has(value))models.push([value,t(label)]);
   for(const one of codex||[])if(one.id===model||!hidden.has(one.id))models.push([one.id,'ChatGPT · '+one.name]);
   if(codex&&!codex.length&&model!=='chatgpt')models.push(['chatgpt',t(CODEX_DEFAULT)]);
   // A model chosen in the settings that this list does not carry (직접 입력, a ChatGPT model the bridge no longer names) shows as it is, chosen.
   if(model==='custom')models.push(['custom',T('직접 입력: {0}',String(runtime.pref('aiModel','')||'').trim()||'—')]);
   else if(!models.some(([value])=>value===model))models.push([model,model==='chatgpt'?t(CODEX_DEFAULT):'ChatGPT · '+model]);
   // 자동 says what it means for the model chosen: each model's own level, named for a ChatGPT model the
   // bridge gives one for; with a bridge before 1.5.0, Claude's own and ChatGPT low.
   const bridge=localAI(),level=((codex||[]).find(one=>one.id===model)||{}).defaultEffort;
   const autoLabel=bridge&&bridge.ownLevel===false?t(AUTO_BEFORE_OWN):level&&EFFORT_LABEL[level]?T('자동 (모델 기본값: {0})',t(EFFORT_LABEL[level])):t(EFFORT_CHOICES[0][1]);
   const efforts=EFFORT_CHOICES.map(([value,label])=>[value,value==='auto'?autoLabel:t(label)]);
   // Filled again while open (the list came): the item that had the keyboard keeps it.
   const active=doc.activeElement,had=active&&m.list.contains(active)?[active.getAttribute('data-key'),active.getAttribute('data-value')]:null;
   m.list.replaceChildren();
   for(const [key,title,items,current] of [['aiLocalModel','로컬 AI 모델 (AI 브리지)',models,model],['aiEffort','추론 수준 (AI 브리지)',efforts,effort]]){
    el(doc,'div',{'class':'sc-ra-menu-head',role:'presentation',text:t(title)},m.list);
    for(const [value,label] of items){
     const b=el(doc,'button',{type:'button',role:'menuitemradio','aria-checked':String(value===current),'class':'sc-ra-menu-item','data-writes':'cache','data-key':key,'data-value':value},m.list);
     if(had&&had[0]===key&&had[1]===value)try{b.focus();}catch(_){}
     b.textContent=label;
     b.addEventListener('click',event=>{event.stopPropagation();m.close();pickModel(session,key,value).catch(log);});
    }
   }
  }
  async function pickModel(session,key,value){
   try{await runtime.setSetting(key,value,{apply:false});}catch(error){log(error);say(session,describe(error),true);return;}
   if(session.destroyed)return;
   syncModel(session);renderSummary(session);if(study)study.languageChanged(session);
  }
  /* The button's words: the model chosen and its level. A name that starts with GPT says whose it is, so there
     'ChatGPT · ' stands in the tooltip and the menu only: the button has little room beside 이 논문만. */
  function nameModel(m){
   const line=localLine();if(!line)return;
   m.text.textContent=line.replace(/^ChatGPT · (?=gpt-)/i,'');m.toggle.title=T('답할 모델: {0}',line);
  }
  function syncModel(session){
   const m=session.ui&&session.ui.model;if(!m)return;
   let ready=false;try{ready=!!runtime.assist?.available?.();}catch(_){ready=false;}
   const bridge=ready?localAI():null;
   m.wrap.hidden=!ready;m.toggle.hidden=!bridge;
   if(bridge){nameModel(m);m.name.hidden=true;if(session.codexModels===undefined){session.codexModels=null;askCodexModels(session,m);}return;}
   m.close();
   const typed=ready?String(runtime.pref('aiModel','')||'').trim():'';
   m.name.hidden=!typed;m.name.textContent=typed;m.name.title=t('이 서버의 모델입니다. 설정 → 번역·AI에서 바꿉니다.');
  }
  /* -- the AI tab's rows --
     Each row opens on its name. One opened with nothing in it is made then, once: the press is the one that sends, so
     its button says so (data-opens), and opened again after a failure or a stop the row says why, with 만들기. 대화 is
     open until it is closed and the others closed until opened; which are open is remembered for every paper (uiState
     askOpen). The order is fixed. */
  const ASK_ROWS=[['keys','키워드 사전'],['tldr','3줄 요약'],['summary','요약'],['chat','대화']];
  const askOpenSaved=()=>{const f=uiState().askOpen;return f&&typeof f==='object'&&!Array.isArray(f)?f:{};};
  function arrangeAsk(session,pane){
   const ui=session.ui;
   const nodes={keys:pane.querySelector(':scope > [data-brief="keys"]'),tldr:pane.querySelector(':scope > [data-brief="tldr"]'),
    summary:pane.querySelector(':scope > .sc-ra-summary'),chat:pane.querySelector(':scope > .sc-ra-chat')};
   const saved=askOpenSaved();ui.askSections={};
   for(const [id,name] of ASK_ROWS){
    const node=nodes[id];if(!node)continue;
    node.setAttribute('data-section',id);
    const head=node.querySelector(':scope > .sc-ra-card-head'),title=head&&head.querySelector('.sc-ra-h3');if(!head||!title)continue;
    title.replaceChildren();
    const fold=button(session,title,{label:name,iconName:'down',cls:'sc-ra-fold-btn',mark:id==='chat'?'view':'ai',onClick:()=>pressRow(session,id)});
    ui.askSections[id]={node,fold};
    pane.appendChild(node);
    openRow(session,id,id in saved?!!saved[id]:id==='chat',{remember:false});
   }
   if(ui.chatRoom)pane.appendChild(ui.chatRoom);
  }
  function openRow(session,id,open,{remember=true}={}){
   const s=session.ui.askSections&&session.ui.askSections[id];if(!s)return;
   s.node.setAttribute('data-folded',String(!open));
   s.fold.setAttribute('aria-expanded',String(!!open));s.fold.title=t(open?'이 구역 접기':'이 구역 펼치기');
   if(remember&&!session.probing){const state=uiState();state.askOpen={...askOpenSaved(),[id]:!!open};delete state.askFolded;delete state.askOrder;persistUI();}
   tabstops(session);
  }
  function pressRow(session,id){
   const s=session.ui.askSections&&session.ui.askSections[id];if(!s)return;
   const open=s.node.getAttribute('data-folded')==='true';
   openRow(session,id,open);
   if(!open||id==='chat'){fitChatRoom(session);return;}
   const made=session.askMade||(session.askMade=new Set());
   if(made.has(id)||!runtime.assist?.available?.())return;
   if(id==='summary'){
    if(summaryEntry(session)||(session.summaryState||'idle')!=='idle')return;
    made.add(id);runSummary(session,{}).catch(error=>log(error));return;
   }
   if(study&&typeof study.openBrief==='function'&&study.openBrief(session,id))made.add(id);
  }
  /* What scrollTop brings a node to the top of a scroller: where it is, measured from the scroller's top. */
  const topIn=(scroller,node)=>Number(node.getBoundingClientRect().top)-Number(scroller.getBoundingClientRect().top)+(Number(scroller.scrollTop)||0);
  const QUESTION_GAP=8;
  // The question brought to the top, with the line that names its conversation when it is the first of it.
  const anchorNode=session=>{
   const on=session.chatAnchor||null,fix=on&&fixing(session),q=!on?null:fix&&fix.entry===on?fix.root:bubbleOf(session,on),over=q&&q.previousElementSibling;
   return over&&over.classList.contains('sc-ra-turn')?over:q;
  };
  // A message's bubble in the list, or null.
  function bubbleOf(session,m){const at=session.data.chat.indexOf(m);return at<0?null:session.ui.chatList.querySelector(`.sc-ra-msg[data-index="${at}"]`);}
  /* The newest question is brought to the top of the panel (renderChat 'question') and its answer comes in under it,
     where it is read from its start. When what follows the question is shorter than the panel, the room at the end of
     the tab makes up the difference: it shrinks as the answer grows and is gone once the answer fills the panel. */
  function fitChatRoom(session){
   const ui=session.ui,room=ui&&ui.chatRoom,body=ui&&ui.body;if(!room||!body)return;
   if(ui.panes&&ui.panes.ask&&ui.panes.ask.hidden)return;
   const q=anchorNode(session);
   let need=0;
   try{
    // A folded conversation has nothing on screen to make room for.
    if(q&&Number(q.getBoundingClientRect().height)>0){
     const have=room.hidden?0:Number.parseFloat(room.style.height)||0;
     need=Math.max(0,Math.ceil(topIn(body,q)-QUESTION_GAP+Number(body.clientHeight)-(Number(body.scrollHeight)-have)));
    }
   }catch(_){need=0;}
   room.hidden=!(need>0);room.style.height=(need>0?need:0)+'px';
  }
  /* The AI tab measured again: the room for the conversation. Only while it is the tab shown. */
  function refitAsk(session){
   const pane=session.ui&&session.ui.panes&&session.ui.panes.ask;if(!pane||pane.hidden||session.destroyed)return;
   fitChatRoom(session);
  }
  /* Stop ends the exchange: the running answer, and with it what was to go out behind it. Those questions are held back,
     each on its line over the box, and none is sent by itself. */
  function stopAnswer(session){
   session.held=true;
   try{session.chatToken&&session.chatToken.cancel();}catch(_){}
   renderChat(session);
  }
  /* The summary for the settings `a`: model, language, server and prompt revision. A summary saved before
     0.59.24 (keyed "model|language" only) is still shown for the same model and language. With the reader's other
     computers, which may ask another model, it is the latest one in the language: the same one on all of them, and still
     so when the exchange has been turned off since. One put right by hand stands before all that were made without knowing
     of it (`over`: when those were put right that a summary was made over, runSummary). */
  function summaryFor(session,a){
   const all=session.data&&session.data.summary;if(!all)return null;
   if(together()||session.data.sync){
    const at=x=>Number(x.editedAt||x.at)||0,mine=Object.entries(all).filter(([key,x])=>x&&(x.language||key.split('|')[1])===a.language).map(([,x])=>x);
    const over=new Set(mine.flatMap(x=>Array.isArray(x.over)?x.over:[])),stands=x=>x.editedAt&&!over.has(x.editedAt)?1:0;
    return mine.sort((x,y)=>stands(y)-stands(x)||at(y)-at(x))[0]||null;
   }
   const legacy=all[a.model+'|'+a.language];
   return all[summaryKeyOf(a)]||(legacy&&!legacy.rev?legacy:null)||null;
  }
  const summaryEntry=session=>summaryFor(session,aiSettings());
  /* What the reader already has around this paper (paper-chat.libraryBlock): its tags and memo, the collections it
     is in and up to 15 other papers there, those sharing the most tags first. Titles only; '' when there is none. */
  function libraryContext(item){
   try{
    if(!item)return '';
    const tags=(item.getTags?.()||[]).map(x=>String(x.tag||x)).filter(Boolean);
    const memo=String(runtime.entry?.(item)?.remark||'');
    const collections=[],seen=new Set([item.id]),pool=[];
    for(const id of (item.getCollections?.()||[]).slice(0,6)){
     const c=Z.Collections&&Z.Collections.get?Z.Collections.get(id):null;if(!c)continue;
     collections.push(String(c.name||''));
     for(const other of (c.getChildItems?.(false)||[]).slice(0,400)){
      if(!other||seen.has(other.id)||(other.isRegularItem&&!other.isRegularItem()))continue;seen.add(other.id);
      const theirs=new Set((other.getTags?.()||[]).map(x=>String(x.tag||x)));
      pool.push({other,shared:tags.filter(x=>theirs.has(x)).length,added:String(fieldOf(other,'dateAdded')||other.dateAdded||'')});
     }
    }
    pool.sort((a,b)=>b.shared-a.shared||(b.added>a.added?1:b.added<a.added?-1:0));
    const neighbours=pool.slice(0,15).map(({other})=>({title:fieldOf(other,'title'),year:(/\d{4}/.exec(fieldOf(other,'date'))||[''])[0]}));
    return PC.libraryBlock({memo,tags,collections,neighbours});
   }catch(error){log(error);return '';}
  }
  // assist.js's sentence, with this computer's command in it and already in the panel's language.
  const NO_AI='설정에서 AI 서버 주소와 모델을 먼저 입력하세요. 이 컴퓨터의 Claude·ChatGPT 계정을 쓰려면 AI 브리지를 설치하세요. 플러그인 폴더에서 실행: {0}';
  // On Windows the settings install the bridge (assist.js ADVICE); the command still follows.
  const noAIText=()=>{try{const pair=ASSIST.ADVICE&&ASSIST.ADVICE.noAI;if(pair)return T(pair[setupHere()?1:0],installCmd());}catch(_){}return T(NO_AI,installCmd());};
  /* Where a press sends the paper: the bridge's account, or the server's host. */
  const aiPlace=()=>{try{const s=runtime.assist&&typeof runtime.assist.status==='function'?runtime.assist.status():null;if(!s||!s.available)return '';return s.source==='bridge'?accountName(s.provider||'claude'):String(s.label||'');}catch(_){return '';}};
  /* -- a person's own words --
     키워드 사전, 3줄 요약 and 요약 can be put right by hand. 고치기 opens the words as they are kept (the summary's markdown,
     the glossary's "term — meaning" lines, the three numbered lines) in an editable <div>, for the reason the question
     box is one (buildAskBar), with 취소 and 저장 under it. Saved with a change, the entry keeps when (editedAt): the line
     under it adds 직접 고침, and the pointer resting on the words or on that line shows the day and the time. 다시 만들기
     then takes a second press before the AI's new words replace the reader's (confirmRedo). The box is a child of the
     card beside what renderSummary and renderBrief redraw, so a redraw while it is open leaves what is typed in it.
     A question of the conversation opens in the same box (editQuestion). Its words are asked, not saved (`ask`): the
     button is 보내기, and Enter and Shift+Enter do what they do in the question box. `about`: the words it is about, over it. */
  const stampOf=at=>{const d=new Date(at);if(!Number.isFinite(d.getTime()))return '';const two=n=>String(n).padStart(2,'0');return d.getFullYear()+'-'+two(d.getMonth()+1)+'-'+two(d.getDate())+' '+two(d.getHours())+':'+two(d.getMinutes());};
  function editedTip(at){const when=stampOf(at);return when?T('직접 고침 · {0}',when):t('직접 고침');}
  function showEdited(node,entry){
   if(!node)return;
   if(entry&&entry.editedAt){node.setAttribute('data-edited','true');node.setAttribute('title',editedTip(entry.editedAt));}
   else{node.removeAttribute('data-edited');node.removeAttribute('title');}
  }
  function editing(session,kind){return !!(session&&session.edits&&session.edits[kind]);}
  function openEditor(session,{kind,card,before=null,entry,text,label,limit=20000,paint,put=null,back=null,ask=null,left=null,leave=null,waits=null,rejoin=null,about='',focus=true}){
   const doc=session.doc,edits=session.edits||(session.edits={});
   if(!entry||!card||edits[kind])return;
   const root=el(doc,'div',{'class':'sc-ra-edit','data-edit':kind});
   card.insertBefore(root,before&&before.parentNode===card?before:null);
   if(about)el(doc,'span',{'class':'sc-ra-quote-text',text:'“'+clip(about,240)+'”'},el(doc,'div',{'class':'sc-ra-quote'},root));
   const box=el(doc,'div',{'class':'sc-ra-edit-box',contenteditable:'true',role:'textbox','aria-multiline':'true',spellcheck:'false','aria-label':t(label)},root);
   box.textContent=text;
   // Text alone is read as it is; the lines a press of Enter makes (<br>, <div>) are read by innerText, which turns them into breaks.
   const read=()=>{const rich=!!box.firstElementChild;const v=rich&&typeof box.innerText==='string'?box.innerText:box.textContent;return String(v||'').replace(/\u00a0/g,' ').replace(/\r\n?/g,'\n');};
   // Only plain text goes in, as in the question box.
   const plain=(event,data)=>{
    const words=data&&typeof data.getData==='function'?String(data.getData('text/plain')||''):'';
    event.preventDefault();if(!words)return;
    let done=false;try{done=!!doc.execCommand('insertText',false,words);}catch(_){}
    if(!done)box.appendChild(doc.createTextNode(words));
    sync();
   };
   box.addEventListener('paste',event=>plain(event,event.clipboardData));
   box.addEventListener('drop',event=>plain(event,event.dataTransfer));
   const row=group(el(doc,'div',{'class':'sc-ra-row sc-ra-edit-row'},root));
   if(!ask)el(doc,'span',{'class':'sc-ra-hint',text:t(isMacOS()?'⌘+Enter 저장 · Esc 취소':'Ctrl+Enter 저장 · Esc 취소')},row);
   const cancel=button(session,row,{label:'취소',cls:'sc-ra-link',mark:'view',onClick:()=>close(false)});
   const save=button(session,row,{label:ask?'보내기':'저장',cls:'sc-ra-primary',mark:ask?'ai':'cache',onClick:()=>close(true)});
   // The line under the question box names the keys that send; here the buttons do.
   if(ask)for(const [b,key,said] of [[cancel,'Escape','Esc'],[save,'Enter','Enter']]){b.title+=' ('+said+')';b.setAttribute('aria-keyshortcuts',key);}
   function sync(){save.disabled=!clean(read());}
   box.addEventListener('input',sync);
   let composing=false;
   box.addEventListener('compositionstart',()=>{composing=true;});
   box.addEventListener('compositionend',()=>{composing=false;});
   // Esc puts it back as it was and Ctrl+Enter (⌘+Enter) keeps it, or Enter asks it; a key that closes a Korean composition does neither.
   box.addEventListener('keydown',event=>{
    if(event.isComposing||event.keyCode===229)return;
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close(false);}
    else if(event.key==='Enter'&&(ask?!event.shiftKey:event.ctrlKey||event.metaKey)){event.preventDefault();event.stopPropagation();close(true);}
   });
   // `waits`: the question of the line that is in the box now, and `rejoin` puts it back there without sending it. `leave` takes
   // the words when their question has left the conversation (fixing).
   const rec={root,box,entry,read,close,waits,rejoin,leave};
   function close(keep){
    if(edits[kind]!==rec)return;
    const next=keep?read().trim():'';if(keep&&!clean(next))return;
    // Saved as it was opened: nothing was changed, so nothing says it was.
    // `put`: made anew meanwhile in another reader of the paper, the entry stands again in its place with these words.
    if(keep&&!ask&&next!==String(text).trim()){entry.text=next.slice(0,limit);entry.editedAt=Date.now();if(put)put();saveSoon(session,{drawn:kind==='summary'?kind:'brief'});}
    delete edits[kind];const away=()=>{try{root.remove();}catch(_){}};
    if(session.destroyed)return away();
    if(keep&&ask){away();return ask(next,{composing});}
    // `left`: what the words in it were taken from, put back when they are not asked.
    if(left)left();
    // At the end of the tab the scroller slips up as the box goes; the words then stand in its place.
    keepingPlace(session.ui.body,()=>{away();try{paint(session);}catch(error){log(error);}});
    // `back` is the button that opened it, or finds it when it was drawn again meanwhile.
    try{const b=typeof back==='function'?back():back;if(b&&!b.hidden)b.focus();}catch(_){}
   }
   edits[kind]=rec;sync();
   try{paint(session);}catch(error){log(error);}
   if(focus)try{box.focus();caretAtEnd(box);}catch(_){}
  }
  // The caret goes after the last word of an editable box.
  function caretAtEnd(box){
   const doc=box.ownerDocument;
   try{
    const range=doc.createRange(),selection=doc.getSelection?doc.getSelection():doc.defaultView.getSelection();
    range.selectNodeContents(box);range.collapse(false);selection.removeAllRanges();selection.addRange(range);
   }catch(_){}
  }
  /* 다시 만들기 over words changed by hand: the first press says what it would replace, a second within 7 s does it. */
  function confirmRedo(session,kind,entry,run){
   if(!entry||!entry.editedAt)return run();
   const armed=session.redoArmed||(session.redoArmed={}),was=armed[kind];
   if(was&&was.entry===entry&&Date.now()-was.at<7000){delete armed[kind];return run();}
   armed[kind]={entry,at:Date.now()};
   say(session,t('직접 고친 내용이 있습니다. 한 번 더 누르면 AI가 새로 만든 것으로 바꿉니다.'));
  }
  function editSummary(session){
   const ui=session.ui,entry=summaryEntry(session);
   if(!entry||session.summaryState==='loading')return;
   const all=session.data.summary,key=Object.keys(all).find(k=>all[k]===entry),own=summaryKeyOf(aiSettings());
   // One made meanwhile would be shown before an entry of the older kind of key (summaryFor): it goes. Of several computers' the latest is shown.
   openEditor(session,{kind:'summary',card:ui.summaryCard,before:ui.summaryStart,entry,text:String(entry.text||''),label:'요약 고치기',limit:20000,paint:renderSummary,put:()=>{const all=session.data.summary;all[key]=entry;if(own!==key&&!together())delete all[own];},back:ui.summaryEdit});
  }
  function setSummaryLanguage(session,lang){
   if(session.summaryState==='loading'||language()===lang)return;
   Promise.resolve(runtime.setSetting('aiLanguage',lang,{apply:false})).then(()=>{if(!session.destroyed){renderSummary(session);if(study)study.languageChanged(session);}}).catch(log);
  }
  function renderSummary(session){return keepSelected(session,session.ui.summaryBody,()=>drawSummary(session));}
  function drawSummary(session){
   const ui=session.ui,entry=summaryEntry(session),state=session.summaryState||'idle';
   const configured=!!runtime.assist?.available?.();
   ui.summaryBody.replaceChildren();ui.summaryNote.textContent='';ui.summaryNote.removeAttribute('title');
   // While it is corrected by hand (editSummary), the words and the icons give way to the box.
   const has=!!entry&&state!=='loading',fixing=editing(session,'summary');
   for(const b of [ui.summaryCopy,ui.summaryMemo,ui.summaryNoteSave,ui.summaryEdit,ui.summaryAgain])if(b)b.hidden=!has||fixing;
   ui.summaryStart.hidden=has||state==='loading';
   ui.summaryBody.hidden=fixing;showEdited(ui.summaryBody,has?entry:null);
   if(state==='loading'){
    // The summary as it streams in: what has arrived, then the line saying more is coming.
    const draft=String(session.summaryDraft||'');
    if(draft){const box=el(session.doc,'div',{},ui.summaryBody);renderMarkdown(session.doc,box,draft,{pages:pageCount(session.reader),onPage:page=>goToPage(session,page)});}
    el(session.doc,'p',{'class':'sc-ra-muted',text:t('요약하는 중…')},ui.summaryBody);
   }
   else if(entry){
    renderMarkdown(session.doc,ui.summaryBody,entry.text,{pages:pageCount(session.reader),onPage:page=>goToPage(session,page)});
    // The account that answered, and (with the bridge) the model and level it was filed under: "Claude 계정 · opus·high".
    const who=[byLabel(entry.by),entry.by?tagLabel(entry.model):''].filter(Boolean).join(' · ')||entry.model||t('모델 미표기');
    ui.summaryNote.textContent=T('{0} · {1}',who,new Date(entry.at).toLocaleDateString())+(stoodIn(entry)?' · '+t(FALLBACK_NOTE):'')+(entry.truncated?' · '+t('긴 논문이라 일부만 읽혔습니다'):'')+(entry.incomplete?' · '+t('요약이 중간에 끊겼습니다. 다시 만들어 보세요.'):'');
    if(entry.editedAt){ui.summaryNote.textContent+=' · '+t('직접 고침');ui.summaryNote.setAttribute('title',editedTip(entry.editedAt));}
   }else if(state==='error'){el(session.doc,'p',{'class':'sc-ra-error',text:session.summaryError||''},ui.summaryBody);}
   else ui.summaryNote.textContent=(configured?(aiPlace()?T('눌러야 보냅니다 · {0}. 본문 일부, 제목·초록, 이 논문의 태그·메모와 같은 컬렉션 논문 제목을 보냅니다.',aiPlace()):t('눌러야 AI 서버로 보냅니다. 본문 일부, 제목·초록, 이 논문의 태그·메모와 같은 컬렉션 논문 제목을 보냅니다.')):noAIText())+(configured&&localLine()?' '+T('모델: {0}.',localLine()):'')+(configured&&bridgeNotice()?' '+bridgeNotice():'');
  }
  async function runSummary(session,{force=false,auto=false}={}){
   if(session.summaryState==='loading')return;
   if(!force&&summaryEntry(session)){renderSummary(session);return;}
   // The job starts at the click: closing the reader cancels it through the extraction too.
   const token=session.summaryToken=TR.token(),began=Date.now(),had=summaryEntry(session);
   session.summaryState='loading';session.summaryError='';renderSummary(session);
   try{
    // Asked for before the saved work was read, and there is one in it: that one is shown.
    await untilCancelled(whenLoaded(session),token);
    if(!force&&summaryEntry(session)){session.summaryState='idle';renderSummary(session);return;}
    let structured=null;try{structured=(await untilCancelled(structure(session),token)).structured;}catch(error){if(isCancel(error,token))throw error;log(error);}
    const item=itemOf(session.reader),meta={title:fieldOf(item,'title'),abstract:fieldOf(item,'abstractNote')};
    const input=PC.summaryInput(structured||{},{meta,pageBase:PAGE_BASE}),old=pagesWatch(session);
    if(session.destroyed||token.cancelled)return;
    // Frozen as the request starts, and the key it is filed under when it returns, whatever the settings are by then.
    const frozen=aiSettings(),key=summaryKeyOf(frozen);
    session.summaryDraft='';let timer=null;
    const refresh=()=>{timer=null;if(!session.destroyed&&session.summaryState==='loading'&&session.summaryToken===token)renderSummary(session);};
    const onDelta=(piece,all)=>{if(token.cancelled)return;session.summaryDraft=all;if(timer===null&&!session.destroyed&&session.doc.defaultView)timer=session.doc.defaultView.setTimeout(refresh,90);};
    let text,incomplete=null;
    try{text=await runtime.assist.paperSummary({title:input.title,abstract:input.abstract,text:input.text,library:libraryContext(item)},{language:frozen.language,signal:token,onDelta,onFinish:f=>{incomplete=f&&f.incomplete||null;}});}
    finally{session.summaryDraft='';if(timer!==null){try{session.doc.defaultView.clearTimeout(timer);}catch(_){}}}
    if(session.destroyed)return;
    // Words put right by hand stand when this was not asked to replace them: in another reader of the paper since, or before in a file that could be read only now (takeBack).
    const all=session.data.summary,there=summaryFor(session,frozen);
    const several=together()||!!session.data.sync,over=several?Object.values(all).filter(x=>x&&x.editedAt).map(x=>x.editedAt):[];
    const stays=there&&there.editedAt&&(there.editedAt>began||there!==had);
    if(!stays)all[key]={text,at:Date.now(),prior:old()||undefined,model:frozen.model,language:frozen.language,endpoint:frozen.endpoint,rev:frozen.rev,truncated:input.truncated,incomplete:incomplete||undefined,by:answeredBy()||undefined,over:over.length?over:undefined};
    const keys=Object.keys(all),time=k=>Number(all[k].editedAt||all[k].at)||0;
    if(!several&&keys.length>6)delete all[keys[0]];
    // Of several computers' (as many as record-merge.js lets in) the oldest go for a new one.
    if(several&&!stays){const rest=keys.filter(k=>k!==key).sort((x,y)=>time(x)-time(y));while(rest.length>=20)delete all[rest.shift()];}
    session.summaryState='done';saveSoon(session,{drawn:'summary'});
   }catch(error){session.summaryState='error';session.summaryError=describe(error);}
   if(!session.destroyed)renderSummary(session);
  }

  /* -- chat -- */
  const MESSAGE_ROLE={user:'user',assistant:'assistant'},LONG_ANSWER=900;
  // "(p. 4)" in an answer goes to the paper's page; in a general one it is no page of this paper.
  const pageLinks=(session,m)=>modeOf(m)==='general'?{}:{pages:pageCount(session.reader),onPage:page=>goToPage(session,page)};
  // What a memo or a note is headed: beside the paper, a general answer says it was not read from it.
  const answerName=m=>t(modeOf(m)==='general'?'AI 답변 (일반 대화)':'AI 답변');
  /* scroll: 'keep' (the default) leaves the list where the reader put it, also while an answer streams in, so a long
     answer is read from its start; 'question' brings a question just sent (`of`) to the top; 'bottom' is for a
     conversation shown again. An answer longer than LONG_ANSWER is folded unless it is the newest, with a button to
     unfold it. */
  function renderChat(session,options){
   // Another computer's messages can come in before it: whose words were selected is told by the message then.
   const messageOf=session.data.sync?text=>{const bubble=text.closest('.sc-ra-msg');return bubble?(session.drawn||[])[Number(bubble.getAttribute('data-index'))]:null;}:null;
   keepSelected(session,session.ui.chatList,()=>drawChat(session,options),messageOf);
   if(session.behind)session.behind.delete('chat');
  }
  /* What the reader is at stays where it is in the panel as messages come or go above it that no press here was about: in
     another reader of the paper, out of its file (takeBack), or the oldest of a long conversation (trimChat). That is the
     box being typed in, or the first message in sight of a conversation that fills half the panel or more; with the records
     of several computers, the first of the kept explanations too. When that one goes itself, what comes in its place stands
     where it began; begun out of sight, the next one in sight stays. */
  function keepingSight(session,draw){
   const {body,chatList}=session.ui,rect=n=>n.getBoundingClientRect(),down=n=>rect(n).top-rect(body).top;let marks=[];
   try{
    const inSight=n=>rect(n).height>0&&rect(n).bottom>rect(body).top&&rect(n).top<rect(body).bottom;
    const on=session.doc.activeElement,typed=on&&body.contains(on)?on.closest('.sc-ra-edit'):null;
    const kept=()=>session.data.sync?[...body.querySelectorAll('.sc-st-ex')]:[],nameOf=n=>n.getAttribute('data-id');
    let seen=typed&&inSight(typed)?[typed]:[...chatList.querySelectorAll('.sc-ra-msg,.sc-ra-edit'),...kept()].filter(inSight);
    if(!typed&&seen.length&&down(seen[0])>rect(body).height/2)seen=[];
    // How one is found again when it has been drawn anew.
    const finder=n=>{
     if(n.classList.contains('sc-ra-edit'))return ()=>body.contains(n)?n:null;
     if(n.classList.contains('sc-st-ex')){const id=nameOf(n);return ()=>kept().find(x=>nameOf(x)===id)||null;}
     const m=(session.drawn||[])[Number(n.getAttribute('data-index'))];return ()=>bubbleOf(session,m);
    };
    marks=seen.map(n=>({at:down(n),find:finder(n)}));
   }catch(_){}
   draw();
   try{
    const mark=marks.length&&marks[0].at>=0?marks[0]:marks.find(x=>x.find()),n=mark&&mark.find(),moved=n?down(n)-mark.at:0;
    if(Math.abs(moved)>=1)body.scrollTop=(Number(body.scrollTop)||0)+moved;
   }catch(_){}
  }
  function drawChat(session,{scroll='keep',of=null}={}){
   const ui=session.ui,doc=session.doc,list=ui.chatList,body=ui.body;
   let kept=0;try{kept=Number(body.scrollTop)||0;}catch(_){}
   const messages=session.data.chat;session.drawn=messages.slice();
   /* A question being put right keeps its box where it stands, and the conversation is drawn round it (`above`, then
      `into`): what is typed there, and a word an input method still has open, are never touched. */
   const fix=fixing(session);let into=list,above=null;
   if(fix)into=doc.createDocumentFragment();else list.replaceChildren();
   // Picking (startSelect) ends when nothing is left to pick or an answer starts.
   if(session.chatSelect&&(session.chatBusy||!messages.length))session.chatSelect=null;
   const choosing=session.chatSelect||null;
   if(ui.chatClear)ui.chatClear.hidden=!messages.length||!!choosing;
   if(ui.selToggle)ui.selToggle.hidden=!messages.length||!!session.chatBusy;
   if(!messages.length){el(doc,'p',{'class':'sc-ra-muted',text:t(chatMode(session)==='general'?'아직 대화가 없습니다. 아래에 질문을 입력하세요.':'아직 대화가 없습니다. 아래 버튼을 누르거나 질문을 입력하세요.')},list);}
   let newest=-1;messages.forEach((m,i)=>{if(m.role==='assistant')newest=i;});
   const open=session.unfolded||(session.unfolded=new Set()),shut=session.folded||(session.folded=new Set());
   // The answer that stood open here as the newest stays open under one asked for in another reader of the paper: it may be being read.
   if(session.newestAt&&chatBehind(session)&&!shut.has(session.newestAt))open.add(session.newestAt);
   session.newestAt=newest>=0?messages[newest].at:0;
   // Picking, each exchange is a group with its round mark: a press on the mark or anywhere on the group picks it.
   const holder=new Map();
   // Where the conversation turns from the paper to anything else, or back, a quiet line names what follows.
   let mode='paper';
   const turn=m=>{if(modeOf(m)===mode)return;mode=modeOf(m);el(doc,'div',{'class':'sc-ra-turn','data-mode':mode},into).appendChild(el(doc,'span',{text:t(mode==='general'?'일반 대화':'이 논문')}));};
   if(choosing)for(const g of exchangesOf(messages)){
    const key=messages[g[0]],on=choosing.has(key);
    turn(key);
    const box=el(doc,'div',{'class':'sc-ra-selgroup','data-selected':String(on)},list);
    const mark=button(session,box,{title:'이 대화 고르기',iconName:'check',cls:'sc-ra-selmark',mark:'view',onClick:()=>toggleSelect(session,key,box,mark)});
    mark.setAttribute('role','checkbox');mark.setAttribute('aria-checked',String(on));
    box.addEventListener('click',event=>{const at=event.target;if(at&&at.closest&&at.closest('button,a'))return;toggleSelect(session,key,box,mark);});
    for(const i of g)holder.set(i,box);
   }
   messages.forEach((m,index)=>{
    if(!choosing)turn(m);
    if(fix&&fix.entry===m){above=into;into=doc.createDocumentFragment();return;}
    const bubble=el(doc,'article',{'class':'sc-ra-msg sc-ra-msg-'+(MESSAGE_ROLE[m.role]||'assistant'),'data-index':index},holder.get(index)||into);
    const long=m.role==='assistant'&&!m.streaming&&String(m.content||'').length>LONG_ANSWER;
    if(long)bubble.setAttribute('data-folded',String(index===newest?shut.has(m.at):!open.has(m.at)));
    const body=el(doc,'div',{'class':'sc-ra-md'},bubble);
    if(m.role==='assistant')renderMarkdown(doc,body,(m.streaming?PC.splitFollowUps(m.content).body:m.content)||(m.streaming?'…':''),pageLinks(session,m));
    else body.textContent=m.content;
    if(m.error)el(doc,'p',{'class':'sc-ra-error',text:m.error},bubble);
    else if(m.role==='assistant'&&m.incomplete&&!m.streaming)el(doc,'p',{'class':'sc-ra-error',text:t(m.content?'답변이 중간에 끊겼습니다. 다시 물어보세요.':'답을 받지 못했습니다. 다시 물어보세요.')},bubble);
    if(m.role==='assistant'&&!m.streaming&&stoodIn(m))el(doc,'p',{'class':'sc-ra-msg-by',text:t(FALLBACK_NOTE)},bubble);
    if(!choosing&&m.role==='assistant'&&!m.streaming&&m.content){
     const actions=el(doc,'div',{'class':'sc-ra-actions sc-ra-msg-actions'},bubble);
     if(long){
      const folded=()=>bubble.getAttribute('data-folded')==='true';
      const fold=button(session,actions,{label:folded()?'더 보기':'줄여 보기',cls:'sc-ra-link sc-ra-fold',mark:'view',onClick:()=>{
       const next=!folded(),name=t(next?'더 보기':'줄여 보기');bubble.setAttribute('data-folded',String(next));
       if(next){open.delete(m.at);shut.add(m.at);}else{open.add(m.at);shut.delete(m.at);}
       const text=fold.querySelector('.sc-ra-btn-text');if(text)text.textContent=name;fold.setAttribute('aria-label',name);fold.title=name;
       fold.setAttribute('aria-expanded',String(!next));
      }});
      fold.setAttribute('aria-expanded',String(!folded()));
     }
     if((m.error||m.incomplete)&&Array.isArray(m.replaced)&&m.replaced.length)button(session,actions,{label:'이전 답 되돌리기',cls:'sc-ra-link sc-ra-old',mark:'cache',onClick:()=>takeOld(session,m)});
     // Follow-up questions under the newest answer: one press asks it.
     if(index===newest&&Array.isArray(m.followUps)&&m.followUps.length){
      const next=group(el(doc,'div',{'class':'sc-ra-chips sc-ra-followups','aria-label':t('이어서 물어보기')},bubble));
      bubble.insertBefore(next,actions);
      for(const q of m.followUps)button(session,next,{label:q,cls:'sc-ra-chip',mark:'ai',onClick:()=>askIn(session,modeOf(m),q)});
     }
     button(session,actions,{title:'답변 복사',iconName:'copy',cls:'sc-ra-icon',mark:'view',onClick:()=>copyText(session,m.content)});
     button(session,actions,{title:'메모에 넣기',iconName:'note',cls:'sc-ra-icon',mark:'memo',onClick:()=>toMemo(session,m.content,answerName(m))});
     const asked=messages.slice(0,index).reverse().find(x=>x.role==='user');
     button(session,actions,{title:'하위 노트로 저장',iconName:'noteAdd',cls:'sc-ra-icon',mark:'note',onClick:()=>toNote(session,{heading:answerName(m),question:asked?asked.content:'',text:m.content,by:m.by,model:m.model})});
    }
    // Under a question, at its end: put right and asked again, or deleted with its answer.
    if(!choosing&&m.role==='user'){
     const actions=el(doc,'div',{'class':'sc-ra-actions sc-ra-ask-actions'},into);
     button(session,actions,{title:'질문 고치기',iconName:'pencil',cls:'sc-ra-icon',mark:'cache',onClick:()=>editQuestion(session,m)});
     button(session,actions,{title:'질문과 답 지우기',iconName:'trash',cls:'sc-ra-icon',mark:'cache',onClick:event=>dropQuestion(session,m,{keyboard:event.detail===0})});
    }
   });
   if(fix){for(const n of [...list.childNodes])if(n!==fix.root)n.remove();list.insertBefore(above,fix.root);list.appendChild(into);}
   paintAskState(session);syncSend(session);
   syncMode(session);paintSelect(session);
   setBadge(session,'ask',messages.length);tabstops(session);
   /* The panel's scroller holds the conversation. 'question' brings the question just sent to the top, with
      room under it for the answer (fitChatRoom); 'keep' leaves the panel where the reader put it, also while an answer
      streams in, so a long answer is read from its start; 'bottom', a conversation shown again, leaves the tab at its top. */
   if(!messages.length||scroll==='bottom')session.chatAnchor=null;
   if(scroll==='question')session.chatAnchor=of;
   fitChatRoom(session);
   try{
    const q=scroll==='question'?anchorNode(session):null;
    body.scrollTop=q?Math.max(0,topIn(body,q)-QUESTION_GAP):kept;
   }catch(_){}
  }
  /* The lines over the question box: an answer being written, the questions that wait for it, and an exchange just
     deleted that can still be put back. With no answer under way, the questions there were held back (`held`): each says
     so and can be sent. So does one that was stopped, whatever is being answered. */
  function paintAskState(session){
   const ui=session.ui,busy=!!session.chatBusy,waiting=waitingFor(session),gone=session.gone,soon=busy||!!session.opening;
   ui.stop.hidden=ui.busy.hidden=!busy;
   const next=w=>t(soon&&!w.stopped?'다음 질문':'보내지 않은 질문')+': '+w.shown;
   ui.queued.hidden=!waiting.length;ui.queuedText.textContent=waiting.length?next(waiting[0]):'';ui.queuedSend.hidden=soon;
   // Each one after the first has a row of its own under it, with its own way to drop it.
   for(const row of ui.queuedMore||[])row.remove();
   ui.queuedMore=waiting.slice(1).map(w=>{
    const row=el(session.doc,'div',{'class':'sc-ra-queued'});el(session.doc,'span',{'class':'sc-ra-queued-text',text:next(w)},row);
    if(!soon)button(session,row,{label:'지금 보내기',cls:'sc-ra-link',mark:'ai',onClick:()=>sendWaiting(session,w)});
    button(session,row,{title:'대기 중인 질문 취소',iconName:'close',cls:'sc-ra-icon',mark:'view',onClick:()=>dropWaiting(session,w)});
    ui.askState.insertBefore(row,ui.gone);return row;
   });
   // The keyboard on 되돌리기 as it goes: to the question box beside it, and not out of the panel.
   const left=!gone&&!ui.gone.hidden&&ui.gone.contains(session.doc.activeElement);
   ui.gone.hidden=!gone;ui.goneText.textContent=gone?t('질문과 답을 지웠습니다.'):'';
   ui.askState.hidden=!busy&&!waiting.length&&!gone;
   // What the head of the panel said of them goes with the answer they waited for.
   if(!busy&&ui.status.textContent===t('답변이 끝나면 바로 보냅니다.'))say(session,'');
   if(left)toQuestionBox(session);
  }
  // The keyboard to the question box, after the last word of what is typed there.
  const toQuestionBox=session=>{const box=session.ui.input;if(session.doc.activeElement===box)return;if(texts)texts.focusBox(session.doc,box);else try{box.focus({preventScroll:true});}catch(_){}};
  /* An answer drawn again can be shorter than a moment ago (the line that starts its follow-up questions is taken back
     out), and at the end of its range the scroller then slips up. The place is put back only when it did move: writing
     it stops a wheel scroll that is under way. */
  function keepingPlace(scroller,draw){
   const place=()=>{try{return Number(scroller.scrollTop)||0;}catch(_){return 0;}};
   const at=place();draw();
   if(place()!==at)try{scroller.scrollTop=at;}catch(_){}
  }
  // An answer still being written: its own words are drawn again, not the conversation above it.
  function renderStreaming(session,answer){
   // The conversation was changed in another reader of the paper: it is drawn whole, or these words would go into another answer's bubble.
   if(chatBehind(session)){if(!(texts&&texts.holding(session,session.ui.chatList)))keepingSight(session,()=>renderChat(session));return;}
   const index=session.data.chat.indexOf(answer),box=index>=0?session.ui.chatList.querySelector('.sc-ra-msg[data-index="'+index+'"] > .sc-ra-md'):null;
   if(!box){renderChat(session);return;}
   // Words being dragged over wait for the next piece of the answer.
   if(texts&&texts.holding(session,box))return;
   keepSelected(session,box,()=>keepingPlace(session.ui.body,()=>{
    renderMarkdown(session.doc,box,PC.splitFollowUps(answer.content).body||'…',pageLinks(session,answer));
    for(const n of box.querySelectorAll(ITEMS))n.setAttribute('tabindex','-1');
    fitChatRoom(session);
   }));
  }
  // Whether an answer is being written into the conversation, by this reader or by another one of the paper.
  const answering=session=>!!session.chatBusy||sharers(session).some(s=>s.chatBusy);
  /* What is kept of the conversation, once no answer is being written into it. It stays the array it is, for an answer
     that is being written holds on to it, and a message stays the object it is: an open edit, a question waiting to take
     its place and the question the panel is scrolled to all hold on to that. True when the oldest of it went. */
  function trimChat(session){
   const chat=session.data.chat,kept=chat.filter(m=>!m.streaming).slice(-MAX_CHAT);
   for(const m of kept){
    const next={role:m.role,content:String(m.content||'').slice(0,CHAT_LIMIT*3),at:m.at,prior:m.prior||undefined,mode:modeOf(m)==='general'?'general':undefined,error:m.error||undefined,model:m.model||undefined,by:m.by||undefined,incomplete:m.incomplete||undefined,picked:Array.isArray(m.picked)?m.picked.slice(0,12):undefined,followUps:Array.isArray(m.followUps)&&m.followUps.length?m.followUps.slice(0,3).map(q=>String(q).slice(0,200)):undefined,
     asked:m.asked||undefined,passage:m.passage||undefined,went:m.went||undefined,pictured:m.pictured||undefined,replaced:(m.error||m.incomplete)&&Array.isArray(m.replaced)?m.replaced:undefined};
    for(const k of Object.keys(m))if(!(k in next))delete m[k];
    Object.assign(m,next);
   }
   const cut=kept.length<chat.length;chat.splice(0,chat.length,...kept);return cut;
  }
  /* What a question went with, kept with it for when it is put right and asked again: its own words where the bubble
     shows more or less than those (`asked`), the words it is about, the page it was asked from, and what a quick question
     asks to be sent along. */
  function askedWith(content,question,{passage=null,forcePage=false,mine=false,intent=null,page=0}={}){
   const out={};
   if(content!==question)out.asked=question.slice(0,CHAT_LIMIT*3);
   if(passage&&clean(passage.text))out.passage={text:String(passage.text).slice(0,2500),page:passage.page||undefined,from:passage.from||undefined};
   if(forcePage||mine||intent||page)out.went={forcePage:forcePage||undefined,mine:mine||undefined,intent:intent||undefined,page:page||undefined};
   return out;
  }
  // A question the reader was closed on: the conversation keeps it with nothing under it, and it can be asked again from there.
  const unanswered=user=>[user,{role:'assistant',content:'',at:user.at,mode:user.mode,incomplete:'closed'}];
  // A question as the conversation shows it and sends it back later, with the passage it was about.
  function questionEntry(question,{mode='paper',shown='',at=0,...rest}={}){
   const user={role:'user',content:(shown||question).slice(0,CHAT_LIMIT),at:Date.now()};
   if(mode==='general')user.mode=mode;
   return Object.assign(user,askedWith(user.content,question,{...rest,page:at}));
  }
  /* The question box is an editable <div> (see buildAsk): its text, line breaks included. */
  const inputText=session=>{const n=session.ui.input;const v=typeof n.innerText==='string'?n.innerText:n.textContent;return String(v||'');};
  // `holds`: what was put there last.
  const setInputText=(session,text)=>{const ui=session.ui;ui.input.textContent=ui.holds=text||'';syncSend(session);};
  /* An empty box cannot be sent, so the button says so rather than swallowing the click. Kept current by every
     path that writes the box: typing, a composition committing, a clear, and a question put back after a failure. */
  const syncSend=session=>{const b=session.ui&&session.ui.send;if(b)b.disabled=!clean(inputText(session))&&!session.quote;};
  /* Emptying the box is not enough while a Korean or Japanese composition is still open. Gecko can deliver the
     Enter that confirms one with isComposing false, and fire compositionend only afterwards: the send cleared the
     box and the input method then wrote the pending word straight back into it, so every question left its last
     word behind. The question itself is whole — the composing text is already in the DOM when we read it — so we
     send as before and swallow what the commit puts back (buildAsk's compositionend): the box holds then what was
     put there last, which is the question itself when it could not be asked. */
  const clearInput=session=>{setInputText(session,'');if(session.ui.composing)session.ui.clearOnCommit=true;};
  /* Questions wait behind the answer being streamed: the box empties, each is shown above it on a line of its own, and
     they go out one after another as the answers end. A question typed and one put right (editQuestion) do not take
     each other's place; the same question put right again takes the place of its own. After an answer that was stopped, or
     of which nothing came, they are held back (`held`): the next one would most likely fail as that one did. They go on
     when something is asked again. The one whose own answer was stopped (`stopped`) goes when the reader sends it, and
     behind no other. */
  const waitingFor=session=>Array.isArray(session.queued)?session.queued:[];
  // In front of what is held back, or behind what is to go out; the same question on one line.
  const standInLine=(session,question,opts,stopped=false)=>{
   const all=waitingFor(session).filter(w=>!sameAsk(w,question,opts)),item={question,opts,shown:clean((opts&&opts.shown)||question)};
   if(stopped)item.stopped=true;
   session.queued=session.held?[item,...all]:[...all,item];
  };
  /* Whether a waiting question is this one: the same words, of the same conversation, in the same place, about the same
     passage. The page is part of a question typed and of one about the page; the other quick ones are about the paper. */
  const sameAsk=(w,question,opts)=>{
   const [a,b]=[w.opts,opts].map((o={})=>[o.mode||'paper',o.over||null,!!o.forcePage,!!o.mine,o.passage?clean(o.passage.text):'',o.forcePage||!(o.intent||o.mine||o.passage)?Number(o.at)||0:0]);
   return w.question===question&&a.every((x,i)=>x===b[i]);
  };
  const queueAsk=(session,question,opts)=>{
   const over=opts&&opts.over||null,asked={...opts,at:pageAsked(session,opts)};
   if(over)session.queued=waitingFor(session).filter(w=>w.opts.over!==over);
   // Pressed again while it waits, it is asked once.
   const twin=waitingFor(session).find(w=>sameAsk(w,question,asked));
   if(twin)delete twin.stopped;else standInLine(session,question,asked);
   session.held=false;
   if(session.chatBusy)say(session,t('답변이 끝나면 바로 보냅니다.'));
   renderChat(session);
  };
  function dropWaiting(session,item){session.queued=waitingFor(session).filter(w=>w!==item);renderChat(session);}
  function sendWaiting(session,item){dropWaiting(session,item);toQuestionBox(session);return ask(session,item.question,item.opts);}
  // What waits goes out when no answer is under way. Taken off its line first, so a failure cannot send it twice.
  function sendNext(session){
   if(session.destroyed||session.chatBusy||session.held)return;
   const next=waitingFor(session).find(w=>!w.stopped);if(!next)return;
   dropWaiting(session,next);
   return sendQuestion(session,next.question,next.opts);
  }
  // The page a question is asked from: the one it names (`at`), or the one being looked at as it is sent. Nothing of the paper goes with a general question.
  const pageAsked=(session,{mode='paper',at=0}={})=>mode==='general'?0:at||currentPage(session.reader)||0;
  // Asked while the paper's saved work is still being read (ensureReady), it waits as well: for what was said before it.
  const ask=(session,question,opts={})=>session.chatBusy||session.opening?queueAsk(session,question,opts):sendQuestion(session,question,opts);
  // A question asked by a press goes the way of what was pressed, and 이 논문만 with it.
  const askIn=(session,mode,question,opts={})=>{setChatMode(session,mode);return ask(session,question,{...opts,mode});};
  /* What is typed, about the words quoted over the box when there are some (setQuote); those alone are explained. Not
     answered, both go back where they were (`back`). */
  const sendTyped=session=>{
   const typed=clean(inputText(session)),quote=session.quote||null,mode=chatMode(session);if(!typed&&!quote)return;
   const q=typed||explainQuestion(mode==='general');
   clearInput(session);setQuote(session,null);
   return ask(session,q,quote?{mode,passage:quote,shown:quoted(quote.text,q),back:{typed,quote}}:{mode});
  };
  // A question as the conversation shows it: the words it is about, then the question.
  const quoted=(text,question)=>'“'+text.slice(0,240)+(text.length>240?'…':'')+'”\n'+question;
  function setQuote(session,quote){
   const ui=session.ui;session.quote=quote||null;if(!ui||!ui.quote)return;
   ui.quote.hidden=!quote;ui.quoteText.textContent=quote?'“'+clip(quote.text,240)+'”':'';
   syncMode(session);syncSend(session);tabstops(session);
  }
  const sendQuick=(session,id)=>{const q=PC.quickPrompt(id,t);return askIn(session,'paper',q.question,{forcePage:q.forcePage,mine:q.mine,intent:q.intent});};
  /* A passage selected in the PDF, asked about from the selection popup: the question names it, the model is given
     it whole with its page. While another answer is still coming, it waits rather than being lost. */
  function askPassage(session,text,page){
   const passage={text:clean(text).slice(0,2500),page};if(!passage.text)return;
   setOpen(session,true);showTab(session,'ask');
   const q=PC.quickPrompt('passage',t);
   return askIn(session,'paper',q.question,{passage,shown:quoted(passage.text,q.question),back:{typed:q.question,quote:passage}});
  }
  /* A question about the paper, as it goes to the model: the excerpts it is about, the summary and the page read. When
     the text cannot be read the abstract stands in for it, and `notice` says so. */
  async function paperQuestion(session,question,{history,language,token,forcePage=false,mine=false,intent=null,passage=null,at=0}){
   let structured=null,notice='';
   try{structured=(await untilCancelled(structure(session),token)).structured;}catch(error){if(isCancel(error,token))throw error;log(error);notice=t('본문을 읽지 못해 초록만 참고했습니다.');}
   if(token.cancelled)throw cancelledError();
   const item=itemOf(session.reader);
   const doc=structured||{title:fieldOf(item,'title'),abstract:fieldOf(item,'abstractNote'),sections:[]};
   session.chunks=session.chunks||PC.buildChunks(doc,{pageBase:PAGE_BASE});
   const page=at||currentPage(session.reader),sectionIndex=structured?PC.sectionAtPage(structured,page||1,{pageBase:PAGE_BASE}):-1;
   const viewing={page,sectionIndex,section:sectionIndex>=0?clean(structured.sections[sectionIndex].heading):''};
   const own=mine?{memo:String(runtime.entry?.(item)?.remark||''),tags:(item?.getTags?.()||[]).map(x=>String(x.tag||x))}:null;
   const entry=summaryEntry(session),library=mine?libraryContext(item):'';
   return {notice,...PC.chatMessages({question,history,chunks:session.chunks,summary:entry?entry.text:'',language:language(),viewing,mine:own,forcePage,intent,passage,library})};
  }
  /* Words that were not asked after all go back to the question box, with what they are about; with something typed there, to
     a line over it. So does a question whose words alone would be another one: a quick question that sends the page, the notes
     or a part of the paper along, one about words that cannot stand over the box, and one of the other conversation (일반 대화). */
  const giveBack=(session,question,opts,{typed=question,quote=null}={},stopped=false)=>{
   if(clean(inputText(session))||session.quote||opts.forcePage||opts.mine||opts.intent||opts.passage&&!quote||(opts.mode||'paper')!==chatMode(session)){standInLine(session,question,opts,stopped);return;}
   setInputText(session,typed);if(quote)setQuote(session,quote);
  };
  // The question without the pages it names: some were taken out of the file since (dropPlaces).
  const withoutPages=opts=>{
   const out={...opts,at:0};
   if(opts.passage)out.passage={...opts.passage,page:null};
   if(opts.back&&opts.back.quote)out.back={...opts.back,quote:{...opts.back.quote,page:null}};
   return out;
  };
  /* What was said before, as it goes along with a question: each question with the answers under it. One nothing came of
     is left out, or it would be answered too, and so is one being answered in another reader of the paper; an answer that
     broke off goes along as far as it came. */
  function saidBefore(messages){
   const out=[];
   for(const g of exchangesOf(messages)){
    const said=g.map(i=>messages[i]).filter(m=>m&&!m.streaming&&clean(m.content));
    if(said.some(m=>m.role==='assistant'))out.push(...said.map(m=>m.error?{...m,error:undefined}:m));
   }
   return out;
  }
  async function sendQuestion(session,question,opts={}){
   const {mode='paper',forcePage=false,mine=false,intent=null,passage=null,over=null,at:page=0}=opts;
   if(session.chatBusy)return;
   session.held=false;
   try{noteView(session);}catch(error){log(error);}
   // The conversation the question belongs to: the answer is written there, even if the panel's conversation is
   // cleared or replaced meanwhile.
   const thread=session.data.chat,general=mode==='general';
   // Put right (editQuestion), it takes the place of the question it was (`over`) and of its answer, and goes on from what was said before those.
   // An entry of its own that stands under that answer stays there.
   const was=over?exchangeOf(thread,over).slice(0,2):[],place=was.length?thread.indexOf(over):thread.length;
   // The paper's conversation and the general one each go on from their own turns.
   const history=saidBefore(thread.slice(0,place).filter(m=>(modeOf(m)==='general')===general));
   const from=pageAsked(session,{mode,at:page}),moved=pagesWatch(session),user=questionEntry(question,{...opts,at:from}),answer={role:'assistant',content:'',streaming:true,at:Date.now()};
   // Asked now, it waits no longer.
   if(waitingFor(session).length)session.queued=waitingFor(session).filter(w=>!sameAsk(w,question,{...opts,at:from}));
   if(general)answer.mode='general';
   /* Until the new answer is whole, the exchange it takes the place of is kept with it: an answer that is stopped, breaks
      off or is cut short by closing the reader has a button that brings it back (takeOld). One cut short itself hands on
      the exchange it was to replace. */
   const old=was[1]&&was[1].replaced||was;
   if(old.some(m=>m.role==='assistant'&&m.content))answer.replaced=old;
   // The job and the busy state start at the click, so Stop works while the paper's text is still being read:
   // Stop cancels this question only, not a summary or a translation beside it.
   const chatToken=session.chatToken=TR.token();
   // The answer comes in where it can be read: a folded conversation opens.
   {const c=session.ui.askSections&&session.ui.askSections.chat;if(c&&c.node.getAttribute('data-folded')==='true')openRow(session,'chat',true,{remember:false});}
   thread.splice(place,was.length,user,answer);
   // With more of the conversation under it, an answer just written is not folded away as an older one is.
   if(was.length)(session.unfolded||(session.unfolded=new Set())).add(answer.at);
   const run=session.chatRun={user,answer,was};session.chatBusy=true;renderChat(session,{scroll:'question',of:user});tellSharers(session,'chat');
   // Asked after a reload whose new file's length is not known yet: it is read from the new file (markPrior).
   for(const s of [session,...sharers(session)])if(s.chatSince)s.chatSince.add(user).add(answer);
   let timer=null;const refresh=()=>{timer=null;if(!session.destroyed)renderStreaming(session,answer);};
   try{
    if(!runtime.assist?.available?.())throw Object.assign(new Error(noAIText()),{own:true});
    // Frozen as the request starts (the paper read by then): the answer records the model and server it was asked of.
    const language=()=>{const frozen=aiSettings();answer.model=frozen.model;return frozen.language;};
    const {messages,picked,notice=''}=general?PC.generalMessages({question,history,language:language(),passage})
     :await paperQuestion(session,question,{history,language,token:chatToken,forcePage,mine,intent,passage,at:from});
    if(picked.length||!general)answer.picked=picked.map(c=>c.id);
    session.ui.chatNote.textContent=[notice,bridgeNotice()].filter(Boolean).join(' ');
    if(session.destroyed||chatToken.cancelled)throw cancelledError();
    const text=await runtime.assist.chat(messages,{signal:chatToken,onFinish:f=>{if(f&&f.incomplete)answer.incomplete=f.incomplete;},onDelta:(piece,all)=>{answer.content=all;if(timer===null&&!session.destroyed&&session.doc.defaultView)timer=session.doc.defaultView.setTimeout(refresh,90);}});
    // The suggested follow-ups are kept apart from the answer: copied, saved and sent back without them.
    const split=PC.splitFollowUps(text);answer.content=split.body||text;if(split.followUps.length)answer.followUps=split.followUps;
    answer.by=answeredBy()||undefined;
    // Closed meanwhile, the reader has said already how the answer ends (settleRun).
   }catch(error){if(!session.destroyed)answer.error=describe(error);}
   if(!answer.error&&!answer.incomplete)delete answer.replaced;
   const own=session.chatToken===chatToken;answer.streaming=false;if(own){session.chatBusy=false;session.chatToken=null;session.chatRun=null;}if(timer!==null){try{session.doc.defaultView.clearTimeout(timer);}catch(_){}}
   /* Nothing came: the question goes back to where it was typed. One put right gives its place back to what it was to
      replace, and its words go back into the box there (`again`). One whose box is open already, here or in another reader
      of the paper, stays with what went wrong under it, and so does one whose place another question waits to take
      (`kept`). Deleted or asked again meanwhile (endRun), it is nobody's any more. */
   const at=thread.indexOf(user);let again=null;
   if(at>=0&&!answer.content&&answer.error&&!session.destroyed){
    const kept=moved()?withoutPages(opts):{...opts,at:from};
    const here=thread===session.data.chat,fix=here?fixing(session,user):null;
    if(here)session.ui.chatNote.textContent=answer.error;
    if(own&&here&&!chatToken.cancelled)session.held=true;
    if(was.length){
     const on=session.doc.activeElement;
     thread.splice(at,2,...was);if(session.chatAnchor===user)session.chatAnchor=was[0];
     if(here)again={typed:fix?fix.read():question,focus:fix?fix.root.contains(on):on===session.ui.input&&!clean(inputText(session))};
     if(fix)dropFix(session);
    }else if(!fix&&!run.kept&&!sharers(session).some(s=>fixing(s,user))){
     thread.splice(at,2);
     if(here)giveBack(session,question,kept,kept.back||{},chatToken.cancelled);
    }
   }
   // Another answer may be under way in the place of one that was ended: it trims when it is done.
   const cut=thread===session.data.chat&&!answering(session)&&trimChat(session),show=()=>renderChat(session);
   saveSoon(session,{drawn:'chat'});if(!session.destroyed){if(cut)keepingSight(session,show);else show();}
   if(again&&!session.destroyed){
    if(!fixing(session))editQuestion(session,was[0],again);
    // Another question is being put right: the words wait in the question box, or over it.
    else{giveBack(session,again.typed,{...(moved()?withoutPages(opts):{...opts,at:from}),over:was[0]},{quote:user.asked&&user.passage||null},chatToken.cancelled);paintAskState(session);tabstops(session);}
   }
   return sendNext(session);
  }
  /* -- picking exchanges to remove --
     대화 지우기 takes the whole conversation; 골라 지우기 lets part of it go. Each exchange, a question with the answers
     under it, becomes a soft group with a round mark, and a press on the mark or anywhere on the group picks it or lets
     it go. The foot of the panel, where the question box was, counts what is picked and holds 모두 고르기, 취소 and 삭제.
     An exchange goes whole, so what is left still reads, and is still sent, question then answer. Esc, 취소 or the
     head's button again leaves it, and so does an answer starting. It is drawn once; a press changes two attributes. */
  function exchangesOf(messages){
   const out=[];
   messages.forEach((m,index)=>{if(!out.length||(m&&m.role==='user'))out.push([]);out[out.length-1].push(index);});
   return out;
  }
  const exchangeKeys=messages=>exchangesOf(messages).map(g=>messages[g[0]]);
  // The exchange a question starts: it and the answers under it.
  const exchangeOf=(messages,user)=>{const at=messages.indexOf(user);return at<0?[]:exchangesOf(messages).find(g=>g[0]===at).map(i=>messages[i]);};
  /* -- a question put right, or deleted --
     Under each question of the reader's stand 질문 고치기 and 질문과 답 지우기. 고치기 opens the question's words in the
     place of its bubble (openEditor), and 보내기 asks them again there: the question and its answer are replaced, and
     what was said before and after them stays. It goes the way it went: to the paper's conversation or the general one,
     from the page it was asked from, with the words it was about, and for a quick question with the page or the notes that
     one asks for. A question asked with a picture stays as it is, since the conversation does not keep the picture. */
  function editQuestion(session,user,{typed=null,focus=true}={}){
   if(user.pictured){say(session,t('그림과 함께 물은 질문은 고칠 수 없습니다. 그림은 대화에 남지 않습니다.'));return;}
   closeFix(session);
   const bubble=bubbleOf(session,user);if(!bubble)return;
   // Put right already and waiting for an answer to end: it comes back into the box, and goes when it is sent again.
   const all=waitingFor(session),waits=all.find(w=>w.opts.over===user)||null,ahead=all.slice(0,Math.max(0,all.indexOf(waits)));
   if(waits){session.queued=all.filter(w=>w!==waits);if(typed===null)typed=waits.question;}
   // Left as it was, it waits where it stood: behind those that stood in front of it and wait still.
   const rejoin=waits&&(()=>{
    if(!session.data.chat.includes(waits.opts.over))return;
    const now=waitingFor(session).slice();now.splice(Math.max(-1,...ahead.map(w=>now.indexOf(w)))+1,0,waits);session.queued=now;
   });
   const left=waits&&(()=>{rejoin();Promise.resolve(sendNext(session)).catch(log);});
   const words=String(user.asked||user.content),about=user.passage||null,quotes=!!about&&!!user.asked,went=user.went||{};
   // A quick question knows which parts of the paper it is about; words put right say it themselves.
   const asItWent=next=>({mode:modeOf(user),passage:about?{...about,page:user.prior?null:about.page||null}:null,shown:quotes?quoted(about.text,next):'',
    forcePage:!!went.forcePage,mine:!!went.mine,intent:next===words.trim()&&went.intent||null,at:user.prior?0:went.page||about&&about.page||0});
   // Its question was deleted or asked anew in another reader of the paper: what the reader wrote goes to the question box, or to a line over it.
   const leave=next=>{
    const said=clean(next)?next:waits?waits.question:'',opts=asItWent(said);
    if(waits)standInLine(session,said,opts,true);
    else if(said&&said!==words.trim())giveBack(session,said,opts,{quote:quotes?opts.passage:null},true);
   };
   openEditor(session,{kind:'question',card:session.ui.chatList,before:bubble,entry:user,text:typed===null?words:typed,label:'질문 고치기',about:quotes?about.text:'',focus,paint:renderChat,left,leave,waits,rejoin,
    back:()=>{const b=bubbleOf(session,user),actions=b&&b.nextElementSibling;return actions?actions.querySelector('button'):session.ui.input;},
    ask:(next,{composing})=>{
     // The next thing typed is the next question. A word an input method still has open goes with its box first.
     if(composing)session.doc.defaultView.setTimeout(()=>toQuestionBox(session),0);else toQuestionBox(session);
     return ask(session,next,{...asItWent(next),over:endRunOf(session,user)});
    }});
  }
  /* The box a question is being put right in (of `user`, when given), or null. A question that has left the
     conversation takes its box with it, and the words in it stay with the reader (`leave`). */
  function fixing(session,user=null){
   const rec=session.edits&&session.edits.question;if(!rec)return null;
   if(user)return rec.entry===user?rec:null;
   if(session.data.chat.includes(rec.entry)&&rec.root.parentNode===session.ui.chatList)return rec;
   const words=rec.read().trim();
   dropFix(session);rec.leave(words);
   return null;
  }
  function dropFix(session){const rec=session.edits&&session.edits.question;if(!rec)return;delete session.edits.question;try{rec.root.remove();}catch(_){}}
  function closeFix(session){const rec=fixing(session);if(rec)rec.close(false);}
  /* Its answer may be being written by another reader of the paper: it ends there. Returns the question that stands in its
     place then. While this reader is busy with an answer of its own, what is to take the question's place waits for that,
     and the question stays where it is until then (`kept`). */
  const endRunOf=(session,user)=>{
   const by=[session,...sharers(session)].find(s=>s.chatRun&&s.chatRun.user===user);if(!by)return user;
   if(session.chatBusy&&by!==session)by.chatRun.kept=true;
   return endRun(by);
  };
  /* The answer being written ends here, its question being deleted, asked again or left with the reader. Returns the
     question that stands in its place: with nothing come yet, one put right gives its place back to what it was to replace. */
  function endRun(session){
   const {user,answer,was}=session.chatRun,thread=session.data.chat,at=thread.indexOf(user);
   try{session.chatToken&&session.chatToken.cancel();}catch(_){}
   session.chatBusy=false;session.chatToken=null;session.chatRun=null;answer.streaming=false;
   if(at<0||answer.content||!was.length)return user;
   thread.splice(at,2,...was);return was[0];
  }
  /* The reader closes while an answer is being written: what has come of it is kept as an answer cut short, and a
     question with nothing under it yet can be asked again from there. So can each one that was still waiting, or held
     back, or taken up with its pencil. One put right leaves what it was to replace where it is and stands at the end. */
  function settleRun(session){
   const run=session.chatRun,chat=session.data.chat,fix=fixing(session);
   if(fix&&fix.rejoin)fix.rejoin();
   const waiting=waitingFor(session);if(!run&&!waiting.length)return;
   if(run){
    const stands=endRun(session);
    if(chat.includes(run.answer))run.answer.incomplete=run.answer.incomplete||'closed';
    if(stands!==run.user)chat.push(...unanswered(run.user));
   }
   for(const {question,opts} of waiting)chat.push(...unanswered(questionEntry(question,opts)));
   session.queued=null;saveSoon(session,{drawn:'chat'});
  }
  /* 이전 답 되돌리기, under an answer that was never finished: the question as it was before it was put right comes back
     with its answer, in the place of the two that were to replace them. */
  function takeOld(session,answer){
   const thread=session.data.chat,at=thread.indexOf(answer),old=answer.replaced;if(at<0||!Array.isArray(old)||!old.length)return;
   const from=at>0&&thread[at-1].role==='user'?at-1:at,own=thread[from],fix=fixing(session,own),typed=fix?fix.read():null;
   // Taken up from the line, the question in the box goes back there first, to wait for the one that comes back.
   if(fix){if(fix.rejoin)fix.rejoin();dropFix(session);}
   thread.splice(from,at-from+1,...old);if(session.chatAnchor===own)session.chatAnchor=old[0];
   for(const s of [session,...sharers(session)])for(const w of waitingFor(s))if(w.opts.over===own)w.opts.over=old[0];
   saveSoon(session,{drawn:'chat'});renderChat(session);
   // Its box was open: what is typed in it stays, in the box of the question that came back.
   if(typed!==null){editQuestion(session,old[0],{typed});return;}
   try{bubbleOf(session,old[0]).nextElementSibling.querySelector('button').focus();}catch(_){}
  }
  /* 지우기 takes the question and the answers under it at one press, as an exchange picked to go is taken. For GONE_MS a
     line over the question box holds 되돌리기, which puts them back where they stood, also when another question was asked
     meanwhile. Another one deleted takes the line over, and the picking of some ends it. */
  const GONE_MS=8000;
  function dropQuestion(session,user,{keyboard=false}={}){
   const own=endRunOf(session,user),messages=session.data.chat,gone=exchangeOf(messages,own);if(!gone.length)return;
   const at=messages.indexOf(own);messages.splice(at,gone.length);
   offerBack(session,{gone,at,before:messages[at-1]||null,after:messages[at]||null});
   saveSoon(session,{drawn:'chat'});renderChat(session);
   if(keyboard)try{session.ui.goneBack.focus();}catch(_){}
  }
  function putBack(session,{keyboard=false}={}){
   const offer=session.gone;if(!offer)return;
   const messages=session.data.chat,after=messages.indexOf(offer.after),before=messages.indexOf(offer.before);
   messages.splice(after>=0?after:before>=0?before+1:Math.min(offer.at,messages.length),0,...offer.gone);
   offerBack(session,null);
   saveSoon(session,{drawn:'chat'});renderChat(session);
   // Back in sight, as much of the answer as goes with the question, and under the keyboard when it was the keyboard that asked.
   try{
    const q=bubbleOf(session,offer.gone[0]);for(const n of [bubbleOf(session,offer.gone.at(-1)),q])n.scrollIntoView({block:'nearest'});
    if(keyboard)q.nextElementSibling.querySelector('button').focus();
   }catch(_){}
  }
  function offerBack(session,offer){
   const win=session.doc.defaultView;
   if(session.goneTimer)try{win.clearTimeout(session.goneTimer);}catch(_){}
   session.gone=offer;
   session.goneTimer=offer?win.setTimeout(()=>{
    session.goneTimer=null;session.gone=null;if(session.destroyed)return;
    // The line goes and the conversation gets its height: what is read there stays where it is.
    keepingPlace(session.ui.body,()=>{paintAskState(session);fitChatRoom(session);tabstops(session);});
   },GONE_MS):null;
  }
  function startSelect(session){
   if(session.chatBusy||!session.data.chat.length||session.chatSelect)return;
   // A question taken up from the line goes back to it, and is held back there: it is not asked by this press.
   {const fix=fixing(session);if(fix&&fix.waits)session.held=true;}
   closeFix(session);offerBack(session,null);
   session.chatSelect=new Set();renderChat(session);
   try{const first=session.ui.chatList.querySelector('.sc-ra-selmark');if(first)first.focus();}catch(_){}
  }
  function endSelect(session){
   if(!session.chatSelect)return;
   session.chatSelect=null;renderChat(session);
   try{const b=session.ui.selToggle;if(b&&!b.hidden)b.focus();}catch(_){}
  }
  function toggleSelect(session,key,box,mark){
   const set=session.chatSelect;if(!set)return;
   const on=!set.has(key);if(on)set.add(key);else set.delete(key);
   box.setAttribute('data-selected',String(on));mark.setAttribute('aria-checked',String(on));
   paintSelect(session);
  }
  function selectAll(session){
   const set=session.chatSelect;if(!set)return;
   const keys=exchangeKeys(session.data.chat),all=keys.length>0&&keys.every(k=>set.has(k));
   set.clear();if(!all)for(const k of keys)set.add(k);
   renderChat(session);
  }
  function paintSelect(session){
   const ui=session.ui;if(!ui||!ui.selbar)return;
   const set=session.chatSelect||null,on=!!set;
   ui.selbar.hidden=!on;
   for(const n of [ui.chatNote,ui.composer,ui.askHint])if(n)n.hidden=on;
   ui.askChips.hidden=on||chatMode(session)==='general';
   if(ui.selToggle)ui.selToggle.setAttribute('aria-pressed',String(on));
   if(!on)return;
   const keys=exchangeKeys(session.data.chat),count=keys.filter(k=>set.has(k)).length,all=count>0&&count===keys.length;
   ui.selCount.textContent=count?T('대화 {0}개 고름',count):t('지울 대화를 고르세요');
   ui.selDrop.disabled=!count;
   const word=t(all?'모두 풀기':'모두 고르기'),label=ui.selAll.querySelector('.sc-ra-btn-text');
   if(label)label.textContent=word;ui.selAll.setAttribute('aria-label',word);ui.selAll.setAttribute('title',word);
  }
  function dropSelected(session){
   const set=session.chatSelect;if(!set||!set.size||session.chatBusy)return;
   const messages=session.data.chat,gone=new Set();let count=0;
   for(const user of exchangeKeys(messages))if(set.has(user)){count++;for(const m of exchangeOf(messages,endRunOf(session,user)))gone.add(m);}
   session.chatSelect=null;
   if(count){messages.splice(0,messages.length,...messages.filter(m=>!gone.has(m)));session.chatAnchor=null;saveSoon(session,{drawn:'chat'});}
   renderChat(session);
   if(count)say(session,T('대화 {0}개를 지웠습니다.',count));
  }
  function clearChat(session){
   // A question still running goes with the conversation it was asked in, which is the one being cleared.
   for(const s of [session,...sharers(session)]){
    try{s.chatToken&&s.chatToken.cancel();}catch(_){}
    s.chatBusy=false;s.chatToken=null;s.chatRun=null;
    // What waits in another reader of the paper is not sent by this press.
    s.held=s!==session;
   }
   // The box of a question being put right goes with the conversation here; one open in another reader leaves its words there (fixing).
   dropFix(session);session.data.chat.length=0;offerBack(session,null);
   session.chatSelect=null;session.queued=null;saveSoon(session,{drawn:'chat'});renderChat(session);
  }

  /* -- the memo and the clipboard -- */
  async function toMemo(session,text,heading){
   const item=itemOf(session.reader);if(!item||!clean(text))return;
   const library=runtime.libraryService;if(!library?.setRemark)throw new Error('Remark storage is unavailable');
   const base=String(runtime.entry?.(item)?.remark||'');
   const stamp=new Date().toISOString().slice(0,10);
   const next=(base?base.replace(/\s+$/,'')+'\n\n':'')+'--- '+heading+' · '+stamp+' ---\n'+String(text).trim()+'\n';
   const result=await library.setRemark(item.id,next,{base});
   if(result&&result.stale){say(session,t('메모가 그 사이 바뀌었습니다. 연구 작업 패널에서 확인한 뒤 다시 눌러 주세요.'),true);return false;}
   say(session,t('메모에 넣었습니다.'));
  }
  /* A summary or an answer as a child note of the paper (the memo is the other place, see toMemo). An infographic's
     note (`graphic`) holds its picture above its words, the one 이미지 복사 makes, and `mark`, the highlight it
     was saved as, quoted with its link to the page. Says whether the picture is in. */
  async function toNote(session,{heading,text,question='',by=null,model='',graphic=null,page=0,mark=null}){
   const item=itemOf(session.reader),library=runtime.libraryService;if(!item||!clean(text))return {picture:false};
   if(!library?.createNoteHTML)throw new Error('Note creation is unavailable');
   const note={heading,title:fieldOf(item,'title'),text,source:byLabel(by)||model||'',date:new Date().toISOString().slice(0,10)};
   let picture=false;
   const drawn=graphic?await graphicFile(session,graphic,page):null;
   if(drawn||mark){
    const write=({image='',quote=''}={})=>PC.noteHTML({...note,question:quote?'':question,lead:(/<blockquote/i.test(quote)||!quote?quote:'<blockquote>'+quote+'</blockquote>')+(image?'<p>'+image+'</p>':'')});
    picture=!!(await library.createPictureNote(item.id,write,{...drawn,annotation:mark})).picture;
   }else await library.createNoteHTML(item.id,PC.noteHTML({...note,question}));
   say(session,t('하위 노트로 저장했습니다.'));
   return {picture};
  }
  /* The infographic's picture as a file for a note: {blob, width, height}, shown there at a third of its pixels so it
     stays sharp. null when there is no diagram or it cannot be drawn: the note then has the words. */
  async function graphicFile(session,graphic,page=0){
   try{
    const g=IG.normalize(graphic),url=g&&g.svg?await IG.toPNG(session.doc,g,{t,page,source:titleOf(session)}):'';
    if(!url)return null;
    const bytes=bytesOf(url),at=i=>((bytes[i]<<24)|(bytes[i+1]<<16)|(bytes[i+2]<<8)|bytes[i+3])>>>0;
    // A PNG's own size stands in its first chunk.
    const width=bytes.length>24?Math.round(at(16)/3):0,height=bytes.length>24?Math.round(at(20)/3):0;
    return {blob:new Blob([bytes],{type:'image/png'}),width,height};
   }catch(error){log(error);return null;}
  }
  // The bytes behind a base64 data address.
  function bytesOf(url){
   const bin=atob(url.slice(url.indexOf(',')+1)),bytes=new Uint8Array(bin.length);
   for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
   return bytes;
  }
  async function copyText(session,text,{tell=say}={}){
   if(!text)return;
   try{
    const helper=Z.Utilities?.Internal?.copyTextToClipboard;
    if(typeof helper==='function')helper.call(Z.Utilities.Internal,text);
    else await session.doc.defaultView.navigator.clipboard.writeText(text);
    tell(session,t('복사했습니다.'));return true;
   }catch(error){log(error);tell(session,t('복사하지 못했습니다.'),true);return false;}
  }
  function say(session,message,isError=false){
   const s=session.ui&&session.ui.status;if(!s)return;
   s.textContent=message||'';s.dataset.error=isError?'true':'false';
   if(session.sayTimer)session.doc.defaultView.clearTimeout(session.sayTimer);
   if(message)session.sayTimer=session.doc.defaultView.setTimeout(()=>{s.textContent='';},isError?9000:3500);
  }

  /* -- 번역 열 --
     The page on screen, translated, as running text in a column between the paper and the panel: large plain text with
     no cards, the sentence under the pointer marked together with the original's sentence in the PDF, citations and
     figure numbers linked as in the paper. The other view, the translation laid out like the original, is one
     press away at the column's head.
     The body is layout-translate.js's (mode 'column': the paper's paragraphs by page, the queue, the cache it shares
     with every other translation here, the sentence links); the frame, the width, the head and the foot are drawn here.
     The column stands while the panel is open, folded or not, and is not kept open from one paper to the next: an open
     column translates the page the reader stays on. */
  const tcState=()=>{const s=uiState();if(!s.tc||typeof s.tc!=='object'||Array.isArray(s.tc))s.tc={};return s.tc;};
  const tcShown=session=>!!(session.tcOpen&&session.open&&!session.destroyed&&session.ui&&session.ui.tc);
  // Half the reader at most, and never so wide that the paper beside a folded panel gets less than MIN_PDF.
  function tcMaxWidth(session){
   const total=docWidth(session);if(!(total>0))return TC_WIDTH;
   return Math.max(TC_MIN,Math.min(Math.floor(total*0.5),total-sidebarWidth(session)-(Number(session.figPushed)||0)-RAIL_WIDTH-MIN_PDF));
  }
  function tcWidth(session){
   const saved=Number(tcState().width)||TC_WIDTH;
   return Math.round(Math.min(tcMaxWidth(session),Math.max(TC_MIN,saved)));
  }
  const columnW=session=>tcShown(session)?tcWidth(session):0;
  // What the panel and the column take at the end of the reader together: the paper's views end where they begin.
  const endWidth=session=>occupied(session)+columnW(session);
  const tcSize=()=>{const n=Number(tcState().size);return TC_SIZES.includes(n)?n:TC_SIZES[1];};
  // 머문 쪽 자동 번역: on unless the reader turned it off in the ⋯ menu.
  const tcAuto=()=>tcState().auto!==false;
  // 그림·표 캡션 맨 위로: off unless the reader turned it on in the ⋯ menu.
  const tcCaptions=()=>tcState().captions===true;
  function buildColumn(session){
   const doc=session.doc,c=session.ui.tc={};
   const root_=c.root=el(doc,'aside',{'class':'sc-tc','data-sc-ra':'1',role:'complementary','aria-label':t('번역'),hidden:true});
   // The start edge is the handle for the width (and the arrow keys when it has focus), as the panel's own.
   c.resizer=group(el(doc,'div',{'class':'sc-tc-resizer',role:'separator','aria-orientation':'vertical','aria-label':t('번역 열 너비 조절'),title:t('끌어서 번역 열 너비 조절'),tabindex:'-1'},root_));
   const head=c.head=group(el(doc,'header',{'class':'sc-tc-head'},root_));
   /* Two rows. The first says which translation this is, goes to the other in one press (번역 열 · 원문 배치, the
      white pill on the one shown; it was three presses down the ⋯ menu) and closes it. The second holds the page,
      전체 번역 and the quiet tools. */
   const top_=el(doc,'div',{'class':'sc-tc-head-top'},head);
   c.views=el(doc,'div',{'class':'sc-ra-seg sc-tc-views',role:'group','aria-label':t('번역 보기')},top_);
   c.viewColumn=el(doc,'button',{type:'button','class':'sc-ra-seg-btn','data-safe':'view','aria-pressed':'true',title:t('번역 열: 이 쪽의 번역을 PDF 옆에 글로 봅니다'),text:t('번역 열')},c.views);
   c.viewLayout=el(doc,'button',{type:'button','class':'sc-ra-seg-btn','data-opens':'ai','aria-pressed':'false',title:t('원문 배치: 번역을 원문과 같은 배치로 나란히 봅니다'),text:t('원문 배치')},c.views);
   c.viewColumn.addEventListener('click',event=>{event.stopPropagation();});
   c.viewLayout.addEventListener('click',event=>{event.stopPropagation();openLayoutView(session).catch(error=>{log(error);columnNote(session,describe(error),true);});});
   button(session,top_,{title:'번역 닫기',iconName:'close',cls:'sc-ra-icon sc-tc-close',mark:'view',onClick:()=>setColumnOpen(session,false)});
   const bar=el(doc,'div',{'class':'sc-tc-head-bar'},head);
   // 3 / 18: the page the column shows, of the paper's pages.
   c.page=el(doc,'strong',{'class':'sc-tc-page',hidden:true},bar);
   // 전체 번역, and while that runs, how far it got and 중지.
   c.all=el(doc,'button',{type:'button','class':'sc-ra-btn sc-tc-all','data-opens':'ai','aria-pressed':'false'},bar);
   c.allName=el(doc,'span',{'class':'sc-tc-all-name'},c.all);c.allGo=el(doc,'span',{'class':'sc-tc-all-go',hidden:true},c.all);
   c.all.addEventListener('click',event=>{event.stopPropagation();if(!c.all.disabled)pressAll(session);});
   const tools=el(doc,'span',{'class':'sc-tc-tools'},bar);
   c.size=button(session,tools,{title:'글자 크기',iconName:'textSize',cls:'sc-ra-icon',mark:'view',onClick:()=>stepSize(session)});
   c.again=button(session,tools,{title:'이 쪽 다시 번역',iconName:'refresh',cls:'sc-ra-icon',mark:'ai',onClick:()=>layoutTr&&layoutTr.retranslatePage(session)});
   c.more=button(session,tools,{title:'번역 설정과 저장',iconName:'more',cls:'sc-ra-icon',mark:'view',onClick:()=>toggleColumnMenu(session)});
   c.more.setAttribute('aria-haspopup','menu');c.more.setAttribute('aria-expanded','false');
   c.menu=el(doc,'div',{'class':'sc-ra-menu sc-tc-menu',role:'menu','aria-label':t('번역 설정과 저장'),hidden:true},head);
   c.menuHandle={list:c.menu,close(){c.menu.hidden=true;c.more.setAttribute('aria-expanded','false');}};
   session.menus.add(c.menuHandle);
   // The body is layout-translate.js's: the page's paragraphs, their sentences and links. Scrolled by the keys when focused.
   c.body=group(el(doc,'div',{'class':'sc-tc-body',tabindex:'-1','aria-label':t('이 쪽의 번역')},root_));
   const foot=group(el(doc,'footer',{'class':'sc-tc-foot'},root_));
   c.line=el(doc,'span',{'class':'sc-tc-line',role:'status','aria-live':'polite'},foot);
   c.stop=button(session,foot,{label:'중지',cls:'sc-ra-link',mark:'view',onClick:()=>layoutTr&&layoutTr.stop(session)});c.stop.hidden=true;
   c.next=button(session,foot,{label:'다른 번역기로 이어서',cls:'sc-ra-link',mark:'ai',onClick:()=>nextTranslator(session)});c.next.hidden=true;
   wireColumnResizer(session);
   paintColumnSize(session);paintColumnHead(session);
   return root_;
  }
  /* At the end of the reader against the panel (or its folded rail), or over the panel when that is at the foot. */
  function positionColumn(session){
   const c=session.ui&&session.ui.tc;if(!c)return;
   const on=tcShown(session);
   c.root.hidden=!on;
   if(!on){c.menuHandle.close();return;}
   const w=tcWidth(session);
   try{
    c.root.style.setProperty('--sc-tc-end',occupied(session)+'px');
    c.root.style.setProperty('--sc-tc-w',w+'px');
    c.root.style.setProperty('--sc-tc-lift',occupiedBottom(session)+'px');
   }catch(_){}
   c.resizer.setAttribute('aria-valuenow',String(w));c.resizer.setAttribute('aria-valuemin',String(TC_MIN));c.resizer.setAttribute('aria-valuemax',String(tcMaxWidth(session)));
  }
  /* Opened by the reader's toolbar 번역 or the rail; it opens the panel with it (folded as the reader left it). Closing
     the panel closes it. A paper known to have no structure says so in the column. */
  async function setColumnOpen(session,on,{byPress=false}={}){
   if(session.destroyed||!session.ui||!session.ui.tc)return;
   if(!on){
    const was=!!session.tcOpen;session.tcOpen=false;session.ui.tc.menuHandle.close();
    if(was&&session.open)applyLayout(session,undefined,{forceSettle:true});else positionColumn(session);
    if(layoutTr&&layoutMode(session)==='column')try{await layoutTr.setMode(session,'off');}catch(error){log(error);}
    paintLayoutButton(session);
    return;
   }
   if(!session.tcOpen){
    session.tcOpen=true;columnNote(session,'');
    if(!session.open)setOpen(session,true,{remember:false});else applyLayout(session,undefined,{forceSettle:true});
   }
   paintLayoutButton(session);
   const blocked=layoutBlocked(session);
   if(blocked){columnNote(session,t(blocked),true,{keep:true});return;}
   if(!layoutTr){columnNote(session,t('번역 기능을 불러오지 못했습니다.'),true,{keep:true});return;}
   try{await layoutTr.setMode(session,'column',{byPress});}catch(error){log(error);columnNote(session,describe(error),true,{keep:true});}
   paintLayoutButton(session);
  }
  /* The translation chosen last, 번역 열 (column) or 원문 배치 (layout), is the one the toolbar's 번역 opens, so
     either is one press away. */
  const tcView=()=>tcState().view==='layout'?'layout':'column';
  function rememberView(session,view){
   if(tcState().view===view)return;
   tcState().view=view;
   if(!session.probing)persistUI();
  }
  /* The reader's toolbar 번역: what is open closes (the column, or the translation laid out like the original); with
     nothing open, the view chosen last opens. */
  async function toggleTranslation(session){
   const mode=layoutMode(session);
   if(mode==='side'||mode==='only'){await setLayoutMode(session,'off');return;}
   if(session.tcOpen){await setColumnOpen(session,false);return;}
   if(tcView()==='layout'&&layoutTr){await setLayoutMode(session,'side');return;}
   await setColumnOpen(session,true,{byPress:true});
  }
  // From the translation laid out like the original (its control's 번역 열로): the column again, chosen from now on.
  async function openColumnView(session){
   rememberView(session,'column');
   await setColumnOpen(session,true,{byPress:true});
  }
  // 원문 배치 in the column's head: the column gives way to the translation laid out like the original, in Zotero's split.
  async function openLayoutView(session){
   rememberView(session,'layout');
   session.tcOpen=false;
   try{session.ui.tc.menuHandle.close();}catch(_){}
   applyLayout(session,undefined,{forceSettle:true});
   await setLayoutMode(session,'side');
  }
  /* A word of the column's own in its foot (a copy, a saved note, DeepL's count, why it cannot translate): for a few
     seconds, or (keep) until the column is opened again. */
  function columnNote(session,message,isError=false,{keep=false}={}){
   if(session.destroyed)return;
   const win=session.doc.defaultView;
   if(session.tcNoteTimer)try{win.clearTimeout(session.tcNoteTimer);}catch(_){}
   session.tcNoteTimer=null;
   session.tcNote=message?{text:String(message),isError:!!isError}:null;
   if(message&&!keep)try{session.tcNoteTimer=win.setTimeout(()=>{session.tcNoteTimer=null;session.tcNote=null;paintColumnHead(session);},isError?9000:3500);}catch(_){}
   paintColumnHead(session);
  }
  // Who translates now, and for DeepL what is used of the month: "DeepL Free · 이번 달 12,345 / 500,000자 사용".
  function columnProvider(session){
   try{
    const service=layoutService(session),p=service.pickProvider(session.trProvider);if(!p)return '';
    return service.providerLabel(p)+(p==='deepl'?' · '+usageLine(service.usage()):'');
   }catch(_){return '';}
  }
  /* The head and the foot from the module's state: the page and the paper's pages, 모든 페이지 and how far it got,
     what is going on or what went wrong (in red), the translator, and the way on to the next translator after a stop
     for good. Before the column has its page, the body says why (getting ready, or it could not); the foot then names
     the translator only, so nothing is said twice. */
  function paintColumnHead(session,status=layoutStatus(session)){
   const c=session.ui&&session.ui.tc;if(!c||session.destroyed)return;
   status=status||{};
   const col=status.mode==='column'?status.column:null,attaching=!!status.attaching,hosted=!!col&&!attaching;
   c.page.textContent=col?col.page+' / '+col.pages:'';c.page.hidden=!col;
   const all=!!(col&&col.all);
   c.allName.textContent=all?T('전체 번역 {0}/{1}',col.allDone,col.allPages):t('전체 번역');
   c.allGo.textContent=all?t('중지'):'';c.allGo.hidden=!all;
   const allLabel=t(all?'모든 페이지 번역 중지':'모든 페이지 번역 시작');
   c.all.title=allLabel;c.all.setAttribute('aria-label',allLabel);c.all.setAttribute('aria-pressed',String(all));
   c.all.disabled=!hosted;
   c.again.disabled=!hosted||!col.units||!!status.running;
   // A paper the module could not read: the panel knows why (structureReason).
   const known=status.error&&status.errorCode==='structure'?structureReason(session):'';
   const note=session.tcNote,error=known||String(status.error||'')||(note&&note.isError?note.text:'');
   if(!hosted){
    const text=error||(note?note.text:'')||t('준비하는 중…');
    let wait=c.body.querySelector(':scope > .sc-tc-wait');
    if(!wait){wait=el(session.doc,'p',{'class':'sc-tc-note sc-tc-wait'});c.body.replaceChildren(wait);}
    wait.textContent=text;wait.setAttribute('data-error',String(!!error));
   }
   let line=hosted?error||(note&&!note.isError?note.text:'')||String(status.line||''):'';
   const who=error&&hosted?'':columnProvider(session);
   if(who)line=line?line+' · '+who:who;
   c.line.textContent=line;c.line.setAttribute('data-error',String(!!(hosted&&error)));
   c.stop.hidden=!(status.running&&!all);
   let next=null;
   if(hosted&&status.halted)try{const service=layoutService(session);next=service.nextProvider(service.pickProvider(session.trProvider));}catch(_){next=null;}
   c.next.hidden=!next;
   if(next)try{c.next.title=T('{0}(으)로 이어서 번역',layoutService(session).providerLabel(next));}catch(_){}
   c.root.setAttribute('aria-busy',String(!!(attaching||status.running)));
   columnTabstops(session);
  }
  /* The column is a root of its own: its blocks are stops for the reader's Tab while it stands (tabstops does the panel). */
  function columnTabstops(session){
   const c=session.ui&&session.ui.tc;if(!c)return;
   const on=tcShown(session),seen=node=>on&&!node.closest('[hidden]');
   for(const g of c.root.querySelectorAll('[data-sc-ra-group]')){
    if(seen(g)&&(g.hasAttribute('tabindex')||[...g.querySelectorAll(ITEMS)].some(n=>!n.closest('[hidden]'))))g.setAttribute('data-tabstop','1');else g.removeAttribute('data-tabstop');
   }
   for(const n of c.root.querySelectorAll(ITEMS)){if(seen(n))n.setAttribute('tabindex','-1');else n.removeAttribute('tabindex');}
  }
  // 모든 페이지 · 시작: from the page shown to the end and round to the first, a page a batch; pressed again, it stops.
  function pressAll(session){
   if(!layoutTr)return;
   const col=layoutStatus(session).column;
   if(col&&col.all)layoutTr.stop(session);else layoutTr.translateAllPages(session);
  }
  // After a stop for good (a quota, a refused key): the next translator carries on with what was left.
  function nextTranslator(session){
   const service=layoutService(session),next=service.nextProvider(service.pickProvider(session.trProvider));
   if(!next)return;
   session.trProvider=next;
   if(layoutTr)layoutTr.resume(session);
  }
  function stepSize(session){
   const at=TC_SIZES.indexOf(tcSize());
   tcState().size=TC_SIZES[(at+1)%TC_SIZES.length];
   if(!session.probing)persistUI();
   for(const s of sessions.values())try{paintColumnSize(s);}catch(_){}
  }
  function paintColumnSize(session){
   const c=session.ui&&session.ui.tc;if(!c)return;
   const size=tcSize(),label=T('글자 크기: {0}',t(size===TC_SIZES[0]?'작게':size===TC_SIZES[2]?'크게':'보통'));
   try{c.root.style.setProperty('--sc-tc-size',size+'px');}catch(_){}
   c.size.title=label;c.size.setAttribute('aria-label',label);
  }
  function setColumnAuto(session,on){
   tcState().auto=!!on;
   if(!session.probing)persistUI();
   // On: the page shown is sent now if it still has something to translate; off: what waits shows its original.
   try{if(layoutTr){if(on)layoutTr.translatePage(session);else layoutTr.relink(session);}}catch(error){log(error);}
   columnNote(session,t(on?'머문 쪽을 자동으로 번역합니다.':'이 쪽 번역을 눌러야 번역합니다.'));
  }
  // The captions of each page before its text, in every open reader's column.
  function setColumnCaptions(session,on){
   tcState().captions=!!on;
   if(!session.probing)persistUI();
   for(const s of sessions.values())try{if(layoutTr)layoutTr.reorder(s);}catch(error){log(error);}
   columnNote(session,t(on?'쪽마다 그림·표 캡션을 맨 위에 보여 줍니다.':'캡션을 원문 순서대로 보여 줍니다.'));
  }
  /* ⋯: what the 번역 tab held, once each. The language (automatic first, naming what it resolves to now) unfolds in
     place; 전문용어는 영어 그대로 (with the AI); 머문 쪽 자동 번역; 그림·표 캡션 맨 위로; the page copied; the note; DeepL's own count. The translation laid out like the original is
     the head's 원문 배치. */
  function toggleColumnMenu(session){
   const c=session.ui.tc,open=c.menu.hidden;
   for(const m of session.menus)m.close();
   if(!open)return;
   fillColumnMenu(session);
   c.menu.hidden=false;c.more.setAttribute('aria-expanded','true');
   columnTabstops(session);
  }
  function fillColumnMenu(session){
   const c=session.ui.tc,doc=session.doc,service=layoutService(session),list=c.menu;
   list.replaceChildren();
   const item=(parent,label,{role='menuitem',mark='view',checked,keepOpen=false,onPick})=>{
    const b=el(doc,'button',{type:'button',role,'class':'sc-ra-menu-item'},parent);
    if(mark==='view')b.setAttribute('data-safe','view');else if(['memo','note','cache','bake','library'].includes(mark))b.setAttribute('data-writes',mark);else b.setAttribute('data-opens',mark);
    if(checked!==undefined)b.setAttribute('aria-checked',String(!!checked));
    b.textContent=label;
    b.addEventListener('click',event=>{
     event.stopPropagation();if(!keepOpen)c.menuHandle.close();
     Promise.resolve().then(onPick).catch(error=>{log(error);columnNote(session,describe(error),true);});
    });
    return b;
   };
   const chosen=String(runtime.pref('translateTarget','auto')||'auto').toUpperCase(),explicit=TR.TARGETS.some(x=>x.code===chosen);
   const lang=item(list,T('번역 언어: {0}',service.target().label),{keepOpen:true,onPick:()=>{const open=langs.hidden;langs.hidden=!open;lang.setAttribute('aria-expanded',String(open));columnTabstops(session);}});
   lang.classList.add('sc-tc-menu-lang');lang.setAttribute('aria-haspopup','menu');lang.setAttribute('aria-expanded','false');
   const langs=el(doc,'div',{'class':'sc-tc-menu-langs',role:'group','aria-label':t('번역 언어'),hidden:true},list);
   item(langs,T('자동 ({0})',service.autoTarget().label),{role:'menuitemradio',checked:!explicit,onPick:()=>setTarget(session,'auto')});
   for(const x of TR.TARGETS)item(langs,x.label,{role:'menuitemradio',checked:explicit&&x.code===chosen,onPick:()=>setTarget(session,x.code)});
   if(service.targetOrigin()==='pdftranslate')el(doc,'p',{'class':'sc-tc-menu-note',text:t('번역 언어는 Translate for Zotero 설정을 따릅니다')},langs);
   // Only the AI can be told to keep the technical terms, and into English there is nothing to keep.
   if(service.pickProvider(session.trProvider)==='ai'&&!/^EN/.test(service.target().code)){
    const kept=service.keepsTerms();
    item(list,t('전문용어는 영어 그대로'),{role:'menuitemcheckbox',checked:kept,mark:'ai',onPick:()=>setKeepTerms(session,!kept)});
   }
   item(list,t('머문 쪽 자동 번역'),{role:'menuitemcheckbox',checked:tcAuto(),mark:'ai',onPick:()=>setColumnAuto(session,!tcAuto())});
   item(list,t('그림·표 캡션 맨 위로'),{role:'menuitemcheckbox',checked:tcCaptions(),onPick:()=>setColumnCaptions(session,!tcCaptions())});
   el(doc,'div',{'class':'sc-tc-menu-rule',role:'separator'},list);
   item(list,t('이 쪽 복사'),{onPick:()=>copyPage(session)});
   item(list,t('노트로 저장'),{mark:'note',onPick:()=>saveTranslationNote(session)});
   if(service.providers().includes('deepl'))item(list,t('DeepL 사용량 확인'),{mark:'network',onPick:()=>refreshUsage(session)});
  }
  async function setTarget(session,code){
   try{await runtime.setSetting('translateTarget',code,{apply:false});}catch(error){log(error);}
   // The module sees the other language and draws the page in it: from the cache first, then from the translator.
   try{if(layoutTr&&!session.destroyed)layoutTr.refresh(session);}catch(error){log(error);}
   if(!session.destroyed)columnNote(session,T('번역 언어: {0}',layoutService(session).target().label));
  }
  // The page in the other wording, as another language is drawn: from the cache first, then from the AI.
  async function setKeepTerms(session,on){
   try{await runtime.setSetting('translateKeepTerms',!!on,{apply:false});}catch(error){log(error);}
   try{if(layoutTr&&!session.destroyed)layoutTr.refresh(session);}catch(error){log(error);}
   if(!session.destroyed)columnNote(session,t(on?'전문용어를 영어 그대로 두고 번역합니다.':'전문용어까지 번역합니다.'));
  }
  // 이 쪽 복사: the page's paragraphs, each original over its translation.
  async function copyPage(session){
   const list=layoutTr?layoutTr.pageTexts(session).filter(x=>x.translation):[];
   if(!list.length){columnNote(session,t('이 쪽에는 아직 번역이 없습니다.'),true);return;}
   await copyText(session,list.map(x=>x.text+'\n\n'+x.translation).join('\n\n'),{tell:(s,m,e)=>columnNote(s,m,e)});
  }
  async function refreshUsage(session){
   const u=await layoutService(session).refreshUsage();
   if(session.destroyed)return;
   columnNote(session,T('DeepL 사용량 {0} / {1}자',u.chars.toLocaleString(),u.limit===null?t('한도 미확인'):u.limit.toLocaleString()));
  }
  /* The note is every paragraph translated so far in the language shown, under the heading it stands under, with its page. */
  async function saveTranslationNote(session){
   const item=itemOf(session.reader),library=runtime.libraryService,service=layoutService(session);
   if(!item||!library?.createNoteHTML)throw new Error('Note creation is unavailable');
   const list=layoutTr?layoutTr.translated(session,1):[];
   const made=TR.noteHTML({title:fieldOf(item,'title'),target:service.target().code,provider:service.providerLabel(service.pickProvider(session.trProvider)||''),date:new Date().toISOString().slice(0,10),paragraphs:list,translations:new Map(list.map(x=>[x.id,x.translation]))});
   if(!made.count){columnNote(session,t('저장할 번역이 아직 없습니다.'),true);return;}
   await library.createNoteHTML(item.id,made.html);
   columnNote(session,T('원문·번역 {0}문단을 노트로 저장했습니다.',made.count));
  }
  function wireColumnResizer(session){
   const c=session.ui.tc,handle=c.resizer,doc=session.doc,win=doc.defaultView;
   const ltr=()=>(doc.documentElement.getAttribute('dir')||'ltr')!=='rtl';
   const setWidth=(w,save)=>{
    tcState().width=Math.round(Math.min(tcMaxWidth(session),Math.max(TC_MIN,w)));
    applyLayout(session,undefined,{forceSettle:save});
    if(save&&!session.probing)persistUI();
   };
   let drag=null,rafId=0,pending=null;
   const flush=()=>{rafId=0;if(!drag||pending===null)return;const v=pending;pending=null;setWidth(v,false);};
   handle.addEventListener('pointerdown',event=>{
    if(event.button!==undefined&&event.button!==0)return;
    drag={x:event.clientX,width:tcWidth(session),pointer:event.pointerId};
    setDragging(session,true);
    try{handle.setPointerCapture(event.pointerId);}catch(_){}
    if(event.preventDefault)event.preventDefault();
   });
   handle.addEventListener('pointermove',event=>{
    if(!drag)return;
    pending=drag.width+(ltr()?drag.x-event.clientX:event.clientX-drag.x);
    if(win&&typeof win.requestAnimationFrame==='function'){if(!rafId)rafId=win.requestAnimationFrame(flush);}
    else flush();
   });
   const end=()=>{
    if(!drag)return;
    if(rafId&&win&&typeof win.cancelAnimationFrame==='function')try{win.cancelAnimationFrame(rafId);}catch(_){}
    rafId=0;if(pending!==null)flush();
    const id=drag.pointer;drag=null;
    try{if(id!==undefined&&handle.hasPointerCapture&&handle.hasPointerCapture(id))handle.releasePointerCapture(id);}catch(_){}
    setDragging(session,false);
    applyLayout(session,undefined,{forceSettle:true});
    if(!session.probing)persistUI();
   };
   for(const name of ['pointerup','pointercancel','lostpointercapture'])handle.addEventListener(name,end);
   on(session,win,'blur',end);
   handle.addEventListener('keydown',event=>{
    const step=event.key==='ArrowLeft'?24:event.key==='ArrowRight'?-24:0;
    if(!step)return;
    event.preventDefault();
    setWidth(tcWidth(session)+(ltr()?step:-step),true);
   });
  }
  /* -- the translator service: the column's (layoutService), and the one the selection's 번역 and the inline card use -- */
  function translator(session){
   if(session.tr)return session.tr;
   return session.tr={service:translateService(session),paragraphs:[]};
  }
  /* The layout translation's own service: its own run at a time (a page translating beside the paper does not wait
     behind the 번역 tab, nor stop it), the same cache, so nothing is paid for twice. */
  function layoutService(session){
   return session.ltService||(session.ltService=translateService(session));
  }
  function translateService(session){
   // Read through the session each time: the paper's saved work may be read in after the service is made.
   const store_=()=>session.data.tr||(session.data.tr={});
   const cache={get:k=>store_()[k],set:(k,v)=>{const tr=store_();tr[k]=v;session.changed=true;const keys=Object.keys(tr);if(keys.length>4000)delete tr[keys[0]];},save:async()=>{saveSoon(session,{drawn:''});}};
   // The job's cancel token aborts the request in flight (Zotero.HTTP's canceller).
   const http=async(method,url,{headers,body,signal=null})=>{
    let off=()=>{};
    try{
     if(signal&&signal.cancelled)return {status:0,json:null};
     const r=await Z.HTTP.request(method,url,{headers,body,responseType:'json',timeout:60000,successCodes:false,errorDelayMax:0,
      cancellerReceiver:cancel=>{if(!signal)return;off();off=signal.onCancel(()=>{try{cancel();}catch(_){}});}});
     return {status:r.status,json:r.response,retryAfter:Number(r.getResponseHeader&&r.getResponseHeader('Retry-After'))||0};
    }catch(_){return {status:0,json:null};}
    finally{off();}
   };
   const service=TR.create({http,now:()=>new Date(),pref:key=>key==='aiModel'?modelTag():runtime.pref(key,''),cache,
    usageStore:{get:()=>runtime.cache.deeplUsage,set:v=>{runtime.cache.deeplUsage=v;persistUI();}},
    pdfTranslate:()=>Z.PDFTranslate&&Z.PDFTranslate.api,
    // Translate for Zotero's own settings, read only: which service it is set to, and its target language.
    pdfTranslatePref:key=>{try{return Z.Prefs&&Z.Prefs.get('extensions.zotero.ZoteroPDFTranslate.'+key,true);}catch(_){return '';}},
    pdftUsageStore:{get:()=>runtime.cache.pdftUsage,set:v=>{runtime.cache.pdftUsage=v;persistUI();}},
    ai:{available:()=>!!runtime.assist?.available?.(),translate:(texts,o)=>runtime.assist.translateParagraphs(texts,o)},
    uiKorean:()=>runtime.i18n?.isKorean?.()!==false});
   // What is shown comes from the cache under the current settings (service.resolved): switching the language, the
   // formality or the AI model shows that setting's translations, never another's.
   return service;
  }
  const usageLine=u=>T('이번 달 {0} / {1}자 사용',u.chars.toLocaleString(),u.limit===null?t('한도 미확인'):u.limit.toLocaleString());

  /* -- listen -- */
  function buildListen(session,pane){
   const doc=session.doc,ui=session.ui;
   const card=group(el(doc,'section',{'class':'sc-ra-card sc-ra-listen','aria-label':t('듣기 목록')},pane));
   const head=el(doc,'div',{'class':'sc-ra-card-head'},card);el(doc,'h3',{'class':'sc-ra-h3',text:t('듣기 목록')},head);
   const follow=el(doc,'label',{'class':'sc-ra-check'},head);
   ui.follow=el(doc,'input',{type:'checkbox','data-safe':'view','aria-label':t('PDF에서 따라가기')},follow);ui.follow.checked=uiState().follow!==false;
   el(doc,'span',{text:t('PDF에서 따라가기')},follow);
   ui.follow.addEventListener('change',()=>{uiState().follow=ui.follow.checked;persistUI();if(!ui.follow.checked)clearHighlight(session);});
   ui.listenNote=el(doc,'p',{'class':'sc-ra-note'},card);
   buildBake(session,pane);
   ui.transcript=group(el(doc,'div',{'class':'sc-ra-transcript'},pane));
  }

  /* -- an audio file for the car --
     The panel reads a sentence at a time, which is what a reader wants. A drive wants the whole paper
     finished: iOS stops a web page's voice when the screen locks, but it does not stop an audio file.
     So this Mac speaks the paper ahead of time (measured at about twice real time on a working M-series
     Mac: a real paper, long sentences, the reader using the machine) and leaves one
     m4b audiobook in a sync folder, named and chaptered, with the position remembered by the phone. */
  const BAKE_POLL=2000;
  const BAKE_TIP='이 컴퓨터가 논문 전체를 미리 읽어 오디오북 파일 하나로 만듭니다. 동기화 폴더에 떨어지므로 폰에서 화면을 끄고도, 차에서도 들을 수 있습니다.';
  // No voices for the bridge to speak with: said with the command that installs them on this computer.
  const NO_VOICES='이 컴퓨터에 음성 모델이 없습니다. 플러그인 폴더에서 설치 명령을 실행하세요: {0}';
  const NO_VOICES_SETTINGS='이 컴퓨터에 음성 모델이 없습니다. Zotero 설정 → Zotelier → 번역·AI에서 ‘읽어주기 음성도 받기’를 켜고 ‘AI 브리지 설치·업데이트’를 누르세요. 직접 설치하려면: {0}';
  const noVoicesText=()=>T(setupHere()?NO_VOICES_SETTINGS:NO_VOICES,installCmd());
  function buildBake(session,parent){
   const doc=session.doc,ui=session.ui;
   const card=group(el(doc,'section',{'class':'sc-ra-card sc-ra-bake','aria-label':t('운전용 오디오')},parent));
   const head=el(doc,'div',{'class':'sc-ra-card-head'},card);
   el(doc,'h3',{'class':'sc-ra-h3',text:t('운전용 오디오')},head);
   ui.bakeWhere=el(doc,'span',{'class':'sc-ra-where'},head);
   el(doc,'p',{'class':'sc-ra-note',text:t('논문 전체를 미리 읽어 파일 하나로 만듭니다. 폰 화면을 꺼도, 차에서도 들립니다.')},card);
   ui.bakeMeter=el(doc,'div',{'class':'sc-ra-meter',role:'progressbar','aria-label':t('만든 분량'),'aria-valuemin':'0','aria-valuemax':'100','aria-valuenow':'0',hidden:true},card);
   ui.bakeFill=el(doc,'span',{'class':'sc-ra-meter-fill'},ui.bakeMeter);
   ui.bakeNote=el(doc,'p',{'class':'sc-ra-bake-note',role:'status','aria-live':'polite'},card);
   const row=el(doc,'div',{'class':'sc-ra-row sc-ra-bake-row'},card);
   ui.bake=button(session,row,{label:'만들기',title:BAKE_TIP,cls:'sc-ra-primary',mark:'bake',onClick:()=>startBake(session)});
   ui.bakeStop=button(session,row,{label:'취소',cls:'sc-ra-link',mark:'view',onClick:()=>stopBake(session)});
   paintBake(session);
   bridgeVoices().then(bridge=>{if(!bridge||session.destroyed)return;if(bridge.out)session.bakeOut=bridge.out;paintBake(session);return catchUpBake(session,bridge);}).catch(()=>{});
  }
  /* How long the file will be, and how big, before anything is made: the panel already measures the
     paper for "약 N분 남음". A bake was measured at about twice real time on a real paper (an early
     figure of four came from a toy of two short chapters). 64 kbps mono is 8 KB a second. */
  function bakeSize(session){
   const player=session.player;if(!player)return null;
   const units=player.units(),rate=player.state().rate||1,key=units.length+':'+rate;
   // Measured once per range and speed: this is painted on every sentence, and the paper does not change.
   if(!session.bakeMeasure||session.bakeMeasure.key!==key)session.bakeMeasure={key,seconds:RA.remainingSeconds(units,0,rate)};
   const seconds=session.bakeMeasure.seconds;
   if(!seconds)return null;
   return {seconds,megabytes:seconds*8/1024,making:seconds/4};
  }
  /* The paper as chapters: its own title first, then one chapter per section, in the order the player
     would read them and with whatever the 본문 / +캡션 / +참고문헌 choice includes. */
  function bakeChapters(session){
   const player=session.player;if(!player)return [];
   const lang=session.langCode||'en';
   const out=[];
   for(const u of player.units()){
    const name=u.kind==='caption'?t('캡션'):u.kind==='reference'?t('참고문헌'):u.sectionLabel||t('본문');
    /* Exactly what the panel says out loud, not what the page shows: the extraction module's
       citation-free sentence, then the symbols, units, powers, temperatures and addresses turned into
       words (RA.speechText). Without this the file read "10.1038/s41586" as a string of digits and
       "95 °C" as a glyph, while the panel beside it read them properly. */
    const said=RA.speechText(RA.sayable(u),lang);
    if(!said)continue;
    const last=out[out.length-1];
    if(!last||last.title!==name)out.push({title:name,parts:[said]});
    else last.parts.push(said);
   }
   /* The file says which paper it is before it starts: in a car, in a list of papers, that is the only
      thing that tells one file from the next. */
   const {said}=bakeNames(session);
   const chapters=out.map(c=>({title:c.title,text:c.parts.join(' ')})).filter(c=>c.text.trim());
   return chapters.length?[{title:'',text:(said+'.').replace(/\.+$/,'.')}, ...chapters]:[];
  }
  function bakeNames(session){
   const item=itemOf(session.reader);
   const title=fieldOf(item,'title')||t('논문');
   let artist='';
   try{
    const names=(item&&item.getCreators?item.getCreators():[]).map(c=>clean(c.lastName||c.name||'')).filter(Boolean);
    artist=names.length>3?names[0]+' et al.':names.join(', ');
   }catch(_){}
   const year=/\d{4}/.exec(fieldOf(item,'date')||'');
   const venue=fieldOf(item,'publicationTitle');
   /* What the file says first. Only what the item actually holds: a filler like "논문 음성" is a shelf
      label, not something to read out. */
   const stop=text=>String(text||'').replace(/\s*[.·]\s*$/,'');
   const said=[title,artist,[venue,year?year[0]:''].filter(Boolean).join(' ')].map(stop).filter(Boolean).join('. ');
   return {title,said,tags:{artist,album:venue||t('논문 음성'),year:year?year[0]:'',genre:'Audiobook'}};
  }
  async function startBake(session){
   if(session.bake&&['speaking','encoding','waiting'].includes(session.bake.state))return;
   session.bake={state:'starting',done:0,total:0};paintBake(session);
   try{
    await ensurePlayer(session);
    // The chapters are the text of the file in the view now: a reload before the job is sent stops it (fileReloaded).
    const gen=session.fileGen||0;
    const chapters=bakeChapters(session);
    if(!chapters.length)throw new Error(t('읽을 본문이 없습니다.'));
    const bridge=await bridgeVoices();
    if(!bridge)throw Object.assign(new Error(noVoicesText()),{own:true});
    try{noteView(session);}catch(error){log(error);}
    if((session.fileGen||0)!==gen||!session.player)throw Object.assign(new Error(t('파일이 다시 열려 만들기를 멈췄습니다. 다시 누르면 새 파일로 만듭니다.')),{own:true});
    // The voice the panel is set to, when it is one of this Mac's models; otherwise the model's own default.
    const [kind,,id]=String(session.player.state().voiceURI||'').split(':');
    const mine=bridge.models.some(m=>m.id===kind);
    const {title,tags}=bakeNames(session);
    const body={title,chapters,tags,lang:session.langCode||'en',speed:Number(setting('readAloudSpeed',100))/100,
     model:mine?kind:'',voice:mine?id:''};
    const r=await Z.HTTP.request('POST',bridge.config.base+'/v1/audio/book',{headers:{'Content-Type':'application/json',Authorization:'Bearer '+bridge.config.token},
     body:JSON.stringify(body),responseType:'json',timeout:20000,successCodes:false,errorDelayMax:0});
    const job=r&&(r.status===202||r.status===200)?r.response:null;
    /* Voices gone since the panel last looked (it keeps a good list for a while): the bridge says so in English for any
       client, and names the installer of its own system. The panel says it in its own language, with this computer's command. */
    if(!job&&r&&r.response&&r.response.error&&r.response.error.type==='not_installed')throw Object.assign(new Error(noVoicesText()),{own:true});
    if(!job||!job.id)throw new Error(String(r&&r.response&&r.response.error&&r.response.error.message||t('만들기를 시작할 수 없습니다'))+(r?' ('+r.status+')':''));
    session.bake={...job,config:bridge.config};
    pollBake(session);
   }catch(error){
    session.bake={state:'failed',error:describe(error),done:0,total:0};
   }
   paintBake(session);
  }
  function pollBake(session){
   const win=session.doc&&session.doc.defaultView;if(!win)return;
   if(session.bakeTimer)try{win.clearTimeout(session.bakeTimer);}catch(_){}
   session.bakeTimer=win.setTimeout(async()=>{
    session.bakeTimer=null;
    const bake=session.bake;
    if(session.destroyed||!bake||!bake.id||!bake.config)return;
    try{
     const r=await Z.HTTP.request('GET',bake.config.base+'/v1/audio/book/'+bake.id,{headers:{Authorization:'Bearer '+bake.config.token},
      responseType:'json',timeout:15000,successCodes:false,errorDelayMax:0});
     if(session.destroyed||session.bake!==bake)return;
     if(r&&r.status===200&&r.response&&r.response.id)session.bake={...bake,...r.response,_pollFails:0};
     else if(r&&r.status===404)session.bake={...bake,state:'failed',error:t('만들던 작업이 사라졌습니다')};
    }catch(error){
     const fails=(bake._pollFails||0)+1;
     if(fails<3)session.bake={...bake,_pollFails:fails};
     else session.bake={...bake,state:'failed',error:describe(error)};
    }
    paintBake(session);
    if(['speaking','encoding','waiting'].includes(session.bake.state))pollBake(session);
   },BAKE_POLL);
  }
  function paintBake(session){
   const ui=session.ui;if(!ui||!ui.bake)return;
   const bake=session.bake||{},busy=['starting','waiting','speaking','encoding'].includes(bake.state);
   const minutes=s=>s>=90?T('{0}분',Math.round(s/60)):T('{0}초',Math.round(s));
   const size=bakeSize(session);
   /* The folder, short enough to read: the last two parts of the path, with the whole of it as the tooltip. A bridge on
      Windows reports C:\Users\...\Dropbox\논문 음성\<title>.m4b, so either separator splits it, and the one it uses joins it. */
   const where=bake.out||bake.file||session.bakeOut||'';
   ui.bakeWhere.textContent=where?where.replace(/[\\/][^\\/]*\.\w+$/,'').split(/[\\/]/).slice(-2).join(where.includes('\\')?'\\':'/'):'';
   ui.bakeWhere.setAttribute('title',where||'');
   ui.bakeWhere.hidden=!where;

   let note='',at=0;
   if(bake.state==='starting')note=t('본문을 모으는 중…');
   else if(bake.state==='waiting')note=bake.ahead?T('앞에 {0}편 · 차례를 기다리는 중…',bake.ahead):t('차례를 기다리는 중…');
   else if(bake.state==='speaking'){
    at=bake.total?Math.round(bake.done/bake.total*100):0;
    note=T('{0}/{1} 문장 · {2} 만들었습니다',bake.done,bake.total,minutes(bake.seconds||0));
   }
   else if(bake.state==='encoding'){at=100;note=T('{0} 분량을 파일로 묶는 중…',minutes(bake.seconds||0));}
   else if(bake.state==='done'){
    at=100;
    const mb=bake.bytes?Math.max(1,Math.round(bake.bytes/1048576)):size?Math.max(1,Math.round(size.megabytes)):0;
    note=mb?T('{0} · {1}MB · 폴더에 넣었습니다',minutes(bake.seconds||0),mb):T('{0} · 폴더에 넣었습니다',minutes(bake.seconds||0));
   }
   // Away from a Mac the bridge needs ffmpeg for the file; it says so in English.
   else if(bake.state==='failed')note=/ffmpeg was not found/i.test(bake.error||'')?t('ffmpeg가 없어 파일을 만들지 못했습니다. PowerShell에서 winget install Gyan.FFmpeg로 설치한 뒤 다시 누르세요.'):bake.error||t('만들지 못했습니다');
   else if(bake.state==='cancelled')note=t('취소했습니다');
   else if(session.bakeHave){
    const have=session.bakeHave,days=Math.floor((Date.now()-have.at)/86400000);
    note=T('이미 있습니다 · {0}MB · {1}',Math.max(1,Math.round((have.bytes||0)/1048576)),days<=0?t('오늘'):T('{0}일 전',days));
   }
   else if(size)note=T('약 {0} 분량 · 약 {1}MB · 만드는 데 {2}쯤',minutes(size.seconds),Math.max(1,Math.round(size.megabytes)),minutes(size.making));
   else note=t('▶를 한 번 누르면 분량을 알려줍니다.');

   ui.bakeNote.textContent=note;
   ui.bakeNote.setAttribute('data-state',bake.state||'');
   ui.bakeNote.setAttribute('title',bake.file||session.bakeHave&&session.bakeHave.file||'');
   ui.bakeMeter.hidden=!busy&&bake.state!=='done';
   ui.bakeFill.style.width=at+'%';
   ui.bakeMeter.setAttribute('aria-valuenow',String(at));
   ui.bake.disabled=busy;
   ui.bakeStop.hidden=!busy;
   const label=ui.bake.querySelector('.sc-ra-btn-text');
   if(label)label.textContent=t(bake.state==='done'||session.bakeHave&&!bake.state?'한 번 더 만들기':'만들기');
   ui.bake.setAttribute('title',t(bake.state==='done'?'한 번 더 만들면 파일이 하나 더 생깁니다':BAKE_TIP));
  }
  /* A bake runs on this Mac whether or not the panel is open, so reopening a paper picks its bake back
     up rather than offering to start a second one. The same request says whether the folder already
     holds this paper. */
  async function catchUpBake(session,bridge){
   const {title}=bakeNames(session);
   if(!title||session.destroyed)return;
   let body=null;
   try{
    const r=await Z.HTTP.request('GET',bridge.config.base+'/v1/audio/book?title='+encodeURIComponent(title),
     {headers:{Authorization:'Bearer '+bridge.config.token},responseType:'json',timeout:8000,successCodes:false,errorDelayMax:0});
    body=r&&r.status===200?r.response:null;
   }catch(_){return;}
   if(!body||session.destroyed)return;
   session.bakeHave=body.have||null;
   const mine=(body.jobs||[]).find(job=>job&&job.title===title&&['waiting','speaking','encoding'].includes(job.state));
   if(mine&&!session.bake){session.bake={...mine,config:bridge.config,out:body.out};pollBake(session);}
   paintBake(session);
  }
  /* Stop it: one still waiting is dropped, one being spoken stops at the next sentence. */
  async function stopBake(session){
   const bake=session.bake;
   if(!bake||!bake.id||!bake.config)return;
   session.bake={...bake,state:'cancelled'};paintBake(session);
   try{await Z.HTTP.request('DELETE',bake.config.base+'/v1/audio/book/'+bake.id,{headers:{Authorization:'Bearer '+bake.config.token},
    responseType:'json',timeout:10000,successCodes:false,errorDelayMax:0});}catch(error){log(error);}
  }
  function renderTranscript(session){
   const ui=session.ui,doc=session.doc,player=session.player;
   ui.transcript.replaceChildren();
   if(!player){ui.listenNote.textContent=t('▶를 누르면 문장 목록이 여기에 나타납니다. 문장을 누르면 그 문장부터 읽습니다.');return;}
   const units=player.units();let label=null,group=null;
   ui.listenNote.textContent=T('{0}문장 · 문장을 누르면 거기서부터 읽습니다.',units.length)+' '+keysLine();
   units.forEach((u,i)=>{
    const name=u.kind==='caption'?t('캡션'):u.kind==='reference'?t('참고문헌'):u.sectionLabel||t('본문');
    if(name!==label||!group){label=name;const h=el(doc,'h4',{'class':'sc-ra-h'},ui.transcript);h.textContent=name;group=el(doc,'div',{'class':'sc-ra-group'},ui.transcript);}
    const b=el(doc,'button',{type:'button','class':'sc-ra-sentence','data-opens':'audio','data-index':i},group);
    b.textContent=u.text;b.addEventListener('click',()=>{session.scrolledAt=0;playFrom(session,i,{jump:true});});
   });
   markCurrent(session);setBadge(session,'listen',units.length);paintBake(session);
  }
  const FOLLOW_PAUSE_MS=8000;
  function markCurrent(session){
   const list=session.ui.transcript;if(!list||!session.player)return;
   const state=session.player.state();
   const prev=list.querySelector('[aria-current="true"]');if(prev)prev.removeAttribute('aria-current');
   const now=list.querySelector('[data-index="'+state.index+'"]');
   const resting=Date.now()-(session.scrolledAt||0)<FOLLOW_PAUSE_MS;
   if(now&&state.status!=='idle'){now.setAttribute('aria-current','true');if(session.tab==='listen'&&!resting&&now.scrollIntoView)try{now.scrollIntoView({block:'nearest'});}catch(_){}}
  }

  /* ---- the player ------------------------------------------------------- */
  /* A count on the rail (the tabs in BADGE_TABS): what the reader has collected, kept to two digits so it fits. */
  function setBadge(session,tab,count){
   const entry=session.ui&&session.ui.tabs&&session.ui.tabs[tab],b=entry&&entry.badge;if(!b)return;
   const n=Number(count);b.textContent=Number.isFinite(n)&&n>99?'99+':String(count);b.hidden=!count;
  }
  function spawnSay(args,onexit){
   // The live self-check blocks every process launch while it runs, and counts the attempt.
   if(guard&&guard('nsIProcess /usr/bin/say'))return {kill(){}};
   const C=root.Components||globalThis.Components;
   const file=C.classes['@mozilla.org/file/local;1'].createInstance(C.interfaces.nsIFile);file.initWithPath('/usr/bin/say');
   const proc=C.classes['@mozilla.org/process/util;1'].createInstance(C.interfaces.nsIProcess);proc.init(file);
   proc.runwAsync(args,args.length,{observe(subject,topic){let status=-1;try{if(topic==='process-finished')status=proc.exitValue;}catch(_){}onexit(status);}});
   return {kill(){try{proc.kill();}catch(_){}}};
  }
  /* ---- natural voices ----
     1. The voice chosen in Zotero's own Read Aloud, for a language that has one: Zotero's server, the account's
        credits (about two free hours of standard voices), the same voice and the same quota as the reader's ▶.
     2. Supertonic 3 on this Mac through the AI bridge (bridge/tts): free, no quota. It also takes over for the rest
        of the paper when Zotero's credits run out or its server cannot be reached.
     3. The system voices (speechSynthesis, then `say`), below. */
  const QUOTA=/quota|limit/;
  // Voices the bridge or Zotero speaks (an audio element), as opposed to the system's own speech queue.
  const NATURAL_KINDS=['zotero','supertonic','kokoro'];
  function zoteroVoiceIDs(){
   let map={};try{map=JSON.parse(String(Z.Prefs.get('reader.readAloudVoices')||'{}'))||{};}catch(_){}
   const out={};
   for(const [lang,v] of Object.entries(map)){const id=v&&(v.voice||v.tierVoices&&(v.tierVoices.standard||v.tierVoices.premium));if(typeof id==='string'&&/^[\w-]+$/.test(id))out[lang]=id;}
   return out;
  }
  /* The bridge answers this on the thread that does the speaking, and one ONNX session holds the whole
     machine: while a paper is being baked for the car, even this list -- a constant -- can take seconds.
     Four seconds of patience was not enough, so the Supertonic voices kept dropping out of the menu and
     the paper fell back to a system voice mid-afternoon. The patience is longer now, and the last list
     the bridge gave stands while a slow answer is asked for again; only a bridge that has said nothing
     for ten minutes -- uninstalled, or stopped -- loses its voices from the menu. */
  let bridgeVoiceCheck=null;
  async function bridgeVoices(){
   const last=bridgeVoiceCheck;
   if(voicesFresh(last,Date.now()))return last.value;
   let value=null;
   try{
    const config=runtime.assist&&typeof runtime.assist.bridge==='function'?await runtime.assist.bridge():null;
    if(config){
     const ask=()=>Z.HTTP.request('GET',config.base+'/v1/audio/voices',{headers:{Authorization:'Bearer '+config.token},responseType:'json',timeout:15000,successCodes:false,errorDelayMax:0});
     let r=null;
     try{r=await ask();}catch(_){r=null;}
     if(!r||r.status!==200){
      await new Promise(resolve=>setTimeout(resolve,1200));
      try{r=await ask();}catch(_){r=null;}
     }
     const body=r&&r.status===200?r.response:null;
     if(body&&body.available&&Array.isArray(body.models)&&body.models.length)value={config,models:body.models,out:body.bake&&body.bake.out||''};
    }
   }catch(_){value=null;}
   bridgeVoiceCheck=voiceCache(last,value,Date.now());
   return bridgeVoiceCheck.value;
  }
  /* The window a voice is played in: the one the reader is in, which is Zotero's main one for a tab. The main window
     alone was asked, and on a Mac it can be closed with a PDF open in a window of its own: no bridge voice was found
     there. */
  function soundWindow(session){
   for(const from of [()=>session.reader&&session.reader._window,()=>Z.getMainWindow?Z.getMainWindow():null])
    try{const win=from();if(win&&!win.closed&&typeof win.Audio==='function'&&typeof win.Blob==='function')return win;}catch(_){}
   return null;
  }
  async function naturalEngine(session){
   const win=soundWindow(session);
   if(!win)return null;
   let zotero={};
   try{if(await Z.Sync.Data.Local.getAPIKey())zotero=zoteroVoiceIDs();}catch(_){zotero={};}
   const bridge=await bridgeVoices();
   const voices=[];
   for(const [lang,id] of Object.entries(zotero))voices.push({voiceURI:`zotero:${lang}:${id}`,name:t('Zotero 읽어주기'),lang,localService:false,default:true,model:'zotero'});
   // Every local model the bridge has, for every language it speaks: one entry each, named by its model.
   for(const model of bridge?bridge.models:[]){
    for(const lang of model.langs&&model.langs.length?model.langs:['en'])for(const v of model.voices||[])
     voices.push({voiceURI:`${model.id}:${lang}:${v.id}`,name:`${model.label} · ${v.id}${v.style?' ('+v.style+')':''}`,lang,localService:true,default:!zotero[lang]&&v.id===model.default,model:model.id});
   }
   if(!voices.length)return null;
   const modelIDs=(bridge?bridge.models:[]).map(m=>m.id);
   const toURL=(blob,playbackRate=1)=>{const url=win.URL.createObjectURL(blob);return {url,playbackRate,release(){try{win.URL.revokeObjectURL(url);}catch(_){}}};};
   const local=({text,lang,model,voice,rate})=>{
    let cancel=null,aborted=false;
    const {config}=bridge;const code=String(lang||'en').toLowerCase().split(/[-_]/)[0];
    const promise=Promise.resolve(Z.HTTP.request('POST',config.base+'/v1/audio/speech',{headers:{'Content-Type':'application/json',Authorization:'Bearer '+config.token},
     body:JSON.stringify({input:text,lang:code,model:model||modelIDs[0]||'',voice:voice||'',speed:rate}),responseType:'arraybuffer',timeout:60000,successCodes:false,errorDelayMax:0,
     cancellerReceiver:fn=>{cancel=fn;if(aborted)fn();}})).then(r=>{
      if(!r||r.status!==200||!r.response)throw Object.assign(new Error(T(setupHere()?'이 컴퓨터의 음성 모델이 응답하지 않습니다 ({0}). Zotero 설정 → Zotelier → 번역·AI에서 ‘AI 브리지 설치·업데이트’를 다시 눌러 보세요. 직접 설치하려면: {1}':'이 컴퓨터의 음성 모델이 응답하지 않습니다 ({0}). 플러그인 폴더에서 설치 명령을 다시 실행해 보세요: {1}',r&&r.status!=null?r.status:'—',installCmd())),{own:true});
      return toURL(new win.Blob([r.response],{type:'audio/wav'}));
     });
    return {promise,abort(){aborted=true;try{cancel&&cancel();}catch(_){}}};
   };
   const remote=({text,voice,rate})=>{
    let aborted=false;
    const promise=(async()=>{
     let result=null;
     const face=typeof session.reader._getReadAloudRemoteInterface==='function'?session.reader._getReadAloudRemoteInterface(win):null;
     if(face&&face.getAudio)result=await face.getAudio({text},{id:voice});
     else{const client=Z.Sync.Runner.getAPIClient({apiKey:await Z.Sync.Data.Local.getAPIKey()});result=await client.getReadAloudAudio({text},voice);}
     if(aborted)throw Object.assign(new Error('cancelled'),{code:'cancelled'});
     if(!result||!result.audio)throw Object.assign(new Error(String(result&&result.error||'unknown')),{zotero:true});
     return toURL(result.audio,rate);
    })();
    return {promise,abort(){aborted=true;}};
   };
   const synth=({text,lang,voiceURI,rate})=>{
    const [kind,voiceLang,id]=String(voiceURI||'').split(':');
    const code=voiceLang||lang;
    if(kind==='zotero'&&!session.zoteroVoiceOff){
     const job=remote({text,voice:id,rate});
     if(!bridge)return job;
     // Out of credits or offline: this piece and the rest of the paper are read by a model on this Mac.
     let inner=null;
     const promise=job.promise.catch(error=>{
      if(!error||!error.zotero)throw error;
      if(!session.zoteroVoiceOff){session.zoteroVoiceOff=QUOTA.test(error.message)?'quota':'error';try{renderPlayer(session);}catch(_){}}
      inner=local({text,lang:code,model:'',voice:'',rate});return inner.promise;
     });
     return {promise,abort(){job.abort();inner&&inner.abort();}};
    }
    if(bridge&&modelIDs.includes(kind))return local({text,lang:code,model:kind,voice:id,rate});
    if(bridge)return local({text,lang:code,model:'',voice:'',rate});
    return remote({text,voice:id,rate});
   };
   return RA.audioEngine({synth,makeAudio:url=>new win.Audio(url),voices});
  }
  /* Every engine this Mac can offer, in one list, so the panel's voice menu holds them all and switching from
     one model to another does not start the paper over. A live self-check speaks nothing and sends nothing, so
     it gets the system voices alone. */
  async function pickEngine(session){
   const win=session.reader._iframeWindow||session.doc.defaultView;
   const parts=[];
   if(!guard){
    try{const natural=await naturalEngine(session);if(natural&&natural.available())parts.push({kinds:NATURAL_KINDS.slice(),engine:natural});}catch(error){log(error);}
   }
   const speech=RA.speechEngine(win);
   if(!speech.available()){
    // Voices load late in Gecko: give them a moment, as the reader's own read-aloud does.
    try{
     if(win.speechSynthesis&&win.speechSynthesis.addEventListener)await new Promise(resolve=>{const done=()=>resolve();win.speechSynthesis.addEventListener('voiceschanged',done,{once:true});win.setTimeout(done,1500);});
    }catch(_){}
   }
   const system=speech.available()?speech:await sayFallback(win);
   if(system)parts.push({kinds:['system'],engine:system,fallback:true});
   // Windows keeps its voices under Settings → Time & language → Speech; the bridge's own voices are the other way to get one.
   if(!parts.length)throw new Error(onWindows()?T('이 컴퓨터에서 쓸 수 있는 음성이 없습니다. Windows 설정 → 시간 및 언어 → 음성에서 음성을 추가하거나, Zotero 설정 → Zotelier → 번역·AI에서 ‘읽어주기 음성도 받기’를 켜고 ‘AI 브리지 설치·업데이트’를 누르세요. 직접 설치하려면: {0}',installCmd())
    :'이 컴퓨터에서 쓸 수 있는 음성이 없습니다. 시스템 설정 → 접근성 → 음성 콘텐츠에서 음성을 내려받으세요.');
   return parts.length===1?parts[0].engine:RA.multiEngine(parts);
  }
  async function sayFallback(win){
   const mac=Z.isMac||/Mac/i.test(String(win.navigator&&win.navigator.platform||''));
   if(mac&&typeof io()?.exists==='function'&&await io().exists('/usr/bin/say').catch(()=>false))return RA.sayEngine({spawn:spawnSay});
   return null;
  }
  /* The voices are in the menu before anything is read: an engine knows its voices without the paper's text,
     so the panel can offer them (and the models behind them) as soon as it opens. */
  async function ensureVoices(session){
   if(session.player||session.voicesPromise||session.destroyed||guard)return session.voicesPromise;
   session.voicesPromise=(async()=>{
    const engine=session.engine||await pickEngine(session);
    if(session.destroyed||session.player)return;
    session.engine=engine;
    const voices=engine.voices()||[];
    const lang=session.langCode||'en';
    const chosen=RA.pickVoice(voices,lang,String(setting(voiceKey(lang),'')||''));
    fillVoices(session,voices,lang,chosen);
    noteVoices(session,voices,lang,chosen);
   })().catch(error=>{log(error);}).finally(()=>{session.voicesPromise=null;});
   return session.voicesPromise;
  }
  /* What the voice menu ended up holding, beside the layout report: which engines answered and with how many
     voices, so the menu can be checked without opening it. */
  function noteVoices(session,voices,lang,chosen){
   try{
    const counts={};
    for(const v of voices){const kind=String(v.voiceURI||'').split(':')[0],id=NATURAL_KINDS.includes(kind)?kind:'system';counts[id]=(counts[id]||0)+1;}
    const shown=voices.filter(v=>String(v.lang||'').toLowerCase().startsWith(lang)).length;
    const line=`${new Date().toISOString()} voices lang=${lang} menu=${shown||voices.length} chosen=${chosen?chosen.name:'-'} `+
     Object.entries(counts).map(([k,n])=>k+'='+n).join(' ');
    writeReport(session,'voices',line);
   }catch(error){log(error);}
  }
  async function ensurePlayer(session){
   // A player made from the file before a reload is not the one to use: noteView lets it go.
   try{noteView(session);}catch(error){log(error);}
   if(session.player)return session.player;
   if(session.playerPromise)return session.playerPromise;
   // Every await below may outlive the reader: a closed session makes no player, and a player made too late is destroyed.
   const alive=()=>{if(session.destroyed)throw Object.assign(new Error('The reader was closed'),{closed:true});};
   session.playerPromise=(async()=>{
    // A reload while the text is read or the voice found: the new file's text, read again until it holds still.
    let structured=null,engine=null;
    for(let gen=-1;gen!==(session.fileGen||0);){
     gen=session.fileGen||0;
     ({structured}=await structure(session));alive();
     engine=session.engine||await pickEngine(session);alive();
    }
    const filters=session.filters||{captions:false,references:false};
    // Everything is composed once; the player's own switches decide what is read.
    const units=RA.composeUnits(structured,{captions:true,references:true},tools(session));
    if(!units.length)throw new Error('읽을 본문이 없습니다. 아래 ‘건너뛴 내용’을 열어 보세요.');
    const lang=RA.paperLanguage(units);
    const voices=engine.voices();
    // Korean papers keep a voice of their own, so choosing Yuna for one does not replace Samantha for the rest
    const saved=String(setting(voiceKey(lang),'')||'');
    const savedVoice=voices.find(v=>v.voiceURI===saved);
    const voice=RA.pickVoice(voices,lang,savedVoice&&String(savedVoice.lang||'').toLowerCase().startsWith(lang)?saved:'');
    const headings=setting('readAloudHeadings',true)!==false;
    const player=RA.create({engine,lang:voice&&voice.lang||lang,voiceURI:voice?voice.voiceURI:'',rate:Number(setting('readAloudSpeed',100))/100,filters,
     headings,pauses:headings?SPEECH_PAUSES:{},
     onChange:event=>onPlayerEvent(session,event),onCredit:(unit,seconds)=>credit(session,unit,seconds)});
    const resume=session.data.position&&session.data.position.sig?session.data.position:null;
    player.load(units,{resume:null});
    if(session.destroyed){player.destroy();alive();}
    session.player=player;session.engine=engine;session.langCode=lang;session.resumePosition=resume;
    fillVoices(session,voices,lang,voice);
    renderTranscript(session);renderPlayer(session);
    return player;
   })();
   // The first ▶ on a paper reads its text and finds a voice: say so, instead of a still "not started yet".
   session.preparing=true;showReading(session);
   try{return await session.playerPromise;}finally{session.playerPromise=null;session.preparing=false;if(!session.destroyed&&session.ui)renderPlayer(session);}
  }
  /* The menu holds every voice of every engine for the paper's language, the models grouped and named, so the
     reader can hear the same paragraph in another one without losing their place. */
  const ENGINE_ORDER=['zotero','supertonic','kokoro','system'];
  const engineOf=v=>{const kind=String(v&&v.voiceURI||'').split(':')[0];return NATURAL_KINDS.includes(kind)?kind:'system';};
  function fillVoices(session,voices,lang,current){
   const same=voices.filter(v=>String(v.lang||'').toLowerCase().startsWith(lang));
   const list=(same.length?same:voices).slice();
   list.sort((a,b)=>ENGINE_ORDER.indexOf(engineOf(a))-ENGINE_ORDER.indexOf(engineOf(b)));
   const items=[{value:'',label:t('자동')},...list.slice(0,120).map(v=>({value:v.voiceURI,label:engineOf(v)==='system'?t('시스템')+' · '+v.name:v.name}))];
   const saved=setting(voiceKey(lang),'');
   const short=name=>String(name||'').replace(/\s*\([^)]*\)\s*$/,'').trim();
   session.ui.voice.set({items,current:saved&&items.some(i=>i.value===saved)?saved:'',label:current?short(current.name):t('목소리')});
  }
  async function withPlayer(session,fn){if(session.destroyed||pressSeesReload(session,{list:true}))return;const p=await ensurePlayer(session);if(!session.destroyed)fn(p);}
  /* A press made for the player as it was, before a reload the panel has not looked at yet: the look this press makes
     (noteView) lets that player go. When it was being listened to, that said so (dropPlayer) and the press ends there,
     as a stop: the next press reads the new file. A press on the old file's list of sentences, or for the next or the
     last one, ends there too, whatever the player was doing: its sentence is the old file's. */
  function pressSeesReload(session,{list=false,anchor=null}={}){
   let was='none';try{was=session.player?session.player.state().status:'none';}catch(_){}
   let reloaded=false;try{reloaded=noteView(session);}catch(error){log(error);}
   if(!reloaded||was==='none')return false;
   if(was==='playing'||was==='paused')return true;
   if(!list)return false;
   sayVisibly(session,t('파일이 다시 열려 읽어주기를 멈췄습니다. 다시 누르면 새 파일로 읽습니다.'),false,{anchor});
   return true;
  }
  const isMacOS=()=>{try{if(typeof Z.isMac==='boolean')return Z.isMac;}catch(_){}try{return /Mac/i.test(String(root.navigator&&root.navigator.platform||''));}catch(_){return true;}};
  const keyHints=()=>KEY_HINTS[isMacOS()?'mac':'other'];
  const keysLine=()=>{const k=keyHints();return T('단축키: {0} 재생·일시정지, {1} 이전 문장, {2} 다음 문장.',k.toggle,k.prev,k.next);};
  const playTip=()=>t(PLAY_TIP)+' '+keysLine();
  /* The player's keys (see shortcutOf), heard on the reader's document and on each PDF view in the capture phase,
     so they work with the panel closed. Play/pause starts from the page on screen like the toolbar ▶; the sentence
     keys act once the player has started. A start while Zotero's own Read Aloud plays goes through the same question
     as the ▶ button (startPlayback), never over it. */
  function onShortcut(session,event){
   if(session.destroyed||stopped)return;
   if(onMenuKey(session,event))return;
   const action=shortcutOf(event);if(!action)return;
   if(action==='snip'){try{event.preventDefault();event.stopPropagation();}catch(_){}startSnip(session);return;}
   if(action!=='toggle'&&(!session.player||session.player.state().status==='idle'))return;
   try{event.preventDefault();event.stopPropagation();}catch(_){}
   const run=action==='toggle'?togglePlay(session):withPlayer(session,p=>p[action]());
   // A start that fails is said where it is seen, as the toolbar ▷'s is: the panel may be shut or folded.
   Promise.resolve(run).catch(error=>{log(error);if(action==='toggle')sayVisibly(session,describe(error),true);else say(session,describe(error),true);});
  }
  /* Zotero 9's own Read Aloud (always on, the toolbar's #read-aloud) speaks through the same queue. Zotero 10 keeps
     active and paused on its read-aloud manager, not in the reader's state; without them a playing Zotero voice was
     never seen and ours would start over it. */
  const builtInState=reader=>{try{
   const core=coreOf(reader),st=core?._state?.readAloudState;if(!st)return null;
   if('active' in st)return st;
   const m=core._readAloudManager;return m?{...st,active:!!m.active,paused:!!m.paused}:st;
  }catch(_){return null;}};
  const builtInPlaying=reader=>{const st=builtInState(reader);return !!(st&&st.active&&!st.paused);};
  function stopBuiltIn(reader){
   const core=coreOf(reader);
   try{if(core&&typeof core.toggleReadAloudPopup==='function')core.toggleReadAloudPopup(false);else if(core&&typeof core.toggleReadAloudPaused==='function')core.toggleReadAloudPaused(true);}catch(error){log(error);}
  }
  /* Everything that starts sound goes through here: never after the reader closed, never over Zotero's own
     Read Aloud without asking, and only one of our players at a time across readers. */
  /* The reader whose own Read Aloud is playing, this one or any other open reader. */
  function clashingReader(skip){
   const readers=new Set([...sessions.values()].map(s=>s.reader));
   try{for(const r of Z.Reader?._readers||[])readers.add(r);}catch(_){}
   for(const r of readers)if(r!==skip&&builtInPlaying(r))return r;
   return null;
  }
  async function startPlayback(session,go,{ignore=null,anchor=null}={}){
   if(session.destroyed)return;
   const other=clashingReader(ignore);
   if(other){
    // Kept with the start: "중지하고 시작" stops the reader where it was found playing, then starts this one.
    session.pendingPlay={reader:other,go:()=>startPlayback(session,go,{ignore:other})};
    if(!session.open)setOpen(session,true,{remember:false});
    if(session.collapsed)setCollapsed(session,false,{remember:false});
    session.ui.clash.hidden=false;tabstops(session);
    // A window too narrow to unfold the panel hides the question: it is said beside the rail, and waits in the panel
    // for the room to come back.
    if(isFolded(session))railNote(session,t('다른 읽어주기가 재생 중입니다. 창을 넓히면 중지하고 시작할 수 있습니다.'),{isError:true,anchor});
    return;
   }
   const p=await ensurePlayer(session);
   if(session.destroyed||p.destroyed)return;
   go(p);
  }
  function pauseOthers(session){for(const other of sessions.values())if(other!==session&&other.player&&other.player.state().status==='playing')other.player.pause();}
  async function playFrom(session,index,{jump=false}={}){
   if(pressSeesReload(session,{list:true}))return;
   return startPlayback(session,p=>{p.play(index);if(jump){const u=p.units()[index];if(u)goToPage(session,pageNumberOf(u),u.rects);}});
  }
  async function togglePlay(session,{anchor=null}={}){
   // A second press while the first is still reading the paper is the same press, not a second start.
   if(session.destroyed||session.playerPromise)return;
   // A reload since the last look: the old file's player goes first (dropPlayer). Pressed while it was heard, this
   // press stops it; otherwise it starts the new file.
   if(pressSeesReload(session,{anchor}))return;
   const current=session.player?session.player.state().status:'idle';
   if(current==='playing'){session.player.pause();return;}
   // From the top of the page being read when nothing is playing; "이어서 듣기" is the way back to the saved sentence.
   return startPlayback(session,p=>{const status=p.state().status;if(status==='idle'||status==='done'||status==='error')p.play(startIndexForPage(session,p));else p.toggle();},{anchor});
  }
  function startIndexForPage(session,player){
   const page=currentPage(session.reader);
   if(!page)return 0;
   const at=player.units().findIndex(u=>pageNumberOf(u)>=page);
   return at>=0?at:0;
  }
  const filterId=f=>f&&f.references?'references':f&&f.captions?'captions':'body';
  // How much of the sentence the listening place keeps (data.position.text): enough to tell two alike apart.
  const POSITION_TEXT=300;
  async function resumeListening(session){
   return startPlayback(session,p=>{
    const pos=session.data.position;
    // The range that was being listened to comes back first: a caption or a reference is found only in its own range,
    // and an index counts sentences of that range.
    if(pos&&pos.filter&&pos.filter!==filterId(session.filters))setFilter(session,pos.filter);
    const units=p.units(),words=sig=>{const s=String(sig||''),i=s.lastIndexOf('|');return i<0?s:s.slice(0,i);};
    // A signature is the sentence's first words and its page. The whole sentence, kept with the place, tells apart two
    // that start alike; a place kept before it was (no text) goes by the signature alone.
    const text=pos&&pos.text?String(pos.text):'',whole=list=>{if(!text)return list;const same=list.filter(i=>clean(units[i].text||'').slice(0,POSITION_TEXT)===text);return same.length?same:list;};
    // Once pages were taken out the place has no page (dropPlaces), and that page may now hold another sentence: only
    // the words are trusted then.
    // The same sentence twice on its page: the one nearest where it was.
    let index=-1;const near=Number(pos&&pos.index)||0,nearest=list=>list.reduce((b,i)=>Math.abs(i-near)<Math.abs(b-near)?i:b);
    if(pos&&pos.sig&&pos.page){const at=whole(units.map((u,i)=>RA.signature(u)===pos.sig?i:-1).filter(i=>i>=0));index=at.length?nearest(at):-1;}
    // The same words on another page. Pages taken out before it only move it earlier: the last at or before where it
    // was, failing that the first after.
    if(index<0&&pos&&words(pos.sig)){
     const want=words(pos.sig);
     const same=whole(units.map((u,i)=>words(RA.signature(u))===want?i:-1).filter(i=>i>=0)),before=same.filter(i=>i<=near);
     index=before.length?before[before.length-1]:same.length?same[0]:-1;
    }
    // Its words gone with the pages: its count of sentences is the old file's too, and the page on screen is where to start.
    if(index<0&&pos&&pos.sig&&!pos.page)index=startIndexForPage(session,p);
    if(index<0&&pos&&Number.isInteger(pos.index)&&pos.index<units.length&&(pos.filter||'body')===filterId(session.filters))index=pos.index;
    p.play(Math.max(0,index));
   });
  }
  function setRate(session,rate){
   setSettingQuiet('readAloudSpeed',Math.round(rate*100));
   if(session.player)session.player.setRate(rate);
   session.ui.rateText.textContent=rate.toFixed(1)+'×';
  }
  function setVoice(session,uri){
   const voices=session.engine?session.engine.voices()||[]:[];
   const chosen=uri?voices.find(x=>x.voiceURI===uri):null;
   setSettingQuiet(voiceKey(chosen?String(chosen.lang||''):session.langCode||''),uri);
   const p=session.player;if(!p)return;
   // 자동 is the same choice the first ▶ makes, not whatever the system default voice happens to be
   const v=chosen||RA.pickVoice(voices,session.langCode,'');
   p.setVoice(v?v.voiceURI:'',v?v.lang:session.langCode);
   session.ui.voice.set({current:uri,label:v?v.name:t('목소리')});
  }
  function setSettingQuiet(key,value){try{Promise.resolve(runtime.setSetting(key,value,{apply:false})).catch(log);}catch(error){log(error);}}
  function setFilter(session,id){
   session.filters={captions:id!=='body',references:id==='references'};
   const p=session.player;
   if(p){
    const wasPlaying=p.state().status==='playing';
    p.setFilters(session.filters);       // keeps the position on the same sentence, restarts it if it was playing
    renderTranscript(session);
    if(!wasPlaying)markCurrent(session);
   }
   renderPlayer(session);
  }
  function onPlayerEvent(session,{type,state}){
   if(session.destroyed)return;
   if(state.status==='playing'&&(type==='status'||type==='sentence'))pauseOthers(session);
   renderPlayer(session);
   // The 듣기 tile says 재생 중 only while it is: a pause from the rail, the toolbar, a key or another reader, and the end.
   if(type!=='sentence')try{paintSwitches(session);}catch(_){}
   if(type==='interrupted')say(session,t('다른 읽어주기가 시작되어 멈췄습니다'),true);
   if(type==='sentence'||type==='status'&&state.status==='playing'){
    if(state.unit)markCurrent(session);
    if(type==='sentence'){
     if(state.unit)highlight(session,state.unit);session.data.position={index:state.index,sig:RA.signature(state.unit),text:clean(state.unit&&state.unit.text||'').slice(0,POSITION_TEXT)||undefined,page:pageNumberOf(state.unit),filter:filterId(session.filters),at:Date.now()};saveSoon(session,{drawn:''});}
   }
   if(state.status==='idle'||state.status==='done')clearHighlight(session);
   if(state.status==='error')say(session,state.error==='no-audio'?t('소리가 나지 않습니다. 시스템 음성 설정을 확인하세요.'):
    state.error==='voice-stuck'?t('이 목소리가 문장을 끝내지 못합니다. 다른 목소리를 골라 보세요.'):T('읽기를 멈췄습니다: {0}',state.error),true);
   /* A sentence the voice would not finish, and what the player did about it. Written down because this is what
      "it keeps reading the same part" looks like from inside: without it there is nothing to look at afterwards. */
   if(type==='revived'||type==='skipped')writeReport(session,'stuck',
    `${new Date().toISOString()} ${type} sentence ${state.index+1}/${state.total} · revived=${state.revived} skipped=${state.skipped} · voice=${state.voiceURI||'auto'} engine=${state.engine} rate=${state.rate}`);
  }
  function renderPlayer(session){
   const ui=session.ui,p=session.player,state=p?p.state():null,playing=state&&state.status==='playing';
   const playBtn=ui.play,f0=session.filters||{captions:false,references:false};
   const label=playing?t('일시정지'):state&&state.status==='paused'?t('이어 읽기'):f0.captions?t('읽기 시작'):t('본문만 읽기');
   playBtn.replaceChildren(icon(session.doc,playing?'pause':'play'));el(session.doc,'span',{'class':'sc-ra-btn-text',text:label},playBtn);
   playBtn.setAttribute('aria-label',label);playBtn.title=playing?label+' ('+keyHints().toggle+')':label+' — '+playTip();
   // The toolbar ▷ doubles as play/pause, so listening does not need the panel open.
   const tb=session.toolbarState&&session.toolbarState.listen;
   if(tb)try{tb.replaceChildren(icon(tb.ownerDocument,playing?'pause':'play'));tb.setAttribute('aria-label',playing?t('일시정지'):t('본문만 읽기'));tb.title=playing?t('일시정지')+' ('+keyHints().toggle+')':t('본문만 읽기')+' — '+playTip();}catch(_){}
   const has=!!state&&state.total>0;
   for(const b of [ui.prev,ui.next,ui.sectionPrev,ui.sectionNext])b.disabled=!has;
   if(state&&state.unit){
    const where=state.unit.kind==='caption'?t('캡션'):state.unit.kind==='reference'?t('참고문헌'):state.unit.sectionLabel;
    const left=RA.remainingSeconds(p.units(),state.index,state.rate);
    // The section name is last: it is the part that may be cut short in a narrow panel.
    ui.progress.textContent=T('문장 {0}/{1}',state.index+1,state.total)+' · '+(left<60?t('1분 안 남음'):T('약 {0}분 남음',Math.round(left/60)))+(where?' · '+where:'');
   }else ui.progress.textContent=has?'':session.preparing?(readingText(session)||t('준비하는 중…')):t('아직 시작하지 않았습니다');
   const pct=has?Math.round((state.index+(state.status==='done'?1:0))/state.total*100):0;
   ui.meter.hidden=!has;ui.meter.setAttribute('aria-valuenow',String(pct));ui.meterFill.style.width=pct+'%';
   const pos=session.data&&session.data.position;
   const idle=!state||state.status==='idle';
   ui.resume.hidden=!(pos&&pos.sig&&idle);ui.more.hidden=ui.resume.hidden;
   if(!ui.resume.hidden){const text=ui.resume.querySelector('.sc-ra-btn-text');if(text)text.textContent=pos.page?T('이어서 듣기 · p. {0}',pos.page):t('이어서 듣기');}
   for(const[name,b]of Object.entries(ui.filters)){const f_=session.filters||{captions:false,references:false};b.setAttribute('aria-pressed',String(name==='body'?!f_.captions:name==='captions'?f_.captions&&!f_.references:f_.references));}
   {const first=Object.values(ui.filters)[0];if(first)slideIndicator(first.parentNode);}
  }

  /* -- following along in the PDF --
     The mark is an overlay in the page element, sized from the page's live viewport (zoom and rotation), and
     scrolled into view directly: reader.navigate() is kept for explicit jumps (a transcript line, a citation),
     because every navigate adds a Back entry, blinks for two seconds and centres the page. pdf.js empties a
     page when it re-renders (zoom, rotation), so the mark is put back on pagerendered / textlayerrendered. */
  function clearHighlight(session,{keepUnit=false}={}){
   for(const n of session.marks||[]){try{n.remove();}catch(_){}}session.marks=[];session.markedPage=null;
   if(!keepUnit){session.markedUnit=null;session.sentTo=null;try{clearTimeout(session.keepTimer);}catch(_){}}
  }
  function liveViewport(session,page,which='primary'){
   try{
    const app=waive(viewerWindow(session.reader,which)?.PDFViewerApplication),pv=app&&waive(app.pdfViewer),view=pv&&pv.getPageView&&waive(pv.getPageView(page-1));
    const v=view&&waive(view.viewport);if(!v||!(v.width>0))return null;
    return {width:Number(v.width),height:Number(v.height),transform:Array.from(v.transform||[]).map(Number)};
   }catch(_){return null;}
  }
  function drawMarks(session,unit){
   clearHighlight(session,{keepUnit:true});session.markedUnit=unit;
   const page=pageNumberOf(unit);if(!page)return false;
   const size=session.pageSizes&&session.pageSizes[page-1];
   if(!(size&&size.width>0&&size.height>0&&Array.isArray(unit.rects)&&unit.rects.length))return false;
   const doc=viewerDoc(session.reader),pageEl=doc&&doc.querySelector('.page[data-page-number="'+page+'"]');
   if(!pageEl)return false;
   const view=liveViewport(session,page)||size;
   for(const box of mergeBands(overlayBoxes(unit.rects.slice(0,12),size,liveViewport(session,page)),view)){
    const mark=doc.createElementNS(HTML,'div');mark.setAttribute('data-sc-ra-hl','1');
    /* Percentages of the page, so the box follows every zoom level until the next re-render redraws it.
       multiply: the yellow darkens the white paper and leaves the black glyphs black, instead of a translucent
       film over the words (the reader, 2026-10-11: "글자 불투명하게는 안했으면"). The colour is kept under full
       opacity so a renderer without blending still shows the text through it. */
    mark.style.cssText=`position:absolute;left:${box.left}%;top:${box.top}%;width:${box.width}%;height:${box.height}%;background:rgba(255,225,97,0.9);mix-blend-mode:multiply;border-radius:2px;box-shadow:0 0 0 1px rgba(214,163,0,0.4);pointer-events:none;z-index:6;`;
    pageEl.appendChild(mark);session.marks.push(mark);
   }
   session.markedPage=page;
   return session.marks.length>0;
  }
  /* pdf.js empties a page as it re-renders it, and a page turn is exactly when it re-renders: a mark
     drawn in the moment before the render lands is swept away with the old canvas, and the reader is
     left with an unmarked page until the next sentence happens to redraw it (the reader, 2026-10-13:
     "페이지 넘어갈때 표시 제대로 안해주는버그있다"). pagerendered puts it back when that event reaches
     chrome; this watches the mark itself for a second afterwards, which needs nothing from content. */
  const KEEP_TRIES=4,KEEP_EVERY=220;
  function keepMark(session){
   try{clearTimeout(session.keepTimer);}catch(_){}
   let left=KEEP_TRIES;
   const check=()=>{
    if(session.destroyed||!session.markedUnit||uiState().follow===false)return;
    if(!(session.marks||[]).length||!session.marks.every(m=>m.isConnected))drawMarks(session,session.markedUnit);
    if(--left>0)session.keepTimer=setTimeout(check,KEEP_EVERY);
   };
   session.keepTimer=setTimeout(check,KEEP_EVERY);
  }
  function highlight(session,unit){
   if(uiState().follow===false)return;
   const drawn=drawMarks(session,unit);
   /* The voice has gone over onto a page the viewer has not built: there is no element to put the mark
      in and nothing to scroll to, so the page would stay unmarked until somebody scrolled to it by
      hand. Asking the reader to go there builds the page, and the render draws the mark on it. */
   if(!drawn){
    const page=pageNumberOf(unit),hasRects=Array.isArray(unit&&unit.rects)&&unit.rects.length;
    if(page&&hasRects&&session.sentTo!==page){session.sentTo=page;goToPage(session,page,unit.rects);}
    return;
   }
   session.sentTo=null;
   keepMark(session);
   const first=session.marks[0];if(!first)return;
   // Scroll only when the sentence is not on screen.
   let visible=false;
   try{const win=viewerDoc(session.reader)?.defaultView,r=first.getBoundingClientRect();visible=r.height>0&&r.top>=48&&r.bottom<=win.innerHeight-48;}catch(_){}
   // The viewer document is content: the options go over as a content object, or pdf.js's page would jump to the top.
   if(!visible)try{first.scrollIntoView(toContent({block:'nearest',inline:'nearest'},viewerDoc(session.reader)?.defaultView));}catch(error){log(error);}
  }
  function redrawMarks(session){
   if(session.destroyed||!session.markedUnit||uiState().follow===false)return;
   if((session.marks||[]).length&&session.marks.every(m=>m.isConnected))return;
   drawMarks(session,session.markedUnit);
  }
  /* pdf.js's own events, through a function the content side may call. */
  function watchRendering(session){
   unwatchRendering(session);
   try{
    const vwin=viewerWindow(session.reader),bus=vwin&&vwin.PDFViewerApplication&&vwin.PDFViewerApplication.eventBus;
    if(!bus||typeof bus.on!=='function')return;
    const raw=coreOf(session.reader)?._primaryView?._iframeWindow;
    const fn=contentFunction(event=>{
     let page=0;try{page=Number(waive(event).pageNumber)||0;}catch(_){}
     try{redrawMarks(session);}catch(error){log(error);}
     // A page pdf.js has only just laid out has no links on it yet: it gets them now — and, because a
     // render can be the first moment this viewer's document exists, its listener too.
     try{wireFigureLinks(session);}catch(error){log(error);}
     try{drawFigureLinks(session,{page});}catch(error){log(error);}
     // A page drawn again lost what the figure hover and the layout translation put in it.
     try{if(figureHover)figureHover.refresh(session);}catch(error){log(error);}
     try{if(layoutTr)layoutTr.refresh(session);}catch(error){log(error);}
     // The first page pdf.js paints is the first moment a deferred fit can be measured.
     try{if(session.fitPending&&(session.open||session.figOpen||hasSidePin(session))){session.fitPending=false;fitPage(session,true);centrePage(session);}}catch(error){log(error);}
    },raw);
    for(const name of ['pagerendered','textlayerrendered'])bus.on(name,fn);
    const zoomFn=contentFunction(()=>{try{paintFitButton(session.reader);}catch(error){log(error);}},raw);
    bus.on('scalechanging',zoomFn);
    session.renderWatch={bus,fn,zoomFn};
   }catch(error){log(error);}
  }
  function unwatchRendering(session){
   const w=session.renderWatch;session.renderWatch=null;if(!w)return;
   for(const name of ['pagerendered','textlayerrendered'])try{w.bus.off(name,w.fn);}catch(_){}
   if(w.zoomFn)try{w.bus.off('scalechanging',w.zoomFn);}catch(_){}
  }
  function credit(session,unit,seconds){
   if(session.destroyed||setting('readAloudCredit',true)===false||!(seconds>0))return;
   // The reading clock already counts a person who is touching the reader; this counts only the listening in between.
   /* The clock keeps counting for idleSeconds after the last touch (60 s by default); only the part of
      this sentence past that reach is listening the clock missed. With the clock off, all of it is. */
   // The clock also stops the moment Zotero loses focus (reading.js): listening from another app is all credit.
   const top=session.reader&&session.reader._window,focused=!(top&&top.document&&typeof top.document.hasFocus==='function')||top.document.hasFocus();
   if(setting('recordReading',true)!==false&&focused){
    const idle=Math.max(5,Number(setting('idleSeconds',60))||60)*1000,end=Date.now();
    seconds=Math.min(seconds,(end-((session.lastActivity||0)+idle))/1000);
    if(!(seconds>0))return;
   }
   const reader=session.reader,item=itemOf(reader);if(!item||typeof runtime.addReading!=='function')return;
   const page=pageNumberOf(unit),total=pageCount(reader);
   if(!page||!total||page>total)return;
   const location={attachmentID:reader.itemID,pageIndex:page-1,totalPages:total};
   Promise.resolve(runtime.addReading(item,seconds,location,location)).catch(log);
  }
  /* A start at a point of the page, in the extraction's page space. */
  function playAt(session,pageIndex,x,y){
   return structure(session).then(()=>{
    if(session.destroyed)return;
    const size=session.pageSizes&&session.pageSizes[pageIndex];if(!size||!(size.width>0))return;
    return startPlayback(session,p=>{const at=p.indexNear(pageIndex,x,y);if(at>=0)p.play(at);});
   }).catch(error=>say(session,describe(error),true));
  }
  /* Alt(Option)+double-click on the page starts reading there. A plain double-click is how people select a word, so it is left alone.
     The point goes through the view's live viewport, so a page the reader has turned still finds the sentence under the pointer. */
  function onDoubleClick(session,event,which='primary'){
   if(!session.open||!event||!event.altKey)return;
   if(pressSeesReload(session))return;
   try{
    const target=event.target,pageEl=target&&target.closest&&target.closest('.page[data-page-number]');if(!pageEl||!pageEl.getBoundingClientRect)return;
    const page=Number(pageEl.getAttribute('data-page-number')),rect=pageEl.getBoundingClientRect();
    if(!(rect.width>0&&rect.height>0))return;
    const fx=(event.clientX-rect.left)/rect.width,fy=(event.clientY-rect.top)/rect.height;
    const live=liveViewport(session,page,which);
    structure(session).then(()=>{
     const size=session.pageSizes&&session.pageSizes[page-1];if(!size||!(size.width>0))return;
     const at=pointToPage(fx,fy,live,size);if(!at)return;
     return playAt(session,page-1,at[0],at[1]);
    }).catch(error=>say(session,describe(error),true));
   }catch(error){log(error);}
  }
  /* "여기서부터 듣기" in the reader's text-selection popup. The selection's position is in PDF user space; the
     extraction's page space is that through the page's transform. */
  function selectionPopup({reader,doc,params,append}){
   if(stopped||!reader||reader.type!=='pdf'||typeof append!=='function')return;
   const position=params&&params.annotation&&params.annotation.position;
   if(!position||!Number.isInteger(position.pageIndex)||!position.rects||!position.rects.length)return;
   /* The view the selection was made in. Zotero keeps a popup on screen through a reload (pages turned or taken out).
      A page turned keeps every place; pages taken out move them (dropPlaces), and until the new file's length is
      known that is not known either (settlePlaces). Then a card opened from the popup keeps the selected words but
      not their place or page (placeGone), the question to the AI names no page, and 여기서부터 듣기 asks for the
      words to be selected again. */
   const seen={view:viewOf(reader,'primary')||null,doc:viewerDoc(reader)||null,gone:(sessions.get(reader)||{}).placesGone||0};
   const before=()=>{try{
    const moved=!sameObject(viewOf(reader,'primary')||null,seen.view)||(viewerDoc(reader)||null)!==seen.doc;
    if(!moved)return false;
    const s=sessions.get(reader);
    return !s||(s.placesGone||0)!==seen.gone||!!s.placesPending;
   }catch(_){return false;}};
   /* The popup's tools as a menu, one to a line, each with its icon and the key that does it while the popup
      is open (onMenuKey), the way a context menu names its shortcuts. Three groups, each one tab stop as the reader's
      own rows are: what the AI answers beside the selection (설명 E · 인포그래픽 I · 번역 T · 사전 · 질문 Enter), what
      the reader keeps of it (하이라이트 H · 주석 C · 복사 · AI에게 묻기 A), and 여기서부터 듣기 L. */
   const mac=isMacOS(),keys=[];
   const sessionFor=()=>sessions.get(reader)||createSession(reader);
   const popupRect=node=>{let a=null;try{a=rectOf((node.closest&&node.closest('.selection-popup,.view-popup'))||node);}catch(_){}return a&&a.width>0?a:null;};
   /* A card opened from the popup takes the popup's place, beside the selected lines (selectionAnchor); the
      popup's own box when the page cannot be measured, or when a reload has moved what was selected (`gone`). */
   const placeOf=(session,node,gone)=>{const pop=popupRect(node);return (!gone&&selectionAnchor(session,position,node,pop))||pop;};
   /* A line of the menu; `key` is a letter (heard by its place, event.code), 'Enter', or a matcher of its own. Once it
      has done its work the selection is put away, and the popup with it (putAway); `keep`: the line does that
      itself (복사 shows 복사됨 first). */
   const item=(parent,{cls,mark,label,iconNode,key=null,keyText='',ariaKey='',tip,run,keep=false})=>{
    const shown=keyText||(typeof key==='string'?key:'');
    const b=menuItem(doc,parent,{cls,mark,label:t(label),iconNode,keyText:shown,ariaKey:ariaKey||(typeof key==='string'?key:''),
     title:shown?t(tip)+' ('+T('단축키 {0}',shown)+')':t(tip)});
    const act=()=>{try{run(b);}catch(error){log(error);}if(!keep)putAway(reader);};
    b.addEventListener('click',act);
    if(key)keys.push({matches:typeof key==='function'?key:key==='Enter'?enterKey:event=>letterKey(event,key),run:act});
    return b;
   };
   const r=Array.from(position.rects[0]).map(Number),pageIndex=position.pageIndex;
   /* 여기서부터 듣기 (L): its own tab stop, as Zotero's "Add to note" is. A selection's position is in PDF user space; the
      extraction's page space is that through the page's transform. */
   const listen=()=>{
    const session=sessionFor();if(!session)return;
    if(pressSeesReload(session))return;
    if(before()){sayVisibly(session,t('파일이 다시 열려 이 선택의 쪽이 바뀌었을 수 있습니다. 글을 다시 선택하세요.'),true);return;}
    structure(session).then(()=>{
     const size=session.pageSizes&&session.pageSizes[pageIndex];if(!size||!Array.isArray(size.transform))return;
     const [a,b_,c,d,e,f]=size.transform,x=(r[0]+r[2])/2,y=(r[1]+r[3])/2;
     return playAt(session,pageIndex,a*x+c*y+e,b_*x+d*y+f);
    }).catch(error=>say(session,describe(error),true));
   };
   const b=item(null,{cls:'sc-ra-selection-listen',mark:['data-opens','audio'],label:'여기서부터 듣기',iconNode:icon(doc,'speaker'),key:MENU_KEYS.listen,tip:PLAY_TIP,run:listen});
   b.setAttribute('data-tabstop','1');b.removeAttribute('tabindex');
   /* The words are read across the page's line breaks (dictionary.js joinSelection): a word broken at the end of a line
      is one word again. Every label whole: a line never cuts its name short with "…". */
   const selected=readSelection(reader,params&&params.annotation&&params.annotation.text);
   // One selection at a time: what was selected in the panel gives way.
   try{const s=sessions.get(reader);if(s&&texts)texts.close(s,{drop:true});}catch(error){log(error);}
   let row=null,more=null;
   if(selected){
    const passage=passageOf(params.annotation,selected);
    // 설명 · 인포그래픽 · 번역 · 사전 · 질문: answered in a card beside the selection (openInline), the panel left as it is.
    row=el(doc,'div',{'class':'sc-ra-selection-row sc-ra-mi-group',role:'group','aria-label':t('선택한 부분을 그 자리에서'),'data-tabstop':'1'});
    row.style.cssText=MI_GROUP;
    const inPlace=kind=>node=>{
     const session=sessionFor();if(!session)return;
     try{noteView(session);}catch(error){log(error);}
     const placeGone=before(),anchor=placeOf(session,node,placeGone);
     Promise.resolve(kind==='dict'?openDictionary(session,passage,{anchor,placeGone}):openInline(session,{kind,passage,anchor,placeGone})).catch(log);
    };
    for(const [kind,label,tip,iconName] of INLINE_BUTTONS){
     if(kind==='dict'&&!DICT)continue;
     const spec=kind==='dict'?{key:dictKey()?event=>DICT.keyMatches(dictKey(),event):null,keyText:dictKeyLabel()}:{key:MENU_KEYS[kind]||null,keyText:kind==='ask'?'Enter':''};
     const x=item(row,{cls:'sc-ra-selection-do',mark:['data-opens','ai'],label,iconNode:icon(doc,iconName),...spec,tip,run:inPlace(kind)});
     x.setAttribute('data-kind',kind);
    }
    /* 하이라이트 · 주석 · 복사 · AI에게 묻기, one tab stop for the four: the reader's own marks on the selection (no AI),
       the selection on the clipboard, and the selection asked about in the panel's conversation. */
    more=el(doc,'div',{'class':'sc-ra-selection-row sc-ra-selection-more sc-ra-mi-group',role:'group','aria-label':t('선택한 부분으로'),'data-tabstop':'1'});
    more.style.cssText=MI_GROUP;
    const color=highlightColor(reader),under=underlining(reader);
    const dot=el(doc,'span',{'class':'sc-ra-mi-dot'});
    dot.style.cssText='display:block;width:12px;height:12px;border-radius:50%;background:'+color+';box-shadow:inset 0 0 0 .5px rgba(0,0,0,.28);';
    const mark=item(more,{cls:'sc-ra-selection-tool',mark:['data-writes','library'],label:under?'밑줄':'하이라이트',iconNode:dot,key:MENU_KEYS.highlight,
     tip:under?'고른 글에 지금 색으로 밑줄을 긋습니다':'고른 글을 지금 색으로 하이라이트합니다',run:node=>highlightSelection(reader,node,passage,color,before)});
    mark.setAttribute('data-tool','highlight');mark.setAttribute('data-color',color);
    const note=item(more,{cls:'sc-ra-selection-tool',mark:['data-writes','library'],label:'주석 달기',iconNode:icon(doc,'comment'),key:MENU_KEYS.comment,tip:'선택한 부분에 내 메모를 주석으로 남깁니다',run:node=>{
     const session=sessionFor();if(!session)return;
     try{noteView(session);}catch(error){log(error);}
     const placeGone=before();
     Promise.resolve(openInline(session,{kind:'comment',passage,anchor:placeOf(session,node,placeGone),placeGone})).catch(log);
    }});
    note.setAttribute('data-tool','comment');
    // 복사 is Zotero's own Ctrl+C (⌘C): named, and left to the reader.
    const copy=item(more,{cls:'sc-ra-selection-tool',mark:['data-safe','view'],label:'복사',iconNode:icon(doc,'copy'),keyText:mac?'⌘C':'Ctrl+C',ariaKey:mac?'Meta+C':'Control+C',tip:'선택한 글 복사',keep:true,run:node=>{
     const session=sessionFor();if(!session)return;
     // 복사됨 a moment, then the selection is put away, unless another selection has taken the popup's place by then.
     Promise.resolve(copyText(session,selected)).then(ok=>{
      if(!ok)return;
      const n=node.querySelector('.sc-ra-mi-label');if(n)n.textContent=t('복사됨');
      const away=()=>{if(node.isConnected)putAway(reader);};
      try{doc.defaultView.setTimeout(away,COPIED_SHOWN);}catch(_){away();}
     }).catch(log);
    }});
    copy.setAttribute('data-tool','copy');
    item(more,{cls:'sc-ra-selection-tool sc-ra-selection-ask',mark:['data-opens','ai'],label:'AI에게 묻기',iconNode:icon(doc,'message'),key:MENU_KEYS.chat,tip:'선택한 부분을 AI에게 묻기',run:()=>{
     const session=sessionFor();if(!session)return;
     try{noteView(session);}catch(error){log(error);}
     Promise.resolve(askPassage(session,selected,before()?null:pageIndex+1)).catch(error=>say(session,describe(error),true));
    }}).setAttribute('data-tool','chat');
   }
   // What the menu's keys do while this popup is open (onMenuKey): this selection, from this popup.
   selections.set(reader,{passage:row?passageOf(params.annotation,selected):null,node:row||b,before,keys});
   if(row)append(row,more,b);else append(b);
  }
  /* The selection put away, and Zotero's popup with it, the way Zotero's own buttons put it away once they have
     done theirs: a card a line opened stays where the popup was (its place was taken as the line was pressed). Each
     view of a split has a selection and a popup of its own (reader.js primaryViewSelectionPopup and
     secondaryViewSelectionPopup); clearing a view without one changes nothing. */
  const COPIED_SHOWN=700;
  function putAway(reader){
   for(const which of ['primary','secondary']){
    let view=null;try{view=waive(viewOf(reader,which));}catch(_){view=null;}
    if(view&&typeof view.clearSelection==='function')try{view.clearSelection();}catch(error){log(error);}
   }
  }
  /* One line of the selection popup's menu: an icon, what it does, and its key. Styled inline, since a popup
     can open before the reader's stylesheet is in (reader-assist.css adds the hover, the key caps' colours and the
     dark scheme). The popup is at most 198 px wide (Zotero's reader.css): every line fits with its key. */
  const MI_STYLE='display:flex;align-items:center;gap:8px;width:100%;min-width:0;min-height:26px;margin:0;padding:3px 6px;border:0;border-radius:6px;color:var(--fill-primary);font:inherit;font-size:13px;line-height:1.35;text-align:start;white-space:nowrap;box-sizing:border-box;';
  // In the popup's flow whatever a sheet says (.sc-ra-menu, the panel's dropdown, is absolute: not this).
  const MI_GROUP='position:static;display:flex;flex-direction:column;align-items:stretch;gap:1px;width:100%;min-width:0;margin:0 0 4px;padding:0 0 4px;border-bottom:1px solid var(--fill-quarternary,rgba(0,0,0,.1));box-sizing:border-box;';
  function menuItem(doc,parent,{cls,mark,label,iconNode,keyText='',ariaKey='',title}){
   const b=el(doc,'button',{type:'button','class':'sc-ra-mi '+cls,[mark[0]]:mark[1],tabindex:'-1',title},parent);
   b.style.cssText=MI_STYLE;
   const ic=el(doc,'span',{'class':'sc-ra-mi-icon','aria-hidden':'true'},b);
   ic.style.cssText='display:inline-flex;flex:0 0 16px;width:16px;height:16px;align-items:center;justify-content:center;';
   if(iconNode)ic.appendChild(iconNode);
   el(doc,'span',{'class':'sc-ra-mi-label',text:label},b).style.cssText='flex:1 1 auto;min-width:0;';
   if(keyText){
    const k=el(doc,'kbd',{'class':'sc-ra-mi-key','aria-hidden':'true',text:keyText},b);
    k.style.cssText='flex:0 0 auto;min-width:18px;padding:0 5px;border-radius:4px;font:500 11px/18px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;text-align:center;box-sizing:border-box;';
    if(ariaKey)b.setAttribute('aria-keyshortcuts',ariaKey);
   }
   return b;
  }
  /* The menu's keys: a letter by its place on the keyboard (event.code), so the Korean input method or a layout that
     moves the letters does not change it. 사전's is the reader's own (설정 → dictionaryKey). None of them is the
     reader's while no popup is open; H, its hand tool, is taken from it only then. */
  const MENU_KEYS={explain:'E',infographic:'I',translate:'T',ask:'Enter',highlight:'H',comment:'C',chat:'A',listen:'L'};
  // A plain key: no modifier, not held down, not while an input method composes, never in a text box.
  function plainKey(event){
   if(!event||event.repeat||event.isComposing||event.keyCode===229||event.ctrlKey||event.altKey||event.metaKey||event.shiftKey)return false;
   const target=event.target;let tag='',editable=false;
   try{tag=String(target&&target.nodeName||'').toUpperCase();editable=!!(target&&typeof target.getAttribute==='function'&&target.getAttribute('contenteditable')==='true')||!!(target&&target.isContentEditable===true);}catch(_){}
   return !editable&&!/^(INPUT|TEXTAREA|SELECT)$/.test(tag);
  }
  const letterKey=(event,letter)=>plainKey(event)&&(String(event.code||'')?String(event.code)==='Key'+letter:String(event.key||'').toUpperCase()===letter);
  // Ctrl+C (⌘C) in the menu of the panel's words: it copies what the menu is about, also with nothing selected.
  const copyKey=event=>!!(event.ctrlKey||event.metaKey)&&!event.altKey&&!event.shiftKey&&(String(event.code||'')?event.code==='KeyC':String(event.key||'').toLowerCase()==='c');
  // Enter asks from the page; on a button (of the popup, of the card) it presses that button, as it always did.
  function enterKey(event){
   if(!plainKey(event)||event.key!=='Enter')return false;
   const target=event.target;
   try{
    if(/^(BUTTON|A|SUMMARY)$/.test(String(target&&target.nodeName||'').toUpperCase()))return false;
    const role=target&&typeof target.getAttribute==='function'?target.getAttribute('role'):'';
    if(role&&/^(button|menuitem|link|option|tab|checkbox|switch|radio)$/.test(role))return false;
   }catch(_){}
   return true;
  }
  /* The selection popup's keys (selectionPopup), heard first on the reader's frame, the <browser> Zotero shows it in:
     a key on the PDF goes through it before the PDF's own handler, which takes H for the hand tool and keeps it from
     the page. Heard on the PDF's document too (onShortcut), where the frame is not there to hear them. A key acts only
     while a selection popup of this reader is open, so each is the reader's own the rest of the time. */
  function onMenuKey(session,event){
   if(session.destroyed||stopped||!event||event.defaultPrevented)return false;
   // The menu of the panel's words is the later one: while it is open the keys are its own.
   if(texts&&texts.isOpen(session))return texts.key(session,event);
   const sel=selections.get(session.reader);
   if(!sel||!sel.node||!sel.node.isConnected||!Array.isArray(sel.keys))return false;
   const hit=sel.keys.find(k=>{try{return !!k.matches(event);}catch(_){return false;}});
   if(!hit)return false;
   try{event.preventDefault();event.stopPropagation();}catch(_){}
   try{hit.run();}catch(error){log(error);}
   return true;
  }
  // The reader's frame in its window: a <browser> of Zotero's own document, never an element of the reader's page.
  function frameOf(reader){
   try{const f=reader&&reader._iframe,inner=reader._iframeWindow&&reader._iframeWindow.document;return f&&typeof f.addEventListener==='function'&&f.ownerDocument&&f.ownerDocument!==inner?f:null;}catch(_){return null;}
  }
  /* Zotero's highlight colours, in the order of its popup's colour buttons (reader.js ANNOTATION_COLORS). */
  const ZOTERO_COLORS=['#ffd400','#ff6666','#5fb236','#2ea8e5','#a28ae5','#e56eee','#f19837','#aaaaaa'];
  /* The colour a highlight takes from the menu: the highlight or underline tool's while one is in use, else the one the
     highlight tool keeps (the reader's last choice for it; yellow at first). */
  function highlightColor(reader){
   const core=coreOf(reader),ok=c=>/^#[0-9a-f]{6}$/i.test(String(c||''));
   let c='';
   try{const tool=core&&core._state&&core._state.tool;if(tool&&(tool.type==='highlight'||tool.type==='underline')&&ok(tool.color))c=tool.color;}catch(_){}
   if(!c)try{const kept=core&&core._tools&&core._tools.highlight;if(kept&&ok(kept.color))c=kept.color;}catch(_){}
   return String(c||ANNOTATION_COLOR).toLowerCase();
  }
  // Whether Zotero's popup is set to underline the selection (its 하이라이트 · 밑줄 toggle).
  const underlining=reader=>{try{return coreOf(reader)._state.textSelectionAnnotationMode==='underline';}catch(_){return false;}};
  /* 하이라이트 (H): pressed on Zotero's own colour button of the same popup, so the reader makes the highlight (or the
     underline, as its popup is set) as a press there makes it. A popup drawn without those buttons gets the highlight
     saved as 주석 saves one (reader-study.js saveHighlight). */
  function highlightSelection(reader,node,passage,color,before){
   let popup=null;try{popup=node&&node.closest&&node.closest('.selection-popup');}catch(_){}
   const own=popup?Array.from(popup.querySelectorAll('.colors .color-button')):[];
   if(own.length===ZOTERO_COLORS.length){const at=ZOTERO_COLORS.indexOf(color);try{own[at>=0?at:0].click();return;}catch(error){log(error);}}
   const session=sessions.get(reader)||createSession(reader);if(!session||!study)return;
   if(before()){sayVisibly(session,t('파일이 다시 열려 이 선택의 쪽이 바뀌었을 수 있습니다. 글을 다시 선택하세요.'),true);return;}
   Promise.resolve(study.saveHighlight(session,{...passage,color})).catch(error=>sayVisibly(session,describe(error),true));
  }

  /* ---- the panel's own words, selected ---------------------------------------
     panel-text.js lets the summary, the answers, the card and the translation column be selected, copies them, and
     opens a menu beside them; what they are, and what the menu does with them, is said here. The AI's lines answer in
     the same card a selection on the page gets, beside the panel; 이 부분에 대해 묻기 quotes the words over the
     question box. Words of the general conversation go on as one: nothing of the paper is sent with them. */
  const keepSelected=(session,host,draw,of)=>texts?texts.keep(session,host,draw,of):draw();
  // `all` names the whole of the text, for a menu opened with nothing selected; `written` is it as the AI wrote it.
  function textSource(session,node){
   const paper={mode:'paper',heading:t('AI 답변'),all:t('이 글 전체'),from:'panel'},bubble=node.closest('.sc-ra-msg'),m=bubble&&session.data.chat[Number(bubble.getAttribute('data-index'))];
   if(m){
    const mine=m.role==='user',asked=mine?null:session.data.chat.slice(0,session.data.chat.indexOf(m)).reverse().find(x=>x.role==='user');
    return {...paper,mode:modeOf(m),heading:answerName(m),all:t(mine?'질문 전체':'답변 전체'),from:mine?'question':'answer',written:m.content,question:asked?asked.content:'',by:m.by,model:m.model};
   }
   if(node.closest('.sc-ra-summary')){const e=summaryEntry(session);return {...paper,heading:t('AI 요약'),all:t('요약 전체'),from:'summary',written:e&&session.summaryState!=='loading'?e.text:'',by:e&&e.by,model:e&&e.model};}
   if(node.closest('.sc-tc'))return {...paper,heading:t('번역'),all:t('문단 전체'),from:'translation',page:currentPage(session.reader)};
   const card=session.inline;
   if(card&&card.root.contains(node))return {...paper,mode:card.general?'general':'paper',heading:t(card.kind==='translate'?'번역':card.general?'AI 답변 (일반 대화)':'AI 답변'),anchor:card.anchor};
   if(node.closest('.sc-st-brief')){const h=node.closest('.sc-st-brief').querySelector('.sc-ra-h3');return {...paper,heading:clean(h&&h.textContent)||paper.heading,from:'summary'};}
   return paper;
  }
  /* The language a text of the panel is translated to: the reader's own, or English when it is written in that one
     already. '' when that is English too, and there is nothing to translate. */
  const OWN_SCRIPT={KO:/[\uac00-\ud7a3]/,JA:/[\u3040-\u30ff]/,'ZH-HANS':/[\u4e00-\u9fff]/};
  function translatesTo(session,text){
   let code='';try{code=translator(session).service.target().code;}catch(error){log(error);return null;}
   const words=String(text).split(/\s+/).filter(w=>/\p{L}/u.test(w)),letters=[...String(text)].filter(c=>/\p{L}/u.test(c)),own=OWN_SCRIPT[code]||(/^EN/.test(code)?/[a-z]/i:null);
   if(!own||!letters.length)return null;
   const here=letters.filter(c=>own.test(c)).length>=letters.length*(code==='KO'||/^EN/.test(code)?0.6:0.3)||(code==='KO'&&words.filter(w=>own.test(w)).length>=words.length*0.4);
   return !here?null:/^EN/.test(code)?'':'EN-US';
  }
  function textLines(session,s){
   const mac=isMacOS(),said=s.whole&&s.written?s.written:s.text,to=s.from==='translation'?'':translatesTo(session,s.text);
   const letter=key=>event=>letterKey(event,key);
   // Done, the line says so for a moment where the reader is looking: the panel's own line may be out of sight.
   const told=(run,word)=>async b=>{if(await run()!==false)texts.done(session,b,t(word));else texts.close(session);};
   const line=(id,label,iconName,tip,mark,run,more={})=>({id,label:t(label),iconNode:icon(session.doc,iconName),mark,run,title:more.keyText?t(tip)+' ('+T('단축키 {0}',more.keyText)+')':t(tip),...more});
   const inPlace=(kind,key)=>{
    const [,label,tip,iconName]=INLINE_BUTTONS.find(b=>b[0]===kind);
    return line(kind,label,iconName,s.whole?label:tip,['data-opens','ai'],()=>openText(session,kind,s,to),key||{key:letter(MENU_KEYS[kind]),keyText:MENU_KEYS[kind],ariaKey:MENU_KEYS[kind]});
   };
   const dict={key:dictKey()?event=>DICT.keyMatches(dictKey(),event):null,keyText:dictKeyLabel(),ariaKey:''};
   return [
    [!s.whole&&inPlace('explain'),inPlace('infographic'),to!==''&&inPlace('translate'),!s.whole&&DICT&&inPlace('dict',dict),
     line('ask','이 부분에 대해 묻기','message','질문창 위에 인용해 두고 이어서 묻습니다',['data-safe','view'],()=>quoteText(session,s),{key:event=>letterKey(event,MENU_KEYS.chat)||enterKey(event),keyText:MENU_KEYS.chat,ariaKey:MENU_KEYS.chat})],
    [line('copy','복사','copy','선택한 글 복사',['data-safe','view'],told(()=>copyText(session,said),'복사됨'),{key:copyKey,keyText:mac?'⌘C':'Ctrl+C',ariaKey:mac?'Meta+C':'Control+C',keep:true}),
     line('memo','메모에 넣기','note','메모에 넣기',['data-writes','memo'],told(()=>toMemo(session,said,s.heading),'저장됨'),{keep:true}),
     line('note','하위 노트로 저장','noteAdd','하위 노트로 저장',['data-writes','note'],told(()=>toNote(session,{heading:s.heading,text:said,question:s.whole?s.question:'',by:s.by,model:s.model}),'저장됨'),{keep:true})],
   ].map(lines=>lines.filter(Boolean));
  }
  /* Beside the panel, level with the words (positionInline puts it 8 px under an anchor's foot, or as much over its
     top); for a panel at the foot of the window, on top of it. */
  function textAnchor(session,s){
   if(s.anchor)return s.anchor;
   const host=s.block&&s.block.isConnected&&s.block.closest('.sc-ra,.sc-tc'),box=host&&rectOf(host),r=s.rect;if(!box||!r)return null;
   const at={left:box.left,right:box.left,width:0,height:0};
   return host.classList.contains('sc-ra')&&atBottom(session)?{...at,cx:(r.left+r.right)/2,top:box.top,bottom:box.top,prefer:'above'}:{...at,top:r.bottom+8,bottom:r.top-8};
  }
  function openText(session,kind,s,to){
   const passage={text:s.text.slice(0,INLINE_TEXT),page:s.page||null,position:null,from:s.from,around:s.around||''},more={anchor:textAnchor(session,s),general:s.mode==='general'};
   if(to)passage.to=to;
   texts.close(session,{drop:true});
   return kind==='dict'?openDictionary(session,passage,more):openInline(session,{...more,kind,passage});
  }
  // The words quoted over the question box, and the next question about them, in the conversation they are from.
  function quoteText(session,s){
   setOpen(session,true);showTab(session,'ask');if(session.chatSelect)endSelect(session);
   setChatMode(session,s.mode);setQuote(session,{text:clean(s.text).slice(0,2500),page:s.page||null,from:s.from});
   texts.close(session,{drop:true});
   toQuestionBox(session);
  }

  /* ---- the answer card over the paper --------------------------------------
     설명 · 번역 · 질문 in the selection popup, and 영역 설명 from the toolbar, answer in a small card that floats
     beside what was selected, so the eye stays on the paper and the side panel can stay shut. One card per
     reader, with its own short thread (a follow-up stays about the same passage or picture) and its own cancel
     token: it neither waits behind the panel's conversation nor stops it. Nothing of it is kept until the
     reader presses 대화로 보내기 (the paper's saved conversation), 하위 노트로 저장 or 주석으로 저장 (a Zotero
     annotation on what was selected). */
  const INLINE_KINDS={explain:'설명',infographic:'인포그래픽',translate:'번역',ask:'질문',region:'영역 설명',figure:'그림 설명',comment:'주석 달기',dict:'사전'};
  // The popup's in-place lines (selectionPopup), in their order: kind, label, what it does, icon.
  const INLINE_BUTTONS=[['explain','설명','선택한 부분을 그 자리에서 AI가 설명합니다','bulb'],
   ['infographic','인포그래픽','선택한 부분의 요점을 한 장의 그림 카드로 정리합니다','infographic'],
   ['translate','번역','선택한 부분을 그 자리에서 번역합니다','translate'],
   ['dict','사전','단어는 뜻·발음·예문을, 구절은 숙어 뜻을 찾고, 문장은 바로 번역합니다','book'],
   ['ask','질문','선택한 부분에 대해 그 자리에서 직접 묻습니다','quiz']];
  const INLINE_W=420,INLINE_MAX_H=560,INLINE_MIN_H=260,INLINE_TEXT=8000,INLINE_TRANSLATE=6000,COMMENT_LIMIT=6000,ANNOTATION_TEXT=7500,ANNOTATION_COLOR='#ffd400';
  const SNIP_MIN=14,SNIP_SIDE=1600;
  const clip=(text,n)=>{const s=clean(text);return s.length>n?s.slice(0,n)+'…':s;};
  const viewHeight=session=>{try{return Number(session.doc.documentElement.clientHeight)||Number(session.doc.defaultView.innerHeight)||700;}catch(_){return 700;}};
  /* The saved work of this paper is read once, in the background. What writes to it waits for that read. */
  async function whenLoaded(session){for(let i=0;i<120&&!session.loaded&&!session.destroyed;i++)await sleepIn(session.doc.defaultView,25);}
  /* The question behind 설명: the reader's own (설정 → 번역·AI → 고른 부분 설명 지시문), else the standing one. */
  const explainQuestion=(general=false)=>clean(setting('aiExplainPrompt','')).slice(0,1000)||(general?t(EXPLAIN_PLAIN):PC.quickPrompt('passage',t).question);
  // Of words that are not the paper's (일반 대화): nothing is asked about its claims.
  const EXPLAIN_PLAIN='선택한 부분을 쉽게 풀어 설명해 주세요.';
  /* What was selected, as plain data: nothing of the reader's own objects is kept past the popup. */
  function passageOf(annotation,text){
   const p=annotation.position,rects=list=>Array.from(list||[]).map(r=>Array.from(r).map(Number)).filter(r=>r.length>=4&&r.every(Number.isFinite));
   const position={pageIndex:Number(p.pageIndex),rects:rects(p.rects)};
   try{if(p.nextPageRects&&p.nextPageRects.length)position.nextPageRects=rects(p.nextPageRects);}catch(_){}
   const sortIndex=String(annotation.sortIndex||''),color=String(annotation.color||'');
   return {text:String(text).slice(0,INLINE_TEXT),page:position.pageIndex+1,position,sortIndex:/^\d{5}\|\d{6}\|\d{5}$/.test(sortIndex)?sortIndex:'',color:/^#[0-9a-f]{6}$/i.test(color)?color:''};
  }
  function buildInline(session){
   const doc=session.doc,card=session.inline={thread:[],kind:'explain',passage:null,image:null,busy:false,token:null,anchor:null,moved:false,sayTimer:null,line:''};
   const root_=el(doc,'section',{'class':'sc-ra-inline','data-sc-ra':'1',role:'dialog','aria-label':t('선택한 부분의 AI 답변'),hidden:true});
   card.root=root_;
   const head=card.head=el(doc,'header',{'class':'sc-ra-inline-head',title:t('끌어서 옮기고, 두 번 누르면 접거나 펼칩니다')},root_);
   card.title=el(doc,'strong',{'class':'sc-ra-inline-title'},head);
   card.where=el(doc,'span',{'class':'sc-ra-inline-where'},head);
   const tools=el(doc,'div',{'class':'sc-ra-actions'},head);
   card.stop=button(session,tools,{title:'중지',label:'중지',cls:'sc-ra-link',mark:'view',onClick:()=>stopInline(session)});card.stop.hidden=true;
   // Folded to its head for a moment, so what is under the card can be read.
   card.fold=button(session,tools,{title:'카드 접기',iconName:'up',cls:'sc-ra-icon sc-ra-inline-fold',mark:'view',onClick:()=>foldInline(session,!card.folded)});
   card.fold.setAttribute('aria-expanded','true');
   head.addEventListener('dblclick',event=>{if(event.target&&event.target.closest&&event.target.closest('button'))return;event.preventDefault&&event.preventDefault();foldInline(session,!card.folded);});
   button(session,tools,{title:'답변 카드 닫기',iconName:'close',cls:'sc-ra-icon',mark:'view',onClick:()=>closeInline(session)});
   card.quote=el(doc,'blockquote',{'class':'sc-ra-inline-quote',hidden:true},root_);
   card.shot=el(doc,'div',{'class':'sc-ra-inline-shot',hidden:true},root_);
   card.body=el(doc,'div',{'class':'sc-ra-inline-body',role:'log','aria-live':'polite'},root_);
   const line=el(doc,'div',{'class':'sc-ra-inline-line'},root_);
   card.note=el(doc,'p',{'class':'sc-ra-note sc-ra-inline-note'},line);
   card.keep=el(doc,'div',{'class':'sc-ra-inline-keep',hidden:true},line);
   const foot=el(doc,'div',{'class':'sc-ra-inline-foot'},root_);
   const composer=el(doc,'div',{'class':'sc-ra-composer'},foot);
   // An editable <div>, for the reason the panel's question box is one (see buildAsk): Zotero reads keys in a textarea as shortcuts.
   card.input=el(doc,'div',{'class':'sc-ra-input',contenteditable:'true',role:'textbox','aria-multiline':'true',spellcheck:'false','data-placeholder':t('이 부분에 대해 더 물어보세요'),'aria-label':t('이 부분에 대한 질문 입력')},composer);
   const plain=(event,data)=>{
    const text=data&&typeof data.getData==='function'?String(data.getData('text/plain')||''):'';
    event.preventDefault();if(!text)return;
    let done=false;try{done=!!doc.execCommand('insertText',false,text);}catch(_){}
    if(!done)card.input.appendChild(doc.createTextNode(text));
    syncInlineSend(session);
   };
   card.input.addEventListener('paste',event=>plain(event,event.clipboardData));
   card.input.addEventListener('drop',event=>plain(event,event.dataTransfer));
   card.composing=false;card.clearOnCommit=false;
   card.input.addEventListener('compositionstart',()=>{card.composing=true;card.clearOnCommit=false;});
   card.input.addEventListener('compositionend',()=>{card.composing=false;if(card.clearOnCommit){card.clearOnCommit=false;setInlineText(session,card.holds);}syncInlineSend(session);});
   card.input.addEventListener('blur',()=>{card.composing=false;card.clearOnCommit=false;});
   card.input.addEventListener('input',()=>syncInlineSend(session));
   card.send=button(session,composer,{title:'보내기',iconName:'send',cls:'sc-ra-send',mark:'ai',onClick:()=>sendInlineTyped(session)});
   card.input.addEventListener('keydown',event=>{
    if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing&&event.keyCode!==229){event.preventDefault();sendInlineTyped(session);}
   });
   wireInlineDrag(session,head);
   // The card's size is the reader's to set, from the grip at its corner.
   card.grip=el(doc,'div',{'class':'sc-ra-inline-grip',role:'separator','aria-label':t('답변 카드 크기 조절'),title:t('끌어서 카드 크기를 바꿉니다 (두 번 누르면 처음 크기)')},root_);
   card.grip.appendChild(icon(doc,'grip',14));
   wireInlineSize(session,card.grip);
   syncInlineSend(session);
   return root_;
  }
  const inlineText=session=>{const n=session.inline.input;const v=typeof n.innerText==='string'?n.innerText:n.textContent;return String(v||'');};
  const setInlineText=(session,text)=>{const card=session.inline;card.input.textContent=card.holds=text||'';syncInlineSend(session);};
  const syncInlineSend=session=>{const card=session.inline;if(card&&card.send)card.send.disabled=!clean(inlineText(session))||!!card.busy;};
  /* A line under the answer that goes away by itself: the panel's own status line is out of sight while the panel is shut. */
  function inlineSay(session,message){
   const card=session.inline;if(!card)return;
   const win=session.doc.defaultView;
   if(card.sayTimer){try{win.clearTimeout(card.sayTimer);}catch(_){}card.sayTimer=null;}
   if(!message){card.note.textContent=card.line||'';return;}
   card.note.textContent=message;
   card.sayTimer=win.setTimeout(()=>{card.sayTimer=null;card.note.textContent=card.line||'';},5000);
  }
  /* The line that stays under the answer (who answered, a notice, an error); a passing word gives way to it again. */
  function inlineLine(session,text,{plain=false}={}){
   const card=session.inline;if(!card)return;
   // A card whose place went with a reload keeps saying so, ahead of what else it says (the translator, an error).
   const gone=card.placeGone&&!plain?t(PLACE_GONE):'',said=text||'';
   card.line=gone&&said!==gone?[gone,said].filter(Boolean).join(' '):said;
   if(!card.sayTimer)card.note.textContent=card.line;
  }
  // Nothing said on the card yet but that its place went: who answered may still be said after it.
  const lineFree=card=>!card.line||(!!card.placeGone&&card.line===t(PLACE_GONE));
  /* Where the selected lines are on the reader's screen: their box on the page, through the page's live
     viewport, in the view the popup stands in (.primary-view, or .secondary-view in a split view). The answer card
     takes the popup's place beside them: `cx` is their middle across, which the popup was centred on, and `prefer` is
     'above' when Zotero had put the popup over them (a selection made upwards). null when the page is not laid out,
     when the lines are off the screen, or when they take more than half of it: Zotero's popup then stands beside them,
     and its box is the better place. */
  function selectionAnchor(session,position,node,pop){
   try{
    const rects=Array.from((position&&position.rects)||[]).map(r=>Array.from(r||[]).slice(0,4).map(Number)).filter(r=>r.length===4&&r.every(Number.isFinite));
    if(!rects.length||!Number.isInteger(position.pageIndex))return null;
    const box=[Math.min(...rects.map(r=>Math.min(r[0],r[2]))),Math.min(...rects.map(r=>Math.min(r[1],r[3]))),
     Math.max(...rects.map(r=>Math.max(r[0],r[2]))),Math.max(...rects.map(r=>Math.max(r[1],r[3])))];
    const which=node&&typeof node.closest==='function'&&node.closest('.secondary-view')?'secondary':'primary';
    const r=figureClientRect(session,{page:position.pageIndex,rect:box},which),full=viewHeight(session);
    if(!r||!(r.right>r.left)||!(r.bottom>r.top)||r.bottom<=TOP||r.top>=full||r.bottom-r.top>full/2)return null;
    const at={left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.right-r.left,height:r.bottom-r.top,cx:(r.left+r.right)/2};
    if(pop&&pop.bottom<=r.top+2)at.prefer='above';
    return at;
   }catch(error){log(error);return null;}
  }
  /* Beside what it is about and never over the panel or the rail: under the anchor when there is room, else above
     it, growing upwards. A card the reader has dragged stays where it was put. */
  function positionInline(session){
   const card=session.inline;if(!card||card.root.hidden)return;
   if(card.moved){holdInline(session);return;}
   const vw=docWidth(session)||1000,full=viewHeight(session);
   // Never under what stands at the reader's foot: the panel there, and a drawer of pinned figures.
   const vh=Math.max(TOP+INLINE_MIN_H+40,full-(Number(session.pinBottomPushed)||0));
   const minLeft=sidebarWidth(session)+(Number(session.figPushed)||0)+12,maxRight=vw-endWidth(session)-12;
   // The size the reader gave a card, else the card's own; always within the room there is.
   const want=inlineSize(),wantW=want?want.w:INLINE_W,maxH=want?Math.max(INLINE_MAX_H,want.h):INLINE_MAX_H;
   const width=Math.max(260,Math.min(wantW,maxRight-minLeft,vw-24));
   const a=card.anchor,style=card.root.style;
   style.height=want?Math.round(want.h)+'px':'';
   // A selection's card stands across the middle of the selected words, as the popup did (cx).
   let left=a?Number.isFinite(a.cx)?Math.round(a.cx-width/2):Number(a.left)||0:Math.round(minLeft+(maxRight-minLeft-width)/2);
   if(left+width>maxRight)left=maxRight-width;
   if(left<minLeft)left=Math.min(minLeft,Math.max(12,vw-width-12));
   style.width=Math.round(width)+'px';style.left=Math.round(left)+'px';
   if(!a){style.top=Math.round(Math.max(TOP+12,vh*0.16))+'px';style.bottom='';style.maxHeight=Math.round(Math.max(200,Math.min(maxH,vh-Math.max(TOP+12,vh*0.16)-12,want?vh:vh*0.66)))+'px';return;}
   const below=vh-a.bottom-20,above=a.top-TOP-20;
   /* A figure is often most of the screen's height: with no room under it or over it, the card goes beside it (the
      side with room), level with the figure's top, so the figure and its explanation are both in sight. */
   if(card.figure&&below<INLINE_MIN_H&&above<INLINE_MIN_H){
    const right=maxRight-a.right-12,leftRoom=a.left-12-minLeft,w=Math.max(260,Math.min(wantW,Math.max(right,leftRoom)));
    let x=right>=leftRoom?a.right+12:a.left-12-w;
    x=Math.max(minLeft,Math.min(maxRight-w,x));
    const top=Math.round(Math.max(TOP+12,Math.min(a.top,vh-Math.min(maxH,vh-TOP-24)-12)));
    style.width=Math.round(w)+'px';style.left=Math.round(x)+'px';style.top=top+'px';style.bottom='';
    style.maxHeight=Math.round(Math.max(200,Math.min(maxH,vh-top-12)))+'px';
    return;
   }
   /* The side the card fits on at its height (the size the reader gave it, else a card's least), the popup's own side
      first (prefer); fitting on neither, the side with more room. */
   const need=Math.max(INLINE_MIN_H,want?Math.round(want.h):0),room={below,above};
   const side=(a.prefer==='above'?['above','below']:['below','above']).find(x=>room[x]>=need)||(above>below?'above':'below');
   if(side==='below'){style.top=Math.round(a.bottom+8)+'px';style.bottom='';style.maxHeight=Math.round(Math.max(160,Math.min(maxH,below)))+'px';}
   else{style.top='';style.bottom=Math.round(full-a.top+8)+'px';style.maxHeight=Math.round(Math.max(160,Math.min(maxH,above)))+'px';}
  }
  /* A card held where the reader put it, or folded there, stays within the window as that gets smaller: its
     head is what it is dragged, opened and closed by. */
  function holdInline(session){
   const card=session.inline,style=card.root.style,left=parseFloat(style.left),top=parseFloat(style.top);
   const bar=card.folded?rectOf(card.root):null,w=bar&&bar.width||parseFloat(style.width)||INLINE_W,vw=docWidth(session)||1000,vh=viewHeight(session);
   if(Number.isFinite(left)){const x=Math.max(80-w,Math.min(vw-80,left));if(x!==left)style.left=Math.round(x)+'px';}
   if(Number.isFinite(top)){const y=Math.max(TOP,Math.min(vh-44,top));if(y!==top)style.top=Math.round(y)+'px';}
  }
  function paintFold(session,on){
   const card=session.inline,name=t(on?'카드 펼치기':'카드 접기');
   card.folded=!!on;if(on)card.root.setAttribute('data-folded','true');else card.root.removeAttribute('data-folded');
   card.fold.title=name;card.fold.setAttribute('aria-label',name);card.fold.setAttribute('aria-expanded',String(!on));
  }
  /* The card folded to a short bar (its head) and opened again. The bar stands where the head's buttons were,
     so a second press opens the card just where it was. A bar dragged aside keeps that place: the card opens from it,
     downwards or upwards as there is room, and goes back to it when it is folded again. An answer still coming goes on
     meanwhile, and what is typed in the card stays. */
  function foldInline(session,on){
   const card=session.inline;if(!card||card.root.hidden||!!on===!!card.folded)return;
   const doc=session.doc,root_=card.root,style=root_.style,was=rectOf(root_);
   try{card.endDrag&&card.endDrag();card.endSize&&card.endSize();}catch(error){log(error);}
   // The keys go on from the bar when they were in what goes out of sight.
   let inside=false;try{const active=doc.activeElement;inside=!!active&&root_.contains(active)&&!card.head.contains(active);}catch(_){}
   const open={moved:card.moved,left:style.left,top:style.top,bottom:style.bottom};
   paintFold(session,on);
   if(on){
    const bar=rectOf(root_),at=card.barAt||(was&&bar?{left:was.right-bar.width,top:was.top}:null);
    if(at){card.moved=true;style.bottom='';style.left=Math.round(at.left)+'px';style.top=Math.round(at.top)+'px';holdInline(session);}
    card.openAt={...open,bar:style.left+' '+style.top};
    if(inside)try{card.fold.focus({preventScroll:true});}catch(_){}
    return;
   }
   const back=card.openAt;card.openAt=null;
   if(back&&back.bar===open.left+' '+open.top){
    card.moved=back.moved;style.left=back.left;style.top=back.top;style.bottom=back.bottom;
    positionInline(session);return;
   }
   // The bar was dragged: the card opens from it, its buttons where the bar's are when there is room for that.
   if(!was)return;
   card.barAt={left:was.left,top:was.top};card.moved=true;
   const vw=docWidth(session)||1000,vh=viewHeight(session),want=inlineSize(),tall=Math.min(want?want.h:INLINE_MAX_H,vh-TOP-24);
   style.maxHeight=Math.round(tall)+'px';
   // Its own size, not the box it is drawn in: opening plays the card's small entrance, which draws it a little smaller.
   const width=Number(root_.offsetWidth)||parseFloat(style.width)||INLINE_W,need=Math.min(tall,Math.max(INLINE_MIN_H,Number(root_.offsetHeight)||0));
   const below=vh-12-was.top,foot=Math.max(12,vh-was.bottom);
   style.left=Math.round(Math.max(12,Math.min(vw-12-width,was.right-width)))+'px';
   if(below>=need){style.bottom='';style.top=Math.round(was.top)+'px';style.maxHeight=Math.round(Math.min(tall,below))+'px';}
   else{style.top='';style.bottom=Math.round(foot)+'px';style.maxHeight=Math.round(Math.min(tall,vh-foot-TOP-12))+'px';}
  }
  /* The card made larger or smaller from the grip at its corner, its top-left corner held where it is. The
     size is kept (uiState().inlineSize) for the cards after it, within the room the reader has; a double press on
     the grip goes back to the card's own size. A card that was sized stays where it is, as a dragged one does. */
  const INLINE_SIZE_MIN_W=300,INLINE_SIZE_MIN_H=200;
  const inlineSize=()=>{const z=uiState().inlineSize;return z&&Number(z.w)>=INLINE_SIZE_MIN_W&&Number(z.h)>=INLINE_SIZE_MIN_H?{w:Math.round(Number(z.w)),h:Math.round(Number(z.h))}:null;};
  function wireInlineSize(session,grip){
   const card=session.inline,root_=card.root;let size=null;
   grip.addEventListener('pointerdown',event=>{
    if(event.button!==undefined&&event.button!==0)return;
    const r=rectOf(root_);if(!r)return;
    size={x:Number(event.clientX)||0,y:Number(event.clientY)||0,w:r.width,h:r.height,left:r.left,top:r.top,pointer:event.pointerId,now:null};
    // Held by its top from now on: a card that grew upwards from the selection keeps its top where it is.
    card.moved=true;root_.style.bottom='';root_.style.left=Math.round(r.left)+'px';root_.style.top=Math.round(r.top)+'px';
    root_.setAttribute('data-sizing','true');
    try{grip.setPointerCapture(event.pointerId);}catch(_){}
    event.preventDefault&&event.preventDefault();event.stopPropagation&&event.stopPropagation();
   });
   grip.addEventListener('pointermove',event=>{
    if(!size)return;
    const vw=docWidth(session)||1000,vh=viewHeight(session);
    const w=Math.round(Math.max(INLINE_SIZE_MIN_W,Math.min(vw-12-size.left,size.w+(Number(event.clientX)-size.x))));
    const h=Math.round(Math.max(INLINE_SIZE_MIN_H,Math.min(vh-12-size.top,size.h+(Number(event.clientY)-size.y))));
    root_.style.width=w+'px';root_.style.height=h+'px';root_.style.maxHeight=h+'px';
    size.now={w,h};
   });
   const end=()=>{
    if(!size)return;const id=size.pointer,now=size.now;size=null;root_.removeAttribute('data-sizing');
    try{if(id!==undefined&&grip.hasPointerCapture&&grip.hasPointerCapture(id))grip.releasePointerCapture(id);}catch(_){}
    if(now){uiState().inlineSize={w:now.w,h:now.h};persistUI();}
   };
   for(const name of ['pointerup','pointercancel','lostpointercapture'])grip.addEventListener(name,end);
   grip.addEventListener('dblclick',event=>{
    event.preventDefault&&event.preventDefault();
    if(uiState().inlineSize){delete uiState().inlineSize;persistUI();}
    root_.style.height='';root_.style.maxHeight='';card.moved=false;positionInline(session);
   });
   card.endSize=end;
  }
  function wireInlineDrag(session,handle){
   const card=session.inline,root_=card.root;let drag=null;
   handle.addEventListener('pointerdown',event=>{
    if(event.button!==undefined&&event.button!==0)return;
    if(event.target&&event.target.closest&&event.target.closest('button'))return;
    const r=rectOf(root_);if(!r)return;
    drag={dx:event.clientX-r.left,dy:event.clientY-r.top,pointer:event.pointerId,w:r.width};
    card.moved=true;root_.style.bottom='';root_.style.left=Math.round(r.left)+'px';root_.style.top=Math.round(r.top)+'px';
    root_.setAttribute('data-dragging','true');
    try{handle.setPointerCapture(event.pointerId);}catch(_){}
    event.preventDefault&&event.preventDefault();
   });
   handle.addEventListener('pointermove',event=>{
    if(!drag)return;
    const vw=docWidth(session)||1000,vh=viewHeight(session);
    // The head stays in reach: never above the reader's toolbar, never dragged out of the window.
    root_.style.left=Math.round(Math.max(80-drag.w,Math.min(vw-80,event.clientX-drag.dx)))+'px';
    root_.style.top=Math.round(Math.max(TOP,Math.min(vh-44,event.clientY-drag.dy)))+'px';
   });
   const end=()=>{
    if(!drag)return;const id=drag.pointer;drag=null;root_.removeAttribute('data-dragging');
    try{if(id!==undefined&&handle.hasPointerCapture&&handle.hasPointerCapture(id))handle.releasePointerCapture(id);}catch(_){}
   };
   for(const name of ['pointerup','pointercancel','lostpointercapture'])handle.addEventListener(name,end);
   card.endDrag=end;
  }
  /* A press on the paper puts the answer card away, as a press beside a popover does. The card is in the
     reader's own document, so a press on the paper is never on it. It stays while its box holds words the reader typed
     and while an answer is still coming (닫기 and Esc close it then): neither is lost to a press meant for the page.
     Folded, it was put aside to work on the page, and stays. */
  function paperDown(session,event){
   if(texts)texts.close(session,{drop:true});
   const card=session.inline;
   if(!card||!card.root||card.root.hidden||card.busy||card.folded)return;
   if(event&&event.button!==undefined&&event.button!==0)return;
   if(card.root.getAttribute('data-dragging')==='true'||card.root.getAttribute('data-sizing')==='true')return;
   if(clean(inlineText(session)))return;
   closeInline(session);
  }
  function stopInline(session){
   const card=session.inline;if(!card)return;
   try{card.token&&card.token.cancel();}catch(_){}
  }
  function closeInline(session){
   const card=session.inline;if(!card)return;
   // A comment waiting for whether its place holds goes on without the card, with the words its box holds as it closes.
   const wait=card.commentWait;if(wait&&wait.id===card.openId&&wait.words===null)wait.words=inlineText(session);
   stopInline(session);
   try{card.endDrag&&card.endDrag();}catch(_){}
   try{card.endSize&&card.endSize();}catch(_){}
   if(card.sayTimer){try{session.doc.defaultView.clearTimeout(card.sayTimer);}catch(_){}card.sayTimer=null;}
   if(card.closeTimer){try{session.doc.defaultView.clearTimeout(card.closeTimer);}catch(_){}card.closeTimer=null;}
   if(card.folded)paintFold(session,false);
   card.barAt=null;card.openAt=null;
   card.root.hidden=true;card.root.removeAttribute('data-tabstop');card.root.removeAttribute('data-figure');
   card.thread=[];card.passage=null;card.image=null;card.figure=null;card.anchor=null;card.busy=false;card.token=null;card.line='';card.note.textContent='';card.recordId=null;card.recordAt=0;card.placeGone=false;card.general=false;
   // Each opening is its own: a save still under way when the card is closed or opened again lets the card be.
   card.openId=(card.openId||0)+1;
   try{card.shot.replaceChildren();card.body.replaceChildren();}catch(_){}
   // The figure the card was about is no longer held outlined on the page.
   try{if(figureHover)figureHover.unmark(session);}catch(error){log(error);}
  }
  /* kind: explain | translate | ask (a selection: `passage`) or region (a drawn box: `image`). `notice` opens the
     card with one line and asks nothing — why a region could not be read. comment: the reader's own words on the
     selection, saved as an annotation, with no AI in it. `resume` is an answer kept on the 설명 tab, opened again
     with its thread so the next question goes on from it (a kept region has its place but no longer its picture).
     general: words of the general conversation (일반 대화); nothing of the paper is sent with them, nor is the answer
     kept among the paper's. */
  function openInline(session,{kind,passage=null,image=null,figure=null,anchor=null,notice='',resume=null,placeGone=false,general=false}){
   const card=session.inline;if(!card||session.destroyed)return;
   // A comment its place refused (pages taken out) keeps its words for the next 주석 달기 on the file as it is now: the
   // words of the card still open, or of one closed while its comment waited (saveInlineComment).
   const carry=kind==='comment'&&!resume?(!card.root.hidden&&card.kind==='comment'&&card.placeGone?inlineText(session):card.carry||''):'';
   if(kind==='comment'&&!resume)card.carry='';
   closeInline(session);
   if(resume){
    kind=resume.kind;
    if(kind==='region'||kind==='figure'){passage=null;image={page:resume.page,position:resume.position||null,top:Number(resume.top)||0};figure=kind==='figure'?{kind:resume.figureKind||'figure',label:String(resume.label||'')}:null;}
    else{image=null;passage={text:String(resume.text||''),page:resume.page,position:resume.position||null,sortIndex:String(resume.sortIndex||''),color:String(resume.color||'')};if(resume.from)passage.from=String(resume.from);}
   }
   card.kind=INLINE_KINDS[kind]?kind:'explain';card.passage=passage;card.image=image;card.anchor=anchor||null;card.moved=false;card.general=!!general;
   // From a popup made before a reload: the words are kept, their place on the file before is not (dropInlinePlace).
   if(placeGone){
    if(card.passage&&(card.passage.position||card.passage.page))card.passage=Object.assign({},card.passage,{position:null,page:null});
    if(card.image&&(card.image.position||card.image.page))card.image=Object.assign({},card.image,{position:null,page:null});
    card.placeGone=true;
   }
   card.figure=card.kind==='figure'&&figure?figure:null;
   if(card.figure)card.root.setAttribute('data-figure',card.figure.kind||'figure');
   if(resume){card.recordId=String(resume.id||'')||null;card.recordAt=Number(resume.at)||0;card.thread=(resume.thread||[]).map(m=>({...m}));}
   const comment=card.kind==='comment';
   // What the round button does is what it says: 주석 writes an annotation, everything else asks the AI.
   if(comment){card.send.removeAttribute('data-opens');card.send.setAttribute('data-writes','library');}else{card.send.removeAttribute('data-writes');card.send.setAttribute('data-opens','ai');}
   card.send.title=t(comment?'주석 저장':'보내기');card.send.setAttribute('aria-label',t(comment?'주석 저장':'보내기'));
   card.title.textContent=t(card.figure?FIGURE_TITLE[card.figure.kind]||'그림 설명':INLINE_KINDS[card.kind]);
   const page=(card.passage&&card.passage.page)||(card.image&&card.image.page)||0;
   card.where.textContent=[card.figure&&card.figure.label||'',page?T('{0}쪽',page):''].filter(Boolean).join(' · ');
   card.quote.hidden=!(passage&&passage.text);card.quote.textContent=passage&&passage.text?clip(passage.text,320):'';
   // A figure's card always has room for its picture: the figure as drawn on screen, or a line until the sharper one comes.
   card.shot.hidden=!(image&&image.canvas)&&!(card.figure&&!resume);
   if(image&&image.canvas){try{image.canvas.setAttribute('class','sc-ra-inline-canvas');image.canvas.setAttribute('role','img');image.canvas.setAttribute('aria-label',card.figure&&card.figure.label||t('고른 영역'));}catch(_){}card.shot.appendChild(image.canvas);}
   else if(card.figure&&!resume)el(session.doc,'p',{'class':'sc-ra-inline-wait',text:t('그림을 읽는 중…')},card.shot);
   inlineLine(session,notice||'');setInlineText(session,carry);
   card.input.setAttribute('data-placeholder',t(comment?'이 부분에 남길 메모를 쓰세요':card.kind==='ask'?'이 부분에 대해 물어보세요':'이 부분에 대해 더 물어보세요'));
   card.input.setAttribute('aria-label',t(comment?'주석 입력':'이 부분에 대한 질문 입력'));
   card.root.hidden=false;card.root.setAttribute('data-tabstop','1');
   positionInline(session);renderInline(session);
   if(notice)return;
   if(comment){if(!card.placeGone)inlineLine(session,t('Enter로 저장합니다. 고른 글에 하이라이트가 생기고 이 메모가 붙습니다.'));try{card.input.focus();}catch(_){}return;}
   if(resume){try{card.input.focus();}catch(_){}return;}
   if(card.kind==='translate')return translateInline(session);
   if(card.kind==='dict')return lookupInline(session);
   if(card.kind==='infographic')return infographicInline(session);
   if(card.kind==='ask'){try{card.input.focus();}catch(_){}return;}
   if(card.kind==='region')return image&&image.url?askInline(session,PC.quickPrompt('region',t).question,{auto:true}):undefined;
   if(card.kind==='figure')return card.figure&&card.figure.rect?askFigure(session,card.figure):undefined;
   return askInline(session,explainQuestion(card.general),{auto:true});
  }
  // A page named in the card's answer is a page of the paper, unless the answer is about something else.
  const pagesOfCard=session=>session.inline.general?{}:{pages:pageCount(session.reader),onPage:page=>goToPage(session,page)};
  const canAnnotate=card=>!!((card.passage&&card.passage.position)||(card.image&&card.image.position));
  const PLACE_GONE='파일이 다시 열려 이 카드는 PDF의 그 자리에 주석으로 저장할 수 없습니다.';
  // A save waiting to learn whether a reload took pages out (placesSettled).
  const WAIT_OPEN='파일이 다시 열리는 중입니다. 열리면 저장합니다…';
  // What a card closed while its save waited is told in the panel, when the place turns out gone.
  const CLOSED_COMMENT_GONE='파일이 다시 열려 카드에서 저장하려던 메모를 PDF의 그 자리에 주석으로 저장하지 못했습니다. 다음 주석 달기에 옮겨 둡니다.';
  const CLOSED_ANSWER_GONE='파일이 다시 열려 카드에서 저장하려던 답변을 PDF의 그 자리에 주석으로 저장하지 못했습니다.';
  /* Pages taken out (dropPlaces): the place the open card is about was on the file before, where an annotation saved
     now would land on another page, and its page number is another page's. What the card holds stays (an answer, or a
     comment being written); 주석으로 저장 goes, and the card says why, ahead of what its line said (an error, the
     translator, a part translated); a comment's own save says it again (saveInlineComment). A comment saved a moment
     ago was saved where it belonged: its card closes by itself as it was going to. */
  function dropInlinePlace(session){
   const card=session.inline;if(!card||card.root.hidden||!canAnnotate(card))return;
   if(card.passage&&card.passage.position)card.passage=Object.assign({},card.passage,{position:null,page:null});
   if(card.image&&card.image.position)card.image=Object.assign({},card.image,{position:null,page:null});
   card.placeGone=true;
   card.where.textContent=card.figure&&card.figure.label||'';
   if(!card.closeTimer)inlineLine(session,card.kind==='comment'?'':card.line);
   renderInline(session);
  }
  /* What a button of the card does, with its failure said in the card: the panel's status line, where button()
     reports one, is out of sight while the panel is shut. */
  const inCard=(session,work)=>async()=>{try{await work();}catch(error){log(error);if(!session.destroyed)inlineSay(session,describe(error));}};
  function renderInline(session){const card=session.inline;if(card)keepSelected(session,card.body,()=>drawInline(session));}
  function drawInline(session){
   const card=session.inline,doc=session.doc,body=card.body;
   let kept=0;try{kept=Number(body.scrollTop)||0;}catch(_){}
   body.replaceChildren();
   const thread=card.thread;let newest=-1;thread.forEach((m,i)=>{if(m.role==='assistant')newest=i;});
   thread.forEach((m,index)=>{
    // The standing question behind 설명 is not shown as if the reader had typed it.
    if(m.role==='user'&&m.auto)return;
    const mine=m.role==='user';
    const bubble=el(doc,'article',{'class':'sc-ra-inline-msg '+(mine?'sc-ra-inline-user':'sc-ra-inline-answer')},body);
    const text=el(doc,'div',{'class':'sc-ra-md'},bubble);
    if(mine)text.textContent=m.content;
    else if(m.kind==='translation')text.textContent=m.content||(m.streaming?t('번역하는 중…'):'');
    else if(m.kind==='dictionary'&&m.entry)renderEntry(session,text,m.entry);
    else if(m.kind==='dictionary'&&m.streaming)text.textContent=t('사전에서 찾는 중…');
    else if(graphicOf(m))IG.render(doc,text,graphicOf(m),{t,drawing:!!m.drawing});
    else if(m.kind==='infographic'&&m.streaming)text.textContent=t('인포그래픽을 만드는 중…');
    else renderMarkdown(doc,text,(m.streaming?PC.splitFollowUps(m.content).body:m.content)||(m.streaming?t('답을 쓰는 중…'):''),pagesOfCard(session));
    if(m.error)el(doc,'p',{'class':'sc-ra-error',text:m.error},bubble);
    else if(!mine&&m.incomplete&&!m.streaming)el(doc,'p',{'class':'sc-ra-error',text:t('답변이 중간에 끊겼습니다. 다시 물어보세요.')},bubble);
    if(!mine&&!m.streaming&&stoodIn(m))el(doc,'p',{'class':'sc-ra-msg-by',text:t(FALLBACK_NOTE)},bubble);
    if(mine||m.streaming||!m.content||index!==newest)return;
    if(Array.isArray(m.followUps)&&m.followUps.length){
     const next=el(doc,'div',{'class':'sc-ra-chips sc-ra-followups','aria-label':t('이어서 물어보기')},bubble);
     for(const q of m.followUps)button(session,next,{label:q,cls:'sc-ra-chip',mark:'ai',onClick:()=>askInline(session,q)});
    }
    const actions=el(doc,'div',{'class':'sc-ra-actions sc-ra-msg-actions'},bubble);
    const graphic=graphicOf(m);
    // The diagram's own actions when it has one; 다시 그리기 (그림 그리기 for a card without one) asks for it again.
    if(graphic&&graphic.svg){
     button(session,actions,{title:'이미지 복사',iconName:'figure',cls:'sc-ra-icon',mark:'view',onClick:inCard(session,async()=>{inlineSay(session,t(await copyGraphic(session,graphic,card.passage)?'이미지를 복사했습니다.':'이미지를 복사하지 못했습니다.'));})});
     button(session,actions,{title:'크게 보기',iconName:'expand2',cls:'sc-ra-icon',mark:'view',onClick:()=>openGraphicView(session,graphic,card.passage)});
    }
    if(graphic)button(session,actions,{title:graphic.svg?'다시 그리기':'그림 그리기',iconName:'refresh',cls:'sc-ra-icon',mark:'ai',disabled:!!card.busy,onClick:inCard(session,()=>redrawGraphic(session,m))});
    button(session,actions,{title:'답변 복사',iconName:'copy',cls:'sc-ra-icon',mark:'view',onClick:inCard(session,async()=>{inlineSay(session,await copyText(session,m.content)?t('복사했습니다.'):t('복사하지 못했습니다.'));})});
    if(canAnnotate(card))button(session,actions,{title:m.annotated?'주석으로 저장했습니다':'주석으로 저장 (PDF의 그 자리에 답변을 붙입니다)',iconName:'highlight',cls:'sc-ra-icon',mark:'library',disabled:!!m.annotated||!!m.saving,onClick:inCard(session,()=>inlineToAnnotation(session,m))});
    button(session,actions,{title:'하위 노트로 저장',iconName:'noteAdd',cls:'sc-ra-icon',mark:'note',onClick:inCard(session,()=>inlineToNote(session,m))});
    if(m.kind!=='translation')button(session,actions,{title:'패널의 대화로 보내기',iconName:'message',cls:'sc-ra-icon',mark:'cache',onClick:inCard(session,()=>inlineToChat(session))});
   });
   card.stop.hidden=!card.busy;syncInlineSend(session);drawKeep(session);
   // Reached with Tab and the arrow keys the way the reader's own popups are (see tabstops).
   try{for(const n of card.root.querySelectorAll(ITEMS))n.setAttribute('tabindex','-1');}catch(_){}
   try{body.scrollTop=kept;}catch(_){}
  }
  /* What an infographic is made for is to be kept, so the press that keeps it has its words on it and stands
     over the question box: in sight however long the infographic is, and whatever was asked after it. */
  function drawKeep(session){
   const card=session.inline,m=canAnnotate(card)?card.thread.find(x=>!x.streaming&&graphicOf(x)):null;
   const kept=!!m&&!!m.annotated&&!!m.noted,state=!m?'':kept?'kept':m.keeping?'keeping':m.saving?'saving':'ready';
   // Left alone while nothing of it changed: a coming answer draws the card many times a second, and a press on a
   // button that is made anew under it is lost.
   if(card.keepOf===m&&card.keepState===state)return;
   card.keepOf=m;card.keepState=state;
   card.keep.hidden=!m;card.keep.replaceChildren();if(!m)return;
   button(session,card.keep,{label:kept?'하이라이트·메모로 저장함':m.keeping?'저장하는 중…':'하이라이트·메모로 저장',title:kept?'하이라이트·메모로 저장함':'PDF의 그 자리에 하이라이트와 메모로 남기고, 그림은 하위 노트에 담습니다',
    iconName:kept?'check':'highlight',cls:'sc-ra-primary',mark:'library',disabled:kept||!!m.keeping||!!m.saving,onClick:inCard(session,()=>keepGraphic(session,m))});
  }
  function renderInlineStreaming(session,answer){
   const card=session.inline,boxes=card.body.querySelectorAll('.sc-ra-inline-answer > .sc-ra-md'),box=boxes[boxes.length-1];
   if(!box||!answer.streaming||answer.kind||card.thread[card.thread.length-1]!==answer||!clean(answer.content)){renderInline(session);return;}
   if(texts&&texts.holding(session,box))return;
   keepSelected(session,box,()=>keepingPlace(card.body,()=>{
    renderMarkdown(session.doc,box,PC.splitFollowUps(answer.content).body||t('답을 쓰는 중…'),pagesOfCard(session));
    for(const n of box.querySelectorAll(ITEMS))n.setAttribute('tabindex','-1');
   }));
  }
  const clearInlineInput=session=>{const card=session.inline;setInlineText(session,'');if(card.composing)card.clearOnCommit=true;};
  function sendInlineTyped(session){
   const card=session.inline;if(!card||card.busy)return;
   const q=clean(inlineText(session));if(!q)return;
   if(card.kind==='comment')return saveInlineComment(session);
   clearInlineInput(session);
   return askInline(session,q);
  }
  /* 주석: the reader's own words on what was selected, saved as a highlight that carries them (reader-study.js). The
     card says so and goes away by itself; a failure stays in the card with the words still in the box. */
  async function saveInlineComment(session){
   const card=session.inline;if(!card||card.busy||!study)return;
   const text=String(inlineText(session)||'').trim();if(!text)return;
   // A reload the once-a-second look has not seen yet is seen now: a comment is never saved where the page used to be.
   try{noteView(session);}catch(error){log(error);}
   if(session.destroyed||card.root.hidden)return;
   // A card whose place went with a reload is refused at once: no wait brings the place back.
   if(card.placeGone){inlineLine(session,t(PLACE_GONE));return;}
   const opened=card.openId,same=()=>!session.destroyed&&card.openId===opened;
   // The place is the card's at the press. Closed or opened again on other words while the comment waits, the card lets
   // it go on to that place (closeInline).
   const passage=card.passage,goneAt=session.placesGone||0;
   card.busy=true;syncInlineSend(session);
   // Back to typing: the Stop link a render showed while it was busy goes with the busy state.
   const idle=()=>{card.busy=false;if(card.stop)card.stop.hidden=true;syncInlineSend(session);};
   let words=text;
   // Whether a reload took pages out is known once the new file is open: until then the comment waits, and says so.
   // What is typed meanwhile belongs to it: the words are read again when it is saved.
   if(session.placesPending){
    const wait=card.commentWait={id:opened,words:null};
    inlineLine(session,t(WAIT_OPEN));
    const known=await placesSettled(session);
    if(card.commentWait===wait)card.commentWait=null;
    if(session.destroyed)return;
    if(!same()){
     // The card went meanwhile: the words its box held as it closed are saved, and only what goes wrong is said.
     words=String(wait.words===null?text:wait.words).trim();if(!words)return;
     // Its place went with pages taken out, or is still not known: the words wait for the next 주석 달기.
     if(!known||(session.placesGone||0)!==goneAt){card.carry=words;sayVisibly(session,t(CLOSED_COMMENT_GONE),true);return;}
     try{await study.saveComment(session,passage,words);}catch(error){log(error);card.carry=words;sayVisibly(session,describe(error),true);}
     return;
    }
    if(!known){idle();inlineLine(session,t(PLACE_GONE));return;}
    words=String(inlineText(session)||'').trim();
    if(!words){idle();inlineLine(session,'');return;}
   }
   if(card.placeGone){idle();inlineLine(session,t(PLACE_GONE));return;}
   try{
    await study.saveComment(session,passage,words);
    if(!same())return;
    card.busy=false;clearInlineInput(session);
    // Said as it is: the place it went to was the file's at the press, even when Zotero reloaded the file since.
    inlineLine(session,t('주석으로 저장했습니다. PDF의 그 자리에 표시됩니다.'),{plain:true});
    card.closeTimer=session.doc.defaultView.setTimeout(()=>{card.closeTimer=null;if(same())closeInline(session);},1600);
   }catch(error){
    log(error);if(!same())return;
    idle();inlineLine(session,describe(error));
   }
  }
  /* Every answer the card gives is kept with the paper and listed on the 설명 tab (reader-study.js): the thread as it
     stands, under one record per card. Written once the paper's saved work has been read, never over it. */
  function keepInline(session,thread){
   const card=session.inline;if(!study||!card||session.probing||card.general)return;
   whenLoaded(session).then(()=>{if(!session.destroyed&&session.loaded&&session.inline===card&&card.thread===thread)study.keepExplanation(session,card);}).catch(log);
  }
  /* Who answered, for the line under the card: the account or the model, and the reasoning level when one is set. */
  const answerLine=m=>[byLabel(m.by)||m.model||'',localLine()].filter(Boolean).join(' · ');
  async function askInline(session,question,{auto=false}={}){
   const card=session.inline;if(!card||card.busy||card.root.hidden)return;
   const q=clean(question);if(!q)return;
   const thread=card.thread,history=saidBefore(thread.filter(m=>m.kind!=='translation'));
   const user={role:'user',content:q.slice(0,CHAT_LIMIT),at:Date.now(),auto:auto||undefined},answer={role:'assistant',content:'',streaming:true,at:Date.now()};
   const token=card.token=TR.token();
   thread.push(user,answer);card.busy=true;inlineLine(session,'');inlineSay(session,'');renderInline(session);
   let timer=null;const refresh=()=>{timer=null;if(!session.destroyed&&card.thread===thread&&!card.root.hidden)renderInlineStreaming(session,answer);};
   try{
    if(!runtime.assist?.available?.())throw Object.assign(new Error(noAIText()),{own:true});
    const passage=card.passage&&card.passage.text?{text:card.passage.text,page:card.passage.page,from:card.passage.from}:null,image=card.image&&card.image.url?card.image:null;
    const language=()=>{const frozen=aiSettings();answer.model=frozen.model;return frozen.language;};
    // A drawn region is about that page: its caption and the text beside it are what the model reads with the picture.
    const {messages,picked,notice=''}=card.general?PC.generalMessages({question:q,history,language:language(),passage})
     :await paperQuestion(session,q,{history,language,token,forcePage:!!card.image,intent:image&&!history.length?{parts:['caption']}:null,passage,at:(passage&&passage.page)||(card.image&&card.image.page)||0});
    if(!card.general)answer.picked=picked.map(c=>c.id);
    // The picture rides on the question, every time: the turns before it go back as words only.
    if(image){const last=messages[messages.length-1];messages[messages.length-1]={role:'user',content:[{type:'image_url',image_url:{url:image.url}},{type:'text',text:String(last.content)}]};}
    inlineLine(session,[notice,bridgeNotice()].filter(Boolean).join(' '));
    if(session.destroyed||token.cancelled)throw cancelledError();
    const text=await runtime.assist.chat(messages,{signal:token,onFinish:f=>{if(f&&f.incomplete)answer.incomplete=f.incomplete;},onDelta:(piece,all)=>{answer.content=all;if(timer===null&&!session.destroyed&&session.doc.defaultView)timer=session.doc.defaultView.setTimeout(refresh,90);}});
    const split=PC.splitFollowUps(text);answer.content=split.body||text;if(split.followUps.length)answer.followUps=split.followUps;
    answer.by=answeredBy()||undefined;
   }catch(error){answer.error=describe(error);}
   answer.streaming=false;if(card.token===token){card.busy=false;card.token=null;}
   if(timer!==null){try{session.doc.defaultView.clearTimeout(timer);}catch(_){}}
   if(session.destroyed||card.thread!==thread)return;          // the card was closed or opened on something else meanwhile
   if(!answer.content&&answer.error){
    for(const m of [answer,user]){const i=thread.indexOf(m);if(i>=0)thread.splice(i,1);}
    inlineLine(session,answer.error);
    if(!auto&&!clean(inlineText(session)))setInlineText(session,q);
   }else if(answer.content&&!answer.error&&lineFree(card))inlineLine(session,answerLine(answer));
   if(answer.content&&!answer.error)keepInline(session,thread);
   renderInline(session);
  }
  /* 번역 goes through the translator the panel's 번역 tab uses (DeepL, Translate for Zotero, else the AI), with the
     same target language and the same cache: a passage translated here is not paid for again there. */
  async function translateInline(session){
   const card=session.inline;if(!card||card.busy||!card.passage||!card.passage.text)return;
   const thread=card.thread,answer={role:'assistant',kind:'translation',content:'',streaming:true,at:Date.now()};
   const token=card.token=TR.token();
   thread.push(answer);card.busy=true;renderInline(session);
   try{
    await untilCancelled(whenLoaded(session),token);
    if(session.destroyed||token.cancelled)throw cancelledError();
    const service=translator(session).service;
    const result=await service.translateOne({text:card.passage.text.slice(0,INLINE_TRANSLATE)},{provider:service.pickProvider(session.trProvider),target:card.passage.to||null,signal:token});
    answer.content=String(result&&result.text||'');answer.source=service.providerLabel(result.provider);
   }catch(error){answer.error=describe(error);}
   answer.streaming=false;if(card.token===token){card.busy=false;card.token=null;}
   if(session.destroyed||card.thread!==thread)return;
   if(!answer.content){const i=thread.indexOf(answer);if(i>=0)thread.splice(i,1);inlineLine(session,answer.error||t('번역이 비어 있습니다. 다시 해 보세요.'));}
   else{inlineLine(session,T('번역기: {0}',answer.source)+(card.passage.text.length>INLINE_TRANSLATE?' · '+t('긴 선택이라 앞부분만 번역했습니다'):''));keepInline(session,thread);}
   renderInline(session);
  }
  /* ---- the dictionary (dictionary.js) ----------------------------------------
     A word or a phrase selected and the dictionary's key pressed (D unless the settings say otherwise), or 사전 in
     the selection popup: the card beside the selection gives its entry, written by the reader's AI as a JSON object
     and drawn here, with buttons that read the word and each example aloud. A sentence is translated as 번역 does it. */
  // The sentences of the paper as the panel read it, each {text, page} with page counted from 0.
  function paperSentences(session){
   const out=[],s=session&&session.structured;if(!s||!Array.isArray(s.sections))return out;
   for(const sec of s.sections)for(const p of (sec&&sec.paragraphs)||[])for(const se of (p&&p.sentences)||[])if(se&&typeof se.text==='string')out.push({text:se.text,page:Number(se.page)});
   return out;
  }
  // The paper's own words, which tell a word broken at a line end from a compound (joinSelection); null before it is read.
  function paperWords(session){
   if(!DICT||!session||!session.structured)return null;
   if(session.wordsFrom!==session.structured){session.words=DICT.wordsOf(paperSentences(session).map(x=>x.text).join(' '));session.wordsFrom=session.structured;}
   return session.words;
  }
  function readSelection(reader,text){
   if(!DICT)return clean(text);
   try{return DICT.joinSelection(text,{words:paperWords(sessions.get(reader))});}catch(error){log(error);return clean(text);}
  }
  // The sentence of the paper the selection is in, on its page or one beside it: which sense the reader met.
  function contextOf(session,passage){
   if(!DICT||!passage||!passage.text)return '';
   // Words of an answer stand in a sentence of it.
   if(typeof passage.around==='string')return DICT.sentenceAround(passage.text,passage.around);
   const page=Number(passage.page)-1;
   for(const x of paperSentences(session)){
    if(page>=0&&Number.isFinite(x.page)&&Math.abs(x.page-page)>1)continue;
    const found=DICT.sentenceAround(passage.text,x.text);if(found)return found;
   }
   return '';
  }
  const dictKey=()=>{const v=setting('dictionaryKey',DICT?DICT.DEFAULT_KEY:'');return typeof v==='string'?v:'';};
  const dictKeyLabel=()=>{try{return DICT?DICT.keyLabel(dictKey(),{mac:isMacOS()}):'';}catch(_){return '';}};
  // A word or a phrase gets its entry; a sentence (or more) is translated.
  function openDictionary(session,passage,more={}){
   const kind=DICT&&passage?DICT.classify(passage.text):null;
   if(!kind)return;
   return openInline(session,{...more,kind:kind==='sentence'?'translate':'dict',passage});
  }
  async function lookupInline(session){
   const card=session.inline;if(!card||card.busy||!card.passage||!card.passage.text)return;
   const thread=card.thread,answer={role:'assistant',kind:'dictionary',content:'',entry:null,streaming:true,at:Date.now()};
   const token=card.token=TR.token();
   thread.push(answer);card.busy=true;renderInline(session);
   try{
    if(!runtime.assist?.available?.())throw Object.assign(new Error(noAIText()),{own:true});
    // The paper's sentences, when the panel has read them, say which sense is meant; a look-up does not wait for them.
    const frozen=aiSettings();answer.model=frozen.model;
    const text=card.passage.text,kind=DICT.classify(text)==='phrase'?'phrase':'word';
    inlineLine(session,bridgeNotice()||'');
    const raw=await runtime.assist.chat(DICT.messages({text,kind,context:contextOf(session,card.passage),language:frozen.language}),{signal:token});
    if(session.destroyed||token.cancelled)throw cancelledError();
    const entry=DICT.parseEntry(raw,{fallbackWord:text});
    if(!entry)throw Object.assign(new Error('사전 답을 읽지 못했습니다. 다시 해 보세요.'),{own:true});
    answer.entry=entry;answer.content=DICT.toMarkdown(entry,{t});answer.by=answeredBy()||undefined;
   }catch(error){answer.error=describe(error);}
   answer.streaming=false;if(card.token===token){card.busy=false;card.token=null;}
   if(session.destroyed||card.thread!==thread)return;
   if(!answer.content){const i=thread.indexOf(answer);if(i>=0)thread.splice(i,1);inlineLine(session,answer.error||t('사전 답을 읽지 못했습니다. 다시 해 보세요.'));}
   else{if(lineFree(card))inlineLine(session,answerLine(answer));keepInline(session,thread);}
   renderInline(session);
  }
  /* 인포그래픽: the passage's points as one card (infographic.js), in the card over the paper. A figure the
     passage does not contain is left out of it; the card is kept on the 설명 tab as its Markdown. */
  async function infographicInline(session){
   const card=session.inline;if(!card||card.busy||!card.passage||!card.passage.text)return;
   const thread=card.thread,answer={role:'assistant',kind:'infographic',content:'',graphic:null,streaming:true,at:Date.now()};
   const token=card.token=TR.token();
   thread.push(answer);card.busy=true;renderInline(session);
   try{
    if(!runtime.assist?.available?.())throw Object.assign(new Error(noAIText()),{own:true});
    const frozen=aiSettings();answer.model=frozen.model;
    const text=card.passage.text;
    let paperTitle='';try{const item=card.general?null:itemOf(session.reader);paperTitle=item&&typeof item.getField==='function'?String(item.getField('title')||''):'';}catch(_){}
    // A few words are read in their sentence; a passage of its own is read as it is.
    const context=text.length<200?contextOf(session,card.passage):'';
    inlineLine(session,bridgeNotice()||'');
    const raw=await runtime.assist.chat(IG.messages({text,page:card.passage.page||0,context,paperTitle,language:frozen.language}),{signal:token});
    if(session.destroyed||token.cancelled)throw cancelledError();
    const graphic=IG.parse(raw,{source:[text,context].join(' ')});
    if(!graphic)throw Object.assign(new Error('인포그래픽 답을 읽지 못했습니다. 다시 해 보세요.'),{own:true});
    // A diagram without its explanation is still kept: its name stands for the explanation.
    answer.graphic=graphic;answer.content=IG.toMarkdown(graphic,{t})||t('인포그래픽');answer.by=answeredBy()||undefined;
   }catch(error){answer.error=describe(error);}
   answer.streaming=false;if(card.token===token){card.busy=false;card.token=null;}
   if(session.destroyed||card.thread!==thread)return;
   if(!answer.content){const i=thread.indexOf(answer);if(i>=0)thread.splice(i,1);inlineLine(session,answer.error||t('인포그래픽 답을 읽지 못했습니다. 다시 해 보세요.'));}
   else{if(lineFree(card))inlineLine(session,answerLine(answer));keepInline(session,thread);}
   renderInline(session);
  }
  /* 다시 그리기: the diagram alone is asked for again, with what the explanation says; the explanation stays.
     The card says it is drawing meanwhile, and a picture that does not come leaves the one it had. */
  async function redrawGraphic(session,m){
   const card=session.inline;if(!card||card.busy||!m||!m.graphic||!card.passage||!card.passage.text)return;
   const thread=card.thread,token=card.token=TR.token();
   card.busy=true;m.drawing=true;renderInline(session);
   let failed='';
   try{
    if(!runtime.assist?.available?.())throw Object.assign(new Error(noAIText()),{own:true});
    const frozen=aiSettings(),text=card.passage.text;
    let paperTitle='';try{paperTitle=card.general?'':titleOf(session);}catch(_){paperTitle='';}
    const context=text.length<200?contextOf(session,card.passage):'';
    inlineLine(session,bridgeNotice()||'');
    const raw=await runtime.assist.chat(IG.messages({text,page:card.passage.page||0,context,paperTitle,language:frozen.language,picture:true,about:m.graphic}),{signal:token});
    if(session.destroyed||token.cancelled)throw cancelledError();
    const svg=IG.pictureOf(raw);
    if(!svg)throw Object.assign(new Error('그림을 그리지 못했습니다. 다시 해 보세요.'),{own:true});
    // A note made before this holds the picture there was: the new one can be kept as well.
    m.graphic={...m.graphic,svg};m.by=answeredBy()||m.by;m.noted=false;
   }catch(error){failed=describe(error);}
   m.drawing=false;if(card.token===token){card.busy=false;card.token=null;}
   if(session.destroyed||card.thread!==thread)return;
   if(failed)inlineLine(session,failed);else{inlineLine(session,t('그림을 다시 그렸습니다.'));keepInline(session,thread);}
   renderInline(session);
  }
  // An infographic answer's card, read again from what was kept (a kept card is checked as a new answer is).
  // Read once for each card: the diagram is made again from its text, and a streaming answer draws the card often.
  const graphics=new WeakMap();
  const graphicOf=m=>{
   const g=m&&m.kind==='infographic'&&m.graphic&&typeof m.graphic==='object'?m.graphic:null;if(!g)return null;
   if(!graphics.has(g))graphics.set(g,IG.normalize(g));
   return graphics.get(g);
  };
  const titleOf=session=>{try{return fieldOf(itemOf(session.reader),'title');}catch(_){return '';}};
  /* 이미지 복사: the diagram drawn again wide on white, with what it is, its page and the paper's
     title under it, as a picture on the clipboard. */
  async function copyGraphic(session,graphic,passage){
   const url=await IG.toPNG(session.doc,graphic,{t,page:passage&&passage.page||0,source:titleOf(session)});
   return !!url&&putImage(url);
  }
  /* 크게 보기: the infographic drawn again as wide as the reader allows (900 at most) over the paper, the
     diagram and its explanation, with 이미지 복사 and 닫기. Esc, 닫기 or a press beside it closes it, and the
     focus goes back where it was. */
  function openGraphicView(session,graphic,passage){
   if(!graphic||session.destroyed)return;
   closeGraphicView(session);
   const doc=session.doc,win=doc.defaultView,page=passage&&passage.page||0;
   const back=el(doc,'div',{'class':'sc-ig-view','data-sc-ra':'1',role:'dialog','aria-modal':'true','aria-label':t('인포그래픽'),tabindex:'-1'});
   const panel=el(doc,'div',{'class':'sc-ig-view-panel'},back);
   const head=el(doc,'div',{'class':'sc-ig-view-head'},panel);
   el(doc,'strong',{'class':'sc-ig-view-title',text:[t('인포그래픽'),page?t('{0}쪽').replace('{0}',String(page)):''].filter(Boolean).join(' · ')},head);
   const note=el(doc,'span',{'class':'sc-ig-view-note',role:'status'},head);
   button(session,head,{title:'이미지 복사',iconName:'figure',cls:'sc-ra-icon',mark:'view',onClick:async()=>{note.textContent=t(await copyGraphic(session,graphic,passage)?'이미지를 복사했습니다.':'이미지를 복사하지 못했습니다.');}});
   const close=button(session,head,{title:'닫기',iconName:'close',cls:'sc-ra-icon',mark:'view',onClick:()=>closeGraphicView(session)});
   const stage=el(doc,'div',{'class':'sc-ig-view-stage'},panel);
   const width=Math.max(320,Math.min(900,(Number(win&&win.innerWidth)||1000)-96));
   const host=el(doc,'div',{'class':'sc-ig-view-picture'},stage);
   try{host.style.width=width+'px';}catch(_){}
   IG.render(doc,host,graphic,{t});
   back.addEventListener('click',event=>{if(event.target===back)closeGraphicView(session);});
   try{session.igReturn=doc.activeElement||null;}catch(_){session.igReturn=null;}
   (doc.body||doc.documentElement).appendChild(back);
   session.igView=back;
   try{close.focus({preventScroll:true});}catch(_){}
  }
  function closeGraphicView(session){
   const back=session.igView;if(!back)return;
   session.igView=null;
   try{back.remove();}catch(_){}
   const to=session.igReturn;session.igReturn=null;
   if(to&&to.isConnected&&typeof to.focus==='function')try{to.focus({preventScroll:true});}catch(_){}
  }
  function renderEntry(session,host,entry){
   const doc=session.doc;host.replaceChildren();
   const box=el(doc,'div',{'class':'sc-dict'},host);
   const head=el(doc,'div',{'class':'sc-dict-head'},box);
   el(doc,'strong',{'class':'sc-dict-word',text:entry.headword},head);
   if(entry.ipa)el(doc,'span',{'class':'sc-dict-ipa',text:entry.ipa},head);
   if(entry.pos)el(doc,'span',{'class':'sc-dict-pos',text:entry.pos},head);
   sayButton(session,head,entry.headword,'발음 듣기');
   const line=(label,text,cls='')=>{const p=el(doc,'p',{'class':'sc-dict-line '+cls},box);el(doc,'span',{'class':'sc-dict-tag',text:t(label)},p);p.appendChild(doc.createTextNode(' '+text));};
   if(entry.idiom&&entry.idiomMeaning)line('관용구',entry.idiomMeaning,'sc-dict-idiom');
   if(entry.translation)line('번역',entry.translation);
   if(entry.inContext)line('이 글에서',entry.inContext);
   if(entry.meanings.length){const ol=el(doc,'ol',{'class':'sc-dict-senses'},box);for(const m of entry.meanings)el(doc,'li',{text:m},ol);}
   if(entry.examples.length){
    const ex=el(doc,'div',{'class':'sc-dict-examples','aria-label':t('예문')},box);
    el(doc,'p',{'class':'sc-dict-label',text:t('예문')},ex);
    for(const e of entry.examples){
     const row=el(doc,'div',{'class':'sc-dict-example'},ex),words=el(doc,'div',{'class':'sc-dict-example-text'},row);
     el(doc,'p',{'class':'sc-dict-en',text:e.text},words);
     if(e.translation)el(doc,'p',{'class':'sc-dict-tr',text:e.translation},words);
     sayButton(session,row,e.text,'예문 듣기');
    }
   }
  }
  const sayButton=(session,parent,text,title)=>button(session,parent,{title,iconName:'speaker',cls:'sc-ra-icon sc-dict-say',mark:'audio',onClick:inCard(session,async()=>{const why=speakText(session,text);if(why)inlineSay(session,t(why));})});
  /* A word or an example read aloud by the computer's own voices (speechSynthesis), in the language its letters say.
     '' when it is spoken, else why not. The panel's 듣기 speaks through the same queue: a word never cuts it off. */
  function speakText(session,text){
   const words=clean(text);if(!words)return '읽을 글이 없습니다.';
   if(session.player&&session.player.state&&session.player.state().status==='playing')return '듣기를 멈춘 뒤 다시 누르세요.';
   let win=null;try{win=session.reader&&session.reader._iframeWindow||session.doc.defaultView;}catch(_){win=null;}
   const synth=win&&win.speechSynthesis,U=win&&win.SpeechSynthesisUtterance;
   if(!synth||typeof U!=='function')return '이 컴퓨터에서 소리를 낼 수 없습니다.';
   try{
    synth.cancel();
    const u=new U(words),lang=DICT?DICT.speechLang(words):'en-US';u.lang=lang;u.rate=0.95;
    const voices=Array.from(synth.getVoices()||[]),base=lang.slice(0,2).toLowerCase();
    const voice=voices.find(v=>String(v.lang).replace('_','-').toLowerCase()===lang.toLowerCase())||voices.find(v=>String(v.lang).toLowerCase().startsWith(base));
    if(voice)u.voice=voice;
    synth.speak(u);
    return '';
   }catch(error){log(error);return '이 컴퓨터에서 소리를 낼 수 없습니다.';}
  }
  async function inlineToNote(session,message){
   const card=session.inline;if(!card||!clean(message.content))return;
   const asked=card.thread.slice(0,card.thread.indexOf(message)).reverse().find(m=>m.role==='user');
   // Its page goes when pages are taken out (dropInlinePlace): the region is then named without one.
   const about=card.passage&&card.passage.text?'“'+clip(card.passage.text,400)+'”':card.image?(card.image.page?T('{0}쪽에서 고른 영역',card.image.page):t('고른 영역')):'';
   const translated=message.kind==='translation',graphic=graphicOf(message);
   if(graphic){
    const {picture}=await graphicToNote(session,message,card.passage);
    if(session.inline!==card||card.thread.indexOf(message)<0)return;
    renderInline(session);inlineSay(session,t(!graphic.svg?'하위 노트로 저장했습니다.':picture?'그림과 함께 하위 노트로 저장했습니다.':'그림을 넣지 못해 글만 하위 노트로 저장했습니다.'));
    return;
   }
   await toNote(session,{heading:translated?t('번역'):t(card.general?'AI 답변 (일반 대화)':'AI 답변'),question:[about,asked&&!translated?asked.content:''].filter(Boolean).join('\n'),text:message.content,by:message.by,model:translated?message.source:message.model});
   inlineSay(session,t('하위 노트로 저장했습니다.'));
  }
  /* An infographic as a child note: the passage it came from, its picture and its words (toNote). */
  async function graphicToNote(session,message,passage){
   const text=passage&&passage.text?'“'+clip(passage.text,400)+'”':'',page=passage&&passage.page||0;
   const made=await toNote(session,{heading:t('인포그래픽'),question:[text,page?T('{0}쪽',page):''].filter(Boolean).join(' · '),text:message.content,by:message.by,model:message.model,graphic:message.graphic,page,mark:message.mark||null});
   message.noted=true;
   return made;
  }
  /* 하이라이트·메모로 저장: one press keeps an infographic where it came from and as a note. A highlight's memo
     holds text alone, so the passage gets the infographic's words and the picture goes into a child note of the paper,
     under the highlight quoted there. What is saved already is not saved again: after a failure, a press does the rest. */
  async function keepGraphic(session,m){
   const card=session.inline,graphic=graphicOf(m);if(!card||!graphic||m.keeping)return;
   const passage=card.passage,opened=card.openId;
   const here=()=>!session.destroyed&&session.inline===card&&card.openId===opened&&card.thread.indexOf(m)>=0;
   const tell=(text,failed)=>{if(here()){renderInline(session);inlineSay(session,text);}else if(!session.destroyed&&failed)sayVisibly(session,text,true);};
   m.keeping=true;renderInline(session);
   try{
    // Its own failures are said by it: in the card while it is here, else in the panel.
    if(!m.annotated)await inlineToAnnotation(session,m);
    if(!m.annotated||session.destroyed)return;
    // The button says it is saved (저장함); the line beside it says where the picture is.
    let said='하위 노트에도 담았습니다.';
    // A PDF that stands by itself in the library has nothing a note could be a child of.
    const item=itemOf(session.reader),alone=!item||typeof item.isRegularItem==='function'&&!item.isRegularItem();
    if(alone)said='상위 문헌이 없는 PDF라서 하위 노트는 만들지 않았습니다.';
    else if(!m.noted){
     try{
      const {picture}=await graphicToNote(session,m,passage);
      if(graphic.svg)said=picture?'그림은 하위 노트에 있습니다.':'그림을 넣지 못해 하위 노트에는 글만 담았습니다.';
     }catch(error){log(error);m.keeping=false;tell(T('하이라이트와 메모는 저장했습니다. 하위 노트는 만들지 못했습니다: {0}',describe(error)),true);return;}
    }
    m.noted=true;m.keeping=false;
    tell(t(said));
   }finally{if(m.keeping){m.keeping=false;if(here())renderInline(session);}}
  }
  /* The card's thread joins the paper's saved conversation, where it can go on; the panel opens on it. */
  async function inlineToChat(session){
   const card=session.inline;if(!card||card.busy)return;
   const turns=card.thread.filter(m=>!m.streaming&&!m.error&&m.kind!=='translation'&&clean(m.content));
   if(!turns.some(m=>m.role==='assistant'))return;
   await whenLoaded(session);if(session.destroyed)return;
   const mode=card.general?'general':undefined;
   const lead=card.passage&&card.passage.text?'“'+clip(card.passage.text,240)+'”':card.image?(card.image.page?T('[{0}쪽에서 고른 영역]',card.image.page):'['+t('고른 영역')+']'):'';
   // 사전 and 인포그래픽 are asked by a press: a question of their own says so, or their answer would belong to the question before it.
   if(turns[0].role!=='user')turns.unshift({role:'user',content:t(INLINE_KINDS[card.kind]||'설명'),at:turns[0].at});
   let first=true;
   for(const m of turns){
    const mine=m.role==='user',content=mine&&first&&lead?lead+'\n'+m.content:m.content;if(mine)first=false;
    session.data.chat.push({role:m.role,content:String(content).slice(0,CHAT_LIMIT*3),at:m.at,mode,model:m.model,by:m.by,incomplete:m.incomplete,picked:m.picked,followUps:m.followUps,
     // Each question of the card was about its words, or went with its picture (editQuestion).
     ...(mine?askedWith(content,String(m.content),{passage:card.passage}):{}),pictured:mine&&card.image?true:undefined});
   }
   // An answer still being written holds on to the conversation until it ends; it trims and saves when it does.
   if(!answering(session))trimChat(session);
   setChatMode(session,mode||'paper');
   saveSoon(session,{drawn:'chat'});closeInline(session);
   setOpen(session,true);showTab(session,'ask');renderChat(session,{scroll:'bottom'});
  }
  /* The page's own label ("iv", "S3") when pdf.js has one, as Zotero writes it on an annotation; else its number. */
  function pageLabelOf(session,pageIndex){
   try{
    const app=waive(viewerWindow(session.reader)?.PDFViewerApplication),view=app&&waive(app.pdfViewer)&&waive(waive(app.pdfViewer).getPageView(pageIndex));
    const label=view&&view.pageLabel;if(label!=null&&String(label).trim())return String(label).trim().slice(0,32);
   }catch(_){}
   return String(pageIndex+1);
  }
  /* The answer as a Zotero annotation on what it is about: a highlight over the selected text, or an area
     annotation over the drawn box, with the answer as its comment. Made through Zotero's own annotation API, so
     the reader draws it at once and it syncs, exports and deletes like any annotation made by hand. */
  async function inlineToAnnotation(session,message){
   // A card closed or opened again on other words while the save waited lets it go on: what goes wrong then is said in
   // the panel, the card being another's.
   const ctx={here:true};
   try{await saveAnswerAt(session,message,ctx);}catch(error){if(ctx.here)throw error;log(error);sayVisibly(session,describe(error),true);}
  }
  async function saveAnswerAt(session,message,ctx){
   const card=session.inline;if(!card||message.annotated||message.saving)return;
   const own=text=>Object.assign(new Error(text),{own:true});
   // A reload not yet seen is seen now: an answer is never saved where the page used to be.
   try{noteView(session);}catch(error){log(error);}
   // A card whose place went with a reload is refused at once: no wait brings the place back.
   if(card.placeGone)throw own(PLACE_GONE);
   // The place is the card's at the press: the save goes on to it when the card is closed or opened again on other
   // words meanwhile (이어서 묻기, another selection; closeInline).
   const region=!(card.passage&&card.passage.position),source=region?card.image:card.passage;
   // Whether it took pages out is known once the new file is open: until then the save waits (one at a time).
   if(session.placesPending){
    const opened=card.openId,goneAt=session.placesGone||0;
    message.saving=true;let known=false;
    try{renderInline(session);inlineSay(session,t(WAIT_OPEN));}catch(error){log(error);}
    try{known=await placesSettled(session);}finally{message.saving=false;}
    if(session.destroyed)return;
    ctx.here=session.inline===card&&card.openId===opened&&card.thread.indexOf(message)>=0;
    if(ctx.here)try{renderInline(session);}catch(error){log(error);}
    if(!known||(session.placesGone||0)!==goneAt)throw own(ctx.here?PLACE_GONE:CLOSED_ANSWER_GONE);
   }
   const attachment=attachmentOf(session.reader),api=Z.Annotations;
   const newKey=()=>{
    if(Z.DataObjectUtilities&&typeof Z.DataObjectUtilities.generateKey==='function')return String(Z.DataObjectUtilities.generateKey()||'');
    if(Z.Utilities&&typeof Z.Utilities.generateObjectKey==='function')return String(Z.Utilities.generateObjectKey()||'');
    return '';
   };
   const key=attachment&&api&&typeof api.saveFromJSON==='function'?newKey():'';
   if(!key)throw own('이 Zotero에서는 주석을 만들 수 없습니다.');
   try{if(typeof attachment.isEditable==='function'&&!attachment.isEditable())throw own('읽기 전용 라이브러리라서 주석을 저장할 수 없습니다.');}catch(error){if(error&&error.own)throw error;}
   if(!source||!source.position||!Array.isArray(source.position.rects)||!source.position.rects.length)throw own('주석을 붙일 자리를 알 수 없습니다.');
   const position=JSON.parse(JSON.stringify(source.position)),pageIndex=Number(position.pageIndex);
   const who=answerLine(message)||(message.kind==='translation'?String(message.source||''):'');
   // Zotero shows a memo as it is written, so an infographic's words go in without Markdown's marks.
   const graphic=graphicOf(message),words=graphic&&IG.toPlain(graphic,{t})||message.content;
   const comment=String(words).trim().slice(0,COMMENT_LIMIT)+'\n\n— '+(message.kind==='translation'?t('번역'):t('AI 설명'))+(who?' · '+who:'');
   const top=region?Number(source.top)||0:0;
   const json={key,type:region?'image':'highlight',color:source.color||ANNOTATION_COLOR,comment,pageLabel:pageLabelOf(session,pageIndex),sortIndex:source.sortIndex||sortIndexFor(pageIndex,top),position};
   if(!region)json.text=clean(source.text).slice(0,ANNOTATION_TEXT);
   const saved=await api.saveFromJSON(attachment,json);
   message.annotated=true;message.mark=saved&&saved.id?saved:null;
   if(session.destroyed||!session.inline||session.inline.thread.indexOf(message)<0)return;
   renderInline(session);inlineSay(session,t('주석으로 저장했습니다. PDF의 그 자리에 표시됩니다.'));
  }

  /* ---- 영역 설명: draw a box on the page, ask about what is in it --------------
     A figure, a table or an equation is not text the selection popup can pick up. The toolbar button (or
     Alt+Shift+E) lays a see-through layer over the paper; a box drawn on it is found on its page, that page is
     rendered once more through pdf.js at a readable size, and the box is cut out of it as one JPEG that rides on
     the question. Nothing is sent until the box is drawn, and Esc puts the layer away. */
  const paintSnipButton=session=>{try{const b=session.toolbarState&&session.toolbarState.snip;if(b)b.setAttribute('aria-pressed',String(!!session.snip));}catch(_){}};
  function cancelSnip(session){
   const snip=session.snip;if(!snip)return;
   session.snip=null;
   try{snip.layer.remove();}catch(_){}
   paintSnipButton(session);
  }
  function startSnip(session){
   if(session.destroyed||stopped)return;
   if(session.snip){cancelSnip(session);return;}
   // A figure's 설명받기 bar would sit over the box being drawn.
   try{if(figureHover)figureHover.hide(session);}catch(error){log(error);}
   const doc=session.doc;
   const layer=el(doc,'div',{'class':'sc-ra-snip','data-sc-ra':'1',role:'application','aria-label':t('설명할 영역 고르기')});
   // Over the paper only: the reader's sidebar, the rail and the panel stay in reach.
   layer.style.left=(sidebarWidth(session)+(Number(session.figPushed)||0))+'px';layer.style.right=endWidth(session)+'px';
   // Over the paper only at the foot of the reader too: the panel and the pinned figures there stay in reach.
   {const under=Number(session.pinBottomPushed)||0;if(under>0)layer.style.bottom=Math.round(under+bottomGap(session))+'px';}
   const hint=el(doc,'p',{'class':'sc-ra-snip-hint',text:t('설명할 그림·표·수식을 끌어서 고르세요 · Esc로 취소')},layer);
   const box=el(doc,'div',{'class':'sc-ra-snip-box',hidden:true},layer);
   const snip=session.snip={layer,box,hint,from:null,busy:false};
   const at=event=>({x:Number(event.clientX)||0,y:Number(event.clientY)||0});
   const draw=to=>{
    const f=snip.from;if(!f)return null;
    const r={left:Math.min(f.x,to.x),top:Math.min(f.y,to.y),right:Math.max(f.x,to.x),bottom:Math.max(f.y,to.y)},base=rectOf(layer)||{left:0,top:0};
    box.hidden=false;box.style.left=Math.round(r.left-base.left)+'px';box.style.top=Math.round(r.top-base.top)+'px';box.style.width=Math.round(r.right-r.left)+'px';box.style.height=Math.round(r.bottom-r.top)+'px';
    return r;
   };
   layer.addEventListener('pointerdown',event=>{
    if(snip.busy||event.button!==undefined&&event.button!==0)return;
    snip.from=at(event);draw(snip.from);
    try{layer.setPointerCapture(event.pointerId);}catch(_){}
    event.preventDefault&&event.preventDefault();
   });
   layer.addEventListener('pointermove',event=>{if(snip.from&&!snip.busy)draw(at(event));});
   layer.addEventListener('pointerup',event=>{
    if(!snip.from||snip.busy)return;
    const r=draw(at(event));snip.from=null;
    try{if(layer.hasPointerCapture&&layer.hasPointerCapture(event.pointerId))layer.releasePointerCapture(event.pointerId);}catch(_){}
    if(!r||r.right-r.left<SNIP_MIN||r.bottom-r.top<SNIP_MIN){box.hidden=true;hint.textContent=t('영역이 너무 작습니다. 조금 더 크게 끌어 주세요 · Esc로 취소');return;}
    Promise.resolve(finishSnip(session,snip,r)).catch(log);
   });
   layer.addEventListener('pointercancel',()=>{if(!snip.busy)cancelSnip(session);});
   (doc.body||doc.documentElement).appendChild(layer);
   paintSnipButton(session);
  }
  /* The page under a box drawn on the reader's document: the view (either pane of a split view) by where its
     iframe is, then the page by where it is inside that iframe. */
  function pageUnder(session,rect){
   for(const which of ['primary','secondary']){
    const vdoc=viewerDoc(session.reader,which);if(!vdoc||which==='secondary'&&vdoc===viewerDoc(session.reader))continue;
    // The view's iframe as the reader's document sees it: the view's own reference, else the frame the document sits in.
    let frame=null;try{const v=waive(viewOf(session.reader,which)),node=(v&&v._iframe)||(vdoc.defaultView&&waive(vdoc.defaultView).frameElement)||null;frame=node?rectOf(node):null;}catch(_){}
    if(!(frame&&frame.width>0&&frame.height>0))frame=null;
    if(frame){const cx=(rect.left+rect.right)/2,cy=(rect.top+rect.bottom)/2;if(cx<frame.left||cx>frame.right||cy<frame.top||cy>frame.bottom)continue;}
    const pages=[];
    try{for(const node of vdoc.querySelectorAll('.page[data-page-number]')){const r=rectOf(node);if(r&&r.width>0&&r.height>0)pages.push({page:Number(node.getAttribute('data-page-number')),rect:r});}}catch(error){log(error);}
    const hit=regionOnPage(rect,frame,pages);
    if(hit&&Number.isInteger(hit.page)&&hit.page>0)return {...hit,which};
   }
   return null;
  }
  /* The box as a picture: {url (a JPEG data: URL), canvas (the same, for the card), page, position (PDF user
     space, for an annotation), top}. null when pdf.js could not draw the page or the picture came out too big. */
  async function captureRegion(session,hit){
   const doc=session.doc,page=hit.page;
   // The box was drawn on the page as it was: a reload meanwhile (pages turned or taken out) leaves nothing to cut it from.
   const gen=session.fileGen||0,moved=()=>{try{noteView(session);}catch(_){}return session.destroyed||(session.fileGen||0)!==gen;};
   // The page sizes say how a turned page maps back, and where the box is in the PDF's own coordinates.
   try{await structure(session);}catch(error){log(error);}
   if(moved())return null;
   const size=session.pageSizes&&session.pageSizes[page-1],live=liveViewport(session,page,hit.which);
   const full=doc.createElementNS(HTML,'canvas');
   const ok=await renderPdfPageToCanvas(session,page,full,Math.round(Math.min(2400,Math.max(900,(Number(hit.pageWidth)||600)*2))),1,{trim:false,keep:false});
   if(!ok||moved()||!(full.width>0&&full.height>0))return null;
   const cut=regionPixels(hit,full,size,live);
   const scale=Math.min(1,SNIP_SIDE/Math.max(cut.width,cut.height));
   const out=doc.createElementNS(HTML,'canvas');out.width=Math.max(1,Math.round(cut.width*scale));out.height=Math.max(1,Math.round(cut.height*scale));
   const ctx=out.getContext&&out.getContext('2d');if(!ctx)return null;
   // On white: a page with a transparent background would otherwise turn black in a JPEG.
   ctx.fillStyle='#fff';ctx.fillRect(0,0,out.width,out.height);
   ctx.drawImage(full,cut.x,cut.y,cut.width,cut.height,0,0,out.width,out.height);
   try{full.width=full.height=0;}catch(_){}
   const limit=Number(ASSIST.MAX_IMAGE_CHARS)||6000000;let url='';
   for(const quality of [0.9,0.75,0.6]){url=String(out.toDataURL('image/jpeg',quality)||'');if(url.length<=limit)break;}
   if(!/^data:image\/jpeg;base64,/.test(url)||url.length>limit)return null;
   // To three decimals, as Zotero writes the rectangles of its own annotations.
   const pdf=cut.space?toPdfRects(session,page-1,[cut.space]):null,round=v=>Math.round(v*1000)/1000;
   return {url,canvas:out,page,top:cut.space?cut.space[1]:0,position:pdf&&pdf.length&&pdf[0].every(Number.isFinite)?{pageIndex:page-1,rects:pdf.map(r=>r.map(round))}:null};
  }
  async function finishSnip(session,snip,rect){
   snip.busy=true;snip.hint.textContent=t('고른 영역을 읽는 중…');
   let shot=null,why='';const gen=session.fileGen||0;
   try{
    const hit=pageUnder(session,rect);
    if(!hit)why=t('그 자리에는 PDF 쪽이 없습니다. 쪽 위에서 다시 끌어 주세요.');
    else{shot=await captureRegion(session,hit);if(!shot)why=(session.fileGen||0)!==gen?t('파일이 다시 열려 고른 영역을 읽지 못했습니다. 다시 골라 주세요.'):t('고른 영역을 그림으로 만들지 못했습니다. PDF가 다 열린 뒤 다시 해 보세요.');}
   }catch(error){log(error);why=describe(error);}
   if(session.destroyed||session.snip!==snip)return;          // closed, or put away with Esc, meanwhile
   cancelSnip(session);
   return openInline(session,{kind:'region',image:shot,anchor:rect,notice:why});
  }

  /* ---- the paper's structure, and what works on it -----------------------------------------------------------
     Zotero 10 keeps a structured copy of each PDF's text (SDT): its blocks with their boxes, the figures, tables
     and equations, the reference list and the citations pointing into it. Read once per reader from chrome and
     shared by the figure hover, the layout translation and the citation cards. Without it (an older Zotero, a PDF
     it could not read) those quietly do nothing, and the tiles that offer them say why. */
  const PSt=need('CustomStylePaperStructure','./paper-structure.js');
  const SDT_MAX_PAGES=400,SDT_PAGES_WAIT=80,SDT_PAGES_STEP=250;
  // The structure as it is now: a reload not yet seen (noteView) lets it go first, so the old file's is never handed out.
  const sdtNow=session=>{if(!session)return null;try{noteView(session);}catch(error){log(error);}return session.sdtData||null;};
  /* The PDF's length as it is now; 0 while that is not known. Nothing while the view has no document yet (a reload's
     new view loading); pdf.js's own count once it has the file, nothing while it is still opening it; Zotero's only
     where pdf.js cannot be reached. reload() keeps Zotero's count (primaryViewStats) until the new view reports its
     own, so after a reload (`old`: the length before it) the same length from Zotero is not taken as news: it may be
     the old file's. A different one can only be the new file's. */
  function pagesKnown(session,{old=0}={}){
   const w=viewerWindow(session.reader);if(!w)return 0;
   let app=null;try{app=waive(w.PDFViewerApplication)||null;}catch(_){app=null;}
   let n=0;
   if(app){try{const pdf=waive(app.pdfDocument);n=Number(pdf&&pdf.numPages)||0;}catch(_){n=0;}}
   else{
    n=Number(pageCount(session.reader))||0;
    const before=old||(session.placesPending&&session.placesPending.pages)||0;
    if(before&&n===before)n=0;
   }
   return n>0?n:0;
  }
  function sdt(session){
   if(!session||session.destroyed)return Promise.resolve(null);
   // A self-check reads nothing it would leave behind, and decides nothing for the paper after it lets go.
   if(session.probing)return Promise.resolve(sdtNow(session));
   noteView(session);
   if(session.sdtPromise)return session.sdtPromise;
   // A PDF whose length never came (pdf.js could not open it): answered at once until its length is known.
   if(session.sdtState==='nopages'&&!pagesKnown(session))return Promise.resolve(null);
   /* A reload while this runs (resetSdt) makes its answer one about another file: it is dropped, not kept, and whoever
      waits on it gets the answer for the file as it is now. */
   const gen=session.sdtGen||0,stale=()=>session.destroyed||(session.sdtGen||0)!==gen;
   // After each wait: a reload meanwhile (noteView lets the structure go and moves sdtGen on) makes this read stale.
   const moved=()=>{try{noteView(session);}catch(error){log(error);}return stale();};
   const now=()=>session.destroyed?null:sdt(session);
   session.sdtState='loading';
   let promise=null;
   promise=(async()=>{
    const none=()=>{if(moved())return now();session.sdtState='none';try{paintSwitches(session);}catch(_){}return null;};
    try{
     const S=Z.SDT,attachment=attachmentOf(session.reader);
     if(!PSt||!S||typeof S.getReader!=='function'||!attachment)return none();
     /* A book is more than this is for. How long the PDF is, is known once pdf.js has it open: until then nothing is
        decided, so a 650-page book the pointer crossed while it was still opening is not read whole by mistake. */
     let pages=pagesKnown(session);
     for(let i=0;!pages&&i<SDT_PAGES_WAIT&&!moved();i++){await sleepIn(session.doc.defaultView,SDT_PAGES_STEP);pages=pagesKnown(session);}
     if(moved())return now();
     /* Still unknown after 20 s: pdf.js did not open the file (a damaged or cut-off download). Said so ('nopages'),
        and the next use answers at once unless the length has come since. */
     if(!pages){if(session.sdtPromise===promise){session.sdtPromise=null;session.sdtState='nopages';try{paintSwitches(session);}catch(_){}}return null;}
     if(pages>SDT_MAX_PAGES)return none();
     const pack=await S.getReader(attachment.id,{isPriority:true});
     if(moved())return now();
     if(!pack)return none();
     const structure=await pack.materialize();
     if(moved())return now();
     if(!structure||!Array.isArray(structure.content))return none();
     let units=null;   // the layout translation alone needs them, and they take longest: made when it asks
     const data={structure,figures:PSt.figures(structure),citations:PSt.citations(structure),get units(){return units||(units=PSt.translationUnits(structure));}};
     session.sdtData=data;session.sdtState='ready';
     try{paintSwitches(session);}catch(_){}
     try{if(figureHover)figureHover.refresh(session);}catch(error){log(error);}
     try{figureMapReady(session);}catch(error){log(error);}
     return data;
    }catch(error){log(error);return none();}
   })();
   session.sdtPromise=promise;
   return promise;
  }
  /* The structure read for the file before a reload describes another file now (Zotero rewrites the PDF when pages are
     turned or deleted from its thumbnails, then reloads the views): it is let go, and read again on its next use. */
  function resetSdt(session){
   if(!session.sdtPromise&&!session.sdtData&&!session.sdtState)return;
   session.sdtGen=(session.sdtGen||0)+1;
   session.sdtData=null;session.sdtPromise=null;session.sdtState=undefined;
   try{paintSwitches(session);}catch(_){}
   try{if(figureHover)figureHover.refresh(session);}catch(error){log(error);}
  }
  /* Zotero's reload (pages turned or taken out from the thumbnails) rewrites the file and puts a new view in at once;
     the view's page frame comes a moment later, and another document under the same view is a reload too. Checked
     wherever the file's text, structure or places are used, not only on the once-a-second look, so nothing in between
     uses the old file's. Only a view that had the PDF open hands over a changed file: the view a password prompt stood
     in for never had one, so the view made once the password is given is the same file, and nothing read is let go.
     True when the file changed. */
  const sameObject=(a,b)=>a===b||(!!a&&!!b&&waive(a)===waive(b));
  function noteView(session){
   if(!session||session.destroyed)return false;
   const pview=viewOf(session.reader,'primary')||null,vdoc=viewerDoc(session.reader);
   const swapped=!!((pview&&session.viewSeen&&!sameObject(pview,session.viewSeen))||(session.vdocSeen&&vdoc!==session.vdocSeen));
   if(pview)session.viewSeen=pview;
   session.vdocSeen=vdoc||null;
   const hadFile=!!session.viewHadFile,pagesBefore=session.pagesSeen||0;
   if(swapped){session.viewHadFile=false;session.pagesSeen=0;}
   const pages=pagesKnown(session,{old:swapped&&hadFile?pagesBefore:0});
   if(pages>0){session.viewHadFile=true;session.pagesSeen=pages;}
   if(swapped&&hadFile)fileReloaded(session,pagesBefore);
   if(pages>0&&session.placesPending)settlePlaces(session,pages);
   return swapped&&hadFile;
  }
  /* What was read from, or placed on, the file before a reload. The structure and the text go, and are read again from
     the new file (the lists at once if they had been read, so the links on the paper and Zotero's citation links are
     the panel's again once they are in); a figure held outlined lets go, and an open citation card closes; the player
     stops, its sentences being where they were in the old file. The places (an answer card's, the kept explanations')
     stay through a page turned and go with pages taken out: that is known once the new file's length is
     (settlePlaces). `pagesBefore`: the old file's length. */
  function fileReloaded(session,pagesBefore=0){
   session.fileGen=(session.fileGen||0)+1;
   try{if(figureHover)figureHover.unmark(session);}catch(error){log(error);}
   resetSdt(session);
   try{if(citeCard&&citeCard.isOpen(session))citeCard.close(session);}catch(error){log(error);}
   try{forgetText(session);}catch(error){log(error);}
   try{dropPlayer(session);}catch(error){log(error);}
   /* Two reloads before the first file's length is known compare the newest with the first one's. `kept`: the length of the
      file that what is kept with the paper is of. Zotero reloads only the reader the pages were taken out in, so another
      one may have shown the older file since, and only its own places are of that. */
   const from=session.placesPending||{pages:pagesBefore,kept:keptLength.get(session.data)||pagesBefore};
   // What the conversation is asked from here to the next reload is read from the new file: pages taken out leave it
   // unmarked (dropPlaces). A reload before this one's length is known goes on with the same.
   if(!session.placesPending)session.chatSince=new WeakSet();
   session.placesPending=null;
   if(from.pages>0)session.placesPending=from;else{keptLength.delete(session.data);try{dropPlaces(session);}catch(error){log(error);}}
  }
  /* Zotero turns a page by changing its /Rotate alone, and a place is in the page's own space: a file as long as before
     keeps every place. Pages taken out move the pages after them, and Zotero moves only its own annotations: the
     places kept here go (dropPlaces). Until the new file's length is known, a popup made before the reload counts as
     moved (selectionPopup). */
  const keptLength=new WeakMap();
  function settlePlaces(session,pages){
   const was=session.placesPending;session.placesPending=null;
   if(session.data)keptLength.set(session.data,pages);
   const own=pages!==was.pages,kept=pages!==was.kept;
   if(own||kept)try{dropPlaces(session,{own,kept});}catch(error){log(error);}
  }
  /* A save at a place, pressed while a reload's new file is still opening, waits for whether the place holds: a
     moment, as pdf.js opens the file. Still not known after 10 s, the place is not trusted (false). */
  async function placesSettled(session){
   for(let i=0;session.placesPending&&!session.destroyed&&i<40;i++){
    await sleepIn(session.doc.defaultView,250);
    try{noteView(session);}catch(error){log(error);}
   }
   return !session.placesPending;
  }
  /* Pages were taken out: the open card's place, the kept explanations' places and pages, the pages of the questions that
     wait, and the page of the listening position are the old file's. What the study tabs made from the old file (a summary, the conversation, the brief,
     the quiz) names its pages: it is marked, and let go when the paper is opened next (markPrior, loadData); what is
     made from here on is kept. `own` is what this reader has open, and `kept` what is kept with the paper (settlePlaces). */
  function dropPlaces(session,{own=true,kept=true}={}){
   if(own){
    session.placesGone=(session.placesGone||0)+1;
    try{dropInlinePlace(session);}catch(error){log(error);}
    if(session.quote)session.quote.page=null;
    {const fix=session.edits&&session.edits.question;for(const w of [...waitingFor(session),...(fix&&fix.waits?[fix.waits]:[])])w.opts=withoutPages(w.opts);}
    // The rail's way back to the page that was being read names a page of the old file.
    try{setReturnPage(session,0);}catch(error){log(error);}
   }
   if(kept)dropKept(session);
  }
  function dropKept(session){
   try{dropKeptPlaces(session);}catch(error){log(error);}
   const d=session.data;if(!d||session.probing)return;
   const lost=apart.get(d);if(lost)lost.cut=true;
   markPrior(d,session.chatSince);
   // So does an exchange that is out of the conversation now and can come back to it: one just deleted, one being asked anew.
   for(const chat of [session.gone&&session.gone.gone,session.chatRun&&session.chatRun.was])if(chat)markPrior({chat},session.chatSince);
   dropListenPage(d);
   saveSoon(session);
   // A reader being closed (destroySession) keeps what is saved and draws nothing.
   if(session.destroyed)return;
   try{if(session.ui)renderPlayer(session);}catch(error){log(error);}
   try{if(study&&session.study)study.loaded(session);}catch(error){log(error);}
  }
  /* The listening place keeps its sentence (found again by its words) but not its page. */
  function dropListenPage(d){if(d&&d.position&&d.position.page)d.position=Object.assign({},d.position,{page:null});}
  /* Whether what is being made from the text read now names pages taken out by the time it is kept: a reload since
     (fileGen) that took pages out (placesGone). What there is when they go is marked then (dropPlaces); what is kept
     after carries the mark itself. */
  function pagesWatch(session){const gen=session.fileGen||0,gone=session.placesGone||0;return ()=>(session.fileGen||0)!==gen&&(session.placesGone||0)!==gone;}
  /* The text, page sizes, figures, references and outline read off the old file. Let go, and read from the new file
     when next asked for; whoever is still waiting on the old read is handed the new one (structure(), loadFigures()).
     The lists are read again now if they had been: the links are drawn again, and the figure rail and the 인용 tab
     show the new file's. The 번역 tab's paragraphs come from the new text too, and a translation under way stops. The
     pictures drawn from the old pages go; the figure the rail held, and the figures pinned, are found again on the
     new file by their labels. What is kept for the paper from here on is kept under the new file's fingerprint. */
  function forgetText(session){
   const hadLists=!!session.figuresPromise||session.figuresReady===true||!!(session.pins&&session.pins.length),over=session.structureOver,overLists=session.figuresOver;
   const heldId=session.figHeld?String(session.figHeld.id||session.figHeld.label||''):'';
   session.sigPromise=null;session.structurePromise=null;session.structureOver=null;session.structured=null;session.structureError=null;session.chunks=null;session.extracting=null;
   session.pageSizes=null;session.fallback=false;session.unreadable=false;
   session.figuresPromise=null;session.figuresOver=null;session.figuresReady=false;session.listGen=-1;
   session.figItems=null;session.figures=null;session.refs=null;session.outline=null;session.figBody=null;session.figMentions=null;session.figAtEnd=false;session.lastLinkStamp=null;
   clearPageCanvasCache(session);session.thumbCache=new Map();if(Array.isArray(session.thumbQueue))session.thumbQueue.length=0;
   // A drain of the old file's thumbnails still waiting on one of its pages ends (drainThumbnailQueue): the new file's start at once.
   session.thumbGen=(session.thumbGen||0)+1;session.thumbBusy=false;
   session.figHeld=null;session.figPanels=null;session.panelCache=null;
   try{hidePeek(session);}catch(error){log(error);}
   // The figures pinned beside the paper carry the old file's pages until they are found again (repinFigures): the
   // drawer draws none of them meanwhile, nor enlarges one.
   if(session.pins&&session.pins.length){session.pinsStale=true;try{renderPinDrawer(session);}catch(error){log(error);}}
   /* The rail shows the old file's lists until the new ones are in: its figure cards, references and outline go (a
      press on one would find the old page in the new file), and a figure enlarged closes, its crop being on the old
      file's page. */
   try{if(session.lb&&!session.lb.root.hidden)closeLightbox(session);}catch(error){log(error);}
   // The figure shown was the old file's: its card (picture, caption, buttons) and its name in the head go with the lists.
   try{const fig=session.fig;if(fig){if(fig.activeCard)fig.activeCard.hidden=true;if(fig.label)fig.label.textContent=t('그림·표');if(fig.where)fig.where.textContent='';}}catch(error){log(error);}
   // Each tab says so while the new lists are read (figFinding), whichever is showing or pressed meanwhile.
   session.figFinding=hadLists;
   try{const fig=session.fig;if(fig){for(const host of [fig.gallery,fig.refsHost,fig.outlineHost])if(host)host.replaceChildren();if(hadLists&&session.figOpen){sayFigure(session,t('그림·표를 새 파일에서 다시 찾는 중…'));renderNavigatorTab(session);}}}catch(error){log(error);}
   if(typeof over==='function')over();
   if(typeof overLists==='function')overLists();
   if(session.probing)return;
   // The conversation, a summary or translations made from here on are the new file's: opening the paper again would
   // take them for an old file's (loadData) under the fingerprint it was opened with.
   const gen=session.fileGen||0;
   fileSignature(session).then(sig=>{
    if(session.destroyed||(session.fileGen||0)!==gen||!sig||!session.data)return;
    const fp=fingerprintOf(sig);if(fp&&session.data.fp!==fp){session.data.fp=fp;saveSoon(session,{drawn:''});}
   }).catch(log);
   if(!hadLists)return;
   loadFigures(session).then(()=>{
    if(session.destroyed||(session.fileGen||0)!==gen)return;
    session.figFinding=false;
    try{drawFigureLinks(session,{force:true});}catch(error){log(error);}
    try{if(session.figOpen)renderNavigatorTab(session);}catch(error){log(error);}
    try{
     if(session.figOpen){
      const items=allFigItems(session),same=heldId?items.find(f=>String(f.id||f.label)===heldId):null,next=same||figureHere(session)||items[0];
      // showFigure takes the note of the new file's lists being read away; no figure, the note says so.
      if(next)showFigure(session,next);else sayFigure(session,t('이 논문에서는 그림·표 캡션을 찾지 못했습니다'));
     }
    }catch(error){log(error);}
    try{if(study&&session.tab==='cites')study.show(session,'cites');}catch(error){log(error);}
   },error=>{
    // The new file's lists could not be read: the tabs stop saying they are being found.
    log(error);if(session.destroyed||(session.fileGen||0)!==gen)return;
    session.figFinding=false;
    try{if(session.figOpen){sayFigure(session,t('이 논문에서는 그림·표 캡션을 찾지 못했습니다'));renderNavigatorTab(session);}}catch(e){log(e);}
   }).then(()=>{if(!session.destroyed&&(session.fileGen||0)===gen)repinFigures(session);}).catch(log);
  }
  /* The figures pinned beside the paper carry the old file's pages and boxes: each is found again in the new file's
     list by its label, and one no longer there is let go. */
  function repinFigures(session){
   session.pinsStale=false;
   const list=session.pins||[];if(!list.length)return;
   const items=allFigItems(session),next=[];
   for(const pin of list){const f=items.find(x=>String(x.id||x.label)===pin.id);if(f)next.push({...f,id:pin.id,zoom:pin.zoom||1});}
   session.pins=next;
   if(!next.some(p=>p.id===session.pinActive)){const first=next[0]||null;session.pinActive=first?first.id:null;session.pinZoom=first&&first.zoom||1;}
   try{applyFigureLayout(session);}catch(error){log(error);}
   renderPinDrawer(session);
   if(session.figOpen&&session.figTab==='figures')renderFiguresGallery(session);
  }
  /* A kept explanation's place (주석으로 저장, when it is opened again from the 설명 tab) is on the file it was made on,
     and so is its page (the 설명 tab's p. chip). */
  function clearPlaces(data){
   let dropped=0;
   for(const r of data&&Array.isArray(data.ex)?data.ex:[])if(r&&(r.position||r.page)){r.position=null;r.page=null;dropped++;}
   return dropped;
  }
  function dropKeptPlaces(session){
   const dropped=clearPlaces(session.data);
   if(dropped)saveSoon(session,{drawn:'ex'});
   return dropped;
  }
  /* The player's sentences carry the old file's pages and boxes: it stops, and the next ▶ reads the new file. Said only
     when it was being listened to, beside the rail when the panel is shut or folded (listening needs no panel). A
     start waiting on the question of another reader playing was for the old file's sentences too: it goes. */
  function dropPlayer(session){
   if(session.pendingPlay){session.pendingPlay=null;try{if(session.ui&&session.ui.clash){session.ui.clash.hidden=true;tabstops(session);}}catch(error){log(error);}}
   const p=session.player;if(!p)return;
   let was='idle';try{was=p.state().status;}catch(_){}
   session.player=null;
   try{p.destroy();}catch(error){log(error);}
   clearHighlight(session);
   try{renderTranscript(session);renderPlayer(session);paintSwitches(session);}catch(error){log(error);}
   if(was==='playing'||was==='paused'){
    const message=t('파일이 다시 열려 읽어주기를 멈췄습니다. 다시 누르면 새 파일로 읽습니다.');
    say(session,message);if(!session.open||isFolded(session))railNote(session,message);
   }
  }

  /* ---- 그림 설명: a figure, a table or an equation under the pointer ---------------------------------------------
     Resting the pointer on one outlines it and shows 이 그림 설명받기 (figure-hover.js). Pressing it opens the answer
     card right by the figure with the figure's own picture in it at once: first the part of the page already drawn
     on screen, then the page drawn again at a readable size, which is what the AI gets with the caption and the
     sentences that point at it. The figure stays outlined on the page while its card is open. */
  const FIGURE_TITLE={figure:'그림 설명',table:'표 설명',equation:'수식 설명'};
  const FIGURE_ASK={figure:'이 그림을 설명해 주세요.',table:'이 표를 설명해 주세요.',equation:'이 수식을 설명해 주세요.'};
  const FIGURE_PAD=6;
  const paperTitle=session=>fieldOf(itemOf(session.reader),'title');
  const padRect=(rect,view,pad=FIGURE_PAD)=>{
   const v=Array.isArray(view)&&view.length>=4?view.map(Number):null,[x1,y1,x2,y2]=rect;
   const r=[Math.min(x1,x2)-pad,Math.min(y1,y2)-pad,Math.max(x1,x2)+pad,Math.max(y1,y2)+pad];
   return v?[Math.max(r[0],Math.min(v[0],v[2])),Math.max(r[1],Math.min(v[1],v[3])),Math.min(r[2],Math.max(v[0],v[2])),Math.min(r[3],Math.max(v[1],v[3]))]:r;
  };
  /* Where a figure is on the reader's screen: its box inside its page, the page inside the view's frame, and the
     frame inside the reader's document. null when the page is not laid out. The page is drawn inside its border
     (pdf.js gives each page one, 9px by default): the box is measured in what is inside it. */
  function figureClientRect(session,fig,which='primary'){
   try{
    const vdoc=viewerDoc(session.reader,which),pageEl=vdoc&&vdoc.querySelector('.page[data-page-number="'+(fig.page+1)+'"]');
    const live=liveViewport(session,fig.page+1,which),p=pageEl&&rectOf(pageEl);
    const f=live&&p&&p.width>0?PSt.pdfToFractions(fig.rect,live):null;if(!f)return null;
    const bl=Number(pageEl.clientLeft)||0,bt=Number(pageEl.clientTop)||0;
    const w=Number(pageEl.clientWidth)>0?Number(pageEl.clientWidth):p.width-2*bl,h=Number(pageEl.clientHeight)>0?Number(pageEl.clientHeight):p.height-2*bt;
    let ox=0,oy=0;
    try{const v=waive(viewOf(session.reader,which)),node=(v&&v._iframe)||(vdoc.defaultView&&waive(vdoc.defaultView).frameElement)||null,r=node&&rectOf(node);if(r){ox=r.left;oy=r.top;}}catch(_){}
    const x=ox+p.left+bl,y=oy+p.top+bt;
    return {left:x+f.fx0*w,top:y+f.fy0*h,right:x+f.fx1*w,bottom:y+f.fy1*h};
   }catch(error){log(error);return null;}
  }
  /* The figure as pdf.js has already drawn it on screen: instant, at the screen's resolution. null when the page's
     canvas cannot be read (not drawn yet, or a renderer that will not share its pixels). */
  function quickFigureShot(session,fig,which='primary'){
   try{
    const vdoc=viewerDoc(session.reader,which),pageEl=vdoc&&vdoc.querySelector('.page[data-page-number="'+(fig.page+1)+'"]');
    const canvas=pageEl&&pageEl.querySelector('.canvasWrapper canvas, canvas');
    const live=liveViewport(session,fig.page+1,which);
    const pv=sdtNow(session)&&PSt.pageView(sdtNow(session).structure,fig.page);
    const f=canvas&&live&&canvas.width>0&&canvas.height>0?PSt.pdfToFractions(padRect(fig.rect,pv&&pv.viewRect),live):null;
    if(!f||!(f.fx1>f.fx0&&f.fy1>f.fy0))return null;
    const sx=f.fx0*canvas.width,sy=f.fy0*canvas.height,sw=(f.fx1-f.fx0)*canvas.width,sh=(f.fy1-f.fy0)*canvas.height;
    const scale=Math.min(1,900/Math.max(sw,sh)),out=session.doc.createElementNS(HTML,'canvas');
    out.width=Math.max(1,Math.round(sw*scale));out.height=Math.max(1,Math.round(sh*scale));
    const ctx=out.getContext&&out.getContext('2d');if(!ctx)return null;
    ctx.fillStyle='#fff';ctx.fillRect(0,0,out.width,out.height);
    ctx.drawImage(canvas,sx,sy,sw,sh,0,0,out.width,out.height);
    return out;
   }catch(error){log(error);return null;}
  }
  /* How far below the top of its page a figure begins, in PDF points: the last part of an annotation's sort key, the
     way Zotero measures it (the page's height less the box's upper edge, y counting up from the bottom). */
  function figureTop(session,fig){
   const data=sdtNow(session),pv=data&&PSt.pageView(data.structure,fig.page);
   const v=pv&&Array.isArray(pv.viewRect)&&pv.viewRect.length>=4?pv.viewRect.map(Number):null;
   const height=v&&v.every(Number.isFinite)?Math.abs(v[3]-v[1]):792;
   return Math.max(0,height-Math.max(Number(fig.rect[1])||0,Number(fig.rect[3])||0));
  }
  // A page as pdf.js has it, its box and its own turn: exactly what renderPdfPageToCanvas draws. null without a document.
  async function pdfPageShape(session,pageNum){
   try{
    const win=viewerWindow(session.reader),app=win&&waive(win.PDFViewerApplication),pdf=app&&waive(app.pdfDocument);
    if(!pdf||typeof pdf.getPage!=='function')return null;
    const number=Math.max(1,Math.min(Number(pdf.numPages)||1,Math.round(Number(pageNum)||1)));
    const page=waive(await waive(pdf).getPage(number));
    const view=Array.from(page&&page.view||[]).map(Number);
    return view.length>=4&&view.slice(0,4).every(Number.isFinite)?{view:view.slice(0,4),rotation:Number(page.rotate)||0}:null;
   }catch(error){log(error);return null;}
  }
  /* The figure drawn again from the PDF at a readable size: {url (JPEG, or PNG when asked), canvas, page, top,
     position}. The cut is measured on the page as pdf.js draws it (its own box and turn), which is what is rendered;
     the structure's box and turn stand in only where pdf.js cannot say. */
  async function captureFigure(session,fig,{png=false}={}){
   const data=sdtNow(session);if(!data||session.destroyed)return null;
   // The page is drawn from the file as it is after each wait: a reload meanwhile would cut another page.
   const gen=session.fileGen||0,sameFile=()=>{try{noteView(session);}catch(_){}return !session.destroyed&&(session.fileGen||0)===gen;};
   const pv=PSt.pageView(data.structure,fig.page);
   const known=pv&&Array.isArray(pv.viewRect)&&pv.viewRect.length>=4?pv.viewRect.map(Number):null;
   const drawn=await pdfPageShape(session,fig.page+1);
   if(!sameFile())return null;
   const view=drawn?drawn.view:known;
   const rect=padRect(fig.rect,view),shape=viewportFor(view||[0,0,612,792],drawn?drawn.rotation:(pv&&pv.rotation||0));
   const f=PSt.pdfToFractions(rect,shape);if(!f||!(f.fx1>f.fx0&&f.fy1>f.fy0))return null;
   // Wide enough that the figure's longer side comes out near SNIP_SIDE pixels.
   const target=Math.round(Math.min(2600,Math.max(900,SNIP_SIDE/Math.max(f.fx1-f.fx0,(f.fy1-f.fy0)*shape.height/shape.width))));
   const full=session.doc.createElementNS(HTML,'canvas');
   const ok=await renderPdfPageToCanvas(session,fig.page+1,full,target,1,{trim:false,keep:false});
   if(!ok||!sameFile()||!(full.width>0&&full.height>0))return null;
   const sx=Math.floor(f.fx0*full.width),sy=Math.floor(f.fy0*full.height),sw=Math.max(1,Math.ceil((f.fx1-f.fx0)*full.width)),sh=Math.max(1,Math.ceil((f.fy1-f.fy0)*full.height));
   const scale=Math.min(1,SNIP_SIDE/Math.max(sw,sh)),out=session.doc.createElementNS(HTML,'canvas');
   out.width=Math.max(1,Math.round(sw*scale));out.height=Math.max(1,Math.round(sh*scale));
   const ctx=out.getContext&&out.getContext('2d');if(!ctx)return null;
   ctx.fillStyle='#fff';ctx.fillRect(0,0,out.width,out.height);
   ctx.drawImage(full,sx,sy,sw,sh,0,0,out.width,out.height);
   try{full.width=full.height=0;}catch(_){}
   let url='';
   if(png)url=String(out.toDataURL('image/png')||'');
   else{const limit=Number(ASSIST.MAX_IMAGE_CHARS)||6000000;for(const quality of [0.9,0.75,0.6]){url=String(out.toDataURL('image/jpeg',quality)||'');if(url.length<=limit)break;}if(url.length>limit)return null;}
   if(!/^data:image\/(?:jpeg|png);base64,/.test(url))return null;
   const round=v=>Math.round(v*1000)/1000;
   return {url,canvas:out,page:fig.page+1,top:figureTop(session,fig),position:{pageIndex:fig.page,rects:[fig.rect.map(round)]}};
  }
  /* 이 그림 설명받기: the card opens by the figure with the picture already in it, then the AI is asked. The hover
     says where the outline is on the reader's screen (info.anchor); without it, the panel works it out. */
  function explainFigure(session,fig,which='primary',info=null){
   if(!fig||session.destroyed)return;
   const quick=quickFigureShot(session,fig,which);
   const anchor=info&&info.anchor||figureClientRect(session,fig,which);
   openInline(session,{kind:'figure',figure:fig,image:{canvas:quick,page:fig.page+1,top:figureTop(session,fig),position:{pageIndex:fig.page,rects:[fig.rect.slice()]}},anchor});
   try{if(figureHover)figureHover.mark(session,fig,which);}catch(error){log(error);}
  }
  /* The figure's picture asked about with the paper's own words on it: its label, caption and the sentences that
     refer to it. The question shown in the card is short; follow-ups go on from the same picture. */
  async function askFigure(session,fig){
   const card=session.inline;if(!card||card.busy||card.root.hidden)return;
   const thread=card.thread,frozen=aiSettings(),word=fig.label||t(FIGURE_TITLE[fig.kind]||'그림 설명');
   const user={role:'user',content:fig.label?T('{0}을(를) 설명해 주세요.',fig.label):t(FIGURE_ASK[fig.kind]||FIGURE_ASK.figure),at:Date.now(),auto:true},answer={role:'assistant',content:'',streaming:true,at:Date.now(),model:frozen.model};
   const token=card.token=TR.token();
   thread.push(user,answer);card.busy=true;inlineLine(session,'');inlineSay(session,t('그림을 읽는 중…'));renderInline(session);
   let timer=null;const refresh=()=>{timer=null;if(!session.destroyed&&card.thread===thread&&!card.root.hidden)renderInlineStreaming(session,answer);};
   try{
    if(!runtime.assist?.available?.())throw Object.assign(new Error(noAIText()),{own:true});
    const shot=await untilCancelled(captureFigure(session,fig),token);
    if(session.destroyed||token.cancelled||card.thread!==thread)throw cancelledError();
    if(!shot)throw Object.assign(new Error('그림을 읽지 못했습니다. PDF가 다 열린 뒤 다시 해 보세요.'),{own:true});
    // The sharper picture takes the quick one's place, and is what a follow-up question carries.
    card.image=Object.assign(card.image||{},shot);
    try{shot.canvas.setAttribute('class','sc-ra-inline-canvas');shot.canvas.setAttribute('role','img');shot.canvas.setAttribute('aria-label',fig.label||word);card.shot.replaceChildren(shot.canvas);card.shot.hidden=false;}catch(_){}
    inlineSay(session,'');
    const data=sdtNow(session),mentions=data?PSt.figureMentions(data.structure,fig):[];
    const messages=[{role:'system',content:PSt.figurePrompt(fig.kind,frozen.language)},
     {role:'user',content:[{type:'image_url',image_url:{url:shot.url}},{type:'text',text:PSt.figureInput(fig,{mentions,title:paperTitle(session)})}]}];
    inlineLine(session,bridgeNotice());
    const text=await runtime.assist.chat(messages,{signal:token,onFinish:f=>{if(f&&f.incomplete)answer.incomplete=f.incomplete;},onDelta:(piece,all)=>{answer.content=all;if(timer===null&&!session.destroyed&&session.doc.defaultView)timer=session.doc.defaultView.setTimeout(refresh,90);}});
    answer.content=PC.splitFollowUps(text).body||text;
    answer.by=answeredBy()||undefined;
   }catch(error){answer.error=describe(error);}
   answer.streaming=false;if(card.token===token){card.busy=false;card.token=null;}
   if(timer!==null){try{session.doc.defaultView.clearTimeout(timer);}catch(_){}}
   if(session.destroyed||card.thread!==thread)return;
   inlineSay(session,'');
   if(!answer.content&&answer.error){for(const m of [answer,user]){const i=thread.indexOf(m);if(i>=0)thread.splice(i,1);}inlineLine(session,answer.error);}
   else if(answer.content&&!answer.error&&lineFree(card))inlineLine(session,answerLine(answer));
   if(answer.content&&!answer.error)keepInline(session,thread);
   renderInline(session);
  }
  /* 이미지 복사: the figure as a picture on the clipboard, the way Zotero's reader copies an image annotation. */
  async function copyFigureImage(session,fig){
   const shot=await captureFigure(session,fig,{png:true});
   if(!shot)throw Object.assign(new Error('그림을 읽지 못했습니다. PDF가 다 열린 뒤 다시 해 보세요.'),{own:true});
   return putImage(shot.url);
  }
  // A PNG data address on the clipboard as a picture (a figure of the paper, an infographic).
  function putImage(url){
   const C=root.Components||globalThis.Components;
   if(!C||!C.classes)return false;
   const bytes=bytesOf(url);
   const tools=C.classes['@mozilla.org/image/tools;1'].getService(C.interfaces.imgITools);
   const transferable=C.classes['@mozilla.org/widget/transferable;1'].createInstance(C.interfaces.nsITransferable);
   const clipboard=C.classes['@mozilla.org/widget/clipboard;1'].getService(C.interfaces.nsIClipboard);
   const image=tools.decodeImageFromArrayBuffer(bytes.buffer,'image/png');
   transferable.init(null);transferable.addDataFlavor('application/x-moz-nativeimage');transferable.setTransferData('application/x-moz-nativeimage',image);
   clipboard.setData(transferable,null,C.interfaces.nsIClipboard.kGlobalClipboard);
   return true;
  }
  /* LaTeX 복사: an equation written out as LaTeX from its picture (the AI reads it), then copied. */
  async function copyFigureLatex(session,fig){
   if(!runtime.assist?.available?.())throw Object.assign(new Error(noAIText()),{own:true});
   const shot=await captureFigure(session,fig);
   if(!shot)throw Object.assign(new Error('수식을 읽지 못했습니다. PDF가 다 열린 뒤 다시 해 보세요.'),{own:true});
   const text=await runtime.assist.chat([{role:'system',content:PSt.latexPrompt()},{role:'user',content:[{type:'image_url',image_url:{url:shot.url}},{type:'text',text:fig.text?'EQUATION TEXT: '+clean(fig.text).slice(0,800):'The equation.'}]}],{});
   const latex=PSt.cleanLatex(text);
   if(!latex)throw Object.assign(new Error('수식을 LaTeX로 옮기지 못했습니다.'),{own:true});
   return copyText(session,latex);
  }

  /* Every body sentence that cites a reference, from the panel's own extraction: what a citation card shows when the
     structure gives no place of its own. Pages counted from 1. The 인용 tab asks the same (reader-figures.js). */
  async function citingSentencesOf(session,ref){
   try{
    const {structured}=await structure(session);
    if(structured&&ref&&FIG&&typeof FIG.citingSentences==='function')return FIG.citingSentences(structured,session.refs||[],ref.id,{partsOf:PC.partsOf,pageBase:PAGE_BASE});
   }catch(error){log(error);}
   return [];
  }
  /* The two switches of the head's menu (그림 설명, 인용 이유 자동 표시): kept with the panel's state, for every paper. The
     modules are made at the end of create(), once everything they borrow exists. */
  let figureHover=null,layoutTr=null,citeCard=null;
  const figureHoverOn=()=>uiState().figureHover!==false;
  const citeAutoOn=()=>uiState().citeAuto!==false;
  const paintAllSwitches=()=>{for(const s of sessions.values())try{paintSwitches(s);}catch(_){}};
  function setFigureHover(session,on){
   if(!session.probing){uiState().figureHover=!!on;persistUI();}
   for(const s of sessions.values()){try{if(figureHover){if(on)figureHover.attach(s);else figureHover.hide(s);}}catch(error){log(error);}}
   paintAllSwitches();
   say(session,on?t('그림·표·수식에 마우스를 올리면 설명 버튼이 나옵니다.'):t('그림 설명 버튼을 껐습니다.'));
  }
  function setCiteAuto(session,on){
   if(!session.probing){uiState().citeAuto=!!on;persistUI();}
   paintAllSwitches();
   say(session,on?t('인용 번호를 누르면 인용 이유를 바로 물어봅니다.'):t('인용 이유는 카드에서 눌러야 물어봅니다.'));
  }
  const layoutMode=session=>{try{return layoutTr?String(layoutTr.mode(session)||'off'):'off';}catch(_){return 'off';}};
  const layoutStatus=session=>{try{return layoutTr&&typeof layoutTr.status==='function'?layoutTr.status(session)||{}:{};}catch(_){return {};}};
  const NO_LAYOUT='이 PDF는 구조를 읽을 수 없어 번역할 수 없습니다.';
  const NO_PAGES='PDF가 열리지 않아 번역할 수 없습니다. 파일이 손상되었을 수 있습니다.';
  // Known not to be there: no structure from Zotero, or a PDF pdf.js has not opened in 20 s (sdt's 'nopages').
  const layoutBlocked=session=>session.sdtState==='none'?NO_LAYOUT:session.sdtState==='nopages'&&!pagesKnown(session)?NO_PAGES:'';
  /* Why a translation could not read the paper, in the panel's words: no structure from Zotero, a PDF that did not open,
     or one still opening. Nothing once the structure is in: then the module's own words say what was missing. */
  const structureReason=session=>session.sdtState==='ready'?'':t(session.sdtState==='none'?NO_LAYOUT:session.sdtState==='nopages'?NO_PAGES:'이 PDF를 아직 여는 중입니다. 잠시 뒤 다시 시도하세요.');
  /* 레이아웃 번역: 나란히 (Zotero's own split, the translation over the right pane), 번역만, or 끔. A press goes to the
     module at once, which waits for the paper's structure itself while the column says 준비하는 중 and the toolbar button
     shows it on; a paper already known to have no structure is told so straight away. */
  async function setLayoutMode(session,mode){
   if(!layoutTr||session.destroyed)return;
   const blocked=mode!=='off'?layoutBlocked(session):'';
   if(blocked){sayVisibly(session,t(blocked),true);paintSwitches(session);paintLayoutButton(session);return;}
   try{await layoutTr.setMode(session,mode,{byPress:true});}catch(error){log(error);sayVisibly(session,describe(error),true);}
   paintSwitches(session);paintLayoutButton(session);
  }
  /* A message the reader must see although the press came from outside the panel (the reader's toolbar, the layout
     control on the page): the panel opens, and unfolds, to say it, as it does for 듣기; a window too narrow to unfold it
     gets the words beside the rail. A self-check's panel is left as it is. */
  function sayVisibly(session,message,isError=false,{anchor=null}={}){
   if(!message||session.destroyed)return;
   if(!session.probing){
    try{if(!session.open)setOpen(session,true,{remember:false});}catch(error){log(error);}
    try{if(session.collapsed)setCollapsed(session,false,{remember:false});}catch(error){log(error);}
   }
   say(session,message,isError);
   if(!session.probing&&session.open&&isFolded(session))railNote(session,message,{isError,anchor});
  }
  /* What the layout translation could not do, or why it stopped: its own control card leaves the page with the mode,
     so its last word is said here, once per attempt. A failure a press asked for opens the panel to say it; one the
     module ran into by itself (after a reload, another target language) and a split the reader closed are only noted,
     so the panel never opens unasked. A structure that could not be had is said as the panel knows it: a PDF Zotero
     could not read gets the way out, one still opening is said to be so. */
  function noteLayoutStatus(session,status){
   // The column says it in its own foot (paintColumnHead).
   if(!status||session.destroyed||session.tcOpen)return;
   // On: a stop for good (no translator, a quota) is noted here too, once; the control card on the page says it as well.
   if(status.mode!=='off'){
    const halted=String(status.error||'');
    if(!halted){session.layoutSaid='';return;}
    if(halted!==session.layoutSaid){session.layoutSaid=halted;say(session,halted,true);}
    return;
   }
   let message=String(status.error||status.notice||'');
   if(status.error&&status.errorCode==='structure')message=structureReason(session)||message;
   if(!message||message===session.layoutSaid)return;
   session.layoutSaid=message;
   if(status.error&&status.byPress)sayVisibly(session,message,true);else say(session,message,!!status.error);
  }
  function paintLayoutButton(session){
   /* The toolbar's 번역 is pressed for the column and for the translation laid out like the original. Its words say what
      a press does now: close what is open, or open the view chosen last (tcView). */
   const on=!!session.tcOpen||layoutMode(session)!=='off';
   const b=session.toolbarState&&session.toolbarState.layout;if(!b)return;
   try{
    b.setAttribute('aria-pressed',String(on));
    b.title=on?t('번역 닫기'):tcView()==='layout'?t('번역: 원문과 같은 배치로 번역을 엽니다'):t('번역: PDF 옆에 이 쪽의 번역을 엽니다');
   }catch(_){session.toolbarState=null;}
  }


  /* ---- open, close, tabs ----------------------------------------------------
     The panel takes its own column: the reader's view containers (#split-view and the React .split-view) end
     where the panel begins, and pdf.js is told to fit again, so the paper is never under the panel. The width is
     the user's (dragged on the left edge, 280 px to half the reader), and the panel folds to a 52 px rail. */
  const docWidth=session=>{try{return Number(session.doc.documentElement.clientWidth)||Number(session.doc.defaultView.innerWidth)||0;}catch(_){return 0;}};
  const viewContainers=session=>{try{return [...session.doc.querySelectorAll('#split-view, .split-view')];}catch(_){return [];}};
  /* What the reader's own sidebar (annotations, thumbnails, outline) takes at the start of the split area.
     Measured without double-counting our own left rail or side-pinned drawer so the left rail sits cleanly
     beside Zotero's sidebar instead of covering it. */
  function sidebarWidth(session){
   const total=docWidth(session),rtl=(()=>{try{return (session.doc.documentElement.getAttribute('dir')||'ltr')==='rtl';}catch(_){return false;}})();
   try{
    const body=session.doc.body;
    if(body&&body.classList&&body.classList.contains('sidebar-open')){
     const bar=session.doc.getElementById('sidebarContainer');
     const br=bar&&rectOf(bar);
     const cap=v=>total>0?Math.min(total,v):v;
     if(br&&br.width>0)return Math.max(0,cap(Math.round(br.width)));
     const cssVar=session.doc.documentElement&&session.doc.documentElement.style&&session.doc.documentElement.style.getPropertyValue('--sidebar-width');
     const px=Number(String(cssVar||'').replace('px',''));
     if(Number.isFinite(px)&&px>0)return Math.max(0,cap(Math.round(px)));
    }
   }catch(_){}
   const ours=Number(session.figPushed)||0;
   for(const node of viewContainers(session)){
    let r=null;try{r=node.getBoundingClientRect&&node.getBoundingClientRect();}catch(_){r=null;}
    if(!r||!(r.width>0||r.left>0||r.right>0))continue;
    const side=rtl?total-Number(r.right):Number(r.left);
    if(Number.isFinite(side))return Math.max(0,Math.min(total,side-ours));
   }
   return 0;
  }
  /* The widest the panel may be: half the reader, and never so wide that the PDF gets less than MIN_PDF. */
  function maxPanelWidth(session){
   const total=docWidth(session);if(!(total>0))return Infinity;
   // The figure column (and any side-pinned drawer) at the other end, and the translation column beside the panel,
   // are not this panel's room to take: a window too narrow for both folds the panel to its rail.
   return Math.min(Math.floor(total*0.5),total-sidebarWidth(session)-(Number(session.figPushed)||0)-columnW(session)-MIN_PDF);
  }
  function panelWidth(session){
   const saved=Number(uiState().width)||WIDTH,max=maxPanelWidth(session);
   return Math.round(Math.min(Math.max(MIN_WIDTH,max),Math.max(MIN_WIDTH,saved)));
  }
  /* Folded: by the user, or by the window when even the narrowest panel would leave the PDF under MIN_PDF. The
     second is not remembered and undoes itself when the room comes back. */
  const isFolded=session=>!!(session.collapsed||session.autoFolded);
  /* Beside the paper (the end of the reader) or under it (its foot), as the reader picked on the rail (setDock). */
  const atBottom=session=>(session.dock||uiState().dock||'end')==='bottom';
  const occupied=session=>!session.open||atBottom(session)?0:isFolded(session)?RAIL_WIDTH:panelWidth(session);
  // The reader's own strip under its views (--bottom-placeholder-height), which the panel stands on.
  function bottomGap(session){
   try{const v=Number.parseFloat(session.doc.defaultView.getComputedStyle(session.ui.root).getPropertyValue('bottom'));if(Number.isFinite(v)&&v>=0)return v;}catch(_){}
   return 50;
  }
  /* The tallest the panel may be at the foot: under two thirds of the reader's height, and never so tall that the paper
     (with a drawer of pinned figures over the panel) gets less than MIN_PDF_H. */
  function maxPanelHeight(session){
   const vh=viewHeight(session);if(!(vh>0))return Infinity;
   const room=vh-TOP-bottomGap(session);
   return Math.min(Math.floor(room*0.62),room-bottomPinH(session)-MIN_PDF_H);
  }
  function panelHeight(session){
   const saved=Number(uiState().height)||BOTTOM_H,max=maxPanelHeight(session);
   return Math.round(Math.min(Math.max(BOTTOM_MIN,max),Math.max(BOTTOM_MIN,saved)));
  }
  const occupiedBottom=session=>!session.open||!atBottom(session)?0:isFolded(session)?STRIP_H:panelHeight(session);
  const bottomPinH=session=>!session.destroyed&&hasBottomPin(session)?pinBottomHeight(session):0;
  /* Where the panel stands, on its root and on what turns with it: at the foot of the reader the rail is a strip along
     its top with the tabs across it, and the edge to drag is the top one (reader-assist.css [data-dock="bottom"]). */
  function paintDock(session){
   const ui=session.ui,bottom=atBottom(session);if(!ui||!ui.root)return;
   ui.root.setAttribute('data-dock',bottom?'bottom':'end');
   try{
    ui.root.style.setProperty('--sc-ra-h',(isFolded(session)?STRIP_H:panelHeight(session))+'px');
    // Under the paper only: the reader's sidebar, the figure column and a side drawer of pins keep their full height.
    ui.root.style.setProperty('--sc-ra-start',Math.round(sidebarWidth(session)+(Number(session.figPushed)||0))+'px');
   }catch(_){}
   if(ui.tabBar)ui.tabBar.setAttribute('aria-orientation',bottom?'horizontal':'vertical');
   if(ui.resizer){
    ui.resizer.setAttribute('aria-orientation',bottom?'horizontal':'vertical');
    ui.resizer.setAttribute('aria-label',t(bottom?'패널 높이 조절':'패널 너비 조절'));ui.resizer.title=t(bottom?'끌어서 패널 높이 조절':'끌어서 패널 너비 조절');
   }
   const b=ui.dockBtn;
   if(b){const label=t(bottom?'패널을 오른쪽에 놓기':'패널을 아래에 놓기');b.title=label;b.setAttribute('aria-label',label);b.replaceChildren(icon(session.doc,bottom?'dockEnd':'dockBottom'));}
  }
  /* The rail's button that moves the panel under the paper and back. Remembered for every paper (not by a self-check),
     and the reader's other tabs follow it on their next look (layoutNeedsSync). */
  function setDock(session,where){
   const next=where==='bottom'?'bottom':'end';
   if((atBottom(session)?'bottom':'end')===next)return;
   // A probe's move is its own; the reader's is everyone's, so no tab holds on to the old place.
   if(session.probing)session.dock=next;
   else{delete session.dock;uiState().dock=next;persistUI();}
   hideRailNote(session);
   if(session.figOpen||hasPins(session))applyFigureLayout(session,{forceSettle:true});
   else applyLayout(session,undefined,{forceSettle:true});
   slideAll(session);
  }
  const anyHorizontalColumn=session=>!!(session.open||session.figOpen||hasSidePin(session));
  /* Making the paper's own frame narrower, so the panel stands beside it instead of over it.
     inset-inline-end is what Zotero's context pane uses, and it only narrows a view that is positioned; a view
     laid out in flow ignores it and the paper stays under the panel, which is what the reader saw. So each way
     is applied and then measured, and the first one that really moves the view's right edge is kept for the
     session; the measurement runs again when the slide has settled, in case the first answer was the animation. */
  const PUSH_PROPS=['inset-inline-end','margin-inline-end','width','max-width'];
  const PUSH_WAYS=[
   {name:'inset',props:{'inset-inline-end':w=>w+'px'}},
   {name:'margin',props:{'margin-inline-end':w=>w+'px'}},
   {name:'width',props:{'width':w=>`calc(100% - ${w}px)`,'max-width':w=>`calc(100% - ${w}px)`}}
  ];
  function rememberLayout(session,node){
   if(!session.layoutOriginal)session.layoutOriginal=new Map();
   if(session.layoutOriginal.has(node))return;
   const saved={};
   for(const prop of PUSH_PROPS)saved[prop]={value:node.style.getPropertyValue(prop),priority:typeof node.style.getPropertyPriority==='function'?node.style.getPropertyPriority(prop):''};
   session.layoutOriginal.set(node,saved);
  }
  function restoreLayout(session,node,props){
   const saved=session.layoutOriginal&&session.layoutOriginal.get(node);if(!saved)return;
   for(const prop of props){const o=saved[prop];if(o&&o.value)node.style.setProperty(prop,o.value,o.priority);else node.style.removeProperty(prop);}
  }
  function applyWay(session,way,w){
   for(const node of viewContainers(session)){
    if(!node.style)continue;
    rememberLayout(session,node);
    restoreLayout(session,node,PUSH_PROPS.filter(prop=>!(prop in way.props)));
    for(const prop of Object.keys(way.props))node.style.setProperty(prop,way.props[prop](w),'important');
   }
  }
  /* Whether every view container now ends at or before the panel: true, false, or null when nothing in this
     document can be measured (a reader that has not been laid out yet), where the first way is kept. */
  function pushedAside(session,w){
   const total=docWidth(session);let seen=false;
   if(!(total>0))return null;
   for(const node of viewContainers(session)){
    const r=rectOf(node);if(!r||!(r.width>0))continue;
    seen=true;if(r.right>total-w+2)return false;
   }
   return seen?true:null;
  }
  /* The ways in the order to try: the one that worked for this session first. */
  const pushOrder=session=>{
   const at=session.pushWay?PUSH_WAYS.findIndex(way=>way.name===session.pushWay):-1;
   return at>0?[PUSH_WAYS[at],...PUSH_WAYS.filter((_,i)=>i!==at)]:PUSH_WAYS;
  };
  /* Narrow the view to leave w for the panel, trying each way until the measurement agrees. While the slide runs
     the measured edge is still on its way, so the transition is put on only after a way has been chosen. */
  function pushViews(session,w,{measure=true,keepTransition=false}={}){
   if(!(w>0)){
    for(const node of viewContainers(session)){
     if(!node.style)continue;
     if(!keepTransition)try{node.style.removeProperty('transition');}catch(_){}
     restoreLayout(session,node,PUSH_PROPS);
    }
    session.layoutOriginal=null;session.pushedWidth=0;return true;
   }
   if(!keepTransition)for(const node of viewContainers(session))if(node.style)try{node.style.removeProperty('transition');}catch(_){}
   let ok=false;
   for(const way of pushOrder(session)){
    applyWay(session,way,w);
    const told=measure?pushedAside(session,w):true;
    // Nothing to measure: the first way stays, and checkColumn looks again once the reader has been laid out.
    if(told===null){session.pushWay=session.pushWay||way.name;ok=true;break;}
    if(told){session.pushWay=way.name;ok=true;break;}
   }
   // None of them could be shown to work: keep the way Zotero's own context pane uses and let checkColumn look again.
   if(!ok){session.pushWay=null;applyWay(session,PUSH_WAYS[0],w);}
   session.pushedWidth=w;session.pushOK=ok;
   return ok;
  }
  /* Freeze iframe pointer capture & disable layout CSS transitions while the user drags a resizer
     so mouse sweeps never snag on the PDF iframe and panels track the cursor 1:1 at 60fps. */
  function setDragging(session,on){
   const next=!!on;
   if(session.resizing===next)return;
   session.resizing=next;
   const core=coreOf(session.reader);
   for(const view of [core&&core._primaryView,core&&core._secondaryView]){
    try{
     const fr=view&&waive(view)._iframe;
     if(fr&&fr.style){if(next)fr.style.pointerEvents='none';else fr.style.removeProperty('pointer-events');}
    }catch(_){}
   }
   for(const node of [session.ui&&session.ui.root,session.ui&&session.ui.tc&&session.ui.tc.root,session.fig&&session.fig.root,session.pin&&session.pin.root]){
    if(node)try{if(next)node.setAttribute('data-dragging','true');else node.removeAttribute('data-dragging');}catch(_){}
   }
   if(next){
    for(const node of viewContainers(session))if(node.style)try{node.style.removeProperty('transition');}catch(_){}
   }
  }
  function applyLayout(session,open,{forceSettle=false}={}){
   if(open!==undefined)session.open=!!open;
   const bottom=atBottom(session);
   // Folded by the window: too narrow for the panel beside the paper, or, at its foot, too short for it under the paper.
   session.autoFolded=!!(session.open&&!session.collapsed&&(bottom?maxPanelHeight(session)<BOTTOM_MIN:maxPanelWidth(session)<MIN_WIDTH));
   const w=endWidth(session),h=occupiedBottom(session),root_=session.ui.root;
   const dragging=!!session.resizing;
   const moved=session.appliedWidth!==undefined&&session.appliedWidth!==w||session.appliedHeight!==undefined&&session.appliedHeight!==h;
   // A self-check probe measures where the panel ends up, so it opens without the slide.
   const moving=!dragging&&moved&&(session.allowSlide||(!session.probing&&!probing))&&!reducedMotion(session);
   const was=session.appliedWidth,wasH=session.appliedHeight;
   session.appliedWidth=w;session.appliedHeight=h;
   const changed=was!==w||wasH!==h;
   session.lastDocW=docWidth(session);session.lastDocH=viewHeight(session);
   session.lastSidebarW=sidebarWidth(session);
   if(changed||forceSettle){
    if(!dragging)session.ownLayoutUntil=Date.now()+(moving?SLIDE_MS+140:120);
    // Read before the column moves: how the paper was zoomed, and whether it fitted, is what closing restores.
    if((w>0||anyHorizontalColumn(session))&&!session.zoomAdjusted)try{noteZoom(session);}catch(error){log(error);}
    session.fitPending=anyHorizontalColumn(session)||forceSettle;
   }
   if(!dragging&&changed)try{writeReport(session,'open',`${new Date().toISOString()} open=${session.open?1:0} panel=${occupied(session)} column=${columnW(session)} end=${w} was=${was===undefined?'-':was} total=${Math.round(docWidth(session))} folded=${isFolded(session)?1:0} way=${session.pushWay||'none'}`);}catch(error){log(error);}
   try{slidePanel(session,root_,moving);}catch(error){log(error);}
   root_.setAttribute('data-collapsed',String(isFolded(session)));
   try{root_.style.setProperty('--sc-ra-w',(isFolded(session)?RAIL_WIDTH:panelWidth(session))+'px');}catch(_){}
   paintDock(session);
   positionColumn(session);
   // The words beside the rail were for a folded panel: unfolded, or closed, they go.
   if(!session.open||!isFolded(session))hideRailNote(session);
   // The rail's fold button says what it will do, and why the panel is folded when the window did it.
   const fold=session.ui.fold;
   if(fold)try{
    const folded=isFolded(session),label=session.autoFolded?autoFoldNote(session):folded?t('패널 펼치기'):t('패널 접기');
    fold.title=label;fold.setAttribute('aria-label',folded?t('패널 펼치기'):t('패널 접기'));fold.setAttribute('aria-expanded',String(!folded));
    // At the foot of the reader the panel folds down to its strip, and unfolds back up.
    fold.replaceChildren(icon(session.doc,bottom?(folded?'foldUp':'foldDown'):(folded?'expand':'collapse')));
   }catch(_){}
   if(moving&&!(w>0)){
    for(const node of viewContainers(session))if(node.style)try{node.style.setProperty('transition',SLIDE_PROPS);}catch(_){}
    for(const node of viewContainers(session))rectOf(node);
    pushViews(session,0,{keepTransition:true});
   }else{
    pushViews(session,w,{measure:!dragging});
    if(moving&&w>0){
     const way=PUSH_WAYS.find(x=>x.name===session.pushWay)||PUSH_WAYS[0];
     applyWay(session,way,Math.max(0,Number(was)||0));
     for(const node of viewContainers(session))rectOf(node);
     for(const node of viewContainers(session))if(node.style)try{node.style.setProperty('transition',SLIDE_PROPS);}catch(_){}
     applyWay(session,way,w);
    }
   }
   // At the foot of the reader the paper's frame ends over the panel, and over a drawer of pinned figures on top of it.
   pushViewsBottom(session,bottomPinH(session)+h);
   try{positionPinDrawer(session);}catch(error){log(error);}
   if(!dragging&&(changed||forceSettle)){
    settleLater(session,anyHorizontalColumn(session),moving);
    if(moving)try{clearSlide(session);}catch(error){log(error);}
   }
   if(!dragging){
    // Which controls can be reached changes with these alone; walking them all at every step of a resize grew with the conversation.
    const reach=[session.open,isFolded(session),columnW(session)>0].join();
    if(changed||session.reach!==reach){session.reach=reach;try{tabstops(session);}catch(error){log(error);}}
    // The pills sit by measurement, so they are placed again once the panel has its new width.
    try{const tm=layoutTimers(session);if(tm)tm.set(()=>{if(!session.destroyed){slideAll(session);refitAsk(session);}},(moving?SLIDE_MS:0)+40);}catch(_){}
   }
  }
  /* Hidden tabs/windows have their content-window setTimeout throttled past 1 s by Gecko, so layout
     timers (refit, slide cleanup) use the unthrottled chrome timer whenever session.doc.hidden is true. */
  function layoutTimers(session){
   try{if(session&&session.doc&&session.doc.hidden&&typeof setTimeout==='function'&&typeof clearTimeout==='function')return {set:setTimeout,clear:clearTimeout};}catch(_){}
   try{const w=session&&session.doc&&session.doc.defaultView;if(w&&w.setTimeout)return {set:(fn,ms)=>w.setTimeout(fn,ms),clear:id=>w.clearTimeout(id)};}catch(_){}
   return typeof setTimeout==='function'&&typeof clearTimeout==='function'?{set:setTimeout,clear:clearTimeout}:null;
  }
  function clearLayoutHandle(entry){
   if(!entry)return;
   try{entry.clear(entry.id);}catch(_){}
  }
  /* The paper is told to follow the panel, the left rail, the pin drawer, Zotero's own right context pane,
     or a window resize. Two-pass settling guarantees that once layout & CSS transitions settle, pdf.js re-lays out
     and centres the page cleanly in the remaining room without firing redundant bounce repaints. */
  function settleLater(session,open,moving){
   const narrowed=open;
   const tm=layoutTimers(session);
   if(!tm||session.destroyed)return;
   if(session.settleTimers)for(const entry of session.settleTimers)clearLayoutHandle(entry);
   session.settledRoom=0;
   const base=moving?SLIDE_MS:0;
   const when=moving?[base+25,base+240]:[0,160];
   const last=when[when.length-1];
   session.settleTimers=when.map(delay=>({clear:tm.clear,id:tm.set(()=>{
    if(session.destroyed||session.resizing)return;
    settlePage(session,narrowed,delay===last);
   },delay)}));
  }
  function settlePage(session,narrowed,last){
   const active=!!(narrowed||anyHorizontalColumn(session));
   const willFit=session.fitPending||!active;
   const roomBefore=viewRoom(session);
   // If pass 1 already converged at the exact same room width, skip redundant pdf.js refit on pass 2.
   const alreadySettled=last&&!session.fitPending&&session.settledRoom>0&&roomBefore>0&&Math.abs(roomBefore-session.settledRoom)<=2;
   if(!alreadySettled){
    const didNamed=refitNow(session);
    /* Only while a width change is settling: a zoom the reader sets while everything stands still stays theirs. */
    if(willFit)try{fitPage(session,active,{namedDone:didNamed});}catch(error){log(error);}
    try{centrePage(session);}catch(error){log(error);}
   }
   const roomAfter=viewRoom(session)||roomBefore||session.lastRoom||0;
   session.lastRoom=roomAfter;
   if(!last&&roomAfter>0)session.settledRoom=roomAfter;
   if(!last)return;
   session.fitPending=false;
   if(session.open)try{checkColumn(session,endWidth(session));}catch(error){log(error);}
  }
  /* Centre the page inside its remaining column. pdf.js uses align-items:safe center, which centres a page
     that fits (when scrollLeft is 0) and left-aligns one that overflows; setting scrollLeft to half the
     overflow keeps the middle of the page over the middle of the column. */
  function centrePage(session){
   try{
    const app=waive(viewerWindow(session.reader)?.PDFViewerApplication),pv=app&&waive(app.pdfViewer),c=pv&&waive(pv.container);
    if(!c)return false;
    const over=Math.max(0,(Number(c.scrollWidth)||0)-(Number(c.clientWidth)||0));
    const want=Math.round(over/2);
    if(Math.abs((Number(c.scrollLeft)||0)-want)>1)c.scrollLeft=want;
    return true;
   }catch(error){log(error);return false;}
  }
  function viewRoom(session){
   try{const v=waive(viewOf(session.reader)),c=v&&v._container,w=c?Number(c.clientWidth)||0:0;if(w>0)return w;}catch(_){}
   for(const node of viewContainers(session)){const r=rectOf(node);if(r&&r.width>0)return Math.round(r.width);}
   return 0;
  }
  function zoomState(session){
   try{
    const app=waive(viewerWindow(session.reader)?.PDFViewerApplication),pv=app&&waive(app.pdfViewer),c=pv&&waive(pv.container);
    if(!pv||!c)return null;
    const page=c.querySelector('.page');const width=page?page.getBoundingClientRect().width:0;
    // The smaller of the two: pdf.js's is the narrower one once it has caught up (it leaves out the scrollbar),
    // and ours is the narrower one while it has not.
    const inner=Number(c.clientWidth)||0,outer=viewRoom(session);
    return {pv,value:String(pv.currentScaleValue),scale:Number(pv.currentScale)||0,page:width,room:outer>0?(inner>0?Math.min(inner,outer):outer):inner};
   }catch(_){return null;}
  }
  /* Only live-refitting named modes (page-width, page-fit, auto) recalculate automatically in pdf.js.
     page-actual is fixed at 1.0, so it is scaled down responsively when the column narrows past it. */
  const LIVE_NAMED_ZOOM=/^(?:page-width|page-fit|auto)$/;
  function noteZoom(session){
   const z=zoomState(session);
   session.zoomBefore=z&&!LIVE_NAMED_ZOOM.test(z.value)?{value:z.value,scale:z.scale,fitted:z.page>0&&z.page<=z.room}:null;
  }
  /* Re-apply a live named zoom (page-width, page-fit, auto) cleanly. If pdf.js's inner container width
     still lags behind the outer view box (e.g., hidden window or mid-resize), temporarily bridge
     container.style.width to the outer width for the synchronous #setScale calculation, then restore. */
  function applyNamedScale(pv,scale,outer){
   if(!pv||typeof scale!=='string'||!LIVE_NAMED_ZOOM.test(scale))return;
   const c=waive(pv.container);
   let pinned=false,prevW='',prevPrio='';
   try{
    if(c&&c.style&&outer>0){
     const inner=Number(c.clientWidth)||0;
     if(inner>outer+2||(inner>0&&inner<outer-24)){
      prevW=c.style.getPropertyValue?c.style.getPropertyValue('width'):String(c.style.width||'');
      prevPrio=c.style.getPropertyPriority?c.style.getPropertyPriority('width'):'';
      if(c.style.setProperty)c.style.setProperty('width',Math.round(outer)+'px','important');
      else c.style.width=Math.round(outer)+'px';
      void c.clientWidth;
      pinned=true;
     }
    }
    pv.currentScaleValue=scale;
    if(typeof pv.update==='function')try{pv.update();}catch(_){}
   }finally{
    if(pinned&&c&&c.style){
     try{
      if(prevW){if(c.style.setProperty)c.style.setProperty('width',prevW,prevPrio);else c.style.width=prevW;}
      else if(c.style.removeProperty)c.style.removeProperty('width');
      else c.style.width='';
     }catch(_){}
    }
   }
  }
  function fitPage(session,narrowed,{namedDone=false}={}){
   const z=zoomState(session);
   // A reader restored into a window that is not on screen lays nothing out: fit it when pdf.js first paints.
   if(!z||!(z.room>0)||!(z.page>0)){if(narrowed&&anyHorizontalColumn(session))session.fitPending=true;return;}
   const MARGIN=24;
   if(narrowed){
    if(LIVE_NAMED_ZOOM.test(z.value)){if(!namedDone)try{applyNamedScale(z.pv,z.value,viewRoom(session));}catch(error){log(error);}return;}
    const prev=session.zoomAdjusted;
    if(z.page>z.room-1){
     const scale=Math.max(0.25,z.scale*(z.room-MARGIN)/z.page);
     if(Math.abs(scale-z.scale)<1e-3)return;
     const from=prev?prev.from:(session.zoomBefore&&session.zoomBefore.value)||z.value;
     const fromScale=prev?prev.fromScale:(session.zoomBefore&&session.zoomBefore.scale)||z.scale;
     try{z.pv.currentScale=scale;session.zoomAdjusted={from,fromScale,to:scale};}catch(error){log(error);}
     return;
    }
    // Room grew again while a panel is still open (e.g., user dragged panel narrower): expand back up to original scale.
    if(prev&&Math.abs(z.scale-prev.to)<1e-2&&z.scale<prev.fromScale-1e-3){
     const target=Math.min(prev.fromScale,Math.max(0.25,z.scale*(z.room-MARGIN)/z.page));
     if(Math.abs(target-z.scale)>=1e-3){
      try{
       if(Math.abs(target-prev.fromScale)<1e-3){z.pv.currentScaleValue=prev.from;session.zoomAdjusted=null;}
       else{z.pv.currentScale=target;session.zoomAdjusted={...prev,to:target};}
      }catch(error){log(error);}
     }
    }
   }else{
    const a=session.zoomAdjusted;session.zoomAdjusted=null;session.zoomBefore=null;
    if(!a){
     if(!namedDone&&LIVE_NAMED_ZOOM.test(z.value))try{applyNamedScale(z.pv,z.value,viewRoom(session));}catch(error){log(error);}
     return;
    }
    if(Math.abs(z.scale-a.to)<1e-2)try{z.pv.currentScaleValue=a.from;}catch(error){log(error);}
   }
  }
  /* Watch the reader's own view container and body classes for ANY external resize — Zotero's right context
     pane opening/closing, Zotero's left sidebar toggling/resizing, or the window resizing — even when our
     Paper Assistant is closed, so the PDF always shrinks and re-centres responsively. */
  function watchContainerResize(session){
   const win=session.doc&&session.doc.defaultView;if(!win)return;
   const onRoomChange=()=>{
    if(session.destroyed||session.resizing)return;
    try{syncSidebarOffset(session);}catch(_){}
    // Ignore our own panel slide transitions so they never feed back into a recursive resize storm.
    if(Date.now()<(session.ownLayoutUntil||0))return;
    const room=viewRoom(session);
    if(!(room>0))return;
    const prev=Number(session.lastRoom)||0;
    if(prev>0&&Math.abs(room-prev)<3)return;
    session.lastRoom=room;
    if(!(prev>0))return;
    const shrank=room<prev;
    if(shrank&&!session.zoomAdjusted)try{noteZoom(session);}catch(_){}
    session.fitPending=true;
    settleLater(session,shrank||anyHorizontalColumn(session),false);
   };
   if(typeof win.ResizeObserver==='function'){
    try{
     const ro=new win.ResizeObserver(()=>{
      if(session.destroyed||session.resizing)return;
      if(session.roTimer)try{win.clearTimeout(session.roTimer);}catch(_){}
      session.roTimer=win.setTimeout(()=>{session.roTimer=null;onRoomChange();},70);
     });
     for(const node of viewContainers(session))ro.observe(node);
     const bar=session.doc.getElementById('sidebarContainer');if(bar)ro.observe(bar);
     session.resizeObserver=ro;
    }catch(_){}
   }
   if(typeof win.MutationObserver==='function'&&session.doc.body){
    try{
     const mo=new win.MutationObserver(()=>{if(!session.destroyed&&!session.resizing){syncSidebarOffset(session);onRoomChange();}});
     mo.observe(session.doc.body,{attributes:true,attributeFilter:['class']});
     session.bodyObserver=mo;
    }catch(_){}
   }
   session.lastRoom=viewRoom(session)||0;
  }
  function syncSidebarOffset(session){
   const sw=sidebarWidth(session);
   if(session.fig&&session.fig.root)try{session.fig.root.style.setProperty('--sc-sidebar-w',sw+'px');}catch(_){}
   try{positionPinDrawer(session);}catch(_){}
  }

  /* ---- 왼쪽 내비게이터 레일 (그림·표 / 참고문헌 / 목차) + 분할 고정 + 확대 모달 ----
     Inspired by Manuscript AI Studio's paper navigator:
     - Left rail sits cleanly next to Zotero's sidebar (never covering it) and narrows #split-view.
     - Tabs: Figures & Tables (grouped cards with lazy thumbnails + active preview), References
       (searchable, sortable by number or citation count, expandable with in-text page chips),
       and Outline (clickable section headings with current-section highlight).
     - Pin Drawer: pin up to 6 figures/tables in a resizable bottom or side split with zoom/pan.
     - Lightbox: crisp full-screen figure modal with wheel-zoom, drag-pan, dblclick, ←/→, Esc. */
  const FIG_WIDTH=440,FIG_MIN=280,PIN_SIDE_W=480,PIN_SIDE_MIN=280,PIN_BOT_H=400,PIN_BOT_MIN=180,MAX_PINS=6;
  const START_PROP='margin-inline-start',BOTTOM_PROP='margin-bottom';
  const figState=()=>{const s=uiState();if(!s.fig||typeof s.fig!=='object')s.fig={};return s.fig;};
  const validFigTab=id=>id==='refs'||id==='outline'?id:'figures';
  const pinMode=session=>session.pinMode||(figState().pinMode==='side'?'side':'bottom');
  const hasPins=session=>!!(session.pins&&session.pins.length);
  const hasSidePin=session=>hasPins(session)&&pinMode(session)==='side';
  const hasBottomPin=session=>hasPins(session)&&pinMode(session)==='bottom';

  function openExternalURL(url){
   if(!url)return;
   try{if(typeof Z.launchURL==='function'){Z.launchURL(url);return;}}catch(error){log(error);}
   try{root.open&&root.open(url,'_blank');}catch(_){}
  }
  function setReturnPage(session,page){
   const n=Number(page)||0;
   session.returnPage=n>0?n:null;
   const fig=session.fig;if(!fig||!fig.returnBar)return;
   fig.returnBar.hidden=!(n>0);
   if(n>0&&fig.returnBtn){
    const label=T('p.{0}으로 돌아가기',n);
    const txt=fig.returnBtn.querySelector('.sc-ra-btn-text');
    if(txt)txt.textContent=label;
    fig.returnBtn.setAttribute('aria-label',label);
    fig.returnBtn.title=label;
   }
  }
  function jumpWithReturn(session,page,rects){
   // A page of a list read before a reload this press is the first to see: the list goes (forgetText), the jump too.
   try{if(noteView(session))return;}catch(error){log(error);}
   const here=currentPage(session.reader),target=Number(page)||0;
   if(here&&target&&here!==target)setReturnPage(session,here);
   goToPage(session,page,rects);
  }
  function syncFigureSearchClear(session){
   const fig=session.fig;if(!fig||!fig.searchClear||!fig.search)return;
   fig.searchClear.hidden=!fig.search.value;
  }

  function figMaxWidth(session){
   const total=docWidth(session);if(!(total>0))return FIG_WIDTH;
   const pinSide=hasSidePin(session)?Math.max(PIN_SIDE_MIN,Number(figState().pinW)||PIN_SIDE_W):0;
   return Math.max(FIG_MIN,Math.min(Math.floor(total*0.48),total-sidebarWidth(session)-endWidth(session)-pinSide-MIN_PDF));
  }
  function figWidth(session){
   const saved=Number(figState().width)||FIG_WIDTH;
   return Math.round(Math.min(Math.max(FIG_MIN,figMaxWidth(session)),Math.max(FIG_MIN,saved)));
  }
  function pinSideWidth(session){
   const total=docWidth(session),saved=Number(figState().pinW)||PIN_SIDE_W;
   const railW=session.figOpen?figWidth(session):0;
   const max=total>0?Math.max(PIN_SIDE_MIN,Math.min(Math.floor(total*0.48),total-sidebarWidth(session)-railW-endWidth(session)-MIN_PDF)):PIN_SIDE_W;
   return Math.round(Math.min(max,Math.max(PIN_SIDE_MIN,saved)));
  }
  function pinBottomHeight(session){
   const vh=(()=>{try{return Number(session.doc.documentElement.clientHeight)||Number(session.doc.defaultView.innerHeight)||900;}catch(_){return 900;}})();
   const saved=Number(figState().pinH)||PIN_BOT_H;
   const max=Math.max(PIN_BOT_MIN,Math.floor((vh-80)*0.70));
   return Math.round(Math.min(max,Math.max(PIN_BOT_MIN,saved)));
  }
  function pushViewsStart(session,w){
   for(const node of viewContainers(session)){
    if(!node.style)continue;
    if(!session.figOriginal)session.figOriginal=new Map();
    if(!session.figOriginal.has(node)){
     let value='',priority='';
     try{value=node.style.getPropertyValue(START_PROP);priority=typeof node.style.getPropertyPriority==='function'?node.style.getPropertyPriority(START_PROP):'';}catch(_){}
     session.figOriginal.set(node,{value,priority});
    }
    try{
     if(w>0)node.style.setProperty(START_PROP,w+'px','important');
     else{const o=session.figOriginal.get(node);if(o&&o.value)node.style.setProperty(START_PROP,o.value,o.priority);else node.style.removeProperty(START_PROP);}
    }catch(error){log(error);}
   }
   if(!(w>0))session.figOriginal=null;
   session.figPushed=w>0?w:0;
  }
  function pushViewsBottom(session,h){
   for(const node of viewContainers(session)){
    if(!node.style)continue;
    if(!session.pinBottomOriginal)session.pinBottomOriginal=new Map();
    if(!session.pinBottomOriginal.has(node)){
     let value='',priority='';
     try{value=node.style.getPropertyValue(BOTTOM_PROP);priority=typeof node.style.getPropertyPriority==='function'?node.style.getPropertyPriority(BOTTOM_PROP):'';}catch(_){}
     session.pinBottomOriginal.set(node,{value,priority});
    }
    try{
     if(h>0)node.style.setProperty(BOTTOM_PROP,h+'px','important');
     else{const o=session.pinBottomOriginal.get(node);if(o&&o.value)node.style.setProperty(BOTTOM_PROP,o.value,o.priority);else node.style.removeProperty(BOTTOM_PROP);}
    }catch(error){log(error);}
   }
   if(!(h>0))session.pinBottomOriginal=null;
   session.pinBottomPushed=h>0?h:0;
  }
  function positionPinDrawer(session){
   const pin=session.pin;if(!pin||!pin.root)return;
   const on=hasPins(session)&&!session.destroyed;
   pin.root.hidden=!on;
   if(!on)return;
   const mode=pinMode(session);
   pin.root.setAttribute('data-mode',mode);
   const sw=sidebarWidth(session),railW=session.figOpen?figWidth(session):0,endW=endWidth(session);
   if(mode==='side'){
    pin.root.style.setProperty('--sc-pin-start',(sw+railW)+'px');
    pin.root.style.setProperty('--sc-pin-w',pinSideWidth(session)+'px');
    pin.root.style.removeProperty('--sc-pin-end');
    pin.root.style.removeProperty('--sc-pin-h');
    pin.root.style.removeProperty('--sc-pin-lift');
   }else{
    pin.root.style.setProperty('--sc-pin-start',(sw+railW)+'px');
    pin.root.style.setProperty('--sc-pin-end',endW+'px');
    pin.root.style.setProperty('--sc-pin-h',pinBottomHeight(session)+'px');
    // On top of the panel when the panel is at the foot too.
    pin.root.style.setProperty('--sc-pin-lift',occupiedBottom(session)+'px');
    pin.root.style.removeProperty('--sc-pin-w');
   }
  }
  function slideFigurePane(session,root_,on,moving){
   if(!root_)return;
   const tm=layoutTimers(session),rtl=(()=>{try{return (session.doc.documentElement.getAttribute('dir')||'ltr')==='rtl';}catch(_){return false;}})();
   const away=`translateX(${rtl?'':'-'}100%)`;
   if(session.figSlideHide){clearLayoutHandle(session.figSlideHide);session.figSlideHide=null;}
   if(on){
    const wasHidden=root_.hidden;root_.hidden=false;
    if(moving&&wasHidden){
     root_.style.transition='none';root_.style.transform=away;
     void root_.getBoundingClientRect();
     root_.style.transition=`transform ${SLIDE_MS}ms ${SLIDE_EASE}`;root_.style.transform='';
    }else{try{root_.style.removeProperty('transition');}catch(_){}root_.style.transform='';}
   }else if(moving&&!root_.hidden&&tm){
    root_.style.transition=`transform ${SLIDE_MS}ms ${SLIDE_EASE}`;root_.style.transform=away;
    session.figSlideHide={clear:tm.clear,id:tm.set(()=>{session.figSlideHide=null;if(!session.figOpen){root_.hidden=true;root_.style.transform='';}},SLIDE_MS)};
   }else{try{root_.style.removeProperty('transition');}catch(_){}root_.hidden=true;root_.style.transform='';}
  }
  function applyFigureLayout(session,{forceSettle=false}={}){
   const on=!!(session.figOpen&&!session.destroyed);
   const dragging=!!session.resizing;
   const railW=on?figWidth(session):0;
   const sidePinW=(!session.destroyed&&hasSidePin(session))?pinSideWidth(session):0;
   const botPinH=(!session.destroyed&&hasBottomPin(session))?pinBottomHeight(session):0;
   const startTotal=railW+sidePinW,botTotal=botPinH+occupiedBottom(session);
   const wasStart=Number(session.figPushed)||0;
   const wasBot=Number(session.pinBottomPushed)||0;
   const changed=startTotal!==wasStart||botTotal!==wasBot;
   const moving=!dragging&&changed&&!session.probing&&!probing&&!reducedMotion(session);
   const root_=session.fig&&session.fig.root;
   if(root_){
    try{root_.style.setProperty('--sc-fig-w',(railW||figWidth(session))+'px');root_.style.setProperty('--sc-sidebar-w',sidebarWidth(session)+'px');}catch(_){}
    slideFigurePane(session,root_,on,moving);
   }
   session.lastDocW=docWidth(session);
   session.lastSidebarW=sidebarWidth(session);
   if((startTotal>0||botPinH>0)&&!session.zoomAdjusted&&wasStart===0)try{noteZoom(session);}catch(error){log(error);}
   if(moving){
    for(const node of viewContainers(session))if(node.style)try{node.style.setProperty('transition',SLIDE_PROPS);}catch(_){}
    for(const node of viewContainers(session))rectOf(node);
   }
   pushViewsStart(session,startTotal);
   pushViewsBottom(session,botTotal);
   positionPinDrawer(session);
   if(!dragging&&(changed||forceSettle)){
    session.ownLayoutUntil=Date.now()+(moving?SLIDE_MS+140:120);
    session.fitPending=anyHorizontalColumn(session)||forceSettle;
   }
   if(session.open)applyLayout(session,undefined,{forceSettle:!dragging&&(changed||forceSettle)});
   else if(!dragging&&(changed||forceSettle)){
    settleLater(session,anyHorizontalColumn(session),moving);
    if(moving)try{clearSlide(session);}catch(error){log(error);}
   }
   paintFigureButton(session);
   if(!dragging)try{tabstops(session);}catch(error){log(error);}
  }
  function setFigureOpen(session,on,{remember=true,tab=null,focus=null,panels=null}={}){
   const want=!!on;
   if(tab)session.figTab=validFigTab(tab);
   // A figure asked for comes with the panels its mention names, or none (the whole figure).
   if(focus){session.figHeld=focus;session.figPanels=panelList(panels);}
   if(session.figOpen===want){
    if(want){
     paintFigureTab(session);
     if(session.figTab==='figures')drawHeldFigure(session);
     renderNavigatorTab(session);
    }
    return;
   }
   session.figOpen=want;
   if(remember&&!session.probing){figState().open=want;persistUI();}
   applyFigureLayout(session);
   if(!want){session.figHeldDrawn=null;return;}
   paintFigureTab(session);
   // Opened while the new file's lists are read (forgetText): the tab showing says so until they are in.
   if(session.figFinding)renderNavigatorTab(session);
   loadFigures(session).then(()=>{
    if(session.destroyed||!session.figOpen)return;
    updateNavigatorBadges(session);
    const items=allFigItems(session);
    if(items.length){
     const target=focus||session.figHeld||figureHere(session)||items[0];
     showFigure(session,target,{panels:target===session.figHeld?session.figPanels:null});
    }else{
     sayFigure(session,t('이 논문에서는 그림·표 캡션을 찾지 못했습니다'));
    }
    renderNavigatorTab(session);
   }).catch(error=>{log(error);sayFigure(session,describe(error));});
  }
  const allFigItems=session=>(session.figItems&&session.figItems.length?session.figItems:session.figures)||[];
  /* Scan unindexed back pages via pdf.js text content so preprints whose margin line numbers hid
     a figure caption (e.g. "1369 Figure 2 | ...") recover every figure without touching .state.json.
     Uses an already-loaded pdfDocument directly (never sleeps waiting for one). */
  async function recoverBackPageCaptions(session,structured,{current=()=>true}={}){
   try{
    // A reload not looked at yet is looked at first: the pages read here would be the new file's.
    try{noteView(session);}catch(error){log(error);}
    if(!current())return;
    const win=viewerWindow(session.reader);
    const app=win&&waive(win.PDFViewerApplication);
    const pdf=app&&waive(app.pdfDocument);
    if(!pdf||!(pdf.numPages>1)||typeof pdf.getPage!=='function')return;
    const items=session.figItems||[];
    const mainNums=items.filter(f=>f.group==='main'&&f.number>0).map(f=>f.number);
    const maxMain=mainNums.length?Math.max(...mainNums):0;
    const hasGap=maxMain>mainNums.length;
    const lastBody=FIG.lastBodyPage(structured,{pageBase:PAGE_BASE});
    const lastRef=(session.refs||[]).reduce((m,r)=>Math.max(m,Number(r.page)||0),0);
    const start=Math.max(1,Math.min(
     items.length?Math.min(...items.map(f=>f.page)):pdf.numPages,
     Math.max(lastBody,lastRef)+1
    ));
    if(!hasGap&&items.length>0&&start>pdf.numPages)return;
    // If extraction found zero figures (e.g. published journal boxed captions or older .struct cache),
    // scan body pages from page 1 as well; otherwise scan from the back-matter figure section.
    const fromPage=items.length===0?1:Math.max(1,Math.min(start,pdf.numPages-15));
    const scanLimit=items.length===0?24:18;
    const pageTexts=new Map();
    let scanned=0;
    for(let p=fromPage;p<=pdf.numPages&&scanned<scanLimit;p++){
     scanned++;
     try{
      const page=waive(await waive(pdf).getPage(p));
      const tc=waive(await waive(page).getTextContent());
      const txt=Array.from(tc&&tc.items||[]).map(it=>String(waive(it).str||'')).join(' ');
      if(txt.trim())pageTexts.set(p,txt);
     }catch(_){}
    }
    if(!pageTexts.size)return;
    const merged=FIG.recoverFromPageTexts(items,pageTexts,{lastBody,lastRef,tables:true});
    // The pages were read from the view now: after a reload they are another file's, and nothing of them is kept.
    if(!current())return;
    if(merged.length>items.length||merged.some((f,i)=>!items[i]||(f.text||'').length>(items[i].text||'').length+20)){
     session.figItems=merged;
     session.figures=figState().tables===true?merged:merged.filter(f=>f.kind==='figure');
    }
   }catch(error){log(error);}
  }
  /* The figures, tables, references and outline of this paper, read once off the extraction the panel
     already does for voice and translation. */
  function loadFigures(session){
   if(session.figuresPromise)return session.figuresPromise;
   /* A reload while they are read: what was read is the old file's, forgetText let it go, and the lists are read from
      the new file instead; whoever waits gets those, even when the old read never ends (forgetText hands over). */
   const gen=session.fileGen||0,moved=()=>!session.destroyed&&(session.fileGen||0)!==gen;
   let promise=null,handOver=null;
   const again=()=>{if(session.figuresPromise===promise)session.figuresPromise=null;return loadFigures(session);};
   const over=new Promise(resolve=>{handOver=resolve;});
   const read=(async()=>{
    const {structured}=await structure(session);
    if(moved())return again();
    session.figItems=FIG.figuresOf(structured,{tables:true,pageBase:PAGE_BASE});
    session.figures=FIG.figuresOf(structured,{tables:figState().tables===true,pageBase:PAGE_BASE});
    session.refs=FIG.referencesOf(structured,{pageBase:PAGE_BASE});
    session.outline=FIG.outlineOf(structured,{pageBase:PAGE_BASE});
    session.figBody=FIG.bodyByPage(structured,{pageBase:PAGE_BASE});
    await recoverBackPageCaptions(session,structured,{current:()=>!moved()});
    if(moved())return again();
    session.figMentions=FIG.mentionPagesByItem(allFigItems(session),session.figBody);
    session.figAtEnd=FIG.keepsFiguresAtEnd(session.figures,{lastBody:FIG.lastBodyPage(structured,{pageBase:PAGE_BASE})});
    updateNavigatorBadges(session);
    // All of it read, from the file in the view: from here a click on Zotero's citation link is the panel's to answer
    // (hookCitations' ready).
    session.figuresReady=true;session.listGen=gen;
    // The layout translation drawn before the lists were in gets its citation and figure links now.
    try{if(layoutTr&&typeof layoutTr.relink==='function')layoutTr.relink(session);}catch(error){log(error);}
    return session.figures;
   })();
   promise=session.figuresPromise=Promise.race([read,over.then(()=>session.destroyed?read:again())]);
   session.figuresOver=handOver;
   promise.catch(()=>{if(session.figuresPromise===promise)session.figuresPromise=null;});
   return promise;
  }
  function figureHere(session){
   const page=currentPage(session.reader);
   const text=(session.figBody&&session.figBody.get(Number(page)))||'';
   return FIG.figureFor(allFigItems(session),text,{held:null});
  }
  function sayFigure(session,text){
   const fig=session.fig;if(!fig)return;
   if(fig.note){fig.note.textContent=String(text||'');fig.note.hidden=!text;}
  }
  // The toolbar's 그림, the one button for the figure column.
  function paintFigureButton(session){
   const nav=session.toolbarState&&session.toolbarState.nav;
   if(nav)try{nav.setAttribute('aria-pressed',String(!!session.figOpen));nav.title=t(session.figOpen?'그림 창 닫기':'그림을 본문 왼쪽에 함께 띄우기');}catch(_){}
  }
  function stepFigureBy(session,delta){
   const next=FIG.stepTo(allFigItems(session),session.figHeld,delta);
   if(!next)return;
   // Stepping by hand is a choice: the pane stops following the text until the reader says otherwise.
   session.figFollow=false;
   paintFigureFollow(session);
   showFigure(session,next);
  }
  function paintFigureFollow(session){
   const b=session.fig&&session.fig.follow;if(!b)return;
   const on=session.figFollow!==false;
   b.setAttribute('aria-pressed',String(on));
   b.title=t(on?'본문을 따라 그림이 바뀝니다':'본문을 따라가지 않습니다');
  }
  function scheduleFigure(session){
   if(!session.figOpen||session.figTimer)return;
   const win=session.doc.defaultView;if(!win||!win.setTimeout)return;
   session.figTimer=win.setTimeout(()=>{
    session.figTimer=null;
    if(session.destroyed||!session.figOpen)return;
    if(session.figTab==='outline'){if(session.outlineAt!==outlineHere(session))renderOutlineTab(session);return;}
    if(session.figFollow===false)return;
    const want=figureHere(session);
    if(want&&(!session.figHeld||want.label!==session.figHeld.label||want.page!==session.figHeld.page))showFigure(session,want);
   },300);
  }
  function showFigure(session,figure,{panels=null}={}){
   if(!figure)return;
   session.figHeld=figure;
   /* The panels shown are the ones asked for with it (a mention's "Fig. 4c", a press on the row of panels);
      any other way to a figure (stepping, following the text, its card in the list) shows it whole. */
   session.figPanels=panelList(panels);
   const fig=session.fig;
   if(fig){
    if(fig.label)fig.label.textContent=figure.label||t('그림');
    paintPanelCaption(session,figure);
    if(fig.where)fig.where.textContent=T('{0}쪽',figure.page);
    if(fig.caption){fillCaption(session,fig.caption,figure.text||'',fig.captionMore,ACTIVE_CAPTION_FOLD);fig.caption.hidden=!figure.text;if(!figure.text&&fig.captionMore)fig.captionMore.hidden=true;else watchCaption(session,fig.caption,fig.captionMore);}
    if(fig.activeCard)fig.activeCard.hidden=false;
    const list=allFigItems(session);
    const at=list.findIndex(f=>(f.id&&figure.id?f.id===figure.id:f.label===figure.label&&f.page===figure.page));
    if(fig.prev)fig.prev.disabled=at<=0;
    if(fig.next)fig.next.disabled=at<0||at>=list.length-1;
    if(fig.activePin){
     const pinned=isPinned(session,figure);
     fig.activePin.setAttribute('aria-pressed',String(pinned));
     const txt=fig.activePin.querySelector('.sc-ra-btn-text');
     if(txt)txt.textContent=t(pinned?'고정 해제':'분할 고정');
    }
    if(fig.gallery){
     for(const card of fig.gallery.querySelectorAll('.sc-thumb')){
      card.setAttribute('data-selected',String(card.getAttribute('data-fig-id')===String(figure.id||figure.label)));
     }
    }
   }
   sayFigure(session,'');
   drawFigure(session,figure).catch(error=>{log(error);sayFigure(session,t('이 쪽을 그릴 수 없습니다'));});
  }
  const drawHeldFigure=session=>{if(session.figHeld)showFigure(session,session.figHeld,{panels:session.figPanels});};
  /* Where a figure of the list is on its page, from Zotero's map of the paper (sdt): its blocks on that page (a
     figure may be several pictures) joined into one box in PDF points, {index, rect}. A block is the figure's when its
     caption names it (FIG.classifyCaption gives the list's own id for "Fig. 1"); nameless blocks are the figure's only
     when none on the page is named and no other figure of the list is on that page. null when the map is not in or
     says nothing of it: the page is then drawn whole, as before. */
  function regionOf(session,item){
   if(!item||!PSt||session.destroyed)return null;
   /* The map as it is, without looking for a reload: the drawing does that first (renderPdfPageToCanvas, drawFigure),
      and a reload seen here would be one it never sees. */
   const data=session.sdtData||null,list=data&&Array.isArray(data.figures)?data.figures:null;
   if(!list||!list.length)return null;
   const index=Math.round(Number(item.page))-PAGE_BASE;if(!(index>=0))return null;
   const kind=item.kind==='table'?'table':'figure',want=String(item.id||'');
   const box=r=>Array.isArray(r)&&r.length>=4&&r.slice(0,4).every(Number.isFinite);
   const on=list.filter(f=>f&&f.page===index&&f.kind===kind&&box(f.rect));
   if(!on.length)return null;
   const idOf=f=>{try{return f.label&&typeof FIG.classifyCaption==='function'?String(FIG.classifyCaption(f.label,f.kind).id||''):'';}catch(_){return '';}};
   let mine=want?on.filter(f=>idOf(f)===want):[];
   if(!mine.length){
    if(on.some(f=>idOf(f)))return null;
    const others=allFigItems(session).filter(x=>x!==item&&String(x.id||'')!==want&&Math.round(Number(x.page))-PAGE_BASE===index&&(x.kind==='table'?'table':'figure')===kind);
    if(others.length)return null;
    mine=on;
   }
   const xs=mine.flatMap(f=>[Number(f.rect[0]),Number(f.rect[2])]),ys=mine.flatMap(f=>[Number(f.rect[1]),Number(f.rect[3])]);
   const rect=[Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];
   return rect[2]-rect[0]>=24&&rect[3]-rect[1]>=24?{index,rect}:null;
  }
  // A figure's box for a drawing; a figure drawn whole only because the map was not in yet is drawn again when it comes.
  const cutOf=(session,item)=>{const r=regionOf(session,item);if(!r&&!session.sdtData&&session.sdtState!=='none')session.figWhole=true;return r;};
  /* Zotero's map, asked for once a file before a figure is cut out of its page and waited for FIG_MAP_WAIT at most: a
     long first read leaves the figures whole until it is in (figureMapReady). */
  const FIG_MAP_WAIT=4000,CUT_PAGE_MAX=3200;
  async function figureMap(session){
   if(session.destroyed||session.probing||session.sdtData||session.sdtState==='none')return;
   const gen=(session.fileGen||0)+':'+(session.sdtGen||0);if(session.figMapGen===gen)return;session.figMapGen=gen;
   try{await Promise.race([sdt(session),sleepIn(session.doc.defaultView,FIG_MAP_WAIT)]);}catch(error){log(error);}
  }
  function figureMapReady(session){
   if(session.destroyed||!session.figWhole)return;
   session.figWhole=false;
   if(session.figOpen){
    if(validFigTab(session.figTab)==='figures')renderFiguresGallery(session);
    drawHeldFigure(session);
   }
   try{if(session.pin&&session.pin.root&&!session.pin.root.hidden)drawPinCanvas(session).catch(log);}catch(error){log(error);}
  }
  /* A caption as it reads best beside its figure: without the name the card already shows ("Fig. 1 |"), and its first
     sentence, the figure's title, apart from the rest. */
  const CAPTION_NAME=/^\s*(?:(?:[Ss]upplementa(?:ry|l)|SUPPLEMENTARY|[Ee]xtended\s+[Dd]ata|EXTENDED\s+DATA|[Ss]ource\s+[Dd]ata)\s+)?(?:[Ff]ig(?:ure)?s?|FIG(?:URE)?S?|[Tt]able|TABLE|[Tt]ab)\.?\s*S?\d{1,3}[a-z]?(?:\s*[|.:\u2013\u2014-]\s*|\s+(?=[A-Z\d(]))/;
  const NOT_AN_END=/(?:^|[\s(])(?:fig|figs|e\.g|i\.e|al|vs|ca|cf|approx|no|nos|eq|eqs|ref|refs|st|dr|vol|pp|resp|incl|ext|suppl|sec)$/i;
  function captionParts(text){
   const s=clean(text).replace(CAPTION_NAME,'');
   if(!s)return {lead:'',rest:''};
   // The next sentence may begin without a space ("on a plate.(a) A sphere").
   const re=/[.?!](?=\s|$|[A-Z(])/g;let m;
   while((m=re.exec(s))){
    const at=m.index,head=s.slice(0,at);
    if(at<8)continue;
    if(at>260)break;
    // An abbreviation or an initial ("J. Smith") is not the end of the title.
    if(NOT_AN_END.test(head)||/(?:^|[\s.])[A-Z]$/.test(head))continue;
    return {lead:s.slice(0,at+1),rest:s.slice(at+1).trim()};
   }
   return {lead:'',rest:s};
  }
  // Its title in bold, the rest after it; a long one folded to its first lines (CSS), with 더 보기 · 간략히.
  const CAPTION_FOLD=200,ACTIVE_CAPTION_FOLD=480;
  function fillCaption(session,p,text,more,fold=CAPTION_FOLD){
   const doc=session.doc,parts=captionParts(text);
   p.replaceChildren();
   if(parts.lead)el(doc,'strong',{'class':'sc-cap-lead',text:parts.lead},p);
   if(parts.rest)p.appendChild(doc.createTextNode((parts.lead?' ':'')+parts.rest));
   const long=parts.lead.length+parts.rest.length>fold;
   p.setAttribute('data-open','false');p.setAttribute('data-long',String(long));
   if(more){more.hidden=!long;more.setAttribute('aria-expanded','false');more.textContent=t('더 보기');}
   return long;
  }
  function foldCaption(p,more){
   const open=p.getAttribute('data-open')!=='true';
   p.setAttribute('data-open',String(open));more.setAttribute('aria-expanded',String(open));more.textContent=t(open?'간략히':'더 보기');
  }
  /* A caption is folded by its length; 더 보기 is offered only while the fold hides some of it, as measured once it is
     laid out and again whenever its size changes (the rail made wider or narrower). Where nothing is measured (no
     layout yet, no ResizeObserver) the length decides alone. An open caption keeps its 간략히. */
  function fitCaption(p,more){
   if(!p||!more||p.getAttribute('data-long')!=='true'||p.getAttribute('data-open')==='true')return;
   const h=Number(p.clientHeight)||0;if(!(h>0))return;
   const hides=(Number(p.scrollHeight)||0)>h+1;
   if(more.hidden===hides)more.hidden=!hides;
  }
  function watchCaption(session,p,more){
   const win=session.doc&&session.doc.defaultView;
   if(!p||!more||!win||typeof win.ResizeObserver!=='function')return;
   try{
    if(!session.capObserver){
     const pairs=new WeakMap();
     const ro=new win.ResizeObserver(entries=>{if(session.destroyed)return;for(const e of entries){const m=pairs.get(e.target);if(m)fitCaption(e.target,m);}});
     session.capObserver={ro,pairs};
    }
    session.capObserver.pairs.set(p,more);session.capObserver.ro.observe(p);
    // Measured after the next layout too: a caption refilled at the size it had is not reported again.
    if(typeof win.requestAnimationFrame==='function')win.requestAnimationFrame(()=>{if(!session.destroyed)fitCaption(p,more);});
   }catch(error){log(error);}
  }
  function unwatchCaptions(session){
   const c=session.capObserver;session.capObserver=null;
   if(c)try{c.ro.disconnect();}catch(error){log(error);}
  }
  /* Bounded LRU cache of rendered & whitespace-trimmed figure canvases per session (max 18 pages)
     so stepping between figures in the rail, pin drawer and lightbox is instant (<1ms). */
  const PAGE_CACHE_MAX=18;
  function clearPageCanvasCache(session){
   const cache=session.pageCanvasCache;if(!cache)return;
   for(const c of cache.values())try{c.width=c.height=0;}catch(_){}
   cache.clear();
  }
  /* Shared high-DPI pdf.js page renderer (content compartment safe, auto-trimmed whitespace, LRU cache). */
  /* `region`: a figure's own box on its page (regionOf), in PDF points. The page is drawn as large as the box needs
     to come out `targetCssWidth` wide (a whole page no wider than CUT_PAGE_MAX pixels), and only the box is kept: the
     figure column, its pins and its large view show the figure, never the text around it. */
  async function renderPdfPageToCanvas(session,pageNum,pane,targetCssWidth,maxDpr=3,{stageEl=null,trim=true,keep=true,region=null}={}){
   if(!pane||typeof pane.getContext!=='function')return false;
   /* What was asked for was found on the file in the view. A reload not looked at yet is looked at first, and then
      nothing is drawn (the page asked for is the old file's); one while the page is drawn leaves nothing drawn or kept. */
   let reloaded=false;try{reloaded=noteView(session);}catch(error){log(error);}
   if(reloaded)return false;
   const gen=session.fileGen||0,moved=()=>session.destroyed||(session.fileGen||0)!==gen;
   const win=viewerWindow(session.reader);
   const app=win&&waive(win.PDFViewerApplication);
   const pdf=app&&waive(app.pdfDocument);
   if(!pdf)return false;
   const number=Math.max(1,Math.min(Number(pdf.numPages)||1,Math.round(Number(pageNum)||1)));
   const room=Math.max(140,Math.round(targetCssWidth||400));
   const dpr=Math.min(maxDpr,Number(session.doc.defaultView.devicePixelRatio)||1);
   const bucket=Math.round((room*dpr)/180)*180;
   const cut=region&&Array.isArray(region.rect)&&region.rect.length>=4&&region.rect.slice(0,4).every(Number.isFinite)?region.rect.slice(0,4):null;
   const cacheKey=`${number}@${bucket}:${trim?'T':'F'}`+(cut?':R'+cut.map(v=>Math.round(v)).join(','):'');
   const cache=session.pageCanvasCache||(session.pageCanvasCache=new Map());
   const hit=cache.get(cacheKey);
   if(hit&&hit.width>0&&hit.height>0){
    // Refresh LRU order and blit synchronously (<1ms) with zero flash.
    cache.delete(cacheKey);cache.set(cacheKey,hit);
    pane.width=hit.width;pane.height=hit.height;
    const ctx=pane.getContext('2d');
    ctx.clearRect(0,0,pane.width,pane.height);
    try{ctx.drawImage(hit,0,0);return true;}catch(_){}
   }
   if(stageEl)try{stageEl.setAttribute('data-loading','true');}catch(_){}
   try{
    const page=waive(await waive(pdf).getPage(number));
    if(moved())return false;
    const view=Array.from(page.view||[0,0,612,792]).map(Number),turn=Number(page.rotate)||0;
    const shape=viewportFor(view,turn,{userUnit:Number(page.userUnit)||1});
    // The box as fractions of the page as drawn (its own box and turn); one that is next to nothing is not taken.
    let part=null;
    if(cut)try{const f=PSt.pdfToFractions(padRect(cut,view),viewportFor(view,turn));if(f&&f.fx1-f.fx0>0.03&&f.fy1-f.fy0>0.02)part=f;}catch(error){log(error);}
    const across=Number(shape.width)||612;
    const scale=Math.max(0.05,part?Math.min((room*dpr)/(across*(part.fx1-part.fx0)),CUT_PAGE_MAX/across):(room*dpr)/across);
    const viewport=waive(page).getViewport(toContent({scale},win));
    const cdoc=waive(win.document);
    const inner=cdoc.createElement('canvas');
    inner.width=Math.max(1,Math.round(Number(viewport.width)||room*dpr));
    inner.height=Math.max(1,Math.round(Number(viewport.height)||room*dpr));
    const params=toContent({},win);
    params.canvasContext=inner.getContext('2d');
    params.viewport=viewport;
    await waive(waive(page).render(params)).promise;
    if(moved()){try{inner.width=inner.height=0;}catch(_){}return false;}
    // A figure's box: only that part of the page is kept (sx, sy, sw, sh); the whole page otherwise.
    const sx=part?Math.max(0,Math.floor(part.fx0*inner.width)):0,sy=part?Math.max(0,Math.floor(part.fy0*inner.height)):0;
    const sw=part?Math.max(1,Math.min(inner.width-sx,Math.ceil((part.fx1-part.fx0)*inner.width))):inner.width;
    const sh=part?Math.max(1,Math.min(inner.height-sy,Math.ceil((part.fy1-part.fy0)*inner.height))):inner.height;
    pane.width=sw;pane.height=sh;
    const ctx=pane.getContext('2d');
    ctx.clearRect(0,0,pane.width,pane.height);
    if(part)try{ctx.fillStyle='#fff';ctx.fillRect(0,0,sw,sh);}catch(_){}
    try{
     if(part)ctx.drawImage(waive(inner),sx,sy,sw,sh,0,0,sw,sh);
     else ctx.drawImage(waive(inner),0,0);
    }catch(_){
     const url=typeof inner.toDataURL==='function'?inner.toDataURL('image/png'):'';
     if(url){
      await new Promise(resolve=>{
       const img=session.doc.createElementNS(HTML,'img');
       img.onload=()=>{try{if(part)ctx.drawImage(img,sx,sy,sw,sh,0,0,sw,sh);else ctx.drawImage(img,0,0);}catch(_){}resolve();};
       img.onerror=()=>resolve();
       img.src=url;
      });
     }
    }
    try{inner.width=inner.height=0;}catch(_){}
    if(moved()){try{ctx.clearRect(0,0,pane.width,pane.height);}catch(_){}return false;}
    if(trim)trimCanvasWhitespace(pane,session.doc,{pad:Math.max(12,Math.round(10*dpr))});
    // Snapshot trimmed result into bounded LRU cache so switching figures is instant. `keep:false` (a whole page
    // drawn large to cut one region out of it) leaves the cache alone: such a page is tens of megabytes.
    try{
     if(keep&&pane.width>0&&pane.height>0&&pane.width*pane.height<=9.5e6){
      const snap=session.doc.createElementNS(HTML,'canvas');
      snap.width=pane.width;snap.height=pane.height;
      const sctx=snap.getContext&&snap.getContext('2d');
      if(sctx){
       sctx.drawImage(pane,0,0);
       cache.set(cacheKey,snap);
       while(cache.size>PAGE_CACHE_MAX){
        const oldest=cache.keys().next().value;
        const oldCanvas=cache.get(oldest);
        cache.delete(oldest);
        try{if(oldCanvas)oldCanvas.width=oldCanvas.height=0;}catch(_){}
       }
      }
     }
    }catch(_){}
    return true;
   }finally{
    if(stageEl)try{stageEl.removeAttribute('data-loading');}catch(_){}
   }
  }
  /* Quietly pre-warm the next figure page in the LRU cache after 180ms idle so stepping -> is instant. */
  function prewarmAdjacentFigure(session,item,targetW){
   if(session.destroyed||session.probing||!item)return;
   const win=session.doc&&session.doc.defaultView;
   if(!win||!win.setTimeout)return;
   if(session.prewarmTimer)try{win.clearTimeout(session.prewarmTimer);}catch(_){}
   session.prewarmTimer=null;
   const next=FIG.stepTo(allFigItems(session),item,1);
   if(!next||next.page===item.page)return;
   session.prewarmTimer=win.setTimeout(()=>{
    session.prewarmTimer=null;
    if(session.destroyed||session.probing)return;
    const scratch=session.doc.createElementNS(HTML,'canvas');
    if(!scratch||typeof scratch.getContext!=='function')return;
    renderPdfPageToCanvas(session,next.page,scratch,targetW,2.5,{trim:true,region:regionOf(session,next)}).finally(()=>{try{scratch.width=scratch.height=0;}catch(_){}});
   },180);
  }
  async function drawFigure(session,figure){
   const token=++session.figToken;
   const pane=session.fig&&session.fig.canvas;
   if(!pane||typeof pane.getContext!=='function')return false;
   const stage=pane.parentNode;
   const room=Math.max(220,Math.round((Number(session.fig.body&&session.fig.body.clientWidth)||figWidth(session))-20));
   /* A reload not looked at yet is looked at first, and then nothing of the old list is drawn: asking for Zotero's map
      (figureMap) would see it too, and the page drawn after would not know. */
   let reloaded=false;try{reloaded=noteView(session);}catch(error){log(error);}
   if(reloaded)return false;
   const gen=session.fileGen||0;
   await figureMap(session);
   if(session.destroyed||session.figToken!==token||!session.figOpen||(session.fileGen||0)!==gen)return false;
   /* The figure's panels (panelsOf) for the row over it, and the ones asked for cut out of it. They are read
      once a figure: panels asked for are waited for a moment (PANEL_WAIT), so the whole figure does not come first;
      otherwise the figure is drawn at once and the row comes when they are read. */
   let region=cutOf(session,figure),layout=panelsCached(session,figure);
   if(layout===undefined){
    const reading=panelsOf(session,figure);
    if(session.figPanels)layout=await Promise.race([reading,sleepIn(session.doc.defaultView,PANEL_WAIT).then(()=>undefined)]);
    if(layout===undefined)reading.then(found=>{
     if(session.destroyed||session.figToken!==token||!session.figOpen)return;
     paintFigurePanels(session,figure,found);
     if(session.figPanels&&found&&FIG.panelRect(found,session.figPanels))drawFigure(session,figure).catch(error=>log(error));
    }).catch(error=>log(error));
    if(session.destroyed||session.figToken!==token||!session.figOpen||(session.fileGen||0)!==gen)return false;
   }
   if(layout!==undefined)paintFigurePanels(session,figure,layout);
   const part=region&&layout&&session.figPanels?FIG.panelRect(layout,session.figPanels):null;
   if(part)region={index:region.index,rect:part};
   const ok=await renderPdfPageToCanvas(session,figure.page,pane,room,3,{stageEl:stage,trim:true,region});
   if(!ok||session.destroyed||session.figToken!==token||!session.figOpen)return false;
   pane.style.width='100%';pane.style.height='auto';
   prewarmAdjacentFigure(session,figure,room);
   return true;
  }
  /* Lazy thumbnail cache for the figure cards, queued: one picture per figure cut out of its page, or one per
     page where the figure's box is not known. */
  const thumbKey=(session,item)=>{const r=regionOf(session,item);return r?item.page+':'+r.rect.map(v=>Math.round(v)).join(','):String(item.page);};
  function requestThumbnail(session,item,imgEl,placeholderEl){
   if(session.destroyed||!imgEl||!item)return;
   const cache=session.thumbCache||(session.thumbCache=new Map());
   const key=thumbKey(session,item);
   if(cache.has(key)){
    imgEl.src=cache.get(key);imgEl.hidden=false;
    if(placeholderEl)placeholderEl.hidden=true;
    return;
   }
   const queue=session.thumbQueue||(session.thumbQueue=[]);
   if(queue.some(q=>q.imgEl===imgEl))return;
   queue.push({item,imgEl,placeholderEl});
   drainThumbnailQueue(session);
  }
  /* One drain at a time, for the file as it is: a reload (forgetText) starts a new one, and one still waiting on a page
     of the old file (whose view may never answer) ends when that page comes, leaving the queue to the new one. A page
     that fails is skipped, not the rest of the queue. */
  async function drainThumbnailQueue(session){
   if(session.thumbBusy||session.destroyed)return;
   const queue=session.thumbQueue;if(!queue||!queue.length)return;
   const gen=session.thumbGen||0,mine=()=>(session.thumbGen||0)===gen;
   session.thumbBusy=true;
   try{
    while(mine()&&queue.length&&!session.destroyed&&session.figOpen){
     const job=queue.shift();
     try{
      await figureMap(session);
      if(!mine())break;
      const cache=session.thumbCache||(session.thumbCache=new Map());
      const key=thumbKey(session,job.item);
      if(cache.has(key)){
       job.imgEl.src=cache.get(key);job.imgEl.hidden=false;
       if(job.placeholderEl)job.placeholderEl.hidden=true;
       continue;
      }
      const scratch=session.doc.createElementNS(HTML,'canvas');
      if(typeof scratch.getContext!=='function')continue;
      const ok=await renderPdfPageToCanvas(session,job.item.page,scratch,440,2,{trim:true,region:cutOf(session,job.item)});
      if(!mine())break;
      if(ok&&!session.destroyed){
       let url='';try{url=scratch.toDataURL('image/png');}catch(_){}
       try{scratch.width=scratch.height=0;}catch(_){}
       if(url){
        cache.set(key,url);
        job.imgEl.src=url;job.imgEl.hidden=false;
        if(job.placeholderEl)job.placeholderEl.hidden=true;
       }
      }
     }catch(error){log(error);}
    }
   }finally{if(mine())session.thumbBusy=false;}
  }

  /* ---- Navigator Rail Rendering (Figures & Tables / References / Outline) ---- */
  function updateNavigatorBadges(session){
   const fig=session.fig;if(!fig||!fig.tabBadges)return;
   const counts={figures:allFigItems(session).length,refs:(session.refs||[]).length,outline:(session.outline||[]).length};
   for(const[k,b]of Object.entries(fig.tabBadges)){b.textContent=String(counts[k]||0);b.hidden=!counts[k];}
  }
  function paintFigureTab(session){
   const fig=session.fig;if(!fig||!fig.tabs)return;
   const id=validFigTab(session.figTab);
   session.figTab=id;
   for(const[k,btn]of Object.entries(fig.tabs))btn.setAttribute('aria-selected',String(k===id));
   for(const[k,pane]of Object.entries(fig.panes))pane.hidden=k!==id;
   if(fig.search){
    fig.search.placeholder=t(id==='refs'?'저자·연도·제목·번호 검색…':id==='outline'?'목차 제목 검색…':'그림·표 캡션 검색…');
   }
  }
  function renderNavigatorTab(session,{scrollActive=false}={}){
   if(!session.fig||session.destroyed)return;
   updateNavigatorBadges(session);
   const id=validFigTab(session.figTab);
   if(id==='figures')renderFiguresGallery(session);
   else if(id==='refs')renderReferencesTab(session);
   else renderOutlineTab(session,{scrollActive});
  }
  const FIG_GROUPS=[
   {id:'main',label:'본문 그림'},
   {id:'extended',label:'확장 데이터 그림'},
   {id:'supp',label:'보충 그림'},
   {id:'table',label:'표'}
  ];
  /* Each group of the list (본문 그림 · 확장 데이터 그림 · 보충 그림 · 표) folds on its name, its count kept in
     sight; which are folded is remembered across papers. A folded group's pictures are not fetched until it opens. */
  const figGroupsOpen=()=>{const v=uiState().figGroupsOpen;return v&&typeof v==='object'&&!Array.isArray(v)?v:{};};
  function foldFigGroup(session,wrap,fold,id){
   const open=wrap.getAttribute('data-folded')==='true';
   wrap.setAttribute('data-folded',String(!open));
   fold.setAttribute('aria-expanded',String(open));fold.title=t(open?'이 구역 접기':'이 구역 펼치기');
   if(!session.probing){const state=uiState();state.figGroupsOpen={...figGroupsOpen(),[id]:open};persistUI();}
  }
  function renderFiguresGallery(session){
   const fig=session.fig;if(!fig||!fig.gallery)return;
   const doc=session.doc,host=fig.gallery;
   host.replaceChildren();
   const items=allFigItems(session);
   const query=clean(fig.search&&fig.search.value).toLowerCase();
   const filtered=query?items.filter(f=>(f.label+' '+(f.text||'')).toLowerCase().includes(query)):items;
   if(!filtered.length){
    el(doc,'p',{'class':'sc-ra-note',text:t(items.length?'검색 결과가 없습니다':session.figFinding?'그림·표를 새 파일에서 다시 찾는 중…':'이 논문에서는 그림·표 캡션을 찾지 못했습니다')},host);
    return;
   }
   const curPage=currentPage(session.reader);
   const heldId=session.figHeld&&(session.figHeld.id||session.figHeld.label);
   const win=doc.defaultView;
   // The cards are the file's they were drawn for: a press after a reload (seen now, or by the last look) does nothing.
   const gen=session.fileGen||0,here=()=>{try{noteView(session);}catch(error){log(error);}return !session.destroyed&&(session.fileGen||0)===gen;};
   if(session.thumbObserver)try{session.thumbObserver.disconnect();}catch(_){}
   unwatchCaptions(session);
   if(fig.caption&&fig.captionMore&&!fig.caption.hidden)watchCaption(session,fig.caption,fig.captionMore);
   const stageItems=new Map();
   const ioObs=typeof win.IntersectionObserver==='function'?new win.IntersectionObserver(entries=>{
    for(const e of entries){
     if(!e.isIntersecting)continue;
     const stage=e.target;ioObs.unobserve(stage);
     const item=stageItems.get(stage);
     const img=stage.querySelector('.sc-thumb-img');
     const ph=stage.querySelector('.sc-thumb-placeholder');
     if(item&&img)requestThumbnail(session,item,img,ph);
    }
   },{root:fig.body,rootMargin:'180px'}):null;
   session.thumbObserver=ioObs;

   const opened=figGroupsOpen();
   for(const grp of FIG_GROUPS){
    const groupItems=filtered.filter(f=>(f.group||(f.kind==='table'?'table':'main'))===grp.id);
    if(!groupItems.length)continue;
    const folded=opened[grp.id]===false;
    const wrap=el(doc,'section',{'class':'sc-fig-group','data-group':grp.id,'data-folded':String(folded)},host);
    const h=el(doc,'h4',{'class':'sc-fig-group-h'},wrap);
    const fold=el(doc,'button',{type:'button','class':'sc-fig-group-fold','data-safe':'view','aria-expanded':String(!folded),title:t(folded?'이 구역 펼치기':'이 구역 접기')},h);
    fold.appendChild(icon(doc,'down'));
    el(doc,'span',{'class':'sc-fig-group-name',text:t(grp.label)},fold);
    el(doc,'span',{'class':'sc-ra-badge',text:String(groupItems.length)},fold);
    fold.addEventListener('click',()=>foldFigGroup(session,wrap,fold,grp.id));
    for(const item of groupItems){
     const id=item.id||item.label;
     const card=el(doc,'article',{'class':'sc-thumb','data-fig-id':id,'data-selected':String(heldId===id)},wrap);
     const stage=el(doc,'div',{'class':'sc-thumb-stage','data-thumb-page':String(item.page),title:t('확대 모달')},card);
     const ph=el(doc,'span',{'class':'sc-thumb-placeholder',text:T('{0}쪽',item.page)},stage);
     const img=el(doc,'img',{'class':'sc-thumb-img',alt:item.label,hidden:true},stage);
     stage.addEventListener('click',()=>{if(!here())return;showFigure(session,item);openLightbox(session,item);});
     stageItems.set(stage,item);
     if(ioObs)ioObs.observe(stage);else requestThumbnail(session,item,img,ph);

     const top=el(doc,'div',{'class':'sc-thumb-top'},card);
     const titleBtn=el(doc,'button',{type:'button','class':'sc-thumb-title','data-safe':'view',text:item.label,title:item.label},top);
     titleBtn.addEventListener('click',()=>{
      if(!here())return;
      session.figFollow=false;paintFigureFollow(session);showFigure(session,item);
      try{if(fig.body){if(typeof fig.body.scrollTo==='function')fig.body.scrollTo({top:0,behavior:'smooth'});else fig.body.scrollTop=0;}}catch(_){}
     });
     const mentionPages=(session.figMentions&&session.figMentions.get(item.id))||[];
     if(curPage&&mentionPages.includes(curPage))el(doc,'span',{'class':'sc-thumb-pill','data-tone':'accent',text:t('현재 쪽')},top);
     if(isPinned(session,item))el(doc,'span',{'class':'sc-thumb-pill','data-tone':'accent',text:t('고정됨')},top);
     el(doc,'span',{'class':'sc-thumb-pill',text:`p.${item.page}`},top);

     // The caption to be read: its title in bold, the rest after it, a long one folded (더 보기 · 간략히).
     if(item.text){
      const cap=el(doc,'p',{'class':'sc-thumb-cap'},card);
      const more=el(doc,'button',{type:'button','class':'sc-cap-more','data-safe':'view','aria-expanded':'false',hidden:true},card);
      fillCaption(session,cap,item.text,more);
      more.addEventListener('click',()=>foldCaption(cap,more));
      watchCaption(session,cap,more);
     }
     const acts=el(doc,'div',{'class':'sc-thumb-actions'},card);
     const zoomBtn=el(doc,'button',{type:'button','class':'sc-thumb-btn','data-safe':'view',text:t('확대')},acts);
     zoomBtn.addEventListener('click',()=>{if(!here())return;showFigure(session,item);openLightbox(session,item);});
     const pinned=isPinned(session,item);
     const pinBtn=el(doc,'button',{type:'button','class':'sc-thumb-btn','data-safe':'view','aria-pressed':String(pinned),text:t(pinned?'고정 해제':'고정')},acts);
     pinBtn.addEventListener('click',()=>{if(here())togglePin(session,item);});
     const goBtn=el(doc,'button',{type:'button','class':'sc-thumb-btn','data-safe':'view',text:T('{0}쪽',item.page),title:t('페이지 이동')},acts);
     goBtn.addEventListener('click',()=>jumpWithReturn(session,item.page));
     const mentionBtn=el(doc,'button',{type:'button','class':'sc-thumb-btn','data-safe':'view',text:mentionPages.length?`${t('본문 언급')} (${mentionPages.length})`:t('본문 언급'),disabled:!mentionPages.length,title:t('본문 인용 위치로 이동')},acts);
     mentionBtn.addEventListener('click',()=>{if(here())cyclePages(session,'fig:'+id,mentionPages);});
    }
   }
   tabstops(session);
  }
  function cyclePages(session,key,pages){
   if(!pages||!pages.length)return;
   const cursors=session.pageCursors||(session.pageCursors=new Map());
   const idx=(cursors.get(key)||0)%pages.length;
   cursors.set(key,idx+1);
   jumpWithReturn(session,pages[idx]);
  }
  function renderReferencesTab(session){
   const fig=session.fig;if(!fig||!fig.refsHost)return;
   const doc=session.doc,host=fig.refsHost;
   const keptScroll=fig.body?Number(fig.body.scrollTop)||0:0;
   host.replaceChildren();
   const refs=session.refs||[];
   if(!refs.length){
    el(doc,'p',{'class':'sc-ra-note',text:t(session.figFinding?'참고문헌을 새 파일에서 다시 찾는 중…':'이 논문에서는 참고문헌을 찾지 못했습니다')},host);
    return;
   }
   const sort=session.refSort||'num';
   const bar=el(doc,'div',{'class':'sc-ref-bar'},host);
   const seg=el(doc,'div',{'class':'sc-ra-seg',role:'group'},bar);
   for(const[id,label]of [['num','번호순'],['cited','인용 많은순']]){
    const b=el(doc,'button',{type:'button','class':'sc-ra-seg-btn','data-safe':'view','aria-pressed':String(sort===id),text:t(label)},seg);
    b.addEventListener('click',()=>{session.refSort=id;renderReferencesTab(session);});
   }
   const citedCount=refs.filter(r=>r.citeCount>0).length;
   el(doc,'p',{'class':'sc-ref-meta',text:T('총 {0}건 · 본문 인용 확인 {1}건',refs.length,citedCount)},bar);

   const query=clean(fig.search&&fig.search.value).toLowerCase();
   let list=query?refs.filter(r=>(String(r.num||'')+' '+r.text+' '+(r.doi||'')).toLowerCase().includes(query)):refs.slice();
   if(sort==='cited')list.sort((a,b)=>(b.citeCount-a.citeCount)||(a.num-b.num));
   else list.sort((a,b)=>(a.num||9999)-(b.num||9999));

   if(!list.length){
    el(doc,'p',{'class':'sc-ra-note',text:t('검색 결과가 없습니다')},host);
    return;
   }
   const opened=session.openRefs||(session.openRefs=new Set());
   const listEl=el(doc,'div',{'class':'sc-ref-list'},host);
   for(const r of list){
    const isOpen=opened.has(r.id);
    const card=el(doc,'article',{'class':'sc-ref-card','data-ref-id':r.id,'data-open':String(isOpen)},listEl);
    const head=el(doc,'div',{'class':'sc-ref-head'},card);
    const toggle=el(doc,'button',{type:'button','class':'sc-ref-toggle','data-safe':'view','aria-expanded':String(isOpen)},head);
    if(r.num>0)el(doc,'span',{'class':'sc-ref-num',text:`[${r.num}]`},toggle);
    el(doc,'span',{'class':'sc-ref-snippet',text:r.text},toggle);
    toggle.addEventListener('click',()=>{
     if(opened.has(r.id))opened.delete(r.id);else opened.add(r.id);
     renderReferencesTab(session);
    });
    const foot=el(doc,'div',{'class':'sc-ref-foot'},card);
    if(r.citedPages&&r.citedPages.length){
     const cBtn=el(doc,'button',{type:'button','class':'sc-ref-chip','data-safe':'view','data-tone':'accent',text:T('인용 {0}회',Math.max(r.citeCount,r.citedPages.length)),title:t('본문 인용 위치로 이동')},foot);
     cBtn.addEventListener('click',()=>cyclePages(session,'ref:'+r.id,r.citedPages));
     if(isOpen){
      for(const p of r.citedPages.slice(0,8)){
       const pb=el(doc,'button',{type:'button','class':'sc-ref-chip','data-safe':'view',text:`p.${p}`},foot);
       pb.addEventListener('click',()=>jumpWithReturn(session,p));
      }
     }
    }
    const goRef=el(doc,'button',{type:'button','class':'sc-ref-chip','data-safe':'view',text:`${t('목록 위치')} p.${r.page}`},foot);
    goRef.addEventListener('click',()=>jumpWithReturn(session,r.page));
    if(r.doi){
     const doiBtn=el(doc,'button',{type:'button','class':'sc-ref-chip','data-opens':'network',text:t('DOI 열기'),title:r.doi},foot);
     doiBtn.addEventListener('click',()=>openExternalURL('https://doi.org/'+encodeURI(r.doi)));
    }
    const copyRef=el(doc,'button',{type:'button','class':'sc-ref-chip','data-safe':'view',text:t('복사')},foot);
    copyRef.addEventListener('click',()=>{
     copyText(session,r.raw||r.text);
     copyRef.textContent=t('복사됨');
     try{doc.defaultView.setTimeout(()=>{if(copyRef.isConnected)copyRef.textContent=t('복사');},1200);}catch(_){}
    });
   }
   if(fig.body&&keptScroll>0)try{fig.body.scrollTop=keptScroll;}catch(_){}
   tabstops(session);
  }
  // The section the page being read is in.
  function outlineHere(session){const page=currentPage(session.reader)||0;let id=null;for(const o of session.outline||[])if(page>=o.page)id=o.id;return id;}
  function renderOutlineTab(session,{scrollActive=false}={}){
   const fig=session.fig;if(!fig||!fig.outlineHost)return;
   session.outlineAt=outlineHere(session);
   const doc=session.doc,host=fig.outlineHost;
   host.replaceChildren();
   const outline=session.outline||[];
   if(!outline.length){
    el(doc,'p',{'class':'sc-ra-note',text:t(session.figFinding?'목차를 새 파일에서 다시 찾는 중…':'이 논문에서는 목차를 찾지 못했습니다')},host);
    return;
   }
   const query=clean(fig.search&&fig.search.value).toLowerCase();
   const list=query?outline.filter(o=>o.heading.toLowerCase().includes(query)):outline;
   if(!list.length){
    el(doc,'p',{'class':'sc-ra-note',text:t('검색 결과가 없습니다')},host);
    return;
   }
   const curPage=currentPage(session.reader)||0;
   let activeId=null;
   for(const o of outline)if(curPage>=o.page)activeId=o.id;
   const wrap=el(doc,'div',{'class':'sc-outline-list'},host);
   let activeBtn=null;
   for(const o of list){
    const isAct=o.id===activeId;
    const b=el(doc,'button',{type:'button','class':'sc-outline-item','data-safe':'view','data-level':String(o.level),'aria-current':String(isAct),title:o.heading},wrap);
    if(isAct)activeBtn=b;
    el(doc,'span',{'class':'sc-outline-text',text:o.heading},b);
    el(doc,'span',{'class':'sc-outline-page',text:`p.${o.page}`},b);
    b.addEventListener('click',()=>jumpWithReturn(session,o.page));
   }
   if(scrollActive&&activeBtn&&activeBtn.scrollIntoView)try{activeBtn.scrollIntoView({block:'nearest'});}catch(_){}
   tabstops(session);
  }

  /* ---- Resizable Pin Drawer (Side or Bottom Split, up to 6 tabs) ---- */
  const isPinned=(session,fig)=>!!(session.pins&&fig&&session.pins.some(p=>p.id===(fig.id||fig.label)));
  function buildPinDrawer(session){
   const doc=session.doc,pin=session.pin={};
   const root_=el(doc,'aside',{'class':'sc-pin','data-sc-ra':'1','data-mode':pinMode(session),'aria-label':t('고정된 그림·표'),hidden:true});
   pin.root=root_;
   pin.resizer=el(doc,'div',{'class':'sc-pin-resizer',role:'separator','aria-label':t('고정 창 크기 조절'),title:t('고정 창 크기 조절')},root_);
   const bar=el(doc,'header',{'class':'sc-pin-bar'},root_);
   pin.tabs=el(doc,'div',{'class':'sc-pin-tabs'},bar);
   const tools=el(doc,'div',{'class':'sc-pin-tools'},bar);
   pin.prev=button(session,tools,{title:'이전 그림',iconName:'prev',cls:'sc-ra-icon',mark:'view',onClick:()=>stepPinFigure(session,-1)});
   pin.next=button(session,tools,{title:'다음 그림',iconName:'next',cls:'sc-ra-icon',mark:'view',onClick:()=>stepPinFigure(session,1)});
   button(session,tools,{title:'축소',iconName:'zoomOut',cls:'sc-ra-icon',mark:'view',onClick:()=>zoomPin(session,-0.2)});
   pin.zoomText=el(doc,'span',{'class':'sc-pin-zoom',text:'100%'},tools);
   button(session,tools,{title:'확대하기',iconName:'zoomIn',cls:'sc-ra-icon',mark:'view',onClick:()=>zoomPin(session,0.2)});
   button(session,tools,{label:'화면 맞춤',cls:'sc-ra-link',mark:'view',onClick:()=>zoomPin(session,0)});
   pin.modeBtn=button(session,tools,{title:'하단·측면 분할 전환',iconName:'splitV',cls:'sc-ra-icon',mark:'view',onClick:()=>togglePinMode(session)});
   button(session,tools,{title:'확대 모달',iconName:'expand2',cls:'sc-ra-icon',mark:'view',onClick:()=>{const cur=activePin(session);if(cur&&!session.pinsStale)openLightbox(session,cur);}});
   button(session,tools,{title:'분할 고정 창 닫기',iconName:'close',cls:'sc-ra-icon',mark:'view',onClick:()=>clearPins(session)});
   pin.stage=el(doc,'div',{'class':'sc-pin-stage'},root_);
   pin.canvas=el(doc,'canvas',{'class':'sc-pin-canvas'},pin.stage);
   pin.cap=el(doc,'p',{'class':'sc-pin-cap',hidden:true},root_);
   wirePinInteractions(session);
   return root_;
  }
  function wirePinInteractions(session){
   const pin=session.pin,doc=session.doc;
   const win=doc.defaultView;
   let drag=null,rafId=0,pendingVal=null;
   const flushDrag=()=>{
    rafId=0;if(!drag||pendingVal===null)return;
    if(drag.mode==='side')figState().pinW=pendingVal;
    else figState().pinH=pendingVal;
    pendingVal=null;
    applyFigureLayout(session);
   };
   pin.resizer.addEventListener('pointerdown',event=>{
    if(drag||event.button)return;
    const mode=pinMode(session);
    drag={id:event.pointerId,mode,x:Number(event.clientX),y:Number(event.clientY),w:pinSideWidth(session),h:pinBottomHeight(session)};
    setDragging(session,true);
    try{pin.resizer.setPointerCapture(drag.id);}catch(_){}
    event.preventDefault();
   });
   pin.resizer.addEventListener('pointermove',event=>{
    if(!drag)return;
    pendingVal=drag.mode==='side'
     ?Math.max(PIN_SIDE_MIN,Math.round(drag.w+(Number(event.clientX)-drag.x)))
     :Math.max(PIN_BOT_MIN,Math.round(drag.h+(drag.y-Number(event.clientY))));
    if(win&&typeof win.requestAnimationFrame==='function'){if(!rafId)rafId=win.requestAnimationFrame(flushDrag);}
    else flushDrag();
   });
   const endResize=()=>{
    if(!drag)return;
    if(rafId&&win&&typeof win.cancelAnimationFrame==='function')try{win.cancelAnimationFrame(rafId);}catch(_){}
    if(pendingVal!==null)flushDrag();
    try{pin.resizer.releasePointerCapture(drag.id);}catch(_){}
    drag=null;setDragging(session,false);applyFigureLayout(session,{forceSettle:true});persistUI();drawPinCanvas(session);
   };
   for(const name of ['pointerup','pointercancel','lostpointercapture'])pin.resizer.addEventListener(name,endResize);
   on(session,doc.defaultView,'blur',endResize);
   let pan=null;
   pin.stage.addEventListener('pointerdown',event=>{
    if(event.button!==0)return;
    pan={id:event.pointerId,x:event.clientX,y:event.clientY,sl:pin.stage.scrollLeft,st:pin.stage.scrollTop};
    pin.stage.classList.add('is-panning');
    try{pin.stage.setPointerCapture(pan.id);}catch(_){}
   });
   pin.stage.addEventListener('pointermove',event=>{
    if(!pan)return;
    pin.stage.scrollLeft=pan.sl-(event.clientX-pan.x);
    pin.stage.scrollTop=pan.st-(event.clientY-pan.y);
   });
   const endPan=()=>{if(!pan)return;try{pin.stage.releasePointerCapture(pan.id);}catch(_){}pan=null;pin.stage.classList.remove('is-panning');};
   for(const name of ['pointerup','pointercancel','lostpointercapture'])pin.stage.addEventListener(name,endPan);
   pin.stage.addEventListener('wheel',event=>{
    if(!event.ctrlKey&&!event.metaKey)return;
    event.preventDefault();
    setPinZoom(session,(session.pinZoom||1)*FIG.wheelFactor(event));
   });
   pin.stage.addEventListener('dblclick',()=>{
    if((session.pinZoom||1)>1.05)zoomPin(session,0);
    else{session.pinZoom=1.8;const cur=activePin(session);if(cur)cur.zoom=1.8;paintPinZoom(session);}
   });
  }
  const activePin=session=>(session.pins||[]).find(p=>p.id===session.pinActive)||(session.pins||[])[0]||null;
  function stepPinFigure(session,delta){
   const cur=activePin(session);if(!cur)return;
   const next=FIG.stepTo(allFigItems(session),cur,delta);
   if(!next)return;
   const id=next.id||next.label;
   const existing=(session.pins||[]).find(p=>p.id===id);
   if(existing){
    session.pinActive=existing.id;
    session.pinZoom=existing.zoom||1;
   }else{
    const idx=session.pins.findIndex(p=>p.id===cur.id);
    const entry={...next,id,zoom:1};
    if(idx>=0)session.pins[idx]=entry;
    else session.pins.push(entry);
    session.pinActive=id;
    session.pinZoom=1;
   }
   renderPinDrawer(session);
   if(session.figOpen&&session.figTab==='figures')renderFiguresGallery(session);
  }
  function togglePin(session,figure){
   if(!figure)return;
   const id=figure.id||figure.label;
   session.pins=session.pins||[];
   const idx=session.pins.findIndex(p=>p.id===id);
   if(idx>=0){
    session.pins.splice(idx,1);
    if(session.pinActive===id){
     const fallback=session.pins[0]||null;
     session.pinActive=fallback?fallback.id:null;
     session.pinZoom=fallback&&fallback.zoom?fallback.zoom:1;
    }
   }else{
    if(session.pins.length>=MAX_PINS)session.pins.shift();
    session.pins.push({...figure,id,zoom:1});
    session.pinActive=id;
    session.pinZoom=1;
   }
   applyFigureLayout(session);
   renderPinDrawer(session);
   if(session.figOpen&&session.figTab==='figures')renderFiguresGallery(session);
   drawHeldFigure(session);
  }
  function clearPins(session){
   session.pins=[];session.pinActive=null;session.pinZoom=1;
   applyFigureLayout(session);
   renderPinDrawer(session);
   if(session.figOpen&&session.figTab==='figures')renderFiguresGallery(session);
   drawHeldFigure(session);
  }
  function togglePinMode(session){
   const next=pinMode(session)==='bottom'?'side':'bottom';
   session.pinMode=next;
   if(!session.probing){figState().pinMode=next;persistUI();}
   applyFigureLayout(session);
   renderPinDrawer(session);
  }
  function zoomPin(session,delta){
   setPinZoom(session,delta===0?1:Math.round(((session.pinZoom||1)+delta)*10)/10);
  }
  function setPinZoom(session,z){
   const next=Math.max(0.5,Math.min(3,Math.round(z*1000)/1000));
   session.pinZoom=next;
   const cur=activePin(session);if(cur)cur.zoom=next;
   paintPinZoom(session);
  }
  function paintPinZoom(session){
   const pin=session.pin;if(!pin)return;
   const z=session.pinZoom||1;
   if(pin.zoomText)pin.zoomText.textContent=Math.round(z*100)+'%';
   if(pin.canvas){
    if(z<=1.01){
     pin.canvas.style.width='auto';
     pin.canvas.style.maxWidth='100%';
     pin.canvas.style.maxHeight='100%';
     pin.canvas.style.height='auto';
    }else{
     pin.canvas.style.width=Math.round(z*100)+'%';
     pin.canvas.style.maxWidth='none';
     pin.canvas.style.maxHeight='none';
     pin.canvas.style.height='auto';
    }
   }
  }
  function renderPinDrawer(session){
   const pin=session.pin;if(!pin||!pin.root)return;
   const list=session.pins||[];
   if(!list.length){pin.root.hidden=true;return;}
   const cur=activePin(session);
   session.pinActive=cur.id;
   session.pinZoom=cur.zoom||1;
   pin.tabs.replaceChildren();
   const doc=session.doc;
   for(const item of list){
    const tab=el(doc,'div',{'class':'sc-pin-tab','data-active':String(item.id===cur.id)},pin.tabs);
    const go=el(doc,'button',{type:'button','class':'sc-pin-tab-go','data-safe':'view',text:item.label,title:session.pinsStale?item.label:`${item.label} · p.${item.page}`},tab);
    go.addEventListener('click',()=>{session.pinActive=item.id;session.pinZoom=item.zoom||1;renderPinDrawer(session);});
    tab.addEventListener('auxclick',event=>{if(event.button===1){event.preventDefault();togglePin(session,item);}});
    const x=el(doc,'button',{type:'button','class':'sc-pin-tab-x','data-safe':'view','aria-label':t('탭 닫기'),text:'×'},tab);
    x.addEventListener('click',event=>{event.stopPropagation();togglePin(session,item);});
   }
   const all=allFigItems(session);
   const at=all.findIndex(f=>(f.id&&cur.id?f.id===cur.id:f.label===cur.label&&f.page===cur.page));
   if(pin.prev)pin.prev.disabled=at<=0;
   if(pin.next)pin.next.disabled=at<0||at>=all.length-1;
   if(pin.modeBtn){
    const mode=pinMode(session);
    pin.modeBtn.replaceChildren(icon(doc,mode==='bottom'?'splitV':'splitH'));
    pin.modeBtn.title=t(mode==='bottom'?'측면 분할':'하단 분할');
   }
   if(session.pinsStale){
    // Being found again in the new file: the picture of the old page goes, and the drawer says why.
    session.pinToken=(session.pinToken||0)+1;
    if(pin.cap){pin.cap.textContent=t('그림·표를 새 파일에서 다시 찾는 중…');pin.cap.hidden=false;}
    try{pin.canvas.width=0;pin.canvas.height=0;}catch(_){}
    return;
   }
   if(pin.cap){pin.cap.textContent=cur.text||'';pin.cap.hidden=!cur.text;}
   paintPinZoom(session);
   drawPinCanvas(session);
  }
  async function drawPinCanvas(session){
   const cur=activePin(session);
   const pin=session.pin;
   if(!cur||!pin||!pin.canvas||pin.root.hidden||session.pinsStale)return;
   const token=++session.pinToken;
   const room=Math.max(320,Math.round((Number(pin.stage&&pin.stage.clientWidth)||520)*1.15));
   const ok=await renderPdfPageToCanvas(session,cur.page,pin.canvas,room,3,{stageEl:pin.stage,trim:true,region:cutOf(session,cur)});
   if(ok&&session.pinToken===token)paintPinZoom(session);
  }

  /* ---- Full-Screen Lightbox Modal (Wheel/Pinch Zoom + Drag Pan + Double Click + Full Keys + Esc) ---- */
  function buildLightbox(session){
   const doc=session.doc,lb=session.lb={};
   const root_=el(doc,'div',{'class':'sc-lb','data-sc-ra':'1',role:'dialog','aria-modal':'true','aria-label':t('확대 모달'),tabindex:'-1',hidden:true});
   lb.root=root_;
   const head=el(doc,'header',{'class':'sc-lb-head'},root_);
   const tw=el(doc,'div',{'class':'sc-lb-title-wrap'},head);
   lb.title=el(doc,'strong',{'class':'sc-lb-title'},tw);
   lb.page=el(doc,'span',{'class':'sc-lb-page'},tw);
   lb.count=el(doc,'span',{'class':'sc-lb-count'},tw);
   const tools=el(doc,'div',{'class':'sc-lb-tools'},head);
   lb.prev=button(session,tools,{title:'이전 그림',iconName:'prev',cls:'sc-ra-icon',mark:'view',onClick:()=>stepLightbox(session,-1)});
   lb.next=button(session,tools,{title:'다음 그림',iconName:'next',cls:'sc-ra-icon',mark:'view',onClick:()=>stepLightbox(session,1)});
   button(session,tools,{title:'축소',iconName:'zoomOut',cls:'sc-ra-icon',mark:'view',onClick:()=>stepLightboxZoom(session,-0.25)});
   lb.zoomText=el(doc,'span',{'class':'sc-pin-zoom',text:'100%'},tools);
   button(session,tools,{title:'확대하기',iconName:'zoomIn',cls:'sc-ra-icon',mark:'view',onClick:()=>stepLightboxZoom(session,0.25)});
   button(session,tools,{label:'화면 맞춤',cls:'sc-ra-link',mark:'view',onClick:()=>resetLightboxTransform(session)});
   lb.capToggle=button(session,tools,{label:'캡션 숨기기',cls:'sc-ra-link',mark:'view',onClick:()=>toggleLightboxCaption(session)});
   lb.pinBtn=button(session,tools,{label:'분할 고정',iconName:'pin',cls:'sc-ra-link',mark:'view',onClick:()=>{if(session.lbItem){togglePin(session,session.lbItem);paintLightboxMeta(session);}}});
   button(session,tools,{label:'페이지 이동',cls:'sc-ra-link',mark:'view',onClick:()=>{if(session.lbItem){const p=session.lbItem.page;closeLightbox(session);jumpWithReturn(session,p);}}});
   button(session,tools,{title:'그림 확대 닫기',iconName:'close',cls:'sc-ra-icon',mark:'view',onClick:()=>closeLightbox(session)});
   lb.stage=el(doc,'div',{'class':'sc-lb-stage'},root_);
   lb.canvas=el(doc,'canvas',{'class':'sc-lb-canvas'},lb.stage);
   lb.cap=el(doc,'p',{'class':'sc-lb-cap',hidden:true,title:t('캡션 숨기기')},root_);
   lb.cap.addEventListener('click',()=>{
    try{const sel=doc.defaultView&&doc.defaultView.getSelection&&String(doc.defaultView.getSelection()||'').trim();if(sel)return;}catch(_){}
    toggleLightboxCaption(session);
   });
   wireLightboxInteractions(session);
   return root_;
  }
  function wireLightboxInteractions(session){
   const lb=session.lb;
   let pan=null,lastPanAt=0;
   lb.stage.addEventListener('click',event=>{
    if(Date.now()-lastPanAt<250)return;
    if(event.target===lb.stage)closeLightbox(session);
   });
   lb.stage.addEventListener('wheel',event=>{
    event.preventDefault();
    const prevZ=session.lbZoom||1;
    // A pinch comes as a wheel with Ctrl held; how far each kind of turn goes is FIG.wheelFactor's to say.
    const nextZ=Math.max(0.5,Math.min(4,prevZ*FIG.wheelFactor(event)));
    if(nextZ===prevZ)return;
    // Zoom toward the pointer position so inspecting a panel keeps that detail under the cursor.
    try{
     const sr=lb.stage.getBoundingClientRect();
     if(sr&&sr.width>0&&sr.height>0){
      const px=event.clientX-(sr.left+sr.width/2);
      const py=event.clientY-(sr.top+sr.height/2);
      const ratio=nextZ/prevZ;
      session.lbTx=px-(px-(session.lbTx||0))*ratio;
      session.lbTy=py-(py-(session.lbTy||0))*ratio;
     }
    }catch(_){}
    setLightboxZoom(session,nextZ);
   });
   lb.stage.addEventListener('dblclick',()=>{
    if((session.lbZoom||1)>1.05)resetLightboxTransform(session);
    else setLightboxZoom(session,2);
   });
   lb.stage.addEventListener('pointerdown',event=>{
    if(event.button!==0)return;
    if(event.target===lb.stage&&(session.lbZoom||1)<=1.01)return;
    pan={id:event.pointerId,x:event.clientX,y:event.clientY,tx:session.lbTx||0,ty:session.lbTy||0,moved:false};
    lb.stage.classList.add('is-panning');
    try{lb.stage.setPointerCapture(pan.id);}catch(_){}
   });
   lb.stage.addEventListener('pointermove',event=>{
    if(!pan)return;
    const dx=event.clientX-pan.x,dy=event.clientY-pan.y;
    if(Math.abs(dx)>5||Math.abs(dy)>5)pan.moved=true;
    session.lbTx=pan.tx+dx;
    session.lbTy=pan.ty+dy;
    applyLightboxTransform(session);
   });
   const end=()=>{
    if(!pan)return;
    if(pan.moved)lastPanAt=Date.now();
    try{lb.stage.releasePointerCapture(pan.id);}catch(_){}
    pan=null;lb.stage.classList.remove('is-panning');
   };
   for(const name of ['pointerup','pointercancel','lostpointercapture'])lb.stage.addEventListener(name,end);
  }
  function applyLightboxTransform(session){
   const lb=session.lb;if(!lb)return;
   const z=session.lbZoom||1,tx=session.lbTx||0,ty=session.lbTy||0;
   if(lb.zoomText)lb.zoomText.textContent=Math.round(z*100)+'%';
   if(lb.canvas)lb.canvas.style.transform=`translate(${Math.round(tx)}px,${Math.round(ty)}px) scale(${z})`;
  }
  function resetLightboxTransform(session){session.lbZoom=1;session.lbTx=0;session.lbTy=0;applyLightboxTransform(session);}
  function fitLightboxCanvasSize(session){
   const lb=session.lb;if(!lb||!lb.canvas||lb.root.hidden||!(lb.canvas.width>0)||!(lb.canvas.height>0))return;
   const stageW=Math.max(480,Math.round((Number(lb.stage&&lb.stage.clientWidth)||1100)-20));
   const stageH=Math.max(360,Math.round((Number(lb.stage&&lb.stage.clientHeight)||760)-20));
   const ar=(lb.canvas.width||1)/(lb.canvas.height||1);
   let w=stageW,h=w/ar;
   if(h>stageH){h=stageH;w=h*ar;}
   lb.canvas.style.width=Math.round(w)+'px';
   lb.canvas.style.height=Math.round(h)+'px';
  }
  function toggleLightboxCaption(session){
   const lb=session.lb,item=session.lbItem;if(!lb||!item||!item.text)return;
   session.lbCapHidden=!session.lbCapHidden;
   paintLightboxMeta(session);
   fitLightboxCanvasSize(session);
  }
  // The buttons and keys go by a quarter, to a round number from wherever a wheel left it.
  const stepLightboxZoom=(session,by)=>setLightboxZoom(session,Math.round(((session.lbZoom||1)+by)*20)/20);
  function setLightboxZoom(session,z){
   session.lbZoom=Math.max(0.5,Math.min(4,Math.round(z*1000)/1000));
   applyLightboxTransform(session);
   // Debounced crisp high-res re-render when zoomed past 1.35x so fine figure text stays vector-sharp.
   const tm=layoutTimers(session);
   if(session.lbZoomTimer){clearLayoutHandle(session.lbZoomTimer);session.lbZoomTimer=null;}
   if(tm&&session.lbItem&&session.lbZoom>1.35&&session.lbZoom>(session.lbDrawnZoom||1)+0.35){
    session.lbZoomTimer={clear:tm.clear,id:tm.set(()=>{
     session.lbZoomTimer=null;
     if(!session.destroyed&&session.lbItem&&session.lb&&!session.lb.root.hidden)drawLightboxCanvas(session,session.lbItem,{zoomBoost:session.lbZoom});
    },180)};
   }
  }
  function paintLightboxMeta(session){
   const lb=session.lb,item=session.lbItem;if(!lb||!item)return;
   lb.title.textContent=item.label||'';
   lb.page.textContent=T('{0}쪽',item.page);
   const hasCap=!!item.text;
   const capHidden=!!session.lbCapHidden;
   lb.cap.textContent=item.text||'';
   lb.cap.hidden=!hasCap||capHidden;
   if(lb.capToggle){
    lb.capToggle.hidden=!hasCap;
    const lbl=t(capHidden?'캡션 보기':'캡션 숨기기');
    const txt=lb.capToggle.querySelector('.sc-ra-btn-text');
    if(txt)txt.textContent=lbl;
    lb.capToggle.setAttribute('aria-label',lbl);
    lb.capToggle.setAttribute('aria-pressed',String(capHidden));
   }
   const list=allFigItems(session);
   const at=list.findIndex(f=>(f.id&&item.id?f.id===item.id:f.label===item.label&&f.page===item.page));
   if(lb.count){lb.count.textContent=at>=0&&list.length>1?`${at+1} / ${list.length}`:'';lb.count.hidden=!(at>=0&&list.length>1);}
   if(lb.prev)lb.prev.disabled=at<=0;
   if(lb.next)lb.next.disabled=at<0||at>=list.length-1;
   if(lb.pinBtn){
    const pinned=isPinned(session,item);
    const txt=lb.pinBtn.querySelector('.sc-ra-btn-text');
    if(txt)txt.textContent=t(pinned?'고정 해제':'분할 고정');
   }
  }
  function openLightbox(session,item){
   if(!item||!session.lb)return;
   if(session.lb.root.hidden){
    try{session.lbReturnFocus=session.doc.activeElement||null;}catch(_){session.lbReturnFocus=null;}
   }
   session.lbItem=item;
   session.lb.root.hidden=false;
   resetLightboxTransform(session);
   paintLightboxMeta(session);
   drawLightboxCanvas(session,item);
   try{session.lb.root.focus&&session.lb.root.focus({preventScroll:true});}catch(_){}
  }
  function closeLightbox(session){
   if(!session.lb)return;
   const back=session.lbReturnFocus;session.lbReturnFocus=null;
   session.lb.root.hidden=true;
   session.lbItem=null;
   if(back&&back.isConnected&&typeof back.focus==='function')try{back.focus({preventScroll:true});}catch(_){}
  }
  function stepLightbox(session,delta){
   const next=FIG.stepTo(allFigItems(session),session.lbItem,delta);
   if(next)openLightbox(session,next);
  }
  async function drawLightboxCanvas(session,item,{zoomBoost=1}={}){
   const lb=session.lb;if(!lb||!lb.canvas)return;
   const token=++session.lbToken;
   const stageW=Math.max(480,Math.round((Number(lb.stage&&lb.stage.clientWidth)||1100)-20));
   const targetW=Math.min(Math.round(Math.min(stageW,1800)*Math.min(2.2,Math.max(1,zoomBoost))),2800);
   const ok=await renderPdfPageToCanvas(session,item.page,lb.canvas,targetW,3,{stageEl:lb.stage,trim:true,region:cutOf(session,item)});
   if(!ok||session.destroyed||session.lbToken!==token)return;
   session.lbDrawnZoom=Math.max(1,zoomBoost);
   fitLightboxCanvasSize(session);
   if(zoomBoost<=1.01)prewarmAdjacentFigure(session,item,targetW);
  }

  /* ---- Inline Citation Popover (Manuscript AI Studio .pv-cite-pop style) ---- */
  function buildCitationPopover(session){
   const doc=session.doc;
   const pop=el(doc,'div',{'class':'sc-cite-pop','data-sc-ra':'1',role:'dialog','aria-label':t('참고문헌'),hidden:true});
   const head=el(doc,'header',{'class':'sc-cite-pop-head'},pop);
   const title=el(doc,'strong',{'class':'sc-cite-pop-title'},head);
   button(session,head,{title:'인용 정보 닫기',iconName:'close',cls:'sc-ra-icon',mark:'view',onClick:()=>closeCitationPopover(session)});
   const body=el(doc,'div',{'class':'sc-cite-pop-body'},pop);
   session.citePop=pop;session.citePopTitle=title;session.citePopBody=body;
   return pop;
  }
  function closeCitationPopover(session){if(session.citePop)session.citePop.hidden=true;session.citePopAnchor=null;}
  function repositionCitationPopover(session){
   if(!session.citePop||session.citePop.hidden)return;
   const doc=session.doc,anchorRect=session.citePopAnchor;
   const vw=docWidth(session)||1000;
   const vh=(()=>{try{return Number(doc.documentElement.clientHeight)||Number(doc.defaultView.innerHeight)||700;}catch(_){return 700;}})()-(Number(session.pinBottomPushed)||0);
   const minLeft=sidebarWidth(session)+(Number(session.figPushed)||0)+12;
   const maxRight=vw-endWidth(session)-12;
   const availW=Math.max(240,maxRight-minLeft);
   const popW=Math.min(380,availW,vw-24),popH=Math.min(340,vh-80);
   let left=anchorRect?anchorRect.left:Math.round(minLeft+(availW-popW)/2);
   let top=anchorRect?anchorRect.bottom+8:Math.round((vh-popH)/2);
   if(left+popW>maxRight)left=Math.max(minLeft,maxRight-popW);
   if(left<minLeft)left=Math.min(minLeft,Math.max(12,vw-popW-12));
   if(top+popH>vh-12)top=Math.max(48,(anchorRect?anchorRect.top-popH-8:48));
   session.citePop.style.left=Math.round(left)+'px';
   session.citePop.style.top=Math.round(top)+'px';
  }
  function openCitationPopover(session,refIds,label,anchorRect){
   if(!session.citePop)return;
   const refs=session.refs||[];
   const matched=refIds.map(id=>refs.find(r=>r.id===id)).filter(Boolean);
   if(!matched.length)return;
   const doc=session.doc;
   session.citePopTitle.textContent=T('인용 {0}',label||matched.map(r=>r.num||r.firstAuthor).join(', '));
   session.citePopBody.replaceChildren();
   for(const r of matched){
    const entry=el(doc,'div',{'class':'sc-cite-entry'},session.citePopBody);
    const p=el(doc,'p',{'class':'sc-cite-entry-text'},entry);
    if(r.num>0){el(doc,'strong',{'class':'sc-ref-num',text:`[${r.num}] `},p);}
    p.appendChild(doc.createTextNode(r.text));
    const acts=el(doc,'div',{'class':'sc-cite-entry-actions'},entry);
    if(r.citedPages&&r.citedPages.length){
     const cyc=el(doc,'button',{type:'button','class':'sc-ref-chip','data-safe':'view','data-tone':'accent',text:T('본문 인용 {0}회',Math.max(r.citeCount,r.citedPages.length)),title:t('본문 인용 위치로 이동')},acts);
     cyc.addEventListener('click',()=>{closeCitationPopover(session);cyclePages(session,'ref:'+r.id,r.citedPages);});
    }
    const showList=el(doc,'button',{type:'button','class':'sc-ref-chip','data-safe':'view',text:t('목록에서 보기')},acts);
    showList.addEventListener('click',()=>{
     closeCitationPopover(session);
     focusReferenceInRail(session,r.id);
    });
    const jump=el(doc,'button',{type:'button','class':'sc-ref-chip','data-safe':'view',text:`${t('목록 위치')} p.${r.page}`},acts);
    jump.addEventListener('click',()=>{closeCitationPopover(session);jumpWithReturn(session,r.page);});
    if(r.doi){
     const doiBtn=el(doc,'button',{type:'button','class':'sc-ref-chip','data-opens':'network',text:t('DOI 열기'),title:r.doi},acts);
     doiBtn.addEventListener('click',()=>openExternalURL('https://doi.org/'+encodeURI(r.doi)));
    }
    const cp=el(doc,'button',{type:'button','class':'sc-ref-chip','data-safe':'view',text:t('복사')},acts);
    cp.addEventListener('click',()=>{
     copyText(session,r.raw||r.text);
     cp.textContent=t('복사됨');
     try{doc.defaultView.setTimeout(()=>{if(cp.isConnected)cp.textContent=t('복사');},1200);}catch(_){}
    });
   }
   session.citePopAnchor=anchorRect||null;
   session.citePop.hidden=false;
   repositionCitationPopover(session);
  }
  /* The citation card (cite-card.js): a citation clicked in the paper opens a card with the work it cites and why the paper
     cites it. Zotero's structure, when it is at hand, adds the sentence the citation stands in. Without the module the
     older popover above answers the click. */
  function citationDetailAt(session,pageIndex,x,y){
   try{
    const data=sdtNow(session);if(!data||!PSt||!Number.isInteger(pageIndex)||!Number.isFinite(x)||!Number.isFinite(y))return null;
    return PSt.citationDetail(data.structure,PSt.citationAt(data.citations,pageIndex,x,y));
   }catch(error){log(error);return null;}
  }
  // Where a node of ours over the text sits in the PDF: its page (from 0) and the PDF point at its middle.
  function pdfPointOf(session,node){
   try{
    const page=node&&node.closest&&node.closest('.page[data-page-number]');if(!page||!PSt)return null;
    const page1=Number(page.getAttribute('data-page-number')),nr=node.getBoundingClientRect(),pr=page.getBoundingClientRect();
    if(!(page1>0)||!(pr.width>0)||!(pr.height>0))return null;
    const point=PSt.fractionToPdf(((nr.left+nr.right)/2-pr.left)/pr.width,((nr.top+nr.bottom)/2-pr.top)/pr.height,liveViewport(session,page1));
    return point?{pageIndex:page1-1,x:point[0],y:point[1]}:null;
   }catch(error){log(error);return null;}
  }
  function openCiteCard(session,{refs=[],label='',anchor=null,detail=null}={}){
   if(session.destroyed||!citeCard||!refs.length)return false;
   // The sentence the reader clicked goes with the card only when Zotero's citation names the same works.
   let context=null;
   if(detail&&SC&&typeof SC.refsFor==='function'&&(detail.here||(detail.others||[]).length)){
    const named=new Set(SC.refsFor(session.refs||[],detail.refs||[]).map(r=>r.id));
    if(refs.every(r=>named.has(r.id)))context={here:detail.here||null,others:detail.others||[]};
   }
   try{return !!citeCard.open(session,{refs,label:label||(detail&&detail.marker)||'',anchor,context});}catch(error){log(error);return false;}
  }
  /* A citation or a figure number of the layout translation pressed (layout-translate.js), answered as one of
     the original's (wireFigureLinks). A citation's card gets the original's sentence in the same paragraph that cites
     the same references, for its reason. */
  function citationInUnit(session,unitKey,numbers){
   try{
    const data=sdtNow(session);if(!data||!PSt||!unitKey||!numbers.length)return null;
    const unit=(data.units||[]).find(u=>u.key===unitKey);if(!unit)return null;
    const heads=(unit.parts||[]).map(p=>Array.isArray(p.ref)?p.ref.join('.'):'').filter(Boolean);
    const here=(data.citations||[]).filter(c=>{const k=Array.isArray(c.path)?c.path.join('.'):'';return heads.some(h=>k===h||k.startsWith(h+'.'));});
    const want=numbers.join(','),named=c=>PSt.markerNumbers(c.marker);
    const pick=here.find(c=>named(c).join(',')===want)||here.find(c=>named(c).some(n=>numbers.includes(n)));
    return pick?PSt.citationDetail(data.structure,pick):null;
   }catch(error){log(error);return null;}
  }
  function openTranslatedLink(session,{kind='',numbers=[],label='',fig='',which='primary',rect=null,shift=false,unit='',panels=[]}={}){
   if(!session||session.destroyed)return false;
   let anchor=null;
   try{
    // The translation column is in the reader's own document: its rectangle is already where it is on screen.
    const view=which==='column'?null:viewOf(session.reader,which),frame=view&&view._iframe&&view._iframe.getBoundingClientRect();
    if(rect&&frame)anchor={left:frame.left+rect.left,top:frame.top+rect.top,bottom:frame.top+rect.bottom,right:frame.left+rect.right};
    else if(rect)anchor=rect;
   }catch(_){}
   if(kind==='fig'){
    loadFigures(session).then(()=>{
     if(session.destroyed)return;
     const want=allFigItems(session).find(f=>String(f.id||f.label||'')===String(fig));if(!want)return;
     closeCitationPopover(session);session.figFollow=false;paintFigureFollow(session);
     if(shift){session.figHeld=want;openLightbox(session,want);return;}
     setFigureOpen(session,true,{tab:'figures',focus:want,panels});
    }).catch(error=>log(error));
    return true;
   }
   if(kind!=='cite'||!numbers.length)return false;
   if(citeCard&&!sdtNow(session))sdt(session).catch(error=>log(error));
   loadFigures(session).then(()=>{
    if(session.destroyed)return;
    const refs=numbers.map(n=>(session.refs||[]).find(r=>Number(r.num)===n)).filter(Boolean);
    if(!refs.length)return;
    const detail=citationInUnit(session,unit,numbers);
    if(!openCiteCard(session,{refs,label,anchor,detail}))openCitationPopover(session,refs.map(r=>r.id),label,anchor);
   }).catch(error=>log(error));
   return true;
  }
  // Zotero 10's own citation links (drawn from its structure): the hook in cite-card.js hands the click here.
  /* The click was taken from Zotero (the list was read, hookCitations' ready), so it ends in the card: should reading
     the rest of the paper's figures fail meanwhile, the card opens with the reference list already in hand. The
     sentence the citation stands in comes from Zotero's structure: read now if nothing read it yet (the figure hover
     off), waited for a moment, and there for the next click if it takes longer. */
  const CITE_SDT_WAIT=1500;
  /* The click a card is waited for is the last one: a press anywhere in the reader or on the paper, Esc, or another
     citation clicked meanwhile is the reader moving on, and the card that was coming does not come. */
  const supersedeCite=session=>(session.citeSeq=(session.citeSeq||0)+1);
  function openZoteroCitation(session,p){
   const seq=supersedeCite(session);
   // The file as it is at the click (a reload not seen yet is seen first): a card is shown only for that file.
   try{noteView(session);}catch(error){log(error);}
   const gen=session.fileGen||0;
   const structureRead=sdtNow(session)?null:Promise.race([sdt(session).catch(error=>{log(error);return null;}),sleepIn(session.doc.defaultView,CITE_SDT_WAIT)]);
   const show=()=>{
    if(session.destroyed||!SC||session.citeSeq!==seq)return;
    // Nor after a reload: the citation was clicked on the file before, at a place the new one may not have.
    try{noteView(session);}catch(error){log(error);}
    if((session.fileGen||0)!==gen)return;
    const overlay=p&&p.overlay||{},refs=SC.refsFor(session.refs||[],overlay.references||[]);
    const pos=overlay.position||{},rect=Array.isArray(pos.rects)&&pos.rects[0];
    const detail=rect?citationDetailAt(session,pos.pageIndex,(rect[0]+rect[2])/2,(rect[1]+rect[3])/2):null;
    openCiteCard(session,{refs,anchor:p&&p.anchor||null,detail});
   };
   const listed=loadFigures(session).then(()=>true,error=>{log(error);return Array.isArray(session.refs);});
   Promise.all([listed,structureRead]).then(([ok])=>{if(ok)show();}).catch(error=>log(error));
  }
  /* Zotero's citation links in each pane. A view whose page frame has not loaded yet cannot be hooked: it gets nothing
     now and is tried again on the next tick (sync runs every second), never written off. A click is taken from Zotero
     only once the panel has read the paper's reference list and figures to the end (a second or so after the paper
     opens); before that, and if they could not be read, Zotero's own link goes to the reference list as it always did.
     After a reload (pages turned or taken out) the list is read again from the new file: the links are Zotero's until
     it is in (a password given makes no new file, and changes nothing). */
  function hookCitations(session){
   if(!citeCard||session.probing||session.destroyed)return;
   for(const which of ['primary','secondary']){
    const view=viewOf(session.reader,which),slot=which==='primary'?'citeHook':'citeHook2',held=session[slot];
    if(held&&held.view===view)continue;
    if(held){try{held.unhook();}catch(_){}session[slot]=null;}
    if(!view)continue;
    try{
     const unhook=citeCard.hookZoteroCitations(session,view,p=>openZoteroCitation(session,p),{ready:()=>{if(session.destroyed)return false;try{noteView(session);}catch(error){log(error);}return session.figuresReady===true&&Array.isArray(session.refs)&&(session.listGen||0)===(session.fileGen||0);}});
     if(typeof unhook==='function')session[slot]={view,unhook};
    }catch(error){log(error);}
   }
  }
  function focusReferenceInRail(session,refId){
   const opened=session.openRefs||(session.openRefs=new Set());
   opened.add(refId);
   setFigureOpen(session,true,{tab:'refs'});
   loadFigures(session).then(()=>{
    if(session.destroyed||!session.figOpen)return;
    session.figTab='refs';paintFigureTab(session);renderReferencesTab(session);
    const card=session.fig&&session.fig.refsHost&&session.fig.refsHost.querySelector(`[data-ref-id="${refId}"]`);
    if(card){
     card.setAttribute('data-flash','true');
     try{card.scrollIntoView&&card.scrollIntoView({block:'center'});}catch(_){}
     try{session.doc.defaultView.setTimeout(()=>{if(card.isConnected)card.removeAttribute('data-flash');},1600);}catch(_){}
    }
   }).catch(log);
  }

  /* ---- 본문 속 "Fig. 1A", "Table 1", "¹⁻⁵", "[1–5]", "(Author et al., 2022)" 정식 논문 링크 ---- */
  const FIG_LINK='data-sc-ra-fig';
  const REF_LINK='data-sc-ra-ref';
  const LINKS_AFTER=1500;
  const VIEWER_LINK_CSS=
   `[${FIG_LINK}]{position:absolute;z-index:7;cursor:pointer;border-radius:3px;box-sizing:border-box;`+
   `border-bottom:1.5px solid rgba(48,96,216,0.58);background:rgba(48,96,216,0.045);`+
   `transition:background-color 120ms ease,border-color 120ms ease}`+
   `[${FIG_LINK}]:hover{background:rgba(48,96,216,0.14);border-bottom-color:rgba(48,96,216,0.95)}`+
   `[${REF_LINK}]{position:absolute;z-index:7;cursor:pointer;border-radius:3px;box-sizing:border-box;`+
   `border-bottom:1.25px dotted rgba(48,96,216,0.62);background:rgba(48,96,216,0.03);`+
   `transition:background-color 120ms ease,border-color 120ms ease}`+
   `[${REF_LINK}]:hover{background:rgba(48,96,216,0.16);border-bottom-style:solid;border-bottom-color:rgba(48,96,216,0.95)}`+
   `:root[data-color-scheme=dark] [${FIG_LINK}]{border-bottom-color:rgba(122,167,255,0.68);background:rgba(122,167,255,0.09)}`+
   `:root[data-color-scheme=dark] [${FIG_LINK}]:hover{background:rgba(122,167,255,0.22);border-bottom-color:rgba(155,190,255,0.95)}`+
   `:root[data-color-scheme=dark] [${REF_LINK}]{border-bottom-color:rgba(122,167,255,0.68);background:rgba(122,167,255,0.06)}`+
   `:root[data-color-scheme=dark] [${REF_LINK}]:hover{background:rgba(122,167,255,0.22);border-bottom-style:solid;border-bottom-color:rgba(155,190,255,0.95)}`;

  function injectViewerStyle(session,doc){
   if(!doc||session.viewerStyle&&session.viewerStyle.ownerDocument===doc&&session.viewerStyle.isConnected)return;
   try{if(session.viewerStyle)session.viewerStyle.remove();}catch(_){}
   try{
    const style=doc.createElementNS(HTML,'style');
    style.setAttribute('data-sc-ra-style','1');
    style.textContent=VIEWER_LINK_CSS;
    (doc.head||doc.documentElement).appendChild(style);
    session.viewerStyle=style;
   }catch(_){}
  }
  function clearFigureLinks(session){
   for(const node of session.figLinks||[])try{node.remove();}catch(_){}
   session.figLinks=[];
   session.linkedLayers=new WeakMap();
   session.lastLinkStamp='';
  }
  function clearViewerStyle(session){
   try{session.viewerStyle&&session.viewerStyle.remove();}catch(_){}
   session.viewerStyle=null;
  }
  /* pdf.js builds its text layer with disableNormalization:true (viewer.mjs: TextLayerBuilder.render),
     so what stands in the DOM is what the font had: "ﬁ" as one character, a typographic minus, a
     non-breaking space. "ﬁg. 1b" is not "fig. 1b" to a regular expression, and a paper set in a font
     with ligatures loses every mention it has. The same walk also has to put something between two
     lines: pdf.js ends a line with <br> and the span before it rarely ends in a space, so "in" at the
     end of one line and "Fig. 1B" at the start of the next read as "inFig. 1B" and the mention is
     gone — while "Fig. 1" above "because" reads as "Fig. 1because" and underlines the b of because.

     The raw text is what the offsets of the Range are measured in, so it must not change length. The
     match runs on a normalised copy instead, with a map back: one entry per normalised character,
     holding the raw offset it came from. */
  function textLayerRun(doc,layer){
   const parts=[];let raw='';
   let walker=null;
   const SHOW=doc.defaultView&&doc.defaultView.NodeFilter?(doc.defaultView.NodeFilter.SHOW_TEXT|doc.defaultView.NodeFilter.SHOW_ELEMENT):5;
   try{walker=doc.createTreeWalker(layer,SHOW);}catch(_){return {parts,text:'',map:[0]};}
   for(let node=walker.nextNode();node;node=walker.nextNode()){
    const type=Number(node.nodeType)||0;
    if(type===1){
     // A line ended. One space stands for it, belonging to no span, so no match can start or end in it.
     const name=String(node.nodeName||node.tagName||'').toLowerCase();
     if(name==='br'&&raw&&!/\s$/.test(raw))raw+=' ';
     continue;
    }
    if(type!==3)continue;
    const value=String(node.nodeValue||'');
    if(!value)continue;
    parts.push({node,at:raw.length,len:value.length});
    raw+=value;
   }
   const {text,map}=FIG.normalizeRun(raw);
   return {parts,text,map};
  }
  // A match found in the normalised copy, back in the raw offsets the Range is measured in.
  const rawAt=(map,at)=>FIG.rawOffset(map,at);
  function rangeBoxes(doc,pageRect,parts,start,end){
   /* A match that begins at offset 0 of a span — "(" then "Fig. 1B", which is how pdf.js splits a
      parenthesis from the words after it — used to be anchored to the END of the span before it, and
      across a line break that is the end of the previous LINE. The range then reached back over the
      break and Gecko returned a stray rectangle there. A start belongs to the span it is inside; an
      end belongs to the span it is at the end of. */
   const place=(at,end_)=>{
    for(const part of parts){
     if(!part.node)continue;
     if(end_?(at>part.at&&at<=part.at+part.len):(at>=part.at&&at<part.at+part.len))return {node:part.node,offset:at-part.at};
    }
    return null;
   };
   const from=place(start,false),to=place(end,true);
   if(!from||!to)return [];
   let range=null,rects=[];
   try{range=doc.createRange();range.setStart(from.node,from.offset);range.setEnd(to.node,to.offset);rects=Array.from(range.getClientRects());}catch(_){rects=[];}
   try{range&&range.detach&&range.detach();}catch(_){}
   const out=[];
   for(const r of rects){
    if(!(r.width>0.5&&r.height>0.5))continue;
    out.push({
     left:((r.left-pageRect.left)/pageRect.width)*100,
     top:((r.top-pageRect.top)/pageRect.height)*100,
     width:(r.width/pageRect.width)*100,
     height:(r.height/pageRect.height)*100
    });
   }
   return out;
  }
  function mentionBoxes(doc,pageEl,layer,items,run){
   const out=[],{parts,text,map}=run;
   if(!text)return out;
   const page=pageEl.getBoundingClientRect();
   if(!(page.width>0&&page.height>0))return out;
   for(const hit of FIG.mentionSpans(text,{tables:true})){
    const matched=FIG.matchMention(items,hit);
    if(!matched)continue;
    // The panels it names ("Fig. 4c", "Figs. 2b–d", "Fig. 4c,d"), for the card and the figure column.
    let panels=[];try{panels=typeof FIG.mentionPanels==='function'?FIG.mentionPanels(text,hit,matched.number):[];}catch(error){log(error);}
    for(const b of rangeBoxes(doc,page,parts,rawAt(map,hit.start),rawAt(map,hit.end))){
     out.push({...b,item:matched,numbers:hit.numbers,panels});
    }
   }
   return out;
  }
  /* Find bracketed ([1–5]), author-year ((Tesson et al., 2022)), AND superscript numeric (1–5, 6, 12–14)
     inline reference citations on one laid-out PDF page. */
  function citationBoxes(doc,pageEl,layer,refs,pageNum,run){
   const out=[];
   if(!refs||!refs.length)return out;
   const page=pageEl.getBoundingClientRect();
   if(!(page.width>0&&page.height>0))return out;
   const byNum=new Map(),byId=new Map();let maxNum=0;
   for(const r of refs){byId.set(r.id,r);if(r.num>0){byNum.set(r.num,r);if(r.num>maxNum)maxNum=r.num;}}
   const seenRects=[];
   const overlaps=b=>seenRects.some(s=>Math.abs(s.left-b.left)<0.6&&Math.abs(s.top-b.top)<0.6);

   // 1. Bracketed & Author-Year citations via Range
   const {parts,text,map}=run;
   if(text){
    for(const hit of FIG.citationSpans(text,refs)){
     for(const b of rangeBoxes(doc,page,parts,rawAt(map,hit.start),rawAt(map,hit.end))){
      if(overlaps(b))continue;
      seenRects.push(b);
      out.push({...b,refIds:hit.refIds,label:hit.text});
     }
    }
   }

   // 2. Visually superscript numeric citations (bioRxiv / Nature / Science style, e.g. systems¹⁻⁵, (BREX)⁶)
   if(maxNum>0){
    /* pdf.js wraps marked content in <span class="markedContent">, which carries display:contents —
       its getBoundingClientRect() is 0x0 and its textContent is a whole subtree. Counting those as
       neighbours exhausts the four-span lookback on a tagged PDF (Nature, Science, a Word export)
       and every superscript citation in it is silently skipped. */
    const spans=Array.from(layer.querySelectorAll('span:not(.markedContent)')).filter(s=>s.childNodes.length&&String(s.textContent||'').trim());
    for(let i=1;i<spans.length;i++){
     const sp=spans[i];
     const raw=String(sp.textContent||'').trim();
     if(!/^\d{1,3}(?:\s*[,\u2013\u2014-]\s*\d{1,3})*$/.test(raw))continue;
     const r=sp.getBoundingClientRect();
     if(!(r.width>1&&r.height>1))continue;
     let prev=null,prevR=null;
     for(let j=i-1;j>=Math.max(0,i-4);j--){
      const cand=spans[j],cr=cand.getBoundingClientRect();
      if(!(cr.width>1&&cr.height>1))continue;
      const vOverlap=Math.min(cr.bottom,r.bottom)-Math.max(cr.top,r.top);
      if(vOverlap>=-cr.height*0.35&&r.left>=cr.right-cr.height*0.6&&r.left-cr.right<cr.height*1.4){
       prev=cand;prevR=cr;break;
      }
     }
     if(!prev||!prevR)continue;
     const isSup=(r.height<prevR.height*0.86)||(r.bottom<prevR.bottom-prevR.height*0.14);
     if(!isSup)continue;
     const prevText=String(prev.textContent||'');
     const nextText=spans[i+1]?String(spans[i+1].textContent||''):'';
     if(!FIG.isSafeSupContext(raw,prevText,maxNum,nextText))continue;
     const nums=FIG.expandNumericList(raw,maxNum).filter(n=>byNum.has(n));
     if(!nums.length)continue;
     const b={
      left:((r.left-page.left)/page.width)*100,
      top:((r.top-page.top)/page.height)*100,
      width:(r.width/page.width)*100,
      height:(r.height/page.height)*100
     };
     if(overlaps(b))continue;
     seenRects.push(b);
     const refIds=nums.map(n=>byNum.get(n).id);
     out.push({...b,refIds,label:raw});
     if(pageNum>0){
      for(const id of refIds){
       const ref=byId.get(id);
       if(ref&&!ref.citedPages.includes(pageNum)){
        ref.citedPages.push(pageNum);
        ref.citedPages.sort((a,b_)=>a-b_);
        ref.citeCount=Math.max(ref.citeCount+1,ref.citedPages.length);
       }
      }
     }
    }
   }
   return out;
  }
  // `page`: only that one, when the links of the others stand (pdf.js says which page it has drawn).
  function drawFigureLinks(session,{force=false,page=0}={}){
   const items=allFigItems(session),refs=session.refs||[];
   if(session.destroyed||(!items.length&&!refs.length))return 0;
   const doc=viewerDoc(session.reader);
   if(!doc)return 0;
   injectViewerStyle(session,doc);
   const stamp=`${items.length}:${refs.length}`;
   const all=!(page>0)||force||session.lastLinkStamp!==stamp||!session.linkedLayers;
   if(force||session.lastLinkStamp!==stamp||!session.linkedLayers){
    clearFigureLinks(session);
    session.linkedLayers=new WeakMap();
    session.lastLinkStamp=stamp;
   }else{
    session.figLinks=(session.figLinks||[]).filter(n=>n&&n.isConnected);
   }
   /* The bibliography names other papers' figures and other papers' numbers, so it gets no links.
      A single floor was wrong for the papers that need it most: Nature and bioRxiv put Methods and
      Extended Data AFTER the references, so the body outlasts them, and the floor became Infinity —
      which painted links across the whole bibliography instead of none. The reference list is a BAND
      of pages, not a floor: the pages its own entries sit on, and nothing else. */
   const refPages=new Set();
   for(const r of refs){const n=Number(r.page);if(Number.isFinite(n)&&n>0)refPages.add(n);}
   const bodyPages=session.figBody&&session.figBody.size?session.figBody:null;
   // A page the body also speaks on is a page of the body: a reference list rarely shares one.
   if(bodyPages)for(const n of Array.from(refPages))if(bodyPages.has(n))refPages.delete(n);
   let drawn=0;
   for(const pageEl of Array.from(doc.querySelectorAll(all?'.page[data-page-number]':`.page[data-page-number="${page}"]`))){
    const layer=pageEl.querySelector('.textLayer');
    if(!layer)continue;
    const pageNum=Number(pageEl.getAttribute('data-page-number'))||0;
    if(refPages.has(pageNum))continue;
    /* Incremental: skip pages whose current textLayer is already stamped so scrolling never flickers links. pdf.js keeps
       a page's text layer through a change of scale and takes every other child of the page away (PDFPageView.reset,
       as when the figure column opens and the paper is fitted to what is left): a page whose links went is drawn again,
       or a mention worked once and never after. */
    const had=session.linkedLayers.get(layer);
    if(had&&had.stamp===stamp&&pageEl.querySelectorAll(`[${FIG_LINK}],[${REF_LINK}]`).length>=had.count)continue;
    for(const old of Array.from(pageEl.querySelectorAll(`[${FIG_LINK}],[${REF_LINK}]`)))try{old.remove();}catch(_){}
    let pageCount_=0;
    // The page's text is walked once for both, and every place measured before the first link is put on the page.
    const run=textLayerRun(doc,layer),mentions=items.length?mentionBoxes(doc,pageEl,layer,items,run):[],cited=refs.length?citationBoxes(doc,pageEl,layer,refs,pageNum,run):[];
    if(items.length){
     for(const box of mentions){
      const item=box.item;
      const link=doc.createElementNS(HTML,'div');
      link.setAttribute(FIG_LINK,String(item.number||0));
      link.setAttribute('data-sc-ra-fig-id',String(item.id||item.label));
      // The panels it names go with it; what it is, the card says while the pointer rests on it (no tooltip under it).
      const named=box.panels&&box.panels.length?box.panels:null;
      if(named)link.setAttribute('data-sc-ra-fig-panels',named.join(','));
      const snippet=item.text?item.text.slice(0,90)+(item.text.length>90?'…':''):'';
      link.setAttribute('role','link');
      link.setAttribute('aria-label',`${item.label}${named?' '+panelName(named):''} · p.${item.page} (${t('클릭: 옆에 보기 · Shift+클릭: 크게 보기')})${snippet?' — '+snippet:''}`);
      link.style.cssText=`left:${box.left}%;top:${box.top}%;width:${box.width}%;height:${box.height}%;`;
      pageEl.appendChild(link);
      session.figLinks.push(link);
      pageCount_++;drawn++;
     }
    }
    if(refs.length){
     for(const box of cited){
      const first=refs.find(r=>r.id===box.refIds[0]);
      const link=doc.createElementNS(HTML,'div');
      link.setAttribute(REF_LINK,box.refIds.join(','));
      link.setAttribute('data-sc-ra-ref-label',String(box.label||''));
      const tip=first?`${first.num?'['+first.num+'] ':''}${first.text.slice(0,110)}${box.refIds.length>1?` (+${box.refIds.length-1})`:''}`:t('참고문헌');
      link.setAttribute('title',tip);
      link.style.cssText=`left:${box.left}%;top:${box.top}%;width:${box.width}%;height:${box.height}%;`;
      pageEl.appendChild(link);
      session.figLinks.push(link);
      pageCount_++;drawn++;
     }
    }
    // Only stamp once the textLayer actually contains text nodes (so empty pre-render layers re-run once populated).
    if(pageCount_>0||String(layer.textContent||'').trim().length>10)session.linkedLayers.set(layer,{stamp,count:pageCount_});
   }
   return drawn;
  }
  function wireFigureLinks(session){
   const doc=viewerDoc(session.reader);
   if(!doc||session.figClick)return;
   let down=null;
   session.figDown=event=>{
    supersedeCite(session);
    hidePeek(session);
    down={x:Number(event.clientX)||0,y:Number(event.clientY)||0};
    const onRef=!!(event.target&&event.target.closest&&event.target.closest('['+REF_LINK+']'));
    if(!onRef&&session.citePop&&!session.citePop.hidden)closeCitationPopover(session);
    try{if(!onRef&&citeCard&&citeCard.isOpen(session))citeCard.close(session);}catch(error){log(error);}
   };
   on(session,doc,'pointerdown',session.figDown,true);
   /* A mention the pointer rests on shows its figure (showPeek). Zotero previews a link of the PDF itself from
      the move once it has reached the page (reader.js _handlePointerMove, on the viewer's window): a move over a
      mention of ours ends here, so its preview of the caption's page does not open as well. Moves with a button held
      (a selection being made) are Zotero's. */
   session.figPeekMove=event=>{
    try{
     const node=event.target&&event.target.closest&&event.target.closest('['+FIG_LINK+']');
     if(!node||Number(event.buttons)){if(session.peek&&(session.peek.node||session.peek.timer))hidePeek(session);return;}
     try{event.stopPropagation&&event.stopPropagation();}catch(_){}
     schedulePeek(session,node);
    }catch(error){log(error);}
   };
   // Off the mention, out of the page (into the panel, the sidebar), scrolled or typed at: the card goes.
   session.figPeekOut=event=>{
    try{
     const p=session.peek;if(!p||!p.node)return;
     const to=event.relatedTarget,into=to&&to.closest&&to.closest('['+FIG_LINK+']');
     if(into!==p.node)hidePeek(session);
    }catch(error){log(error);}
   };
   session.figPeekAway=()=>{if(session.peek&&(session.peek.node||session.peek.timer))hidePeek(session);};
   on(session,doc,'pointermove',session.figPeekMove,true);
   on(session,doc,'pointerout',session.figPeekOut,true);
   on(session,doc,'wheel',session.figPeekAway,true);
   on(session,doc,'keydown',session.figPeekAway,true);
   /* Zotero's own PDF view listens for pointerup on the viewer's WINDOW and navigates the reader to
      whatever it finds under the pointer (reader.js: PDFView._init registers pointerdown/mousedown in
      the capture phase and pointerup in the bubble phase; _handlePointerUp calls navigate()). A bubble
      listener on the window is the LAST thing a pointerup reaches, so a capture listener on the
      document is the first: the press is answered here and the event is stopped, or the paper scrolls
      away to the figure's page before the click we were waiting for is ever dispatched. The click is
      still listened for, because a press that never became a pointerup (a pen, an assistive device)
      still has to work; whichever comes first does the work and the other is swallowed. */
   const act=event=>{
    // The other button (Ctrl with a click on a Mac) opens Zotero's menu: the link under it is not pressed.
    if(event.button||(event.ctrlKey&&isMacOS())){down=null;return;}
    try{
     if(down&&(Math.abs((Number(event.clientX)||0)-down.x)>5||Math.abs((Number(event.clientY)||0)-down.y)>5)){down=null;return;}
     down=null;
     try{const sel=doc.defaultView&&doc.defaultView.getSelection&&String(doc.defaultView.getSelection()||'').trim();if(sel)return;}catch(_){}
     const onLink=!!(event.target&&event.target.closest&&(event.target.closest('['+FIG_LINK+']')||event.target.closest('['+REF_LINK+']')));
     // One press, one answer: pointerup does it and the click that follows is swallowed, or the other way round.
     if(onLink&&Date.now()-(session.figActedAt||0)<700){stopIt(event);return;}
     if(onLink)session.figActedAt=Date.now();

     const figNode=event.target&&event.target.closest&&event.target.closest('['+FIG_LINK+']');
     if(figNode){
      const id=figNode.getAttribute('data-sc-ra-fig-id');
      const number=Number(figNode.getAttribute(FIG_LINK));
      const pool=allFigItems(session);
      const want=(id&&pool.find(f=>f.id===id))||pool.find(f=>f.kind==='figure'&&f.number===number)||pool.find(f=>f.number===number);
      if(!want)return;
      stopIt(event);
      hidePeek(session);
      closeCitationPopover(session);
      session.figFollow=false;
      paintFigureFollow(session);
      // Shift/Cmd/Ctrl+click pops the full-screen Lightbox immediately; plain click opens the Left Rail (Esc closes either!).
      if(event.shiftKey||event.metaKey||event.ctrlKey){
       session.figHeld=want;
       openLightbox(session,want);
       return;
      }
      /* Pass focus directly so setFigureOpen draws the clicked figure once with zero double-render flash. Each press
         shows what that mention names: "Fig. 4c" panel c of figure 4, "Fig. 4" the whole of it. */
      setFigureOpen(session,true,{tab:'figures',focus:want,panels:linkPanels(figNode)});
      return;
     }

     const refNode=event.target&&event.target.closest&&event.target.closest('['+REF_LINK+']');
     if(refNode){
      const ids=String(refNode.getAttribute(REF_LINK)||'').split(',').filter(Boolean);
      if(!ids.length)return;
      stopIt(event);
      const label=refNode.getAttribute('data-sc-ra-ref-label')||'';
      let anchor=null;
      try{
       const nr=refNode.getBoundingClientRect();
       const fr=viewOf(session.reader)&&viewOf(session.reader)._iframe&&viewOf(session.reader)._iframe.getBoundingClientRect();
       if(nr&&fr)anchor={left:fr.left+nr.left,top:fr.top+nr.top,bottom:fr.top+nr.bottom,right:fr.left+nr.right};
       else if(nr)anchor=nr;
      }catch(_){}
      // Read where the link is now: the page may be drawn again before the references are in.
      const point=pdfPointOf(session,refNode);
      if(citeCard&&!sdtNow(session))sdt(session).catch(error=>log(error));
      loadFigures(session).then(()=>{
       if(session.destroyed)return;
       const refs=ids.map(id=>(session.refs||[]).find(r=>r.id===id)).filter(Boolean);
       const detail=point?citationDetailAt(session,point.pageIndex,point.x,point.y):null;
       if(!openCiteCard(session,{refs,label,anchor,detail}))openCitationPopover(session,ids,label,anchor);
      }).catch(error=>log(error));
     }
    }catch(error){log(error);}
   };
   session.figClick=act;
   session.figUp=act;
   on(session,doc,'pointerup',session.figUp,true);
   on(session,doc,'click',session.figClick,true);
  }
  /* Taken for good: Zotero's handlers sit on the viewer's window, and an event that is merely
     defaulted-away still reaches them. */
  function stopIt(event){
   try{event.preventDefault&&event.preventDefault();}catch(_){}
   try{event.stopPropagation&&event.stopPropagation();}catch(_){}
   try{event.stopImmediatePropagation&&event.stopImmediatePropagation();}catch(_){}
  }
  function refreshFigureLinks(session){
   if(session.destroyed)return;
   loadFigures(session).then(()=>{
    if(session.destroyed)return;
    wireFigureLinks(session);
    drawFigureLinks(session);
   }).catch(error=>log(error));
  }
  /* ---- the figure a mention points at, while the pointer rests on it ------------------------------------
     Zotero's own preview of a link in the PDF (reader.js PreviewPopup) is the page the link goes to, drawn large around
     the point it names; in a Nature paper that point is the caption, and the figure's top half is cut off. A mention the
     panel has a link for shows its figure in a card instead: the figure's box on its page (regionOf), or the panels the
     mention names (panelsOf), with what the caption says of them. The card is a picture to look at: the pointer goes
     through it, and it goes when the pointer leaves the mention, presses, scrolls or types. Zotero's preview is kept
     off while a mention of ours is pointed at and a moment after (data-sc-peek, reader-assist.css): a move it saw
     before ours may have started one. */
  const PEEK_DELAY=220,PEEK_WIDTH=420,PEEK_QUIET=900,PANEL_WAIT=600;
  const figKey=figure=>String(figure&&(figure.id||figure.label)||'')+'@'+String(figure&&figure.page||'');
  const panelList=panels=>{const list=Array.isArray(panels)?panels.map(x=>String(x||'').trim()).filter(x=>/^[a-zA-Z]$/.test(x)).slice(0,16):[];return list.length?list:null;};
  const linkPanels=node=>panelList(String(node&&node.getAttribute&&node.getAttribute('data-sc-ra-fig-panels')||'').split(','));
  // "c", "b–d", "a, c": the panels named, as a mention writes them.
  function panelName(letters){
   const list=(letters||[]).map(String).filter(Boolean);
   if(list.length>2){const codes=list.map(x=>x.toLowerCase().charCodeAt(0));if(codes.every((c,i)=>!i||c===codes[i-1]+1))return list[0]+'\u2013'+list[list.length-1];}
   return list.join(', ');
  }
  // The free area a card over the paper goes in: between the reader's sidebar (and the figure column) and the panel.
  function cardBounds(session){
   return {minLeft:sidebarWidth(session)+(Number(session.figPushed)||0)+12,maxRight:docWidth(session)-endWidth(session)-12,top:TOP+8,bottom:viewHeight(session)-(Number(session.pinBottomPushed)||0)-8};
  }
  /* Where the panels of a figure are on its page: FIG.panelLayout over the words pdf.js reads there, once a figure and
     file, and once Zotero's map of the paper is in (the figure's box comes from it). null when the box is not known or
     no panel letters are found in it (a figure that is one picture, as Nature's Extended Data are): it is shown whole.
     panelsCached says without reading: undefined when not read yet. */
  const panelGen=session=>(session.fileGen||0)+':'+(session.sdtGen||0)+':'+(session.sdtData?1:0);
  function panelsCached(session,item){
   const cache=session.panelCache,key=figKey(item);
   if(!cache||cache.gen!==panelGen(session)||!cache.layouts.has(key))return undefined;
   return cache.layouts.get(key);
  }
  async function panelsOf(session,item){
   if(!item||session.destroyed||typeof FIG.panelLayout!=='function')return null;
   const region=regionOf(session,item);if(!region)return null;
   const gen=panelGen(session);
   let cache=session.panelCache;
   if(!cache||cache.gen!==gen)cache=session.panelCache={gen,words:new Map(),layouts:new Map()};
   const key=figKey(item);
   if(cache.layouts.has(key))return cache.layouts.get(key);
   let words=cache.words.get(region.index);
   if(!words){
    words=await pageWords(session,Math.round(Number(item.page)));
    if(session.destroyed||session.panelCache!==cache||!words)return null;
    cache.words.set(region.index,words);
   }
   let layout=null;try{layout=FIG.panelLayout(words,region.rect);}catch(error){log(error);}
   cache.layouts.set(key,layout);
   return layout;
  }
  // The short upright words of a page as pdf.js reads them, in PDF points with y up: a figure's panel letters are among them.
  async function pageWords(session,pageNum){
   try{
    const win=viewerWindow(session.reader),app=win&&waive(win.PDFViewerApplication),pdf=app&&waive(app.pdfDocument);
    if(!pdf||typeof pdf.getPage!=='function'||!(pageNum>=1))return null;
    const page=waive(await waive(pdf).getPage(pageNum));
    if(!page||typeof page.getTextContent!=='function')return null;
    const content=waive(await waive(page).getTextContent());
    const out=[];
    for(const raw of Array.from(content&&content.items||[])){
     const it=waive(raw),str=String(it&&it.str||'').trim();
     if(!str||str.length>4)continue;
     const m=Array.from(it.transform||[]).map(Number);
     if(m.length<6||!m.every(Number.isFinite)||Math.abs(m[1])>0.01||Math.abs(m[2])>0.01||!(m[0]>0)||!(m[3]>0))continue;
     const size=m[3],width=Number(it.width)>0?Number(it.width):size*0.6,height=Number(it.height)>0?Number(it.height):size;
     out.push({str,x0:m[4],y0:m[5],x1:m[4]+width,y1:m[5]+height,size,font:String(it.fontName||'')});
    }
    return out;
   }catch(error){log(error);return null;}
  }
  // The row of panels over the figure in the column: 전체, then each letter printed on it; the ones shown are pressed.
  function paintFigurePanels(session,figure,layout){
   const fig=session.fig,row=fig&&fig.panels;if(!row)return;
   const letters=layout&&Array.isArray(layout.letters)?layout.letters:[];
   const doc=session.doc,chosen=(session.figPanels||[]).map(x=>x.toLowerCase());
   const shown=chosen.filter(x=>letters.some(l=>l.toLowerCase()===x));
   row.replaceChildren();row.setAttribute('data-for',figKey(figure));
   row.hidden=letters.length<2;
   if(row.hidden)return;
   const add=(label,panels,pressed,title)=>{
    const b=el(doc,'button',{type:'button','class':'sc-ra-seg-btn','data-safe':'view','aria-pressed':String(pressed),title,text:label},row);
    b.addEventListener('click',()=>{if(session.figHeld)showFigure(session,session.figHeld,{panels});});
   };
   add(t('전체'),null,!shown.length,t('그림 전체'));
   for(const l of letters)add(l,[l],shown.includes(l.toLowerCase()),T('{0} 패널',l));
  }
  // What the caption says of the panels shown, under the figure; nothing while the whole figure is shown.
  function paintPanelCaption(session,figure){
   const fig=session.fig;if(!fig)return;
   if(fig.panels&&fig.panels.getAttribute('data-for')!==figKey(figure)){fig.panels.hidden=true;fig.panels.replaceChildren();fig.panels.removeAttribute('data-for');}
   if(!fig.panelCap)return;
   const said=session.figPanels&&typeof FIG.panelCaption==='function'?FIG.panelCaption(figure.text||'',session.figPanels):'';
   fig.panelCap.textContent=said;fig.panelCap.hidden=!said;
  }
  function peekCard(session){
   const p=session.peek||(session.peek={node:null,timer:0,token:0,quiet:0});
   if(p.root&&p.root.isConnected)return p;
   const doc=session.doc,host=doc&&(doc.body||doc.documentElement);if(!host)return null;
   const root_=el(doc,'div',{'class':'sc-peek','data-sc-ra':'1',role:'tooltip',hidden:true},host);
   const head=el(doc,'div',{'class':'sc-peek-head'},root_);
   p.title=el(doc,'strong',{'class':'sc-peek-title'},head);
   p.chip=el(doc,'span',{'class':'sc-peek-chip',hidden:true},head);
   p.where=el(doc,'span',{'class':'sc-peek-page'},head);
   p.stage=el(doc,'div',{'class':'sc-peek-stage'},root_);
   p.canvas=el(doc,'canvas',{'class':'sc-peek-canvas'},p.stage);
   p.cap=el(doc,'p',{'class':'sc-peek-cap',hidden:true},root_);
   el(doc,'p',{'class':'sc-peek-hint',text:t('클릭: 옆에 보기 · Shift+클릭: 크게 보기')},root_);
   p.root=root_;
   return p;
  }
  function schedulePeek(session,node){
   const win=session.doc&&session.doc.defaultView;if(!win||typeof win.setTimeout!=='function'||session.destroyed)return;
   const p=session.peek||(session.peek={node:null,timer:0,token:0,quiet:0});
   const showing=!!(p.root&&!p.root.hidden);
   if(p.node===node&&(p.timer||showing))return;
   if(p.timer)try{win.clearTimeout(p.timer);}catch(_){}
   p.node=node;
   quietPreview(session,true);
   // From one mention straight to the next, the card that is up follows at once.
   p.timer=win.setTimeout(()=>{p.timer=0;if(p.node===node)showPeek(session,node).catch(error=>log(error));},showing?0:PEEK_DELAY);
  }
  function hidePeek(session){
   const p=session.peek;if(!p)return;
   const win=session.doc&&session.doc.defaultView;
   if(p.timer&&win)try{win.clearTimeout(p.timer);}catch(_){}
   p.timer=0;p.node=null;p.token=(p.token||0)+1;
   if(p.root&&!p.root.hidden)p.root.hidden=true;
   quietPreview(session,false);
  }
  function dropPeek(session){
   const p=session.peek;session.peek=null;if(!p)return;
   const win=session.doc&&session.doc.defaultView;
   for(const id of [p.timer,p.quiet])if(id&&win)try{win.clearTimeout(id);}catch(_){}
   try{p.root&&p.root.remove();}catch(_){}
   try{session.doc&&session.doc.documentElement&&session.doc.documentElement.removeAttribute('data-sc-peek');}catch(_){}
  }
  // Zotero's own preview kept off while a mention of ours is pointed at, and a moment after: its close is delayed.
  function quietPreview(session,on){
   const rootEl=session.doc&&session.doc.documentElement,win=session.doc&&session.doc.defaultView;if(!rootEl)return;
   const p=session.peek||(session.peek={node:null,timer:0,token:0,quiet:0});
   if(p.quiet&&win)try{win.clearTimeout(p.quiet);}catch(_){}
   p.quiet=0;
   if(on){rootEl.setAttribute('data-sc-peek','on');return;}
   if(!rootEl.hasAttribute('data-sc-peek'))return;
   if(!win||typeof win.setTimeout!=='function'){rootEl.removeAttribute('data-sc-peek');return;}
   p.quiet=win.setTimeout(()=>{p.quiet=0;if(!p.node)rootEl.removeAttribute('data-sc-peek');},PEEK_QUIET);
  }
  // The card under the mention, or over it when there is more room there (SC.placeCard), in the free area.
  function placePeek(session,p,node){
   let anchor=null;
   try{
    const nr=node.getBoundingClientRect(),view=viewOf(session.reader),fr=view&&view._iframe&&view._iframe.getBoundingClientRect();
    if(nr&&fr)anchor={left:fr.left+nr.left,top:fr.top+nr.top,bottom:fr.top+nr.bottom,right:fr.left+nr.right};
   }catch(_){}
   const vw=docWidth(session)||1000,vh=viewHeight(session);
   let spot=null;
   try{if(SC&&typeof SC.placeCard==='function')spot=SC.placeCard({anchor,bounds:cardBounds(session),viewport:{width:vw,height:vh},width:PEEK_WIDTH,minBelow:320});}catch(error){log(error);}
   if(!spot){
    const left=anchor&&Number.isFinite(anchor.left)?anchor.left:(vw-PEEK_WIDTH)/2,top=anchor&&Number.isFinite(anchor.bottom)?anchor.bottom+8:TOP+8;
    spot={left:Math.round(Math.max(12,Math.min(left,vw-PEEK_WIDTH-12))),top:Math.round(top),width:PEEK_WIDTH,maxHeight:Math.round(Math.max(200,vh-top-12)),side:'below'};
   }
   const s=p.root.style;
   s.left=spot.left+'px';s.width=spot.width+'px';s.maxHeight=spot.maxHeight+'px';
   if(spot.side==='above'){s.top='';s.bottom=spot.bottom+'px';}else{s.bottom='';s.top=spot.top+'px';}
   p.root.setAttribute('data-side',spot.side||'below');
   /* The picture gets what the card has left: its width less the card's border and padding and the stage's (38px),
      for a card a narrow window makes narrower than PEEK_WIDTH too, and its height less the head, caption and hint. */
   return {w:Math.max(120,(Number(spot.width)||PEEK_WIDTH)-38),h:Math.max(110,Math.min(320,(Number(spot.maxHeight)||420)-118))};
  }
  async function showPeek(session,node){
   if(session.destroyed||!node||!node.isConnected)return;
   const p=peekCard(session);if(!p)return;
   const token=p.token=(p.token||0)+1;
   const id=node.getAttribute('data-sc-ra-fig-id'),number=Number(node.getAttribute(FIG_LINK));
   const pool=allFigItems(session);
   const item=(id&&pool.find(f=>String(f.id||f.label)===id))||pool.find(f=>f.kind==='figure'&&f.number===number)||pool.find(f=>f.number===number);
   if(!item)return;
   const letters=linkPanels(node)||[];
   p.title.textContent=item.label||t('그림');
   p.chip.textContent=letters.length?panelName(letters):'';p.chip.hidden=!letters.length;
   p.where.textContent=T('{0}쪽',item.page);
   const said=letters.length&&typeof FIG.panelCaption==='function'?FIG.panelCaption(item.text||'',letters):'';
   const parts=captionParts(item.text||'');
   p.cap.textContent=said||parts.lead||parts.rest.slice(0,240);p.cap.hidden=!p.cap.textContent;
   // The last one's picture goes at once: what comes is this one's.
   try{p.canvas.width=0;p.canvas.height=0;p.canvas.style.width='';p.canvas.style.height='';}catch(_){}
   p.stage.setAttribute('data-loading','true');
   const room=placePeek(session,p,node);
   p.root.hidden=false;
   quietPreview(session,true);
   try{
    await figureMap(session);
    if(p.token!==token||session.destroyed)return;
    let region=cutOf(session,item);
    if(region&&letters.length){
     let layout=panelsCached(session,item);
     if(layout===undefined)layout=await Promise.race([panelsOf(session,item),sleepIn(session.doc.defaultView,PANEL_WAIT).then(()=>null)]);
     if(p.token!==token||session.destroyed)return;
     const part=layout?FIG.panelRect(layout,letters):null;
     if(part)region={index:region.index,rect:part};
    }
    const scratch=session.doc.createElementNS(HTML,'canvas');
    if(typeof scratch.getContext!=='function')return;
    const ok=await renderPdfPageToCanvas(session,item.page,scratch,room.w,2.5,{trim:true,region});
    if(!ok||p.token!==token||session.destroyed){try{scratch.width=scratch.height=0;}catch(_){}return;}
    const dpr=Math.min(2.5,Number(session.doc.defaultView&&session.doc.defaultView.devicePixelRatio)||1);
    const w=scratch.width/dpr,h=scratch.height/dpr,k=Math.min(1,room.w/Math.max(1,w),room.h/Math.max(1,h));
    p.canvas.width=scratch.width;p.canvas.height=scratch.height;
    try{p.canvas.getContext('2d').drawImage(scratch,0,0);}catch(_){}
    try{scratch.width=scratch.height=0;}catch(_){}
    p.canvas.style.width=Math.round(w*k)+'px';p.canvas.style.height=Math.round(h*k)+'px';
   }finally{
    if(p.token===token)p.stage.removeAttribute('data-loading');
   }
  }
  function buildFigurePane(session){
   const doc=session.doc,fig=session.fig={};
   session.figTab='figures';
   const root_=el(doc,'aside',{'class':'sc-fig','data-sc-ra':'1','aria-label':t('그림·참고문헌 레일'),hidden:true});
   fig.root=root_;
   /* Keep button order in .sc-fig-head: [0]=prev, [1]=next, ..., [last]=close (contract for existing tests). */
   const head=group(el(doc,'header',{'class':'sc-fig-head'},root_));
   fig.prev=button(session,head,{title:'이전 그림',iconName:'prev',cls:'sc-ra-icon',mark:'view',onClick:()=>stepFigureBy(session,-1)});
   const name=el(doc,'div',{'class':'sc-fig-name'},head);
   fig.label=el(doc,'strong',{'class':'sc-fig-label',text:t('그림·표')},name);
   fig.where=el(doc,'span',{'class':'sc-fig-where'},name);
   fig.next=button(session,head,{title:'다음 그림',iconName:'next',cls:'sc-ra-icon',mark:'view',onClick:()=>stepFigureBy(session,1)});
   fig.follow=button(session,head,{title:'본문을 따라 그림이 바뀝니다',iconName:'list',cls:'sc-ra-icon',mark:'view',onClick:()=>{
    session.figFollow=session.figFollow===false;
    figState().follow=session.figFollow;persistUI();
    paintFigureFollow(session);
    if(session.figFollow!==false){const want=figureHere(session);if(want)showFigure(session,want);}
   }});
   button(session,head,{title:'그림 창 닫기',iconName:'close',cls:'sc-ra-icon',mark:'view',onClick:()=>setFigureOpen(session,false)});

   const nav=group(el(doc,'div',{'class':'sc-fig-nav'},root_));
   const tabs=el(doc,'nav',{'class':'sc-fig-tabs',role:'tablist','aria-label':t('그림·참고문헌 레일')},nav);
   fig.tabs={};fig.tabBadges={};
   for(const[id,label]of [['figures','그림·표'],['refs','참고문헌'],['outline','목차']]){
    const b=el(doc,'button',{type:'button',role:'tab','class':'sc-fig-tab','data-safe':'view','data-fig-tab':id,'aria-selected':String(id==='figures')},tabs);
    el(doc,'span',{'class':'sc-fig-tab-text',text:t(label)},b);
    fig.tabBadges[id]=el(doc,'span',{'class':'sc-ra-badge',hidden:true},b);
    fig.tabs[id]=b;
    b.addEventListener('click',()=>{session.figTab=id;paintFigureTab(session);renderNavigatorTab(session,{scrollActive:id==='outline'});});
   }
   const searchWrap=el(doc,'div',{'class':'sc-fig-search-wrap'},nav);
   fig.search=el(doc,'input',{type:'text','class':'sc-fig-search',placeholder:t('그림·표 캡션 검색…'),'aria-label':t('그림·표 캡션 검색…')},searchWrap);
   fig.searchClear=el(doc,'button',{type:'button','class':'sc-fig-search-clear','data-safe':'view','aria-label':t('검색 지우기'),title:t('검색 지우기'),text:'×',hidden:true},searchWrap);
   fig.searchClear.addEventListener('click',()=>{
    fig.search.value='';syncFigureSearchClear(session);renderNavigatorTab(session);
    try{fig.search.focus();}catch(_){}
   });
   fig.search.addEventListener('input',()=>{
    syncFigureSearchClear(session);
    const win=doc.defaultView;
    if(session.searchTimer)try{win.clearTimeout(session.searchTimer);}catch(_){}
    if(win&&win.setTimeout)session.searchTimer=win.setTimeout(()=>{session.searchTimer=null;if(!session.destroyed)renderNavigatorTab(session);},75);
    else renderNavigatorTab(session);
   });
   fig.returnBar=el(doc,'div',{'class':'sc-fig-return',hidden:true},root_);
   fig.returnBtn=button(session,fig.returnBar,{label:'읽던 쪽으로',iconName:'prev',cls:'sc-ra-link sc-fig-return-go',mark:'view',onClick:async()=>{
    // A reload this press is the first to see is seen first, and whether it took pages out is waited for: then the
    // page is another one, and it is let go (dropPlaces).
    try{noteView(session);}catch(error){log(error);}
    if(session.placesPending&&!(await placesSettled(session))){setReturnPage(session,0);return;}
    const back=session.returnPage;setReturnPage(session,0);if(back)goToPage(session,back);
   }});
   button(session,fig.returnBar,{title:'돌아가기 닫기',iconName:'close',cls:'sc-ra-icon',mark:'view',onClick:()=>setReturnPage(session,0)});

   fig.body=el(doc,'div',{'class':'sc-fig-body'},root_);
   fig.panes={};

   const figPane=fig.panes.figures=el(doc,'div',{'class':'sc-fig-pane','data-fig-pane':'figures'},fig.body);
   fig.activeCard=el(doc,'section',{'class':'sc-fig-active',hidden:true},figPane);
   // The panels printed on the figure (a, b, c…): one pressed is shown alone, 전체 the whole figure.
   fig.panels=el(doc,'div',{'class':'sc-ra-seg sc-fig-panels',role:'group','aria-label':t('패널'),hidden:true},fig.activeCard);
   const stage=el(doc,'div',{'class':'sc-fig-stage',title:t('확대 모달')},fig.activeCard);
   fig.canvas=el(doc,'canvas',{'class':'sc-fig-canvas'},stage);
   el(doc,'span',{'class':'sc-fig-zoom-hint','aria-hidden':'true',text:t('크게 보기')},stage);
   stage.addEventListener('click',()=>{if(session.figHeld)openLightbox(session,session.figHeld);});
   fig.panelCap=el(doc,'p',{'class':'sc-fig-pcap',hidden:true},fig.activeCard);
   fig.note=el(doc,'p',{'class':'sc-ra-note sc-fig-note',hidden:true},fig.activeCard);
   const activeActs=el(doc,'div',{'class':'sc-fig-active-actions'},fig.activeCard);
   button(session,activeActs,{label:'확대 모달',iconName:'expand2',cls:'sc-ra-link',mark:'view',onClick:()=>{if(session.figHeld)openLightbox(session,session.figHeld);}});
   fig.activePin=button(session,activeActs,{label:'분할 고정',iconName:'pin',cls:'sc-ra-link',mark:'view',onClick:()=>{if(session.figHeld)togglePin(session,session.figHeld);}});
   button(session,activeActs,{label:'페이지 이동',cls:'sc-ra-link',mark:'view',onClick:()=>{if(session.figHeld)jumpWithReturn(session,session.figHeld.page);}});
   fig.caption=el(doc,'p',{'class':'sc-fig-caption',hidden:true},fig.activeCard);
   fig.captionMore=el(doc,'button',{type:'button','class':'sc-cap-more','data-safe':'view','aria-expanded':'false',hidden:true},fig.activeCard);
   fig.captionMore.addEventListener('click',()=>foldCaption(fig.caption,fig.captionMore));
   fig.gallery=el(doc,'div',{'class':'sc-fig-gallery'},figPane);

   fig.panes.refs=el(doc,'div',{'class':'sc-fig-pane','data-fig-pane':'refs',hidden:true},fig.body);
   fig.refsHost=fig.panes.refs;

   fig.panes.outline=el(doc,'div',{'class':'sc-fig-pane','data-fig-pane':'outline',hidden:true},fig.body);
   fig.outlineHost=fig.panes.outline;

   fig.resizer=group(el(doc,'div',{'class':'sc-fig-resizer',role:'separator','aria-orientation':'vertical','aria-label':t('그림 창 너비 조절'),title:t('끌어서 그림 창 너비 조절'),tabindex:'-1'},root_));
   wireFigureResizer(session);
   paintFigureFollow(session);
   paintFigureTab(session);
   return root_;
  }
  function wireFigureResizer(session){
   const handle=session.fig.resizer,doc=session.doc,win=doc.defaultView;
   let from=0,width=0,id=null,rafId=0,pendingW=null;
   const flush=()=>{
    rafId=0;if(id===null||pendingW===null)return;
    figState().width=pendingW;pendingW=null;
    applyFigureLayout(session);
   };
   const move=event=>{
    if(id===null)return;
    pendingW=Math.round(Math.min(Math.max(FIG_MIN,figMaxWidth(session)),Math.max(FIG_MIN,width+(Number(event.clientX)-from))));
    if(win&&typeof win.requestAnimationFrame==='function'){if(!rafId)rafId=win.requestAnimationFrame(flush);}
    else flush();
   };
   const end=()=>{
    if(id===null)return;
    if(rafId&&win&&typeof win.cancelAnimationFrame==='function')try{win.cancelAnimationFrame(rafId);}catch(_){}
    if(pendingW!==null)flush();
    try{handle.releasePointerCapture(id);}catch(_){}
    id=null;
    setDragging(session,false);
    applyFigureLayout(session,{forceSettle:true});
    persistUI();
    drawHeldFigure(session);
   };
   handle.addEventListener('pointerdown',event=>{
    if(id!==null||event.button)return;
    id=event.pointerId;from=Number(event.clientX);width=figWidth(session);
    setDragging(session,true);
    try{handle.setPointerCapture(id);}catch(_){}
    event.preventDefault();
   });
   handle.addEventListener('pointermove',move);
   for(const name of ['pointerup','pointercancel','lostpointercapture'])handle.addEventListener(name,end);
   on(session,doc.defaultView,'blur',end);
   handle.addEventListener('keydown',event=>{
    const step=event.key==='ArrowLeft'?-24:event.key==='ArrowRight'?24:0;
    if(!step)return;
    event.preventDefault();
    figState().width=Math.round(Math.min(Math.max(FIG_MIN,figMaxWidth(session)),Math.max(FIG_MIN,figWidth(session)+step)));
    applyFigureLayout(session,{forceSettle:true});persistUI();drawHeldFigure(session);
   });
  }
  /* Opening and closing slide: the panel comes in from the right edge as the view's edge moves left with it,
     like a sliding door, and goes back the same way. Reduced motion or a hidden document: no slide (a CSS
     transition on a hidden Gecko document freezes at 0% with the panel off-screen). */
  const SLIDE_MS=240,SLIDE_EASE='cubic-bezier(.2,.8,.2,1)';
  const SLIDE_PROPS=`inset-inline-end ${SLIDE_MS}ms ${SLIDE_EASE}, margin-inline-end ${SLIDE_MS}ms ${SLIDE_EASE}, margin-inline-start ${SLIDE_MS}ms ${SLIDE_EASE}, margin-bottom ${SLIDE_MS}ms ${SLIDE_EASE}, width ${SLIDE_MS}ms ${SLIDE_EASE}, max-width ${SLIDE_MS}ms ${SLIDE_EASE}`;
  const reducedMotion=session=>{try{if(session.doc&&session.doc.hidden)return true;const w=session.doc.defaultView;return typeof w.matchMedia!=='function'||!!w.matchMedia('(prefers-reduced-motion: reduce)').matches;}catch(_){return true;}};
  function slidePanel(session,root_,moving){
   const tm=layoutTimers(session),rtl=(()=>{try{return (session.doc.documentElement.getAttribute('dir')||'ltr')==='rtl';}catch(_){return false;}})();
   // From the end of the reader, or from below at its foot.
   const away=atBottom(session)?'translateY(100%)':`translateX(${rtl?'-':''}100%)`;
   if(session.slideHide){clearLayoutHandle(session.slideHide);session.slideHide=null;}
   if(session.open){
    const wasHidden=root_.hidden;root_.hidden=false;
    if(moving&&wasHidden){
     root_.style.transition='none';root_.style.transform=away;
     void root_.getBoundingClientRect();
     root_.style.transition=`transform ${SLIDE_MS}ms ${SLIDE_EASE}`;root_.style.transform='';
    }
    else{try{root_.style.removeProperty('transition');}catch(_){}root_.style.transform='';}
   }
   else if(moving&&!root_.hidden&&tm){
    root_.style.transition=`transform ${SLIDE_MS}ms ${SLIDE_EASE}`;root_.style.transform=away;
    session.slideHide={clear:tm.clear,id:tm.set(()=>{session.slideHide=null;if(!session.open){root_.hidden=true;root_.style.transform='';}},SLIDE_MS)};
   }
   else{try{root_.style.removeProperty('transition');}catch(_){}root_.hidden=true;root_.style.transform='';}
  }
  function clearSlide(session){
   const tm=layoutTimers(session);if(!tm)return;
   if(session.slideClear)clearLayoutHandle(session.slideClear);
   session.slideClear={clear:tm.clear,id:tm.set(()=>{session.slideClear=null;
    for(const node of viewContainers(session))try{node.style.removeProperty('transition');}catch(_){}
    try{session.ui.root.style.removeProperty('transition');}catch(_){}
    try{session.fig&&session.fig.root&&session.fig.root.style.removeProperty('transition');}catch(_){}
   },SLIDE_MS+60)};
  }
  const reportLines={};
  function writeReport(session,key,line){
   try{
    if(guard||session.probing)return;
    reportLines[key]=line;
    const text=Object.keys(reportLines).sort().map(k=>reportLines[k]).join('\n')+'\n';
    const where=paths().join(Z.DataDirectory.dir,'style-custom-reader-layout.txt');   // Gecko refuses a Windows path with a '/' in it
    Promise.resolve(Z.File.putContentsAsync(where,text)).catch(error=>log(error));
   }catch(error){log(error);}
  }
  function checkColumn(session,w){
   try{
    const total=docWidth(session),nodes=viewContainers(session),view=session.doc.defaultView;
    const rows=nodes.map(node=>{try{const r=node.getBoundingClientRect(),cs=view.getComputedStyle(node);return `${node.id?'#'+node.id:'.'+String(node.className||'').split(/\s+/)[0]} right=${Math.round(r.right)} w=${Math.round(r.width)} pos=${cs.position} inset=${node.style.getPropertyValue('inset-inline-end')||'-'}/${cs.insetInlineEnd||cs.right} disp=${cs.display}`;}catch(error){return `${node.id?'#'+node.id:'.'+String(node.className||'')} unmeasurable`;}});
    rows.push(`room=${viewRoom(session)}`);
    try{const v=waive(coreOf(session.reader)&&coreOf(session.reader)._primaryView),c=v&&v._container;
     if(c){const r=c.getBoundingClientRect();rows.push(`container right=${Math.round(r.right)} w=${Math.round(r.width)} client=${Math.round(c.clientWidth)}`);}}catch(_){}
    let frame=null,pageNote='',scale='';
    try{const core=coreOf(session.reader),v=core&&waive(core._primaryView),fr=v&&v._iframe;if(fr){frame=fr.getBoundingClientRect();
     const app=waive(waive(fr.contentWindow).PDFViewerApplication),pv=app&&waive(app.pdfViewer),c=pv&&waive(pv.container);
     if(pv){scale=`${pv.currentScaleValue}`;const pg=c&&c.querySelector('.page');
      let pinned='';try{pinned=` docEl=${String(waive(fr.contentDocument).documentElement.style.width||'-')}`;}catch(_){}
      if(pg){const r=pg.getBoundingClientRect();pageNote=` page=${Math.round(frame.left+r.left)}..${Math.round(frame.left+r.right)} inner=${Math.round(c.clientWidth)} scrollW=${Math.round(c.scrollWidth)} scroll=${Math.round(c.scrollLeft)}${pinned}`;}
      else pageNote=pinned;}}}catch(_){}
    if(frame)rows.push(`iframe right=${Math.round(frame.right)} w=${Math.round(frame.width)} style.w=${(()=>{try{return waive(coreOf(session.reader)._primaryView)._iframe.style.width||'-';}catch(_){return '?';}})()} zoom=${scale}${pageNote}`);
    const reaches=node=>{try{const r=node.getBoundingClientRect();return r.width>0&&r.right>total-w+2;}catch(_){return false;}};
    const under=!nodes.length||nodes.some(reaches)||!!(frame&&frame.width>0&&frame.right>total-w+2);
    const line=`${new Date().toISOString()} ${under?'UNDER':'beside'} total=${Math.round(total)} panel=${w} way=${session.pushWay||'none'} ${rows.join(' | ')||'no view container'}`;
    const key=line.replace(/^\S+ /,'');
    if(session.columnReport!==key){session.columnReport=key;Z.Prefs.set('extensions.style-custom.readerColumnLast',line,true);}
    writeReport(session,'layout',line);
    if(under&&w>0&&!session.pushRetry){
     session.pushRetry=true;
     const tried=session.pushWay;
     session.pushWay=PUSH_WAYS[(Math.max(0,PUSH_WAYS.findIndex(way=>way.name===tried))+1)%PUSH_WAYS.length].name;
     for(const node of nodes)if(node.style)try{node.style.removeProperty('transition');}catch(_){}
     if(pushViews(session,w))refit(session,20);
     view.setTimeout(()=>{session.pushRetry=false;if(!session.destroyed&&session.open)checkColumn(session,endWidth(session));},300);
    }else if(!under)session.pushRetry=false;
   }catch(_){}
  }
  function refit(session,delay=0){
   const tm=layoutTimers(session);if(!tm)return;
   tm.set(()=>{if(!session.destroyed)refitNow(session);},delay);
  }
  function refitNow(session){
   if(session.destroyed)return false;
   let didNamed=false;
   const core=coreOf(session.reader);
   for(const view of [core&&core._primaryView,core&&core._secondaryView]){
    try{
     const w=view&&view._iframeWindow;if(!w)continue;
     let outer=0;
     try{const v=waive(view);
      /* Clear any stale inline PIXEL width pin so reader.css width:100% tracks the container, while
         never stripping height:100% from pdf_view_PDFView (which sets height:100% inline only). */
      if(v._iframe&&v._iframe.style){
       const sw=String(v._iframe.style.width||'');
       if(/^\d+(?:\.\d+)?px$/i.test(sw))try{v._iframe.style.removeProperty('width');}catch(_){}
       const sh=String(v._iframe.style.height||'');
       if(typeof v._resizeIframeImmediate==='function'&&/^\d+(?:\.\d+)?px$/i.test(sh))try{v._iframe.style.removeProperty('height');}catch(_){}
      }
      if(typeof v._resizeIframeImmediate==='function'&&v._iframe&&v._container)v._resizeIframeImmediate();
      if(v._iframe&&v._iframe.getBoundingClientRect){const r=v._iframe.getBoundingClientRect();if(r&&r.width>0)outer=r.width;}
     }catch(error){log(error);}
     if(!(outer>0))outer=viewRoom(session);
     if(typeof w.dispatchEvent==='function'&&w.Event)w.dispatchEvent(new w.Event('resize'));
     const app=waive(waive(w).PDFViewerApplication),pv=app&&waive(app.pdfViewer);
     const scale=pv&&pv.currentScaleValue;
     if(typeof scale==='string'&&LIVE_NAMED_ZOOM.test(scale)){applyNamedScale(pv,scale,outer);didNamed=true;}
    }catch(error){log(error);}
   }
   return didNamed;
  }
  // Why the window folded the panel: too narrow beside the paper, or too short under it.
  const autoFoldNote=session=>atBottom(session)?t('창이 낮아 접어 두었습니다. 창을 키우면 다시 펼쳐집니다.'):t('창이 좁아 접어 두었습니다. 창을 넓히면 다시 펼쳐집니다.');
  function setCollapsed(session,collapsed,{remember=true,anchor=null}={}){
   session.collapsed=!!collapsed;applyLayout(session);
   /* Asked to unfold in a window too narrow for it: the status line is in the part that stays hidden, so why nothing
      opened is said beside the rail, level with what was pressed (the fold button, or the tab). */
   if(!collapsed&&session.autoFolded)railNote(session,autoFoldNote(session),{anchor:anchor||session.ui&&session.ui.fold||null});
   if(remember&&!session.probing){uiState().collapsed=session.collapsed;persistUI();}
   // Unfolded, the pane of the tab is drawn now (a pane that was shown folded never got its show()).
   if(!isFolded(session)&&session.open)showTab(session,validTab(session.tab||uiState().tab));
  }
  /* A tab on the rail: folded, it unfolds the panel on that tab; the tab already shown folds the panel, as the
     extension's rail does, so the paper gets its room back from the same place. */
  function pickTab(session,id){
   id=validTab(id);
   if(session.open&&!isFolded(session)&&session.tab===id){setCollapsed(session,true);return;}
   if(isFolded(session)){
    /* Still folded when the window is too narrow to unfold it (setCollapsed says so beside the tab). The pick is kept all
       the same, so the panel opens on it when the room comes back, not on the tab it was folded on. */
    session.tab=id;setCollapsed(session,false,{anchor:session.ui.tabs[id]&&session.ui.tabs[id].button||null});
    if(isFolded(session))showTab(session,id);
    return;
   }
   showTab(session,id);
  }
  /* Words beside the folded rail, for a moment (reader-assist.css .sc-ra-railnote): the status line is in the part of
     the panel a window too narrow to unfold it hides, so what a press on the rail came to is said next to the rail,
     level with what was pressed. Nothing to press in it, and nothing in a self-check. */
  function buildRailNote(session){
   const note=el(session.doc,'div',{'class':'sc-ra-railnote','data-sc-ra':'1',role:'status','aria-live':'polite',hidden:true});
   session.railNoteEl=note;
   return note;
  }
  function railNote(session,message,{isError=false,anchor=null}={}){
   const note=session.railNoteEl;
   if(!note||!message||session.destroyed||session.probing)return;
   const win=session.doc.defaultView;
   note.textContent=message;note.setAttribute('data-error',isError?'true':'false');
   let top=56,r=null;
   try{r=anchor&&anchor.getBoundingClientRect();if(r&&r.height>0)top=r.top;}catch(_){r=null;}
   const height=Number(win&&win.innerHeight)||800;
   if(atBottom(session)){
    // Over the strip at the reader's foot, above what was pressed.
    const width=Number(win&&win.innerWidth)||docWidth(session)||1000,left=r&&r.width>0?Number(r.left):12;
    note.style.removeProperty('top');note.style.removeProperty('inset-inline-end');
    note.style.setProperty('left',Math.round(Math.max(8,Math.min(left,width-270)))+'px');
    note.style.setProperty('bottom',Math.round(r&&r.height>0?height-r.top+8:STRIP_H+bottomGap(session)+8)+'px');
   }else{
    note.style.removeProperty('left');note.style.removeProperty('bottom');
    note.style.setProperty('top',Math.round(Math.max(48,Math.min(top,height-140)))+'px');
    note.style.setProperty('inset-inline-end',(occupied(session)+8)+'px');
   }
   note.hidden=false;
   if(session.railNoteTimer)try{win.clearTimeout(session.railNoteTimer);}catch(_){}
   session.railNoteTimer=win.setTimeout(()=>{session.railNoteTimer=null;try{note.hidden=true;}catch(_){}},isError?9000:4000);
  }
  function hideRailNote(session){
   if(session.railNoteTimer)try{session.doc.defaultView.clearTimeout(session.railNoteTimer);}catch(_){}
   session.railNoteTimer=null;
   try{if(session.railNoteEl)session.railNoteEl.hidden=true;}catch(_){}
  }
  function wireResizer(session){
   const handle=session.ui.resizer,doc=session.doc,win=doc.defaultView;
   const setWidth=(w,save)=>{
    const max=maxPanelWidth(session);
    uiState().width=Math.round(Math.min(Math.max(MIN_WIDTH,max),Math.max(MIN_WIDTH,w)));
    handle.setAttribute('aria-valuenow',String(uiState().width));applyLayout(session,undefined,{forceSettle:save});
    if(save)persistUI();
   };
   // At the foot of the reader the top edge is the handle, and what it sets is the height.
   const setHeight=(h,save)=>{
    const max=maxPanelHeight(session);
    uiState().height=Math.round(Math.min(Math.max(BOTTOM_MIN,max),Math.max(BOTTOM_MIN,h)));
    handle.setAttribute('aria-valuenow',String(uiState().height));applyLayout(session,undefined,{forceSettle:save});
    if(save)persistUI();
   };
   let drag=null,rafId=0,pendingW=null;
   const flush=()=>{rafId=0;if(!drag||pendingW===null)return;const v=pendingW;pendingW=null;if(drag.bottom)setHeight(v,false);else setWidth(v,false);};
   handle.addEventListener('pointerdown',event=>{
    if(event.button!==undefined&&event.button!==0)return;
    drag={x:event.clientX,y:event.clientY,width:panelWidth(session),height:panelHeight(session),bottom:atBottom(session),pointer:event.pointerId};
    setDragging(session,true);
    try{handle.setPointerCapture(event.pointerId);}catch(_){}
    event.preventDefault&&event.preventDefault();
   });
   handle.addEventListener('pointermove',event=>{
    if(!drag)return;
    const ltr=(doc.documentElement.getAttribute('dir')||'ltr')!=='rtl';
    pendingW=drag.bottom?drag.height+(drag.y-event.clientY):drag.width+(ltr?drag.x-event.clientX:event.clientX-drag.x);
    if(win&&typeof win.requestAnimationFrame==='function'){if(!rafId)rafId=win.requestAnimationFrame(flush);}
    else flush();
   });
   // A drag ends on release, on a cancelled pointer, when the capture is lost (another window, a menu), when the
   // window loses focus, and when the panel goes: never a drag that keeps resizing on the next move.
   const end=()=>{
    if(!drag)return;
    if(rafId&&win&&typeof win.cancelAnimationFrame==='function')try{win.cancelAnimationFrame(rafId);}catch(_){}
    if(pendingW!==null)flush();
    const id=drag.pointer;drag=null;
    try{if(id!==undefined&&handle.hasPointerCapture&&handle.hasPointerCapture(id))handle.releasePointerCapture(id);}catch(_){}
    setDragging(session,false);
    applyLayout(session,undefined,{forceSettle:true});
    persistUI();
   };
   for(const name of ['pointerup','pointercancel','lostpointercapture'])handle.addEventListener(name,end);
   session.onBlur=end;on(session,doc.defaultView,'blur',session.onBlur);
   session.endDrag=end;
   handle.addEventListener('keydown',event=>{
    if(atBottom(session)){if(event.key==='ArrowUp'||event.key==='ArrowDown'){event.preventDefault();setHeight(panelHeight(session)+(event.key==='ArrowUp'?16:-16),true);}return;}
    if(event.key==='ArrowLeft'||event.key==='ArrowRight'){event.preventDefault();setWidth(panelWidth(session)+(event.key==='ArrowLeft'?16:-16),true);}
   });
  }
  /* The chosen item in a segmented row or the tab bar is a white pill that slides to it, the way the reader
     asked for on 2026-10-11. The pill is one element per track, placed from the DOM: a track that cannot be
     measured yet (a panel that is not on screen) keeps data-ind off, and the CSS paints the chosen button
     itself instead, so the choice is always visible. */
  const INDICATOR='sc-ra-ind';
  function slideIndicator(track){
   try{
    if(!track||!track.isConnected)return;
    const doc=track.ownerDocument;
    let pill=track.firstElementChild&&track.firstElementChild.classList.contains(INDICATOR)?track.firstElementChild:track.querySelector(':scope > .'+INDICATOR);
    if(!pill){pill=doc.createElementNS('http://www.w3.org/1999/xhtml','span');pill.className=INDICATOR;pill.setAttribute('aria-hidden','true');track.insertBefore(pill,track.firstChild);}
    const chosen=track.querySelector('[aria-pressed="true"],[aria-selected="true"]');
    const box=track.getBoundingClientRect(),mark=chosen&&chosen.getBoundingClientRect();
    // The rail's tabs run down, so their pill slides down; a track that scrolls carries it along with its items.
    const down=track.getAttribute('aria-orientation')==='vertical';
    if(!chosen||!mark||!(mark.width>0)||!(box.width>0)||down&&!(mark.height>0)){track.removeAttribute('data-ind');pill.hidden=true;return;}
    pill.hidden=false;
    if(down){
     track.style.setProperty('--sc-ind-h',Math.round(mark.height)+'px');
     track.style.setProperty('--sc-ind-y',Math.round(mark.top-box.top+(Number(track.scrollTop)||0))+'px');
    }else{
     const rtl=(()=>{try{return doc.defaultView.getComputedStyle(track).direction==='rtl';}catch(_){return false;}})();
     const offset=rtl?box.right-mark.right:mark.left-box.left;
     track.style.setProperty('--sc-ind-w',Math.round(mark.width)+'px');
     track.style.setProperty('--sc-ind-x',(rtl?-1:1)*Math.round(offset)+'px');
    }
    track.setAttribute('data-ind','on');
   }catch(error){log(error);}
  }
  /* Every track in the panel, after anything that may have moved one: a choice, a new width, a redrawn card. */
  /* The tabs' names. Down the panel's edge the rail is icons alone, laid out or not, each with its tooltip and
     its accessible name (data-compact). Across the strip at the foot of the reader each is an icon over its name, and the
     names go when they do not fit: one cut short (a language with longer words) or a strip wider than the window. Measured
     with the names on, so a wider window gets them back; the rail scrolls if even the icons do not fit. */
  function fitTabs(session){
   try{
    const rail=session.ui&&session.ui.rail;if(!rail)return;
    if(!atBottom(session)){rail.setAttribute('data-compact','true');return;}
    // Not laid out (closed): nothing can be measured, and what was decided last stays.
    if(!rail.isConnected||!(Number(rail.clientWidth)>0))return;
    rail.removeAttribute('data-compact');
    const cut=[...rail.querySelectorAll('.sc-ra-tab-text')].some(n=>(Number(n.scrollWidth)||0)>(Number(n.clientWidth)||0)+1);
    if(cut||(Number(rail.scrollWidth)||0)>Number(rail.clientWidth)+1)rail.setAttribute('data-compact','true');
   }catch(error){log(error);}
  }
  function slideAll(session){
   const root_=session&&session.ui&&session.ui.root;if(!root_)return;
   fitTabs(session);
   for(const track of root_.querySelectorAll('.sc-ra-seg,.sc-ra-tabs'))slideIndicator(track);
  }
  function setOpen(session,open,{remember=true}={}){
   if(open)drawSaved(session);   // before it counts as open: the tab stops are walked once, below
   session.open=!!open;
   // The translation column stands with the panel: closed with it, and its translating stops.
   if(!session.open&&session.tcOpen){
    session.tcOpen=false;try{session.ui.tc.menuHandle.close();}catch(_){}
    if(layoutTr&&layoutMode(session)==='column')layoutTr.setMode(session,'off').catch(log);
    paintLayoutButton(session);
   }
   if(session.open)paintTab(session,validTab(session.tab||uiState().tab));
   applyLayout(session);
   // The toolbar button may belong to a toolbar that was redrawn since: never let it stop the panel from opening.
   try{if(session.toolbarState)session.toolbarState.panel.setAttribute('aria-pressed',String(session.open));}catch(_){session.toolbarState=null;}
   if(remember&&!session.probing){uiState().open=session.open;persistUI();}
   if(session.open){showTab(session,validTab(session.tab||uiState().tab));ensureReady(session);ensureVoices(session);slideAll(session);}
  }
  function paintTab(session,id){
   for(const[name,pane]of Object.entries(session.ui.panes))pane.hidden=name!==id;
   if(session.ui.askbar)session.ui.askbar.hidden=id!=='ask';
   for(const[name,t_]of Object.entries(session.ui.tabs))t_.button.setAttribute('aria-selected',String(name===id));
   const entry=TABS.find(x=>x[0]===id);if(entry&&session.ui.title)session.ui.title.textContent=(session.headTitles&&session.headTitles[id])||t(entry[4]);
   fitTabs(session);
   slideIndicator(session.ui.tabs[id]&&session.ui.tabs[id].button.parentNode);
   if(id==='ask'){syncModel(session);refitAsk(session);}
   tabstops(session);
  }
  /* A tab's name in the head with what its list counts, "주석 · 2" (reader-study.js): the list itself no longer says its
     name over it. */
  function headTitle(session,id,text){
   const titles=session.headTitles||(session.headTitles={});titles[id]=String(text||'');
   const entry=TABS.find(x=>x[0]===id);
   if(validTab(session.tab)===id&&session.ui&&session.ui.title&&entry)session.ui.title.textContent=titles[id]||t(entry[4]);
  }
  function showTab(session,id){
   id=validTab(id);session.tab=id;
   if(!session.probing){uiState().tab=id;persistUI();}
   paintTab(session,id);
   // The summary shown is the one for the settings now (another model or language may have been chosen meanwhile).
   if(id==='ask'&&session.loaded)renderSummary(session);
   if(id==='listen'){session.scrolledAt=0;markCurrent(session);}
   if(study&&STUDY_TABS.includes(id))study.show(session,id);
  }
  // The paper's saved work is read once, and whoever needs it waits for that read. What was asked meanwhile (ask) goes out then.
  function ensureReady(session){
   if(session.destroyed)return Promise.resolve();
   if(!session.ready){session.opening=true;session.ready=(async()=>{
    try{
     await (session.reading=loadData(session));
     if(session.destroyed)return;
     session.loaded=true;
     session.undrawn=true;renderPlayer(session);
     if(session.open)drawSaved(session);
    }catch(error){log(error);}
    session.opening=false;Promise.resolve(sendNext(session)).catch(log);
   })();}
   return session.ready;
  }
  // The paper's saved summary, conversation and lists, drawn once: when the panel is first opened, not with every PDF.
  function drawSaved(session){
   if(!session.undrawn)return;session.undrawn=false;
   renderSummary(session);renderChat(session,{scroll:'bottom'});renderTranscript(session);
   if(study)study.loaded(session);
   session.behind=null;
   if(session.unreadWork){session.unreadWork=false;const told=session.ui.chatNote.textContent=t(UNREAD);say(session,told,true);}
  }

  /* ---- sessions per reader ------------------------------------------------- */
  const ACTIVITY=['pointermove','pointerdown','keydown','wheel'];
  /* Every listener on the reader's documents and window goes through on() and is removed by off() with the same
     function and the same capture flag. The capture flag is always a plain boolean: the viewer documents are reached
     through Zotero's waived _internalReader, so they are content, and a chrome options object such as
     {capture:true,passive:true} cannot be read there (it registered as capture=false, and removing it with
     capture=true left four activity listeners behind in the live check). Firefox already treats wheel listeners
     on a document as passive. */
  function on(session,target,type,fn,capture=false){
   if(!target||typeof fn!=='function')return;
   try{target.addEventListener(type,fn,!!capture);}catch(error){log(error);return;}
   (session.listening||(session.listening=[])).push({target,type,fn,capture:!!capture});
  }
  function off(session,target=null){
   session.listening=(session.listening||[]).filter(r=>{
    if(target&&r.target!==target)return true;
    try{r.target.removeEventListener(r.type,r.fn,r.capture);}catch(_){}
    return false;
   });
  }
  /* The viewer document is replaced when the reader reloads the file: listeners and the render watch follow it. */
  function attachViewer(session){
   const vdoc=viewerDoc(session.reader),second=viewerDoc(session.reader,'secondary');
   // The selection popup's keys are heard first on the reader's frame (onMenuKey).
   const frameEl=frameOf(session.reader);
   if(frameEl!==session.frameEl){
    if(session.frameEl)off(session,session.frameEl);
    session.frameEl=null;
    if(frameEl){session.onMenuKey=session.onMenuKey||(event=>{try{onMenuKey(session,event);}catch(error){log(error);}});on(session,frameEl,'keydown',session.onMenuKey,true);session.frameEl=frameEl;}
   }
   // A reload is seen here too, before anything after this (the layout translation's refresh) asks for the structure.
   noteView(session);
   if(vdoc!==session.vdoc){
    detachPrimary(session);
    if(vdoc){
     session.onDbl=session.onDbl||(event=>onDoubleClick(session,event,'primary'));
     on(session,vdoc,'dblclick',session.onDbl,true);
     session.onPaperDown=session.onPaperDown||(event=>{try{paperDown(session,event);}catch(error){log(error);}});
     on(session,vdoc,'pointerdown',session.onPaperDown,true);
     session.onPaperUp=session.onPaperUp||(()=>{try{if(texts)texts.release(session);}catch(error){log(error);}});
     on(session,vdoc,'mouseup',session.onPaperUp,true);
     for(const name of ACTIVITY)on(session,vdoc,name,session.onActivity,true);
     if(session.onShortcut)on(session,vdoc,'keydown',session.onShortcut,true);
     if(session.onKey)on(session,vdoc,'keydown',session.onKey,true);
     session.vdoc=vdoc;session.marks=[];
     watchRendering(session);
     /* The links were drawn from pagerendered but wired from a single timer 1.5 s after the session
        was ready. A viewer that finishes loading after that — a background tab, a cold start, a PDF
        that asked for a password, a reload — got the underlines and no listener, so every one of them
        was dead. detachPrimary clears the listener with the old document, so this is where it belongs:
        wherever a viewer document appears, its links are wired to it. */
     try{wireFigureLinks(session);}catch(error){log(error);}
     if(session.figures&&session.figures.length)try{drawFigureLinks(session);}catch(error){log(error);}
    }
   }
   // The second pane of a split view takes the same gesture.
   if(second!==session.vdoc2){
    detachSecondary(session);
    if(second&&second!==vdoc){
     session.onDbl2=session.onDbl2||(event=>onDoubleClick(session,event,'secondary'));
     on(session,second,'dblclick',session.onDbl2,true);
     session.onPaperDown=session.onPaperDown||(event=>{try{paperDown(session,event);}catch(error){log(error);}});
     on(session,second,'pointerdown',session.onPaperDown,true);
     session.onPaperUp=session.onPaperUp||(()=>{try{if(texts)texts.release(session);}catch(error){log(error);}});
     on(session,second,'mouseup',session.onPaperUp,true);
     /* A citation card can be opened from this pane too (Zotero's citation links are hooked in both), and a press here
        never reaches the reader's document: it closes the card itself, as a press in the first pane does. */
     session.onDown2=session.onDown2||(event=>{
      supersedeCite(session);
      const onRef=!!(event&&event.target&&event.target.closest&&event.target.closest('['+REF_LINK+']'));
      try{if(!onRef&&citeCard&&citeCard.isOpen(session))citeCard.close(session);}catch(error){log(error);}
     });
     on(session,second,'pointerdown',session.onDown2,true);
     for(const name of ACTIVITY)on(session,second,name,session.onActivity,true);
     if(session.onShortcut)on(session,second,'keydown',session.onShortcut,true);
     if(session.onKey)on(session,second,'keydown',session.onKey,true);
     session.vdoc2=second;
    }
   }
   // The figure hover follows the views: a split opened or closed, a reload. It shows nothing until a figure is pointed at.
   if(figureHover&&!session.probing)try{figureHover.attach(session);}catch(error){log(error);}
   hookCitations(session);
  }
  function detachPrimary(session){
   const vdoc=session.vdoc;session.vdoc=null;unwatchRendering(session);
   try{clearFigureLinks(session);clearViewerStyle(session);}catch(_){}
   session.figClick=null;session.figDown=null;session.figUp=null;session.figActedAt=0;
   try{hidePeek(session);}catch(_){}
   session.figPeekMove=null;session.figPeekOut=null;session.figPeekAway=null;
   if(!vdoc)return;
   off(session,vdoc);
  }
  function detachSecondary(session){
   const vdoc=session.vdoc2;session.vdoc2=null;if(!vdoc)return;
   off(session,vdoc);
  }
  function detachViewer(session){detachPrimary(session);detachSecondary(session);}
  /* probe: a session the live self-check made for itself (never saves). quiet: made by a check on the user's reader;
     an ordinary session afterwards, but its first look at the cache touches no file time (probing until released). */
  function createSession(reader,{probe=false,quiet=false}={}){
   const doc=reader._iframeWindow&&reader._iframeWindow.document;if(!doc||!doc.documentElement)return null;
   const attachment=attachmentOf(reader);if(!attachment)return null;
   const session={probing:probe||quiet,noSave:probe,reader,doc,id:++sequence,name:attachment.libraryID+'-'+attachment.key,menus:new Set(),filters:{captions:false,references:false},tab:validTab(uiState().tab),open:false,openedAt:Date.now(),collapsed:uiState().collapsed===true,destroyed:false,marks:[],pins:[],figToken:0,pinToken:0,lbToken:0,data:{v:1,summary:{},chat:[],tr:{}},ready:null};
   buildPanel(session);
   const host=doc.body||doc.documentElement;
   host.appendChild(session.ui.root);
   host.appendChild(buildColumn(session));
   session.figFollow=figState().follow!==false;
   host.appendChild(buildFigurePane(session));
   host.appendChild(buildPinDrawer(session));
   host.appendChild(buildLightbox(session));
   host.appendChild(buildCitationPopover(session));
   host.appendChild(buildInline(session));
   host.appendChild(buildRailNote(session));
   stylesheet().then(css=>{if(session.destroyed||!css)return;const style=doc.createElementNS(HTML,'style');style.setAttribute('data-sc-ra-style','1');style.textContent=css;(doc.head||doc.documentElement).appendChild(style);session.style=style;});
   // Let the panel know the reader's pointer activity, so listening is credited only when the person is not already being counted.
   session.onActivity=()=>{session.lastActivity=Date.now();if(session.figOpen)scheduleFigure(session);};
   for(const name of ACTIVITY)on(session,doc,name,session.onActivity,true);
   session.onShortcut=event=>onShortcut(session,event);
   on(session,doc,'keydown',session.onShortcut,true);
   if(texts)texts.attach(session);
   attachViewer(session);
   watchContainerResize(session);
   // Any window or Zotero right-pane resize updates our panels AND responsively refits & centres the PDF.
   session.onResize=()=>{
    try{syncSidebarOffset(session);}catch(_){}
    try{fitLightboxCanvasSize(session);}catch(_){}
    try{repositionCitationPopover(session);}catch(_){}
    try{citeCard&&citeCard.reposition(session);}catch(_){}
    try{positionInline(session);}catch(_){}
    if(session.figOpen||hasPins(session))applyFigureLayout(session);
    else if(session.open)applyLayout(session,undefined,{forceSettle:true});
    else{
     const room=viewRoom(session);
     if(room>0&&room!==session.lastRoom){
      const shrank=(session.lastRoom||0)>0&&room<session.lastRoom;
      session.lastRoom=room;
      if(shrank&&!session.zoomAdjusted)try{noteZoom(session);}catch(_){}
      session.fitPending=true;
      settleLater(session,shrank,false);
     }
    }
   };
   on(session,doc.defaultView,'resize',session.onResize);
   session.say=(m,e)=>say(session,m,e);
   session.onProgress=()=>showReading(session);
   // The toolbar came first (a tab opening): its buttons show this session's state from now on. Not a self-check's.
   const bar=toolbars.get(reader);
   if(bar&&!probe){session.toolbarState=bar;try{bar.panel.setAttribute('aria-pressed','false');bar.nav.setAttribute('aria-pressed',String(!!session.figOpen));paintLayoutButton(session);paintSnipButton(session);renderPlayer(session);}catch(_){}}
   sessions.set(reader,session);
   if(!session.probing&&records())records().opened(session.name);
   ensureReady(session).then(()=>{
    if(session.destroyed||session.noSave)return;
    try{const win=session.doc.defaultView;session.figLinkTimer=win.setTimeout(()=>{session.figLinkTimer=null;refreshFigureLinks(session);},LINKS_AFTER);}catch(error){log(error);}
    const want=uiState().open===true||(uiState().open===undefined&&setting('aiSummaryOnOpen',false)===true);
    if(want&&!session.open)setOpen(session,true,{remember:false});
   });
   return session;
  }
  function destroySession(session){
   if(session.destroyed)return;
   session.destroyed=true;sessions.delete(session.reader);
   if(records()&&!openReaders(session.name).length)records().closed(session.name);
   if(session.railRow)orderRows.delete(session.railRow);
   try{session.player&&session.player.destroy();}catch(_){}
   for(const tok of [session.chatToken,session.summaryToken])try{tok&&tok.cancel();}catch(_){}
   try{session.tr&&session.tr.service.cancel();}catch(_){}
   if(session.tcNoteTimer)try{session.doc.defaultView.clearTimeout(session.tcNoteTimer);}catch(_){}session.tcNoteTimer=null;
   if(session.keepTimer)try{clearTimeout(session.keepTimer);}catch(_){}session.keepTimer=null;
   if(session.bakeTimer)try{session.doc.defaultView.clearTimeout(session.bakeTimer);}catch(_){}session.bakeTimer=null;
   if(session.roTimer)try{session.doc.defaultView.clearTimeout(session.roTimer);}catch(_){}session.roTimer=null;
   if(session.settleTimers)for(const entry of session.settleTimers)clearLayoutHandle(entry);
   session.settleTimers=null;
   if(session.slideHide){clearLayoutHandle(session.slideHide);session.slideHide=null;}
   if(session.figSlideHide){clearLayoutHandle(session.figSlideHide);session.figSlideHide=null;}
   if(session.slideClear){clearLayoutHandle(session.slideClear);session.slideClear=null;}
   if(session.lbZoomTimer){clearLayoutHandle(session.lbZoomTimer);session.lbZoomTimer=null;}
   if(session.prewarmTimer)try{session.doc.defaultView.clearTimeout(session.prewarmTimer);}catch(_){}session.prewarmTimer=null;
   if(session.searchTimer)try{session.doc.defaultView.clearTimeout(session.searchTimer);}catch(_){}session.searchTimer=null;
   try{setDragging(session,false);}catch(_){}
   try{clearPageCanvasCache(session);}catch(_){}
   if(session.figTimer)try{session.doc.defaultView.clearTimeout(session.figTimer);}catch(_){}session.figTimer=null;
   if(session.figLinkTimer)try{session.doc.defaultView.clearTimeout(session.figLinkTimer);}catch(_){}session.figLinkTimer=null;
   try{session.resizeObserver&&session.resizeObserver.disconnect();}catch(_){}session.resizeObserver=null;
   try{session.bodyObserver&&session.bodyObserver.disconnect();}catch(_){}session.bodyObserver=null;
   try{session.thumbObserver&&session.thumbObserver.disconnect();}catch(_){}session.thumbObserver=null;
   unwatchCaptions(session);
   if(session.thumbCache)session.thumbCache.clear();
   if(session.thumbQueue)session.thumbQueue.length=0;
   try{clearFigureLinks(session);clearViewerStyle(session);}catch(_){}
   try{session.figOpen=false;session.pins=[];applyFigureLayout(session);}catch(_){}
   try{session.fig&&session.fig.root&&session.fig.root.remove();}catch(_){}
   try{session.ui&&session.ui.tc&&session.ui.tc.root.remove();}catch(_){}
   try{session.pin&&session.pin.root&&session.pin.root.remove();}catch(_){}
   try{session.lb&&session.lb.root&&session.lb.root.remove();}catch(_){}
   try{closeGraphicView(session);}catch(_){}
   try{texts&&texts.detach(session);}catch(_){}
   try{session.citePop&&session.citePop.remove();}catch(_){}
   try{dropPeek(session);}catch(_){}
   try{hideRailNote(session);session.railNoteEl&&session.railNoteEl.remove();}catch(_){}session.railNoteEl=null;
   // The reading tools let go of the views; the layout translation closes the split only if it opened it.
   try{figureHover&&figureHover.detach(session);}catch(error){log(error);}
   try{layoutTr&&layoutTr.detach(session);}catch(error){log(error);}
   try{session.ltService&&session.ltService.cancel();}catch(_){}
   // Takes the card away and gives Zotero's citation links back their own click.
   try{citeCard&&citeCard.destroy(session);}catch(_){}
   session.citeHook=session.citeHook2=null;
   // The paper's structure and the last view document it was read for are let go with the session.
   session.sdtGen=(session.sdtGen||0)+1;session.sdtData=null;session.sdtPromise=null;session.vdocSeen=null;session.viewSeen=null;
   try{cancelSnip(session);}catch(_){}
   try{closeInline(session);session.inline&&session.inline.root.remove();}catch(_){}
   try{study&&study.destroy(session);}catch(_){}
   // Closed before the new file's length was known: whether the reload took pages out is never learnt here, so the
   // places go as they do for pages taken out (dropPlaces), and nothing is kept at a place that may be another page now.
   if(session.placesPending){session.placesPending=null;try{dropPlaces(session);}catch(error){log(error);}}
   try{settleRun(session);}catch(error){log(error);}
   if(session.goneTimer)try{session.doc.defaultView.clearTimeout(session.goneTimer);}catch(_){}session.goneTimer=null;
   // Closed before the saved work was read, there is nothing here to put in its place. One that shares it has it read.
   if(!session.noSave&&(session.loaded||sharers(session).length)&&(session.changed||session.writing))try{saveNow(session);}catch(_){}
   clearHighlight(session);
   try{session.open=false;applyLayout(session);}catch(_){}
   try{session.ui.root.remove();}catch(_){}try{session.style&&session.style.remove();}catch(_){}
   try{session.endDrag&&session.endDrag();}catch(_){}
   detachViewer(session);
   off(session);          // everything else on the reader's document and window: click, keydown, activity, resize, blur
   try{if(session.saveTimer)session.doc.defaultView.clearTimeout(session.saveTimer);if(session.sayTimer)session.doc.defaultView.clearTimeout(session.sayTimer);}catch(_){}
   try{session.toolbarState=null;}catch(_){}
  }
  /* Started by a self-check (the pref is still set while this module is created): nothing runs by itself in that session. */
  const quietStart=(()=>{try{return !!(Z.Prefs&&Z.Prefs.get&&Z.Prefs.get('extensions.style-custom.selfCheck',true));}catch(_){return false;}})();
  /* Check whether the reader's DOM actually lost our column styles or changed width/sidebar size
     since the last layout pass, so the 1-second sync() tick never forces unnecessary reflows. */
  function layoutNeedsSync(session){
   if(session.resizing||session.slideClear||session.slideHide||session.figSlideHide)return false;
   const dw=docWidth(session),sw=sidebarWidth(session);
   if(Math.abs(dw-(Number(session.lastDocW)||0))>=2||Math.abs(sw-(Number(session.lastSidebarW)||0))>=2)return true;
   const nodes=viewContainers(session);
   if(session.open&&endWidth(session)>0){
    const way=PUSH_WAYS.find(x=>x.name===session.pushWay)||PUSH_WAYS[0];
    const prop=Object.keys(way.props)[0];
    if(nodes.some(n=>n.style&&!n.style.getPropertyValue(prop)))return true;
   }
   if((session.figOpen||hasSidePin(session))&&nodes.some(n=>n.style&&!n.style.getPropertyValue(START_PROP)))return true;
   if((hasBottomPin(session)||occupiedBottom(session)>0)&&nodes.some(n=>n.style&&!n.style.getPropertyValue(BOTTOM_PROP)))return true;
   if(session.open){
    // At the foot, a window that grew or shrank in height; and a panel another tab moved, which this one follows.
    if(atBottom(session)&&Math.abs(viewHeight(session)-(Number(session.lastDocH)||0))>=2)return true;
    const root_=session.ui&&session.ui.root;
    if(root_&&root_.getAttribute('data-dock')!==(atBottom(session)?'bottom':'end'))return true;
   }
   return false;
  }
  /* Called by reader-tools every second with the PDF readers of one window and the selected tab. */
  function sync(win,readers,selectedTabID){
   if(stopped)return;
   const live=new Set(readers.filter(r=>r.type==='pdf'));
   for(const[reader,session]of [...sessions])if(reader._window===win&&!live.has(reader))destroySession(session);
   for(const reader of live){
    if(reserved.has(reader))continue;
    let session=sessions.get(reader);
    const doc=reader._iframeWindow&&reader._iframeWindow.document;
    if(session&&(session.doc!==doc||!session.ui.root.isConnected)){destroySession(session);session=null;}
    if(!session)session=createSession(reader);
    if(!session)continue;
    attachViewer(session);
    if(!session.renderWatch)watchRendering(session);   // pdf.js may not have been ready when the session began
    if(layoutNeedsSync(session)){
     if(session.figOpen||hasPins(session))applyFigureLayout(session);
     else if(session.open)applyLayout(session);      // only re-apply when Zotero re-rendered and dropped the column
    }
    const shown=!selectedTabID||!reader.tabID||reader.tabID===selectedTabID;
    // The highlight and comment lists follow the PDF's annotations; they draw only when something changed, and those of a
    // tab that is not in front are looked at when it is.
    if(study&&shown)study.tick(session);
    if(session.waits)takeWaiting(session);
    if(shown&&session.behind)try{catchUp(session);}catch(error){log(error);}
    // A split the reader closed by hand ends the side-by-side translation (the module notices and says so).
    if(layoutTr&&layoutMode(session)!=='off')try{layoutTr.refresh(session);}catch(error){log(error);}
    if(shown&&!session.autoChecked&&session.loaded&&!probing&&!quietStart&&heardAll(session)){
      session.autoChecked=true;
      // The one thing that runs by itself, and only because the reader asked for it in the settings.
      // Not for a paper whose saved work could not be read: there may be a summary in it.
      if(setting('aiSummaryOnOpen',false)===true&&!apart.has(session.data)&&!summaryEntry(session)&&!session.data.autoSummary&&runtime.assist?.available?.()){
       session.data.autoSummary=true;saveSoon(session,{drawn:''});runSummary(session,{auto:true});
      }
    }
   }
   pruneSoon();
  }
  /* Toolbar buttons: [0] Paper Assistant panel, [1] play/pause read-aloud, [2] Left Navigator Rail (Figures/Refs/Outline),
     [3] 영역 설명 (draw a box on the page and ask the AI about it), [4] 레이아웃 번역 (the page translated in its own
     layout in Zotero's split view), when layout-translate.js is there. */
  function mountToolbar({reader,doc,container}){
   if(stopped)return null;
   const state={};
   const panel=el(doc,'button',{type:'button','class':'toolbar-button sc-ra-toolbar','data-safe':'view','data-sc-order':'panel',title:t('논문 도우미 (요약·대화·번역)'),'aria-label':t('논문 도우미 (요약·대화·번역)'),'aria-pressed':'false'},container);
   panel.appendChild(icon(doc,'panel'));
   const listen=el(doc,'button',{type:'button','class':'toolbar-button sc-ra-toolbar','data-opens':'audio','data-sc-order':'listen',title:t('본문만 읽기')+' — '+playTip(),'aria-label':t('본문만 읽기')},container);
   listen.appendChild(icon(doc,'play'));
   // 그림 (the figures, references and outline on the left of the text), drawn as a picture.
   const nav=el(doc,'button',{type:'button','class':'toolbar-button sc-ra-toolbar','data-safe':'view','data-sc-order':'figures',title:t('그림을 본문 왼쪽에 함께 띄우기'),'aria-label':t('그림·참고문헌'),'aria-pressed':'false'},container);
   nav.appendChild(icon(doc,'figure'));
   /* It ends in an AI request, so it says so: a self-check that presses what is safe leaves it alone. */
   const snip=el(doc,'button',{type:'button','class':'toolbar-button sc-ra-toolbar','data-opens':'ai','data-sc-order':'snip',title:t('영역 설명: 그림·표·수식을 끌어서 고르면 AI가 설명합니다')+' ('+keyHints().snip+')','aria-label':t('영역 설명'),'aria-keyshortcuts':'Alt+Shift+E','aria-pressed':'false'},container);
   snip.appendChild(icon(doc,'crop'));
   // 번역 opens the translation column beside the paper. A translator is asked for the page shown, so it says so.
   const layout=layoutTr?el(doc,'button',{type:'button','class':'toolbar-button sc-ra-toolbar','data-opens':'ai','data-sc-order':'translate',title:t('번역: PDF 옆에 이 쪽의 번역을 엽니다'),'aria-label':t('번역'),'aria-pressed':'false'},container):null;
   if(layout)layout.appendChild(icon(doc,'translate'));
   const fit=fitButton(reader,doc,container);
   state.panel=panel;state.listen=listen;state.nav=nav;state.snip=snip;state.layout=layout;state.fit=fit;
   toolbars.set(reader,state);
   /* The buttons of this group (Zotelier's own 리더 도구 too, which reader-tools adds after them and then
      calls arrange) in the order the reader put them, moved by a long press (wireReorder). */
   const row={kind:'tool',row:container,after:null};orderRows.add(row);
   arrangeRow(container,savedOrder('toolOrder'),TOOL_KEYS);
   wireReorder(container,{kind:'tool',doc,axis:()=>'x',defaults:TOOL_KEYS,stateKey:'toolOrder'});
   const sessionOf=()=>sessions.get(reader)||createSession(reader);
   panel.addEventListener('click',()=>{const s=sessionOf();if(!s)return;s.toolbarState=state;setOpen(s,!s.open);});
   listen.addEventListener('click',async()=>{
    const s=sessionOf();if(!s)return;s.toolbarState=state;
    try{await togglePlay(s);}catch(error){log(error);sayVisibly(s,describe(error),true);}
   });
   nav.addEventListener('click',()=>{const s=sessionOf();if(!s)return;s.toolbarState=state;setFigureOpen(s,!s.figOpen);});
   snip.addEventListener('click',()=>{const s=sessionOf();if(!s)return;s.toolbarState=state;startSnip(s);});
   if(layout)layout.addEventListener('click',async()=>{const s=sessionOf();if(!s)return;s.toolbarState=state;await toggleTranslation(s);});
   const s=sessions.get(reader);if(s){s.toolbarState=state;panel.setAttribute('aria-pressed',String(!!s.open));paintFigureButton(s);paintLayoutButton(s);paintSnipButton(s);try{renderPlayer(s);}catch(error){log(error);}}
   // A closed tab's buttons are dead objects: each goes on its own, so the bookkeeping after them still runs.
   return {remove(){for(const node of [panel,listen,nav,snip,layout,fit])if(node)try{node.remove();}catch(_){}orderRows.delete(row);if(toolbars.get(reader)===state)toolbars.delete(reader);const cur=sessions.get(reader);if(cur&&cur.toolbarState===state)cur.toolbarState=null;},
    arrange(){try{arrangeRow(container,savedOrder('toolOrder'),TOOL_KEYS);}catch(error){log(error);}}};
  }
  function releaseWindow(win){for(const[reader,session]of [...sessions])if(reader._window===win)destroySession(session);}
  /* 페이지 높이에 맞춤: the whole page in the height of the view, beside Zotero's own 페이지 너비에 맞춤
     (#zoomAuto) at the start of the toolbar. Pressed while the page fits the height, it fits the width again. It acts
     on the view the reader last used, as Zotero's zoom buttons do, and shows as pressed while that view fits the
     page's height. */
  const FIT_HEIGHT='page-fit';
  function zoomValueOf(reader){
   try{
    const ir=coreOf(reader),view=ir&&(ir._lastView||ir._primaryView),win=view&&waive(view._iframeWindow);
    const pv=win&&win.PDFViewerApplication&&win.PDFViewerApplication.pdfViewer;
    return pv?String(pv.currentScaleValue||''):'';
   }catch(_){return '';}
  }
  function paintFitButton(reader){
   const b=toolbars.get(reader)?.fit;if(!b)return;
   try{
    // Zotero draws its toolbar again now and then: a button it dropped goes back beside 페이지 너비에 맞춤.
    if(!b.isConnected){const auto=b.ownerDocument.getElementById('zoomAuto');if(auto&&auto.parentNode)auto.parentNode.insertBefore(b,auto.nextSibling);}
    const on=zoomValueOf(reader)===FIT_HEIGHT,tip=t(on?'페이지 너비에 맞춤':'페이지 높이에 맞춤');
    b.setAttribute('aria-pressed',String(on));b.classList.toggle('active',on);b.setAttribute('title',tip);b.setAttribute('aria-label',tip);
   }catch(error){log(error);}
  }
  function fitButton(reader,doc,container){
   if(reader.type!=='pdf')return null;
   const tip=t('페이지 높이에 맞춤');
   const b=el(doc,'button',{type:'button','class':'toolbar-button sc-ra-toolbar sc-ra-fit','data-safe':'view',tabindex:'-1',title:tip,'aria-label':tip,'aria-pressed':'false'});
   b.appendChild(icon(doc,'fitHeight',20));
   const auto=doc.getElementById('zoomAuto');
   if(auto&&auto.parentNode)auto.parentNode.insertBefore(b,auto.nextSibling);else container.appendChild(b);
   b.addEventListener('click',()=>{
    const ir=coreOf(reader);if(!ir)return;
    try{if(zoomValueOf(reader)===FIT_HEIGHT)ir.zoomPageWidth();else ir.zoomPageHeight();}catch(error){log(error);}
    paintFitButton(reader);
   });
   b.addEventListener('pointerenter',()=>paintFitButton(reader));
   return b;
  }

  /* ---- the cache folder stays bounded ------------------------------------
     Extracted text for at most 200 papers or 100 MB in style-custom-reader/, least recently used first; the saved
     work per paper (.state) for up to 5,000 papers or 300 MB; both go when the item is gone. Once per run, a
     minute after the first reader is seen. */
  let pruneTimer=null,pruneClock=null,pruned=false;
  function pruneSoon(){
   if(stopped||pruned||pruneTimer!==null||quietStart)return;
   const win=[...sessions.values()][0]?.doc?.defaultView,clock=runtime.clock||win;if(!win||!clock.setTimeout)return;
   pruneClock=clock;
   pruneTimer=clock.setTimeout(()=>{pruneTimer=null;pruneClock=null;if(stopped)return;pruned=true;pruneCache().catch(log);},60000);
  }
  function cancelPrune(){if(pruneTimer===null)return;try{pruneClock.clearTimeout(pruneTimer);}catch(_){}pruneTimer=null;pruneClock=null;}
  async function pruneCache({maxPapers=CACHE_PAPERS,maxBytes=CACHE_BYTES,maxStates=STATE_PAPERS,maxStateBytes=STATE_BYTES}={}){
   const fs=io(),dir=folder();if(!fs||!fs.getChildren)return {removed:0};
   let children;try{children=await fs.getChildren(dir);}catch(_){return {removed:0};}
   /* Two kinds of file per paper. The .struct is the extracted text: it can be made again, so it goes first, least
      recently used. The .state is the person's work (summary, conversation, translations, listening position): it
      stays until the item is gone, or until far more papers than any reading list hold one. So does one put aside (putAside). */
   const kinds={struct:new Map(),state:new Map()};
   for(const file of children||[]){
    const m=/([^/\\]+?)\.(struct|state)\.json$/.exec(file);if(!m)continue;
    let st;try{st=await fs.stat(file);}catch(_){continue;}
    kinds[m[2]].set(m[1],{name:m[1],file,bytes:Number(st.size)||0,used:Number(st.lastModified||st.lastModifiedMs)||0});
   }
   const live=new Set([...sessions.values()].map(s=>s.name));
   const gone=name=>{const m=/^(\d+)-([A-Z0-9]{8})(?:\.unread-\d+)?$/.exec(name);if(!m||live.has(name))return false;try{return Z.Items.getByLibraryAndKey(Number(m[1]),m[2])===false;}catch(_){return false;}};
   const drop=[];
   const bounded=(map,limit,bytesLimit)=>{
    const keep=[];for(const p of map.values())(gone(p.name)?drop:keep).push(p);
    // Open papers first (always kept), then the most recently used.
    keep.sort((a,b)=>(live.has(b.name)?1:0)-(live.has(a.name)?1:0)||b.used-a.used);
    let bytes=0,count=0;
    for(const p of keep){count++;bytes+=p.bytes;if(!live.has(p.name)&&(count>limit||bytes>bytesLimit))drop.push(p);}
   };
   bounded(kinds.struct,maxPapers,maxBytes);bounded(kinds.state,maxStates,maxStateBytes);
   for(const p of drop)try{await fs.remove(p.file);}catch(error){log(error);}
   return {removed:new Set(drop.map(p=>p.name)).size,files:drop.length};
  }

  /* ---- the self-check probe: measure, press nothing --------------------- */
  const rgb=value=>{const m=/rgba?\(([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:[ ,/]+([\d.]+))?\)/.exec(String(value||''));return m?[Number(m[1]),Number(m[2]),Number(m[3]),m[4]===undefined?1:Number(m[4])]:null;};
  const luminance=([r,g,b])=>{const c=[r,g,b].map(v=>{v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4);});return 0.2126*c[0]+0.7152*c[1]+0.0722*c[2];};
  const contrastOf=(a,b)=>{const l1=luminance(a),l2=luminance(b);return (Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05);};
  function backdrop(win,node){
   // The colour behind text: composite translucent layers up to the first opaque one.
   const layers=[];for(let n=node;n&&n.nodeType===1;n=n.parentElement){const c=rgb(win.getComputedStyle(n).backgroundColor);if(c&&c[3]>0){layers.push(c);if(c[3]>=1)break;}}
   let base=[255,255,255];if(!layers.length||layers[layers.length-1][3]<1){const scheme=win.getComputedStyle(node).colorScheme||'';base=/dark/.test(scheme)&&!/light/.test(scheme)?[30,30,30]:[255,255,255];}
   for(const c of layers.reverse())base=[0,1,2].map(i=>c[i]*c[3]+base[i]*(1-c[3]));
   return base;
  }
  /* Page 1 through the real pdf.js, read only (nothing is written to the cache): the check that extraction does not fall back. */
  async function probeExtraction(session){
   const out={fallback:true,rects:0,sentences:0,error:''};
   try{
    if(!root.StyleCustomPaperText){out.error='the extraction module is not loaded';return out;}
    const pdf=await pdfDocumentOf(session,{tries:20});if(!pdf){out.error='pdf.js has no document';return out;}
    const got=await readPage(session,pdf,1,{fonts:true});
    const structured=root.StyleCustomPaperText.structure({pages:[got.page],meta:{}});
    const units=(root.StyleCustomPaperText.readingOrder?root.StyleCustomPaperText.readingOrder(structured):[])||[];
    out.fallback=false;out.sentences=units.length;out.rects=units.filter(u=>Array.isArray(u.rects)&&u.rects.length).length;
   }catch(error){out.error=String(error&&error.message||error);}
   return out;
  }
  const rectOf=node=>{try{const r=node.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};}catch(_){return null;}};
  /* Measure the panel on one reader without clicking anything: open it, visit each tab, read sizes, colours and
     overflow, check that the paper is beside the panel and not under it, put it back. While probing nothing is
     persisted, no translation is prepared and no summary starts by itself. */
  async function probe(reader){
   const result={reader:reader.itemID,problems:[],checked:0,tabs:{}};
   // A panel made for the probe reads the cache without touching any file's time (a read by a check is not a use).
   const session=sessions.get(reader)||createSession(reader,{quiet:true});if(!session){result.problems.push('no panel could be mounted');return result;}
   const win=session.doc.defaultView,wasOpen=session.open,wasTab=session.tab,wasCollapsed=session.collapsed;
   // Sound that was already playing is the user's, not the probe's: compare before with after.
   const audioBefore=audioOf(session);
   probing++;session.probing=true;
   try{
    await ensureReady(session);
    setOpen(session,true,{remember:false});session.collapsed=false;applyLayout(session);
    const unmarked=[...unmarkedButtons(session.ui.root),...(session.ui.tc?unmarkedButtons(session.ui.tc.root):[])];if(unmarked.length)result.problems.push('buttons without data-safe/data-opens/data-writes: '+unmarked.map(b=>clean(b.textContent||b.getAttribute('aria-label'))).join(' | '));
    await sleepIn(win,60);
    // The paper is beside the panel, never under it.
    const panelRect=rectOf(session.ui.root);
    for(const view of viewContainers(session)){
     const r=rectOf(view);if(!r||!panelRect||!(r.width>0))continue;
     if(r.right>panelRect.left+1)result.problems.push(`the PDF view (${view.id?'#'+view.id:'.'+view.className}) reaches ${Math.round(r.right)}px, under the panel that starts at ${Math.round(panelRect.left)}px`);
    }
    // Rows that must stay on one line inside their card.
    for(const sel of ['.sc-ra-seg','.sc-ra-tabs','.sc-ra-transport','.sc-ra-opts']){
     const node=session.ui.root.querySelector(sel),box=node&&rectOf(node);if(!box)continue;
     const card=node.closest('.sc-ra-card')||session.ui.root,cr=rectOf(card);
     for(const child of node.children){const r=rectOf(child);if(r&&r.width>0&&(r.right>box.right+1||(cr&&r.right>cr.right+1)))result.problems.push(`${sel}: "${clean(child.textContent||child.getAttribute('aria-label')).slice(0,20)}" overflows by ${Math.round(r.right-Math.min(box.right,cr?cr.right:box.right))}px`);}
     if(node.scrollWidth>node.clientWidth+1&&node.clientWidth>0)result.problems.push(`${sel} overflows (${node.scrollWidth}>${node.clientWidth})`);
    }
    for(const id of TABS.map(x=>x[0])){
     session.tab=id;paintTab(session,id);
     await sleepIn(win,30);
     const rootRect=rectOf(session.ui.root);
     const found=[];
     const all=[session.ui.root,...session.ui.root.querySelectorAll('*')];
     for(const node of all){
      if(node.hidden||node.closest('[hidden]'))continue;
      const style=win.getComputedStyle(node);if(style.display==='none'||style.visibility==='hidden')continue;
      const own=[...node.childNodes].some(n=>n.nodeType===3&&clean(n.textContent));
      result.checked++;
      if(own){
       const size=parseFloat(style.fontSize);if(size&&size<11)found.push(`${node.tagName.toLowerCase()}.${node.className||''}: ${size}px text under 11px`);
       const fg=rgb(style.color),bg=backdrop(win,node);
       if(fg){const eff=fg[3]<1?[0,1,2].map(i=>fg[i]*fg[3]+bg[i]*(1-fg[3])):fg;const ratio=contrastOf(eff,bg);if(ratio<4.5)found.push(`${node.tagName.toLowerCase()}.${node.className||''} "${clean(node.textContent).slice(0,24)}": contrast ${ratio.toFixed(2)}:1`);}
      }
      // An icon-only button: its stroke colour against its own background.
      if(node.tagName==='BUTTON'&&!own&&node.querySelector&&node.querySelector('svg')&&!node.disabled){
       const fg=rgb(style.color),bg=backdrop(win,node);
       if(fg){const eff=fg[3]<1?[0,1,2].map(i=>fg[i]*fg[3]+bg[i]*(1-fg[3])):fg;const ratio=contrastOf(eff,bg);if(ratio<3)found.push(`icon button "${clean(node.getAttribute('aria-label')).slice(0,20)}": contrast ${ratio.toFixed(2)}:1`);}
      }
      if(rootRect&&node!==session.ui.root&&node.getBoundingClientRect){
       const r=node.getBoundingClientRect();
       if(r.width>0&&r.right>rootRect.right+1&&!node.closest('.sc-ra-menu'))found.push(`${node.tagName.toLowerCase()}.${node.className||''} pokes out ${Math.round(r.right-rootRect.right)}px to the right`);
      }
      // A page link inside a sentence (.sc-ra-cite) is an inline target, sized by the line it sits in (WCAG 2.5.8 exempts it).
      if(node.tagName==='BUTTON'&&node.getBoundingClientRect&&!(node.classList&&node.classList.contains('sc-ra-cite'))){const r=node.getBoundingClientRect();if(r.width>0&&(r.height<22||r.width<22))found.push(`button "${clean(node.textContent||node.getAttribute('aria-label')).slice(0,20)}" is ${Math.round(r.width)}x${Math.round(r.height)}px`);}
      if(style.overflowX==='hidden'&&node.scrollWidth>node.clientWidth+1&&node.clientWidth>0&&!/sc-ra-(sentence|row-meta|pill-text|progress|tab-text|status)/.test(node.className||''))found.push(`${node.tagName.toLowerCase()}.${node.className||''} clips its text (${node.scrollWidth}>${node.clientWidth})`);
     }
     result.tabs[id]=found.length;result.problems.push(...found.map(x=>id+': '+x));
    }
    // The text of page 1 comes from pdf.js with positions, not from the plain-text fallback.
    result.extraction=await probeExtraction(session);
    if(result.extraction.fallback)result.problems.push('page 1 extraction fell back to plain text: '+(result.extraction.error||'unknown'));
    else if(result.extraction.sentences&&!result.extraction.rects)result.problems.push('page 1 extraction has no rectangles');
    const audioAfter=audioOf(session);result.player=audioAfter.player;result.audio={before:audioBefore,after:audioAfter};
    if(audioAfter.player==='playing'&&audioBefore.player!=='playing'||audioAfter.speaking&&!audioBefore.speaking)result.problems.push('the probe started audio');
   }finally{
    session.tab=wasTab;session.collapsed=wasCollapsed;setOpen(session,wasOpen,{remember:false});if(wasOpen)paintTab(session,validTab(wasTab));
    session.probing=false;probing--;
   }
   return result;
  }
  function audioOf(session){
   let speaking=false;try{const s=session.reader._iframeWindow&&session.reader._iframeWindow.speechSynthesis;speaking=!!(s&&s.speaking===true);}catch(_){}
   return {player:session.player?session.player.state().status:'idle',speaking};
  }
  async function probeAll(){
   const out=[];
   for(const reader of Z.Reader?._readers||[]){
    if(reader.type!=='pdf'||!reader._internalReader||!reader._iframeWindow||reader._iframeWindow.closed)continue;
    out.push(await probe(reader));
   }
   return out;
  }
  /* ---- the live reader self-check's handle ----------------------------------
     A handle on one reader for src/selfcheck-reader.js, which does the measuring. Everything here goes through the
     same functions the panel uses (readPage, extractWithPdfjs, overlayBoxes with the live viewport, setOpen,
     setCollapsed, selectionPopup), on a session in probe mode: nothing is persisted (no tab, width or open state,
     no .struct/.state file, no cache time touched), nothing is pressed, no summary starts by itself.
     fresh: the reader was opened by the check itself; any session sync() made for it is replaced by a probe session
     and release() destroys it (the leak check counts what is left). Otherwise the reader is the user's: release()
     only puts the panel back the way it was. */
  const OURS_IN_DOC='[data-sc-ra],[data-sc-ra-style],.sc-ra-selection-listen,.sc-ra-selection-ask,.sc-ra-selection-row',OURS_IN_VIEW='[data-sc-ra-hl],['+FIG_LINK+'],['+REF_LINK+'],[data-sc-ra-style],[data-sc-fh],.sc-lt-layer,.sc-lt-ctl,style[data-sc-lt]';
  const countIn=(doc,sel)=>{try{return doc?doc.querySelectorAll(sel).length:0;}catch(_){return 0;}};
  function diagnose(reader,{fresh=false}={}){
   if(stopped||!reader)return null;
   if(fresh){
    reserved.add(reader);
    const made=sessions.get(reader);if(made){made.noSave=true;destroySession(made);}
   }
   const doc=reader._iframeWindow&&reader._iframeWindow.document;
   const baseline={doc:countIn(doc,OURS_IN_DOC),view:countIn(viewerDoc(reader),OURS_IN_VIEW)};
   const existing=fresh?null:sessions.get(reader);
   // A user's reader without a panel yet gets the ordinary session sync() would have made; only the check's own is a probe session.
   const session=existing||createSession(reader,{probe:fresh,quiet:true});if(!session)return null;
   const was={open:session.open,tab:session.tab,collapsed:session.collapsed,probing:session.probing};
   session.probing=true;probing++;
   const vdoc=()=>viewerDoc(reader)||session.vdoc;
   let released=false,handlerRefs=null;
   const handlers=()=>handlerRefs||{doc:[session.onDocClick,session.onKey,session.onActivity,session.onShortcut].filter(Boolean),view:[session.onDbl,session.onActivity,session.onShortcut,session.onKey,session.figClick,session.figDown].filter(Boolean),win:[session.onResize].filter(Boolean),watch:session.renderWatch?session.renderWatch.fn:null};
   const handle={
    fresh,baseline,session,reader,doc:session.doc,
    get win(){return session.doc.defaultView;},
    viewerDoc:vdoc,
    viewerApp:()=>viewerWindow(reader)?.PDFViewerApplication||null,
    panel:()=>session.ui.root,
    viewContainers:()=>viewContainers(session),
    /* The panel as the reader meets it, after its saved state and its stylesheet are in. */
    async ready(){
     await ensureReady(session);await stylesheet();
     for(let i=0;i<40&&!session.style&&!session.destroyed;i++)await sleepIn(session.doc.defaultView,25);
     return !!session.style;
    },
    open(){session.collapsed=false;setOpen(session,true,{remember:false});},
    collapse(on=true){setCollapsed(session,on,{remember:false});},
    close(){setOpen(session,false,{remember:false});},
    /* The slide is off for a probe; the push check turns it on to measure what the reader sees. */
    slide(on){session.allowSlide=!!on;},
    showTab(id){session.tab=validTab(id);paintTab(session,session.tab);},
    // The translation column: opened in a self-check it sends nothing (layout-translate.js probe), and is measured.
    column:()=>session.ui.tc&&session.ui.tc.root,
    openColumn(on=true){return setColumnOpen(session,on);},
    /* Inline inset of each view container: the value and priority the panel must give back exactly. */
    layout:()=>viewContainers(session).map(node=>({id:node.id?'#'+node.id:'.'+String(node.className||'').split(/\s+/)[0],value:node.style?node.style.getPropertyValue('inset-inline-end'):'',priority:node.style&&typeof node.style.getPropertyPriority==='function'?node.style.getPropertyPriority('inset-inline-end'):''})),
    /* Pages through the panel's own reader of pdf.js, with timings and the fonts pdf.js named. */
    async readPages(numbers){
     const pdf=await pdfDocumentOf(session,{tries:40});if(!pdf)throw new Error('pdf.js has no document');
     const stats={fonts:0,named:0,pages:0},pages=[],sizes=[],ms=[];
     for(const n of numbers){if(n<1||n>pdf.numPages)continue;const t0=Date.now();const got=await readPage(session,pdf,n,{fonts:true,stats});ms.push(Date.now()-t0);pages.push(got.page);sizes[n-1]=got.size;}
     return {numPages:pdf.numPages,pages,sizes,ms,fonts:stats};
    },
    /* The whole document through the very function the panel uses (without its cache). */
    async extractAll(){const t0=Date.now();const got=await extractWithPdfjs(session);return got?{...got,ms:Date.now()-t0}:null;},
    structure(pages){const item=itemOf(reader);return paperText().structure({pages,meta:{title:fieldOf(item,'title'),abstract:fieldOf(item,'abstractNote')}});},
    units(structured,filters={captions:false,references:false}){return RA.composeUnits(structured,filters,paperText());},
    pageNumberOf,
    /* The follow-along mark's boxes for one sentence: what drawMarks() would put on the page, in percent of the page. */
    overlay(unit,sizes){
     const page=pageNumberOf(unit),size=page&&sizes&&sizes[page-1];
     if(!size||!Array.isArray(unit.rects)||!unit.rects.length)return {page,boxes:[]};
     const view=liveViewport(session,page)||size;
     return {page,boxes:mergeBands(overlayBoxes(unit.rects.slice(0,12),size,liveViewport(session,page)),view)};
    },
    /* What the view's iframe is pinned to, beside what its container is: when these two disagree the
       paper is laid out for a column that is not the one it is in. */
    iframeInfo(){
     try{
      const v=waive(viewOf(reader)),fr=v&&v._iframe,c=v&&v._container;
      const r=fr&&fr.getBoundingClientRect?fr.getBoundingClientRect():null;
      return {inline:fr&&fr.style?String(fr.style.width||''):'',
              rect:r?{left:Math.round(r.left),right:Math.round(r.right),width:Math.round(r.width)}:null,
              container:c?Math.round(Number(c.clientWidth)||0):0};
     }catch(_){return null;}
    },
    /* The figure window and the links the text carries to it. */
    async figures(){await loadFigures(session);return {list:(session.figures||[]).map(f=>({label:f.label,number:f.number,page:f.page})),atEnd:!!session.figAtEnd};},
    figureOpen(on){setFigureOpen(session,!!on,{remember:false});},
    figureState(){
     const root_=session.fig&&session.fig.root,r=root_&&root_.getBoundingClientRect?root_.getBoundingClientRect():null;
     return {open:!!session.figOpen,pushed:Number(session.figPushed)||0,
             label:session.fig&&session.fig.label?String(session.fig.label.textContent||''):'',
             held:session.figHeld?{label:session.figHeld.label,page:session.figHeld.page}:null,
             rect:r?{left:Math.round(r.left),right:Math.round(r.right),width:Math.round(r.width)}:null,
             start:viewContainers(session).map(node=>node.style?String(node.style.getPropertyValue('margin-inline-start')||''):'')};
    },
    async drawLinks(){await loadFigures(session);wireFigureLinks(session);return drawFigureLinks(session);},
    linkSample(){
     const doc=viewerDoc(reader);
     if(!doc)return [];
     return Array.from(doc.querySelectorAll('['+FIG_LINK+']')).slice(0,6).map(node=>{
      const r=node.getBoundingClientRect?node.getBoundingClientRect():null;
      return {figure:node.getAttribute(FIG_LINK),w:r?Math.round(r.width):0,h:r?Math.round(r.height):0};
     });
    },
    /* A press, the way a finger makes one: pointerdown, then a cancelable pointerup. The live check
       used to send a bare `click`, which is the one event Zotero's PDF view does NOT act on — so it
       proved the half of the path that was never broken. What matters is that the pointerup is taken
       (`defaultPrevented`), because the same pointerup reaches Zotero's own listener on the viewer's
       window and navigates the reader away if it is not. */
    pressLink(number){
     const doc=viewerDoc(reader);
     const node=doc&&doc.querySelector('['+FIG_LINK+'="'+String(number)+'"]');
     if(!node)return false;
     const win=doc.defaultView;
     let box=null;try{box=node.getBoundingClientRect();}catch(_){}
     const at=box?{clientX:Math.round(box.left+box.width/2),clientY:Math.round(box.top+box.height/2)}:{clientX:0,clientY:0};
     const send=(type,cancelable)=>{
      const event=new win.Event(type,{bubbles:true,cancelable});
      try{Object.defineProperty(event,'clientX',{value:at.clientX});Object.defineProperty(event,'clientY',{value:at.clientY});}catch(_){}
      node.dispatchEvent(event);
      return event;
     };
     try{send('pointerdown',true);}catch(_){}
     let up=null;
     try{up=send('pointerup',true);}catch(_){return false;}
     return {pressed:true,way:'pointerup',taken:!!(up&&up.defaultPrevented),at};
    },
    selectionPopup(params,append){return selectionPopup({reader,doc:session.doc,params,append});},
    readAloudState:()=>builtInState(reader),
    /* The AI round trip through the panel's own summary and chat code (runSummary, sendQuick, the Stop button), on
       the probe session: saveSoon() does nothing while probing, and restore() puts the session's summaries and
       conversation back as they were, so nothing made here outlives the check. The caller decides which AI calls
       may pass (selfcheck-reader.js keeps the guards on). */
    ai:(()=>{
     const saved={data:null};
     const keep=()=>{if(!saved.data)saved.data=JSON.stringify({summary:session.data.summary||{},chat:session.data.chat||[]});};
     const wait=ms=>sleepIn(session.doc.defaultView,ms);
     return {
      status:()=>{try{return runtime.assist&&typeof runtime.assist.status==='function'?runtime.assist.status():null;}catch(_){return null;}},
      refresh:async()=>{try{return runtime.assist&&typeof runtime.assist.refresh==='function'?await runtime.assist.refresh():null;}catch(_){return null;}},
      language:()=>aiSettings().language,
      pages:()=>pageCount(reader),
      /* One summary, exactly as the "요약 만들기" button makes it (force: an earlier one is not reused). firstMs: when
         the first streamed text reached the panel (null when the server sent it in one piece). */
      async summary({poll=20}={}){
       await ensureReady(session);keep();
       const t0=Date.now();let done=false,firstMs=null;
       const running=runSummary(session,{force:true});running.then(()=>{done=true;},()=>{done=true;});
       while(!done&&!session.destroyed&&firstMs===null){if(session.summaryDraft)firstMs=Date.now()-t0;else await wait(poll);}
       await running.catch(()=>{});
       const entry=summaryEntry(session);
       return {state:session.summaryState||'idle',error:session.summaryError||'',text:entry&&session.summaryState==='done'?String(entry.text||''):'',ms:Date.now()-t0,firstMs,truncated:!!(entry&&entry.truncated)};
      },
      /* One quick-prompt question, as its chip sends it. firstMs: when the first text reached the panel's answer.
         stopAfterFirst: the panel's Stop button is pressed as soon as that happens. */
      async ask(id,{stopAfterFirst=false,poll=20,settleMs=2000}={}){
       await ensureReady(session);keep();
       const t0=Date.now();
       const running=sendQuick(session,id);
       const answer=session.data.chat[session.data.chat.length-1];
       let done=false;running.then(()=>{done=true;},()=>{done=true;});
       const out={firstMs:null,ms:null,stopped:false,stopMs:null,endAfterStopMs:null,lengthAtStop:null,lengthAfter:null};
       while(!done&&!(answer&&answer.content)&&!session.destroyed)await wait(poll);
       if(answer&&answer.content)out.firstMs=Date.now()-t0;
       if(stopAfterFirst&&!done&&answer&&answer.content){
        out.lengthAtStop=answer.content.length;const at=Date.now();out.stopMs=at-t0;out.stopped=true;
        // The real button, as a press would reach it (it is a view-only control: data-safe="view").
        const stopButton=session.ui.stop;
        if(stopButton&&typeof stopButton.click==='function')stopButton.click();else if(session.chatToken)session.chatToken.cancel();
        await running.catch(()=>{});out.endAfterStopMs=Date.now()-at;
        await wait(settleMs);out.lengthAfter=answer.content.length;
       }else await running.catch(()=>{});
       out.ms=Date.now()-t0;
       out.content=answer?String(answer.content||''):'';out.error=answer?String(answer.error||''):'';
       out.busy=!!session.chatBusy;
       return out;
      },
      restore(){
       if(!saved.data)return;
       const back=JSON.parse(saved.data);saved.data=null;
       session.data.summary=back.summary;session.data.chat=back.chat;session.summaryState='idle';session.summaryError='';
       if(!session.destroyed&&session.ui){try{renderSummary(session);renderChat(session);}catch(error){log(error);}}
      }
     };
    })(),
    speech(){
     const win=reader._iframeWindow,s=win&&win.speechSynthesis;let voices=0;
     try{voices=s&&typeof s.getVoices==='function'?s.getVoices().length:0;}catch(_){}
     return {present:!!s,voices,speaking:!!(s&&s.speaking),pending:!!(s&&s.pending)};
    },
    player:()=>session.player?session.player.state():null,
    handlers,
    targets:()=>({doc:session.doc,view:vdoc(),win:session.doc.defaultView}),
    count:()=>({doc:countIn(session.doc,OURS_IN_DOC),view:countIn(vdoc(),OURS_IN_VIEW)}),
    alive:()=>sessions.get(reader)===session&&!session.destroyed,
    release(){
     if(released)return;released=true;
     handlerRefs=handlers();
     probing--;
     if(fresh){destroySession(session);return;}
     session.tab=was.tab;session.collapsed=was.collapsed;setOpen(session,was.open,{remember:false});if(was.open)paintTab(session,validTab(was.tab));
     session.probing=was.probing;
    }
   };
   return handle;
  }
  /* A reader the self-check opened stays out of sync() until it is closed (or the check lets it go). */
  function reserve(reader,on=true){if(!reader)return;if(on)reserved.add(reader);else reserved.delete(reader);}
  /* The live self-check's guard on side effects this module starts itself (the `say` process): fn(label) → true blocks. */
  function setGuard(fn){guard=typeof fn==='function'?fn:null;}
  /* The study tabs (reader-study.js) with what this module lends them. Made once; every session's tabs go through it. */
  const RS=need('CustomStyleReaderStudy','./reader-study.js');
  texts=PT&&typeof PT.create==='function'?PT.create({el,on,log,t,top:TOP,isMac:isMacOS,menuItem,lines:textLines,sourceOf:textSource,
   failed:(session,error)=>{log(error);sayVisibly(session,describe(error),true);},
   // The page's selection, and Zotero's popup on it, give way to this one; so does an open menu of the panel.
   opening:session=>{for(const m of session.menus)m.close();const s=selections.get(session.reader);if(s&&s.node&&s.node.isConnected)putAway(session.reader);}}):null;
  const study=RS&&typeof RS.create==='function'?RS.create({headTitle,Z,runtime,t,T,log,describe,el,button,group,menu,clean,renderMarkdown,say,copyText,toNote,structure,goToPage,jumpWithReturn,saveSoon,whenLoaded,
   aiSettings,answeredBy,byLabel,tagLabel,localLine,bridgeNotice,noAI:noAIText,untilCancelled,isCancel,newToken:()=>TR.token(),attachmentOf,itemOf,fieldOf,pageLabelOf,pageCount,
   tabstops,slideIndicator,uiState,persistUI,PAGE_BASE,openExternalURL,openInline,startSnip,cyclePages,loadFigures,setBadge,summaryInput:(structured,options)=>PC.summaryInput(structured,options),pagesWatch,openEditor,caretAtEnd,editing,showEdited,editedTip,confirmRedo,keepSelected:(...args)=>keepSelected(...args),
   // Which file the view shows: it moves on a reload (noteView), so what was read before it is not written after it.
   fileGen:session=>{try{noteView(session);}catch(error){log(error);}return session.fileGen||0;},
   // The citation card is made after the tabs; the 인용 tab asks for it when it needs it, so both share one request per reference.
   citeCard:()=>citeCard}):null;
  /* The reading tools (figure-hover.js, layout-translate.js, cite-card.js) with what this module lends them. */
  // A tool that fails to load leaves the panel as it is: the tile says it is not there, nothing else changes.
  const optional=(name,file)=>{try{return need(name,file);}catch(error){log(error);return null;}};
  const FH=optional('CustomStyleFigureHover','./figure-hover.js'),LT=optional('CustomStyleLayoutTranslate','./layout-translate.js'),SC=optional('CustomStyleCiteCard','./cite-card.js');
  const toolCtx={Z,runtime,t,T,log,describe,clean,el,icon,button,renderMarkdown,waive,toContent,contentFunction,on,off,coreOf,viewOf,viewerDoc,viewerWindow,liveViewport,sdt,sdtNow,
   copyText,openExternalURL,say,aiReady:()=>!!runtime.assist?.available?.(),noAI:noAIText,aiSettings,answeredBy,byLabel,localLine,bridgeNotice,newToken:()=>TR.token(),saveSoon,whenLoaded,
   itemOf,fieldOf,pageCount,jumpWithReturn,goToPage,cyclePages,paperTitle,isProbe:session=>!!(session&&session.probing)};
  figureHover=FH&&typeof FH.create==='function'?FH.create({...toolCtx,enabled:()=>figureHoverOn(),blocked:session=>!!(session.snip||session.resizing||session.destroyed),
   onExplain:(session,fig,which,info)=>explainFigure(session,fig,which,info),
   // The bar shows that a copy failed; the panel's status line says why.
   onCopyImage:(session,fig)=>copyFigureImage(session,fig).catch(error=>{say(session,describe(error),true);throw error;}),
   onCopyLatex:(session,fig)=>copyFigureLatex(session,fig).catch(error=>{say(session,describe(error),true);throw error;})}):null;
  layoutTr=LT&&typeof LT.create==='function'?LT.create({...toolCtx,isMac:isMacOS,layoutService,pageText:pageLook,layoutFont:()=>setting('layoutFont','match'),trProvider:session=>session.trProvider,
   // The translation's citations and figure numbers link as the original's.
   linkTargets:session=>({refs:Array.isArray(session.refs)?session.refs:[],figures:allFigItems(session)}),openLink:(session,info)=>openTranslatedLink(session,info),
   // The translation column (mode 'column'): the body it fills, 머문 쪽 자동 번역 and 그림·표 캡션 맨 위로.
   columnBody:session=>session.ui&&session.ui.tc?session.ui.tc.body:null,columnAuto:()=>tcAuto(),columnCaptions:()=>tcCaptions(),
   // The control on the translation laid out like the original goes back to the column in one press.
   openColumn:session=>openColumnView(session),
   onStatus:(session,status)=>{try{paintSwitches(session);paintLayoutButton(session);paintColumnHead(session,status);noteLayoutStatus(session,status);}catch(error){log(error);}}}):null;
  citeCard=SC&&typeof SC.create==='function'?SC.create({...toolCtx,autoReason:()=>citeAutoOn(),showInList:(session,ref)=>{if(ref&&(session.refs||[]).some(r=>r.id===ref.id))focusReferenceInRail(session,ref.id);},bounds:cardBounds,
   citingSentences:(session,ref)=>citingSentencesOf(session,ref)}):null;
  function stop(){
   if(stopped)return;stopped=true;
   cancelPrune();
   for(const cancel of [...liftCancels])try{cancel();}catch(_){}
   orderRows.clear();
   for(const session of [...sessions.values()])destroySession(session);
   sessions.clear();
  }
  return Object.freeze({sync,mountToolbar,releaseWindow,selectionPopup,recordsArrived,recordsBegun,handOver,probe,probeAll,diagnose,reserve,setGuard,pruneCache,stop,sessions:()=>[...sessions.values()],owner});
 }
 return Object.freeze({TC_WIDTH,TC_MIN,TC_SIZES,create,renderMarkdown,unmarkedButtons,pressable,shortcutOf,voicesFresh,voiceCache,VOICES_KEEP,KEY_HINTS,icon,ICONS,WIDTH,MIN_WIDTH,RAIL_WIDTH,MIN_PDF,BOTTOM_H,BOTTOM_MIN,STRIP_H,MIN_PDF_H,BUTTON_RADIUS,viewportFor,overlayBoxes,mergeBands,pointToPage,regionOnPage,regionPixels,sortIndexFor,findContentBounds,trimCanvasWhitespace});
});

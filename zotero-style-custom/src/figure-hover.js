/* Figures, tables and equations that answer to the pointer.

   Resting the pointer on a figure, a table or an equation outlines it and shows a small bar inside its bottom-right
   corner: explain it, or copy it (the picture; an equation as LaTeX). Nobody draws a box by hand: the regions are
   Zotero's own map of the PDF (paper-structure.js figures()), which the panel keeps for the session (ctx.sdtNow).

   Where things live
   - The outline is a div inside pdf.js's page element, placed in percent of the page, so it follows the zoom. pdf.js
     empties a page when it renders it again: refresh() (the panel calls it on pagerendered and textlayerrendered)
     puts a pinned outline back and looks again for the figure under a pointer that has not moved.
   - The bar sits in the view document's body, outside #viewerContainer: a press inside that container starts Zotero's
     own pointer action (a selection, an annotation). It is position:fixed, in the view's own pixels.
   - This module sends nothing and asks no AI. Explain and LaTeX call the panel back (ctx.onExplain, ctx.onCopyLatex),
     which asks the AI on that press, so those buttons say data-opens="ai"; copying the picture writes only the
     clipboard (data-safe="view"). The one thing it starts by itself is reading Zotero's local map of the paper
     (ctx.sdt), once, when the pointer first moves over a page with the bar switched on.
   - The view documents are content: every listener takes a plain boolean for capture and is kept on this module's
     own record of the view (never the session's list, so letting go of a view never takes the panel's own listeners
     on the same document with it). A view's listeners, nodes and timers go when the view goes: detach(), a reload,
     a split closed. */
(function(root){
 'use strict';
 const need=(name,file)=>root[name]||(typeof require==='function'?require(file):null);
 const PSt=need('CustomStylePaperStructure','./paper-structure.js');
 const HTML='http://www.w3.org/1999/xhtml';
 /* How long the outline outlives the pointer (so the way from the figure onto the bar never flickers), how long after
    the last scroll the figure under a resting pointer is looked for again, how long "복사됨" stays on the button, and
    how soon a second explain of the same figure is taken as the same press. */
 const HIDE_AFTER=180,SETTLE_AFTER=150,DONE_FOR=1400,EXPLAIN_GAP=800;
 // A block's rectangle hugs its ink: the outline (and the region handed to the panel) keeps a few points of air around it.
 const PAD=3;
 const MARKS=['data-safe','data-opens','data-writes'];
 const num=(v,d)=>{const n=Number(v);return Number.isFinite(n)?n:d;};

 /* ---- pure helpers --------------------------------------------------------------------------------------- */
 const LABELS={
  figure:{explain:'이 그림 설명받기',copy:'이미지 복사',busy:'복사하는 중…',bar:'그림 도구'},
  table:{explain:'이 표 설명받기',copy:'이미지 복사',busy:'복사하는 중…',bar:'표 도구'},
  equation:{explain:'이 수식 설명받기',copy:'LaTeX 복사',busy:'LaTeX 만드는 중…',bar:'수식 도구'}
 };
 // The bar's words for a kind of block, in Korean: the caller passes each through t().
 const labelsFor=kind=>Object.assign({done:'복사됨',failed:'복사하지 못했습니다'},LABELS[kind]||LABELS.figure);
 const padRect=(rect,pad=PAD)=>[Math.min(rect[0],rect[2])-pad,Math.min(rect[1],rect[3])-pad,Math.max(rect[0],rect[2])+pad,Math.max(rect[1],rect[3])+pad];
 // Fractions of the page ({fx0, fy0, fx1, fy1}) as the outline's place, in percent rounded to a thousandth.
 function boxStyle(f){
  if(!f)return null;
  const pct=v=>Math.round(v*100000)/1000;
  return {left:pct(f.fx0),top:pct(f.fy0),width:pct(f.fx1-f.fx0),height:pct(f.fy1-f.fy0)};
 }
 /* Where the bar goes: inside the bottom-right corner of the part of the outline that is on screen, `inset` from its
    edges, when that part holds it with room to spare; else just below the outline, right-aligned with it; else just
    above; always clamped inside the view. Rectangles are {left, top, right, bottom} in the view's client pixels,
    `size` is the bar's {width, height}. */
 function barPlacement(outline,size,view,{inset=8,gap=6,margin=4}={}){
  const w=Math.max(0,num(size&&size.width,0)),h=Math.max(0,num(size&&size.height,0));
  const V={left:num(view&&view.left,0),top:num(view&&view.top,0),right:num(view&&view.right,0),bottom:num(view&&view.bottom,0)};
  const O={left:num(outline.left,0),top:num(outline.top,0),right:num(outline.right,0),bottom:num(outline.bottom,0)};
  const vis={left:Math.max(O.left,V.left),top:Math.max(O.top,V.top),right:Math.min(O.right,V.right),bottom:Math.min(O.bottom,V.bottom)};
  let left,top,place;
  if(vis.right-vis.left>=w+2*inset&&vis.bottom-vis.top>=h+2*inset){left=vis.right-inset-w;top=vis.bottom-inset-h;place='inside';}
  else{
   left=Math.min(O.right,V.right)-w;
   if(O.bottom+gap+h<=V.bottom-margin){top=O.bottom+gap;place='below';}
   else if(O.top-gap-h>=V.top+margin){top=O.top-gap-h;place='above';}
   else{top=vis.bottom-inset-h;place='inside';}          // no room on either side: over what shows of the outline
  }
  const clamp=(v,lo,hi)=>hi<lo?lo:Math.min(hi,Math.max(lo,v));
  return {left:Math.round(clamp(left,V.left+margin,V.right-margin-w)),top:Math.round(clamp(top,V.top+margin,V.bottom-margin-h)),place};
 }
 /* A key pressed over a figure: E explains it, C copies it. Never with a modifier (those chords belong to Zotero and
    the system), never a key held down, never while an input method is composing, never a key something before us
    already took. A key that is not a plain character (a Korean layout gives ㄷ and ㅊ, an input method "Process")
    is read by where it sits on the keyboard, so E and C stay E and C under any input language. */
 function keyAction(event){
  if(!event||event.isComposing||event.repeat||event.defaultPrevented||event.ctrlKey||event.metaKey||event.altKey||event.shiftKey)return null;
  const key=String(event.key||''),code=/^Key([A-Z])$/.exec(String(event.code||''));
  const letter=/^[\x21-\x7e]$/.test(key)?key.toLowerCase():code?code[1].toLowerCase():'';
  return letter==='e'?'explain':letter==='c'?'copy':null;
 }
 // A key typed into a text box, a form control or a text annotation is text, not a command.
 function editable(target){
  try{
   if(!target)return false;
   if(/^(INPUT|TEXTAREA|SELECT)$/.test(String(target.nodeName||'').toUpperCase())||target.isContentEditable===true)return true;
   if(typeof target.closest==='function'&&target.closest('[contenteditable]:not([contenteditable="false"]),.textAnnotation'))return true;
  }catch(_){}
  return false;
 }

 /* The outline and the bar as the view document draws them. The view has none of the panel's colour variables, so the
    link blue and the card white are written out, with Zotero's dark scheme (:root[data-color-scheme=dark]) beside. */
 const VIEW_CSS=
  '.sc-fh-box{position:absolute;box-sizing:border-box;pointer-events:none;z-index:8;border-radius:4px;'+
   'border:1.5px dashed rgba(48,96,216,0.85);background:rgba(48,96,216,0.04)}'+
  '.sc-fh-box[data-pinned]{border:2px solid rgba(48,96,216,0.9);background:rgba(48,96,216,0.07)}'+
  '.sc-fh-bar{position:fixed;left:0;top:0;z-index:40;display:flex;align-items:center;gap:6px;margin:0;padding:0;'+
   'font:12px/1.25 -apple-system,BlinkMacSystemFont,"Segoe UI","Malgun Gothic","Apple SD Gothic Neo",sans-serif;'+
   '-moz-user-select:none;user-select:none;animation:sc-fh-in 120ms ease-out}'+
  '.sc-fh-bar[hidden],.sc-fh-btn[hidden]{display:none !important}'+
  '.sc-fh-btn{-moz-appearance:none;appearance:none;display:inline-flex;align-items:center;gap:6px;box-sizing:border-box;height:28px;'+
   'margin:0;padding:0 11px;border:0;border-radius:999px;background:#fff;color:rgba(0,0,0,0.85);font:inherit;font-weight:500;'+
   'white-space:nowrap;cursor:pointer;box-shadow:0 1px 3px rgba(0,0,0,0.13),0 1px 1px rgba(0,0,0,0.04)}'+
  '.sc-fh-btn:hover{background:#f4f4f5}'+
  '.sc-fh-btn:focus-visible{outline:2px solid rgba(48,96,216,0.7);outline-offset:1px}'+
  '.sc-fh-btn[aria-busy="true"]{cursor:progress;color:rgba(0,0,0,0.62)}'+
  '.sc-fh-explain{font-weight:600}'+
  '.sc-fh-btn svg{flex:none}'+
  '.sc-fh-key{display:inline-block;min-width:16px;box-sizing:border-box;padding:0 4px;border-radius:5px;background:rgba(0,0,0,0.06);'+
   'color:rgba(0,0,0,0.62);font:600 11px/16px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;text-align:center}'+
  ':root[data-color-scheme=dark] .sc-fh-box{border-color:rgba(122,167,255,0.9);background:rgba(122,167,255,0.07)}'+
  ':root[data-color-scheme=dark] .sc-fh-box[data-pinned]{background:rgba(122,167,255,0.12)}'+
  ':root[data-color-scheme=dark] .sc-fh-btn{background:#2f2f31;color:rgba(255,255,255,0.92);box-shadow:0 1px 3px rgba(0,0,0,0.5),0 0 0 1px rgba(255,255,255,0.08)}'+
  ':root[data-color-scheme=dark] .sc-fh-btn:hover{background:#3a3a3d}'+
  ':root[data-color-scheme=dark] .sc-fh-btn[aria-busy="true"]{color:rgba(255,255,255,0.7)}'+
  ':root[data-color-scheme=dark] .sc-fh-key{background:rgba(255,255,255,0.12);color:rgba(255,255,255,0.78)}'+
  '@media (forced-colors:active){.sc-fh-box{border-color:Highlight}.sc-fh-btn{border:1px solid ButtonText}}'+
  '@keyframes sc-fh-in{from{opacity:0;transform:translateY(2px)}to{opacity:1;transform:none}}'+
  '@media (prefers-reduced-motion:reduce){.sc-fh-bar{animation:none}}';

 function create(ctx){
  const C=ctx||{};
  const has=name=>typeof C[name]==='function';
  const t=text=>{try{return has('t')?C.t(text):text;}catch(_){return text;}};
  const log=error=>{try{if(has('log'))C.log(error);}catch(_){}};
  // What runs on every pointer frame says once that it failed, not sixty times a second.
  const warned=new Set();
  const warn=(what,error)=>{if(!warned.has(what)){warned.add(what);log(error);}};
  const waive=x=>{try{return has('waive')?C.waive(x):x;}catch(_){return x;}};
  // Timers run on this side: one made on a view's window would be dropped with the view's document (a reload).
  const later=(fn,ms)=>{
   const run=()=>{try{fn();}catch(error){log(error);}};
   try{const id=setTimeout(run,ms);return ()=>{try{clearTimeout(id);}catch(_){}};}catch(_){return ()=>{};}
  };
  // One look per frame of the view, as it paints; a view without frames gets a timer.
  const frame=(win,fn)=>{
   const run=()=>{try{fn();}catch(error){log(error);}};
   try{if(win&&typeof win.requestAnimationFrame==='function'){const id=win.requestAnimationFrame(run);return ()=>{try{win.cancelAnimationFrame(id);}catch(_){}};}}catch(_){}
   return later(run,16);
  };
  const states=new WeakMap();
  const stateOf=session=>{
   let s=states.get(session);
   if(!s){s={views:new Map(),hover:null,pin:null,off:false,attached:false,copy:null,hideTimer:null,hideAt:0,explained:'',explainedAt:0,kicked:false};states.set(session,s);}
   return s;
  };
  const alive=session=>!!session&&!session.destroyed;
  const idOf=(fig,which)=>String(fig&&fig.key||'')+'|'+which;

  /* ---- listeners: kept per view, removed with it ---- */
  function listen(rec,target,type,fn,capture){
   if(!target)return;
   if(has('on')&&has('off')){try{C.on(rec,target,type,fn,!!capture);}catch(error){log(error);}return;}
   try{target.addEventListener(type,fn,!!capture);rec.listening.push({target,type,fn,capture:!!capture});}catch(error){log(error);}
  }
  function unlisten(rec){
   if(has('on')&&has('off'))try{C.off(rec);}catch(error){log(error);}
   // Whatever is still on the record (no ctx.off, or one that left something) goes the same way.
   for(const r of (rec.listening||[]).splice(0))try{r.target.removeEventListener(r.type,r.fn,r.capture);}catch(_){}
  }

  /* ---- reading the page ---- */
  const rectOf=node=>{
   try{
    const r=node&&node.getBoundingClientRect();const w=num(r&&r.width,0),h=num(r&&r.height,0);
    return w>0&&h>0?{left:num(r.left,0),top:num(r.top,0),right:num(r.left,0)+w,bottom:num(r.top,0)+h,width:w,height:h}:null;
   }catch(_){return null;}
  };
  const pageOf=target=>{try{return target&&typeof target.closest==='function'?target.closest('.page[data-page-number]'):null;}catch(_){return null;}};
  const pageEl=(doc,page)=>{try{return doc.querySelector('.page[data-page-number="'+page+'"]');}catch(_){return null;}};
  const viewport=(session,page,which)=>{try{return has('liveViewport')?C.liveViewport(session,page,which)||null:null;}catch(error){warn('viewport',error);return null;}};
  const docOf=(session,which)=>{try{return has('viewerDoc')&&session.reader?C.viewerDoc(session.reader,which)||null:null;}catch(_){return null;}};
  // A view document Zotero has thrown away (a reload) is a dead object: touching it throws.
  const usable=rec=>{try{return !!rec.doc.documentElement;}catch(_){return false;}};
  function allowed(session){
   const st=states.get(session);
   if(!PSt||!alive(session)||!st||!st.attached||st.off||!has('onExplain'))return false;
   try{if(has('enabled')&&!C.enabled(session))return false;}catch(error){warn('enabled',error);return false;}
   try{if(has('blocked')&&C.blocked(session))return false;}catch(error){warn('blocked',error);return false;}
   return true;
  }
  function figuresOf(session){
   if(!has('sdtNow'))return null;
   let sdt=null;try{sdt=C.sdtNow(session);}catch(error){warn('sdtNow',error);}
   if(!sdt){kick(session);return null;}
   return Array.isArray(sdt.figures)&&sdt.figures.length?sdt.figures:null;
  }
  /* Zotero's map of the paper, asked for once when the pointer first moves over a page with the bar switched on. It is
     read from Zotero's own cache (Zotero builds it for every PDF its reader opens): nothing leaves the computer. */
  function kick(session){
   const st=states.get(session);
   if(!st||st.kicked||session.probing||!has('sdt'))return;
   st.kicked=true;
   try{Promise.resolve(C.sdt(session)).catch(log);}catch(error){log(error);}
  }
  /* The figure under a point of a view: the page element under the pointer, the point as fractions of that page, back
     to PDF user space through the page's live viewport (the zoom and the turn it is shown at), and the smallest block
     there. */
  function hitAt(session,rec,target,x,y){
   const list=figuresOf(session);if(!list)return null;
   const host=pageOf(target);if(!host)return null;
   const page=Number(host.getAttribute('data-page-number'));if(!Number.isInteger(page)||page<1)return null;
   const box=rectOf(host);if(!box)return null;
   const fx=(x-box.left)/box.width,fy=(y-box.top)/box.height;
   if(!(fx>=0&&fx<=1&&fy>=0&&fy<=1))return null;
   const live=viewport(session,page,rec.which);
   const at=live&&PSt.fractionToPdf(fx,fy,live);if(!at)return null;
   const fig=PSt.figureAt(list,page-1,at[0],at[1]);
   if(!fig||!Array.isArray(fig.rect))return null;
   const frac=PSt.pdfToFractions(padRect(fig.rect),live);
   return frac?{fig,page,pageEl:host,frac}:null;
  }
  // Where a block is, for the panel: the box to crop (captureRegion's hit) and the box in the reader's own document.
  function infoOf(session,h){
   const page=rectOf(h.pageEl),f=h.frac;
   const box=page?{left:page.left+f.fx0*page.width,top:page.top+f.fy0*page.height,right:page.left+f.fx1*page.width,bottom:page.top+f.fy1*page.height}:null;
   const region=page?{page:h.page,fx0:f.fx0,fy0:f.fy0,fx1:f.fx1,fy1:f.fy1,pageWidth:page.width,pageHeight:page.height,which:h.which}:null;
   const frame_=box&&frameOf(session,h.rec);
   const anchor=frame_?{left:frame_.left+box.left,top:frame_.top+box.top,right:frame_.left+box.right,bottom:frame_.top+box.bottom}:null;
   return {region,anchor,box,page:h.page,kind:h.fig.kind||'figure',label:h.fig.label||''};
  }
  // The view's iframe as the reader's document sees it: Zotero's own reference, else the frame the document sits in.
  function frameOf(session,rec){
   try{const v=waive(has('viewOf')?C.viewOf(session.reader,rec.which):null),r=v&&rectOf(v._iframe);if(r)return r;}catch(_){}
   try{const w=waive(rec.win),r=w&&rectOf(w.frameElement);if(r)return r;}catch(_){}
   return null;
  }

  /* ---- drawing ---- */
  function drawBox(rec,host,fig,frac,pinned){
   const s=boxStyle(frac);if(!s||!host)return null;
   try{
    const node=rec.doc.createElementNS(HTML,'div');
    node.setAttribute('class','sc-fh-box');node.setAttribute('data-sc-fh','box');node.setAttribute('aria-hidden','true');
    node.setAttribute('data-kind',String(fig.kind||'figure'));node.setAttribute('data-key',String(fig.key||''));
    if(pinned)node.setAttribute('data-pinned','true');
    node.style.cssText=`left:${s.left}%;top:${s.top}%;width:${s.width}%;height:${s.height}%`;
    host.appendChild(node);
    return node;
   }catch(error){log(error);return null;}
  }
  function ensureStyle(rec){
   try{
    if(rec.style&&rec.style.isConnected)return;
    const doc=rec.doc;let style=doc.querySelector('style[data-sc-fh]');
    if(!style){style=doc.createElementNS(HTML,'style');style.setAttribute('data-sc-fh','style');(doc.head||doc.documentElement).appendChild(style);}
    if(style.textContent!==VIEW_CSS)style.textContent=VIEW_CSS;
    rec.style=style;
   }catch(error){log(error);}
  }
  const icon=(doc,name)=>{try{return has('icon')?C.icon(doc,name,14)||null:null;}catch(_){return null;}};
  function barOf(rec){
   if(rec.bar&&rec.bar.isConnected)return rec.bar;
   try{
    const doc=rec.doc;
    const mk=(tag,cls,parent)=>{const n=doc.createElementNS(HTML,tag);if(cls)n.setAttribute('class',cls);if(parent)parent.appendChild(n);return n;};
    const bar=mk('div','sc-fh-bar');
    bar.setAttribute('role','toolbar');bar.setAttribute('data-sc-fh','bar');bar.setAttribute('hidden','');
    const part=(act,iconName,key)=>{
     const b=mk('button','sc-fh-btn sc-fh-'+act,bar);
     b.setAttribute('type','button');b.setAttribute('data-act',act);b.setAttribute('aria-keyshortcuts',key);
     const glyph=icon(doc,iconName);if(glyph)b.appendChild(glyph);
     return {b,text:mk('span','sc-fh-text',b)};
    };
    const explain=part('explain','bulb','E');
    const hint=mk('kbd','sc-fh-key',explain.b);hint.textContent='E';hint.setAttribute('aria-hidden','true');
    const copy=part('copy','copy','C');
    (doc.body||doc.documentElement).appendChild(bar);
    listen(rec,bar,'click',rec.onClick,false);
    try{if(rec.bar)rec.bar.remove();}catch(_){}
    rec.bar=bar;rec.parts={explain,copy};rec.barSize=null;rec.at=null;
    return bar;
   }catch(error){log(error);return null;}
  }
  // Exactly one mark per button, so a bar that turns from an equation's into a figure's never says two things.
  const setMark=(b,attr,value)=>{for(const m of MARKS)if(m!==attr)b.removeAttribute(m);b.setAttribute(attr,value);};
  // The bar's words and marks for the block under the pointer, and the state of a copy of it.
  function paint(session){
   const st=states.get(session),h=st&&st.hover;if(!h)return;
   const rec=h.rec;if(!barOf(rec))return;
   const L=labelsFor(h.fig.kind),{explain,copy}=rec.parts,latex=h.fig.kind==='equation';
   rec.bar.setAttribute('aria-label',t(L.bar)+(h.fig.label?' · '+h.fig.label:''));
   setMark(explain.b,'data-opens','ai');
   explain.text.textContent=t(L.explain);
   explain.b.setAttribute('aria-label',t(L.explain));explain.b.setAttribute('title',t(L.explain)+' (E)');
   if(latex)setMark(copy.b,'data-opens','ai');else setMark(copy.b,'data-safe','view');
   const job=st.copy&&st.copy.id===h.id?st.copy:null;
   const word=job?(job.state==='busy'?L.busy:job.state==='done'?L.done:L.failed):L.copy;
   copy.text.textContent=t(word);
   copy.b.setAttribute('aria-label',t(word));copy.b.setAttribute('title',t(L.copy)+' (C)');
   if(job&&job.state==='busy')copy.b.setAttribute('aria-busy','true');else copy.b.removeAttribute('aria-busy');
   if(has(latex?'onCopyLatex':'onCopyImage'))copy.b.removeAttribute('hidden');else copy.b.setAttribute('hidden','');
   rec.barSize=null;
  }
  // The part of the view the paper scrolls in, without its scroll bars; the window when that cannot be read.
  function boundsOf(rec){
   try{
    const c=rec.doc.getElementById('viewerContainer'),r=rectOf(c);
    if(r)return {left:r.left,top:r.top,right:r.left+(num(c.clientWidth,0)||r.width),bottom:r.top+(num(c.clientHeight,0)||r.height)};
   }catch(_){}
   let w=0,h=0;try{w=num(rec.win.innerWidth,0);h=num(rec.win.innerHeight,0);}catch(_){}
   return {left:0,top:0,right:w||1e5,bottom:h||1e5};
  }
  // The bar's size once it is laid out; a first guess when it cannot be measured (a view not painted yet).
  const sizeOf=bar=>{const r=rectOf(bar);return r?{width:r.width,height:r.height}:{width:260,height:28};};
  function place(session){
   const st=states.get(session),h=st&&st.hover;if(!h)return;
   const rec=h.rec,bar=rec.bar;if(!bar)return;
   const page=rectOf(h.pageEl);if(!page){hideNow(session);return;}
   const f=h.frac;
   const outline={left:page.left+f.fx0*page.width,top:page.top+f.fy0*page.height,right:page.left+f.fx1*page.width,bottom:page.top+f.fy1*page.height};
   if(bar.hasAttribute('hidden'))bar.removeAttribute('hidden');
   if(!rec.barSize)rec.barSize=sizeOf(bar);
   const p=barPlacement(outline,rec.barSize,boundsOf(rec));
   if(rec.at&&rec.at.left===p.left&&rec.at.top===p.top&&rec.at.place===p.place)return;
   rec.at=p;bar.style.left=p.left+'px';bar.style.top=p.top+'px';bar.setAttribute('data-place',p.place);
  }
  const pinnedOn=(st,id)=>{try{return !!(st.pin&&st.pin.id===id&&st.pin.node&&st.pin.node.isConnected);}catch(_){return false;}};
  function show(session,rec,hit){
   const st=stateOf(session);stopHide(st);
   const id=idOf(hit.fig,rec.which),h=st.hover;
   if(h&&h.id===id&&h.rec===rec){
    h.fig=hit.fig;h.pageEl=hit.pageEl;h.frac=hit.frac;
    // A render of the page took the outline with it; the pinned outline of the same block stands in for it.
    let gone=false;try{gone=!!h.box&&!h.box.isConnected;}catch(_){gone=true;}
    if(gone)h.box=null;
    if(!h.box&&!pinnedOn(st,id))h.box=drawBox(rec,hit.pageEl,hit.fig,hit.frac,false);
    place(session);
    return;
   }
   hideNow(session);
   st.hover={id,rec,which:rec.which,fig:hit.fig,page:hit.page,pageEl:hit.pageEl,frac:hit.frac,box:null};
   if(!pinnedOn(st,id))st.hover.box=drawBox(rec,hit.pageEl,hit.fig,hit.frac,false);
   paint(session);
   place(session);
  }
  function stopHide(st){const cancel=st.hideTimer;st.hideTimer=null;if(cancel)cancel();}
  function hideNow(session){
   const st=states.get(session);if(!st)return;
   stopHide(st);
   const h=st.hover;st.hover=null;if(!h)return;
   try{if(h.box)h.box.remove();}catch(_){}
   try{if(h.rec.bar)h.rec.bar.setAttribute('hidden','');}catch(_){}
  }
  function hideSoon(session){
   const st=states.get(session);if(!st||!st.hover)return;
   if(st.hideTimer&&Date.now()-st.hideAt<HIDE_AFTER*4)return;
   stopHide(st);st.hideAt=Date.now();
   st.hideTimer=later(()=>{st.hideTimer=null;hideNow(session);},HIDE_AFTER);
  }
  const onBar=(rec,target)=>{try{return !!(rec.bar&&target&&(target===rec.bar||rec.bar.contains(target)));}catch(_){return false;}};
  function track(session,rec){
   const st=states.get(session),m=rec.last;
   if(!st||st.views.get(rec.which)!==rec||!m)return;
   if(onBar(rec,m.target)){if(st.hover&&st.hover.rec===rec)stopHide(st);return;}
   // A button held down is a selection, a drag or an annotation being made: nothing shows until it is let go.
   if(m.buttons||!allowed(session)){hideNow(session);return;}
   const hit=hitAt(session,rec,m.target,m.x,m.y);
   if(hit)show(session,rec,hit);else hideSoon(session);
  }
  // The block under a pointer that has not moved, after the paper moved under it (a scroll, a render).
  function probe(session,rec){
   const m=rec.last;if(!m||!rec.doc)return;
   let target=null;try{target=typeof rec.doc.elementFromPoint==='function'?rec.doc.elementFromPoint(m.x,m.y):null;}catch(_){}
   if(!target)return;
   rec.last={x:m.x,y:m.y,target,buttons:m.buttons};
   track(session,rec);
  }

  /* ---- what the bar does ---- */
  const callBack=(name,...args)=>{try{const r=C[name](...args);if(r&&typeof r.then==='function')r.then(null,log);}catch(error){log(error);}};
  const repaint=(session,id)=>{const st=states.get(session);if(st&&st.hover&&st.hover.id===id){paint(session);place(session);}};
  function act(session,what){
   const st=states.get(session),h=st&&st.hover;if(!h||!allowed(session))return;
   const {fig,which}=h,info=infoOf(session,h);
   if(what==='explain'){
    const now=Date.now();
    if(st.explained===h.id&&now-st.explainedAt<EXPLAIN_GAP)return;            // one press, one card
    st.explained=h.id;st.explainedAt=now;
    hideNow(session);
    callBack('onExplain',session,fig,which,info);
    return;
   }
   if(what!=='copy')return;
   const name=fig.kind==='equation'?'onCopyLatex':'onCopyImage';
   if(!has(name)||st.copy&&st.copy.id===h.id&&st.copy.state==='busy')return;
   if(st.copy&&st.copy.clear)st.copy.clear();
   const job=st.copy={id:h.id,state:'busy',clear:null};
   repaint(session,job.id);
   let pending;try{pending=Promise.resolve(C[name](session,fig,which,info));}catch(error){pending=Promise.reject(error);}
   pending.then(ok=>{job.state=ok===false?'failed':'done';},error=>{log(error);job.state='failed';}).then(()=>{
    if(st.copy!==job)return;
    repaint(session,job.id);
    job.clear=later(()=>{if(st.copy===job){st.copy=null;repaint(session,job.id);}},DONE_FOR);
   });
  }

  /* E or C while a block is under the pointer. The views call this for their own keys; the panel may hand over a key
     from the reader's document too (the focus is outside the PDF there), under the same rules. true: the key was
     taken, and nothing else sees it. */
  function key(session,event){
   const st=states.get(session);if(!st||!st.hover||!event)return false;
   const what=keyAction(event);if(!what||editable(event.target))return false;
   if(!allowed(session)){hideNow(session);return false;}
   // C over a block the panel cannot copy stays an ordinary key.
   if(what==='copy'&&!has(st.hover.fig.kind==='equation'?'onCopyLatex':'onCopyImage'))return false;
   try{event.preventDefault();}catch(_){}
   try{event.stopPropagation();}catch(_){}
   act(session,what);
   return true;
  }

  /* ---- views ---- */
  function attachView(session,st,which,doc){
   let win=null;try{win=doc.defaultView||null;}catch(_){}
   const rec={which,doc,win,listening:[],fns:[],bar:null,parts:null,style:null,last:null,frame:null,frameAt:0,settle:null,at:null,barSize:null};
   st.views.set(which,rec);
   ensureStyle(rec);
   const point=event=>({x:num(event.clientX,0),y:num(event.clientY,0),target:event.target,buttons:num(event.buttons,0)});
   rec.onMove=event=>{
    try{rec.last=point(event);}catch(_){return;}
    if(rec.frame&&Date.now()-rec.frameAt<500)return;
    if(rec.frame)rec.frame();                                                // a frame that never came (a hidden view)
    rec.frameAt=Date.now();
    rec.frame=frame(rec.win,()=>{rec.frame=null;track(session,rec);});
   };
   rec.onDown=event=>{
    if(onBar(rec,event.target))return;
    // A press starts a selection, a drag or a click: the bar keeps out of the way until the pointer moves free again.
    try{rec.last=Object.assign(point(event),{buttons:num(event.buttons,0)||1});}catch(_){}
    const s=states.get(session);if(s&&s.hover)hideNow(session);
   };
   rec.onLeave=()=>{
    rec.last=null;
    if(rec.settle){rec.settle();rec.settle=null;}
    const s=states.get(session);if(s&&s.hover&&s.hover.rec===rec)hideSoon(session);
   };
   rec.onScroll=()=>{
    const s=states.get(session);if(!s)return;
    if(s.hover&&s.hover.rec===rec)hideNow(session);
    if(rec.settle)rec.settle();
    rec.settle=rec.last?later(()=>{rec.settle=null;probe(session,rec);},SETTLE_AFTER):null;
   };
   rec.onKey=event=>{key(session,event);};
   rec.onClick=event=>{
    let b=null;try{b=event.target&&typeof event.target.closest==='function'?event.target.closest('button[data-act]'):null;}catch(_){}
    if(!b)return;
    try{event.stopPropagation();}catch(_){}
    if(b.disabled||b.hasAttribute('aria-busy'))return;
    act(session,b.getAttribute('data-act'));
   };
   listen(rec,doc,'pointermove',rec.onMove,true);
   listen(rec,doc,'pointerdown',rec.onDown,true);
   listen(rec,doc,'scroll',rec.onScroll,true);
   listen(rec,doc,'keydown',rec.onKey,true);
   let top=null;try{top=doc.documentElement;}catch(_){}
   if(top){listen(rec,top,'pointerleave',rec.onLeave,false);listen(rec,top,'mouseleave',rec.onLeave,false);}
   rec.fns=[rec.onMove,rec.onDown,rec.onScroll,rec.onKey,rec.onLeave,rec.onClick];
   return rec;
  }
  function detachView(session,st,which){
   const rec=st.views.get(which);if(!rec)return;
   st.views.delete(which);
   if(st.hover&&st.hover.rec===rec)hideNow(session);
   if(st.pin&&st.pin.which===which&&st.pin.node){try{st.pin.node.remove();}catch(_){}st.pin.node=null;st.pin.pageEl=null;}
   for(const k of ['frame','settle'])if(rec[k]){try{rec[k]();}catch(_){}rec[k]=null;}
   unlisten(rec);
   try{const left=rec.doc.querySelectorAll('[data-sc-fh]');for(let i=left.length-1;i>=0;i--)try{left[i].remove();}catch(_){}}catch(_){}
   try{if(rec.bar)rec.bar.remove();}catch(_){}
   try{if(rec.style)rec.style.remove();}catch(_){}
   rec.bar=rec.parts=rec.style=rec.last=null;rec.doc=rec.win=null;rec.fns=[];
  }
  function drawPin(session){
   const st=states.get(session),pin=st&&st.pin;if(!pin||!PSt)return false;
   const rec=st.views.get(pin.which);if(!rec)return false;
   const page=num(pin.fig.page,-1)+1,host=page>0?pageEl(rec.doc,page):null;if(!host)return false;
   try{if(pin.node&&pin.node.isConnected&&pin.pageEl===host)return true;}catch(_){}
   try{if(pin.node)pin.node.remove();}catch(_){}
   pin.node=null;pin.pageEl=null;
   const live=viewport(session,page,pin.which);
   const frac=live&&PSt.pdfToFractions(padRect(pin.fig.rect),live);if(!frac)return false;
   pin.node=drawBox(rec,host,pin.fig,frac,true);pin.pageEl=pin.node?host:null;
   return !!pin.node;
  }

  /* ---- the panel's handle ---- */
  /* Listens on each view document there is: the primary one, and the second pane of a split when it is another
     document. Again with the same documents does nothing; a document that changed (a reload, a split opened or
     closed) is let go and the new one taken. */
  function attach(session){
   if(!alive(session)||!session.reader)return false;
   const st=stateOf(session);st.attached=true;
   const first=docOf(session,'primary'),second=docOf(session,'secondary');
   const want={primary:first,secondary:second&&second!==first?second:null};
   for(const which of ['primary','secondary']){
    const rec=st.views.get(which),doc=want[which];
    if(rec&&rec.doc===doc&&usable(rec)){ensureStyle(rec);continue;}
    if(rec)detachView(session,st,which);
    if(doc)attachView(session,st,which,doc);
   }
   drawPin(session);
   return st.views.size>0;
  }
  function detach(session){
   const st=states.get(session);if(!st)return;
   hideNow(session);
   for(const which of [...st.views.keys()])detachView(session,st,which);
   unmark(session);
   if(st.copy&&st.copy.clear)st.copy.clear();
   st.copy=null;st.attached=false;
  }
  /* After pdf.js rendered a page, or the paper's map arrived: the views may have changed, a page that was drawn again
     lost what was in it, and a pointer resting on a figure may now have one under it. Not while the paper is still
     scrolling: the look after the scroll settles does that. */
  function refresh(session){
   const st=states.get(session);if(!st||!st.attached)return;
   if(!alive(session)){detach(session);return;}
   attach(session);
   /* Without the map, the next move asks for it again: the panel let go of one a reload made stale, or could not yet tell
      a paper from a book. The panel keeps what it has read, so asking again costs nothing when there is nothing new. */
   try{if(!has('sdtNow')||!C.sdtNow(session))st.kicked=false;}catch(_){st.kicked=false;}
   const h=st.hover;
   if(h){
    let gone=true;try{gone=!h.pageEl.isConnected||!!h.box&&!h.box.isConnected;}catch(_){}
    if(!gone){place(session);return;}
    hideNow(session);
   }
   for(const rec of [...st.views.values()])if(rec.last&&!rec.settle&&!rec.frame)probe(session,rec);
  }
  /* The block the answer card is about stays outlined while the card is open, a little stronger than the hover. Kept
     through renders (refresh) and drawn again when its view comes back. */
  function mark(session,fig,which='primary'){
   if(!session||!fig||!Array.isArray(fig.rect))return false;
   const st=stateOf(session),w=which==='secondary'?'secondary':'primary';
   unmark(session);
   st.pin={id:idOf(fig,w),fig,which:w,node:null,pageEl:null};
   const h=st.hover;if(h&&h.id===st.pin.id&&h.box){try{h.box.remove();}catch(_){}h.box=null;}
   return drawPin(session);
  }
  function unmark(session){
   const st=states.get(session);if(!st||!st.pin)return;
   try{if(st.pin.node)st.pin.node.remove();}catch(_){}
   st.pin=null;
  }
  function current(session){
   const st=states.get(session),h=st&&st.hover;
   return h?{fig:h.fig,which:h.which,page:h.page,kind:h.fig.kind||'figure'}:null;
  }
  // The panel's switch: off hides at once and keeps everything hidden until it is on again.
  function setEnabled(session,on){
   if(!session)return false;
   const st=stateOf(session);st.off=!on;if(st.off)hideNow(session);
   return !st.off;
  }
  // Where a block is right now (the same as the callbacks get), for a card that has to follow it; null off screen.
  function locate(session,fig,which='primary'){
   const st=states.get(session),w=which==='secondary'?'secondary':'primary';
   const rec=st&&st.views.get(w);if(!PSt||!rec||!fig||!Array.isArray(fig.rect))return null;
   const page=num(fig.page,-1)+1,host=page>0?pageEl(rec.doc,page):null;
   const live=host&&viewport(session,page,w);
   const frac=live&&PSt.pdfToFractions(padRect(fig.rect),live);
   return frac?infoOf(session,{rec,which:w,fig,page,pageEl:host,frac}):null;
  }
  // The listeners this module has on the view documents now, for the self-check's count of what is left behind.
  function handlers(session){
   const st=states.get(session);if(!st)return [];
   const out=[];for(const rec of st.views.values())out.push(...rec.fns);
   return out;
  }
  return {attach,detach,refresh,hide:hideNow,mark,unmark,current,setEnabled,key,locate,handlers,VIEW_CSS};
 }

 const api={create,labelsFor,barPlacement,keyAction,editable,boxStyle,padRect,VIEW_CSS,HIDE_AFTER,PAD};
 if(typeof module==='object'&&module.exports)module.exports=api;
 root.CustomStyleFigureHover=api;
})(typeof globalThis!=='undefined'?globalThis:this);

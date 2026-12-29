/* Layout-keeping translation in Zotero's own split view.

   나란히 보기 opens the reader's vertical split (Zotero shows the same PDF in both panes; the original stays on the
   left) and covers the paragraphs of the right pane, box for box, with their translation, so figures, equations,
   tables and the reference list stay as printed. The two panes keep the same page and the same zoom. 번역만 보기
   lays the translation over the one view there is. 끄기 takes every node and listener away again, and closes the
   split only when this module opened it and the pane it made is still there.

   The paragraphs and their rectangles are Zotero 10's structured document text (paper-structure.js
   translationUnits). The translations come from a translator service of this module's own (ctx.layoutService), which
   shares the panel's cache, so a paragraph translated once is shown at once next time. Only the pages on screen are
   sent, the newest view first, at most 40 paragraphs a run, and nothing at all in a self-check session.

   Realms: the pdf.js views are content. What is read from them is waived first, pdf.js's event bus gets exported
   functions, DOM listeners take a plain boolean for capture. The listeners are kept in this module's own list
   (removed one by one on 끄기): a view document is shared with reader-assist.js and the figure hover, so taking
   everything off a target, as ctx.off does, would take theirs off too.

   번역 열 (mode 'column') draws nothing on the paper. The panel puts a column beside it (reader-assist.js
   buildColumn) and this module fills its body with the paragraphs of the page the reader is on, as running text: the
   page is sent once the reader stays on it, each sentence of the translation marks its original on the page and is
   marked by it, and the citations and figure numbers are linked as in the layout translation. */
(function(root){
 'use strict';
 const need=(name,file)=>root[name]||(typeof require==='function'?require(file):null);
 const PSt=need('CustomStylePaperStructure','./paper-structure.js');
 // A figure number of the translation is found as the panel finds one of the original (reader-figures.js).
 const FIG=(()=>{try{return need('CustomStyleReaderFigures','./reader-figures.js');}catch(_){return null;}})();
 const HTML='http://www.w3.org/1999/xhtml';
 const MODES=['off','side','only','column'];
 // A run sends at most CAP paragraphs; the pane the reader touched within DRIVE ms leads the scroll. A view being
 // waited for is looked at every POLL ms.
 const CAP=40,DRIVE=400,QUEUE=12,SETTLE=300,POLL=100,VIEW_WAIT=5000,INIT_WAIT=20000,BUSY_TRIES=20,RELOAD_TRIES=3;
 /* Translated text is set in lines of LINE. Its size is found on the page itself: the largest that fits the
    box, between MIN_FIT of the original's size and the original's size, in FIT_STEPS halvings of the range. The
    estimate (paper-structure.js fitFontSize) is only where a box starts until it is measured. */
 const LINE=1.25,MIN_FIT=0.6,FIT_STEPS=6;
 /* A box is set as the original is: its text size (read from the page, ctx.pageText), its distance from
    line to line, its lines flush on both sides or not, its first line's indent, a serif face where the original has
    one. A translation too long for that keeps the size and brings its lines closer, down to lines of LINE, the widest
    distance that fits found in LINE_STEPS halvings; only then is the size taken down as before. A page's own text
    is waited for LOOK_WAIT at most. */
 const LINE_STEPS=4,LOOK_WAIT=4000;
 /* A translation shorter than the original (Korean often is) left the foot of its box empty where the
    original's lines reached it. Its lines move apart, the widest distance that still fits, up to LOOSE times the
    original's, so the box is as full as the original's. A paragraph poured over several rectangles moves all of its
    lines alike and is poured again at each distance; one that goes on on another page keeps the original's distance,
    and so does a box the original fills with one line. */
 const LOOSE=1.45;
 // The zoom the reader had before 나란히 보기 opened its split is put back this long after the split closes.
 const RESTORE_AFTER=250;
 const NAMED_ZOOM=/^(?:page-width|page-fit|page-actual|auto)$/;
 /* 나란히 보기 links each sentence of the original to the sentence of its translation. The pointer on a
    sentence of either pane marks it and the one that says it in the other. A line of the original counts as under
    the pointer LINK_REACH of its height above and below it (the space between two lines); a mark stands MARK_GROW of
    the line's height over it, and MARK_SIDE of the page's width past its ends. */
 const LINK_REACH=0.35,MARK_GROW=0.18,MARK_SIDE=0.002;
 /* The column sends the page the reader is on COLUMN_DWELL after the last turn or scroll, so the pages only
    passed on the way are not sent. A paragraph whose translation is not back yet stands as grey lines, one for about
    SKELETON_CHARS characters of its original. */
 const COLUMN_DWELL=900,SKELETON_CHARS=55;

 /* ---- pure helpers ------------------------------------------------------------- */
 const fill=(s,v)=>String(s).replace(/\{(\d+)\}/g,(m,i)=>v[i]===undefined?m:String(v[i]));
 /* Where a scroll position is: the last page whose top is at or above it, and how far down that page it is (a page
    is 1 high; in the gap before the next page it is past 1). `pages` are [{top, height}] in the scroll container's
    own coordinates, in page order. */
 function pageAndFraction(pages,scrollTop){
  const list=Array.isArray(pages)?pages:[],y=Number(scrollTop)||0;
  if(!list.length)return {index:0,fraction:0};
  let lo=0,hi=list.length-1,index=0;
  while(lo<=hi){const mid=(lo+hi)>>1;if((Number(list[mid].top)||0)<=y+0.5){index=mid;lo=mid+1;}else hi=mid-1;}
  const p=list[index],h=Number(p.height)>0?Number(p.height):1;
  return {index,fraction:(y-(Number(p.top)||0))/h};
 }
 function scrollTopFor(pages,index,fraction){
  const list=Array.isArray(pages)?pages:[];if(!list.length)return 0;
  const p=list[Math.max(0,Math.min(list.length-1,Math.round(Number(index)||0)))];
  return Math.max(0,(Number(p.top)||0)+(Number(fraction)||0)*(Number(p.height)||0));
 }
 /* The pages a view shows: the 1-based numbers of the pages that overlap its scrolled box, and the one it shows most
    of. `pages` are [{top, left, width, height}], `view` {top, left, width, height}. */
 function visiblePages(pages,view){
  const out=[];let current=0,best=0;
  const vt=Number(view&&view.top)||0,vl=Number(view&&view.left)||0,vb=vt+(Number(view&&view.height)||0),vr=vl+(Number(view&&view.width)||0);
  (pages||[]).forEach((p,i)=>{
   const t=Number(p&&p.top)||0,l=Number(p&&p.left)||0,w=Math.min(l+(Number(p&&p.width)||0),vr)-Math.max(l,vl),h=Math.min(t+(Number(p&&p.height)||0),vb)-Math.max(t,vt);
   if(w>0&&h>0){out.push(i+1);if(w*h>best){best=w*h;current=i+1;}}
  });
  return {pages:out,current};
 }
 /* The order the pages on screen are translated in: the page the view shows most of, the others on screen nearest
    to it first, then the page after the last one on screen (where the reader goes next). */
 function orderPages(visible,current,total=Infinity){
  const list=[...new Set((visible||[]).map(Number).filter(n=>Number.isInteger(n)&&n>0))].sort((a,b)=>a-b);
  if(!list.length)return [];
  const here=list.includes(Number(current))?Number(current):list[0];
  const out=[here,...list.filter(n=>n!==here).sort((a,b)=>Math.abs(a-here)-Math.abs(b-here)||a-b)];
  const next=list[list.length-1]+1;
  if(next<=total)out.push(next);
  return out;
 }
 /* The paper colour of a page from rows of its pixels (RGBA): the most common colour, so a page the reader shows dark
    gets a dark box. null without a usable pixel. `step` reads every so many pixels of a long column. `share`: null
    too when the most common colour is less than that part of the pixels read (a column through a picture). */
 function dominantColour(samples,step=1,share=0){
  const buckets=new Map(),stride=4*Math.max(1,Math.floor(Number(step)||1));let total=0;
  for(const data of samples||[]){
   const n=Number(data&&data.length)||0;
   for(let i=0;i+3<n;i+=stride){
    if(data[i+3]<128)continue;
    total++;
    const r=data[i],g=data[i+1],b=data[i+2],key=(r>>4)<<8|(g>>4)<<4|(b>>4),have=buckets.get(key);
    if(have){have.n++;have.r+=r;have.g+=g;have.b+=b;}else buckets.set(key,{n:1,r,g,b});
   }
  }
  let best=null;for(const b of buckets.values())if(!best||b.n>best.n)best=b;
  if(!best||best.n<total*(Number(share)||0))return null;
  return [Math.round(best.r/best.n),Math.round(best.g/best.n),Math.round(best.b/best.n)];
 }
 /* Where to read the colour around a box on a canvas `width` by `height`: a one-pixel column just outside its left
    edge and one just outside its right edge, over the box's height. A tinted panel the paragraph sits in (a "Broader
    context" box) is read there, where the page's side margins would give white. Columns off the canvas are left out. */
 function edgeColumns(fr,width,height){
  const w=Math.floor(Number(width)||0),h=Math.floor(Number(height)||0);
  if(!fr||!(w>8&&h>8))return null;
  const y=Math.max(0,Math.floor(fr.fy0*h)),bottom=Math.min(h,Math.ceil(fr.fy1*h));
  if(bottom-y<2)return null;
  const pad=Math.max(2,Math.round(w*0.004));
  const xs=[Math.round(fr.fx0*w)-pad,Math.round(fr.fx1*w)+pad-1].filter(x=>x>=0&&x<w);
  return xs.length?{xs,y,height:bottom-y}:null;
 }
 /* The zoom to put back when 나란히 보기 closes the split it opened: the reader's own, as it was before. A named
    zoom (page-width, auto) is set by its name, so it fits the full width again; a number is set as that number. */
 function zoomToRestore(before){
  if(!before)return null;
  const value=String(before.value==null?'':before.value);
  if(NAMED_ZOOM.test(value))return {value};
  const scale=Number(before.scale);
  return scale>0?{scale}:null;
 }
 /* A box's colours on a paper colour: the paper itself, and whichever of a soft near-black and near-white ink reads
    better on it; on a mid grey where neither reaches 4.5:1, plain black or white. Without a colour, white paper. */
 const INKS=[['#1c1c1e',0.0117],['#f2f2f2',0.888]],HARD=[['#000',0],['#fff',1]];
 function paperInk(rgb){
  const ok=Array.isArray(rgb)&&rgb.length>=3&&rgb.slice(0,3).every(v=>Number.isFinite(Number(v)));
  const c=ok?rgb.slice(0,3).map(v=>Math.max(0,Math.min(255,Math.round(Number(v))))):[255,255,255];
  const lin=v=>{v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4);};
  const L=0.2126*lin(c[0])+0.7152*lin(c[1])+0.0722*lin(c[2]);
  const best=list=>list.map(([ink,l])=>({ink,l,ratio:(Math.max(L,l)+0.05)/(Math.min(L,l)+0.05)})).sort((a,b)=>b.ratio-a.ratio)[0];
  let ink=best(INKS);if(ink.ratio<4.5)ink=best(HARD);
  return {background:'rgb('+c.join(', ')+')',color:ink.ink,dark:ink.l>0.5,ratio:Math.round(ink.ratio*100)/100};
 }
 /* The colour the original's text is printed in, where it is not a black or a grey: from rows of pixels across its
    first line (RGBA) and the paper colour under it. The quarter of the pixels furthest from the paper are the
    letters' own (the others are their soft edges); their mean is the colour, and a mean without much colour in it
    (black letters, whose edges a screen tints red on one side and blue on the other) gives null: the box's own ink
    is used then. `step` reads every so many pixels of a row. */
 const INK_FAR=90,INK_MIN=6,INK_CHROMA=48,INK_ROW=160,INK_AT=[0.42,0.56,0.7];
 function textColour(samples,paper,step=1){
  const p=Array.isArray(paper)&&paper.length>=3?paper:[255,255,255],stride=4*Math.max(1,Math.floor(Number(step)||1)),far=[];
  for(const data of samples||[]){
   const n=Number(data&&data.length)||0;
   for(let i=0;i+3<n;i+=stride){
    if(data[i+3]<128)continue;
    const r=data[i],g=data[i+1],b=data[i+2],d=Math.abs(r-p[0])+Math.abs(g-p[1])+Math.abs(b-p[2]);
    if(d>=INK_FAR)far.push([d,r,g,b]);
   }
  }
  if(far.length<INK_MIN)return null;
  far.sort((a,b)=>b[0]-a[0]);
  const core=far.slice(0,Math.max(INK_MIN,Math.ceil(far.length/4)));
  const rgb=[1,2,3].map(k=>Math.round(core.reduce((a,c)=>a+c[k],0)/core.length));
  return Math.max(...rgb)-Math.min(...rgb)>=INK_CHROMA?rgb:null;
 }
 /* That colour as the ink of a box on `paper`: itself where it reads at 4.5:1 there, else moved towards black (on
    a light paper) or white (on a dark one) until it does. */
 const luminance=c=>{const lin=v=>{v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4);};return 0.2126*lin(c[0])+0.7152*lin(c[1])+0.0722*lin(c[2]);};
 function textInk(rgb,paper){
  const ok=c=>Array.isArray(c)&&c.length>=3&&c.slice(0,3).every(v=>Number.isFinite(Number(v)));
  if(!ok(rgb))return '';
  const p=ok(paper)?paper.slice(0,3).map(Number):[255,255,255],Lp=luminance(p),to=Lp>0.18?0:255;
  let c=rgb.slice(0,3).map(v=>Math.max(0,Math.min(255,Math.round(Number(v)))));
  for(let i=0;i<24;i++){
   const L=luminance(c);
   if((Math.max(L,Lp)+0.05)/(Math.min(L,Lp)+0.05)>=4.5)break;
   c=c.map(v=>Math.round(v+(to-v)*0.12));
  }
  return 'rgb('+c.join(', ')+')';
 }
 /* Where to read the colour of a line of text on a canvas `width` by `height`: three rows across it, through the
    middle of its letters. `fr` is the line's box on the page. {x, width, ys, step}; null for a box too small. */
 function lineRows(fr,width,height){
  const w=Math.floor(Number(width)||0),h=Math.floor(Number(height)||0);
  if(!fr||!(w>8&&h>8))return null;
  const x=Math.max(0,Math.floor(fr.fx0*w)),span=Math.min(w,Math.ceil(fr.fx1*w))-x,top=fr.fy0*h,tall=(fr.fy1-fr.fy0)*h;
  if(span<4||tall<3)return null;
  const ys=[...new Set(INK_AT.map(k=>Math.round(top+tall*k)).filter(y=>y>=0&&y<h))];
  return ys.length?{x,width:span,ys,step:Math.max(1,Math.ceil(span/INK_ROW))}:null;
 }
 /* A box in percent of its page; the font in PDF units times pdf.js's own zoom variable, so it follows the zoom
    with the page until the next render redraws it. --total-scale-factor also carries a page's user unit. */
 const pct=v=>Math.round(v*100000)/1000+'%';
 const fontCalc=size=>'calc(var(--total-scale-factor, var(--scale-factor, 1)) * '+Math.round(size*100)/100+'px)';
 function boxCss(fr,size,colours,set){
  if(!fr)return '';
  let css='left:'+pct(fr.fx0)+';top:'+pct(fr.fy0)+';width:'+pct(Math.max(0,fr.fx1-fr.fx0))+';height:'+pct(Math.max(0,fr.fy1-fr.fy0))+';';
  if(size>0)css+='font-size:'+fontCalc(size)+';';
  // The paper colour spreads a hair past the box, over the edges of the glyphs the block rectangle leaves out.
  if(colours)css+='background:'+colours.background+';color:'+colours.color+';box-shadow:0 0 0 calc(var(--scale-factor, 1) * 1.5px) '+colours.background+';';
  /* How the original sets the text (`set`): line, the distance from line to line in PDF units; align; fill, a
     rectangle a poured paragraph fills to its last line; indent of the first line (negative: the others hang);
     family 'serif'; bold; italic; room, how wide a one-line box may grow, as a share of the page's width, and
     centred, a line that stands in the middle of its column. */
  if(set){
   if(set.line>0)css+='line-height:'+fontCalc(set.line)+';';
   if(set.align==='justify')css+='text-align:justify;'+(set.fill?'text-align-last:justify;':'');
   else if(set.align==='center')css+='text-align:center;';
   if(set.indent>0)css+='text-indent:'+fontCalc(set.indent)+';';
   else if(set.indent<0)css+='padding-left:'+fontCalc(-set.indent)+';text-indent:'+fontCalc(set.indent)+';';
   if(set.family==='serif')css+='font-family:'+SERIF+';';
   if(set.bold)css+='font-weight:700;';
   if(set.italic)css+='font-style:italic;';
   if(set.room>Math.max(0,fr.fx1-fr.fx0)+1e-6){
    css+='width:auto;min-width:'+pct(Math.max(0,fr.fx1-fr.fx0))+';max-width:'+pct(set.room)+';';
    if(set.centred)css+='left:'+pct((fr.fx0+fr.fx1)/2)+';transform:translateX(-50%);justify-content:center;';
   }
  }
  return css;
 }
 /* Where the text of `box` (one text node) leaves the box at its foot: the character its first line below the box
    starts with (a word's first; inside a word only where one too long for a line is broken), or the text's length
    when all of it is inside. One layout, then the places of single characters asked of it. */
 function breakAt(box){
  const node=box.firstChild,text=node&&node.nodeType===3?String(node.data||''):'';
  if(!text)return 0;
  const range=box.ownerDocument.createRange(),foot=box.getBoundingClientRect().bottom;
  const below=at=>{range.setStart(node,at);range.setEnd(node,at+1);const r=range.getBoundingClientRect();return (r.top+r.bottom)/2>foot;};
  let tail=text.length-1;while(tail>0&&text[tail]===' ')tail--;
  if(!below(tail))return text.length;
  const words=[];for(let i=0;i<text.length;i++)if(text[i]!==' '&&(i===0||text[i-1]===' '))words.push(i);
  let lo=0,hi=words.length-1,first=words.length;
  while(lo<=hi){const mid=(lo+hi)>>1;if(below(words[mid])){first=mid;hi=mid-1;}else lo=mid+1;}
  if(first===0)return 0;
  // The word before the first one below: broken inside when its own end is below too.
  const from=words[first-1],to=first<words.length?words[first]:text.length;
  let end=to-1;while(end>from&&text[end]===' ')end--;
  if(!below(end))return to;
  let cut=end;lo=from;hi=end;
  while(lo<=hi){const mid=(lo+hi)>>1;if(below(mid)){cut=mid;hi=mid-1;}else lo=mid+1;}
  return cut;
 }
 /* A paragraph poured over its rectangles on the page itself: each rectangle but the last takes the text from where
    the one before ended up to what its lines hold (`measure`, breakAt), and the next begins there. `boxes` are the
    layer's boxes of poured paragraphs (data-unit, data-flow "index/count", data-from). mem.flow keeps where each
    rectangle begins. Returns the units whose places moved: their boxes on other pages hold other text now. A box
    that cannot be measured keeps the text it was drawn with. */
 function pour(boxes,mem,textOf,measure){
  const groups=new Map(),moved=[];
  for(const b of boxes){
   const at=/^(\d+)\/(\d+)$/.exec(b.getAttribute('data-flow')||'');if(!at)continue;
   const unit=b.getAttribute('data-unit')||'';
   if(!groups.has(unit))groups.set(unit,[]);
   groups.get(unit).push({b,i:Number(at[1]),n:Number(at[2])});
  }
  for(const [unit,list] of groups){
   let text='';try{text=String(typeof textOf==='function'&&textOf(unit)||'').trim();}catch(_){}
   if(!text)continue;
   list.sort((a,b)=>a.i-b.i);
   const starts=(mem.flow.get(unit)||[]).slice();let changed=false;
   for(const it of list){
    let from=it.i===0?0:(Number.isFinite(starts[it.i])?starts[it.i]:Number(it.b.getAttribute('data-from'))||0);
    from=Math.max(0,Math.min(text.length,from));while(from<text.length&&text[from]===' ')from++;
    const rest=text.slice(from);
    if(it.i>=it.n-1){it.b.textContent=rest.trim();continue;}        // the last takes the rest
    const drawn=it.b.textContent;
    let cut=null;
    try{it.b.textContent=rest;const got=Number(measure(it.b));if(Number.isFinite(got))cut=Math.max(0,Math.min(rest.length,Math.round(got)));}catch(_){cut=null;}
    if(cut===null){it.b.textContent=drawn;break;}
    it.b.textContent=rest.slice(0,cut).trim();
    // Filled to its last line with more to come: that line stands flush like the others.
    try{if(it.b.getAttribute('data-align')==='justify'){if(cut<rest.length)it.b.style.setProperty('text-align-last','justify');else it.b.style.removeProperty('text-align-last');}}catch(_){}
    if(starts[it.i+1]!==from+cut){starts[it.i+1]=from+cut;changed=true;}
   }
   if(changed){starts[0]=0;mem.flow.set(unit,starts);moved.push(unit);}
  }
  return moved;
 }
 /* The boxes of one page's layer, set on the page itself. First the poured paragraphs take their text (pour). Then
    each box's size and line distance: the original's own where the translation fits them; else the original's size
    with the lines closer, the widest distance that fits, down to lines of LINE; else lines of LINE and the largest
    share of the original's size that fits, from MIN_FIT up. A box without the original's line distance (data-pitch)
    has lines of LINE and only its size is found. Every box of the layer is set, then every box read, so a page costs
    one layout a step whatever its number of boxes. `mem` keeps what was found: fit (the share of the size), pitch
    (the line distance in PDF units), flow, and fitted, the boxes that are not measured again. A box not laid out
    yet (0 high) is measured next time. A translation that overflows even the smallest size is clipped there.
    Returns what pour returns. */
 function fitLayer(layer,mem,{textOf=null,measure=null}={}){
  let todo=[];
  try{todo=Array.from(layer.querySelectorAll('.sc-lt-box[data-key]')).filter(b=>!mem.fitted.has(b.getAttribute('data-key')));}catch(_){return [];}
  todo=todo.filter(b=>{try{return Number(b.clientHeight)>0;}catch(_){return false;}});
  if(!todo.length)return [];
  let moved=[];const gauge=typeof measure==='function'?measure:breakAt;
  try{moved=pour(todo,mem,textOf,gauge);}catch(_){moved=[];}
  const items=[];
  for(const b of todo){
   const key=b.getAttribute('data-key'),max=Number(b.getAttribute('data-max'))||Number(b.getAttribute('data-size'))||0;
   if(!(max>0)){mem.fitted.add(key);continue;}
   const line=Number(b.getAttribute('data-pitch'))||0;
   items.push({b,key,max,line,tight:line>0?Math.min(line,max*LINE):0,f:1,l:line,lo:MIN_FIT,hi:1,best:0,mid:1});
  }
  if(!items.length)return moved;
  const set=(it,f,l)=>{try{it.b.style.setProperty('font-size',fontCalc(it.max*f));if(it.line>0)it.b.style.setProperty('line-height',fontCalc(l));}catch(_){}};
  const over=it=>{
   let ch=0,sh=0,cw=0,sw=0;
   try{ch=Number(it.b.clientHeight)||0;sh=Number(it.b.scrollHeight)||0;cw=Number(it.b.clientWidth)||0;sw=Number(it.b.scrollWidth)||0;}catch(_){}
   return sh>ch+1||sw>cw+1;
  };
  for(const it of items)set(it,1,it.line);
  const open=items.filter(over);
  // The original's size with its lines as close as LINE: where that fits, the size stays and the distance is found.
  const closer=open.filter(it=>it.line>it.tight+0.01);
  for(const it of closer)set(it,1,it.tight);
  const lines=closer.filter(it=>!over(it)),shrink=open.filter(it=>!lines.includes(it));
  for(const it of lines){it.lo=it.tight;it.hi=it.line;it.l=it.tight;}
  for(let step=0;step<Math.max(FIT_STEPS,LINE_STEPS);step++){
   const a=step<LINE_STEPS?lines:[],b=step<FIT_STEPS?shrink:[];
   if(!a.length&&!b.length)break;
   for(const it of a){it.mid=(it.lo+it.hi)/2;set(it,1,it.mid);}
   for(const it of b){it.mid=(it.lo+it.hi)/2;set(it,it.mid,it.tight*it.mid);}
   for(const it of a){if(over(it))it.hi=it.mid;else{it.lo=it.mid;it.l=it.mid;}}
   for(const it of b){if(over(it))it.hi=it.mid;else{it.lo=it.mid;it.best=it.mid;}}
  }
  for(const it of shrink){it.f=Math.round((it.best||MIN_FIT)*10000)/10000;it.l=it.tight*it.f;}
  try{loosen(items.filter(it=>it.line>0&&!open.includes(it)&&it.b.getAttribute('data-line')!=='one'),set,over,mem,textOf,gauge,moved);}catch(_){}
  for(const it of items){
   mem.fit.set(it.key,it.f);mem.fitted.add(it.key);
   if(it.line>0)mem.pitch.set(it.key,Math.round(it.l*100)/100);
   set(it,it.f,it.l);
  }
  return moved;
 }
 /* The lines of the boxes that fit as the original (`roomy`, fitLayer's items) moved apart: each box, or each
    paragraph poured over rectangles all on this page, the widest share of the original's distance from 1 to LOOSE
    that fits, in LINE_STEPS halvings. Sets it.l; the units poured again are added to `moved`. */
 function loosen(roomy,set,over,mem,textOf,gauge,moved){
  if(!roomy.length)return;
  const flows=new Map(),parts=[];
  for(const it of roomy){
   const at=/^(\d+)\/(\d+)$/.exec(it.b.getAttribute('data-flow')||'');
   if(!at||Number(at[2])<2){parts.push({list:[it]});continue;}
   const unit=it.b.getAttribute('data-unit')||'';
   if(!flows.has(unit))flows.set(unit,{unit,n:Number(at[2]),list:[]});
   flows.get(unit).list.push(Object.assign(it,{at:Number(at[1])}));
  }
  // A poured paragraph is moved only when every rectangle of it is here, holds text and fits as the original.
  for(const g of flows.values())if(g.list.length===g.n){g.list.sort((a,b)=>a.at-b.at);g.pour=true;parts.push(g);}
  const apply=(g,k)=>{
   g.set=k;for(const it of g.list)set(it,1,it.line*k);
   if(!g.pour)return;
   try{for(const unit of pour(g.list.map(it=>it.b),mem,textOf,gauge))if(!moved.includes(unit))moved.push(unit);}catch(_){}
  };
  const fits=g=>!g.list.some(over);
  // Singles are set together and read together; a poured paragraph is poured (and read) on its own.
  const step=(list,pick)=>{for(const g of list)apply(g,pick(g));for(const g of list)g.ok=fits(g);};
  for(const g of parts){g.lo=1;g.hi=LOOSE;g.k=1;}
  step(parts,g=>g.hi);
  // The widest fits most of the time: nothing to search then (and a poured paragraph is not poured a third time).
  let open=[];for(const g of parts){if(g.ok)g.k=g.hi;else open.push(g);}
  for(let n=0;n<LINE_STEPS&&open.length;n++){
   step(open,g=>(g.mid=(g.lo+g.hi)/2));
   for(const g of open){if(g.ok){g.lo=g.mid;g.k=g.mid;}else g.hi=g.mid;}
  }
  for(const g of parts){
   if(g.pour&&g.set!==g.k){apply(g,g.k);if(g.k>1&&!fits(g)){g.k=1;apply(g,1);}}
   for(const it of g.list)it.l=it.line*g.k;
  }
 }
 /* A cancel token shaped like paper-translate.js's, for a ctx without newToken. */
 function token(){
  const fns=new Set(),tk={cancelled:false,
   onCancel(fn){if(tk.cancelled){try{fn();}catch(_){}return ()=>{};}fns.add(fn);return ()=>fns.delete(fn);},
   cancel(){if(tk.cancelled)return;tk.cancelled=true;for(const fn of [...fns])try{fn();}catch(_){}fns.clear();}};
  return tk;
 }

 /* What goes into a view document: the layer on each page (under the reader's own highlight and links, over the
    canvas and the text layer, never in the way of a click) and the floating control. A view document carries
    :root[data-color-scheme=dark] in Zotero's dark mode. */
 const FONT='"Pretendard","Malgun Gothic","Apple SD Gothic Neo","Noto Sans KR",system-ui,sans-serif';
 // Where the original is set in a serif face: a myeongjo with its own Latin letters, else a Latin serif over Batang.
 const SERIF='"Noto Serif KR","Source Han Serif KR","Noto Serif CJK KR","AppleMyungjo","Times New Roman","Batang",serif';
 /* The marks of a sentence and its translation, a soft grey over the words (the reader's own selection is
    blue). On the original's pages they stand in a layer of their own; on the translation's, in its layer over the
    boxes. The original pane gets only these rules (style[data-sc-lt-link]). */
 const LINK_CSS=
  '.sc-lt-links{position:absolute;inset:0;pointer-events:none;z-index:4;overflow:hidden}'+
  '.sc-lt-mark{position:absolute;box-sizing:border-box;margin:0;padding:0;border-radius:3px;background:rgba(60,60,67,.14);pointer-events:none}'+
  ':root[data-color-scheme=dark] .sc-lt-mark{background:rgba(235,235,245,.2)}';
 const VIEW_CSS=
  '.sc-lt-layer{position:absolute;inset:0;pointer-events:none;z-index:5;overflow:hidden}'+
  '.sc-lt-box{position:absolute;box-sizing:border-box;margin:0;padding:0 .06em;overflow:hidden;line-height:'+LINE+';white-space:normal;'+
  'word-break:keep-all;overflow-wrap:anywhere;text-align:start;text-indent:0;letter-spacing:0;font-family:'+FONT+';font-weight:400;font-style:normal;'+
  '-moz-user-select:none;user-select:none}'+
  '.sc-lt-box[data-type=heading]{font-weight:600}'+
  // The paper colour over what the original's letters show outside a box (descenders, accents), under every box.
  '.sc-lt-cover{position:absolute;box-sizing:border-box;margin:0;padding:0}'+
  // A box the original fills with one line keeps its translation on one line, in the middle of its height.
  '.sc-lt-box[data-line=one]{display:flex;align-items:center;white-space:nowrap;line-height:1.15;overflow-wrap:normal}'+
  // Waiting for its translation: a soft grey sweep over the original, which stays readable under it.
  '.sc-lt-box[data-pending]{border-radius:2px;background:linear-gradient(100deg,rgba(128,128,128,.06) 30%,rgba(128,128,128,.2) 50%,rgba(128,128,128,.06) 70%);'+
  'background-size:250% 100%;animation:sc-lt-sweep 1.6s linear infinite}'+
  '@keyframes sc-lt-sweep{from{background-position:100% 0}to{background-position:0 0}}'+
  '@media (prefers-reduced-motion:reduce){.sc-lt-box[data-pending]{animation:none;background:rgba(128,128,128,.13)}}'+
  // The reader's figure and citation links mark words of the original; on a translated page they would mark nothing.
  '.page:has(> .sc-lt-layer[data-shown]) > :is([data-sc-ra-fig],[data-sc-ra-ref]){visibility:hidden}'+
  /* The reader draws a selection, highlights, underlines and drawings in .annotationOverlay (z-index 1) and
     its text notes in .customAnnotationLayer (3), under this layer: on a translated page a drag selected nothing that
     could be seen and a highlight was gone. They are drawn over the translation, as over the original. */
  '.page:has(> .sc-lt-layer[data-shown]) > .annotationOverlay > *{z-index:6}'+
  '.page:has(> .sc-lt-layer[data-shown]) > .customAnnotationLayer{z-index:7}'+
  /* Zotero tints the original's citations (#76c6ff) and the one under the pointer (#46b1ff) in that overlay: on a
     translated page the tint stands on other words. The translation's own citations are linked instead. */
  '.page:has(> .sc-lt-layer[data-shown]) > .annotationOverlay > .overlayRect:is([style*="118, 198, 255"],[style*="76c6ff" i],[style*="70, 177, 255"],[style*="46b1ff" i]){visibility:hidden}'+
  /* The translation's citations and figure numbers link as the original's do (reader-assist.js
     VIEWER_LINK_CSS): a citation underlined with dots, a figure with a line. A citation the original sets as a
     superscript stands raised and smaller, and its line keeps its height. */
  '.sc-lt-ref{pointer-events:auto;cursor:pointer;border-radius:2px;text-decoration-line:underline;text-decoration-style:dotted;text-decoration-thickness:1px;'+
  'text-underline-offset:.16em;text-decoration-color:rgba(48,96,216,.62);background:rgba(48,96,216,.03);transition:background-color 120ms ease,text-decoration-color 120ms ease}'+
  '.sc-lt-ref[data-kind=fig]{text-decoration-style:solid;text-decoration-color:rgba(48,96,216,.58);background:rgba(48,96,216,.045)}'+
  '.sc-lt-ref:hover{background:rgba(48,96,216,.15);text-decoration-style:solid;text-decoration-color:rgba(48,96,216,.95)}'+
  '.sc-lt-ref[data-raised]{position:relative;top:-.5em;font-size:.7em;line-height:0;text-underline-offset:.1em}'+
  '.sc-lt-box[data-ink=dark] .sc-lt-ref{text-decoration-color:rgba(122,167,255,.68);background:rgba(122,167,255,.06)}'+
  '.sc-lt-box[data-ink=dark] .sc-lt-ref:hover{background:rgba(122,167,255,.22);text-decoration-color:rgba(155,190,255,.95)}'+
  /* One row, what is happening and two buttons: 크게 보기 / 나란히 보기 (the one the reader is not in) and
     닫기. A segmented 나란히 | 번역만 with 원본으로 under it read as three choices of one kind. */
  '.sc-lt-ctl{position:fixed;top:10px;right:18px;z-index:40;display:flex;align-items:center;gap:2px;box-sizing:border-box;max-width:calc(100vw - 36px);'+
  'padding:4px 4px 4px 12px;border-radius:999px;background:#fff;color:rgba(0,0,0,.85);box-shadow:0 1px 3px rgba(0,0,0,.13),0 1px 1px rgba(0,0,0,.04);'+
  'font:12px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI","Malgun Gothic","Apple SD Gothic Neo",sans-serif;-moz-user-select:none;user-select:none}'+
  '.sc-lt-ctl *{box-sizing:border-box}.sc-lt-ctl[hidden],.sc-lt-ctl [hidden]{display:none !important}'+
  '.sc-lt-name{font-weight:600;white-space:nowrap;margin-right:6px}'+
  '.sc-lt-status{flex:1 1 auto;min-width:0;max-width:260px;margin-right:4px;color:rgba(0,0,0,.66);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'+
  '.sc-lt-status:empty{display:none}'+
  '.sc-lt-ctl[data-error=true]{border-radius:16px;align-items:flex-start}'+
  '.sc-lt-status[data-error=true]{color:#b3261e;white-space:normal;padding-block:5px}'+
  '.sc-lt-ctl[data-error=true] .sc-lt-name{padding-block:5px}'+
  '.sc-lt-ctl button{display:inline-flex;align-items:center;justify-content:center;flex:none;width:28px;height:28px;margin:0;padding:0;min-width:0;border:0;'+
  'border-radius:999px;background:none;color:rgba(0,0,0,.62);font:inherit;cursor:pointer;-moz-appearance:none;appearance:none;transition:background-color 160ms ease,color 120ms ease}'+
  '.sc-lt-ctl button:hover{background:rgba(0,0,0,.06);color:rgba(0,0,0,.88)}'+
  '.sc-lt-ctl button:focus-visible{outline:2px solid #3d67c9;outline-offset:1px}'+
  '.sc-lt-ctl svg{display:block;width:16px;height:16px;pointer-events:none}'+
  ':root[data-color-scheme=dark] .sc-lt-ctl{background:#2c2c2e;color:rgba(255,255,255,.9);box-shadow:0 1px 3px rgba(0,0,0,.5),0 1px 1px rgba(0,0,0,.3)}'+
  ':root[data-color-scheme=dark] .sc-lt-ctl button{color:rgba(255,255,255,.7)}'+
  ':root[data-color-scheme=dark] .sc-lt-ctl button:hover{background:rgba(255,255,255,.1);color:#fff}'+
  ':root[data-color-scheme=dark] .sc-lt-status{color:rgba(255,255,255,.72)}:root[data-color-scheme=dark] .sc-lt-status[data-error=true]{color:#ff8a80}'+LINK_CSS;
 // Everything this module puts into a view document, for a diagnosis that counts what is left behind.
 const SELECTOR='.sc-lt-layer,.sc-lt-ctl,.sc-lt-links,style[data-sc-lt],style[data-sc-lt-link]';
 function make(doc,tag,cls,parent){const n=doc.createElementNS(HTML,tag);if(cls)n.setAttribute('class',cls);if(parent)parent.appendChild(n);return n;}

 function create(ctx){
  ctx=ctx||{};
  const t=s=>{try{return typeof ctx.t==='function'?ctx.t(s):s;}catch(_){return s;}};
  const T=(s,...v)=>{try{return typeof ctx.T==='function'?ctx.T(s,...v):fill(s,v);}catch(_){return fill(s,v);}};
  const log=e=>{try{if(typeof ctx.log==='function')ctx.log(e);}catch(_){}};
  const describe=e=>{try{return typeof ctx.describe==='function'?String(ctx.describe(e)||''):String(e&&e.message||'');}catch(_){return String(e&&e.message||'');}};
  const W=x=>{try{return typeof ctx.waive==='function'?ctx.waive(x):x;}catch(_){return x;}};
  const exported=(fn,win)=>{try{return typeof ctx.contentFunction==='function'?ctx.contentFunction(fn,win):fn;}catch(_){return fn;}};
  // A check that cannot be answered counts as a self-check: nothing is sent then.
  const probe=session=>{try{return typeof ctx.isProbe==='function'?!!ctx.isProbe(session):!!(session&&(session.noSave||session.probing));}catch(_){return true;}};
  const serviceOf=session=>{try{return typeof ctx.layoutService==='function'?ctx.layoutService(session)||null:null;}catch(e){log(e);return null;}};
  // The language the service translates into now ('KO', 'EN-US' ...); '' when it cannot say.
  // What makes other texts of the same translator: the language, and whether the AI keeps the technical terms in English.
  const wantsOf=session=>{let terms=false;try{const s=serviceOf(session);terms=!!(s&&typeof s.keepsTerms==='function'&&s.keepsTerms());}catch(_){}return targetCode(session)+(terms?'|terms':'');};
  const targetCode=session=>{try{const s=serviceOf(session),c=s&&typeof s.target==='function'?s.target():null;return c&&c.code?String(c.code):'';}catch(_){return '';}};
  const core=session=>{try{return W(ctx.coreOf(session.reader))||null;}catch(_){return null;}};
  const viewOf=(session,which)=>{try{return ctx.viewOf(session.reader,which)||null;}catch(_){return null;}};
  // One view however it was reached: compared through the waiver, which is the same object for the same view each time.
  const same=(a,b)=>a===b||(!!a&&!!b&&W(a)===W(b));
  // Whether `view` is still the reader's view in that pane; true when the core cannot say.
  const inPane=(session,which,view)=>{const ir=core(session);if(!ir)return true;try{return same(ir[which==='secondary'?'_secondaryView':'_primaryView']||null,view);}catch(_){return true;}};
  const docOf=(session,which)=>{try{return ctx.viewerDoc(session.reader,which)||null;}catch(_){return null;}};
  const winOf=(session,which)=>{try{return ctx.viewerWindow(session.reader,which)||null;}catch(_){return null;}};
  const newToken=()=>{try{const tk=typeof ctx.newToken==='function'?ctx.newToken():null;if(tk&&typeof tk.cancel==='function'&&typeof tk.onCancel==='function')return tk;}catch(_){}return token();};
  const states=new WeakMap();
  const fresh=()=>({mode:'off',gen:0,openedSplit:false,ownView:null,ownPrimary:null,again:0,attaching:false,stopped:false,halted:false,error:'',errorCode:'',byPress:false,notice:'',idle:'',lang:'',code:'',
   units:[],byPage:new Map(),pagesOf:new Map(),texts:new Map(),failed:new Set(),boxes:new Map(),fit:new Map(),fitted:new Set(),pitch:new Map(),flow:new Map(),fitW:new Map(),looks:new Map(),looking:new Set(),faces:new Map(),
   paper:new WeakMap(),edges:new WeakMap(),inks:new WeakMap(),before:null,structure:null,unitBy:new Map(),link:null,marks:new Map(),cites:new Map(),figs:new Map(),press:null,pressed:null,
   queue:[],run:null,recs:{},target:null,ctl:null,col:null,all:false,allFrom:0,timers:new Set(),waits:new Set(),settle:null,syncFrom:null,syncing:null,zoomGuard:false,busyTries:0});
  const stateOf=session=>{let st=states.get(session);if(!st){st=fresh();states.set(session,st);}return st;};
  const stale=(session,st,gen)=>!!session.destroyed||st.gen!==gen;

  /* ---- timers, waits and listeners, all taken back by leave() ---------------------------- */
  const hostWin=session=>{try{const w=session.doc&&session.doc.defaultView;if(w&&typeof w.setTimeout==='function')return w;}catch(_){}return null;};
  function later(session,st,fn,ms){
   const h={win:hostWin(session),id:null};
   const run=()=>{st.timers.delete(h);try{fn();}catch(e){log(e);}};
   try{h.id=h.win?h.win.setTimeout(run,ms):setTimeout(run,ms);}catch(_){h.win=null;h.id=setTimeout(run,ms);}
   st.timers.add(h);return h;
  }
  // A view window's next animation frame (a short timer where there is none).
  function frame(st,win,fn){
   const h={win:null,id:null,raf:false};
   const run=()=>{st.timers.delete(h);try{fn();}catch(e){log(e);}};
   try{if(win&&typeof win.requestAnimationFrame==='function'){h.win=win;h.raf=true;h.id=win.requestAnimationFrame(run);}else h.id=setTimeout(run,16);}
   catch(_){h.win=null;h.raf=false;h.id=setTimeout(run,16);}
   st.timers.add(h);return h;
  }
  function cancelTimer(st,h){
   if(!h)return;st.timers.delete(h);
   try{if(h.raf)h.win.cancelAnimationFrame(h.id);else if(h.win)h.win.clearTimeout(h.id);else clearTimeout(h.id);}catch(_){}
  }
  /* A content promise awaited for at most `ms` (a password prompt, a view that never loads); false when it failed, timed
     out or the mode changed meanwhile. Awaited, never .then()-ed: a chrome callback handed to content cannot be called.
     `gone`, asked every POLL ms, ends it at once: Zotero never settles the promises of a view it has closed. */
  function within(session,st,promise,ms,gone){
   if(!promise)return Promise.resolve(true);
   return new Promise(resolve=>{
    let done=false,h=null,poll=null;
    const end=ok=>{if(done)return;done=true;st.waits.delete(end);cancelTimer(st,h);cancelTimer(st,poll);resolve(ok);};
    const look=()=>{poll=null;if(done)return;let left=false;try{left=!!gone();}catch(_){}if(left)end(false);else poll=later(session,st,look,POLL);};
    st.waits.add(end);h=later(session,st,()=>end(false),ms);
    if(typeof gone==='function')poll=later(session,st,look,POLL);
    (async()=>{try{await promise;end(true);}catch(_){end(false);}})();
   });
  }
  const pause=(session,st,ms)=>new Promise(resolve=>{let h=null;const end=()=>{st.waits.delete(end);cancelTimer(st,h);resolve();};st.waits.add(end);h=later(session,st,end,ms);});
  function listen(rec,target,type,fn,capture=false){
   if(!target||typeof target.addEventListener!=='function')return;
   try{target.addEventListener(type,fn,!!capture);rec.listeners.push({target,type,fn,capture:!!capture});}catch(e){log(e);}
  }
  function onBus(rec,name,fn){
   try{if(!rec.bus||typeof rec.bus.on!=='function')return;const f=exported(fn,rec.win);rec.bus.on(name,f);rec.buses.push({name,fn:f});}catch(e){log(e);}
  }

  /* ---- a view: its document, its pdf.js, its pages -------------------------------------- */
  function recordOf(session,which){
   const doc=docOf(session,which),win=winOf(session,which);
   if(!doc||!win)return null;
   let pv=null,bus=null,container=null;
   try{const app=W(win.PDFViewerApplication);pv=app&&W(app.pdfViewer);bus=app&&W(app.eventBus);container=pv&&pv.container||null;}catch(_){}
   try{if(!container)container=doc.getElementById('viewerContainer');}catch(_){}
   if(!pv||!bus||!container)return null;
   return {which,doc,win,pv,bus,container,listeners:[],buses:[],style:null,drivenAt:0,guard:0,geo:null};
  }
  function dropRecord(rec){
   for(const b of rec.buses)try{rec.bus.off(b.name,b.fn);}catch(_){}
   rec.buses=[];
   for(const l of rec.listeners)try{l.target.removeEventListener(l.type,l.fn,l.capture);}catch(_){}
   rec.listeners=[];
   try{for(const n of Array.from(rec.doc.querySelectorAll('.sc-lt-layer,.sc-lt-ctl,.sc-lt-links')))n.remove();}catch(_){}
   try{if(rec.style)rec.style.remove();}catch(_){}
   try{if(rec.linkStyle)rec.linkStyle.remove();}catch(_){}
   rec.style=null;rec.linkStyle=null;
  }
  function injectStyle(rec){
   try{
    let style=rec.doc.querySelector('style[data-sc-lt]');
    if(!style){style=make(rec.doc,'style');style.setAttribute('data-sc-lt','1');style.textContent=VIEW_CSS;(rec.doc.head||rec.doc.documentElement).appendChild(style);}
    rec.style=style;
   }catch(e){log(e);}
  }
  // The original pane's rules: the marks of a linked sentence only.
  function injectLinkStyle(rec){
   try{
    let style=rec.doc.querySelector('style[data-sc-lt-link]');
    if(!style){style=make(rec.doc,'style');style.setAttribute('data-sc-lt-link','1');style.textContent=LINK_CSS;(rec.doc.head||rec.doc.documentElement).appendChild(style);}
    rec.linkStyle=style;
   }catch(e){log(e);}
  }
  const pageCount=rec=>{try{return Number(rec.pv._pages.length)||0;}catch(_){return 0;}};
  function pageView(rec,index){try{const p=W(rec.pv._pages[index]);return p&&p.div?p:null;}catch(_){return null;}}
  const rendered=(rec,index)=>{const p=pageView(rec,index);try{return !!(p&&p.div.querySelector('canvas'));}catch(_){return false;}};
  function renderedPages(rec){
   const out=new Set();
   try{for(const c of Array.from(rec.doc.querySelectorAll('.page[data-page-number] canvas'))){const page=c.closest('.page[data-page-number]'),n=Number(page&&page.getAttribute('data-page-number'));if(n>=1)out.add(n-1);}}catch(_){}
   return [...out].sort((a,b)=>a-b);
  }
  // The pages' boxes in the scroll container, read again only when the container's size has changed.
  function geometry(rec){
   let key='';try{key=rec.container.scrollHeight+'x'+rec.container.scrollWidth+':'+pageCount(rec);}catch(_){}
   if(rec.geo&&rec.geo.key===key)return rec.geo.pages;
   const pages=[];
   for(let i=0,n=pageCount(rec);i<n;i++){
    let g={top:0,left:0,width:0,height:0};
    try{const d=pageView(rec,i);const div=d&&d.div;if(div)g={top:(Number(div.offsetTop)||0)+(Number(div.clientTop)||0),left:(Number(div.offsetLeft)||0)+(Number(div.clientLeft)||0),width:Number(div.clientWidth)||0,height:Number(div.clientHeight)||0};}catch(_){}
    pages.push(g);
   }
   rec.geo={key,pages};return pages;
  }
  const viewBox=rec=>{try{const c=rec.container;return {top:Number(c.scrollTop)||0,left:Number(c.scrollLeft)||0,width:Number(c.clientWidth)||0,height:Number(c.clientHeight)||0};}catch(_){return {top:0,left:0,width:0,height:0};}};
  // pdf.js's horizontal scroll mode lays the pages out in a row: the page is found along x there.
  const across=rec=>{try{return Number(rec.pv.scrollMode)===1;}catch(_){return false;}};

  /* ---- painting a page -------------------------------------------------------------------- */
  /* The paper colour of a page, from two one-pixel columns of its canvas in the side margins, once per canvas (pdf.js
     draws each rendering into a new canvas). Zotero's reading themes paint the page colour into the canvas itself.
     A canvas that cannot be read (offscreen, no 2d context) gives white, and is asked again next time. */
  function paperOf(st,div){
   let canvas=null;try{canvas=div.querySelector('.canvasWrapper canvas')||div.querySelector('canvas');}catch(_){}
   if(!canvas)return null;
   if(st.paper.has(canvas))return st.paper.get(canvas);
   let rgb=null;
   try{
    const w=Number(canvas.width)||0,h=Number(canvas.height)||0,g=w>8&&h>8&&typeof canvas.getContext==='function'?canvas.getContext('2d'):null;
    // About 200 pixels a column: each one read through the content wrapper costs a little.
    if(g&&typeof g.getImageData==='function')rgb=dominantColour([Math.round(w*0.015),Math.round(w*0.985)-1].map(x=>{const d=W(g.getImageData(Math.max(0,Math.min(w-1,x)),0,1,h));return d&&d.data;}),Math.floor(h/200));
   }catch(_){rgb=null;}
   if(rgb)st.paper.set(canvas,rgb);
   return rgb;
  }
  /* The colour just around one box (edgeColumns), once per canvas and box: a box over a tinted panel takes the panel's
     colour, not the page's. null where the columns cross a picture or cannot be read: the page colour is used then. */
  function edgeOf(st,div,fr,key){
   let canvas=null;try{canvas=div.querySelector('.canvasWrapper canvas')||div.querySelector('canvas');}catch(_){}
   if(!canvas)return null;
   let memo=st.edges.get(canvas);if(!memo){memo=new Map();st.edges.set(canvas,memo);}
   if(memo.has(key))return memo.get(key);
   let rgb=null;
   try{
    const at=edgeColumns(fr,canvas.width,canvas.height),g=at&&typeof canvas.getContext==='function'?canvas.getContext('2d'):null;
    if(g&&typeof g.getImageData==='function')rgb=dominantColour(at.xs.map(x=>{const d=W(g.getImageData(x,at.y,1,at.height));return d&&d.data;}),Math.max(1,Math.floor(at.height/120)),0.6);
   }catch(_){rgb=null;}
   memo.set(key,rgb);
   return rgb;
  }
  /* The colour the original prints a box's text in (textColour), read across its first line, once per canvas and
     box; null for black or grey text and where the canvas cannot be read: the box's own ink is used then. */
  function inkOf(st,div,b,vp,paper){
   let canvas=null;try{canvas=div.querySelector('.canvasWrapper canvas')||div.querySelector('canvas');}catch(_){}
   if(!canvas)return null;
   let memo=st.inks.get(canvas);if(!memo){memo=new Map();st.inks.set(canvas,memo);}
   if(memo.has(b.key))return memo.get(b.key);
   let css=null;
   try{
    const r=b.rect,first=PSt.pdfToFractions([r[0],Math.max(r[1],r[3]-(Number(b.max)||0)),r[2],r[3]],vp);
    const at=lineRows(first,canvas.width,canvas.height),g=at&&typeof canvas.getContext==='function'?canvas.getContext('2d'):null;
    if(g&&typeof g.getImageData==='function'){
     const rgb=textColour(at.ys.map(y=>{const d=W(g.getImageData(at.x,y,at.width,1));return d&&d.data;}),paper,at.step);
     css=rgb?textInk(rgb,paper)||null:null;
    }
   }catch(_){css=null;}
   memo.set(b.key,css);
   return css;
  }
  // The reader's choice of face: 'match' (the original's kind, the default), 'sans' or 'serif'.
  const fontPref=()=>{try{const v=typeof ctx.layoutFont==='function'?String(ctx.layoutFont()||''):'';return v==='sans'||v==='serif'?v:'match';}catch(_){return 'match';}};
  /* The original's look of a page: its text as pdf.js reads it (ctx.pageText: {width, height, transform, items}),
     asked once a page. undefined while it is being read; null where there is none (no reader of it, a page that
     cannot be read, LOOK_WAIT passed). When it comes, the page's paragraphs are laid out again with it. */
  function lookOf(session,st,index){
   if(st.looks.has(index))return st.looks.get(index);
   if(typeof ctx.pageText!=='function'){st.looks.set(index,null);return null;}
   if(st.looking.has(index))return undefined;
   const gen=st.gen,looks=st.looks,looking=st.looking;
   looking.add(index);
   (async()=>{
    let got=null;
    try{await within(session,st,Promise.resolve(ctx.pageText(session,index+1)).then(v=>{got=v;}),LOOK_WAIT);}catch(e){log(e);}
    looking.delete(index);
    if(stale(session,st,gen)||st.looks!==looks)return;
    looks.set(index,got&&Array.isArray(got.items)&&got.width>0&&got.height>0?got:null);
    const units=st.byPage.get(index)||[];
    for(const u of units)forget(st,u);
    repaint(session,st,pagesOfUnits(st,units).concat(index));
   })().catch(log);
   return undefined;
  }
  // How the original sets the text inside a rectangle of a page (PDF units): from the page's look, when it is read.
  function styleIn(st,page,rect){
   const look=st.looks.get(page);if(!look)return null;
   const fr=PSt.pdfToFractions(rect,look);if(!fr)return null;
   return PSt.styleIn(look.items,[fr.fx0*look.width,fr.fy0*look.height,fr.fx1*look.width,fr.fy1*look.height]);
  }
  /* With `face`, the kind of its font by the letter widths of everything the page sets in it (pageFaces). A page
     whose fonts are all flagged alike (every one a serif, as many publishers' files have it) says nothing by its
     flags: there `family` is kept only where the font's own name gives it. */
  function styleAt(st,page,rect){
   const style=styleIn(st,page,rect);if(!style)return null;
   let known=st.faces.get(page);
   if(!known){
    known={faces:new Map(),mixed:false};
    try{known.faces=PSt.pageFaces(st.byPage.get(page)||[],page,(p,r)=>styleIn(st,p,r));}catch(e){log(e);}
    try{known.mixed=PSt.mixedFlags(st.looks.get(page).items);}catch(e){log(e);}
    st.faces.set(page,known);
   }
   style.face=known.faces.get(style.font)||'';
   if(!known.mixed&&!style.named)style.family='';
   return style;
  }
  // A unit's boxes and what was measured for them are let go: they are laid out and measured again.
  function forget(st,u){
   st.boxes.delete(u.key);
   const own=u.key+'/';
   for(const k of [...st.fitted])if(k.startsWith(own))st.fitted.delete(k);
   for(const k of [...st.fit.keys()])if(k.startsWith(own))st.fit.delete(k);
   for(const k of [...st.pitch.keys()])if(k.startsWith(own))st.pitch.delete(k);
  }
  /* A unit's boxes. A translation that says the original over again in the same words (a DOI, a web address, a line
     of names) gets none: the original stays as printed. */
  function boxesOf(st,u){
   let list=st.boxes.get(u.key);
   if(!list){
    const text=st.texts.get(u.key)||'';
    try{list=PSt.sameText(u.text,text)?[]:PSt.layoutBoxes(u,text,{lineHeight:LINE,min:3,starts:st.flow.get(u.key)||null,look:(page,rect)=>styleAt(st,page,rect)});}catch(e){log(e);list=[];}
    st.boxes.set(u.key,list);
   }
   return list;
  }
  // How far a one-line box may run on its page (paper-structure.js lineRoom), found once a box.
  function roomOf(st,index,b){
   if(b.room!==undefined)return b.room;
   const others=[];
   for(const u of st.byPage.get(index)||[])for(const part of u.parts||[])for(const r of part.rects||[]){
    if(!Array.isArray(r)||r[0]!==index)continue;
    if(r[1]===b.rect[0]&&r[2]===b.rect[1]&&r[3]===b.rect[2]&&r[4]===b.rect[3])continue;
    others.push(r.slice(1,5));
   }
   try{b.room=PSt.lineRoom(b.rect,others)||null;}catch(e){log(e);b.room=null;}
   return b.room;
  }
  const queued=(st,u)=>{for(const i of st.pagesOf.get(u.key)||[])if(st.queue.includes(i+1))return true;return false;};
  const pending=(st,u)=>!st.texts.has(u.key)&&!st.failed.has(u.key)&&!!((st.run&&st.run.keys.has(u.key))||queued(st,u));
  function viewportOf(session,rec,p,index){
   try{const v=W(p.viewport),tr=v&&Array.from(v.transform||[]).map(Number);if(v&&v.width>0&&v.height>0&&tr&&tr.length>=6)return {width:Number(v.width),height:Number(v.height),transform:tr};}catch(_){}
   try{return typeof ctx.liveViewport==='function'?ctx.liveViewport(session,index+1,rec.which):null;}catch(_){return null;}
  }
  /* The layer of one page, drawn whole each time: pdf.js empties a page's div when it draws the page again, so this
     runs on pagerendered, and on a zoom or a turn for every page that has a canvas. `fromRender`: the page was just
     drawn; at another zoom than the one its boxes were measured at, they are measured again (a line may break
     elsewhere there, and a poured rectangle is full to its last line). */
  function paintPage(session,st,rec,index,fromRender=false){
   const p=pageView(rec,index);if(!p)return;
   try{
    const div=p.div,doc=rec.doc,old=div.querySelector('.sc-lt-layer');
    const units=st.byPage.get(index)||[],have=units.filter(u=>st.texts.has(u.key));
    // Until the page's own text is read, a translated paragraph waits like one being translated.
    const look=have.length?lookOf(session,st,index):null;
    const shown=look===undefined?[]:have,waiting=units.filter(u=>pending(st,u)).concat(look===undefined?have:[]);
    const vp=(shown.length||waiting.length)&&viewportOf(session,rec,p,index);
    if(!vp){if(old)old.remove();return;}
    const page=paperOf(st,div),layer=make(doc,'div','sc-lt-layer');
    if(st.lang)layer.setAttribute('lang',st.lang);
    // A page shown turned keeps to the original's rectangles and lines of LINE: its lines do not run across.
    const upright=Math.abs(Number(vp.transform[1])||0)<1e-6&&Math.abs(Number(vp.transform[2])||0)<1e-6;
    const face=fontPref(),slant=!/^(?:ko|ja|zh)/i.test(st.lang||'');
    if(fromRender){
     const width=Math.round(vp.width);
     if(st.fitW.has(index)&&st.fitW.get(index)!==width)for(const u of shown)for(const b of boxesOf(st,u))if(b.page===index)st.fitted.delete(b.key);
     st.fitW.set(index,width);
    }
    const covers=[];
    for(const u of shown){
     const list=boxesOf(st,u);
     list.forEach((b,at)=>{
      if(b.page!==index)return;
      const fr=PSt.pdfToFractions(upright&&b.frame||b.rect,vp);if(!fr)return;
      const under=edgeOf(st,div,fr,b.key)||page,colours=paperInk(under),box=make(doc,'div','sc-lt-box',layer);
      if(upright&&b.cover){
       const cf=PSt.pdfToFractions(b.cover,vp);
       if(cf){const cover=make(doc,'div','sc-lt-cover');cover.style.cssText=boxCss(cf,0,colours);covers.push(cover);}
      }
      // Text the original prints in a colour keeps it (a red section title, a blue journal name).
      const ink=upright&&b.text&&under?inkOf(st,div,b,vp,under):null;
      if(ink)colours.color=ink;
      // A rectangle the translation does not reach: the original under it is covered all the same.
      if(!b.text){box.setAttribute('data-blank','true');box.style.cssText=boxCss(fr,0,colours);return;}
      const max=Number(b.max)>0?Number(b.max):b.size,found=st.fit.get(b.key),line=upright&&b.line>0?b.line:0;
      if(colours&&colours.dark)box.setAttribute('data-ink','dark');
      box.setAttribute('data-key',b.key);box.setAttribute('data-unit',u.key);box.setAttribute('data-size',String(b.size));box.setAttribute('data-max',String(max));box.setAttribute('data-type',String(u.type||'paragraph'));
      if(b.one)box.setAttribute('data-line','one');
      if(line>0)box.setAttribute('data-pitch',String(line));
      if(b.align==='justify')box.setAttribute('data-align','justify');
      if(b.flow){box.setAttribute('data-flow',at+'/'+list.length);box.setAttribute('data-from',String(b.from||0));}
      const set={line:line>0?(st.pitch.get(b.key)||line):0,align:b.align,fill:!!b.flow&&list.slice(at+1).some(x=>x.text),indent:upright?b.indent:0,
       family:face==='match'?b.family:face,bold:!!b.bold,italic:!!b.italic&&slant,room:0,centred:false};
      if(b.one&&upright){
       const room=roomOf(st,index,b),rf=room&&PSt.pdfToFractions([room.x1,b.rect[1],room.x2,b.rect[3]],vp);
       if(rf){set.centred=!!room.centred;set.room=room.centred?rf.fx1-rf.fx0:rf.fx1-fr.fx0;}
      }
      // The size found on the page before (a share of the original's), else the estimate until it is measured.
      box.style.cssText=boxCss(fr,found?max*found:b.size,colours,set);
      box.textContent=b.text;
     });
    }
    if(layer.firstChild)layer.setAttribute('data-shown','true');
    for(const cover of covers.reverse())layer.insertBefore(cover,layer.firstChild);
    for(const u of waiting)for(const part of u.parts||[])for(const r of part.rects||[]){
     if(!Array.isArray(r)||r[0]!==index)continue;
     const fr=PSt.pdfToFractions(r.slice(1,5),vp);if(!fr)continue;
     const box=make(doc,'div','sc-lt-box',layer);box.setAttribute('data-pending','true');box.style.cssText=boxCss(fr,0,null);
    }
    if(old)old.replaceWith(layer);else div.appendChild(layer);
    if(layer.hasAttribute('data-shown')){
     const moved=fitLayer(layer,st,{textOf:key=>st.texts.get(key)||'',measure:typeof ctx.breakAt==='function'?ctx.breakAt:null});
     decorate(session,st,layer);
     if(moved.length)reflow(session,st,index,moved);
    }
   }catch(e){log(e);}
  }
  /* Poured paragraphs whose rectangles begin elsewhere now (fitLayer): laid out again from the places measured, and
     their other pages drawn again. This page's own boxes hold the measured text already. */
  function reflow(session,st,index,keys){
   const pages=new Set();
   for(const key of keys){
    for(const b of st.boxes.get(key)||[])if(b.page!==index){st.fitted.delete(b.key);pages.add(b.page);}
    st.boxes.delete(key);
   }
   if(pages.size)repaint(session,st,[...pages]);
  }
  function repaint(session,st,indexes){
   const rec=st.recs[st.target];if(!rec)return;
   // The column shows one page: drawn again when that page is among them.
   if(st.mode==='column'){if(new Set(indexes).has(pageNow(rec)))paintColumnSoon(session,st);return;}
   for(const i of new Set(indexes))if(rendered(rec,i))paintPage(session,st,rec,i);
  }
  /* Paragraphs come several at a time, and each had its whole page fitted and measured again: the first is drawn as it
     arrives, the ones right behind it together in the next frame. The column draws once a frame already. */
  function repaintSoon(session,st,indexes){
   if(st.mode==='column'){repaint(session,st,indexes);return;}
   if(st.due){for(const i of indexes)st.due.add(i);return;}
   st.due=new Set();repaint(session,st,indexes);
   frame(st,(st.recs[st.target]||{}).win||hostWin(session),()=>{const due=[...(st.due||[])];st.due=null;if(due.length)repaint(session,st,due);});
  }
  const repaintRendered=(session,st,rec)=>{if(st.mode==='column'){paintColumnSoon(session,st);return;}for(const i of renderedPages(rec))paintPage(session,st,rec,i);};
  const pagesOfUnits=(st,units)=>[...new Set(units.flatMap(u=>[...(st.pagesOf.get(u.key)||[])]))];

  /* ---- what to translate, and when ---------------------------------------------------------- */
  const canSend=(session,st)=>st.mode!=='off'&&!!st.target&&!st.attaching&&!st.stopped&&!st.halted&&!session.destroyed&&!probe(session);
  // A page joining or leaving the queue shows or loses its shimmer (and so does the other page of a split paragraph).
  function setQueue(session,st,next){
   const before=new Set(st.queue),changed=[];
   for(const n of before)if(!next.includes(n))changed.push(n-1);
   for(const n of next)if(!before.has(n))changed.push(n-1);
   st.queue=next;
   repaint(session,st,pagesOfUnits(st,changed.flatMap(i=>st.byPage.get(i)||[])).concat(changed));
  }
  // `pages` come most urgent first and go on top of the queue, which is taken from its end.
  function want(session,st,pages){
   if(!canSend(session,st)||!pages.length)return;
   const next=st.queue.filter(n=>!pages.includes(n));
   for(const n of [...pages].reverse())next.push(n);
   while(next.length>QUEUE)next.shift();
   setQueue(session,st,next);
   pump(session,st);
  }
  function requeue(session,st){
   const rec=st.recs[st.target];if(!rec||!canSend(session,st))return;
   // The column: the page the reader is on, when it may be translated without a press (ctx.columnAuto) or every page
   // was asked for. Otherwise only what was queued before goes on.
   if(st.mode==='column'){if(st.all||columnAuto(session))want(session,st,[pageNow(rec)+1]);else pump(session,st);return;}
   const seen=visiblePages(geometry(rec),viewBox(rec));
   want(session,st,orderPages(seen.pages,seen.current,pageCount(rec)));
  }
  // After a scroll or a render has settled: the pages on screen now.
  function settleSoon(session,st){
   cancelTimer(st,st.settle);
   st.settle=later(session,st,()=>{st.settle=null;requeue(session,st);if(!st.run)idleLine(session,st);},st.mode==='column'?COLUMN_DWELL:SETTLE);
  }
  // "번역 완료" once every paragraph of the pages on screen has its translation.
  function idleLine(session,st){
   const rec=st.recs[st.target];if(!rec||st.run)return;
   const pages=st.mode==='column'?[pageNow(rec)+1]:visiblePages(geometry(rec),viewBox(rec)).pages;
   const units=[...new Set(pages.flatMap(n=>st.byPage.get(n-1)||[]))];
   const text=units.length&&units.every(u=>st.texts.has(u.key))?t('번역 완료'):'';
   if(text!==st.idle){st.idle=text;emit(session,st);}
  }
  function takeBatch(session,st){
   const units=[],seen=new Set(),up=st.mode==='column'&&captionsUp(session);let page=null;
   for(let q=st.queue.length-1;q>=0&&units.length<CAP;q--){
    const n=st.queue[q],todo=(st.byPage.get(n-1)||[]).filter(u=>!st.texts.has(u.key)&&!st.failed.has(u.key)&&!seen.has(u.key));
    if(!todo.length){st.queue.splice(q,1);continue;}
    if(page===null)page=n;
    // Captions the column shows first come first.
    if(up)todo.sort((a,b)=>Number(b.type==='caption')-Number(a.type==='caption'));
    for(const u of todo){if(units.length>=CAP)break;units.push(u);seen.add(u.key);}
   }
   return units.length?{page,units}:null;
  }
  // One run at a time; each paragraph is painted the moment it comes back.
  async function pump(session,st){
   if(st.run||!canSend(session,st))return;
   const batch=takeBatch(session,st);
   if(!batch){
    // 모든 페이지 (the column): the next page with a paragraph still to translate, one page a batch.
    const next=st.mode==='column'&&st.all?nextAll(st,pageCount(st.recs[st.target])):0;
    if(next){st.queue.push(next);pump(session,st);return;}
    if(st.all){st.all=false;emit(session,st);}
    idleLine(session,st);return;
   }
   const service=serviceOf(session);
   let provider=null;
   try{if(service&&typeof service.translateAll==='function'&&typeof service.pickProvider==='function')provider=service.pickProvider(typeof ctx.trProvider==='function'?ctx.trProvider(session):undefined)||null;}catch(e){log(e);}
   if(!provider){halt(session,st,t('번역기가 없습니다. 설정 → 번역·AI에서 DeepL 키를 넣으세요.'));return;}
   const gen=st.gen,run={token:newToken(),keys:new Set(batch.units.map(u=>u.key)),page:batch.page};
   st.run=run;st.error='';st.idle='';
   emit(session,st);
   let summary=null;
   try{
    summary=await service.translateAll(batch.units.map(u=>({id:'lt:'+u.key,text:u.text,unit:u})),{provider,signal:run.token,
     onParagraph:(p,text)=>{if(stale(session,st,gen))return;const u=p&&p.unit;if(u&&typeof text==='string'&&text.trim())got(session,st,u,text.trim());}});
   }catch(error){summary={stopped:error&&error.code||'failed',error};}
   finally{if(st.run===run)st.run=null;}
   if(stale(session,st,gen))return;
   const stopped=summary&&summary.stopped||'';
   // A run this module cancelled a moment ago may still be finishing in the service.
   if(stopped==='busy'&&st.busyTries++<BUSY_TRIES){later(session,st,()=>pump(session,st),1500);return;}
   st.busyTries=0;
   if(stopped==='cancelled'||st.stopped){st.stopped=true;setQueue(session,st,[]);repaint(session,st,pagesOfUnits(st,batch.units));emit(session,st);return;}
   if(stopped){halt(session,st,describe(summary.error)||t('번역하지 못했습니다.'));repaint(session,st,pagesOfUnits(st,batch.units));return;}
   const missed=batch.units.filter(u=>!st.texts.has(u.key));
   for(const u of missed)st.failed.add(u.key);
   repaint(session,st,pagesOfUnits(st,missed));
   emit(session,st);
   pump(session,st);
  }
  // A stop for good (no translator, a quota, a key): the queue is dropped until the reader picks the mode again.
  function halt(session,st,message){st.halted=true;st.error=String(message||'');setQueue(session,st,[]);emit(session,st);}
  function got(session,st,u,text){
   st.texts.set(u.key,accept(st,u,text));
   // Another text: its sentences are found again, and a mark of the one before goes.
   if(st.link){st.link.trans.delete(u.key);if(st.link.key.startsWith(u.key+'#'))clearLink(st);}
   // Another text is laid out and measured again: what was found for the one before does not hold for it.
   forget(st,u);st.flow.delete(u.key);
   repaintSoon(session,st,[...(st.pagesOf.get(u.key)||[])]);
   emit(session,st);
  }

  /* ---- the two panes in step ------------------------------------------------------------------ */
  function onScroll(session,st,rec){
   try{
    if(session.destroyed||st.recs[rec.which]!==rec)return;
    if(rec.which===st.target)settleSoon(session,st);
    if(st.mode!=='side'||rec.guard>0)return;          // a scroll this module made
    const other=st.recs[rec.which==='primary'?'secondary':'primary'];if(!other)return;
    const now=Date.now();
    if(now-other.drivenAt<DRIVE&&now-rec.drivenAt>=DRIVE)return;   // the reader is moving the other pane: this one follows it
    st.syncFrom=rec;
    if(!st.syncing)st.syncing=frame(st,rec.win,()=>{st.syncing=null;const from=st.syncFrom;st.syncFrom=null;if(from&&st.recs[from.which]===from)follow(st,from);});
   }catch(e){log(e);}
  }
  // The other pane to the same page and the same place on it; the cross direction in proportion.
  function follow(st,from){
   const to=st.recs[from.which==='primary'?'secondary':'primary'];if(!to)return;
   try{
    const x=across(from),axis=g=>x?g.map(p=>({top:p.left,height:p.width})):g;
    const a=geometry(from),b=geometry(to);if(!a.length||!b.length)return;
    const fc=from.container,tc=to.container;
    const at=pageAndFraction(axis(a),x?fc.scrollLeft:fc.scrollTop),main=scrollTopFor(axis(b),Math.min(at.index,b.length-1),at.fraction);
    const span=c=>x?(Number(c.scrollHeight)||0)-(Number(c.clientHeight)||0):(Number(c.scrollWidth)||0)-(Number(c.clientWidth)||0);
    const fs=span(fc),ts=span(tc),cross=fs>0&&ts>0?(Number(x?fc.scrollTop:fc.scrollLeft)||0)/fs*ts:0;
    const top=x?cross:main,left=x?main:cross;
    if(Math.abs((Number(tc.scrollTop)||0)-top)<1.5&&Math.abs((Number(tc.scrollLeft)||0)-left)<1.5)return;
    // Its scroll event comes in the next frame: the guard holds until the frame after.
    to.guard++;
    tc.scrollTop=top;tc.scrollLeft=left;
    frame(st,to.win,()=>frame(st,to.win,()=>{to.guard=Math.max(0,to.guard-1);}));
   }catch(e){log(e);}
  }
  function setScale(st,rec,scale){
   if(!(scale>0))return;
   try{if(Math.abs((Number(rec.pv.currentScale)||0)-scale)<1e-6)return;st.zoomGuard=true;rec.pv.currentScale=scale;}catch(e){log(e);}
   finally{st.zoomGuard=false;}
  }
  /* A fit the reader chose by name (page-width, page-fit, auto) goes to the other pane by its name, so each
     pane fits its own width or height and keeps its page in its middle when the bar between the panes moves. Passed
     on as a number, the narrower pane cut its page off and the wider one left its page small at one side. A zoom the
     reader set as a number goes over as that number. */
  const namedZoom=rec=>{let v='';try{v=String(rec.pv.currentScaleValue||'');}catch(_){v='';}return NAMED_ZOOM.test(v)?v:'';};
  function setNamed(st,rec,name){
   try{if(String(rec.pv.currentScaleValue||'')===name)return;st.zoomGuard=true;rec.pv.currentScaleValue=name;}catch(e){log(e);}
   finally{st.zoomGuard=false;}
  }
  // One pane's zoom on the other: by its name when it has one, else as its number.
  function matchZoom(st,from,to,evt){
   const name=namedZoom(from);
   if(name){setNamed(st,to,name);return;}
   let scale=0;try{scale=Number(evt&&W(evt).scale);}catch(_){}
   if(!(scale>0))try{scale=Number(from.pv.currentScale);}catch(_){}
   setScale(st,to,scale);
  }
  // pdf.js dispatches scalechanging inside the setter, so the guard keeps the echo from coming back.
  function mirrorScale(st,from,evt){
   if(st.zoomGuard)return;
   const to=st.recs[from.which==='primary'?'secondary':'primary'];if(!to)return;
   matchZoom(st,from,to,evt);
  }
  function wire(session,st,rec){
   if(rec.which===st.target&&st.mode!=='column')injectStyle(rec);       // the original pane gets nothing but listeners
   const mine=()=>!session.destroyed&&st.recs[rec.which]===rec;
   onBus(rec,'pagerendered',evt=>{
    try{
     if(!mine()||rec.which!==st.target)return;
     // The column draws nothing on the paper: a page drawn is one the reader may be coming to.
     if(st.mode==='column'){settleSoon(session,st);return;}
     const e=W(evt)||{},n=Number(e.pageNumber);if(!(n>=1))return;
     // A sharper rendering of part of a zoomed page leaves the page's own children alone.
     if(e.isDetailView===true){const p=pageView(rec,n-1);if(p&&p.div.querySelector('.sc-lt-layer'))return;}
     paintPage(session,st,rec,n-1,true);settleSoon(session,st);
    }catch(error){log(error);}
   });
   onBus(rec,'scalechanging',evt=>{
    try{
     if(!mine())return;
     rec.geo=null;clearLink(st);
     if(st.mode==='side')mirrorScale(st,rec,evt);
     if(rec.which===st.target){repaintRendered(session,st,rec);settleSoon(session,st);}
    }catch(error){log(error);}
   });
   onBus(rec,'rotationchanging',()=>{try{if(!mine())return;rec.geo=null;if(rec.which===st.target){repaintRendered(session,st,rec);settleSoon(session,st);}}catch(error){log(error);}});
   listen(rec,rec.container,'scroll',()=>onScroll(session,st,rec));
   // The column turns with the page the reader is on.
   if(st.mode==='column')onBus(rec,'pagechanging',()=>{try{if(mine())turnColumn(session,st);}catch(error){log(error);}});
   // A citation or a figure number of the translation, pressed: answered before Zotero's own pointerup.
   if(rec.which===st.target&&st.mode!=='column'){
    listen(rec,rec.doc,'pointerdown',evt=>pressDown(st,evt),true);
    for(const type of ['pointerup','click'])listen(rec,rec.doc,type,evt=>pressUp(session,st,rec,evt),true);
   }
   if(st.mode==='side'){const touched=()=>{rec.drivenAt=Date.now();};for(const type of ['wheel','pointerdown','keydown'])listen(rec,rec.doc,type,touched,true);}
   if(st.mode==='side'||st.mode==='column'){
    // The pointer on a sentence of either pane (or of the paper and the column) marks it and its other half.
    listen(rec,rec.doc,'mousemove',evt=>queueHover(session,st,rec,evt));
    listen(rec,rec.container,'mouseleave',()=>clearLink(st));
   }
  }

  /* ---- a sentence and its translation, marked together -------------------------------------------- */
  const freshLink=()=>({orig:new Map(),trans:new Map(),geo:new Map(),key:'',marks:[],hot:[],at:null,frame:null});
  const linkOf=st=>st.link||(st.link=freshLink());
  // An element's box in its window, or null for one not laid out.
  const rectOf=el=>{
   try{const r=el.getBoundingClientRect(),left=Number(r.left)||0,top=Number(r.top)||0,width=Number(r.width)||0,height=Number(r.height)||0;
    return width>0&&height>0?{left,top,width,height,right:left+width,bottom:top+height}:null;}catch(_){return null;}
  };
  // A box's place by its own percentages on its page, where the window cannot say.
  function boxRect(box,page){
   const r=rectOf(box);if(r)return r;
   let css=null;try{css=box.style;}catch(_){css=null;}
   const pc=v=>{const m=/^(-?\d+(?:\.\d+)?)%$/.exec(String(v||''));return m?Number(m[1])/100:NaN;};
   const l=pc(css&&css.left),t=pc(css&&css.top),w=pc(css&&css.width),h=pc(css&&css.height);
   if(!page||![l,t,w,h].every(Number.isFinite))return null;
   return {left:page.left+l*page.width,top:page.top+t*page.height,right:page.left+(l+w)*page.width,bottom:page.top+(t+h)*page.height};
  }
  // The characters from..to of a box's text as the window lays them out: rectangles in its coordinates.
  function textRects(box,from,to){
   if(typeof ctx.textRects==='function'){try{return Array.from(ctx.textRects(box,from,to)||[]);}catch(e){log(e);return [];}}
   try{
    const a=textPoint(box,from),b=textPoint(box,to);if(!a||!b)return [];
    const range=box.ownerDocument.createRange();
    range.setStart(a.node,a.offset);range.setEnd(b.node,b.offset);
    return Array.from(range.getClientRects()).map(q=>({left:Number(q.left),top:Number(q.top),right:Number(q.right),bottom:Number(q.bottom)}));
   }catch(_){return [];}
  }
  // The text node and the offset in it of character `at` of a box's text (a box with links has several).
  function textPoint(box,at){
   const want=Math.max(0,Number(at)||0);let walker=null;
   try{walker=box.ownerDocument.createTreeWalker(box,4);}catch(_){walker=null;}
   if(!walker){const node=box.firstChild;return node&&node.nodeType===3?{node,offset:Math.min(want,String(node.data||'').length)}:null;}
   let seen=0,last=null;
   for(let node=walker.nextNode();node;node=walker.nextNode()){
    const n=String(node.data||'').length;
    if(want<=seen+n)return {node,offset:want-seen};
    seen+=n;last=node;
   }
   return last?{node:last,offset:String(last.data||'').length}:null;
  }
  // A unit's sentences and where their characters stand on the original's pages (paper-structure.js unitGlyphs).
  function origOf(st,u){
   const L=linkOf(st);let o=L.orig.get(u.key);
   if(!o){
    let glyphs=[];try{glyphs=st.structure?PSt.unitGlyphs(st.structure,u):[];}catch(e){log(e);glyphs=[];}
    o={spans:PSt.sentenceSpans(u.text),glyphs};L.orig.set(u.key,o);
   }
   return o;
  }
  // Its translation's sentences, and which of them says which of the original's. null for a unit shown as printed.
  function transOf(st,u){
   const text=st.texts.get(u.key);if(!text)return null;
   const L=linkOf(st);let tr=L.trans.get(u.key);
   if(!tr||tr.text!==text){
    let same=false;try{same=PSt.sameText(u.text,text);}catch(_){same=false;}
    const o=origOf(st,u),spans=same?[]:PSt.sentenceSpans(text);
    tr={text,spans,pair:PSt.alignSpans(o.spans,spans,u.text.length,text.length)};L.trans.set(u.key,tr);
   }
   return tr.spans.length?tr:null;
  }
  // The original's sentences on one page, each with its line rectangles in fractions of the page; once per page and view.
  function origOnPage(st,index,vp){
   const L=linkOf(st),vkey=vp.width+'x'+vp.height+':'+vp.transform.join(',');
   const have=L.geo.get(index);if(have&&have.vkey===vkey)return have.list;
   const list=[];
   for(const u of st.byPage.get(index)||[]){
    const o=origOf(st,u);
    o.spans.forEach(([a,b],i)=>{
     const frs=PSt.spanRects(o.glyphs,a,b).filter(r=>r[0]===index).map(r=>PSt.pdfToFractions(r.slice(1,5),vp)).filter(Boolean);
     if(frs.length)list.push({u,i,frs});
    });
   }
   L.geo.set(index,{vkey,list});
   return list;
  }
  // The drawn page under a point of a pane's window.
  function pageAt(rec,x,y){
   for(const i of renderedPages(rec)){
    const p=pageView(rec,i);if(!p)continue;
    const r=rectOf(p.div);
    if(r&&x>=r.left&&x<=r.right&&y>=r.top&&y<=r.bottom)return {index:i,p,div:p.div,rect:r};
   }
   return null;
  }
  // Where a box's text begins in its unit's translation: the place nearest to where its rectangle takes over.
  function boxStart(st,u,box,text){
   const own=String(box.textContent||'');if(!own)return -1;
   const list=st.boxes.get(u.key)||[],at=list.findIndex(b=>b.key===box.getAttribute('data-key'));
   let hint=0;
   if(at>0){const flow=st.flow.get(u.key);hint=flow&&Number.isFinite(flow[at])?flow[at]:list.slice(0,at).reduce((n,b)=>n+String(b.text||'').length+1,0);}
   let best=-1,far=Infinity;
   for(let pos=text.indexOf(own);pos>=0;pos=text.indexOf(own,pos+1)){const d=Math.abs(pos-hint);if(d<far){far=d;best=pos;}}
   return best;
  }
  // A sentence of the original under the pointer: {u, o, t}, o its index in the unit and t its translation's.
  function origAt(session,st,rec,x,y){
   const pg=pageAt(rec,x,y);if(!pg)return null;
   const vp=viewportOf(session,rec,pg.p,pg.index);if(!vp)return null;
   const fx=(x-pg.rect.left)/pg.rect.width,fy=(y-pg.rect.top)/pg.rect.height,side=MARK_SIDE*2;
   for(const s of origOnPage(st,pg.index,vp)){
    if(!s.frs.some(f=>{const reach=(f.fy1-f.fy0)*LINK_REACH;return fx>=f.fx0-side&&fx<=f.fx1+side&&fy>=f.fy0-reach&&fy<=f.fy1+reach;}))continue;
    const tr=transOf(st,s.u);if(!tr)return null;
    return {u:s.u,o:s.i,t:tr.pair.ab[s.i]};
   }
   return null;
  }
  // A sentence of the translation under the pointer, in the boxes of the page there.
  function transAt(st,rec,x,y){
   const pg=pageAt(rec,x,y);if(!pg)return null;
   const layer=pg.div.querySelector('.sc-lt-layer');if(!layer)return null;
   for(const box of Array.from(layer.querySelectorAll('.sc-lt-box[data-unit]'))){
    const br=boxRect(box,pg.rect);if(!br||x<br.left-2||x>br.right+2||y<br.top-2||y>br.bottom+2)continue;
    const u=st.unitBy.get(box.getAttribute('data-unit'));if(!u)continue;
    const tr=transOf(st,u);if(!tr)continue;
    const from=boxStart(st,u,box,tr.text);if(from<0)continue;
    const len=String(box.textContent||'').length;
    for(let j=0;j<tr.spans.length;j++){
     const lo=Math.max(tr.spans[j][0],from),hi=Math.min(tr.spans[j][1],from+len);if(hi<=lo)continue;
     if(textRects(box,lo-from,hi-from).some(q=>x>=q.left-1&&x<=q.right+1&&y>=q.top-1&&y<=q.bottom+1))return {u,o:tr.pair.ba[j],t:j};
    }
   }
   return null;
  }
  function addMark(st,doc,layer,f){
   const clamp=v=>Math.max(0,Math.min(1,v));
   const m=make(doc,'div','sc-lt-mark',layer);
   m.style.cssText='left:'+pct(clamp(f.fx0))+';top:'+pct(clamp(f.fy0))+';width:'+pct(Math.max(0,clamp(f.fx1)-clamp(f.fx0)))+';height:'+pct(Math.max(0,clamp(f.fy1)-clamp(f.fy0)))+';';
   linkOf(st).marks.push(m);
   return m;
  }
  // The original's sentence, line by line, on each of its pages drawn in the original pane.
  function markOrig(session,st,u,i){
   const rec=st.recs.primary;if(!rec)return;
   const o=origOf(st,u),span=o.spans[i];if(!span)return;
   const rects=PSt.spanRects(o.glyphs,span[0],span[1]);
   // The original pane holds nothing of this module's until a sentence is marked in it.
   if(rects.length&&!rec.linkStyle)injectLinkStyle(rec);
   for(const index of new Set(rects.map(r=>r[0]))){
    const p=pageView(rec,index);if(!p||!rendered(rec,index))continue;
    const vp=viewportOf(session,rec,p,index);if(!vp)continue;
    let layer=p.div.querySelector('.sc-lt-links');
    if(!layer){layer=make(rec.doc,'div','sc-lt-links');p.div.appendChild(layer);}
    for(const r of rects){
     if(r[0]!==index)continue;
     const f=PSt.pdfToFractions(r.slice(1,5),vp);if(!f)continue;
     const grow=(f.fy1-f.fy0)*MARK_GROW;
     addMark(st,rec.doc,layer,{fx0:f.fx0-MARK_SIDE,fy0:f.fy0-grow,fx1:f.fx1+MARK_SIDE,fy1:f.fy1+grow});
    }
   }
  }
  // The translation's sentence, in every box of its unit drawn in the translation's pane, cut to each box.
  function markTrans(st,u,j){
   if(st.mode==='column'){markColumn(st,u,j,true);return;}
   const rec=st.recs[st.target];if(!rec)return;
   const tr=transOf(st,u),span=tr&&tr.spans[j];if(!span)return;
   for(const box of Array.from(rec.doc.querySelectorAll('.sc-lt-box[data-unit="'+u.key+'"]'))){
    const from=boxStart(st,u,box,tr.text);if(from<0)continue;
    const len=String(box.textContent||'').length,lo=Math.max(span[0],from),hi=Math.min(span[1],from+len);if(hi<=lo)continue;
    const div=box.closest('.page[data-page-number]'),layer=box.parentNode,page=div&&rectOf(div);if(!page||!layer)continue;
    const clip=boxRect(box,page);
    for(const q of textRects(box,lo-from,hi-from)){
     let l=Number(q.left),t=Number(q.top),r=Number(q.right),b=Number(q.bottom);
     if(clip){l=Math.max(l,clip.left);r=Math.min(r,clip.right);t=Math.max(t,clip.top);b=Math.min(b,clip.bottom);}
     if(!(r-l>=0.5&&b-t>=0.5))continue;
     addMark(st,rec.doc,layer,{fx0:(l-page.left)/page.width,fy0:(t-page.top)/page.height,fx1:(r-page.left)/page.width,fy1:(b-page.top)/page.height});
    }
   }
  }
  function clearLink(st){
   const L=st.link;if(!L)return;
   for(const m of L.marks)try{m.remove();}catch(_){}
   for(const n of L.hot||[])try{n.removeAttribute('data-hot');}catch(_){}
   L.marks=[];L.hot=[];L.key='';
  }
  // What the pointer is on, worked out once a frame. A button held down (a selection being drawn) marks nothing.
  function queueHover(session,st,rec,evt){
   if((st.mode!=='side'&&st.mode!=='column')||session.destroyed||st.recs[rec.which]!==rec)return;
   let x=NaN,y=NaN,held=0;try{const e=W(evt);x=Number(e.clientX);y=Number(e.clientY);held=Number(e.buttons)||0;}catch(_){}
   if(held){clearLink(st);return;}
   if(!Number.isFinite(x)||!Number.isFinite(y))return;
   const L=linkOf(st);L.at={rec,x,y};
   if(L.frame)return;
   L.frame=frame(st,rec.win,()=>{
    L.frame=null;const at=L.at;L.at=null;
    if(at&&st.link===L&&st.recs[at.rec.which]===at.rec)hoverAt(session,st,at.rec,at.x,at.y);
   });
  }
  function hoverAt(session,st,rec,x,y){
   if((st.mode!=='side'&&st.mode!=='column')||!st.recs.primary||!st.target)return;
   let hit=null;
   try{hit=rec.which===st.target&&st.mode!=='column'?transAt(st,rec,x,y):origAt(session,st,rec,x,y);}catch(e){log(e);hit=null;}
   const L=linkOf(st),key=hit?hit.u.key+'#'+hit.o+'#'+hit.t:'';
   // The same sentence still marked: nothing to do. A page drawn again since took its marks: they are made again.
   if(key&&key===L.key&&L.marks.length+L.hot.length&&L.marks.concat(L.hot).every(m=>{try{return !!m.isConnected;}catch(_){return false;}}))return;
   if(!key&&!L.key)return;
   clearLink(st);
   if(!hit)return;
   L.key=key;
   try{if(hit.o>=0)markOrig(session,st,hit.u,hit.o);if(hit.t>=0)markTrans(st,hit.u,hit.t);}catch(e){log(e);}
  }

  /* ---- the translation's citations and figure numbers, linked as the original's -------------------- */
  /* A translation as it is shown: its citations found by what its original cites (paper-structure.js unitMarks,
     citeSpans), a superscript digit written as a digit. Kept by unit for the links drawn over them. */
  function accept(st,u,text){
   let marks=st.marks.get(u.key);
   if(!marks){try{marks=st.structure&&typeof PSt.unitMarks==='function'?PSt.unitMarks(st.structure,u):null;}catch(e){log(e);marks=null;}st.marks.set(u.key,marks||{});}
   let found={text,spans:[]};
   try{if(marks&&typeof PSt.citeSpans==='function')found=PSt.citeSpans(text,marks)||found;}catch(e){log(e);found={text,spans:[]};}
   st.cites.set(u.key,found);
   return found.text;
  }
  // The panel's references and figures as it has read them now (none until it has).
  function targetsOf(session){
   let got=null;try{got=typeof ctx.linkTargets==='function'?ctx.linkTargets(session):null;}catch(e){log(e);got=null;}
   const refs=Array.isArray(got&&got.refs)?got.refs:[],figures=Array.isArray(got&&got.figures)?got.figures:[];
   return {refs,figures,stamp:refs.length+':'+figures.length};
  }
  /* The figure and table numbers of a unit's translation that name one of the paper's ("그림 2a", "표 1", "Fig. 3"):
     {start, end, item}. 그림 or 표 inside a word names nothing ("대표 1"); 확장 데이터 or 보충 before 그림 says which
     figures it means. */
  function figSpans(st,u,text,targets){
   const had=st.figs.get(u.key);
   if(had&&had.text===text&&had.stamp===targets.stamp)return had.spans;
   const spans=[];
   if(FIG&&targets.figures.length)try{
    for(const hit of FIG.mentionSpans(text,{tables:true})){
     let start=hit.start,want=hit;
     if(/^[\uac00-\ud7a3]/.test(hit.text)){
      if(/[\uac00-\ud7a3]$/.test(text.slice(0,start)))continue;
      const lead=text.slice(Math.max(0,start-12),start),ext=/확장\s*데이터\s*$/.exec(lead),supp=/(?:보충|보조|추가)\s*(?:자료\s*)?$/.exec(lead);
      if(hit.kind==='figure'&&ext){start-=ext[0].length;want={...hit,group:'extended'};}
      else if(hit.kind==='figure'&&supp){start-=supp[0].length;want={...hit,group:'supp'};}
     }
     const item=FIG.matchMention(targets.figures,want);
     // The panels it names ("그림 4c", "Fig. 2b–d"), so a press opens the figure at that panel.
     let panels=[];if(item&&typeof FIG.mentionPanels==='function')try{panels=FIG.mentionPanels(text,hit,item.number);}catch(e){log(e);}
     if(item)spans.push({start,end:hit.end,item,panels});
    }
   }catch(e){log(e);}
   st.figs.set(u.key,{text,stamp:targets.stamp,spans});
   return spans;
  }
  // A citation's references as a reader sees them pointed at: the first, and how many more.
  function refTitle(refs,numbers){
   const named=refs.filter(r=>r&&numbers.includes(Number(r.num))).sort((a,b)=>a.num-b.num);
   if(!named.length)return '';
   const first=named[0],text=String(first.text||'');
   return '['+first.num+'] '+text.slice(0,110)+(text.length>110?'…':'')+(named.length>1?' (+'+(named.length-1)+')':'');
  }
  /* The words of each box of a layer cut around its links, spans of class sc-lt-ref in a run of class sc-lt-run (one
     item where a box is one flexible line). Made again whole from the box's text each time: on every paint, after
     the boxes are measured, and when the panel has read the references and figures (relink). */
  function decorate(session,st,layer){
   let boxes=[];try{boxes=Array.from(layer.querySelectorAll('.sc-lt-box[data-unit]'));}catch(_){boxes=[];}
   const targets=targetsOf(session);
   try{layer.setAttribute('data-links',targets.stamp);}catch(_){}
   for(const box of boxes){
    try{
     const u=st.unitBy.get(box.getAttribute('data-unit')),text=u?st.texts.get(u.key):'';if(!text)continue;
     const own=String(box.textContent||''),plain=()=>{if(box.querySelector('.sc-lt-ref'))box.textContent=own;};
     const found=st.cites.get(u.key),cites=found&&found.text===text?found.spans:[];
     const figs=figSpans(st,u,text,targets).filter(f=>!cites.some(c=>c.start<f.end&&f.start<c.end));
     if(!own||(!cites.length&&!figs.length)){plain();continue;}
     const from=boxStart(st,u,box,text);if(from<0){plain();continue;}
     const mine=cites.map(c=>({...c,kind:'cite'})).concat(figs.map(f=>({...f,kind:'fig'}))).filter(x=>x.end>from&&x.start<from+own.length).sort((a,b)=>a.start-b.start);
     if(!mine.length){plain();continue;}
     const doc=box.ownerDocument,run=make(doc,'span','sc-lt-run');
     let at=0;
     for(const x of mine){
      const lo=Math.max(0,x.start-from),hi=Math.min(own.length,x.end-from);
      if(lo<at||hi<=lo)continue;
      if(lo>at)run.appendChild(doc.createTextNode(own.slice(at,lo)));
      const link=make(doc,'span','sc-lt-ref',run);
      link.textContent=own.slice(lo,hi);
      linkAttrs(link,x,targets);
      at=hi;
     }
     if(at<own.length)run.appendChild(doc.createTextNode(own.slice(at)));
     box.textContent='';box.appendChild(run);
    }catch(e){log(e);}
   }
  }
  // What a link says: the numbers a citation names and the reference it points at, or the figure and its page.
  function linkAttrs(link,x,targets){
   link.setAttribute('data-kind',x.kind);
   if(x.kind==='cite'){
    link.setAttribute('data-n',x.numbers.join(','));link.setAttribute('data-label',x.label||'');
    if(x.raised)link.setAttribute('data-raised','true');
    const tip=refTitle(targets.refs,x.numbers);if(tip)link.setAttribute('title',tip);
   }else{
    const it=x.item||{};
    link.setAttribute('data-fig',String(it.id||it.label||''));link.setAttribute('data-label',String(it.label||''));
    if(x.panels&&x.panels.length)link.setAttribute('data-panels',x.panels.join(','));
    link.setAttribute('title',String(it.label||'')+(it.page?' · p.'+it.page:'')+' ('+t('클릭: 옆에 보기 · Shift+클릭: 크게 보기')+')');
   }
  }
  // The panel has read the paper's references and figures: the layers drawn before they were in are linked again.
  function relink(session){
   const st=session&&states.get(session);if(!st||st.mode==='off'||!st.target)return 0;
   if(st.mode==='column'){paintColumnSoon(session,st);return 1;}
   const rec=st.recs[st.target];if(!rec)return 0;
   const stamp=targetsOf(session).stamp;let n=0;
   try{for(const layer of Array.from(rec.doc.querySelectorAll('.sc-lt-layer[data-shown]')))if(layer.getAttribute('data-links')!==stamp){decorate(session,st,layer);n++;}}catch(e){log(e);}
   return n;
  }
  // The link under a press: its element, wherever in it the press landed.
  const refAt=evt=>{try{const e=W(evt),n=e&&e.target,el=n&&n.nodeType===3?n.parentNode:n;return el&&typeof el.closest==='function'?el.closest('.sc-lt-ref'):null;}catch(_){return null;}};
  function stopEvent(e){
   try{e.preventDefault();}catch(_){}
   try{e.stopPropagation();}catch(_){}
   try{e.stopImmediatePropagation();}catch(_){}
  }
  function pressDown(st,evt){
   const node=refAt(evt);let e=null;try{e=W(evt);}catch(_){e=null;}
   st.press=node&&e?{node,x:Number(e.clientX)||0,y:Number(e.clientY)||0}:null;
  }
  /* Zotero's PDF view takes a pointerup on its window and goes where its own map says (the original's citation under
     the point, on a translated page other words): a capture on the document comes first, and the press ends here. The
     click after it on the same link is swallowed, or the pointerup after a click that came alone. A drag that ends on a link is a
     selection's, and stays Zotero's. */
  function pressUp(session,st,rec,evt){
   const node=refAt(evt);if(!node||session.destroyed||st.recs[rec.which]!==rec)return;
   let e=null;try{e=W(evt);}catch(_){e=null;}if(!e)return;
   // The other button (Ctrl with a click on a Mac) is Zotero's menu, not a press of the link.
   if(e.button||(e.ctrlKey&&typeof ctx.isMac==='function'&&ctx.isMac())){st.press=null;return;}
   if(e.type==='pointerup'){
    const down=st.press;st.press=null;
    if(down&&(Math.abs((Number(e.clientX)||0)-down.x)>5||Math.abs((Number(e.clientY)||0)-down.y)>5))return;
   }
   const now=Date.now(),last=st.pressed;
   if(last&&last.node===node&&now-last.at<700){stopEvent(e);return;}
   st.pressed={node,at:now};stopEvent(e);
   const r=rectOf(node),box=node.closest('.sc-lt-box');
   const info={kind:node.getAttribute('data-kind')||'',which:rec.which,unit:box?box.getAttribute('data-unit')||'':'',label:node.getAttribute('data-label')||'',
    numbers:String(node.getAttribute('data-n')||'').split(',').map(Number).filter(n=>n>0),fig:node.getAttribute('data-fig')||'',
    panels:String(node.getAttribute('data-panels')||'').split(',').filter(Boolean),
    rect:r?{left:r.left,top:r.top,right:r.right,bottom:r.bottom}:null,shift:!!(e.shiftKey||e.metaKey||e.ctrlKey)};
   try{if(typeof ctx.openLink==='function')ctx.openLink(session,info);}catch(error){log(error);}
  }

  /* ---- 번역 열, the page's translation as running text beside the paper ------------------- */
  // The body the panel made for the column, in the reader's own document; null without one.
  const columnBody=session=>{try{return typeof ctx.columnBody==='function'?ctx.columnBody(session)||null:null;}catch(_){return null;}};
  // Whether the page the reader stays on is translated without a press (the column's 머문 쪽 자동 번역, on unless turned off).
  const columnAuto=session=>{try{return typeof ctx.columnAuto==='function'?ctx.columnAuto(session)!==false:true;}catch(_){return true;}};
  // Whether the column shows the captions of the page before its text (the column's 그림·표 캡션 맨 위로, off unless turned on).
  const captionsUp=session=>{try{return typeof ctx.columnCaptions==='function'&&ctx.columnCaptions(session)===true;}catch(_){return false;}};
  // The page the reader is on, from 0: the page number pdf.js shows in Zotero's toolbar.
  function pageNow(rec){
   try{const n=Number(rec.pv.currentPageNumber);if(Number.isInteger(n)&&n>=1)return n-1;}catch(_){}
   try{const seen=visiblePages(geometry(rec),viewBox(rec));if(seen.current>=1)return seen.current-1;}catch(_){}
   return 0;
  }
  // 모든 페이지: the next page, from the one it began on round to the first and on, with a paragraph still to translate.
  function nextAll(st,total){
   for(let k=0;k<total;k++){
    const n=((st.allFrom+k)%total)+1;
    if((st.byPage.get(n-1)||[]).some(u=>!st.texts.has(u.key)&&!st.failed.has(u.key)))return n;
   }
   return 0;
  }
  // The column's body, with its own listeners (taken off with the column, unhostColumn).
  function hostColumn(session,st){
   unhostColumn(st);
   const body=columnBody(session);if(!body)return;
   const c={body,page:-1,frame:null,offs:[]};
   const on_=(type,fn)=>{try{body.addEventListener(type,fn,false);c.offs.push(()=>body.removeEventListener(type,fn,false));}catch(e){log(e);}};
   on_('mousemove',evt=>columnHover(session,st,evt));
   on_('mouseleave',()=>clearLink(st));
   // The reader moving the column: it does not follow the paper meanwhile (followColumn).
   for(const type of ['wheel','touchmove','keydown','pointerdown'])on_(type,()=>{c.userAt=Date.now();});
   on_('click',evt=>columnPress(session,st,evt));
   on_('keydown',evt=>{let e=null;try{e=W(evt);}catch(_){}if(e&&(e.key==='Enter'||e.key===' ')&&refIn(e.target))columnPress(session,st,evt);});
   st.col=c;
   paintColumnSoon(session,st);
  }
  function unhostColumn(st){
   const c=st.col;if(!c)return;
   for(const off of c.offs)try{off();}catch(_){}
   if(c.frame)cancelTimer(st,c.frame);
   try{c.body.replaceChildren();c.body.removeAttribute('data-page');}catch(_){}
   st.col=null;
  }
  // The reader turned the page: the column shows the new one, sent once the reader stays on it.
  function turnColumn(session,st){
   const c=st.col,rec=st.recs[st.target];if(!c||!rec||pageNow(rec)===c.page)return;
   clearLink(st);paintColumnSoon(session,st);settleSoon(session,st);emit(session,st);
  }
  function paintColumnSoon(session,st){
   const c=st.col;if(!c||c.frame)return;
   c.frame=frame(st,hostWin(session),()=>{if(st.col!==c)return;c.frame=null;paintColumn(session,st);});
  }
  /* The paragraphs of a page as the column shows them: {units, plans, up}. In reading order, or with the captions of the
     figures and tables first (captionsUp), each with the block that goes on from it: a reader of the text alone finds
     them at the top. `plans`: the panels each caption names (capPlan), by unit. `up`: how many of the units are captions put first. */
  function columnUnits(session,st,index){
   const units=st.byPage.get(index)||[],plans=new Map();let cap=null;
   for(const u of units){
    // A caption's panels, as its original names them (and the caption right before it, which it may go on).
    let plan=null;if(u.type==='caption')try{plan=capPlan(u,cap);}catch(e){log(e);}
    if(plan)plans.set(u.key,plan);
    cap=plan;
   }
   if(!captionsUp(session))return {units,plans,up:0};
   const lifted=new Set();
   for(const u of units){const p=plans.get(u.key);if(p&&(p.label||(p.from&&lifted.has(p.from))))lifted.add(u.key);}
   return {units:units.filter(u=>lifted.has(u.key)).concat(units.filter(u=>!lifted.has(u.key))),plans,up:lifted.size};
  }
  /* The column's paragraphs changed for `out`. One that says the same already is left where it is, and with it the words
     the reader has selected there, or is selecting: the column is drawn again each time a translation arrives or the
     paper has been scrolled, and a paragraph taken out, even to be put back, lets go of its selection. */
  function putColumn(body,out){
   const name=n=>n.getAttribute('data-unit')||n.className,had=new Map(Array.from(body.children).map(n=>[name(n),n]));
   const next=out.map(n=>{const old=had.get(name(n));return old&&old.isEqualNode(n)?old:n;}),stay=new Set(next);
   for(const n of Array.from(body.childNodes))if(!stay.has(n))n.remove();
   next.forEach((n,i)=>{const there=body.childNodes[i]||null;if(there!==n)body.insertBefore(n,there);});
  }
  /* The page's paragraphs: a translation as its sentences, a paragraph on its way as grey lines, one
     not asked for (or that failed) as its original, greyed. A heading stays a heading. The words the column was
     scrolled to stay in place while translations come in; another page starts at its top. */
  function paintColumn(session,st){
   const c=st.col,rec=st.recs[st.target];if(!c||!rec)return;
   const body=c.body,doc=body.ownerDocument;if(!doc)return;
   const index=pageNow(rec),turned=index!==c.page,keep=turned?0:Number(body.scrollTop)||0;
   clearLink(st);
   const {units,plans,up}=columnUnits(session,st,index),targets=targetsOf(session),auto=(columnAuto(session)||st.all)&&!st.halted&&!st.stopped;
   const out=[];let todo=0;
   for(const u of units){
    const text=st.texts.get(u.key),node=make(doc,u.type==='heading'?'h3':'p','sc-tc-p');
    node.setAttribute('data-unit',u.key);node.setAttribute('data-type',String(u.type||'paragraph'));
    const pages=[...(st.pagesOf.get(u.key)||[])];
    if(pages.length&&Math.min(...pages)<index)node.setAttribute('data-cont','true');
    const plan=plans.get(u.key)||null;
    if(up&&out.length===up-1&&units.length>up)node.setAttribute('data-up','last');
    if(text){
     node.setAttribute('data-state','done');if(st.lang)node.setAttribute('lang',st.lang);
     try{fillUnit(st,u,node,text,targets,plan);}catch(e){log(e);node.textContent=text;}
     // Its first box goes on with the last panel of the caption just before it: the two are drawn as one.
     const prev=out[out.length-1],carry=node.getAttribute('data-carry');
     if(carry&&plan&&prev&&prev.getAttribute('data-unit')===plan.from&&lastPanel(prev)===carry)prev.setAttribute('data-goes-on','true');
    }else if(pending(st,u)||(auto&&!st.failed.has(u.key))){
     node.setAttribute('data-state',pending(st,u)?'pending':'wait');node.setAttribute('aria-busy','true');
     const n=Math.max(1,Math.min(6,Math.ceil(String(u.text||'').length/SKELETON_CHARS)));
     for(let i=0;i<n;i++)make(doc,'span','sc-tc-skel',node);
    }else{
     node.setAttribute('data-state',st.failed.has(u.key)?'failed':'todo');node.textContent=u.text;
     if(!st.failed.has(u.key))todo++;
    }
    out.push(node);
   }
   if(!units.length){const note=make(doc,'p','sc-tc-note');note.textContent=t('이 쪽에는 번역할 본문이 없습니다.');out.push(note);}
   else if(todo){
    // Not translated by itself (머문 쪽 자동 번역 off, or a run stopped): one press for this page.
    const bar=make(doc,'div','sc-tc-ask');
    // Why it stopped is said once, in the column's foot (reader-assist.js paintColumnHead).
    make(doc,'span','sc-tc-ask-text',bar).textContent=t('이 쪽은 아직 번역하지 않았습니다.');
    const b=make(doc,'button','sc-tc-ask-btn',bar);b.setAttribute('type','button');b.setAttribute('data-opens','ai');
    b.textContent=t('이 쪽 번역');b.addEventListener('click',evt=>{stopEvent(evt);translatePage(session);},false);
    out.unshift(bar);
   }
   putColumn(body,out);
   body.setAttribute('data-page',String(index+1));
   c.page=index;
   try{body.scrollTop=keep;}catch(_){}
   if(turned)emit(session,st);
  }
  /* A paragraph's translation, sentence by sentence (.sc-tc-s, data-s its index), its links inside them. A caption is
     cut into boxes (capBoxes), a panel of it to a box; a sentence that runs from one box into the next is put in both,
     its parts keeping its index. */
  function fillUnit(st,u,node,text,targets,plan=null){
   const doc=node.ownerDocument,tr=transOf(st,u),spans=tr?tr.spans:[[0,text.length]];
   const found=st.cites.get(u.key),cites=found&&found.text===text?found.spans:[];
   const figs=figSpans(st,u,text,targets).filter(f=>!cites.some(c=>c.start<f.end&&f.start<c.end));
   const links=cites.map(c=>({...c,kind:'cite'})).concat(figs.map(f=>({...f,kind:'fig'}))).sort((a,b)=>a.start-b.start);
   const lay=capLayout(plan,text),boxes=lay?capBoxes(doc,node,text,lay):[{start:0,end:text.length,el:node}];
   const letters=lay?lay.letters.filter(c=>!links.some(x=>x.start<c.end&&c.start<x.end)):[];
   const marks=letters.length?links.concat(letters).sort((a,b)=>a.start-b.start):links;
   // The words from a to b, in the boxes they fall in: as the parts of sentence j, or (j null) as the words between two.
   const put=(a,b,j)=>{
    for(const box of boxes){
     const lo=Math.max(a,box.start),hi=Math.min(b,box.end);if(hi<=lo)continue;
     if(j==null){box.el.appendChild(doc.createTextNode(text.slice(lo,hi)));continue;}
     const s=make(doc,'span','sc-tc-s',box.el);s.setAttribute('data-s',String(j));
     let k=lo;
     for(const x of marks){
      const l=Math.max(lo,x.start),h=Math.min(hi,x.end);if(h<=l||l<k)continue;
      if(l>k)s.appendChild(doc.createTextNode(text.slice(k,l)));
      if(x.kind==='letter')make(doc,'b',x.hung?'sc-tc-pl':'sc-tc-pm',s).textContent=text.slice(l,h);
      else{
       const link=make(doc,'span','sc-tc-ref',s);link.textContent=text.slice(l,h);link.setAttribute('role','link');link.setAttribute('tabindex','-1');
       linkAttrs(link,x,targets);
      }
      k=h;
     }
     if(k<hi)s.appendChild(doc.createTextNode(text.slice(k,hi)));
    }
   };
   let at=0;
   spans.forEach(([a,b],j)=>{put(at,a,null);put(a,b,tr?j:-1);at=b;});
   put(at,text.length,null);
   if(!lay)return;
   node.setAttribute('data-sheet','true');
   const count=lay.panels.length+(lay.carry?1:0);if(count)node.setAttribute('data-panels',String(count));
   if(lay.carry)node.setAttribute('data-carry',lay.carry);
  }
  /* A caption in the column is a sheet of a notepad (reader-assist.css): the title of a figure or a table on its head,
     and what the caption says on ruled lines, each panel it names on lines of its own.
     Its original says which panels it names (reader-figures.js captionPanels), however it names them: before their words
     ("(a) A sphere", "a, A sphere") or behind them ("glass (a) and quartz (b)"). A caption without a label of its own is
     one when it names two at least, or when it comes right after a caption whose panels it goes on with (Zotero cuts a
     legend set in two columns into two blocks). The translation is cut where it names the panels its original names,
     two at least; one that names fewer keeps the title and its words as one. */
  const TITLE_MAX=240;
  function capPlan(u,prev){
   if(!FIG||typeof FIG.captionPanels!=='function')return null;
   const text=String(u.text||''),label=!!PSt.captionLabel(text);
   if(label&&!PSt.isCaption(text))return null;
   const carry=prev&&prev.last&&!label?prev.last:'',{panels,mentions}=FIG.captionPanels(text,{after:carry});
   const letters=new Set();for(const m of panels.concat(mentions))for(const x of m.letters)letters.add(x.toLowerCase());
   if(!label&&!carry&&letters.size<2)return null;
   return {key:u.key,from:carry?prev.key:'',carry,label,letters,last:panels.length?panels[panels.length-1].letters.slice(-1)[0]:carry};
  }
  /* How the translation of a caption is set: {panels, letters, carry, title}, or null to show it as running text.
     `letters`: the panels' letters in the words, in bold: hung in the margin where they begin a panel's words. */
  function capLayout(plan,text){
   if(!plan)return null;
   const found=FIG.captionPanels(text,{after:plan.carry,letters:plan.letters});
   if(plan.carry?plan.letters.size&&!found.panels.length:!plan.label&&found.panels.length<2)return null;
   const panels=plan.carry||found.panels.length>1?found.panels:[],first=panels.length?panels[0].from:text.length;
   const letters=panels.filter(p=>p.at>=0).map(p=>({start:p.at,end:p.mark,kind:'letter',hung:p.from===p.at}));
   // Letters behind their words: those of a panel that has none before them, or of a caption that names all of them so.
   const behind=panels.length?m=>panels.some((p,i)=>p.at<0&&m.at>=p.from&&(i+1===panels.length||m.at<panels[i+1].from)):()=>plan.letters.has('a')&&plan.letters.has('b');
   for(const m of found.mentions)if(behind(m))letters.push({start:m.at,end:m.end,kind:'letter',hung:false});
   return {panels,letters,carry:plan.carry&&text.slice(0,first).trim()?plan.carry.toLowerCase():'',title:plan.label?titleEnd(text,first):0};
  }
  /* Where the title of a caption ends, before `first`, where its first panel begins: its first sentence after its label
     ("Fig. 1 |"), or the label alone for a sentence longer than a title. */
  function titleEnd(text,first){
   const {head,end}=FIG.captionTitle(text),at=end<=TITLE_MAX||first<=TITLE_MAX?Math.min(end,first):Math.min(head,first);
   return text.slice(0,at).replace(/\s+$/,'').length;
  }
  // The boxes of a caption, made in its node: [{start, end, el}] from its first word to its last.
  function capBoxes(doc,node,text,lay){
   const out=[],{panels,title}=lay,first=panels.length?panels[0].from:text.length;
   if(lay.carry)out.push({start:0,end:first,el:panelBox(doc,node,[lay.carry])});
   else if(text.slice(0,first).trim()){
    const lead=title>0||panels.length?make(doc,'span','sc-tc-cap-lead',node):null;
    if(title>0)out.push({start:0,end:title,el:make(doc,'strong','sc-tc-cap-title',lead)});
    // What stands between the title and the first panel is in the head too; without panels it is the caption's words.
    if(panels.length||!text.slice(title).trim())out.push({start:title,end:first,el:lead});
    else out.push({start:title,end:first,el:make(doc,'span','sc-tc-cap-rest',node)});
   }else out.push({start:0,end:first,el:node});
   const brackets=lay.letters.length>0&&/[(\uff08]/.test(text[lay.letters[0].start]);
   panels.forEach((p,i)=>{
    const el=panelBox(doc,node,p.letters);
    // Its words do not begin with its letters: the margin names them.
    if(p.from!==p.at)el.setAttribute('data-mark',marginLetters(p.letters,brackets));
    out.push({start:p.from,end:i+1<panels.length?panels[i+1].from:text.length,el});
   });
   return out;
  }
  // A panel's box: its letters (data-panel, "c" or "b,c").
  function panelBox(doc,node,letters){
   const el=make(doc,'span','sc-tc-panel',node);
   el.setAttribute('data-panel',letters.map(x=>x.toLowerCase()).join(','));
   return el;
  }
  // Letters as the margin writes them: "c", "b, d", "c\u2013e", in brackets when the caption puts them in brackets.
  function marginLetters(letters,brackets){
   const run=letters.length>2&&letters.every((x,i)=>!i||x.charCodeAt(0)===letters[i-1].charCodeAt(0)+1);
   const say=run?letters[0]+'\u2013'+letters[letters.length-1]:letters.join(', ');
   return brackets?'('+say+')':say;
  }
  // The letter of the last panel of a caption's node, '' when it does not end with a panel.
  const lastPanel=n=>{const el=n&&n.lastElementChild;return el&&el.classList&&el.classList.contains('sc-tc-panel')?String(el.getAttribute('data-panel')||'').split(',').pop():'';};
  const refIn=n=>{try{const el=n&&n.nodeType===3?n.parentNode:n;return el&&typeof el.closest==='function'?el.closest('.sc-tc-ref'):null;}catch(_){return null;}};
  // The sentence of the column under the pointer: {u, o, t}, o the original's index in the unit and t the translation's.
  function columnAt(st,n){
   let s=null;try{const el=n&&n.nodeType===3?n.parentNode:n;s=el&&typeof el.closest==='function'?el.closest('.sc-tc-s'):null;}catch(_){s=null;}
   if(!s)return null;
   const p=s.closest('[data-unit]'),u=p?st.unitBy.get(p.getAttribute('data-unit')):null;if(!u)return null;
   const j=Number(s.getAttribute('data-s'));if(!Number.isInteger(j)||j<0)return null;
   const tr=transOf(st,u);if(!tr)return null;
   return {u,o:tr.pair.ba[j],t:j};
  }
  function columnHover(session,st,evt){
   if(st.mode!=='column'||session.destroyed||!st.col)return;
   let e=null;try{e=W(evt);}catch(_){e=null;}
   if(!e||Number(e.buttons)){clearLink(st);return;}
   const hit=columnAt(st,e.target),L=linkOf(st),key=hit?hit.u.key+'#'+hit.o+'#'+hit.t:'';
   if(key&&key===L.key&&L.hot.length&&L.marks.concat(L.hot).every(m=>{try{return !!m.isConnected;}catch(_){return false;}}))return;
   if(!key&&!L.key)return;
   clearLink(st);
   if(!hit)return;
   L.key=key;
   try{if(hit.o>=0)markOrig(session,st,hit.u,hit.o);markColumn(st,hit.u,hit.t);}catch(err){log(err);}
  }
  /* The column's sentence, marked as its original is on the paper. `follow`: the pointer is on the paper,
     and the column brings the sentence into sight (followColumn). */
  function markColumn(st,u,j,follow=false){
   const c=st.col;if(!c||!(j>=0))return;
   // A sentence of a caption may run over two panels' boxes, in two parts.
   let parts=[];try{parts=Array.from(c.body.querySelectorAll('[data-unit="'+u.key+'"] .sc-tc-s[data-s="'+j+'"]'));}catch(_){parts=[];}
   if(!parts.length)return;
   for(const n of parts){n.setAttribute('data-hot','true');linkOf(st).hot.push(n);}
   if(follow)try{followColumn(st,parts[0]);}catch(e){log(e);}
  }
  /* The column follows the pointer on the paper. The translation of the sentence pointed at, when it is out of
     the column's sight, is brought into it a third of the way down (its top, for one taller than that), smoothly
     unless the reader asked for less motion. A sentence in sight stays where it is, and the column is left alone
     while the reader moves it (a wheel, a touch, a key or a press in it, FOLLOW_REST ms). */
  const FOLLOW_REST=1500,FOLLOW_MARGIN=24;
  function followColumn(st,n){
   const c=st.col;if(!c||!n)return;
   if(c.userAt&&Date.now()-c.userAt<FOLLOW_REST)return;
   const body=c.body,box=rectOf(body),r=rectOf(n);if(!box||!r||!(box.height>0))return;
   const margin=Math.min(FOLLOW_MARGIN,box.height/6);
   if(r.top>=box.top+margin&&r.bottom<=box.bottom-margin)return;
   const now=Number(body.scrollTop)||0,max=Math.max(0,(Number(body.scrollHeight)||0)-(Number(body.clientHeight)||box.height));
   const top=Math.round(Math.max(0,Math.min(max,now+(r.top-box.top)-Math.max(margin,(box.height-r.height)/3))));
   if(Math.abs(top-now)<2)return;
   let calm=false;try{const w=body.ownerDocument.defaultView;calm=!!(w&&typeof w.matchMedia==='function'&&w.matchMedia('(prefers-reduced-motion: reduce)').matches);}catch(_){calm=false;}
   try{if(typeof body.scrollTo==='function'){body.scrollTo({top,behavior:calm?'auto':'smooth'});return;}}catch(_){}
   body.scrollTop=top;
  }
  // A citation or a figure number of the column, pressed: the panel answers it as one of the original's.
  function columnPress(session,st,evt){
   let e=null;try{e=W(evt);}catch(_){e=null;}if(!e)return;
   const node=refIn(e.target);if(!node)return;
   stopEvent(e);
   const r=rectOf(node),p=node.closest('[data-unit]');
   const info={kind:node.getAttribute('data-kind')||'',which:'column',unit:p?p.getAttribute('data-unit')||'':'',label:node.getAttribute('data-label')||'',
    numbers:String(node.getAttribute('data-n')||'').split(',').map(Number).filter(n=>n>0),fig:node.getAttribute('data-fig')||'',
    panels:String(node.getAttribute('data-panels')||'').split(',').filter(Boolean),
    rect:r?{left:r.left,top:r.top,right:r.right,bottom:r.bottom}:null,shift:!!(e.shiftKey||e.metaKey||e.ctrlKey)};
   try{if(typeof ctx.openLink==='function')ctx.openLink(session,info);}catch(error){log(error);}
  }
  // The column's page as it stands: what is shown, of how many pages, and how much of it (and of every page) is translated.
  function columnInfo(st){
   const rec=st.mode==='column'?st.recs[st.target]:null;if(!rec)return null;
   const index=pageNow(rec),units=st.byPage.get(index)||[];
   let pages=0,done=0;
   for(const list of st.byPage.values()){if(!list.length)continue;pages++;if(list.every(u=>st.texts.has(u.key)||st.failed.has(u.key)))done++;}
   return {page:index+1,pages:pageCount(rec),units:units.length,done:units.filter(u=>st.texts.has(u.key)).length,all:!!st.all&&!st.stopped&&!st.halted,allDone:done,allPages:pages};
  }
  // '이 쪽 번역': the page the reader is on, now (a stop or a failure before is let go).
  function translatePage(session){
   const st=session&&states.get(session);if(!st||st.mode!=='column'||!st.target||st.attaching)return false;
   const rec=st.recs[st.target];if(!rec)return false;
   st.stopped=false;st.halted=false;st.error='';
   const index=pageNow(rec);for(const u of st.byPage.get(index)||[])st.failed.delete(u.key);
   want(session,st,[index+1]);emit(session,st);paintColumnSoon(session,st);
   return true;
  }
  // 모든 페이지 시작: from the page the reader is on to the end, then the pages before it, a page a batch.
  function translateAllPages(session){
   const st=session&&states.get(session);if(!st||st.mode!=='column'||!st.target||st.attaching)return false;
   const rec=st.recs[st.target];if(!rec)return false;
   Object.assign(st,{stopped:false,halted:false,error:'',all:true,allFrom:pageNow(rec)});st.failed.clear();
   want(session,st,[st.allFrom+1]);emit(session,st);paintColumnSoon(session,st);
   return true;
  }
  // After the panel picked another translator (다른 번역기로 이어서): what was left goes on.
  function resume(session){
   const st=session&&states.get(session);if(!st||st.mode==='off'||st.attaching)return false;
   Object.assign(st,{stopped:false,halted:false,error:''});st.failed.clear();
   requeue(session,st);emit(session,st);paintColumnSoon(session,st);
   return true;
  }
  /* 이 쪽 다시 번역: each paragraph of the page asked for again past the cache, one at a time, the translation shown
     standing until its new one is in. A run like the others: 중지 ends it. */
  async function retranslatePage(session){
   const st=session&&states.get(session);if(!st||st.mode!=='column'||!st.target||st.run||st.attaching||probe(session))return false;
   const rec=st.recs[st.target];if(!rec)return false;
   const index=pageNow(rec),units=(st.byPage.get(index)||[]).slice(0,CAP);if(!units.length)return false;
   const service=serviceOf(session);if(!service||typeof service.translateOne!=='function')return false;
   let provider=null;
   try{if(typeof service.pickProvider==='function')provider=service.pickProvider(typeof ctx.trProvider==='function'?ctx.trProvider(session):undefined)||null;}catch(e){log(e);}
   if(!provider){halt(session,st,t('번역기가 없습니다. 설정 → 번역·AI에서 DeepL 키를 넣으세요.'));return false;}
   const gen=st.gen,run={token:newToken(),keys:new Set(units.map(u=>u.key)),page:index+1};
   Object.assign(st,{run,error:'',idle:'',stopped:false,halted:false});
   emit(session,st);
   let failure=null;
   try{
    for(const u of units){
     if(run.token.cancelled||stale(session,st,gen))break;
     const r=await service.translateOne({id:'lt:'+u.key,text:u.text},{provider,force:true,signal:run.token});
     if(stale(session,st,gen))return false;
     if(r&&typeof r.text==='string'&&r.text.trim())got(session,st,u,r.text.trim());
    }
   }catch(error){failure=error;}
   finally{if(st.run===run)st.run=null;}
   if(stale(session,st,gen))return false;
   if(failure&&!run.token.cancelled&&failure.code!=='cancelled')halt(session,st,describe(failure)||t('번역하지 못했습니다.'));
   else if(run.token.cancelled||(failure&&failure.code==='cancelled'))st.stopped=true;
   repaint(session,st,[index]);emit(session,st);
   return !failure;
  }
  // The column drawn again from its top, after the order of its paragraphs changed (그림·표 캡션 맨 위로).
  function reorder(session){
   const st=session&&states.get(session);if(!st||!st.col)return false;
   st.col.page=-1;paintColumnSoon(session,st);
   return true;
  }
  /* The column's page as it is shown, original and translation by paragraph (복사), and every translated paragraph of the paper with
     the heading it stands under and its first page (노트로 저장): {id, heading, page, text, translation}. */
  function pageTexts(session){
   const st=session&&states.get(session),rec=st&&st.mode==='column'?st.recs[st.target]:null;if(!rec)return [];
   return columnUnits(session,st,pageNow(rec)).units.map(u=>({id:u.key,type:u.type||'paragraph',text:u.text,translation:st.texts.get(u.key)||''}));
  }
  function translated(session,pageBase=1){
   const st=session&&states.get(session);if(!st)return [];
   const out=[];let heading='';
   for(const u of st.units){
    const tr=st.texts.get(u.key),pages=[...(st.pagesOf.get(u.key)||[])];
    if(u.type==='heading'){heading=u.text;if(!tr)continue;}
    if(!tr)continue;
    out.push({id:u.key,heading:u.type==='heading'?'':heading,page:pages.length?Math.min(...pages)+pageBase:null,text:u.text,translation:tr});
   }
   return out;
  }

  /* ---- the floating control, in the translated view's own document ------------------------------ */
  /* The control's buttons are icons with their words in title and aria-label. */
  const SVG_NS='http://www.w3.org/2000/svg';
  const ICONS={expand:'M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9',split:'M2.5 3.5h11v9h-11zM8 3.5v9',close:'M4.5 4.5l7 7M11.5 4.5l-7 7',stop:'M5 5h6v6H5z',
   // A page with a column of lines at its end, the translation column.
   column:'M2.5 3.5h11v9h-11zM9.5 3.5v9M11 6.2h1M11 8h1M11 9.8h1'};
  function glyph(doc,kind){
   const svg=doc.createElementNS(SVG_NS,'svg');svg.setAttribute('viewBox','0 0 16 16');svg.setAttribute('aria-hidden','true');svg.setAttribute('focusable','false');
   const path=doc.createElementNS(SVG_NS,'path');path.setAttribute('d',ICONS[kind]||'');path.setAttribute('fill',kind==='stop'?'currentColor':'none');
   path.setAttribute('stroke','currentColor');path.setAttribute('stroke-width','1.5');path.setAttribute('stroke-linecap','round');path.setAttribute('stroke-linejoin','round');
   svg.appendChild(path);return svg;
  }
  function press(doc,parent,kind,label,mark,value){
   const b=make(doc,'button','sc-lt-'+kind,parent);b.setAttribute('type','button');b.setAttribute(mark,value);
   b.setAttribute('title',label);b.setAttribute('aria-label',label);b.appendChild(glyph(doc,kind));return b;
  }
  function control(session,st,rec){
   try{
    const doc=rec.doc,host=doc.body||doc.documentElement;if(!host)return;
    // Outside #viewerContainer, where a press starts no selection or annotation of Zotero's.
    const root=make(doc,'div','sc-lt-ctl');root.setAttribute('role','group');root.setAttribute('aria-label',t('레이아웃 번역'));
    make(doc,'span','sc-lt-name',root).textContent=t('레이아웃 번역');
    const line=make(doc,'span','sc-lt-status',root);line.setAttribute('role','status');
    const halt_=press(doc,root,'stop',t('번역 중지'),'data-safe','view');
    // Back to the panel's translation column beside the paper, when the panel offers one.
    const column_=typeof ctx.openColumn==='function'?press(doc,root,'column',t('번역 열로 보기'),'data-opens','ai'):null;
    // The other view: from side by side the translation alone, large; from there back beside the original. It may start
    // translating the pages on screen.
    const view=press(doc,root,'expand',t('번역만 크게 보기'),'data-opens','ai');
    const off=press(doc,root,'close',t('번역 닫기: 원본으로 돌아갑니다'),'data-safe','view');
    const later_=fn=>()=>{Promise.resolve().then(fn).catch(log);};
    // A press: what it could not do is said where the reader will see it (the panel opens for it).
    listen(rec,view,'click',later_(()=>setMode(session,st.mode==='only'?'side':'only',{byPress:true})));
    listen(rec,halt_,'click',()=>stop(session));
    listen(rec,off,'click',later_(()=>setMode(session,'off')));
    if(column_)listen(rec,column_,'click',later_(()=>ctx.openColumn(session)));
    host.appendChild(root);
    st.ctl={root,view,line,halt:halt_,off,kind:'expand'};
    paintControl(st);
   }catch(e){log(e);}
  }
  function lineOf(st){
   if(st.attaching)return st.mode==='side'?t('분할 화면을 여는 중…'):t('준비하는 중…');
   if(st.run)return T('{0}쪽 번역 중…',st.run.page);
   if(st.error)return st.error;
   if(st.stopped)return t('중지했습니다.');
   return st.notice||st.idle||'';
  }
  function paintControl(st){
   const c=st.ctl;if(!c)return;
   try{
    // The button names the view it goes to: the translation alone (expand), or beside the original again (split).
    const kind=st.mode==='only'?'split':'expand';
    if(c.kind!==kind){
     const label=kind==='split'?t('원문과 나란히 보기'):t('번역만 크게 보기');
     c.view.setAttribute('class','sc-lt-'+kind);c.view.setAttribute('title',label);c.view.setAttribute('aria-label',label);
     c.view.replaceChildren(glyph(c.root.ownerDocument,kind));c.kind=kind;
    }
    c.line.textContent=lineOf(st);c.line.setAttribute('data-error',st.error?'true':'false');
    c.root.setAttribute('data-error',st.error?'true':'false');
    c.halt.hidden=!st.run;
    c.root.setAttribute('aria-busy',st.attaching||st.run?'true':'false');
   }catch(_){}
  }
  /* byPress: this attach was asked for by a press (the panel's tile or toolbar button, or this control), so a failure is
     said where the reader will see it; one the module started itself (a reload, another target language) is only
     noted. errorCode 'structure': the paper's structure could not be had, which the panel can say more about. */
  const snapshot=st=>({mode:st.mode,running:!!st.run,done:st.texts.size,total:st.units.length,page:st.run?st.run.page:null,column:columnInfo(st),line:lineOf(st),halted:!!st.halted,
   error:st.error||'',errorCode:st.errorCode||'',byPress:!!st.byPress,notice:st.notice||'',openedSplit:!!st.openedSplit,attaching:!!st.attaching,stopped:!!st.stopped});
  function emit(session,st){
   paintControl(st);
   if(typeof ctx.onStatus==='function')try{ctx.onStatus(session,snapshot(st));}catch(e){log(e);}
  }

  /* ---- modes ------------------------------------------------------------------------------------ */
  // The paper's units, and what the cache already holds for them: shown without a request.
  async function load(session,st){
   let sdt=null;
   try{sdt=typeof ctx.sdtNow==='function'?ctx.sdtNow(session):null;}catch(_){}
   if(!sdt)try{sdt=typeof ctx.sdt==='function'?await ctx.sdt(session):null;}catch(e){log(e);sdt=null;}
   if(!sdt)return false;
   let units=Array.isArray(sdt.units)?sdt.units:null;
   if(!units&&sdt.structure)try{units=PSt.translationUnits(sdt.structure);}catch(e){log(e);}
   if(!units||!units.length)return false;
   st.units=units;st.byPage=new Map();st.pagesOf=new Map();
   st.structure=sdt.structure||null;st.unitBy=new Map(units.map(u=>[u.key,u]));st.link=null;
   for(const u of units){
    const pages=new Set();
    for(const part of u.parts||[])for(const r of part.rects||[])if(Array.isArray(r)&&Number.isInteger(r[0])&&r[0]>=0)pages.add(r[0]);
    st.pagesOf.set(u.key,pages);
    for(const i of pages){const list=st.byPage.get(i);if(list)list.push(u);else st.byPage.set(i,[u]);}
   }
   st.texts=new Map();st.boxes=new Map();st.fit=new Map();st.fitted=new Set();st.pitch=new Map();st.flow=new Map();st.fitW=new Map();st.looks=new Map();st.looking=new Set();st.faces=new Map();
   st.marks=new Map();st.cites=new Map();st.figs=new Map();
   const service=serviceOf(session);
   st.code=targetCode(session);st.wants=wantsOf(session);
   st.lang=st.code?({'ZH-HANS':'zh-Hans','ZH-HANT':'zh-Hant','PT-BR':'pt-BR','PT-PT':'pt-PT','EN-GB':'en-GB','EN-US':'en-US'}[st.code]||st.code.slice(0,2).toLowerCase()):'';
   try{
    const found=service&&typeof service.resolved==='function'?service.resolved(units.map(u=>({id:'lt:'+u.key,text:u.text}))):null;
    if(found&&typeof found.get==='function')for(const u of units){const hit=found.get('lt:'+u.key);if(hit&&typeof hit.text==='string'&&hit.text.trim())st.texts.set(u.key,accept(st,u,hit.text.trim()));}
   }catch(e){log(e);}
   return true;
  }
  /* A pane's view loaded and its pages laid out. The wait ends at once when the view leaves its pane (the reader closed
     or replaced it) or `gone` says so. */
  async function ready(session,st,gen,which,view,gone){
   const v=W(view);if(!v)return false;
   const left=()=>!inPane(session,which,v)||!!(gone&&gone());
   let init=null;try{init=v.initializedPromise;}catch(_){}
   if(!await within(session,st,init,INIT_WAIT,left)||stale(session,st,gen))return false;
   let pages=null;
   try{const win=W(v._iframeWindow),app=win&&W(win.PDFViewerApplication),pv=app&&W(app.pdfViewer);if(!pv)return false;pages=pv.pagesPromise;}catch(_){return false;}
   return await within(session,st,pages,INIT_WAIT,left)&&!stale(session,st,gen);
  }
  async function enterSide(session,st,gen){
   const ir=core(session);
   if(!ir)return fail(session,st,gen,t('분할 화면을 열지 못했습니다.'));
   let split=null;try{split=ir.splitType;}catch(_){}
   const second=()=>{try{return ir._secondaryView||null;}catch(_){return null;}};
   // A split the reader already has is used as it is (vertical or horizontal). One this module opens is known by the
   // pane it made: the split is this module's to close only while that pane is in it. An attach the module began by
   // itself (after a reload, another target language) opens none: a split gone by then was closed by the reader.
   if(!split){
    if(st.follow){disown(st);return quit(session,st,gen,t('분할 화면이 닫혀 레이아웃 번역을 껐습니다.'));}
    // The zoom the reader has now is what closing this split puts back (closeSplit).
    st.before=zoomOf(session);
    try{if(typeof ir.toggleVerticalSplit!=='function')throw new Error('toggleVerticalSplit is missing');ir.toggleVerticalSplit(true);st.openedSplit=true;own(session,st,second());}
    catch(e){log(e);st.before=null;return fail(session,st,gen,t('분할 화면을 열지 못했습니다.'));}
   }
   // Zotero makes the second view at once and loads its pdf.js a moment later.
   let view=null;
   for(let waited=0;;waited+=POLL){
    view=second();
    if(view||waited>=VIEW_WAIT||stale(session,st,gen))break;
    await pause(session,st,POLL);
   }
   if(stale(session,st,gen))return;
   if(!view)return fail(session,st,gen,t('분할 화면을 열지 못했습니다.'));
   /* A pane Zotero makes later than at once is the first to appear. A split this module opened before this attach (a
      reload, another target language) whose pane is another one now is the reader's, unless the first pane is new too:
      a reload makes both panes again in the split it keeps, which stays this module's (as refresh() has it). */
   if(st.openedSplit){if(!st.ownView)own(session,st,view);else if(!same(view,st.ownView)){if(reloaded(session,st))own(session,st,view);else disown(st);}}
   /* The reader may close the split while its pane loads, and open one of their own: the pane closed never loads, so
      the waits end at once, and neither that split nor the one there now is this module's to close. */
   const first=viewOf(session,'primary'),lost=()=>!inPane(session,'secondary',view);
   const ok=await ready(session,st,gen,'secondary',view)&&await ready(session,st,gen,'primary',first,lost);
   if(stale(session,st,gen))return;
   if(lost()){
    /* A reload while the panes loaded (a page turned or taken out): Zotero made both panes again in the split it keeps.
       The attach starts over on the new ones, still the reader's press, and the split is still this module's to close.
       A few in a row at most: past that it is said as a split that could not be made ready, and the split this module
       opened is closed with it, as any attach that fails closes it. */
    const now=second();
    if(now&&!same(viewOf(session,'primary'),first)){
     if(st.openedSplit)own(session,st,now);
     if(st.again>=RELOAD_TRIES)return fail(session,st,gen,t('분할 화면을 준비하지 못했습니다.'));
     return go(session,st,'side',{byPress:st.byPress,again:st.again+1,follow:true});
    }
    // The reader's own doing, not a failure: said as a split the reader closed is (refresh), and the panel stays as it is.
    disown(st);return quit(session,st,gen,t('분할 화면이 닫혀 레이아웃 번역을 껐습니다.'));
   }
   if(!ok)return fail(session,st,gen,t('분할 화면을 준비하지 못했습니다.'));
   const primary=recordOf(session,'primary'),secondary=recordOf(session,'secondary');
   if(!primary||!secondary||primary.doc===secondary.doc)return fail(session,st,gen,t('분할 화면을 준비하지 못했습니다.'));
   st.recs={primary,secondary};st.target='secondary';
   wire(session,st,primary);wire(session,st,secondary);
   /* The same zoom on both sides once, then the same place, before the pages on screen are queued: the new pane
      opens wherever Zotero puts it, and those pages are not the ones the reader is on. Once more a frame later, for a
      pane laid out only then. */
   try{matchZoom(st,primary,secondary,null);}catch(e){log(e);}
   follow(st,primary);
   frame(st,secondary.win,()=>{if(!stale(session,st,gen))follow(st,primary);});
   control(session,st,secondary);
   begin(session,st);
  }
  async function enterOnly(session,st,gen){
   closeSplit(session,st);
   if(!await ready(session,st,gen,'primary',viewOf(session,'primary')))return fail(session,st,gen,t('이 PDF를 아직 여는 중입니다. 잠시 뒤 다시 시도하세요.'));
   const primary=recordOf(session,'primary');
   if(!primary)return fail(session,st,gen,t('이 PDF를 아직 여는 중입니다. 잠시 뒤 다시 시도하세요.'));
   st.recs={primary};st.target='primary';
   wire(session,st,primary);control(session,st,primary);begin(session,st);
  }
  // 번역 열: the first pane's pages, read and listened to; nothing is drawn on them but a sentence's mark.
  async function enterColumn(session,st,gen){
   closeSplit(session,st);
   if(!await ready(session,st,gen,'primary',viewOf(session,'primary')))return fail(session,st,gen,t('이 PDF를 아직 여는 중입니다. 잠시 뒤 다시 시도하세요.'));
   const primary=recordOf(session,'primary');
   if(!primary)return fail(session,st,gen,t('이 PDF를 아직 여는 중입니다. 잠시 뒤 다시 시도하세요.'));
   st.recs={primary};st.target='primary';
   wire(session,st,primary);hostColumn(session,st);begin(session,st);
  }
  // What the cache holds is painted at once; the pages on screen are queued (nothing is sent in a self-check).
  function begin(session,st){
   st.attaching=false;
   repaintRendered(session,st,st.recs[st.target]);
   requeue(session,st);
   if(!st.run)idleLine(session,st);
   emit(session,st);
   st.byPress=false;
  }
  function fail(session,st,gen,message,code=''){
   if(stale(session,st,gen))return;
   st.gen++;leave(session,st);closeSplit(session,st);
   st.mode='off';st.error=String(message||'');st.errorCode=String(code||'');emit(session,st);
   st.byPress=false;
  }
  // An attach the reader ended (the split closed under it): off with a word, no error, whoever asked for it.
  function quit(session,st,gen,notice){
   if(stale(session,st,gen))return;
   st.gen++;leave(session,st);closeSplit(session,st);
   Object.assign(st,{mode:'off',error:'',errorCode:'',byPress:false,notice:String(notice||'')});emit(session,st);
  }
  // Everything of a mode but the split: the run, the timers and waits, the listeners, the layers and the control.
  function leave(session,st){
   if(st.run){try{st.run.token.cancel();}catch(_){}st.run=null;}
   clearLink(st);if(st.link){st.link.frame=null;st.link.at=null;}
   for(const end of [...st.waits])end(false);
   for(const h of [...st.timers])cancelTimer(st,h);
   st.settle=null;st.syncing=null;st.syncFrom=null;st.due=null;st.zoomGuard=false;
   for(const rec of Object.values(st.recs))dropRecord(rec);
   st.recs={};st.target=null;st.queue=[];st.attaching=false;
   if(st.ctl){try{st.ctl.root.remove();}catch(_){}st.ctl=null;}
   unhostColumn(st);
  }
  /* The split is not this module's to close (any more). The zoom kept from before it (st.before) is put back only by
     closeSplit, which a disowned split never reaches, and the next split this module opens writes it again. */
  function disown(st){st.openedSplit=false;st.ownView=null;st.ownPrimary=null;}
  // The first pane's pdf.js, read without keeping a record of it (and without listeners).
  function pdfViewer(session){
   try{const win=winOf(session,'primary'),app=win&&W(win.PDFViewerApplication);return app&&W(app.pdfViewer)||null;}catch(_){return null;}
  }
  function zoomOf(session){
   const pv=pdfViewer(session);if(!pv)return null;
   try{return {value:String(pv.currentScaleValue==null?'':pv.currentScaleValue),scale:Number(pv.currentScale)||0};}catch(_){return null;}
  }
  /* After the split this module opened has closed, the first pane has the window's width again: the zoom the reader
     had before 나란히 보기 is put back, so the page is as wide as it was. Without it the page kept the zoom the half
     pane had given it, or a fitting zoom spread it over the whole width. A moment later, once the pane is laid out at
     its new width; a mode started meanwhile takes that moment back (leave). */
  function restoreZoom(session,st,before){
   const want=zoomToRestore(before);if(!want)return;
   later(session,st,()=>{
    if(session.destroyed||st.mode!=='off'||st.attaching)return;
    const pv=pdfViewer(session);if(!pv)return;
    try{
     if(want.value){if(String(pv.currentScaleValue)!==want.value)pv.currentScaleValue=want.value;}
     else if(Math.abs((Number(pv.currentScale)||0)-want.scale)>1e-3)pv.currentScale=want.scale;
    }catch(e){log(e);}
   },RESTORE_AFTER);
  }
  // The pane this module made, and the first pane beside it then: a new first pane says the panes came from a reload.
  function own(session,st,pane){st.ownView=pane||null;st.ownPrimary=pane?viewOf(session,'primary'):null;}
  const reloaded=(session,st)=>!!st.ownPrimary&&!same(viewOf(session,'primary'),st.ownPrimary);
  /* Only a split this module opened is closed, and only while the pane it made is still the second view: the reader
     may have closed that split and opened one of their own since. */
  function closeSplit(session,st){
   if(!st.openedSplit)return;
   const mine=st.ownView,before=st.before;disown(st);
   const ir=core(session);
   try{if(ir&&ir.splitType&&same(ir._secondaryView||null,mine)&&typeof ir.disableSplitView==='function'){ir.disableSplitView();restoreZoom(session,st,before);}}catch(e){log(e);}
  }
  async function go(session,st,want,{byPress=false,again=0,follow=false}={}){
   const gen=++st.gen;
   leave(session,st);
   Object.assign(st,{mode:want,all:false,error:'',errorCode:'',byPress:!!byPress,notice:'',idle:'',stopped:false,halted:false,busyTries:0,again:Number(again)||0,follow:!!follow});st.failed.clear();
   if(want==='off'){closeSplit(session,st);emit(session,st);st.byPress=false;return snapshot(st);}
   st.attaching=true;emit(session,st);
   try{
    if(!PSt)throw new Error('paper-structure.js is not loaded');
    const ok=await load(session,st);
    if(stale(session,st,gen))return snapshot(st);
    if(!ok){fail(session,st,gen,want==='column'?t('이 PDF에서 본문 문단을 읽지 못해 번역할 수 없습니다.'):t('이 PDF에서 문단 위치를 읽지 못해 레이아웃 번역을 할 수 없습니다.'),'structure');return snapshot(st);}
    await (want==='side'?enterSide(session,st,gen):want==='column'?enterColumn(session,st,gen):enterOnly(session,st,gen));
   }catch(error){log(error);fail(session,st,gen,describe(error)||t('번역하지 못했습니다.'));}
   return snapshot(st);
  }

  /* ---- the API -------------------------------------------------------------------------------------- */
  const mode=session=>{const st=session&&states.get(session);return st?st.mode:'off';};
  function status(session){const st=session&&states.get(session);return snapshot(st||fresh());}
  async function setMode(session,want,{byPress=false}={}){
   if(!session)return status(session);
   if(session.destroyed){detach(session);return status(session);}
   const st=stateOf(session),next=MODES.includes(want)?want:'off';
   if(next===st.mode&&next!=='off'&&(st.attaching||st.target)){
    // A press on an attach already under way (one the module began by itself) makes its failure the press's to see,
    // and a split the reader closed meanwhile the press's to open again.
    if(byPress&&st.attaching){st.byPress=true;st.follow=false;}
    // The same choice again carries on after 중지 or an error.
    if(!st.attaching&&(st.stopped||st.halted)){st.stopped=false;st.halted=false;st.error='';st.failed.clear();requeue(session,st);emit(session,st);}
    return snapshot(st);
   }
   return go(session,st,next,{byPress});
  }
  /* Called by the reader panel every second and on render events: a split the reader closed ends 나란히 보기, views a
     reload made new are followed, and a page swept clean by a render this module did not hear about is drawn again. */
  function refresh(session){
   const st=session&&states.get(session);if(!st||st.mode==='off'||st.attaching)return;
   if(session.destroyed){detach(session);return;}
   try{
    let second=null;
    if(st.mode==='side'){
     const ir=core(session);let split=null;
     try{split=ir&&ir.splitType;second=ir&&ir._secondaryView;}catch(_){}
     if(!split||!second){
      st.gen++;disown(st);leave(session,st);
      Object.assign(st,{mode:'off',error:'',errorCode:'',byPress:false,notice:t('분할 화면이 닫혀 레이아웃 번역을 껐습니다.')});emit(session,st);return;
     }
    }
    /* A reload gives each view a new document; another target language in the settings, or the technical terms kept in
       English or not, other cached texts. A new
       second pane under the same original was closed and opened again meanwhile, by someone else: no longer ours. A
       reload makes both panes again in the split it keeps, which stays ours: its new pane is the one to close. */
    const moved=Object.values(st.recs).filter(rec=>rec.doc!==docOf(session,rec.which)).map(rec=>rec.which);
    if(moved.includes('secondary')){if(moved.length===1)disown(st);else if(st.openedSplit)own(session,st,second);}
    if(!st.target||moved.length||wantsOf(session)!==st.wants){go(session,st,st.mode,{follow:st.mode==='side'}).catch(log);return;}
    // The column: a panel made again for the tab has a new body.
    if(st.mode==='column'){if(!st.col||st.col.body!==columnBody(session))hostColumn(session,st);return;}
    const rec=st.recs[st.target];
    for(const i of renderedPages(rec)){
     const p=pageView(rec,i);
     if(p&&!p.div.querySelector('.sc-lt-layer')&&(st.byPage.get(i)||[]).some(u=>st.texts.has(u.key)||pending(st,u)))paintPage(session,st,rec,i);
    }
   }catch(e){log(e);}
  }
  function stop(session){
   const st=session&&states.get(session);if(!st||st.mode==='off')return status(session);
   st.stopped=true;st.all=false;
   if(st.run){try{st.run.token.cancel();}catch(_){}}
   setQueue(session,st,[]);emit(session,st);
   return snapshot(st);
  }
  function detach(session){
   const st=session&&states.get(session);if(!st)return;
   st.gen++;leave(session,st);closeSplit(session,st);st.mode='off';
   states.delete(session);
  }
  return {mode,setMode,refresh,stop,status,detach,relink,translatePage,translateAllPages,resume,retranslatePage,reorder,pageTexts,translated,VIEW_CSS,SELECTOR};
 }

 const api={create,VIEW_CSS,LINK_CSS,SELECTOR,pageAndFraction,scrollTopFor,visiblePages,orderPages,dominantColour,edgeColumns,zoomToRestore,paperInk,textColour,textInk,lineRows,boxCss,breakAt,fitLayer,token,MIN_FIT,FIT_STEPS,LINE_STEPS,LOOSE,LINE,SERIF,RESTORE_AFTER};
 if(typeof module==='object'&&module.exports)module.exports=api;
 root.CustomStyleLayoutTranslate=api;
})(typeof globalThis!=='undefined'?globalThis:this);

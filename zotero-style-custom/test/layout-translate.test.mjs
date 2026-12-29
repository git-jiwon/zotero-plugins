import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import LT from '../src/layout-translate.js';
import PSt from '../src/paper-structure.js';
import TR from '../src/paper-translate.js';

/* Layout-keeping translation in the reader's split view. A fake Zotero reader core with a split view, fake
   pdf.js views (linkedom documents with an event bus, pages with geometry, a scroll container, animation frames run by
   the test) and a fake translator service. A synthetic five-page paper only. */

const line=(page,x1,y1,x2,y2)=>JSON.stringify([[0,page,x1,y1,x2,y2,4,4]]);
const run=(text,at=null)=>Object.assign({text},at?{anchor:{textMap:line(...at)}}:{});
const para=(text,page,rect,extra={})=>Object.assign({type:'paragraph',anchor:{pageRects:[[page,...rect]]},content:[run(text,[page,rect[0],rect[3]-10,rect[2],rect[3]])]},extra);
const PAPER={
 schemaVersion:'1.2.0',
 catalog:{pages:[0,1,2,3,4].map(i=>({viewRect:[0,0,612,792],label:String(i+1)}))},
 content:[
  /* 0 */{type:'heading',anchor:{pageRects:[[0,72,700,540,724]]},content:[run('Charge transfer in thin films',[0,72,704,540,724])]},
  /* 1 */para('Contact electrification moves charge between two surfaces that touch and separate.',0,[72,560,540,680]),
  /* 2 */{type:'image',flowClass:'auxiliary',anchor:{pageRects:[[0,72,300,540,540]]},content:[run('0 2 4 6 Voltage')]},
  /* 3 */para('The first half of a paragraph that runs on',0,[72,80,540,280],{nextPart:[4]}),
  /* 4 */para('onto the second page and ends there.',1,[72,600,540,720],{previousPart:[3]}),
  /* 5 */para('A paragraph in the middle of the second page.',1,[72,300,540,580]),
  /* 6 */para('A paragraph on the third page.',2,[72,500,540,720]),
  /* 7 */para('A paragraph on the fourth page.',3,[72,500,540,720]),
  /* 8 */para('A paragraph on the fifth page.',4,[72,500,540,720]),
  /* 9 */{type:'heading',anchor:{pageRects:[[4,72,400,300,420]]},content:[run('References',[4,72,400,300,420])]},
  /* 10*/{type:'list',anchor:{pageRects:[[4,72,100,540,380]]},content:[{type:'listitem',reference:true,anchor:{pageRects:[[4,72,360,540,378]]},content:[run('1. A. Author, A paper, 2020.')]}]}
 ]
};
const UNITS=PSt.translationUnits(PAPER);
const unit=key=>UNITS.find(u=>u.key===key);
const SAY=key=>'번역 '+key+': 이 문단의 번역입니다.';
const allCached=(code='KO')=>new Map(UNITS.map(u=>[code+'|'+u.text,SAY(u.key)]));

/* Every DOM listener added and not yet removed, by target; a capture flag that is not a plain boolean is noted. */
const LIVE=new Set(),NOT_BOOLEAN=[],LOGGED=[];
{
 const {document}=parseHTML('<!DOCTYPE html><html><body><div></div></body></html>');
 const owner=(obj,key)=>{let p=obj;while(p&&!Object.prototype.hasOwnProperty.call(p,key))p=Object.getPrototypeOf(p);return p;};
 for(const proto of new Set([owner(document,'addEventListener'),owner(document.querySelector('div'),'addEventListener')])){
  const add=proto.addEventListener,remove=proto.removeEventListener;
  proto.addEventListener=function(type,fn,capture){
   if(capture!==undefined&&typeof capture!=='boolean')NOT_BOOLEAN.push(type);
   LIVE.add({target:this,type,fn,capture:!!capture});return add.call(this,type,fn,capture);
  };
  proto.removeEventListener=function(type,fn,capture){
   for(const r of LIVE)if(r.target===this&&r.type===type&&r.fn===fn&&r.capture===!!capture){LIVE.delete(r);break;}
   return remove.call(this,type,fn,capture);
  };
 }
}
const liveIn=doc=>[...LIVE].filter(r=>r.target===doc||r.target.ownerDocument===doc);

function fakeBus(){
 const handlers=new Map();
 return {
  on(name,fn){if(!handlers.has(name))handlers.set(name,[]);handlers.get(name).push(fn);},
  off(name,fn){const list=handlers.get(name)||[],i=list.indexOf(fn);if(i>=0)list.splice(i,1);},
  emit(name,evt){for(const fn of [...(handlers.get(name)||[])])fn(evt);},
  count(name){return name?(handlers.get(name)||[]).length:[...handlers.values()].reduce((n,l)=>n+l.length,0);}
 };
}

/* One pdf.js view: pages of 612 x 792 times the scale, `gap` apart, in a 700 x 900 scroll container. A view still
   `loading` settles its initializedPromise when loaded() is called; one closed meanwhile never does, as in Zotero. */
function fakeView(which,{pages=5,gap=10,rendered=[0,1],paper=null,loading=false}={}){
 const dom=parseHTML('<!DOCTYPE html><html><head></head><body><div id="viewerContainer"><div id="viewer" class="pdfViewer"></div></div></body></html>');
 const doc=dom.document,container=doc.getElementById('viewerContainer'),viewer=doc.getElementById('viewer');
 const bus=fakeBus(),state={scale:1},sets={top:0};
 let top=0,left=0;
 const width=()=>612*state.scale,height=()=>792*state.scale;
 Object.defineProperties(container,{
  scrollTop:{configurable:true,get:()=>top,set:v=>{sets.top++;top=Math.max(0,Number(v)||0);}},
  scrollLeft:{configurable:true,get:()=>left,set:v=>{left=Math.max(0,Number(v)||0);}},
  clientHeight:{configurable:true,get:()=>900},clientWidth:{configurable:true,get:()=>700},
  scrollHeight:{configurable:true,get:()=>pages*(height()+gap)},scrollWidth:{configurable:true,get:()=>Math.max(700,width())}
 });
 const list=[];
 for(let i=0;i<pages;i++){
  const div=doc.createElement('div');div.setAttribute('class','page');div.setAttribute('data-page-number',String(i+1));
  Object.defineProperties(div,{
   offsetTop:{configurable:true,get:()=>i*(height()+gap)},offsetLeft:{configurable:true,get:()=>0},
   clientTop:{configurable:true,get:()=>0},clientLeft:{configurable:true,get:()=>0},
   clientWidth:{configurable:true,get:()=>width()},clientHeight:{configurable:true,get:()=>height()}
  });
  viewer.appendChild(div);
  list.push({id:i+1,div,get viewport(){const s=state.scale;return {width:612*s,height:792*s,transform:[s,0,0,-s,0,792*s]};}});
 }
 // pdf.js's reset(): every child of the page goes, the canvas too unless the page is only being zoomed.
 const reset=(i,keepCanvas)=>{for(const n of Array.from(list[i].div.childNodes))if(!(keepCanvas&&n.getAttribute&&n.getAttribute('class')==='canvasWrapper'))n.remove();};
 const canvasFor=()=>{
  const canvas=doc.createElement('canvas');
  if(paper){
   Object.defineProperties(canvas,{width:{configurable:true,value:612},height:{configurable:true,value:792}});
   canvas.getContext=()=>({getImageData:(x,y,w,h)=>{const data=new Uint8ClampedArray(w*h*4);for(let k=0;k<w*h;k++)data.set([...paper,255],k*4);return {data};}});
  }
  return canvas;
 };
 const draw=i=>{if(!list[i].div.querySelector('canvas')){const wrap=doc.createElement('div');wrap.setAttribute('class','canvasWrapper');wrap.appendChild(canvasFor());list[i].div.appendChild(wrap);}};
 const pv={_pages:list,container,scrollMode:0,pagesPromise:Promise.resolve(),scaleSets:0,
  get currentScale(){return state.scale;},
  set currentScale(v){pv.scaleSets++;state.scale=v;for(let i=0;i<list.length;i++)reset(i,true);bus.emit('scalechanging',{source:pv,scale:v,presetValue:undefined});}};
 const frames=new Map();let fid=0;
 const win={document:doc,PDFViewerApplication:{eventBus:bus,pdfViewer:pv},
  requestAnimationFrame(fn){const id=++fid;frames.set(id,fn);return id;},
  cancelAnimationFrame(id){frames.delete(id);}};
 for(const i of rendered)draw(i);
 let loaded=()=>{};
 const initialized=loading?new Promise(r=>{loaded=r;}):Promise.resolve();
 return {which,dom,doc,container,bus,pv,win,sets,frames,
  view:{_iframeWindow:win,initializedPromise:initialized},
  loaded:()=>loaded(),
  render(i){draw(i);bus.emit('pagerendered',{source:list[i],pageNumber:i+1,isDetailView:false});},
  reset,
  flushOnce(){const due=[...frames.values()];frames.clear();for(const fn of due)fn(0);return due.length;},
  geometry:()=>list.map((p,i)=>({top:i*(height()+gap),height:height()})),
  input(type){doc.dispatchEvent(new dom.Event(type));},
  scroll(){container.dispatchEvent(new dom.Event('scroll'));}};
}
const flush=(...views)=>{for(let k=0;k<20;k++)if(!views.reduce((n,v)=>n+v.flushOnce(),0))return;};

/* `calls` is what this module asked the core for; userUnsplit and userSplit are the reader's own hand on the split,
   which it does not record. A pane the module's split makes is still `loading` when asked so. */
function fakeCore({split=null,paper=null,loading=false}={}){
 const calls=[];
 const ir={calls,splitType:split,_primaryView:null,_secondaryView:null,first:null,second:null,
  toggleVerticalSplit(enable){
   calls.push(['toggleVerticalSplit',enable]);
   if(enable===false){ir.disableSplitView();return;}
   ir.splitType='vertical';
   if(!ir._secondaryView){ir.second=fakeView('secondary',{gap:20,paper,loading});ir._secondaryView=ir.second.view;}
  },
  disableSplitView(){calls.push(['disableSplitView']);ir.splitType=null;ir._secondaryView=null;},
  userUnsplit(){ir.splitType=null;ir._secondaryView=null;},
  userSplit(type='vertical'){ir.splitType=type;ir.second=fakeView('secondary',{gap:20,paper});ir._secondaryView=ir.second.view;return ir.second;}};
 ir.first=fakeView('primary',{paper});ir._primaryView=ir.first.view;
 if(split){ir.second=fakeView('secondary',{gap:20,paper});ir._secondaryView=ir.second.view;}
 return ir;
}

/* paper-translate.js's service as this module uses it: a cache by language and text, one run at a time. */
function fakeService({cache=new Map(),provider='deepl'}={}){
 const svc={code:'KO',provider,calls:[],running:null,
  target:()=>({code:svc.code}),
  pickProvider:()=>svc.provider,
  resolved(paragraphs){const out=new Map();for(const p of paragraphs){const hit=cache.get(svc.code+'|'+p.text);if(hit)out.set(p.id,{text:hit,provider:'deepl'});}return out;},
  translateAll(paragraphs,opts){
   if(svc.running)return Promise.reject(Object.assign(new Error('busy'),{code:'busy'}));
   let resolve;const promise=new Promise(r=>{resolve=r;});
   const job={paragraphs,opts,done:false,stopped:null,
    deliver(id,text){const p=paragraphs.find(x=>x.id===id);cache.set(svc.code+'|'+p.text,text);opts.onParagraph(p,text,{cached:false,target:svc.code});},
    finish(stopped=''){if(job.done)return;job.done=true;job.stopped=stopped;svc.running=null;
     resolve({provider:svc.provider,target:svc.code,done:0,cached:0,total:paragraphs.length,chars:0,stopped,error:stopped&&stopped!=='cancelled'?Object.assign(new Error('The translator refused: '+stopped),{code:stopped}):null});}};
   svc.running=job;svc.calls.push(job);
   if(opts.signal)opts.signal.onCancel(()=>job.finish('cancelled'));
   return promise;
  },
  cancel(){if(svc.running)svc.running.finish('cancelled');}};
 return svc;
}

function setup({split=null,cache,provider='deepl',probe=false,sdt=true,paper=null,units=UNITS,loading=false,structure=PAPER,extra={}}={}){
 const core=fakeCore({split,paper,loading}),service=fakeService({cache,provider}),statuses=[],logs=[];
 const viewOf=(reader,which='primary')=>reader._internalReader[which==='secondary'?'_secondaryView':'_primaryView']||null;
 const ctx={
  t:s=>s,T:(s,...v)=>String(s).replace(/\{(\d+)\}/g,(m,i)=>String(v[i])),
  log:e=>{logs.push(e);LOGGED.push(e);},describe:e=>String(e&&e.message||e||''),
  waive:x=>x,contentFunction:fn=>fn,
  coreOf:reader=>reader._internalReader,viewOf,
  viewerDoc:(reader,which)=>{const v=viewOf(reader,which);return v&&v._iframeWindow?v._iframeWindow.document:null;},
  viewerWindow:(reader,which)=>{const v=viewOf(reader,which);return v?v._iframeWindow:null;},
  sdtNow:()=>sdt?{structure,figures:[],citations:[],units}:null,
  sdt:async()=>sdt?{structure,figures:[],citations:[],units}:null,
  layoutService:()=>service,trProvider:()=>undefined,
  onStatus:(session,status)=>statuses.push(status),
  isProbe:session=>!!session.probing,
  newToken:TR.token,
  ...extra
 };
 const session={reader:{_internalReader:core},doc:null,data:{},destroyed:false,probing:probe};
 return {core,service,statuses,logs,ctx,session,lt:LT.create(ctx)};
}

const tick=()=>new Promise(r=>setImmediate(r));
const settle=async(n=4)=>{for(let i=0;i<n;i++)await tick();};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const pageEl=(v,i)=>v.doc.querySelector('.page[data-page-number="'+(i+1)+'"]');
const boxes=(v,i)=>Array.from(pageEl(v,i).querySelectorAll('.sc-lt-layer .sc-lt-box[data-key]'));
const texts=(v,i)=>boxes(v,i).map(b=>b.textContent);
const waiting=(v,i)=>pageEl(v,i).querySelectorAll('.sc-lt-layer .sc-lt-box[data-pending]').length;
const ours=v=>v.doc.querySelectorAll(LT.SELECTOR).length;
// The control's buttons are icons: they are found by the words they say to a screen reader (aria-label).
const button=(v,label)=>Array.from(v.doc.querySelectorAll('.sc-lt-ctl button')).find(b=>b.getAttribute('aria-label')===label);
const statusLine=v=>v.doc.querySelector('.sc-lt-ctl .sc-lt-status').textContent;
function assertClean(v,why){
 assert.equal(ours(v),0,why+': no layer, control or style left');
 assert.equal(liveIn(v.doc).length,0,why+': no listener left');
 assert.equal(v.bus.count(),0,why+': no pdf.js handler left');
}

/* ---- pure helpers ---------------------------------------------------------------------------------- */
test('a scroll position is a page and how far down it, and the same page and fraction is found in the other pane',()=>{
 const pages=[{top:0,height:800},{top:810,height:800},{top:1620,height:800}];
 assert.deepEqual(LT.pageAndFraction(pages,1010),{index:1,fraction:0.25});
 assert.equal(LT.scrollTopFor(pages,1,0.25),1010);
 const gap=LT.pageAndFraction(pages,805);
 assert.equal(gap.index,0);assert.ok(gap.fraction>1,'in the gap after a page, past its end');
 assert.deepEqual(LT.pageAndFraction([],50),{index:0,fraction:0});
 assert.equal(LT.scrollTopFor(pages,9,0.5),2020,'a page past the end is the last one');
 const wider=[{top:0,height:800},{top:820,height:800},{top:1640,height:800}];
 assert.equal(LT.scrollTopFor(wider,1,0.25),1020,'pages further apart: the same place on the same page');
});

test('the pages on screen are translated from the one shown most, then by distance, then the page after them',()=>{
 const pages=[0,1,2,3,4].map(i=>({top:i*810,left:0,width:600,height:800}));
 assert.deepEqual(LT.visiblePages(pages,{top:700,left:0,width:700,height:1000}),{pages:[1,2,3],current:2});
 assert.deepEqual(LT.visiblePages(pages,{top:0,left:0,width:0,height:900}),{pages:[],current:0});
 assert.deepEqual(LT.orderPages([1,2,3],2,5),[2,1,3,4]);
 assert.deepEqual(LT.orderPages([4,5],5,5),[5,4],'no page after the last');
 assert.deepEqual(LT.orderPages([],1,5),[]);
 assert.deepEqual(LT.orderPages([3,3,'x',2],9,5),[2,3,4],'a current page not on screen falls back to the first');
});

test('the paper colour is the commonest colour of the margins, and the ink reads on it at 4.5:1 or better',()=>{
 const px=(rgb,n)=>{const a=new Uint8ClampedArray(n*4);for(let i=0;i<n;i++)a.set([...rgb,255],i*4);return a;};
 assert.deepEqual(LT.dominantColour([px([30,30,32],50),px([250,250,250],10)]),[30,30,32]);
 assert.equal(LT.dominantColour([new Uint8ClampedArray(8)]),null,'transparent pixels say nothing');
 assert.equal(LT.dominantColour(null),null);
 const white=LT.paperInk([255,255,255]),dark=LT.paperInk([30,30,32]);
 assert.equal(white.color,'#1c1c1e');assert.equal(white.background,'rgb(255, 255, 255)');assert.equal(white.dark,false);
 assert.equal(dark.color,'#f2f2f2');assert.equal(dark.dark,true);
 for(const rgb of [[255,255,255],[30,30,32],[118,118,118],[128,128,128],[100,140,120],[0,0,0],[250,240,200]]){
  const c=LT.paperInk(rgb);assert.ok(c.ratio>=4.5,c.background+' '+c.ratio);
 }
 assert.deepEqual(LT.paperInk(null),white,'no colour: white paper');
 assert.deepEqual(LT.paperInk(['a',1,2]),white);
});

test('a box is placed in percent of its page and its type follows pdf.js\'s zoom variable',()=>{
 const css=LT.boxCss({fx0:0.1,fy0:0.2,fx1:0.6,fy1:0.25},9.5,LT.paperInk([255,255,255]));
 assert.match(css,/^left:10%;top:20%;width:50%;height:5%;/);
 assert.match(css,/font-size:calc\(var\(--total-scale-factor, var\(--scale-factor, 1\)\) \* 9\.5px\)/);
 assert.match(css,/background:rgb\(255, 255, 255\);color:#1c1c1e;/);
 assert.equal(LT.boxCss(null,9,null),'');
 assert.doesNotMatch(LT.boxCss({fx0:0,fy0:0,fx1:1,fy1:1},0,null),/font-size|background/,'a waiting box has neither');
});

test('the view style keeps the layer out of the reader\'s way and follows the house rules',()=>{
 const css=LT.VIEW_CSS;
 assert.match(css,/\.sc-lt-layer\{position:absolute;inset:0;pointer-events:none;z-index:5/);
 for(const rule of ['word-break:keep-all','overflow-wrap:anywhere','line-height:1.25','"Pretendard","Malgun Gothic","Apple SD Gothic Neo","Noto Sans KR",system-ui,sans-serif','prefers-reduced-motion',':root[data-color-scheme=dark]','border-radius:999px','0 1px 3px rgba(0,0,0,.13),0 1px 1px rgba(0,0,0,.04)'])
  assert.ok(css.includes(rule),rule);
 assert.match(css,/\.sc-lt-ctl\{[^}]*border-radius:999px;background:#fff;/,'the control is one white pill');
 // The reader's selection, highlights and text notes are drawn over the translation, not hidden under it.
 assert.ok(css.includes('.page:has(> .sc-lt-layer[data-shown]) > .annotationOverlay > *{z-index:6}'));
 assert.ok(css.includes('.page:has(> .sc-lt-layer[data-shown]) > .customAnnotationLayer{z-index:7}'));
 assert.doesNotMatch(css,/\.sc-lt-seg|data-folded/,'no segmented choice and no folding any more');
 assert.doesNotMatch(css,/background:(#000|black|#111)\b/,'never a black fill');
 for(const m of css.matchAll(/font(?:-size)?:[^;{}]*?(\d+(?:\.\d+)?)px/g))assert.ok(Number(m[1])>=11,m[0]);
 assert.equal(LT.SELECTOR,'.sc-lt-layer,.sc-lt-ctl,.sc-lt-links,style[data-sc-lt],style[data-sc-lt-link]');
});

/* ---- the split ------------------------------------------------------------------------------------- */
test('side by side opens Zotero\'s vertical split only when there is none, and closes only the split it opened',async()=>{
 const s=setup();
 const st=await s.lt.setMode(s.session,'side');
 assert.deepEqual(s.core.calls,[['toggleVerticalSplit',true]]);
 assert.equal(st.mode,'side');assert.equal(st.openedSplit,true);
 const a=s.core.first,b=s.core.second;
 assert.ok(b.doc.querySelector('body > .sc-lt-ctl'),'the control sits in the translated pane, outside #viewerContainer');
 assert.ok(b.doc.querySelector('style[data-sc-lt]'));
 assert.ok(b.doc.querySelector('.page .sc-lt-layer'),'the translated pane is covered');
 assert.equal(a.doc.querySelector('.sc-lt-layer,.sc-lt-ctl'),null,'the original pane is left as it is');
 assert.ok(liveIn(a.doc).length>0,'the original pane is watched for the reader\'s scrolling');
 await s.lt.setMode(s.session,'off');
 assert.deepEqual(s.core.calls,[['toggleVerticalSplit',true],['disableSplitView']]);
 assert.equal(s.core.splitType,null);
 assertClean(a,'original');assertClean(b,'translated pane');
 assert.equal(s.service.calls[0].done,true,'the run was stopped');
 assert.deepEqual(s.lt.status(s.session),{mode:'off',running:false,done:0,total:UNITS.length,page:null,column:null,line:'',halted:false,error:'',errorCode:'',byPress:false,notice:'',openedSplit:false,attaching:false,stopped:false});

 // A split the reader already has is used as it is and left open.
 const h=setup({split:'horizontal',cache:allCached()});
 const st2=await h.lt.setMode(h.session,'side');
 assert.deepEqual(h.core.calls,[]);assert.equal(st2.openedSplit,false);
 assert.ok(h.core.second.doc.querySelector('.sc-lt-ctl'));
 await h.lt.setMode(h.session,'off');
 assert.deepEqual(h.core.calls,[]);assert.equal(h.core.splitType,'horizontal');assert.ok(h.core._secondaryView);
 assertClean(h.core.first,'original');assertClean(h.core.second,'translated pane');
});

test('translations already in the cache are laid into the boxes at once, with no request',async()=>{
 const s=setup({cache:allCached()});
 const st=await s.lt.setMode(s.session,'side');
 assert.equal(s.service.calls.length,0,'nothing is sent');
 assert.equal(st.done,UNITS.length);assert.equal(st.running,false);
 const b=s.core.second;
 const keys=boxes(b,0).map(x=>x.getAttribute('data-key'));
 assert.deepEqual(keys,['0/0/0','1/0/0','3/0/0']);
 assert.deepEqual(boxes(b,1).map(x=>x.getAttribute('data-key')),['3/1/0','5/0/0'],'the paragraph that runs over goes on with its second part');
 const box=boxes(b,0)[1];
 assert.equal(box.textContent,SAY('1'));
 assert.equal(box.getAttribute('data-type'),'paragraph');
 assert.equal(boxes(b,0)[0].getAttribute('data-type'),'heading');
 for(const [k,v] of [['left','11.765%'],['top','14.141%'],['width','76.471%'],['height','15.152%'],['background','rgb(255, 255, 255)'],['color','#1c1c1e']])
  assert.equal(box.style.getPropertyValue(k),v,k);
 assert.match(box.style.getPropertyValue('font-size'),/^calc\(var\(--total-scale-factor, var\(--scale-factor, 1\)\) \* [\d.]+px\)$/);
 assert.ok(Number(box.getAttribute('data-size'))>0);
 const split=[...boxes(b,0),...boxes(b,1)].filter(x=>x.getAttribute('data-key').startsWith('3/')).map(x=>x.textContent);
 assert.equal(split.join(' '),SAY('3'),'the two parts read as the one translation');
 assert.equal(pageEl(b,0).querySelector('.sc-lt-layer').getAttribute('data-shown'),'true');
 assert.equal(pageEl(b,0).querySelector('.sc-lt-layer').getAttribute('lang'),'ko');
 assert.equal(pageEl(b,2).querySelector('.sc-lt-layer'),null,'a page not drawn yet gets its layer when pdf.js draws it');
 b.render(2);
 assert.deepEqual(texts(b,2),[SAY('6')]);
 assert.equal(statusLine(b),'번역 완료');
 assert.equal(s.core.first.doc.querySelector('.sc-lt-layer'),null);
 s.lt.detach(s.session);
});

test('a new translation is painted the moment it arrives, and the boxes still waiting shimmer',async()=>{
 const s=setup();
 await s.lt.setMode(s.session,'side');
 const b=s.core.second;
 assert.equal(s.service.calls.length,1);
 const job=s.service.calls[0];
 assert.deepEqual(job.paragraphs.map(p=>p.id),['lt:0','lt:1','lt:3','lt:5','lt:6'],'the page shown first, then the next page');
 assert.deepEqual(job.paragraphs.map(p=>p.text),['0','1','3','5','6'].map(k=>unit(k).text));
 assert.equal(job.opts.provider,'deepl');
 assert.equal(typeof job.opts.signal.cancel,'function');
 assert.equal(waiting(b,0),3);assert.equal(waiting(b,1),2);assert.deepEqual(texts(b,0),[]);
 let st=s.lt.status(s.session);
 assert.equal(st.running,true);assert.equal(st.page,1);
 assert.equal(statusLine(b),'1쪽 번역 중…');
 assert.equal(button(b,'번역 중지').hidden,false,'중지 shows while a run goes');
 job.deliver('lt:1','첫 문단의 번역입니다.');
 assert.deepEqual(texts(b,0),['첫 문단의 번역입니다.'],'painted at once');
 assert.equal(waiting(b,0),2);
 for(const id of ['lt:0','lt:3','lt:5','lt:6'])job.deliver(id,'번역 '+id);
 b.flushOnce();   // the ones right behind it are drawn together, in the next frame
 assert.equal(waiting(b,0)+waiting(b,1),0);
 job.finish();await settle();
 st=s.lt.status(s.session);
 assert.equal(st.running,false);assert.equal(st.done,5);assert.equal(st.error,'');
 assert.equal(statusLine(b),'번역 완료');
 assert.equal(button(b,'번역 중지').hidden,true);
 assert.equal(s.service.calls.length,1,'nothing more to send for the pages on screen');
 assert.ok(s.statuses.length>=6,'every change is reported');
 assert.equal(s.statuses.at(-1).running,false);
 s.lt.detach(s.session);
 assertClean(b,'after detach');
});

test('paragraphs that arrive right behind one another are drawn once: the first at once, the others in the next frame, and none is lost when the mode ends',async()=>{
 const s=setup();await s.lt.setMode(s.session,'side');
 const b=s.core.second,job=s.service.calls[0];
 job.deliver('lt:0','첫째');assert.deepEqual(texts(b,0),['첫째'],'the first is not kept waiting');
 job.deliver('lt:1','둘째');job.deliver('lt:3','셋째 문단은 다음 쪽으로 이어집니다.');
 assert.deepEqual(texts(b,0),['첫째'],'the others wait for the frame');
 b.flushOnce();assert.equal(texts(b,0).length,3);assert.equal(waiting(b,0),0);
 // The next one after a pause is at once again.
 job.deliver('lt:5','다섯째');assert.ok(texts(b,1).includes('다섯째'));
 // Ended with a paragraph waiting for its frame: nothing is drawn afterwards, and the mode begun again has them all.
 job.deliver('lt:6','여섯째');await s.lt.setMode(s.session,'off');b.flushOnce();assert.equal(b.doc.querySelector('.sc-lt-layer'),null);
 await s.lt.setMode(s.session,'side');const again=s.core.second;flush(again);
 assert.equal(texts(again,0).length,3);assert.ok(texts(again,1).includes('다섯째')&&!texts(again,1).includes('여섯째'));
 s.lt.detach(s.session);assertClean(again,'after detach');
});

test('a page pdf.js has emptied and drawn again gets its layer back, and refresh restores one swept away unheard',async()=>{
 const s=setup({cache:allCached()});
 await s.lt.setMode(s.session,'side');
 const b=s.core.second;
 const before=texts(b,0);
 assert.equal(before.length,3);
 b.reset(0,false);
 assert.equal(pageEl(b,0).querySelector('.sc-lt-layer'),null);
 b.render(0);
 assert.deepEqual(texts(b,0),before);
 b.reset(1,true);
 s.lt.refresh(s.session);
 assert.deepEqual(texts(b,1),[SAY('3').slice(texts(b,0)[2].length+1),SAY('5')]);
 assert.equal(pageEl(b,0).querySelectorAll('.sc-lt-layer').length,1,'one layer a page');
 s.lt.detach(s.session);
});

test('the two panes keep the same page and place on it, both ways, and the pane the reader moves leads',async()=>{
 const s=setup({cache:allCached()});
 await s.lt.setMode(s.session,'side');
 const a=s.core.first,b=s.core.second;
 flush(a,b);
 // The original goes to a quarter down its second page: the translated pane (pages 20 apart, not 10) goes to the same place.
 a.container.scrollTop=802+198;a.scroll();
 flush(a);
 assert.equal(b.container.scrollTop,812+198);
 assert.deepEqual(LT.pageAndFraction(b.geometry(),b.container.scrollTop),{index:1,fraction:0.25});
 // Its own scroll event, caused by that, comes back while the guard holds and is not sent back.
 const setsA=a.sets.top;
 b.scroll();flush(a,b);
 assert.equal(a.sets.top,setsA,'no echo');
 // The reader turns the wheel over the translated pane: it leads, and a scroll the original makes meanwhile is not sent over.
 b.input('wheel');
 a.container.scrollTop=0;a.scroll();flush(a,b);
 assert.equal(b.container.scrollTop,1010,'the pane being moved is not pulled back');
 b.container.scrollTop=2*812+396;b.scroll();flush(a,b);
 assert.equal(a.container.scrollTop,2*802+396,'the original follows the translated pane');
 // Sideways in proportion.
 a.input('pointerdown');
 Object.defineProperty(a.container,'scrollWidth',{configurable:true,get:()=>1100});
 Object.defineProperty(b.container,'scrollWidth',{configurable:true,get:()=>900});
 a.container.scrollLeft=200;a.scroll();flush(a,b);
 assert.equal(b.container.scrollLeft,100);
 s.lt.detach(s.session);
});

test('zoom is kept in step both ways, and the translated pane starts at the original\'s zoom',async()=>{
 const s=setup({cache:allCached()});
 s.core.first.pv.currentScale=1.25;
 await s.lt.setMode(s.session,'side');
 const a=s.core.first,b=s.core.second;
 assert.equal(b.pv.currentScale,1.25);
 const setsA=a.pv.scaleSets;
 a.pv.currentScale=1.5;
 assert.equal(b.pv.currentScale,1.5);
 assert.equal(a.pv.scaleSets,setsA+1,'the mirrored zoom does not come back');
 assert.equal(texts(b,0).length,3,'the translated pane redrew its boxes at the new zoom');
 b.pv.currentScale=0.8;
 assert.equal(a.pv.currentScale,0.8);
 s.lt.detach(s.session);
});

test('a fit by name goes to the other pane by its name, so moving the bar between the panes lets each pane fit its own width; a zoom set as a number still goes over as that number',async()=>{
 const s=setup({cache:allCached()}),a=s.core.first;
 a.pv.currentScaleValue='page-width';a.pv.currentScale=1.1;
 await s.lt.setMode(s.session,'side');
 const b=s.core.second;
 assert.equal(b.pv.currentScaleValue,'page-width','the translated pane fits its own width');
 assert.equal(b.pv.scaleSets,0,'and is given no number of the original pane\'s');
 // The bar moves: pdf.js fits the original pane to its new width again and says so.
 a.pv.currentScale=1.4;
 assert.equal(b.pv.scaleSets,0,'the other pane keeps its own fit');
 assert.equal(b.pv.currentScaleValue,'page-width');
 // The reader zooms in: a number now, and the same number on both sides.
 a.pv.currentScaleValue='1.6';a.pv.currentScale=1.6;
 assert.equal(b.pv.currentScale,1.6);
 // The reader fits the page's height in the translated pane: the original pane fits its own height.
 b.pv.currentScaleValue='page-fit';b.pv.currentScale=0.9;
 assert.equal(a.pv.currentScaleValue,'page-fit');
 s.lt.detach(s.session);
});

test('a self-check session never sends anything and shows no waiting boxes; what the cache has still shows',async()=>{
 const s=setup({probe:true,cache:new Map([['KO|'+unit('1').text,'캐시에 있던 번역']])});
 await s.lt.setMode(s.session,'side');
 const b=s.core.second;
 assert.equal(s.service.calls.length,0);
 assert.equal(waiting(b,0)+waiting(b,1),0);
 assert.deepEqual(texts(b,0),['캐시에 있던 번역']);
 b.container.scrollTop=3000;b.scroll();
 await sleep(360);
 s.lt.refresh(s.session);
 assert.equal(s.service.calls.length,0,'not after a scroll either');
 s.lt.detach(s.session);
});

test('without a translator nothing is sent and the control says how to add one',async()=>{
 const s=setup({provider:null});
 await s.lt.setMode(s.session,'side');
 const b=s.core.second,st=s.lt.status(s.session);
 assert.equal(s.service.calls.length,0);
 assert.equal(st.error,'번역기가 없습니다. 설정 → 번역·AI에서 DeepL 키를 넣으세요.');
 assert.equal(st.mode,'side');
 assert.equal(statusLine(b),st.error);
 assert.equal(b.doc.querySelector('.sc-lt-status').getAttribute('data-error'),'true');
 assert.equal(waiting(b,0)+waiting(b,1),0,'nothing shimmers for a run that cannot start');
 // The key added, the same choice again carries on.
 s.service.provider='deepl';
 await s.lt.setMode(s.session,'side');
 assert.equal(s.service.calls.length,1);
 assert.equal(s.lt.status(s.session).error,'');
 s.lt.detach(s.session);
});

test('a translator error stops the queue with its reason, and 중지 stops a run and keeps what came back',async()=>{
 const s=setup();
 await s.lt.setMode(s.session,'side');
 const b=s.core.second;
 s.service.calls[0].deliver('lt:0','제목의 번역');
 button(b,'번역 중지').click();
 await settle();
 const job=s.service.calls[0];
 assert.equal(job.stopped,'cancelled');
 let st=s.lt.status(s.session);
 assert.equal(st.running,false);assert.equal(st.stopped,true);assert.equal(st.mode,'side');
 assert.equal(waiting(b,0)+waiting(b,1),0,'nothing waits any more');
 assert.deepEqual(texts(b,0),['제목의 번역'],'what came back stays');
 assert.equal(statusLine(b),'중지했습니다.');
 b.container.scrollTop=3000;b.scroll();await sleep(360);
 assert.equal(s.service.calls.length,1,'a stopped mode sends nothing on scrolling');
 // The same choice again carries on with what is left.
 await s.lt.setMode(s.session,'side');
 assert.equal(s.service.calls.length,2);
 assert.ok(!s.service.calls[1].paragraphs.some(p=>p.id==='lt:0'),'the translated one is not sent again');
 s.service.calls[1].finish('quota');await settle();
 st=s.lt.status(s.session);
 assert.equal(st.error,'The translator refused: quota');
 assert.equal(statusLine(b),'The translator refused: quota');
 assert.equal(waiting(b,0)+waiting(b,1),0);
 s.lt.detach(s.session);
});

test('a stop for good is said in the control\'s own row, which grows to hold it, and goes when the same choice carries on',async()=>{
 const s=setup();
 await s.lt.setMode(s.session,'side');await settle();
 const b=s.core.second,ctl=()=>b.doc.querySelector('.sc-lt-ctl');
 assert.equal(s.service.calls.length,1,'translating the pages on screen');
 assert.equal(ctl().getAttribute('data-error'),'false');
 s.service.running.finish('quota');await settle();
 const st=s.lt.status(s.session);
 assert.equal(st.mode,'side','the mode stays on');assert.equal(st.error,'The translator refused: quota');
 assert.equal(statusLine(b),st.error);
 assert.equal(ctl().getAttribute('data-error'),'true','the row takes the lines the error needs');
 assert.equal(b.doc.querySelector('.sc-lt-status').getAttribute('data-error'),'true');
 // The same choice again carries on, and the error goes.
 await s.lt.setMode(s.session,'side');await settle();
 assert.equal(s.lt.status(s.session).error,'');assert.equal(s.service.calls.length,2);
 assert.equal(ctl().getAttribute('data-error'),'false');
 s.lt.detach(s.session);
});

test('every button of the control says what pressing it does, and the buttons work: 크게 보기, 나란히 보기 and 닫기',async()=>{
 const s=setup({cache:allCached()});
 await s.lt.setMode(s.session,'side');
 const a=s.core.first,b=s.core.second;
 const all=Array.from(b.doc.querySelectorAll('.sc-lt-ctl button'));
 assert.deepEqual(all.map(x=>x.getAttribute('aria-label')),['번역 중지','번역만 크게 보기','번역 닫기: 원본으로 돌아갑니다'],'one row: stop (while a run goes), the other view, close');
 for(const x of all){
  assert.equal(['data-safe','data-opens','data-writes'].filter(m=>x.hasAttribute(m)).length,1,x.getAttribute('aria-label'));
  assert.equal(x.getAttribute('type'),'button');assert.equal(x.getAttribute('title'),x.getAttribute('aria-label'),'its words show on hover too');
  assert.ok(x.querySelector('svg[aria-hidden=true] path'),'an icon, hidden from a screen reader');
  assert.equal(x.textContent,'','no words of its own on the button');
 }
 assert.equal(button(b,'번역만 크게 보기').getAttribute('data-opens'),'ai','it may start translating the pages on screen');
 for(const label of ['번역 중지','번역 닫기: 원본으로 돌아갑니다'])assert.equal(button(b,label).getAttribute('data-safe'),'view',label);
 assert.equal(b.doc.querySelector('.sc-lt-ctl .sc-lt-name').textContent,'레이아웃 번역');
 // 크게 보기: the translation moves onto the original and the split this module opened closes.
 button(b,'번역만 크게 보기').click();
 await settle(8);
 assert.equal(s.lt.mode(s.session),'only');
 assert.deepEqual(s.core.calls,[['toggleVerticalSplit',true],['disableSplitView']]);
 assertClean(b,'the closed pane');
 assert.ok(a.doc.querySelector('.sc-lt-ctl'));
 assert.deepEqual(texts(a,0),[SAY('0'),SAY('1'),texts(a,0)[2]]);
 // Now the same button goes back beside the original.
 assert.equal(button(a,'번역만 크게 보기'),undefined);
 const back=button(a,'원문과 나란히 보기');
 assert.ok(back,'the button names the view it goes to');assert.equal(back.getAttribute('class'),'sc-lt-split');assert.equal(back.getAttribute('data-opens'),'ai');
 back.click();await settle(8);
 assert.equal(s.lt.mode(s.session),'side');
 assert.deepEqual(s.core.calls.slice(-1),[['toggleVerticalSplit',true]],'the split opens again');
 const c=s.core.second;
 assert.ok(button(c,'번역만 크게 보기'));
 // 닫기: everything goes.
 button(c,'번역 닫기: 원본으로 돌아갑니다').click();
 await settle(8);
 assert.equal(s.lt.mode(s.session),'off');
 assertClean(a,'original');assertClean(c,'the pane it opened');
});

test('closing the split by hand while side by side turns the mode off and says so',async()=>{
 const s=setup({cache:allCached()});
 await s.lt.setMode(s.session,'side');
 const a=s.core.first,b=s.core.second;
 s.core.splitType=null;s.core._secondaryView=null;
 s.lt.refresh(s.session);
 const st=s.lt.status(s.session);
 assert.equal(st.mode,'off');assert.equal(st.openedSplit,false);
 assert.equal(st.notice,'분할 화면이 닫혀 레이아웃 번역을 껐습니다.');
 assert.equal(s.statuses.at(-1).notice,st.notice);
 assert.deepEqual(s.core.calls,[['toggleVerticalSplit',true]],'nothing closed twice');
 assertClean(a,'original');assertClean(b,'closed pane');
 await s.lt.setMode(s.session,'off');
 assert.deepEqual(s.core.calls,[['toggleVerticalSplit',true]]);
});

test('a reload makes both views again: refresh follows them, keeps the split as its own, and leaves nothing on the old ones',async()=>{
 const s=setup({cache:allCached()});
 await s.lt.setMode(s.session,'side');
 const oldA=s.core.first,oldB=s.core.second;
 s.lt.refresh(s.session);await settle();
 assert.equal(oldB.doc.querySelectorAll('.sc-lt-ctl').length,1,'a refresh with nothing changed does nothing');
 s.core.first=fakeView('primary');s.core._primaryView=s.core.first.view;
 s.core.second=fakeView('secondary',{gap:20});s.core._secondaryView=s.core.second.view;
 s.lt.refresh(s.session);await settle(8);
 assertClean(oldA,'old original');assertClean(oldB,'old translated pane');
 assert.equal(texts(s.core.second,0).length,3);
 assert.ok(s.core.second.doc.querySelector('.sc-lt-ctl'));
 assert.deepEqual(s.core.calls,[['toggleVerticalSplit',true]],'the split is not opened again');
 assert.equal(s.lt.status(s.session).openedSplit,true,'and is still this module\'s to close');
 await s.lt.setMode(s.session,'off');
 assert.deepEqual(s.core.calls.at(-1),['disableSplitView']);
 assertClean(s.core.first,'new original');assertClean(s.core.second,'new translated pane');
});

test('the new pane starts where the reader is, so the first request is for the pages the reader is on',async()=>{
 const s=setup();
 s.core.first.container.scrollTop=2*802;
 await s.lt.setMode(s.session,'side');
 const b=s.core.second;
 assert.equal(b.container.scrollTop,2*812);
 assert.deepEqual(s.service.calls[0].paragraphs.map(p=>p.id),['lt:6','lt:7','lt:8','lt:9']);
 assert.equal(s.lt.status(s.session).page,3);
 s.lt.detach(s.session);
});

test('a split closed and opened again by someone else between two refreshes is no longer this module\'s to close',async()=>{
 const s=setup({cache:allCached()});
 await s.lt.setMode(s.session,'side');
 s.core.second=fakeView('secondary',{gap:20});s.core._secondaryView=s.core.second.view;
 s.lt.refresh(s.session);await settle(8);
 assert.equal(s.lt.mode(s.session),'side');
 assert.equal(texts(s.core.second,0).length,3);
 assert.equal(s.lt.status(s.session).openedSplit,false);
 await s.lt.setMode(s.session,'off');
 assert.deepEqual(s.core.calls,[['toggleVerticalSplit',true]]);
 assertClean(s.core.second,'the reopened pane');
});

/* The split is this module's only while the pane it made is in it. While the new pane loads, refresh() does not look,
   and Zotero never settles the promises of a pane closed meanwhile. */
test('a split the reader closes while its new pane is loading, and replaces with one of their own, is left open when the wait ends; the attach ends as the reader\'s doing, not as an error',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const s=setup({cache:allCached(),loading:true});
 const going=s.lt.setMode(s.session,'side');
 await settle();
 const mine=s.core.second;
 assert.equal(s.lt.status(s.session).attaching,true,'waiting for the new pane');
 s.core.userUnsplit();const theirs=s.core.userSplit();
 t.mock.timers.tick(20000);                        // all the time a pane is given
 const st=await going;
 assert.deepEqual(s.core.calls,[['toggleVerticalSplit',true]],'nothing was closed');
 assert.equal(s.core.splitType,'vertical');assert.equal(s.core._secondaryView,theirs.view,'their split is still open');
 assert.equal(st.mode,'off');assert.equal(st.error,'','the reader closed it: no error');assert.equal(st.notice,'분할 화면이 닫혀 레이아웃 번역을 껐습니다.');
 assert.equal(st.openedSplit,false);assert.equal(st.attaching,false);assert.equal(st.byPress,false);
 assert.equal(s.statuses.at(-1).notice,st.notice,'the panel is told');
 assertClean(s.core.first,'original');assertClean(mine,'the closed pane');assertClean(theirs,'their pane');
 await s.lt.setMode(s.session,'off');
 assert.deepEqual(s.core.calls,[['toggleVerticalSplit',true]],'nor when the mode is turned off');
 assert.equal(s.core._secondaryView,theirs.view);
});

/* Zotero's reload (a page turned or taken out) makes both panes again in the split it keeps.
   One that comes while this module's pane loads is no reader closing the split. */
test('a reload while its new pane loads makes both panes again in the split: the attach starts over on the new ones, and the split is still this module\'s',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const s=setup({cache:allCached(),loading:true});
 const going=s.lt.setMode(s.session,'side',{byPress:true});
 await settle();
 const mine=s.core.second,oldFirst=s.core.first;
 assert.equal(s.lt.status(s.session).attaching,true,'waiting for the new pane');
 s.core.first=fakeView('primary');s.core._primaryView=s.core.first.view;
 s.core.second=fakeView('secondary',{gap:20});s.core._secondaryView=s.core.second.view;
 t.mock.timers.tick(1000);
 const st=await going;
 assert.equal(st.mode,'side','attached to the new panes');assert.equal(st.error,'');assert.equal(st.notice,'','not said as a split the reader closed');
 assert.equal(st.openedSplit,true,'still this module\'s to close');
 assert.deepEqual(s.statuses.filter(x=>x.error||x.notice),[],'nothing went wrong at any point');
 assert.equal(texts(s.core.second,0).length,3,'the translation is in the new pane');
 assert.deepEqual(s.core.calls,[['toggleVerticalSplit',true]],'the split is not opened again');
 assertClean(mine,'the pane the reload took away');assertClean(oldFirst,'the original the reload took away');
 await s.lt.setMode(s.session,'off');
 assert.deepEqual(s.core.calls,[['toggleVerticalSplit',true],['disableSplitView']],'turning off closes the split it opened');
 assertClean(s.core.first,'new original');assertClean(s.core.second,'new translated pane');
});

test('reloads one after another while the panes load: a few are followed, past that it is said as a split that could not be made ready, to the reader who pressed, and the split this module opened is closed',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const s=setup({cache:allCached(),loading:true});
 const going=s.lt.setMode(s.session,'side',{byPress:true});
 await settle();
 const reload=async()=>{
  s.core.first=fakeView('primary');s.core._primaryView=s.core.first.view;
  s.core.second=fakeView('secondary',{gap:20,loading:true});s.core._secondaryView=s.core.second.view;
  t.mock.timers.tick(1000);await settle(8);
 };
 for(let i=0;i<3;i++){await reload();assert.equal(s.lt.status(s.session).attaching,true,'reload '+(i+1)+' is followed');assert.equal(s.statuses.filter(x=>x.attaching).length,i+2,'by an attach begun again');}
 await reload();
 assert.equal(s.lt.status(s.session).attaching,false,'the fourth is not followed: the attach gives up');
 const st=await going;
 assert.equal(st.mode,'off');assert.equal(st.error,'분할 화면을 준비하지 못했습니다.');assert.equal(st.attaching,false);
 assert.equal(s.statuses.at(-1).byPress,true,'each attach begun again was still the press: the panel opens to say it');
 assert.deepEqual(s.core.calls,[['toggleVerticalSplit',true],['disableSplitView']],'the split it opened is closed with it');
 assertClean(s.core.first,'original');assertClean(s.core.second,'the last pane');
});

test('a reload while a re-attach reads the paper (after an earlier reload) is followed too: the split stays this module\'s to close',async()=>{
 const s=setup({cache:allCached()});
 await s.lt.setMode(s.session,'side');
 assert.equal(s.lt.status(s.session).openedSplit,true);
 // The paper's structure is read again for the re-attach, slowly.
 let release=null;s.ctx.sdtNow=()=>null;s.ctx.sdt=()=>new Promise(r=>{release=()=>r({structure:PAPER,figures:[],citations:[],units:UNITS});});
 const reload=()=>{s.core.first=fakeView('primary');s.core._primaryView=s.core.first.view;s.core.second=fakeView('secondary',{gap:20});s.core._secondaryView=s.core.second.view;};
 reload();s.lt.refresh(s.session);await settle(8);
 assert.equal(s.lt.status(s.session).attaching,true,'the re-attach reads the paper');assert.equal(typeof release,'function');
 reload();release();await settle(12);
 const st=s.lt.status(s.session);
 assert.equal(st.mode,'side');assert.equal(st.attaching,false);assert.equal(st.openedSplit,true,'still this module\'s');assert.equal(st.notice,'');
 assert.equal(texts(s.core.second,0).length,3);
 await s.lt.setMode(s.session,'off');
 assert.deepEqual(s.core.calls,[['toggleVerticalSplit',true],['disableSplitView']],'so turning off closes it');
 assertClean(s.core.first,'original');assertClean(s.core.second,'translated pane');
});

test('a split the reader closes while a reload\'s new start reads the paper is not opened again: the mode is off and says why',{timeout:30000},async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const s=setup({cache:allCached(),loading:true});
 const going=s.lt.setMode(s.session,'side',{byPress:true});
 await settle();
 assert.equal(s.lt.status(s.session).attaching,true,'waiting for the new pane');
 // The paper's structure is read again for the new start, slowly.
 let release=null;s.ctx.sdtNow=()=>null;s.ctx.sdt=()=>new Promise(r=>{release=()=>r({structure:PAPER,figures:[],citations:[],units:UNITS});});
 s.core.first=fakeView('primary');s.core._primaryView=s.core.first.view;
 s.core.second=fakeView('secondary',{gap:20});s.core._secondaryView=s.core.second.view;
 t.mock.timers.tick(150);await settle(8);
 assert.equal(typeof release,'function','the new start reads the paper');
 s.core.userUnsplit();release();await settle(12);t.mock.timers.tick(1000);
 const st=await going;
 assert.deepEqual(s.core.calls,[['toggleVerticalSplit',true]],'the split the reader closed is not opened again');
 assert.equal(st.mode,'off');assert.equal(st.notice,'분할 화면이 닫혀 레이아웃 번역을 껐습니다.');assert.equal(st.openedSplit,false);
 assertClean(s.core.first,'original');
});

test('a split the reader closes while a re-attach reads the paper (after a reload) is not opened again; the panel\'s toggle pressed meanwhile turns the mode off, as it shows it on; side asked for by the module\'s own call opens it',{timeout:30000},async()=>{
 for(const press of [false,'toggle',true]){
  const s=setup({cache:allCached()});
  await s.lt.setMode(s.session,'side');
  let release=null;s.ctx.sdtNow=()=>null;s.ctx.sdt=()=>new Promise(r=>{release=()=>r({structure:PAPER,figures:[],citations:[],units:UNITS});});
  s.core.first=fakeView('primary');s.core._primaryView=s.core.first.view;s.core.second=fakeView('secondary',{gap:20});s.core._secondaryView=s.core.second.view;
  s.lt.refresh(s.session);await settle(8);
  assert.equal(s.lt.status(s.session).attaching,true,'the re-attach reads the paper');
  s.core.userUnsplit();
  // The tile and the toolbar send the other mode of the one shown (reader-assist setLayoutMode): during a re-attach, off.
  if(press==='toggle')s.lt.setMode(s.session,s.lt.status(s.session).mode==='off'?'side':'off',{byPress:true});
  else if(press)s.lt.setMode(s.session,'side',{byPress:true});
  release();await settle(12);
  const st=s.lt.status(s.session);
  if(press==='toggle'){
   assert.deepEqual(s.core.calls,[['toggleVerticalSplit',true]],'nothing is opened again');
   assert.equal(st.mode,'off','turned off');assert.equal(st.openedSplit,false);
   assertClean(s.core.first,'original');
  }else if(!press){
   assert.deepEqual(s.core.calls,[['toggleVerticalSplit',true]],'the split the reader closed is not opened again');
   assert.equal(st.mode,'off');assert.equal(st.notice,'분할 화면이 닫혀 레이아웃 번역을 껐습니다.');assert.equal(st.openedSplit,false);
   assertClean(s.core.first,'original');
  }else{
   assert.deepEqual(s.core.calls,[['toggleVerticalSplit',true],['toggleVerticalSplit',true]],'pressed: opened again');
   assert.equal(st.mode,'side');assert.equal(st.notice,'');assert.equal(st.openedSplit,true);
   assert.equal(texts(s.core.second,0).length,3,'and translated in its new pane');
   await s.lt.setMode(s.session,'off');assertClean(s.core.first,'original');assertClean(s.core.second,'translated pane');
  }
 }
});

test('a split the reader puts in place of ours after its pane loaded, before the panes were joined, stays open when the mode is turned off',async()=>{
 const s=setup({cache:allCached()});
 // The original is still loading, so the panes are joined only once it has.
 s.core.first=fakeView('primary',{loading:true});s.core._primaryView=s.core.first.view;
 const going=s.lt.setMode(s.session,'side');
 await settle();
 const mine=s.core.second;
 assert.equal(s.lt.status(s.session).attaching,true);
 s.core.userUnsplit();const theirs=s.core.userSplit();
 s.core.first.loaded();
 const st=await going;
 await s.lt.setMode(s.session,'off');
 assert.deepEqual(s.core.calls,[['toggleVerticalSplit',true]],'their split was not closed');
 assert.equal(s.core.splitType,'vertical');assert.equal(s.core._secondaryView,theirs.view);
 assert.equal(st.mode,'off','not joined to their pane');assert.equal(st.error,'');assert.equal(st.notice,'분할 화면이 닫혀 레이아웃 번역을 껐습니다.');assert.equal(st.openedSplit,false);
 assertClean(s.core.first,'original');assertClean(mine,'the closed pane');assertClean(theirs,'their pane');
});

test('a new pane slow to load is still this module\'s: the panes are joined once it has, and turning off closes the split it opened',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const s=setup({cache:allCached(),loading:true});
 const going=s.lt.setMode(s.session,'side');
 await settle();
 t.mock.timers.tick(5000);await settle();
 assert.equal(s.lt.status(s.session).attaching,true,'a pane still loading is waited for');
 s.core.second.loaded();
 const st=await going;
 assert.equal(st.mode,'side');assert.equal(st.openedSplit,true);
 assert.equal(texts(s.core.second,0).length,3);
 await s.lt.setMode(s.session,'off');
 assert.deepEqual(s.core.calls,[['toggleVerticalSplit',true],['disableSplitView']]);
 assert.equal(s.core.splitType,null);
 assertClean(s.core.first,'original');assertClean(s.core.second,'translated pane');
});

test('a pane Zotero makes only a moment after the split opens is this module\'s too, and its split closes with the mode',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const s=setup({cache:allCached()});
 s.core.toggleVerticalSplit=enable=>{s.core.calls.push(['toggleVerticalSplit',enable]);s.core.splitType='vertical';};
 const going=s.lt.setMode(s.session,'side');
 await settle();
 assert.equal(s.core._secondaryView,null);
 s.core.second=fakeView('secondary',{gap:20});s.core._secondaryView=s.core.second.view;
 t.mock.timers.tick(1000);
 const st=await going;
 assert.equal(st.mode,'side');assert.equal(st.openedSplit,true);
 await s.lt.setMode(s.session,'off');
 assert.deepEqual(s.core.calls,[['toggleVerticalSplit',true],['disableSplitView']]);
 assertClean(s.core.second,'translated pane');
});

test('the wait for a pane the reader has closed ends at once, long before the 20 s a slow pane is given; pressed or not, the reader\'s own close is no failure to open the panel for',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const s=setup({loading:true});
 const going=s.lt.setMode(s.session,'side',{byPress:true});
 await settle();
 s.core.userUnsplit();
 t.mock.timers.tick(1000);await settle();
 const st=s.lt.status(s.session);
 assert.equal(st.mode,'off','given up within a second');assert.equal(st.error,'');assert.equal(st.notice,'분할 화면이 닫혀 레이아웃 번역을 껐습니다.');
 assert.equal(st.attaching,false);assert.equal(st.byPress,false,'the press does not make it the panel\'s to open for');
 assert.deepEqual(s.statuses.filter(x=>x.error),[],'no error at any point');
 await going;
 const told=s.statuses.length;
 t.mock.timers.tick(20000);await settle();
 assert.equal(s.statuses.length,told,'nothing of the wait is left to go off later');
 assert.deepEqual(s.core.calls,[['toggleVerticalSplit',true]]);
 assert.equal(s.service.calls.length,0);
});

test('translation only gives up at once on an original the reader has replaced while it was loading',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const s=setup({cache:allCached()});
 s.core.first=fakeView('primary',{loading:true});s.core._primaryView=s.core.first.view;
 const going=s.lt.setMode(s.session,'only');
 await settle();
 const old=s.core.first;
 s.core.first=fakeView('primary');s.core._primaryView=s.core.first.view;
 t.mock.timers.tick(1000);await settle();
 const st=s.lt.status(s.session);
 assert.equal(st.mode,'off');assert.equal(st.error,'이 PDF를 아직 여는 중입니다. 잠시 뒤 다시 시도하세요.');
 await going;
 assertClean(old,'the replaced original');assertClean(s.core.first,'the new original');
 assert.deepEqual(s.core.calls,[]);
});

test('turning off closes the split only while the pane this module made is still in it',async()=>{
 const s=setup({cache:allCached()});
 await s.lt.setMode(s.session,'side');
 const mine=s.core.second;
 // The reader closes it and splits again before the next refresh has looked.
 s.core.userUnsplit();const theirs=s.core.userSplit();
 await s.lt.setMode(s.session,'off');
 assert.deepEqual(s.core.calls,[['toggleVerticalSplit',true]]);
 assert.equal(s.core.splitType,'vertical');assert.equal(s.core._secondaryView,theirs.view);
 assert.equal(s.lt.status(s.session).openedSplit,false);
 assertClean(s.core.first,'original');assertClean(mine,'the closed pane');assertClean(theirs,'their pane');
});

test('another target language in the settings shows that language\'s cached translations',async()=>{
 const cache=new Map([['KO|'+unit('1').text,'한국어 번역'],['JA|'+unit('1').text,'日本語の翻訳']]);
 const s=setup({cache,probe:true});
 await s.lt.setMode(s.session,'only');
 const a=s.core.first;
 assert.deepEqual(texts(a,0),['한국어 번역']);
 s.service.code='JA';
 s.lt.refresh(s.session);await settle(8);
 assert.deepEqual(texts(a,0),['日本語の翻訳']);
 assert.equal(pageEl(a,0).querySelector('.sc-lt-layer').getAttribute('lang'),'ja');
 assert.equal(a.doc.querySelectorAll('.sc-lt-ctl').length,1);
 s.lt.detach(s.session);
 assertClean(a,'after detach');
});

test('translation only lays the translation over the one view; switching modes moves it and detach takes it all',async()=>{
 const s=setup({cache:allCached()});
 await s.lt.setMode(s.session,'only');
 const a=s.core.first;
 assert.deepEqual(s.core.calls,[]);
 assert.equal(texts(a,0).length,3);
 assert.ok(a.doc.querySelector('body > .sc-lt-ctl'));
 assert.equal(s.lt.status(s.session).openedSplit,false);
 await s.lt.setMode(s.session,'side');
 const b=s.core.second;
 assert.equal(ours(a),0,'the original is uncovered again');
 assert.equal(texts(b,0).length,3);
 s.lt.detach(s.session);
 assert.deepEqual(s.core.calls,[['toggleVerticalSplit',true],['disableSplitView']],'detach closes the split it opened');
 assertClean(a,'original');assertClean(b,'translated pane');
 assert.equal(s.lt.mode(s.session),'off');
 // A user's own split is left open by translation only.
 const h=setup({split:'vertical',cache:allCached()});
 await h.lt.setMode(h.session,'only');
 assert.deepEqual(h.core.calls,[]);assert.equal(h.core.splitType,'vertical');
 assert.equal(texts(h.core.first,0).length,3);
 assert.equal(ours(h.core.second),0);
 h.lt.detach(h.session);
});

test('scrolling to new pages queues them, the newest view first',async()=>{
 const s=setup();
 await s.lt.setMode(s.session,'only');
 const a=s.core.first,first=s.service.calls[0];
 for(const p of first.paragraphs)first.deliver(p.id,'번역 '+p.id);
 first.finish();await settle();
 a.render(3);a.render(4);
 a.container.scrollTop=3110;a.scroll();
 await sleep(360);
 assert.equal(s.service.calls.length,2);
 assert.deepEqual(s.service.calls[1].paragraphs.map(p=>p.id),['lt:8','lt:9','lt:7'],'the page shown most, then the one above it');
 assert.equal(s.lt.status(s.session).page,5);
 assert.equal(waiting(a,4),2);
 s.lt.detach(s.session);
 assertClean(a,'after detach');
});

test('a failure says whether a press asked for it and names a structure it could not have: the panel opens only for a press, and only once',async()=>{
 // The panel's press: byPress rides on the failure it ends in, and the structure that could not be had is named.
 const s=setup({sdt:false});
 const st=await s.lt.setMode(s.session,'side',{byPress:true});
 assert.equal(st.mode,'off');assert.equal(st.errorCode,'structure');
 const told=s.statuses.at(-1);
 assert.equal(told.error,'이 PDF에서 문단 위치를 읽지 못해 레이아웃 번역을 할 수 없습니다.');assert.equal(told.byPress,true);assert.equal(told.errorCode,'structure');
 assert.equal(s.lt.status(s.session).byPress,false,'the press is spent with its attempt');
 // Without a press (an attach the panel did not ask for) it is false.
 const q=setup({sdt:false});await q.lt.setMode(q.session,'side');
 assert.equal(q.statuses.at(-1).byPress,false);assert.equal(q.statuses.at(-1).errorCode,'structure');
 // The control's own buttons are presses too: 나란히 from 번역만 when Zotero cannot open the split.
 const c=setup({cache:allCached()});
 await c.lt.setMode(c.session,'only');
 assert.equal(c.lt.status(c.session).byPress,false);
 c.core.toggleVerticalSplit=()=>{throw new Error('no split here');};
 button(c.core.first,'원문과 나란히 보기').click();await settle(8);
 const failed=c.statuses.at(-1);
 assert.equal(failed.mode,'off');assert.equal(failed.error,'분할 화면을 열지 못했습니다.');assert.equal(failed.byPress,true);assert.equal(failed.errorCode,'');
 // The split Zotero would not open was logged, as it should be; it is this test's own doing, so it leaves the shared list.
 const mine=LOGGED.findIndex(e=>/no split here/.test(String(e&&e.message||e)));assert.ok(mine>=0);LOGGED.splice(mine,1);
 // An attach the module starts itself, after a reload, is not a press: its failure is only noted.
 const r=setup({cache:allCached()});
 await r.lt.setMode(r.session,'side',{byPress:true});
 assert.equal(r.lt.status(r.session).byPress,false,'spent once the attach is done');
 r.ctx.sdtNow=()=>null;r.ctx.sdt=async()=>null;
 r.core.first=fakeView('primary');r.core._primaryView=r.core.first.view;
 r.core.second=fakeView('secondary');r.core._secondaryView=r.core.second.view;
 r.lt.refresh(r.session);await settle(8);
 const after=r.statuses.at(-1);
 assert.equal(after.mode,'off');assert.equal(after.errorCode,'structure');assert.equal(after.byPress,false);
 // A press on such an attach while it is still under way makes its failure the press's.
 const j=setup({cache:allCached()});
 await j.lt.setMode(j.session,'side');
 let release;const gate=new Promise(res=>{release=res;});
 j.ctx.sdtNow=()=>null;j.ctx.sdt=async()=>{await gate;return null;};
 j.core.first=fakeView('primary');j.core._primaryView=j.core.first.view;
 j.core.second=fakeView('secondary');j.core._secondaryView=j.core.second.view;
 j.lt.refresh(j.session);await settle(4);
 assert.equal(j.lt.status(j.session).attaching,true);assert.equal(j.lt.status(j.session).byPress,false);
 await j.lt.setMode(j.session,'side',{byPress:true});
 assert.equal(j.lt.status(j.session).byPress,true,'joined, not started again');
 release();await settle(8);
 const joined=j.statuses.at(-1);
 assert.equal(joined.mode,'off');assert.equal(joined.errorCode,'structure');assert.equal(joined.byPress,true);
});

test('nothing happens without the paper\'s structure, and nothing is left behind',async()=>{
 const s=setup({sdt:false});
 const st=await s.lt.setMode(s.session,'side');
 assert.equal(st.mode,'off');
 assert.equal(st.error,'이 PDF에서 문단 위치를 읽지 못해 레이아웃 번역을 할 수 없습니다.');
 assert.deepEqual(s.core.calls,[]);
 assert.equal(s.service.calls.length,0);
 assertClean(s.core.first,'original');
 // Without a reader core at all.
 const bare=LT.create({t:x=>x});
 assert.equal((await bare.setMode({reader:{},destroyed:false},'side')).mode,'off');
 assert.equal(bare.mode(null),'off');
 bare.refresh(null);bare.detach(null);bare.stop(null);
});

test('a dark page gets dark boxes with light ink',async()=>{
 const s=setup({cache:allCached(),paper:[28,28,30]});
 await s.lt.setMode(s.session,'only');
 const box=boxes(s.core.first,0)[0];
 assert.equal(box.style.getPropertyValue('background'),'rgb(28, 28, 30)');
 assert.equal(box.style.getPropertyValue('color'),'#f2f2f2');
 s.lt.detach(s.session);
});

test('a translation longer than its box is set at the smallest size, and keeps that size; one that fits gets the original size',async()=>{
 const probe=parseHTML('<!DOCTYPE html><html><body></body></html>').document.createElementNS('http://www.w3.org/1999/xhtml','div');
 const proto=Object.getPrototypeOf(probe),saved=['clientHeight','scrollHeight'].map(k=>[k,Object.getOwnPropertyDescriptor(proto,k)]);
 const isBox=el=>el.getAttribute&&el.getAttribute('class')==='sc-lt-box'&&el.hasAttribute('data-key');
 Object.defineProperty(proto,'clientHeight',{configurable:true,get(){return isBox(this)?20:0;}});
 Object.defineProperty(proto,'scrollHeight',{configurable:true,get(){return isBox(this)?(this.textContent.includes('긴')?40:20):0;}});
 try{
  const cache=allCached();cache.set('KO|'+unit('1').text,'긴 번역 '.repeat(30));
  const s=setup({cache});
  await s.lt.setMode(s.session,'only');
  const a=s.core.first,[head,long]=boxes(a,0);
  const max=Number(long.getAttribute('data-max')),want=Math.round(max*LT.MIN_FIT*100)/100;
  assert.equal(long.style.getPropertyValue('font-size'),'calc(var(--total-scale-factor, var(--scale-factor, 1)) * '+want+'px)');
  assert.equal(head.style.getPropertyValue('font-size'),'calc(var(--total-scale-factor, var(--scale-factor, 1)) * '+Math.round(Number(head.getAttribute('data-max'))*100)/100+'px)','a box that fits gets the original size');
  a.reset(0,false);a.render(0);
  assert.equal(boxes(a,0)[1].style.getPropertyValue('font-size'),'calc(var(--total-scale-factor, var(--scale-factor, 1)) * '+want+'px)','drawn again at the size it found');
  s.lt.detach(s.session);
 }finally{
  for(const [k,d] of saved){if(d)Object.defineProperty(proto,k,d);else delete proto[k];}
 }
});

test('a detached session leaves no state and a destroyed one is detached by the next call',async()=>{
 const s=setup({cache:allCached()});
 await s.lt.setMode(s.session,'side');
 const a=s.core.first,b=s.core.second;
 s.session.destroyed=true;
 s.lt.refresh(s.session);
 assertClean(a,'original');assertClean(b,'translated pane');
 assert.equal(s.lt.mode(s.session),'off');
 assert.equal((await s.lt.setMode(s.session,'side')).mode,'off','a destroyed session does not start again');
 assert.deepEqual(s.core.calls,[['toggleVerticalSplit',true],['disableSplitView']]);
});

test('a run sends at most 40 paragraphs; the rest go in the next run',async()=>{
 const many=Array.from({length:45},(_,i)=>({key:String(i),type:'paragraph',text:'Paragraph number '+i+' of a long first page.',parts:[{ref:[i],rects:[[0,72,760-i*15,540,772-i*15]],length:40,size:9}]}));
 const s=setup({units:many});
 await s.lt.setMode(s.session,'only');
 assert.equal(s.service.calls[0].paragraphs.length,40);
 s.service.calls[0].finish();await settle();
 assert.equal(s.service.calls.length,2);
 assert.deepEqual(s.service.calls[1].paragraphs.map(p=>p.id),['lt:40','lt:41','lt:42','lt:43','lt:44']);
 s.lt.detach(s.session);
});

test('a run still finishing in the service is waited for, and then the queue goes on',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const s=setup();
 s.service.running={finish(){}};
 await s.lt.setMode(s.session,'only');
 assert.equal(s.service.calls.length,0);
 assert.equal(s.lt.status(s.session).error,'','a busy service is not an error');
 s.service.running=null;
 t.mock.timers.tick(1500);await settle();
 assert.equal(s.service.calls.length,1);
 s.lt.detach(s.session);
});

/* ---- the size measured on the page, the colour around each box, the zoom put back --------------------- */
test('the colour around a box is read just outside its two side edges; a column through a picture says nothing; the zoom to put back keeps a fitting zoom by its name',()=>{
 const at=LT.edgeColumns({fx0:0.1,fy0:0.2,fx1:0.6,fy1:0.3},612,792);
 assert.deepEqual(at,{xs:[59,368],y:158,height:80},'one column left of the box, one right of it, over its height');
 assert.equal(LT.edgeColumns({fx0:0,fy0:0.2,fx1:1,fy1:0.3},612,792),null,'both columns off the canvas: nothing to read');
 assert.deepEqual(LT.edgeColumns({fx0:0,fy0:0.2,fx1:0.5,fy1:0.3},612,792).xs,[307],'one off it: the other is read');
 assert.equal(LT.edgeColumns({fx0:0.1,fy0:0.2,fx1:0.6,fy1:0.2},612,792),null,'no height');
 assert.equal(LT.edgeColumns(null,612,792),null);assert.equal(LT.edgeColumns({fx0:0,fy0:0,fx1:1,fy1:1},0,0),null);
 const px=(rgb,n)=>{const a=new Uint8ClampedArray(n*4);for(let i=0;i<n;i++)a.set([...rgb,255],i*4);return a;};
 assert.deepEqual(LT.dominantColour([px([234,226,208],90),px([255,255,255],10)],1,0.6),[234,226,208],'a tinted panel');
 assert.equal(LT.dominantColour([px([20,80,160],40),px([200,60,40],35),px([255,255,255],25)],1,0.6),null,'a picture: no colour wins');
 assert.deepEqual(LT.dominantColour([px([20,80,160],40),px([255,255,255],25)]),[20,80,160],'without a share asked, the commonest still wins');
 assert.deepEqual(LT.zoomToRestore({value:'page-width',scale:0.7}),{value:'page-width'});
 assert.deepEqual(LT.zoomToRestore({value:'auto',scale:1}),{value:'auto'});
 assert.deepEqual(LT.zoomToRestore({value:'1.3',scale:1.3}),{scale:1.3});
 assert.equal(LT.zoomToRestore({value:'',scale:0}),null);assert.equal(LT.zoomToRestore(null),null);
});

test('a translation is set at the largest size that fits its box, the original\'s size when it fits; a one-line box does not wrap',async()=>{
 const probe=parseHTML('<!DOCTYPE html><html><body></body></html>').document.createElementNS('http://www.w3.org/1999/xhtml','div');
 const proto=Object.getPrototypeOf(probe),keys=['clientHeight','scrollHeight','clientWidth','scrollWidth'],saved=keys.map(k=>[k,Object.getOwnPropertyDescriptor(proto,k)]);
 const isBox=el=>el.getAttribute&&el.getAttribute('class')==='sc-lt-box'&&el.hasAttribute('data-key');
 const px=el=>{const m=/\* ([\d.]+)px\)/.exec(el.style.getPropertyValue('font-size')||'');return m?Number(m[1]):0;};
 // A box 100 x 20: the long translation fits up to 0.8 of its original size, the others at any size.
 Object.defineProperty(proto,'clientHeight',{configurable:true,get(){return isBox(this)?20:0;}});
 Object.defineProperty(proto,'clientWidth',{configurable:true,get(){return isBox(this)?100:0;}});
 Object.defineProperty(proto,'scrollHeight',{configurable:true,get(){if(!isBox(this))return 0;const max=Number(this.getAttribute('data-max'));return this.textContent.includes('긴')&&px(this)>max*0.8+1e-6?30:20;}});
 Object.defineProperty(proto,'scrollWidth',{configurable:true,get(){return isBox(this)?100:0;}});
 try{
  const cache=allCached();cache.set('KO|'+unit('1').text,'긴 번역 '.repeat(8));
  const s=setup({cache});
  await s.lt.setMode(s.session,'only');
  const a=s.core.first,[head,long]=boxes(a,0);
  const max=Number(long.getAttribute('data-max'));
  assert.equal(px(long),Math.round(max*0.8*100)/100,'the largest share that fits, found in six halvings');
  assert.ok(px(long)>Math.round(max*LT.MIN_FIT*100)/100,'not the smallest');
  assert.equal(px(head),Math.round(Number(head.getAttribute('data-max'))*100)/100,'the original size where it fits');
  assert.ok(Number(head.getAttribute('data-max'))>=Number(head.getAttribute('data-size')),'the original size is never below the estimate');
  assert.equal(head.getAttribute('data-line'),'one','the heading is one line');
  assert.equal(long.hasAttribute('data-line'),false,'a paragraph wraps');
  assert.match(LT.VIEW_CSS,/\.sc-lt-box\[data-line=one\]\{[^}]*white-space:nowrap/);
  s.lt.detach(s.session);
 }finally{
  for(const [k,d] of saved){if(d)Object.defineProperty(proto,k,d);else delete proto[k];}
 }
});

test('a box over a tinted panel takes the panel\'s colour, read around the box; the page around it stays the page\'s',async()=>{
 const s=setup({cache:allCached(),paper:[255,255,255]});
 // A beige panel behind the first paragraph of page 1 (PDF y 560..680 is canvas y 112..232), from x 60 to 560.
 const tint=[234,226,208],inPanel=(x,y)=>x>=60&&x<=560&&y>=100&&y<=240;
 for(const canvas of s.core.first.doc.querySelectorAll('.page[data-page-number="1"] canvas'))
  canvas.getContext=()=>({getImageData:(x,y,w,h)=>{const data=new Uint8ClampedArray(w*h*4);let k=0;for(let yy=y;yy<y+h;yy++)for(let xx=x;xx<x+w;xx++){data.set([...(inPanel(xx,yy)?tint:[255,255,255]),255],k*4);k++;}return {data};}});
 await s.lt.setMode(s.session,'only');
 const [head,para]=boxes(s.core.first,0);
 assert.equal(para.style.getPropertyValue('background'),'rgb(234, 226, 208)','the panel\'s colour');
 assert.equal(para.style.getPropertyValue('color'),'#1c1c1e');
 assert.equal(head.style.getPropertyValue('background'),'rgb(255, 255, 255)','the heading outside it keeps the page\'s');
 s.lt.detach(s.session);
});

test('turning 나란히 보기 off puts back the zoom the reader had: a number as that number, a fitting zoom by its name; not for a split the reader had, nor once the mode is back on',async()=>{
 const wait=()=>sleep(LT.RESTORE_AFTER+60);
 // A number.
 const s=setup({cache:allCached()}),pv=s.core.first.pv;
 pv.currentScale=1.3;pv.currentScaleValue='1.3';
 await s.lt.setMode(s.session,'side');
 pv.currentScale=0.7;pv.currentScaleValue='0.7';   // the half pane's zoom
 await s.lt.setMode(s.session,'off');
 assert.equal(pv.currentScale,0.7,'not at once: the pane is laid out at its new width first');
 await wait();
 assert.equal(pv.currentScale,1.3,'the width it had before');
 // A fitting zoom, by its name: page-width fits the full width again.
 const n=setup({cache:allCached()}),npv=n.core.first.pv;npv.currentScaleValue='page-width';
 await n.lt.setMode(n.session,'side');npv.currentScaleValue='0.7';
 await n.lt.setMode(n.session,'off');await wait();
 assert.equal(npv.currentScaleValue,'page-width');
 // The reader's own split is left as it is, and so is the zoom.
 const h=setup({split:'vertical',cache:allCached()}),hpv=h.core.first.pv;hpv.currentScale=1.3;hpv.currentScaleValue='1.3';
 await h.lt.setMode(h.session,'side');hpv.currentScale=0.9;
 await h.lt.setMode(h.session,'off');await wait();
 assert.equal(hpv.currentScale,0.9);
 // Turned on again before the moment: the zoom is the mode's again, not put back.
 const r=setup({cache:allCached()}),rpv=r.core.first.pv;rpv.currentScale=1.3;rpv.currentScaleValue='1.3';
 await r.lt.setMode(r.session,'side');rpv.currentScale=0.7;
 await r.lt.setMode(r.session,'off');await r.lt.setMode(r.session,'side');await wait();
 assert.equal(rpv.currentScale,0.7);
 for(const x of [s,n,h,r])x.lt.detach(x.session);
});

/* ---- a translation set as the original is ----------------------------------------------------------- */
/* A page whose blocks carry their lines: `n` lines `pitch` apart, each `glyph` high, the first at `top`, the last
   ending at `short` of the width. With `letters`, the map carries a width for every character that is not a space
   (i and l `thin`, e a o n `round`, the others 5), so the kind of face can be read from it. */
const lines78=(text,page,x1,x2,top,n,{glyph=8,pitch=12,indent=0,short=0.6,letters=null}={})=>{
 const solid=[...text].filter(c=>c!==' '),per=Math.ceil(solid.length/n);
 return JSON.stringify(Array.from({length:n},(_,i)=>{
  const y2=top-i*pitch,w=letters?solid.slice(i*per,(i+1)*per).map(c=>c==='i'||c==='l'?letters[0]:('eaon'.includes(c)?letters[1]:5)):[4,4];
  return [0,page,x1+(i===0?indent:0),y2-glyph,i===n-1?x1+(x2-x1)*short:x2,y2,...w];
 }));
};
const block78=(type,text,page,x1,x2,top,n,opt={},extra={})=>{
 const glyph=opt.glyph||8,pitch=opt.pitch||12;
 return Object.assign({type,anchor:{pageRects:[[page,x1,top-(n-1)*pitch-glyph,x2,top]]},content:[{text,anchor:{textMap:lines78(text,page,x1,x2,top,n,opt)}}]},extra);
};
const BODY78='Contact electrification moves charge between two surfaces that touch and separate, and in a polymer the sign of that charge follows the field at the interface in all cases.';
const SET78={schemaVersion:'1.2.0',catalog:{pages:[0,1,2,3,4].map(i=>({viewRect:[0,0,612,792],label:String(i+1)}))},content:[
 /* 0 */block78('heading','Charge transfer in thin films',0,72,300,720,1,{glyph:14,short:1}),
 /* 1 */block78('paragraph',BODY78,0,72,300,680,5,{indent:10,letters:[2.8,4.7]}),
 /* 2 */block78('paragraph','DOI: 10.1000/example.2026.0042',0,72,220,600,1,{short:1}),
 /* 3 */block78('paragraph','The first three lines of a paragraph that goes on',0,72,300,560,3,{short:1},{nextPart:[4]}),
 /* 4 */block78('paragraph','in the next column for twelve lines more.',0,312,540,720,12,{},{previousPart:[3]})
]};
const UNITS78=PSt.translationUnits(SET78);
const KO78='가나다라 마바사 아자차카 타파하 ';
const FLOW78=KO78.repeat(14).trim();
const cache78=(over={})=>new Map(UNITS78.map(u=>['KO|'+u.text,over[u.key]!==undefined?over[u.key]:(u.key==='0'?'박막의 전하 이동':(u.key==='2'?'DOI: 10.1000/example.2026.0042':(u.key==='3'?FLOW78:SAY(u.key))))]));
/* The page's text as pdf.js gives it (paper-text.js pageFromPdfjs): one item a line, the em square's top `up` above
   the line rectangle's top. The heading and the first paragraph share a font with a name that says nothing. */
const look78=({flags='serif',extra=[]}={})=>{
 const items=[],row=(str,x1,x2,y2,size,fontName,more={},up=1)=>items.push(Object.assign({str,x:x1,y:792-y2-up,w:x2-x1,h:size,fontSize:size,fontName,fontFamily:flags},more));
 row('Charge transfer in thin films',72,300,720,16,'AAAAAA+AdvOT1',{bold:true,italic:false});
 for(let i=0;i<5;i++)row('a line of the first paragraph',72,300,680-12*i,9,'AAAAAA+AdvOT1',{bold:false,italic:false},2);
 row('DOI: 10.1000/example.2026.0042',72,220,600,8,'BBBBBB+AdvOT2',{bold:false,italic:false});
 for(let i=0;i<3;i++)row('a line of the second paragraph',72,300,560-12*i,9,'BBBBBB+AdvOT2',{bold:false,italic:false},2);
 for(let i=0;i<12;i++)row('a line of the second paragraph',312,540,720-12*i,9,'BBBBBB+AdvOT2',{bold:false,italic:false},2);
 return {width:612,height:792,transform:[1,0,0,-1,0,792],items:items.concat(extra)};
};
function setup78({cache=cache78(),look=look78(),font=null,breakAt=null,paper=null,hold=false}={}){
 const s=setup({cache,units:UNITS78,paper}),asked=[];
 let release=()=>{};
 const gate=hold?new Promise(r=>{release=r;}):Promise.resolve();
 s.ctx.pageText=async(session,number)=>{asked.push(number);await gate;return typeof look==='function'?look(number):(number===1?look:null);};
 if(font)s.ctx.layoutFont=()=>font;
 if(breakAt)s.ctx.breakAt=breakAt;
 return Object.assign(s,{asked,release});
}
const px78=(el,prop='font-size')=>{const m=/\* (-?[\d.]+)px\)/.exec(el.style.getPropertyValue(prop)||'');return m?Number(m[1]):0;};
const byKey=(v,key)=>boxes(v,0).find(b=>b.getAttribute('data-key')===key);
const pct78=v=>Math.round(v*100000)/1000+'%';
/* Boxes as laid out: every box `height` high; `over(box)` says whether its text runs out of it as it is set now. */
function withLayout(over,run,{height=40}={}){
 const probe=parseHTML('<!DOCTYPE html><html><body></body></html>').document.createElementNS('http://www.w3.org/1999/xhtml','div');
 const proto=Object.getPrototypeOf(probe),keys=['clientHeight','scrollHeight','clientWidth','scrollWidth'],saved=keys.map(k=>[k,Object.getOwnPropertyDescriptor(proto,k)]);
 const isBox=el=>el.getAttribute&&el.getAttribute('class')==='sc-lt-box'&&el.hasAttribute('data-key');
 Object.defineProperty(proto,'clientHeight',{configurable:true,get(){return isBox(this)?height:0;}});
 Object.defineProperty(proto,'clientWidth',{configurable:true,get(){return isBox(this)?100:0;}});
 Object.defineProperty(proto,'scrollHeight',{configurable:true,get(){return isBox(this)?(over(this)?height+10:height):0;}});
 Object.defineProperty(proto,'scrollWidth',{configurable:true,get(){return isBox(this)?100:0;}});
 const done=()=>{for(const [k,d] of saved){if(d)Object.defineProperty(proto,k,d);else delete proto[k];}};
 let out;try{out=run();}catch(e){done();throw e;}
 return out&&typeof out.then==='function'?out.finally(done):(done(),out);
}

test('the colour the original prints its text in is read from its letters: a red title keeps its red, black letters and their tinted edges say nothing, and the ink always reads on its paper',()=>{
 const row=list=>{const d=new Uint8ClampedArray(list.length*4);list.forEach((c,i)=>d.set([...c,255],i*4));return d;};
 const white=[255,255,255],red=[180,17,26],soft=[230,150,155];
 const title=row([white,white,soft,red,red,red,soft,white,white,soft,red,red,red,red,soft,white]);
 assert.deepEqual(LT.textColour([title,title,title],white),red,'the letters\' own colour, their soft edges left out');
 const black=row([white,[120,60,60],[20,20,20],[10,10,10],[15,15,15],[60,60,120],white,[120,60,60],[12,12,12],[18,18,18],[60,60,120],white]);
 assert.equal(LT.textColour([black,black,black],white),null,'black letters with red and blue fringes');
 assert.equal(LT.textColour([row([white,white,red,white])],white),null,'too few pixels to say');
 assert.equal(LT.textColour([row([white,white,white,white,white,white,white,white])],white),null,'no letters');
 assert.equal(LT.textColour([],white),null);assert.equal(LT.textColour(null,null),null);
 const clear=new Uint8ClampedArray(8*4);for(let i=0;i<8;i++)clear.set([180,17,26,0],i*4);
 assert.equal(LT.textColour([clear],white),null,'a pixel that is not painted is not a letter');
 // Every second pixel only.
 assert.deepEqual(LT.textColour([row([red,white,red,white,red,white,red,white,red,white,red,white,red,white])],white,2),red);
 assert.equal(LT.textColour([row([white,red,white,red,white,red,white,red,white,red,white,red,white,red])],white,2),null,'the pixels in between are not read');
 // On a dark page the letters are the light pixels.
 const dark=[28,28,30],gold=[240,200,60];
 assert.deepEqual(LT.textColour([row([dark,gold,gold,gold,dark,gold,gold,gold,dark])],dark),gold);
 const ratio=(css,paper)=>{const c=/rgb\((\d+), (\d+), (\d+)\)/.exec(css).slice(1).map(Number),lin=v=>{v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4);},L=x=>0.2126*lin(x[0])+0.7152*lin(x[1])+0.0722*lin(x[2]);return (Math.max(L(c),L(paper))+0.05)/(Math.min(L(c),L(paper))+0.05);};
 assert.equal(LT.textInk(red,white),'rgb(180, 17, 26)','a colour that reads is kept as it is');
 const pale=LT.textInk([250,180,60],white);
 assert.notEqual(pale,'rgb(250, 180, 60)');assert.ok(ratio(pale,white)>=4.5,'a pale orange is darkened until it reads: '+pale);
 assert.ok(ratio(pale,white)<7,'and no further than it must be: '+pale);
 const deep=LT.textInk([40,40,160],dark);
 assert.ok(ratio(deep,dark)>=4.5,'a deep blue on a dark page is lightened: '+deep);
 assert.equal(LT.textInk(null,white),'');assert.equal(LT.textInk([1,2],white),'');
 // Three rows through the middle of the letters of a line.
 assert.deepEqual(LT.lineRows({fx0:0.1,fy0:0.1,fx1:0.5,fy1:0.12},1000,1000),{x:100,width:400,ys:[108,111,114],step:3});
 assert.deepEqual(LT.lineRows({fx0:0.1,fy0:0.1,fx1:0.2,fy1:0.12},1000,1000),{x:100,width:100,ys:[108,111,114],step:1});
 assert.equal(LT.lineRows({fx0:0.1,fy0:0.1,fx1:0.102,fy1:0.12},1000,1000),null,'too narrow');
 assert.equal(LT.lineRows({fx0:0.1,fy0:0.1,fx1:0.5,fy1:0.101},1000,1000),null,'too low');
 assert.equal(LT.lineRows(null,1000,1000),null);assert.equal(LT.lineRows({fx0:0,fy0:0,fx1:1,fy1:1},4,4),null);
});

test('a box says in CSS how the original sets its text: the distance between lines, flush sides, the first line set in or the others hanging, the face, the weight, and the room of a one-line box',()=>{
 const fr={fx0:0.1,fy0:0.2,fx1:0.5,fy1:0.3},colours={background:'rgb(255, 255, 255)',color:'#1c1c1e'};
 const scale='calc(var(--total-scale-factor, var(--scale-factor, 1)) * ';
 const plain=LT.boxCss(fr,9,colours);
 assert.equal(LT.boxCss(fr,9,colours,null),plain);
 assert.equal(LT.boxCss(fr,9,colours,{line:0,align:'start',indent:0,family:'',bold:false,italic:false,room:0}),plain,'nothing to say: as before');
 const css=LT.boxCss(fr,9,colours,{line:12,align:'justify',fill:false,indent:10,family:'serif',bold:true,italic:true,room:0});
 assert.ok(css.startsWith(plain));
 assert.ok(css.includes('line-height:'+scale+'12px);'));
 assert.ok(css.includes('text-align:justify;'));assert.ok(!css.includes('text-align-last'),'the last line of a paragraph stays ragged');
 assert.ok(css.includes('text-indent:'+scale+'10px);'));
 assert.ok(css.includes('font-family:'+LT.SERIF+';'));assert.ok(css.includes('font-weight:700;'));assert.ok(css.includes('font-style:italic;'));
 assert.ok(LT.boxCss(fr,9,colours,{align:'justify',fill:true}).includes('text-align:justify;text-align-last:justify;'),'a rectangle filled to its last line with more to come');
 assert.ok(LT.boxCss(fr,9,colours,{align:'center'}).includes('text-align:center;'));
 const hang=LT.boxCss(fr,9,colours,{indent:-12});
 assert.ok(hang.includes('padding-left:'+scale+'12px);text-indent:'+scale+'-12px);'),'the first line starts left of the others');
 assert.ok(!LT.boxCss(fr,9,colours,{family:'sans'}).includes('font-family'),'the layer\'s own face');
 // A one-line box may grow to its room and no further.
 const wide=LT.boxCss(fr,9,colours,{room:0.7});
 assert.ok(wide.includes('width:auto;min-width:40%;max-width:70%;'));assert.ok(!wide.includes('translateX'));
 const mid=LT.boxCss(fr,9,colours,{room:0.7,centred:true});
 assert.ok(mid.includes('left:30%;transform:translateX(-50%);justify-content:center;'),'from the middle of its place to both sides');
 assert.equal(LT.boxCss(fr,9,colours,{room:0.4}),plain,'no more room than it has');
 assert.match(LT.SERIF,/^"Noto Serif KR",.*"Batang",serif$/);
 assert.match(LT.VIEW_CSS,/\.sc-lt-cover\{position:absolute;/);
});

test('a translation that does not fit keeps the original\'s size with its lines closer; only when lines of 1.25 do not fit either does the text get smaller',()=>{
 const {document}=parseHTML('<!DOCTYPE html><html><body><div id="layer"></div></body></html>');
 const layer=document.getElementById('layer');
 const add=(key,attrs,text)=>{const b=document.createElement('div');b.setAttribute('class','sc-lt-box');b.setAttribute('data-key',key);for(const [k,v] of Object.entries(attrs))b.setAttribute(k,String(v));b.textContent=text;layer.appendChild(b);return b;};
 const fits=add('a/0/0',{'data-max':9,'data-size':9,'data-pitch':13.5},'맞음');
 const closer=add('b/0/0',{'data-max':9,'data-size':9,'data-pitch':13.5},'줄');
 const smaller=add('c/0/0',{'data-max':9,'data-size':9,'data-pitch':13.5},'작게');
 const old=add('d/0/0',{'data-max':10,'data-size':10},'옛');
 const tightAlready=add('e/0/0',{'data-max':10,'data-size':10,'data-pitch':11},'좁은');
 const blank=document.createElement('div');blank.setAttribute('class','sc-lt-box');blank.setAttribute('data-blank','true');layer.appendChild(blank);
 const mem={fit:new Map(),pitch:new Map(),flow:new Map(),fitted:new Set()};
 // `closer` fits with lines of 12.6 or less; `smaller` at 0.7 of its size or less; `old` at 0.9 or less.
 const over=b=>{
  const f=px78(b),l=px78(b,'line-height');
  if(b===closer)return l>12.6+1e-6;
  if(b===smaller)return f>9*0.7+1e-6;
  if(b===old)return f>10*0.9+1e-6;
  if(b===tightAlready)return f>10*0.8+1e-6;
  return false;
 };
 const moved=withLayout(over,()=>LT.fitLayer(layer,mem));
 assert.deepEqual(moved,[]);
 // What fits keeps the original's size, and its lines move apart as far as it still fits (here, as far as they may).
 assert.equal(px78(fits),9);assert.equal(px78(fits,'line-height'),Math.round(13.5*LT.LOOSE*100)/100,'what fits fills its box like the original');
 assert.equal(mem.fit.get('a/0/0'),1);assert.equal(mem.pitch.get('a/0/0'),Math.round(13.5*LT.LOOSE*100)/100);
 assert.equal(px78(closer),9,'the size stays');
 const l=px78(closer,'line-height');
 assert.ok(l<=12.6+1e-6&&l>12.6-0.2,'the widest distance that fits, in four halvings between 11.25 and 13.5: '+l);
 assert.equal(mem.fit.get('b/0/0'),1);assert.equal(mem.pitch.get('b/0/0'),Math.round(l*100)/100);
 const f=mem.fit.get('c/0/0');
 assert.ok(f<=0.7+1e-6&&f>0.68,'the largest share that fits: '+f);
 assert.equal(px78(smaller),Math.round(9*f*100)/100);
 assert.equal(px78(smaller,'line-height'),Math.round(9*LT.LINE*f*100)/100,'lines of 1.25 of the size it has');
 assert.ok(mem.fit.get('d/0/0')<=0.9&&mem.fit.get('d/0/0')>0.88);
 assert.equal(old.style.getPropertyValue('line-height'),'','a box without the original\'s distance keeps the layer\'s');
 assert.equal(mem.pitch.has('d/0/0'),false);
 const t=mem.fit.get('e/0/0');
 assert.ok(t<=0.8&&t>0.78,'lines already closer than 1.25 are not opened: '+t);
 assert.equal(px78(tightAlready,'line-height'),Math.round(11*t*100)/100);
 assert.deepEqual([...mem.fitted].sort(),['a/0/0','b/0/0','c/0/0','d/0/0','e/0/0']);
 // What was found is not measured again.
 fits.style.setProperty('font-size','calc(var(--total-scale-factor, var(--scale-factor, 1)) * 5px)');
 withLayout(()=>true,()=>LT.fitLayer(layer,mem));
 assert.equal(px78(fits),5);
 // A box not laid out yet waits.
 const later={fit:new Map(),pitch:new Map(),flow:new Map(),fitted:new Set()};
 assert.deepEqual(LT.fitLayer(layer,later),[]);assert.equal(later.fitted.size,0);
 assert.equal(LT.LINE_STEPS,4);
});

test('a paragraph over two columns is poured on the page itself: the first column keeps what its lines hold, the next begins there, and the places are kept',()=>{
 const {document}=parseHTML('<!DOCTYPE html><html><body><div id="layer"></div></body></html>');
 const layer=document.getElementById('layer');
 const T='하나 둘 셋 넷 다섯 여섯 일곱 여덟 아홉 열';
 const add=(key,unit,flow,from,text,align)=>{const b=document.createElement('div');b.setAttribute('class','sc-lt-box');b.setAttribute('data-key',key);b.setAttribute('data-unit',unit);b.setAttribute('data-flow',flow);b.setAttribute('data-from',String(from));b.setAttribute('data-max','9');b.setAttribute('data-pitch','12');if(align)b.setAttribute('data-align',align);b.textContent=text;layer.appendChild(b);return b;};
 const a=add('7/0/0','7','0/3',0,T.slice(0,8),'justify'),b=add('7/1/0','7','1/3',9,T.slice(9,16),'justify'),c=add('7/2/0','7','2/3',17,T.slice(17));
 const lone=add('8/0/0','8','0/2',0,'짧은 글','justify'),tail=add('8/1/0','8','1/2',5,'');
 const mem={fit:new Map(),pitch:new Map(),flow:new Map(),fitted:new Set()};
 const seen=[];
 // The first column holds 11 characters of what it is given, the second 9; the short paragraph fits whole.
 const measure=box=>{seen.push(box.textContent);return box===a?11:(box===b?9:box.textContent.length);};
 const moved=withLayout(()=>false,()=>LT.fitLayer(layer,mem,{textOf:key=>key==='7'?T:'짧은 글',measure}));
 assert.deepEqual(moved,['7','8'],'the paragraphs whose places were found');
 assert.equal(seen[0],T,'the first is measured holding all of the text');
 assert.equal(a.textContent,T.slice(0,11).trim());
 assert.equal(seen[1],T.slice(11).trim(),'the second holding the rest');
 assert.equal(a.textContent+' '+b.textContent+' '+c.textContent,T,'all of it, in order, nothing twice');
 assert.equal(mem.flow.get('7')[0],0);assert.equal(mem.flow.get('7')[1],11);
 assert.equal(T.slice(mem.flow.get('7')[2]).trim(),c.textContent,'the third begins where the second ended');
 assert.equal(a.style.getPropertyValue('text-align-last'),'justify','a column filled to its last line stands flush there too');
 assert.equal(lone.textContent,'짧은 글');assert.equal(tail.textContent,'','nothing is left for the second');
 assert.equal(lone.style.getPropertyValue('text-align-last'),'','the paragraph ends here: its last line stays ragged');
 assert.deepEqual(mem.flow.get('8'),[0,4],'its second rectangle begins at the end');
 // Measured again with the places it has: nothing moves.
 const still={fit:new Map(),pitch:new Map(),flow:new Map(mem.flow),fitted:new Set()};
 assert.deepEqual(withLayout(()=>false,()=>LT.fitLayer(layer,still,{textOf:key=>key==='7'?T:'짧은 글',measure:box=>box===a?11:(box===b?9:box.textContent.length)})),[]);
 // A box that cannot be measured keeps the text it was drawn with, and the places stay.
 const again={fit:new Map(),pitch:new Map(),flow:new Map(),fitted:new Set()};
 a.textContent='그대로';
 const none=withLayout(()=>false,()=>LT.fitLayer(layer,again,{textOf:()=>T,measure:()=>{throw new Error('no layout');}}));
 assert.deepEqual(none,[]);assert.equal(a.textContent,'그대로');assert.equal(again.flow.size,0);
});

test('a page waits for its own text, then every paragraph is set as the original is: its size, its lines, its sides, its first line, its face',async()=>{
 const s=setup78({hold:true});
 await s.lt.setMode(s.session,'only');await settle();
 const a=s.core.first;
 assert.deepEqual(s.asked,[1],'the page\'s text is asked for once');
 assert.equal(boxes(a,0).length,0,'no translation drawn at a guessed size');
 assert.equal(waiting(a,0),5,'every rectangle of a translated paragraph waits, like one being translated');
 s.release();await settle();
 assert.equal(waiting(a,0),0);
 assert.deepEqual(boxes(a,0).map(b=>b.getAttribute('data-key')),['0/0/0','1/0/0','3/0/0','3/1/0'],'the line that says the DOI over again gets no box: the original stays');
 assert.deepEqual(s.asked,[1],'and not asked again');
 const head=byKey(a,'0/0/0'),para=byKey(a,'1/0/0'),left=byKey(a,'3/0/0'),right=byKey(a,'3/1/0');
 assert.equal(head.getAttribute('data-max'),'16','the size the page\'s text has, not the height of the line (14)');
 assert.equal(px78(head),16);assert.equal(head.getAttribute('data-line'),'one');
 assert.equal(head.style.getPropertyValue('font-weight'),'700');
 assert.equal(head.style.getPropertyValue('height'),pct78(16*1.3/792),'a line of its size high');
 assert.equal(para.getAttribute('data-max'),'9');assert.equal(px78(para),9);
 assert.equal(para.getAttribute('data-pitch'),'12');assert.equal(px78(para,'line-height'),12,'the original\'s distance between lines');
 assert.equal(para.style.getPropertyValue('text-align'),'justify');assert.equal(px78(para,'text-indent'),10);
 assert.equal(para.style.getPropertyValue('height'),pct78(60/792),'five lines of 12');
 assert.equal(para.style.getPropertyValue('font-weight'),'');
 // The first paragraph's letters say a serif face; the heading shares its font, and is set alike.
 assert.equal(para.style.getPropertyValue('font-family'),LT.SERIF);
 assert.equal(head.style.getPropertyValue('font-family'),LT.SERIF);
 // The second paragraph's font says nothing by its name or its letters, and every font of the page is flagged a serif.
 assert.equal(left.style.getPropertyValue('font-family'),'');
 assert.equal(left.getAttribute('data-flow'),'0/2');assert.equal(right.getAttribute('data-flow'),'1/2');
 assert.equal(left.getAttribute('data-from'),'0');assert.equal(Number(right.getAttribute('data-from')),left.textContent.length+1);
 assert.equal(left.textContent+' '+right.textContent,FLOW78);
 assert.equal(left.style.getPropertyValue('text-align-last'),'justify','filled, with more in the next column');
 assert.equal(right.style.getPropertyValue('text-align-last'),'');
 // What hangs out of the title's line is covered, under the boxes.
 const layer=pageEl(a,0).querySelector('.sc-lt-layer'),covers=Array.from(layer.querySelectorAll('.sc-lt-cover'));
 assert.equal(covers.length,1,'the title\'s descenders; the paragraphs\' rectangles hold theirs');
 assert.equal(layer.firstChild,covers[0],'before every box');
 assert.equal(covers[0].style.getPropertyValue('background'),head.style.getPropertyValue('background'));
 assert.ok(parseFloat(covers[0].style.getPropertyValue('height'))>parseFloat(head.style.getPropertyValue('height')));
 assert.equal(covers[0].textContent,'');
 // Drawn again (pdf.js emptied the page): no second question, the same boxes.
 a.reset(0,false);a.render(0);
 assert.deepEqual(s.asked,[1]);assert.equal(boxes(a,0).length,4);
 s.lt.detach(s.session);assertClean(a,'after detach');
 assert.equal(s.logs.length,0);
});

test('a page whose text cannot be read is set by the lines alone, and a font\'s flag counts only where the page\'s fonts are flagged differently',async()=>{
 const none=setup78({look:null});
 await none.lt.setMode(none.session,'only');await settle();
 const head=byKey(none.core.first,'0/0/0'),para=byKey(none.core.first,'1/0/0');
 assert.equal(head.getAttribute('data-max'),'14','the height of its line');
 assert.equal(para.getAttribute('data-pitch'),'12');assert.equal(para.style.getPropertyValue('text-align'),'justify');
 assert.equal(para.style.getPropertyValue('font-family'),LT.SERIF,'the letters\' widths still say the face');
 assert.equal(pageEl(none.core.first,0).querySelectorAll('.sc-lt-cover').length,0);
 none.lt.detach(none.session);
 const bad=setup78({look:()=>{throw new Error('the page cannot be read');}});
 await bad.lt.setMode(bad.session,'only');await settle();
 assert.equal(boxes(bad.core.first,0).length,4,'drawn all the same');
 bad.lt.detach(bad.session);
 // One font flagged a sans face: now the flags tell the fonts apart, and the second paragraph's says serif.
 const mixed=setup78({look:look78({extra:[{str:'Journal of Tests',x:400,y:30,w:100,h:8,fontSize:8,fontName:'CCCCCC+AdvOT3',fontFamily:'sans-serif'}]})});
 await mixed.lt.setMode(mixed.session,'only');await settle();
 assert.equal(byKey(mixed.core.first,'3/0/0').style.getPropertyValue('font-family'),LT.SERIF);
 mixed.lt.detach(mixed.session);
 const flagged=setup78({look:look78({flags:'sans-serif'})});
 await flagged.lt.setMode(flagged.session,'only');await settle();
 assert.equal(byKey(flagged.core.first,'3/0/0').style.getPropertyValue('font-family'),'');
 assert.equal(byKey(flagged.core.first,'1/0/0').style.getPropertyValue('font-family'),LT.SERIF,'the letters before the flag');
 flagged.lt.detach(flagged.session);
});

test('the reader\'s choice of face sets every box in it; left alone, each box takes the original\'s',async()=>{
 const face=async font=>{
  const s=setup78({font});
  await s.lt.setMode(s.session,'only');await settle();
  const out=['0/0/0','1/0/0','3/0/0'].map(k=>byKey(s.core.first,k).style.getPropertyValue('font-family'));
  s.lt.detach(s.session);
  return out;
 };
 assert.deepEqual(await face('match'),[LT.SERIF,LT.SERIF,'']);
 assert.deepEqual(await face(null),[LT.SERIF,LT.SERIF,'']);
 assert.deepEqual(await face('serif'),[LT.SERIF,LT.SERIF,LT.SERIF]);
 assert.deepEqual(await face('sans'),['','','']);
 assert.deepEqual(await face('gothic'),[LT.SERIF,LT.SERIF,''],'a value that is none of the three is the original\'s');
});

test('a title printed in red is translated in red, and black text keeps the box\'s own ink',async()=>{
 const s=setup78({paper:[255,255,255]});
 // The title's line is PDF y 706..720, canvas y 72..86: red letters on every third pixel there, black ones in the body.
 const red=[180,17,26],black=[20,20,20],white=[255,255,255];
 const pixel=(x,y)=>x<72||x>300||x%3?white:(y>=72&&y<=86?red:(y>=112&&y<=170?black:white));
 for(const canvas of s.core.first.doc.querySelectorAll('.page[data-page-number="1"] canvas'))
  canvas.getContext=()=>({getImageData:(x,y,w,h)=>{const data=new Uint8ClampedArray(w*h*4);let k=0;for(let yy=y;yy<y+h;yy++)for(let xx=x;xx<x+w;xx++){data.set([...pixel(xx,yy),255],k*4);k++;}return {data};}});
 await s.lt.setMode(s.session,'only');await settle();
 const head=byKey(s.core.first,'0/0/0'),para=byKey(s.core.first,'1/0/0');
 assert.equal(head.style.getPropertyValue('color'),'rgb(180, 17, 26)');
 assert.equal(head.style.getPropertyValue('background'),'rgb(255, 255, 255)');
 assert.equal(para.style.getPropertyValue('color'),'#1c1c1e');
 const cover=pageEl(s.core.first,0).querySelector('.sc-lt-cover');
 assert.equal(cover.style.getPropertyValue('background'),'rgb(255, 255, 255)');
 s.lt.detach(s.session);
});

test('the columns of a poured paragraph take what the page says they hold, and a page drawn again at another zoom is measured again',async()=>{
 let holds=42;const measured=[];
 const s=setup78({breakAt:box=>{measured.push(box.getAttribute('data-key'));return Math.min(holds,box.textContent.length);}});
 await withLayout(()=>false,async()=>{
  await s.lt.setMode(s.session,'only');await settle();
  const a=s.core.first;
  let left=byKey(a,'3/0/0'),right=byKey(a,'3/1/0');
  // Measured with the original's lines, then once more with its lines apart: the layout here says it fits.
  assert.deepEqual(measured,['3/0/0','3/0/0'],'the first column is measured, the last takes the rest');
  assert.equal(left.textContent,FLOW78.slice(0,42).trim());
  assert.equal(right.textContent,FLOW78.slice(42).trim());
  // Drawn again at the same zoom: the places found are kept and nothing is measured.
  a.reset(0,false);a.render(0);
  left=byKey(a,'3/0/0');right=byKey(a,'3/1/0');
  assert.deepEqual(measured,['3/0/0','3/0/0']);
  assert.equal(left.getAttribute('data-from'),'0');assert.equal(right.getAttribute('data-from'),'42');
  assert.equal(left.textContent,FLOW78.slice(0,42).trim());
  // At another zoom a line may break elsewhere: measured again.
  holds=52;
  a.pv.currentScale=1.5;a.render(0);
  left=byKey(a,'3/0/0');right=byKey(a,'3/1/0');
  assert.deepEqual(measured,['3/0/0','3/0/0','3/0/0','3/0/0']);
  assert.equal(left.textContent,FLOW78.slice(0,52).trim());
  assert.equal(right.textContent,FLOW78.slice(52).trim());
  s.lt.detach(s.session);
 });
});

test('a translation shorter than its original moves its lines apart until its box is as full as the original\'s, a poured paragraph all alike',()=>{
 const {document}=parseHTML('<!DOCTYPE html><html><body><div id="layer"></div></body></html>');
 const layer=document.getElementById('layer');
 const add=(key,attrs,text)=>{const b=document.createElement('div');b.setAttribute('class','sc-lt-box');b.setAttribute('data-key',key);for(const [k,v] of Object.entries(attrs))b.setAttribute(k,String(v));b.textContent=text;layer.appendChild(b);return b;};
 // Every box holds 24 characters with lines 12 apart, fewer as its lines move apart.
 const room=b=>24*12/(px78(b,'line-height')||12);
 const over=b=>b.textContent.length>room(b)+1e-9;
 const measure=b=>Math.min(b.textContent.length,Math.floor(room(b)+1e-9));
 const short=add('1/0/0',{'data-max':9,'data-size':9,'data-pitch':12},'가'.repeat(18));
 const one=add('2/0/0',{'data-max':9,'data-size':9,'data-pitch':12,'data-line':'one'},'제목');
 const bare=add('3/0/0',{'data-max':9,'data-size':9},'가'.repeat(6));
 const T='나'.repeat(40);
 const a=add('4/0/0',{'data-max':9,'data-size':9,'data-pitch':12,'data-unit':'4','data-flow':'0/2','data-from':0},T),b=add('4/1/0',{'data-max':9,'data-size':9,'data-pitch':12,'data-unit':'4','data-flow':'1/2','data-from':24},'');
 // The third rectangle of this one is on the next page: it keeps the original's lines.
 const c=add('5/0/0',{'data-max':9,'data-size':9,'data-pitch':12,'data-unit':'5','data-flow':'0/3','data-from':0},'다'.repeat(30)),d=add('5/1/0',{'data-max':9,'data-size':9,'data-pitch':12,'data-unit':'5','data-flow':'1/3','data-from':24},'');
 const mem={fit:new Map(),pitch:new Map(),flow:new Map(),fitted:new Set()};
 const texts={4:T,5:'다'.repeat(30)};
 const moved=withLayout(over,()=>LT.fitLayer(layer,mem,{textOf:key=>texts[key]||'',measure}));
 const l=px78(short,'line-height');
 assert.ok(l>15.25&&l<=16+1e-9,'18 characters where 24 fit: lines up to 16 apart, the widest found in four halvings: '+l);
 assert.equal(px78(short),9,'the size stays the original\'s');assert.equal(mem.pitch.get('1/0/0'),Math.round(l*100)/100);
 assert.equal(px78(one,'line-height'),12,'a line of its own stays where it is');
 assert.equal(bare.style.getPropertyValue('line-height'),'','a box without the original\'s distance keeps the layer\'s');
 const la=px78(a,'line-height'),lb=px78(b,'line-height');
 assert.equal(la,lb,'both columns of a paragraph alike');
 assert.ok(la>13.5&&la<=12*1.2+1e-9,'40 characters over two boxes of 24: lines up to 14.4 apart: '+la);
 assert.equal(a.textContent+b.textContent,T,'poured again at the distance found: all of it, nothing twice');
 assert.ok(!over(a)&&!over(b),'and it fits');
 assert.equal(mem.flow.get('4')[1],a.textContent.length,'the place where the second begins is kept');
 assert.ok(moved.includes('4'));
 assert.equal(px78(c,'line-height'),12);assert.equal(px78(d,'line-height'),12,'a paragraph that goes on on another page');
 // Room for more than LOOSE allows: no further than that.
 const wide=document.createElement('div');layer.replaceChildren();layer.appendChild(wide);
 wide.setAttribute('class','sc-lt-box');wide.setAttribute('data-key','6/0/0');wide.setAttribute('data-max','9');wide.setAttribute('data-pitch','12');wide.textContent='가';
 const mem2={fit:new Map(),pitch:new Map(),flow:new Map(),fitted:new Set()};
 withLayout(over,()=>LT.fitLayer(layer,mem2,{textOf:()=>'',measure}));
 assert.equal(px78(wide,'line-height'),Math.round(12*LT.LOOSE*100)/100);assert.equal(LT.LOOSE,1.45);
});

test('every listener was added with a plain boolean for capture, and nothing went wrong quietly',()=>{
 assert.deepEqual(NOT_BOOLEAN,[]);
 assert.deepEqual(LOGGED.map(e=>String(e&&e.stack||e)),[]);
});

/* ---- a sentence of the original and its translation, marked together ------------------------------- */
/* One paragraph of three sentences, one to a line, each character 5 wide and a space a gap of 2.5, as Zotero's text
   map gives them ([flags, page, x1, y1, x2, y2, w0, [gap, w], ...]). */
const lineMap=(text,page,x,y1,y2)=>{
 const adv=[];let cur=x,gap=0;
 for(const ch of text){if(ch===' '){gap+=2.5;continue;}if(!adv.length){adv.push(5);cur+=5;}else{adv.push([gap,5]);cur+=gap+5;}gap=0;}
 return JSON.stringify([[0,page,x,y1,cur,y2,...adv]]);
};
const S1='Oxides charge on contact.',S2='Grains of one kind exchange charge too.',S3='Dust in plumes carries charge.';
const LINKED={schemaVersion:'1.2.0',catalog:{pages:[0,1,2,3,4].map(i=>({viewRect:[0,0,612,792],label:String(i+1)}))},
 content:[{type:'paragraph',anchor:{pageRects:[[0,72,672,540,710]]},content:[
  {text:S1+' ',anchor:{textMap:lineMap(S1,0,72,700,710)}},
  {text:S2+' ',anchor:{textMap:lineMap(S2,0,72,686,696)}},
  {text:S3,anchor:{textMap:lineMap(S3,0,72,672,682)}}]}]};
const LINKED_UNITS=PSt.translationUnits(LINKED);
const KO='산화물은 접촉하면 전하를 띤다. 같은 종류의 알갱이도 전하를 주고받는다. 분출 기둥 속 먼지도 전하를 띤다.';
// The pages' places in their window (pdf.js lays them one under the other), as the browser would say them.
const placePages=(v,gap)=>{for(const div of Array.from(v.doc.querySelectorAll('.page[data-page-number]'))){const i=Number(div.getAttribute('data-page-number'))-1;
 div.getBoundingClientRect=()=>({left:0,top:i*(792+gap)-v.container.scrollTop,width:612,height:792,right:612,bottom:i*(792+gap)-v.container.scrollTop+792});}};
// A box's text laid out on one line across the box: characters from..to take their share of its width.
const pc=v=>Number(String(v).replace('%',''))/100;
function oneLine(box,from,to){
 const page=box.closest('.page').getBoundingClientRect(),len=box.textContent.length||1;
 const l=page.left+pc(box.style.left)*page.width,w=pc(box.style.width)*page.width,t=page.top+pc(box.style.top)*page.height,h=pc(box.style.height)*page.height;
 return [{left:l+w*from/len,right:l+w*to/len,top:t,bottom:t+h}];
}
const move=(v,x,y,buttons=0)=>{const e=new v.dom.Event('mousemove');Object.defineProperties(e,{clientX:{value:x},clientY:{value:y},buttons:{value:buttons}});v.doc.dispatchEvent(e);};
const marksOf=(v,sel)=>Array.from(v.doc.querySelectorAll(sel+' .sc-lt-mark')).map(m=>({left:pc(m.style.left),top:pc(m.style.top),width:pc(m.style.width),height:pc(m.style.height)}));
const near=(a,b,why)=>assert.ok(Math.abs(a-b)<0.002,why+': '+a+' against '+b);

test('the sentences of a text, its characters on the page, and which sentence of a translation says which',()=>{
 const cut=t=>PSt.sentenceSpans(t).map(([a,b])=>t.slice(a,b));
 assert.deepEqual(cut('Oxides charge in air1–3. Grains do too (Fig. 2a). E. coli and S. aureus were used by Lee et al. in 2020. It rose 5.3-fold. Why? Yes!'),
  ['Oxides charge in air1–3.','Grains do too (Fig. 2a).','E. coli and S. aureus were used by Lee et al. in 2020.','It rose 5.3-fold.','Why?','Yes!']);
 assert.deepEqual(cut(KO),['산화물은 접촉하면 전하를 띤다.','같은 종류의 알갱이도 전하를 주고받는다.','분출 기둥 속 먼지도 전하를 띤다.'],'a Korean sentence starts with no capital');
 assert.deepEqual(cut('第一句。第二句！第三句'),['第一句。','第二句！','第三句'],'a full stop of Chinese or Japanese has no space after it');
 assert.deepEqual(cut('  '),[]);
 const u=LINKED_UNITS[0];
 assert.equal(u.text,S1+' '+S2+' '+S3);
 const glyphs=PSt.unitGlyphs(LINKED,u),spans=PSt.sentenceSpans(u.text);
 assert.equal(glyphs.filter(Boolean).length,u.text.replace(/\s/g,'').length,'every character that is not a space is placed');
 assert.equal(glyphs[u.text.indexOf(' ')],null,'a space has no box');
 assert.deepEqual(glyphs[0].slice(0,5),[0,72,700,77,710]);
 assert.deepEqual(glyphs[1].slice(0,5),[0,77,700,82,710],'each character after the one before');
 assert.deepEqual(glyphs[7].slice(0,5),[0,104.5,700,109.5,710],'a space is the gap before the next character');
 assert.deepEqual(PSt.spanRects(glyphs,...spans[1]),[[0,72,686,72+5*S2.replace(/ /g,'').length+2.5*6,696]],'a sentence, one rectangle a line');
 assert.deepEqual(PSt.spanRects(glyphs,0,u.text.length).map(r=>r[2]),[700,686,672]);
 // A map without a width for each character shares its line out.
 const rough=PSt.unitGlyphs(PAPER,unit('1'));
 assert.ok(rough.filter(Boolean).length>0&&rough.filter(Boolean).every(g=>g[1]>=72&&g[3]<=540));
 assert.deepEqual(PSt.alignSpans([[0,9],[10,19]],[[0,4],[5,9]],19,9),{ab:[0,1],ba:[0,1]},'as many sentences: one for one');
 assert.deepEqual(PSt.alignSpans([[0,10],[11,20],[21,30]],[[0,15],[16,30]],30,30),{ab:[0,0,1],ba:[0,2]},'else by their place in proportion');
 assert.deepEqual(PSt.alignSpans([],[[0,3]],0,3),{ab:[],ba:[-1]});
});

test('side by side, the pointer on a sentence of the original marks it and its translation, and on the translation marks the original; nothing is left when it closes',async()=>{
 const s=setup({structure:LINKED,units:LINKED_UNITS,cache:new Map([['KO|'+LINKED_UNITS[0].text,KO]]),extra:{textRects:oneLine}});
 await s.lt.setMode(s.session,'side');
 const a=s.core.first,b=s.core.second;flush(a,b);
 placePages(a,10);placePages(b,20);
 assert.equal(texts(b,0).join(''),KO,'the translation is laid over the right pane');
 assert.equal(a.doc.querySelectorAll('style[data-sc-lt-link]').length,0,'the original pane holds nothing of this module before a sentence is marked');
 // The second sentence's line is y 686 to 696 of 792 (PDF space, up).
 move(a,100,792-691);flush(a,b);
 let left=marksOf(a,'.page[data-page-number="1"] .sc-lt-links'),right=marksOf(b,'.page[data-page-number="1"] .sc-lt-layer');
 assert.equal(left.length,1,'one line of the original');
 near(left[0].top+left[0].height/2,(792-691)/792,'on the second sentence');
 assert.equal(a.doc.querySelectorAll('style[data-sc-lt-link]').length,1);
 const box=boxes(b,0)[0],bl=pc(box.style.left),bw=pc(box.style.width),[from,to]=PSt.sentenceSpans(KO)[1];
 assert.equal(right.length,1,'and its translation');
 near(right[0].left,bl+bw*from/KO.length,'from where the second translated sentence starts');
 near(right[0].width,bw*(to-from)/KO.length,'to where it ends');
 // The same sentence again changes nothing; the pointer between the lines of one sentence and the next keeps to one.
 const kept=a.doc.querySelector('.sc-lt-mark');
 move(a,180,792-692);flush(a,b);
 assert.equal(a.doc.querySelector('.sc-lt-mark'),kept);
 // On the translation: its third sentence marks the original's third.
 const [f3,t3]=PSt.sentenceSpans(KO)[2],page=pageEl(b,0).getBoundingClientRect();
 move(b,page.left+(bl+bw*(f3+t3)/2/KO.length)*page.width,page.top+(pc(box.style.top)+pc(box.style.height)/2)*page.height);flush(a,b);
 left=marksOf(a,'.sc-lt-links');right=marksOf(b,'.sc-lt-layer');
 assert.equal(left.length,1);near(left[0].top+left[0].height/2,(792-677)/792,'the third line of the original');
 assert.equal(right.length,1);near(right[0].left,bl+bw*f3/KO.length,'the third translated sentence');
 // Off a sentence, or with a button held (a selection being drawn), nothing is marked.
 move(a,600,10);flush(a,b);
 assert.equal(a.doc.querySelectorAll('.sc-lt-mark').length+b.doc.querySelectorAll('.sc-lt-mark').length,0);
 move(a,100,792-705);flush(a,b);assert.equal(a.doc.querySelectorAll('.sc-lt-mark').length,1,'the first sentence');
 move(a,100,792-705,1);flush(a,b);
 assert.equal(a.doc.querySelectorAll('.sc-lt-mark').length+b.doc.querySelectorAll('.sc-lt-mark').length,0,'a held button clears');
 move(a,100,792-705);flush(a,b);
 a.container.dispatchEvent(new a.dom.Event('mouseleave'));
 assert.equal(a.doc.querySelectorAll('.sc-lt-mark').length,0,'the pointer leaving the pane clears');
 // A zoom takes the marks away (they are measured again at the next move).
 move(a,100,792-705);flush(a,b);assert.equal(b.doc.querySelectorAll('.sc-lt-mark').length,1);
 a.pv.currentScale=1.5;flush(a,b);
 assert.equal(a.doc.querySelectorAll('.sc-lt-mark').length+b.doc.querySelectorAll('.sc-lt-mark').length,0);
 await s.lt.setMode(s.session,'off');
 assertClean(a,'original');
 assert.equal(LOGGED.filter(e=>/sentence|glyph|mark/i.test(String(e&&e.message||e))).length,0);
});

test('translation alone links nothing: there is no original beside it',async()=>{
 const s=setup({structure:LINKED,units:LINKED_UNITS,cache:new Map([['KO|'+LINKED_UNITS[0].text,KO]]),extra:{textRects:oneLine}});
 await s.lt.setMode(s.session,'only');
 const a=s.core.first;flush(a);placePages(a,10);
 move(a,100,792-691);flush(a);
 assert.equal(a.doc.querySelectorAll('.sc-lt-mark').length,0);
 assert.equal(liveIn(a.doc).filter(r=>r.type==='mousemove').length,0,'and listens for no pointer');
 s.lt.detach(s.session);assertClean(a,'only');
});

/* ---- the translation's citations and figure numbers, linked as the original's -------------------------- */
/* A paragraph that cites 1 and 2–3 as superscripts Zotero links to the list, with a formula (SiO2) and a figure; its
   caption; a reference list of three. Synthetic. */
const supCite=(text,refs)=>({text,style:{sup:true},refs});
const CITED={schemaVersion:'1.2.0',catalog:{pages:[0,1,2,3,4].map(i=>({viewRect:[0,0,612,792],label:String(i+1)}))},
 content:[
  /* 0 */{type:'paragraph',anchor:{pageRects:[[0,72,600,540,700]]},content:[
   run('Dust in plumes carries charge',[0,72,690,300,700]),supCite('1',[[2,0]]),run('. Grains of SiO',[0,72,676,200,686]),{text:'2',style:{sub:true}},
   run(' exchange charge',[0,200,676,300,686]),supCite('2–3',[[2,1],[2,2]]),run(' (Fig. 1).',[0,300,676,360,686])]},
  /* 1 */{type:'caption',flowClass:'auxiliary',anchor:{pageRects:[[1,72,300,540,320]]},content:[run('Fig. 1. Charge in a plume.',[1,72,300,540,320])]},
  /* 2 */{type:'list',anchor:{pageRects:[[4,72,100,540,380]]},content:[
   {type:'listitem',reference:true,anchor:{pageRects:[[4,72,360,540,378]]},content:[run('1. A. Author, Dust, 2020.')]},
   {type:'listitem',reference:true,anchor:{pageRects:[[4,72,340,540,358]]},content:[run('2. B. Author, Grains, 2021.')]},
   {type:'listitem',reference:true,anchor:{pageRects:[[4,72,320,540,338]]},content:[run('3. C. Author, Plumes, 2022.')]}]}]};
const CITED_UNITS=PSt.translationUnits(CITED);
const CITED_KO='플룸 속 먼지는 전하를 띤다1. SiO2 알갱이도 전하를 주고받는다 ²⁻³ (그림 1). 약 2배, 3개.';
const CITED_REFS=[{id:'r1',num:1,text:'A. Author, Dust, 2020.'},{id:'r2',num:2,text:'B. Author, Grains, 2021.'},{id:'r3',num:3,text:'C. Author, Plumes, 2022.'}];
const FIGURE_1={id:'main:1',kind:'figure',group:'main',number:1,code:'1',label:'Figure 1',page:2};
const press=(v,node,type,x=5,y=5,extra={})=>{const e=new v.dom.Event(type,{bubbles:true,cancelable:true});Object.defineProperties(e,{clientX:{value:x},clientY:{value:y},shiftKey:{value:!!extra.shift}});node.dispatchEvent(e);return e;};
const linksOf=box=>Array.from(box.querySelectorAll('.sc-lt-ref')).map(l=>[l.textContent,l.getAttribute('data-kind'),l.getAttribute('data-n'),l.getAttribute('data-raised')==='true']);

test('the translation\'s citations are raised and linked, its figure numbers linked, as the original\'s; a press opens them, once, and a drag does not',async()=>{
 const opened=[],targets={refs:CITED_REFS,figures:[]};
 const s=setup({structure:CITED,units:CITED_UNITS,cache:new Map([['KO|'+CITED_UNITS[0].text,CITED_KO]]),
  extra:{linkTargets:()=>targets,openLink:(session,info)=>opened.push(info)}});
 await s.lt.setMode(s.session,'side');
 const b=s.core.second;flush(s.core.first,b);
 const box=boxes(b,0)[0];
 assert.equal(box.textContent,'플룸 속 먼지는 전하를 띤다1. SiO2 알갱이도 전하를 주고받는다2–3 (그림 1). 약 2배, 3개.','a superscript is written as digits, against its word');
 assert.deepEqual(linksOf(box),[['1','cite','1',true],['2–3','cite','2,3',true]],'the citations only, raised: SiO2, 2배 and 3개 are none, and the figures are not read yet');
 assert.equal(box.querySelector('.sc-lt-ref').getAttribute('title'),'[1] A. Author, Dust, 2020.');
 assert.equal(box.querySelector('.sc-lt-ref[data-n="2,3"]').getAttribute('title'),'[2] B. Author, Grains, 2021. (+1)');
 assert.equal(box.children.length,1,'one run in the box (a box of one line is a flexible row)');
 // The panel has read the figures: the layers drawn before are linked again, once.
 targets.figures=[FIGURE_1];
 assert.equal(s.lt.relink(s.session),1);assert.equal(s.lt.relink(s.session),0,'and not again for the same lists');
 const again=boxes(b,0)[0];
 assert.deepEqual(linksOf(again),[['1','cite','1',true],['2–3','cite','2,3',true],['그림 1','fig',null,false]]);
 const fig=again.querySelector('.sc-lt-ref[data-kind="fig"]');
 assert.equal(fig.getAttribute('data-fig'),'main:1');assert.equal(fig.getAttribute('title'),'Figure 1 · p.2 (클릭: 옆에 보기 · Shift+클릭: 크게 보기)');
 // A press on a citation: answered here before Zotero's pointerup (which would go to the original's link there).
 let past=0;const onDoc=()=>past++;b.doc.addEventListener('pointerup',onDoc);b.doc.addEventListener('click',onDoc);
 const cite=again.querySelector('.sc-lt-ref[data-n="2,3"]');
 press(b,cite,'pointerdown');const up=press(b,cite,'pointerup');
 assert.equal(opened.length,1);
 assert.deepEqual({...opened[0],rect:null},{kind:'cite',which:'secondary',unit:'0',label:'2–3',numbers:[2,3],fig:'',panels:[],rect:null,shift:false});
 assert.equal(up.defaultPrevented,true);assert.equal(past,0,'the press goes no further');
 press(b,cite,'click');assert.equal(opened.length,1,'the click after it is the same press');assert.equal(past,0);
 // A drag that ends on a link is a selection's.
 press(b,fig,'pointerdown',5,5);press(b,fig,'pointerup',60,5);
 assert.equal(opened.length,1);assert.equal(past,1,'and Zotero gets it');
 press(b,fig,'pointerdown');press(b,fig,'pointerup',5,5,{shift:true});
 assert.equal(opened.length,2);assert.equal(opened[1].kind,'fig');assert.equal(opened[1].fig,'main:1');assert.equal(opened[1].shift,true);
 // Words that are not a link are Zotero's.
 const plain=again.querySelector('.sc-lt-run');press(b,plain,'pointerdown');press(b,plain,'pointerup');
 assert.equal(opened.length,2);assert.equal(past,2);
 b.doc.removeEventListener('pointerup',onDoc);b.doc.removeEventListener('click',onDoc);
 await s.lt.setMode(s.session,'off');
 assertClean(b,'linked');
});

test('translation alone links on the one view there is, and a translation that cites nothing is left as text',async()=>{
 const opened=[];
 const s=setup({structure:CITED,units:CITED_UNITS,cache:new Map([['KO|'+CITED_UNITS[0].text,'먼지는 전하를 띤다. 약 2배이다.'],['KO|'+CITED_UNITS[1].text,'그림 1. 플룸 속 전하.']]),
  extra:{linkTargets:()=>({refs:CITED_REFS,figures:[FIGURE_1]}),openLink:(session,info)=>opened.push(info)}});
 await s.lt.setMode(s.session,'only');
 const a=s.core.first;flush(a);
 assert.equal(boxes(a,0)[0].querySelector('.sc-lt-ref'),null,'no citation in it');
 assert.equal(boxes(a,0)[0].textContent,'먼지는 전하를 띤다. 약 2배이다.');
 a.render(1);flush(a);
 const label=boxes(a,1)[0].querySelector('.sc-lt-ref');
 assert.equal(label.textContent,'그림 1');
 press(a,label,'pointerdown');press(a,label,'pointerup');
 assert.equal(opened.length,1);assert.equal(opened[0].which,'primary');
 s.lt.detach(s.session);assertClean(a,'only');
});

test('the view style links as the original does, raises a citation without moving its line, and hides Zotero\'s citation tint on a translated page',()=>{
 const css=LT.VIEW_CSS;
 assert.ok(css.includes('.sc-lt-ref{pointer-events:auto;cursor:pointer;'));
 assert.ok(css.includes('text-decoration-style:dotted')&&css.includes('.sc-lt-ref[data-kind=fig]{text-decoration-style:solid'),'a citation dotted, a figure a line');
 assert.ok(css.includes('.sc-lt-ref[data-raised]{position:relative;top:-.5em;font-size:.7em;line-height:0;'));
 assert.ok(css.includes('.sc-lt-box[data-ink=dark] .sc-lt-ref{'),'on dark paper, a lighter blue');
 assert.ok(css.includes('.page:has(> .sc-lt-layer[data-shown]) > .annotationOverlay > .overlayRect:is([style*="118, 198, 255"]'));
});

/* ---- the translation column beside the paper ------------------------------------------------------------
   The panel lends the column's body (an element of its own document) and says whether the page the reader stays on is
   translated by itself (머문 쪽 자동 번역); nothing of the column is put in the paper's views. */
function columnSetup(opts={}){
 const panel=parseHTML('<!DOCTYPE html><html><body><div class="sc-tc-body"></div></body></html>');
 const body=panel.document.querySelector('.sc-tc-body'),auto={on:opts.auto!==false};
 const s=setup({...opts,extra:{columnBody:()=>body,columnAuto:()=>auto.on,...(opts.extra||{})}});
 return {...s,body,auto,panel};
}
const colUnits=body=>Array.from(body.querySelectorAll('[data-unit]')).map(n=>[n.getAttribute('data-unit'),n.getAttribute('data-state')]);
// The reader turns to page n (from 1), as pdf.js says it: its page number, then pagechanging.
const turnTo=(s,n)=>{s.core.first.pv.currentPageNumber=n;s.core.first.bus.emit('pagechanging',{pageNumber:n});};
const finishJob=(job,keys=null)=>{for(const p of job.paragraphs)if(!keys||keys.includes(p.unit.key))job.deliver(p.id,SAY(p.unit.key));job.finish();};

test('the column shows the page the reader is on, sentence by sentence, from the cache with no request, and the next page once the reader turns to it',async()=>{
 const s=columnSetup({cache:allCached()});
 const st=await s.lt.setMode(s.session,'column');
 assert.equal(st.mode,'column');assert.deepEqual(s.core.calls,[],'no split is opened');
 await sleep(40);
 assert.equal(s.body.getAttribute('data-page'),'1');
 assert.deepEqual(colUnits(s.body),[['0','done'],['1','done'],['3','done']],'the page\'s paragraphs in reading order, the picture left out');
 assert.equal(s.body.querySelector('[data-unit="0"]').tagName,'H3','a heading stays a heading');
 assert.equal(s.body.querySelector('[data-unit="1"]').textContent,SAY('1'));
 assert.equal(s.body.querySelector('[data-unit="1"]').getAttribute('lang'),'ko');
 assert.ok(s.body.querySelector('[data-unit="1"] .sc-tc-s[data-s="0"]'),'its sentences are spans the pointer can find');
 assert.equal(s.service.calls.length,0,'nothing is sent');
 assert.deepEqual(s.lt.status(s.session).column,{page:1,pages:5,units:3,done:3,all:false,allDone:5,allPages:5});
 assert.equal(s.lt.status(s.session).line,'번역 완료');
 assert.equal(ours(s.core.first),0,'the paper\'s view holds no layer and no control of this mode');
 turnTo(s,2);await sleep(40);
 assert.equal(s.body.getAttribute('data-page'),'2');
 assert.deepEqual(colUnits(s.body),[['3','done'],['5','done']]);
 assert.equal(s.body.querySelector('[data-unit="3"]').getAttribute('data-cont'),'true','a paragraph begun on the page before says it goes on');
 assert.equal(s.lt.status(s.session).column.page,2);
 await s.lt.setMode(s.session,'off');
 assert.equal(s.body.children.length,0,'off: the body is emptied');assert.equal(s.body.hasAttribute('data-page'),false);
 assert.equal(liveIn(s.panel.document).length,0,'and no listener is left on it');
 assertClean(s.core.first,'column');
});

test('with 머문 쪽 자동 번역 off a page shows its original under 이 쪽 번역, which sends that page alone; on, the page the reader stays on is sent',async()=>{
 const s=columnSetup({auto:false});
 await s.lt.setMode(s.session,'column');await sleep(40);
 assert.equal(s.service.calls.length,0,'off: nothing is sent');
 assert.deepEqual(colUnits(s.body),[['0','todo'],['1','todo'],['3','todo']]);
 assert.equal(s.body.querySelector('[data-unit="1"]').textContent,unit('1').text,'the original, shown as it is');
 const ask=s.body.querySelector('.sc-tc-ask');assert.equal(ask,s.body.firstElementChild,'the way to translate it comes first');
 assert.equal(ask.querySelector('.sc-tc-ask-text').textContent,'이 쪽은 아직 번역하지 않았습니다.');
 const go=ask.querySelector('.sc-tc-ask-btn');assert.equal(go.textContent,'이 쪽 번역');assert.equal(go.getAttribute('data-opens'),'ai');
 go.dispatchEvent(new s.panel.window.Event('click',{bubbles:true}));await sleep(40);
 assert.equal(s.service.calls.length,1);
 assert.deepEqual(s.service.calls[0].paragraphs.map(p=>p.unit.key),['0','1','3'],'that page\'s paragraphs, in reading order');
 assert.deepEqual(colUnits(s.body).map(x=>x[1]),['pending','pending','pending']);
 assert.ok(s.body.querySelector('[data-unit="1"] .sc-tc-skel'),'grey lines while they come');
 assert.equal(s.lt.status(s.session).line,'1쪽 번역 중…');
 finishJob(s.service.calls[0]);await sleep(40);
 assert.deepEqual(colUnits(s.body).map(x=>x[1]),['done','done','done']);assert.equal(s.body.querySelector('.sc-tc-ask'),null);
 turnTo(s,3);await sleep(1000);
 assert.equal(s.service.calls.length,1,'a page reached is not sent while it is off');
 s.auto.on=true;turnTo(s,4);await sleep(40);
 assert.deepEqual(colUnits(s.body),[['7','wait']],'on: grey lines for the page it will send');
 assert.equal(s.service.calls.length,1,'not at once: the reader may be turning past it');
 await sleep(1000);
 assert.equal(s.service.calls.length,2);assert.deepEqual(s.service.calls[1].paragraphs.map(p=>p.unit.key),['7']);
 s.lt.detach(s.session);
});

test('a paragraph that says the same stays the node it is while others come in and the paper is scrolled, so the words selected in it stay selected',async()=>{
 const s=columnSetup({auto:true});
 await s.lt.setMode(s.session,'column');await sleep(1000);
 const job=s.service.calls[0],node=key=>s.body.querySelector('[data-unit="'+key+'"]');
 job.deliver(job.paragraphs.find(p=>p.unit.key==='1').id,SAY('1'));await sleep(40);
 const read=node('1'),words=read.querySelector('.sc-tc-s').firstChild,waiting=node('3');
 // Whatever takes the paragraph out of the column, even to put it back, lets go of a selection in it.
 let left=0;const spy=(on,name,moves)=>{const was=on[name];on[name]=function(...args){if(moves(args))left++;return was.apply(this,args);};};
 for(const name of ['insertBefore','appendChild','removeChild'])spy(s.body,name,args=>args[0]===read);spy(s.body,'replaceChildren',()=>true);spy(read,'remove',()=>true);
 finishJob(job,['0','3']);await sleep(40);
 assert.deepEqual(colUnits(s.body),[['0','done'],['1','done'],['3','done']]);
 assert.ok(node('3')!==waiting,'what came is drawn');assert.equal(node('3').textContent,SAY('3'));
 // A scroll of the paper settles: the page is asked for again, and there is nothing to send.
 s.core.first.scroll();await sleep(1000);
 assert.ok(node('1')===read&&read.querySelector('.sc-tc-s').firstChild===words,'the same words, not others like them');assert.equal(left,0);
 assert.equal(s.service.calls.length,1);
 turnTo(s,2);await sleep(40);assert.ok(!node('1'),'another page, other paragraphs');
 assert.deepEqual(colUnits(s.body).map(x=>x[0]),['3','5']);
 turnTo(s,1);await sleep(40);assert.deepEqual(colUnits(s.body),[['0','done'],['1','done'],['3','done']]);
 assert.equal(node('1').textContent,SAY('1'));
 s.lt.detach(s.session);
});

test('모든 페이지 goes from the page shown to the end and round to the first, a page a request, says how far it got, and stops when asked',async()=>{
 const s=columnSetup({auto:false});
 s.core.first.pv.currentPageNumber=3;
 await s.lt.setMode(s.session,'column');await sleep(40);
 assert.equal(s.lt.translateAllPages(s.session),true);await sleep(20);
 const order=[];
 for(let k=0;k<5;k++){
  const col=s.lt.status(s.session).column;
  assert.equal(col.all,true);assert.equal(col.allDone,k,'pages done so far');assert.equal(col.allPages,5);
  const job=s.service.calls.at(-1);order.push(job.paragraphs.map(p=>p.unit.key).join(','));
  finishJob(job);await sleep(20);
 }
 assert.deepEqual(order,['6','7','8,9','0,1,3','5'],'page 3 to the end, then round from page 1');
 assert.equal(s.service.calls.length,5);
 const col=s.lt.status(s.session).column;
 assert.equal(col.all,false,'done: 모든 페이지 is over');assert.equal(col.allDone,5);
 s.lt.detach(s.session);
 const t=columnSetup({auto:false});
 await t.lt.setMode(t.session,'column');await sleep(40);
 t.lt.translateAllPages(t.session);await sleep(20);
 assert.equal(t.service.calls.length,1);
 const stopped=t.lt.stop(t.session);await sleep(20);
 assert.equal(stopped.stopped,true);assert.equal(t.service.calls[0].stopped,'cancelled','the request under way is cancelled');
 assert.equal(t.lt.status(t.session).column.all,false);assert.equal(t.lt.status(t.session).line,'중지했습니다.');
 await sleep(1000);assert.equal(t.service.calls.length,1,'and nothing more is sent');
 t.lt.detach(t.session);
});

test('a stop for good halts the column with its reason and leaves what came; resume, after the panel picked the next translator, goes on with what was left',async()=>{
 const s=columnSetup();
 await s.lt.setMode(s.session,'column');await sleep(20);
 const first=s.service.calls[0];
 assert.deepEqual(first.paragraphs.map(p=>p.unit.key),['0','1','3'],'on: the page shown is sent at once');
 first.deliver(first.paragraphs[0].id,SAY('0'));first.finish('quota');await sleep(40);
 const status=s.lt.status(s.session);
 assert.equal(status.halted,true);assert.equal(status.error,'The translator refused: quota');assert.equal(status.line,'The translator refused: quota');
 assert.deepEqual(colUnits(s.body),[['0','done'],['1','todo'],['3','todo']],'what came stays; the rest shows its original');
 assert.ok(s.body.querySelector('.sc-tc-ask'),'and can be asked for again');
 turnTo(s,4);await sleep(1000);
 assert.equal(s.service.calls.length,1,'halted: turning pages sends nothing');
 turnTo(s,1);await sleep(40);
 s.service.provider='ai';
 assert.equal(s.lt.resume(s.session),true);await sleep(20);
 assert.equal(s.lt.status(s.session).halted,false);
 assert.equal(s.service.calls.length,2);
 assert.deepEqual(s.service.calls[1].paragraphs.map(p=>p.unit.key),['1','3'],'only what was left of the page');
 assert.equal(s.service.calls[1].opts.provider,'ai','with the translator the panel picked');
 s.lt.detach(s.session);
});

test('이 쪽 다시 번역 asks again for each paragraph of the page past the cache, the translation shown standing until its new one is in',async()=>{
 const s=columnSetup({cache:allCached()});
 const asked=[];let release=null;
 s.service.translateOne=(p,opts)=>{asked.push([p.text,opts.force,opts.provider]);return new Promise(r=>{release=()=>r({text:'다시: '+p.text,provider:'deepl'});});};
 await s.lt.setMode(s.session,'column');await sleep(40);
 const done=s.lt.retranslatePage(s.session);await sleep(10);
 assert.deepEqual(asked,[[unit('0').text,true,'deepl']],'one paragraph at a time, past the cache');
 assert.equal(s.lt.status(s.session).running,true);
 assert.equal(s.body.querySelector('[data-unit="0"]').textContent,SAY('0'),'the translation shown stands meanwhile');
 assert.equal(await s.lt.retranslatePage(s.session),false,'one run at a time');
 for(let k=0;k<3;k++){release();await sleep(10);}
 assert.equal(await done,true);await sleep(40);
 assert.equal(asked.length,3);
 assert.equal(s.body.querySelector('[data-unit="1"]').textContent,'다시: '+unit('1').text);
 assert.equal(s.lt.status(s.session).running,false);
 s.lt.detach(s.session);
});

test('the column\'s page as text (이 쪽 복사) and every translated paragraph with the heading it stands under and its first page (노트로 저장)',async()=>{
 const cache=new Map([['KO|'+unit('0').text,SAY('0')],['KO|'+unit('1').text,SAY('1')],['KO|'+unit('6').text,SAY('6')]]);
 const s=columnSetup({cache,auto:false});
 await s.lt.setMode(s.session,'column');await sleep(40);
 assert.deepEqual(s.lt.pageTexts(s.session),[{id:'0',type:'heading',text:unit('0').text,translation:SAY('0')},{id:'1',type:'paragraph',text:unit('1').text,translation:SAY('1')},{id:'3',type:'paragraph',text:unit('3').text,translation:''}]);
 assert.deepEqual(s.lt.translated(s.session).map(x=>[x.id,x.heading,x.page,x.translation]),[['0','',1,SAY('0')],['1',unit('0').text,1,SAY('1')],['6',unit('0').text,3,SAY('6')]]);
 s.lt.detach(s.session);
 assert.deepEqual(s.lt.pageTexts(s.session),[],'off: no page');
});

test('in the column, the pointer on a sentence of the paper brings its translation into sight: a third of the way down, smoothly, only when it is out of sight, and not while the reader moves the column',async()=>{
 const s=columnSetup({structure:LINKED,units:LINKED_UNITS,cache:new Map([['KO|'+LINKED_UNITS[0].text,KO]]),auto:false,extra:{textRects:oneLine}});
 await s.lt.setMode(s.session,'column');await sleep(40);
 const a=s.core.first;placePages(a,10);
 const p=s.body.querySelector('[data-unit="'+LINKED_UNITS[0].key+'"]'),first=p.querySelector('.sc-tc-s[data-s="0"]'),second=p.querySelector('.sc-tc-s[data-s="1"]');
 // The column: 400 high at 100 on the screen, 2000 of translation in it, at its top.
 const scrolled=[];let top=0;
 Object.defineProperty(s.body,'scrollTop',{get:()=>top,set:v=>{top=v;},configurable:true});
 Object.defineProperty(s.body,'scrollHeight',{value:2000,configurable:true});
 Object.defineProperty(s.body,'clientHeight',{value:400,configurable:true});
 s.body.getBoundingClientRect=()=>({left:900,right:1300,top:100,bottom:500,width:400,height:400});
 s.body.scrollTo=o=>{scrolled.push(o);top=o.top;};
 const place=(node,y)=>{node.getBoundingClientRect=()=>({left:910,right:1290,top:y,bottom:y+40,width:380,height:40});};
 place(first,300);place(second,900);
 move(a,100,792-691);flush(a);
 assert.equal(second.getAttribute('data-hot'),'true','the translated sentence is marked');
 assert.deepEqual(scrolled,[{top:680,behavior:'smooth'}],'brought a third of the way down: 800 below the column\'s top, less a third of what is left of it');
 // A sentence in sight stays where it is.
 move(a,100,792-705);flush(a);
 assert.equal(first.getAttribute('data-hot'),'true');assert.equal(scrolled.length,1);
 // Less motion, for a reader who asked for it.
 s.panel.window.matchMedia=q=>({matches:/reduce/.test(q)});
 place(second,-300);
 move(a,100,792-691);flush(a);
 assert.deepEqual(scrolled.at(-1),{top:160,behavior:'auto'},'up as well: 680 less 400 above the column\'s top, less a third');
 place(first,-500);
 move(a,100,792-705);flush(a);
 assert.deepEqual(scrolled.at(-1),{top:0,behavior:'auto'},'never above the top');
 // The reader moving the column: it does not follow meanwhile.
 s.body.dispatchEvent(new s.panel.window.Event('wheel',{bubbles:true}));
 place(second,1200);
 move(a,100,792-691);flush(a);
 assert.equal(second.getAttribute('data-hot'),'true','still marked');
 assert.equal(scrolled.length,3,'not moved');
 // The pointer in the column marks the original and leaves the column where it is.
 const over=node=>{const e=new s.panel.window.Event('mousemove',{bubbles:true});Object.defineProperty(e,'buttons',{value:0});node.dispatchEvent(e);};
 place(first,1500);over(first);flush(a);
 assert.equal(first.getAttribute('data-hot'),'true');assert.equal(scrolled.length,3);
 s.lt.detach(s.session);
});

test('in the column the sentence under the pointer is marked with its original on the page, and a citation pressed is opened by the panel',async()=>{
 const s=columnSetup({structure:LINKED,units:LINKED_UNITS,cache:new Map([['KO|'+LINKED_UNITS[0].text,KO]]),auto:false,extra:{textRects:oneLine}});
 await s.lt.setMode(s.session,'column');await sleep(40);
 const a=s.core.first;placePages(a,10);
 const p=s.body.querySelector('[data-unit="'+LINKED_UNITS[0].key+'"]'),second=p.querySelector('.sc-tc-s[data-s="1"]');
 const over=(node,buttons=0)=>{const e=new s.panel.window.Event('mousemove',{bubbles:true});Object.defineProperty(e,'buttons',{value:buttons});node.dispatchEvent(e);};
 over(second);flush(a);
 assert.equal(second.getAttribute('data-hot'),'true','the translated sentence is marked');
 const left=marksOf(a,'.page[data-page-number="1"] .sc-lt-links');
 assert.equal(left.length,1,'and its original, one line on the page');
 near(left[0].top+left[0].height/2,(792-691)/792,'the second sentence of the original');
 over(second,1);flush(a);
 assert.equal(second.hasAttribute('data-hot'),false,'a held button (a selection being drawn) clears');
 assert.equal(a.doc.querySelectorAll('.sc-lt-mark').length,0);
 s.lt.detach(s.session);
 assertClean(a,'column');
 const opened=[];
 const c=columnSetup({structure:CITED,units:CITED_UNITS,cache:new Map([['KO|'+CITED_UNITS[0].text,CITED_KO]]),auto:false,
  extra:{linkTargets:()=>({refs:CITED_REFS,figures:[FIGURE_1]}),openLink:(session,info)=>opened.push(info)}});
 await c.lt.setMode(c.session,'column');await sleep(40);
 const cite=c.body.querySelector('.sc-tc-ref[data-n="2,3"]');
 assert.ok(cite,'a citation of the translation is a link in the column too');assert.equal(cite.getAttribute('role'),'link');
 cite.dispatchEvent(new c.panel.window.Event('click',{bubbles:true}));
 assert.equal(opened.length,1);
 assert.deepEqual({...opened[0],rect:null},{kind:'cite',which:'column',unit:'0',label:'2–3',numbers:[2,3],fig:'',panels:[],rect:null,shift:false});
 const fig=c.body.querySelector('.sc-tc-ref[data-kind="fig"]');assert.equal(fig.textContent,'그림 1');
 const plain=c.body.querySelector('.sc-tc-s');plain.dispatchEvent(new c.panel.window.Event('click',{bubbles:true}));
 assert.equal(opened.length,1,'words that are not a link open nothing');
 c.lt.detach(c.session);
});

test('a figure number of the translation that names a panel ("그림 1b") opens the figure at that panel',async()=>{
 const opened=[];
 const c=columnSetup({structure:CITED,units:CITED_UNITS,cache:new Map([['KO|'+CITED_UNITS[0].text,'SiO2 알갱이도 전하를 주고받는다 (그림 1b).']]),auto:false,
  extra:{linkTargets:()=>({refs:CITED_REFS,figures:[FIGURE_1]}),openLink:(session,info)=>opened.push(info)}});
 await c.lt.setMode(c.session,'column');await sleep(40);
 const fig=c.body.querySelector('.sc-tc-ref[data-kind="fig"]');
 assert.equal(fig.textContent,'그림 1b');assert.equal(fig.getAttribute('data-panels'),'b');
 fig.dispatchEvent(new c.panel.window.Event('click',{bubbles:true}));
 assert.equal(opened.length,1);assert.equal(opened[0].fig,'main:1');assert.deepEqual(opened[0].panels,['b'],'the panel goes with the figure');
 c.lt.detach(c.session);
});

test('a reload while the column\'s page is being translated cancels that request and asks for the page of the new file; the view the reload took away keeps nothing of the column',async()=>{
 const s=columnSetup();
 await s.lt.setMode(s.session,'column');await sleep(40);
 assert.equal(s.service.calls.length,1,'the page shown is asked for');
 const job=s.service.calls[0],old=s.core.first;
 // Zotero reloads the file (a page turned or taken out): the paper comes in a new view.
 s.core.first=fakeView('primary');s.core._primaryView=s.core.first.view;
 s.lt.refresh(s.session);await sleep(40);
 assert.equal(job.stopped,'cancelled','the old file\'s request is cancelled');
 assert.equal(s.service.calls.length,2,'the new file\'s page is asked for');assert.equal(s.lt.status(s.session).mode,'column');
 finishJob(s.service.calls[1]);await sleep(40);
 assert.deepEqual(colUnits(s.body),[['0','done'],['1','done'],['3','done']]);
 assertClean(old,'the view the reload took away');
 await s.lt.setMode(s.session,'off');
 assertClean(s.core.first,'column');
});

/* ---- a caption's panels in the column ---------------------------------------------------------------------
   A figure legend Zotero cut into two blocks (its two columns, side by side), the second going on with panel c; a
   caption with no panels; a paragraph whose translation begins with letters. A line each, as lineMap draws it. Synthetic. */
const LEG_A='Fig. 1 | Charge on spheres and plates. a, A sphere held over a plate. b, A swept field reads the charge. c, At a set time the';
const LEG_B='trap is switched off and the sphere falls. d, An ioniser clears all charge. e, Each sphere charges the same way.';
const LEG_C='Fig. 2 | Charge against time for every pair.';
const LEG_P='Panels a, b and c are explained in the text.';
const legLine=(type,text,y,x=72,right=540)=>({type,...(type==='caption'?{flowClass:'auxiliary'}:{}),anchor:{pageRects:[[0,x,y,right,y+10]]},content:[{text,anchor:{textMap:lineMap(text,0,x,y,y+10)}}]});
const twoPages=content=>({schemaVersion:'1.2.0',catalog:{pages:[0,1].map(i=>({viewRect:[0,0,612,792],label:String(i+1)}))},content});
const LEGEND=twoPages([legLine('caption',LEG_A,400,72,300),legLine('caption',LEG_B,400,320,540),legLine('caption',LEG_C,200),legLine('paragraph',LEG_P,100)]);
const LEGEND_UNITS=PSt.translationUnits(LEGEND);
const LEG_KO={
 [LEG_A]:'Fig. 1 | 구와 판의 전하. a, 판 위에 띄운 구. b, 훑는 전기장으로 전하를 읽는다. c, 정해진 시점에',
 [LEG_B]:'트랩을 끄면 구가 떨어진다. d, 이온화기가 모든 전하를 지운다. e, 구마다 같은 방식으로 대전된다.',
 [LEG_C]:'Fig. 2 | 모든 쌍의 시간에 따른 전하.',
 [LEG_P]:'a, b, c 패널은 본문에서 설명한다.'};
const legCache=(say=LEG_KO)=>new Map(Object.entries(say).map(([k,v])=>['KO|'+k,v]));
const legNodes=s=>LEGEND_UNITS.map(u=>s.body.querySelector('[data-unit="'+u.key+'"]'));
// A node's panel boxes: [letters, its letters in bold, its words].
const panelsOf=n=>Array.from(n.children).filter(b=>b.classList.contains('sc-tc-panel'))
 .map(b=>[b.getAttribute('data-panel'),Array.from(b.querySelectorAll('.sc-tc-pl')).map(x=>x.textContent).join(''),b.textContent]);

test('in the column a caption is a sheet of a notepad, cut at the panels it names: the title in bold, a box a panel with its letters in bold, the half of a legend that goes on joined to the panel it goes on with, and a sentence over several boxes marked in all of them',async()=>{
 const s=columnSetup({structure:LEGEND,units:LEGEND_UNITS,cache:legCache(),auto:false,extra:{textRects:oneLine}});
 await s.lt.setMode(s.session,'column');await sleep(40);
 assert.deepEqual(colUnits(s.body).map(x=>x[1]),['done','done','done','done']);
 const [ua,ub,uc,up]=legNodes(s);
 assert.equal(ua.textContent,LEG_KO[LEG_A],'every word of the translation kept, once, in order');
 assert.equal(ua.getAttribute('data-sheet'),'true');assert.equal(ua.getAttribute('data-panels'),'3');
 const lead=ua.firstElementChild;
 assert.ok(lead.classList.contains('sc-tc-cap-lead'),'the words before the first panel come first');
 assert.equal(lead.querySelector('.sc-tc-cap-title').tagName,'STRONG');
 assert.equal(lead.querySelector('.sc-tc-cap-title').textContent,'Fig. 1 | 구와 판의 전하.','the label and the title, in bold');
 assert.deepEqual(panelsOf(ua),[['a','a,','a, 판 위에 띄운 구. '],['b','b,','b, 훑는 전기장으로 전하를 읽는다. '],['c','c,','c, 정해진 시점에']]);
 // The second half goes on with c: c's box, no letter of its own, no title; joined to the first half.
 assert.equal(ub.textContent,LEG_KO[LEG_B]);
 assert.equal(ub.getAttribute('data-carry'),'c');assert.equal(ub.getAttribute('data-panels'),'3');
 assert.deepEqual(panelsOf(ub),[['c','','트랩을 끄면 구가 떨어진다. '],['d','d,','d, 이온화기가 모든 전하를 지운다. '],['e','e,','e, 구마다 같은 방식으로 대전된다.']]);
 assert.equal(ub.querySelector('.sc-tc-cap-lead'),null);
 assert.equal(ua.getAttribute('data-goes-on'),'true','the first half says the next goes on with its last panel');
 assert.equal(ub.hasAttribute('data-goes-on'),false);
 // A caption that names no panels is a sheet with its title; a paragraph stays running text.
 assert.equal(uc.textContent,LEG_KO[LEG_C]);assert.equal(uc.getAttribute('data-sheet'),'true');assert.equal(uc.hasAttribute('data-panels'),false);
 assert.equal(uc.querySelector('.sc-tc-cap-title').textContent,LEG_KO[LEG_C]);assert.equal(uc.querySelector('.sc-tc-panel,.sc-tc-cap-rest,.sc-tc-pl'),null);
 assert.equal(up.textContent,LEG_KO[LEG_P]);assert.equal(up.hasAttribute('data-sheet'),false);
 assert.equal(up.querySelector('.sc-tc-panel,.sc-tc-cap-lead,.sc-tc-pl,.sc-tc-pm'),null,'its letters are words');
 // The legend's first half is one sentence to the sentence finder: it is in the title and in a, b and c, as parts of one.
 const parts=Array.from(ua.querySelectorAll('.sc-tc-s'));
 assert.deepEqual(parts.map(n=>n.getAttribute('data-s')),['0','0','0','0','0'],'the title, the space after it, a, b and c');
 const a=s.core.first;placePages(a,10);
 const over=node=>{const e=new s.panel.window.Event('mousemove',{bubbles:true});Object.defineProperty(e,'buttons',{value:0});node.dispatchEvent(e);};
 over(ua.children[2].querySelector('.sc-tc-s'));flush(a);
 assert.deepEqual(parts.map(n=>n.getAttribute('data-hot')),['true','true','true','true','true'],'the pointer on b marks every part');
 assert.ok(a.doc.querySelectorAll('.sc-lt-mark').length>0,'and its original on the page');
 over(up.querySelector('.sc-tc-s'));flush(a);
 assert.ok(parts.every(n=>!n.hasAttribute('data-hot')),'and all of them are cleared together');
 assert.deepEqual(s.logs,[]);
 s.lt.detach(s.session);
});

test('a caption\'s translation is cut only where it names the panels its original names, in order: one that drops the letters keeps its title and its words as one, a letter the original does not name stays in the words, and a half whose first half is not back yet is not joined',async()=>{
 const dropped=columnSetup({structure:LEGEND,units:LEGEND_UNITS,auto:false,cache:legCache({...LEG_KO,
  [LEG_A]:'Fig. 1 | 구와 판의 전하. 판 위에 띄운 구. 훑는 전기장. 정해진 시점에',[LEG_B]:'트랩을 끄면 구가 떨어진다. 이온화기가 지운다. 구마다 같다.'})});
 await dropped.lt.setMode(dropped.session,'column');await sleep(40);
 for(const n of legNodes(dropped))assert.equal(n.hasAttribute('data-panels')||n.hasAttribute('data-carry')||!!n.querySelector('.sc-tc-panel'),false,'no panels');
 const [da,db]=legNodes(dropped);
 assert.deepEqual(Array.from(da.children).map(n=>[n.className,n.textContent]),[['sc-tc-cap-lead','Fig. 1 | 구와 판의 전하.'],['sc-tc-cap-rest',' 판 위에 띄운 구. 훑는 전기장. 정해진 시점에']],'the title on its head line, the words under it');
 assert.equal(db.hasAttribute('data-sheet'),false,'a half that names nothing is running text');
 dropped.lt.detach(dropped.session);
 const extra=columnSetup({structure:LEGEND,units:LEGEND_UNITS,auto:false,cache:legCache({...LEG_KO,[LEG_A]:LEG_KO[LEG_A]+'. d, 원문에 없는 패널.'})});
 await extra.lt.setMode(extra.session,'column');await sleep(40);
 const [xa]=legNodes(extra);
 assert.deepEqual(panelsOf(xa).map(p=>p[0]),['a','b','c']);
 assert.equal(panelsOf(xa)[2][2],'c, 정해진 시점에. d, 원문에 없는 패널.','d comes next, but this half of the original does not name it: words of c');
 extra.lt.detach(extra.session);
 const half=columnSetup({structure:LEGEND,units:LEGEND_UNITS,auto:false,cache:legCache({[LEG_B]:LEG_KO[LEG_B]})});
 await half.lt.setMode(half.session,'column');await sleep(40);
 const [ha,hb]=legNodes(half);
 assert.equal(ha.getAttribute('data-state'),'todo');assert.equal(ha.textContent,LEG_A,'the original, as it is');
 assert.equal(ha.hasAttribute('data-goes-on'),false,'nothing to join to');
 assert.equal(hb.getAttribute('data-carry'),'c','the second half still goes on with c');
 assert.deepEqual([...dropped.logs,...extra.logs,...half.logs],[]);
 half.lt.detach(half.session);
});

/* ---- captions written in other ways, and the captions first (그림·표 캡션 맨 위로) ------------------------- */
// A page of captions and text, each on a line far from the next, with its translation.
const sayAll=rows=>new Map(rows.map(([,text,ko])=>['KO|'+text,ko]));
const pageOf=rows=>twoPages(rows.map(([type,text],i)=>legLine(type,text,700-60*i)));
async function captionColumn(rows,opts={}){
 const structure=pageOf(rows),units=PSt.translationUnits(structure);
 const s=columnSetup({structure,units,auto:false,cache:sayAll(rows),...opts});
 await s.lt.setMode(s.session,'column');await sleep(40);
 return {...s,units,node:i=>s.body.querySelector('[data-unit="'+units[i].key+'"]')};
}

test('a caption is cut however it writes its panels: a letter glued to the title\'s stop, words that lead in to a letter, letters behind their words, and a caption of one long sentence',async()=>{
 const LONG='Fig. 5. '+'Charge of every sphere against the field it falls through, '.repeat(6)+'for glass.';
 const rows=[
  ['caption','Fig. 1. Charge on a sphere.(a) The set-up. (b) Its charge. The field is swept at (c) 1 kV.','그림 1. 구의 전하.(a) 장치. (b) 구의 전하. 전기장은 (c) 1 kV로 훑는다.'],
  ['caption','Fig. 2. Charge of glass (a) and of quartz (b) against time. Bars, 1 mm.','그림 2. 유리(a)와 석영(b)의 시간에 따른 전하. 막대, 1 mm.'],
  ['caption','Fig. 3. A sphere at rest. (a) The set-up. Then the charge of glass (b) and of quartz (c). (d) A model.','그림 3. 멈춘 구. (a) 장치. 이어서 유리(b)와 석영(c)의 전하. (d) 모형.'],
  ['paragraph','Figure 4 shows the set-up in (a) and the charge in (b).','그림 4는 (a)의 장치와 (b)의 전하를 보여 준다.'],
  ['caption',LONG,'그림 5. '+'모든 구가 지나는 전기장에 따른 전하를 나타내며 '.repeat(12)+'유리의 값이다.']];
 const s=await captionColumn(rows);
 const [one,two,three,four,five]=rows.map((_,i)=>s.node(i));
 rows.forEach(([,,ko],i)=>assert.equal(s.node(i).textContent,ko,'every word once, in order'));
 assert.equal(one.querySelector('.sc-tc-cap-title').textContent,'그림 1. 구의 전하.');
 assert.deepEqual(panelsOf(one),[['a','(a)','(a) 장치. '],['b','(b)','(b) 구의 전하. '],['c','','전기장은 (c) 1 kV로 훑는다.']]);
 const last=one.querySelector('[data-panel="c"]');
 assert.equal(last.getAttribute('data-mark'),'(c)','the margin names a panel whose words do not begin with its letter');
 assert.equal(last.querySelector('.sc-tc-pm').textContent,'(c)','and its letter is in bold where it stands');
 assert.equal(one.querySelector('[data-panel="a"]').hasAttribute('data-mark'),false);
 // Letters behind their words: the title and the rest, no boxes, the letters in bold.
 assert.equal(two.getAttribute('data-sheet'),'true');assert.equal(two.querySelector('.sc-tc-panel'),null);
 assert.deepEqual(Array.from(two.querySelectorAll('.sc-tc-pm')).map(n=>n.textContent),['(a)','(b)']);
 assert.equal(two.querySelector('.sc-tc-cap-title').textContent,'그림 2. 유리(a)와 석영(b)의 시간에 따른 전하.');
 assert.equal(two.querySelector('.sc-tc-cap-rest').textContent,' 막대, 1 mm.');
 assert.deepEqual(panelsOf(three).map(p=>p[0]),['a','b,c','d']);
 assert.equal(three.querySelector('[data-panel="b,c"]').getAttribute('data-mark'),'(b, c)');
 assert.deepEqual(Array.from(three.querySelectorAll('.sc-tc-pm')).map(n=>n.textContent),['(b)','(c)']);
 assert.equal(four.hasAttribute('data-sheet'),false,'a sentence of the body is running text');
 assert.equal(five.querySelector('.sc-tc-cap-title').textContent,'그림 5.','a sentence longer than a title: the label alone in bold');
 assert.deepEqual(s.logs,[]);s.lt.detach(s.session);
});

test('a sentence of the body that Zotero took for a caption ("Figure 6 shows …") is running text in the column',async()=>{
 const rows=[['caption','Figure 6 shows the set-up (a) and the charge (b) of a sphere.','그림 6은 구의 장치(a)와 전하(b)를 보여 준다.'],['caption','Figure 6. The set-up.','그림 6. 장치.']];
 const s=await captionColumn(rows,{extra:{columnCaptions:()=>true}});
 assert.equal(s.node(0).hasAttribute('data-sheet'),false);assert.equal(s.node(1).getAttribute('data-sheet'),'true');
 assert.deepEqual(colUnits(s.body).map(x=>x[0]),['1','0'],'and is not put first');
 s.lt.detach(s.session);
});

test('그림·표 캡션 맨 위로: each page shows its captions before its text, the half that goes on with its first half, a copy in that order; off again, the page is as printed',async()=>{
 const rows=[['paragraph','The first paragraph.','첫 문단.'],['caption','Fig. 1. The set-up.','그림 1. 장치.'],['paragraph','The second paragraph.','둘째 문단.'],['caption','Table 1. Four pairs.','표 1. 네 쌍.']];
 const on={value:false};
 const s=await captionColumn(rows,{extra:{columnCaptions:()=>on.value}});
 const order=()=>colUnits(s.body).map(x=>x[0]),copied=()=>s.lt.pageTexts(s.session).map(x=>x.id);
 assert.deepEqual(order(),['0','1','2','3']);assert.equal(s.body.querySelector('[data-up]'),null);
 s.body.scrollTop=120;on.value=true;
 assert.equal(s.lt.reorder(s.session),true);await sleep(40);
 assert.deepEqual(order(),['1','3','0','2']);assert.deepEqual(copied(),['1','3','0','2'],'이 쪽 복사 copies what is shown');
 assert.equal(s.body.scrollTop,0,'from the top, where the captions are');
 assert.deepEqual(Array.from(s.body.querySelectorAll('[data-up]')).map(n=>[n.getAttribute('data-unit'),n.getAttribute('data-up')]),[['3','last']],'the last of them stands apart from the text');
 on.value=false;s.lt.reorder(s.session);await sleep(40);
 assert.deepEqual(order(),['0','1','2','3']);assert.deepEqual(copied(),['0','1','2','3']);
 assert.equal(s.lt.reorder({}),false,'no column: nothing to draw');
 s.lt.detach(s.session);
 // A legend cut in two moves whole.
 const legend=columnSetup({structure:twoPages([legLine('paragraph',LEG_P,600),legLine('caption',LEG_A,400,72,300),legLine('caption',LEG_B,400,320,540)]),auto:false,cache:legCache(),extra:{columnCaptions:()=>true},
  units:PSt.translationUnits(twoPages([legLine('paragraph',LEG_P,600),legLine('caption',LEG_A,400,72,300),legLine('caption',LEG_B,400,320,540)]))});
 await legend.lt.setMode(legend.session,'column');await sleep(40);
 assert.deepEqual(colUnits(legend.body).map(x=>x[0]),['1','2','0']);
 assert.equal(legend.body.querySelector('[data-unit="1"]').getAttribute('data-goes-on'),'true');
 // A page of captions alone has nothing to stand apart from.
 legend.lt.detach(legend.session);
 const only=await captionColumn([['caption','Fig. 1. The set-up.','그림 1. 장치.']],{extra:{columnCaptions:()=>true}});
 assert.equal(only.body.querySelector('[data-up]'),null);only.lt.detach(only.session);
});

test('with 그림·표 캡션 맨 위로 on, the captions of a page are asked for before its text',async()=>{
 const rows=Array.from({length:14},(_,i)=>['paragraph','Paragraph number '+i+' of the page.','']);rows.push(['caption','Fig. 1. The set-up.','']);
 const structure=twoPages(rows.map(([type,text],i)=>legLine(type,text,760-40*i))),units=PSt.translationUnits(structure);
 const asked=async up=>{const s=columnSetup({structure,units,extra:{columnCaptions:()=>up}});await s.lt.setMode(s.session,'column');await sleep(40);const ids=s.service.calls[0].paragraphs.map(p=>p.unit.key);s.lt.detach(s.session);return ids;};
 assert.equal((await asked(true))[0],'14');assert.equal((await asked(false))[0],'0');
});

test('전문용어는 영어 그대로 turned off or on: the column shows the texts of that wording, those it has at once',async()=>{
 const text='Spheres charge on contact.',structure=pageOf([['paragraph',text]]),units=PSt.translationUnits(structure);
 const s=columnSetup({structure,units,auto:false});
 // One translator, two wordings of its texts.
 let terms=true;const say={true:'Sphere는 contact할 때 대전된다.',false:'구는 접촉할 때 대전된다.'};
 s.service.keepsTerms=()=>terms;s.service.resolved=list=>new Map(list.map(p=>[p.id,{text:say[terms],provider:'ai'}]));
 await s.lt.setMode(s.session,'column');await sleep(40);
 const shown=()=>s.body.querySelector('[data-unit]').textContent;
 assert.equal(shown(),say.true);
 s.lt.refresh(s.session);await sleep(40);assert.equal(shown(),say.true,'nothing changed');
 terms=false;s.lt.refresh(s.session);await sleep(40);assert.equal(shown(),say.false);
 terms=true;s.lt.refresh(s.session);await sleep(40);assert.equal(shown(),say.true);
 assert.deepEqual(s.logs,[]);s.lt.detach(s.session);
});

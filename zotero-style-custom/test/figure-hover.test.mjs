import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import FH from '../src/figure-hover.js';
import PSt from '../src/paper-structure.js';

/* The figure hover bar on a view document shaped like pdf.js's: #viewerContainer > #viewer > .page, the
   page 900 x 1200 px on screen (a 600 x 800 pt page at 150 %), its top-left corner at (100, 50) in the view.
   Synthetic data only: a figure, an equation and a table built from Zotero's structured text the way the panel
   gets them (PSt.figures). */
const line=(page,x1,y1,x2,y2)=>JSON.stringify([[0,page,x1,y1,x2,y2,4,4]]);
const run=(text,at=null)=>Object.assign({text},at?{anchor:{textMap:line(...at)}}:{});
const STRUCT={schemaVersion:'1.2.0',catalog:{pages:[{viewRect:[0,0,600,800],label:'1'},{viewRect:[0,0,600,800],label:'2'}]},content:[
 {type:'heading',anchor:{pageRects:[[0,40,740,560,760]]},content:[run('Results')]},
 {type:'image',flowClass:'auxiliary',anchor:{pageRects:[[0,60,400,540,720]]},content:[run('Voltage (V) 0 2 4')]},
 {type:'caption',flowClass:'auxiliary',anchor:{pageRects:[[0,40,360,560,390]]},content:[run('Fig. 1. The setup used to measure charge.')]},
 {type:'math',flowClass:'auxiliary',anchor:{pageRects:[[0,200,300,500,330]]},content:[run('Q = C V (1)')]},
 {type:'table',flowClass:'auxiliary',anchor:{pageRects:[[1,60,300,540,600]]},content:[run('a b c')]},
 {type:'caption',flowClass:'auxiliary',anchor:{pageRects:[[1,40,610,560,640]]},content:[run('Table 1 Materials and their charge densities.')]}
]};
const FIGS=PSt.figures(STRUCT);
const FIG=FIGS.find(f=>f.kind==='figure'),EQ=FIGS.find(f=>f.kind==='equation'),TAB=FIGS.find(f=>f.kind==='table');
const MARKS=['data-safe','data-opens','data-writes'];
const HTMLNS='http://www.w3.org/1999/xhtml',SVGNS='http://www.w3.org/2000/svg';
const BAR={width:240,height:28};
const live=(scale=1.5)=>({width:600*scale,height:800*scale,transform:[scale,0,0,-scale,0,800*scale]});
const TURNED={width:1200,height:900,transform:[0,1.5,1.5,0,0,0]};        // the same page turned a quarter
// Client points (the page at 100, 50): PDF (300, 560) is inside the figure, (350, 315) inside the equation, (300, 100) in neither.
const AT_FIG=[550,410],AT_EQ=[625,777.5],AT_NONE=[550,1100];
const L=s=>'«'+s+'»';                                                  // what t() made of a string
const close=(a,b,eps=1e-6)=>Math.abs(a-b)<eps;
const tick=async(t,ms)=>{t.mock.timers.tick(ms);await settle();};
const settle=async(n=4)=>{for(let i=0;i<n;i++)await new Promise(r=>setImmediate(r));};

/* Every listener on every node, keyed as a content document keys them: only a plain `true` is capture, so an options
   object handed over from chrome would be added as one listener and fail to be removed as another. */
const LIVE=new Map();let ids=0,patched=false;
function patch(win){
 if(patched)return;patched=true;
 let p=win.Element.prototype;while(p&&!Object.prototype.hasOwnProperty.call(p,'addEventListener'))p=Object.getPrototypeOf(p);
 const add=p.addEventListener,remove=p.removeEventListener;
 const key=(type,fn,o)=>type+'|'+(o===true)+'|'+(fn.__fh||(fn.__fh=++ids));
 p.addEventListener=function(type,fn,o){if(!LIVE.has(this))LIVE.set(this,new Set());LIVE.get(this).add(key(type,fn,o));return add.call(this,type,fn,o);};
 p.removeEventListener=function(type,fn,o){const s=LIVE.get(this);if(s)s.delete(key(type,fn,o));return remove.call(this,type,fn,o);};
 // Layout: a node with __rect has that box; the bar is BAR big where its style put it; everything else is unlaid.
 win.Element.prototype.getBoundingClientRect=function(){
  let r=this.__rect;
  if(!r&&String(this.getAttribute&&this.getAttribute('class')||'').includes('sc-fh-bar')&&!this.hasAttribute('hidden'))r={left:parseFloat(this.style.left)||0,top:parseFloat(this.style.top)||0,...BAR};
  r=r||{left:0,top:0,width:0,height:0};
  return {left:r.left,top:r.top,width:r.width,height:r.height,right:r.left+r.width,bottom:r.top+r.height,x:r.left,y:r.top};
 };
}
const listeners=node=>[...(LIVE.get(node)||[])];

function viewDoc(){
 const {document:doc,window:win}=parseHTML(`<!DOCTYPE html><html><head></head><body><div id="outerContainer"><div id="mainContainer"><div id="viewerContainer"><div id="viewer" class="pdfViewer">`+
  `<div class="page" data-page-number="1"><div class="canvasWrapper"></div><div class="textLayer"><span id="fig">Voltage (V)</span><span id="eq">Q = C V</span><span id="body">Plain words</span></div></div>`+
  `<div class="page" data-page-number="2"><div class="textLayer"><span id="tab">a b c</span></div></div>`+
  `</div></div></div></div><div id="note" contenteditable="true"><p id="inside">typed</p></div><input id="field"></body></html>`);
 patch(win);
 /* linkedom's windows write through to one global object, so each document gets a window of its own: its own
    animation frames, run when the test says the view painted. */
 const frames=new Map();let next=0,pointAt=null;
 Object.defineProperty(doc,'defaultView',{configurable:true,value:{
  requestAnimationFrame:fn=>{frames.set(++next,fn);return next;},cancelAnimationFrame:id=>{frames.delete(id);},innerWidth:1200,innerHeight:1000,frameElement:null}});
 doc.elementFromPoint=()=>pointAt;
 doc.getElementById('viewerContainer').__rect={left:0,top:0,width:1200,height:1000};
 doc.querySelector('.page[data-page-number="1"]').__rect={left:100,top:50,width:900,height:1200};
 doc.querySelector('.page[data-page-number="2"]').__rect={left:100,top:1260,width:900,height:1200};
 return {doc,win,frames,flush(){const list=[...frames.values()];frames.clear();for(const fn of list)fn();},point(node){pointAt=node;},
  page:n=>doc.querySelector(`.page[data-page-number="${n}"]`),$:id=>doc.getElementById(id)};
}

/* The panel's side: RA's on/off as they are, the gates and the callbacks recorded. */
const timed=new WeakSet();
function fixture(t,{omit=[],over={}}={}){
 if(!timed.has(t)){t.mock.timers.enable({apis:['setTimeout','Date']});timed.add(t);}
 const primary=viewDoc();
 const frame=parseHTML('<html><body><iframe></iframe></body></html>').document.querySelector('iframe');
 frame.__rect={left:40,top:30,width:1200,height:1000};
 const f={primary,second:null,enabled:true,blocked:false,sdt:{figures:FIGS},copy:()=>true,viewports:{1:live(),2:live()},calls:{explain:[],image:[],latex:[],sdt:0,log:[]}};
 const ctx={
  t:L,
  log:error=>f.calls.log.push(error),
  on(session,target,type,fn,capture=false){if(!target||typeof fn!=='function')return;target.addEventListener(type,fn,!!capture);(session.listening||(session.listening=[])).push({target,type,fn,capture:!!capture});},
  off(session,target=null){session.listening=(session.listening||[]).filter(r=>{if(target&&r.target!==target)return true;try{r.target.removeEventListener(r.type,r.fn,r.capture);}catch(_){}return false;});},
  viewerDoc:(reader,which='primary')=>which==='secondary'?(f.second&&f.second.doc):f.primary.doc,
  liveViewport:(session,page)=>f.viewports[page]||null,
  sdtNow:()=>f.sdt,
  sdt:()=>{f.calls.sdt++;return Promise.resolve(null);},
  viewOf:()=>({_iframe:frame}),
  waive:x=>x,
  icon:(doc,name)=>{const s=doc.createElementNS(SVGNS,'svg');s.setAttribute('data-icon',name);s.appendChild(doc.createElementNS(SVGNS,'path'));return s;},
  onExplain:(...a)=>{f.calls.explain.push(a);},
  onCopyImage:(...a)=>{f.calls.image.push(a);return f.copy();},
  onCopyLatex:(...a)=>{f.calls.latex.push(a);return f.copy();},
  enabled:()=>f.enabled,
  blocked:()=>f.blocked,
  ...over
 };
 for(const name of omit)delete ctx[name];
 f.ctx=ctx;f.fh=FH.create(ctx);f.session={reader:{},destroyed:false};
 f.bar=(view=f.primary)=>view.doc.querySelector('.sc-fh-bar');
 f.shown=(view=f.primary)=>{const b=f.bar(view);return !!b&&!b.hasAttribute('hidden');};
 f.boxes=(view=f.primary)=>[...view.doc.querySelectorAll('.sc-fh-box')];
 return f;
}
function pointer(view,type,target,[x,y],buttons=0){
 const e=new view.win.Event(type,{bubbles:true,cancelable:true});
 Object.defineProperties(e,{clientX:{value:x},clientY:{value:y},buttons:{value:buttons}});
 target.dispatchEvent(e);return e;
}
const move=(view,id,at,buttons=0)=>{const e=pointer(view,'pointermove',typeof id==='string'?view.$(id):id,at,buttons);view.flush();return e;};
function press(view,target,key,{code=null,ctrl=false,meta=false,alt=false,shift=false,composing=false,repeat=false,taken=false}={}){
 const e=new view.win.Event('keydown',{bubbles:true,cancelable:true});let stopped=false;
 Object.defineProperties(e,{key:{value:key},code:{value:code||(/^[a-z]$/i.test(key)?'Key'+key.toUpperCase():'')},ctrlKey:{value:ctrl},metaKey:{value:meta},altKey:{value:alt},shiftKey:{value:shift},isComposing:{value:composing},repeat:{value:repeat}});
 const stop=e.stopPropagation.bind(e);e.stopPropagation=()=>{stopped=true;stop();};
 if(taken)e.preventDefault();
 (typeof target==='string'?view.$(target):target).dispatchEvent(e);
 return {prevented:e.defaultPrevented,stopped};
}
const styleOf=node=>Object.fromEntries(['left','top','width','height'].map(k=>[k,parseFloat(node.style[k])]));
const fractionsStyle=(rect,vp)=>FH.boxStyle(PSt.pdfToFractions(FH.padRect(rect),vp));

test('the block under the pointer is found through the page\'s live viewport, at 150 % and turned a quarter',t=>{
 const f=fixture(t),v=f.primary;
 assert.equal(f.fh.attach(f.session),true);
 move(v,'fig',AT_FIG);
 assert.equal(f.shown(),true,'the bar shows over the figure');
 const now=f.fh.current(f.session);
 assert.equal(now.fig.key,FIG.key);assert.equal(now.kind,'figure');assert.equal(now.which,'primary');assert.equal(now.page,1);
 let boxes=f.boxes();
 assert.equal(boxes.length,1);assert.equal(boxes[0].parentNode,v.page(1),'the outline is inside the page, so it follows the zoom');
 assert.equal(boxes[0].getAttribute('data-kind'),'figure');assert.equal(boxes[0].getAttribute('data-key'),FIG.key);
 // [60, 400, 540, 720] with 3 pt of air, at 150 %: 9.5 % from the left, 9.625 % from the top.
 assert.deepEqual(styleOf(boxes[0]),{left:9.5,top:9.625,width:81,height:40.75});
 move(v,'eq',AT_EQ);
 assert.equal(f.fh.current(f.session).fig.key,EQ.key,'the equation inside the page is found, not the page');
 boxes=f.boxes();
 assert.equal(boxes.length,1,'one outline at a time');assert.equal(boxes[0].getAttribute('data-kind'),'equation');
 assert.deepEqual(styleOf(boxes[0]),fractionsStyle(EQ.rect,live()));
 // The page turned a quarter: the page element is 1200 x 900 and PDF (300, 560) is at (940, 500).
 v.page(1).__rect={left:100,top:50,width:1200,height:900};f.viewports[1]=TURNED;
 move(v,'fig',[940,500]);
 assert.equal(f.fh.current(f.session).fig.key,FIG.key);
 assert.deepEqual(styleOf(f.boxes()[0]),{left:49.625,top:9.5,width:40.75,height:81});
 // A page that pdf.js has not laid out, or a point on no page, finds nothing.
 v.page(1).__rect={left:0,top:0,width:0,height:0};
 move(v,'fig',AT_FIG);
 assert.equal(f.fh.current(f.session).fig.key,FIG.key,'a missed look keeps the bar a moment');
 t.mock.timers.tick(FH.HIDE_AFTER);
 assert.equal(f.fh.current(f.session),null);assert.equal(f.boxes().length,0);
 v.page(1).__rect={left:100,top:50,width:900,height:1200};f.viewports[1]=live();
 move(v,'outerContainer',AT_FIG);
 assert.equal(f.fh.current(f.session),null,'outside every page nothing is found');
 move(v,'tab',[100+450,1260+600]);
 assert.equal(f.fh.current(f.session).fig.key,TAB.key,'the second page counts from its own corner');
 assert.equal(f.calls.log.length,0,f.calls.log.join('\n'));
});

test('the bar sits inside the outline\'s bottom-right corner, else below or above it, and never leaves the view',t=>{
 const view={left:0,top:0,right:1200,bottom:1000};
 assert.deepEqual(FH.barPlacement({left:100,top:100,right:600,bottom:400},BAR,view),{left:352,top:364,place:'inside'});
 assert.deepEqual(FH.barPlacement({left:100,top:100,right:200,bottom:120},BAR,view),{left:4,top:126,place:'below'},'too small: below, clamped at the left');
 assert.deepEqual(FH.barPlacement({left:100,top:950,right:400,bottom:990},BAR,view),{left:160,top:916,place:'above'},'no room below: above');
 assert.deepEqual(FH.barPlacement({left:1000,top:100,right:1400,bottom:700},BAR,view),{left:956,top:706,place:'below'},'an outline running off the right edge: clamped inside');
 assert.deepEqual(FH.barPlacement({left:100,top:-500,right:900,bottom:2000},BAR,view),{left:652,top:964,place:'inside'},'a figure taller than the view: the corner of what shows');
 assert.deepEqual(FH.barPlacement({left:100,top:10,right:200,bottom:990},BAR,view),{left:4,top:954,place:'inside'},'no room anywhere: over the outline');
 const odd=FH.barPlacement({},null,{});
 assert.ok(Number.isFinite(odd.left)&&Number.isFinite(odd.top),'nonsense in, numbers out');
 // In the view: where the bar went is barPlacement of the outline on screen inside #viewerContainer, in the body.
 const f=fixture(t),v=f.primary;f.fh.attach(f.session);
 move(v,'fig',AT_FIG);
 const bar=f.bar(),want=FH.barPlacement({left:100+0.095*900,top:50+0.09625*1200,right:100+0.905*900,bottom:50+0.50375*1200},BAR,{left:0,top:0,right:1200,bottom:1000});
 assert.equal(bar.parentNode,v.doc.body,'in the body');assert.equal(v.$('viewerContainer').contains(bar),false,'outside #viewerContainer, where a press starts nothing of Zotero\'s');
 assert.equal(bar.style.left,want.left+'px');assert.equal(bar.style.top,want.top+'px');assert.equal(bar.getAttribute('data-place'),'inside');
 assert.equal(bar.getAttribute('role'),'toolbar');
});

test('nothing shows while the switch is off, the panel blocks it, the paper has no map yet, or a button is held',t=>{
 const f=fixture(t),v=f.primary;f.fh.attach(f.session);
 f.enabled=false;move(v,'fig',AT_FIG);
 assert.equal(f.shown(),false,'switched off');assert.equal(f.boxes().length,0);
 f.enabled=true;f.blocked=true;move(v,'fig',AT_FIG);
 assert.equal(f.shown(),false,'blocked (a region being drawn, the panel being resized)');
 f.blocked=false;
 const g=fixture(t,{over:{enabled:()=>{throw new Error('gone');}}});g.fh.attach(g.session);move(g.primary,'fig',AT_FIG);move(g.primary,'eq',AT_EQ);
 assert.equal(g.shown(),false,'a gate that throws keeps the bar away');assert.equal(g.calls.log.length,1,'and says so once, not every frame');
 // No map yet: nothing, and the map is asked for once (never by the self-check's own reader).
 f.sdt=null;move(v,'fig',AT_FIG);move(v,'fig',AT_FIG);
 assert.equal(f.shown(),false);assert.equal(f.calls.sdt,1,'asked once');
 // The panel let a map go (a reload made it stale) or could not yet tell: after its refresh, the next move asks again,
 // once, and a refresh while the map is there asks nothing.
 f.fh.refresh(f.session);move(v,'fig',AT_FIG);move(v,'fig',AT_FIG);
 assert.equal(f.calls.sdt,2,'asked again after the refresh, and once');
 const p=fixture(t);p.sdt=null;p.session.probing=true;p.fh.attach(p.session);move(p.primary,'fig',AT_FIG);
 assert.equal(p.calls.sdt,0,'a probing reader never starts reading the structure');
 p.fh.refresh(p.session);move(p.primary,'fig',AT_FIG);assert.equal(p.calls.sdt,0,'nor after a refresh');
 f.sdt={figures:[]};move(v,'fig',AT_FIG);assert.equal(f.shown(),false,'a paper with no figures');
 f.sdt={figures:FIGS};move(v,'fig',AT_FIG);assert.equal(f.shown(),true);
 f.fh.refresh(f.session);move(v,'fig',AT_FIG);assert.equal(f.calls.sdt,2,'with the map in hand a refresh asks for nothing');
 // A button held is a selection or a drag: the bar goes at once and stays away until the pointer moves free.
 const down=pointer(v,'pointerdown',v.$('fig'),AT_FIG,1);
 assert.equal(f.shown(),false,'gone on the press');assert.equal(down.defaultPrevented,false,'a press is never taken from Zotero');
 move(v,'fig',AT_FIG,1);assert.equal(f.shown(),false,'not while selecting');
 const free=move(v,'fig',AT_FIG,0);assert.equal(f.shown(),true,'back once the button is up');assert.equal(free.defaultPrevented,false);
 // The switch: off hides now and keeps it hidden.
 assert.equal(f.fh.setEnabled(f.session,false),false);assert.equal(f.shown(),false);
 move(v,'fig',AT_FIG);assert.equal(f.shown(),false);
 f.fh.setEnabled(f.session,true);move(v,'fig',AT_FIG);assert.equal(f.shown(),true);
 // hide() from the panel (Escape, a card opening) hides now.
 f.fh.hide(f.session);assert.equal(f.shown(),false);assert.equal(f.boxes().length,0);
 // Without the panel's explain there is nothing to offer.
 const n=fixture(t,{omit:['onExplain']});n.fh.attach(n.session);move(n.primary,'fig',AT_FIG);
 assert.equal(n.shown(),false);
});

test('E explains and C copies the block under the pointer, only then, and never a key meant for something else',async t=>{
 const f=fixture(t),v=f.primary;f.fh.attach(f.session);
 let r=press(v,v.doc.body,'e');
 assert.deepEqual([r.prevented,f.calls.explain.length],[false,0],'nothing hovered: the key is not ours');
 move(v,'fig',AT_FIG);
 for(const [why,opts] of [['Ctrl',{ctrl:true}],['Cmd',{meta:true}],['Alt',{alt:true}],['Shift',{shift:true}],['composing',{composing:true}],['held',{repeat:true}],['taken',{taken:true}]]){
  r=press(v,v.doc.body,'e',opts);
  assert.equal(f.calls.explain.length,0,why);if(why!=='taken')assert.equal(r.prevented,false,why);
 }
 for(const id of ['note','inside','field']){r=press(v,id,'e');assert.equal(f.calls.explain.length,0,'typing into '+id);assert.equal(r.prevented,false);}
 r=press(v,v.doc.body,'x');assert.equal(r.prevented,false,'another letter');
 r=press(v,v.doc.body,'e');
 assert.deepEqual([r.prevented,r.stopped],[true,true],'taken: Zotero does not see it too');
 assert.equal(f.calls.explain.length,1);
 const [session,fig,which,info]=f.calls.explain[0];
 assert.equal(session,f.session);assert.equal(fig,FIG);assert.equal(which,'primary');
 assert.equal(f.shown(),false,'the bar steps aside for the card');
 // Where the block is: the region captureRegion takes, and the outline in the reader's own document.
 assert.deepEqual(Object.keys(info.region).sort(),['fx0','fx1','fy0','fy1','page','pageHeight','pageWidth','which']);
 assert.ok(close(info.region.fx0,0.095)&&close(info.region.fy0,0.09625)&&close(info.region.fx1,0.905)&&close(info.region.fy1,0.50375));
 assert.deepEqual([info.region.page,info.region.pageWidth,info.region.pageHeight,info.region.which],[1,900,1200,'primary']);
 assert.ok(close(info.anchor.left,40+185.5)&&close(info.anchor.top,30+165.5)&&close(info.anchor.right,40+914.5)&&close(info.anchor.bottom,30+654.5),JSON.stringify(info.anchor));
 assert.deepEqual([info.kind,info.label,info.page],['figure','Fig. 1',1]);
 // A second press at once is the same press; after a moment it is a new one.
 move(v,'fig',AT_FIG);press(v,v.doc.body,'e');assert.equal(f.calls.explain.length,1);
 t.mock.timers.tick(900);move(v,'fig',AT_FIG);
 r=press(v,v.doc.body,'\u3137',{code:'KeyE'});
 assert.equal(f.calls.explain.length,2,'ㄷ is the E key under a Korean layout');assert.equal(r.prevented,true);
 // C copies the picture; the button says so, then says it is done, then goes back.
 let release;f.copy=()=>new Promise(res=>{release=res;});
 move(v,'fig',AT_FIG);r=press(v,v.doc.body,'c');
 assert.equal(r.prevented,true);assert.equal(f.calls.image.length,1);assert.equal(f.calls.image[0][1],FIG);
 const copyBtn=()=>f.bar().querySelector('[data-act="copy"]');
 assert.equal(copyBtn().getAttribute('aria-busy'),'true');assert.match(copyBtn().textContent,/복사하는 중/);
 press(v,v.doc.body,'c');copyBtn().dispatchEvent(new v.win.Event('click',{bubbles:true}));
 assert.equal(f.calls.image.length,1,'not twice while the first is under way');
 release(true);await settle();
 assert.equal(copyBtn().textContent,L('복사됨'));assert.equal(copyBtn().hasAttribute('aria-busy'),false);
 await tick(t,1400);
 assert.equal(copyBtn().textContent,L('이미지 복사'));
 // A copy that failed says so.
 f.copy=()=>false;press(v,v.doc.body,'c');await settle();
 assert.equal(copyBtn().textContent,L('복사하지 못했습니다'));
 await tick(t,1400);
 f.copy=()=>{throw new Error('no clipboard');};press(v,v.doc.body,'c');await settle();
 assert.equal(copyBtn().textContent,L('복사하지 못했습니다'));assert.equal(f.calls.log.length,1,'and the reason is logged');
 await tick(t,1400);
 // Over an equation C is LaTeX, through the panel (which asks the AI); an input method's Process key is read by place.
 f.copy=()=>true;move(v,'eq',AT_EQ);r=press(v,v.doc.body,'Process',{code:'KeyC'});
 assert.equal(r.prevented,true);assert.equal(f.calls.latex.length,1);assert.equal(f.calls.latex[0][1],EQ);assert.equal(f.calls.image.length,3);
 // A key the panel hands over from the reader's own document (the focus outside the PDF): the same rules.
 const reader=parseHTML('<html><body><button id="b">x</button><div id="c" contenteditable="true"></div></body></html>');
 const outside=(id,key)=>{const e=new reader.window.Event('keydown',{bubbles:true,cancelable:true});Object.defineProperties(e,{key:{value:key},code:{value:'Key'+key.toUpperCase()}});reader.document.getElementById(id).dispatchEvent(e);return e;};
 let heard=null;reader.document.addEventListener('keydown',e=>{heard=f.fh.key(f.session,e);});
 outside('c','e');assert.equal(heard,false,'typing in the reader\'s own text box');
 t.mock.timers.tick(900);move(v,'eq',AT_EQ);
 const e=outside('b','e');
 assert.equal(heard,true);assert.equal(e.defaultPrevented,true);assert.equal(f.calls.explain.at(-1)[1],EQ);
 outside('b','e');assert.equal(heard,false,'nothing under the pointer once the card opened');
});

test('every button on the bar says what it does, in words that went through t(), and the marks follow the block',async t=>{
 const f=fixture(t),v=f.primary;f.fh.attach(f.session);
 move(v,'fig',AT_FIG);
 const bar=f.bar(),buttons=[...bar.querySelectorAll('button')];
 assert.equal(buttons.length,2);
 const unmarked=b=>MARKS.filter(m=>b.hasAttribute(m)).length!==1;
 assert.deepEqual(buttons.filter(unmarked),[],'exactly one mark each');
 const [explain,copy]=buttons;
 assert.equal(explain.getAttribute('data-opens'),'ai','explaining asks the AI');
 assert.equal(copy.getAttribute('data-safe'),'view','copying a picture asks nobody');
 assert.equal(explain.querySelector('.sc-fh-text').textContent,L('이 그림 설명받기'));
 assert.equal(explain.getAttribute('aria-label'),L('이 그림 설명받기'));assert.equal(explain.getAttribute('title'),L('이 그림 설명받기')+' (E)');
 assert.equal(explain.getAttribute('aria-keyshortcuts'),'E');assert.equal(copy.getAttribute('aria-keyshortcuts'),'C');
 assert.equal(explain.querySelector('kbd').textContent,'E');assert.equal(explain.querySelector('kbd').getAttribute('aria-hidden'),'true');
 assert.equal(explain.querySelector('svg').getAttribute('data-icon'),'bulb');assert.equal(copy.querySelector('svg').getAttribute('data-icon'),'copy');
 assert.equal(copy.textContent,L('이미지 복사'));
 assert.equal(bar.getAttribute('aria-label'),L('그림 도구')+' · Fig. 1');
 for(const b of buttons)assert.equal(b.getAttribute('type'),'button');
 // An equation: LaTeX is written by the AI, so the copy button now says data-opens and nothing else.
 move(v,'eq',AT_EQ);
 assert.deepEqual(buttons.filter(unmarked),[]);
 assert.equal(copy.getAttribute('data-opens'),'ai');assert.equal(copy.hasAttribute('data-safe'),false);
 assert.equal(copy.textContent,L('LaTeX 복사'));assert.equal(explain.querySelector('.sc-fh-text').textContent,L('이 수식 설명받기'));
 assert.equal(bar.getAttribute('aria-label'),L('수식 도구')+' · (1)');
 move(v,'tab',[550,1860]);
 assert.equal(copy.getAttribute('data-safe'),'view');assert.equal(copy.hasAttribute('data-opens'),false,'back to a picture');
 assert.equal(explain.querySelector('.sc-fh-text').textContent,L('이 표 설명받기'));
 // A press on the icon inside a button is a press on the button.
 move(v,'fig',AT_FIG);
 explain.querySelector('path').dispatchEvent(new v.win.Event('click',{bubbles:true}));
 assert.equal(f.calls.explain.length,1);assert.equal(f.calls.explain[0][1],FIG);
 move(v,'fig',AT_FIG);copy.dispatchEvent(new v.win.Event('click',{bubbles:true}));await settle();
 assert.equal(f.calls.image.length,1);
 // A panel with no way to copy a picture shows no copy button on a figure.
 const n=fixture(t,{omit:['onCopyImage']});n.fh.attach(n.session);move(n.primary,'fig',AT_FIG);
 assert.equal(n.bar().querySelector('[data-act="copy"]').hasAttribute('hidden'),true);
 assert.equal(press(n.primary,n.primary.doc.body,'c').prevented,false,'and C stays an ordinary key');
 move(n.primary,'eq',AT_EQ);
 assert.equal(n.bar().querySelector('[data-act="copy"]').hasAttribute('hidden'),false,'LaTeX still can');
});

test('leaving the block hides the bar after a moment, but never on the way onto the bar',t=>{
 const f=fixture(t),v=f.primary;f.fh.attach(f.session);
 move(v,'fig',AT_FIG);
 move(v,'body',AT_NONE);
 assert.equal(f.shown(),true,'not at once');
 t.mock.timers.tick(100);
 move(v,f.bar().querySelector('button'),[700,640]);
 t.mock.timers.tick(400);
 assert.equal(f.shown(),true,'on the bar it stays');assert.equal(f.fh.current(f.session).fig.key,FIG.key);
 move(v,'body',AT_NONE);t.mock.timers.tick(FH.HIDE_AFTER-1);assert.equal(f.shown(),true);
 t.mock.timers.tick(1);assert.equal(f.shown(),false);assert.equal(f.boxes().length,0);
 // Out of the view altogether.
 move(v,'fig',AT_FIG);
 v.doc.documentElement.dispatchEvent(new v.win.Event('pointerleave'));
 t.mock.timers.tick(FH.HIDE_AFTER);
 assert.equal(f.shown(),false);
 // Back on the block before the moment is up: it stays.
 move(v,'fig',AT_FIG);move(v,'body',AT_NONE);t.mock.timers.tick(100);move(v,'fig',AT_FIG);t.mock.timers.tick(500);
 assert.equal(f.shown(),true);
});

test('a scroll hides the bar at once, and a pointer at rest looks again once the paper stops',t=>{
 const f=fixture(t),v=f.primary;f.fh.attach(f.session);
 move(v,'fig',AT_FIG);
 // The paper moves 367.5 px up under a pointer that stays at (550, 410): the equation is under it now.
 v.page(1).__rect={left:100,top:50-367.5,width:900,height:1200};v.point(v.$('eq'));
 v.$('viewerContainer').dispatchEvent(new v.win.Event('scroll',{bubbles:true}));
 assert.equal(f.shown(),false,'gone with the scroll');
 f.fh.refresh(f.session);
 assert.equal(f.shown(),false,'a page drawn mid-scroll does not bring it back');
 t.mock.timers.tick(150);
 assert.equal(f.shown(),true,'back after the scroll');assert.equal(f.fh.current(f.session).fig.key,EQ.key);
 // A scroll with the pointer outside the view looks for nothing.
 v.doc.documentElement.dispatchEvent(new v.win.Event('pointerleave'));t.mock.timers.tick(FH.HIDE_AFTER);
 v.$('viewerContainer').dispatchEvent(new v.win.Event('scroll',{bubbles:true}));t.mock.timers.tick(500);
 assert.equal(f.shown(),false);
});

test('the outline of the block a card is about outlives a re-render, and unmark takes it away',t=>{
 const f=fixture(t),v=f.primary;f.fh.attach(f.session);
 assert.equal(f.fh.mark(f.session,FIG,'primary'),true);
 let pinned=v.doc.querySelectorAll('.sc-fh-box[data-pinned]');
 assert.equal(pinned.length,1);assert.equal(pinned[0].parentNode,v.page(1));
 assert.deepEqual(styleOf(pinned[0]),{left:9.5,top:9.625,width:81,height:40.75});
 move(v,'fig',AT_FIG);
 assert.equal(f.boxes().length,1,'the hover draws no second outline over a pinned one');assert.equal(f.shown(),true);
 // pdf.js draws page 1 again (a zoom): it empties the page element.
 v.page(1).replaceChildren(Object.assign(v.doc.createElement('div'),{className:'textLayer'}));
 const span=v.doc.createElement('span');span.id='fig2';v.page(1).firstChild.appendChild(span);v.point(span);
 assert.equal(v.doc.querySelectorAll('.sc-fh-box').length,0);
 f.fh.refresh(f.session);
 pinned=v.doc.querySelectorAll('.sc-fh-box[data-pinned]');
 assert.equal(pinned.length,1,'drawn again');assert.equal(f.shown(),true,'and the bar is still with the pointer');
 f.fh.refresh(f.session);assert.equal(v.doc.querySelectorAll('.sc-fh-box').length,1,'once');
 f.fh.unmark(f.session);
 assert.equal(v.doc.querySelectorAll('.sc-fh-box[data-pinned]').length,0);
 move(v,'fig2',AT_FIG);assert.equal(f.boxes().length,1,'the hover outline comes back once nothing is pinned');
 // A block on a page not in the document yet is pinned when the page arrives; a nonsense block is refused.
 assert.equal(f.fh.mark(f.session,{...TAB,page:4},'primary'),false);
 assert.equal(f.fh.mark(f.session,{kind:'figure'},'primary'),false);
 assert.equal(f.fh.mark(null,FIG),false);
 // The hover outline lost to a re-render comes back where the pointer rests.
 f.fh.unmark(f.session);move(v,'fig2',AT_FIG);
 const before=f.boxes()[0];before.remove();
 f.fh.refresh(f.session);
 assert.equal(f.boxes().length,1);assert.notEqual(f.boxes()[0],before);
 // The pin follows its own view: one in the second pane is drawn there.
 f.second=viewDoc();f.fh.attach(f.session);
 assert.equal(f.fh.mark(f.session,FIG,'secondary'),true);
 assert.equal(f.second.doc.querySelectorAll('.sc-fh-box[data-pinned]').length,1);
 assert.equal(v.doc.querySelectorAll('.sc-fh-box[data-pinned]').length,0);
});

test('detach takes every listener, outline, bar, style and timer away; attach twice is attach once',async t=>{
 const f=fixture(t),v=f.primary;
 f.fh.attach(f.session);
 const once=listeners(v.doc).length+listeners(v.doc.documentElement).length;
 f.fh.attach(f.session);f.fh.refresh(f.session);
 assert.equal(listeners(v.doc).length+listeners(v.doc.documentElement).length,once,'no second set');
 assert.ok(listeners(v.doc).length>=4&&listeners(v.doc.documentElement).length>=1,`${listeners(v.doc)}`);
 assert.equal(v.doc.querySelectorAll('style[data-sc-fh]').length,1,'one style');
 assert.match(v.doc.querySelector('style[data-sc-fh]').textContent,/\.sc-fh-box\{/);
 move(v,'fig',AT_FIG);f.fh.mark(f.session,EQ);
 const bar=f.bar();
 assert.ok(listeners(bar).length>=1,'the bar listens for its buttons');
 assert.equal(f.fh.handlers(f.session).length,6);
 // A frame asked for and a copy under way when the view goes.
 pointer(v,'pointermove',v.$('eq'),AT_EQ);assert.equal(v.frames.size,1);
 f.copy=()=>new Promise(res=>setTimeout(()=>res(true),50));press(v,v.doc.body,'c');
 f.fh.detach(f.session);
 assert.deepEqual([listeners(v.doc),listeners(v.doc.documentElement),listeners(bar)],[[],[],[]],'every listener removed with the capture flag it was added with');
 assert.equal(v.doc.querySelectorAll('[data-sc-fh]').length,0,'no style, bar or outline left');
 assert.equal(v.frames.size,0,'the frame was cancelled');
 assert.deepEqual(f.fh.handlers(f.session),[]);assert.equal(f.fh.current(f.session),null);
 await tick(t,5000);
 assert.equal(v.doc.querySelectorAll('[data-sc-fh]').length,0,'a copy that finishes later paints nothing');
 move(v,'fig',AT_FIG);press(v,v.doc.body,'e');
 assert.equal(f.calls.explain.length,0,'a detached view is deaf');
 assert.equal(f.calls.log.length,0,f.calls.log.join('\n'));
 // detach on a session never attached, twice, or before create's ctx has anything: nothing breaks.
 f.fh.detach(f.session);f.fh.detach({reader:{}});
});

test('a reload or a split takes the new view document and lets the old one go',t=>{
 const f=fixture(t),old=f.primary;f.fh.attach(f.session);
 move(old,'fig',AT_FIG);f.fh.mark(f.session,FIG);
 // The reader reloads the file: a new view document.
 f.primary=viewDoc();
 f.fh.refresh(f.session);
 assert.deepEqual([listeners(old.doc),listeners(old.doc.documentElement)],[[],[]]);
 assert.equal(old.doc.querySelectorAll('[data-sc-fh]').length,0);
 assert.equal(f.primary.doc.querySelectorAll('style[data-sc-fh]').length,1);
 assert.equal(f.primary.doc.querySelectorAll('.sc-fh-box[data-pinned]').length,1,'the pinned outline moves to the new document');
 move(f.primary,'fig',AT_FIG);assert.equal(f.shown(f.primary),true);
 // A split: the second pane is its own document, and what is explained there says so.
 f.second=viewDoc();f.fh.refresh(f.session);
 assert.ok(listeners(f.second.doc).length>=4);
 move(f.second,'eq',AT_EQ);
 assert.equal(f.shown(f.second),true);assert.equal(f.shown(f.primary),false,'one bar at a time');
 press(f.second,f.second.doc.body,'e');
 assert.equal(f.calls.explain.at(-1)[2],'secondary');assert.equal(f.calls.explain.at(-1)[3].region.which,'secondary');
 // The split closes.
 const second=f.second;f.second=null;f.fh.refresh(f.session);
 assert.deepEqual(listeners(second.doc),[]);assert.equal(second.doc.querySelectorAll('[data-sc-fh]').length,0);
 // A second pane showing the primary document is not listened to twice.
 f.second=f.primary;const count=listeners(f.primary.doc).length;f.fh.attach(f.session);
 assert.equal(listeners(f.primary.doc).length,count);
 // A document Zotero threw away (a dead object) is let go and the live one taken.
 f.second=null;const dead=f.primary;
 Object.defineProperty(dead.doc,'documentElement',{configurable:true,get(){throw new Error("can't access dead object");}});
 f.primary=viewDoc();f.fh.refresh(f.session);
 assert.equal(f.primary.doc.querySelectorAll('style[data-sc-fh]').length,1);
 assert.deepEqual(listeners(dead.doc),[]);
});

test('a missing Zotero internal, a throwing callback or a closed reader means nothing happens, quietly',async t=>{
 const bare=FH.create({});const session={reader:{}};
 assert.equal(bare.attach(session),false);
 for(const fn of ['refresh','hide','unmark','detach'])assert.doesNotThrow(()=>bare[fn](session),fn);
 assert.equal(bare.mark(session,FIG),false);assert.equal(bare.current(session),null);assert.deepEqual(bare.handlers(session),[]);
 assert.equal(bare.locate(session,FIG),null);
 assert.equal(FH.create().attach(null),false);
 // viewerDoc that throws, liveViewport missing, sdtNow throwing.
 const a=fixture(t,{over:{viewerDoc:()=>{throw new Error('no view');}}});assert.equal(a.fh.attach(a.session),false);
 const b=fixture(t,{omit:['liveViewport']});b.fh.attach(b.session);move(b.primary,'fig',AT_FIG);assert.equal(b.shown(),false);
 const c=fixture(t,{over:{sdtNow:()=>{throw new Error('broken');}}});c.fh.attach(c.session);move(c.primary,'fig',AT_FIG);
 assert.equal(c.shown(),false);assert.ok(c.calls.log.length>=1);
 // An explain that throws or rejects is logged; the bar keeps working.
 const d=fixture(t,{over:{onExplain:()=>{throw new Error('card broke');}}});d.fh.attach(d.session);
 move(d.primary,'fig',AT_FIG);assert.doesNotThrow(()=>press(d.primary,d.primary.doc.body,'e'));
 const e=fixture(t,{over:{onExplain:()=>Promise.reject(new Error('later'))}});e.fh.attach(e.session);
 move(e.primary,'fig',AT_FIG);press(e.primary,e.primary.doc.body,'e');await settle();
 assert.equal(d.calls.log.length,1);assert.equal(e.calls.log.length,1);
 // Without ctx.on / ctx.off the module keeps its own list, with the same plain capture flag.
 const g=fixture(t,{omit:['on','off']}),v=g.primary;g.fh.attach(g.session);move(v,'fig',AT_FIG);
 assert.equal(g.shown(),true);const bar=g.bar();
 g.fh.detach(g.session);
 assert.deepEqual([listeners(v.doc),listeners(v.doc.documentElement),listeners(bar)],[[],[],[]]);
 // A reader that closed: refresh lets everything go.
 const h=fixture(t);h.fh.attach(h.session);move(h.primary,'fig',AT_FIG);
 h.session.destroyed=true;h.fh.refresh(h.session);
 assert.deepEqual(listeners(h.primary.doc),[]);assert.equal(h.primary.doc.querySelectorAll('[data-sc-fh]').length,0);
 assert.equal(h.fh.attach(h.session),false);
 // locate: where a block is now, as the callbacks get it; null when its page is not there.
 const k=fixture(t);k.fh.attach(k.session);
 const where=k.fh.locate(k.session,FIG,'primary');
 assert.ok(close(where.region.fx0,0.095)&&close(where.anchor.left,40+185.5));
 assert.equal(k.fh.locate(k.session,{...FIG,page:7},'primary'),null);
});

test('the pure helpers: words for each kind, the keys, what counts as typing, the outline in percent, the view CSS',()=>{
 assert.deepEqual(FH.labelsFor('table'),{done:'복사됨',failed:'복사하지 못했습니다',explain:'이 표 설명받기',copy:'이미지 복사',busy:'복사하는 중…',bar:'표 도구'});
 assert.equal(FH.labelsFor('equation').copy,'LaTeX 복사');assert.equal(FH.labelsFor('mystery').explain,'이 그림 설명받기');
 const k=(key,extra={})=>FH.keyAction({key,code:'',...extra});
 assert.deepEqual([k('e'),k('E'),k('c'),k('C'),k('x'),k('Enter'),k(' ')],['explain','explain','copy','copy',null,null,null]);
 assert.equal(k('\u314a',{code:'KeyC'}),'copy','ㅊ is C on a Korean layout');
 assert.equal(k('.',{code:'KeyE'}),null,'a layout that puts another character on that key keeps it');
 assert.equal(k('e',{ctrlKey:true}),null);assert.equal(FH.keyAction(null),null);
 const {document:doc}=parseHTML('<html><body><div contenteditable="true"><b id="a">x</b></div><div contenteditable="false"><i id="b">y</i></div><textarea id="c"></textarea><select id="d"></select><div class="textAnnotation"><span id="e2">z</span></div><span id="f">w</span></body></html>');
 assert.deepEqual(['a','b','c','d','e2','f'].map(id=>FH.editable(doc.getElementById(id))),[true,false,true,true,true,false]);
 assert.equal(FH.editable(null),false);assert.equal(FH.editable({nodeName:'DIV',closest(){throw new Error('dead');}}),false);
 assert.deepEqual(FH.boxStyle({fx0:0.1,fy0:0.2,fx1:0.35,fy1:0.9}),{left:10,top:20,width:25,height:70});
 assert.equal(FH.boxStyle(null),null);
 assert.deepEqual(FH.padRect([10,20,5,8],2),[3,6,12,22],'a rectangle given from any corner');
 const css=FH.VIEW_CSS;
 for(const rule of ['.sc-fh-box{','pointer-events:none','z-index:8','.sc-fh-bar{position:fixed',':root[data-color-scheme=dark]','prefers-reduced-motion','forced-colors'])assert.ok(css.includes(rule),rule);
 const sizes=[...css.matchAll(/(?:font-size:|font:(?:\d+ )?)(\d+(?:\.\d+)?)px/g)].map(m=>Number(m[1]));
 assert.ok(sizes.length>=2&&sizes.every(n=>n>=11),`text at 11 px or more: ${sizes}`);
 assert.equal(/background:\s*(?:#000\b|#000000|black|rgb\(0,\s*0,\s*0\))/.test(css),false,'no black fills');
 assert.equal(FH.create({}).VIEW_CSS,css);
});

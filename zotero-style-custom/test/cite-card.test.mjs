import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import SC from '../src/cite-card.js';
import PS from '../src/paper-study.js';
import RS from '../src/reader-study.js';

/* Synthetic data only: a made-up paper that cites two made-up works. The reader's document is linkedom; Zotero,
   Crossref and the AI are small fakes that record what they were asked. Timers are held and run by flush(), so the
   streaming throttle and the "after the click" hand-off are stepped through by hand. */
const settle=async(n=10)=>{for(let i=0;i<n;i++)await new Promise(r=>setImmediate(r));};
const SVG='http://www.w3.org/2000/svg';
const MARKS=['data-safe','data-opens','data-writes'];
const marksOf=b=>MARKS.filter(m=>b.hasAttribute(m));
const LONG='Bacteria carry many defence systems. '.repeat(10).trim();
const CROSSREF_WORK={title:['Systematic and quantitative view of the antiviral arsenal of prokaryotes'],author:[{given:'F.',family:'Tesson'},{given:'A.',family:'Bernheim'}],
 issued:{'date-parts':[[2022]]},'container-title':['Nat. Commun.'],'is-referenced-by-count':412,DOI:'10.1038/s41467-022-30269-9',abstract:'<jats:p>'+LONG+'</jats:p>'};
const SECOND_WORK={title:['Polymerase fidelity under heat stress in thermophiles'],author:[{given:'J.',family:'Smith'},{given:'A.',family:'Doe'}],issued:{'date-parts':[[2020]]},
 'container-title':['J. Mol. Biol.'],'is-referenced-by-count':7,DOI:'10.1016/j.jmb.2020.01.001',abstract:'Fidelity drops above 80 C.'};
const REF1={id:'ref:1',num:1,label:'[1] Tesson (2022)',text:'Tesson, F. et al. Systematic and quantitative view of the antiviral arsenal of prokaryotes. Nat. Commun. 13, 2561 (2022).',
 raw:'1. Tesson, F. et al. Systematic and quantitative view of the antiviral arsenal of prokaryotes. Nat. Commun. 13, 2561 (2022).',doi:'10.1038/s41467-022-30269-9',page:11,year:'2022',citedPages:[3,5],citeCount:2,firstAuthor:'Tesson'};
const REF2={id:'ref:2',num:2,label:'[2] Smith (2020)',text:'Smith, J. & Doe, A. Polymerase fidelity under heat stress in thermophiles. J. Mol. Biol. 432, 100-110 (2020).',
 raw:'2. Smith, J. & Doe, A. Polymerase fidelity under heat stress in thermophiles. J. Mol. Biol. 432, 100-110 (2020).',doi:'',page:11,year:'2020',citedPages:[5],citeCount:1,firstAuthor:'Smith'};
const REF3={id:'ref:3',num:3,label:'[3] Nobody (2019)',text:'Nobody, N. An entry Crossref does not know at all. Obscure Proc. 1, 1-2 (2019).',raw:'3. Nobody, N. An entry Crossref does not know at all. Obscure Proc. 1, 1-2 (2019).',doi:'',page:11,year:'2019',citedPages:[],citeCount:0,firstAuthor:'Nobody'};
const HERE='Antiviral systems [1] are widespread in bacteria and archaea.',OTHER='Activity depends on MtsA as predicted by earlier tools [1].';
const CONTEXT={here:{sentence:HERE,page:2,section:'Introduction'},others:[{text:OTHER,page:4,section:'Results'}]};
const ANCHOR={left:300,top:400,right:318,bottom:414};
const bibURL=ref=>'https://api.crossref.org/works?rows=3&query.bibliographic='+encodeURIComponent(ref.text);

function token(){
 const fns=new Set();
 const t={cancelled:false,onCancel(fn){if(t.cancelled){fn();return ()=>{};}fns.add(fn);return ()=>fns.delete(fn);},cancel(){if(t.cancelled)return;t.cancelled=true;for(const fn of [...fns])fn();fns.clear();}};
 return t;
}
function fixture({ai=true,auto=true,importer=true,body=null,ctxExtra={}}={}){
 const {document:doc,window:win}=parseHTML('<html><head></head><body></body></html>');
 const define=(name,value)=>Object.defineProperty(win,name,{value,configurable:true,writable:true});
 const timers=new Map();let nextTimer=1;
 define('setTimeout',(fn,ms)=>{const id=nextTimer++;timers.set(id,{fn,ms:Number(ms)||0});return id;});
 define('clearTimeout',id=>{timers.delete(id);});
 define('innerWidth',1200);define('innerHeight',800);
 if(doc.defaultView!==win)Object.defineProperty(doc,'defaultView',{configurable:true,get:()=>win});
 // Runs the held timers up to a delay (those a run adds wait for the next flush).
 const flush=async(upTo=Infinity)=>{for(const [id,x] of [...timers])if(x.ms<=upTo){timers.delete(id);x.fn();}await settle();};
 const requests=[],routes=new Map(),chats=[],opened=[],copied=[],jumps=[],cycles=[],imports=[],logs=[],state={ai,auto};let saves=0;
 routes.set('https://api.crossref.org/works/'+encodeURIComponent(REF1.doi),{status:200,response:{message:CROSSREF_WORK}});
 routes.set(bibURL(REF2),{status:200,response:JSON.stringify({message:{items:[{title:['Thermal adaptation of an unrelated enzyme family'],issued:{'date-parts':[[2020]]}},SECOND_WORK]}})});
 routes.set(bibURL(REF3),{status:200,response:{message:{items:[{title:['Something else entirely about proteins'],issued:{'date-parts':[[2019]]}}]}}});
 const http={async request(method,url,options){requests.push({method,url,options});const r=routes.get(url);if(typeof r==='function')return r();return r||{status:404,response:null};}};
 const chat=(messages,opts={})=>new Promise((resolve,reject)=>{
  const c={messages,opts,resolve,reject,signal:opts.signal};chats.push(c);
  if(opts.signal)opts.signal.onCancel(()=>reject(new Error('요청이 중지되었습니다.')));
 });
 const runtime={assist:{available:()=>state.ai,chat}};
 if(importer)runtime.importByIdentifier=async id=>{imports.push(id);return [{id:99}];};
 const el=(d,tag,props={},parent=null)=>{const n=d.createElement(tag);for(const [k,v] of Object.entries(props)){if(v===undefined||v===null||v===false)continue;if(k==='class')n.setAttribute('class',v);else if(k==='text')n.textContent=v;else n.setAttribute(k,v===true?'':String(v));}if(parent)parent.appendChild(n);return n;};
 const icon=(d,name)=>{const s=d.createElementNS(SVG,'svg');s.setAttribute('data-icon',name);return s;};
 const errors=[];
 // As reader-assist.js's button(): the mark becomes the button's one marker, and a press goes no further than the button.
 const button=(session,parent,{label,title,iconName,cls='',mark,onClick,disabled=false})=>{
  const b=el(session.doc,'button',{type:'button','class':'sc-ra-btn '+cls,title:title||label,'aria-label':title||label||''},parent);
  if(mark==='view')b.setAttribute('data-safe','view');else if(['memo','note','cache','bake','library'].includes(mark))b.setAttribute('data-writes',mark);else b.setAttribute('data-opens',mark);
  if(iconName)b.appendChild(icon(session.doc,iconName));
  if(label){const s=el(session.doc,'span',{'class':'sc-ra-btn-text'},b);s.textContent=label;}
  if(disabled)b.disabled=true;
  if(onClick)b.addEventListener('click',event=>{event.stopPropagation();if(b.disabled)return;Promise.resolve().then(()=>onClick(event)).catch(error=>errors.push(error));});
  return b;
 };
 const session={reader:{itemID:1},doc,data:{v:1,cite:{},pins:[]},destroyed:false,loaded:true};
 const ctx={Z:{HTTP:http},runtime,t:s=>s,T:(s,...v)=>String(s).replace(/\{(\d+)\}/g,(_,i)=>String(v[i])),log:e=>logs.push(e),describe:e=>String(e&&e.message||e),clean:s=>String(s==null?'':s).replace(/\s+/g,' ').trim(),
  el,icon,button,renderMarkdown:(d,parent,text)=>{parent.replaceChildren();const p=d.createElement('p');p.textContent=String(text);parent.appendChild(p);},
  waive:x=>x,toContent:x=>x,contentFunction:fn=>fn,
  on:(s,target,type,fn,capture=false)=>{target.addEventListener(type,fn,!!capture);(s.listening||(s.listening=[])).push({target,type,fn,capture:!!capture});},
  off:(s,target=null)=>{s.listening=(s.listening||[]).filter(r=>{if(target&&r.target!==target)return true;r.target.removeEventListener(r.type,r.fn,r.capture);return false;});},
  aiReady:()=>state.ai,noAI:()=>'AI가 없습니다',aiSettings:()=>({model:'m1',language:'English',endpoint:'bridge',rev:'1'}),answeredBy:()=>'claude',byLabel:by=>by==='claude'?'Claude 계정':'',
  localLine:()=>'Claude Opus',bridgeNotice:()=>'',newToken:token,saveSoon:()=>{saves++;},whenLoaded:async()=>{},itemOf:()=>({title:'Host paper'}),fieldOf:(item,k)=>item&&item[k]||'',
  pageCount:()=>12,jumpWithReturn:(s,p)=>jumps.push(p),goToPage:(s,p)=>jumps.push(p),cyclePages:(s,key,pages)=>cycles.push({key,pages}),copyText:async(s,text)=>{copied.push(text);return true;},
  openExternalURL:url=>opened.push(url),say:()=>{},citingSentences:async(s,ref)=>(body&&body[ref.id])||[],autoReason:()=>state.auto,bounds:()=>({minLeft:40,maxRight:1100,top:50,bottom:780}),
  paperTitle:()=>'Host paper',...ctxExtra};
 const sc=SC.create(ctx);
 const root=()=>doc.querySelector('.sc-cite-card');
 const press=node=>{assert.ok(node,'nothing to press');node.dispatchEvent(new win.Event('click',{bubbles:true}));};
 const byText=(text,scope=root())=>[...scope.querySelectorAll('button')].find(b=>b.textContent.trim()===text||b.getAttribute('aria-label')===text);
 const md=()=>root().querySelector('.sc-cc-why .sc-ra-md');
 return {doc,win,session,ctx,sc,root,press,byText,md,flush,timers,requests,routes,chats,opened,copied,jumps,cycles,imports,logs,errors,state,saves:()=>saves};
}
const open=async(f,options)=>{f.sc.build(f.session);const ok=f.sc.open(f.session,{refs:[REF1],label:'[1]',anchor:ANCHOR,context:CONTEXT,...options});await settle();return ok;};
const unmarked=root=>[...root.querySelectorAll('button')].filter(b=>marksOf(b).length!==1);
const markOf=b=>marksOf(b).map(m=>m+'='+b.getAttribute(m)).join(' ');

test('a click on a citation with a DOI fetches its work once and shows title, authors, year, venue, citations and the abstract folded',async()=>{
 const f=fixture({ai:false});
 assert.equal(await open(f),true);
 const root=f.root();
 assert.equal(root.tagName.toLowerCase(),'section');assert.equal(root.getAttribute('role'),'dialog');assert.match(root.getAttribute('class'),/\bsc-cite-pop\b.*\bsc-cite-card\b/);
 assert.equal(root.hidden,false);assert.equal(root.getAttribute('data-tabstop'),'1','Zotero\'s focus manager can reach it');
 assert.equal(f.requests.length,1,'one request');
 const {responseType,timeout,successCodes,errorDelayMax}=f.requests[0].options;
 assert.deepEqual({url:f.requests[0].url,method:f.requests[0].method,responseType,timeout,successCodes,errorDelayMax},
  {url:'https://api.crossref.org/works/10.1038%2Fs41467-022-30269-9',method:'GET',responseType:'json',timeout:15000,successCodes:false,errorDelayMax:0},'a refusal is shown at once, not waited out');
 assert.equal(root.querySelector('.sc-cc-marker').textContent,'본문 인용 [1]');
 const title=root.querySelector('.sc-cc-title');
 assert.equal(title.tagName.toLowerCase(),'button');assert.equal(title.textContent,'Systematic and quantitative view of the antiviral arsenal of prokaryotes');
 assert.equal(title.getAttribute('data-opens'),'network');assert.equal(title.getAttribute('aria-label'),title.textContent,'named by the title it shows');
 assert.equal(root.querySelector('.sc-cc-meta').textContent,'F. Tesson, A. Bernheim · 2022 · Nat. Commun. · 피인용 412');
 const abstract=root.querySelector('.sc-cc-abstract');
 assert.equal(abstract.textContent,LONG);assert.equal(abstract.getAttribute('data-folded'),'true');
 f.press(f.byText('더 보기'));await settle();
 assert.equal(f.root().querySelector('.sc-cc-abstract').getAttribute('data-folded'),'false');assert.ok(f.byText('줄여 보기'));
 assert.equal(f.byText('줄여 보기').getAttribute('aria-expanded'),'true');
 assert.equal(f.session.data.cite['ref:1'].work.doi,'10.1038/s41467-022-30269-9');assert.ok(f.saves()>0);
 f.press(f.root().querySelector('.sc-cc-title'));await settle();
 assert.deepEqual(f.opened,['https://doi.org/10.1038/s41467-022-30269-9']);
 // Placed under the marker, 8 px down, inside the free area, as tall as the room below allows.
 assert.deepEqual([root.style.left,root.style.top,root.style.width,root.style.maxHeight],['300px','422px','400px','358px']);
 assert.equal(root.getAttribute('data-side'),'below');
 // Every control is a stop for the reader's keyboard focus manager.
 assert.ok([...root.querySelectorAll('button')].every(b=>b.getAttribute('tabindex')==='-1'));
 f.sc.close(f.session);
 assert.equal(root.hidden,true);assert.equal(root.hasAttribute('data-tabstop'),false);assert.equal(f.sc.isOpen(f.session),false);
 await open(f);assert.equal(f.requests.length,1,'the saved work is shown without asking again');
});

test('the citing sentence, the other places it is cited, and the action chips',async()=>{
 const f=fixture({ai:false});
 await open(f);
 const root=f.root(),quote=root.querySelector('.sc-cc-cited .sc-cc-quote');
 assert.equal(root.querySelector('.sc-cc-cited .sc-cc-kind').textContent,'인용한 문장');
 assert.equal(quote.querySelector('.sc-cc-quote-text').textContent,HERE);
 assert.equal(quote.querySelector('.sc-cc-quote-text strong').textContent,'[1]','the clicked marker is picked out');
 assert.equal(quote.querySelector('.sc-cc-section').textContent,'Introduction');
 f.press(f.byText('p. 3',quote));await settle();
 assert.deepEqual(f.jumps,[3],'pages from 1: the extraction counts from 0');
 const toggle=f.byText('다른 곳에서도 1번 인용');
 assert.equal(toggle.getAttribute('aria-expanded'),'false');assert.equal(root.querySelector('.sc-cc-others'),null);
 f.press(toggle);await settle();
 assert.equal(f.root().querySelector('.sc-cc-others .sc-cc-quote-text').textContent,OTHER);
 f.press(f.byText('p. 5',f.root().querySelector('.sc-cc-others')));await settle();
 assert.deepEqual(f.jumps,[3,5]);
 f.press(f.byText('목록 위치 p.11'));await settle();assert.deepEqual(f.jumps,[3,5,11]);
 f.press(f.byText('본문 인용 2회'));await settle();assert.deepEqual(f.cycles,[{key:'cite:ref:1',pages:[3,5]}],'the same cursor as the 인용 카드 tab');
 assert.equal(f.byText('DOI').getAttribute('data-opens'),'network');
 f.press(f.byText('DOI'));await settle();assert.deepEqual(f.opened,['https://doi.org/10.1038/s41467-022-30269-9']);
 f.press(f.byText('복사'));await settle();
 assert.deepEqual(f.copied,['F. Tesson, A. Bernheim (2022) Systematic and quantitative view of the antiviral arsenal of prokaryotes. Nat. Commun. https://doi.org/10.1038/s41467-022-30269-9']);
 assert.ok(f.byText('복사됨'),'says it was copied');
 await f.flush(1200);assert.ok(f.byText('복사'),'and goes back');
 const add=f.byText('Zotero에 추가');
 assert.equal(add.getAttribute('data-writes'),'library');
 f.press(add);await settle();
 assert.deepEqual(f.imports,[{DOI:'10.1038/s41467-022-30269-9'}]);
 assert.equal(f.root().querySelector('.sc-cc-line').textContent,'추가했습니다.');
 // With importWork a copy already in the library is reported and not added twice.
 const g=fixture({ai:false});const asked=[];
 g.ctx.runtime.importWork=async(work,win)=>{asked.push(work.doi);return Object.assign([{id:5}],{existing:true,collectionName:''});};
 await open(g);g.press(g.byText('Zotero에 추가'));await settle();
 assert.deepEqual(asked,['10.1038/s41467-022-30269-9']);assert.deepEqual(g.imports,[]);
 assert.equal(g.root().querySelector('.sc-cc-line').textContent,'이미 보관함에 있습니다.');
 // No importer, no DOI: no button for it.
 const h=fixture({ai:false,importer:false});await open(h);assert.equal(h.byText('Zotero에 추가'),undefined);
});

test('without a DOI it searches Crossref by the reference text, keeps only a work whose title and year agree, and says when none does',async()=>{
 const f=fixture({ai:false});
 await open(f,{refs:[REF2],label:'[2]',context:null});
 assert.deepEqual(f.requests.map(r=>r.url),[bibURL(REF2)]);
 assert.equal(f.root().querySelector('.sc-cc-title').textContent,'Polymerase fidelity under heat stress in thermophiles','the first candidate fails the title check, the second passes');
 assert.equal(f.session.data.cite['ref:2'].work.year,2020);
 await open(f,{refs:[REF3],label:'[3]',context:null});
 assert.deepEqual(f.requests.map(r=>r.url),[bibURL(REF2),bibURL(REF3)]);
 const root=f.root();
 assert.equal(root.querySelector('.sc-cc-raw').textContent,REF3.raw,'the reference as listed');
 assert.equal(root.querySelector('.sc-cc-work .sc-ra-note').textContent,'Crossref에서 찾지 못했습니다');
 assert.equal(root.querySelector('.sc-cc-title'),null);
 assert.equal(f.session.data.cite['ref:3'],undefined,'a miss is not kept');
 await open(f,{refs:[REF3],label:'[3]',context:null});
 assert.equal(f.requests.length,2,'nor asked again in this session');
 assert.equal(await f.sc.fetchWork(f.session,REF3,{force:true}),null);
 assert.equal(f.requests.length,3,'a press asks again');
 // A failing request says why and offers to try again (it sends the reference, so it says so too).
 const g=fixture({ai:false});
 g.routes.set('https://api.crossref.org/works/'+encodeURIComponent(REF1.doi),()=>{throw new Error('offline');});
 await open(g);
 assert.equal(g.root().querySelector('.sc-cc-work .sc-ra-error').textContent,'offline');
 const again=g.byText('다시 시도');assert.equal(again.getAttribute('data-opens'),'network');
 g.routes.set('https://api.crossref.org/works/'+encodeURIComponent(REF1.doi),{status:200,response:{message:CROSSREF_WORK}});
 g.press(again);await settle();
 assert.equal(g.root().querySelector('.sc-cc-title').textContent,'Systematic and quantitative view of the antiviral arsenal of prokaryotes');
});

test('one request per reference at a time: a second caller shares the first',async()=>{
 const f=fixture({ai:false});let release;
 f.routes.set('https://api.crossref.org/works/'+encodeURIComponent(REF1.doi),()=>new Promise(r=>{release=()=>r({status:200,response:{message:CROSSREF_WORK}});}));
 const a=f.sc.fetchWork(f.session,REF1),b=f.sc.fetchWork(f.session,REF1,{force:true});
 await settle();
 assert.equal(f.requests.length,1);assert.equal(f.sc.busy(f.session,'ref:1'),'work');
 release();const [x,y]=await Promise.all([a,b]);
 assert.equal(x,y);assert.equal(x.title,'Systematic and quantitative view of the antiviral arsenal of prokaryotes');assert.equal(f.sc.busy(f.session,'ref:1'),'');
 // While it loads the card shows a grey line and says what it is doing.
 f.routes.set('https://api.crossref.org/works/'+encodeURIComponent(REF1.doi),()=>new Promise(()=>{}));
 delete f.session.data.cite['ref:1'];
 await open(f);
 assert.equal(f.root().querySelectorAll('.sc-cc-skeleton').length,2);
 assert.equal(f.root().querySelector('.sc-cc-work .sc-ra-note').textContent,'문헌 정보를 가져오는 중…');
 assert.deepEqual(unmarked(f.root()),[]);
});

test('the reason starts by itself on the click, streams into the card and is kept with the paper',async()=>{
 const f=fixture();
 await open(f);
 assert.equal(f.chats.length,1,'asked on the click');
 const c=f.chats[0];
 assert.equal(c.messages[0].content,PS.citePrompt('English'));
 assert.equal(c.messages[1].content,PS.citeInput({reference:REF1.text,work:f.session.data.cite['ref:1'].work,title:'Host paper',
  sentences:[{text:HERE,page:3,section:'Introduction'},{text:OTHER,page:5,section:'Results'}]}),'the work fetched first, its abstract with it; pages from 1');
 assert.equal(c.opts.stream,true);assert.equal(typeof c.signal.cancel,'function');
 assert.equal(f.sc.busy(f.session,'ref:1'),'why');
 assert.equal(f.root().querySelector('.sc-cc-why-body .sc-ra-note').textContent,'인용 이유를 묻는 중…');
 assert.equal(f.root().querySelector('.sc-cc-why .sc-cc-who').textContent,'Claude Opus','who is being asked');
 c.opts.onDelta('It builds','It builds');
 assert.equal(f.md(),null,'drawn at most every 90 ms, not on every piece');
 c.opts.onDelta(' on its','It builds on its');
 await f.flush(90);
 assert.equal(f.md().textContent,'It builds on its');
 assert.equal(f.md().getAttribute('aria-busy'),'true');
 c.opts.onDelta(' catalogue (p. 3).','It builds on its catalogue (p. 3).');
 c.resolve('It builds on its catalogue (p. 3).');await settle();
 const why=f.session.data.cite['ref:1'].why;
 assert.deepEqual({text:why.text,by:why.by,model:why.model},{text:'It builds on its catalogue (p. 3).',by:'claude',model:'m1'});
 assert.ok(why.at>0);
 assert.equal(f.md().textContent,'It builds on its catalogue (p. 3).');assert.equal(f.md().hasAttribute('aria-busy'),false);
 assert.match(f.root().querySelector('.sc-cc-foot .sc-cc-who').textContent,/^Claude 계정 · /);
 const again=f.byText('다시 묻기');assert.equal(again.getAttribute('data-opens'),'ai');
 assert.equal(f.sc.busy(f.session,'ref:1'),'');
 // A second click shows it at once and asks nothing.
 f.sc.close(f.session);await open(f);
 assert.equal(f.chats.length,1);assert.equal(f.requests.length,1);
 assert.equal(f.md().textContent,'It builds on its catalogue (p. 3).');
 // 다시 묻기 asks again and replaces it.
 f.press(f.byText('다시 묻기'));await settle();
 assert.equal(f.chats.length,2);f.chats[1].resolve('Second answer (p. 5).');await settle();
 assert.equal(f.session.data.cite['ref:1'].why.text,'Second answer (p. 5).');
 assert.deepEqual(unmarked(f.root()),[]);
});

test('with autoReason off nothing goes to the AI until the reader presses',async()=>{
 const f=fixture({auto:false});
 await open(f);
 assert.equal(f.requests.length,1,'the work is still fetched: the click asked for the card');
 assert.equal(f.chats.length,0);
 const ask=f.byText('인용 이유 묻기');assert.equal(ask.getAttribute('data-opens'),'ai');
 f.press(ask);await settle();
 assert.equal(f.chats.length,1);
 // The reason section folds; folded, a click does not ask either.
 const g=fixture();
 g.sc.build(g.session);
 g.sc.open(g.session,{refs:[REF1],label:'[1]',anchor:ANCHOR,context:CONTEXT});
 const fold=g.byText('인용 이유');assert.equal(fold.getAttribute('aria-expanded'),'true','open by default');assert.equal(markOf(fold),'data-safe=view','folding sends nothing');
 g.press(fold);await settle();
 assert.equal(g.byText('인용 이유').getAttribute('aria-expanded'),'false');
 assert.equal(markOf(g.byText('인용 이유')),'data-opens=ai','unfolding would ask, and the fold says so');
 assert.equal(g.chats.length,0,'folded before it began: nothing asked');
 assert.equal(g.root().querySelector('.sc-cc-why-body'),null);
});

test('without an AI the card says so and sends nothing to an AI',async()=>{
 const f=fixture({ai:false});
 await open(f);
 assert.equal(f.chats.length,0);
 assert.equal(f.root().querySelector('.sc-cc-why-body .sc-ra-note').textContent,'AI가 없습니다');
 assert.equal(f.byText('인용 이유 묻기'),undefined);assert.equal(f.byText('읽어야 할지 묻기'),undefined);
 await assert.rejects(f.sc.askWhy(f.session,REF1,{sentences:[{text:HERE,page:3}]}),e=>e.own&&e.message==='AI가 없습니다');
 assert.equal(f.chats.length,0);
});

test('several works in one citation: numbered chips switch the work shown, and the white pill follows',async()=>{
 const f=fixture({auto:false,body:{'ref:2':[{text:'Fidelity of [2] was measured again in our hands at 72 C.',page:6,section:'Methods'},{text:HERE,page:3,section:'Introduction'}]}});
 await open(f,{refs:[REF1,REF2],label:'[1, 2]'});
 const row=f.root().querySelector('.sc-cc-refs');
 assert.equal(row.hidden,false);
 const chips=[...row.querySelectorAll('button')];
 // A chip says what showing its work sends out: here the request to Crossref (autoReason is off).
 assert.deepEqual(chips.map(b=>[b.textContent,b.getAttribute('aria-pressed'),markOf(b)]),[['1','true','data-safe=view'],['2','false','data-opens=network']]);
 assert.equal(f.root().querySelector('.sc-cc-title').textContent,'Systematic and quantitative view of the antiviral arsenal of prokaryotes');
 assert.equal(f.root().querySelector('.sc-cc-marker').textContent,'본문 인용 [1, 2]');
 f.press(chips[1]);await settle();
 const now=[...f.root().querySelectorAll('.sc-cc-refs button')];
 assert.deepEqual(now.map(b=>b.getAttribute('aria-pressed')),['false','true']);
 assert.equal(f.root().querySelector('.sc-cc-title').textContent,'Polymerase fidelity under heat stress in thermophiles');
 assert.deepEqual(f.requests.map(r=>r.url),['https://api.crossref.org/works/10.1038%2Fs41467-022-30269-9',bibURL(REF2)],'each work fetched when it is shown');
 // Several works: the extraction's other sentences may cite any of them, so the panel's own search is used.
 const toggle=f.byText('다른 곳에서도 1번 인용');assert.ok(toggle,'the clicked sentence is not counted twice');
 f.press(toggle);await settle();
 assert.equal(f.root().querySelector('.sc-cc-others .sc-cc-quote-text').textContent,'Fidelity of [2] was measured again in our hands at 72 C.');
 // A reason asked for the shown work uses those sentences.
 f.press(f.byText('인용 이유 묻기'));await settle();
 assert.match(f.chats[0].messages[1].content,/\[p\. 3, Introduction\] Antiviral systems \[1\][^\n]*\n\[p\. 6, Methods\] Fidelity of \[2\]/);
 // Switching back stops the request the card made for the other work.
 f.press(f.root().querySelectorAll('.sc-cc-refs button')[0]);await settle();
 assert.equal(f.chats[0].signal.cancelled,true);
 assert.deepEqual([...f.root().querySelectorAll('.sc-cc-refs button')].map(markOf),['data-safe=view','data-safe=view'],'both works are here now: a chip only shows');
 assert.deepEqual(unmarked(f.root()),[]);
});

test('closing the card stops the request it started; a reason already kept stays; a second citation replaces the card',async()=>{
 const f=fixture();
 await open(f);
 assert.equal(f.chats.length,1);
 f.sc.close(f.session);await settle();
 assert.equal(f.chats[0].signal.cancelled,true,'the token given to the AI is cancelled');
 assert.equal(f.session.data.cite['ref:1'].why,undefined);
 assert.equal(f.root().hidden,true);
 // Kept: closing does not touch it.
 f.session.data.cite['ref:1'].why={text:'Kept reason.',at:1,by:'claude',model:'m1'};
 await open(f);f.sc.close(f.session);
 assert.equal(f.session.data.cite['ref:1'].why.text,'Kept reason.');
 // A click on another citation while a reason streams: the card shows the new one and the first request stops.
 const g=fixture();
 await open(g);
 g.sc.open(g.session,{refs:[REF2],label:'[2]',anchor:ANCHOR,context:{here:{sentence:'Fidelity of [2] was measured again in our hands.',page:5,section:'Methods'},others:[]}});await settle();
 assert.equal(g.chats[0].signal.cancelled,true);
 assert.equal(g.root().querySelector('.sc-cc-marker').textContent,'본문 인용 [2]');
 assert.equal(g.chats.length,2,'and the new citation is asked about');
 // The tab and the card asking for the same reference share one request; the card closing leaves the tab's running.
 const h=fixture({auto:false});
 const mine=token(),tab=h.sc.askWhy(h.session,REF1,{sentences:[{text:HERE,page:3,section:'Introduction'}],token:mine});
 await open(h);
 assert.equal(h.byText('인용 이유 묻기'),undefined,'the card follows the request already running, with autoReason off too');
 h.chats[0].opts.onDelta('Shared','Shared');await h.flush(90);
 assert.equal(h.md().textContent,'Shared');
 assert.equal(h.chats.length,1,'joined, not asked twice');
 h.sc.close(h.session);await settle();
 assert.equal(h.chats[0].signal.cancelled,false,'the tab still waits for it');
 h.chats[0].resolve('Shared answer.');assert.equal((await tab).text,'Shared answer.');
});

test('the pin keeps the reference in data.pins, and the 인용 카드 tab hears of it',async()=>{
 const f=fixture({ai:false});
 const heard=[];const unwatch=f.sc.watch(f.session,(id,what)=>heard.push(id+':'+what));
 await open(f);
 const pin=f.root().querySelector('.sc-cc-pin');
 assert.equal(pin.getAttribute('data-writes'),'cache');assert.equal(pin.getAttribute('aria-pressed'),'false');assert.equal(pin.getAttribute('aria-label'),'고정하기');
 const before=f.saves();
 f.press(pin);await settle();
 assert.deepEqual(f.session.data.pins,['ref:1']);assert.ok(f.saves()>before);
 assert.equal(f.root().querySelector('.sc-cc-pin').getAttribute('aria-pressed'),'true');assert.equal(f.root().querySelector('.sc-cc-pin').getAttribute('aria-label'),'고정 해제');
 f.press(f.root().querySelector('.sc-cc-pin'));await settle();
 assert.deepEqual(f.session.data.pins,[]);
 assert.ok(heard.includes('ref:1:pin')&&heard.includes('ref:1:work'));
 unwatch();
 // At most 200, the oldest dropped.
 f.session.data.pins=Array.from({length:200},(_,i)=>'ref:x'+i);
 f.press(f.root().querySelector('.sc-cc-pin'));await settle();
 assert.equal(f.session.data.pins.length,200);assert.equal(f.session.data.pins.at(-1),'ref:1');assert.equal(f.session.data.pins[0],'ref:x1');
});

test('every button in the card carries exactly one marker, in every state',async()=>{
 const f=fixture({body:{'ref:1':[{text:OTHER,page:5,section:'Results'}]}});
 f.session.data.cite['ref:1']={work:PS.crossrefWork(CROSSREF_WORK),why:{text:'Saved (p. 3).',at:1,by:'claude',model:'m1'},worth:{level:'skim',text:'Uses one table.',at:1,model:'m1'}};
 await open(f,{refs:[REF1,REF2,REF3],label:'[1–3]'});
 assert.ok(f.root().querySelectorAll('button').length>=12);
 assert.deepEqual([...f.root().querySelectorAll('.sc-cc-refs button')].map(markOf),['data-safe=view','data-opens=ai','data-opens=ai'],'showing 2 or 3 would ask the AI by itself');
 assert.deepEqual(unmarked(f.root()).map(b=>b.outerHTML),[]);
 f.press(f.byText('다른 곳에서도 1번 인용'));await settle();
 f.press(f.root().querySelectorAll('.sc-cc-refs button')[2]);await settle();
 assert.deepEqual(unmarked(f.root()).map(b=>b.outerHTML),[]);
 const opens=[...f.root().querySelectorAll('[data-opens]')].map(b=>b.textContent||b.getAttribute('aria-label'));
 assert.ok(opens.every(x=>['인용 이유 묻기','다시 묻기','읽어야 할지 묻기','읽어야 할지 다시 묻기','다시 시도','DOI','1','2','3'].includes(x)||/Crossref|DOI/.test(x)),opens.join(' | '));
 assert.deepEqual(f.errors,[]);
});

test('읽어야 할지: a four-step verdict asked on a press, read back, kept and drawn as a meter',async()=>{
 const prompt=SC.worthPrompt('Korean');
 for(const word of ['Full read','Skim','Abstract only','Pass','in Korean'])assert.ok(prompt.includes(word),word);
 assert.deepEqual(SC.parseWorth('Skim\nIt uses only the benchmark table.'),{level:'skim',step:3,reason:'It uses only the benchmark table.'});
 assert.deepEqual(SC.parseWorth('**Verdict: Full read** — the method is the one this paper extends.'),{level:'full',step:4,reason:'the method is the one this paper extends.'});
 assert.deepEqual(SC.parseWorth('1. Abstract only\n2. Background for the introduction.'),{level:'abstract',step:2,reason:'Background for the introduction.'});
 assert.deepEqual(SC.parseWorth('Pass: mentioned once in passing.'),{level:'pass',step:1,reason:'mentioned once in passing.'});
 assert.deepEqual(SC.parseWorth('초록만\n배경으로만 인용합니다.'),{level:'abstract',step:2,reason:'배경으로만 인용합니다.'});
 assert.deepEqual(SC.parseWorth('초록만 읽기\n배경으로만 인용합니다.'),{level:'abstract',step:2,reason:'배경으로만 인용합니다.'});
 assert.deepEqual(SC.parseWorth('필요한 부분만 읽기: 표 하나만 씁니다.'),{level:'skim',step:3,reason:'표 하나만 씁니다.'});
 assert.equal(SC.parseWorth('Fully relevant, read everything.'),null,'"Fully" is not "Full read"');
 assert.equal(SC.parseWorth('Passing mention.'),null);
 assert.equal(SC.parseWorth(''),null);
 assert.deepEqual(SC.WORTH_LEVELS.map(w=>w.step),[4,3,2,1]);
 const f=fixture({auto:false});
 await open(f);
 const ask=f.byText('읽어야 할지 묻기');assert.equal(ask.getAttribute('data-opens'),'ai');
 f.press(ask);await settle();
 assert.equal(f.chats.length,1);assert.equal(f.chats[0].messages[0].content,SC.worthPrompt('English'));
 assert.equal(f.byText('판정하는 중…').disabled,true);
 f.chats[0].resolve('Skim\nIt uses only the benchmark table.');await settle();
 assert.deepEqual((({level,text,model})=>({level,text,model}))(f.session.data.cite['ref:1'].worth),{level:'skim',text:'It uses only the benchmark table.',model:'m1'});
 const meter=f.root().querySelector('.sc-cc-meter');
 assert.equal(meter.getAttribute('aria-hidden'),'true');
 assert.deepEqual([...meter.children].map(s=>s.getAttribute('data-on')),['true','true','true','false']);
 assert.equal(f.root().querySelector('.sc-cc-worth-level').textContent,'AI 추천: 필요한 부분만 읽기');
 assert.equal(f.root().querySelector('.sc-cc-worth .sc-cc-worth-why').textContent,'It uses only the benchmark table.');
 // An answer with no verdict says so and keeps nothing.
 f.press(f.byText('읽어야 할지 다시 묻기'));await settle();
 f.chats[1].resolve('I cannot tell.');await settle();
 assert.equal(f.root().querySelector('.sc-cc-worth .sc-ra-error').textContent,'AI의 답에서 판정을 읽지 못했습니다. 다시 해 보세요.');
 assert.equal(f.session.data.cite['ref:1'].worth.level,'skim','the earlier verdict stays');
});

test('placeCard: under the citation when there is room, above it near the bottom, always inside the free area',()=>{
 const bounds={minLeft:40,maxRight:1100,top:50,bottom:780},viewport={width:1200,height:800};
 assert.deepEqual(SC.placeCard({anchor:ANCHOR,bounds,viewport}),{left:300,width:400,top:422,maxHeight:358,side:'below'});
 assert.deepEqual(SC.placeCard({anchor:{left:300,top:700,right:318,bottom:714},bounds,viewport}),{left:300,width:400,bottom:108,maxHeight:560,side:'above'});
 assert.equal(SC.placeCard({anchor:{left:1000,top:100,right:1010,bottom:110},bounds,viewport}).left,700,'pulled in from the panel');
 assert.equal(SC.placeCard({anchor:{left:10,top:100,right:20,bottom:110},bounds,viewport}).left,40,'and from the sidebar');
 assert.deepEqual(SC.placeCard({anchor:null,bounds,viewport}),{left:370,width:400,top:74,maxHeight:560,side:'below'},'no anchor: the middle of the free area');
 const narrow=SC.placeCard({anchor:ANCHOR,bounds:{minLeft:500,maxRight:700,top:50,bottom:780},viewport});
 assert.deepEqual([narrow.left,narrow.width],[500,280],'a free area narrower than a usable card: the card keeps 280 px');
 assert.equal(SC.placeCard({anchor:ANCHOR,bounds:{},viewport}).left,300,'no bounds: the window less a margin');
});

test('reposition: a marker low on the page gets the card above it, growing upward',async()=>{
 const f=fixture({ai:false});
 await open(f,{anchor:{left:300,top:700,right:318,bottom:714}});
 const s=f.root().style;
 assert.deepEqual([s.top,s.bottom,s.maxHeight],['auto','108px','560px']);
 assert.equal(f.root().getAttribute('data-side'),'above');
});

test('pure helpers: same position, a work as one line, the panel\'s references a citation names',()=>{
 assert.equal(SC.samePosition({pageIndex:2,rects:[[1,2,3,4]]},{pageIndex:2,rects:[[1.2,2,3,4.1]]}),true);
 assert.equal(SC.samePosition({pageIndex:2,rects:[[1,2,3,4]]},{pageIndex:3,rects:[[1,2,3,4]]}),false);
 assert.equal(SC.samePosition({pageIndex:2,rects:[[1,2,3,4]]},{pageIndex:2,rects:[[1,2,3,4],[5,6,7,8]]}),false);
 assert.equal(SC.samePosition(null,{pageIndex:2,rects:[[1,2,3,4]]}),false);
 assert.equal(SC.workCitation(PS.crossrefWork(CROSSREF_WORK),'x'),'F. Tesson, A. Bernheim (2022) Systematic and quantitative view of the antiviral arsenal of prokaryotes. Nat. Commun. https://doi.org/10.1038/s41467-022-30269-9');
 assert.equal(SC.workCitation(null,' 1. As  listed. '),'1. As listed.');
 const list=[REF1,REF2,{id:'ref:i4',num:0,text:'Kim, H. Paper reading at scale. J. Reading 4, 1 (2021).',raw:'Kim, H. Paper reading at scale. J. Reading 4, 1 (2021).',page:12,citedPages:[],citeCount:0}];
 assert.deepEqual(SC.refsFor(list,[{number:2,text:'2. Smith, J. & Doe, A. Polymerase fidelity',key:'40.1',rects:[[10,1,2,3,4]]},{number:1,text:'1. Tesson, F.',key:'40.0'}]).map(r=>r.id),['ref:2','ref:1'],'by number, in the order given');
 assert.deepEqual(SC.refsFor(list,[{number:null,text:'Kim, H. Paper reading at scale. J. Reading 4, 1 (2021).'}]).map(r=>r.id),['ref:i4'],'by text when the list has no numbers');
 assert.deepEqual(SC.refsFor(list,[{text:'1. Tesson, F. et al. Systematic and quantitative view',position:{pageIndex:10,rects:[[1,2,3,4]]}}]).map(r=>r.id),['ref:1'],'a Zotero overlay reference, numbered in its text');
 const [made]=SC.refsFor(list,[{number:9,text:'9. Lee, K. Unlisted work. Nature 1, 2 (2020). https://doi.org/10.1000/xyz.12.',key:'40.8',rects:[[10,1,2,3,4]]}]);
 assert.match(made.id,/^ref:t[0-9a-z]+$/);assert.equal(made.num,9);assert.equal(made.page,11);assert.equal(made.doi,'10.1000/xyz.12');assert.equal(made.text,'Lee, K. Unlisted work. Nature 1, 2 (2020). https://doi.org/10.1000/xyz.12.');
 assert.equal(SC.refsFor(list,[{number:9,text:'9. Lee, K. Unlisted work. Nature 1, 2 (2020). https://doi.org/10.1000/xyz.12.'}])[0].id,made.id,'the same id next time, so what was saved is found');
 assert.deepEqual(SC.refsFor(null,null),[]);
});

/* ---- Zotero 10's own citation links ------------------------------------------------------------------ */
/* A view as Zotero 10's PDFView has it, reduced to what the hook reads: pointer handling, overlays and navigate.
   late: Zotero's own pointer listeners are added only by init(), as PDFView._init adds them a moment after the view
   gets its window. cloned: getClientRect, like Zotero's, spreads and slices the rect, which Firefox refuses on an
   array made in the plugin's realm; it takes only arrays in this WeakSet (those the ctx.toContent stub made). */
function fakeView({ownNavigate=false,noText=false,late=false,cloned=null}={}){
 const listeners=[],navs=[];
 const win={listeners,
  addEventListener(type,fn,capture){listeners.push({type,fn,capture:capture===true});},
  removeEventListener(type,fn,capture){const i=listeners.findIndex(l=>l.type===type&&l.fn===fn&&l.capture===(capture===true));if(i>=0)listeners.splice(i,1);},
  // Capture listeners on the window run before its bubble listeners, each set in the order they were added; one that throws is reported, the rest still run.
  errors:[],dispatch(type,event){for(const l of [...listeners.filter(l=>l.type===type&&l.capture),...listeners.filter(l=>l.type===type&&!l.capture)])try{l.fn(event);}catch(error){win.errors.push(error);}}};
 const reference={position:{pageIndex:9,rects:[[72,600,300,612]]},chars:noText?[]:[...'1. Tesson F. Systematic view.'].map(c=>({c,spaceAfter:false}))};
 const overlays=[{type:'citation',position:{pageIndex:2,rects:[[100,500,112,510]]},references:[reference]},{type:'internal-link',position:{pageIndex:2,rects:[[200,500,240,510]]},references:[]}];
 class PDFViewLike{navigate(location,options){navs.push({location,options});return Promise.resolve('went');}}
 const view=Object.assign(new PDFViewLike(),{
  _iframeWindow:win,_iframe:{getBoundingClientRect:()=>({left:50,top:30,right:950,bottom:830})},pointerDownPosition:null,action:null,
  pointerEventToPosition(e){return {pageIndex:2,rects:[[e.clientX,e.clientY,e.clientX,e.clientY]]};},
  _getSelectableOverlay(pos){const [x,y]=pos.rects[0];return overlays.find(o=>o.position.pageIndex===pos.pageIndex&&o.position.rects.some(r=>x>=r[0]&&x<=r[2]&&y>=r[1]&&y<=r[3]))||null;},
  getClientRect(rect){
   if(cloned&&!cloned.has(rect))throw new TypeError('Permission denied to access property Symbol.iterator');
   const [x1,y1]=[...rect],[x2,y2]=rect.slice(2,4);return [x1,y1,x2,y2];
  },
  _handlePointerDown(e){this.pointerDownPosition=this.pointerEventToPosition(e);this.action={triggered:false};},
  // As Zotero: a click (not a drag) that starts and ends on one citation goes to its reference.
  _handlePointerUp(e){
   if(this.pointerDownPosition&&!(this.action&&this.action.triggered)){
    const overlay=this._getSelectableOverlay(this.pointerEventToPosition(e)),down=this._getSelectableOverlay(this.pointerDownPosition);
    if(overlay&&overlay===down){if(overlay.type==='citation')this.navigate({position:overlay.references[0].position});else this.navigate({position:{pageIndex:5,rects:[[0,0,10,10]]}});}
   }
   this.action=null;this.pointerDownPosition=null;
  }});
 const original=ownNavigate?function(location,options){navs.push({location,options,own:true});return 'own';}:null;
 if(original)view.navigate=original;
 const init=()=>{win.addEventListener('pointerdown',e=>view._handlePointerDown(e),false);win.addEventListener('pointerup',e=>view._handlePointerUp(e),false);};
 if(!late)init();
 const click=(x,y,{drag=false}={})=>{const e={clientX:x,clientY:y};win.dispatch('pointerdown',e);if(drag)view.action.triggered=true;win.dispatch('pointerup',e);};
 // A click Zotero does not act on: it noted the press, and no listener of its own sees the release (late, before init).
 const release=(x,y)=>{const e={clientX:x,clientY:y};view._handlePointerDown(e);win.dispatch('pointerup',e);};
 return {view,win,navs,click,release,init,original,PDFViewLike,reference};
}

test('Zotero\'s citation link: the navigate that follows a click on a citation opens the card instead; any other navigate goes through; unhook restores',async()=>{
 const f=fixture({ai:false}),z=fakeView(),seen=[];
 const unhook=f.sc.hookZoteroCitations(f.session,z.view,payload=>seen.push(payload));
 assert.equal(typeof unhook,'function','put in: the function that takes it off');
 assert.equal(Object.prototype.hasOwnProperty.call(z.view,'navigate'),true,'shadowed on this view only');
 assert.equal(z.PDFViewLike.prototype.navigate.length,2,'the class is untouched');
 assert.equal(z.win.listeners.length,3,'Zotero\'s two and a capture pointerup');
 z.click(105,505);
 assert.deepEqual(z.navs,[],'Zotero did not scroll to the reference list');
 assert.deepEqual(seen,[],'the card comes after the click has run its course');
 await f.flush(0);
 assert.equal(seen.length,1);
 assert.deepEqual(seen[0],{overlay:{position:{pageIndex:2,rects:[[100,500,112,510]]},references:[{position:{pageIndex:9,rects:[[72,600,300,612]]},text:'1. Tesson F. Systematic view.'}]},
  clientRect:{left:100,top:500,right:112,bottom:510},anchor:{left:150,top:530,right:162,bottom:540}});
 assert.equal(z.view.pointerDownPosition,null,'Zotero cleared its own state as usual');
 // Another link, a drag over the citation, and a navigate from elsewhere to the same reference all go to Zotero.
 z.click(210,505);
 assert.equal(z.navs.length,1);assert.equal(z.navs[0].location.position.pageIndex,5);
 z.click(105,505,{drag:true});
 assert.equal(await z.view.navigate({position:z.reference.position}),'went','the original navigate, and its answer');
 assert.equal(z.navs.length,2);
 await f.flush(0);assert.equal(seen.length,1);
 // A throwing internal is a navigate that goes through, never a lost click.
 const keep=z.view._getSelectableOverlay;z.view._getSelectableOverlay=()=>{throw new Error('changed');};
 z.click(105,505);z.view._getSelectableOverlay=keep;
 assert.equal(z.navs.length,2,'Zotero\'s own handler threw too (it is the same method), so nothing moved');
 assert.ok(f.logs.some(e=>/changed/.test(e.message)));
 unhook();
 assert.equal(Object.prototype.hasOwnProperty.call(z.view,'navigate'),false);assert.equal(z.view.navigate,z.PDFViewLike.prototype.navigate);
 assert.equal(z.win.listeners.length,2,'only Zotero\'s own are left');
 assert.equal((f.session.listening||[]).length,0,'and none in the session\'s list');
 z.click(105,505);assert.equal(z.navs.length,3,'a citation goes to the reference list again');
 await f.flush(0);assert.equal(seen.length,1);
 unhook();assert.equal(z.win.listeners.length,2,'unhook twice is harmless');
});

test('the hook puts back a navigate the view had of its own, replaces an earlier hook on the same view, and goes with destroy',async()=>{
 const f=fixture({ai:false}),z=fakeView({ownNavigate:true}),seen=[];
 f.sc.hookZoteroCitations(f.session,z.view,p=>seen.push('first'));
 f.sc.hookZoteroCitations(f.session,z.view,p=>seen.push('second'));
 assert.equal(z.win.listeners.length,3,'the earlier hook came off first');
 z.click(105,505);await f.flush(0);
 assert.deepEqual(seen,['second']);
 f.sc.build(f.session);
 assert.ok(f.root());
 f.sc.destroy(f.session);
 assert.equal(z.view.navigate,z.original,'its own navigate is back');
 assert.equal(z.win.listeners.length,2);
 assert.equal(f.root(),null,'the card left the document');
 z.click(105,505);assert.equal(z.navs.at(-1).own,true);
 // A view that went away (its window closed) is let go when the next view is hooked.
 const g=fixture({ai:false}),gone=fakeView(),next=fakeView();
 g.sc.hookZoteroCitations(g.session,gone.view,()=>{});
 gone.win.closed=true;
 g.sc.hookZoteroCitations(g.session,next.view,()=>{});
 assert.equal(gone.win.listeners.length,2);assert.equal(Object.prototype.hasOwnProperty.call(gone.view,'navigate'),false);
 assert.equal(next.win.listeners.length,3);
 assert.equal(g.session.listening.length,1,'only the live view\'s one');
});

test('a view that cannot be hooked gets null and is left as it was: no internals, no callback, no session, an error on the way in, a reader going away',()=>{
 const f=fixture({ai:false});
 for(const view of [null,{},{navigate(){}},{navigate(){},_iframeWindow:{addEventListener(){},removeEventListener(){}}}])assert.equal(f.sc.hookZoteroCitations(f.session,view,()=>{}),null);
 const z=fakeView();
 assert.equal(f.sc.hookZoteroCitations(f.session,z.view,null),null,'no callback, no hook');
 assert.equal(f.sc.hookZoteroCitations(null,z.view,()=>{}),null,'no session');
 assert.equal(z.win.listeners.length,2);assert.equal(Object.prototype.hasOwnProperty.call(z.view,'navigate'),false);
 // navigate cannot be replaced: the listener put in a moment before comes off again, from the session's list too.
 const fixed=fakeView(),own=fixed.view.navigate;
 Object.defineProperty(fixed.view,'navigate',{value:own,writable:false,configurable:true});
 assert.equal(f.sc.hookZoteroCitations(f.session,fixed.view,()=>{}),null);
 assert.equal(fixed.win.listeners.length,2,'only Zotero\'s own');assert.equal(fixed.view.navigate,own);
 assert.deepEqual(f.session.listening||[],[],'nothing in the session\'s list either');
 assert.ok(f.logs.some(e=>e instanceof TypeError),'the failure is logged');
 // An overlay whose entry has no text: Zotero goes to the reference list as before.
 const blank=fakeView({noText:true}),seen=[];
 f.sc.hookZoteroCitations(f.session,blank.view,p=>seen.push(p));
 blank.click(105,505);
 assert.equal(blank.navs.length,1);assert.deepEqual(seen,[]);
 const y=fakeView();f.session.destroyed=true;
 assert.equal(f.sc.hookZoteroCitations(f.session,y.view,()=>{}),null);
 assert.equal(Object.prototype.hasOwnProperty.call(y.view,'navigate'),false,'a reader going away is left alone');
 assert.equal(y.win.listeners.length,2);
});

test('a view Zotero has not given its window yet gets null and nothing is put in; a later call hooks it once the window is there',async()=>{
 const f=fixture({ai:false}),z=fakeView(),seen=[],win=z.view._iframeWindow;
 // Zotero makes the PDFView first and sets _iframeWindow only at 'webviewerloaded'.
 z.view._iframeWindow=null;
 assert.equal(f.sc.hookZoteroCitations(f.session,z.view,p=>seen.push(p)),null,'null, so the caller tries the view again');
 assert.equal(Object.prototype.hasOwnProperty.call(z.view,'navigate'),false,'navigate untouched');
 assert.equal(win.listeners.length,2,'only Zotero\'s own');
 assert.deepEqual(f.session.listening||[],[]);
 z.view._iframeWindow=win;
 const unhook=f.sc.hookZoteroCitations(f.session,z.view,p=>seen.push(p));
 assert.equal(typeof unhook,'function');
 assert.equal(win.listeners.length,3);assert.equal(Object.prototype.hasOwnProperty.call(z.view,'navigate'),true);
 z.click(105,505);await f.flush(0);
 assert.deepEqual(z.navs,[]);assert.equal(seen.length,1,'the card opens');
 unhook();assert.equal(win.listeners.length,2);
});

test('a window that will not take the click listener is not hooked: the panel\'s on() only logs the failure, so the hook checks its note and gives null, navigate untouched',async()=>{
 const f=fixture({ai:false}),z=fakeView(),seen=[],logged=[];
 // As reader-assist.js on(): an addEventListener that throws is logged, and nothing is noted in session.listening.
 const real=f.ctx.on;
 f.ctx.on=(s,target,type,fn,capture=false)=>{try{target.addEventListener(type,fn,!!capture);}catch(error){logged.push(error);return;}(s.listening||(s.listening=[])).push({target,type,fn,capture:!!capture});};
 const add=z.win.addEventListener;
 z.win.addEventListener=function(type,fn,capture){if(type==='pointerup'&&capture===true)throw new Error('dead window');return add.call(this,type,fn,capture);};
 try{
  assert.equal(f.sc.hookZoteroCitations(f.session,z.view,p=>seen.push(p)),null,'null, so the panel tries the view again');
  assert.equal(logged.length,1);
  assert.equal(Object.prototype.hasOwnProperty.call(z.view,'navigate'),false,'navigate untouched: Zotero\'s jump still works');
  assert.equal(z.win.listeners.length,2,'only Zotero\'s own');assert.deepEqual(f.session.listening||[],[]);
  z.click(105,505);await f.flush(0);
  assert.equal(z.navs.length,1,'the click goes to the reference list as before');assert.deepEqual(seen,[]);
  // The window takes it next time: hooked.
  z.win.addEventListener=add;
  const unhook=f.sc.hookZoteroCitations(f.session,z.view,p=>seen.push(p));
  assert.equal(typeof unhook,'function');assert.equal(z.win.listeners.length,3);
  unhook();
 }finally{f.ctx.on=real;z.win.addEventListener=add;}
});

test('the click is caught whichever pointerup listener came first: a hook put in before Zotero adds its own still opens the card and stops the jump',async()=>{
 for(const order of ['hook first','Zotero first']){
  const f=fixture({ai:false}),z=fakeView({late:true}),seen=[];
  if(order==='Zotero first')z.init();
  const unhook=f.sc.hookZoteroCitations(f.session,z.view,p=>seen.push(p));
  // Hooked between 'webviewerloaded' and PDFView._init: Zotero's bubble pointerup, which calls navigate inside it, comes after ours.
  if(order==='hook first')z.init();
  assert.equal(typeof unhook,'function',order);
  z.click(105,505);
  assert.deepEqual(z.navs,[],order+': no jump to the reference list');
  await f.flush(0);
  assert.equal(seen.length,1,order+': the card opens');
  assert.deepEqual(seen[0].anchor,{left:150,top:530,right:162,bottom:540},order);
  z.click(210,505);assert.equal(z.navs.length,1,order+': another link is Zotero\'s');
  unhook();assert.equal(z.win.listeners.length,2,order);
 }
});

test('a navigate after the click has been dispatched goes to Zotero: the note is dropped by a timer, and without one ARM_MS still bounds it',async()=>{
 const f=fixture({ai:false}),z=fakeView({late:true}),seen=[];
 f.sc.hookZoteroCitations(f.session,z.view,p=>seen.push(p));
 z.release(105,505);
 assert.equal(f.timers.size,1,'a clear is set for after the event');
 await f.flush(0);
 assert.equal(await z.view.navigate({position:z.reference.position}),'went','a navigate to the same reference afterwards is Zotero\'s');
 await f.flush(0);assert.deepEqual(seen,[]);assert.equal(z.navs.length,1);
 // No window to set a timer in: the note lasts ARM_MS at most.
 const g=fixture({ai:false}),y=fakeView({late:true}),heard=[],now=Date.now;
 Object.defineProperty(g.win,'setTimeout',{value:undefined,configurable:true,writable:true});
 g.sc.hookZoteroCitations(g.session,y.view,p=>heard.push(p));
 y.release(105,505);
 try{Date.now=()=>now()+60000;assert.equal(await y.view.navigate({position:y.reference.position}),'went','long after');}finally{Date.now=now;}
 assert.deepEqual(heard,[]);
 y.release(105,505);
 await y.view.navigate({position:y.reference.position});
 assert.equal(heard.length,1,'within it the navigate is the click\'s, and the card opens at once');assert.equal(y.navs.length,1);
});

test('unhook right after a click cancels its pending clear, so no timer fires into a hook that is off',async()=>{
 const f=fixture({ai:false}),z=fakeView({late:true}),seen=[];
 const unhook=f.sc.hookZoteroCitations(f.session,z.view,p=>seen.push(p));
 z.release(105,505);
 assert.equal(f.timers.size,1);
 unhook();
 assert.equal(f.timers.size,0,'the clear went with the hook');
 assert.equal(z.win.listeners.length,0,'and so did its one listener');
 assert.equal(await z.view.navigate({position:z.reference.position}),'went');
 await f.flush();assert.deepEqual(seen,[]);
});

test('the citation\'s place comes from Zotero\'s getClientRect, given the rect as a copy made in the reader\'s window, so the card opens under it',async()=>{
 const cloned=new WeakSet(),homes=[];
 const f=fixture({ai:false,ctxExtra:{toContent:(value,win)=>{homes.push(win);if(!Array.isArray(value))return value;const copy=[...value];cloned.add(copy);return copy;}}});
 const readerWindow={Promise};f.session.reader._iframeWindow=readerWindow;
 const z=fakeView({cloned}),seen=[];
 assert.throws(()=>z.view.getClientRect([100,500,112,510],2),/Permission denied/,'the fake refuses a plain array, as Firefox does');
 f.sc.hookZoteroCitations(f.session,z.view,p=>seen.push(p));
 z.click(105,505);await f.flush(0);
 assert.equal(seen.length,1);
 assert.deepEqual(seen[0].clientRect,{left:100,top:500,right:112,bottom:510});
 assert.deepEqual(seen[0].anchor,{left:150,top:530,right:162,bottom:540},'under the citation, not at the top of the free area');
 assert.ok(homes.length>0&&homes.every(w=>w===readerWindow),'made in reader.html\'s window, where the view lives');
});

test('until ready() says yes a click on Zotero\'s citation link goes to the reference list and no card opens; a ready() that throws is a no',async()=>{
 let ok=false;const f=fixture({ai:false}),z=fakeView(),seen=[];
 f.sc.hookZoteroCitations(f.session,z.view,p=>seen.push(p),{ready:()=>ok});
 z.click(105,505);
 assert.equal(z.navs.length,1,'Zotero\'s jump');assert.deepEqual(z.navs[0].location.position,z.reference.position);
 assert.equal(await z.view.navigate({position:z.reference.position}),'went','the note went with that click');
 await f.flush(0);assert.deepEqual(seen,[],'no card');
 ok=true;z.click(105,505);
 assert.equal(z.navs.length,2,'ready: the click is the card\'s');await f.flush(0);assert.equal(seen.length,1);
 const g=fixture({ai:false}),y=fakeView(),heard=[];
 g.sc.hookZoteroCitations(g.session,y.view,p=>heard.push(p),{ready:()=>{throw new Error('list not read');}});
 y.click(105,505);
 assert.equal(y.navs.length,1,'Zotero\'s jump');await g.flush(0);assert.deepEqual(heard,[]);
 assert.ok(g.logs.some(e=>/list not read/.test(e.message)),'and the throw is logged');
});

/* ---- the 인용 카드 tab (reader-study.js) on the same store ----------------------------------------------- */
// lend: how reader-assist.js lends its instance to the tab ('instance', 'function' returning it, or 'none').
function studyTab(f,{lend='instance'}={}){
 const structured={title:'Host paper',sections:[
  {heading:'Introduction',level:1,page:0,kind:'body',paragraphs:[{sentences:[{text:HERE,page:2,rects:[[72,100,300,12]]}]}]},
  {heading:'Results',level:1,page:4,kind:'body',paragraphs:[{sentences:[{text:'Activity depends on MtsA as predicted by earlier tools [1, 2].',page:4,rects:[[72,100,300,12]]}]}]},
  {heading:'References',level:'back',page:10,kind:'back',paragraphs:[{sentences:[{text:'1. Tesson, F. et al. Systematic view. 2022.',page:10,rects:[[72,100,300,12]]}]}]}]};
 const ctx={...f.ctx,group:n=>n,slideIndicator:()=>{},tabstops:()=>{},loadFigures:async()=>{},structure:async()=>({structured}),untilCancelled:p=>p,
  isCancel:(e,tok)=>!!(tok&&tok.cancelled)||!!(e&&e.code==='cancelled'),PAGE_BASE:1,uiState:()=>({}),persistUI:()=>{},tagLabel:m=>m,menu:()=>({}),citeCard:lend==='instance'?f.sc:lend==='function'?()=>f.sc:undefined};
 if(lend==='none')delete ctx.paperTitle;
 const rs=RS.create(ctx);
 const pane=f.doc.createElement('div');f.doc.body.appendChild(pane);
 f.session.refs=[REF1,REF2];
 rs.build(f.session,'cites',pane);
 const cardOf=id=>pane.querySelector(`[data-ref="${id}"]`);
 return {rs,pane,cardOf,ctx};
}

test('the 인용 카드 tab fetches and asks through the same functions, and shows what the card fetched or asked',async()=>{
 const f=fixture({auto:false}),tab=studyTab(f);
 assert.equal(f.requests.length+f.chats.length,0,'building the tab sends nothing');
 f.press(f.byText('정보 가져오기',tab.cardOf('ref:2')));await settle();
 assert.deepEqual(f.requests.map(r=>r.url),[bibURL(REF2)]);
 assert.equal(tab.cardOf('ref:2').querySelector('.sc-st-cite-title').textContent,'Polymerase fidelity under heat stress in thermophiles');
 assert.equal(f.byText('정보 가져오기',tab.cardOf('ref:2')),undefined);
 f.press(f.byText('인용 이유',tab.cardOf('ref:1')));await settle();
 assert.equal(f.chats.length,1);
 assert.equal(f.chats[0].messages[1].content,'PAPER: Host paper\nREFERENCE: '+REF1.text+'\n\nCITING SENTENCES:\n[p. 3, Introduction] '+HERE+'\n[p. 5, Results] Activity depends on MtsA as predicted by earlier tools [1, 2].');
 assert.equal(f.byText('묻는 중…',tab.cardOf('ref:1')).disabled,true);
 f.chats[0].resolve('Because of its catalogue (p. 3).');await settle();
 assert.equal(tab.cardOf('ref:1').querySelector('.sc-st-why .sc-ra-md').textContent,'Because of its catalogue (p. 3).');
 assert.equal(f.session.data.cite['ref:1'].why.model,'m1');
 // The card over the paper finds it and asks nothing; the work it fetches shows in the tab.
 await open(f);
 assert.equal(f.chats.length,1);assert.equal(f.md().textContent,'Because of its catalogue (p. 3).');
 assert.equal(tab.cardOf('ref:1').querySelector('.sc-st-cite-title').textContent,'Systematic and quantitative view of the antiviral arsenal of prokaryotes','drawn as it landed');
 // A miss in the tab says so and keeps nothing.
 f.routes.set(bibURL(REF2),{status:200,response:{message:{items:[]}}});delete f.session.data.cite['ref:2'];tab.rs.show(f.session,'cites');
 f.press(f.byText('정보 가져오기',tab.cardOf('ref:2')));await settle();
 assert.equal(tab.cardOf('ref:2').querySelector('.sc-ra-note').textContent,'Crossref에서 이 문헌을 찾지 못했습니다.');
 assert.equal(f.session.data.cite['ref:2'],undefined);
 // ctx.citingSentences for the card: the body's sentences, pages from 1.
 assert.deepEqual(await tab.rs.citingSentences(f.session,REF2),[{text:'Activity depends on MtsA as predicted by earlier tools [1, 2].',page:5,section:'Results'}]);
 assert.deepEqual([...tab.pane.querySelectorAll('button')].filter(b=>marksOf(b).length!==1),[]);
});

test('the tab works on its own when reader-assist.js lends no instance, and its request stops with it',async()=>{
 const f=fixture({auto:false}),tab=studyTab(f,{lend:'none'});
 f.press(f.byText('인용 이유',tab.cardOf('ref:1')));await settle();
 assert.equal(f.chats.length,1);
 assert.match(f.chats[0].messages[1].content,/^PAPER: Host paper\nREFERENCE: Tesson/,'the title from the item when the context has no paperTitle');
 tab.rs.destroy(f.session);await settle();
 assert.equal(f.chats[0].signal.cancelled,true,'the tab\'s own request is stopped when the reader goes');
 assert.equal(tab.cardOf('ref:1').querySelector('.sc-ra-error'),null,'a stop is not an error');
 // No citing sentence: said, and nothing sent.
 const g=fixture({auto:false}),other=studyTab(g);
 g.session.refs=[REF1,REF2,REF3];other.rs.show(g.session,'cites');
 g.press(g.byText('인용 이유',other.cardOf('ref:3')));await settle();
 assert.equal(other.cardOf('ref:3').querySelector('.sc-ra-error').textContent,'본문에서 이 문헌을 인용한 문장을 찾지 못했습니다.');
 assert.equal(g.chats.length,0);
 // Lent as a function (it is made after the tab's module): the tab's request is the lent instance's, so the card sees it.
 const h=fixture({auto:false}),late=studyTab(h,{lend:'function'});
 h.press(h.byText('인용 이유',late.cardOf('ref:1')));await settle();
 assert.equal(h.sc.busy(h.session,'ref:1'),'why');
 await open(h);
 assert.equal(h.chats.length,1,'the card joins it and asks nothing more');
 assert.equal(h.root().querySelector('.sc-cc-why-body .sc-ra-note').textContent,'인용 이유를 묻는 중…');
 h.chats[0].resolve('From the tab.');await settle();
 assert.equal(h.md().textContent,'From the tab.');
});

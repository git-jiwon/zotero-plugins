import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import {parseHTML} from 'linkedom';
import I18N from '../src/i18n.js';
import Strings from '../src/strings.js';
import Assist from '../src/assist.js';
import RA from '../src/read-aloud.js';
import PC from '../src/paper-chat.js';
import TR from '../src/paper-translate.js';
import ReaderAssist from '../src/reader-assist.js';
import SelfCheck from '../src/selfcheck.js';
const require=createRequire(import.meta.url);
const PT=require('../src/paper-text.js');
I18N.load(Strings.en);I18N.use('en-US');

const realSetTimeout=globalThis.setTimeout.bind(globalThis),realClearTimeout=globalThis.clearTimeout.bind(globalThis),RealBlob=globalThis.Blob;
const settle=async(n=8)=>{for(let i=0;i<n;i++)await new Promise(r=>setImmediate(r));};
// Until `check` holds: reading a file takes longer on a busy computer than any one length of wait. What it waited for is asserted after it.
const until=async(check,ms=20000)=>{for(const end=Date.now()+ms;Date.now()<end&&!check();)await new Promise(r=>setTimeout(r,20));};
const inputOf=f=>f.panel().querySelector('.sc-ra-input');
// The conversation's Stop, on the line over the box: the translation tab has a Stop of its own.
const chatStop=f=>f.byText('Stop',f.panel().querySelector('.sc-ra-askbar'));
/* Typing fires input, as a reader's typing does: Send is disabled while the box is empty, so a test that only
   assigned textContent would be pressing a dead button. */
const typeText=(f,text)=>{const n=inputOf(f);n.textContent=text;n.dispatchEvent(new f.win.Event('input',{bubbles:true}));};
const sent=(text,page,y=100)=>({text,page,rects:[[72,y,300,12]]});
const para=(page,...texts)=>({sentences:texts.map((t,i)=>sent(t,page,100+i*16))});
/* A small paper in the extraction module's shape: pages from 0, rectangles [x, y, w, h]. */
const paper=()=>({title:'Thermostable polymerase evolution',abstract:'We evolved a polymerase that tolerates 95 C.',
 sections:[
  {heading:'Introduction',level:1,page:0,kind:'body',paragraphs:[para(0,'DNA polymerases drive PCR.','Thermal stability limits cycling speed.')]},
  {heading:'Methods',level:1,page:2,kind:'body',paragraphs:[para(2,'Libraries were screened by compartmentalised self-replication.','Kinetics were measured at 72 C.')]},
  {heading:'Results',level:1,page:3,kind:'body',paragraphs:[para(3,'Variant M7 retained 80 percent activity after 30 minutes at 95 C.')]},
  {heading:'References',level:'back',page:9,kind:'back',paragraphs:[para(9,'Smith 2020 A paper.')]}],
 captions:[{kind:'figure',label:'Figure 1',text:'Figure 1. Residual activity after heat challenge.',page:2}],references:[{text:'Smith J. 2020. A paper.',page:9}],footnotes:[],skipped:{headers:[],footers:[],pageNumbers:[],equations:[],tables:[],other:[]},stats:{pages:10}});
const sizes=()=>Array.from({length:10},()=>({width:612,height:792,transform:[1,0,0,-1,0,792],rotation:0}));

function memoryIO(){
 const files=new Map();
 return {files,
  exists:async p=>files.has(p)||p==='/usr/bin/say'&&false,stat:async p=>files.has(p)?{size:files.get(p).length,lastModified:1}:{size:1000,lastModified:5},
  readUTF8:async p=>files.get(p),writeUTF8:async(p,text)=>{files.set(p,text);},makeDirectory:async()=>{},remove:async p=>{files.delete(p);}};
}
/* bridge: true for a bridge.json as an old bridge wrote it (no version), {version:'1.3.0'} for one that says which it is. */
function fixture({prefs={},settings={},structured=paper(),withSpeech=true,voices=null,structCache=true,io=null,runtimeState=null,pdft=null,t4zPrefs={},bridge=false,holdTimers=false}={}){
 const {document:doc,window:win}=parseHTML('<html><head></head><body><div id="split-view"></div></body></html>');
 const define=(name,value)=>Object.defineProperty(win,name,{value,configurable:true,writable:true});
 const held=new Map();let heldID=0;
 define('setTimeout',(fn,ms)=>{if(holdTimers&&ms>=500){held.set(++heldID,fn);return -heldID;}return realSetTimeout(fn,ms);});
 define('clearTimeout',id=>{if(id<0){held.delete(-id);return;}realClearTimeout(id);});define('navigator',{platform:'MacIntel'});
 define('getComputedStyle',()=>({fontSize:'13px',color:'rgb(30,30,30)',backgroundColor:'rgb(255,255,255)',display:'block',visibility:'visible',overflowX:'visible',colorScheme:''}));
 const viewWin=parseHTML('<html><body></body></html>').window,viewDoc=viewWin.document;
 Object.defineProperty(viewWin,'innerHeight',{value:800,configurable:true});
 viewWin.Element.prototype.getBoundingClientRect=function(){return this.hasAttribute&&this.hasAttribute('data-sc-ra-hl')?{top:100,bottom:112,left:0,right:10,width:10,height:12}:{top:0,bottom:0,left:0,right:0,width:0,height:0};};
 for(let i=1;i<=10;i++){const page=viewDoc.createElement('div');page.setAttribute('class','page');page.setAttribute('data-page-number',String(i));viewDoc.body.appendChild(page);}
 const synth={voices:voices||[{voiceURI:'v-en',name:'Samantha',lang:'en-US',localService:true,default:true},{voiceURI:'v-ko',name:'Yuna',lang:'ko-KR',localService:true}],queue:[],log:[],cur:null,
  getVoices(){return this.voices;},speak(u){this.queue.push(u);this.log.push(['speak',u.text]);},cancel(){this.queue.length=0;this.log.push(['cancel']);},pause(){this.log.push(['pause']);},resume(){this.log.push(['resume']);},
  begin(){const u=this.queue.shift();this.cur=u;u&&u.onstart&&u.onstart();return u;},finish(){const u=this.cur;this.cur=null;u&&u.onend&&u.onend();},step(){this.begin();this.finish();}};
 class Utt{constructor(text){this.text=text;}}
 const navs=[];
 const core={_state:{primaryViewStats:{pageIndex:2,pagesCount:10}},_primaryView:{_iframeWindow:{document:viewDoc}}};
 // linkedom's window is the one global: what a fixture before this one stood in for is put back.
 define('Blob',RealBlob);
 if(bridge){define('Blob',class{constructor(parts,opts){this.parts=parts;this.type=opts&&opts.type;}});define('URL',{createObjectURL:()=>'blob:x',revokeObjectURL(){}});
  define('Audio',class{constructor(url){this.src=url;this.playbackRate=1;}addEventListener(){}removeAttribute(){}load(){}pause(){}play(){return Promise.resolve();}});}
 const frame={document:doc,closed:false,setTimeout:win.setTimeout,navigator:win.navigator};if(withSpeech){frame.speechSynthesis=synth;frame.SpeechSynthesisUtterance=Utt;}
 const reader={type:'pdf',itemID:11,tabID:'t1',_window:win,_iframeWindow:frame,_internalReader:core,navigate:async loc=>{navs.push(loc);}};
 if(doc.defaultView!==win)Object.defineProperty(doc,'defaultView',{configurable:true,get:()=>win});
 const fileIO=io||memoryIO();
 if(bridge)fileIO.files.set('/home/Library/Application Support/StyleCustomBridge/bridge.json',JSON.stringify({port:47823,token:'k'.repeat(40),...(bridge.version?{version:bridge.version}:{})}));
 const folder='/data/style-custom-reader/';
 if(structCache)fileIO.files.set(folder+'1-ATT.struct.json',JSON.stringify({v:2,extractor:String(globalThis.StyleCustomPaperText&&globalThis.StyleCustomPaperText.VERSION||'1')+'.2',sig:'1000:5',structured,sizes:sizes(),fallback:false}));
 const attachment={id:11,key:'ATT',libraryID:1,parentID:10,getFilePathAsync:async()=> '/lib/ATT.pdf'};
 const parent={id:10,key:'ITEM',libraryID:1,isRegularItem:()=>true,getField:k=>({title:'Thermostable polymerase evolution',abstractNote:'We evolved a polymerase that tolerates 95 C.'}[k]||''),getTags:()=>[{tag:'#topic/PCR'},{tag:'/reading'}]};
 const requests=[],aiReplies=[];
 const http={async request(method,url,options){
  requests.push({method,url,options,body:options&&options.body?JSON.parse(options.body):null});
  if(url.endsWith('reader-assist.css'))return {response:fs.readFileSync(new URL('../content/reader-assist.css',import.meta.url),'utf8'),status:200};
  if(/\/v1\/models$/.test(url)&&method==='GET')return {status:200,response:{object:'list',data:http.models||[]}};
  if(/\/v1\/audio\/voices$/.test(url))return {status:200,response:{available:true,models:[{id:'supertonic',label:'Supertonic 3',langs:['en','ko'],default:'F3',voices:[{id:'F3',style:'clear narrator'},{id:'M5',style:'warm narrator'}]}],bake:{out:'/Users/t/Dropbox/논문 음성',busy:false}}};
  if(/\/v1\/audio\/book$/.test(url)&&method==='POST'){
   if(http.bakeRefuse)return {status:http.bakeRefuse,response:{error:{message:http.bakeMessage||'Paper too long to bake in one file',...(http.bakeType?{type:http.bakeType}:{})}}};
   return {status:202,response:{id:'bake1',state:'speaking',title:requests.at(-1).body.title,done:0,total:9,seconds:0,file:null,error:null}};
  }
  if(/\/v1\/audio\/book\/\w+$/.test(url))return {status:200,response:{id:'bake1',state:'speaking',done:3,total:9,seconds:62.5,file:null,error:null,...(http.bakeStates||[]).shift()}};
  if(/\/v1\/audio\/book(\?|$)/.test(url)&&method==='GET')return {status:200,response:{jobs:http.bakeJobs||[],out:'/Users/t/Dropbox/논문 음성',busy:false,have:http.bakeHave||null}};
  if(/deepl\.com/.test(url)){const r=http.deepl?http.deepl(requests.at(-1)):null;if(r)return r;if(method==='GET')return {status:200,response:{character_count:100,character_limit:500000}};return {status:200,response:{translations:requests.at(-1).body.text.map(x=>({text:'KO:'+x}))}};}
  const next=aiReplies.shift();
  if(typeof next==='function')return next(options);
  const content=next||'AI answer (Methods, p. 3).';
  return {status:200,response:{choices:[{message:{content}}]},responseText:JSON.stringify({choices:[{message:{content}}]}),getResponseHeader:()=> 'application/json'};
 }};
 const allPrefs={aiEndpoint:'https://example.org/v1/chat/completions',aiModel:'m1',aiKey:'secret-key',deeplApiKey:'',translateTarget:'KO',translateFormality:'default',...prefs};
 const allSettings={aiLanguage:'English',aiSummaryOnOpen:false,readAloudSpeed:100,readAloudVoice:'',readAloudVoiceKo:'',readAloudHeadings:false,readAloudCredit:true,...settings};
 const remarks=new Map(),memoCalls=[],notes=[],readings=[];
 const copied=[];
 const Z={Items:{get:id=>id===11?attachment:id===10?parent:null},HTTP:http,PDFTranslate:pdft?{api:pdft}:undefined,Prefs:{get:(k)=>k.startsWith('extensions.zotero.ZoteroPDFTranslate.')?t4zPrefs[k.slice(37)]:undefined},Utilities:{Internal:{copyTextToClipboard:t=>copied.push(t)}},DataDirectory:{dir:'/data'},logError:e=>{(Z.errors||(Z.errors=[])).push(e);},Reader:{_readers:[reader]},getMainWindow:()=>win,PDFWorker:{async getFullText(){return {text:'Abstract\n\nPlain text. Second sentence.'};}},isMac:true};
 const runtime={cache:runtimeState||{},dirty:false,rootURI:'file:///plugin/',io:fileIO,paths:{join:(...p)=>p.join('/'),homeDir:bridge?'/home':undefined},i18n:{isKorean:()=>false},t:I18N.t,
  pref:(k,d)=>allPrefs[k]??d,getSetting:k=>allSettings[k],setSetting:async(k,v)=>{allSettings[k]=v;allPrefs[k]=v;},scheduleFlush(){},
  entry:item=>({remark:remarks.get(item.id)||''}),addReading:async(item,seconds,location,shown)=>{readings.push({item:item.id,seconds,location,shown});},
  libraryService:{async setRemark(id,text,{base}){memoCalls.push({id,text,base});if(runtime.staleMemo)return {stale:true};remarks.set(id,text);return {};},async createNoteHTML(id,html){notes.push({id,html});return '1';},
   // As library.js does it: the words first, then the picture and the highlight's quote where there are any.
   async createPictureNote(id,write,{blob=null,width=0,height=0,annotation=null}={}){const quote=annotation?'<p><span class="highlight">'+annotation.key+'</span></p>':'';notes.push({id,html:write({image:blob?'<img data-attachment-key="PICTURE1" width="'+width+'" height="'+height+'"/>':'',quote}),blob});return {id:'1',picture:!!blob};}}};
 runtime.assist=Assist.create({Zotero:Z,runtime});
 const service=ReaderAssist.create({Zotero:Z,runtime});
 runtime.readerAssist=service;
 const container=doc.createElement('span');doc.body.appendChild(container);
 const toolbar=service.mountToolbar({reader,doc,container});
 const press=(node)=>{node.dispatchEvent(new win.Event('click',{bubbles:true}));};
 const byText=(text,root=doc)=>[...root.querySelectorAll('button')].find(b=>b.textContent.trim()===text||b.getAttribute('aria-label')===text||b.title===text);
 const panel=()=>doc.querySelector('[data-sc-ra]');
 const sync=async()=>{service.sync(win,[reader],'t1');await settle();};
 const sessionOf=()=>service.sessions()[0];
 const fire=async()=>{const fns=[...held.values()];held.clear();for(const fn of fns)await fn();await settle();};
 return {copied,core,win,doc,viewDoc,reader,synth,navs,fileIO,Z,runtime,service,toolbar,container,press,byText,panel,sync,requests,aiReplies,http,remarks,memoCalls,notes,readings,allSettings,allPrefs,sessionOf,folder,fire,held,
  open:async()=>{await sync();press(container.querySelector('button[data-safe="view"]'));await settle();},
  stop(){service.stop();}};
}

test('the toolbar gets panel, listen, navigator, region and translation buttons; opening moves the reader over and closing puts it back',async()=>{
 const f=fixture();await f.sync();
 const buttons=[...f.container.querySelectorAll('button')];
 // The sixth is 페이지 높이에 맞춤: this toolbar has no 페이지 너비에 맞춤 of Zotero's to stand beside, so it comes last.
 assert.equal(buttons.length,6);
 assert.equal(buttons[5].getAttribute('aria-label'),'Fit page height');assert.equal(buttons[5].getAttribute('data-safe'),'view');
 assert.equal(buttons[3].getAttribute('data-opens'),'ai','the region button ends in an AI request and says so');
 assert.equal(buttons[4].getAttribute('aria-label'),'Translation');assert.equal(buttons[4].getAttribute('data-opens'),'ai','the translation column asks a translator and says so');
 assert.equal(buttons[4].getAttribute('aria-pressed'),'false');
 assert.equal(buttons[3].getAttribute('aria-label'),'Explain region');assert.match(buttons[3].title,/\(⌥⇧E\)$/);
 assert.equal(buttons[0].getAttribute('data-safe'),'view');
 assert.equal(buttons[1].getAttribute('data-opens'),'audio','the ▶ button says it plays audio');
 assert.equal(buttons[2].getAttribute('data-safe'),'view','the navigator rail button is view-only');
 assert.equal(f.panel().hidden,true);assert.equal(f.doc.querySelector('#split-view').style.getPropertyValue('inset-inline-end'),'');
 f.press(buttons[0]);await settle();
 assert.equal(f.panel().hidden,false);assert.equal(f.doc.querySelector('#split-view').style.getPropertyValue('inset-inline-end'),'420px');
 assert.equal(buttons[0].getAttribute('aria-pressed'),'true');
 f.press(f.byText('Close panel'));await settle();
 assert.equal(f.panel().hidden,true);assert.equal(f.doc.querySelector('#split-view').style.getPropertyValue('inset-inline-end'),'');
 f.press(buttons[2]);await settle(20);
 assert.equal(f.doc.querySelector('.sc-fig').hidden,false,'toolbar navigator button opens left rail directly');
 assert.equal(buttons[2].getAttribute('aria-pressed'),'true');
 f.press(buttons[2]);await settle(20);
 assert.equal(f.doc.querySelector('.sc-fig').hidden,true);
 f.toolbar.remove();assert.equal(f.container.querySelectorAll('button').length,0);
 f.stop();assert.equal(f.panel(),null);
});

test('페이지 높이에 맞춤 stands beside Zotero\'s 페이지 너비에 맞춤 and fits the whole page in the height of the view; pressed again it fits the width again',async()=>{
 const f=fixture();await f.sync();
 const bar=parseHTML('<html><body><div class="toolbar"><div class="start"><button id="zoomOut"></button><button id="zoomIn"></button><button id="zoomAuto"></button><button id="readingMode"></button></div><div class="end"><span></span></div></div></body></html>').document;
 const span=bar.querySelector('.end span');
 const pdfViewer={currentScaleValue:'page-width'},calls=[];
 const view={_iframeWindow:{PDFViewerApplication:{pdfViewer}}};
 const core={_primaryView:view,_lastView:view,
  zoomPageHeight(){calls.push('height');pdfViewer.currentScaleValue='page-fit';},
  zoomPageWidth(){calls.push('width');pdfViewer.currentScaleValue='page-width';}};
 const other={type:'pdf',itemID:31,tabID:'t3',_window:f.win,_iframeWindow:{document:bar},_internalReader:core};
 const handle=f.service.mountToolbar({reader:other,doc:bar,container:span});
 const fit=bar.querySelector('.sc-ra-fit');
 assert.ok(fit,'the button is made');
 assert.equal(bar.getElementById('zoomAuto').nextElementSibling,fit,'right after Zotero\'s 페이지 너비에 맞춤');
 assert.equal(fit.getAttribute('aria-label'),'Fit page height');assert.equal(fit.getAttribute('aria-pressed'),'false');
 assert.equal(fit.getAttribute('data-safe'),'view','it only changes the view');
 assert.ok(fit.querySelector('svg path'),'with a sign of its own');
 const click=()=>fit.dispatchEvent(new bar.defaultView.Event('click'));
 click();
 assert.deepEqual(calls,['height']);assert.equal(pdfViewer.currentScaleValue,'page-fit');
 assert.equal(fit.getAttribute('aria-pressed'),'true');assert.equal(fit.getAttribute('aria-label'),'Fit page width','pressed again it fits the width');
 click();
 assert.deepEqual(calls,['height','width']);assert.equal(pdfViewer.currentScaleValue,'page-width');
 assert.equal(fit.getAttribute('aria-pressed'),'false');
 // A zoom changed elsewhere (Zotero's View menu) shows on the button when pdf.js says so; here, when the pointer comes.
 pdfViewer.currentScaleValue='page-fit';fit.dispatchEvent(new bar.defaultView.Event('pointerenter'));
 assert.equal(fit.getAttribute('aria-pressed'),'true');
 handle.remove();
 assert.equal(bar.querySelector('.sc-ra-fit'),null,'taken away with the other buttons');
 // An EPUB has no page to fit.
 const epub={...other,type:'epub',itemID:32};
 const bar2=parseHTML('<html><body><div class="start"><button id="zoomAuto"></button></div><span></span></body></html>').document;
 f.service.mountToolbar({reader:epub,doc:bar2,container:bar2.querySelector('span')});
 assert.equal(bar2.querySelector('.sc-ra-fit'),null);
 f.stop();
});

test('the open state is remembered for the next reader, and the panel waits for a press by default',async()=>{
 const state={};
 const a=fixture({runtimeState:state});await a.open();assert.equal(state.readerAssist.open,true);a.stop();
 const b=fixture({runtimeState:state});await b.sync();await settle();assert.equal(b.panel().hidden,false,'it comes back open');b.stop();
 const c=fixture();await c.sync();await settle();assert.equal(c.panel().hidden,true,'closed until opened');c.stop();
});

const ALL_TABS=['ask','marks','explain','comments','cites','note','quiz','listen'];
test('every button in the panel says what it does, and nothing that plays, calls or writes is a view button',async()=>{
 const f=fixture();await f.open();
 assert.deepEqual([...f.panel().querySelectorAll('.sc-ra-tabs [data-tab]')].map(b=>b.getAttribute('data-tab')),ALL_TABS,'the eight tabs, in this order');
 for(const id of ALL_TABS){f.press(f.panel().querySelector(`[data-tab="${id}"]`));await settle();}
 assert.deepEqual(ReaderAssist.unmarkedButtons(f.panel()).map(b=>b.textContent||b.getAttribute('aria-label')),[]);
 const marks=Object.fromEntries([...f.panel().querySelectorAll('button')].map(b=>[(b.textContent.trim()||b.getAttribute('aria-label')||b.title),b.getAttribute('data-safe')?'safe':b.getAttribute('data-opens')?'opens:'+b.getAttribute('data-opens'):'writes:'+b.getAttribute('data-writes')]));
 assert.equal(marks['Make summary'],'opens:ai');assert.equal(marks['Send'],'opens:ai');
 // A row of the AI tab opens on its name, and the first opening makes it; the conversation only shows.
 assert.equal(marks['3-line summary'],'opens:ai');assert.equal(marks['Keyword glossary'],'opens:ai');assert.equal(marks['Chat'],'safe');
 assert.equal(marks['Add to memo'],'writes:memo');assert.equal(marks['Save as a child note'],'writes:note');assert.equal(marks['Clear conversation'],'writes:cache');
 assert.equal(marks['Read body only'],'opens:audio');assert.equal(marks['Next sentence'],'opens:audio');
 // A tab on the rail only shows a pane, and the 노트 tab is named for what it shows: these are held to showing
 // their pane and nothing else (the next test presses every one and counts what went out).
 const shows=b=>b.getAttribute('role')==='tab';
 for(const b of f.panel().querySelectorAll('[data-safe="view"]'))if(!shows(b))assert.doesNotMatch(b.textContent+b.title,/Make summary|Send|Translate|Read aloud|memo|note/i,'a view button must not be one of the others');
 assert.deepEqual([...f.panel().querySelectorAll('[data-safe="view"]')].filter(shows).map(b=>b.getAttribute('data-tab')),ALL_TABS,'the rail holds the eight, once each');
 assert.ok(f.panel().querySelector('.sc-ra-rail .sc-ra-tabs'),'the tabs are on the rail');
 f.stop();
});

test('opening the panel, switching tabs and syncing for a while sends nothing and speaks nothing',async()=>{
 const f=fixture();await f.open();
 for(const id of ['marks','explain','comments','cites','note','quiz','listen','ask']){f.press(f.panel().querySelector(`[data-tab="${id}"]`));await settle();}
 // Folding to the rail and opening again only changes what is shown.
 const fold=f.panel().querySelector('.sc-ra-rail-fold');f.press(fold);await settle();f.press(fold);await settle();
 for(let i=0;i<5;i++)await f.sync();
 assert.deepEqual(f.requests.filter(r=>!r.url.endsWith('.css')),[],'no AI, no translator');
 assert.deepEqual(f.synth.log,[]);
 f.stop();
});

test('with the summary-on-open setting off, nothing is sent; with it on, one request per paper, however many times it syncs or reopens',async()=>{
 const off=fixture();await off.sync();await settle(20);assert.equal(off.requests.filter(r=>r.body).length,0);off.stop();
 const io=memoryIO();
 const on=fixture({settings:{aiSummaryOnOpen:true},io});on.aiReplies.push('## Summary\nA short summary (Results, p. 4).');
 await on.sync();await settle(20);await on.sync();await settle(20);
 assert.equal(on.requests.filter(r=>r.body).length,1);
 assert.match(on.panel().textContent,/A short summary/);
 on.stop();await settle();
 const again=fixture({settings:{aiSummaryOnOpen:true},io});await again.sync();await settle(40);
 assert.equal(again.requests.filter(r=>r.body).length,0,'the cached summary is shown, not asked for again');
 assert.match(again.panel().textContent,/A short summary/);again.stop();
});

test('the summary button sends the prepared text, shows the result with page links, and the card is cached per model and language',async()=>{
 const f=fixture();await f.open();
 assert.ok(f.byText('Make summary'),'a button, not a request');
 f.aiReplies.push('## Summary\nIt works.\n## Key findings\n- 80% activity (Results, p. 4)');
 f.press(f.byText('Make summary'));await settle(20);
 const call=f.requests.find(r=>r.body);
 assert.equal(call.url,'https://example.org/v1/chat/completions');assert.equal(call.options.headers.Authorization,'Bearer secret-key');
 assert.match(call.body.messages[0].content,/five sections|## Key findings/);assert.match(call.body.messages[0].content,/Write in English/);
 assert.match(call.body.messages[1].content,/\[Methods, p\. 3\] Libraries were screened/,'section markers use 1-based page numbers');
 assert.doesNotMatch(JSON.stringify(call.body),/secret-key/,'the key is a header, never in the body');
 const cite=f.panel().querySelector('.sc-ra-summary .sc-ra-cite');assert.ok(cite);assert.equal(cite.getAttribute('data-page'),'4');
 f.press(cite);await settle();assert.equal(f.navs.at(-1).pageIndex,3,'the link goes to page index 3 = page 4');
 f.runtime.cache.readerAssist.open=true;
 f.press(f.byText('Regenerate'));await settle(20);assert.equal(f.requests.filter(r=>r.body).length,2,'regenerate asks again');
 await new Promise(r=>setTimeout(r,900));
 const saved=JSON.parse(f.fileIO.files.get(f.folder+'1-ATT.state.json'));
 assert.equal(Object.keys(saved.summary).length,1);assert.match(Object.keys(saved.summary)[0],/^m1\|English\|[\w]+\|[\w]+$/,'model, language, server and prompt revision');
 f.stop();
});

test('a summary failure is a sentence, not a stack; the button comes back',async()=>{
 const f=fixture();await f.open();
 f.aiReplies.push(()=>({status:401,response:{}}));
 f.press(f.byText('Make summary'));await settle(20);
 assert.match(f.panel().querySelector('.sc-ra-summary .sc-ra-error').textContent,/401|AI/);
 assert.equal(f.byText('Make summary').hidden,false);
 f.stop();
});

test('without an AI server the card says how to set one up and presses nothing',async()=>{
 const f=fixture({prefs:{aiEndpoint:'',aiModel:''}});await f.open();
 // A Mac installs the bridge from the settings too, so the card names that button, then install.sh.
 assert.ok(f.panel().textContent.includes('Enter an AI server address and model in the settings first. To use the Claude or ChatGPT account on this computer, press ‘Install or update the AI bridge’ under Zotero Settings → Zotelier → Translate·AI. To install it yourself: bridge/install.sh'),f.panel().textContent);
 f.press(f.byText('Make summary'));await settle(20);
 assert.equal(f.requests.filter(r=>r.body).length,0);f.stop();
 // Where the settings install nothing (Linux), the installer is run in the plugin folder.
 const g=fixture({prefs:{aiEndpoint:'',aiModel:''}});g.Z.isMac=false;await g.open();
 assert.match(g.panel().textContent,/Enter an AI server address and model in the settings first\. To use the Claude or ChatGPT account on this computer, install the AI bridge\. In the plugin folder, run: bridge\/install\.sh/);
 g.stop();
});

test('"메모에 넣기" appends the summary to the memo through the memo write path with its base, and says so when the memo changed meanwhile',async()=>{
 const f=fixture();await f.open();f.aiReplies.push('## Summary\nBody.');
 f.press(f.byText('Make summary'));await settle(20);
 f.remarks.set(10,'my earlier memo');
 f.press(f.panel().querySelector('.sc-ra-summary [data-writes="memo"]'));await settle(10);
 assert.equal(f.memoCalls.length,1);assert.equal(f.memoCalls[0].id,10);assert.equal(f.memoCalls[0].base,'my earlier memo');
 assert.match(f.memoCalls[0].text,/^my earlier memo\n\n--- AI summary · \d{4}-\d\d-\d\d ---\n## Summary\nBody\.\n$/);
 f.runtime.staleMemo=true;f.press(f.panel().querySelector('.sc-ra-summary [data-writes="memo"]'));await settle(10);
 assert.match(f.panel().querySelector('.sc-ra-status').textContent,/memo changed/);
 f.stop();
});

test('a question goes out with the excerpts, the page on screen and the summary; the streamed answer fills in and its page links work',async()=>{
 const f=fixture();await f.open();
 const input=inputOf(f);
 typeText(f,'How were libraries screened?');
 f.aiReplies.push(options=>{
  const listeners={};const xhr={readyState:3,responseText:'',getResponseHeader:()=> 'text/event-stream',addEventListener:(n,fn)=>(listeners[n]||=[]).push(fn)};
  options.requestObserver(xhr);
  xhr.responseText='data: {"choices":[{"delta":{"content":"By self-replication "}}]}\n\n';for(const fn of listeners.progress)fn();
  xhr.responseText+='data: {"choices":[{"delta":{"content":"(Methods, p. 3)."}}]}\n\ndata: [DONE]\n\n';for(const fn of listeners.progress)fn();
  return {status:200,responseText:xhr.responseText,getResponseHeader:()=> 'text/event-stream'};
 });
 f.press(f.byText('Send'));await settle(25);
 const call=f.requests.find(r=>r.body);
 assert.equal(call.body.stream,true);
 assert.match(call.body.messages[0].content,/Answer only from the excerpts/);
 assert.match(call.body.messages[0].content,/\(Methods, p\. 3\) Libraries were screened/);
 assert.match(call.body.messages[0].content,/looking at page 3 \(Methods\)/,'the section on screen is named');
 assert.equal(call.body.messages.at(-1).content,'How were libraries screened?');
 assert.equal(input.textContent,'');
 const answer=f.panel().querySelector('.sc-ra-msg-assistant');
 assert.match(answer.textContent,/By self-replication \(Methods, p\. 3\)\./);
 const cite=answer.querySelector('.sc-ra-cite');assert.equal(cite.getAttribute('data-page'),'3');
 f.press(cite);await settle();assert.equal(f.navs.at(-1).pageIndex,2);
 f.stop();
});

test('the whole conversation is kept (the AI sees only the last turns), saved per paper, restored in a new session, and can be cleared',async()=>{
 const io=memoryIO();
 const f=fixture({io});await f.open();
 for(let i=0;i<12;i++){f.aiReplies.push('Answer '+i);typeText(f,'Question '+i);f.press(f.byText('Send'));await settle(15);}
 const bubbles=f.panel().querySelectorAll('.sc-ra-msg');assert.equal(bubbles.length,24,'nothing asked earlier is deleted');
 assert.match(bubbles[0].textContent,/Question 0/);
 const last=f.requests.filter(r=>r.body).at(-1).body.messages;
 assert.equal(last.length,1+12+1,'system, six earlier turns, the new question');
 await new Promise(r=>setTimeout(r,900));
 f.stop();
 const g=fixture({io});await g.open();await settle(10);
 assert.equal(g.panel().querySelectorAll('.sc-ra-msg').length,24);
 g.press(g.byText('Clear conversation'));await settle();
 assert.equal(g.panel().querySelectorAll('.sc-ra-msg').length,0);g.stop();
});

test('a failed question puts the text back and leaves no half message',async()=>{
 const f=fixture();await f.open();
 f.aiReplies.push(()=>({status:500,response:{}}));
 typeText(f,'Will this fail?');f.press(f.byText('Send'));await settle(20);
 assert.equal(f.panel().querySelectorAll('.sc-ra-msg').length,0);
 assert.equal(f.panel().querySelector('.sc-ra-input').textContent,'Will this fail?');
 assert.match(f.panel().querySelector('.sc-ra-askbar .sc-ra-note').textContent,/500|AI/);
 f.stop();
});

test('Enter sends, Shift+Enter does not, and the Enter that confirms a Korean composition does not',async()=>{
 const f=fixture();await f.open();
 const input=f.panel().querySelector('.sc-ra-input');
 const key=(props)=>{const e=new f.win.Event('keydown',{bubbles:true,cancelable:true});Object.assign(e,props);input.dispatchEvent(e);return e;};
 input.textContent='한글 입력 중';key({key:'Enter',isComposing:true,keyCode:229});await settle(10);assert.equal(f.requests.filter(r=>r.body).length,0);
 key({key:'Enter',shiftKey:true});await settle(10);assert.equal(f.requests.filter(r=>r.body).length,0);
 key({key:'Enter'});await settle(20);assert.equal(f.requests.filter(r=>r.body).length,1);
 f.stop();
});

test('a Korean composition that commits after the send does not leave its last word behind',async()=>{
 /* Gecko can deliver the Enter that confirms a composition with isComposing false and fire compositionend only
    afterwards. The send clears the box and the input method then writes the pending word straight back into it. */
 const f=fixture();await f.open();
 const input=f.panel().querySelector('.sc-ra-input');
 const fire=(type,props)=>{const e=new f.win.Event(type,{bubbles:true,cancelable:true});Object.assign(e,props||{});input.dispatchEvent(e);return e;};
 fire('compositionstart');
 input.textContent='이 논문의 핵심은 무엇인가';
 fire('keydown',{key:'Enter'});
 await settle(5);
 assert.equal(f.requests.filter(r=>r.body).length,1,'the whole question is sent');
 input.textContent='무엇인가';          // what the input method puts back
 fire('compositionend',{data:'무엇인가'});
 await settle(20);
 assert.equal(input.textContent,'','the question box is empty afterwards');
 f.stop();
});

test('a word the user starts typing after sending is kept, not swallowed',async()=>{
 const f=fixture();await f.open();
 const input=f.panel().querySelector('.sc-ra-input');
 const fire=(type,props)=>{const e=new f.win.Event(type,{bubbles:true,cancelable:true});Object.assign(e,props||{});input.dispatchEvent(e);return e;};
 fire('compositionstart');
 input.textContent='첫 질문';
 fire('keydown',{key:'Enter'});
 await settle(5);
 fire('compositionend',{data:'질문'});   // the pending word is swallowed
 await settle(5);
 assert.equal(input.textContent,'');
 fire('compositionstart');               // now the user types the next question
 input.textContent='다음';
 fire('compositionend',{data:'다음'});
 await settle(10);
 assert.equal(input.textContent,'다음','the next question survives');
 f.stop();
});

test('losing focus mid-word does not arm a clear that eats the next question',async()=>{
 const f=fixture();await f.open();
 const input=f.panel().querySelector('.sc-ra-input');
 const fire=(type,props)=>{const e=new f.win.Event(type,{bubbles:true,cancelable:true});Object.assign(e,props||{});input.dispatchEvent(e);return e;};
 fire('compositionstart');input.textContent='쓰다 말';fire('blur');
 typeText(f,'제대로 된 질문');
 f.press(f.byText('Send'));await settle(20);
 fire('compositionend',{data:'질문'});
 await settle(10);
 assert.equal(input.textContent,'','nothing is put back, and nothing stale clears later');
 f.stop();
});

test('the five quick prompts exist; the one about my research sends the memo and tags, the others do not',async()=>{
 const f=fixture();await f.open();
 const chips=[...f.panel().querySelectorAll('.sc-ra-chip')].map(b=>b.textContent.trim());
 assert.deepEqual(chips,['Central claim','Methods summary','Limitations','Explain the current figure','Related to my research?'],'the 3-line summary and the glossary have their own cards above');
 f.remarks.set(10,'I engineer thermostable enzymes.');
 f.press(f.byText('Central claim'));await settle(20);
 assert.doesNotMatch(f.requests.find(r=>r.body).body.messages[0].content,/OWN NOTES/);
 f.press(f.byText('Related to my research?'));await settle(20);
 const mine=f.requests.filter(r=>r.body).at(-1).body.messages[0].content;
 assert.match(mine,/OWN NOTES[\s\S]*#topic\/PCR[\s\S]*thermostable enzymes/);
 f.press(f.byText('Explain the current figure'));await settle(20);
 assert.match(f.requests.filter(r=>r.body).at(-1).body.messages[0].content,/Figure 1\. Residual activity/,'the caption on the page on screen is sent');
 f.stop();
});

test('listening: the toolbar ▶ speaks from the page on screen without opening the panel, follows along on the page and in the list, and credits the listening',async()=>{
 const f=fixture();await f.sync();
 f.press(f.container.querySelectorAll('button')[1]);await settle(20);
 assert.equal(f.panel().hidden,true,'listening does not need the panel: the toolbar ▶ is play/pause');
 assert.deepEqual(f.synth.log.filter(l=>l[0]==='speak').map(l=>l[1]),['Libraries were screened by compartmentalised self-replication.'],'from the page on screen (page 3), body only');
 f.synth.begin();await settle();
 assert.match(f.panel().querySelector('.sc-ra-progress').textContent,/^Sentence \d+\/\d+ · under a minute left · Methods$/,'where, how long is left, and the section last (the part a narrow panel may cut)');
 const marks=f.viewDoc.querySelectorAll('[data-sc-ra-hl]');assert.equal(marks.length,1);
 assert.match(marks[0].parentNode.getAttribute('data-page-number'),/^3$/);
 {
  // The band covers the sentence's 72-of-612 start, with the hair of padding mergeBands() adds around the glyphs.
  const style=marks[0].getAttribute('style'),at=name=>Number((new RegExp(name+':([\\d.]+)%').exec(style)||[])[1]);
  const want=72/612*100;
  assert.ok(at('left')<=want&&at('left')>want-0.5,`the band starts just before 72/612 of the page, not at ${at('left')}%`);
  assert.match(style,/mix-blend-mode:multiply/,'the mark multiplies onto the paper, so the glyphs keep their ink');
 }
 assert.equal(f.navs.length,0,'already on that page and in view: no scrolling');
 assert.equal(f.panel().querySelector('.sc-ra-sentence[aria-current="true"]').textContent,'Libraries were screened by compartmentalised self-replication.');
 f.sessionOf().lastActivity=0;f.synth.finish();f.synth.begin();await settle();
 assert.equal(f.readings.length,1);assert.deepEqual(f.readings[0].location,{attachmentID:11,pageIndex:2,totalPages:10});assert.equal(f.readings[0].item,10);
 f.sessionOf().lastActivity=Date.now();f.synth.finish();await settle();
 assert.equal(f.readings.length,1,'someone touching the reader is already counted by the reading clock');
 f.stop();assert.equal(f.viewDoc.querySelectorAll('[data-sc-ra-hl]').length,0,'the overlay goes with the panel');
});

test('a sentence off screen is scrolled into view directly, not through reader.navigate (no Back entry, no blink); the highlight is an overlay, never an annotation',async()=>{
 const f=fixture();await f.sync();
 const scrolled=[];f.viewDoc.defaultView.Element.prototype.scrollIntoView=function(o){scrolled.push([this.parentNode.getAttribute('data-page-number'),o&&o.block]);};
 const rect=f.viewDoc.defaultView.Element.prototype.getBoundingClientRect;
 f.viewDoc.defaultView.Element.prototype.getBoundingClientRect=function(){return this.parentNode&&this.parentNode.getAttribute&&this.parentNode.getAttribute('data-page-number')==='4'?{top:2000,bottom:2012,left:0,right:10,width:10,height:12}:rect.call(this);};
 f.press(f.container.querySelectorAll('button')[1]);await settle(20);
 f.synth.begin();f.synth.finish();f.synth.begin();f.synth.finish();f.synth.begin();await settle();     // Methods x2, then Results (page 4)
 assert.deepEqual(scrolled,[['4','nearest']]);
 assert.equal(f.navs.length,0,'navigate is kept for explicit jumps');
 assert.equal(f.Z.annotationWrites,undefined);
 f.stop();
});

test('the player bar: play/pause, skip sentence, skip section, rate, voice and the three range choices',async()=>{
 const f=fixture();await f.open();
 f.press(f.byText('Read body only'));await settle(20);f.synth.begin();await settle();
 f.press(f.byText('Next sentence'));await settle();
 assert.equal(f.synth.log.filter(l=>l[0]==='speak').at(-1)[1],'Kinetics were measured at 72 degrees Celsius.');
 f.press(f.byText('Next section'));await settle();
 assert.equal(f.synth.log.filter(l=>l[0]==='speak').at(-1)[1],'Variant M7 retained 80 percent activity after 30 minutes at 95 degrees Celsius.');
 f.press(f.byText('Previous section'));await settle();
 f.press(f.byText('Pause'));await settle();assert.ok(f.synth.log.some(l=>l[0]==='pause'));
 f.press(f.byText('Carry on reading'));await settle();assert.ok(f.synth.log.some(l=>l[0]==='resume'));
 const rate=f.panel().querySelector('input[type="range"]');rate.value='150';rate.dispatchEvent(new f.win.Event('change',{bubbles:true}));await settle();
 assert.equal(f.allSettings.readAloudSpeed,150,'the rate is remembered');
 assert.equal(f.sessionOf().player.state().rate,1.5);
 f.press(f.panel().querySelector('[data-filter="captions"]'));await settle();
 assert.ok(f.sessionOf().player.units().some(u=>u.kind==='caption'));
 f.press(f.panel().querySelector('[data-filter="references"]'));await settle();
 assert.ok(f.sessionOf().player.units().some(u=>u.kind==='reference'));
 f.press(f.panel().querySelector('[data-filter="body"]'));await settle();
 assert.ok(f.sessionOf().player.units().every(u=>u.kind==='body'));
 f.stop();
});

test('the voice menu lists voices for the paper language, remembers the choice, and uses it',async()=>{
 const f=fixture();await f.open();f.press(f.byText('Read body only'));await settle(20);
 const toggle=f.panel().querySelector('[aria-label="Choose a voice"]');f.press(toggle);await settle();
 const items=[...f.panel().querySelectorAll('.sc-ra-menu-item')];
 assert.ok(items.some(i=>/Samantha/.test(i.textContent)));assert.ok(!items.some(i=>/Yuna/.test(i.textContent)),'an English paper is offered English voices');
 f.press(items.find(i=>/Samantha/.test(i.textContent)));await settle();
 assert.equal(f.allSettings.readAloudVoice,'v-en');
 f.stop();
});

test('"왜 건너뛰었나" shows the extraction module\'s own account',async()=>{
 const f=fixture();await f.open();
 const details=f.panel().querySelector('.sc-ra-why');details.open=true;details.dispatchEvent(new f.win.Event('toggle'));await settle(10);
 assert.match(f.panel().querySelector('.sc-ra-pre').textContent,/pages|page/);
 f.stop();
});

test('the last position is remembered and offered as "이어서 듣기" in the next session; it plays from that sentence',async()=>{
 const io=memoryIO();
 const f=fixture({io});await f.open();f.press(f.byText('Read body only'));await settle(20);f.synth.begin();f.synth.finish();f.synth.begin();await settle();
 await new Promise(r=>setTimeout(r,900));f.stop();
 const g=fixture({io});await g.open();await settle(10);
 const resume=g.panel().querySelector('.sc-ra-more .sc-ra-link');assert.equal(resume.hidden,false);assert.match(resume.textContent,/Continue listening · p\. 3/);
 g.press(resume);await settle(20);
 assert.equal(g.synth.log.filter(l=>l[0]==='speak').at(-1)[1],'Kinetics were measured at 72 degrees Celsius.');
 g.stop();
});

test('Alt(Option)+double-click on the page starts reading at the sentence there, only while the panel is open; a plain double-click selects a word as usual',async()=>{
 const f=fixture();await f.sync();
 const page=f.viewDoc.querySelector('.page[data-page-number="3"]');
 page.getBoundingClientRect=()=>({left:0,top:0,width:612,height:792});
 const dbl=(y,altKey)=>{const e=new f.win.Event('dblclick',{bubbles:true});Object.assign(e,{clientX:100,clientY:y,target:page,altKey});page.dispatchEvent(e);};
 dbl(106,true);await settle(20);assert.deepEqual(f.synth.log.filter(l=>l[0]==='speak'),[],'panel closed: a double-click is only a double-click');
 await f.open();
 dbl(122,false);await settle(30);assert.deepEqual(f.synth.log.filter(l=>l[0]==='speak'),[],'a plain double-click is how a word is selected');
 assert.match(f.byText('Read body only').title,/Alt\(Option\)\+double-click/,'the gesture is in the tooltip');
 dbl(122,true);await settle(30);
 assert.equal(f.synth.log.filter(l=>l[0]==='speak').at(-1)[1],'Kinetics were measured at 72 degrees Celsius.');
 f.stop();
});

test('without any voice and without macOS say the player says why instead of staying silent',async()=>{
 const f=fixture({voices:[]});f.Z.isMac=false;await f.open();
 f.press(f.byText('Read body only'));await settle(30);
 assert.match(f.panel().querySelector('.sc-ra-status').textContent,/No voice is available/);
 f.stop();
});

test('without the extraction module the plain text index still reads, summarises and chats (no highlight)',async()=>{
 const saved=globalThis.StyleCustomPaperText;delete globalThis.StyleCustomPaperText;
 try{
  const f=fixture({structCache:false});await f.open();
  f.press(f.byText('Read body only'));await settle(30);
  assert.ok(f.synth.log.some(l=>l[0]==='speak'));
  f.synth.begin();await settle();assert.equal(f.viewDoc.querySelectorAll('[data-sc-ra-hl]').length,0,'no rectangles, no overlay');
  f.stop();
 }finally{globalThis.StyleCustomPaperText=saved;}
});

test('the extraction path reads pdf.js page by page through pageFromPdfjs and caches the structure by file size and time',async()=>{
 const f=fixture({structCache:false});
 const pdfPage=n=>({view:[0,0,612,792],rotate:0,getViewport:()=>({width:612,height:792,rotation:0,scale:1,transform:[1,0,0,-1,0,792]}),
  async getTextContent(){return {items:[{str:'Abstract',transform:[11,0,0,11,72,700],width:50,height:11,fontName:'f1'},{str:'We study polymerases. They are useful.',transform:[10,0,0,10,72,680],width:200,height:10,fontName:'f2'}],styles:{f1:{fontFamily:'sans-serif'},f2:{fontFamily:'serif'}}};},
  async getOperatorList(){return {};},commonObjs:{get:()=>{throw new Error('not loaded');}}});
 f.reader._internalReader._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:{numPages:2,getPage:async n=>pdfPage(n)}};
 await f.open();f.press(f.byText('Read body only'));await settle(40);
 const cached=JSON.parse(f.fileIO.files.get(f.folder+'1-ATT.struct.json'));
 assert.equal(cached.sig,'1000:5');assert.equal(cached.structured.stats.pages,2);assert.equal(cached.sizes.length,2);assert.deepEqual(cached.sizes[0].transform,[1,0,0,-1,0,792]);
 f.stop();
});

test('the self-check probe measures the panel on an open reader and presses nothing, starts no audio and calls no server',async()=>{
 const f=fixture();await f.sync();
 f.reader._internalReader._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:{numPages:1,getPage:async()=>({view:[0,0,612,792],rotate:0,
  async getTextContent(){return {items:[{str:'We study polymerases. They are useful.',transform:[10,0,0,10,72,680],width:200,height:10,fontName:'f2'}],styles:{f2:{fontFamily:'serif'}}};},
  async getOperatorList(){return {};},commonObjs:{has:()=>true,get:()=>({name:'Serif'})}})}};
 let clicks=0;for(const b of f.panel().querySelectorAll('button'))b.addEventListener('click',()=>clicks++);
 const out=await f.service.probe(f.reader);
 assert.deepEqual(out.problems,[]);assert.ok(out.checked>40);assert.equal(clicks,0);assert.equal(out.player,'idle');
 assert.deepEqual(f.synth.log,[]);assert.deepEqual(f.requests.filter(r=>r.body),[]);
 assert.equal(f.panel().hidden,true,'put back the way it was');
 // a button that forgot to say what it does is a problem
 const stray=f.doc.createElement('button');stray.textContent='Mystery';f.panel().appendChild(stray);
 const bad=await f.service.probe(f.reader);assert.match(bad.problems.join(' '),/Mystery/);
 // text under 11px, or low contrast, is reported
 Object.defineProperty(f.win,'getComputedStyle',{configurable:true,writable:true,value:()=>({fontSize:'10px',color:'rgb(200,200,200)',backgroundColor:'rgb(255,255,255)',display:'block',visibility:'visible',overflowX:'visible',colorScheme:''})});
 stray.remove();const small=await f.service.probe(f.reader);assert.match(small.problems.join(' '),/under 11px/);assert.match(small.problems.join(' '),/contrast/);
 f.stop();
});

test('even if the panel sat inside the workbench the sweep would press only its view buttons',async()=>{
 const f=fixture();await f.open();
 const wrap=f.doc.createElement('div');wrap.setAttribute('class','sc-body');wrap.appendChild(f.panel().cloneNode(true));f.doc.body.appendChild(wrap);
 const pressed=SelfCheck.safeButtons(wrap);
 assert.ok(pressed.length>0);
 assert.deepEqual(pressed.filter(b=>b.hasAttribute('data-opens')||b.hasAttribute('data-writes')),[]);
 f.stop();
});

test('the panel never builds markup from paper or model text, and never reads an address or a key',()=>{
 const source=fs.readFileSync(new URL('../src/reader-assist.js',import.meta.url),'utf8');
 assert.doesNotMatch(source,/innerHTML|insertAdjacentHTML|outerHTML|document\.write/);
 assert.doesNotMatch(source,/aiKey|deeplApiKey|userEmail|openalexApiKey|citationEmail/,'the panel does not touch credentials; assist.js and paper-translate.js do, and only to send them to their own server');
 const translate=fs.readFileSync(new URL('../src/paper-translate.js',import.meta.url),'utf8');
 assert.doesNotMatch(translate,/email|mailto|userEmail/i);
 const assist=fs.readFileSync(new URL('../src/assist.js',import.meta.url),'utf8');
 assert.doesNotMatch(assist,/userEmail|citationEmail/);
});

// The fixture is a local extraction of one of the library's own PDFs (gitignored), as in paper-text.test.mjs.
const NATURE=new URL('./fixtures/paper-text/nature.json',import.meta.url);
test('a real paper runs through the whole chain: sections, reading order, chunks, a budgeted summary input, paragraphs with 1-based pages',{skip:fs.existsSync(NATURE)?false:'test/fixtures/paper-text/nature.json is absent (a local extraction, gitignored)'},()=>{
 const pages=JSON.parse(fs.readFileSync(NATURE,'utf8')).pages;
 const structured=PT.structure({pages,meta:{}});
 assert.ok(structured.sections.length>=3);
 const units=RA.composeUnits(structured,{},PT);
 assert.ok(units.length>50);assert.ok(units.every(u=>u.kind==='body'&&Number.isInteger(u.page)));
 assert.ok(!units.some(u=>structured.sections[u.sectionIndex].kind==='back'),'back matter is not read by default');
 const withRefs=RA.composeUnits(structured,{captions:true,references:true},PT);
 assert.ok(withRefs.length>units.length);
 const chunks=PC.buildChunks(structured,{pageBase:1});
 assert.ok(chunks.length>10);assert.ok(chunks.every(c=>c.page===null||c.page>=1),'1-based for people');
 const input=PC.summaryInput(structured,{pageBase:1});
 assert.ok(input.chars<=PC.SUMMARY_BUDGET);assert.match(input.text,/\[[^\]]+, p\. \d+\]/);assert.ok(!/p\. 0\b/.test(input.text));
 const top=PC.rank(chunks,'which method was used',{k:6});assert.ok(top.length>=2&&top.length<=7);
 const paragraphs=TR.paragraphsOf(structured,{pageBase:1});
 assert.ok(paragraphs.length>10);assert.ok(paragraphs.every(p=>p.page===null||p.page>=1));
 assert.ok(!paragraphs.some(p=>/^References$/i.test(p.heading)));
 const first=units[0];assert.ok(first.rects.length&&first.rects[0].length===4);
});

/* ---- the runtime defects --------------------------------------------------- */
function secondReader(f){
 const {document:doc,window:win}=parseHTML('<html><head></head><body><div id="split-view"></div></body></html>');
 Object.defineProperty(win,'setTimeout',{value:(fn,ms)=>realSetTimeout(fn,ms),configurable:true,writable:true});
 Object.defineProperty(win,'clearTimeout',{value:id=>realClearTimeout(id),configurable:true,writable:true});
 const frame={document:doc,closed:false,setTimeout:win.setTimeout,speechSynthesis:f.reader._iframeWindow.speechSynthesis,SpeechSynthesisUtterance:f.reader._iframeWindow.SpeechSynthesisUtterance};
 const reader={type:'pdf',itemID:21,tabID:'t2',_window:f.win,_iframeWindow:frame,_internalReader:{_state:{primaryViewStats:{pageIndex:0,pagesCount:10}},_primaryView:{_iframeWindow:{document:parseHTML('<html><body></body></html>').document}}},navigate:async()=>{}};
 const orig=f.Z.Items.get;f.Z.Items.get=id=>id===21?{id:21,key:'ATT2',libraryID:1,parentID:10,getFilePathAsync:async()=>'/lib/ATT2.pdf'}:orig(id);
 f.fileIO.files.set(f.folder+'1-ATT2.struct.json',f.fileIO.files.get(f.folder+'1-ATT.struct.json'));
 return reader;
}

test('extraction never hands pdf.js a chrome object: the viewport is computed from page.view, and fonts are awaited in commonObjs',async()=>{
 const f=fixture({structCache:false});
 let ready=false;
 const pdfPage=()=>({view:[0,0,612,792],rotate:0,
  getViewport(){throw new Error('Permission denied to access property "scale"');},
  async getTextContent(o){if(o!==undefined)throw new Error('a chrome options object reached pdf.js');return {items:[{str:'Abstract',transform:[11,0,0,11,72,700],width:50,height:11,fontName:'f1'},{str:'We study polymerases. They are useful.',transform:[10,0,0,10,72,680],width:200,height:10,fontName:'f2'}],styles:{f1:{fontFamily:'sans-serif'},f2:{fontFamily:'serif'}}};},
  async getOperatorList(){realSetTimeout(()=>{ready=true;},50);return {};},
  commonObjs:{has:()=>ready,get:id=>{if(!ready)throw new Error('not resolved');return {name:id==='f1'?'Helvetica-Bold':'Times',bold:id==='f1'};}}});
 const seen=[];const PTsaved=globalThis.StyleCustomPaperText;
 globalThis.StyleCustomPaperText={...PTsaved,pageFromPdfjs:(i,vp,content,opts)=>{seen.push({vp,fonts:opts.fonts});return PTsaved.pageFromPdfjs(i,vp,content,opts);}};
 try{
  f.reader._internalReader._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:{numPages:1,getPage:async()=>pdfPage()}};
  await f.open();f.press(f.byText('Read body only'));await settle(80);await new Promise(r=>setTimeout(r,200));
  const cached=JSON.parse(f.fileIO.files.get(f.folder+'1-ATT.struct.json'));
  assert.equal(cached.fallback,false,'pdf.js was read, not the plain-text index');
  assert.deepEqual(seen[0].vp.transform,[1,0,0,-1,0,792]);
  assert.equal(seen[0].fonts.f1.bold,true,'the font that arrived a moment later is used');
  assert.ok(f.synth.log.some(l=>l[0]==='speak'));
 }finally{globalThis.StyleCustomPaperText=PTsaved;f.stop();}
});

test('the follow-along mark is one band per line, pulled onto whole pixels, and the two columns stay apart',()=>{
 const view={width:1000,height:1000};
 const pct=(l,t,w,h)=>({left:l/10,top:t/10,width:w/10,height:h/10});   // pixels of a 1000x1000 page
 // One line in three runs (an italic word in the middle) plus a second line a pixel wider.
 const boxes=[pct(100,100,180,16),pct(282,101,60,18),pct(345,100,155,16),pct(100,124,401,17)];
 const bands=ReaderAssist.mergeBands(boxes,view).map(b=>({
  l:Math.round(b.left/100*view.width),r:Math.round((b.left+b.width)/100*view.width),
  t:Math.round(b.top/100*view.height),h:Math.round(b.height/100*view.height)}));
 assert.equal(bands.length,2,'the runs of a line become one band');
 assert.equal(bands[0].l,bands[1].l,'the left edges land on the same pixel');
 assert.ok(Math.abs(bands[0].r-bands[1].r)<=1,'and so do the right edges');
 assert.equal(bands[0].h,bands[1].h,'both bands take the line height, so the stack is even');
 assert.ok(bands[0].l<=99&&bands[0].r>=501,'the band has a little air around the glyphs');
 assert.ok(bands.every(b=>Number.isInteger(b.l)&&Number.isInteger(b.t)),'whole pixels');
 // The band sits a little below the glyph box, because a font box has more air above the capitals
 // than below the baseline and the highlight otherwise rides high on the words.
 assert.ok(bands[0].t>100&&bands[0].t<=102,`the first band starts just under the glyphs, not at ${bands[0].t}`);

 // A sentence that carries on in the next column: the gutter must not be bridged.
 const twoColumns=ReaderAssist.mergeBands([pct(60,200,240,16),pct(520,200,240,16)],view);
 assert.equal(twoColumns.length,2,'the gutter between two columns is not filled in');

 // Nothing to measure: the boxes come back as they were, never dropped.
 assert.deepEqual(ReaderAssist.mergeBands(boxes,null),boxes);
 assert.deepEqual(ReaderAssist.mergeBands([],view),[]);
});

test('the viewport matrix is pdf.js\'s own for every rotation, and the overlay boxes follow a rotated, zoomed page',()=>{
 assert.deepEqual(ReaderAssist.viewportFor([0,0,612,792],0).transform,[1,0,0,-1,0,792]);
 const r90=ReaderAssist.viewportFor([0,0,612,792],90);assert.deepEqual([r90.width,r90.height],[792,612]);assert.deepEqual(r90.transform,[0,1,1,0,0,0]);
 const r180=ReaderAssist.viewportFor([0,0,612,792],180);assert.deepEqual(r180.transform,[-1,0,0,1,612,0]);
 const size={width:612,height:792,transform:[1,0,0,-1,0,792]};
 const flat=ReaderAssist.overlayBoxes([[72,100,300,12]],size,null)[0];
 assert.ok(Math.abs(flat.left-72/612*100)<1e-9&&Math.abs(flat.top-100/792*100)<1e-9);
 const live=ReaderAssist.viewportFor([0,0,612,792],90,{scale:2});
 const turned=ReaderAssist.overlayBoxes([[72,100,300,12]],size,live)[0];
 // rotated 90°: the line runs down the page; its box is tall and narrow
 assert.ok(turned.height>turned.width,'a horizontal line becomes vertical on a page turned 90 degrees');
 assert.ok(Math.abs(turned.top-72/612*100)<1e-6);
});

test('Zotero\'s own Read Aloud playing: ours offers to stop it instead of fighting it; an interruption becomes a pause with a reason',async()=>{
 const f=fixture();await f.open();
 const core=f.reader._internalReader;let stoppedIt=0;
 core._state.readAloudState={active:true,paused:false};core.toggleReadAloudPopup=open=>{if(open===false){stoppedIt++;core._state.readAloudState={active:false,paused:false};}};
 f.press(f.byText('Read body only'));await settle(20);
 assert.equal(f.synth.log.filter(l=>l[0]==='speak').length,0,'nothing spoken over the other reader');
 const clash=f.panel().querySelector('.sc-ra-clash');assert.equal(clash.hidden,false);
 f.press(f.byText('Stop and start'));await settle(20);
 assert.equal(stoppedIt,1);assert.ok(f.synth.log.some(l=>l[0]==='speak'));
 f.synth.begin();await settle();
 f.synth.cur.onerror({error:'interrupted'});await settle();          // the other speaker cancelled us
 assert.equal(f.sessionOf().player.state().status,'paused');
 assert.match(f.panel().querySelector('.sc-ra-status').textContent,/another read-aloud started/i);
 f.stop();
});

test('only one of our players speaks at a time across readers',async()=>{
 const f=fixture();await f.sync();
 const other=secondReader(f);f.service.sync(f.win,[f.reader,other],'t1');await settle(10);
 const [a,b]=f.service.sessions();
 f.press(f.container.querySelectorAll('button')[1]);await settle(20);f.synth.begin();await settle();
 assert.equal(a.player.state().status,'playing');
 const otherToolbar=parseHTML('<html><body><span></span></body></html>').document;const span=otherToolbar.querySelector('span');
 f.service.mountToolbar({reader:other,doc:otherToolbar,container:span});
 span.querySelectorAll('button')[1].dispatchEvent(new otherToolbar.defaultView.Event('click'));await settle(20);
 b.player&&b.player.state().status==='playing'||f.synth.begin();await settle();
 assert.equal(a.player.state().status,'paused','starting the other reader paused this one');
 f.stop();
});

test('a reader closed while the text is still loading starts nothing when the text arrives',async()=>{
 const f=fixture();await f.sync();
 let release;const read=f.fileIO.readUTF8;f.fileIO.readUTF8=p=>/struct/.test(p)?new Promise(r=>{release=()=>r(read(p));}):read(p);
 f.press(f.container.querySelectorAll('button')[1]);await settle(10);
 f.service.sync(f.win,[],'t1');await settle(5);          // the reader tab closes
 release();await settle(30);
 assert.deepEqual(f.synth.log.filter(l=>l[0]==='speak'),[]);
 f.stop();
});

test('Stop in the chat cancels that question only; a summary running beside it finishes',async()=>{
 const f=fixture();await f.open();
 const finish={};
 f.aiReplies.push(options=>new Promise(r=>{finish.summary=()=>r({status:200,response:{choices:[{message:{content:'## Summary\nDone.'}}]}});options.cancellerReceiver(()=>{finish.summaryCancelled=true;});}));
 f.aiReplies.push(options=>new Promise(r=>{options.cancellerReceiver(()=>{finish.chatCancelled=true;r({status:0,response:null});});}));
 f.press(f.byText('Make summary'));await settle(10);
 typeText(f,'Anything?');f.press(f.byText('Send'));await settle(10);
 f.press(chatStop(f));await settle(10);
 assert.equal(finish.chatCancelled,true);assert.notEqual(finish.summaryCancelled,true,'the summary was not touched');
 finish.summary();await settle(20);
 assert.match(f.panel().querySelector('.sc-ra-summary').textContent,/Done\./);
 f.stop();
});

test('a replaced PDF starts summary, chat and translations over; the same file keeps them',async()=>{
 const io=memoryIO();
 const f=fixture({io});await f.open();f.aiReplies.push('## Summary\nOld file.');f.press(f.byText('Make summary'));await settle(20);
 await new Promise(r=>setTimeout(r,900));f.stop();
 const same=fixture({io});await same.open();await settle(10);assert.match(same.panel().textContent,/Old file\./);same.stop();
 const stat=io.stat;io.stat=async p=>p==='/lib/ATT.pdf'?{size:2222,lastModified:9}:stat(p);
 const g=fixture({io});await g.open();await settle(10);
 assert.doesNotMatch(g.panel().textContent,/Old file\./,'a summary of the old file is not shown for the new one');
 g.stop();
});

test('the selection popup offers "여기서부터 듣기", which starts at the selected sentence',async()=>{
 const f=fixture();await f.sync();
 let node=null;f.service.selectionPopup({reader:f.reader,doc:f.doc,params:{annotation:{position:{pageIndex:2,rects:[[80,792-128,200,792-116]]}}},append:n=>{node=n;}});
 assert.ok(node);assert.equal(node.querySelector('.sc-ra-mi-label').textContent,'Listen from here');assert.equal(node.getAttribute('data-opens'),'audio');
 node.dispatchEvent(new f.win.Event('click'));await settle(30);
 assert.equal(f.synth.log.filter(l=>l[0]==='speak').at(-1)[1],'Kinetics were measured at 72 degrees Celsius.');
 f.stop();
});

test('the probe writes nothing: no structure file, no remembered tab, no translation prepared, no summary by itself',async()=>{
 const f=fixture({structCache:false,settings:{aiSummaryOnOpen:true},runtimeState:{readerAssist:{tab:'translate'}}});
 f.reader._internalReader._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:{numPages:1,getPage:async()=>({view:[0,0,612,792],rotate:0,
  async getTextContent(){return {items:[{str:'We study polymerases. They are useful.',transform:[10,0,0,10,72,680],width:200,height:10,fontName:'f2'}],styles:{}};},async getOperatorList(){return {};},commonObjs:{has:()=>true,get:()=>null}})}};
 const writes=[];const w=f.fileIO.writeUTF8;f.fileIO.writeUTF8=async(p,text)=>{writes.push(p);return w(p,text);};
 const probing=f.service.probe(f.reader);
 for(let i=0;i<3;i++){f.service.sync(f.win,[f.reader],'t1');await settle(5);}
 const out=await probing;
 assert.equal(out.extraction.fallback,false);assert.ok(out.extraction.rects>0);
 assert.deepEqual(writes.filter(p=>/struct/.test(p)),[],'no .struct written');
 assert.equal(f.runtime.cache.readerAssist.tab,'translate','the remembered tab is unchanged');
 assert.deepEqual(f.requests.filter(r=>r.body),[],'no summary started during the probe');
 f.stop();
});

test('an unreadable text layer says so and reads, summarises and chats from Zotero\'s full-text index',async()=>{
 const f=fixture({structCache:false});
 f.reader._internalReader._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:{numPages:1,getPage:async()=>({view:[0,0,612,792],rotate:0,async getTextContent(){return {items:[],styles:{}};},async getOperatorList(){return {};},commonObjs:{has:()=>true,get:()=>null}})}};
 const PTsaved=globalThis.StyleCustomPaperText;globalThis.StyleCustomPaperText={...PTsaved,structure:a=>({...PTsaved.structure(a),sections:[],stats:{unreadable:true}})};
 try{
  await f.open();f.press(f.byText('Read body only'));await settle(60);
  assert.match(f.panel().textContent,/text layer is broken/);
  assert.ok(f.synth.log.some(l=>l[0]==='speak'&&/Plain text/.test(l[1])),'read from the full-text index');
 }finally{globalThis.StyleCustomPaperText=PTsaved;f.stop();}
});

test('the cache keeps extracted text for at most N papers, least recently used first, keeps each paper\'s saved work, and drops papers whose item is gone',async()=>{
 const f=fixture();await f.sync();
 const io=f.fileIO;io.getChildren=async()=>[...io.files.keys()];
 const times={};io.stat=async p=>({size:10,lastModified:times[p]||1});
 const add=(name,t)=>{for(const k of ['struct','state']){const p=f.folder+name+'.'+k+'.json';io.files.set(p,'{}');times[p]=t;}};
 add('1-AAAAAAAA',5);add('1-BBBBBBBB',9);add('1-GONEGONE',7);
 // One that could not be read was put aside.
 for(const name of ['1-AAAAAAAA','1-GONEGONE'])io.files.set(f.folder+name+'.unread-1700000000000.state.json','{}');
 f.Z.Items.getByLibraryAndKey=(lib,key)=>key==='GONEGONE'?false:{id:1};
 await f.service.pruneCache({maxPapers:2});
 const left=[...io.files.keys()].map(p=>p.replace(f.folder,''));
 assert.ok(!left.some(p=>p.startsWith('1-GONEGONE')),'deleted item');
 assert.ok(left.some(p=>p.startsWith('1-ATT')),'the open paper stays');
 assert.ok(left.some(p=>p.startsWith('1-BBBBBBBB')));assert.ok(!left.includes('1-AAAAAAAA.struct.json'),'the least recently used extraction goes');
 for(const name of ['1-AAAAAAAA','1-AAAAAAAA.unread-1700000000000'])assert.ok(left.includes(name+'.state.json'),'its summary, conversation, translations and listening position stay');
 await f.service.pruneCache({maxPapers:2,maxStates:1});
 assert.ok(![...io.files.keys()].includes(f.folder+'1-AAAAAAAA.state.json'),'saved work has its own (much larger) bound, least recently used first');
 assert.ok([...io.files.keys()].includes(f.folder+'1-BBBBBBBB.state.json'));
 f.stop();
});

test('after the reader reloads its viewer document, the listeners follow the new one',async()=>{
 const f=fixture();await f.open();
 const fresh=parseHTML('<html><body><div class="page" data-page-number="3"></div></body></html>').document;
 f.reader._internalReader._primaryView._iframeWindow.document=fresh;
 await f.sync();
 const page=fresh.querySelector('.page');page.getBoundingClientRect=()=>({left:0,top:0,width:612,height:792});
 const e=new fresh.defaultView.Event('dblclick',{bubbles:true});Object.assign(e,{clientX:100,clientY:122,altKey:true});page.dispatchEvent(e);await settle(30);
 assert.ok(f.synth.log.some(l=>l[0]==='speak'));
 f.stop();
});

test('the panel takes its own column: the PDF view ends where it begins, folds to a rail, resizes within 328 px (a 280 px column and its 48 px rail) and half the reader, and closing restores the view',async()=>{
 const f=fixture();
 Object.defineProperty(f.doc.documentElement,'clientWidth',{value:1200,configurable:true});
 const split=f.doc.querySelector('#split-view');split.style.setProperty('inset-inline-end','0px');
 let resized=0;const view=f.reader._internalReader._primaryView._iframeWindow;view.Event=f.win.Event;view.dispatchEvent=e=>{if(e.type==='resize')resized++;};
 const pv={currentScaleValue:'page-width',sets:0};view.PDFViewerApplication={pdfViewer:new Proxy(pv,{set(o,k,v){if(k==='currentScaleValue')o.sets++;o[k]=v;return true;}})};
 await f.open();await new Promise(r=>setTimeout(r,10));
 assert.equal(split.style.getPropertyValue('inset-inline-end'),'420px');
 assert.ok(resized>=1&&pv.sets>=1,'pdf.js is told to fit the page width again');
 f.press(f.byText('Fold the panel'));await settle();
 assert.equal(split.style.getPropertyValue('inset-inline-end'),'48px');assert.equal(f.panel().getAttribute('data-collapsed'),'true');
 assert.equal(f.runtime.cache.readerAssist.collapsed,true,'remembered');
 f.press(f.byText('Expand the panel'));await settle();
 const handle=f.panel().querySelector('.sc-ra-resizer');
 const key=k=>{const e=new f.win.Event('keydown');e.key=k;handle.dispatchEvent(e);};
 for(let i=0;i<40;i++)key('ArrowLeft');
 assert.equal(split.style.getPropertyValue('inset-inline-end'),'600px','at most half the reader');
 for(let i=0;i<60;i++)key('ArrowRight');
 assert.equal(split.style.getPropertyValue('inset-inline-end'),'328px','at least 280 px of reading column and the 48 px rail');
 assert.equal(f.runtime.cache.readerAssist.width,328);
 f.press(f.byText('Close panel'));await settle();
 assert.equal(split.style.getPropertyValue('inset-inline-end'),'0px','the original value comes back');
 f.stop();
});

test('the remembered tab is drawn as soon as the panel opens, even if the toolbar button died', async()=>{
 const f=fixture({runtimeState:{readerAssist:{tab:'listen'}}});await f.sync();
 f.sessionOf().toolbarState={panel:{setAttribute(){throw new Error("can't access dead object");}}};
 f.press(f.container.querySelector('button[data-safe="view"]'));await settle();
 assert.equal(f.panel().querySelector('[data-tab="listen"]').getAttribute('aria-selected'),'true');
 assert.equal(f.panel().querySelector('[data-pane="listen"]').hidden,false);
 f.stop();
});

test('a re-render (zoom, rotation) that empties the page gets the highlight back, sized from the live viewport',async()=>{
 const f=fixture();
 const handlers={};const bus={on:(n,fn)=>{(handlers[n]||=[]).push(fn);},off:(n,fn)=>{handlers[n]=(handlers[n]||[]).filter(x=>x!==fn);}};
 let viewport={width:1224,height:1584,transform:[2,0,0,-2,0,1584]};
 f.reader._internalReader._primaryView._iframeWindow.PDFViewerApplication={eventBus:bus,pdfViewer:{getPageView:()=>({viewport})}};
 await f.sync();
 f.press(f.container.querySelectorAll('button')[1]);await settle(20);f.synth.begin();await settle();
 const page=f.viewDoc.querySelector('.page[data-page-number="3"]');
 assert.equal(page.querySelectorAll('[data-sc-ra-hl]').length,1);
 for(const m of [...page.querySelectorAll('[data-sc-ra-hl]')])m.remove();          // PDFPageView.reset
 viewport={width:1584,height:1224,transform:[0,2,2,0,0,0]};                          // turned 90 degrees
 for(const fn of handlers.pagerendered||[])fn({pageNumber:3});
 const mark=page.querySelector('[data-sc-ra-hl]');assert.ok(mark,'the mark is back');
 const h=Number(/height:([\d.]+)%/.exec(mark.getAttribute('style'))[1]),w=Number(/width:([\d.]+)%/.exec(mark.getAttribute('style'))[1]);
 assert.ok(h>w,'a line on a turned page is tall and narrow');
 assert.equal(f.navs.length,0);
 f.stop();assert.equal((handlers.pagerendered||[]).length,0,'the listener goes with the panel');
});

/* A page turn is the moment the mark is most likely to be lost: the page the voice has moved onto may
   not be built yet, and pdf.js empties a page as it renders it, taking anything drawn on it along. */
test('a sentence on a page the viewer has not built takes the reader there, and the mark survives the render',async()=>{
 const f=fixture();
 const handlers={};const bus={on:(n,fn)=>{(handlers[n]||=[]).push(fn);},off:(n,fn)=>{handlers[n]=(handlers[n]||[]).filter(x=>x!==fn);}};
 const viewport={width:1224,height:1584,transform:[2,0,0,-2,0,1584]};
 f.reader._internalReader._primaryView._iframeWindow.PDFViewerApplication={eventBus:bus,pdfViewer:{getPageView:()=>({viewport})}};
 await f.sync();
 // The page the voice is about to read is not in the viewer document at all.
 const page=f.viewDoc.querySelector('.page[data-page-number="3"]');page.remove();
 f.press(f.container.querySelectorAll('button')[1]);await settle(20);f.synth.begin();await settle();
 assert.equal(f.viewDoc.querySelectorAll('[data-sc-ra-hl]').length,0,'nothing to draw on');
 assert.equal(f.navs.at(-1)&&f.navs.at(-1).pageIndex,2,'so the reader is sent to that page to build it');
 const before=f.navs.length;
 for(const fn of handlers.pagerendered||[])fn({pageNumber:3});
 assert.equal(f.navs.length,before,'and it is not sent there over and over');

 // Built now: the render event draws the mark that could not be drawn before.
 f.viewDoc.body.appendChild(page);
 for(const fn of handlers.pagerendered||[])fn({pageNumber:3});
 assert.equal(page.querySelectorAll('[data-sc-ra-hl]').length,1,'the mark lands on the page once it exists');
 f.stop();
});

test('a render that empties the page without telling anyone still gets the mark back',async()=>{
 const f=fixture();await f.sync();
 f.press(f.container.querySelectorAll('button')[1]);await settle(20);f.synth.begin();await settle();
 const page=f.viewDoc.querySelector('.page[data-page-number="3"]');
 assert.equal(page.querySelectorAll('[data-sc-ra-hl]').length,1);
 // PDFPageView.reset(), with no event bus to tell chrome about it.
 for(const m of [...page.querySelectorAll('[data-sc-ra-hl]')])m.remove();
 await new Promise(r=>setTimeout(r,300));
 assert.equal(page.querySelectorAll('[data-sc-ra-hl]').length,1,'the mark is put back without waiting for the next sentence');
 f.stop();
});

/* ---- 0.59.24 runtime fixes ------------------------------------------------- */
/* Zotero 9.0.6 reader.js, copied: utilities isTextBox(), and the parts of FocusManager._handleKeyDown and
   KeyboardManager._handleKeyDown that act on a plain key. Both are window listeners in the CAPTURE phase,
   registered when the reader starts, so they run before any listener of ours on the panel. */
const isTextBox=node=>['INPUT'].includes(node.nodeName)&&node.type==='text'||node.getAttribute('contenteditable')==='true';
function nativeKeydown(event,{readAloudActive=false}={}){
 const did=[];const key=event.key===' '?'Space':event.key;const target=event.target;
 if(event.key==='Tab'){did.push('tabToGroup');event.preventDefault();}
 if(!((target.closest('.outline-view')||target.closest('input[type="range"]'))&&['ArrowLeft','ArrowRight'].includes(event.key))){
  if(['ArrowRight','ArrowDown'].includes(event.key)&&!target.closest('[contenteditable], input[type="text"], .preview-popup')){did.push('tabToItem');event.preventDefault();}
  else if(['ArrowLeft','ArrowUp'].includes(event.key)&&!target.closest('[contenteditable], input[type="text"], .preview-popup')){did.push('tabToItem(back)');event.preventDefault();}
 }
 if(!isTextBox(target)){
  if(key==='r'||key==='l'){did.push('startReadAloudAtPosition');event.preventDefault();}
  else if(readAloudActive&&!target.matches('button, select')){if(key==='Space'||key.startsWith('Arrow')){did.push('readAloud '+key);event.preventDefault();}}
 }
 return did;
}
/* Window capture first, then the event at its target (where the panel's own keydown listener sits). */
function typeKey(f,node,key,props={}){
 const e=new f.win.Event('keydown',{bubbles:true,cancelable:true});Object.assign(e,{key,...props});
 Object.defineProperty(e,'target',{value:node,configurable:true});
 const native=nativeKeydown(e,props);
 node.dispatchEvent(e);
 return {native,prevented:e.defaultPrevented};
}
test('typing in the chat box is typing: r, l, arrows and Space never reach Zotero\'s shortcuts (its real isTextBox and capture order)',async()=>{
 const f=fixture();await f.open();
 const input=inputOf(f);
 assert.equal(input.getAttribute('contenteditable'),'true');assert.ok(isTextBox(input),'Zotero counts it as a text box');
 for(const node of f.panel().querySelectorAll('textarea,input:not([type]),input[type="text"],input[type="search"],[contenteditable]'))assert.ok(isTextBox(node),node.outerHTML.slice(0,60));
 for(const key of ['r','l','ArrowLeft','ArrowRight','ArrowUp','ArrowDown',' ']){
  const out=typeKey(f,input,key,{readAloudActive:true});
  assert.deepEqual(out.native,[],`"${key}" is left to the text box`);assert.equal(out.prevented,false);
 }
 typeText(f,'Why 95 C?');
 typeKey(f,input,'Enter');await settle(20);
 assert.equal(f.requests.filter(r=>r.body).length,1,'Enter still sends');
 assert.equal(input.textContent,'','and empties the box');
 f.stop();
});
test('pasting into the chat box inserts plain text only',async()=>{
 const f=fixture();await f.open();
 const input=inputOf(f);let inserted=null;f.doc.execCommand=(cmd,ui,value)=>{if(cmd==='insertText'){inserted=value;input.textContent+=value;return true;}return false;};
 const e=new f.win.Event('paste',{bubbles:true,cancelable:true});e.clipboardData={getData:type=>type==='text/plain'?'plain words':'<b>bold</b>'};
 input.dispatchEvent(e);
 assert.equal(e.defaultPrevented,true);assert.equal(inserted,'plain words');assert.equal(input.querySelector('b'),null);
 f.stop();
});
test('Tab moves through the panel with Zotero\'s FocusManager: visible groups carry data-tabstop, their items tabindex=-1',async()=>{
 const f=fixture();await f.open();
 const visible=n=>!n.closest('[hidden]');
 const check=(least=4)=>{
  const groups=[...f.panel().querySelectorAll('[data-tabstop]')];
  assert.ok(groups.length>=least,'several groups: '+groups.length);
  for(const g of groups){assert.ok(visible(g),'a hidden group is not a tab stop: '+g.className);
   assert.ok(g.hasAttribute('tabindex')||[...g.querySelectorAll('[tabindex="-1"]')].some(visible),'the group has something to focus: '+g.className);}
  for(const n of f.panel().querySelectorAll('[tabindex="-1"]'))assert.ok(visible(n),'no hidden item is reachable: '+n.className);
  return groups;
 };
 const ask=check();assert.ok(ask.some(g=>g.querySelector('.sc-ra-input')),'the composer is a group');
 f.press(f.panel().querySelector('[data-tab="marks"]'));await settle(10);
 const tr=check();assert.ok(!tr.some(g=>g.querySelector('.sc-ra-input')),'the ask tab\'s groups leave with it');
 f.press(f.byText('Fold the panel'));await settle();
 const rail=check(1);assert.ok(rail.every(g=>g.closest('.sc-ra-rail')),'folded: only the rail');
 let node=null;f.service.selectionPopup({reader:f.reader,doc:f.doc,params:{annotation:{position:{pageIndex:2,rects:[[80,664,200,676]]}}},append:n=>{node=n;}});
 assert.equal(node.getAttribute('data-tabstop'),'1','the popup button is its own tab stop, like "Add to note"');
 f.stop();
});

test('Stop during the chat\'s text extraction: no AI request is sent afterwards',async()=>{
 const f=fixture();await f.sync();
 let release;const read=f.fileIO.readUTF8;f.fileIO.readUTF8=p=>/struct/.test(p)?new Promise(r=>{release=()=>r(read(p));}):read(p);
 f.press(f.container.querySelector('button[data-safe="view"]'));await settle(10);
 typeText(f,'Anything?');f.press(f.byText('Send'));await settle(5);
 assert.equal(chatStop(f).hidden,false,'Stop shows at once');
 f.press(chatStop(f));await settle(5);
 release&&release();await settle(30);
 assert.deepEqual(f.requests.filter(r=>r.body),[],'nothing sent after Stop');
 assert.equal(inputOf(f).textContent,'Anything?','the question is put back');
 f.stop();
});
test('a summary is filed under the model, server, language and prompt it was asked with, even if the model changes before it returns',async()=>{
 const f=fixture();await f.open();let finish;
 f.aiReplies.push(()=>new Promise(r=>{finish=()=>r({status:200,response:{choices:[{message:{content:'## Summary\nMade by m1.'}}]}});}));
 f.press(f.byText('Make summary'));await settle(10);
 f.allPrefs.aiModel='m2';
 finish();await settle(20);
 const entries=Object.entries(f.sessionOf().data.summary);
 assert.equal(entries.length,1);
 const [key,entry]=entries[0];
 assert.match(key,/^m1\|English\|/,'the key is m1, frozen at the start: '+key);assert.equal(entry.model,'m1');
 assert.ok(entry.endpoint&&entry.rev,'endpoint and prompt revision are in the record');
 f.press(f.panel().querySelector('[data-tab="marks"]'));await settle(5);f.press(f.panel().querySelector('[data-tab="ask"]'));await settle(5);
 assert.doesNotMatch(f.panel().querySelector('.sc-ra-summary').textContent,/Made by m1/,'under m2 there is no current summary');
 f.allPrefs.aiModel='m1';f.press(f.panel().querySelector('[data-tab="marks"]'));await settle(5);f.press(f.panel().querySelector('[data-tab="ask"]'));await settle(5);
 assert.match(f.panel().querySelector('.sc-ra-summary').textContent,/Made by m1/);
 f.stop();
});
test('a chat answer is written to the conversation it was asked in, with the model it was asked of',async()=>{
 const f=fixture();await f.open();let finish;
 f.aiReplies.push(()=>new Promise(r=>{finish=()=>r({status:200,response:{choices:[{message:{content:'Late answer.'}}]}});}));
 typeText(f,'Question?');f.press(f.byText('Send'));await settle(10);
 f.allPrefs.aiModel='m2';f.press(f.byText('Clear conversation'));await settle(5);
 finish();await settle(20);
 assert.equal(f.sessionOf().data.chat.length,0,'the cleared conversation does not get the old answer');
 typeText(f,'Again?');f.aiReplies.push('Fresh.');f.press(f.byText('Send'));await settle(20);
 const last=f.sessionOf().data.chat.at(-1);assert.equal(last.model,'m2');
 f.stop();
});
test('the paper is fitted to the room the view really has, not to the width pdf.js still thinks it has',async()=>{
 /* What the reader saw: the panel opens, the view's column narrows under it, and the paper does not move — the
    page keeps the size it had for the whole window and its outer edge is cut off at the panel. Zotero lays the
    view's iframe out again from its own ResizeObserver, and pdf.js's container reports the old width until it
    has; measured there alone, a page that no longer fits is found to fit and nothing is refitted. */
 const f=fixture();
 Object.defineProperty(f.doc.documentElement,'clientWidth',{value:1920,configurable:true});
 const split=f.doc.querySelector('#split-view');split.style.setProperty('inset-inline-end','0px');
 const inset=()=>Number(String(split.style.getPropertyValue('inset-inline-end')).replace('px',''))||0;
 const room=()=>1920-171-inset();                                  // 171 px of reader sidebar, then the view
 split.getBoundingClientRect=()=>({left:171,right:1920-inset(),top:41,bottom:941,width:room(),height:900});
 const view=f.core._primaryView;
 view._container={get clientWidth(){return room();}};
 view._iframe={style:{width:'100%'},getBoundingClientRect:()=>({left:171,right:1920-inset(),top:41,bottom:941,width:room(),height:900})};
 let pinned=0;view._resizeIframeImmediate=()=>{pinned++;};
 // A page that fills the full view at a set zoom, in a pdf.js container that keeps reporting that full width.
 const pv={currentScaleValue:'1.63',currentScale:1.63,container:{clientWidth:1749,scrollLeft:0,
  querySelector:sel=>sel==='.page'?{getBoundingClientRect:()=>{const w=1403*(pv.currentScale/1.63);return {left:0,right:w,top:0,bottom:1000,width:w,height:1000};}}:null}};
 const win=view._iframeWindow;win.PDFViewerApplication={pdfViewer:pv};win.Event=f.win.Event;win.dispatchEvent=()=>{};
 await f.open();await new Promise(r=>setTimeout(r,200));
 assert.equal(split.style.getPropertyValue('inset-inline-end'),'420px','the view gives up its column');
 assert.equal(pv.container.clientWidth,1749,'pdf.js still reports the full width: that is the number not to believe');
 assert.ok(pinned>=1,"the view's iframe is told to follow its container even though its own box already matched");
 const want=1.63*(room()-24)/1403;
 assert.ok(Math.abs(pv.currentScale-want)<1e-6,`zoom ${pv.currentScale} should be ${want}`);
 assert.ok(1403*(pv.currentScale/1.63)<=room(),'the page fits beside the panel');
 f.press(f.byText('Close panel'));await new Promise(r=>setTimeout(r,200));
 assert.equal(split.style.getPropertyValue('inset-inline-end'),'0px');
 assert.equal(pv.currentScaleValue,'1.63','closing puts the zoom back');
 f.stop();
});

/* A preprint in the extraction module's shape: eight pages of text, then the figures one to a page
   after the references, which is what bioRxiv, medRxiv and arXiv all do. Pages from zero. */
const preprint=()=>({title:'Retron defence across genomes',abstract:'We mapped retrons.',
 sections:[
  {heading:'Introduction',level:1,page:0,kind:'body',paragraphs:[para(0,'Retrons defend bacteria against phage.','We mapped the operon (Fig. 1a) across 300 genomes.')]},
  {heading:'Results',level:1,page:2,kind:'body',paragraphs:[para(2,'Activity rose with temperature, as Fig. 2 shows.','The variants behaved the same way.')]},
  {heading:'Discussion',level:1,page:5,kind:'body',paragraphs:[para(5,'This leaves the mechanism open.')]},
  {heading:'References',level:'back',page:7,kind:'back',paragraphs:[para(7,'Seo H. 2019. Something, see Fig. 9 therein.')]}],
 captions:[
  {kind:'figure',label:'Figure 1',text:'Figure 1. The operon.',page:9},
  {kind:'figure',label:'Figure 2',text:'Figure 2. Activity against temperature.',page:10},
  {kind:'figure',label:'Figure 3',text:'Figure 3. Variants.',page:11}],
 references:[{text:'Seo H. 2019.',page:7}],footnotes:[],
 skipped:{headers:[],footers:[],pageNumbers:[],equations:[],tables:[],other:[]},stats:{pages:12}});

test('뷰어가 늦게 떠도 본문 링크는 살아 있다 — 밑줄만 그려지고 눌리지 않던 자리',async()=>{
 /* The adversarial review found this and the reader had already felt it: the links were DRAWN from
    pagerendered but WIRED from a single timer 1.5 s after the session was ready. A viewer that
    finishes loading after that — a background tab, a cold start, a PDF that asked for a password, a
    reload — got the blue underlines and no listener, so every one of them was dead. */
 const f=fixture();
 const view=f.core._primaryView;
 const late=view._iframeWindow;
 view._iframeWindow=null;                       // viewer.html has not loaded yet
 await f.sync();
 await new Promise(r=>setTimeout(r,1900));      // past LINKS_AFTER, with no viewer document to wire to
 assert.equal(f.sessionOf().figClick,null,'nothing to wire to yet');

 view._iframeWindow=late;                        // now it loads
 f.service.sync(f.win,[f.reader],'t1');
 await settle(20);
 assert.ok(f.sessionOf().figClick,'the viewer appearing is what wires the links');

 const page=f.viewDoc.querySelector('.page[data-page-number="1"]');
 const link=f.viewDoc.createElement('div');link.setAttribute('data-sc-ra-fig','1');page.appendChild(link);
 link.dispatchEvent(new f.viewDoc.defaultView.Event('click',{bubbles:true}));
 await settle(20);
 assert.equal(f.doc.querySelector('.sc-fig').hidden,false,'and pressing one opens the figure');
 f.stop();
});

test('그림 링크는 pointerup에서 답한다 — Zotero가 먼저 페이지를 끌고 가기 전에',async()=>{
 /* Zotero's own PDF view listens for pointerup on the viewer's WINDOW and navigates the reader to
    whatever it finds under the pointer (reader.js: PDFView._init / _handlePointerUp). A bubble
    listener on the window is the last thing a pointerup reaches, so a capture listener on the
    document is the first: answer there, stop the event, and the paper stays where the reader left
    it. A link that waited for `click` would be answered after the reader had already scrolled away. */
 const f=fixture();
 await f.sync();
 await new Promise(r=>setTimeout(r,1900));
 const page=f.viewDoc.querySelector('.page[data-page-number="1"]');
 const link=f.viewDoc.createElement('div');link.setAttribute('data-sc-ra-fig','1');page.appendChild(link);

 const up=new f.viewDoc.defaultView.Event('pointerup',{bubbles:true,cancelable:true});
 link.dispatchEvent(up);
 await settle(20);
 assert.equal(f.doc.querySelector('.sc-fig').hidden,false,'pointerup alone opened the figure');
 assert.equal(up.defaultPrevented,true,'and the event was taken, so Zotero does not navigate on it');

 // The click that follows the same press must not do the whole thing over again.
 const label=f.doc.querySelector('.sc-fig-label').textContent;
 const click=new f.viewDoc.defaultView.Event('click',{bubbles:true,cancelable:true});
 link.dispatchEvent(click);
 await settle(20);
 assert.equal(click.defaultPrevented,true,'the click of the same press is swallowed');
 assert.equal(f.doc.querySelector('.sc-fig-label').textContent,label,'and nothing was done twice');
 f.stop();
});

test('셀프체크가 누르는 방식도 진짜 손가락과 같다 — click만 보내면 안 깨지는 쪽만 본다',async()=>{
 /* The live check's own press (diagnose().pressLink) sent a bare `click`. That is the one event
    Zotero's PDF view does not act on, so the check was green on a build where the real gesture —
    pointerup, which Zotero answers first by navigating away — was broken. It presses the way a
    finger does now, and reports whether the event was taken. */
 const f=fixture();
 await f.sync();
 await new Promise(r=>setTimeout(r,1900));
 const page=f.viewDoc.querySelector('.page[data-page-number="1"]');
 const link=f.viewDoc.createElement('div');link.setAttribute('data-sc-ra-fig','1');page.appendChild(link);

 // Zotero's own listener: pointerup on the viewer's WINDOW, in the bubble phase (reader.js PDFView._init).
 let zoteroSaw=0;
 f.viewDoc.defaultView.addEventListener('pointerup',()=>{zoteroSaw++;});

 const diag=f.service.diagnose(f.reader,{fresh:false});
 const pressed=diag.pressLink(1);
 await settle(20);
 assert.ok(pressed&&pressed.pressed,'the link was found and pressed');
 assert.equal(pressed.way,'pointerup','pressed with the event Zotero acts on, not click');
 assert.equal(pressed.taken,true,'and the press was taken, so Zotero does not navigate on it');
 assert.equal(zoteroSaw,0,'Zotero\u2019s own window listener never saw it');
 assert.equal(f.doc.querySelector('.sc-fig').hidden,false,'the figure opened');
 assert.equal(diag.pressLink(99),false,'a figure with no link on the page says so');
 diag.release();
 f.stop();
});

test('본문의 그림 링크를 누르면 패널을 열지 않아도 그 그림이 왼쪽에 뜬다',async()=>{
 /* The reader pointed at "(Fig. 1B)" in the text and nothing happened: "본문에 링크 바로 해서 그림
    바로보이게 해야 편하지". The figure window used to be reachable only through a button inside the
    panel, so for a reader who never opens the panel the whole feature did not exist. The links are
    laid on the page itself, a moment after the paper opens, with no panel involved.

    linkedom has no Range.getClientRects, so the box a mention gets is stood in for here; where the
    box goes is arithmetic checked in reader-figures.test.mjs. What is checked here is what happens
    when one is pressed — the part that can silently do nothing. */
 const f=fixture();
 await f.sync();
 assert.equal(f.panel().hidden,true,'the panel is not open, and is not going to be');
 // The links are laid a moment after the paper, so opening it comes first.
 await new Promise(r=>setTimeout(r,1900));
 const session=f.sessionOf();
 assert.equal((session.figures||[]).length,1,'the paper’s one figure was found without the panel');
 assert.equal(session.figures[0].label,'Figure 1');

 const page=f.viewDoc.querySelector('.page[data-page-number="1"]');
 const link=f.viewDoc.createElement('div');
 link.setAttribute('data-sc-ra-fig','1');
 page.appendChild(link);
 link.dispatchEvent(new f.viewDoc.defaultView.Event('click',{bubbles:true}));
 await settle(30);

 const pane=f.doc.querySelector('.sc-fig');
 assert.equal(pane.hidden,false,'pressing a figure in the text opens the figure window');
 assert.equal(f.doc.querySelector('.sc-fig-label').textContent,'Figure 1');
 assert.equal(session.figFollow,false,'pressing one names the figure, so it stops following the page');
 // And the paper gives up a column for it rather than being covered by it.
 const split=f.doc.querySelector('#split-view');
 assert.notEqual(split.style.getPropertyValue('margin-inline-start'),'','the view made room on its left');
 f.stop();
});

test('이 논문에 없는 그림 번호는 링크가 되지 않는다',async()=>{
 /* A reference list says "see Fig. 9 therein" about someone else's paper. A link to a figure this
    paper does not have would open nothing, which is worse than not being a link. */
 const f=fixture();
 await f.sync();
 await new Promise(r=>setTimeout(r,1900));
 const session=f.sessionOf();
 const page=f.viewDoc.querySelector('.page[data-page-number="1"]');
 const link=f.viewDoc.createElement('div');
 link.setAttribute('data-sc-ra-fig','9');
 page.appendChild(link);
 link.dispatchEvent(new f.viewDoc.defaultView.Event('click',{bubbles:true}));
 await settle(20);
 assert.equal(f.doc.querySelector('.sc-fig').hidden,true,'nothing opened for a figure that is not there');
 assert.ok(!session.figOpen);
 f.stop();
});

test('프리프린트의 그림을 본문 왼쪽에 띄워 같이 본다 — 읽고 있는 쪽이 말하는 그림으로',async()=>{
 /* A journal typesets a figure beside the paragraph that mentions it. bioRxiv does not: it puts
    every figure after the references, so reading page 3 and wanting Figure 2 means scrolling eight
    pages away, looking, and finding the sentence again. The reader asked for the figure to stand on
    the LEFT of the text and be read with it.

    Two things have to be true for that to be worth anything. The figure has to be the one the page
    being read is talking about — page 3 says "as Fig. 2 shows", so Figure 2, which is physically on
    page 11, not Figure 1. And the pane has to take a column rather than lie over the text, which is
    the whole complaint this panel was fixed for at the other end. */
 const f=fixture({structured:preprint()});
 const split=f.doc.querySelector('#split-view');
 await f.open();
 assert.equal(split.style.getPropertyValue('margin-inline-start'),'','no figure column until one is asked for');
 const pane=f.doc.querySelector('.sc-fig');
 assert.ok(pane,'the pane is built with the panel');
 assert.equal(pane.hidden,true,'and starts out of the way');

 // The toolbar's 그림 is the one button for it.
 f.press([...f.container.querySelectorAll('button')][2]);
 await settle(20);
 assert.equal(pane.hidden,false,'the figure window is up');
 const width=Number(String(split.style.getPropertyValue('margin-inline-start')).replace('px',''));
 assert.ok(width>=260,`the view gives up a column of ${width}px at its start`);
 assert.equal(String(pane.style.getPropertyValue('--sc-fig-w')),width+'px','the pane is exactly that column');
 assert.equal(f.doc.querySelector('.sc-fig-label').textContent,'Figure 2',
  'the figure the page being read is talking about, not the first one in the paper');
 assert.match(f.doc.querySelector('.sc-fig-caption').textContent,/Activity against temperature/,
  'the legend comes with it: that is most of what a figure says');

 // Stepping by hand, and the step stops asking the text what to show.
 const head=[...f.doc.querySelectorAll('.sc-fig-head button')];
 const [prev,next]=head;
 f.press(next);await settle(10);
 assert.equal(f.doc.querySelector('.sc-fig-label').textContent,'Figure 3');
 assert.equal(f.sessionOf().figFollow,false,'stepping by hand is a choice, and it is kept');
 f.press(prev);await settle(10);
 assert.equal(f.doc.querySelector('.sc-fig-label').textContent,'Figure 2');
 f.press(prev);await settle(10);
 assert.equal(f.doc.querySelector('.sc-fig-label').textContent,'Figure 1');
 f.press(prev);await settle(10);
 assert.equal(f.doc.querySelector('.sc-fig-label').textContent,'Figure 1','the first stays the first');

 // Closed: the column goes back to the paper.
 f.press(head[head.length-1]);
 await settle(20);
 assert.equal(pane.hidden,true);
 assert.equal(split.style.getPropertyValue('margin-inline-start'),'','the paper has its column back');
 f.stop();
});

test('그림 창과 오른쪽 패널이 함께 열려도 본문에 360px는 남는다',async()=>{
 /* Two columns, one at each end. Neither may take the paper's last 360 px, and the one asked for
    second is the one that gives way — the figure window is sized against what the panel already
    has, and the panel is sized again against what the figure window took. */
 const f=fixture({structured:preprint()});
 Object.defineProperty(f.doc.documentElement,'clientWidth',{value:1100,configurable:true});
 const split=f.doc.querySelector('#split-view');
 split.getBoundingClientRect=()=>({left:0,right:1100,top:41,bottom:941,width:1100,height:900});
 await f.open();
 f.press([...f.container.querySelectorAll('button')][2]);
 await settle(20);
 const fig=Number(String(split.style.getPropertyValue('margin-inline-start')).replace('px',''))||0;
 const panel=Number(String(split.style.getPropertyValue('inset-inline-end')).replace('px',''))||0;
 assert.ok(fig>0&&panel>0,`both columns are there (figure ${fig}, panel ${panel})`);
 assert.ok(1100-fig-panel>=360,`the paper keeps ${1100-fig-panel}px, which is at least 360`);
 f.stop();
});

test('아이프레임에 우리가 남긴 픽셀 폭은 남지 않는다 — Zotero가 다시 재 주지 못해도',async()=>{
 /* The live self-check found the view stuck at 1146px of a 1740px reader after the panel had closed
    and its inset had been put back. Zotero sets that iframe to a PIXEL width, and a pixel width
    measured for one column outlives the column.

    What this panel can promise is only this much: it never LEAVES one. The inline width is cleared
    before Zotero is asked to set it, so when Zotero sets it the number is the current one — and
    when Zotero cannot be asked at all, the iframe is left on reader.css's width:100%, which follows
    its container by itself. That second case is the one a test can hold, because the first is
    Zotero's own arithmetic and a fake of it is always right by construction. */
 const f=fixture();
 Object.defineProperty(f.doc.documentElement,'clientWidth',{value:1920,configurable:true});
 const split=f.doc.querySelector('#split-view');split.style.setProperty('inset-inline-end','0px');
 const inset=()=>Number(String(split.style.getPropertyValue('inset-inline-end')).replace('px',''))||0;
 const room=()=>1920-180-inset();
 split.getBoundingClientRect=()=>({left:180,right:1920-inset(),top:41,bottom:1012,width:room(),height:971});
 const view=f.core._primaryView;
 view._container={get clientWidth(){return room();},get clientHeight(){return 971;}};
 // An iframe already pinned at a width measured for a column that no longer exists.
 const style={width:'1146px',height:'971px',removeProperty(k){delete this[k];},setProperty(k,v){this[k]=v;}};
 view._iframe={style,getBoundingClientRect:()=>({left:180,right:1920-inset(),top:41,bottom:1012,width:room(),height:971})};
 // This Zotero has no such method — an older build, or one that renamed it.
 view._resizeIframeImmediate=undefined;
 const win=view._iframeWindow;win.Event=f.win.Event;win.dispatchEvent=()=>{};

 await f.open();await new Promise(r=>setTimeout(r,1200));
 assert.equal(inset(),420,'the panel took its column');
 assert.equal(style.width,undefined,'the stale pin is gone, so the iframe is back on width:100%');
 f.press(f.byText('Close panel'));await new Promise(r=>setTimeout(r,1200));
 assert.equal(inset(),0,'the inset is back');
 assert.equal(style.width,undefined,'and nothing of ours was left pinned on it');
 f.stop();
});

test('패널이 열리면 본문이 좁아진 폭 안에서 가운데로 간다',async()=>{
 /* What the reader asked for, in their own words: the right panel slides out, the left column narrows
    by that much, "그 안에서 중간으로 가야지" — the paper goes to the middle of what is left.

    Bringing the zoom down is not centring, and it is not always available: a page wider than its column
    cannot be centred by pdf.js at all. The page carries margin:auto, which centres a page that FITS and
    does nothing for one that overflows; the reader is then shown whichever edge the horizontal scroll
    was at — the left one, with the rest of the line running off under the panel, which is what the
    reader called 가린다. At a named zoom there is no scale for this panel to bring down either, pdf.js
    owns that. So the middle of the page is put over the middle of the column by hand.

    A landscape figure page in a paper whose first page is portrait is exactly this: pdf.js fits the
    width of the page it was asked about and the wide one still runs over. */
 const f=fixture();
 Object.defineProperty(f.doc.documentElement,'clientWidth',{value:1920,configurable:true});
 const split=f.doc.querySelector('#split-view');split.style.setProperty('inset-inline-end','0px');
 const inset=()=>Number(String(split.style.getPropertyValue('inset-inline-end')).replace('px',''))||0;
 const room=()=>1920-171-inset();                                  // 171 px of reader sidebar, then the view
 split.getBoundingClientRect=()=>({left:171,right:1920-inset(),top:41,bottom:941,width:room(),height:900});
 const view=f.core._primaryView;
 view._container={get clientWidth(){return room();}};
 view._iframe={style:{width:'100%'},getBoundingClientRect:()=>({left:171,right:1920-inset(),top:41,bottom:941,width:room(),height:900})};
 view._resizeIframeImmediate=()=>{};
 const WIDE=2400;   // the landscape page, which overflows the column whatever the column is here
 const pv={currentScaleValue:'page-width',currentScale:1,container:{
  get clientWidth(){return room();},
  get scrollWidth(){return Math.max(room(),WIDE);},
  scrollLeft:0,
  querySelector:sel=>sel==='.page'?{getBoundingClientRect:()=>({left:0,right:WIDE,top:0,bottom:1000,width:WIDE,height:1000})}:null}};
 const win=view._iframeWindow;win.PDFViewerApplication={pdfViewer:pv};win.Event=f.win.Event;win.dispatchEvent=()=>{};

 await f.open();await new Promise(r=>setTimeout(r,1200));
 assert.equal(split.style.getPropertyValue('inset-inline-end'),'420px','the column gives up its 420');
 const over=pv.container.scrollWidth-pv.container.clientWidth;
 assert.ok(over>0,'this page still does not fit, which is the case centring is for');
 assert.equal(pv.container.scrollLeft,Math.round(over/2),
  `the paper sits in the middle of its column: ${pv.container.scrollLeft} of ${over}`);

 // Closing gives the column back, and the paper is put in the middle of the wider one.
 f.press(f.byText('Close panel'));await new Promise(r=>setTimeout(r,1200));
 assert.equal(split.style.getPropertyValue('inset-inline-end'),'0px');
 const back=pv.container.scrollWidth-pv.container.clientWidth;
 assert.equal(pv.container.scrollLeft,Math.round(back/2),'and in the middle of it again once it is back');
 f.stop();
});

test('가운데로 보내는 일은 이 패널이 폭을 바꿀 때만 한다 — 읽는 사람이 옆으로 밀어 둔 자리는 그대로',async()=>{
 /* A reader who has scrolled sideways to look at the right-hand edge of a figure has put the paper
    where they want it. Centring runs off a width of OURS changing, so a panel standing still never
    moves the paper: the scroll is the reader's, and only the column is this panel's. */
 const f=fixture();
 Object.defineProperty(f.doc.documentElement,'clientWidth',{value:1920,configurable:true});
 const split=f.doc.querySelector('#split-view');split.style.setProperty('inset-inline-end','0px');
 const view=f.core._primaryView;
 view._container={clientWidth:1377};
 view._iframe={style:{width:'100%'},getBoundingClientRect:()=>({left:171,right:1548,top:41,bottom:941,width:1377,height:900})};
 view._resizeIframeImmediate=()=>{};
 const pv={currentScaleValue:'page-width',currentScale:1,container:{clientWidth:1377,scrollWidth:2000,scrollLeft:0,
  querySelector:sel=>sel==='.page'?{getBoundingClientRect:()=>({left:0,right:1300,top:0,bottom:1000,width:1300,height:1000})}:null}};
 const win=view._iframeWindow;win.PDFViewerApplication={pdfViewer:pv};win.Event=f.win.Event;win.dispatchEvent=()=>{};
 await f.open();
 // Every pass of the settle this panel schedules has had its moment before the reader touches anything.
 await new Promise(r=>setTimeout(r,1400));
 pv.container.scrollLeft=640;
 await new Promise(r=>setTimeout(r,800));
 assert.equal(pv.container.scrollLeft,640,'nothing moved it: this panel changed no width');
 f.stop();
});

test('a narrow reader with the sidebar open keeps 360 px for the PDF: the panel narrows, folds to the rail, and comes back when there is room',async()=>{
 const f=fixture();const html=f.doc.documentElement,split=f.doc.querySelector('#split-view');
 let width=1000;Object.defineProperty(html,'clientWidth',{get:()=>width,configurable:true});
 split.getBoundingClientRect=()=>({left:240,right:width,top:41,bottom:800,width:width-240,height:759});
 await f.open();
 assert.equal(split.style.getPropertyValue('inset-inline-end'),'400px','1000 - 240 sidebar - 360 for the PDF');
 width=500;await f.sync();
 assert.equal(f.panel().getAttribute('data-collapsed'),'true','no room: the rail');assert.equal(split.style.getPropertyValue('inset-inline-end'),'48px');
 assert.notEqual(f.runtime.cache.readerAssist.collapsed,true,'not remembered as the user\'s choice');
 width=1400;await f.sync();
 assert.equal(f.panel().getAttribute('data-collapsed'),'false','room again: open as before');assert.equal(split.style.getPropertyValue('inset-inline-end'),'420px');
 f.stop();
});

test('Zotero\'s Read Aloud playing in another reader: the clash names it and stops that reader, not this one',async()=>{
 const f=fixture();await f.sync();
 const other=secondReader(f);f.Z.Reader._readers.push(other);f.service.sync(f.win,[f.reader,other],'t1');await settle(10);
 let stoppedA=0,stoppedB=0;
 f.reader._internalReader.toggleReadAloudPopup=open=>{if(open===false)stoppedA++;};
 other._internalReader._state.readAloudState={active:true,paused:false};
 other._internalReader.toggleReadAloudPopup=open=>{if(open===false){stoppedB++;other._internalReader._state.readAloudState={active:false,paused:false};}};
 await f.open();
 f.press(f.byText('Read body only'));await settle(20);
 const clash=f.panel().querySelector('.sc-ra-clash');assert.equal(clash.hidden,false);
 assert.match(clash.textContent,/Another read-aloud is playing\. Stop it and start\?/);
 f.press(f.byText('Stop and start'));await settle(20);
 assert.equal(stoppedB,1,'the reader that was playing');assert.equal(stoppedA,0,'not ours');
 assert.ok(f.synth.log.some(l=>l[0]==='speak'));
 f.stop();
});

test('Alt+double-click on a page the reader has turned 90° reads the sentence under the pointer; the split view\'s second pane works too',async()=>{
 const f=fixture();
 const live=ReaderAssist.viewportFor([0,0,612,792],90,{scale:1});
 const primary=f.reader._internalReader._primaryView._iframeWindow;
 primary.PDFViewerApplication={pdfViewer:{getPageView:()=>({viewport:live})}};
 await f.open();
 const page=f.viewDoc.querySelector('.page[data-page-number="3"]');
 page.getBoundingClientRect=()=>({left:0,top:0,width:live.width,height:live.height});
 // 'Kinetics were measured at 72 C.' is at [72,116,300,12] in the extraction's (unturned) page space.
 const [a,b,c,d,e,g]=live.transform,ux=100,uy=792-122;
 const at={x:a*ux+c*uy+e,y:b*ux+d*uy+g};
 const dbl=(doc,node,x,y)=>{const ev=new doc.defaultView.Event('dblclick',{bubbles:true});Object.assign(ev,{clientX:x,clientY:y,altKey:true});Object.defineProperty(ev,'target',{value:node});node.dispatchEvent(ev);};
 dbl(f.viewDoc,page,at.x,at.y);await settle(30);
 assert.equal(f.synth.log.filter(l=>l[0]==='speak').at(-1)?.[1],'Kinetics were measured at 72 degrees Celsius.');
 // the second pane of a split view
 const second=parseHTML('<html><body><div class="page" data-page-number="4"></div></body></html>');
 f.reader._internalReader._secondaryView={_iframeWindow:{document:second.document,PDFViewerApplication:{pdfViewer:{getPageView:()=>({viewport:ReaderAssist.viewportFor([0,0,612,792],0)})}}}};
 await f.sync();
 const p4=second.document.querySelector('.page');p4.getBoundingClientRect=()=>({left:0,top:0,width:612,height:792});
 f.synth.log.length=0;
 dbl(second.document,p4,100,106);await settle(30);
 assert.equal(f.synth.log.filter(l=>l[0]==='speak').at(-1)?.[1],'Variant M7 retained 80 percent activity after 30 minutes at 95 degrees Celsius.');
 f.stop();
});

test('stop() cancels the cache clean-up timer, and a timer that fires anyway does nothing',async()=>{
 const f=fixture();const timers=[];const cleared=[];
 const setT=f.win.setTimeout;f.win.setTimeout=(fn,ms)=>{if(ms===60000){timers.push(fn);return 'prune';}return setT(fn,ms);};
 const clearT=f.win.clearTimeout;f.win.clearTimeout=id=>{cleared.push(id);return clearT(id);};
 let listed=0;f.fileIO.getChildren=async()=>{listed++;return [];};
 await f.sync();assert.equal(timers.length,1);
 f.stop();
 assert.ok(cleared.includes('prune'),'the timer is cleared');
 timers[0]();await settle();assert.equal(listed,0,'and its callback does nothing after stop');
});
test('the cache is cleaned up a minute later also when the window of that reader has closed: the wait is on the plugin\'s own clock',async()=>{
 const f=fixture(),timers=[];f.runtime.clock={setTimeout:(fn,ms)=>{if(ms===60000)timers.push(fn);return timers.length;},clearTimeout(){}};
 const setT=f.win.setTimeout;f.win.setTimeout=(fn,ms)=>{assert.notEqual(ms,60000);return setT(fn,ms);};
 let listed=0;f.fileIO.getChildren=async()=>{listed++;return [];};
 await f.sync();assert.equal(timers.length,1);timers[0]();await settle();assert.equal(listed,1);
 f.stop();
});
test('a drag on the panel edge ends when the pointer capture is lost or the window blurs',async()=>{
 const f=fixture();Object.defineProperty(f.doc.documentElement,'clientWidth',{value:1200,configurable:true});
 await f.open();
 const handle=f.panel().querySelector('.sc-ra-resizer'),split=f.doc.querySelector('#split-view');
 const fire=(node,type,props={})=>{const e=new f.win.Event(type,{bubbles:true});Object.assign(e,props);node.dispatchEvent(e);};
 fire(handle,'pointerdown',{button:0,clientX:800,pointerId:1});fire(handle,'pointermove',{clientX:780});
 assert.equal(split.style.getPropertyValue('inset-inline-end'),'440px');
 fire(handle,'lostpointercapture',{pointerId:1});fire(handle,'pointermove',{clientX:700});
 assert.equal(split.style.getPropertyValue('inset-inline-end'),'440px','no drag after the capture is gone');
 fire(handle,'pointerdown',{button:0,clientX:800,pointerId:2});fire(f.win,'blur');fire(handle,'pointermove',{clientX:700});
 assert.equal(split.style.getPropertyValue('inset-inline-end'),'440px','no drag after a blur');
 f.stop();
});

test('the probe and the live check never touch a cache file\'s time, and audio that was already playing is not blamed on the probe',async()=>{
 const f=fixture();const touched=[];f.fileIO.setModificationTime=async p=>{touched.push(p);};
 f.fileIO.files.set(f.folder+'1-ATT.state.json',JSON.stringify({v:1,summary:{},chat:[],tr:{}}));
 f.reader._internalReader._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:{numPages:1,getPage:async()=>({view:[0,0,612,792],rotate:0,
  async getTextContent(){return {items:[{str:'We study polymerases.',transform:[10,0,0,10,72,680],width:200,height:10,fontName:'f2'}],styles:{}};},async getOperatorList(){return {};},commonObjs:{has:()=>true,get:()=>null}})}};
 const out=await f.service.probe(f.reader);await settle(10);
 assert.deepEqual(touched,[],'probe on a reader without a panel');
 f.stop();
 const g=fixture();const t2=[];g.fileIO.setModificationTime=async p=>{t2.push(p);};
 const handle=g.service.diagnose(g.reader,{fresh:false});await handle.ready();await settle(10);
 assert.deepEqual(t2,[],'the live check on the user\'s reader');handle.release();g.stop();
 // already playing before the probe
 const h=fixture();await h.sync();h.press(h.container.querySelectorAll('button')[1]);await settle(20);h.synth.begin();await settle();
 assert.equal(h.sessionOf().player.state().status,'playing');
 const again=await h.service.probe(h.reader);
 assert.doesNotMatch(again.problems.join(' '),/probe started audio/);
 h.stop();void out;
});

test('wording: skipped content, the figure chip, and the plain-text banner',async()=>{
 const f=fixture();await f.open();
 assert.match(f.panel().querySelector('.sc-ra-why summary').textContent,/^Skipped content$/);
 assert.ok([...f.panel().querySelectorAll('.sc-ra-chip')].some(b=>b.textContent.trim()==='Explain the current figure'));
 assert.match(f.panel().querySelector('.sc-ra-banner').textContent,/Using the plain text Zotero extracted/);
 assert.doesNotMatch(fs.readFileSync(new URL('../src/reader-assist.js',import.meta.url),'utf8'),/이라 무료|무료\)|\(free\)|so free/,'a model on this Mac is not called free');
 f.stop();
});

/* ---- 0.59.24 live check: Xray wrappers and listener options ------------------------------------
   In Zotero, reader._internalReader is a waived content object, so the viewer document reached through it is
   content: a chrome options dictionary handed to its addEventListener cannot be read there (capture comes out
   false), while what a chrome await gets back from a content promise is an Xray that hides pdf.js's methods. */
function xray(real){return {wrappedJSObject:real};}         // methods and fields visible only once waived
function contentTarget(doc){
 // a content document: an options object from chrome reads as opaque, so only a boolean capture is honoured
 const reg=new Set();const key=(t,fn,c)=>t+'|'+c+'|'+(fn.__id||(fn.__id=Math.random()));
 const add=doc.addEventListener.bind(doc),remove=doc.removeEventListener.bind(doc);
 doc.addEventListener=(t,fn,o)=>{const c=o===true;reg.add(key(t,fn,c));add(t,fn,c);};
 doc.removeEventListener=(t,fn,o)=>{const c=o===true;reg.delete(key(t,fn,c));remove(t,fn,c);};
 return reg;
}
test('pdf.js reached through Xray wrappers: pages, text and fonts are read once waived, and copied into plain objects',async()=>{
 const f=fixture({structCache:false});
 const realPage={view:[0,0,612,792],rotate:0,
  getTextContent:async()=>xray({items:[{str:'We study polymerases. They are useful.',transform:[10,0,0,10,72,680],width:200,height:10,fontName:'f2'}],styles:{f2:{fontFamily:'serif'}}}),
  getOperatorList:async()=>({}),commonObjs:xray({has:()=>true,get:()=>xray({name:'Serif-Bold',bold:true})})};
 const page={wrappedJSObject:realPage};                       // no getTextContent until waived
 f.reader._internalReader._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:{numPages:1,getPage:async()=>page}};
 const handle=f.service.diagnose(f.reader,{fresh:true});
 const got=await handle.readPages([1]);
 assert.equal(got.pages.length,1);assert.equal(got.fonts.named,1,'the font was named through commonObjs');
 const out=await f.service.probe(f.reader);
 assert.equal(out.extraction.fallback,false,out.extraction.error);assert.ok(out.extraction.sentences>0);
 handle.release();f.stop();
});
test('every listener on the reader and viewer documents is removed on destroy, also where a content document ignores a chrome options object',async()=>{
 const f=fixture();
 const view=contentTarget(f.viewDoc),readerDoc=contentTarget(f.doc);
 const second=parseHTML('<html><body></body></html>').document;const sreg=contentTarget(second);
 f.reader._internalReader._secondaryView={_iframeWindow:{document:second}};
 await f.open();
 assert.ok(view.size>=5&&readerDoc.size>=6&&sreg.size>=5,`${view.size}/${readerDoc.size}/${sreg.size} registered`);
 f.stop();
 assert.deepEqual([...view],[],'viewer document');assert.deepEqual([...readerDoc],[],'reader document');assert.deepEqual([...sreg],[],'second pane');
});

/* ---- round 1 (2026-10-06): everyday convenience ------------------------------------------------- */
const keyDown=(f,target,code,props={})=>{
 const win=target.ownerDocument&&target.ownerDocument.defaultView||f.win;
 const e=new (win.Event||f.win.Event)('keydown',{bubbles:true,cancelable:true});
 Object.assign(e,{code,key:props.key||'˚',altKey:true,shiftKey:true,ctrlKey:false,metaKey:false,repeat:false,isComposing:false,...props});
 target.dispatchEvent(e);return e;
};
const spoken=f=>f.synth.log.filter(l=>l[0]==='speak').map(l=>l[1]);

test('keys: Option+Shift+K plays and pauses from the PDF with the panel closed, J and L step a sentence once playing; nothing in a text box, and no key Zotero uses',async()=>{
 const f=fixture();await f.sync();
 const page=f.viewDoc.querySelector('.page[data-page-number="3"]');
 let e=keyDown(f,page,'KeyL');await settle(10);
 assert.deepEqual(spoken(f),[],'the sentence keys wait for the player');assert.equal(e.defaultPrevented,false);
 e=keyDown(f,page,'KeyK');await settle(20);
 assert.equal(e.defaultPrevented,true,'taken, so nothing else acts on it');
 assert.deepEqual(spoken(f),['Libraries were screened by compartmentalised self-replication.'],'from the page on screen, like the toolbar ▶');
 assert.equal(f.panel().hidden,true,'the panel stays closed');
 f.synth.begin();await settle();
 keyDown(f,page,'KeyL');await settle(10);assert.equal(spoken(f).at(-1),'Kinetics were measured at 72 degrees Celsius.');
 keyDown(f,page,'KeyJ');await settle(10);assert.equal(spoken(f).at(-1),'Libraries were screened by compartmentalised self-replication.');
 f.synth.begin();await settle();
 keyDown(f,f.doc.body,'KeyK');await settle(10);
 assert.equal(f.sessionOf().player.state().status,'paused','heard on the reader document too');
 // The question box is typing, whatever the modifiers.
 await f.open();const input=f.panel().querySelector('.sc-ra-input');
 e=keyDown(f,input,'KeyK');await settle(10);assert.equal(e.defaultPrevented,false);assert.equal(f.sessionOf().player.state().status,'paused');
 // Zotero's keys stay Zotero's: R/L, H, S, digits, Space and Alt+arrows, Cmd/Ctrl chords.
 const target={nodeName:'DIV',getAttribute:()=>null};
 const of=props=>ReaderAssist.shortcutOf({target,altKey:false,shiftKey:false,ctrlKey:false,metaKey:false,...props});
 for(const props of [{code:'KeyR',key:'r'},{code:'KeyL',key:'l'},{code:'Space',key:' '},{code:'KeyK',altKey:true},{code:'KeyK',shiftKey:true},{code:'ArrowLeft',altKey:true},{code:'ArrowRight',altKey:true,shiftKey:true},{code:'KeyK',altKey:true,shiftKey:true,metaKey:true},{code:'KeyK',altKey:true,shiftKey:true,ctrlKey:true},{code:'KeyK',altKey:true,shiftKey:true,isComposing:true},{code:'KeyK',altKey:true,shiftKey:true,repeat:true}])assert.equal(of(props),null,JSON.stringify(props));
 assert.equal(of({code:'KeyK',altKey:true,shiftKey:true}),'toggle');assert.equal(of({code:'KeyJ',altKey:true,shiftKey:true}),'prev');assert.equal(of({code:'KeyL',altKey:true,shiftKey:true}),'next');
 assert.equal(ReaderAssist.shortcutOf({code:'KeyK',altKey:true,shiftKey:true,target:{nodeName:'INPUT',getAttribute:()=>null}}),null);
 // Said where people look: the buttons' tooltips and the sentence list.
 assert.match(f.byText('Next sentence').title,/\(⌥⇧L\)$/);assert.equal(f.byText('Next sentence').getAttribute('aria-keyshortcuts'),'Alt+Shift+L','the ARIA form of the same key');
 f.press(f.panel().querySelector('[data-tab="listen"]'));await settle();
 assert.match(f.panel().querySelector('.sc-ra-listen .sc-ra-note').textContent,/Keys: ⌥⇧K play or pause, ⌥⇧J back a sentence, ⌥⇧L forward a sentence\./);
 f.stop();
 assert.equal(keyDown(f,page,'KeyK').defaultPrevented,false,'gone with the panel');
});

test('which account answered: ChatGPT standing in for Claude is said on the summary and on the answer, and nothing is said when a ChatGPT model was the one chosen',async()=>{
 const f=fixture();
 const real=f.runtime.assist;let provider='claude';
 f.runtime.assist={...real,available:()=>true,status:()=>({available:true,source:'bridge',provider,label:'x'})};
 await f.open();
 assert.match(f.panel().querySelector('.sc-ra-summary .sc-ra-note').textContent,/^Nothing is sent until you press it · Claude account \(this computer\)\./);
 provider='codex';f.aiReplies.push('## Summary\nShort.');
 f.press(f.byText('Make summary'));await settle(20);
 const note=f.panel().querySelector('.sc-ra-summary .sc-ra-note').textContent;
 assert.match(note,/^ChatGPT account \(this computer\) · /);assert.match(note,/Claude could not answer, so the ChatGPT account answered instead/);
 f.aiReplies.push('By ChatGPT.');typeText(f,'Who?');f.press(f.byText('Send'));await settle(20);
 assert.match(f.panel().querySelector('.sc-ra-msg-assistant .sc-ra-msg-by').textContent,/ChatGPT account answered instead/);
 provider='claude';f.aiReplies.push('By Claude.');typeText(f,'And now?');f.press(f.byText('Send'));await settle(20);
 const answers=f.panel().querySelectorAll('.sc-ra-msg-assistant');
 assert.equal(answers[1].querySelector('.sc-ra-msg-by'),null,'Claude answering is the ordinary case: nothing extra');
 assert.equal(f.sessionOf().data.chat[1].by,'codex','kept with the answer');
 f.stop();
 // Asked of a ChatGPT model, ChatGPT answers as asked: the account is named, and nobody stood in for anybody.
 for(const [aiLocalModel,aiEffort] of [['gpt-6.3-astra','auto'],['gpt-6.3-astra','max'],['chatgpt','auto'],['o4-mini','low']]){
  const g=fixture({bridge:{version:'1.5.0'},prefs:{aiEndpoint:'',aiModel:'',aiKey:'',aiLocalModel,aiEffort}}),name=aiLocalModel+' '+aiEffort;
  await g.runtime.assist.refresh();g.runtime.assist={...g.runtime.assist,status:()=>({available:true,source:'bridge',provider:'codex',label:'x'})};
  await g.open();
  g.aiReplies.push('## Summary\nShort.');g.press(g.byText('Make summary'));await settle(30);
  const told=g.panel().querySelector('.sc-ra-summary .sc-ra-note').textContent;
  assert.match(told,/^ChatGPT account \(this computer\) · /,name);assert.doesNotMatch(told,/answered instead/,name);
  g.aiReplies.push('By ChatGPT.');typeText(g,'Who?');g.press(g.byText('Send'));await settle(30);
  assert.equal(g.sessionOf().data.chat[1].by,'codex',name);
  assert.equal(g.panel().querySelector('.sc-ra-msg-by'),null,name);
  // The card over the page too.
  await selectWords(g,g.panel().querySelector('.sc-ra-msg-assistant .sc-ra-md'),'ChatGPT');
  g.aiReplies.push('An assistant.');g.press(menuLine(g,'explain'));await settle(30);
  assert.match(g.doc.querySelector('.sc-ra-inline').textContent,/An assistant\./,name);
  assert.equal(g.doc.querySelector('.sc-ra-inline .sc-ra-msg-by'),null,name);
  // Claude chosen from here on, and ChatGPT answering: said again, under that answer only.
  Object.assign(g.allPrefs,{aiLocalModel:'sonnet',aiEffort:'auto'});
  g.aiReplies.push('Standing in.');typeText(g,'And now?');g.press(g.byText('Send'));await settle(30);
  assert.deepEqual([...g.panel().querySelectorAll('.sc-ra-msg-assistant')].map(n=>!!n.querySelector('.sc-ra-msg-by')),[false,true],name);
  g.stop();
 }
});

test('long answers: an older one folds with "Show more", the newest stays open; an answer or the summary goes into a child note, escaped',async()=>{
 const f=fixture();await f.open();
 const long=n=>'## Point '+n+'\n- **'+n+'** <b>not markup</b>\n'+('word '.repeat(220));
 for(const n of [1,2]){f.aiReplies.push(long(n));typeText(f,'Question '+n);f.press(f.byText('Send'));await settle(20);}
 let answers=f.panel().querySelectorAll('.sc-ra-msg-assistant');
 assert.equal(answers[0].getAttribute('data-folded'),'true');assert.equal(answers[1].getAttribute('data-folded'),'false');
 const more=[...answers[0].querySelectorAll('button')].find(b=>b.textContent==='Show more');assert.ok(more);assert.equal(more.getAttribute('data-safe'),'view');
 assert.equal(more.getAttribute('tabindex'),'-1','a folded answer keeps its Show more in reach of Tab (only the AI tab\'s rows fold their buttons away)');
 f.press(more);await settle();
 assert.equal(answers[0].getAttribute('data-folded'),'false');assert.equal(more.textContent,'Show less');
 f.aiReplies.push('Short.');typeText(f,'Question 3');f.press(f.byText('Send'));await settle(20);
 answers=f.panel().querySelectorAll('.sc-ra-msg-assistant');
 assert.equal(answers[0].getAttribute('data-folded'),'false','unfolded by hand stays unfolded');assert.equal(answers[1].getAttribute('data-folded'),'true','the one that is no longer newest folds');
 assert.equal(answers[2].hasAttribute('data-folded'),false,'a short answer has nothing to fold');
 const save=answers[1].querySelector('[data-writes="note"]');assert.ok(save);assert.equal(save.getAttribute('aria-label'),'Save as a child note');
 f.press(save);await settle(10);
 assert.equal(f.notes.length,1);assert.equal(f.notes[0].id,10,'a child of the paper');
 const html=f.notes[0].html;
 assert.match(html,/^<div><h1>AI answer — Thermostable polymerase evolution<\/h1><p><strong>Q\.<\/strong> Question 2<\/p><h2>Point 2<\/h2><ul><li><strong>2<\/strong> &lt;b&gt;not markup&lt;\/b&gt;<\/li><\/ul>/);
 assert.match(html,/<p><em>m1 · \d{4}-\d\d-\d\d<\/em><\/p><\/div>$/,'the model it was asked of, and the date');
 f.aiReplies.push('## Summary\nIt works.');f.press(f.byText('Make summary'));await settle(20);
 f.press(f.panel().querySelector('.sc-ra-summary [data-writes="note"]'));await settle(10);
 assert.match(f.notes[1].html,/^<div><h1>AI summary — Thermostable polymerase evolution<\/h1><h2>Summary<\/h2><p>It works\.<\/p>/);
 assert.match(f.panel().querySelector('.sc-ra-status').textContent,/Saved as a child note/);
 f.stop();
});

test('the conversation runs on in the panel\'s own scroll: a question sent comes to the top with room for its answer, and a streaming answer leaves the panel where the reader put it',async()=>{
 const f=fixture();await f.open();
 const body=f.panel().querySelector('.sc-ra-body'),room=f.panel().querySelector('.sc-ra-chat-room'),list=f.panel().querySelector('.sc-ra-messages');
 assert.equal(list.closest('.sc-ra-body'),body,'the messages are in the panel\'s scroller');
 assert.equal(room.parentNode.lastElementChild,room,'the room is the last thing in the tab');
 // A browser's layout: the tab is `tall` without the room, the panel shows 500, and message n starts 600 + 100n down the tab.
 let tall=1000;
 Object.defineProperty(body,'scrollHeight',{get:()=>tall+(room.hidden?0:Number.parseFloat(room.style.height)||0),configurable:true});
 Object.defineProperty(body,'clientHeight',{get:()=>500,configurable:true});
 const proto=f.win.HTMLElement.prototype,own=Object.prototype.hasOwnProperty.call(proto,'getBoundingClientRect'),real=proto.getBoundingClientRect;
 proto.getBoundingClientRect=function(){
  if(this===body)return {top:0,bottom:500,left:0,right:300,width:300,height:500};
  const at=this.getAttribute('data-index');
  if(at!==null&&this.classList.contains('sc-ra-msg')){const top=600+100*Number(at)-(Number(body.scrollTop)||0);return {top,bottom:top+60,left:0,right:300,width:300,height:60};}
  return {top:0,bottom:0,left:0,right:0,width:0,height:0};
 };
 try{
  f.aiReplies.push('Answer 1');typeText(f,'Question 1');f.press(f.byText('Send'));await settle(20);
  // Question 1 (message 0) is 600 down: 8px under the panel's top is scrollTop 592, which a tab 1000 tall cannot reach in 500.
  assert.equal(room.hidden,false,'room is made after the conversation');
  assert.equal(room.style.height,'92px','just enough: 600 - 8 + 500 - 1000');
  assert.equal(body.scrollTop,592,'the question is at the top of the panel');
  let deltas=null;
  f.aiReplies.push(options=>new Promise(resolve=>{
   const listeners={};const xhr={readyState:3,responseText:'',getResponseHeader:()=> 'text/event-stream',addEventListener:(n,fn)=>(listeners[n]||=[]).push(fn)};
   options.requestObserver(xhr);
   deltas={push(text){xhr.responseText+='data: '+JSON.stringify({choices:[{delta:{content:text}}]})+'\n\n';for(const fn of listeners.progress||[])fn();},
    end(){xhr.responseText+='data: [DONE]\n\n';resolve({status:200,responseText:xhr.responseText,getResponseHeader:()=> 'text/event-stream'});}};
  }));
  typeText(f,'Question 2');f.press(f.byText('Send'));await settle(10);
  assert.equal(body.scrollTop,792,'the next question (message 2) comes to the top');
  body.scrollTop=780;                       // reading the start of the answer
  tall=1250;                                // which grows
  deltas.push('The first part. ');await new Promise(r=>setTimeout(r,120));
  deltas.push('More and more. ');await new Promise(r=>setTimeout(r,120));
  deltas.end();await settle(20);
  assert.match(f.panel().querySelectorAll('.sc-ra-msg-assistant')[1].textContent,/The first part\. More and more\./);
  assert.equal(body.scrollTop,780,'left where the reader is');
  assert.equal(room.style.height,'42px','the room shrinks as the answer fills the panel: 800 - 8 + 500 - 1250');
  tall=1400;await settle(2);f.press(f.byText('Clear conversation'));await settle(10);
  assert.equal(room.hidden,true,'a cleared conversation needs no room');
 }finally{if(own)proto.getBoundingClientRect=real;else delete proto.getBoundingClientRect;}
 f.stop();
});

test('a question asked while an answer streams waits in sight, and goes out by itself the moment that answer ends',async()=>{
 const f=fixture();await f.open();
 let release;f.aiReplies.push(()=>new Promise(r=>{release=()=>r({status:200,response:{choices:[{message:{content:'First answer.'}}]}});}));
 f.aiReplies.push('Second answer.');
 const input=inputOf(f);
 typeText(f,'First?');f.press(f.byText('Send'));await settle(10);
 typeText(f,'A follow-up I typed meanwhile');
 const e=new f.win.Event('keydown',{bubbles:true,cancelable:true});Object.assign(e,{key:'Enter'});input.dispatchEvent(e);await settle(10);
 assert.equal(input.textContent,'','the box empties, as it does for any question');
 assert.match(f.panel().querySelector('.sc-ra-queued').textContent,/A follow-up I typed meanwhile/,'and the waiting question is on screen');
 assert.equal(f.requests.filter(r=>r.body).length,1,'nothing is sent while the first answer runs');
 release();await settle(40);
 const bodies=f.requests.filter(r=>r.body);
 assert.equal(bodies.length,2,'it went out by itself');
 assert.equal(bodies.at(-1).body.messages.at(-1).content,'A follow-up I typed meanwhile');
 assert.equal(f.panel().querySelector('.sc-ra-queued').hidden,true,'and stops waiting');
 assert.match(f.panel().textContent,/Second answer\./);
 f.stop();
});

test('the waiting question can be dropped, and it is never sent',async()=>{
 const f=fixture();await f.open();
 let release;f.aiReplies.push(()=>new Promise(r=>{release=()=>r({status:200,response:{choices:[{message:{content:'Done.'}}]}});}));
 typeText(f,'First?');f.press(f.byText('Send'));await settle(10);
 typeText(f,'Waiting one');f.press(f.byText('Send'));await settle(10);
 assert.match(f.panel().querySelector('.sc-ra-queued').textContent,/Waiting one/);
 f.press(f.byText('Cancel the waiting question'));await settle(5);
 assert.equal(f.panel().querySelector('.sc-ra-queued').hidden,true,'dropped');
 release();await settle(30);
 assert.equal(f.requests.filter(r=>r.body).length,1,'the dropped question was never sent');
 f.stop();
});

test('Stop ends the answer and holds back the question waiting behind it, and is never where Send is',async()=>{
 const f=fixture();await f.open();
 f.aiReplies.push(options=>new Promise(r=>{options.cancellerReceiver(()=>r({status:0,response:null}));}));
 const send=f.byText('Send'),stop=chatStop(f);
 assert.ok(send.closest('.sc-ra-composer'),'Send is beside the box');
 assert.equal(stop.closest('.sc-ra-composer'),null,'Stop is not, so a second click cannot cancel what was just asked');
 assert.ok(stop.closest('.sc-ra-busy'),'Stop is on the line over the box that says an answer is being written');
 assert.equal(f.panel().querySelector('.sc-ra-busy').hidden,true,'a line shown only while one is');
 typeText(f,'First?');f.press(send);await settle(10);
 assert.equal(f.panel().querySelector('.sc-ra-busy').hidden,false);
 assert.match(f.panel().querySelector('.sc-ra-busy').textContent,/Writing the answer/);
 assert.equal(f.byText('Send').hidden,false,'Send keeps its place while an answer runs');
 assert.equal(chatStop(f).hidden,false);
 typeText(f,'Waiting one');f.press(f.byText('Send'));await settle(10);
 assert.match(f.panel().querySelector('.sc-ra-queued').textContent,/Waiting one/);
 const head=()=>f.panel().querySelector('.sc-ra-status').textContent;
 assert.equal(head(),'It will be sent as soon as the answer finishes.');
 f.press(chatStop(f));await settle(30);
 assert.equal(f.requests.filter(r=>r.body).length,1,'nothing was sent after Stop');
 assert.equal(head(),'','and the panel no longer says that it will be');
 const row=f.panel().querySelector('.sc-ra-queued');
 assert.equal(row.hidden,false,'what was typed is still there');assert.equal(row.querySelector('.sc-ra-queued-text').textContent,'Not sent: Waiting one');
 assert.equal(inputOf(f).textContent,'First?','and so is the question that was stopped, in the box');
 f.aiReplies.push('An answer.');f.press(f.byText('Send now',row));await settle(30);
 assert.equal(f.requests.filter(r=>r.body).at(-1).body.messages.at(-1).content,'Waiting one');
 assert.equal(row.hidden,true);assert.equal(inputOf(f).textContent,'First?');
 f.stop();
});

test('Send is dead while the box is empty, and it looks dead',async()=>{
 const f=fixture();await f.open();
 assert.equal(f.byText('Send').disabled,true,'nothing to send');
 typeText(f,'   ');assert.equal(f.byText('Send').disabled,true,'spaces are not a question');
 typeText(f,'Why 95 C?');assert.equal(f.byText('Send').disabled,false);
 f.aiReplies.push('Because of M7.');f.press(f.byText('Send'));await settle(20);
 assert.equal(f.byText('Send').disabled,true,'empty again once it has gone');
 f.stop();
});

test('the question box is at the foot of the panel, under its scroller and only with the AI tab: the quick questions, a notice, the box with the model and Send, and what Enter does',async()=>{
 const f=fixture();await f.open();
 const bar=f.panel().querySelector('.sc-ra-askbar'),body=f.panel().querySelector('.sc-ra-body'),main=body.parentNode;
 assert.equal(bar.parentNode,main,'beside the scroller');
 assert.ok([...main.children].indexOf(bar)>[...main.children].indexOf(body),'under it');
 assert.equal(f.panel().querySelector('.sc-ra-chat .sc-ra-composer'),null,'and no longer in the conversation\'s card');
 // And last, hidden, the line that stands there while exchanges of the conversation are picked to go.
 assert.deepEqual([...bar.children].map(n=>n.getAttribute('class')),['sc-ra-ask-state','sc-ra-chips','sc-ra-note','sc-ra-composer','sc-ra-hint','sc-ra-selbar']);
 assert.equal(bar.querySelector('.sc-ra-selbar').hidden,true);
 const box=bar.querySelector('.sc-ra-composer');
 assert.ok(box.querySelector(':scope > .sc-ra-input'),'the words');
 assert.deepEqual([...box.querySelector('.sc-ra-composer-bar').children].map(n=>n.getAttribute('class').split(' ').pop()),['sc-ra-model','sc-ra-only','sc-ra-send'],'then the model at the left, and at the right the button for what it is about, and Send');
 assert.equal(bar.querySelectorAll('.sc-ra-chips .sc-ra-chip').length,5,'the quick questions the cards above do not answer');
 assert.equal(bar.querySelector('.sc-ra-hint').textContent,'Enter sends · Shift+Enter new line · Check answers in the paper');
 assert.equal(bar.hidden,false,'shown with the AI tab');
 f.press(f.panel().querySelector('[data-tab="marks"]'));await settle();
 assert.equal(bar.hidden,true,'and only with it');
 f.press(f.panel().querySelector('[data-tab="ask"]'));await settle();
 assert.equal(bar.hidden,false);
 // A question opens a folded conversation, so its answer is where it can be read.
 f.press(f.panel().querySelector('.sc-ra-chat .sc-ra-fold-btn'));await settle();
 assert.equal(f.panel().querySelector('.sc-ra-chat').getAttribute('data-folded'),'true');
 f.aiReplies.push('Because of M7.');typeText(f,'Why?');f.press(f.byText('Send'));await settle(20);
 assert.equal(f.panel().querySelector('.sc-ra-chat').getAttribute('data-folded'),'false');
 assert.match(f.panel().querySelector('.sc-ra-messages').textContent,/Because of M7\./);
 f.stop();
});

// 이 논문만, the button beside Send: pressed (a question is about this paper) or not (일반 대화).
const paperOnly=f=>f.panel().querySelector('.sc-ra-askbar .sc-ra-only'),isPaper=f=>paperOnly(f).getAttribute('aria-pressed')==='true';

test('이 논문만 pressed off is 일반 대화: nothing of the paper goes with the question, the quick questions step aside, page numbers go nowhere, and each conversation goes on from its own turns; the button follows what is asked and is kept with the paper',async()=>{
 const f=fixture();await f.open();
 const bar=f.panel().querySelector('.sc-ra-askbar'),input=bar.querySelector('.sc-ra-input'),flip=async()=>{f.press(paperOnly(f));await settle();};
 assert.equal(bar.querySelectorAll('.sc-ra-composer-bar [aria-pressed]').length,1,'one button');assert.equal(paperOnly(f).children.length,0,'its name and nothing else');
 assert.equal(paperOnly(f).textContent,'Paper only');assert.equal(isPaper(f),true,'a paper starts on itself');assert.match(paperOnly(f).title,/^On: /);
 assert.deepEqual(ReaderAssist.unmarkedButtons(bar),[]);
 assert.equal(input.getAttribute('data-placeholder'),'Ask about this paper');
 const sent=()=>f.requests.filter(r=>r.body).map(r=>r.body.messages),ask=async(text,reply)=>{f.aiReplies.push(reply);typeText(f,text);f.press(f.byText('Send'));await settle(30);};
 await ask('Why M7?','It is stable (Results, p. 2).\n\nFOLLOW-UPS: How stable is it? | What limits it?');
 assert.match(sent()[0][0].content,/EXCERPTS:/);
 // General: the box and the line under it say so.
 await flip();
 assert.equal(isPaper(f),false);assert.match(paperOnly(f).title,/^Off: a general conversation\./);assert.equal(input.getAttribute('data-placeholder'),'Ask anything');
 assert.equal(bar.querySelector('.sc-ra-chips').hidden,true,'the quick questions are all about the paper');
 assert.match(bar.querySelector('.sc-ra-hint').textContent,/Nothing of this paper is sent$/);
 await ask('What is a COVID test kit?','A lateral flow test (see a textbook, p. 2).\n\nFOLLOW-UPS: How accurate is it? | How is it stored?');
 const [rules,...turns]=sent()[1];
 assert.equal(rules.role,'system');assert.doesNotMatch(rules.content,/EXCERPT|SUMMARY OF THE PAPER|looking at page|ONE paper/);
 assert.deepEqual(turns,[{role:'user',content:'What is a COVID test kit?'}],'the paper\'s turns stay out of it');
 // In the conversation: a line where it turns, and no page of this paper to go to.
 const list=f.panel().querySelector('.sc-ra-messages');
 assert.deepEqual([...list.children].filter(n=>!n.classList.contains('sc-ra-ask-actions')).map(n=>n.classList.contains('sc-ra-turn')?'['+n.textContent+']':n.querySelector('.sc-ra-md').textContent.slice(0,12)),['Why M7?','It is stable','[General]','What is a CO','A lateral fl']);
 const answers=[...list.querySelectorAll('.sc-ra-msg-assistant')];
 assert.equal(answers[0].querySelectorAll('.sc-ra-cite').length,1);assert.equal(answers[1].querySelectorAll('.sc-ra-cite').length,0);
 // A follow-up goes the way of its answer, whatever the button says by then, and the button goes with it.
 await flip();assert.equal(isPaper(f),true);assert.equal(bar.querySelector('.sc-ra-chips').hidden,false);
 f.aiReplies.push('About 80 to 90 per cent.');
 f.press([...list.querySelectorAll('.sc-ra-followups .sc-ra-chip')].find(b=>/How accurate/.test(b.textContent)));await settle(30);
 assert.equal(isPaper(f),false);assert.doesNotMatch(sent()[2][0].content,/EXCERPT/);
 assert.deepEqual(sent()[2].slice(1).map(m=>m.role+': '+m.content.slice(0,24)),['user: What is a COVID test kit','assistant: A lateral flow test (see','user: How accurate is it?']);
 // Back to the paper: its own turns only.
 await flip();await ask('And its limits?','Heat (Results, p. 1).');
 assert.deepEqual(sent()[3].slice(1).map(m=>m.content.slice(0,14)),['Why M7?','It is stable (','And its limits']);
 assert.deepEqual([...list.querySelectorAll('.sc-ra-turn')].map(n=>n.textContent),['General','This paper']);
 // Kept: which questions were general, and how the button stood.
 await flip();
 const saved=f.sessionOf().data;
 assert.equal(saved.chatMode,'general');assert.deepEqual(saved.chat.map(m=>m.mode||'paper'),['paper','paper','general','general','general','general','paper','paper']);
 // Notes and memos of a general answer say it was not read from the paper.
 const told=[...list.querySelectorAll('.sc-ra-msg-assistant')].map(n=>n.querySelector('[data-writes="memo"]'));
 f.press(told[1]);await settle(20);f.press(told[0]);await settle(20);
 assert.deepEqual(f.memoCalls.map(c=>/--- (.*?) · \d{4}-\d\d-\d\d ---/.exec(c.text.slice(c.base.length))[1]),['AI answer (general)','AI answer']);
 f.stop();
});

test('a question typed while an answer is written waits with the conversation it was typed for',async()=>{
 const f=fixture();await f.open();
 const sent=()=>f.requests.filter(r=>r.body).map(r=>r.body.messages);
 f.press(paperOnly(f));await settle();
 let release;f.aiReplies.push(()=>new Promise(r=>{release=()=>r({status:200,response:{choices:[{message:{content:'First.'}}]}});}),'Second.');
 typeText(f,'One?');f.press(f.byText('Send'));await settle(10);
 typeText(f,'Two?');f.press(f.byText('Send'));await settle(10);
 f.press(paperOnly(f));await settle(10);release();await settle(60);
 assert.equal(sent().length,2);assert.doesNotMatch(sent()[1][0].content,/EXCERPT/,'typed as a general question');
 assert.deepEqual(f.sessionOf().data.chat.map(m=>m.mode),['general','general','general','general']);
 assert.equal(isPaper(f),true,'the button stays as the reader left it');
 f.stop();
});

/* Words of the panel selected, as a drag leaves them: linkedom has no selection, so the page is given one that holds
   the part of a text (from `words` to its end). Returns what the menu then offers. */
async function selectWords(f,node,words){
 const all=n=>[...n.childNodes].flatMap(c=>c.nodeType===3?[c]:c.nodeType===1?all(c):[]),text=all(node).find(t=>t.data.includes(words));
 assert.ok(text,'“'+words+'” stands there');
 const at=text.data.indexOf(words),fire=type=>text.parentNode.dispatchEvent(Object.assign(new f.win.Event(type,{bubbles:true,cancelable:true}),{button:0,clientX:900,clientY:300}));
 let ranges=[];
 f.doc.getSelection=()=>({get isCollapsed(){return !ranges.length;},get rangeCount(){return ranges.length;},getRangeAt:i=>ranges[i],removeAllRanges(){ranges=[];},addRange(r){ranges=[r];}});
 f.doc.createRange=()=>({setStart(){},setEnd(){},toString:()=>''});
 fire('pointerdown');
 ranges=[{startContainer:text,startOffset:at,endContainer:text,endOffset:at+words.length,getClientRects:()=>[{left:850,right:950,top:290,bottom:306,width:100,height:16}],intersectsNode:n=>n.contains(text),toString:()=>words}];
 fire('mouseup');await new Promise(r=>setTimeout(r,2));await settle();
 return f.doc.querySelector('.sc-tm');
}
const menuLines=menu=>[...menu.querySelectorAll('button')].map(b=>b.getAttribute('data-do'));
const menuLine=(f,id)=>f.doc.querySelector('.sc-tm [data-do="'+id+'"]');

test('words of an answer selected: the menu the page\'s selection gets, its lines answered in the card, copied, put in the memo and kept as a note, and asked about over the question box',async()=>{
 const f=fixture();await f.open();
 const sent=()=>f.requests.filter(r=>r.body).map(r=>r.body.messages),answer=()=>f.panel().querySelector('.sc-ra-msg-assistant .sc-ra-md');
 f.aiReplies.push('Variant M7 keeps 80 percent (Results, p. 4). A rigid thumb domain holds it together.');
 typeText(f,'Why M7?');f.press(f.byText('Send'));await settle(30);
 let menu=await selectWords(f,answer(),'rigid thumb domain');
 assert.deepEqual(menuLines(menu),['explain','infographic','translate','dict','ask','copy','memo','note']);
 assert.deepEqual(ReaderAssist.unmarkedButtons(menu),[]);
 assert.deepEqual([...menu.querySelectorAll('.sc-ra-mi-label')].map(n=>n.textContent),['Explain','Infographic','Translation','Dictionary','Ask about this','Copy','Add to memo','Save as a child note']);
 assert.deepEqual([...menu.querySelectorAll('kbd')].map(n=>n.textContent),['E','I','T','D','A','⌘C']);
 f.press(menuLine(f,'copy'));await settle(12);assert.equal(f.copied.at(-1),'rigid thumb domain');assert.match(menu.textContent,/Copied/,'said where the reader looks');
 f.press(menuLine(f,'memo'));await settle(20);assert.match(f.memoCalls.at(-1).text,/--- AI answer · \d{4}-\d\d-\d\d ---\nrigid thumb domain/);
 f.press(menuLine(f,'note'));await settle(20);assert.match(f.notes.at(-1).html,/AI answer[\s\S]*rigid thumb domain/);assert.doesNotMatch(f.notes.at(-1).html,/Why M7/,'a part of an answer is not the answer to the question');
 // 설명 by its key: the words go with where they are from, and no page is claimed for them.
 menu=await selectWords(f,answer(),'rigid thumb domain');
 const keydown=(code,more={})=>{const e=Object.assign(new f.win.Event('keydown',{bubbles:true,cancelable:true}),{code,key:code.replace('Key','').toLowerCase()},more);f.doc.dispatchEvent(e);return e;};
 f.aiReplies.push('A part that does not bend.');assert.equal(keydown('KeyE').defaultPrevented,true);await settle(30);
 const card=f.doc.querySelector('.sc-ra-inline');assert.equal(card.hidden,false);assert.equal(f.doc.querySelector('.sc-tm'),null);
 assert.match(sent()[1][0].content,/SELECTED PASSAGE \(the reader selected this in an earlier answer and asks about it\):\n"rigid thumb domain"/);assert.match(sent()[1][0].content,/EXCERPTS:/);
 assert.match(sent()[1].at(-1).content,/what role it plays in the paper's argument/);
 assert.match(card.textContent,/A part that does not bend\./);
 assert.equal(f.sessionOf().data.ex.length,1,'kept with the paper, as an explanation of its words is');
 // Words of the card: the same menu, and the dictionary knows the sentence they stand in.
 menu=await selectWords(f,card.querySelector('.sc-ra-inline-answer .sc-ra-md'),'bend');
 f.aiReplies.push('{"headword":"bend","meanings":["to curve"]}');f.press(menuLine(f,'dict'));await settle(30);
 assert.match(sent()[2].at(-1).content,/A part that does not bend\./);
 // 이 부분에 대해 묻기: over the box, with the press that lets it go; then the question goes with it.
 await selectWords(f,answer(),'rigid thumb domain');f.press(menuLine(f,'ask'));await settle(12);
 const bar=f.panel().querySelector('.sc-ra-askbar'),quote=bar.querySelector('.sc-ra-quote'),input=bar.querySelector('.sc-ra-input'),send=bar.querySelector('.sc-ra-send');
 assert.equal(quote.hidden,false);assert.equal(quote.textContent,'“rigid thumb domain”');assert.equal(input.getAttribute('data-placeholder'),'Ask about this part');assert.equal(send.disabled,false,'on its own it is explained');
 assert.deepEqual(ReaderAssist.unmarkedButtons(bar),[]);
 f.press(quote.querySelector('button'));await settle();assert.equal(quote.hidden,true);assert.equal(send.disabled,true);assert.equal(input.getAttribute('data-placeholder'),'Ask about this paper');
 await selectWords(f,answer(),'rigid thumb domain');f.press(menuLine(f,'ask'));await settle(12);
 f.aiReplies.push('It is bound to the palm (Results, p. 4).');typeText(f,'Where is it?');f.press(send);await settle(30);
 assert.equal(quote.hidden,true);assert.match(sent()[3][0].content,/in an earlier answer and asks about it\):\n"rigid thumb domain"/);assert.equal(sent()[3].at(-1).content,'Where is it?');
 assert.equal([...f.panel().querySelectorAll('.sc-ra-msg-user .sc-ra-md')].at(-1).textContent,'“rigid thumb domain”\nWhere is it?');
 f.stop();
});

test('words of a general answer go on as general ones: nothing of the paper is sent with them, the card\'s answer is not kept among the paper\'s, and it joins the general conversation',async()=>{
 const f=fixture();await f.open();
 const sent=()=>f.requests.filter(r=>r.body).map(r=>r.body.messages);
 const PAPER=/EXCERPT|SUMMARY OF THE PAPER|Thermostable polymerase evolution|looking at page/;
 f.press(paperOnly(f));await settle();f.aiReplies.push('A test kit is a lateral flow assay (see p. 2 of any manual).');
 typeText(f,'What is a test kit?');f.press(f.byText('Send'));await settle(30);
 f.press(paperOnly(f));await settle();
 const answer=()=>f.panel().querySelector('.sc-ra-msg-assistant .sc-ra-md');
 await selectWords(f,answer(),'lateral flow assay');f.aiReplies.push('A strip that draws the sample along (p. 3).');f.press(menuLine(f,'explain'));await settle(30);
 assert.equal(sent().length,2);assert.doesNotMatch(JSON.stringify(sent()[1]),PAPER);
 assert.match(sent()[1][0].content,/in an earlier answer and asks about it\):\n"lateral flow assay"/);assert.equal(sent()[1].at(-1).content,'Explain the selected passage in plain terms.');
 const card=f.doc.querySelector('.sc-ra-inline');assert.equal(card.querySelectorAll('.sc-ra-cite').length,0,'its page numbers are not this paper\'s');
 assert.equal((f.sessionOf().data.ex||[]).length,0);
 f.press([...card.querySelectorAll('[data-writes="note"]')][0]);await settle(20);assert.match(f.notes.at(-1).html,/AI answer \(general\)/);
 f.press(f.byText('Send to the panel chat',card)||[...card.querySelectorAll('[data-writes="cache"]')].at(-1));await settle(30);
 assert.equal(isPaper(f),false);assert.deepEqual(f.sessionOf().data.chat.map(m=>m.mode),['general','general','general','general']);
 // The infographic and the dictionary say nothing of the paper either.
 await selectWords(f,answer(),'lateral flow assay');f.press(menuLine(f,'infographic'));await settle(30);assert.doesNotMatch(JSON.stringify(sent()[2]),PAPER);
 await selectWords(f,answer(),'assay');f.press(menuLine(f,'dict'));await settle(30);assert.doesNotMatch(JSON.stringify(sent()[3]),PAPER);assert.match(sent()[3].at(-1).content,/A test kit is a lateral flow assay/);
 // Asked about: the button goes to the conversation the words are from.
 f.press(paperOnly(f));await settle();assert.equal(isPaper(f),true);await selectWords(f,answer(),'lateral flow assay');f.press(menuLine(f,'ask'));await settle(12);
 assert.equal(isPaper(f),false);
 f.stop();
});

test('a question about quoted words that is not answered comes back with them; one that waits behind an answer takes them along',async()=>{
 const f=fixture();await f.open();
 const bar=f.panel().querySelector('.sc-ra-askbar'),quote=bar.querySelector('.sc-ra-quote'),input=bar.querySelector('.sc-ra-input'),sent=()=>f.requests.filter(r=>r.body).map(r=>r.body.messages),answer=()=>f.panel().querySelector('.sc-ra-msg-assistant .sc-ra-md');
 f.aiReplies.push('Variant M7 keeps 80 percent.');typeText(f,'Why M7?');f.press(f.byText('Send'));await settle(30);
 await selectWords(f,answer(),'80 percent');f.press(menuLine(f,'ask'));await settle(12);
 f.aiReplies.push(()=>Promise.reject(new Error('down')));typeText(f,'Of what?');f.press(bar.querySelector('.sc-ra-send'));await settle(30);
 assert.equal(input.textContent,'Of what?');assert.equal(quote.hidden,false);assert.equal(quote.textContent,'“80 percent”');
 // The next one waits behind an answer still being written.
 let release;f.aiReplies.push(()=>new Promise(r=>{release=()=>r({status:200,response:{choices:[{message:{content:'Of its activity.'}}]}});}),'After heating.');
 f.press(bar.querySelector('.sc-ra-send'));await settle(10);assert.equal(quote.hidden,true);
 await selectWords(f,answer(),'Variant M7');f.press(menuLine(f,'ask'));await settle(12);typeText(f,'When?');f.press(f.byText('Send'));await settle(10);
 assert.equal(quote.hidden,true);release();await settle(60);
 assert.match(sent().at(-1)[0].content,/asks about it\):\n"Variant M7"/);assert.equal(sent().at(-1).at(-1).content,'When?');
 f.stop();
});

test('번역 of the panel\'s words goes to the reader\'s language, and to English when they are in it already; none is offered when that is English too',async()=>{
 const f=fixture();await f.open();
 const answer=()=>[...f.panel().querySelectorAll('.sc-ra-msg-assistant .sc-ra-md')].at(-1),prompts=()=>f.requests.filter(r=>r.body).map(r=>r.body.messages[0].content);
 const ask=async reply=>{f.aiReplies.push(reply);typeText(f,'?');f.press(f.byText('Send'));await settle(30);};
 await ask('The thumb domain is rigid.');await selectWords(f,answer(),'thumb domain');f.aiReplies.push('엄지 도메인');f.press(menuLine(f,'translate'));await settle(30);
 assert.match(prompts().at(-1),/Korean/);assert.match(f.doc.querySelector('.sc-ra-inline').textContent,/엄지 도메인/);
 await ask('엄지 도메인이 단단해서 95 C에서도 모양이 유지됩니다.');await selectWords(f,answer(),'엄지 도메인이 단단해서');f.aiReplies.push('because the thumb domain is rigid');f.press(menuLine(f,'translate'));await settle(30);
 assert.match(prompts().at(-1),/English/);assert.doesNotMatch(prompts().at(-1),/Korean/);
 // Read in English: an English text has nothing to translate.
 f.allPrefs.translateTarget='EN-US';await ask('The thumb domain is rigid.');
 assert.deepEqual(menuLines(await selectWords(f,answer(),'thumb domain')),['explain','infographic','dict','ask','copy','memo','note']);
 f.stop();
});

test('the right button on an answer with nothing selected is about the whole of it, as the AI wrote it',async()=>{
 const f=fixture();await f.open();
 f.aiReplies.push('**M7** keeps 80 percent (Results, p. 4).\n\n- It is rigid.\n- It is stable.');typeText(f,'Why M7?');f.press(f.byText('Send'));await settle(30);
 const bubble=f.panel().querySelector('.sc-ra-msg-assistant'),right=node=>{const e=Object.assign(new f.win.Event('contextmenu',{bubbles:true,cancelable:true}),{button:2,clientX:900,clientY:300});node.dispatchEvent(e);return e.defaultPrevented;};
 assert.equal(right(bubble.querySelector('li')),true);
 let menu=f.doc.querySelector('.sc-tm');assert.equal(menu.querySelector('.sc-tm-about').textContent,'The whole answer');assert.deepEqual(menuLines(menu),['infographic','translate','ask','copy','memo','note']);
 f.press(menuLine(f,'copy'));await settle(12);assert.equal(f.copied.at(-1),'**M7** keeps 80 percent (Results, p. 4).\n\n- It is rigid.\n- It is stable.');
 f.press(menuLine(f,'note'));await settle(20);assert.match(f.notes.at(-1).html,/Why M7\?/,'with the question it answers');
 right(f.panel().querySelector('.sc-ra-msg-user .sc-ra-md'));assert.equal(f.doc.querySelector('.sc-tm-about').textContent,'The whole question');
 // A press on the page, another tab, the panel put away: the menu goes.
 f.doc.body.dispatchEvent(Object.assign(new f.win.Event('pointerdown',{bubbles:true}),{button:0}));assert.equal(f.doc.querySelector('.sc-tm'),null);
 right(bubble.querySelector('li'));assert.ok(f.doc.querySelector('.sc-tm'));f.stop();assert.equal(f.doc.querySelector('.sc-tm'),null);
});

test('the first ▶ says what it is doing: reading the text page by page, then getting ready; a second press meanwhile is the same press',async()=>{
 const f=fixture();await f.open();
 const s=f.sessionOf(),progress=f.panel().querySelector('.sc-ra-progress');
 s.extracting={i:3,n:12};s.onProgress();
 assert.equal(progress.textContent,'Reading the text… page 3/12');
 s.extracting=null;
 const listen=f.container.querySelectorAll('button')[1];
 f.press(listen);f.press(listen);await settle(20);
 assert.deepEqual(spoken(f),['Libraries were screened by compartmentalised self-replication.'],'one start');
 f.synth.begin();await settle();
 const meter=f.panel().querySelector('.sc-ra-meter');
 assert.equal(meter.hidden,false);assert.equal(meter.getAttribute('role'),'progressbar');assert.match(meter.getAttribute('aria-valuenow'),/^\d+$/);
 assert.equal(meter.querySelector('.sc-ra-meter-fill').style.width,meter.getAttribute('aria-valuenow')+'%');
 assert.equal(RA.remainingSeconds([{text:'one two three'},{text:'four five'}],0,1),Math.round(5/200*60));
 assert.equal(RA.remainingSeconds([{text:'one two three'},{text:'four five'}],1,2),Math.round(2/400*60));
 f.stop();
});

test('scrolling the sentence list stops it following for a while; pressing a sentence follows again',async()=>{
 const f=fixture();await f.open();
 const followed=[];f.win.HTMLElement.prototype.scrollIntoView=function(){if(this.classList&&this.classList.contains('sc-ra-sentence'))followed.push(this.textContent);};
 f.press(f.panel().querySelector('[data-tab="listen"]'));await settle();
 f.press(f.byText('Read body only'));await settle(20);f.synth.begin();await settle();
 assert.ok(followed.length>=1,'it follows');
 f.synth.finish();f.synth.begin();await settle();
 assert.equal(followed.at(-1),'Kinetics were measured at 72 C.');
 const before=followed.length;
 f.panel().querySelector('.sc-ra-body').dispatchEvent(new f.win.Event('wheel',{bubbles:true}));
 f.synth.finish();f.synth.begin();await settle();
 assert.equal(followed.length,before,'the reader is looking elsewhere in the list');
 f.press(f.panel().querySelectorAll('.sc-ra-sentence')[0]);await settle(20);f.synth.begin();await settle();
 assert.ok(followed.length>before,'a press on a sentence follows again');
 f.stop();delete f.win.HTMLElement.prototype.scrollIntoView;
});

test('"이어서 듣기" brings back the range that was being heard, so a caption position resumes at that caption',async()=>{
 const io=memoryIO();
 const f=fixture({io});await f.open();
 f.press(f.panel().querySelector('[data-filter="captions"]'));await settle();
 f.press(f.panel().querySelector('.sc-ra-play'));await settle(20);f.synth.begin();await settle();
 const units=f.sessionOf().player.units(),at=units.findIndex(u=>u.kind==='caption');assert.ok(at>0);const caption=units[at].text;
 f.press(f.panel().querySelector(`.sc-ra-sentence[data-index="${at}"]`));await settle(20);f.synth.begin();await settle();
 await new Promise(r=>setTimeout(r,900));f.stop();
 const g=fixture({io});await g.open();await settle(10);
 g.press(g.panel().querySelector('.sc-ra-more .sc-ra-link'));await settle(20);
 assert.equal(spoken(g).at(-1),caption);assert.equal(g.sessionOf().player.units()[g.sessionOf().player.state().index].kind,'caption');
 assert.equal(g.panel().querySelector('[data-filter="captions"]').getAttribute('aria-pressed'),'true');
 g.stop();
});

/* ---- what the listener hears (round 3) ---- */
test('with headings on (the default), each section begins with its heading, said once as its own utterance',async()=>{
 const f=fixture({settings:{readAloudHeadings:true}});await f.sync();
 f.press(f.container.querySelectorAll('button')[1]);await settle(20);
 assert.deepEqual(f.synth.log.filter(l=>l[0]==='speak').map(l=>l[1]),['Methods.','Libraries were screened by compartmentalised self-replication.'],'the heading, then the sentence');
 f.synth.begin();await settle();
 assert.equal(f.sessionOf().player.state().index,f.sessionOf().player.units().findIndex(u=>/^Libraries/.test(u.text)),'the heading highlights its first sentence');
 f.stop();
});
const koreanPaper=()=>({title:'유전자 발현 연구',abstract:'We measured gene expression.',
 sections:[{heading:'Abstract',level:1,page:0,kind:'abstract',paragraphs:[para(0,'We measured gene expression in bacteria.','The abstract is in English.')]},
  {heading:'서론',level:1,page:1,kind:'body',paragraphs:[para(1,'본 연구에서는 유전자 발현과 단백질 수준을 측정하였다.','세포를 37 °C에서 배양하였다.','결과는 유의하였다.','다음 실험을 진행하였다.')]},
  {heading:'결과',level:1,page:2,kind:'body',paragraphs:[para(2,'단백질 수준이 두 배 증가하였다.','전사량도 함께 늘었다.','이 효과는 반복 실험에서도 같았다.')]}],
 captions:[],references:[],footnotes:[],skipped:{headers:[],footers:[],pageNumbers:[]},stats:{bodyChars:400,totalChars:500,pages:3,columns:1}});
test('a Korean paper with an English abstract is read with a Korean voice, which is remembered apart from the English one',async()=>{
 const f=fixture({structured:koreanPaper(),settings:{readAloudVoice:'v-en'}});await f.open();f.press(f.byText('Read body only'));await settle(20);
 const p=f.sessionOf().player;
 assert.equal(p.state().voiceURI,'v-ko','the body decides, not the opening English abstract');
 assert.match(f.synth.log.filter(l=>l[0]==='speak').map(l=>l[1]).join(' '),/[가-힣]/);
 const toggle=f.panel().querySelector('[aria-label="Choose a voice"]');f.press(toggle);await settle();
 const items=[...f.panel().querySelectorAll('.sc-ra-menu-item')];
 assert.ok(items.some(i=>/Yuna/.test(i.textContent))&&!items.some(i=>/Samantha/.test(i.textContent)),'Korean voices are offered');
 f.press(items.find(i=>/Yuna/.test(i.textContent)));await settle();
 assert.equal(f.allSettings.readAloudVoiceKo,'v-ko','saved for Korean papers');
 assert.equal(f.allSettings.readAloudVoice,'v-en','the English papers\' voice is left alone');
 f.stop();
});
test('choosing 자동 (Automatic) gives the player the ranked voice, not the system default',async()=>{
 const voices=[{voiceURI:'v-fred',name:'Fred',lang:'en-US',localService:true,default:true},{voiceURI:'v-aman',name:'Aman',lang:'en-IN',localService:true},{voiceURI:'v-sam',name:'Samantha',lang:'en-US',localService:true}];
 const f=fixture({voices});await f.open();f.press(f.byText('Read body only'));await settle(20);
 const p=f.sessionOf().player;assert.equal(p.state().voiceURI,'v-sam','the first ▶ picks Samantha');
 const toggle=()=>f.panel().querySelector('[aria-label="Choose a voice"]');
 f.press(toggle());await settle();f.press([...f.panel().querySelectorAll('.sc-ra-menu-item')].find(i=>/Aman/.test(i.textContent)));await settle();
 assert.equal(p.state().voiceURI,'v-aman');
 f.press(toggle());await settle();f.press([...f.panel().querySelectorAll('.sc-ra-menu-item')].find(i=>/Automatic/.test(i.textContent)));await settle();
 assert.equal(p.state().voiceURI,'v-sam','Automatic is the same choice as the first ▶');assert.equal(f.allSettings.readAloudVoice,'');
 f.stop();
});

/* ---- round 5: streamed summary, the library, follow-ups, a selected passage, the answer language ---- */
const sse=(pieces,{hold=null}={})=>options=>{
 const listeners={};const xhr={readyState:3,responseText:'',getResponseHeader:()=> 'text/event-stream',addEventListener:(n,fn)=>(listeners[n]||=[]).push(fn)};
 options.requestObserver(xhr);
 const feed=text=>{xhr.responseText+=`data: ${JSON.stringify({choices:[{delta:{content:text}}]})}\n\n`;for(const fn of listeners.progress||[])fn();};
 const done=()=>{xhr.responseText+='data: [DONE]\n\n';return {status:200,responseText:xhr.responseText,getResponseHeader:()=> 'text/event-stream'};};
 feed(pieces[0]);
 if(hold){return new Promise(resolve=>{hold.release=()=>{for(const p of pieces.slice(1))feed(p);resolve(done());};});}
 for(const p of pieces.slice(1))feed(p);return done();
};
test('the summary streams into the card: the first section shows while the rest is still coming, then the whole is kept',async()=>{
 const f=fixture();await f.open();
 const hold={};f.aiReplies.push(sse(['## Summary\nThe polymerase survives heat.\n','## Key findings\n- 80% activity (Results, p. 4)'],{hold}));
 f.press(f.byText('Make summary'));await settle(40);await new Promise(r=>setTimeout(r,150));
 const call=f.requests.find(r=>r.body);assert.equal(call.body.stream,true,'asked as a stream');
 const card=f.panel().querySelector('.sc-ra-summary');
 assert.match(card.textContent,/The polymerase survives heat\./,'the first text is on screen before the end');
 assert.match(card.textContent,/Summarising/,'and it says more is coming');
 hold.release();await settle(30);
 assert.match(card.textContent,/80% activity/);assert.doesNotMatch(card.textContent,/Summarising/);
 assert.equal(card.querySelector('.sc-ra-cite').getAttribute('data-page'),'4');
 f.stop();
});

test('the summary is told about the reader\'s library: tags, memo, collections and neighbouring papers, labelled as theirs',async()=>{
 const f=fixture();
 const other={id:20,isRegularItem:()=>true,getField:k=>({title:'Directed evolution of Taq',date:'2019-02-01',dateAdded:'2024-01-01'}[k]||''),getTags:()=>[{tag:'#topic/PCR'}]};
 const parent=f.Z.Items.get(10);parent.getCollections=()=>[5];
 f.Z.Collections={get:id=>id===5?{name:'Polymerases',getChildItems:()=>[parent,other]}:null};
 f.remarks.set(10,'Compare with my KOD data.');
 await f.open();f.aiReplies.push('## Summary\nOK.');
 f.press(f.byText('Make summary'));await settle(30);
 const user=f.requests.find(r=>r.body).body.messages[1].content;
 assert.match(user,/MY LIBRARY \(the researcher's own notes and papers, not part of this paper\):/);
 assert.match(user,/Tags on this paper: #topic\/PCR, \/reading/);assert.match(user,/In collections: Polymerases/);
 assert.match(user,/Memo: Compare with my KOD data\./);assert.match(user,/L1\. Directed evolution of Taq \(2019\)/);
 assert.doesNotMatch(user,/L2\./,'the paper itself is not its own neighbour');
 f.stop();
});

test('the answer language follows the panel unless one was chosen',async()=>{
 const en=fixture({settings:{aiLanguage:'auto'}});await en.open();en.aiReplies.push('## Summary\nOK.');en.press(en.byText('Make summary'));await settle(30);
 assert.match(en.requests.find(r=>r.body).body.messages[0].content,/Write in English\./);en.stop();
 const ko=fixture({settings:{aiLanguage:'auto'}});ko.runtime.i18n={isKorean:()=>true};await ko.open();ko.aiReplies.push('## 요약\nOK.');ko.press(ko.byText('Make summary'));await settle(30);
 const sys=ko.requests.find(r=>r.body).body.messages[0].content;assert.match(sys,/Write in Korean\./);assert.match(sys,/Keep technical terms[^.]*in English/);ko.stop();
 const chosen=fixture({settings:{aiLanguage:'Korean'}});await chosen.open();chosen.aiReplies.push('## 요약\nOK.');chosen.press(chosen.byText('Make summary'));await settle(30);
 assert.match(chosen.requests.find(r=>r.body).body.messages[0].content,/Write in Korean\./);chosen.stop();
});

test('an answer\'s follow-up questions become chips under it; one press asks it; the line itself is never shown or saved',async()=>{
 const f=fixture();await f.open();
 f.aiReplies.push(sse(['Libraries were screened (Methods, p. 3).\n','FOLLOW-UPS: What controls were used? | How many rounds?']));
 typeText(f,'How were libraries screened?');f.press(f.byText('Send'));await settle(30);
 const answer=f.panel().querySelector('.sc-ra-msg-assistant');
 assert.doesNotMatch(answer.textContent.replace(/What controls were used\?|How many rounds\?/g,''),/FOLLOW/);
 const chips=[...answer.querySelectorAll('.sc-ra-followups button')];
 assert.deepEqual(chips.map(b=>b.textContent.trim()),['What controls were used?','How many rounds?']);
 assert.ok(chips.every(b=>b.getAttribute('data-opens')==='ai'),'they call the AI and say so');
 assert.equal(f.sessionOf().data.chat.at(-1).content,'Libraries were screened (Methods, p. 3).');
 f.aiReplies.push('Controls were empty vectors (Methods, p. 3).');
 f.press(chips[0]);await settle(30);
 const sent=f.requests.filter(r=>r.body).at(-1).body.messages;
 assert.equal(sent.at(-1).content,'What controls were used?');
 assert.doesNotMatch(JSON.stringify(sent.slice(1,-1)),/FOLLOW-UPS/,'the earlier answer goes back without its follow-ups');
 assert.equal(f.panel().querySelectorAll('.sc-ra-followups').length,0,'only the newest answer offers them');
 f.stop();
});

test('"AI에게 묻기" in the selection popup asks about the selected text with its page; without a selection it is not offered',async()=>{
 const f=fixture();await f.sync();
 const made=[];f.service.selectionPopup({reader:f.reader,doc:f.doc,params:{annotation:{text:'Variant M7 retained 80 percent activity',position:{pageIndex:3,rects:[[80,664,200,676]]}}},append:(...n)=>made.push(...n)});
 assert.equal(made.length,3);assert.equal(labelOf(made[2]),'Listen from here');
 assert.deepEqual([...made[0].querySelectorAll('button')].map(labelOf),['Explain','Infographic','Translation','Dictionary','Ask'],'the group that answers beside the selection comes first');
 // The second group is the selection's other tools (하이라이트 · 주석 · 복사 · AI에게 묻기), one tab stop for them.
 assert.deepEqual([...made[1].querySelectorAll('button')].map(labelOf),['Highlight','Comment','Copy','Ask AI']);
 assert.equal(made[1].getAttribute('data-tabstop'),'1');
 const ask=made[1].querySelector('.sc-ra-selection-ask');assert.equal(labelOf(ask),'Ask AI');assert.equal(ask.getAttribute('data-opens'),'ai');assert.equal(ask.getAttribute('tabindex'),'-1');
 f.aiReplies.push('It is the main result (Results, p. 4).');
 ask.dispatchEvent(new f.win.Event('click'));await settle(40);
 assert.equal(f.panel().hidden,false,'the panel opens on the conversation');
 const body=f.requests.filter(r=>r.body).at(-1).body;
 assert.match(body.messages[0].content,/SELECTED PASSAGE \(the reader selected this on p\. 4[^)]*\):\n"Variant M7 retained 80 percent activity"/);
 assert.equal(body.messages.at(-1).content,PC.quickPrompt('passage',I18N.t).question);
 assert.match(f.panel().querySelector('.sc-ra-msg-user').textContent,/^“Variant M7 retained 80 percent activity”/,'the conversation shows what was asked about');
 const none=[];f.service.selectionPopup({reader:f.reader,doc:f.doc,params:{annotation:{position:{pageIndex:3,rects:[[80,664,200,676]]}}},append:(...n)=>none.push(...n)});
 assert.equal(none.length,1);
 f.stop();
});

test('an answer the server stopped partway is kept and marked, not passed off as whole; the same for a summary',async()=>{
 const f=fixture();await f.open();
 const cut=options=>{const listeners={};const xhr={readyState:3,responseText:'',getResponseHeader:()=> 'text/event-stream',addEventListener:(n,fn)=>(listeners[n]||=[]).push(fn)};
  options.requestObserver(xhr);xhr.responseText='data: {"choices":[{"delta":{"content":"Partly (Methods, p. 3)"}}]}\n\ndata: {"error":{"message":"The answer stopped early","type":"upstream_error"}}\n\n';for(const fn of listeners.progress)fn();
  return {status:200,responseText:xhr.responseText,getResponseHeader:()=> 'text/event-stream'};};
 f.aiReplies.push(cut);typeText(f,'How?');f.press(f.byText('Send'));await settle(30);
 const answer=f.panel().querySelector('.sc-ra-msg-assistant');
 assert.match(answer.textContent,/Partly/);assert.match(answer.querySelector('.sc-ra-error').textContent,/stopped partway/);
 assert.equal(f.sessionOf().data.chat.at(-1).incomplete,'error');
 f.aiReplies.push(cut);f.press(f.byText('Make summary'));await settle(30);
 assert.match(f.panel().querySelector('.sc-ra-summary .sc-ra-note').textContent,/summary stopped partway/);
 f.stop();
});

/* ---- Translate for Zotero as the reader has it (its language in the translation column's ⋯) ---- */
// The task object Translate for Zotero 2.4.8's api.translate resolves with.
const t4z=(log,{fail=null}={})=>({translate:async(raw,o)=>{log.push({raw,...o});return fail?{raw,status:'fail',result:fail,service:o.service}:{raw,status:'success',result:'번역:'+raw,service:o.service,langto:o.langto};}});
const T4Z_PREFS={translateSource:'deeplfree',targetLanguage:'ko-KR'};
test('the column\'s language list offers Automatic, naming what it resolves to, and picking it stores "auto"; Automatic follows Translate for Zotero\'s own language and says so (in the translation column\'s ⋯)',async()=>{
 const log=[];
 const f=fixture({prefs:{translateTarget:'DE'},pdft:t4z(log),t4zPrefs:T4Z_PREFS});await f.sync();
 f.press([...f.container.querySelectorAll('button')][4]);await settle(30);
 const col=f.doc.querySelector('.sc-tc'),more=col.querySelector('.sc-tc-tools [aria-haspopup="menu"]');
 f.press(more);await settle();
 assert.equal(col.querySelector('.sc-tc-menu-lang').textContent,'Translate into: Deutsch');
 f.press(col.querySelector('.sc-tc-menu-lang'));await settle();
 const items=[...col.querySelectorAll('.sc-tc-menu-langs .sc-ra-menu-item')];
 assert.equal(items[0].textContent,'Automatic (한국어)');assert.equal(items[0].getAttribute('aria-checked'),'false');
 assert.equal(items.find(b=>b.textContent==='Deutsch').getAttribute('aria-checked'),'true');
 assert.equal(col.querySelector('.sc-tc-menu-note'),null,'a language of its own: nothing follows Translate for Zotero');
 f.press(items[0]);await settle(10);
 assert.equal(f.allSettings.translateTarget,'auto');
 f.press(more);await settle();
 assert.equal(col.querySelector('.sc-tc-menu-lang').textContent,'Translate into: 한국어');
 assert.equal(col.querySelector('.sc-tc-menu-langs .sc-ra-menu-item').getAttribute('aria-checked'),'true');
 assert.equal(col.querySelector('.sc-tc-menu-note').textContent,'Language follows Translate for Zotero');
 f.stop();
});

/* The reading clock keeps counting for idleSeconds (60 s by default) after the
   last touch; listening credited in that window was counted twice. Only the
   part of a sentence past the clock's reach is listening credit. */
test('listening credit stops where the reading clock\'s idle window ends, so the same seconds are never counted twice',async()=>{
 const f=fixture({settings:{idleSeconds:60,recordReading:true}});await f.sync();
 f.press(f.container.querySelectorAll('button')[1]);await settle(20);f.synth.begin();await settle();
 await new Promise(r=>setTimeout(r,20));f.sessionOf().lastActivity=Date.now()-10000;f.synth.finish();f.synth.begin();await settle();
 assert.equal(f.readings.length,0,'touched 10 s ago: the clock still counts these seconds');
 f.allSettings.recordReading=false;
 await new Promise(r=>setTimeout(r,20));f.sessionOf().lastActivity=Date.now()-10000;f.synth.finish();f.synth.begin();await settle();
 assert.equal(f.readings.length,1,'with the reading clock off, listening is the only record');
 // Astra round 17 #3: the clock stops the moment Zotero loses focus; listening from another app is credited.
 f.allSettings.recordReading=true;f.win.document.hasFocus=()=>false;
 await new Promise(r=>setTimeout(r,20));f.sessionOf().lastActivity=Date.now()-10000;f.synth.finish();f.synth.begin();await settle();
 assert.equal(f.readings.length,2,'Zotero in the background: the clock is not counting, the listening is');
 f.stop();
});

/* -- an audio file for the car -------------------------------------------- */

test('“운전용 오디오 만들기” sends the paper to this Mac as chapters, with the item’s own names on it',async()=>{
 const f=fixture({bridge:true,holdTimers:true});await f.open();
 f.press(f.panel().querySelector('[data-tab="listen"]'));await settle();
 const bake=f.panel().querySelector('.sc-ra-bake .sc-ra-primary');
 assert.equal(bake.getAttribute('data-writes'),'bake','baking writes a file, so the self-check never presses it');
 f.press(bake);await settle();

 const post=f.requests.filter(r=>/\/v1\/audio\/book$/.test(r.url)&&r.method==='POST');
 assert.equal(post.length,1);
 const body=post[0].body;
 assert.equal(body.title,'Thermostable polymerase evolution');
 // One chapter per section, in reading order, each holding that section's sentences.
 // The file opens by saying which paper it is -- in a car, that is all that tells one file from the next.
 assert.deepEqual(body.chapters.map(c=>c.title),['','Introduction','Methods','Results']);
 assert.equal(body.chapters[0].text,'Thermostable polymerase evolution.','no authors or journal on this item, so nothing is invented');
 assert.ok(!/\.\./.test(body.chapters[0].text),'and never two stops in a row');
 assert.match(body.chapters[1].text,/^DNA polymerases drive PCR\. Thermal stability limits/);
 assert.ok(!JSON.stringify(body.chapters.slice(1)).includes('Smith'),'참고문헌 is not included while the filter says 본문');
 assert.ok(!JSON.stringify(body.chapters).includes('Residual activity'),'nor are captions');
 assert.equal(body.lang,'en');
 assert.equal(body.speed,1);
 assert.equal(body.tags.album,'Paper audio');   // the item has no journal in this fixture
 assert.equal(body.tags.genre,'Audiobook');

 // While it is being made the button is held and the line says how far it has got.
 assert.equal(bake.disabled,true);
 const note=()=>f.panel().querySelector('.sc-ra-bake-note').textContent;
 await f.fire();
 assert.match(note(),/3\/9/);
 assert.match(note(),/1 ?m\b|63 ?s/);

 f.http.bakeStates=[{state:'done',done:9,total:9,seconds:1830,bytes:24*1048576,file:'/Users/t/Dropbox/논문 음성/Thermostable polymerase evolution.m4b'}];
 await f.fire();
 assert.equal(bake.disabled,false,'done: it can be made again');
 assert.match(note(),/31 ?m\b/);
 assert.match(note(),/24 ?MB/,'how much the sync folder has to carry');
 assert.equal(f.panel().querySelector('.sc-ra-bake-note').getAttribute('title'),'/Users/t/Dropbox/논문 음성/Thermostable polymerase evolution.m4b');
 assert.equal(f.panel().querySelector('.sc-ra-bake-note').getAttribute('data-state'),'done');
 // The folder it landed in is the card's head, shortened, with the whole path as its tooltip.
 const chip=f.panel().querySelector('.sc-ra-where');
 assert.equal(chip.textContent,'Dropbox/논문 음성');
 assert.equal(chip.getAttribute('title'),'/Users/t/Dropbox/논문 음성/Thermostable polymerase evolution.m4b');
 const meter=f.panel().querySelector('.sc-ra-bake .sc-ra-meter');
 assert.equal(meter.hidden,false);
 assert.equal(meter.getAttribute('aria-valuenow'),'100');
 assert.equal(f.panel().querySelector('.sc-ra-bake .sc-ra-link').hidden,true,'nothing left to cancel');
 const asked=f.requests.filter(r=>/audio\/book\//.test(r.url)).length;
 await f.fire();
 assert.equal(f.requests.filter(r=>/audio\/book\//.test(r.url)).length,asked,'nothing keeps polling once it is finished');
 f.stop();
});

test('the spoken opening does not stumble on an author list that already ends in a stop',async()=>{
 const f=fixture({bridge:true,holdTimers:true});
 const item=f.Z.Items.get(10);
 item.getCreators=()=>[{lastName:'Crits-Christoph'},{lastName:'Kang'},{lastName:'Lee'},{lastName:'Ostrov'}];
 item.getField=k=>({title:'MicrobeMod',publicationTitle:'Microbiology',date:'2023-11-14'}[k]||'');
 await f.open();
 f.press(f.panel().querySelector('[data-tab="listen"]'));await settle();
 f.press(f.panel().querySelector('.sc-ra-bake .sc-ra-primary'));await settle();
 const body=f.requests.find(r=>/\/v1\/audio\/book$/.test(r.url)&&r.method==='POST').body;
 assert.equal(body.chapters[0].text,'MicrobeMod. Crits-Christoph et al. Microbiology 2023.');
 assert.ok(!/\.\./.test(body.chapters[0].text));
 f.stop();
});

test('baking passes on the voice chosen in the panel when it is one of this Mac’s own models',async()=>{
 const f=fixture({bridge:true,holdTimers:true,settings:{readAloudVoice:'supertonic:en:M5',readAloudSpeed:120}});
 await f.open();
 f.press(f.panel().querySelector('[data-tab="listen"]'));await settle();
 f.press(f.panel().querySelector('.sc-ra-bake .sc-ra-primary'));await settle();
 const body=f.requests.find(r=>/\/v1\/audio\/book$/.test(r.url)&&r.method==='POST').body;
 assert.equal(body.model,'supertonic');
 assert.equal(body.voice,'M5');
 assert.equal(body.speed,1.2);
 f.stop();
});

test('with no voices on this computer, baking says how to install them instead of failing silently',async()=>{
 const f=fixture({holdTimers:true});await f.open();          // no bridge.json
 f.press(f.panel().querySelector('[data-tab="listen"]'));await settle();
 f.press(f.panel().querySelector('.sc-ra-bake .sc-ra-primary'));await settle();
 assert.equal(f.requests.filter(r=>/audio\/book/.test(r.url)).length,0);
 const note=f.panel().querySelector('.sc-ra-bake-note');
 assert.match(note.textContent,/bridge\/install\.sh/);
 assert.equal(note.getAttribute('data-state'),'failed');
 assert.equal(f.panel().querySelector('.sc-ra-bake .sc-ra-primary').disabled,false,'it can be tried again');
 f.stop();
});

test('a bake the bridge refuses, and one that fails while speaking, both say so',async()=>{
 const f=fixture({bridge:true,holdTimers:true});await f.open();
 f.press(f.panel().querySelector('[data-tab="listen"]'));await settle();
 f.http.bakeRefuse=413;
 f.press(f.panel().querySelector('.sc-ra-bake .sc-ra-primary'));await settle();
 const note=()=>f.panel().querySelector('.sc-ra-bake-note');
 assert.match(note().textContent,/too long|413/);
 assert.equal(note().getAttribute('data-state'),'failed');

 f.http.bakeRefuse=0;
 f.press(f.panel().querySelector('.sc-ra-bake .sc-ra-primary'));await settle();
 f.http.bakeStates=[{state:'failed',error:'the voice gave up'}];
 await f.fire();
 assert.match(note().textContent,/gave up/);
 const asked=f.requests.filter(r=>/audio\/book\//.test(r.url)).length;
 await f.fire();
 assert.equal(f.requests.filter(r=>/audio\/book\//.test(r.url)).length,asked,'a failed bake is not polled again');
 // Away from a Mac the file needs ffmpeg: what to do about it is said in the reader's own language.
 f.press(f.panel().querySelector('.sc-ra-bake .sc-ra-primary'));await settle();
 f.http.bakeStates=[{state:'failed',error:'ffmpeg was not found. Install it (Windows: winget install Gyan.FFmpeg) and try again.'}];
 await f.fire();
 assert.equal(note().textContent,'The file could not be made without ffmpeg. Install it in PowerShell with winget install Gyan.FFmpeg, then press again.');
 f.stop();
});

test('closing the reader stops the bake poll, so nothing asks about a paper no one is reading',async()=>{
 const f=fixture({bridge:true,holdTimers:true});await f.open();
 f.press(f.panel().querySelector('[data-tab="listen"]'));await settle();
 f.press(f.panel().querySelector('.sc-ra-bake .sc-ra-primary'));await settle();
 const before=f.requests.filter(r=>/audio\/book\//.test(r.url)).length;
 f.stop();await settle();
 await f.fire();
 assert.equal(f.requests.filter(r=>/audio\/book\//.test(r.url)).length,before,'no request after the reader closed');
});

test('the bake card says what it will cost before anything is made, and shows a meter while it is',async()=>{
 const f=fixture({bridge:true,holdTimers:true});await f.open();
 f.press(f.panel().querySelector('[data-tab="listen"]'));await settle();
 const card=f.panel().querySelector('.sc-ra-bake');
 const note=()=>card.querySelector('.sc-ra-bake-note').textContent;
 const meter=card.querySelector('.sc-ra-meter');
 // Nothing has been read yet, so it says how to find out rather than inventing a number.
 assert.match(note(),/▶|Press/);
 assert.equal(meter.hidden,true);
 // The folder comes from the bridge, before any bake: that is what decides whether it reaches the phone.
 assert.equal(card.querySelector('.sc-ra-where').textContent,'Dropbox/논문 음성');

 f.press(f.panel().querySelector('.sc-ra-play'));await settle();   // builds the player, so the paper is measured
 assert.match(note(),/MB/,'the size is given, because a sync folder has a limit');
 assert.match(note(),/\d+ ?[ms]\b/);

 f.press(card.querySelector('.sc-ra-primary'));await settle();
 f.http.bakeStates=[{state:'speaking',done:2,total:8,seconds:30}];
 await f.fire();
 assert.equal(meter.hidden,false);
 assert.equal(meter.getAttribute('aria-valuenow'),'25');
 assert.equal(card.querySelector('.sc-ra-primary').disabled,true);
 const stop=card.querySelector('.sc-ra-link');
 assert.equal(stop.hidden,false,'a bake that takes minutes can be stopped');

 f.press(stop);await settle();
 assert.equal(card.querySelector('.sc-ra-bake-note').getAttribute('data-state'),'cancelled');
 assert.ok(f.requests.some(r=>r.method==='DELETE'&&/audio\/book\/bake1$/.test(r.url)),'and the Mac is told to stop');
 assert.equal(card.querySelector('.sc-ra-primary').disabled,false);
 assert.equal(stop.hidden,true);
 f.stop();
});

test('the file is read the way the panel reads it: citations out, units and addresses in words',async()=>{
 const spoken=structuredClone(paper());
 // A sentence as a page shows it, and the citation-free `spoken` the extraction module makes beside it.
 spoken.sections[0].paragraphs[0].sentences[0]={...sent('Activity held at 95 °C (Kim et al., 2020; doi:10.1038/s41586-020-1234-5).',0,100),
  spoken:'Activity held at 95 °C.'};
 const f=fixture({bridge:true,holdTimers:true,structured:spoken});await f.open();
 f.press(f.panel().querySelector('[data-tab="listen"]'));await settle();
 f.press(f.panel().querySelector('.sc-ra-bake .sc-ra-primary'));await settle();
 const body=f.requests.find(r=>/\/v1\/audio\/book$/.test(r.url)&&r.method==='POST').body;
 const all=JSON.stringify(body.chapters);
 assert.ok(!all.includes('Kim et al.'),'the citation is not spoken');
 assert.ok(!all.includes('10.1038'),'nor is the DOI said digit by digit');
 assert.match(body.chapters[1].text,/95 degrees Celsius/,'the temperature is said in words, as the panel says it');
 f.stop();
});

test('a bake still running on the Mac is picked back up when the paper is opened again',async()=>{
 const f=fixture({bridge:true,holdTimers:true});
 f.http.bakeJobs=[{id:'bake1',state:'speaking',title:'Thermostable polymerase evolution',done:120,total:400,seconds:900}];
 await f.open();
 f.press(f.panel().querySelector('[data-tab="listen"]'));await settle();
 const note=()=>f.panel().querySelector('.sc-ra-bake-note').textContent;
 assert.match(note(),/120\/400/,'the panel joins the bake that was already going');
 assert.equal(f.panel().querySelector('.sc-ra-bake .sc-ra-primary').disabled,true);
 assert.equal(f.panel().querySelector('.sc-ra-bake .sc-ra-link').hidden,false,'and can still stop it');
 // It polls that job rather than starting a second one for the same paper.
 f.http.bakeStates=[{state:'done',done:400,total:400,seconds:1800,bytes:14*1048576,file:'/Users/t/Dropbox/논문 음성/Thermostable polymerase evolution.m4b'}];
 await f.fire();
 assert.match(note(),/14 ?MB/);
 assert.equal(f.requests.filter(r=>r.method==='POST'&&/audio\/book$/.test(r.url)).length,0,'no second bake was started');
 f.stop();
});

test('a paper already in the folder says so, with when, instead of quietly making another copy',async()=>{
 const f=fixture({bridge:true,holdTimers:true});
 f.http.bakeHave={file:'/Users/t/Dropbox/논문 음성/Thermostable polymerase evolution.m4b',name:'Thermostable polymerase evolution.m4b',bytes:9*1048576,at:Date.now()-3*86400000,copies:1};
 await f.open();
 f.press(f.panel().querySelector('[data-tab="listen"]'));await settle();
 const card=f.panel().querySelector('.sc-ra-bake');
 // The same shape as the finished line: how big, how long ago, and the path in the tooltip.
 assert.match(card.querySelector('.sc-ra-bake-note').textContent,/9 ?MB/);
 assert.match(card.querySelector('.sc-ra-bake-note').textContent,/3/,'and how long ago');
 assert.equal(card.querySelector('.sc-ra-bake-note').getAttribute('title'),'/Users/t/Dropbox/논문 음성/Thermostable polymerase evolution.m4b');
 assert.match(card.querySelector('.sc-ra-primary').textContent,/again|한 번 더/,'so a press is a decision');
 assert.equal(card.querySelector('.sc-ra-primary').disabled,false);
 f.stop();
});

test('a paper waiting behind others says how many, so the wait is not a blank',async()=>{
 const f=fixture({bridge:true,holdTimers:true});await f.open();
 f.press(f.panel().querySelector('[data-tab="listen"]'));await settle();
 f.press(f.panel().querySelector('.sc-ra-bake .sc-ra-primary'));await settle();
 f.http.bakeStates=[{state:'waiting',ahead:2,done:0,total:400}];
 await f.fire();
 assert.match(f.panel().querySelector('.sc-ra-bake-note').textContent,/2/);
 f.http.bakeStates=[{state:'waiting',ahead:0,done:0,total:400}];
 await f.fire();
 assert.match(f.panel().querySelector('.sc-ra-bake-note').textContent,/Waiting|차례/);
 f.stop();
});

/* -- the Mac's own voices stay in the menu ---------------------------------- */

test('a bridge too busy to answer does not empty the voice menu, but a bridge that has gone does',()=>{
 const list={config:{port:47823,token:'k'},models:[{id:'supertonic',voices:[{id:'F3'}]}],out:'/x'};
 const good=ReaderAssist.voiceCache(null,list,1000);
 assert.equal(good.value,list);
 assert.equal(good.good,1000);
 // Baking a paper takes every core, so the list arrives late or not at all. The menu keeps its voices:
 // falling back to a system voice mid-paper is what the reader actually noticed.
 const held=ReaderAssist.voiceCache(good,null,1000+120000);
 assert.equal(held.value,list);
 assert.equal(held.good,1000,'the ten minutes run from the last real answer, not from this failure');
 // Still kept a few minutes in, and gone once the bridge has said nothing for ten.
 assert.equal(ReaderAssist.voiceCache(held,null,1000+500000).value,list);
 assert.equal(ReaderAssist.voiceCache(held,null,1000+ReaderAssist.VOICES_KEEP+1).value,null);
 // An answer that comes back resets the clock.
 assert.equal(ReaderAssist.voiceCache(held,list,900000).good,900000);
});

test('a failed look for this Mac’s voices is tried again sooner than a good one',()=>{
 const list={config:{},models:[{id:'supertonic'}],out:''};
 const good={at:1000,good:1000,value:list},none={at:1000,good:0,value:null};
 assert.equal(ReaderAssist.voicesFresh(good,1000+30000),true,'a list a minute old is not asked for again');
 assert.equal(ReaderAssist.voicesFresh(good,1000+61000),false);
 assert.equal(ReaderAssist.voicesFresh(none,1000+5000),true,'but nothing is hammered either');
 assert.equal(ReaderAssist.voicesFresh(none,1000+11000),false,'a bridge started while Zotero runs shows up within ten seconds');
 assert.equal(ReaderAssist.voicesFresh(null,1),false);
});

/* ---- responsive resize (Zotero right pane + page-actual), Navigator Rail, Pin Drawer, Lightbox, Citation Popover ---- */
test('Zotero 자체 우측 창이나 창 크기 변경에도 본문이 반응형으로 줄고 가운데 정렬된다',async()=>{
 const f=fixture();
 let total=1920;
 Object.defineProperty(f.doc.documentElement,'clientWidth',{get:()=>total,configurable:true});
 const split=f.doc.querySelector('#split-view');
 split.getBoundingClientRect=()=>({left:180,right:total,top:41,bottom:941,width:total-180,height:900});
 const view=f.core._primaryView;
 view._container={get clientWidth(){return total-180;}};
 view._iframe={style:{width:'100%',height:'100%',removeProperty(k){delete this[k];}},getBoundingClientRect:()=>({left:180,right:total,top:41,bottom:941,width:total-180,height:900})};
 const pv={currentScaleValue:'page-actual',currentScale:1,container:{
  get clientWidth(){return total-180;},
  get scrollWidth(){return Math.max(total-180,Math.round(1300*pv.currentScale));},
  scrollLeft:0,
  querySelector:sel=>sel==='.page'?{getBoundingClientRect:()=>{const w=1300*pv.currentScale;return {left:0,right:w,top:0,bottom:1000,width:w,height:1000};}}:null}};
 const win=view._iframeWindow;win.PDFViewerApplication={pdfViewer:pv};win.Event=f.win.Event;win.dispatchEvent=()=>{};
 await f.sync();
 // Zotero's own right context pane opens, shrinking the reader iframe from 1920 -> 1300 while Paper Assistant stays closed.
 total=1300;
 f.win.dispatchEvent(new f.win.Event('resize'));
 await new Promise(r=>setTimeout(r,260));
 assert.ok(pv.currentScale<1,'page-actual scales down responsively when narrowed externally');
 assert.equal(view._iframe.style.height,'100%','height:100% on PDFView iframe is never stripped');
 // Re-widening restores scale back toward 1.0
 total=1920;
 f.win.dispatchEvent(new f.win.Event('resize'));
 await new Promise(r=>setTimeout(r,260));
 assert.equal(pv.currentScaleValue,'page-actual','restores original zoom when room comes back');
 f.stop();
});

test('왼쪽 내비게이터 레일(그림·표/참고문헌/목차), 분할 고정 드로어, 확대 모달, 인용 팝오버가 정식 논문처럼 동작한다',async()=>{
 const richPaper=()=>({
  title:'Dual ATPase-activated MANTIS',
  abstract:'We characterise MANTIS.',
  sections:[
   {heading:'Abstract',level:1,page:0,kind:'abstract',paragraphs:[para(0,'MANTIS defends bacteria.')]},
   {heading:'Introduction',level:1,page:2,kind:'body',paragraphs:[para(2,'Antiviral systems [1] are widespread (Fig. 1A, Table 1).')]},
   {heading:'Results',level:1,page:4,kind:'body',paragraphs:[para(4,'Activity depends on MtsA (Fig. 2) [1, 2].')]}
  ],
  captions:[
   {kind:'figure',label:'Figure 1',text:'Figure 1 | Protein requirements for MANTIS.',page:9},
   {kind:'figure',label:'Figure 2',text:'Figure 2 | Inverted repeats stimulate restriction.',page:10},
   {kind:'table',label:'Table 1',text:'Table 1 | Cryo-EM statistics.',page:8}
  ],
  references:[
   {page:7,text:'1. Tesson, F. et al. Systematic view of antiviral systems. Nat. Commun. 13, 2561 (2022).'},
   {page:7,text:'2. Payne, L. J. et al. PADLOC web server. Nucleic Acids Res. 49 (2021).'}
  ],
  footnotes:[],skipped:{headers:[],footers:[],pageNumbers:[],equations:[],tables:[],other:[]},stats:{pages:12}
 });
 const f=fixture({structured:richPaper()});
 Object.defineProperty(f.doc.documentElement,'clientWidth',{value:1600,configurable:true});
 // Simulate Zotero's left sidebar open at 210px so left rail sits beside it instead of covering it.
 f.doc.body.classList.add('sidebar-open');
 const sidebar=f.doc.createElement('div');sidebar.id='sidebarContainer';
 sidebar.getBoundingClientRect=()=>({left:0,right:210,top:41,bottom:941,width:210,height:900});
 f.doc.body.appendChild(sidebar);
 await f.sync();

 // Open Left Navigator Rail directly from toolbar button [2]
 const navBtn=f.container.querySelectorAll('button')[2];
 f.press(navBtn);await settle(30);
 const rail=f.doc.querySelector('.sc-fig');
 assert.equal(rail.hidden,false);
 assert.equal(rail.style.getPropertyValue('--sc-sidebar-w'),'210px','left rail sits beside Zotero sidebar');
 // Grouped figures & tables rendered as thumbnail cards
 assert.equal(rail.querySelectorAll('.sc-thumb').length,3,'2 figures + 1 table card');

 // Switch to References tab and verify entries & citation count sort
 f.press(rail.querySelector('[data-fig-tab="refs"]'));await settle(10);
 assert.equal(rail.querySelectorAll('.sc-ref-card').length,2);
 // Switch to Outline tab and jump to Results
 f.press(rail.querySelector('[data-fig-tab="outline"]'));await settle(10);
 assert.ok(rail.querySelectorAll('.sc-outline-item').length>=3);

 // Switch back to Figures, pin Figure 1 in bottom split, then switch to side split
 f.press(rail.querySelector('[data-fig-tab="figures"]'));await settle(10);
 const pinBtn=rail.querySelector('.sc-fig-active-actions button[aria-pressed]');
 f.press(pinBtn);await settle(10);
 const pinDrawer=f.doc.querySelector('.sc-pin');
 const split=f.doc.querySelector('#split-view');
 assert.equal(pinDrawer.hidden,false,'pin drawer opens');
 assert.equal(pinDrawer.getAttribute('data-mode'),'bottom');
 assert.notEqual(split.style.getPropertyValue('margin-bottom'),'','bottom pin reserves bottom room');
 // Switch to side split
 f.press(pinDrawer.querySelector('.sc-pin-tools button[title*="split"], .sc-pin-tools button[title*="분할"]'));await settle(10);
 assert.equal(pinDrawer.getAttribute('data-mode'),'side');
 assert.equal(split.style.getPropertyValue('margin-bottom'),'','bottom margin restored in side mode');

 // Open Lightbox and step + close with Escape
 f.press(rail.querySelector('.sc-fig-active-actions button'));await settle(10);
 const lb=f.doc.querySelector('.sc-lb');
 assert.equal(lb.hidden,false,'lightbox opens');
 assert.match(lb.querySelector('.sc-lb-title').textContent,/Figure|Table/);
 f.doc.dispatchEvent(Object.assign(new f.win.Event('keydown',{bubbles:true}),{key:'Escape'}));await settle(10);
 assert.equal(lb.hidden,true,'Escape closes lightbox');

 // Clicking an inline reference citation opens Citation Popover and jumps to References rail tab
 const page=f.viewDoc.querySelector('.page[data-page-number="1"]');
 const refLink=f.viewDoc.createElement('div');
 refLink.setAttribute('data-sc-ra-ref','ref:1,ref:2');
 refLink.setAttribute('data-sc-ra-ref-label','[1, 2]');
 page.appendChild(refLink);
 await f.sessionOf().figuresPromise;
 // Ensure viewer link click listener is attached
 const diag=f.service.diagnose(f.reader,{fresh:false});
 await diag.drawLinks();
 page.appendChild(refLink);
 refLink.dispatchEvent(new f.viewDoc.defaultView.Event('click',{bubbles:true}));await settle(20);
 // The citation opens the citation card (the work it cites and why), not the older popover.
 const pop=f.doc.querySelector('.sc-cite-card');
 assert.equal(pop.hidden,false,'citation card opens');
 assert.equal(f.doc.querySelector('.sc-cite-pop:not(.sc-cite-card)').hidden,true,'and the older popover stays shut');
 assert.match(pop.textContent,/Tesson, F\. et al\./);
 // Click "Show in list" -> focuses reference in left rail and closes the card
 const showInList=[...pop.querySelectorAll('button')].find(b=>/Show in list|목록에서 보기/.test(b.textContent));
 assert.ok(showInList);
 f.press(showInList);await settle(20);
 assert.equal(pop.hidden,true);
 assert.equal(rail.querySelector('[data-fig-tab="refs"]').getAttribute('aria-selected'),'true');

 // Every button in rail, pin drawer, lightbox, popover carries data-safe/data-opens/data-writes
 for(const host of [rail,pinDrawer,lb,pop]){
  assert.deepEqual(ReaderAssist.unmarkedButtons(host),[],'all buttons marked in '+host.className);
 }

 diag.release();
 f.stop();
 assert.equal(f.doc.querySelectorAll('[data-sc-ra]').length,0,'every overlay removed on stop');
});

test('숨긴 창이나 백그라운드 탭에서는 슬라이드를 건너뛰고 page-width를 바로 다시 맞춘다',async()=>{
 /* On a hidden Gecko window (`open -gj`), CSS transitions stay frozen at 0% (leaving the panel at
    translateX(100%) off-screen) and content-window setTimeout is throttled past 1 s. Skipping the
    slide on hidden documents, scheduling layout settle on unthrottled timers, and bridging a stale
    inner container width during named-zoom refit keeps both panel position and page-width accurate. */
 const f=fixture();
 Object.defineProperty(f.doc,'hidden',{value:true,configurable:true});
 Object.defineProperty(f.doc.documentElement,'clientWidth',{value:1512,configurable:true});
 const split=f.doc.querySelector('#split-view');split.style.setProperty('inset-inline-end','0px');
 const inset=()=>Number(String(split.style.getPropertyValue('inset-inline-end')).replace('px',''))||0;
 const room=()=>1512-180-inset();
 split.getBoundingClientRect=()=>({left:180,right:1512-inset(),top:41,bottom:941,width:room(),height:900});
 const view=f.core._primaryView;
 view._container={get clientWidth(){return room();}};
 view._iframe={style:{width:'100%'},getBoundingClientRect:()=>({left:180,right:1512-inset(),top:41,bottom:941,width:room(),height:900})};
 // Simulate pdf.js container whose natural clientWidth lags at 1332 unless bridged by inline style.width.
 let inlineW='';
 const containerStyle={
  get width(){return inlineW;},
  set width(v){inlineW=String(v||'');},
  getPropertyValue(k){return k==='width'?inlineW:'';},
  getPropertyPriority(){return '';},
  setProperty(k,v){if(k==='width')inlineW=String(v||'');},
  removeProperty(k){if(k==='width')inlineW='';}
 };
 let currentScale=2.0,scaleValue='page-width',pageWidth=1292;
 const pv={
  container:{
   style:containerStyle,
   get clientWidth(){return inlineW?parseFloat(inlineW):1332;},
   scrollWidth:1332,scrollLeft:0,
   querySelector:sel=>sel==='.page'?{getBoundingClientRect:()=>({left:0,right:pageWidth,top:0,bottom:1000,width:pageWidth,height:1000})}:null
  },
  get currentScale(){return currentScale;},
  set currentScale(v){currentScale=v;pageWidth=Math.round(646*v);},
  get currentScaleValue(){return scaleValue;},
  set currentScaleValue(v){
   scaleValue=String(v);
   if(scaleValue==='page-width'){
    currentScale=(pv.container.clientWidth-40)/646;
    pageWidth=Math.round(pv.container.clientWidth-40);
   }
  },
  update(){}
 };
 const win=view._iframeWindow;win.PDFViewerApplication={pdfViewer:pv};win.Event=f.win.Event;win.dispatchEvent=()=>{};
 // Wrap doc.defaultView with a throttled content-window setTimeout without mutating globalThis.setTimeout.
 let contentTimers=0;
 const contentWin=new Proxy(f.win,{
  get(target,prop){
   if(prop==='matchMedia')return ()=>({matches:false});
   if(prop==='setTimeout')return ()=>{contentTimers++;return -999;};
   if(prop==='clearTimeout')return ()=>{};
   const v=Reflect.get(target,prop,target);
   return typeof v==='function'?v.bind(target):v;
  }
 });
 Object.defineProperty(f.doc,'defaultView',{configurable:true,get:()=>contentWin});
 const diag=f.service.diagnose(f.reader,{fresh:true});
 diag.slide(true);
 diag.open();
 // Slide is skipped on hidden doc: no frozen translateX(100%) or transition.
 assert.equal(diag.panel().hidden,false);
 assert.equal(diag.panel().style.transform,'');
 await new Promise(r=>realSetTimeout(r,120));
 assert.equal(contentTimers,0,'layout timers bypassed the throttled hidden content window');
 assert.equal(scaleValue,'page-width','named zoom mode preserved');
 assert.ok(pageWidth<=room()+1,`page shrank to ${pageWidth}px inside ${room()}px room`);
 assert.equal(inlineW,'','temporary container width bridge restored cleanly');
 diag.close();
 await new Promise(r=>realSetTimeout(r,120));
 assert.equal(diag.panel().hidden,true);
 assert.equal(pageWidth,1292,'closing restores full page-width');
 diag.release();
 f.stop();
});

test('리사이저 드래그 중 iframe 포인터를 막고 전환을 끄며, 링크 재페인팅과 sync는 불필요한 흔들림을 만들지 않는다',async()=>{
 const f=fixture();
 Object.defineProperty(f.doc.documentElement,'clientWidth',{value:1360,configurable:true});
 const split=f.doc.querySelector('#split-view');split.style.setProperty('inset-inline-end','0px');
 const view=f.reader._internalReader._primaryView;
 const iframeStyle={pointerEvents:'',removeProperty(k){if(k==='pointer-events')this.pointerEvents='';}};
 view._iframe={style:iframeStyle,getBoundingClientRect:()=>({left:0,right:980,top:41,bottom:900,width:980,height:859})};
 await f.open();await settle(30);
 const panel=f.panel();
 const handle=panel.querySelector('.sc-ra-resizer');
 const down=new f.win.Event('pointerdown');down.button=0;down.clientX=988;down.pointerId=1;
 handle.dispatchEvent(down);
 assert.equal(panel.getAttribute('data-dragging'),'true','dragging disables panel transitions');
 assert.equal(iframeStyle.pointerEvents,'none','iframe does not steal pointer during fast drag');
 const move=new f.win.Event('pointermove');move.clientX=920;move.pointerId=1;
 handle.dispatchEvent(move);
 const up=new f.win.Event('pointerup');up.pointerId=1;
 handle.dispatchEvent(up);
 assert.equal(panel.getAttribute('data-dragging'),null,'drag state clears on release');
 assert.equal(iframeStyle.pointerEvents,'','iframe pointer-events restored');

 // Steady-state sync() must not reset split-view styles when nothing drifted
 const beforeInset=split.style.getPropertyValue('inset-inline-end');
 let setCalls=0;
 const origSet=split.style.setProperty.bind(split.style);
 split.style.setProperty=(k,v,p)=>{setCalls++;return origSet(k,v,p);};
 await f.sync();
 assert.equal(setCalls,0,'steady 1s sync does not touch layout styles when nothing drifted');
 assert.equal(split.style.getPropertyValue('inset-inline-end'),beforeInset);
 split.style.setProperty=origSet;

 // Incremental link painting: already-stamped page links survive repeat pagerendered without flicker
 const s=f.sessionOf();
 s.figures=[{id:'main:1',kind:'figure',group:'main',label:'Figure 1',number:1,page:2,text:'Demo caption'}];
 s.figItems=s.figures;
 s.refs=[{id:'ref:1',num:1,label:'[1] Kim (2025)',text:'Kim et al. 2025.',raw:'1. Kim et al. 2025.',firstAuthor:'Kim',firstAuthorNorm:'kim',year:'2025',yearNum:'2025',page:4,citedPages:[],citeCount:0}];
 const p3=f.viewDoc.querySelector('.page[data-page-number="3"]');
 p3.getBoundingClientRect=()=>({left:0,top:0,width:600,height:800});
 const layer=f.viewDoc.createElement('div');layer.className='textLayer';
 const span=f.viewDoc.createElement('span');span.textContent='As shown in Fig. 1 and [1], it works.';
 layer.appendChild(span);p3.appendChild(layer);
 f.viewDoc.createRange=()=>({setStart(){},setEnd(){},getClientRects:()=>[{left:60,top:80,width:40,height:14}],detach(){}});
 const busHandlers={};
 view._iframeWindow.PDFViewerApplication={eventBus:{on:(n,fn)=>{(busHandlers[n]||=[]).push(fn);},off(){}}};
 await f.sync();
 for(const fn of busHandlers.pagerendered||[])fn();
 const firstLink=p3.querySelector('[data-sc-ra-fig]');
 assert.ok(firstLink,'figure link painted on first render');
 for(const fn of busHandlers.pagerendered||[])fn();
 assert.strictEqual(p3.querySelector('[data-sc-ra-fig]'),firstLink,'repeat pagerendered keeps existing link DOM node without flicker');

 // Clicking neutral white space inside the PDF viewer dismisses an open citation popover
 s.citePop.hidden=false;
 const blankDown=new f.win.Event('pointerdown',{bubbles:true});
 p3.dispatchEvent(blankDown);
 assert.equal(s.citePop.hidden,true,'outside pointerdown in viewer dismisses citation popover');
 f.stop();
});

test('20회 개선 검증: PDF iframe 안에서도 ESC 계층 닫기, Shift+클릭 직행 확대, 캡션 숨김, 흰 여백 자동 크롭, 핀 단축키·돌아가기 바가 동작한다',async()=>{
 // 1. Smart whitespace auto-crop bounds (R6)
 const makeRGBA=(w,h,rect)=>{
  const buf=new Uint8ClampedArray(w*h*4);
  buf.fill(255);
  if(rect){
   for(let y=rect.y;y<rect.y+rect.h;y++){
    for(let x=rect.x;x<rect.x+rect.w;x++){
     const i=(y*w+x)*4;
     buf[i]=30;buf[i+1]=50;buf[i+2]=80;buf[i+3]=255;
    }
   }
  }
  return buf;
 };
 // A 200x200 page with figure content centered in 50..150 x 40..140 -> trimmed tightly!
 const trimmed=ReaderAssist.findContentBounds(makeRGBA(200,200,{x:50,y:40,w:100,h:100}),200,200,{pad:10});
 assert.ok(trimmed,'trims wasted white margins around a figure');
 assert.ok(trimmed.x>=38&&trimmed.x<=42&&trimmed.width<=125&&trimmed.height<=125);
 // Full-bleed figure (almost entire page covered) -> untouched!
 assert.equal(ReaderAssist.findContentBounds(makeRGBA(200,200,{x:4,y:4,w:192,h:192}),200,200,{pad:10}),null);
 // Completely blank white page -> untouched!
 assert.equal(ReaderAssist.findContentBounds(makeRGBA(200,200,null),200,200,{pad:10}),null);

 // 2. Full layered ESC stack from inside PDF viewer iframe (vdoc) + Shift+Click Lightbox + shortcuts + return bar
 const richPaper=()=>({
  title:'MANTIS defence',
  abstract:'Summary.',
  sections:[
   {heading:'Introduction',level:1,page:2,kind:'body',paragraphs:[para(2,'As shown in Fig. 1A and Fig. 2 [1].')]},
   {heading:'Results',level:1,page:4,kind:'body',paragraphs:[para(4,'Further data in Fig. 2.')]}
  ],
  captions:[
   {kind:'figure',label:'Figure 1',text:'Figure 1 | Architecture of MANTIS.',page:9},
   {kind:'figure',label:'Figure 2',text:'Figure 2 | Cryo-EM complex.',page:10}
  ],
  references:[
   {page:7,text:'1. Tesson, F. et al. Antiviral systems. Nat. Commun. 13 (2022). doi:10.1038/s41467-022-30269-9'}
  ],
  footnotes:[],skipped:{headers:[],footers:[],pageNumbers:[],equations:[],tables:[],other:[]},stats:{pages:12}
 });
 const f=fixture({structured:richPaper()});
 const launched=[];f.Z.launchURL=url=>launched.push(url);
 Object.defineProperty(f.doc.documentElement,'clientWidth',{value:1600,configurable:true});
 await f.sync();
 const s=f.sessionOf();
 await s.figuresPromise;
 const diag=f.service.diagnose(f.reader,{fresh:false});
 await diag.drawLinks();

 // Build an in-text figure link inside vdoc (the PDF viewer iframe)
 const p1=f.viewDoc.querySelector('.page[data-page-number="1"]');
 const figLink=f.viewDoc.createElement('div');
 figLink.setAttribute('data-sc-ra-fig','1');
 figLink.setAttribute('data-sc-ra-fig-id','main:1');
 p1.appendChild(figLink);

 // Plain click in vdoc -> opens Left Figure Rail -> pressing Escape IN vdoc immediately closes the Rail!
 figLink.dispatchEvent(new f.viewDoc.defaultView.Event('click',{bubbles:true,cancelable:true}));
 await settle(20);
 assert.equal(s.figOpen,true,'clicking figure opens Left Rail');
 assert.equal(f.doc.querySelector('.sc-fig').hidden,false);
 const escInVdoc=Object.assign(new f.viewDoc.defaultView.Event('keydown',{bubbles:true,cancelable:true}),{key:'Escape'});
 f.viewDoc.dispatchEvent(escInVdoc);
 await settle(10);
 assert.equal(escInVdoc.defaultPrevented,true,'Escape inside PDF viewer iframe is captured');
 assert.equal(s.figOpen,false,'Escape right after clicking a figure closes the figure window');
 assert.equal(f.doc.querySelector('.sc-fig').hidden,true);

 // Shift+Click on in-text Fig. 1 -> opens Full-Screen Lightbox directly!
 s.figActedAt=0;
 const shiftClick=Object.assign(new f.viewDoc.defaultView.Event('click',{bubbles:true,cancelable:true}),{shiftKey:true});
 figLink.dispatchEvent(shiftClick);
 await settle(15);
 const lb=f.doc.querySelector('.sc-lb');
 assert.equal(lb.hidden,false,'Shift+Click on Fig. 1 opens Lightbox directly');
 assert.match(lb.querySelector('.sc-lb-count').textContent,/1 \/ 2/,'counter shows 1 / 2');

 // Lightbox keyboard shortcuts: 'c' toggles caption, '+' zooms in, '0' resets, ']' steps to Fig 2, 'p' pins
 const sendKey=(target,key)=>target.dispatchEvent(Object.assign(new f.win.Event('keydown',{bubbles:true,cancelable:true}),{key}));
 assert.equal(lb.querySelector('.sc-lb-cap').hidden,false);
 sendKey(f.doc,'c');
 assert.equal(lb.querySelector('.sc-lb-cap').hidden,true,'C hides caption for 100% height');
 sendKey(f.doc,'c');
 assert.equal(lb.querySelector('.sc-lb-cap').hidden,false,'C restores caption');
 sendKey(f.doc,'+');
 assert.equal(s.lbZoom,1.25,'+ zooms in');
 sendKey(f.doc,'0');
 assert.equal(s.lbZoom,1,'0 resets zoom');
 sendKey(f.doc,']');
 assert.equal(s.lbItem.label,'Figure 2','] steps to next figure');
 assert.match(lb.querySelector('.sc-lb-count').textContent,/2 \/ 2/);
 sendKey(f.doc,'p');
 assert.equal(s.pins.length,1,'P pins figure from Lightbox');
 assert.equal(f.doc.querySelector('.sc-pin').hidden,false);

 // Layered Escape stack: open Rail + search + Citation Popover + Pin + Lightbox -> each Escape peels one layer
 f.press(f.container.querySelectorAll('button')[2]);await settle(15);
 s.fig.search.value='MANTIS';
 s.citePop.hidden=false;
 sendKey(f.viewDoc,'Escape');assert.equal(lb.hidden,true,'1st Esc closes Lightbox');
 sendKey(f.viewDoc,'Escape');assert.equal(s.citePop.hidden,true,'2nd Esc closes Citation Popover');
 sendKey(f.viewDoc,'Escape');assert.equal(s.fig.search.value,'','3rd Esc clears Rail search');
 sendKey(f.viewDoc,'Escape');assert.equal(s.pins.length,0,'4th Esc closes Pin Drawer');
 assert.equal(s.figOpen,true,'Rail still open until next Esc');
 sendKey(f.viewDoc,'Escape');assert.equal(s.figOpen,false,'5th Esc closes Left Rail');

 // Pin Drawer prev/next + per-pin zoom + Return-to-page bar + DOI link in Citation Popover
 f.press(f.container.querySelectorAll('button')[2]);await settle(15);
 const goPageBtn=[...f.doc.querySelectorAll('.sc-fig-active-actions button')].at(-1);
 f.press(goPageBtn);await settle(10);
 assert.equal(s.fig.returnBar.hidden,false,'jumping to a figure page shows return-to-reading-page bar');
 assert.match(s.fig.returnBtn.textContent,/p\. 3|p\.3/,'remembers reading page 3');
 f.press(s.fig.returnBtn);await settle(10);
 assert.equal(s.fig.returnBar.hidden,true,'clicking return bar hides it and jumps back');
 assert.equal(f.navs.at(-1).pageIndex,2);

 // DOI button inside Citation Popover launches https://doi.org/...
 const refLink=f.viewDoc.createElement('div');
 refLink.setAttribute('data-sc-ra-ref','ref:1');
 refLink.setAttribute('data-sc-ra-ref-label','[1]');
 p1.appendChild(refLink);
 s.figActedAt=0;
 refLink.dispatchEvent(new f.viewDoc.defaultView.Event('click',{bubbles:true,cancelable:true}));
 await settle(20);
 const doiBtn=f.doc.querySelector('.sc-cite-pop button[data-opens="network"]');
 assert.ok(doiBtn,'DOI button present and marked data-opens=network');
 f.press(doiBtn);await settle(5);
 assert.deepEqual(launched,['https://doi.org/10.1038/s41467-022-30269-9']);

 // Verify zero unmarked buttons across all overlays
 for(const sel of ['.sc-ra','.sc-fig','.sc-pin','.sc-lb','.sc-cite-pop']){
  assert.deepEqual(ReaderAssist.unmarkedButtons(f.doc.querySelector(sel)),[],'all buttons marked in '+sel);
 }

 diag.release();
 f.stop();
});

/* ---- the answer card over the paper, and 영역 설명 ---------------------------------- */
const M7={text:'Variant M7 retained 80 percent activity',sortIndex:'00003|000664|00080',color:'#ffd400',position:{pageIndex:3,rects:[[80,664,200,676]]}};
// A line of the popup's menu is its icon, its name and its key; its name is this.
const labelOf=b=>b.querySelector('.sc-ra-mi-label').textContent;
const popupFor=(f,annotation=M7)=>{const made=[];f.service.selectionPopup({reader:f.reader,doc:f.doc,params:{annotation},append:(...n)=>made.push(...n)});return made;};
const cardOf=f=>f.doc.querySelector('.sc-ra-inline');
const doKind=(f,made,kind)=>made[0].querySelector(`button[data-kind="${kind}"]`).dispatchEvent(new f.win.Event('click'));
const typeInCard=(f,text)=>{const n=cardOf(f).querySelector('.sc-ra-input');n.textContent=text;n.dispatchEvent(new f.win.Event('input',{bubbles:true}));};
const aiBodies=f=>f.requests.filter(r=>r.body&&r.body.messages).map(r=>r.body);
const escape=f=>{const e=new f.win.Event('keydown',{bubbles:true,cancelable:true});Object.assign(e,{key:'Escape'});f.doc.body.dispatchEvent(e);return e;};
const SAVE_ANNOTATION='Save as an annotation (attaches the answer at that place in the PDF)';
/* linkedom draws nothing: a canvas whose context records what was drawn, and whose picture is a short JPEG. */
const fakeCanvases=f=>{
 const log=[];
 const dress=canvas=>{
  const ctx={fillStyle:'',clearRect(){},fillRect(...a){log.push(['fill',...a]);},drawImage(source,...a){log.push(['draw',source&&source.width,source&&source.height,...a]);}};
  canvas.getContext=()=>ctx;
  canvas.toDataURL=(type,quality)=>{log.push(['url',type,quality,canvas.width,canvas.height]);return 'data:'+type+';base64,'+'QUJD'.repeat(40);};
  return canvas;
 };
 for(const d of [f.doc,f.viewDoc]){
  const ns=d.createElementNS.bind(d),plain=d.createElement.bind(d);
  d.createElementNS=(space,name,...rest)=>{const n=ns(space,name,...rest);return String(name).toLowerCase()==='canvas'?dress(n):n;};
  d.createElement=(name,...rest)=>{const n=plain(name,...rest);return String(name).toLowerCase()==='canvas'?dress(n):n;};
 }
 return log;
};
const pointer=(f,node,type,x,y)=>{const e=new f.win.Event(type,{bubbles:true,cancelable:true});Object.assign(e,{clientX:x,clientY:y,button:0,pointerId:7});node.dispatchEvent(e);return e;};
const dragBox=(f,x0,y0,x1,y1)=>{const layer=f.doc.querySelector('.sc-ra-snip');pointer(f,layer,'pointerdown',x0,y0);pointer(f,layer,'pointermove',(x0+x1)/2,(y0+y1)/2);pointer(f,layer,'pointerup',x1,y1);};
/* Page 3 at (100, 60) of the reader's document: the view's iframe begins at (50, 41), under the toolbar and beside the
   sidebar, and the page is at (50, 19) inside it. */
const pageThreeOnScreen=f=>{
 f.core._primaryView._iframe={getBoundingClientRect:()=>({left:50,top:41,right:1250,bottom:941,width:1200,height:900})};
 f.viewDoc.querySelector('.page[data-page-number="3"]').getBoundingClientRect=()=>({left:50,top:19,right:662,bottom:811,width:612,height:792});
};
const drawablePdf=f=>{f.core._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:{numPages:10,getPage:async()=>({view:[0,0,612,792],rotate:0,getViewport:({scale})=>({width:612*scale,height:792*scale}),render:()=>({promise:Promise.resolve()})})}};};

test('설명 on a selection answers in a card over the paper: the passage goes with its page, the panel stays shut and the saved conversation is untouched',async()=>{
 const f=fixture();await f.sync();
 const made=popupFor(f),row=made[0];
 assert.equal(row.getAttribute('role'),'group');assert.equal(row.getAttribute('data-tabstop'),'1','one tab stop for the three');
 for(const b of row.querySelectorAll('button')){assert.equal(b.getAttribute('data-opens'),'ai');assert.equal(b.getAttribute('tabindex'),'-1');}
 const card=cardOf(f);assert.equal(card.hidden,true,'no card until one is asked for');
 f.aiReplies.push('It is the headline result (Results, p. 4).\n\nFOLLOW-UPS: How was activity measured? | What limits it?');
 doKind(f,made,'explain');await settle(40);
 assert.equal(card.hidden,false);assert.equal(f.panel().hidden,true,'the side panel is left as it was');
 assert.equal(card.querySelector('.sc-ra-inline-title').textContent,'Explain');
 assert.equal(card.querySelector('.sc-ra-inline-where').textContent,'p. 4');
 assert.equal(card.querySelector('.sc-ra-inline-quote').textContent,'Variant M7 retained 80 percent activity');
 assert.equal(aiBodies(f).length,1,'one request');
 const first=aiBodies(f)[0];
 assert.match(first.messages[0].content,/SELECTED PASSAGE \(the reader selected this on p\. 4[^)]*\):\n"Variant M7 retained 80 percent activity"/);
 assert.equal(first.messages.at(-1).content,PC.quickPrompt('passage',I18N.t).question);
 assert.equal(card.querySelector('.sc-ra-inline-user'),null,'the standing question is not shown as if it had been typed');
 assert.match(card.querySelector('.sc-ra-inline-answer .sc-ra-md').textContent,/headline result/);
 assert.doesNotMatch(card.querySelector('.sc-ra-inline-answer .sc-ra-md').textContent,/FOLLOW-UPS/);
 assert.deepEqual([...card.querySelectorAll('.sc-ra-followups button')].map(b=>b.textContent.trim()),['How was activity measured?','What limits it?']);
 assert.equal(card.querySelector('.sc-ra-inline-note').textContent,'m1','who answered');
 assert.deepEqual(f.sessionOf().data.chat,[],'the saved conversation is untouched');
 assert.equal(f.sessionOf().data.ex.length,1,'and the answer is kept for the 설명 tab');
 assert.deepEqual(ReaderAssist.unmarkedButtons(card),[],'every button of the card says what it does');
 // A follow-up chip asks about the same passage, with the first exchange as history.
 f.aiReplies.push('By residual activity after a heat challenge (Methods, p. 3).');
 f.press(f.byText('How was activity measured?',card));await settle(40);
 const second=aiBodies(f)[1];
 assert.equal(second.messages.at(-1).content,'How was activity measured?');
 assert.match(second.messages[0].content,/SELECTED PASSAGE/,'still about the same passage');
 assert.ok(second.messages.some(m=>m.role==='assistant'&&/headline result/.test(m.content)),'the first answer goes back as history');
 assert.equal(card.querySelectorAll('.sc-ra-inline-user').length,1,'a question the reader chose is shown');
 assert.equal(card.querySelectorAll('.sc-ra-msg-actions').length,1,'only the newest answer carries the actions');
 // Typing works the same way, and Enter sends.
 typeInCard(f,'Why 95 C?');f.aiReplies.push('PCR denatures at 95 C.');
 const enter=new f.win.Event('keydown',{bubbles:true,cancelable:true});Object.assign(enter,{key:'Enter',shiftKey:false,isComposing:false,keyCode:13});
 card.querySelector('.sc-ra-input').dispatchEvent(enter);await settle(40);
 assert.equal(aiBodies(f)[2].messages.at(-1).content,'Why 95 C?');
 assert.equal(card.querySelector('.sc-ra-input').textContent,'','the box is cleared');
 f.stop();assert.equal(f.doc.querySelector('.sc-ra-inline'),null,'the card goes with the session');
});

test('the reader\'s own question for 설명 replaces the standing one, and the standing AI instructions ride on the system message',async()=>{
 const f=fixture({settings:{aiExplainPrompt:'  Explain this for a first-year student.  '},prefs:{aiSystemPrompt:'Answer formally.'}});await f.sync();
 const made=popupFor(f);doKind(f,made,'explain');await settle(40);
 const body=aiBodies(f)[0];
 assert.equal(body.messages.at(-1).content,'Explain this for a first-year student.');
 assert.match(body.messages[0].content,/Answer formally\.$/,'after the built-in rules');
 assert.match(body.messages[0].content,/SELECTED PASSAGE/);
 f.stop();
});

test('질문 opens the card and sends nothing until a question is typed; Esc puts the card away and a late answer does not bring it back',async()=>{
 const f=fixture();await f.sync();
 const made=popupFor(f);doKind(f,made,'ask');await settle(20);
 const card=cardOf(f);assert.equal(card.hidden,false);
 assert.equal(card.querySelector('.sc-ra-inline-title').textContent,'Ask');
 assert.equal(aiBodies(f).length,0,'nothing is sent by opening it');
 assert.equal(card.querySelector('.sc-ra-send').disabled,true);
 typeInCard(f,'What does M7 stand for?');assert.equal(card.querySelector('.sc-ra-send').disabled,false);
 let release;f.aiReplies.push(()=>new Promise(resolve=>{release=()=>resolve({status:200,response:{choices:[{message:{content:'The seventh mutant.'}}]},responseText:JSON.stringify({choices:[{message:{content:'The seventh mutant.'}}]}),getResponseHeader:()=> 'application/json'});}));
 f.press(card.querySelector('.sc-ra-send'));await settle(40);
 assert.equal(aiBodies(f).at(-1).messages.at(-1).content,'What does M7 stand for?');
 assert.equal(card.querySelector('.sc-ra-inline-user').textContent,'What does M7 stand for?');
 assert.equal(f.byText('Stop',card).hidden,false,'it can be stopped while it runs');
 assert.equal(card.querySelector('.sc-ra-send').disabled,true,'and a second question waits');
 const esc=escape(f);
 assert.equal(card.hidden,true);assert.equal(esc.defaultPrevented,true,'the key is ours while the card is up');
 release();await settle(40);
 assert.equal(card.hidden,true,'a late answer does not reopen it');
 assert.equal(card.querySelector('.sc-ra-inline-body').children.length,0,'and its thread is gone');
 assert.equal(f.sessionOf().inline.busy,false);
 // Opened again on something else, it starts clean.
 f.aiReplies.push('A fresh answer.');
 const again=popupFor(f,{text:'Kinetics were measured at 72 C.',position:{pageIndex:2,rects:[[72,600,300,612]]}});doKind(f,again,'explain');await settle(40);
 assert.equal(card.querySelector('.sc-ra-inline-where').textContent,'p. 3');
 assert.equal(card.querySelectorAll('.sc-ra-inline-answer').length,1);assert.match(card.textContent,/A fresh answer\./);assert.doesNotMatch(card.textContent,/seventh mutant/);
 f.stop();
});

test('번역 in the card goes through the translator of the 번역 tab; a translation can be kept as a note but is not a turn of the conversation',async()=>{
 const f=fixture({prefs:{deeplApiKey:'abc:fx'}});await f.sync();
 const made=popupFor(f);doKind(f,made,'translate');await settle(80);
 const card=cardOf(f);
 assert.equal(card.querySelector('.sc-ra-inline-title').textContent,'Translation');
 const deepl=f.requests.filter(r=>/deepl\.com/.test(r.url)&&r.method==='POST');
 assert.equal(deepl.length,1);assert.match(deepl[0].body.text.join(' '),/^Variant \S+ retained 80 percent activity$/,'the passage, with the name the translator must leave alone held back');
 assert.match(card.querySelector('.sc-ra-inline-answer .sc-ra-md').textContent,/^KO:Variant M7 retained/,'and put back in what is shown');
 assert.match(card.querySelector('.sc-ra-inline-note').textContent,/^Translator: DeepL/);
 assert.equal(aiBodies(f).length,0,'no AI request');
 assert.equal(f.byText('Send to the panel conversation',card),undefined,'a translation is not a turn of the conversation');
 assert.deepEqual(ReaderAssist.unmarkedButtons(card),[]);
 f.press(f.byText('Save as a child note',card));await settle(20);
 assert.equal(f.notes.length,1);assert.match(f.notes[0].html,/KO:Variant M7/);assert.match(f.notes[0].html,/Variant M7 retained 80 percent activity/);
 assert.equal(card.querySelector('.sc-ra-inline-note').textContent,'Saved as a child note.');
 // A question typed under a translation is a question about the passage: the translation is not sent back as an answer.
 typeInCard(f,'Is "retained" the right word here?');f.aiReplies.push('Yes.');
 f.press(card.querySelector('.sc-ra-send'));await settle(40);
 const body=aiBodies(f).at(-1);
 assert.equal(body.messages.filter(m=>m.role==='assistant').length,0);assert.match(body.messages[0].content,/SELECTED PASSAGE/);
 f.stop();
});

test('주석으로 저장 writes the answer as a Zotero highlight on the selection, once, and says in the card why it cannot',async()=>{
 const f=fixture();await f.sync();
 const made=popupFor(f);f.aiReplies.push('It is the headline result (Results, p. 4).');
 doKind(f,made,'explain');await settle(40);
 const card=cardOf(f),note=()=>card.querySelector('.sc-ra-inline-note').textContent;
 const b=f.byText(SAVE_ANNOTATION,card);assert.equal(b.getAttribute('data-writes'),'library','it writes to the library and says so');
 // No annotation API in this Zotero: nothing is written, and the card (not the shut panel) says so.
 f.press(b);await settle(20);
 assert.equal(note(),'This Zotero cannot create annotations.');
 const saved=[];f.Z.Annotations={saveFromJSON:async(attachment,json)=>{saved.push({attachment,json});}};f.Z.DataObjectUtilities={generateKey:()=>'ABCD2345'};
 const attachment=f.Z.Items.get(11);attachment.isEditable=()=>false;
 f.press(f.byText(SAVE_ANNOTATION,card));await settle(20);
 assert.equal(saved.length,0);assert.match(note(),/read-only/);
 attachment.isEditable=()=>true;
 f.press(f.byText(SAVE_ANNOTATION,card));await settle(20);
 assert.equal(saved.length,1);assert.equal(saved[0].attachment,attachment);
 const json=saved[0].json;
 assert.deepEqual({key:json.key,type:json.type,color:json.color,pageLabel:json.pageLabel,sortIndex:json.sortIndex,text:json.text},
  {key:'ABCD2345',type:'highlight',color:'#ffd400',pageLabel:'4',sortIndex:'00003|000664|00080',text:'Variant M7 retained 80 percent activity'});
 assert.deepEqual(json.position,{pageIndex:3,rects:[[80,664,200,676]]});
 assert.equal(json.comment,'It is the headline result (Results, p. 4).\n\n— AI explanation · m1');
 assert.match(note(),/^Saved as an annotation\./);
 const done=f.byText('Saved as an annotation',card);assert.equal(done.disabled,true,'the same answer is not saved twice');
 f.press(done);await settle(10);assert.equal(saved.length,1);
 // A selection that runs onto the next page keeps both sets of rectangles; one without Zotero's sort key gets one.
 f.aiReplies.push('Across two pages.');
 const two=popupFor(f,{text:'A sentence that crosses a page break.',position:{pageIndex:4,rects:[[72,80,540,92]],nextPageRects:[[72,700,300,712]]}});doKind(f,two,'explain');await settle(40);
 f.press(f.byText(SAVE_ANNOTATION,card));await settle(20);
 assert.deepEqual(saved[1].json.position,{pageIndex:4,rects:[[72,80,540,92]],nextPageRects:[[72,700,300,712]]});
 assert.equal(saved[1].json.sortIndex,'00004|000000|00000');assert.equal(saved[1].json.color,'#ffd400');
 f.stop();
});

test('패널의 대화로 보내기 moves the card\'s exchange into the paper\'s saved conversation and opens the panel on it',async()=>{
 const f=fixture();await f.sync();
 const made=popupFor(f);f.aiReplies.push('It is the headline result (Results, p. 4).');
 doKind(f,made,'explain');await settle(40);
 const card=cardOf(f),send=f.byText('Send to the panel conversation',card);
 assert.equal(send.getAttribute('data-writes'),'cache');
 f.press(send);await settle(40);
 assert.equal(card.hidden,true,'the card is put away');assert.equal(f.panel().hidden,false,'the panel opens');
 const chat=f.sessionOf().data.chat;
 assert.deepEqual(chat.map(m=>m.role),['user','assistant']);
 assert.equal(chat[0].content,'“Variant M7 retained 80 percent activity”\n'+PC.quickPrompt('passage',I18N.t).question,'as the panel itself writes a question about a passage');
 assert.equal(chat[1].content,'It is the headline result (Results, p. 4).');assert.equal(chat[1].model,'m1');
 assert.match(f.panel().querySelector('.sc-ra-msg-user').textContent,/^“Variant M7 retained 80 percent activity”/);
 // Put right there, the question is asked about the same words of the same page.
 f.press(f.byText('Edit the question',f.panel()));await settle();
 const fix=f.panel().querySelector('.sc-ra-edit[data-edit="question"]'),words=fix.querySelector('.sc-ra-edit-box');
 assert.equal(fix.querySelector('.sc-ra-quote').textContent,'“Variant M7 retained 80 percent activity”');assert.equal(words.textContent,PC.quickPrompt('passage',I18N.t).question);
 words.textContent='Is 80 percent a lot?';f.aiReplies.push('It is the headline result, and high (Results, p. 4).');f.press(f.byText('Send',fix));await settle(40);
 const asked=aiBodies(f).at(-1).messages;
 assert.match(asked[0].content,/SELECTED PASSAGE \(the reader selected this on p\. 4[^)]*\):\n"Variant M7 retained 80 percent activity"/);assert.equal(asked.at(-1).content,'Is 80 percent a lot?');
 assert.deepEqual(f.sessionOf().data.chat.map(m=>m.content),['“Variant M7 retained 80 percent activity”\nIs 80 percent a lot?','It is the headline result, and high (Results, p. 4).']);
 // The conversation goes on from there with that exchange as history.
 typeText(f,'And the mechanism?');f.aiReplies.push('Not stated (Discussion, p. 4).');
 f.press(f.byText('Send',f.panel()));await settle(40);
 assert.ok(aiBodies(f).at(-1).messages.some(m=>m.role==='assistant'&&/headline result/.test(m.content)));
 f.stop();
});

test('영역 설명: a box drawn on a page is cut out of a fresh rendering and sent as a picture with the question; the answer can be kept as an area annotation',async()=>{
 const f=fixture();await f.sync();
 const log=fakeCanvases(f);drawablePdf(f);pageThreeOnScreen(f);
 const button=f.container.querySelectorAll('button')[3];
 f.press(button);
 const layer=f.doc.querySelector('.sc-ra-snip');assert.ok(layer,'the layer is up');assert.equal(button.getAttribute('aria-pressed'),'true');
 assert.equal(layer.getAttribute('data-sc-ra'),'1','it is ours, and goes when the plugin goes');
 assert.equal(aiBodies(f).length,0,'nothing is sent by starting');
 // Too small a box is a slip of the hand, not a region.
 dragBox(f,200,160,205,163);await settle(10);
 assert.ok(f.doc.querySelector('.sc-ra-snip'),'still choosing');assert.match(layer.querySelector('.sc-ra-snip-hint').textContent,/too small/);
 assert.equal(aiBodies(f).length,0);
 f.aiReplies.push('A bar chart of residual activity (Methods, p. 3).');
 dragBox(f,200,160,500,360);await settle(80);
 assert.equal(f.doc.querySelector('.sc-ra-snip'),null,'the layer is put away');assert.equal(button.getAttribute('aria-pressed'),'false');
 const card=cardOf(f);assert.equal(card.hidden,false);
 assert.equal(card.querySelector('.sc-ra-inline-title').textContent,'Explain region');assert.equal(card.querySelector('.sc-ra-inline-where').textContent,'p. 3');
 assert.ok(card.querySelector('.sc-ra-inline-shot canvas'),'the picture is shown in the card');assert.equal(card.querySelector('.sc-ra-inline-quote').hidden,true);
 // The box is (100,100)-(400,300) in page points, and the page was drawn at twice its size.
 const cut=log.find(l=>l[0]==='draw'&&l.length===11);
 assert.deepEqual(cut.slice(1),[1224,1584,200,200,600,400,0,0,600,400]);
 assert.deepEqual(log.find(l=>l[0]==='url').slice(1),['image/jpeg',0.9,600,400]);
 assert.equal(aiBodies(f).length,1);
 const body=aiBodies(f)[0],last=body.messages.at(-1);
 assert.equal(last.role,'user');assert.deepEqual(last.content.map(p=>p.type),['image_url','text'],'the question carries the picture');
 assert.match(last.content[0].image_url.url,/^data:image\/jpeg;base64,/);
 assert.equal(last.content[1].text,PC.quickPrompt('region',I18N.t).question);
 assert.match(body.messages[0].content,/Figure 1\. Residual activity/,'the caption on that page goes with it');
 assert.match(card.querySelector('.sc-ra-inline-answer .sc-ra-md').textContent,/bar chart/);
 assert.deepEqual(ReaderAssist.unmarkedButtons(card),[]);
 // A follow-up is about the same picture: it rides again, and the first exchange goes back as words.
 typeInCard(f,'What is on the y axis?');f.aiReplies.push('Residual activity in percent.');
 f.press(card.querySelector('.sc-ra-send'));await settle(40);
 const next=aiBodies(f)[1];
 assert.deepEqual(next.messages.at(-1).content.map(p=>p.type),['image_url','text']);assert.equal(next.messages.at(-1).content[1].text,'What is on the y axis?');
 assert.ok(next.messages.slice(0,-1).every(m=>typeof m.content==='string'),'earlier turns are words only');
 // As an annotation: an area over the box, in the PDF's own coordinates.
 const saved=[];f.Z.Annotations={saveFromJSON:async(a,json)=>{saved.push(json);}};f.Z.DataObjectUtilities={generateKey:()=>'REGION22'};
 f.press(f.byText(SAVE_ANNOTATION,card));await settle(20);
 assert.equal(saved.length,1);
 assert.equal(saved[0].type,'image');assert.equal('text' in saved[0],false);assert.equal(saved[0].pageLabel,'3');assert.equal(saved[0].sortIndex,'00002|000000|00100');
 assert.deepEqual(saved[0].position,{pageIndex:2,rects:[[100,492,400,692]]});
 assert.match(saved[0].comment,/^Residual activity in percent\.\n\n— AI explanation · m1$/);
 // Sent to the conversation, the picture is named, not carried.
 f.press(f.byText('Send to the panel conversation',card));await settle(40);
 const chat=f.sessionOf().data.chat;
 assert.equal(chat[0].content,'[Region picked on p. 3]\n'+PC.quickPrompt('region',I18N.t).question);assert.equal(chat.length,4);
 assert.doesNotMatch(JSON.stringify(chat),/base64/);
 // And so neither question of it can be asked again: the pencil says why.
 for(const pencil of [...f.panel().querySelectorAll('.sc-ra-ask-actions')].map(n=>n.children[0])){
  f.panel().querySelector('.sc-ra-status').textContent='';f.press(pencil);await settle();
  assert.equal(f.panel().querySelector('.sc-ra-edit'),null);assert.match(f.panel().querySelector('.sc-ra-status').textContent,/asked with a picture cannot be edited/);
 }
 assert.equal(aiBodies(f).length,2);
 f.stop();
});

test('영역 설명 sends nothing when the box is on no page or the page cannot be drawn; Alt+Shift+E starts it, Esc or a second press puts it away',async()=>{
 const f=fixture();await f.sync();
 const button=f.container.querySelectorAll('button')[3];
 f.press(button);assert.ok(f.doc.querySelector('.sc-ra-snip'));
 f.press(button);assert.equal(f.doc.querySelector('.sc-ra-snip'),null,'a second press puts it away');
 const page=f.viewDoc.querySelector('.page[data-page-number="3"]');
 const key=keyDown(f,page,'KeyE');assert.equal(key.defaultPrevented,true);assert.ok(f.doc.querySelector('.sc-ra-snip'),'the key starts it from the PDF');
 assert.equal(button.getAttribute('aria-pressed'),'true');
 escape(f);
 assert.equal(f.doc.querySelector('.sc-ra-snip'),null,'Esc cancels');assert.equal(button.getAttribute('aria-pressed'),'false');
 // A box over no page.
 f.press(button);dragBox(f,200,160,500,360);await settle(40);
 const card=cardOf(f);assert.equal(card.hidden,false);
 assert.match(card.querySelector('.sc-ra-inline-note').textContent,/no PDF page there/);
 assert.equal(card.querySelector('.sc-ra-inline-answer'),null);
 // A page pdf.js cannot draw yet.
 pageThreeOnScreen(f);
 f.press(button);dragBox(f,200,160,500,360);await settle(40);
 assert.match(card.querySelector('.sc-ra-inline-note').textContent,/could not be turned into a picture/);
 assert.equal(aiBodies(f).length,0,'nothing was sent either time');
 assert.equal(ReaderAssist.shortcutOf({code:'KeyE',altKey:true,shiftKey:true}),'snip');
 assert.equal(ReaderAssist.shortcutOf({code:'KeyE',altKey:true,shiftKey:false}),null);
 assert.equal(ReaderAssist.shortcutOf({code:'KeyE',altKey:true,shiftKey:true,target:{nodeName:'DIV',getAttribute:n=>n==='contenteditable'?'true':null}}),null,'never while typing');
 assert.equal(ReaderAssist.KEY_HINTS.other.snip,'Alt+Shift+E');assert.equal(ReaderAssist.KEY_HINTS.mac.snip,'⌥⇧E');
 f.stop();assert.equal(f.doc.querySelector('.sc-ra-snip'),null);assert.equal(f.doc.querySelector('[data-sc-ra]'),null,'nothing of ours is left in the reader');
});

test('a drawn box is placed on the page under its middle, clipped to it, and mapped to pixels and to page space',()=>{
 const pages=[{page:1,rect:{left:0,top:0,right:600,bottom:800,width:600,height:800}},{page:2,rect:{left:0,top:810,right:600,bottom:1610,width:600,height:800}}];
 // Inside page 1, with the iframe's offset taken off.
 const a=ReaderAssist.regionOnPage({left:150,top:240,right:450,bottom:440},{left:50,top:40},pages);
 assert.equal(a.page,1);assert.deepEqual([a.fx0,a.fy0,a.fx1,a.fy1].map(v=>Math.round(v*1000)/1000),[0.167,0.25,0.667,0.5]);
 assert.deepEqual([a.pageWidth,a.pageHeight],[600,800]);
 // Across two pages: the one under the middle, and the box is clipped to it.
 const b=ReaderAssist.regionOnPage({left:100,top:700,right:300,bottom:1000},null,pages);
 assert.equal(b.page,2);assert.equal(b.fy0,0);assert.equal(Math.round(b.fy1*800),190);
 // The middle in the gap between pages: the page it covers most.
 assert.equal(ReaderAssist.regionOnPage({left:100,top:796,right:300,bottom:812},null,pages).page,1);
 assert.equal(ReaderAssist.regionOnPage({left:700,top:0,right:900,bottom:100},null,pages),null,'beside every page');
 assert.equal(ReaderAssist.regionOnPage({left:0,top:0,right:10,bottom:10},null,[]),null);
 // The pixels of a rendering twice the page's size, and page space for the annotation.
 const size={width:600,height:800,transform:[1,0,0,-1,0,800]};
 assert.deepEqual(ReaderAssist.regionPixels({fx0:0.25,fy0:0.25,fx1:0.75,fy1:0.5},{width:1200,height:1600},size,null),{x:300,y:400,width:600,height:400,space:[150,200,300,200]});
 // A page shown turned a quarter: the box goes back to the page as pdf.js draws it.
 const turned=ReaderAssist.viewportFor([0,0,600,800],90);
 const live={width:turned.width,height:turned.height,transform:turned.transform};
 const back=ReaderAssist.regionPixels({fx0:0,fy0:0,fx1:0.5,fy1:0.5},{width:600,height:800},size,live);
 assert.ok(back.space&&back.space.every(Number.isFinite));assert.equal(Math.round(back.space[2]*back.space[3]),Math.round(0.25*600*800),'a quarter of the page stays a quarter of the page');
 // Without the page's size the fractions are used as they are; never outside the canvas.
 assert.deepEqual(ReaderAssist.regionPixels({fx0:0.5,fy0:0,fx1:1,fy1:0.5},{width:100,height:200},null,null),{x:50,y:0,width:50,height:100,space:null});
 const edge=ReaderAssist.regionPixels({fx0:0.9,fy0:0.9,fx1:1,fy1:1},{width:10,height:10},null,null);
 assert.ok(edge.x+edge.width<=10&&edge.y+edge.height<=10&&edge.width>=1&&edge.height>=1);
 assert.equal(ReaderAssist.sortIndexFor(3,123.6),'00003|000000|00124');assert.equal(ReaderAssist.sortIndexFor(0,-5),'00000|000000|00000');assert.equal(ReaderAssist.sortIndexFor(12,1e9),'00012|000000|99999');
});

test('with the local bridge, the chosen model and reasoning level go with each request, are named before one is sent, and file what comes back under them',async()=>{
 const f=fixture({bridge:{version:'1.3.0'},prefs:{aiEndpoint:'',aiModel:'',aiKey:'',aiLocalModel:'opus',aiEffort:'high'}});
 await f.runtime.assist.refresh();await f.open();
 const note=()=>f.panel().querySelector('.sc-ra-summary .sc-ra-note').textContent;
 const again=async()=>{f.press(f.panel().querySelector('[data-tab="marks"]'));await settle();f.press(f.panel().querySelector('[data-tab="ask"]'));await settle();};
 assert.match(note(),/Model: Claude Opus · reasoning: High\.$/,'said before anything is sent');
 f.aiReplies.push('## Summary\nShort (Results, p. 4).');
 f.press(f.byText('Make summary'));await settle(30);
 assert.equal(aiBodies(f).at(-1).model,'opus');assert.equal(aiBodies(f).at(-1).reasoning_effort,'high');
 assert.deepEqual(Object.keys(f.sessionOf().data.summary).map(k=>k.split('|')[0]),['opus·high'],'the summary is filed under the model and level that wrote it');
 assert.match(note(),/^Claude account \(this computer\) · Claude Opus · reasoning: High · /,'who answered, and with what, in words');
 assert.equal(f.byText('Make summary').hidden,true);
 // Another level is another answer: the card offers to make it, and the first is there to come back to.
 f.allPrefs.aiEffort='max';await again();
 assert.equal(f.byText('Make summary').hidden,false,'not passed off as the answer of the new level');
 assert.match(note(),/Model: Claude Opus · reasoning: Max\.$/);
 f.allPrefs.aiEffort='high';await again();
 assert.equal(f.byText('Make summary').hidden,true);assert.match(f.panel().querySelector('.sc-ra-summary').textContent,/Short/);
 // The card over the paper names who answered, and with what.
 f.allPrefs.aiEffort='max';
 const made=popupFor(f);f.aiReplies.push('It is the headline result.');doKind(f,made,'explain');await settle(40);
 assert.equal(aiBodies(f).at(-1).model,'opus');assert.equal(aiBodies(f).at(-1).reasoning_effort,'max');
 assert.equal(cardOf(f).querySelector('.sc-ra-inline-note').textContent,'Claude account (this computer) · Claude Opus · reasoning: Max');
 f.stop();
 // On 자동 for both, the model box decides as before, and what was saved under it is still found.
 const g=fixture({bridge:{version:'1.3.0'},prefs:{aiEndpoint:'',aiModel:'haiku',aiKey:''}});
 await g.runtime.assist.refresh();await g.open();
 assert.match(g.panel().querySelector('.sc-ra-summary .sc-ra-note').textContent,/Model: Claude Haiku\.$/);
 g.aiReplies.push('## Summary\nS.');g.press(g.byText('Make summary'));await settle(30);
 assert.equal(aiBodies(g).at(-1).model,'haiku');assert.equal('reasoning_effort' in aiBodies(g).at(-1),false);
 assert.deepEqual(Object.keys(g.sessionOf().data.summary).map(k=>k.split('|')[0]),['haiku']);
 g.stop();
 // An address in the settings: the model box alone, and no line about a local model.
 const e=fixture({prefs:{aiLocalModel:'opus',aiEffort:'max'}});await e.open();
 assert.doesNotMatch(e.panel().querySelector('.sc-ra-summary .sc-ra-note').textContent,/Model:|reasoning/);
 e.aiReplies.push('## Summary\nS.');e.press(e.byText('Make summary'));await settle(30);
 assert.equal(aiBodies(e).at(-1).model,'m1');assert.equal('reasoning_effort' in aiBodies(e).at(-1),false);
 assert.deepEqual(Object.keys(e.sessionOf().data.summary).map(k=>k.split('|')[0]),['m1']);
 e.stop();
});

test('an AI bridge from before 1.3.0 is named where an answer is asked for when a setting it ignores is chosen, and no picture is sent to it',async()=>{
 const f=fixture({bridge:true,prefs:{aiEndpoint:'',aiModel:'',aiKey:'',aiEffort:'high'}});
 await f.runtime.assist.refresh();await f.open();
 const note=()=>f.panel().querySelector('.sc-ra-summary .sc-ra-note').textContent;
 assert.match(note(),/The installed AI bridge is too old to apply the reasoning level/);
 // A question still goes through it, with the notice beside the answer.
 f.aiReplies.push('An answer.');typeText(f,'What is new?');f.press(f.byText('Send',f.panel()));await settle(40);
 assert.match(f.panel().textContent,/An answer\./);
 assert.match(f.sessionOf().ui.chatNote.textContent,/^The installed AI bridge is too old/,'under the conversation, where the answer is read');
 const sentBefore=aiBodies(f).length;
 // A drawn region is not sent at all: the bridge would answer about a figure it never saw.
 fakeCanvases(f);drawablePdf(f);pageThreeOnScreen(f);
 f.press(f.container.querySelectorAll('button')[3]);dragBox(f,200,160,500,360);await settle(80);
 const card=cardOf(f);assert.equal(card.hidden,false);
 assert.match(card.querySelector('.sc-ra-inline-note').textContent,/Sending a picture needs AI bridge 1\.3\.0 or later/);
 assert.equal(aiBodies(f).length,sentBefore,'nothing was sent');
 assert.equal(card.querySelector('.sc-ra-inline-answer'),null);
 // With nothing chosen that it ignores, there is nothing to say.
 f.allPrefs.aiEffort='auto';
 f.press(f.panel().querySelector('[data-tab="marks"]'));await settle();f.press(f.panel().querySelector('[data-tab="ask"]'));await settle();
 assert.doesNotMatch(note(),/too old/);
 f.allPrefs.aiLocalModel='fable';
 f.press(f.panel().querySelector('[data-tab="marks"]'));await settle();f.press(f.panel().querySelector('[data-tab="ask"]'));await settle();
 assert.match(note(),/too old/,'a model the old bridge does not know');
 f.stop();
});

/* ==== the panel as a study desk. 하이라이트 · 설명 · 주석 · 인용 · 노트 · 퀴즈 beside AI · 번역 · 듣기, and the
   selection tools. Every request below is the fixture's fake server; every annotation is the fake library's. ==== */
const paneOf=(f,id)=>f.panel().querySelector(`[data-pane="${id}"]`);
// The tab already shown folds the panel when pressed again (the rail's own toggle), so it is pressed only to change tabs.
const goTab=async(f,id,n=20)=>{const b=f.panel().querySelector(`[data-tab="${id}"]`);if(b.getAttribute('aria-selected')!=='true'||f.panel().getAttribute('data-collapsed')==='true')f.press(b);await settle(n);};
const keysIn=root=>[...root.querySelectorAll('.sc-st-row')].map(x=>x.getAttribute('data-key'));
const wait=ms=>new Promise(r=>realSetTimeout(r,ms));
const typeIn=(f,box,text)=>{box.value=text;box.dispatchEvent(new f.win.Event('input',{bubbles:true}));};
/* An annotation as Zotero hands it over: `top` is how far down its page it starts. */
const mark=(key,type,text,comment,color,pageIndex,top,added)=>({key,annotationType:type,annotationText:text,annotationComment:comment,annotationColor:color,annotationPageLabel:String(pageIndex+1),
 annotationSortIndex:String(pageIndex).padStart(5,'0')+'|000000|'+String(top).padStart(5,'0'),annotationPosition:JSON.stringify({pageIndex,rects:[[72,780-top,372,792-top]]}),dateAdded:added,dateModified:added});
/* The PDF's annotations, and the three calls that write one, find one and erase one. */
const withAnnotations=(f,list=[])=>{
 const store=list.slice(),saved=[],erased=[];let n=0;
 const attachment=f.Z.Items.get(11);
 attachment.getAnnotations=()=>store.filter(a=>!a.deleted);attachment.isEditable=()=>true;
 f.Z.DataObjectUtilities={generateKey:()=>'KEY'+String(++n).padStart(5,'0')};
 f.Z.Annotations={saveFromJSON:async(target,json)=>{
  assert.equal(target,attachment,'written on this PDF');saved.push(JSON.parse(JSON.stringify(json)));
  const at='2026-12-18 10:00:'+String(n).padStart(2,'0');
  const item={key:json.key,annotationType:json.type,annotationText:json.text||'',annotationComment:json.comment||'',annotationColor:json.color,annotationPageLabel:json.pageLabel||'',annotationSortIndex:json.sortIndex,
   annotationPosition:JSON.stringify(json.position),dateAdded:at,dateModified:at,isEditable:()=>true,async eraseTx(){erased.push(item.key);item.deleted=true;}};
  store.push(item);return item;}};
 f.Z.Items.getByLibraryAndKey=(library,key)=>(library===1&&store.find(a=>a.key===key))||null;
 return {store,saved,erased,attachment};
};
/* Ten sentences of body, long enough to be worth marking. */
const longPaper=()=>{const p=paper();
 p.sections[0].paragraphs=[para(0,'DNA polymerases drive the polymerase chain reaction.','Thermal stability limits how fast a cycle can run.','No polymerase so far keeps its activity above 95 C for long.')];
 p.sections[1].paragraphs=[para(2,'Libraries were screened by compartmentalised self-replication.','Kinetics were measured at 72 C with a fluorescent primer.','Each variant was purified to homogeneity before the assay.')];
 p.sections[2].paragraphs=[para(3,'Variant M7 retained 80 percent activity after 30 minutes at 95 C.','Its half-life at 97 C was four times that of the wild type.','Fidelity was unchanged within the error of the measurement.','We did not test templates longer than two kilobases.')];
 return p;};
const citingPaper=()=>({title:'Dual ATPase-activated MANTIS',abstract:'We characterise MANTIS.',
 sections:[
  {heading:'Introduction',level:1,page:2,kind:'body',paragraphs:[para(2,'Antiviral systems [1] are widespread in bacteria and archaea.')]},
  {heading:'Results',level:1,page:4,kind:'body',paragraphs:[para(4,'Activity depends on MtsA as predicted by earlier tools [1, 2].')]}],
 captions:[],references:[{page:7,text:'1. Tesson, F. et al. Systematic view of antiviral systems. Nat. Commun. 13, 2561 (2022).'},{page:7,text:'2. Payne, L. J. et al. PADLOC web server. Nucleic Acids Res. 49 (2021). https://doi.org/10.1093/nar/gkab883'}],
 footnotes:[],skipped:{headers:[],footers:[],pageNumbers:[],equations:[],tables:[],other:[]},stats:{pages:10}});

test('the panel is eight tabs down a rail on its outer edge, each named for a screen reader; the player lives on 듣기 and the head names the tab shown (down the panel\'s edge the rail is icons alone, their names in the tooltip; across the strip at the foot of the reader an icon over its name, the names gone when they do not fit)',async()=>{
 const f=fixture();await f.open();
 const rail=f.panel().querySelector('.sc-ra-rail'),bar=rail.querySelector('.sc-ra-tabs'),tabs=[...bar.querySelectorAll('[role="tab"]')],texts=[...bar.querySelectorAll('.sc-ra-tab-text')];
 assert.equal(bar.getAttribute('aria-orientation'),'vertical');
 assert.equal(rail.parentNode,f.panel(),'the rail is the panel\'s own column, outside the part that folds');
 assert.deepEqual(tabs.map(b=>b.getAttribute('data-tab')),ALL_TABS);
 assert.deepEqual(texts.map(n=>n.textContent),['AI','Highlight','Explain','Annotations','Cited','Notes','Quiz','Listen']);
 assert.deepEqual(tabs.map(b=>b.getAttribute('aria-label')),['AI: 3-line summary · keyword glossary · summary · chat','The PDF\'s highlights, and automatic highlights','Explanations received, and explaining a region','Comments left on the PDF',
  'Citation cards: the works this paper cites','Reading notes','Comprehension quiz','Listening and the sentence list']);
 for(const b of tabs)assert.equal(b.title,b.getAttribute('aria-label'),'the tooltip says the same');
 assert.deepEqual(tabs.map(b=>!!b.querySelector('.sc-ra-badge')),[false,true,true,true,true,false,false,false],'counts only where something is collected');
 assert.deepEqual([...f.panel().querySelectorAll('[data-pane]')].map(p=>p.getAttribute('data-pane')),ALL_TABS,'one pane each');
 assert.equal(f.panel().querySelectorAll('.sc-ra-player').length,1);assert.ok(paneOf(f,'listen').querySelector('.sc-ra-player'),'the player is on 듣기');
 // The head names the tab shown; a study tab's head carries the count of what it lists (said once, there).
 const heads={ask:/^AI summaries and chat$/,marks:/^(Highlight|Highlights · [\d/]+)$/,explain:/^(Explain|Explanations · [\d/]+)$/,comments:/^Annotations( · [\d/]+)?$/,cites:/^Citation cards( · [\d/]+)?$/,note:/^Notes$/,quiz:/^Quiz$/,listen:/^Listen$/};
 for(const id of ALL_TABS){await goTab(f,id,6);assert.deepEqual([...f.panel().querySelectorAll('[data-pane]')].filter(p=>!p.hidden).map(p=>p.getAttribute('data-pane')),[id]);assert.equal(f.runtime.cache.readerAssist.tab,id);
  assert.match(f.panel().querySelector('.sc-ra-title').textContent,heads[id],'the head names the tab shown');}
 // The tab shown, pressed again, folds the panel to its rail; any tab opens it again on that tab.
 f.press(f.panel().querySelector('[data-tab="listen"]'));await settle(6);
 assert.equal(f.panel().getAttribute('data-collapsed'),'true');assert.ok(rail.isConnected);
 f.press(f.panel().querySelector('[data-tab="quiz"]'));await settle(6);
 assert.equal(f.panel().getAttribute('data-collapsed'),'false');assert.equal(f.runtime.cache.readerAssist.tab,'quiz');
 // Down the panel's edge: icons alone, laid out or not, with room for the names or not.
 assert.equal(rail.getAttribute('data-compact'),'true');
 Object.defineProperty(rail,'clientHeight',{value:600,configurable:true});Object.defineProperty(rail,'scrollHeight',{value:600,configurable:true});
 await goTab(f,'marks');assert.equal(rail.getAttribute('data-compact'),'true');
 // Across the strip at the foot of the reader: an icon over its name, the names gone when they do not fit.
 Object.defineProperty(f.doc.documentElement,'clientWidth',{value:1200,configurable:true});Object.defineProperty(f.doc.documentElement,'clientHeight',{value:900,configurable:true});
 f.press(f.panel().querySelector('.sc-ra-rail-dock'));await settle();
 assert.equal(f.panel().getAttribute('data-dock'),'bottom');assert.equal(bar.getAttribute('aria-orientation'),'horizontal');
 Object.defineProperty(rail,'clientWidth',{value:800,configurable:true});Object.defineProperty(rail,'scrollWidth',{value:800,configurable:true});
 await goTab(f,'explain');assert.equal(rail.hasAttribute('data-compact'),false,'every name fits');
 Object.defineProperty(rail,'scrollWidth',{value:900,configurable:true});
 await goTab(f,'note');assert.equal(rail.getAttribute('data-compact'),'true','a strip wider than the window shows the icons');
 Object.defineProperty(rail,'scrollWidth',{value:800,configurable:true});
 await goTab(f,'marks');assert.equal(rail.hasAttribute('data-compact'),false,'and the names come back when there is room');
 // A name wider than its tab (a language with longer words) is cut short: then every name goes, not just that one.
 for(const n of texts){Object.defineProperty(n,'clientWidth',{value:56,configurable:true});Object.defineProperty(n,'scrollWidth',{value:40,configurable:true});}
 Object.defineProperty(texts[3],'scrollWidth',{value:66,configurable:true});
 await goTab(f,'quiz');assert.equal(rail.getAttribute('data-compact'),'true','one name cut short: icons alone');
 Object.defineProperty(texts[3],'scrollWidth',{value:50,configurable:true});
 await goTab(f,'explain');assert.equal(rail.hasAttribute('data-compact'),false);
 f.stop();
});

test('an empty tab says what fills it; a button that needs an AI, a writable library or a longer paper says which is missing and sends nothing',async()=>{
 const f=fixture({prefs:{aiEndpoint:'',aiModel:''}});await f.open();
 const a=withAnnotations(f);
 const empty=async id=>{await goTab(f,id);return [...paneOf(f,id).querySelectorAll('.sc-st-empty')].map(n=>n.textContent);};
 assert.deepEqual(await empty('marks'),['No highlights yet. Select text in the PDF and press a colour, or press ‘Highlight key sentences’ above.']);
 assert.deepEqual(await empty('explain'),['Explanations you ask for are kept here.']);
 assert.deepEqual(await empty('comments'),['Comments you write are listed here.']);
 await goTab(f,'cites',40);assert.equal(paneOf(f,'cites').querySelectorAll('.sc-st-cite').length,1,'the paper\'s one reference');
 // No AI: the line under the button already says so, and a press changes nothing but its colour.
 await goTab(f,'marks');
 const status=paneOf(f,'marks').querySelector('.sc-st-auto [role="status"]'),idle=status.textContent;
 assert.ok(idle.length>20);assert.doesNotMatch(idle,/Nothing is sent until you press/);
 f.press(f.byText('Highlight key sentences',paneOf(f,'marks')));await settle(40);
 assert.equal(status.textContent,idle);assert.equal(status.getAttribute('data-error'),'true');assert.deepEqual(a.saved,[]);
 await goTab(f,'quiz');f.press(f.byText('Make a quiz',paneOf(f,'quiz')));await settle(40);
 assert.equal(paneOf(f,'quiz').querySelector('.sc-st-quizcard [role="status"]').textContent,idle);assert.ok(!f.sessionOf().data.quiz);
 await goTab(f,'ask');f.press(f.byText('Make 3-line summary',paneOf(f,'ask')));await settle(40);
 assert.equal(paneOf(f,'ask').querySelector('[data-brief="tldr"] .sc-ra-error').textContent,idle);
 assert.equal(aiBodies(f).length,0);
 f.stop();
 // An AI, but nowhere to write an annotation: said before anything is sent.
 const g=fixture({structured:longPaper()});await g.open();await goTab(g,'marks');
 const line=()=>paneOf(g,'marks').querySelector('.sc-st-auto [role="status"]').textContent,start=g.byText('Highlight key sentences',paneOf(g,'marks'));
 g.press(start);await settle(40);
 assert.equal(line(),'This Zotero cannot create annotations.');
 withAnnotations(g).attachment.isEditable=()=>false;
 g.press(start);await settle(40);
 assert.equal(line(),'This library is read-only, so the annotation cannot be saved.');
 assert.equal(aiBodies(g).length,0);
 g.stop();
 // A body too short to choose from.
 const h=fixture();await h.open();await goTab(h,'marks');withAnnotations(h);
 h.press(h.byText('Highlight key sentences',paneOf(h,'marks')));await settle(60);
 assert.equal(paneOf(h,'marks').querySelector('.sc-st-auto [role="status"]').textContent,'No sentences to mark were found in the body.');
 assert.equal(aiBodies(h).length,0);
 h.stop();
});

test('핵심 문장 표시하기 sends the body once as numbered sentences and marks what the model picked as Zotero highlights in the colour of their category; 지우기 takes back only its own',async()=>{
 const f=fixture({structured:longPaper()});await f.open();await goTab(f,'marks');
 const a=withAnnotations(f),pane=paneOf(f,'marks'),status=()=>pane.querySelector('.sc-st-auto [role="status"]').textContent;
 const run=f.byText('Highlight key sentences',pane),clear=pane.querySelector('.sc-st-auto button[data-writes="library"]');
 assert.equal(run.getAttribute('data-opens'),'ai');assert.match(status(),/^Nothing is sent until you press\./);
 assert.equal(clear.hidden,true,'nothing of its own to take back yet');
 assert.deepEqual([...pane.querySelectorAll('.sc-st-cat')].map(b=>[b.textContent.trim(),b.getAttribute('aria-pressed')]),[["What's new",'true'],['Methods','true'],['Result','true'],['Limitations','true']]);
 f.aiReplies.push('1 new\n4 method\n7 result\n10 limit\n99 result');
 f.press(run);await settle(80);
 const bodies=aiBodies(f);assert.equal(bodies.length,1,'one request');
 assert.match(bodies[0].messages[0].content,/Choose between 3 and 3 sentences/,'a short paper is asked for few');
 assert.match(bodies[0].messages[1].content,/^TITLE: Thermostable polymerase evolution\n\n## Introduction \(p\. 1\)\n\[1\] DNA polymerases drive the polymerase chain reaction\./);
 assert.match(bodies[0].messages[1].content,/## Results \(p\. 4\)\n\[7\] Variant M7 retained/);
 assert.doesNotMatch(bodies[0].messages[1].content,/Smith 2020/,'the reference list is not sent');
 const rect=[[72,680,372,692]];
 assert.deepEqual(a.saved,[
  {key:'KEY00001',type:'highlight',color:'#a28ae5',comment:"What's new · Automatic highlights",text:'DNA polymerases drive the polymerase chain reaction.',pageLabel:'1',sortIndex:'00000|000000|00100',position:{pageIndex:0,rects:rect}},
  {key:'KEY00002',type:'highlight',color:'#2ea8e5',comment:'Methods · Automatic highlights',text:'Libraries were screened by compartmentalised self-replication.',pageLabel:'3',sortIndex:'00002|000000|00100',position:{pageIndex:2,rects:rect}},
  {key:'KEY00003',type:'highlight',color:'#5fb236',comment:'Result · Automatic highlights',text:'Variant M7 retained 80 percent activity after 30 minutes at 95 C.',pageLabel:'4',sortIndex:'00003|000000|00100',position:{pageIndex:3,rects:rect}}],
  'the first three named, in PDF coordinates: the fourth is over what was asked for, and there is no sentence 99');
 assert.equal(status(),"Marked 3 highlights. (What's new 1 · Methods 1 · Result 1)");
 const hl=f.sessionOf().data.hl;
 assert.deepEqual(Object.keys(hl.keys),['KEY00001','KEY00002','KEY00003']);assert.equal(hl.keys.KEY00003.cat,'result');assert.equal(hl.last.made,3);assert.equal(hl.last.model,'m1');
 // The list under it shows them, each under its category, and the colours in use become filters named the same.
 assert.deepEqual(keysIn(pane),['KEY00001','KEY00002','KEY00003']);
 assert.equal(pane.querySelector('.sc-st-listcard .sc-ra-h3').textContent,'Highlights · 3');
 assert.deepEqual([...pane.querySelectorAll('.sc-st-row .sc-st-kind')].map(n=>n.textContent),["What's new",'Methods','Result']);
 assert.equal(pane.querySelector('.sc-st-row .sc-st-comment'),null,'the label it wrote is the row\'s kind already, not repeated under it');
 assert.deepEqual([...pane.querySelectorAll('.sc-st-color')].map(b=>b.title),["What's new",'Methods','Result']);
 // Its own label is not a comment of the reader's.
 await goTab(f,'comments');assert.deepEqual(keysIn(paneOf(f,'comments')),[]);await goTab(f,'marks');
 // Asked again: what is already highlighted is left as it is.
 f.aiReplies.push('1 new\n4 method\n7 result');
 f.press(run);await settle(80);
 assert.equal(a.saved.length,3);assert.equal(status(),'No new sentences were marked. Skipped 3 that were already highlighted or could not be placed.');
 // 지우기: the first press says what the second will do.
 assert.equal(clear.hidden,false);assert.equal(clear.textContent.trim(),'Clear 3 automatic highlights');
 f.press(clear);await settle(5);
 assert.deepEqual(a.erased,[]);assert.equal(status(),'Press again to remove 3 automatic highlights from the PDF. This cannot be undone.');assert.equal(clear.textContent.trim(),'Confirm: clear 3');
 a.store.find(x=>x.key==='KEY00002').annotationComment='My own words on the screen';
 f.press(clear);await settle(20);
 assert.deepEqual(a.erased,['KEY00001','KEY00003'],'the one the reader has written on is theirs now');
 assert.equal(status(),'Removed 2 automatic highlights. Kept 1 whose comment was changed or that could not be removed.');
 assert.deepEqual(f.sessionOf().data.hl.keys,{});assert.equal(clear.hidden,true);
 assert.deepEqual(keysIn(pane),['KEY00002']);assert.equal(pane.querySelector('.sc-st-row .sc-st-kind').textContent,'Highlight');
 assert.equal(pane.querySelector('.sc-st-row .sc-st-comment').textContent,'My own words on the screen');
 await goTab(f,'comments');assert.deepEqual(keysIn(paneOf(f,'comments')),['KEY00002'],'and it is a comment now');
 assert.deepEqual(ReaderAssist.unmarkedButtons(f.panel()),[]);
 f.stop();
});

test('the reader closed while the automatic highlights are being drawn: each one that is in the PDF can be taken back on the next opening; one Zotero refuses is not counted',async()=>{
 const f=fixture({structured:longPaper()});await f.open();await goTab(f,'marks');const a=withAnnotations(f),save=f.Z.Annotations.saveFromJSON;
 // Zotero writes each in a transaction of its own.
 f.Z.Annotations.saveFromJSON=async(...x)=>{await wait(20);return save(...x);};
 f.aiReplies.push('1 new\n4 method\n7 result');f.press(f.byText('Highlight key sentences',paneOf(f,'marks')));
 for(let i=0;i<200&&a.saved.length<2;i++)await wait(4);
 f.stop();await wait(80);assert.ok(a.saved.length>=2);
 const file=()=>JSON.parse(f.fileIO.files.get(f.folder+'1-ATT.state.json')).hl.keys;assert.deepEqual(Object.keys(file()),a.saved.map(x=>x.key));
 const g=fixture({io:f.fileIO,structured:longPaper()});await g.open();await goTab(g,'marks');const pane=paneOf(g,'marks'),clear=pane.querySelector('.sc-st-auto button[data-writes="library"]');
 assert.equal(clear.hidden,false);assert.equal(clear.textContent.trim(),'Clear '+a.saved.length+' automatic highlights');
 const b=withAnnotations(g,a.store),own=g.Z.Annotations.saveFromJSON;let n=0;g.Z.DataObjectUtilities={generateKey:()=>'NEW'+(++n)};
 g.Z.Annotations.saveFromJSON=async(target,json)=>{if(json.key==='NEW2')throw Error('locked');return own(target,json);};
 g.aiReplies.push('2 new\n5 method\n8 result');g.press(g.byText('Highlight key sentences',pane));await settle(80);
 assert.deepEqual(b.saved.map(x=>x.key),['NEW1']);assert.deepEqual(Object.keys(g.sessionOf().data.hl.keys),[...a.saved.map(x=>x.key),'NEW1']);
 g.stop();
});

test('only the chosen categories are asked for, the amount is the reader\'s, and both are remembered',async()=>{
 const state={};
 const f=fixture({structured:longPaper(),runtimeState:state});await f.open();await goTab(f,'marks');
 const a=withAnnotations(f),pane=paneOf(f,'marks'),cat=id=>pane.querySelector(`.sc-st-cat[data-cat="${id}"]`);
 f.press(cat('method'));await settle(5);f.press(cat('limit'));await settle(5);
 assert.deepEqual(state.readerAssist.study.cats,['new','result']);assert.equal(cat('method').getAttribute('aria-pressed'),'false');
 f.press(f.byText('More',pane));await settle(5);assert.equal(state.readerAssist.study.density,'high');
 f.aiReplies.push('4 method\n7 result');
 f.press(f.byText('Highlight key sentences',pane));await settle(80);
 const system=aiBodies(f)[0].messages[0].content;
 assert.match(system,/^- new: /m);assert.match(system,/^- result: /m);assert.doesNotMatch(system,/^- (method|limit): /m);
 assert.deepEqual(a.saved.map(x=>x.color),['#5fb236'],'a category that was switched off is not marked even when the model names it');
 // With none chosen there is nothing to ask for.
 f.press(cat('new'));await settle(5);f.press(cat('result'));await settle(5);
 assert.equal(f.byText('Highlight key sentences',pane).disabled,true);
 f.stop();
 const g=fixture({structured:longPaper(),runtimeState:state});await g.open();await goTab(g,'marks');
 assert.deepEqual([...paneOf(g,'marks').querySelectorAll('.sc-st-cat')].map(b=>b.getAttribute('aria-pressed')),['false','false','false','false'],'as it was left');
 assert.equal(g.byText('More',paneOf(g,'marks')).getAttribute('aria-pressed'),'true');
 g.stop();
});

test('the 하이라이트 and 주석 tabs list what is on the PDF: filtered by colour, source and words, ordered, copied out, kept in step with the PDF, and each row a way back to its place',async()=>{
 const f=fixture();
 const a=withAnnotations(f,[
  mark('A','highlight','Variant M7 retained 80 percent activity','check this against Fig. 2','#ffd400',3,100,'2026-01-02 09:00:00'),
  mark('B','highlight','Kinetics were measured at 72 C','','#5fb236',2,116,'2026-01-03 09:00:00'),
  mark('C','underline','DNA polymerases drive PCR','','#ff6666',0,100,'2026-01-01 09:00:00'),
  mark('D','note','','a sticky note','#ffd400',4,50,'2026-01-04 09:00:00'),
  mark('E','image','','','#ffd400',5,50,'2026-01-05 09:00:00')]);
 await f.open();await goTab(f,'marks');
 const pane=paneOf(f,'marks'),title=()=>pane.querySelector('.sc-st-listcard .sc-ra-h3').textContent;
 assert.deepEqual(keysIn(pane),['C','B','A'],'in the order of the paper; a note and an area are not highlights');
 assert.equal(title(),'Highlights · 3');
 assert.deepEqual([...pane.querySelectorAll('.sc-st-row .sc-st-kind')].map(n=>n.textContent),['Underline','Highlight','Highlight']);
 assert.equal(pane.querySelector('[data-key="A"] .sc-st-comment').textContent,'check this against Fig. 2');
 assert.equal(pane.querySelector('[data-key="B"] .sc-st-comment'),null);
 // The colours in use, with how many of each: pressing one shows only that colour.
 const colors=()=>[...pane.querySelectorAll('.sc-st-color')];
 assert.deepEqual(colors().map(b=>[b.textContent.trim(),b.getAttribute('aria-pressed')]),[['1','false'],['1','false'],['1','false']]);
 assert.ok(colors().every(b=>/^Show only /.test(b.getAttribute('aria-label'))));
 f.press(colors()[1]);await settle(5);
 assert.deepEqual(keysIn(pane),['B']);assert.equal(title(),'Highlights · 1/3');assert.equal(colors()[1].getAttribute('aria-pressed'),'true');
 f.press(colors()[1]);await settle(5);assert.deepEqual(keysIn(pane),['C','B','A']);
 // Order, remembered.
 f.press(f.byText('Newest first',pane));await settle(10);
 assert.deepEqual(keysIn(pane),['B','A','C']);assert.equal(f.runtime.cache.readerAssist.study.sort,'new');
 f.press(f.byText('Oldest first',pane));await settle(10);assert.deepEqual(keysIn(pane),['C','A','B']);
 f.press(f.byText('Paper order',pane));await settle(10);assert.deepEqual(keysIn(pane),['C','B','A']);
 // Who made it: nothing here was marked automatically.
 f.press(f.byText('Automatic',pane));await settle(10);
 assert.deepEqual(keysIn(pane),[]);assert.equal(pane.querySelector('.sc-st-list .sc-st-empty').textContent,'No highlights made automatically.');
 f.press(f.byText('By hand',pane));await settle(10);assert.deepEqual(keysIn(pane),['C','B','A']);
 f.press(f.byText('All',pane));await settle(10);
 // Words, in any order, a moment after the typing stops.
 const box=pane.querySelector('.sc-st-search');assert.equal(box.getAttribute('aria-label'),'Search highlights');
 typeIn(f,box,'72 kinetics');assert.deepEqual(keysIn(pane),['C','B','A'],'not on every key');
 await wait(220);await settle(5);assert.deepEqual(keysIn(pane),['B']);
 typeIn(f,box,'');await wait(220);await settle(5);assert.deepEqual(keysIn(pane),['C','B','A']);
 // Out of the panel: Markdown, CSV, a child note.
 f.press(f.byText('Copy as Markdown',pane));await settle(5);
 assert.equal(f.copied.at(-1),'# Thermostable polymerase evolution\n\n> DNA polymerases drive PCR (Underline, p. 1)\n\n> Kinetics were measured at 72 C (Highlight, p. 3)\n\n> Variant M7 retained 80 percent activity (Highlight, p. 4)\n\ncheck this against Fig. 2\n');
 f.press(f.byText('Copy as CSV',pane));await settle(5);
 assert.deepEqual(f.copied.at(-1).split('\r\n').slice(0,2),['page,type,label,color,text,comment,added','1,underline,Underline,#ff6666,DNA polymerases drive PCR,,2026-01-01 09:00:00']);
 f.press(f.byText('Save as a child note',pane));await settle(10);
 assert.equal(f.notes.at(-1).id,10);assert.match(f.notes.at(-1).html,/Variant M7 retained 80 percent activity/);assert.match(f.notes.at(-1).html,/check this against Fig\. 2/);
 // Back to the place: the annotation itself, by its key.
 f.press(pane.querySelector('[data-key="A"] .sc-st-quote'));await settle(5);
 assert.deepEqual(f.navs.at(-1),{annotationID:'A'});
 const chip=pane.querySelector('[data-key="B"] .sc-ref-chip');assert.equal(chip.textContent,'p. 3');assert.equal(chip.getAttribute('aria-label'),'Go to p. 3');
 f.press(chip);await settle(5);assert.deepEqual(f.navs.at(-1),{annotationID:'B'});
 // A highlight made in the PDF shows up at the next tick, without a press.
 a.store.push(mark('F','highlight','Thermal stability limits cycling speed','','#ffd400',0,116,'2026-01-06 09:00:00'));
 await f.sync();
 assert.deepEqual(keysIn(pane),['C','F','B','A']);assert.equal(title(),'Highlights · 4');
 // 주석: what carries the reader's own words.
 await goTab(f,'comments');
 const notes=paneOf(f,'comments');
 assert.deepEqual(keysIn(notes),['A','D'],'a commented highlight and a note');
 assert.equal(notes.querySelector('.sc-ra-h3').textContent,'Annotations · 2');
 assert.equal(notes.querySelector('[data-key="D"] .sc-st-quote'),null,'a note has none of the paper\'s text to show');
 assert.equal(notes.querySelector('[data-key="D"] .sc-st-kind').textContent,'Note');assert.equal(notes.querySelector('[data-key="D"] .sc-st-comment').textContent,'a sticky note');
 f.press(notes.querySelector('[data-key="D"] .sc-ref-chip'));await settle(5);assert.deepEqual(f.navs.at(-1),{annotationID:'D'},'its page chip goes to it');
 f.press(f.byText('Newest first',notes));await settle(10);assert.deepEqual(keysIn(notes),['D','A']);
 typeIn(f,notes.querySelector('.sc-st-search'),'sticky');await wait(220);await settle(5);
 assert.deepEqual(keysIn(notes),['D']);assert.equal(notes.querySelector('.sc-ra-h3').textContent,'Annotations · 1/2');
 f.press(f.byText('Copy as Markdown',notes));await settle(5);
 assert.equal(f.copied.at(-1),'# Thermostable polymerase evolution\n\n- Note, p. 5\n\na sticky note\n');
 a.store.find(x=>x.key==='B').annotationComment='added in the PDF';a.store.find(x=>x.key==='B').dateModified='2026-01-07 09:00:00';
 typeIn(f,notes.querySelector('.sc-st-search'),'');await wait(220);await f.sync();
 assert.deepEqual(keysIn(notes),['D','B','A'],'newest first, and the new comment is there');
 assert.deepEqual(ReaderAssist.unmarkedButtons(f.panel()),[]);
 f.stop();
});

test('주석 달기 on a selection saves the reader\'s own words as a highlight that carries them: no AI is asked, the card says so and goes away, and a failure keeps the words',async()=>{
 const f=fixture({holdTimers:true});await f.sync();
 const a=withAnnotations(f);
 const made=popupFor(f),tools=made[1],tool=tools.querySelector('[data-tool="comment"]');
 assert.equal(tool.getAttribute('data-writes'),'library');assert.equal(tool.title,'Leave your own comment on the selection as an annotation (Shortcut C)','the title names its key');
 f.press(tool);await settle(20);
 const card=cardOf(f),send=card.querySelector('.sc-ra-send'),input=card.querySelector('.sc-ra-input'),line=()=>card.querySelector('.sc-ra-inline-note').textContent;
 assert.equal(card.hidden,false);assert.equal(f.panel().hidden,true,'the panel is left shut');
 assert.equal(card.querySelector('.sc-ra-inline-title').textContent,'Comment');assert.equal(card.querySelector('.sc-ra-inline-quote').textContent,M7.text);
 assert.equal(send.getAttribute('data-writes'),'library');assert.equal(send.hasAttribute('data-opens'),false,'this press writes; it asks nobody');
 assert.equal(send.getAttribute('aria-label'),'Save comment');assert.equal(input.getAttribute('data-placeholder'),'Write your comment on this part');assert.equal(input.getAttribute('aria-label'),'Comment text');
 assert.equal(line(),'Enter saves. The selected text becomes a highlight carrying this comment.');
 assert.equal(send.disabled,true,'nothing to save yet');
 assert.deepEqual(ReaderAssist.unmarkedButtons(card),[]);
 // A read-only library: said in the card, with the words still in the box.
 a.attachment.isEditable=()=>false;
 typeInCard(f,'Compare with the wild type in Fig. 2.');assert.equal(send.disabled,false);
 f.press(send);await settle(30);
 assert.equal(line(),'This library is read-only, so the annotation cannot be saved.');assert.equal(input.textContent,'Compare with the wild type in Fig. 2.');assert.deepEqual(a.saved,[]);
 a.attachment.isEditable=()=>true;
 const enter=new f.win.Event('keydown',{bubbles:true,cancelable:true});Object.assign(enter,{key:'Enter',shiftKey:false,isComposing:false,keyCode:13});
 input.dispatchEvent(enter);await settle(30);
 assert.deepEqual(a.saved,[{key:'KEY00001',type:'highlight',color:'#ffd400',comment:'Compare with the wild type in Fig. 2.',text:M7.text,pageLabel:'4',sortIndex:M7.sortIndex,position:M7.position}]);
 assert.equal(aiBodies(f).length,0,'no AI is asked');
 assert.equal(line(),'Saved as an annotation. It shows at that place in the PDF.');assert.equal(input.textContent,'');assert.equal(card.hidden,false,'long enough to be read');
 await f.fire();assert.equal(card.hidden,true,'then it goes away by itself');
 assert.deepEqual(f.sessionOf().data.ex||[],[],'a comment is not an explanation');
 // It is on the 주석 tab, and the next card is an ordinary one again.
 await f.open();await goTab(f,'comments');
 assert.deepEqual(keysIn(paneOf(f,'comments')),['KEY00001']);assert.equal(paneOf(f,'comments').querySelector('.sc-st-comment').textContent,'Compare with the wild type in Fig. 2.');
 doKind(f,popupFor(f),'ask');await settle(20);
 assert.equal(send.getAttribute('data-opens'),'ai');assert.equal(send.hasAttribute('data-writes'),false);assert.equal(send.getAttribute('aria-label'),'Send');
 // 복사 copies what was selected and says so on the button.
 const again=popupFor(f)[1],copy=again.querySelector('[data-tool="copy"]');
 assert.equal(copy.getAttribute('data-safe'),'view');
 f.press(copy);await settle(5);
 assert.equal(f.copied.at(-1),M7.text);assert.equal(labelOf(copy),'Copied');
 f.stop();
});

test('a list with nothing to show for what was typed or picked says which of the two it was, and for what',async()=>{
 const f=fixture({structured:citingPaper()});
 withAnnotations(f,[
  mark('A','highlight','Variant M7 retained 80 percent activity','my note','#ffd400',3,100,'2026-01-02 09:00:00'),
  mark('B','highlight','Kinetics were measured at 72 C','Result · Automatic highlights','#5fb236',2,116,'2026-01-03 09:00:00')]);
 await f.open();
 f.sessionOf().data.hl={keys:{B:{cat:'result',comment:'Result · Automatic highlights',at:1}}};
 await goTab(f,'marks');
 const says=id=>[...paneOf(f,id).querySelectorAll('.sc-st-empty')].map(n=>n.textContent),pick=async(id,label)=>{f.press(f.byText(label,paneOf(f,id)));await settle(10);};
 const type=async(id,words)=>{typeIn(f,paneOf(f,id).querySelector('.sc-st-search'),words);await wait(220);await settle(10);};
 const colour=async i=>{f.press([...paneOf(f,'marks').querySelectorAll('.sc-st-color')][i]);await settle(10);};
 assert.deepEqual(keysIn(paneOf(f,'marks')),['B','A']);assert.deepEqual(says('marks'),[]);
 // The words typed are said back; long ones are shortened, and spaces alone are no search.
 await type('marks','  plasmid ');assert.deepEqual(says('marks'),['Nothing found for ‘plasmid’.']);
 await type('marks','thermostability of the engineered variants over time');assert.deepEqual(says('marks'),['Nothing found for ‘thermostability of the engineered varian…’.']);
 await type('marks','   ');assert.deepEqual(says('marks'),[]);assert.deepEqual(keysIn(paneOf(f,'marks')),['B','A']);
 // No words: who made them, and the colour picked, the other's colour being the one that empties the list.
 await colour(1);await pick('marks','By hand');assert.deepEqual(says('marks'),['None of the highlights made by hand is in this colour.']);
 await colour(1);await colour(0);await pick('marks','Automatic');assert.deepEqual(says('marks'),['None of the automatic highlights is in this colour.']);
 await colour(0);assert.deepEqual(keysIn(paneOf(f,'marks')),['B']);
 // Words come first when both are there.
 await type('marks','plasmid');assert.deepEqual(says('marks'),['Nothing found for ‘plasmid’.']);
 await goTab(f,'comments');await type('comments','plasmid');assert.deepEqual(says('comments'),['Nothing found for ‘plasmid’.']);
 await goTab(f,'cites',40);await type('cites','plasmid');assert.deepEqual(says('cites'),['Nothing found for ‘plasmid’.']);
 await pick('cites','Pinned');assert.deepEqual(says('cites'),['Nothing found for ‘plasmid’.']);
 await type('cites','  ');assert.deepEqual(says('cites'),["Nothing pinned. Press a card's pin to collect it here."]);
 f.stop();
 // Only by hand, and none of them: the same tab on a paper whose highlights were all marked automatically.
 const g=fixture();withAnnotations(g,[mark('B','highlight','Kinetics were measured at 72 C','Result · Automatic highlights','#5fb236',2,116,'2026-01-03 09:00:00')]);
 await g.open();g.sessionOf().data.hl={keys:{B:{cat:'result',comment:'Result · Automatic highlights',at:1}}};
 g.sessionOf().data.ex=[{id:'e1',kind:'region',text:'',label:'Fig. 1',page:2,at:1,thread:[{role:'user',content:'What is this?',at:1},{role:'assistant',content:'A plot.',at:2}]}];
 await goTab(g,'marks');g.press(g.byText('By hand',paneOf(g,'marks')));await settle(10);
 assert.deepEqual([...paneOf(g,'marks').querySelectorAll('.sc-st-empty')].map(n=>n.textContent),['No highlights made by hand.']);
 await goTab(g,'explain');g.press(g.byText('Text',paneOf(g,'explain')));await settle(10);
 assert.deepEqual([...paneOf(g,'explain').querySelectorAll('.sc-st-empty')].map(n=>n.textContent),['No text explained yet.']);
 g.stop();
});

test('every answer of the card is kept with the paper and listed on the 설명 tab, where it is searched, copied, taken up again or removed',async()=>{
 const f=fixture();await f.sync();
 f.aiReplies.push('It is the headline result (Results, p. 4).');
 doKind(f,popupFor(f),'explain');await settle(60);
 let kept=f.sessionOf().data.ex;
 assert.equal(kept.length,1);
 assert.deepEqual([kept[0].kind,kept[0].page,kept[0].text,kept[0].sortIndex,kept[0].color],['explain',4,M7.text,M7.sortIndex,M7.color]);assert.deepEqual(kept[0].position,M7.position);
 assert.deepEqual(kept[0].thread.map(m=>[m.role,!!m.auto]),[['user',true],['assistant',false]]);assert.equal(kept[0].thread[1].content,'It is the headline result (Results, p. 4).');
 // A translation is kept the same way, under its own record.
 doKind(f,popupFor(f,{...M7,text:'Kinetics were measured at 72 C.'}),'translate');await settle(60);
 kept=f.sessionOf().data.ex;
 assert.deepEqual(kept.map(r=>r.kind),['translate','explain'],'the newest first');assert.equal(kept[0].thread.at(-1).kind,'translation');
 escape(f);
 await f.open();await goTab(f,'explain');
 const pane=paneOf(f,'explain'),cards=()=>[...pane.querySelectorAll('.sc-st-ex')],title=()=>pane.querySelector('.sc-ra-h3').textContent;
 assert.equal(title(),'Explanations · 2');
 assert.deepEqual(cards().map(c=>c.querySelector('.sc-st-kind').textContent),['Translation','Explain']);
 const first=cards()[1];
 assert.equal(first.querySelector('.sc-st-quote-text').textContent,M7.text);assert.match(first.querySelector('.sc-ra-md').textContent,/headline result/);
 assert.equal(first.querySelector('.sc-st-asked'),null,'the standing question is not shown as if it had been typed');
 assert.equal(first.querySelector('.sc-ref-chip').textContent,'p. 4');
 assert.match(first.querySelector('.sc-ra-note').textContent,/^m1 · /,'who answered, and when');
 // Words and kinds.
 typeIn(f,pane.querySelector('.sc-st-search'),'headline');await wait(220);await settle(5);
 assert.equal(cards().length,1);assert.equal(title(),'Explanations · 1/2');
 typeIn(f,pane.querySelector('.sc-st-search'),'');await wait(220);await settle(5);
 f.press(f.byText('Figures and regions',pane));await settle(5);
 assert.equal(cards().length,0);assert.equal(pane.querySelector('.sc-st-empty').textContent,'No figure or region explained yet.');
 f.press(f.byText('All',pane));await settle(5);
 f.press(f.byText('Copy as Markdown',pane));await settle(5);
 assert.match(f.copied.at(-1),/^# Thermostable polymerase evolution\n\n## “Kinetics were measured at 72 C\.” \(p\. 4\)\n\n/);assert.match(f.copied.at(-1),/## “Variant M7 retained 80 percent activity” \(p\. 4\)\n\nIt is the headline result \(Results, p\. 4\)\.\n$/);
 f.press(f.byText('Copy answer',cards()[1]));await settle(5);assert.equal(f.copied.at(-1),'It is the headline result (Results, p. 4).');
 f.press(f.byText('Save as a child note',cards()[1]));await settle(10);
 assert.match(f.notes.at(-1).html,/headline result/);assert.match(f.notes.at(-1).html,/Variant M7 retained 80 percent activity/);
 // 이어서 묻기 opens the card on that passage with what was said, and the next answer lengthens the same record.
 f.press(f.byText('Ask a follow-up',cards()[1]));await settle(20);
 const card=cardOf(f);
 assert.equal(card.hidden,false);assert.equal(card.querySelector('.sc-ra-inline-title').textContent,'Explain');assert.equal(card.querySelector('.sc-ra-inline-quote').textContent,M7.text);
 assert.match(card.querySelector('.sc-ra-inline-answer .sc-ra-md').textContent,/headline result/,'the earlier answer is there to read');
 const before=aiBodies(f).length;
 typeInCard(f,'Why 95 C?');f.aiReplies.push('PCR denatures at 95 C.');
 f.press(card.querySelector('.sc-ra-send'));await settle(60);
 assert.equal(aiBodies(f).length,before+1,'opening it sent nothing; the question did');
 const body=aiBodies(f).at(-1);
 assert.equal(body.messages.at(-1).content,'Why 95 C?');assert.match(body.messages[0].content,/SELECTED PASSAGE \(the reader selected this on p\. 4/);
 assert.ok(body.messages.some(m=>m.role==='assistant'&&/headline result/.test(m.content)),'the first answer goes back as history');
 kept=f.sessionOf().data.ex;
 assert.deepEqual(kept.map(r=>[r.kind,r.thread.length]),[['explain',4],['translate',1]],'the same record, longer, and on top');
 assert.equal(cards()[0].querySelector('.sc-st-asked').textContent,'Q. Why 95 C?');
 escape(f);
 // Removed one at a time, or all at once after a second press.
 f.press(f.byText('Remove this explanation',cards()[1]));await settle(5);
 assert.deepEqual(f.sessionOf().data.ex.map(r=>r.kind),['explain']);
 const clear=f.byText('Clear all explanations',pane);assert.equal(clear.getAttribute('data-writes'),'cache');
 f.press(clear);await settle(5);
 assert.equal(f.sessionOf().data.ex.length,1,'the first press only asks');
 assert.equal(f.panel().querySelector('.sc-ra-status').textContent,'Press again to remove every kept explanation (1).');
 f.press(clear);await settle(5);
 assert.deepEqual(f.sessionOf().data.ex,[]);assert.equal(clear.hidden,true);assert.equal(title(),'Explain');
 assert.deepEqual(ReaderAssist.unmarkedButtons(f.panel()),[]);
 f.stop();
});

test('the 인용 tab shows the cited works as cards: where the body cites each, its details from Crossref on a press, why it is cited on another, and a pin',async()=>{
 const f=fixture({structured:citingPaper()});await f.open();await goTab(f,'cites',40);
 const pane=paneOf(f,'cites'),cards=()=>[...pane.querySelectorAll('.sc-st-cite')],crossref=()=>f.requests.filter(r=>/api\.crossref\.org/.test(r.url));
 assert.equal(pane.querySelector('.sc-ra-h3').textContent,'Citation cards · 2');
 assert.deepEqual(cards().map(c=>c.getAttribute('data-ref')),['ref:1','ref:2']);
 assert.equal(cards()[0].querySelector('.sc-st-cite-raw').textContent,'Tesson, F. et al. Systematic view of antiviral systems. Nat. Commun. 13, 2561 (2022).');
 assert.equal(crossref().length,0,'nothing is fetched by opening the tab');assert.equal(aiBodies(f).length,0);
 // Where the body cites it: each press goes to the next of those pages.
 const where=f.byText('Cited on p. 3, 5',cards()[0]);assert.equal(where.getAttribute('data-safe'),'view');
 f.press(where);await settle(10);assert.equal(f.navs.at(-1).pageIndex,2);
 f.press(where);await settle(10);assert.equal(f.navs.at(-1).pageIndex,4);
 assert.ok(f.byText('Cited on p. 5',cards()[1]));
 // Details: the reference's own text goes to Crossref, and only the candidate that is this work is taken.
 const fetch=f.byText('Fetch details',cards()[0]);assert.equal(fetch.getAttribute('data-opens'),'network');
 f.aiReplies.push(()=>({status:200,response:{message:{items:[
  {title:['An unrelated study of soil phages and their hosts'],issued:{'date-parts':[[2022]]}},
  {title:['Systematic view of antiviral systems'],author:[{given:'F.',family:'Tesson'},{given:'A.',family:'Bernheim'}],issued:{'date-parts':[[2022,5]]},'container-title':['Nat. Commun.'],'is-referenced-by-count':412,DOI:'10.1038/s41467-022-30269-9',abstract:'<jats:p>Bacteria carry many defence systems.</jats:p>'}]}}}));
 f.press(fetch);await settle(40);
 assert.equal(crossref().length,1);assert.equal(crossref()[0].method,'GET');assert.equal(crossref()[0].body,null);
 assert.equal(crossref()[0].url,'https://api.crossref.org/works?rows=3&query.bibliographic='+encodeURIComponent('Tesson, F. et al. Systematic view of antiviral systems. Nat. Commun. 13, 2561 (2022).'));
 assert.equal(cards()[0].querySelector('.sc-st-cite-title').textContent,'Systematic view of antiviral systems');
 assert.equal(cards()[0].querySelector('.sc-st-cite-meta').textContent,'F. Tesson, A. Bernheim · 2022 · Nat. Commun. · Cited by 412');
 assert.equal(cards()[0].querySelector('.sc-st-abstract').textContent,'Bacteria carry many defence systems.');
 assert.equal(f.sessionOf().data.cite['ref:1'].work.doi,'10.1038/s41467-022-30269-9');
 assert.equal(f.byText('Fetch details',cards()[0]),undefined,'once is enough');
 assert.equal(f.byText('DOI',cards()[0]).getAttribute('data-opens'),'network','it opens the browser, and says so');
 // A reference that prints its DOI is asked for by it.
 f.aiReplies.push(()=>({status:200,response:{message:{title:['PADLOC: a web server for the identification of antiviral defence systems'],author:[{given:'L. J.',family:'Payne'}],issued:{'date-parts':[[2021]]},'container-title':['Nucleic Acids Res.'],DOI:'10.1093/nar/gkab883'}}}));
 f.press(f.byText('Fetch details',cards()[1]));await settle(40);
 assert.equal(crossref().at(-1).url,'https://api.crossref.org/works/10.1093%2Fnar%2Fgkab883');
 assert.match(cards()[1].querySelector('.sc-st-cite-title').textContent,/^PADLOC: a web server/);
 // Why it is cited: the citing sentences with their pages, and what is known of the work.
 const why=f.byText('Why cited',cards()[0]);assert.equal(why.getAttribute('data-opens'),'ai');
 f.aiReplies.push('It is cited for the survey of defence systems (Introduction, p. 3).');
 f.press(why);await settle(60);
 assert.equal(aiBodies(f).length,1);
 const body=aiBodies(f)[0];
 assert.match(body.messages[0].content,/why ONE paper cites ONE of its references/);
 assert.equal(body.messages[1].content,'PAPER: Thermostable polymerase evolution\nREFERENCE: Tesson, F. et al. Systematic view of antiviral systems. Nat. Commun. 13, 2561 (2022).\nREFERENCE TITLE: Systematic view of antiviral systems (2022)\nREFERENCE ABSTRACT: Bacteria carry many defence systems.\n\n'
  +'CITING SENTENCES:\n[p. 3, Introduction] Antiviral systems [1] are widespread in bacteria and archaea.\n[p. 5, Results] Activity depends on MtsA as predicted by earlier tools [1, 2].');
 assert.match(cards()[0].querySelector('.sc-st-why .sc-ra-md').textContent,/survey of defence systems/);
 assert.equal(f.sessionOf().data.cite['ref:1'].why.model,'m1');assert.ok(f.byText('Ask again why it is cited',cards()[0]));
 f.press(f.byText('Copy',cards()[0]));await settle(5);
 assert.equal(f.copied.at(-1),'F. Tesson, A. Bernheim (2022) Systematic view of antiviral systems. Nat. Commun. https://doi.org/10.1038/s41467-022-30269-9');
 // Words find a card by what Crossref said of it too.
 typeIn(f,pane.querySelector('.sc-st-search'),'bernheim');await wait(220);await settle(5);
 assert.deepEqual(cards().map(c=>c.getAttribute('data-ref')),['ref:1']);assert.equal(pane.querySelector('.sc-ra-h3').textContent,'Citation cards · 1/2');
 typeIn(f,pane.querySelector('.sc-st-search'),'');await wait(220);await settle(5);
 // A pin keeps a work at the top, and by itself under 고정됨.
 f.press(f.byText('Pinned',pane));await settle(5);
 assert.equal(pane.querySelector('.sc-st-empty').textContent,"Nothing pinned. Press a card's pin to collect it here.");
 f.press(f.byText('All',pane));await settle(5);
 const pin=f.byText('Pin',cards()[1]);assert.equal(pin.getAttribute('data-writes'),'cache');assert.equal(pin.getAttribute('aria-pressed'),'false');
 f.press(pin);await settle(5);
 assert.deepEqual(f.sessionOf().data.pins,['ref:2']);
 assert.deepEqual(cards().map(c=>[c.getAttribute('data-ref'),c.getAttribute('data-pinned')]),[['ref:2','true'],['ref:1','false']]);
 assert.equal(f.byText('Unpin',cards()[0]).getAttribute('aria-pressed'),'true');
 f.press(f.byText('Pinned',pane));await settle(5);
 assert.deepEqual(cards().map(c=>c.getAttribute('data-ref')),['ref:2']);
 assert.deepEqual(ReaderAssist.unmarkedButtons(f.panel()),[]);
 f.stop();
});

test('a reference Crossref does not know, or answers with another paper for, stays as the paper printed it',async()=>{
 const f=fixture({structured:citingPaper()});await f.open();await goTab(f,'cites',40);
 const pane=paneOf(f,'cites'),card=()=>pane.querySelector('.sc-st-cite[data-ref="ref:1"]');
 f.aiReplies.push(()=>({status:200,response:{message:{items:[{title:['A different study of phage defence in soil bacteria'],issued:{'date-parts':[[2022]]}}]}}}));
 f.press(f.byText('Fetch details',card()));await settle(40);
 assert.equal(card().querySelector('.sc-st-cite-title'),null);assert.ok(card().querySelector('.sc-st-cite-raw'));
 assert.equal(card().querySelector('.sc-ra-note').textContent,'Crossref has no match for this reference.');
 assert.ok(!f.sessionOf().data.cite['ref:1'],'nothing is kept');
 assert.ok(f.byText('Fetch details',card()),'and it can be asked again');
 // A sentence that cites nothing gives the AI nothing to explain: said, not sent.
 const g=fixture();await g.open();await goTab(g,'cites',40);
 g.press(g.byText('Why cited',paneOf(g,'cites')));await settle(40);
 assert.equal(paneOf(g,'cites').querySelector('.sc-st-cite .sc-ra-error').textContent,'No sentence citing this work was found in the body.');
 assert.equal(aiBodies(g).length,0);
 f.stop();g.stop();
});

test('the 노트 tab keeps what is typed with the paper, and writes it to one Zotero note until that note is edited there',async()=>{
 const f=fixture({holdTimers:true});
 withAnnotations(f,[mark('A','highlight','Variant M7 retained 80 percent activity','check this','#ffd400',3,100,'2026-01-02 09:00:00')]);
 await f.open();await goTab(f,'note');
 const pane=paneOf(f,'note'),box=pane.querySelector('.sc-st-note'),line=()=>pane.querySelector('[role="status"]').textContent;
 const type=text=>{box.textContent=text;box.dispatchEvent(new f.win.Event('input',{bubbles:true}));};
 assert.equal(box.getAttribute('contenteditable'),'true');assert.equal(box.getAttribute('role'),'textbox');assert.equal(box.getAttribute('data-placeholder'),'Write here');assert.equal(box.getAttribute('aria-label'),'Reading notes');
 assert.equal(line(),'');
 type('M7 is the one to follow up.');
 assert.ok(!(f.sessionOf().data.note&&f.sessionOf().data.note.text),'not on every key');
 await f.fire();
 assert.equal(f.sessionOf().data.note.text,'M7 is the one to follow up.');assert.equal(line(),'27 characters · Saved automatically');
 // To Zotero: a child note of the paper.
 const save=f.byText('Save as a Zotero note',pane);assert.equal(save.getAttribute('data-writes'),'note');
 f.press(save);await settle(20);
 assert.equal(f.notes.length,1);assert.equal(f.notes[0].id,10);assert.match(f.notes[0].html,/M7 is the one to follow up\./);assert.match(f.notes[0].html,/Reading notes/);
 assert.equal(f.sessionOf().data.note.noteID,'1');assert.equal(save.textContent.trim(),'Update the Zotero note');assert.match(line(),/Saved as a Zotero note: /);
 // Saved again: the same note is rewritten while it still holds exactly what was written last time.
 let current=f.notes[0].html;const writes=[],get=f.Z.Items.get;
 f.Z.Items.get=id=>id===1?{id:1,deleted:false,isNote:()=>true,getNote:()=>current,setNote(html){current=html;writes.push(html);},async saveTx(){},isEditable:()=>true}:get(id);
 type('M7 is the one to follow up. Ask about the wild type.');
 f.press(save);await settle(20);
 assert.equal(f.notes.length,1,'no second note');assert.equal(writes.length,1);assert.match(writes[0],/Ask about the wild type\./);
 assert.equal(f.sessionOf().data.note.text,'M7 is the one to follow up. Ask about the wild type.','a save takes what is in the box now');
 // Edited in Zotero since: that note is the reader's, and a new one is made.
 current+='<p>edited in Zotero</p>';
 type('A third thought.');
 f.press(save);await settle(20);
 assert.equal(f.notes.length,2);assert.equal(writes.length,1,'the edited note is left alone');assert.match(f.notes[1].html,/A third thought\./);
 // The PDF's highlights, appended.
 const add=f.byText('Append highlights',pane);assert.equal(add.getAttribute('data-writes'),'cache');
 f.press(add);await settle(10);
 assert.equal(box.textContent,'A third thought.\n\n- “Variant M7 retained 80 percent activity” (Highlight, p. 4) — check this\n');
 // (linkedom's innerText folds line breaks, which a browser keeps: compared without them.)
 const flat=text=>String(text).replace(/\s+/g,' ').trim();
 assert.equal(flat(f.sessionOf().data.note.text),flat(box.textContent));
 f.press(f.byText('Copy what is written',pane));await settle(5);assert.equal(flat(f.copied.at(-1)),flat(box.textContent));
 assert.deepEqual(ReaderAssist.unmarkedButtons(f.panel()),[]);
 f.stop();
});

test('the 퀴즈 tab asks once for questions, takes one answer a question, explains it, and keeps the answers with the paper',async()=>{
 const state={};
 const f=fixture({runtimeState:state});await f.open();await goTab(f,'quiz');
 const pane=paneOf(f,'quiz'),note=pane.querySelector('.sc-st-quizcard [role="status"]');
 const make=f.byText('Make a quiz',pane);assert.equal(make.getAttribute('data-opens'),'ai');assert.match(note.textContent,/^Nothing is sent until you press\./);
 f.press(f.byText('3',pane));await settle(5);f.press(f.byText('Hard',pane));await settle(5);
 assert.deepEqual([state.readerAssist.study.quizCount,state.readerAssist.study.quizLevel],[3,'hard']);
 // An answer that is not a quiz is said to be one, and nothing is kept.
 f.aiReplies.push('Sorry, I cannot write questions for this.');
 f.press(make);await settle(80);
 assert.equal(note.textContent,"The questions could not be read from the AI's answer. Try making it again.");assert.equal(note.getAttribute('data-error'),'true');assert.ok(!f.sessionOf().data.quiz);
 const Q=[{q:'What was evolved?',choices:['A polymerase','A ligase','A kinase','A protease'],answer:0,hint:'It copies DNA.',why:'The abstract says so (Abstract, p. 1).'},
  {q:'At what temperature was it challenged?',choices:['72 C','95 C','37 C','4 C'],answer:1,why:'Thirty minutes at 95 C.'},
  {q:'How were libraries screened?',choices:['By phage display','By yeast display','By self-replication','By cell sorting'],answer:2,why:'Compartmentalised self-replication.'}];
 f.aiReplies.push('```json\n'+JSON.stringify(Q)+'\n```');
 // The order of the choices is mixed by chance; here chance leaves it as written.
 const random=Math.random;Math.random=()=>0.999;
 try{f.press(make);await settle(80);}finally{Math.random=random;}
 const body=aiBodies(f).at(-1);
 assert.match(body.messages[0].content,/Write 3 multiple-choice questions/);assert.match(body.messages[0].content,/plausible misreadings/);assert.match(body.messages[1].content,/Thermostable polymerase evolution/);
 const quiz=()=>f.sessionOf().data.quiz;
 assert.equal(quiz().questions.length,3);assert.equal(quiz().level,'hard');assert.deepEqual(quiz().picked,[]);assert.equal(quiz().model,'m1');
 assert.equal(make.textContent.trim(),'Make a new quiz');assert.match(note.textContent,/^3 questions · Hard · m1/);assert.equal(note.getAttribute('data-error'),'false');
 // One question at a time.
 const cards=()=>[...pane.querySelectorAll('.sc-st-question')],choices=()=>[...pane.querySelectorAll('.sc-st-question .sc-st-choice')];
 assert.equal(cards().length,1);assert.equal(cards()[0].querySelector('.sc-st-kind').textContent,'Question 1 / 3');assert.equal(cards()[0].querySelector('.sc-st-q').textContent,'What was evolved?');
 assert.deepEqual(choices().map(b=>[b.querySelector('.sc-st-choice-mark').textContent,b.querySelector('.sc-st-choice-text').textContent]),[['A','A polymerase'],['B','A ligase'],['C','A kinase'],['D','A protease']]);
 assert.ok(choices().every(b=>b.getAttribute('data-writes')==='cache'),'an answer is kept, and the button says so');
 assert.equal(pane.querySelector('.sc-st-hint'),null);assert.equal(pane.querySelector('.sc-st-why'),null,'no explanation before an answer');
 f.press(f.byText('Show hint',pane));await settle(5);
 assert.equal(pane.querySelector('.sc-st-hint').textContent,'Hint: It copies DNA.');
 f.press(choices()[1]);await settle(5);
 assert.deepEqual(quiz().picked,[1]);assert.equal(pane.querySelector('.sc-st-verdict').textContent,'Wrong');
 assert.deepEqual(choices().map(b=>[b.getAttribute('data-state'),b.querySelector('.sc-st-choice-mark').textContent,b.disabled]),[['right','✓',true],['wrong','✗',true],['rest','C',true],['rest','D',true]]);
 assert.equal(choices()[0].getAttribute('aria-label'),'A polymerase (correct answer)');assert.equal(choices()[1].getAttribute('aria-label'),'A ligase (your answer, wrong)');
 assert.match(pane.querySelector('.sc-st-why').textContent,/The abstract says so/);
 f.press(f.byText('Next question',pane));await settle(5);
 assert.equal(cards()[0].querySelector('.sc-st-kind').textContent,'Question 2 / 3');
 f.press(choices()[1]);await settle(5);assert.equal(pane.querySelector('.sc-st-verdict').textContent,'Correct');
 f.press(f.byText('Next question',pane));await settle(5);
 f.press(choices()[2]);await settle(5);
 assert.equal(f.byText('Next question',pane),undefined);
 f.press(f.byText('Show result',pane));await settle(5);
 assert.equal(pane.querySelector('.sc-st-score').textContent,'2 of 3 correct · 67%');
 assert.equal(cards().length,3,'every question, with what was chosen and why');
 f.press(f.byText('Copy result',pane));await settle(5);
 assert.match(f.copied.at(-1),/^1\. What was evolved\?\n   ✓ A polymerase\n   ✗ A ligase\n   · A kinase\n   · A protease\n   The abstract says so \(Abstract, p\. 1\)\.\n\n2\. /);
 assert.deepEqual(ReaderAssist.unmarkedButtons(f.panel()),[]);
 f.stop();await settle(20);
 // The next time the paper is opened the quiz is where it was left: here, finished, so its result.
 const files=f.fileIO;
 const g=fixture({runtimeState:state,io:files});await g.open();await goTab(g,'quiz');
 assert.deepEqual(g.sessionOf().data.quiz.picked,[1,1,2]);
 assert.equal(paneOf(g,'quiz').querySelector('.sc-st-score').textContent,'2 of 3 correct · 67%');
 g.press(g.byText('Retake',paneOf(g,'quiz')));await settle(5);
 assert.deepEqual(g.sessionOf().data.quiz.picked,[]);assert.equal(paneOf(g,'quiz').querySelectorAll('.sc-st-question').length,1);
 assert.equal(paneOf(g,'quiz').querySelector('.sc-st-question .sc-st-kind').textContent,'Question 1 / 3');
 g.stop();
});

test('the AI tab is four rows opened on their names: 키워드 사전, 3줄 요약 and 요약 are made when first opened, one request each and only then, 대화 is open, a folded row is its name alone, and which are open is kept for every paper',async()=>{
 const state={};
 const f=fixture({runtimeState:state});await f.open();
 const pane=paneOf(f,'ask'),ROWS=['keys','tldr','summary','chat'],sec=id=>pane.querySelector(`:scope > [data-section="${id}"]`),fold=id=>sec(id).querySelector('.sc-ra-fold-btn');
 assert.deepEqual([...pane.querySelectorAll(':scope > [data-section]')].map(n=>n.getAttribute('data-section')),ROWS);
 assert.deepEqual(ROWS.map(id=>fold(id).textContent),['Keyword glossary','3-line summary','Summary','Chat']);
 assert.deepEqual(ROWS.map(id=>sec(id).getAttribute('data-folded')),['true','true','true','false'],'closed until opened; the conversation open');
 assert.deepEqual(ROWS.map(id=>fold(id).getAttribute('aria-expanded')),['false','false','false','true']);
 assert.deepEqual(ROWS.map(id=>fold(id).getAttribute('data-opens')||'view:'+fold(id).getAttribute('data-safe')),['ai','ai','ai','view:view'],'opening a row may make it, so it says it calls the AI');
 assert.equal(fold('tldr').title,'Expand this section');assert.equal(fold('chat').title,'Collapse this section');
 assert.equal(pane.querySelector('.sc-ra-jump'),null,'no bar of chips over the rows');assert.equal(pane.querySelector('.sc-st-all'),null,'and no button that makes all three');
 assert.equal(pane.querySelector('.sc-ra-tools'),null,'the reading tools\' switches are in the panel\'s ⋯');
 assert.equal(sec('tldr').querySelector('.sc-ra-note').textContent,'The paper in three lines: what it asked, what it did, what it found.');
 assert.deepEqual(ReaderAssist.unmarkedButtons(pane),[]);
 assert.equal(aiBodies(f).length,0,'nothing sent by looking');
 // Opened: made, once.
 f.aiReplies.push('1. What limits PCR speed?\n2. A polymerase was evolved by self-replication.\n3. Variant M7 keeps 80% activity at 95 C.');
 f.press(fold('tldr'));await settle(80);
 assert.equal(sec('tldr').getAttribute('data-folded'),'false');assert.equal(fold('tldr').getAttribute('aria-expanded'),'true');assert.equal(fold('tldr').title,'Collapse this section');
 assert.equal(aiBodies(f).length,1);
 assert.match(aiBodies(f)[0].messages[0].content,/exactly three lines/);assert.match(aiBodies(f)[0].messages[1].content,/Thermostable polymerase evolution/);
 const tldr=sec('tldr');
 assert.deepEqual([...tldr.querySelectorAll('.sc-st-lines li')].map(li=>li.textContent.trim()),['What limits PCR speed?','A polymerase was evolved by self-replication.','Variant M7 keeps 80% activity at 95 C.']);
 assert.equal(f.sessionOf().data.brief.tldr.English.model,'m1');assert.match(tldr.querySelector('.sc-ra-note').textContent,/^m1 · /);
 assert.equal(f.byText('Make 3-line summary',pane).hidden,true,'made: the button to make it is gone');
 f.press(f.byText('Copy the 3-line summary',pane));await settle(5);assert.match(f.copied.at(-1),/^1\. What limits PCR speed\?\n2\. /);
 f.press(f.byText('Save the 3-line summary as a child note',pane));await settle(10);assert.match(f.notes.at(-1).html,/3-line summary/);assert.match(f.notes.at(-1).html,/What limits PCR speed/);
 // Folded, a row is its name line alone: what is under it and its icons are out of the reader's Tab, its name in it.
 f.press(fold('tldr'));await settle();
 assert.equal(f.byText('Copy the 3-line summary',pane).hasAttribute('tabindex'),false);assert.equal(fold('tldr').getAttribute('tabindex'),'-1');
 // Opened again: nothing more is sent.
 f.press(fold('tldr'));await settle(30);
 assert.equal(aiBodies(f).length,1);assert.equal(f.byText('Copy the 3-line summary',pane).getAttribute('tabindex'),'-1');
 f.aiReplies.push('**CSR** — compartmentalised self-replication, the screen used here.\n**PCR** — polymerase chain reaction.');
 f.press(fold('keys'));await settle(80);
 assert.equal(aiBodies(f).length,2);assert.match(aiBodies(f)[1].messages[0].content,/\*\*term\*\* — one sentence/);
 assert.deepEqual([...sec('keys').querySelectorAll('.sc-st-terms dt')].map(n=>n.textContent),['CSR','PCR']);
 assert.equal(sec('keys').querySelector('.sc-st-terms dd').textContent,'compartmentalised self-replication, the screen used here.');
 f.aiReplies.push('The long summary (Results, p. 4).');
 f.press(fold('summary'));await settle(80);
 assert.equal(aiBodies(f).length,3);assert.equal(Object.keys(f.sessionOf().data.summary).length,1,'the summary, made on opening');
 // Made again on request, and only then.
 f.aiReplies.push('1. A.\n2. B.\n3. C.');
 f.press(f.byText('Regenerate the 3-line summary',pane));await settle(80);
 assert.equal(aiBodies(f).length,4);assert.deepEqual([...tldr.querySelectorAll('.sc-st-lines li')].map(li=>li.textContent.trim()),['A.','B.','C.']);
 // The conversation folds like the others and asks nothing.
 f.press(fold('chat'));await settle();
 assert.equal(sec('chat').getAttribute('data-folded'),'true');assert.equal(aiBodies(f).length,4);
 assert.deepEqual(state.readerAssist.askOpen,{tldr:true,keys:true,summary:true,chat:false});
 assert.deepEqual(ReaderAssist.unmarkedButtons(f.panel()),[]);
 f.stop();
 // The next paper opens with the rows as they were left; open from the start is not a press, so it is not made by itself.
 const g=fixture({runtimeState:{readerAssist:{askOpen:{keys:true,chat:false}}}});await g.open();
 const gp=paneOf(g,'ask'),gsec=id=>gp.querySelector(`:scope > [data-section="${id}"]`);
 assert.deepEqual(ROWS.map(id=>gsec(id).getAttribute('data-folded')),['false','true','true','true']);
 assert.equal(aiBodies(g).length,0,'nothing is sent');
 assert.equal(g.byText('Make keyword glossary',gp).hidden,false,'it offers to make it');
 g.stop();
});

/* ---- the reading tools, the figure under the pointer, the paper's structure ---------------------- */
test('the panel\'s ⋯ holds the reading tools\' switches and the language of the AI\'s answers, each a checked item that writes a setting; the switches are kept for every paper, and nothing is sent by looking',async()=>{
 const state={};
 const f=fixture({runtimeState:state});await f.open();
 const more=f.panel().querySelector('.sc-ra-head-more > button'),list=f.panel().querySelector('.sc-ra-head-menu');
 assert.equal(more.getAttribute('aria-label'),'Panel settings');assert.equal(more.title,'Panel settings');assert.equal(more.getAttribute('data-safe'),'view');
 assert.equal(paneOf(f,'ask').querySelector('.sc-ra-tools'),null,'no tiles in the AI tab');
 assert.equal(list.hidden,true);
 f.press(more);await settle();
 assert.equal(list.hidden,false);assert.equal(more.getAttribute('aria-expanded'),'true');
 assert.deepEqual([...list.children].map(n=>n.classList.contains('sc-ra-menu-head')?'# '+n.textContent:n.textContent),['# Reading tools','Figure explanation','Show why a work is cited','# AI answer language','English','한국어','# Button order','Original order']);
 // 버튼 순서 → 처음 순서로 ends the list: an action, neither checked nor unchecked.
 const items=()=>[...list.querySelectorAll('.sc-ra-menu-item')].filter(b=>b.getAttribute('role')!=='menuitem'),named=text=>items().find(b=>b.textContent===text);
 assert.deepEqual([...list.querySelectorAll('.sc-ra-menu-item[role="menuitem"]')].map(b=>[b.textContent,b.disabled,b.getAttribute('data-writes')]),[['Original order',true,'cache']],'nothing to put back yet');
 assert.deepEqual(items().map(b=>b.getAttribute('role')),['menuitemcheckbox','menuitemcheckbox','menuitemradio','menuitemradio']);
 assert.deepEqual(items().map(b=>b.getAttribute('aria-checked')),['true','true','true','false'],'both switches on, and the answers in English');
 assert.ok(items().every(b=>b.getAttribute('data-writes')==='cache'),'each writes a setting, so a self-check leaves it alone');
 assert.deepEqual(ReaderAssist.unmarkedButtons(f.panel()),[]);
 f.press(named('Figure explanation'));await settle();
 assert.equal(list.hidden,true,'a choice closes the menu');assert.equal(state.readerAssist.figureHover,false);
 assert.match(f.panel().querySelector('.sc-ra-status').textContent,/Explain button is off/);
 f.press(more);await settle();assert.equal(named('Figure explanation').getAttribute('aria-checked'),'false');
 f.press(named('Show why a work is cited'));await settle();assert.equal(state.readerAssist.citeAuto,false);
 f.press(more);await settle();f.press(named('한국어'));await settle(10);
 assert.equal(f.allSettings.aiLanguage,'Korean');
 f.press(more);await settle();assert.deepEqual(items().map(b=>b.getAttribute('aria-checked')),['false','false','false','true']);
 f.press(more);await settle();assert.equal(list.hidden,true,'pressed again, it closes');
 // No structure from Zotero (an older Zotero, a PDF it could not read): 그림 설명 cannot be had, and says why.
 f.sessionOf().sdtState='none';
 f.press(more);await settle();
 assert.equal(named('Figure explanation').disabled,true);assert.equal(named('Figure explanation').getAttribute('aria-checked'),'false');
 assert.equal(named('Figure explanation').title,'This PDF\'s layout could not be read, so this is unavailable.');
 assert.deepEqual(f.requests.filter(r=>r.body),[],'nothing sent');
 f.stop();
 // The switches are the reader's, not the paper's: the next paper opens with them as they were left.
 const g=fixture({runtimeState:state});await g.open();
 g.press(g.panel().querySelector('.sc-ra-head-more > button'));await settle();
 const again=[...g.panel().querySelectorAll('.sc-ra-head-menu .sc-ra-menu-item')];
 assert.equal(again[0].getAttribute('aria-checked'),'false');assert.equal(again[1].getAttribute('aria-checked'),'false');
 g.press(again[0]);await settle();assert.equal(state.readerAssist.figureHover,true);
 g.stop();
});

/* Zotero 10's structured text for the fixture's paper (synthetic): a figure on page 3 with its caption and a sentence
   that refers to it, an equation on page 3, and the page's size. */
const sdtLine=(page,x1,y1,x2,y2)=>JSON.stringify([[0,page,x1,y1,x2,y2,4,4]]);
const sdtRun=(text,at=null)=>Object.assign({text},at?{anchor:{textMap:sdtLine(...at)}}:{});
const SDT_PAPER={schemaVersion:'1.2.0',catalog:{pages:Array.from({length:10},(_,i)=>({viewRect:[0,0,612,792],label:String(i+1)}))},content:[
 {type:'heading',anchor:{pageRects:[[2,40,740,560,760]]},content:[sdtRun('Results')]},
 {type:'paragraph',anchor:{pageRects:[[2,40,250,560,300]]},content:[sdtRun('Residual activity is plotted in Fig. 1 for every variant we kept.',[2,40,250,560,300])]},
 {type:'image',flowClass:'auxiliary',anchor:{pageRects:[[2,60,400,540,720]]},content:[sdtRun('Activity (%) 0 50 100')]},
 {type:'caption',flowClass:'auxiliary',backRefs:[[1,0]],anchor:{pageRects:[[2,40,360,560,390]]},content:[sdtRun('Fig. 1. Residual activity after a heat challenge.')]},
 {type:'math',flowClass:'auxiliary',anchor:{pageRects:[[2,200,320,500,350]]},content:[sdtRun('A = A0 exp(-kt) (1)')]}
]};
/* The figure hover's side of the panel, as the panel made it: the ctx it was given (its callbacks are the panel's). */
const withToolCtx=fn=>async()=>{
 const FHmod=globalThis.CustomStyleFigureHover||require('../src/figure-hover.js');
 const made=[],real=FHmod.create;
 FHmod.create=ctx=>{made.push(ctx);return real(ctx);};
 try{await fn(made);}finally{FHmod.create=real;}
};
const sdtFor=(f,structure=SDT_PAPER)=>{const calls=[];f.Z.SDT={async getReader(id,options){calls.push([id,options]);return structure?{materialize:async()=>structure}:null;}};return calls;};

test('이 그림 설명받기: the card opens by the figure with the figure already in it, outlined on the page, and the AI gets the picture with its caption and the sentence that points at it',withToolCtx(async made=>{
 const f=fixture();await f.sync();
 const log=fakeCanvases(f);pageThreeOnScreen(f);drawablePdf(f);
 f.core._primaryView._iframeWindow.PDFViewerApplication.pdfViewer={getPageView:()=>({viewport:{width:612,height:792,transform:[1,0,0,-1,0,792]}})};
 // What pdf.js has drawn of page 3: the quick picture comes from here.
 const page3=f.viewDoc.querySelector('.page[data-page-number="3"]'),wrap=f.viewDoc.createElement('div');wrap.setAttribute('class','canvasWrapper');page3.appendChild(wrap);
 const drawn=f.viewDoc.createElement('canvas');drawn.width=612;drawn.height=792;wrap.appendChild(drawn);
 const calls=sdtFor(f);
 const ctx=made.at(-1),session=f.sessionOf();
 assert.ok(ctx&&typeof ctx.onExplain==='function','the hover was made with the panel\'s callbacks');
 const data=await ctx.sdt(session);
 assert.deepEqual(calls,[[11,{isPriority:true}]],'Zotero\'s structure, read once for the attachment');
 assert.equal(await ctx.sdt(session),data,'and kept for the session');
 const fig=data.figures.find(x=>x.kind==='figure');assert.equal(fig.label,'Fig. 1');assert.equal(fig.page,2);
 f.aiReplies.push('A dose–response curve: activity falls with time at 95 °C (Results, p. 3).');
 ctx.onExplain(session,fig,'primary');
 const card=cardOf(f);
 // At once: the card, named for the figure, with what is on screen of it, before anything was asked.
 assert.equal(card.hidden,false);assert.equal(card.getAttribute('data-figure'),'figure');
 assert.equal(card.querySelector('.sc-ra-inline-title').textContent,'Figure explanation');
 assert.equal(card.querySelector('.sc-ra-inline-where').textContent,'Fig. 1 · p. 3');
 const quick=card.querySelector('.sc-ra-inline-shot canvas');assert.ok(quick,'the figure is in the card from the first moment');
 assert.ok(log.some(e=>e[0]==='draw'&&e[1]===612&&e[2]===792),'cut from the page pdf.js drew');
 assert.ok(page3.querySelector('.sc-fh-box'),'and outlined on the page while its card is open');
 await settle(60);
 // Then the figure drawn again at a readable size, sent with the paper's own words on it.
 const body=aiBodies(f)[0];assert.ok(body,'one request');
 assert.match(body.messages[0].content,/figure/i);
 const [image,text]=body.messages[1].content;
 assert.equal(image.type,'image_url');assert.match(image.image_url.url,/^data:image\/jpeg;base64,/);
 assert.match(text.text,/LABEL: Fig\. 1/);assert.match(text.text,/CAPTION: Fig\. 1\. Residual activity after a heat challenge\./);
 assert.match(text.text,/SENTENCES THAT REFER TO IT:\n\[p\. 3\] Residual activity is plotted in Fig\. 1/,'the sentence that refers to it, with its page');
 assert.match(text.text,/^PAPER: Thermostable polymerase evolution/,'and the paper it is from');
 assert.match(card.querySelector('.sc-ra-inline-answer .sc-ra-md').textContent,/dose–response curve/);
 assert.equal(card.querySelector('.sc-ra-inline-user'),null,'the standing question is not shown as typed');
 const kept=f.sessionOf().data.ex[0];
 assert.equal(kept.kind,'figure','kept on the 설명 tab');assert.equal(kept.label,'Fig. 1');assert.equal(kept.figureKind,'figure');assert.equal(kept.page,3);
 const row=paneOf(f,'explain').querySelector('.sc-st-ex');
 assert.equal(row.querySelector('.sc-st-kind').textContent,'Figure explanation');assert.equal(row.querySelector('.sc-st-quote-text').textContent,'Fig. 1','named by its label');
 // Esc puts the card away, and the outline with it.
 escape(f);await settle();
 assert.equal(card.hidden,true);assert.equal(page3.querySelector('.sc-fh-box'),null);
 f.stop();
}));

test('without Zotero\'s structure the figure tools stay quiet: no map is asked for twice, a self-check asks for none, and a book is not read',withToolCtx(async made=>{
 const f=fixture();await f.sync();
 const calls=sdtFor(f,null);const ctx=made.at(-1),session=f.sessionOf();
 assert.equal(await ctx.sdt(session),null);assert.equal(await ctx.sdt(session),null);
 assert.equal(calls.length,1,'a PDF Zotero could not read is not asked about again');
 assert.equal(session.sdtState,'none');
 f.stop();
 const g=fixture();await g.sync();
 const gcalls=sdtFor(g);const gctx=made.at(-1),probe=g.sessionOf();
 probe.probing=true;
 assert.equal(await gctx.sdt(probe),null);assert.equal(gcalls.length,0,'a self-check reads nothing');
 probe.probing=false;
 assert.ok(await gctx.sdt(probe),'and the paper is read once it lets go');assert.equal(gcalls.length,1);
 g.stop();
 // A book: Zotero's structure of 400 pages and more is not asked for (it is built in one piece in memory).
 const h=fixture();h.core._state.primaryViewStats.pagesCount=650;await h.sync();
 const hcalls=sdtFor(h);const hctx=made.at(-1);
 assert.equal(await hctx.sdt(h.sessionOf()),null);assert.equal(hcalls.length,0);
 h.stop();
}));

/* The layout module as the panel sees it: the module itself is tested in layout-translate.test.mjs; here only what the
   panel asks of it. */
function stubLayout(){
 const LTmod=globalThis.CustomStyleLayoutTranslate||require('../src/layout-translate.js');
 const real=LTmod.create,calls=[];let last=null;
 LTmod.create=ctx=>{const inst=real(ctx),modes=new Map();last=ctx;
  return Object.assign({},inst,{mode:s=>modes.get(s)||'off',setMode:async(s,m)=>{calls.push(m);modes.set(s,m);ctx.onStatus(s,{mode:m});return {mode:m};},refresh(){},detach(s){modes.delete(s);}});};
 return {calls,ctx:()=>last,restore:()=>{LTmod.create=real;}};
}

test('the reader\'s 번역 opens the translation column and closes it; the column\'s head goes to the translation laid out like the original in one press (번역 열 · 원문 배치), the same 번역 puts it away and opens it again next time, and its control comes back to the column',async()=>{
 const stub=stubLayout();
 try{
  const f=fixture();await f.sync();sdtFor(f);
  const button=[...f.container.querySelectorAll('button')][4],col=()=>f.doc.querySelector('.sc-tc');
  assert.equal(button.getAttribute('aria-label'),'Translation');assert.equal(button.getAttribute('aria-pressed'),'false');
  f.press(button);await settle(30);
  assert.deepEqual(stub.calls,['column'],'the column: the page on screen, translated beside it');
  assert.equal(col().hidden,false);assert.equal(f.sessionOf().open,true,'with the panel');
  assert.equal(button.getAttribute('aria-pressed'),'true');assert.equal(button.title,'Close translation','it says what a press does now');
  assert.equal(f.panel().querySelector('.sc-ra-rail-foot').querySelectorAll('button').length,1,'the rail keeps no second 번역, 그림 or ▷');
  const views=[...col().querySelectorAll('.sc-tc-views .sc-ra-seg-btn')];
  assert.deepEqual(views.map(b=>[b.textContent,b.getAttribute('aria-pressed')]),[['Column','true'],['Original layout','false']],'the head says which translation this is');
  f.press(button);await settle(30);
  assert.deepEqual(stub.calls,['column','off'],'pressed again, the column goes');
  assert.equal(col().hidden,true);assert.equal(button.getAttribute('aria-pressed'),'false');
  // 원문 배치 in the head: one press to the translation laid out like the original, in Zotero's split.
  f.press(button);await settle(30);
  const layout=col().querySelector('.sc-tc-views .sc-ra-seg-btn:last-child');
  assert.equal(layout.getAttribute('data-opens'),'ai');
  assert.equal([...col().querySelectorAll('.sc-tc-menu .sc-ra-menu-item')].some(b=>/original layout/i.test(b.textContent)),false,'no longer down the ⋯ menu');
  f.press(layout);await settle(30);
  assert.deepEqual(stub.calls,['column','off','column','side'],'side by side: the translation laid out like the original');
  assert.equal(col().hidden,true,'the column gives way');assert.equal(f.sessionOf().tcOpen,false);
  assert.equal(button.getAttribute('aria-pressed'),'true','the button shows the translation is on');
  f.press(button);await settle(30);
  assert.deepEqual(stub.calls.slice(4),['off'],'and puts the original back');assert.equal(button.getAttribute('aria-pressed'),'false');
  assert.equal(button.title,'Translate: open the translation laid out like the original','it names what the next press opens');
  f.press(button);await settle(30);
  assert.deepEqual(stub.calls.slice(5),['side'],'the next press opens the view chosen last');
  // The control on the translated page goes back to the column, which the next 번역 opens from then on.
  await stub.ctx().openColumn(f.sessionOf());await settle(30);
  assert.deepEqual(stub.calls.slice(6),['column']);assert.equal(col().hidden,false);assert.equal(f.sessionOf().tcOpen,true);
  f.press(button);await settle(30);f.press(button);await settle(30);
  assert.deepEqual(stub.calls.slice(7),['off','column']);
  f.stop();
 }finally{stub.restore();}
});

/* The citation card through the panel: our link over an in-text citation, clicked as the reader would. */
const clickCitation=async(f,ids,label,pageNumber=3)=>{
 const page=f.viewDoc.querySelector(`.page[data-page-number="${pageNumber}"]`);
 const link=f.viewDoc.createElement('span');link.setAttribute('data-sc-ra-ref',ids);link.setAttribute('data-sc-ra-ref-label',label);
 await f.sessionOf().figuresPromise;
 const diag=f.service.diagnose(f.reader,{fresh:false});await diag.drawLinks();
 page.appendChild(link);
 link.dispatchEvent(new f.viewDoc.defaultView.Event('click',{bubbles:true}));await settle(80);
 return diag;
};
const citeReplies=(f,answer)=>()=>{
 const last=f.requests.at(-1);
 if(/api\.crossref\.org/.test(last.url))return {status:200,response:{message:{items:[{title:['Systematic view of antiviral systems'],author:[{given:'F.',family:'Tesson'},{given:'A.',family:'Bernheim'}],issued:{'date-parts':[[2022,5]]},'container-title':['Nat. Commun.'],DOI:'10.1038/s41467-022-30269-9'}]}}};
 const body={choices:[{message:{content:answer}}]};
 return {status:200,response:body,responseText:JSON.stringify(body),getResponseHeader:()=>'application/json'};
};

test('a citation clicked in the paper opens the card on the work it cites, and why the paper cites it comes in by itself from the sentences that cite it; the 인용 tab shows the same answer',async()=>{
 const f=fixture({structured:citingPaper()});await f.open();
 const reply=citeReplies(f,'It is cited for the survey of defence systems (Introduction, p. 3).');f.aiReplies.push(reply,reply,reply);
 const diag=await clickCitation(f,'ref:1','[1]');
 const card=f.doc.querySelector('.sc-cite-card'),crossref=()=>f.requests.filter(r=>/api\.crossref\.org/.test(r.url));
 assert.equal(card.hidden,false,'the card opens at the citation');
 assert.equal(crossref().length,1,'the work is fetched once');
 assert.equal(card.querySelector('.sc-cc-title').textContent,'Systematic view of antiviral systems');
 assert.equal(aiBodies(f).length,1,'and the reason is asked for once, without a press');
 const input=aiBodies(f)[0].messages[1].content;
 assert.match(input,/REFERENCE: Tesson, F\. et al\. Systematic view of antiviral systems/);
 assert.match(input,/\[p\. 3, Introduction\] Antiviral systems \[1\] are widespread in bacteria and archaea\./,'the sentence that cites it, with its page');
 assert.match(card.querySelector('.sc-cc-why').textContent,/survey of defence systems/,'the reason is in the card');
 assert.match(f.sessionOf().data.cite['ref:1'].why.text,/survey of defence systems/,'kept with the paper');
 assert.deepEqual(ReaderAssist.unmarkedButtons(card),[]);
 // The 인용 tab reads the same store: the answer is there and nothing more is sent.
 await goTab(f,'cites',40);
 const tabCard=paneOf(f,'cites').querySelector('.sc-st-cite[data-ref="ref:1"]');
 assert.match(tabCard.querySelector('.sc-st-why').textContent,/survey of defence systems/);
 assert.equal(aiBodies(f).length,1);assert.equal(crossref().length,1);
 escape(f);await settle();assert.equal(card.hidden,true,'Esc puts the card away');
 diag.release();f.stop();
 assert.equal(f.doc.querySelectorAll('.sc-cite-card').length,0,'and stopping takes it out of the reader');
});

test('the citation card with the automatic reason turned off shows the work and asks the AI only when 인용 이유 묻기 is pressed',async()=>{
 const f=fixture({structured:citingPaper(),runtimeState:{readerAssist:{citeAuto:false}}});await f.open();
 const reply=citeReplies(f,'It is cited for the survey of defence systems (Introduction, p. 3).');f.aiReplies.push(reply,reply,reply);
 const diag=await clickCitation(f,'ref:1','[1]');
 const card=f.doc.querySelector('.sc-cite-card');
 assert.equal(card.hidden,false);assert.equal(aiBodies(f).length,0,'nothing asked by opening');
 const ask=f.byText('Ask why it is cited',card);assert.equal(ask.getAttribute('data-opens'),'ai');
 f.press(ask);await settle(80);
 assert.equal(aiBodies(f).length,1);assert.match(card.querySelector('.sc-cc-why').textContent,/survey of defence systems/);
 diag.release();f.stop();
});

/* Zotero 10's structured text for the citing paper (synthetic): a sentence on page 3 with the in-text citation [1], and
   the reference it links to on page 7. */
const CITING_SDT={schemaVersion:'1.2.0',catalog:{pages:Array.from({length:10},(_,i)=>({viewRect:[0,0,612,792],label:String(i+1)}))},content:[
 {type:'heading',anchor:{pageRects:[[2,40,740,560,760]]},content:[sdtRun('Introduction')]},
 {type:'paragraph',anchor:{pageRects:[[2,40,600,560,640]]},content:[sdtRun('Antiviral systems ',[2,40,620,150,630]),Object.assign(sdtRun('[1]',[2,150,620,165,630]),{refs:[[4,0]]}),sdtRun(' are widespread in bacteria and archaea.',[2,165,620,400,630])]},
 {type:'heading',anchor:{pageRects:[[6,40,740,560,760]]},content:[sdtRun('References')]},
 {type:'paragraph',anchor:{pageRects:[[6,40,730,560,735]]},content:[sdtRun(' ')]},
 {type:'list',reference:true,content:[{type:'listitem',reference:true,backRefs:[[1,1]],anchor:{pageRects:[[6,40,700,560,718]]},content:[sdtRun('1. Tesson, F. et al. Systematic view of antiviral systems. Nat. Commun. 13, 2561 (2022).')]}]}]};
const ZOTERO_CITE_CLICK={overlay:{position:{pageIndex:2,rects:[[150,620,165,630]]},references:[{position:{pageIndex:6,rects:[[40,700,560,718]]},text:'1. Tesson, F. et al. Systematic view of antiviral systems. Nat. Commun. 13, 2561 (2022).'}]},clientRect:null,anchor:{left:300,top:300,right:330,bottom:318}};

test('the citation card on Zotero\'s own citation links: the click Zotero would follow to the reference list opens the card instead, with the sentence the citation stands in; each view is hooked once',async()=>{
 const SCmod=globalThis.CustomStyleCiteCard||require('../src/cite-card.js');
 const real=SCmod.create,hooks=[],made=[];
 SCmod.create=ctx=>{made.push(ctx);const inst=real(ctx);return Object.assign({},inst,{hookZoteroCitations:(session,view,fn)=>{hooks.push({session,view,fn});return ()=>{hooks.find(h=>h.fn===fn).off=true;};}});};
 try{
  const f=fixture({structured:citingPaper()});await f.open();
  sdtFor(f,CITING_SDT);
  const session=f.sessionOf();await made.at(-1).sdt(session);
  assert.equal(hooks.length,1,'the one view of an unsplit reader is hooked');assert.equal(hooks[0].view,f.core._primaryView);
  await f.sync();assert.equal(hooks.length,1,'and not again on the next look');
  const reply=citeReplies(f,'It is cited as the survey of defence systems (Introduction, p. 3).');f.aiReplies.push(reply,reply,reply);
  hooks[0].fn({overlay:{position:{pageIndex:2,rects:[[150,620,165,630]]},references:[{position:{pageIndex:6,rects:[[40,700,560,718]]},text:'1. Tesson, F. et al. Systematic view of antiviral systems. Nat. Commun. 13, 2561 (2022).'}]},clientRect:null,anchor:{left:300,top:300,right:330,bottom:318}});
  await settle(80);
  const card=f.doc.querySelector('.sc-cite-card');
  assert.equal(card.hidden,false,'the card opens');
  assert.match(card.textContent,/\[1\]/,'named by the citation clicked');
  const input=aiBodies(f)[0].messages[1].content;
  assert.match(input,/REFERENCE: Tesson, F\. et al\./,'the entry Zotero linked is the panel\'s reference 1');
  assert.match(input,/\[p\. 3, Introduction\] Antiviral systems \[1\] are widespread in bacteria and archaea\./,'the sentence the reader clicked in');
  assert.match(card.querySelector('.sc-cc-why').textContent,/survey of defence systems/);
  // A split: the second view is hooked too, and closing the split lets its hook go.
  f.core._secondaryView={_iframeWindow:{document:f.viewDoc}};await f.sync();
  assert.equal(hooks.length,2);assert.equal(hooks[1].view,f.core._secondaryView);
  f.core._secondaryView=null;await f.sync();assert.equal(hooks[1].off,true);
  f.stop();
 }finally{SCmod.create=real;}
});

/* What the panel does around the reading tools when the paper, the window or the reader moves. */
const emptyViewDoc=()=>{const w=parseHTML('<html><body></body></html>').window,d=w.document;for(let i=1;i<=10;i++){const p=d.createElement('div');p.setAttribute('class','page');p.setAttribute('data-page-number',String(i));d.body.appendChild(p);}return {win:w,doc:d};};
/* A new view's page frame once its pdf.js has the file open: pdf.js tells its length (`pages`). After a reload,
   Zotero's own count is the old file's until the new view reports, so the same length from it says nothing. */
const openedViewWindow=(pages=10)=>({document:emptyViewDoc().doc,PDFViewerApplication:{pdfDocument:{numPages:pages,getPage:async()=>({view:[0,0,612,792],rotate:0,getViewport:()=>({width:612,height:792}),getTextContent:async()=>({items:[]})})}}});

test('a figure explained and saved as an annotation sorts where it stands on its page: Zotero\'s key counts down from the page\'s top',withToolCtx(async made=>{
 const f=fixture();await f.sync();
 fakeCanvases(f);pageThreeOnScreen(f);drawablePdf(f);
 f.core._primaryView._iframeWindow.PDFViewerApplication.pdfViewer={getPageView:()=>({viewport:{width:612,height:792,transform:[1,0,0,-1,0,792]}})};
 const page3=f.viewDoc.querySelector('.page[data-page-number="3"]'),wrap=f.viewDoc.createElement('div');wrap.setAttribute('class','canvasWrapper');page3.appendChild(wrap);
 const drawn=f.viewDoc.createElement('canvas');drawn.width=612;drawn.height=792;wrap.appendChild(drawn);
 sdtFor(f);
 const ctx=made.at(-1),session=f.sessionOf();
 const fig=(await ctx.sdt(session)).figures.find(x=>x.kind==='figure');
 // Its box reaches 720 pt up a 792 pt page (PDF y counts up from the bottom): it begins 72 pt below the page's top.
 assert.equal(Math.max(fig.rect[1],fig.rect[3]),720);
 f.aiReplies.push('A dose–response curve: activity falls with time at 95 °C (Results, p. 3).');
 ctx.onExplain(session,fig,'primary');await settle(60);
 const saved=[];f.Z.Annotations={saveFromJSON:async(a,json)=>{saved.push(json);}};f.Z.DataObjectUtilities={generateKey:()=>'FIGURE22'};
 f.press(f.byText(SAVE_ANNOTATION,cardOf(f)));await settle(20);
 assert.equal(saved.length,1);assert.equal(saved[0].type,'image');
 assert.equal(saved[0].sortIndex,'00002|000000|00072','72 pt from the top, as Zotero counts it (720 would sort it after everything on the page)');
 assert.equal(f.sessionOf().data.ex[0].top,72,'the 설명 tab keeps the same place');
 f.stop();
}));

test('a reload (pages turned or taken out in Zotero) reads the paper\'s structure again, also when it came in the middle of a read',withToolCtx(async made=>{
 const f=fixture();await f.sync();
 const calls=sdtFor(f);const ctx=made.at(-1),session=f.sessionOf();
 const first=await ctx.sdt(session);assert.ok(first);assert.equal(calls.length,1);
 await f.sync();assert.equal(ctx.sdtNow(session),first,'kept while the view shows the same document');
 // Zotero rebuilds the view in the same reader: another document in the view's frame.
 const reload=async()=>{f.core._primaryView._iframeWindow=openedViewWindow();await f.sync();};
 await reload();
 assert.equal(ctx.sdtNow(session),null,'the structure of the file before goes');
 const second=await ctx.sdt(session);
 assert.equal(calls.length,2,'and is read again for the file as it is now');assert.ok(second&&second!==first);
 // A reload while it is being read: whoever waits gets the answer for the file as it is after the reload.
 let release;const gate=new Promise(r=>{release=r;}),late=[];
 f.Z.SDT={async getReader(id){late.push(id);if(late.length===1)await gate;return {materialize:async()=>SDT_PAPER};}};
 await reload();
 const pending=ctx.sdt(session);await settle();
 assert.equal(late.length,1);
 await reload();release();
 const answer=await pending;
 assert.equal(late.length,2,'the read begun before the reload is not the answer');
 assert.ok(answer);assert.equal(ctx.sdtNow(session),answer);
 f.stop();
}));

test('the paper\'s structure waits for the page count: nothing is read before the reader knows it is not a book',withToolCtx(async made=>{
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 const f=fixture();f.core._state.primaryViewStats.pagesCount=0;await f.sync();
 const calls=sdtFor(f);const ctx=made.at(-1),session=f.sessionOf();
 const pending=ctx.sdt(session);await wait(320);
 assert.equal(calls.length,0,'not asked while the length is unknown');
 f.core._state.primaryViewStats.pagesCount=650;
 assert.equal(await pending,null,'a book, once it is known to be one, is not read');assert.equal(calls.length,0);
 assert.equal(session.sdtState,'none');
 f.stop();
 const g=fixture();g.core._state.primaryViewStats.pagesCount=0;await g.sync();
 const gcalls=sdtFor(g);const gctx=made.at(-1),gs=g.sessionOf();
 const gp=gctx.sdt(gs);await wait(320);assert.equal(gcalls.length,0);
 g.core._state.primaryViewStats.pagesCount=12;
 assert.ok(await gp,'a paper is read as soon as its length is known');assert.equal(gcalls.length,1);
 g.stop();
}));

test('a translation that cannot run says why where it is seen: the column in the column, the translation laid out like the original in the panel, opened for a failure a press asked for; one the module ran into by itself and a split the reader closed are only noted, each once',async()=>{
 const LTmod=globalThis.CustomStyleLayoutTranslate||require('../src/layout-translate.js');
 const real=LTmod.create,ctxs=[],asked=[];let outcome=null;
 // As the module: a failure says whether a press asked for the attempt.
 LTmod.create=ctx=>{ctxs.push(ctx);const inst=real(ctx),modes=new Map();
  return Object.assign({},inst,{mode:s=>modes.get(s)||'off',setMode:async(s,m,opts={})=>{asked.push(m+':'+!!(opts&&opts.byPress));const status=outcome?{mode:'off',byPress:!!(opts&&opts.byPress),...outcome}:{mode:m};modes.set(s,status.mode);ctx.onStatus(s,status);return status;},refresh(){},detach(s){modes.delete(s);}});};
 try{
  const f=fixture();await f.sync();sdtFor(f);
  const session=f.sessionOf(),button=[...f.container.querySelectorAll('button')][4],status=()=>f.panel().querySelector('.sc-ra-status').textContent;
  assert.equal(session.open,false,'the panel is shut');
  // The column's failure is said in the column, where the reader looks; the panel's line stays quiet.
  outcome={error:'The translator did not answer.'};
  f.press(button);await settle(30);
  assert.deepEqual(asked,['column:true'],'the toolbar\'s press is a press');
  const col=f.doc.querySelector('.sc-tc');
  assert.equal(col.hidden,false);assert.match(col.textContent,/The translator did not answer\./,'said in the column');
  assert.equal(status(),'','not on the panel\'s line as well');
  f.press(button);await settle(30);assert.equal(col.hidden,true);
  // 원문 배치 (the column head's switch) that cannot run: said on the panel's line, the button not shown on.
  outcome=null;f.press(button);await settle(30);assert.equal(col.hidden,false);
  outcome={error:'Zotero could not open the split view.'};
  f.press(col.querySelector('.sc-tc-views .sc-ra-seg-btn:last-child'));await settle(30);
  assert.deepEqual(asked.slice(-1),['side:true']);
  assert.equal(col.hidden,true,'the column gave way');assert.equal(session.open,true);
  assert.equal(status(),'Zotero could not open the split view.');
  assert.equal(button.getAttribute('aria-pressed'),'false','and the button does not look on');
  // A failure the module ran into by itself (after a reload, another target language): noted, the panel left shut.
  f.press(f.byText('Close panel'));await settle();assert.equal(session.open,false);
  ctxs.at(-1).onStatus(session,{mode:'off',error:'Translation failed.',byPress:false});await settle();
  assert.equal(session.open,false,'no press, so the panel does not open by itself');
  assert.equal(status(),'Translation failed.');assert.equal(f.panel().querySelector('.sc-ra-status').getAttribute('data-error'),'true');
  // A structure the module could not have, while the PDF is still opening: said as the panel knows it.
  ctxs.at(-1).onStatus(session,{mode:'side'});
  session.sdtData=null;session.sdtState=undefined;
  ctxs.at(-1).onStatus(session,{mode:'off',error:'The paragraph positions of this PDF could not be read, so it cannot be translated in its layout.',errorCode:'structure',byPress:true});await settle();
  assert.equal(session.open,true);assert.equal(status(),'This PDF is still opening. Try again in a moment.');
  // The reader closed the split: noted on the status line, the panel left as it is, and said once.
  f.press(f.byText('Close panel'));await settle();assert.equal(session.open,false);
  const notice='The split view was closed, so the layout translation stopped.';
  ctxs.at(-1).onStatus(session,{mode:'off',notice});await settle();
  assert.equal(session.open,false,'a notice does not open the panel');assert.equal(status(),notice);
  f.panel().querySelector('.sc-ra-status').textContent='';
  ctxs.at(-1).onStatus(session,{mode:'off',notice});await settle();
  assert.equal(status(),'','the same word is not said again');
  ctxs.at(-1).onStatus(session,{mode:'side'});ctxs.at(-1).onStatus(session,{mode:'off',notice});await settle();
  assert.equal(status(),notice,'after another run it is said again');
  // On, but stopped for good (no translator): noted on the status line once, the panel left shut (the control card on
  // the page says it too).
  const halted='No translator. Add a DeepL key in Settings → Translation & AI.';
  f.panel().querySelector('.sc-ra-status').textContent='';
  ctxs.at(-1).onStatus(session,{mode:'side',error:halted});await settle();
  assert.equal(session.open,false);assert.equal(status(),halted);assert.equal(f.panel().querySelector('.sc-ra-status').getAttribute('data-error'),'true');
  f.panel().querySelector('.sc-ra-status').textContent='';
  ctxs.at(-1).onStatus(session,{mode:'side',error:halted});await settle();
  assert.equal(status(),'','said once');
  f.stop();
  /* A PDF Zotero cannot read, through the module itself: the column opens at once and says it is getting ready while it
     waits for the structure, then why it cannot translate, in the panel's words; the next press is answered at once. */
  LTmod.create=real;
  const g=fixture();await g.sync();
  let release;const gate=new Promise(r=>{release=r;});
  g.Z.SDT={async getReader(){await gate;return null;}};
  const gb=[...g.container.querySelectorAll('button')][4];
  g.press(gb);await settle(30);
  const gc=g.doc.querySelector('.sc-tc'),wait=()=>gc.querySelector('.sc-tc-wait');
  assert.equal(gc.hidden,false);assert.equal(gb.getAttribute('aria-pressed'),'true');
  assert.equal(wait().textContent,'Getting ready…','the column says it is on its way');assert.equal(gc.getAttribute('aria-busy'),'true');
  release();await settle(30);
  assert.equal(wait().textContent,'This PDF\'s structure cannot be read, so it cannot be translated.');assert.equal(wait().getAttribute('data-error'),'true');
  assert.equal(gc.getAttribute('aria-busy'),'false');
  assert.equal(g.panel().querySelector('.sc-ra-status').textContent,'','said once, in the column');
  // Known by now: the next press is answered at once.
  g.press(gb);await settle(10);assert.equal(gc.hidden,true);
  g.press(gb);await settle(10);
  assert.equal(wait().textContent,'This PDF\'s structure cannot be read, so it cannot be translated.');
  g.stop();
 }finally{LTmod.create=real;}
});

test('Zotero\'s citation links: a view that cannot be hooked yet (its page frame still loading) is tried again on the next look, and a click is Zotero\'s until the reference list and figures are read',async()=>{
 const SCmod=globalThis.CustomStyleCiteCard||require('../src/cite-card.js');
 const real=SCmod.create,asks=[],opened=[];let hookable=false;
 SCmod.create=ctx=>{const inst=real(ctx);return Object.assign({},inst,{hookZoteroCitations:(session,view,fn,options)=>{asks.push({view,fn,options});return hookable?()=>{}:null;},open:(s,o)=>{opened.push(o);return true;}});};
 try{
  const f=fixture({structured:citingPaper()});await f.open();
  const session=f.sessionOf(),n=asks.length;
  assert.ok(n>=1,'asked on the first look');
  await f.sync();assert.equal(asks.length,n+1,'not hooked: asked again on the next look');
  hookable=true;await f.sync();const m=asks.length;
  await f.sync();await f.sync();assert.equal(asks.length,m,'hooked: not asked again');
  const options=asks.at(-1).options;assert.equal(typeof options.ready,'function','the panel says when it can take a click');
  const diag=f.service.diagnose(f.reader,{fresh:false});await diag.figures();const refs=session.refs;
  assert.ok(Array.isArray(refs)&&refs.length,'the list was read');assert.equal(options.ready(),true,'read to the end: the click is the panel\'s');
  session.refs=null;assert.equal(options.ready(),false,'no reference list yet: the click is Zotero\'s');
  session.refs=refs;session.figuresReady=false;assert.equal(options.ready(),false,'the list is in but the figures are still being read: still Zotero\'s');
  session.figuresReady=true;assert.equal(options.ready(),true);
  // A click taken from Zotero ends in the card, even if reading the figures fails meanwhile: the list in hand is used.
  const broken=Promise.reject(new Error('the figures could not be read'));broken.catch(()=>{});
  session.figuresPromise=broken;
  asks.at(-1).fn({overlay:{position:{pageIndex:2,rects:[[150,620,165,630]]},references:[{position:{pageIndex:6,rects:[[40,700,560,718]]},text:'1. Tesson, F. et al. Systematic view of antiviral systems. Nat. Commun. 13, 2561 (2022).'}]},clientRect:null,anchor:{left:300,top:300,right:330,bottom:318}});
  await settle(20);
  assert.equal(opened.length,1,'the card opens all the same');assert.ok(opened[0].refs.length>=1);
  // Pages taken out in Zotero: its reload puts a new view in, and the list read is the old file's. The next click is
  // Zotero's at once, before the once-a-second look has seen the new view.
  // The new file's list is read slowly.
  const read=f.fileIO.readUTF8;let release=null;
  f.fileIO.readUTF8=p=>/struct/.test(p)?new Promise(r=>{release=()=>{f.fileIO.readUTF8=read;r(read(p));};}):read(p);
  f.core._primaryView={_iframeWindow:{document:emptyViewDoc().doc}};
  assert.equal(options.ready(),false,'after a reload the click is Zotero\'s again');
  await f.sync();assert.equal(asks.at(-1).options.ready(),false,'and so on the new view\'s link too, while the new file\'s list is read');
  assert.equal(typeof release,'function','being read');release();await settle(40);
  assert.equal(asks.at(-1).options.ready(),true,'the panel\'s again once the new file\'s list is read');
  diag.release();f.stop();assert.equal(options.ready(),false,'nor once the reader has closed');
 }finally{SCmod.create=real;}
});

test('a press in the other pane of a split puts the citation card away, as a press in the first pane does',async()=>{
 const f=fixture({structured:citingPaper()});await f.open();
 const reply=citeReplies(f,'It is cited for the survey of defence systems (Introduction, p. 3).');f.aiReplies.push(reply,reply,reply);
 const diag=await clickCitation(f,'ref:1','[1]');
 const card=f.doc.querySelector('.sc-cite-card');
 const other=emptyViewDoc();
 f.core._secondaryView={_iframeWindow:{document:other.doc}};await f.sync();
 assert.equal(card.hidden,false,'open while nothing is pressed');
 other.doc.querySelector('.page').dispatchEvent(new other.win.Event('pointerdown',{bubbles:true}));await settle();
 assert.equal(card.hidden,true,'a press in the second pane puts it away');
 diag.release();f.stop();
});

test('a tab picked on the rail while the window keeps the panel folded is shown on the rail, kept, and is the tab the panel opens on; why nothing opened is said beside the rail',async()=>{
 const f=fixture();const html=f.doc.documentElement,split=f.doc.querySelector('#split-view');
 let width=1000;Object.defineProperty(html,'clientWidth',{get:()=>width,configurable:true});
 split.getBoundingClientRect=()=>({left:240,right:width,top:41,bottom:800,width:width-240,height:759});
 await f.open();
 const tab=id=>f.panel().querySelector(`[data-tab="${id}"]`),note=()=>f.doc.querySelector('.sc-ra-railnote');
 assert.ok(note(),'the words beside the rail are ready');assert.equal(note().hidden,true,'and say nothing yet');
 assert.equal(note().getAttribute('role'),'status');assert.equal(note().querySelectorAll('button').length,0,'nothing in it to press');
 assert.notEqual(f.sessionOf().tab,'quiz');
 width=500;await f.sync();
 assert.equal(f.panel().getAttribute('data-collapsed'),'true','too narrow: the window folds the panel');
 tab('quiz').getBoundingClientRect=()=>({left:452,right:500,top:180,bottom:220,width:48,height:40});
 f.press(tab('quiz'));await settle(20);
 assert.equal(f.panel().getAttribute('data-collapsed'),'true','still too narrow to unfold');
 assert.equal(tab('quiz').getAttribute('aria-selected'),'true','the pick shows on the rail');
 assert.equal(f.runtime.cache.readerAssist.tab,'quiz','and is kept');
 assert.equal(note().hidden,false,'why nothing opened is said beside the rail');
 assert.equal(note().textContent,'Folded because the window is narrow; it opens again when there is room.');
 assert.equal(note().style.getPropertyValue('top'),'180px','level with the tab pressed');
 assert.equal(note().style.getPropertyValue('inset-inline-end'),'56px','just off the rail');
 width=1400;await f.sync();
 assert.equal(f.panel().getAttribute('data-collapsed'),'false');
 assert.equal(note().hidden,true,'unfolded: the words beside the rail go');
 assert.equal(paneOf(f,'quiz').hidden,false,'room again: the panel opens on the tab picked');assert.equal(paneOf(f,'ask').hidden,true);
 f.stop();
 assert.equal(f.doc.querySelector('.sc-ra-railnote'),null,'and leave the page with the panel');
});

test('a reload lets the structure go the moment Zotero puts a new view in, before the view has its page: nothing in the gap reads the old file, and the new one is read once it is there',withToolCtx(async made=>{
 const f=fixture();await f.sync();
 const calls=sdtFor(f);const ctx=made.at(-1),session=f.sessionOf();
 const first=await ctx.sdt(session);assert.ok(first);assert.equal(calls.length,1);
 // Zotero's reload: a new view object at once, its page frame (_iframeWindow) only at webviewerloaded.
 const next={_iframeWindow:null};f.core._primaryView=next;await f.sync();
 assert.equal(ctx.sdtNow(session),null,'gone in the gap: the layout translation\'s refresh cannot lay the old paragraphs again');
 assert.equal(session.sdtState,undefined);
 const pending=ctx.sdt(session);await settle(20);
 assert.equal(calls.length,1,'nothing is read while the new view has no page');
 next._iframeWindow=openedViewWindow();await f.sync();
 const second=await pending;
 assert.ok(second&&second!==first,'read again for the file as it is now');assert.equal(calls.length,2);
 await f.sync();assert.equal(ctx.sdtNow(session),second,'and kept: the view and its page are the same ones');
 f.stop();
}));

test('the PDF\'s length is pdf.js\'s own once it has the file: Zotero\'s count, the old file\'s for a moment after a reload, decides nothing',withToolCtx(async made=>{
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 const f=fixture();await f.sync();
 const calls=sdtFor(f);const ctx=made.at(-1),session=f.sessionOf();
 const win=f.core._primaryView._iframeWindow;
 // Zotero still says 12 pages, the file now open is a 650-page book.
 f.core._state.primaryViewStats.pagesCount=12;
 win.PDFViewerApplication={pdfDocument:{numPages:650}};
 assert.equal(await ctx.sdt(session),null,'a book by pdf.js\'s count is not read');assert.equal(calls.length,0);assert.equal(session.sdtState,'none');
 f.stop();
 // pdf.js still opening the file: nothing is decided on Zotero's count, the read waits for pdf.js.
 const g=fixture();await g.sync();
 const gcalls=sdtFor(g);const gctx=made.at(-1),gs=g.sessionOf(),app={pdfDocument:null};
 g.core._state.primaryViewStats.pagesCount=12;g.core._primaryView._iframeWindow.PDFViewerApplication=app;
 const gp=gctx.sdt(gs);await wait(320);
 assert.equal(gcalls.length,0,'not read while pdf.js has no document');
 app.pdfDocument={numPages:9};
 assert.ok(await gp,'read once pdf.js knows the length');assert.equal(gcalls.length,1);
 g.stop();
}));

/* A reload seen at once wherever the structure is used, the toolbar made before the panel,
   a PDF that never opens, the click on Zotero's link with nothing read yet, and presses the folded panel cannot show. */
test('a reload lets go of what was placed on the old file at once, between the looks: the figure\'s outline goes, and its card keeps the answer but no longer offers to save it where the page has moved',withToolCtx(async made=>{
 const f=fixture();await f.sync();
 fakeCanvases(f);pageThreeOnScreen(f);drawablePdf(f);
 f.core._primaryView._iframeWindow.PDFViewerApplication.pdfViewer={getPageView:()=>({viewport:{width:612,height:792,transform:[1,0,0,-1,0,792]}})};
 const page3=f.viewDoc.querySelector('.page[data-page-number="3"]'),wrap=f.viewDoc.createElement('div');wrap.setAttribute('class','canvasWrapper');page3.appendChild(wrap);
 const drawn=f.viewDoc.createElement('canvas');drawn.width=612;drawn.height=792;wrap.appendChild(drawn);
 sdtFor(f);
 const ctx=made.at(-1),session=f.sessionOf();
 const fig=(await ctx.sdt(session)).figures.find(x=>x.kind==='figure');
 f.aiReplies.push('A dose–response curve: activity falls with time at 95 °C (Results, p. 3).');
 ctx.onExplain(session,fig,'primary');await settle(60);
 const card=cardOf(f),save=()=>card.querySelector('[data-writes="library"]');
 assert.ok(save(),'answered: it can be saved where the figure is');
 assert.ok(page3.querySelector('.sc-fh-box'),'outlined while its card is open');
 // Zotero's reload after pages were taken out: a new view at once, one pdf.js draws pages in too. Nothing waits for the
 // once-a-second look.
 const next=emptyViewDoc();f.core._primaryView={_iframeWindow:{document:next.doc}};
 drawablePdf(f);f.core._primaryView._iframeWindow.PDFViewerApplication.pdfViewer={getPageView:()=>({viewport:{width:612,height:792,transform:[1,0,0,-1,0,792]}})};
 f.core._primaryView._iframeWindow.PDFViewerApplication.pdfDocument.numPages=9;
 assert.equal(ctx.sdtNow(session),null,'the first use after the reload finds the old structure gone');
 assert.equal(page3.querySelector('.sc-fh-box'),null,'the outline goes with it');
 assert.equal(card.hidden,false,'the answer stays');assert.equal(save(),null,'but is not offered for saving at a place that moved');
 assert.match(card.textContent,/The file was opened again, so this card can no longer be saved as an annotation at its place in the PDF\./);
 await f.sync();
 assert.equal(next.doc.querySelector('.sc-fh-box'),null,'nor drawn again on the new file\'s page');
 f.stop();
}));

test('a read that ends after a reload Zotero made between the looks is not kept: the structure handed out is the new file\'s',withToolCtx(async made=>{
 const f=fixture();await f.sync();
 const ctx=made.at(-1),session=f.sessionOf();
 let release;const gate=new Promise(r=>{release=r;}),asked=[];
 f.Z.SDT={async getReader(id){asked.push(id);if(asked.length===1)await gate;return {materialize:async()=>SDT_PAPER};}};
 const pending=ctx.sdt(session);await settle();
 assert.equal(asked.length,1,'reading the file as it was');
 f.core._primaryView={_iframeWindow:openedViewWindow()};
 release();
 const answer=await pending;
 assert.equal(asked.length,2,'the read itself saw the reload and read the file as it is now');
 assert.ok(answer);assert.equal(ctx.sdtNow(session),answer);
 f.stop();
}));

test('a PDF pdf.js has not opened in 20 s: the structure is not waited for again, 번역 says in its column that the file did not open, and the read goes ahead once it has',withToolCtx(async made=>{
 const f=fixture();await f.sync();
 const calls=sdtFor(f),ctx=made.at(-1),session=f.sessionOf(),app={pdfDocument:null};
 f.core._primaryView._iframeWindow.PDFViewerApplication=app;
 // The twenty seconds of the wait, at once.
 const real=f.win.setTimeout;f.win.setTimeout=(fn,ms)=>real(fn,ms===250?0:ms);
 assert.equal(await ctx.sdt(session),null);
 f.win.setTimeout=real;
 assert.equal(session.sdtState,'nopages','said so');assert.equal(calls.length,0,'nothing asked of Zotero');
 const t0=Date.now();assert.equal(await ctx.sdt(session),null);
 assert.ok(Date.now()-t0<200,'the next use is answered at once, not after another 20 s');
 const button=[...f.container.querySelectorAll('button')][4];
 f.press(button);await settle(20);
 assert.equal(session.open,true,'pressed: the column opens, and the panel with it');
 const wait=f.doc.querySelector('.sc-tc .sc-tc-wait');
 assert.equal(wait.textContent,'The PDF did not open, so it cannot be translated. The file may be damaged.');assert.equal(wait.getAttribute('data-error'),'true');
 assert.equal(f.panel().querySelector('.sc-ra-status').textContent,'','said once, in the column');
 assert.equal(button.getAttribute('aria-pressed'),'true','the column is open, saying why');assert.equal(calls.length,0);
 // pdf.js has the file after all: the next use reads it.
 app.pdfDocument={numPages:9};
 assert.ok(await ctx.sdt(session),'read once its length is known');assert.equal(calls.length,1);assert.equal(session.sdtState,'ready');
 f.stop();
}));

test('the reader toolbar, made before the panel when a tab opens, shows the panel\'s presses from the first: the column opened from the translated page\'s control lights its 번역',async()=>{
 const stub=stubLayout();
 try{
  // The toolbar is mounted with the fixture, before any panel; the panel comes with the first look, not a toolbar press.
  const f=fixture();await f.sync();sdtFor(f);
  const button=[...f.container.querySelectorAll('button')][4];
  assert.equal(button.getAttribute('aria-pressed'),'false');
  await stub.ctx().openColumn(f.sessionOf());await settle(30);
  assert.deepEqual(stub.calls,['column']);
  assert.equal(button.getAttribute('aria-pressed'),'true','the toolbar button shows it on, though it was never pressed');
  f.press(button);await settle(30);
  assert.equal(button.getAttribute('aria-pressed'),'false','and the button turns it off');
  assert.deepEqual(stub.calls,['column','off']);
  f.stop();
 }finally{stub.restore();}
});

test('the citation card on Zotero\'s link with nothing read yet (the figure hover off): the click itself reads Zotero\'s structure, so the card still has the sentence the citation stands in',async()=>{
 const SCmod=globalThis.CustomStyleCiteCard||require('../src/cite-card.js');
 const real=SCmod.create,hooks=[];
 SCmod.create=ctx=>{const inst=real(ctx);return Object.assign({},inst,{hookZoteroCitations:(session,view,fn)=>{hooks.push({session,view,fn});return ()=>{};}});};
 try{
  const f=fixture({structured:citingPaper()});await f.open();
  const calls=sdtFor(f,CITING_SDT);
  assert.equal(calls.length,0,'nothing has read the structure');
  const reply=citeReplies(f,'It is cited as the survey of defence systems (Introduction, p. 3).');f.aiReplies.push(reply,reply,reply);
  hooks[0].fn(ZOTERO_CITE_CLICK);
  await settle(80);
  assert.equal(calls.length,1,'the click read it');
  const card=f.doc.querySelector('.sc-cite-card');
  assert.equal(card.hidden,false);assert.match(card.textContent,/\[1\]/,'named by the citation clicked');
  assert.match(aiBodies(f)[0].messages[1].content,/\[p\. 3, Introduction\] Antiviral systems \[1\] are widespread in bacteria and archaea\./,'with the sentence it was clicked in');
  f.stop();
 }finally{SCmod.create=real;}
});

test('a press the folded panel cannot show is answered beside the rail: the fold button in a narrow window, and a read-aloud already playing elsewhere; the status line keeps none of it',async()=>{
 const f=fixture();const html=f.doc.documentElement,split=f.doc.querySelector('#split-view');
 let width=1000;Object.defineProperty(html,'clientWidth',{get:()=>width,configurable:true});
 split.getBoundingClientRect=()=>({left:240,right:width,top:41,bottom:800,width:width-240,height:759});
 await f.open();
 const note=()=>f.doc.querySelector('.sc-ra-railnote'),status=()=>f.panel().querySelector('.sc-ra-status').textContent;
 width=500;await f.sync();
 assert.equal(f.panel().getAttribute('data-collapsed'),'true','too narrow: folded');
 const fold=f.panel().querySelector('.sc-ra-rail-fold');
 fold.getBoundingClientRect=()=>({left:440,right:500,top:120,bottom:150,width:60,height:30});
 f.press(fold);await settle(20);
 assert.equal(f.panel().getAttribute('data-collapsed'),'true','still too narrow to unfold');
 assert.equal(note().hidden,false);assert.equal(note().textContent,'Folded because the window is narrow; it opens again when there is room.');
 assert.equal(note().style.getPropertyValue('top'),'120px','level with the fold button');
 assert.doesNotMatch(status(),/Folded because/,'not on the status line, which the fold hides');
 // Another reader's read-aloud is playing: the question to stop it is in the panel, which the window keeps folded.
 const other=secondReader(f);f.Z.Reader._readers.push(other);f.service.sync(f.win,[f.reader,other],'t1');await settle(10);
 other._internalReader._state.readAloudState={active:true,paused:false};
 f.press([...f.container.querySelectorAll('button')][1]);await settle(20);
 assert.equal(note().hidden,false);
 assert.equal(note().textContent,'Another read-aloud is playing. Widen the window to stop it and start this one.');
 assert.equal(note().getAttribute('data-error'),'true');
 width=1400;await f.sync();
 assert.equal(f.panel().getAttribute('data-collapsed'),'false');assert.equal(note().hidden,true);
 assert.equal(f.panel().querySelector('.sc-ra-clash').hidden,false,'room again: the question is there to answer');
 assert.doesNotMatch(status(),/Folded because/,'and the status line does not say the panel is folded');
 f.stop();
});

test('a reload while the figure is drawn for the AI: nothing cut from the new file\'s pages is sent, and the card says the figure could not be read',withToolCtx(async made=>{
 const f=fixture();await f.sync();
 fakeCanvases(f);pageThreeOnScreen(f);drawablePdf(f);
 const app=f.core._primaryView._iframeWindow.PDFViewerApplication;
 app.pdfViewer={getPageView:()=>({viewport:{width:612,height:792,transform:[1,0,0,-1,0,792]}})};
 let release;const gate=new Promise(r=>{release=r;});
 const getPage=app.pdfDocument.getPage;app.pdfDocument.getPage=async n=>{await gate;return getPage(n);};
 sdtFor(f);
 const ctx=made.at(-1),session=f.sessionOf();
 const fig=(await ctx.sdt(session)).figures.find(x=>x.kind==='figure');
 f.aiReplies.push('Not to be asked.');
 ctx.onExplain(session,fig,'primary');await settle(10);
 // Pages taken out meanwhile: the new file is one pdf.js can draw too, with another page 3.
 f.core._primaryView={_iframeWindow:{document:emptyViewDoc().doc}};drawablePdf(f);
 release();await settle(60);
 assert.deepEqual(aiBodies(f),[],'nothing sent');
 assert.match(cardOf(f).textContent,/The figure could not be read\./);
 f.stop();
}));

/* What was read from or placed on the file before a reload, the presses that wait for an
   answer, and the presses the folded panel cannot show. */
const PLACE_GONE_EN='The file was opened again, so this card can no longer be saved as an annotation at its place in the PDF.';
/* Zotero rewrites the file and puts a new view in. By default pages were taken out: the new view's length, as Zotero
   tells it, is one page less. `turned`: a page was turned, and the length is the same. Zotero's count is the old
   file's until the new view reports (reload() keeps primaryViewStats), so the same length from it is no news: the new
   view's pdf.js tells it, as it does once it has opened the file. */
const reloadFile=(f,{turned=false}={})=>{
 const st=f.core._state.primaryViewStats;if(!turned&&st.pagesCount>1)st.pagesCount--;
 f.core._primaryView={_iframeWindow:turned?openedViewWindow(st.pagesCount):{document:emptyViewDoc().doc}};
};

test('a comment being saved when Zotero reloads the file is not left stuck: it says it was saved and goes; one saved in the gap before the next look is refused, with the words kept',async()=>{
 const f=fixture({holdTimers:true});await f.sync();
 const a=withAnnotations(f),save=f.Z.Annotations.saveFromJSON;
 let open=null,first=true;
 f.Z.Annotations.saveFromJSON=async(...args)=>{if(first){first=false;await new Promise(r=>{open=r;});}return save(...args);};
 f.press(popupFor(f)[1].querySelector('[data-tool="comment"]'));await settle(20);
 const card=cardOf(f),send=card.querySelector('.sc-ra-send'),input=card.querySelector('.sc-ra-input'),line=()=>card.querySelector('.sc-ra-inline-note').textContent;
 typeInCard(f,'Compare with the wild type.');
 f.press(send);await settle(10);
 assert.equal(typeof open,'function','being saved');
 // Pages taken out in Zotero meanwhile; the look after it sees the reload.
 reloadFile(f);await f.sync();
 assert.equal(line(),PLACE_GONE_EN,'the card says its place went');
 open();await settle(20);
 assert.equal(a.saved.length,1,'the save asked for before the reload went ahead');
 assert.equal(line(),'Saved as an annotation. It shows at that place in the PDF.','and the card is not stuck in it');
 await f.fire();assert.equal(card.hidden,true,'it goes away by itself as it was going to');
 // A comment on the file as it is now; Zotero reloads it again, and the save comes before the next look.
 f.press(popupFor(f)[1].querySelector('[data-tool="comment"]'));await settle(20);
 typeInCard(f,'Second thought.');
 reloadFile(f);
 f.press(send);await settle(20);
 assert.equal(a.saved.length,1,'nothing is saved where the page used to be');
 assert.equal(line(),PLACE_GONE_EN);assert.equal(input.textContent,'Second thought.','the words are kept');
 assert.equal(send.disabled,false,'and the card is not left busy');
 f.stop();
});

test('an answer saved as an annotation in the gap before the next look, after Zotero reloaded the file, is refused: nothing lands where the page used to be',async()=>{
 const f=fixture();await f.sync();
 const a=withAnnotations(f);
 f.aiReplies.push('It is the headline result (Results, p. 4).');
 doKind(f,popupFor(f),'explain');await settle(40);
 const card=cardOf(f);
 assert.ok(f.byText(SAVE_ANNOTATION,card),'answered: offered for saving at its place');
 reloadFile(f);
 f.press(f.byText(SAVE_ANNOTATION,card));await settle(20);
 assert.deepEqual(a.saved,[],'nothing saved');
 assert.ok(card.textContent.includes(PLACE_GONE_EN),'the card says why');
 assert.equal(f.byText(SAVE_ANNOTATION,card),undefined,'and no longer offers it');
 f.stop();
});

test('a kept explanation keeps its answer but not its place once the file changes: let go on a reload, and on opening a changed file again, not for a new extractor alone',async()=>{
 const f=fixture();await f.sync();
 f.aiReplies.push('It is the headline result (Results, p. 4).');
 doKind(f,popupFor(f),'explain');await settle(40);
 const session=f.sessionOf(),kept=()=>session.data.ex[0];
 assert.equal(session.data.ex.length,1);assert.deepEqual(kept().position,M7.position,'kept with its place');
 reloadFile(f);await f.sync();
 assert.equal(kept().position,null,'its place goes with the reload');assert.ok(kept().thread.some(m=>/headline result/.test(m.content)),'its answer stays');
 // The card still open asks again: the card's place and the record's both went with the reload, so the record is
 // kept on without one.
 typeInCard(f,'Why 95 C?');f.aiReplies.push('PCR denatures at 95 C.');
 f.press(cardOf(f).querySelector('.sc-ra-send'));await settle(40);
 assert.equal(kept().thread.length,4,'the new answer is kept');assert.equal(kept().position,null,'still without a place');
 f.stop();
 // Opened again later: the saved work names the file it was made on.
 const ext=String(globalThis.StyleCustomPaperText&&globalThis.StyleCustomPaperText.VERSION||'1')+'.2';
 const state=fp=>JSON.stringify({v:1,fp,ex:[{id:'e1',kind:'explain',page:4,text:M7.text,position:M7.position,thread:[{role:'user',content:'q'},{role:'assistant',content:'Kept.'}],at:1}]});
 for(const [fp,placed,why] of [['999:9|'+ext,false,'pages turned or taken out since: another file'],['1000:5|0.0',true,'only another extractor: the same file'],['1000:5|'+ext,true,'the same file']]){
  const io=memoryIO();io.files.set('/data/style-custom-reader/1-ATT.state.json',state(fp));
  const g=fixture({io});await g.sync();await settle(20);
  const record=g.sessionOf().data.ex[0];
  assert.equal(record.thread[1].content,'Kept.',why+': the answer is there');
  assert.equal(!!record.position,placed,why);
  g.stop();
 }
});

test('Zotero\'s citation links after a reload are the panel\'s again once the new file\'s list is read; a password given (the view before it never had the PDF open) changes no file, and they stay the panel\'s',async()=>{
 const SCmod=globalThis.CustomStyleCiteCard||require('../src/cite-card.js');
 const real=SCmod.create,asks=[];
 SCmod.create=ctx=>{const inst=real(ctx);return Object.assign({},inst,{hookZoteroCitations:(session,view,fn,options)=>{asks.push({view,fn,options});return ()=>{};}});};
 try{
  const f=fixture({structured:citingPaper()});
  // Zotero's password prompt: a view whose pdf.js has no document.
  f.core._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:null};
  await f.open();
  const session=f.sessionOf(),ready=()=>asks.at(-1).options.ready();
  f.press([...f.container.querySelectorAll('button')][2]);await settle(40);
  assert.ok(Array.isArray(session.refs)&&session.refs.length,'the list was read');assert.equal(ready(),true);
  // The password given: Zotero puts a new view in, the first with the PDF open.
  f.core._primaryView={_iframeWindow:{document:emptyViewDoc().doc,PDFViewerApplication:{pdfDocument:{numPages:10}}}};
  assert.equal(ready(),true,'the same file: the click is still the panel\'s');
  await f.sync();assert.equal(ready(),true,'on the new view\'s links too');assert.equal(session.fileGen||0,0,'nothing read was let go');
  // Pages taken out: a new file. Zotero's until its list is read, the panel's again once it is.
  f.core._primaryView={_iframeWindow:{document:emptyViewDoc().doc,PDFViewerApplication:{pdfDocument:{numPages:9}}}};
  assert.equal(ready(),false,'the old file\'s list goes at once');
  await f.sync();await settle(40);
  assert.ok(Array.isArray(session.refs)&&session.refs.length,'the new file\'s list is read without a press');
  assert.equal(ready(),true,'and the click is the panel\'s again');
  f.stop();
 }finally{SCmod.create=real;}
});

test('a citation card waited for does not come once the reader has moved on: a press in the paper, Esc, another click on a citation (one card, one request), or a reload',async()=>{
 const SCmod=globalThis.CustomStyleCiteCard||require('../src/cite-card.js');
 const real=SCmod.create,hooks=[];
 SCmod.create=ctx=>{const inst=real(ctx);return Object.assign({},inst,{hookZoteroCitations:(session,view,fn)=>{hooks.push({session,view,fn});return ()=>{};}});};
 try{
  const f=fixture({structured:citingPaper(),holdTimers:true});await f.open();
  const session=f.sessionOf(),card=()=>f.doc.querySelector('.sc-cite-card'),shown=()=>!!card()&&!card().hidden;
  const reply=citeReplies(f,'It is cited for the survey of defence systems (Introduction, p. 3).');for(let i=0;i<8;i++)f.aiReplies.push(reply);
  // Each case clicks while Zotero's structure is still being read, so the card waits for the sentence. Letting it
  // come lets every read held come, and any read after them comes at once.
  let held=[];
  const open=()=>{f.Z.SDT={async getReader(){return {materialize:async()=>CITING_SDT};}};const list=held;held=[];for(const r of list)r();};
  const waiting=()=>{session.sdtData=null;session.sdtPromise=null;session.sdtState=undefined;held=[];
   f.Z.SDT={async getReader(){await new Promise(r=>{held.push(r);});return {materialize:async()=>CITING_SDT};}};};
  const click=async()=>{hooks.at(-1).fn(ZOTERO_CITE_CLICK);await settle(20);};
  waiting();await click();
  assert.equal(held.length,1,'waiting for the sentence');assert.equal(shown(),false);
  f.viewDoc.querySelector('.page[data-page-number="5"]').dispatchEvent(new f.viewDoc.defaultView.Event('pointerdown',{bubbles:true}));
  open();await settle(40);
  assert.equal(shown(),false,'a press in the paper: no card');assert.equal(aiBodies(f).length,0,'and nothing asked');
  waiting();await click();
  escape(f);open();await settle(40);
  assert.equal(shown(),false,'Esc: no card');assert.equal(aiBodies(f).length,0);
  waiting();await click();await click();
  open();await settle(60);
  assert.equal(shown(),true,'clicked twice: the card for the last click');
  assert.equal(aiBodies(f).length,1,'asked once');
  escape(f);await settle(10);assert.equal(shown(),false,'put away');
  waiting();await click();
  // Zotero reloads the file meanwhile, and the new file's reference list is read before the structure comes.
  reloadFile(f);await f.sync();await settle(40);
  assert.ok(Array.isArray(session.refs)&&session.refs.length,'the new file\'s list is in');
  open();await settle(60);
  assert.equal(shown(),false,'a reload meanwhile: the citation was on the file before, no card');assert.equal(aiBodies(f).length,1);
  f.stop();
 }finally{SCmod.create=real;}
});

test('a read-aloud that cannot start, pressed on the toolbar\'s ▷ while the panel is folded or with ⌥⇧K, is said beside the rail (the rail\'s own ▷ went)',async()=>{
 const f=fixture({withSpeech:false});const html=f.doc.documentElement,split=f.doc.querySelector('#split-view');
 let width=1000;Object.defineProperty(html,'clientWidth',{get:()=>width,configurable:true});
 split.getBoundingClientRect=()=>({left:240,right:width,top:41,bottom:800,width:width-240,height:759});
 await f.open();
 width=500;await f.sync();
 assert.equal(f.panel().getAttribute('data-collapsed'),'true','too narrow: folded');
 const note=()=>f.doc.querySelector('.sc-ra-railnote'),play=[...f.container.querySelectorAll('button')][1];
 assert.equal(f.panel().querySelector('.sc-ra-rail-foot').querySelectorAll('button').length,1,'no ▷ of its own on the rail');
 f.press(play);await settle(40);
 assert.equal(note().hidden,false,'said beside the rail, not on the status line the fold hides');
 assert.match(note().textContent,/^No voice is available on this computer\./);assert.equal(note().getAttribute('data-error'),'true');
 assert.equal(note().style.getPropertyValue('top'),'56px','at the top of the rail, under the toolbar pressed');
 note().hidden=true;
 keyDown(f,f.viewDoc.querySelector('.page[data-page-number="3"]'),'KeyK');await settle(40);
 assert.equal(note().hidden,false,'the shortcut is answered there too');assert.match(note().textContent,/^No voice is available on this computer\./);
 f.stop();
});

test('the reader toolbar outlives its panel: a panel made again for the same reader shows its own state on the toolbar, not the old panel\'s',async()=>{
 const LTmod=globalThis.CustomStyleLayoutTranslate||require('../src/layout-translate.js');
 const real=LTmod.create;
 LTmod.create=ctx=>{const inst=real(ctx),modes=new Map();
  return Object.assign({},inst,{mode:s=>modes.get(s)||'off',setMode:async(s,m)=>{modes.set(s,m);ctx.onStatus(s,{mode:m});return {mode:m};},refresh(){},detach(s){modes.delete(s);}});};
 try{
  const f=fixture();await f.sync();sdtFor(f);
  const button=[...f.container.querySelectorAll('button')][4],old=f.sessionOf();
  f.press(button);await settle(30);
  assert.equal(button.getAttribute('aria-pressed'),'true');
  const snip=[...f.container.querySelectorAll('button')][3],listen=[...f.container.querySelectorAll('button')][1];
  f.press(snip);await settle(10);assert.equal(snip.getAttribute('aria-pressed'),'true','a region is being picked');
  f.press(listen);await settle(30);assert.equal(listen.getAttribute('aria-label'),'Pause','the paper is being read');
  // The panel goes and is made again for the same reader; the toolbar stays.
  f.service.sync(f.win,[],'t1');await settle(10);
  await f.sync();
  assert.notEqual(f.sessionOf(),old);
  assert.equal(button.getAttribute('aria-pressed'),'false','the new panel has the layout translation off, and the toolbar says so');
  assert.equal(snip.getAttribute('aria-pressed'),'false','no region is being picked');
  assert.equal(listen.getAttribute('aria-label'),'Read body only','nothing is being read');
  f.stop();
 }finally{LTmod.create=real;}
});

test('a region drawn just before Zotero reloads the file is not cut from the file as it is now: nothing is sent, and the card says to pick it again',async()=>{
 const f=fixture();await f.sync();
 fakeCanvases(f);drawablePdf(f);pageThreeOnScreen(f);
 const app=f.core._primaryView._iframeWindow.PDFViewerApplication;
 let open=null;const getPage=app.pdfDocument.getPage;app.pdfDocument.getPage=async n=>{await new Promise(r=>{open=r;});return getPage(n);};
 f.aiReplies.push('Not to be asked.');
 f.press(f.container.querySelectorAll('button')[3]);dragBox(f,200,160,500,360);await settle(20);
 assert.equal(typeof open,'function','being drawn');
 reloadFile(f);drawablePdf(f);
 open();await settle(60);
 assert.deepEqual(aiBodies(f),[],'nothing sent');
 assert.match(cardOf(f).textContent,/The file was opened again, so the region you picked could not be read\. Pick it again\./);
 f.stop();
});

test('핵심 문장 표시하기 stops when Zotero reloads the file while the AI chooses: nothing is written at the old file\'s places, and it says so',async()=>{
 const f=fixture({structured:longPaper()});await f.open();await goTab(f,'marks');
 const a=withAnnotations(f),pane=paneOf(f,'marks'),status=()=>pane.querySelector('.sc-st-auto [role="status"]').textContent;
 let answer=null;
 f.aiReplies.push(()=>new Promise(r=>{answer=()=>{const body={choices:[{message:{content:'1 new\n4 method\n7 result'}}]};r({status:200,response:body,responseText:JSON.stringify(body),getResponseHeader:()=>'application/json'});};}));
 f.press(f.byText('Highlight key sentences',pane));await settle(40);
 assert.equal(typeof answer,'function','the AI is choosing');
 reloadFile(f);answer();await settle(60);
 assert.deepEqual(a.saved,[],'nothing written');
 assert.equal(status(),'The file was opened again, so highlighting stopped. Press it again.');
 f.stop();
});

test('read-aloud stops when Zotero reloads the file: its sentences were the old file\'s, it says so, and the next ▶ reads the file as it is now',async()=>{
 const f=fixture();await f.open();
 const tb=f.container.querySelectorAll('button')[1];
 f.press(tb);await settle(40);
 const before=f.sessionOf().player;assert.equal(before.state().status,'playing');
 const cancels=f.synth.log.filter(l=>l[0]==='cancel').length;
 reloadFile(f);await f.sync();
 assert.equal(f.sessionOf().player,null,'let go');
 assert.ok(f.synth.log.filter(l=>l[0]==='cancel').length>cancels,'its speech stopped');
 assert.equal(f.panel().querySelector('.sc-ra-status').textContent,'The file was opened again, so read-aloud stopped. Press play again to hear the new file.');
 assert.equal(tb.getAttribute('aria-label'),'Read body only','the toolbar ▷ plays again');
 f.press(tb);await settle(40);
 assert.notEqual(f.sessionOf().player,before);assert.equal(f.sessionOf().player.state().status,'playing','the next ▶ reads');
 f.stop();
});

test('the old file\'s text, when its read ends first after Zotero reloaded the file, is handed to no one: a summary asked for meanwhile is asked of the file as it is now',async()=>{
 const f=fixture();
 const read=f.fileIO.readUTF8,held=[];
 f.fileIO.readUTF8=p=>{if(!/struct/.test(p))return read(p);const text=f.fileIO.files.get(p);return new Promise(r=>{held.push(()=>r(text));});};
 await f.open();
 f.aiReplies.push('The summary (Results, p. 3).');
 f.press(f.byText('Make summary',paneOf(f,'ask')));await settle(20);
 assert.equal(held.length,1,'reading the text for the summary');
 // After the reload the file says something else on its third page.
 const now=paper();now.sections[1].paragraphs=[para(2,'Clones were picked from the second round.','Kinetics were measured at 72 C.')];
 const name=f.folder+'1-ATT.struct.json',cache=JSON.parse(f.fileIO.files.get(name));cache.structured=now;f.fileIO.files.set(name,JSON.stringify(cache));
 reloadFile(f);await f.sync();await settle(20);
 assert.equal(held.length,2,'read again from the file as it is now');
 held[0]();await settle(30);
 assert.equal(aiBodies(f).length,0,'the old read ended first: its text goes to no one');
 held[1]();await settle(60);
 assert.equal(aiBodies(f).length,1);
 const sent=JSON.stringify(aiBodies(f)[0].messages);
 assert.match(sent,/Clones were picked from the second round\./,'asked of the new file\'s text');assert.doesNotMatch(sent,/Libraries were screened/);
 f.stop();
});

test('a ▶ pressed while the text is read, when Zotero reloads the file meanwhile, plays the text read from the file as it is now: nothing waits on the old read, and it starts nothing when it ends',async()=>{
 const f=fixture();await f.sync();
 const read=f.fileIO.readUTF8;let reads=0,first=null;
 f.fileIO.readUTF8=p=>{if(!/struct/.test(p))return read(p);reads++;if(reads===1)return new Promise(r=>{first=()=>r(read(p));});return read(p);};
 f.press(f.container.querySelectorAll('button')[1]);await settle(20);
 assert.equal(reads,1,'reading the text');assert.ok(!f.sessionOf().player,'nothing to play yet');
 reloadFile(f);await f.sync();await settle(40);
 assert.equal(reads,2,'read again from the file as it is now');
 assert.equal(f.sessionOf().player&&f.sessionOf().player.state().status,'playing','and played without waiting on the old read');
 const spoken_=f.synth.log.filter(l=>l[0]==='speak').length;
 first();await settle(30);
 assert.equal(f.synth.log.filter(l=>l[0]==='speak').length,spoken_,'the old read ending starts nothing');
 f.stop();
});

/* -- across Zotero's reload ----------------------------------------------------------------- */

const RELOADED_EN={read:'The file was opened again, so read-aloud stopped. Press play again to hear the new file.',
 translate:'The file was opened again, so translation stopped. Press it again to translate the file as it is now.',
 bake:'The file was opened again, so making the audio stopped. Press it again to make it from the file as it is now.'};
// Zotero writes the file again on a reload: another size and time, and the text kept under the new file's signature.
const rewriteFile=(f,io,structured=null)=>{
 const stat=io.stat;io.stat=async p=>p==='/lib/ATT.pdf'?{size:2222,lastModified:9}:stat(p);
 const name=f.folder+'1-ATT.struct.json',cache=JSON.parse(io.files.get(name));cache.sig='2222:9';if(structured)cache.structured=structured;io.files.set(name,JSON.stringify(cache));
};

test('what is made after Zotero reloads the file is kept with the new file: the kept state takes its fingerprint, and opening the paper again keeps a summary made after the reload',async()=>{
 const io=memoryIO();const f=fixture({io});await f.open();
 const session=f.sessionOf();
 assert.match(String(session.data.fp),/^1000:5\|/,'opened on the file as it was');
 rewriteFile(f,io);reloadFile(f);await f.sync();await settle(40);
 assert.match(String(session.data.fp),/^2222:9\|/,'the kept state names the new file');
 f.aiReplies.push('## Summary\nIt works.');
 f.press(f.byText('Make summary'));await settle(40);
 await new Promise(r=>setTimeout(r,900));
 f.stop();
 const g=fixture({io,structCache:false});await g.open();await settle(20);
 assert.equal(Object.keys(g.sessionOf().data.summary).length,1,'the summary made after the reload is still there');
 g.stop();
});

test('a reload while the kept state is read as the paper opens: the kept answers stay, their places on the file before go, and the state names the new file',async()=>{
 const io=memoryIO();
 const ext=String(globalThis.StyleCustomPaperText&&globalThis.StyleCustomPaperText.VERSION||'1')+'.2';
 io.files.set('/data/style-custom-reader/1-ATT.state.json',JSON.stringify({v:1,fp:'1000:5|'+ext,ex:[{id:'e1',kind:'explain',page:4,text:M7.text,position:M7.position,thread:[{role:'user',content:'q'},{role:'assistant',content:'Kept.'}],at:1}]}));
 const read=io.readUTF8;let hold=null;
 io.readUTF8=p=>/state\.json$/.test(p)&&!hold?new Promise(r=>{hold=()=>r(read(p));}):read(p);
 const f=fixture({io});await f.sync();
 assert.equal(typeof hold,'function','the kept state is being read');
 rewriteFile(f,io);reloadFile(f);await f.sync();
 hold();await settle(40);
 const session=f.sessionOf(),record=session.data.ex[0];
 assert.equal(record.thread[1].content,'Kept.','the kept answer is there');
 assert.equal(record.position,null,'its place on the file before goes');
 assert.match(String(session.data.fp),/^2222:9\|/,'the state names the new file');
 f.stop();
});

test('the figure rail after Zotero reloads the file: no picture of the old file\'s pages is used again, the figure held is found again and drawn from the new file, and a pinned figure no longer in it is let go',async()=>{
 const fig=(n,page,text)=>({kind:'figure',label:'Figure '+n,text:'Figure '+n+'. '+text,page});
 const three=paper();three.captions=[...three.captions,fig(2,3,'Melting curves of the variants.'),fig(3,5,'Yield against cycle time.')];
 const f=fixture({structured:three});fakeCanvases(f);drawablePdf(f);
 const asked=[];
 const watch=()=>{const pdf=f.core._primaryView._iframeWindow.PDFViewerApplication.pdfDocument,getPage=pdf.getPage;pdf.getPage=async n=>{asked.push(n);return getPage(n);};};
 watch();await f.sync();
 f.press(f.container.querySelectorAll('button')[2]);await settle(40);
 const session=f.sessionOf(),rail=f.doc.querySelector('.sc-fig'),idOf=label=>session.figItems.find(x=>x.label===label).id;
 assert.equal(rail.hidden,false,'the rail is open');
 const pin=()=>f.press(rail.querySelector('.sc-fig-active-actions button[aria-pressed]'));
 f.press(rail.querySelector(`.sc-thumb[data-fig-id="${idOf('Figure 3')}"] .sc-thumb-title`));await settle(20);pin();await settle(20);
 f.press(rail.querySelector(`.sc-thumb[data-fig-id="${idOf('Figure 2')}"] .sc-thumb-title`));await settle(20);pin();await settle(20);
 assert.deepEqual(session.pins.map(p=>p.label),['Figure 3','Figure 2'],'both pinned');assert.equal(session.figHeld.label,'Figure 2','Figure 2 held');
 const page=session.figHeld.page;
 // Pages taken out: Figure 3 is no longer in the file. Its list is read slowly.
 const now=paper();now.captions=[...now.captions,fig(2,3,'Melting curves of the variants.')];
 const name=f.folder+'1-ATT.struct.json',cache=JSON.parse(f.fileIO.files.get(name));cache.structured=now;f.fileIO.files.set(name,JSON.stringify(cache));
 const read=f.fileIO.readUTF8;let release=null;
 f.fileIO.readUTF8=p=>/struct/.test(p)?new Promise(r=>{release=()=>{f.fileIO.readUTF8=read;r(read(p));};}):read(p);
 reloadFile(f);drawablePdf(f);asked.length=0;watch();
 await f.sync();await settle(20);
 assert.equal(session.figHeld,null,'nothing is held from the old file while the new one is read');
 assert.equal(session.pageCanvasCache.size,0,'the pictures of the old pages are gone');assert.equal(session.thumbCache.size,0,'and the thumbnails made of them');
 // What the rail itself draws (its own canvas), apart from the pins and the cards.
 const railCtx=session.fig.canvas.getContext('2d'),drawImage=railCtx.drawImage;let railDraws=0;railCtx.drawImage=(...a)=>{railDraws++;return drawImage(...a);};
 assert.equal(typeof release,'function','the new file\'s list is read');release();await settle(60);
 assert.deepEqual(session.pins.map(p=>p.label),['Figure 2'],'the pin no longer in the file is let go');
 assert.equal(session.figHeld&&session.figHeld.label,'Figure 2','the figure held is held again, not the list\'s first');
 assert.ok(railDraws>0,'and drawn on the rail');assert.ok(asked.includes(page),'from the new file');
 f.stop();
});

test('two reloads close together, the second before the panel\'s next look, are both seen: a file read between them was one the view had open',async()=>{
 const f=fixture();await f.sync();
 const session=f.sessionOf();
 // Pages taken out: the new view's pdf.js has no document yet.
 f.core._primaryView={_iframeWindow:{document:emptyViewDoc().doc,PDFViewerApplication:{pdfDocument:null}}};
 await f.sync();const gen=session.fileGen||0;assert.ok(gen>=1,'the first is seen');
 // The document opens, and the figure rail reads the file in it before the next look.
 f.core._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:{numPages:9,getPage:async()=>({view:[0,0,612,792],rotate:0,getTextContent:async()=>({items:[],styles:{}})})}};
 f.press(f.container.querySelectorAll('button')[2]);await settle(40);
 // More pages taken out, before the next look.
 f.core._primaryView={_iframeWindow:{document:emptyViewDoc().doc,PDFViewerApplication:{pdfDocument:{numPages:8}}}};
 await f.sync();
 assert.equal(session.fileGen,gen+1,'the second is seen as a reload too');
 f.stop();
});

test('the 인용 tab waiting on a list the file before a reload never finishes reading gets the new file\'s list: the old read is handed over',async()=>{
 const f=fixture({structured:citingPaper()});await f.sync();
 // The old view's pdf.js stops answering: the pages read for captions at the back never come.
 let asked=0;f.core._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:{numPages:10,getPage:()=>{asked++;return new Promise(()=>{});}}};
 await f.open();await goTab(f,'cites');await settle(20);
 const pane=paneOf(f,'cites');
 assert.ok(asked>0,'reading the pages');assert.match(pane.textContent,/Reading the references…/,'waiting on the list');
 reloadFile(f);await f.sync();await settle(40);
 assert.doesNotMatch(pane.textContent,/Reading the references…/,'no longer waiting');
 assert.match(pane.textContent,/Tesson/,'the new file\'s list is shown');
 f.stop();
});

test('read-aloud stopped by a reload while the panel is shut says why beside the reader: listening needs no panel, and the reason is not left on a hidden line',async()=>{
 const f=fixture();await f.sync();
 f.press(f.container.querySelectorAll('button')[1]);await settle(40);
 assert.equal(f.sessionOf().player.state().status,'playing');assert.equal(f.panel().hidden,true,'the panel is shut');
 reloadFile(f);await f.sync();await settle(20);
 const note=f.doc.querySelector('.sc-ra-railnote');
 assert.equal(note.hidden,false,'said where it is seen');assert.equal(note.textContent,RELOADED_EN.read);
 assert.equal(f.panel().hidden,true,'and the panel is left shut');
 f.stop();
});

test('⏸ pressed after Zotero reloads the file, before the panel\'s next look, stops the reading: nothing of the new file starts until the next press, which reads it; a sentence of the old list pressed then plays nothing',async()=>{
 const f=fixture();await f.open();
 const tb=f.container.querySelectorAll('button')[1];
 f.press(tb);await settle(40);
 const first=f.sessionOf().player;assert.equal(first.state().status,'playing');
 assert.equal(tb.getAttribute('aria-label'),'Pause','the toolbar offers to pause');
 reloadFile(f);let at=f.synth.log.length;
 f.press(tb);await settle(40);
 assert.equal(first.destroyed,true,'the old file\'s player is let go');
 assert.equal(f.sessionOf().player,null,'and a pause starts nothing');
 assert.ok(!f.synth.log.slice(at).some(l=>l[0]==='speak'),'nothing is spoken');
 assert.equal(f.panel().querySelector('.sc-ra-status').textContent,RELOADED_EN.read,'the line says why, and that the next press reads the new file');
 f.press(tb);await settle(40);
 const second=f.sessionOf().player;
 assert.ok(second&&second!==first,'the next press: a player for the file as it is now');assert.equal(second.state().status,'playing');
 const sentence=f.panel().querySelectorAll('.sc-ra-sentence')[0];assert.ok(sentence);
 reloadFile(f);at=f.synth.log.length;
 f.press(sentence);await settle(40);
 assert.equal(second.destroyed,true);assert.equal(f.sessionOf().player,null,'a sentence of the old list starts nothing of the new file');
 assert.ok(!f.synth.log.slice(at).some(l=>l[0]==='speak'));
 f.stop();
});
test('a player paused when Zotero reloads the file leaves the speech queue playing: the next ▶ is heard',async()=>{
 const f=fixture();await f.open();
 const tb=f.container.querySelectorAll('button')[1];
 f.press(tb);await settle(40);f.press(tb);await settle(20);
 assert.equal(f.sessionOf().player.state().status,'paused');
 const at=f.synth.log.length;
 reloadFile(f);await f.sync();await settle(20);
 f.press(tb);await settle(40);
 const log=f.synth.log.slice(at).map(l=>l[0]);
 assert.ok(log.includes('resume'),'the queue the old player paused is resumed: '+log.join(' '));
 assert.ok(log.indexOf('resume')<log.lastIndexOf('speak'),'before the new sentence is queued');
 f.stop();
});

test('a start waiting on the question of Zotero\'s own Read Aloud playing goes when Zotero reloads the file: the question is put away, and a press left on it does nothing',async()=>{
 const f=fixture();await f.open();
 const core=f.reader._internalReader;let stoppedIt=0;
 core._state.readAloudState={active:true,paused:false};core.toggleReadAloudPopup=open=>{if(open===false){stoppedIt++;core._state.readAloudState={active:false,paused:false};}};
 f.press(f.byText('Read body only'));await settle(20);
 const clash=f.panel().querySelector('.sc-ra-clash');assert.equal(clash.hidden,false,'asked');
 const stop=f.byText('Stop and start');
 reloadFile(f);await f.sync();await settle(20);
 assert.equal(clash.hidden,true,'the question is put away');assert.equal(f.sessionOf().pendingPlay,null);
 f.press(stop);await settle(20);
 assert.equal(stoppedIt,0,'Zotero\'s reader is not stopped');assert.equal(f.synth.log.filter(l=>l[0]==='speak').length,0,'and nothing starts');
 f.stop();
});

test('an open citation card closes when Zotero reloads the file: its sentence and its place in the list were the old file\'s',async()=>{
 const f=fixture({structured:citingPaper()});await f.open();
 const reply=citeReplies(f,'It is cited for the survey of defence systems (Introduction, p. 3).');f.aiReplies.push(reply,reply);
 const diag=await clickCitation(f,'ref:1','[1]');
 const card=f.doc.querySelector('.sc-cite-card');assert.equal(card.hidden,false,'open');
 reloadFile(f);await f.sync();
 assert.equal(card.hidden,true,'closed with the reload');
 diag.release();f.stop();
});

test('a selection popup Zotero keeps on screen through a reload opens its card without the old place: the words are used, it says why, and nothing is saved where the page used to be',async()=>{
 const f=fixture();await f.sync();
 const a=withAnnotations(f);
 const made=popupFor(f);
 // Pages taken out: Zotero keeps the popup on screen, and it is pressed before the panel's next look.
 reloadFile(f);
 f.aiReplies.push('It is the headline result (Results, p. 4).');
 doKind(f,made,'explain');await settle(40);
 const card=cardOf(f);
 assert.equal(card.hidden,false,'the card opens');assert.equal(aiBodies(f).length,1,'and answers about the words');
 assert.ok(card.querySelector('.sc-ra-inline-note').textContent.startsWith(PLACE_GONE_EN),'it says its place went');
 assert.equal(f.byText(SAVE_ANNOTATION,card),undefined,'and offers no saving at it');
 f.press(made[1].querySelector('[data-tool="comment"]'));await settle(20);
 assert.equal(card.querySelector('.sc-ra-inline-note').textContent,PLACE_GONE_EN,'주석 달기 from it says so at once');
 typeInCard(f,'Mine.');f.press(cardOf(f).querySelector('.sc-ra-send'));await settle(20);
 assert.deepEqual(a.saved,[],'nothing saved');assert.equal(cardOf(f).querySelector('.sc-ra-input').textContent,'Mine.','the words are kept');
 f.stop();
});

test('a card whose place went with a reload keeps saying so when it answers again: the reason stays ahead of the line under the answer',async()=>{
 const f=fixture();await f.sync();
 f.aiReplies.push('It is the headline result (Results, p. 4).');
 doKind(f,popupFor(f),'explain');await settle(40);
 reloadFile(f);await f.sync();
 const line=()=>cardOf(f).querySelector('.sc-ra-inline-note').textContent;
 assert.ok(line().startsWith(PLACE_GONE_EN),'said');
 typeInCard(f,'Why 95 C?');f.aiReplies.push('PCR denatures at 95 C.');
 f.press(cardOf(f).querySelector('.sc-ra-send'));await settle(40);
 assert.ok(line().startsWith(PLACE_GONE_EN),'still said after the next answer: '+line());
 assert.ok(line().length>PLACE_GONE_EN.length,'and who answered is said after it: '+line());
 f.stop();
});

test('핵심 문장 표시하기 stopped by a reload after some were written says how many: those stay, and nothing more is written at the old file\'s places',async()=>{
 const f=fixture({structured:longPaper()});await f.open();await goTab(f,'marks');
 const a=withAnnotations(f),pane=paneOf(f,'marks'),status=()=>pane.querySelector('.sc-st-auto [role="status"]').textContent;
 const save=f.Z.Annotations.saveFromJSON;let release=null;
 f.Z.Annotations.saveFromJSON=async(target,json)=>{const out=await save(target,json);if(!release)await new Promise(r=>{release=r;});return out;};
 f.aiReplies.push('1 new\n4 method\n7 result');
 f.press(f.byText('Highlight key sentences',pane));await settle(40);
 assert.equal(a.saved.length,1,'the first is written');assert.equal(typeof release,'function');
 reloadFile(f);release();await settle(40);
 assert.equal(a.saved.length,1,'nothing more at the old file\'s places');
 assert.equal(status(),'The file was opened again, so this stopped. 1 highlights had been marked by then.');
 f.stop();
});

test('the car audio a reload interrupts before it is sent stops with the reason: nothing of the old file\'s text is sent',async()=>{
 const f=fixture({bridge:true,holdTimers:true});await f.open();
 f.press(f.panel().querySelector('[data-tab="listen"]'));await settle();
 // The bridge's voices, asked when the tab came up, are old by the press: asked again, slowly.
 const realNow=Date.now;Date.now=()=>realNow()+24*3600e3;
 try{
  const req=f.http.request;let held=null;
  f.http.request=(m,u,o)=>/\/v1\/audio\/voices$/.test(u)&&!held?new Promise(r=>{held=()=>r(req.call(f.http,m,u,o));}):req.call(f.http,m,u,o);
  f.press(f.panel().querySelector('.sc-ra-bake .sc-ra-primary'));await settle();
  assert.equal(typeof held,'function','asking the bridge for its voices');
  reloadFile(f);held();await settle(20);
  assert.equal(f.requests.filter(r=>/\/v1\/audio\/book$/.test(r.url)&&r.method==='POST').length,0,'nothing sent');
  assert.equal(f.panel().querySelector('.sc-ra-bake-note').textContent,RELOADED_EN.bake);
 }finally{Date.now=realNow;}
 f.stop();
});

test('a citation card waited for does not come after a press elsewhere in the window or in the other pane of a split either; with nothing pressed it comes',async()=>{
 const SCmod=globalThis.CustomStyleCiteCard||require('../src/cite-card.js');
 const real=SCmod.create,hooks=[];
 SCmod.create=ctx=>{const inst=real(ctx);return Object.assign({},inst,{hookZoteroCitations:(session,view,fn)=>{hooks.push({session,view,fn});return ()=>{};}});};
 try{
  const f=fixture({structured:citingPaper(),holdTimers:true});await f.open();
  const session=f.sessionOf(),card=()=>f.doc.querySelector('.sc-cite-card'),shown=()=>!!card()&&!card().hidden;
  const reply=citeReplies(f,'It is cited for the survey of defence systems (Introduction, p. 3).');for(let i=0;i<4;i++)f.aiReplies.push(reply);
  const first=hooks[0];assert.ok(first,'the first pane\'s links are the panel\'s');
  const other=emptyViewDoc();f.core._secondaryView={_iframeWindow:{document:other.doc}};await f.sync();
  let held=[];
  const open=()=>{f.Z.SDT={async getReader(){return {materialize:async()=>CITING_SDT};}};const list=held;held=[];for(const r of list)r();};
  const waiting=()=>{session.sdtData=null;session.sdtPromise=null;session.sdtState=undefined;held=[];
   f.Z.SDT={async getReader(){await new Promise(r=>{held.push(r);});return {materialize:async()=>CITING_SDT};}};};
  const click=async()=>{first.fn(ZOTERO_CITE_CLICK);await settle(20);};
  waiting();await click();
  assert.equal(held.length,1,'waiting for the sentence');assert.equal(shown(),false);
  f.doc.body.dispatchEvent(new f.win.Event('pointerdown',{bubbles:true}));
  open();await settle(40);
  assert.equal(shown(),false,'a press elsewhere in the window: no card');assert.equal(aiBodies(f).length,0,'and nothing asked');
  waiting();await click();
  other.doc.querySelector('.page').dispatchEvent(new other.win.Event('pointerdown',{bubbles:true}));
  open();await settle(40);
  assert.equal(shown(),false,'a press in the other pane: no card');assert.equal(aiBodies(f).length,0);
  waiting();await click();open();await settle(60);
  assert.equal(shown(),true,'nothing pressed: the card comes');assert.equal(aiBodies(f).length,1);
  f.stop();
 }finally{SCmod.create=real;}
});

/* pdf.js pages with text, as the extraction reads them; `held` answers only when let go. */
const textPage=()=>({view:[0,0,612,792],rotate:0,getViewport:()=>({width:612,height:792,rotation:0,scale:1,transform:[1,0,0,-1,0,792]}),
 async getTextContent(){return {items:[{str:'Abstract',transform:[11,0,0,11,72,700],width:50,height:11,fontName:'f1'},{str:'We study polymerases. They are useful.',transform:[10,0,0,10,72,680],width:200,height:10,fontName:'f2'}],styles:{f1:{fontFamily:'sans-serif'},f2:{fontFamily:'serif'}}};},
 async getOperatorList(){return {};},commonObjs:{get:()=>{throw new Error('not loaded');}}});
const heldTextPdf=(numPages,held)=>{
 const out={release:null};
 out.pdf={numPages,getPage:async n=>{const page=textPage();if(n===held){const get=page.getTextContent;page.getTextContent=()=>new Promise(r=>{out.release=()=>r(get.call(page));});}return page;}};
 return out;
};

test('a read of the text that ends after Zotero reloads the file leaves nothing behind: not its progress, not its text in the cache',async()=>{
 const io=memoryIO();const f=fixture({io,structCache:false});
 const a=heldTextPdf(2,2);f.core._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:a.pdf};
 await f.open();f.press(f.byText('Read body only'));await settle(40);
 const session=f.sessionOf(),cache=()=>io.files.get(f.folder+'1-ATT.struct.json');
 assert.equal(typeof a.release,'function','the old file\'s second page is being read');assert.deepEqual(session.extracting,{i:1,n:2});
 // Pages taken out: Zotero writes the file again and reloads it. The new file's last page is read slowly too.
 const stat=io.stat;io.stat=async p=>p==='/lib/ATT.pdf'?{size:2222,lastModified:9}:stat(p);
 reloadFile(f);const b=heldTextPdf(3,3);f.core._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:b.pdf};
 await f.sync();await settle(40);
 assert.equal(typeof b.release,'function','the new file is read');assert.deepEqual(session.extracting,{i:2,n:3},'and its progress shows');
 a.release();await settle(40);
 assert.deepEqual(session.extracting,{i:2,n:3},'the old read ending changes nothing of it');
 assert.equal(cache(),undefined,'and keeps nothing');
 // The extraction rests a moment every third page (sleepIn), on a real timer.
 b.release();await new Promise(r=>setTimeout(r,30));await settle(40);
 assert.equal(session.extracting,null,'read');
 const kept=JSON.parse(cache());
 assert.equal(kept.sig,'2222:9');assert.equal(kept.structured.stats.pages,3,'the new file\'s text is kept');
 f.stop();
});

/* Pages whose text is only a caption, for the scan of the pages at the back (recoverBackPageCaptions). */
const FIG2_CAPTION='Figure 2. Melting curves of the thermostable variants across thirty cycles.';
const captionPdf=({caption=null,hold=null}={})=>({numPages:10,getPage:async n=>{
 const text=n===10&&caption?caption:'';
 const page={view:[0,0,612,792],rotate:0,async getTextContent(){return {items:text?[{str:text}]:[]};}};
 if(n===10&&hold){const get=page.getTextContent;page.getTextContent=()=>new Promise(r=>{hold.release=()=>r(get.call(page));});}
 return page;
}});
const labels=session=>(session.figItems||[]).map(x=>x.label);

test('captions read from the back pages of the file before a reload are not added to the new file\'s lists',async()=>{
 // Premise: read to the end, the old file's last page gives Figure 2, which the structure does not have.
 const g=fixture();g.core._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:captionPdf({caption:FIG2_CAPTION})};
 await g.open();await goTab(g,'cites');await settle(60);
 assert.deepEqual(labels(g.sessionOf()),['Figure 1','Figure 2'],'the scan of the back pages finds Figure 2');
 g.stop();
 const hold={release:null};
 const f=fixture();f.core._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:captionPdf({caption:FIG2_CAPTION,hold})};
 await f.open();await goTab(f,'cites');await settle(60);
 assert.equal(typeof hold.release,'function','the old file\'s last page is being read');
 // Pages taken out: the new file has no Figure 2.
 reloadFile(f);f.core._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:captionPdf()};
 await f.sync();await settle(60);
 const session=f.sessionOf();
 assert.equal(session.figuresReady,true,'the new file\'s lists are in');assert.deepEqual(labels(session),['Figure 1']);
 hold.release();await settle(40);
 assert.deepEqual(labels(session),['Figure 1'],'the old file\'s Figure 2 is not added');
 f.stop();
});

test('a reload Zotero makes while the figure lists are read is seen before the pages at the back are read',async()=>{
 const f=fixture();f.core._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:captionPdf()};
 // The text is read slowly from the start.
 const read=f.fileIO.readUTF8;let release=null;
 f.fileIO.readUTF8=p=>/struct/.test(p)&&!release?new Promise(r=>{release=()=>{f.fileIO.readUTF8=read;r(read(p));};}):read(p);
 await f.sync();
 const session=f.sessionOf();
 await f.open();await goTab(f,'cites');await settle(20);
 assert.equal(typeof release,'function','the lists wait on the text');
 const gen=session.fileGen||0;
 // Pages taken out, and the panel has not looked yet. The new file's last page has a caption.
 reloadFile(f);
 const fresh=captionPdf({caption:FIG2_CAPTION}),getPage=fresh.getPage;let lastReads=0;
 fresh.getPage=async n=>{if(n===10)lastReads++;return getPage(n);};
 f.core._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:fresh};
 release();await settle(40);
 assert.equal(session.fileGen,gen+1,'seen before the pages are read: the new file\'s pages are not read into the old file\'s lists');
 await settle(40);
 assert.deepEqual(labels(session),['Figure 1','Figure 2'],'the new file\'s own lists have its caption');
 assert.equal(lastReads,1,'its last page read once, for those lists: the old read stops at the reload instead of reading the new file');
 f.stop();
});

test('a figure page being drawn when Zotero reloads the file is not drawn from the old file: not once its page comes, not once it is drawn',async()=>{
 const fig=(n,page,text)=>({kind:'figure',label:'Figure '+n,text:'Figure '+n+'. '+text,page});
 for(const stage of ['page','render']){
  const three=paper();three.captions=[...three.captions,fig(2,3,'Melting curves of the variants.'),fig(3,5,'Yield against cycle time.')];
  const f=fixture({structured:three});const log=fakeCanvases(f);
  const holds=[];let rendered=0,holding=false;
  const wait=()=>new Promise(r=>holds.push(r));
  const oldPage={view:[0,0,500,700],rotate:0,getViewport:({scale})=>({width:500*scale,height:700*scale}),getTextContent:async()=>({items:[]}),render:()=>{rendered++;return {promise:stage==='render'&&holding?wait():Promise.resolve()};}};
  f.core._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:{numPages:10,getPage:async()=>{if(stage==='page'&&holding)await wait();return oldPage;}}};
  await f.sync();
  f.press(f.container.querySelectorAll('button')[2]);await settle(60);
  const session=f.sessionOf();assert.ok(session.figHeld,'the lists are in and a figure is shown');
  // Another figure's page, not drawn yet (the drawn pages are let go), is being drawn when the file is reloaded.
  session.pageCanvasCache.clear();holding=true;
  f.press(session.fig.next.disabled?session.fig.prev:session.fig.next);await settle(20);
  assert.ok(holds.length>0,stage+': a page of the old file is being drawn');
  const before=rendered;
  reloadFile(f);drawablePdf(f);await f.sync();await settle(40);
  log.length=0;
  for(const r of holds.splice(0))r();
  await settle(40);
  if(stage==='page')assert.equal(rendered,before,'the old file\'s page is not drawn once it comes');
  const old=log.filter(l=>l[0]==='draw'&&l[1]>0&&l[2]>0&&Math.abs(l[1]/l[2]-500/700)<0.01);
  assert.deepEqual(old,[],stage+': nothing of the old file\'s page is shown');
  f.stop();
 }
});
test('a figure picked on the rail after Zotero reloads the file, before the panel\'s next look, is not cut from the new file at the old figure\'s place: not from an old card, nor by stepping to the next figure',async()=>{
 const fig=(n,page,text)=>({kind:'figure',label:'Figure '+n,text:'Figure '+n+'. '+text,page});
 for(const how of ['card','step']){
  const three=paper();three.captions=[...three.captions,fig(2,3,'Melting curves of the variants.'),fig(3,5,'Yield against cycle time.')];
  const f=fixture({structured:three});fakeCanvases(f);drawablePdf(f);await f.sync();
  f.press(f.container.querySelectorAll('button')[2]);await settle(40);
  const rail=f.doc.querySelector('.sc-fig'),session=f.sessionOf();assert.equal(rail.hidden,false);
  // The new file's lists are read slowly; its pages are counted as they are drawn.
  const read=f.fileIO.readUTF8;let release=null;
  f.fileIO.readUTF8=p=>/struct/.test(p)&&!release?new Promise(r=>{release=()=>{f.fileIO.readUTF8=read;r(read(p));};}):read(p);
  reloadFile(f);let drawn=0;
  f.core._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:{numPages:10,getPage:async()=>({view:[0,0,612,792],rotate:0,getViewport:({scale})=>({width:612*scale,height:792*scale}),render:()=>{drawn++;return {promise:Promise.resolve()};}})}};
  // An old card is guarded by its own look; stepping to the next figure is not, and the drawing looks first.
  if(how==='card')f.press(rail.querySelector('.sc-thumb .sc-thumb-title'));
  else f.press(session.fig.next.disabled?session.fig.prev:session.fig.next);
  await settle(40);
  assert.equal(drawn,0,how+': nothing is drawn from the new file for the old list');
  assert.equal(typeof release,'function',how+': the new file\'s lists are being read');release();await settle(60);
  assert.ok(drawn>0,how+': once they are in, the figure is drawn from the new file');
  f.stop();
 }
});
test('a page turned in Zotero (a reload, the file as long as before) keeps the open card\'s place: it is still offered for saving where the figure is',withToolCtx(async made=>{
 const f=fixture();await f.sync();
 fakeCanvases(f);pageThreeOnScreen(f);drawablePdf(f);
 f.core._primaryView._iframeWindow.PDFViewerApplication.pdfViewer={getPageView:()=>({viewport:{width:612,height:792,transform:[1,0,0,-1,0,792]}})};
 const page3=f.viewDoc.querySelector('.page[data-page-number="3"]'),wrap=f.viewDoc.createElement('div');wrap.setAttribute('class','canvasWrapper');page3.appendChild(wrap);
 const drawn=f.viewDoc.createElement('canvas');drawn.width=612;drawn.height=792;wrap.appendChild(drawn);
 sdtFor(f);
 const ctx=made.at(-1),session=f.sessionOf();
 const fig=(await ctx.sdt(session)).figures.find(x=>x.kind==='figure');
 f.aiReplies.push('A dose–response curve (Results, p. 3).');
 ctx.onExplain(session,fig,'primary');await settle(60);
 const card=cardOf(f),save=()=>card.querySelector('[data-writes="library"]');
 assert.ok(save(),'answered: it can be saved where the figure is');
 const next=emptyViewDoc();f.core._primaryView={_iframeWindow:{document:next.doc}};
 drawablePdf(f);f.core._primaryView._iframeWindow.PDFViewerApplication.pdfViewer={getPageView:()=>({viewport:{width:612,height:792,transform:[1,0,0,-1,0,792]}})};
 assert.equal(ctx.sdtNow(session),null,'the structure is read again (the page is drawn turned)');
 assert.ok(save(),'the place holds: a turned page keeps its own space');
 assert.doesNotMatch(card.textContent,/opened again/);
 f.stop();
}));

test('kept explanations and a popup Zotero kept on screen: a page turned keeps their places and pages, so 주석 달기 from the popup still saves there; pages taken out let them go',async()=>{
 for(const turned of [true,false]){
  const f=fixture();await f.sync();
  const a=withAnnotations(f);
  f.aiReplies.push('An explanation of M7.');
  f.press(popupFor(f)[0].querySelector('[data-kind="explain"]'));await settle(60);
  const kept=()=>(f.sessionOf().data.ex||[])[0];
  assert.ok(kept()&&kept().position&&kept().page===4,'kept with its place and page');
  const popup=popupFor(f);
  reloadFile(f,{turned});await f.sync();await settle(20);
  if(turned)assert.ok(kept().position&&kept().page===4,'turned: the kept explanation keeps them');
  else{assert.equal(kept().position,null);assert.equal(kept().page,null,'taken out: its place and its page go');}
  f.press(popup[1].querySelector('[data-tool="comment"]'));await settle(20);
  assert.equal(cardOf(f).querySelector('.sc-ra-inline-where').textContent,turned?'p. 4':'',turned?'the page shown':'no page, the old one being another page now');
  typeInCard(f,'Compare with the wild type.');
  f.press(cardOf(f).querySelector('.sc-ra-send'));await settle(30);
  assert.equal(a.saved.length,turned?1:0,turned?'saved where the selection is':'refused');
  if(turned)assert.deepEqual(a.saved[0].position,M7.position);
  f.stop();
 }
});

test('a save pressed while Zotero\'s reloaded file is still opening waits to know whether pages were taken out: as many pages, it saves at its place; fewer, it is refused',async()=>{
 for(const pages of [10,9]){
  const f=fixture();await f.sync();
  const a=withAnnotations(f);
  f.aiReplies.push('An explanation of M7.');
  f.press(popupFor(f)[0].querySelector('[data-kind="explain"]'));await settle(60);
  const card=cardOf(f),save=card.querySelector('[data-writes="library"]');assert.ok(save);
  // The new view: pdf.js has not opened the file yet.
  const app={pdfDocument:null};f.core._primaryView={_iframeWindow:{document:emptyViewDoc().doc,PDFViewerApplication:app}};
  await f.sync();await settle(10);
  assert.ok(f.sessionOf().placesPending,'not known yet');
  f.press(save);await settle(20);
  assert.equal(a.saved.length,0,'the save waits');
  app.pdfDocument={numPages:pages,getPage:async()=>({view:[0,0,612,792],rotate:0,getViewport:()=>({width:612,height:792}),getTextContent:async()=>({items:[]})})};
  await new Promise(r=>setTimeout(r,320));await settle(20);
  assert.equal(f.sessionOf().placesPending,null,'known');
  if(pages===10)assert.equal(a.saved.length,1,'as many pages: saved at its place');
  else{assert.equal(a.saved.length,0,'fewer: refused');assert.match(card.textContent,/can no longer be saved as an annotation/);}
  f.stop();
 }
});

test('a comment refused after pages were taken out keeps its words for the next 주석 달기 on the file as it is now, where it saves',async()=>{
 const f=fixture();await f.sync();
 const a=withAnnotations(f);
 f.press(popupFor(f)[1].querySelector('[data-tool="comment"]'));await settle(20);
 typeInCard(f,'Compare with the wild type.');
 reloadFile(f);await f.sync();await settle(20);
 const card=cardOf(f),input=()=>card.querySelector('.sc-ra-input');
 f.press(card.querySelector('.sc-ra-send'));await settle(20);
 assert.equal(a.saved.length,0,'refused at the old place');assert.equal(input().textContent,'Compare with the wild type.','the words are kept');
 f.press(popupFor(f)[1].querySelector('[data-tool="comment"]'));await settle(20);
 assert.equal(input().textContent,'Compare with the wild type.','selected again on the new file: the words come along');
 f.press(card.querySelector('.sc-ra-send'));await settle(30);
 assert.equal(a.saved.length,1,'and are saved there');
 f.stop();
});

test('a card whose place went with pages taken out says so ahead of what its line said: the translator of a translation stays readable',async()=>{
 const f=fixture({prefs:{deeplApiKey:'abc:fx'}});await f.sync();
 f.press(popupFor(f)[0].querySelector('[data-kind="translate"]'));await settle(60);
 const note=()=>cardOf(f).querySelector('.sc-ra-inline-note').textContent;
 const said=note();assert.match(said,/DeepL/,'the translator is named');
 reloadFile(f);await f.sync();await settle(20);
 assert.equal(note(),PLACE_GONE_EN+' '+said);
 assert.equal(cardOf(f).querySelector('.sc-ra-inline-where').textContent,'','and the old page is no longer shown');
 f.stop();
});

test('여기서부터 듣기 in a popup Zotero kept through a reload: after pages were taken out it asks for the words to be selected again; after a page was turned it reads from there',async()=>{
 for(const turned of [false,true]){
  const f=fixture();await f.sync();
  const listen=popupFor(f)[2];assert.equal(labelOf(listen),'Listen from here');
  reloadFile(f,{turned});await f.sync();await settle(20);
  const at=f.synth.log.length;
  f.press(listen);await settle(60);
  const said=f.synth.log.slice(at).filter(l=>l[0]==='speak').map(l=>l[1]);
  if(turned)assert.match(said[0]||'',/Variant M7/,'turned: read from the selection');
  else{
   assert.deepEqual(said,[],'taken out: nothing is read from the old page');
   assert.match(f.panel().querySelector('.sc-ra-status').textContent,/Select the text again/,'the panel says why');
  }
  f.stop();
 }
});

test('AI에게 묻기 in a popup Zotero kept through pages taken out names no page: the old one is another page now',async()=>{
 const f=fixture();await f.sync();
 const ask=popupFor(f)[1].querySelector('.sc-ra-selection-ask');
 reloadFile(f);await f.sync();await settle(20);
 f.aiReplies.push('It is the main result.');
 f.press(ask);await settle(40);
 const body=f.requests.filter(r=>r.body).at(-1).body;
 assert.match(body.messages[0].content,/Variant M7 retained 80 percent activity/,'the words are asked about');
 assert.doesNotMatch(body.messages[0].content,/selected this on p\. 4/,'with no page');
 f.stop();
});

test('a sentence of the list pressed after Zotero reloads the file, the player at rest, plays nothing and says why: its sentence is the old file\'s',async()=>{
 const f=fixture();await f.open();
 f.press(f.byText('Read body only'));await settle(40);
 const p=f.sessionOf().player;p.stop();await settle(10);
 assert.equal(p.state().status,'idle');
 const sentence=f.panel().querySelectorAll('.sc-ra-sentence')[1];assert.ok(sentence,'the list is there');
 reloadFile(f);const at=f.synth.log.length;
 f.press(sentence);await settle(40);
 assert.equal(f.sessionOf().player,null);assert.ok(!f.synth.log.slice(at).some(l=>l[0]==='speak'),'nothing is read');
 assert.equal(f.panel().querySelector('.sc-ra-status').textContent,RELOADED_EN.read);
 f.stop();
});

test('the next sentence asked for after Zotero reloads the file, before the panel\'s next look, moves nothing: no player of the new file parked at its start, and the place kept for 이어서 듣기 stays',async()=>{
 const f=fixture();await f.open();
 f.press(f.byText('Read body only'));await settle(20);f.synth.begin();f.synth.finish();f.synth.begin();await settle();
 const session=f.sessionOf(),first=session.player;assert.equal(first.state().status,'playing');
 const kept={...session.data.position};assert.match(kept.sig,/^Kinetics/);
 reloadFile(f,{turned:true});
 keyDown(f,f.doc.body,'KeyL');await settle(40);
 assert.equal(first.destroyed,true);assert.equal(session.player,null,'nothing parked at the start');
 assert.equal(session.data.position.sig,kept.sig);assert.equal(session.data.position.index,kept.index,'the place kept is where it was');
 f.stop();
});

test('이어서 듣기 after pages were taken out before its sentence finds the sentence by its words: not by its page, nor by its count of sentences',async()=>{
 const io=memoryIO();
 const f=fixture({io});await f.open();f.press(f.byText('Read body only'));await settle(20);f.synth.begin();f.synth.finish();f.synth.begin();await settle();
 await new Promise(r=>setTimeout(r,900));f.stop();await settle(20);
 // As the kept place reads once a page before it was taken out: its sentence on another page, two sentences earlier.
 const name=f.folder+'1-ATT.state.json',state=JSON.parse(io.files.get(name)),pos=state.position;
 assert.match(pos.sig,/^Kinetics were measured/);
 state.position={...pos,sig:pos.sig.slice(0,pos.sig.lastIndexOf('|'))+'|7',index:pos.index+2,page:null};io.files.set(name,JSON.stringify(state));
 const g=fixture({io});await g.open();await settle(10);
 const resume=g.panel().querySelector('.sc-ra-more .sc-ra-link');assert.equal(resume.hidden,false);
 assert.doesNotMatch(resume.textContent,/p\./,'no page: the one it had is another page now');
 g.press(resume);await settle(20);
 assert.equal(g.synth.log.filter(l=>l[0]==='speak').at(-1)[1],'Kinetics were measured at 72 degrees Celsius.');
 g.stop();
});

test('the figure rail after Zotero reloads the file shows nothing of the old lists while the new ones are read: its cards go, a press on one does nothing, and a figure enlarged closes',async()=>{
 const f=fixture();fakeCanvases(f);drawablePdf(f);await f.sync();
 f.press(f.container.querySelectorAll('button')[2]);await settle(40);
 const rail=f.doc.querySelector('.sc-fig'),cards=[...rail.querySelectorAll('.sc-thumb')];assert.ok(cards.length>0);
 // The references and the outline have been shown: their lists are in the rail, on tabs not showing now.
 for(const tab of ['refs','outline','figures']){f.press(rail.querySelector(`[data-fig-tab="${tab}"]`));await settle(10);}
 assert.ok(rail.querySelector('[data-fig-pane="refs"] .sc-ref-card')&&rail.querySelector('[data-fig-pane="outline"] .sc-outline-item'));
 f.press(cards[0].querySelector('.sc-thumb-stage'));await settle(20);
 const lb=f.doc.querySelector('.sc-lb');assert.equal(lb.hidden,false,'a figure enlarged');
 const read=f.fileIO.readUTF8;let release=null;
 f.fileIO.readUTF8=p=>/struct/.test(p)&&!release?new Promise(r=>{release=()=>{f.fileIO.readUTF8=read;r(read(p));};}):read(p);
 const old=cards[0].querySelector('.sc-thumb-title');
 reloadFile(f);drawablePdf(f);await f.sync();await settle(20);
 assert.equal(lb.hidden,true,'the figure enlarged closes');
 assert.equal(rail.querySelectorAll('.sc-thumb').length,0,'the old cards go');
 assert.equal(rail.querySelectorAll('.sc-ref-card, .sc-outline-item').length,0,'and the old references and outline, on the tabs not showing too');
 assert.match(rail.textContent,/Finding the figures and tables again in the new file/);
 f.press(old);await settle(20);
 assert.equal(f.sessionOf().figHeld,null,'a press on an old card does nothing');
 assert.equal(typeof release,'function');release();await settle(60);
 assert.ok(rail.querySelectorAll('.sc-thumb').length>0,'the new file\'s cards are in');
 assert.doesNotMatch(rail.textContent,/Finding the figures and tables again/);
 f.stop();
});

test('the figure cards\' pictures are drawn from the new file after a reload, even while one of the old file\'s pages never finishes drawing',async()=>{
 const f=fixture();fakeCanvases(f);
 f.core._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:{numPages:10,getPage:async()=>({view:[0,0,612,792],rotate:0,getViewport:({scale})=>({width:612*scale,height:792*scale}),render:()=>({promise:new Promise(()=>{})})})}};
 await f.sync();
 f.press(f.container.querySelectorAll('button')[2]);await settle(60);
 assert.equal(f.sessionOf().thumbBusy,true,'a picture of the old file is being drawn, and never will be');
 reloadFile(f);drawablePdf(f);await f.sync();await settle(80);
 const imgs=[...f.doc.querySelectorAll('.sc-fig .sc-thumb-img')];
 assert.ok(imgs.length>0);assert.ok(imgs.every(i=>!i.hidden),'every card has its picture');
 f.stop();
});

test('a figure card shows the figure alone, cut out of its page where Zotero\'s map of the paper puts it, and its caption to be read: its title in bold without the name the card shows, a long one folded under 더 보기 while the fold hides some of it; a figure the map says nothing of is drawn whole',async()=>{
 const LONG='Figure 1 | Protein requirements for MANTIS. a, Domain map of MtsA and MtsB with the ATPase motifs marked. b, Plaque assays of phage T4 on cells carrying each variant, in three replicates. c, Growth after infection at a multiplicity of 0.1, the mean and spread of three cultures.';
 const structured={...paper(),captions:[{kind:'figure',label:'Figure 1',text:LONG,page:4},{kind:'figure',label:'Figure 2',text:'Figure 2 | Inverted repeats stimulate restriction.',page:6}]};
 const f=fixture({structured});const log=fakeCanvases(f);drawablePdf(f);
 await f.sync();
 // Zotero's map: Figure 1's box on its page (from 0, as the map counts), in PDF points from the foot; nothing of Figure 2.
 f.sessionOf().sdtData={figures:[{page:4,kind:'figure',label:'Figure 1',rect:[72,430,540,700]}]};
 // The reader's ResizeObserver, told by hand when a caption's size changes.
 const watched=new Map();
 Object.defineProperty(f.win,'ResizeObserver',{configurable:true,writable:true,value:class{constructor(cb){this.cb=cb;}observe(n){watched.set(n,this);}unobserve(n){watched.delete(n);}disconnect(){for(const [n,o] of [...watched])if(o===this)watched.delete(n);}}});
 const sized=(n,client,scroll)=>{Object.defineProperty(n,'clientHeight',{configurable:true,value:client});Object.defineProperty(n,'scrollHeight',{configurable:true,value:scroll});const o=watched.get(n);if(o)o.cb([{target:n}]);};
 f.press(f.container.querySelectorAll('button')[2]);await settle(80);
 const rail=f.doc.querySelector('.sc-fig'),cards=[...rail.querySelectorAll('.sc-thumb')];
 assert.equal(cards.length,2);
 const cuts=log.filter(e=>e[0]==='draw'&&e.length===11);
 assert.ok(cuts.length>=1,'Figure 1 is cut out of its page');
 for(const [,w,h,sx,sy,sw,sh,dx,dy,dw,dh] of cuts){
  const near=(a,b,why)=>assert.ok(Math.abs(a-b)<0.01,why+': '+a.toFixed(3)+' against '+b.toFixed(3));
  near(sx/w,(72-6)/612,'from its left edge, a little room kept');near((sx+sw)/w,(540+6)/612,'to its right');
  near(sy/h,(792-706)/792,'from its top');near((sy+sh)/h,(792-424)/792,'to its foot');
  assert.deepEqual([dx,dy,dw,dh],[0,0,sw,sh],'and only that box is kept');
 }
 assert.ok(log.some(e=>e[0]==='draw'&&e.length===5&&Math.abs(e[1]/e[2]-612/792)<0.005&&e[1]>=440),'Figure 2, which the map says nothing of, is its page drawn whole');
 // The caption: its title in bold, without "Figure 1 |", which the card's name already says; folded when long.
 const [one,two]=cards,cap=one.querySelector('.sc-thumb-cap'),more=one.querySelector('.sc-cap-more');
 assert.equal(cap.querySelector('strong.sc-cap-lead').textContent,'Protein requirements for MANTIS.');
 assert.ok(cap.textContent.startsWith('Protein requirements for MANTIS. a, Domain map'),'the rest after it');
 assert.equal(cap.textContent.includes('Figure 1 |'),false);
 assert.equal(cap.getAttribute('data-long'),'true');assert.equal(cap.getAttribute('data-open'),'false');
 assert.equal(more.hidden,false);assert.equal(more.textContent,'Show more');assert.equal(more.getAttribute('data-safe'),'view');
 // Measured: where the rail is wide enough for all of it, nothing is folded away and 더 보기 goes; it comes back narrower.
 assert.ok(watched.has(cap),'its size is watched');
 sized(cap,97,97);assert.equal(more.hidden,true,'all of it shows');
 sized(cap,97,160);assert.equal(more.hidden,false,'some of it is folded away');
 sized(cap,0,0);assert.equal(more.hidden,false,'not laid out: as it was');
 f.press(more);await settle();
 assert.equal(cap.getAttribute('data-open'),'true');assert.equal(more.textContent,'Show less');assert.equal(more.getAttribute('aria-expanded'),'true');
 sized(cap,160,160);assert.equal(more.hidden,false,'open, 간략히 stays');
 f.press(more);await settle();
 assert.equal(cap.getAttribute('data-open'),'false');assert.equal(more.textContent,'Show more');
 assert.equal(two.querySelector('.sc-thumb-cap strong').textContent,'Inverted repeats stimulate restriction.');
 assert.equal(two.querySelector('.sc-cap-more').hidden,true,'a short one is shown whole');
 // The folded look is the style sheet's: a long caption shows its first lines until it is opened.
 assert.match(READER_CSS,/\.sc-thumb-cap\[data-long="true"\]\[data-open="false"\]\{[^}]*-webkit-line-clamp/);
 // The cards drawn again (a search) let the old captions go and watch the new ones; the panel's end lets all go.
 const search=rail.querySelector('.sc-fig-search');search.value='Inverted';search.dispatchEvent(new f.win.Event('input',{bubbles:true}));await new Promise(r=>setTimeout(r,150));await settle(20);
 assert.equal(watched.has(cap),false,'the old card\'s caption is let go');
 assert.equal(rail.querySelectorAll('.sc-thumb').length,1);
 f.stop();
 assert.equal([...watched.keys()].some(n=>n.classList&&n.classList.contains('sc-thumb-cap')),false,'nothing is watched once the reader closes');
});

test('a summary made before Zotero took pages out of the file is let go when the paper is opened next; a page turned keeps it',async()=>{
 for(const turned of [false,true]){
  const io=memoryIO();const f=fixture({io});await f.open();
  f.aiReplies.push('## Summary\nMethods on p. 3.');
  f.press(f.byText('Make summary'));await settle(40);
  assert.equal(Object.keys(f.sessionOf().data.summary).length,1,'made');
  rewriteFile(f,io);reloadFile(f,{turned});await f.sync();await settle(40);
  assert.equal(Object.keys(f.sessionOf().data.summary).length,1,'still shown while the paper is open');
  await new Promise(r=>setTimeout(r,900));
  f.stop();
  const g=fixture({io,structCache:false});await g.open();await settle(20);
  assert.equal(Object.keys(g.sessionOf().data.summary).length,turned?1:0,turned?'turned: it still holds':'taken out: it named the old pages');
  g.stop();
 }
});

test('the conversation kept across pages taken out starts, on the next opening, from the first question asked after them, however close in time; the questions before go with their answers',async()=>{
 // Asked after the panel's next look at the file, or before it.
 for(const looked of [true,false]){
  const io=memoryIO();const f=fixture({io});await f.open();
  f.aiReplies.push('Before.');typeText(f,'Asked before?');f.press(f.byText('Send'));await settle(30);
  rewriteFile(f,io);reloadFile(f);if(looked){await f.sync();await settle(20);}
  f.aiReplies.push('After.');typeText(f,'Asked after?');f.press(f.byText('Send'));await settle(30);await f.sync();await settle(20);
  assert.deepEqual(f.sessionOf().data.chat.map(m=>m.content),['Asked before?','Before.','Asked after?','After.'],'all of it is shown while the paper is open');
  await new Promise(r=>setTimeout(r,900));f.stop();await settle(20);
  const g=fixture({io,structCache:false});await g.open();await settle(20);
  assert.deepEqual(g.sessionOf().data.chat.map(m=>m.content),['Asked after?','After.'],'looked '+looked);
  g.stop();
 }
});

test('the place kept for 이어서 듣기 names no page once pages were taken out; a page turned keeps it',async()=>{
 for(const turned of [false,true]){
  const f=fixture();await f.open();
  f.press(f.byText('Read body only'));await settle(20);f.synth.begin();f.synth.finish();f.synth.begin();await settle();
  const session=f.sessionOf();assert.equal(session.data.position.page,3);
  reloadFile(f,{turned});await f.sync();await settle(20);
  assert.equal(session.data.position.page,turned?3:null);
  const resume=f.panel().querySelector('.sc-ra-more .sc-ra-link');assert.equal(resume.hidden,false,'offered');
  assert.equal(/p\. 3/.test(resume.textContent),turned,turned?'with its page':'with no page');
  f.stop();
 }
});

test('a comment sent while Zotero\'s reloaded file is still opening waits the same way: as many pages, it is saved at its place; fewer, it is refused and its words stay',async()=>{
 for(const pages of [10,9]){
  const f=fixture();await f.sync();
  const a=withAnnotations(f);
  f.press(popupFor(f)[1].querySelector('[data-tool="comment"]'));await settle(20);
  typeInCard(f,'Compare with the wild type.');
  const app={pdfDocument:null};f.core._primaryView={_iframeWindow:{document:emptyViewDoc().doc,PDFViewerApplication:app}};
  await f.sync();await settle(10);
  assert.ok(f.sessionOf().placesPending,'not known yet');
  f.press(cardOf(f).querySelector('.sc-ra-send'));await settle(20);
  assert.equal(a.saved.length,0,'the save waits');
  app.pdfDocument={numPages:pages,getPage:async()=>({view:[0,0,612,792],rotate:0,getViewport:()=>({width:612,height:792}),getTextContent:async()=>({items:[]})})};
  await new Promise(r=>setTimeout(r,320));await settle(20);
  if(pages===10){assert.equal(a.saved.length,1,'as many pages: saved at its place');assert.deepEqual(a.saved[0].position,M7.position);}
  else{assert.equal(a.saved.length,0,'fewer: refused');assert.equal(cardOf(f).querySelector('.sc-ra-input').textContent,'Compare with the wild type.','its words stay');}
  f.stop();
 }
});

test('a picture of the old file that finishes drawing after a reload ends its run there: it takes none of the new file\'s cards, and the new run stays marked as running',async()=>{
 const fig=(n,page,text)=>({kind:'figure',label:'Figure '+n,text:'Figure '+n+'. '+text,page});
 const three=paper();three.captions=[...three.captions,fig(2,3,'Melting curves of the variants.'),fig(3,5,'Yield against cycle time.')];
 const f=fixture({structured:three});fakeCanvases(f);
 const held=[];const page=()=>({view:[0,0,612,792],rotate:0,getViewport:({scale})=>({width:612*scale,height:792*scale})});
 f.core._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:{numPages:10,getPage:async()=>({...page(),render:()=>({promise:new Promise(r=>held.push(r))})})}};
 await f.sync();
 f.press(f.container.querySelectorAll('button')[2]);await settle(60);
 const session=f.sessionOf();
 assert.equal(session.thumbBusy,true);assert.ok(held.length>0,'an old page is being drawn');
 reloadFile(f);
 let renders=0;
 f.core._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:{numPages:9,getPage:async()=>({...page(),render:()=>{renders++;return {promise:new Promise(()=>{})};}})}};
 await f.sync();await settle(80);
 assert.ok(renders>0,'the new file\'s run draws');assert.ok(session.thumbQueue.length>0,'with cards still waiting');
 const before=renders;
 for(const r of held)r();await settle(80);
 assert.equal(renders,before,'the old run takes none of the new file\'s cards');
 assert.equal(session.thumbBusy,true,'and leaves the new run marked as running');
 f.stop();
});

test('an outline line of the old file pressed after Zotero reloads the file, before the panel\'s next look, jumps nowhere: the old lists go, to be read again from the new file',async()=>{
 const f=fixture();fakeCanvases(f);drawablePdf(f);await f.sync();
 f.press(f.container.querySelectorAll('button')[2]);await settle(40);
 const rail=f.doc.querySelector('.sc-fig');
 f.press(rail.querySelector('[data-fig-tab="outline"]'));await settle(10);
 const item=rail.querySelector('.sc-outline-item');assert.ok(item,'the outline is shown');
 const read=f.fileIO.readUTF8;let release=null;
 f.fileIO.readUTF8=p=>/struct/.test(p)&&!release?new Promise(r=>{release=()=>{f.fileIO.readUTF8=read;r(read(p));};}):read(p);
 reloadFile(f);drawablePdf(f);
 const navs=f.navs.length;
 f.press(item);await settle(20);
 assert.equal(f.navs.length,navs,'no jump to the old page number in the new file');
 assert.equal(rail.querySelectorAll('.sc-outline-item').length,0,'the old outline is gone');
 if(release)release();await settle(40);
 f.stop();
});

test('여기서부터 듣기 pressed while the reading goes on, after Zotero reloads the file before the panel\'s next look, stops the reading as every other press does; the next press reads from the selection in the new file',async()=>{
 const f=fixture();await f.open();
 const listen=popupFor(f)[2];
 const tb=f.container.querySelectorAll('button')[1];f.press(tb);await settle(40);
 const first=f.sessionOf().player;assert.equal(first.state().status,'playing');
 reloadFile(f,{turned:true});const at=f.synth.log.length;
 f.press(listen);await settle(40);
 assert.equal(first.destroyed,true);assert.equal(f.sessionOf().player,null,'stopped');
 assert.ok(!f.synth.log.slice(at).some(l=>l[0]==='speak'),'nothing is read');
 assert.equal(f.panel().querySelector('.sc-ra-status').textContent,RELOADED_EN.read);
 f.press(listen);await settle(60);
 assert.match(f.synth.log.slice(at).filter(l=>l[0]==='speak').map(l=>l[1])[0]||'',/Variant M7/,'the next press reads from the selection');
 f.stop();
});

test('pages taken out while the kept state is read as the paper opens: what the study tabs made goes the next time the paper is opened; a page turned keeps it',async()=>{
 for(const turned of [false,true]){
  const io=memoryIO();
  const ext=String(globalThis.StyleCustomPaperText&&globalThis.StyleCustomPaperText.VERSION||'1')+'.2';
  io.files.set('/data/style-custom-reader/1-ATT.state.json',JSON.stringify({v:1,fp:'1000:5|'+ext,summary:{k:{text:'## Summary\nOn p. 3.',at:1}},chat:[],tr:{}}));
  const read=io.readUTF8;let hold=null;
  io.readUTF8=p=>/state\.json$/.test(p)&&!hold?new Promise(r=>{hold=()=>r(read(p));}):read(p);
  const f=fixture({io});await f.sync();
  assert.equal(typeof hold,'function','the kept state is being read');
  rewriteFile(f,io);reloadFile(f,{turned});await f.sync();
  hold();await settle(40);
  assert.equal(Object.keys(f.sessionOf().data.summary).length,1,'shown while the paper is open');
  await new Promise(r=>setTimeout(r,900));f.stop();await settle(20);
  const g=fixture({io,structCache:false});await g.open();await settle(20);
  assert.equal(Object.keys(g.sessionOf().data.summary).length,turned?1:0,turned?'turned: kept':'taken out: let go');
  g.stop();
 }
});

/* The rail, the listening and the places after Zotero reloads the file. */
const pdfOf=(n,log=null)=>({numPages:n,getPage:async p=>{if(log)log.push(p);return {view:[0,0,612,792],rotate:0,getViewport:({scale=1}={})=>({width:612*scale,height:792*scale}),render:()=>({promise:Promise.resolve()}),getTextContent:async()=>({items:[]})};}});
const WAIT_EN='The file is being reopened. It will be saved once it is open…';
/* The text of what is showing under `node`: what is hidden is not read. */
const shownText=node=>{const parts=[];const walk=n=>{if(n.nodeType===1&&(n.hidden||n.hasAttribute('hidden')))return;if(n.nodeType===3)parts.push(n.textContent);for(const c of n.childNodes||[])walk(c);};walk(node);return parts.join(' ').replace(/\s+/g,' ').trim();};
/* The struct cache read held until release(): the new file's text is being read. */
const holdStructRead=io=>{const read=io.readUTF8,h={release:null};io.readUTF8=p=>/struct/.test(p)&&!h.release?new Promise(r=>{h.release=()=>{io.readUTF8=read;r(read(p));};}):read(p);return h;};

test('the figures pinned beside the paper are neither drawn nor enlarged while Zotero\'s reloaded file is read again: the drawer says so, and draws each at its page in the new file once it is found',async()=>{
 const io=memoryIO();
 const f=fixture({io});fakeCanvases(f);
 f.core._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:pdfOf(10)};
 await f.sync();
 f.press(f.container.querySelectorAll('button')[2]);await settle(40);
 const rail=f.doc.querySelector('.sc-fig'),session=f.sessionOf();
 assert.ok(session.figHeld,'a figure is shown');
 f.press(rail.querySelector('.sc-fig-active-actions button[aria-pressed]'));await settle(20);
 const pin=f.doc.querySelector('.sc-pin'),lb=f.doc.querySelector('.sc-lb');
 assert.equal(pin.hidden,false,'pinned beside the paper');
 const zoom=()=>[...pin.querySelectorAll('button')].find(b=>b.title==='Zoom modal'||b.getAttribute('aria-label')==='Zoom modal');
 // A page before the figure is taken out: Figure 1 is a page earlier in the new file, whose lists are read slowly.
 const moved=paper();moved.captions=[{kind:'figure',label:'Figure 1',text:'Figure 1. Residual activity after heat challenge.',page:1}];
 rewriteFile(f,io,moved);const held=holdStructRead(io);
 reloadFile(f);
 const drawn=[];f.core._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:pdfOf(9,drawn)};
 await f.sync();await settle(20);
 assert.equal(typeof held.release,'function','the new file\'s lists are being read');
 assert.equal(pin.querySelector('.sc-pin-cap').textContent,'Finding the figures and tables again in the new file…');
 assert.equal(pin.querySelector('.sc-pin-tab-go').title,'Figure 1','its tab names no page of the file before');
 f.press(zoom());await settle(30);
 assert.equal(lb.hidden,true,'not enlarged at the old page');
 f.press(pin.querySelector('.sc-pin-tab-go'));await settle(30);
 // The drawer resized meanwhile: it is drawn again at its new size, and still not from the old page.
 const resizer=pin.querySelector('.sc-pin-resizer'),ev=(type,props)=>Object.assign(new f.win.Event(type,{bubbles:true}),props);
 resizer.dispatchEvent(ev('pointerdown',{button:0,clientX:400,clientY:400,pointerId:7}));resizer.dispatchEvent(ev('pointerup',{pointerId:7}));await settle(30);
 assert.deepEqual(drawn,[],'nothing drawn from the new file at the old page');
 held.release();await settle(80);
 assert.deepEqual(session.pins.map(p=>[p.label,p.page]),[['Figure 1',2]],'found again, a page earlier');
 assert.equal(pin.querySelector('.sc-pin-cap').textContent,'Figure 1. Residual activity after heat challenge.');
 assert.ok(drawn.includes(2),'drawn from the new file: '+drawn.join(','));assert.equal(session.pinsStale,false);
 assert.equal(pin.querySelector('.sc-pin-tab-go').title,'Figure 1 · p.2');
 f.press(zoom());await settle(30);
 assert.equal(lb.hidden,false,'and enlarged again');
 f.stop();
});

test('the rail\'s way back to the page being read goes with pages taken out of the file, a press on it before the new file\'s length is known waits for it, and a page turned keeps it',async()=>{
 for(const how of ['out','pressed','turned']){
  const io=memoryIO();
  const f=fixture({io});fakeCanvases(f);drawablePdf(f);await f.sync();
  f.core._state.primaryViewStats.pageIndex=6;
  f.press(f.container.querySelectorAll('button')[2]);await settle(40);
  const rail=f.doc.querySelector('.sc-fig'),session=f.sessionOf();
  f.press(rail.querySelector('[data-fig-tab="outline"]'));await settle(10);
  f.press([...rail.querySelectorAll('.sc-outline-item')].find(b=>/Introduction/.test(b.textContent)));await settle(10);
  const bar=rail.querySelector('.sc-fig-return'),go=bar.querySelector('.sc-fig-return-go');
  assert.equal(bar.hidden,false);assert.match(bar.textContent,/Back to p\. 7/);
  rewriteFile(f,io);const n=f.navs.length;
  if(how==='pressed'){
   // A page taken out; the new view has not opened the file yet, and the panel has not looked: the press does.
   const app={pdfDocument:null};f.core._primaryView={_iframeWindow:{document:emptyViewDoc().doc,PDFViewerApplication:app}};
   f.press(go);await settle(10);
   assert.equal(f.navs.length,n,how+': nothing yet, the new file\'s length is not known');
   app.pdfDocument=pdfOf(9);
   await new Promise(r=>setTimeout(r,320));await settle(20);
   assert.equal(f.navs.length,n,how+': p. 7 is another page now, and is not gone to');
   assert.equal(bar.hidden,true,how);assert.equal(session.returnPage,null,how);
  }else if(how==='out'){
   reloadFile(f);drawablePdf(f);f.core._primaryView._iframeWindow.PDFViewerApplication.pdfDocument.numPages=9;
   await f.sync();await settle(20);
   assert.equal(bar.hidden,true,how+': the way back goes');assert.equal(session.returnPage,null,how);
  }else{
   reloadFile(f,{turned:true});drawablePdf(f);await f.sync();await settle(20);
   assert.equal(bar.hidden,false,how+': it stays');
   f.press(go);await settle(10);
   assert.equal(f.navs.at(-1).pageIndex,6,how+': and goes back to p. 7');
  }
  f.stop();
 }
});

test('each tab of the rail says its list is being found again while Zotero\'s reloaded file is read, pressed again or not, and shows the new list once read; a read that fails says nothing was found',async()=>{
 const NOTE={figures:'Finding the figures and tables again in the new file…',refs:'Finding the references again in the new file…',outline:'Finding the outline again in the new file…'};
 const NONE={figures:'No figure or table captions found in this paper',refs:'No references found in this paper',outline:'No outline headings found in this paper'};
 const AFTER={figures:/Figure 1/,refs:/Smith/,outline:/Methods/};
 for(const tab of ['figures','refs','outline']){
  const io=memoryIO();
  const f=fixture({io});fakeCanvases(f);drawablePdf(f);await f.sync();
  f.press(f.container.querySelectorAll('button')[2]);await settle(40);
  const rail=f.doc.querySelector('.sc-fig');
  f.press(rail.querySelector(`[data-fig-tab="${tab}"]`));await settle(10);
  const pane=rail.querySelector(`[data-fig-pane="${tab}"]`);
  rewriteFile(f,io);const held=holdStructRead(io);
  reloadFile(f);drawablePdf(f);await f.sync();await settle(20);
  assert.ok(shownText(pane).includes(NOTE[tab]),tab+': '+shownText(pane));
  assert.ok(!shownText(pane).includes(NONE[tab]),tab+': not said to be missing meanwhile');
  f.press(rail.querySelector(`[data-fig-tab="${tab}"]`));await settle(10);
  assert.ok(shownText(pane).includes(NOTE[tab]),tab+', pressed again: '+shownText(pane));
  assert.ok(!shownText(pane).includes(NONE[tab]),tab+', pressed again: not said to be missing meanwhile');
  held.release();await settle(80);
  assert.ok(!shownText(pane).includes(NOTE[tab]),tab+' once read: '+shownText(pane));assert.match(shownText(pane),AFTER[tab]);
  f.stop();
 }
 // A new file with no references: once read, the tab says so.
 {
  const io=memoryIO();
  const f=fixture({io});fakeCanvases(f);drawablePdf(f);await f.sync();
  f.press(f.container.querySelectorAll('button')[2]);await settle(40);
  const rail=f.doc.querySelector('.sc-fig');
  f.press(rail.querySelector('[data-fig-tab="refs"]'));await settle(10);
  const pane=rail.querySelector('[data-fig-pane="refs"]'),none=paper();none.references=[];
  rewriteFile(f,io,none);const held=holdStructRead(io);
  reloadFile(f);drawablePdf(f);await f.sync();await settle(20);
  assert.ok(shownText(pane).includes(NOTE.refs));
  held.release();await settle(80);
  assert.equal(shownText(pane),'No references found in this paper');
  f.stop();
 }
 // The new file gives no text at all: the read fails, and the rail says what it found.
 const io=memoryIO();
 const f=fixture({io});fakeCanvases(f);drawablePdf(f);await f.sync();
 f.press(f.container.querySelectorAll('button')[2]);await settle(40);
 const rail=f.doc.querySelector('.sc-fig'),pane=rail.querySelector('[data-fig-pane="figures"]');
 const stat=io.stat;io.stat=async p=>p==='/lib/ATT.pdf'?{size:2222,lastModified:9}:stat(p);
 f.Z.PDFWorker.getFullText=async()=>({text:''});
 reloadFile(f);f.core._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:{numPages:9,getPage:async()=>{throw new Error('no page');}}};
 await f.sync();await settle(200);
 assert.ok(!shownText(pane).includes(NOTE.figures),'not left finding: '+shownText(pane));
 assert.match(shownText(pane),/No figure or table captions found in this paper/);
 f.stop();
});

test('each window\'s speech keeps its own last speaker: a reader paused by another reader\'s ▶ in its own window clears and frees its queue when Zotero reloads its file, and its next ▶ is heard',async()=>{
 // Gecko's speechSynthesis, one per reader window: pause() holds the queue, resume() lets it go on.
 const geckoWindow=(name,log)=>{
  const s={queue:[],task:null,hold:false,voices:[{voiceURI:'v-en',name:'Samantha',lang:'en-US',localService:true,default:true}],
   getVoices(){return s.voices;},addEventListener(){},
   get paused(){return s.hold||(s.queue.length>0&&!!s.queue[0].pausedFlag);},
   get speaking(){return s.queue.length>0&&s.queue[0].state==='speaking';},
   get pending(){return s.queue.length>1||(s.queue.length===1&&(!s.task||s.queue[0].state!=='speaking'));},
   speak(u){log.push([name,'speak',u.text]);u.state='pending';s.queue.push(u);if(s.queue.length===1&&!s.task&&!s.hold)s.advance();},
   advance(){if(!s.queue.length)return;s.task={u:s.queue[0],started:false};},
   tick(){const t=s.task;if(!t||t.started||t.u.pausedFlag)return false;t.started=true;t.u.state='speaking';log.push([name,'start',t.u.text]);t.u.onstart&&t.u.onstart();return true;},
   end(u){if(u.state==='ended')return;u.state='ended';if(s.queue[0]===u)s.queue.shift();if(s.task&&s.task.u===u)s.task=null;u.onend&&u.onend();if(!s.task&&!s.hold)s.advance();},
   pause(){log.push([name,'pause']);if(s.paused)return;if(s.queue.length&&s.queue[0].state==='speaking')s.queue[0].pausedFlag=true;else s.hold=true;},
   resume(){log.push([name,'resume']);if(!s.paused)return;s.hold=false;if(s.task){if(s.queue[0])s.queue[0].pausedFlag=false;}else s.advance();},
   cancel(){log.push([name,'cancel']);if(s.queue.length&&s.queue[0].state==='speaking')s.queue.length=1;else s.queue.length=0;const t=s.task;if(!t)return;t.u.pausedFlag=false;if(!t.started){s.task=null;s.queue.length=0;if(!s.hold)s.advance();return;}s.end(t.u);}};
  return s;
 };
 class GUtt{constructor(text){this.text=text;}}
 const f=fixture();
 const log=[],winA=geckoWindow('A',log),winB=geckoWindow('B',log);
 f.reader._iframeWindow.speechSynthesis=winA;f.reader._iframeWindow.SpeechSynthesisUtterance=GUtt;
 const other=secondReader(f);other._iframeWindow.speechSynthesis=winB;other._iframeWindow.SpeechSynthesisUtterance=GUtt;
 const syncBoth=async()=>{f.service.sync(f.win,[f.reader,other],'t1');await settle(10);};
 await syncBoth();
 const bar=parseHTML('<html><body><span></span></body></html>').document,span=bar.querySelector('span');
 f.service.mountToolbar({reader:other,doc:bar,container:span});
 const tick=()=>{let any=true;while(any){any=false;for(const w of [winA,winB])if(w.tick())any=true;}};
 const [a,b]=f.service.sessions();
 f.press(f.container.querySelectorAll('button')[1]);await settle(30);tick();await settle();
 assert.equal(a.player.state().status,'playing');
 span.querySelectorAll('button')[1].dispatchEvent(new bar.defaultView.Event('click'));await settle(30);tick();await settle();
 assert.equal(a.player.state().status,'paused','B\'s ▶ pauses A');assert.equal(winA.paused,true);
 assert.ok(log.some(l=>l[0]==='B'&&l[1]==='start'),'B is heard in its own window');
 reloadFile(f,{turned:true});await syncBoth();tick();await settle();
 assert.equal(winA.paused,false,'A\'s player lets its own queue go on as it stops');
 assert.ok(log.some(l=>l[0]==='A'&&l[1]==='cancel'),'and clears it');
 const mark=log.length;
 f.press(f.container.querySelectorAll('button')[1]);await settle(40);tick();await settle();
 assert.ok(log.slice(mark).some(l=>l[0]==='A'&&l[1]==='start'),'A\'s next ▶ is heard: '+JSON.stringify(log.slice(mark)));
 assert.equal(b.player.state().status,'paused','and B is paused for it');
 f.stop();
});

test('an answer saved as an annotation while Zotero\'s reloaded file opens waits and says so; the card opened on other words meanwhile lets the save go on to its own place and says nothing of it, and an unchanged card saves at its place',async()=>{
 const KIN={text:'Kinetics were measured at 72 C',sortIndex:'00002|000500|00080',color:'#ffd400',position:{pageIndex:2,rects:[[80,500,200,512]]}};
 for(const during of ['follow-up','nothing']){
  const f=fixture();await f.open();
  const a=withAnnotations(f);
  f.aiReplies.push('About the kinetics.');
  f.press(popupFor(f,KIN)[0].querySelector('[data-kind="explain"]'));await settle(60);
  f.aiReplies.push('About M7.');
  f.press(popupFor(f,M7)[0].querySelector('[data-kind="explain"]'));await settle(60);
  const save=()=>[...cardOf(f).querySelectorAll('button')].find(b=>b.title===SAVE_ANNOTATION);
  assert.ok(save(),during);
  // A page turned: Zotero reloads, and pdf.js has not opened the new file yet.
  const app={pdfDocument:null};f.core._primaryView={_iframeWindow:{document:emptyViewDoc().doc,PDFViewerApplication:app}};
  await f.sync();await settle(10);
  f.press(save());await settle(20);
  assert.equal(a.saved.length,0,during+': it waits');
  assert.equal(cardOf(f).querySelector('.sc-ra-inline-note').textContent,WAIT_EN,during+': and says so');
  assert.equal(save().disabled,true,during+': and cannot be pressed again meanwhile');
  if(during==='follow-up'){
   f.press(f.panel().querySelector('[data-tab="explain"]'));await settle(20);
   const row=[...f.panel().querySelectorAll('.sc-st-ex')].find(r=>/Kinetics/.test(r.textContent));
   f.press([...row.querySelectorAll('button')].find(b=>b.title==='Ask a follow-up'));await settle(20);
   assert.match(cardOf(f).querySelector('.sc-ra-inline-quote').textContent,/Kinetics/);
  }
  app.pdfDocument=pdfOf(10);
  await new Promise(r=>setTimeout(r,400));await settle(30);
  assert.equal(a.saved.length,1,during+': saved once the new file is open');
  assert.equal(a.saved[0].position.pageIndex,3,during+': at the place it was pressed at');assert.match(a.saved[0].comment,/^About M7\./);
  if(during==='follow-up'){
   assert.match(cardOf(f).querySelector('.sc-ra-inline-quote').textContent,/Kinetics/,'the card stays on the other words');
   assert.notEqual(cardOf(f).querySelector('.sc-ra-inline-note').textContent,'Saved as an annotation. It shows at that place in the PDF.','and says nothing of the save');
  }
  f.stop();
 }
});

test('이어서 듣기 after pages before the sentence were taken out resumes at that sentence, not at another that starts alike',async()=>{
 const X1='Data are presented as mean values of three replicates in the first assay.';
 const X2='Data are presented as mean values of three replicates in the second assay.';
 const shapeOf=pages=>({title:'Twins',abstract:'',
  sections:pages.map((texts,page)=>texts.length?{heading:'S'+page,level:1,page,kind:'body',paragraphs:[para(page,...texts)]}:null).filter(Boolean),
  captions:[],references:[],footnotes:[],skipped:{headers:[],footers:[],pageNumbers:[],equations:[],tables:[],other:[]},stats:{pages:pages.length}});
 const cases=[
  // The twin lands on the sentence's old page.
  [[['DNA polymerases drive PCR.','Thermal stability limits cycling speed.'],['A page that is taken out.'],[X1,'Kinetics were measured at 72 C.'],[X2,'Variant M7 retained 80 percent activity.']],
   [['DNA polymerases drive PCR.','Thermal stability limits cycling speed.'],[X1,'Kinetics were measured at 72 C.'],[X2,'Variant M7 retained 80 percent activity.']]],
  // The twin lands on the sentence's old count.
  [[['DNA polymerases drive PCR.'],['Taken out one.','Taken out two.','Taken out three.'],[X1,'Kinetics were measured at 72 C.','Libraries were screened.'],[],[X2,'Variant M7 retained 80 percent activity.']],
   [['DNA polymerases drive PCR.'],[X1,'Kinetics were measured at 72 C.','Libraries were screened.'],[],[X2,'Variant M7 retained 80 percent activity.']]],
  // The same sentence twice, word for word: the one listened to (the second) is the last at or before where it was.
  [[['DNA polymerases drive PCR.'],['A page that is taken out.'],[X2,'Kinetics were measured at 72 C.'],[X1,'Libraries were screened.',X1]],
   [['DNA polymerases drive PCR.'],[X2,'Kinetics were measured at 72 C.'],[X1,'Libraries were screened.',X1]],1],
  // A page turned: the place keeps its page, and of the same sentence twice on it the one listened to is resumed at.
  [[['DNA polymerases drive PCR.'],[X2,'Kinetics were measured at 72 C.'],[X1,'Libraries were screened.',X1]],
   [['DNA polymerases drive PCR.'],[X2,'Kinetics were measured at 72 C.'],[X1,'Libraries were screened.',X1]],1,true]];
 for(const [before,after,nth=0,turned=false] of cases){
  const io=memoryIO();
  const f=fixture({io,structured:shapeOf(before)});await f.open();
  f.press(f.byText('Read body only'));await settle(30);
  const session=f.sessionOf(),p=session.player;
  const all=p.units().map((u,i)=>u.text===X1?i:-1).filter(i=>i>=0);
  p.play(all[nth]);await settle();f.synth.begin();await settle();
  assert.equal(session.data.position.text,X1,'the place keeps the whole sentence');
  rewriteFile(f,io,shapeOf(after));reloadFile(f,{turned});await f.sync();await settle(30);
  assert.equal(session.data.position.page,turned?3:null);
  const at=f.synth.log.length;
  f.press(f.panel().querySelector('.sc-ra-more .sc-ra-link'));await settle(40);
  const heard=f.synth.log.slice(at).filter(l=>l[0]==='speak').map(l=>l[1]);
  assert.equal(heard[0],X1);
  // Two sentences word for word the same: the one resumed at is told by the player's place in the new file.
  const q=session.player,twins=q.units().map((u,i)=>u.text===X1?i:-1).filter(i=>i>=0);
  assert.equal(q.state().index,twins[nth],'the '+(nth?'second':'first')+' of them');
  f.stop();
 }
});

test('pages taken out while the kept state is read as the paper opens: the listening place names no page; a page turned keeps it',async()=>{
 for(const turned of [false,true]){
  const io=memoryIO();
  const ext=String(globalThis.StyleCustomPaperText&&globalThis.StyleCustomPaperText.VERSION||'1')+'.2';
  io.files.set('/data/style-custom-reader/1-ATT.state.json',JSON.stringify({v:1,fp:'1000:5|'+ext,summary:{},chat:[],tr:{},
   position:{index:3,sig:'Kinetics were measured at 72 C.|3',page:3,filter:'body',at:1}}));
  const read=io.readUTF8;let hold=null;
  io.readUTF8=p=>/state\.json$/.test(p)&&!hold?new Promise(r=>{hold=()=>r(read(p));}):read(p);
  const f=fixture({io});await f.sync();
  assert.equal(typeof hold,'function','the kept state is being read');
  rewriteFile(f,io);reloadFile(f,{turned});await f.sync();
  hold();await settle(40);
  assert.equal(f.sessionOf().data.position.page,turned?3:null,turned?'turned: kept':'taken out: no page');
  f.press(f.container.querySelector('button[data-safe="view"]'));await settle(20);
  const resume=f.panel().querySelector('.sc-ra-more .sc-ra-link');
  assert.equal(resume.textContent,turned?'Continue listening · p. 3':'Continue listening');
  await new Promise(r=>setTimeout(r,900));f.stop();await settle(20);
  assert.equal(JSON.parse(io.files.get('/data/style-custom-reader/1-ATT.state.json')).position.page,turned?3:null,'and kept so');
 }
});

test('a figure explained before pages were taken out is named without a page once its page went: in its card\'s note and in the 설명 tab\'s',withToolCtx(async made=>{
 const f=fixture();await f.open();
 fakeCanvases(f);pageThreeOnScreen(f);drawablePdf(f);
 f.core._primaryView._iframeWindow.PDFViewerApplication.pdfViewer={getPageView:()=>({viewport:{width:612,height:792,transform:[1,0,0,-1,0,792]}})};
 const page3=f.viewDoc.querySelector('.page[data-page-number="3"]'),wrap=f.viewDoc.createElement('div');wrap.setAttribute('class','canvasWrapper');page3.appendChild(wrap);
 const canvas=f.viewDoc.createElement('canvas');canvas.width=612;canvas.height=792;wrap.appendChild(canvas);
 sdtFor(f);
 const ctx=made.at(-1),session=f.sessionOf();
 const fig=(await ctx.sdt(session)).figures.find(x=>x.kind==='figure');
 f.aiReplies.push('A dose-response curve (Results, p. 3).');
 ctx.onExplain(session,fig,'primary');await settle(60);await settle(40);
 assert.equal(session.data.ex[0].page,3);
 // Pages taken out: a new view, nine pages.
 f.core._primaryView={_iframeWindow:{document:emptyViewDoc().doc}};drawablePdf(f);f.core._primaryView._iframeWindow.PDFViewerApplication.pdfDocument.numPages=9;
 await f.sync();await settle(20);
 assert.equal(session.data.ex[0].page,null,'its page went');
 const noteHtml=()=>String((f.notes.at(-1)||{}).html||'');
 f.press([...cardOf(f).querySelectorAll('button')].find(b=>b.title==='Save as a child note'));await settle(20);
 assert.doesNotMatch(noteHtml(),/null/,'the card\'s note');
 f.press([...cardOf(f).querySelectorAll('button')].find(b=>b.title==='Send to the panel conversation'));await settle(20);
 assert.doesNotMatch(String(session.data.chat[0]&&session.data.chat[0].content||''),/null/,'the line sent to the panel conversation');assert.match(session.data.chat[0].content,/^\[Picked region\]/);
 f.press(f.panel().querySelector('[data-tab="explain"]'));await settle(20);
 f.press([...f.panel().querySelector('.sc-st-ex').querySelectorAll('button')].find(b=>b.title==='Save as a child note'));await settle(20);
 assert.doesNotMatch(noteHtml(),/null/,'the 설명 tab\'s note');assert.match(noteHtml(),/Fig\. 1/,'named by its label');
 f.stop();
}));

test('a region kept on the 설명 tab is named without a page once its page went with pages taken out, also when the paper is opened again',async()=>{
 const io=memoryIO();
 const f=fixture({io});await f.open();
 f.core._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:pdfOf(10)};await f.sync();
 const s=f.sessionOf();
 const thread=[{role:'user',content:'Explain this region.',auto:true,at:1},{role:'assistant',content:'A plot of activity.',at:2}];
 s.data.ex=[{id:'r1',kind:'region',page:3,text:'',position:{pageIndex:2,rects:[[60,400,540,720]]},top:400,thread,at:3}];
 f.core._primaryView={_iframeWindow:{document:emptyViewDoc().doc,PDFViewerApplication:{pdfDocument:pdfOf(9)}}};
 await f.sync();await settle(10);
 const noteOf=async g=>{
  g.press(g.panel().querySelector('[data-tab="explain"]'));await settle(20);
  g.press([...g.panel().querySelector('.sc-st-ex').querySelectorAll('button')].find(b=>b.title==='Save as a child note'));await settle(20);
  return String((g.notes.at(-1)||{}).html||'');
 };
 const first=await noteOf(f);
 assert.doesNotMatch(first,/null/);assert.match(first,/Picked region/);
 await new Promise(r=>setTimeout(r,900));f.stop();await settle(10);
 const g=fixture({io,structCache:false});g.core._state.primaryViewStats.pagesCount=9;await g.open();await settle(20);
 const again=await noteOf(g);
 assert.doesNotMatch(again,/null/,'opened again');assert.match(again,/Picked region/);
 g.stop();
});

test('a reader closed before the reloaded file\'s length is known lets the places go as for pages taken out: opened again, the kept explanation has no place to save at, and the summary made before goes',async()=>{
 const io=memoryIO();
 const f=fixture({io});await f.open();
 f.core._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:pdfOf(10)};await f.sync();
 f.aiReplies.push('An explanation of M7.');
 f.press(popupFor(f)[0].querySelector('[data-kind="explain"]'));await settle(60);
 f.aiReplies.push('## Summary\nMethods on p. 3.');
 f.press(f.byText('Make summary'));await settle(40);
 const s=f.sessionOf();
 assert.equal(s.data.ex[0].page,4);assert.ok(s.data.ex[0].position);
 // Zotero takes a page out: a new view at once, without its page frame yet. The panel looks once; the tab is closed.
 rewriteFile(f,io);f.core._primaryView={};await f.sync();await settle(20);
 assert.equal(s.placesPending.pages,10,'not known yet');
 f.stop();await settle(20);
 const saved=JSON.parse(io.files.get(f.folder+'1-ATT.state.json'));
 assert.equal(saved.ex[0].page,null);assert.equal(saved.ex[0].position,null);
 const g=fixture({io,structCache:false});g.core._state.primaryViewStats.pagesCount=9;
 g.core._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:pdfOf(9)};
 const a=withAnnotations(g);
 await g.open();await settle(20);
 assert.equal(Object.keys(g.sessionOf().data.summary).length,0,'the summary made before goes');
 g.press(g.panel().querySelector('[data-tab="explain"]'));await settle(20);
 g.press([...g.panel().querySelector('.sc-st-ex').querySelectorAll('button')].find(b=>b.title==='Ask a follow-up'));await settle(20);
 const save=[...cardOf(g).querySelectorAll('button')].find(b=>b.title===SAVE_ANNOTATION);
 if(save&&!save.disabled){g.press(save);await settle(40);}
 assert.deepEqual(a.saved,[],'nothing lands where the page used to be');
 g.stop();
});

test('a summary, a 3-line summary or a quiz made from the text read before Zotero took pages out is kept marked, and goes the next time the paper is opened; across a page turned it stays',async()=>{
 const reply=content=>({status:200,response:{choices:[{message:{content}}]},responseText:JSON.stringify({choices:[{message:{content}}]}),getResponseHeader:()=>'application/json'});
 const Q=[{q:'What was evolved?',choices:['A polymerase','A ligase','A kinase','A protease'],answer:0,why:'The abstract says so.'},
  {q:'At what temperature?',choices:['72 C','95 C','37 C','4 C'],answer:1,why:'At 95 C.'},
  {q:'How were libraries screened?',choices:['By phage display','By yeast display','By self-replication','By cell sorting'],answer:2,why:'Self-replication.'}];
 for(const turned of [false,true]){
  const io=memoryIO();const f=fixture({io});await f.open();
  const held=[];const hold=content=>f.aiReplies.push(()=>new Promise(r=>held.push(()=>r(reply(content)))));
  hold('## Summary\nMethods on p. 3; results on p. 4.');f.press(f.byText('Make summary'));await settle(40);
  hold('1. What limits PCR speed?\n2. A polymerase was evolved.\n3. M7 keeps 80% at 95 C (p. 4).');f.press(f.byText('Make 3-line summary',paneOf(f,'ask')));await settle(40);
  await goTab(f,'quiz');hold('```json\n'+JSON.stringify(Q)+'\n```');f.press(f.byText('Make a quiz',paneOf(f,'quiz')));await settle(40);
  assert.equal(held.length,3,'all three asked');
  rewriteFile(f,io);reloadFile(f,{turned});await f.sync();await settle(20);
  for(const r of held)r();await settle(80);
  const d=f.sessionOf().data,mark=turned?false:true;
  assert.equal(!!Object.values(d.summary)[0].prior,mark,'summary');
  assert.equal(!!d.brief.tldr.English.prior,mark,'3-line summary');
  assert.equal(!!d.quiz.prior,mark,'quiz');
  await new Promise(r=>setTimeout(r,900));f.stop();await settle(20);
  const g=fixture({io,structCache:false});await g.open();await settle(20);
  const e=g.sessionOf().data;
  assert.equal(Object.keys(e.summary).length,turned?1:0,turned?'turned: kept':'taken out: let go');
  assert.equal(!!(e.brief&&e.brief.tldr&&e.brief.tldr.English),turned);
  assert.equal(!!e.quiz,turned);
  g.stop();
 }
});

test('a comment saved while Zotero\'s reloaded file opens says it waits and keeps what is typed meanwhile; refused after pages were taken out, its card shows no Stop',async()=>{
 for(const [pages,typed] of [[10,'Compare with the wild type at 97 C.'],[9,'Compare with the wild type at 97 C.'],[10,'']]){
  const f=fixture();await f.sync();
  const a=withAnnotations(f);
  f.press(popupFor(f)[1].querySelector('[data-tool="comment"]'));await settle(20);
  typeInCard(f,'Compare with');
  const app={pdfDocument:null};f.core._primaryView={_iframeWindow:{document:emptyViewDoc().doc,PDFViewerApplication:app}};
  await f.sync();await settle(10);
  const card=cardOf(f);
  f.press(card.querySelector('.sc-ra-send'));await settle(20);
  assert.equal(card.querySelector('.sc-ra-inline-note').textContent,WAIT_EN);
  typeInCard(f,typed);
  app.pdfDocument=pdfOf(pages);
  await new Promise(r=>setTimeout(r,320));await settle(20);
  const stop=[...card.querySelectorAll('button')].find(b=>b.title==='Stop');
  if(!typed){
   assert.deepEqual(a.saved,[],'the box emptied while it waited: nothing to save');
   assert.equal(card.querySelector('.sc-ra-inline-note').textContent,'','and nothing said to be saved');
   assert.equal(card.hidden,false,'the card stays open');
  }else if(pages===10){
   assert.deepEqual(a.saved.map(x=>x.comment),['Compare with the wild type at 97 C.'],'a page turned: saved with all its words');
   assert.equal(card.querySelector('.sc-ra-input').textContent,'');
  }else{
   assert.deepEqual(a.saved,[],'pages taken out: refused');
   assert.equal(card.querySelector('.sc-ra-input').textContent,'Compare with the wild type at 97 C.','with the words kept');
   assert.equal(card.querySelector('.sc-ra-inline-note').textContent,PLACE_GONE_EN);
  }
  assert.equal(stop.hidden,true,'no Stop on a card that is not busy');
  f.stop();
 }
});

test('a deletion looked at while the new view has its page frame but not yet pdf.js is not taken for a page turned: Zotero\'s count, the same as before, is not news',async()=>{
 for(const frameFirst of [false,true]){
 const f=fixture();await f.sync();
 const a=withAnnotations(f);
 f.core._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:pdfOf(10)};await f.sync();
 f.aiReplies.push('An explanation of M7.');
 f.press(popupFor(f)[0].querySelector('[data-kind="explain"]'));await settle(60);
 const s=f.sessionOf(),save=()=>[...cardOf(f).querySelectorAll('button')].find(b=>b.title===SAVE_ANNOTATION);
 assert.ok(save());
 // reload() puts new views in and keeps Zotero's count (ten pages) until the new view reports.
 const w={document:emptyViewDoc().doc},view=frameFirst?{_iframeWindow:w}:{};f.core._primaryView=view;await f.sync();
 assert.equal(s.placesPending.pages,10);
 // The split's other view sets this view's page frame before this view's pdf.js has run.
 view._iframeWindow=w;await f.sync();
 assert.equal(s.placesPending.pages,10,'still not known');assert.equal(s.placesGone||0,0);
 w.PDFViewerApplication={pdfDocument:pdfOf(9)};await f.sync();
 assert.equal(s.placesPending,null);assert.equal(s.placesGone,1,'pages taken out');
 const left=save();if(left&&!left.disabled){f.press(left);await settle(40);}
 assert.deepEqual(a.saved,[],'nothing lands where the page used to be');
 f.stop();
 }
});

test('“Stop and start” pressed after Zotero reloads the file, before the panel\'s next look, starts nothing and leaves Zotero\'s own Read Aloud playing',async()=>{
 const f=fixture();await f.open();
 const core=f.reader._internalReader;let stoppedIt=0;
 core._state.readAloudState={active:true,paused:false};core.toggleReadAloudPopup=open=>{if(open===false){stoppedIt++;core._state.readAloudState={active:false,paused:false};}};
 f.press(f.byText('Read body only'));await settle(20);
 assert.equal(f.panel().querySelector('.sc-ra-clash').hidden,false,'asked');
 reloadFile(f,{turned:true});
 f.press(f.byText('Stop and start'));await settle(20);
 assert.equal(stoppedIt,0,'Zotero\'s reader is not stopped');
 assert.equal(f.synth.log.filter(l=>l[0]==='speak').length,0,'nothing starts');
 assert.equal(f.panel().querySelector('.sc-ra-status').textContent,RELOADED_EN.read);
 f.stop();
});

test('the audio file made right after Zotero reloads the file, before the panel\'s next look, is the new file\'s',async()=>{
 const io=memoryIO();
 const f=fixture({io,bridge:true,holdTimers:true});await f.open();
 f.press(f.panel().querySelector('[data-tab="listen"]'));await settle();
 f.press(f.byText('Read body only'));await settle(30);
 assert.ok(f.sessionOf().player,'the file before has a player');
 const moved=paper();moved.sections[2]={...moved.sections[2],paragraphs:[para(3,'Variant M9 retained 90 percent activity after 30 minutes at 95 C.')]};
 rewriteFile(f,io,moved);reloadFile(f,{turned:true});
 f.press(f.panel().querySelector('.sc-ra-bake .sc-ra-primary'));await settle(40);
 const post=f.requests.filter(r=>/\/v1\/audio\/book$/.test(r.url)&&r.method==='POST');
 assert.equal(post.length,1,'made');
 const text=post[0].body.chapters.map(c=>c.text).join(' ');
 assert.match(text,/Variant M9/,'from the file as it is now');assert.doesNotMatch(text,/Variant M7/);
 f.stop();
});

/* A card closed while its save waits, a card whose place already went, the conversation
   asked before the new file's length is known, the figure shown and the rail opened while the lists are read again, the
   listening page of a file changed between openings, and a player paused and moved before Zotero reloads the file. */
const CLOSED_COMMENT_EN='The file was opened again, so the comment you were saving from the card could not be saved as an annotation at its place in the PDF. It will be in the box the next time you press Comment.';
const CLOSED_ANSWER_EN='The file was opened again, so the answer you were saving from the card could not be saved as an annotation at its place in the PDF.';
const SAVED_EN='Saved as an annotation. It shows at that place in the PDF.';
const closeCard=f=>f.press([...cardOf(f).querySelectorAll('button')].find(b=>b.title==='Close answer card'||b.getAttribute('aria-label')==='Close answer card'));
const statusOf=f=>{const n=f.panel()&&f.panel().querySelector('.sc-ra-status');return n?n.textContent:'';};
// pdf.js with a text layer that says which file it is.
const pdfWithText=(n,tag)=>({numPages:n,getPage:async p=>({view:[0,0,612,792],rotate:0,userUnit:1,commonObjs:{has:()=>true,get:()=>({name:'Times',bold:false,italic:false})},getOperatorList:async()=>({}),
 getViewport:({scale=1}={})=>({width:612*scale,height:792*scale}),render:()=>({promise:Promise.resolve()}),
 getTextContent:async()=>({items:[{str:tag+' page '+p+' says that variant M9 retained ninety percent activity after heating.',dir:'ltr',transform:[10,0,0,10,72,700],width:400,height:10,fontName:'f1',hasEOL:true}],styles:{f1:{fontFamily:'serif'}}})})});

test('a comment card whose place went with a reload is refused at once while the new file\'s length is not known: it waits for nothing, promises nothing and keeps its words',async()=>{
 const f=fixture();await f.sync();
 const a=withAnnotations(f);
 f.core._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:pdfOf(10)};await f.sync();
 const made=popupFor(f);
 // Zotero reloads the file (a page turned), and pdf.js has not opened it yet.
 const app={pdfDocument:null};f.core._primaryView={_iframeWindow:{document:emptyViewDoc().doc,PDFViewerApplication:app}};
 await f.sync();await settle(10);
 const s=f.sessionOf();assert.ok(s.placesPending,'the new file\'s length is not known yet');
 // 주석 달기 in the popup Zotero kept through the reload: the card cannot be saved at its place.
 f.press(made[1].querySelector('[data-tool="comment"]'));await settle(20);
 assert.equal(s.inline.placeGone,true);
 typeInCard(f,'Compare with the wild type at 97 C.');
 const card=cardOf(f),send=card.querySelector('.sc-ra-send');
 f.press(send);await settle(20);
 assert.equal(card.querySelector('.sc-ra-inline-note').textContent,PLACE_GONE_EN,'it says that its place went, and nothing of a save to come');
 assert.equal(s.inline.busy,false,'nothing waits');assert.equal(send.disabled,false,'and Send is not held');
 app.pdfDocument=pdfOf(10);
 await new Promise(r=>setTimeout(r,400));await settle(20);
 assert.equal(a.saved.length,0,'nothing is saved once the length is known either');
 assert.equal(card.querySelector('.sc-ra-input').textContent,'Compare with the wild type at 97 C.','the words stay in the box');
 f.stop();
});

test('a comment whose card is closed, or opened again on other words, while it waits for the new file\'s length goes on: saved at its place with the words the box held; the pages taken out, or the save failing, the words wait for the next 주석 달기 and the panel says so',async()=>{
 const READ_ONLY_EN='This library is read-only, so the annotation cannot be saved.';
 for(const [how,pages,fails] of [['closed',10,false],['opened again',10,false],['closed',9,false],['closed',10,true]]){
  const f=fixture();await f.open();
  const a=withAnnotations(f);
  f.core._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:pdfOf(10)};await f.sync();
  const first=popupFor(f);
  f.press(first[1].querySelector('[data-tool="comment"]'));await settle(20);
  const at=f.sessionOf().inline.passage.position.pageIndex;
  typeInCard(f,'Compare with the wild type');
  const app={pdfDocument:null};f.core._primaryView={_iframeWindow:{document:emptyViewDoc().doc,PDFViewerApplication:app}};
  await f.sync();await settle(10);
  f.press(cardOf(f).querySelector('.sc-ra-send'));await settle(20);
  assert.equal(cardOf(f).querySelector('.sc-ra-inline-note').textContent,WAIT_EN,how);
  // Typed on while it waits, then the card goes.
  typeInCard(f,'Compare with the wild type at 97 C.');
  if(how==='closed'){closeCard(f);await settle(10);assert.equal(cardOf(f).hidden,true);}
  else{f.aiReplies.push('About M7.');f.press(popupFor(f,M7)[0].querySelector('[data-kind="explain"]'));await settle(60);}
  if(fails)f.Z.Items.get(11).isEditable=()=>false;
  app.pdfDocument=pdfOf(pages);
  await new Promise(r=>setTimeout(r,400));await settle(30);
  const label=how+', '+(pages===10?'a page turned':'a page taken out')+(fails?', the save failing':'');
  if(pages===10&&!fails){
   assert.equal(a.saved.length,1,label+': saved, its place holding');
   assert.equal(a.saved[0].comment,'Compare with the wild type at 97 C.',label+': with the words the box held as the card went');
   assert.equal(a.saved[0].position.pageIndex,at,label+': at the place it was pressed at');
   assert.notEqual(statusOf(f),CLOSED_COMMENT_EN,label);
   if(how==='opened again'){
    assert.match(cardOf(f).querySelector('.sc-ra-inline-quote').textContent,/M7/,label+': the card is on the other words');
    assert.notEqual(cardOf(f).querySelector('.sc-ra-inline-note').textContent,SAVED_EN,label+': and says nothing of the save');
   }
  }else{
   assert.equal(a.saved.length,0,label+': nothing is saved');
   assert.equal(statusOf(f),fails?READ_ONLY_EN:CLOSED_COMMENT_EN,label+': the panel says why');
   if(fails)f.Z.Items.get(11).isEditable=()=>true;
   f.press(popupFor(f)[1].querySelector('[data-tool="comment"]'));await settle(20);
   assert.equal(cardOf(f).querySelector('.sc-ra-input').textContent,'Compare with the wild type at 97 C.',label+': the next 주석 달기 has the words');
   f.press(popupFor(f)[1].querySelector('[data-tool="comment"]'));await settle(20);
   assert.equal(cardOf(f).querySelector('.sc-ra-input').textContent,'',label+': once');
  }
  f.stop();
 }
});

test('an answer whose card is closed while its save waits for the new file\'s length goes on to its place; the pages taken out, the panel says it could not be saved',async()=>{
 for(const pages of [10,9]){
  const f=fixture();await f.open();
  const a=withAnnotations(f);
  f.aiReplies.push('About M7.');
  f.press(popupFor(f,M7)[0].querySelector('[data-kind="explain"]'));await settle(60);
  const save=()=>[...cardOf(f).querySelectorAll('button')].find(b=>b.title===SAVE_ANNOTATION);
  const app={pdfDocument:null};f.core._primaryView={_iframeWindow:{document:emptyViewDoc().doc,PDFViewerApplication:app}};
  await f.sync();await settle(10);
  f.press(save());await settle(20);
  assert.equal(cardOf(f).querySelector('.sc-ra-inline-note').textContent,WAIT_EN);
  closeCard(f);await settle(10);assert.equal(cardOf(f).hidden,true);
  app.pdfDocument=pdfOf(pages);
  await new Promise(r=>setTimeout(r,400));await settle(30);
  if(pages===10){
   assert.equal(a.saved.length,1,'a page turned: saved at its place');
   assert.equal(a.saved[0].position.pageIndex,3);assert.match(a.saved[0].comment,/^About M7\./);
   assert.notEqual(statusOf(f),CLOSED_ANSWER_EN);
  }else{
   assert.equal(a.saved.length,0,'a page taken out: nothing is saved where the page used to be');
   assert.equal(statusOf(f),CLOSED_ANSWER_EN,'the panel says so');
  }
  f.stop();
 }
});

test('a question asked after Zotero reloads the file, before the new file\'s length is known, stays with its answer when the reload took pages out; the conversation before it goes at the next opening',async()=>{
 for(const reloads of [1,2]){
  const io=memoryIO();
  const f=fixture({io});await f.open();
  f.core._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:pdfWithText(10,'OLD')};await f.sync();
  const ask=async q=>{typeText(f,q);f.press(f.byText('Send'));await settle(30);};
  f.aiReplies.push('Q0 answer.');await ask('Q0 before the reload?');
  const stat=io.stat;io.stat=async p=>p==='/lib/ATT.pdf'?{size:2222,lastModified:9}:stat(p);
  let app={pdfDocument:null};f.core._primaryView={_iframeWindow:{document:emptyViewDoc().doc,PDFViewerApplication:app}};
  await f.sync();await settle(10);
  const s=f.sessionOf();assert.ok(s.placesPending,'the new file\'s length is not known yet');
  f.aiReplies.push('Q1 answer.');await ask('Q1 after the reload?');
  // Zotero swaps the view again before the first reload's length is known: one reload to the panel, that view never
  // having had its file open, and what was asked in between is read from the file that opens.
  if(reloads===2){app={pdfDocument:null};f.core._primaryView={_iframeWindow:{document:emptyViewDoc().doc,PDFViewerApplication:app}};await f.sync();await settle(10);assert.ok(s.placesPending);}
  app.pdfDocument=pdfWithText(9,'NEW');
  await until(()=>s.placesGone&&/Q1 answer/.test(s.data.chat.at(-1).content));await settle(40);
  const label=reloads+' reload'+(reloads>1?'s':'');
  assert.equal(s.placesGone,1,label+': pages were taken out');
  const last=f.requests.filter(r=>r.body&&r.body.messages).at(-1);
  assert.match(JSON.stringify(last.body.messages),/NEW page/,label+': the question after the reload was read from the new file');
  assert.deepEqual(s.data.chat.map(m=>[m.role,!!m.prior]),[['user',true],['assistant',true],['user',false],['assistant',false]],label+': only what was there before the reload is marked');
  await new Promise(r=>setTimeout(r,900));f.stop();await settle(20);
  const g=fixture({io,structCache:false});g.core._state.primaryViewStats.pagesCount=9;
  g.core._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:pdfWithText(9,'NEW')};
  await g.open();await settle(20);
  assert.deepEqual(g.sessionOf().data.chat.map(m=>m.role+': '+String(m.content).trim()),['user: Q1 after the reload?','assistant: Q1 answer.'],label+', opened again: the conversation starts from the question asked after the reload');
  g.stop();
 }
});

test('일반 대화 is not about the file: when a reload took pages out, what was said about the paper goes at the next opening and the general conversation stays; a quote over the box no longer names its page',async()=>{
 const io=memoryIO(),f=fixture({io});await f.open();
 f.core._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:pdfWithText(10,'OLD')};await f.sync();
 const ask=async(q,reply)=>{f.aiReplies.push(reply);typeText(f,q);f.press(f.byText('Send'));await settle(30);};
 await ask('About the paper?','Paper answer.');f.press(paperOnly(f));await settle();await ask('About PCR?','General answer.');
 const s=f.sessionOf();s.quote={text:'some words',page:4,from:'translation'};
 const stat=io.stat;io.stat=async p=>p==='/lib/ATT.pdf'?{size:2222,lastModified:9}:stat(p);
 f.core._primaryView={_iframeWindow:{document:emptyViewDoc().doc,PDFViewerApplication:{pdfDocument:pdfWithText(9,'NEW')}}};
 await f.sync();await until(()=>s.placesGone);await settle(40);
 assert.equal(s.placesGone,1,'pages were taken out');assert.equal(s.quote.page,null);
 assert.deepEqual(s.data.chat.map(m=>[m.content.trim(),!!m.prior]),[['About the paper?',true],['Paper answer.',true],['About PCR?',false],['General answer.',false]]);
 await new Promise(r=>setTimeout(r,900));f.stop();await settle(20);
 const g=fixture({io,structCache:false});g.core._state.primaryViewStats.pagesCount=9;
 g.core._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:pdfWithText(9,'NEW')};
 await g.open();await settle(20);
 assert.deepEqual(g.sessionOf().data.chat.map(m=>m.mode+' '+m.role+': '+m.content.trim()),['general user: About PCR?','general assistant: General answer.']);
 assert.equal(isPaper(g),false,'and the button as it was left');
 g.stop();
});

test('the figure the rail shows goes with the old file\'s lists when Zotero reloads the file: its card and its name in the head go while they are found again, a new file without captions says so alone, and one with the figure shows it at its new page',async()=>{
 for(const kind of ['none','moved']){
  const io=memoryIO();
  const f=fixture({io});fakeCanvases(f);drawablePdf(f);await f.sync();
  f.press(f.container.querySelectorAll('button')[2]);await settle(40);
  const rail=f.doc.querySelector('.sc-fig'),card=rail.querySelector('.sc-fig-active'),head=rail.querySelector('.sc-fig-head');
  assert.match(shownText(head),/Figure 1/);assert.equal(card.hidden,false);
  const next=paper();next.captions=kind==='none'?[]:[{...next.captions[0],page:1}];
  rewriteFile(f,io,next);const held=holdStructRead(io);
  reloadFile(f);drawablePdf(f);f.core._primaryView._iframeWindow.PDFViewerApplication.pdfDocument.numPages=9;
  await f.sync();await settle(20);
  assert.equal(card.hidden,true,kind+': the old file\'s figure goes while the lists are found again');
  assert.doesNotMatch(shownText(head),/Figure 1/,kind+': and its name in the head');assert.equal(rail.querySelector('.sc-fig-where').textContent,'',kind+': with its page');
  assert.match(shownText(rail.querySelector('[data-fig-pane="figures"]')),/Finding the figures and tables again in the new file/,kind);
  held.release();await settle(120);
  const pane=shownText(rail.querySelector('[data-fig-pane="figures"]'));
  if(kind==='none'){
   assert.equal(card.hidden,true,'no figure in the new file: no figure card');
   assert.match(pane,/No figure or table captions found/);
   assert.doesNotMatch(shownText(head),/Figure 1/);
  }else{
   assert.equal(card.hidden,false,'the figure found again is shown');
   assert.match(shownText(head),/Figure 1/);assert.match(shownText(head),/2/);
   assert.doesNotMatch(pane,/Finding the figures/);
  }
  f.stop();
 }
});

test('the rail opened while the new file\'s lists are read says so on the tab it opens on, pages turned or taken out',async()=>{
 const NOTE={figures:'Finding the figures and tables again in the new file…',refs:'Finding the references again in the new file…',outline:'Finding the outline again in the new file…'};
 // Opened for the first time while the lists are first read, it says nothing of a new file, nor that none were found.
 {
  const io=memoryIO();
  const f=fixture({io});fakeCanvases(f);drawablePdf(f);
  const held=holdStructRead(io);await f.sync();
  f.press(f.container.querySelectorAll('button')[2]);await settle(20);
  const pane=shownText(f.doc.querySelector('.sc-fig [data-fig-pane="figures"]'));
  assert.doesNotMatch(pane,/again in the new file|No figure or table captions found/,'the first opening: '+pane);
  if(held.release)held.release();await settle(80);
  f.stop();
 }
 for(const turned of [false,true])for(const tab of ['figures','refs','outline']){
  const io=memoryIO();
  const f=fixture({io});fakeCanvases(f);drawablePdf(f);await f.sync();
  const railBtn=f.container.querySelectorAll('button')[2];
  f.press(railBtn);await settle(40);
  const rail=f.doc.querySelector('.sc-fig'),session=f.sessionOf();
  f.press(rail.querySelector(`[data-fig-tab="${tab}"]`));await settle(10);
  f.press(railBtn);await settle(20);assert.equal(session.figOpen,false);
  rewriteFile(f,io);const held=holdStructRead(io);
  if(turned)reloadFile(f,{turned:true});
  else{reloadFile(f);drawablePdf(f);f.core._primaryView._iframeWindow.PDFViewerApplication.pdfDocument.numPages=9;}
  await f.sync();await settle(20);
  assert.equal(session.figFinding,true);
  f.press(railBtn);await settle(20);assert.equal(session.figOpen,true);
  const pane=rail.querySelector(`[data-fig-pane="${tab}"]`),label=(turned?'turned':'taken out')+', '+tab;
  assert.ok(shownText(pane).includes(NOTE[tab]),label+': '+shownText(pane));
  held.release();await settle(80);
  assert.ok(!shownText(pane).includes(NOTE[tab]),label+': the lists in, the note goes');
  f.stop();
 }
});

test('a paper whose file changed between openings resumes listening at the sentence itself, not at another starting alike on its old page, and names no old page',async()=>{
 const X1='Data are presented as mean values of three replicates in the first assay.';
 const X2='Data are presented as mean values of three replicates in the second assay.';
 const A=['DNA polymerases drive PCR.','Thermal stability limits cycling speed.'],K='Kinetics were measured at 72 C.',O='Variant M7 retained 80 percent activity.';
 const shapeOf=pages=>({title:'Twins',abstract:'',
  sections:pages.map((texts,page)=>texts.length?{heading:'S'+page,level:1,page,kind:'body',paragraphs:[para(page,...texts)]}:null).filter(Boolean),
  captions:[],references:[],footnotes:[],skipped:{headers:[],footers:[],pageNumbers:[],equations:[],tables:[],other:[]},stats:{pages:pages.length}});
 for(const changed of [true,false]){
  const before=[A,['A page that is taken out.'],[X1,K],[X2,O]],after=changed?[A,[X1,K],[X2,O]]:before;
  const io=memoryIO();
  const f=fixture({io,structured:shapeOf(before)});await f.open();
  f.press(f.byText('Read body only'));await settle(30);
  const p=f.sessionOf().player;p.play(p.units().findIndex(u=>u.text===X1));await settle();f.synth.begin();await settle();
  assert.equal(f.sessionOf().data.position.page,3);
  await new Promise(r=>setTimeout(r,900));f.stop();await settle(10);
  if(changed)rewriteFile(f,io,shapeOf(after));
  const g=fixture({io,structCache:false,structured:shapeOf(after)});await g.open();await settle(20);
  const link=g.panel().querySelector('.sc-ra-more .sc-ra-link');
  assert.equal(link.textContent,changed?'Continue listening':'Continue listening · p. 3',changed?'the old page is not named':'unchanged, the page is named');
  const mark=g.synth.log.length;g.press(link);await settle(40);
  assert.equal(g.synth.log.slice(mark).filter(l=>l[0]==='speak').map(l=>l[1])[0],X1,changed?'the sentence itself, not its twin now on the old page':'the sentence');
  g.stop();
 }
});

test('a player paused and moved to another sentence before Zotero reloads the file leaves the speech queue playing: the next ▶ is heard',async()=>{
 for(const move of ['next','prev']){
  const f=fixture();await f.open();
  const tb=f.container.querySelectorAll('button')[1];
  f.press(tb);await settle(40);
  // On the second sentence, so that there is one before it.
  f.synth.step();await settle(20);
  f.press(tb);await settle(20);
  const s=f.sessionOf();
  const was=s.player.state().index;
  assert.equal(s.player.state().status,'paused');assert.ok(was>0);
  f.press(s.ui[move]);await settle(20);
  assert.equal(s.player.state().status,'paused',move+': still paused');assert.notEqual(s.player.state().index,was,move+': on another sentence');
  reloadFile(f);await f.sync();await settle(20);
  f.press(tb);await settle(40);
  const log=f.synth.log.map(l=>l[0]),paused=log.lastIndexOf('pause'),lifted=log.indexOf('resume',paused);
  assert.ok(lifted>paused&&lifted<log.lastIndexOf('speak'),move+': the pause on the queue is lifted before the next sentence is queued: '+log.join(' '));
  f.stop();
 }
});

/* -- what to run, said for the computer it is read on ----------------------------------------- */
test('on Windows the panel names install.ps1 through PowerShell wherever it says what to run, never install.sh',async()=>{
 const f=fixture({prefs:{aiEndpoint:'',aiModel:''},holdTimers:true});f.Z.isWin=true;f.Z.isMac=false;await f.open();
 const command='powershell -ExecutionPolicy Bypass -File bridge\\install.ps1';
 // The settings install the bridge on Windows, so the button comes first and the command after it.
 assert.ok(f.panel().textContent.includes('To use the Claude or ChatGPT account on this computer, press ‘Install or update the AI bridge’ under Zotero Settings → Zotelier → Translate·AI. To install it yourself: '+command),
  'the summary card without an AI server');
 // The listen tab with no bridge: the bake says what installs the voices.
 f.press(f.panel().querySelector('[data-tab="listen"]'));await settle();
 f.press(f.panel().querySelector('.sc-ra-bake .sc-ra-primary'));await settle();
 const note=f.panel().querySelector('.sc-ra-bake-note');
 assert.ok(note.textContent.includes('This computer has no voice model. Under Zotero Settings → Zotelier → Translate·AI, turn on ‘Also download the read-aloud voices’ and press ‘Install or update the AI bridge’. To install it yourself: '+command),note.textContent);
 assert.equal(note.getAttribute('data-state'),'failed');
 assert.doesNotMatch(f.panel().textContent,/install\.sh|this Mac|Terminal/);
 f.stop();
});

test('with no voice at all on Windows the player points to Windows Settings and to the bridge voices, not to macOS',async()=>{
 const f=fixture({voices:[]});f.Z.isMac=false;f.Z.isWin=true;await f.open();
 f.press(f.byText('Read body only'));await settle(30);
 const said=f.panel().querySelector('.sc-ra-status').textContent;
 assert.ok(said.includes('No voice is available on this computer. Add one under Windows Settings → Time & language → Speech, or under Zotero Settings → Zotelier → Translate·AI turn on ‘Also download the read-aloud voices’ and press ‘Install or update the AI bridge’. To install it yourself: powershell -ExecutionPolicy Bypass -File bridge\\install.ps1'),said);
 assert.doesNotMatch(said,/System Settings|Spoken Content|Accessibility/);
 f.stop();
});

test('a bake the bridge refuses because its voices are gone says what to run, in the panel language',async()=>{
 const f=fixture({bridge:true,holdTimers:true});await f.open();
 f.press(f.panel().querySelector('[data-tab="listen"]'));await settle();
 // The bridge's own reply is English for any client; the panel says it in its language, with this computer's command.
 f.http.bakeRefuse=501;f.http.bakeType='not_installed';f.http.bakeMessage='Read-aloud voices are not installed; run bridge/install.sh';
 f.press(f.panel().querySelector('.sc-ra-bake .sc-ra-primary'));await settle();
 const note=f.panel().querySelector('.sc-ra-bake-note');
 // On a Mac the settings install the voices too, so the note names their switch and button, then install.sh.
 assert.ok(note.textContent.includes('This computer has no voice model. Under Zotero Settings → Zotelier → Translate·AI, turn on ‘Also download the read-aloud voices’ and press ‘Install or update the AI bridge’. To install it yourself: bridge/install.sh'),note.textContent);
 assert.doesNotMatch(note.textContent,/Read-aloud voices are not installed|501/);
 assert.equal(note.getAttribute('data-state'),'failed');
 // Any other refusal is still the bridge's own words with its code.
 f.http.bakeType='';f.http.bakeMessage='Paper too long to bake in one file';f.http.bakeRefuse=413;
 f.press(f.panel().querySelector('.sc-ra-bake .sc-ra-primary'));await settle();
 assert.match(note.textContent,/Paper too long to bake in one file \(413\)/);
 f.stop();
});

test('the folder chip shortens a Windows path too, keeping its backslash',async()=>{
 const f=fixture({bridge:true,holdTimers:true});await f.open();
 f.press(f.panel().querySelector('[data-tab="listen"]'));await settle();
 f.press(f.panel().querySelector('.sc-ra-bake .sc-ra-primary'));await settle();
 const file='C:\\Users\\t\\Dropbox\\논문 음성\\Thermostable polymerase evolution.m4b';
 f.http.bakeStates=[{state:'done',done:9,total:9,seconds:1860,bytes:24*1048576,file}];
 await f.fire();
 const chip=f.panel().querySelector('.sc-ra-where');
 assert.equal(chip.textContent,'Dropbox\\논문 음성','the last two folders, not the whole path');
 assert.equal(chip.getAttribute('title'),file);
 f.stop();
});

test('a bridge voice that stops answering says so in the panel language, with its code and the command to run',async()=>{
 const f=fixture({bridge:true,holdTimers:true,settings:{readAloudVoice:'supertonic:en:F3'}});await f.open();
 f.aiReplies.push(()=>({status:500,response:null}));   // the first sentence sent to /v1/audio/speech
 f.press(f.byText('Read body only'));await settle(30);
 const said=f.panel().querySelector('.sc-ra-status').textContent;
 assert.ok(said.includes('The speech model on this computer did not answer (500). Try pressing ‘Install or update the AI bridge’ again under Zotero Settings → Zotelier → Translate·AI. To install it yourself: bridge/install.sh'),said);
 assert.doesNotMatch(said,/[가-힣]/,'no Korean left in an English panel');
 f.stop();
});

test('a ChatGPT model picked from the bridge list is named under ChatGPT before and after it answers, and its answer is filed under it',async()=>{
 const f=fixture({bridge:{version:'1.4.0'},prefs:{aiEndpoint:'',aiModel:'',aiKey:'',aiLocalModel:'gpt-6.3-astra',aiEffort:'max'}});
 await f.runtime.assist.refresh();await f.open();
 const note=()=>f.panel().querySelector('.sc-ra-summary .sc-ra-note').textContent;
 assert.match(note(),/Model: ChatGPT · gpt-6\.3-astra · reasoning: Max\.$/,'said before anything is sent');
 f.aiReplies.push('## Summary\nShort (Results, p. 4).');
 f.press(f.byText('Make summary'));await settle(30);
 assert.equal(aiBodies(f).at(-1).model,'gpt-6.3-astra');assert.equal(aiBodies(f).at(-1).reasoning_effort,'max');
 assert.deepEqual(Object.keys(f.sessionOf().data.summary).map(k=>k.split('|')[0]),['gpt-6.3-astra·max']);
 assert.match(note(),/ChatGPT · gpt-6\.3-astra · reasoning: Max · /,'and after, from what it was filed under');
 f.stop();
});

/* ---- the dictionary, a selection over line ends, the AI tab's sections ------------------------- */
const RETAIN={headword:'retain',ipa:'rɪˈteɪn',pos:'verb',idiom:false,idiomMeaning:'',translation:'',inContext:'kept its activity',
 meanings:['to keep','to hold in place'],examples:[{text:'The enzyme retained its activity.',translation:'It kept working.'},{text:'Retain the receipt.',translation:'Keep the receipt.'}]};
const WORD_SEL={text:'retained',position:{pageIndex:3,rects:[[110,664,150,676]]}};
// The popup as Zotero shows it: its rows inside the reader's .selection-popup.
const shownPopup=(f,annotation)=>{const made=popupFor(f,annotation),box=f.doc.createElement('div');box.setAttribute('class','selection-popup');f.doc.body.appendChild(box);for(const n of made)box.appendChild(n);return {made,box};};
const dictKey=(f,target,init)=>{const e=new f.win.Event('keydown',{bubbles:true,cancelable:true});Object.assign(e,{key:'d',code:'KeyD',ctrlKey:false,altKey:false,shiftKey:false,metaKey:false,repeat:false,isComposing:false,keyCode:68},init);target.dispatchEvent(e);return e;};

test('사전 on a selected word asks the AI for one entry and draws it: the word, its IPA and part of speech, its senses and examples, each read aloud by its speaker button',async()=>{
 const f=fixture();await f.sync();
 const made=popupFor(f,WORD_SEL);
 const dict=made[0].querySelector('button[data-kind="dict"]');
 assert.equal(labelOf(dict),'Dictionary');assert.equal(dict.getAttribute('data-opens'),'ai');
 assert.match(dict.title,/\(Shortcut D\)$/,'the button names its key');
 f.aiReplies.push('```json\n'+JSON.stringify(RETAIN)+'\n```');
 doKind(f,made,'dict');await settle(40);
 const card=cardOf(f);
 assert.equal(card.hidden,false);assert.equal(card.querySelector('.sc-ra-inline-title').textContent,'Dictionary');
 assert.equal(aiBodies(f).length,1,'one request');
 const body=aiBodies(f)[0];
 assert.match(body.messages[0].content,/bilingual dictionary/);
 assert.match(body.messages[1].content,/^Look up this word: "retained"/);
 assert.match(body.messages[1].content,/Write every meaning, explanation and translation in English/,'in the language the answers are set to');
 assert.equal(card.querySelector('.sc-dict-word').textContent,'retain');
 assert.equal(card.querySelector('.sc-dict-ipa').textContent,'/rɪˈteɪn/','the IPA between slashes');
 assert.equal(card.querySelector('.sc-dict-pos').textContent,'verb');
 assert.deepEqual([...card.querySelectorAll('.sc-dict-senses li')].map(n=>n.textContent),['to keep','to hold in place']);
 assert.deepEqual([...card.querySelectorAll('.sc-dict-en')].map(n=>n.textContent),['The enzyme retained its activity.','Retain the receipt.']);
 assert.deepEqual([...card.querySelectorAll('.sc-dict-tr')].map(n=>n.textContent),['It kept working.','Keep the receipt.']);
 assert.match(card.querySelector('.sc-dict').textContent,/In this paper kept its activity/);
 const says=[...card.querySelectorAll('.sc-dict-say')];
 assert.equal(says.length,3,'one for the word, one for each example');
 for(const b of says)assert.equal(b.getAttribute('data-opens'),'audio');
 assert.deepEqual(ReaderAssist.unmarkedButtons(card),[]);
 f.press(says[0]);await settle();
 const spoken=()=>f.synth.log.filter(l=>l[0]==='speak').map(l=>l[1]);
 assert.deepEqual(spoken(),['retain']);
 const u=f.synth.queue.at(-1);assert.equal(u.lang,'en-US');assert.equal(u.rate,0.95);assert.equal(u.voice&&u.voice.name,'Samantha','an English voice');
 f.press(says[1]);await settle();
 assert.deepEqual(spoken(),['retain','The enzyme retained its activity.']);
 assert.equal(f.synth.log.filter(l=>l[0]==='cancel').length,2,'each press starts over');
 assert.deepEqual(f.sessionOf().data.chat,[],'the conversation is untouched');
 assert.equal(f.sessionOf().data.ex.length,1,'and the entry is kept for the 설명 tab');
 f.stop();
});

test('a phrase gets its idiom; an answer that is not an entry is said so; without voices the speaker says why',async()=>{
 const f=fixture({withSpeech:false});await f.sync();
 const made=popupFor(f,{text:'in the wake of',position:{pageIndex:3,rects:[[80,664,200,676]]}});
 f.aiReplies.push(JSON.stringify({headword:'in the wake of',ipa:'',pos:'idiom',idiom:true,idiomMeaning:'as a result of',translation:'following',meanings:[],examples:[]}));
 doKind(f,made,'dict');await settle(40);
 const card=cardOf(f);
 assert.match(aiBodies(f)[0].messages[1].content,/^Look up this phrase: "in the wake of"/);
 assert.match(card.querySelector('.sc-dict-idiom').textContent,/^Idiom as a result of$/);
 assert.match(card.querySelector('.sc-dict').textContent,/Translation following/);
 f.press(card.querySelector('.sc-dict-say'));await settle();
 assert.equal(card.querySelector('.sc-ra-inline-note').textContent,'This computer cannot speak the text.');
 // An answer with nothing a reader could use is not drawn as an empty entry.
 const again=popupFor(f,WORD_SEL);f.aiReplies.push('Sorry, I cannot help with that.');
 doKind(f,again,'dict');await settle(40);
 assert.equal(card.querySelector('.sc-dict'),null);
 assert.equal(card.querySelector('.sc-ra-inline-note').textContent,'The dictionary answer could not be read. Try again.');
 f.stop();
});

test('the dictionary key (D) looks up the selection while its popup is open; a sentence is translated; the key is left alone in a text box, with other modifiers, or once the popup has gone',async()=>{
 const f=fixture({prefs:{deeplApiKey:'abc:fx'}});await f.sync();
 const {box}=shownPopup(f,WORD_SEL);
 f.aiReplies.push(JSON.stringify(RETAIN));
 const e=dictKey(f,f.viewDoc.body);await settle(40);
 assert.equal(e.defaultPrevented,true,'the key is the dictionary\'s while the popup is up');
 assert.equal(aiBodies(f).length,1);assert.match(aiBodies(f)[0].messages[1].content,/^Look up this word: "retained"/);
 assert.equal(cardOf(f).querySelector('.sc-dict-word').textContent,'retain');
 // With Alt, in a text box, held down: not the dictionary's.
 const typing=f.doc.createElement('input');f.doc.body.appendChild(typing);
 for(const [target,init] of [[f.viewDoc.body,{altKey:true}],[typing,{}],[f.viewDoc.body,{repeat:true}],[f.viewDoc.body,{isComposing:true}]]){
  const x=dictKey(f,target,init);await settle(10);assert.equal(x.defaultPrevented,false,JSON.stringify(init));
 }
 assert.equal(aiBodies(f).length,1);
 box.remove();
 const gone=dictKey(f,f.viewDoc.body);await settle(10);
 assert.equal(gone.defaultPrevented,false,'without a popup the key is the reader\'s');assert.equal(aiBodies(f).length,1);
 // A whole sentence is translated at once, by the translator of the 번역 tab.
 shownPopup(f,{text:'Variant M7 retained 80 percent activity.',position:{pageIndex:3,rects:[[80,664,200,676]]}});
 dictKey(f,f.viewDoc.body);await settle(80);
 assert.equal(cardOf(f).querySelector('.sc-ra-inline-title').textContent,'Translation');
 assert.equal(f.requests.filter(r=>/deepl\.com/.test(r.url)&&r.method==='POST').length,1);
 assert.equal(aiBodies(f).length,1,'no AI request for it');
 f.stop();
});

test('the dictionary key is the one in the settings: Alt+K works and D does not; an empty one turns it off',async()=>{
 const f=fixture({settings:{dictionaryKey:'Alt+K'}});await f.sync();
 const {made}=shownPopup(f,WORD_SEL);
 assert.match(made[0].querySelector('button[data-kind="dict"]').title,/\(Shortcut ⌥K\)$/,'named as the Mac names it (the fixture is a Mac)');
 assert.equal(dictKey(f,f.viewDoc.body).defaultPrevented,false);
 f.aiReplies.push(JSON.stringify(RETAIN));
 assert.equal(dictKey(f,f.viewDoc.body,{key:'k',code:'KeyK',altKey:true}).defaultPrevented,true);await settle(40);
 assert.equal(aiBodies(f).length,1);
 f.stop();
 const g=fixture({settings:{dictionaryKey:''}});await g.sync();
 const shown=shownPopup(g,WORD_SEL);
 assert.doesNotMatch(shown.made[0].querySelector('button[data-kind="dict"]').title,/Shortcut/,'the button is still there, without a key');
 assert.equal(dictKey(g,g.viewDoc.body).defaultPrevented,false);
 g.stop();
});

// Read as the file loads: a bridge fixture puts its own URL on the global object while the tests run.
const READER_CSS=fs.readFileSync(new URL('../content/reader-assist.css',import.meta.url),'utf8');
/* ---- the selection popup as a menu with its keys, and 인포그래픽 ---------------------------------------- */
const menuKey=(f,target,init)=>{const e=new (target.ownerDocument||f.doc).defaultView.Event('keydown',{bubbles:true,cancelable:true});Object.assign(e,{ctrlKey:false,altKey:false,shiftKey:false,metaKey:false,repeat:false,isComposing:false,keyCode:0},init);target.dispatchEvent(e);return e;};
const linesOf=made=>made.flatMap(n=>n.matches('button')?[n]:[...n.querySelectorAll('button')]);
// Zotero's own eight colour buttons, as its popup draws them above the plug-ins' sections.
const zoteroColours=(f,box)=>{const pressed=[],row=f.doc.createElement('div');row.setAttribute('class','colors');box.insertBefore(row,box.firstChild);
 for(let i=0;i<8;i++){const c=f.doc.createElement('button');c.setAttribute('class','toolbar-button color-button');c.addEventListener('click',()=>pressed.push(i));row.appendChild(c);}return pressed;};
const M7_LONG={text:'Variant M7 retained 80 percent activity after 30 min at 95 C, while the wild type lost it.',position:{pageIndex:3,rects:[[80,664,200,676]]}};
const GRAPHIC={title:'M7 survives heat',takeaway:'M7 keeps 80 percent of its activity at 95 C.',
 numbers:[{value:'80 percent',label:'activity kept'},{value:'30 min',label:'at 95 C'},{value:'12-fold',label:'more stable'}],
 steps:['Heat to 95 C','Hold 30 min','Measure activity'],parts:[{label:'Result',points:['M7 keeps its activity']},{label:'Meaning',points:['Fit for fast PCR']}],caveat:'One temperature only.'};
// The diagram an AI draws after the points (synthetic): the sample, the heat, what is left, with an arrowhead of its own.
const DIAGRAM_OF=words=>'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 220"><defs><marker id="tip" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="#334155"/></marker></defs>'+
 '<rect width="480" height="220" fill="#ffffff"/><rect x="40" y="70" width="120" height="80" rx="12" fill="#dbeafe" stroke="#1e3a8a"/>'+
 '<line x1="160" y1="110" x2="300" y2="110" stroke="#334155" stroke-width="2.5" marker-end="url(#tip)"/><circle cx="380" cy="110" r="44" fill="#dcfce7" stroke="#166534"/>'+
 words.map((w,i)=>`<text x="${100+i*140}" y="116" text-anchor="middle" font-size="16" fill="#0f172a">${w}</text>`).join('')+'</svg>';
const DIAGRAM=DIAGRAM_OF(['M7','95 C','80%']);

test('the selection popup is a menu: every line has its icon, its name and the key that does it, and its title names the key',async()=>{
 const f=fixture();await f.sync();
 f.core._tools={highlight:{type:'highlight',color:'#5fb236'}};
 const made=popupFor(f,M7),lines=linesOf(made);
 assert.deepEqual(lines.map(b=>[labelOf(b),(b.querySelector('.sc-ra-mi-key')||{}).textContent||'']),[
  ['Explain','E'],['Infographic','I'],['Translation','T'],['Dictionary','D'],['Ask','Enter'],
  ['Highlight','H'],['Comment','C'],['Copy','⌘C'],['Ask AI','A'],['Listen from here','L']],'three groups: in place, kept, heard (the fixture is a Mac)');
 for(const b of lines){
  assert.ok(b.querySelector('.sc-ra-mi-icon svg, .sc-ra-mi-icon .sc-ra-mi-dot'),labelOf(b)+' has its icon');
  const key=b.querySelector('.sc-ra-mi-key');assert.equal(key.getAttribute('aria-hidden'),'true');
  assert.ok(b.title.endsWith('(Shortcut '+key.textContent+')'),b.title);
 }
 assert.deepEqual(lines.map(b=>b.getAttribute('aria-keyshortcuts')),['E','I','T',null,'Enter','H','C','Meta+C','A','L']);
 const hl=made[1].querySelector('[data-tool="highlight"]');
 assert.equal(hl.getAttribute('data-color'),'#5fb236','the colour the highlight tool keeps');assert.equal(hl.getAttribute('data-writes'),'library');
 assert.match(hl.querySelector('.sc-ra-mi-dot').getAttribute('style'),/background:#5fb236/);
 // An underline tool in use: its colour, and the line says it underlines.
 f.core._state.tool={type:'underline',color:'#FF6666'};f.core._state.textSelectionAnnotationMode='underline';
 const under=popupFor(f,M7)[1].querySelector('[data-tool="highlight"]');
 assert.equal(labelOf(under),'Underline');assert.equal(under.getAttribute('data-color'),'#ff6666');
 // Without words only 여기서부터 듣기, with its key.
 const none=[];f.service.selectionPopup({reader:f.reader,doc:f.doc,params:{annotation:{position:{pageIndex:3,rects:[[80,664,200,676]]}}},append:(...n)=>none.push(...n)});
 assert.equal(none.length,1);assert.equal(none[0].querySelector('.sc-ra-mi-key').textContent,'L');
 assert.deepEqual(ReaderAssist.unmarkedButtons(made[0]).concat(ReaderAssist.unmarkedButtons(made[1])),[]);
 // The sheet stretches Zotero's section to the popup's width and lifts the line under the pointer.
 const css=READER_CSS;
 assert.match(css,/\.selection-popup \.custom-sections \.section:has\(> \.sc-ra-mi-group\)/);
 // No rule of the sheet takes a group or a line out of the popup's flow: the groups once shared .sc-ra-menu with the
 // panel's dropdown, which is absolute, and floated out of the popup over the page (seen in a render, not in a test).
 const own=new Set([made[0],made[1],...lines].flatMap(n=>String(n.getAttribute('class')||'').split(/\s+/).filter(Boolean)));
 assert.equal(own.has('sc-ra-menu'),false);
 for(const m of css.replace(/\/\*[\s\S]*?\*\//g,'').matchAll(/([^{}]+)\{([^{}]*)\}/g))
  for(const sel of m[1].split(',').map(s=>s.trim()))
   if(/^\.[\w-]+$/.test(sel)&&own.has(sel.slice(1)))assert.doesNotMatch(m[2],/position\s*:\s*(absolute|fixed)/,sel);
 for(const group of [made[0],made[1]])assert.match(group.getAttribute('style'),/^position:static;/,'in the popup\'s flow whatever a sheet says');
 assert.match(css,/\.sc-ra-mi:hover,\.sc-ra-mi:focus-visible\{background:/);
 f.stop();
});

test('the menu\'s keys act while its popup is open: E explains, I draws the infographic, T translates, C opens a comment, Enter asks in place, A asks in the conversation, L reads from there; by the key\'s place, so the Korean input method changes nothing',async()=>{
 const f=fixture({prefs:{deeplApiKey:'abc:fx'}});await f.sync();
 const body=f.viewDoc.body,title=()=>cardOf(f).querySelector('.sc-ra-inline-title').textContent;
 const {box}=shownPopup(f,M7);
 f.aiReplies.push('It is the headline result.');
 assert.equal(menuKey(f,body,{key:'e',code:'KeyE'}).defaultPrevented,true,'the key is the menu\'s while the popup is up');await settle(40);
 assert.equal(title(),'Explain');assert.match(aiBodies(f)[0].messages[0].content,/SELECTED PASSAGE/);
 f.aiReplies.push(JSON.stringify(GRAPHIC));
 menuKey(f,body,{key:'ㅑ',code:'KeyI'});await settle(40);
 assert.equal(title(),'Infographic','ㅑ is I by its place');assert.ok(cardOf(f).querySelector('.sc-ig'));
 menuKey(f,body,{key:'t',code:'KeyT'});await settle(80);
 assert.equal(title(),'Translation');assert.equal(f.requests.filter(r=>/deepl\.com/.test(r.url)&&r.method==='POST').length,1);
 menuKey(f,body,{key:'c',code:'KeyC'});await settle(20);
 assert.equal(title(),'Comment');
 // Enter on a button presses that button; from the page it opens the question card.
 const pressHere=f.doc.createElement('button');f.doc.body.appendChild(pressHere);
 assert.equal(menuKey(f,pressHere,{key:'Enter',code:'Enter'}).defaultPrevented,false,'Enter on a button is that button\'s');
 assert.equal(menuKey(f,body,{key:'Enter',code:'Enter'}).defaultPrevented,true);await settle(20);
 assert.equal(title(),'Ask');
 f.aiReplies.push('About M7.');
 menuKey(f,body,{key:'a',code:'KeyA'});await settle(40);
 assert.equal(f.panel().hidden,false,'A asks in the panel\'s conversation');
 assert.match(f.panel().querySelector('.sc-ra-msg-user').textContent,/^“Variant M7 retained 80 percent activity”/);
 menuKey(f,body,{key:'l',code:'KeyL'});await settle(30);
 assert.ok(f.synth.log.some(l=>l[0]==='speak'),'L reads from the selection');
 // With a modifier, in a text box, held down or while the input method composes: not the menu's.
 const typing=f.doc.createElement('input');f.doc.body.appendChild(typing);
 const asked=aiBodies(f).length;
 for(const [target,init] of [[body,{key:'e',code:'KeyE',ctrlKey:true}],[body,{key:'E',code:'KeyE',shiftKey:true}],[typing,{key:'e',code:'KeyE'}],[body,{key:'e',code:'KeyE',repeat:true}],[body,{key:'Process',code:'KeyE',isComposing:true,keyCode:229}]])
  assert.equal(menuKey(f,target,init).defaultPrevented,false,JSON.stringify(init));
 assert.equal(aiBodies(f).length,asked);
 // Once the popup has gone every key is the reader's again.
 box.remove();
 for(const code of ['KeyE','KeyI','KeyH','KeyT','KeyC','KeyA','KeyL'])assert.equal(menuKey(f,body,{key:code.slice(3).toLowerCase(),code}).defaultPrevented,false,code);
 assert.equal(menuKey(f,body,{key:'Enter',code:'Enter'}).defaultPrevented,false);
 f.stop();
});

test('H (하이라이트) presses Zotero\'s own colour button of the popup for the colour in use; a popup drawn without them gets the highlight saved in that colour',async()=>{
 const f=fixture();await f.sync();
 f.core._tools={highlight:{type:'highlight',color:'#2ea8e5'}};
 const {made,box}=shownPopup(f,M7);
 const pressed=zoteroColours(f,box);
 const e=menuKey(f,f.viewDoc.body,{key:'h',code:'KeyH'});
 assert.equal(e.defaultPrevented,true,'H is the menu\'s while the popup is up (the hand tool\'s otherwise)');
 assert.deepEqual(pressed,[3],'the blue one, fourth of Zotero\'s eight');
 f.press(made[1].querySelector('[data-tool="highlight"]'));
 assert.deepEqual(pressed,[3,3],'the line does the same');
 box.remove();
 const a=withAnnotations(f);
 shownPopup(f,M7);
 menuKey(f,f.viewDoc.body,{key:'h',code:'KeyH'});await settle(20);
 assert.equal(a.saved.length,1,'saved by the plug-in');
 assert.equal(a.saved[0].type,'highlight');assert.equal(a.saved[0].color,'#2ea8e5');assert.equal(a.saved[0].comment,'');assert.equal(a.saved[0].text,M7.text);
 assert.equal(a.saved[0].position.pageIndex,3);
 f.stop();
});

test('the menu\'s keys are heard first on the reader\'s frame: the PDF\'s own handler, which takes H for the hand tool, never sees a key the menu used; the frame lets every other key through, and lets go with the session',async()=>{
 const f=fixture();
 const chrome=parseHTML('<html><body></body></html>').document,frame=chrome.createElement('browser');chrome.body.appendChild(frame);
 const added=[],removed=[];const add=frame.addEventListener.bind(frame),remove=frame.removeEventListener.bind(frame);
 frame.addEventListener=(type,fn,capture)=>{added.push([type,!!capture]);return add(type,fn,capture);};
 frame.removeEventListener=(type,fn,capture)=>{removed.push([type,!!capture]);return remove(type,fn,capture);};
 f.reader._iframe=frame;
 await f.sync();
 assert.deepEqual(added,[['keydown',true]],'one keydown listener, in the capture phase');
 const {box}=shownPopup(f,M7),pressed=zoteroColours(f,box);
 const probe=new chrome.defaultView.Event('keydown',{bubbles:true,cancelable:true});Object.assign(probe,{key:'h',code:'KeyH',ctrlKey:false,altKey:false,shiftKey:false,metaKey:false,repeat:false,isComposing:false,keyCode:72});
 let stopped=false;const stop=probe.stopPropagation.bind(probe);probe.stopPropagation=()=>{stopped=true;stop();};
 frame.dispatchEvent(probe);
 assert.equal(probe.defaultPrevented,true);assert.equal(stopped,true,'it goes no further into the PDF');
 assert.deepEqual(pressed,[0],'yellow, the colour Zotero starts with');
 const late=menuKey(f,frame,{key:'x',code:'KeyX'});
 assert.equal(late.defaultPrevented,false,'a key the menu has none for is let through');
 box.remove();
 assert.equal(menuKey(f,frame,{key:'h',code:'KeyH'}).defaultPrevented,false,'without a popup H is the reader\'s');
 f.stop();
 assert.deepEqual(removed,[['keydown',true]],'and the listener goes with the session');
});

test('인포그래픽 draws the passage\'s points as one card: its title and key message, the figures the passage gives (one it does not give is left out), its steps and its parts; kept on the 설명 tab with its card, saved to a note under its own name',async()=>{
 const f=fixture();await f.sync();
 const made=popupFor(f,M7_LONG);
 f.aiReplies.push('```json\n'+JSON.stringify(GRAPHIC)+'\n```\n'+DIAGRAM);
 doKind(f,made,'infographic');await settle(40);
 const card=cardOf(f),ig=card.querySelector('.sc-ig');
 assert.equal(card.querySelector('.sc-ra-inline-title').textContent,'Infographic');
 // The diagram on its plate, and the explanation under it as text.
 assert.deepEqual([...ig.querySelectorAll('.sc-ig-plate svg.sc-ig-picture text')].map(n=>n.textContent),['M7','95 C','80%']);
 const said=sel=>[...ig.querySelectorAll(sel)].map(n=>n.textContent);
 assert.deepEqual(said('.sc-ig-title'),['M7 survives heat']);
 assert.deepEqual(said('.sc-ig-takeaway'),['M7 keeps 80 percent of its activity at 95 C.']);
 assert.deepEqual(said('.sc-ig-num-value'),['80 percent','30 min'],'12-fold is not in the passage');
 assert.deepEqual(said('.sc-ig-steps li'),['Heat to 95 C','Hold 30 min','Measure activity']);
 assert.deepEqual(said('.sc-ig-part-name'),['Result','Meaning']);
 assert.deepEqual(said('.sc-ig-caveat'),['Caveat One temperature only.']);
 const sent=aiBodies(f)[0].messages;
 assert.match(sent[0].content,/one infographic for the researcher reading it/);
 assert.match(sent[1].content,/Then the diagram\./);
 assert.match(sent[1].content,/The passage \(p\. 4\): "Variant M7 retained 80 percent activity after 30 min at 95 C/);
 assert.match(sent[1].content,/The paper: "Thermostable polymerase evolution"/);
 assert.match(sent[1].content,/Write every string in English/);
 assert.match(sent[1].content,/never compute, round or invent one/);
 assert.equal(card.querySelector('.sc-ra-inline-note').textContent,'m1','who answered');
 const kept=f.sessionOf().data.ex;
 assert.equal(kept.length,1);assert.equal(kept[0].kind,'infographic');
 const turn=kept[0].thread.at(-1);
 assert.match(turn.content,/^## M7 survives heat\n\n\*\*M7 keeps 80 percent of its activity at 95 C\.\*\*/);
 assert.deepEqual(turn.graphic.numbers.map(n=>n.value),['80 percent','30 min'],'the card is kept with it');
 assert.match(turn.graphic.svg,/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 480 220">/,'and its diagram, as it was made again');
 assert.deepEqual(ReaderAssist.unmarkedButtons(card),[]);
 f.press(card.querySelector('[title="Save as a child note"]'));await settle(20);
 assert.match(f.notes.at(-1).html,/Infographic/);assert.match(f.notes.at(-1).html,/M7 survives heat/);
 // An answer that is not a card is said so, and nothing is kept.
 const again=popupFor(f,M7_LONG);f.aiReplies.push('Sorry, I cannot draw that.');
 doKind(f,again,'infographic');await settle(40);
 assert.equal(card.querySelector('.sc-ig'),null);
 assert.equal(card.querySelector('.sc-ra-inline-note').textContent,'The infographic answer could not be read. Try again.');
 assert.equal(f.sessionOf().data.ex.length,1);
 f.stop();
});

test('an infographic is a diagram with its explanation: 이미지 복사 puts the diagram drawn wide on white on the clipboard, 크게 보기 shows both over the paper and Esc takes it away; 다시 그리기 asks for the diagram alone and keeps the explanation; a card without one offers 그림 그리기',async()=>{
 const f=fixture();await f.sync();
 const made=popupFor(f,M7_LONG);
 f.aiReplies.push(JSON.stringify(GRAPHIC)+'\n'+DIAGRAM);
 doKind(f,made,'infographic');await settle(40);
 const card=cardOf(f),picture=card.querySelector('.sc-ig .sc-ig-plate svg.sc-ig-picture');
 assert.ok(picture,'a diagram in the card');
 const copy=card.querySelector('[title="Copy image"]'),larger=card.querySelector('[title="View larger"]');
 assert.ok(copy&&larger);
 assert.equal(copy.getAttribute('data-safe'),'view');assert.equal(larger.getAttribute('data-safe'),'view');
 assert.deepEqual([...card.querySelectorAll('.sc-ra-msg-actions button')].map(b=>b.getAttribute('title')).slice(0,4),['Copy image','View larger','Draw again','Copy answer']);
 assert.equal(card.querySelector('[title="Draw again"]').getAttribute('data-opens'),'ai','it asks the AI');
 // 이미지 복사: the picture as a PNG, put on the clipboard as an image.
 const IG=require('../src/infographic.js'),toPNG=IG.toPNG,asked=[],put=[];
 IG.toPNG=async(doc,g,opts)=>{asked.push([g.title,opts.page,opts.source,opts.width]);return 'data:image/png;base64,iVBORw0KGgo=';};
 const had=globalThis.Components;
 const C={interfaces:{imgITools:{},nsITransferable:{},nsIClipboard:{kGlobalClipboard:1}},classes:{
  '@mozilla.org/image/tools;1':{getService:()=>({decodeImageFromArrayBuffer:(buffer,type)=>({bytes:buffer.byteLength,type})})},
  '@mozilla.org/widget/transferable;1':{createInstance:()=>({flavors:[],init(){},addDataFlavor(k){this.flavors.push(k);},setTransferData(k,v){this.data=[k,v];}})},
  '@mozilla.org/widget/clipboard;1':{getService:()=>({setData:(tr,owner,which)=>put.push([tr.flavors,tr.data,which])})}}};
 globalThis.Components=C;
 try{
  f.press(copy);await settle(20);
  assert.deepEqual(asked,[['M7 survives heat',4,'Thermostable polymerase evolution',undefined]],'its page and the paper go on the copy');
  assert.equal(put.length,1);assert.deepEqual(put[0][0],['application/x-moz-nativeimage']);assert.equal(put[0][1][1].type,'image/png');
  assert.equal(card.querySelector('.sc-ra-inline-note').textContent,'Image copied.');
  IG.toPNG=async()=>'';
  f.press(copy);await settle(20);
  assert.equal(put.length,1);assert.equal(card.querySelector('.sc-ra-inline-note').textContent,'Could not copy the image.');
 }finally{IG.toPNG=toPNG;if(had===undefined)delete globalThis.Components;else globalThis.Components=had;}
 // 크게 보기: drawn again, wider, over the paper; its buttons say what they do; Esc closes it and nothing is left.
 const focused=[],HE=f.win.HTMLElement.prototype,focus=HE.focus;
 HE.focus=function(){focused.push(this);};
 try{f.press(larger);await settle(5);}finally{HE.focus=focus;}
 const view=f.doc.querySelector('.sc-ig-view');
 assert.ok(view);assert.equal(view.getAttribute('role'),'dialog');
 assert.equal(view.querySelector('.sc-ig-view-title').textContent,'Infographic · p. 4');
 const big=view.querySelector('.sc-ig-plate svg.sc-ig-picture');
 assert.equal(big.getAttribute('viewBox'),'0 0 480 220');
 assert.match(view.querySelector('.sc-ig-view-picture').getAttribute('style'),/width:\s*900px/,'as wide as the reader allows');
 assert.equal(view.querySelector('.sc-ig-title').textContent,'M7 survives heat','with its explanation');
 assert.deepEqual(ReaderAssist.unmarkedButtons(view),[]);
 assert.ok(focused.length&&focused.at(-1)===view.querySelector('[title="Close"]'),'the focus on its 닫기');
 f.doc.dispatchEvent(Object.assign(new f.win.Event('keydown',{bubbles:true,cancelable:true}),{key:'Escape'}));await settle(5);
 assert.ok(!f.doc.querySelector('.sc-ig-view'),'Esc takes it away');
 assert.equal(card.hidden,false,'and leaves the card');
 f.press(larger);await settle(5);
 f.press(f.doc.querySelector('.sc-ig-view [title="Close"]'));await settle(5);
 assert.ok(!f.doc.querySelector('.sc-ig-view'),'닫기 takes it away');
 // A press beside the picture takes it away too; a press on the picture does not.
 f.press(larger);await settle(5);
 f.press(f.doc.querySelector('.sc-ig-view svg.sc-ig-picture'));await settle(5);
 assert.ok(f.doc.querySelector('.sc-ig-view'),'a press on the picture leaves it');
 f.press(f.doc.querySelector('.sc-ig-view'));await settle(5);
 assert.ok(!f.doc.querySelector('.sc-ig-view'),'a press beside it takes it away');
 f.press(larger);await settle(5);
 f.stop();
 assert.ok(!f.doc.querySelector('.sc-ig-view'),'and goes with the session');
});

test('다시 그리기 asks for the diagram alone with what the explanation says, draws it in place of the old one and keeps it; a picture that does not come leaves the one it had; a card without a diagram offers 그림 그리기',async()=>{
 const f=fixture();await f.sync();
 const made=popupFor(f,M7_LONG);
 f.aiReplies.push(JSON.stringify(GRAPHIC)+'\n'+DIAGRAM);
 doKind(f,made,'infographic');await settle(40);
 const card=cardOf(f),words=()=>[...card.querySelectorAll('.sc-ig-plate svg text')].map(n=>n.textContent);
 assert.deepEqual(words(),['M7','95 C','80%']);
 let release;f.aiReplies.push(()=>new Promise(r=>{release=()=>r({status:200,response:{choices:[{message:{content:'Here:\n```svg\n'+DIAGRAM_OF(['M7 enzyme','heat','activity'])+'\n```'}}]}});}));
 f.press(card.querySelector('[title="Draw again"]'));await settle(10);
 assert.equal(card.querySelector('.sc-ig-plate').getAttribute('data-drawing'),'true','the plate says it is drawing');
 assert.equal(card.querySelector('.sc-ig-wait').textContent,'Drawing the picture…');
 assert.equal(card.querySelector('.sc-ig-title').textContent,'M7 survives heat','the explanation stays meanwhile');
 assert.equal(card.querySelector('[title="Draw again"]').disabled,true,'one drawing at a time');
 release();await settle(40);
 const asked=aiBodies(f).at(-1).messages;
 assert.match(asked[0].content,/Answer with the <svg> element alone/);
 assert.match(asked[1].content,/What it says: "M7 survives heat — M7 keeps 80 percent of its activity at 95 C\."/);
 assert.match(asked[1].content,/The passage \(p\. 4\): "Variant M7 retained/);
 assert.deepEqual(words(),['M7 enzyme','heat','activity'],'the new diagram in place of the old');
 assert.equal(card.querySelector('.sc-ig-title').textContent,'M7 survives heat');
 assert.equal(card.querySelector('.sc-ra-inline-note').textContent,'The picture was drawn again.');
 const turn=f.sessionOf().data.ex[0].thread.at(-1);
 assert.match(turn.graphic.svg,/>M7 enzyme</,'kept with the card');
 assert.equal(turn.graphic.title,'M7 survives heat');
 // An answer without a diagram leaves the one it had.
 f.aiReplies.push('Sorry, I cannot draw that.');
 f.press(card.querySelector('[title="Draw again"]'));await settle(40);
 assert.deepEqual(words(),['M7 enzyme','heat','activity']);
 assert.equal(card.querySelector('.sc-ra-inline-note').textContent,'The picture could not be drawn. Try again.');
 assert.equal(card.querySelector('.sc-ig-plate').getAttribute('data-drawing'),null);
 // A card without a diagram (an early one that was kept, or an answer that drew none) shows its explanation and offers 그림 그리기.
 const plain=popupFor(f,M7_LONG);
 f.aiReplies.push(JSON.stringify(GRAPHIC));
 doKind(f,plain,'infographic');await settle(40);
 assert.equal(card.querySelector('.sc-ig-plate'),null);
 assert.equal(card.querySelector('.sc-ig-title').textContent,'M7 survives heat');
 const titles=[...card.querySelectorAll('.sc-ra-msg-actions button')].map(b=>b.getAttribute('title'));
 assert.ok(!titles.includes('Copy image')&&!titles.includes('View larger'),'nothing to copy or enlarge');
 assert.equal(titles[0],'Draw the picture');
 f.aiReplies.push(DIAGRAM);
 f.press(card.querySelector('[title="Draw the picture"]'));await settle(40);
 assert.deepEqual(words(),['M7','95 C','80%']);
 assert.ok(card.querySelector('[title="Copy image"]')&&card.querySelector('[title="Draw again"]'));
 assert.deepEqual(ReaderAssist.unmarkedButtons(card),[]);
 f.stop();
});

test('a line of the selection popup puts the selection away once it has done its work, and Zotero\'s popup with it: the card it opened stays where the popup was; a key does what a press does; 복사 shows 복사됨 a moment first, and leaves a selection made since then alone',async()=>{
 const f=fixture();await f.sync();
 const cleared=[],core=f.reader._internalReader;
 core._primaryView.clearSelection=()=>cleared.push('primary');
 core._secondaryView={clearSelection:()=>cleared.push('secondary')};
 let {made,box}=shownPopup(f,M7);
 f.aiReplies.push('It is the headline result.');
 doKind(f,made,'explain');await settle(40);
 assert.deepEqual(cleared,['primary','secondary'],'each view\'s selection, and its popup, put away');
 assert.equal(cardOf(f).hidden,false,'the card stays where the popup was');
 assert.equal(cardOf(f).querySelector('.sc-ra-inline-title').textContent,'Explain');
 // A key of the menu does the same.
 cleared.length=0;box.remove();({made,box}=shownPopup(f,M7));
 menuKey(f,f.viewDoc.body,{key:'c',code:'KeyC'});await settle(20);
 assert.equal(cardOf(f).querySelector('.sc-ra-inline-title').textContent,'Comment');
 assert.deepEqual(cleared,['primary','secondary']);
 // 복사: 복사됨 first, then the selection is put away.
 cleared.length=0;box.remove();({made,box}=shownPopup(f,M7));
 const copy=box.querySelector('[data-tool="copy"]');
 copy.dispatchEvent(new f.win.Event('click'));await settle(20);
 assert.equal(copy.querySelector('.sc-ra-mi-label').textContent,'Copied');
 assert.deepEqual(cleared,[],'not at once: 복사됨 is seen first');
 await new Promise(r=>setTimeout(r,760));
 assert.deepEqual(cleared,['primary','secondary']);
 // A selection made meanwhile has its own popup: the old one's 복사 leaves it be.
 cleared.length=0;box.remove();({made,box}=shownPopup(f,M7));
 box.querySelector('[data-tool="copy"]').dispatchEvent(new f.win.Event('click'));await settle(20);
 box.remove();({made,box}=shownPopup(f,M7));
 await new Promise(r=>setTimeout(r,760));
 assert.deepEqual(cleared,[]);
 f.stop();
});

test('a press on the paper puts the answer card away, as a press beside a popover does; not while its box holds words the reader typed, not while an answer is still coming, and never with another button than the first',async()=>{
 const f=fixture();await f.sync();
 const press=(init={})=>{const e=new f.win.Event('pointerdown',{bubbles:true,cancelable:true});Object.assign(e,{button:0},init);f.viewDoc.body.dispatchEvent(e);};
 f.aiReplies.push('It is the headline result.');
 doKind(f,popupFor(f,M7),'explain');await settle(40);
 const card=cardOf(f);assert.equal(card.hidden,false);
 press({button:2});
 assert.equal(card.hidden,false,'a press of the other button leaves it');
 typeInCard(f,'And the half-life?');
 press();
 assert.equal(card.hidden,false,'words typed in its box keep it');
 typeInCard(f,'');
 press();
 assert.equal(card.hidden,true,'a press on the paper puts it away');
 // An answer still coming keeps it: 닫기 and Esc close it then.
 let release;f.aiReplies.push(()=>new Promise(r=>{release=()=>r({status:200,response:{choices:[{message:{content:'Later.'}}]}});}));
 doKind(f,popupFor(f,M7),'explain');await settle(20);
 assert.equal(card.hidden,false);
 press();
 assert.equal(card.hidden,false,'an answer on its way keeps the card');
 release();await settle(40);
 assert.equal(card.querySelector('.sc-ra-inline-msg:last-child').textContent.includes('Later.'),true);
 press();
 assert.equal(card.hidden,true);
 f.stop();
});

test('the answer card is sized from the grip at its corner, its top-left corner held, within the room there is; the next card opens at that size, remembered; a double press goes back to the card\'s own size',async()=>{
 const f=fixture();await f.sync();
 Object.defineProperty(f.doc.documentElement,'clientWidth',{value:1360,configurable:true});
 Object.defineProperty(f.doc.documentElement,'clientHeight',{value:900,configurable:true});
 f.aiReplies.push(JSON.stringify(GRAPHIC)+'\n'+DIAGRAM);
 doKind(f,popupFor(f,M7_LONG),'infographic');await settle(40);
 const card=cardOf(f),grip=card.querySelector('.sc-ra-inline-grip');
 assert.ok(grip,'a grip at its corner');
 assert.equal(grip.getAttribute('role'),'separator');assert.equal(grip.getAttribute('aria-label'),'Resize the answer card');
 assert.equal(grip.getAttribute('title'),'Drag to resize the card (double-click for its own size)');
 card.getBoundingClientRect=()=>({left:300,top:200,right:720,bottom:560,width:420,height:360});
 const ev=(type,init)=>{const e=new f.win.Event(type,{bubbles:true,cancelable:true});Object.assign(e,{button:0,pointerId:3},init);grip.dispatchEvent(e);return e;};
 ev('pointerdown',{clientX:716,clientY:556});
 assert.equal(card.getAttribute('data-sizing'),'true');
 assert.equal(card.style.top,'200px');assert.equal(card.style.left,'300px');assert.equal(card.style.bottom,'','held by its top');
 ev('pointermove',{clientX:916,clientY:756});
 assert.deepEqual([card.style.width,card.style.height,card.style.maxHeight],['620px','560px','560px'],'200 wider, 200 taller');
 ev('pointermove',{clientX:2000,clientY:2000});
 assert.deepEqual([card.style.width,card.style.height],['1048px','688px'],'never past the window: 1360 − 12 − 300, 900 − 12 − 200');
 ev('pointermove',{clientX:100,clientY:100});
 assert.deepEqual([card.style.width,card.style.height],['300px','200px'],'never smaller than a card can be read at');
 ev('pointermove',{clientX:856,clientY:686});
 ev('pointerup',{});
 assert.equal(card.getAttribute('data-sizing'),null);
 assert.deepEqual(f.runtime.cache.readerAssist.inlineSize,{w:560,h:490},'remembered');
 // A press on the paper while sizing leaves it; after, the card is where it was put.
 assert.equal(card.hidden,false);
 // The next card opens at that size.
 f.aiReplies.push('It is the headline result.');
 doKind(f,popupFor(f,M7),'explain');await settle(40);
 assert.equal(card.style.width,'560px');assert.equal(card.style.height,'490px');
 assert.ok(parseFloat(card.style.maxHeight)>=160,'and no taller than the room it has');
 // A double press: the card's own size, and nothing remembered.
 grip.dispatchEvent(new f.win.Event('dblclick',{bubbles:true,cancelable:true}));
 assert.equal(f.runtime.cache.readerAssist.inlineSize,undefined);
 assert.equal(card.style.width,'420px');assert.equal(card.style.height,'');
 f.stop();
});

// The picture a test's infographic is drawn as: a PNG's first bytes, with its size (1920 × 960) where a PNG has it.
const PICTURE='data:image/png;base64,'+Buffer.from([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,7,128,0,0,3,192,8,6,0,0,0]).toString('base64');
const KEEP='Save as highlight and comment',KEPT='Saved as highlight and comment';
async function infographicCard(f){
 f.aiReplies.push(JSON.stringify(GRAPHIC)+'\n'+DIAGRAM);
 doKind(f,popupFor(f,M7_LONG),'infographic');await settle(40);
 return cardOf(f);
}
test('하이라이트·메모로 저장 keeps an infographic with one press: the passage highlighted with its words as the memo, written without Markdown\'s marks, and a child note that quotes that highlight and holds the picture; the button then says so and is done',async()=>{
 const f=fixture();await f.sync();
 const IG=require('../src/infographic.js'),toPNG=IG.toPNG,drawn=[];IG.toPNG=async(doc,g,opts)=>{drawn.push([g.title,opts.page,opts.source]);return PICTURE;};
 const saved=[];f.Z.Annotations={saveFromJSON:async(attachment,json)=>{saved.push(json);return {id:900,key:json.key,parentID:attachment.id};}};f.Z.DataObjectUtilities={generateKey:()=>'GRAPHIC2'};
 try{
  const card=await infographicCard(f),row=card.querySelector('.sc-ra-inline-keep'),b=f.byText(KEEP,row),note=()=>card.querySelector('.sc-ra-inline-note').textContent;
  assert.ok(b,'its words are on it');assert.equal(b.querySelector('.sc-ra-btn-text').textContent,KEEP);
  assert.equal(b.getAttribute('data-writes'),'library');assert.match(b.getAttribute('title'),/puts the picture in a child note/);
  assert.equal(row.closest('.sc-ra-inline-body'),null,'under the answer, in sight however long that is');assert.equal(row.closest('.sc-ra-inline-line').nextElementSibling.classList.contains('sc-ra-inline-foot'),true);
  f.press(b);await settle(30);
  assert.equal(saved.length,1);assert.equal(saved[0].type,'highlight');assert.equal(saved[0].key,'GRAPHIC2');
  assert.match(saved[0].text,/^Variant M7 retained 80 percent activity/);
  assert.equal(saved[0].comment,'M7 survives heat\nM7 keeps 80 percent of its activity at 95 C.\n\nKey figures\n• 80 percent activity kept\n• 30 min at 95 C\n\nSteps\n1. Heat to 95 C\n2. Hold 30 min\n3. Measure activity\n\nResult\n• M7 keeps its activity\n\nMeaning\n• Fit for fast PCR\n\nCaveat: One temperature only.\n\n— AI explanation · m1');
  assert.doesNotMatch(saved[0].comment,/\*\*|^#|^- /m,'a memo shows Markdown as it is written');
  assert.deepEqual(drawn,[['M7 survives heat',4,'Thermostable polymerase evolution']],'the picture 이미지 복사 makes');
  assert.equal(f.notes.length,1);assert.equal(f.notes[0].id,10,'under the paper');
  const html=f.notes[0].html;
  assert.match(html,/^<div><h1>Infographic — Thermostable polymerase evolution<\/h1><blockquote><p><span class="highlight">GRAPHIC2<\/span><\/p><\/blockquote><p><img data-attachment-key="PICTURE1" width="640" height="320"\/><\/p><h2>M7 survives heat<\/h2>/,'the quote, the picture, then the words');
  assert.doesNotMatch(html,/<strong>Q\./,'the passage is not said twice');
  assert.equal(f.notes[0].blob.type,'image/png');assert.equal(f.notes[0].blob.size,29);
  assert.equal(note(),'The picture is in a child note.');
  const done=f.byText(KEPT,card);assert.equal(done.disabled,true);assert.equal(f.byText('Saved as an annotation',card).disabled,true,'and the icon that saves the memo alone');
  f.press(done);await settle(10);assert.equal(saved.length,1);assert.equal(f.notes.length,1);
  assert.deepEqual(ReaderAssist.unmarkedButtons(card),[]);
  // Drawn again, the new picture can be kept too: a note more, and no second highlight.
  f.aiReplies.push(DIAGRAM);f.press(f.byText('Draw again',card));await settle(40);
  f.press(f.byText(KEEP,card));await settle(30);
  assert.equal(saved.length,1);assert.equal(f.notes.length,2);assert.equal(f.byText(KEPT,card).disabled,true);
  // The next infographic is another one; an answer that is not one has no such button.
  await infographicCard(f);assert.equal(f.byText(KEEP,card).disabled,false);
  f.aiReplies.push('It is the headline result.');doKind(f,popupFor(f,M7),'explain');await settle(40);
  assert.equal(row.hidden,true);assert.equal(row.children.length,0);
 }finally{IG.toPNG=toPNG;}
 f.stop();
});

test('a save that stops halfway says what was kept, and the next press does the rest alone; a picture that cannot be drawn leaves the words; a PDF by itself in the library gets the highlight; a card closed meanwhile is saved both ways all the same',async()=>{
 const f=fixture();await f.sync();
 const IG=require('../src/infographic.js'),toPNG=IG.toPNG;IG.toPNG=async()=>PICTURE;
 const saved=[];let hold=null;
 f.Z.Annotations={saveFromJSON:async(attachment,json)=>{if(hold)await hold;saved.push(json);return {id:900+saved.length,key:json.key,parentID:attachment.id};}};f.Z.DataObjectUtilities={generateKey:()=>'GRAPHIC3'};
 const library=f.runtime.libraryService,make=library.createPictureNote,note=()=>cardOf(f).querySelector('.sc-ra-inline-note').textContent;
 try{
  // The highlight cannot be written: nothing is claimed, and nothing half done is left.
  let card=await infographicCard(f);const attachment=f.Z.Items.get(11);
  attachment.isEditable=()=>false;f.press(f.byText(KEEP,card));await settle(30);
  assert.match(note(),/read-only/);assert.equal(saved.length,0);assert.equal(f.notes.length,0);assert.equal(f.byText(KEEP,card).disabled,false);
  attachment.isEditable=()=>true;
  // The note cannot: the highlight stands, and a press makes the note alone.
  library.createPictureNote=async()=>{throw new Error('The database is busy');};
  f.press(f.byText(KEEP,card));await settle(30);
  assert.equal(saved.length,1);assert.equal(f.notes.length,0);assert.match(note(),/^The highlight and its comment were saved\. The child note could not be made: /);
  assert.equal(f.byText(KEEP,card).disabled,false);
  library.createPictureNote=make;f.press(f.byText(KEEP,card));await settle(30);
  assert.equal(saved.length,1,'not highlighted twice');assert.equal(f.notes.length,1);assert.equal(f.byText(KEPT,card).disabled,true);
  assert.match(f.notes[0].html,/>GRAPHIC3</,'the note quotes the highlight made before');
  // The picture cannot be drawn: the note has the words.
  IG.toPNG=async()=>{throw new Error('no canvas');};
  card=await infographicCard(f);f.press(f.byText(KEEP,card));await settle(30);
  assert.equal(f.notes.length,2);assert.doesNotMatch(f.notes[1].html,/<img/);assert.match(f.notes[1].html,/M7 survives heat/);
  assert.equal(note(),'The picture could not be added, so the child note has the text only.');
  IG.toPNG=async()=>PICTURE;
  // The icons one by one come to the same: the button then has nothing left to do.
  card=await infographicCard(f);f.press(f.byText(SAVE_ANNOTATION,card));await settle(30);
  assert.equal(f.byText(KEEP,card).disabled,false,'the picture is still to be kept');
  f.press(card.querySelector('[title="Save as a child note"]'));await settle(30);
  assert.equal(note(),'Saved as a child note with the picture.');assert.equal(f.byText(KEPT,card).disabled,true);
  assert.equal(f.notes.length,3);assert.match(f.notes[2].html,/<img data-attachment-key="PICTURE1"/);
  // Closed while the highlight is being written: both are kept, for the passage of that card.
  let go;hold=new Promise(r=>{go=r;});
  card=await infographicCard(f);const before=saved.length;f.press(f.byText(KEEP,card));await settle(10);
  assert.equal(f.byText('Saving…',card).disabled,true,'one save at a time');
  f.press(card.querySelector('[title="Close answer card"]'));go();hold=null;await settle(40);
  assert.equal(card.hidden,true);assert.equal(saved.length,before+1);assert.equal(f.notes.length,4);assert.match(f.notes[3].html,/<img data-attachment-key="PICTURE1"/);
  // A PDF with no paper above it: a note could be no one's child.
  const parent=f.Z.Items.get(10),regular=parent.isRegularItem;parent.isRegularItem=()=>false;
  try{
   card=await infographicCard(f);f.press(f.byText(KEEP,card));await settle(30);
   assert.equal(f.notes.length,4);assert.equal(note(),'This PDF has no parent item, so no child note was made.');
   assert.equal(f.byText(KEPT,card).disabled,true);
  }finally{parent.isRegularItem=regular;}
 }finally{IG.toPNG=toPNG;library.createPictureNote=make;}
 f.stop();
});

test('the 설명 tab saves a kept infographic to a note with its picture, the questions asked after it as text; opened again from there, it can still be kept both ways',async()=>{
 const f=fixture();await f.open();
 const IG=require('../src/infographic.js'),toPNG=IG.toPNG;IG.toPNG=async()=>PICTURE;
 try{
  const card=await infographicCard(f);f.aiReplies.push('Because its core is packed more tightly.');
  typeInCard(f,'Why does it survive?');f.press(card.querySelector('.sc-ra-send'));await settle(40);
  f.press(card.querySelector('[title="Close answer card"]'));await settle(5);
  const row=paneOf(f,'explain').querySelector('.sc-st-ex');assert.ok(row,'kept on the tab');
  f.press(row.querySelector('[title="Save as a child note"]'));await settle(30);
  const html=f.notes.at(-1).html;
  assert.match(html,/<img data-attachment-key="PICTURE1" width="640" height="320"\/>/);assert.match(html,/M7 survives heat/);assert.match(html,/Why does it survive\?/);assert.match(html,/packed more tightly/);
  f.press(row.querySelector('[title="Ask a follow-up"]'));await settle(20);
  assert.equal(card.hidden,false);assert.equal(f.byText(KEEP,card).disabled,false,'a question asked after it does not take its button away');
  f.press(card.querySelector('[title="Close answer card"]'));await settle(5);
  await infographicCard(f);f.press(card.querySelector('[title="Close answer card"]'));await settle(5);
  f.press(paneOf(f,'explain').querySelector('.sc-st-ex [title="Ask a follow-up"]'));await settle(20);
  assert.equal(f.byText(KEEP,card).disabled,false);
 }finally{IG.toPNG=toPNG;}
 f.stop();
});

/* A stand-in for the browser's layout of the card: its box from its own style, `bar` wide and 41 tall while folded. */
function layCard(f,card,size={vw:1360,vh:900,tall:360,bar:230}){
 for(const [k,v] of [['clientWidth','vw'],['clientHeight','vh']])Object.defineProperty(f.doc.documentElement,k,{get:()=>size[v],configurable:true});
 const box=()=>{
  const px=k=>Number.parseFloat(card.style[k]),folded=card.getAttribute('data-folded')==='true';
  const w=folded?size.bar:px('width')||420,h=folded?41:Math.min(px('maxHeight')||1e9,px('height')||size.tall),left=px('left')||0,top=Number.isFinite(px('top'))?px('top'):size.vh-(px('bottom')||0)-h;
  return {left,top,right:left+w,bottom:top+h,width:w,height:h};
 };
 card.getBoundingClientRect=box;for(const [k,v] of [['offsetWidth','width'],['offsetHeight','height']])Object.defineProperty(card,k,{get:()=>box()[v],configurable:true});
 return {size,box};
}
test('카드 접기 folds the answer card to its head for a moment: the page under it can be pressed and read, Esc there leaves it, what was typed stays, and the same press opens it again just where it was; the next card opens unfolded',async()=>{
 const f=fixture();await f.sync();
 const card=await infographicCard(f),{box}=layCard(f,card),fold=card.querySelector('.sc-ra-inline-fold');
 card.style.left='300px';card.style.top='';card.style.bottom='200px';card.style.maxHeight='500px';
 const buttons=[...card.querySelectorAll('.sc-ra-inline-head button')].map(b=>b.getAttribute('title'));
 assert.deepEqual(buttons.slice(-2),['Fold answer card','Close answer card'],'beside 닫기');
 assert.equal(fold.getAttribute('data-safe'),'view');assert.equal(fold.getAttribute('aria-expanded'),'true');
 const at=box();typeInCard(f,'And the half-life?');
 f.press(fold);await settle(5);
 assert.equal(card.getAttribute('data-folded'),'true');assert.equal(card.hidden,false);
 assert.equal(fold.getAttribute('title'),'Unfold answer card');assert.equal(fold.getAttribute('aria-label'),'Unfold answer card');assert.equal(fold.getAttribute('aria-expanded'),'false');
 assert.deepEqual([box().right,box().top],[at.right,at.top],'the bar stands where the head and its buttons were, though the card grew upwards');
 // The page is worked on: a press on it, and Esc there, leave the bar.
 typeInCard(f,'');
 f.viewDoc.body.dispatchEvent(Object.assign(new f.win.Event('pointerdown',{bubbles:true,cancelable:true}),{button:0}));
 assert.equal(card.hidden,false,'a press on the paper puts an open card away, not a folded one');
 f.viewDoc.body.dispatchEvent(Object.assign(new f.win.Event('keydown',{bubbles:true,cancelable:true}),{key:'Escape'}));
 f.doc.body.dispatchEvent(Object.assign(new f.win.Event('keydown',{bubbles:true,cancelable:true}),{key:'Escape'}));
 assert.equal(card.hidden,false);
 typeInCard(f,'And the half-life?');
 f.press(fold);await settle(5);
 assert.equal(card.getAttribute('data-folded'),null);assert.equal(fold.getAttribute('aria-expanded'),'true');assert.equal(fold.getAttribute('title'),'Fold answer card');
 assert.match(card.querySelector('.sc-ra-inline-foot .sc-ra-input').textContent,/half-life/,'what was typed is still there');
 assert.ok(card.querySelector('.sc-ig'),'and the infographic');
 // Folded again, Esc in the bar closes it; the next card opens whole.
 f.press(fold);await settle(5);
 fold.dispatchEvent(Object.assign(new f.win.Event('keydown',{bubbles:true,cancelable:true}),{key:'Escape'}));
 assert.equal(card.hidden,true);
 f.aiReplies.push('It is the headline result.');doKind(f,popupFor(f,M7),'explain');await settle(40);
 assert.equal(card.hidden,false);assert.equal(card.getAttribute('data-folded'),null);assert.equal(fold.getAttribute('title'),'Fold answer card');
 f.stop();
});

test('a folded card is dragged aside by its bar and opens from there, upwards at the window\'s foot, and goes back there when it is folded again; a double press on the head folds and opens it too; a window made smaller keeps the bar in reach; an answer still coming goes on',async()=>{
 const f=fixture();await f.sync();
 const card=await infographicCard(f),{box,size}=layCard(f,card),fold=card.querySelector('.sc-ra-inline-fold'),head=card.querySelector('.sc-ra-inline-head');
 const ev=(type,init)=>{const e=new f.win.Event(type,{bubbles:true,cancelable:true});Object.assign(e,{button:0,pointerId:3},init);head.dispatchEvent(e);};
 const flip=async()=>{f.press(fold);await settle(2);};
 const drag=(dx,dy)=>{const b=box();ev('pointerdown',{clientX:b.left+20,clientY:b.top+20});ev('pointermove',{clientX:b.left+20+dx,clientY:b.top+20+dy});ev('pointerup',{});};
 card.style.left='300px';card.style.top='200px';card.style.bottom='';
 // A double press on the head folds it, and another opens it where it was.
 const twice=()=>{ev('pointerdown',{clientX:320,clientY:210});ev('pointerup',{});ev('pointerdown',{clientX:320,clientY:210});ev('pointerup',{});ev('dblclick',{});};
 twice();assert.equal(card.getAttribute('data-folded'),'true');assert.deepEqual([box().left,box().top],[490,200]);
 twice();assert.equal(card.getAttribute('data-folded'),null);assert.deepEqual([box().left,box().top],[300,200]);
 // Dragged to the window's foot: it opens upwards from the bar, all of it in the window.
 await flip();drag(500,600);
 const bar=box();assert.deepEqual([bar.left,bar.top],[990,800]);
 await flip();
 assert.deepEqual([box().right,box().bottom],[bar.right,bar.bottom],'its buttons\' edge and its foot are the bar\'s');assert.equal(card.style.top,'');
 assert.ok(box().top>=52);assert.equal(box().height,360);
 // Folded again, it goes back to where it was put; with room under it, it opens downwards.
 await flip();assert.deepEqual([box().left,box().top],[990,800]);
 drag(-600,-700);const high=box();assert.equal(high.top,100);
 await flip();assert.equal(box().top,100);assert.equal(card.style.bottom,'');assert.equal(box().right,high.right);
 // Near the left edge the card still opens inside the window.
 await flip();drag(-380,0);await flip();assert.equal(box().left,12);
 // The window made smaller while the bar stands at its far corner.
 await flip();drag(1200,700);assert.ok(box().left>1000&&box().top>700);
 size.vw=700;size.vh=500;f.sessionOf().onResize();
 assert.ok(box().left<=620&&box().top<=456,'the bar is in reach: '+JSON.stringify(box()));
 f.press(card.querySelector('[title="Close answer card"]'));await settle(2);size.vw=1360;size.vh=900;
 // An answer still coming goes on behind the bar, which says so with 중지.
 let release;f.aiReplies.push(()=>new Promise(r=>{release=()=>r({status:200,response:{choices:[{message:{content:'Later.'}}]}});}));
 doKind(f,popupFor(f,M7),'explain');await settle(20);
 await flip();assert.equal(card.getAttribute('data-folded'),'true');assert.equal(f.byText('Stop',head).hidden,false);
 release();await settle(40);
 assert.equal(f.byText('Stop',head).hidden,true);assert.equal(card.getAttribute('data-folded'),'true','it opens when the reader opens it');
 await flip();assert.match(card.querySelector('.sc-ra-inline-body').textContent,/Later\./);
 f.stop();
});

test('a selection over line ends is read as its words: a word broken at a hyphen is one word again, a compound keeps its hyphen, and 설명 sends it so',async()=>{
 const f=fixture();await f.sync();
 const made=popupFor(f,{text:'The enzyme was quantita-\ntively retained in the DNA-\nbinding assay and\nthe self-\nassembly step.',position:{pageIndex:3,rects:[[80,664,200,676]]}});
 f.aiReplies.push('It is kept.');
 doKind(f,made,'explain');await settle(40);
 assert.match(aiBodies(f)[0].messages[0].content,/"The enzyme was quantitatively retained in the DNA-binding assay and the self-assembly step\."/);
 assert.equal(cardOf(f).querySelector('.sc-ra-inline-quote').textContent,'The enzyme was quantitatively retained in the DNA-binding assay and the self-assembly step.');
 f.stop();
});

test('the selection popup\'s lines show their whole names: no ellipsis, no clipping (one to a line, as a menu)',async()=>{
 const f=fixture();await f.sync();
 const made=popupFor(f,M7);
 for(const group of [made[0],made[1]]){
  const css=group.getAttribute('style')||'';
  assert.match(css,/flex-direction:\s*column/,'a group is a column of lines');
  for(const b of group.querySelectorAll('button')){
   const style=b.getAttribute('style')||'';
   assert.doesNotMatch(style,/ellipsis|overflow:\s*hidden/,labelOf(b));
   assert.match(style,/white-space:\s*nowrap/,'a name is never broken inside');
   assert.match(style,/width:\s*100%/,'and a line is as wide as the popup');
  }
 }
 f.stop();
});

test('the layout translation is given each page\'s own text, where every run stands in what size and font, and the reader\'s choice of 레이아웃 번역 글꼴',async()=>{
 const LTmod=globalThis.CustomStyleLayoutTranslate||require('../src/layout-translate.js');
 const Schema=require('../src/settings-schema.js');
 const real=LTmod.create,made=[];
 LTmod.create=ctx=>{made.push(ctx);return real(ctx);};
 try{
  const f=fixture({settings:{layoutFont:'serif'}});await f.sync();
  const ctx=made.at(-1),session=f.sessionOf(),asked=[];
  f.reader._internalReader._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:{numPages:3,getPage:async n=>{asked.push(n);
   if(n===3)throw new Error('the page cannot be read');
   return {view:[0,0,612,792],rotate:0,
    async getTextContent(){return {items:[{str:'Abstract',transform:[11,0,0,11,72,700],width:50,height:11,fontName:'f1'},{str:'We study polymerases.',transform:[9,0,0,9,72,680],width:120,height:9,fontName:'f2'}],styles:{f1:{fontFamily:'sans-serif'},f2:{fontFamily:'serif'}}};},
    async getOperatorList(){return {};},
    commonObjs:{has:()=>true,get:id=>id==='f1'?{name:'ABCDEF+Helvetica-Bold',bold:true,italic:false}:{name:'ABCDEF+TimesNewRomanPSMT',bold:false,italic:false}}};}}};
  assert.equal(typeof ctx.pageText,'function');
  const look=await ctx.pageText(session,2);
  assert.deepEqual(asked,[2],'the page asked for, and no other');
  assert.equal(look.width,612);assert.equal(look.height,792);assert.deepEqual(Array.from(look.transform),[1,0,0,-1,0,792]);
  assert.equal(look.items.length,2);
  const [head,body]=look.items;
  assert.equal(head.str,'Abstract');assert.equal(head.fontSize,11);assert.equal(head.x,72);
  assert.equal(head.y,792-700-11,'from the top of the page down to the top of the line');assert.equal(head.h,11);
  assert.equal(head.fontName,'ABCDEF+Helvetica-Bold');assert.equal(head.bold,true);assert.equal(head.fontFamily,'sans-serif');
  assert.equal(body.fontSize,9);assert.equal(body.fontName,'ABCDEF+TimesNewRomanPSMT');assert.equal(body.fontFamily,'serif');
  assert.equal(await ctx.pageText(session,3),null,'a page that cannot be read gives nothing, and nothing is thrown');
  assert.equal(ctx.layoutFont(),'serif');
  f.stop();
  const g=fixture();await g.sync();
  assert.equal(made.at(-1).layoutFont(),'match','the original\'s face unless the reader chose one');
  g.stop();
 }finally{LTmod.create=real;}
 const spec=Schema.schema.settings.find(s=>s.key==='layoutFont');
 assert.equal(spec.category,'ai');assert.equal(spec.type,'select');assert.equal(spec.default,'match');
 assert.deepEqual(spec.options.map(o=>o.value),['match','sans','serif']);
 for(const ok of ['match','sans','serif'])assert.equal(Schema.validate('layoutFont',ok),ok);
 assert.throws(()=>Schema.validate('layoutFont','gothic'));
 const at=Schema.schema.settings.findIndex(s=>s.key==='layoutFont');
 assert.equal(Schema.schema.settings[at-1].key,'dictionaryKey','with the reader\'s other choices for a PDF');
});

test('the cited works stand in the order of their numbers, the numbers in a column one width wide, and a raised number finds the sentence that cites it',async()=>{
 // The list as a two-column page reads it: 10 first. The Introduction cites 10 by a raised number, kept beside its text.
 const structured={...citingPaper(),
  sections:[
   {heading:'Introduction',level:1,page:2,kind:'body',paragraphs:[{sentences:[{...sent('Oxides charge on contact in dry air.',2,100),cites:['10']}]}]},
   {heading:'Results',level:1,page:4,kind:'body',paragraphs:[para(4,'Grains exchange charge as reported before [1, 2].')]}],
  references:[
   {page:7,text:'10. Hale, R. et al. Charging of oxide grains. J. Grains 13, 25–61 (2022).'},
   {page:7,text:'1. Tesson, F. et al. Systematic view of antiviral systems. Nat. Commun. 13, 2561 (2022).'},
   {page:7,text:'2. Payne, L. J. et al. PADLOC web server. Nucleic Acids Res. 49 (2021).'}]};
 const f=fixture({structured});await f.open();await goTab(f,'cites',40);
 const pane=paneOf(f,'cites'),cards=()=>[...pane.querySelectorAll('.sc-st-cite')];
 assert.deepEqual(cards().map(c=>c.getAttribute('data-ref')),['ref:1','ref:2','ref:10']);
 assert.deepEqual(cards().map(c=>c.querySelector('.sc-ref-num').textContent),['1','2','10']);
 const list=pane.querySelector('.sc-st-list');
 assert.equal(list.style.getPropertyValue('--sc-ref-digits'),'2','the column is as wide as two digits');
 const css=READER_CSS;
 assert.match(css,/\.sc-st-cite \.sc-ref-num\{min-width:calc\(var\(--sc-ref-digits,2\) \* 1ch\);text-align:end;/,'set flush right in that column');
 assert.ok(f.byText('Cited on p. 3',cards()[2]),'the page of the raised number');
 f.aiReplies.push('It is cited for contact charging of oxides.');
 f.press(f.byText('Why cited',cards()[2]));await settle(60);
 assert.equal(aiBodies(f).length,1,'asked, where it said no sentence cites it');
 assert.match(aiBodies(f)[0].messages[1].content,/CITING SENTENCES:\n\[p\. 3, Introduction\] Oxides charge on contact in dry air\.$/);
 assert.equal(cards()[2].querySelector('.sc-ra-error'),null);
 // The pinned come first, and the rest keep their numbers' order.
 f.press(f.byText('Pin',cards()[2]));await settle(5);
 assert.deepEqual(cards().map(c=>c.getAttribute('data-ref')),['ref:10','ref:1','ref:2']);
 f.stop();
});

/* ---- a citation or a figure number of the layout translation, pressed -------------------------------- */
test('a citation of the layout translation pressed opens the citation card as the original\'s does, with the original\'s sentence of that paragraph; a figure number opens the figure beside, Shift+press large',async()=>{
 const LTmod=globalThis.CustomStyleLayoutTranslate||require('../src/layout-translate.js');
 const real=LTmod.create,made=[];
 LTmod.create=ctx=>{made.push(ctx);return real(ctx);};
 try{
  const f=fixture({structured:citingPaper()});await f.open();
  sdtFor(f,CITING_SDT);
  const ctx=made.at(-1),session=f.sessionOf();
  assert.equal(typeof ctx.openLink,'function');assert.equal(typeof ctx.linkTargets,'function');
  const reply=citeReplies(f,'It is cited as the survey of defence systems (Introduction, p. 3).');f.aiReplies.push(reply,reply,reply);
  assert.equal(ctx.openLink(session,{kind:'cite',numbers:[1],label:'1',unit:'1',which:'primary',rect:{left:10,top:20,right:16,bottom:30}}),true);
  await settle(80);
  const card=f.doc.querySelector('.sc-cite-card');
  assert.equal(card.hidden,false,'the card opens');assert.match(card.textContent,/\[1\]/,'named by the number pressed');
  assert.match(aiBodies(f)[0].messages[1].content,/\[p\. 3, Introduction\] Antiviral systems \[1\] are widespread in bacteria and archaea\./,'with the sentence of the paragraph pressed in');
  assert.deepEqual(ctx.linkTargets(session).refs.map(r=>r.num),[1,2],'the panel\'s reference list, for the links\' names');
  assert.equal(ctx.openLink(session,{kind:'cite',numbers:[],unit:'1'}),false,'no number, nothing');
  f.stop();
  // A figure number: the figure opens beside the page, or large with Shift.
  const g=fixture();await g.open();
  const gctx=made.at(-1),gs=g.sessionOf();
  // Pressed before the panel has read its figures: they are read, then it opens.
  assert.equal(gctx.openLink(gs,{kind:'fig',fig:'main:1',which:'primary'}),true);
  await settle(40);
  assert.ok(gctx.linkTargets(gs).figures.some(x=>x.id==='main:1'),'the panel\'s figures, for the links');
  assert.equal(gs.figOpen,true,'the figure opens beside the page');assert.equal(g.doc.querySelector('.sc-fig').hidden,false);
  // The panels a figure number of the translation names ("그림 1b") come with it.
  gctx.openLink(gs,{kind:'fig',fig:'main:1',which:'primary',panels:['b']});await settle(20);
  assert.deepEqual(gs.figPanels,['b'],'the panel the translation names');
  gctx.openLink(gs,{kind:'fig',fig:'main:1',which:'primary',shift:true});await settle(20);
  assert.equal(g.doc.querySelector('.sc-lb').hidden,false,'Shift: large');
  g.stop();
 }finally{LTmod.create=real;}
});

/* ---- the AI tab as a conversation: the model in the box, the long texts shortened ---------------------------- */
test('the box names the model that answers: with the AI bridge, a menu of the settings\' models and reasoning levels, and a pick is the setting itself',async()=>{
 // An address in the settings: that server's model, shown, not a menu.
 const e=fixture();await e.open();
 const em=e.panel().querySelector('.sc-ra-model');
 assert.equal(em.hidden,false);assert.equal(em.querySelector('.sc-ra-pill').hidden,true,'not a menu');
 assert.equal(em.querySelector('.sc-ra-model-name').textContent,'m1');
 assert.match(em.querySelector('.sc-ra-model-name').title,/Settings → Translation & AI/);
 e.stop();
 // No AI at all: nothing to name.
 const n=fixture({prefs:{aiEndpoint:'',aiModel:''}});await n.open();
 assert.equal(n.panel().querySelector('.sc-ra-model').hidden,true);
 n.stop();
 // The bridge: the model and level, a menu, and a pick written to the settings.
 const f=fixture({bridge:{version:'1.3.0'},prefs:{aiEndpoint:'',aiModel:'',aiKey:'',aiLocalModel:'opus',aiEffort:'high'}});
 await f.runtime.assist.refresh();await f.open();
 const m=f.panel().querySelector('.sc-ra-model'),pill=m.querySelector('.sc-ra-pill'),menu=m.querySelector('.sc-ra-menu');
 assert.equal(m.hidden,false);assert.equal(pill.hidden,false);assert.equal(m.querySelector('.sc-ra-model-name').hidden,true);
 assert.equal(pill.textContent,'Claude Opus · reasoning: High');
 assert.equal(pill.getAttribute('data-safe'),'view','opening it only shows the menu');
 f.press(pill);await settle();
 assert.equal(menu.hidden,false);assert.equal(pill.getAttribute('aria-expanded'),'true');
 assert.deepEqual([...menu.querySelectorAll('.sc-ra-menu-head')].map(x=>x.textContent),['Local AI model (AI bridge)','Reasoning level (AI bridge)']);
 const items=()=>[...menu.querySelectorAll('.sc-ra-menu-item')];
 assert.deepEqual(items().map(b=>b.textContent),['Automatic (Claude Sonnet, else ChatGPT)','Claude Sonnet','Claude Opus','Claude Haiku (fastest)','Claude Fable','ChatGPT (Codex default model)','Automatic (Claude default · ChatGPT low)','Low (fastest)','Medium','High','Very high','Max (slowest)']);
 assert.deepEqual(items().filter(b=>b.getAttribute('aria-checked')==='true').map(b=>b.textContent),['Claude Opus','High']);
 assert.ok(items().every(b=>b.getAttribute('data-writes')==='cache'&&!b.hasAttribute('data-safe')),'a pick writes a setting, so the self-check never presses one');
 // The lists are the settings' own, in their order (직접 입력 is shown only when it is the choice; the
 // account's default ChatGPT model, after them, while the bridge names none).
 const schema=(await import('../src/settings-schema.js')).default.schema.settings,options=key=>schema.find(row=>row.key===key).options.map(o=>o.value);
 assert.deepEqual(items().map(b=>b.getAttribute('data-value')),[...options('aiLocalModel').filter(v=>v!=='custom'),'chatgpt',...options('aiEffort')]);
 f.press(pill);await settle();assert.equal(menu.hidden,true,'pressed again, it closes');
 f.aiReplies.push('## Summary\nShort.');f.press(f.byText('Make summary'));await settle(30);
 assert.equal(f.byText('Make summary').hidden,true);
 f.press(pill);await settle();
 f.press(items().find(b=>b.textContent==='Claude Haiku (fastest)'));await settle(10);
 assert.equal(f.allPrefs.aiLocalModel,'haiku','the setting itself');
 assert.equal(menu.hidden,true,'the menu closes');
 assert.equal(pill.textContent,'Claude Haiku · reasoning: High');
 assert.equal(f.byText('Make summary').hidden,false,'the summary shown is the one filed under the new model: none yet');
 f.press(pill);await settle();
 f.press(items().find(b=>b.getAttribute('data-value')==='auto'&&b.textContent.startsWith('Automatic (Claude default')));await settle(10);
 assert.equal(f.allPrefs.aiEffort,'auto');assert.equal(pill.textContent,'Claude Haiku');
 f.aiReplies.push('A fast answer.');typeText(f,'Quick?');f.press(f.byText('Send'));await settle(30);
 assert.equal(aiBodies(f).at(-1).model,'haiku','the next answer is asked of it');assert.equal('reasoning_effort' in aiBodies(f).at(-1),false);
 // A model chosen in the settings that the list does not carry shows as it is, chosen.
 f.allPrefs.aiLocalModel='gpt-5.4';f.press(pill);await settle();
 assert.deepEqual(items().filter(b=>b.getAttribute('aria-checked')==='true').map(b=>b.textContent),['ChatGPT · gpt-5.4','Automatic (Claude default · ChatGPT low)']);
 f.allPrefs.aiLocalModel='custom';f.allPrefs.aiModel='claude-opus-5-5';f.press(pill);await settle();f.press(pill);await settle();
 assert.equal(items().find(b=>b.getAttribute('aria-checked')==='true').textContent,'Typed in: claude-opus-5-5');
 f.stop();
});

test('the menu offers every ChatGPT model the bridge names, as the settings list them, and not the account\'s default while it names them; 메뉴에 보일 모델 leaves out the ones unchecked there, never 자동 or the one chosen; a list that comes while it is open fills it again',async()=>{
 const f=fixture({bridge:{version:'1.4.0'},prefs:{aiEndpoint:'',aiModel:'',aiKey:'',aiLocalModel:'gpt-6.2-sol',aiEffort:'auto'}});
 const listed=(id,name)=>({id,object:'model',owned_by:'chatgpt-account',name,reasoning_efforts:['low','medium','high']});
 f.http.models=[listed('gpt-6.3-astra','GPT-6.3-Astra'),listed('gpt-6.2-sol','GPT-6.2-Sol'),listed('gpt-6-luna','GPT-6-Luna'),{id:'sonnet',object:'model',owned_by:'anthropic'}];
 await f.runtime.assist.refresh();await f.open();await settle();
 const m=f.panel().querySelector('.sc-ra-model'),pill=m.querySelector('.sc-ra-pill'),menu=m.querySelector('.sc-ra-menu');
 const items=()=>[...menu.querySelectorAll('.sc-ra-menu-item')],models=()=>items().filter(b=>b.getAttribute('data-key')==='aiLocalModel');
 assert.equal(pill.textContent,'GPT-6.2-Sol','the button says it as the list names it; the name says whose it is');
 assert.match(pill.title,/ChatGPT · GPT-6\.2-Sol$/,'and the tooltip in full');
 f.press(pill);await settle();
 assert.deepEqual(models().map(b=>b.textContent),['Automatic (Claude Sonnet, else ChatGPT)','Claude Sonnet','Claude Opus','Claude Haiku (fastest)','Claude Fable','ChatGPT · GPT-6.3-Astra','ChatGPT · GPT-6.2-Sol','ChatGPT · GPT-6-Luna'],'each model the bridge names, in its order, named as it names them');
 assert.deepEqual(items().filter(b=>b.getAttribute('aria-checked')==='true').map(b=>b.textContent),['ChatGPT · GPT-6.2-Sol','Automatic (Claude default · ChatGPT low)']);
 assert.equal(f.requests.filter(r=>/\/v1\/models$/.test(r.url)).length,1,'the list is asked once and kept');
 f.press(models().find(b=>b.textContent==='ChatGPT · GPT-6-Luna'));await settle(10);
 assert.equal(f.allPrefs.aiLocalModel,'gpt-6-luna','the setting itself');
 // 설정 → 메뉴에 보일 모델: what is unchecked there is out of the menu; 자동 and the one chosen stay.
 f.allPrefs.aiMenuHidden='opus,haiku,gpt-6.3-astra,gpt-6-luna';
 f.press(pill);await settle();
 assert.deepEqual(models().map(b=>b.getAttribute('data-value')),['auto','sonnet','fable','gpt-6.2-sol','gpt-6-luna']);
 f.press(pill);await settle();
 // A list that comes while the menu is open fills it again; the one chosen stays at the end when it is not named.
 let release;f.runtime.assist.chatgptModels=()=>new Promise(r=>{release=r;});
 f.allPrefs.aiMenuHidden='';
 f.press(pill);await settle();
 assert.equal(models().length,8,'what was known, at once');
 release([{id:'gpt-6.3-astra',name:'GPT-6.3-Astra',efforts:[]},{id:'gpt-7-nova',name:'GPT-7-Nova',efforts:[]}]);await settle();
 assert.equal(menu.hidden,false);
 assert.deepEqual(models().map(b=>b.getAttribute('data-value')),['auto','sonnet','opus','haiku','fable','gpt-6.3-astra','gpt-7-nova','gpt-6-luna']);
 assert.equal(models().at(-1).textContent,'ChatGPT · gpt-6-luna');
 assert.equal(pill.textContent,'gpt-6-luna','a model the latest list does not name is said by its id, in the button too');
 f.press(pill);await settle();
 // A bridge that names none (older than 1.4.0, or not running): the account's default model, as before.
 f.runtime.assist.chatgptModels=async()=>[];
 f.press(pill);await settle();
 assert.deepEqual(models().map(b=>b.getAttribute('data-value')),['auto','sonnet','opus','haiku','fable','chatgpt','gpt-6-luna']);
 assert.equal(models().find(b=>b.getAttribute('data-value')==='chatgpt').textContent,'ChatGPT (Codex default model)');
 f.stop();
});

test('on 자동 each model thinks at its own level: the menu names that level for a ChatGPT model the bridge (1.5.0) gives one for, and says each model\'s default for the others',async()=>{
 const f=fixture({bridge:{version:'1.5.0'},prefs:{aiEndpoint:'',aiModel:'',aiKey:'',aiLocalModel:'gpt-6.2-sol',aiEffort:'auto'}});
 const listed=(id,name,own)=>({id,object:'model',owned_by:'chatgpt-account',name,reasoning_efforts:['low','medium','high'],...(own?{default_reasoning_effort:own}:{})});
 f.http.models=[listed('gpt-6.3-astra','GPT-6.3-Astra','medium'),listed('gpt-6.2-sol','GPT-6.2-Sol','low'),listed('gpt-6-luna','GPT-6-Luna')];
 await f.runtime.assist.refresh();await f.open();await settle();
 const m=f.panel().querySelector('.sc-ra-model'),pill=m.querySelector('.sc-ra-pill'),menu=m.querySelector('.sc-ra-menu');
 const auto=()=>menu.querySelector('.sc-ra-menu-item[data-key="aiEffort"][data-value="auto"]');
 const pick=async value=>{f.press(menu.querySelector(`.sc-ra-menu-item[data-key="aiLocalModel"][data-value="${value}"]`));await settle(10);f.press(pill);await settle();};
 f.press(pill);await settle();
 assert.equal(auto().textContent,'Automatic (this model\'s default: Low)','GPT-6.2-Sol thinks at low by its own default');
 assert.equal(auto().getAttribute('aria-checked'),'true');
 assert.deepEqual([...menu.querySelectorAll('.sc-ra-menu-item[data-key="aiEffort"]')].map(b=>b.textContent).slice(1),['Low (fastest)','Medium','High','Very high','Max (slowest)'],'the levels themselves as before');
 await pick('gpt-6.3-astra');
 assert.equal(auto().textContent,'Automatic (this model\'s default: Medium)');
 await pick('gpt-6-luna');
 assert.equal(auto().textContent,'Automatic (each model\'s default)','a ChatGPT model the bridge gives no level for');
 await pick('opus');
 assert.equal(auto().textContent,'Automatic (each model\'s default)','a Claude model: the level Claude Code sets for it');
 assert.equal(f.allPrefs.aiEffort,'auto','choosing models leaves the level as it was');
 f.stop();
});

/* ---- the toolbar's buttons and the panel's tabs where the reader puts them ------------------------------- */
/* linkedom runs every listener as the event bubbles up. A browser first runs the capture listeners, from the window
   down to the target, and wireReorder's guard on the click that ends a lift is one of those, so these tests give
   linkedom that order while they run. */
async function withCapture(run){
 let proto=Object.getPrototypeOf(parseHTML('<html><body></body></html>').document);
 while(proto&&!Object.prototype.hasOwnProperty.call(proto,'dispatchEvent'))proto=Object.getPrototypeOf(proto);
 const {addEventListener:add,removeEventListener:remove,dispatchEvent:dispatch}=proto,captured=new WeakMap();
 const capture=options=>options===true||!!(options&&options.capture);
 proto.addEventListener=function(type,fn,options){
  if(!capture(options))return add.call(this,type,fn,options);
  let m=captured.get(this);if(!m)captured.set(this,m=new Map());if(!m.has(type))m.set(type,new Set());m.get(type).add(fn);
 };
 proto.removeEventListener=function(type,fn,options){
  if(!capture(options))return remove.call(this,type,fn,options);
  const m=captured.get(this);if(m&&m.has(type))m.get(type).delete(fn);
 };
 proto.dispatchEvent=function(event){
  const path=[];for(let node=this;node;node=node._getParent&&node._getParent())path.unshift(node);
  for(const node of path){
   const fns=captured.get(node)&&captured.get(node).get(event.type);
   for(const fn of fns?[...fns]:[]){event.target=this;event.currentTarget=node;if(typeof fn==='function')fn.call(node,event);else fn.handleEvent(event);}
   if(event.cancelBubble)return !event.defaultPrevented;
  }
  return dispatch.call(this,event);
 };
 try{return await run();}finally{Object.assign(proto,{addEventListener:add,removeEventListener:remove,dispatchEvent:dispatch});}
}
// A row laid out as a browser lays it out: each button one step of 40px along it, and moved by its own transform.
const layOut=(row,axis)=>{
 function box(){
  const items=[...row.children].filter(n=>n.getAttribute&&n.getAttribute('data-sc-order'));
  const shift=/translate[XY]\((-?[\d.]+)px\)/.exec(this.style.getPropertyValue('transform')||'');
  const at=items.indexOf(this)*40+(shift?Number(shift[1]):0);
  return axis==='y'?{top:at,bottom:at+34,height:34,left:0,right:40,width:40}:{left:at,right:at+32,width:32,top:0,bottom:32,height:32};
 }
 for(const node of row.children)node.getBoundingClientRect=box;
};
const keyOn=(f,node,key,mods={})=>{const e=new f.win.Event('keydown',{bubbles:true,cancelable:true});Object.assign(e,{key,altKey:false,shiftKey:false,ctrlKey:false,metaKey:false,...mods});node.dispatchEvent(e);return e;};
const orderOf=row=>[...row.querySelectorAll('[data-sc-order]')].map(b=>b.getAttribute('data-sc-order'));
const TAB_ORDER=['ask','marks','explain','comments','cites','note','quiz','listen'];

test('a long press lifts a tab of the rail; dragged down it takes the place of each tab it passes and stays where it is let go, for every paper; the click that ends the lift picks nothing, a short press is the usual click, and 처음 순서로 puts the tabs back',()=>withCapture(async()=>{
 const f=fixture({holdTimers:true});await f.open();await f.fire();
 const tabs=f.panel().querySelector('.sc-ra-tabs'),chosen=()=>tabs.querySelector('.sc-ra-tab[aria-selected="true"]').getAttribute('data-tab');
 layOut(tabs,'y');
 assert.deepEqual(orderOf(tabs),TAB_ORDER);assert.equal(tabs.getAttribute('data-sc-reorder'),'tab');
 const marks=tabs.querySelector('[data-tab="marks"]'),before=chosen();assert.notEqual(before,'marks');
 pointer(f,marks,'pointerdown',20,57);
 assert.equal(marks.hasAttribute('data-sc-lifted'),false,'nothing is lifted before the press has held');
 await f.fire();
 assert.equal(marks.getAttribute('data-sc-lifted'),'true','held, the tab is lifted');assert.equal(tabs.getAttribute('data-sc-sorting'),'true');
 assert.equal(marks.style.getPropertyValue('transform'),'translateY(0px) scale(1.06)');
 pointer(f,marks,'pointermove',20,140);
 assert.deepEqual(orderOf(tabs),['ask','explain','comments','marks','cites','note','quiz','listen'],'it took the place of each tab whose middle it passed');
 assert.equal(marks.style.getPropertyValue('transform'),'translateY(3px) scale(1.06)','and stays under the pointer');
 assert.equal(f.runtime.cache.readerAssist.tabOrder,undefined,'nothing is kept while it is held');
 pointer(f,marks,'pointerup',20,140);
 assert.deepEqual(f.runtime.cache.readerAssist.tabOrder,['ask','explain','comments','marks','cites','note','quiz','listen'],'let go, the order is kept');
 assert.equal(f.runtime.dirty,true);
 assert.equal(marks.hasAttribute('data-sc-lifted'),false);assert.equal(tabs.hasAttribute('data-sc-sorting'),false);assert.equal(marks.style.getPropertyValue('transform'),'');
 f.press(marks);await settle();
 assert.equal(chosen(),before,'the click the press ends in picks nothing');
 pointer(f,marks,'pointerdown',20,137);pointer(f,marks,'pointerup',20,137);f.press(marks);await settle();await f.fire();
 assert.equal(chosen(),'marks','a short press is the usual click');assert.equal(marks.hasAttribute('data-sc-lifted'),false);
 // Another paper, or Zotero opened again, starts with the tabs where the reader put them.
 const g=fixture({runtimeState:f.runtime.cache});await g.open();
 assert.deepEqual(orderOf(g.panel().querySelector('.sc-ra-tabs')),['ask','explain','comments','marks','cites','note','quiz','listen']);
 g.stop();
 // 패널 설정 → 처음 순서로.
 const menuItem=()=>[...f.panel().querySelectorAll('.sc-ra-head-menu .sc-ra-menu-item')].find(b=>b.textContent==='Original order');
 f.press(f.byText('Panel settings'));await settle();
 const back=menuItem();
 assert.ok(back);assert.equal(back.disabled,false);assert.equal(back.getAttribute('role'),'menuitem');assert.equal(back.hasAttribute('aria-checked'),false);
 assert.equal(back.title,'Press and hold a toolbar button or a tab on the right, then drag it to move it');
 assert.ok([...f.panel().querySelectorAll('.sc-ra-head-menu .sc-ra-menu-head')].some(h=>h.textContent==='Button order'));
 f.press(back);await settle();
 assert.deepEqual(orderOf(tabs),TAB_ORDER,'처음 순서로 puts the tabs back');
 assert.equal(f.runtime.cache.readerAssist.tabOrder,undefined);
 f.press(f.byText('Panel settings'));await settle();
 assert.equal(menuItem().disabled,true,'and has nothing to put back now');
 f.stop();
}));

test('the toolbar\'s buttons move the same way and every open reader\'s toolbar follows; a pointer that moves before the press holds lifts nothing, Escape puts the row back, and Alt+Shift with an arrow moves the button that has focus',()=>withCapture(async()=>{
 const f=fixture({holdTimers:true});await f.sync();await f.fire();
 // Another reader's toolbar (secondReader would put back the real setTimeout every linkedom window shares).
 const other={...f.reader,itemID:21,tabID:'t2'},bar=parseHTML('<html><body><span></span></body></html>').document,span=bar.querySelector('span');
 f.service.mountToolbar({reader:other,doc:bar,container:span});
 layOut(f.container,'x');
 assert.deepEqual(orderOf(f.container),['panel','listen','figures','snip','translate']);assert.equal(f.container.getAttribute('data-sc-reorder'),'tool');
 const snip=f.container.querySelector('[data-sc-order="snip"]');
 // A pointer that moves first is a drag of something else.
 pointer(f,snip,'pointerdown',136,16);pointer(f,snip,'pointermove',146,16);await f.fire();
 assert.equal(snip.hasAttribute('data-sc-lifted'),false,'moved before it held, nothing is lifted');
 pointer(f,snip,'pointerup',146,16);
 // Escape puts the row back as it was.
 pointer(f,snip,'pointerdown',136,16);await f.fire();
 assert.equal(snip.getAttribute('data-sc-lifted'),'true');
 pointer(f,snip,'pointermove',30,16);
 assert.deepEqual(orderOf(f.container),['panel','snip','listen','figures','translate']);
 const esc=keyOn(f,snip,'Escape');
 assert.equal(esc.defaultPrevented,true);
 assert.deepEqual(orderOf(f.container),['panel','listen','figures','snip','translate'],'Escape puts the row back');
 assert.equal(snip.hasAttribute('data-sc-lifted'),false);assert.equal(f.runtime.cache.readerAssist.toolOrder,undefined,'and keeps nothing');
 // Taken to the end of the row and let go there.
 pointer(f,snip,'pointerdown',136,16);await f.fire();pointer(f,snip,'pointermove',200,16);pointer(f,snip,'pointerup',200,16);
 assert.deepEqual(orderOf(f.container),['panel','listen','figures','translate','snip']);
 assert.deepEqual(orderOf(span),['panel','listen','figures','translate','snip'],'the other reader\'s toolbar follows at once');
 assert.deepEqual(f.runtime.cache.readerAssist.toolOrder,['panel','listen','figures','translate','tools','snip'],'Style Custom\'s own button, not in this toolbar, keeps its place after the one before it');
 // With the keyboard.
 const plain=keyOn(f,snip,'ArrowLeft');
 assert.equal(plain.defaultPrevented,false);assert.deepEqual(orderOf(f.container),['panel','listen','figures','translate','snip'],'an arrow alone is left to the toolbar');
 const moved=keyOn(f,snip,'ArrowLeft',{altKey:true,shiftKey:true});
 assert.equal(moved.defaultPrevented,true);
 assert.deepEqual(orderOf(f.container),['panel','listen','figures','snip','translate'],'Alt+Shift+← moves it one place back');
 assert.deepEqual(orderOf(span),['panel','listen','figures','snip','translate']);
 assert.deepEqual(f.runtime.cache.readerAssist.toolOrder,['panel','listen','figures','snip','translate','tools']);
 keyOn(f,f.container.querySelector('[data-sc-order="panel"]'),'ArrowLeft',{altKey:true,shiftKey:true});
 assert.deepEqual(orderOf(f.container),['panel','listen','figures','snip','translate'],'the first stays first');
 f.stop();
}));

test('an order kept by an earlier version: a button it does not name keeps its place after the one before it, a name no button has any more is passed over, and opening a paper rewrites nothing',async()=>{
 const kept={toolOrder:['translate','panel','gone','listen','snip','tools'],tabOrder:['listen','ask','quiz']};
 const f=fixture({runtimeState:{readerAssist:JSON.parse(JSON.stringify(kept))}});await f.open();
 assert.deepEqual(orderOf(f.container),['translate','panel','listen','figures','snip']);
 assert.deepEqual(orderOf(f.panel().querySelector('.sc-ra-tabs')),['listen','ask','marks','explain','comments','cites','note','quiz']);
 assert.deepEqual(f.runtime.cache.readerAssist.toolOrder,kept.toolOrder);assert.deepEqual(f.runtime.cache.readerAssist.tabOrder,kept.tabOrder);
 f.stop();
});

/* ---- the panel sent to the foot of the reader ---------------------------------------------------------- */
const foot=async(f,{width=1200,height=900}={})=>{
 Object.defineProperty(f.doc.documentElement,'clientWidth',{value:width,configurable:true});
 Object.defineProperty(f.doc.documentElement,'clientHeight',{value:height,configurable:true});
};
test('the rail sends the panel under the paper and back: the paper ends over it, its tabs run across a strip, it folds to the strip, its top edge sets its height, and the choice is kept',async()=>{
 const f=fixture();await foot(f);
 const split=f.doc.querySelector('#split-view');split.style.setProperty('inset-inline-end','0px');
 await f.open();await settle();
 const root=f.panel(),send=root.querySelector('.sc-ra-rail-foot .sc-ra-rail-dock'),handle=root.querySelector('.sc-ra-resizer');
 assert.equal(split.style.getPropertyValue('inset-inline-end'),'420px');assert.equal(root.getAttribute('data-dock'),'end');
 assert.equal(send.title,'Place the panel at the bottom');assert.equal(send.getAttribute('aria-label'),'Place the panel at the bottom');
 assert.equal(send.getAttribute('data-safe'),'view','it moves the panel and writes nothing to the library');
 assert.deepEqual([...send.parentNode.querySelectorAll('button')],[send],'the rail\'s foot holds it alone (번역, 그림 and ▷ are the toolbar\'s)');
 f.press(send);await settle();
 assert.equal(root.getAttribute('data-dock'),'bottom');
 assert.equal(split.style.getPropertyValue('inset-inline-end'),'0px','no longer beside the paper: its own value back');
 assert.equal(split.style.getPropertyValue('margin-bottom'),'340px','the paper ends over the panel');
 assert.equal(root.style.getPropertyValue('--sc-ra-h'),'340px');assert.equal(root.style.getPropertyValue('--sc-ra-start'),'0px');
 assert.equal(root.querySelector('.sc-ra-tabs').getAttribute('aria-orientation'),'horizontal','the tabs run across');
 assert.equal(handle.getAttribute('aria-orientation'),'horizontal');assert.equal(handle.getAttribute('aria-label'),'Panel height');
 assert.equal(send.title,'Place the panel on the right','and the same button takes it back');
 assert.equal(f.runtime.cache.readerAssist.dock,'bottom','kept for the next paper');
 assert.equal('dock' in f.sessionOf(),false,'held by no tab: the reader\'s other tabs follow it');
 // Folded, the strip of tabs alone, folding down and unfolding up.
 assert.equal(f.byText('Fold the panel').querySelector('path').getAttribute('d'),'M6 6l6 6 6-6');
 f.press(f.byText('Fold the panel'));await settle();
 assert.equal(split.style.getPropertyValue('margin-bottom'),'48px');assert.equal(root.style.getPropertyValue('--sc-ra-h'),'48px');
 assert.equal(f.byText('Expand the panel').querySelector('path').getAttribute('d'),'M6 18l6-6 6 6');
 f.press(f.byText('Expand the panel'));await settle();
 // The top edge sets the height, between 170 px and what leaves the paper its room.
 const key=k=>{const e=new f.win.Event('keydown');e.key=k;handle.dispatchEvent(e);};
 for(let i=0;i<40;i++)key('ArrowUp');
 assert.equal(split.style.getPropertyValue('margin-bottom'),'501px','at most 62% of the 809 px between the reader\'s bars');
 for(let i=0;i<40;i++)key('ArrowDown');
 assert.equal(split.style.getPropertyValue('margin-bottom'),'170px');assert.equal(f.runtime.cache.readerAssist.height,170);
 key('ArrowLeft');assert.equal(split.style.getPropertyValue('margin-bottom'),'170px','the side arrows are the width\'s');
 assert.equal(f.runtime.cache.readerAssist.width,undefined,'and the width is left alone');
 // A window too short for it folds it to the strip, and says why when asked to unfold.
 await foot(f,{height:400});f.win.dispatchEvent(new f.win.Event('resize'));await settle();
 assert.equal(root.getAttribute('data-collapsed'),'true');assert.equal(split.style.getPropertyValue('margin-bottom'),'48px');
 assert.equal(f.byText('Expand the panel').title,'Folded because the window is short; it opens again when there is room.');
 f.press(f.byText('Expand the panel'));await settle();
 const note=f.doc.querySelector('.sc-ra-railnote');
 assert.equal(note.hidden,false);assert.equal(note.textContent,'Folded because the window is short; it opens again when there is room.');
 assert.ok(note.style.getPropertyValue('bottom')&&!note.style.getPropertyValue('top'),'over the strip, above the button pressed');
 await foot(f);f.win.dispatchEvent(new f.win.Event('resize'));await settle();
 assert.equal(root.getAttribute('data-collapsed'),'false');assert.equal(split.style.getPropertyValue('margin-bottom'),'170px');
 // Back beside the paper: the bottom edge is the paper's own again.
 f.press(send);await settle();
 assert.equal(root.getAttribute('data-dock'),'end');assert.equal(split.style.getPropertyValue('inset-inline-end'),'420px');
 assert.equal(split.style.getPropertyValue('margin-bottom'),'','its own value back');
 assert.equal(root.querySelector('.sc-ra-tabs').getAttribute('aria-orientation'),'vertical');assert.equal(handle.getAttribute('aria-label'),'Panel width');
 assert.equal(f.runtime.cache.readerAssist.dock,'end');
 f.press(f.byText('Close panel'));await settle();
 assert.equal(split.style.getPropertyValue('inset-inline-end'),'0px');
 f.stop();
 // The next paper opens it where it was left; a self-check probe moves it without keeping the choice.
 const g=fixture({runtimeState:{readerAssist:{dock:'bottom',height:260}}});await foot(g);await g.open();await settle();
 assert.equal(g.panel().getAttribute('data-dock'),'bottom');assert.equal(g.doc.querySelector('#split-view').style.getPropertyValue('margin-bottom'),'260px');
 g.sessionOf().probing=true;g.press(g.panel().querySelector('.sc-ra-rail-dock'));await settle();
 assert.equal(g.panel().getAttribute('data-dock'),'end');assert.equal(g.runtime.cache.readerAssist.dock,'bottom','a probe keeps nothing');
 g.stop();
});

test('under the paper, the panel starts after the reader\'s sidebar and the figure column, a drawer of pinned figures sits on it, and the paper ends over both',async()=>{
 const f=fixture();await foot(f);
 f.doc.body.classList.add('sidebar-open');
 const sidebar=f.doc.createElement('div');sidebar.id='sidebarContainer';
 sidebar.getBoundingClientRect=()=>({left:0,right:210,top:41,bottom:941,width:210,height:900});f.doc.body.appendChild(sidebar);
 await f.open();await settle();
 f.press(f.panel().querySelector('.sc-ra-rail-dock'));await settle();
 const root=f.panel(),split=f.doc.querySelector('#split-view');
 assert.equal(root.style.getPropertyValue('--sc-ra-start'),'210px','beside the sidebar, which keeps its height');
 // A figure pinned at the foot: its drawer stands on the panel, and the paper gives room to both.
 const s=f.sessionOf();s.pins=[{id:'f1'}];s.pinMode='bottom';s.pin={root:f.doc.createElement('div')};
 f.press(f.byText('Fold the panel'));await settle();f.press(f.byText('Expand the panel'));await settle();
 // 400 px of drawer leaves the panel what keeps 200 px of paper: 809 - 400 - 200.
 assert.equal(split.style.getPropertyValue('margin-bottom'),'609px','400 px of drawer and 209 px of panel');
 assert.equal(s.pin.root.getAttribute('data-mode'),'bottom');
 assert.equal(s.pin.root.style.getPropertyValue('--sc-pin-lift'),'209px','the drawer on top of the panel');
 assert.equal(s.pin.root.style.getPropertyValue('--sc-pin-end'),'0px','and across to the reader\'s edge');
 s.pins=[];s.pin=null;f.stop();
});

/* ---- the figure a mention points at, and the panel it names ---------------------------------------------
   Figure 1 is four panels in a 2 × 2 grid on its page (made up): Zotero's map of the paper puts its box there, and
   pdf.js reads the panel letters at the top left of each panel, with an axis letter in another style. Extended Data
   Fig. 1 is one picture on a page of its own. Page 3 of the text names panel b, the whole of Figure 1, and the Extended
   Data figure. */
const PANEL_CAPTION='Figure 1 | Charge on grains. a, The set-up. b, Charge against time. c, Charge against humidity. d, A model.';
const PANEL_TEXT='Panel b shows it (Fig. 1b), the whole of it in Fig. 1, and a picture in Extended Data Fig. 1.';
const panelPaper=()=>({...paper(),captions:[
 {kind:'figure',label:'Figure 1',text:PANEL_CAPTION,page:4},
 {kind:'figure',label:'Figure 2',text:'Figure 2 | Grains in a field.',page:6},
 {kind:'figure',label:'Extended Data Fig. 1',text:'Extended Data Fig. 1 | Grains under a lens. One picture.',page:8}]});
const PANEL_MAP={figures:[{page:4,kind:'figure',label:'Figure 1',rect:[60,400,560,740]}]};
// Returns the viewer's event bus: what Zotero's pdf.js tells of the pages it draws.
const panelPdf=f=>{
 const letter=(str,x,top,size=9,fontName='g_bold')=>({str,transform:[size,0,0,size,x,792-top-size],width:size*0.6,height:size,fontName});
 const items=[letter('a',62,54),letter('b',312,54),letter('c',62,222),letter('d',312,272),letter('x',200,150,6,'g_italic'),
  {str:'Figure 1 | Charge on grains.',transform:[8,0,0,8,60,380],width:150,height:8,fontName:'g_text'}];
 const bus={};
 f.core._primaryView._iframeWindow.PDFViewerApplication={eventBus:{on:(n,fn)=>{(bus[n]||=[]).push(fn);},off(){}},
  pdfDocument:{numPages:10,getPage:async n=>({view:[0,0,612,792],rotate:0,getViewport:({scale})=>({width:612*scale,height:792*scale}),
   render:()=>({promise:Promise.resolve()}),getTextContent:async()=>({items:n===5?items:[],styles:{}})})}};
 return bus;
};
const pageWithText=(f,n,text)=>{
 const page=f.viewDoc.querySelector(`.page[data-page-number="${n}"]`);
 page.getBoundingClientRect=()=>({left:0,top:0,width:612,height:792});
 const layer=f.viewDoc.createElement('div');layer.className='textLayer';
 const span=f.viewDoc.createElement('span');span.textContent=text;layer.appendChild(span);page.appendChild(layer);
 f.viewDoc.createRange=()=>({setStart(){},setEnd(){},getClientRects:()=>[{left:60,top:80,width:40,height:14}],detach(){}});
 return page;
};
// What the canvases were given to draw, cut out of a 612 × 792 page, in PDF points with y up; a box with its 6 points of room.
const cutsOf=log=>log.filter(e=>e[0]==='draw'&&e.length===11).map(([,w,h,sx,sy,sw,sh])=>[sx/w*612,792-(sy+sh)/h*792,(sx+sw)/w*612,792-sy/h*792]);
const drewBox=(log,[x0,y0,x1,y1])=>cutsOf(log).some(c=>[x0-6,y0-6,x1+6,y1+6].every((v,i)=>Math.abs(c[i]-v)<5));
const PANEL_B=[310,522,560,740],PANEL_D=[310,400,560,522];

test('the links on a page come back when pdf.js lays it out again, so a mention works after the first; each carries the panels it names, and Extended Data figures are linked too',async()=>{
 const f=fixture({structured:panelPaper()});fakeCanvases(f);const bus=panelPdf(f);
 await f.sync();
 const p3=pageWithText(f,3,PANEL_TEXT);
 const diag=f.service.diagnose(f.reader,{fresh:false});await diag.drawLinks();
 const links=()=>[...p3.querySelectorAll('[data-sc-ra-fig]')];
 assert.equal(links().length,3);
 const [b,whole,ext]=links();
 assert.equal(b.getAttribute('data-sc-ra-fig-panels'),'b','"Fig. 1b" names panel b');
 assert.equal(whole.hasAttribute('data-sc-ra-fig-panels'),false,'"Fig. 1" the whole figure');
 assert.equal(ext.getAttribute('data-sc-ra-fig-id'),'extended:1','"Extended Data Fig. 1" is its own figure');
 assert.equal(b.hasAttribute('title'),false,'no tooltip under the card');
 assert.equal(b.getAttribute('role'),'link');assert.match(b.getAttribute('aria-label'),/^Figure 1 b · p\.5 \(Click: side rail/);
 // pdf.js keeps a page's text layer through a change of scale and takes every other child of the page away
 // (PDFPageView.reset): the figure column opening fits the paper again, and the links went for good.
 for(const n of links())n.remove();
 for(const fn of bus.pagerendered||[])fn({pageNumber:3});
 assert.equal(links().length,3,'drawn again when the page is');
 const again=links()[0];
 for(const fn of bus.pagerendered||[])fn({pageNumber:3});
 assert.strictEqual(links()[0],again,'a page whose links are all there is left alone');
 diag.release();f.stop();
});

test('a mention the pointer rests on shows its figure in a card of ours, the panel it names cut out, and Zotero\'s own preview of the caption\'s page stays shut',async()=>{
 await withCapture(async()=>{
  const f=fixture({structured:panelPaper()});const log=fakeCanvases(f);panelPdf(f);
  await f.sync();
  f.sessionOf().sdtData=PANEL_MAP;
  f.core._primaryView._iframe={getBoundingClientRect:()=>({left:50,top:41,right:1250,bottom:941,width:1200,height:900})};
  const p3=pageWithText(f,3,PANEL_TEXT);
  const diag=f.service.diagnose(f.reader,{fresh:false});await diag.drawLinks();
  const [b,whole,ext]=[...p3.querySelectorAll('[data-sc-ra-fig]')];
  // Zotero previews a link of the PDF from the move on its way back up (reader.js _handlePointerMove, on the viewer's window).
  let zoteroSaw=0;f.viewDoc.addEventListener('pointermove',()=>{zoteroSaw++;});
  const move=node=>{const e=new f.viewDoc.defaultView.Event('pointermove',{bubbles:true,cancelable:true});Object.assign(e,{clientX:120,clientY:90,buttons:0});node.dispatchEvent(e);return e;};
  const wait=ms=>new Promise(r=>realSetTimeout(r,ms));
  move(p3);assert.equal(zoteroSaw,1,'a move over the text is Zotero\'s');
  move(b);
  assert.equal(zoteroSaw,1,'a move over a mention of ours ends before Zotero sees it');
  assert.equal(f.doc.documentElement.getAttribute('data-sc-peek'),'on','and Zotero\'s preview is kept off');
  assert.equal(f.doc.querySelector('.sc-peek:not([hidden])'),null,'the card waits a moment, as a tooltip does');
  await wait(260);await settle(40);
  const card=f.doc.querySelector('.sc-peek');
  assert.ok(card&&!card.hidden,'the card shows');
  assert.equal(card.getAttribute('role'),'tooltip');
  assert.equal(card.querySelector('.sc-peek-title').textContent,'Figure 1');
  assert.equal(card.querySelector('.sc-peek-chip').textContent,'b');
  assert.equal(card.querySelector('.sc-peek-page').textContent,'p. 5');
  assert.equal(card.querySelector('.sc-peek-cap').textContent,'b, Charge against time.','what the caption says of panel b');
  assert.ok(drewBox(log,PANEL_B),'panel b cut out of the figure');
  const pic=card.querySelector('.sc-peek-canvas');
  assert.equal(card.style.width,'280px','a narrow window makes the card narrower');
  assert.ok(parseFloat(pic.style.width)>0&&parseFloat(pic.style.width)<=280-38,'and the picture fits it: '+pic.style.width);
  // Off the mention: the card goes, and Zotero's preview stays off a moment more (its own close is delayed).
  move(p3);
  assert.equal(card.hidden,true);
  assert.equal(f.doc.documentElement.hasAttribute('data-sc-peek'),true);
  await wait(950);
  assert.equal(f.doc.documentElement.hasAttribute('data-sc-peek'),false,'then it may open again');
  // A mention of the whole figure: no panel, the caption's title.
  move(whole);await wait(260);await settle(40);
  assert.equal(card.hidden,false);assert.equal(card.querySelector('.sc-peek-chip').hidden,true);
  assert.equal(card.querySelector('.sc-peek-cap').textContent,'Charge on grains.');
  // An Extended Data figure like any other.
  move(p3);move(ext);await wait(260);await settle(40);
  assert.equal(card.hidden,false);
  assert.equal(card.querySelector('.sc-peek-title').textContent,'Extended Data Fig. 1');assert.equal(card.querySelector('.sc-peek-page').textContent,'p. 9');
  assert.equal(card.querySelector('.sc-peek-cap').textContent,'Grains under a lens.');
  // A press takes it away (and is the link's), as a wheel does.
  ext.dispatchEvent(new f.viewDoc.defaultView.Event('pointerdown',{bubbles:true,cancelable:true}));
  assert.equal(card.hidden,true,'a press takes it away');
  move(b);await wait(260);await settle(40);assert.equal(card.hidden,false);
  f.viewDoc.dispatchEvent(new f.viewDoc.defaultView.Event('wheel',{bubbles:true}));
  assert.equal(card.hidden,true,'a wheel too');
  // The look: the panel's colours, the pointer through it, and Zotero's preview hidden while the attribute is set.
  assert.match(READER_CSS,/\.sc-ig-view,\.sc-peek\{/);
  assert.match(READER_CSS,/\.sc-peek\{[^}]*pointer-events:none/);
  assert.match(READER_CSS,/:root\[data-sc-peek\] \.view-popup\.preview-popup\{display:none !important\}/);
  diag.release();f.stop();
  assert.equal(f.doc.querySelector('.sc-peek'),null,'the card goes with the panel');
 });
});

test('each mention pressed shows what it names in the figure column, the panel or the whole figure, every time; the row of panels over it picks another',async()=>{
 const f=fixture({structured:panelPaper()});const log=fakeCanvases(f);panelPdf(f);
 await f.sync();
 const s=f.sessionOf();s.sdtData=PANEL_MAP;
 const p3=pageWithText(f,3,PANEL_TEXT);
 const diag=f.service.diagnose(f.reader,{fresh:false});await diag.drawLinks();
 const [b,whole,ext]=[...p3.querySelectorAll('[data-sc-ra-fig]')];
 // A press of a finger, as Zotero's view answers it (pointerup); a second mention pressed is a second press.
 const press=async node=>{s.figActedAt=0;node.dispatchEvent(new f.viewDoc.defaultView.Event('pointerup',{bubbles:true,cancelable:true}));await settle(80);};
 await press(b);
 const rail=f.doc.querySelector('.sc-fig'),row=rail.querySelector('.sc-fig-panels'),said=rail.querySelector('.sc-fig-pcap');
 assert.equal(rail.hidden,false);
 assert.equal(row.hidden,false,'the panels printed on the figure, over it');
 const chips=()=>[...row.querySelectorAll('button')].map(x=>x.textContent+(x.getAttribute('aria-pressed')==='true'?'*':''));
 assert.deepEqual(chips(),['All','a','b*','c','d']);
 assert.equal(row.getAttribute('role'),'group');assert.equal(row.getAttribute('aria-label'),'Panels');
 for(const x of row.querySelectorAll('button'))assert.equal(x.getAttribute('data-safe'),'view');
 assert.equal(row.querySelectorAll('button')[2].title,'Panel b');
 assert.ok(drewBox(log,PANEL_B),'panel b alone');
 assert.equal(said.hidden,false);assert.equal(said.textContent,'b, Charge against time.');
 await press(whole);
 assert.deepEqual(chips(),['All*','a','b','c','d'],'a mention of the whole figure shows it whole');
 assert.equal(said.hidden,true);
 await press(b);
 assert.deepEqual(chips(),['All','a','b*','c','d'],'every press, not only the first');
 f.press(row.querySelectorAll('button')[4]);await settle(40);
 assert.deepEqual(chips(),['All','a','b','c','d*'],'a panel picked on the row');
 assert.ok(drewBox(log,PANEL_D),'panel d');
 assert.equal(said.textContent,'d, A model.');
 f.press(row.querySelectorAll('button')[0]);await settle(40);
 assert.deepEqual(chips(),['All*','a','b','c','d']);assert.equal(s.figPanels,null);
 // Stepping on shows the next figure whole; Figure 2 has no panel letters found, so no row.
 await press(b);
 f.press(rail.querySelectorAll('.sc-fig-head button')[1]);await settle(40);
 assert.equal(f.doc.querySelector('.sc-fig-label').textContent,'Figure 2');
 assert.equal(s.figPanels,null);assert.equal(row.hidden,true);assert.equal(said.hidden,true);
 // An Extended Data figure opens the same way.
 await press(ext);
 assert.equal(f.doc.querySelector('.sc-fig-label').textContent,'Extended Data Fig. 1');assert.equal(row.hidden,true);
 diag.release();f.stop();
});

/* ---- a card from the selection popup in the popup's place, and the figure list's groups folded ---- */
const SIZED=f=>{Object.defineProperty(f.doc.documentElement,'clientWidth',{value:1920,configurable:true});Object.defineProperty(f.doc.documentElement,'clientHeight',{value:900,configurable:true});};
// The popup as Zotero shows it, at `rect`, inside its view's container (.primary-view, or .secondary-view in a split view).
const popupAt=(f,annotation,rect,view='primary-view')=>{
 const {made,box}=shownPopup(f,annotation),holder=f.doc.createElement('div');
 holder.setAttribute('class',view);f.doc.body.appendChild(holder);holder.appendChild(box);
 box.getBoundingClientRect=()=>({...rect,width:rect.right-rect.left,height:rect.bottom-rect.top});
 return {made,box};
};
/* Page `n` as pdf.js laid it out at scale 1: the page at its frame's top left, the frame at `at` in the reader's window.
   A selection's PDF box [x0, y0, x1, y1] is then at (at.left + x, at.top + 792 − y) on the screen. */
const laidOut=(f,n,{at={left:50,top:40},second=null,border=0}={})=>{
 const live=ReaderAssist.viewportFor([0,0,612,792],0,{scale:1}),core=f.reader._internalReader,app={pdfViewer:{getPageView:()=>({viewport:live})}};
 let view,doc;
 if(second){doc=second.document;view=core._secondaryView={_iframeWindow:{document:doc,PDFViewerApplication:app}};}
 else{doc=f.viewDoc;view=core._primaryView;view._iframeWindow.PDFViewerApplication=app;}
 view._iframe={getBoundingClientRect:()=>({left:at.left,top:at.top,right:at.left+800,bottom:at.top+860,width:800,height:860})};
 const page=doc.querySelector(`.page[data-page-number="${n}"]`),b=border,whole={left:0,top:0,right:612+2*b,bottom:792+2*b,width:612+2*b,height:792+2*b};
 page.getBoundingClientRect=()=>whole;
 // pdf.js draws the page inside its border: what is inside it is the page.
 if(b)for(const [k,v] of [['clientLeft',b],['clientTop',b],['clientWidth',612],['clientHeight',792]])Object.defineProperty(page,k,{value:v,configurable:true});
};
const selAt=(x0,y0,x1,y1)=>({text:'retained',position:{pageIndex:3,rects:[[x0,y0,x1,y1]]}});
const placed=f=>{const s=cardOf(f).style;return {top:s.top,bottom:s.bottom,left:s.left};};

test('a card opened from the selection popup takes the popup\'s place: just under the selected words and across their middle, by a press or by its key; over them when Zotero had put the popup over them; in the split view\'s second pane too; the popup\'s own box when the page cannot be measured',async()=>{
 const open=async({sel,popup,view='primary-view',layout='primary',press,border=0})=>{
  const f=fixture();await f.sync();SIZED(f);
  if(layout==='primary')laidOut(f,4,{border});
  if(layout==='secondary'){const second=parseHTML('<html><body><div class="page" data-page-number="4"></div></body></html>');laidOut(f,4,{at:{left:700,top:40},second});}
  const {box}=popupAt(f,sel,popup,view);
  f.aiReplies.push(JSON.stringify(RETAIN));f.aiReplies.push('It is the headline result.');
  press(f,box);await settle(40);
  assert.equal(cardOf(f).hidden,false);
  const at=placed(f);f.stop();return at;
 };
 const click=kind=>(f,box)=>box.querySelector(`button[data-kind="${kind}"]`).dispatchEvent(new f.win.Event('click'));
 // The words at (450..510, 156..168) on the screen; Zotero's popup under them, tall with its ten lines, down to 620.
 const word=selAt(400,664,460,676),under={left:360,top:188,right:600,bottom:620};
 assert.deepEqual(await open({sel:word,popup:under,press:click('dict')}),{top:'176px',bottom:'',left:'270px'},
  '사전: 8 under the words (168 + 8), across their middle (480 − 420 / 2), where the popup was; not under the popup (628)');
 assert.deepEqual(await open({sel:word,popup:under,press:(f)=>menuKey(f,f.viewDoc.body,{key:'e',code:'KeyE'})}),{top:'176px',bottom:'',left:'270px'},'설명 by its key E: the same place');
 assert.deepEqual(await open({sel:word,popup:under,border:9,press:click('dict')}),{top:'185px',bottom:'',left:'279px'},
  'a page drawn inside a 9px border: the words are 9 further in, and the card with them, never over them');
 assert.deepEqual(await open({sel:word,popup:under,press:(f,box)=>box.querySelector('[data-tool="comment"]').dispatchEvent(new f.win.Event('click'))}),{top:'176px',bottom:'',left:'270px'},'주석 달기 too');
 // A selection made upwards: Zotero put the popup over the words (570..582), and the card grows upwards from them.
 assert.deepEqual(await open({sel:selAt(400,250,460,262),popup:{left:360,top:130,right:600,bottom:550},press:click('explain')}),{top:'',bottom:'338px',left:'270px'},
  'held by its foot 8 over the words: 900 − 570 + 8');
 // The split view's second pane, its frame at 700: the words at 1100..1160 across.
 const second=await open({sel:word,popup:{left:1010,top:188,right:1250,bottom:620},view:'secondary-view',layout:'secondary',press:click('explain')});
 assert.equal(second.top,'176px','measured in the pane the popup stands in');assert.ok(parseFloat(second.left)>=700,'over the second pane: '+second.left);
 // A page pdf.js has not laid out: the popup's own box, as before.
 assert.deepEqual(await open({sel:word,popup:under,layout:'none',press:click('explain')}),{top:'628px',bottom:'',left:'360px'},'under the popup');
});

test('a card the reader made larger opens on the side of the selection it fits on at that size: under it when it fits there, else over it when it fits there, else on the side with more room, no taller than that room',async()=>{
 const open=async sel=>{
  const f=fixture();await f.sync();SIZED(f);laidOut(f,4);
  f.runtime.cache.readerAssist.inlineSize={w:1310,h:505};
  const {box}=popupAt(f,sel,{left:360,top:188,right:600,bottom:620});
  f.aiReplies.push('It is the headline result.');
  box.querySelector('button[data-kind="explain"]').dispatchEvent(new f.win.Event('click'));await settle(40);
  const s=cardOf(f).style,at={top:s.top,bottom:s.bottom,height:s.height,maxHeight:s.maxHeight};f.stop();return at;
 };
 assert.deepEqual(await open(selAt(400,664,460,676)),{top:'176px',bottom:'',height:'505px',maxHeight:'560px'},'words at 156..168: 712 under them, room for 505');
 assert.deepEqual(await open(selAt(400,220,460,232)),{top:'',bottom:'308px',height:'505px',maxHeight:'539px'},
  'words at 600..612: 268 under them is short of 505, 539 over them is not; the card goes over them (900 − 600 + 8)');
 assert.deepEqual(await open(selAt(400,400,460,412)),{top:'440px',bottom:'',height:'505px',maxHeight:'448px'},
  'words at 420..432: 448 under, 359 over, neither 505; under them, held to the 448 there is');
});

test('each group of the figure list folds on its name, the count kept in sight: the fold is the reader\'s, remembered, and kept when the list is drawn again for a search',async()=>{
 const f=fixture({structured:panelPaper()});fakeCanvases(f);drawablePdf(f);await f.sync();
 f.press(f.container.querySelectorAll('button')[2]);await settle(40);
 const rail=f.doc.querySelector('.sc-fig'),session=f.sessionOf();assert.equal(rail.hidden,false);
 const group=id=>rail.querySelector(`.sc-fig-group[data-group="${id}"]`),fold=id=>group(id).querySelector(':scope > .sc-fig-group-h > .sc-fig-group-fold');
 assert.ok(group('main')&&group('extended'),'본문 그림 and 확장 데이터 그림');
 const b=fold('main');
 assert.equal(b.querySelector('.sc-fig-group-name').textContent,'Main Figures');assert.equal(b.querySelector('.sc-ra-badge').textContent,'2');
 assert.equal(b.getAttribute('data-safe'),'view','it opens nothing');assert.equal(b.getAttribute('type'),'button');
 assert.equal(b.getAttribute('aria-expanded'),'true');assert.equal(b.title,'Collapse this section');assert.equal(group('main').getAttribute('data-folded'),'false');
 assert.equal(group('main').querySelectorAll('.sc-thumb').length,2);
 f.press(b);
 assert.equal(group('main').getAttribute('data-folded'),'true');assert.equal(b.getAttribute('aria-expanded'),'false');assert.equal(b.title,'Expand this section');
 assert.equal(group('extended').getAttribute('data-folded'),'false','the other groups as they were');
 assert.deepEqual(f.runtime.cache.readerAssist.figGroupsOpen,{main:false},'remembered');
 // Drawn again for a search: folded still, with the count of what it found.
 session.fig.search.value='field';session.fig.search.dispatchEvent(new f.win.Event('input'));
 await new Promise(r=>setTimeout(r,120));await settle(10);
 assert.equal(group('main').getAttribute('data-folded'),'true');assert.equal(fold('main').querySelector('.sc-ra-badge').textContent,'1');
 assert.equal(fold('main').getAttribute('aria-expanded'),'false');
 session.fig.search.value='';session.fig.search.dispatchEvent(new f.win.Event('input'));
 await new Promise(r=>setTimeout(r,120));await settle(10);
 assert.equal(group('main').getAttribute('data-folded'),'true');
 // Opened again from its name.
 f.press(fold('main'));
 assert.equal(group('main').getAttribute('data-folded'),'false');assert.deepEqual(f.runtime.cache.readerAssist.figGroupsOpen,{main:true});
 // The sheet: a folded group shows its name alone, its chevron turned.
 assert.match(READER_CSS,/\.sc-fig-group\[data-folded="true"\]>:not\(\.sc-fig-group-h\)\{display:none\}/);
 assert.match(READER_CSS,/\.sc-fig-group\[data-folded="true"\] \.sc-fig-group-fold svg\{transform:rotate\(-90deg\)\}/);
 f.stop();
});

/* ---- part of the conversation deleted, and the AI tab's words corrected by hand ---------------------- */
const typed=(f,node,text)=>{node.textContent=text;node.dispatchEvent(new f.win.Event('input',{bubbles:true}));};
const STAMP=/^Edited by you · \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;

/* ---- a question put right and asked again, or deleted with its answer --------------------------------- */
const askBar=f=>f.panel().querySelector('.sc-ra-askbar'),talkList=f=>f.panel().querySelector('.sc-ra-messages');
const talk=async(f,...turns)=>{for(const [q,a] of turns){f.aiReplies.push(a);typeText(f,q);f.press(f.byText('Send',askBar(f)));await settle(30);}};
const THREE=[['First?','One.'],['Second?','Two.'],['Third?','Three.']];
const talked=f=>f.sessionOf().data.chat.map(m=>m.content);
// The conversation as it stands on screen; the words in brackets are in the box of a question being put right.
const stands=f=>[...talkList(f).children].filter(n=>!n.classList.contains('sc-ra-ask-actions')).map(n=>n.classList.contains('sc-ra-edit')?'['+n.querySelector('.sc-ra-edit-box').textContent+']':(n.querySelector('.sc-ra-md')||n).textContent);
const underQuestion=(f,q)=>{const m=[...talkList(f).querySelectorAll('.sc-ra-msg-user')].find(n=>n.querySelector('.sc-ra-md').textContent===q);assert.ok(m,'“'+q+'” stands there');assert.ok(m.nextElementSibling.classList.contains('sc-ra-ask-actions'),'its buttons are right under it');return m.nextElementSibling;};
const fixCard=f=>talkList(f).querySelector('.sc-ra-edit[data-edit="question"]');
const putRight=async(f,q)=>{f.press(underQuestion(f,q).children[0]);await settle();return fixCard(f).querySelector('.sc-ra-edit-box');};
const dropIt=async(f,q)=>{f.press(underQuestion(f,q).children[1]);await settle(12);};
const keyIn=(f,node,props)=>{const e=Object.assign(new f.win.Event('keydown',{bubbles:true,cancelable:true}),props);node.dispatchEvent(e);return e;};
const words_=body=>body.messages.slice(1).map(m=>m.role[0]+': '+m.content);
const undoLine=f=>askBar(f).querySelector('.sc-ra-gone');
// An answer that comes when it is let go.
const later=f=>{const hold={};f.aiReplies.push(()=>new Promise(r=>{hold.answer=text=>r({status:200,response:{choices:[{message:{content:text}}]}});hold.fail=()=>r({status:500,response:{}});}));return hold;};

test('under each question of the conversation stand a pencil and a trash, always there and under nothing else; they step aside while exchanges are picked',async()=>{
 const f=fixture();await f.open();await talk(f,...THREE);
 const rows=()=>[...f.panel().querySelectorAll('.sc-ra-ask-actions')];
 assert.equal(rows().length,3);
 for(const [q] of THREE)assert.deepEqual([...underQuestion(f,q).children].map(b=>[b.title,b.getAttribute('aria-label'),b.getAttribute('data-writes')]),[['Edit the question','Edit the question','cache'],['Delete the question and its answer','Delete the question and its answer','cache']]);
 assert.deepEqual(ReaderAssist.unmarkedButtons(f.panel()),[]);
 assert.ok(rows().every(r=>!r.closest('.sc-ra-msg')),'outside the bubble');
 // The keyboard comes to them as to the answer's buttons: inside a group Tab stops at, each reached with the arrows.
 assert.ok(rows().every(r=>r.closest('[data-tabstop]')&&[...r.children].every(b=>b.getAttribute('tabindex')==='-1')));
 f.press(f.byText('Select and delete',paneOf(f,'ask')));await settle();assert.equal(rows().length,0);
 f.doc.dispatchEvent(Object.assign(new f.win.Event('keydown',{bubbles:true,cancelable:true}),{key:'Escape'}));await settle();assert.equal(rows().length,3);
 f.stop();
});

test('a question put right is asked again where it stands: it goes on from what was said before it, it and its answer are replaced, and what was said after them stays',async()=>{
 const f=fixture();await f.open();await talk(f,...THREE);
 let box=await putRight(f,'Second?');
 assert.deepEqual(stands(f),['First?','One.','[Second?]','Two.','Third?','Three.'],'its words open in the place of the bubble');
 assert.equal(underQuestion(f,'First?').children.length,2);assert.equal(talkList(f).querySelectorAll('.sc-ra-ask-actions').length,2,'the open one has its own buttons');
 assert.deepEqual([...fixCard(f).querySelectorAll('button')].map(b=>[b.textContent,b.title,b.getAttribute('aria-keyshortcuts'),b.getAttribute('data-safe')||b.getAttribute('data-opens')]),[['Cancel','Cancel (Esc)','Escape','view'],['Send','Send (Enter)','Enter','ai']]);
 assert.equal(fixCard(f).querySelector('.sc-ra-hint'),null);
 for(const key of ['r','l','ArrowLeft','ArrowUp',' '])assert.deepEqual(nativeKeydown(Object.assign(new f.win.Event('keydown',{cancelable:true}),{key,target:box}),{readAloudActive:true}),[],'"'+key+'" is typed, and is no shortcut of the reader');
 assert.ok(fixCard(f).querySelector('.sc-ra-edit-row').hasAttribute('data-tabstop'),'Tab goes from the words to the buttons');
 // Esc and Cancel leave the question and its answer as they were.
 typed(f,box,'Something else');assert.equal(keyIn(f,box,{key:'Escape'}).defaultPrevented,true);await settle();
 assert.deepEqual(stands(f),['First?','One.','Second?','Two.','Third?','Three.']);
 box=await putRight(f,'Second?');typed(f,box,'Something else');f.press(f.byText('Cancel',fixCard(f)));await settle();
 assert.deepEqual(stands(f),['First?','One.','Second?','Two.','Third?','Three.']);assert.equal(aiBodies(f).length,3,'nothing was asked');
 // One at a time: another question's pencil puts the first box away.
 await putRight(f,'First?');box=await putRight(f,'Second?');assert.equal(talkList(f).querySelectorAll('.sc-ra-edit').length,1);
 // Nothing to ask: Send is not to be pressed. Shift+Enter and the Enter that closes a Korean composition do not send.
 typed(f,box,'  ');assert.equal(f.byText('Send',fixCard(f)).disabled,true);keyIn(f,box,{key:'Enter'});await settle();assert.ok(fixCard(f));
 typed(f,box,'Second,\nbetter?');assert.equal(f.byText('Send',fixCard(f)).disabled,false);
 keyIn(f,box,{key:'Enter',shiftKey:true});keyIn(f,box,{key:'Enter',isComposing:true,keyCode:229});await settle(12);assert.equal(aiBodies(f).length,3);
 const hold=later(f);keyIn(f,box,{key:'Enter'});await settle(30);
 assert.deepEqual(words_(aiBodies(f)[3]),['u: First?','a: One.','u: Second,\nbetter?'],'only what was said before it goes with it');
 assert.deepEqual(stands(f),['First?','One.','Second,\nbetter?','…','Third?','Three.'],'the answer is written there');
 hold.answer('Two, better.');await settle(30);
 assert.deepEqual(stands(f),['First?','One.','Second,\nbetter?','Two, better.','Third?','Three.']);
 assert.deepEqual([...talkList(f).querySelectorAll('.sc-ra-msg')].map(m=>m.getAttribute('data-index')),['0','1','2','3','4','5']);
 // What is asked next goes on from the conversation as it stands now, and it is what is kept.
 await talk(f,['Fourth?','Four.']);
 assert.deepEqual(words_(aiBodies(f)[4]),['u: First?','a: One.','u: Second,\nbetter?','a: Two, better.','u: Third?','a: Three.','u: Fourth?']);
 await new Promise(r=>setTimeout(r,900));
 assert.deepEqual(JSON.parse(f.fileIO.files.get(f.folder+'1-ATT.state.json')).chat.map(m=>m.content),['First?','One.','Second,\nbetter?','Two, better.','Third?','Three.','Fourth?','Four.']);
 f.stop();
});

test('an answer written again in the middle of the conversation is shown whole, however long; an older long one is folded as before',async()=>{
 const f=fixture();await f.open();const long=n=>('Sentence '+n+' of a long answer. ').repeat(60).trim();
 await talk(f,['First?',long(1)],['Second?','Two.']);
 const first=()=>talkList(f).querySelector('.sc-ra-msg-assistant');
 assert.equal(first().getAttribute('data-folded'),'true');
 f.aiReplies.push(long(2));typed(f,await putRight(f,'First?'),'First, again?');f.press(f.byText('Send',fixCard(f)));await settle(30);
 assert.match(first().textContent,/^Sentence 2/);assert.equal(first().getAttribute('data-folded'),'false');
 f.stop();
});

test('a question put right that gets no answer gives its place back: the old question and its answer return, the note says why, and the words typed are in the box again; Stop does the same',async()=>{
 const f=fixture();await f.open();await talk(f,...THREE);
 f.aiReplies.push(()=>({status:500,response:{}}));
 typed(f,await putRight(f,'First?'),'First, better?');f.press(f.byText('Send',fixCard(f)));await settle(30);
 assert.deepEqual(stands(f),['[First, better?]','One.','Second?','Two.','Third?','Three.']);assert.deepEqual(talked(f),['First?','One.','Second?','Two.','Third?','Three.']);
 assert.match(askBar(f).querySelector('.sc-ra-note').textContent,/500|AI/);assert.equal(inputOf(f).textContent,'','the question box is left alone');
 const hold=later(f);f.press(f.byText('Send',fixCard(f)));await settle(20);
 assert.deepEqual(stands(f),['First, better?','…','Second?','Two.','Third?','Three.']);
 f.press(f.byText('Stop',askBar(f)));await settle(20);
 assert.deepEqual(stands(f),['[First, better?]','One.','Second?','Two.','Third?','Three.']);
 f.press(f.byText('Cancel',fixCard(f)));await settle();assert.deepEqual(stands(f),['First?','One.','Second?','Two.','Third?','Three.']);
 hold.answer('Too late.');await settle(12);assert.deepEqual(talked(f),['First?','One.','Second?','Two.','Third?','Three.']);
 // While another question is being put right, the words of the one that failed go to the question box.
 const slow=later(f);typed(f,await putRight(f,'First?'),'First, at last?');f.press(f.byText('Send',fixCard(f)));await settle(20);
 await putRight(f,'Third?');slow.fail();await settle(30);
 assert.deepEqual(stands(f),['First?','One.','Second?','Two.','[Third?]','Three.']);assert.equal(inputOf(f).textContent,'First, at last?');
 f.stop();
});

test('a question put right while another answer is written waits and then takes its own place; the one being answered is asked anew at once; the box keeps what is typed in it through it all',async()=>{
 const f=fixture();await f.open();await talk(f,...THREE.slice(0,2));
 const third=later(f);typeText(f,'Third?');f.press(f.byText('Send',askBar(f)));await settle(20);
 const box=await putRight(f,'First?');typed(f,box,'First, better?');
 third.answer('Three.');await settle(30);
 assert.equal(fixCard(f).querySelector('.sc-ra-edit-box'),box,'the same box, never taken out of the page');assert.deepEqual(stands(f),['[First, better?]','One.','Second?','Two.','Third?','Three.']);
 // Behind an answer: it waits its turn.
 const fourth=later(f);typeText(f,'Fourth?');f.press(f.byText('Send',askBar(f)));await settle(20);
 f.press(f.byText('Send',fixCard(f)));await settle(12);
 assert.equal(aiBodies(f).length,4);assert.match(askBar(f).querySelector('.sc-ra-queued').textContent,/First, better\?/);
 assert.deepEqual(stands(f),['First?','One.','Second?','Two.','Third?','Three.','Fourth?','…']);
 f.aiReplies.push('One, better.');fourth.answer('Four.');await settle(40);
 assert.deepEqual(stands(f),['First, better?','One, better.','Second?','Two.','Third?','Three.','Fourth?','Four.']);assert.deepEqual(words_(aiBodies(f)[4]),['u: First, better?']);
 // The question being answered: that answer ends and the new one is written in its place.
 const fifth=later(f);typeText(f,'Fifth?');f.press(f.byText('Send',askBar(f)));await settle(20);
 f.aiReplies.push('Five.');typed(f,await putRight(f,'Fifth?'),'Fifth, better?');f.press(f.byText('Send',fixCard(f)));await settle(40);
 fifth.answer('Too late.');await settle(20);
 assert.deepEqual(stands(f).slice(-2),['Fifth, better?','Five.']);assert.equal(talked(f).length,10);
 assert.equal(askBar(f).querySelector('.sc-ra-busy').hidden,true);assert.equal(askBar(f).querySelector('.sc-ra-note').textContent,'');
 f.stop();
});

test('a question goes again the way it went: a general one stays general whatever 이 논문만 says, a quick one keeps its page and, unchanged, the parts it is about, and words of an answer go with theirs',async()=>{
 const f=fixture();await f.open();
 f.press(paperOnly(f));await settle();await talk(f,['A general one?','In general.']);f.press(paperOnly(f));await settle();assert.equal(isPaper(f),true);
 f.aiReplies.push('Still in general.');typed(f,await putRight(f,'A general one?'),'A better general one?');f.press(f.byText('Send',fixCard(f)));await settle(30);
 assert.doesNotMatch(aiBodies(f)[1].messages[0].content,/EXCERPT/);assert.equal(isPaper(f),true,'the button is about the next question');
 assert.deepEqual(f.sessionOf().data.chat.map(m=>m.mode),['general','general']);assert.equal(talkList(f).querySelectorAll('.sc-ra-turn').length,1);
 // A quick question: asked again as it was, and then in other words.
 f.aiReplies.push('A bar chart (p. 3).');f.press([...askBar(f).querySelectorAll('.sc-ra-chip')].find(b=>/current figure/.test(b.textContent)));await settle(30);
 const quick=PC.quickPrompt('figure',I18N.t).question,sentAs=[];const real=PC.chatMessages;
 try{
  PC.chatMessages=args=>{sentAs.push([args.forcePage,args.mine,args.intent]);return real(args);};
  f.aiReplies.push('A bar chart, again (p. 3).');await putRight(f,quick);f.press(f.byText('Send',fixCard(f)));await settle(30);
  f.aiReplies.push('In percent (p. 3).');typed(f,await putRight(f,quick),'What are the units of this figure?');f.press(f.byText('Send',fixCard(f)));await settle(30);
 }finally{PC.chatMessages=real;}
 assert.deepEqual(sentAs,[[true,null,{parts:['caption']}],[true,null,null]]);
 // Words of an answer, quoted over the question: the quote stands over the box too, and only the question is put right.
 await selectWords(f,talkList(f).querySelectorAll('.sc-ra-msg-assistant .sc-ra-md')[1],'In percent');f.press(menuLine(f,'ask'));await settle(12);
 await talk(f,['Of what?','Of the first value.']);
 const box=await putRight(f,'“In percent”\nOf what?');
 assert.equal(fixCard(f).querySelector('.sc-ra-quote').textContent,'“In percent”');assert.equal(box.textContent,'Of what?');
 f.aiReplies.push('Of the activity at the start.');typed(f,box,'Of what exactly?');f.press(f.byText('Send',fixCard(f)));await settle(30);
 assert.match(aiBodies(f).at(-1).messages[0].content,/in an earlier answer and asks about it\):\n"In percent"/);assert.equal(aiBodies(f).at(-1).messages.at(-1).content,'Of what exactly?');
 assert.deepEqual(stands(f).slice(-2),['“In percent”\nOf what exactly?','Of the activity at the start.']);
 f.stop();
});

test('the trash takes a question with its answer at one press; for eight seconds a line over the question box puts them back where they stood, also when another question was asked meanwhile',async()=>{
 const f=fixture({holdTimers:true});await f.open();await talk(f,...THREE);
 const saved=async()=>{await f.fire();return JSON.parse(f.fileIO.files.get(f.folder+'1-ATT.state.json')).chat.map(m=>m.content);};
 assert.equal(undoLine(f).hidden,true);
 await dropIt(f,'Second?');
 assert.deepEqual(stands(f),['First?','One.','Third?','Three.']);assert.equal(aiBodies(f).length,3);
 assert.equal(undoLine(f).hidden,false);assert.equal(undoLine(f).getAttribute('role'),'status');assert.equal(undoLine(f).querySelector('.sc-ra-gone-text').textContent,'Question and answer deleted.');
 assert.deepEqual(ReaderAssist.unmarkedButtons(askBar(f)),[]);
 f.press(f.byText('Undo',undoLine(f)));await settle();
 assert.deepEqual(stands(f),['First?','One.','Second?','Two.','Third?','Three.']);assert.equal(undoLine(f).hidden,true);
 // The last one, put back after one more question was asked; the first one too.
 await dropIt(f,'Third?');await talk(f,['Fourth?','Four.']);assert.deepEqual(stands(f),['First?','One.','Second?','Two.','Fourth?','Four.']);
 f.press(f.byText('Undo',undoLine(f)));await settle();assert.deepEqual(stands(f),['First?','One.','Second?','Two.','Third?','Three.','Fourth?','Four.']);
 await dropIt(f,'First?');f.press(f.byText('Undo',undoLine(f)));await settle();assert.deepEqual(stands(f).slice(0,3),['First?','One.','Second?']);
 // Another one deleted takes the line over; its time up, the line goes and what was deleted stays so.
 await dropIt(f,'First?');await dropIt(f,'Fourth?');f.press(f.byText('Undo',undoLine(f)));await settle();
 assert.deepEqual(stands(f),['Second?','Two.','Third?','Three.','Fourth?','Four.']);
 await dropIt(f,'Second?');assert.deepEqual(await saved(),['Third?','Three.','Fourth?','Four.']);
 assert.equal(undoLine(f).hidden,true,'eight seconds later');assert.equal(askBar(f).querySelector('.sc-ra-ask-state').hidden,true);
 // Picking and 대화 지우기 end it, and the last one gone leaves an empty conversation.
 await dropIt(f,'Third?');f.press(f.byText('Select and delete',paneOf(f,'ask')));await settle();assert.equal(undoLine(f).hidden,true);
 f.press(f.byText('Cancel',askBar(f)));await settle();
 await dropIt(f,'Fourth?');assert.match(talkList(f).textContent,/No conversation yet/);assert.equal(f.byText('Clear conversation',paneOf(f,'ask')).hidden,true);
 f.press(f.byText('Undo',undoLine(f)));await settle();assert.deepEqual(await saved(),['Fourth?','Four.']);
 f.stop();
});

test('the trash on the question being answered ends that answer, and what waited goes out; put back, it says the answer was cut',async()=>{
 const f=fixture();await f.open();await talk(f,['First?','One.']);
 const second=later(f);typeText(f,'Second?');f.press(f.byText('Send',askBar(f)));await settle(20);
 f.aiReplies.push('Three.');typeText(f,'Third?');f.press(f.byText('Send',askBar(f)));await settle(12);
 await dropIt(f,'Second?');await settle(40);
 assert.deepEqual(stands(f),['First?','One.','Third?','Three.']);assert.equal(askBar(f).querySelector('.sc-ra-busy').hidden,true);
 second.answer('Too late.');await settle(20);assert.deepEqual(stands(f),['First?','One.','Third?','Three.']);assert.equal(inputOf(f).textContent,'','its words are not put in the box');
 f.press(f.byText('Undo',undoLine(f)));await settle();
 assert.deepEqual(stands(f),['First?','One.','Second?','','Third?','Three.']);assert.ok(talkList(f).querySelectorAll('.sc-ra-msg-assistant')[1].querySelector('.sc-ra-error').textContent);
 // A question with no answer is no turn of the conversation: the next one is sent without it.
 await talk(f,['Fourth?','Four.']);assert.deepEqual(words_(aiBodies(f).at(-1)),['u: First?','a: One.','u: Third?','a: Three.','u: Fourth?']);
 // A question put right that is deleted before anything came goes with what it was to replace, and comes back as it was.
 later(f);typed(f,await putRight(f,'First?'),'First, better?');f.press(f.byText('Send',fixCard(f)));await settle(20);
 await dropIt(f,'First, better?');await settle(20);assert.deepEqual(stands(f).slice(0,2),['Second?','']);assert.equal(fixCard(f),null);
 f.press(f.byText('Undo',undoLine(f)));await settle();assert.deepEqual(stands(f).slice(0,2),['First?','One.']);
 f.stop();
});

test('closed while an answer is written, the conversation keeps what had come and says it was cut; a question being asked again keeps its old answer',async()=>{
 const f=fixture();await f.open();await talk(f,...THREE.slice(0,2));
 const hold={};f.aiReplies.push(sse(['Half of ','the answer.'],{hold}));typeText(f,'Third?');f.press(f.byText('Send',askBar(f)));await settle(40);
 f.stop();await settle(12);
 const file=()=>JSON.parse(f.fileIO.files.get(f.folder+'1-ATT.state.json')).chat;
 assert.deepEqual(file().slice(-2).map(m=>[m.content,m.streaming||false,m.incomplete||'']),[['Third?',false,''],['Half of ',false,'closed']]);
 const g=fixture({io:f.fileIO});await g.open();await settle(10);
 assert.deepEqual(stands(g).slice(-2).map(x=>x.trim()),['Third?','Half of']);
 const cut=[...talkList(g).querySelectorAll('.sc-ra-msg-assistant')].at(-1);
 assert.match(cut.textContent,/stopped partway/);assert.ok(cut.querySelector('.sc-ra-msg-actions'),'it can be copied');
 // Asked again from there, and closed again before anything came: the old answer is still there.
 later(g);typed(g,await putRight(g,'First?'),'First, better?');g.press(g.byText('Send',fixCard(g)));await settle(20);
 assert.deepEqual(stands(g).slice(0,2),['First, better?','…']);g.stop();await settle(12);
 const h=fixture({io:f.fileIO});await h.open();await settle(10);assert.deepEqual(stands(h).slice(0,4),['First?','One.','Second?','Two.']);h.stop();
 // A state left by a Zotero that ended in the middle (streaming, never finished) reads the same way.
 const state=JSON.parse(f.fileIO.files.get(f.folder+'1-ATT.state.json'));state.chat=[{role:'user',content:'Q?',at:1},{role:'assistant',content:'Some ',streaming:true,at:2}];
 f.fileIO.files.set(f.folder+'1-ATT.state.json',JSON.stringify(state));
 const k=fixture({io:f.fileIO});await k.open();await settle(10);
 assert.equal(k.sessionOf().data.chat[1].streaming,undefined);assert.match(talkList(k).textContent,/stopped partway/);assert.ok(talkList(k).querySelector('.sc-ra-msg-actions'));k.stop();
});

// The first words of an answer, and then the connection is gone.
const breaksOff=words=>options=>{
 const listeners={},xhr={readyState:3,responseText:'',getResponseHeader:()=>'text/event-stream',addEventListener:(n,fn)=>(listeners[n]||=[]).push(fn)};
 options.requestObserver(xhr);xhr.responseText+='data: '+JSON.stringify({choices:[{delta:{content:words}}]})+'\n\n';for(const fn of listeners.progress||[])fn();
 return Promise.reject(Object.assign(new Error('network down'),{status:0}));
};
// The lines over the question box, a question put right and one typed, each sent.
const line_=f=>({lines:()=>[...askBar(f).querySelectorAll('.sc-ra-queued')].filter(n=>!n.hidden).map(n=>n.querySelector('.sc-ra-queued-text').textContent),
 fix:async(q,words)=>{typed(f,await putRight(f,q),words);f.press(f.byText('Send',fixCard(f)));await settle(12);},
 type:async words=>{typeText(f,words);f.press(f.byText('Send',askBar(f)));await settle(12);}});
const RESTORE='Restore the previous answer';
const SAID=['First?','One.','Second?','Two.','Third?','Three.'];

test('until the new answer to a question put right is whole, the old question and answer are kept: under one that is stopped or breaks off a button brings them back, and a whole one keeps nothing of them',async()=>{
 const f=fixture();await f.open();await talk(f,...THREE);
 const saved=async()=>{await new Promise(r=>setTimeout(r,900));return JSON.parse(f.fileIO.files.get(f.folder+'1-ATT.state.json')).chat;};
 const again=async(q,words,reply)=>{f.aiReplies.push(reply);typed(f,await putRight(f,q),words);f.press(f.byText('Send',fixCard(f)));await settle(60);};
 // Stopped after its first words.
 const hold={};await again('Second?','Second, better?',sse(['Two, ','better.'],{hold}));
 assert.equal(f.byText(RESTORE,talkList(f)),undefined,'nothing to bring back while it is written');
 f.press(f.byText('Stop',askBar(f)));await settle(40);
 assert.deepEqual(stands(f).map(s=>s.trim()),['First?','One.','Second, better?','Two,','Third?','Three.']);
 const back=f.byText(RESTORE,talkList(f));assert.ok(back);assert.equal(back.closest('.sc-ra-msg'),talkList(f).querySelectorAll('.sc-ra-msg')[3],'under the answer that was cut');
 assert.deepEqual(ReaderAssist.unmarkedButtons(f.panel()),[]);
 f.press(back);await settle(12);assert.deepEqual(stands(f),SAID);assert.equal(f.byText(RESTORE,talkList(f)),undefined);
 // Broken off by the network, and kept so with the paper.
 await again('Second?','Second, better?',breaksOff('Two, '));
 assert.deepEqual((await saved())[3].replaced.map(m=>m.content),['Second?','Two.']);
 // Put right once more from there and cut again: what comes back is the last answer that was whole.
 await again('Second, better?','Second, at last?',breaksOff('Well, '));
 assert.deepEqual(stands(f).map(s=>s.trim()),['First?','One.','Second, at last?','Well,','Third?','Three.']);
 f.press(f.byText(RESTORE,talkList(f)));await settle(12);assert.deepEqual(stands(f),SAID);
 // A whole answer: the old one goes, from the file too. The next question is sent without what was replaced.
 await again('Second?','Second, better?','Two, better.');
 assert.deepEqual(stands(f),['First?','One.','Second, better?','Two, better.','Third?','Three.']);
 assert.ok((await saved()).every(m=>!('replaced' in m)));
 // An answer asked for the first time and cut has nothing before it.
 f.aiReplies.push(breaksOff('Fo'));typeText(f,'Fourth?');f.press(f.byText('Send',askBar(f)));await settle(60);assert.equal(f.byText(RESTORE,talkList(f)),undefined);
 f.stop();
});

test('the reader closed while a question put right is being answered: the button is there on the next opening; with nothing come yet the old answer stands there again, and the question put right at the end',async()=>{
 const f=fixture();await f.open();await talk(f,...THREE);
 const hold={};f.aiReplies.push(sse(['One, ','better.'],{hold}));typed(f,await putRight(f,'First?'),'First, better?');f.press(f.byText('Send',fixCard(f)));await settle(40);
 f.stop();await settle(12);
 const g=fixture({io:f.fileIO});await g.open();await settle(10);
 assert.deepEqual(stands(g).slice(0,2).map(s=>s.trim()),['First, better?','One,']);
 g.press(g.byText(RESTORE,talkList(g)));await settle(12);assert.deepEqual(stands(g),SAID);g.stop();await settle(12);
 // A state left by a Zotero that ended in the middle, before the first word.
 const path=f.folder+'1-ATT.state.json',state=JSON.parse(f.fileIO.files.get(path)),old=state.chat.slice(2,4);
 state.chat.splice(2,2,{role:'user',content:'Second, better?',at:5},{role:'assistant',content:'',streaming:true,at:6,replaced:old});f.fileIO.files.set(path,JSON.stringify(state));
 const h=fixture({io:f.fileIO});await h.open();await settle(10);assert.deepEqual(stands(h),[...SAID,'Second, better?','']);h.stop();
});

test('an entry of its own that stands under an answer stays there when the question over it is put right',async()=>{
 const f=fixture();await f.open();await talk(f,...THREE.slice(0,2));
 // As an older version sent a dictionary entry to the conversation: an answer with no question of its own.
 f.sessionOf().data.chat.splice(2,0,{role:'assistant',content:'thumb: the part that grips',at:3});
 f.aiReplies.push('One, better.');typed(f,await putRight(f,'First?'),'First, better?');f.press(f.byText('Send',fixCard(f)));await settle(40);
 assert.deepEqual(stands(f),['First, better?','One, better.','thumb: the part that grips','Second?','Two.']);
 f.stop();
});

test('a question typed and one put right both wait for the answer being written, each on a line of its own, and both are asked; either can be dropped, and a waiting one is taken back with its pencil',async()=>{
 const f=fixture();await f.open();await talk(f,...THREE.slice(0,2));
 const {lines,fix,type}=line_(f);
 let hold=later(f);await type('Third?');
 await type('A long fourth question?');await fix('First?','First, better?');await fix('Second?','Second, better?');
 assert.deepEqual(lines(),['Next question: A long fourth question?','Next question: First, better?','Next question: Second, better?']);
 assert.deepEqual(ReaderAssist.unmarkedButtons(askBar(f)),[]);assert.equal(inputOf(f).textContent,'');
 // Put right once more before it was asked: its own words are in the box, and it takes its own place only.
 let box=await putRight(f,'First?');assert.equal(box.textContent,'First, better?');assert.deepEqual(lines(),['Next question: A long fourth question?','Next question: Second, better?']);
 typed(f,box,'First, at last?');f.press(f.byText('Send',fixCard(f)));await settle(12);
 assert.deepEqual(lines(),['Next question: A long fourth question?','Next question: Second, better?','Next question: First, at last?']);
 f.press([...askBar(f).querySelectorAll('.sc-ra-queued')][1].querySelector('button'));await settle();
 assert.deepEqual(lines(),['Next question: A long fourth question?','Next question: First, at last?']);
 f.aiReplies.push('Four.','One, at last.');hold.answer('Three.');await settle(80);
 assert.deepEqual(stands(f),['First, at last?','One, at last.','Second?','Two.','Third?','Three.','A long fourth question?','Four.']);assert.deepEqual(lines(),[]);
 // Stop ends the answer, and what waits behind it is held back: each can be sent or dropped.
 hold=later(f);await type('Fifth?');await type('Sixth?');await fix('Second?','Second, once more?');assert.equal(lines().length,2);
 const asked=aiBodies(f).length;f.press(f.byText('Stop',askBar(f)));await settle(30);
 assert.deepEqual(lines(),['Not sent: Sixth?','Not sent: Second, once more?']);assert.equal(aiBodies(f).length,asked);assert.equal(inputOf(f).textContent,'Fifth?');
 assert.deepEqual(ReaderAssist.unmarkedButtons(askBar(f)),[]);
 f.press(f.byText('Cancel the waiting question',askBar(f)));await settle();assert.deepEqual(lines(),['Not sent: Second, once more?']);
 f.aiReplies.push('Two, once more.');f.press(f.byText('Send now',askBar(f)));await settle(40);
 assert.deepEqual(stands(f).slice(2,4),['Second, once more?','Two, once more.']);assert.deepEqual(lines(),[]);
 f.stop();
});

test('when nothing comes of an answer, what waits behind it is not sent into the same failure: every question keeps its place on the lines, and they go out after the next answer that comes',async()=>{
 const f=fixture();await f.open();const {lines,type}=line_(f),refused=()=>({status:500,response:{}});
 const hold=later(f);await type('First?');await type('Second?');await type('Third?');
 hold.fail();await settle(40);
 assert.equal(aiBodies(f).length,1);assert.deepEqual(talked(f),[]);
 assert.equal(inputOf(f).textContent,'First?');assert.deepEqual(lines(),['Not sent: Second?','Not sent: Third?']);
 f.aiReplies.push('One.','Two.','Three.');f.press(f.byText('Send',askBar(f)));await settle(100);
 assert.deepEqual(talked(f),SAID);assert.deepEqual(lines(),[]);
 // A waiting one is refused while something else is typed: it stands first, in front of the one after it.
 const next=later(f);await type('Fourth?');await type('Fifth?');await type('Sixth?');
 f.aiReplies.push(refused);typeText(f,'Half a thought');next.answer('Four.');await settle(60);
 assert.equal(inputOf(f).textContent,'Half a thought');assert.deepEqual(lines(),['Not sent: Fifth?','Not sent: Sixth?']);
 // One is sent by hand, and the other follows it.
 f.aiReplies.push('Six.','Five.');f.press(f.byText('Send now',[...askBar(f).querySelectorAll('.sc-ra-queued')][1]));await settle(80);
 assert.deepEqual(talked(f).slice(-6),['Fourth?','Four.','Sixth?','Six.','Fifth?','Five.']);assert.deepEqual(lines(),[]);assert.equal(inputOf(f).textContent,'Half a thought');
 // With nothing waiting, a question that failed while something else is typed has a line of its own too.
 const last=later(f);typeText(f,'Seventh?');f.press(f.byText('Send',askBar(f)));await settle(12);typeText(f,'Another thought');last.fail();await settle(40);
 assert.equal(inputOf(f).textContent,'Another thought');assert.deepEqual(lines(),['Not sent: Seventh?']);
 f.stop();
});

test('questions put right that wait behind an answer are not lost when one of them fails: it opens again in its place, and the others stay on their lines',async()=>{
 const f=fixture();await f.open();await talk(f,...THREE.slice(0,2));const {lines,fix,type}=line_(f);
 const hold=later(f);await type('Third?');await fix('First?','First, better?');await fix('Second?','Second, better?');
 f.aiReplies.push(()=>({status:500,response:{}}));hold.answer('Three.');await settle(60);
 assert.deepEqual(stands(f),['[First, better?]','One.','Second?','Two.','Third?','Three.']);assert.deepEqual(lines(),['Not sent: Second, better?']);
 f.aiReplies.push('One, better.','Two, better.');f.press(f.byText('Send',fixCard(f)));await settle(80);
 assert.deepEqual(stands(f),['First, better?','One, better.','Second, better?','Two, better.','Third?','Three.']);assert.deepEqual(lines(),[]);
 // Another question's box is open and the question box holds words: the one that failed waits on a line, and takes its place from there.
 const slow=later(f);await fix('First, better?','First, at last?');typeText(f,'Half a thought');await putRight(f,'Third?');slow.fail();await settle(40);
 assert.deepEqual(lines(),['Not sent: First, at last?']);assert.equal(inputOf(f).textContent,'Half a thought');
 assert.ok([...askBar(f).querySelectorAll('.sc-ra-queued:not([hidden]) button')].every(b=>b.getAttribute('tabindex')==='-1'),'reached with the arrow keys, as the buttons beside it');
 f.aiReplies.push('One, at last.');f.press(f.byText('Send now',askBar(f)));await settle(40);
 assert.deepEqual(stands(f).slice(0,2),['First, at last?','One, at last.']);
 f.stop();
});

test('a waiting question taken up with its pencil and left as it was waits again where it stood, and is asked at once when the answer it waited for has ended; the conversation cleared meanwhile asks nothing',async()=>{
 const f=fixture();await f.open();await talk(f,...THREE.slice(0,2));const {lines,fix,type}=line_(f);
 const esc=()=>fixCard(f).querySelector('.sc-ra-edit-box').dispatchEvent(Object.assign(new f.win.Event('keydown',{bubbles:true,cancelable:true}),{key:'Escape'}));
 const both=['Next question: First, better?','Next question: Fourth?'];
 let hold=later(f);await type('Third?');await fix('First?','First, better?');await type('Fourth?');assert.deepEqual(lines(),both);
 await putRight(f,'First?');assert.deepEqual(lines(),both.slice(1));esc();await settle();assert.deepEqual(lines(),both);
 // The pencil of another question lets go of it the same way.
 await putRight(f,'First?');await putRight(f,'Second?');assert.deepEqual(lines(),both);f.press(f.byText('Cancel',fixCard(f)));await settle();
 await putRight(f,'First?');f.aiReplies.push('Four.');hold.answer('Three.');await settle(60);
 assert.deepEqual(stands(f),['[First, better?]','One.','Second?','Two.','Third?','Three.','Fourth?','Four.']);
 f.aiReplies.push('One, better.');esc();await settle(40);
 assert.deepEqual(stands(f),['First, better?','One, better.','Second?','Two.','Third?','Three.','Fourth?','Four.']);assert.deepEqual(lines(),[]);
 hold=later(f);await type('Fifth?');await fix('Second?','Second, better?');await putRight(f,'Second?');hold.answer('Five.');await settle(40);
 const asked=aiBodies(f).length;f.press(f.byText('Clear conversation'));await settle(30);
 assert.equal(aiBodies(f).length,asked);assert.deepEqual(talked(f),[]);assert.deepEqual(lines(),[]);assert.equal(fixCard(f),null);
 // Cleared while an answer is waited for, nothing is said of it either.
 later(f);await type('Sixth?');f.press(f.byText('Clear conversation'));await settle(30);assert.deepEqual(talked(f),[]);assert.equal(f.sessionOf().ui.chatNote.textContent,'');
 // Its place in the line: the one in front of it has gone out meanwhile, the one behind it waits.
 await talk(f,THREE[0]);hold=later(f);await type('Run?');await type('A?');await fix('First?','First, better?');await type('C?');
 await putRight(f,'First?');later(f);hold.answer('R.');await settle(40);assert.deepEqual(lines(),['Next question: C?']);
 esc();await settle();assert.deepEqual(lines(),['Next question: First, better?','Next question: C?']);
 f.stop();
});

test('the previous answer brought back while its question is open in the box: what is typed there stays, in the box of the question that came back',async()=>{
 const f=fixture();await f.open();await talk(f,...THREE);
 f.aiReplies.push(breaksOff('Two, '));typed(f,await putRight(f,'Second?'),'Second, better?');f.press(f.byText('Send',fixCard(f)));await settle(60);
 typed(f,await putRight(f,'Second, better?'),'Second, at last?');
 f.press(f.byText(RESTORE,talkList(f)));await settle(12);
 assert.deepEqual(stands(f),['First?','One.','[Second, at last?]','Two.','Third?','Three.']);
 f.aiReplies.push('Two, at last.');f.press(f.byText('Send',fixCard(f)));await settle(40);
 assert.deepEqual(stands(f),['First?','One.','Second, at last?','Two, at last.','Third?','Three.']);
 // What is in the box was waiting on its line: left as it is, it waits again, for the question that came back.
 const {lines,type,fix}=line_(f);f.aiReplies.push(breaksOff('Three, '));await fix('Third?','Third, better?');await settle(40);
 const hold=later(f);await type('Fourth?');await fix('Third, better?','Third, at last?');await putRight(f,'Third, better?');assert.deepEqual(lines(),[]);
 f.press(f.byText(RESTORE,talkList(f)));await settle(12);assert.deepEqual(stands(f).slice(4),['[Third, at last?]','Three.','Fourth?','…']);
 keyIn(f,fixCard(f).querySelector('.sc-ra-edit-box'),{key:'Escape'});await settle(12);
 assert.deepEqual(stands(f).slice(4),['Third?','Three.','Fourth?','…']);assert.deepEqual(lines(),['Next question: Third, at last?']);
 f.aiReplies.push('Three, at last.');hold.answer('Four.');await settle(60);
 assert.deepEqual(stands(f).slice(4),['Third, at last?','Three, at last.','Fourth?','Four.']);assert.deepEqual(lines(),[]);
 f.stop();
});

test('the reader closed with questions waiting: they stand in the conversation on the next opening, each saying that no answer came, and can be asked from there',async()=>{
 const f=fixture();await f.open();await talk(f,...THREE.slice(0,1));const {type,fix}=line_(f);
 later(f);await type('Second?');await type('Third?');await fix('First?','First, better?');
 f.stop();await settle(12);
 const g=fixture({io:f.fileIO});await g.open();await settle(10);
 assert.deepEqual(stands(g),['First?','One.','Second?','','Third?','','First, better?','']);
 assert.deepEqual([...talkList(g).querySelectorAll('.sc-ra-error')].map(n=>n.textContent),Array(3).fill('No answer came. Ask again.'));
 g.aiReplies.push('Three.');await putRight(g,'Third?');g.press(g.byText('Send',fixCard(g)));await settle(40);
 assert.deepEqual(stands(g),['First?','One.','Second?','','Third?','Three.','First, better?','']);
 assert.deepEqual(words_(aiBodies(g)[0]),['u: First?','a: One.','u: Third?'],'what was not answered is not sent along');
 g.stop();
});

test('the reader closed on questions put right: the one being asked anew, the one that waits and the one taken up in its box each stand at the end, and what they were to replace stays; one held back after a failure is kept too',async()=>{
 const f=fixture();await f.open();await talk(f,...THREE.slice(0,2));const {lines,type,fix}=line_(f);
 later(f);await fix('First?','First, better?');await type('Third?');await fix('Second?','Second, better?');await type('Fourth?');
 await putRight(f,'Second?');assert.deepEqual(lines(),['Next question: Third?','Next question: Fourth?']);
 f.stop();await settle(12);
 const g=fixture({io:f.fileIO});await g.open();await settle(10);
 const left=['First?','One.','Second?','Two.','First, better?','','Third?','','Second, better?','','Fourth?',''];
 assert.deepEqual(stands(g),left);
 const hold=later(g);await line_(g).type('Fifth?');await line_(g).type('Sixth?');hold.fail();await settle(40);assert.deepEqual(line_(g).lines(),['Not sent: Sixth?']);
 g.stop();await settle(12);
 const h=fixture({io:f.fileIO});await h.open();await settle(10);assert.deepEqual(stands(h),[...left,'Sixth?','']);
 // Each is asked from where it stands.
 h.aiReplies.push('Two, better.');await putRight(h,'Second, better?');h.press(h.byText('Send',fixCard(h)));await settle(40);
 assert.deepEqual(stands(h).slice(8,10),['Second, better?','Two, better.']);assert.deepEqual(words_(aiBodies(h)[0]),['u: First?','a: One.','u: Second?','a: Two.','u: Second, better?']);
 h.stop();
});

test('what was said before goes along as far as it was answered: an answer that broke off as far as it came, also in the card beside a selection',async()=>{
 const f=fixture();await f.open();await talk(f,THREE[0]);const {type}=line_(f);
 f.aiReplies.push(breaksOff('Two, '));await type('Second?');await settle(40);await talk(f,THREE[2]);
 assert.deepEqual(words_(aiBodies(f).at(-1)).map(s=>s.trim()),['u: First?','a: One.','u: Second?','a: Two,','u: Third?']);
 f.aiReplies.push('It is the headline result.');doKind(f,popupFor(f),'explain');await settle(40);
 const ask=async(words,reply)=>{f.aiReplies.push(reply);typeInCard(f,words);f.press(cardOf(f).querySelector('.sc-ra-send'));await settle(50);};
 await ask('Why 95 C?',breaksOff('PCR '));await ask('And 60 C?','Annealing.');
 assert.deepEqual(words_(aiBodies(f).at(-1)).slice(1).map(s=>s.trim()),['a: It is the headline result.','u: Why 95 C?','a: PCR','u: And 60 C?']);
 f.stop();
});

test('a question pressed again while it waits is asked once, while an answer is written and after a failure; the same words about another page are another question',async()=>{
 const f=fixture();await f.open();const {lines,type}=line_(f),methods=PC.quickPrompt('methods',I18N.t).question,asked=()=>aiBodies(f).map(b=>String(b.messages.at(-1).content));
 const chip=()=>[...askBar(f).querySelectorAll('.sc-ra-chip')].find(b=>/Methods/.test(b.textContent)),to=n=>{f.reader._internalReader._state.primaryViewStats.pageIndex=n-1;};
 let hold=later(f);await type('One?');for(let i=0;i<3;i++){f.press(chip());await settle(5);}
 assert.equal(lines().length,1);f.aiReplies.push('Methods.');hold.answer('A.');await settle(60);assert.deepEqual(asked(),['One?',methods]);
 // Nobody answers, and it is pressed again and again over a question that is being typed.
 typeText(f,'My own question?');for(let i=0;i<3;i++){f.aiReplies.push(()=>({status:500,response:{}}));f.press(chip());await settle(30);}
 assert.equal(lines().length,1);assert.equal(inputOf(f).textContent,'My own question?');
 f.aiReplies.push('Mine.','Methods again.');f.press(f.byText('Send',askBar(f)));await settle(80);
 assert.deepEqual(asked().slice(-2),['My own question?',methods]);assert.deepEqual(lines(),[]);
 to(2);hold=later(f);await type('Two?');await type('What is here?');await type('What is here?');to(4);await type('What is here?');
 assert.deepEqual(lines(),Array(2).fill('Next question: What is here?'));
 f.stop();
});

test('a question whose answer was stopped goes only when the reader sends it: the next answer sends what waits, and not that one; pressed again, it is asked, on one line all the while',async()=>{
 const f=fixture();await f.open();const {lines,type,fix}=line_(f),methods=PC.quickPrompt('methods',I18N.t).question,asked=()=>aiBodies(f).map(b=>String(b.messages.at(-1).content));
 const chip=()=>[...askBar(f).querySelectorAll('.sc-ra-chip')].find(b=>/Methods/.test(b.textContent)),stop=async()=>{f.press(chatStop(f));await settle(30);};
 const stops=()=>f.aiReplies.push(options=>new Promise(r=>{options.cancellerReceiver(()=>r({status:0,response:null}));}));
 // A quick one, pressed once more while it is answered.
 stops();f.press(chip());await settle(12);f.press(chip());await settle(5);await type('Waiting?');await stop();
 assert.deepEqual(lines(),['Not sent: '+methods,'Not sent: Waiting?']);
 const hold=later(f);await type('One?');assert.deepEqual(lines(),['Not sent: '+methods,'Next question: Waiting?']);
 f.aiReplies.push('W.');hold.answer('O.');await settle(60);
 assert.deepEqual(asked(),[methods,'One?','Waiting?']);assert.deepEqual(lines(),['Not sent: '+methods]);
 const next=later(f);await type('Two?');f.press(chip());await settle(5);assert.deepEqual(lines(),['Next question: '+methods]);
 f.aiReplies.push('M.');next.answer('T.');await settle(60);assert.deepEqual(asked().slice(-2),['Two?',methods]);assert.deepEqual(lines(),[]);
 // One typed, stopped with the next one half typed.
 stops();await type('Three?');typeText(f,'Half a thought');await stop();assert.deepEqual(lines(),['Not sent: Three?']);
 f.aiReplies.push('H.');f.press(f.byText('Send',askBar(f)));await settle(60);assert.equal(asked().at(-1),'Half a thought');assert.deepEqual(lines(),['Not sent: Three?']);
 f.aiReplies.push('Three.');f.press(f.byText('Send now',askBar(f)));await settle(60);assert.equal(asked().at(-1),'Three?');assert.deepEqual(lines(),[]);
 // One put right, stopped with the box of another open and the next one half typed.
 stops();await fix('One?','One, better?');typeText(f,'Another thought');await putRight(f,'Two?');await stop();assert.deepEqual(lines(),['Not sent: One, better?']);
 f.aiReplies.push('A.');f.press(f.byText('Send',askBar(f)));await settle(60);assert.equal(asked().at(-1),'Another thought');assert.deepEqual(lines(),['Not sent: One, better?']);
 assert.deepEqual(stands(f).slice(0,2),['One?','O.']);f.aiReplies.push('O, better.');f.press(f.byText('Send now',askBar(f)));await settle(60);assert.deepEqual(stands(f).slice(0,2),['One, better?','O, better.']);
 f.stop();
});

test('a passage asked about and not answered comes back with its passage; a quick question waits on its line with what it sends along',async()=>{
 const f=fixture();await f.open();const {lines,type}=line_(f),refused=()=>({status:500,response:{}}),passageOf=b=>(/SELECTED PASSAGE[^\n]*\n"([^"]*)"/.exec(b.messages[0].content)||[])[1]||null;
 const askPassage=()=>{const all=popupFor(f).flatMap(n=>[n,...n.querySelectorAll('*')]);f.press(all.find(n=>n.getAttribute&&n.getAttribute('data-tool')==='chat'));};
 f.aiReplies.push(refused);askPassage();await settle(40);
 const words=PC.quickPrompt('passage',I18N.t).question;assert.equal(inputOf(f).textContent,words);assert.equal(f.sessionOf().quote.text,M7.text);
 f.aiReplies.push('It is the headline result.');f.press(f.byText('Send',askBar(f)));await settle(40);
 assert.deepEqual(aiBodies(f).map(passageOf),[M7.text,M7.text]);assert.equal(f.sessionOf().quote,null);
 // The one about the figure on this page: its words alone would be another question.
 f.reader._internalReader._state.primaryViewStats.pageIndex=1;const page=b=>(/The reader is looking at page (\d+)/.exec(b.messages[0].content)||[])[1];
 f.aiReplies.push(refused);f.press([...askBar(f).querySelectorAll('.sc-ra-chip')].find(b=>/current figure/.test(b.textContent)));await settle(40);
 assert.equal(inputOf(f).textContent,'');assert.deepEqual(lines(),['Not sent: '+PC.quickPrompt('figure',I18N.t).question]);
 f.reader._internalReader._state.primaryViewStats.pageIndex=3;f.aiReplies.push('A bar chart (p. 2).');f.press(f.byText('Send now',askBar(f)));await settle(40);
 assert.deepEqual(aiBodies(f).slice(-2).map(page),['2','2']);assert.deepEqual(lines(),[]);
 f.stop();
});

test('pages taken out of the file while a question waits: it is asked from the page the reader is on then, not from one that is another page now',async()=>{
 const f=fixture();await f.open();const {type}=line_(f),st=f.core._state.primaryViewStats,page=()=>(/The reader is looking at page (\d+)/.exec(aiBodies(f).at(-1).messages[0].content)||[])[1];
 st.pageIndex=7;const hold=later(f);await type('First?');f.press([...askBar(f).querySelectorAll('.sc-ra-chip')].find(b=>/current figure/.test(b.textContent)));await settle(5);await type('What is here?');
 reloadFile(f);st.pageIndex=6;await f.sync();await settle(30);
 const second=later(f);hold.answer('One.');await settle(40);assert.equal(page(),'7');f.aiReplies.push('A plot.');second.answer('A chart.');await settle(40);assert.equal(page(),'7');
 f.stop();
});

test('pages taken out of the file while an exchange is out of the conversation: brought back, its question is asked from the page the reader is on then',async()=>{
 const f=fixture();await f.open();const st=f.core._state.primaryViewStats,page=()=>(/The reader is looking at page (\d+)/.exec(aiBodies(f).at(-1).messages[0].content)||[])[1];
 st.pageIndex=7;await talk(f,...THREE.slice(0,2));assert.equal(page(),'8');
 // Deleted for a moment, and put back.
 f.press(underQuestion(f,'First?').children[1]);await settle();reloadFile(f);st.pageIndex=6;await f.sync();await settle(30);
 f.press(f.byText('Undo',undoLine(f)));await settle();assert.deepEqual(talked(f),['First?','One.','Second?','Two.']);
 f.aiReplies.push('One, better.');typed(f,await putRight(f,'First?'),'First, better?');f.press(f.byText('Send',fixCard(f)));await settle(40);assert.equal(page(),'7');
 // One with no answer (cut short by the trash, and put back), asked anew, and nothing comes now either: it gives its place back.
 later(f);typeText(f,'Alone?');f.press(f.byText('Send',askBar(f)));await settle(20);await dropIt(f,'Alone?');await settle(20);f.press(f.byText('Undo',undoLine(f)));await settle();assert.equal(page(),'7');
 const hold=later(f);typed(f,await putRight(f,'Alone?'),'Alone, better?');f.press(f.byText('Send',fixCard(f)));await settle(20);
 reloadFile(f);st.pageIndex=4;await f.sync();await settle(30);hold.fail();await settle(40);
 assert.ok(talked(f).includes('Alone?'));f.aiReplies.push('Now.');f.press(f.byText('Send',fixCard(f)));await settle(40);assert.equal(page(),'5');assert.ok(talked(f).includes('Now.'));
 f.stop();
});

test('Select and delete with a waiting question taken up in its box asks nothing: it is back on its line, held back',async()=>{
 const f=fixture();await f.open();await talk(f,...THREE.slice(0,2));const {lines,fix,type}=line_(f);
 const hold=later(f);await type('Third?');await fix('First?','First, better?');await putRight(f,'First?');hold.answer('Three.');await settle(40);
 const asked=aiBodies(f).length;f.press(f.byText('Select and delete',paneOf(f,'ask')));await settle(30);
 assert.equal(aiBodies(f).length,asked);assert.equal(talkList(f).querySelectorAll('.sc-ra-selgroup').length,3);
 f.press(f.byText('Cancel',askBar(f).querySelector('.sc-ra-selbar')));await settle(20);assert.equal(aiBodies(f).length,asked);assert.deepEqual(lines(),['Not sent: First, better?']);
 f.stop();
});

test('the same paper in a second tab: closed without a change it writes nothing over what was done in the first; so does a tab closed before the saved work was read',async()=>{
 const f=fixture();await f.open();const other=secondReader(f);other.itemID=11;f.service.sync(f.win,[f.reader,other],'t1');await settle(40);
 await talk(f,...THREE);await wait(900);
 const file=()=>JSON.parse(f.fileIO.files.get(f.folder+'1-ATT.state.json')).chat.map(m=>m.content);assert.deepEqual(file(),SAID);
 f.service.sync(f.win,[f.reader],'t1');await settle(20);assert.deepEqual(file(),SAID);f.stop();await settle(12);assert.deepEqual(file(),SAID);
 for(const after of [1,12,40]){
  const io=memoryIO();for(const [k,v] of f.fileIO.files)io.files.set(k,v);
  for(const k of ['exists','stat','readUTF8']){const real=io[k];io[k]=async(...a)=>{await wait(8);return real.apply(io,a);};}
  const g=fixture({io});g.service.sync(g.win,[g.reader],'t1');await wait(after);g.service.sync(g.win,[],null);await wait(60);
  assert.deepEqual(JSON.parse(io.files.get(f.folder+'1-ATT.state.json')).chat.map(m=>m.content),SAID,'closed after '+after+' ms');g.stop();
 }
});

test('a Korean composition that commits after its question was refused leaves the question as it was given back',async()=>{
 const f=fixture();await f.open();const input=inputOf(f),said='이 논문의 핵심은 무엇인가';
 const fire=(node,type,props)=>{const e=new f.win.Event(type,{bubbles:true,cancelable:true});Object.assign(e,props||{});node.dispatchEvent(e);return e;};
 fire(input,'compositionstart');input.textContent=said;f.aiReplies.push(()=>({status:500,response:{}}));fire(input,'keydown',{key:'Enter'});await settle(40);
 assert.equal(input.textContent,said);input.textContent=said+'무엇인가';fire(input,'compositionend',{data:'무엇인가'});await settle(12);assert.equal(input.textContent,said);
 f.aiReplies.push('It is the headline result.');doKind(f,popupFor(f),'explain');await settle(40);
 const box=cardOf(f).querySelector('.sc-ra-input');
 fire(box,'compositionstart');box.textContent=said;f.aiReplies.push(()=>({status:500,response:{}}));fire(box,'keydown',{key:'Enter'});await settle(40);
 assert.equal(box.textContent,said);box.textContent=said+'무엇인가';fire(box,'compositionend',{data:'무엇인가'});await settle(12);assert.equal(box.textContent,said);
 f.stop();
});

/* The paper of `f` open once more, in another window. `g` is that reader, as the helpers above take it, and `both` looks at the
   two windows, which reader-tools does every second. */
async function openTwice(f){
 const reader=secondReader(f);reader.itemID=11;reader._window={};
 const both=async()=>{f.service.sync(f.win,[f.reader],'t1');f.service.sync(reader._window,[reader],'t2');await settle(40);};
 await both();
 const session=f.service.sessions().find(s=>s.reader===reader),doc=session.doc,win=doc.defaultView;
 const g={...f,doc,win,reader,panel:()=>session.ui.root,sessionOf:()=>session,press:node=>{node.dispatchEvent(new win.Event('click',{bubbles:true}));}};
 return {g,both,leave:async(...which)=>{if(which.includes(f))f.service.sync(f.win,[],null);if(which.includes(g))f.service.sync(reader._window,[],null);await settle(20);}};
}
const inTheFile=f=>JSON.parse(f.fileIO.files.get(f.folder+'1-ATT.state.json')).chat.map(m=>m.content);
const ofThem=(...which)=>which.map(x=>stands(x).map(s=>s.trim()));

test('a paper open in two windows has one saved work: a question in either goes on from all that was said, stands in both within a second and is in the file, whichever is closed first',async()=>{
 for(const first of ['f','g']){
  const f=fixture();await f.open();const {g,both,leave}=await openTwice(f),of={f,g},last=of[first==='f'?'g':'f'];
  await talk(f,THREE[0]);await both();assert.deepEqual(ofThem(g),[['First?','One.']]);
  await talk(g,THREE[1]);assert.deepEqual(words_(aiBodies(f).at(-1)),['u: First?','a: One.','u: Second?']);
  await both();assert.deepEqual(ofThem(f,g),[SAID.slice(0,4),SAID.slice(0,4)]);
  await wait(900);assert.deepEqual(inTheFile(f),SAID.slice(0,4));
  // The mode is the paper's too.
  g.press(paperOnly(g));await both();assert.equal(isPaper(f),false);f.press(paperOnly(f));await both();assert.equal(isPaper(g),true);
  await leave(of[first]);assert.deepEqual(inTheFile(f),SAID.slice(0,4));
  await talk(last,THREE[2]);await wait(900);assert.deepEqual(inTheFile(f),SAID);
  f.stop();await settle(12);assert.deepEqual(inTheFile(f),SAID,first+' closed first');
 }
});

test('what could not be saved from one window is saved by the other when that is closed',async()=>{
 const f=fixture();await f.open();const {leave}=await openTwice(f);await talk(f,...THREE);await wait(900);
 const write=f.fileIO.writeUTF8;f.fileIO.writeUTF8=async()=>{throw Error('disk is full');};
 await talk(f,['Fourth?','Four.']);await wait(900);await leave(f);assert.deepEqual(inTheFile(f),SAID);
 f.fileIO.writeUTF8=write;f.stop();await settle(12);assert.deepEqual(inTheFile(f),[...SAID,'Fourth?','Four.']);
});

test('two readers of a paper that open at the same moment read its saved work once, and one closed before it was read leaves it to the other',async()=>{
 const f=fixture();await f.open();await talk(f,...THREE);f.stop();await settle(12);
 for(const closed of [false,true]){
  const io=memoryIO();for(const [k,v] of f.fileIO.files)io.files.set(k,v);let reads=0;
  const read=io.readUTF8;io.readUTF8=async p=>{if(/state\.json$/.test(p))reads++;await wait(8);return read(p);};
  const g=fixture({io}),other=secondReader(g);other.itemID=11;other._window={};
  g.service.sync(g.win,[g.reader],'t1');g.service.sync(other._window,[other],'t2');if(closed)g.service.sync(g.win,[],null);
  await wait(80);await settle(12);
  const all=g.service.sessions();assert.equal(all.length,closed?1:2);assert.equal(reads,1);
  for(const s of all){assert.ok(s.loaded&&s.data===all[0].data);assert.deepEqual(s.data.chat.map(m=>m.content),SAID);}
  g.stop();await settle(12);assert.deepEqual(inTheFile(g),SAID);
 }
});

test('an answer being written in one window outlives the end of one in the other and a question deleted there; its words go into its own bubble, and no question goes on from half of it',async()=>{
 const f=fixture();await f.open();const {g,both}=await openTwice(f);await talk(f,THREE[0]);
 const hold={};f.aiReplies.push(sse(['The first half ','and the rest.'],{hold}));typeText(f,'Long?');f.press(f.byText('Send',askBar(f)));await settle(30);await both();
 assert.deepEqual(stands(g).slice(-2)[0],'Long?','seen from the other window as it is asked');
 await talk(g,['Short?','Yes.']);assert.deepEqual(words_(aiBodies(f).at(-1)),['u: First?','a: One.','u: Short?']);
 await dropIt(g,'First?');hold.release();await settle(40);await wait(120);
 assert.deepEqual(ofThem(f),[['Long?','The first half and the rest.','Short?','Yes.']]);await both();
 assert.deepEqual(ofThem(f,g)[1],['Long?','The first half and the rest.','Short?','Yes.']);
 await wait(900);assert.deepEqual(inTheFile(f),['Long?','The first half and the rest.','Short?','Yes.']);assert.ok(!f.sessionOf().data.chat.some(m=>m.streaming));
 f.stop();
});

test('a question that one window is asking can be deleted, asked anew or cleared away in the other: its answer ends there, and nothing of it comes back',async()=>{
 const how={
  deleted:g=>dropIt(g,'Second?'),
  picked:async g=>{g.press(g.byText('Select and delete',g.panel()));await settle();g.press([...g.panel().querySelectorAll('.sc-ra-selmark')][1]);await settle();g.press(g.panel().querySelector('.sc-ra-seldrop'));await settle(12);},
  cleared:async g=>{g.press(g.byText('Clear conversation',g.panel()));await settle(12);},
  anew:async(g,f)=>{typed(g,await putRight(g,'Second?'),'Second, better?');f.aiReplies.push('Deux.');g.press(g.byText('Send',fixCard(g)));await settle(30);}
 };
 for(const [name,act] of Object.entries(how)){
  const f=fixture();await f.open();const {g,both}=await openTwice(f);await talk(f,THREE[0]);
  const hold=later(f);typeText(f,'Second?');f.press(f.byText('Send',askBar(f)));await settle(30);
  // Another one waits behind it in that window.
  if(name==='cleared'){typeText(f,'Third?');f.press(f.byText('Send',askBar(f)));await settle();}
  await both();await act(g,f);assert.equal(f.sessionOf().chatBusy,false,name);
  hold.answer('Two.');await settle(40);await both();
  const left={deleted:SAID.slice(0,2),picked:SAID.slice(0,2),cleared:[],anew:['First?','One.','Second, better?','Deux.']}[name];
  assert.deepEqual(f.sessionOf().data.chat.map(m=>m.content),left,name);
  if(left.length)assert.deepEqual(ofThem(f,g),[left,left],name);else for(const x of [f,g])assert.match(talkList(x).textContent,/No conversation yet/);
  assert.equal(inputOf(f).textContent,'',name);assert.equal(chatStop(f).hidden,true,name);
  // What waited there was not cleared away with the conversation, and is not sent by it.
  if(name==='cleared')assert.match(askBar(f).textContent,/Third\?/);
  f.stop();
 }
});

test('a window closed while it writes an answer leaves what had come to the other, said to be cut short there as on the next opening',async()=>{
 const f=fixture();await f.open();const {g,both,leave}=await openTwice(f);await talk(f,THREE[0]);
 const hold={};f.aiReplies.push(sse(['Half of ','the answer.'],{hold}));typeText(f,'Second?');f.press(f.byText('Send',askBar(f)));await settle(40);
 await leave(f);hold.release();await settle(30);await both();
 assert.deepEqual(ofThem(g),[['First?','One.','Second?','Half of']]);assert.match(talkList(g).textContent,/stopped partway/);
 assert.deepEqual(g.sessionOf().data.chat.slice(-1).map(m=>[m.incomplete,m.error,!!m.streaming]),[['closed',undefined,false]]);
 f.stop();await settle(12);assert.deepEqual(inTheFile(f),['First?','One.','Second?','Half of ']);
});

test('notes typed in two windows of a paper are one note: the words of the other are there before anything is typed, and nothing being typed is touched',async()=>{
 const f=fixture();await f.open();const {g,both}=await openTwice(f);await goTab(f,'note');await goTab(g,'note');
 const box=x=>paneOf(x,'note').querySelector('.sc-st-note'),write=(x,text)=>{box(x).textContent=text;box(x).dispatchEvent(new x.win.Event('input',{bubbles:true}));},say=(x,type)=>box(x).dispatchEvent(new x.win.Event(type));
 write(f,'From the first.');say(f,'blur');assert.equal(box(g).textContent,'');
 // Before the next look at the windows, the box that is gone to shows them.
 say(g,'focus');assert.equal(box(g).textContent,'From the first.');
 write(g,'From the first. And the second.');await wait(560);await both();assert.equal(box(f).textContent,'From the first. And the second.');
 // An answer that comes in the other window while this one is typed in: the words and the node that holds the caret stay.
 write(g,'From the first. And the second. Mo');await talk(f,THREE[0]);await both();assert.equal(box(g).textContent,'From the first. And the second. Mo');
 await wait(560);const node=box(g).firstChild;await talk(f,THREE[1]);await both();assert.ok(box(g).firstChild===node);
 assert.equal(g.sessionOf().data.note.text,'From the first. And the second. Mo');assert.equal(box(f).textContent,'From the first. And the second. Mo');
 f.stop();
});

test('a summary made in one window is in the other, and is asked for once when a paper is summarised on opening; words put right in one stand when the other made it anew meanwhile',async()=>{
 const f=fixture({settings:{aiSummaryOnOpen:true}});f.aiReplies.push('## Summary\nThe first words.');
 await f.sync();const {g,both}=await openTwice(f);await both();
 assert.equal(aiBodies(f).length,1);for(const x of [f,g])assert.match(x.panel().querySelector('.sc-ra-summary').textContent,/The first words\./);
 const card=x=>x.panel().querySelector('.sc-ra-summary');
 g.press(f.byText('Edit the summary',card(g)));await settle();const box=card(g).querySelector('.sc-ra-edit-box');typed(g,box,'My own words.');
 f.aiReplies.push('## Summary\nOther words.');f.press(f.byText('Regenerate',card(f)));await settle(40);await both();
 assert.match(card(f).textContent,/Other words\./);assert.equal(box.textContent,'My own words.');assert.ok(card(g).contains(box));
 g.press(f.byText('Save',card(g)));await settle();await both();
 for(const x of [f,g]){assert.match(card(x).textContent,/My own words\./);assert.doesNotMatch(card(x).textContent,/Other words/);}
 assert.equal(Object.keys(f.sessionOf().data.summary).length,1);f.stop();
});

test('a panel that is closed, or behind another tab, draws what was done in the other window when it is seen again',async()=>{
 const f=fixture();await f.open();const {g,both}=await openTwice(f),bar=g.doc.createElement('span');g.doc.body.appendChild(bar);f.service.mountToolbar({reader:g.reader,doc:g.doc,container:bar});
 g.press(bar.querySelector('button[data-safe="view"]'));await settle();assert.equal(g.panel().hidden,true);
 await talk(f,THREE[0]);await both();assert.doesNotMatch(talkList(g).textContent,/First\?/);
 g.press(bar.querySelector('button[data-safe="view"]'));await settle();assert.deepEqual(ofThem(g),[['First?','One.']]);
 // Behind another tab of its window: the once-a-second look draws it when the tab is in front.
 const look=async front=>{f.service.sync(g.reader._window,[g.reader],front);await settle();};
 await look('another');await talk(f,THREE[1]);await look('another');assert.deepEqual(ofThem(g),[['First?','One.']]);
 await look('t2');assert.deepEqual(ofThem(g),[SAID.slice(0,4)]);
 f.stop();
});

const THOUGHT='A question thought about for a while';
// Where words are now, in either window: in the conversation, in a question box, on a line over it, or in the box of a question being put right.
const whereIs=(text,...xs)=>[...(xs[0].sessionOf().data.chat.some(m=>m.content===text)?['said']:[]),...xs.flatMap((x,i)=>{
 const box=fixCard(x),at=[[inputOf(x).textContent===text,'box'],[(x.sessionOf().queued||[]).some(w=>w.question===text),'line'],[!!box&&box.querySelector('.sc-ra-edit-box').textContent===text,'edit']];
 return at.filter(([is])=>is).map(([,name])=>'fg'[i]+' '+name);})];
const askHere=async(x,text)=>{typeText(x,text);x.press(x.byText('Send',askBar(x)));await settle(30);};
const inPane=(x,id,re)=>[...paneOf(x,id).querySelectorAll('button')].find(b=>re.test(b.getAttribute('aria-label')||b.textContent)&&!b.hidden);

test('what is being read in one window stays as it is through what is done in the other: the newest answer stays open under the next one, and an explanation is drawn again only for another explanation, open as it stood',async()=>{
 const f=fixture();await f.open();const {g,both}=await openTwice(f),long='A long paragraph of the answer. '.repeat(60);
 const folded=(x,i)=>[...talkList(x).querySelectorAll('.sc-ra-msg-assistant')][i].getAttribute('data-folded');
 await talk(f,['Tell me all.',long]);await both();assert.equal(folded(g,0),'false');
 const hold=later(f);await askHere(f,'And more?');await both();assert.equal(folded(g,0),'false','as it is asked');
 hold.answer(long);await settle(30);await both();assert.deepEqual([folded(g,0),folded(g,1),folded(f,0)],['false','false','true'],'as it comes; where it was asked, the older one folds');
 // Folded by the reader, it stays folded.
 g.press([...talkList(g).querySelectorAll('.sc-ra-fold')][1]);await settle();await talk(f,['Third?','Three.']);await both();assert.deepEqual([folded(g,0),folded(g,1)],['false','true']);
 const list=()=>[...paneOf(g,'explain').querySelectorAll('.sc-st-ex')],open=()=>list().map(n=>n.querySelector('.sc-st-fold').getAttribute('data-folded')==='false');
 const explain=async text=>{f.aiReplies.push('A long one. '.repeat(120));doKind(f,popupFor(f,{...M7,text}),'explain');await settle(40);await both();};
 await explain('First words');await goTab(g,'explain');g.press(list()[0].querySelector('.sc-ra-fold'));await settle();assert.deepEqual(open(),[true]);
 const card=list()[0];await talk(f,['Fourth?','Four.']);await both();assert.ok(list()[0]===card,'words selected in it stay selected');
 await explain('Second words');assert.deepEqual(open(),[false,true]);assert.equal(list()[1].querySelector('.sc-ra-fold').getAttribute('aria-expanded'),'true');
 f.stop();
});

test('words being dragged over in one window are not drawn again under the pointer for what is done in the other: that waits until the button is let go',async()=>{
 const f=fixture();await f.open();const {g,both}=await openTwice(f);await talk(f,THREE[0]);await both();
 const said=()=>talkList(g).querySelector('.sc-ra-msg-assistant .sc-ra-md'),node=said(),fire=type=>node.dispatchEvent(Object.assign(new g.win.Event(type,{bubbles:true,cancelable:true}),{button:0,clientX:900,clientY:300}));
 fire('pointerdown');await talk(f,THREE[1]);await both();assert.ok(said()===node);assert.deepEqual(ofThem(g),[SAID.slice(0,2)]);
 fire('mouseup');await both();assert.deepEqual(ofThem(g),[SAID.slice(0,4)]);
 f.stop();
});

test('what is typed in the box of a question that goes in the other window stays with the reader: in the question box with the words it is about, or on a line over it, and a question taken up from the line goes back there',async()=>{
 const gone={
  deleted:f=>dropIt(f,'Second?'),
  cleared:async f=>{f.press(f.byText('Clear conversation',f.panel()));await settle(12);},
  anew:async f=>{f.aiReplies.push('Deux.');typed(f,await putRight(f,'Second?'),'Second, better?');f.press(f.byText('Send',fixCard(f)));await settle(30);}
 };
 for(const [name,act] of Object.entries(gone))for(const other of ['','Something else typed']){
  const f=fixture();await f.open();const {g,both}=await openTwice(f);await talk(f,...THREE);await both();
  typeText(g,other);typed(g,await putRight(g,'Second?'),THOUGHT);await act(f);await both();
  assert.equal(fixCard(g),null,name);assert.deepEqual(whereIs(THOUGHT,f,g),[other?'g line':'g box'],name);
  if(other){assert.match(askBar(g).textContent,/Not sent: A question thought about for a while/);assert.equal(inputOf(g).textContent,other);}
  f.stop();
 }
 // As it was opened, there is nothing of the reader's in it.
 const f=fixture();await f.open();const {g,both}=await openTwice(f);await talk(f,...THREE);await both();
 await putRight(g,'Second?');await dropIt(f,'Second?');await both();assert.deepEqual(whereIs('Second?',f,g),[]);
 // The answer from before brought back there.
 const hold={};f.aiReplies.push(sse(['Half of ','it.'],{hold}));typed(f,await putRight(f,'Third?'),'Third, better?');f.press(f.byText('Send',fixCard(f)));await settle(30);f.press(chatStop(f));await settle(30);await both();
 typed(g,await putRight(g,'Third, better?'),THOUGHT);f.press(f.byText(RESTORE,talkList(f)));await settle(20);await both();
 assert.deepEqual(talked(f),['First?','One.','Third?','Three.']);assert.deepEqual(whereIs(THOUGHT,f,g),['g box']);typeText(g,'');
 // A question of the other conversation waits on a line, and goes as what it was.
 f.press(paperOnly(f));await settle();await talk(f,['In general?','Generally.']);f.press(paperOnly(f));await settle();await both();
 typed(g,await putRight(g,'In general?'),THOUGHT);await dropIt(f,'In general?');await both();assert.deepEqual(whereIs(THOUGHT,f,g),['g line']);
 f.aiReplies.push('Thought through.');g.press(g.byText('Send now',askBar(g)));await settle(30);await both();
 assert.deepEqual(f.sessionOf().data.chat.slice(-2).map(m=>m.mode+' '+m.content),['general '+THOUGHT,'general Thought through.']);
 f.stop();
 // About words of the paper: they stand over the question box again.
 const p=fixture();await p.open();const two=await openTwice(p),h=two.g,said=PC.quickPrompt('passage',I18N.t).question;
 p.aiReplies.push('It is the headline result.');doKind(p,popupFor(p),'ask');await settle();
 const box=cardOf(p).querySelector('.sc-ra-input');box.textContent=said;box.dispatchEvent(new p.win.Event('input',{bubbles:true}));p.press(cardOf(p).querySelector('.sc-ra-send'));await settle(40);
 p.press([...cardOf(p).querySelectorAll('button')].find(b=>/conversation/i.test(b.title)));await settle(20);await two.both();
 const asked=[...talkList(h).querySelectorAll('.sc-ra-msg-user .sc-ra-md')].at(-1).textContent;assert.match(asked,/80 percent activity”/);
 typed(h,await putRight(h,asked),THOUGHT);await dropIt(p,asked);await two.both();
 assert.deepEqual(whereIs(THOUGHT,p,h),['g box']);assert.match(askBar(h).querySelector('.sc-ra-quote').textContent,/80 percent activity/);assert.equal(askBar(h).querySelector('.sc-ra-quote').hidden,false);
 p.stop();
});

test('a waiting question taken up with its pencil goes back to its line when the one it was to replace is deleted in the other window, and is sent when the reader says so',async()=>{
 for(const changed of [false,true]){
  const f=fixture();await f.open();const {g,both}=await openTwice(f);await talk(f,...THREE);await both();
  const own=later(f);await askHere(g,'Own?');typed(g,await putRight(g,'Second?'),THOUGHT);g.press(g.byText('Send',fixCard(g)));await settle(20);assert.deepEqual(whereIs(THOUGHT,f,g),['g line']);
  const words=changed?THOUGHT+', and more':THOUGHT,box=await putRight(g,'Second?');assert.equal(box.textContent,THOUGHT);if(changed)typed(g,box,words);
  await both();await dropIt(f,'Second?');await both();own.answer('Owned.');await settle(30);await both();
  assert.deepEqual(whereIs(words,f,g),['g line']);assert.match(askBar(g).textContent,/Not sent: A question thought about/);
  f.aiReplies.push('Thought through.');g.press(g.byText('Send now',askBar(g)));await settle(30);assert.deepEqual(talked(f).slice(-2),[words,'Thought through.']);
  f.stop();
 }
});

test('a question whose request fails while it is put right in the other window stays, with what went wrong under it, and so do the words typed there',async()=>{
 const f=fixture();await f.open();const {g,both}=await openTwice(f);await talk(f,THREE[0]);
 const hold=later(f);await askHere(f,'Second?');await both();typed(g,await putRight(g,'Second?'),THOUGHT);
 hold.fail();await settle(30);await both();
 assert.deepEqual(whereIs(THOUGHT,f,g),['g edit']);assert.equal(inputOf(f).textContent,'');assert.deepEqual(talked(f),['First?','One.','Second?','']);
 f.aiReplies.push('Two.');g.press(g.byText('Send',fixCard(g)));await settle(30);assert.deepEqual(talked(f),['First?','One.',THOUGHT,'Two.']);
 f.stop();
});

test('a question that one window is asking, put right in the other while that one answers, keeps its place until the corrected one goes, and its old words come back nowhere',async()=>{
 for(const sent of [true,false]){
  const f=fixture();await f.open();const {g,both}=await openTwice(f);await talk(f,THREE[0]);await both();
  later(f);await askHere(f,'Second?');const own=later(f);await askHere(g,'Own?');await both();
  typed(g,await putRight(g,'Second?'),'Second, better?');g.press(g.byText('Send',fixCard(g)));await settle(30);await both();
  assert.equal(inputOf(f).textContent,'');assert.deepEqual(whereIs('Second?',f,g),['said']);assert.equal(f.sessionOf().chatBusy,false);
  if(!sent){g.press(askBar(g).querySelector('.sc-ra-queued .sc-ra-icon'));await settle();}else f.aiReplies.push('Deux.');
  own.answer('Owned.');await settle(40);await both();
  assert.deepEqual(talked(f),sent?['First?','One.','Second, better?','Deux.','Own?','Owned.']:['First?','One.','Second?','','Own?','Owned.']);
  f.stop();
 }
});

test('an answer that comes in a tab that is not in front goes into its own bubble, also after something was done in the other window',async()=>{
 const f=fixture();await f.open();const {g,both}=await openTwice(f);await talk(f,...THREE);await both();
 const look=async()=>{f.service.sync(g.reader._window,[g.reader],'another');await settle(4);};
 let feed=null,end=null;
 f.aiReplies.push(options=>{
  const heard=[],xhr={readyState:3,responseText:'',getResponseHeader:()=>'text/event-stream',addEventListener:(name,fn)=>{if(name==='progress')heard.push(fn);}};options.requestObserver(xhr);
  feed=text=>{xhr.responseText+='data: '+JSON.stringify({choices:[{delta:{content:text}}]})+'\n\n';for(const fn of heard)fn();};feed('Start ');
  return new Promise(done=>{end=()=>{xhr.responseText+='data: [DONE]\n\n';done({status:200,responseText:xhr.responseText,getResponseHeader:()=>'text/event-stream'});};});
 });
 await askHere(g,'Long?');await look();const list=talkList(g),real=list.replaceChildren.bind(list);let whole=0;list.replaceChildren=(...a)=>{whole++;return real(...a);};
 const pieces=async n=>{whole=0;for(let i=0;i<n;i++){feed('word ');await wait(100);await look();}return whole;};
 assert.equal(await pieces(3),0);f.press(paperOnly(f));await settle(10);assert.equal(await pieces(4),1,'drawn whole once, for what was changed there');
 end();await settle(30);await both();assert.deepEqual(ofThem(g)[0].slice(-2),['Long?','Start '+'word '.repeat(7).trim()]);f.stop();
});

test('a note just written in one window is not taken back by what is pressed or dropped in the other before its next look',async()=>{
 const box=x=>paneOf(x,'note').querySelector('.sc-st-note'),write=(x,text)=>{box(x).textContent=text;for(const type of ['input','blur'])box(x).dispatchEvent(new x.win.Event(type,{bubbles:true}));};
 const presses={saved:g=>g.press(inPane(g,'note',/Zotero note/)),'highlights added':g=>g.press(inPane(g,'note',/highlights/i)),
  dropped:g=>box(g).dispatchEvent(Object.assign(new g.win.Event('drop',{bubbles:true,cancelable:true}),{dataTransfer:{getData:()=>' And a dropped word.'}}))};
 for(const [name,press] of Object.entries(presses)){
  const f=fixture();withAnnotations(f,[mark('H1','highlight','A marked sentence.','','#ffd400',1,100,'2026-01-01 00:00:00')]);
  await f.open();const {g,both}=await openTwice(f);await goTab(f,'note');await goTab(g,'note');
  write(g,'Old words.');await both();write(f,'Old words. And a page of new ones.');press(g);await wait(560);await settle(20);await both();
  for(const text of [f.sessionOf().data.note.text,box(f).textContent,box(g).textContent])assert.match(text,/^Old words\. And a page of new ones\./,name);
  if(name==='saved')assert.match(f.notes.at(-1).html,/And a page of new ones/);else assert.match(box(f).textContent,name==='dropped'?/And a dropped word\.$/:/A marked sentence\./);
  f.stop();
 }
});

test('one kept explanation gone on with in two windows is kept as two, each with what was asked there',async()=>{
 const f=fixture();await f.open();const {g,both}=await openTwice(f);
 f.aiReplies.push('It is the headline result.');doKind(f,popupFor(f),'explain');await settle(40);await both();await goTab(g,'explain');g.press(inPane(g,'explain',/^Ask a follow-up$/));await settle(20);
 const go=async(x,q,a)=>{const box=cardOf(x).querySelector('.sc-ra-input');box.textContent=q;box.dispatchEvent(new x.win.Event('input',{bubbles:true}));f.aiReplies.push(a);x.press(cardOf(x).querySelector('.sc-ra-send'));await settle(60);await wait(3);};
 await go(f,'More of it?','More there.');await both();await go(g,'Why so?','For this reason.');await go(g,'And then?','That is all.');await both();
 assert.deepEqual(f.sessionOf().data.ex.map(r=>r.thread.filter(m=>m.role==='assistant').map(m=>m.content)),[['It is the headline result.','For this reason.','That is all.'],['It is the headline result.','More there.']]);
 assert.equal(new Set(f.sessionOf().data.ex.map(r=>r.id)).size,2);f.stop();
});

test('words put right by hand in one window while the other makes them anew stand when the new ones come: the summary, also one of an earlier version, and the three lines',async()=>{
 const summary=x=>x.panel().querySelector('.sc-ra-summary'),lines=x=>x.panel().querySelector('[data-brief="tldr"]');
 const by=(root,re)=>[...root.querySelectorAll('button')].find(b=>re.test(b.getAttribute('aria-label')||b.textContent)&&!b.hidden);
 for(const [card,first,next,own] of [[summary,'## Summary\nThe first words.','## Summary\nOther words.','My own words.'],[lines,'1. One.\n2. Two.\n3. Three.','1. Eins.\n2. Zwei.\n3. Drei.','1. My own words.\n2. Two.\n3. Three.']]){
  const f=fixture();await f.open();const {g,both}=await openTwice(f);
  f.aiReplies.push(first);f.press(by(card(f),/^Make/));await settle(60);await both();
  const hold=later(f);g.press(by(card(g),/^(Regenerate|Redo|Make .* again)/));await settle(40);await both();
  f.press(by(card(f),/^Edit/));await settle();typed(f,card(f).querySelector('.sc-ra-edit-box'),own);f.press(f.byText('Save',card(f)));await settle();
  hold.answer(next);await settle(60);await both();for(const x of [f,g]){assert.match(card(x).textContent,/My own words\./);assert.doesNotMatch(card(x).textContent,/Other|Zwei/);}
  // Asked for after that, they are made anew.
  f.aiReplies.push(next);for(let i=0;i<2;i++){g.press(by(card(g),/^(Regenerate|Redo|Make .* again)/));await settle(40);}await both();assert.match(card(f).textContent,/Other|Zwei/);
  f.stop();
 }
 const f=fixture();await f.open();const {g,both}=await openTwice(f);f.aiReplies.push('## Summary\nThe first words.');f.press(by(summary(f),/^Make/));await settle(40);
 // As an earlier version kept it: under the model and the language alone.
 const all=f.sessionOf().data.summary,[key]=Object.keys(all),entry=all[key];delete all[key];delete entry.rev;all[key.split('|').slice(0,2).join('|')]=entry;await both();
 f.press(by(summary(f),/^Edit/));await settle();typed(f,summary(f).querySelector('.sc-ra-edit-box'),'My own words.');
 f.aiReplies.push('## Summary\nOther words.');g.press(by(summary(g),/^Regenerate/));await settle(40);await both();assert.match(summary(g).textContent,/Other words/);
 f.press(f.byText('Save',summary(f)));await settle();await both();for(const x of [f,g])assert.match(summary(x).textContent,/My own words\./);
 f.stop();
});

test('자동 하이라이트 지우기 in one window while the other draws: every highlight left can still be taken back',async()=>{
 const f=fixture({structured:longPaper()}),{store}=withAnnotations(f);await f.open();const {g,both}=await openTwice(f);await goTab(f,'marks');await goTab(g,'marks');
 const draw=async reply=>{f.aiReplies.push(reply);f.press(inPane(f,'marks',/^Highlight key sentences/));await settle(80);await both();};
 await draw('1 method');
 const save=f.Z.Annotations.saveFromJSON;let n=0,go=null;f.Z.Annotations.saveFromJSON=async(...a)=>{if(++n===2)await new Promise(done=>{go=done;});return save(...a);};
 await draw('2 method\n4 method\n5 result');assert.equal(store.length,2,'the third is being written');
 for(let i=0;i<2;i++){g.press(inPane(g,'marks',/clear/i));await settle(20);}
 go();await settle(80);await both();
 const left=()=>store.filter(a=>!a.deleted).map(a=>a.key);assert.equal(left().length,2);assert.deepEqual(Object.keys(f.sessionOf().data.hl.keys),left());
 for(let i=0;i<2;i++){g.press(inPane(g,'marks',/clear/i));await settle(40);}assert.deepEqual(left(),[]);f.stop();
});

test('a quiz made in one window starts in the other with its hints closed',async()=>{
 const f=fixture({structured:longPaper()});await f.open();const {g,both}=await openTwice(f);await goTab(f,'quiz');await goTab(g,'quiz');
 const quiz=n=>JSON.stringify({questions:[1,2].map(i=>({q:'What '+n+'-'+i+'?',choices:['a','b','c','d'],answer:0,why:'Because.',hint:'Hint '+n+'-'+i}))}),make=async n=>{f.aiReplies.push(quiz(n));f.press(inPane(f,'quiz',/quiz/i));await settle(60);await both();};
 await make(1);g.press(inPane(g,'quiz',/hint/i));await settle();assert.match(paneOf(g,'quiz').textContent,/Hint 1-1/);
 await make(2);assert.match(paneOf(g,'quiz').textContent,/What 2-1/);assert.doesNotMatch(paneOf(g,'quiz').textContent,/Hint 2-1/);f.stop();
});

test('pages taken out in one window: what is made there on the new file stays when the other window, which showed the old one, has its file read again; what that one has open is of the old file',async()=>{
 const f=fixture();await f.open();const {g,both}=await openTwice(f);await talk(f,THREE[0]);await both();
 const reload=async(x,pages)=>{const core=x.reader._internalReader;core._state.primaryViewStats.pagesCount=pages;core._primaryView={_iframeWindow:{document:emptyViewDoc().doc}};await both();await both();};
 await reload(f,9);await talk(f,['On the new file?','Yes, p. 4.']);
 await reload(g,9);assert.deepEqual([f,g].map(x=>x.sessionOf().placesGone||0),[1,1]);assert.deepEqual(f.sessionOf().data.chat.map(m=>!!m.prior),[true,true,false,false]);
 // Taken out in this one too: then it is of the file before as well.
 await reload(g,8);assert.deepEqual(f.sessionOf().data.chat.map(m=>!!m.prior),[true,true,true,true]);await talk(g,['On the newest?','Yes, p. 3.']);
 f.stop();await settle(30);const h=fixture({io:f.fileIO});await h.open();await settle(20);assert.deepEqual(talked(h),['On the newest?','Yes, p. 3.']);h.stop();
});

test('a question asked in a window that is closed while it still waits for the file’s size is in the file',async()=>{
 const f=fixture();await f.open();await talk(f,THREE[0]);await wait(900);
 const stat=f.fileIO.stat;let go=null;const slow=new Promise(done=>{go=done;});f.fileIO.stat=async p=>{if(!/\.json/.test(String(p)))await slow;return stat(p);};
 const {g,leave}=await openTwice(f);assert.ok(!g.sessionOf().loaded);later(f);await askHere(g,'Asked early?');
 await leave(g);go();await settle(20);f.stop();await settle(30);assert.ok(inTheFile(f).includes('Asked early?'));
});

test('a paper’s saved work that cannot be read is not written over: tried again when another program has the file for a moment, and else put aside whole at the next save, which the panel says',async()=>{
 const FAIL=/could not be read/,file=f=>f.folder+'1-ATT.state.json',aside=f=>[...f.fileIO.files].filter(([k])=>/1-ATT\.unread-\d+\.state\.json$/.test(k)).map(([,v])=>v);
 const saved=async()=>{const f=fixture();await f.open();await talk(f,...THREE);f.stop();await settle(12);return f.fileIO.files;};
 const files=await saved();
 for(const [name,held,moves] of [['for a moment',1,true],['all along',99,true],['and cannot be moved',99,false]]){
  const io=memoryIO();for(const [k,v] of files)io.files.set(k,v);
  const read=io.readUTF8;let tries=0;io.readUTF8=async p=>{if(/\.state\.json$/.test(p)&&tries++<held)throw Error('the file is held by another program');return read(p);};
  io.move=async(from,to)=>{if(!moves)throw Error('held');io.files.set(to,io.files.get(from));io.files.delete(from);};
  const f=fixture({io});f.Z.Promise={delay:async()=>{}};await f.open();await settle(20);const was=io.files.get(file(f));
  assert.equal(f.sessionOf().loaded,true,name);assert.equal(tries,held===1?2:3,name);
  if(held===1){assert.deepEqual(talked(f),SAID);assert.doesNotMatch(f.panel().textContent,FAIL);f.stop();continue;}
  assert.deepEqual(talked(f),[]);for(const at of ['.sc-ra-status','.sc-ra-askbar > .sc-ra-note'])assert.match(f.panel().querySelector(at).textContent,FAIL,at);assert.deepEqual(aside(f),[],'nothing is done to it before there is something to save');
  await talk(f,['New?','Yes.']);await wait(900);f.stop();await settle(12);
  if(moves){assert.deepEqual(aside(f),[was]);assert.deepEqual(inTheFile(f),['New?','Yes.']);}
  else{assert.equal(io.files.get(file(f)),was,'left as it is');assert.deepEqual(aside(f),[]);}
 }
 // Damaged, it is not text of ours at all. What was put aside before stays beside it.
 const io=memoryIO();for(const [k,v] of files)io.files.set(k,v);io.move=async(from,to)=>{io.files.set(to,io.files.get(from));io.files.delete(from);};
 const f=fixture({io});f.Z.Promise={delay:async()=>{}};const cut='{"v":1,"chat":[{"role":"us';io.files.set(f.folder+'1-ATT.unread-1700000000000.state.json','before');io.files.set(file(f),cut);await f.open();await settle(20);await talk(f,['New?','Yes.'],['And?','Also.']);f.stop();await settle(12);
 assert.deepEqual(aside(f),['before',cut]);assert.deepEqual(inTheFile(f),['New?','Yes.','And?','Also.']);
});

/* The paper's saved work in a file that another program holds for the first `times` tries. `go` lets the pause before the next
   try end. What is asked of a file is done one thing after another, as Zotero does it, and takes its turn. */
const FILE_NOW='1000:5|'+String(globalThis.StyleCustomPaperText&&globalThis.StyleCustomPaperText.VERSION||'1')+'.2';
const heldWork=async(times,{work={},...given}={})=>{
 const io=memoryIO(),pauses=[],file='/data/style-custom-reader/1-ATT.state.json',saved={v:1,fp:FILE_NOW,chat:THREE.flatMap(([q,a],i)=>[{role:'user',content:q,at:10*i+1},{role:'assistant',content:a,at:10*i+2}]),note:{text:'My notes.\n',at:1},...work};
 io.files.set(file,JSON.stringify(saved));io.move=async(from,to)=>{io.files.set(to,io.files.get(from));io.files.delete(from);};
 const read=io.readUTF8,tries={n:0,slow:null};io.readUTF8=async p=>{if(p!==file)return read(p);tries.n++;if(tries.slow)await tries.slow;if(tries.n<=times)throw Error('the file is held by another program');return read(p);};
 let line=Promise.resolve();for(const name of ['exists','stat','readUTF8','writeUTF8','makeDirectory','move','remove']){const now=io[name];io[name]=(...a)=>{const done=line.then(()=>settle(1)).then(()=>now(...a));line=done.catch(()=>{});return done;};}
 const f=fixture({io,...given});f.Z.Promise={delay:()=>new Promise(done=>pauses.push(done))};await f.open();await settle(60);
 return {f,file,saved,tries,go:async()=>{while(pauses.length){pauses.shift()();await settle(40);}await settle(40);},aside:()=>[...io.files].filter(([k])=>/1-ATT\.unread-\d+\.state\.json$/.test(k)).map(([,v])=>v)};
};
const noteBox=f=>paneOf(f,'note').querySelector('.sc-st-note');
// Typed as a browser does it: after what stands there, in a text node that stays the one it is. (linkedom's innerText folds line breaks, which a browser keeps.)
const typeNote=(f,words)=>{const node=f.doc.createTextNode(words),box=noteBox(f);Object.defineProperty(box,'innerText',{configurable:true,get(){return this.textContent;}});box.appendChild(node);box.dispatchEvent(new f.win.Event('input',{bubbles:true}));return node;};

test('asked before the paper’s saved work could be read, a question waits and goes out after what was said before; the note box takes no words until the saved note is in it',async()=>{
 const {f,go}=await heldWork(2),line=()=>f.panel().querySelector('.sc-ra-ask-state');const hold=later(f);
 assert.equal(f.sessionOf().loaded,undefined);typeText(f,'Early?');f.press(f.byText('Send',askBar(f)));await settle(20);
 typeText(f,'And then?');f.press(f.byText('Send',askBar(f)));await settle(20);
 assert.equal(aiBodies(f).length,0);assert.equal(line().hidden,false);assert.deepEqual([...line().querySelectorAll('.sc-ra-queued-text')].map(n=>n.textContent),['Next question: Early?','Next question: And then?']);
 assert.ok([...line().querySelectorAll('button')].filter(b=>/Send now/.test(b.textContent)).every(b=>b.hidden),'they go by themselves');assert.doesNotMatch(f.panel().querySelector('.sc-ra-status').textContent,/as soon as the answer/);
 await goTab(f,'note');assert.equal(noteBox(f).getAttribute('contenteditable'),'false');
 await go();assert.equal(f.sessionOf().loaded,true);
 assert.deepEqual(aiBodies(f).length,1);assert.deepEqual(aiBodies(f)[0].messages.filter(m=>m.role!=='system').map(m=>m.content.split('\n').at(-1)),[...SAID,'Early?'],'with what was said before');
 assert.equal(noteBox(f).getAttribute('contenteditable'),'true');assert.equal(noteBox(f).textContent,'My notes.\n');typeNote(f,'More.');
 f.aiReplies.push('Then this.');hold.answer('Its answer.');await settle(60);
 assert.deepEqual(talked(f),[...SAID,'Early?','Its answer.','And then?','Then this.']);assert.equal(line().hidden,true);
 await wait(900);f.stop();await settle(20);const kept=JSON.parse(f.fileIO.files.get(f.folder+'1-ATT.state.json'));
 assert.equal(kept.chat.length,10);assert.equal(kept.note.text,'My notes.\nMore.');
});

test('a file held for longer than the paper takes to open, and free by the first save: what it holds comes back in front of what was made since, once, and is not put aside',async()=>{
 const old={summary:{one:{text:'old one',at:1},both:{text:'old',at:1,editedAt:5}},tr:{a:'A',b:'B'},brief:{tldr:{English:{text:'old',at:1,editedAt:5},Korean:{text:'ko',at:1}}},hl:{keys:{OLDKEY01:{cat:'method',comment:'c',at:1}},last:{at:1,made:1}},
  cite:{r1:{why:'old why',at:1},r2:{why:'two'}},ex:[{id:'e1',kind:'text',text:'x',at:1,thread:[]}],pins:['r1','r2'],quiz:{questions:[{q:'old'}],picked:[],at:1},position:{index:1,sig:'s',text:'t'},autoSummary:true,chatMode:'general'};
 for(const two of [false,true]){
  const {f,go,tries,aside}=await heldWork(3,{work:old});await go();const d=f.sessionOf().data,g=two?(await openTwice(f)).g:null;
  assert.equal(f.sessionOf().loaded,true);assert.deepEqual(d.chat,[]);assert.match(f.panel().querySelector('.sc-ra-askbar > .sc-ra-note').textContent,/could not be read\. They may come back if you close the PDF/);
  // Made since, and the words of a note still being typed.
  const list=d.chat,mine={summary:{both:{text:'new',at:9}},tr:{b:'B2',c:'C'},brief:{tldr:{English:{text:'new',at:9},Korean:{text:'new',at:9}}},hl:{keys:{NEWKEY01:{cat:'result',comment:'n',at:2}},last:{at:9,made:2}},cite:{r1:{what:'new'}},ex:[{id:'e2',kind:'text',text:'y',at:2,thread:[]}],pins:['r3','r2']};Object.assign(d,mine);const summaries=d.summary;
  await goTab(f,'note');typeNote(f,'Begun');await wait(520);const slow={};tries.slow=new Promise(done=>{slow.go=done;});await wait(850);
  // The first save has begun, and looks at the file once more; another one comes meanwhile, and words are typed.
  const more=typeNote(f,' since');f.sessionOf().changed=true;f.service.sync(f.win,[f.reader],'t1');slow.go();await settle(30);
  assert.equal(noteBox(f).lastChild,more);assert.equal(noteBox(f).textContent,'My notes.\n\nBegun since');
  await wait(1400);await f.sync();if(g){f.service.sync(g.reader._window,[g.reader],'t2');await settle(12);}
  assert.equal(d.chat,list);assert.equal(d.summary,summaries);assert.deepEqual(talked(f),SAID);
  assert.deepEqual(JSON.parse(JSON.stringify({...d,chat:0,note:0})),{v:1,fp:FILE_NOW,chat:0,note:0,summary:{one:{text:'old one',at:1},both:{text:'old',at:1,editedAt:5}},tr:{a:'A',b:'B2',c:'C'},brief:{tldr:{English:{text:'old',at:1,editedAt:5},Korean:{text:'new',at:9}}},
   hl:{keys:{OLDKEY01:{cat:'method',comment:'c',at:1},NEWKEY01:{cat:'result',comment:'n',at:2}},last:{at:9,made:2}},cite:{r1:{why:'old why',at:1,what:'new'},r2:{why:'two'}},ex:[{id:'e2',kind:'text',text:'y',at:2,thread:[]},{id:'e1',kind:'text',text:'x',at:1,thread:[]}],
   pins:['r1','r2','r3'],quiz:{questions:[{q:'old'}],picked:[],at:1},position:{index:1,sig:'s',text:'t'},autoSummary:true});
  assert.equal(d.note.text,'My notes.\n\nBegun since');
  for(const x of g?[f,g]:[f]){await goTab(x,'ask');assert.match(talkList(x).textContent,/First\?[^]*Third\?/);assert.doesNotMatch(x.panel().textContent,/could not be read/);await goTab(x,'note');assert.equal(noteBox(x).textContent,'My notes.\n\nBegun since');}
  await goTab(f,'ask');await talk(f,['New?','Yes.']);
  f.stop();await settle(30);assert.deepEqual(inTheFile(f),[...SAID,'New?','Yes.']);assert.equal(JSON.parse(f.fileIO.files.get(f.folder+'1-ATT.state.json')).note.text,'My notes.\n\nBegun since');assert.deepEqual(aside(),[]);
 }
});

test('saved work that comes back from a file made for another PDF is fitted to this one, as when a paper is opened: the reader’s own stays, what was made from the text goes; an answer that was being written as it was saved is one cut short; and what holds something else is put aside whole',async()=>{
 const chat=[{role:'user',content:'Of the paper?',at:1},{role:'assistant',content:'Page 3.',at:2},{role:'user',content:'In general?',at:3,mode:'general'},{role:'assistant',content:'Half an',at:4,mode:'general',streaming:true}];
 const old={chat,summary:{one:{text:'old',at:1}},ex:[{id:'e1',kind:'text',text:'x',at:1,page:3,position:{pageIndex:2,rects:[]},thread:[]}],pins:['r1'],position:{index:1,sig:'s',text:'t',page:3}};
 for(const fp of ['77:1|1.2',FILE_NOW]){
  const now=fp===FILE_NOW,{f,go,aside}=await heldWork(3,{work:{...old,fp}});await go();await talk(f,['New?','Yes.']);await wait(1000);await f.sync();const d=f.sessionOf().data;
  assert.deepEqual(talked(f),[...(now?['Of the paper?','Page 3.']:[]),'In general?','Half an','New?','Yes.']);assert.deepEqual(d.chat.slice(-3).map(m=>[!!m.streaming,m.incomplete]),[[false,'closed'],[false,undefined],[false,undefined]]);
  assert.deepEqual(Object.keys(d.summary),now?['one']:[]);assert.equal(d.note.text,'My notes.\n');assert.deepEqual([d.pins,d.ex[0].page,!!d.ex[0].position,d.position.page],[['r1'],now?3:null,now,now?3:null]);assert.equal(d.fp,FILE_NOW);
  f.stop();await settle(60);assert.deepEqual(aside(),[]);
 }
 const other=await heldWork(3,{work:{v:7}});await other.go();const was=other.f.fileIO.files.get(other.file);await talk(other.f,['New?','Yes.']);await wait(1000);other.f.stop();await settle(60);
 assert.deepEqual(inTheFile(other.f),['New?','Yes.']);assert.deepEqual(other.aside(),[was]);
});

test('pages turned or taken out while another program holds the paper’s file: what it holds is of the file the paper was opened with, and stays; pages taken out let go of its places, and what the study tabs made goes the next time the paper is opened',async()=>{
 const work={summary:{one:{text:'## Summary\nOn p. 3.',at:1}},ex:[{id:'e1',kind:'text',text:'x',at:1,page:3,position:{pageIndex:2,rects:[]},thread:[]}],position:{index:1,sig:'s',text:'t',page:3}};
 for(const turned of [true,false])for(const early of [false,true]){
  const {f,go,aside}=await heldWork(3,{work}),why=JSON.stringify({turned,early});if(!early)await go();
  rewriteFile(f,f.fileIO);reloadFile(f,{turned});await f.sync();await settle(40);if(early)await go();
  await wait(1000);await f.sync();await settle(40);const d=f.sessionOf().data;
  assert.deepEqual(talked(f),SAID,why);assert.deepEqual(Object.keys(d.summary),['one'],why);assert.deepEqual([d.ex[0].page,!!d.ex[0].position,d.position.page],turned?[3,true,3]:[null,false,null],why);assert.match(d.fp,/^2222:9/,why);
  f.stop();await settle(60);assert.deepEqual(aside(),[],why);
  const g=fixture({io:f.fileIO,structCache:false});await g.open();await settle(60);
  assert.deepEqual([talked(g).length,Object.keys(g.sessionOf().data.summary).length,g.sessionOf().data.ex.length],turned?[6,1,1]:[0,0,1],why);g.stop();await settle(20);
 }
 // Replaced since, and opened in another window: its places go, and the rest stays.
 const {f,go,aside}=await heldWork(3,{work});await go();rewriteFile(f,f.fileIO);const {g}=await openTwice(f);await wait(1000);await settle(40);const d=f.sessionOf().data;
 assert.ok(g.sessionOf().data===d);assert.deepEqual(talked(f),SAID);assert.deepEqual([Object.keys(d.summary),d.ex[0].page,!!d.ex[0].position,d.position.page],[['one'],null,false,null]);assert.match(d.fp,/^2222:9/);
 f.stop();await settle(40);assert.deepEqual(inTheFile(f),SAID);assert.deepEqual(aside(),[]);
});

test('a note being typed as Zotero reloads the file without some of its pages keeps its words, in the box and in what is saved; pages taken out before the saved note could be read do not open the box',async()=>{
 const {f:h,go}=await heldWork(2);await goTab(h,'note');reloadFile(h);await h.sync();await settle(20);assert.equal(h.sessionOf().placesGone,1);assert.equal(noteBox(h).getAttribute('contenteditable'),'false');
 await go();assert.equal(noteBox(h).getAttribute('contenteditable'),'true');assert.equal(noteBox(h).textContent,'My notes.\n');h.stop();await settle(20);
 const f=fixture();await f.open();await goTab(f,'note');typeNote(f,'Begun');await wait(560);const more=typeNote(f,' since');
 reloadFile(f);await f.sync();await settle(20);assert.equal(f.sessionOf().placesGone,1,'pages were taken out');
 assert.ok(noteBox(f).lastChild===more);assert.equal(noteBox(f).textContent,'Begun since');await wait(560);assert.equal(f.sessionOf().data.note.text,'Begun since');
 f.stop();await settle(20);assert.equal(JSON.parse(f.fileIO.files.get(f.folder+'1-ATT.state.json')).note.text,'Begun since');
});

test('two saves that meet while the held file is read once more, or put aside: what it holds is there once, and only one file is put aside',async()=>{
 for(const held of [3,4])for(let turns=0;turns<=24;turns++){
  const {f,go,file,aside}=await heldWork(held,{holdTimers:true}),was=f.fileIO.files.get(file);await go();await talk(f,['New?','Yes.']);
  // The save that waited its time begins, and the paper is closed so many turns later.
  const first=f.fire();await settle(turns);if(turns%2)f.sessionOf().changed=true;f.stop();await first;await settle(90);
  const why='held '+held+', '+turns+' turns';assert.deepEqual(inTheFile(f),held===3?[...SAID,'New?','Yes.']:['New?','Yes.'],why);assert.deepEqual(aside(),held===3?[]:[was],why);
 }
});

test('closed before its first save and opened again at once, as when its tab is made a window: the reader opened next has what its file holds and what was made since',async()=>{
 const {f,go,aside}=await heldWork(3);await go();
 await talk(f,['New?','Yes.']);assert.deepEqual(talked(f),['New?','Yes.']);
 const reader=secondReader(f);reader.itemID=11;reader._window={};f.service.sync(f.win,[],null);f.service.sync(reader._window,[reader],'t2');await settle(120);
 assert.deepEqual(talked(f),[...SAID,'New?','Yes.']);assert.deepEqual(inTheFile(f),[...SAID,'New?','Yes.']);assert.deepEqual(aside(),[]);f.stop();
});

test('no summary is made by itself for a paper whose saved work could not be read, and its file stays where it is',async()=>{
 for(const held of [0,3]){
  const {f,go,file,aside}=await heldWork(held,{settings:{aiSummaryOnOpen:true}});await go();const was=f.fileIO.files.get(file);await f.sync();await f.sync();await wait(900);
  assert.equal(aiBodies(f).length,held?0:1,'held '+held);if(held){assert.equal(f.fileIO.files.get(file),was);assert.deepEqual(aside(),[]);}f.stop();await settle(12);
 }
});

test('the saved note that comes back is in the box at once, in both windows, so that a box still empty as the reader leaves it, a first word in it, and one rubbed out again leave the note whole',async()=>{
 for(const how of ['left','typed','rubbed out']){
  const {f,go,aside}=await heldWork(3);await go();const {g}=await openTwice(f);await talk(f,['New?','Yes.']);
  for(const x of [f,g]){await goTab(x,'note');const box=noteBox(x);Object.defineProperty(box,'innerText',{configurable:true,get(){return this.textContent;}});box.dispatchEvent(new x.win.Event('focus'));}
  // Kept, and rubbed out again in the half second before the note comes back.
  if(how==='rubbed out'){const word=typeNote(f,'x');await until(()=>f.sessionOf().data.note.text==='x');word.remove();for(let i=0;i<200&&talked(f).length<8;i++){noteBox(f).dispatchEvent(new f.win.Event('input',{bubbles:true}));await wait(20);}}
  await until(()=>talked(f).length===8);assert.deepEqual([f,g].map(x=>noteBox(x).textContent),['My notes.\n',how==='rubbed out'?'My notes.\n\nx':'My notes.\n'],how);
  if(how==='rubbed out'){await wait(560);f.service.sync(g.reader._window,[g.reader],'t2');await settle(12);assert.equal(noteBox(g).textContent,'My notes.\n');}
  if(how==='typed')typeNote(f,'More.');else for(const x of [f,g])noteBox(x).dispatchEvent(new x.win.Event('blur'));
  await wait(560);const kept='My notes.\n'+(how==='typed'?'More.':'');assert.equal(f.sessionOf().data.note.text,kept,how);
  f.stop();await settle(40);assert.equal(JSON.parse(f.fileIO.files.get(f.folder+'1-ATT.state.json')).note.text,kept,how);assert.deepEqual(aside(),[]);
 }
});

test('what was under way as the saved work came back goes on as it was: a Zotero note being made is the note’s own from then on, an exchange deleted goes back behind what was said before, and a panel opened after it says nothing of work that could not be read',async()=>{
 const held=async()=>{const h=await heldWork(3);await h.go();return h.f;},back=f=>until(()=>/First\?/.test(talked(f)[0]));
 let f=await held(),made=0,end=null;await goTab(f,'note');typeNote(f,'Begun');
 f.runtime.libraryService.createNoteHTML=async()=>{made++;await new Promise(done=>{end=done;});return '101';};
 const save=()=>paneOf(f,'note').querySelector('.sc-ra-primary');f.press(save());await settle(12);assert.equal(made,1);
 await back(f);end();await settle(20);assert.equal(f.sessionOf().data.note.text,'My notes.\n\nBegun');assert.equal(f.sessionOf().data.note.noteID,'101');assert.match(save().textContent,/Update the Zotero note/);f.stop();

 f=await held();await talk(f,['New?','Yes.']);await dropIt(f,'New?');await back(f);assert.deepEqual(talked(f),SAID);
 f.press(undoLine(f).querySelector('button'));await settle(12);assert.deepEqual(talked(f),[...SAID,'New?','Yes.']);f.stop();

 f=await held();const {g}=await openTwice(f);for(const x of [f,g])assert.match(x.panel().querySelector('.sc-ra-askbar > .sc-ra-note').textContent,/could not be read/,'said in both windows');
 f.press(f.byText('Close panel'));await settle();await talk(g,['New?','Yes.']);await back(g);assert.equal(f.sessionOf().open,false);
 f.press(f.container.querySelector('button[data-safe="view"]'));await settle(20);assert.equal(f.sessionOf().open,true);
 for(const x of [f,g]){assert.match(talkList(x).textContent,/First\?[^]*New\?/);assert.doesNotMatch(x.panel().textContent,/could not be read/);}f.stop();
});

test('a summary the reader put right by hand is not lost to one the AI made while the paper’s file was held; asked for before the saved work was read, one that is saved is shown and the AI is not asked',async()=>{
 const k=fixture();await k.open();k.aiReplies.push('x');k.press(k.byText('Make summary'));await settle(60);const key=Object.keys(k.sessionOf().data.summary)[0];k.stop();
 for(const [kind,mine,when] of [...['summary','tldr'].flatMap(kind=>['before','while','since'].map(when=>[kind,true,when])),['summary',false,'before'],['summary',false,'since']]){
  const saved={text:kind==='tldr'?'1. Saved words.':'Saved words.',at:1,...(mine?{editedAt:5}:{}),model:'m1',language:'English'};
  const {f,go}=await heldWork(when==='before'?2:3,{work:kind==='tldr'?{brief:{tldr:{English:saved}}}:{summary:{[key]:saved}}}),why=JSON.stringify({kind,mine,when});if(when!=='before')await go();
  const kept=()=>{const d=f.sessionOf().data;return (kind==='tldr'?d.brief?.tldr?.English:d.summary[key])?.text;},shown=()=>f.panel().querySelector(kind==='tldr'?'[data-brief="tldr"]':'.sc-ra-summary').textContent;
  const start=f.byText(kind==='tldr'?'Make 3-line summary':'Make summary');
  let answer=null;const words=kind==='tldr'?'1. Of the AI.\n2. Two.\n3. Three.':'Of the AI.';
  if(when==='while'){const hold=later(f);answer=()=>hold.answer(words);}else f.aiReplies.push(words);
  f.press(start);await settle(60);if(when==='before')await go();
  if(when==='while'){await goTab(f,'note');typeNote(f,'Begun');await until(()=>kept()===saved.text);answer();await settle(60);}
  if(when==='since')await until(()=>talked(f).length===6);
  const stays=mine||when==='before',right=stays?/Saved words\./:/Of the AI\./;await f.sync();await until(()=>right.test(shown()),4000);
  assert.match(shown(),right,why);assert.equal(kept(),stays?saved.text:words,why);assert.equal(aiBodies(f).length,when==='before'?0:1,why);f.stop();await settle(12);
 }
});

/* A browser's layout of the conversation: `over` px of the tab (a number, or a function that says it) stand over it, each message
   takes `tall`, an answer with nothing in it yet 100 and the box of a question `box`, and the panel shows `view`. The scroller never
   stands past the end of the tab. */
function talkLaidOut(f,{view=500,over=600,tall=400,box=tall}={}){
 const body=f.panel().querySelector('.sc-ra-body'),room=f.panel().querySelector('.sc-ra-chat-room');let place=0;
 const parts=()=>[...talkList(f).querySelectorAll('.sc-ra-msg,.sc-ra-edit')],high=n=>n.classList.contains('sc-ra-edit')?box:n.textContent==='…'?100:tall,sum=list=>list.reduce((h,n)=>h+high(n),0),top=()=>typeof over==='function'?over():over;
 const total=()=>top()+sum(parts())+(room.hidden?0:Number.parseFloat(room.style.height)||0),stands=()=>place=Math.max(0,Math.min(place,total()-view));
 Object.defineProperties(body,{scrollHeight:{get:total,configurable:true},clientHeight:{get:()=>view,configurable:true},scrollTop:{get:stands,set(v){place=v;stands();},configurable:true}});
 const proto=f.win.HTMLElement.prototype,own=Object.prototype.hasOwnProperty.call(proto,'getBoundingClientRect'),real=proto.getBoundingClientRect,rect=(top,height)=>({top,bottom:top+height,left:0,right:300,width:300,height});
 proto.getBoundingClientRect=function(){
  if(this===body)return rect(0,view);
  const all=parts(),i=all.indexOf(this);return i<0?rect(0,0):rect(top()+sum(all.slice(0,i))-stands(),high(this)-40);
 };
 return {body,at:words=>parts().find(n=>n.textContent.includes(words)).getBoundingClientRect().top,count:()=>parts().length,off(){if(own)proto.getBoundingClientRect=real;else delete proto.getBoundingClientRect;}};
}

test('the answer being read stays where it is in the panel as what was said before it comes back, or goes, above it',async()=>{
 const {f,go}=await heldWork(3);await go();const L=talkLaidOut(f),{body,at,count}=L;
 try{
  await talk(f,['New?','The answer being read.']);assert.deepEqual([at('New?'),at('being read')],[8,408]);
  body.scrollTop+=300;assert.equal(at('being read'),108);
  await until(()=>talked(f).length===8);assert.equal(count(),8);assert.equal(at('being read'),108);
  const {g,both}=await openTwice(f);await dropIt(g,'First?');await both();assert.equal(count(),6);assert.equal(at('being read'),108);
  // The one at the top edge goes itself: the next one in sight stays where it is.
  await talk(f,['Fifth?','Five.']);await both();body.scrollTop-=60;assert.deepEqual([at('being read'),at('Fifth?')],[-332,68]);
  await dropIt(g,'New?');await both();assert.equal(count(),6);assert.equal(at('Fifth?'),68);
  // At the top of the tab, over the conversation, nothing moves.
  body.scrollTop=0;await dropIt(g,'Second?');await both();assert.equal(count(),4);assert.equal(body.scrollTop,0);
  // The oldest of a long conversation goes as an answer ends: the question it is under stays at the top.
  const chat=f.sessionOf().data.chat;for(let i=0;chat.length<200;i++)chat.unshift({role:'user',content:'Old '+i+'?',at:1},{role:'assistant',content:'Old.',at:2});
  await talk(f,['Last?','Here.']);assert.equal(f.sessionOf().data.chat.length,200,'the oldest went');assert.equal(at('Last?'),8);
 }finally{L.off();}
 f.stop();
});

test('a question put right that gets no answer gives its place back to what stood there, in both windows of the paper',async()=>{
 const f=fixture();await f.open();await talk(f,...THREE);const L=talkLaidOut(f,{view:900}),{body,at}=L;const {g,both}=await openTwice(f);
 try{
  for(const [x,y] of [[f,f],[g,f]]){
   const box=await putRight(x,'Second?');typed(x,box,'Second, put right?');const hold=later(x);x.press(x.byText('Send',fixCard(x)));await settle(20);await both();
   body.scrollTop=1392;assert.equal(at('Second, put right?'),8);hold.fail();await settle(20);await both();
   assert.equal(talked(f).length,6);assert.equal(at(x===f?'Second, put right?':'Second?'),8,x===f?'here':'in the other window');
   // Its words are in its box again, where it was asked from.
   assert.equal(fixCard(x).querySelector('.sc-ra-edit-box').textContent,'Second, put right?');x.press(x.byText('Cancel',talkList(x)));await settle(6);await both();
  }
 }finally{L.off();}
 f.stop();
});

test('the first question on a paper, half way down the panel, and the box a question is put right in stay where they are as the saved conversation comes back above them',async()=>{
 for(const boxed of [false,true]){
  // The panel is at the top of the tab, and the box, which is typed in, is further down than the middle.
  const {f,go}=await heldWork(3);await go();const L=talkLaidOut(f,{over:boxed?300:200,tall:80});
  try{
   await talk(f,['New?','Yes.']);
   if(boxed){const box=await putRight(f,'New?');box.textContent='New, put right?';Object.defineProperty(f.doc,'activeElement',{value:box,configurable:true});}
   L.body.scrollTop=0;assert.equal(L.at('New'),boxed?300:200);
   await until(()=>f.sessionOf().data.chat.length===8);await settle(6);assert.equal(L.count(),8);assert.equal(L.at('New'),boxed?300:200);
  }finally{L.off();delete f.doc.activeElement;}
  f.stop();
 }
});

test('a glossary that comes back in its open row over the conversation leaves what is read where it is',async()=>{
 const terms=Array.from({length:14},(_,i)=>'**term '+i+'**: what it means in this paper').join('\n');
 const {f,go}=await heldWork(3,{work:{brief:{keys:{English:{text:terms,at:1}}}},runtimeState:{readerAssist:{askOpen:{keys:true}}}});await go();
 const words=()=>f.panel().querySelectorAll('[data-brief="keys"] dt').length,L=talkLaidOut(f,{over:()=>200+30*words(),tall:200});
 try{
  await talk(f,['New?','Yes.']);assert.equal(words(),0);assert.equal(L.at('New?'),8);
  await until(()=>f.sessionOf().data.chat.length===8);await settle(6);assert.equal(words(),14);assert.equal(L.count(),8);assert.equal(L.at('New?'),8);
 }finally{L.off();}
 f.stop();
});

test('an exchange deleted and put back, and the box of a question at the end of the tab closed again, leave the conversation where it was',async()=>{
 const f=fixture();await f.open();const L=talkLaidOut(f,{view:900,box:440}),{body,at}=L;
 try{
  await talk(f,...THREE);body.scrollTop=592;assert.equal(at('First?'),8);
  await dropIt(f,'First?');assert.equal(at('Second?'),8);f.press(undoLine(f).querySelector('button'));await settle(6);assert.equal(at('First?'),8);
  await dropIt(f,'Third?');f.sessionOf().chatAnchor=null;body.scrollTop=1e6;assert.equal(at('Second?'),100);
  for(const how of ['Escape','Cancel']){
   const box=await putRight(f,'Second?');assert.equal(at('Second?'),100);
   if(how==='Escape')keyIn(f,box,{key:how});else f.press(f.byText(how,talkList(f)));
   await settle(6);assert.equal(fixCard(f),null);assert.equal(at('Second?'),100,how);
  }
 }finally{L.off();}
 f.stop();
});

test('a paper with nothing saved yet, closed in the middle of its first save and opened again at once, has what was made',async()=>{
 const io=memoryIO(),write=io.writeUTF8;let end=null;io.writeUTF8=async(p,text)=>{if(/\.state\.json$/.test(p))await new Promise(done=>{end=done;});return write(p,text);};
 const f=fixture({io});await f.open();await talk(f,['New?','Yes.']);f.service.sync(f.win,[],null);await until(()=>end);
 const reader=secondReader(f);reader.itemID=11;reader._window={};f.service.sync(reader._window,[reader],'t2');await settle(40);const s=()=>f.service.sessions().find(s=>s.reader===reader);
 assert.ok(!s().loaded,'it waits for the file');end();await settle(60);assert.equal(s().loaded,true);assert.deepEqual(s().data.chat.map(m=>m.content),['New?','Yes.']);f.stop();if(end)end();await settle(12);
});

test('the newest answer, folded by hand, stays folded as the conversation is drawn again, and its button says what it does',async()=>{
 const f=fixture();await f.open();await talk(f,THREE[0],['Tell me all.','A long paragraph of the answer. '.repeat(60)]);
 const last=()=>[...talkList(f).querySelectorAll('.sc-ra-msg-assistant')].at(-1),fold=()=>last().querySelector('.sc-ra-fold'),says=()=>[fold().textContent,fold().title,fold().getAttribute('aria-label')];
 const shut=async on=>{f.press(fold());await settle(6);assert.equal(last().getAttribute('data-folded'),String(on));assert.deepEqual(says(),Array(3).fill(on?'Show more':'Show less'));};
 await shut(true);await dropIt(f,'First?');assert.equal(last().getAttribute('data-folded'),'true');assert.deepEqual(says(),Array(3).fill('Show more'));
 // Unfolded again, it stays open as the newest and under the next one.
 await shut(false);await talk(f,['More?','Short.']);assert.equal(talkList(f).querySelector('.sc-ra-msg-assistant').getAttribute('data-folded'),'false');f.stop();
});

test('a tab closed while its work is being written writes it once more: that write may still fail',async()=>{
 for(const [older,fails] of [[false,true],[true,true],[true,false]]){
  const f=fixture();await f.open();if(older){await talk(f,...THREE);await wait(900);}
  const write=f.fileIO.writeUTF8;let writes=0,under;f.fileIO.writeUTF8=async(...a)=>{if(!/state\.json$/.test(a[0]))return write.apply(f.fileIO,a);const first=!writes++;if(first){await new Promise(done=>{under=done;});if(fails)throw Error('the file is held by another program');}return write.apply(f.fileIO,a);};
  await talk(f,['Fourth?','Four.']);await wait(900);assert.equal(writes,1);
  f.stop();await settle(6);under();await settle(12);
  assert.deepEqual(JSON.parse(f.fileIO.files.get(f.folder+'1-ATT.state.json')).chat.map(m=>m.content),[...(older?SAID:[]),'Fourth?','Four.'],JSON.stringify({older,fails}));
 }
});

test('a question put right goes from the page it was asked from, wherever the reader is now; a waiting one from the page it was sent from',async()=>{
 const f=fixture();await f.open();
 const to=n=>{f.reader._internalReader._state.primaryViewStats.pageIndex=n-1;},pages=()=>aiBodies(f).map(b=>(/The reader is looking at page (\d+)/.exec(b.messages[0].content)||[])[1]);
 to(2);f.aiReplies.push('A bar chart (p. 2).');f.press([...askBar(f).querySelectorAll('.sc-ra-chip')].find(b=>/current figure/.test(b.textContent)));await settle(30);
 const quick=PC.quickPrompt('figure',I18N.t).question;
 to(4);f.aiReplies.push('In short (p. 2).');typed(f,await putRight(f,quick),quick+' In three lines.');f.press(f.byText('Send',fixCard(f)));await settle(30);
 assert.deepEqual(pages(),['2','2']);
 // Typed on page 3 while an answer is written, and asked when the reader is on page 1.
 const hold=later(f);to(4);typeText(f,'What is here?');f.press(f.byText('Send',askBar(f)));await settle(20);
 to(3);typeText(f,'And here?');f.press(f.byText('Send',askBar(f)));await settle(12);to(1);
 f.aiReplies.push('A table.');hold.answer('A plot.');await settle(40);
 assert.deepEqual(pages(),['2','2','4','3']);
 assert.deepEqual(f.sessionOf().data.chat.filter(m=>m.role==='user').map(m=>m.went.page),[2,4,3]);
 f.stop();
});

test('words of an answer explained in the card are of that answer still when the kept explanation is opened again',async()=>{
 const f=fixture();await f.open();await talk(f,['Why M7?','Variant M7 keeps 80 percent (Results, p. 4). A rigid thumb domain holds it together.']);
 await selectWords(f,talkList(f).querySelector('.sc-ra-msg-assistant .sc-ra-md'),'rigid thumb domain');
 f.aiReplies.push('A part that does not bend.');f.press(menuLine(f,'explain'));await settle(30);
 const card=()=>f.doc.querySelector('.sc-ra-inline');
 f.press(card().querySelector('.sc-ra-inline-head [aria-label^="Close"]'));await settle(10);
 f.press(f.panel().querySelector('[data-tab="explain"]'));await settle(20);f.press(f.byText('Ask a follow-up',f.panel()));await settle(20);
 f.aiReplies.push('The template.');typed(f,card().querySelector('[contenteditable="true"]'),'What does it hold?');f.press(card().querySelector('.sc-ra-send'));await settle(30);
 const asked=aiBodies(f).slice(1).map(b=>/SELECTED PASSAGE[^\n]*/.exec(b.messages[0].content)[0]);
 assert.equal(asked.length,2);assert.equal(asked[1],asked[0]);assert.match(asked[0],/in an earlier answer/);
 f.stop();
});

test('Ctrl+C in the menu of a whole answer copies that answer, with nothing selected',async()=>{
 const f=fixture();await f.open();await talk(f,['Why M7?','A rigid thumb domain holds it together.']);
 const md=talkList(f).querySelector('.sc-ra-msg-assistant .sc-ra-md');
 md.dispatchEvent(Object.assign(new f.win.Event('contextmenu',{bubbles:true,cancelable:true}),{button:2,clientX:300,clientY:260}));await settle(6);
 assert.ok(menuLine(f,'copy'));
 const key=Object.assign(new f.win.Event('keydown',{bubbles:true,cancelable:true}),{key:'ㅊ',code:'KeyC',ctrlKey:true});f.doc.body.dispatchEvent(key);await settle(12);
 assert.equal(key.defaultPrevented,true);assert.equal(f.copied.at(-1),'A rigid thumb domain holds it together.');assert.match(menuLine(f,'copy').textContent,/Copied/);
 f.stop();
});

test('a dictionary entry or an infographic sent to the conversation comes under a question that names it, so the question before it can be put right or deleted alone',async()=>{
 const f=fixture();await f.open();await talk(f,['Why M7?','The rigid thumb domain holds the template (Results, p. 4).']);
 await selectWords(f,talkList(f).querySelector('.sc-ra-msg-assistant .sc-ra-md'),'thumb');
 f.aiReplies.push('{"headword":"thumb","meanings":["the part that grips"]}');f.press(menuLine(f,'dict'));await settle(30);
 f.press(f.byText('Send to the panel conversation',f.doc.querySelector('.sc-ra-inline')));await settle(40);
 const chat=f.sessionOf().data.chat;
 assert.deepEqual(chat.map(m=>m.role),['user','assistant','user','assistant']);assert.equal(chat[2].content,'“thumb”\nDictionary');assert.match(chat[3].content,/grips/);
 await dropIt(f,'Why M7?');assert.equal(f.sessionOf().data.chat.length,2);assert.match(talkList(f).textContent,/grips/);
 f.stop();
});

test('parts of the conversation are picked and deleted: an exchange goes whole, the rest keeps its order and is saved; Esc, Cancel, the head\'s button again and an answer starting all leave the picking',async()=>{
 const f=fixture();await f.open();
 for(const [q,a] of [['First?','One.'],['Second?','Two.'],['Third?','Three.']]){f.aiReplies.push(a);typeText(f,q);f.press(f.byText('Send'));await settle(30);}
 const chat=()=>f.sessionOf().data.chat.map(m=>m.content);
 assert.deepEqual(chat(),['First?','One.','Second?','Two.','Third?','Three.']);
 const pane=paneOf(f,'ask'),list=pane.querySelector('.sc-ra-messages'),bar=f.panel().querySelector('.sc-ra-askbar');
 const toggle=f.byText('Select and delete',pane),clearAll=f.byText('Clear conversation',pane);
 assert.equal(toggle.hidden,false);assert.equal(toggle.getAttribute('data-safe'),'view','picking only shows');assert.equal(toggle.getAttribute('aria-pressed'),'false');
 assert.equal(list.querySelector('.sc-ra-selgroup'),null,'no marks until it is pressed');
 f.press(toggle);await settle();
 const groups=()=>[...list.querySelectorAll('.sc-ra-selgroup')],marks=()=>groups().map(g=>g.querySelector('.sc-ra-selmark'));
 assert.deepEqual(groups().map(g=>[...g.querySelectorAll('.sc-ra-msg')].map(m=>m.textContent.trim())),[['First?','One.'],['Second?','Two.'],['Third?','Three.']],'one group for each question with its answer');
 assert.deepEqual(marks().map(m=>[m.getAttribute('role'),m.getAttribute('aria-checked'),m.getAttribute('data-safe'),m.getAttribute('aria-label')]),Array(3).fill(['checkbox','false','view','Select this exchange']));
 assert.equal(toggle.getAttribute('aria-pressed'),'true');assert.equal(clearAll.hidden,true,'the trash for all of it gives way while picking');
 assert.equal(list.querySelector('.sc-ra-msg-actions'),null,'no copy or save under the answers while picking');
 // The foot: where the question box was, the count, Select all, Cancel and Delete.
 const selbar=bar.querySelector('.sc-ra-selbar'),count=bar.querySelector('.sc-ra-selcount'),drop=f.byText('Delete',bar),all=f.byText('Select all',bar);
 const foot=()=>['sc-ra-chips','sc-ra-note','sc-ra-composer','sc-ra-hint'].map(c=>bar.querySelector(':scope > .'+c).hidden);
 assert.equal(selbar.hidden,false);assert.deepEqual(foot(),[true,true,true,true]);
 assert.equal(count.textContent,'Select what to delete');assert.equal(drop.disabled,true);assert.equal(drop.getAttribute('data-writes'),'cache');
 assert.deepEqual(ReaderAssist.unmarkedButtons(f.panel()),[]);
 f.press(marks()[1]);await settle();
 assert.equal(marks()[1].getAttribute('aria-checked'),'true');assert.equal(groups()[1].getAttribute('data-selected'),'true');
 assert.equal(count.textContent,'1 selected');assert.equal(drop.disabled,false);
 // A press anywhere on an exchange picks it too, and a second lets it go.
 groups()[2].querySelector('.sc-ra-msg-assistant').dispatchEvent(new f.win.Event('click',{bubbles:true}));await settle();
 assert.equal(marks()[2].getAttribute('aria-checked'),'true');assert.equal(count.textContent,'2 selected');
 groups()[2].querySelector('.sc-ra-msg-user').dispatchEvent(new f.win.Event('click',{bubbles:true}));await settle();
 assert.equal(marks()[2].getAttribute('aria-checked'),'false');assert.equal(count.textContent,'1 selected');
 f.press(all);await settle();
 assert.deepEqual(marks().map(m=>m.getAttribute('aria-checked')),['true','true','true']);assert.equal(count.textContent,'3 selected');assert.equal(all.textContent.trim(),'Clear selection');
 f.press(all);await settle();
 assert.deepEqual(marks().map(m=>m.getAttribute('aria-checked')),['false','false','false']);assert.equal(drop.disabled,true);assert.equal(all.textContent.trim(),'Select all');
 f.press(marks()[1]);await settle();
 f.press(drop);await settle();
 assert.equal(aiBodies(f).length,3,'nothing sent');
 assert.deepEqual(chat(),['First?','One.','Third?','Three.'],'the second question went with its answer, and the rest kept its order');
 assert.equal(list.querySelector('.sc-ra-selgroup'),null,'the picking is over');assert.equal(selbar.hidden,true);assert.deepEqual(foot(),[false,false,false,false]);
 assert.equal(toggle.getAttribute('aria-pressed'),'false');assert.equal(clearAll.hidden,false);
 assert.deepEqual([...list.querySelectorAll('.sc-ra-msg')].map(m=>m.getAttribute('data-index')),['0','1','2','3']);
 assert.match(f.panel().querySelector('.sc-ra-status').textContent,/Deleted 1 from the conversation\./);
 await new Promise(r=>setTimeout(r,900));
 assert.deepEqual(JSON.parse(f.fileIO.files.get(f.folder+'1-ATT.state.json')).chat.map(m=>m.content),['First?','One.','Third?','Three.'],'kept for the next opening');
 // Esc, Cancel and the head's button again leave it, with nothing deleted.
 f.press(toggle);await settle();f.press(marks()[0]);await settle();
 f.doc.dispatchEvent(Object.assign(new f.win.Event('keydown',{bubbles:true,cancelable:true}),{key:'Escape'}));await settle();
 assert.equal(selbar.hidden,true,'Esc');assert.equal(list.querySelector('.sc-ra-selgroup'),null);
 f.press(toggle);await settle();f.press(marks()[0]);await settle();f.press(f.byText('Cancel',bar));await settle();
 assert.equal(selbar.hidden,true,'Cancel');
 f.press(toggle);await settle();f.press(toggle);await settle();
 assert.equal(selbar.hidden,true,'the head\'s button again');assert.deepEqual(chat(),['First?','One.','Third?','Three.']);
 // An answer starting ends it too, and nothing picked goes with it.
 f.press(toggle);await settle();f.press(marks()[0]);await settle();
 f.aiReplies.push('Four.');typeText(f,'Fourth?');f.press(f.byText('Send'));await settle(30);
 assert.equal(selbar.hidden,true);assert.deepEqual(chat(),['First?','One.','Third?','Three.','Fourth?','Four.']);
 // An answer with no question before it is an exchange of its own.
 f.sessionOf().data.chat.unshift({role:'assistant',content:'Opening note.',at:1});
 f.press(toggle);await settle();
 assert.deepEqual(groups().map(g=>g.querySelectorAll('.sc-ra-msg').length),[1,2,2,2]);
 f.press(marks()[0]);await settle();f.press(drop);await settle();
 assert.deepEqual(chat(),['First?','One.','Third?','Three.','Fourth?','Four.']);
 // Nothing left to pick from: the button goes.
 f.press(clearAll);await settle();assert.equal(toggle.hidden,true);
 f.stop();
});

test('the summary is corrected by hand: the box holds the words as kept, a change saved keeps when, and the words then say so to a pointer resting on them; Cancel, Esc and an unchanged Save leave it as made; Regenerate over the reader\'s words takes a second press',async()=>{
 const f=fixture();await f.open();
 f.aiReplies.push('## Summary\nIt works.\n## Key findings\n- 80% activity (Results, p. 4)');
 f.press(f.byText('Make summary'));await settle(20);
 const card=f.panel().querySelector('.sc-ra-summary'),body=card.querySelector(':scope > .sc-ra-md'),note=card.querySelector(':scope > .sc-ra-note');
 const entry=()=>Object.values(f.sessionOf().data.summary)[0],edit=f.byText('Edit the summary',card);
 assert.equal(edit.hidden,false);assert.equal(edit.getAttribute('data-writes'),'cache','what is kept is changed by it');
 assert.equal(body.hasAttribute('title'),false,'as the AI made it: nothing to say');assert.doesNotMatch(note.textContent,/Edited by you/);
 const open=async()=>{f.press(f.byText('Edit the summary',card));await settle();return card.querySelector('.sc-ra-edit[data-edit="summary"] .sc-ra-edit-box');};
 let box=await open();
 assert.equal(box.getAttribute('contenteditable'),'true','an editable <div>, which Zotero\'s keys leave alone');assert.equal(box.getAttribute('aria-label'),'Edit the summary');
 assert.equal(box.textContent,'## Summary\nIt works.\n## Key findings\n- 80% activity (Results, p. 4)','the words as they are kept');
 assert.equal(body.hidden,true,'the box in their place');
 for(const name of ['Copy summary','Add to memo','Save as a child note','Edit the summary','Regenerate'])assert.equal(f.byText(name,card).hidden,true,name);
 assert.match(card.querySelector('.sc-ra-edit .sc-ra-hint').textContent,/^(Ctrl|⌘)\+Enter saves · Esc cancels$/);
 typed(f,box,'Changed, then let go.');f.press(f.byText('Cancel',card));await settle();
 assert.equal(card.querySelector('.sc-ra-edit'),null);assert.equal(body.hidden,false);assert.match(body.textContent,/It works\./);assert.equal(entry().editedAt,undefined);
 box=await open();typed(f,box,'Also let go.');keyOn(f,box,'Escape');await settle();
 assert.equal(card.querySelector('.sc-ra-edit'),null,'Esc puts it back');assert.match(body.textContent,/It works\./);
 box=await open();f.press(f.byText('Save',card));await settle();
 assert.equal(card.querySelector('.sc-ra-edit'),null);assert.equal(entry().editedAt,undefined,'saved as it was opened: nothing says it was changed');
 box=await open();typed(f,box,'   ');assert.equal(f.byText('Save',card).disabled,true,'nothing to keep');
 typed(f,box,'## Summary\nIt works at 95 C.');assert.equal(f.byText('Save',card).disabled,false);
 const before=Date.now();keyOn(f,box,'Enter',{ctrlKey:true});await settle();
 assert.equal(entry().text,'## Summary\nIt works at 95 C.');assert.ok(entry().editedAt>=before);assert.equal(entry().model,'m1','who made it first is kept');
 assert.equal(card.querySelector('.sc-ra-edit'),null);assert.match(body.textContent,/It works at 95 C\./);
 assert.match(body.getAttribute('title'),STAMP);assert.equal(body.getAttribute('data-edited'),'true');
 assert.match(note.textContent,/ · Edited by you$/);assert.equal(note.getAttribute('title'),body.getAttribute('title'));
 await new Promise(r=>setTimeout(r,900));
 const saved=Object.values(JSON.parse(f.fileIO.files.get(f.folder+'1-ATT.state.json')).summary)[0];
 assert.equal(saved.text,'## Summary\nIt works at 95 C.');assert.equal(saved.editedAt,entry().editedAt);
 // A question asked afterwards is asked with the reader's words.
 f.aiReplies.push('Yes.');typeText(f,'Does it?');f.press(f.byText('Send'));await settle(30);
 assert.match(JSON.stringify(aiBodies(f).at(-1)),/It works at 95 C\./);
 const n=aiBodies(f).length;
 f.press(f.byText('Regenerate',card));await settle(20);
 assert.equal(aiBodies(f).length,n,'the first press only says what it would replace');
 assert.match(f.panel().querySelector('.sc-ra-status').textContent,/You edited this\. Press again/);
 f.aiReplies.push('## Summary\nMade again.');f.press(f.byText('Regenerate',card));await settle(20);
 assert.equal(aiBodies(f).length,n+1);assert.match(body.textContent,/Made again\./);
 assert.equal(body.hasAttribute('title'),false,'the AI\'s words again');assert.doesNotMatch(note.textContent,/Edited by you/);
 f.aiReplies.push('## Summary\nOnce more.');f.press(f.byText('Regenerate',card));await settle(20);
 assert.equal(aiBodies(f).length,n+2,'not changed by hand: one press, as before');
 f.stop();
});

test('the 3-line summary and the keyword glossary are corrected by hand the same way, edited as they read: three numbered lines, and "term — meaning" lines',async()=>{
 const f=fixture();await f.open();
 const pane=paneOf(f,'ask'),sec=id=>pane.querySelector(`:scope > [data-section="${id}"]`),fold=id=>sec(id).querySelector('.sc-ra-fold-btn');
 f.aiReplies.push('1. What limits PCR speed?\n2. A polymerase was evolved by self-replication.\n3. Variant M7 keeps 80% activity at 95 C.');
 f.press(fold('tldr'));await settle(80);
 const tldr=sec('tldr');
 assert.equal(f.byText('Edit the 3-line summary',tldr).getAttribute('data-writes'),'cache');
 f.press(f.byText('Edit the 3-line summary',tldr));await settle();
 const box=tldr.querySelector('.sc-ra-edit[data-edit="tldr"] .sc-ra-edit-box');
 assert.equal(box.textContent,'1. What limits PCR speed?\n2. A polymerase was evolved by self-replication.\n3. Variant M7 keeps 80% activity at 95 C.');
 assert.equal(tldr.querySelector('.sc-st-brief-body').hidden,true);
 typed(f,box,'1. What limits PCR speed?\n2. A polymerase evolved itself.\n3. M7 keeps 80% at 95 C.');
 f.press(f.byText('Save',tldr));await settle();
 assert.deepEqual([...tldr.querySelectorAll('.sc-st-lines li')].map(li=>li.textContent.trim()),['What limits PCR speed?','A polymerase evolved itself.','M7 keeps 80% at 95 C.']);
 const kept=f.sessionOf().data.brief.tldr.English;assert.ok(kept.editedAt);assert.equal(kept.model,'m1','who made it first is kept');
 assert.match(tldr.querySelector('.sc-st-brief-body').getAttribute('title'),STAMP);
 assert.match(tldr.querySelector('.sc-ra-note').textContent,/^m1 · .+ · Edited by you$/);
 f.press(f.byText('Copy the 3-line summary',pane));await settle(5);assert.match(f.copied.at(-1),/A polymerase evolved itself/,'the copy is of the reader\'s words');
 f.aiReplies.push('- **PCR** — polymerase chain reaction\n- **Thermostable** — keeps working when hot');
 f.press(fold('keys'));await settle(80);
 const keys=sec('keys');
 f.press(f.byText('Edit the keyword glossary',keys));await settle();
 const kbox=keys.querySelector('.sc-ra-edit[data-edit="keys"] .sc-ra-edit-box');
 assert.equal(kbox.textContent,'PCR — polymerase chain reaction\nThermostable — keeps working when hot','a term and its meaning on each line, without the markdown');
 typed(f,kbox,'PCR — the polymerase chain reaction\nThermostable — keeps working when hot\nM7 — the variant the paper evolved');
 f.press(f.byText('Save',keys));await settle();
 assert.deepEqual([...keys.querySelectorAll('.sc-st-terms dt')].map(n=>n.textContent),['PCR','Thermostable','M7']);
 assert.equal(keys.querySelector('.sc-st-terms dd').textContent,'the polymerase chain reaction');
 assert.match(keys.querySelector('.sc-st-brief-body').getAttribute('title'),STAMP);
 assert.deepEqual(ReaderAssist.unmarkedButtons(f.panel()),[]);
 const n=aiBodies(f).length;
 f.press(f.byText('Regenerate the keyword glossary',keys));await settle(20);assert.equal(aiBodies(f).length,n,'a second press first');
 f.aiReplies.push('- **PCR** — again');f.press(f.byText('Regenerate the keyword glossary',keys));await settle(80);
 assert.equal(aiBodies(f).length,n+1);assert.equal(keys.querySelector('.sc-st-brief-body').hasAttribute('title'),false);
 assert.match(tldr.querySelector('.sc-st-brief-body').getAttribute('title'),STAMP,'the other row keeps its mark');
 f.stop();
});

test('with keys reaching the reader\'s document first, as they do in Zotero: Esc in the box puts the words back, Ctrl+Enter keeps them, and Esc while picking ends the picking with nothing deleted',async()=>{
 await withCapture(async()=>{
  const f=fixture();await f.open();
  f.aiReplies.push('## Summary\nIt works.');f.press(f.byText('Make summary'));await settle(20);
  const card=f.panel().querySelector('.sc-ra-summary'),body=card.querySelector(':scope > .sc-ra-md');
  const open=async()=>{f.press(f.byText('Edit the summary',card));await settle();return card.querySelector('.sc-ra-edit-box');};
  let box=await open();typed(f,box,'Let go.');keyOn(f,box,'Escape');await settle();
  assert.equal(card.querySelector('.sc-ra-edit'),null);assert.match(body.textContent,/It works\./);
  box=await open();typed(f,box,'## Summary\nKept.');keyOn(f,box,'Enter',{ctrlKey:true});await settle();
  assert.equal(card.querySelector('.sc-ra-edit'),null);assert.match(body.textContent,/Kept\./);assert.match(body.getAttribute('title'),STAMP);
  f.aiReplies.push('One.');typeText(f,'First?');f.press(f.byText('Send'));await settle(30);
  const pane=paneOf(f,'ask');f.press(f.byText('Select and delete',pane));await settle();
  f.press(pane.querySelector('.sc-ra-selmark'));await settle();
  keyOn(f,f.doc.body,'Escape');await settle();
  assert.equal(f.panel().querySelector('.sc-ra-selbar').hidden,true);assert.equal(pane.querySelector('.sc-ra-selgroup'),null);
  assert.deepEqual(f.sessionOf().data.chat.map(m=>m.content),['First?','One.']);
  f.stop();
 });
});

test('the other mouse button on a figure named in the text opens nothing, and the full-screen figure zooms as far as the wheel or the fingers went',async()=>{
 const page={title:'Films',abstract:'Summary.',sections:[{heading:'Results',level:1,page:2,kind:'body',paragraphs:[para(2,'As shown in Fig. 1.')]}],
  captions:[{kind:'figure',label:'Figure 1',text:'Figure 1 | A film.',page:9}],references:[],footnotes:[],skipped:{headers:[],footers:[],pageNumbers:[],equations:[],tables:[],other:[]},stats:{pages:12}};
 const f=fixture({structured:page});Object.defineProperty(f.doc.documentElement,'clientWidth',{value:1600,configurable:true});
 await f.sync();const s=f.sessionOf();await s.figuresPromise;await f.service.diagnose(f.reader,{fresh:false}).drawLinks();
 const link=f.viewDoc.createElement('div');link.setAttribute('data-sc-ra-fig','1');link.setAttribute('data-sc-ra-fig-id','main:1');f.viewDoc.querySelector('.page[data-page-number="1"]').appendChild(link);
 const send=(node,type,more={})=>{const event=Object.assign(new ((node.defaultView||node.ownerDocument.defaultView).Event)(type,{bubbles:true,cancelable:true}),more);node.dispatchEvent(event);return event;};
 // Windows opens the menu of the page after the button has come up: the press is not the link's.
 const right=send(link,'pointerup',{button:2});await settle(15);
 assert.equal(!!s.figOpen,false);assert.equal(right.defaultPrevented,false,'left to Zotero, whose menu it opens');
 // On a Mac, Ctrl with a click is that button; elsewhere Ctrl opens the full-screen figure.
 f.Z.isMac=true;send(link,'pointerup',{button:0,ctrlKey:true});await settle(15);assert.equal(!!f.doc.querySelector('.sc-lb')&&!f.doc.querySelector('.sc-lb').hidden,false);
 f.Z.isMac=false;send(link,'pointerup',{button:0,ctrlKey:true});await settle(15);
 const box=f.doc.querySelector('.sc-lb'),stage=box.querySelector('.sc-lb-stage');assert.equal(box.hidden,false);assert.equal(s.lbZoom,1);
 // One notch of a wheel, as Zotero tells it: three lines.
 send(stage,'wheel',{deltaMode:1,deltaY:-3});assert.equal(s.lbZoom,1.25);send(stage,'wheel',{deltaMode:1,deltaY:3});assert.equal(s.lbZoom,1);
 // A flick of a trackpad is many small events: it does not run to the end of the zoom, and a swipe to the side does nothing.
 for(let i=0;i<30;i++)send(stage,'wheel',{deltaMode:0,deltaY:-10,deltaX:0});assert.ok(s.lbZoom>1.5&&s.lbZoom<2.2,String(s.lbZoom));
 const at=s.lbZoom;send(stage,'wheel',{deltaMode:0,deltaY:1,deltaX:-60});assert.equal(s.lbZoom,at);
 // A slow pinch is felt from its first event, and the buttons go back to round numbers from wherever it ended.
 send(stage,'wheel',{deltaMode:0,deltaY:-1,ctrlKey:true});assert.ok(s.lbZoom>at);
 send(f.doc,'keydown',{key:'+'});assert.ok(Math.abs(s.lbZoom*20-Math.round(s.lbZoom*20))<1e-9,String(s.lbZoom));
 f.stop();
});
test('a PDF in a window of its own has the bridge\'s voices with Zotero\'s main window closed, as a Mac allows',async()=>{
 const f=fixture({bridge:true});f.Z.getMainWindow=()=>null;await f.open();
 f.press([...f.panel().querySelectorAll('button')].find(b=>/듣기|Listen/.test(b.textContent)&&b.getAttribute('role')==='tab')||f.panel().querySelector('[data-tab="listen"]'));await settle(20);
 const names=[...f.panel().querySelectorAll('.sc-ra-menu-item,[role="option"],option')].map(n=>n.textContent),s=f.sessionOf();
 assert.ok(names.some(name=>/Supertonic 3/.test(name))||(s.engine&&s.engine.voices().some(v=>/Supertonic 3/.test(v.name))),'its voices are found through the reader\'s own window');
 f.stop();
});
/* Less held at once. */
test('a paper read for the first time asks pdf.js for a page\'s drawing list only when the page brings a new font, and Zotero gets a turn while the text is put together',async()=>{
 const f=fixture({structCache:false}),fonts={f1:'Times',f2:'Times-Italic',f3:'Helvetica-Bold'},known=new Set(),lists=[];
 const commonObjs={has:id=>known.has(id),get:id=>({name:fonts[id],bold:/Bold/.test(fonts[id])})},used=p=>p===4?['f1','f3']:['f1','f2'];
 const line=(str,y,fontName)=>({str,dir:'ltr',transform:[10,0,0,10,72,y],width:str.length*5,height:10,fontName,hasEOL:true});
 f.reader._internalReader._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:{numPages:6,getPage:async p=>({view:[0,0,612,792],rotate:0,commonObjs,
  getOperatorList:async()=>{lists.push(p);for(const id of used(p))known.add(id);return {};},
  getTextContent:async()=>({items:used(p).map((id,i)=>line(`Page ${p} tells how variant M${i} kept its activity after a long heating.`,700-i*12,id)),styles:Object.fromEntries(used(p).map(id=>[id,{fontFamily:'serif'}]))})})}};
 const PT=globalThis.StyleCustomPaperText,whole=PT.structure.steps,named=[],fromPdf=PT.pageFromPdfjs;let turns=0,most=0,since=0;
 // The extraction as a book makes it: long, in steps.
 PT.structure.steps=function*(input){for(let i=0;i<12;i++){for(const end=Date.now()+5;Date.now()<end;);since++;most=Math.max(most,since);yield;}return yield* whole(input);};
 PT.pageFromPdfjs=(i,vp,content,opts)=>{named[i]=Object.values(opts.fonts).map(x=>x.name).join();return fromPdf(i,vp,content,opts);};
 const beat=setInterval(()=>{turns++;since=0;},1);
 try{
  await f.open();f.press(f.byText('Read body only'));
  for(let i=0;i<60&&!f.fileIO.files.has(f.folder+'1-ATT.struct.json');i++)await new Promise(r=>setTimeout(r,25));
  assert.deepEqual(lists,[1,4],'the first page, and the one with a heading font of its own');
  assert.equal(named[1],'Times,Times-Italic','a page that was not asked still has its fonts\' names');assert.equal(named[3],'Times,Helvetica-Bold');
  assert.ok(turns>=3&&most<=4,`no more than a few steps in one go: ${turns} turns, ${most} steps`);
  const kept=JSON.parse(f.fileIO.files.get(f.folder+'1-ATT.struct.json'));
  assert.equal(kept.fallback,false);assert.equal(kept.structured.stats.pages,6);
 }finally{clearInterval(beat);PT.structure.steps=whole;PT.pageFromPdfjs=fromPdf;f.stop();}
});
test('a tab closed while its paper is being put together leaves nothing behind',async()=>{
 const f=fixture({structCache:false}),PT=globalThis.StyleCustomPaperText,whole=PT.structure.steps;let steps=0;
 f.reader._internalReader._primaryView._iframeWindow.PDFViewerApplication={pdfDocument:pdfWithText(6,'Old')};
 PT.structure.steps=function*(){for(;;){for(const end=Date.now()+9;Date.now()<end;);steps++;yield;}};
 try{
  await f.open();f.press(f.byText('Read body only'));
  for(let i=0;i<60&&steps<3;i++)await new Promise(r=>setTimeout(r,10));
  assert.ok(steps>=3);f.stop();await new Promise(r=>setTimeout(r,40));
  const had=steps;await new Promise(r=>setTimeout(r,40));assert.equal(steps,had,'the work ends with the tab');
  assert.equal(f.fileIO.files.has(f.folder+'1-ATT.struct.json'),false);
 }finally{PT.structure.steps=whole;}
});
test('an answer being written draws its own words again and leaves the conversation above it as it stands',async()=>{
 const f=fixture();await f.open();
 f.aiReplies.push('The first answer (Methods, p. 3).');typeText(f,'First?');f.press(f.byText('Send'));await settle(30);
 const list=f.panel().querySelector('.sc-ra-chat'),bubbles=()=>[...list.querySelectorAll('.sc-ra-msg')];
 const hold={};f.aiReplies.push(sse(['It survives **heat**.\n',' As shown (Results, p. 4).\nFOLLOW-UPS: Why? | How?'],{hold}));
 typeText(f,'Second?');f.press(f.byText('Send'));await settle(30);
 const stood=bubbles(),copy=stood[1].querySelector('button[title="Copy answer"]');assert.equal(stood.length,4);assert.ok(copy);
 await new Promise(r=>setTimeout(r,160));
 assert.match(stood[3].textContent,/It survives heat\./,'the words came into the bubble that was there');
 assert.deepEqual(bubbles().map((b,i)=>b===stood[i]),[true,true,true,true]);
 assert.equal(stood[1].querySelector('button[title="Copy answer"]'),copy,'a button above is the one the pointer rests on');
 hold.release();await settle(30);
 const last=bubbles()[3];assert.match(last.textContent,/As shown/);assert.doesNotMatch(last.textContent,/FOLLOW/);
 assert.equal(last.querySelectorAll('.sc-ra-followups button').length,2,'the end draws the whole, with what goes under an answer');
 f.stop();
});
test('the answer card does the same: what was said before stays while the next answer is written',async()=>{
 const f=fixture();await f.sync();const made=popupFor(f);
 f.aiReplies.push('The first answer (Methods, p. 3).');doKind(f,made,'explain');await settle(40);
 const card=cardOf(f),answers=()=>[...card.querySelectorAll('.sc-ra-inline-answer')];assert.equal(answers().length,1);
 const hold={};f.aiReplies.push(sse(['It survives heat (Results, p. 4).\n','Then it folds again.'],{hold}));
 typeInCard(f,'And then?');f.press(card.querySelector('.sc-ra-inline-send')||f.byText('Send',card));await settle(40);
 const stood=answers();assert.equal(stood.length,2);
 await new Promise(r=>setTimeout(r,160));
 assert.match(stood[1].textContent,/It survives heat/);assert.deepEqual(answers().map((b,i)=>b===stood[i]),[true,true]);
 const cite=stood[1].querySelector('.sc-ra-cite');assert.equal(cite.getAttribute('data-page'),'4');
 assert.equal(cite.getAttribute('tabindex'),'-1','reached with the arrow keys like the rest of the card');
 hold.release();await settle(40);
 assert.match(answers()[1].textContent,/Then it folds again\./);assert.ok(answers()[1].querySelector('.sc-ra-msg-actions'),'its buttons come with its end');
 f.stop();
});
test('an answer that gets shorter for a moment leaves the panel and the card where the reader has them, and a scroll under way is not written over',async()=>{
 /* A scroller as a browser keeps one: its range follows what it holds, and a place past the end slips back to it. */
 const scroller=(node,filler=null)=>{let top=0,writes=0,extra=0,full=0;const range=()=>node.textContent.length+extra,settle_=()=>{top=Math.min(top,range());return top;};
  Object.defineProperty(node,'scrollTop',{configurable:true,get:settle_,set(v){writes++;top=v;settle_();}});
  // The room under a short answer (fitChatRoom) is measured first, which is when the place slips, and then made as tall as what is missing.
  if(filler)Object.defineProperty(filler,'hidden',{configurable:true,get:()=>!(extra>0),set(){settle_();extra=Math.max(0,full-node.textContent.length);}});
  return {end(){full=range();top=full;return top;},put(v){top=v;},get top(){return settle_();},written(){const n=writes;writes=0;return n;}};};
 // An answer handed over a few words at a time, each when the test says so.
 const steps={};const slow=options=>{const fns=[];const xhr={readyState:3,responseText:'',getResponseHeader:()=>'text/event-stream',addEventListener:(n,fn)=>{if(n==='progress')fns.push(fn);}};options.requestObserver(xhr);
  steps.say=async text=>{xhr.responseText+=`data: ${JSON.stringify({choices:[{delta:{content:text}}]})}\n\n`;for(const fn of fns)fn();await new Promise(r=>setTimeout(r,130));};
  return new Promise(resolve=>{steps.end=()=>{xhr.responseText+='data: [DONE]\n\n';resolve({status:200,responseText:xhr.responseText,getResponseHeader:()=>'text/event-stream'});};});};
 const f=fixture();await f.open();f.aiReplies.push(slow);typeText(f,'Then?');f.press(f.byText('Send'));await settle(30);
 await steps.say('It survives heat for an hour (Results, p. 4).');await steps.say('\nFO');
 const answer=()=>[...f.panel().querySelectorAll('.sc-ra-msg')].at(-1).querySelector('.sc-ra-md');assert.match(answer().textContent,/FO$/);
 const ui=f.sessionOf().ui,view=scroller(ui.body,ui.chatRoom),at=view.end();
 // The line that starts the follow-up questions is taken back out.
 const was=answer().textContent.length;await steps.say('LLOW-UPS: ');assert.ok(answer().textContent.length<was);
 assert.equal(view.top,at,'the words above stay where they were read');
 view.put(12);view.written();await steps.say('Why?');
 assert.equal(view.top,12);assert.equal(view.written(),0,'a place that did not move is not written: that would stop a wheel');
 steps.end();await settle(40);f.stop();
 // The same in the answer card.
 const g=fixture();await g.sync();const made=popupFor(g);g.aiReplies.push('The first answer.');doKind(g,made,'explain');await settle(40);
 g.aiReplies.push(slow);typeInCard(g,'Then?');g.press(cardOf(g).querySelector('.sc-ra-inline-send')||g.byText('Send',cardOf(g)));await settle(40);
 await steps.say('It survives heat for an hour (Results, p. 4).');
 const card=scroller(g.sessionOf().inline.body);card.put(9);card.written();await steps.say(' It folds again.');
 assert.match(cardOf(g).textContent,/It folds again/);assert.equal(card.top,9);assert.equal(card.written(),0);
 steps.end();await settle(40);g.stop();
});
test('what a paper has saved is drawn when its panel is first opened, not with every PDF',async()=>{
 const io=memoryIO(),first=fixture({io});await first.open();
 first.aiReplies.push('The kept answer (Methods, p. 3).');typeText(first,'Kept?');first.press(first.byText('Send'));await settle(30);
 first.press(first.byText('Close panel'));await settle(30);first.stop();await settle(30);
 const f=fixture({io,runtimeState:{readerAssist:{open:false}}});await f.sync();await settle(30);
 const list=()=>f.panel().querySelectorAll('.sc-ra-msg').length;
 assert.equal(f.sessionOf().loaded,true);assert.equal(f.sessionOf().data.chat.length,2,'read, for whoever asks');
 assert.equal(list(),0,'and not drawn: nobody sees it');
 f.press(f.container.querySelector('button[data-safe="view"]'));await settle(30);
 assert.equal(list(),2);assert.match(f.panel().textContent,/The kept answer/);
 // A tab whose panel stands open when the paper's work is read draws it at once.
 f.stop();const g=fixture({io});g.sync();g.press(g.container.querySelector('button[data-safe="view"]'));await settle(40);
 if(g.panel().hidden){g.press(g.container.querySelector('button[data-safe="view"]'));await settle(40);}
 assert.equal(g.panel().querySelectorAll('.sc-ra-msg').length,2);
 g.stop();
});
test('a page pdf.js has drawn gets its links; the pages beside it are not looked at',async()=>{
 const f=fixture({structured:panelPaper()});fakeCanvases(f);const bus=panelPdf(f);await f.sync();
 const p3=pageWithText(f,3,PANEL_TEXT),p5=pageWithText(f,5,PANEL_TEXT);
 await f.service.diagnose(f.reader,{fresh:false}).drawLinks();
 const links=p=>p.querySelectorAll('[data-sc-ra-fig]').length;assert.equal(links(p3),3);assert.equal(links(p5),3);
 // Both lose their links; pdf.js says it has drawn page 3.
 for(const n of [...p3.querySelectorAll('[data-sc-ra-fig]'),...p5.querySelectorAll('[data-sc-ra-fig]')])n.remove();
 let asked=0;const layer=p5.querySelector('.textLayer'),find=p5.querySelector.bind(p5);p5.querySelector=sel=>{if(sel==='.textLayer')asked++;return find(sel);};
 for(const fn of bus.textlayerrendered)fn({pageNumber:3});
 assert.equal(links(p3),3);assert.equal(links(p5),0);assert.equal(asked,0,'page 5 is not looked at');
 for(const fn of bus.pagerendered)fn({pageNumber:5});
 assert.equal(links(p5),3,'it has its own when it is drawn');assert.ok(layer);
 // An event without its page, as an older pdf.js might send, is about every page.
 for(const n of [...p3.querySelectorAll('[data-sc-ra-fig]')])n.remove();
 for(const fn of bus.pagerendered)fn();
 assert.equal(links(p3),3);
 f.stop();
});
test('a window being resized beside a panel of the same width writes no report and walks no controls; folding the panel does both',async()=>{
 const f=fixture();let writes=0,walks=0;f.Z.DataDirectory={dir:'/data'};f.Z.File={putContentsAsync:async()=>{writes++;}};
 const wide=value=>Object.defineProperty(f.doc.documentElement,'clientWidth',{value,configurable:true});wide(1600);
 await f.open();await settle(30);
 const s=f.sessionOf(),step=()=>f.win.dispatchEvent(new f.win.Event('resize'));step();await settle(10);
 const width=s.appliedWidth;assert.ok(width>0);assert.ok(writes>=1,'its opening is in the report');writes=0;
 let reach=s.reach;assert.ok(reach);Object.defineProperty(s,'reach',{configurable:true,get:()=>reach,set(value){walks++;reach=value;}});
 for(let i=1;i<=10;i++){wide(1600-i*20);step();}
 await settle(10);
 assert.equal(s.appliedWidth,width);assert.equal(writes,0);assert.equal(walks,0);
 f.press(f.byText('Fold the panel'));await settle(10);
 assert.ok(writes>=1&&walks>=1,'which controls can be reached has changed');
 f.stop();
});
test('the time left is told from words counted once a list, also when sentences are added to it',()=>{
 const RA=globalThis.CustomStyleReadAloud;let read=0;
 const said=text=>({get text(){read++;return text;}}),list=[said('one two three'),said('four five'),said('six')];
 assert.equal(RA.remainingSeconds(list,0,1),Math.round(6/200*60));const once=read;
 for(let i=0;i<3;i++)assert.equal(RA.remainingSeconds(list,i,1),Math.round([6,3,1][i]/200*60));
 assert.equal(read,once,'the sentences are not read again as they are spoken');
 list.push(said('seven eight nine ten'));assert.equal(RA.remainingSeconds(list,2,1),Math.round(5/200*60));
 assert.equal(RA.remainingSeconds(list,9,1),0);assert.equal(RA.remainingSeconds(null,0,1),0);
});

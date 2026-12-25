import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import {parseHTML} from 'linkedom';
import I18N from '../src/i18n.js';
import Strings from '../src/strings.js';
import Assist from '../src/assist.js';
import '../src/read-aloud.js';
import '../src/paper-chat.js';
import '../src/paper-translate.js';
import '../src/paper-structure.js';
import '../src/layout-translate.js';
import ReaderAssist from '../src/reader-assist.js';
const require=createRequire(import.meta.url);
require('../src/paper-text.js');
I18N.load(Strings.en);I18N.use('en-US');

/* The translation column beside the paper, as the panel frames it (its head, its foot, its ⋯ menu, its width
   and its text size), with the real layout module and the real translator service behind it. The reader is a fake:
   one pdf.js view of a synthetic three-page paper in Zotero's structure shape. DeepL and the AI server are this
   file's fake server, which answers in memory. What the column's body shows and when a page is sent is
   layout-translate.test.mjs's part. */

const realSetTimeout=globalThis.setTimeout.bind(globalThis),realClearTimeout=globalThis.clearTimeout.bind(globalThis);
const settle=async(n=10)=>{for(let i=0;i<n;i++)await new Promise(r=>setImmediate(r));};
const sleep=ms=>new Promise(r=>realSetTimeout(r,ms));
// A wait long enough for the module's paint (a frame) and a translator's answer (some turns of the loop).
const calm=async()=>{await settle(20);await sleep(40);await settle(20);};

const line=(page,x1,y1,x2,y2)=>JSON.stringify([[0,page,x1,y1,x2,y2,4,4]]);
const run=(text,at)=>({text,anchor:{textMap:line(...at)}});
const para=(text,page,rect)=>({type:'paragraph',anchor:{pageRects:[[page,...rect]]},content:[run(text,[page,rect[0],rect[3]-10,rect[2],rect[3]])]});
const head=(text,page,y)=>({type:'heading',anchor:{pageRects:[[page,72,y,540,y+20]]},content:[run(text,[page,72,y,540,y+20])]});
const P1='Contact electrification moves charge between two surfaces that touch and separate.';
const P2='A dry nitrogen atmosphere removed most of the effect.';
const P3='Films were pressed together at 10 N and separated at 1 mm/s.';
const P4='Each condition was repeated on twelve fresh pairs.';
const STRUCT={schemaVersion:'1.2.0',catalog:{pages:[0,1,2].map(i=>({viewRect:[0,0,612,792],label:String(i+1)}))},
 content:[head('Introduction',0,720),para(P1,0,[72,560,540,700]),para(P2,0,[72,420,540,550]),head('Methods',1,720),para(P3,1,[72,500,540,700]),para(P4,2,[72,500,540,720])]};

function fakeBus(){const h=new Map();return {on(n,f){if(!h.has(n))h.set(n,[]);h.get(n).push(f);},off(n,f){const l=h.get(n)||[],i=l.indexOf(f);if(i>=0)l.splice(i,1);},emit(n,e){for(const f of [...(h.get(n)||[])])f(e);}};}
/* One pdf.js view: the pages one under the other in a scroll container. */
function fakeView(pages=3){
 const dom=parseHTML('<!DOCTYPE html><html><head></head><body><div id="viewerContainer"><div id="viewer" class="pdfViewer"></div></div></body></html>');
 const doc=dom.document,container=doc.getElementById('viewerContainer'),viewer=doc.getElementById('viewer'),bus=fakeBus();let top=0;
 Object.defineProperties(container,{scrollTop:{configurable:true,get:()=>top,set:v=>{top=Number(v)||0;}},clientHeight:{configurable:true,get:()=>900},clientWidth:{configurable:true,get:()=>700},scrollHeight:{configurable:true,get:()=>pages*802},scrollWidth:{configurable:true,get:()=>700}});
 const list=[];
 for(let i=0;i<pages;i++){
  const div=doc.createElement('div');div.setAttribute('class','page');div.setAttribute('data-page-number',String(i+1));
  Object.defineProperties(div,{offsetTop:{configurable:true,get:()=>i*802},offsetLeft:{configurable:true,get:()=>0},clientTop:{configurable:true,get:()=>0},clientLeft:{configurable:true,get:()=>0},clientWidth:{configurable:true,get:()=>612},clientHeight:{configurable:true,get:()=>792}});
  viewer.appendChild(div);list.push({id:i+1,div,viewport:{width:612,height:792,transform:[1,0,0,-1,0,792]}});
 }
 const pv={_pages:list,container,scrollMode:0,pagesPromise:Promise.resolve(),currentScale:1,currentPageNumber:1,pagesCount:pages};
 const win={document:doc,PDFViewerApplication:{eventBus:bus,pdfViewer:pv,pdfDocument:{numPages:pages}},setTimeout:realSetTimeout,clearTimeout:realClearTimeout};
 return {doc,win,pv,bus,view:{_iframeWindow:win,initializedPromise:Promise.resolve(),_iframe:null}};
}

function fixture({prefs={},sdt=true,width=1440}={}){
 const {document:doc,window:win}=parseHTML('<html><head></head><body><div id="split-view"></div></body></html>');
 const define=(name,value)=>Object.defineProperty(win,name,{value,configurable:true,writable:true});
 define('setTimeout',realSetTimeout);define('clearTimeout',realClearTimeout);define('navigator',{platform:'MacIntel'});
 define('getComputedStyle',()=>({fontSize:'13px',color:'rgb(30,30,30)',backgroundColor:'rgb(255,255,255)',display:'block',visibility:'visible',overflowX:'visible',colorScheme:'',getPropertyValue:()=>''}));
 let docWidth=width;Object.defineProperty(doc.documentElement,'clientWidth',{configurable:true,get:()=>docWidth});
 if(doc.defaultView!==win)Object.defineProperty(doc,'defaultView',{configurable:true,get:()=>win});
 const fv=fakeView(3);
 const core={_state:{primaryViewStats:{pageIndex:0,pagesCount:3}},_primaryView:fv.view};
 const frame={document:doc,closed:false,setTimeout:win.setTimeout,navigator:win.navigator};
 const reader={type:'pdf',itemID:11,tabID:'t1',_window:win,_iframeWindow:frame,_internalReader:core,navigate:async()=>{}};
 const files=new Map();
 const io={files,exists:async p=>files.has(p),stat:async()=>({size:1000,lastModified:5}),readUTF8:async p=>files.get(p),writeUTF8:async(p,t)=>{files.set(p,t);},makeDirectory:async()=>{},remove:async p=>{files.delete(p);}};
 const attachment={id:11,key:'ATT',libraryID:1,parentID:10,getFilePathAsync:async()=>'/lib/ATT.pdf',getAnnotations:()=>[],isEditable:()=>true};
 const parent={id:10,key:'ITEM',libraryID:1,isRegularItem:()=>true,getField:k=>({title:'Contact electrification of polymer films'}[k]||''),getCreators:()=>[],getTags:()=>[]};
 const requests=[],copied=[],notes=[];
 const http={deepl:null,ai:null,async request(method,url,options){
  const body=options&&typeof options.body==='string'?JSON.parse(options.body):null,req={method,url,options,body};
  requests.push(req);
  if(String(url).endsWith('reader-assist.css'))return {response:fs.readFileSync(new URL('../content/reader-assist.css',import.meta.url),'utf8'),status:200};
  if(/deepl\.com/.test(url)){
   const own=http.deepl?http.deepl(req):null;if(own)return own;
   if(method==='GET')return {status:200,response:{character_count:100,character_limit:500000}};
   // Each text back with the language it was asked for in front: KO:…, DE:…
   return {status:200,response:{translations:body.text.map(x=>({text:body.target_lang+':'+x,detected_source_language:'EN'}))}};
  }
  const own=http.ai?http.ai(req):null;if(own)return own;
  // The AI translates a batch as a JSON list and one paragraph as its text; its answers name the model.
  const sys=String(body&&body.messages&&body.messages[0]&&body.messages[0].content||''),user=String(body&&body.messages&&body.messages[1]&&body.messages[1].content||'');
  const tag='AI('+(body&&body.model)+'):';
  const content=/^Translate each numbered paragraph/.test(sys)?JSON.stringify(JSON.parse(user).map(p=>tag+p.text)):/^Translate the supplied paragraph/.test(sys)?tag+user:'AI answer.';
  return {status:200,response:{choices:[{message:{content}}]},responseText:JSON.stringify({choices:[{message:{content}}]}),getResponseHeader:()=>'application/json'};
 }};
 const allPrefs={aiEndpoint:'https://example.org/v1/chat/completions',aiModel:'m1',aiKey:'secret-key',deeplApiKey:'abc:fx',translateTarget:'KO',translateFormality:'default',...prefs};
 const settings={aiLanguage:'English',aiSummaryOnOpen:false,readAloudSpeed:100};
 const cache={};
 const Z={Items:{get:id=>id===11?attachment:id===10?parent:null},HTTP:http,Prefs:{get:()=>undefined},Utilities:{Internal:{copyTextToClipboard:t=>copied.push(t)}},DataDirectory:{dir:'/data'},
  logError(){},Reader:{_readers:[reader]},getMainWindow:()=>win,isMac:true,PDFWorker:{async getFullText(){return {text:'x'};}},
  SDT:{getReader:async()=>sdt?{materialize:async()=>STRUCT}:null}};
 const runtime={cache,dirty:false,rootURI:'file:///plugin/',io,paths:{join:(...p)=>p.join('/')},i18n:{isKorean:()=>false},t:I18N.t,
  pref:(k,d)=>allPrefs[k]??d,getSetting:k=>settings[k]??allPrefs[k],setSetting:async(k,v)=>{settings[k]=v;allPrefs[k]=v;},scheduleFlush(){},
  entry:()=>({remark:''}),addReading:async()=>{},libraryService:{async setRemark(){return {};},async createNoteHTML(id,html){notes.push({id,html});return '1';}}};
 runtime.assist=Assist.create({Zotero:Z,runtime});
 const service=ReaderAssist.create({Zotero:Z,runtime});runtime.readerAssist=service;
 const container=doc.createElement('span');doc.body.appendChild(container);
 service.mountToolbar({reader,doc,container});
 const press=node=>{node.dispatchEvent(new win.Event('click',{bubbles:true}));};
 const key=(node,name)=>{const e=new win.Event('keydown',{bubbles:true,cancelable:true});Object.defineProperty(e,'key',{value:name});node.dispatchEvent(e);return e;};
 const byText=(text,root=doc)=>[...root.querySelectorAll('button')].find(b=>b.textContent.trim()===text||b.getAttribute('aria-label')===text||b.title===text);
 const toolbar=()=>[...container.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')==='Translation');
 const col=()=>doc.querySelector('.sc-tc');
 const menuItems=()=>[...col().querySelectorAll('.sc-tc-menu > .sc-ra-menu-item')];
 const item=text=>[...col().querySelectorAll('.sc-tc-menu .sc-ra-menu-item')].find(b=>b.textContent===text);
 return {doc,win,fv,core,reader,Z,runtime,service,container,requests,copied,notes,http,allPrefs,settings,cache,press,key,byText,toolbar,col,menuItems,item,
  setWidth:w=>{docWidth=w;},
  sessionOf:()=>service.sessions()[0],
  split:()=>doc.querySelector('#split-view'),
  posts:()=>requests.filter(r=>/deepl\.com/.test(r.url)&&r.method==='POST'),
  ai:()=>requests.filter(r=>r.body&&Array.isArray(r.body.messages)),
  foot:()=>doc.querySelector('.sc-tc-line'),
  body:()=>[...doc.querySelectorAll('.sc-tc-body [data-unit]')].map(n=>n.textContent),
  // The reader's own 번역 in its toolbar: the column, and the panel with it.
  async openColumn(){service.sync(win,[reader],'t1');await settle();press(toolbar());await calm();await calm();},
  stop(){service.stop();}};
}

test('the reader\'s 번역 opens the translation column at the end of the reader with the panel: the paper ends where the column begins, both buttons say it is open, and it goes with the panel',async()=>{
 const f=fixture();
 f.service.sync(f.win,[f.reader],'t1');await settle();
 const tb=f.toolbar();
 assert.equal(tb.title,'Translate: opens this page\'s translation beside the PDF');
 assert.equal(tb.getAttribute('data-opens'),'ai','it asks a translator for the page shown, and says so');
 assert.equal(tb.getAttribute('aria-pressed'),'false');
 await f.openColumn();
 const s=f.sessionOf(),c=f.col();
 assert.equal(s.open,true,'the panel opens with it');assert.equal(s.tcOpen,true);
 assert.equal(c.hidden,false);assert.equal(c.getAttribute('aria-label'),'Translation');
 assert.equal(c.style.getPropertyValue('--sc-tc-end'),'420px','against the panel');
 assert.equal(c.style.getPropertyValue('--sc-tc-w'),'440px');
 assert.equal(f.split().style.getPropertyValue('inset-inline-end'),'860px','the paper ends where the column begins');
 assert.equal(tb.getAttribute('aria-pressed'),'true');
 assert.equal(f.doc.querySelector('.sc-ra-rail-foot').querySelectorAll('button').length,1,'the toolbar\'s 번역 is the one button for it');
 assert.deepEqual(ReaderAssist.unmarkedButtons(c),[],'every button of the column says what it does');
 // Folded to its rail, the panel keeps the column beside it.
 f.press(f.doc.querySelector('.sc-ra-rail-fold'));await settle();
 assert.equal(c.hidden,false);assert.equal(c.style.getPropertyValue('--sc-tc-end'),'48px');
 assert.equal(f.split().style.getPropertyValue('inset-inline-end'),'488px');
 f.press(f.doc.querySelector('.sc-ra-rail-fold'));await settle();
 // 번역 again: the column goes, the panel stays.
 f.press(tb);await calm();
 assert.equal(c.hidden,true);assert.equal(s.open,true);
 assert.equal(f.split().style.getPropertyValue('inset-inline-end'),'420px');
 assert.equal(tb.getAttribute('aria-pressed'),'false');
 assert.equal(f.doc.querySelectorAll('.sc-tc-body [data-unit]').length,0,'the module let the body go');
 // Opened again; closed with the panel.
 f.press(tb);await calm();
 assert.equal(c.hidden,false);assert.equal(tb.getAttribute('aria-pressed'),'true');
 f.press(f.byText('Close panel'));await calm();
 assert.equal(c.hidden,true,'closing the panel closes the column');assert.equal(s.tcOpen,false);
 assert.equal(tb.getAttribute('aria-pressed'),'false');
 assert.equal(f.split().style.getPropertyValue('inset-inline-end'),'');
 f.stop();
 assert.equal(f.doc.querySelector('.sc-tc'),null,'it leaves the page with the panel');
});

test('the column\'s head says the page of the paper\'s pages and 전체 번역 (모든 페이지 · 시작 before); its foot what is going on and the translator with DeepL\'s month; 모든 페이지 sends the rest a page at a time',async()=>{
 const f=fixture();
 await f.openColumn();
 const c=f.col(),all=c.querySelector('.sc-tc-all');
 assert.equal(c.querySelector('.sc-tc-page').textContent,'1 / 3');
 assert.equal(all.querySelector('.sc-tc-all-name').textContent,'Translate all');assert.equal(all.querySelector('.sc-tc-all-go').hidden,true,'중지 only while it runs');
 assert.equal(all.getAttribute('aria-label'),'Translate all pages');assert.equal(all.getAttribute('data-opens'),'ai');assert.equal(all.getAttribute('aria-pressed'),'false');
 assert.equal(f.posts().length,1,'the page shown is sent as the column opens');
 assert.deepEqual(f.posts()[0].body.text,['Introduction',P1,P2],'its paragraphs in reading order, the heading too');
 assert.equal(f.posts()[0].url,'https://api-free.deepl.com/v2/translate');
 assert.deepEqual(f.body(),['KO:Introduction','KO:'+P1,'KO:'+P2]);
 assert.match(f.foot().textContent,/^Translated · DeepL Free · Used this month \(characters\): [\d,]+ \/ 500,000$/);
 assert.equal(f.foot().getAttribute('data-error'),'false');
 const size=c.querySelector('.sc-tc-tools button');
 assert.equal(size.getAttribute('aria-label'),'Text size: Medium');
 f.press(all);await calm();await calm();
 assert.deepEqual(f.posts().slice(1).map(p=>p.body.text),[['Methods',P3],[P4]],'the two pages left, a request each');
 assert.equal(all.getAttribute('aria-pressed'),'false','done: 모든 페이지 is over');
 assert.equal(c.querySelector('.sc-tc-page').textContent,'1 / 3','the page shown stays the reader\'s');
 // A page turned in the reader is shown, from what is kept: nothing is sent again.
 f.fv.pv.currentPageNumber=2;f.fv.bus.emit('pagechanging',{pageNumber:2});await calm();
 assert.equal(c.querySelector('.sc-tc-page').textContent,'2 / 3');
 assert.deepEqual(f.body(),['KO:Methods','KO:'+P3]);
 assert.equal(f.posts().length,3);
 f.stop();
});

test('⋯ holds what the 번역 tab held, once each, marked for what it does: the language (Automatic first), 머문 쪽 자동 번역, 그림·표 캡션 맨 위로, 이 쪽 복사, 노트로 저장 and DeepL\'s own count (원문 배치 is the head\'s)',async()=>{
 const f=fixture();
 await f.openColumn();
 const c=f.col(),more=c.querySelector('.sc-tc-tools [aria-haspopup="menu"]');
 assert.equal(more.getAttribute('aria-label'),'Translation settings and saving');assert.equal(more.getAttribute('data-safe'),'view');
 f.press(more);await settle();
 assert.equal(more.getAttribute('aria-expanded'),'true');
 assert.deepEqual(f.menuItems().map(b=>b.textContent),['Translate into: 한국어','Translate the page I stay on','Figure and table captions first','Copy this page','Save as note','Check DeepL usage']);
 assert.deepEqual(f.menuItems().map(b=>b.getAttribute('data-safe')?'view':b.getAttribute('data-opens')?'opens:'+b.getAttribute('data-opens'):'writes:'+b.getAttribute('data-writes')),
  ['view','opens:ai','view','view','writes:note','opens:network']);
 assert.deepEqual(ReaderAssist.unmarkedButtons(c),[]);
 const auto=f.item('Translate the page I stay on');
 assert.equal(auto.getAttribute('role'),'menuitemcheckbox');assert.equal(auto.getAttribute('aria-checked'),'true','on unless turned off');
 // The languages unfold in place, the menu open for the choice: Automatic first, naming what it is now.
 const langs=c.querySelector('.sc-tc-menu-langs');assert.equal(langs.hidden,true);
 f.press(f.item('Translate into: 한국어'));await settle();
 assert.equal(langs.hidden,false);assert.equal(c.querySelector('.sc-tc-menu').hidden,false);
 const choices=[...langs.querySelectorAll('.sc-ra-menu-item')];
 assert.match(choices[0].textContent,/^Automatic \(/);assert.equal(choices[0].getAttribute('aria-checked'),'false');
 assert.equal(choices.find(b=>b.textContent==='한국어').getAttribute('aria-checked'),'true');
 assert.ok(choices.every(b=>b.getAttribute('role')==='menuitemradio'));
 f.press(choices.find(b=>b.textContent==='Deutsch'));await calm();await calm();
 assert.equal(c.querySelector('.sc-tc-menu').hidden,true,'a choice closes the menu');
 assert.equal(f.settings.translateTarget,'DE');
 assert.equal(f.posts().at(-1).body.target_lang,'DE','the page is translated again into that language');
 assert.deepEqual(f.body(),['DE:Introduction','DE:'+P1,'DE:'+P2]);
 assert.match(f.foot().textContent,/^Translate into: Deutsch · /,'and the foot says so');
 // 이 쪽 복사: each original over its translation.
 f.press(more);await settle();f.press(f.item('Copy this page'));await calm();
 assert.equal(f.copied.at(-1),['Introduction','DE:Introduction',P1,'DE:'+P1,P2,'DE:'+P2].join('\n\n'));
 assert.match(f.foot().textContent,/^Copied\. · /);
 // 노트로 저장: what is translated in the language shown, under its heading.
 f.press(more);await settle();f.press(f.item('Save as note'));await calm();
 assert.equal(f.notes.length,1);assert.equal(f.notes[0].id,10,'a child note of the paper');
 assert.ok(f.notes[0].html.includes('DE:'+P1)&&f.notes[0].html.includes(P1));
 assert.ok(!f.notes[0].html.includes('KO:'),'the other language\'s translations are not in it');
 assert.match(f.foot().textContent,/^Saved to a note, original and translation\. Paragraphs: 3\./);
 // DeepL's own count, asked for.
 const before=f.requests.filter(r=>r.method==='GET'&&/deepl/.test(r.url)).length;
 f.press(more);await settle();f.press(f.item('Check DeepL usage'));await calm();
 assert.equal(f.requests.filter(r=>r.method==='GET'&&/deepl/.test(r.url)).length,before+1);
 assert.match(f.foot().textContent,/^DeepL usage \(characters\): 100 \/ 500,000/);
 // 머문 쪽 자동 번역 off: kept for the next paper, and said.
 f.press(more);await settle();f.press(f.item('Translate the page I stay on'));await calm();
 assert.equal(f.cache.readerAssist.tc.auto,false);
 assert.match(f.foot().textContent,/^A page is translated when you press Translate this page\./);
 f.press(more);await settle();
 assert.equal(f.item('Translate the page I stay on').getAttribute('aria-checked'),'false');
 // 그림·표 캡션 맨 위로: off until turned on, kept for the next paper, and said.
 const caps=f.item('Figure and table captions first');
 assert.equal(caps.getAttribute('role'),'menuitemcheckbox');assert.equal(caps.getAttribute('aria-checked'),'false');
 f.press(caps);await calm();
 assert.equal(f.cache.readerAssist.tc.captions,true);
 assert.match(f.foot().textContent,/^Every page shows its figure and table captions first\./);
 f.press(more);await settle();
 assert.equal(f.item('Figure and table captions first').getAttribute('aria-checked'),'true');
 f.press(f.item('Figure and table captions first'));await calm();
 assert.equal(f.cache.readerAssist.tc.captions,false);assert.match(f.foot().textContent,/^Captions are shown where the paper has them\./);
 f.press(more);await settle();
 // Esc closes the menu.
 f.key(f.item('Copy this page'),'Escape');await settle();
 assert.equal(c.querySelector('.sc-tc-menu').hidden,true);
 f.stop();
});

test('with the AI translating, ⋯ also holds 전문용어는 영어 그대로: on at first, a press translates the page again in the other wording, and on again it is there at once',async()=>{
 const f=fixture({prefs:{deeplApiKey:''}});
 await f.openColumn();
 const c=f.col(),more=c.querySelector('.sc-tc-tools [aria-haspopup="menu"]');
 f.press(more);await settle();
 assert.deepEqual(f.menuItems().map(b=>b.textContent),['Translate into: 한국어','Keep technical terms in English','Translate the page I stay on','Figure and table captions first','Copy this page','Save as note']);
 const terms=()=>f.item('Keep technical terms in English');
 assert.equal(terms().getAttribute('role'),'menuitemcheckbox');assert.equal(terms().getAttribute('aria-checked'),'true');
 assert.equal(terms().getAttribute('data-opens'),'ai','the page may be asked for again');
 const asked=()=>f.ai().map(r=>/technical terms/.test(r.body.messages[0].content));
 assert.deepEqual(asked(),[true]);
 f.press(terms());await calm();await calm();
 assert.equal(f.settings.translateKeepTerms,false);assert.deepEqual(asked(),[true,false],'the page once more, without the rule');
 assert.match(f.foot().textContent,/^Technical terms are translated too\./);
 f.press(more);await settle();assert.equal(terms().getAttribute('aria-checked'),'false');
 f.press(terms());await calm();await calm();
 assert.equal(f.settings.translateKeepTerms,true);assert.deepEqual(asked(),[true,false],'kept: nothing is sent');
 assert.match(f.foot().textContent,/^Technical terms stay in English\./);
 // Into English there is nothing to keep.
 f.press(more);await settle();f.press(f.item('Translate into: 한국어'));await settle();
 f.press([...c.querySelectorAll('.sc-tc-menu-langs .sc-ra-menu-item')].find(b=>/^English/.test(b.textContent)));await calm();await calm();
 f.press(more);await settle();assert.equal(terms(),undefined);
 f.stop();
});

test('the right button on a paragraph of the column is about that paragraph: copied, and asked about as the translation of its page; nothing offers to translate it again',async()=>{
 const f=fixture();await f.openColumn();
 const p=[...f.col().querySelectorAll('.sc-tc-body p.sc-tc-p')][1],said='KO:'+P2;assert.equal(p.textContent,said);
 const right=node=>{node.dispatchEvent(Object.assign(new f.win.Event('contextmenu',{bubbles:true,cancelable:true}),{button:2,clientX:700,clientY:300}));return f.doc.querySelector('.sc-tm');};
 const line=id=>f.doc.querySelector('.sc-tm [data-do="'+id+'"]');
 const menu=right(p);assert.equal(menu.querySelector('.sc-tm-about').textContent,'The whole paragraph');
 assert.deepEqual([...menu.querySelectorAll('button')].map(b=>b.getAttribute('data-do')),['infographic','ask','copy','memo','note']);
 f.press(line('copy'));await settle();assert.equal(f.copied.at(-1),said);
 right(p);f.press(line('ask'));await settle();
 const bar=f.doc.querySelector('.sc-ra-askbar');assert.equal(bar.querySelector('.sc-ra-quote').textContent,'“'+said+'”');
 const input=bar.querySelector('.sc-ra-input');input.textContent='Why nitrogen?';input.dispatchEvent(new f.win.Event('input',{bubbles:true}));f.press(bar.querySelector('.sc-ra-send'));await calm();
 assert.match(f.ai().at(-1).body.messages[0].content,/SELECTED PASSAGE \(the reader selected this in the translation of p\. 1 and asks about it\):\n"KO:A dry nitrogen/);
 f.stop();
});

test('a translator that stops for good (DeepL\'s quota) is said in red in the foot, what came stays, and 다른 번역기로 이어서 carries on with the AI from what was left',async()=>{
 const f=fixture();
 f.http.deepl=req=>req.method==='POST'?{status:456,response:{message:'Quota exceeded'}}:null;
 await f.openColumn();
 const c=f.col(),next=f.byText('Continue with another translator',c);
 assert.equal(f.posts().length,1);
 assert.equal(f.foot().getAttribute('data-error'),'true');
 assert.match(f.foot().textContent,/quota|limit/i,'the reason');
 assert.ok(!/DeepL Free · Used/.test(f.foot().textContent),'nothing else beside the reason');
 assert.deepEqual(f.body(),['Introduction',P1,P2],'the originals, as they are');
 assert.ok(c.querySelector('.sc-tc-ask'),'and the way to ask for the page again');
 assert.equal(next.hidden,false);assert.equal(next.title,'Continue with AI');assert.equal(next.getAttribute('data-opens'),'ai');
 f.press(next);await calm();await calm();
 assert.equal(f.ai().length,1,'the AI is asked');
 assert.match(f.ai()[0].body.messages[0].content,/^Translate each numbered paragraph into Korean/);
 assert.deepEqual(JSON.parse(f.ai()[0].body.messages[1].content).map(p=>p.text),['Introduction',P1,P2]);
 assert.deepEqual(f.body(),['AI(m1):Introduction','AI(m1):'+P1,'AI(m1):'+P2]);
 assert.equal(f.foot().getAttribute('data-error'),'false');
 assert.equal(f.foot().textContent,'Translated · AI');
 assert.equal(next.hidden,true);
 assert.equal(f.posts().length,1,'DeepL is not asked again');
 f.stop();
});

test('an AI translation made under another model is not shown as current: the page is asked for again under the model set now',async()=>{
 const f=fixture({prefs:{deeplApiKey:''}});
 await f.openColumn();
 assert.equal(f.ai().length,1);assert.deepEqual(f.body(),['AI(m1):Introduction','AI(m1):'+P1,'AI(m1):'+P2]);
 assert.equal(f.foot().textContent,'Translated · AI');
 f.press(f.col().querySelector('.sc-tc-tools [aria-haspopup="menu"]'));await settle();
 assert.equal(f.item('Check DeepL usage'),undefined,'no DeepL, no count to check');
 f.press(f.toolbar());await calm();
 f.allPrefs.aiModel='m2';
 f.press(f.toolbar());await calm();await calm();
 assert.equal(f.ai().length,2);assert.equal(f.ai()[1].body.model,'m2');
 assert.deepEqual(f.body(),['AI(m2):Introduction','AI(m2):'+P1,'AI(m2):'+P2]);
 f.allPrefs.aiModel='m1';
 f.press(f.toolbar());await calm();f.press(f.toolbar());await calm();await calm();
 assert.equal(f.ai().length,2,'back to the first model: its translations are kept and shown');
 assert.deepEqual(f.body(),['AI(m1):Introduction','AI(m1):'+P1,'AI(m1):'+P2]);
 f.stop();
});

test('글자 크기 steps through three sizes and the start edge sets the column\'s width, both kept for every paper, within half the reader',async()=>{
 const f=fixture();
 await f.openColumn();
 const c=f.col(),size=c.querySelector('.sc-tc-tools button'),edge=c.querySelector('.sc-tc-resizer');
 assert.equal(c.style.getPropertyValue('--sc-tc-size'),'17px');
 const steps=[];
 for(let i=0;i<3;i++){f.press(size);await settle();steps.push([size.getAttribute('aria-label'),c.style.getPropertyValue('--sc-tc-size')]);}
 assert.deepEqual(steps,[['Text size: Large','19px'],['Text size: Small','15px'],['Text size: Medium','17px']]);
 assert.equal(f.cache.readerAssist.tc.size,17);
 assert.equal(edge.getAttribute('role'),'separator');assert.equal(edge.getAttribute('aria-label'),'Translation column width');
 assert.equal(edge.getAttribute('aria-valuenow'),'440');assert.equal(edge.getAttribute('aria-valuemax'),'720','half of a 1440 px reader');
 f.key(edge,'ArrowLeft');await settle();
 assert.equal(c.style.getPropertyValue('--sc-tc-w'),'464px','← widens it (its edge is on the left)');
 assert.equal(f.split().style.getPropertyValue('inset-inline-end'),'884px');
 f.key(edge,'ArrowRight');f.key(edge,'ArrowRight');await settle();
 assert.equal(c.style.getPropertyValue('--sc-tc-w'),'416px');assert.equal(f.cache.readerAssist.tc.width,416);
 for(let i=0;i<20;i++)f.key(edge,'ArrowLeft');
 await settle();
 assert.equal(c.style.getPropertyValue('--sc-tc-w'),'720px','never past half the reader');
 // A narrower window: half of it, and room for the paper beside the folded panel.
 f.setWidth(900);f.press(f.doc.querySelector('.sc-ra-rail-fold'));await settle();
 assert.equal(c.style.getPropertyValue('--sc-tc-w'),'450px');
 for(let i=0;i<20;i++)f.key(edge,'ArrowRight');
 await settle();
 assert.equal(c.style.getPropertyValue('--sc-tc-w'),'300px','never under 300 px');
 f.stop();
});

test('a paper Zotero has no structure for says so in the column, and nothing is sent',async()=>{
 const f=fixture({sdt:false});
 await f.openColumn();await calm();
 const c=f.col(),wait=c.querySelector('.sc-tc-body > .sc-tc-wait');
 assert.equal(c.hidden,false,'the column stands, to say why');
 assert.ok(wait);
 assert.equal(wait.textContent,'This PDF\'s structure cannot be read, so it cannot be translated.');
 assert.equal(wait.getAttribute('data-error'),'true');
 assert.equal(c.querySelector('.sc-tc-page').hidden,true,'no page to name');
 assert.equal(c.querySelector('.sc-tc-all').disabled,true);
 assert.match(f.foot().textContent,/^DeepL Free · Used this month/,'the foot names the translator only: the reason is said once');
 assert.equal(f.posts().length,0);assert.equal(f.ai().length,0);
 f.stop();
});

test('closing the column or the reader cancels the request under way',async()=>{
 const f=fixture();let cancelled=0;
 f.http.deepl=req=>req.method==='POST'?new Promise(r=>{req.options.cancellerReceiver(()=>{cancelled++;r({status:0,response:null});});}):null;
 await f.openColumn();
 assert.equal(f.posts().length,1);
 assert.equal(f.col().getAttribute('aria-busy'),'true');
 assert.ok(f.doc.querySelector('.sc-tc-body .sc-tc-skel'),'grey lines while it comes');
 f.press(f.toolbar());await calm();
 assert.equal(cancelled,1,'the request is cancelled');
 f.press(f.toolbar());await calm();
 assert.equal(f.posts().length,2,'opened again, the page is asked for again');
 f.service.stop();await calm();
 assert.equal(cancelled,2,'closing the reader cancels it too');
 assert.equal(f.doc.querySelector('.sc-tc'),null);
});

test('중지 in the column\'s foot stops the column\'s run only: a translation asked for in a selection\'s card goes on',async()=>{
 const f=fixture();const held=[];
 f.http.deepl=req=>req.method==='POST'?new Promise(r=>{const h={r,req,cancelled:false};req.options.cancellerReceiver(()=>{h.cancelled=true;r({status:0,response:null});});held.push(h);}):null;
 await f.openColumn();
 assert.equal(held.length,1,'the page shown is asked for');
 const stop=f.byText('Stop',f.col());assert.equal(stop.hidden,false,'중지 shows while it runs');assert.equal(stop.getAttribute('data-safe'),'view');
 // A sentence selected in the paper, translated in its card.
 const made=[];
 f.service.selectionPopup({reader:f.reader,doc:f.doc,params:{annotation:{text:P2,sortIndex:'00000|000420|00072',color:'#ffd400',position:{pageIndex:0,rects:[[72,420,540,550]]}}},append:(...n)=>made.push(...n)});
 f.press(made[0].querySelector('[data-kind="translate"]'));await calm();
 assert.equal(held.length,2,'the column and the card both ask');
 f.press(stop);await calm();
 assert.equal(held[0].cancelled,true,'the column\'s request is cancelled');assert.equal(held[1].cancelled,false,'the card\'s is not');
 assert.equal(stop.hidden,true);
 held[1].r({status:200,response:{translations:held[1].req.body.text.map(x=>({text:'[KO] '+x}))}});await calm();
 assert.match(f.doc.querySelector('.sc-ra-inline').textContent,/\[KO\] A dry nitrogen atmosphere/,'the card answers');
 f.stop();
});

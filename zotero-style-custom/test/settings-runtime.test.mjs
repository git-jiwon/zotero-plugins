import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import Runtime from '../src/runtime.js';
import Model from '../src/data.js';
import Settings from '../src/settings.js';
import {files,joiner} from './pdf-library.mjs';
import {google,reader,request,CLIENT,SECRET,WHO} from './google-server.mjs';
const settle=async()=>{for(let n=0;n<8;n++)await new Promise(resolve=>setImmediate(resolve));};
function fixture(Made=Runtime){
 const prefs=new Map([['extensions.style-custom.language','ko-KR']]),columns=new Map(),items=new Map(),clockOptions=[],errors=[];
 const Z={locale:'ko-KR',Prefs:{get:key=>prefs.get(key),set:(key,value)=>prefs.set(key,value),registerObserver:()=>1,unregisterObserver(){}},Libraries:{userLibraryID:1,get:()=>({editable:true,libraryType:'user'})},Items:{get:id=>items.get(id),getAsync:async id=>items.get(id)},Reader:{_readers:[]},ItemTreeManager:{registerColumn:option=>{columns.set(option.dataKey,option);return option.dataKey;},unregisterColumn:key=>columns.delete(key)},PreferencePanes:{register:async option=>{Z.pane=option;return 'settings';},unregister(){}},DataDirectory:{dir:'/fixture'},getMainWindow:()=>null,logError:error=>errors.push(error),debug(){}};
 const storage={read:async()=>({schema:1,items:{}}),write:async()=>{}};
 const runtime=new Made({Zotero:Z,model:Model,marquee:{attach:()=>()=>{}},reading:{attach:(_win,options)=>{clockOptions.push(options);return ()=>{};}},storage});
 const paper={id:1,key:'PAPER',libraryID:1,getField:key=>({title:'Selected paper',dateAdded:'2020-01-01',dateModified:'2020-01-02'})[key]||'',getTags:()=>[],getCreators:()=>[],isRegularItem:()=>true,isEditable:()=>true,hasChanged:()=>false};items.set(1,paper);
 return {runtime,Z,prefs,columns,items,paper,storage,clockOptions,errors,start:()=>runtime.start({id:'zotelier@git-jiwon.github.io',version:'0.8.0',rootURI:'file:///plugin/'})};
}
test('real feature settings unregister and restore columns and preferences registration includes script style and icon',async()=>{
 const f=fixture();await f.start();assert.equal(f.columns.has('if'),true);await f.runtime.setSetting('feature.IFColumn',false);assert.equal(f.columns.has('if'),false);await f.runtime.setSetting('feature.IFColumn',true);assert.equal(f.columns.has('if'),true);
 assert.ok(f.Z.pane.image.endsWith('content/icons/style-custom-small.svg'));assert.ok(f.Z.pane.scripts[0].endsWith('settings.js'));assert.ok(f.Z.pane.scripts.some(path=>path.endsWith('src/select-menu.js')),'the lists of the pane are drawn by it');assert.ok(f.Z.pane.stylesheets[0].endsWith('preferences.css'));
 await assert.rejects(f.runtime.setSetting('recordIntervalMs',777));assert.equal(f.runtime.getSetting('recordIntervalMs'),1000);await assert.rejects(f.runtime.setSetting('made-up',true));await f.runtime.stop();
});
test('typed settings reset restores real defaults and preserves provider credentials',async()=>{
 const f=fixture();await f.start();await f.runtime.setSetting('openalexApiKey','private-test-key');await f.runtime.setSetting('citationRefreshDays',30);await f.runtime.setSetting('metadataCitations',false);
 const result=await f.runtime.resetSettings('metrics');assert.equal(result.secretsPreserved,true);assert.equal(f.runtime.getSetting('openalexApiKey'),'private-test-key');assert.equal(f.runtime.getSetting('citationRefreshDays'),7);assert.equal(f.runtime.getSetting('metadataCitations'),true);await f.runtime.stop();
});
test('reading time starts at zero and live cell updates before a delayed cache save completes',async()=>{
 const f=fixture();await f.start();const {document,window}=parseHTML('<html><body></body></html>');window.ZoteroPane={itemsView:{getRow:()=>({ref:f.paper})}};let refreshes=0;f.runtime.windows.set(window,{workbench:{refreshMetrics:()=>refreshes++}});
 const cell=f.runtime.renderCell('time',0,'',{},document);document.body.appendChild(cell);assert.equal(cell.textContent,'','nothing read yet: the cell stays blank by default');let writes=0;f.storage.write=async()=>{writes++;};await f.runtime.addReading(f.paper,1,{attachmentID:9,pageIndex:0,totalPages:10});assert.equal(cell.textContent,'1s','the cell is repainted on the tick itself');assert.equal(refreshes,1);await settle();
 // A tick a second must not rewrite the whole store: the seconds are held and
 // written by the scheduled flush, or by stop().
 assert.equal(writes,0,'the tick does not write to disk');assert.equal(f.runtime.dirty,true,'but it is remembered as unsaved');
 f.runtime.cancelScheduledFlush();await f.runtime.flush();assert.equal(writes,1,'an explicit flush writes once');
 f.storage.write=async()=>{};f.runtime.windows.clear();await f.runtime.setSetting('timeFormat','clock');assert.equal(f.runtime.formatReadTime(3661),'01:01:01');await f.runtime.setSetting('timeFormat','seconds');assert.equal(f.runtime.formatReadTime(0),'','zero stays blank by default');await f.runtime.setSetting('showZeroReadTime',true);assert.equal(f.runtime.formatReadTime(0),'0초');await f.runtime.setSetting('showZeroReadTime',false);assert.equal(f.runtime.formatReadTime(0),'');await f.runtime.stop();
});
test('recording interval and idle settings reconfigure the clock while unrelated settings do not restart it',async()=>{
 const f=fixture();await f.start();const {window}=parseHTML('<html><body></body></html>');const state={};f.runtime.windows.set(window,state);f.runtime.attachMotion(window,state);assert.equal(f.clockOptions.at(-1).intervalMs,1000);assert.equal(f.clockOptions.at(-1).idleMs,60000);
 await f.runtime.setSetting('recordIntervalMs',500);await f.runtime.setSetting('idleSeconds',10);assert.equal(f.clockOptions.at(-1).intervalMs,500);assert.equal(f.clockOptions.at(-1).idleMs,10000);const n=f.clockOptions.length;await f.runtime.setSetting('panelFontSize',16);assert.equal(f.clockOptions.length,n);f.runtime.windows.clear();await f.runtime.stop();
});
test('tag display and legacy reader preference fallbacks preserve data while changing presentation',async()=>{
 const f=fixture();await f.start();f.paper.getTags=()=>[{tag:'#topic'},{tag:'Plain'},{tag:'Colored'}];f.Z.Tags={getColor:(_lib,tag)=>tag==='Colored'?{color:'#ff0000'}:null};await f.runtime.setSetting('tagDisplayMode','prefixed');assert.deepEqual(f.runtime.displayTags(f.paper).map(t=>t.tag),['#topic']);await f.runtime.setSetting('tagDisplayMode','colored');assert.deepEqual(f.runtime.displayTags(f.paper).map(t=>t.tag),['Colored']);assert.equal(f.paper.getTags().length,3);
 f.runtime.cache.readerSettings={theme:{background:'#eeeeee',foreground:'#111111'},marginAnnotations:true,marginOptions:{width:320}};assert.equal(f.runtime.getSetting('readerTheme'),'custom');assert.equal(f.runtime.getSetting('readerCustomBackground'),'#eeeeee');assert.equal(f.runtime.getSetting('marginWidth'),320);await f.runtime.setSetting('marginWidth',280);assert.equal(f.runtime.getSetting('marginWidth'),280);await f.runtime.stop();
});
test('the actual preferences pane checkbox changes actual runtime column behavior',async()=>{
 const f=fixture();await f.start();const {document,window}=parseHTML('<html><body><div id="style-custom-settings-root"></div></body></html>');Object.defineProperty(window.HTMLSelectElement.prototype,'value',{configurable:true,get(){return this._value??this.querySelector('option')?.value??'';},set(value){this._value=String(value);}});
 const pane=Settings.mount({document,runtime:f.runtime});await pane.ready;const toggle=document.querySelector('[data-setting="feature.IFColumn"] input');toggle.checked=false;toggle.dispatchEvent(new window.Event('change'));await settle();assert.equal(f.columns.has('if'),false);assert.equal(f.runtime.getSetting('feature.IFColumn'),false);pane.destroy();await f.runtime.stop();
});

test('preference observers do not reset active reading for status or marquee changes and recording toggles attach once',async()=>{
 const f=fixture(),observers=new Map();f.Z.Prefs.registerObserver=(key,fn)=>{observers.set(key,fn);return key;};const set=f.Z.Prefs.set;f.Z.Prefs.set=(key,value)=>{set(key,value);observers.get(key)?.();};await f.start();const {window}=parseHTML('<html><body></body></html>'),state={};f.runtime.windows.set(window,state);f.runtime.attachMotion(window,state);const start=f.clockOptions.length;
 await f.runtime.setSetting('autoStatus',false);await f.runtime.setSetting('scrollSpeed',250);assert.equal(f.clockOptions.length,start);f.Z.Prefs.set('extensions.style-custom.autoStatus',true);assert.equal(f.clockOptions.length,start);
 await f.runtime.setSetting('recordReading',false);assert.equal(f.clockOptions.length,start);await f.runtime.setSetting('recordReading',true);assert.equal(f.clockOptions.length,start+1);f.runtime.windows.clear();await f.runtime.stop();
});

test('relative date display leaves native sort values intact and citation retry options affect the real due calculation',async()=>{
 const f=fixture();await f.start();const {document,window}=parseHTML('<html><body></body></html>');window.ZoteroPane={itemsView:{getRow:()=>({ref:f.paper})}};await f.runtime.setSetting('dateDisplay','relative');const cell=f.runtime.renderCell('added',0,'',{},document);assert.match(cell.textContent,/일 전/);assert.equal(f.runtime.value('added',f.paper),'2020-01-01');
 const identity=f.runtime.citationTools.identity(f.runtime.citationRecord(f.paper));f.runtime.entry(f.paper).citationAttempt={status:'error',identity,checkedAt:new Date(Date.now()-10*60000).toISOString()};assert.equal(f.runtime.citationDue(f.paper),false);await f.runtime.setSetting('citationRetryMinutes',5);assert.equal(f.runtime.citationDue(f.paper),true);await f.runtime.stop();
});
test('choosing a language applies that language at once, not the one it replaces',async()=>{
 const f=fixture();await f.start();
 await f.runtime.setSetting('language','en-US');
 assert.equal(f.runtime.t('설정을 불러왔습니다.'),'Settings loaded.','English the moment English is chosen');
 await f.runtime.setSetting('language','ko-KR');
 assert.equal(f.runtime.t('설정을 불러왔습니다.'),'설정을 불러왔습니다.');
 await f.runtime.stop();
});
test('an email or server address that cannot work is refused when typed, and blank still means unset',async()=>{
 const f=fixture();await f.start();
 await assert.rejects(f.runtime.setSetting('citationEmail','not-an-email'),/이메일 형식/);
 await assert.rejects(f.runtime.setSetting('aiEndpoint','api.example.com/v1'),/https:\/\//);
 await f.runtime.setSetting('citationEmail','');await f.runtime.setSetting('aiEndpoint','https://api.example.com/v1/chat/completions');
 await f.runtime.setSetting('aiEndpoint','http://localhost:1234/v1');
 await f.runtime.stop();
});
test('the updates section says when the last check ran and why it failed, in words',async()=>{
 const f=fixture();await f.start();
 f.runtime.updater={lastResult:()=>({status:'error',at:'2026-09-27T05:02:00.000Z',message:'download failed'}),run:async()=>({status:'error',message:'download failed'})};
 assert.match(f.runtime.getSetting('updateStatus'),/실패 · download failed/);
 await assert.rejects(f.runtime.checkUpdatesNow(),/새 버전을 확인하지 못했습니다/);
 f.runtime.updater={lastResult:()=>({status:'error',at:'2026-09-27T05:02:00.000Z',message:'HTTP GET https://raw.githubusercontent.com/x failed with status code 429',busy:true}),run:async()=>({status:'error',message:'429',busy:true})};
 assert.match(f.runtime.getSetting('updateStatus'),/GitHub이 잠시 요청을 막아/);assert.doesNotMatch(f.runtime.getSetting('updateStatus'),/429|http/);
 await assert.rejects(f.runtime.checkUpdatesNow(),/GitHub이 잠시 요청을 막아.*몇 분 뒤에 다시/);
 f.runtime.updater.lastResult=()=>null;
 assert.equal(f.runtime.getSetting('updateStatus'),'아직 확인하지 않았습니다.');
 await f.runtime.stop();
});
test('resetting a category brings back defaults but keeps the server address and model the reader typed',async()=>{
 const f=fixture();await f.start();
 await f.runtime.setSetting('aiEndpoint','https://api.example.com/v1/chat/completions');await f.runtime.setSetting('aiModel','my-model');
 const result=await f.runtime.resetSettings('ai');
 assert.equal(f.runtime.getSetting('aiEndpoint'),'https://api.example.com/v1/chat/completions');
 assert.equal(f.runtime.getSetting('aiModel'),'my-model');
 assert.ok(result.kept.includes('aiEndpoint'));
 await f.runtime.stop();
});
test('resetting the reader section with white text on black is not stopped halfway by the contrast check',async()=>{
 const f=fixture();await f.start();
 await f.runtime.setSetting('readerCustomBackground','#000000');await f.runtime.setSetting('readerCustomForeground','#ffffff');
 await f.runtime.resetSettings('reader');
 assert.notEqual(f.runtime.getSetting('readerCustomBackground'),'#000000','the whole set went back');
 await f.runtime.stop();
});
test('setupHints: 한국어 offered only to a Korean Zotero that never chose a language; Translate for Zotero and a DeepL key named as the translator',async()=>{
 const f=fixture();await f.start();
 assert.equal(f.runtime.setupHints().suggestLanguage,null,'a chosen language (ko-KR here) is never second-guessed');
 f.prefs.delete('extensions.style-custom.language');
 assert.equal(f.runtime.setupHints().suggestLanguage,'ko-KR','never chosen, Zotero in Korean');
 // The shipped default (prefs.js) is a value but not a choice.
 f.prefs.set('extensions.style-custom.language','en-US');f.runtime.Services={prefs:{prefHasUserValue:()=>false}};
 assert.equal(f.runtime.setupHints().suggestLanguage,'ko-KR','the default en-US from prefs.js is not a choice');
 f.runtime.Services={prefs:{prefHasUserValue:()=>true}};
 assert.equal(f.runtime.setupHints().suggestLanguage,null,'a user value is');
 f.runtime.Services={prefs:{prefHasUserValue:()=>false}};
 f.Z.locale='en-US';assert.equal(f.runtime.setupHints().suggestLanguage,null,'an English Zotero keeps the English default quietly');
 assert.equal(f.runtime.setupHints().openalexInherited,false);
 f.prefs.set('extensions.zotpop.openAlexApiKey','zp-key');
 assert.equal(f.runtime.setupHints().openalexInherited,true,'the key typed into ZotPoP is used here too');
 assert.equal(f.runtime.setupHints().translator,null);
 f.Z.PDFTranslate={api:{translate:async()=>({})}};
 assert.equal(f.runtime.setupHints().translator,'pdftranslate');
 f.prefs.set('extensions.style-custom.deeplApiKey','abc:fx');
 assert.equal(f.runtime.setupHints().translator,'deepl','a key of its own comes first, as the panel picks it');
 assert.equal(typeof f.runtime.setupHints().ai.available,'boolean');
 await f.runtime.stop();
});
test('the AI bridge buttons reach the installer before a library window is asked for, with the tools and voices chosen in the pane',async()=>{
 const f=fixture();await f.start();
 const calls=[];
 f.runtime.bridgeSetup={install:async options=>{options.progress?.('step');calls.push(['install',options.tools,options.voices]);return 'asked';},check:async options=>{options.progress?.('look');calls.push(['check']);return 'checked';},
  remove:async()=>{calls.push(['remove']);return 'removed';},login:async tool=>{calls.push(['login',tool]);return 'signed';},summary:()=>'AI 브리지 없음',stop(){}};
 f.Z.getMainWindow=()=>null;
 await assert.rejects(f.runtime.runSettingAction('workbench'),/문헌 창을 열어/,'other buttons still need the library window');
 const said=[],progress=text=>{said.push(text);};
 assert.equal(await f.runtime.runSettingAction('bridgeSetup',{progress}),'asked');
 assert.deepEqual(calls.at(-1),['install',['claude','codex'],false],'by default both tools, no voices');assert.deepEqual(said.splice(0),['step']);
 await f.runtime.setSetting('bridgeSetupTools','codex');await f.runtime.setSetting('bridgeSetupVoices',true);
 await f.runtime.runSettingAction('bridgeSetup');
 assert.deepEqual(calls.at(-1),['install',['codex'],true]);
 await f.runtime.setSetting('bridgeSetupTools','none');await f.runtime.runSettingAction('bridgeSetup');
 assert.deepEqual(calls.at(-1),['install',[],true]);
 assert.equal(await f.runtime.runSettingAction('bridgeCheck',{progress}),'checked');assert.deepEqual(calls.at(-1),['check']);assert.deepEqual(said,['look']);
 assert.equal(await f.runtime.runSettingAction('bridgeLoginClaude'),'signed');assert.deepEqual(calls.at(-1),['login','claude']);
 assert.equal(await f.runtime.runSettingAction('bridgeLoginCodex'),'signed');assert.deepEqual(calls.at(-1),['login','codex']);
 assert.equal(await f.runtime.runSettingAction('bridgeRemove'),'removed');
 assert.equal(f.runtime.getSetting('bridgeSetupStatus'),'AI 브리지 없음','the read-only line is the installer\'s summary');
 await assert.rejects(f.runtime.setSetting('bridgeSetupTools','gemini'));
 assert.equal(f.runtime.isWindows(),false);f.Z.isWin=true;assert.equal(f.runtime.isWindows(),true);
 await f.runtime.stop();
});

test('AI 서버 is read from the server address and writes it: no address is the bridge, OpenAI and Ollama have theirs, and an address of one\'s own comes back with 직접 입력',async()=>{
 const f=fixture();await f.start();
 const endpoint=()=>f.runtime.getSetting('aiEndpoint');
 assert.equal(f.runtime.getSetting('aiServer'),'bridge','no address: the AI bridge');
 assert.equal(await f.runtime.setSetting('aiServer','openai'),'openai');assert.equal(endpoint(),'https://api.openai.com/v1/chat/completions');
 assert.equal(await f.runtime.setSetting('aiServer','ollama'),'ollama');assert.equal(endpoint(),'http://localhost:11434/v1/chat/completions');
 assert.equal(await f.runtime.setSetting('aiServer','custom'),'custom','chosen before an address is typed');
 assert.equal(endpoint(),'http://localhost:11434/v1/chat/completions','with nothing to bring back, the address stays until one is typed');
 await f.runtime.setSetting('aiEndpoint','https://llm.example.org/v1/chat/completions');
 assert.equal(await f.runtime.setSetting('aiServer','bridge'),'bridge');assert.equal(endpoint(),'','the bridge is no address');
 assert.equal(await f.runtime.setSetting('aiServer','custom'),'custom');assert.equal(endpoint(),'https://llm.example.org/v1/chat/completions','the address typed earlier comes back');
 await f.runtime.setSetting('aiServer','openai');assert.equal(endpoint(),'https://api.openai.com/v1/chat/completions');
 assert.equal(await f.runtime.setSetting('aiServer','custom'),'custom');assert.equal(endpoint(),'https://llm.example.org/v1/chat/completions','from a fixed address too');
 // Choosing 직접 입력 again never replaces an address just typed with the one kept from before.
 await f.runtime.setSetting('aiEndpoint','https://other.example.org/v1/chat/completions');
 assert.equal(await f.runtime.setSetting('aiServer','custom'),'custom');assert.equal(endpoint(),'https://other.example.org/v1/chat/completions');
 // What is kept is the address last used with 직접 입력, even one that is also a fixed server's.
 await f.runtime.setSetting('aiEndpoint','https://api.openai.com/v1/chat/completions');
 assert.equal(f.runtime.getSetting('aiServer'),'custom','typed under 직접 입력, it stays 직접 입력');
 assert.equal(await f.runtime.setSetting('aiServer','custom'),'custom');
 assert.equal(endpoint(),'https://api.openai.com/v1/chat/completions','직접 입력 chosen again keeps a fixed server\'s address typed there');
 await f.runtime.setSetting('aiServer','bridge');await f.runtime.setSetting('aiServer','custom');
 assert.equal(endpoint(),'https://api.openai.com/v1/chat/completions');
 await f.runtime.setSetting('aiEndpoint','');await f.runtime.setSetting('aiServer','custom');
 assert.equal(endpoint(),'','and an address cleared there stays cleared');
 assert.equal(f.runtime.getSetting('aiServer'),'custom');
 // An address saved by an older version, with no AI 서버 beside it, is read for what it is.
 f.prefs.delete('extensions.style-custom.aiServer');
 for(const [address,server] of [['','bridge'],['https://api.openai.com/v1/chat/completions','openai'],['http://localhost:11434/v1/chat/completions','ollama'],['http://localhost:1234/v1','custom']]){
  f.prefs.set('extensions.style-custom.aiEndpoint',address);assert.equal(f.runtime.getSetting('aiServer'),server,address||'(none)');
 }
 await assert.rejects(f.runtime.setSetting('aiServer','elsewhere'),/목록의 값/);
 // Resetting the section keeps the choice, as it keeps the address.
 await f.runtime.setSetting('aiServer','openai');const result=await f.runtime.resetSettings('ai');
 assert.equal(f.runtime.getSetting('aiServer'),'openai');assert.equal(endpoint(),'https://api.openai.com/v1/chat/completions');assert.ok(result.kept.includes('aiServer'));
 await f.runtime.stop();
});
test('the API key belongs to the server it was entered for: choosing another server puts it away and brings back that server\'s own',async()=>{
 const f=fixture();await f.start();
 const key=()=>f.runtime.getSetting('aiKey');
 await f.runtime.setSetting('aiServer','openai');await f.runtime.setSetting('aiKey','sk-openai');
 await f.runtime.setSetting('aiServer','custom');
 assert.equal(key(),'','a server chosen the first time has no key: the OpenAI key never goes to an address of one\'s own');
 await f.runtime.setSetting('aiEndpoint','https://llm.example.org/v1/chat/completions');await f.runtime.setSetting('aiKey','proxy-key');
 await f.runtime.setSetting('aiServer','openai');
 assert.equal(key(),'sk-openai','back on OpenAI, its own key; the proxy key does not go to OpenAI');
 await f.runtime.setSetting('aiServer','custom');
 assert.deepEqual([f.runtime.getSetting('aiEndpoint'),key()],['https://llm.example.org/v1/chat/completions','proxy-key'],'the address and its key come back together');
 await f.runtime.setSetting('aiEndpoint','https://other.example.org/v1/chat/completions');
 assert.equal(key(),'proxy-key','an address changed under 직접 입력 keeps its key, as typing an address always did');
 await f.runtime.setSetting('aiServer','ollama');assert.equal(key(),'');
 await f.runtime.setSetting('aiServer','bridge');assert.equal(key(),'','the bridge is given no key');
 await f.runtime.setSetting('aiServer','openai');assert.equal(key(),'sk-openai');
 await f.runtime.setSetting('aiServer','openai');assert.equal(key(),'sk-openai','the same server again keeps its key');
 await f.runtime.setSetting('aiKey','');await f.runtime.setSetting('aiServer','custom');await f.runtime.setSetting('aiServer','openai');
 assert.equal(key(),'','a key cleared on a server stays cleared there');
 const reset=await f.runtime.resetSettings('ai');
 await f.runtime.setSetting('aiServer','custom');assert.equal(key(),'proxy-key','resetting the section keeps every server\'s key');assert.ok(reset.secretsPreserved);
 await f.runtime.stop();
 // A key saved by an older version, beside its address, stays with that address.
 const g=fixture();await g.start();
 g.prefs.set('extensions.style-custom.aiEndpoint','https://legacy.example.org/v1/chat/completions');g.prefs.set('extensions.style-custom.aiKey','legacy-key');
 assert.equal(g.runtime.getSetting('aiServer'),'custom');
 await g.runtime.setSetting('aiServer','openai');assert.equal(g.runtime.getSetting('aiKey'),'','not carried to OpenAI');
 await g.runtime.setSetting('aiServer','custom');
 assert.deepEqual([g.runtime.getSetting('aiEndpoint'),g.runtime.getSetting('aiKey')],['https://legacy.example.org/v1/chat/completions','legacy-key']);
 await g.runtime.stop();
});
test('로컬 AI 모델 gains the ChatGPT models the bridge names, and keeps a model chosen earlier that the list no longer has',async()=>{
 const f=fixture();await f.start();
 let models=[{id:'gpt-a',name:'GPT-A',efforts:['low']},{id:'gpt-b',name:'GPT-B',efforts:[]}];
 f.runtime.assist.chatgptModels=async()=>models;
 assert.deepEqual(await f.runtime.settingOptions('aiLocalModel'),[{value:'gpt-a',label:'ChatGPT · GPT-A'},{value:'gpt-b',label:'ChatGPT · GPT-B'}]);
 assert.deepEqual(await f.runtime.settingOptions('aiEffort'),[],'only the model lists grow');
 // 메뉴에 보일 모델 gains the same models; the account's default ChatGPT model is offered only while none is named.
 assert.deepEqual(await f.runtime.settingOptions('aiMenuHidden'),[{value:'gpt-a',label:'ChatGPT · GPT-A'},{value:'gpt-b',label:'ChatGPT · GPT-B'}]);
 assert.equal(await f.runtime.setSetting('aiLocalModel','gpt-b'),'gpt-b','a listed model is a choice');
 models=[{id:'gpt-a',name:'GPT-A',efforts:[]}];
 assert.deepEqual((await f.runtime.settingOptions('aiLocalModel')).at(-1),{value:'gpt-b',label:'ChatGPT · gpt-b (이 컴퓨터의 Codex 목록에 없음)'});
 models=[];
 const codexDefault={value:'chatgpt',label:'ChatGPT (Codex 기본 모델)'};
 assert.deepEqual(await f.runtime.settingOptions('aiLocalModel'),[codexDefault,{value:'gpt-b',label:'ChatGPT · gpt-b'}],'no list at all (an older bridge): the account\'s default model, and the one chosen kept, not called missing');
 assert.deepEqual(await f.runtime.settingOptions('aiMenuHidden'),[]);
 f.runtime.assist.chatgptModels=async()=>{throw new Error('down');};
 assert.deepEqual(await f.runtime.settingOptions('aiLocalModel'),[codexDefault,{value:'gpt-b',label:'ChatGPT · gpt-b'}]);
 await f.runtime.setSetting('aiLocalModel','opus');assert.deepEqual(await f.runtime.settingOptions('aiLocalModel'),[codexDefault]);
 // Once chosen, the account's default stays a choice, named as it was, beside the models the bridge names.
 f.runtime.assist.chatgptModels=async()=>[{id:'gpt-a',name:'GPT-A',efforts:[]}];
 assert.equal(await f.runtime.setSetting('aiLocalModel','chatgpt'),'chatgpt');
 assert.deepEqual(await f.runtime.settingOptions('aiLocalModel'),[codexDefault,{value:'gpt-a',label:'ChatGPT · GPT-A'}]);
 await f.runtime.setSetting('aiLocalModel','opus');
 assert.deepEqual(await f.runtime.settingOptions('aiLocalModel'),[{value:'gpt-a',label:'ChatGPT · GPT-A'}],'and is not offered once another is chosen while the bridge names its models');
 await assert.rejects(f.runtime.setSetting('aiLocalModel','llama3'),/목록의 값/);
 await f.runtime.stop();
});

test('the bridge\'s status and 로컬 AI 모델 say how to update while the bridge here is older than the one this plugin carries',async()=>{
 const f=fixture();await f.start();
 const old={version:'1.3.0',latest:'1.4.0',outdated:true,lists:false,listsFrom:'1.4.0'};let info=old;
 f.runtime.assist.bridgeInfo=async()=>info;f.Z.isWin=true;
 const both=async()=>[await f.runtime.settingNotice('bridgeSetupStatus'),await f.runtime.settingNotice('aiLocalModel')];
 assert.deepEqual(await both(),[
  'AI 브리지 새 판(1.4.0)이 있습니다. 이 컴퓨터의 브리지는 1.3.0입니다. ‘AI 브리지 설치·업데이트’를 누르세요.',
  'ChatGPT 모델 목록은 AI 브리지 1.4.0부터 나옵니다. 이 컴퓨터의 브리지는 1.3.0입니다. 위 ‘AI 브리지 설치·업데이트’를 누르세요.'],'on Windows: the button, which 로컬 AI 모델 has above it');
 assert.equal(await f.runtime.settingNotice('aiEffort'),'','only the rows that carry one');
 info={...old,version:''};
 assert.equal(await f.runtime.settingNotice('bridgeSetupStatus'),'AI 브리지 새 판(1.4.0)이 있습니다. ‘AI 브리지 설치·업데이트’를 누르세요.','a bridge that names no version: none is said');
 // A bridge that lists the models while the plugin carries a newer one: the status says so, the model list has nothing to add.
 info={version:'1.4.0',latest:'1.5.0',outdated:true,lists:true,listsFrom:'1.4.0'};
 assert.deepEqual(await both(),['AI 브리지 새 판(1.5.0)이 있습니다. 이 컴퓨터의 브리지는 1.4.0입니다. ‘AI 브리지 설치·업데이트’를 누르세요.','']);
 info={version:'1.4.0',latest:'1.4.0',outdated:false,lists:true,listsFrom:'1.4.0'};
 assert.deepEqual(await both(),['',''],'up to date: nothing');
 info=null;assert.deepEqual(await both(),['',''],'no bridge: the status line says so itself');
 f.runtime.assist.bridgeInfo=async()=>{throw new Error('unreadable');};assert.deepEqual(await both(),['','']);
 // Elsewhere the update is the installer again, named as assist names it.
 f.Z.isWin=false;f.runtime.assist.bridgeInfo=async()=>old;
 assert.equal(await f.runtime.settingNotice('aiLocalModel'),'ChatGPT 모델 목록은 AI 브리지 1.4.0부터 나옵니다. 이 컴퓨터의 브리지는 1.3.0입니다. 플러그인 폴더에서 다시 실행하세요: bridge/install.sh');
 f.Z.isWin=true;await f.runtime.setSetting('language','en-US');
 assert.deepEqual(await both(),[
  'A newer AI bridge (1.4.0) is available. The one on this computer is 1.3.0. Press ‘Install or update the AI bridge’.',
  'The ChatGPT models are listed by AI bridge 1.4.0 and later. The one on this computer is 1.3.0. Press ‘Install or update the AI bridge’ above.'],'and in English');
 await f.runtime.stop();
});
test('the runtime names the system Zotero runs on, and on macOS the bridge\'s notices name the settings\' button too',async()=>{
 const f=fixture();await f.start();
 const old={version:'1.3.0',latest:'1.4.0',outdated:true,lists:false,listsFrom:'1.4.0'};
 f.runtime.assist.bridgeInfo=async()=>old;
 const on=system=>{Object.assign(f.Z,{isWin:false,isMac:false,isLinux:false},system);return f.runtime.platform();};
 assert.equal(on({isWin:true}),'windows');assert.equal(f.runtime.isWindows(),true);assert.equal(f.runtime.bridgeSetupHere(),true);
 assert.equal(on({isMac:true}),'mac');assert.equal(f.runtime.isWindows(),false);assert.equal(f.runtime.bridgeSetupHere(),true);
 assert.equal(await f.runtime.settingNotice('bridgeSetupStatus'),'AI 브리지 새 판(1.4.0)이 있습니다. 이 컴퓨터의 브리지는 1.3.0입니다. ‘AI 브리지 설치·업데이트’를 누르세요.');
 assert.equal(await f.runtime.settingNotice('aiLocalModel'),'ChatGPT 모델 목록은 AI 브리지 1.4.0부터 나옵니다. 이 컴퓨터의 브리지는 1.3.0입니다. 위 ‘AI 브리지 설치·업데이트’를 누르세요.');
 assert.equal(on({isLinux:true}),'linux');assert.equal(f.runtime.bridgeSetupHere(),false);
 assert.equal(await f.runtime.settingNotice('aiLocalModel'),'ChatGPT 모델 목록은 AI 브리지 1.4.0부터 나옵니다. 이 컴퓨터의 브리지는 1.3.0입니다. 플러그인 폴더에서 다시 실행하세요: bridge/install.sh');
 assert.equal(on({}),'');assert.equal(f.runtime.bridgeSetupHere(),false);
 await f.runtime.stop();
});

test('a window that has gone, or a reader tab that closed under it, no longer fails 리더 사이드바 표시 / 세로 탭 목록 표시 / 독립 세로 탭 목록 사용',async()=>{
 const f=fixture();await f.start();
 const deadError=()=>new TypeError("can't access dead object");
 const gone=new Proxy({},{get(){throw deadError();},has(){throw deadError();}});
 f.runtime.windows.set(gone,{nodes:[],listeners:[]});
 await assert.doesNotReject(f.runtime.setSetting('readerSidebar',false),'a dead window is passed over');
 // A live window whose reader tools trip over a closed tab's leftovers: the setting still applies, the window is let go of.
 const {window}=parseHTML('<html><body></body></html>');f.runtime.windows.set(window,{nodes:[],listeners:[]});
 const tools=f.runtime.readerTools;
 f.runtime.readerTools={...tools,applyPreferences:async()=>{throw deadError();}};
 await assert.doesNotReject(f.runtime.setSetting('verticalTabs',true));
 await assert.doesNotReject(f.runtime.setSetting('feature.verticalTabManager',false));
 assert.equal(f.runtime.getSetting('verticalTabs'),true);
 // Any other failure is still reported to the pane.
 f.runtime.readerTools={...tools,applyPreferences:async()=>{throw new Error('something else');}};
 f.runtime.windows.set(window,{nodes:[],listeners:[]});
 await assert.rejects(f.runtime.setSetting('readerSidebar',true),/something else/);
 f.runtime.readerTools=tools;
 f.runtime.windows.delete(gone);f.runtime.windows.delete(window);await f.runtime.stop();
});
// A Windows computer with Google Drive's app, its files made up.
async function withDrive(){
 const f=fixture(),io=files(()=>1e12,{windows:true});Object.assign(f.Z,{isWin:true,DataDirectory:{dir:'C:\\Users\\reader\\Zotero'}});
 for(const path of ['C:\\Users\\reader','C:\\Users\\reader\\Zotero','C:\\Users\\reader\\OneDrive\\PDF'])io.folder(path);
 Object.assign(f.runtime,{io,paths:{join:joiner(true),homeDir:'C:\\Users\\reader'}});await f.start();
 return {...f,io,notice:()=>f.runtime.settingNotice('driveFolder'),hint:()=>f.runtime.settingHint('driveFolder')};
}
test('the WebDAV line says whether Zotero\'s own server is ready and what is missing, and never its address or login; the button opens Zotero\'s page under the name each version gives it',async()=>{
 const f=fixture();await f.start();const line=()=>f.runtime.getSetting('webdavStatus');
 assert.match(line(),/WebDAV를 고르세요/,'a Zotero that says nothing of it');
 let on=true,mode='zfs',verified=false;
 f.Z.Sync={Storage:{Local:{getEnabledForLibrary:id=>id===1&&on,getModeForLibrary:id=>id===1?mode:'zfs'}},Runner:{getStorageController:name=>{assert.equal(name,'webdav');return {get verified(){return verified;},rootURI:'https://made-up.example.test/zotero/'};}}};
 assert.match(line(),/WebDAV를 고르세요/);mode='webdav';assert.match(line(),/서버 검증/);verified=true;assert.match(line(),/^준비되었습니다/);assert.doesNotMatch(line(),/example/);on=false;assert.match(line(),/WebDAV를 고르세요/);
 const opened=[];f.Z.Utilities={Internal:{openPreferences:(...rest)=>{opened.push(rest);}}};
 for(const [pages,page]of [[['zotero-prefpane-general','zotero-prefpane-sync'],'zotero-prefpane-sync'],[['zotero-prefpane-general','zotero-prefpane-account'],'zotero-prefpane-account']]){
  f.Z.PreferencePanes.builtInPanes=pages.map(id=>({id}));await f.runtime.runSettingAction('fileSyncSettings');assert.deepEqual(opened.pop(),[page,{scrollTo:'#storage-settings'}]);
 }
 f.Z.PreferencePanes.builtInPanes=[];await assert.rejects(f.runtime.runSettingAction('fileSyncSettings'),/‘파일 동기화’를 찾아/);assert.equal(opened.length,0);
 await f.runtime.stop();
});
test('the drive\'s folder: nothing is looked for until it is the place; then an empty field names the folder that was found, or the line under it says what to do',async()=>{
 const f=await withDrive();
 assert.equal(await f.notice(),'');assert.equal(await f.hint(),'');assert.equal(f.io.asked.some(([,path])=>/^G:/.test(path)),false,'WebDAV is the place: no drive is looked at');
 await f.runtime.setSetting('syncPlace','folder');
 assert.match(await f.notice(),/구글 드라이브 앱의 폴더를 찾지 못했습니다/);assert.equal(await f.hint(),'');
 f.io.folder('G:\\내 드라이브');assert.equal(await f.notice(),'','asked again, it is found without a wait');assert.equal(await f.hint(),'G:\\내 드라이브\\Zotero');
 // One that was typed is trimmed, has to be there, and says so when it has gone.
 await assert.rejects(f.runtime.setSetting('driveFolder','OneDrive'),/전체 경로/);await assert.rejects(f.runtime.setSetting('driveFolder','C:\\Users\\reader\\Zotero\\storage'),/데이터 폴더/);await assert.rejects(f.runtime.setSetting('driveFolder','D:\\없는 폴더'),/이 컴퓨터에 없습니다/);
 assert.equal(f.runtime.getSetting('driveFolder'),'');await f.runtime.setSetting('driveFolder','  C:\\Users\\reader\\OneDrive\\PDF ');assert.equal(f.runtime.getSetting('driveFolder'),'C:\\Users\\reader\\OneDrive\\PDF');
 assert.equal(await f.notice(),'');assert.equal(await f.hint(),'','the field is not empty');await f.io.remove('C:\\Users\\reader\\OneDrive\\PDF',{recursive:true});assert.match(await f.notice(),/고른 폴더가 지금 없습니다/);
 // 기본값 복원 keeps the folder that was chosen.
 await f.runtime.resetSettings('sync');assert.equal(f.runtime.getSetting('syncPlace'),'webdav');assert.equal(f.runtime.getSetting('driveFolder'),'C:\\Users\\reader\\OneDrive\\PDF');
 await f.runtime.setSetting('driveFolder','');assert.equal(f.runtime.getSetting('driveFolder'),'');await f.runtime.stop();
});
test('고르기 asks with the system\'s own window for a folder, which begins where the folder is, and a window that was closed changes nothing',async()=>{
 const f=await withDrive();await f.runtime.setSetting('syncPlace','folder');f.io.folder('G:\\내 드라이브');
 const asked=[];let answer='D:\\Papers',closed=false;
 class FilePicker{modeGetFolder='folder';returnOK='ok';init(...rest){asked.push(rest);}set displayDirectory(path){asked.at(-1).push(path);}async show(){this.file=closed?null:answer;return closed?'cancel':'ok';}}
 const win={ChromeUtils:{importESModule:path=>{assert.equal(path,'chrome://zotero/content/modules/filePicker.mjs');return {FilePicker};}}};
 assert.equal(await f.runtime.pickFolder('driveFolder',win),'D:\\Papers');assert.deepEqual(asked.pop(),[win,'드라이브 폴더 고르기','folder','G:\\내 드라이브'],'the folder in the drive may not have been made yet');
 await f.runtime.setSetting('driveFolder','C:\\Users\\reader\\OneDrive\\PDF');await f.runtime.pickFolder('driveFolder',win);assert.equal(asked.pop().at(-1),'C:\\Users\\reader\\OneDrive\\PDF');
 closed=true;assert.equal(await f.runtime.pickFolder('driveFolder',win),'');await f.runtime.stop();
});
test('the exchange is told of another place, another folder and the switch, and of nothing else; a PDF setting that cannot work is not turned on',async()=>{
 const f=await withDrive();let told=0;const apply=f.runtime.recordSync.apply;f.runtime.recordSync={...f.runtime.recordSync,apply:(...rest)=>{told++;return apply?.(...rest);}};
 for(const [key,value]of [['syncPlace','folder'],['driveFolder','C:\\Users\\reader\\OneDrive\\PDF'],['syncRecords',true],['syncRecords',false]]){const before=told;await f.runtime.setSetting(key,value);assert.equal(told,before+1,key);}
 const before=told;await f.runtime.setSetting('setupTips',false);await f.runtime.setSetting('panelFontSize',16);assert.equal(told,before);
 await f.runtime.setSetting('syncPlace','webdav');await assert.rejects(f.runtime.setSetting('drivePDFs',true));assert.equal(f.runtime.getSetting('drivePDFs'),false);await f.runtime.stop();
});
/* A reader with a Google account (google-server.mjs). What looks for the login that was kept is counted in `looked`. */
async function withGoogle({start=true}={}){
 const g=google(),account=reader(g);let looked=0;
 const f=fixture(class extends Runtime{get vault(){return {get:()=>{looked++;return account.vault.get();},set:account.vault.set};}get listen(){return account.listen;}}),io=files(()=>g.now);
 Object.assign(f.Z,{DataDirectory:{dir:'/home/reader/Zotero'},HTTP:{BrowserOfflineException:class extends Error{}},launchURL:address=>account.opened.push(address),logError:error=>f.errors.push(error)});f.Z.HTTP.request=request(g,f.Z);
 io.folder('/home/reader/Zotero');Object.assign(f.runtime,{io,paths:{join:joiner(false),homeDir:'/home/reader'}});if(start)await f.start();
 return {...f,g,account,io,looks:()=>looked,enter:async()=>{await f.runtime.setSetting('syncPlace','google');await f.runtime.setSetting('googleClientId',' '+CLIENT+'\n');await f.runtime.setSetting('googleClientSecret',SECRET);}};
}
test('Google is asked nothing, and no login is looked for, while another place is chosen',async()=>{
 const f=await withGoogle();await f.runtime.setSetting('syncRecords',true);f.account.kept=f.g.grant();
 assert.equal(await f.runtime.getSetting('googleStatus'),'');assert.equal(await f.runtime.settingNotice('googlePDFs'),'');assert.equal(f.runtime.settingWord('googleStatus'),'off');assert.equal(f.runtime.settingWord('syncStatus'),'');
 f.runtime.googleChanged();await settle();assert.deepEqual([f.looks(),f.g.asked.length,f.account.doors.length],[0,0,0]);await f.runtime.stop();assert.deepEqual([f.looks(),f.g.asked.length],[0,0]);assert.deepEqual(f.errors,[]);
});
test('from the settings to a signed-in Drive and back: the two fields, the pages of the guide, the browser, and what the rows go by',async()=>{
 const f=await withGoogle(),act=action=>f.runtime.runSettingAction(action);await f.enter();assert.equal(f.runtime.getSetting('googleClientId'),CLIENT,'as it is, without what was copied with it');
 assert.equal(await f.runtime.getSetting('googleStatus'),'연결되어 있지 않습니다.');assert.equal(f.runtime.getSetting('googleGuide'),'');
 for(const [action,page]of [['googleAppPage',/^https:\/\/console\.cloud\.google\.com\/auth\/overview\/personal/],['googleAPIPage',/drive\.googleapis\.com\?project=123456789012$/],['googleHelpPage',/^https:\/\/github\.com\/git-jiwon\/zotero-plugins\/.*google-drive\.md#%ED/]]){await act(action);assert.match(f.account.opened.pop(),page);}
 const ran=[],{recordSync,googlePDFs}=f.runtime;f.runtime.recordSync={...recordSync,run:async()=>{ran.push('records');return true;}};f.runtime.googlePDFs={...googlePDFs,apply:async()=>{ran.push('pdfs');}};
 assert.match(await act('googleConnect'),/브라우저에서/);assert.equal(f.runtime.settingWord('googleStatus'),'waits');assert.match((await f.account.browse()).html,/연결했습니다/);await settle();
 assert.equal(f.runtime.settingWord('googleStatus'),'on');assert.match(await f.runtime.getSetting('googleStatus'),new RegExp('^연결됨: '+WHO));assert.ok(ran.includes('records')&&ran.includes('pdfs'),'what has waited for it goes on');
 // 기본값 복원 keeps what was typed and who is signed in.
 await f.runtime.setSetting('googlePDFs','open');await f.runtime.resetSettings('sync');assert.deepEqual(['syncPlace','googlePDFs','googleClientId','googleClientSecret'].map(key=>f.runtime.getSetting(key)),['webdav','off',CLIENT,SECRET]);assert.ok(f.account.kept);assert.equal(await f.runtime.getSetting('googleStatus'),'');
 await f.runtime.setSetting('syncPlace','google');assert.match(await f.runtime.getSetting('googleStatus'),/^연결됨/);assert.match(await act('googleDisconnect'),/연결을 끊었습니다/);assert.equal(f.runtime.settingWord('googleStatus'),'off');assert.equal(f.account.kept,null);
 await f.runtime.stop();assert.deepEqual(f.errors,[]);
});
test('each part is told of the settings that concern it, and of no others',async()=>{
 const f=await withDrive(),told=[];
 f.runtime.google={...f.runtime.google,apply:()=>told.push('google')};f.runtime.recordSync={...f.runtime.recordSync,apply:()=>told.push('records')};f.runtime.googlePDFs={...f.runtime.googlePDFs,apply:async()=>{told.push('pdfs');}};
 for(const [key,value,who]of [['syncPlace','google','google records pdfs'],['googleClientId','made-up','google records pdfs'],['googleClientSecret','made-up','google records pdfs'],['googlePDFs','all','pdfs'],['syncRecords',true,'records'],['driveFolder','C:\\Users\\reader\\OneDrive\\PDF','records'],['panelFontSize',16,''],['setupTips',false,'']]){await f.runtime.setSetting(key,value);assert.equal(told.splice(0).join(' '),who,key);}
 await assert.rejects(f.runtime.setSetting('googlePDFs','sometimes'));await f.runtime.stop();
});
test('지금 동기화 is for the records and for the PDFs in the Drive, or for the one of them that is on',async()=>{
 const f=await withGoogle(),ran=[],act=()=>f.runtime.runSettingAction('syncRecords');let why='',on=false,wrong=false;
 f.runtime.recordSync={...f.runtime.recordSync,status:()=>({on,where:'google',working:false,why,code:0,at:why?0:1,left:0,others:{n:0,at:''}}),run:async()=>{ran.push('records');return !why;}};f.runtime.googlePDFs={...f.runtime.googlePDFs,run:async()=>{ran.push('pdfs');},summary:()=>'how the PDFs stand',wrong:()=>wrong};
 await f.runtime.setSetting('googlePDFs','all');await assert.rejects(act(),/먼저 켜세요/,'the PDFs are for Google alone');await f.runtime.setSetting('syncPlace','google');
 assert.equal(await act(),'how the PDFs stand');assert.deepEqual(ran.splice(0),['pdfs']);
 wrong=true;await assert.rejects(act(),/how the PDFs stand/,'what did not go is no success');ran.length=0;
 on=true;assert.match(await act(),/^마지막 동기화/);assert.deepEqual(ran.splice(0).sort(),['pdfs','records']);why='full';await assert.rejects(act(),/구글 드라이브에 남은 공간이 없습니다/);
 await f.runtime.setSetting('googlePDFs','off');why='';ran.length=0;await act();assert.deepEqual(ran,['records']);await f.runtime.stop();
});
test('what keeps the records from going through Google is said in its own words, and how the other computers join',async()=>{
 const f=await withGoogle();let status={};f.runtime.recordSync={...f.runtime.recordSync,status:()=>({on:true,where:'google',working:false,why:'',code:0,at:0,left:0,others:{n:0,at:''},...status})};
 for(const [more,says]of [[{why:'google'},/위의 ‘구글 드라이브 연결’을 확인하세요/],[{why:'full'},/^구글 드라이브에 남은 공간/],[{why:'server',code:503},/^구글 드라이브가 요청을 받지 않았습니다\(HTTP 503\)/],[{why:'server'},/^구글 드라이브가 답하지 않았습니다/],[{why:'offline'},/^인터넷에/],[{why:'disk'},/^이 컴퓨터에 파일을/],[{why:'error'},/^동기화하는 중에 오류/],[{at:1},/같은 Client ID로 연결하고/]]){
  status=more;const line=f.runtime.getSetting('syncStatus');assert.match(line,says);assert.doesNotMatch(line,/WebDAV|드라이브 폴더|\{0\}/);
  await f.runtime.setSetting('language','en-US');assert.doesNotMatch(f.runtime.getSetting('syncStatus'),/[가-힣]|WebDAV/);await f.runtime.setSetting('language','ko-KR');
 }
 await f.runtime.stop();
});
test('the PDFs in the Drive begin and end with the plugin and its windows, hear of what is added, and count as files that can be opened',async()=>{
 const f=await withGoogle({start:false}),told=[],note=name=>(...rest)=>{told.push([name,...rest]);return undefined;};let observer=null;f.Z.Notifier={registerObserver:(one,types)=>{assert.ok(types.includes('file'));observer=one;return 1;},unregisterObserver(){}};
 f.runtime.googlePDFs={...f.runtime.googlePDFs,start:note('start'),stop:note('stop'),detach:note('detach'),arrived:note('arrived'),opened:note('opened'),has:item=>item.key==='THERE'};f.runtime.google={...f.runtime.google,stop:note('google stop')};await f.start();assert.deepEqual(told.splice(0),[['start']]);
 observer.notify('add','item',[7],{});assert.deepEqual(told.splice(0),[['arrived',[7]]]);observer.notify('modify','item',[7],{});assert.deepEqual(told.splice(0),[]);
 // What Zotero has opened may be changed by the program it is open in, and what its own sync has brought is new here.
 observer.notify('open','file',[7],{});observer.notify('download','file',[8],{});observer.notify('close','file',[7],{});assert.deepEqual(told.splice(0),[['opened',[7]],['arrived',[8]]]);
 const stored=key=>({key,libraryID:1,isStoredFileAttachment:()=>true});assert.deepEqual([f.runtime.awaitsDownload(stored('THERE')),f.runtime.awaitsDownload(stored('NOT')),f.runtime.awaitsDownload({...stored('THERE'),isStoredFileAttachment:()=>false})],[true,false,false]);
 const {window}=parseHTML('<html><body></body></html>');f.runtime.windows.set(window,{});await f.runtime.stop();assert.deepEqual(told.map(([name])=>name),['detach','google stop','stop'],'nothing is asked of Google while the rest ends');assert.equal(told[0][1]===window,true);
});
test('a settings window that is closed meanwhile does not end what its button began',async()=>{
 const f=await withDrive(),said=[],work=async({progress})=>{progress('1/2');await Promise.resolve();progress('2/2');return 'all of it';};
 f.runtime.pdfs={...f.runtime.pdfs,move:work,fix:work};
 for(const action of ['movePDFs','fixPDFPaths']){
  assert.equal(await f.runtime.runSettingAction(action,{progress:text=>{said.push(text);}}),'all of it');assert.deepEqual(said.splice(0),['1/2','2/2']);
  assert.equal(await f.runtime.runSettingAction(action,{progress:()=>{throw new TypeError("can't access dead object");}}),'all of it',action);
 }
 await f.runtime.stop();
});

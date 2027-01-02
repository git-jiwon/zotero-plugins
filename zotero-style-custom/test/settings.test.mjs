import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {parseHTML} from 'linkedom';
import Settings from '../src/settings.js';
import Schema from '../src/settings-schema.js';
const settle=async()=>{for(let n=0;n<6;n++)await new Promise(resolve=>setImmediate(resolve));};
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
function fixture(schema){
 const {document:doc,window:win}=parseHTML('<html><body><div id="style-custom-settings-root"></div></body></html>');
 // As in Zotero: a select shows the option chosen last, and its first option again once that option is taken out.
 Object.defineProperty(win.HTMLSelectElement.prototype,'value',{configurable:true,get(){const chosen=this._chosen;if(chosen&&!this.contains(chosen))return this.querySelector('option')?.getAttribute('value')??'';return chosen?chosen.getAttribute('value'):this._value??this.querySelector('option')?.getAttribute('value')??'';},set(value){this._value=String(value);this._chosen=[...this.querySelectorAll('option')].find(option=>option.getAttribute('value')===this._value)||null;}});
 Object.defineProperty(doc,'activeElement',{configurable:true,get(){return this._active||doc.body;}});win.HTMLElement.prototype.focus=function(){this.ownerDocument._active=this;};
 const categories=Schema.schema.categories;schema||={categories,settings:[
 {key:'enabled',category:'columns',label:'기능 사용',type:'boolean',default:true,description:'지표 열을 표시합니다.'},
 {key:'speed',category:'reader',label:'속도',type:'number',default:100,min:10,max:500,step:10,description:'초당 이동 거리입니다.'},
 {key:'theme',category:'reader',label:'테마',type:'select',default:'light',options:[{value:'light',label:'밝게'},{value:'dark',label:'어둡게'}],description:'리더 색상입니다.'},
 {key:'label',category:'tags',label:'이름',type:'text',default:'original',description:'표시할 이름입니다.'},
 {key:'secret',category:'ai',label:'API 키',type:'password',secret:true,default:'',description:'로컬에 보관하는 키입니다.'},
 {key:'model',category:'ai',label:'모델',type:'text',default:'default-model',description:'요청에 사용할 모델입니다.'},
 {key:'css',category:'views',label:'CSS',type:'textarea',default:'',rows:5,description:'워크벤치에 적용합니다.'},
 {key:'refresh',category:'metrics',label:'지표 새로고침',type:'action',action:'refresh-metrics',default:null,description:'선택한 문헌을 조회합니다.'}]};
 const values=Object.fromEntries(schema.settings.map(spec=>[spec.key,spec.default]));if('secret'in values)values.secret='masked-value';
 const calls=[],status={version:'test',recordReading:true,selectedTitle:'Fixture paper',readSeconds:0,citationStatus:'idle',storagePath:'/local/cache.json'};
 const runtime={settingsSchema:schema,getSetting:key=>values[key],setSetting:async(key,value)=>{calls.push(['set',key,value]);values[key]=value;},resetSettings:async category=>{calls.push(['reset',category]);for(const spec of schema.settings)if(spec.category===category&&!spec.secret&&spec.type!=='password'&&spec.type!=='action')values[spec.key]=spec.default;},runSettingAction:async action=>{calls.push(['action',action]);},getSettingsStatus:()=>({...status})};
 const mount=()=>Settings.mount({document:doc,runtime});
 const row=key=>doc.querySelector('[data-setting="'+key+'"]');const input=key=>row(key)?.querySelector('input,select,textarea');
 const edit=(key,value,event='input')=>{const element=input(key);if(element.type==='checkbox')element.checked=!!value;else element.value=value;element.dispatchEvent(new win.Event(event,{bubbles:true}));return element;};
 const click=async text=>{const button=[...doc.querySelectorAll('button')].find(b=>b.textContent===text||b.getAttribute('aria-label')===text);assert.ok(button,text);button.dispatchEvent(new win.Event('click',{bubbles:true}));await settle();};
 return {doc,win,runtime,values,calls,status,mount,row,input,edit,click};
}
test('real schema renders all twelve categories and every typed runtime-bound setting',async()=>{
 const f=fixture(Schema.schema),pane=f.mount();await pane.ready;assert.equal(f.doc.querySelectorAll('.scs-nav button').length,12);assert.equal(f.doc.querySelectorAll('[data-setting]').length,Schema.schema.settings.length);assert.ok(Schema.schema.settings.length>=100);
 for(const spec of Schema.schema.settings){const row=f.row(spec.key);assert.ok(row.querySelector('.scs-help'));assert.ok(row.querySelector('[aria-describedby]'));if(spec.secret)assert.equal(f.input(spec.key).type,'password');}
 pane.destroy();
});
test('boolean and enum bindings are immediate but numeric and text edits require Apply',async()=>{
 const f=fixture(),pane=f.mount();await pane.ready;f.edit('enabled',false,'change');await settle();assert.deepEqual(f.calls.at(-1),['set','enabled',false]);pane.selectCategory('reader');f.edit('theme','dark','change');await settle();assert.deepEqual(f.calls.at(-1),['set','theme','dark']);f.edit('speed','120');assert.equal(f.values.speed,100);await f.click('속도 적용');assert.equal(f.values.speed,120);
 pane.selectCategory('tags');f.edit('label','new name');assert.equal(f.values.label,'original');await f.click('이름 적용');assert.equal(f.values.label,'new name');pane.destroy();
});
test('invalid values stay editable with helpful errors and never reach runtime',async()=>{
 const f=fixture(),pane=f.mount();await pane.ready;pane.selectCategory('reader');f.edit('speed','');await f.click('속도 적용');assert.equal(f.calls.length,0);assert.match(f.row('speed').textContent,/숫자를 입력/);f.edit('speed','111');await f.click('속도 적용');assert.equal(f.calls.length,0);assert.match(f.row('speed').textContent,/간격/);f.edit('speed','510');await f.click('속도 적용');assert.equal(f.calls.length,0);assert.equal(f.input('speed').value,'510');pane.destroy();
});
test('search finds labels and help across categories without exposing secret values',async()=>{
 const f=fixture(),pane=f.mount();await pane.ready;const search=f.doc.querySelector('[aria-label="Zotelier 설정 검색"]');search.value='초당 이동';search.dispatchEvent(new f.win.Event('input'));assert.equal(f.row('speed').hidden,false);assert.equal(f.row('label').hidden,true);search.value='masked-value';search.dispatchEvent(new f.win.Event('input'));assert.equal(f.doc.querySelector('.scs-empty').hidden,false);assert.equal(f.doc.body.textContent.includes('masked-value'),false);await f.click('검색 지우기');assert.equal(search.value,'');pane.destroy();
});
test('navigation and actual status polling preserve uncommitted inputs including zero reading time',async()=>{
 const f=fixture(),pane=f.mount();await pane.ready;pane.selectCategory('tags');f.edit('label','Unsaved');pane.selectCategory('reader');pane.selectCategory('tags');f.status.readSeconds=1;await pane.refreshStatus();assert.equal(f.input('label').value,'Unsaved');assert.equal(f.values.label,'original');assert.match(f.doc.querySelector('.scs-live').textContent,/1초/);assert.equal(f.doc.querySelector('.scs-reading-value').textContent,'1초');f.status.readSeconds=0;await pane.refreshStatus();assert.match(f.doc.querySelector('.scs-live').textContent,/0초/);assert.equal(f.doc.querySelector('.scs-reading-value').textContent,'0초');pane.destroy();
});
test('failed Apply preserves the draft and allows an explicit retry',async()=>{
 const f=fixture(),pane=f.mount();await pane.ready;let fail=true;f.runtime.setSetting=async(key,value)=>{if(fail)throw Error('disk full');f.values[key]=value;};pane.selectCategory('tags');f.edit('label','Keep me');await f.click('이름 적용');assert.equal(f.input('label').value,'Keep me');assert.match(f.row('label').textContent,/disk full/);fail=false;await f.click('이름 적용');assert.equal(f.values.label,'Keep me');pane.destroy();
});
test('reset operates on one category, preserves secrets and does not discard a failed-reset draft',async()=>{
 const f=fixture(),pane=f.mount();await pane.ready;f.values.model='custom';pane.selectCategory('ai');f.edit('model','Unsaved model');await f.click('번역·AI 기본값 복원');assert.equal(f.input('model').value,'Unsaved model','the first press only asks, in the pane');await f.click('번역·AI 기본값 복원');assert.equal(f.values.secret,'masked-value');assert.equal(f.input('secret').value,'masked-value');assert.equal(f.input('model').value,'default-model');assert.match(f.doc.querySelector('.scs-message').textContent,/API 키.*유지/);
 f.runtime.resetSettings=async()=>{throw Error('reset failure');};f.edit('model','Retain after error');await f.click('번역·AI 기본값 복원');await f.click('번역·AI 기본값 복원');assert.equal(f.input('model').value,'Retain after error');pane.destroy();
});
test('pending actions are single-flight and status or late completion cannot mutate an unloaded pane',async()=>{
 const f=fixture(),pending=deferred();let calls=0;f.runtime.runSettingAction=()=>{calls++;return pending.promise;};const pane=f.mount();await pane.ready;pane.selectCategory('metrics');const action=f.row('refresh').querySelector('button');action.dispatchEvent(new f.win.Event('click'));action.dispatchEvent(new f.win.Event('click'));assert.equal(calls,1);assert.equal(action.disabled,true);const before=f.doc.body.textContent;pane.destroy();pending.resolve();await settle();assert.equal(f.doc.body.textContent,before);
});
test('initial loading errors are reported and retry preserves other dirty inputs',async()=>{
 const f=fixture();let fail=true;f.runtime.getSetting=key=>{if(key==='speed'&&fail)throw Error('not loaded');return f.values[key];};const pane=f.mount();await pane.ready;assert.match(f.doc.querySelector('.scs-message').textContent,/1개 설정/);f.edit('label','Local draft');fail=false;await f.click('설정 다시 읽기');assert.equal(f.input('label').value,'Local draft');assert.equal(f.input('speed').value,'100');assert.match(f.doc.querySelector('.scs-message').textContent,/불러왔습니다/);pane.destroy();
});
test('fragment initialization is idempotent and the settings script exposes the facade to the pane window',async()=>{
 const f=fixture();f.win.Zotero={StyleCustom:f.runtime};const code=fs.readFileSync(new URL('../src/settings.js',import.meta.url),'utf8');const sandbox={document:f.doc,Zotero:f.win.Zotero};vm.runInNewContext(code,sandbox);assert.equal(typeof f.win.CustomStyleSettings.init,'function');const first=await f.win.CustomStyleSettings.init(f.doc),second=await f.win.CustomStyleSettings.init(f.doc);assert.equal(first,second);assert.equal(f.doc.querySelectorAll('.scs-nav').length,1);f.win.dispatchEvent(new f.win.Event('unload'));first.destroy();
 const fragment=fs.readFileSync(new URL('../content/preferences.xhtml',import.meta.url),'utf8');assert.match(fragment,/event\.waitUntil\(window\.CustomStyleSettings\.init\(document\)\)/);
});

test('pending value loading cannot overwrite an input edit and Apply remains available after a save race',async()=>{
 const f=fixture(),initial=deferred();f.runtime.getSetting=key=>key==='label'?initial.promise:f.values[key];const pane=f.mount();f.edit('label','Typed before load');initial.resolve('server value');await pane.ready;assert.equal(f.input('label').value,'Typed before load');
 const pending=deferred();f.runtime.setSetting=()=>pending.promise;f.edit('label','Submitted');const apply=f.row('label').querySelector('button');apply.dispatchEvent(new f.win.Event('click'));f.edit('label','server value');pending.resolve();await settle();assert.equal(f.input('label').value,'server value');assert.equal(apply.disabled,false);assert.match(f.row('label').textContent,/새 입력/);pane.destroy();
});
test('category reset retains edits made after the reset request and does not repeat while pending',async()=>{
 const f=fixture(),pending=deferred();let calls=0;f.runtime.resetSettings=()=>{calls++;return pending.promise;};const pane=f.mount();await pane.ready;pane.selectCategory('ai');f.edit('model','Before reset');const reset=f.doc.querySelector('[aria-label="번역·AI 기본값 복원"]');reset.dispatchEvent(new f.win.Event('click'));reset.dispatchEvent(new f.win.Event('click'));f.edit('model','Typed while reset waited');pending.resolve();await settle();assert.equal(calls,1);assert.equal(f.input('model').value,'Typed while reset waited');assert.equal(f.values.secret,'masked-value');pane.destroy();
});
test('category keyboard navigation moves visible content and keeps a stable focus target',async()=>{
 const f=fixture(),pane=f.mount();await pane.ready;const first=f.doc.querySelector('.scs-nav button');first.focus();const event=new f.win.Event('keydown',{bubbles:true,cancelable:true});Object.assign(event,{key:'ArrowDown'});first.dispatchEvent(event);assert.equal(f.doc.activeElement.dataset.category,Schema.schema.categories[1].id);assert.equal(f.doc.querySelector('.scs-category[data-category="'+Schema.schema.categories[1].id+'"]').hidden,false);pane.destroy();
});

test('Apply displays the backend canonical value without losing a newer draft',async()=>{
 const f=fixture(),pane=f.mount();await pane.ready;f.runtime.setSetting=async(key,value)=>value.trim();f.edit('label','  normalized  ');await f.click('이름 적용');assert.equal(f.input('label').value,'normalized');assert.equal(f.row('label').querySelector('button').disabled,true);pane.destroy();
});

test('the start-here block lists only the blank keys and sends each to its field',async()=>{
 const f=fixture(Schema.schema),pane=f.mount();await pane.ready;
 const block=f.doc.querySelector('.scs-first');
 assert.ok(block&&!block.hidden,'a fresh profile is told what to fill first');
 const shown=()=>[...f.doc.querySelectorAll('.scs-first-list button')].filter(b=>!b.hidden).map(b=>b.dataset.first);
 // The AI row is the server choice ('AI 서버'); the address box is shown only for '직접 입력'.
 assert.deepEqual(shown(),['openalexApiKey','aiServer','deeplApiKey','citationEmail'],'the key that turns the citation column on comes first; the email, which costs privacy, last');
 assert.ok(block.textContent.includes('없으면 인용 수 열이 비어 있습니다'),'each one says what it unlocks');
 const row=f.doc.querySelector('[data-first="aiServer"]');
 row.dispatchEvent(new f.win.Event('click',{bubbles:true}));await settle();
 assert.equal(f.doc.querySelector('.scs-category[data-category="ai"]').hidden,false,'it opens the category');
 assert.equal(f.doc.activeElement,f.input('aiServer'),'and lands in the field');
 f.edit('citationEmail','someone@example.org');await f.click('연락 이메일 (선택) 적용');await settle();
 assert.ok(!shown().includes('citationEmail'),'a filled key leaves the block');
 pane.destroy();
});
test('start here: a Korean Zotero with the language never chosen is offered 한국어 first; what was found by itself (the bridge, Translate for Zotero, a key in ZotPoP) is not asked for',async()=>{
 const f=fixture(Schema.schema);
 f.runtime.setupHints=()=>({suggestLanguage:'ko-KR',openalexInherited:true,translator:'pdftranslate',ai:{available:true,source:'bridge',label:'Claude 계정 (이 컴퓨터)'}});
 const pane=f.mount();await pane.ready;
 const shown=()=>[...f.doc.querySelectorAll('.scs-first-list button')].filter(b=>!b.hidden).map(b=>b.dataset.first);
 assert.deepEqual(shown(),['language','citationEmail'],'language first; the AI, translation and OpenAlex rows are not asked for when found (the OpenAlex key typed into ZotPoP counts)');
 assert.deepEqual([...f.doc.querySelector('.scs-first').children].map(part=>part.className),['scs-first-head','scs-first-list'],'a head and the rows, nothing more');
 const row=f.doc.querySelector('[data-first="language"]');
 assert.match(row.textContent,/Zotero/);
 row.dispatchEvent(new f.win.Event('click',{bubbles:true}));await settle();
 assert.equal(f.doc.activeElement,f.input('language'),'the press lands on the language menu');
 // Choosing a language (either one) takes the row away.
 f.edit('language','ko-KR','change');await settle();
 assert.ok(!shown().includes('language'));
 pane.destroy();
});
test('start here without a bridge says how to get one, and a DeepL key row says Translate for Zotero would do instead',async()=>{
 const f=fixture(Schema.schema);
 f.runtime.setupHints=()=>({suggestLanguage:null,translator:null,ai:{available:false,source:'none'}});
 const pane=f.mount();await pane.ready;
 assert.match(f.doc.querySelector('[data-first="aiServer"]').textContent,/플러그인 폴더에서 실행: bridge\/install\.sh/);
 assert.match(f.doc.querySelector('[data-first="deeplApiKey"]').textContent,/Translate for Zotero/);
 pane.destroy();
});
test('추천 끄기 takes the start-here block away for good, says where it is turned on again, and there it comes back',async()=>{
 const f=fixture(Schema.schema),pane=f.mount();await pane.ready;
 const block=f.doc.querySelector('.scs-first'),off=[...block.querySelectorAll('button')].find(one=>one.textContent==='추천 끄기');
 assert.ok(!block.hidden&&off.closest('.scs-first-head'),'beside the heading');
 await f.click('추천 끄기');
 assert.deepEqual(f.calls.at(-1),['set','setupTips',false]);assert.equal(block.hidden,true);
 assert.equal(f.doc.querySelector('.scs-message').textContent,'추천을 껐습니다. 메뉴·디자인의 ‘비어 있는 설정 추천’에서 다시 켤 수 있습니다.');
 await pane.refreshStatus();assert.equal(block.hidden,true,'whatever else is still blank');
 pane.destroy();
 const g=fixture(Schema.schema);g.values.setupTips=false;const again=g.mount();
 assert.equal(g.doc.querySelector('.scs-first').hidden,true,'not even for a moment when the settings are opened');
 await again.ready;assert.equal(g.doc.querySelector('.scs-first').hidden,true);
 g.edit('setupTips',true,'change');await settle();assert.equal(g.doc.querySelector('.scs-first').hidden,false);
 // Not saved: the block stays, and says why.
 g.runtime.setSetting=async()=>{throw Error('disk full');};await g.click('추천 끄기');
 assert.equal(g.doc.querySelector('.scs-first').hidden,false);assert.match(g.doc.querySelector('.scs-message').textContent,/disk full/);
 again.destroy();
});
test('with nothing left to fill there is no start-here block',async()=>{
 const f=fixture(Schema.schema);f.runtime.setupHints=()=>({openalexInherited:true,translator:'pdftranslate',ai:{available:true,source:'bridge'}});f.values.citationEmail='someone@example.org';
 const pane=f.mount();await pane.ready;assert.equal(f.doc.querySelector('.scs-first').hidden,true);pane.destroy();
});
test('동기화 is one page: the place first, then only what belongs to it, and the PDF rows once PDFs are kept there',async()=>{
 const f=fixture(Schema.schema),pane=f.mount();await pane.ready;pane.selectCategory('sync');
 const shown=()=>[...f.doc.querySelectorAll('.scs-category[data-category="sync"] [data-setting]')].filter(row=>!row.hidden).map(row=>row.dataset.setting);
 assert.deepEqual(shown(),['syncPlace','webdavStatus','open-file-sync','syncRecords']);
 f.edit('syncRecords',true,'change');await settle();
 assert.deepEqual(shown(),['syncPlace','webdavStatus','open-file-sync','syncRecords','syncStatus','sync-now']);
 f.edit('syncPlace','folder','change');await settle();
 assert.deepEqual(shown(),['syncPlace','driveFolder','syncRecords','syncStatus','sync-now','drivePDFs']);
 f.edit('drivePDFs',true,'change');await settle();
 assert.deepEqual(shown().slice(-4),['drivePDFs','pdfStatus','pdf-move','pdf-paths']);
 f.edit('syncPlace','webdav','change');await settle();assert.ok(!shown().some(key=>/pdf|drive/i.test(key)));
 pane.destroy();
});
test('구글 드라이브에 바로 연결 brings a guide of three steps, the two fields and the button while nobody is signed in; signed in, the way out and the PDFs\' choice stand there instead',async()=>{
 const f=fixture(Schema.schema);let word='off',notice='';const asked=[];f.values.syncPlace='google';
 f.runtime.settingWord=key=>key==='googleStatus'?word:'';f.runtime.settingNotice=async key=>{asked.push(key);return key==='googlePDFs'?notice:'';};
 const pane=f.mount();await pane.ready;await settle();pane.selectCategory('sync');
 const shown=()=>Schema.schema.settings.filter(spec=>spec.category==='sync'&&!f.row(spec.key).hidden).map(spec=>spec.key),next=async value=>{word=value;await pane.refreshStatus();await settle();};
 const FIRST=['syncPlace','googleStatus','googleGuide','googleClientId','googleClientSecret'],FIELDS=['syncPlace','googleStatus','googleClientId','googleClientSecret'];
 assert.deepEqual(shown(),[...FIRST,'google-connect','syncRecords','googlePDFs']);
 const steps=[...f.row('googleGuide').querySelectorAll('ol.scs-steps>li')];assert.equal(steps.length,3);assert.equal(f.row('googleGuide').querySelector('.scs-value').hidden,true,'a guide has no value to show');
 assert.deepEqual(steps.map(step=>[...step.querySelectorAll('button')].map(button=>[button.textContent,button.getAttribute('data-opens')])),[[['앱 만들기 페이지 열기','browser'],['자세한 안내 보기','browser']],[['API 페이지 열기','browser']],[]]);
 // The Drive API is not turned on yet: the guide stays, and there is somebody to sign out.
 await next('api');assert.deepEqual(shown(),[...FIRST,'google-disconnect','syncRecords','googlePDFs']);
 asked.length=0;notice='이 컴퓨터에 PDF 3개가 있습니다.';await next('on');assert.deepEqual(shown(),[...FIELDS,'google-disconnect','syncRecords','googlePDFs']);
 assert.deepEqual(asked,['googlePDFs'],'what it says depends on it');assert.equal(f.row('googlePDFs').querySelector('.scs-notice').textContent,notice);
 await next('on');assert.deepEqual(asked,['googlePDFs'],'nothing is asked again while nothing changes');
 notice='';f.edit('googlePDFs','open','change');await settle();
 assert.deepEqual(shown(),[...FIELDS,'google-disconnect','syncRecords','googlePDFs','googlePDFStatus','sync-now'],'the PDFs alone can be asked for at once');assert.equal(f.row('googlePDFs').querySelector('.scs-notice').hidden,true);
 f.edit('syncPlace','folder','change');await settle();assert.ok(!shown().some(key=>/google|sync-now/i.test(key)));
 // Found by a word of its steps.
 f.edit('syncPlace','google','change');await settle();await next('off');const search=f.doc.querySelector('input[type="search"]');search.value='Enable';search.dispatchEvent(new f.win.Event('input',{bubbles:true}));assert.equal(f.row('googleGuide').hidden,false);
 pane.destroy();
});
test('while the sign-in waits for the browser the guide and the button stay, with what is to be done there said under it, and no longer',async()=>{
 const f=fixture(Schema.schema);let word='off';f.values.syncPlace='google';f.runtime.settingWord=key=>key==='googleStatus'?word:'';f.runtime.runSettingAction=async()=>{word='waits';return '브라우저에서 구글 로그인을 마치세요.';};
 const pane=f.mount();await pane.ready;pane.selectCategory('sync');const says=()=>f.row('google-connect').querySelector('.scs-feedback').textContent,shown=()=>['googleGuide','google-connect','google-disconnect'].filter(key=>!f.row(key).hidden),next=async value=>{word=value;await pane.refreshStatus();await settle();};
 await f.click('구글에 연결하기');assert.deepEqual([says(),shown()],['브라우저에서 구글 로그인을 마치세요.',['googleGuide','google-connect']]);await next('waits');assert.match(says(),/마치세요/);
 // Nobody came back for ten minutes, or Google has refused it: the line above says so.
 await next('off');assert.deepEqual([says(),shown()],['',['googleGuide','google-connect']]);
 await f.click('구글에 연결하기');assert.match(says(),/마치세요/);await next('on');assert.deepEqual([says(),shown()],['',['google-disconnect']]);pane.destroy();
});
test('all that was typed for Google is saved, though the window is closed while the button works',async()=>{
 const f=fixture(Schema.schema),held=deferred(),given=[];f.values.syncPlace='google';f.runtime.settingWord=()=>'off';f.runtime.setSetting=async(key,value)=>{given.push([key,value]);await held.promise;return value;};
 const pane=f.mount();await pane.ready;pane.selectCategory('sync');f.edit('googleClientId','made-up-id');f.edit('googleClientSecret','made-up-secret');await f.click('구글에 연결하기');pane.destroy();held.resolve();await settle();
 assert.deepEqual(given,[['googleClientId','made-up-id'],['googleClientSecret','made-up-secret']]);assert.deepEqual(f.calls.at(-1),['action','googleConnect'],'and what was pressed is done');
});
test('what was typed for Google is saved by the buttons that need it, and one that cannot be saved stops them',async()=>{
 const f=fixture(Schema.schema);f.values.syncPlace='google';f.runtime.settingWord=()=>'off';
 const done=[],set=f.runtime.setSetting;f.runtime.setSetting=async(key,value)=>{done.push(['set',key,value]);await set(key,value);};let answer='브라우저에서 구글 로그인을 마치세요.';
 f.runtime.runSettingAction=async action=>{done.push(['action',action]);if(answer instanceof Error)throw answer;return answer;};
 const pane=f.mount();await pane.ready;pane.selectCategory('sync');
 await f.click('앱 만들기 페이지 열기');assert.deepEqual(done.splice(0),[['action','googleAppPage']]);assert.equal(f.row('googleGuide').querySelector('.scs-feedback').textContent,'','a page that opens says enough');
 f.edit('googleClientId','made-up-id');await f.click('API 페이지 열기');assert.deepEqual(done.splice(0),[['set','googleClientId','made-up-id'],['action','googleAPIPage']],'the page is that of the app entered just now');
 f.edit('googleClientSecret','made-up-secret');await f.click('구글에 연결하기');assert.deepEqual(done.splice(0),[['set','googleClientSecret','made-up-secret'],['action','googleConnect']]);
 assert.match(f.row('google-connect').querySelector('.scs-feedback').textContent,/로그인을 마치세요/);assert.equal(f.row('google-connect').querySelector('button').getAttribute('data-opens'),'browser');
 answer=new Error('made up');await f.click('자세한 안내 보기');assert.match(f.row('googleGuide').querySelector('.scs-feedback').textContent,/실행하지 못했습니다: made up/);answer='';await f.click('자세한 안내 보기');assert.equal(f.row('googleGuide').querySelector('.scs-feedback').textContent,'');
 done.length=0;f.runtime.setSetting=async()=>{throw new Error('made up, too');};f.edit('googleClientId','another');await f.click('구글에 연결하기');
 assert.deepEqual(done,[]);assert.match(f.row('google-connect').querySelector('.scs-feedback').textContent,/made up, too/);assert.equal(f.input('googleClientId').value,'another');
 pane.destroy();
});
test('a folder is picked in the system\'s window and saved at once; typed, it waits for 적용; left blank, the field says which one is used',async()=>{
 const f=fixture(Schema.schema);f.values.syncPlace='folder';let picked='/drive/Zotero',notice='';const asked=[];
 f.runtime.pickFolder=async(key,win)=>{asked.push([key,win===f.win]);if(picked instanceof Error)throw picked;return picked;};f.runtime.settingHint=async key=>key==='driveFolder'&&!f.values.driveFolder?'/found/Zotero':'';f.runtime.settingNotice=async key=>key==='driveFolder'?notice:'';
 const pane=f.mount();await pane.ready;await settle();pane.selectCategory('sync');
 const row=f.row('driveFolder'),pick=[...row.querySelectorAll('button')].find(one=>one.textContent==='고르기'),apply=[...row.querySelectorAll('button')].find(one=>one.textContent==='적용');
 assert.equal(f.input('driveFolder').getAttribute('placeholder'),'/found/Zotero');assert.equal(apply.hidden,true,'nothing to apply');
 assert.equal(pick.getAttribute('data-opens'),'external','the self-check leaves it alone');
 notice='고른 폴더가 지금 없습니다.';
 await f.click('드라이브 폴더 고르기');
 assert.deepEqual(asked,[['driveFolder',true]]);assert.deepEqual(f.calls.at(-1),['set','driveFolder','/drive/Zotero']);assert.equal(f.input('driveFolder').value,'/drive/Zotero');assert.equal(apply.hidden,true);
 assert.equal(f.input('driveFolder').getAttribute('placeholder'),'');assert.equal(row.querySelector('.scs-notice').textContent,notice,'what is the matter with it is asked again');
 picked='';const before=f.calls.length;await f.click('드라이브 폴더 고르기');assert.equal(f.calls.length,before,'closed without choosing');
 picked=new Error('no window');await f.click('드라이브 폴더 고르기');assert.match(row.textContent,/폴더를 고르지 못했습니다: no window/);
 f.edit('driveFolder','/typed');assert.equal(apply.hidden,false);assert.equal(f.values.driveFolder,'/drive/Zotero');
 f.runtime.setSetting=async()=>{throw Error('그 폴더가 이 컴퓨터에 없습니다. 폴더를 만든 뒤 다시 고르세요.');};
 await f.click('드라이브 폴더 적용');assert.match(row.textContent,/적용하지 못했습니다: 그 폴더가 이 컴퓨터에 없습니다/);assert.equal(f.input('driveFolder').value,'/typed','and it is there to be put right');
 pane.destroy();
});
test('an action that failed once shows its later success as a success, and number fields always say their range',async()=>{
 const f=fixture();let fail=true;f.runtime.runSettingAction=async()=>{if(fail){fail=false;throw new Error('선택한 문헌이 없습니다.');}return '조회했습니다.';};
 const pane=f.mount();await pane.ready;pane.selectCategory('metrics');
 await f.click('지표 새로고침');assert.equal(f.row('refresh').dataset.error,'true');
 await f.click('지표 새로고침');assert.equal(f.row('refresh').dataset.error,'false','not left in the error style');
 pane.selectCategory('reader');
 assert.match(f.row('speed').querySelector('.scs-help').textContent,/허용 10–500/,'the range beside the description, not instead of it');
 pane.destroy();
});
test('a switch that needs a partner says which, while the partner is off',async()=>{
 const f=fixture(Schema.schema);f.values['feature.ReadUnreadStatus']=true;f.values.unreadBold=false;
 const pane=f.mount();await pane.ready;
 const need=f.row('feature.ReadUnreadStatus').querySelector('.scs-need');
 assert.ok(need&&!need.hidden,'the notice shows');
 assert.match(need.textContent,/안 읽은 제목 굵게/);
 f.edit('unreadBold',true,'change');await settle();
 assert.equal(need.hidden,true,'and goes once the partner is on');
 pane.destroy();
});
test('choosing a language says the item list keeps its column names until Zotero restarts',async()=>{
 const f=fixture(Schema.schema);const pane=f.mount();await pane.ready;
 const row=f.row('language');const select=row.querySelector('select');
 const other=[...select.querySelectorAll('option')].map(o=>o.getAttribute('value')).find(v=>v!==select.value);
 f.edit('language',other,'change');await settle();
 assert.match(row.querySelector('.scs-feedback').textContent,/다시 시작하면 바뀝니다/);
 pane.destroy();
});
test('an unreadable PDF colour pair is saved on the way to another but the pane says it is not painted',async()=>{
 const f=fixture(Schema.schema);f.values.readerCustomBackground='#000000';f.values.readerCustomForeground='#252a31';
 const pane=f.mount();await pane.ready;
 const note=f.row('readerCustomForeground').querySelector('.scs-need');
 assert.equal(note.hidden,false);assert.match(note.textContent,/PDF에 칠하지 않습니다/);
 f.edit('readerCustomForeground','#ffffff');await settle();
 assert.equal(note.hidden,true,'white on black reads, and the note goes');
 pane.destroy();
});

test('the local AI model, the reasoning level and the two instruction boxes are typed settings whose defaults change nothing',async()=>{
 const {default:Assist}=await import('../src/assist.js');
 const row=key=>Schema.schema.settings.find(s=>s.key===key);
 for(const key of ['aiLocalModel','aiEffort','aiSystemPrompt','aiExplainPrompt'])assert.equal(row(key).category,'ai',key);
 assert.equal(row('aiLocalModel').type,'select');assert.equal(row('aiLocalModel').default,'auto');
 assert.deepEqual(row('aiLocalModel').options.map(o=>o.value),['auto','sonnet','opus','haiku','fable','custom']);
 // The account's default ChatGPT model is offered by the runtime while the bridge names none; still a value.
 assert.equal(Schema.validate('aiLocalModel','chatgpt'),'chatgpt');
 assert.equal(row('aiEffort').type,'select');assert.equal(row('aiEffort').default,'auto');
 assert.deepEqual(row('aiEffort').options.map(o=>o.value),['auto',...Assist.EFFORTS],'every level offered is one the request may carry');
 for(const key of ['aiSystemPrompt','aiExplainPrompt']){assert.equal(row(key).type,'textarea');assert.equal(row(key).default,'');}
 assert.equal(Schema.validate('aiEffort','xhigh'),'xhigh');assert.equal(Schema.validate('aiLocalModel','custom'),'custom');
 assert.throws(()=>Schema.validate('aiEffort','ultra'),/목록의 값/);
 // A ChatGPT model name of the form the bridge lists is a choice too; anything else is still refused.
 assert.equal(Schema.validate('aiLocalModel','gpt-4o'),'gpt-4o');assert.throws(()=>Schema.validate('aiLocalModel','llama3'),/목록의 값/);
 assert.equal(Schema.validate('aiSystemPrompt','존댓말로 답하기'),'존댓말로 답하기');
 // The picker sits above the model box it refers to, with the level right under it.
 const keys=Schema.schema.settings.filter(s=>s.category==='ai').map(s=>s.key);
 assert.ok(keys.indexOf('aiLocalModel')<keys.indexOf('aiEffort')&&keys.indexOf('aiEffort')<keys.indexOf('aiModel'));
 // Each choice of the picker means that model to the bridge, and the defaults ask for what was asked before.
 for(const o of row('aiLocalModel').options.filter(o=>!['auto','custom'].includes(o.value)))assert.equal(Assist.bridgeChoice(k=>({aiLocalModel:o.value})[k]).model,o.value);
 assert.deepEqual(Assist.bridgeChoice(k=>row(k)?row(k).default:undefined),{model:'claude',effort:null});
 const prefs=fs.readFileSync(new URL('../prefs.js',import.meta.url),'utf8');
 for(const [key,value] of [['aiLocalModel','auto'],['aiEffort','auto'],['aiSystemPrompt',''],['aiExplainPrompt','']])assert.ok(prefs.includes(`pref("extensions.style-custom.${key}", "${value}");`),key+' has its default in prefs.js');
});

test('start here names the bridge installer of the computer it runs on: install.ps1 through PowerShell on Windows',async()=>{
 const f=fixture(Schema.schema);
 f.runtime.setupHints=()=>({suggestLanguage:null,translator:null,ai:{available:false,source:'none'}});
 f.runtime.assist={installCommand:()=>'powershell -ExecutionPolicy Bypass -File bridge\\install.ps1'};
 // On Windows the pane installs the bridge itself, so the button comes first and the command after it.
 f.runtime.isWindows=()=>true;
 const pane=f.mount();await pane.ready;
 const why=f.doc.querySelector('[data-first="aiServer"]').textContent;
 assert.ok(why.includes('기본값인 이 컴퓨터의 AI 브리지를 쓰려면 번역·AI의 ‘AI 브리지 설치·업데이트’를 누르세요. 직접 설치하려면: powershell -ExecutionPolicy Bypass -File bridge\\install.ps1'),why);
 assert.doesNotMatch(why,/install\.sh|이 Mac/);
 pane.destroy();
});
test('the AI bridge rows show on Windows only, say what their buttons open, and a running install rewrites the line under its button until it answers (on macOS too, in its own words)',async()=>{
 const keys=['bridgeSetupStatus','bridgeSetupTools','bridgeSetupVoices','bridge-setup','bridge-login-claude','bridge-login-codex','bridge-check','bridge-remove'];
 assert.deepEqual(Schema.schema.settings.filter(spec=>spec.platform).map(spec=>spec.key),keys);
 for(const key of keys)assert.deepEqual(Schema.schema.settings.find(spec=>spec.key===key).platform,['windows','mac'],key);
 assert.ok(Schema.schema.settings.findIndex(spec=>spec.key==='bridge-remove')<Schema.schema.settings.findIndex(spec=>spec.key==='aiEndpoint'),'above the server address');
 // Elsewhere (Linux, or a runtime that cannot tell) the rows are there but hidden, even from a search that matches them.
 const other=fixture(Schema.schema),otherPane=other.mount();await otherPane.ready;otherPane.selectCategory('ai');
 for(const key of keys)assert.equal(other.row(key).hidden,true,key);
 const search=other.doc.querySelector('[aria-label="Zotelier 설정 검색"]');search.value='AI 브리지 설치';search.dispatchEvent(new other.win.Event('input'));
 assert.equal(other.row('bridge-setup').hidden,true);otherPane.destroy();
 const linux=fixture(Schema.schema);linux.runtime.platform=()=>'linux';const linuxPane=linux.mount();await linuxPane.ready;linuxPane.selectCategory('ai');
 for(const key of keys)assert.equal(linux.row(key).hidden,true,key);
 linuxPane.destroy();
 // On macOS they show too, and say what install.sh does there: a LaunchAgent, a Terminal window, the Mac's voices.
 const mac=fixture(Schema.schema);mac.runtime.platform=()=>'mac';const macPane=mac.mount();await macPane.ready;macPane.selectCategory('ai');
 for(const key of keys)assert.equal(mac.row(key).hidden,false,key);
 const said=key=>mac.row(key).textContent;
 assert.match(said('bridge-setup'),/~\/Library\/Application Support\/StyleCustomBridge/);assert.match(said('bridge-setup'),/LaunchAgent/);
 assert.match(said('bridge-login-claude'),/터미널 창을 열어 claude auth login을 실행합니다/);
 assert.match(said('bridge-login-codex'),/터미널 창을 열어 codex login을 실행합니다/);
 assert.match(said('bridgeSetupVoices'),/macOS 음성/);assert.match(said('bridge-remove'),/LaunchAgent/);assert.match(said('bridgeSetupTools'),/~\/\.local/);
 for(const key of keys)assert.doesNotMatch(said(key),/Windows|PowerShell|시작 프로그램/,key);
 const macSearch=mac.doc.querySelector('[aria-label="Zotelier 설정 검색"]');macSearch.value='LaunchAgent';macSearch.dispatchEvent(new mac.win.Event('input'));
 assert.equal(mac.row('bridge-setup').hidden,false,'a search finds the words a Mac shows');
 macPane.destroy();
 // On Windows they show, and every button that starts something outside the pane says so.
 const f=fixture(Schema.schema);f.runtime.isWindows=()=>true;
 let status='AI 브리지 없음';const getSetting=f.runtime.getSetting;f.runtime.getSetting=key=>key==='bridgeSetupStatus'?status:getSetting(key);
 const pending=deferred(),seen=[];
 f.runtime.runSettingAction=async(action,options)=>{seen.push(action);options.progress('설치 파일을 준비하는 중…');await pending.promise;options.progress('Codex를 설치하는 중… (npm, 몇 분 걸릴 수 있습니다)');return '설치를 마쳤습니다.';};
 const pane=f.mount();await pane.ready;pane.selectCategory('ai');
 for(const key of keys)assert.equal(f.row(key).hidden,false,key);
 assert.match(f.row('bridge-setup').textContent,/Windows 시작 프로그램 항목/,'Windows keeps its own words');
 assert.match(f.row('bridge-login-claude').textContent,/PowerShell 창을 열어 claude auth login을 실행합니다/);
 assert.equal(f.row('bridgeSetupStatus').querySelector('output').textContent,'AI 브리지 없음');
 assert.equal(f.input('bridgeSetupTools').value,'both');assert.equal(f.input('bridgeSetupVoices').checked,false);
 const opens=key=>f.row(key).querySelector('button').getAttribute('data-opens');
 assert.deepEqual(['bridge-setup','bridge-login-claude','bridge-login-codex','bridge-check','bridge-remove'].map(opens),['installer','window','window','installer','installer']);
 f.row('bridge-setup').querySelector('button').dispatchEvent(new f.win.Event('click',{bubbles:true}));await settle();
 const line=f.row('bridge-setup').querySelector('.scs-feedback');
 assert.deepEqual(seen,['bridgeSetup']);
 assert.equal(line.textContent,'설치 파일을 준비하는 중…','the step replaces 실행하는 중…');
 status='AI 브리지 실행 중 (127.0.0.1:47823) · Claude Code 로그인됨 · Codex 로그인 필요';
 pending.resolve();await settle();
 assert.equal(line.textContent,'설치를 마쳤습니다.','the answer replaces the last step');
 assert.equal(f.row('bridgeSetupStatus').querySelector('output').textContent,status,'the status line is read again after the button');
 pane.destroy();
});

test('메뉴에 보일 모델 is a row of boxes: the Claude models and after them the ChatGPT models the bridge names, each checked unless it was left out; a box is saved at once as what is left unchecked; one left out earlier that the list no longer shows stays left out, and one Codex adds comes checked',async()=>{
 const f=fixture(Schema.schema);
 let listed=Promise.resolve([{value:'gpt-a',label:'ChatGPT · GPT-A'},{value:'gpt-b',label:'ChatGPT · GPT-B'}]);
 f.runtime.settingOptions=async key=>key==='aiMenuHidden'||key==='aiLocalModel'?listed:[];
 f.values.aiMenuHidden='opus,gpt-b,gpt-gone';
 const pane=f.mount();await pane.ready;await settle();pane.selectCategory('ai');
 const row=f.row('aiMenuHidden'),boxes=()=>[...row.querySelectorAll('input[type="checkbox"]')],box=v=>boxes().find(b=>b.getAttribute('value')===v);
 assert.equal(row.hidden,false,'a row of the bridge');
 const group=row.querySelector('fieldset.scs-checklist');
 assert.ok(group);assert.equal(group.getAttribute('aria-labelledby'),row.querySelector('.scs-label').id,'the boxes are named by the row');
 assert.deepEqual(boxes().map(b=>[b.getAttribute('value'),b.parentNode.textContent,b.checked]),[['sonnet','Claude Sonnet',true],['opus','Claude Opus',false],['haiku','Claude Haiku (가장 빠름)',true],['fable','Claude Fable',true],['gpt-a','ChatGPT · GPT-A',true],['gpt-b','ChatGPT · GPT-B',false]]);
 assert.equal(row.querySelector('.scs-value > button').hidden,true,'saved the moment a box changes: no 적용');
 const flip=(v,on)=>{box(v).checked=on;box(v).dispatchEvent(new f.win.Event('change',{bubbles:true}));};
 flip('haiku',false);await settle();
 assert.deepEqual(f.calls.at(-1),['set','aiMenuHidden','gpt-gone,opus,haiku,gpt-b'],'what is left unchecked, with the one the list no longer shows');
 flip('opus',true);await settle();
 assert.deepEqual(f.calls.at(-1),['set','aiMenuHidden','gpt-gone,haiku,gpt-b']);
 assert.equal(row.getAttribute('data-dirty'),'false');
 // The bridge's buttons can change the list: read again, a model Codex adds comes checked and one left out stays out.
 listed=Promise.resolve([{value:'gpt-a',label:'ChatGPT · GPT-A'},{value:'gpt-gone',label:'ChatGPT · GPT-Gone'},{value:'gpt-new',label:'ChatGPT · GPT-New'}]);
 f.runtime.runSettingAction=async()=>'설치를 마쳤습니다.';
 await f.click('AI 브리지 설치·업데이트');await settle();
 assert.deepEqual(boxes().map(b=>[b.getAttribute('value'),b.checked]),[['sonnet',true],['opus',true],['haiku',false],['fable',true],['gpt-a',true],['gpt-gone',false],['gpt-new',true]]);
 flip('gpt-new',false);await settle();
 assert.deepEqual(f.calls.at(-1),['set','aiMenuHidden','gpt-b,haiku,gpt-gone,gpt-new'],'gpt-b, no longer listed, is still left out');
 // Another server: the row goes with the bridge's model and level.
 f.edit('aiServer','openai','change');await settle();
 assert.equal(row.hidden,true);
 // The value: what is left unchecked, each of the list or of a ChatGPT model's form; 자동 is always in the menu.
 assert.equal(Schema.validate('aiMenuHidden',''),'');assert.equal(Schema.validate('aiMenuHidden','opus, gpt-6-luna'),'opus, gpt-6-luna');
 assert.throws(()=>Schema.validate('aiMenuHidden','auto'),/목록의 값/);assert.throws(()=>Schema.validate('aiMenuHidden','opus,llama3'),/목록의 값/);
 assert.throws(()=>Schema.validate('aiMenuHidden',['opus']),/목록의 값/);
 pane.destroy();
});

test('AI 서버 shows only the rows that mean something for the server chosen, and 로컬 AI 모델 lists the ChatGPT models the bridge names',async()=>{
 const f=fixture(Schema.schema);
 let release,asked=0,listed=new Promise(resolve=>{release=resolve;});
 f.runtime.settingOptions=async key=>{if(key!=='aiLocalModel')return [];asked++;return listed;};
 // As runtime.js does: AI 서버 writes the server address.
 const servers={openai:'https://api.openai.com/v1/chat/completions',ollama:'http://localhost:11434/v1/chat/completions'},set=f.runtime.setSetting;
 // And each server has its own API key.
 f.runtime.setSetting=async(key,value)=>{await set(key,value);if(key==='aiServer'){f.values.aiEndpoint=value==='bridge'?'':servers[value]||f.values.aiEndpoint;f.values.aiKey=value==='openai'?'sk-openai-test':'';}return value;};
 f.values.aiLocalModel='gpt-b';
 const pane=f.mount();await settle();pane.selectCategory('ai');
 const rows=['aiEndpoint','aiLocalModel','aiEffort','aiModel','aiKey'],visible=()=>rows.map(key=>!f.row(key).hidden);
 assert.equal(f.input('aiServer').value,'bridge');
 assert.deepEqual(visible(),[false,true,true,false,false],'the bridge: its model and level; no address, model name or key');
 assert.equal(f.input('aiLocalModel').value,'gpt-b','a model chosen earlier shows as chosen before the list comes');
 assert.ok(f.input('aiLocalModel').querySelector('option[value="gpt-b"]'),'with a line of its own, so the menu does not show a blank');
 release([{value:'gpt-a',label:'ChatGPT · GPT-A'},{value:'gpt-b',label:'ChatGPT · GPT-B'}]);await pane.ready;await settle();
 const select=f.input('aiLocalModel'),values=()=>[...select.querySelectorAll('option')].map(o=>o.getAttribute('value'));
 assert.deepEqual(values(),['auto','sonnet','opus','haiku','fable','gpt-a','gpt-b','custom'],'after Claude Fable, before ‘직접 입력’');
 assert.equal(select.querySelector('option[value="gpt-b"]').textContent,'ChatGPT · GPT-B','a model is named as the list writes it');
 assert.equal(select.value,'gpt-b');
 f.edit('aiLocalModel','gpt-a','change');await settle();
 assert.deepEqual(f.calls.at(-1),['set','aiLocalModel','gpt-a'],'a listed model is saved like any other choice');
 // The bridge's buttons can change the list (an update to 1.4.0): it is read again, and the model chosen stays chosen.
 f.runtime.runSettingAction=async()=>'설치를 마쳤습니다.';
 let before=asked;listed=Promise.resolve([{value:'gpt-b',label:'ChatGPT · GPT-B'}]);
 await f.click('AI 브리지 설치·업데이트');await settle();
 assert.ok(asked>before,'read again after a bridge button');
 assert.equal(select.value,'gpt-a');assert.ok(select.querySelector('option[value="gpt-a"]'),'a choice the new list lacks keeps its line');
 listed=Promise.resolve([{value:'gpt-a',label:'ChatGPT · GPT-A'},{value:'gpt-b',label:'ChatGPT · GPT-B'}]);
 const search=f.doc.querySelector('[aria-label="Zotelier 설정 검색"]');search.value='GPT-A';search.dispatchEvent(new f.win.Event('input'));
 assert.equal(f.row('aiLocalModel').hidden,false,'a search finds the row by a model in its list');
 search.value='';search.dispatchEvent(new f.win.Event('input'));pane.selectCategory('ai');
 f.edit('aiLocalModel','custom','change');await settle();
 assert.deepEqual(visible(),[false,true,true,true,false],'‘직접 입력’: the model name box too');
 before=asked;f.edit('aiServer','custom','change');await settle();
 assert.deepEqual(visible(),[true,true,true,true,true],'직접 입력 before an address: the address, the model name and the key, and the bridge\'s model and level, for the bridge answers until there is an address');
 assert.ok(asked>before,'saving the server reads the model list again');
 f.edit('aiEndpoint','http://localhost:1234/v1/chat/completions','input');
 assert.deepEqual(visible(),[true,false,false,true,true],'an address typed: the bridge\'s rows go at once');
 f.edit('aiEndpoint','','input');
 assert.deepEqual(visible(),[true,true,true,true,true],'and come back when it is cleared');
 f.edit('aiServer','openai','change');await settle();
 assert.deepEqual(visible(),[false,false,false,true,true],'OpenAI: the model name and the key');
 assert.equal(f.input('aiEndpoint').value,servers.openai,'the address row is read again once the server is saved');
 assert.equal(f.input('aiKey').value,'sk-openai-test','and the key row, for each server has its own key');
 assert.equal(values().length,8,'the list is asked for again, and stays');
 search.value='Chat Completions';search.dispatchEvent(new f.win.Event('input'));
 assert.equal(f.row('aiEndpoint').hidden,true,'a search does not bring back a row the server choice hides');
 assert.equal(f.row('aiServer').hidden,false,'the choice that brings it back is found instead');
 pane.destroy();
});
test('start here asks for what the chosen server still needs: the bridge, the address, or the model name',async()=>{
 const f=fixture(Schema.schema);
 f.runtime.setupHints=()=>({suggestLanguage:null,translator:null,ai:{available:false,source:'none'}});
 const pane=f.mount();await pane.ready;
 const row=()=>f.doc.querySelector('[data-first="aiServer"]'),why=()=>row().querySelector('.scs-first-why').textContent;
 assert.match(why(),/기본값인 이 컴퓨터의 AI 브리지를 쓰려면/);
 f.edit('aiServer','custom','change');await settle();
 assert.equal(why(),'AI 요약·대화 · ‘AI 서버 주소’를 적으세요');
 f.edit('aiServer','ollama','change');await settle();
 assert.equal(why(),'AI 요약·대화 · 이 서버에 보낼 ‘모델 이름’을 적으세요');
 f.runtime.setupHints=()=>({suggestLanguage:null,translator:null,ai:{available:true,source:'endpoint',label:'localhost:11434'}});await pane.refreshStatus();
 assert.equal(row().hidden,true,'an AI that answers takes the row away');
 pane.destroy();
});

test('a newer AI bridge is said right under the bridge\'s status and under 로컬 AI 모델, and read again after a bridge button or a change of server',async()=>{
 const f=fixture(Schema.schema);f.runtime.isWindows=()=>true;
 const STATUS='AI 브리지 새 판(1.4.0)이 있습니다. 이 컴퓨터의 브리지는 1.3.0입니다. ‘AI 브리지 설치·업데이트’를 누르세요.',LIST='ChatGPT 모델 목록은 AI 브리지 1.4.0부터 나옵니다. 이 컴퓨터의 브리지는 1.3.0입니다. 위 ‘AI 브리지 설치·업데이트’를 누르세요.';
 const asked=[];let notices={bridgeSetupStatus:STATUS,aiLocalModel:LIST},late=null;
 f.runtime.settingNotice=async key=>{asked.push(key);if(late&&key==='aiLocalModel'){const wait=late;late=null;return wait;}return notices[key]||'';};
 const pane=f.mount();await pane.ready;pane.selectCategory('ai');
 assert.deepEqual([...new Set(asked)].sort(),['aiLocalModel','bridgeSetupStatus','driveFolder','drivePDFs','googlePDFs'],'only the rows that can carry one are asked');
 const notice=key=>f.row(key).querySelector('.scs-notice');
 assert.deepEqual([notice('bridgeSetupStatus').textContent,notice('bridgeSetupStatus').hidden],[STATUS,false]);
 assert.deepEqual([notice('aiLocalModel').textContent,notice('aiLocalModel').hidden],[LIST,false]);
 const row=f.row('aiLocalModel'),children=[...row.children];
 assert.equal(children.indexOf(notice('aiLocalModel')),children.indexOf(row.querySelector('.scs-value'))+1,'right under the menu, before its description');
 assert.ok(f.input('aiLocalModel').getAttribute('aria-describedby').split(' ').includes(notice('aiLocalModel').id),'read with the menu');
 assert.equal(f.row('aiEffort').querySelector('.scs-notice'),null,'a row without a notice has no line for one');
 // The update is done: a bridge button reads them again, and they go.
 notices={};f.runtime.runSettingAction=async()=>'설치를 마쳤습니다.';
 await f.click('AI 브리지 설치·업데이트');await settle();
 assert.deepEqual([notice('bridgeSetupStatus').hidden,notice('aiLocalModel').hidden],[true,true]);
 assert.ok(!f.input('aiLocalModel').getAttribute('aria-describedby').includes('notice'),'no longer read with the menu');
 // Saving AI 서버 reads 로컬 AI 모델's again (linked), and an answer that comes after a newer one is not shown.
 notices={aiLocalModel:LIST};f.edit('aiServer','openai','change');await settle();
 assert.equal(notice('aiLocalModel').textContent,LIST,'read again once the server is saved');
 const slow=deferred();late=slow.promise;notices={};
 f.edit('aiServer','bridge','change');await settle();
 await f.click('AI 브리지 설치·업데이트');await settle();
 slow.resolve(LIST);await settle();
 assert.equal(notice('aiLocalModel').hidden,true,'the answer asked for last stands');
 pane.destroy();
});

test('a long description shows its first sentence and the rest under 설명 더 보기; a search shows it all and still finds any word of it',async()=>{
 const categories=Schema.schema.categories;
 const f=fixture({categories,settings:[
  {key:'server',category:'ai',label:'서버',type:'text',default:'',description:'AI 요약·대화·번역이 요청을 보낼 곳입니다. 이 컴퓨터의 AI 브리지는 이 컴퓨터에 로그인한 계정으로 답하고, 한도에 걸리면 다른 계정으로 답합니다 (예: Claude, ChatGPT). 직접 입력을 고르면 주소 칸이 나타납니다.'},
  {key:'speed',category:'ai',label:'속도',type:'number',default:100,min:10,max:500,step:10,description:'초당 이동 거리입니다. 화면을 따라 움직이는 속도를 정하며, 너무 빠르면 글을 따라 읽기 어렵고 너무 느리면 기다리는 시간이 늘어납니다. 보통은 기본값이면 됩니다.'},
  {key:'short',category:'ai',label:'짧은 것',type:'text',default:'',description:'짧은 설명입니다. 한 문장 더.'},
  {key:'species',category:'ai',label:'종',type:'text',default:'',description:'E. coli 같은 종 이름은 그대로 둡니다 (예: E. coli, S. aureus). 이 설명은 길게 이어져서 접혀야 하며 첫 문장이 약어에서 끊기면 안 됩니다. 마지막 문장입니다.'}]});
 const pane=f.mount();await pane.ready;pane.selectCategory('ai');
 const help=key=>f.row(key).querySelector('.scs-help'),more=key=>f.row(key).querySelector('.scs-more'),rest=key=>f.row(key).querySelector('.scs-help-more');
 assert.equal(help('server').firstChild.textContent,'AI 요약·대화·번역이 요청을 보낼 곳입니다.');
 assert.equal(rest('server').hidden,true);assert.match(help('server').textContent,/직접 입력을 고르면/,'the whole text stays in the row');
 assert.equal(more('server').textContent,'설명 더 보기');assert.equal(more('server').getAttribute('aria-expanded'),'false');
 assert.equal(help('speed').firstChild.textContent,'초당 이동 거리입니다. 기본 100 · 허용 10–500 · 10 단위','a number\'s range stays beside the first sentence');
 assert.equal(more('short'),null,'a short description is shown whole');assert.equal(help('short').textContent,'짧은 설명입니다. 한 문장 더.');
 assert.equal(help('species').firstChild.textContent,'E. coli 같은 종 이름은 그대로 둡니다 (예: E. coli, S. aureus).','no sentence ends at E. or inside brackets');
 more('server').dispatchEvent(new f.win.Event('click',{bubbles:true}));await settle();
 assert.equal(rest('server').hidden,false);assert.equal(more('server').textContent,'설명 접기');assert.equal(more('server').getAttribute('aria-expanded'),'true');
 more('server').dispatchEvent(new f.win.Event('click',{bubbles:true}));await settle();
 assert.equal(rest('server').hidden,true);
 const search=f.doc.querySelector('[aria-label="Zotelier 설정 검색"]');search.value='다른 계정';search.dispatchEvent(new f.win.Event('input'));
 assert.equal(f.row('server').hidden,false,'found by a word of the folded part');
 assert.equal(rest('server').hidden,false,'and shown whole while searching');assert.equal(more('server').hidden,true);
 search.value='';search.dispatchEvent(new f.win.Event('input'));
 assert.equal(rest('server').hidden,true,'folded again after');assert.equal(more('server').hidden,false);
 pane.destroy();
});

test('the head is one short line and the reload button beside it; 현재 동작 is one card; 먼저 할 것 rows grow with their text',async()=>{
 const f=fixture(),pane=f.mount();await pane.ready;
 const head=f.doc.querySelector('.scs-heading');
 assert.equal(head.querySelector('.scs-titles h2').textContent,'Zotelier 설정');
 assert.equal(head.querySelector('.scs-titles p').textContent,'글자를 적는 칸은 ‘적용’을 눌러야 저장됩니다.');
 assert.equal(head.lastElementChild.textContent,'설정 다시 읽기');
 assert.ok(f.doc.querySelector('.scs-live .scs-live-text .scs-live-part'),'what is going on, in its own column');
 const css=fs.readFileSync(new URL('../content/preferences.css',import.meta.url),'utf8');
 const rule=sel=>{const m=new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\{([^}]*)\\}').exec(css);return m?m[1]:'';};
 const first=rule('#style-custom-settings-root .scs-first-list button');
 for(const decl of ['height:auto','white-space:normal','appearance:none','flex-direction:column'])assert.ok(first.includes(decl),decl);
 assert.match(rule('#style-custom-settings-root .scs-first-list'),/display:grid/);
 assert.match(rule('#style-custom-settings-root .scs-heading'),/display:flex;align-items:center;justify-content:space-between/);
 assert.match(rule('#style-custom-settings-root .scs-live'),/display:grid/);
 assert.match(rule('#style-custom-settings-root .scs-reading-value'),/font-size:20px/,'the reading time no longer the largest thing on the pane');
 for(const m of css.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g))assert.ok(Number(m[1])>=11,m[0]);
 pane.destroy();
});

test('the settings pane lays no sheet of its own over Zotero\'s page, its fields, lists and buttons are one height, and the chosen section is a white pill on a soft track',()=>{
 const css=fs.readFileSync(new URL('../content/preferences.css',import.meta.url),'utf8');
 const rule=sel=>{const m=new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\{([^}]*)\\}').exec(css);return m?m[1]:'';};
 assert.match(rule('#style-custom-settings-root'),/background:transparent/,'Zotero\'s own background shows through');
 assert.doesNotMatch(rule('#style-custom-settings-root'),/background:Canvas/);
 const one=rule('#style-custom-settings-root button,#style-custom-settings-root select,#style-custom-settings-root input:not([type=checkbox]):not([type=color])');
 for(const decl of ['height:30px','min-height:30px','box-sizing:border-box'])assert.ok(one.includes(decl),decl);
 assert.match(rule('#style-custom-settings-root button,#style-custom-settings-root input,#style-custom-settings-root select,#style-custom-settings-root textarea'),/margin:0/,'Zotero\'s margins on a button taken off');
 assert.match(rule('#style-custom-settings-root .scs-value'),/align-items:center/,'a field and its 적용 on one line');
 assert.match(rule('#style-custom-settings-root .scs-setting[data-type=textarea] .scs-value'),/align-items:start/,'a tall box keeps its button at its top');
 assert.match(rule('#style-custom-settings-root .scs-nav'),/background:color-mix\(in srgb,CanvasText 4%,transparent\)/,'a soft track');
 const chosen=rule('#style-custom-settings-root .scs-nav button.active');
 assert.match(chosen,/background:Canvas/);assert.match(chosen,/box-shadow:/);assert.doesNotMatch(chosen,/background:(#000|black|CanvasText)/,'never a black fill');
 assert.match(rule('#style-custom-settings-root .scs-setting[data-type=boolean] .scs-more'),/justify-self:start;text-align:start/,'설명 더 보기 starts where its text starts');
 // White boxes are tints of the page now.
 assert.doesNotMatch(css,/background:(Field|ButtonFace)[;}]/);
});
test('a press on AI 서버 or 로컬 AI 모델 draws the list in the pane itself: no popup window of Zotero, which did not come up on a Mac',async()=>{
 const f=fixture(Schema.schema);f.runtime.settingOptions=async key=>key==='aiLocalModel'?[{value:'gpt-6.2-sol',label:'ChatGPT · GPT-6.2-Sol'}]:[];
 const pane=f.mount();await pane.ready;await settle();pane.selectCategory('ai');await settle();
 const host=f.doc.getElementById('style-custom-settings-root'),list=()=>host.querySelector('.sc-select-list'),rows=()=>[...host.querySelectorAll('.sc-select-list [role="option"]')];
 const press=node=>{const event=new f.win.Event('mousedown',{bubbles:true,cancelable:true});event.button=0;node.dispatchEvent(event);return event;};
 // Each list of the pane, drawn in it: as many rows as the select has choices, and the press is taken.
 for(const spec of Schema.schema.settings.filter(spec=>spec.type==='select')){
  const select=f.input(spec.key),event=press(select);
  assert.equal(event.defaultPrevented,true,spec.key);assert.equal(rows().length,select.querySelectorAll('option').length,spec.key);
  press(select);assert.equal(!!list(),false,spec.key);
 }
 press(f.input('aiServer'));assert.equal(list().getAttribute('aria-label'),'AI 서버');
 const other=rows().find(row=>row.getAttribute('data-value')==='ollama');other.dispatchEvent(new f.win.Event('mouseup',{bubbles:true}));await settle();
 assert.deepEqual(f.calls.at(-1),['set','aiServer','ollama'],'saved as a choice from the select is');assert.equal(!!list(),false);
 press(f.input('aiServer'));rows().find(row=>row.getAttribute('data-value')==='bridge').dispatchEvent(new f.win.Event('mouseup',{bubbles:true}));await settle();
 press(f.input('aiLocalModel'));assert.ok(rows().some(row=>row.textContent==='ChatGPT · GPT-6.2-Sol'),'the models the bridge names are in it');
 rows().find(row=>row.getAttribute('data-value')==='gpt-6.2-sol').dispatchEvent(new f.win.Event('mouseup',{bubbles:true}));await settle();
 assert.deepEqual(f.calls.at(-1),['set','aiLocalModel','gpt-6.2-sol']);
 press(f.input('aiServer'));assert.equal(!!list(),true);pane.destroy();assert.equal(!!list(),false,'the pane takes its list with it');
});
test('the pane is ready as soon as its values are read: a bridge that is slow to answer holds up neither the page nor a saved row',async()=>{
 // Zotero shows the page only when init() is settled. It waited for the bridge (up to 5 s), and a saved select stayed off as long as the status took.
 const f=fixture(Schema.schema),list=deferred(),notice=deferred(),status=deferred();
 f.runtime.settingOptions=()=>list.promise;f.runtime.settingNotice=()=>notice.promise;f.runtime.getSettingsStatus=()=>status.promise;
 f.win.Zotero={StyleCustom:f.runtime};
 const pane=await Promise.race([Settings.init(f.doc),settle().then(()=>settle()).then(()=>null)]);
 assert.ok(pane,'settled with none of the three answered');pane.selectCategory('ai');
 const server=f.edit('aiServer','ollama','change');assert.equal(server.disabled,true,'while it is being saved');
 await settle();assert.equal(server.disabled,false);assert.deepEqual(f.calls.at(-1),['set','aiServer','ollama']);assert.match(f.row('aiServer').textContent,/적용했습니다/);
 // What comes late is still shown.
 list.resolve([{value:'gpt-late',label:'ChatGPT · Late'}]);notice.resolve('새 판이 있습니다.');await settle();
 assert.ok([...f.input('aiLocalModel').querySelectorAll('option')].some(option=>option.getAttribute('value')==='gpt-late'));assert.match(f.row('bridgeSetupStatus').textContent,/새 판이 있습니다/);pane.destroy();
});
test('a page opened while the plugin is still starting keeps its Loading line and is drawn when the plugin is there',async()=>{
 const f=fixture(),host=f.doc.getElementById('style-custom-settings-root');host.textContent='Loading';f.win.Zotero={};
 const waits=[],set=f.win.setTimeout;f.win.setTimeout=(fn,ms)=>{waits.push([fn,ms]);return waits.length;};
 try{
  assert.equal(await Settings.init(f.doc),null,'Zotero is not kept waiting for the plugin');assert.equal(host.textContent,'Loading');
  waits.shift()[0]();assert.equal(host.textContent,'Loading');assert.equal(waits.length,1,'asked again a moment later');
  f.win.Zotero.StyleCustom=f.runtime;waits.shift()[0]();await settle();
  assert.equal(f.doc.querySelectorAll('.scs-nav').length,1);assert.equal(f.input('label').value,'original');
  Settings.mount({document:f.doc,runtime:f.runtime}).destroy();
  // One that never comes is said, once the wait is over.
  const g=fixture(),other=g.doc.getElementById('style-custom-settings-root');g.win.Zotero={};g.win.setTimeout=(fn,ms)=>{waits.push([fn,ms]);return waits.length;};
  waits.length=0;await Settings.init(g.doc);let turns=0;while(waits.length){waits.shift()[0]();turns++;}
  await settle();assert.ok(turns>100&&turns<=200,String(turns));assert.match(other.textContent,/설정을 열지 못했습니다/);
 }finally{f.win.setTimeout=set;}
});
test('the once-a-second status writes to the page only what changed, and a button answers right under itself',async()=>{
 const f=fixture(),pane=f.mount();await pane.ready;await settle();
 const live=f.doc.querySelector('.scs-live'),kept=live.querySelector('.scs-live-part');assert.ok(kept);
 let writes=0;const real=kept.parentNode.replaceChildren;kept.parentNode.replaceChildren=function(...nodes){writes++;return real.apply(this,nodes);};
 await pane.refreshStatus();await pane.refreshStatus();assert.equal(writes,0,'nothing changed: nothing written');
 assert.equal(live.querySelector('.scs-live-part')===kept,true);
 f.status.selectedTitle='Another paper';await pane.refreshStatus();assert.equal(writes,1);assert.match(live.textContent,/Another paper/);
 f.status.readSeconds=61;await pane.refreshStatus();assert.equal(writes,1,'the reading time has a line of its own');assert.match(live.textContent,/61/);
 const row=f.row('refresh'),parts=[...row.children],line=row.querySelector('.scs-value'),answer=row.querySelector('.scs-feedback'),help=row.querySelector('.scs-help');
 assert.equal(parts.indexOf(answer),parts.indexOf(line)+1);assert.ok(parts.indexOf(help)>parts.indexOf(answer));
 const text=f.row('label');assert.equal([...text.children].at(-1)===text.querySelector('.scs-feedback'),true,'a value\'s stays under its description');pane.destroy();
});
test('the foot of the pane says whose work Zotelier is made from, whatever is searched for or chosen, and its two buttons open the two repositories in the browser',async()=>{
 const f=fixture(),opened=[];f.win.Zotero={launchURL:url=>opened.push(url)};const pane=f.mount();await pane.ready;
 const root=f.doc.getElementById('style-custom-settings-root'),credit=root.querySelector('.scs-credit');
 assert.equal(root.lastElementChild,credit,'under everything else');assert.match(credit.querySelector('p').textContent,/Jae Yoon Sung.*Style Custom\(MIT\)/);assert.match(credit.querySelector('p').textContent,/저널 IF 열과 기관 열/);
 const search=f.doc.querySelector('[aria-label="Zotelier 설정 검색"]');search.value='없는 말';search.dispatchEvent(new f.win.Event('input'));await settle();assert.ok(!credit.hidden&&credit.isConnected);
 search.value='';search.dispatchEvent(new f.win.Event('input'));pane.selectCategory('reader');assert.ok(!credit.hidden&&credit.isConnected);
 const buttons=[...credit.querySelectorAll('button')];assert.deepEqual(buttons.map(b=>b.textContent),['Style Custom 저장소','Zotelier 저장소']);
 for(const button of buttons){assert.equal(button.getAttribute('data-opens'),'browser','the self-check leaves it alone');assert.equal(button.type,'button');button.dispatchEvent(new f.win.Event('click',{bubbles:true}));}
 assert.deepEqual(opened,['https://github.com/JAEYOONSUNG/zotero-plugins','https://github.com/git-jiwon/zotero-plugins']);assert.deepEqual(buttons.map(b=>b.title),opened,'the address is on the button too');
 pane.destroy();
});

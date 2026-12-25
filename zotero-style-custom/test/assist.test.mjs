import test from 'node:test';import assert from 'node:assert/strict';import A from '../src/assist.js';
function harness(values={}){const prefs={aiEndpoint:'https://example.org/v1/chat/completions',aiModel:'configured-model',aiKey:'secret',...values};const requests=[];let response={status:200,response:{choices:[{message:{content:'Result'}}]}};const api=A.create({runtime:{pref:k=>prefs[k]},Zotero:{HTTP:{request:async(method,url,options)=>{requests.push({method,url,options});return typeof response==='function'?response(options):response;}}}});return{api,requests,prefs,respond:value=>response=value};}
test('assistance requires explicit endpoint/model, sends selected text only and avoids model-specific unsupported fields',async()=>{const h=harness();assert.equal(await h.api.run('summary',{title:'Title',abstract:'Evidence'}),'Result');const r=h.requests[0];assert.equal(r.method,'POST');assert.equal(r.options.headers.Authorization,'Bearer secret');const body=JSON.parse(r.options.body);assert.equal(body.model,'configured-model');assert.equal(body.store,false);assert.equal(body.messages[1].content,'{"title":"Title","abstract":"Evidence"}');assert.equal(body.temperature,undefined);assert.equal(r.options.successCodes,false);assert.equal(h.requests.length,1);await assert.rejects(h.api.run('summary',{title:'Title'}),/초록/);});
test('unconfigured/unsafe endpoints produce no requests, localhost services are supported',async()=>{for(const endpoint of ['', 'http://remote.test/api','https://user:pass@remote.test/api','javascript:alert(1)']){const h=harness({aiEndpoint:endpoint});await assert.rejects(h.api.run('translate',{title:'A title'}));assert.equal(h.requests.length,0);}assert.equal(A.endpoint('http://127.0.0.1:1234/v1/chat/completions'),'http://127.0.0.1:1234/v1/chat/completions');});
test('tag responses must be bounded plain strings, malformed model data cannot become mutations',async()=>{const h=harness();h.respond({status:200,response:{choices:[{message:{content:'["CRISPR","CRISPR","Thermophiles"]'}}]}});assert.deepEqual(await h.api.run('tags',{title:'T',abstract:'A'}),['CRISPR','Thermophiles']);h.respond({status:200,response:{choices:[{message:{content:'[{"code":"bad"}]'}}]}});await assert.rejects(h.api.run('tags',{title:'T',abstract:'A'}),/태그/);});
test('cancellation discards late output and stop prevents future calls',async()=>{const h=harness();let finish,cancelled=0;h.respond(options=>new Promise(resolve=>{finish=resolve;options.cancellerReceiver(()=>cancelled++);}));const promise=h.api.run('translate',{title:'T'});h.api.cancel();finish({status:200,response:{choices:[{message:{content:'Late'}}]}});await assert.rejects(promise,/중지/);assert.equal(cancelled,1);h.api.stop();await assert.rejects(h.api.run('translate',{title:'T'}),/꺼져 있습니다/);});
test('HTTP failures and exceptions never echo credentials',async()=>{const h=harness();h.respond(()=>{throw Error('secret Authorization Bearer');});await assert.rejects(h.api.run('translate',{title:'T'}),e=>!e.message.includes('secret'));h.respond({status:401,response:{}});await assert.rejects(h.api.run('translate',{title:'T'}),/HTTP 401/);});
test('cancel settles immediately even when the HTTP transport never settles and canceller arrives late',async()=>{
 const h=harness();let deliver,cancelled=0;
 h.respond(options=>{deliver=()=>options.cancellerReceiver(()=>cancelled++);return new Promise(()=>{});});
 const running=h.api.run('translate',{title:'Pending'});h.api.cancel();
 const winner=await Promise.race([running.then(()=> 'resolved',e=>e.message),new Promise(resolve=>setTimeout(()=>resolve('timeout'),30))]);
 assert.notEqual(winner,'timeout');assert.match(winner,/중지/);deliver();assert.equal(cancelled,1);
 h.respond({status:200,response:{choices:[{message:{content:'Next'}}]}});assert.equal(await h.api.run('translate',{title:'Next'}),'Next');h.api.stop();
});

test('reading papers together sends two to six abstracts with their notes, and refuses less or more',async()=>{
 const h=harness();
 const paper=(n,over={})=>({id:String(n),title:'Paper '+n,year:'202'+n,venue:'J',abstract:'Abstract '+n,...over});
 await assert.rejects(h.api.run('compare',[paper(1)]),/둘 이상/);
 await assert.rejects(h.api.run('compare',Array.from({length:7},(_,i)=>paper(i))),/여섯/);
 await assert.rejects(h.api.run('compare',[paper(1),paper(2,{abstract:''})]),/초록이 없는/);
 assert.equal(await h.api.run('compare',[paper(1,{remark:'my note'}),paper(2)],{language:'English'}),'Result');
 const body=JSON.parse(h.requests[0].options.body);
 assert.match(body.messages[0].content,/Points of contention|contention/);
 assert.match(body.messages[0].content,/write in English/);
 const sent=JSON.parse(body.messages[1].content);
 assert.deepEqual(sent.map(p=>[p.n,p.title,p.abstract,p.notes]),[[1,'Paper 1','Abstract 1','my note'],[2,'Paper 2','Abstract 2',undefined]]);
 h.api.stop();
});

test('the reader can replace the outline for reading together; the language and the no-invention rule stay',async()=>{
 const h=harness({aiComparePrompt:'Compare methods only.'});
 const paper=(n)=>({id:String(n),title:'Paper '+n,abstract:'Abstract '+n});
 await h.api.run('compare',[paper(1),paper(2)],{language:'Korean'});
 const system=JSON.parse(h.requests[0].options.body).messages[0].content;
 assert.match(system,/^Compare methods only\./);
 assert.match(system,/Write in Korean/);assert.match(system,/do not invent/);
 h.api.stop();
});

test('an empty or overlong answer from the AI server is reported as such, not as a connection problem',async()=>{
 const h=harness();
 h.respond({status:200,response:{choices:[{message:{content:''}}]}});
 await assert.rejects(h.api.run('translate',{title:'T'}),/모델 이름/);
 h.respond({status:200,response:{choices:[{message:{content:'x'.repeat(100001)}}]}});
 await assert.rejects(h.api.run('translate',{title:'T'}),/너무 깁니다/);
});

/* ---- paper tasks: summary, chat (streamed or not), paragraph translation ---- */
import PC from '../src/paper-chat.js';
const summaryInput={title:'T',abstract:'Abstract text',text:'TITLE: T\nABSTRACT: Abstract text\nSECTIONS: A\n\nEXCERPTS:\n[A, p. 1] body'};
test('paperSummary sends the prepared text with the five-part prompt in the output language, to the configured endpoint only',async()=>{
 const h=harness();
 assert.equal(await h.api.run('paperSummary',summaryInput,{language:'English'}),'Result');
 const r=h.requests[0],body=JSON.parse(r.options.body);
 assert.equal(r.url,'https://example.org/v1/chat/completions');assert.equal(r.options.headers.Authorization,'Bearer secret');
 assert.match(body.messages[0].content,/Write in English/);assert.match(body.messages[0].content,/## Key findings/);
 assert.equal(body.messages[1].content,summaryInput.text);assert.equal(body.store,false);assert.equal(body.stream,undefined);
 await assert.rejects(h.api.run('paperSummary',{text:'x'}),/초록/);
 const off=harness({aiEndpoint:''});await assert.rejects(off.api.paperSummary(summaryInput),/서버 주소/);assert.equal(off.requests.length,0);
 const bad=harness({aiEndpoint:'http://remote.test/x'});await assert.rejects(bad.api.paperSummary(summaryInput));assert.equal(bad.requests.length,0);
});
test('chat asks for a stream, reads server-sent events as they arrive and returns the whole answer',async()=>{
 const h=harness();const seen=[];
 h.respond(options=>{
  const listeners={};const xhr={readyState:0,responseText:'',getResponseHeader:()=> 'text/event-stream',addEventListener:(n,f)=>(listeners[n]||=[]).push(f)};
  options.requestObserver(xhr);
  const feed=text=>{xhr.readyState=3;xhr.responseText+=text;for(const f of listeners.progress||[])f();};
  feed('data: {"choices":[{"delta":{"content":"Hel"}}]}\n\ndata: {"choices":[{"delta":{"con');
  feed('tent":"lo (Results, p. 4)"}}]}\n\ndata: [DONE]\n\n');
  return {status:200,responseText:xhr.responseText,getResponseHeader:()=> 'text/event-stream'};
 });
 const text=await h.api.chat([{role:'system',content:'S'},{role:'user',content:'Q'}],{onDelta:(piece,all)=>seen.push(all)});
 assert.equal(text,'Hello (Results, p. 4)');assert.deepEqual(seen,['Hel','Hello (Results, p. 4)']);
 assert.equal(JSON.parse(h.requests[0].options.body).stream,true);
});
test('a summary with onDelta streams: the first lines arrive before the whole, and the library block rides along',async()=>{
 const h=harness();const seen=[];
 h.respond(options=>{
  const listeners={};const xhr={readyState:0,responseText:'',getResponseHeader:()=> 'text/event-stream',addEventListener:(n,f)=>(listeners[n]||=[]).push(f)};
  options.requestObserver(xhr);
  const feed=text=>{xhr.readyState=3;xhr.responseText+=text;for(const f of listeners.progress||[])f();};
  feed('data: {"choices":[{"delta":{"content":"## Summary\\n"}}]}\n\n');
  feed('data: {"choices":[{"delta":{"content":"It works."}}]}\n\ndata: [DONE]\n\n');
  return {status:200,responseText:xhr.responseText,getResponseHeader:()=> 'text/event-stream'};
 });
 const text=await h.api.paperSummary({...summaryInput,library:'MY LIBRARY (x):\nTags on this paper: #rm'},{language:'English',onDelta:(piece,all)=>seen.push(all)});
 assert.equal(text,'## Summary\nIt works.');assert.deepEqual(seen,['## Summary\n','## Summary\nIt works.']);
 const body=JSON.parse(h.requests[0].options.body);assert.equal(body.stream,true);
 assert.match(body.messages[1].content,/\[A, p\. 1\] body\n\nMY LIBRARY \(x\):\nTags on this paper: #rm$/);
});
test('chat falls back to one JSON answer when the server does not stream',async()=>{
 const h=harness();const seen=[];
 h.respond(options=>{options.requestObserver({readyState:2,getResponseHeader:()=> 'application/json',addEventListener(){}});return {status:200,response:null,responseText:'{"choices":[{"message":{"content":"Whole"}}]}',getResponseHeader:()=> 'application/json'};});
 assert.equal(await h.api.chat([{role:'user',content:'Q'}],{onDelta:(p,a)=>seen.push(a)}),'Whole');assert.deepEqual(seen,['Whole']);
 assert.equal(h.requests[0].options.responseType,undefined,'streaming requests read text, not json');
});
test('chat can be cancelled mid-stream and never echoes the key on failure',async()=>{
 const h=harness();let cancelled=0;h.respond(options=>new Promise(()=>{options.cancellerReceiver(()=>cancelled++);}));
 const running=h.api.chat([{role:'user',content:'Q'}]);h.api.cancel();await assert.rejects(running,/중지/);assert.equal(cancelled,1);
 h.respond(()=>{throw Error('Bearer secret');});await assert.rejects(h.api.chat([{role:'user',content:'Q'}]),e=>!e.message.includes('secret'));
 await assert.rejects(h.api.chat([]),/질문/);
});
test('chat messages from paper-chat reach the endpoint unchanged and never carry the email or key',async()=>{
 const h=harness();const {messages}=PC.chatMessages({question:'Q?',chunks:[],language:'English'});
 await h.api.chat(messages,{stream:false});
 const sent=JSON.parse(h.requests[0].options.body);assert.deepEqual(sent.messages,messages);assert.doesNotMatch(h.requests[0].options.body,/secret/);
});
test('translateParagraphs sends a JSON batch and reads it back; a batch that does not parse is redone one paragraph at a time',async()=>{
 const h=harness();
 h.respond(options=>{const body=JSON.parse(options.body);const user=body.messages[1].content;return {status:200,response:{choices:[{message:{content:/^\[/.test(user)?JSON.stringify(JSON.parse(user).map(p=>'KO '+p.text)):'x'}}]}};});
 assert.deepEqual(await h.api.translateParagraphs(['One.','Two.'],{language:'Korean'}),['KO One.','KO Two.']);
 assert.match(JSON.parse(h.requests[0].options.body).messages[0].content,/JSON array of 2 strings/);
 const g=harness();let n=0;
 g.respond(options=>{n++;const user=JSON.parse(options.body).messages[1].content;return {status:200,response:{choices:[{message:{content:/^\[/.test(user)?'not json':'Single '+n}}]}};});
 assert.deepEqual(await g.api.translateParagraphs(['A.','B.']),['Single 2','Single 3']);
 assert.deepEqual(await g.api.translateParagraphs([]),[]);
});
test('R19 translateParagraphs names the reader\'s protected terms in both the batch and the single prompt',async()=>{
 const h=harness();
 h.respond(options=>{const user=JSON.parse(options.body).messages[1].content;return {status:200,response:{choices:[{message:{content:/^\[/.test(user)?JSON.stringify(JSON.parse(user).map(p=>'KO '+p.text)):'KO'}}]}};});
 await h.api.translateParagraphs(['Notch one.','Two.'],{language:'Korean',protect:['Notch','sonic hedgehog']});
 await h.api.translateParagraphs(['Only one.'],{language:'Korean',protect:['Notch']});
 assert.match(JSON.parse(h.requests[0].options.body).messages[0].content,/"Notch", "sonic hedgehog"/);
 assert.match(JSON.parse(h.requests[1].options.body).messages[0].content,/untranslated: "Notch"/);
});
test('a translation is told to keep the technical terms in English when asked, never into English, and always to leave a figure\'s panel letters where they are; a title follows the setting',async()=>{
 const h=harness();
 h.respond(options=>{const user=JSON.parse(options.body).messages[1].content;return {status:200,response:{choices:[{message:{content:/^\[/.test(user)?JSON.stringify(JSON.parse(user).map(p=>p.text)):'x'}}]}};});
 const said=async(texts,options)=>{const at=h.requests.length;await h.api.translateParagraphs(texts,options);return JSON.parse(h.requests[at].options.body).messages[0].content;};
 for(const texts of [['One.'],['One.','Two.']]){
  const on=await said(texts,{language:'Korean',terms:true}),off=await said(texts,{language:'Korean'});
  assert.match(on,/Keep the technical terms of the paper's field in English/);assert.match(on,/Put no Korean rendering beside them/);
  assert.doesNotMatch(off,/technical terms/);
  for(const text of [on,off])assert.match(text,/Keep the letters that name a figure's panels/);
  assert.doesNotMatch(await said(texts,{language:'English',terms:true}),/technical terms/,'nothing to keep');
 }
 const title=async()=>{const at=h.requests.length;await h.api.run('translate',{title:'Contact electrification'},{language:'Korean'});return JSON.parse(h.requests[at].options.body).messages[0].content;};
 assert.match(await title(),/^Translate the supplied title into Korean\..*technical terms.*Return only the translation\.$/);
 h.prefs.translateKeepTerms=false;assert.doesNotMatch(await title(),/technical terms/);
});
test('available() says whether an endpoint and model are set, without calling anything',()=>{
 assert.equal(harness().api.available(),true);assert.equal(harness({aiModel:''}).api.available(),false);
});

test('a chat\'s own cancel token stops that request only; a summary beside it is untouched',async()=>{
 const h=harness();const cancelled=[];
 h.respond(options=>new Promise(resolve=>{const me=JSON.parse(options.body).messages[0].content.slice(0,10);options.cancellerReceiver(()=>{cancelled.push(me);});setTimeout(()=>resolve({status:200,response:{choices:[{message:{content:'ok'}}]},responseText:'{"choices":[{"message":{"content":"ok"}}]}',getResponseHeader:()=>'application/json'}),30);}));
 const T=(await import('../src/paper-translate.js')).default;
 const chatToken=T.token();
 const chat=h.api.chat([{role:'system',content:'chat-sys'},{role:'user',content:'q'}],{signal:chatToken});
 const summary=h.api.paperSummary({title:'T',abstract:'A',text:'body'});
 chatToken.cancel();
 await assert.rejects(chat,/중지/);
 assert.equal(await summary,'ok','the summary finishes');
 assert.equal(cancelled.length,1);
});

test('the limit is inactivity, not the total: a slow stream that keeps sending is not cut off, a silent server is',async()=>{
 const timers=[];const fake={set:(fn,ms)=>{const t={fn,ms,live:true};timers.push(t);return t;},clear:t=>{if(t)t.live=false;}};
 const prefs={aiEndpoint:'http://localhost:1234/v1/chat/completions',aiModel:'m'};
 let xhr;const api=A.create({timers:fake,runtime:{pref:k=>prefs[k]},Zotero:{HTTP:{request:async(m,u,options)=>{
  assert.equal(options.timeout,0,'no total timeout on the XHR');
  const ls={};xhr={readyState:3,responseText:'',getResponseHeader:()=>'text/event-stream',addEventListener:(n,f)=>(ls[n]||=[]).push(f)};options.requestObserver(xhr);
  for(let i=0;i<5;i++){xhr.responseText+=`data: {"choices":[{"delta":{"content":"w${i} "}}]}\n\n`;for(const f of ls.progress)f();}
  return new Promise(()=>{});}}}});
 const p=api.chat([{role:'user',content:'q'}]);
 await new Promise(r=>setImmediate(r));
 const live=timers.filter(t=>t.live);
 assert.equal(live.length,1,'one quiet timer, re-armed by every chunk');assert.ok(timers.length>=6);
 live[0].fn();
 await assert.rejects(p,/아무것도 보내지 않아/);
});

import fs from 'node:fs';
/* ---- the local AI bridge: found by itself when no address is set; an address in settings wins ---- */
const BRIDGE_TOKEN='T0ken_for_the_local_bridge_0123456789abcdef';
function bridgeHarness(values={},{file=JSON.stringify({port:47823,token:BRIDGE_TOKEN,version:'1.0.0',providers:['claude','codex']}),provider='claude'}={}){
 const prefs={aiEndpoint:'',aiModel:'',aiKey:'settings-key',...values};const requests=[];const logged=[];const reads=[];
 const home='/Users/tester';
 const paths={homeDir:home,join:(...parts)=>parts.join('/')};
 const io={exists:async p=>(reads.push(p),file!==null&&p===home+'/Library/Application Support/StyleCustomBridge/bridge.json'),readUTF8:async()=>file};
 let response=()=>({status:200,response:{choices:[{message:{content:'Bridge answer'}}]},getResponseHeader:name=>/x-bridge-provider/i.test(name)?provider:null});
 const Zotero={debug:(...a)=>logged.push(a.join(' ')),logError:e=>logged.push(String(e&&e.stack||e)),HTTP:{request:async(method,url,options)=>{requests.push({method,url,options});return response(options);}}};
 const api=A.create({Zotero,runtime:{pref:k=>prefs[k]},io,paths});
 return {api,requests,logged,reads,prefs,setProvider:p=>provider=p,respond:fn=>response=fn,setFile:f=>file=f};
}
test('with no address in settings, the bridge is found in Application Support and used with its own token, never the settings key',async()=>{
 const h=bridgeHarness();
 assert.equal(await h.api.run('summary',{title:'T',abstract:'A'}),'Bridge answer');
 const r=h.requests[0];
 assert.equal(r.url,'http://127.0.0.1:47823/v1/chat/completions');
 assert.equal(r.options.headers.Authorization,'Bearer '+BRIDGE_TOKEN);
 assert.doesNotMatch(JSON.stringify(r.options),/settings-key/);
 assert.equal(JSON.parse(r.options.body).model,'claude','no model in settings: the bridge default, Claude');
 assert.ok(h.reads.includes('/Users/tester/Library/Application Support/StyleCustomBridge/bridge.json'));
 assert.equal(h.api.available(),true);
 assert.deepEqual(h.api.status(),{available:true,source:'bridge',provider:'claude',label:'Claude 계정 (이 컴퓨터)'});
 h.api.stop();
});
test('on Windows the bridge is looked for in the home folder, ~/.style-custom-bridge, not in a macOS Library',async()=>{
 const reads=[],home='C:\\Users\\tester';
 const paths={homeDir:home,join:(...parts)=>parts.join('\\')};
 const where=home+'\\.style-custom-bridge\\bridge.json';
 const io={exists:async p=>(reads.push(p),p===where),readUTF8:async()=>JSON.stringify({port:47823,token:BRIDGE_TOKEN})};
 const requests=[];
 const Zotero={isWin:true,isMac:false,debug(){},logError(){},HTTP:{request:async(method,url,options)=>{requests.push({url,options});return {status:200,response:{choices:[{message:{content:'Bridge answer'}}]},getResponseHeader:()=>'claude'};}}};
 const api=A.create({Zotero,runtime:{pref:()=>''},io,paths});
 assert.equal(await api.run('summary',{title:'T',abstract:'A'}),'Bridge answer');
 assert.ok(reads.includes(where));
 assert.ok(!reads.some(p=>/Library/.test(p)));
 assert.equal(requests[0].options.headers.Authorization,'Bearer '+BRIDGE_TOKEN);
 api.stop();
});
test('on Windows every message that says what to run names install.ps1 through PowerShell, and macOS keeps install.sh (after the settings\' button, as on Windows)',async()=>{
 /* install.sh is macOS's (launchctl, ~/Library) and a bare .ps1 stops on Windows' default execution policy, so a
    Windows message gives the whole command. One Korean key serves both: the command goes in as {0}.
    On Windows the settings install the bridge, so a message names that button first and the command after it. */
 const i18n=(await import('../src/i18n.js')).default,strings=(await import('../src/strings.js')).default;
 const command='powershell -ExecutionPolicy Bypass -File bridge\\install.ps1';
 assert.equal(A.installCommand({isWin:true,isMac:false}),command);
 assert.equal(A.installCommand({isMac:true}),'bridge/install.sh','macOS keeps its own installer');
 assert.equal(A.installCommand(undefined),'bridge/install.sh');
 const home='C:\\Users\\tester',where=home+'\\.style-custom-bridge\\bridge.json';
 const paths={homeDir:home,join:(...parts)=>parts.join('\\')};
 const make=(file,respond)=>{
  const io={exists:async p=>file!==null&&p===where,readUTF8:async()=>file};
  const Zotero={isWin:true,isMac:false,debug(){},logError(){},HTTP:{request:async(method,url,options)=>respond(options)}};
  return A.create({Zotero,runtime:{pref:()=>''},io,paths});
 };
 const caught=async call=>{try{await call();}catch(e){return e.message;}assert.fail('should reject');};
 // No bridge and no address.
 const none=make(null,()=>assert.fail('nothing is sent'));
 assert.equal(none.installCommand(),command);
 const unset=await caught(()=>none.run('translate',{title:'T'}));
 assert.equal(unset,'설정에서 AI 서버 주소와 모델을 먼저 입력하세요. 이 컴퓨터의 Claude·ChatGPT 계정을 쓰려면 Zotero 설정 → Zotelier → 번역·AI에서 ‘AI 브리지 설치·업데이트’를 누르세요. 직접 설치하려면: '+command);
 none.stop();
 // A bridge that refuses, one that is gone, and one too old for a picture.
 let respond=()=>({status:401,response:{},getResponseHeader:()=>null});
 const api=make(JSON.stringify({port:47823,token:BRIDGE_TOKEN,version:'1.0.0'}),options=>respond(options));
 const refused=await caught(()=>api.run('translate',{title:'T'}));
 respond=()=>{throw new Error('connect ECONNREFUSED');};
 const gone=await caught(()=>api.run('translate',{title:'T'}));
 const picture=await caught(()=>api.chat([{role:'user',content:[{type:'text',text:'Q'},{type:'image_url',image_url:{url:'data:image/png;base64,AAAA'}}]}],{stream:false}));
 api.stop();
 assert.equal(refused,'AI 브리지가 요청을 거절했습니다. Zotero 설정 → Zotelier → 번역·AI에서 ‘AI 브리지 설치·업데이트’를 다시 누르세요. 직접 설치하려면: '+command);
 assert.equal(gone,'이 컴퓨터의 AI 브리지가 응답하지 않습니다. Zotero 설정 → Zotelier → 번역·AI에서 ‘AI 브리지 설치·업데이트’를 다시 누르세요. 직접 설치하려면: '+command);
 assert.equal(picture,'그림을 보내려면 AI 브리지 1.3.0 이상이 필요합니다. Zotero 설정 → Zotelier → 번역·AI에서 ‘AI 브리지 설치·업데이트’를 다시 누르세요. 직접 설치하려면: '+command);
 for(const message of [unset,refused,gone,picture])assert.doesNotMatch(message,/install\.sh|이 Mac|터미널/);
 // Each reads whole in English, command and all, through the pattern the panel translates with.
 i18n.load(strings.en);i18n.use('en-US');
 assert.equal(i18n.t(unset),'Enter an AI server address and model in the settings first. To use the Claude or ChatGPT account on this computer, press ‘Install or update the AI bridge’ under Zotero Settings → Zotelier → Translate·AI. To install it yourself: '+command);
 assert.equal(i18n.t(refused),'The AI bridge refused the request. Press ‘Install or update the AI bridge’ again under Zotero Settings → Zotelier → Translate·AI. To install it yourself: '+command);
 assert.equal(i18n.t(gone),'The AI bridge on this computer is not responding. Press ‘Install or update the AI bridge’ again under Zotero Settings → Zotelier → Translate·AI. To install it yourself: '+command);
 assert.equal(i18n.t(picture),'Sending a picture needs AI bridge 1.3.0 or later. Press ‘Install or update the AI bridge’ again under Zotero Settings → Zotelier → Translate·AI. To install it yourself: '+command);
 /* The settings install the bridge on macOS too, so a Mac message names the same button, with install.sh
    after it; a system with no installer in the settings (Linux) keeps the sentences that send the reader to the
    plugin folder. */
 for(const kind of ['noAI','refused','silent','picture']){
  const mac=A.installAdvice(kind,{isMac:true,isWin:false});
  assert.equal(mac,A.ADVICE[kind][1].replace('{0}','bridge/install.sh'),kind);assert.match(mac,/AI 브리지 설치·업데이트/,kind);
  const linux=A.installAdvice(kind,{isLinux:true,isMac:false,isWin:false});
  assert.match(linux,/플러그인 폴더에서 .*bridge\/install\.sh$/,kind);assert.doesNotMatch(linux,/AI 브리지 설치·업데이트/,kind);
  assert.equal(A.installAdvice(kind,{isWin:true}),A.ADVICE[kind][1].replace('{0}',command),kind);
 }
 assert.equal(A.setupHere({isWin:true}),true);assert.equal(A.setupHere({isMac:true}),true);
 assert.equal(A.setupHere({isLinux:true}),false);assert.equal(A.setupHere(undefined),false);
 // The labels say this computer on any system.
 assert.deepEqual(A.BRIDGE_LABEL,{claude:'Claude 계정 (이 컴퓨터)',codex:'ChatGPT 계정 (이 컴퓨터)'});
 assert.equal(i18n.t(A.BRIDGE_LABEL.claude),'Claude account (this computer)');
});
test('a model name meant for another server is not passed to the bridge; its own names are',async()=>{
 const h=bridgeHarness({aiModel:'gpt-4o-mini'});await h.api.run('translate',{title:'T'});
 assert.equal(JSON.parse(h.requests[0].options.body).model,'claude','gpt-4o-mini would have sent the paper to ChatGPT first');
 const g=bridgeHarness({aiModel:'ChatGPT'});await g.api.run('translate',{title:'T'});
 assert.equal(JSON.parse(g.requests[0].options.body).model,'chatgpt');
});
test('an address in settings always wins over an installed bridge',async()=>{
 const h=bridgeHarness({aiEndpoint:'https://example.org/v1/chat/completions',aiModel:'m'});
 await h.api.run('translate',{title:'T'});
 assert.equal(h.requests[0].url,'https://example.org/v1/chat/completions');
 assert.equal(h.requests[0].options.headers.Authorization,'Bearer settings-key');
 assert.doesNotMatch(JSON.stringify(h.requests[0].options),new RegExp(BRIDGE_TOKEN));
 assert.equal(h.api.status().source,'endpoint');assert.equal(h.api.status().label,'example.org');
});
test('no bridge.json, or a broken one, means no request and the usual setup message',async()=>{
 for(const file of [null,'not json','{"port":80,"token":"short"}',JSON.stringify({port:47823,token:'bad token with spaces and more than thirty two chars'})]){
  const h=bridgeHarness({},{file});
  await assert.rejects(h.api.run('translate',{title:'T'}),/서버 주소/);
  await assert.rejects(h.api.chat([{role:'user',content:'Q'}]),/bridge\/install\.sh/);
  assert.equal(h.requests.length,0);assert.equal(h.api.available(),false);assert.equal(h.api.status().source,'none');
 }
 assert.equal(A.bridgeConfig(JSON.stringify({port:47823,token:BRIDGE_TOKEN})).url,'http://127.0.0.1:47823/v1/chat/completions');
});
test('the provider label follows the x-bridge-provider header: ChatGPT when the bridge fell back, Claude again after',async()=>{
 const h=bridgeHarness({},{provider:'codex'});
 await h.api.run('translate',{title:'T'});
 assert.equal(h.api.status().label,'ChatGPT 계정 (이 컴퓨터)');assert.equal(h.api.status().provider,'codex');
 h.setProvider('claude');await h.api.paperSummary({title:'T',abstract:'A',text:'body'});
 assert.equal(h.api.status().label,'Claude 계정 (이 컴퓨터)');
 // A streamed answer: the header is read as soon as it arrives.
 h.respond(options=>{
  const ls={};const xhr={readyState:2,responseText:'',getResponseHeader:n=>/content-type/i.test(n)?'text/event-stream':/x-bridge-provider/i.test(n)?'codex':null,addEventListener:(n,f)=>(ls[n]||=[]).push(f)};
  options.requestObserver(xhr);for(const f of ls.readystatechange||[])f();
  assert.equal(h.api.status().label,'ChatGPT 계정 (이 컴퓨터)','known before the answer ends');
  xhr.readyState=3;xhr.responseText='data: {"choices":[{"delta":{"content":"Hi"}}]}\n\ndata: [DONE]\n\n';for(const f of ls.progress||[])f();
  return {status:200,responseText:xhr.responseText,getResponseHeader:xhr.getResponseHeader};
 });
 h.setProvider('claude');
 assert.equal(await h.api.chat([{role:'user',content:'Q'}]),'Hi');
 h.api.stop();
});
test('bridge failures read as what to do on this computer, and the token is never logged or echoed',async()=>{
 const h=bridgeHarness();
 h.respond(()=>({status:429,response:{error:{message:'Usage limit'}},getResponseHeader:()=>null}));
 await assert.rejects(h.api.run('translate',{title:'T'}),/사용 한도/);
 h.respond(()=>({status:502,response:{},getResponseHeader:()=>null}));
 await assert.rejects(h.api.chat([{role:'user',content:'Q'}],{stream:false}),/로그인/);
 h.respond(()=>({status:401,response:{},getResponseHeader:()=>null}));
 await assert.rejects(h.api.run('translate',{title:'T'}),/플러그인 폴더에서 설치 명령을 다시 실행하세요: bridge\/install\.sh$/);
 h.respond(()=>{throw new Error('connect ECONNREFUSED Authorization: Bearer '+BRIDGE_TOKEN);});
 const errors=[];
 for(const call of [()=>h.api.run('translate',{title:'T'}),()=>h.api.chat([{role:'user',content:'Q'}]),()=>h.api.paperSummary({title:'T',abstract:'A',text:'b'})]){
  try{await call();assert.fail('should reject');}catch(e){errors.push(e.message);}
 }
 assert.ok(errors.every(m=>/응답하지 않습니다/.test(m)),errors.join(' | '));
 const seen=[...errors,...h.logged,JSON.stringify(h.api.status())].join('\n');
 assert.doesNotMatch(seen,new RegExp(BRIDGE_TOKEN));
 h.api.stop();
});
test('nothing in assist.js that logs touches the token',()=>{
 const src=fs.readFileSync(new URL('../src/assist.js',import.meta.url),'utf8');
 assert.doesNotMatch(src,/(?:debug|log|logError|console\.\w+)\([^)]*token/i,'nothing that logs touches the token');
});

/* ---- the local model, the reasoning level, pictures, and the reader's standing instructions ---- */
const bridgeFile=version=>JSON.stringify({port:47823,token:BRIDGE_TOKEN,...(version?{version}:{}),providers:['claude']});
test('the local model and the reasoning level come from their own settings; the model box still counts on 자동 and under 직접 입력',()=>{
 const pick=values=>A.bridgeChoice(key=>values[key]);
 assert.deepEqual(pick({}),{model:'claude',effort:null});
 assert.deepEqual(pick({aiLocalModel:'opus',aiEffort:'high'}),{model:'opus',effort:'high'});
 assert.deepEqual(pick({aiLocalModel:'auto',aiModel:'Haiku'}),{model:'haiku',effort:null},'an alias typed before the setting existed');
 assert.deepEqual(pick({aiLocalModel:'auto',aiModel:'gpt-4o-mini'}),{model:'claude',effort:null},'a name meant for another server is not passed on by itself');
 assert.deepEqual(pick({aiLocalModel:'sonnet',aiModel:'chatgpt'}),{model:'sonnet',effort:null},'the setting wins over the box');
 assert.deepEqual(pick({aiLocalModel:'custom',aiModel:'claude-opus-5-5',aiEffort:'max'}),{model:'claude-opus-5-5',effort:'max'});
 assert.deepEqual(pick({aiLocalModel:'custom',aiModel:'gpt-5.1-codex'}),{model:'gpt-5.1-codex',effort:null});
 assert.deepEqual(pick({aiLocalModel:'custom',aiModel:'llama3; rm -rf'}),{model:'claude',effort:null},'not a name either CLI takes');
 assert.deepEqual(pick({aiLocalModel:'custom',aiModel:''}),{model:'claude',effort:null});
 assert.deepEqual(pick({aiLocalModel:'nonsense',aiEffort:'ultra'}),{model:'claude',effort:null});
 assert.deepEqual(pick({aiLocalModel:'fable',aiEffort:'XHIGH'}),{model:'fable',effort:'xhigh'});
 assert.deepEqual(A.bridgeChoice(()=>{throw new Error('no prefs');}),{model:'claude',effort:null},'a pref that cannot be read is the default');
 assert.deepEqual(A.EFFORTS,['low','medium','high','xhigh','max']);
 assert.equal(A.versionAtLeast('1.3.0','1.3.0'),true);assert.equal(A.versionAtLeast('1.2.9','1.3.0'),false);assert.equal(A.versionAtLeast('1.10.0','1.3.0'),true);
 assert.equal(A.versionAtLeast('2.0.0','1.3.0'),true);assert.equal(A.versionAtLeast('','1.3.0'),false);
 assert.equal(A.bridgeConfig(bridgeFile('1.3.0')).version,'1.3.0');assert.equal(A.bridgeConfig(bridgeFile('')).version,'');
 assert.equal(A.bridgeConfig(JSON.stringify({port:47823,token:BRIDGE_TOKEN,version:'1.3.0; drop'})).version,'','a version that is not one is none');
 assert.deepEqual(Object.keys(A.bridgeConfig(bridgeFile('1.3.0'))),['port','token','url'],'what lists a config does not change');
});
test('the reasoning level is sent to the bridge only, with the chosen model; an address in the settings never gets it',async()=>{
 const h=bridgeHarness({aiLocalModel:'opus',aiEffort:'high'},{file:bridgeFile('1.3.0')});
 await h.api.chat([{role:'user',content:'Q'}],{stream:false});
 let body=JSON.parse(h.requests[0].options.body);
 assert.equal(body.model,'opus');assert.equal(body.reasoning_effort,'high');
 await h.api.run('translate',{title:'T'});
 body=JSON.parse(h.requests[1].options.body);assert.equal(body.model,'opus');assert.equal(body.reasoning_effort,'high','the short tasks too');
 await h.api.paperSummary({title:'T',abstract:'A',text:'body'});
 assert.equal(JSON.parse(h.requests[2].options.body).reasoning_effort,'high');
 assert.deepEqual(h.api.local(),{model:'opus',effort:'high',version:'1.3.0',current:true,ownLevel:false});
 h.api.stop();assert.equal(h.api.local(),null,'nothing to say once the plugin is off');
 const auto=bridgeHarness({},{file:bridgeFile('1.3.0')});await auto.api.chat([{role:'user',content:'Q'}],{stream:false});
 assert.equal('reasoning_effort' in JSON.parse(auto.requests[0].options.body),false,'자동 sends nothing: each CLI uses its own default');
 assert.deepEqual(auto.api.local(),{model:'claude',effort:null,version:'1.3.0',current:true,ownLevel:false});auto.api.stop();
 const direct=harness({aiLocalModel:'opus',aiEffort:'max'});await direct.api.chat([{role:'user',content:'Q'}],{stream:false});
 body=JSON.parse(direct.requests[0].options.body);
 assert.equal(body.model,'configured-model');assert.equal('reasoning_effort' in body,false);assert.equal(direct.api.local(),null);direct.api.stop();
});
test('a picture goes to an address in the settings and to a bridge that can read one; an older bridge and an oversized picture are refused before anything is sent',async()=>{
 const picture='data:image/jpeg;base64,'+'QUJD'.repeat(10);
 const messages=[{role:'system',content:'S'},{role:'user',content:[{type:'image_url',image_url:{url:picture}},{type:'text',text:'What is this?'}]}];
 const old=bridgeHarness({},{file:bridgeFile('1.2.0')});
 // The command for this computer only (macOS here; the Windows one is checked with the other Windows messages).
 await assert.rejects(old.api.chat(messages,{stream:false}),e=>e.own===true&&/1\.3\.0/.test(e.message)&&/설치 명령을 다시 실행하세요: bridge\/install\.sh$/.test(e.message)&&!/install\.ps1/.test(e.message));
 assert.equal(old.requests.length,0,'an older bridge would drop the picture and answer about a figure it never saw');
 assert.equal(old.api.local().current,false);
 assert.equal(await old.api.chat([{role:'user',content:'words only'}],{stream:false}),'Bridge answer','words still go through it');old.api.stop();
 const unversioned=bridgeHarness({},{file:bridgeFile('')});
 await assert.rejects(unversioned.api.chat(messages,{stream:false}),/1\.3\.0/);assert.equal(unversioned.requests.length,0);unversioned.api.stop();
 const now=bridgeHarness({},{file:bridgeFile('1.3.0')});
 assert.equal(await now.api.chat(messages,{stream:false}),'Bridge answer');
 assert.deepEqual(JSON.parse(now.requests[0].options.body).messages[1].content,messages[1].content,'the parts reach the bridge as they are');now.api.stop();
 const direct=harness();assert.equal(await direct.api.chat(messages,{stream:false}),'Result');
 assert.equal(JSON.parse(direct.requests[0].options.body).messages[1].content[0].image_url.url,picture);
 const huge=[{role:'user',content:[{type:'image_url',image_url:{url:'data:image/jpeg;base64,'+'A'.repeat(A.MAX_IMAGE_CHARS)}},{type:'text',text:'Q'}]}];
 await assert.rejects(direct.api.chat(huge,{stream:false}),e=>e.own===true&&/너무 큽니다/.test(e.message));
 assert.equal(direct.requests.length,1);
 // The words of a message in parts count toward the length limit; the picture does not.
 const wordy=[{role:'user',content:[{type:'image_url',image_url:{url:picture}},{type:'text',text:'x'.repeat(120001)}]}];
 await assert.rejects(direct.api.chat(wordy,{stream:false}),/너무 깁니다/);
 assert.equal(direct.requests.length,1);
 direct.api.stop();
});
test('the reader\'s standing instructions follow the rules of a conversation and a summary, and stay out of translation and the short tasks',async()=>{
 const h=harness({aiSystemPrompt:'  Answer formally.  '});
 await h.api.chat([{role:'system',content:'RULES'},{role:'user',content:'Q'}],{stream:false});
 let body=JSON.parse(h.requests[0].options.body);
 assert.match(body.messages[0].content,/^RULES\n\nADDITIONAL INSTRUCTIONS FROM THE READER[^\n]*\nAnswer formally\.$/);
 assert.equal(body.messages[1].content,'Q');
 await h.api.chat([{role:'user',content:'Q'}],{stream:false});
 body=JSON.parse(h.requests[1].options.body);assert.equal(body.messages[0].role,'system','a conversation without rules of its own still gets them');assert.match(body.messages[0].content,/Answer formally\./);
 await h.api.paperSummary({title:'T',abstract:'A',text:'body'});
 assert.match(JSON.parse(h.requests[2].options.body).messages[0].content,/Answer formally\.$/);
 await h.api.translateParagraphs(['One paragraph.'],{language:'Korean'});
 assert.doesNotMatch(h.requests[3].options.body,/Answer formally/,'a translation is not told how to chat');
 await h.api.run('translate',{title:'T'});assert.doesNotMatch(h.requests[4].options.body,/Answer formally/);
 const long=harness({aiSystemPrompt:'x'.repeat(5000)});await long.api.chat([{role:'system',content:'R'},{role:'user',content:'Q'}],{stream:false});
 assert.ok(JSON.parse(long.requests[0].options.body).messages[0].content.length<2200,'at most 2,000 characters of it are sent');
 const none=harness();const given=[{role:'system',content:'R'},{role:'user',content:'Q'}];await none.api.chat(given,{stream:false});
 assert.equal(JSON.parse(none.requests[0].options.body).messages[0].content,'R');assert.equal(given[0].content,'R','the caller\'s messages are not changed');
 h.api.stop();long.api.stop();none.api.stop();
});

test('a bridge from 1.4.0 names the ChatGPT models the account may use: asked with the bridge token, kept a minute or until a bridge button, and none from an older bridge or with an address in the settings',async()=>{
 const listed={object:'list',data:[
  {id:'claude',object:'model',owned_by:'claude-account'},
  {id:'chatgpt',object:'model',owned_by:'chatgpt-account'},
  {id:'gpt-6.3-astra',object:'model',owned_by:'chatgpt-account',name:'GPT-6.3-Astra',reasoning_efforts:['low','medium','high','xhigh','max','ultra']},
  {id:'GPT-6-Luna',object:'model',owned_by:'chatgpt-account'},
  {id:'gpt-5 --x',object:'model',owned_by:'chatgpt-account',name:'Bad'},
  {id:'claude-opus-5-5',object:'model',owned_by:'chatgpt-account'},
  {id:'llama3',object:'model',owned_by:'chatgpt-account'},
  {id:'gpt-6.3-astra',object:'model',owned_by:'chatgpt-account',name:'Twice'},
  {id:'gpt-x',object:'model',owned_by:'chatgpt-account',name:'Line\nbreak'},
  {id:'o3',object:'model',owned_by:'someone-else'}]};
 const h=bridgeHarness({},{file:bridgeFile('1.4.0')});
 h.respond(()=>({status:200,response:listed,getResponseHeader:()=>null}));
 assert.deepEqual(await h.api.chatgptModels(),[
  {id:'gpt-6.3-astra',name:'GPT-6.3-Astra',efforts:['low','medium','high','xhigh','max'],defaultEffort:null},
  {id:'gpt-6-luna',name:'gpt-6-luna',efforts:[],defaultEffort:null},
  {id:'gpt-x',name:'gpt-x',efforts:[],defaultEffort:null}],'ChatGPT models only, each once, by a name that can be asked for; a name with a line break is shown by its id');
 const r=h.requests.at(-1);
 assert.equal(r.method,'GET');assert.equal(r.url,'http://127.0.0.1:47823/v1/models');assert.equal(r.options.headers.Authorization,'Bearer '+BRIDGE_TOKEN);
 assert.doesNotMatch(JSON.stringify(r.options),/settings-key/,'never the API key from the settings');
 const n=h.requests.length;await h.api.chatgptModels();assert.equal(h.requests.length,n,'an answer is kept a minute');
 // A bridge button (install, update, sign-in) ends with refresh(): the next list is asked for again.
 await h.api.refresh();const m=h.requests.filter(q=>/\/v1\/models$/.test(q.url)).length;
 await h.api.chatgptModels();assert.equal(h.requests.filter(q=>/\/v1\/models$/.test(q.url)).length,m+1,'read again after refresh()');
 h.api.stop();assert.deepEqual(await h.api.chatgptModels(),[],'nothing once the plugin is off');
 // A bridge that did not answer (it was restarting after an update) is asked again the next time.
 const down=bridgeHarness({},{file:bridgeFile('1.4.0')});let fail=true;
 down.respond(()=>{if(fail)throw new Error('connection refused');return {status:200,response:listed,getResponseHeader:()=>null};});
 assert.deepEqual(await down.api.chatgptModels(),[]);fail=false;
 assert.equal((await down.api.chatgptModels()).length,3);down.api.stop();
 const refused=bridgeHarness({},{file:bridgeFile('1.4.0')});let code=503;
 refused.respond(()=>({status:code,response:listed,getResponseHeader:()=>null}));
 assert.deepEqual(await refused.api.chatgptModels(),[]);code=200;
 assert.equal((await refused.api.chatgptModels()).length,3,'an error answer is not kept either');refused.api.stop();
 const old=bridgeHarness({},{file:bridgeFile('1.3.0')});
 assert.deepEqual(await old.api.chatgptModels(),[]);assert.equal(old.requests.length,0,'a bridge before 1.4.0 lists none and is not asked');old.api.stop();
 const typed=bridgeHarness({aiEndpoint:'https://example.org/v1/chat/completions'},{file:bridgeFile('1.4.0')});
 assert.deepEqual(await typed.api.chatgptModels(),[]);assert.equal(typed.requests.length,0,'an address in the settings: no bridge list');typed.api.stop();
 const none=bridgeHarness({},{file:null});assert.deepEqual(await none.api.chatgptModels(),[]);assert.equal(none.requests.length,0);none.api.stop();
 // Chosen from that list, the model is asked for by its name, with the level.
 const pick=bridgeHarness({aiLocalModel:'gpt-6.3-astra',aiEffort:'max'},{file:bridgeFile('1.4.0')});
 await pick.api.chat([{role:'user',content:'Q'}],{stream:false});
 assert.equal(JSON.parse(pick.requests.at(-1).options.body).model,'gpt-6.3-astra');
 assert.equal(JSON.parse(pick.requests.at(-1).options.body).reasoning_effort,'max');pick.api.stop();
 assert.deepEqual(A.bridgeChoice(k=>({aiLocalModel:'GPT-6.3-Astra'})[k]),{model:'gpt-6.3-astra',effort:null});
 assert.deepEqual(A.bridgeChoice(k=>({aiLocalModel:'gpt-5 --x'})[k]),{model:'claude',effort:null},'a name that is not one asks for the default');
 assert.equal(A.BRIDGE_MODELS_FROM,'1.4.0');
});

test('from bridge 1.5.0 자동 leaves every model its own reasoning level: the request names none, local() says the bridge does so, and the list says each ChatGPT model\'s own level when the bridge gives one it knows',async()=>{
 assert.equal(A.BRIDGE_OWN_LEVEL_FROM,'1.5.0');
 const h=bridgeHarness({aiLocalModel:'gpt-6.3-astra'},{file:bridgeFile('1.5.0')});
 await h.api.chat([{role:'user',content:'Q'}],{stream:false});
 const body=JSON.parse(h.requests.at(-1).options.body);
 assert.equal(body.model,'gpt-6.3-astra');assert.equal('reasoning_effort' in body,false,'자동: no level in the request');
 assert.deepEqual(h.api.local(),{model:'gpt-6.3-astra',effort:null,version:'1.5.0',current:true,ownLevel:true});
 h.api.stop();
 const old=bridgeHarness({},{file:bridgeFile('1.4.0')});await old.api.refresh();
 assert.equal(old.api.local().ownLevel,false,'1.4.0 still asks Codex at low on 자동');old.api.stop();
 const listed={object:'list',data:[
  {id:'gpt-a',object:'model',owned_by:'chatgpt-account',name:'GPT-A',reasoning_efforts:['low','medium'],default_reasoning_effort:'medium'},
  {id:'gpt-b',object:'model',owned_by:'chatgpt-account',name:'GPT-B',reasoning_efforts:['low'],default_reasoning_effort:'LOW'},
  {id:'gpt-c',object:'model',owned_by:'chatgpt-account',name:'GPT-C',default_reasoning_effort:'ultra'},
  {id:'gpt-d',object:'model',owned_by:'chatgpt-account',name:'GPT-D',default_reasoning_effort:'minimal'},
  {id:'gpt-e',object:'model',owned_by:'chatgpt-account',name:'GPT-E',default_reasoning_effort:{effort:'high'}}]};
 assert.deepEqual(A.chatgptModelsOf(listed).map(model=>[model.id,model.defaultEffort]),[['gpt-a','medium'],['gpt-b','low'],['gpt-c',null],['gpt-d',null],['gpt-e',null]],'only a level the plugin can name');
});

test('the bridge here is weighed against the one this plugin carries, from its bridge.json read each time, whatever the AI server',async()=>{
 const {readFileSync}=await import('node:fs');
 const carried=/^const VERSION = '([^']+)';/m.exec(readFileSync(new URL('../bridge/ai-bridge.mjs',import.meta.url),'utf8'))[1];
 assert.equal(A.BRIDGE_LATEST,carried,'the version the plugin carries is the bridge file\'s own');
 const h=bridgeHarness({},{file:bridgeFile('1.3.0')});
 assert.deepEqual(await h.api.bridgeInfo(),{version:'1.3.0',latest:carried,outdated:true,lists:false,listsFrom:'1.4.0'},'1.3.0: older, and lists no ChatGPT models');
 h.setFile(bridgeFile(carried));
 assert.deepEqual(await h.api.bridgeInfo(),{version:carried,latest:carried,outdated:false,lists:true,listsFrom:'1.4.0'},'read again each time: an update shows at once');
 h.setFile(bridgeFile(carried.replace(/\d+$/,n=>String(Number(n)+9))));assert.deepEqual((({outdated,lists})=>[outdated,lists])(await h.api.bridgeInfo()),[false,true],'a newer one is not old');
 h.setFile(bridgeFile(null));
 assert.deepEqual(await h.api.bridgeInfo(),{version:'',latest:carried,outdated:true,lists:false,listsFrom:'1.4.0'},'a bridge.json that names no version is an old bridge');
 h.setFile(null);assert.equal(await h.api.bridgeInfo(),null,'no bridge: nothing to weigh');
 const other=bridgeHarness({aiEndpoint:'https://api.openai.com/v1/chat/completions'},{file:bridgeFile('1.3.0')});
 assert.equal((await other.api.bridgeInfo()).outdated,true,'with another AI server too, for the bridge also reads papers aloud');
 h.setFile(bridgeFile('1.3.0'));h.api.stop();assert.equal(await h.api.bridgeInfo(),null,'nothing once the plugin is off, an old bridge or not');other.api.stop();
});

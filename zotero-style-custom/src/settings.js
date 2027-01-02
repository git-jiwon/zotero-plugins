/* Schema-driven preferences. Values stay local; only explicit runtime actions act externally. */
(function (root) {
 'use strict';
 const HTML='http://www.w3.org/1999/xhtml',instances=new WeakMap();
 function mount({document:doc,runtime}) {
  const host=doc.getElementById('style-custom-settings-root');
  if(!host)throw new Error('Zotelier preferences container is unavailable');
  const existing=instances.get(host);if(existing)return existing;
  if(!runtime?.settingsSchema)throw new Error('Zotelier가 준비되지 않았습니다. 설정을 다시 여세요.');
  const win=doc.defaultView,schema=runtime.settingsSchema,states=new Map(),sections=new Map(),categories=new Map();
  let destroyed=false,active=schema.categories[0]?.id||'',poll=null,observer=null,statusPending=false;
  // Every string the pane shows passes through the runtime's dictionary, so an
  // English-locale Zotero reads the pane in English; keys stay Korean.
  const t=text=>typeof text==='string'&&runtime.t?runtime.t(text):text;
  // The command that installs the AI bridge on this computer: assist.js decides it (install.ps1 through PowerShell on Windows).
  const installCommand=()=>{try{const command=runtime.assist?.installCommand?.();if(command)return command;}catch(_){}return 'bridge/install.sh';};
  /* The system Zotero runs on, as the runtime says: 'windows', 'mac', 'linux' or ''. The pane installs the AI bridge
     itself on Windows and macOS: the rows marked platform: [...] show there only, and a row's
     descriptionMac is what it says on a Mac. */
  const system=()=>{try{if(typeof runtime.platform==='function'){const name=runtime.platform();if(name)return name;}return typeof runtime.isWindows==='function'&&runtime.isWindows()===true?'windows':'';}catch(_){return '';}};
  const setupHere=()=>system()==='windows'||system()==='mac';
  const shown=spec=>!spec.platform||[].concat(spec.platform).includes(system());
  const descriptionOf=spec=>system()==='mac'&&spec.descriptionMac||spec.description;
  /* A row that means something only with another row's value shows only then: spec.when is {key: [values]}, or a
     list of those of which any one will do (the server address with 'AI 서버: 직접 입력', the bridge's model with
     the bridge). It follows the value on screen, so the rows change the moment the choice does. */
  const clauses=spec=>!spec.when?[]:Array.isArray(spec.when)?spec.when:[spec.when];
  const controls=new Set(schema.settings.flatMap(spec=>clauses(spec).flatMap(clause=>Object.keys(clause))));
  // A line that says how something stands has a word of its own for this (the runtime's settingWord), whatever the line says.
  const word=key=>{try{return String(runtime.settingWord?.(key)||'');}catch(_){return '';}};
  const onScreen=key=>{const state=states.get(key);return !state?undefined:state.spec.type==='note'?word(key):state.spec.type==='boolean'?state.input.checked:state.input.value;};
  const applies=spec=>!spec.when||clauses(spec).some(clause=>Object.entries(clause).every(([key,values])=>(Array.isArray(values)?values:[values]).map(String).includes(String(onScreen(key)))));
  const TEXT_ATTRS=new Set(['aria-label','placeholder','title']);
  // The lists of the pane's selects are drawn in the pane: select-menu.js says why. Without it a select opens its own.
  const SelectMenu=root.CustomStyleSelectMenu||(typeof module!=='undefined'&&typeof require==='function'?require('./select-menu.js'):null),lists=SelectMenu?SelectMenu.attach(host):null;
  const node=(tag,text,parent,attrs={})=>{const element=doc.createElementNS(HTML,tag);if(text!==null)element.textContent=t(text);for(const [name,value]of Object.entries(attrs))element.setAttribute(name,TEXT_ATTRS.has(name)?String(t(value)):String(value));parent?.appendChild(element);return element;};
  host.replaceChildren();
  const heading=node('div',null,host,{class:'scs-heading'});const titles=node('div',null,heading,{class:'scs-titles'});node('h2','Zotelier 설정',titles);node('p','글자를 적는 칸은 ‘적용’을 눌러야 저장됩니다.',titles,{class:'scs-help'});
  const message=node('p','설정을 불러오는 중…',host,{role:'status','aria-live':'polite',class:'scs-message'});
  const live=node('section',null,host,{class:'scs-live','aria-label':'현재 동작 상태'});node('strong','현재 동작',live);node('p','현재 선택 문헌 누적 읽기',live,{class:'scs-reading-label'});const readTime=node('output','—',live,{class:'scs-reading-value','aria-label':'현재 선택 문헌 누적 읽기','aria-live':'polite'});const liveText=node('p','현재 상태를 확인하는 중…',live,{class:'scs-live-text'});
  const searchBar=node('div',null,host,{class:'scs-search'});const search=node('input',null,searchBar,{type:'search',placeholder:'설정 이름·설명 검색','aria-label':'Zotelier 설정 검색'});
  const clearSearch=node('button','검색 지우기',searchBar,{type:'button'});const resultCount=node('span','',searchBar,{role:'status'});
  const first=node('section',null,host,{class:'scs-first','aria-label':'먼저 할 것'});first.hidden=true;
  const layout=node('div',null,host,{class:'scs-layout'}),nav=node('nav',null,layout,{'aria-label':'설정 분류',class:'scs-nav'}),content=node('div',null,layout,{class:'scs-content'});
  const empty=node('p','검색에 맞는 설정이 없습니다. 검색어를 바꾸거나 지우세요.',content,{class:'scs-empty'});empty.hidden=true;
  // Whose work this is, at the foot of the page whatever is searched for or chosen above.
  const credit=node('div',null,host,{class:'scs-credit'});
  node('p','Zotelier는 Jae Yoon Sung이 만든 Style Custom(MIT)을 바탕으로 합니다. 저널 IF 열과 기관 열, 연구 작업 패널, AI 브리지, 논문 도우미의 읽어주기 · 요약 · 대화 · 문단 번역은 Style Custom에서 왔습니다.',credit);
  for(const [label,url]of[['Style Custom 저장소','https://github.com/JAEYOONSUNG/zotero-plugins'],['Zotelier 저장소','https://github.com/git-jiwon/zotero-plugins']])
   node('button',label,credit,{type:'button',class:'scs-link','data-opens':'browser',title:url}).addEventListener('click',()=>win.Zotero?.launchURL?.(url));
  const notify=(text,error=false)=>{if(destroyed)return;message.textContent=t(text);message.dataset.error=String(error);};
  const secret=spec=>!!spec.secret||spec.type==='password';
  /* The first sentence of a long description, and the rest: null when it is short or one sentence. A full stop inside
     brackets, after one letter (E. coli) or in e.g./i.e./vs./etc. ends no sentence. */
  const LEAD_MIN=90;
  function splitLead(text){
   const s=String(text||'');if(s.length<=LEAD_MIN)return null;
   let depth=0;
   for(let i=0;i<s.length;i++){
    const c=s[i];
    if('([{（'.includes(c))depth++;else if(')]}）'.includes(c))depth=Math.max(0,depth-1);
    else if(depth===0&&'.!?。'.includes(c)&&(i+1===s.length||/\s/.test(s[i+1]))){
     if(/(?:^|[\s(])(?:e\.g|i\.e|vs|etc|cf|al|[A-Za-z])$/i.test(s.slice(0,i)))continue;
     const lead=s.slice(0,i+1).trim(),rest=s.slice(i+1).trim();
     return rest.length>=20?{lead,rest}:null;
    }
   }
   return null;
  }
  // A few fields decide what the plugin can reach; a new user should see them
  // before the category list, and only while they are still blank. What the
  // runtime found by itself (the AI bridge, Translate for Zotero) is not asked
  // for, and a Korean Zotero is offered the Korean panel. '추천 끄기' in the
  // box takes it away until the same switch (TIPS, in 메뉴·디자인) is on again.
  const FIRST=['language','openalexApiKey','aiServer','deeplApiKey','citationEmail'],TIPS='setupTips';let refreshFirst=()=>{};
  const hints=()=>{try{return runtime.setupHints?.()||{};}catch(_){return {};}};
  const valueOf=state=>state.spec.type==='boolean'?state.input.checked:state.spec.type==='checklist'?checklistValue(state):state.input.value;
  // Whether what is on screen is another value than `value` (a checklist's unchecked values in any order are one value).
  const differs=(state,value)=>state.spec.type==='boolean'?state.input.checked!==value:state.spec.type==='checklist'?offKey(checklistValue(state))!==offKey(value):String(state.input.value)!==String(value??'');
  function display(state,value){
   if(state.spec.type==='boolean')state.input.checked=!!value;else if(state.spec.type==='note')state.input.textContent=String(value??'');
   else if(state.spec.type==='checklist')applyChecks(state,value);
   else{
    // A choice the runtime lists late (a ChatGPT model the bridge names) is shown as chosen before its list comes.
    const text=String(value??'');
    if(state.spec.moreOptionsAfter&&text&&!optionValues(state).includes(text))setExtra(state,[...(state.extra||[]),{value:text,label:text}]);
    state.input.value=text;
   }
  }
  /* The choices a select gains at run time (spec.moreOptionsAfter: the runtime's settingOptions), placed after the
     option it names, as written: a model's name is not translated. */
  const optionValues=state=>[...state.input.querySelectorAll('option')].map(option=>option.getAttribute('value'));
  function setExtra(state,list){
   for(const option of [...state.input.querySelectorAll('option[data-extra]')])option.remove();
   const seen=new Set((state.spec.options||[]).map(option=>String(option.value))),anchor=[...state.input.querySelectorAll('option')].find(option=>option.getAttribute('value')===state.spec.moreOptionsAfter);
   const before=anchor?anchor.nextSibling:null;state.extra=[];
   for(const option of list){
    const value=String(option&&option.value||'');if(!value||seen.has(value))continue;seen.add(value);
    const entry=doc.createElementNS(HTML,'option');entry.setAttribute('value',value);entry.setAttribute('data-extra','true');entry.textContent=String(option.label||value);
    state.input.insertBefore(entry,before);state.extra.push({value,label:entry.textContent});
   }
  }
  /* A checklist (메뉴에 보일 모델). Its value is what is left unchecked, joined with commas, so a choice that
     comes later (a model Codex adds) starts checked, and a value unchecked earlier that the list no longer shows is
     kept as it was. Its boxes are the schema's options and, as for a select (spec.moreOptionsAfter), the runtime's
     after the one named, written as they come. */
  const offList=value=>String(value??'').split(',').map(part=>part.trim()).filter(Boolean);
  const offKey=value=>[...new Set(offList(value))].sort().join(',');
  const boxesOf=state=>[...state.input.querySelectorAll('input[type="checkbox"]')];
  const boxValue=box=>String(box.getAttribute('value')||'');
  function checkOf(state,option,before=null,extra=false){
   const wrap=doc.createElementNS(HTML,'label');wrap.setAttribute('class','scs-check');if(extra)wrap.setAttribute('data-extra','true');
   const box=doc.createElementNS(HTML,'input');box.setAttribute('type','checkbox');box.setAttribute('value',String(option.value));wrap.appendChild(box);
   const name=doc.createElementNS(HTML,'span');name.textContent=extra?String(option.label||option.value):t(String(option.label||option.value));wrap.appendChild(name);
   state.input.insertBefore(wrap,before);return wrap;
  }
  function applyChecks(state,value){const off=offList(value);for(const box of boxesOf(state))box.checked=!off.includes(boxValue(box));state.kept=off;}
  function checklistValue(state){
   const boxes=boxesOf(state),shown=new Set(boxes.map(boxValue));
   return [...new Set([...(state.kept||[]).filter(value=>!shown.has(value)),...boxes.filter(box=>!box.checked).map(boxValue)])].join(',');
  }
  function setChecks(state,list){
   const now=checklistValue(state);
   for(const wrap of [...state.input.querySelectorAll('.scs-check[data-extra]')])wrap.remove();
   const seen=new Set((state.spec.options||[]).map(option=>String(option.value)));
   const anchor=boxesOf(state).find(box=>boxValue(box)===state.spec.moreOptionsAfter),before=anchor?anchor.parentNode.nextSibling:null;
   state.extra=[];
   for(const option of list){
    const value=String(option&&option.value||'');if(!value||seen.has(value))continue;seen.add(value);
    checkOf(state,{value,label:option.label},before,true);state.extra.push({value,label:String(option.label||value)});
   }
   applyChecks(state,now);
  }
  async function refreshOptions(state){
   if(!state||!state.spec.moreOptionsAfter||typeof runtime.settingOptions!=='function'||destroyed)return;
   let list=[];try{list=await runtime.settingOptions(state.spec.key)||[];}catch(_){list=[];}
   if(destroyed||!Array.isArray(list))return;
   if(state.spec.type==='checklist'){setChecks(state,list);return;}
   // What is chosen now stays chosen: a list that comes late, or without it, never changes the reader's pick.
   const chosen=String(state.input.value??'');
   if(chosen&&!(state.spec.options||[]).some(option=>String(option.value)===chosen)&&!list.some(option=>option&&String(option.value)===chosen))list=[...list,(state.extra||[]).find(option=>option.value===chosen)||{value:chosen,label:chosen}];
   setExtra(state,list);state.input.value=chosen;
  }
  /* The line the runtime adds under a row when there is something to do (spec.notice: the AI bridge here is older than
     the plugin's). Read when the pane opens, after a bridge button and after a linked row is saved; '' hides
     it. The answer asked for last is the one shown. */
  async function refreshNotice(state){
   if(!state||!state.notice||typeof runtime.settingNotice!=='function'||destroyed)return;
   const asked=state.noticeAsked=(state.noticeAsked||0)+1;
   let text='';try{text=String(await runtime.settingNotice(state.spec.key)||'');}catch(_){text='';}
   // What an empty field stands for (the folder the plugin found by itself) is written in it, greyed.
   let hint='';if(state.spec.folder)try{hint=String(await runtime.settingHint?.(state.spec.key)||'');}catch(_){hint='';}
   if(destroyed||asked!==state.noticeAsked)return;
   if(state.spec.folder)state.input.setAttribute('placeholder',hint);
   state.notice.textContent=text;state.notice.hidden=!text;
   state.input.setAttribute('aria-describedby',text?state.describedBy+' '+state.notice.id:state.describedBy);
  }
  function sync(state){
   if(FIRST.includes(state.spec.key)||[TIPS,'aiModel','aiEndpoint'].includes(state.spec.key))refreshFirst();
   if(controls.has(state.spec.key))filter();
   const busy=state.pending||categories.get(state.spec.category)?.pending;
   state.input.disabled=!!busy||state.loading;
   if(state.apply){state.apply.disabled=!!busy||state.loading||!state.dirty;state.apply.hidden=(['boolean','select','checklist'].includes(state.spec.type)||!!state.spec.folder&&!state.dirty)&&!state.error;}
   if(state.pick)state.pick.disabled=state.input.disabled;
   state.row.setAttribute('aria-busy',String(!!busy||state.loading));
   state.row.dataset.error=String(!!state.error);state.row.dataset.dirty=String(!!state.dirty);
   state.input.setAttribute('aria-invalid',String(!!state.error));
   syncNeeds();
  }
  /* Four switches do nothing on their own: each needs a partner, sometimes in
     another section. While the partner is off, the row says which one. */
  /* A PDF colour pair is set one field at a time, so a pass through an
     unreadable pair cannot be refused (going from dark-on-light to
     light-on-dark crosses one). The reader does not paint such a pair; the
     pane says so under the text colour while it stands. */
  function syncContrast(){
   const bg=states.get('readerCustomBackground'),fg=states.get('readerCustomForeground');if(!bg||!fg||!fg.contrastNote)return;
   const lum=hex=>{const m=/^#([0-9a-f]{6})$/i.exec(String(hex||''));if(!m)return null;return [0,2,4].map(i=>parseInt(m[1].slice(i,i+2),16)/255).map(c=>c<=0.03928?c/12.92:((c+0.055)/1.055)**2.4).reduce((sum,c,i)=>sum+c*[0.2126,0.7152,0.0722][i],0);};
   const a=lum(bg.input.value),b=lum(fg.input.value);
   const ratio=a==null||b==null?null:(Math.max(a,b)+0.05)/(Math.min(a,b)+0.05);
   fg.contrastNote.hidden=!(ratio!=null&&ratio<4.5);
   if(!fg.contrastNote.hidden)fg.contrastNote.textContent=t('글자와 배경의 대비가 {0}:1이라 이 조합은 PDF에 칠하지 않습니다. 4.5:1 이상이 되게 고르세요.').replace('{0}',ratio.toFixed(2));
  }
  function syncNeeds(){
   syncContrast();
   for(const state of states.values()){
    const need=state.need,partner=state.spec.requires&&states.get(state.spec.requires);if(!need||!partner)continue;
    const on=state.spec.type==='boolean'?!!state.input.checked:!!state.original,partnerOn=partner.spec.type==='boolean'?!!partner.input.checked:!!partner.original;
    need.hidden=!(on&&!partnerOn);
    if(!need.hidden)need.textContent=t("'{0}'({1})도 켜야 동작합니다.").replace('{0}',t(partner.spec.label)).replace('{1}',t(categories.get(partner.spec.category)?.label||partner.spec.category));
   }
  }
  function changed(state){state.revision++;state.dirty=differs(state,state.original);state.error=false;state.feedback.textContent=state.dirty?t('아직 적용하지 않았습니다.'):'';sync(state);}
  function parse(state){
   const spec=state.spec;
   if(spec.type==='boolean')return !!state.input.checked;
   if(spec.type==='checklist')return checklistValue(state);
   const raw=state.input.value;
   if(spec.type==='number'){
    if(!raw.trim())throw new Error('숫자를 입력하세요.');const value=Number(raw);
    if(!Number.isFinite(value)||(spec.min!==undefined&&value<spec.min)||(spec.max!==undefined&&value>spec.max))throw new Error(`범위에 맞는 숫자를 입력하세요${spec.min!==undefined||spec.max!==undefined?' ('+(spec.min??t('제한 없음'))+'–'+(spec.max??t('제한 없음'))+')':''}.`);
    if(spec.step&&spec.step!=='any'){const steps=(value-(spec.min??0))/Number(spec.step);if(Math.abs(steps-Math.round(steps))>1e-8)throw new Error('설정된 간격에 맞는 숫자를 입력하세요.');}
    return value;
   }
   if(spec.type==='select'){const option=[...(spec.options||[]),...(state.extra||[])].find(option=>String(option.value)===raw);if(!option)throw new Error('목록에서 값을 선택하세요.');return option.value;}
   if(spec.type==='color'&&!/^#[0-9a-f]{6}$/i.test(raw))throw new Error('#RRGGBB 형식의 색상을 선택하세요.');
   return raw;
  }
  // A read-only line (the AI bridge's status, the last update check) says what an action just changed.
  // The bridge's buttons can also change what it lists (an update to 1.4.0 brings the ChatGPT models).
  function refreshNotes(){if(destroyed)return;for(const other of states.values()){if(other.spec.type==='note')void hydrate(other,{force:true});if(other.spec.moreOptionsAfter)void refreshOptions(other);if(other.notice)void refreshNotice(other);}}
  async function hydrate(state,{force=false,expectedRevision=state.revision}={}){
   if(state.spec.type==='action')return;
   try{
    const value=await runtime.getSetting(state.spec.key);if(destroyed)return;
    state.original=value===undefined?state.spec.default:value;
    if(state.revision===expectedRevision&&(force||!state.dirty)){display(state,state.original);state.dirty=false;state.error=false;state.feedback.textContent='';}
   }catch(error){if(!destroyed){state.error=true;state.feedback.textContent=t('값을 읽지 못했습니다: {0}').replace('{0}',t(String(error.message||error)));}}
   finally{state.loading=false;if(!destroyed)sync(state);}
  }
  async function save(state){
   if(destroyed||state.pending||categories.get(state.spec.category)?.pending)return;
   let value;try{value=parse(state);}catch(error){state.error=true;state.feedback.textContent=t(String(error.message||error));sync(state);return;}
   const revision=state.revision;state.pending=true;state.feedback.textContent=t('적용하는 중…');sync(state);
   try{
    const result=await runtime.setSetting(state.spec.key,value);if(destroyed)return;const committed=['string','number','boolean'].includes(typeof result)?result:value;state.original=committed;
    if(state.revision===revision)display(state,committed);
    state.dirty=differs(state,committed);state.error=false;
    state.feedback.textContent=t(state.revision===revision||!state.dirty?'적용했습니다.':'이전 값을 적용했습니다. 새 입력은 아직 적용하지 않았습니다.');
    // Zotero takes a column's name when it is registered: the list keeps the old language until the next start, and says so.
    if(state.spec.key==='language'){state.chosen=true;refreshFirst();}
    if(state.spec.key==='language')state.feedback.textContent+=' '+t('문헌 목록의 열 이름은 Zotero를 다시 시작하면 바뀝니다.')+' '+t('이 설정창은 다시 열면 새 언어로 보입니다.');
    // A value that sets another (AI 서버 writes the server address) has that row read again, draft kept.
    for(const key of state.spec.linked||[]){const other=states.get(key);if(other&&!other.pending){void hydrate(other);void refreshOptions(other);void refreshNotice(other);}}
    if(state.notice)void refreshNotice(state);
    // The row is free again the moment the value is saved; the lines above it follow.
    void refreshStatus();
   }catch(error){if(!destroyed){state.error=true;state.dirty=true;state.feedback.textContent=t('적용하지 못했습니다: {0}').replace('{0}',t(String(error.message||error)));}}
   finally{state.pending=false;if(!destroyed)sync(state);}
  }
  // What was typed and not applied yet in the rows a button is about (spec.saves) is applied with it: all at once, so that none of it is left over when the window is closed meanwhile.
  async function applyDrafts(spec){
   const drafts=(spec.saves||[]).map(key=>states.get(key)).filter(other=>other?.dirty);await Promise.all(drafts.map(save));
   const wrong=drafts.find(other=>other.error);if(wrong)throw new Error(wrong.feedback.textContent);
  }
  // A button of a step (spec.steps): what it opens is in the browser, so nothing is said here unless it could not be opened.
  async function openPage(state,action){
   if(state.pending||destroyed)return;
   state.pending=true;state.error=false;let line='';
   try{await applyDrafts(state.spec);await runtime.runSettingAction(action);}catch(error){state.error=true;line=t('실행하지 못했습니다: ')+t(String(error.message||error));}
   state.pending=false;
   if(!destroyed){state.feedback.textContent=line;sync(state);}
  }
  async function reset(category){
   const section=categories.get(category);if(section.pending||destroyed)return;
   // Twenty values change at once and there is no undo: ask first, in the pane
   // itself (a pop-up would interrupt the reader). The first press arms the
   // button and says what will happen; a second press within six seconds does it.
   if(!section.armed){
    section.armed=win.setTimeout(()=>{section.armed=null;if(!destroyed)section.reset.textContent=t('이 분류 기본값 복원');},6000);
    section.reset.textContent=t('한 번 더 누르면 되돌립니다');
    notify(t('{0} 분류의 설정을 모두 기본값으로 되돌릴까요? API 키·비밀번호와 직접 입력한 주소·모델·이메일·CSS는 유지됩니다.').replace('{0}',t(section.label))+' '+t('되돌리려면 같은 버튼을 한 번 더 누르세요.'));
    return;
   }
   win.clearTimeout(section.armed);section.armed=null;section.reset.textContent=t('이 분류 기본값 복원');
   const members=[...states.values()].filter(state=>state.spec.category===category);
   if(members.some(state=>state.pending)){notify('진행 중인 적용이 끝난 뒤 기본값으로 되돌리세요.',true);return;}
   const revisions=new Map(members.map(state=>[state,state.revision]));section.pending=true;section.reset.disabled=true;members.forEach(sync);notify(section.label+' 기본값을 적용하는 중…');
   try{
    await runtime.resetSettings(category);if(destroyed)return;
    await Promise.all(members.filter(state=>!secret(state.spec)).map(state=>hydrate(state,{force:true,expectedRevision:revisions.get(state)})));
    notify(t('{0} 설정을 기본값으로 되돌렸습니다. API 키·비밀번호와 직접 입력한 주소·모델·이메일·CSS는 유지했습니다.').replace('{0}',t(section.label)));if(section.status)section.status.textContent=t('기본값으로 되돌렸습니다.');await refreshStatus();
   }catch(error){notify(t('기본값으로 되돌리지 못했습니다: ')+t(String(error.message||error)),true);}
   finally{section.pending=false;section.reset.disabled=false;if(!destroyed)members.forEach(sync);}
  }
  function filter(){
   const query=search.value.trim().toLocaleLowerCase();let count=0;
   for(const [id,section]of sections){let visible=0;for(const state of states.values())if(state.spec.category===id){const hay=[state.spec.label,descriptionOf(state.spec),state.spec.help,categories.get(id).label,...(state.spec.options||[]).map(option=>option.label),...(state.spec.steps||[]).map(step=>step.text)].map(t).concat((state.extra||[]).map(option=>option.label)).join(' ').toLocaleLowerCase();const matches=shown(state.spec)&&applies(state.spec)&&(!query||hay.includes(query));state.row.hidden=!matches;if(matches)visible++;}section.hidden=query?!visible:id!==active;if(!section.hidden)count+=visible;}
   for(const [id,category]of categories){category.button.setAttribute('aria-current',!query&&id===active?'page':'false');category.button.classList.toggle('active',!query&&id===active);}
   empty.hidden=count>0;resultCount.textContent=query?t(`${count}개 설정 검색됨`):'';
   for(const state of states.values())if(state.more){const open=!!query||state.more.toggle.getAttribute('aria-expanded')==='true';state.more.span.hidden=!open;state.more.toggle.hidden=!!query;}
  }
  function selectCategory(id){if(!categories.has(id)||destroyed)return;active=id;search.value='';filter();}
  for(const category of schema.categories){
   const button=node('button',category.label,nav,{type:'button','data-category':category.id});button.addEventListener('click',()=>selectCategory(category.id));
   const section=node('section',null,content,{class:'scs-category','data-category':category.id}),title=node('div',null,section,{class:'scs-category-heading'});node('h3',category.label,title);if(category.description)node('p',category.description,section,{class:'scs-help'});
   const resetButton=node('button','이 분류 기본값 복원',title,{type:'button','aria-label':category.label+' 기본값 복원'});resetButton.addEventListener('click',()=>reset(category.id));
   const sectionStatus=node('p','',title,{class:'scs-feedback scs-section-status',role:'status','aria-live':'polite'});
   categories.set(category.id,{label:category.label,button,reset:resetButton,status:sectionStatus,pending:false});sections.set(category.id,section);
  }
  for(const spec of schema.settings){
   const section=sections.get(spec.category);if(!section||!spec.key||states.has(spec.key))throw new Error('Invalid settings schema');
   const id='scs-'+encodeURIComponent(spec.key),row=node('div',null,section,{class:'scs-setting','data-setting':spec.key,'data-type':spec.type});
   const state={spec,row,revision:0,original:spec.default,dirty:false,pending:false,loading:spec.type!=='action',error:false};
   const descriptionID=id+'-help',feedbackID=id+'-feedback';
   const label=node('label',spec.label,row,{for:id,class:'scs-label'});const line=node('div',null,row,{class:'scs-value'});
   if(spec.type==='note'){
    /* Read-only: what the runtime found, not a value anybody sets. It still
       loads through hydrate, so it is current every time the pane opens. */
    state.input=node('output',null,line,{id,class:'scs-note'});
    // What to do one after the other (spec.steps), each step with the buttons that open its pages in the browser.
    if(spec.steps){
     line.hidden=true;
     const list=node('ol',null,row,{class:'scs-steps'});
     for(const step of spec.steps){
      const item=node('li',null,list);node('span',step.text,item);
      if(!step.buttons)continue;
      const buttons=node('div',null,item,{class:'scs-step-buttons'});
      for(const {label,action}of step.buttons)node('button',label,buttons,{type:'button','data-opens':'browser'}).addEventListener('click',()=>openPage(state,action));
     }
    }
   }else if(spec.type==='action'){
    state.input=node('button',spec.label,line,{type:'button',id});label.hidden=true;
    /* A button that opens something outside the panel says so, so the running
       self-check leaves it alone rather than putting a window on the screen. */
    if(spec.opens)state.input.setAttribute('data-opens',spec.opens);
    state.input.addEventListener('click',async()=>{if(state.pending||destroyed)return;state.pending=true;state.error=false;state.feedback.textContent=t('실행하는 중…');sync(state);
     // A long action (the AI bridge installer) rewrites this line step by step; its answer replaces it at the end.
     const progress=text=>{if(!destroyed&&state.pending&&text)state.feedback.textContent=String(text);};
     try{if(spec.saves)await applyDrafts(spec);const answer=await runtime.runSettingAction(spec.action,{progress});if(!destroyed){followWords();state.feedback.textContent=typeof answer==='string'&&answer?answer:t('실행했습니다.');await refreshStatus();refreshNotes();}}catch(error){if(!destroyed){state.error=true;state.feedback.textContent=t('실행하지 못했습니다: ')+t(String(error.message||error));refreshNotes();}}finally{state.pending=false;if(!destroyed)sync(state);}});
   }else{
    if(spec.type==='select'){state.input=node('select',null,line,{id});for(const option of spec.options||[]){const entry=node('option',null,state.input,{value:option.value});/* a language is named in its own language, whatever the interface speaks */entry.textContent=spec.literal?option.label:t(option.label);}}
    // A checklist is a group of boxes, named by the row's label: it is saved the moment a box changes, as a select is.
    else if(spec.type==='checklist'){state.input=node('fieldset',null,line,{id,class:'scs-checklist'});label.removeAttribute('for');label.id=id+'-label';state.input.setAttribute('aria-labelledby',label.id);for(const option of spec.options||[])checkOf(state,option);}
    else if(spec.type==='textarea'){state.input=node('textarea',null,line,{id,rows:spec.rows||4});}
    else if(['boolean','number','color','text','password','email','url'].includes(spec.type)){state.input=node('input',null,line,{id,type:secret(spec)?'password':spec.type==='boolean'?'checkbox':spec.type});}
    else throw new Error('Unsupported settings type: '+spec.type);
    if(secret(spec)){state.input.type='password';state.input.setAttribute('autocomplete','off');state.input.setAttribute('spellcheck','false');
     const reveal=node('button','표시',line,{type:'button','aria-pressed':'false'});reveal.setAttribute('aria-label',t('{0} 표시').replace('{0}',t(spec.label)));
     reveal.addEventListener('click',()=>{const show=state.input.type==='password';state.input.type=show?'text':'password';reveal.textContent=t(show?'가리기':'표시');reveal.setAttribute('aria-pressed',String(show));});}
    // A folder is chosen in the system's own window and saved at once; a path can be typed or pasted as well.
    if(spec.folder){state.pick=node('button','고르기',line,{type:'button','data-opens':'external'});state.pick.setAttribute('aria-label',t('{0} 고르기').replace('{0}',t(spec.label)));
     state.pick.addEventListener('click',async()=>{
      if(state.pending||destroyed)return;
      let path='';try{path=String(await runtime.pickFolder(spec.key,win)||'');}catch(error){if(!destroyed){state.error=true;state.feedback.textContent=t('폴더를 고르지 못했습니다: {0}').replace('{0}',t(String(error.message||error)));sync(state);}}
      if(!path||destroyed)return;
      state.input.value=path;changed(state);await save(state);
     });}
    if(spec.unit)node('span',spec.unit,line,{class:'scs-unit'});
    for(const key of ['min','max','step'])if(spec[key]!==undefined)state.input.setAttribute(key,spec[key]);
    display(state,spec.default);state.apply=node('button','적용',line,{type:'button','aria-label':spec.label+' 적용'});state.apply.addEventListener('click',()=>save(state));
    state.input.addEventListener('input',()=>changed(state));state.input.addEventListener('change',()=>{changed(state);if(['boolean','select','checklist'].includes(spec.type))void save(state);});
    state.input.addEventListener('keydown',event=>{if(event.key==='Enter'&&spec.type!=='textarea'){event.preventDefault();void save(state);}});
   }
   // Right under the value, before the description: what to do now, when the runtime has something to say (spec.notice).
   if(spec.notice){state.notice=node('p','',row,{id:id+'-notice',class:'scs-notice'});state.notice.hidden=true;}
   state.describedBy=descriptionID+' '+feedbackID;
   state.input.setAttribute('aria-describedby',state.describedBy);
   // A number's range is said whether or not it has a description: it was the fallback only, so most number fields never showed it.
   const range=spec.type==='number'?t('기본 {0} · 허용 {1}–{2}').replace('{0}',String(spec.default)).replace('{1}',spec.min??'∞').replace('{2}',spec.max??'∞')+(spec.step&&spec.step!==1&&spec.step!=='any'?' · '+t('{0} 단위').replace('{0}',String(spec.step)):''):'';
   const described=[descriptionOf(spec),spec.help].filter(Boolean).map(t).join(' ');
   const helpText=[described,range].filter(Boolean).join(' ')
    ||(spec.type==='note'?t('읽기 전용입니다. 값을 바꾸지 않습니다.')
    :secret(spec)?t('비밀번호로 가려 표시합니다. 분류 기본값 복원으로 지워지지 않습니다.'):'');
   const help=node('p',null,row,{id:descriptionID,class:'scs-help'});help.hidden=!helpText;
   /* A long description shows its first sentence, and the rest under 설명 더 보기 (a search shows it all).
      The whole text stays in the row, so a search still finds any word of it. */
   const parts=described?splitLead(described):null;
   if(parts){
    help.appendChild(doc.createTextNode([parts.lead,range].filter(Boolean).join(' ')));
    const more=node('span',null,help,{class:'scs-help-more'});more.textContent=' '+parts.rest;more.hidden=true;
    const toggle=node('button','설명 더 보기',row,{type:'button',class:'scs-more','aria-expanded':'false','aria-controls':descriptionID});
    toggle.addEventListener('click',()=>{const open=more.hidden;more.hidden=!open;toggle.textContent=t(open?'설명 접기':'설명 더 보기');toggle.setAttribute('aria-expanded',String(open));});
    state.more={span:more,toggle};
   }else help.textContent=helpText;
   if(spec.requires){state.need=node('p','',row,{class:'scs-help scs-need'});state.need.hidden=true;}
   if(spec.key==='readerCustomForeground'){state.contrastNote=node('p','',row,{class:'scs-help scs-need'});state.contrastNote.hidden=true;}
   state.feedback=node('p','',row,{id:feedbackID,class:'scs-feedback',role:'status','aria-live':'polite'});
   // A button's answer goes right under the button: under the description it was often below the window's edge, and the
   // first press of the bridge's buttons, which only says what the second will do, looked like no answer at all.
   if(spec.type==='action')row.insertBefore(state.feedback,line.nextSibling);
   states.set(spec.key,state);sync(state);
  }
  // Writing the words already there would still have the page laid out again.
  const put=(target,text)=>{if(target.textContent!==text)target.textContent=text;};
  let liveKey=null;
  async function refreshStatus(){
   if(destroyed||statusPending)return;statusPending=true;
   try{const value=await runtime.getSettingsStatus?.();if(destroyed)return;
    if(!value){put(readTime,'—');liveKey=null;put(liveText,t('현재 동작 정보를 제공하지 않습니다.'));return;}
    const seconds=typeof value.readSeconds==='number'&&Number.isFinite(value.readSeconds)&&value.readSeconds>=0?Math.floor(value.readSeconds):null;
    put(readTime,seconds===null?'—':(typeof runtime.formatReadTime==='function'?runtime.formatReadTime(seconds):seconds+t('초')));
    const parts=[value.version?t('버전 {0}').replace('{0}',value.version):null,t('읽기 기록 {0}').replace('{0}',t(value.recordReading?'켜짐':'꺼짐')),value.selectedTitle?t('선택: {0}').replace('{0}',value.selectedTitle):t('선택한 문헌 없음'),value.citationStatus?t('인용 조회: {0}').replace('{0}',t(value.citationStatus)):null,value.storagePath?t('저장 위치: {0}').replace('{0}',value.storagePath):null];
    // Asked for every second: drawn again only when a word of it changed.
    const text=parts.filter(Boolean),key=text.join('\n');
    if(key!==liveKey){liveKey=key;liveText.replaceChildren();for(const part of text)node('span',null,liveText,{class:'scs-live-part'}).textContent=part;}
   }catch(error){if(!destroyed){put(readTime,'—');liveKey=null;put(liveText,t('현재 동작을 확인하지 못했습니다.'));}}
   finally{statusPending=false;if(!destroyed){refreshFirst();refreshLive();}}
  }
  // A line about what is going on now (spec.live) is read again with it, while it is there to be seen.
  function refreshLive(){
   for(const state of states.values())if(state.spec.live&&applies(state.spec))Promise.resolve().then(()=>runtime.getSetting(state.spec.key)).then(text=>{if(!destroyed)put(state.input,String(text??''));},()=>{});
   followWords();
  }
  /* With the word of such a line the rows change that it decides about, and what the rows it names (spec.linked) say. What was
     said under their buttons before (구글에 연결하기: 브라우저에서 구글 로그인을 마치세요) is over then. */
  function followWords(){
   for(const key of controls){
    const state=states.get(key);if(state?.spec.type!=='note'||state.word===word(key))continue;
    state.word=word(key);filter();
    for(const other of state.spec.linked||[])void refreshNotice(states.get(other));
    for(const other of states.values())if(other.spec.type==='action'&&!other.pending&&[].concat(other.spec.when||[]).some(one=>key in one)){other.error=false;other.feedback.textContent='';sync(other);}
   }
  }
  search.addEventListener('input',filter);clearSearch.addEventListener('click',()=>{search.value='';filter();search.focus();});
  {
   const head=node('div',null,first,{class:'scs-first-head'}),heading=node('strong','먼저 할 것',head),tips=states.get(TIPS);
   if(tips)node('button','추천 끄기',head,{type:'button',class:'scs-quiet'}).addEventListener('click',async()=>{
    if(tips.pending||destroyed)return;
    tips.input.checked=false;changed(tips);await save(tips);if(destroyed)return;
    notify(tips.error?tips.feedback.textContent:t('추천을 껐습니다. {0}의 ‘{1}’에서 다시 켤 수 있습니다.').replace('{0}',t(categories.get(tips.spec.category).label)).replace('{1}',t(tips.spec.label)),tips.error);
   });
   const list=node('div',null,first,{class:'scs-first-list'}),rows=new Map(),whys=new Map();
   const bridgeWhy=t(setupHere()?'AI 요약·대화 · 기본값인 이 컴퓨터의 AI 브리지를 쓰려면 번역·AI의 ‘AI 브리지 설치·업데이트’를 누르세요. 직접 설치하려면: {0}':'AI 요약·대화 · 기본값인 이 컴퓨터의 AI 브리지를 쓰려면 플러그인 폴더에서 실행: {0}').replace('{0}',installCommand());
   const WHY={language:'Zotero가 한국어입니다 · 한국어를 고르면 패널이 한국어로 바뀝니다',openalexApiKey:'없으면 인용 수 열이 비어 있습니다',aiServer:bridgeWhy,deeplApiKey:'논문 번역 · Translate for Zotero가 설치되어 있으면 비워 둬도 됩니다',citationEmail:'(선택) 빠른 대기열 · 주소가 서버에 남습니다'};
   for(const key of FIRST){const state=states.get(key);if(!state)continue;const row=node('button',null,list,{type:'button','data-first':key});node('span',state.spec.label,row);whys.set(key,node('span',WHY[key],row,{class:'scs-first-why'}));row.addEventListener('click',()=>{selectCategory(state.spec.category);state.input.focus();});rows.set(key,row);}
   /* The AI row stays open while no AI answers. What it asks for follows the server chosen: the bridge's installer,
      the address for '직접 입력' (blank, the bridge would answer), the model name for a server that has its address. */
   const aiWhy=server=>{const address=String(onScreen('aiEndpoint')??'').trim();return server==='bridge'?bridgeWhy:server==='custom'&&!address?t('AI 요약·대화 · ‘AI 서버 주소’를 적으세요'):t('AI 요약·대화 · 이 서버에 보낼 ‘모델 이름’을 적으세요');};
   refreshFirst=()=>{if(destroyed)return;const hint=hints();const ai=hint.ai||runtime?.assist?.status?.()||{};let open=0;
    for(const [key,row]of rows){const state=states.get(key);
     let blank;
     // Offered only while the language was never chosen and Zotero itself is Korean; any choice ends it.
     if(key==='language')blank=hint.suggestLanguage==='ko-KR'&&!state.dirty&&String(state.original??'')==='en-US'&&String(valueOf(state))==='en-US'&&!state.chosen;
     else if(key==='aiServer'){blank=!ai.available;if(blank)put(whys.get(key),aiWhy(String(valueOf(state)||'bridge')));}
     else if(key==='deeplApiKey')blank=hint.translator!=='pdftranslate'&&!String(valueOf(state)??'').trim();
     else if(key==='openalexApiKey')blank=!hint.openalexInherited&&!String(valueOf(state)??'').trim();
     else blank=!String(valueOf(state)??'').trim();
     row.hidden=!blank;if(blank)open++;}
    first.hidden=!open||!!tips&&(tips.loading||tips.original===false);put(heading,t(open>1?'먼저 할 것':'아직 비어 있는 것'));};
   refreshFirst();
  }
  nav.addEventListener('keydown',event=>{if(!['ArrowUp','ArrowDown','Home','End'].includes(event.key))return;const buttons=[...nav.querySelectorAll('button')],index=buttons.indexOf(doc.activeElement);if(index<0)return;event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:Math.max(0,Math.min(buttons.length-1,index+(event.key==='ArrowDown'?1:-1)));buttons[next].focus();selectCategory(buttons[next].dataset.category);});
  function destroy(){if(destroyed)return;destroyed=true;if(poll!==null)win.clearInterval(poll);for(const section of categories.values())if(section.armed)win.clearTimeout(section.armed);observer?.disconnect();lists?.destroy();win.removeEventListener('unload',destroy);instances.delete(host);}
  async function loadValues(){
   await Promise.all([...states.values()].filter(state=>!state.pending&&!categories.get(state.spec.category)?.pending).map(state=>{state.loading=state.spec.type!=='action';sync(state);return hydrate(state);}));
   if(destroyed)return;filter();const errors=[...states.values()].filter(state=>state.error).length;notify(errors?errors+'개 설정을 읽지 못했습니다. 설정 다시 읽기로 재시도하세요.':'설정을 불러왔습니다.',errors>0);
   /* The lists that come from elsewhere (the bridge, up to 5 s) follow the values and are not waited for: Zotero keeps
      the page before this one on the screen until `ready` is settled, so a press on Zotelier in the settings did
      nothing for as long as the bridge took to answer. */
   for(const state of states.values()){if(state.spec.moreOptionsAfter)void refreshOptions(state);if(state.notice)void refreshNotice(state);}
   void refreshStatus();
  }
  const reload=node('button','설정 다시 읽기',heading,{type:'button'});reload.addEventListener('click',async()=>{if(reload.disabled||destroyed)return;reload.disabled=true;try{await loadValues();}finally{reload.disabled=false;}});
  const ready=loadValues();
  const controller={ready,destroy,refreshStatus,selectCategory};instances.set(host,controller);
  win.addEventListener('unload',destroy,{once:true});poll=win.setInterval(()=>{if(!destroyed&&host.isConnected&&!doc.hidden)void refreshStatus();},1000);
  if(win.MutationObserver){observer=new win.MutationObserver(()=>{if(!host.isConnected)destroy();});observer.observe(doc,{childList:true,subtree:true});}
  filter();return controller;
 }
 /* Zotero lists the page as soon as the plugin has registered it, a moment before the plugin is ready
    (Zotero.StyleCustom is set at the end of its start, seconds later in a large library). A page opened in between
    keeps its 'Loading' line and is drawn when the plugin is there; nothing of Zotero's waits for that. */
 const START_MS=150,START_TRIES=200;
 async function init(input){
  const doc=input?.nodeType===9?input:input?.target?.ownerDocument||input?.ownerDocument||root.document,win=doc.defaultView;
  const find=()=>win?.Zotero?.StyleCustom||root.Zotero?.StyleCustom,hostOf=()=>doc.getElementById('style-custom-settings-root');
  const draw=async()=>{
   const runtime=find();
   try{const controller=mount({document:doc,runtime});await controller.ready;return controller;}
   catch(error){const host=hostOf();if(host){host.replaceChildren();const message=doc.createElementNS(HTML,'p');const say=text=>runtime&&runtime.t?runtime.t(text):text;message.textContent=say('설정을 열지 못했습니다: ')+say(String(error.message||error));message.setAttribute('role','alert');host.appendChild(message);}throw error;}
  };
  if(find()?.settingsSchema||!win?.setTimeout||!hostOf())return draw();
  let tries=0;
  const again=()=>{if(!hostOf()?.isConnected)return;if(find()?.settingsSchema||++tries>=START_TRIES)void draw().catch(error=>{try{root.Zotero?.logError?.(error);}catch(_){}});else win.setTimeout(again,START_MS);};
  win.setTimeout(again,START_MS);
  return null;
 }
 const api={mount,init};root.CustomStyleSettings=api;if(root.document?.defaultView)root.document.defaultView.CustomStyleSettings=api;if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);

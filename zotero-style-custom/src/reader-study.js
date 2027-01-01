/* The study tabs of the reader panel: 하이라이트 · 설명 · 주석 · 인용 카드 · 노트 · 퀴즈, and the two short cards on
   the AI tab (3줄 요약 · 키워드 사전).

   reader-assist.js owns the panel, the paper's text, the answer card over the paper and everything they share;
   it lends those here (ctx) and calls build() once per tab. paper-study.js holds the prompts and the arithmetic.
   Nothing here runs by itself: a request to an AI or to Crossref, and a write to the library, is always a press,
   and the button says which (data-opens / data-writes). What a tab makes is kept with the paper (session.data). */
(function(root){
 'use strict';
 const need=(name,file)=>root[name]||(typeof require==='function'?require(file):null);
 const LIST_PAGE=60,ANNOTATION_TEXT=7500,COMMENT_LIMIT=5000,NOTE_LIMIT=60000,FOLD_AT=700,DEFAULT_COLOR='#ffd400';
 const TEXT_MARKS=['highlight','underline'];
 function create(ctx){
  const {Z,runtime,t,T,log,describe,el,button,group,menu,clean,renderMarkdown,say,copyText,toNote,structure,goToPage,jumpWithReturn,saveSoon,whenLoaded,
   aiSettings,answeredBy,byLabel,tagLabel,localLine,bridgeNotice,noAI,untilCancelled,isCancel,newToken,attachmentOf,itemOf,fieldOf,pageLabelOf,pageCount,
   tabstops,slideIndicator,uiState,persistUI,PAGE_BASE,openExternalURL,openInline,startSnip,cyclePages,loadFigures,summaryInput}=ctx;
  const fileGen=typeof ctx.fileGen==='function'?ctx.fileGen:()=>0;
  // The tab's name in the panel's head, with what its list counts (reader-assist.js headTitle).
  const headTitle=typeof ctx.headTitle==='function'?ctx.headTitle:()=>{};
  // Whether pages went since the text was read (reader-assist.js): what is made from it is marked as it is kept.
  const pagesWatch=typeof ctx.pagesWatch==='function'?ctx.pagesWatch:()=>()=>false;
  // A person's own words (reader-assist.js openEditor): the brief rows are corrected by hand the same way.
  const openEditor=typeof ctx.openEditor==='function'?ctx.openEditor:()=>{};
  const caretAtEnd=typeof ctx.caretAtEnd==='function'?ctx.caretAtEnd:()=>{};
  const editing=typeof ctx.editing==='function'?ctx.editing:()=>false;
  const showEdited=typeof ctx.showEdited==='function'?ctx.showEdited:()=>{};
  const editedTip=typeof ctx.editedTip==='function'?ctx.editedTip:()=>'';
  const confirmRedo=typeof ctx.confirmRedo==='function'?ctx.confirmRedo:(session,kind,entry,run)=>run();
  const keepSelected=typeof ctx.keepSelected==='function'?ctx.keepSelected:(session,host,draw)=>draw();
  const PS=need('CustomStylePaperStudy','./paper-study.js'),PC=need('CustomStylePaperChat','./paper-chat.js'),FIG=need('CustomStyleReaderFigures','./reader-figures.js');
  const own=text=>Object.assign(new Error(text),{own:true});
  const aiReady=()=>{try{return !!runtime.assist?.available?.();}catch(_){return false;}};
  const state=session=>session.study||(session.study={});
  const prefs=()=>{const s=uiState();if(!s.study||typeof s.study!=='object')s.study={};return s.study;};
  const setPref=(key,value)=>{prefs()[key]=value;persistUI();};
  const later=(session,fn,ms)=>{try{return session.doc.defaultView.setTimeout(fn,ms);}catch(_){return null;}};
  const cancel=(session,id)=>{if(id!==null&&id!==undefined)try{session.doc.defaultView.clearTimeout(id);}catch(_){}};
  const whoOf=entry=>entry?[byLabel(entry.by),entry.by?tagLabel(entry.model):''].filter(Boolean).join(' · ')||String(entry.model||''):'';
  const dayOf=at=>{try{return at?new Date(at).toLocaleDateString():'';}catch(_){return '';}};
  const newKey=()=>{
   try{if(Z.DataObjectUtilities&&typeof Z.DataObjectUtilities.generateKey==='function')return String(Z.DataObjectUtilities.generateKey()||'');}catch(_){}
   try{if(Z.Utilities&&typeof Z.Utilities.generateObjectKey==='function')return String(Z.Utilities.generateObjectKey()||'');}catch(_){}
   return '';
  };
  const newId=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,8);
  /* Where an annotation can be written: the PDF, in a library that takes writes. Throws what the reader is told. */
  function writable(session){
   const attachment=attachmentOf(session.reader),api=Z.Annotations;
   if(!attachment||!api||typeof api.saveFromJSON!=='function')throw own('이 Zotero에서는 주석을 만들 수 없습니다.');
   let editable=true;try{if(typeof attachment.isEditable==='function')editable=!!attachment.isEditable();}catch(_){}
   if(!editable)throw own('읽기 전용 라이브러리라서 주석을 저장할 수 없습니다.');
   return {attachment,api};
  }

  /* ---- small pieces the tabs share ------------------------------------------ */
  function card(session,parent,{title,label,cls='',main=false}){
   const doc=session.doc,root_=el(doc,'section',{'class':'sc-ra-card '+cls,'aria-label':t(label||title)},parent);
   const head=el(doc,'div',{'class':'sc-ra-card-head'},root_),h=el(doc,'h3',{'class':'sc-ra-h3',text:t(title)},head);
   /* The tab's own list or page (main): its name, and the count, are the panel's head (headTitle). Said again over the
      list it was the same words twice, one under the other. */
   if(main){root_.setAttribute('data-main','true');h.hidden=true;}
   return {root:root_,head,title:h,actions:group(el(doc,'div',{'class':'sc-ra-actions'},head))};
  }
  /* A row of choices, the chosen one a white pill on the track (the panel's segmented row). */
  function seg(session,parent,{label,items,current,onPick,mark='view'}){
   const doc=session.doc,track=group(el(doc,'div',{'class':'sc-ra-seg',role:'group','aria-label':t(label)},parent)),buttons={};
   const paint=value=>{for(const[id,b]of Object.entries(buttons))b.setAttribute('aria-pressed',String(id===String(value)));slideIndicator(track);};
   for(const[id,text,title]of items){
    const b=el(doc,'button',{type:'button','class':'sc-ra-seg-btn','aria-pressed':'false',title:title?t(title):undefined},track);
    if(mark==='view')b.setAttribute('data-safe','view');else b.setAttribute('data-writes',mark);
    b.textContent=t(text);buttons[id]=b;
    b.addEventListener('click',event=>{event.stopPropagation();paint(id);Promise.resolve().then(()=>onPick(id)).catch(log);});
   }
   paint(current);
   return {track,buttons,set:paint};
  }
  /* A one-line text box. <input type="text"> is a text box to Zotero's key handling, so typing in it is typing. */
  function searchBox(session,parent,{label,onInput}){
   const doc=session.doc,wrap=group(el(doc,'div',{'class':'sc-st-search-wrap'},parent));
   const input=el(doc,'input',{type:'text','class':'sc-st-search',placeholder:t(label),'aria-label':t(label),spellcheck:'false'},wrap);
   let timer=null;
   input.addEventListener('input',()=>{cancel(session,timer);timer=later(session,()=>{timer=null;if(!session.destroyed)onInput(String(input.value||''));},140);});
   return input;
  }
  const dot=(session,parent,color)=>{const d=el(session.doc,'span',{'class':'sc-st-dot','aria-hidden':'true'},parent);try{d.style.setProperty('--sc-dot',color||DEFAULT_COLOR);}catch(_){}return d;};
  const pageChip=(session,parent,row)=>{
   const label=row.pageLabel||(Number.isInteger(row.pageIndex)?String(row.pageIndex+1):'');if(!label)return null;
   const b=el(session.doc,'button',{type:'button','class':'sc-ref-chip','data-safe':'view',title:T('{0}쪽으로 이동',label),'aria-label':T('{0}쪽으로 이동',label)},parent);
   b.textContent='p. '+label;b.addEventListener('click',event=>{event.stopPropagation();jumpTo(session,row);});
   return b;
  };
  /* To the annotation itself when the reader knows it, else to its page. */
  function jumpTo(session,row){
   try{
    if(row.key&&typeof session.reader.navigate==='function'){Promise.resolve(session.reader.navigate({annotationID:row.key})).catch(error=>{log(error);if(Number.isInteger(row.pageIndex))goToPage(session,row.pageIndex+1);});return;}
   }catch(error){log(error);}
   if(Number.isInteger(row.pageIndex))jumpWithReturn(session,row.pageIndex+1);
  }
  /* Text that may be long: folded to a few lines with a button that unfolds it. The list keeps which of them (`key`) stand
     open, in `open`, for when it is drawn again. */
  function foldable(session,parent,render,length,open,key){
   const doc=session.doc,box=el(doc,'div',{'class':'sc-st-fold'},parent);render(box);
   if(length<=FOLD_AT)return box;
   const b=button(session,parent,{label:'더 보기',cls:'sc-ra-link sc-ra-fold',mark:'view',onClick:()=>{if(!open.delete(key))open.add(key);paint();}});
   const paint=()=>{
    const on=open.has(key),word=t(on?'줄여 보기':'더 보기'),text=b.querySelector('.sc-ra-btn-text');
    box.setAttribute('data-folded',String(!on));if(text)text.textContent=word;b.setAttribute('aria-label',word);b.setAttribute('aria-expanded',String(on));
   };
   paint();
   return box;
  }
  const emptyLine=(session,parent,text)=>el(session.doc,'p',{'class':'sc-ra-muted sc-st-empty',text},parent);
  /* One request: the system prompt, what the model reads, and the text as it arrives. */
  async function askOnce(session,{system,user,token,onDelta=null}){
   if(!aiReady())throw own(noAI());
   return runtime.assist.chat([{role:'system',content:system},{role:'user',content:user}],{signal:token,stream:true,onDelta:(piece,all)=>{if(onDelta&&!token.cancelled)onDelta(String(all||''));}});
  }
  /* The paper as a summary reads it: title, abstract and the excerpts with their sections and pages. */
  async function paperInput(session,token){
   let structured=null;
   try{structured=(await untilCancelled(structure(session),token)).structured;}catch(error){if(isCancel(error,token))throw error;log(error);}
   const item=itemOf(session.reader),meta={title:fieldOf(item,'title'),abstract:fieldOf(item,'abstractNote')};
   const input=summaryInput(structured||{},{meta,pageBase:PAGE_BASE});
   if(!clean(input.text)||!clean(input.abstract||input.title))throw own('먼저 논문의 제목과 초록을 가져오세요.');
   return input;
  }
  const sendNote=()=>(aiReady()?[localLine()?T('모델: {0}.',localLine()):'',bridgeNotice()].filter(Boolean).join(' '):t(noAI()));

  /* ---- the PDF's annotations as rows ------------------------------------------ */
  function marksOf(session){
   const rows=[];let list=[];
   try{const attachment=attachmentOf(session.reader);list=attachment&&typeof attachment.getAnnotations==='function'?attachment.getAnnotations()||[]:[];}catch(error){log(error);}
   const made=(session.data.hl&&session.data.hl.keys)||{};
   for(const a of list){
    try{
     if(!a||a.deleted)continue;
     let position={};try{position=JSON.parse(a.annotationPosition||'{}')||{};}catch(_){}
     const key=String(a.key||''),mine=made[key];
     rows.push({key,type:String(a.annotationType||''),text:String(a.annotationText||''),comment:String(a.annotationComment||''),color:String(a.annotationColor||'').toLowerCase(),
      pageLabel:String(a.annotationPageLabel||''),pageIndex:Number.isInteger(position.pageIndex)?position.pageIndex:null,sortIndex:String(a.annotationSortIndex||''),
      added:String(a.dateAdded||''),modified:String(a.dateModified||''),auto:!!mine,cat:mine?String(mine.cat||''):'',label:mine?String(mine.comment||''):''});
    }catch(error){log(error);}
   }
   return rows;
  }
  const signatureOf=rows=>rows.length+'|'+rows.reduce((max,r)=>r.modified>max?r.modified:max,'')+'|'+rows.reduce((n,r)=>n+r.comment.length+r.text.length,0);
  const labelOfMark=row=>{const c=row.auto&&PS.categoryOf(row.cat);return c?t(c.label):t(PS.MARK_TYPES[row.type]||row.type);};
  const paperTitle=session=>fieldOf(itemOf(session.reader),'title');
  /* A list that has rows and shows none says why: the words that were typed, shortened when they are long, or
     nothing when none were, and then the caller says what was picked above the list. */
  const nothingFor=query=>{const q=clean(query);return q?T('‘{0}’ 검색 결과가 없습니다.',q.length>40?q.slice(0,40).trim()+'…':q):'';};

  /* ---- 하이라이트 ---------------------------------------------------------------
     자동 하이라이트: the body goes out as numbered sentences, the answer names numbers and a category, and each
     chosen sentence becomes a Zotero highlight in its category's colour, drawn from the extraction's own
     rectangles. The keys it made are kept with the paper, so 지우기 removes those and nothing else, and leaves
     any whose comment the reader has since changed. Under it, the PDF's highlights as a list. */
  const chosenCats=()=>{const saved=prefs().cats;const list=Array.isArray(saved)?saved.filter(id=>PS.CATEGORY_IDS.includes(id)):PS.CATEGORY_IDS.slice();return PS.CATEGORY_IDS.filter(id=>list.includes(id));};
  const densityOf=()=>PS.DENSITY[prefs().density]?prefs().density:'mid';
  const autoKeys=session=>{const hl=session.data.hl&&typeof session.data.hl==='object'?session.data.hl:(session.data.hl={});if(!hl.keys||typeof hl.keys!=='object')hl.keys={};return hl.keys;};
  /* Those of them that are counted and taken away. With the records of several computers (record-sync.js) one can be known
     before Zotero has brought it here: it is left for when it has. */
  const autoHere=session=>{
   const all=Object.keys(autoKeys(session)),attachment=session.data.sync?attachmentOf(session.reader):null;
   return attachment?all.filter(key=>{try{return !!Z.Items.getByLibraryAndKey(attachment.libraryID,key);}catch(_){return true;}}):all;
  };
  function buildMarks(session,pane){
   const doc=session.doc,ui=state(session).marks={query:'',limit:LIST_PAGE,source:'all',colors:new Set(),armed:null,busy:false,token:null,line:'',error:false};
   const auto=card(session,pane,{title:'자동 하이라이트',cls:'sc-st-auto'});
   ui.stop=button(session,auto.actions,{label:'중지',title:'중지',cls:'sc-ra-link',mark:'view',onClick:()=>{try{ui.token&&ui.token.cancel();}catch(_){}}});ui.stop.hidden=true;
   ui.intro=el(doc,'p',{'class':'sc-ra-note',text:t('AI가 본문에서 핵심 문장을 골라 PDF에 Zotero 하이라이트로 표시합니다. 분류마다 색이 다릅니다.')},auto.root);
   const cats=group(el(doc,'div',{'class':'sc-st-cats',role:'group','aria-label':t('표시할 분류')},auto.root));ui.cats={};
   for(const c of PS.CATEGORIES){
    const b=el(doc,'button',{type:'button','class':'sc-ra-btn sc-st-cat','data-safe':'view','data-cat':c.id,'aria-pressed':'true',title:t('이 분류를 표시할지 고릅니다')},cats);
    dot(session,b,c.color);el(doc,'span',{'class':'sc-ra-btn-text',text:t(c.label)},b);ui.cats[c.id]=b;
    b.addEventListener('click',event=>{event.stopPropagation();const now=chosenCats(),next=now.includes(c.id)?now.filter(x=>x!==c.id):[...now,c.id];setPref('cats',next);paintAuto(session);});
   }
   ui.density=seg(session,auto.root,{label:'표시할 양',items:Object.entries(PS.DENSITY).map(([id,d])=>[id,d.label,T('{0}–{1}문장',d.min,d.max)]),current:densityOf(),onPick:id=>setPref('density',id)});
   const row=group(el(doc,'div',{'class':'sc-ra-row sc-ra-wrap'},auto.root));
   ui.run=button(session,row,{label:'핵심 문장 표시하기',iconName:'highlight',cls:'sc-ra-primary',mark:'ai',onClick:()=>runAuto(session)});
   ui.clear=button(session,row,{label:'지우기',iconName:'trash',cls:'sc-ra-secondary',mark:'library',onClick:()=>clearAuto(session)});
   ui.note=el(doc,'p',{'class':'sc-ra-note',role:'status','aria-live':'polite'},auto.root);
   const list=card(session,pane,{title:'하이라이트',cls:'sc-st-listcard',main:true});ui.title=list.title;
   button(session,list.actions,{title:'Markdown으로 복사',iconName:'copy',cls:'sc-ra-icon',mark:'view',onClick:()=>{const rows=shownMarks(session);return rows.length?copyText(session,PS.marksMarkdown(rows,{title:paperTitle(session),label:labelOfMark})):say(session,t('복사할 하이라이트가 없습니다.'));}});
   button(session,list.actions,{title:'CSV로 복사',iconName:'list',cls:'sc-ra-icon',mark:'view',onClick:()=>{const rows=shownMarks(session);return rows.length?copyText(session,PS.marksCSV(rows,{label:labelOfMark})):say(session,t('복사할 하이라이트가 없습니다.'));}});
   button(session,list.actions,{title:'하위 노트로 저장',iconName:'noteAdd',cls:'sc-ra-icon',mark:'note',onClick:()=>{const rows=shownMarks(session);if(!rows.length){say(session,t('저장할 하이라이트가 없습니다.'));return;}return toNote(session,{heading:t('하이라이트'),text:PS.marksList(rows,{label:labelOfMark})});}});
   ui.search=searchBox(session,list.root,{label:'하이라이트 검색',onInput:value=>{ui.query=value;ui.limit=LIST_PAGE;renderMarks(session);}});
   ui.sourceSeg=seg(session,list.root,{label:'만든 방법',items:[['all','전체'],['own','직접'],['auto','자동']],current:'all',onPick:id=>{ui.source=id;ui.limit=LIST_PAGE;renderMarks(session);}});
   ui.sort=menu(session,list.actions,{label:'정렬',ariaLabel:'하이라이트 정렬',items:[{value:'doc',label:t('본문 순서')},{value:'new',label:t('최신순')},{value:'old',label:t('오래된순')}],current:prefs().sort||'doc',onPick:value=>{setPref('sort',value);ui.sort.set({current:value});renderMarks(session);}});
   ui.colorRow=group(el(doc,'div',{'class':'sc-st-colors',role:'group','aria-label':t('색으로 거르기'),hidden:true},list.root));
   ui.list=group(el(doc,'div',{'class':'sc-st-list',role:'list'},list.root));
   paintAuto(session);renderMarks(session);
  }
  function paintAuto(session){
   const ui=state(session).marks;if(!ui)return;
   const now=chosenCats(),made=autoHere(session).length;
   for(const[id,b]of Object.entries(ui.cats)){b.setAttribute('aria-pressed',String(now.includes(id)));b.disabled=ui.busy;}
   for(const b of Object.values(ui.density.buttons))b.disabled=ui.busy;
   ui.run.disabled=ui.busy||!now.length;ui.stop.hidden=!ui.busy;
   ui.clear.hidden=!made||ui.busy;
   // What it does is said until it has done it once on this paper.
   if(ui.intro)ui.intro.hidden=made>0;
   const text=ui.clear.querySelector('.sc-ra-btn-text'),label=ui.armed?T('{0}개 지우기 확인',made):T('자동 하이라이트 {0}개 지우기',made);
   if(text)text.textContent=label;ui.clear.setAttribute('aria-label',label);ui.clear.title=t('자동으로 표시한 하이라이트만 PDF에서 지웁니다. 코멘트를 고친 것은 남깁니다.');
   const last=session.data.hl&&session.data.hl.last;
   const idle=ui.line||(last&&made?T('{0} · {1}개 표시 · {2}',dayOf(last.at),made,whoOf(last)||t('모델 미표기')):aiReady()?[t('눌러야 보냅니다. 본문 문장을 AI에 보내고, 고른 문장을 이 PDF의 하이라이트로 저장합니다.'),sendNote()].filter(Boolean).join(' '):t(noAI()));
   ui.note.textContent=idle;ui.note.dataset.error=ui.error?'true':'false';
   tabstops(session);
  }
  const autoSay=(session,text,isError=false)=>{const ui=state(session).marks;if(!ui)return;ui.line=text||'';ui.error=!!isError;paintAuto(session);};
  async function runAuto(session){
   const ui=state(session).marks;if(!ui||ui.busy)return;
   const cats=chosenCats();if(!cats.length)return;
   const token=ui.token=newToken();ui.busy=true;ui.armed=null;autoSay(session,t('본문을 읽는 중…'));
   let made=0,skipped=0;const counts={};
   try{
    const {attachment,api}=writable(session);
    if(!aiReady())throw own(noAI());
    await untilCancelled(whenLoaded(session),token);
    /* The places are worked out from the text of the file in the view as it is now; a reload before one is written
       (pages turned or taken out) would put it on another page, so it stops there and says so. */
    const gen=fileGen(session),moved=()=>{if(fileGen(session)!==gen)throw Object.assign(new Error('reloaded'),{code:'reloaded'});};
    const {structured}=await untilCancelled(structure(session),token);
    moved();
    if(session.fallback||!session.pageSizes)throw own('이 PDF는 문장의 위치를 알 수 없어 하이라이트를 그릴 수 없습니다.');
    const input=PS.highlightInput(structured,{pageBase:PAGE_BASE});
    if(input.total<8)throw own('본문에서 표시할 문장을 찾지 못했습니다.');
    const prompt=PS.highlightPrompt({categories:cats,density:densityOf(),count:input.shown});
    autoSay(session,t('AI가 핵심 문장을 고르는 중…'));
    const frozen=aiSettings();
    const reply=await askOnce(session,{system:prompt.system,user:input.text,token,onDelta:all=>{const n=PS.parseHighlights(all,{rows:input.rows,categories:prompt.categories,max:prompt.max}).length;if(n&&!session.destroyed)autoSay(session,T('AI가 핵심 문장을 고르는 중… {0}개',n));}});
    if(session.destroyed||token.cancelled)throw Object.assign(own('중지했습니다.'),{code:'cancelled'});
    const picks=PS.parseHighlights(reply,{rows:input.rows,categories:prompt.categories,max:prompt.max});
    if(!picks.length)throw own('AI의 답에서 고른 문장을 읽지 못했습니다. 다시 해 보세요.');
    // A sentence that is already highlighted on that page is left as the reader has it.
    const have=new Set(marksOf(session).filter(r=>r.type==='highlight').map(r=>r.pageIndex+'|'+clean(r.text))),keys=autoKeys(session);
    for(const pick of picks){
     if(token.cancelled||session.destroyed)break;
     moved();
     const row=input.rows[pick.n-1],sentence=structured.sections[row.si].paragraphs[row.pi].sentences[row.xi];
     const place=PS.placeOf(sentence,session.pageSizes[row.page],{offset:row.offset}),text=clean(sentence.text).slice(0,ANNOTATION_TEXT);
     if(!place||have.has(place.pageIndex+'|'+text)){skipped++;continue;}
     const cat=PS.categoryOf(pick.cat),key=newKey();if(!key)throw own('이 Zotero에서는 주석을 만들 수 없습니다.');
     const comment=t(cat.label)+' · '+t('자동 하이라이트');
     // Written down before it is drawn: when the reader is closed meanwhile, it can still be taken back on the next opening.
     const mine={cat:cat.id,comment,at:Date.now()};
     keys[key]=mine;saveSoon(session,{drawn:''});
     try{await api.saveFromJSON(attachment,{key,type:'highlight',color:cat.color,comment,text,pageLabel:pageLabelOf(session,place.pageIndex),sortIndex:place.sortIndex,position:{pageIndex:place.pageIndex,rects:place.rects}});}
     catch(error){delete keys[key];saveSoon(session,{drawn:''});throw error;}
     // 지우기 in another reader of the paper found nothing of it yet and struck it off: it is there now, to be taken back by the next.
     if(!keys[key]){keys[key]=mine;saveSoon(session,{drawn:''});}
     have.add(place.pageIndex+'|'+text);made++;counts[cat.id]=(counts[cat.id]||0)+1;
     if(made%4===0)autoSay(session,T('하이라이트를 표시하는 중… {0}/{1}',made,picks.length));
    }
    session.data.hl.last={at:Date.now(),made,by:answeredBy()||undefined,model:frozen.model,truncated:input.truncated||undefined};
    saveSoon(session,{drawn:'marks'});
    const parts=PS.CATEGORIES.filter(c=>counts[c.id]).map(c=>t(c.label)+' '+counts[c.id]).join(' · ');
    autoSay(session,(made?T('하이라이트 {0}개를 표시했습니다.',made)+(parts?' ('+parts+')':''):t('새로 표시한 문장이 없습니다.'))+(skipped?' '+T('이미 표시돼 있거나 위치를 알 수 없는 {0}개는 건너뛰었습니다.',skipped):'')+(input.truncated?' '+t('긴 논문이라 일부 문장만 보냈습니다.'):'')+(token.cancelled?' '+t('중간에 중지했습니다.'):''));
   }catch(error){
    if(isCancel(error,token))autoSay(session,made?T('중지했습니다. 그때까지 {0}개를 표시했습니다.',made):t('중지했습니다.'));
    else if(error&&error.code==='reloaded')autoSay(session,made?T('파일이 다시 열려 멈췄습니다. 그때까지 {0}개를 표시했습니다.',made):t('파일이 다시 열려 하이라이트를 멈췄습니다. 다시 눌러 주세요.'),true);
    else{log(error);autoSay(session,describe(error),true);}
   }
   ui.busy=false;ui.token=null;
   if(!session.destroyed){paintAuto(session);renderMarks(session);}
  }
  /* Two presses: the first says what the second will do. Only what 자동 하이라이트 made, and of those only the ones the
     reader has not written on. */
  async function clearAuto(session){
   const ui=state(session).marks;if(!ui||ui.busy)return;
   const keys=autoKeys(session),all=autoHere(session);if(!all.length)return;
   if(!ui.armed){
    ui.armed=later(session,()=>{ui.armed=null;if(!session.destroyed){ui.line='';paintAuto(session);}},7000)||true;
    autoSay(session,T('한 번 더 누르면 자동 하이라이트 {0}개를 PDF에서 지웁니다. 되돌릴 수 없습니다.',all.length));return;
   }
   cancel(session,ui.armed===true?null:ui.armed);ui.armed=null;ui.busy=true;paintAuto(session);
   let removed=0,kept=0;
   try{
    const {attachment}=writable(session);
    for(const key of all){
     let item=null;try{item=Z.Items.getByLibraryAndKey(attachment.libraryID,key)||null;}catch(_){}
     if(!item||item.deleted){delete keys[key];continue;}
     // Written on since: it is the reader's own now, and stays.
     if(String(item.annotationComment||'')!==String(keys[key].comment||'')){delete keys[key];kept++;continue;}
     let editable=true;try{if(typeof item.isEditable==='function')editable=!!item.isEditable();}catch(_){}
     if(!editable||typeof item.eraseTx!=='function'){kept++;continue;}
     await item.eraseTx();delete keys[key];removed++;
    }
    if(!Object.keys(keys).length&&session.data.hl)delete session.data.hl.last;
    saveSoon(session,{drawn:'marks'});
    autoSay(session,T('자동 하이라이트 {0}개를 지웠습니다.',removed)+(kept?' '+T('코멘트를 고쳤거나 지울 수 없는 {0}개는 남겼습니다.',kept):''));
   }catch(error){log(error);saveSoon(session,{drawn:'marks'});autoSay(session,describe(error),true);}
   ui.busy=false;
   if(!session.destroyed){paintAuto(session);renderMarks(session);}
  }
  function shownMarks(session){
   const ui=state(session).marks,rows=marksOf(session).filter(r=>TEXT_MARKS.includes(r.type));
   return PS.sortMarks(PS.filterMarks(rows,{query:ui.query,source:ui.source,colors:ui.colors.size?[...ui.colors]:null}),prefs().sort||'doc');
  }
  function renderMarks(session){
   const ui=state(session).marks;if(!ui)return;
   const doc=session.doc,all=marksOf(session).filter(r=>TEXT_MARKS.includes(r.type));
   // The colours in use, as filters: none chosen means all.
   const colors=[...new Set(all.map(r=>r.color).filter(Boolean))];
   for(const c of [...ui.colors])if(!colors.includes(c))ui.colors.delete(c);
   ui.colorRow.replaceChildren();ui.colorRow.hidden=colors.length<2;
   for(const c of colors){
    const name=(()=>{
     let given='';try{given=clean(((runtime.cache&&runtime.cache.readerSettings&&runtime.cache.readerSettings.colorLabels)||{})[c]);}catch(_){}
     if(given)return given;
     const cat=PS.CATEGORIES.find(x=>x.color===c);if(cat&&all.some(r=>r.color===c&&r.auto))return t(cat.label);
     const tools_=root.CustomStyleReaderTools,named=tools_&&typeof tools_.colorName==='function'?tools_.colorName(c):null;
     return named?t(named.name):c;
    })();
    const b=el(doc,'button',{type:'button','class':'sc-ra-btn sc-st-color','data-safe':'view','aria-pressed':String(ui.colors.has(c)),title:name,'aria-label':T('{0} 색만 보기',name)},ui.colorRow);
    dot(session,b,c);el(doc,'span',{'class':'sc-ra-btn-text',text:String(all.filter(r=>r.color===c).length)},b);
    b.addEventListener('click',event=>{event.stopPropagation();if(ui.colors.has(c))ui.colors.delete(c);else ui.colors.add(c);ui.limit=LIST_PAGE;renderMarks(session);});
   }
   const rows=shownMarks(session);
   ui.title.textContent=all.length?T('하이라이트 · {0}',rows.length===all.length?all.length:rows.length+'/'+all.length):t('하이라이트');headTitle(session,'marks',ui.title.textContent);
   ui.list.replaceChildren();
   if(!all.length)emptyLine(session,ui.list,t('아직 하이라이트가 없습니다. PDF에서 글을 골라 색을 누르거나, 위의 ‘핵심 문장 표시하기’를 누르세요.'));
   else if(!rows.length)emptyLine(session,ui.list,nothingFor(ui.query)||t(ui.source==='auto'?(ui.colors.size?'자동으로 표시한 하이라이트에는 고른 색이 없습니다.':'자동으로 표시한 하이라이트가 없습니다.'):(ui.colors.size?'직접 표시한 하이라이트에는 고른 색이 없습니다.':'직접 표시한 하이라이트가 없습니다.')));
   for(const row of rows.slice(0,ui.limit))markRow(session,ui.list,row);
   if(rows.length>ui.limit)button(session,ui.list,{label:T('더 보기 ({0}개 남음)',rows.length-ui.limit),cls:'sc-ra-secondary',mark:'view',onClick:()=>{ui.limit+=LIST_PAGE;renderMarks(session);}});
   if(ctx.setBadge)ctx.setBadge(session,'marks',all.length);
   tabstops(session);
  }
  function markRow(session,parent,row){
   const doc=session.doc,item=el(doc,'article',{'class':'sc-st-row',role:'listitem','data-key':row.key},parent);
   const head=el(doc,'div',{'class':'sc-st-row-head'},item);
   dot(session,head,row.color);el(doc,'span',{'class':'sc-st-kind',text:labelOfMark(row)},head);
   pageChip(session,head,row);
   // A note or an area has none of the paper's words to show: its kind is in the head, and the page chip goes to it.
   const text=clean(row.text);
   if(text){
    const b=el(doc,'button',{type:'button','class':'sc-st-quote','data-safe':'view',title:t('PDF에서 이 자리로 이동'),'aria-label':T('PDF에서 이 자리로 이동: {0}',text.slice(0,80))},item);
    el(doc,'span',{'class':'sc-st-quote-in',text},b);b.addEventListener('click',event=>{event.stopPropagation();jumpTo(session,row);});
   }
   // The label 자동 하이라이트 wrote is already the row's kind: only a comment the reader wrote is shown under it.
   if(clean(row.comment)&&!(row.auto&&row.comment===row.label))el(doc,'p',{'class':'sc-st-comment',text:String(row.comment).trim()},item);
   return item;
  }

  /* ---- 주석: what the reader has written on the paper ---------------------------- */
  /* A comment is the reader's: the label 자동 하이라이트 wrote on its own highlight is not one until it is changed. */
  const commented=rows=>rows.filter(r=>(clean(r.comment)&&!(r.auto&&r.comment===r.label))||r.type==='note'||r.type==='text');
  function buildComments(session,pane){
   const doc=session.doc,ui=state(session).comments={query:'',limit:LIST_PAGE};
   const c=card(session,pane,{title:'주석',cls:'sc-st-listcard',main:true});ui.title=c.title;
   button(session,c.actions,{title:'Markdown으로 복사',iconName:'copy',cls:'sc-ra-icon',mark:'view',onClick:()=>{const rows=shownComments(session);return rows.length?copyText(session,PS.marksMarkdown(rows,{title:paperTitle(session),label:labelOfMark})):say(session,t('복사할 주석이 없습니다.'));}});
   button(session,c.actions,{title:'하위 노트로 저장',iconName:'noteAdd',cls:'sc-ra-icon',mark:'note',onClick:()=>{const rows=shownComments(session);if(!rows.length){say(session,t('저장할 주석이 없습니다.'));return;}return toNote(session,{heading:t('주석'),text:PS.marksList(rows,{label:labelOfMark})});}});
   ui.intro=el(doc,'p',{'class':'sc-ra-note',text:t('PDF에서 글을 고르고 ‘주석 달기’를 누르면 그 자리에 메모를 남깁니다. 남긴 메모가 여기에 모입니다.')},c.root);
   ui.search=searchBox(session,c.root,{label:'주석 검색',onInput:value=>{ui.query=value;ui.limit=LIST_PAGE;renderComments(session);}});
   ui.sortSeg=seg(session,c.root,{label:'정렬',items:[['doc','본문 순서'],['new','최신순']],current:prefs().commentSort==='new'?'new':'doc',onPick:id=>{setPref('commentSort',id);renderComments(session);}});
   ui.list=group(el(doc,'div',{'class':'sc-st-list',role:'list'},c.root));
   renderComments(session);
  }
  const shownComments=session=>{const ui=state(session).comments;return PS.sortMarks(PS.filterMarks(commented(marksOf(session)),{query:ui.query}),prefs().commentSort==='new'?'new':'doc');};
  function renderComments(session){
   const ui=state(session).comments;if(!ui)return;
   const all=commented(marksOf(session)),rows=shownComments(session);
   ui.title.textContent=all.length?T('주석 · {0}',rows.length===all.length?all.length:rows.length+'/'+all.length):t('주석');headTitle(session,'comments',ui.title.textContent);if(ui.intro)ui.intro.hidden=all.length>0;
   ui.list.replaceChildren();
   if(!all.length)emptyLine(session,ui.list,t('아직 남긴 주석이 없습니다.'));
   else if(!rows.length)emptyLine(session,ui.list,nothingFor(ui.query));
   for(const row of rows.slice(0,ui.limit))markRow(session,ui.list,row);
   if(rows.length>ui.limit)button(session,ui.list,{label:T('더 보기 ({0}개 남음)',rows.length-ui.limit),cls:'sc-ra-secondary',mark:'view',onClick:()=>{ui.limit+=LIST_PAGE;renderComments(session);}});
   if(ctx.setBadge)ctx.setBadge(session,'comments',all.length);
   tabstops(session);
  }
  /* What was selected, with the reader's own words on it: a highlight annotation carrying the comment. */
  async function saveComment(session,passage,text){
   const comment=String(text||'').trim().slice(0,COMMENT_LIMIT);if(!comment)return false;
   if(!passage||!passage.position||!Array.isArray(passage.position.rects)||!passage.position.rects.length)throw own('주석을 붙일 자리를 알 수 없습니다.');
   const {attachment,api}=writable(session),key=newKey();if(!key)throw own('이 Zotero에서는 주석을 만들 수 없습니다.');
   const position=JSON.parse(JSON.stringify(passage.position)),pageIndex=Number(position.pageIndex);
   await api.saveFromJSON(attachment,{key,type:'highlight',color:passage.color||DEFAULT_COLOR,comment,text:clean(passage.text).slice(0,ANNOTATION_TEXT),pageLabel:pageLabelOf(session,pageIndex),
    sortIndex:passage.sortIndex||PS.sortIndex(pageIndex,0,0),position});
   if(!session.destroyed)refreshLists(session);
   return true;
  }
  /* 하이라이트 from the selection popup's menu, for a popup drawn without Zotero's own colour buttons (where
     the menu presses one of those): the selection as a highlight in the colour given, with no comment. */
  async function saveHighlight(session,passage){
   if(!passage||!passage.position||!Array.isArray(passage.position.rects)||!passage.position.rects.length)throw own('하이라이트할 자리를 알 수 없습니다.');
   const {attachment,api}=writable(session),key=newKey();if(!key)throw own('이 Zotero에서는 주석을 만들 수 없습니다.');
   const position=JSON.parse(JSON.stringify(passage.position)),pageIndex=Number(position.pageIndex);
   const color=/^#[0-9a-f]{6}$/i.test(String(passage.color||''))?String(passage.color).toLowerCase():DEFAULT_COLOR;
   await api.saveFromJSON(attachment,{key,type:'highlight',color,comment:'',text:clean(passage.text).slice(0,ANNOTATION_TEXT),pageLabel:pageLabelOf(session,pageIndex),
    sortIndex:passage.sortIndex||PS.sortIndex(pageIndex,0,0),position});
   if(!session.destroyed)refreshLists(session);
   return true;
  }
  /* The two lists follow the PDF: called once a second for an open panel, and it draws only when something changed. */
  function refreshLists(session,{onlyIfChanged=false}={}){
   const st=session.study;if(!st)return;
   const now=signatureOf(marksOf(session));
   if(onlyIfChanged&&st.signature===now)return;
   st.signature=now;
   if(st.marks&&!st.marks.busy){if(session.data.sync)paintAuto(session);renderMarks(session);}
   if(st.comments)renderComments(session);
  }
  function tick(session){
   if(!session||session.destroyed||!session.open||!session.study||!session.loaded)return;
   if(session.tab!=='marks'&&session.tab!=='comments')return;
   try{refreshLists(session,{onlyIfChanged:true});}catch(error){log(error);}
  }

  /* ---- 설명: every answer the card over the paper gave, kept with the paper -------- */
  const explanations=session=>Array.isArray(session.data.ex)?session.data.ex:(session.data.ex=[]);
  const KIND_LABEL={explain:'설명',infographic:'인포그래픽',translate:'번역',ask:'질문',region:'영역 설명',figure:'그림 설명',dict:'사전'};
  function buildExplain(session,pane){
   const doc=session.doc,ui=state(session).explain={query:'',kind:'all',limit:20,armed:null,open:new Set()};
   const c=card(session,pane,{title:'설명',cls:'sc-st-listcard',main:true});ui.title=c.title;
   button(session,c.actions,{title:'Markdown으로 복사',iconName:'copy',cls:'sc-ra-icon',mark:'view',onClick:()=>{const rows=shownExplanations(session);return rows.length?copyText(session,PS.explanationsMarkdown(rows,{title:paperTitle(session),region:t('고른 영역')})):say(session,t('복사할 설명이 없습니다.'));}});
   ui.clear=button(session,c.actions,{title:'설명 모두 지우기',iconName:'trash',cls:'sc-ra-icon',mark:'cache',onClick:()=>clearExplanations(session)});
   ui.intro=el(doc,'p',{'class':'sc-ra-note',text:t('PDF에서 글을 고르면 설명·번역·질문 버튼이 나옵니다. 그림·표·수식은 마우스를 올려 설명받기를 누르거나 영역으로 고릅니다. 받은 답이 여기에 쌓입니다.')},c.root);
   const row=group(el(doc,'div',{'class':'sc-ra-row sc-ra-wrap'},c.root));
   button(session,row,{label:'영역 설명',title:'그림·표·수식을 끌어서 고르면 AI가 설명합니다',iconName:'crop',cls:'sc-ra-primary',mark:'ai',onClick:()=>startSnip(session)});
   ui.search=searchBox(session,c.root,{label:'설명 검색',onInput:value=>{ui.query=value;ui.limit=20;renderExplain(session);}});
   ui.kindSeg=seg(session,c.root,{label:'종류',items:[['all','전체'],['text','글'],['region','그림·영역']],current:'all',onPick:id=>{ui.kind=id;ui.limit=20;renderExplain(session);}});
   ui.list=group(el(doc,'div',{'class':'sc-st-list'},pane));
   renderExplain(session);
  }
  const shownExplanations=session=>{const ui=state(session).explain;return PS.filterExplanations(explanations(session),{query:ui?ui.query:'',kind:ui?ui.kind:'all'});};
  function renderExplain(session){
   const ui=state(session).explain;if(!ui)return;
   const doc=session.doc,all=explanations(session),rows=shownExplanations(session);
   ui.title.textContent=all.length?T('설명 · {0}',rows.length===all.length?all.length:rows.length+'/'+all.length):t('설명');headTitle(session,'explain',ui.title.textContent);if(ui.intro)ui.intro.hidden=all.length>0;
   ui.clear.hidden=!all.length;ui.list.replaceChildren();
   if(!all.length)emptyLine(session,ui.list,t('아직 받은 설명이 없습니다.'));
   else if(!rows.length)emptyLine(session,ui.list,nothingFor(ui.query)||t(ui.kind==='region'?'아직 설명받은 그림이나 영역이 없습니다.':'아직 설명받은 글이 없습니다.'));
   for(const record of rows.slice(0,ui.limit)){
    const item=el(doc,'article',{'class':'sc-ra-card sc-st-ex','data-id':record.id},ui.list);
    const head=el(doc,'div',{'class':'sc-st-row-head'},item);
    el(doc,'span',{'class':'sc-st-kind',text:t(KIND_LABEL[record.kind]||'설명')},head);
    if(record.page){const b=el(doc,'button',{type:'button','class':'sc-ref-chip','data-safe':'view',title:T('{0}쪽으로 이동',record.page),'aria-label':T('{0}쪽으로 이동',record.page)},head);b.textContent='p. '+record.page;b.addEventListener('click',event=>{event.stopPropagation();jumpWithReturn(session,record.page);});}
    const actions=el(doc,'div',{'class':'sc-ra-actions'},head);
    const answers=(record.thread||[]).filter(m=>m.role==='assistant'),last=answers[answers.length-1];
    button(session,actions,{title:'이어서 묻기',iconName:'message',cls:'sc-ra-icon',mark:'view',onClick:()=>openInline(session,{resume:record})});
    button(session,actions,{title:'답변 복사',iconName:'copy',cls:'sc-ra-icon',mark:'view',onClick:()=>copyText(session,answers.map(m=>m.content).join('\n\n'))});
    button(session,actions,{title:'하위 노트로 저장',iconName:'noteAdd',cls:'sc-ra-icon',mark:'note',onClick:()=>toNote(session,{heading:t(KIND_LABEL[record.kind]||'설명'),question:record.text?'“'+clean(record.text).slice(0,400)+'”':record.label?(record.page?T('{0}쪽의 {1}',record.page,record.label):record.label):record.page?T('{0}쪽에서 고른 영역',record.page):t('고른 영역'),text:PS.threadText(record.thread),by:last&&last.by,model:last&&(last.source||last.model),
     // An infographic's note has its picture.
     graphic:(answers.filter(m=>m.graphic).pop()||{}).graphic||null,page:record.page||0})});
    button(session,actions,{title:'이 설명 지우기',iconName:'close',cls:'sc-ra-icon',mark:'cache',onClick:()=>{session.data.ex=explanations(session).filter(r=>r.id!==record.id);saveSoon(session,{drawn:'ex'});renderExplain(session);}});
    if(record.text)el(doc,'blockquote',{'class':'sc-st-quote-text',text:clean(record.text).slice(0,600)+(record.text.length>600?'…':'')},item);
    else if(record.label)el(doc,'blockquote',{'class':'sc-st-quote-text',text:record.label},item);
    const length=(record.thread||[]).reduce((n,m)=>n+String(m.content||'').length,0);
    foldable(session,item,box=>{
     for(const m of record.thread||[]){
      if(m.role==='user'){if(!m.auto)el(doc,'p',{'class':'sc-st-asked',text:'Q. '+m.content},box);continue;}
      const body=el(doc,'div',{'class':'sc-ra-md'},box);
      if(m.kind==='translation')body.textContent=m.content;else renderMarkdown(doc,body,m.content,{pages:pageCount(session.reader),onPage:page=>goToPage(session,page)});
     }
    },length,ui.open,record.id);
    const who=last?(last.kind==='translation'?(last.source?T('번역기: {0}',last.source):''):whoOf(last)):'';
    el(doc,'p',{'class':'sc-ra-note',text:[who,dayOf(record.at)].filter(Boolean).join(' · ')},item);
   }
   if(rows.length>ui.limit)button(session,ui.list,{label:T('더 보기 ({0}개 남음)',rows.length-ui.limit),cls:'sc-ra-secondary',mark:'view',onClick:()=>{ui.limit+=20;renderExplain(session);}});
   if(ctx.setBadge)ctx.setBadge(session,'explain',all.length);
   tabstops(session);
  }
  function clearExplanations(session){
   const ui=state(session).explain;if(!ui||!explanations(session).length)return;
   if(!ui.armed){ui.armed=later(session,()=>{ui.armed=null;},7000)||true;say(session,T('한 번 더 누르면 보관한 설명 {0}개를 모두 지웁니다.',explanations(session).length));return;}
   cancel(session,ui.armed===true?null:ui.armed);ui.armed=null;
   session.data.ex=[];saveSoon(session,{drawn:'ex'});renderExplain(session);say(session,t('설명을 모두 지웠습니다.'));
  }
  /* Called by the answer card when an answer has landed: the card's thread as one record, the newest first. */
  function keepExplanation(session,card){
   if(!card||card.kind==='comment')return null;
   // Gone on with in another reader of the paper since this card took it up (`recordAt`): that one stays, and this thread is a record beside it.
   const kept=card.recordId&&explanations(session).find(r=>r.id===card.recordId);
   // On another computer, this thread has its record beside that one already (record-merge.js, choose).
   if(kept&&card.recordAt&&kept.at!==card.recordAt)card.recordId=(explanations(session).find(r=>r.at===card.recordAt&&String(r.id).startsWith(card.recordId+'-'))||{}).id||null;
   const id=card.recordId||(card.recordId=newId());
   const record=PS.explanationOf({id,kind:card.kind,passage:card.passage,image:card.image,figure:card.figure,thread:card.thread,at:Date.now()});
   if(!record)return null;
   // A record opened again keeps where it came from: the card holds only what it needs to go on.
   const before=explanations(session).find(r=>r.id===id);
   // A card whose place a reload took (placeGone) does not get the old place back from the record.
   if(before){if(!record.text&&before.text)record.text=before.text;if(!record.page)record.page=before.page;if(!record.position&&!card.placeGone)record.position=before.position;
    if(!record.label&&before.label)record.label=before.label;if(!record.figureKind&&before.figureKind)record.figureKind=before.figureKind;}
   session.data.ex=PS.keepExplanation(explanations(session),record);card.recordAt=record.at;saveSoon(session,{drawn:'ex'});
   if(state(session).explain)renderExplain(session);
   return record;
  }

  /* ---- 인용 카드: the papers this one cites ---------------------------------------- */
  const pinsOf=session=>Array.isArray(session.data.pins)?session.data.pins:(session.data.pins=[]);
  const citeData=session=>session.data.cite&&typeof session.data.cite==='object'?session.data.cite:(session.data.cite={});
  /* The Crossref lookup and the reason are cite-card.js's, shared with the card that opens under a citation in the
     paper: one store (session.data.cite) and one request per reference, so what either fetched or asked shows in
     both. reader-assist.js lends its instance (ctx.citeCard, the instance or a function that returns it, read at each
     use because it is made after this module); without it this tab makes its own. */
  let ownCite=null;
  const citeCard=()=>{
   let lent=null;try{lent=typeof ctx.citeCard==='function'?ctx.citeCard():ctx.citeCard;}catch(error){log(error);}
   if(lent&&typeof lent.fetchWork==='function')return lent;
   if(!ownCite){try{const SC=need('CustomStyleCiteCard','./cite-card.js');ownCite=SC&&typeof SC.create==='function'?SC.create(ctx):null;}catch(error){log(error);}}
   return ownCite;
  };
  function buildCites(session,pane){
   const doc=session.doc,ui=state(session).cites={query:'',only:'all',limit:30,open:new Set(),busy:new Map(),lines:new Map(),tokens:new Set(),loading:false};
   const c=card(session,pane,{title:'인용 카드',cls:'sc-st-listcard',main:true});ui.title=c.title;c.head.hidden=true;
   ui.intro=el(doc,'p',{'class':'sc-ra-note',text:t('이 논문이 인용한 문헌입니다. 본문에서 인용한 쪽으로 가고, 문헌 정보를 가져오고, 왜 인용했는지 AI에게 물을 수 있습니다. 다시 볼 문헌은 고정해 두세요.')},c.root);
   ui.search=searchBox(session,c.root,{label:'참고문헌 검색',onInput:value=>{ui.query=value;ui.limit=30;renderCites(session);}});
   ui.onlySeg=seg(session,c.root,{label:'보기',items:[['all','전체'],['pinned','고정됨']],current:'all',onPick:id=>{ui.only=id;ui.limit=30;renderCites(session);}});
   ui.list=group(el(doc,'div',{'class':'sc-st-list'},pane));
   // What the card over the paper fetched, asked or pinned is drawn here as it lands.
   const sc=citeCard();
   if(sc&&typeof sc.watch==='function')ui.unwatch=sc.watch(session,()=>{if(!session.destroyed&&state(session).cites===ui)renderCites(session);});
   renderCites(session);
  }
  function showCites(session){
   const ui=state(session).cites;if(!ui||ui.loading)return;
   // The list is drawn again each time the tab comes up: the card over the paper may have changed what it holds.
   if(session.refs){renderCites(session);return;}
   ui.loading=true;renderCites(session);
   Promise.resolve(loadFigures(session)).catch(log).then(()=>{ui.loading=false;if(!session.destroyed)renderCites(session);});
  }
  function destroyCites(session){
   const ui=session.study&&session.study.cites;if(!ui)return;
   try{ui.unwatch&&ui.unwatch();}catch(_){}
   for(const token of ui.tokens||[])try{token.cancel();}catch(_){}
  }
  function shownCites(session){
   const ui=state(session).cites,pins=new Set(pinsOf(session)),words=clean(ui.query).toLowerCase().split(' ').filter(Boolean),data=citeData(session);
   const rows=(session.refs||[]).filter(r=>{
    if(ui.only==='pinned'&&!pins.has(r.id))return false;
    if(!words.length)return true;
    const info=data[r.id]&&data[r.id].work,hay=(r.text+' '+(info?info.title+' '+(info.authors||[]).join(' ')+' '+info.venue:'')+' '+(r.num||'')).toLowerCase();
    return words.every(w=>hay.includes(w));
   });
   /* The pinned first; in each group the numbered by their number (a list read out of order, two columns
      or a page turned, kept that order), then the unnumbered in the order of the list. */
   const numOf=r=>Number(r.num)>0?Number(r.num):Infinity;
   return rows.map((r,i)=>({r,i})).sort((a,b)=>(pins.has(b.r.id)?1:0)-(pins.has(a.r.id)?1:0)||(numOf(a.r)-numOf(b.r)||0)||a.i-b.i).map(x=>x.r);
  }
  function renderCites(session){
   const ui=state(session).cites;if(!ui)return;
   const doc=session.doc,refs=session.refs||[],pins=new Set(pinsOf(session)),data=citeData(session),rows=shownCites(session);
   ui.title.textContent=refs.length?T('인용 카드 · {0}',rows.length===refs.length?refs.length:rows.length+'/'+refs.length):t('인용 카드');headTitle(session,'cites',ui.title.textContent);if(ui.intro)ui.intro.hidden=refs.length>0;
   ui.list.replaceChildren();
   // The numbers stand in a column as wide as the list's longest, so every card's text starts at one x.
   {const most=refs.reduce((m,r)=>Math.max(m,Number(r.num)||0),0);try{ui.list.style.setProperty('--sc-ref-digits',String(Math.max(1,String(most).length)));}catch(_){}}
   if(ui.loading)emptyLine(session,ui.list,t('참고문헌을 읽는 중…'));
   else if(!refs.length)emptyLine(session,ui.list,session.refs?t('이 논문에서는 참고문헌을 찾지 못했습니다'):t('참고문헌을 아직 읽지 않았습니다.'));
   else if(!rows.length)emptyLine(session,ui.list,nothingFor(ui.query)||t('고정한 문헌이 없습니다. 카드의 핀을 누르면 여기에 모입니다.'));
   const sc=citeCard(),elsewhere=id=>{try{const b=sc&&typeof sc.busy==='function'?sc.busy(session,id):'';return b==='work'||b==='why'?b:'';}catch(_){return '';}};
   for(const ref of rows.slice(0,ui.limit)){
    // Busy too while the card over the paper is fetching or asking for the same reference.
    const saved=data[ref.id]||{},work=saved.work||null,pinned=pins.has(ref.id),busy=ui.busy.get(ref.id)||elsewhere(ref.id);
    const item=el(doc,'article',{'class':'sc-ref-card sc-st-cite','data-ref':ref.id,'data-pinned':String(pinned)},ui.list);
    const head=el(doc,'div',{'class':'sc-ref-head'},item);
    if(ref.num>0)el(doc,'span',{'class':'sc-ref-num',text:String(ref.num)},head);
    const main=el(doc,'div',{'class':'sc-st-cite-main'},head);
    if(work){
     el(doc,'strong',{'class':'sc-st-cite-title',text:work.title},main);
     el(doc,'p',{'class':'sc-st-cite-meta',text:[PS.authorLine(work.authors,{more:n=>T('외 {0}명',n)}),work.year,work.venue,work.cited!==null&&work.cited!==undefined?T('피인용 {0}',work.cited):''].filter(Boolean).join(' · ')},main);
    }else el(doc,'p',{'class':'sc-st-cite-raw',text:ref.text},main);
    const pin=button(session,head,{title:pinned?'고정 해제':'고정하기',iconName:'pin',cls:'sc-ra-icon sc-st-pin',mark:'cache',onClick:()=>{const list=pinsOf(session);session.data.pins=pinned?list.filter(id=>id!==ref.id):[...list,ref.id].slice(-200);saveSoon(session,{drawn:'cites'});renderCites(session);try{sc&&sc.refresh&&sc.refresh(session);}catch(error){log(error);}}});
    pin.setAttribute('aria-pressed',String(pinned));
    if(work&&work.abstract)foldable(session,item,box=>{el(doc,'p',{'class':'sc-st-abstract',text:work.abstract},box);},work.abstract.length+400,ui.open,ref.id);
    const foot=el(doc,'div',{'class':'sc-ref-foot'},item);
    const pages=Array.isArray(ref.citedPages)?ref.citedPages:[];
    if(pages.length){
     const b=button(session,foot,{label:T('본문 p. {0}',pages.slice(0,4).join(', ')+(pages.length>4?'…':'')),title:'본문에서 이 문헌을 인용한 쪽으로 이동 (누를 때마다 다음 쪽)',cls:'sc-st-chip',mark:'view',onClick:()=>cyclePages(session,'cite:'+ref.id,pages)});
     b.setAttribute('data-tone','accent');
    }
    const doi=(work&&work.doi)||ref.doi;
    if(doi)button(session,foot,{label:'DOI',title:'브라우저에서 DOI 열기',cls:'sc-st-chip',mark:'network',onClick:()=>openExternalURL('https://doi.org/'+encodeURI(doi))});
    if(!work)button(session,foot,{label:busy==='work'?'가져오는 중…':'정보 가져오기',title:'Crossref에서 제목·저자·초록을 가져옵니다 (이 참고문헌의 서지 정보를 보냅니다)',cls:'sc-st-chip',mark:'network',disabled:!!busy,onClick:()=>fetchWork(session,ref)});
    button(session,foot,{label:busy==='why'?'묻는 중…':saved.why?'인용 이유 다시 묻기':'인용 이유',title:'본문에서 이 문헌을 인용한 문장을 AI에 보내 왜 인용했는지 묻습니다',cls:'sc-st-chip',mark:'ai',disabled:!!busy,onClick:()=>askWhy(session,ref)});
    button(session,foot,{label:'복사',title:'이 참고문헌 복사',cls:'sc-st-chip',mark:'view',onClick:()=>copyText(session,work?[PS.authorLine(work.authors,{max:6,more:n=>'et al.'}),work.year?'('+work.year+')':'',work.title+'.',work.venue,work.doi?'https://doi.org/'+work.doi:''].filter(Boolean).join(' '):ref.text)});
    if(saved.why){
     const why=el(doc,'div',{'class':'sc-st-why'},item);el(doc,'strong',{'class':'sc-st-kind',text:t('인용 이유')},why);
     renderMarkdown(doc,el(doc,'div',{'class':'sc-ra-md'},why),saved.why.text,{pages:pageCount(session.reader),onPage:page=>goToPage(session,page)});
     el(doc,'p',{'class':'sc-ra-note',text:[whoOf(saved.why),dayOf(saved.why.at)].filter(Boolean).join(' · ')},why);
    }
    const line=ui.lines.get(ref.id);if(line)el(doc,'p',{'class':line.error?'sc-ra-error':'sc-ra-note',text:line.text},item);
   }
   if(rows.length>ui.limit)button(session,ui.list,{label:T('더 보기 ({0}개 남음)',rows.length-ui.limit),cls:'sc-ra-secondary',mark:'view',onClick:()=>{ui.limit+=30;renderCites(session);}});
   if(ctx.setBadge)ctx.setBadge(session,'cites',pins.size);
   tabstops(session);
  }
  const citeLine=(session,ref,text,error=false)=>{const ui=state(session).cites;if(!ui)return;if(text)ui.lines.set(ref.id,{text,error});else ui.lines.delete(ref.id);};
  /* The work a reference names, from Crossref (cite-card.js fetchWork: by its DOI, else by its text and then only
     when the title and year agree). A press asks again even for a reference Crossref did not know before. */
  async function fetchWork(session,ref){
   const ui=state(session).cites;if(!ui||ui.busy.get(ref.id))return;
   ui.busy.set(ref.id,'work');citeLine(session,ref,'');renderCites(session);
   try{
    const sc=citeCard();if(!sc)throw own('이 기능의 파일이 빠졌습니다. 플러그인을 다시 설치하세요.');
    const work=await sc.fetchWork(session,ref,{force:true});
    if(session.destroyed)return;
    if(!work)citeLine(session,ref,t('Crossref에서 이 문헌을 찾지 못했습니다.'));
   }catch(error){log(error);citeLine(session,ref,describe(error),true);}
   ui.busy.delete(ref.id);if(!session.destroyed)renderCites(session);
  }
  /* The sentences of the body that cite this reference, with their pages. A sentence also cites by the
     raised numbers the extraction took out of its text (reader-figures.js sentenceRefIds); by its text alone, a
     paper that cites with raised numbers had no sentence citing anything. */
  function citingSentences(session,ref,structured){
   return FIG&&typeof FIG.citingSentences==='function'?FIG.citingSentences(structured,session.refs||[],ref.id,{partsOf:PC.partsOf,pageBase:PAGE_BASE}):[];
  }
  /* The same sentences for the card over the paper, which has no extraction at hand (ctx.citingSentences there). */
  async function citedIn(session,ref){
   try{const {structured}=await structure(session);return structured&&ref?citingSentences(session,ref,structured):[];}catch(error){log(error);return [];}
  }
  /* Why the paper cites it: the body's sentences that cite it go to cite-card.js askWhy, which keeps the answer
     (data.cite[id].why) where the card over the paper finds it too. */
  async function askWhy(session,ref){
   const ui=state(session).cites;if(!ui||ui.busy.get(ref.id))return;
   const token=newToken();ui.busy.set(ref.id,'why');ui.tokens.add(token);citeLine(session,ref,'');renderCites(session);
   try{
    if(!aiReady())throw own(noAI());
    const sc=citeCard();if(!sc)throw own('이 기능의 파일이 빠졌습니다. 플러그인을 다시 설치하세요.');
    const {structured}=await untilCancelled(structure(session),token);
    const sentences=citingSentences(session,ref,structured);
    if(!sentences.length)throw own('본문에서 이 문헌을 인용한 문장을 찾지 못했습니다.');
    await sc.askWhy(session,ref,{sentences,token});
   }catch(error){if(!isCancel(error,token)){log(error);citeLine(session,ref,describe(error),true);}}
   ui.tokens.delete(token);ui.busy.delete(ref.id);if(!session.destroyed)renderCites(session);
  }

  /* ---- 노트: a page of the reader's own, kept with the paper ------------------------- */
  const noteData=session=>session.data.note&&typeof session.data.note==='object'?session.data.note:(session.data.note={text:''});
  function buildNote(session,pane){
   const doc=session.doc,ui=state(session).note={timer:null};
   const c=card(session,pane,{title:'노트',cls:'sc-st-notecard',main:true});
   button(session,c.actions,{title:'적은 내용 복사',iconName:'copy',cls:'sc-ra-icon',mark:'view',onClick:()=>{const text=noteText(session);return clean(text)?copyText(session,text):say(session,t('노트가 비어 있습니다.'));}});
   ui.intro=el(doc,'p',{'class':'sc-ra-note',text:t('읽으면서 떠오른 것을 적어 두세요. 적는 대로 이 논문과 함께 저장되고, Zotero 노트로 내보낼 수 있습니다.')},c.root);
   // An editable <div>, for the reason the question box is one: Zotero reads keys typed in a <textarea> as shortcuts.
   // It takes no words until the saved note is in it (loaded).
   ui.input=el(doc,'div',{'class':'sc-st-note',contenteditable:String(!!session.loaded),role:'textbox','aria-multiline':'true',spellcheck:'false','data-placeholder':t('여기에 적으세요'),'aria-label':t('읽기 노트')},group(el(doc,'div',{'class':'sc-st-note-wrap'},c.root)));
   const plain=(event,data)=>{
    const text=data&&typeof data.getData==='function'?String(data.getData('text/plain')||''):'';
    event.preventDefault();if(!text)return;
    followNote(session);
    let done=false;try{done=!!doc.execCommand('insertText',false,text);}catch(_){}
    if(!done)ui.input.appendChild(doc.createTextNode(text));
    noteChanged(session);
   };
   ui.input.addEventListener('paste',event=>plain(event,event.clipboardData));
   ui.input.addEventListener('drop',event=>plain(event,event.dataTransfer));
   ui.input.addEventListener('input',()=>noteChanged(session));
   ui.input.addEventListener('blur',()=>noteChanged(session,{now:true}));
   ui.input.addEventListener('focus',()=>followNote(session));
   const row=group(el(doc,'div',{'class':'sc-ra-row sc-ra-wrap'},c.root));
   ui.save=button(session,row,{label:'Zotero 노트로 저장',iconName:'noteAdd',cls:'sc-ra-primary',mark:'note',onClick:()=>saveNote(session)});
   button(session,row,{label:'하이라이트 붙이기',title:'이 PDF의 하이라이트를 노트 끝에 붙입니다',iconName:'highlight',cls:'sc-ra-secondary',mark:'cache',onClick:async()=>{
    await whenLoaded(session);if(session.destroyed||!session.loaded)return;
    const rows=PS.sortMarks(marksOf(session).filter(r=>TEXT_MARKS.includes(r.type)),'doc');if(!rows.length){say(session,t('붙일 하이라이트가 없습니다.'));return;}
    followNote(session);
    const now=noteText(session).replace(/\s+$/,'');setNoteText(session,(now?now+'\n\n':'')+PS.marksList(rows,{label:labelOfMark}));noteChanged(session,{now:true});
   }});
   ui.line=el(doc,'p',{'class':'sc-ra-note',role:'status','aria-live':'polite'},c.root);
   renderNote(session);
  }
  // Joined out of two computers' (record-merge.js), a note can be longer than one that is typed: it stays as long as it is.
  const noteMost=text=>Math.max(NOTE_LIMIT,String(text||'').length);
  const noteText=session=>{const n=state(session).note.input;const v=typeof n.innerText==='string'?n.innerText:n.textContent;return String(v||'').replace(/\u00a0/g,' ');};
  const setNoteText=(session,text)=>{state(session).note.input.textContent=text||'';};
  function noteChanged(session,{now=false}={}){
   const ui=state(session).note;if(!ui||!session.loaded)return;
   const commit=()=>{
    ui.timer=null;if(session.destroyed)return;
    const data=noteData(session),text=noteText(session).slice(0,noteMost(data.text));
    if(text===String(data.text||''))return;
    data.text=text;data.at=Date.now();saveSoon(session,{drawn:'note'});paintNote(session);
   };
   cancel(session,ui.timer);ui.timer=null;
   if(now)commit();else ui.timer=later(session,commit,500);
  }
  function paintNote(session){
   const ui=state(session).note;if(!ui)return;
   const data=noteData(session),length=String(data.text||'').length;
   if(ui.intro)ui.intro.hidden=length>0;
   const label=data.noteID||data.noteKey?'Zotero 노트 갱신':'Zotero 노트로 저장',text=ui.save.querySelector('.sc-ra-btn-text');
   if(text)text.textContent=t(label);ui.save.setAttribute('aria-label',t(label));
   ui.line.textContent=[length?T('{0}자',length):'',length&&data.at?t('자동 저장됨'):'',data.savedAt?T('Zotero 노트로 저장: {0}',dayOf(data.savedAt)):''].filter(Boolean).join(' · ');
  }
  function renderNote(session){
   const ui=state(session).note;if(!ui)return;
   setNoteText(session,String(noteData(session).text||''));paintNote(session);
  }
  /* A saved note that could be read only later (takeBack) goes in front of what stands in the box, so that the caret, and a word
     an input method still has open, are never touched. A box with nothing in it, or without what was typed since in another
     reader of the paper (`typed`: the note as it was kept), is drawn at once: what stands in it is taken for the note at the
     next key, and as the reader leaves it. */
  function noteOver(session,text,typed){
   const ui=session.study&&session.study.note,over=String(text||'').trimEnd();if(!ui)return;
   const box=noteText(session),none=!clean(box);
   if(ui.timer===null&&(none||box.slice(0,noteMost(typed))!==typed)){followNote(session);return;}
   // All of it was rubbed out a moment ago, and that is not kept yet: the saved note alone.
   if(none){setNoteText(session,String(text||''));if(session.doc.activeElement===ui.input)caretAtEnd(ui.input);}
   else if(over)ui.input.insertBefore(session.doc.createTextNode(over+'\n\n'),ui.input.firstChild);
   paintNote(session);
  }
  /* What was written in another reader of the paper, unless something is being typed here. The box is touched only when it
     holds other words, and one that is typed in next goes on after them. */
  function followNote(session){
   const ui=state(session).note;if(!ui||!session.loaded||ui.timer!==null)return;
   if(noteText(session).slice(0,noteMost(noteData(session).text))===String(noteData(session).text||'')){paintNote(session);return;}
   renderNote(session);if(session.doc.activeElement===ui.input)caretAtEnd(ui.input);
  }
  // Something is being written in the note, or the caret stands in it.
  const writing=session=>{const ui=session.study&&session.study.note;return !!ui&&(ui.timer!==null||session.doc.activeElement===ui.input);};
  // The saved note is in the box, which takes words from then on. Called again (pages were taken out), it leaves what is being typed.
  function loadedNote(session){
   const ui=session.study.note;if(!ui||!session.loaded)return;
   if(ui.input.getAttribute('contenteditable')==='true'){followNote(session);return;}
   renderNote(session);ui.input.setAttribute('contenteditable','true');
  }
  /* The draft as a child note of the paper. The same note is written again only while it still holds exactly
     what was written last time: a note the reader has since edited in Zotero is theirs, and a new one is made. */
  async function saveNote(session){
   followNote(session);noteChanged(session,{now:true});
   const data=noteData(session),text=String(data.text||'');
   if(!clean(text)){say(session,t('노트가 비어 있습니다.'));return;}
   const item=itemOf(session.reader),library=runtime.libraryService;
   if(!item||!library||typeof library.createNoteHTML!=='function')throw own('이 Zotero에서는 노트를 만들 수 없습니다.');
   const html=PC.noteHTML({heading:t('읽기 노트'),title:fieldOf(item,'title'),text,date:new Date().toISOString().slice(0,10)});
   let updated=false;
   if((data.noteID||data.noteKey)&&data.noteHTML){
    try{
     // Saved on another computer (record-sync.js), it is known by its key: the number is this library's own.
     const note=Z.Items.get(Number(data.noteID||Z.Items.getIDFromLibraryAndKey(item.libraryID,data.noteKey)));
     if(note&&!note.deleted&&typeof note.isNote==='function'&&note.isNote()&&typeof note.getNote==='function'&&note.getNote()===data.noteHTML&&(typeof note.isEditable!=='function'||note.isEditable())){
      note.setNote(html);await note.saveTx();updated=true;
     }
    }catch(error){log(error);}
   }
   if(!updated){data.noteID=String(await library.createNoteHTML(item.id,html)||'');delete data.noteKey;}
   data.noteHTML=html;data.savedAt=Date.now();saveSoon(session,{drawn:'note'});paintNote(session);
   say(session,updated?t('Zotero 노트를 갱신했습니다.'):t('하위 노트로 저장했습니다.'));
  }

  /* ---- 퀴즈 ------------------------------------------------------------------------ */
  const quizData=session=>session.data.quiz&&typeof session.data.quiz==='object'?session.data.quiz:null;
  const shuffled=order=>{const a=order.slice();for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;};
  function buildQuiz(session,pane){
   const doc=session.doc,ui=state(session).quiz={busy:false,token:null,line:'',error:false,hint:false,at:null};
   const c=card(session,pane,{title:'퀴즈',cls:'sc-st-quizcard',main:true});
   ui.stop=button(session,c.actions,{label:'중지',title:'중지',cls:'sc-ra-link',mark:'view',onClick:()=>{try{ui.token&&ui.token.cancel();}catch(_){}}});ui.stop.hidden=true;
   ui.intro=el(doc,'p',{'class':'sc-ra-note',text:t('이 논문을 제대로 읽었는지 AI가 낸 객관식 문제로 확인합니다.')},c.root);
   const opts=el(doc,'div',{'class':'sc-st-opts'},c.root);
   el(doc,'span',{'class':'sc-st-opt-label',text:t('문제 수')},opts);
   ui.countSeg=seg(session,opts,{label:'문제 수',items:PS.QUIZ_COUNTS.map(n=>[String(n),String(n)]),current:String(PS.QUIZ_COUNTS.includes(Number(prefs().quizCount))?prefs().quizCount:5),onPick:id=>setPref('quizCount',Number(id))});
   el(doc,'span',{'class':'sc-st-opt-label',text:t('난이도')},opts);
   ui.levelSeg=seg(session,opts,{label:'난이도',items:Object.entries(PS.QUIZ_LEVELS).map(([id,l])=>[id,l.label]),current:PS.QUIZ_LEVELS[prefs().quizLevel]?prefs().quizLevel:'mid',onPick:id=>setPref('quizLevel',id)});
   const row=group(el(doc,'div',{'class':'sc-ra-row sc-ra-wrap'},c.root));
   ui.make=button(session,row,{label:'퀴즈 만들기',cls:'sc-ra-primary',mark:'ai',onClick:()=>makeQuiz(session)});
   ui.note=el(doc,'p',{'class':'sc-ra-note',role:'status','aria-live':'polite'},c.root);
   ui.body=el(doc,'div',{'class':'sc-st-quiz'},pane);
   renderQuiz(session);
  }
  async function makeQuiz(session){
   const ui=state(session).quiz;if(!ui||ui.busy)return;
   const token=ui.token=newToken();ui.busy=true;ui.line=t('논문을 읽고 문제를 만드는 중…');ui.error=false;renderQuiz(session);
   try{
    if(!aiReady())throw own(noAI());
    await untilCancelled(whenLoaded(session),token);
    const input=await paperInput(session,token),frozen=aiSettings(),old=pagesWatch(session);
    const count=PS.QUIZ_COUNTS.includes(Number(prefs().quizCount))?Number(prefs().quizCount):5,level=PS.QUIZ_LEVELS[prefs().quizLevel]?prefs().quizLevel:'mid';
    const reply=await askOnce(session,{system:PS.quizPrompt({count,level,language:frozen.language}),user:input.text,token,onDelta:all=>{const n=(all.match(/"q"\s*:/g)||[]).length;if(n&&!session.destroyed){ui.line=T('논문을 읽고 문제를 만드는 중… {0}/{1}',Math.min(n,count),count);paintQuizHead(session);}}});
    if(session.destroyed||token.cancelled)throw Object.assign(own('중지했습니다.'),{code:'cancelled'});
    const questions=PS.parseQuiz(reply,{count,shuffle:shuffled});
    if(!questions.length)throw own('AI의 답에서 문제를 읽지 못했습니다. 다시 만들어 보세요.');
    session.data.quiz={questions,picked:[],at:Date.now(),prior:old()||undefined,level,language:frozen.language,by:answeredBy()||undefined,model:frozen.model,truncated:input.truncated||undefined};
    ui.at=0;ui.hint=false;ui.line=questions.length<count?T('{0}문제만 만들어졌습니다.',questions.length):'';saveSoon(session,{drawn:'quiz'});
   }catch(error){
    if(isCancel(error,token))ui.line=t('중지했습니다.');else{log(error);ui.line=describe(error);ui.error=true;}
   }
   ui.busy=false;ui.token=null;if(!session.destroyed)renderQuiz(session);
  }
  function paintQuizHead(session){
   const ui=state(session).quiz;if(!ui)return;
   const quiz=quizData(session);
   ui.stop.hidden=!ui.busy;ui.make.disabled=ui.busy;
   if(ui.intro)ui.intro.hidden=!!(quiz&&Array.isArray(quiz.questions)&&quiz.questions.length);
   for(const s of [ui.countSeg,ui.levelSeg])for(const b of Object.values(s.buttons))b.disabled=ui.busy;
   const label=quiz?'새 퀴즈 만들기':'퀴즈 만들기',text=ui.make.querySelector('.sc-ra-btn-text');
   if(text)text.textContent=t(label);ui.make.setAttribute('aria-label',t(label));
   ui.note.textContent=ui.line||(quiz?[T('{0}문제 · {1}',quiz.questions.length,t((PS.QUIZ_LEVELS[quiz.level]||PS.QUIZ_LEVELS.mid).label)),whoOf(quiz),dayOf(quiz.at)].filter(Boolean).join(' · '):aiReady()?[t('눌러야 보냅니다. 제목·초록과 본문 일부를 AI에 보냅니다.'),sendNote()].filter(Boolean).join(' '):t(noAI()));
   ui.note.dataset.error=ui.error?'true':'false';
  }
  function renderQuiz(session){
   const ui=state(session).quiz;if(!ui)return;
   const doc=session.doc,quiz=quizData(session);
   paintQuizHead(session);ui.body.replaceChildren();ui.drawn=quiz;
   if(!quiz||!Array.isArray(quiz.questions)||!quiz.questions.length){tabstops(session);return;}
   const picked=Array.isArray(quiz.picked)?quiz.picked:(quiz.picked=[]),total=quiz.questions.length;
   const done=quiz.questions.every((q,i)=>Number.isInteger(picked[i]));
   if(ui.at===null){const next=quiz.questions.findIndex((x,i)=>!Number.isInteger(picked[i]));ui.at=next<0?0:next;}
   const at=Math.max(0,Math.min(total-1,Number(ui.at)||0));ui.at=at;
   if(done&&ui.review!==false){
    // The result, and every question with what was chosen and why the answer is the answer.
    const score=PS.quizScore(quiz.questions,picked);
    const c=group(el(doc,'section',{'class':'sc-ra-card sc-st-result','aria-label':t('퀴즈 결과')},ui.body));
    el(doc,'strong',{'class':'sc-st-score',text:T('{0}문제 중 {1}문제 정답 · {2}%',score.total,score.right,score.percent)},c);
    const row=el(doc,'div',{'class':'sc-ra-row sc-ra-wrap'},c);
    button(session,row,{label:'다시 풀기',iconName:'refresh',cls:'sc-ra-secondary',mark:'cache',onClick:()=>{quiz.picked=[];ui.at=0;ui.hint=false;saveSoon(session,{drawn:'quiz'});renderQuiz(session);}});
    button(session,row,{label:'결과 복사',iconName:'copy',cls:'sc-ra-secondary',mark:'view',onClick:()=>copyText(session,quiz.questions.map((q,i)=>(i+1)+'. '+q.q+'\n'+q.choices.map((ch,j)=>'   '+(j===q.answer?'✓':j===picked[i]?'✗':'·')+' '+ch).join('\n')+(q.why?'\n   '+q.why:'')).join('\n\n'))});
    quiz.questions.forEach((q,i)=>questionCard(session,ui.body,quiz,i,{review:true}));
   }else questionCard(session,ui.body,quiz,at,{review:false});
   tabstops(session);
  }
  function questionCard(session,parent,quiz,index,{review}){
   const ui=state(session).quiz,doc=session.doc,q=quiz.questions[index],picked=quiz.picked[index],answered=Number.isInteger(picked),total=quiz.questions.length;
   const c=el(doc,'section',{'class':'sc-ra-card sc-st-question','data-index':String(index),'aria-label':T('문제 {0}',index+1)},parent);
   // The stop is where a press can land: the choices while the question is open, the way on once it is answered.
   if(!answered)group(c);
   const head=el(doc,'div',{'class':'sc-st-row-head'},c);
   el(doc,'span',{'class':'sc-st-kind',text:T('문제 {0} / {1}',index+1,total)},head);
   if(answered)el(doc,'span',{'class':'sc-st-verdict','data-right':String(picked===q.answer),text:picked===q.answer?t('정답'):t('오답')},head);
   el(doc,'p',{'class':'sc-st-q',text:q.q},c);
   const list=el(doc,'div',{'class':'sc-st-choices',role:'group','aria-label':t('보기')},c);
   q.choices.forEach((choice,j)=>{
    const b=el(doc,'button',{type:'button','class':'sc-st-choice','data-writes':'cache','aria-pressed':String(picked===j)},list);
    el(doc,'span',{'class':'sc-st-choice-mark',text:answered?(j===q.answer?'✓':j===picked?'✗':String.fromCharCode(65+j)):String.fromCharCode(65+j)},b);
    el(doc,'span',{'class':'sc-st-choice-text',text:choice},b);
    if(answered){b.disabled=true;b.setAttribute('data-state',j===q.answer?'right':j===picked?'wrong':'rest');if(j===q.answer)b.setAttribute('aria-label',T('{0} (정답)',choice));else if(j===picked)b.setAttribute('aria-label',T('{0} (고른 답, 오답)',choice));}
    else b.addEventListener('click',event=>{event.stopPropagation();quiz.picked[index]=j;ui.hint=false;ui.review=false;saveSoon(session,{drawn:'quiz'});renderQuiz(session);});
   });
   if(!answered&&q.hint){
    if(ui.hint)el(doc,'p',{'class':'sc-st-hint',text:T('힌트: {0}',q.hint)},c);
    else button(session,c,{label:'힌트 보기',cls:'sc-ra-link',mark:'view',onClick:()=>{ui.hint=true;renderQuiz(session);}});
   }
   if(answered&&q.why){const why=el(doc,'div',{'class':'sc-st-why'},c);renderMarkdown(doc,el(doc,'div',{'class':'sc-ra-md'},why),q.why,{pages:pageCount(session.reader),onPage:page=>goToPage(session,page)});}
   if(!review&&answered){
    const row=group(el(doc,'div',{'class':'sc-ra-row sc-ra-wrap'},c)),last=quiz.questions.every((x,i)=>Number.isInteger(quiz.picked[i]));
    if(last)button(session,row,{label:'결과 보기',cls:'sc-ra-primary',mark:'view',onClick:()=>{ui.review=true;renderQuiz(session);}});
    else button(session,row,{label:'다음 문제',iconName:'next',cls:'sc-ra-primary',mark:'view',onClick:()=>{const next=quiz.questions.findIndex((x,i)=>!Number.isInteger(quiz.picked[i]));ui.at=next<0?index:next;ui.hint=false;renderQuiz(session);}});
   }
   return c;
  }

  /* ---- 키워드 사전 · 3줄 요약 (rows of the AI tab, above the summary) ------------------- */
  const briefData=session=>session.data.brief&&typeof session.data.brief==='object'?session.data.brief:(session.data.brief={});
  const briefEntry=(session,kind)=>{const all=briefData(session)[kind];return all&&all[aiSettings().language]||null;};
  function buildBrief(session,pane,before=null){
   const doc=session.doc,st=state(session),ui=st.brief={};
   for(const kind of ['tldr','keys']){
    const info=PS.BRIEF[kind],c=card(session,pane,{title:info.label,cls:'sc-st-brief'});
    if(before)pane.insertBefore(c.root,before);
    c.root.setAttribute('data-brief',kind);
    const u=ui[kind]={root:c.root,state:'idle',error:'',draft:'',token:null};
    u.stop=button(session,c.actions,{label:'만들기 중지',cls:'sc-ra-link',mark:'view',onClick:()=>{try{u.token&&u.token.cancel();}catch(_){}}});
    u.copy=button(session,c.actions,{title:kind==='tldr'?'3줄 요약 복사':'키워드 사전 복사',iconName:'copy',cls:'sc-ra-icon',mark:'view',onClick:()=>copyText(session,(briefEntry(session,kind)||{}).text||'')});
    u.save=button(session,c.actions,{title:kind==='tldr'?'3줄 요약을 하위 노트로 저장':'키워드 사전을 하위 노트로 저장',iconName:'noteAdd',cls:'sc-ra-icon',mark:'note',onClick:()=>{const e=briefEntry(session,kind);return e?toNote(session,{heading:t(info.label),text:e.text,by:e.by,model:e.model}):undefined;}});
    u.edit=button(session,c.actions,{title:kind==='tldr'?'3줄 요약 고치기':'키워드 사전 고치기',iconName:'pencil',cls:'sc-ra-icon',mark:'cache',onClick:()=>editBrief(session,kind)});
    u.again=button(session,c.actions,{title:kind==='tldr'?'3줄 요약 다시 만들기':'키워드 사전 다시 만들기',iconName:'refresh',cls:'sc-ra-icon',mark:'ai',onClick:()=>confirmRedo(session,kind,briefEntry(session,kind),()=>runBrief(session,kind,{force:true}))});
    u.body=el(doc,'div',{'class':'sc-st-brief-body'},c.root);
    u.startRow=group(el(doc,'div',{'class':'sc-ra-row'},c.root));
    u.start=button(session,u.startRow,{label:kind==='tldr'?'3줄 요약 만들기':'키워드 사전 만들기',cls:'sc-ra-secondary',mark:'ai',onClick:()=>runBrief(session,kind,{})});
    u.note=el(doc,'p',{'class':'sc-ra-note'},c.root);
   }
   renderBrief(session);
  }
  function renderBrief(session){
   const ui=state(session).brief;if(!ui)return;
   const doc=session.doc;
   for(const kind of ['tldr','keys']){
    const u=ui[kind],entry=briefEntry(session,kind),loading=u.state==='loading',has=!!entry&&!loading;
    // While the row is corrected by hand (editBrief), its words and icons give way to the box.
    const fixing=editing(session,kind);
    u.stop.hidden=!loading;for(const b of [u.copy,u.save,u.edit,u.again])b.hidden=!has||fixing;u.start.hidden=u.startRow.hidden=has||loading;
    u.body.replaceChildren();u.note.textContent='';u.note.removeAttribute('title');u.body.hidden=fixing;showEdited(u.body,has?entry:null);
    const draw=text=>{
     if(kind==='keys'){
      const terms=PS.parseKeywords(text);
      if(terms.length){const dl=el(doc,'dl',{'class':'sc-st-terms'},u.body);for(const term of terms){el(doc,'dt',{text:term.term},dl);el(doc,'dd',{text:term.text},dl);}return;}
     }else{
      const lines=PS.briefLines(text);
      if(lines.length){const ol=el(doc,'ol',{'class':'sc-st-lines'},u.body);for(const line of lines)renderMarkdown(doc,el(doc,'li',{'class':'sc-ra-md'},ol),line,{pages:pageCount(session.reader),onPage:page=>goToPage(session,page)});return;}
     }
     if(clean(text))renderMarkdown(doc,el(doc,'div',{'class':'sc-ra-md'},u.body),text,{});
    };
    if(loading){if(u.draft)draw(u.draft);el(doc,'p',{'class':'sc-ra-muted',text:t('만드는 중…')},u.body);}
    else if(entry){
     draw(entry.text);u.note.textContent=[whoOf(entry)||t('모델 미표기'),dayOf(entry.at)].filter(Boolean).join(' · ')+(entry.truncated?' · '+t('긴 논문이라 일부만 읽혔습니다'):'');
     if(entry.editedAt){u.note.textContent+=' · '+t('직접 고침');u.note.setAttribute('title',editedTip(entry.editedAt));}
    }
    else if(u.state==='error')el(doc,'p',{'class':'sc-ra-error',text:u.error},u.body);
    else u.note.textContent=t(PS.BRIEF[kind].empty);
   }
   tabstops(session);
  }
  /* A row corrected by hand. The words are edited as they are read: the glossary as "term — meaning" lines and
     the summary as its three numbered lines, which the row reads back the same way (PS.parseKeywords, PS.briefLines). */
  function editBrief(session,kind){
   const ui=state(session).brief,u=ui&&ui[kind],entry=briefEntry(session,kind);
   if(!u||!entry||u.state==='loading')return;
   let text=String(entry.text||'');
   if(kind==='keys'){const terms=PS.parseKeywords(text);if(terms.length)text=terms.map(x=>x.term+' — '+x.text).join('\n');}
   else{const lines=PS.briefLines(text);if(lines.length)text=lines.map((line,i)=>(i+1)+'. '+line).join('\n');}
   const language=aiSettings().language;
   openEditor(session,{kind,card:u.root,before:u.startRow,entry,text,label:kind==='tldr'?'3줄 요약 고치기':'키워드 사전 고치기',limit:6000,paint:renderBrief,put:()=>{const all=briefData(session);(all[kind]||(all[kind]={}))[language]=entry;},back:u.edit});
  }
  async function runBrief(session,kind,{force=false}={}){
   const ui=state(session).brief,u=ui&&ui[kind];if(!u||u.state==='loading')return;
   if(!force&&briefEntry(session,kind)){renderBrief(session);return;}
   const token=u.token=newToken(),began=Date.now(),had=briefEntry(session,kind);u.state='loading';u.error='';u.draft='';renderBrief(session);
   let timer=null;
   try{
    if(!aiReady())throw own(noAI());
    await untilCancelled(whenLoaded(session),token);
    if(!force&&briefEntry(session,kind)){u.state='idle';u.token=null;renderBrief(session);return;}
    const input=await paperInput(session,token),frozen=aiSettings(),old=pagesWatch(session);
    const text=await askOnce(session,{system:PS.briefPrompt(kind,frozen.language),user:input.text,token,onDelta:all=>{u.draft=all;if(timer===null)timer=later(session,()=>{timer=null;if(!session.destroyed&&u.state==='loading')renderBrief(session);},120);}});
    if(session.destroyed)return;
    if(token.cancelled)throw Object.assign(own('중지했습니다.'),{code:'cancelled'});
    if(!clean(text))throw own('AI의 답이 비어 있습니다. 다시 해 보세요.');
    // Words put right by hand stand when this was not asked to replace them, as with a summary (runSummary).
    const data=briefData(session),all=data[kind]||(data[kind]={}),there=all[frozen.language];
    if(!(there&&there.editedAt&&(there.editedAt>began||there!==had)))all[frozen.language]={text:String(text).trim().slice(0,6000),at:Date.now(),prior:old()||undefined,by:answeredBy()||undefined,model:frozen.model,truncated:input.truncated||undefined};
    u.state='done';saveSoon(session,{drawn:'brief'});
   }catch(error){
    if(isCancel(error,token))u.state='idle';else{log(error);u.state='error';u.error=describe(error);}
   }
   cancel(session,timer);u.draft='';u.token=null;
   if(!session.destroyed)renderBrief(session);
  }

  /* ---- what reader-assist.js calls ------------------------------------------------ */
  const BUILDERS={marks:buildMarks,explain:buildExplain,comments:buildComments,cites:buildCites,note:buildNote,quiz:buildQuiz};
  /* One tab failing to build must not take the panel with it: its pane says so instead. */
  function build(session,id,pane){
   const builder=BUILDERS[id];if(!builder)return;
   try{builder(session,pane);}
   catch(error){log(error);try{pane.replaceChildren();delete state(session)[id];el(session.doc,'p',{'class':'sc-ra-error',text:t('이 탭을 만들지 못했습니다.')+' '+describe(error)},pane);}catch(_){}}
  }
  /* The tab has come to the front. */
  function show(session,id){
   try{
    if(id==='marks'){paintAuto(session);renderMarks(session);}
    else if(id==='comments')renderComments(session);
    else if(id==='explain')renderExplain(session);
    else if(id==='cites')showCites(session);
    else if(id==='note')paintNote(session);
    else if(id==='quiz')renderQuiz(session);
   }catch(error){log(error);}
  }
  /* The paper's saved work has been read: every tab draws what it holds. */
  function loaded(session){
   const st=session.study;if(!st)return;
   for(const draw of [()=>st.brief&&renderBrief(session),()=>st.marks&&(paintAuto(session),renderMarks(session)),()=>st.comments&&renderComments(session),()=>st.explain&&renderExplain(session),()=>st.cites&&renderCites(session),()=>loadedNote(session),()=>{if(st.quiz){st.quiz.at=null;renderQuiz(session);}}]){
    try{draw();}catch(error){log(error);}
   }
  }
  /* Something was made or changed in another reader of the paper: the tabs that hold it (`parts`) are drawn again. The lists of
     highlights and comments follow the PDF's own annotations (tick). The quiz stays at its question, unless it is a new one. */
  function follow(session,parts){
   const st=session.study;if(!st)return;
   // Another computer's explanations can come in before one: whose words were selected is told by the card then.
   const answerOf=text=>{const card=text.closest('.sc-st-ex');return card?card.getAttribute('data-id')+' '+[...card.querySelectorAll('.sc-ra-md')].indexOf(text):null;};
   const draws={brief:()=>st.brief&&renderBrief(session),marks:()=>st.marks&&paintAuto(session),ex:()=>{if(st.explain)session.data.sync?keepSelected(session,st.explain.list,()=>renderExplain(session),answerOf):renderExplain(session);},cites:()=>st.cites&&renderCites(session),note:()=>followNote(session),
    quiz:()=>{const ui=st.quiz;if(!ui)return;if(ui.drawn!==quizData(session)){ui.at=null;ui.hint=false;}renderQuiz(session);}};
   for(const part of parts)try{if(draws[part])draws[part]();}catch(error){log(error);}
  }
  /* The AI tab's language was switched: the short cards show that language's text. */
  function languageChanged(session){try{if(session.study&&session.study.brief)renderBrief(session);}catch(error){log(error);}}
  function destroy(session){
   const st=session.study;if(!st)return;
   try{if(st.note&&st.note.timer!==null){cancel(session,st.note.timer);st.note.timer=null;const data=noteData(session),text=noteText(session).slice(0,noteMost(data.text));if(session.loaded&&text!==String(data.text||'')){data.text=text;data.at=Date.now();saveSoon(session,{drawn:'note'});}}}catch(_){}
   for(const part of [st.marks,st.quiz,st.brief&&st.brief.tldr,st.brief&&st.brief.keys])try{part&&part.token&&part.token.cancel();}catch(_){}
  }
  // A row of the AI tab opened with nothing in it (reader-assist.js pressRow): made now. True when it was started.
  function openBrief(session,kind){
   const ui=state(session).brief,u=ui&&ui[kind];
   if(!u||u.state!=='idle'||briefEntry(session,kind))return false;
   runBrief(session,kind,{}).catch(error=>log(error));return true;
  }
  // citingSentences: the body's sentences that cite a reference, pages from 1, for the card over the paper (ctx.citingSentences).
  return {build,buildBrief,show,loaded,follow,noteOver,writing,languageChanged,destroy:session=>{destroyCites(session);destroy(session);},tick,keepExplanation,saveComment,saveHighlight,openBrief,runAuto,marksOf,refreshLists,citingSentences:citedIn};
 }
 const api={create};
 if(typeof module==='object'&&module.exports)module.exports=api;
 root.CustomStyleReaderStudy=api;
})(typeof globalThis!=='undefined'?globalThis:this);

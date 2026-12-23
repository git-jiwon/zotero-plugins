/* 인용 카드: the card that opens under an in-text citation ("[12]", "(3–5)", a superscript) with the work it cites
   and why this paper cites it.

   reader-assist.js finds the citation (its own links over the page, or Zotero 10's citation overlays through
   hookZoteroCitations) and calls open(). That click is the reader's request for this card: it fetches the work from
   Crossref when none is saved and, unless the reader turned it off (ctx.autoReason), asks the AI why the paper cites
   it, the answer streaming in. Both are kept with the paper in session.data.cite, the store of the 인용 카드 tab, which
   calls fetchWork and askWhy here too, so what one fetched or asked shows in the other. Everything else is a press,
   and its button says what it does (data-safe / data-opens / data-writes). */
(function(root){
 'use strict';
 const need=(name,file)=>root[name]||(typeof require==='function'?require(file):null);
 // Looked up when used, so the order the plugin loads its files in does not matter.
 const ps=()=>need('CustomStylePaperStudy','./paper-study.js');
 const WIDTH=400,GAP=8,EDGE=12,MIN_BELOW=260,MIN_HEIGHT=140,STREAM_MS=90,WORK_WAIT=2500,ARM_MS=1500,MAX_SENTENCES=12,PINS_MAX=200,ANSWER_MAX=4000,ABSTRACT_FOLD=260;
 const CROSSREF='https://api.crossref.org/works';
 const ITEMS='button,input,summary,[contenteditable="true"]';
 const tidy=value=>String(value==null?'':value).replace(/\s+/g,' ').trim();
 const flat=value=>tidy(value).toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'');
 const doiURL=doi=>'https://doi.org/'+encodeURI(tidy(doi));
 const numberOf=text=>{const m=/^\s*[[(]?\s*(\d{1,4})\s*[\]).:]?\s/.exec(String(text||''));return m?Number(m[1]):0;};

 /* ---- pure helpers (tested on their own) ---------------------------------------- */
 /* How much of a cited work to read, four steps from the most. The answer's first line is one of the English words
    so it reads back whatever language the reason is in; the Korean ones are accepted too. */
 const WORTH=[
  {level:'full',step:4,label:'꼼꼼히 읽기',re:/^(?:full(?:\s+read(?:ing)?)?|read\s+in\s+full|정독|꼼꼼히\s*읽기)(?![a-z])/i},
  {level:'skim',step:3,label:'필요한 부분만 읽기',re:/^(?:skim(?:\s+(?:it|read))?|필요한\s*부분만(?:\s*읽기)?|훑어\s*읽기)(?![a-z])/i},
  {level:'abstract',step:2,label:'초록만 읽기',re:/^(?:abstract(?:\s+only)?|초록만(?:\s*읽기)?)(?![a-z])/i},
  {level:'pass',step:1,label:'건너뛰기',re:/^(?:pass|skip(?:\s+it)?|건너뛰기)(?![a-z])/i}];
 const WORTH_BY=Object.fromEntries(WORTH.map(w=>[w.level,w]));
 function worthPrompt(language='Korean'){
  return `You advise a reader of ONE paper how much of ONE of its references to read. You are given the reference as the paper lists it (and, when known, its title, year and abstract) and the sentences of the paper that cite it, each starting with its page.
Answer in exactly two lines. Line 1 is exactly one of: Full read, Skim, Abstract only, Pass (in English, nothing else on the line). Line 2 is one sentence in ${language} saying why, from what the citing sentences show the paper takes from the reference.
Full read: the paper builds on its method or results. Skim: it uses one part of it. Abstract only: it is background. Pass: it is mentioned only in passing.
Use ONLY what is supplied. No heading, no preamble.`;
 }
 // The verdict in an answer, or null: {level, step (4 = read in full … 1 = pass), reason}. Markdown and a "Verdict:" label are tolerated.
 function parseWorth(text){
  const lines=String(text||'').split(/\r?\n/).map(line=>tidy(line.replace(/[*_`#>]+/g,' ').replace(/^\s*(?:[-–•]|\d+[.)])\s*/,'')).replace(/^(?:verdict|answer|line\s*\d|판정|답)\s*[:：]\s*/i,'')).filter(Boolean);
  for(let i=0;i<lines.length;i++){
   const w=WORTH.find(x=>x.re.test(lines[i]));if(!w)continue;
   const rest=lines[i].replace(w.re,'').replace(/^[\s:：.,;—–\-|/]+/,'');
   return {level:w.level,step:w.step,reason:tidy([rest,...lines.slice(i+1)].join(' ')).slice(0,400)};
  }
  return null;
 }
 /* Where the card goes: under the citation with a small gap when there is room (or more room than above), else above
    it, growing upward from the line (CSS bottom) so its height need not be known; inside the free area between the
    reader's sidebar and the panel, and no wider than that area allows. */
 function placeCard({anchor=null,bounds={},viewport={},width=WIDTH,gap=GAP,minBelow=MIN_BELOW}={}){
  const vw=Number(viewport.width)>0?Number(viewport.width):1000,vh=Number(viewport.height)>0?Number(viewport.height):700;
  const num=(v,d)=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))?Number(v):d;
  const minLeft=num(bounds&&bounds.minLeft,EDGE),maxRight=num(bounds&&bounds.maxRight,vw-EDGE),top=num(bounds&&bounds.top,EDGE),bottom=num(bounds&&bounds.bottom,vh-EDGE);
  const room=Math.max(0,maxRight-minLeft),w=Math.round(Math.min(width,Math.max(room,Math.min(280,vw-2*EDGE))));
  const a=anchor&&[anchor.left,anchor.top,anchor.right,anchor.bottom].every(v=>Number.isFinite(Number(v)))?anchor:null;
  let left=a?Number(a.left):minLeft+(room-w)/2;
  left=maxRight-w>=minLeft?Math.min(Math.max(left,minLeft),maxRight-w):Math.max(EDGE,Math.min(minLeft,vw-EDGE-w));
  const cap=Math.round(vh*0.7);
  if(!a)return {left:Math.round(left),width:w,top:Math.round(top+24),maxHeight:Math.max(MIN_HEIGHT,Math.min(cap,bottom-top-24)),side:'below'};
  const below=bottom-(Number(a.bottom)+gap),above=Number(a.top)-gap-top;
  if(below>=Math.min(minBelow,cap)||below>=above)return {left:Math.round(left),width:w,top:Math.round(Number(a.bottom)+gap),maxHeight:Math.round(Math.max(MIN_HEIGHT,Math.min(cap,below))),side:'below'};
  return {left:Math.round(left),width:w,bottom:Math.round(vh-(Number(a.top)-gap)),maxHeight:Math.round(Math.max(MIN_HEIGHT,Math.min(cap,above))),side:'above'};
 }
 // A PDF position as plain numbers: {pageIndex, rects:[[x1,y1,x2,y2],…]}, or null.
 function plainPosition(position){
  try{
   if(!position)return null;
   const pageIndex=Number(position.pageIndex);
   const rects=Array.from(position.rects||[]).map(r=>Array.from(r||[]).map(Number)).filter(r=>r.length===4&&r.every(Number.isFinite));
   return Number.isInteger(pageIndex)&&rects.length?{pageIndex,rects}:null;
  }catch(_){return null;}
 }
 // The same place in the PDF: page and every rectangle, within a fraction of a point.
 function samePosition(a,b,tolerance=0.5){
  const x=plainPosition(a),y=plainPosition(b);
  if(!x||!y||x.pageIndex!==y.pageIndex||x.rects.length!==y.rects.length)return false;
  return x.rects.every((r,i)=>r.every((v,k)=>Math.abs(v-y.rects[i][k])<=tolerance));
 }
 // A work as one line to paste: "A. Author, B. Author (2022) Title. Venue https://doi.org/…", else the reference as listed.
 function workCitation(work,fallback=''){
  const P=ps();
  if(!work||!work.title||!P)return tidy(fallback);
  return [P.authorLine(work.authors,{max:6,more:()=>'et al.'}),work.year?'('+work.year+')':'',work.title+'.',work.venue,work.doi?'https://doi.org/'+work.doi:''].filter(Boolean).join(' ');
 }
 /* The panel's references (reader-figures.js, session.refs) that the entries of a citation name: by number in a
    numbered list, else by the start of the entry's text. `items` are the references of PSt.citationDetail ({number,
    text, key, rects}) or of a Zotero citation overlay ({text, position}). An entry the panel's list lacks still gets
    a card, under an id made from its text so that what is saved for it is found again. */
 function refsFor(list,items){
  const refs=(Array.isArray(list)?list:[]).filter(r=>r&&r.id),out=[];
  const strip=text=>flat(String(text||'').replace(/^\s*[[(]?\s*\d{1,4}\s*[\]).:]?\s+/,''));
  for(const it of Array.isArray(items)?items:[]){
   if(!it)continue;
   const text=tidy(it.text),n=Number(it.number)>0?Number(it.number):numberOf(text),k=strip(text).slice(0,48);
   let hit=n?refs.find(r=>Number(r.num)===n):null;
   if(!hit&&k.length>=12)hit=refs.find(r=>{const s=strip(r.raw||r.text).slice(0,48);return s.length>=12&&(s.startsWith(k.slice(0,Math.min(s.length,k.length)))||k.startsWith(s.slice(0,Math.min(s.length,k.length))));});
   if(!hit&&text){
    let h=5381;for(const ch of flat(text).slice(0,240))h=((h*33)^ch.charCodeAt(0))>>>0;
    const page=Array.isArray(it.rects)&&Array.isArray(it.rects[0])?Number(it.rects[0][0])+1:it.position&&Number.isInteger(Number(it.position.pageIndex))?Number(it.position.pageIndex)+1:0;
    const doi=(/\b(10\.\d{4,9}\/[^\s"<>]+)/.exec(text)||[])[1]||'';
    hit={id:'ref:t'+h.toString(36),num:n,label:text.slice(0,40),text:text.replace(/^\s*[[(]?\s*\d{1,4}\s*[\]).:]?\s+/,''),raw:text,doi:doi.replace(/[.,;)]+$/,''),page,citedPages:[],citeCount:0};
   }
   if(hit&&!out.some(r=>r.id===hit.id))out.push(hit);
  }
  return out;
 }
 function token(){
  const cancellers=new Set();
  const t={cancelled:false,
   onCancel(fn){if(t.cancelled){try{fn();}catch(_){}return ()=>{};}cancellers.add(fn);return ()=>cancellers.delete(fn);},
   cancel(){if(t.cancelled)return;t.cancelled=true;for(const fn of [...cancellers]){try{fn();}catch(_){}}cancellers.clear();}};
  return t;
 }

 function create(ctx){
  const {Z,runtime}=ctx;
  const t=typeof ctx.t==='function'?ctx.t:s=>s;
  const T=typeof ctx.T==='function'?ctx.T:(s,...v)=>String(s).replace(/\{(\d+)\}/g,(_,i)=>String(v[i]===undefined?'':v[i]));
  const log=error=>{try{if(typeof ctx.log==='function')ctx.log(error);}catch(_){}};
  const describe=error=>{try{if(typeof ctx.describe==='function')return ctx.describe(error);}catch(_){}return String(error&&error.message||error);};
  const clean=value=>{try{if(typeof ctx.clean==='function')return ctx.clean(value);}catch(_){}return tidy(value);};
  const own=text=>Object.assign(new Error(text),{own:true});
  const stopped=()=>Object.assign(new Error('중지했습니다.'),{code:'cancelled',own:true});
  const isCancel=error=>!!(error&&error.code==='cancelled');
  const aiReady=()=>{try{return typeof ctx.aiReady==='function'?!!ctx.aiReady():!!(runtime&&runtime.assist&&runtime.assist.available&&runtime.assist.available());}catch(_){return false;}};
  const noAI=()=>{try{return String(typeof ctx.noAI==='function'&&ctx.noAI()||'설정에서 AI를 먼저 연결하세요.');}catch(_){return '설정에서 AI를 먼저 연결하세요.';}};
  const settings=()=>{try{return typeof ctx.aiSettings==='function'&&ctx.aiSettings()||{};}catch(_){return {};}};
  const answeredBy=()=>{try{return typeof ctx.answeredBy==='function'&&ctx.answeredBy()||null;}catch(_){return null;}};
  const call=(name,...args)=>{try{return typeof ctx[name]==='function'?ctx[name](...args):undefined;}catch(error){log(error);return undefined;}};
  const newToken=()=>{try{const tok=typeof ctx.newToken==='function'&&ctx.newToken();if(tok&&typeof tok.cancel==='function'&&typeof tok.onCancel==='function')return tok;}catch(_){}return token();};
  const later=(session,fn,ms)=>{try{const w=session.doc.defaultView;if(w&&typeof w.setTimeout==='function')return w.setTimeout(fn,ms);}catch(_){}return null;};
  const unlater=(session,id)=>{if(id===null||id===undefined)return;try{session.doc.defaultView.clearTimeout(id);}catch(_){}};
  const wait=(session,ms)=>new Promise(resolve=>{if(later(session,resolve,ms)===null)resolve();});
  const loaded=async session=>{try{if(typeof ctx.whenLoaded==='function')await ctx.whenLoaded(session);}catch(error){log(error);}};
  const pageCount=session=>{try{return Number(typeof ctx.pageCount==='function'&&ctx.pageCount(session.reader))||0;}catch(_){return 0;}};
  const titleOf=session=>{
   try{if(typeof ctx.paperTitle==='function')return clean(ctx.paperTitle(session));}catch(_){}
   try{return clean(ctx.fieldOf(ctx.itemOf(session.reader),'title'));}catch(_){return '';}
  };

  /* ---- what is kept, and who is waiting on what ---------------------------------- */
  // Per reader session: the Crossref requests and AI runs in flight, what Crossref did not know (this session only), who listens, the card and the hooks.
  const states=new WeakMap();
  const stateOf=session=>{let s=states.get(session);if(!s){s={work:new Map(),runs:new Map(),missed:new Set(),watchers:new Set(),hooks:[],card:null};states.set(session,s);}return s;};
  const citeData=session=>{const d=session.data||(session.data={});return d.cite&&typeof d.cite==='object'&&!Array.isArray(d.cite)?d.cite:(d.cite={});};
  const entryOf=(session,ref)=>{const e=ref&&citeData(session)[ref.id];return e&&typeof e==='object'?e:{};};
  const pinsOf=session=>{const d=session.data||(session.data={});return Array.isArray(d.pins)?d.pins:(d.pins=[]);};
  const save=(session,id,patch)=>{const data=citeData(session);data[id]={...(data[id]||{}),...patch};call('saveSoon',session);};
  // The 인용 카드 tab listens (watch) and so does the card: what changed for which reference.
  function notify(session,id,what){
   const S=stateOf(session);
   for(const fn of [...S.watchers])try{fn(id,what);}catch(error){log(error);}
   const c=S.card,shown=c&&c.open?shownRef(c):null;
   if(shown&&shown.id===id)try{if(what==='busy')follow(session,c,shown);render(session);}catch(error){log(error);}
  }
  function watch(session,fn){if(!session||typeof fn!=='function')return ()=>{};const S=stateOf(session);S.watchers.add(fn);return ()=>S.watchers.delete(fn);}
  // 'work' | 'why' | 'worth' while a request for that reference runs, else ''.
  function busy(session,id){const S=states.get(session);return !S?'':S.work.has(id)?'work':S.runs.has('why|'+id)?'why':S.runs.has('worth|'+id)?'worth':'';}

  /* The work a reference names, from Crossref: by its DOI, else by its text, and then only when the work Crossref
     answers with has the reference's title and year (a wrong match is worse than none). A reference is public text:
     nothing of the reader's goes out. One request per reference at a time, a second caller shares the first; a
     reference Crossref does not know is not asked again in this session unless forced (a press). */
  function fetchWork(session,ref,{force=false}={}){
   if(!session||!ref||!ref.id)return Promise.resolve(null);
   const S=stateOf(session),saved=entryOf(session,ref).work;
   if(saved&&!force)return Promise.resolve(saved);
   if(S.work.has(ref.id))return S.work.get(ref.id);
   if(!force&&S.missed.has(ref.id))return Promise.resolve(null);
   const job=(async()=>{
    if(!Z||!Z.HTTP||typeof Z.HTTP.request!=='function')throw own('이 Zotero에서는 문헌 정보를 가져올 수 없습니다.');
    const P=ps();
    const get=async url=>{const response=await Z.HTTP.request('GET',url,{responseType:'json',timeout:15000,successCodes:[200,404]});let body=response&&response.response;if(typeof body==='string'){try{body=JSON.parse(body);}catch(_){body=null;}}return response&&response.status===404?null:body;};
    let work=null;
    if(ref.doi){const body=await get(CROSSREF+'/'+encodeURIComponent(ref.doi));work=P.crossrefWork(body&&body.message);}
    if(!work&&clean(ref.text)){
     const body=await get(CROSSREF+'?rows=3&query.bibliographic='+encodeURIComponent(clean(ref.text).slice(0,400)));
     for(const candidate of (body&&body.message&&body.message.items)||[]){const w=P.crossrefWork(candidate);if(w&&P.sameWork(ref.text,w)){work=w;break;}}
    }
    if(session.destroyed)return work;
    // Saved data read from disk replaces session.data.cite, so a write waits for it.
    await loaded(session);
    if(work){S.missed.delete(ref.id);save(session,ref.id,{work,at:Date.now()});}else S.missed.add(ref.id);
    return work;
   })();
   S.work.set(ref.id,job);
   const done=()=>{if(S.work.get(ref.id)===job)S.work.delete(ref.id);if(!session.destroyed)notify(session,ref.id,'work');};
   job.then(done,done);
   notify(session,ref.id,'busy');
   return job;
  }

  /* A request the card and the 인용 카드 tab can both be waiting on: one run per reference and kind. Each caller holds
     it with its own token and gets the text as it arrives; the run is cancelled when the last holder lets go, so
     closing the card does not stop a reason the tab asked for too. */
  function shared(session,id,kind,start,{token:held=null,onDelta=null}={}){
   const S=stateOf(session),key=kind+'|'+id;
   let run=S.runs.get(key);
   if(!run){
    const inner=newToken();
    run={inner,holders:0,listeners:new Set(),draft:''};
    const emit=all=>{run.draft=all;for(const fn of [...run.listeners])try{fn(all);}catch(error){log(error);}};
    run.promise=Promise.resolve().then(()=>start(inner,emit));
    S.runs.set(key,run);
    const done=()=>{if(S.runs.get(key)===run)S.runs.delete(key);if(!session.destroyed)notify(session,id,kind);};
    run.promise.then(done,done);
    notify(session,id,'busy');
   }
   const mine=run;mine.holders++;
   if(onDelta){mine.listeners.add(onDelta);if(mine.draft)try{onDelta(mine.draft);}catch(error){log(error);}}
   let released=false;
   const release=()=>{
    if(released)return;released=true;
    if(onDelta)mine.listeners.delete(onDelta);
    if(--mine.holders<=0){if(S.runs.get(key)===mine)S.runs.delete(key);mine.inner.cancel();}
   };
   return new Promise((resolve,reject)=>{
    let off=null;
    if(held&&typeof held.onCancel==='function'){
     if(held.cancelled){release();reject(stopped());return;}
     off=held.onCancel(()=>{release();reject(stopped());});
    }
    mine.promise.then(value=>{if(off)off();release();resolve(value);},error=>{if(off)off();release();reject(error);});
   });
  }
  // One request to the AI, streamed: `emit` gets the whole text so far.
  function ask(system,user,inner,emit){
   if(!aiReady())throw own(noAI());
   let text='';
   return runtime.assist.chat([{role:'system',content:system},{role:'user',content:user}],{signal:inner,stream:true,onDelta:(piece,all)=>{if(inner.cancelled)return;text=typeof all==='string'?all:text+String(piece||'');emit(text);}});
  }
  const inputOf=(session,ref,sentences)=>ps().citeInput({reference:ref.text,work:entryOf(session,ref).work||null,sentences,title:titleOf(session)});
  /* Sentences given by the caller are used as given (pages from 1); otherwise the card's own: the one clicked, then
     the others that cite the reference. */
  async function sentencesOf(session,ref,given){
   if(Array.isArray(given))return given.map(s=>({text:clean(s&&s.text),page:Number(s&&s.page)>0?Number(s.page):null,section:clean(s&&s.section)})).filter(s=>s.text);
   const c=stateOf(session).card,out=[],seen=new Set();
   const add=s=>{const k=flat(s.text);if(s.text.length<12||seen.has(k))return;seen.add(k);out.push(s);};
   const shown=c&&c.open&&c.refs.some(r=>r.id===ref.id)?c:null;
   const here=shown&&hereOf(shown);if(here)add(here);
   if(shown&&shown.context&&shown.refs.length===1)for(const o of contextOthers(shown))add(o);
   else for(const s of await bodyOf(session,ref))add(s);
   return out.slice(0,MAX_SENTENCES);
  }
  /* Why this paper cites the reference, from the sentences that cite it and the work when it is known. The answer is
     kept with the paper (data.cite[id].why) and returned. */
  function askWhy(session,ref,{sentences=null,token:held=null,onDelta=null}={}){
   if(!session||!ref||!ref.id)return Promise.resolve(null);
   if(!aiReady())return Promise.reject(own(noAI()));
   return shared(session,ref.id,'why',async(inner,emit)=>{
    const list=await sentencesOf(session,ref,sentences);
    if(!list.length)throw own('본문에서 이 문헌을 인용한 문장을 찾지 못했습니다.');
    if(inner.cancelled)throw stopped();
    // The settings are read in the tick the request starts, as the request itself reads them.
    const frozen=settings(),text=await ask(ps().citePrompt(frozen.language||'Korean'),inputOf(session,ref,list),inner,emit);
    if(inner.cancelled||session.destroyed)throw stopped();
    if(!clean(text))throw own('AI의 답이 비어 있습니다. 다시 해 보세요.');
    await loaded(session);
    const why={text:String(text).trim().slice(0,ANSWER_MAX),at:Date.now(),by:answeredBy()||undefined,model:frozen.model};
    save(session,ref.id,{why});
    return why;
   },{token:held,onDelta});
  }
  // 읽어야 할지: a four-step verdict and one sentence why, kept as data.cite[id].worth.
  function askWorth(session,ref,{sentences=null,token:held=null,onDelta=null}={}){
   if(!session||!ref||!ref.id)return Promise.resolve(null);
   if(!aiReady())return Promise.reject(own(noAI()));
   return shared(session,ref.id,'worth',async(inner,emit)=>{
    const list=await sentencesOf(session,ref,sentences);
    if(!list.length)throw own('본문에서 이 문헌을 인용한 문장을 찾지 못했습니다.');
    if(inner.cancelled)throw stopped();
    const frozen=settings(),text=await ask(worthPrompt(frozen.language||'Korean'),inputOf(session,ref,list),inner,emit);
    if(inner.cancelled||session.destroyed)throw stopped();
    const verdict=parseWorth(text);
    if(!verdict)throw own('AI의 답에서 판정을 읽지 못했습니다. 다시 해 보세요.');
    await loaded(session);
    const worth={level:verdict.level,text:verdict.reason,at:Date.now(),by:answeredBy()||undefined,model:frozen.model};
    save(session,ref.id,{worth});
    return worth;
   },{token:held,onDelta});
  }

  /* ---- the card ------------------------------------------------------------------- */
  const cardOf=session=>{const S=states.get(session);return S&&S.card||null;};
  const shownRef=c=>c&&c.refs[c.index]||null;
  const stale=(session,c,seq)=>session.destroyed||!c||!c.open||c.seq!==seq;
  const page1=p=>p!==null&&p!==undefined&&p!==''&&Number.isFinite(Number(p))?Number(p)+1:0;
  const focusable=c=>{try{for(const n of c.root.querySelectorAll(ITEMS))n.setAttribute('tabindex','-1');}catch(_){}};
  const relabel=(b,label)=>{try{const s=b.querySelector('.sc-ra-btn-text');if(s)s.textContent=t(label);b.setAttribute('title',t(label));b.setAttribute('aria-label',t(label));}catch(_){}};
  const jump=(session,page)=>{if(!(page>0))return;if(typeof ctx.jumpWithReturn==='function')call('jumpWithReturn',session,page);else call('goToPage',session,page);};
  const markerOf=refs=>{const nums=refs.map(r=>Number(r.num)).filter(n=>n>0);return nums.length===refs.length?'['+nums.join(', ')+']':refs.map(r=>clean(r.firstAuthor)||clean(r.label)).filter(Boolean).join('; ');};
  const chipLabel=(r,i)=>Number(r.num)>0?String(r.num):clean(r.firstAuthor).slice(0,16)||String(i+1);
  // The sentence the reader clicked (context.here), pages from 1.
  const hereOf=c=>{const h=c.context&&c.context.here,text=h&&clean(h.sentence);return text?{text,page:page1(h.page),section:clean(h.section)}:null;};
  const contextOthers=c=>(c.context&&Array.isArray(c.context.others)?c.context.others:[]).map(o=>({text:clean(o&&o.text),page:page1(o&&o.page),section:clean(o&&o.section)})).filter(o=>o.text);
  /* The other sentences that cite the shown reference. The extraction's own (context.others) when the citation names
     one work: for several it lists the sentences of any of them, so then the panel's search of the body is used. */
  function othersOf(c,ref){
   const here=hereOf(c),seen=new Set(here?[flat(here.text)]:[]),out=[];
   const list=c.context&&c.refs.length===1?contextOthers(c):(c.bodyList.get(ref.id)||[]);
   for(const s of list){const k=flat(s.text);if(s.text.length<12||seen.has(k))continue;seen.add(k);out.push(s);}
   return out.slice(0,MAX_SENTENCES);
  }
  // ctx.citingSentences, asked once per reference while the card is open.
  function bodyOf(session,ref){
   const c=cardOf(session),cache=c&&c.body;
   if(cache&&cache.has(ref.id))return cache.get(ref.id);
   const job=(async()=>{
    try{const list=typeof ctx.citingSentences==='function'?await ctx.citingSentences(session,ref):[];return (Array.isArray(list)?list:[]).map(s=>({text:clean(s&&s.text),page:Number(s&&s.page)>0?Number(s.page):0,section:clean(s&&s.section)})).filter(s=>s.text);}
    catch(error){log(error);return [];}
   })();
   if(cache){cache.set(ref.id,job);job.then(list=>{if(c.body!==cache)return;c.bodyList.set(ref.id,list);const r=shownRef(c);if(c.open&&r&&r.id===ref.id)renderCited(session);});}
   return job;
  }

  /* Built once per reader session (the caller removes it with destroy()): a .sc-cite-pop, so the panel's tokens, the
     white card and the hidden rule come from reader-assist.css; cite-card.css adds the rest under .sc-cite-card. */
  function build(session){
   try{
    const S=stateOf(session);if(S.card)return S.card.root;
    const doc=session&&session.doc,host=doc&&(doc.body||doc.documentElement);
    if(!host||typeof ctx.el!=='function'||typeof ctx.button!=='function')return null;
    const el=ctx.el;
    const rootEl=el(doc,'section',{'class':'sc-cite-pop sc-cite-card','data-sc-ra':'1',role:'dialog','aria-label':t('인용 정보'),hidden:true});
    const head=el(doc,'header',{'class':'sc-cite-pop-head'},rootEl);
    const c={root:rootEl,open:false,refs:[],index:0,label:'',anchor:null,context:null,seq:0,token:null,worthToken:null,timer:null,draft:'',draftNode:null,asking:false,whyOpen:true,othersOpen:false,
     unfolded:new Set(),body:new Map(),bodyList:new Map(),errors:new Map(),flashTimer:null};
    c.marker=el(doc,'strong',{'class':'sc-cite-pop-title sc-cc-marker'},head);
    const tools=el(doc,'div',{'class':'sc-cc-tools'},head);
    c.pin=ctx.button(session,tools,{title:'고정하기',iconName:'pin',cls:'sc-ra-icon sc-cc-pin',mark:'cache',onClick:()=>togglePin(session)});
    ctx.button(session,tools,{title:'인용 정보 닫기',iconName:'close',cls:'sc-ra-icon',mark:'view',onClick:()=>close(session)});
    c.refsRow=el(doc,'div',{'class':'sc-cc-refs',role:'group','aria-label':t('인용한 문헌'),hidden:true},rootEl);
    const body=el(doc,'div',{'class':'sc-cite-pop-body sc-cc-body'},rootEl);
    c.work=el(doc,'div',{'class':'sc-cc-work'},body);
    c.cited=el(doc,'div',{'class':'sc-cc-cited'},body);
    c.why=el(doc,'div',{'class':'sc-cc-why'},body);
    c.actions=el(doc,'div',{'class':'sc-cc-actions'},body);
    c.line=el(doc,'p',{'class':'sc-ra-note sc-cc-line',role:'status','aria-live':'polite',hidden:true},body);
    host.appendChild(rootEl);
    S.card=c;
    return rootEl;
   }catch(error){log(error);return null;}
  }
  /* A click on a citation: the card for its references, under the marker. A second click replaces the card and
     stops what the first one asked for. */
  function open(session,{refs=[],label='',anchor=null,context=null}={}){
   try{
    const list=(Array.isArray(refs)?refs:[]).filter(r=>r&&r.id);
    if(!session||session.destroyed||!list.length||!build(session))return false;
    const c=cardOf(session);
    halt(session,c);c.seq++;
    const box=anchor&&['left','top','right','bottom'].every(k=>Number.isFinite(Number(anchor[k])))?{left:Number(anchor.left),top:Number(anchor.top),right:Number(anchor.right),bottom:Number(anchor.bottom)}:null;
    Object.assign(c,{open:true,refs:list,index:0,label:clean(label),anchor:box,context:context&&typeof context==='object'?context:null,othersOpen:false,body:new Map(),bodyList:new Map(),errors:new Map()});
    line(session,'');
    c.root.hidden=false;c.root.setAttribute('data-tabstop','1');
    render(session);reposition(session);
    begin(session);
    return true;
   }catch(error){log(error);return false;}
  }
  // Stop what the card itself started; a run the 인용 카드 tab also holds goes on (see shared).
  function halt(session,c){
   for(const key of ['token','worthToken']){if(c[key])try{c[key].cancel();}catch(_){}c[key]=null;}
   unlater(session,c.timer);c.timer=null;c.asking=false;c.draft='';c.draftNode=null;
  }
  function close(session){
   const c=cardOf(session);if(!c||!c.open)return false;
   halt(session,c);c.seq++;c.open=false;
   unlater(session,c.flashTimer);c.flashTimer=null;
   try{c.root.hidden=true;c.root.removeAttribute('data-tabstop');for(const part of [c.work,c.cited,c.why,c.actions,c.refsRow])part.replaceChildren();line(session,'');}catch(error){log(error);}
   return true;
  }
  const isOpen=session=>{const c=cardOf(session);return !!(c&&c.open);};
  // Everything for a reader that is going away: the card, its requests, the hooks on Zotero's views.
  function destroy(session){
   const S=states.get(session);if(!S)return;
   try{close(session);}catch(_){}
   for(const hook of [...S.hooks])try{hook.unhook();}catch(_){}
   for(const run of [...S.runs.values()])try{run.inner.cancel();}catch(_){}
   S.runs.clear();S.watchers.clear();
   try{S.card&&S.card.root.remove();}catch(_){}
   S.card=null;states.delete(session);
  }
  function reposition(session){
   const c=cardOf(session);if(!c||!c.open)return;
   try{
    const doc=session.doc,win=doc.defaultView,de=doc.documentElement;
    const vw=Number(de&&de.clientWidth)||Number(win&&win.innerWidth)||1000,vh=Number(de&&de.clientHeight)||Number(win&&win.innerHeight)||700;
    let bounds={};try{bounds=typeof ctx.bounds==='function'&&ctx.bounds(session)||{};}catch(error){log(error);}
    const p=placeCard({anchor:c.anchor,bounds,viewport:{width:vw,height:vh}}),s=c.root.style;
    s.left=p.left+'px';s.width=p.width+'px';s.maxHeight=p.maxHeight+'px';
    if(p.top!==undefined){s.top=p.top+'px';s.bottom='auto';}else{s.bottom=p.bottom+'px';s.top='auto';}
    c.root.setAttribute('data-side',p.side);
   }catch(error){log(error);}
  }
  // A one-line status under the card ("추가했습니다", an error).
  function line(session,text,error=false){
   const c=cardOf(session);if(!c)return;
   try{c.line.textContent=text||'';c.line.hidden=!text;c.line.setAttribute('class',(error?'sc-ra-error':'sc-ra-note')+' sc-cc-line');}catch(_){}
  }

  /* What the click asks for by itself, for the reference shown: its work when none is saved, then (ctx.autoReason,
     on by default) the reason, once the work has come or a moment has passed, so the abstract can go with it. */
  async function begin(session){
   const c=cardOf(session);if(!c||!c.open)return;
   const seq=c.seq,ref=shownRef(c);
   await loaded(session);
   if(stale(session,c,seq))return;
   render(session);
   let work=Promise.resolve(null);
   if(!entryOf(session,ref).work&&Z&&Z.HTTP&&typeof Z.HTTP.request==='function'){
    work=fetchWork(session,ref).catch(error=>{log(error);if(!stale(session,c,seq)){c.errors.set(ref.id+'|work',describe(error));renderWork(session);}return null;});
    if(!stale(session,c,seq))renderWork(session);
   }
   if(!(c.context&&c.refs.length===1))bodyOf(session,ref);
   follow(session,c,ref);
   if(!autoOK(session,c,ref))return;
   await Promise.race([work,wait(session,WORK_WAIT)]);
   if(stale(session,c,seq)||!autoOK(session,c,ref))return;
   reason(session,ref);
  }
  const autoOn=session=>{try{return typeof ctx.autoReason==='function'?ctx.autoReason(session)!==false:true;}catch(_){return true;}};
  const autoOK=(session,c,ref)=>c.whyOpen&&!c.asking&&autoOn(session)&&aiReady()&&!entryOf(session,ref).why&&!c.errors.has(ref.id+'|why');
  // A reason the 인용 카드 tab is asking for is followed here as it comes: joining its request sends nothing new.
  const follow=(session,c,ref)=>{if(c.open&&c.whyOpen&&!c.asking&&ref&&stateOf(session).runs.has('why|'+ref.id))reason(session,ref);};
  /* What showing a reference sends out by itself (begin): the reason when it would start, else the request for the
     work, else nothing. A control that shows one is marked with it, so data-safe stays true to its word. */
  function showMark(session,c,ref){
   const S=stateOf(session),e=entryOf(session,ref);
   if(c.whyOpen&&autoOn(session)&&aiReady()&&!e.why&&!c.errors.has(ref.id+'|why')&&!S.runs.has('why|'+ref.id))return 'ai';
   return !e.work&&!S.missed.has(ref.id)&&!S.work.has(ref.id)&&Z&&Z.HTTP&&typeof Z.HTTP.request==='function'?'network':'view';
  }
  // Ask why, the answer streaming into the card (redrawn at most every STREAM_MS).
  function reason(session,ref){
   const c=cardOf(session);if(!c||!c.open)return;
   if(c.token)try{c.token.cancel();}catch(_){}
   const seq=c.seq,tok=newToken();
   c.token=tok;c.asking=true;c.draft='';c.errors.delete(ref.id+'|why');
   renderWhy(session);
   const onDelta=all=>{
    if(tok.cancelled||stale(session,c,seq))return;
    c.draft=all;
    if(c.timer!==null)return;
    c.timer=later(session,()=>{c.timer=null;if(!stale(session,c,seq)&&c.token===tok)paintDraft(session);},STREAM_MS);
    if(c.timer===null)paintDraft(session);
   };
   askWhy(session,ref,{token:tok,onDelta}).catch(error=>{
    if(tok.cancelled||isCancel(error))return;
    log(error);if(!stale(session,c,seq))c.errors.set(ref.id+'|why',describe(error));
   }).then(()=>{
    if(c.token!==tok)return;
    c.token=null;c.asking=false;c.draft='';c.draftNode=null;unlater(session,c.timer);c.timer=null;
    if(!stale(session,c,seq))renderWhy(session);
   });
  }
  function worth(session,ref){
   const c=cardOf(session);if(!c||!c.open||c.worthToken)return;
   const seq=c.seq,tok=newToken();
   c.worthToken=tok;c.errors.delete(ref.id+'|worth');renderWhy(session);
   askWorth(session,ref,{token:tok}).catch(error=>{
    if(tok.cancelled||isCancel(error))return;
    log(error);if(!stale(session,c,seq))c.errors.set(ref.id+'|worth',describe(error));
   }).then(()=>{if(c.worthToken!==tok)return;c.worthToken=null;if(!stale(session,c,seq))renderWhy(session);});
  }
  function pick(session,i){
   const c=cardOf(session);if(!c||!c.open||i===c.index||!c.refs[i])return;
   halt(session,c);c.seq++;c.index=i;c.othersOpen=false;line(session,'');
   render(session);begin(session);
  }
  async function togglePin(session){
   const c=cardOf(session),ref=shownRef(c);if(!ref)return;
   await loaded(session);
   const list=pinsOf(session),pinned=list.includes(ref.id);
   session.data.pins=pinned?list.filter(id=>id!==ref.id):[...list,ref.id].slice(-PINS_MAX);
   call('saveSoon',session);
   notify(session,ref.id,'pin');
  }
  async function addToLibrary(session,ref,work,doi){
   const c=cardOf(session),seq=c&&c.seq;
   line(session,t('Zotero에 추가하는 중…'));
   try{
    let saved=null;
    // importWork first finds a copy already in the library and adds nothing then; importByIdentifier is Zotero's own "Add Item by Identifier".
    if(typeof runtime.importWork==='function'){let win=null;try{win=Z.getMainWindow&&Z.getMainWindow();}catch(_){}saved=await runtime.importWork({...(work||{}),doi,title:work&&work.title||'',year:work&&work.year||''},win);}
    else saved=await runtime.importByIdentifier({DOI:doi});
    if(stale(session,c,seq))return;
    line(session,saved&&saved.existing?t('이미 보관함에 있습니다.'):saved&&saved.collectionName?T('추가했습니다 — {0}',saved.collectionName):t('추가했습니다.'));
   }catch(error){log(error);if(!stale(session,c,seq))line(session,describe(error),true);}
  }
  function flash(session,b,on,off){
   const c=cardOf(session);if(!c)return;
   relabel(b,on);unlater(session,c.flashTimer);
   c.flashTimer=later(session,()=>{c.flashTimer=null;if(b.isConnected)relabel(b,off);},1200);
  }
  const md=(session,node,text)=>{try{ctx.renderMarkdown(session.doc,node,text,{pages:pageCount(session),onPage:page=>jump(session,page)});}catch(error){log(error);node.textContent=String(text||'');}};
  const whoOf=entry=>{
   const by=call('byLabel',entry.by)||'',model=entry.model?call('tagLabel',entry.model)||String(entry.model):'';
   let day='';try{day=entry.at?new Date(entry.at).toLocaleDateString():'';}catch(_){}
   return [by||model,day].filter(Boolean).join(' · ');
  };

  function render(session){
   const c=cardOf(session);if(!c||!c.open)return;
   renderHead(session);renderWork(session);renderCited(session);renderWhy(session);renderActions(session);
  }
  function renderHead(session){
   const c=cardOf(session),ref=shownRef(c);if(!c||!c.open||!ref)return;
   c.marker.textContent=T('본문 인용 {0}',c.label||markerOf(c.refs));
   const pinned=pinsOf(session).includes(ref.id);
   c.pin.setAttribute('aria-pressed',String(pinned));relabel(c.pin,pinned?'고정 해제':'고정하기');
   c.refsRow.replaceChildren();c.refsRow.hidden=c.refs.length<2;
   if(c.refs.length>1)c.refs.forEach((r,i)=>{
    const b=ctx.button(session,c.refsRow,{label:chipLabel(r,i),title:clean(r.label||r.text).slice(0,120),cls:'sc-cc-ref',mark:i===c.index?'view':showMark(session,c,r),onClick:()=>pick(session,i)});
    b.setAttribute('aria-pressed',String(i===c.index));
   });
   focusable(c);
  }
  function renderWork(session){
   const c=cardOf(session),ref=shownRef(c);if(!c||!c.open||!ref)return;
   const doc=session.doc,el=ctx.el,box=c.work,w=entryOf(session,ref).work,S=stateOf(session);
   box.replaceChildren();
   if(w&&w.title){
    if(w.doi){const b=ctx.button(session,box,{label:w.title,title:'브라우저에서 DOI 열기',cls:'sc-cc-title',mark:'network',onClick:()=>call('openExternalURL',doiURL(w.doi))});b.setAttribute('aria-label',w.title);}
    else el(doc,'strong',{'class':'sc-cc-title',text:w.title},box);
    const meta=[ps().authorLine(w.authors,{more:n=>T('외 {0}명',n)}),w.year,w.venue,w.cited!==null&&w.cited!==undefined?T('피인용 {0}',w.cited):''].filter(Boolean).join(' · ');
    if(meta)el(doc,'p',{'class':'sc-cc-meta',text:meta},box);
    if(w.abstract){
     const long=w.abstract.length>ABSTRACT_FOLD,unfolded=!long||c.unfolded.has(ref.id);
     el(doc,'p',{'class':'sc-cc-abstract','data-folded':String(!unfolded),text:w.abstract},box);
     if(long){
      const b=ctx.button(session,box,{label:unfolded?'줄여 보기':'더 보기',cls:'sc-cc-more',mark:'view',onClick:()=>{if(c.unfolded.has(ref.id))c.unfolded.delete(ref.id);else c.unfolded.add(ref.id);renderWork(session);}});
      b.setAttribute('aria-expanded',String(unfolded));
     }
    }
    return focusable(c);
   }
   const loading=S.work.has(ref.id),error=c.errors.get(ref.id+'|work');
   if(loading)for(let i=0;i<2;i++)el(doc,'div',{'class':'sc-cc-skeleton','aria-hidden':'true'},box);
   el(doc,'p',{'class':'sc-cc-raw',text:clean(ref.raw||ref.text)},box);
   if(loading)el(doc,'p',{'class':'sc-ra-note',text:t('문헌 정보를 가져오는 중…')},box);
   else if(error){
    el(doc,'p',{'class':'sc-ra-error',text:error},box);
    ctx.button(session,box,{label:'다시 시도',title:'Crossref에서 제목·저자·초록을 가져옵니다 (이 참고문헌의 서지 정보를 보냅니다)',cls:'sc-st-chip sc-cc-retry',mark:'network',onClick:()=>{c.errors.delete(ref.id+'|work');fetchWork(session,ref,{force:true}).catch(e=>{log(e);if(c.open&&shownRef(c)===ref){c.errors.set(ref.id+'|work',describe(e));renderWork(session);}});renderWork(session);}});
   }
   else if(S.missed.has(ref.id))el(doc,'p',{'class':'sc-ra-note',text:t('Crossref에서 찾지 못했습니다')},box);
   focusable(c);
  }
  function quote(session,parent,s,mark){
   const doc=session.doc,el=ctx.el,q=el(doc,'div',{'class':'sc-cc-quote'},parent),p=el(doc,'p',{'class':'sc-cc-quote-text'},q);
   // The marker the reader clicked, in the sentence: only one long enough not to match a stray number.
   const at=mark&&mark.length>=3?s.text.indexOf(mark):-1;
   if(at>=0){p.appendChild(doc.createTextNode(s.text.slice(0,at)));el(doc,'strong',{text:mark},p);p.appendChild(doc.createTextNode(s.text.slice(at+mark.length)));}
   else p.textContent=s.text;
   if(!(s.page>0)&&!s.section)return;
   const foot=el(doc,'div',{'class':'sc-cc-quote-foot'},q);
   if(s.page>0)ctx.button(session,foot,{label:'p. '+s.page,title:T('{0}쪽으로 이동',s.page),cls:'sc-st-chip',mark:'view',onClick:()=>jump(session,s.page)});
   if(s.section)el(doc,'span',{'class':'sc-cc-section',text:s.section},foot);
  }
  function renderCited(session){
   const c=cardOf(session),ref=shownRef(c);if(!c||!c.open||!ref)return;
   const doc=session.doc,el=ctx.el,box=c.cited,here=hereOf(c),others=othersOf(c,ref);
   box.replaceChildren();box.hidden=!here&&!others.length;
   if(box.hidden)return;
   el(doc,'p',{'class':'sc-cc-kind',text:t('인용한 문장')},box);
   if(here)quote(session,box,here,c.label);
   if(others.length){
    const b=ctx.button(session,box,{label:here?T('다른 곳에서도 {0}번 인용',others.length):T('본문에서 {0}번 인용',others.length),cls:'sc-cc-more',mark:'view',onClick:()=>{c.othersOpen=!c.othersOpen;renderCited(session);}});
    b.setAttribute('aria-expanded',String(c.othersOpen));
    if(c.othersOpen){const list=el(doc,'div',{'class':'sc-cc-others'},box);for(const s of others)quote(session,list,s,'');}
   }
   focusable(c);
  }
  // Only the streamed text is redrawn while it comes, so focus and the rest of the card stay put.
  function paintDraft(session){
   const c=cardOf(session);if(!c||!c.open)return;
   if(c.draftNode&&c.draftNode.isConnected&&c.draft)md(session,c.draftNode,c.draft);else renderWhy(session);
  }
  function renderWhy(session){
   const c=cardOf(session),ref=shownRef(c);if(!c||!c.open||!ref)return;
   const doc=session.doc,el=ctx.el,box=c.why,saved=entryOf(session,ref).why,ready=aiReady(),error=c.errors.get(ref.id+'|why');
   box.replaceChildren();c.draftNode=null;
   // Unfolding may start the reason (autoReason): then the fold says it asks the AI.
   const unfoldAsks=!c.whyOpen&&!c.asking&&autoOn(session)&&ready&&!saved&&!error&&!stateOf(session).runs.has('why|'+ref.id);
   const toggle=ctx.button(session,box,{label:'인용 이유',iconName:'caret',cls:'sc-cc-sec',mark:unfoldAsks?'ai':'view',onClick:()=>{c.whyOpen=!c.whyOpen;renderWhy(session);if(!c.whyOpen)return;follow(session,c,ref);if(autoOK(session,c,ref))reason(session,ref);}});
   toggle.setAttribute('aria-expanded',String(c.whyOpen));
   if(!c.whyOpen)return focusable(c);
   const body=el(doc,'div',{'class':'sc-cc-why-body'},box);
   if(c.asking){
    if(c.draft){c.draftNode=el(doc,'div',{'class':'sc-ra-md','aria-busy':'true'},body);md(session,c.draftNode,c.draft);}
    else el(doc,'p',{'class':'sc-ra-note',text:t('인용 이유를 묻는 중…')},body);
    const who=[call('localLine')||'',call('bridgeNotice')||''].filter(Boolean).join(' · ');
    if(who)el(doc,'p',{'class':'sc-ra-note sc-cc-who',text:who},body);
   }else if(saved&&saved.text)md(session,el(doc,'div',{'class':'sc-ra-md'},body),saved.text);
   if(!c.asking&&error)el(doc,'p',{'class':'sc-ra-error',text:error},body);
   if(!ready&&!(saved&&saved.text))el(doc,'p',{'class':'sc-ra-note',text:t(noAI())},body);
   if(!c.asking&&(saved&&saved.text||ready)){
    const foot=el(doc,'div',{'class':'sc-cc-foot'},body);
    if(saved&&saved.text)el(doc,'p',{'class':'sc-ra-note sc-cc-who',text:whoOf(saved)},foot);
    if(ready)ctx.button(session,foot,{label:saved&&saved.text||error?'다시 묻기':'인용 이유 묻기',title:'본문에서 이 문헌을 인용한 문장을 AI에 보내 왜 인용했는지 묻습니다',cls:'sc-st-chip',mark:'ai',onClick:()=>reason(session,ref)});
   }
   renderWorth(session,body,ref);
   focusable(c);
  }
  function renderWorth(session,parent,ref){
   const c=cardOf(session),doc=session.doc,el=ctx.el,saved=entryOf(session,ref).worth,ready=aiReady(),asking=!!c.worthToken,error=c.errors.get(ref.id+'|worth');
   const w=saved&&WORTH_BY[saved.level];
   if(!w&&!ready)return;
   const row=el(doc,'div',{'class':'sc-cc-worth'},parent);
   if(w){
    const meter=el(doc,'span',{'class':'sc-cc-meter','aria-hidden':'true'},row);
    for(let i=1;i<=4;i++)el(doc,'span',{'data-on':String(i<=w.step)},meter);
    el(doc,'strong',{'class':'sc-cc-worth-level',text:T('AI 추천: {0}',t(w.label))},row);
    if(ready)ctx.button(session,row,{title:'읽어야 할지 다시 묻기',iconName:'refresh',cls:'sc-ra-icon sc-cc-again',mark:'ai',disabled:asking,onClick:()=>worth(session,ref)});
    if(saved.text)el(doc,'p',{'class':'sc-cc-worth-why',text:saved.text},row);
   }else ctx.button(session,row,{label:asking?'판정하는 중…':'읽어야 할지 묻기',title:'이 문헌을 얼마나 읽어야 할지 AI에게 묻습니다 (꼼꼼히 읽기 · 필요한 부분만 읽기 · 초록만 읽기 · 건너뛰기)',cls:'sc-st-chip',mark:'ai',disabled:asking,onClick:()=>worth(session,ref)});
   if(error)el(doc,'p',{'class':'sc-ra-error sc-cc-worth-why',text:error},row);
  }
  function renderActions(session){
   const c=cardOf(session),ref=shownRef(c);if(!c||!c.open||!ref)return;
   const box=c.actions,w=entryOf(session,ref).work,doi=clean((w&&w.doi)||ref.doi);
   box.replaceChildren();
   if(Number(ref.page)>0)ctx.button(session,box,{label:T('목록 위치 p.{0}',ref.page),title:'참고문헌 목록에서 이 문헌이 있는 쪽으로 이동',cls:'sc-st-chip',mark:'view',onClick:()=>jump(session,Number(ref.page))});
   // The panel's navigator lists the references: the card can open this one there (ctx.showInList, when lent).
   if(typeof ctx.showInList==='function')ctx.button(session,box,{label:'목록에서 보기',title:'왼쪽 참고문헌 목록에서 이 문헌을 엽니다',cls:'sc-st-chip',mark:'view',onClick:()=>{close(session);call('showInList',session,ref);}});
   const pages=Array.isArray(ref.citedPages)?ref.citedPages.filter(p=>Number(p)>0):[];
   if(pages.length){
    const b=ctx.button(session,box,{label:T('본문 인용 {0}회',Math.max(Number(ref.citeCount)||0,pages.length)),title:'본문에서 이 문헌을 인용한 쪽으로 이동 (누를 때마다 다음 쪽)',cls:'sc-st-chip',mark:'view',
     onClick:()=>{if(typeof ctx.cyclePages==='function')call('cyclePages',session,'cite:'+ref.id,pages);else jump(session,Number(pages[0]));}});
    b.setAttribute('data-tone','accent');
   }
   if(doi)ctx.button(session,box,{label:'DOI',title:'브라우저에서 DOI 열기',cls:'sc-st-chip',mark:'network',onClick:()=>call('openExternalURL',doiURL(doi))});
   const copy=ctx.button(session,box,{label:'복사',title:'이 참고문헌 복사',cls:'sc-st-chip',mark:'view',onClick:async()=>{const ok=await call('copyText',session,workCitation(w,ref.raw||ref.text));if(ok!==false)flash(session,copy,'복사됨','복사');}});
   if(doi&&runtime&&typeof runtime.importByIdentifier==='function')ctx.button(session,box,{label:'Zotero에 추가',title:'DOI로 이 문헌을 Zotero 보관함에 추가합니다 (보관함에 이미 있으면 추가하지 않습니다)',cls:'sc-st-chip',mark:'library',onClick:()=>addToLibrary(session,ref,w,doi)});
   focusable(c);
  }

  /* ---- Zotero 10's own citation links ------------------------------------------------
     Zotero draws its own links over in-text citations and, on a click, scrolls to the reference list
     (PDFView._handlePointerUp → this.navigate({position: the reference's position}), from inside that pointerup
     handler). To open the card there instead, navigate is shadowed on that one view object: a capture pointerup notes
     Zotero's citation overlay under the pointer, and when the navigate that follows in the same click goes to that
     overlay's reference, the card opens and the jump is not made. A timer drops the note once the pointerup has
     reached every listener (ARM_MS at the latest), so it does not matter whether Zotero added its listener before this
     hook or after it (PDFView._init does so a moment after the view gets its window). Any other navigate, a click that
     is a drag or a selection, and any click while options.ready() does not say yes (the caller cannot show the card
     yet) go to Zotero as before. Zotero's fields are only read, and the event goes on untouched. Install it on every
     view (the second pane of a split, and again after the reader reloads). The function that takes it off is returned
     only when the hook went in; anything else gives null and leaves nothing behind (no session or callback, missing
     internals, an error on the way in, or a view Zotero has not given its window yet: it makes the view first and
     sets _iframeWindow at 'webviewerloaded'), and the caller tries that view again. */
  function hookZoteroCitations(session,view,onCitation){
   try{
    // options {ready} is the fourth argument, read from arguments so that the declaration above, which the feature ledgers point at, stays as it is.
    const options=arguments[3]&&typeof arguments[3]==='object'?arguments[3]:{};
    if(!session||session.destroyed||typeof onCitation!=='function')return null;
    const v=typeof ctx.waive==='function'?ctx.waive(view):view,win=v&&v._iframeWindow;
    if(!win||typeof win.addEventListener!=='function'||typeof win.removeEventListener!=='function'||typeof v.navigate!=='function'||typeof v._getSelectableOverlay!=='function'||typeof v.pointerEventToPosition!=='function')return null;
    const S=stateOf(session);
    // An earlier hook on this view comes off, and so does one whose view is gone (a reload, a closed split), so its window is not kept.
    for(const old of S.hooks.filter(h=>h.view===v||h.gone()))old.unhook();
    const previous=v.navigate,hadOwn=Object.prototype.hasOwnProperty.call(v,'navigate');
    // The function goes into the reader's (content) window, where the view object lives.
    const home=(session.reader&&session.reader._iframeWindow)||(session.doc&&session.doc.defaultView)||win;
    const mark='sc'+Math.random().toString(36).slice(2);
    let pending=null,clearing=null,dead=false;
    // Asked on each click the card would take: anything but a yes, a throw included, leaves the click to Zotero.
    const ready=()=>{if(typeof options.ready!=='function')return true;try{return !!options.ready();}catch(error){log(error);return false;}};
    const navigate=function(location,how){
     try{
      const armed=pending;
      if(!dead&&armed&&Date.now()-armed.at<ARM_MS){
       const loc=typeof ctx.waive==='function'?ctx.waive(location):location;
       if(loc&&samePosition(loc.position,armed.target)){
        pending=null;
        if(ready()){
         const payload={overlay:armed.overlay,clientRect:armed.clientRect,anchor:armed.anchor};
         // After the click has run its course, so whatever the card does is not part of Zotero's handler.
         const fire=()=>{if(!session.destroyed)try{onCitation(payload);}catch(error){log(error);}};
         if(later(session,fire,0)===null)fire();
         try{const P=(typeof ctx.waive==='function'?ctx.waive(home):home).Promise;if(P&&typeof P.resolve==='function')return P.resolve();}catch(_){}
         return undefined;
        }
       }
      }
     }catch(error){log(error);}
     return previous.call(v,location,how);
    };
    const shadow=typeof ctx.contentFunction==='function'?ctx.contentFunction(navigate,home):navigate;
    try{(typeof ctx.waive==='function'?ctx.waive(shadow):shadow)[mark]=true;}catch(_){}
    const ours=f=>{if(!f)return false;if(f===shadow||f===navigate)return true;try{return (typeof ctx.waive==='function'?ctx.waive(f):f)[mark]===true;}catch(_){return false;}};
    const box=(position,event)=>{
     let best=null;
     for(const r of position.rects){
      // Zotero's getClientRect spreads and slices the rect in the reader's realm, which cannot read an array made here (Permission denied): it gets a copy made there.
      let b=null;try{b=Array.from(v.getClientRect(typeof ctx.toContent==='function'?ctx.toContent(r,home):r,position.pageIndex)||[]).map(Number);}catch(_){}
      if(!b||b.length!==4||!b.every(Number.isFinite))continue;
      const rect={left:Math.min(b[0],b[2]),top:Math.min(b[1],b[3]),right:Math.max(b[0],b[2]),bottom:Math.max(b[1],b[3])};
      if(!best)best=rect;
      const x=Number(event&&event.clientX),y=Number(event&&event.clientY);
      if(x>=rect.left-2&&x<=rect.right+2&&y>=rect.top-2&&y<=rect.bottom+2){best=rect;break;}
     }
     return best;
    };
    const arm=event=>{
     pending=null;unlater(session,clearing);clearing=null;
     try{
      if(dead||session.destroyed||!v.pointerDownPosition)return;
      const action=v.action;if(action&&action.triggered)return;
      const at=v.pointerEventToPosition(event),overlay=at&&v._getSelectableOverlay(at);
      if(!overlay||overlay.type!=='citation')return;
      const down=v._getSelectableOverlay(v.pointerDownPosition),position=plainPosition(overlay.position);
      if(!position||!down||!samePosition(position,down.position))return;
      const references=Array.from(overlay.references||[]).map(r=>({position:plainPosition(r&&r.position),text:tidy(Array.from(r&&r.chars||[]).slice(0,3000).map(ch=>String(ch&&ch.c||'')+(ch&&ch.spaceAfter?' ':'')).join(''))})).filter(r=>r.position);
      // Without the entry's text there is nothing to show: Zotero goes to the reference list as before.
      if(!references.some(r=>r.text))return;
      const clientRect=box(position,event);
      let anchor=null;
      if(clientRect){let fx=0,fy=0;try{const f=v._iframe&&v._iframe.getBoundingClientRect();if(f){fx=Number(f.left)||0;fy=Number(f.top)||0;}}catch(_){}anchor={left:clientRect.left+fx,top:clientRect.top+fy,right:clientRect.right+fx,bottom:clientRect.bottom+fy};}
      const armed={at:Date.now(),target:references[0].position,overlay:{position,references},clientRect,anchor};
      pending=armed;
      /* Dropped once this pointerup has been through every listener, whatever order they were added in: Zotero calls
         navigate inside its own handler, so its click is over by then. Without a timer ARM_MS alone bounds it. */
      clearing=later(session,()=>{clearing=null;if(pending===armed)pending=null;},0);
     }catch(error){log(error);pending=null;}
    };
    // The one listener comes off with the same function and flag, and out of the session's own list, so the window is not kept.
    const off=()=>{
     try{win.removeEventListener('pointerup',arm,true);}catch(_){}
     try{if(Array.isArray(session.listening))session.listening=session.listening.filter(r=>r.fn!==arm);}catch(_){}
    };
    try{
     /* The panel's on() notes a listener in session.listening once it is added, and only logs an addEventListener that
        throws: without that note the click would never be caught, so the view is not hooked (null, tried again). */
     if(typeof ctx.on==='function'){
      ctx.on(session,win,'pointerup',arm,true);
      if(!(Array.isArray(session.listening)&&session.listening.some(r=>r&&r.fn===arm)))throw new Error('the pointerup listener could not be added');
     }else win.addEventListener('pointerup',arm,true);
     v.navigate=shadow;
    }catch(error){log(error);off();return null;}
    let done=false;
    const hook={view:v,
     // A view whose window has closed, or whose objects Firefox has cut off ("dead object").
     gone(){try{return !!win.closed;}catch(_){return true;}},
     unhook(){
      if(done)return;done=true;dead=true;pending=null;
      // A clear still waiting would only fire into a hook that is off.
      unlater(session,clearing);clearing=null;off();
      // Left in place it would only pass every navigate on (dead), so a failure here is noted, not fatal.
      try{if(ours(v.navigate)){if(hadOwn)v.navigate=previous;else delete v.navigate;}}catch(error){if(!hook.gone())log(error);}
      const i=S.hooks.indexOf(hook);if(i>=0)S.hooks.splice(i,1);
     }};
    S.hooks.push(hook);
    return ()=>hook.unhook();
   }catch(error){log(error);return null;}
  }

  return {build,open,close,isOpen,reposition,destroy,fetchWork,askWhy,askWorth,citeData,worthPrompt,parseWorth,hookZoteroCitations,watch,busy,refresh:render};
 }
 const api={create,worthPrompt,parseWorth,placeCard,samePosition,plainPosition,workCitation,refsFor,WORTH_LEVELS:WORTH.map(({level,step,label})=>({level,step,label}))};
 if(typeof module==='object'&&module.exports)module.exports=api;
 root.CustomStyleCiteCard=api;
})(typeof globalThis!=='undefined'?globalThis:this);

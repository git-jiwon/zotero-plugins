/* The study tabs of the reader panel (하이라이트 · 설명 · 주석 · 인용 카드 · 노트 · 퀴즈, and the short pieces
   on the AI tab): what they ask an AI for, how its answer is read back, and the arithmetic of the lists they show.

   Pure: no DOM, no network, no Zotero. reader-study.js draws the tabs and owns every side effect.

   - Key sentences. The paper's body goes out as numbered sentences and the answer names numbers and a category,
     never a quotation: a chosen sentence is the extraction's own sentence with its own rectangles, so nothing
     has to be found again in the text and nothing can be highlighted that the paper does not say.
   - A sentence's rectangles as a Zotero highlight: its lines on the page it starts on, in PDF user space.
   - A quiz, a three-line summary and a keyword list are asked for in a fixed shape and read leniently.
   - The PDF's annotations filtered, ordered and written out as Markdown or CSV. */
(function(root){
 'use strict';
 const need=(name,file)=>root[name]||(typeof require==='function'?require(file):null);
 const PC=need('CustomStylePaperChat','./paper-chat.js');
 const clean=text=>String(text==null?'':text).replace(/\s+/g,' ').trim();
 const finite=v=>{const n=Number(v);return v!==null&&v!==undefined&&v!==''&&Number.isFinite(n)?n:null;};
 const termsRule=language=>/^english$/i.test(String(language))?'':` Keep technical terms, gene, protein, species and chemical names, method names, units and abbreviations in English as the paper writes them; write the rest in ${language}.`;

 /* ---- key sentences ------------------------------------------------------ */
 const HIGHLIGHT_BUDGET=60000,MIN_SENTENCE=28,MAX_SENTENCE=700;
 /* The colours are Zotero's own annotation colours: a highlight made here looks, filters and exports like one
    made by hand. `ask` is what the model is told the category means. */
 const CATEGORIES=[
  {id:'new',label:'새로운 점',color:'#a28ae5',ask:'what is new: the gap the paper fills, or its central claim or contribution, as the authors state it'},
  {id:'method',label:'방법',color:'#2ea8e5',ask:'the approach: the design, material, data or measurement choice the result depends on, not routine detail'},
  {id:'result',label:'결과',color:'#5fb236',ask:'a main finding, with its number where the sentence has one'},
  {id:'limit',label:'한계',color:'#f19837',ask:'a limitation, caveat or open question the authors state themselves'}
 ];
 const CATEGORY_IDS=CATEGORIES.map(c=>c.id);
 const categoryOf=id=>CATEGORIES.find(c=>c.id===id)||null;
 const DENSITY={low:{label:'적게',min:5,max:9},mid:{label:'보통',min:10,max:16},high:{label:'많이',min:18,max:28}};

 /* A sentence's rectangles are one per line ([x, y, w, h] from the top left of the page at scale 1), sorted from
    the top of the page down, and they carry no page of their own: a sentence that runs on to the next page has
    that page's lines in the same list, above the line it starts on. So the lines are told apart from where the
    sentence starts (`y`, the top of its first word): what is below the start is this page; what is above it is
    this page only when it starts a column to the right of the one the sentence began in. The rest belongs to
    the next page and is left out, so a highlight is never drawn over the wrong text. */
 function linesOnFirstPage(sentence){
  const rects=((sentence&&sentence.rects)||[]).map(r=>Array.from(r||[]).slice(0,4).map(Number)).filter(r=>r.length===4&&r.every(Number.isFinite)&&r[2]>0&&r[3]>0);
  const y=finite(sentence&&sentence.y);
  if(rects.length<2||y===null)return rects;
  let start=rects[0],best=Infinity;
  for(const r of rects){const d=y<r[1]?r[1]-y:y>r[1]+r[3]?y-r[1]-r[3]:0;if(d<best){best=d;start=r;}}
  const eps=Math.max(1.5,start[3]*0.35);
  const below=rects.filter(r=>r!==start&&r[1]>=start[1]-eps),above=rects.filter(r=>r[1]<start[1]-eps);
  const right=Math.max(start[0]+start[2],...below.map(r=>r[0]+r[2]));
  return [start,...below,...above.filter(r=>r[0]>=right-2)];
 }
 /* Page space (top left, scale 1) to PDF user space through the inverse of the page's viewport transform; each
    rectangle as [x1, y1, x2, y2] to three decimals, the way Zotero writes its own. null when the transform cannot be inverted. */
 function pdfRects(rects,transform){
  if(!Array.isArray(transform)||transform.length<6||!Array.isArray(rects))return null;
  const [a,b,c,d,e,f]=transform.map(Number),det=a*d-b*c;if(!det||!Number.isFinite(det))return null;
  const back=(vx,vy)=>[(d*(vx-e)-c*(vy-f))/det,(-b*(vx-e)+a*(vy-f))/det],round=v=>Math.round(v*1000)/1000;
  const out=[];
  for(const r of rects){
   if(!Array.isArray(r)||r.length<4)continue;
   const [x,y,w,h]=r.map(Number),p=back(x,y),q=back(x+w,y+h);
   const box=[Math.min(p[0],q[0]),Math.min(p[1],q[1]),Math.max(p[0],q[0]),Math.max(p[1],q[1])].map(round);
   if(box.every(Number.isFinite)&&box[2]>box[0]&&box[3]>box[1])out.push(box);
  }
  return out;
 }
 /* Zotero's order key of an annotation: page | characters before it on the page | distance from the top of the page. */
 const pad=(v,n,max)=>String(Math.max(0,Math.min(max,Math.round(Number(v)||0)))).padStart(n,'0');
 const sortIndex=(pageIndex,offset,top)=>[pad(pageIndex,5,99999),pad(offset,6,999999),pad(top,5,99999)].join('|');
 /* Where a sentence's highlight goes: {pageIndex, rects, sortIndex, partial}. `size` is the page's {width, height,
    transform}; a line that falls outside the page is dropped rather than drawn. null when nothing can be drawn. */
 function placeOf(sentence,size,{offset=0}={}){
  const page=finite(sentence&&sentence.page);
  if(page===null||page<0||!size||!Array.isArray(size.transform))return null;
  const all=((sentence&&sentence.rects)||[]).length;
  const w=Number(size.width)||0,h=Number(size.height)||0;
  const lines=linesOnFirstPage(sentence).filter(r=>!(w>0&&h>0)||r[0]>=-4&&r[1]>=-4&&r[0]+r[2]<=w+4&&r[1]+r[3]<=h+4);
  if(!lines.length)return null;
  const rects=pdfRects(lines,size.transform);if(!rects||!rects.length)return null;
  return {pageIndex:Math.round(page),rects,sortIndex:sortIndex(page,offset,lines[0][1]),partial:lines.length<all};
 }

 /* Every body sentence that can be drawn, numbered in reading order: {text (what the model reads), rows (number ->
    where the sentence is), shown, total, truncated}. Back matter and the reference list are left out. A paper longer
    than the budget keeps the edges of its paragraphs (their first two sentences and their last) before the middles,
    and everything else before the methods; the numbers stay the reading-order ones either way. */
 function highlightInput(structured,{budget=HIGHLIGHT_BUDGET,pageBase=0}={}){
  const sections=(structured&&structured.sections)||[];
  const parts=PC&&typeof PC.partsOf==='function'?PC.partsOf(structured):sections.map(()=> 'body');
  const rows=[],chars=new Map();
  sections.forEach((s,si)=>{
   for(const [pi,p] of ((s&&s.paragraphs)||[]).entries()){
    const list=(p&&p.sentences)||[];
    for(const [xi,x] of list.entries()){
     const text=clean(x&&x.text),page=finite(x&&x.page);
     // What is on the page before it, for the order Zotero lists annotations in.
     const offset=page===null?0:chars.get(page)||0;if(page!==null)chars.set(page,offset+text.length+1);
     if(parts[si]==='back'||page===null||text.length<MIN_SENTENCE||!/\p{L}{3}/u.test(text)||!linesOnFirstPage(x).length)continue;
     rows.push({n:rows.length+1,si,pi,xi,page,part:parts[si]||'body',text,offset,edge:xi<2||xi===list.length-1});
    }
   }
  });
  const cost=r=>Math.min(r.text.length,MAX_SENTENCE)+8;
  let shown=rows,truncated=false;
  if(rows.reduce((n,r)=>n+cost(r),0)>budget){
   truncated=true;let left=budget;const keep=new Set();
   const rank=r=>(r.part==='methods'?2:0)+(r.edge?0:1);
   for(const r of rows.slice().sort((a,b)=>rank(a)-rank(b)||a.n-b.n)){const c=cost(r);if(c>left)continue;keep.add(r.n);left-=c;}
   shown=rows.filter(r=>keep.has(r.n));
  }
  const lines=[];let last=-1;
  for(const r of shown){
   if(r.si!==last){last=r.si;lines.push('\n## '+(clean(sections[r.si].heading)||'(untitled)').slice(0,120)+' (p. '+(r.page+pageBase)+')');}
   lines.push('['+r.n+'] '+(r.text.length>MAX_SENTENCE?r.text.slice(0,MAX_SENTENCE)+'…':r.text));
  }
  const title=clean(structured&&structured.title).slice(0,300);
  return {text:((title?'TITLE: '+title+'\n':'')+lines.join('\n')).trim(),rows,shown:shown.length,total:rows.length,truncated};
 }
 /* How many to ask for: the density the reader chose, and never more than one sentence in eight of a short paper. */
 function highlightPrompt({categories=CATEGORY_IDS,density='mid',count=0}={}){
  const cats=CATEGORIES.filter(c=>categories.includes(c.id)),d=DENSITY[density]||DENSITY.mid;
  const max=Math.max(3,Math.min(d.max,count>0?Math.max(3,Math.floor(count/8)):d.max)),min=Math.min(d.min,max);
  const system=`You mark the sentences a careful researcher would highlight on a first read of one paper. The paper's body follows as numbered sentences under their section headings.
Choose between ${min} and ${max} sentences in all, each in one of these categories:
${cats.map(c=>`- ${c.id}: ${c.ask}`).join('\n')}
Rules:
- Choose a sentence only when it states the point itself. Skip sentences that only introduce, cite or repeat.
- Spread the choices over the paper. Never take more than two sentences that follow one another.
- A sentence gets one category. Do not choose headings, captions, or sentences about funding, ethics or data availability.
- When no sentence fits a category, leave that category out.
Answer with one line per chosen sentence and nothing else, in exactly this form:
<number> <category>`;
  return {system,min,max,categories:cats.map(c=>c.id)};
 }
 const CATEGORY_ALIAS={novelty:'new',novel:'new',contribution:'new',claim:'new',methods:'method',approach:'method',results:'result',finding:'result',findings:'result',limitation:'limit',limitations:'limit',caveat:'limit'};
 /* The answer as [{n, cat}] in reading order: numbers that are not sentences of this paper, categories that were not
    asked for and repeats are dropped; when there are more than `max`, the first ones the model named are kept. */
 function parseHighlights(reply,{rows=[],categories=CATEGORY_IDS,max=40}={}){
  const allowed=new Set(categories),seen=new Set(),out=[];
  const take=(n,cat)=>{
   n=Number(n);cat=String(cat||'').toLowerCase();cat=CATEGORY_ALIAS[cat]||cat;
   if(!Number.isInteger(n)||n<1||n>rows.length||seen.has(n)||!allowed.has(cat))return;
   seen.add(n);out.push({n,cat});
  };
  const text=String(reply||'');
  for(const line of text.split(/\r?\n/)){
   const m=/^\s*(?:[-*•]\s*)?\[?\s*(\d{1,5})\s*\]?\s*[:\-–—|,.)]?\s*\**\s*([A-Za-z]+)/.exec(line);
   if(m)take(m[1],m[2]);
  }
  // A model that answered in JSON after all.
  if(!out.length)for(const m of text.matchAll(/"(?:n|number|id)"\s*:\s*"?(\d{1,5})"?\s*,\s*"(?:c|cat|category)"\s*:\s*"([A-Za-z]+)"/g))take(m[1],m[2]);
  return out.slice(0,Math.max(0,max)).sort((a,b)=>a.n-b.n);
 }

 /* ---- the short pieces on the AI tab --------------------------------------- */
 const BRIEF={
  tldr:{label:'3줄 요약',empty:'세 줄로 줄인 요약입니다. 무엇을 물었고, 무엇을 했고, 무엇을 찾았는지.'},
  keys:{label:'키워드 사전',empty:'이 논문을 읽는 데 필요한 용어를, 이 논문에서 쓰인 뜻으로 풀이합니다.'}
 };
 function briefPrompt(kind,language='Korean'){
  if(kind==='keys')return `You help a researcher read one paper. Use ONLY the supplied title, abstract and excerpts. List the 6 to 10 terms or abbreviations a reader must know to follow this paper, the most important first. One per line, in exactly this form:
**term** — one sentence saying what it means as this paper uses it.
Write the term as the paper writes it. Write the explanations in ${language}.${termsRule(language)} No heading, no numbering, nothing before or after the list. Do not invent a meaning the excerpts do not support.`;
  return `You help a researcher decide whether to read one paper. Use ONLY the supplied title, abstract and excerpts. Summarise the paper in exactly three lines, one sentence each:
1. the question or gap the paper addresses
2. what the authors did
3. the main result, with its key number where the excerpts give one, and why it matters
Start the lines with "1. ", "2. " and "3. ". Write in ${language}.${termsRule(language)} No heading, nothing before or after the three lines. Do not invent numbers.`;
 }
 /* The three lines without their numbering; a model that wrote a paragraph is split into its sentences. */
 function briefLines(text){
  const lines=String(text||'').split(/\r?\n/).map(l=>clean(l.replace(/^\s*(?:[-*•]|\(?\d{1,2}[.)]|[①②③])\s*/,''))).filter(Boolean);
  if(lines.length>=2)return lines.slice(0,3);
  const parts=clean(text).split(/(?<=[.!?。])\s+/).filter(Boolean);
  return parts.slice(0,3);
 }
 /* The keyword lines as [{term, text}]: "**term** — text", "- term: text" and "term - text" are all read. */
 function parseKeywords(text){
  const out=[],seen=new Set();
  for(const raw of String(text||'').split(/\r?\n/)){
   const line=raw.replace(/^\s*(?:[-*•]|\d{1,2}[.)])\s+/,'').trim();if(!line)continue;
   const m=/^\*\*(.+?)\*\*\s*[:—–-]?\s*(.+)$/.exec(line)||/^(.{2,80}?)\s+[—–]\s+(.+)$/.exec(line)||/^([^:]{2,80}):\s+(.+)$/.exec(line)||/^(.{2,60}?)\s+-\s+(.+)$/.exec(line);
   if(!m)continue;
   const term=clean(m[1]).replace(/^\*+|\*+$/g,''),say=clean(m[2]),key=term.toLowerCase();
   if(!term||!say||seen.has(key))continue;
   seen.add(key);out.push({term:term.slice(0,80),text:say.slice(0,500)});
  }
  return out.slice(0,14);
 }

 /* ---- quiz ------------------------------------------------------------------ */
 const QUIZ_COUNTS=[3,5,10];
 const QUIZ_LEVELS={
  easy:{label:'쉬움',ask:'Test what the paper says: its question, its approach and its main findings. A reader who followed the abstract and the main text should get them right.'},
  mid:{label:'보통',ask:'Test understanding: why a method was chosen, what a result shows, how one finding leads to the next.'},
  hard:{label:'어려움',ask:'Test reasoning: what a result does and does not show, what a control rules out, what would change the conclusion. The wrong choices are plausible misreadings.'}
 };
 function quizPrompt({count=5,level='mid',language='Korean'}={}){
  const n=Math.max(1,Math.min(12,Math.round(Number(count)||5))),l=QUIZ_LEVELS[level]||QUIZ_LEVELS.mid;
  return `You write a short quiz that checks whether a reader understood ONE paper. Use ONLY the supplied title, abstract and excerpts (each excerpt starts with [Section, p. N]).
Write ${n} multiple-choice questions. ${l.ask}
Each question has exactly 4 choices and exactly one correct choice. Choices are short, of similar length, and none is "all of the above" or "none of the above". Do not ask about authors, journals, dates, funding or reference numbers.
Write in ${language}.${termsRule(language)}
Answer with ONLY a JSON array, no code fence and no other text, in exactly this shape:
[{"q":"question","choices":["choice","choice","choice","choice"],"answer":0,"hint":"a nudge that does not give the answer away","why":"why the correct choice is right, ending with (Section, p. N) from the excerpt it comes from"}]
"answer" is the position of the correct choice, 0 to 3. Vary it from question to question.`;
 }
 /* The quiz as [{q, choices[4], answer, hint, why}]. A question without four distinct choices or a usable answer is
    dropped. `shuffle(order)` may return another order of [0,1,2,3]: models put the right answer first more often than chance. */
 function parseQuiz(reply,{count=10,shuffle=null}={}){
  const text=String(reply||''),tryParse=s=>{try{return JSON.parse(s);}catch(_){return undefined;}};
  const fenced=/```(?:json)?\s*([\s\S]*?)```/i.exec(text),from=text.indexOf('['),to=text.lastIndexOf(']');
  let data;
  for(const candidate of [fenced&&fenced[1],text,from>=0&&to>from?text.slice(from,to+1):null]){if(!candidate)continue;data=tryParse(candidate.trim());if(data!==undefined)break;}
  if(data&&!Array.isArray(data)&&Array.isArray(data.questions))data=data.questions;
  if(!Array.isArray(data))return [];
  const out=[];
  for(const raw of data){
   if(!raw||typeof raw!=='object')continue;
   const q=clean(raw.q||raw.question),list=raw.choices||raw.options;
   let choices=Array.isArray(list)?list.map(c=>clean(typeof c==='string'||typeof c==='number'?c:c&&c.text).replace(/^[A-Da-d1-4][.)]\s+/,'')):[];
   let answer=raw.answer??raw.correct??raw.correctIndex;
   if(typeof answer==='string'){const s=answer.trim();answer=/^[A-Da-d]$/.test(s)?s.toUpperCase().charCodeAt(0)-65:/^\d+$/.test(s)?Number(s):choices.indexOf(clean(s));}
   answer=Number(answer);
   if(!q||choices.length!==4||choices.some(c=>!c)||new Set(choices.map(c=>c.toLowerCase())).size!==4||!Number.isInteger(answer)||answer<0||answer>3)continue;
   if(typeof shuffle==='function'){
    const order=shuffle([0,1,2,3]);
    if(Array.isArray(order)&&order.length===4&&[0,1,2,3].every(i=>order.includes(i))){choices=order.map(i=>choices[i]);answer=order.indexOf(answer);}
   }
   out.push({q:q.slice(0,600),choices:choices.map(c=>c.slice(0,300)),answer,hint:clean(raw.hint).slice(0,400),why:clean(raw.why||raw.explanation).slice(0,900)});
   if(out.length>=count)break;
  }
  return out;
 }
 /* How a finished quiz went: {right, total, percent}. `picked` holds the chosen position for each question. */
 function quizScore(questions,picked){
  const total=(questions||[]).length;let right=0;
  (questions||[]).forEach((q,i)=>{if(picked&&Number(picked[i])===q.answer)right++;});
  return {right,total,percent:total?Math.round(right/total*100):0};
 }

 /* ---- the PDF's annotations as a list ----------------------------------------
    A row: {key, type, text, comment, color, pageLabel, pageIndex, sortIndex, added, modified, auto, cat}. */
 const MARK_TYPES={highlight:'하이라이트',underline:'밑줄',note:'메모',text:'글상자',image:'영역',ink:'손글씨'};
 function filterMarks(rows,{query='',colors=null,types=null,source='all',commented=false}={}){
  const words=clean(query).toLowerCase().split(' ').filter(Boolean);
  const colorSet=colors&&colors.length?new Set(colors.map(c=>String(c).toLowerCase())):null,typeSet=types&&types.length?new Set(types):null;
  return (rows||[]).filter(r=>{
   if(typeSet&&!typeSet.has(r.type))return false;
   if(colorSet&&!colorSet.has(String(r.color||'').toLowerCase()))return false;
   if(source==='auto'&&!r.auto||source==='own'&&r.auto)return false;
   if(commented&&!clean(r.comment)&&r.type!=='note'&&r.type!=='text')return false;
   if(!words.length)return true;
   const hay=(r.text+' '+r.comment+' p.'+r.pageLabel+' '+r.pageLabel).toLowerCase();
   return words.every(w=>hay.includes(w));
  });
 }
 /* 'doc': the order of the paper (Zotero's own order key); 'new' and 'old': by when the annotation was made. */
 function sortMarks(rows,mode='doc'){
  const list=(rows||[]).slice(),text=(a,b)=>a<b?-1:a>b?1:0;
  if(mode==='new')return list.sort((a,b)=>text(String(b.added||''),String(a.added||''))||text(String(a.sortIndex),String(b.sortIndex)));
  if(mode==='old')return list.sort((a,b)=>text(String(a.added||''),String(b.added||''))||text(String(a.sortIndex),String(b.sortIndex)));
  return list.sort((a,b)=>text(String(a.sortIndex||''),String(b.sortIndex||''))||text(String(a.added||''),String(b.added||'')));
 }
 const pageOfRow=r=>clean(r.pageLabel)||(Number.isInteger(r.pageIndex)?String(r.pageIndex+1):'');
 /* One line per annotation, the text as a quotation and the comment under it. `label(row)` may name its type or category. */
 function marksMarkdown(rows,{title='',label=null}={}){
  const out=[];if(clean(title))out.push('# '+clean(title),'');
  for(const r of rows||[]){
   const page=pageOfRow(r),name=typeof label==='function'?clean(label(r)):'',text=clean(r.text),comment=String(r.comment||'').trim();
   const tail=[name,page?'p. '+page:''].filter(Boolean).join(', ');
   if(text)out.push('> '+text+(tail?' ('+tail+')':''));else out.push('- '+(tail||'—'));
   if(comment)out.push('',...comment.split(/\r?\n/).map(l=>l.trim()).filter(Boolean));
   out.push('');
  }
  return out.join('\n').replace(/\n{3,}/g,'\n\n').trim()+'\n';
 }
 /* The same as one list item per annotation, for a Zotero note or the reading note: “text” (label, p. N) — comment. */
 function marksList(rows,{label=null}={}){
  const out=[];
  for(const r of rows||[]){
   const page=pageOfRow(r),name=typeof label==='function'?clean(label(r)):'',text=clean(r.text),comment=clean(r.comment);
   const tail=[name,page?'p. '+page:''].filter(Boolean).join(', ');
   const line=[text?'“'+text+'”':'',tail?'('+tail+')':''].filter(Boolean).join(' ')+(comment?' — '+comment:'');
   if(line)out.push('- '+line);
  }
  return out.join('\n')+(out.length?'\n':'');
 }
 /* RFC 4180, and a cell that a spreadsheet would run as a formula starts with an apostrophe instead. */
 const csvCell=value=>{let s=String(value==null?'':value);if(/^[=+\-@\t\r]/.test(s))s="'"+s;return /[",\r\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;};
 function marksCSV(rows,{label=null}={}){
  const lines=[['page','type','label','color','text','comment','added'].join(',')];
  for(const r of rows||[])lines.push([pageOfRow(r),r.type||'',typeof label==='function'?clean(label(r)):'',r.color||'',clean(r.text),String(r.comment||'').trim(),r.added||''].map(csvCell).join(','));
  return lines.join('\r\n')+'\r\n';
 }

 /* ---- explanations kept with the paper ----------------------------------------
    A record: {id, kind, page, text, from, position, top, thread:[{role, content, auto, kind, by, model, source, at}], at}. */
 const EXPLAIN_MAX=150,EXPLAIN_TURN=12000;
 const turnOf=m=>({role:m.role==='user'?'user':'assistant',content:String(m.content||'').slice(0,EXPLAIN_TURN),auto:m.auto?true:undefined,kind:m.kind||undefined,by:m.by||undefined,model:m.model||undefined,source:m.source||undefined,at:Number(m.at)||undefined,
  // An infographic keeps its card, so the 설명 tab opens it again as a card (read again by infographic.js parse).
  graphic:m.kind==='infographic'&&m.graphic&&typeof m.graphic==='object'?JSON.parse(JSON.stringify(m.graphic)):undefined});
 /* The card's thread as it is kept: finished turns only, nothing that failed. null when there is no answer yet. */
 /* A figure, a table or an equation explained from the hover bar (kind 'figure') keeps its label ("Fig. 2")
    and which of the three it was, so the 설명 tab can name it and open it again as what it was. */
 function explanationOf({id,kind,passage=null,image=null,figure=null,thread=[],at=0}={}){
  const turns=(thread||[]).filter(m=>m&&!m.streaming&&!m.error&&clean(m.content)).map(turnOf);
  if(!turns.some(m=>m.role==='assistant'))return null;
  const source=passage&&passage.text?passage:image;
  const position=source&&source.position?JSON.parse(JSON.stringify(source.position)):null;
  const fig=String(kind)==='figure'&&figure?figure:null;
  return {id:String(id||''),kind:String(kind||'explain'),page:Number(source&&source.page)||0,text:passage&&passage.text?String(passage.text).slice(0,4000):'',position,top:image?Number(image.top)||0:undefined,
   label:fig&&clean(fig.label)?clean(fig.label).slice(0,80):undefined,figureKind:fig?(['figure','table','equation'].includes(fig.kind)?fig.kind:'figure'):undefined,
   // Words of the panel (an answer, the summary) stand on no page of the paper: `from` says where they were.
   from:passage&&passage.from||undefined,color:passage&&passage.color||undefined,sortIndex:passage&&passage.sortIndex||undefined,thread:turns.slice(-24),at:Number(at)||0};
 }
 /* The list with this record in it, newest first; one record per id, and no more than `max`. */
 function keepExplanation(list,record,{max=EXPLAIN_MAX}={}){
  const rest=(Array.isArray(list)?list:[]).filter(r=>r&&r.id!==record.id);
  return [record,...rest].slice(0,Math.max(1,max));
 }
 function filterExplanations(list,{query='',kind='all'}={}){
  const words=clean(query).toLowerCase().split(' ').filter(Boolean);
  return (Array.isArray(list)?list:[]).filter(r=>{
   if(!r)return false;
   // A figure is a picture, like a region drawn by hand: both are under 영역.
   const picture=r.kind==='region'||r.kind==='figure';
   if(kind==='text'&&picture||kind==='region'&&!picture)return false;
   if(!words.length)return true;
   const hay=((r.label||'')+' '+r.text+' '+(r.thread||[]).map(m=>m.content).join(' ')+' p.'+r.page).toLowerCase();
   return words.every(w=>hay.includes(w));
  });
 }
 function explanationsMarkdown(list,{title='',region='고른 영역'}={}){
  const out=[];if(clean(title))out.push('# '+clean(title),'');
  for(const r of list||[]){
   out.push('## '+(r.text?'“'+clean(r.text).slice(0,200)+(r.text.length>200?'…':'')+'”':clean(r.label)||region)+(r.page?' (p. '+r.page+')':''),'',threadText(r.thread),'');
  }
  return out.join('\n').replace(/\n{3,}/g,'\n\n').trim()+'\n';
 }
 /* A kept thread as text: the answers, and before each the question the reader typed (the standing one is not shown). */
 function threadText(thread){
  const out=[];
  for(const m of thread||[]){if(m.role==='user'){if(!m.auto)out.push('**Q.** '+clean(m.content),'');}else out.push(String(m.content||'').trim(),'');}
  return out.join('\n').replace(/\n{3,}/g,'\n\n').trim();
 }

 /* ---- cited papers -------------------------------------------------------------
    What Crossref says of a work, as the citation card shows it. */
 function crossrefWork(message){
  if(!message||typeof message!=='object')return null;
  const first=v=>Array.isArray(v)?clean(v[0]):clean(v);
  const title=first(message.title);if(!title)return null;
  const authors=(Array.isArray(message.author)?message.author:[]).map(a=>clean([a&&a.given,a&&a.family].filter(Boolean).join(' ')||a&&a.name)).filter(Boolean);
  const date=message.issued||message.published||message['published-print']||message['published-online']||{};
  const year=Number(date['date-parts']&&date['date-parts'][0]&&date['date-parts'][0][0])||null;
  const abstract=clean(String(message.abstract||'').replace(/<[^>]+>/g,' ')).replace(/^abstract\s*[:.]?\s*/i,'');
  const doi=clean(message.DOI).toLowerCase();
  return {title:title.slice(0,400),authors:authors.slice(0,40),year,venue:first(message['container-title']).slice(0,200),cited:Number.isFinite(Number(message['is-referenced-by-count']))?Number(message['is-referenced-by-count']):null,
   doi,abstract:abstract.slice(0,3000),type:clean(message.type)};
 }
 const tokens=text=>clean(text).toLowerCase().replace(/[^\p{L}\p{N}\s]/gu,' ').split(/\s+/).filter(w=>w.length>2);
 /* Whether a work found by a free-text search is the one a reference names: most of the title's words are in the
    reference, and the year agrees when the reference gives one. A wrong match is worse than none. */
 function sameWork(referenceText,work){
  if(!work||!work.title)return false;
  const ref=new Set(tokens(referenceText)),title=tokens(work.title);
  if(title.length<3)return false;
  const hit=title.filter(w=>ref.has(w)).length/title.length;
  const years=(String(referenceText).match(/\b(?:19|20)\d{2}\b/g)||[]).map(Number);
  if(work.year&&years.length&&!years.some(y=>Math.abs(y-work.year)<=1))return false;
  return hit>=0.8;
 }
 function authorLine(authors,{max=3,more=n=>'+'+n}={}){
  const list=(authors||[]).map(clean).filter(Boolean);
  return list.length>max?list.slice(0,max).join(', ')+' '+more(list.length-max):list.join(', ');
 }
 /* Why this paper cites a reference: asked with the sentences that cite it and nothing else of the paper. */
 function citePrompt(language='Korean'){
  return `You explain why ONE paper cites ONE of its references. You are given the reference as the paper lists it (and, when known, its title, year and abstract) and every sentence of the paper that cites it, each starting with its page.
In 2 to 4 sentences say what the paper takes from this reference: a method it uses, a result it builds on or compares with, a claim it supports or disputes, or background. Say so when the sentences only mention it in passing. End each point with the page it comes from as (p. N).
Use ONLY what is supplied. Do not describe the reference beyond what the citing sentences and the supplied abstract say. Write in ${language}.${termsRule(language)} No heading, no preamble.`;
 }
 function citeInput({reference='',work=null,sentences=[],title=''}={}){
  const out=[];
  if(clean(title))out.push('PAPER: '+clean(title).slice(0,300));
  out.push('REFERENCE: '+clean(reference).slice(0,1200));
  if(work&&work.title)out.push('REFERENCE TITLE: '+clean(work.title)+(work.year?' ('+work.year+')':''));
  if(work&&work.abstract)out.push('REFERENCE ABSTRACT: '+clean(work.abstract).slice(0,1800));
  out.push('','CITING SENTENCES:');
  let room=9000;
  for(const s of sentences||[]){
   const line='[p. '+(s.page||'?')+(s.section?', '+clean(s.section).slice(0,60):'')+'] '+clean(s.text).slice(0,700);
   if(line.length>room)break;
   out.push(line);room-=line.length;
  }
  return out.join('\n');
 }

 const api={HIGHLIGHT_BUDGET,CATEGORIES,CATEGORY_IDS,categoryOf,DENSITY,linesOnFirstPage,pdfRects,sortIndex,placeOf,highlightInput,highlightPrompt,parseHighlights,
  BRIEF,briefPrompt,briefLines,parseKeywords,QUIZ_COUNTS,QUIZ_LEVELS,quizPrompt,parseQuiz,quizScore,
  MARK_TYPES,filterMarks,sortMarks,marksMarkdown,marksList,marksCSV,csvCell,EXPLAIN_MAX,explanationOf,keepExplanation,filterExplanations,explanationsMarkdown,threadText,
  crossrefWork,sameWork,authorLine,citePrompt,citeInput};
 if(typeof module==='object'&&module.exports)module.exports=api;
 root.CustomStylePaperStudy=api;
})(typeof globalThis!=='undefined'?globalThis:this);

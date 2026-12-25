/* Zotero's own map of a PDF, read for the reader panel.

   Zotero 10 builds a "structured document text" for every PDF it opens in its reader: each paragraph, heading,
   list, figure, table, equation and caption is a block with its rectangles on the page (`anchor.pageRects`,
   [page, x1, y1, x2, y2] in PDF user space with y up), each text run carries its line rectangles
   (`anchor.textMap`, entries [flags, page, x1, y1, x2, y2, ...advances]), a paragraph that goes on in the next
   column or page is linked to its continuation (`nextPart` / `previousPart`), and the runs of an in-text
   citation point at the items of the reference list (`refs`, paths such as [126, 3]) whose `backRefs` point back.

   This module reads that structure into the three things the reader needs:
   - figures: the image, table and equation blocks a pointer can rest on, each with its caption and label, so a
     figure is explained without anyone drawing a box around it;
   - citations: what an in-text citation points at, and the sentence that cites it, so a click on [12] can say
     what the paper takes from reference 12;
   - translation units: the text blocks a layout translation covers, a paragraph split over two columns kept as
     one text and its translation shared back out over the columns.

   Pure: no DOM, no Zotero, no network. The side effects are the readers': reader-assist.js loads the structure
   and wires the panel, figure-hover.js draws on the page, layout-translate.js lays the translation over the split
   view, and cite-card.js opens the citation card. */
(function(root){
 'use strict';
 const clean=text=>String(text==null?'':text).replace(/\s+/g,' ').trim();
 const num=v=>typeof v==='number'&&Number.isFinite(v);
 const isRect4=r=>Array.isArray(r)&&r.length>=4&&r.slice(0,4).every(num);
 const isRect5=r=>Array.isArray(r)&&r.length>=5&&r.slice(0,5).every(num);
 const content=structure=>Array.isArray(structure&&structure.content)?structure.content:[];
 const keyOf=ref=>Array.isArray(ref)?ref.join('.'):'';

 /* ---- reading the structure ---------------------------------------------- */
 // A node's plain text, the way Zotero reads it: a block of runs is the runs joined; a block of blocks (a list,
 // a table) is its child blocks, one per line.
 function textOf(node){
  if(!node||typeof node!=='object')return '';
  if(typeof node.text==='string')return node.text;
  const children=Array.isArray(node.content)?node.content:[];
  if(!children.some(child=>child&&typeof child.text!=='string'))return children.map(child=>child&&typeof child.text==='string'?child.text:'').join('');
  return children.filter(child=>child&&typeof child.text!=='string').map(textOf).filter(Boolean).join('\n');
 }
 function nodeAt(structure,ref){
  if(!Array.isArray(ref)||!ref.length)return null;
  let node={content:content(structure)};
  for(const index of ref){
   if(!Number.isInteger(index)||!Array.isArray(node&&node.content))return null;
   node=node.content[index];
   if(!node||typeof node!=='object')return null;
  }
  return node;
 }
 // A block's rectangles, each [page, x1, y1, x2, y2] with x1 < x2 and y1 < y2.
 function rectsOf(node){
  const list=node&&node.anchor&&Array.isArray(node.anchor.pageRects)?node.anchor.pageRects:[];
  return list.filter(isRect5).map(r=>[r[0],Math.min(r[1],r[3]),Math.min(r[2],r[4]),Math.max(r[1],r[3]),Math.max(r[2],r[4])]);
 }
 // A text run's line rectangles, each [page, x1, y1, x2, y2].
 function runLines(run){
  let parsed=[];
  try{parsed=JSON.parse(run&&run.anchor&&run.anchor.textMap||'[]');}catch(error){parsed=[];}
  if(!Array.isArray(parsed))return [];
  return parsed.filter(e=>Array.isArray(e)&&e.length>=6&&e.slice(1,6).every(num)).map(e=>[e[1],Math.min(e[2],e[4]),Math.min(e[3],e[5]),Math.max(e[2],e[4]),Math.max(e[3],e[5])]);
 }
 // Rectangles merged per page: Map page → [x1, y1, x2, y2].
 function unionByPage(rects){
  const byPage=new Map();
  for(const r of rects||[]){
   if(!isRect5(r))continue;
   const have=byPage.get(r[0]);
   if(have){have[0]=Math.min(have[0],r[1]);have[1]=Math.min(have[1],r[2]);have[2]=Math.max(have[2],r[3]);have[3]=Math.max(have[3],r[4]);}
   else byPage.set(r[0],[r[1],r[2],r[3],r[4]]);
  }
  return byPage;
 }
 const contains=(rect,x,y,pad=0)=>isRect4(rect)&&x>=rect[0]-pad&&x<=rect[2]+pad&&y>=rect[1]-pad&&y<=rect[3]+pad;
 const area=rect=>isRect4(rect)?Math.max(0,rect[2]-rect[0])*Math.max(0,rect[3]-rect[1]):0;
 function pageView(structure,page){
  const pages=structure&&structure.catalog&&Array.isArray(structure.catalog.pages)?structure.catalog.pages:[];
  const p=pages[page];
  if(!p||!isRect4(p.viewRect))return null;
  const rotation=num(p.rotation)?((p.rotation%360)+360)%360:0;
  return {viewRect:p.viewRect.slice(0,4),rotation,label:p.label==null?String(page+1):String(p.label)};
 }
 function pageCount(structure){
  const pages=structure&&structure.catalog&&Array.isArray(structure.catalog.pages)?structure.catalog.pages:null;
  if(pages)return pages.length;
  let max=-1;for(const b of content(structure))for(const r of rectsOf(b))max=Math.max(max,r[0]);
  return max+1;
 }
 // The heading a block sits under: the nearest heading before it.
 function sectionOf(structure,index){
  const blocks=content(structure);
  for(let i=Math.min(index,blocks.length-1);i>=0;i--){
   const b=blocks[i];
   if(b&&b.type==='heading'&&b.flowClass!=='excluded'){const t=clean(textOf(b));if(t)return t.slice(0,120);}
  }
  return '';
 }

 /* ---- figures ------------------------------------------------------------- */
 const FIGURE_KINDS={image:'figure',table:'table',math:'equation'};
 const CAPTION_LABEL=/^\s*((?:supplementary\s+|extended\s+data\s+)?(?:fig(?:ure)?s?|table|tab|scheme|chart|plate|algorithm|그림|표)\s*\.?\s*(?:S\s*)?(?:[0-9]+|[IVX]+)[A-Za-z]?)(?=[\s.:|)]|$)/i;
 function captionLabel(text){
  const m=CAPTION_LABEL.exec(String(text||''));
  return m?clean(m[1]):'';
 }
 // Where a caption's label ends ("Fig. 1" of "Fig. 1 | …"), with the sign after it; 0 for a caption without one.
 function captionLabelEnd(text){
  const s=String(text||''),m=CAPTION_LABEL.exec(s);if(!m)return 0;
  const sign=/^\s*[|.:\uff1a\uff5c]/.exec(s.slice(m[0].length));
  return m[0].length+(sign?sign[0].length:0);
 }
 // Whether a block's words are a figure's or a table's caption. "Figure 2 shows the set-up" is a sentence of the body, which Zotero takes for a caption now and then.
 const SAYS_OF=/^\s*(?:\([a-z](?:\s*[-\u2013,&]\s*[a-z])*\)\s*)?(?:also\s+|further\s+|clearly\s+)?(?:shows?|showed|presents?|illustrates?|explores?|describes?|depicts?|displays?|demonstrates?|compares?|gives?|plots?|summari[sz]es|reports|provides|indicates|reveals|lists|is|are|was|were|can|has|have)\b/;
 function isCaption(text){
  const s=String(text||''),m=CAPTION_LABEL.exec(s);
  return !!m&&!SAYS_OF.test(s.slice(m[0].length));
 }
 /* A caption's words that go on in the blocks after it. Zotero takes a caption's first line for the caption and the lines
    below it for a paragraph (or a caption without a label) now and then. They go on with a labelled caption whose words
    have no end yet: right below its last line, at the distance of the lines, in the same size. A paragraph of the body
    stands further off. The parts that go on, in order, as chainOf gives them. */
 const CAPTION_END=/[.!?\u2026\u3002\uff0e\uff01\uff1f]["'\u201d\u2019)\]]*(?:\s*\d{1,3})?$/,CAPTION_REST=4;
 function goesOnBelow(a,b){
  const text=clean(textOf(a)),next=clean(textOf(b)),ra=rectsOf(a).pop(),rb=rectsOf(b)[0];
  if(!text||!next||!ra||!rb||ra[0]!==rb[0]||captionLabel(next))return false;
  const bare=captionLabelEnd(text)>=text.length;
  if(!bare&&CAPTION_END.test(text))return false;
  const sa=lineHeightOf(a),sb=lineHeightOf(b);
  if(!(sa>0&&sb>0)||Math.abs(sa-sb)>0.08*sa)return false;
  const A=shapeOf(lineEntries(a),ra),B=shapeOf(lineEntries(b),rb),pitch=B.pitch||A.pitch;
  const step=ra[2]-rb[4]+((A.glyph||sa)+(B.glyph||sb))/2,wa=ra[3]-ra[1],wb=rb[3]-rb[1],shift=rb[1]-ra[1];
  // Words that open no sentence go on as close as the lines stand, or closer; so does the title under a label on a line of its own.
  const opens=/^[\p{Ll}\d(\[]/u.test(next),title=bare&&b.type==='caption';
  if(step<1.02*sa||step>(pitch>0?1.12*pitch:opens?3*sa:title?1.8*sa:0))return false;
  if(opens)return Math.abs(shift)<=0.25*Math.max(wa,wb);
  // Others do as the lines of one block: from the same edge, after a full line or such a label, which may stand over the middle.
  if(step<0.88*pitch)return false;
  return Math.abs(shift)<=3?bare?title:wa>=0.85*wb:title&&Math.abs(shift+(wb-wa)/2)<=4;
 }
 function captionRest(structure,chain){
  const blocks=content(structure),out=[];let last=chain[chain.length-1];
  if(!last||!captionLabel(clean(textOf(chain[0].node))))return out;
  for(let k=0;k<CAPTION_REST;k++){
   const i=last.ref[0]+1,b=blocks[i];
   if(!b||b.flowClass==='excluded'||b.reference||(b.type!=='paragraph'&&b.type!=='caption')||Array.isArray(b.previousPart)||!goesOnBelow(last.node,b))break;
   const more=chainOf(structure,[i]);
   out.push(...more);last=more[more.length-1];
  }
  return out;
 }
 // A caption's words, with those that go on from it.
 function captionWords(structure,index){
  const chain=chainOf(structure,[index]);let text='';
  for(const part of chain.concat(captionRest(structure,chain)))text=joinParts(text,clean(textOf(part.node)));
  return clean(text);
 }
 function equationLabel(text){
  const m=/\(\s*([0-9]+[a-z]?|[A-Z][0-9]+)\s*\)\s*$/.exec(clean(text));
  return m?'('+m[1]+')':'';
 }
 /* The caption of a figure: a caption block a few blocks away on the same page, the labelled one first ("Fig. 1."
    beats a stray panel letter "B"), the one after a figure and the one before a table preferred, as papers lay
    them out. */
 function captionFor(structure,blocks,index,page,kind){
  const order=kind==='table'?[-1,1,-2,2,-3,3]:[1,-1,2,-2,3,-3];
  let fallback=null;
  for(const d of order){
   const j=index+d,b=blocks[j];
   if(!b||b.type!=='caption'||b.flowClass==='excluded')continue;
   if(!rectsOf(b).some(r=>r[0]===page))continue;
   const text=clean(textOf(b));
   if(!text)continue;
   if(captionLabel(text))return {index:j,text:captionWords(structure,j)};
   if(!fallback&&text.length>=12)fallback={index:j,text};
  }
  return fallback;
 }
 /* The region of a figure Zotero found only the caption of. Many publishers' PDFs come out of Zotero's extraction
    with a caption ("Fig. 2 | ...") and no figure block: the picture is the empty stretch next to the caption that
    no paragraph of the page reaches into. A figure is looked for above its caption first and a table below, then
    the other side; the stretch is as wide as the caption's column, or the whole text width when the other column
    is empty there too (a full-width figure over a one-column caption). */
 function inferRegion(structure,blocks,page,cap,kind,skip){
  const view=pageView(structure,page);
  const V=view?view.viewRect:null;
  const rects=[],edges=[];
  blocks.forEach((b,i)=>{
   if(!b||skip.has(i))return;
   for(const r of rectsOf(b))if(r[0]===page)(b.flowClass==='excluded'?edges:rects).push(r.slice(1));
  });
  if(!rects.length&&!V)return null;
  const H=V?V[3]-V[1]:0;
  let left=Infinity,right=-Infinity;
  for(const r of rects){left=Math.min(left,r[0]);right=Math.max(right,r[2]);}
  left=Math.min(left,cap[0]);right=Math.max(right,cap[2]);
  // The running head and foot bound the picture; without them, a margin of the page.
  let ceiling=V?V[3]-30:Math.max(...rects.map(r=>r[3]),cap[3]);
  let floor=V?V[1]+30:Math.min(...rects.map(r=>r[1]),cap[1]);
  if(V)for(const r of edges){
   if(r[1]>V[1]+H*0.88)ceiling=Math.min(ceiling,r[1]);
   if(r[3]<V[1]+H*0.12)floor=Math.max(floor,r[3]);
  }
  const overlaps=(r,x1,x2)=>r[0]<x2-2&&r[2]>x1+2;
  // Text that reaches above the caption (or below it) closes the stretch there, a column running past it included.
  const above=(x1,x2)=>{let top=ceiling;for(const r of rects)if(r[3]>cap[3]+1&&overlaps(r,x1,x2))top=Math.min(top,Math.max(r[1],cap[3]));return top;};
  const below=(x1,x2)=>{let bottom=floor;for(const r of rects)if(r[1]<cap[1]-1&&overlaps(r,x1,x2))bottom=Math.max(bottom,Math.min(r[3],cap[1]));return bottom;};
  const tryAbove=()=>{
   let x1=cap[0],x2=cap[2],top=above(x1,x2);
   const wide=above(left,right);
   if(wide-cap[3]>=0.8*(top-cap[3])){x1=left;x2=right;top=wide;}
   const r=[x1,cap[3]+2,x2,top-2];
   return r[3]-r[1]>=40&&r[2]-r[0]>=60?r:null;
  };
  const tryBelow=()=>{
   let x1=cap[0],x2=cap[2],bottom=below(x1,x2);
   const wide=below(left,right);
   if(cap[1]-wide>=0.8*(cap[1]-bottom)){x1=left;x2=right;bottom=wide;}
   const r=[x1,bottom+2,x2,cap[1]-2];
   return r[3]-r[1]>=30&&r[2]-r[0]>=60?r:null;
  };
  return kind==='table'?(tryBelow()||tryAbove()):(tryAbove()||tryBelow());
 }
 /* Every figure, table and equation, one entry per page it is on. Tiny images (a logo, an icon in a running
    head) are not figures; an equation may be a single line. A labelled caption with no figure block of its own
    gets its region inferred (`inferred: true`). */
 function figures(structure,{minSide=24,minEquationHeight=6}={}){
  const blocks=content(structure),out=[];
  blocks.forEach((b,i)=>{
   const kind=b&&FIGURE_KINDS[b.type];
   if(!kind||b.flowClass==='excluded')return;
   for(const [page,rect] of unionByPage(rectsOf(b))){
    const w=rect[2]-rect[0],h=rect[3]-rect[1];
    if(kind==='equation'?(w<minSide||h<minEquationHeight):(w<minSide||h<minSide))continue;
    const caption=kind==='equation'?null:captionFor(structure,blocks,i,page,kind);
    const inner=clean(textOf(b));
    const label=kind==='equation'?equationLabel(inner):(caption?captionLabel(caption.text):'');
    const mentions=(caption&&Array.isArray(blocks[caption.index].backRefs)?blocks[caption.index].backRefs:Array.isArray(b.backRefs)?b.backRefs:[]).filter(Array.isArray);
    out.push({key:i+'@'+page,index:i,kind,page,rect,label,caption:caption?caption.text.slice(0,1500):'',captionIndex:caption?caption.index:null,text:inner.slice(0,2000),mentions,section:sectionOf(structure,i)});
   }
  });
  const paired=new Set(out.map(f=>f.captionIndex).filter(i=>i!=null));
  blocks.forEach((b,i)=>{
   if(!b||b.type!=='caption'||b.flowClass==='excluded'||paired.has(i))return;
   let text=clean(textOf(b));
   const label=captionLabel(text);
   if(!label)return;
   // A caption goes on in the lines right below it, or in the next column: the next caption block without a label of its own.
   const skip=new Set([i]),chain=[{ref:[i],node:b}];
   for(const part of captionRest(structure,chain)){skip.add(part.ref[0]);text=joinParts(text,clean(textOf(part.node)));}
   for(let j=Math.max(...skip)+1,end=j+1;j<blocks.length&&j<=end;j++){
    const n=blocks[j];
    if(!n||n.type!=='caption'||captionLabel(textOf(n)))break;
    skip.add(j);text=joinParts(text,clean(textOf(n)));
   }
   const kind=/^(?:supplementary\s+|extended\s+data\s+)?(?:table|tab|표)/i.test(label)?'table':'figure';
   const capByPage=unionByPage([].concat(...[...skip].map(j=>rectsOf(blocks[j]))));
   const first=[...capByPage.keys()].sort((a,c)=>a-c)[0];
   if(first==null)return;
   const own=(skip.size>1&&captionRest(structure,chain).length?capByPage:unionByPage(rectsOf(b))).get(first)||capByPage.get(first);
   const rect=inferRegion(structure,blocks,first,own,kind,skip);
   if(!rect)return;
   const mentions=(Array.isArray(b.backRefs)?b.backRefs:[]).filter(Array.isArray);
   out.push({key:'c'+i+'@'+first,index:i,kind,page:first,rect,label,caption:text.slice(0,1500),captionIndex:i,text:'',mentions,section:sectionOf(structure,i),inferred:true});
  });
  return out.sort((a,c)=>a.page-c.page||c.rect[3]-a.rect[3]);
 }
 // The figure under a point: the smallest one whose rectangle holds it.
 function figureAt(list,page,x,y,{pad=2}={}){
  let best=null;
  for(const f of list||[]){
   if(f.page!==page||!contains(f.rect,x,y,pad))continue;
   if(!best||area(f.rect)<area(best.rect))best=f;
  }
  return best;
 }
 // The sentences of the paper that mention a figure, from the caption's back references.
 function figureMentions(structure,figure,{max=4}={}){
  const out=[],seen=new Set();
  for(const ref of figure&&figure.mentions||[]){
   const blockIndex=ref[0];
   if(!Number.isInteger(blockIndex)||seen.has(keyOf(ref)))continue;
   seen.add(keyOf(ref));
   const ctx=contextOfRun(structure,ref,{needle:(figure.label||'').replace(/\s*\d.*$/,'')});
   if(ctx&&ctx.sentence&&!out.some(s=>s.text===ctx.sentence))out.push({text:ctx.sentence,page:ctx.page,section:ctx.section});
   if(out.length>=max)break;
  }
  return out;
 }

 /* ---- sentences ----------------------------------------------------------- */
 // Abbreviations a sentence does not end at: "et al.", "Fig. 2", "Eq. (3)", "e.g.", initials.
 const ABBREVIATION=/(?:\b(?:al|fig|figs|eq|eqs|ref|refs|no|nos|vs|cf|ca|approx|etc|resp|sec|secs|tab|suppl|vol|pp|dr|prof|mr|ms|mrs|st|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\.|\b(?:e\.g|i\.e)\.|(?:^|[\s(])[A-Z]\.)$/i;
 function sentences(text){
  const s=String(text||''),out=[];
  const re=/[.!?。！？]+["'”’)\]]*\s+(?=["'“‘(\[]?[A-Z0-9\u3131-\uD79D\u4E00-\u9FFF])/g;
  let start=0,m;
  while((m=re.exec(s))){
   const end=m.index+m[0].length;
   const head=s.slice(start,m.index+1).replace(/["'”’)\]]+$/,'');
   if(ABBREVIATION.test(head))continue;
   const piece=s.slice(start,end);
   if(piece.trim())out.push({start,end,text:clean(piece)});
   start=end;
  }
  if(start<s.length&&s.slice(start).trim())out.push({start,end:s.length,text:clean(s.slice(start))});
  return out;
 }
 /* A block flattened into its text and the span each run covers, so a run (a citation marker) can be found in
    the text and the sentence around it cut out. A nested block (a list item) is a line of its own. */
 function flatten(node,path){
  const runs=[];let text='';
  (function walk(n,p){
   if(!n||typeof n!=='object')return;
   if(typeof n.text==='string'){runs.push({path:p,start:text.length,end:text.length+n.text.length,run:n});text+=n.text;return;}
   const children=Array.isArray(n.content)?n.content:[];
   const nested=children.some(child=>child&&typeof child.text!=='string');
   children.forEach((child,i)=>{
    if(nested&&child&&typeof child.text==='string')return;
    if(nested&&text&&!text.endsWith('\n'))text+='\n';
    walk(child,p.concat(i));
   });
  })(node,path||[]);
  return {text,runs};
 }
 // Where a paragraph's parts meet: a hyphen broken over the gap is closed, two words get a space.
 function joinParts(prev,next){
  if(!prev)return next;
  if(/-$/.test(prev)&&/^[a-z]/.test(next))return prev.slice(0,-1)+next;
  if(/\s$/.test(prev)||/^\s/.test(next))return prev+next;
  if(/[\p{L}\p{N}]$/u.test(prev)&&/^[\p{L}\p{N}]/u.test(next))return prev+' '+next;
  return prev+next;
 }
 // A paragraph's parts in order (itself when it is not split), from the first part.
 function chainOf(structure,ref){
  let start=Array.isArray(ref)?ref.slice():null;
  const seen=new Set();
  while(start){
   const node=nodeAt(structure,start);
   if(!node||seen.has(keyOf(start))||!Array.isArray(node.previousPart))break;
   seen.add(keyOf(start));start=node.previousPart.slice();
  }
  const chain=[];seen.clear();
  let at=start;
  while(at&&!seen.has(keyOf(at))){
   seen.add(keyOf(at));
   const node=nodeAt(structure,at);
   if(!node)break;
   chain.push({ref:at,node});
   at=Array.isArray(node.nextPart)?node.nextPart.slice():null;
  }
  return chain;
 }
 /* The sentence around a run (a citation, a figure mention), with the page it is on and the section it is in.
    `runRef` is a path [block, run, ...] as backRefs give it. The run is placed at `needle` inside it when given
    ("Fig. 1" inside a longer run), else at its first letter or digit: a run that starts with the full stop of the
    sentence before belongs to the sentence after. */
 function contextOfRun(structure,runRef,{needle=''}={}){
  if(!Array.isArray(runRef)||!runRef.length)return null;
  const blockRef=[runRef[0]];
  const chain=chainOf(structure,blockRef);
  if(!chain.length)return null;
  let text='',offset=-1,marker='';
  for(const part of chain){
   const flat=flatten(part.node,part.ref);
   const before=text;
   text=joinParts(text,flat.text);
   const shift=text.length-flat.text.length-before.length;
   if(keyOf(part.ref)===keyOf(blockRef)){
    const want=keyOf(runRef);
    const hit=flat.runs.find(r=>keyOf(r.path)===want)||flat.runs.find(r=>want.startsWith(keyOf(r.path)+'.'));
    if(hit){
     const runText=flat.text.slice(hit.start,hit.end);
     let at=needle?runText.toLowerCase().indexOf(String(needle).toLowerCase()):-1;
     if(at<0){const m=/[\p{L}\p{N}]/u.exec(runText);at=m?m.index:0;}
     offset=before.length+shift+hit.start+at;marker=runText;
    }
   }
  }
  const list=sentences(text);
  let index=list.findIndex(s=>offset>=s.start&&offset<s.end);
  if(index<0)index=offset<0?0:list.length-1;
  const s=list[index];
  const node=nodeAt(structure,blockRef);
  const line=runLines(nodeAt(structure,runRef))[0];
  const page=line?line[0]:(rectsOf(node)[0]||[null])[0];
  return {
   sentence:s?s.text:clean(text).slice(0,600),
   before:index>0?list[index-1].text:'',
   after:index+1<list.length?list[index+1].text:'',
   page:num(page)?page:null,
   section:sectionOf(structure,runRef[0]),
   block:runRef[0],
   marker:clean(marker)
  };
 }

 /* ---- references and citations --------------------------------------------- */
 const refNumber=text=>{const m=/^\s*[[(]?\s*(\d{1,4})\s*[\]).:]?\s/.exec(String(text||''));return m?Number(m[1]):null;};
 const REFERENCES_HEADING=/^(?:\d+\.?\s*)?(?:references?(?:\s+and\s+notes)?|bibliography|literature\s+cited|works\s+cited|cited\s+literature|참\s*고\s*문\s*헌|인\s*용\s*문\s*헌)\b/i;
 // A bibliography entry reads like one: a year, and authors or a venue around it.
 const looksCited=text=>/\b(?:1[89]|20)\d{2}[a-z]?\b/.test(text)&&(/\bet al\b|,|;|doi|arxiv|journal|proc\.|conference|press/i.test(text));
 /* The entries of the reference list: the items of a list Zotero marked as references, and a paragraph marked so
    that sits under a references heading or reads like an entry. Zotero also marks the target of a footnote or an
    affiliation superscript ("Qin1,2" pointing at a paragraph that starts with "1H NMR"): such a target is not a
    reference and its "citations" are not citations. */
 function referenceItems(structure){
  const out=[];
  content(structure).forEach((b,i)=>{
   if(!b)return;
   if(b.type==='list'&&Array.isArray(b.content)){
    b.content.forEach((item,j)=>{
     if(!item||!(item.reference||b.reference))return;
     const text=clean(textOf(item));
     if(text)out.push({ref:[i,j],key:i+'.'+j,text,number:refNumber(text),rects:rectsOf(item),backRefs:(item.backRefs||[]).filter(Array.isArray)});
    });
   }else if(b.reference){
    const text=clean(textOf(b));
    if(text&&(REFERENCES_HEADING.test(sectionOf(structure,i))||looksCited(text)))out.push({ref:[i],key:String(i),text,number:refNumber(text),rects:rectsOf(b),backRefs:(b.backRefs||[]).filter(Array.isArray)});
   }
  });
  return out;
 }
 /* Every in-text citation on the paper's pages: neighbouring runs that point at the same references are one
    citation ("(", "1", "–", "5", ")" is "(1–5)"), with its line rectangles. A run whose targets are not entries of
    the reference list (an affiliation mark, a footnote) is left out. */
 function citations(structure){
  const out=[],known=new Set(referenceItems(structure).map(it=>it.key));
  content(structure).forEach((b,i)=>{
   if(!b||b.reference||b.flowClass==='excluded')return;
   (function walk(n,path){
    if(!n||typeof n!=='object'||n.reference)return;
    const children=Array.isArray(n.content)?n.content:[];
    let group=null;
    children.forEach((child,j)=>{
     const p=path.concat(j);
     if(child&&typeof child.text==='string'){
      const refs=Array.isArray(child.refs)?child.refs.filter(r=>Array.isArray(r)&&r.length&&known.has(keyOf(r))):[];
      const sig=refs.map(keyOf).join('|');
      if(refs.length&&group&&group.sig===sig&&group.last===j-1){group.text+=child.text;group.lines.push(...runLines(child));group.last=j;group.runs.push(keyOf(p));return;}
      if(refs.length){group={sig,refs,text:child.text,lines:runLines(child),path:p,last:j,runs:[keyOf(p)]};out.push(group);return;}
      group=null;return;
     }
     group=null;walk(child,p);
    });
   })(b,[i]);
  });
  return out.map(g=>({key:keyOf(g.path),path:g.path,refs:g.refs,marker:clean(g.text),lines:g.lines,runs:g.runs}));
 }
 /* The numbers a numeric citation names: "(1–5)" is 1 to 5, "[3, 7–9]" is 3, 7, 8, 9. A marker with letters in it (an
    author and year) names no numbers. */
 function markerNumbers(marker){
  const m=String(marker||'').trim();
  if(!m||!/^[\s\[\]()\d,;–—‒−\-]+$/.test(m))return [];
  const out=new Set();
  for(const piece of m.replace(/[\[\]()]/g,'').split(/[,;]/)){
   const r=/^\s*(\d{1,4})\s*(?:[–—‒−\-]\s*(\d{1,4}))?\s*$/.exec(piece);
   if(!r)continue;
   const a=Number(r[1]),b=r[2]?Number(r[2]):a;
   if(b>=a&&b-a<=60)for(let n=a;n<=b;n++)out.add(n);
  }
  return [...out];
 }
 // The citation under a point on a page.
 function citationAt(list,page,x,y,{pad=1.5}={}){
  for(const c of list||[])for(const l of c.lines)if(l[0]===page&&contains(l.slice(1),x,y,pad))return c;
  return null;
 }
 /* What a click on a citation needs: the references it points at, the sentence that cites them, and every other
    sentence of the paper that cites the same references (for the reason). */
 function citationDetail(structure,citation,{maxOther=6}={}){
  if(!citation)return null;
  const items=referenceItems(structure),byKey=new Map(items.map(it=>[it.key,it]));
  let refs=citation.refs.map(r=>byKey.get(keyOf(r))).filter(Boolean);
  // An entry whose back reference lands on this citation belongs to it even when the run's own links miss it.
  const runs=new Set(citation.runs||[keyOf(citation.path)]);
  for(const it of items)if(!refs.includes(it)&&it.backRefs.some(b=>runs.has(keyOf(b))))refs.push(it);
  /* A numbered citation is read by its numbers when the list is numbered: Zotero can link "(1–5)" to entries 2–5,
     and the reader means 1 to 5. */
  const numbers=markerNumbers(citation.marker);
  if(numbers.length){
   const byNumber=items.filter(it=>it.number!=null&&numbers.includes(it.number));
   if(byNumber.length)refs=byNumber.concat(refs.filter(it=>it.number==null));
  }
  refs.sort((a,b)=>(a.number==null?1e9:a.number)-(b.number==null?1e9:b.number)||a.key.localeCompare(b.key,undefined,{numeric:true}));
  const here=contextOfRun(structure,citation.path);
  const others=[],seen=new Set([here&&here.sentence]);
  for(const it of refs)for(const back of it.backRefs){
   if(others.length>=maxOther)break;
   const ctx=contextOfRun(structure,back);
   if(!ctx||!ctx.sentence||seen.has(ctx.sentence))continue;
   seen.add(ctx.sentence);others.push({text:ctx.sentence,page:ctx.page,section:ctx.section});
  }
  return {marker:citation.marker,refs,here,others};
 }

 /* ---- translation units ----------------------------------------------------- */
 const TEXT_TYPES=new Set(['paragraph','heading','caption','note','blockquote']);
 /* The text a layout translation covers, in reading order: body paragraphs, headings, captions, notes and the items
    of an ordinary list. A paragraph split over columns or pages is one unit with one text and several parts.
    Running heads and footers, figures, equations, tables, code and the reference list keep the original.
    A unit keeps all its text, however long: its parts' lengths share the translation back out (layoutBoxes), and a
    text cut short gave the end of one column's translation to the next and left the paragraph's end untranslated
    under its box. The translator splits a long text into requests itself (paper-translate.js).
    A caption is one unit with the blocks that go on from it (captionRest). */
 function translationUnits(structure){
  const blocks=content(structure),units=[],taken=new Set();
  blocks.forEach((b,i)=>{
   if(!b||b.flowClass==='excluded'||b.reference||taken.has(i))return;
   if(b.type==='list'){
    if(!Array.isArray(b.content)||b.content.some(item=>item&&item.reference))return;
    b.content.forEach((item,j)=>{
     if(!item||item.type!=='listitem')return;
     const text=clean(textOf(item));
     const rects=rectsOf(item);
     if(text&&rects.length)units.push({key:i+'.'+j,type:'listitem',text,parts:[{ref:[i,j],rects,length:text.length,size:lineHeightOf(item)}]});
    });
    return;
   }
   if(!TEXT_TYPES.has(b.type)||Array.isArray(b.previousPart))return;
   const chain=chainOf(structure,[i]);
   if(b.type==='caption')for(const part of captionRest(structure,chain)){chain.push(part);taken.add(part.ref[0]);}
   let text='';const parts=[];
   for(const part of chain){
    const t=textOf(part.node);
    text=joinParts(text,t);
    const rects=rectsOf(part.node);
    if(rects.length)parts.push({ref:part.ref,rects,length:clean(t).length,size:lineHeightOf(part.node)});
   }
   text=clean(text);
   if(text&&parts.length&&/[\p{L}]/u.test(text))units.push({key:String(i),type:b.type,text,parts});
  });
  // How the original sets each rectangle's lines (shapeOf), for a translation laid out the same way.
  for(const u of units)for(const part of u.parts){
   let entries=[],node=null;try{node=nodeAt(structure,part.ref);entries=lineEntries(node);}catch(error){entries=[];}
   part.shapes=part.rects.map(r=>shapeOf(entries,r));
   try{part.widths=faceWidths(node);part.face=faceFrom(part.widths);}catch(error){part.widths=null;part.face='';}
  }
  return units;
 }
 // The units with a rectangle on a page.
 const unitsOnPage=(units,page)=>(units||[]).filter(u=>u.parts.some(p=>p.rects.some(r=>r[0]===page)));
 /* A translation shared back out over a paragraph's parts, in proportion to how much of the original each part
    holds, cut at a sentence end near the proportional point, else at a space, else where the share falls. */
 function splitByParts(text,weights){
  const t=String(text||'').trim(),n=(weights||[]).length;
  if(n<=1)return [t];
  const total=weights.reduce((a,w)=>a+Math.max(0,Number(w)||0),0)||n;
  const out=[];let from=0,cum=0;
  for(let k=0;k<n-1;k++){
   cum+=Math.max(0,Number(weights[k])||0)||(total/n);
   const target=Math.round(t.length*cum/total);
   const window=Math.max(8,Math.round(t.length*0.12));
   let cut=-1;
   const lo=Math.max(from,target-window),hi=Math.min(t.length,target+window);
   for(let d=0;d<=window&&cut<0;d++)for(const at of [target-d,target+d])if(at>lo&&at<hi&&/[.!?。]\s/.test(t.slice(at-1,at+1))){cut=at;break;}
   if(cut<0)for(let d=0;d<=window&&cut<0;d++)for(const at of [target-d,target+d])if(at>from&&at<t.length&&t[at]===' '){cut=at;break;}
   if(cut<0)cut=Math.min(t.length,Math.max(from,target));
   out.push(t.slice(from,cut).trim());from=cut;
  }
  out.push(t.slice(from).trim());
  return out;
 }
 /* ---- layout translation ---------------------------------------------------- */
 const round2=v=>Math.round(v*100)/100;
 const median=list=>{const s=(list||[]).filter(num).sort((a,b)=>a-b);return s.length?s[Math.floor(s.length/2)]:0;};
 // Every line rectangle of a block's text (one per run and line), each [page, x1, y1, x2, y2].
 function lineEntries(node){
  const out=[];
  (function walk(n){
   if(!n||typeof n!=='object')return;
   if(typeof n.text==='string'){for(const l of runLines(n))if(l[3]>l[1]&&l[4]>l[2])out.push(l);return;}
   if(Array.isArray(n.content))n.content.forEach(walk);
  })(node);
  return out;
 }
 /* How the original sets its text inside one rectangle of a block: the height of a line's glyphs, the
    distance from one line to the next (`pitch`), how many lines the rectangle holds, whether the lines stand flush
    on both sides ('justify'), in the middle ('center') or from the left ('start'), and how far the first line
    starts from the others (positive: indented; negative: the others hang). A superscript or subscript counts with
    the line it belongs to. `pitch` is 0 where the lines do not say (one line, or lines that do not step like text);
    `lines` is then 1 for a rectangle one line high, else 0. */
 function shapeOf(entries,rect){
  const none={lines:0,glyph:0,pitch:0,align:'start',indent:0};
  if(!isRect5(rect))return none;
  const [page,x1,y1,x2,y2]=rect,w=x2-x1,h=y2-y1;
  const inside=(entries||[]).filter(e=>isRect5(e)&&e[0]===page&&(e[1]+e[3])/2>=x1-2&&(e[1]+e[3])/2<=x2+2&&(e[2]+e[4])/2>=y1-2&&(e[2]+e[4])/2<=y2+2);
  const glyph=median(inside.map(e=>e[4]-e[2]).filter(v=>v>0.5&&v<200));
  if(!(glyph>0))return none;
  const lines=[];let cur=null;
  for(const e of inside.slice().sort((a,b)=>(b[2]+b[4])-(a[2]+a[4])||a[1]-b[1])){
   const mid=(e[2]+e[4])/2,full=e[4]-e[2]>=glyph*0.8;
   if(cur&&Math.abs(mid-cur.mid)<=glyph*0.45){
    cur.x1=Math.min(cur.x1,e[1]);cur.x2=Math.max(cur.x2,e[3]);
    if(full&&!cur.full){cur.mid=mid;cur.full=true;}
   }else{cur={x1:e[1],x2:e[3],mid,full};lines.push(cur);}
  }
  const whole=lines.filter(l=>l.full),use=whole.length?whole:lines;
  const single={lines:h<glyph*1.8?1:0,glyph:round2(glyph),pitch:0,align:'start',indent:0};
  if(use.length<2)return single;
  const steps=[];for(let i=1;i<use.length;i++)steps.push(use[i-1].mid-use[i].mid);
  const pitch=median(steps);
  if(!(pitch>=glyph*0.9&&pitch<=glyph*3.2))return single;
  const tol=Math.max(1.5,w*0.006),rest=use.slice(1),body=use.slice(0,-1);
  const left=Math.min(...rest.map(l=>l.x1));
  const flushRight=body.filter(l=>x2-l.x2<=tol).length,flushLeft=rest.filter(l=>l.x1-left<=tol).length;
  const centred=use.every(l=>Math.abs((l.x1+l.x2)/2-(x1+x2)/2)<=Math.max(2,w*0.012))&&use.some(l=>l.x1-x1>4&&x2-l.x2>4);
  let align='start',indent=0;
  if(centred)align='center';
  else if(use.length>=3&&flushRight>=Math.max(2,Math.ceil(body.length*0.7))&&flushLeft>=Math.ceil(rest.length*0.7))align='justify';
  if(align!=='center'){const d=use[0].x1-left;if(Math.abs(d)>=2&&Math.abs(d)<=w*0.35)indent=round2(d);}
  return {lines:Math.max(1,Math.round((h-glyph)/pitch)+1),glyph:round2(glyph),pitch:round2(pitch),align,indent};
 }
 /* A font's kind by its name, else by what pdf.js says of it ('serif', 'sans-serif', 'monospace'): 'serif', 'sans',
    'mono', or '' when neither says. The name comes first: many PDFs flag every font as a serif one. */
 const MONO_FONT=/mono|courier|consol|menlo|typewriter|cmtt|lmtt|inconsolata|sourcecode|lucidacon|andale/i;
 const SANS_FONT=/sans|helvet|arial|gothic|grotesk|grotesque|futura|univers|frutiger|myriad|verdana|tahoma|calibri|segoe|roboto|lato|gill|optima|avenir|akzidenz|interstate|gotham|museo|proxima|montserrat|nimbussan|cmss|lmss|franklin|trebuchet|swiss|malgun|gulim|dotum|pretendard|yahei|meiryo|^din/i;
 const SERIF_FONT=/times|roman|serif|minion|garamond|palatino|palladio|georgia|cambria|century|schoolbook|bookman|charter|charis|utopia|caslon|baskerville|bembo|sabon|goudy|didot|bodoni|plantin|gulliv|stix|cmr\d|cmbx|cmti|lmroman|computermodern|nimbusrom|termes|pagella|libertine|warnock|mathpazo|myeongjo|myungjo|batang|mincho|simsun|songti/i;
 function familyOf(name,generic){
  const n=String(name||'').replace(/^[A-Z]{6}\+/,'');
  if(MONO_FONT.test(n))return 'mono';
  if(SANS_FONT.test(n))return 'sans';
  if(SERIF_FONT.test(n))return 'serif';
  const g=String(generic||'').toLowerCase();
  return g==='monospace'?'mono':g==='serif'?'serif':g==='sans-serif'?'sans':'';
 }
 /* A text's kind of face from the widths of its letters, which the text map gives character by character: in a
    sans face i and l are less than half as wide as e, a, o and n (Helvetica 0.40, Myriad 0.45), in a serif face
    more (Minion 0.51, Times 0.59). faceWidths adds a block's letters up ({thin, thinN, round, roundN}: the widths
    and the number of each kind); superscripts and subscripts are left out, and a run whose map does not line up
    with its text, and a letter without a width (the i of an fi drawn as one sign). faceFrom reads them: 'sans',
    'serif', or '' with too few letters or widths in between (a wider band in between for a text of few letters). */
 function faceWidths(node){
  const sum={thin:0,thinN:0,round:0,roundN:0};
  (function walk(n){
   if(!n||typeof n!=='object')return;
   if(typeof n.text==='string'){
    if(n.style&&(n.style.sup||n.style.sub))return;
    let map=[];try{map=JSON.parse(n.anchor&&n.anchor.textMap||'[]');}catch(error){map=[];}
    if(!Array.isArray(map))return;
    const widths=[];
    for(const line of map)if(Array.isArray(line))for(const v of line.slice(6))widths.push(Array.isArray(v)?Number(v[1]):Number(v));
    const chars=[...n.text],solid=chars.filter(c=>c!==' ');
    const seq=widths.length===solid.length?solid:(widths.length===chars.length?chars:null);
    if(!seq)return;
    seq.forEach((c,i)=>{const w=widths[i];if(!(w>0))return;if(c==='i'||c==='l'){sum.thin+=w;sum.thinN++;}else if(c==='e'||c==='a'||c==='o'||c==='n'){sum.round+=w;sum.roundN++;}});
    return;
   }
   if(Array.isArray(n.content))n.content.forEach(walk);
  })(node);
  return sum;
 }
 function faceFrom(sum){
  if(!sum||!(sum.thinN>=1)||!(sum.roundN>=3)||!(sum.round>0))return '';
  const ratio=(sum.thin/sum.thinN)/(sum.round/sum.roundN);
  // A few letters (a date, a name) say it only where the widths are far apart.
  const few=sum.thinN<4||sum.roundN<8;
  return ratio<=(few?0.45:0.49)?'sans':(ratio>=(few?0.55:0.52)?'serif':'');
 }
 const faceOf=node=>faceFrom(faceWidths(node));
 /* The kind of face of each font of a page ('sans' or 'serif' by the font's name as the page's text gives it): the
    letter widths of every paragraph set in it taken together, so that a heading of two words and a date are told by
    the font they share with longer texts, and paragraphs in one font are all set alike. `styleOf(page, rect)` is
    styleIn for a rectangle of the page. A font whose widths do not say is left out. */
 function pageFaces(units,page,styleOf){
  const pool=new Map(),out=new Map();
  for(const u of units||[])for(const part of (u&&u.parts)||[]){
   if(!part||!part.widths)continue;
   const r=(part.rects||[]).find(x=>isRect5(x)&&x[0]===page);if(!r)continue;
   let style=null;try{style=styleOf(page,r.slice(1,5));}catch(error){style=null;}
   const font=style&&style.font;if(!font)continue;
   const have=pool.get(font)||{thin:0,thinN:0,round:0,roundN:0};
   for(const k of Object.keys(have))have[k]+=Number(part.widths[k])||0;
   pool.set(font,have);
  }
  for(const [font,sum] of pool){const kind=faceFrom(sum);if(kind)out.set(font,kind);}
  return out;
 }
 // Whether a page's text (pageFromPdfjs items) is flagged with more than one kind of font: only then do the flags
 // tell a serif face from a sans one.
 function mixedFlags(items){
  const kinds=new Set();
  for(const it of items||[])if(it&&it.fontFamily)kinds.add(String(it.fontFamily).toLowerCase());
  return kinds.size>1;
 }
 /* How the original's text is set inside a rectangle of its page, from the page's text as pdf.js reads it
    (paper-text.js pageFromPdfjs: items {str, x, y, w, h, fontSize, fontName, bold, italic, fontFamily}, measured
    from the page's top left like `box` [x0, y0, x1, y1]): the size most of its characters have, whether most are
    bold or italic, their kind of font, the font most are set in (font, its name) and where its first and last line
    stand (head, foot). null when none of the page's text is inside. */
 function styleIn(items,box){
  if(!Array.isArray(items)||!isRect4(box))return null;
  const x0=Math.min(box[0],box[2]),x1=Math.max(box[0],box[2]),y0=Math.min(box[1],box[3]),y1=Math.max(box[1],box[3]);
  const sizes=new Map(),names=new Map(),kinds={serif:0,sans:0,mono:0},byName={serif:0,sans:0,mono:0},runs=[];let total=0,told=0,bold=0,italic=0;
  for(const it of items){
   if(!it||it.dir==='ttb'||!(it.fontSize>0)||!num(it.x)||!num(it.y))continue;
   const cx=it.x+(Number(it.w)||0)/2,cy=it.y+(Number(it.h)||0)/2;
   if(cx<x0-1||cx>x1+1||cy<y0-1||cy>y1+1)continue;
   const n=String(it.str||'').replace(/\s+/g,'').length;if(!n)continue;
   total+=n;
   const key=Math.round(it.fontSize*10)/10;sizes.set(key,(sizes.get(key)||0)+n);
   runs.push([it.fontSize,it.y,it.y+(Number(it.h)||it.fontSize)]);
   if(it.fontName)names.set(it.fontName,(names.get(it.fontName)||0)+n);
   if(it.bold!==undefined||it.italic!==undefined){told+=n;if(it.bold)bold+=n;if(it.italic)italic+=n;}
   const kind=familyOf(it.fontName,it.fontFamily);if(kind)kinds[kind]+=n;
   const own=familyOf(it.fontName,'');if(own)byName[own]+=n;
  }
  if(!total)return null;
  let size=0,most=0;for(const [v,n] of sizes)if(n>most||(n===most&&v>size)){most=n;size=v;}
  const kind=Object.entries(kinds).sort((a,b)=>b[1]-a[1])[0],family=kind[1]>0?kind[0]:'';
  // Where the text of that size stands in the box: `head`, from the box's top down to the top of its first line's em
  // square, and `foot`, from its last baseline down to the box's foot (negative: outside the box).
  let top=Infinity,base=-Infinity;for(const [fs,a,b] of runs)if(fs>=size*0.8){if(a<top)top=a;if(b>base)base=b;}
  // `named`: the fonts' own names say the kind (a PDF's flags call many a sans face a serif one).
  let font='',many=0;for(const [name,n] of names)if(n>many){many=n;font=name;}
  return {size,bold:told>0&&bold>=told*0.6,italic:told>0&&italic>=told*0.6,family,named:!!family&&byName[family]>=kind[1]*0.6,chars:total,
   font,head:round2(top-y0),foot:round2(y1-base)};
 }
 /* Whether a translation says the original over again in the same words (a DOI, a web address, a line of names):
    at least `share` of the original's words stand in it unchanged. Such a text is left as printed. */
 function sameText(source,translation,share=0.7){
  const a=clean(source).toLowerCase(),b=clean(translation).toLowerCase();
  if(!a||!b)return false;
  if(a===b)return true;
  const words=text=>text.split(' ').map(w=>w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu,'')).filter(Boolean);
  const mine=words(a),have=new Map();
  if(!mine.length)return false;
  for(const w of words(b))have.set(w,(have.get(w)||0)+1);
  let kept=0;for(const w of mine){const n=have.get(w)||0;if(n>0){kept++;have.set(w,n-1);}}
  return kept>=mine.length*share;
 }
 /* How far a one-line box may run when its translation is longer than the original: to the right as far as the
    column it stands in (the narrowest taller box that spans it, on it or close above or below; without one, the widest of the lines set close
    above and below it on the same left edge), and no further than a box beside it; to both sides alike when the
    line stands in the middle of its column. {x1, x2, centred}; the line's own extent when there is neither.
    `rect` and `others` are [x1, y1, x2, y2] on one page. */
 function lineRoom(rect,others){
  if(!isRect4(rect))return null;
  const [x1,y1,x2,y2]=rect,w=x2-x1,h=y2-y1,near=Math.max(h*4,24);
  let col=null;
  for(const o of others||[]){
   if(!isRect4(o)||o===rect)continue;
   if(Math.max(o[1]-y2,y1-o[3],0)>near)continue;                  // a box far above or below is not its column
   if(o[0]<=x1+2&&o[2]>=x2-2&&o[2]-o[0]>w+4&&o[3]-o[1]>=h*2.2&&(!col||o[2]-o[0]<col[2]-col[0]))col=o;
  }
  if(!col){
   // No box around it: lines set one under another on the same left edge (an address) run as far as the widest.
   let far=x2;
   for(const o of others||[]){
    if(!isRect4(o)||o===rect||Math.abs(o[0]-x1)>2||o[2]<=far)continue;
    if(Math.max(o[1]-y2,y1-o[3],0)<=h*3)far=o[2];
   }
   if(!(far>x2))return {x1,x2,centred:false};
   col=[x1,y1,far,y2];
  }
  let left=col[0],right=col[2];
  for(const o of others||[]){
   if(!isRect4(o)||o===rect||o===col)continue;
   if(Math.min(o[3],y2)-Math.max(o[1],y1)<=1)continue;          // not beside this line
   if(o[0]>=x2-1)right=Math.min(right,o[0]-3);
   else if(o[2]<=x1+1)left=Math.max(left,o[2]+3);
  }
  const mid=(x1+x2)/2;
  const centred=x1-col[0]>6&&col[2]-x2>6&&Math.abs(mid-(col[0]+col[2])/2)<=Math.max(1.5,(col[2]-col[0])*0.01);
  if(centred){const half=Math.max(w/2,Math.min(mid-left,right-mid));return {x1:round2(mid-half),x2:round2(mid+half),centred:true};}
  return {x1,x2:Math.max(x2,round2(right)),centred:false};
 }
 // A block's usual line height in PDF units: the median height of its text lines (about its font size).
 function lineHeightOf(node){
  const heights=[];
  (function walk(n){
   if(!n||typeof n!=='object')return;
   if(typeof n.text==='string'){for(const l of runLines(n))heights.push(l[4]-l[2]);return;}
   if(Array.isArray(n.content))n.content.forEach(walk);
  })(node);
  const h=heights.filter(v=>v>0.5&&v<200).sort((a,b)=>a-b);
  return h.length?Math.round(h[Math.floor(h.length/2)]*100)/100:0;
 }
 const WIDE=/[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]/u;
 // How much line a text takes, in ems: a Hangul or CJK character a full em, a Latin letter about half, a space less.
 function emWidth(text){
  let sum=0;
  for(const ch of String(text||'')){
   if(ch===' '||ch==='\n')sum+=0.28;
   else if(WIDE.test(ch))sum+=1;
   else if(/[A-ZMWmw@%]/.test(ch))sum+=0.7;
   else if(/[ilj.,;:'"!|()[\]{}\-]/.test(ch))sum+=0.3;
   else sum+=0.52;
  }
  return sum;
 }
 /* The largest font size, in the box's units, at which a text set in lines of `lineHeight` fits a box `w` by `h`:
    the text's width in ems laid over lines, with some of every line lost to word breaks (`slack`). Never above
    `max` (the original's size), never below `min`. */
 function fitFontSize(text,w,h,{lineHeight=1.2,min=3,max=Infinity,slack=1.12}={}){
  if(!(w>0&&h>0))return min;
  const ems=emWidth(text);
  let f=Math.min(max,h/lineHeight);
  if(ems>0)f=Math.min(f,Math.sqrt(h*w/(ems*slack*lineHeight)));
  for(let i=0;i<60&&f>min;i++){
   const lines=Math.max(1,Math.ceil(ems*f*slack/w));
   if(lines*f*lineHeight<=h+1e-9)break;
   f*=0.96;
  }
  return Math.max(min,Math.round(f*100)/100);
 }
 // A one-line box is this many times its text size high: room for the line the page sets it in.
 const ONE_LINE=1.3;
 // A paragraph over several rectangles is poured while its translation takes no more than this share of their lines.
 const FULL=0.97;
 // How far a face's letters reach below the baseline and above it, in parts of the text size.
 const DESCENT=0.28,ASCENT=0.86;
 // How far into `text` a width of `ems` reaches from `from`: cut at the last space before it, a word longer than
 // the width where it falls. The whole rest when it is shorter.
 function takeByWidth(text,from,ems){
  let sum=0,space=-1,i=from;
  for(;i<text.length;i++){
   const ch=text[i];
   sum+=emWidth(ch);
   if(sum>ems)break;
   if(ch===' ')space=i;
  }
  if(i>=text.length)return text.length;
  return space>from?space:Math.max(from+1,i);
 }
 /* A unit's translation laid over its rectangles, set the way the original is. Each box:
    {key, page, rect, frame, cover, text, from, size, max, one, line, lines, align, indent, bold, italic, family, flow, last}.
    `max` is the original's text size: the one pdf.js reads on the page when `look(page, rect)` gives it ({size,
    bold, italic, family, named}), else the height of the original's lines. `family` ('serif', 'sans', 'mono' or
    ''): what the fonts' own names say; else what the widths of the letters say, of its font on the whole page
    (look's `face`, pageFaces) or of the paragraph alone (faceOf); else, but not for a heading, what the PDF's flags
    say, which call many a sans face a serif one. `line` is the original's distance from line to
    line (0 when its lines do not say) and `frame` the rectangle grown by half the space between two lines, so that
    as many lines of that pitch fit it as the original has, each where the original's is. `size` is the estimate a
    box starts at until it is measured. `one`: a box the original fills with one line, whose translation is set on
    one line too.
    A paragraph over several rectangles whose lines are known is poured (`flow`): each rectangle takes what its
    lines hold, in reading order, and the next goes on from there, so a column is filled to its foot as the
    original's is. `starts` are the places measured on the page (the character each rectangle begins at), used in
    place of the estimate where given. A translation too long for all the lines together is shared out over the
    rectangles by what each holds, so that every one is set a little closer or smaller alike. `cover` (or null) is
    the frame grown over the original's descenders and accents, where the page's text says they stand outside it. Without line data the translation is shared out as before: over the parts by
    the original's lengths, inside a part over its rectangles by their areas. */
 function layoutBoxes(unit,translation,{lineHeight=1.2,min=3,look=null,starts=null,slack=1.12}={}){
  if(!unit||!Array.isArray(unit.parts)||!unit.parts.length)return [];
  const slots=[];
  unit.parts.forEach((part,k)=>{
   let m=0;
   (part.rects||[]).forEach((r,at)=>{
    if(!isRect5(r))return;
    const shape=Array.isArray(part.shapes)&&part.shapes[at]||null,w=r[3]-r[1],h=r[4]-r[2];
    const glyph=shape&&shape.glyph>0?shape.glyph:(part.size>0?part.size:0);
    let style=null;try{style=typeof look==='function'?look(r[0],r.slice(1,5)):null;}catch(error){style=null;}
    // The size read on the page is the original's own; one far from the height of these lines is another text's.
    if(!(style&&style.size>0&&(!(glyph>0)||(style.size>=glyph*0.6&&style.size<=glyph*1.7))))style=null;
    const max=style?style.size:(part.size>0?part.size:h/lineHeight);
    const pitch=shape&&shape.pitch>=max*0.95?shape.pitch:0;
    slots.push({k,m:m++,r,w,h,shape,style,glyph,max,pitch,lines:pitch>0?shape.lines:0,face:part.face||''});
   });
  });
  if(!slots.length)return [];
  // A rectangle of one line in a paragraph of several takes the paragraph's own pitch.
  const usual=median(slots.filter(s=>s.pitch>0).map(s=>s.pitch));
  if(slots.length>1&&usual>0)for(const s of slots)if(!(s.pitch>0)&&s.glyph>0&&usual>=s.max*0.95){s.pitch=usual;s.lines=Math.max(1,Math.round((s.h-s.glyph)/usual)+1);}
  const T=String(translation||'').trim();
  const lined=slots.length>1&&slots.every(s=>s.pitch>0&&s.lines>0);
  // What the lines of a rectangle hold, in ems. A translation longer than all of them together is not poured: the
  // last rectangle alone would take what is too much, in small letters beside full-size ones.
  const hold=s=>s.lines*s.w/s.max;
  const spread=lined&&emWidth(T)>slots.reduce((a,s)=>a+hold(s),0)*FULL;
  const flow=lined&&!spread;
  const texts=[],froms=[];
  if(spread){
   splitByParts(T,slots.map(hold)).forEach(piece=>{texts.push(piece);froms.push(0);});
  }else if(flow){
   let at=0;
   slots.forEach((s,i)=>{
    let from=at;while(from<T.length&&T[from]===' ')from++;
    let end=T.length;
    if(i<slots.length-1){
     const given=Array.isArray(starts)&&num(starts[i+1])?starts[i+1]:null;
     end=given!==null?Math.max(from,Math.min(T.length,Math.round(given))):takeByWidth(T,from,s.lines*s.w/(s.max*slack));
    }
    froms.push(from);texts.push(T.slice(from,end).trim());at=end;
   });
  }else{
   const pieces=splitByParts(translation,unit.parts.map(p=>p.length));
   unit.parts.forEach((part,k)=>{
    const mine=slots.filter(s=>s.k===k);
    const shares=mine.length>1?splitByParts(pieces[k]||'',mine.map(s=>s.w*s.h)):[pieces[k]||''];
    mine.forEach((s,i)=>{texts.push(shares[i]||'');froms.push(0);});
   });
  }
  const justified=slots.some(s=>s.shape&&s.shape.align==='justify');
  return slots.map((s,i)=>{
   const text=texts[i]||'',line=s.pitch>0?s.pitch:0;
   const one=!flow&&!(line>0)&&s.h<s.max*1.8,last=i===slots.length-1;
   // Between two lines of the original; a one-line box as high as a line of its size, the text in its middle.
   const grow=line>0?Math.max(0,Math.min(line*0.45,(line-s.glyph)/2)):(one?Math.max(0,(s.max*ONE_LINE-s.h)/2):0);
   const frame=[s.r[1],s.r[2]-grow,s.r[3],s.r[4]+grow];
   // What must be hidden of the original: its last line's descenders and its first line's accents, where they
   // stand outside the frame (the text's rectangle is often lower than its letters).
   let cover=null;
   if(s.style&&num(s.style.foot)&&num(s.style.head)){
    const below=Math.min(s.max*0.35,Math.max(0,s.max*DESCENT-(s.style.foot+grow))),above=Math.min(s.max*0.35,Math.max(0,s.max*(ASCENT-1)-(s.style.head+grow)));
    if(below>0.3||above>0.3)cover=[frame[0],frame[1]-below,frame[2],frame[3]+above].map(round2);
   }
   const size=!text?0:(flow&&!last?s.max:fitFontSize(text,s.w,frame[3]-frame[1],{lineHeight:line>0?line/s.max:lineHeight,min,max:s.max}));
   const align=one?'start':((flow||spread)&&justified?'justify':(s.shape&&s.shape.align)||'start');
   return {key:unit.key+'/'+s.k+'/'+s.m,page:s.r[0],rect:s.r.slice(1),text,size,max:round2(s.max),one,
    frame:frame.map(round2),cover,from:froms[i]||0,line:round2(line),lines:s.lines,align,indent:one||align==='center'?0:(s.shape&&s.shape.indent)||0,
    bold:!!(s.style&&s.style.bold),italic:!!(s.style&&s.style.italic),
    family:(s.style&&s.style.named&&s.style.family)||(s.style&&s.style.face)||s.face||(unit.type!=='heading'&&s.style&&s.style.family)||'',flow,last};
  });
 }
 /* A rectangle in PDF user space as a box on the page as shown, in percent of the page's width and height from
    its top left: the rotation the page is shown at (0, 90, 180, 270, clockwise) as pdf.js applies it. */
 function pageBox(rect,viewRect,rotation=0){
  if(!isRect4(rect)||!isRect4(viewRect))return null;
  const [vx1,vy1,vx2,vy2]=viewRect,W=vx2-vx1,H=vy2-vy1;
  if(!(W>0&&H>0))return null;
  const x1=(Math.min(rect[0],rect[2])-vx1)/W,x2=(Math.max(rect[0],rect[2])-vx1)/W;
  const top=(vy2-Math.max(rect[1],rect[3]))/H,bottom=(vy2-Math.min(rect[1],rect[3]))/H;
  let box;
  switch(((Number(rotation)||0)%360+360)%360){
   case 90:box=[1-bottom,x1,bottom-top,x2-x1];break;
   case 180:box=[1-x2,1-bottom,x2-x1,bottom-top];break;
   case 270:box=[top,1-x2,bottom-top,x2-x1];break;
   default:box=[x1,top,x2-x1,bottom-top];
  }
  const pct=v=>Math.round(v*100000)/1000;
  return {left:pct(box[0]),top:pct(box[1]),width:pct(box[2]),height:pct(box[3])};
 }

 /* ---- the page as shown --------------------------------------------------------
    pdf.js shows a page through a viewport: {width, height, transform [a, b, c, d, e, f]} takes PDF user space to the
    page's pixels at the zoom and turn it is shown at. A point on the page element, as fractions of its box, goes
    back to PDF user space through it; a rectangle goes forward as fractions of the box. */
 const okViewport=v=>!!(v&&Array.isArray(v.transform)&&v.transform.length>=6&&v.transform.every(num)&&v.width>0&&v.height>0);
 function fractionToPdf(fx,fy,live){
  if(!okViewport(live)||!num(fx)||!num(fy))return null;
  const [a,b,c,d,e,f]=live.transform,det=a*d-b*c;if(!det)return null;
  const vx=fx*live.width,vy=fy*live.height;
  return [(d*(vx-e)-c*(vy-f))/det,(-b*(vx-e)+a*(vy-f))/det];
 }
 /* ---- sentences of the two panes ------------------------------------------------------------
    나란히 보기 links a sentence of the original to the sentence of the translation that says it: the reader's
    pointer on one marks both. The original's sentence is found on its page character by character (unitGlyphs,
    spanRects), the translation's in the boxes laid over the other pane; sentenceSpans cuts both texts the same way
    and alignSpans pairs them. */
 const SENTENCE_ABBR=new Set(['fig','figs','eq','eqs','ref','refs','al','vs','cf','approx','no','nos','vol','vols','pp','p','ca','dr','prof','mr','ms','mrs','st','sec','secs','ch','chap','tab','suppl','ext','resp','etc','jr','sr','inc','ltd','co','corp','dept','univ','eds','ed','ser','spp','sp','var','repr','ibid']);
 /* Where a text's sentences are, [from, to) each with no space at either end. A sentence ends at . ? ! or … (and
    any closing quote or bracket after it) before a space and then a capital, a digit, an opening quote or bracket,
    or a letter of a script without capitals: a translation into Korean goes on after "다." with a Hangul syllable.
    The Chinese and Japanese full stops end one with no space after them. A full stop after an initial ("E. coli"),
    after a known abbreviation ("Fig. 2", "et al.") or inside brackets ends none. */
 function sentenceSpans(text){
  const s=String(text==null?'':text),n=s.length,out=[];
  const push=(a,b)=>{while(a<b&&/\s/.test(s[a]))a++;while(b>a&&/\s/.test(s[b-1]))b--;if(b>a)out.push([a,b]);};
  let start=0,depth=0;
  for(let i=0;i<n;i++){
   const c=s[i];
   if(c==='('||c==='['||c==='{'){depth++;continue;}
   if(c===')'||c===']'||c==='}'){if(depth>0)depth--;continue;}
   const cjk=c==='\u3002'||c==='\uFF01'||c==='\uFF1F';
   if(!cjk&&c!=='.'&&c!=='?'&&c!=='!'&&c!=='\u2026')continue;
   let k=i+1;while(k<n&&/[.?!\u2026\u3002\uFF01\uFF1F]/.test(s[k]))k++;
   let d=depth;
   while(k<n&&/["'\u201D\u2019)\]}\u300D\u300F]/.test(s[k])){if((s[k]===')'||s[k]===']'||s[k]==='}')&&d>0)d--;k++;}
   if(d>0)continue;
   let m=k;while(m<n&&/\s/.test(s[m]))m++;
   if(m>=n)break;
   if(m===k&&!cjk)continue;
   let next=s[m];if(/["'(\[\u201C\u2018\u300C\u300E]/.test(next)&&m+1<n)next=s[m+1];
   if(!/[\p{Lu}\p{Lt}\p{Lo}\p{N}]/u.test(next))continue;
   if(c==='.'&&k===i+1){
    const tok=/([A-Za-z][A-Za-z.]*)$/.exec(s.slice(Math.max(0,i-24),i)),w=tok?tok[1]:'';
    if(w&&(/^[A-Z]$/.test(w)||/^(?:[A-Za-z]\.){1,3}[A-Za-z]$/.test(w)||SENTENCE_ABBR.has(w.toLowerCase())))continue;
   }
   push(start,k);start=m;depth=d;i=m-1;
  }
  push(start,n);
  return out;
 }
 /* The characters of one text run, in order, those that are not spaces, each with its box [page, x1, y1, x2, y2,
    line] (PDF user space, y up; `line` names the line of the map it is on). A map entry [flags, page, x1, y1, x2,
    y2, w0, [gap, w], …] holds a line of the run: the width of each character, a gap before it standing for the
    spaces and the kerning. A map with no width for each character shares its lines out in proportion to their
    widths; a run with no map gives characters without a box. */
 function runGlyphs(run,no,out){
  let map=[];try{map=JSON.parse(run&&run.anchor&&run.anchor.textMap||'[]');}catch(error){map=[];}
  const chars=[...String(run&&run.text||'')],solid=chars.filter(c=>!/\s/.test(c));
  if(!solid.length)return;
  const lines=(Array.isArray(map)?map:[]).filter(e=>Array.isArray(e)&&e.length>=6&&e.slice(1,6).every(num));
  if(!lines.length){for(const ch of solid)out.push({ch,box:null});return;}
  const frame=e=>[e[1],Math.min(e[2],e[4]),Math.min(e[3],e[5]),Math.max(e[2],e[4]),Math.max(e[3],e[5])];
  const count=lines.reduce((a,e)=>a+e.length-6,0);
  if(count===solid.length||count===chars.length){
   const seq=count===solid.length?solid:chars;let k=0;
   lines.forEach((e,li)=>{
    const [page,x1,y1,,y2]=frame(e);let x=x1;
    for(const v of e.slice(6)){
     const gap=Array.isArray(v)?Number(v[0])||0:0,w=Math.max(0,Array.isArray(v)?Number(v[1])||0:Number(v)||0);
     const ch=seq[k++],left=x+gap;x=left+w;
     if(ch===undefined||/\s/.test(ch))continue;
     out.push({ch,box:[page,round2(left),y1,round2(left+w),y2,no+'.'+li]});
    }
   });
   return;
  }
  const widths=lines.map(e=>{const f=frame(e);return f[3]-f[1];}),total=widths.reduce((a,b)=>a+b,0)||1;
  let k=0;
  lines.forEach((e,li)=>{
   const [page,x1,y1,x2,y2]=frame(e),take=li===lines.length-1?solid.length-k:Math.min(solid.length-k,Math.round(solid.length*widths[li]/total)),step=(x2-x1)/Math.max(1,take);
   for(let q=0;q<take;q++)out.push({ch:solid[k++],box:[page,round2(x1+q*step),y1,round2(x1+(q+1)*step),y2,no+'.'+li]});
  });
  while(k<solid.length)out.push({ch:solid[k++],box:null});
 }
 /* Where each character of a unit's text (translationUnits) stands: for every index of unit.text the box of the
    character there, [page, x1, y1, x2, y2, line], or null (a space, a character the maps do not place). The runs of
    the unit's parts are read in order and their characters matched with the text's, a hyphen that joining the parts
    took out (joinParts) passed over, a few characters skipped where the two part ways. */
 function unitGlyphs(structure,unit){
  const text=String(unit&&unit.text||''),out=new Array(text.length).fill(null);
  if(!text||!Array.isArray(unit.parts))return out;
  const glyphs=[];let no=0;
  for(const part of unit.parts){
   let node=null;try{node=nodeAt(structure,part&&part.ref);}catch(error){node=null;}
   (function walk(n){
    if(!n||typeof n!=='object')return;
    if(typeof n.text==='string'){runGlyphs(n,no++,glyphs);return;}
    if(Array.isArray(n.content))n.content.forEach(walk);
   })(node);
  }
  let j=0;
  for(let i=0;i<text.length&&j<glyphs.length;){
   const ch=String.fromCodePoint(text.codePointAt(i)),at=i;i+=ch.length;
   if(/\s/.test(ch))continue;
   let hit=-1;
   if(glyphs[j].ch===ch)hit=j;
   else for(let d=1;d<=3&&j+d<glyphs.length;d++)if(glyphs[j+d].ch===ch){hit=j+d;break;}
   if(hit<0)continue;
   const box=glyphs[hit].box;j=hit+1;
   for(let q=at;q<i;q++)out[q]=box;
  }
  return out;
 }
 /* The rectangles of the characters from..to of a unit's text (unitGlyphs), one per line: [page, x1, y1, x2, y2]. A
    run of another style inside a line (a superscript, italics) joins the line it stands in. */
 function spanRects(glyphs,from,to){
  const byLine=new Map(),rects=[];
  for(let i=Math.max(0,from|0);i<Math.min((glyphs||[]).length,to|0);i++){
   const g=glyphs[i];if(!g||(i>0&&glyphs[i-1]===g))continue;
   const id=g[0]+'|'+g[5];let r=byLine.get(id);
   if(!r){r=[g[0],g[1],g[2],g[3],g[4]];byLine.set(id,r);rects.push(r);}
   else{r[1]=Math.min(r[1],g[1]);r[2]=Math.min(r[2],g[2]);r[3]=Math.max(r[3],g[3]);r[4]=Math.max(r[4],g[4]);}
  }
  const out=[];
  for(const r of rects){
   const m=out.find(o=>o[0]===r[0]&&Math.min(o[4],r[4])-Math.max(o[2],r[2])>=0.5*Math.min(o[4]-o[2],r[4]-r[2])&&r[1]<=o[3]+6&&r[3]>=o[1]-6);
   if(m){m[1]=Math.min(m[1],r[1]);m[2]=Math.min(m[2],r[2]);m[3]=Math.max(m[3],r[3]);m[4]=Math.max(m[4],r[4]);}
   else out.push(r.slice());
  }
  return out;
 }
 /* Which sentence of one text says which of the other's (sentenceSpans of each, over texts lenA and lenB long): one
    for one when both have as many; else each to the one whose place in its text, in proportion to the text's
    length, overlaps its own most. {ab, ba}: for each sentence of a the index in b, and back; -1 with nothing. */
 function alignSpans(a,b,lenA,lenB){
  const A=Array.isArray(a)?a:[],B=Array.isArray(b)?b:[];
  if(!A.length||!B.length)return {ab:A.map(()=>-1),ba:B.map(()=>-1)};
  if(A.length===B.length)return {ab:A.map((x,i)=>i),ba:B.map((x,i)=>i)};
  const la=Math.max(1,Number(lenA)||A[A.length-1][1]),lb=Math.max(1,Number(lenB)||B[B.length-1][1]);
  const fa=A.map(([x,y])=>[x/la,y/la]),fb=B.map(([x,y])=>[x/lb,y/lb]);
  const best=(f,list)=>{let k=0,top=-Infinity;list.forEach((g,j)=>{const o=Math.min(f[1],g[1])-Math.max(f[0],g[0]);if(o>top+1e-9){top=o;k=j;}});return k;};
  return {ab:fa.map(f=>best(f,fb)),ba:fb.map(f=>best(f,fa))};
 }

 /* ---- the citations of a translation ----------------------------------------------------------------- */
 // A word a number belongs to when it is glued to it: a unit, a formula, a symbol ("cm2", "SiO2", "Al2", "m2").
 const UNIT_WORD=/^(?:cm|mm|nm|pm|km|ml|mL|µl|μl|µm|μm|mg|µg|μg|ng|kg|mol|mM|µM|μM|nM|bp|kb|Mb|nt|kDa|Da|Hz|kHz|MHz|GHz|ms|min|mV|kV|Pa|kPa|MPa|GPa|bar|eV|keV|MeV|Gy|Sv|cal|kcal|ppm|ppb|rpm)$/;
 const latinWord=text=>{const m=/[A-Za-z][A-Za-z0-9]*$/.exec(String(text||''));return m?m[0]:'';};
 // Two letters or fewer, a capital inside, a digit, a unit: a number glued to it is its own ("SiO2"), not a citation.
 const formulaWord=w=>!w||w.length<=2||/\d/.test(w)||/.[A-Z]/.test(w)||UNIT_WORD.test(w);
 /* What the original of a unit (translationUnits) says of its citations, to find them again in its translation
    (citeSpans): `cites`, its numeric citations in reading order, {marker, numbers, raised} (raised: set as a
    superscript), from the runs Zotero links to the reference list, a superscript of numbers it does not link where it
    reads as one, and a bracketed number of the list; `numbers`, every number they name; `tokens`, a word with a
    citation glued to it ("pyroxene|1"); `formulas`, a word with a number of another kind glued to it ("sio2": a
    subscript, or a superscript that cites nothing); `max`, the highest number of the reference list. */
 function unitMarks(structure,unit){
  const out={cites:[],numbers:new Set(),tokens:new Set(),formulas:new Set(),max:0};
  let items=[];try{items=referenceItems(structure);}catch(error){items=[];}
  const known=new Set(items.map(it=>it.key));
  for(const it of items)if(it.number>out.max)out.max=it.number;
  if(!unit||!Array.isArray(unit.parts))return out;
  let before='',group=null;
  const add=(marker,raised,word,linked)=>{
   const numbers=markerNumbers(marker).filter(n=>linked||!(out.max>0)||n<=out.max);
   if(!numbers.length)return;
   out.cites.push({marker,numbers,raised:!!raised});
   for(const n of numbers)out.numbers.add(n);
   if(word&&!formulaWord(word))out.tokens.add(word.toLowerCase()+'|'+numbers.join(','));
  };
  const close=()=>{if(group){add(clean(group.text),group.sup,group.word,true);group=null;}};
  const wordBefore=()=>/\s$/.test(before)?'':latinWord(before);
  for(const part of unit.parts){
   let node=null;try{node=nodeAt(structure,part&&part.ref);}catch(error){node=null;}
   (function walk(n){
    if(!n||typeof n!=='object')return;
    if(typeof n.text==='string'){
     const text=n.text,sup=!!(n.style&&n.style.sup),sub=!!(n.style&&n.style.sub);
     const refs=Array.isArray(n.refs)?n.refs.filter(r=>Array.isArray(r)&&r.length&&known.has(keyOf(r))):[];
     if(refs.length){
      const sig=refs.map(keyOf).join('|');
      if(group&&group.sig===sig){group.text+=text;group.sup=group.sup||sup;}
      else{close();group={sig,text,sup,word:wordBefore()};}
     }else{
      close();
      const digits=/\d/.test(text),w=wordBefore();
      if(sup&&digits&&/^[\d\s,;–—‒−-]+$/.test(text)&&!/\d$/.test(before)&&(!w||!formulaWord(w)))add(clean(text),true,w,false);
      else if((sup||sub)&&digits)out.formulas.add((w+clean(text)).toLowerCase());
     }
     before=(before+text).slice(-48);
     return;
    }
    if(Array.isArray(n.content))n.content.forEach(walk);
   })(node);
   close();before+=' ';
  }
  // A bracketed number of the list that Zotero did not link: "[12]", "[3, 7–9]".
  if(out.max>0)for(const m of String(unit.text||'').matchAll(/\[(\d{1,3}(?:\s*[,;–—‒−-]\s*\d{1,3})*)\]/g))
   if(!out.cites.some(c=>c.marker===m[0]))add(m[0],false,'',false);
  return out;
 }
 const SUP_DIGIT='⁰¹²³⁴⁵⁶⁷⁸⁹';
 const supValue=c=>{const i=SUP_DIGIT.indexOf(c);return i>=0?String(i):c==='⁻'?'–':c;};
 /* What may follow a citation glued to a Korean word: a particle ("소행성2을", "'번개'5,6를"); a counter makes the
    number a quantity ("2개", "1차", "3배"). A word the number belongs to: a label ("그림2", "제2장", "단계2"), an
    amount ("약3"), a date ("1월2일"). */
 const COUNTER=/^(?:개|차|번|배|년|월|일|명|가지|종|회|층|단계|위|분|초|시간|세기|세|장|절|쪽|편|권|호|점|원|이상|이하|미만|초과|퍼센트|개월|마리|건|곳|군데|차원|도씨)/;
 const PARTICLE=/^(?:[은는이가을를의에와과로도만및며고나랑께]|으로|까지|부터|처럼|보다|에서|에게|라는|라고|란)/;
 const LABEL_RUN=/^(?:제|약|총|각|단|계|그림|표|식|장|절|쪽|호|권|년|월|일|부록|번호)$|(?:그림|단계|실험|시료|샘플|모델|영역|구역|지점|그룹|유형|사례|버전|레벨|페이지|방정식)$/;
 const ABBREV=/^(?:fig|figs|eq|eqs|tab|tabs|sec|secs|no|nos|vol|vols|pp|p|ch|chap|ver|v|vs|approx|ca|ex|ref|refs)$/i;
 const HANGUL=/[\u3131-\u318e\uac00-\ud7a3]/,CJK=/[\u3040-\u30ff\u3400-\u9fff]/;
 /* The citations of a translation, found by what its original cites (unitMarks): a number glued to the word before
    it ("있다1.", "달2,", "'번개'5,6를"), a superscript ("입니다 ²,⁷⁻¹⁰"), a bracket ("[12]"), a parenthesis where the
    original prints one, a number after "ref."; every number of it one the original cites, and nothing of it a
    quantity ("2개", "60%", "3.5", "SiO2", "2D"). A text whose original cites nothing gets none (a superscript of the
    list's numbers excepted). Returns the text with superscript digits written as digits and a space before a raised
    citation taken out, and the citations in that text: {start, end, numbers, raised, label}, raised where it stands
    as a superscript; a bracket or a parenthesis stays on the line and is part of it. */
 function citeSpans(text,marks){
  const src=String(text||''),spans=[],m=marks||{};
  const cited=m.numbers instanceof Set?m.numbers:new Set(Array.isArray(m.numbers)?m.numbers:[]);
  const limit=Number(m.max)||0,cites=Array.isArray(m.cites)?m.cites:[];
  if(!src||(!cited.size&&!(limit>0)))return {text:src,spans};
  const sup=c=>!!c&&SUP_DIGIT.includes(c),dig=c=>!!c&&c>='0'&&c<='9',any=c=>dig(c)||sup(c);
  const same=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
  // Where each number of a run ends: "8,9,13" is 8 | 8,9 | 8,9,13. Four digits or more is a quantity (a year).
  function runEnds(from,raised){
   const D=raised?sup:dig,ends=[];
   let j=from;while(j<src.length&&D(src[j])&&j-from<3)j++;
   if(any(src[j]))return ends;
   ends.push(j);
   for(;;){
    const s=src[j];if(!(s===','||/[–—‒−-]/.test(s)||(raised&&s==='⁻')))break;
    let p=j+1;if(s===','&&src[p]===' ')p++;
    let q=p;while(q<src.length&&D(src[q])&&q-p<3)q++;
    if(q===p||any(src[q]))break;
    ends.push(q);j=q;
   }
   return ends;
  }
  function after(end,raised){
   const c=src[end]||'',d=src[end+1]||'';
   if(!c)return true;
   if(any(c)||/[%‰°℃℉′″×~∼^=+*\/·]/.test(c)||/[A-Za-zµμΩÅ]/.test(c))return false;
   if(/[.:,]/.test(c)&&any(d))return false;
   if(/[–—‒−-]/.test(c)&&d&&!/\s/.test(d))return false;
   if(HANGUL.test(c)){const rest=src.slice(end,end+4);return !COUNTER.test(rest)&&(raised||PARTICLE.test(rest));}
   return true;
  }
  function judge(from,end,raised){
   const raw=src.slice(from,end),label=raised?[...raw].map(supValue).join(''):raw;
   const numbers=markerNumbers(label);
   if(!numbers.length)return null;
   if(cited.size?!numbers.every(n=>cited.has(n)):!(raised&&limit>0&&numbers.every(n=>n<=limit)))return null;
   if(!after(end,raised))return null;
   const prev=from>0?src[from-1]:'',before=src.slice(Math.max(0,from-32),from);
   const hit=kind=>({end,numbers,label,kind,raised:kind!=='bracket'&&kind!=='paren'&&kind!=='ref'});
   if(raised){
    const w=/\s$/.test(before)?'':latinWord(before);
    return w&&(formulaWord(w)||(m.formulas&&m.formulas.has((w+label).toLowerCase())))?null:hit('sup');
   }
   if(prev==='[')return src[end]===']'?hit('bracket'):null;
   if(prev==='(')return src[end]===')'&&cites.some(c=>!c.raised&&/[()]/.test(c.marker)&&same(c.numbers,numbers))?hit('paren'):null;
   if(/\s/.test(prev)){
    if(/(?:\b(?:refs?|references?)\.?|참고\s*문헌)\s$/i.test(before))return hit('ref');
    // Several numbers after a space, the same the original raises, where a clause ends: "주고받는다 2–3."
    const pp=before.slice(-2,-1),nx=src[end]||'';
    if(nx&&!/[.,;:!?)\]」』’”'"…。、]/.test(nx))return null;
    return numbers.length>=2&&pp&&!/[\s\d]/.test(pp)&&cites.some(c=>c.raised&&same(c.numbers,numbers))?hit('spaced'):null;
   }
   if(HANGUL.test(prev)||CJK.test(prev)){
    const run=/[\u3131-\u318e\uac00-\ud7a3]+$/.exec(before);
    return run&&LABEL_RUN.test(run[0])?null:hit('glued');
   }
   if(/[A-Za-z]/.test(prev)){const w=latinWord(before);return m.tokens&&m.tokens.has(w.toLowerCase()+'|'+numbers.join(','))?hit('glued'):null;}
   if(/['"’”»」』〉》)\]]/.test(prev))return hit('glued');
   if(/[.,;:]/.test(prev)){
    const pp=before.slice(-2,-1);
    if(!pp||/[\s\d]/.test(pp))return null;
    if(prev==='.'){const w=latinWord(before.slice(0,-1));if(w&&ABBREV.test(w))return /^refs?$/i.test(w)?hit('ref'):null;}
    return hit('glued');
   }
   return null;
  }
  let out='',i=0;
  while(i<src.length){
   const c=src[i],raised=sup(c);
   if(!any(c)||(i>0&&any(src[i-1]))){out+=c;i++;continue;}
   const ends=runEnds(i,raised);
   if(!ends.length){let j=i;while(j<src.length&&any(src[j]))j++;out+=src.slice(i,j);i=j;continue;}
   let hit=null;
   for(let k=ends.length;k>=1&&!hit;k--)hit=judge(i,ends[k-1],raised);
   if(!hit){out+=src.slice(i,ends[0]);i=ends[0];continue;}
   if(hit.kind==='bracket'||hit.kind==='paren'){
    const start=out.length-1;out+=hit.label+src[hit.end];
    spans.push({start,end:out.length,numbers:hit.numbers,raised:false,label:out.slice(start)});
    i=hit.end+1;continue;
   }
   // A raised citation stands against its word: a space the translation put before it goes.
   if(hit.raised&&out.length>=2&&/[^\s([{]\s$/.test(out.slice(-2)))out=out.slice(0,-1);
   const start=out.length;out+=hit.label;
   spans.push({start,end:out.length,numbers:hit.numbers,raised:hit.raised,label:hit.label});
   i=hit.end;
  }
  return {text:out,spans};
 }
 function pdfToFractions(rect,live){
  if(!okViewport(live)||!isRect4(rect))return null;
  const [a,b,c,d,e,f]=live.transform;
  const xs=[],ys=[];
  for(const [x,y] of [[rect[0],rect[1]],[rect[2],rect[1]],[rect[0],rect[3]],[rect[2],rect[3]]]){xs.push((a*x+c*y+e)/live.width);ys.push((b*x+d*y+f)/live.height);}
  const clamp=v=>Math.max(0,Math.min(1,v));
  return {fx0:clamp(Math.min(...xs)),fy0:clamp(Math.min(...ys)),fx1:clamp(Math.max(...xs)),fy1:clamp(Math.max(...ys))};
 }

 /* ---- prompts ---------------------------------------------------------------- */
 const termsRule=language=>/^english$/i.test(String(language))?'':` Keep technical terms, gene, protein, species and chemical names, method names, units and abbreviations in English as the paper writes them; write the rest in ${language}.`;
 const KIND_WORD={figure:'figure',table:'table',equation:'equation'};
 /* A figure, table or equation explained from its picture, with the caption and the sentences that point at it as
    the paper's own words about it. */
 function figurePrompt(kind,language='Korean'){
  const what=KIND_WORD[kind]||'figure';
  const shape=kind==='equation'
   ?'Say what the equation computes, then what each symbol stands for, then where the paper uses it. Write the symbols as plain text.'
   :kind==='table'
    ?'Say what the table compares, then read its main rows or columns, then the conclusion the paper draws from it.'
    :'Say what the figure shows overall, then walk through its panels or parts in order (axes, units, trends, what is compared), then the conclusion the paper draws from it.';
  return `You explain ONE ${what} of a research paper to a reader looking at it. You get its picture and, when known, its label, its caption and the sentences of the paper that refer to it.
${shape} Use the caption and the citing sentences for what the authors claim; read the picture for what it shows; say so when something cannot be read from the picture. Keep it short: at most 8 sentences or bullet points. Write in ${language}.${termsRule(language)} No heading, no preamble.`;
 }
 function figureInput(figure,{mentions=[],title=''}={}){
  const out=[];
  if(clean(title))out.push('PAPER: '+clean(title).slice(0,300));
  if(figure&&figure.label)out.push('LABEL: '+figure.label);
  if(figure&&figure.section)out.push('SECTION: '+clean(figure.section).slice(0,120));
  if(figure&&figure.caption)out.push('CAPTION: '+clean(figure.caption).slice(0,1500));
  if(figure&&figure.kind!=='figure'&&figure.text)out.push((figure.kind==='equation'?'EQUATION TEXT: ':'TABLE TEXT: ')+clean(figure.text).slice(0,1500));
  if(mentions.length){out.push('','SENTENCES THAT REFER TO IT:');for(const m of mentions.slice(0,4))out.push('[p. '+(m.page==null?'?':m.page+1)+'] '+clean(m.text).slice(0,500));}
  return out.join('\n');
 }
 // An equation written out as LaTeX from its picture.
 function latexPrompt(){
  return 'Write the equation in the picture as LaTeX. Answer with the LaTeX only: no $ signs, no code fence, no words. Leave out an equation number at its right edge.';
 }
 function cleanLatex(text){
  let t=String(text||'').trim();
  t=t.replace(/^```(?:latex|tex)?\s*/i,'').replace(/```\s*$/,'').trim();
  t=t.replace(/^\$\$?\s*/,'').replace(/\s*\$\$?$/,'').trim();
  t=t.replace(/^\\\[\s*/,'').replace(/\s*\\\]$/,'').trim();
  return t;
 }

 const api={textOf,nodeAt,rectsOf,runLines,unionByPage,pageView,pageCount,sectionOf,
  captionLabel,captionLabelEnd,isCaption,equationLabel,figures,figureAt,figureMentions,
  sentences,flatten,joinParts,chainOf,contextOfRun,
  referenceItems,citations,markerNumbers,citationAt,citationDetail,lineHeightOf,emWidth,fitFontSize,layoutBoxes,
  lineEntries,shapeOf,familyOf,faceOf,faceWidths,faceFrom,pageFaces,mixedFlags,styleIn,sameText,lineRoom,takeByWidth,
  translationUnits,unitsOnPage,splitByParts,pageBox,fractionToPdf,pdfToFractions,sentenceSpans,unitGlyphs,spanRects,alignSpans,unitMarks,citeSpans,
  figurePrompt,figureInput,latexPrompt,cleanLatex,keyOf};
 if(typeof module==='object'&&module.exports)module.exports=api;
 root.CustomStylePaperStructure=api;
})(typeof globalThis!=='undefined'?globalThis:this);

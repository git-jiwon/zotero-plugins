/* Infographic of a selected passage (the selection popup's 인포그래픽, key I).

   A picture of what the passage speaks of, with its explanation as text under it. The AI is asked (messages)
   for the passage's points as one JSON object (title, takeaway, numbers, steps, parts, caveat), then for one diagram as
   an SVG element: the things the passage is about as simple shapes, arrows for what happens to them, before and after
   or one condition against another side by side, a few short labels and no sentences. The answer is read (parse): a
   figure the passage does not contain is dropped, and the diagram is taken apart and made again from what a picture
   needs (sanitize): no script, no link, no image, no style sheet, no handler, no reference outside itself, its words set
   as text, and no more of it than a card can hold. render() puts the diagram on a white plate (the AI draws for white
   paper, so the plate stays white in the dark scheme) and the explanation under it as text; toPNG() draws the diagram
   with what it is under it, as an image for the clipboard; toMarkdown writes the explanation for the 설명 tab, a child
   note and the panel's conversation. 다시 그리기 asks for the diagram alone again (messages with picture: true).
   A card without a diagram (the AI drew none, or an early version of the card was kept) shows its explanation, with
   그림 그리기 to ask for one. */
(function(root){
 'use strict';
 const clean=v=>String(v==null?'':v).replace(/\s+/g,' ').trim();
 const LIMIT={title:80,takeaway:240,label:30,point:170,value:28,valueLabel:90,step:70,caveat:220};
 // A string field, cut at a word's end with "…" when the AI wrote more than a card holds.
 function cut(value,n){
  const s=clean(typeof value==='string'||typeof value==='number'?String(value):'');
  if(s.length<=n)return s;
  const head=s.slice(0,n-1),at=head.lastIndexOf(' ');
  return (at>n*0.6?head.slice(0,at):head).replace(/[\s,;:.]+$/,'')+'…';
 }
 const list=(value,n)=>Array.isArray(value)?value.slice(0,n):[];

 /* What the diagram is to be: a picture a reader takes in at once, never the explanation written out again. */
 const DRAW=[
  'The diagram shows the passage as a picture a reader takes in at a glance, the way a textbook figure or a graphical abstract does: the physical things it is about as simple shapes (a sample, a device, a layer, a surface, a cell, molecules as small circles or ball-and-stick, a heater, a lamp, a glow of plasma), arrows for what moves, changes or causes what, and before and after, or one condition against another, side by side. A process reads from left to right.',
  'It is a picture, not a text: no title, no sentence, no paragraph and no list in it. At most eight labels, each at most three words, next to what they name; a figure only as the passage gives it.',
  'One <svg> element with viewBox="0 0 480 H", H from 200 to 360, and a white background (#ffffff) under everything. Text at font-size 15 or more in a dark colour; soft fills, darker outlines, at most five colours.',
  'Only these elements: g, rect, circle, ellipse, line, polyline, polygon, path, text, tspan, defs, linearGradient, radialGradient, stop, marker. Arrowheads as a <marker> in <defs>, used with marker-end="url(#id)". Presentation attributes only (fill, stroke, stroke-width, opacity, transform, font-size, font-weight, text-anchor): no style element, no class, no script, no image, no foreignObject, no link, no font-family, no animation.'
 ];
 /* The question: the passage (with the sentences around it when the panel has read them, and the paper's title), and
    the shape of the answer. `language` is the language the reader set for answers. With `picture`, the diagram alone
    is asked for again (다시 그리기), with what the explanation already says of the passage (`about`). */
 function messages({text,page=0,context='',paperTitle='',language='Korean',picture=false,about=null}={}){
  const lang=String(language||'Korean');
  const known=[
   paperTitle?`The paper: "${clean(paperTitle).slice(0,300)}"`:'',
   context?`The text around the passage: "${clean(context).slice(0,1600)}"`:'',
   `The passage${page?` (p. ${page})`:''}: "${clean(text).slice(0,6000)}"`
  ];
  if(picture){
   const said=about&&typeof about==='object'?[about.title,about.takeaway].map(clean).filter(Boolean).join(' — '):'';
   const system='You draw one diagram that shows a passage of a research paper as a picture, as an SVG element. Answer with the <svg> element alone: no prose, no Markdown, no code fence.';
   const lines=[...known,said?`What it says: "${said.slice(0,400)}"`:'',
    `Write the labels in ${lang}; keep technical terms, symbols, units and names as the paper writes them.`,
    'Use only what the passage and the text around it say. Draw it afresh, as a picture a reader understands at once.',
    ...DRAW].filter(Boolean);
   return [{role:'system',content:system},{role:'user',content:lines.join('\n')}];
  }
  const system='You turn a passage of a research paper into one infographic for the researcher reading it: its points as one JSON object, then one diagram that shows it as a picture, as an SVG element. Answer with the JSON object and then the <svg> element, and nothing else: no prose, no Markdown, no code fence.';
  const lines=[...known,
   `Write every string in ${lang}; keep technical terms, symbols, units and names as the paper writes them.`,
   'Use only what the passage and the text around it say. Every phrase short: a label is at most four words, a step at most six, a point at most twelve.',
   'First this JSON object:',
   '{"title": the subject of the passage in at most eight words,',
   ' "takeaway": its single most important point, in one sentence,',
   ' "numbers": up to four figures that appear in the passage itself, each {"value": the figure with its unit as written (e.g. "80%", "95 °C", "3.2-fold"), "label": what it measures, a few words}; never compute, round or invent one; [] when the passage gives none,',
   ' "steps": three to five short phrases in order when the passage describes a process, a method or a chain of cause and effect; [] otherwise,',
   ' "parts": two to four parts that fit the passage, such as background, method, result and meaning, each {"label": the part\'s name, one or two words, "points": one or two short points}; leave out a part the passage does not speak to,',
   ' "caveat": one short limitation or condition the passage states, or ""}',
   'Then the diagram.',
   ...DRAW
  ].filter(Boolean);
  return [{role:'system',content:system},{role:'user',content:lines.join('\n')}];
 }

 // The first JSON object of an answer: in the first code fence that holds one, else in the answer as it is.
 function firstObject(raw){
  const s=String(raw==null?'':raw);
  let body=s;
  for(const m of s.matchAll(/```[A-Za-z]*\s*([\s\S]*?)```/g))if(m[1].includes('{')){body=m[1];break;}
  const a=body.indexOf('{');if(a<0)return null;
  let depth=0,quoted=false,escaped=false;
  for(let i=a;i<body.length;i++){
   const c=body[i];
   if(quoted){if(escaped)escaped=false;else if(c==='\\')escaped=true;else if(c==='"')quoted=false;continue;}
   if(c==='"')quoted=true;
   else if(c==='{')depth++;
   else if(c==='}'&&--depth===0){try{const o=JSON.parse(body.slice(a,i+1));return o&&typeof o==='object'&&!Array.isArray(o)?o:null;}catch(_){return null;}}
  }
  return null;
 }
 // The digits of a figure ("3.2-fold" → ["3.2"]; "1,200 K" → ["1200"]), and whether each is in the passage.
 const digitsOf=value=>(String(value).match(/\d+(?:[.,]\d+)*/g)||[]).map(d=>d.replace(/,(?=\d{3}\b)/g,''));
 function inPassage(value,source){
  const text=String(source||'').replace(/(\d),(?=\d{3}\b)/g,'$1');
  const ds=digitsOf(value);
  // A figure stands whole: "4" is not the 4 of "4.5", nor "5" its 5.
  return ds.length>0&&ds.every(d=>new RegExp('(^|[^\\d.,])'+d.replace(/[.]/g,'\\.')+'(?!\\d|[.,]\\d)').test(text));
 }
 // Where the diagram is in an answer: from <svg to its </svg>; null when there is none, or it is not finished.
 function svgSpan(s){
  const a=s.search(/<svg[\s>]/i);if(a<0)return null;
  const b=s.toLowerCase().indexOf('</svg>',a);
  return b>a?{a,b:b+6}:null;
 }
 /* The card, read from the AI's answer, or null for an answer with nothing a card could show. `source` is the
    passage: a figure whose digits are not in it is left out. The diagram is found first, so a brace inside it is
    never taken for the object's. */
 function parse(raw,{source=''}={}){
  const s=String(raw==null?'':raw),span=svgSpan(s);
  const o=firstObject(span?s.slice(0,span.a)+'\n'+s.slice(span.b):s);
  return normalize(o||(span?{}:null),{source,svg:span?s.slice(span.a,span.b):undefined});
 }
 /* The card from an object, the AI's or one kept: every field checked and cut again, the diagram (`svg`, else the
    object's own) sanitized again, so a kept card is trusted no more than a new answer. */
 function normalize(o,{source='',svg}={}){
  if(!o||typeof o!=='object'||Array.isArray(o))return null;
  const g={
   title:cut(o.title,LIMIT.title),
   takeaway:cut(o.takeaway,LIMIT.takeaway),
   numbers:list(o.numbers,6).map(x=>x&&typeof x==='object'?{value:cut(x.value,LIMIT.value),label:cut(x.label,LIMIT.valueLabel)}:null)
    .filter(x=>x&&x.value&&/\d/.test(x.value)&&(!source||inPassage(x.value,source))).slice(0,4),
   steps:list(o.steps,5).map(x=>cut(x,LIMIT.step)).filter(Boolean),
   parts:list(o.parts,4).map(x=>x&&typeof x==='object'?{label:cut(x.label,LIMIT.label),points:list(x.points,2).map(p=>cut(p,LIMIT.point)).filter(Boolean)}:null)
    .filter(x=>x&&x.label&&x.points.length),
   caveat:cut(o.caveat,LIMIT.caveat),
   svg:sanitize(svg!==undefined?svg:o.svg)
  };
  // One step is no flow.
  if(g.steps.length<2)g.steps=[];
  if(!g.takeaway&&!g.numbers.length&&!g.steps.length&&!g.parts.length&&!g.svg)return null;
  return g;
 }
 // The diagram of an answer that is one alone (다시 그리기): its sanitized markup, '' for none.
 function pictureOf(raw){
  const s=String(raw==null?'':raw),span=svgSpan(s);
  return span?sanitize(s.slice(span.a,span.b)):'';
 }

 /* The card's explanation as Markdown: the 설명 tab, a child note, the clipboard and the conversation read it. `t`
    translates the card's own headings. */
 function toMarkdown(g,{t=s=>s}={}){
  if(!g)return '';
  const out=[];
  if(g.title)out.push('## '+g.title);
  if(g.takeaway)out.push('**'+g.takeaway+'**');
  if(g.numbers.length)out.push(t('핵심 수치')+'\n'+g.numbers.map(n=>'- **'+n.value+'** '+n.label).join('\n'));
  if(g.steps.length)out.push(t('흐름')+'\n'+g.steps.map((s,i)=>(i+1)+'. '+s).join('\n'));
  for(const p of g.parts)out.push('**'+p.label+'**\n'+p.points.map(x=>'- '+x).join('\n'));
  if(g.caveat)out.push(t('단서')+': '+g.caveat);
  return out.join('\n\n');
 }

 /* The same words without Markdown's marks, for a highlight's memo: Zotero shows a comment as it is written. */
 function toPlain(g,{t=s=>s}={}){
  if(!g)return '';
  const out=[],head=[g.title,g.takeaway].filter(Boolean).join('\n');
  if(head)out.push(head);
  if(g.numbers.length)out.push(t('핵심 수치')+'\n'+g.numbers.map(n=>'• '+[n.value,n.label].filter(Boolean).join(' ')).join('\n'));
  if(g.steps.length)out.push(t('흐름')+'\n'+g.steps.map((s,i)=>(i+1)+'. '+s).join('\n'));
  for(const p of g.parts)out.push(p.label+'\n'+p.points.map(x=>'• '+x).join('\n'));
  if(g.caveat)out.push(t('단서')+': '+g.caveat);
  return out.join('\n\n');
 }

 /* ---- The diagram ----
    Read as text (readTree: tags, attributes, words; a comment, a declaration or a processing instruction is passed
    over), then made again from what is allowed (cleanTree), written back as plain SVG (serialize) and drawn with
    createElementNS (build). What is not on these lists does not reach the page. */
 const HTML='http://www.w3.org/1999/xhtml',SVG='http://www.w3.org/2000/svg';
 const FONT='"Segoe UI","Malgun Gothic",-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Noto Sans KR",system-ui,sans-serif';
 const MAX={chars:80000,nodes:600,depth:16,text:80,words:1600,d:12000,points:6000,size:4000};
 // The elements a diagram is made of, with the attributes each may carry besides the painting ones (PAINT).
 const SHAPES={
  g:[],defs:[],
  rect:['x','y','width','height','rx','ry'],circle:['cx','cy','r'],ellipse:['cx','cy','rx','ry'],
  line:['x1','y1','x2','y2'],polyline:['points'],polygon:['points'],path:['d'],
  text:['x','y','dx','dy'],tspan:['x','y','dx','dy'],
  linearGradient:['id','x1','y1','x2','y2','gradientUnits','gradientTransform','spreadMethod'],
  radialGradient:['id','cx','cy','r','fx','fy','gradientUnits','gradientTransform','spreadMethod'],
  stop:['offset','stop-color','stop-opacity'],
  marker:['id','viewBox','refX','refY','markerWidth','markerHeight','orient','markerUnits']
 };
 const PAINT=['fill','stroke','stroke-width','stroke-linecap','stroke-linejoin','stroke-dasharray','stroke-dashoffset','stroke-miterlimit',
  'stroke-opacity','fill-opacity','fill-rule','opacity','transform','marker-start','marker-mid','marker-end',
  'font-size','font-weight','font-style','text-anchor','dominant-baseline','letter-spacing'];
 // What may stand inside what: words only in text, a stop only in a gradient.
 const DRAWN=['g','defs','rect','circle','ellipse','line','polyline','polygon','path','text','linearGradient','radialGradient','marker'];
 const INSIDE={svg:DRAWN,g:DRAWN,defs:DRAWN,marker:DRAWN,text:['tspan'],tspan:['tspan'],linearGradient:['stop'],radialGradient:['stop']};
 const MARKS=new Set(['rect','circle','ellipse','line','polyline','polygon','path','text']);
 const NUMBER=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
 const LENGTH=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?(?:px|%)?$/i;
 const NUMBERS=/^[\d\s,.eE+-]*$/;
 const PATH=/^\s*[Mm][MmZzLlHhVvCcSsQqTtAa\d\s,.eE+-]*$/;
 const TRANSFORM=/^(?:\s*(?:matrix|translate|scale|rotate|skewX|skewY)\s*\([\d\s,.eE+-]*\)\s*,?)*\s*$/;
 const COLOR=/^(?:#[\da-f]{3,4}|#[\da-f]{6}|#[\da-f]{8}|(?:rgba?|hsla?)\(\s*[\d.]+(?:deg|%)?\s*(?:[,\s]\s*[\d.]+%?\s*){2}(?:[,/]\s*[\d.]+%?\s*)?\)|[a-z]{3,24})$/i;
 const ID=/^[A-Za-z][\w-]{0,40}$/,REF=/^url\(\s*#([A-Za-z][\w-]{0,40})\s*\)$/;
 const WORDS={'stroke-linecap':['butt','round','square'],'stroke-linejoin':['miter','round','bevel','arcs','miter-clip'],'fill-rule':['nonzero','evenodd'],
  'font-weight':['normal','bold','bolder','lighter','100','200','300','400','500','600','700','800','900'],'font-style':['normal','italic','oblique'],
  'text-anchor':['start','middle','end'],
  'dominant-baseline':['auto','middle','central','hanging','alphabetic','mathematical','ideographic','text-top','text-bottom','text-before-edge','text-after-edge'],
  gradientUnits:['userSpaceOnUse','objectBoundingBox'],markerUnits:['strokeWidth','userSpaceOnUse'],spreadMethod:['pad','reflect','repeat']};
 const LENGTHS=new Set(['x','y','width','height','rx','ry','cx','cy','r','x1','y1','x2','y2','fx','fy','dx','dy','refX','refY','markerWidth','markerHeight',
  'stroke-width','stroke-dashoffset','stroke-miterlimit','letter-spacing','font-size','offset']);
 const SHARES=new Set(['opacity','fill-opacity','stroke-opacity','stop-opacity']);
 const ENTITY={lt:'<',gt:'>',amp:'&',quot:'"',apos:"'"};
 const decode=s=>String(s).replace(/&(#x[\da-f]{1,6}|#\d{1,7}|[a-z]+);/gi,(all,e)=>{
  if(e[0]==='#'){const n=e[1]==='x'||e[1]==='X'?parseInt(e.slice(2),16):parseInt(e.slice(1),10);return n>0&&n<0x110000&&!(n>=0xd800&&n<0xe000)?String.fromCodePoint(n):'';}
  return Object.prototype.hasOwnProperty.call(ENTITY,e)?ENTITY[e]:all;});
 /* The markup as a tree of {tag, attrs, kids} and {text}. A "<" that opens no tag is a character of the words; an
    element left open ends with the markup. null for none, or for more than a card can hold. */
 function readTree(markup){
  const s=String(markup||'');
  if(!s||s.length>MAX.chars)return null;
  const top={tag:'',attrs:{},kids:[]},stack=[top];
  const TAG=/<(\/?)([A-Za-z][\w.:-]*)((?:\s+[^\s=/>"']+(?:\s*=\s*(?:"[^"<]*"|'[^'<]*'))?)*)\s*(\/?)>/y;
  const ATTR=/\s+([^\s=/>"']+)(?:\s*=\s*(?:"([^"<]*)"|'([^'<]*)'))?/g;
  let i=0,nodes=0,words='';
  const flush=()=>{if(words){stack[stack.length-1].kids.push({text:decode(words)});words='';}};
  while(i<s.length){
   const lt=s.indexOf('<',i);
   if(lt<0){words+=s.slice(i);break;}
   if(lt>i){words+=s.slice(i,lt);i=lt;}
   const skip=(open,close)=>{if(!s.startsWith(open,i))return false;const e=s.indexOf(close,i+open.length);i=e<0?s.length:e+close.length;return true;};
   if(s.startsWith('<![CDATA[',i)){const e=s.indexOf(']]>',i);words+=s.slice(i+9,e<0?s.length:e).replace(/&/g,'&amp;');i=e<0?s.length:e+3;continue;}
   if(skip('<!--','-->')||skip('<?','?>')||skip('<!','>'))continue;
   TAG.lastIndex=i;const m=TAG.exec(s);
   if(!m){words+='&lt;';i++;continue;}
   flush();i=TAG.lastIndex;
   const [,closing,name,attrText,self]=m;
   if(closing){for(let k=stack.length-1;k>0;k--)if(stack[k].tag===name){stack.length=k;break;}continue;}
   if(++nodes>MAX.nodes)return null;
   const attrs={};ATTR.lastIndex=0;let a;
   while((a=ATTR.exec(attrText)))attrs[a[1]]=decode(a[2]!==undefined?a[2]:a[3]!==undefined?a[3]:'');
   const node={tag:name,attrs,kids:[]};
   stack[stack.length-1].kids.push(node);
   if(!self&&stack.length<=MAX.depth)stack.push(node);
  }
  flush();
  return top;
 }
 // The declarations of a style attribute that are painting ones; a transform is the attribute's alone.
 function styleOf(raw){
  const out={};
  for(const part of String(raw||'').split(';')){
   const at=part.indexOf(':');if(at<0)continue;
   const k=part.slice(0,at).trim().toLowerCase(),v=part.slice(at+1).replace(/!important/i,'').trim();
   if(k!=='transform'&&PAINT.includes(k))out[k]=v;
  }
  return out;
 }
 // A value an attribute may have, as it is to be written; null for one it may not have.
 function valueOf(name,raw,ids){
  const v=clean(raw);if(!v||v.length>MAX.d)return null;
  if(name==='id')return ID.test(v)?v:null;
  if(name==='d')return PATH.test(v)?v:null;
  if(name==='points')return v.length<=MAX.points&&NUMBERS.test(v)?v:null;
  if(name==='viewBox'){const n=v.split(/[\s,]+/).map(Number);return n.length===4&&n.every(Number.isFinite)&&n[2]>0&&n[3]>0&&n[2]<=MAX.size&&n[3]<=MAX.size?n.join(' '):null;}
  if(name==='transform'||name==='gradientTransform')return v.length<=400&&TRANSFORM.test(v)?v:null;
  if(name==='stroke-dasharray')return v==='none'||(v.length<=120&&NUMBERS.test(v))?v:null;
  if(name==='orient')return v==='auto'||v==='auto-start-reverse'||NUMBER.test(v)?v:null;
  if(name==='fill'||name==='stroke'||/^marker-/.test(name)){
   const u=REF.exec(v);if(u)return ids.has(u[1])?`url(#${u[1]})`:null;
   return /^marker-/.test(name)?(v==='none'?v:null):(COLOR.test(v)?v:null);
  }
  if(name==='stop-color')return COLOR.test(v)?v:null;
  if(SHARES.has(name)){const n=/%$/.test(v)?Number(v.slice(0,-1))/100:Number(v);return Number.isFinite(n)?String(Math.max(0,Math.min(1,n))):null;}
  if(LENGTHS.has(name)){if(!LENGTH.test(v))return null;const n=parseFloat(v);return Math.abs(n)<=MAX.size*4?v:null;}
  if(WORDS[name])return WORDS[name].includes(v)?v:null;
  return null;
 }
 /* The tree made again from what is allowed: the first svg element, its viewBox (or one from its width and height),
    and under it what may stand where, each with the attributes it may have and their values checked. A reference
    goes only to a gradient or a marker the diagram itself defines. Type smaller than a card can read is set larger.
    null when too little is left to see. */
 function cleanTree(tree){
  const svg=(tree&&tree.kids||[]).find(n=>n.tag&&n.tag.toLowerCase()==='svg');
  if(!svg)return null;
  const ids=new Set();
  (function find(n){for(const k of n.kids||[]){if(k.tag&&/^(?:linearGradient|radialGradient|marker)$/.test(k.tag)&&ID.test(clean(k.attrs.id)))ids.add(clean(k.attrs.id));if(k.kids)find(k);}})(svg);
  let box=valueOf('viewBox',svg.attrs.viewBox||svg.attrs.viewbox,ids);
  if(!box){const w=parseFloat(svg.attrs.width),h=parseFloat(svg.attrs.height);if(w>0&&h>0&&w<=MAX.size&&h<=MAX.size)box=`0 0 ${w} ${h}`;}
  if(!box)return null;
  const smallest=Math.max(10,14*Number(box.split(' ')[2])/480);
  let count=0,marks=0,words=0;
  function attrsOf(tag,attrs){
   const allowed=new Set([...(SHAPES[tag]||[]),...PAINT]),out={};
   // A style attribute's painting wins over the attribute, as it does in a browser.
   for(const [k,v] of Object.entries({...attrs,...styleOf(attrs.style)})){
    if(!allowed.has(k))continue;
    let value=valueOf(k,v,ids);if(value===null)continue;
    if(k==='font-size')value=String(Math.round(Math.max(smallest,Math.min(smallest*5,parseFloat(value)))*10)/10);
    out[k]=value;
   }
   return out;
  }
  function walk(n,depth){
   const out=[],may=INSIDE[n.tag]||[];
   for(const k of n.kids||[]){
    if(k.text!==undefined){
     if(n.tag!=='text'&&n.tag!=='tspan')continue;
     const s=k.text.replace(/\s+/g,' ');if(!s.trim()||words>=MAX.words)continue;
     const piece=(s.length>MAX.text?s.slice(0,MAX.text-1)+'…':s).slice(0,MAX.words-words);
     words+=piece.length;out.push({text:piece});continue;
    }
    if(!may.includes(k.tag)||++count>MAX.nodes)continue;
    if(MARKS.has(k.tag))marks++;
    out.push({tag:k.tag,attrs:attrsOf(k.tag,k.attrs),kids:depth<MAX.depth?walk(k,depth+1):[]});
   }
   return out;
  }
  const kids=walk({tag:'svg',kids:svg.kids},1);
  if(marks<3)return null;
  return {tag:'svg',attrs:{viewBox:box,...attrsOf('svg',svg.attrs)},kids};
 }
 const esc=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
 function serialize(n){
  if(n.text!==undefined)return esc(n.text);
  const attrs=Object.entries(n.attrs).map(([k,v])=>` ${k}="${esc(v)}"`).join('');
  return (n.tag==='svg'?`<svg xmlns="${SVG}"${attrs}>`:`<${n.tag}${attrs}>`)+n.kids.map(serialize).join('')+`</${n.tag}>`;
 }
 // The diagram of an answer, made again from what is allowed, as plain SVG markup; '' when nothing is left of it.
 function sanitize(markup){
  if(typeof markup!=='string'||!markup)return '';
  try{const tree=cleanTree(readTree(markup));return tree?serialize(tree):'';}catch(_){return '';}
 }
 const treeOf=g=>{if(!g||typeof g.svg!=='string'||!g.svg)return null;try{return cleanTree(readTree(g.svg));}catch(_){return null;}};
 /* The tree as elements of `doc`. Its ids take a prefix of their own, and its references with them, so two diagrams on
    one page never take each other's arrowheads. */
 let builds=0;
 function build(doc,tree){
  const prefix='sc-ig'+(++builds)+'-';
  const make=(n,parent)=>{
   if(n.text!==undefined){parent.appendChild(doc.createTextNode(n.text));return null;}
   const node=doc.createElementNS(SVG,n.tag);
   for(const [k,v] of Object.entries(n.attrs))node.setAttribute(k,k==='id'?prefix+v:String(v).replace(/^url\(#/,'url(#'+prefix));
   for(const kid of n.kids)make(kid,node);
   if(parent)parent.appendChild(node);
   return node;
  };
  return make(tree,null);
 }
 // The diagram as an SVG element as wide as where it is put, its height from its own shape; null for a card without one.
 function picture(doc,g,{t=s=>s}={}){
  const tree=treeOf(g);if(!tree)return null;
  const svg=build(doc,tree),label=g.title||t('인포그래픽');
  svg.setAttribute('class','sc-ig-picture');svg.setAttribute('role','img');svg.setAttribute('aria-label',label);
  svg.setAttribute('font-family',FONT);svg.setAttribute('width','100%');svg.removeAttribute('height');
  const name=doc.createElementNS(SVG,'title');name.textContent=label;svg.insertBefore(name,svg.firstChild);
  const [, ,w,h]=tree.attrs.viewBox.split(' ').map(Number);
  try{svg.style.aspectRatio=`${w} / ${h}`;}catch(_){}
  return svg;
 }
 // The explanation as text: its title, the key message, the figures as chips, the steps in order, the parts, the caveat.
 function explain(doc,parent,g,{t=s=>s}={}){
  const make=(tag,cls,at,text)=>{const n=doc.createElementNS(HTML,tag);if(cls)n.setAttribute('class',cls);if(text!==undefined)n.textContent=text;at.appendChild(n);return n;};
  const box=make('div','sc-ig-text',parent);
  if(g.title)make('p','sc-ig-title',box,g.title);
  if(g.takeaway)make('p','sc-ig-takeaway',box,g.takeaway);
  if(g.numbers.length){
   const row=make('ul','sc-ig-numbers',box);row.setAttribute('aria-label',t('핵심 수치'));
   for(const n of g.numbers){const li=make('li','sc-ig-num',row);make('strong','sc-ig-num-value',li,n.value);if(n.label)make('span','sc-ig-num-label',li,n.label);}
  }
  if(g.steps.length){make('p','sc-ig-head',box,t('흐름'));const ol=make('ol','sc-ig-steps',box);for(const s of g.steps)make('li','',ol,s);}
  if(g.parts.length){
   const parts=make('div','sc-ig-parts',box);
   for(const p of g.parts){const sec=make('section','sc-ig-part',parts);make('p','sc-ig-part-name',sec,p.label);const ul=make('ul','',sec);for(const x of p.points)make('li','',ul,x);}
  }
  if(g.caveat){const p=make('p','sc-ig-caveat',box);make('strong','',p,t('단서'));p.appendChild(doc.createTextNode(' '+g.caveat));}
  return box;
 }
 /* The card drawn into `host` (an element of the reader's document): the diagram on its plate, then the explanation.
    Every word is set as text (textContent). `drawing`: the diagram is being asked for again, and the plate says so.
    Returns the figure that holds it. */
 function render(doc,host,g,{t=s=>s,drawing=false}={}){
  host.replaceChildren();
  if(!g)return null;
  const box=doc.createElementNS(HTML,'figure');
  box.setAttribute('class','sc-ig');box.setAttribute('aria-label',t('인포그래픽'));
  host.appendChild(box);
  const pic=drawing?null:picture(doc,g,{t});
  if(pic||drawing){
   const plate=doc.createElementNS(HTML,'div');plate.setAttribute('class','sc-ig-plate');box.appendChild(plate);
   if(pic)plate.appendChild(pic);
   else{plate.setAttribute('data-drawing','true');const wait=doc.createElementNS(HTML,'p');wait.setAttribute('class','sc-ig-wait');wait.setAttribute('role','status');wait.textContent=t('그림을 그리는 중…');plate.appendChild(wait);}
  }
  explain(doc,box,g,{t});
  return box;
 }
 // A line cut with "…" to fit `width` on the canvas.
 function fit(ctx,text,width){
  let s=String(text||'');if(!(ctx.measureText(s).width>width))return s;
  while(s.length>1&&ctx.measureText(s+'…').width>width)s=s.slice(0,-1);
  return s+'…';
 }
 /* The diagram as a PNG data address, `width` wide at `scale` times its pixels, on white, with what it is under it:
    its title, then its page and the paper. '' for a card without a diagram, or where the document cannot draw one. */
 async function toPNG(doc,g,{width=960,scale=2,t=s=>s,page=0,source=''}={}){
  const win=doc&&doc.defaultView,tree=treeOf(g);
  if(!tree||!win||typeof win.XMLSerializer!=='function'||typeof win.Image!=='function')return '';
  const [x0,y0,w,h]=tree.attrs.viewBox.split(' ').map(Number);
  const W=Math.round(width),H=Math.round(W*h/w);
  const svg=build(doc,tree);
  svg.setAttribute('width',String(W));svg.setAttribute('height',String(H));svg.setAttribute('font-family',FONT);
  const white=doc.createElementNS(SVG,'rect');
  for(const [k,v] of [['x',x0],['y',y0],['width',w],['height',h],['fill','#ffffff']])white.setAttribute(k,String(v));
  svg.insertBefore(white,svg.firstChild);
  const xml=new win.XMLSerializer().serializeToString(svg);
  const img=new win.Image();
  await new Promise((done,fail)=>{img.onload=()=>done();img.onerror=()=>fail(new Error('The picture could not be drawn.'));img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(xml);});
  const where=[page?t('{0}쪽').replace('{0}',String(page)):'',clean(source)].filter(Boolean).join(' · ');
  const band=where?66:44;
  const canvas=doc.createElementNS(HTML,'canvas');
  canvas.width=Math.round(W*scale);canvas.height=Math.round((H+band)*scale);
  const ctx=canvas.getContext('2d');if(!ctx)return '';
  ctx.scale(scale,scale);
  ctx.fillStyle='#ffffff';ctx.fillRect(0,0,W,H+band);
  ctx.drawImage(img,0,0,W,H);
  ctx.fillStyle='#e2e5ea';ctx.fillRect(16,H,W-32,1);
  ctx.fillStyle='#1d1f24';ctx.font=`600 16px ${FONT}`;ctx.fillText(fit(ctx,g.title||t('인포그래픽'),W-32),16,H+28);
  if(where){ctx.fillStyle='#575d69';ctx.font=`13px ${FONT}`;ctx.fillText(fit(ctx,where,W-32),16,H+50);}
  return String(canvas.toDataURL('image/png')||'');
 }

 const api={messages,parse,normalize,pictureOf,sanitize,toMarkdown,toPlain,render,toPNG,inPassage,firstObject};
 if(typeof module==='object'&&module.exports)module.exports=api;
 root.CustomStyleInfographic=api;
})(typeof globalThis!=='undefined'?globalThis:this);

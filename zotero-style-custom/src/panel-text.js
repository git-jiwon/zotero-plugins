/* The panel's words, to work with: the summary, the answers, the card over the paper and the translation column.

   A drag over them selects them, Ctrl+C (⌘C) copies them, and a menu opens beside them, the one a selection on the
   page gets: 설명 · 인포그래픽 · 번역 · 사전 · 이 부분에 대해 묻기, and 복사 · 메모에 넣기 · 하위 노트로 저장. The right button
   opens it where it was pressed; with nothing selected there, it is about the whole answer or summary under the pointer.

   Zotero's reader lets nothing outside its own text boxes be selected: a listener on its window (focus-manager.js)
   prevents the default of every pointerdown, and Firefox then sends no mousedown, which is what a selection starts
   from. A press on the panel's words is kept from reaching that listener. A press on anything else, a button or a link
   among the words too, goes on to it as before. Its copy listener puts a selected annotation on the clipboard whatever
   is selected here: this one, which runs after it, puts the words there.

   What the lines of the menu are and do is reader-assist.js's (ctx.lines, ctx.sourceOf). */
(function(root){
 'use strict';
 // Words with the menu; words that can be selected and copied only (what a figure, a row or a card beside the page says).
 const TEXT='.sc-ra .sc-ra-md,.sc-ra .sc-st-terms,.sc-ra-inline .sc-ra-md,.sc-ra-inline-quote,.sc-tc-body';
 const PLAIN='.sc-ra-pre,.sc-fig-caption,.sc-fig-pcap,.sc-thumb-cap,.sc-pin-cap,.sc-lb-cap,.sc-cite-entry-text,.sc-st-comment,.sc-st-quote-text,.sc-st-cite-title,.sc-st-cite-raw,.sc-st-abstract,.sc-cc-abstract,.sc-cc-raw,.sc-cc-quote-text,.sc-cite-card .sc-ra-md';
 const ANY=TEXT+','+PLAIN;
 // What the words are said in: a bubble or a card, whose edge is as good a place for the right button as its words.
 const AROUND='.sc-ra-msg,.sc-ra-summary,.sc-st-brief,.sc-ra-inline-msg';
 // A press here is the button's, the link's or the box's own.
 const PRESSED='button,a,input,textarea,select,summary,[contenteditable="true"],[role="link"]';
 const BOX='input,textarea,[contenteditable="true"]';
 // Exchanges being picked to go (startSelect): a press picks, and nothing is read out of them.
 const PICKING='.sc-ra-selgroup';
 // Not words of the text: the controls among it. A page number in an answer is a button and a word of it.
 const SKIP='[hidden],svg,.sc-ra-actions,.sc-ra-chips,button:not(.sc-ra-cite)';
 // What stands on a line of its own.
 const BLOCK='p,li,h1,h2,h3,h4,h5,h6,dt,dd,div,blockquote,pre,section,article,figcaption,.sc-tc-cap-lead,.sc-tc-cap-rest,.sc-tc-panel';
 const tagOf=node=>String(node&&node.nodeName||'').toUpperCase();
 const elementOf=node=>node&&node.nodeType===1?node:node&&node.parentNode||null;
 const near=(node,what)=>{const e=elementOf(node);return e&&typeof e.closest==='function'?e.closest(what):null;};

 /* ---- the words of a selection ---------------------------------------------------- */
 // Each run of text inside the range, in order, with where in its node it starts.
 function piecesOf(range){
  const {startContainer:from,startOffset:a,endContainer:to,endOffset:b}=range,out=[];let on=false,done=false;
  const walk=node=>{
   if(done)return;
   if(node.nodeType===3){
    const text=String(node.data===undefined?node.nodeValue||'':node.data);let start=0,end=text.length;
    if(node===from){on=true;start=a;}
    if(on){if(node===to)end=b;if(end>start)out.push({node,start,text:text.slice(start,end)});}
    if(node===to)done=true;
    return;
   }
   if(node.nodeType!==1)return;
   if(on&&tagOf(node)==='BR'){out.push({node,start:0,text:'\n'});return;}
   const kids=Array.from(node.childNodes);
   for(let i=0;i<=kids.length;i++){
    if(node===from&&i===a)on=true;
    if(node===to&&i===b){done=true;return;}
    if(i<kids.length)walk(kids[i]);
    if(done)return;
   }
  };
  walk(range.commonAncestorContainer||common(from,to));
  return out;
 }
 function common(a,b){let n=elementOf(a);while(n&&!(n===b||n.contains(b)))n=n.parentNode;return n||elementOf(a);}
 const firstText=node=>{for(const c of node.childNodes){if(c.nodeType===3){if(String(c.data||'').trim())return c;continue;}const t=c.nodeType===1?firstText(c):null;if(t)return t;}return null;};
 /* The words as they are read: a paragraph to a line and a blank line between paragraphs, the items of a list under each
    other with their "- " or number, a term with its meaning, and none of the buttons among them. */
 const counts=p=>{const host=elementOf(p.node);return !!near(host,ANY)&&!near(host,SKIP);};
 /* A page number among the words is a button: where the browser leaves it out of the selection, and so makes two of it,
    it is put back. */
 function between(a,b){
  const gap=piecesOf({startContainer:a.endContainer,startOffset:a.endOffset,endContainer:b.startContainer,endOffset:b.startOffset}).filter(counts),said=gap.filter(p=>p.text.trim());
  return said.length&&said.every(p=>near(p.node,'.sc-ra-cite'))?gap:[];
 }
 function textOf(ranges){
  const lines=[],list=Array.isArray(ranges)?ranges:[ranges];
  for(const p of list.flatMap((r,i)=>[...(i?between(list[i-1],r):[]),...piecesOf(r)])){
   const host=elementOf(p.node);if(!counts(p))continue;
   const block=near(host,BLOCK),last=lines[lines.length-1];
   if(last&&last.block===block){last.text+=p.text;continue;}
   const item=near(host,'li,dt,dd');
   lines.push({block,item,text:p.text,whole:p.start===0&&!!item&&firstText(item)===p.node});
  }
  const said=lines.map(l=>({...l,text:l.text.replace(/[ \t\u00a0]+/g,' ').replace(/ ?\n ?/g,'\n').trim()})).filter(l=>l.text);
  const mark=l=>{const tag=tagOf(l.item),list=l.item&&l.item.parentNode;return tag!=='LI'||!l.whole?'':tagOf(list)==='OL'?Array.from(list.children).indexOf(l.item)+1+'. ':'- ';};
  const joint=(a,b)=>tagOf(a.item)==='DT'&&tagOf(b.item)==='DD'?' — ':(a.item&&b.item)||(b.block&&b.block.matches('.sc-tc-panel,.sc-tc-cap-rest'))?'\n':'\n\n';
  return said.map((l,i)=>(i?joint(said[i-1],l):'')+(said.length>1?mark(l):'')+l.text).join('');
 }
 const wholeRange=node=>({startContainer:node,startOffset:0,endContainer:node,endOffset:node.childNodes.length,commonAncestorContainer:node});
 const wordsOf=node=>node?textOf([wholeRange(node)]):'';
 // The paragraph the words stand in, or a term with its meaning: which of a word's senses is meant.
 const aroundOf=range=>{const b=near(range.startContainer,BLOCK);return !b||!near(b,ANY)?'':tagOf(b)==='DT'?[b,b.nextElementSibling].map(wordsOf).filter(Boolean).join(' — '):wordsOf(b);};

 /* ---- a selection held over a redraw ---------------------------------------------- */
 const textNodes=node=>{const out=[],dig=n=>{for(const c of n.childNodes){if(c.nodeType===3)out.push(c);else if(c.nodeType===1)dig(c);}};dig(node);return out;};
 const lengthOf=n=>String(n.data||'').length;
 // How many letters of the block come before the point, and the point after that many.
 function offsetIn(block,node,offset){
  let n=0;
  for(const t of textNodes(block)){
   if(t===node)return n+offset;
   if(node.nodeType===1&&!before(t,node,offset))return n;
   n+=lengthOf(t);
  }
  return n;
 }
 // Whether a text stands before the point (node, offset) of an element.
 function before(text,node,offset){
  let n=text;while(n&&n.parentNode!==node)n=n.parentNode;
  if(n)return Array.from(node.childNodes).indexOf(n)<offset;
  return !!(text.compareDocumentPosition(node)&4);
 }
 function pointAt(block,offset){
  let n=offset,last=null;
  for(const t of textNodes(block)){const len=lengthOf(t);if(n<=len)return [t,n];n-=len;last=t;}
  return last&&n===0?[last,lengthOf(last)]:null;
 }

 function create(ctx){
  const {el,log}=ctx,states=new WeakMap();
  const selectionOf=doc=>{try{return typeof doc.getSelection==='function'?doc.getSelection():doc.defaultView.getSelection();}catch(_){return null;}};
  const boxOf=node=>{try{const r=node.getBoundingClientRect();return r&&(r.width>0||r.height>0)?r:null;}catch(_){return null;}};
  // The part of the words in sight: the box round their lines, cut to what they scroll in.
  function sightOf(ranges,block){
   const rects=[];
   for(const r of ranges)try{for(const c of r.getClientRects())if(c.width>0&&c.height>0)rects.push(c);}catch(_){}
   if(!rects.length)return boxOf(block);
   const pane=boxOf(near(block,'.sc-ra-body,.sc-ra-inline-body,.sc-tc-body')),top=pane?pane.top:-Infinity,bottom=pane?pane.bottom:Infinity;
   const seen=rects.filter(r=>r.bottom>top&&r.top<bottom);if(!seen.length)return null;
   const at=(k,f)=>f(...seen.map(r=>r[k])),last=seen.reduce((a,r)=>r.bottom>a.bottom?r:a);
   return {left:at('left',Math.min),right:at('right',Math.max),top:Math.max(top,at('top',Math.min)),bottom:Math.min(bottom,at('bottom',Math.max)),cx:(last.left+last.right)/2};
  }
  /* What is selected in the panel's words, or null. Firefox makes a range of each stretch between things that cannot be
     selected, so they are read together. */
  function selected(session,what=TEXT){
   const sel=selectionOf(session.doc);if(!sel||sel.isCollapsed||!sel.rangeCount)return null;
   const ranges=[];for(let i=0;i<sel.rangeCount;i++)ranges.push(sel.getRangeAt(i));
   const block=near(ranges[0].startContainer,what)||near(ranges[ranges.length-1].endContainer,what);if(!block||near(block,PICKING))return null;
   const text=textOf(ranges);
   return text?{text,block,ranges,around:aroundOf(ranges[0])}:null;
  }
  function clear(session){try{const sel=selectionOf(session.doc);if(sel&&selected(session,ANY))sel.removeAllRanges();}catch(error){log(error);}}
  /* Where the caret stands in the question box, an editable <div>: Firefox puts it before the first letter of one that is
     given the keyboard again. A text field keeps its own. */
  function caretIn(doc,box){
   try{
    const sel=box&&tagOf(box)==='DIV'&&selectionOf(doc),r=sel&&sel.rangeCount?sel.getRangeAt(0):null;
    return r&&box.contains(r.startContainer)&&box.contains(r.endContainer)?[r.startContainer,r.startOffset,r.endContainer,r.endOffset]:null;
   }catch(_){return null;}
  }
  // The keyboard back to a box, with the caret where it was: after the last word when that place is gone.
  function focusBox(doc,box,caret=null){
   try{
    box.focus({preventScroll:true});if(tagOf(box)!=='DIV')return;
    const sel=selectionOf(doc),r=doc.createRange();
    if(caret&&box.contains(caret[0])&&box.contains(caret[2])){r.setStart(caret[0],caret[1]);r.setEnd(caret[2],caret[3]);}else{r.selectNodeContents(box);r.collapse(false);}
    sel.removeAllRanges();sel.addRange(r);
   }catch(_){}
  }

  /* ---- the menu ------------------------------------------------------------------ */
  const isOpen=session=>{const st=states.get(session);return !!(st&&st.menu);};
  function close(session,{drop=false}={}){
   const st=states.get(session);if(!st)return;
   if(st.menu){
    const back=st.back,caret=st.backCaret,active=session.doc.activeElement,inside=!!active&&st.menu.contains(active);
    try{st.menu.remove();}catch(_){}
    st.menu=null;st.keys=[];st.at=null;st.back=st.backCaret=null;
    if(inside&&back&&back.isConnected)focusBox(session.doc,back,caret);
   }
   if(drop)clear(session);
  }
  /* at: {point:true,x,y} where the right button was pressed, or the box of the selected words, which it stands under
     (over them when there is no room under them), inside what the words are in when that is wide enough. */
  function place(session,st){
   const m=st.menu,at=st.at,doc=session.doc,win=doc.defaultView;if(!m||!at)return;
   const vw=Number(doc.documentElement.clientWidth)||Number(win.innerWidth)||1000,vh=Number(doc.documentElement.clientHeight)||Number(win.innerHeight)||700;
   const w=Number(m.offsetWidth)||208,h=Number(m.offsetHeight)||240,top=ctx.top+4,foot=vh-8;let x,y;
   if(at.point){x=at.x+w>vw-8?at.x-w:at.x;y=at.y+h>foot?at.y-h:at.y;}
   else{
    const in_=boxOf(near(st.block,'.sc-ra,.sc-tc,.sc-ra-inline'));x=at.cx-w/2;
    if(in_&&in_.width>=w+16)x=Math.max(in_.left+8,Math.min(in_.right-w-8,x));
    y=at.bottom+6;if(y+h>foot)y=at.top-6-h>=top?at.top-6-h:foot-h;
   }
   m.style.left=Math.round(Math.max(8,Math.min(vw-w-8,x)))+'px';m.style.top=Math.round(Math.max(top,Math.min(foot-h,y)))+'px';
  }
  function open(session,source,at){
   const st=states.get(session);if(!st||session.destroyed)return false;
   close(session);
   let groups=[];try{groups=(ctx.lines(session,source)||[]).filter(g=>g&&g.length);}catch(error){log(error);}
   if(!groups.length)return false;
   try{ctx.opening&&ctx.opening(session);}catch(error){log(error);}
   const doc=session.doc,menu=el(doc,'div',{'class':'sc-tm','data-sc-ra':'1',role:'group','aria-label':ctx.t('선택한 글로 할 일')});
   if(source.name)el(doc,'p',{'class':'sc-tm-about',text:source.name},menu);
   for(const lines of groups){
    const group=el(doc,'div',{'class':'sc-tm-group',role:'group','data-tabstop':'1'},menu);
    for(const line of lines){
     const {id,key=null,run,keep=false,...look}=line,b=ctx.menuItem(doc,group,{cls:'sc-tm-line',...look});
     b.setAttribute('data-do',id);
     const act=()=>{
      const failed=error=>{close(session);ctx.failed(session,error);};
      let out;try{out=run(b);}catch(error){failed(error);return;}
      if(out&&typeof out.then==='function')out.then(null,failed);
      if(!keep)close(session);
     };
     b.addEventListener('click',event=>{event.stopPropagation();act();});
     if(key)st.keys.push({matches:key,run:act});
    }
   }
   (doc.body||doc.documentElement).appendChild(menu);
   // Opened with the right button while a text box has the focus: the menu's keys would be typed into it.
   const active=doc.activeElement;
   if(active&&near(active,BOX))try{st.backCaret=caretIn(doc,active);menu.setAttribute('tabindex','-1');menu.focus({preventScroll:true});st.back=active;}catch(error){log(error);}
   st.menu=menu;st.at=at;st.ranges=source.ranges||null;st.block=source.block;place(session,st);
   return true;
  }
  // A line that stays a moment to say it is done (복사됨, 저장됨), then goes with the menu it is in.
  function done(session,button,label,ms=700){
   const st=states.get(session),menu=st&&st.menu,n=button&&button.querySelector('.sc-ra-mi-label');if(!menu)return;
   if(n)n.textContent=label;
   const away=()=>{if(st.menu===menu)close(session);};
   try{session.doc.defaultView.setTimeout(away,ms);}catch(_){away();}
  }

  /* ---- presses, keys and copies --------------------------------------------------- */
  /* A press that selected nothing leaves the keyboard where it was, in the PDF or the question box, as it did while
     Zotero stopped every press here. */
  function giveBack(press){
   const had=press.had,doc=press.block.ownerDocument;
   if(!had||had===doc.body||had===doc.activeElement||!had.isConnected)return;
   if(near(had,BOX)===had)focusBox(doc,had,press.caret);else try{had.focus({preventScroll:true});}catch(_){}
  }
  // The left button; with Ctrl on a Mac it is the right one.
  const primary=event=>!event.button&&!(event.ctrlKey&&ctx.isMac());
  function attach(session){
   const doc=session.doc,win=doc.defaultView,st={menu:null,at:null,keys:[],ranges:null,block:null,back:null,backCaret:null,press:null,last:null};
   states.set(session,st);
   const on=(target,type,fn,capture)=>ctx.on(session,target,type,event=>{try{return fn(event);}catch(error){log(error);}},capture);
   on(doc,'pointerdown',event=>{
    if(st.menu&&!near(event.target,'.sc-tm'))close(session);
    const block=near(event.target,ANY),free=block&&!near(event.target,PRESSED)&&!near(block,PICKING);
    if(!near(event.target,'.sc-tm'))st.last=free?block:null;
    const had=doc.activeElement,caret=caretIn(doc,had);
    // What was selected goes with the press, as on the page: pressed inside it, a drag would carry the words away.
    if(primary(event)&&!event.shiftKey&&!near(event.target,'.sc-tm,'+PRESSED))clear(session);
    st.press=free&&primary(event)?{block,at:Date.now(),had,caret}:null;
   },true);
   // On its way up, after everything of the panel's own and before Zotero's listener on the window.
   on(doc,'pointerdown',event=>{if(st.press&&primary(event))event.stopPropagation();},false);
   st.release=()=>{
    const press=st.press;st.press=null;if(!press)return;
    // The browser settles the selection after this event: a press inside the last one takes it back only then.
    win.setTimeout(()=>{
     if(session.destroyed||st.press)return;
     const got=selected(session);
     if(!got){if(!selected(session,ANY))giveBack(press);return;}
     const box=sightOf(got.ranges,got.block);if(!box)return;
     open(session,{...ctx.sourceOf(session,got.block),...got,rect:box},{...box});
    },0);
   };
   on(doc,'mouseup',event=>{if(primary(event))st.release();else st.press=null;},true);
   on(doc,'contextmenu',event=>{
    if(near(event.target,'.sc-tm')){event.preventDefault();event.stopPropagation();return;}
    close(session);
    if(near(event.target,BOX))return;
    const host=near(event.target,AROUND),block=near(event.target,TEXT)||(host&&host.querySelector('.sc-ra-md,.sc-st-terms'));
    if(!block||near(block,PICKING))return;
    event.preventDefault();event.stopPropagation();
    let got=selected(session);
    // Pressed beside another text than the one selected: it is about the text under the pointer.
    if(got&&got.block!==block&&!got.ranges.some(r=>{try{return r.intersectsNode(block);}catch(_){return false;}})){clear(session);got=null;}
    const at={point:true,x:Number(event.clientX)||0,y:Number(event.clientY)||0},source=ctx.sourceOf(session,block);
    if(got)open(session,{...source,...got,rect:sightOf(got.ranges,got.block)||boxOf(block)},at);
    else{
     // In the translation column, the paragraph under the pointer; of the short summary, all its lines.
     const one=block.matches('.sc-tc-body')?near(event.target,'.sc-tc-p'):near(block,'.sc-st-lines')||block,text=one?wordsOf(one):'';
     if(text)open(session,{...source,text,block:one,whole:true,name:source.all||'',rect:boxOf(one)},at);
    }
   },true);
   on(win,'copy',event=>{
    const active=doc.activeElement;if(active&&/^(INPUT|TEXTAREA)$/.test(tagOf(active)))return;
    const got=selected(session,ANY),data=event.clipboardData;if(!got||!data)return;
    try{data.clearData();}catch(_){}
    data.setData('text/plain',got.text);event.preventDefault();event.stopPropagation();close(session);
   },true);
   on(doc,'scroll',event=>{
    if(!st.menu||near(event.target,'.sc-tm'))return;
    if(st.at.point||!st.ranges){close(session);return;}
    const box=sightOf(st.ranges,st.block);
    if(box&&st.block&&st.block.isConnected){st.at={...box};place(session,st);}else close(session);
   },true);
   on(win,'blur',()=>{st.press=null;},false);
   on(win,'resize',()=>close(session),false);
  }
  // The button let go over the paper, which is a document of its own and hears it instead.
  function release(session){const st=states.get(session);if(st&&st.press)st.release();}
  function detach(session){close(session);states.delete(session);}
  /* A key while the menu is open is the menu's; Ctrl+A (⌘A) after a press on some words takes all of that text, which
     Zotero's reader would leave alone. */
  function key(session,event){
   const st=states.get(session);if(!st||!event)return false;
   const stop=()=>{try{event.preventDefault();event.stopPropagation();}catch(_){}return true;};
   if(st.menu){
    if(event.key==='Escape'){close(session);return stop();}
    const hit=!event.defaultPrevented&&st.keys.find(k=>{try{return !!k.matches(event);}catch(_){return false;}});
    if(hit){hit.run();return stop();}
   }
   if(isAll(event)&&st.last&&st.last.isConnected&&!near(event.target,BOX)){
    const sel=selectionOf(session.doc);if(!sel||typeof sel.selectAllChildren!=='function')return false;
    close(session);sel.selectAllChildren(st.last);return stop();
   }
   return false;
  }
  const isAll=event=>(event.ctrlKey||event.metaKey)&&!event.altKey&&!event.shiftKey&&(event.code==='KeyA'||String(event.key||'').toLowerCase()==='a');
  // Being dragged over right now: a text drawn again under the pointer would lose what it has of the selection.
  const holding=(session,node)=>{const st=states.get(session),p=st&&st.press;return !!p&&Date.now()-p.at<20000&&!!node&&(node===p.block||node.contains(p.block));};
  /* `draw` makes the texts of `host` again; what was selected in them is selected after it, when the words are still
     there (an answer that grew at its end, a conversation with one more answer). `of(text)` says whose a text is where
     others can come in before it: a message, a kept explanation. */
  function keep(session,host,draw,of=null){
   const doc=session.doc,sel=selectionOf(doc),list=()=>Array.from(host.querySelectorAll('.sc-ra-md,.sc-st-terms'));let was=null;
   try{
    if(sel&&!sel.isCollapsed&&sel.rangeCount===1){
     const r=sel.getRangeAt(0),all=host.matches('.sc-ra-md')?[host]:list(),a=all.findIndex(n=>n.contains(r.startContainer)),b=all.findIndex(n=>n.contains(r.endContainer));
     if(a>=0&&b>=0)was={a,b,of:of?[of(all[a]),of(all[b])]:[],from:offsetIn(all[a],r.startContainer,r.startOffset),to:offsetIn(all[b],r.endContainer,r.endOffset),text:String(r)};
    }
   }catch(error){log(error);was=null;}
   const out=draw();
   if(!was)return out;
   try{
    const all=host.matches('.sc-ra-md')?[host]:list(),there=(whose,at)=>whose&&all.find(n=>of(n)===whose)||all[at],first=there(was.of[0],was.a),last=there(was.of[1],was.b);
    const s=first&&pointAt(first,was.from),e=last&&pointAt(last,was.to);
    if(s&&e){
     const r=doc.createRange();r.setStart(s[0],s[1]);r.setEnd(e[0],e[1]);
     if(String(r)===was.text){sel.removeAllRanges();sel.addRange(r);const st=states.get(session);if(st&&st.menu&&st.ranges){st.ranges=[r];st.block=first;}}
    }
   }catch(error){log(error);}
   return out;
  }
  return {attach,detach,release,open,close,isOpen,key,selected,holding,keep,done,focusBox};
 }
 const api={create,textOf,wordsOf,TEXT,PLAIN};
 root.CustomStylePanelText=api;if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);

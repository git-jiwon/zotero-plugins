import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {parseHTML} from 'linkedom';
const require=createRequire(import.meta.url);
const PT=require('../src/panel-text.js');
const settle=(ms=5)=>new Promise(r=>setTimeout(r,ms));

const ANSWER=`<div class="sc-ra-md"><p>The charge falls <strong>fast</strong> above 40% (Results, <button class="sc-ra-cite">p. 2</button>).  Water carries
 it away.</p><h4 class="sc-ra-h">Numbers</h4><ul class="sc-ra-list"><li>The spheres are 2 mm wide.</li><li>They fall 1 m.</li></ul></div>`;
const PAGE=`<html><body>
<section class="sc-ra"><div class="sc-ra-body">
 <article class="sc-ra-msg" id="first">${ANSWER}<div class="sc-ra-chips"><button>How was it set?</button></div><div class="sc-ra-actions"><button>copy</button></div></article>
 <article class="sc-ra-msg" id="second"><div class="sc-ra-md"><p>A second answer.</p></div></article>
 <section class="sc-st-brief"><ol class="sc-st-lines"><li class="sc-ra-md"><p>What was asked.</p></li><li class="sc-ra-md"><p>What was done.</p></li><li class="sc-ra-md"><p>What was found.</p></li></ol></section>
 <section class="sc-st-brief"><dl class="sc-st-terms"><dt>acoustic trap</dt><dd>Sound that holds a sphere in the air.</dd><dt>humidity</dt><dd>Water in the air.</dd></dl></section>
 <article class="sc-st-row" id="row"><button class="sc-st-quote"><span>Words of the paper.</span></button><p class="sc-st-comment">A comment on the page.</p></article>
 <div class="sc-ra-selgroup"><article class="sc-ra-msg"><div class="sc-ra-md"><p>Being picked.</p></div></article></div>
</div><div class="sc-ra-composer"><div class="sc-ra-input" contenteditable="true">typing</div></div></section>
<aside class="sc-tc"><div class="sc-tc-body"><h3 class="sc-tc-p">Results</h3><p class="sc-tc-p">The spheres were dropped.</p>
 <p class="sc-tc-p" data-sheet="1"><span class="sc-tc-cap-lead">Fig. 1. The charge.</span><span class="sc-tc-cap-rest"><span class="sc-tc-panel" data-mark="(a)">(a) The set-up.</span><span class="sc-tc-panel" data-mark="(b)">(b) The charge.</span></span></p></div></aside>
<main id="elsewhere"><p>Nothing of ours.</p></main></body></html>`;
// Texts of a node, in order; the ones with something in them.
const texts=node=>[...node.childNodes].flatMap(n=>n.nodeType===3?[n]:n.nodeType===1?texts(n):[]).filter(n=>n.data.trim());
const textWith=(root,words)=>texts(root).find(t=>t.data.includes(words));
// A range, as much of one as the module asks for: linkedom has none.
class Span{
 constructor(a,i,b,j,rects){Object.assign(this,{startContainer:a,startOffset:i,endContainer:b,endOffset:j});this.rects=rects||[{left:40,right:160,top:200,bottom:216,width:120,height:16}];}
 setStart(n,i){this.startContainer=n;this.startOffset=i;}setEnd(n,i){this.endContainer=n;this.endOffset=i;}
 selectNodeContents(n){this.setStart(n,0);this.setEnd(n,n.childNodes.length);}collapse(start){if(start)this.setEnd(this.startContainer,this.startOffset);else this.setStart(this.endContainer,this.endOffset);}
 getClientRects(){return this.rects;}
 intersectsNode(n){return n.contains(this.startContainer)||n.contains(this.endContainer);}
 toString(){const all=[],doc=this.startContainer.ownerDocument,walk=n=>{for(const c of n.childNodes)c.nodeType===3?all.push(c):walk(c);};walk(doc.body);
  const a=all.indexOf(this.startContainer),b=all.indexOf(this.endContainer);return all.slice(a,b+1).map((t,k,l)=>t.data.slice(k===0?this.startOffset:0,k===l.length-1?this.endOffset:undefined)).join('');}
}
const from=(root,start,end=start)=>{const a=textWith(root,start),b=textWith(root,end);return new Span(a,a.data.indexOf(start),b,b.data.indexOf(end)+end.length);};

test('the words of a selection read as they stand: paragraphs apart, list items under each other with their mark, page numbers kept, no button among them',()=>{
 const {document:doc}=parseHTML(PAGE),first=doc.querySelector('#first');
 assert.equal(PT.wordsOf(first),'The charge falls fast above 40% (Results, p. 2). Water carries\nit away.\n\nNumbers\n\n- The spheres are 2 mm wide.\n- They fall 1 m.');
 assert.equal(PT.textOf(from(first,'falls','Results')),'falls fast above 40% (Results');
 // Part of one item is no list; from the middle of one to the next, the whole one has its mark.
 assert.equal(PT.textOf(from(first,'2 mm')),'2 mm');
 assert.equal(PT.textOf(from(first,'2 mm','They fall')),'2 mm wide.\n- They fall');
 // Over the edge of the answer: its chips and icons, and what is not ours, are left out.
 assert.equal(PT.textOf(from(doc.body,'They fall','A second')),'- They fall 1 m.\n\nA second');
 assert.equal(PT.textOf(from(doc.body,'dropped','Nothing of')),'dropped.\n\nFig. 1. The charge.\n(a) The set-up.\n(b) The charge.');
 assert.equal(PT.wordsOf(doc.querySelector('.sc-st-lines')),'1. What was asked.\n2. What was done.\n3. What was found.');
 assert.equal(PT.wordsOf(doc.querySelector('.sc-st-terms')),'acoustic trap — Sound that holds a sphere in the air.\nhumidity — Water in the air.');
 assert.equal(PT.wordsOf(doc.querySelector('#elsewhere')),'');
});

test('a selection the browser made two of at a page number is one again; two that are apart stay two',()=>{
 const {document:doc}=parseHTML(PAGE),first=doc.querySelector('#first'),before=textWith(first,'(Results'),after=textWith(first,'Water carries');
 const a=new Span(before,0,before,before.data.length),b=new Span(after,0,after,after.data.indexOf('Water'));
 assert.equal(PT.textOf([a,b]),'above 40% (Results, p. 2).');
 assert.equal(PT.textOf([from(first,'The charge'),from(first,'Numbers')]),'The charge\n\nNumbers','what was not selected between them is not brought in');
});

// The module on a page of its own, with what reader-assist.js lends it stood in for.
function panel({mac=false}={}){
 const {document:doc,window:win}=parseHTML(PAGE);
 if(doc.defaultView!==win)Object.defineProperty(doc,'defaultView',{configurable:true,get:()=>win});
 let ranges=[];
 const sel={get isCollapsed(){return !ranges.length;},get rangeCount(){return ranges.length;},getRangeAt:i=>ranges[i],removeAllRanges(){ranges=[];},addRange(r){ranges=[r];},
  selectAllChildren(n){const t=texts(n);ranges=[new Span(t[0],0,t.at(-1),t.at(-1).data.length)];}};
 doc.getSelection=()=>sel;doc.createRange=()=>new Span(null,0,null,0);
 let active=null;Object.defineProperty(doc,'activeElement',{configurable:true,get:()=>active||doc.body});
 const session={doc},listening=[],ran=[],opened=[],failed=[];let answer=null;
 const el=(d,tag,props={},parent=null)=>{const n=d.createElement(tag);for(const [k,v] of Object.entries(props)){if(v===null||v===undefined||v===false)continue;if(k==='text')n.textContent=v;else n.setAttribute(k,v===true?'':String(v));}if(tag==='div'&&/sc-tm\b/.test(props.class||''))n.focus=()=>{active=n;};if(parent)parent.appendChild(n);return n;};
 const texts_=PT.create({el,log:error=>{throw error;},t:s=>s,top:41,isMac:()=>mac,
  on:(s,target,type,fn,capture)=>{target.addEventListener(type,fn,!!capture);listening.push([target,type,fn,!!capture]);},
  menuItem:(d,parent,{cls,mark,label})=>{const b=el(d,'button',{type:'button','class':cls,[mark[0]]:mark[1]},parent);el(d,'span',{'class':'sc-ra-mi-label',text:label},b);return b;},
  sourceOf:(s,node)=>({all:'The whole of it',id:(node.closest('article')||node).id||''}),
  lines:(s,source)=>{opened.push(source);const line=(id,more)=>({id,label:id,mark:['data-safe','view'],run:b=>{ran.push(id);return answer&&answer(b);},...more});
   return [[line('explain',{key:e=>e.key==='e'}),line('ask',{key:e=>e.key==='a'&&!e.ctrlKey})],[line('copy',{keep:true})]];},
  failed:(s,error)=>failed.push(error.message)});
 texts_.attach(session);
 const reached=[];for(const type of ['pointerdown','contextmenu','click','keydown'])win.addEventListener(type,()=>reached.push(type));
 const fire=(node,type,more={})=>{const e=new win.Event(type,{bubbles:true,cancelable:true});Object.assign(e,{button:0,clientX:100,clientY:300},more);node.dispatchEvent(e);return e;};
 const box=(node,r)=>{node.getBoundingClientRect=()=>({width:r.right-r.left,height:r.bottom-r.top,...r});};
 return {doc,win,session,sel,texts:texts_,ran,opened,failed,reached,fire,box,select:(...list)=>{ranges=list;},menu:()=>doc.querySelector('.sc-tm'),answer:fn=>{answer=fn;},focus:n=>{active=n;},active:()=>active,
  drag:async(node,range)=>{fire(node,'pointerdown',{clientX:40});ranges=[range];fire(node,'mouseup',{clientX:160});await settle();}};
}

test('a press on the words is kept from Zotero\'s listener, which would stop the selection; one on a button, a box, a text being picked or anything else goes on to it, and so does the right button',()=>{
 const f=panel(),$=s=>f.doc.querySelector(s),goes=(node,more)=>{f.reached.length=0;f.fire(node,'pointerdown',more);return f.reached.includes('pointerdown');};
 for(const s of ['#first p','#first li','.sc-st-lines p','.sc-st-terms dd','.sc-tc-body p','.sc-st-comment'])assert.equal(goes($(s)),false,s);
 for(const s of ['#first .sc-ra-cite','#first .sc-ra-chips button','.sc-ra-input','.sc-st-quote span','.sc-ra-selgroup p','#elsewhere p','.sc-ra-body'])assert.equal(goes($(s)),true,s);
 assert.equal(goes($('#first p'),{button:2}),true,'the browser keeps what is selected under a right press Zotero has stopped');
 assert.equal(goes($('#first p'),{ctrlKey:true}),false);
 const m=panel({mac:true});m.fire(m.doc.querySelector('#first p'),'pointerdown',{ctrlKey:true});assert.deepEqual(m.reached,['pointerdown'],'Ctrl with the button is the right one on a Mac');
});

test('a drag opens the menu under what it selected, inside the panel; the next press, Escape, a scroll out of sight and another size close it',async()=>{
 const f=panel(),first=f.doc.querySelector('#first'),p=first.querySelector('p');
 f.box(f.doc.querySelector('.sc-ra'),{left:20,right:440,top:41,bottom:700});
 await f.drag(p,from(first,'The charge'));
 const menu=f.menu();assert.ok(menu);assert.deepEqual([...menu.querySelectorAll('button')].map(b=>b.getAttribute('data-do')),['explain','ask','copy']);
 assert.equal(f.opened.at(-1).text,'The charge');assert.match(f.opened.at(-1).around,/^The charge falls fast above 40%/);assert.equal(f.opened.at(-1).id,'first');
 assert.equal(menu.querySelector('.sc-tm-about'),null,'what is selected needs no name');
 assert.deepEqual([menu.style.left,menu.style.top],['28px','222px'],'under the words, not over the panel\'s edge');
 f.fire(p,'pointerdown');assert.equal(f.menu(),null);
 // A press that selects nothing opens nothing.
 f.select();f.fire(p,'mouseup');await settle();assert.equal(f.menu(),null);
 await f.drag(p,from(first,'The charge'));assert.ok(f.menu());
 const esc=Object.assign(new f.win.Event('keydown',{cancelable:true}),{key:'Escape'});assert.equal(f.texts.key(f.session,esc),true);assert.equal(esc.defaultPrevented,true);assert.equal(f.menu(),null);
 assert.equal(f.texts.key(f.session,Object.assign(new f.win.Event('keydown',{cancelable:true}),{key:'Escape'})),false,'with no menu it is not this one\'s');
 // It goes with its words while they are in sight.
 await f.drag(p,from(first,'The charge'));const rects=f.sel.getRangeAt(0).rects;f.box(f.doc.querySelector('.sc-ra-body'),{left:20,right:440,top:90,bottom:600});
 rects[0]={left:40,right:160,top:150,bottom:166,width:120,height:16};f.fire(f.doc.querySelector('.sc-ra-body'),'scroll');assert.equal(f.menu().style.top,'172px');
 rects[0]={left:40,right:160,top:20,bottom:36,width:120,height:16};f.fire(f.doc.querySelector('.sc-ra-body'),'scroll');assert.equal(f.menu(),null);
 rects[0]={left:40,right:160,top:200,bottom:216,width:120,height:16};
 await f.drag(p,from(first,'The charge'));f.win.dispatchEvent(new f.win.Event('resize'));assert.equal(f.menu(),null);
 // Pressed again inside what is selected: it is let go first, so the drag selects anew. Not with Shift, which makes it
 // longer, nor by the right button or a button's own press, and Zotero's own selections are left alone.
 const kept=(node,more)=>{f.select(from(first,'The charge'));f.fire(node,'pointerdown',more);return !f.sel.isCollapsed;};
 assert.deepEqual([kept(p),kept(p,{shiftKey:true}),kept(p,{button:2}),kept(first.querySelector('.sc-ra-chips button')),kept(f.doc.querySelector('.sc-ra-body'))],[false,true,true,true,false]);
 f.select(from(f.doc.querySelector('#elsewhere'),'Nothing'));f.fire(p,'pointerdown');assert.equal(f.sel.isCollapsed,false);
 // A comment, a caption, an abstract: selected and copied, with no menu.
 const row=f.doc.querySelector('#row');await f.drag(row.querySelector('p'),from(row,'A comment'));assert.equal(f.menu(),null);
});

test('the right button opens the menu where it is pressed: on what is selected, else on the whole answer, paragraph or list under it; in a text box and elsewhere it is left alone',async()=>{
 const f=panel(),first=f.doc.querySelector('#first'),second=f.doc.querySelector('#second'),right=(node,more={})=>f.fire(node,'contextmenu',{button:2,clientX:300,clientY:260,...more});
 let e=right(first.querySelector('li'));
 assert.equal(e.defaultPrevented,true);assert.equal(f.menu().querySelector('.sc-tm-about').textContent,'The whole of it');
 assert.deepEqual([f.menu().style.left,f.menu().style.top],['300px','260px']);
 assert.equal(f.opened.at(-1).whole,true);assert.match(f.opened.at(-1).text,/^The charge falls[\s\S]*- They fall 1 m\.$/);
 right(first.querySelector('.sc-ra-actions'));assert.match(f.opened.at(-1).text,/^The charge falls/,'the bubble round the words is as good a place');
 // On a selection: that one. On another answer: that answer, and the selection is let go.
 f.select(from(first,'falls fast'.slice(0,5)));right(first.querySelector('p'));assert.equal(f.opened.at(-1).text,'falls');assert.equal(f.menu().querySelector('.sc-tm-about'),null);
 right(second.querySelector('p'));assert.equal(f.opened.at(-1).text,'A second answer.');assert.equal(f.sel.isCollapsed,true);
 // The column gives its paragraph, a caption with its panels; the short summary all its lines.
 right(f.doc.querySelector('.sc-tc-panel'));assert.equal(f.opened.at(-1).text,'Fig. 1. The charge.\n(a) The set-up.\n(b) The charge.');
 right(f.doc.querySelector('.sc-st-lines p'));assert.equal(f.opened.at(-1).text,'1. What was asked.\n2. What was done.\n3. What was found.');
 for(const s of ['.sc-ra-input','#elsewhere p','.sc-ra-selgroup p']){const n=f.opened.length;e=right(f.doc.querySelector(s));assert.equal(e.defaultPrevented,false,s);assert.equal(f.menu(),null,s);assert.equal(f.opened.length,n);}
 // Near the foot and the right edge it opens the other way.
 Object.defineProperty(f.doc.documentElement,'clientWidth',{value:900});Object.defineProperty(f.doc.documentElement,'clientHeight',{value:700});
 right(first.querySelector('p'),{clientX:880,clientY:690});assert.deepEqual([f.menu().style.left,f.menu().style.top],['672px','450px']);
 // With the caret in the question box, the menu's keys are the menu's; the caret goes back when it closes.
 const input=f.doc.querySelector('.sc-ra-input');let back=0;input.focus=()=>{back++;f.focus(input);};f.focus(input);
 right(first.querySelector('p'));assert.equal(f.active(),f.menu());f.texts.close(f.session);assert.equal(back,1);assert.equal(f.active(),input);
});

test('a line\'s key runs it and closes the menu; copy stays a moment to say it is done; what fails is said',async()=>{
 const f=panel(),first=f.doc.querySelector('#first'),p=first.querySelector('p'),key=(k,more={})=>{const e=Object.assign(new f.win.Event('keydown',{cancelable:true}),{key:k,target:p},more);return [f.texts.key(f.session,e),e.defaultPrevented];};
 await f.drag(p,from(first,'The charge'));assert.deepEqual(key('q'),[false,false]);assert.ok(f.menu());
 assert.deepEqual(key('e'),[true,true]);assert.deepEqual(f.ran,['explain']);assert.equal(f.menu(),null);assert.deepEqual(key('e'),[false,false],'without the menu the key is not taken');
 await f.drag(p,from(first,'The charge'));f.answer(b=>{f.texts.done(f.session,b,'Copied',20);});
 f.fire(f.menu().querySelector('[data-do="copy"]'),'click');assert.match(f.menu().textContent,/Copied/);await settle(40);assert.equal(f.menu(),null);
 await f.drag(p,from(first,'The charge'));f.answer(()=>Promise.reject(new Error('no clipboard')));
 f.fire(f.menu().querySelector('[data-do="copy"]'),'click');await settle();assert.deepEqual(f.failed,['no clipboard']);assert.equal(f.menu(),null);
 // Ctrl+A takes the whole of the text last pressed, and none when the last press was elsewhere or the caret is in a box.
 f.fire(p,'pointerdown');f.select();f.fire(p,'mouseup');await settle();
 assert.deepEqual(key('a',{ctrlKey:true}),[true,true]);assert.match(PT.textOf(f.sel.getRangeAt(0)),/^The charge falls[\s\S]*They fall 1 m\.$/);
 assert.deepEqual(key('a',{ctrlKey:true,target:f.doc.querySelector('.sc-ra-input')}),[false,false]);
 // Let go over the paper, a document of its own: the menu comes all the same, once.
 f.fire(p,'pointerdown');f.select(from(first,'fast'));f.texts.release(f.session);await settle();assert.ok(f.menu());f.texts.close(f.session);
 f.texts.release(f.session);await settle();assert.equal(f.menu(),null);
 // A press that selects nothing gives the keyboard back to the box that had it; one that selects keeps it for the menu.
 const input=f.doc.querySelector('.sc-ra-input');let back=0;input.focus=()=>back++;
 f.focus(input);f.fire(p,'pointerdown');f.select();f.focus(null);f.fire(p,'mouseup');await settle();assert.equal(back,1);
 f.focus(input);f.fire(p,'pointerdown');f.select(from(first,'fast'));f.focus(null);f.fire(p,'mouseup');await settle();assert.equal(back,1);assert.ok(f.menu());f.texts.close(f.session);
 // The caret with it, where it was among the words typed: Firefox gives an editable box the keyboard with the caret before the first letter.
 const words=input.firstChild,caret=()=>{const r=f.sel.getRangeAt(0);return [r.startContainer,r.startOffset,r.endOffset];};
 input.focus=()=>{f.focus(input);f.select(new Span(words,0,words,0));};
 f.focus(input);f.select(new Span(words,4,words,4));f.fire(p,'pointerdown');f.select();f.focus(null);f.fire(p,'mouseup');await settle();assert.equal(f.active(),input);assert.deepEqual(caret(),[words,4,4]);
 f.fire(p,'contextmenu',{button:2});assert.equal(f.active(),f.menu());f.select();f.texts.close(f.session);assert.equal(f.active(),input);assert.deepEqual(caret(),[words,4,4]);
 // Nothing known of where it was: after the last word.
 f.focus(input);f.select();f.fire(p,'pointerdown');f.focus(null);f.fire(p,'mouseup');await settle();assert.deepEqual(caret(),[input,1,1]);
 f.fire(f.doc.querySelector('#elsewhere p'),'pointerdown');assert.deepEqual(key('a',{ctrlKey:true}),[false,false]);
});

test('Ctrl+C puts the words on the clipboard as they read, over what Zotero put there; not from a text box, nor when nothing of the panel is selected',()=>{
 const f=panel(),first=f.doc.querySelector('#first'),copy=()=>{const data={'text/html':'<b>an annotation</b>','text/plain':'an annotation'},e=new f.win.Event('copy',{bubbles:true,cancelable:true});e.clipboardData={clearData(){for(const k of Object.keys(data))delete data[k];},setData(k,v){data[k]=v;}};first.dispatchEvent(e);return [data,e.defaultPrevented];};
 f.select(from(first,'2 mm','They fall'));assert.deepEqual(copy(),[{'text/plain':'2 mm wide.\n- They fall'},true]);
 f.select(from(f.doc.querySelector('#row'),'A comment'));assert.deepEqual(copy(),[{'text/plain':'A comment'},true]);
 f.select();assert.equal(copy()[1],false);
 f.select(from(f.doc.querySelector('#elsewhere'),'Nothing of'));assert.equal(copy()[1],false);
 f.select(from(first,'2 mm'));f.focus(Object.assign(f.doc.createElement('textarea')));assert.equal(copy()[1],false);
});

test('what is selected is still selected when an answer is drawn again and grows; words that are gone are let go, and nothing is drawn under a drag',async()=>{
 const f=panel(),first=f.doc.querySelector('#first'),md=first.querySelector('.sc-ra-md'),host=f.doc.querySelector('.sc-ra-body');
 f.select(from(first,'fast','Water carries'));const was=String(f.sel.getRangeAt(0));
 f.texts.keep(f.session,md,()=>{md.innerHTML=ANSWER.replace(/^<div[^>]*>|<\/div>$/g,'')+'<p>And one more paragraph.</p>';});
 const now=f.sel.getRangeAt(0);assert.equal(String(now),was);assert.ok(md.contains(now.startContainer),'in the new texts');
 // The whole conversation drawn again, with another answer after it.
 f.texts.keep(f.session,host,()=>{const next=host.cloneNode(true);host.replaceChildren(...next.childNodes);});
 assert.equal(String(f.sel.getRangeAt(0)),was);assert.ok(host.contains(f.sel.getRangeAt(0).startContainer));
 // Other words in its place: the selection is as the browser left it.
 const kept=f.sel.getRangeAt(0);f.texts.keep(f.session,f.doc.querySelector('#first .sc-ra-md'),()=>{f.doc.querySelector('#first .sc-ra-md').innerHTML='<p>Something else that is about as long as the other one was before it.</p>';});
 assert.equal(f.sel.getRangeAt(0),kept);
 const second=f.doc.querySelector('#second .sc-ra-md');assert.equal(f.texts.holding(f.session,second),false);
 f.fire(second.querySelector('p'),'pointerdown');assert.equal(f.texts.holding(f.session,second),true);assert.equal(f.texts.holding(f.session,f.doc.querySelector('#first .sc-ra-md')),false);
 f.fire(second.querySelector('p'),'mouseup');assert.equal(f.texts.holding(f.session,second),false);
});

test('what is selected stays so when another text comes in above it, as long as it is said whose a text is',()=>{
 const f=panel(),host=f.doc.querySelector('.sc-ra-body'),whose=text=>text.closest('article')?.id||null,words=()=>String(f.sel.getRangeAt(0));
 // Two of them with the same words: it has to be the right one of the two.
 const above=()=>{const next=host.cloneNode(true),one=next.querySelector('#second').cloneNode(true);one.setAttribute('id','third');next.querySelector('#first').before(one);host.replaceChildren(...next.childNodes);};
 f.select(from(f.doc.querySelector('#second'),'second'));f.texts.keep(f.session,host,above,whose);
 assert.equal(words(),'second');assert.equal(f.sel.getRangeAt(0).startContainer.parentNode.closest('article').id,'second');
 // From one text into the next.
 f.select(from(host,'They fall','A second'));
 const start=f.sel.getRangeAt(0);start.setEnd(textWith(f.doc.querySelector('#second'),'A second'),8);const was=words();
 f.texts.keep(f.session,host,()=>{f.doc.querySelector('#third').remove();const next=host.cloneNode(true);host.replaceChildren(...next.childNodes);},whose);
 assert.equal(words(),was);assert.deepEqual([f.sel.getRangeAt(0).startContainer,f.sel.getRangeAt(0).endContainer].map(n=>n.parentNode.closest('article').id),['first','second']);
 // The text itself is gone: the selection is as the browser left it.
 f.select(from(f.doc.querySelector('#second'),'second'));const kept=f.sel.getRangeAt(0);
 f.texts.keep(f.session,host,()=>{const next=host.cloneNode(true);next.querySelector('#second').remove();host.replaceChildren(...next.childNodes);},whose);
 assert.equal(f.sel.getRangeAt(0),kept);
});

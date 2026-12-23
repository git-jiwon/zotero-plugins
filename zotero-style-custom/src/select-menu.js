/* The list of a <select>, drawn in the page itself.
   A <select> hands its list to a popup window of Zotero's. In Zotero's settings on a Mac that popup did not come up
   (AI 서버, 로컬 AI 모델): the press was taken and no list was shown, while the same page shows it on Windows, and a
   page has no way to tell. So the plugin's own pages draw the list themselves, the same way on every system:
   attach(host) takes the press, or the key, that would open the list of any <select> inside `host`, draws its options
   in a card under it (above it where there is no room below), and on a choice sets the <select> and sends the input
   and change events it would have sent. The <select> stays where it is and keeps the value, the label, the focus and
   the keys that change it without opening it, so what reads or writes it needs no change.
   The look is written here with the workbench's colours where they are defined and the system's elsewhere, so the
   settings pane, the workbench and the reader's menu share one list. Nothing runs while no list is open. */
(function (root) {
 'use strict';
 const HTML='http://www.w3.org/1999/xhtml';
 // Between the list and its box, and between the list and the window's edge; its tallest, its widest, the least height
 // it is given; how long letters typed one after another are read as one word.
 const GAP=4,EDGE=8,TALL=340,WIDE=440,LEAST=96,TYPED_MS=900;
 const LIST='position:fixed;left:0;top:0;z-index:2147483000;box-sizing:border-box;margin:0;padding:4px;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;border:0;border-radius:12px;'
  +'background:var(--sc-surface,Canvas);color:var(--sc-text,CanvasText);box-shadow:0 8px 24px rgba(0,0,0,.22),0 0 0 1px color-mix(in srgb,CanvasText 14%,transparent);'
  +'cursor:default;user-select:none;-moz-user-select:none;text-align:start;';
 const ROW='display:flex;align-items:center;gap:12px;box-sizing:border-box;min-height:28px;margin:0;padding:4px 10px;border-radius:9px;line-height:1.4;font-weight:400;';
 const HEAD='margin:0;padding:7px 10px 3px;font-size:11px;font-weight:600;line-height:1.4;opacity:.72;';
 const NAME='flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
 const TICK='flex:none;width:9px;height:5px;margin-inline-end:2px;border-left:1.75px solid currentColor;border-bottom:1.75px solid currentColor;transform:translateY(-2px) rotate(-45deg);';
 const TINT='var(--sc-fill-hover,color-mix(in srgb,CanvasText 9%,transparent))';
 let serial=0;

 const optionsOf=select=>[...select.querySelectorAll('option')];
 const valueOf=option=>{const value=option.getAttribute('value');return value===null?String(option.textContent||''):value;};
 const textOf=option=>String(option.getAttribute('label')||option.textContent||'').replace(/\s+/g,' ').trim();
 const offOf=option=>option.hasAttribute('disabled')||!!option.closest('optgroup[disabled]');
 const indexOf=select=>Number.isInteger(select.selectedIndex)?select.selectedIndex:optionsOf(select).findIndex(option=>valueOf(option)===String(select.value));
 const signatureOf=select=>optionsOf(select).map(option=>valueOf(option)+'\u0001'+textOf(option)+'\u0001'+offOf(option)).join('\u0002');

 /* `host` is an element of a page of the plugin's. It may be moved to another window (the workbench is), so its document
    and window are asked for at each press and never kept. Returns {close, destroy, isOpen}. */
 function attach(host){
  let open=null;
  const isMac=win=>{try{return /^Mac/i.test(String(win.navigator&&win.navigator.platform||''));}catch(_){return false;}};
  // The <select> an event is on, when it is one that opens a list: not one shown as a box of rows, and not one switched off.
  function selectOf(node){
   const select=node&&node.nodeType===1&&typeof node.closest==='function'?node.closest('select'):null;
   return select&&host.contains(select)&&!select.disabled&&!select.hasAttribute('multiple')&&!(Number(select.getAttribute('size'))>1)?select:null;
  }
  const inside=(outer,node)=>!!(outer&&node&&node.nodeType&&(outer===node||outer.contains(node)));

  function close(){
   if(!open)return;
   const was=open;open=null;
   if(was.watch)was.watch.disconnect();
   for(const [type,listener] of was.listeners)try{was.win.removeEventListener(type,listener,true);}catch(_){}
   was.list.remove();
   for(const name of ['aria-expanded','aria-controls','aria-activedescendant'])was.select.removeAttribute(name);
  }
  function mark(row,{scroll=true}={}){
   if(!open||!row||open.active===row)return;
   if(open.active){open.active.node.style.background='transparent';open.active.node.removeAttribute('data-active');}
   open.active=row;row.node.style.background=TINT;row.node.setAttribute('data-active','true');
   open.select.setAttribute('aria-activedescendant',row.node.id);
   if(scroll)reveal(row);
  }
  // The list scrolls to the row by itself: scrollIntoView would move the page under it as well.
  function reveal(row){
   const list=open.list,top=row.node.offsetTop,bottom=top+row.node.offsetHeight;
   if(top-4<list.scrollTop)list.scrollTop=Math.max(0,top-4);
   else if(bottom+4>list.scrollTop+list.clientHeight)list.scrollTop=bottom+4-list.clientHeight;
  }
  function draw(){
   const {select,list,doc,id}=open,chosen=indexOf(select),kept=open.active?open.active.value:null;
   const make=(tag,style,parent,text)=>{const node=doc.createElementNS(HTML,tag);node.style.cssText=style;if(text!==undefined)node.textContent=text;parent.appendChild(node);return node;};
   list.replaceChildren();open.rows=[];open.active=null;open.signature=signatureOf(select);
   let group=null;
   optionsOf(select).forEach((option,index)=>{
    const owner=option.closest('optgroup');
    if(owner!==group){group=owner;if(owner)make('div',HEAD,list,String(owner.getAttribute('label')||'')).setAttribute('role','presentation');}
    if(option.hasAttribute('hidden'))return;
    const node=make('div',ROW,list),off=offOf(option),row={node,index,value:valueOf(option),text:textOf(option),off};
    node.id=id+'-'+index;node.setAttribute('role','option');node.setAttribute('aria-selected',String(index===chosen));node.setAttribute('data-value',row.value);
    // A row with no words (an empty choice) keeps a row's height.
    make('span',NAME,node,row.text||'\u00a0');
    if(option.getAttribute('title'))node.setAttribute('title',option.getAttribute('title'));
    if(index===chosen)make('span',TICK,node).setAttribute('aria-hidden','true');
    if(off){node.setAttribute('aria-disabled','true');node.style.opacity='.5';}
    open.rows.push(row);
   });
   const first=open.rows.find(row=>kept!==null&&row.value===kept&&!row.off)||open.rows.find(row=>row.index===chosen)||open.rows.find(row=>!row.off);
   if(first)mark(first,{scroll:false});
  }
  /* Under the box, or above it when the list does not fit below and there is more room above; within the window either
     way, with its own scroll when it is taller than the room. */
  function place(){
   const {select,list,doc,win}=open,box=select.getBoundingClientRect(),page=doc.documentElement;
   const vw=Number(win.innerWidth)||Number(page.clientWidth)||0,vh=Number(win.innerHeight)||Number(page.clientHeight)||0;
   if(!(vw>0)||!(vh>0))return;
   list.style.minWidth=Math.round(Math.min(box.width,vw-2*EDGE))+'px';
   list.style.maxWidth=Math.round(Math.max(box.width,Math.min(WIDE,vw-2*EDGE)))+'px';
   list.style.maxHeight=TALL+'px';
   const tall=list.offsetHeight,below=vh-box.bottom-GAP-EDGE,above=box.top-GAP-EDGE,up=tall>below&&above>below;
   const height=Math.min(tall,Math.max(LEAST,up?above:below));
   list.style.maxHeight=Math.round(height)+'px';
   open.at={left:box.left,top:box.top};
   const width=list.offsetWidth,start=open.rtl?box.right-width:box.left;
   const left=Math.round(Math.max(EDGE,Math.min(start,vw-EDGE-width))),top=Math.round(up?box.top-GAP-height:box.bottom+GAP);
   list.style.left=left+'px';list.style.top=top+'px';
   // `fixed` is measured from the window, unless something around the page is transformed: where the list came out says.
   const at=list.getBoundingClientRect();
   if(Math.abs(at.left-left)>1||Math.abs(at.top-top)>1){list.style.left=(2*left-at.left)+'px';list.style.top=(2*top-at.top)+'px';}
  }
  /* The page moved under an open list: a trackpad still coasting after the press, a line above that grew taller. The list
     goes with its box, and shuts once the box is out of sight (of the window, or of what scrolled). */
  function follow(scroller){
   if(!open||!open.at)return;
   const {select,list,doc,win,at}=open,box=select.getBoundingClientRect();
   let top=0,bottom=Number(win.innerHeight)||Number(doc.documentElement.clientHeight)||0;
   if(scroller&&scroller.nodeType===1){const view=scroller.getBoundingClientRect();top=Math.max(top,view.top);bottom=Math.min(bottom,view.bottom);}
   if(bottom>top&&(box.bottom<=top||box.top>=bottom)){close();return;}
   const dx=box.left-at.left,dy=box.top-at.top;if(!dx&&!dy)return;
   open.at={left:box.left,top:box.top};
   list.style.left=(parseFloat(list.style.left)||0)+dx+'px';list.style.top=(parseFloat(list.style.top)||0)+dy+'px';
  }
  function choose(row){
   if(!open||!row||row.off)return;
   const select=open.select,before=indexOf(select);
   close();
   if(!select.isConnected||row.index===before)return;
   if(Number.isInteger(select.selectedIndex))select.selectedIndex=row.index;else select.value=row.value;
   const win=select.ownerDocument.defaultView;
   for(const type of ['input','change'])select.dispatchEvent(new win.Event(type,{bubbles:true}));
  }
  function step(by){
   const rows=open.rows.filter(row=>!row.off);if(!rows.length)return;
   const at=rows.indexOf(open.active);
   mark(rows[at<0?(by>0?0:rows.length-1):Math.max(0,Math.min(rows.length-1,at+by))]);
  }
  /* Letters go to the next choice that begins with them; the same letter pressed again goes to the one after. */
  function seek(letter){
   const now=Date.now(),typed=(now-open.typedAt>TYPED_MS?'':open.typed)+letter.toLocaleLowerCase();
   open.typed=typed;open.typedAt=now;
   const word=[...typed].every(c=>c===typed[0])?typed[0]:typed,rows=open.rows,from=Math.max(0,rows.indexOf(open.active))+(word.length===1?1:0);
   const found=[...rows.slice(from),...rows.slice(0,from)].find(row=>!row.off&&row.text.toLocaleLowerCase().startsWith(word));
   if(found)mark(found);
  }
  function keyWhileOpen(event){
   if(!open||event.isComposing)return;
   const {key}=event,typing=open.typed&&Date.now()-open.typedAt<=TYPED_MS;
   // The key is the list's: the page behind it (the workbench closes on Escape) must not take it too.
   const take=()=>{event.preventDefault();event.stopPropagation();if(typeof event.stopImmediatePropagation==='function')event.stopImmediatePropagation();};
   if(key==='ArrowDown'||key==='ArrowUp'){take();if(event.altKey)choose(open.active);else step(key==='ArrowDown'?1:-1);}
   else if(key==='PageDown'||key==='PageUp'){take();step(key==='PageDown'?8:-8);}
   else if(key==='Home'||key==='End'){take();step(key==='End'?open.rows.length:-open.rows.length);}
   else if(key==='Escape'){take();close();}
   else if(key==='Enter'||key==='F4'||(key===' '&&!typing)){take();if(open.active)choose(open.active);else close();}
   // Tab takes the choice and goes on to the next field, as it does from a list of the system's.
   else if(key==='Tab'){if(open.active)choose(open.active);else close();}
   else if(key&&key.length===1&&!event.ctrlKey&&!event.metaKey&&!event.altKey){take();seek(key);}
  }
  function openFor(select){
   close();
   const doc=select.ownerDocument,win=doc.defaultView,id='sc-select-list-'+(++serial),list=doc.createElementNS(HTML,'div');
   list.id=id;list.setAttribute('class','sc-select-list');list.setAttribute('role','listbox');list.style.cssText=LIST;
   const name=select.getAttribute('aria-label')||(select.id&&[...host.querySelectorAll('label')].find(label=>label.getAttribute('for')===select.id)?.textContent)||'';
   if(name)list.setAttribute('aria-label',name);
   let rtl=false;
   try{const style=win.getComputedStyle(select);rtl=style.direction==='rtl';if(style.fontFamily){list.style.fontFamily=style.fontFamily;list.style.fontSize=style.fontSize;}}catch(_){}
   open={select,list,doc,win,id,rtl,rows:[],active:null,typed:'',typedAt:0,signature:'',listeners:[],watch:null,at:null,held:false};
   draw();host.appendChild(list);place();
   if(open.active)reveal(open.active);
   select.setAttribute('aria-expanded','true');select.setAttribute('aria-controls',id);
   const rowAt=event=>{const node=event.target&&event.target.nodeType===1?event.target.closest('[role="option"]'):null;return open&&node?open.rows.find(row=>row.node===node):null;};
   // A press in the list leaves the focus on the <select>. Let go over a choice, it takes it: that is also how a press
   // on the box, held and drawn down to a choice, ends. A click with no press (a screen reader's) takes it as well.
   list.addEventListener('mousedown',event=>{
    event.stopPropagation();
    if(event.target!==list){event.preventDefault();return;}
    // On the list itself: its scrollbar, which a press that is taken could not drag. The focus comes back if it went.
    open.held=true;
    win.setTimeout(()=>{if(!open||open.list!==list)return;open.held=false;if(doc.activeElement!==select)try{select.focus({preventScroll:true});}catch(_){}},0);
   });
   list.addEventListener('mousemove',event=>{const row=rowAt(event);if(row&&!row.off)mark(row,{scroll:false});});
   list.addEventListener('mouseup',event=>{if(!event.button)choose(rowAt(event));});
   list.addEventListener('click',event=>{event.stopPropagation();choose(rowAt(event));});
   const on=(type,listener)=>{win.addEventListener(type,listener,true);open.listeners.push([type,listener]);};
   on('mousedown',event=>{if(open&&!inside(open.list,event.target)&&!inside(open.select,event.target))close();});
   on('keydown',keyWhileOpen);
   on('resize',close);
   // The window itself loses the focus, or the <select> does: another element's blur is none of the list's.
   on('blur',event=>{const node=event.target;if(open&&(!node||node.nodeType!==1||(node===open.select&&!open.held)))close();});
   // Only what the box moves with: a list scrolling elsewhere in the window is none of this one's.
   on('scroll',event=>{if(open&&!inside(open.list,event.target)&&(event.target===open.doc||inside(event.target,open.select)))follow(event.target);});
   if(typeof win.MutationObserver==='function'){
    // The page may be drawn again under an open list, or its choices may come late (the models the AI bridge names).
    open.watch=new win.MutationObserver(()=>{
     if(!open)return;
     if(!open.select.isConnected||open.select.disabled||!open.list.isConnected){close();return;}
     if(signatureOf(open.select)!==open.signature){draw();place();if(open.active)reveal(open.active);}
     else follow(null);
    });
    open.watch.observe(host,{childList:true,subtree:true});
   }
  }
  function press(event){
   if(event.button)return;
   const select=selectOf(event.target);if(!select)return;
   // The system's own list stays shut: a <select> opens it from this press unless the press is taken.
   event.preventDefault();
   const again=!!open&&open.select===select;
   close();if(again)return;
   try{select.focus({preventScroll:true});}catch(_){}
   openFor(select);
  }
  /* The keys that open a list: the space bar, F4 and Alt with an arrow; on a Mac an arrow alone. Every other key is
     left to the <select> (on Windows an arrow changes the choice with the list shut). */
  function key(event){
   if(open||event.defaultPrevented||event.isComposing||event.ctrlKey||event.metaKey)return;
   const arrow=event.key==='ArrowDown'||event.key==='ArrowUp';
   if(!(event.key===' '||(event.key==='F4'&&!event.altKey)||(arrow&&(event.altKey||isMac(host.ownerDocument.defaultView)))))return;
   const select=selectOf(event.target);if(!select)return;
   event.preventDefault();event.stopPropagation();openFor(select);
  }
  host.addEventListener('mousedown',press,true);
  host.addEventListener('keydown',key,true);
  return {close,isOpen:()=>!!open,destroy(){close();host.removeEventListener('mousedown',press,true);host.removeEventListener('keydown',key,true);}};
 }
 const api={attach};
 root.CustomStyleSelectMenu=api;if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);

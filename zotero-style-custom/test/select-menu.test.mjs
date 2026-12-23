import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import SelectMenu from '../src/select-menu.js';

const settle=async()=>{for(let n=0;n<4;n++)await new Promise(resolve=>setImmediate(resolve));};
/* A page with selects in it. linkedom keeps no value, no index and no focus for a <select>, and no capture phase: the
   first three are given here as a browser has them. */
function page(html,{platform='Win32',width=0,height=0}={}){
 const {document:doc,window:bare}=parseHTML('<html><body><div id="host">'+html+'</div><p id="elsewhere">x</p></body></html>');
 // Its size and its system are this window's own: linkedom's window hands out one navigator, and keeps what is set on it for all.
 const own={navigator:{platform},innerWidth:width,innerHeight:height},win=new Proxy(bare,{get:(view,name)=>Object.hasOwn(own,name)?own[name]:view[name]});
 Object.defineProperty(doc,'defaultView',{configurable:true,get:()=>win});
 const options=select=>[...select.querySelectorAll('option')];
 Object.defineProperty(win.HTMLSelectElement.prototype,'selectedIndex',{configurable:true,get(){const all=options(this);return all.includes(this._chosen)?all.indexOf(this._chosen):all.length?0:-1;},set(index){this._chosen=options(this)[index]||null;}});
 Object.defineProperty(win.HTMLSelectElement.prototype,'value',{configurable:true,get(){return options(this)[this.selectedIndex]?.getAttribute('value')??'';},set(value){this._chosen=options(this).find(o=>o.getAttribute('value')===String(value))||null;}});
 win.HTMLElement.prototype.focus=function(){this.ownerDocument._focused=this;};
 const host=doc.getElementById('host'),menu=SelectMenu.attach(host);
 const fire=(target,type,more={})=>{const event=new win.Event(type,{bubbles:true,cancelable:true});Object.assign(event,{button:0},more);target.dispatchEvent(event);return event;};
 const select=()=>host.querySelector('select'),list=()=>doc.querySelector('.sc-select-list'),rows=()=>[...doc.querySelectorAll('.sc-select-list [role="option"]')];
 const active=()=>rows().find(row=>row.getAttribute('data-active')==='true')?.textContent;
 const heard=[];for(const type of ['input','change'])host.addEventListener(type,event=>{if(event.target.localName==='select')heard.push([type,event.target.value]);});
 return {doc,win,host,menu,fire,select,list,rows,active,heard,press:node=>fire(node,'mousedown'),key:(key,more={})=>fire(doc._focused||select(),'keydown',{key,...more})};
}
const SERVER='<label for="server">AI 서버</label><select id="server"><option value="bridge">이 컴퓨터의 AI 브리지 (기본)</option><option value="openai">OpenAI API</option><option value="ollama">로컬 Ollama</option><option value="custom">직접 입력</option></select>';

test('a press on a select draws its list in the page, and the popup of the system stays shut',()=>{
 const f=page(SERVER),event=f.press(f.select());
 assert.equal(event.defaultPrevented,true,'the select opens its own popup from this press unless it is taken');
 assert.equal(f.doc._focused===f.select(),true,'the select has the focus, as after a press on it');
 assert.deepEqual(f.rows().map(row=>row.textContent),['이 컴퓨터의 AI 브리지 (기본)','OpenAI API','로컬 Ollama','직접 입력']);
 assert.equal(f.list().getAttribute('role'),'listbox');assert.equal(f.list().getAttribute('aria-label'),'AI 서버');
 assert.deepEqual(f.rows().map(row=>row.getAttribute('aria-selected')),['true','false','false','false']);
 assert.equal(f.select().getAttribute('aria-expanded'),'true');assert.equal(f.select().getAttribute('aria-controls'),f.list().id);
 assert.equal(f.host.contains(f.list()),true,'drawn inside the page it belongs to, with its colours');
});
test('a choice sets the select and is heard as one: input, then change, and the list goes',()=>{
 const f=page(SERVER);f.press(f.select());f.press(f.rows()[2]);
 assert.ok(!!f.list(),'a press in the list is no press outside it');
 f.fire(f.rows()[2],'mouseup');
 assert.equal(f.select().value,'ollama');assert.deepEqual(f.heard,[['input','ollama'],['change','ollama']]);
 assert.equal(!!f.list(),false);assert.equal(f.select().hasAttribute('aria-expanded'),false);assert.equal(f.select().hasAttribute('aria-activedescendant'),false);
 // The same choice again says nothing, as a select says nothing.
 f.press(f.select());f.fire(f.rows()[2],'mouseup');assert.equal(f.heard.length,2);assert.equal(!!f.list(),false);
 // A screen reader presses with a click alone.
 f.press(f.select());f.fire(f.rows()[0],'click');assert.equal(f.select().value,'bridge');assert.equal(f.heard.length,4);
});
test('the list shuts on a second press of the box, a press elsewhere, Escape, and when the window goes',()=>{
 const f=page(SERVER+'<select id="other"><option value="a">가</option></select>');
 f.press(f.select());f.press(f.select());assert.equal(!!f.list(),false,'a second press shuts it');
 f.press(f.select());f.press(f.doc.getElementById('elsewhere'));assert.equal(!!f.list(),false);
 f.press(f.select());f.press(f.doc.getElementById('other'));assert.deepEqual(f.rows().map(row=>row.textContent),['가'],'another box opens its own');
 let stopped=0;const escape=f.key('Escape',{stopImmediatePropagation(){stopped++;}});
 assert.equal(!!f.list(),false);assert.equal(escape.defaultPrevented,true);
 assert.equal(stopped,1,'the page behind (the workbench closes on Escape) does not take the same key');
 f.press(f.select());f.win.dispatchEvent(new f.win.Event('blur'));assert.equal(!!f.list(),false);
 f.press(f.select());f.win.dispatchEvent(new f.win.Event('resize'));assert.equal(!!f.list(),false);
 assert.deepEqual(f.heard,[],'none of these is a choice');
});
test('the keys open it, move in it and choose from it; an arrow alone opens it on a Mac only',()=>{
 const f=page(SERVER);f.select().focus();
 assert.equal(f.key('ArrowDown').defaultPrevented,false,'on Windows an arrow is left to the select');assert.equal(!!f.list(),false);
 assert.equal(f.key(' ').defaultPrevented,true);assert.ok(!!f.list());assert.equal(f.active(),'이 컴퓨터의 AI 브리지 (기본)');
 f.key('ArrowDown');f.key('ArrowDown');assert.equal(f.active(),'로컬 Ollama');f.key('ArrowUp');assert.equal(f.active(),'OpenAI API');
 f.key('End');assert.equal(f.active(),'직접 입력');f.key('ArrowDown');assert.equal(f.active(),'직접 입력');f.key('Home');assert.equal(f.active(),'이 컴퓨터의 AI 브리지 (기본)');
 f.key('o');assert.equal(f.active(),'OpenAI API','a letter goes to the choice that begins with it');
 assert.equal(f.select().getAttribute('aria-activedescendant'),f.rows()[1].id);
 f.key('Enter');assert.equal(f.select().value,'openai');assert.equal(!!f.list(),false);
 f.key('ArrowDown',{altKey:true});assert.ok(!!f.list());f.key('ArrowDown');f.key('Tab');assert.equal(f.select().value,'ollama','Tab takes the choice');
 const mac=page(SERVER,{platform:'MacIntel'});mac.select().focus();assert.equal(mac.key('ArrowDown').defaultPrevented,true);assert.ok(!!mac.list());
});
test('a choice switched off is drawn and never taken, and a select that opens no list is left alone',()=>{
 const f=page('<select><option value="a">가</option><option value="b" disabled="">나</option><option value="c">다</option></select>');
 f.press(f.select());assert.equal(f.rows()[1].getAttribute('aria-disabled'),'true');f.fire(f.rows()[1],'mouseup');assert.ok(!!f.list());assert.equal(f.select().value,'a');
 f.key('ArrowDown');assert.equal(f.active(),'다','the arrows pass over it');f.menu.close();
 for(const attrs of ['disabled=""','multiple=""','size="4"']){const g=page('<select '+attrs+'><option value="a">가</option></select>');assert.equal(g.press(g.select()).defaultPrevented,false,attrs);assert.equal(!!g.list(),false,attrs);}
 const h=page(SERVER);h.fire(h.select(),'mousedown',{button:2});assert.equal(!!h.list(),false,'the other button opens no list');
});
test('groups are named, and choices that come while the list is open are drawn in it',async()=>{
 const f=page('<select><optgroup label="Claude"><option value="sonnet">Claude Sonnet</option></optgroup><optgroup label="ChatGPT"><option value="sol">GPT Sol</option></optgroup></select>');
 f.press(f.select());assert.deepEqual([...f.list().children].map(node=>node.textContent),['Claude','Claude Sonnet','ChatGPT','GPT Sol']);
 f.key('ArrowDown');assert.equal(f.active(),'GPT Sol');
 const late=f.doc.createElement('option');late.setAttribute('value','luna');late.textContent='GPT Luna';f.select().querySelectorAll('optgroup')[1].appendChild(late);await settle();
 assert.deepEqual(f.rows().map(row=>row.textContent),['Claude Sonnet','GPT Sol','GPT Luna']);assert.equal(f.active(),'GPT Sol','what was marked stays marked');
 f.fire(f.rows()[2],'mouseup');assert.equal(f.select().value,'luna');
 f.press(f.select());f.select().remove();await settle();assert.equal(!!f.list(),false,'a select drawn again under the list takes the list with it');
});
test('the list stands under its box, above it where there is no room, and inside the window',()=>{
 const f=page(SERVER,{width:800,height:600});let box={left:300,top:100,right:520,bottom:130,width:220,height:30};
 f.select().getBoundingClientRect=()=>box;
 // The list as it would be laid out: at the place its style gives, as tall as its rows or its limit.
 const proto=f.win.HTMLElement.prototype,num=value=>parseFloat(value)||0;
 Object.defineProperty(proto,'offsetHeight',{configurable:true,get(){return this.getAttribute('role')==='listbox'?Math.min(200,num(this.style.maxHeight)||200):28;}});
 Object.defineProperty(proto,'offsetWidth',{configurable:true,get(){return Math.max(260,num(this.style.minWidth));}});
 const shift={x:0,y:0};const plain=proto.getBoundingClientRect;
 proto.getBoundingClientRect=function(){if(this.getAttribute('role')!=='listbox')return plain.call(this);return {left:num(this.style.left)+shift.x,top:num(this.style.top)+shift.y};};
 const at=()=>[f.list().style.left,f.list().style.top,f.list().style.maxHeight];
 f.press(f.select());assert.deepEqual(at(),['300px','134px','200px']);assert.equal(f.list().style.minWidth,'220px');f.menu.close();
 box={left:300,top:520,right:520,bottom:550,width:220,height:30};f.press(f.select());assert.deepEqual(at(),['300px','316px','200px'],'above the box');f.menu.close();
 box={left:700,top:100,right:790,bottom:130,width:90,height:30};f.press(f.select());assert.equal(f.list().style.left,'532px','kept inside the right edge');f.menu.close();
 // A page that is transformed measures `fixed` from itself: the list is moved to where it was meant.
 shift.x=40;shift.y=25;box={left:300,top:100,right:520,bottom:130,width:220,height:30};f.press(f.select());assert.deepEqual(at().slice(0,2),['260px','109px']);
});
test('a page moved to another window draws its list there, and one let go of draws none',()=>{
 const f=page(SERVER),there=parseHTML('<html><body></body></html>');
 there.document.body.appendChild(there.document.adoptNode?there.document.adoptNode(f.host):f.host);
 if(f.host.ownerDocument===there.document){f.press(f.select());assert.equal(there.document.querySelector('.sc-select-list')?.ownerDocument===there.document,true);f.menu.close();}
 f.menu.destroy();assert.equal(f.press(f.select()).defaultPrevented,false);assert.equal(f.menu.isOpen(),false);
});
test('a page that scrolls under an open list takes the list along, and shuts it once the box is out of sight',()=>{
 const f=page('<div id="scroller">'+SERVER+'</div>',{width:800,height:600}),scroller=f.doc.getElementById('scroller'),select=f.select();
 let top=300,view={left:0,top:100,right:800,bottom:500};
 select.getBoundingClientRect=()=>({left:40,top,right:240,bottom:top+24,width:200,height:24});scroller.getBoundingClientRect=()=>view;
 f.press(select);const list=f.list(),at=()=>[parseFloat(list.style.left),parseFloat(list.style.top)],from=at();
 // A trackpad still coasting after the press, or a status line above that took one more row.
 const scroll=target=>target.dispatchEvent(new f.win.Event('scroll',{bubbles:true}));
 top=260;scroll(scroller);assert.ok(f.list()===list,'still open');assert.deepEqual(at(),[from[0],from[1]-40]);
 scroll(f.doc.getElementById('elsewhere'));assert.deepEqual(at(),[from[0],from[1]-40],'a scroll elsewhere is none of its own');
 scroll(list);assert.ok(f.list()===list,'its own scroll neither');
 top=80;scroll(scroller);assert.equal(f.list()===list,true,'the box is half in sight');
 top=70;scroll(scroller);assert.equal(!!f.list(),false,'gone above what scrolls');
 top=300;f.press(select);top=500;scroll(scroller);assert.equal(!!f.list(),false,'and below it');
 assert.deepEqual(f.heard,[]);
});
test('the list\'s own scrollbar can be dragged: a press on the list itself is left to it, and does not shut it',async()=>{
 const f=page(SERVER),select=f.select();f.press(select);
 assert.equal(f.press(f.rows()[1]).defaultPrevented,true,'on a choice the press is taken: the focus stays on the select');
 const event=f.press(f.list());assert.equal(event.defaultPrevented,false);
 // The browser may take the focus from the select for that press.
 f.doc._focused=null;f.fire(select,'blur');assert.ok(!!f.list(),'that blur is the press\'s');
 await new Promise(resolve=>setTimeout(resolve,20));
 assert.equal(f.doc._focused===select,true,'and the focus is given back, for the keys');
 f.fire(select,'blur');assert.equal(!!f.list(),false,'a blur of its own shuts it as before');
});

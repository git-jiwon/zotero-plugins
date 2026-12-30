/* Zotero 11 has several main windows, each with its own tab bar: it tears a tab off, takes one from another window, pins
   tabs, and puts library tabs anywhere. These tests hold the plugin's own tab features to that. */
import test from 'node:test';
import assert from 'node:assert/strict';
import tools from '../src/reader-tools.js';
import I18N from '../src/i18n.js';
import Strings from '../src/strings.js';
import {parseHTML} from 'linkedom';
import {zotero11} from './zotero11.mjs';
I18N.load(Strings.en);I18N.use('en-US');

function scene({cache={},off=[]}={}){
 const z=zotero11(parseHTML),runtime={cache,async flush(){},t:I18N.t,featureEnabled:id=>!off.includes(id),opened:[],openWorkbench(win){this.opened.push(win);}};
 runtime.libraryService={backlinks:async()=>[{kind:'note',id:77,title:'A note'}],openItem:async id=>runtime.opened.push(id)};
 const service=tools.create({Zotero:z.Z,runtime});z.onLoad(win=>service.attach(win));
 return {...z,runtime,service,ids:win=>win.Zotero_Tabs._tabs.map(t=>t.id),papers:win=>win.Zotero_Tabs._tabs.map(t=>t.data.itemID??'library'),
  groups:r=>r._iframeWindow.document.querySelectorAll('.sc-toolbar-group').length,
  press:(r,label)=>{const doc=r._iframeWindow.document,b=[...doc.querySelectorAll('button')].find(n=>n.textContent===label);assert.ok(b,label);z.fire({Event:r._iframeWindow.Event},b,'click');return z.settle();}};
}
const theme=r=>r._internalReader._state.lightTheme?.id;

for(const order of ['the window it left looks first','the window it is in looks first','the window it left closes at once'])
test('a PDF moved to another window keeps its theme, buttons, cards and note headers: '+order,async()=>{
 const s=scene({cache:{readerSettings:{theme:'sepia',marginAnnotations:true,sidebarVisible:false}}});
 const left=s.openWindow({tabs:order.endsWith('at once')?[11]:['library',11]}),right=s.openWindow(),paper=s.Z.Reader._readers[0],doc=paper._iframeWindow.document;
 paper._internalReader._state.annotations=[{id:'NOTE1',text:'quoted',color:'#ffd400',position:{pageIndex:0}}];
 s.Z.items.set(50,{id:50,key:'NOTE1',libraryID:1,parentID:11,isAnnotation:()=>true});
 s.service.attach(left);s.service.attach(right);left.tick();
 // Zotero asks about an annotation's header as it draws it.
 const row=doc.createElement('div');doc.body.appendChild(row);
 s.Z.Reader._registeredListeners.find(l=>l.type==='renderSidebarAnnotationHeader').handler({reader:paper,doc,params:{annotation:{id:'NOTE1'}},append:n=>row.append(n)});
 await s.settle();
 const header=row.querySelector('button'),card=doc.querySelector('.style-custom-margin');
 assert.equal(theme(paper),'sepia');assert.equal(paper._internalReader._state.sidebarOpen,false);assert.equal(s.groups(paper),1);assert.equal(header.textContent,'1 note');assert.ok(card);

 await left.Zotero_Tabs.moveToWindow(paper.tabID,right);
 assert.equal(paper._window,right);
 if(order==='the window it left looks first'){left.tick();right.tick();}
 else if(order==='the window it is in looks first'){right.tick();left.tick();}
 else assert.equal(left.closed,true,'its last tab gone, the window is closed');
 left.close();right.tick();await s.settle();
 assert.equal(theme(paper),'sepia','the theme stays');assert.equal(paper._internalReader._state.sidebarOpen,false);
 assert.equal(s.groups(paper),1,'one set of buttons, the one it had');
 assert.equal(row.contains(header),true);assert.equal(header.textContent,'1 note');
 assert.equal(doc.querySelectorAll('.style-custom-margin').length,1);assert.equal(doc.querySelector('.style-custom-margin'),card,'the same card, not a second one over it');
 // The header still answers, from the window it is in.
 s.fire({Event:paper._iframeWindow.Event},header,'click');const menu=[...doc.querySelectorAll('div')].find(n=>n.getAttribute('aria-label')==='Annotation backlinks');
 assert.equal(menu.hidden,false);s.fire({Event:paper._iframeWindow.Event},menu.querySelector('button'),'click');await s.settle();assert.deepEqual(s.runtime.opened,[77]);
 // Taken out with the plugin, it is as it was before either window had it.
 s.service.stop();
 assert.equal(theme(paper),'snow');assert.equal(paper._internalReader._state.sidebarOpen,true);assert.equal(s.groups(paper),0);
 assert.equal(doc.querySelector('.style-custom-margin'),null);assert.equal(doc.querySelector('.page').style.getPropertyValue('overflow'),'','the page clips again');assert.equal(row.children.length,0);
 assert.deepEqual(s.errors,[]);
});

test('the menu in a moved PDF acts on the window it is in, also when the one it came from is gone',async()=>{
 const s=scene(),left=s.openWindow({tabs:[11]}),right=s.openWindow(),paper=s.Z.Reader._readers[0];
 s.service.attach(left);s.service.attach(right);
 await left.Zotero_Tabs.moveToWindow(paper.tabID,right);assert.equal(left.closed,true);
 // Before the once-a-second look has come round.
 await s.press(paper,'Dark PDF');
 assert.equal(paper._internalReader._state.darkTheme.id,'dark');assert.equal(paper._internalReader._state.colorScheme,'dark');
 await s.press(paper,'Toggle vertical tabs');
 assert.ok(right.document.querySelector('.style-custom-vertical-tabs'),'the list of tabs is in the window the PDF is in');assert.equal(left.document.querySelector('.style-custom-vertical-tabs'),null);
 await s.press(paper,'Open research workspace');assert.deepEqual(s.runtime.opened,[right]);
 await s.press(paper,'Original PDF');assert.equal(paper._internalReader._state.darkTheme.id,'black','what it was before the plugin');
 s.service.stop();assert.deepEqual(s.errors,[]);
});

test('Zotero tears a tab off by itself: there is one new window, whoever does it',async()=>{
 const run=async(where,{off}={})=>{const s=scene({off});const win=s.openWindow({tabs:['library',11,12]});s.service.attach(win);const paper=s.Z.Reader._readers[0];await s.drag(win,paper.tabID,where);return {s,win,paper};};
 // Let go where nothing takes it: Zotero's own doing, and ours keeps out of it.
 let {s,win,paper}=await run({x:700,y:500});
 assert.equal(s.open().length,2);assert.equal(win.Zotero_Tabs.tornOff.length,1);assert.deepEqual(s.opened,[],'the plugin opens nothing');
 assert.notEqual(paper._window,win);assert.deepEqual(s.papers(paper._window),[11]);assert.equal(s.groups(paper),1);
 s.service.stop();
 // Let go over the PDF page, which takes every drag, so that Zotero keeps the tab: it comes off all the same, once.
 ({s,win,paper}=await run({x:700,y:500,over:'page'}));
 assert.equal(s.open().length,2);assert.equal(win.Zotero_Tabs.tornOff.length,1);assert.deepEqual(s.opened,[]);
 // The new window stands so that the pointer is where it held the tab: 50 px into the first tab of the row, 20 px down.
 assert.deepEqual(win.Zotero_Tabs.tornOff[0].slice(1),[700-(50+80),500-(20+6)]);assert.deepEqual([paper._window.screenX,paper._window.screenY],[570,474]);
 s.service.stop();
 // Turned off in the plugin's features: as Zotero does it.
 ({s,win}=await run({x:700,y:500,over:'page'},{off:['readerTabDock']}));assert.equal(s.open().length,1);s.service.stop();
 // Escape, or let go just under the tabs: it stays.
 ({s,win}=await run({x:700,y:500,over:'page',cancelled:true}));assert.equal(s.open().length,1);s.service.stop();
 ({s,win}=await run({x:700,y:36+36+50,over:'page'}));assert.equal(s.open().length,1,'within one and a half tabs of the row, by Zotero\'s own measure');s.service.stop();
});

test('a tab dropped on another window\'s tab bar goes there and nowhere else, loaded or not',async()=>{
 const s=scene(),left=s.openWindow({tabs:['library',11]}),right=s.openWindow();s.service.attach(left);s.service.attach(right);
 const paper=s.Z.Reader._readers[0];await s.drag(left,paper.tabID,{x:300,y:60,over:right});
 assert.equal(s.open().length,2,'no third window');assert.deepEqual(s.papers(right),['library',11]);assert.deepEqual(s.papers(left),['library']);
 // One whose PDF is not loaded takes a moment to go, and is still in its old window when the drag ends.
 const {id}=left.Zotero_Tabs.add({type:'reader-unloaded',title:'Paper 12',data:{itemID:12}});
 await s.drag(left,id,{x:300,y:500,over:right});
 assert.equal(s.open().length,2);assert.deepEqual(s.papers(right),['library',11,12]);assert.deepEqual(left.Zotero_Tabs.tornOff,[]);
 s.service.stop();
});

test('what the tab bar keeps is kept: a pinned tab, and the plugin\'s own tab, are not torn off',async()=>{
 const s=scene(),win=s.openWindow({tabs:['library',11]});s.service.attach(win);const paper=s.Z.Reader._readers[0],T=win.Zotero_Tabs;
 T.setPinned(paper.tabID,true);await s.drag(win,paper.tabID,{x:700,y:500,over:'page'});assert.equal(s.open().length,1);
 const {id}=T.add({type:'style-custom-workbench',title:'Research workspace',data:{icon:'journalArticle'}});
 await s.drag(win,id,{x:700,y:500,over:'page'});assert.equal(s.open().length,1);assert.ok(s.ids(win).includes(id));
 // A window's only tab moves the window along with it.
 const single=s.openWindow({tabs:[12]});s.service.attach(single);await s.drag(single,s.ids(single)[0],{x:900,y:600,over:'page'});
 assert.equal(s.open().length,2);assert.equal(single.moves.length,1);
 s.service.stop();
});

test('the list of tabs follows Zotero 11: library tabs anywhere, pinned ones first and kept, a PDF in the first place',()=>{
 const s=scene(),win=s.openWindow({tabs:[11,'library',12,13]}),T=win.Zotero_Tabs;s.service.attach(win);
 const [a,library,b,c]=s.ids(win);
 assert.deepEqual(s.service.tabs(win).map(t=>t.closable),[true,false,true,true]);
 assert.deepEqual(s.service.tabReach(win,a),{first:0,last:3});assert.equal(s.service.tabReach(win,library),null);
 // A PDF in the very first place is a tab like the others: it moves, and it closes with "the others".
 s.service.moveTab(win,a,3);assert.deepEqual(s.ids(win),[library,b,c,a]);s.service.moveTab(win,a,0);assert.deepEqual(s.ids(win),[a,library,b,c]);
 assert.throws(()=>s.service.moveTab(win,library,1));assert.throws(()=>s.service.moveTab(win,a,4));
 T.setPinned(b,true);assert.deepEqual(s.ids(win),[b,a,library,c]);
 assert.deepEqual(s.service.tabReach(win,b),{first:0,last:0});assert.deepEqual(s.service.tabReach(win,a),{first:1,last:3});
 assert.throws(()=>s.service.moveTab(win,a,0),'not before a pinned tab');
 assert.equal(s.service.tabs(win).find(t=>t.id===b).closable,false);assert.throws(()=>s.service.closeTab(win,b),/pinned/);assert.throws(()=>s.service.closeTab(win,library),/library tab/);
 assert.deepEqual(s.service.closeOtherTabs(win,c),{closed:1});assert.deepEqual(s.ids(win),[b,library,c],'the pinned PDF and the library stay');
 T.setPinned(b,false);assert.deepEqual(s.service.closeOtherTabs(win,c),{closed:1});assert.deepEqual(s.ids(win),[library,c]);
 // The only tab of the only window stays: closing it would quit Zotero.
 T.close(library);assert.equal(s.service.tabs(win)[0].closable,false);assert.throws(()=>s.service.closeTab(win,c));assert.equal(win.closed,false);
 s.service.stop();
});

test('the side list steps a PDF among its own kind, and has no close button on a pinned one',async()=>{
 const s=scene(),win=s.openWindow({tabs:[11,'library',12]}),T=win.Zotero_Tabs;s.service.attach(win);await s.service.setVerticalTabs(win,true);
 const rail=()=>win.document.querySelector('.style-custom-vertical-tabs'),named=label=>[...rail().querySelectorAll('button')].filter(b=>b.getAttribute('aria-label')===label);
 const [a,library,b]=s.ids(win);T.select(a);win.tick();
 const press=label=>{s.fire(win,named(label)[0],'click');win.tick();};
 press('Move selected tab up');assert.deepEqual(s.ids(win),[a,library,b],'already first');
 press('Move selected tab down');assert.deepEqual(s.ids(win),[library,a,b]);press('Move selected tab up');assert.deepEqual(s.ids(win),[a,library,b]);
 assert.equal(named('Close Paper 11').length,1);T.setPinned(a,true);win.tick();assert.equal(named('Close Paper 11').length,0);assert.equal(named('Close Paper 12').length,1);
 press('Move selected tab down');assert.deepEqual(s.ids(win),[a,library,b],'it is the only pinned one');
 s.service.stop();assert.equal(rail(),null);assert.deepEqual(s.errors,[]);
});

test('a saved group, and another PDF of the same paper, open in the window they were asked for in',async()=>{
 const s=scene(),first=s.openWindow({tabs:['library',11,12]}),last=s.openWindow();s.service.attach(first);s.service.attach(last);
 const group=await s.service.saveTabGroup(first,'Session');
 for(const id of s.ids(first).slice(1))first.Zotero_Tabs.close(id);
 assert.equal(s.Z.getMainWindow(),last,'Zotero itself would take the window used last');
 assert.deepEqual(await s.service.restoreTabGroup(first,group.id),{opened:2,missing:0});
 assert.deepEqual(s.papers(first),['library',11,12]);assert.deepEqual(s.papers(last),['library']);
 s.service.stop();
});

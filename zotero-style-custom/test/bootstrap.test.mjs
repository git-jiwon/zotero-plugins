import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
// build.py writes the openly licensed build beside the source it came from, so a
// checkout that has not been built yet still finds the file under its own name.
const shipped=name=>{const open=path.join(root,'data',name.replace(/\.json$/,'.open.json'));
 return fs.existsSync(open)?open:path.join(root,'data',name);};
async function boot({failJCR=false,invalidJCR=false,licensed=null,chrome=null,offAt=null,beside=null,files={}}={}){
 const prefs=new Map(),columns=new Map(),observers=new Map(),registered=new Set(),writes=[],errors=[],debug=[],loaded=[],attached=[],started=[],timers=[],asked=[],reads=[];let next=1;
 const Z={initializationPromise:Promise.resolve(),uiReadyPromise:Promise.resolve(),Profile:{dir:'/isolated/profile'},DataDirectory:{dir:'/isolated/data'},Libraries:{userLibraryID:1,get:()=>({editable:true})},Reader:{_readers:[]},getMainWindows:()=>[{testWindow:true}],getMainWindow:()=>null,debug:value=>debug.push(value),logError:e=>errors.push(e),
  Prefs:{get:k=>prefs.get(k),set:(k,v)=>prefs.set(k,v),registerObserver:(k,fn)=>{const id=next++;observers.set(id,{k,fn});return id;},unregisterObserver:id=>observers.delete(id)},
  ItemTreeManager:{registerColumn:c=>{assert.equal(typeof c.width,'string');const id=c.pluginID+'-'+c.dataKey;columns.set(id,c);return id;},unregisterColumn:id=>columns.delete(id)},
  PreferencePanes:{register:async()=> 'pane',unregister(){}},Notifier:{registerObserver:()=> 'item-observer',unregisterObserver(){}},
  // Packaged files are read through a channel: Zotero 10's HTTP.request throws on jar: URLs.
  File:{getResourceAsync:async url=>{const name=url.split('/').at(-1);asked.push(name);assert.ok(['if-catalog.json','journal-registry.json','journal-catalog.json','manifest.json'].includes(name));
   if(name==='manifest.json')return fs.readFileSync(path.join(root,'manifest.json'),'utf8');
   if(name==='journal-catalog.json'&&failJCR)throw new Error('packaged catalog unavailable');
   if(name==='journal-catalog.json'&&invalidJCR)return JSON.stringify({schemaVersion:1,source:{provider:'OpenAlex'}});
   return fs.readFileSync(shipped(name),'utf8');}}
 };
 // Switched off at this piece of the start: the script, the reader's own table or the runtime's start of that name.
 const off=()=>{offs.push(vm.runInContext('shutdown()',context));},offs=[];
 // The archive carries the openly licensed build of each table; a reader's own
 // licensed copy, when they have placed one, is read from the data directory.
 const local=new Map(Object.entries(licensed||{}).map(([name,value])=>['/isolated/data/style-custom-journals/'+name,JSON.stringify(value)]));
 const times=new Map();for(const [name,text] of Object.entries(files))local.set(name,text);
 const context=vm.createContext({Zotero:Z,console,URL,PathUtils:{join:(...p)=>p.join('/')},
  // As Gecko's: a copy keeps the time of what it was made from, and a move writes over what is there.
  IOUtils:{exists:async p=>local.has(p),stat:async p=>({size:local.get(p).length,lastModified:times.get(p)??0}),read:async p=>new Uint8Array(local.get(p).length),
   readUTF8:async p=>{reads.push(p);if(p.endsWith('/'+offAt))off();return local.get(p);},writeUTF8:async(...args)=>{writes.push(args);local.set(args[0],args[1]);times.set(args[0],Date.now());return args[1].length;},
   copy:async(from,to)=>{local.set(to,local.get(from));times.set(to,times.get(from));},move:async(from,to)=>{local.set(to,local.get(from));times.set(to,times.get(from));local.delete(from);},
   setModificationTime:async(p,at)=>{times.set(p,at);return at;}},pref:(k,v)=>prefs.set(k,v),setTimeout:(fn,ms)=>{timers.push({fn,ms});return timers.length;},clearTimeout(){}});
 context.Services={scriptloader:{loadSubScriptWithOptions:(url,{target,allowUnsafeURL})=>{assert.equal(target,vm.runInContext('globalThis',context));assert.equal(allowUnsafeURL,true,'without it Zotero 11 will come to refuse a file of the plugin');const name=url.split('/').at(-1);loaded.push(name);vm.runInContext(fs.readFileSync(path.join(root,'src',name),'utf8'),context,{filename:name});
  if(name===offAt)off();
  if(name==='runtime.js'){
   const prototype=vm.runInContext('CustomStyleRuntime.prototype',context),start=prototype.start;
   prototype.start=function(...args){started.push({catalog:this.jcrCatalog,browser:this.jcrBrowser});const going=start.apply(this,args);if(offAt==='start')off();return going;};
   prototype.addWindow=function(window){attached.push({window,catalog:this.jcrCatalog,browser:this.jcrBrowser});};
  }
 }},obs:{addObserver:o=>registered.add(o),removeObserver:o=>registered.delete(o)}};
 // Zotero's add-on manager and its observers of plugins, as far as the watch for Style Custom asks them (src/predecessor.js).
 // `beside` is a Style Custom that is installed as well: whether it is on, and what the user answers when asked about it.
 const watch={addon:beside&&{id:'style-custom@sungjaeyoon.dev',isActive:beside.on,disable:async()=>{watch.addon.isActive=false;void watch.ends(4);}},listeners:new Set(),observers:new Set(),questions:[],
  // It ends as every plugin does: what it still has to write is written, then the observers are told.
  async ends(reason){await new Promise(resolve=>setImmediate(resolve));local.set('/isolated/data/style-custom.json',JSON.stringify(beside.writes));for(const o of watch.observers)o.shutdown?.({id:watch.addon.id},reason);}};
 Z.Plugins={addObserver:o=>watch.observers.add(o),removeObserver:o=>watch.observers.delete(o)};
 context.ChromeUtils={importESModule:url=>{assert.equal(url,'resource://gre/modules/AddonManager.sys.mjs');return {AddonManager:{getAddonByID:async id=>id==='style-custom@sungjaeyoon.dev'?watch.addon:null,addAddonListener:l=>watch.listeners.add(l),removeAddonListener:l=>watch.listeners.delete(l)}};}};
 context.Services.prompt={BUTTON_POS_0:1,BUTTON_POS_1:256,BUTTON_TITLE_IS_STRING:127,confirmEx:(...args)=>{watch.questions.push(args[2]);return beside.answer==='yes'?0:1;}};
 // Gecko's own way of giving a plugin a chrome:// address, which a window of its own needs. Only when asked for:
 // without it the plugin must still start, and say the panel has no window to open.
 if(chrome){
  context.Components={classes:{'@mozilla.org/addons/addon-manager-startup;1':{getService:iface=>{assert.equal(iface,'amIAddonManagerStartup');
   return {registerChrome:(uri,entries)=>{if(chrome.fail)throw new Error('chrome refused');chrome.registered.push([uri.spec,entries]);return {destruct:()=>{chrome.destructed++;}};}};}}},interfaces:{amIAddonManagerStartup:'amIAddonManagerStartup'}};
  context.Services.io={newURI:spec=>({spec})};
 }
 vm.runInContext(fs.readFileSync(path.join(root,'prefs.js'),'utf8'),context);if(beside?.language)prefs.set('extensions.style-custom.language',beside.language);vm.runInContext(fs.readFileSync(path.join(root,'bootstrap.js'),'utf8'),context);
 await vm.runInContext("startup({id:'zotelier@git-jiwon.github.io',version:'0.8.0',rootURI:'file:///plugin/'})",context);
 await Promise.all(offs);
 return {Z,context,columns,observers,registered,writes,errors,debug,loaded,attached,started,timers,asked,offs,watch,local,reads};
}
test('Gecko-like bootstrap loads the openly licensed catalog before startup or window attachment without UI',async()=>{
 const chrome={registered:[],destructed:0};
 const {Z,context,columns,observers,registered,writes,errors,debug,loaded,attached,started,asked}=await boot({chrome});
 // The panel's own window: the address is registered before the runtime is made, and the runtime is told.
 // (Compared as text: the entries were made inside the plugin's own context, where an Array is another Array.)
 assert.equal(JSON.stringify(chrome.registered),JSON.stringify([['file:///plugin/manifest.json',[['content','style-custom','file:///plugin/content/']]]]));
 assert.equal(Z.StyleCustom.chromeRegistered,true);
 // How long each part of the start took, for the debug log: the journal tables are indexed on Zotero's own thread.
 const timings=Z.StyleCustom.startupTimings;
 for(const part of ['catalog','registry','registryIndex','start','windows','total'])assert.equal(typeof timings[part],'number',part);
 // The category table that ships is thirty megabytes for one page of the panel, so the start leaves it alone.
 assert.equal(timings.categories,undefined);assert.equal(Z.StyleCustom.jcrCatalog,null);assert.equal(Z.StyleCustom.jcrCatalogError,null);
 assert.ok(!asked.includes('journal-catalog.json'));assert.equal(Z.StyleCustom.journalLayers['jcr-categories.json'],'shipped','the settings still say which copy stands behind the page');
 const [first,second]=[Z.StyleCustom.loadJCRCatalog(),Z.StyleCustom.loadJCRCatalog()];
 assert.equal(await first,Z.StyleCustom.jcrCatalog);assert.equal(await second,await first);
 assert.equal(asked.filter(name=>name==='journal-catalog.json').length,1,'read once, whoever asks');
 for(const part of ['categories','categoriesIndex'])assert.equal(typeof timings[part],'number',part);
 assert.ok(timings.total>=timings.start);
 assert.ok(debug.some(message=>/^Zotelier: started in \d+ ms \(scripts \d+, catalog \d+, /.test(message)));
 assert.equal(columns.size,30);assert.equal(Z.StyleCustom.Workbench.TABS.length,19);assert.equal(typeof Z.StyleCustom.readerTools.setVerticalTabs,'function');assert.equal(typeof Z.StyleCustom.libraryService.graph,'function');assert.equal(registered.size,1);assert.equal(writes.length,0);
 // What ships is what may be passed on. Nothing licensed travels in the archive.
 const packaged=JSON.parse(fs.readFileSync(shipped('journal-catalog.json'),'utf8'));
 assert.equal(Z.StyleCustom.jcrCatalog.groups.length,packaged.groups.length);
 assert.equal(Z.StyleCustom.jcrCatalog.categories.length,packaged.categories.length);
 assert.equal(Z.StyleCustom.jcrCatalog.source.provider,'OpenAlex');
 assert.match(String(Z.StyleCustom.jcrCatalog.source.license||Z.StyleCustom.jcrCatalog.source.licence||''),/CC0/i);
 assert.doesNotMatch(JSON.stringify(Z.StyleCustom.jcrCatalog.source),/clarivate/i);
 assert.equal(Z.StyleCustom.journalLayers['jcr-categories.json'],'shipped');
 assert.ok(loaded.indexOf('jcr-categories.js')<loaded.indexOf('workbench.js'));assert.ok(loaded.indexOf('jcr-browser.js')<loaded.indexOf('workbench.js'));
 assert.equal(started[0].catalog,null);assert.equal(typeof started[0].browser.mount,'function');assert.equal(typeof attached[0].browser.mount,'function');
 await vm.runInContext('shutdown()',context);assert.equal(columns.size,0);assert.equal(observers.size,0);assert.equal(registered.size,0);assert.equal(Z.StyleCustom,undefined);assert.equal(errors.length,0);
 assert.equal(chrome.destructed,1,'the address is given back when the plugin stops');
});

test('what Zotero 11 says of a library view goes to the plugin while it runs, and to nobody before or after',async()=>{
 const {Z,context,errors}=await boot(),told=[],say=(name,what)=>vm.runInContext(name,context)(what),window={},libraryView={};
 Z.StyleCustom.onLibraryView=(...what)=>{told.push(what);};
 say('onLibraryViewLoad',{window,libraryView});say('onLibraryViewUnload',{window,libraryView});
 assert.equal(told.length,2);assert.ok(told.every(([w,v])=>w===window&&v===libraryView));assert.deepEqual(told.map(([,,gone=false])=>gone),[false,true]);
 await vm.runInContext('shutdown()',context);
 say('onLibraryViewLoad',{window,libraryView});say('onLibraryViewUnload',{window,libraryView});assert.equal(told.length,2);assert.deepEqual(errors,[]);
});

test("a reader's own licensed catalog wins over the one in the archive",async()=>{
 // The whole point of the split: a subscriber puts their Journal Citation Reports
 // export in the Zotero data directory and sees their own figures, while the
 // archive that reached them carries none.
 // Every value here is invented; only the shape is the real one.
 const licensed={'jcr-categories.json':{schemaVersion:1,
  source:{provider:'Clarivate',product:'JCR',url:'https://jcr.clarivate.com/jcr/browse-categories',capturedAt:'2026-09-20T05:47:13.287Z',complete:{groups:true,categories:true,journals:true}},
  groups:[{key:'G',name:'G',categoryCount:1,journalCount:1,citableItems:1,categoryKeys:['C']}],
  categories:[{key:'C',name:'C',groupKeys:['G'],editions:['SCIE'],journalCount:1,citableItems:1,totalCitations:1,medianJIF:1.5}],
  journals:[{key:'j1',title:'Journal of Invented Results',abbreviation:'J INVENT RES',issns:['0000-0019'],keyKind:'local-issn-and-exact-title',categoryKeys:['C'],editions:['SCIE'],jif:1.5,jifDisplay:'1.5',year:2026}]}};
 // A Zotero that will not give the address: the plugin starts all the same, and the panel knows it has no window to open.
 const chrome={registered:[],destructed:0,fail:true};
 const {Z,context,errors,debug,started,asked}=await boot({licensed,chrome});
 // Their quartiles stand beside the IF in the list, so their copy is there before the first row is drawn.
 assert.equal(started[0].catalog,Z.StyleCustom.jcrCatalog);assert.ok(!asked.includes('journal-catalog.json'));
 assert.equal(Z.StyleCustom.chromeRegistered,false);
 assert.ok(debug.some(message=>message.includes('chrome address not registered: chrome refused')));
 assert.equal(Z.StyleCustom.jcrCatalog.source.provider,'Clarivate');
 assert.equal(Z.StyleCustom.jcrCatalog.journals.length,1);
 assert.equal(Z.StyleCustom.journalLayers['jcr-categories.json'],'local');
 await vm.runInContext('shutdown()',context);assert.equal(errors.length,0);
});

test('missing or invalid catalog data stays unavailable without substituting the journal registry',async()=>{
 for(const options of [{failJCR:true},{invalidJCR:true}]){
  const {Z,context,columns,errors,debug}=await boot(options);
  assert.equal(await Z.StyleCustom.loadJCRCatalog(),null);
  assert.equal(Z.StyleCustom.jcrCatalog,null);assert.ok(Z.StyleCustom.jcrCatalogError);assert.equal(columns.size,30);
  assert.equal(Z.StyleCustom.journalLayers['jcr-categories.json'],null);
  assert.equal(Z.StyleCustom.chromeRegistered,false,'no Components here: nothing registered, nothing thrown');
  assert.ok(debug.some(message=>message.includes('journal category catalog not loaded')));
  assert.ok(vm.runInContext('CustomStyleJournalIdentity.registryRanked().length',context)>0,'the registry is still loaded');
  await vm.runInContext('shutdown()',context);assert.equal(errors.length,0);
 }
});

test('a plugin switched off in the middle of its start leaves nothing registered with Zotero',async()=>{
 // Zotero goes on between the pieces of a start, so this can happen now. Small tables of a reader's own stand in for the packaged ones.
 const licensed={'if-catalog.json':[{title:'Nature',aliases:[],issns:['0028-0836'],impactFactor:50,year:2025,sourceURL:'https://www.nature.com/metrics',checkedAt:'2026-09-13',evidence:'made up'}],
  'journal-registry.json':{subjects:[],journals:[{title:'Nature',issns:['0028-0836'],impactFactor:50}]}};
 for(const offAt of ['settings-schema.js','workbench.js','if-catalog.json','journal-registry.json','start',null]){
  const {Z,context,columns,observers,registered,writes,errors,attached,offs}=await boot({licensed,offAt});
  assert.equal(offs.length,offAt?1:0,String(offAt));
  if(offAt){
   assert.deepEqual([columns.size,observers.size,registered.size,attached.length,writes.length,Z.StyleCustom],[0,0,0,0,0,undefined],offAt);
  }else{   // the same start left alone
   assert.equal(columns.size,30);assert.equal(attached.length,1);assert.ok(Z.StyleCustom);await vm.runInContext('shutdown()',context);assert.equal(columns.size,0);
  }
  assert.deepEqual(errors,[],String(offAt));
 }
});

test('beside a Style Custom that is on, nothing of Zotelier is registered, read or written; it starts on what Style Custom wrote last',async()=>{
 const licensed={'if-catalog.json':[{title:'Nature',aliases:[],issns:['0028-0836'],impactFactor:50,year:2025,sourceURL:'https://www.nature.com/metrics',checkedAt:'2026-09-13',evidence:'made up'}],
  'journal-registry.json':{subjects:[],journals:[{title:'Nature',issns:['0028-0836'],impactFactor:50}]}};
 const store='/isolated/data/style-custom.json',until=async(what,said)=>{for(let i=0;i<400;i++){if(what())return;await new Promise(resolve=>setTimeout(resolve,5));}assert.fail(said);};
 const key=name=>'style-custom\\@sungjaeyoon\\.dev-'+name,own=name=>'zotelier\\@git-jiwon\\.github\\.io-'+name;
 // What Style Custom has in memory, and writes as it ends: a minute of reading more than the file had.
 const last={schema:1,items:{'1/AAAA1111':{readSeconds:660}},viewGroups:[{id:'v',name:'v',columns:[{dataKey:key('if'),width:38}]}]};
 for(const how of ['asked','turned off in the list','removed']){
  const beside={on:true,answer:how==='asked'?'yes':'later',writes:last,language:how==='removed'?'ko-KR':undefined};
  const {Z,context,columns,observers,registered,writes,errors,loaded,attached,asked,watch,local,reads}=await boot({licensed,beside});
  local.set(store,JSON.stringify({schema:1,items:{'1/AAAA1111':{readSeconds:600}}}));
  local.set('/isolated/profile/treePrefs.json',JSON.stringify({list:{[key('if')]:{dataKey:key('if'),width:38,hidden:false,ordinal:4}}}));
  if(how!=='asked'){
   await until(()=>watch.questions.length,'asked');
   assert.deepEqual([columns.size,observers.size,registered.size,attached.length,writes.length,asked.length,Z.StyleCustom],[0,0,0,0,0,0,undefined],how);
   assert.deepEqual(loaded,['predecessor.js','i18n.js','strings.js'],'the question, and nothing else of the plugin');
   assert.ok(!reads.includes(store),'what Style Custom is still writing is not read');
   // Zotero tells its observers of a removal while the plugin still counts as on.
   if(how==='removed'){await watch.ends(6);watch.addon.isActive=false;}else await watch.addon.disable();
  }
  await until(()=>Z.StyleCustom,'started: '+how);
  assert.equal(watch.questions.length,1,how);assert.match(watch.questions[0],how==='removed'?/^Style Custom이 켜져 있어 Zotelier는 멈춰 있습니다/:/^Style Custom is on, so Zotelier is standing by/,'in the language chosen in the settings');
  assert.equal(Z.StyleCustom.cache.items['1/AAAA1111'].readSeconds,660,'the last minute Style Custom counted is there: '+how);
  assert.equal(columns.size,30,how);assert.ok([...columns.values()].every(column=>column.pluginID==='zotelier@git-jiwon.github.io'));
  assert.equal(Z.StyleCustom.cache.viewGroups[0].columns[0].dataKey,own('if'));assert.equal(Z.StyleCustom.dirty,true,'and is written so');
  const layout=JSON.parse(local.get('/isolated/profile/treePrefs.json')).list;
  assert.equal(layout[own('if')].width,38);assert.equal(layout[own('if')].dataKey,own('if'));assert.ok(layout[key('if')]);
  // Style Custom turned on again: Zotelier writes what it has, takes everything back and asks.
  beside.answer='later';
  for(const listener of watch.listeners)listener.onEnabling(watch.addon);watch.addon.isActive=true;
  await until(()=>watch.questions.length===2,'asked again: '+how);
  assert.deepEqual([columns.size,observers.size,registered.size,Z.StyleCustom],[0,0,0,undefined],how);
  assert.equal(JSON.parse(local.get(store)).viewGroups[0].columns[0].dataKey,own('if'),how);
  await vm.runInContext('shutdown()',context);
  assert.deepEqual([watch.listeners.size,watch.observers.size,columns.size],[0,0,0],'nothing left listening');
  assert.deepEqual(errors,[],how);
 }
});

test('a saved file damaged by a power cut does not keep the plugin from starting: it goes on from the copy, and what is written next is whole',async()=>{
 const licensed={'if-catalog.json':[{title:'Nature',aliases:[],issns:['0028-0836'],impactFactor:50,year:2025,sourceURL:'https://www.nature.com/metrics',checkedAt:'2026-09-13',evidence:'made up'}],
  'journal-registry.json':{subjects:[],journals:[{title:'Nature',issns:['0028-0836'],impactFactor:50}]}};
 const store='/isolated/data/style-custom.json',good=JSON.stringify({schema:1,items:{'1:AAAA1111':{remark:'mine'},'1:BBBB2222':null}}),cut=good.slice(0,25);
 for(const [files,memo] of [[{[store]:cut,[store+'.bak']:good},'mine'],[{[store]:cut},undefined],[{[store]:good},'mine']]){
  const what=Object.keys(files).length+' files, '+(files[store]===cut?'cut off':'whole');
  const {Z,context,columns,local,errors}=await boot({licensed,files}),plugin=Z.StyleCustom;
  assert.equal(columns.size,30,what);
  assert.equal(plugin.cache.items['1:AAAA1111']?.remark,memo,what);
  assert.ok(!('1:BBBB2222' in plugin.cache.items),'a row that holds nothing is left out, and does not stop the start');
  if(files[store]===cut)assert.equal(local.get(plugin.storage.recovered.aside),cut,'the damaged file is kept: '+what);else assert.equal(plugin.storage.recovered,null);
  plugin.cache.items['1:CCCC3333']={remark:'after'};plugin.dirty=true;await plugin.flush();
  const now=JSON.parse(local.get(store));assert.deepEqual([now.items['1:AAAA1111']?.remark,now.items['1:CCCC3333'].remark],[memo,'after'],what);
  await vm.runInContext('shutdown()',context);
  assert.deepEqual(errors,[],what);
 }
});

test('taken off for good, the plugin takes its login to Google Drive along; another version, or Zotero closing, leaves it',async()=>{
 const f=await boot(),all=[{origin:'chrome://style-custom',httpRealm:'Zotelier Google Drive',username:'made up',password:'{}'},{origin:'chrome://zotero',httpRealm:'Zotero Web API',username:'made up',password:'not ours'}];
 f.context.Services.logins={searchLoginsAsync:async match=>all.filter(one=>one.origin===match.origin&&one.httpRealm===match.httpRealm),removeLoginAsync:async one=>{all.splice(all.indexOf(one),1);}};
 const end=(name,reason)=>vm.runInContext(name+'({},'+JSON.stringify(reason)+')',f.context);
 for(const reason of [2,4,7,8]){await end('uninstall',reason);assert.equal(all.length,2,'reason '+reason);}
 await end('shutdown',6);await end('uninstall',6);assert.deepEqual(all.map(one=>one.password),['not ours']);assert.deepEqual(f.errors,[]);
 // What cannot be taken away does not keep the plugin from going.
 f.context.Services.logins.searchLoginsAsync=async()=>{throw new Error('locked');};await end('uninstall',6);assert.equal(f.errors.length,1);
});

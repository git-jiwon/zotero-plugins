import test from 'node:test';
import assert from 'node:assert/strict';
import Library from '../src/library.js';
function fixture() {
 const items=new Map(),opened=[],entryCache={};let next=20;
 class Item {
  constructor(type='journalArticle',id=++next,libraryID=1){Object.assign(this,{id,key:'K'+id,libraryID,type,itemTypeID:type,tags:[],relatedItems:[],fields:{title:'Title '+id},html:'',dirty:false});}
  isRegularItem(){return this.type==='journalArticle';}isNote(){return this.type==='note';}isAttachment(){return this.type==='attachment';}isAnnotation(){return this.type==='annotation';}isFileAttachment(){return this.isAttachment()&&this.attachmentContentType!=='link';}
  isEditable(){return this.libraryID!==2;}hasChanged(){return this.dirty;}getField(k){return this.fields[k]||'';}getTags(){return this.tags.map(t=>({...t}));}setTags(tags){this.tags=tags;this.dirty=true;}getCreators(){return [{firstName:'Ada',lastName:'Lovelace'}];}
  getNotes(){return [...items.values()].filter(i=>i.parentID===this.id&&i.isNote()).map(i=>i.id);}getAttachments(){return [...items.values()].filter(i=>i.parentID===this.id&&i.isAttachment()).map(i=>i.id);}getAnnotations(){return [...items.values()].filter(i=>i.parentID===this.id&&i.isAnnotation());}
  getNote(){return this.html;}getNoteTitle(){return this.html.replace(/<[^>]*>/g,'').slice(0,20);}setNote(html){this.html=html;}getFilePathAsync(){return Promise.resolve('/tmp/sample.pdf');}
  addRelatedItem(item){if(!this.relatedItems.includes(item.key))this.relatedItems.push(item.key);this.dirty=true;}
  getRelations(){return {'dc:relation':this.relatedItems.map(key=>'http://zotero.org/users/local/abc/items/'+key),...(this.otherRelations||{})};}setRelations(value){this.relatedItems=(value['dc:relation']||[]).map(uri=>uri.startsWith('http://zotero.org/users/local/abc/items/')?uri.split('/').pop():uri);this.otherRelations=Object.fromEntries(Object.entries(value).filter(([k])=>k!=='dc:relation'));this.dirty=true;}
  async save(){if(this.fail)throw Error('write failed');items.set(this.id,this);this.dirty=false;return this.id;}
  _clearChanged(){this.dirty=false;}async reload(){if(this.before){Object.assign(this,structuredClone(this.before));}}
 }
 const Z={Item,Relations:{relatedItemPredicate:'dc:relation'},Items:{getAsync:async id=>items.get(id),getAll:async id=>[...items.values()].filter(i=>i.libraryID===id)},Libraries:{userLibraryID:1,get:id=>[1,2].includes(id)?{editable:id===1,libraryType:'user'}:null},ItemTypes:{getName:id=>id},Promise:{delay:async()=>{}},URI:{getItemURI:i=>'http://zotero.org/users/local/abc/items/'+i.key},Collections:{getByLibrary:()=>[{id:4,name:'Research',parentID:null,getChildItems:()=>[...items.values()]}]},DB:{executeTransaction:async fn=>{for(const i of items.values())i.before={tags:structuredClone(i.tags),relatedItems:[...i.relatedItems],dirty:i.dirty,deleted:i.deleted};return fn();}},Reader:{open:async(...args)=>opened.push(['reader',...args])},getMainWindow:()=>({ZoteroPane:{selectItem:async id=>{opened.push(['select',id]);return true;},viewItems:async(list,event,options)=>{opened.push(['items',list.map(i=>i.id),options]);}}}),EditorInstance:{createNoteFromAnnotations:async(input,opts)=>{assert.equal(opts.noSave,true);const note=new Item('note');note.setNote('<div data-schema-version="9"><a href="zotero://open-pdf/library/items/K2?annotation=K3">Source</a><p>'+input[0].annotationText+'</p></div>');return note;}}};
 const runtime={entry:i=>entryCache[i.id]||=( {}),flush:async()=>{}};
 const add=(type,id,props={})=>{const i=new Item(type,id);Object.assign(i,props);items.set(id,i);return i;};
 const parent=add('journalArticle',1,{tags:[{tag:'science/method',type:1},{tag:'science/data',type:0}]});
 const attachment=add('attachment',2,{parentID:1,attachmentContentType:'application/pdf'});
 const annotation=add('annotation',3,{parentID:2,annotationText:'Quote',annotationComment:'Comment',annotationType:'highlight',annotationColor:'#ffff00',annotationPageLabel:'iii',annotationPosition:'{"pageIndex":2}'});
 const note=add('note',4,{parentID:1,html:'<p>Hello <b>rich</b> note</p>'});
 return {service:Library.create({Zotero:Z,runtime}),Z,runtime,items,add,parent,attachment,annotation,note,opened};
}
test('a note with a picture has its words first and the picture set in after, imported outside the transaction that would wait for it for good; the highlight it came from is quoted as Zotero quotes it, with its citation; a picture that cannot be kept leaves the words and nothing of itself',async()=>{
 const f=fixture(),erased=[],imported=[],given=[];let inside=0,next=70;
 const run=f.Z.DB.executeTransaction;f.Z.DB.executeTransaction=async fn=>{inside++;try{return await run.call(f.Z.DB,fn);}finally{inside--;}};
 f.Z.Attachments={importEmbeddedImage:async({blob,parentItemID})=>{
  assert.equal(inside,0,'Zotero opens a transaction of its own for it');const note=f.items.get(parentItemID);
  imported.push([blob.type,note.html]);const id=++next,picture=f.add('attachment',id,{parentID:parentItemID,key:'PIC"'+id});picture.eraseTx=async()=>{erased.push(id);f.items.delete(id);};return picture;}};
 f.Z.Annotations={toJSON:async mark=>({key:mark.key,type:mark.annotationType,text:mark.annotationText,comment:mark.annotationComment})};
 f.Z.EditorInstanceUtilities={serializeAnnotations(list,skip){given.push([list,skip]);return {html:'<p>“Quote” (Lovelace, p. iii)</p>',citationItems:[{uris:['http://zotero.org/users/1/items/K1'],itemData:{title:'A "title"'}}]};}};
 const write=({image,quote})=>'<div><h1>Infographic</h1>'+quote+image+'<p>Words</p></div>',blob={type:'image/png',size:3};
 const made=await f.service.createPictureNote(1,write,{blob,width:640.4,height:320,annotation:f.annotation});
 assert.equal(made.picture,true);const note=f.items.get(Number(made.id));assert.equal(note.parentID,1);
 assert.equal(imported.length,1);assert.equal(imported[0][0],'image/png');assert.match(imported[0][1],/<p>Words<\/p>/,'saved with its words before the picture');assert.doesNotMatch(imported[0][1],/<img/);
 const cited=encodeURIComponent(JSON.stringify([{uris:['http://zotero.org/users/1/items/K1'],itemData:{title:'A "title"'}}]));
 assert.equal(note.html,`<div data-citation-items="${cited}" data-schema-version="9"><h1>Infographic</h1><p>“Quote” (Lovelace, p. iii)</p><img alt="" data-attachment-key="PIC&quot;71" width="640" height="320"/><p>Words</p></div>`);
 assert.deepEqual(given,[[[{key:'K3',type:'highlight',text:'Quote',comment:null,attachmentItemID:2,id:'K3'}],true]],'without its memo, which the note says in full');
 // The picture could not be kept with the note: the words stay, and no picture is left behind.
 const prototype=Object.getPrototypeOf(note),set=prototype.setNote;prototype.setNote=function(html){if(/<img/.test(html))throw Error('locked');set.call(this,html);};
 const half=await f.service.createPictureNote(1,write,{blob});prototype.setNote=set;
 assert.equal(half.picture,false);assert.equal(f.items.get(Number(half.id)).html,'<div data-schema-version="9"><h1>Infographic</h1><p>Words</p></div>');assert.deepEqual(erased,[72]);
 // What the reader typed into the note while its picture was being kept stays, and the picture goes.
 const keep=f.Z.Attachments.importEmbeddedImage;f.Z.Attachments.importEmbeddedImage=async given=>{const picture=await keep(given);f.items.get(given.parentItemID).setNote('<p>typed meanwhile</p>');return picture;};
 const typed=await f.service.createPictureNote(1,write,{blob});assert.equal(typed.picture,false);assert.equal(f.items.get(Number(typed.id)).html,'<p>typed meanwhile</p>');assert.deepEqual(erased,[72,73]);
 // A group that takes no files (Zotero would put the picture there all the same, and the group would sync no more), a disk
 // without room, and a Zotero without the call: the words alone.
 const libraries=f.Z.Libraries.get;f.Z.Libraries.get=id=>({...libraries(id),filesEditable:false});const had=imported.length;f.Z.Attachments.importEmbeddedImage=keep;
 const group=await f.service.createPictureNote(1,write,{blob});assert.equal(group.picture,false);assert.match(f.items.get(Number(group.id)).html,/Words/);assert.equal(imported.length,had,'not even asked');
 f.Z.Libraries.get=id=>({...libraries(id),filesEditable:true});f.Z.Attachments.importEmbeddedImage=async()=>{throw Error('no room');};
 const words=await f.service.createPictureNote(1,write,{blob});assert.equal(words.picture,false);assert.match(f.items.get(Number(words.id)).html,/Words/);
 delete f.Z.Attachments;f.Z.EditorInstanceUtilities.serializeAnnotations=()=>{throw Error('changed');};
 const plain=await f.service.createPictureNote(1,write,{blob,annotation:f.annotation});assert.equal(plain.picture,false);assert.equal(f.items.get(Number(plain.id)).html,'<div data-schema-version="9"><h1>Infographic</h1><p>Words</p></div>');
 // A library that may not be written to is refused before anything is made.
 f.add('journalArticle',30,{libraryID:2});const count=f.items.size;await assert.rejects(f.service.createPictureNote(30,write,{blob}));assert.equal(f.items.size,count);
});
/* A note open in Zotero's note editor. Zotero lets one transaction in at a time, in the order they were asked for. The editor
   saves what was typed a second after the last key, or at once when it is asked to, and it shows the text anyone else saves
   in place of its own. */
function inEditor(f){
 let last=Promise.resolve(),note=null,doc='',changed=false,own=false;
 f.Z.DB.executeTransaction=fn=>{const run=last.then(()=>fn());last=run.then(()=>{},()=>{});return run;};
 const editor={get itemID(){return note&&note.id;},saveSync(){if(changed)save();},_iframeWindow:{wrappedJSObject:{getDataSync:only=>only&&!changed?null:{html:doc}}}};
 // Until its page has loaded, an editor has no text to give.
 const frame=editor._iframeWindow;Object.defineProperty(editor,'_iframeWindow',{get:()=>controls.opening?{}:frame});
 const save=()=>{const html=doc;changed=false;return f.Z.DB.executeTransaction(async()=>{note.setNote(html);own=true;try{await note.save();}finally{own=false;}});};
 const proto=Object.getPrototypeOf(f.parent),kept=proto.save;
 proto.save=async function(){const id=await kept.call(this);if(this.isNote()){this.stored=this.html;if(this===note&&!own){doc=this.html;changed=false;}}return id;};
 proto.reload=async function(){if(this.stored!==undefined)this.html=this.stored;};
 const controls={opening:false,open(item){note=item;doc=item.html;f.Z.Notes={_editorInstances:[editor]};},type(words){doc=doc.replace('</div>','<p>'+words+'</p></div>');changed=true;},save,aSecondLater:()=>editor.saveSync(),get doc(){return doc;}};
 return controls;
}
test('a note typed into while its pictures are being kept keeps every word, and the editor goes on showing them; left alone, or when the save fails, it has its pictures or its words',async()=>{
 const wait=()=>new Promise(r=>setTimeout(r,2)),TYPED='My own thought.';
 // When it is typed: [while the picture is being made, once it is made and ours waits behind another transaction].
 const cases={
  'typed and not saved yet':[async e=>{e.type(TYPED);}],
  'typed, and the save of the editor waits in the line':[async e=>{e.type(TYPED);e.save();}],
  'typed while ours waits for the database':[null,async e=>{e.type(TYPED);}],
  'opened and typed while ours waits':[null,async(e,note)=>{e.open(note);e.type(TYPED);}],
  'still opening, and typed into once it shows the note':[async e=>{e.opening=true;},async e=>{e.opening=false;e.type(TYPED);}],
  'still opening, and left alone':[async e=>{e.opening=true;},async e=>{e.opening=false;}],
  // It opens a moment later; the words are typed, and the editor asks for its own save of them, when ours already waits.
  'opened meanwhile, typed into, and its save waits behind ours':[async e=>{e.opening=true;setTimeout(()=>{e.opening=false;},60);},async e=>{while(e.opening)await wait();for(let i=0;i<20;i++)await wait();e.type(TYPED);e.save();}],
  'left alone':[],'the save fails':[]
 };
 for(const [name,[during=null,after=null]=[]] of Object.entries(cases))for(const how of ['one picture','a note of annotations']){
  const f=fixture(),e=inEditor(f),errors=[];f.Z.logError=error=>errors.push(String(error.message));let next=70;const erased=[],say=name+', '+how;
  f.Z.Promise={delay:ms=>new Promise(r=>setTimeout(r,ms/25))};
  f.Z.Attachments={importEmbeddedImage:async({parentItemID})=>{
   const note=f.items.get(parentItemID);if(name!=='opened and typed while ours waits')e.open(note);
   const picture=await f.Z.DB.executeTransaction(async()=>{const made=f.add('attachment',++next,{parentID:parentItemID,key:'PIC'+next});made.eraseTx=async()=>{erased.push(made.id);};if(during)await during(e,note);await wait();return made;});
   if(after)f.Z.DB.executeTransaction(async()=>{await wait();await after(e,note);await wait();});
   if(name==='the save fails')note.save=async function(){delete this.save;throw Error('disk is full');};
   return picture;}};
  let id;
  if(how==='one picture')({id}=await f.service.createPictureNote(1,({image})=>'<div><p>Words</p>'+image+'</div>',{blob:new Blob(['x'],{type:'image/png'})}));
  else{f.Z.EditorInstance={createNoteFromAnnotations:async()=>{const note=new f.Z.Item('note');note.html='<div data-schema-version="9"><p>Words</p><img src="data:image/png;base64,aGk=" width="20"/></div>';return note;}};id=await f.service.noteFromAnnotations([3]);}
  await wait();e.aSecondLater();await wait();await wait();
  const html=f.items.get(Number(id)).stored,typed=!!(during||after)&&!/left alone/.test(name),picture=!typed&&name!=='the save fails';
  assert.equal(html.includes(TYPED),typed,say);assert.equal(/data-attachment-key="PIC71"/.test(html),picture,say);assert.match(html,/Words/,say);
  assert.equal(e.doc,html,say+': the editor shows what is kept');
  assert.equal(f.items.get(Number(id)).html,html,say+': nothing half done stands in the note');assert.deepEqual(erased,picture?[]:[71],say);
  assert.equal(errors.length,picture?0:1,say+' '+errors);
 }
});
test('snapshot scope and DTOs exclude child/trash, resolve related IDs',async()=>{
 const f=fixture();const second=f.add('journalArticle',5);f.parent.relatedItems=['K5'];f.add('journalArticle',6,{libraryID:2});f.add('journalArticle',7,{deleted:true});
 const rows=await f.service.snapshot(1);assert.deepEqual(rows.map(r=>r.id),['1','5']);assert.equal(rows[0].authors,'Ada Lovelace');assert.equal(rows[0].itemType,'journalArticle');assert.deepEqual(rows[0].related,['5']);assert.equal(typeof rows[0].abstract,'string');
 await assert.rejects(f.service.snapshot(99));
});
test('graphs preserve string IDs, dedupe undirected edges and bound size',()=>{
 const s=fixture().service,rows=[{id:1,title:'A',related:['2'],tags:['x'],authors:'Ada'},{id:'2',title:'B',related:[1],tags:['x'],authors:'Ada'}];
 for(const mode of ['related','tags','authors']){const g=s.graph(rows,{mode});assert.equal(g.edges.length,1);assert.deepEqual(g.edges[0],{source:'1',target:'2',kind:mode});}
 assert.equal(s.graph(rows,{query:'A'}).nodes.length,2);assert.equal(s.graph(rows,{query:'missing'}).nodes.length,0);
 assert.equal(s.graph(Array.from({length:510},(_,i)=>({id:i,title:'x'}))).nodes.length,500);assert.equal(s.graph(Array.from({length:510},(_,i)=>({id:i}))).truncated,true);assert.throws(()=>s.graph([],{mode:'bogus'}));
});
test('nested tags count distinct items for prefixes and retain slash status',()=>{
 const tree=fixture().service.tagTree([{id:1,tags:['science/a','science/b','/done','style-custom:rating:4']},{id:2,tags:['science/a']}]);
 assert.equal(tree.find(n=>n.path==='science').count,2);assert.equal(tree.find(n=>n.path==='science').children[0].count,2);assert.ok(tree.find(n=>n.path==='/done'));assert.equal(tree.length,2);
});
test('notes, annotations and attachments retain source metadata with explicit selection',async()=>{
 const f=fixture();assert.equal((await f.service.notes([1]))[0].text,'Hello rich note');assert.match((await f.service.notes([4]))[0].html,/<b>/);assert.equal((await f.service.notes([])).length,0);
 const a=(await f.service.annotations([1]))[0];assert.equal(a.pageIndex,2);assert.equal(a.attachmentID,'2');assert.equal(a.parentID,'1');assert.equal(a.modified,'','no local dateModified reads as empty');f.annotation.fields.dateModified='2026-09-01 10:00:00';assert.equal((await f.service.annotations([1]))[0].modified,'2026-09-01 10:00:00');assert.equal((await f.service.annotations([3])).length,1);
 assert.equal((await f.service.attachments([1]))[0].path,'/tmp/sample.pdf');
 f.annotation.annotationPosition='bad';assert.equal((await f.service.annotations([1]))[0].pageIndex,null);
});
test('annotationCounts groups annotations by their regular-item parent from one library read',async()=>{
 const f=fixture();
 f.add('journalArticle',6);f.add('attachment',7,{parentID:6,attachmentContentType:'application/pdf'});f.add('annotation',8,{parentID:7});
 f.add('annotation',9,{parentID:2}); // a second highlight in item 1's own attachment
 assert.deepEqual(await f.service.annotationCounts([1,6]),{'1':2,'6':1});
 // Asking about item 1 alone leaves item 6's annotation out, not lumped in.
 assert.deepEqual(await f.service.annotationCounts([1]),{'1':2});
 assert.deepEqual(await f.service.annotationCounts([]),{});
});
test('backlinks find related items and note navigation links without substring key matches',async()=>{
 const f=fixture();f.add('journalArticle',5,{relatedItems:['K1']});f.note.html='<a href="zotero://open-pdf/library/items/K2?annotation=K3">Quote</a>';
 f.add('note',6,{html:'<a href="zotero://select/library/items/K10">Different</a>'});
 const links=await f.service.backlinks(1);assert.deepEqual(links.map(v=>v.id).sort(),['4','5']);
});
test('createNote escapes plain text and annotation extraction uses native rich-source serialization',async()=>{
 const f=fixture();const id=await f.service.createNote(1,'<img onerror="bad">\n& test');assert.match(f.items.get(Number(id)).html,/&lt;img/);assert.doesNotMatch(f.items.get(Number(id)).html,/<img/);
 const noteID=await f.service.noteFromAnnotations([3]);const note=f.items.get(Number(noteID));assert.match(note.html,/zotero:\/\/open-pdf/);assert.equal(note.parentID,1);assert.equal(note.libraryID,1);
 const other=f.add('journalArticle',6);f.add('attachment',7,{parentID:6,attachmentContentType:'application/pdf'});f.add('annotation',8,{parentID:7});await assert.rejects(f.service.noteFromAnnotations([3,8]),/share/);
});
test('tag edits preserve retained types and additive edits preserve state markers',async()=>{
 const f=fixture();f.parent.tags.push({tag:'style-custom:rating:4',type:0});
 await f.service.addTags([1],['science/method','new']);assert.equal(f.parent.tags.length,4);assert.equal(f.parent.tags[0].type,1);assert.ok(f.parent.tags.find(t=>t.tag==='style-custom:rating:4'));
 await f.service.setTags([1],['science/method','replacement']);assert.deepEqual(f.parent.tags,[{tag:'science/method',type:1},{tag:'replacement',type:0}]);
 await assert.rejects(f.service.addTags(undefined,['x']));
});
test('batch edit checks all items before mutations, rejects dirty/cross-library and reloads failures',async()=>{
 const f=fixture();const other=f.add('journalArticle',5,{libraryID:2});const original=JSON.stringify(f.parent.tags);
 await assert.rejects(f.service.setTags([1,5],['x']),/read-only/);assert.equal(JSON.stringify(f.parent.tags),original);
 f.parent.dirty=true;await assert.rejects(f.service.addTags([1],['x']),/unsaved/);f.parent.dirty=false;
 other.libraryID=1;other.fail=true;await assert.rejects(f.service.setTags([1,5],['x']),/write failed/);assert.equal(JSON.stringify(f.parent.tags),original);
 other.libraryID=2;await assert.rejects(f.service.relate([1,5]),/same library/);
});
test('relate is symmetric and preserves unrelated relations',async()=>{
 const f=fixture();f.add('journalArticle',5);f.parent.relatedItems=['K9'];await f.service.relate([1,5]);assert.deepEqual(f.parent.relatedItems,['K9','K5']);assert.deepEqual(f.items.get(5).relatedItems,['K1']);
});
test('remarks use own cache and failures restore previous value',async()=>{
 const f=fixture();const original=f.parent.fields.extra;await f.service.setRemark(1,'remark');assert.equal(f.runtime.entry(f.parent).remark,'remark');assert.equal(f.parent.fields.extra,original);
 f.runtime.flush=async()=>{throw Error('disk');};await assert.rejects(f.service.setRemark(1,'lost'));assert.equal(f.runtime.entry(f.parent).remark,'remark');
});
test('native opening routes notes and annotations, collection counts exclude children',async()=>{
 const f=fixture();await f.service.openItem(4);assert.deepEqual(f.opened,[['select',4]],'a note is selected in the item pane, never opened in its own window');
 // A file goes the way of a double click in Zotero, which downloads one that is not on this computer. The place asked for goes with it in the reader's own words;
 // with none, no place at all is given: an empty one opens the paper at its first page and not where it was left.
 f.opened.length=0;for(const [id,options] of [[3],[3,{pageIndex:2}],[2,{pageIndex:2}],[2],[1],[1,{pageIndex:4}],[1,{pageIndex:-1}]])await f.service.openItem(id,options);
 const at=location=>({location});
 assert.deepEqual(f.opened,[['items',[2],at({annotationID:'K3'})],['items',[2],at({annotationID:'K3'})],['items',[2],at({pageIndex:2})],['items',[2],{}],['items',[1],{}],['items',[1],at({pageIndex:4})],['items',[1],{}]]);
 assert.equal((await f.service.collections(1))[0].count,1);
});

test('transaction guard rejection does not reload or discard newly dirty user state',async()=>{
 const f=fixture();let reloads=0;f.parent.reload=async()=>{reloads++;};
 f.Z.DB.executeTransaction=async fn=>{f.parent.dirty=true;f.parent.tags.push({tag:'user edit',type:0});return fn();};
 await assert.rejects(f.service.addTags([1],['plugin edit']),/unsaved/);
 assert.equal(reloads,0);assert.ok(f.parent.tags.find(t=>t.tag==='user edit'));assert.ok(!f.parent.tags.find(t=>t.tag==='plugin edit'));
});

test('backlinks do not confuse the same item key in another library route',async()=>{
 const f=fixture();f.note.html='<a href="zotero://select/groups/999/items/K1">Other library</a>';
 assert.deepEqual(await f.service.backlinks(1),[]);
});

test('failed later tag save restores DB tags and retains concurrent additions, removals, type changes',async()=>{
 const f=fixture();f.parent.tags=[{tag:'keep',type:0},{tag:'remove',type:0},{tag:'type',type:0}];const other=f.add('journalArticle',5);
 other.save=async()=>{f.parent.setTags([{tag:'keep',type:0},{tag:'type',type:1},{tag:'plugin',type:0},{tag:'user',type:0}]);throw Error('late failure');};
 await assert.rejects(f.service.addTags([1,5],['plugin']),/late failure/);
 assert.deepEqual(f.parent.tags,[{tag:'keep',type:0},{tag:'type',type:1},{tag:'user',type:0}]);assert.equal(f.parent.dirty,true);
});
test('failed relation batch retains external relation changes without failed plugin edges',async()=>{
 const f=fixture();f.parent.relatedItems=['K9','K8'];const other=f.add('journalArticle',5);
 other.save=async()=>{f.parent.setRelations({'dc:relation':['K9','K5','K7'],'owl:sameAs':['https://example.org/user']});throw Error('late failure');};
 await assert.rejects(f.service.relate([1,5]),/late failure/);
 assert.deepEqual(f.parent.relatedItems,['K9','K7']);assert.deepEqual(f.parent.otherRelations,{'owl:sameAs':['https://example.org/user']});assert.equal(f.parent.dirty,true);
});

test('exact tag removal preserves nested descendants, status, rating and retained types',async()=>{
 const f=fixture();f.parent.tags=[{tag:'topic',type:1},{tag:'topic/nested',type:1},{tag:'/done',type:0},{tag:'style-custom:rating:4',type:0},{tag:'★★★★',type:0},{tag:'other',type:1}];
 await f.service.removeTags([1],['topic']);assert.deepEqual(f.parent.tags,[{tag:'topic/nested',type:1},{tag:'/done',type:0},{tag:'style-custom:rating:4',type:0},{tag:'★★★★',type:0},{tag:'other',type:1}]);
 await assert.rejects(f.service.removeTags(undefined,['other']));f.parent.dirty=true;await assert.rejects(f.service.removeTags([1],['other']),/unsaved/);assert.ok(f.parent.tags.some(t=>t.tag==='other'));
});

test('older failed remark flush does not overwrite a newer successful remark',async()=>{
 const f=fixture();let rejectFirst;const first=new Promise((_,reject)=>{rejectFirst=reject;});let calls=0;f.runtime.flush=()=>++calls===1?first:Promise.resolve();
 const old=f.service.setRemark(1,'Older remark');await Promise.resolve();await Promise.resolve();const expected=assert.rejects(old,/older failure/);await f.service.setRemark(1,'Newer remark');rejectFirst(Error('older failure'));await expected;assert.equal(f.runtime.entry(f.parent).remark,'Newer remark');
});

test('remark save revisions are shared by window services including identical newer values',async()=>{
 const f=fixture(),otherWindow=Library.create({Zotero:f.Z,runtime:f.runtime});let rejectFirst;const pending=new Promise((_,reject)=>{rejectFirst=reject;});let calls=0;f.runtime.flush=()=>++calls===1?pending:Promise.resolve();
 const first=f.service.setRemark(1,'Same text');await Promise.resolve();await Promise.resolve();const rejected=assert.rejects(first);await otherWindow.setRemark(1,'Same text');rejectFirst(Error('old window failed'));await rejected;assert.equal(f.runtime.entry(f.parent).remark,'Same text');
});

test('R01 branch rename merges existing destinations without losing types or sibling tags',async()=>{
 const f=fixture();f.parent.tags=[{tag:'topic',type:1},{tag:'topic/a',type:1},{tag:'topic/ab',type:0},{tag:'topicish',type:1},{tag:'target/a',type:0},{tag:'/done',type:0},{tag:'style-custom:rating:4',type:0}];
 const result=await f.service.renameTagBranch([1],'topic','target');assert.deepEqual(result,{updatedItems:1,renamedTags:3,mergedTags:1});
 const byName=new Map(f.parent.tags.map(t=>[t.tag,t.type]));assert.equal(byName.get('target'),1);assert.equal(byName.get('target/a'),0);assert.equal(byName.get('target/ab'),0);assert.equal(byName.get('topicish'),1);assert.ok(byName.has('/done'));assert.ok(byName.has('style-custom:rating:4'));assert.equal(f.parent.tags.length,6);
});
test('R01 exact rename and scoped guards prevent subtree and cross-library changes',async()=>{
 const f=fixture();await f.service.renameTagBranch([1],'science/method','method',{subtree:false});assert.ok(f.parent.tags.some(t=>t.tag==='science/data'));assert.ok(f.parent.tags.some(t=>t.tag==='method'));
 const other=f.add('journalArticle',5,{libraryID:2});await assert.rejects(f.service.renameTagBranch([1,5],'method','changed'),/same library/);assert.ok(f.parent.tags.some(t=>t.tag==='method'));
 await assert.rejects(f.service.renameTagBranch([1],'/done','done'));await assert.rejects(f.service.renameTagBranch([1],'method','style-custom:rating:0'));
 // A favourite of another plugin is known by this name alone.
 await assert.rejects(f.service.renameTagBranch([1],'★','favourite'),/favourite tags cannot be renamed/);
});
test('R01 moving a branch below itself maps each original suffix once and rolls back batch failure',async()=>{
 const f=fixture();f.parent.tags=[{tag:'a',type:1},{tag:'a/b',type:0}];await f.service.renameTagBranch([1],'a','a/new');assert.deepEqual(f.parent.tags,[{tag:'a/new',type:1},{tag:'a/new/b',type:0}]);
 const other=f.add('journalArticle',5,{tags:[{tag:'a/new',type:0}],fail:true});const before=structuredClone(f.parent.tags);await assert.rejects(f.service.renameTagBranch([1,5],'a/new','target'),/write failed/);assert.deepEqual(f.parent.tags,before);
});

test('R02 recolor validates complete parent chain before changing annotation color',async()=>{
 const f=fixture();assert.equal(await f.service.recolorAnnotations([3],'#FF6666'),1);assert.equal(f.annotation.annotationColor,'#ff6666');assert.equal(f.annotation.annotationComment,'Comment');assert.equal(f.annotation.annotationText,'Quote');
 f.parent.dirty=true;await assert.rejects(f.service.recolorAnnotations([3],'#00ff00'),/unsaved/);assert.equal(f.annotation.annotationColor,'#ff6666');f.parent.dirty=false;f.attachment.libraryID=2;await assert.rejects(f.service.recolorAnnotations([3],'#00ff00'));await assert.rejects(f.service.recolorAnnotations([3],'red'));
});
test('R02 failed bulk recolor preserves newer annotation comments and user colors',async()=>{
 const f=fixture(),other=f.add('annotation',5,{parentID:2,annotationColor:'#aaaaaa',annotationComment:'Other'});const originals=new Map([[3,{annotationColor:'#ffff00',annotationComment:'Comment'}],[5,{annotationColor:'#aaaaaa',annotationComment:'Other'}]]);
 for(const annotation of [f.annotation,other])annotation.reload=async()=>{Object.assign(annotation,originals.get(annotation.id));};
 other.save=async()=>{f.annotation.annotationColor='#00ff00';f.annotation.annotationComment='User comment while saving';throw Error('second annotation failed');};
 await assert.rejects(f.service.recolorAnnotations([3,5],'#ff0000'),/second annotation failed/);assert.equal(f.annotation.annotationColor,'#00ff00');assert.equal(f.annotation.annotationComment,'User comment while saving');assert.equal(other.annotationColor,'#aaaaaa');
});
test('R02 a parent becoming dirty mid-batch aborts later recolors without discarding parent edits',async()=>{
 const f=fixture(),other=f.add('annotation',5,{parentID:2,annotationColor:'#111111'});f.annotation.reload=async()=>{f.annotation.annotationColor='#ffff00';};f.annotation.save=async()=>{f.parent.dirty=true;f.parent.tags.push({tag:'user draft',type:0});};
 await assert.rejects(f.service.recolorAnnotations([3,5],'#ff0000'),/unsaved/);assert.equal(f.annotation.annotationColor,'#ffff00');assert.equal(other.annotationColor,'#111111');assert.ok(f.parent.tags.some(t=>t.tag==='user draft'));assert.equal(f.parent.dirty,true);
});

test('R03 selected relation removal is symmetric and preserves other links and predicates',async()=>{
 const f=fixture(),second=f.add('journalArticle',5,{relatedItems:['K1','K8']});f.parent.relatedItems=['K5','K9'];f.parent.otherRelations={'owl:sameAs':['https://example.org/identity']};
 assert.equal(await f.service.unrelate([1,5]),2);assert.deepEqual(f.parent.relatedItems,['K9']);assert.deepEqual(second.relatedItems,['K8']);assert.deepEqual(f.parent.otherRelations,{'owl:sameAs':['https://example.org/identity']});assert.equal(await f.service.unrelate([1,5]),0);
});
test('R03 relation removal rejects cross-library input and restores links after later failure',async()=>{
 const f=fixture(),second=f.add('journalArticle',5,{relatedItems:['K1']});f.parent.relatedItems=['K5'];second.fail=true;await assert.rejects(f.service.unrelate([1,5]),/write failed/);assert.deepEqual(f.parent.relatedItems,['K5']);second.libraryID=2;await assert.rejects(f.service.unrelate([1,5]),/same library/);
});
test('R03 unlink handles one-sided edges and retains concurrent unrelated edits on rollback',async()=>{
 const f=fixture(),second=f.add('journalArticle',5,{relatedItems:[]});f.parent.relatedItems=['K5','K9'];assert.equal(await f.service.unrelate([1,5]),1);assert.deepEqual(f.parent.relatedItems,['K9']);
 f.parent.relatedItems=['K5','K9'];second.relatedItems=['K1'];second.save=async()=>{f.parent.relatedItems=['K9','K7'];throw Error('late unlink failure');};await assert.rejects(f.service.unrelate([1,5]),/late unlink failure/);assert.deepEqual(f.parent.relatedItems,['K5','K9','K7']);assert.equal(f.parent.dirty,true);
});

test('R04 collection scope returns deduplicated direct or recursive regular item IDs',async()=>{
 const f=fixture(),second=f.add('journalArticle',5),deleted=f.add('journalArticle',6,{deleted:true});const collections=new Map();
 collections.set(10,{id:10,libraryID:1,getChildItems:()=>[f.parent,f.attachment,deleted],getChildCollections:()=>[collections.get(11)]});collections.set(11,{id:11,libraryID:1,getChildItems:()=>[f.parent,second],getChildCollections:()=>[]});f.Z.Collections.getAsync=async id=>collections.get(id);
 assert.deepEqual(await f.service.collectionItems(10,{libraryID:1}),['1']);assert.deepEqual(await f.service.collectionItems(10,{libraryID:1,recursive:true}),['1','5']);
 await assert.rejects(f.service.collectionItems(10,{libraryID:2}),/library/);await assert.rejects(f.service.collectionItems(10,{}),/library/i);
});
test('R04 collection scope rejects foreign descendants and terminates cycles',async()=>{
 const f=fixture(),root={id:10,libraryID:1,getChildItems:()=>[f.parent]},child={id:11,libraryID:2,getChildItems:()=>[]};root.getChildCollections=()=>[child];child.getChildCollections=()=>[root];f.Z.Collections.getAsync=async id=>id===10?root:child;
 await assert.rejects(f.service.collectionItems(10,{libraryID:1,recursive:true}),/library/);child.libraryID=1;assert.deepEqual(await f.service.collectionItems(10,{libraryID:1,recursive:true}),['1']);
});
test('R04 querying another library collection does not change default note scope',async()=>{
 const f=fixture(),other=f.add('journalArticle',5,{libraryID:2});f.add('note',6,{libraryID:2,parentID:5,html:'Other library note'});await f.service.snapshot(1);
 f.Z.Collections.getAsync=async()=>({id:12,libraryID:2,getChildItems:()=>[other]});assert.deepEqual(await f.service.collectionItems(12,{libraryID:2}),['5']);assert.deepEqual((await f.service.notes()).map(n=>n.id),['4']);
 f.Z.Collections.getAsync=async()=>({id:10,libraryID:1,getChildItems:()=>[other]});await assert.rejects(f.service.collectionItems(10,{libraryID:1}),/another library/);
});

test('R13 annotation backlinks distinguish two highlights in the same attachment',async()=>{
 const f=fixture();f.add('annotation',5,{parentID:2,annotationText:'Other quote'});const uri=f.Z.URI.getItemURI(f.attachment);
 f.note.html='<span data-annotation="'+encodeURIComponent(JSON.stringify({attachmentURI:uri,annotationKey:'K3'}))+'">Quote A</span>';
 f.add('note',6,{html:'<span data-annotation="'+encodeURIComponent(JSON.stringify({attachmentURI:uri,annotationKey:'K5'}))+'">Quote B</span>'});
 f.add('note',7,{html:'<a href="zotero://open-pdf/library/items/K2?page=1&amp;annotation=K3">Specific quote</a>'});f.add('note',8,{html:'<a href="zotero://open-pdf/library/items/K2?page=1">Whole attachment</a>'});
 assert.deepEqual((await f.service.backlinks(3)).map(n=>n.id),['4','7']);assert.deepEqual((await f.service.backlinks(5)).map(n=>n.id),['6']);
});
test('R13 annotation backlinks accept escaped metadata and reject group or annotation-key collisions',async()=>{
 const f=fixture(),uri=f.Z.URI.getItemURI(f.attachment);
 f.note.html='<span data-annotation="'+JSON.stringify({attachmentURI:uri,annotationKey:'K3'}).replace(/"/g,'&quot;')+'">Escaped</span>';
 f.add('note',5,{html:'<a href="zotero://open-pdf/groups/999/items/K2?annotation=K3">Other library</a>'});
 f.add('note',6,{html:'<a href="zotero://select/library/items/K30">Other annotation</a>'});
 f.add('note',7,{html:'<a href="'+encodeURIComponent('zotero://select/library/items/K3')+'">Direct</a>'});
 f.add('note',8,{html:'<span data-annotation="'+encodeURIComponent(JSON.stringify({attachmentURI:'http://zotero.org/groups/999/items/K2',annotationKey:'K3'}))+'">Foreign annotation</span>'});
 assert.deepEqual((await f.service.backlinks(3)).map(n=>n.id),['4','7']);
});
test('R13 malformed or ambiguous annotation references and quoted markup do not create backlinks',async()=>{
 const f=fixture(),data=encodeURIComponent(JSON.stringify({attachmentURI:f.Z.URI.getItemURI(f.attachment),annotationKey:'K3'}));f.note.html='<p>&lt;span data-annotation="'+data+'"&gt;example&lt;/span&gt;</p>';
 f.add('note',5,{html:'<a href="zotero://open-pdf/library/items/K2?annotation=K3&amp;annotation=K5">Ambiguous</a>'});f.add('note',6,{html:'<span data-annotation="%invalid">Broken</span>'});assert.deepEqual(await f.service.backlinks(3),[]);
});

function mergeFixture(){
 const f=fixture();Object.assign(f.annotation,{annotationText:'First paragraph',annotationComment:'First comment',annotationColor:'#ffff00',annotationSortIndex:'00002|000001|00000',annotationPosition:JSON.stringify({pageIndex:2,rects:[[0,0,10,10]]}),tags:[{tag:'one',type:1}]});
 const second=f.add('annotation',5,{parentID:2,annotationType:'highlight',annotationText:'Second paragraph',annotationComment:'Second comment',annotationColor:'#ffff00',annotationSortIndex:'00003|000001|00000',annotationPosition:JSON.stringify({pageIndex:3,rects:[[1,1,20,20]]}),tags:[{tag:'two',type:0}]});
 const originalTransaction=f.Z.DB.executeTransaction;f.Z.DB.executeTransaction=async fn=>originalTransaction(async()=>{for(const item of f.items.values())item.before={...item.before,annotationType:item.annotationType,annotationText:item.annotationText,annotationComment:item.annotationComment,annotationColor:item.annotationColor,annotationSortIndex:item.annotationSortIndex,annotationPosition:item.annotationPosition,deleted:item.deleted};return fn();});
 return {...f,second};
}
test('R15 adjacent-page merge preserves geometry, paragraphs, comments and tags in reading order',async()=>{
 const f=mergeFixture();assert.equal(await f.service.mergeAnnotations([5,3]),'3');assert.equal(f.second.deleted,true);assert.equal(f.annotation.deleted,undefined);assert.deepEqual(JSON.parse(f.annotation.annotationPosition),{pageIndex:2,rects:[[0,0,10,10]],nextPageRects:[[1,1,20,20]]});assert.equal(f.annotation.annotationText,'First paragraph\n\nSecond paragraph');assert.equal(f.annotation.annotationComment,'First comment\n\nSecond comment');assert.deepEqual(f.annotation.tags,[{tag:'one',type:1},{tag:'two',type:0}]);
});
test('an annotation merged into another leaves the PDF that is open, and only that one; a reader that cannot be told undoes nothing',async()=>{
 const f=mergeFixture(),told=[],reader=(itemID,tell)=>({itemID,unsetAnnotations:tell||(keys=>{told.push([itemID,keys]);return Promise.resolve();})});
 f.Z.Reader={_readers:[reader(2),reader(77),reader(2,()=>{throw Error('dead object');}),reader(2,()=>Promise.reject(Error('closed')))]};
 assert.equal(await f.service.mergeAnnotations([3,5]),'3');assert.deepEqual(told,[[2,['K5']]]);assert.equal(f.second.deleted,true);
 const g=mergeFixture(),none=[];g.Z.Reader={_readers:[{itemID:2,unsetAnnotations:async keys=>{none.push(keys);}}]};g.second.fail=true;
 await assert.rejects(g.service.mergeAnnotations([3,5]),/write failed/);assert.deepEqual(none,[],'nothing was merged, so nothing leaves');
});
test('R15 merge rejects stale, external, mismatched or unsupported selections without writes',async()=>{
 const f=mergeFixture();await assert.rejects(f.service.mergeAnnotations([3,5],{isCurrent:()=>false}),/changed|active/);f.second.annotationIsExternal=true;await assert.rejects(f.service.mergeAnnotations([3,5]),/external/i);f.second.annotationIsExternal=false;
 f.second.annotationColor='#ff0000';await assert.rejects(f.service.mergeAnnotations([3,5]),/color/);f.second.annotationColor='#ffff00';f.second.annotationPosition=JSON.stringify({pageIndex:4,rects:[[1,1,20,20]]});await assert.rejects(f.service.mergeAnnotations([3,5]),/adjacent/);assert.equal(f.second.deleted,undefined);assert.equal(f.annotation.annotationText,'First paragraph');
});
test('R15 failure trashing an extra annotation rolls back survivor geometry and recoverable deletion',async()=>{
 const f=mergeFixture(),oldPosition=f.annotation.annotationPosition;f.second.fail=true;await assert.rejects(f.service.mergeAnnotations([3,5]),/write failed/);assert.equal(f.annotation.annotationPosition,oldPosition);assert.equal(f.annotation.annotationText,'First paragraph');assert.deepEqual(f.annotation.tags,[{tag:'one',type:1}]);assert.equal(f.second.deleted,undefined);
});
test('R15 combines existing next-page rectangles and refuses three-page or malformed geometry',async()=>{
 const f=mergeFixture();f.annotation.annotationPosition=JSON.stringify({pageIndex:2,rects:[[0,0,10,10]],nextPageRects:[[2,2,5,5]]});await f.service.mergeAnnotations([3,5]);assert.deepEqual(JSON.parse(f.annotation.annotationPosition).nextPageRects,[[2,2,5,5],[1,1,20,20]]);
 const other=mergeFixture();other.second.annotationPosition=JSON.stringify({pageIndex:3,rects:[[1,1,20,20]],nextPageRects:[[2,2,30,30]]});await assert.rejects(other.service.mergeAnnotations([3,5]),/adjacent/);other.second.annotationPosition=JSON.stringify({pageIndex:2,rects:[[9,9,1,1]]});await assert.rejects(other.service.mergeAnnotations([3,5]),/geometry/);assert.equal(other.second.deleted,undefined);
});
test('R15 rollback preserves edits made to the survivor while an extra save fails',async()=>{
 const f=mergeFixture();f.second.save=async()=>{f.annotation.annotationComment='Concurrent user comment';f.annotation.setTags([...f.annotation.getTags(),{tag:'user tag',type:0}]);throw Error('merge failed');};
 await assert.rejects(f.service.mergeAnnotations([3,5]),/merge failed/);assert.equal(f.annotation.annotationText,'First paragraph');assert.equal(f.annotation.annotationComment,'Concurrent user comment');assert.deepEqual(f.annotation.tags,[{tag:'one',type:1},{tag:'user tag',type:0}]);assert.equal(f.second.deleted,undefined);
});
test('R15 reader change after survivor save rolls back before deleting the other annotation',async()=>{
 const f=mergeFixture();let active=true;f.annotation.save=async()=>{active=false;};await assert.rejects(f.service.mergeAnnotations([3,5],{isCurrent:()=>active}),/changed/);assert.equal(f.annotation.annotationText,'First paragraph');assert.equal(f.second.deleted,undefined);
});

test('the snapshot carries the ISSN so a journal number can be searched for',async()=>{
 const f=fixture();f.parent.fields.ISSN='2041-1723';
 const rows=await f.service.snapshot(1);
 assert.equal(rows[0].issn,'2041-1723');
 const bare=f.add('journalArticle',8);
 const all=await f.service.snapshot(1);
 assert.equal(all.find(r=>r.id===String(bare.id)).issn,'','an item with no ISSN gets an empty string, never undefined');
});
test('a merge that would trash an annotation a note quotes stops first and names the note',async()=>{
 const f=mergeFixture();
 f.add('note',9,{html:'<a href="zotero://open-pdf/library/items/K2?annotation=K5">Second quote</a>',getNoteTitle(){return 'Reading notes';}});
 await assert.rejects(f.service.mergeAnnotations([3,5]),/노트 1개가 인용/);
 assert.equal(f.second.deleted,undefined,'nothing was trashed');
 // The backlinks view being off does not switch the check off, nor block a safe merge.
 const g=mergeFixture();g.runtime.featureEnabled=id=>id!=='backlinks';
 assert.equal(await g.service.mergeAnnotations([5,3]),'3');
});
test('the reader\'s backlinks read each note once while the notes are unchanged',async()=>{
 const f=fixture();
 let reads=0;const html='<a href="zotero://open-pdf/library/items/K2?annotation=K3">Quote</a>';
 f.note.getNote=()=>{reads++;return html;};
 await f.service.backlinks(3,{revision:'r1'});await f.service.backlinks(3,{revision:'r1'});
 assert.equal(reads,1,'the second annotation reuses the first read');
 await f.service.backlinks(3,{revision:'r2'});
 assert.equal(reads,2,'a changed note (a new revision) is read again');
 await f.service.backlinks(3);await f.service.backlinks(3);
 assert.equal(reads,4,'without a revision, nothing is kept');
});
test('a merge does not go ahead when a note cannot be read, and a note not yet loaded is loaded first',async()=>{
 const f=mergeFixture();
 const quoting=f.add('note',9,{html:'<a href="zotero://open-pdf/library/items/K2?annotation=K5">Second quote</a>',getNoteTitle(){return 'Unloaded';}});
 let loaded=false;const real=quoting.getNote.bind(quoting);
 quoting.getNote=()=>{if(!loaded)throw new Error('not loaded');return real();};quoting.loadDataType=async()=>{loaded=true;};
 await assert.rejects(f.service.mergeAnnotations([3,5]),/노트 1개가 인용/,'loaded, read, and found quoting');
 const g=mergeFixture();const broken=g.add('note',9,{html:''});broken.getNote=()=>{throw new Error('broken');};broken.loadDataType=async()=>{};
 await assert.rejects(g.service.mergeAnnotations([3,5]),/읽지 못해/);
 assert.equal(g.second.deleted,undefined);
});
test('a failed memo save puts back only what it wrote, and a failed trash leaves the item where it was',async()=>{
 const f=fixture();
 f.annotation.annotationComment='old';
 f.annotation.saveTx=async()=>{f.annotation.annotationComment='typed in the reader meanwhile';throw new Error('disk full');};
 await assert.rejects(f.service.setAnnotationComment(3,'from the panel'));
 assert.equal(f.annotation.annotationComment,'typed in the reader meanwhile','the newer edit is not undone');
 f.note.save=async()=>{throw new Error('locked');};
 await assert.rejects(f.service.trashItems([4]));
 assert.notEqual(f.note.deleted,true,'not left marked deleted after the save failed');
 const readOnly=f.add('note',55,{libraryID:2});
 await assert.rejects(f.service.trashItems([readOnly.id]),/read-only/);
 assert.notEqual(readOnly.deleted,true);
});
test('a removed automatic tag comes back automatic, on its own paper, and a whole batch trash is all or none',async()=>{
 const f=fixture();f.parent.tags=[{tag:'auto',type:1},{tag:'keep',type:0}];
 const result=await f.service.removeTags([1],['auto']);
 assert.deepEqual(result.removed,[{id:'1',tag:'auto',type:1}]);
 f.parent.dirty=false;
 await f.service.restoreTags(result.removed);
 assert.deepEqual(f.parent.tags.find(t=>t.tag==='auto'),{tag:'auto',type:1});
 const a=f.add('note',60,{}),b=f.add('note',61,{libraryID:2});
 await assert.rejects(f.service.trashItems([60,61]),/read-only/);
 assert.notEqual(a.deleted,true,'the first is not trashed when the second is refused');
});
test('r21 synthesisNote makes one standalone note from several papers: evidence, annotations, links back',async()=>{
 const f=fixture();
 f.add('journalArticle',6,{fields:{title:'Second <paper>',date:'2021-03-01'}});
 f.add('attachment',7,{parentID:6,attachmentContentType:'application/pdf'});
 f.add('annotation',8,{parentID:7,annotationText:'Second quote',annotationComment:'',annotationPosition:'{"pageIndex":4}'});
 const id=await f.service.synthesisNote([
  {id:1,evidence:[['생물종/균주','E. coli K-12'],['결과','']],annotationIDs:[3]},
  {id:6,evidence:[['한계','small n & noisy']],annotationIDs:[8]}
 ],{title:'비교 정리'});
 const note=f.items.get(Number(id));
 assert.equal(note.parentID,undefined,'standalone, no parent');assert.equal(note.libraryID,1);
 assert.match(note.html,/비교 정리/);
 assert.match(note.html,/zotero:\/\/select\/library\/items\/K1/);assert.match(note.html,/zotero:\/\/select\/library\/items\/K6/);
 assert.match(note.html,/zotero:\/\/open-pdf\/library\/items\/K2\?page=3&amp;annotation=K3/);
 assert.match(note.html,/zotero:\/\/open-pdf\/library\/items\/K7\?page=5&amp;annotation=K8/);
 assert.match(note.html,/E\. coli K-12/);assert.doesNotMatch(note.html,/<b>결과/,'empty evidence is left out');
 assert.match(note.html,/small n &amp; noisy/);assert.match(note.html,/Second &lt;paper&gt;/);
 await assert.rejects(f.service.synthesisNote([{id:1,annotationIDs:[8]}]),/another paper/);
 await assert.rejects(f.service.synthesisNote([]),/Select papers/);
});

test('graph finds neighbours across the whole library and limits only what is drawn (paper #800 keeps its links)', () => {
 const s = fixture().service;
 const rows = Array.from({length: 1200}, (_, i) => ({id: String(i + 1), title: 'P' + (i + 1), related: [], tags: [], authors: ''}));
 rows[799].related = ['5', '1100'];
 rows[4].related = [];
 const g = s.graph(rows, {mode: 'related', limit: 500});
 const ids = new Set(g.nodes.map(n => n.id));
 assert.equal(g.nodes.length, 500, 'the drawing is limited');
 assert.ok(ids.has('800') && ids.has('5') && ids.has('1100'), 'linked papers beyond #500 are drawn before isolated ones');
 assert.equal(g.edges.length, 2, 'both of #800\'s links survive');
 assert.equal(g.truncated, true);
 assert.equal(g.total, 1200);
 // A focused paper's neighbours come first even when the limit is tiny.
 const ego = s.graph(rows, {mode: 'related', limit: 3, focus: '800'});
 assert.deepEqual(ego.nodes.map(n => n.id).sort(), ['1100', '5', '800']);
 // Tags and authors: a shared tag between #5 and #900 is found though #900 is past the first 500.
 const tagged = rows.map(r => ({...r, tags: r.id === '5' || r.id === '900' ? ['shared'] : []}));
 const t = s.graph(tagged, {mode: 'tags', limit: 500});
 assert.ok(t.edges.some(e => [e.source, e.target].sort().join() === ['5', '900'].sort().join()));
 // Past 2,000 edges the focus paper's own links are the ones kept.
 const dense = Array.from({length: 2500}, (_, i) => ({id: String(i + 1), title: 'D', related: i > 0 ? [String(i)] : [], tags: [], authors: ''}));
 const cut = s.graph(dense, {mode: 'related', limit: 3000, focus: '2500'});
 assert.equal(cut.edges.length, 2000);
 assert.ok(cut.edges.some(e => e.source === '2499' || e.target === '2499'), 'the focus link is kept');
});
test('reading the annotations of 1,200 papers costs a few thousand lookups, not 13,000: each parent is fetched once',async()=>{
 const f=fixture();
 const counts={getAsync:0,getAll:0};
 const realGet=f.Z.Items.getAsync,realAll=f.Z.Items.getAll;
 f.Z.Items.getAsync=async id=>{counts.getAsync++;return realGet(id);};
 f.Z.Items.getAll=async id=>{counts.getAll++;return realAll(id);};
 let next=1000;const ids=[];
 for(let p=0;p<1200;p++){
  const paper=f.add('journalArticle',next++);const pdf=f.add('attachment',next++,{parentID:paper.id,attachmentContentType:'application/pdf'});ids.push(paper.id);
  const marks=[];for(let a=0;a<10;a++)marks.push(f.add('annotation',next++,{parentID:pdf.id,annotationText:'t'+a,annotationPosition:'{"pageIndex":'+a+'}'}));
  // The fixture's own child lookups scan every item; indexed here so 14,400 items stay quick.
  paper.getAttachments=()=>[pdf.id];pdf.getAnnotations=()=>marks;
 }
 const rows=await f.service.annotations(ids);
 assert.equal(rows.length,12000,'every annotation is read');
 assert.equal(rows.filter(r=>r.parentID&&r.attachmentID).length,12000,'each knows its paper and file');
 assert.ok(counts.getAsync<=2500,'parent lookups are shared: '+counts.getAsync+' getAsync calls (was about 13,200)');
 const all=await f.service.annotations();
 assert.ok(all.length>=12000);assert.equal(counts.getAll,1,'the whole-library read is one getAll');
});

// A Zotero that keeps pictures with a note, in a transaction of its own, and says an unsaved note's pictures in its text.
function pictureWorld(f){
 const imported=[],saved=[];let inside=0,next=90;
 const run=f.Z.DB.executeTransaction;f.Z.DB.executeTransaction=async fn=>{inside++;try{return await run.call(f.Z.DB,fn);}finally{inside--;}};
 f.Z.Attachments={importEmbeddedImage:async({blob,parentItemID})=>{
  assert.equal(inside,0,'Zotero opens a transaction of its own for it');const note=f.items.get(parentItemID);saved.push(note.html);
  imported.push([blob.type,Buffer.from(await blob.arrayBuffer()).toString()]);return f.add('attachment',++next,{parentID:parentItemID,key:'PIC'+next});}};
 f.Z.getString=key=>key==='annotation-image-not-available'?'[Image not available]':key;
 f.Z.EditorInstance={createNoteFromAnnotations:async(input,opts)=>{assert.equal(opts.noSave,true);const note=new f.Z.Item('note');
  note.setNote('<div data-schema-version="9"><h1>Annotations</h1>\n'+input.map(i=>i.annotationType==='highlight'?'<p>'+i.annotationText+'</p>'
   :'<p><img class="image" src="data:image/png;base64,'+Buffer.from('bytes of '+i.id).toString('base64')+'" width="200" height="100" data-annotation="%7B%22key%22%3A%22'+i.key+'%22%7D"/><br/>(cited) '+i.annotationComment+'</p>').join('')+'</div>');return note;}};
 f.add('annotation',5,{parentID:2,annotationType:'image',annotationText:'',annotationComment:'a device',annotationPosition:'{"pageIndex":3}'});
 f.add('annotation',6,{parentID:2,annotationType:'image',annotationText:'',annotationComment:'its curve',annotationPosition:'{"pageIndex":4}'});
 return {imported,saved};
}
test('a note made from picture annotations keeps its pictures as Zotero does, with the note and not inside its text, which would be too long to sync',async()=>{
 const f=fixture(),{imported,saved}=pictureWorld(f);
 const id=await f.service.noteFromAnnotations([3,5,6]),note=f.items.get(Number(id));
 assert.deepEqual(imported,[['image/png','bytes of 5'],['image/png','bytes of 6']],'each picture, byte for byte');
 assert.doesNotMatch(saved[0],/data:image|<img/);assert.match(saved[0],/a device[\s\S]*its curve/,'the words were saved before a picture was');
 assert.equal(note.html,'<div data-schema-version="9"><h1>Annotations</h1>\n<p>Quote</p>'
  +'<p><img data-attachment-key="PIC91" width="200" height="100" data-annotation="%7B%22key%22%3A%22K5%22%7D"/><br/>(cited) a device</p>'
  +'<p><img data-attachment-key="PIC92" width="200" height="100" data-annotation="%7B%22key%22%3A%22K6%22%7D"/><br/>(cited) its curve</p></div>');
 assert.equal(note.parentID,1);assert.deepEqual([91,92].map(n=>f.items.get(n).parentID),[note.id,note.id]);
 // The note of several papers is one note of its own, with every paper's pictures.
 f.add('journalArticle',7);f.add('attachment',8,{parentID:7,attachmentContentType:'application/pdf'});f.add('annotation',9,{parentID:8,annotationType:'image',annotationText:'',annotationComment:'',annotationPosition:'{"pageIndex":0}'});
 const both=f.items.get(Number(await f.service.synthesisNote([{id:1,annotationIDs:[5]},{id:7,annotationIDs:[9]}],{title:'모음'})));
 assert.deepEqual(both.html.match(/data-attachment-key="[^"]*"/g),['data-attachment-key="PIC93"','data-attachment-key="PIC94"']);assert.doesNotMatch(both.html,/data:image/);
 assert.deepEqual([f.items.get(93).parentID,f.items.get(94).parentID],[both.id,both.id]);
});
test('a picture that cannot be kept is said to be missing in Zotero\'s words, and a note whose second save fails keeps its words and no stray picture',async()=>{
 const f=fixture(),{imported}=pictureWorld(f),keep=f.Z.Attachments.importEmbeddedImage;
 f.Z.Attachments.importEmbeddedImage=async given=>{if(!imported.length){imported.push('refused');throw Error('no room');}return keep(given);};
 const some=f.items.get(Number(await f.service.noteFromAnnotations([5,6]))).html;
 assert.match(some,/<p>\[Image not available\]<br\/>\(cited\) a device<\/p><p><img data-attachment-key="PIC91"/);
 const g=fixture();pictureWorld(g);const erased=[],kept=g.Z.Attachments.importEmbeddedImage;
 g.Z.Attachments.importEmbeddedImage=async given=>{const picture=await kept(given);picture.eraseTx=async()=>{erased.push(picture.id);g.items.delete(picture.id);};return picture;};
 const proto=Object.getPrototypeOf(g.parent),set=proto.setNote;proto.setNote=function(html){if(/data-attachment-key/.test(html))throw Error('locked');return set.call(this,html);};
 const plain=g.items.get(Number(await g.service.noteFromAnnotations([5,6])));
 assert.match(plain.html,/a device[\s\S]*its curve/);assert.doesNotMatch(plain.html,/data:image|<img/);assert.deepEqual(erased,[91,92]);
});
test('no picture is put into a group that takes no files, which would then sync no more; and what is typed into the note while its pictures are being kept stays',async()=>{
 const f=fixture(),{imported}=pictureWorld(f),libraries=f.Z.Libraries.get;f.Z.Libraries.get=id=>({...libraries(id),filesEditable:false});
 const note=f.items.get(Number(await f.service.noteFromAnnotations([5,6])));
 assert.deepEqual(imported,[]);assert.deepEqual(note.getAttachments(),[]);
 assert.equal(note.html,'<div data-schema-version="9"><h1>Annotations</h1>\n<p>[Image not available]<br/>(cited) a device</p><p>[Image not available]<br/>(cited) its curve</p></div>');
 const g=fixture();pictureWorld(g);const erased=[],keep=g.Z.Attachments.importEmbeddedImage;
 g.Z.Attachments.importEmbeddedImage=async given=>{const picture=await keep(given);picture.eraseTx=async()=>{erased.push(picture.id);g.items.delete(picture.id);};if(picture.id===92){const open=g.items.get(given.parentItemID);open.setNote(open.getNote().replace('a device','a device, which I know'));}return picture;};
 const kept=g.items.get(Number(await g.service.noteFromAnnotations([5,6])));
 assert.match(kept.html,/a device, which I know[\s\S]*its curve/);assert.doesNotMatch(kept.html,/<img/);assert.deepEqual(erased,[91,92]);
});
test('in a group library a note is made from annotations of someone else, which are only read; the paper it goes under has to be editable',async()=>{
 const f=fixture();f.annotation.isEditable=()=>false;f.attachment.isEditable=()=>false;
 assert.equal(f.items.get(Number(await f.service.noteFromAnnotations([3]))).parentID,1);
 const count=f.items.size;f.parent.isEditable=()=>false;await assert.rejects(f.service.noteFromAnnotations([3]),/read-only/);assert.equal(f.items.size,count);
});

test('audit4 a multi-paper annotation note uses the native serializer per paper, so images, ink and citations survive',async()=>{
 const f=fixture();
 f.add('journalArticle',6,{fields:{title:'Second paper',date:'2021-03-01'}});
 f.add('attachment',7,{parentID:6,attachmentContentType:'application/pdf'});
 f.add('annotation',8,{parentID:7,annotationType:'image',annotationText:'',annotationComment:'',annotationPosition:'{"pageIndex":4}'});
 f.add('annotation',9,{parentID:7,annotationType:'ink',annotationText:'',annotationComment:'',annotationPosition:'{"pageIndex":5}'});
 const calls=[];
 f.Z.EditorInstance.createNoteFromAnnotations=async(input,opts)=>{
  calls.push({ids:input.map(i=>i.id),opts});assert.equal(opts.noSave,true);
  const note=new f.Z.Item('note');
  note.setNote('<div data-schema-version="9">'+input.map(i=>i.annotationType==='highlight'
   ?'<blockquote>'+i.annotationText+'</blockquote><p><span class="citation" data-citation="%7B%22cite%22%3A1%7D">(Lovelace)</span></p>'
   :'<p><img data-attachment-key="IMG'+i.id+'" data-annotation="%7B%22type%22%3A%22'+i.annotationType+'%22%7D"/></p>').join('')+'</div>');
  return note;
 };
 const id=await f.service.synthesisNote([{id:1,annotationIDs:[3]},{id:6,annotationIDs:[8,9]}],{title:'모음'});
 const html=f.items.get(Number(id)).html;
 assert.deepEqual(calls.map(c=>c.ids),[[3],[8,9]],'one native call per paper, with that paper\'s annotations');
 assert.equal(calls[0].opts.parentID,1);assert.equal(calls[1].opts.parentID,6);
 assert.match(html,/data-attachment-key="IMG8"/);assert.match(html,/data-attachment-key="IMG9"/,'image and ink annotations are kept');
 assert.match(html,/data-citation=/,'citation metadata is kept');
 assert.ok(html.indexOf('K1')<html.indexOf('Quote')&&html.indexOf('Quote')<html.indexOf('K6')&&html.indexOf('K6')<html.indexOf('IMG8'),'under per-paper headings, in order');
 assert.equal((html.match(/data-schema-version/g)||[]).length,1,'the per-paper wrappers are stripped, one wrapper remains');
});

test('A1 the synthesis note keeps every paper\'s data-citation-items (merged by URI) and the highest schema version',async()=>{
 const f=fixture();
 f.add('journalArticle',6,{fields:{title:'Second paper',date:'2021-03-01'}});
 f.add('attachment',7,{parentID:6,attachmentContentType:'application/pdf'});
 f.add('annotation',8,{parentID:7,annotationText:'Q2',annotationComment:'',annotationPosition:'{"pageIndex":4}'});
 const cite=(uri,title)=>({uris:[uri],itemData:{id:uri,type:'article-journal',title}});
 const enc=list=>encodeURIComponent(JSON.stringify(list));
 // The real native shape: one outer div carrying both attributes, schema 9 for one paper and 10 for the other.
 const shapes=new Map([
  [1,{schema:'9',items:[cite('http://zotero.org/users/local/abc/items/K1','One'),cite('http://zotero.org/users/local/abc/items/KX','Shared')]}],
  [6,{schema:'10',items:[cite('http://zotero.org/users/local/abc/items/K6','Two'),cite('http://zotero.org/users/local/abc/items/KX','Shared')]}]]);
 f.Z.EditorInstance.createNoteFromAnnotations=async(input,opts)=>{
  const shape=shapes.get(opts.parentID);const note=new f.Z.Item('note');
  note.setNote(`<div data-citation-items="${enc(shape.items)}" data-schema-version="${shape.schema}"><blockquote>${input[0].annotationText}</blockquote></div>`);
  return note;
 };
 const id=await f.service.synthesisNote([{id:1,annotationIDs:[3]},{id:6,annotationIDs:[8]}],{title:'모음'});
 const html=f.items.get(Number(id)).html;
 const outer=html.match(/^<div([^>]*)>/)[1];
 assert.match(outer,/data-schema-version="10"/,'the highest schema version wins, not a fixed 9');
 const raw=outer.match(/data-citation-items="([^"]*)"/);
 assert.ok(raw,'the combined note carries data-citation-items');
 const merged=JSON.parse(decodeURIComponent(raw[1]));
 assert.deepEqual(merged.map(c=>c.uris[0].split('/').pop()).sort(),['K1','K6','KX'],'merged by URI: the shared paper is listed once');
 assert.equal((html.match(/data-schema-version/g)||[]).length,1);
});

test('audit5 neighbours come from the author and tag indexes, so a paper keeps every real neighbour', () => {
 const s = fixture().service;
 const rows = [1, 2, 3, 4].map(i => ({id: String(i), title: 'P' + i, related: [], tags: ['t' + (i % 2)], authors: 'Smith J; Other ' + i}));
 assert.deepEqual(s.neighbours(rows, {mode: 'authors', focus: '4'}).sort(), ['1', '2', '3']);
 assert.deepEqual(s.neighbours(rows, {mode: 'authors', focus: '1'}).sort(), ['2', '3', '4']);
 assert.deepEqual(s.neighbours(rows, {mode: 'tags', focus: '4'}), ['2']);
 const related = [{id: '1', related: ['2']}, {id: '2', related: []}, {id: '3', related: ['2']}];
 assert.deepEqual(s.neighbours(related, {mode: 'related', focus: '2'}).sort(), ['1', '3'], 'a link is found from either end');
 // The drawing thins to a star, but the selected paper still shows all its links and keeps all its neighbours under a small limit.
 const g = s.graph(rows, {mode: 'authors', focus: '4', limit: 4});
 const links = new Set(g.edges.filter(e => e.source === '4' || e.target === '4').map(e => [e.source, e.target].find(x => x !== '4')));
 assert.deepEqual([...links].sort(), ['1', '2', '3']);
 const tight = s.graph(rows, {mode: 'authors', focus: '4', limit: 3});
 assert.equal(tight.nodes.length, 3);
 assert.ok(tight.nodes.some(n => n.id === '4'));
 // Thinning is for display only: a thousand-paper author does not stop the lookup.
 const crowd = Array.from({length: 1500}, (_, i) => ({id: String(i + 1), title: 'x', related: [], tags: [], authors: 'Smith J'}));
 assert.equal(s.neighbours(crowd, {mode: 'authors', focus: '1500'}).length, 1499);
});

test('audit8 saving a collection is one transaction: a failure leaves nothing behind, in the database or in memory, and a retry makes one collection',async()=>{
 const f=fixture();
 const second=f.add('journalArticle',5);
 const db={collections:[],members:[]};let nextID=100,inTransaction=false;
 f.Z.Item.prototype.addToCollection=function(id){(this.collections||(this.collections=[])).push(id);this.dirty=true;};
 f.Z.Item.prototype.removeFromCollection=function(id){this.collections=(this.collections||[]).filter(c=>c!==id);};
 f.Z.Item.prototype.save=async function(){if(!inTransaction)throw Error('save() called without a wrapping transaction');if(this.fail)throw Error('write failed');for(const c of this.collections||[])db.members.push([c,this.id]);this.dirty=false;};
 f.Z.Collection=class{async save(){if(!inTransaction)throw Error('save() called without a wrapping transaction');this.id=++nextID;db.collections.push({id:this.id,name:this.name});}async saveTx(){throw Error('saveTx would be a separate transaction');}};
 f.Z.DB.executeTransaction=async fn=>{const before=structuredClone(db);inTransaction=true;try{return await fn();}catch(error){db.collections=before.collections;db.members=before.members;throw error;}finally{inTransaction=false;}};
 second.fail=true;
 await assert.rejects(f.service.saveToCollection('Reading list',[1,5]),/write failed/);
 assert.deepEqual(db,{collections:[],members:[]},'the rollback leaves no half-made collection');
 assert.deepEqual(f.parent.collections||[],[],'the paper that saved before the failure is back to what it was');
 second.fail=false;
 const made=await f.service.saveToCollection('Reading list',[1,5]);
 assert.equal(db.collections.length,1,'a retry creates exactly one collection');
 assert.equal(db.members.length,2);
 assert.equal(made.count,2);
});
